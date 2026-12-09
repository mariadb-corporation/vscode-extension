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

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import type {
    IObjectScript,
    IObjectScriptRequest,
    IObjectScriptTemplates,
} from "../../mcp/msmApi.js";
import {
    ADD_OBJECT_COMMANDS,
    CREATE_VIEW_FROM_STATEMENT_COMMAND,
    isQuery,
    ObjectScriptCommands,
} from "../../objectScripts/objectScriptCommands.js";
import type {
    INewObjectForm,
    INewObjectValues,
} from "../../objectScripts/objectScriptFields.js";
import { BuiltInTemplates } from "../../objectScripts/objectTemplatesView.js";
import { ScriptTemplateStore } from "../../objectScripts/scriptTemplates.js";
import {
    errorMessages,
    registeredCommands,
    resetVscodeMock,
    window as mockWindow,
} from "../mocks/vscode.js";

const URI = "dba@localhost:3310";

const SCRIPT: IObjectScript = {
    sql: "CREATE OR REPLACE VIEW `shop`.`v` AS\nSELECT 1;\n",
    cursor: { line: 1, column: 0 },
    selectionEnd: { line: 1, column: 8 },
};

/** A memento kept in a map. */
class Memento {
    readonly #values = new Map<string, unknown>();

    public get<T>(key: string): T | undefined {
        return this.#values.get(key) as T | undefined;
    }

    public update(key: string, value: unknown): Promise<void> {
        this.#values.set(key, value);

        return Promise.resolve();
    }

    public keys(): readonly string[] {
        return [...this.#values.keys()];
    }
}

/**
 * @param tables The tables the fake server lists, a trigger's choices.
 * @param taken Whether the fake server has the name asked for.
 *
 * @returns The commands over a fake host, and what the host was asked.
 */
const setUp = (tables: string[] = ["orders"], taken = false) => {
    const forms: Array<{ form: INewObjectForm;
        submit: (values: INewObjectValues) => Promise<void>; }> = [];
    const queries: string[] = [];
    const requests: IObjectScriptRequest[] = [];
    const opened: Array<{ uri: string; script: IObjectScript }> = [];
    const store = new ScriptTemplateStore(
        mkdtempSync(join(tmpdir(), "object-scripts-")));
    const memento = new Memento();
    const commands = new ObjectScriptCommands({
        openForm: (form, submit) => {
            forms.push({ form, submit });

            return Promise.resolve();
        },
        store,
        builtIns: new BuiltInTemplates(() => {
            return Promise.resolve({
                templates: { view: { SQL: "" }, trigger: { SQL: "" },
                    function: { SQL: "" } },
                placeholders: {},
            } as unknown as IObjectScriptTemplates);
        }),
        getObjectScript: (request) => {
            requests.push(request);

            return Promise.resolve(SCRIPT);
        },
        query: (_uri, sql) => {
            queries.push(sql);
            if (sql.includes("information_schema.SCHEMATA")) {
                return Promise.resolve([{ SCHEMA_NAME: "mysql" },
                    { SCHEMA_NAME: "other" }, { SCHEMA_NAME: "shop" }]);
            }
            if (sql.includes("TABLE_TYPE IN")) {
                return Promise.resolve(tables.map((name) => {
                    return { TABLE_NAME: name };
                }));
            }

            return Promise.resolve(taken ? [{ X: 1 }] : []);
        },
        connectionFor: () => { return URI; },
        ansiQuotesFor: () => { return false; },
        currentSchema: () => { return "shop"; },
        openEditor: (uri, script) => {
            opened.push({ uri, script });

            return Promise.resolve();
        },
        memento: memento as never,
        log: () => { /* not looked at */ },
    });
    commands.register();

    return { commands, forms, queries, requests, opened, store };
};

const values = (change: Partial<INewObjectValues> = {}): INewObjectValues => {
    return { name: "v", schema: "shop", template: "", language: "SQL",
        ...change };
};

describe("isQuery", () => {
    it("takes what reads rows", () => {
        expect(isQuery("SELECT 1")).toBe(true);
        expect(isQuery("  (select a FROM t) UNION (SELECT b FROM u)")).toBe(true);
        expect(isQuery("WITH x AS (SELECT 1) SELECT * FROM x")).toBe(true);
        expect(isQuery("/* why */ VALUES (1)")).toBe(true);
        expect(isQuery("-- note\nTABLE t")).toBe(true);
        expect(isQuery("UPDATE t SET a = 1")).toBe(false);
        expect(isQuery("SELECTED")).toBe(false);
    });
});

describe("ObjectScriptCommands", () => {
    beforeEach(() => {
        resetVscodeMock();
    });

    it("opens a form for the group row's schema", async () => {
        const { forms } = setUp();

        await (registeredCommands.get(ADD_OBJECT_COMMANDS.view) as
            (row: unknown) => Promise<void>)({ kind: "objectGroup", uri: URI,
            schema: "shop", objectType: "view" });

        expect(forms.map(({ form }) => { return form; })).toEqual([{
            id: `form:view:shop:${URI}`,
            connection: URI,
            kind: "view",
            schema: "shop",
            templates: [{ id: "", label: "Default (built-in)" }],
            template: "",
            languages: ["SQL"],
        }]);
    });

    it("does nothing on a row of another kind", async () => {
        const { forms } = setUp();

        await (registeredCommands.get(ADD_OBJECT_COMMANDS.view) as
            (row: unknown) => Promise<void>)({ kind: "objectGroup", uri: URI,
            schema: "shop", objectType: "function" });

        expect(forms).toEqual([]);
    });

    it("fills msm's template and opens it in an editor", async () => {
        const { commands, forms, requests, opened, queries } = setUp();
        await commands.add(URI, "view", "shop");

        await forms[0].submit(values());

        expect(queries.at(-1)).toContain("information_schema.TABLES");
        expect(requests).toEqual([{ kind: "view", schema: "shop", name: "v" }]);
        expect(opened).toEqual([{ uri: URI, script: SCRIPT }]);
    });

    it("refuses a name the schema has", async () => {
        const { commands, forms, requests } = setUp([], true);
        await commands.add(URI, "view", "shop");

        await expect(forms[0].submit(values())).rejects.toThrow(
            "Schema shop already has a table, view or sequence named v.");
        expect(requests).toEqual([]);
    });

    it("refuses a name msm would refuse", async () => {
        const { commands, forms, requests } = setUp();
        await commands.add(URI, "function", "shop");

        await expect(forms[0].submit(values({ name: "" })))
            .rejects.toThrow("The function needs a name.");
        expect(requests).toEqual([]);
    });

    it("fills the user's template, and offers it first next time", async () => {
        const { commands, forms, requests, store } = setUp();
        await store.create({ kind: "view", language: "SQL", name: "Audit" },
            "CREATE VIEW `${name}` AS ${query}");
        await commands.add(URI, "view", "shop");

        await forms[0].submit(values({ template: "Audit" }));
        await commands.add(URI, "view", "other");

        expect(requests[0].template).toBe("CREATE VIEW `${name}` AS ${query}");
        expect(forms[1].form.template).toBe("Audit");
        expect(forms[1].form.templates.map((choice) => {
            return choice.id;
        })).toEqual(["", "Audit"]);
    });

    it("offers a trigger the schema's tables", async () => {
        const { commands, forms, requests } = setUp(["orders", "items"]);
        await commands.add(URI, "trigger", "shop");

        expect(forms[0].form.tables).toEqual(["orders", "items"]);
        await expect(forms[0].submit(values({ name: "t", table: "gone" })))
            .rejects.toThrow("Pick the table");
        await forms[0].submit(values({ name: "t", table: "items" }));
        expect(requests).toEqual([{ kind: "trigger", schema: "shop",
            name: "t", table: "items" }]);
    });

    it("makes a view of the statement at the cursor", async () => {
        const { forms, requests } = setUp();
        const text = "SELECT 1;\nSELECT a FROM t;\nUPDATE t SET a = 2;";
        mockWindow.activeTextEditor = {
            document: {
                getText: () => { return text; },
                offsetAt: () => { return text.indexOf("a FROM"); },
            },
            selection: { isEmpty: true, active: {} },
        };

        await (registeredCommands.get(CREATE_VIEW_FROM_STATEMENT_COMMAND) as
            () => Promise<void>)();

        const { form } = forms[0];
        expect(form.query).toBe("SELECT a FROM t");
        // The current schema first, the system schemas left out.
        expect(form.schemas).toEqual(["shop", "other"]);
        expect(form.schema).toBeUndefined();
        await forms[0].submit(values({ schema: "other" }));
        expect(requests).toEqual([{ kind: "view", schema: "other", name: "v",
            query: "SELECT a FROM t" }]);
    });

    it("makes a view of the selection", async () => {
        const { forms } = setUp();
        mockWindow.activeTextEditor = {
            document: {
                getText: (range?: unknown) => {
                    return range === undefined ? "" : "  SELECT 2  ";
                },
                offsetAt: () => { return 0; },
            },
            selection: { isEmpty: false, active: {} },
        };

        await (registeredCommands.get(CREATE_VIEW_FROM_STATEMENT_COMMAND) as
            () => Promise<void>)();

        expect(forms[0].form.query).toBe("SELECT 2");
    });

    it("refuses a statement that reads no rows", async () => {
        const { forms } = setUp();
        const text = "DELETE FROM t";
        mockWindow.activeTextEditor = {
            document: {
                getText: () => { return text; },
                offsetAt: () => { return 0; },
            },
            selection: { isEmpty: true, active: {} },
        };

        await (registeredCommands.get(CREATE_VIEW_FROM_STATEMENT_COMMAND) as
            () => Promise<void>)();

        expect(forms).toEqual([]);
        expect(errorMessages.at(-1)).toContain("Only a query");
    });
});
