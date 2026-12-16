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
 * Stored references from a server (`msm.import_schema_reference`): Import
 * Schema Reference... on a project's schema row stores another schema of a
 * server in the project, adding it to `schemaDependencies`; Refresh Stored
 * Reference... on a stored reference's row writes its file again from a
 * server. msm writes the whole file, so hand edits go: a refresh asks
 * first. Each is an action of the Actions tab.
 */

import * as vscode from "vscode";

import { reportError } from "../errorMessages.js";
import { counted } from "../text.js";
import type { IMsmApi, IMsmReferenceImported } from "../mcp/msmApi.js";
import { msmToolArgs } from "../mcp/msmApi.js";
import type { ActionPutter } from "../restd/actionGroup.js";
import type { IMsmSchemaNode } from "../tree/msmProjectsTreeProvider.js";
import { msmAction, msmCall } from "./msmCommands.js";

/** The commands, on the MSM Projects view's schema rows. */
export const MSM_REFERENCE_COMMANDS = {
    /** On a project's own schema row: another schema of a server stored. */
    import: "mariadb.msm.importSchemaReference",
    /** On a stored reference's row: its file written again from a server. */
    refresh: "mariadb.msm.refreshSchemaReference",
} as const;

/** A connection the import may read from. */
export interface IReferenceConnection {
    uri: string;
    caption: string;
}

/** A schema a project references, and where its objects come from. */
export interface IReferencedName {
    name: string;
    origin: "file" | "project";
}

/** What importing references needs from the extension. */
export interface IReferenceImportHost {
    msmApi(): Promise<IMsmApi>;
    /** The configured connections. */
    connections(): Promise<IReferenceConnection[]>;
    /** Opens the extension's UI session on a connection; its id. */
    connect(uri: string): Promise<string>;
    /** The schemas of a connection, the server's own left out. */
    schemas(connectionId: string): Promise<string[]>;
    /** The schemas a project references: stored ones, linked ones. */
    referencedSchemas(projectPath: string): Promise<IReferencedName[]>;
    put: ActionPutter;
    showActions(connection: string): void;
    /** A project's reference changed: its rows and diagrams follow. */
    imported(projectPath: string): Promise<void>;
    log(message: string): void;
}

/**
 * @param imported What msm stored.
 *
 * @returns It in words: "3 tables, 1 sequence and 2 views".
 */
export const importedCounts = (imported: IMsmReferenceImported): string => {
    const parts = ([["table", imported.tables],
        ["sequence", imported.sequences], ["view", imported.views]] as const)
        .filter(([, count]) => { return count > 0; })
        .map(([word, count]) => { return counted(count, word); });
    if (parts.length === 0) {
        return "no objects";
    }
    const last = parts.pop()!;

    return parts.length === 0 ? last : `${parts.join(", ")} and ${last}`;
};

/**
 * @param schemas The schemas of the server picked.
 * @param own The project's own schema.
 * @param linked The schemas it links to other projects.
 *
 * @returns Those a reference may be stored of: not the project's own, nor
 *          one it links to another project (msm refuses both); a stored
 *          one is offered, as a refresh.
 */
export const importableSchemas = (
    schemas: readonly string[],
    own: string,
    linked: readonly string[],
): string[] => {
    const refused = new Set([own, ...linked].map((name) => {
        return name.toLowerCase();
    }));

    return schemas.filter((schema) => {
        return !refused.has(schema.toLowerCase());
    });
};

/** The commands, registered by {@link ReferenceImport.register}. */
export class ReferenceImport {
    public constructor(private readonly host: IReferenceImportHost) {}

    /**
     * @returns The registrations, for the extension to dispose.
     */
    public register(): vscode.Disposable[] {
        const command = (id: string, run: (node: IMsmSchemaNode) =>
            Promise<void>, what: string): vscode.Disposable => {
            return vscode.commands.registerCommand(id, async (row?: unknown) => {
                const node = row as IMsmSchemaNode | undefined;
                if (node?.kind !== "schema") {
                    return;
                }
                try {
                    await run(node);
                } catch (error) {
                    reportError(this.host.log, error, what);
                }
            });
        };

        return [
            command(MSM_REFERENCE_COMMANDS.import, (node) => {
                return this.importInto(node);
            }, "store the schema reference"),
            command(MSM_REFERENCE_COMMANDS.refresh, (node) => {
                return this.refresh(node);
            }, "refresh the stored reference"),
        ];
    }

    /**
     * Stores a schema of a server in a project, picked from the server's.
     *
     * @param node The project's own schema row.
     */
    public async importInto(node: IMsmSchemaNode): Promise<void> {
        // Not waited for by the picks: msm's snapshot, where not read yet.
        // A failure is reported where it is waited for, or not at all
        // where the pick is cancelled.
        const references = this.host.referencedSchemas(node.projectPath);
        references.catch(() => { /* Reported where waited for. */ });
        const connection = await this.#pickConnection(
            `Store a schema in ${node.schema} from`);
        if (connection === undefined) {
            return;
        }
        const connectionId = await this.host.connect(connection.uri);
        const [onServer, referencedNow] = await Promise.all([
            this.host.schemas(connectionId), references]);
        const schemas = importableSchemas(onServer, node.schema,
            referencedNow.filter((entry) => {
                return entry.origin === "project";
            }).map((entry) => { return entry.name; }));
        if (schemas.length === 0) {
            void vscode.window.showInformationMessage(`${connection.caption} `
                + `has no schema to store in ${node.schema}.`);

            return;
        }
        const schema = await vscode.window.showQuickPick(schemas, {
            title: `Store a schema of ${connection.caption} in ${node.schema}`,
            placeHolder: "Its tables and sequences are stored in the project "
                + "as a reference, never deployed",
        });
        if (schema === undefined) {
            return;
        }
        // A stored one is written again: its hand edits go, as on a refresh.
        const stored = referencedNow.find((entry) => {
            return entry.origin === "file"
                && entry.name.toLowerCase() === schema.toLowerCase();
        });
        if (stored !== undefined
            && !await this.#confirmRefresh(stored.name, connection)) {
            return;
        }
        await this.#import(node.projectPath, connection, connectionId,
            schema);
    }

    /**
     * Writes a stored reference's file again from a server, once the user
     * agreed that hand edits go.
     *
     * @param node A stored reference's row.
     */
    public async refresh(node: IMsmSchemaNode): Promise<void> {
        if (node.referenced?.origin !== "file") {
            return;
        }
        const schema = node.referenced.name;
        const connection = await this.#pickConnection(
            `Refresh the stored reference ${schema} from`);
        if (connection === undefined) {
            return;
        }
        if (!await this.#confirmRefresh(schema, connection)) {
            return;
        }
        await this.#import(node.projectPath, connection,
            await this.host.connect(connection.uri), schema);
    }

    /**
     * @param schema A stored reference.
     * @param connection The connection it is to be written again from.
     *
     * @returns Whether the user agreed that its hand edits go.
     */
    async #confirmRefresh(schema: string,
        connection: IReferenceConnection): Promise<boolean> {
        const refresh = "Refresh";
        const answer = await vscode.window.showWarningMessage(
            `Refresh the stored reference ${schema} from ${
                connection.caption}?`, { modal: true, detail: "Its file is "
                + "written again from the server's schema: changes made to "
                + "it since, by hand or in the table editor, are lost." },
            refresh);

        return answer === refresh;
    }

    /**
     * @param title What the pick is for.
     *
     * @returns The connection picked; nothing where there is none, or the
     *          pick was cancelled.
     */
    async #pickConnection(title: string):
        Promise<IReferenceConnection | undefined> {
        const connections = await this.host.connections();
        if (connections.length === 0) {
            void vscode.window.showInformationMessage("There is no "
                + "connection to read the schema from: add one in the "
                + "Connections view.");

            return undefined;
        }
        const picked = await vscode.window.showQuickPick(
            connections.map((connection) => {
                return { label: connection.caption,
                    description: connection.uri, connection };
            }), { title });

        return picked?.connection;
    }

    /**
     * Has msm store the schema, as an action, and says what it stored.
     *
     * @param projectPath The project.
     * @param connection The connection read.
     * @param connectionId Its session's id.
     * @param schema The schema on it.
     */
    async #import(projectPath: string, connection: IReferenceConnection,
        connectionId: string, schema: string): Promise<void> {
        const words = {
            doing: `Storing the schema ${schema} of ${connection.caption} `
                + "as a reference",
            done: `Stored the schema ${schema} of ${connection.caption} `
                + "as a reference",
        };
        const imported = await msmAction(this.host, words,
            msmCall("msm.import_schema_reference",
                msmToolArgs.importSchemaReference(connectionId, projectPath,
                    schema)),
            async () => {
                return (await this.host.msmApi()).importSchemaReference(
                    connectionId, projectPath, schema);
            }, importedCounts);
        await this.host.imported(projectPath);
        const stored = `Stored ${importedCounts(imported)} of ${
            imported.schema}${imported.dependencyAdded
            ? ", now a dependency of the project" : ""}.`;
        if (imported.warnings.length > 0) {
            void vscode.window.showWarningMessage(
                [stored, ...imported.warnings].join(" "));
        } else {
            void vscode.window.showInformationMessage(stored);
        }
    }
}
