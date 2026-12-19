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

import type { IDiffReport } from "../../modeler/modelFormat.js";
import { diagramDiffOf, type DiffComparison } from "../../modeler/schemaDiff.js";
import { diffRowOf, diffUriOf, ProjectDiffs, type IDiffBasis }
    from "../../msm/projectDiffs.js";
import { resetVscodeMock, Uri } from "../mocks/vscode.js";

/** @returns Once the promises queued so far settled. */
const flush = (): Promise<void> => {
    return new Promise((resolve) => { setTimeout(resolve, 0); });
};

const PROJECT = "/work/shop project.msm.project";
const SERVER: DiffComparison = { kind: "server", connection: "c",
    caption: "Staging", schema: "shop" };

/** Development against the server: `orders` missing there, `customers`
 *  changed, `audit` only on the server; a view written differently. */
const REPORT: IDiffReport = {
    schema: "shop",
    equal: false,
    diff: {
        tables: {
            added: ["audit"],
            dropped: ["orders"],
            changed: [{ name: "Customers", columns: {
                changed: [{ name: "email", member: "type",
                    expected: "varchar(80)", actual: "varchar(120)" }] } }],
        },
    },
    uncertain: [{ kind: "view", name: "v_orders", member: "definition",
        expected: "a", actual: "b" }],
};

describe("ProjectDiffs", () => {
    let diffs: ProjectDiffs;
    let changed: string[];
    /** What each schema is now, by `project|reference`; its watched one. */
    let bases: Map<string, IDiffBasis>;

    const decoration = (place: Parameters<typeof diffUriOf>[0]) => {
        return diffs.provideFileDecoration(diffUriOf(place) as never);
    };

    beforeEach(() => {
        resetVscodeMock();
        bases = new Map([[`${PROJECT}|`, { watch: PROJECT, hash: "h1" }]]);
        diffs = new ProjectDiffs((projectPath, reference) => {
            // Names compared as the server does.
            return Promise.resolve(bases.get(`${projectPath}|${
                reference?.toLowerCase() ?? ""}`));
        });
        changed = [];
        diffs.onDidChange((projectPath) => { changed.push(projectPath); });
        diffs.set(PROJECT, undefined, { comparison: SERVER,
            diff: diagramDiffOf(SERVER, REPORT) });
    });

    it("keeps a row's place in its uri, whatever its names hold", () => {
        for (const place of [{ projectPath: PROJECT },
            { projectPath: PROJECT, reference: "Sakila/x" },
            { projectPath: PROJECT, reference: "r:1/b%c",
                objectType: "table" }]) {
            expect(diffRowOf(diffUriOf(place) as never)).toEqual(place);
        }
        expect(diffRowOf(Uri.file("/a") as never)).toBeUndefined();
    });

    it("marks objects with git's letters and icons, as the diagram marks "
        + "them, without a uri", () => {
        const mark = (objectType: string, name: string) => {
            return diffs.objectMark({ projectPath: PROJECT, objectType, name });
        };
        expect(mark("table", "orders")).toEqual({ letter: "D",
            icon: { id: "diff-removed", color: {
                id: "gitDecoration.deletedResourceForeground" } },
            tooltip: "missing on server" });
        // Names compared as the server does.
        expect(mark("table", "customers")?.letter).toBe("M");
        expect(mark("view", "v_orders")).toMatchObject({ letter: "?",
            icon: { id: "question" } });
        expect(mark("table", "products")).toBeUndefined();
        expect(diffs.objectMark({ projectPath: PROJECT, reference: "hr",
            objectType: "table", name: "orders" })).toBeUndefined();
    });

    it("says on the project's row that a diff is on, and clears all its "
        + "schemas' at once", () => {
        const reference: DiffComparison = { ...SERVER, schema: "sakila",
            reference: "Sakila" };
        diffs.set(PROJECT, "Sakila", { comparison: reference,
            diff: diagramDiffOf(reference, { ...REPORT, equal: true,
                diff: {}, uncertain: [] }) });
        const summary = diffs.summaryOf(PROJECT);
        expect(summary?.description).toBe("diff with Staging");
        expect(summary?.tooltip.split("\n").slice(0, 2)).toEqual([
            "Schema: 3 objects differ from Staging",
            "Referenced schema sakila: No differences with Staging"]);
        expect(diffs.summaryOf("/elsewhere")).toBeUndefined();

        changed = [];
        diffs.clearProject(PROJECT);
        expect(changed).toEqual([PROJECT]);
        expect(diffs.summaryOf(PROJECT)).toBeUndefined();
        expect(diffs.get(PROJECT, "sakila")).toBeUndefined();
        // Nothing left: nothing changes.
        diffs.clearProject(PROJECT);
        expect(changed).toEqual([PROJECT]);
    });

    it("counts a folder's objects that differ, naming those it has no row "
        + "of, and the schema's", () => {
        const tables = decoration({ projectPath: PROJECT,
            objectType: "table" });
        expect(tables?.badge).toBe("3");
        expect(tables?.tooltip).toBe("3 tables differ from Staging; only on "
            + "the server: audit");
        expect(decoration({ projectPath: PROJECT, objectType: "view" }))
            .toBeUndefined();
        expect(decoration({ projectPath: PROJECT })?.tooltip)
            .toBe("3 objects differ from Staging");
    });

    it("keeps a referenced schema's diff apart from the project's own",
        () => {
            const reference: DiffComparison = { ...SERVER, schema: "sakila",
                reference: "sakila" };
            diffs.set(PROJECT, "Sakila", { comparison: reference,
                diff: diagramDiffOf(reference, { schema: "sakila",
                    equal: true, diff: {}, uncertain: [] }) });
            expect(decoration({ projectPath: PROJECT, reference: "sakila" }))
                .toMatchObject({ badge: "✓",
                    tooltip: "No differences with Staging" });
            expect(diffs.objectMark({ projectPath: PROJECT,
                reference: "sakila", objectType: "table", name: "orders" }))
                .toBeUndefined();

            diffs.clear(PROJECT, "SAKILA");
            expect(diffs.get(PROJECT, "sakila")).toBeUndefined();
            expect(diffs.get(PROJECT)).toBeDefined();
            expect(changed).toEqual([PROJECT, PROJECT, PROJECT]);
        });

    it("says a diff is older than the schema once what it was made against "
        + "moved, not for diagrams alone, and moves it with the project",
    async () => {
        await flush();
        // A change of the diagrams: the snapshot's hash stays.
        await diffs.projectChanged(PROJECT);
        expect(diffs.get(PROJECT)?.diff.stale).toBeUndefined();
        expect(changed).toEqual([PROJECT]);

        bases.set(`${PROJECT}|`, { watch: PROJECT, hash: "h2" });
        await diffs.projectChanged("/work/other");
        expect(diffs.get(PROJECT)?.diff.stale).toBeUndefined();
        await diffs.projectChanged(PROJECT);
        await diffs.projectChanged(PROJECT);
        expect(decoration({ projectPath: PROJECT })?.tooltip).toBe(
            "3 objects differ from Staging (made before the last change: "
            + "compare again to update it)");
        expect(changed).toEqual([PROJECT, PROJECT]);

        diffs.moved(PROJECT, "/work/new.msm.project");
        expect(diffs.get(PROJECT)).toBeUndefined();
        expect(diffs.get("/work/new.msm.project")).toBeDefined();
    });

    it("marks a linked schema's diff stale when the linked project changes, "
        + "and keeps a diff replaced meanwhile", async () => {
        const LINKED = "/work/hr.msm.project";
        const reference: DiffComparison = { ...SERVER, schema: "hr",
            reference: "hr" };
        bases.set(`${PROJECT}|hr`, { watch: LINKED, hash: "l1" });
        diffs.set(PROJECT, "HR", { comparison: reference,
            diff: diagramDiffOf(reference, REPORT) });
        await flush();
        bases.set(`${PROJECT}|hr`, { watch: LINKED, hash: "l2" });
        await diffs.projectChanged("/work/other");
        expect(diffs.get(PROJECT, "hr")?.diff.stale).toBeUndefined();
        await diffs.projectChanged(LINKED);
        expect(diffs.get(PROJECT, "hr")?.diff.stale).toBe(true);
        expect(diffs.get(PROJECT)?.diff.stale).toBeUndefined();

        // The linked project moved, with no diffs of its own: the diff
        // watches it where it is now.
        const MOVED = "/work/hr2.msm.project";
        bases.set(`${PROJECT}|hr2`, { watch: LINKED, hash: "m1" });
        diffs.set(PROJECT, "hr2", { comparison: reference,
            diff: diagramDiffOf(reference, REPORT) });
        await flush();
        diffs.moved(LINKED, MOVED);
        bases.set(`${PROJECT}|hr2`, { watch: MOVED, hash: "m2" });
        await diffs.projectChanged(MOVED);
        expect(diffs.get(PROJECT, "hr2")?.diff.stale).toBe(true);

        // The project links the schema elsewhere: its own change says so.
        bases.set(`${PROJECT}|crm`, { watch: LINKED, hash: "c1" });
        diffs.set(PROJECT, "crm", { comparison: reference,
            diff: diagramDiffOf(reference, REPORT) });
        await flush();
        bases.set(`${PROJECT}|crm`, { watch: "/work/crm.msm.project",
            hash: "c1" });
        await diffs.projectChanged(PROJECT);
        expect(diffs.get(PROJECT, "crm")?.diff.stale).toBe(true);

        // Compared again while a check runs: the new diff is not stale.
        bases.set(`${PROJECT}|`, { watch: PROJECT, hash: "h3" });
        const checking = diffs.projectChanged(PROJECT);
        diffs.set(PROJECT, undefined, { comparison: SERVER,
            diff: diagramDiffOf(SERVER, REPORT) });
        await checking;
        expect(diffs.get(PROJECT)?.diff.stale).toBeUndefined();
    });

    it("takes the hash msm compared over the snapshot the extension read, "
        + "and watches the own schema at once", async () => {
        // msm compared h5; the tree's snapshot read later still says h4.
        bases.set(`${PROJECT}|`, { watch: PROJECT, hash: "h4" });
        diffs.set(PROJECT, undefined, { comparison: SERVER,
            diff: diagramDiffOf(SERVER, { ...REPORT, source_hash: "h5" }) });
        // A change before the read settles is not lost.
        bases.set(`${PROJECT}|`, { watch: PROJECT, hash: "h6" });
        await diffs.projectChanged(PROJECT);
        expect(diffs.get(PROJECT)?.diff.stale).toBe(true);

        // Not made stale by a cache older than the compare.
        bases.set(`${PROJECT}|`, { watch: PROJECT, hash: "h4" });
        diffs.set(PROJECT, undefined, { comparison: SERVER,
            diff: diagramDiffOf(SERVER, { ...REPORT, source_hash: "h5" }) });
        await flush();
        bases.set(`${PROJECT}|`, { watch: PROJECT, hash: "h5" });
        await diffs.projectChanged(PROJECT);
        expect(diffs.get(PROJECT)?.diff.stale).toBeUndefined();
    });

    it("keeps the snapshot's hash for a referenced schema, whatever msm "
        + "compared", async () => {
        // msm hashes the linked project's development; the check reads its
        // snapshot's hash, which a change elsewhere leaves as it is.
        const LINKED = "/work/hr.msm.project";
        const reference: DiffComparison = { ...SERVER, schema: "hr",
            reference: "hr" };
        bases.set(`${PROJECT}|hr`, { watch: LINKED, hash: "s1" });
        diffs.set(PROJECT, "hr", { comparison: reference,
            diff: diagramDiffOf(reference, { ...REPORT,
                source_hash: "d1" }) });
        await flush();
        await diffs.projectChanged(LINKED);
        expect(diffs.get(PROJECT, "hr")?.diff.stale).toBeUndefined();
    });

    it("takes a null hash from msm for none", async () => {
        bases.set(`${PROJECT}|`, { watch: PROJECT });
        diffs.set(PROJECT, undefined, { comparison: SERVER,
            diff: diagramDiffOf(SERVER, { ...REPORT,
                source_hash: null as unknown as string }) });
        await flush();
        await diffs.projectChanged(PROJECT);
        expect(diffs.get(PROJECT)?.diff.stale).toBeUndefined();
    });
});
