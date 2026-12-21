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

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
    IMsmApi,
    IMsmDiagramSummary,
    IMsmSchemaEdit,
    IMsmSchemaEditResult,
} from "../../mcp/msmApi.js";
import { DiagramDrafts } from "../../modeler/diagramDrafts.js";
import { setupOf } from "../../modeler/diagramSetup.js";
import {
    CATALOG_FORMAT,
    DIAGRAM_FORMAT,
    SCHEMA_DEFINITION_FORMAT,
    type IDiagramDocument,
    type IDiagramRow,
    type IRestObjectDefinition,
} from "../../modeler/modelFormat.js";
import type { SaveState } from "../../modeler/modelerProtocol.js";
import {
    ConnectionModelSource,
    describeEdit,
    sdkDetail,
    isStaleDiagram,
    isStaleSnapshot,
    type IModelSource,
    diagramHash,
    ProjectModelSource,
} from "../../modeler/modelSources.js";
import type { IActionRow } from "../../webview/protocol.js";

const PROJECT = "/work/shop.msm.project";

const snapshot = (
    hash = "sha256:one",
    format: typeof SCHEMA_DEFINITION_FORMAT | typeof CATALOG_FORMAT
        = SCHEMA_DEFINITION_FORMAT,
): IDiagramRow => {
    return {
        name: "schema_definition",
        format,
        document: { format, schema: "shop",
            source_hash: hash, tables: [], views: [], routines: [] },
    };
};

const diagram = (name: string, left = 10): IDiagramDocument => {
    return {
        format: DIAGRAM_FORMAT,
        name,
        width: 100,
        height: 100,
        layers: [],
        figures: [
            { id: "t", type: "TableFigure", name: "customer", table: "customer",
                left, top: 10, width: 120, height: 60 },
            { id: "logo", type: "ImageFigure", name: "Logo", left: 0, top: 0,
                width: 20, height: 20, image_size: 400 },
        ],
        connections: [],
    };
};

/**
 * Waits until the saves a test started are done: the save states end with
 * one that is not pending or saving.
 *
 * @param fake The test's setup.
 */
const settle = async (fake: IFake): Promise<void> => {
    await vi.waitFor(() => {
        expect(["saved", "failed"]).toContain(fake.states.at(-1)?.state);
    });
};

/** What the fake api was called with, in order. */
type Call = [string, ...unknown[]];

interface IFake {
    source: ProjectModelSource;
    calls: Call[];
    rows: IDiagramRow[];
    drafts: DiagramDrafts;
    states: SaveState[];
    actions: IActionRow[];
    asked: string[];
    /** The diagrams the MSM Projects view was told were saved. */
    saved: string[];
    /** Makes the next save fail. */
    failSave: (error?: Error) => void;
    failRemove: (error?: Error) => void;
    /** Makes the next schema edit fail. */
    failEdit: (error?: Error) => void;
    /** What msm lists of the project's snapshot. */
    listing: {
        schemaDefinition?: { tables: number; current: boolean;
            source_hash?: string };
        diagrams?: IMsmDiagramSummary[];
    };
    /** The files msm answers a read of the referenced schemas with. */
    referencedFiles: string[];
    /** The diagrams the user was asked about, changed outside. */
    changesAsked: string[];
    /** Answers the next questions about changes made outside. */
    keepMine: (keep: boolean) => void;
    /** The `base_hash` each save was made against. */
    baseHashes: Array<string | undefined>;
    /** The hash msm answers each save with; none where left out. */
    answerHash: (hash: string | undefined) => void;
}

/**
 * @param fake A source's test setup.
 *
 * @returns The calls its Actions rows showed, while they ran.
 */
const calls = (fake: IFake): string[] => {
    return fake.actions.flatMap((row) => {
        // A call alone is its action's row, without a child.
        return row.role === "statement" ? [row.statement]
            : (row.children ?? []).map((child) => { return child.statement; });
    });
};

const setUp = (keep = false): IFake => {
    const folder = mkdtempSync(join(tmpdir(), "drafts-"));
    const drafts = new DiagramDrafts(folder);
    const calls: Call[] = [];
    const rows: IDiagramRow[] = [snapshot(),
        { name: "Main", format: DIAGRAM_FORMAT, document: diagram("Main") }];
    let saveError: Error | undefined;
    let removeError: Error | undefined;
    let editError: Error | undefined;
    const baseHashes: Array<string | undefined> = [];
    let nextHash: string | undefined;
    const listing: IFake["listing"] = {};
    const referencedFiles: string[] = [];
    const api = {
        listSchemaDiagrams: (path: string) => {
            calls.push(["list", path]);

            return Promise.resolve({ diagrams: [], ...listing });
        },
        updateSchemaDefinition: (path: string) => {
            calls.push(["update", path]);

            return Promise.resolve();
        },
        updateReferencedSchemas: (path: string) => {
            calls.push(["references", path]);

            return Promise.resolve([...referencedFiles]);
        },
        getSchemaDiagrams: (path: string, name?: string) => {
            calls.push(name === undefined ? ["get", path] : ["get", path, name]);

            return Promise.resolve(structuredClone(rows));
        },
        setSchemaDiagram: (_path: string, document: IDiagramDocument,
            base?: string) => {
            calls.push(["set", document.name]);
            baseHashes.push(base);
            if (saveError !== undefined) {
                const error = saveError;
                saveError = undefined;

                return Promise.reject(error);
            }

            return Promise.resolve({
                files: ["/work/shop.msm.project/development/x.sql"],
                ...(nextHash === undefined ? {} : { hash: nextHash }),
            });
        },
        removeSchemaDiagram: (_path: string, name: string) => {
            calls.push(["remove", name]);
            if (removeError !== undefined) {
                const error = removeError;
                removeError = undefined;

                return Promise.reject(error);
            }

            return Promise.resolve(["/work/shop.msm.project/development/x.sql"]);
        },
        layoutSchemaDiagram: (_path: string, name: string) => {
            calls.push(["layout", name]);

            return Promise.resolve({ name, placed: ["a", "b"],
                connections_added: 1, files: [] });
        },
        setSchemaDiagramSettings: (_path: string, name: string,
            edit: Record<string, unknown>) => {
            calls.push(["setup", name, edit.op as string]);

            return Promise.resolve(["/work/shop.msm.project/development/x.sql"]);
        },
        renameSchemaDiagram: (_path: string, name: string, newName: string) => {
            calls.push(["rename", name, newName]);

            return Promise.resolve(["/work/shop.msm.project/development/x.sql"]);
        },
        getSchemaDiagramImage: (_path: string, name: string, id: string) => {
            calls.push(["image", name, id]);

            return Promise.resolve("data:image/png;base64,AAAA");
        },
        editSchema: (
            _path: string,
            _edits: IMsmSchemaEdit[],
            base: string,
            schema?: string,
        ): Promise<IMsmSchemaEditResult> => {
            calls.push(schema === undefined ? ["edit", base]
                : ["edit", base, schema]);
            if (editError !== undefined) {
                const error = editError;
                editError = undefined;

                return Promise.reject(error);
            }

            return Promise.resolve({
                rows: [snapshot("sha256:two"), rows[1]],
                files: ["a.sql"],
                migration: [],
                notes: [{ message: "A view refers to it." }],
            });
        },
    } as unknown as IMsmApi;
    const states: SaveState[] = [];
    const actions: IActionRow[] = [];
    const asked: string[] = [];
    const saved: string[] = [];
    const changesAsked: string[] = [];
    let keepMine = false;
    const source = new ProjectModelSource(PROJECT, {
        keepChanges: (name) => {
            changesAsked.push(name);

            return Promise.resolve(keepMine);
        },
        msmApi: () => { return Promise.resolve(api); },
        put: (_connection, row) => { actions.push(row); },
        drafts,
        keepDraft: (name) => {
            asked.push(name);

            return Promise.resolve(keep);
        },
        diagramSaved: (path, document) => {
            saved.push(`${path} ${document.name}`);
        },
        log: () => { /* not looked at */ },
    }, 0);
    source.onSaveState = (state) => { states.push(state); };

    return {
        source, calls, rows, drafts, states, actions, asked, saved, listing,
        referencedFiles, changesAsked,
        keepMine: (keep) => { keepMine = keep; },
        baseHashes,
        answerHash: (hash) => { nextHash = hash; },
        failSave: (error = new Error("disk full")) => { saveError = error; },
        failRemove: (error = new Error("unknown tool")) => {
            removeError = error;
        },
        failEdit: (error = new Error("unsupported")) => { editError = error; },
    };
};

describe("ProjectModelSource", () => {
    let fake: IFake;

    beforeEach(() => {
        fake = setUp();
    });

    it("reads a project's diagrams through msm, without an action",
        async () => {
        expect(fake.source.schemaTitle).toBe("shop");
        expect(fake.source.target("Main")).toEqual({ kind: "project",
            projectPath: PROJECT, diagram: "Main" });
        const { model, source } = await fake.source.read();

        expect(source).toBe(PROJECT);
        expect(model.sourceHash).toBe("sha256:one");
        expect(model.diagrams.map((entry) => { return entry.name; }))
            .toEqual(["Main"]);
        expect(fake.calls).toContainEqual(["get", PROJECT]);
        // Every viewer opened reads them: the Actions tab is no log of it.
        expect(fake.actions).toEqual([]);
    });

    it("keeps a change at once, saves it once settled, then drops it",
        async () => {
            await fake.source.read();
            // The save waits until the draft is read: with the test's
            // 0 ms delay it would otherwise drop the draft meanwhile.
            vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
            try {
                fake.source.changed(diagram("Main", 50));

                const [kept] = await fake.drafts.list(PROJECT);
                expect(kept.document.figures[0].left).toBe(50);
                expect(kept.base).toBe(diagramHash(diagram("Main")));
                vi.runOnlyPendingTimers();
            } finally {
                vi.useRealTimers();
            }
            await settle(fake);

            expect(fake.calls.at(-1)).toEqual(["set", "Main"]);
            expect(await fake.drafts.list(PROJECT)).toEqual([]);
            expect(fake.states.map((state) => { return state.state; }))
                .toEqual(["pending", "saving", "saved"]);
            // The MSM Projects view draws it as saved.
            expect(fake.saved).toEqual([`${PROJECT} Main`]);
        });

    it("saves the last of quick changes once", async () => {
        await fake.source.read();
        fake.source.changed(diagram("Main", 20));
        fake.source.changed(diagram("Main", 30));
        await settle(fake);

        expect(fake.calls.filter((call) => { return call[0] === "set"; }))
            .toHaveLength(1);
        // The auto-store saves after every change: no Actions row of it.
        expect(fake.actions).toEqual([]);
    });

    it("keeps the draft where a save fails", async () => {
        await fake.source.read();
        fake.failSave();
        fake.source.changed(diagram("Main", 50));
        await settle(fake);

        expect(fake.states.at(-1)).toEqual({ state: "failed",
            message: "disk full" });
        expect(await fake.drafts.list(PROJECT)).toHaveLength(1);
    });

    it("takes up the changes a closed VS Code left, and saves them",
        async () => {
            fake.drafts.put(PROJECT, diagram("Main", 70),
                diagramHash(diagram("Main")));
            const { model } = await fake.source.read();

            const figures = model.diagrams[0].figures;
            expect(figures[0].left).toBe(70);
            // The draft has no pictures; the project's stand-in stays.
            expect(figures[1].image_size).toBe(400);
            expect(fake.asked).toEqual([]);
            await settle(fake);
            expect(fake.calls.at(-1)).toEqual(["set", "Main"]);
            expect(await fake.drafts.list(PROJECT)).toEqual([]);
        });

    it("asks before changes of a diagram the project changed since",
        async () => {
            fake.drafts.put(PROJECT, diagram("Main", 70), "sha256:older");
            const { model } = await fake.source.read();

            expect(fake.asked).toEqual(["Main"]);
            expect(model.diagrams[0].figures[0].left).toBe(10);
            expect(await fake.drafts.list(PROJECT)).toEqual([]);

            const keeping = setUp(true);
            keeping.drafts.put(PROJECT, diagram("Main", 70), "sha256:older");
            expect((await keeping.source.read()).model.diagrams[0].figures[0]
                .left).toBe(70);
        });

    it("drops the changes of a diagram the project no longer has",
        async () => {
            fake.drafts.put(PROJECT, diagram("Gone"), "x");
            await fake.source.read();

            expect(await fake.drafts.list(PROJECT)).toEqual([]);
            expect(fake.asked).toEqual([]);
        });

    it("saves what waits before a schema edit, then edits", async () => {
        await fake.source.read();
        fake.source.changed(diagram("Main", 50));
        const outcome = await fake.source.edit([{ op: "rename_table",
            table: "customer", new_name: "client" }], "sha256:one");

        expect(fake.calls.slice(-2)).toEqual([["set", "Main"],
            ["edit", "sha256:one"]]);
        expect(outcome.model.sourceHash).toBe("sha256:two");
        expect(outcome.notes).toEqual(["A view refers to it."]);
        expect(calls(fake)).toContainEqual(expect.stringContaining(
            "edits=rename_table customer -> client"));
    });

    it("makes a change queued behind its own edit against the edit's "
        + "snapshot, not the one its caller read", async () => {
        await fake.source.read();
        // Both read sha256:one; the first edit replaces it by sha256:two.
        await Promise.all([
            fake.source.edit([{ op: "rename_table", table: "customer",
                new_name: "client" }], "sha256:one"),
            fake.source.edit([{ op: "rename_table", table: "client",
                new_name: "buyer" }], "sha256:one"),
        ]);

        expect(fake.calls.filter((call) => { return call[0] === "edit"; }))
            .toEqual([["edit", "sha256:one"], ["edit", "sha256:two"]]);
    });

    it("edits a stored reference against its entry's hash, which no edit "
        + "of the project's own replaces", async () => {
        await fake.source.read();
        // The project's edit replaces sha256:one by sha256:two ...
        await fake.source.edit([{ op: "rename_table", table: "customer",
            new_name: "client" }], "sha256:one");
        // ... which a reference's hash is not taken for.
        await fake.source.edit([{ op: "rename_table", table: "film",
            new_name: "movie" }], "sha256:one", [], "sakila");

        expect(fake.calls.filter((call) => { return call[0] === "edit"; }))
            .toEqual([["edit", "sha256:one"],
                ["edit", "sha256:one", "sakila"]]);
        expect(calls(fake)).toContainEqual(expect.stringContaining(
            "schema=sakila"));
    });

    it("makes a stale snapshot again after what waits is saved, and only "
        + "a stale one where asked", async () => {
        await fake.source.read();
        fake.source.changed(diagram("Main", 50));
        fake.listing.schemaDefinition = { tables: 1, current: false };

        expect(await fake.source.updateSnapshot(true)).toBe(true);
        expect(fake.calls.slice(-3)).toEqual([["set", "Main"],
            ["list", PROJECT], ["update", PROJECT]]);
        expect(calls(fake)).toContainEqual(expect.stringContaining(
            "msm.update_schema_definition("));

        // Current, or none yet: left alone, so making it cannot lead to
        // another, and a project without one waits for the command.
        fake.listing.schemaDefinition = { tables: 1, current: true };
        expect(await fake.source.updateSnapshot(true)).toBe(false);
        fake.listing.schemaDefinition = undefined;
        expect(await fake.source.updateSnapshot(true)).toBe(false);
        expect(fake.calls.filter(([what]) => {
            return what === "update";
        })).toHaveLength(1);

        // The command makes it whatever msm says.
        expect(await fake.source.updateSnapshot()).toBe(true);
        expect(fake.calls.at(-1)).toEqual(["update", PROJECT]);
    });

    it("saves the diagrams a schema edit placed figures on once it is made",
        async () => {
            await fake.source.read();
            await fake.source.edit([{ op: "add_table", table: { name: "t" } }],
                "sha256:one", [diagram("Main", 70)]);

            expect(fake.calls.slice(-2)).toEqual([["edit", "sha256:one"],
                ["set", "Main"]]);
            expect(await fake.drafts.list(PROJECT)).toEqual([]);
            expect(calls(fake)).toContainEqual(expect.stringContaining(
                "edits=add_table t"));
        });

    it("drops those diagrams where the edit fails, and saves nothing",
        async () => {
            await fake.source.read();
            fake.failEdit();

            await expect(fake.source.edit([{ op: "add_table",
                table: { name: "t" } }], "sha256:one", [diagram("Main", 70)]))
                .rejects.toThrow("unsupported");
            expect(fake.calls.filter((call) => { return call[0] === "set"; }))
                .toEqual([]);
            expect(await fake.drafts.list(PROJECT)).toEqual([]);
        });

    it("says nothing waits once a failed edit dropped the changes made "
        + "meanwhile", async () => {
        await fake.source.read();
        fake.failEdit();
        const editing = fake.source.edit([{ op: "add_table",
            table: { name: "t" } }], "sha256:one", [diagram("Main", 70)]);
        fake.source.changed(diagram("Main", 80));

        await expect(editing).rejects.toThrow("unsupported");
        expect(fake.states.at(-1)).toEqual({ state: "saved" });
    });

    it("counts an edit as made when the save of its diagrams fails",
        async () => {
            await fake.source.read();
            fake.failSave();
            const outcome = await fake.source.edit([{ op: "add_table",
                table: { name: "t" } }], "sha256:one", [diagram("Main", 70)]);

            expect(outcome.model.sourceHash).toBe("sha256:two");
            expect(fake.calls.slice(-2)).toEqual([["edit", "sha256:one"],
                ["set", "Main"]]);
            expect(fake.states.at(-1)?.state).toBe("failed");
        });

    it("deletes a diagram with its changes not saved yet, which would make "
        + "it again", async () => {
            await fake.source.read();
            vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
            try {
                fake.source.changed(diagram("Main", 50));
                expect(await fake.drafts.list(PROJECT)).toHaveLength(1);
                await fake.source.removeDiagram("Main");
                vi.runOnlyPendingTimers();
            } finally {
                vi.useRealTimers();
            }

            expect(fake.calls.at(-1)).toEqual(["remove", "Main"]);
            expect(fake.calls.filter((call) => { return call[0] === "set"; }))
                .toEqual([]);
            expect(await fake.drafts.list(PROJECT)).toEqual([]);
            expect(fake.states.at(-1)?.state).toBe("saved");
            expect(calls(fake)).toContainEqual(expect.stringContaining(
                "msm.edit_schema_diagram(action=remove, diagram=Main"));
        });

    it("keeps a diagram's changes where msm does not delete it", async () => {
        await fake.source.read();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        try {
            fake.source.changed(diagram("Main", 50));
            fake.failRemove();
            await expect(fake.source.removeDiagram("Main")).rejects
                .toThrow("unknown tool");
            expect(await fake.drafts.list(PROJECT)).toHaveLength(1);
            vi.runOnlyPendingTimers();
        } finally {
            vi.useRealTimers();
        }
        await fake.source.flush();

        expect(fake.calls.at(-1)).toEqual(["set", "Main"]);
    });

    it("ignores changes of a deleted diagram until the next read",
        async () => {
            await fake.source.read();
            await fake.source.removeDiagram("Main");
            fake.source.changed(diagram("Main", 50));
            await fake.source.flush();

            expect(fake.calls.filter((call) => { return call[0] === "set"; }))
                .toEqual([]);
            expect(await fake.drafts.list(PROJECT)).toEqual([]);
        });

    it("saves a diagram's changes before renaming it", async () => {
        await fake.source.read();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        try {
            fake.source.changed(diagram("Main", 50));
        } finally {
            vi.useRealTimers();
        }
        await fake.source.renameDiagram("Main", "Overview");

        expect(fake.calls.slice(-2)).toEqual([["set", "Main"],
            ["rename", "Main", "Overview"]]);
        expect(await fake.drafts.list(PROJECT)).toEqual([]);
    });

    it("saves a diagram's changes before laying it out", async () => {
        await fake.source.read();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        try {
            fake.source.changed(diagram("Main", 50));
        } finally {
            vi.useRealTimers();
        }
        await fake.source.layoutDiagram("Main");

        expect(fake.calls.slice(-2)).toEqual([["set", "Main"],
            ["layout", "Main"]]);
    });

    it("saves a diagram's changes before reading it for its setup",
        async () => {
            await fake.source.read();
            vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
            try {
                fake.source.changed(diagram("Main", 50));
            } finally {
                vi.useRealTimers();
            }
            const document = await fake.source.readDiagram("Main");

            expect(fake.calls.slice(-2)).toEqual([["set", "Main"],
                ["get", PROJECT, "Main"]]);
            expect(document?.name).toBe("Main");
            expect(await fake.source.readDiagram("Gone")).toBeUndefined();
        });

    it("sets a diagram up with set_diagram, as an action", async () => {
        await fake.source.read();
        await fake.source.setDiagramSettings("Main",
            setupOf(diagram("Main")));

        expect(fake.calls.slice(-1)).toEqual([["setup", "Main",
            "set_diagram"]]);
        expect(fake.actions.some((row) => {
            return JSON.stringify(row).includes("Set up the diagram Main");
        })).toBe(true);
    });

    it("reads a picture msm left out", async () => {
        expect(await fake.source.image("Main", "logo"))
            .toBe("data:image/png;base64,AAAA");
        expect(fake.calls).toEqual([["image", "Main", "logo"]]);
    });
});

describe("ConnectionModelSource", () => {
    it("reads a live schema's view, and saves nothing", async () => {
        const source = new ConnectionModelSource("dba@localhost", "shop",
            () => {
                return Promise.resolve({ view: "msm_metadata", rows: [
                    snapshot(),
                    { name: "Main", format: DIAGRAM_FORMAT,
                        document: diagram("Main") }] });
            });

        expect(source.editable).toBe(false);
        expect((source as IModelSource).changed).toBeUndefined();
        expect(source.target("Main")).toEqual({ kind: "connection",
            connection: "dba@localhost", schema: "shop", diagram: "Main" });
        expect((await source.read()).source).toBe("shop.msm_metadata");
    });

    it("names the view by the name it had: msm's old one, too", async () => {
        const source = new ConnectionModelSource("dba@localhost", "shop",
            () => {
                return Promise.resolve({ view: "msm_schema_diagrams", rows: [
                    snapshot(),
                    { name: "Main", format: DIAGRAM_FORMAT,
                        document: diagram("Main") }] });
            });

        expect((await source.read()).source).toBe("shop.msm_schema_diagrams");
    });

    it("reads the catalog a server deployed by msm has", async () => {
        const source = new ConnectionModelSource("dba@localhost", "shop",
            () => {
                return Promise.resolve({ view: "msm_metadata", rows: [
                    snapshot("sha256:one", CATALOG_FORMAT),
                    { name: "Main", format: DIAGRAM_FORMAT,
                        document: diagram("Main") },
                    // A row only a deployed server has, of a format the
                    // viewer does not read: skipped.
                    { name: "deployment", format: "msm-deployment/1",
                        document: "{\"fingerprint\": \"x\"}" },
                ] });
            });

        const { model } = await source.read();

        expect(model.schema).toBe("shop");
        expect(model.diagrams.map((each) => { return each.name; }))
            .toEqual(["Main"]);
    });
});

describe("diagramHash", () => {
    it("tells versions apart, but not key order, pictures or notations",
        () => {
            const reordered = JSON.parse(JSON.stringify(diagram("Main"),
                ["name", "format", "width", "height", "layers", "connections",
                    "figures", "id", "type", "table", "left", "top", "width",
                    "height", "image_size"])) as IDiagramDocument;
            const withPicture = diagram("Main");
            withPicture.figures[1].image = "data:image/png;base64,BBBB";
            withPicture.figureNotation = "workbench/default";

            expect(diagramHash(reordered)).toBe(diagramHash(diagram("Main")));
            expect(diagramHash(withPicture)).toBe(diagramHash(diagram("Main")));
            expect(diagramHash(diagram("Main", 11)))
                .not.toBe(diagramHash(diagram("Main")));
        });
});

describe("isStaleSnapshot", () => {
    it("tells msm's stale snapshot from the edits it refuses", () => {
        expect(isStaleSnapshot("The project has no schema snapshot yet: make "
            + "it with msm.updateSchemaDefinition")).toBe(true);
        expect(isStaleSnapshot("The schema changed since the snapshot the edits "
            + "were made against (`a`, now `b`)")).toBe(true);
        expect(isStaleSnapshot("The edits could not be made (bad-request): "
            + "column `price`: ...")).toBe(false);
    });
});

describe("describeEdit", () => {
    it("names an edit in a few words", () => {
        expect(describeEdit({ op: "rename_column", table: "t", column: "c",
            new_name: "d" })).toBe("rename_column t c -> d");
        expect(describeEdit({ op: "drop_table", table: "t" }))
            .toBe("drop_table t");
        expect(describeEdit({ op: "add_foreign_key", table: "t",
            foreign_key: { name: "fk_t_u" } })).toBe("add_foreign_key t fk_t_u");
    });
});

describe("DiagramDrafts", () => {
    it("keeps a draft per diagram of a project, and skips what it cannot read",
        async () => {
            const folder = mkdtempSync(join(tmpdir(), "drafts-"));
            const drafts = new DiagramDrafts(join(folder, "made"));
            expect(await drafts.list(PROJECT)).toEqual([]);

            drafts.put(PROJECT, diagram("Main"), "b1");
            drafts.put(PROJECT, diagram("Main", 20), "b1");
            drafts.put(PROJECT, diagram("Other"), "b2");
            drafts.put("/work/other.msm.project", diagram("Main"), "b3");
            writeFileSync(join(folder, "made", "junk.json"), "{");

            const listed = await drafts.list(PROJECT);
            expect(listed.map((draft) => { return draft.name; }).sort())
                .toEqual(["Main", "Other"]);
            const main = listed.find((draft) => { return draft.name === "Main"; });
            expect(main?.document.figures[0].left).toBe(20);
            expect(main?.savedAt).toBeInstanceOf(Date);

            drafts.remove(PROJECT, "Main");
            drafts.remove(PROJECT, "Never");
            expect((await drafts.list(PROJECT)).map((draft) => {
                return draft.name;
            })).toEqual(["Other"]);
        });
});

describe("a project's REST objects", () => {
    const sourceWith = (
        restObjects: (projectPath: string) => Promise<IRestObjectDefinition[]>,
        logs: string[],
    ): ProjectModelSource => {
        return new ProjectModelSource(PROJECT, {
            msmApi: () => { return Promise.reject(new Error("not used")); },
            put: () => { /* not looked at */ },
            drafts: new DiagramDrafts(mkdtempSync(join(tmpdir(), "rest-"))),
            keepDraft: () => { return Promise.resolve(false); },
            restObjects,
            log: (message) => { logs.push(message); },
        }, 0);
    };
    const actor: IRestObjectDefinition = { servicePath: "/svc",
        schemaPath: "/shop", requestPath: "/actor", objectType: "VIEW",
        dbObject: "actor", lines: ["{", "    id: id", "}"] };

    it("reads them from the project's Section 180", async () => {
        const logs: string[] = [];
        const asked: string[] = [];
        const source = sourceWith((path) => {
            asked.push(path);

            return Promise.resolve([actor]);
        }, logs);

        expect(await source.restObjects()).toEqual([actor]);
        expect(asked).toEqual([PROJECT]);
        expect(logs).toEqual([]);
    });

    it("shows none where they cannot be read, and logs why", async () => {
        const logs: string[] = [];
        const source = sourceWith(() => {
            return Promise.reject(new Error("no such file"));
        }, logs);

        expect(await source.restObjects()).toEqual([]);
        expect(logs).toEqual([`Could not read the REST objects of ${PROJECT}: `
            + "no such file"]);
    });
});

describe("sdkDetail", () => {
    it("says how many files an SDK dump wrote, and each of msm's warnings",
        () => {
            expect(sdkDetail({ files: ["a", "b"], warnings: [] }))
                .toBe("2 files");
            expect(sdkDetail({ files: ["a"], warnings: ["flag: text"] }))
                .toBe("1 file; flag: text");
        });
});

describe("ProjectModelSource.outsideChanges", () => {
    let fake: IFake;

    /** What a look finds where nothing changed. */
    const NOTHING = { changed: false, reload: false, stale: false,
        diagrams: [] };

    beforeEach(() => {
        fake = setUp();
    });

    it("has nothing to compare with before it read the project", async () => {
        expect(await fake.source.outsideChanges()).toEqual({ changed: true,
            reload: false, stale: false, diagrams: [] });
        // The project as read then is what the next look compares with.
        expect(await fake.source.outsideChanges()).toEqual(NOTHING);
        // A change on disk is not an action of its own.
        expect(fake.actions).toEqual([]);
    });

    it("finds nothing new in its own saves", async () => {
        await fake.source.read();
        fake.source.changed(diagram("Main", 50));
        await settle(fake);
        // msm has what the viewer saved.
        fake.rows[1] = { name: "Main", format: DIAGRAM_FORMAT,
            document: diagram("Main", 50) };

        expect(await fake.source.outsideChanges()).toEqual(NOTHING);
    });

    it("finds the diagrams changed, added and removed outside, and a new "
        + "snapshot", async () => {
        await fake.source.read();
        fake.rows[0] = snapshot("sha256:two");
        fake.rows[1] = { name: "Main", format: DIAGRAM_FORMAT,
            document: diagram("Main", 99) };
        fake.rows.push({ name: "Other", format: DIAGRAM_FORMAT,
            document: diagram("Other") });

        expect(await fake.source.outsideChanges()).toEqual({ changed: true,
            reload: true, stale: false, diagrams: ["Main", "Other"] });

        fake.rows.pop();

        expect(await fake.source.outsideChanges()).toEqual({ changed: true,
            reload: true, stale: false, diagrams: ["Other"] });
        expect(fake.changesAsked).toEqual([]);
    });

    it("drops the viewer's changes of a diagram changed outside, unless "
        + "the user keeps them", async () => {
        await fake.source.read();
        fake.rows[1] = { name: "Main", format: DIAGRAM_FORMAT,
            document: diagram("Main", 99) };
        fake.source.changed(diagram("Main", 50));

        expect(await fake.source.outsideChanges()).toEqual({ changed: true,
            reload: true, stale: false, diagrams: ["Main"] });
        expect(fake.changesAsked).toEqual(["Main"]);
        await expect(fake.drafts.list(PROJECT)).resolves.toEqual([]);
        await vi.waitFor(() => {
            expect(fake.states.at(-1)?.state).toBe("saved");
        });
        expect(fake.calls.some((call) => { return call[0] === "set"; }))
            .toBe(false);

        fake.keepMine(true);
        fake.rows[1] = { name: "Main", format: DIAGRAM_FORMAT,
            document: diagram("Main", 77) };
        fake.source.changed(diagram("Main", 60));

        // The viewer goes on showing the changes kept.
        expect(await fake.source.outsideChanges()).toEqual({ changed: true,
            reload: false, stale: false, diagrams: ["Main"] });
        await settle(fake);
        expect(fake.calls).toContainEqual(["set", "Main"]);
    });

    it("takes what its own layout and snapshot wrote as the project's",
        async () => {
            await fake.source.read();
            await fake.source.layoutDiagram("Main");
            fake.rows[1] = { name: "Main", format: DIAGRAM_FORMAT,
                document: diagram("Main", 300) };
            fake.listing.schemaDefinition = { tables: 1, current: false };
            await fake.source.updateSnapshot(true);
            fake.listing.schemaDefinition.current = true;
            fake.rows[0] = snapshot("sha256:two");

            expect(await fake.source.outsideChanges()).toEqual(NOTHING);
        });

    it("takes the snapshot its referenced schemas read again wrote as its "
        + "own, and nothing where msm wrote nothing", async () => {
        await fake.source.read();

        expect(await fake.source.updateReferencedSchemas()).toBe(false);
        fake.referencedFiles.push(
            "/work/shop.msm.project/development/schema_definition.json");
        expect(await fake.source.updateReferencedSchemas()).toBe(true);
        expect(fake.calls.filter(([what]) => {
            return what === "references";
        })).toEqual([["references", PROJECT], ["references", PROJECT]]);
        fake.rows[0] = snapshot("sha256:two");

        expect(await fake.source.outsideChanges()).toEqual(NOTHING);
        // Made on a change elsewhere: no action of its own.
        expect(fake.actions).toEqual([]);
    });

    it("says the snapshot is stale, and trusts a summary with diagram "
        + "hashes without reading the rows", async () => {
        fake.rows[1] = { ...fake.rows[1], hash: "h1" };
        await fake.source.read();
        fake.listing.schemaDefinition = { tables: 0, current: true,
            source_hash: "sha256:one" };
        fake.listing.diagrams = [{ name: "Main", figures: 2, connections: 0,
            hash: "h1" }];
        const reads = (): number => {
            return fake.calls.filter((call) => {
                return call[0] === "get";
            }).length;
        };
        const before = reads();

        expect(await fake.source.outsideChanges()).toEqual(NOTHING);
        expect(reads()).toBe(before);

        fake.listing.schemaDefinition.current = false;
        fake.listing.diagrams[0].hash = "h2";

        expect(await fake.source.outsideChanges())
            .toMatchObject({ stale: true });
        expect(reads()).toBe(before + 1);
    });
});

describe("ProjectModelSource saves against msm's diagram hashes", () => {
    let fake: IFake;

    const STALE = "The diagram `Main` changed since the version the change "
        + "was made against (`h1`, now `h2`): read it again and redo the "
        + "change.";

    beforeEach(() => {
        fake = setUp();
        fake.rows[1] = { ...fake.rows[1], hash: "h1" };
    });

    it("tells a stale diagram from other refusals", () => {
        expect(isStaleDiagram(STALE)).toBe(true);
        expect(isStaleDiagram("The schema changed since the snapshot the "
            + "edits were made against")).toBe(false);
    });

    it("saves against the hash read, then against the one msm answered",
        async () => {
            await fake.source.read();
            fake.answerHash("h2");
            fake.source.changed(diagram("Main", 50));
            await settle(fake);
            fake.source.changed(diagram("Main", 60));
            await settle(fake);

            expect(fake.baseHashes).toEqual(["h1", "h2"]);
        });

    it("writes anyway where the shell has no diagram hashes", async () => {
        fake.rows[1] = { name: "Main", format: DIAGRAM_FORMAT,
            document: diagram("Main") };
        await fake.source.read();
        fake.source.changed(diagram("Main", 50));
        await settle(fake);

        expect(fake.baseHashes).toEqual([undefined]);
    });

    it("drops the changes msm refused as stale, unless the user keeps "
        + "them: then they are saved against the project's diagram now",
        async () => {
            await fake.source.read();
            fake.failSave(new Error(STALE));
            fake.source.changed(diagram("Main", 50));
            await vi.waitFor(() => {
                expect(fake.changesAsked).toEqual(["Main"]);
            });
            await vi.waitFor(() => {
                expect(fake.states.at(-1)?.state).toBe("saved");
            });
            expect(fake.baseHashes).toEqual(["h1"]);
            await expect(fake.drafts.list(PROJECT)).resolves.toEqual([]);

            fake.keepMine(true);
            fake.rows[1] = { ...fake.rows[1], hash: "h2" };
            fake.failSave(new Error(STALE));
            fake.source.changed(diagram("Main", 60));
            await vi.waitFor(() => {
                expect(fake.baseHashes).toEqual(["h1", "h1", "h2"]);
            });
            await settle(fake);
            expect(fake.calls).toContainEqual(["get", PROJECT]);
        });
});
