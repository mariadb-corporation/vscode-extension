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

import type { IMariaDbApi, IStatementResult } from "../mcp/types.js";
import { mrsActionRow } from "../mrs/mrsActivity.js";
import type { IMrsAction, IMrsStatement } from "../mrs/mrsActions.js";
import { counted, errorText } from "../text.js";
import type { IActionRow } from "../webview/protocol.js";
import {
    diagramNames,
    diagramRows,
    diagramsViewOf,
    hasDiagramsSql,
    listDiagramsSql,
    readDiagramsSql,
    type IDiagramViewRows,
} from "./diagramQueries.js";
import { DIAGRAMS_VIEWS, type IDiagramRow } from "./modelFormat.js";

/**
 * Reads a schema's diagrams on a session of their own, "Diagram", and puts
 * every query in the Actions of its connection as it runs - first which
 * name the schema's view has (`msm_metadata`, or `msm_schema_diagrams`
 * before msm renamed it), then the view -: a row with the
 * spinner while it does, replaced by what it read or why it failed, the
 * statement beside it, the session in the Conn column.
 */

/**
 * Runs one statement of an action, noting it with what it did.
 *
 * @param sql The statement.
 * @param message What it did, from its result.
 *
 * @returns Its result.
 * @throws Where it failed.
 */
type Execute = (sql: string,
    message: (result: IStatementResult) => string) => Promise<IStatementResult>;

/** The session the diagram queries run on, as the Conn column names it. */
export const DIAGRAM_SESSION = "Diagram";

/** What the service needs from the extension. */
export interface IDiagramServiceHost {
    /**
     * Opens a session on a connection, or finds the one open.
     *
     * @param uri The connection.
     * @param name The session's name.
     *
     * @returns Its id.
     */
    connect(uri: string, name: string): Promise<string>;
    api(): Promise<IMariaDbApi>;
    /** Puts up a row in a connection's Actions, or replaces the one with its id. */
    put(connection: string, row: IActionRow): void;
}

export class DiagramService {
    #next = 0;

    public constructor(private readonly host: IDiagramServiceHost) { }

    /**
     * Lists a schema's diagrams.
     *
     * @param uri The connection.
     * @param schema The schema.
     *
     * @returns Their names, as the view has them.
     */
    public async listDiagrams(uri: string, schema: string): Promise<string[]> {
        return this.#run(uri, `Listing the diagrams of ${schema}`,
            async (execute) => {
                const view = await this.#viewOf(schema, execute);
                let names: string[] = [];
                await execute(listDiagramsSql(schema, view), (ran) => {
                    names = diagramNames(ran);

                    return `Listed ${counted(names.length, "diagram")} of `
                        + schema;
                });

                return names;
            });
    }

    /**
     * Reads every document of a schema's diagrams.
     *
     * @param uri The connection.
     * @param schema The schema.
     *
     * @returns The view's rows, and the name of the view read.
     */
    public async readDiagrams(uri: string,
        schema: string): Promise<IDiagramViewRows> {
        return this.#run(uri, `Reading the diagrams of ${schema}`,
            async (execute) => {
                const view = await this.#viewOf(schema, execute);
                let rows: IDiagramRow[] = [];
                await execute(readDiagramsSql(schema, view), (ran) => {
                    rows = diagramRows(ran);

                    return `Read ${counted(rows.length, "document")} of `
                        + `${schema}'s diagrams`;
                });

                return { view, rows };
            });
    }

    /**
     * Tells which name a schema's view has: looked up on every read, as an
     * upgrade deployment can rename it at any time.
     *
     * @param schema The schema.
     * @param execute Runs a statement of the action.
     *
     * @returns The view's name, `msm_metadata` where the schema has both.
     * @throws Where the schema has neither.
     */
    async #viewOf(schema: string, execute: Execute): Promise<string> {
        let view: string | undefined;
        await execute(hasDiagramsSql(schema), (looked) => {
            view = diagramsViewOf(looked);

            return view === undefined ? "Found no view"
                : `Found ${schema}.${view}`;
        });
        if (view === undefined) {
            throw new Error(`${schema} has no `
                + `${DIAGRAMS_VIEWS.join(" or ")} view.`);
        }

        return view;
    }

    /**
     * Runs statements on the Diagram session as one action, reporting it:
     * the spinner while it runs, then each statement with what it did - or,
     * where it failed, the run with the failed statement last.
     *
     * @param uri The connection.
     * @param running What is done, while it runs.
     * @param body Runs the statements; the last one's message is the
     *             action's.
     *
     * @returns What the body returns.
     * @throws Where a statement or the body failed.
     */
    async #run<T>(
        uri: string,
        running: string,
        body: (execute: Execute) => Promise<T>,
    ): Promise<T> {
        this.#next += 1;
        const id = `diagram-${String(this.#next)}-${String(Date.now())}`;
        const when = new Date();
        const started = performance.now();
        // As every action is put in the Actions (`mrsActionRow`).
        const put = (action: Omit<IMrsAction, "id" | "when">): void => {
            this.host.put(uri, mrsActionRow({ ...action, id, when }, uri,
                DIAGRAM_SESSION));
        };
        put({ message: `${running}…`, pending: true, elapsedMs: 0 });
        const statements: IMrsStatement[] = [];
        let value: T;
        try {
            // Opening the session is part of the run: where it fails, the
            // row says so too.
            const connectionId = await this.host.connect(uri,
                DIAGRAM_SESSION);
            const api = await this.host.api();
            value = await body(async (sql, message) => {
                const begun = performance.now();
                const result = await api.executeSql(connectionId, sql)
                    .catch((error: unknown): IStatementResult => {
                        return { error: errorText(error) };
                    });
                const elapsedMs = performance.now() - begun;
                // The server answers a failed statement with its error, not
                // a throw.
                if (result.error !== undefined) {
                    statements.push({ sql, message: result.error,
                        error: result.error, elapsedMs });
                    throw new Error(result.error);
                }
                statements.push({ sql, message: message(result), elapsedMs });

                return result;
            });
        } catch (error) {
            // `mrsActionRow` adds a row of its own for a failure that no
            // statement had (the session, the schema without a view).
            const text = errorText(error);
            put({ message: running, error: text, statements,
                elapsedMs: performance.now() - started });

            throw new Error(text);
        }
        put({ message: statements.at(-1)?.message ?? running, statements,
            elapsedMs: performance.now() - started });

        return value;
    }
}
