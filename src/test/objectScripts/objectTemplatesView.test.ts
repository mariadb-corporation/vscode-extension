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

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import type { IObjectScriptTemplates } from "../../mcp/msmApi.js";
import {
    BUILT_IN_TEMPLATE_SCHEME,
    BuiltInTemplates,
    builtInTemplateOf,
    builtInTemplateUri,
    freeName,
    OBJECT_TEMPLATE_COMMANDS,
    ObjectTemplateCommands,
    ObjectTemplatesTreeProvider,
    templateChoices,
    type ITemplateNode,
    type ObjectTemplatesNode,
} from "../../objectScripts/objectTemplatesView.js";
import { ScriptTemplateStore } from "../../objectScripts/scriptTemplates.js";
import type { IconResolver } from "../../tree/schemaTree.js";
import {
    contentProviders,
    inputBoxAnswers,
    registeredCommands,
    resetVscodeMock,
    setWarningMessageAnswer,
    shownDocuments,
    TabInputText,
    tabGroupsState,
    Uri,
} from "../mocks/vscode.js";

/** Resolves an icon to its file name, which is what the tests compare. */
const resolveIcon: IconResolver = (name: string) => {
    return { light: `light/${name}`, dark: `dark/${name}` } as never;
};
const TEMPLATES: IObjectScriptTemplates = {
    templates: {
        view: { SQL: "CREATE OR REPLACE VIEW `${schema}`.`${name}` AS\n${query};" },
        procedure: { SQL: "procedure" },
        function: { SQL: "function" },
        trigger: { SQL: "trigger" },
        event: { SQL: "event" },
        sequence: { SQL: "sequence" },
    },
    placeholders: {
        view: ["schema", "name", "query", "cursor", "cursor_end"],
        procedure: [], function: [], trigger: [], event: [], sequence: [],
    },
};

const setUp = () => {
    const store = new ScriptTemplateStore(
        mkdtempSync(join(tmpdir(), "object-templates-")));
    let asked = 0;
    const builtIns = new BuiltInTemplates(() => {
        asked += 1;

        return Promise.resolve(TEMPLATES);
    });
    const logged: string[] = [];
    const host = {
        store,
        builtIns,
        resolveIcon,
        log: (message: string) => { logged.push(message); },
    };
    const tree = new ObjectTemplatesTreeProvider(host);
    const commands = new ObjectTemplateCommands(host, tree);
    commands.register();

    return { store, builtIns, tree, commands, logged,
        asked: () => { return asked; } };
};

const run = async (command: string, node: unknown): Promise<void> => {
    const handler = registeredCommands.get(command) as
        ((row: unknown) => Promise<void>) | undefined;
    if (handler === undefined) {
        throw new Error(`${command} is not registered`);
    }
    await handler(node);
};

const viewTemplate = (name?: string): ITemplateNode => {
    return { kind: "template", objectKind: "view", language: "SQL",
        ...name === undefined ? {} : { name } };
};

describe("object templates", () => {
    beforeEach(() => {
        resetVscodeMock();
        contentProviders.clear();
    });

    it("names a free copy", () => {
        expect(freeName("My view", [])).toBe("My view");
        expect(freeName("My view", ["my view", "My view 2"]))
            .toBe("My view 3");
    });

    it("shows msm's template under a scheme of its own", () => {
        const uri = builtInTemplateUri("view", "SQL");

        expect(uri.scheme).toBe(BUILT_IN_TEMPLATE_SCHEME);
        expect(builtInTemplateOf(uri)).toEqual({ kind: "view", language: "SQL" });
        expect(builtInTemplateOf(Uri.parse(
            `${BUILT_IN_TEMPLATE_SCHEME}:/table/SQL/x.sql`) as never))
            .toBeUndefined();
    });

    it("asks msm once, and again after a failure", async () => {
        let fail = true;
        let asked = 0;
        const builtIns = new BuiltInTemplates(() => {
            asked += 1;

            return fail
                ? Promise.reject(new Error("no tool"))
                : Promise.resolve(TEMPLATES);
        });

        await expect(builtIns.get()).rejects.toThrow("no tool");
        fail = false;
        await builtIns.get();
        await builtIns.get();
        expect(asked).toBe(2);
        builtIns.forget();
        await builtIns.get();
        expect(asked).toBe(3);
    });

    it("offers msm's template first, then the user's", async () => {
        const { store } = setUp();
        await store.create({ kind: "view", language: "SQL", name: "Audit" }, "");

        expect(await templateChoices("view", "SQL", store)).toEqual([
            { id: "", label: "Default (built-in)" },
            { id: "Audit", label: "Audit" },
        ]);
    });

    it("lists a kind's templates, msm's read only", async () => {
        const { store, tree } = setUp();
        await store.create({ kind: "view", language: "SQL", name: "Audit" }, "");

        const kinds = await tree.getChildren();
        expect(kinds.map((node) => {
            return tree.getTreeItem(node).label;
        })).toEqual(["Views", "Functions", "Procedures", "Sequences",
            "Triggers", "Events"]);
        // The Connections view's group icons, so VS Code does not pull
        // the templates' icons in under the twistie.
        expect(kinds.map((node) => {
            return tree.getTreeItem(node).iconPath;
        })).toEqual(["schemaViews.svg", "schemaFunctions.svg",
            "schemaProcedures.svg", "schemaSequence.svg",
            "schemaTableTriggers.svg", "schemaEvents.svg"].map((name) => {
            return { light: `light/${name}`, dark: `dark/${name}` };
        }));

        const rows = await tree.getChildren(kinds[0]);
        expect(rows).toEqual([viewTemplate(), viewTemplate("Audit")]);
        const [builtIn, own] = rows.map((node) => {
            return tree.getTreeItem(node);
        });
        expect(builtIn.label).toBe("Default");
        expect(builtIn.description).toBe("built-in");
        expect(builtIn.contextValue).toBe("mariadbObjectTemplate.builtIn");
        expect(own.contextValue).toBe("mariadbObjectTemplate.user");
        expect(own.command?.command).toBe(OBJECT_TEMPLATE_COMMANDS.open);
    });

    it("says why there is nothing where msm cannot be asked", async () => {
        const store = new ScriptTemplateStore(
            mkdtempSync(join(tmpdir(), "object-templates-")));
        const builtIns = new BuiltInTemplates(() => {
            return Promise.reject(new Error("Update the MariaDB Shell."));
        });
        const tree = new ObjectTemplatesTreeProvider({ store,
            builtIns, resolveIcon,
            log: () => { /* not looked at */ } });

        const rows: ObjectTemplatesNode[] = await tree.getChildren(
            { kind: "templateKind", objectKind: "view" });

        expect(rows).toEqual([{ kind: "templateMessage",
            text: "Update the MariaDB Shell." }]);
    });

    it("serves msm's template read only", async () => {
        const { tree } = setUp();

        expect(contentProviders.get(BUILT_IN_TEMPLATE_SCHEME)).toBe(tree);
        expect(await tree.provideTextDocumentContent(
            builtInTemplateUri("view", "SQL") as never))
            .toBe(TEMPLATES.templates.view.SQL);
    });

    it("opens msm's template, and the user's as its file", async () => {
        const { store } = setUp();
        await store.create({ kind: "view", language: "SQL", name: "Audit" }, "");

        await run(OBJECT_TEMPLATE_COMMANDS.open, viewTemplate());
        await run(OBJECT_TEMPLATE_COMMANDS.open, viewTemplate("Audit"));

        expect(shownDocuments.map((document) => {
            return document.uri.scheme;
        })).toEqual([BUILT_IN_TEMPLATE_SCHEME, "file"]);
        expect(shownDocuments[1].uri.fsPath).toBe(store.fileOf(
            { kind: "view", language: "SQL", name: "Audit" }));
    });

    it("clones msm's template into one of the user's, and opens it", async () => {
        const { store } = setUp();
        inputBoxAnswers.push("Audit");

        await run(OBJECT_TEMPLATE_COMMANDS.clone, viewTemplate());

        const audit = { kind: "view", language: "SQL", name: "Audit" } as const;
        expect(readFileSync(store.fileOf(audit), "utf8"))
            .toBe(TEMPLATES.templates.view.SQL);
        expect(shownDocuments.at(-1)?.uri.fsPath).toBe(store.fileOf(audit));
    });

    it("clones one of the user's, and does nothing when cancelled", async () => {
        const { store } = setUp();
        const audit = { kind: "view", language: "SQL", name: "Audit" } as const;
        await store.create(audit, "mine");

        inputBoxAnswers.push(undefined);
        await run(OBJECT_TEMPLATE_COMMANDS.clone, viewTemplate("Audit"));
        expect(await store.list("view", "SQL")).toEqual(["Audit"]);

        inputBoxAnswers.push("Audit copy");
        await run(OBJECT_TEMPLATE_COMMANDS.clone, viewTemplate("Audit"));
        expect(await store.read({ ...audit, name: "Audit copy" })).toBe("mine");
    });

    it("deletes one of the user's once confirmed, closing its editor", async () => {
        const { store } = setUp();
        const audit = { kind: "view", language: "SQL", name: "Audit" } as const;
        await store.create(audit, "");
        const tab = { input: new TabInputText(Uri.file(store.fileOf(audit))) };
        tabGroupsState.activeTabGroup.tabs = [tab];

        setWarningMessageAnswer(undefined);
        await run(OBJECT_TEMPLATE_COMMANDS.delete, viewTemplate("Audit"));
        expect(await store.list("view", "SQL")).toEqual(["Audit"]);

        setWarningMessageAnswer("Delete");
        await run(OBJECT_TEMPLATE_COMMANDS.delete, viewTemplate("Audit"));
        expect(await store.list("view", "SQL")).toEqual([]);
        expect(tabGroupsState.closed).toEqual([tab]);
    });

    it("never deletes or renames msm's", async () => {
        const { store } = setUp();
        setWarningMessageAnswer("Delete");
        inputBoxAnswers.push("x");

        await run(OBJECT_TEMPLATE_COMMANDS.delete, viewTemplate());
        await run(OBJECT_TEMPLATE_COMMANDS.rename, viewTemplate());

        expect(await store.list("view", "SQL")).toEqual([]);
        expect(inputBoxAnswers).toEqual(["x"]);
    });

    it("renames one of the user's", async () => {
        const { store } = setUp();
        await store.create({ kind: "view", language: "SQL", name: "Audit" }, "");
        inputBoxAnswers.push("Logged");

        await run(OBJECT_TEMPLATE_COMMANDS.rename, viewTemplate("Audit"));

        expect(await store.list("view", "SQL")).toEqual(["Logged"]);
    });

    it("asks msm again on Refresh", async () => {
        const { builtIns, asked } = setUp();
        await builtIns.get();

        await (registeredCommands.get(OBJECT_TEMPLATE_COMMANDS.refresh) as
            () => void)();
        await builtIns.get();

        expect(asked()).toBe(2);
    });
});
