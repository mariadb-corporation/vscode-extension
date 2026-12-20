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
    IMsmCompareOptions,
    IMsmSchemaEdit,
} from "../../mcp/msmApi.js";
import type {
    IDiagramDiff,
    IDiagramDocument,
    IDiffReport,
    ISchemaModel,
} from "../../modeler/modelFormat.js";
import {
    MODELER_VIEW_TYPE,
    ModelerPanel,
    selectedOf,
    type IModelerHost,
} from "../../modeler/modelerPanel.js";
import type {
    IDiagramView,
    ModelerHostMessage,
    ModelerTarget,
} from "../../modeler/modelerProtocol.js";
import type {
    IModelSource,
    ISchemaEditOutcome,
} from "../../modeler/modelSources.js";
import { DiagramViews } from "../../modeler/diagramViews.js";
import { setupOf } from "../../modeler/diagramSetup.js";
import { diagramDiffOf, type DiffComparison } from "../../modeler/schemaDiff.js";
import type { IProjectDiffs } from "../../msm/projectDiffs.js";
import { memoryMemento } from "../../tree/customFolders.js";
import {
    errorMessages,
    setWarningMessageAnswer,
    warningMessageCalls,
    MockWebview,
    MockWebviewPanel,
    quickPickAnswers,
    resetVscodeMock,
    Uri,
    ViewColumn,
    webviewPanels,
} from "../mocks/vscode.js";

const extensionUri = Uri.file("/ext");

const model: ISchemaModel = {
    schema: "world",
    sourceHash: "sha256:one",
    tables: [],
    views: [],
    routines: [],
    triggers: [],
    events: [],
    sequences: [],
    diagrams: [],
};

/** A source as a test makes it: what it was asked, and its answers. */
interface IFakeSource extends IModelSource {
    changes: IDiagramDocument[];
    edits: Array<[IMsmSchemaEdit[], string]>;
    flushes: number;
    reads: number;
}

const source = (
    schema = "world",
    overrides: Partial<IModelSource> = {},
): IFakeSource => {
    const fake: IFakeSource = {
        key: `connection:${schema}`,
        schemaTitle: schema,
        editable: false,
        changes: [],
        edits: [],
        flushes: 0,
        reads: 0,
        target: (diagram): ModelerTarget => {
            return { kind: "connection", connection: "dba@localhost:3310",
                schema, diagram };
        },
        read: () => {
            fake.reads += 1;

            return Promise.resolve({ model: { ...model, schema },
                source: `${schema}.msm_schema_diagrams` });
        },
        changed: (document) => { fake.changes.push(document); },
        flush: () => {
            fake.flushes += 1;

            return Promise.resolve();
        },
        ...overrides,
    };

    return fake;
};

/**
 * @param name A diagram's name.
 *
 * @returns An empty diagram of that name.
 */
const diagramNamed = (name: string): ISchemaModel["diagrams"][number] => {
    return { name, width: 100, height: 100, layers: [], figures: [],
        connections: [] };
};

const flush = async (): Promise<void> => {
    await new Promise((resolve) => { setTimeout(resolve, 0); });
};

const lastPanel = (): MockWebviewPanel => {
    return webviewPanels[webviewPanels.length - 1];
};

const posted = (panel = lastPanel()): ModelerHostMessage[] => {
    return (panel.webview as MockWebview).posted as ModelerHostMessage[];
};

const host = (logs: string[] = []): IModelerHost => {
    return { log: (message) => { logs.push(message); } };
};

const show = (diagram: string, from = source()): MockWebviewPanel => {
    ModelerPanel.show(extensionUri as never, from, diagram, host());

    return lastPanel();
};

const ready = async (panel: MockWebviewPanel): Promise<void> => {
    (panel.webview as MockWebview).receive({ type: "ready" });
    await flush();
};

describe("ModelerPanel", () => {
    beforeEach(() => {
        resetVscodeMock();
    });

    it("opens on a diagram and sends the model once the page is ready",
        async () => {
            const logs: string[] = [];
            ModelerPanel.show(extensionUri as never, source(), "MRS",
                host(logs));

            const panel = lastPanel();
            expect(panel.viewType).toBe(MODELER_VIEW_TYPE);
            expect(panel.title).toBe("MRS (world)");
            expect(panel.webview.html).toContain("modeler.js");
            expect(posted()).toEqual([]);

            await ready(panel);

            expect(posted()).toEqual([{
                type: "load",
                model,
                source: "world.msm_schema_diagrams",
                diagram: "MRS",
                editable: false,
                target: { kind: "connection", connection: "dba@localhost:3310",
                    schema: "world", diagram: "MRS" },
            }]);
            expect(logs[0]).toContain("Showing the diagrams of world");

            panel.dispose();
        });

    it("opens each diagram as it was last looked at, kept by VS Code",
        async () => {
            const views = new DiagramViews(memoryMemento());
            let diagrams = ["MRS"];
            const from = source("world", {
                read: () => {
                    return Promise.resolve({ model: { ...model,
                        diagrams: diagrams.map(diagramNamed) },
                    source: "world.msm_schema_diagrams" });
                },
            });
            ModelerPanel.show(extensionUri as never, from, "MRS",
                { ...host(), views });
            const panel = lastPanel();
            await ready(panel);
            expect(posted(panel)[0]).toMatchObject({ type: "load", views: {} });

            const view: IDiagramView = { zoom: 1.5, x: 120, y: -40,
                mode: "iso", isoPreset: "custom", tilt: 0.5, turn: 0.25 };
            (panel.webview as MockWebview).receive({ type: "viewChanged",
                diagram: "MRS", view });
            await flush();
            expect(views.of(from.key)).toEqual({ MRS: view });

            // Read again (a schema edit, a reopened panel): it comes along.
            await ModelerPanel.reload(from);
            expect(posted(panel).at(-1)).toMatchObject({ type: "load",
                views: { MRS: view } });

            // Deleted or renamed in msm: its view goes as the model is read.
            diagrams = ["Renamed"];
            await ModelerPanel.reload(from);
            expect(posted(panel).at(-1)).toMatchObject({ type: "load",
                views: {} });
            expect(views.of(from.key)).toEqual({});
        });

    it("follows a diagram renamed or deleted, and closes with the last",
        async () => {
            let diagrams = ["Main", "Other"];
            const from = source("world", {
                read: () => {
                    return Promise.resolve({ model: { ...model,
                        diagrams: diagrams.map(diagramNamed) },
                    source: "world.msm_schema_diagrams" });
                },
            });
            const panel = show("Main", from);
            await ready(panel);

            diagrams = ["Overview", "Other"];
            await ModelerPanel.renamed(from, "Main", "Overview");
            expect(posted(panel).at(-1)).toMatchObject({ type: "load",
                diagram: "Overview" });
            expect(panel.title).toContain("Overview");

            // The one shown deleted: the page shows the first, and says so.
            diagrams = ["Other"];
            await ModelerPanel.removed(from, "Overview");
            expect(posted(panel).at(-1)).toMatchObject({ type: "load",
                diagram: "Other" });
            expect(panel.disposed).toBe(false);

            // The last one deleted: nothing is left to show.
            await ModelerPanel.removed(from, "Other");
            expect(panel.disposed).toBe(true);
            // Closed: nothing is up to follow.
            await ModelerPanel.renamed(from, "Other", "Else");
        });

    it("lays the diagram out from the toolbar's menu once asked, and "
        + "shows it again", async () => {
        const laidOut: string[] = [];
        const from = source("world", { layoutDiagram: (name: string) => {
            laidOut.push(name);

            return Promise.resolve();
        } });
        const panel = show("Main", from);
        await ready(panel);
        const reads = from.reads;

        setWarningMessageAnswer(undefined);
        (panel.webview as MockWebview).receive({ type: "layoutDiagram",
            diagram: "Main" });
        await flush();
        expect(laidOut).toEqual([]);

        setWarningMessageAnswer("Auto Layout");
        (panel.webview as MockWebview).receive({ type: "layoutDiagram",
            diagram: "Main" });
        await flush();
        expect(warningMessageCalls.at(-1)?.message)
            .toBe("Lay out the diagram 'Main' automatically?");
        expect(laidOut).toEqual(["Main"]);
        expect(from.reads).toBe(reads + 1);
        expect(posted(panel).at(-1)).toMatchObject({ type: "load",
            diagram: "Main" });
    });

    it("tells the page when the model cannot be read", async () => {
        const panel = show("MRS", source("world", {
            read: () => { return Promise.reject(new Error("gone")); },
        }));
        await ready(panel);

        expect(posted()).toEqual([{ type: "error", message: "gone" }]);

        panel.dispose();
    });

    it("shows another diagram of the schema in the panel that is up",
        () => {
            const panel = show("MRS");
            const count = webviewPanels.length;

            show("MRS Status");

            expect(webviewPanels).toHaveLength(count);
            expect(panel.revealed).toBe(1);
            expect(panel.title).toBe("MRS Status (world)");
            expect(posted(panel)).toEqual([
                { type: "showDiagram", name: "MRS Status" },
            ]);

            panel.dispose();
        });

    it("opens a panel of its own for another schema, and again once closed",
        () => {
            const first = show("MRS");
            const second = show("Main", source("shop"));

            expect(second).not.toBe(first);
            first.dispose();
            expect(show("MRS")).not.toBe(first);

            second.dispose();
            lastPanel().dispose();
        });

    it("escapes a diagram's name in the page, where the database put markup",
        () => {
            const panel = show("x</title><meta http-equiv=\"refresh\">");

            expect(panel.webview.html).not.toContain(
                "<meta http-equiv=\"refresh\"");
            expect(panel.webview.html).toContain(
                "<title>x&lt;/title&gt;&lt;meta http-equiv=&quot;refresh"
                + "&quot;&gt; (world)</title>");
            panel.dispose();
        });

    it("answers a drop of tree rows with the objects last dragged, once",
        async () => {
            const dragged = ["mariadb-schema-object:/table/city?project=%2Fp"];
            ModelerPanel.show(extensionUri as never, source(), "MRS", {
                ...host(),
                draggedObjects: () => { return dragged.shift(); },
            });
            const panel = lastPanel();
            await ready(panel);
            const webview = panel.webview as MockWebview;

            webview.receive({ type: "treeDrop", x: 10, y: 20,
                types: ["text/uri-list"] });
            webview.receive({ type: "treeDrop", x: 30, y: 40, types: [] });
            await flush();

            expect(posted().slice(1)).toEqual([
                { type: "treeDropped", x: 10, y: 20,
                    uriList: "mariadb-schema-object:/table/city?project=%2Fp" },
                { type: "treeDropped", uriList: "", x: 30, y: 40 },
            ]);

            panel.dispose();
        });

    it("places another project's objects dropped as a referenced "
        + "schema's, where they were dropped, once the host has them",
    async () => {
        const asked: unknown[][] = [];
        const answers: Array<{ type: "table"; name: string;
            schema: string }[] | undefined> = [
            [{ type: "table", name: "staff", schema: "hr" }], undefined];
        ModelerPanel.show(extensionUri as never, source("shop", {
            key: "project:/w/shop",
            target: (diagram): ModelerTarget => {
                return { kind: "project", projectPath: "/w/shop", diagram };
            },
        }), "Main", {
            ...host(),
            referencedObjects: (...args) => {
                asked.push(args);

                return Promise.resolve(answers.shift());
            },
        });
        const panel = lastPanel();
        await ready(panel);
        const webview = panel.webview as MockWebview;

        const objects = [{ type: "table" as const, name: "staff" }];
        webview.receive({ type: "referenceDrop", projectPath: "/w/hr",
            objects, at: { x: 10, y: 20 } });
        await flush();
        // Declined: nothing placed.
        webview.receive({ type: "referenceDrop", projectPath: "/w/hr",
            objects, at: { x: 30, y: 40 } });
        await flush();

        expect(asked).toEqual([["/w/shop", "/w/hr", objects],
            ["/w/shop", "/w/hr", objects]]);
        expect(posted().slice(1)).toEqual([{ type: "placeObjects",
            objects: [{ type: "table", name: "staff", schema: "hr" }],
            at: { x: 10, y: 20 } }]);

        panel.dispose();
    });

    it("offers Run MSM Extension... on the figures the installed "
        + "extensions target, and passes a figure's pick to the host",
    async () => {
        const runs: unknown[][] = [];
        let targets: readonly string[] = ["table"];
        ModelerPanel.show(extensionUri as never, source("shop", {
            key: "project:/w/shop",
            target: (diagram): ModelerTarget => {
                return { kind: "project", projectPath: "/w/shop", diagram };
            },
        }), "Main", {
            ...host(),
            extensionTargets: () => { return targets; },
            runExtension: (...args) => { runs.push(args); },
        });
        const panel = lastPanel();
        await ready(panel);
        const webview = panel.webview as MockWebview;

        expect(posted()[0]).toMatchObject({ type: "load",
            extensionTargets: ["table"] });

        targets = ["table", "view"];
        ModelerPanel.extensionTargetsChanged(targets);
        expect(posted().at(-1)).toEqual({ type: "extensionTargets",
            targets: ["table", "view"] });

        webview.receive({ type: "runExtension", kind: "table",
            name: "orders" });
        // A diagram, with its selected figures and their objects.
        webview.receive({ type: "runExtension", kind: "diagram",
            name: "Main", figures: ["f1"],
            objects: { tables: ["orders"] } });
        await flush();
        const target = { kind: "project", projectPath: "/w/shop",
            diagram: "Main" };
        expect(runs).toEqual([
            [target, { kind: "table", name: "orders" }],
            [target, { kind: "diagram", name: "Main", figures: ["f1"],
                objects: { tables: ["orders"] } }]]);

        panel.dispose();
    });

    it("opens the Diagram Setup from the gear, and hands a setup to the "
        + "page that is up", async () => {
        const setups: ModelerTarget[] = [];
        const from = source("shop", {
            key: "project:/w/shop",
            editable: true,
            target: (diagram): ModelerTarget => {
                return { kind: "project", projectPath: "/w/shop", diagram };
            },
        });
        const setup = setupOf(diagramNamed("Main"));

        expect(ModelerPanel.applySetup(from, "Main", setup)).toBe(false);

        ModelerPanel.show(extensionUri as never, from, "Main", {
            ...host(),
            diagramSetup: (target) => { setups.push(target); },
        });
        const panel = lastPanel();
        await ready(panel);
        (panel.webview as MockWebview).receive({ type: "diagramSetup",
            diagram: "Main" });
        await flush();

        expect(setups).toEqual([{ kind: "project", projectPath: "/w/shop",
            diagram: "Main" }]);
        expect(ModelerPanel.applySetup(from, "Main", setup)).toBe(true);
        expect(posted().at(-1)).toEqual({ type: "applySetup",
            diagram: "Main", setup });

        panel.dispose();
    });

    it("places what a tree's drag carried where the pointer comes back, "
        + "and nothing otherwise", async () => {
            const dragged = ["mariadb-schema-object:/table/city?project=%2Fp"];
            const logs: string[] = [];
            ModelerPanel.show(extensionUri as never, source(), "MRS", {
                ...host(logs),
                draggedObjects: () => { return dragged.shift(); },
            });
            const panel = lastPanel();
            await ready(panel);
            const webview = panel.webview as MockWebview;

            webview.receive({ type: "pointerArrived", x: 5, y: 6 });
            webview.receive({ type: "pointerArrived", x: 7, y: 8 });
            await flush();

            expect(posted().slice(1)).toEqual([{ type: "treeDropped",
                uriList: "mariadb-schema-object:/table/city?project=%2Fp",
                x: 5, y: 6 }]);
            expect(logs.at(-1)).toContain("dragged from a tree");

            panel.dispose();
        });

    it("titles itself by the diagram the page shows", () => {
        const panel = show("MRS");

        (panel.webview as MockWebview).receive({
            type: "diagramShown", name: "MRS Status",
        });

        expect(panel.title).toBe("MRS Status (world)");
        panel.dispose();
    });

    it("hands a changed diagram to its source, and saves on close",
        async () => {
            const from = source();
            const panel = show("MRS", from);
            const document = { format: "msm-diagram/1", name: "MRS",
                width: 1, height: 1, layers: [], figures: [],
                connections: [] } as IDiagramDocument;

            (panel.webview as MockWebview).receive({
                type: "diagramChanged", document,
            });
            from.onSaveState?.({ state: "saving" });
            panel.dispose();
            await flush();

            expect(from.changes).toEqual([document]);
            expect(posted(panel)).toContainEqual({ type: "saveState",
                save: { state: "saving" } });
            expect(from.flushes).toBe(1);
            expect(from.onSaveState).toBeUndefined();
        });

    it("sends a picture msm left out, or why there is none", async () => {
        const panel = show("MRS", source("world", {
            image: (diagram, figureId) => {
                return figureId === "logo"
                    ? Promise.resolve(`data:image/png;base64,${diagram}`)
                    : Promise.reject(new Error("no picture"));
            },
        }));

        (panel.webview as MockWebview).receive({ type: "imageWanted",
            diagram: "MRS", figureId: "logo" });
        (panel.webview as MockWebview).receive({ type: "imageWanted",
            diagram: "MRS", figureId: "gone" });
        await flush();

        expect(posted(panel)).toEqual([
            { type: "image", diagram: "MRS", figureId: "logo",
                image: "data:image/png;base64,MRS" },
            { type: "image", diagram: "MRS", figureId: "gone",
                error: "no picture" },
        ]);
        panel.dispose();
    });

    it("makes schema edits against the snapshot shown, and the next against "
        + "the new one", async () => {
        const from = source("world", {
            editable: true,
            edit: (edits, baseHash): Promise<ISchemaEditOutcome> => {
                from.edits.push([edits, baseHash]);

                return Promise.resolve({
                    model: { ...model, sourceHash: `${baseHash}+` },
                    notes: [],
                });
            },
        });
        const panel = show("MRS", from);
        await ready(panel);
        const rename = { op: "rename_table", table: "a", new_name: "b" };

        (panel.webview as MockWebview).receive({ type: "schemaEdit",
            edits: [rename] });
        await flush();
        (panel.webview as MockWebview).receive({ type: "schemaEdit",
            edits: [rename] });
        await flush();

        expect(from.edits.map(([, base]) => { return base; }))
            .toEqual(["sha256:one", "sha256:one+"]);
        expect(posted(panel).at(-1)).toEqual({
            type: "schemaEdited",
            objects: { sourceHash: "sha256:one++", tables: [], views: [],
                routines: [], triggers: [], events: [], sequences: [] },
        });
        panel.dispose();
    });

    it("says why a schema edit failed, and shows the project again",
        async () => {
            const from = source("world", {
                editable: true,
                edit: () => { return Promise.reject(new Error("stale")); },
            });
            const panel = show("MRS", from);
            await ready(panel);

            (panel.webview as MockWebview).receive({ type: "schemaEdit",
                edits: [{ op: "rename_table" }] });
            await flush();

            expect(posted(panel).slice(1).map((message) => {
                return message.type;
            })).toEqual(["schemaEdited", "load"]);
            expect(posted(panel)[1]).toEqual({ type: "schemaEdited",
                error: "stale" });
            expect(from.reads).toBe(2);
            expect(errorMessages.at(-1)).toContain("stale");
            panel.dispose();
        });

    it("leaves a refused edit to the viewer where it takes it back itself",
        async () => {
            const from = source("world", {
                editable: true,
                edit: () => { return Promise.reject(new Error("bad type")); },
            });
            const panel = show("MRS", from);
            await ready(panel);

            (panel.webview as MockWebview).receive({ type: "schemaEdit",
                edits: [{ op: "add_table" }], recover: true });
            await flush();

            expect(posted(panel).slice(1)).toEqual([{ type: "schemaEdited",
                error: "bad type" }]);
            expect(from.reads).toBe(1);
            panel.dispose();
        });

    it("reads the project again where it changed since, even so",
        async () => {
            const from = source("world", {
                editable: true,
                edit: () => {
                    return Promise.reject(new Error("The schema changed since "
                        + "the snapshot the edits were made against (`a`, now "
                        + "`b`): read the diagrams again and redo them."));
                },
            });
            const panel = show("MRS", from);
            await ready(panel);

            (panel.webview as MockWebview).receive({ type: "schemaEdit",
                edits: [{ op: "add_table" }], recover: true });
            await flush();

            expect(from.reads).toBe(2);
            panel.dispose();
        });

    it("refuses schema edits a source cannot make", async () => {
        const panel = show("MRS");
        await ready(panel);

        (panel.webview as MockWebview).receive({ type: "schemaEdit",
            edits: [] });
        await flush();

        expect(posted(panel).at(-1)).toMatchObject({ type: "schemaEdited",
            error: "The schema of this diagram cannot be edited." });
        panel.dispose();
    });

    it("takes a panel restored after a restart, once per source", async () => {
        const restored = new MockWebviewPanel(MODELER_VIEW_TYPE, "old",
            ViewColumn.One, {});
        ModelerPanel.revive(extensionUri as never, restored as never, source(),
            "MRS Status", host());

        expect(restored.title).toBe("MRS Status (world)");
        expect(restored.webview.html).toContain("modeler.js");
        await ready(restored);
        expect(posted(restored)[0]).toMatchObject({ type: "load",
            diagram: "MRS Status" });

        const again = new MockWebviewPanel(MODELER_VIEW_TYPE, "old",
            ViewColumn.One, {});
        ModelerPanel.revive(extensionUri as never, again as never, source(),
            "MRS", host());
        expect(again.disposed).toBe(true);
        restored.dispose();
    });
});

describe("ModelerPanel.msmContext", () => {
    beforeEach(() => {
        resetVscodeMock();
    });

    const project = (name: string): IFakeSource => {
        const path = `/work/${name}.msm.project`;

        return source(name, {
            key: `project:${path}`,
            editable: true,
            target: (diagram): ModelerTarget => {
                return { kind: "project", projectPath: path, diagram };
            },
        });
    };

    it("reports the project diagram last in front, and what is selected",
        async () => {
            let changes = 0;
            const listening = ModelerPanel.onDidChangeContext(() => {
                changes += 1;
            });
            const shop = show("Orders", project("shop"));
            await ready(shop);
            (shop.webview as MockWebview).receive({ type: "selection",
                objects: [{ type: "table", name: "orders" },
                    { type: "table", name: "customer" }] });
            await flush();

            expect(ModelerPanel.msmContext()).toEqual({
                project: "/work/shop.msm.project",
                schema: "shop",
                diagram: "Orders",
                active: true,
                visible: true,
                selection: [{ kind: "table", name: "orders" },
                    { kind: "table", name: "customer" }],
            });
            expect(changes).toBeGreaterThan(0);

            // A live schema's viewer is no project's: the project's stays.
            const live = show("Main", source("world"));
            shop.setActive(false);
            expect(ModelerPanel.msmContext()).toMatchObject({
                diagram: "Orders", active: false, visible: true });
            shop.setVisible(false);
            expect(ModelerPanel.msmContext()).toMatchObject({
                active: false, visible: false });
            shop.setVisible(true);

            // Another diagram shown has nothing selected yet.
            (shop.webview as MockWebview).receive({ type: "diagramShown",
                name: "Billing" });
            await flush();
            expect(ModelerPanel.msmContext()).toMatchObject({
                diagram: "Billing", selection: [] });

            const world = show("Main", project("world"));
            expect(ModelerPanel.msmContext()?.project)
                .toBe("/work/world.msm.project");
            world.dispose();
            expect(ModelerPanel.msmContext()?.project)
                .toBe("/work/shop.msm.project");
            shop.dispose();
            live.dispose();
            expect(ModelerPanel.msmContext()).toBeUndefined();
            listening.dispose();
        });

    it("names a layer selected, and a REST object figure by its path", () => {
        expect(selectedOf([], { kind: "layer", id: "l1", name: "Sales",
            x: 0, y: 0, z: 0, width: 10, height: 10, tables: [],
            color: "", editable: true }))
            .toEqual([{ kind: "layer", name: "Sales" }]);
        expect(selectedOf([], { kind: "figure", id: "f1", x: 0, y: 0, z: 0,
            width: 10, height: 10, autoHeight: true, upright: true,
            color: "", editable: true,
            rest: { service: "/shop", schema: "/api", object: "/orders" } }))
            .toEqual([{ kind: "rest", name: "/orders" }]);
    });
});

describe("ModelerPanel diff", () => {
    beforeEach(() => {
        resetVscodeMock();
    });

    /** A diff host whose msm answers from a list, recording each call. */
    const diffHost = (answers: IDiffReport[], logs: string[] = []): {
        host: IModelerHost;
        calls: IMsmCompareOptions[];
        connected: string[];
        updates: string[];
    } => {
        const calls: IMsmCompareOptions[] = [];
        const connected: string[] = [];
        const updates: string[] = [];
        const api = {
            compareSchema: (options: IMsmCompareOptions) => {
                calls.push(options);

                return Promise.resolve(answers.shift()!);
            },
            projectInformation: () => {
                return Promise.resolve({ releasedVersions: ["1.0.0"] });
            },
            updateSchemaDefinition: (path: string) => {
                updates.push(path);

                return Promise.resolve();
            },
        } as unknown as IMsmApi;

        return {
            calls,
            connected,
            updates,
            host: {
                log: (message) => { logs.push(message); },
                diff: {
                    msmApi: () => { return Promise.resolve(api); },
                    connect: (uri) => {
                        connected.push(uri);

                        return Promise.resolve("session-1");
                    },
                    connections: () => { return Promise.resolve([]); },
                    caption: () => { return Promise.resolve("Production"); },
                    state: memoryMemento(),
                },
            },
        };
    };

    const projectSource = (
        edit?: IModelSource["edit"],
    ): IFakeSource => {
        return source("shop", {
            key: "project:shop",
            editable: true,
            target: (diagram): ModelerTarget => {
                return { kind: "project", projectPath: "/p/shop.msm.project",
                    diagram };
            },
            ...(edit === undefined ? {} : { edit }),
        });
    };

    const DIFF: IDiffReport = { schema: "shop", equal: false,
        diff: { tables: { changed: [{ name: "orders",
            columns: { added: ["note"] } }] } },
        uncertain: [] };

    it("compares a live schema with its deployment, on request only",
        async () => {
            const { host: diff, calls, connected } = diffHost([DIFF]);
            ModelerPanel.show(extensionUri as never, source("shop"), "Main",
                diff);
            const panel = lastPanel();
            await ready(panel);
            expect(calls).toEqual([]);

            (panel.webview as MockWebview).receive({ type: "requestDiff" });
            await flush();

            expect(connected).toEqual(["dba@localhost:3310"]);
            expect(calls).toEqual([{ expected: "deployed", actual: "live",
                connectionId: "session-1", schema: "shop" }]);
            expect(posted(panel).slice(1)).toEqual([
                { type: "diff", busy: "Comparing with Production…" },
                { type: "diff", diff: { report: DIFF,
                    diagramSide: "expected",
                    expectedLabel: "the deployment",
                    actualLabel: "the server", against: "Production" } },
            ]);

            // Hidden by the page itself: nothing is sent back, and a load
            // after brings no diff.
            const sent = posted(panel).length;
            (panel.webview as MockWebview).receive({ type: "clearDiff" });
            await flush();
            expect(posted(panel)).toHaveLength(sent);
            (panel.webview as MockWebview).receive({ type: "ready" });
            await flush();
            expect(posted(panel).at(-1)?.type).toBe("load");
            panel.dispose();
        });

    it("compares a live schema with its deployment once it is loaded, where "
        + "a deploy's drift view asks", async () => {
            const { host: diff, calls } = diffHost([DIFF, DIFF]);
            const from = source("shop");
            ModelerPanel.show(extensionUri as never, from, "Main", diff);
            const panel = lastPanel();
            expect(ModelerPanel.compareDeployment(from)).toBe(true);
            await flush();
            expect(calls).toEqual([]);

            await ready(panel);
            await flush();
            expect(calls).toEqual([{ expected: "deployed", actual: "live",
                connectionId: "session-1", schema: "shop" }]);
            expect(posted(panel).at(-1)).toEqual(expect.objectContaining({
                type: "diff" }));

            // Loaded already, before the deploy: its diagrams read again,
            // then compared.
            const reads = from.reads;
            expect(ModelerPanel.compareDeployment(from)).toBe(true);
            await flush();
            expect(from.reads).toBe(reads + 1);
            expect(posted(panel).filter((message) => {
                return message.type === "load";
            })).toHaveLength(2);
            expect(calls).toHaveLength(2);
            panel.dispose();
            expect(ModelerPanel.compareDeployment(from)).toBe(false);
        });

    it("compares a project with its previous release, and again only what "
        + "an edit touched", async () => {
            const edited: ISchemaModel = { ...model, schema: "shop",
                sourceHash: "sha256:two",
                triggers: [{ name: "orders_bi", timing: "BEFORE",
                    events: "INSERT", table: "orders" }] };
            const from = projectSource(() => {
                return Promise.resolve({ model: edited, notes: [] });
            });
            const partial: IDiffReport = { schema: "shop", equal: true,
                partial: true, diff: {}, uncertain: [] };
            const { host: diff, calls } = diffHost([
                { ...DIFF, expected: "1.0.0", actual: "development" },
                partial]);
            quickPickAnswers.push("$(history) Previous Release");
            ModelerPanel.show(extensionUri as never, from, "Main", diff);
            const panel = lastPanel();
            await ready(panel);

            (panel.webview as MockWebview).receive({ type: "requestDiff" });
            await flush();
            expect(calls[0]).toEqual({ expected: "previous",
                actual: "development",
                projectPath: "/p/shop.msm.project" });

            (panel.webview as MockWebview).receive({ type: "schemaEdit",
                edits: [{ op: "drop_column", table: "orders",
                    column: "note" }] });
            await flush();
            await flush();

            expect(calls[1]).toEqual({ expected: "previous",
                actual: "development", projectPath: "/p/shop.msm.project",
                objects: { tables: ["orders"] } });
            const last = posted(panel).at(-1);
            expect(last?.type === "diff" && last.diff?.report.equal)
                .toBe(true);
            expect(last?.type === "diff" && last.diff?.against)
                .toBe("release 1.0.0");
            panel.dispose();
        });

    it("compares nothing again where an edit only moved figures",
        async () => {
            const from = projectSource(() => {
                return Promise.resolve({ model: { ...model, schema: "shop",
                    sourceHash: "sha256:two" }, notes: [] });
            });
            const { host: diff, calls } = diffHost([DIFF]);
            quickPickAnswers.push("$(history) Previous Release");
            ModelerPanel.show(extensionUri as never, from, "Main", diff);
            const panel = lastPanel();
            await ready(panel);
            (panel.webview as MockWebview).receive({ type: "requestDiff" });
            await flush();

            (panel.webview as MockWebview).receive({ type: "schemaEdit",
                edits: [{ op: "move_figures" }] });
            await flush();
            await flush();

            expect(calls).toHaveLength(1);
            panel.dispose();
        });

    it("offers to update a project's stale snapshot first", async () => {
        const { host: diff, calls, updates } = diffHost([
            { ...DIFF, snapshot_current: false }, DIFF]);
        quickPickAnswers.push("$(history) Previous Release");
        setWarningMessageAnswer("Update the Snapshot and Compare Again");
        ModelerPanel.show(extensionUri as never, projectSource(), "Main",
            diff);
        const panel = lastPanel();
        await ready(panel);

        (panel.webview as MockWebview).receive({ type: "requestDiff" });
        await flush();
        await flush();

        expect(warningMessageCalls.at(-1)?.message).toContain("older than its "
            + "development script");
        expect(updates).toEqual(["/p/shop.msm.project"]);
        expect(calls).toHaveLength(2);
        panel.dispose();
    });

    it("shares its project's diff with the MSM Projects view, and shows the "
        + "view's: its own schema's, and the referenced ones' on their "
        + "figures", async () => {
        const { host, calls } = diffHost([{ ...DIFF, expected: "1.0.0",
            actual: "development" }]);
        const kept: { own?: { comparison: DiffComparison;
            diff: IDiagramDiff }; referenced: Record<string, IDiagramDiff> } =
            { referenced: {} };
        const shown: string[] = [];
        host.diff = { ...host.diff!,
            shown: (projectPath, comparison, diff) => {
                shown.push(projectPath);
                kept.own = { comparison, diff };
            },
            kept: () => { return kept; } };
        quickPickAnswers.push("$(history) Previous Release");
        ModelerPanel.show(extensionUri as never, projectSource(), "Main",
            host);
        const panel = lastPanel();
        await ready(panel);
        (panel.webview as MockWebview).receive({ type: "requestDiff" });
        await flush();
        expect(shown).toEqual(["/p/shop.msm.project"]);

        // Its own diff put back: nothing new to show but the referenced.
        const server: DiffComparison = { kind: "server", connection: "c",
            caption: "Staging", schema: "sakila", reference: "sakila" };
        const sakila = diagramDiffOf(server, { schema: "sakila",
            equal: false, diff: { tables: { added: ["film"] } },
            uncertain: [] });
        kept.referenced = { sakila };
        ModelerPanel.diffsChanged("project:shop");
        const last = posted(panel).at(-1);
        expect(last?.type === "diff" && last.referenced).toEqual({ sakila });
        expect(last?.type === "diff" && last.diff?.against)
            .toBe("release 1.0.0");

        // The view compared the own schema: the diagram shows that.
        const release = { kind: "release", version: "previous" } as const;
        kept.own = { comparison: release, diff: diagramDiffOf(release,
            { ...DIFF, expected: "0.9.0", actual: "development" }) };
        ModelerPanel.diffsChanged("project:shop");
        const adopted = posted(panel).at(-1);
        expect(adopted?.type === "diff" && adopted.diff?.against)
            .toBe("release 0.9.0");
        expect(calls).toHaveLength(1);
        panel.dispose();
    });

    /**
     * @param diff A diff host.
     *
     * @returns What the MSM Projects view keeps of the project, filled by
     *          the host's `shown`.
     */
    const keepShown = (diff: IModelerHost): IProjectDiffs => {
        const kept: IProjectDiffs = { referenced: {} };
        diff.diff = { ...diff.diff!,
            shown: (_projectPath, comparison, shownDiff) => {
                kept.own = { comparison, diff: shownDiff };
                ModelerPanel.diffsChanged("project:shop");
            },
            kept: () => { return kept; } };

        return kept;
    };

    it("posts its compare's diff once, and takes no diff it hid back from "
        + "the MSM Projects view", async () => {
        const { host: diff } = diffHost([{ ...DIFF, expected: "1.0.0",
            actual: "development" }]);
        keepShown(diff);
        quickPickAnswers.push("$(history) Previous Release");
        ModelerPanel.show(extensionUri as never, projectSource(), "Main",
            diff);
        const panel = lastPanel();
        await ready(panel);
        (panel.webview as MockWebview).receive({ type: "requestDiff" });
        await flush();
        expect(posted(panel).filter((message) => {
            return message.type === "diff" && message.diff !== undefined;
        })).toHaveLength(1);

        (panel.webview as MockWebview).receive({ type: "clearDiff" });
        await flush();
        ModelerPanel.diffsChanged("project:shop");
        const last = posted(panel).at(-1);
        expect(last?.type === "diff" && last.diff).toBeFalsy();
        (panel.webview as MockWebview).receive({ type: "ready" });
        await flush();
        expect(posted(panel).at(-1)?.type).toBe("load");
        panel.dispose();
    });

    it("drops an edit's re-compare where the view compared with something "
        + "else meanwhile", async () => {
        const from = projectSource(() => {
            return Promise.resolve({ model: { ...model, schema: "shop",
                sourceHash: "sha256:two" }, notes: [] });
        });
        const { host: diff, calls } = diffHost([{ ...DIFF, expected: "1.0.0",
            actual: "development" }]);
        const kept = keepShown(diff);
        let answer: (report: IDiffReport) => void = () => { /* set below */ };
        const api = await diff.diff!.msmApi();
        diff.diff = { ...diff.diff!, msmApi: () => {
            return Promise.resolve({ ...api,
                compareSchema: (options: IMsmCompareOptions) => {
                    if (options.objects === undefined) {
                        return api.compareSchema(options);
                    }
                    calls.push(options);

                    return new Promise<IDiffReport>((resolve) => {
                        answer = resolve;
                    });
                } } as IMsmApi);
        } };
        quickPickAnswers.push("$(history) Previous Release");
        ModelerPanel.show(extensionUri as never, from, "Main", diff);
        const panel = lastPanel();
        await ready(panel);
        (panel.webview as MockWebview).receive({ type: "requestDiff" });
        await flush();
        (panel.webview as MockWebview).receive({ type: "schemaEdit",
            edits: [{ op: "drop_column", table: "orders", column: "note" }] });
        await flush();
        await flush();
        expect(calls).toHaveLength(2);

        // The view compares with a server while the edit's compare runs.
        const server: DiffComparison = { kind: "server", connection: "c",
            caption: "Staging", schema: "shop" };
        kept.own = { comparison: server, diff: diagramDiffOf(server, DIFF) };
        ModelerPanel.diffsChanged("project:shop");
        answer({ schema: "shop", equal: true, partial: true, diff: {},
            uncertain: [] });
        await flush();

        const last = posted(panel).at(-1);
        expect(last?.type === "diff" && last.diff?.against).toBe("Staging");
        expect(last?.type === "diff" && last.diff?.report).toBe(DIFF);
        expect(kept.own.comparison).toBe(server);
        panel.dispose();
    });

    it("keeps what it showed where the pick is cancelled", async () => {
        const { host: diff, calls } = diffHost([]);
        ModelerPanel.show(extensionUri as never, projectSource(), "Main",
            diff);
        const panel = lastPanel();
        await ready(panel);

        (panel.webview as MockWebview).receive({ type: "requestDiff" });
        await flush();

        expect(calls).toEqual([]);
        // A project's diagram: Compare With has a choice to offer.
        expect(posted(panel).at(-1)).toEqual({ type: "diff", choice: true });
        panel.dispose();
    });
});
