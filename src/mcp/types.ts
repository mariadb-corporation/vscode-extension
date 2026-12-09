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
 * Which list of connections a `db.*_connection` call works on.
 *
 * `mcp` is the shared list that `mcp.setup` curates and every MCP client on
 * this machine can open; `gui` is the list this extension manages for itself.
 * They are stored apart, so the same server can be in both under different
 * credentials, and an entry has to be deleted from the list it is in.
 *
 * Only a server started with `--gui` knows about the second one at all.
 */
export const CONNECTION_KINDS = ["mcp", "gui"] as const;

export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

/** One entry of `db.list_schemas`. */
export interface ISchemaInfo {
    schema_name: string;
    schema_type: string;
    schema_comment: string;
}

/**
 * What a listing is asked for: a page and a name filter. Without a
 * `limit` the whole listing comes back; a page shorter than `limit` is the
 * last (see `IPageRequest`).
 */
export interface IListOptions extends Partial<IPageRequest> {
    /**
     * Only names starting with this, whatever their case. Plain text: the
     * server escapes `%` and `_`. Empty or left out, no filter.
     */
    namePrefix?: string;
}

/** What `db.list_schemas` is asked for, beyond the connection. */
export interface IListSchemasOptions extends IListOptions {
    /**
     * False leaves the server's own schemas out, on the server, before the
     * page is cut - so a page of 200 holds 200 user schemas. Default true.
     */
    includeSystemSchemas?: boolean;
}

/**
 * What `db.list_objects` is asked for, beyond the connection, schema and
 * type: a page and a name filter (see `IListOptions`), and given names.
 */
export interface IListObjectsOptions extends IListOptions {
    /**
     * Only the objects of these names, whatever their case; one the schema
     * does not hold is left out of the answer. A server before
     * `object_type: "all"` (mariadb-shell-plugins #178) refuses the call.
     * Left out, no such filter.
     */
    objectNames?: readonly string[];
}

/** The object types `db.list_objects` understands. */
export const OBJECT_TYPES = [
    "table",
    "view",
    "function",
    "procedure",
    "sequence",
    "trigger",
    "event",
] as const;

export type ObjectType = (typeof OBJECT_TYPES)[number];

/**
 * The caption each object group is shown under, in the Connections view
 * and on the Overview's Database Instance page.
 */
export const OBJECT_GROUP_LABELS: Record<ObjectType, string> = {
    table: "Tables",
    view: "Views",
    function: "Functions",
    procedure: "Procedures",
    sequence: "Sequences",
    trigger: "Triggers",
    event: "Events",
};

/** What one object of each type is called, as a title has it. */
export const OBJECT_TYPE_LABELS: Record<ObjectType, string> = {
    table: "Table",
    view: "View",
    function: "Function",
    procedure: "Procedure",
    sequence: "Sequence",
    trigger: "Trigger",
    event: "Event",
};

/**
 * What `db.list_objects` lists: one type, or - on a server with
 * mariadb-shell-plugins #178; one before it refuses the call - several
 * types or `"all"` of them in one list, each entry then saying its `type`.
 */
export type ObjectTypes = ObjectType | "all" | readonly ObjectType[];

/** One entry of `db.list_objects`. */
export interface IObjectInfo {
    name: string;
    /** What it is, where several types were listed at once. */
    type?: ObjectType;
    /** Tables and views carry a comment. */
    comment?: string;
    /** Sequences carry their value data type. */
    datatype?: string;
}

/** One column of a table, as `db.get_object_details` describes it. */
export interface IColumnDetails {
    name: string;
    datatype: string;
    /** 1 when the column is NOT NULL. */
    not_null: number;
    /** 1 when the column is part of the primary key. */
    is_primary: number;
    is_unique: number;
    is_generated: number;
    /** "auto_inc", "rev_uuid" or null. */
    id_generation: string | null;
    comment: string;
    column_default: string | null;
    charset?: string | null;
    collation?: string | null;
}

/** One constrained column of a table, as `db.get_object_details` lists it. */
export interface IConstraintDetails {
    constraint_name: string;
    /** `PRIMARY KEY`, `UNIQUE`, `FOREIGN KEY` or `CHECK`. */
    constraint_type: string;
    /** Null for a CHECK constraint. */
    column_name: string | null;
}

/**
 * A foreign key of a table or onto it: `n:1` points from the table to
 * another, `1:n` and `1:1` from another to the table.
 */
export interface IReferenceDetails {
    /** The other table. */
    name: string;
    ref_column_names: string;
    reference_mapping: {
        kind: "n:1" | "1:n" | "1:1";
        /** `schema.name` of the foreign key. */
        constraint: string;
        to_many?: boolean;
        referenced_schema?: string;
        referenced_table?: string;
        /** `base` is the column of the table holding the key. */
        column_mapping: Array<{ base: string; ref: string }>;
    };
    table_schema: string;
    table_name: string;
}

/** A parameter of a stored routine, as `db.get_object_details` lists it. */
export interface IParameterDetails {
    name: string;
    /** `IN`, `OUT`, `INOUT`; null for a function's. */
    mode: string | null;
    datatype: string;
    parameter_default: string | null;
}

/** What `db.get_object_details` returns, by the object's type. */
export interface IObjectDetails {
    basic: {
        schema: string;
        name: string;
        type: string;
        comment?: string | null;
    };
    /** A table's and a view's. */
    columns?: IColumnDetails[];
    /** A table's. */
    constraints?: IConstraintDetails[];
    /** A table's, both ways. */
    references?: IReferenceDetails[];
    /** A routine's. */
    parameters?: IParameterDetails[];
    /** What a function returns; null for a procedure. */
    returns?: string | null;
    /**
     * A sequence's, trigger's or event's own: INFORMATION_SCHEMA's
     * columns, lower case.
     */
    details?: Record<string, unknown>;
}

/**
 * What `db.get_schema_columns` answers: a schema's tables and views, with
 * their columns, keys and outgoing foreign keys, a page at a time. Passed
 * to the language server as it comes, so only the envelope is typed.
 */
export interface ISchemaColumns {
    schema: string;
    objects: Array<Record<string, unknown>>;
    /** Whether a later `offset` has more. */
    has_more_pages?: boolean;
}

/** Which of a schema's objects `db.get_schema_columns` reads. */
export interface ISchemaColumnsOptions extends Partial<IPageRequest> {
    /** Only these; the server opens only their tables. */
    objectNames?: string[];
}

/** One warning a statement produced, as `SHOW WARNINGS` reports it. */
export interface IStatementWarning {
    /** `Warning`, `Note` or `Error`, in the server's own words. */
    level: string;
    code: number;
    message: string;
}

/**
 * One result column's metadata, as the shell reports it: its type and
 * its flags.
 */
export interface IColumnMetadata {
    /**
     * The `mysql.Type` name: `INT`, `STRING`, `BYTES` (BINARY, VARBINARY,
     * BLOB and VECTOR alike), `JSON`, `GEOMETRY`, `DATETIME`, ...
     */
    type?: string;
    /** `NOT_NULL`, `PRI_KEY`, `BLOB`, `BINARY`, `AUTO_INCREMENT`, ... */
    flags?: string[];
}

/** One result set: its column labels and its rows, keyed by them. */
export interface IResultSetData {
    columns: string[];
    rows: Array<Record<string, unknown>>;
    /**
     * Each column's metadata, in the order of `columns`. Absent on a shell
     * that predates it.
     */
    column_metadata?: IColumnMetadata[];
    /**
     * Set where the call's limit was added to the statement: true when
     * there are rows past the ones returned, false on the last page.
     * Absent where the statement ran as written - it limits itself, or
     * is no SELECT - and on a shell that predates paging, whose rows are
     * then all of them.
     */
    has_more_pages?: boolean;
}

/**
 * One statement's result, as `db.execute_sql` and `db.execute_sql_script`
 * report it.
 *
 * The fields below `result_sets` were added to the MCP plugin for this
 * extension and are all optional, because a shell old enough to predate
 * them still satisfies the minimum version. Everything that reads them
 * falls back to what can be worked out without them.
 */
export interface IStatementResult {
    affected_items_count?: number;
    warnings_count?: number;
    /**
     * What each of those warnings said. Absent where the statement
     * produced none, and where the shell is too old to report the texts -
     * `warnings_count` is the older field and can be there without this.
     */
    warnings?: IStatementWarning[];
    session_restarted?: boolean;
    /**
     * Every result set the statement returned, in order: none for one
     * that returns no rows, one per SELECT a called procedure runs. Absent
     * on a failed statement. A shell that predates the list reports its
     * one set as `columns` and `rows` instead, which `MariaDbApi` turns
     * into this.
     */
    result_sets?: IResultSetData[];

    /** Its position among the script's non-empty statements, from 0. */
    statement_index?: number;
    /** How long the statement took, in seconds. */
    execution_time?: number;
    /**
     * Set instead of a result when the statement failed. The script stops
     * here unless it was run with `stopOnError` false.
     */
    error?: string;
    /** The failing statement's text, abbreviated. */
    statement?: string;
    /**
     * On a script's last entry, when the sql_mode was asked for: how the
     * script was split. Absent from a shell that predates the argument -
     * which then split it with `"..."` as a string, whatever was asked.
     */
    ansi_quotes?: boolean;
    /**
     * On a script's last entry, when asked for: the session's sql_mode
     * once the script was over. Absent where it could not be read.
     */
    sql_mode?: string;
}

/**
 * @param result A statement's result.
 *
 * @returns The value of its first cell, where it has one.
 */
export const firstCell = (result: IStatementResult | undefined): unknown => {
    const row = result?.result_sets?.[0]?.rows[0];

    return row === undefined ? undefined : Object.values(row)[0];
};

/**
 * @param result A statement's result.
 *
 * @returns Its first result set's rows.
 * @throws If the statement failed.
 */
export const rowsOf = (result: IStatementResult): Array<Record<string, unknown>> => {
    if (result.error !== undefined) {
        throw new Error(result.error);
    }

    return result.result_sets?.[0]?.rows ?? [];
};

/**
 * @param row A result row.
 * @param name A column of it, looked up without regard to case: servers
 *        differ in it.
 *
 * @returns The value as text; undefined where the row has no such column
 *          or it is NULL.
 */
export const fieldOf = (row: Record<string, unknown>,
    name: string): string | undefined => {
    const key = Object.keys(row).find((candidate) => {
        return candidate.toLowerCase() === name.toLowerCase();
    });
    const value = key === undefined ? undefined : row[key];

    return value === undefined || value === null ? undefined : String(value);
};

/** How `db.execute_sql_script` is to treat a script, beyond running it. */
export interface IScriptOptions {
    /** Split it with `"..."` as an identifier, as under ANSI_QUOTES. */
    ansiQuotes?: boolean;
    /** Report the split and the session's sql_mode on the last entry. */
    reportSqlMode?: boolean;
}

/** Which rows of a statement's result to fetch. */
export interface IPageRequest {
    /** The most rows to return. */
    limit: number;
    /** How many rows to skip first. */
    offset?: number;
}

/**
 * The database side of the MCP server, as the extension uses it. Keeping it
 * behind an interface is what lets the tree, the editor toolbar and the
 * result panel be tested without a shell.
 */
/**
 * The colors a connection can be shown in, by the names the MCP server
 * stores. The server refuses any other.
 */
export const CONNECTION_COLORS = [
    "red", "orange", "yellow", "green", "blue", "purple",
] as const;

export type ConnectionColor = typeof CONNECTION_COLORS[number];

/**
 * How a connection is shown: the server keeps these next to the connection
 * but outside the secret store, and reports them in GUI mode only. Each one
 * left undefined is left as it is; `""` clears a caption or a color, and `/`
 * is the top-level folder.
 */
export interface IConnectionDetails {
    /** `/` for the top level, otherwise `/Folder/Subfolder`. */
    path?: string;
    /** What to show instead of the URI. */
    caption?: string;
    color?: ConnectionColor | "";
}

/**
 * A configured connection and how it is shown, as `db.list_connections`
 * reports it in GUI mode.
 */
export interface IConnectionEntry {
    uri: string;
    /** `/` for the top level, otherwise `/Folder/Subfolder`. */
    path: string;
    /**
     * The list it is in, where the server said. It does in answer to
     * `kind: "all"`; a server that predates that says nothing.
     */
    kind?: ConnectionKind;
    /** The caption; undefined for none, or from a server without them. */
    caption?: string;
    /** The color; undefined for none, or one this extension does not know. */
    color?: ConnectionColor;
}

/** What `db.list_connections` takes in GUI mode to report both lists. */
export const ALL_CONNECTION_KINDS = "all";

export interface IMariaDbApi {
    listConnections(kind?: ConnectionKind): Promise<string[]>;
    listConnectionEntries(
        kind?: ConnectionKind | typeof ALL_CONNECTION_KINDS,
    ): Promise<IConnectionEntry[]>;
    addConnection(
        uri: string,
        password: string,
        kind?: ConnectionKind,
        verify?: boolean,
        details?: IConnectionDetails,
    ): Promise<string>;
    deleteConnection(uri: string, kind?: ConnectionKind): Promise<string>;
    testConnection(uri: string, password?: string): Promise<string>;
    updateConnection(
        uri: string,
        newUri?: string,
        kind?: ConnectionKind,
        newKind?: ConnectionKind,
        password?: string,
        newDetails?: IConnectionDetails,
    ): Promise<string>;
    connect(uri: string): Promise<string>;
    close(connectionId: string): Promise<void>;
    listSchemas(
        connectionId: string,
        options?: IListSchemasOptions,
    ): Promise<ISchemaInfo[]>;
    listObjects(
        connectionId: string,
        schemaName: string,
        objectType: ObjectTypes,
        options?: IListObjectsOptions,
    ): Promise<IObjectInfo[]>;
    getObjectDetails(
        connectionId: string,
        schemaName: string,
        objectName: string,
        objectType: ObjectType,
    ): Promise<IObjectDetails>;
    getSchemaColumns(
        connectionId: string,
        schemaName: string,
        options?: ISchemaColumnsOptions,
    ): Promise<ISchemaColumns>;
    /**
     * @param name A tool.
     * @param argument One of its arguments; left out, the tool alone.
     *
     * @returns Whether the MCP server has it, taking the argument - one
     *          that predates them does not, whatever its version says. A
     *          server whose tools cannot be listed is taken to have them
     *          all.
     */
    hasTool(name: string, argument?: string): Promise<boolean>;
    executeScript(
        connectionId: string,
        sqlScript: string,
        stopOnError?: boolean,
        limit?: number,
        options?: IScriptOptions,
    ): Promise<IStatementResult[]>;
    executeSql(
        connectionId: string,
        sql: string,
        page?: IPageRequest,
    ): Promise<IStatementResult>;
}
