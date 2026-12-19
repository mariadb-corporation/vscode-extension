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
 * Compare With... and Clear Diff on the MSM Projects view's schema rows.
 * The project's own schema is compared as its diagram's Diff bar compares
 * it (a release, or a server's schema); a schema it references with a
 * server's (`msm.compare_schema`'s `reference`): a stored reference's file,
 * or the linked project's development. The diff marks the rows
 * ({@link ProjectDiffs}).
 */

import * as vscode from "vscode";

import { reportError } from "../errorMessages.js";
import type { IMsmApi } from "../mcp/msmApi.js";
import { pickComparison } from "../modeler/diffPicker.js";
import { differingCount } from "../modeler/modelFormat.js";
import {
    againstOf,
    compareOptions,
    comparisonKey,
    comparisonOf,
    diagramDiffOf,
    type DiffComparison,
    type DiffPlace,
} from "../modeler/schemaDiff.js";
import { counted } from "../text.js";
import type { IFolderMemento } from "../tree/customFolders.js";
import { projectSchemaName, type IMsmProjectNode,
    type IMsmSchemaNode } from "../tree/msmProjectsTreeProvider.js";
import { MSM_REFERENCE_COMMANDS } from "./referenceImport.js";
import { differ, referenceOf, type ProjectDiffs } from "./projectDiffs.js";

/**
 * @param row A row of the MSM Projects view.
 *
 * @returns The schema it is; a project's own, named as its schema row
 *          names it, for its project's row.
 */
const schemaRowOf = (row: unknown): IMsmSchemaNode | undefined => {
    const node = row as IMsmSchemaNode | IMsmProjectNode | undefined;
    if (node?.kind === "schema") {
        return node;
    }
    if (node?.kind !== "project") {
        return undefined;
    }

    return { kind: "schema", projectPath: node.project.projectPath,
        schema: projectSchemaName(node.project), snapshot: true };
};

/** The commands, on the MSM Projects view's project and schema rows. */
export const MSM_COMPARE_COMMANDS = {
    compare: "mariadb.msm.compareSchema",
    clear: "mariadb.msm.clearSchemaDiff",
} as const;

/** What comparing from the tree needs from the extension. */
export interface ISchemaCompareHost {
    msmApi(): Promise<IMsmApi>;
    /** Opens the extension's UI session on a connection; its id. */
    connect(uri: string): Promise<string>;
    /** The stored connections. */
    connections(): Promise<Array<{ uri: string; caption: string }>>;
    /**
     * @param projectPath A project.
     *
     * @returns The key its diagrams' source is kept under: the tree and the
     *          diagrams' Diff bar share what was compared with last.
     */
    sourceKey(projectPath: string): string;
    /** Where the last comparison of each schema is kept. */
    state: IFolderMemento;
    diffs: ProjectDiffs;
    log(message: string): void;
}

/**
 * @param sourceKey The key of a project's diagrams' source.
 * @param reference A schema it references; none for its own.
 *
 * @returns The key the schema's last comparison is kept under: the own
 *          schema's is its diagrams'.
 */
export const treeComparisonKey = (sourceKey: string,
    reference?: string): string => {
    const key = comparisonKey(sourceKey);

    return reference === undefined ? key
        : `${key}:ref:${reference.toLowerCase()}`;
};

/** The commands, registered by {@link SchemaCompare.register}. */
export class SchemaCompare {
    /**
     * Counts the comparisons started of each schema, and its diffs
     * cleared: an older one's answer is dropped.
     */
    readonly #runs = new Map<string, number>();

    public constructor(private readonly host: ISchemaCompareHost) {}

    /**
     * @param projectPath A project.
     * @param reference A schema it references; none for its own.
     *
     * @returns Whether the schema's comparison now started is still the
     *          latest: not compared again, nor cleared, since.
     */
    #nextRun(projectPath: string,
        reference: string | undefined): () => boolean {
        const key = JSON.stringify([projectPath, reference?.toLowerCase()]);
        const run = (this.#runs.get(key) ?? 0) + 1;
        this.#runs.set(key, run);

        return () => { return this.#runs.get(key) === run; };
    }

    /**
     * @returns The registrations, for the extension to dispose.
     */
    public register(): vscode.Disposable[] {
        return [
            vscode.commands.registerCommand(MSM_COMPARE_COMMANDS.compare,
                async (row?: unknown) => {
                    const node = schemaRowOf(row);
                    if (node === undefined) {
                        return;
                    }
                    try {
                        await this.compare(node);
                    } catch (error) {
                        reportError(this.host.log, error,
                            `compare ${node.schema}`);
                    }
                }),
            vscode.commands.registerCommand(MSM_COMPARE_COMMANDS.clear,
                (row?: unknown) => {
                    const node = row as IMsmSchemaNode | IMsmProjectNode
                        | undefined;
                    // A project's row: all its schemas' diffs, and no
                    // comparison under way puts one back.
                    if (node?.kind === "project") {
                        const { projectPath } = node.project;
                        // Those under way of a schema not yet diffed too.
                        const running = [...this.#runs.keys()].flatMap(
                            (key) => {
                                const [path, reference] = JSON.parse(key) as
                                    [string, string | null];

                                return path === projectPath
                                    ? [reference ?? undefined] : [];
                            });
                        for (const reference of [...this.host.diffs
                            .clearProject(projectPath), ...running]) {
                            this.#nextRun(projectPath, reference);
                        }

                        return;
                    }
                    if (node?.kind === "schema") {
                        // A comparison under way puts no diff back.
                        this.#nextRun(node.projectPath, referenceOf(node));
                        this.host.diffs.clear(node.projectPath,
                            referenceOf(node));
                    }
                }),
        ];
    }

    /**
     * Compares a schema with what the user picks, and marks its rows with
     * what differs.
     *
     * @param node The project's schema row, or a referenced schema's.
     */
    public async compare(node: IMsmSchemaNode): Promise<void> {
        const { projectPath } = node;
        const reference = referenceOf(node);
        const place: DiffPlace = { kind: "project", projectPath,
            schema: node.schema };
        const key = treeComparisonKey(this.host.sourceKey(projectPath),
            reference);
        const last = comparisonOf(this.host.state.get<unknown>(key, undefined));
        // A referenced schema is compared with a server only.
        const [releases, connections] = await Promise.all([
            reference === undefined
                ? this.host.msmApi().then(async (api) => {
                    return (await api.projectInformation(projectPath))
                        .releasedVersions;
                }) : [],
            this.host.connections(),
        ]);
        const picked = await pickComparison(place, { releases, connections },
            last);
        if (picked === undefined) {
            return;
        }
        const comparison: DiffComparison = reference !== undefined
            && picked.kind === "server" ? { ...picked, reference } : picked;
        await this.host.state.update(key, comparison);
        await this.#run(node, reference, comparison);
    }

    /**
     * Runs a comparison, keeps its diff and says what it found.
     *
     * @param node The schema's row.
     * @param reference The schema, where the project references it.
     * @param comparison What it is compared with.
     */
    async #run(node: IMsmSchemaNode, reference: string | undefined,
        comparison: DiffComparison): Promise<void> {
        const { projectPath } = node;
        const latest = this.#nextRun(projectPath, reference);
        const against = againstOf(comparison, "");
        const report = await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: `Comparing ${node.schema} with ${against}…`,
        }, async () => {
            const [connectionId, api] = await Promise.all([
                comparison.kind === "server"
                    ? this.host.connect(comparison.connection) : undefined,
                this.host.msmApi(),
            ]);

            return await api.compareSchema(compareOptions({ kind: "project",
                projectPath, schema: node.schema }, comparison, connectionId));
        });
        // Compared again, or cleared, meanwhile: that one stands.
        if (!latest()) {
            return;
        }
        const diff = diagramDiffOf(comparison, report);
        this.host.diffs.set(projectPath, reference, { comparison, diff });
        const differing = differingCount(report);
        this.host.log(`Compared ${node.schema} of ${projectPath} with `
            + `${diff.against}: ${differing === 0 ? "no differences"
                : differ(differing, "object")}`);
        const notes = [
            ...report.warnings ?? [],
            ...report.snapshot_current === false ? ["The schema snapshot is "
                + "older than the development script: the diff is of the "
                + "snapshot."] : [],
        ];
        const tail = notes.length === 0 ? "" : ` ${notes.join(" ")}`;
        if (differing === 0 && report.uncertain.length === 0) {
            void vscode.window.showInformationMessage(`${node.schema} has no `
                + `differences with ${diff.against}.${tail}`);

            return;
        }
        const refresh = "Refresh Stored Reference...";
        const offerRefresh = differing > 0
            && node.referenced?.origin === "file";
        const message = `${counted(differing, "object")} of ${node.schema} `
            + `${differing === 1 ? "differs" : "differ"} from ${diff.against}`
            + `${report.uncertain.length === 0 ? "" : `, ${counted(
                report.uncertain.length, "text")} uncertain`}: marked in the `
            + `MSM Projects view.${tail}`;
        const show = notes.length === 0 ? vscode.window.showInformationMessage
            : vscode.window.showWarningMessage;
        const answer = await show(message, ...offerRefresh ? [refresh] : []);
        if (answer === refresh) {
            await vscode.commands.executeCommand(
                MSM_REFERENCE_COMMANDS.refresh, node);
        }
    }
}
