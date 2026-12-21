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

import { fieldOf, rowsOf, type IStatementResult } from "../mcp/types.js";
import { escapeString, quoteIdentifier } from "../sql/queryBuilder.js";
import {
    DIAGRAMS_VIEW,
    DIAGRAMS_VIEWS,
    type IDiagramRow,
} from "./modelFormat.js";

/**
 * The statements that read a schema's diagrams out of its `msm_metadata`
 * view - `msm_schema_diagrams` before msm renamed it - and what their
 * results mean. Pure, so both the Connections tree and the diagram viewer
 * use them and tests can check them without a server.
 */

/** A schema's view's rows, and which of its names the view had. */
export interface IDiagramViewRows {
    view: string;
    rows: IDiagramRow[];
}

/**
 * Which names of the view a schema has: asked when the schema is expanded,
 * and before its diagrams are read, so it is one look into the data
 * dictionary rather than a listing of all views.
 *
 * @param schema The schema.
 *
 * @returns The statement; it returns a row (`TABLE_NAME`) for each name
 *          the schema has a view of.
 */
export const hasDiagramsSql = (schema: string): string => {
    const names = DIAGRAMS_VIEWS.map((name) => {
        return `'${name}'`;
    }).join(", ");

    return "SELECT TABLE_NAME FROM information_schema.TABLES "
        + `WHERE TABLE_SCHEMA = '${escapeString(schema)}' `
        + `AND TABLE_NAME IN (${names}) AND TABLE_TYPE = 'VIEW'`;
};

/**
 * The names of a schema's diagrams, as the view lists them; the schema
 * definition's row is left out by its format.
 *
 * @param schema The schema.
 * @param view The name of its view, as `diagramsViewOf` tells it.
 *
 * @returns The statement.
 */
export const listDiagramsSql = (schema: string,
    view: string = DIAGRAMS_VIEW): string => {
    return `SELECT \`name\` FROM ${quoteIdentifier(schema)}.`
        + `${quoteIdentifier(view)} WHERE \`format\` LIKE '%diagram%'`;
};

/**
 * Every document of a schema's diagrams: the schema definition and each
 * diagram.
 *
 * @param schema The schema.
 * @param view The name of its view, as `diagramsViewOf` tells it.
 *
 * @returns The statement.
 */
export const readDiagramsSql = (schema: string,
    view: string = DIAGRAMS_VIEW): string => {
    return `SELECT \`name\`, \`format\`, \`document\` FROM `
        + `${quoteIdentifier(schema)}.${quoteIdentifier(view)}`;
};

/**
 * @param result The result of `hasDiagramsSql`.
 *
 * @returns The name of the schema's view to read: `msm_metadata` where the
 *          schema has both (a development sandbox can, for a while), else
 *          the one it has; nothing where it has neither.
 */
export const diagramsViewOf = (result: IStatementResult): string | undefined => {
    const names = new Set(rowsOf(result).map((row) => {
        return fieldOf(row, "TABLE_NAME");
    }));

    return DIAGRAMS_VIEWS.find((name) => { return names.has(name); });
};

/**
 * @param result The result of `hasDiagramsSql`.
 *
 * @returns Whether the schema has the view, by either name.
 */
export const hasDiagrams = (result: IStatementResult): boolean => {
    return diagramsViewOf(result) !== undefined;
};

/**
 * @param result The result of `listDiagramsSql`.
 *
 * @returns The diagrams' names.
 */
export const diagramNames = (result: IStatementResult): string[] => {
    return rowsOf(result).map((row) => { return String(row.name); });
};

/**
 * @param result The result of `readDiagramsSql`.
 *
 * @returns The view's rows.
 */
export const diagramRows = (result: IStatementResult): IDiagramRow[] => {
    return rowsOf(result).map((row) => {
        return {
            name: String(row.name),
            format: String(row.format),
            document: row.document,
        };
    });
};
