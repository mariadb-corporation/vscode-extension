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
 * What the schema editor edits, the statements its Apply runs and what
 * stands in their way. Pure, shared by the extension and the page, so the
 * SQL the preview shows is the SQL that runs.
 */

import { escapeString, quoteIdentifier } from "../sql/queryBuilder.js";
import type { ICollationChoice } from "../tableEditor/tableEditorProtocol.js";

/** A schema's attributes, as the editor's fields hold them. */
export interface ISchemaFields {
    name: string;
    /** Its default character set; "" leaves it to the server. */
    charset: string;
    /** Its default collation; "" leaves it to the character set. */
    collation: string;
    comment: string;
}

/** Which schema an editor edits: a new one where `schema` is left out. */
export interface ISchemaEditorTarget {
    /** The connection's URI. */
    connection: string;
    schema?: string;
}

/** What the page is loaded with. */
export interface ISchemaEditorData {
    /** The schema as it is on the server; left out for a new one. */
    original?: ISchemaFields;
    /** Every collation of the server, with its character set. */
    collations: ICollationChoice[];
    /** What a schema made without a character set gets. */
    serverCharset: string;
    serverCollation: string;
    /**
     * Whether the server keeps a comment on a schema: MariaDB from 10.5
     * does, MySQL does not.
     */
    commentSupported: boolean;
}

/** The longest name a schema can have. */
export const SCHEMA_NAME_LENGTH = 64;

/** The longest comment a schema can have. */
export const SCHEMA_COMMENT_LENGTH = 1024;

/** A new schema's fields: all left to the server. */
export const EMPTY_SCHEMA_FIELDS: ISchemaFields = {
    name: "", charset: "", collation: "", comment: "",
};

/**
 * @param target A schema, or a new one.
 *
 * @returns What tells its editor from every other.
 */
export const schemaEditorKey = (target: ISchemaEditorTarget): string => {
    return `${target.connection}|${target.schema ?? ""}`;
};

/**
 * @param collations The server's collations.
 *
 * @returns Its character sets, by name.
 */
export const charsetsOf = (collations: ICollationChoice[]): string[] => {
    return [...new Set(collations.map((choice) => {
        return choice.charset;
    }))].sort();
};

/**
 * @param collations The server's collations.
 * @param charset A character set.
 *
 * @returns The collations of that character set, by name.
 */
export const collationsOf = (
    collations: ICollationChoice[],
    charset: string,
): string[] => {
    return collations.filter((choice) => {
        return choice.charset === charset;
    }).map((choice) => { return choice.collation; }).sort();
};

/**
 * @param listed Names a list offers.
 * @param own The one a schema has; "" for none.
 *
 * @returns The list, with the schema's own name added where it is missing.
 */
export const withOwn = (listed: string[], own: string): string[] => {
    return own === "" || listed.includes(own) ? listed : [...listed, own].sort();
};

/**
 * @param fields The fields as typed.
 * @param original The schema as it is; left out for a new one.
 *
 * @returns Why they cannot be applied; empty where they can.
 */
export const schemaProblems = (
    fields: ISchemaFields,
    original?: ISchemaFields,
): string[] => {
    const problems: string[] = [];
    if (original === undefined) {
        if (fields.name === "") {
            problems.push("The schema needs a name.");
        } else if (fields.name.length > SCHEMA_NAME_LENGTH) {
            problems.push(`A schema's name has at most ${SCHEMA_NAME_LENGTH} `
                + "characters.");
        } else if (fields.name.endsWith(" ")) {
            problems.push("A schema's name cannot end with a space.");
        }
    }
    if (fields.comment.length > SCHEMA_COMMENT_LENGTH) {
        problems.push(`A schema's comment has at most ${
            SCHEMA_COMMENT_LENGTH} characters.`);
    }

    return problems;
};

/**
 * @param fields The fields.
 *
 * @returns The CHARACTER SET and COLLATE clauses they come to.
 */
const charsetClauses = (fields: ISchemaFields): string[] => {
    return [
        ...(fields.charset === "" ? [] : [`CHARACTER SET ${fields.charset}`]),
        ...(fields.collation === "" ? [] : [`COLLATE ${fields.collation}`]),
    ];
};

/**
 * @param fields The fields.
 *
 * @returns The COMMENT clause of their comment.
 */
const commentClause = (fields: ISchemaFields): string => {
    return `COMMENT '${escapeString(fields.comment)}'`;
};

/**
 * The statements an Apply runs: a CREATE SCHEMA for a new schema, and for
 * one that is there an ALTER SCHEMA of what changed - never its name,
 * which MariaDB cannot change.
 *
 * @param fields The fields as typed.
 * @param original The schema as it is; left out for a new one.
 *
 * @returns The statements, without their `;`; none where nothing changed.
 */
export const schemaStatements = (
    fields: ISchemaFields,
    original?: ISchemaFields,
): string[] => {
    if (original === undefined) {
        return [[
            `CREATE SCHEMA ${quoteIdentifier(fields.name)}`,
            ...charsetClauses(fields),
            ...(fields.comment === "" ? [] : [commentClause(fields)]),
        ].join("\n    ")];
    }
    const clauses = [
        // A collation left to the character set is set by naming the
        // character set alone, so the two always go together.
        ...(fields.charset === original.charset
            && fields.collation === original.collation
            ? [] : charsetClauses(fields)),
        ...(fields.comment === original.comment
            ? [] : [commentClause(fields)]),
    ];

    return clauses.length === 0 ? [] : [[
        `ALTER SCHEMA ${quoteIdentifier(original.name)}`, ...clauses,
    ].join("\n    ")];
};

/**
 * @param statements Statements without their `;`.
 *
 * @returns Them as a script, as the preview shows and Copy SQL copies it.
 */
export const scriptOf = (statements: string[]): string => {
    return statements.map((statement) => {
        return `${statement};`;
    }).join("\n\n");
};
