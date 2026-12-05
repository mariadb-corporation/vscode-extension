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
 * The language server's `mariadb/dbCall` requests: with `--mcp` it reads
 * a connection's catalog by asking for `db.*` tool calls, which the
 * extension makes on the MCP server it has, on the connection it has
 * open on that URI - or opens for it.
 */

import { withDefaultScheme } from "../connections/connectionUri.js";
import {
    OBJECT_TYPES,
    type IListOptions,
    type IMariaDbApi,
    type ISchemaColumnsOptions,
    type ObjectType,
    type ObjectTypes,
} from "../mcp/types.js";

/** The request, server to client. */
export const DB_CALL_REQUEST = "mariadb/dbCall";

/** What the server asks for. */
export interface IDbCallParams {
    /** The connection URI, as the document's context named it. */
    connection: string;
    /** The tool: `db.list_schemas`, `db.list_objects`, ... */
    tool: string;
    /** Its arguments, less `connection_id`, which the extension supplies. */
    arguments: Record<string, unknown>;
}

/**
 * A call that cannot be made. `permanent` says that asking again would
 * fail the same way, so the server does not retry.
 */
export class DbCallError extends Error {
    public constructor(message: string, public readonly permanent: boolean) {
        super(message);
    }
}

/** What answering needs from the rest of the extension. */
export interface IDbCallHost {
    /** The configured connections' URIs. */
    listConnections(): Promise<string[]>;
    /**
     * @param uri A configured connection.
     *
     * @returns The UUID of a connection open on it, opened if need be.
     */
    connect(uri: string): Promise<string>;
    /** The MCP server's API, starting it if need be. */
    api(): Promise<IMariaDbApi>;
    /** Notes what was refused, where a mismatch would otherwise go unseen. */
    log(message: string): void;
}

/**
 * A statement as it is compared: runs of blanks as one space, no blanks
 * or `;` at the ends - so the server may lay its statement out anew.
 *
 * @param sql The statement.
 *
 * @returns Its comparable form.
 */
const normalized = (sql: string): string => {
    return sql.replace(/\s+/gu, " ").trim().replace(/\s*;$/u, "");
};

/**
 * The statements `db.execute_sql` may run, compared as {@link normalized}
 * says: the server's own, so it cannot run anything else on the user's
 * credentials. Kept in sync by hand with lsp-server (`k_server_sql` in
 * `libs/mariadblanguageserver/src/mcp_catalog.cc`): a statement the server
 * adds or changes there is refused here until this list has it too.
 */
export const ALLOWED_SQL: ReadonlySet<string> = new Set([
    "SELECT @@sql_mode AS sql_mode, VERSION() AS version, DATABASE() AS schema_name",
]);

const ALLOWED = new Set([...ALLOWED_SQL].map(normalized));

const text = (args: Record<string, unknown>, name: string): string => {
    const value = args[name];
    if (typeof value !== "string") {
        throw new DbCallError(`${name} has to be a string`, true);
    }

    return value;
};

/**
 * @param args A call's arguments.
 * @param name One that may be left out.
 * @param least The smallest it may be.
 *
 * @returns It, a whole number of at least `least`, where it is given.
 */
const count = (args: Record<string, unknown>, name: string,
    least: number): number | undefined => {
    const value = args[name];
    if (value === undefined) {
        return undefined;
    }
    if (typeof value !== "number" || !Number.isInteger(value)
        || value < least) {
        throw new DbCallError(
            `${name} has to be a whole number of at least ${least}`, true);
    }

    return value;
};

/**
 * @param args A call's arguments.
 * @param name One that may be left out.
 *
 * @returns It, where it is given: a list of strings.
 */
const names = (args: Record<string, unknown>,
    name: string): string[] | undefined => {
    const value = args[name];
    if (value !== undefined && (!Array.isArray(value)
        || !value.every((each) => { return typeof each === "string"; }))) {
        throw new DbCallError(`${name} has to be a list of names`, true);
    }

    return value as string[] | undefined;
};

/**
 * @param args `db.get_schema_columns`'s arguments, less the schema.
 *
 * @returns Them, as the API takes them: only those given.
 */
const schemaColumnsOptions = (
    args: Record<string, unknown>,
): ISchemaColumnsOptions => {
    return {
        objectNames: names(args, "object_names"),
        limit: count(args, "limit", 1),
        offset: count(args, "offset", 0),
    };
};

/**
 * @param args A call's arguments.
 * @param name One that may be left out.
 *
 * @returns It, where it is given: a string.
 */
const optionalText = (args: Record<string, unknown>,
    name: string): string | undefined => {
    return args[name] === undefined ? undefined : text(args, name);
};

/**
 * A listing's page and name filter, which bound what the server is asked
 * for: dropped, a listing meant to be one page would read every schema
 * or object.
 *
 * @param args A listing tool's arguments.
 *
 * @returns Them, as the API takes them: only those given.
 */
const listOptions = (args: Record<string, unknown>): IListOptions => {
    return {
        limit: count(args, "limit", 1),
        offset: count(args, "offset", 0),
        namePrefix: optionalText(args, "name_prefix"),
    };
};

/**
 * @param value One object type, as the server sent it.
 *
 * @returns It, if it is one `db.list_objects` understands; refused for
 *          good otherwise.
 */
const checkedType = (value: unknown): ObjectType => {
    if (!(OBJECT_TYPES as readonly unknown[]).includes(value)) {
        throw new DbCallError(`${String(value)} is not an object type`, true);
    }

    return value as ObjectType;
};

const objectType = (args: Record<string, unknown>): ObjectType => {
    return checkedType(text(args, "object_type"));
};

/**
 * @param args `db.list_objects`'s arguments.
 *
 * @returns What to list: a type, or `"all"` or a list of types for one
 *          list of them (mariadb-shell-plugins #178; see
 *          `newerArgument` for a plugin before it).
 */
const objectTypes = (args: Record<string, unknown>): ObjectTypes => {
    const value = args.object_type;
    if (value === "all") {
        return value;
    }
    if (!Array.isArray(value)) {
        return objectType(args);
    }
    return value.map(checkedType);
};

/** A tool's call, its arguments checked: made once a connection is open. */
type DbCall = (api: IMariaDbApi, connectionId: string) => Promise<unknown>;

/**
 * The tools the server may ask for, anything else refused: each checks
 * its arguments - before anything is opened, a bad one refused for good -
 * and returns the call to make.
 */
const TOOLS: Record<string, (args: Record<string, unknown>,
    host: IDbCallHost) => DbCall> = {
    "db.list_schemas": (args) => {
        const system = args.include_system_schemas;
        if (system !== undefined && typeof system !== "boolean") {
            throw new DbCallError(
                "include_system_schemas has to be true or false", true);
        }
        const options = { ...listOptions(args),
            includeSystemSchemas: system };

        return (api, id) => { return api.listSchemas(id, options); };
    },
    "db.list_objects": (args) => {
        const schema = text(args, "schema_name");
        const type = objectTypes(args);
        const options = { ...listOptions(args),
            objectNames: names(args, "object_names") };

        return (api, id) => {
            return api.listObjects(id, schema, type, options);
        };
    },
    "db.get_object_details": (args) => {
        const schema = text(args, "schema_name");
        const name = text(args, "object_name");
        const type = objectType(args);

        return (api, id) => {
            return api.getObjectDetails(id, schema, name, type);
        };
    },
    // A whole schema at once, so the server need not read table by table.
    "db.get_schema_columns": (args) => {
        const schema = text(args, "schema_name");
        const options = schemaColumnsOptions(args);

        return (api, id) => {
            return api.getSchemaColumns(id, schema, options);
        };
    },
    "db.execute_sql": (args, host) => {
        const sql = text(args, "sql");
        if (!ALLOWED.has(normalized(sql))) {
            // Refused for good, so the server will not say it again: a
            // server newer than ALLOWED_SQL shows here, or nowhere.
            host.log("Refused SQL the language server asked to run, which "
                + "is not in ALLOWED_SQL (src/lsp/dbCall.ts; a mariadb-lsp "
                + `newer than this extension?): ${sql}`);
            throw new DbCallError(
                "the extension runs only the server's own statements", true);
        }

        return (api, id) => { return api.executeSql(id, sql); };
    },
};

/**
 * @param tool The tool the server asked for.
 * @param args Its arguments.
 *
 * @returns The argument of the plugin's tool the call needs beyond the
 *          tool itself: `object_names`, for given names and for all types
 *          or a list of them - all three came with mariadb-shell-plugins
 *          #178. A plugin before it would ignore the names and list
 *          everything, and fails `"all"` as it would a typo, which the
 *          server could not tell from a lost connection.
 */
const newerArgument = (tool: string,
    args: Record<string, unknown>): string | undefined => {
    const type = args.object_type;

    return tool === "db.list_objects" && (Array.isArray(type)
        || type === "all" || args.object_names !== undefined)
        ? "object_names" : undefined;
};

/**
 * Makes the call the server asked for.
 *
 * @param host The connections and the API.
 * @param params What the server asked for.
 *
 * @returns The tool's result, as the typed API decodes it.
 */
export const answerDbCall = async (
    host: IDbCallHost,
    params: IDbCallParams,
): Promise<unknown> => {
    const tool = Object.hasOwn(TOOLS, params.tool)
        ? TOOLS[params.tool] : undefined;
    if (tool === undefined) {
        throw new DbCallError(
            `the extension does not serve ${params.tool}`, true);
    }
    const call = tool(params.arguments, host);
    // By what the MCP server has, not by its version - a build from
    // between releases has a new tool under the older number - and refused
    // for good where it lacks it: asking again would not help.
    const api = await host.api();
    if (!await api.hasTool(params.tool)) {
        throw new DbCallError(
            `the MCP server does not have ${params.tool}`, true);
    }
    // Refused for good, saying why: mariadb-lsp has no fallback for a
    // plugin this old (lsp-server #75). A tool error stays one it may retry.
    const argument = newerArgument(params.tool, params.arguments);
    if (argument !== undefined
        && !await api.hasTool(params.tool, argument)) {
        throw new DbCallError(`the MCP server's ${params.tool} does not `
            + `take ${argument}: its plugins are older than the SQL `
            + "language server needs (mariadb-shell-plugins #178)", true);
    }
    // Only a configured connection is opened: the URI came out of a file's
    // header, and the server would retry one that is not there yet - it
    // may be added later.
    const wanted = withDefaultScheme(params.connection);
    const configured = (await host.listConnections()).find((uri) => {
        return withDefaultScheme(uri) === wanted;
    });
    if (configured === undefined) {
        throw new DbCallError(
            `${params.connection} is not a configured connection`, false);
    }

    return await call(api, await host.connect(configured));
};
