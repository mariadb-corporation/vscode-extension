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

import type {
    IMsmApi,
    IMsmExtension,
    IMsmExtensionList,
} from "../../mcp/msmApi.js";
import type { ISchemaDefinition } from "../../modeler/modelFormat.js";
import type {
    ExtensionHostMessage,
    ExtensionWebviewMessage,
    IExtensionLoadMessage,
} from "../../msm/extensionProtocol.js";
import {
    MSM_EXTENSION_ROWS_KEY,
    MSM_RUN_EXTENSION_COMMAND,
} from "../../msm/extensionWizard.js";
import {
    extensionRowsOf,
    extensionTargetOf,
    MSM_EXTENSION_VIEW_TYPE,
    MsmExtensions,
} from "../../msm/msmExtensions.js";
import {
    fileDialogs,
    informationMessages,
    registeredCommands,
    resetVscodeMock,
    setWarningMessageAnswer,
    shownDocuments,
    warningMessageCalls,
    webviewPanels,
    Uri,
    type MockWebviewPanel,
} from "../mocks/vscode.js";

const PROJECT = "/work/shop.msm.project";

const AUDIT: IMsmExtension = {
    extension: "msmCoreExt.generateAuditLogTriggers",
    caption: "Audit log triggers",
    description: "Writes triggers that log every change.",
    icon: "history",
    targets: ["project", "schema", "table"],
    objects: { kinds: ["tables"], default: "all" },
    object: null,
    diagram: null,
    parameters: [{ name: "row_id_type", type: "string", required: false,
        default: "UUID", choices: ["UUID", "BIGINT"] }],
    last_run: null,
    stale: false,
};

const SNAPSHOT = {
    format: "msm-schema/1",
    schema: "shop",
    tables: [{ name: "orders", columns: [] }, { name: "staff", columns: [] }],
    triggers: [{ name: "t_ins", table: "orders", timing: "AFTER",
        events: "INSERT" }],
} as unknown as ISchemaDefinition;

interface IRecorded {
    calls: Array<{ name: string; args: unknown[] }>;
    context: Map<string, unknown>;
    written: string[];
    rows: number;
    logs: string[];
}

/**
 * @param options What the fake msm answers.
 * @param options.list What msm.list_extensions answers.
 * @param options.fail Whether it fails.
 * @param options.projects The listed projects.
 * @param options.figures The figures of the diagram Main, read after a run.
 *
 * @returns The service, and what it did.
 */
const setUp = (options: { list?: IMsmExtensionList; fail?: boolean;
    projects?: string[]; figures?: string[]; } = {}): { extensions: MsmExtensions;
    recorded: IRecorded; } => {
    const recorded: IRecorded = { calls: [], context: new Map(), written: [],
        rows: 0, logs: [] };
    const api = {
        listExtensions: (...args: unknown[]) => {
            recorded.calls.push({ name: "listExtensions", args });

            return options.fail === true
                ? Promise.reject(new Error("boom"))
                : Promise.resolve(options.list
                    ?? { extensions: [AUDIT], problems: [] });
        },
        runExtension: (...args: unknown[]) => {
            recorded.calls.push({ name: "runExtension", args });

            return Promise.resolve({ extension: AUDIT.extension,
                message: "2 tables have audit triggers.", warnings: ["w"],
                files: [`${PROJECT}/development/sections/150-50_audit.sql`],
                diagrams: ["Main"] });
        },
        getSchemaDiagrams: (...args: unknown[]) => {
            recorded.calls.push({ name: "getSchemaDiagrams", args });

            // The snapshot's row first, as msm answers.
            return Promise.resolve([
                { name: "shop", format: "msm-schema/1", document: "{}" },
                { name: "Main", format: "msm-diagram/1", document: {
                    figures: (options.figures ?? []).map((id) => {
                        return { id };
                    }) } }]);
        },
    } as unknown as IMsmApi;
    const extensions = new MsmExtensions({
        extensionUri: Uri.file("/ext") as never,
        msmApi: () => { return Promise.resolve(api); },
        projectPaths: () => {
            return Promise.resolve(options.projects ?? [PROJECT]);
        },
        snapshot: () => { return Promise.resolve(SNAPSHOT); },
        written: (projectPath) => {
            recorded.written.push(projectPath);

            return Promise.resolve();
        },
        setContext: (key, value) => {
            recorded.context.set(key, value);

            return Promise.resolve();
        },
        put: () => { recorded.rows += 1; },
        showActions: () => { /* nothing */ },
        log: (message) => { recorded.logs.push(message); },
    });
    extensions.register();

    return { extensions, recorded };
};

const panel = (): MockWebviewPanel => {
    return webviewPanels[webviewPanels.length - 1]!;
};

const settle = async (): Promise<void> => {
    for (let i = 0; i < 8; i++) {
        await new Promise((resolve) => { setTimeout(resolve, 0); });
    }
};

const receive = async (message: ExtensionWebviewMessage): Promise<void> => {
    panel().webview.receive(message);
    await settle();
};

const posted = (): ExtensionHostMessage[] => {
    return panel().webview.posted as ExtensionHostMessage[];
};

const run = async (...args: unknown[]): Promise<void> => {
    void registeredCommands.get(MSM_RUN_EXTENSION_COMMAND)!(...args);
    await settle();
};

describe("MSM extensions", () => {
    beforeEach(() => { resetVscodeMock(); });

    it("offers the targets the installed extensions have, from one listing",
        async () => {
            const { extensions, recorded } = setUp({ list: { extensions: [
                AUDIT, { ...AUDIT, extension: "v", targets: ["view"] }],
            problems: [] } });
            const changes: Array<readonly string[]> = [];
            extensions.onDidChangeTargets((targets) => {
                changes.push(targets);
            });

            await extensions.refresh();

            // In the menus' order, each once.
            expect(extensions.targets).toEqual(["project", "schema", "table",
                "view"]);
            expect(recorded.context.get(MSM_EXTENSION_ROWS_KEY))
                .toEqual(["mariadbMsmProject", "mariadbMsmProject.diffed",
                    "mariadbMsmSchema",
                    "mariadbMsmSchema.diffed", "mariadbMsmObject.table",
                    "mariadbMsmObject.view"]);
            expect(recorded.calls).toEqual([
                { name: "listExtensions", args: [PROJECT] }]);
            expect(changes).toHaveLength(1);

            // The same again: nothing changes.
            await extensions.refresh();
            expect(changes).toHaveLength(1);

            // The server stopped: nothing offered.
            extensions.stopped();
            expect(extensions.targets).toEqual([]);
            expect(recorded.context.get(MSM_EXTENSION_ROWS_KEY))
                .toEqual([]);
        });

    it("offers nothing on a failure or without a project, and lists once a "
        + "project comes", async () => {
        const failing = setUp({ fail: true });
        await failing.extensions.refresh();
        expect(failing.extensions.targets).toEqual([]);
        expect(failing.recorded.logs.join()).toContain(
            "The MSM extensions could not be listed: boom");

        const projects: string[] = [];
        const none = setUp({ projects });
        await none.extensions.refresh();
        expect(none.recorded.calls).toEqual([]);
        projects.push(PROJECT);
        none.extensions.projectsChanged();
        await settle();
        expect(none.extensions.targets).toContain("table");
        // Listed once: later changes ask nothing.
        none.extensions.projectsChanged();
        await settle();
        expect(none.recorded.calls).toHaveLength(1);

        // Stopped: a changed project list does not start the server again.
        none.extensions.stopped();
        none.extensions.projectsChanged();
        await settle();
        expect(none.recorded.calls).toHaveLength(1);
    });

    it("takes a project's, its schema's, its objects' and its diagrams' "
        + "rows, but no referenced schema's", () => {
        expect(extensionTargetOf({ kind: "project",
            project: { projectPath: PROJECT } })).toEqual(
            { projectPath: PROJECT, item: { kind: "project" } });
        expect(extensionTargetOf({ kind: "schema", projectPath: PROJECT,
            schema: "shop" })).toEqual(
            { projectPath: PROJECT, item: { kind: "schema" } });
        expect(extensionTargetOf({ kind: "object", projectPath: PROJECT,
            objectType: "table", name: "orders" })).toEqual(
            { projectPath: PROJECT, item: { kind: "table", name: "orders" } });
        expect(extensionTargetOf({ kind: "schema", projectPath: PROJECT,
            referenced: {} })).toBeUndefined();
        expect(extensionTargetOf({ kind: "object", projectPath: PROJECT,
            objectType: "table", name: "x", reference: "hr" }))
            .toBeUndefined();
        // A diagram's row: no figures selected.
        expect(extensionTargetOf({ kind: "diagram", projectPath: PROJECT,
            name: "Main", figures: 3 })).toEqual({ projectPath: PROJECT,
            item: { kind: "diagram", name: "Main", figures: [] } });
        expect(extensionTargetOf({ kind: "diagrams" })).toBeUndefined();
        expect(extensionRowsOf(["diagram"])).toEqual(["mariadbMsmDiagram"]);
    });

    it("opens the wizard on a diagram, with its selected figures and their "
        + "objects", async () => {
        const { extensions } = setUp({ figures: ["f1"], list: { extensions: [
            { ...AUDIT, targets: ["diagram"], diagram: {} }], problems: [] } });

        await extensions.run({ projectPath: PROJECT, item: { kind: "diagram",
            name: "Main", figures: ["f1"], objects: { tables: ["staff"] } } });
        await receive({ type: "ready" });
        const load = posted()[0] as IExtensionLoadMessage;
        expect(load).toMatchObject({ itemLabel:
            "the diagram Main (1 figure selected)", item: { kind: "diagram",
            name: "Main", figures: ["f1"], objects: { tables: ["staff"] } } });
        expect(load.extensions).toHaveLength(1);
    });

    it("keeps only the selected figures the diagram still has, after a "
        + "run too", async () => {
        const { extensions, recorded } = setUp({ figures: ["f2", "f3"],
            list: { extensions: [{ ...AUDIT, targets: ["diagram"],
                objects: null, diagram: {} }], problems: [] } });
        await extensions.run({ projectPath: PROJECT, item: {
            kind: "diagram", name: "Main", figures: ["f1", "f2"] } });
        await receive({ type: "ready" });

        await receive({ type: "run", extension: AUDIT.extension,
            caption: AUDIT.caption, selection: { diagram: { name: "Main",
                figures: ["f1", "f2"] } }, options: {} });
        expect(recorded.calls.find((call) => {
            return call.name === "getSchemaDiagrams";
        })?.args).toEqual([PROJECT, "Main"]);
        const load = posted().filter((sent) => {
            return sent.type === "load";
        }).at(-1) as IExtensionLoadMessage;
        expect(load).toMatchObject({ itemLabel:
            "the diagram Main (1 figure selected)",
            item: { kind: "diagram", name: "Main", figures: ["f2"] } });
    });

    it("opens a folder picker for Browse, where the value points, a "
        + "relative one in the project", async () => {
        setUp();
        await run({ kind: "schema", projectPath: PROJECT });
        await receive({ type: "ready" });
        fileDialogs.openCalls = [];

        fileDialogs.openAnswer = [Uri.file("/out/docs")];
        await receive({ type: "browse", name: "directory", current: "docs" });
        expect(fileDialogs.openCalls.at(-1)).toMatchObject({
            canSelectFolders: true, canSelectFiles: false });
        expect((fileDialogs.openCalls.at(-1) as { defaultUri: Uri })
            .defaultUri.fsPath).toBe(`${PROJECT}/docs`);
        expect(posted().at(-1)).toEqual({ type: "browsed",
            name: "directory", path: "/out/docs" });

        // Cancelled: nothing sent.
        const sent = posted().length;
        fileDialogs.openAnswer = undefined;
        await receive({ type: "browse", name: "directory", current: "" });
        expect((fileDialogs.openCalls.at(-1) as { defaultUri?: Uri })
            .defaultUri).toBeUndefined();
        expect(posted()).toHaveLength(sent);
    });

    it("says so where no extension is offered for the item", async () => {
        setUp();
        await run({ kind: "object", projectPath: PROJECT,
            objectType: "view", name: "v" });

        expect(informationMessages).toEqual(
            ["No MSM extension is offered for the view v."]);
        expect(webviewPanels).toHaveLength(0);
    });

    it("opens the wizard with the extensions offered and the project's "
        + "objects, a trigger with its table", async () => {
        setUp({ list: { extensions: [AUDIT, { ...AUDIT, extension: "t",
            targets: ["trigger"], objects: null,
            object: { kinds: ["trigger"] } }], problems: ["x: bad"] } });

        await run({ kind: "object", projectPath: PROJECT,
            objectType: "table", name: "orders" });
        expect(panel().viewType).toBe(MSM_EXTENSION_VIEW_TYPE);
        await receive({ type: "ready" });
        const load = posted()[0] as IExtensionLoadMessage;
        expect(load).toMatchObject({ type: "load", schema: "shop",
            item: { kind: "table", name: "orders" },
            itemLabel: "the table orders", problems: ["x: bad"],
            triggerTables: { t_ins: "orders" } });
        expect(load.extensions.map((extension) => {
            return extension.extension;
        })).toEqual([AUDIT.extension]);
        expect(load.names.tables).toEqual(["orders", "staff"]);

        await run({ kind: "object", projectPath: PROJECT,
            objectType: "trigger", name: "t_ins" });
        await receive({ type: "ready" });
        expect((posted()[0] as IExtensionLoadMessage).item).toEqual(
            { kind: "trigger", name: "t_ins", table: "orders" });
    });

    it("runs the extension as an action, asking first where it takes "
        + "something away, and shows what it did", async () => {
        const { recorded } = setUp();
        await run({ kind: "schema", projectPath: PROJECT });
        await receive({ type: "ready" });
        const message: ExtensionWebviewMessage = { type: "run",
            extension: AUDIT.extension, caption: AUDIT.caption,
            selection: { objects: { tables: ["orders"] } },
            options: { row_id_type: "UUID" },
            removal: "1 table (staff) will lose what the last run generated "
                + "for it." };

        // Declined: nothing run.
        await receive(message);
        expect(warningMessageCalls.at(-1)?.message)
            .toBe("Run Audit log triggers on shop?");
        expect(recorded.calls.map((call) => { return call.name; }))
            .toEqual(["listExtensions"]);

        setWarningMessageAnswer("Run");
        await receive(message);
        expect(recorded.calls.map((call) => { return call.name; }))
            .toEqual(["listExtensions", "runExtension", "listExtensions"]);
        expect(recorded.calls[1]).toEqual({ name: "runExtension",
            args: [AUDIT.extension, PROJECT,
                { objects: { tables: ["orders"] } }, { row_id_type: "UUID" }] });
        expect(recorded.rows).toBeGreaterThan(0);
        expect(recorded.written).toEqual([PROJECT]);
        // Read again for the new last run, then the result.
        const types = posted().map((sent) => { return sent.type; });
        expect(types.slice(-4)).toEqual(["busy", "load", "result", "busy"]);
        expect(posted().find((sent) => {
            return sent.type === "result";
        })).toEqual({ type: "result",
            message: "2 tables have audit triggers.", warnings: ["w"],
            diagrams: ["Main"], files: [{ path: `${PROJECT}/development/sections/150-50_audit.sql`,
                label: "development/sections/150-50_audit.sql" }] });

        // Nothing taken away: not asked.
        const asked = warningMessageCalls.length;
        await receive({ ...message, removal: undefined });
        expect(warningMessageCalls).toHaveLength(asked);

        await receive({ type: "openFile", path: `${PROJECT}/x.sql` });
        // Shown by its URI, as VS Code takes it.
        expect((shownDocuments.at(-1) as unknown as { fsPath: string })
            .fsPath).toBe(`${PROJECT}/x.sql`);
    });
});
