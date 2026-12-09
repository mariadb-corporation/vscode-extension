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

import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { ScriptKind } from "./objectScriptFields.js";

/** The extension of a template's file. */
const EXTENSION = ".sql";

/** The longest name a template may have. */
const MAX_NAME_LENGTH = 100;

/** What a file name may not hold, on any of the platforms. */
const UNSAFE = /[<>:"/\\|?*\u0000-\u001f]/;

/** One of the user's templates. */
export interface IUserTemplate {
    kind: ScriptKind;
    language: string;
    name: string;
}

/**
 * @param name A name for a template.
 * @param taken The names its kind and language already have.
 *
 * @returns The problem, or undefined for none.
 */
export const templateNameProblem = (name: string,
    taken: readonly string[] = []): string | undefined => {
    const trimmed = name.trim();
    if (trimmed === "") {
        return "The template needs a name.";
    }
    if (trimmed !== name) {
        return "A name cannot start or end with a space.";
    }
    if (name.length > MAX_NAME_LENGTH) {
        return `A name has at most ${String(MAX_NAME_LENGTH)} characters.`;
    }
    if (UNSAFE.test(name) || name.startsWith(".") || name.endsWith(".")) {
        return "A name cannot hold < > : \" / \\ | ? * or start or end "
            + "with a dot.";
    }
    const lower = name.toLowerCase();
    if (taken.some((other) => { return other.toLowerCase() === lower; })) {
        return `There is a template named ${name} already.`;
    }

    return undefined;
};

/**
 * The user's script templates: a file each, `<kind>/<language>/<name>.sql`
 * in a folder of the extension's global storage, so every window and
 * workspace shares them. msm's are not here: they come from msm.
 */
export class ScriptTemplateStore {
    readonly #listeners = new Set<() => void>();

    public constructor(private readonly folder: string) { }

    /**
     * @param listener Called whenever a template is added, renamed or
     *                 deleted here.
     *
     * @returns A function that stops listening.
     */
    public onDidChange(listener: () => void): () => void {
        this.#listeners.add(listener);

        return () => { this.#listeners.delete(listener); };
    }

    /**
     * @param template A template.
     *
     * @returns Its file.
     */
    public fileOf(template: IUserTemplate): string {
        return join(this.#folderOf(template.kind, template.language),
            `${template.name}${EXTENSION}`);
    }

    /**
     * @param kind A kind.
     * @param language A language.
     *
     * @returns The names of the user's templates of it, sorted.
     */
    public async list(kind: ScriptKind, language: string): Promise<string[]> {
        try {
            const entries = await readdir(this.#folderOf(kind, language),
                { withFileTypes: true });

            return entries
                .filter((entry) => {
                    return entry.isFile() && entry.name.endsWith(EXTENSION);
                })
                .map((entry) => {
                    return entry.name.slice(0, -EXTENSION.length);
                })
                .sort((a, b) => { return a.localeCompare(b); });
        } catch {
            return [];
        }
    }

    /**
     * @param template A template.
     *
     * @returns Its text.
     */
    public async read(template: IUserTemplate): Promise<string> {
        return await readFile(this.fileOf(template), "utf8");
    }

    /**
     * Makes a template; one of that name is not overwritten.
     *
     * @param template The new template.
     * @param text Its text.
     *
     * @returns Its file.
     */
    public async create(template: IUserTemplate, text: string): Promise<string> {
        const problem = templateNameProblem(template.name,
            await this.list(template.kind, template.language));
        if (problem !== undefined) {
            throw new Error(problem);
        }
        await mkdir(this.#folderOf(template.kind, template.language),
            { recursive: true });
        const file = this.fileOf(template);
        await writeFile(file, text, { encoding: "utf8", flag: "wx" });
        this.#changed();

        return file;
    }

    /**
     * @param template A template.
     * @param name Its new name.
     *
     * @returns Its new file.
     */
    public async rename(template: IUserTemplate, name: string): Promise<string> {
        const others = (await this.list(template.kind, template.language))
            .filter((other) => { return other !== template.name; });
        const problem = templateNameProblem(name, others);
        if (problem !== undefined) {
            throw new Error(problem);
        }
        const file = this.fileOf({ ...template, name });
        await rename(this.fileOf(template), file);
        this.#changed();

        return file;
    }

    /**
     * @param template A template.
     */
    public async delete(template: IUserTemplate): Promise<void> {
        await rm(this.fileOf(template), { force: true });
        this.#changed();
    }

    #folderOf(kind: ScriptKind, language: string): string {
        return join(this.folder, kind, language.toLowerCase());
    }

    #changed(): void {
        for (const listener of this.#listeners) {
            listener();
        }
    }
}
