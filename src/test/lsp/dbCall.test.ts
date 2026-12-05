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

import { describe, expect, it } from "vitest";

import {
    ALLOWED_SQL,
    answerDbCall,
    DbCallError,
    type IDbCallHost,
} from "../../lsp/dbCall.js";
import { McpToolError } from "../../mcp/protocol.js";
import { createFakeApi, type FakeApi } from "../helpers.js";

/** A host with one configured connection, open on demand. */
const host = (api: FakeApi, connections = ["dba@localhost:3310"]): IDbCallHost & {
    opened: string[];
    lines: string[];
} => {
    const opened: string[] = [];
    const lines: string[] = [];

    return {
        opened,
        lines,
        log: (line) => {
            lines.push(line);
        },
        listConnections: () => {
            return Promise.resolve(connections);
        },
        connect: (uri) => {
            opened.push(uri);

            return Promise.resolve("conn-1");
        },
        api: () => {
            return Promise.resolve(api);
        },
    };
};

describe("answerDbCall", () => {
    it("makes the typed call on the connection open on the URI", async () => {
        const api = createFakeApi({
            schemas: [{ schema_name: "store", schema_type: "User Schema",
                schema_comment: "" }],
            objects: { "store/table": [{ name: "item", comment: "" }] },
            details: {
                "store.item": {
                    basic: { schema: "store", name: "item", type: "table" },
                    columns: [],
                },
            },
        });
        const h = host(api);
        // The scheme the server adds is no different connection.
        const connection = "mariadb://dba@localhost:3310";
        await expect(answerDbCall(h, {
            connection, tool: "db.list_schemas", arguments: {},
        })).resolves.toEqual([{ schema_name: "store", schema_type: "User Schema",
            schema_comment: "" }]);
        await expect(answerDbCall(h, {
            connection, tool: "db.list_objects",
            arguments: { schema_name: "store", object_type: "table" },
        })).resolves.toEqual([{ name: "item", comment: "" }]);
        await expect(answerDbCall(h, {
            connection, tool: "db.get_object_details",
            arguments: { schema_name: "store", object_name: "item",
                object_type: "table" },
        })).resolves.toMatchObject({ basic: { name: "item" } });
        await expect(answerDbCall(h, {
            connection, tool: "db.execute_sql",
            arguments: { sql: [...ALLOWED_SQL][0] },
        })).resolves.toMatchObject({ result_sets: [expect.anything()] });
        // Opened as it is configured, not as the server spelled it.
        expect(new Set(h.opened)).toEqual(new Set(["dba@localhost:3310"]));
        expect(api.lookups).toEqual(["store.item:table"]);
    });

    it("reads a whole schema with db.get_schema_columns, passing only the "
        + "arguments given", async () => {
        const api = createFakeApi({ tools: ["db.get_schema_columns"] });
        const asked: unknown[][] = [];
        api.getSchemaColumns = (...args) => {
            asked.push(args);

            return Promise.resolve({ schema: "store",
                objects: [{ name: "item" }], has_more_pages: true });
        };
        const h = host(api);

        await expect(answerDbCall(h, {
            connection: "dba@localhost:3310", tool: "db.get_schema_columns",
            arguments: { schema_name: "store", limit: 100, offset: 100 },
        })).resolves.toEqual({ schema: "store", objects: [{ name: "item" }],
            has_more_pages: true });
        await answerDbCall(h, {
            connection: "dba@localhost:3310", tool: "db.get_schema_columns",
            arguments: { schema_name: "store", object_names: ["a", "b"] },
        });

        expect(asked).toEqual([
            ["conn-1", "store", { objectNames: undefined, limit: 100,
                offset: 100 }],
            ["conn-1", "store", { objectNames: ["a", "b"], limit: undefined,
                offset: undefined }],
        ]);
    });

    it("refuses db.get_schema_columns for good where the MCP server lacks "
        + "it", async () => {
        const h = host(createFakeApi({ tools: ["db.get_object_details"] }));

        await expect(answerDbCall(h, {
            connection: "dba@localhost:3310", tool: "db.get_schema_columns",
            arguments: { schema_name: "store" },
        })).rejects.toMatchObject({
            message: "the MCP server does not have db.get_schema_columns",
            permanent: true,
        });
        // Nothing opened for it.
        expect(h.opened).toEqual([]);
    });

    it.each([
        [{}],
        [{ schema_name: "store", object_names: "item" }],
        [{ schema_name: "store", object_names: ["item", 1] }],
        [{ schema_name: "store", limit: 0 }],
        [{ schema_name: "store", limit: 1.5 }],
        [{ schema_name: "store", offset: -1 }],
        [{ schema_name: "store", offset: "0" }],
    ])("refuses db.get_schema_columns with %o for good, opening nothing",
        async (args) => {
            const h = host(createFakeApi({ tools: ["db.get_schema_columns"] }));

            await expect(answerDbCall(h, {
                connection: "dba@localhost:3310",
                tool: "db.get_schema_columns", arguments: args,
            })).rejects.toMatchObject({ permanent: true });
            expect(h.opened).toEqual([]);
        });

    it("passes a listing's page, filter and names on, so it stays bounded",
        async () => {
            const api = createFakeApi({
                schemas: [
                    { schema_name: "store", schema_type: "User Schema",
                        schema_comment: "" },
                    { schema_name: "stock", schema_type: "User Schema",
                        schema_comment: "" },
                ],
                objects: {
                    "store/table": [{ name: "item", comment: "" },
                        { name: "sale", comment: "" }],
                    "store/view": [{ name: "cheap", comment: "VIEW" }],
                    "store/procedure": [{ name: "restock" }],
                },
            });
            const h = host(api);
            const connection = "dba@localhost:3310";

            await expect(answerDbCall(h, {
                connection, tool: "db.list_schemas",
                arguments: { limit: 1001, offset: 0, name_prefix: "sto",
                    include_system_schemas: false },
            })).resolves.toHaveLength(2);
            // Every type in one list, each entry saying its type.
            await expect(answerDbCall(h, {
                connection, tool: "db.list_objects",
                arguments: { schema_name: "store", object_type: "all",
                    limit: 1001 },
            })).resolves.toEqual([
                { name: "cheap", comment: "VIEW", type: "view" },
                { name: "item", comment: "", type: "table" },
                { name: "restock", type: "procedure" },
                { name: "sale", comment: "", type: "table" },
            ]);
            await expect(answerDbCall(h, {
                connection, tool: "db.list_objects",
                arguments: { schema_name: "store",
                    object_type: ["table", "view"], name_prefix: "s" },
            })).resolves.toEqual([{ name: "sale", comment: "",
                type: "table" }]);
            // Which of these names exist, in one call.
            await expect(answerDbCall(h, {
                connection, tool: "db.list_objects",
                arguments: { schema_name: "store", object_type: "all",
                    object_names: ["RESTOCK", "gone"] },
            })).resolves.toEqual([{ name: "restock", type: "procedure" }]);

            expect(api.schemaListings).toEqual([{ limit: 1001, offset: 0,
                namePrefix: "sto", includeSystemSchemas: false }]);
            expect(api.objectListings).toEqual([
                { group: "store/all", options: { limit: 1001,
                    offset: undefined, namePrefix: undefined,
                    objectNames: undefined } },
                { group: "store/table+view", options: { limit: undefined,
                    offset: undefined, namePrefix: "s",
                    objectNames: undefined } },
                { group: "store/all", options: { limit: undefined,
                    offset: undefined, namePrefix: undefined,
                    objectNames: ["RESTOCK", "gone"] } },
            ]);
        });

    it.each([
        { object_type: "all" },
        { object_type: ["table", "view"] },
        { object_type: "table", object_names: ["city"] },
    ])("refuses %j for good, saying why, where the plugin predates it",
        async (args) => {
        const api = createFakeApi({ toolArguments: { "db.list_objects": [
            "connection_id", "schema_name", "object_type", "limit", "offset",
            "name_prefix"] } });
        const h = host(api);

        await expect(answerDbCall(h, {
            connection: "dba@localhost:3310", tool: "db.list_objects",
            arguments: { schema_name: "store", ...args },
        })).rejects.toEqual(new DbCallError("the MCP server's "
            + "db.list_objects does not take object_names: its plugins are "
            + "older than the SQL language server needs "
            + "(mariadb-shell-plugins #178)", true));
        expect(api.objectListings).toEqual([]);
        // Nothing opened for it.
        expect(h.opened).toEqual([]);
    });

    it("leaves a failed listing of all types retryable where the plugin "
        + "has them", async () => {
        const api = createFakeApi();
        api.listObjects = () => {
            return Promise.reject(new McpToolError("db.list_objects",
                "Lost connection to server"));
        };

        await expect(answerDbCall(host(api), {
            connection: "dba@localhost:3310", tool: "db.list_objects",
            arguments: { schema_name: "store", object_type: "all" },
        })).rejects.not.toBeInstanceOf(DbCallError);
    });

    it.each([
        ["db.list_schemas", { limit: 0 }],
        ["db.list_schemas", { name_prefix: 3 }],
        ["db.list_schemas", { include_system_schemas: "no" }],
        ["db.list_objects", { schema_name: "store", object_type: ["user"] }],
        ["db.list_objects", { schema_name: "store", object_type: "table",
            object_names: "item" }],
        ["db.list_objects", { schema_name: "store", object_type: "table",
            offset: -1 }],
    ])("refuses %s with %o for good, opening nothing", async (tool, args) => {
        const h = host(createFakeApi());

        await expect(answerDbCall(h, {
            connection: "dba@localhost:3310", tool, arguments: args,
        })).rejects.toMatchObject({ permanent: true });
        expect(h.opened).toEqual([]);
    });

    it("refuses a connection that is not configured, to be asked again",
        async () => {
            const h = host(createFakeApi());
            await expect(answerDbCall(h, {
                connection: "mariadb://nobody@elsewhere:3306",
                tool: "db.list_schemas", arguments: {},
            })).rejects.toMatchObject({
                message: "mariadb://nobody@elsewhere:3306 is not a configured "
                    + "connection",
                permanent: false,
            });
            expect(h.opened).toEqual([]);
        });

    it("refuses other tools and bad arguments for good", async () => {
        const h = host(createFakeApi());
        const connection = "dba@localhost:3310";
        await expect(answerDbCall(h, {
            connection, tool: "db.execute_sql_script",
            arguments: { sql_script: "DROP DATABASE store" },
        })).rejects.toSatisfy((error: unknown) => {
            return error instanceof DbCallError && error.permanent;
        });
        await expect(answerDbCall(h, {
            connection, tool: "db.list_objects",
            arguments: { schema_name: "store", object_type: "user" },
        })).rejects.toMatchObject({ permanent: true });
        await expect(answerDbCall(h, {
            connection, tool: "db.execute_sql", arguments: { sql: 42 },
        })).rejects.toMatchObject({ permanent: true });
    });

    it("runs the server's own SQL however it is laid out", async () => {
        const h = host(createFakeApi());
        const sql = [...ALLOWED_SQL][0].replace(/ /gu, "\n    ");
        await expect(answerDbCall(h, {
            connection: "dba@localhost:3310", tool: "db.execute_sql",
            arguments: { sql: ` ${sql};\n` },
        })).resolves.toMatchObject({ result_sets: [expect.anything()] });
    });

    it("runs no SQL but the server's own, opens nothing for it, and says so",
        async () => {
            const h = host(createFakeApi());
            for (const sql of ["DROP DATABASE store", "SELECT @@sql_mode",
                `${[...ALLOWED_SQL][0]}, USER()`]) {
                await expect(answerDbCall(h, {
                    connection: "dba@localhost:3310", tool: "db.execute_sql",
                    arguments: { sql },
                })).rejects.toMatchObject({
                    message: "the extension runs only the server's own "
                        + "statements",
                    permanent: true,
                });
            }
            expect(h.opened).toEqual([]);
            expect(h.lines).toHaveLength(3);
            expect(h.lines[0]).toContain("not in ALLOWED_SQL");
            expect(h.lines[0]).toContain("DROP DATABASE store");
        });
});
