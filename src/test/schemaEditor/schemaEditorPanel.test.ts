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
    SCHEMA_EDITOR_VIEW_TYPE,
    SchemaEditorPanel,
    type ISchemaEditorHost,
} from "../../schemaEditor/schemaEditorPanel.js";
import type {
    SchemaEditorHostMessage,
    SchemaEditorWebviewMessage,
} from "../../schemaEditor/schemaEditorProtocol.js";
import type {
    ISchemaEditorData,
    ISchemaFields,
} from "../../schemaEditor/schemaFields.js";
import {
    resetVscodeMock,
    Uri,
    webviewPanels,
    type MockWebviewPanel,
} from "../mocks/vscode.js";

const URI = "mariadb://root@localhost:3310";

const WORLD: ISchemaFields = {
    name: "world", charset: "utf8mb4", collation: "utf8mb4_bin", comment: "",
};

const dataOf = (original?: ISchemaFields): ISchemaEditorData => {
    return {
        ...(original === undefined ? {} : { original }),
        collations: [{ charset: "utf8mb4", collation: "utf8mb4_bin" }],
        serverCharset: "utf8mb4",
        serverCollation: "utf8mb4_bin",
        commentSupported: true,
    };
};

interface IHostState {
    host: ISchemaEditorHost;
    executed: string[];
    applied: string[];
    logs: string[];
}

const createHost = (options: {
    original?: ISchemaFields;
    read?: Error;
    execute?: Error;
} = {}): IHostState => {
    const state: IHostState = {
        host: undefined as unknown as ISchemaEditorHost,
        executed: [], applied: [], logs: [],
    };
    state.host = {
        extensionUri: Uri.file("/ext") as never,
        read: () => {
            return options.read === undefined
                ? Promise.resolve(dataOf(options.original))
                : Promise.reject(options.read);
        },
        execute: (sql) => {
            state.executed.push(sql);

            return options.execute === undefined
                ? Promise.resolve() : Promise.reject(options.execute);
        },
        applied: (script) => { state.applied.push(script); },
        log: (message) => { state.logs.push(message); },
    };

    return state;
};

const currentPanel = (): MockWebviewPanel => {
    return webviewPanels[webviewPanels.length - 1]!;
};

const posted = (): SchemaEditorHostMessage[] => {
    return currentPanel().webview.posted as SchemaEditorHostMessage[];
};

const receive = async (message: SchemaEditorWebviewMessage): Promise<void> => {
    currentPanel().webview.receive(message);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
};

describe("SchemaEditorPanel", () => {
    beforeEach(() => {
        SchemaEditorPanel.disposeAll();
        resetVscodeMock();
    });

    it("opens a new schema's editor and loads it from the server",
        async () => {
            const { host } = createHost();

            await SchemaEditorPanel.show({ connection: URI }, host);

            expect(currentPanel().viewType).toBe(SCHEMA_EDITOR_VIEW_TYPE);
            expect(currentPanel().title).toBe("New Schema");
            expect(currentPanel().webview.html).toContain(
                "/ext/dist/webview/schemaEditor.js");

            await receive({ type: "ready" });

            expect(posted()).toEqual([{ type: "load", data: dataOf() }]);
        });

    it("stays open while its SQL is coloured", async () => {
        const { host } = createHost();
        await SchemaEditorPanel.show({ connection: URI }, host);
        await receive({ type: "ready" });

        // The SQL preview's request: answered for the dialog, never taken
        // by it for a cancel.
        currentPanel().webview.receive(
            { type: "highlightSql", id: 1, sql: "CREATE SCHEMA `s`;" });
        await new Promise((resolve) => { setTimeout(resolve, 0); });

        expect(currentPanel().disposed).toBe(false);
        expect(posted()).toContainEqual(
            { type: "sqlTokens", id: 1, tokens: [] });
    });

    it("shows the editor open rather than a second one", async () => {
        const { host } = createHost({ original: WORLD });

        await SchemaEditorPanel.show({ connection: URI, schema: "world" },
            host);
        await SchemaEditorPanel.show({ connection: URI, schema: "world" },
            host);
        expect(webviewPanels).toHaveLength(1);
        expect(currentPanel().title).toBe("Edit Schema world");

        // A new schema's is another.
        await SchemaEditorPanel.show({ connection: URI }, host);
        expect(webviewPanels).toHaveLength(2);
    });

    it("says why the server could not be read", async () => {
        const { host, logs } = createHost({ read: new Error("down") });

        await SchemaEditorPanel.show({ connection: URI }, host);
        await receive({ type: "ready" });

        expect(posted()).toEqual([{ type: "loadFailed", message: "down" }]);
        expect(logs[0]).toContain("down");
    });

    it("creates the schema and closes", async () => {
        const { host, executed, applied } = createHost();

        await SchemaEditorPanel.show({ connection: URI }, host);
        await receive({ type: "ready" });
        await receive({ type: "apply", fields: { name: "shop",
            charset: "utf8mb4", collation: "", comment: "" } });

        expect(executed).toEqual([
            "CREATE SCHEMA `shop`\n    CHARACTER SET utf8mb4"]);
        expect(applied).toEqual([
            "CREATE SCHEMA `shop`\n    CHARACTER SET utf8mb4;"]);
        expect(currentPanel().disposed).toBe(true);
    });

    it("alters a schema under its own name, whatever name is sent",
        async () => {
            const { host, executed, applied } = createHost({ original: WORLD });

            await SchemaEditorPanel.show({ connection: URI,
                schema: "world" }, host);
            await receive({ type: "ready" });
            await receive({ type: "apply", fields: { ...WORLD,
                name: "renamed", comment: "Countries" } });

            expect(executed).toEqual([
                "ALTER SCHEMA `world`\n    COMMENT 'Countries'"]);
            expect(applied).toEqual([
                "ALTER SCHEMA `world`\n    COMMENT 'Countries';"]);
        });

    it("stays open with the server's error where the Apply failed",
        async () => {
            const { host, applied, logs } = createHost({
                execute: new Error("Access denied (1044)") });

            await SchemaEditorPanel.show({ connection: URI }, host);
            await receive({ type: "ready" });
            await receive({ type: "apply", fields: { name: "shop",
                charset: "", collation: "", comment: "" } });

            expect(posted()).toContainEqual({ type: "applyFailed",
                message: "Access denied (1044)" });
            expect(applied).toEqual([]);
            expect(currentPanel().disposed).toBe(false);
            expect(logs.join("\n")).toContain("Could not create the schema");
        });

    it("refuses fields that cannot be applied, running nothing",
        async () => {
            const { host, executed } = createHost();

            await SchemaEditorPanel.show({ connection: URI }, host);
            await receive({ type: "ready" });
            await receive({ type: "apply", fields: { name: "",
                charset: "", collation: "", comment: "" } });

            expect(executed).toEqual([]);
            expect(posted()).toContainEqual({ type: "applyFailed",
                message: "The schema needs a name." });
            // The page went busy as it sent the Apply.
            expect(posted().at(-1)).toEqual({ type: "busy", busy: false });
        });

    it("refuses a character set or collation the server does not list",
        async () => {
            const { host, executed } = createHost();

            await SchemaEditorPanel.show({ connection: URI }, host);
            await receive({ type: "ready" });
            await receive({ type: "apply", fields: { name: "shop",
                charset: "utf8mb4; DROP SCHEMA x", collation: "",
                comment: "" } });
            await receive({ type: "apply", fields: { name: "shop",
                charset: "utf8mb4", collation: "latin1_swedish_ci",
                comment: "" } });

            expect(executed).toEqual([]);
            expect(posted()).toContainEqual({ type: "applyFailed",
                message: "The server has no character set "
                    + "utf8mb4; DROP SCHEMA x." });
            expect(posted()).toContainEqual({ type: "applyFailed",
                message: "The server has no collation latin1_swedish_ci "
                    + "for the character set utf8mb4." });
        });

    it("closes on Cancel", async () => {
        const { host } = createHost();

        await SchemaEditorPanel.show({ connection: URI }, host);
        await receive({ type: "cancel" });

        expect(currentPanel().disposed).toBe(true);
    });
});
