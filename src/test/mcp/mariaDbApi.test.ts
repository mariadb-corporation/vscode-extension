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

import { beforeEach, describe, expect, it } from "vitest";

import {
    MariaDbApi,
    normalizeStatementResult,
    ObjectNotFoundError,
    type IToolCaller,
} from "../../mcp/mariaDbApi.js";
import { McpToolError, type IToolResult } from "../../mcp/protocol.js";

/** Records the calls made, and answers from a canned table. */
const createCaller = (
    answers: Record<string, IToolResult>,
): IToolCaller & {
    calls: Array<{ name: string; args: Record<string, unknown> }>;
} => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];

    return {
        calls,
        callTool: (name, args) => {
            calls.push({ name, args });

            return Promise.resolve(answers[name] ?? { content: [] });
        },
    };
};

describe("MariaDbApi", () => {
    let caller: ReturnType<typeof createCaller>;
    let api: MariaDbApi;

    beforeEach(() => {
        caller = createCaller({
            "db.list_connections": {
                content: [{ type: "text", text: "dba@localhost:3310" }],
            },
            "db.add_connection": {
                content: [{ type: "text", text: "dba@localhost:3310" }],
                structuredContent: { result: "dba@localhost:3310" },
            },
            "db.delete_connection": {
                content: [{ type: "text", text: "dba@localhost:3310" }],
                structuredContent: { result: "dba@localhost:3310" },
            },
            "db.connect": {
                content: [{ type: "text", text: "uuid-1" }],
                structuredContent: { result: "uuid-1" },
            },
            "db.list_schemas": {
                content: [{
                    type: "text",
                    text: '{"schema_name":"sys","schema_type":"User Schema",'
                        + '"schema_comment":""}',
                }],
            },
            "db.list_objects": {
                content: [{
                    type: "text",
                    text: '{"name":"city","comment":"BASE TABLE"}',
                }],
            },
            "db.get_object_details": {
                content: [{
                    type: "text",
                    text: '{"basic":{"schema":"world","name":"city",'
                        + '"type":"table"},"columns":[]}',
                }],
            },
            "db.execute_sql_script": {
                content: [{
                    type: "text",
                    text: '{"affected_items_count":0,"warnings_count":0,'
                        + '"columns":["a"],"rows":[{"a":1}]}',
                }],
            },
        });
        api = new MariaDbApi(caller);
    });

    it("names the connection list only when asked to", async () => {
        // A server that is not in GUI mode has no `kind` argument, so sending
        // one would fail a call that works perfectly well without it.
        await expect(api.listConnections())
            .resolves.toEqual(["dba@localhost:3310"]);
        expect(caller.calls[0]!.args).toEqual({});

        await api.listConnections("gui");
        expect(caller.calls[1]!.args).toEqual({ kind: "gui" });
    });

    it("adds a connection, leaving out what it was not told", async () => {
        await expect(api.addConnection("dba@localhost:3310", "pw"))
            .resolves.toBe("dba@localhost:3310");
        expect(caller.calls[0]).toEqual({
            name: "db.add_connection",
            args: { uri: "dba@localhost:3310", password: "pw" },
        });

        await api.addConnection("dba@localhost:3310", "pw", "gui", false);
        expect(caller.calls[1]!.args).toEqual({
            uri: "dba@localhost:3310",
            password: "pw",
            kind: "gui",
            verify: false,
        });
    });

    it("reads each connection's folder, and a bare URI as top level",
        async () => {
            const folders = createCaller({
                "db.list_connections": {
                    content: [
                        {
                            type: "text",
                            text: '{"uri":"a@b:1","path":"/Sandboxes/x"}',
                        },
                        // What a server that predates folders answers with.
                        { type: "text", text: "c@d:2" },
                    ],
                },
            });
            const withFolders = new MariaDbApi(folders);

            await expect(withFolders.listConnectionEntries("gui"))
                .resolves.toEqual([
                    { uri: "a@b:1", path: "/Sandboxes/x" },
                    { uri: "c@d:2", path: "/" },
                ]);
            await expect(withFolders.listConnections())
                .resolves.toEqual(["a@b:1", "c@d:2"]);
        });

    it("reads both lists in one call, keeping each entry's list", async () => {
        const both = new MariaDbApi(createCaller({
            "db.list_connections": {
                content: [
                    { type: "text", text: '{"uri":"a@b:1","path":"/","kind":"mcp"}' },
                    { type: "text", text: '{"uri":"c@d:2","path":"/X","kind":"gui"}' },
                    { type: "text", text: '{"uri":"e@f:3","path":"/","kind":"odd"}' },
                ],
            },
        }));

        await expect(both.listConnectionEntries("all")).resolves.toEqual([
            { uri: "a@b:1", path: "/", kind: "mcp" },
            { uri: "c@d:2", path: "/X", kind: "gui" },
            // A kind this does not know is no kind at all.
            { uri: "e@f:3", path: "/" },
        ]);
    });

    it("sends a folder, caption or color only when there is one to send",
        async () => {
            await api.addConnection("a@b:1", "pw", "gui", false, {
                path: "/Sandboxes", caption: "Shop",
            });
            expect(caller.calls[0]!.args).toEqual({
                uri: "a@b:1",
                password: "pw",
                kind: "gui",
                verify: false,
                path: "/Sandboxes",
                caption: "Shop",
            });

            // Only what was sent matters; this fake has no answer to decode.
            await api.updateConnection(
                "a@b:1", undefined, "gui", undefined, undefined,
                { path: "/", caption: "", color: "blue" },
            ).catch(() => { /* nothing to decode */ });
            expect(caller.calls[1]).toEqual({
                name: "db.update_connection",
                args: {
                    uri: "a@b:1",
                    kind: "gui",
                    new_path: "/",
                    new_caption: "",
                    new_color: "blue",
                },
            });
        });

    it("reads each connection's caption and color, where it has them",
        async () => {
            const looks = new MariaDbApi(createCaller({
                "db.list_connections": {
                    content: [
                        {
                            type: "text",
                            text: '{"uri":"a@b:1","path":"/","kind":"gui",'
                                + '"caption":"Shop","color":"green"}',
                        },
                        {
                            type: "text",
                            text: '{"uri":"c@d:2","path":"/","kind":"gui",'
                                + '"caption":"","color":"teal"}',
                        },
                    ],
                },
            }));

            await expect(looks.listConnectionEntries("gui")).resolves.toEqual([
                {
                    uri: "a@b:1", path: "/", kind: "gui",
                    caption: "Shop", color: "green",
                },
                // None, and a color this does not know is none either.
                { uri: "c@d:2", path: "/", kind: "gui" },
            ]);
        });

    it("deletes a connection from the list it names", async () => {
        await expect(api.deleteConnection("dba@localhost:3310", "gui"))
            .resolves.toBe("dba@localhost:3310");
        expect(caller.calls[0]).toEqual({
            name: "db.delete_connection",
            args: { uri: "dba@localhost:3310", kind: "gui" },
        });

        await api.deleteConnection("dba@localhost:3310");
        expect(caller.calls[1]!.args).toEqual({ uri: "dba@localhost:3310" });
    });

    it("lists connections", async () => {
        await expect(api.listConnections())
            .resolves.toEqual(["dba@localhost:3310"]);
        expect(caller.calls[0]).toEqual({
            name: "db.list_connections",
            args: {},
        });
    });

    it("connects and returns the UUID", async () => {
        await expect(api.connect("dba@localhost:3310"))
            .resolves.toBe("uuid-1");
        expect(caller.calls[0].args).toEqual({ uri: "dba@localhost:3310" });
    });

    it("closes by connection id", async () => {
        await api.close("uuid-1");

        expect(caller.calls[0]).toEqual({
            name: "db.close",
            args: { connection_id: "uuid-1" },
        });
    });

    it("lists schemas", async () => {
        await expect(api.listSchemas("uuid-1")).resolves.toEqual([{
            schema_name: "sys",
            schema_type: "User Schema",
            schema_comment: "",
        }]);
    });

    it("lists objects of one type", async () => {
        await expect(api.listObjects("uuid-1", "world", "table"))
            .resolves.toEqual([{ name: "city", comment: "BASE TABLE" }]);
        expect(caller.calls[0].args).toEqual({
            connection_id: "uuid-1",
            schema_name: "world",
            object_type: "table",
        });
    });

    it("lists several types at once, or given names", async () => {
        await api.listObjects("uuid-1", "world", "all", { limit: 1001 });
        await api.listObjects("uuid-1", "world", ["table", "view"],
            { objectNames: ["city"] });
        expect(caller.calls.map((call) => { return call.args; })).toEqual([
            { connection_id: "uuid-1", schema_name: "world",
                object_type: "all", limit: 1001 },
            { connection_id: "uuid-1", schema_name: "world",
                object_type: ["table", "view"], object_names: ["city"] },
        ]);
    });

    it("sends no paging arguments unless asked to page", async () => {
        // The call every shell understands, the language server's among
        // them, is the one without them.
        await api.listSchemas("uuid-1");
        await api.listSchemas("uuid-1", { includeSystemSchemas: true });
        expect(caller.calls.map((call) => { return call.args; })).toEqual([
            { connection_id: "uuid-1" },
            { connection_id: "uuid-1" },
        ]);
    });

    it("asks for one page of user schemas", async () => {
        await api.listSchemas("uuid-1",
            { limit: 201, offset: 200, includeSystemSchemas: false });
        await api.listSchemas("uuid-1", { limit: 201, offset: 0 });
        expect(caller.calls.map((call) => { return call.args; })).toEqual([
            {
                connection_id: "uuid-1",
                limit: 201,
                offset: 200,
                include_system_schemas: false,
            },
            // Offset 0 is where a listing starts anyway.
            { connection_id: "uuid-1", limit: 201 },
        ]);
    });

    it("sends a filter as name_prefix, only where there is one",
        async () => {
            await api.listSchemas("uuid-1",
                { limit: 201, namePrefix: "sales" });
            await api.listObjects("uuid-1", "world", "table",
                { limit: 201, namePrefix: "ci" });
            await api.listSchemas("uuid-1", { limit: 201, namePrefix: "" });
            expect(caller.calls.map((call) => { return call.args; }))
                .toEqual([
                    { connection_id: "uuid-1", limit: 201,
                        name_prefix: "sales" },
                    { connection_id: "uuid-1", schema_name: "world",
                        object_type: "table", limit: 201, name_prefix: "ci" },
                    { connection_id: "uuid-1", limit: 201 },
                ]);
        });

    it("asks for one page of objects", async () => {
        await api.listObjects("uuid-1", "world", "table",
            { limit: 201, offset: 400 });
        expect(caller.calls[0].args).toEqual({
            connection_id: "uuid-1",
            schema_name: "world",
            object_type: "table",
            limit: 201,
            offset: 400,
        });
    });

    it("describes an object", async () => {
        const details = await api.getObjectDetails(
            "uuid-1", "world", "city", "table");

        expect(details.basic.name).toBe("city");
        expect(caller.calls[0].args).toEqual({
            connection_id: "uuid-1",
            schema_name: "world",
            object_name: "city",
            object_type: "table",
        });
    });

    it("reads a schema's columns, sending only the arguments given",
        async () => {
            const columns = createCaller({ "db.get_schema_columns": {
                content: [{ type: "text",
                    text: '{"schema":"world","objects":[{"name":"city"}]}' }],
            } });
            const schemaApi = new MariaDbApi(columns);

            await expect(schemaApi.getSchemaColumns("uuid-1", "world"))
                .resolves.toEqual({ schema: "world",
                    objects: [{ name: "city" }] });
            await schemaApi.getSchemaColumns("uuid-1", "world",
                { objectNames: ["city"], limit: 100, offset: 200 });

            expect(columns.calls.map((call) => { return call.args; }))
                .toEqual([
                    { connection_id: "uuid-1", schema_name: "world" },
                    { connection_id: "uuid-1", schema_name: "world",
                        object_names: ["city"], limit: 100, offset: 200 },
                ]);
        });

    it("knows the server's tools and their arguments from one listing",
        async () => {
            let listings = 0;
            const listing = new MariaDbApi({ ...createCaller({}),
                listTools: () => {
                    listings += 1;

                    return Promise.resolve([{ name: "db.list_objects",
                        arguments: ["schema_name", "object_type"] }]);
                } });

            await expect(listing.hasTool("db.list_objects"))
                .resolves.toBe(true);
            await expect(listing.hasTool("db.list_objects", "object_type"))
                .resolves.toBe(true);
            await expect(listing.hasTool("db.list_objects", "object_names"))
                .resolves.toBe(false);
            await expect(listing.hasTool("db.nothing")).resolves.toBe(false);
            expect(listings).toBe(1);
            // A caller that cannot list them is taken to have them all.
            await expect(api.hasTool("db.list_objects", "object_names"))
                .resolves.toBe(true);
        });

    it("tells no such object apart from the call failing", async () => {
        // As the server words it, with the SDK's own words in front.
        const notFound = createCaller({
            "db.get_object_details": {
                isError: true,
                content: [{
                    type: "text",
                    text: "Error executing tool db.get_object_details: "
                        + "No table 'user' found in schema 'mysql'. Use "
                        + "db.list_objects to list the tables of a schema.",
                }],
            },
        });

        const error = await new MariaDbApi(notFound)
            .getObjectDetails("uuid-1", "mysql", "user", "table")
            .catch((caught: unknown) => { return caught; });

        expect(error).toBeInstanceOf(ObjectNotFoundError);
        expect(error).toMatchObject({
            objectType: "table",
            schemaName: "mysql",
            objectName: "user",
            message: expect.stringContaining(
                "No table 'user' found in schema 'mysql'") as string,
        });

        // Any other failure stays the plain tool error it is.
        const closed = createCaller({
            "db.get_object_details": {
                isError: true,
                content: [{ type: "text", text: "The connection was closed." }],
            },
        });
        const other = await new MariaDbApi(closed)
            .getObjectDetails("uuid-1", "mysql", "user", "table")
            .catch((caught: unknown) => { return caught; });

        expect(other).toBeInstanceOf(McpToolError);
        expect(other).not.toBeInstanceOf(ObjectNotFoundError);
    });

    it("runs a script and returns one result per statement", async () => {
        // The fake answers as a shell that predates result_sets does.
        await expect(api.executeScript("uuid-1", "SELECT 1 AS a;"))
            .resolves.toEqual([{
                affected_items_count: 0,
                warnings_count: 0,
                result_sets: [{ columns: ["a"], rows: [{ a: 1 }] }],
            }]);
        expect(caller.calls[0].args).toEqual({
            connection_id: "uuid-1",
            sql_script: "SELECT 1 AS a;",
            column_metadata: true,
        });
    });

    it("asks for the column metadata of a single statement too",
        async () => {
            const single = createCaller({
                "db.execute_sql": {
                    content: [{
                        type: "text",
                        text: '{"affected_items_count":0,"warnings_count":0,'
                            + '"result_sets":[{"columns":["a"],'
                            + '"rows":[{"a":1}],"has_more_pages":false}]}',
                    }],
                },
            });

            await expect(new MariaDbApi(single).executeSql(
                "uuid-1", "SELECT 1 AS a", { limit: 5 }))
                .resolves.toEqual({
                    affected_items_count: 0,
                    warnings_count: 0,
                    result_sets: [{
                        columns: ["a"],
                        rows: [{ a: 1 }],
                        has_more_pages: false,
                    }],
                });
            expect(single.calls[0].args).toEqual({
                connection_id: "uuid-1",
                sql: "SELECT 1 AS a",
                column_metadata: true,
                limit: 5,
            });
        });

    it("turns a reported tool error into a rejection", async () => {
        const failing = new MariaDbApi(createCaller({
            "db.connect": {
                content: [{
                    type: "text",
                    text: "'nope' is not a configured connection.",
                }],
                isError: true,
            },
        }));

        await expect(failing.connect("nope"))
            .rejects.toThrow(/not a configured connection/);
    });
});

describe("normalizeStatementResult", () => {
    it("keeps a result that has its result sets as it is", () => {
        const result = {
            affected_items_count: 0,
            result_sets: [{ columns: ["a"], rows: [] }],
        };

        expect(normalizeStatementResult(result)).toEqual(result);
    });

    it("turns an older shell's columns and rows into one result set", () => {
        expect(normalizeStatementResult({
            affected_items_count: 0,
            columns: ["a"],
            rows: [{ a: 1 }],
        })).toEqual({
            affected_items_count: 0,
            result_sets: [{ columns: ["a"], rows: [{ a: 1 }] }],
        });
    });

    it("gives an older shell's statement without rows no result sets", () => {
        expect(normalizeStatementResult({ affected_items_count: 2 }))
            .toEqual({ affected_items_count: 2, result_sets: [] });
    });

    it("leaves a failed statement without result sets", () => {
        expect(normalizeStatementResult({ error: "nope", statement: "X" }))
            .toEqual({ error: "nope", statement: "X" });
    });
});
