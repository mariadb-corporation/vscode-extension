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
 * Reads what the schema editor shows of a server: the schema, where it
 * edits one, the collations it offers and the server's own defaults.
 */

import { fieldOf } from "../mcp/types.js";
import { escapeString, quoteIdentifier } from "../sql/queryBuilder.js";
import type { ICollationChoice } from "../tableEditor/tableEditorProtocol.js";
import type { ISchemaEditorData } from "./schemaFields.js";

/** A row of a result set, its columns by name. */
type Row = Record<string, unknown>;

/** Runs a query on the connection, its rows as objects. */
export type SchemaQuery = (sql: string) => Promise<Row[]>;

/** A schema every server has: read for the columns SCHEMATA has. */
const ALWAYS_THERE = "information_schema";

/** The server's collations, each with a character set it goes with. */
export const COLLATIONS_SQL = "SELECT * FROM "
    + "information_schema.COLLATION_CHARACTER_SET_APPLICABILITY";

/** What a schema made without a character set gets. */
export const SERVER_DEFAULTS_SQL = "SELECT @@character_set_server AS "
    + "charset, @@collation_server AS collation";

/**
 * @param schema A schema.
 *
 * @returns The query for its row of `information_schema.SCHEMATA`: every
 *          column, as servers differ in which they have.
 */
export const schemataSql = (schema: string): string => {
    // The name as an identifier would not do: it is compared as a string.
    return "SELECT * FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = "
        + `'${escapeString(schema)}'`;
};

/**
 * @param rows The rows of `COLLATIONS_SQL`.
 *
 * @returns The collations by character set and name. MariaDB's collations
 *          that go with several character sets (`uca1400_ai_ci`) are named
 *          in full, as a schema takes them (`utf8mb4_uca1400_ai_ci`).
 */
export const collationChoicesOf = (rows: Row[]): ICollationChoice[] => {
    return rows.flatMap((row) => {
        const charset = fieldOf(row, "CHARACTER_SET_NAME");
        const collation = fieldOf(row, "FULL_COLLATION_NAME")
            ?? fieldOf(row, "COLLATION_NAME");

        return charset === undefined || collation === undefined
            ? [] : [{ charset, collation }];
    }).sort((left, right) => {
        return left.charset.localeCompare(right.charset)
            || left.collation.localeCompare(right.collation);
    });
};

/**
 * @param query Runs a query on the connection.
 * @param schema The schema to edit; left out for a new one.
 *
 * @returns What the editor shows. Rejects where the schema is gone.
 */
export const readSchema = async (
    query: SchemaQuery,
    schema?: string,
): Promise<ISchemaEditorData> => {
    const [schemata, collations, defaults] = await Promise.all([
        query(schemataSql(schema ?? ALWAYS_THERE)),
        query(COLLATIONS_SQL),
        query(SERVER_DEFAULTS_SQL),
    ]);
    const row = schemata[0];
    if (row === undefined && schema !== undefined) {
        throw new Error(`The schema ${quoteIdentifier(schema)} is not on the `
            + "server, or your account may not see it.");
    }
    const commentSupported = row !== undefined
        && Object.keys(row).some((key) => {
            return key.toLowerCase() === "schema_comment";
        });

    return {
        ...(schema === undefined || row === undefined ? {} : {
            original: {
                name: schema,
                charset: fieldOf(row, "DEFAULT_CHARACTER_SET_NAME") ?? "",
                collation: fieldOf(row, "DEFAULT_COLLATION_NAME") ?? "",
                comment: fieldOf(row, "SCHEMA_COMMENT") ?? "",
            },
        }),
        collations: collationChoicesOf(collations),
        serverCharset: fieldOf(defaults[0] ?? {}, "charset") ?? "",
        serverCollation: fieldOf(defaults[0] ?? {}, "collation") ?? "",
        commentSupported,
    };
};
