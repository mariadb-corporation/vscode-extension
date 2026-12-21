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
import { DIAGRAMS_VIEW, LEGACY_DIAGRAMS_VIEW } from "./modelFormat.js";

/**
 * Reads a schema's diagrams on a session of their own, "Diagram", and puts
 * every query in the Actions of its connection as it runs - first which
 * name the schema's view has (`msm_metadata`, or `msm_schema_diagrams`
 * before msm renamed it), then the view -: a row with the
 * spinner while it does, replaced by what it read or why it failed, the
 * statement beside it, the session in the Conn column.
 */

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
        const { result } = await this.#run(uri, schema, listDiagramsSql,
            `Listing the diagrams of ${schema}`, (ran) => {
                return `Listed ${counted(diagramNames(ran).length, "diagram")}`
                    + ` of ${schema}`;
            });

        return diagramNames(result);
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
        const { view, result } = await this.#run(uri, schema, readDiagramsSql,
            `Reading the diagrams of ${schema}`, (ran) => {
                return `Read ${counted(diagramRows(ran).length, "document")}`
                    + ` of ${schema}'s diagrams`;
            });

        return { view, rows: diagramRows(result) };
    }

    /**
     * Runs a query of a schema's view on the Diagram session, after the
     * look which name the view has, reporting both as one action.
     *
     * @param uri The connection.
     * @param schema The schema.
     * @param sqlOf The query, for the schema and its view's name.
     * @param running What is done, while it runs.
     * @param done What was done, from its result.
     *
     * @returns The name of the view and the query's result.
     * @throws Where a query failed, or the schema has no view.
     */
    async #run(
        uri: string,
        schema: string,
        sqlOf: (schema: string, view: string) => string,
        running: string,
        done: (result: IStatementResult) => string,
    ): Promise<{ view: string; result: IStatementResult }> {
        this.#next += 1;
        const id = `diagram-${String(this.#next)}-${String(Date.now())}`;
        const when = new Date();
        const started = performance.now();
        // As every action is put in the Actions (`mrsActionRow`): the
        // spinner while it runs, then the statement with what it did -
        // or, where it failed, the run with the failed statement under it.
        const put = (action: Omit<IMrsAction, "id" | "when">): void => {
            this.host.put(uri, mrsActionRow({ ...action, id, when }, uri,
                DIAGRAM_SESSION));
        };
        put({ message: `${running}…`, pending: true, elapsedMs: 0 });
        // The statements run so far, with what each did: the action's rows.
        const statements: IMrsStatement[] = [];
        const failed = (sql: string, error: string): Error => {
            const elapsedMs = performance.now() - started;
            put({
                message: running,
                error,
                statements: [...statements,
                    ...sql === "" ? [] : [{ sql, message: error, error,
                        elapsedMs }]],
                elapsedMs,
            });

            return new Error(error);
        };
        let connectionId: string;
        let api: IMariaDbApi;
        try {
            // Opening the session is part of the run: where it fails, the
            // row says so too.
            connectionId = await this.host.connect(uri, DIAGRAM_SESSION);
            api = await this.host.api();
        } catch (error) {
            throw failed("", errorText(error));
        }
        // Runs one statement, noting it with what it did.
        const execute = async (sql: string,
            message: (result: IStatementResult) => string,
        ): Promise<IStatementResult> => {
            const begun = performance.now();
            let result: IStatementResult;
            try {
                result = await api.executeSql(connectionId, sql);
            } catch (error) {
                throw failed(sql, errorText(error));
            }
            // The server answers a failed statement with its error, not a
            // throw.
            if (result.error !== undefined) {
                throw failed(sql, result.error);
            }

            statements.push({ sql, message: message(result),
                elapsedMs: performance.now() - begun });

            return result;
        };

        const view = diagramsViewOf(await execute(hasDiagramsSql(schema),
            (looked) => {
                const found = diagramsViewOf(looked);

                return found === undefined ? "Found no view"
                    : `Found ${schema}.${found}`;
            }));
        if (view === undefined) {
            throw failed("", `${schema} has no ${DIAGRAMS_VIEW} `
                + `(or ${LEGACY_DIAGRAMS_VIEW}) view.`);
        }
        const result = await execute(sqlOf(schema, view), done);
        put({ message: done(result), statements,
            elapsedMs: performance.now() - started });

        return { view, result };
    }
}
