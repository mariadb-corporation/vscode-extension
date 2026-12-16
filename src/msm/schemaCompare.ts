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
import type { IMsmSchemaNode } from "../tree/msmProjectsTreeProvider.js";
import { MSM_REFERENCE_COMMANDS } from "./referenceImport.js";
import type { ProjectDiffs } from "./projectDiffs.js";

/** The commands, on the MSM Projects view's schema rows. */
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
    public constructor(private readonly host: ISchemaCompareHost) {}

    /**
     * @returns The registrations, for the extension to dispose.
     */
    public register(): vscode.Disposable[] {
        return [
            vscode.commands.registerCommand(MSM_COMPARE_COMMANDS.compare,
                async (row?: unknown) => {
                    const node = row as IMsmSchemaNode | undefined;
                    if (node?.kind !== "schema") {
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
                    const node = row as IMsmSchemaNode | undefined;
                    if (node?.kind === "schema") {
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
        await this.#run(node, comparison);
    }

    /**
     * Runs a comparison, keeps its diff and says what it found.
     *
     * @param node The schema's row.
     * @param comparison What it is compared with.
     */
    async #run(node: IMsmSchemaNode,
        comparison: DiffComparison): Promise<void> {
        const { projectPath } = node;
        const reference = referenceOf(node);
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
        const diff = diagramDiffOf(comparison, report);
        this.host.diffs.set(projectPath, reference, { comparison, diff });
        const differing = differingCount(report);
        this.host.log(`Compared ${node.schema} of ${projectPath} with `
            + `${diff.against}: ${differing === 0 ? "no differences"
                : `${counted(differing, "object")} differ`}`);
        const notes = [
            ...report.warnings ?? [],
            ...report.snapshot_current === false ? ["The schema snapshot is "
                + "older than the development script: the diff is of the "
                + "snapshot."] : [],
        ];
        if (differing === 0 && report.uncertain.length === 0) {
            void vscode.window.showInformationMessage(`${node.schema} has no `
                + `differences with ${diff.against}.${notes.length === 0
                    ? "" : ` ${notes.join(" ")}`}`);

            return;
        }
        const refresh = "Refresh Stored Reference...";
        const offerRefresh = differing > 0
            && node.referenced?.origin === "file";
        const message = `${counted(differing, "object")} of ${node.schema} `
            + `${differing === 1 ? "differs" : "differ"} from ${diff.against}`
            + `${report.uncertain.length === 0 ? "" : `, ${counted(
                report.uncertain.length, "text")} uncertain`}: marked in the `
            + `MSM Projects view.${notes.length === 0 ? ""
                : ` ${notes.join(" ")}`}`;
        const answer = await (notes.length === 0
            ? vscode.window.showInformationMessage(message,
                ...offerRefresh ? [refresh] : [])
            : vscode.window.showWarningMessage(message,
                ...offerRefresh ? [refresh] : []));
        if (answer === refresh) {
            await vscode.commands.executeCommand(
                MSM_REFERENCE_COMMANDS.refresh, node);
        }
    }
}

/**
 * @param node A schema row.
 *
 * @returns The schema it is, where the project references it; none for
 *          the project's own.
 */
const referenceOf = (node: IMsmSchemaNode): string | undefined => {
    return node.referenced === undefined ? undefined : node.schema;
};
