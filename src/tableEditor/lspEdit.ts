/*
 * Copyright (c) 2026, MariaDB plc.
 *
 * This program is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License, version 2.0,
 * as published by the Free Software Foundation.
 *
 * This program is distributed in the hope that it will be useful, but
 * WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See
 * the GNU General Public License, version 2.0, for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program; if not, write to the Free Software Foundation, Inc.,
 * 51 Franklin St, Fifth Floor, Boston, MA 02110-1301 USA
 */

/**
 * `mariadb-lsp edit` (lsp-server `docs/edit-format.md`) run by the
 * extension itself, for the table editor: with no edits it reads a script's
 * outline (a live table's `SHOW CREATE TABLE`, a project's development
 * script); with edits it gives the migration, the ALTER statements a live
 * table is changed with and a project's Save previews. It writes no file:
 * msm still makes a project's edits.
 */

import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { IMsmSchemaEdit } from "../mcp/msmApi.js";
import type {
    IOutlineTable,
    IOutlineTrigger,
} from "../modeler/modelFormat.js";

/** A position in a text, as LSP counts it (0-based, UTF-16). */
export interface ILspPosition {
    line: number;
    character: number;
}

/** An object of the outline, with where it is written. */
interface IPlaced {
    name: string;
    source?: number;
    range?: { start: ILspPosition; end: ILspPosition };
}

/** A schema of the outline. */
export interface ILspOutlineSchema {
    name: string | null;
    tables: Array<IOutlineTable & IPlaced>;
    triggers?: Array<IOutlineTrigger & IPlaced>;
}

/** The outline of the script, as the edit gives it. */
export interface ILspOutline {
    schemas: ILspOutlineSchema[];
    /** The files the script includes, by `source`. */
    includes?: Array<{ path?: string; file?: string }> | null;
}

/** One statement of the migration. */
export interface ILspMigrationStatement {
    sql: string;
    action?: string;
    object?: string;
    name?: string;
    /**
     * An ALTER TABLE's table, as named when it runs: only with
     * `merge_alters`.
     */
    table?: string;
    /** What follows ``ALTER TABLE `t` ``: only with `merge_alters`. */
    spec?: string;
}

/** What `mariadb-lsp edit` answers with. */
export interface ILspEditResult {
    migration: ILspMigrationStatement[];
    notes: Array<{ kind?: string; message: string }>;
    outline: ILspOutline;
}

/** What a run of the binary came to. */
export interface ILspRun {
    code: number | null;
    stdout: string;
    stderr: string;
}

/** Runs the binary: a test's fake, else `spawn`. */
export type LspRunner = (binary: string, args: string[],
    stdin?: string) => Promise<ILspRun>;

/** Where the script comes from: text on stdin, or a project's file. */
export type LspScript = { text: string } | { file: string };

/**
 * Runs a binary with its standard input, collecting its output.
 *
 * @param binary The binary.
 * @param args Its arguments.
 * @param stdin What it reads.
 *
 * @returns How it ended.
 */
export const spawnLsp: LspRunner = (binary, args, stdin) => {
    return new Promise((resolve, reject) => {
        const child = spawn(binary, args, { stdio: "pipe" });
        let stdout = "";
        let stderr = "";
        child.stdout.setEncoding("utf8");
        child.stderr.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => { stdout += chunk; });
        child.stderr.on("data", (chunk: string) => { stderr += chunk; });
        child.once("error", reject);
        child.once("close", (code) => { resolve({ code, stdout, stderr }); });
        // A binary that ends before reading all of it (EPIPE) is told by
        // its exit; the pipe's error is no crash of the extension host.
        child.stdin.on("error", () => { /* told by "close" */ });
        child.stdin.end(stdin ?? "");
    });
};

/**
 * `mariadb-lsp edit`, found when first needed.
 */
export class LspEdit {
    /** What the binary answered, by the arguments it was asked with. */
    readonly #answers = new Map<string, Promise<unknown>>();

    /**
     * @param binary Finds the binary: undefined where there is none.
     * @param run Runs it.
     */
    public constructor(
        private readonly binary: () => Promise<string | undefined>,
        private readonly run: LspRunner = spawnLsp,
    ) { }

    /**
     * Asks the binary something: undefined where there is no binary yet,
     * which one may be installed meanwhile.
     *
     * @param args What to run it with.
     * @param read What its JSON answer says.
     * @param fallback The answer of a failed run.
     *
     * @returns The answer.
     */
    async #probe<T>(
        args: string[],
        read: (answer: unknown) => T,
        fallback: T,
    ): Promise<T | undefined> {
        const binary = await this.binary();
        if (binary === undefined) {
            return undefined;
        }
        try {
            const { code, stdout } = await this.run(binary, args);

            return code === 0 ? read(JSON.parse(stdout)) : fallback;
        } catch {
            return fallback;
        }
    }

    /**
     * @param args What to run it with.
     * @param read What its JSON answer says.
     * @param fallback The answer of a failed run, kept; undefined to ask
     *        again next time.
     * @param otherwise The answer where it is not kept.
     *
     * @returns The answer, kept but where there was no binary, which one
     *          may be installed meanwhile.
     */
    #kept<T>(
        args: string[],
        read: (answer: unknown) => T,
        fallback: T | undefined,
        otherwise: T,
    ): Promise<T> {
        const key = args.join(" ");
        let answer = this.#answers.get(key) as Promise<T> | undefined;
        if (answer === undefined) {
            answer = this.#probe<T | undefined>(args, read, fallback)
                .then((value) => {
                    if (value === undefined) {
                        this.#answers.delete(key);
                    }

                    return value ?? otherwise;
                });
            this.#answers.set(key, answer);
        }

        return answer;
    }

    /**
     * @returns Whether the binary merges the ALTER TABLE statements of a
     *          table into one, giving each its `table` and `spec`
     *          (`edit --ops` says `merge_alters`); an older one does not.
     */
    public async mergesAlters(): Promise<boolean> {
        return (await this.#editOps()).merge_alters === true;
    }

    /**
     * @returns Whether the binary moves a kept column: `modify_column` with
     *          `after` or `first` (`edit --ops` says `column_moves`); an
     *          older one refuses them as unknown members.
     */
    public async movesColumns(): Promise<boolean> {
        return (await this.#editOps()).column_moves === true;
    }

    /** @returns What `edit --ops` answers; empty where it fails. */
    #editOps(): Promise<Record<string, unknown>> {
        return this.#kept(["edit", "--ops"], (answer) => {
            return typeof answer === "object" && answer !== null
                ? answer as Record<string, unknown> : {};
        }, {}, {});
    }

    /**
     * @returns The members the binary's outline has beyond format 1's first
     *          (`outline --features`): none for one without the list, or
     *          where there is no binary.
     */
    public outlineFeatures(): Promise<string[]> {
        // A failed run is not kept either: the binary may be updated, as
        // a missing feature's message asks, or the run fail only once.
        return this.#kept(["outline", "--features"], (answer) => {
            const features = (answer as { features?: unknown }).features;

            return Array.isArray(features)
                ? features.filter((feature): feature is string => {
                    return typeof feature === "string";
                })
                : [];
        }, undefined, []);
    }

    /**
     * @param file A SQL file: a project's development script.
     *
     * @returns Its outline (lsp-server `docs/outline-format.md`), as the
     *          binary parses it.
     */
    public async outline(file: string): Promise<unknown> {
        const binary = await this.binary();
        if (binary === undefined) {
            throw new Error("No usable mariadb-lsp was found: it is the "
                + "MariaDB SQL language server of a MariaDB Shell "
                + "installation, one on the PATH, or mariadb.lsp.path.");
        }
        const result = await this.run(binary, ["outline", file]);
        const failed = new Error(`mariadb-lsp outline failed (exit `
            + `${result.code}): ${result.stderr.trim() || "no output"}`);
        if (result.code !== 0) {
            throw failed;
        }
        try {
            return JSON.parse(result.stdout) as unknown;
        } catch {
            throw failed;
        }
    }

    /**
     * @param script The script.
     * @param schema The schema the names belong to; null for a script
     *               without `USE`.
     * @param edits The edits; none reads the outline alone.
     * @param mergeAlters Whether to merge a table's ALTERs into one, each
     *                    with its `table` and `spec`, where the binary does.
     *
     * @returns What the binary answered.
     */
    public async edit(
        script: LspScript,
        schema: string | null,
        edits: IMsmSchemaEdit[] = [],
        mergeAlters = false,
    ): Promise<ILspEditResult> {
        const binary = await this.binary();
        if (binary === undefined) {
            throw new Error("No usable mariadb-lsp was found: the table "
                + "editor needs the MariaDB SQL language server of a MariaDB "
                + "Shell installation, one on the PATH, or mariadb.lsp.path.");
        }
        const merge = mergeAlters && await this.mergesAlters();
        const folder = await mkdtemp(path.join(tmpdir(), "mariadb-edit-"));
        try {
            const request = path.join(folder, "edits.json");
            await writeFile(request, JSON.stringify({ format: 1, schema,
                ...(merge ? { merge_alters: true } : {}), edits }));
            const args = ["edit", "--edits", request];
            const result = "file" in script
                ? await this.run(binary, [...args, script.file])
                : await this.run(binary, [...args, "-"], script.text);

            return parseEditResult(result);
        } finally {
            await rm(folder, { recursive: true, force: true });
        }
    }
}

/**
 * @param result How the binary ended.
 *
 * @returns Its answer; an error with its message where it refused.
 */
export const parseEditResult = (result: ILspRun): ILspEditResult => {
    let answer: unknown;
    try {
        answer = JSON.parse(result.stdout);
    } catch {
        throw new Error(`mariadb-lsp edit failed (exit ${result.code}): `
            + (result.stderr.trim() || result.stdout.trim() || "no output"));
    }
    const refused = (answer as { error?: { message?: string } }).error;
    if (refused !== undefined || result.code !== 0) {
        throw new Error(refused?.message
            ?? (result.stderr.trim() || `mariadb-lsp edit exited with ${
                result.code}`));
    }
    const edited = answer as Partial<ILspEditResult>;

    return {
        migration: edited.migration ?? [],
        notes: edited.notes ?? [],
        outline: edited.outline ?? { schemas: [] },
    };
};

/**
 * @param text A text.
 * @param start Where the slice starts.
 * @param end Where it ends.
 *
 * @returns The text between the two positions.
 */
export const sliceText = (
    text: string,
    start: ILspPosition,
    end: ILspPosition,
): string => {
    const lines = text.split("\n");
    const offset = (position: ILspPosition): number => {
        let at = 0;
        for (let line = 0; line < position.line && line < lines.length;
            line += 1) {
            at += lines[line].length + 1;
        }

        return at + position.character;
    };

    return text.slice(offset(start), offset(end));
};

/**
 * @param outline An outline.
 * @param schema The schema to look in; null takes the first.
 * @param table The table.
 *
 * @returns The table and its triggers, where the outline has it.
 */
export const tableOfOutline = (
    outline: ILspOutline,
    schema: string | null,
    table: string,
): { table: IOutlineTable & IPlaced; triggers: IOutlineTrigger[] }
    | undefined => {
    const lower = table.toLowerCase();
    const schemas = outline.schemas.filter((entry) => {
        return schema === null || entry.name === null
            || entry.name.toLowerCase() === schema.toLowerCase();
    });
    for (const entry of schemas) {
        const found = entry.tables.find((candidate) => {
            return candidate.name.toLowerCase() === lower;
        });
        if (found !== undefined) {
            return {
                table: found,
                triggers: schemas.flatMap((each) => {
                    return each.triggers ?? [];
                }).filter((trigger) => {
                    return trigger.table.toLowerCase() === lower;
                }),
            };
        }
    }

    return undefined;
};
