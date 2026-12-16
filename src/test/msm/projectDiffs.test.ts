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
import { diffRowOf, diffUriOf, ProjectDiffs } from "../../msm/projectDiffs.js";
import { resetVscodeMock, Uri } from "../mocks/vscode.js";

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

    const decoration = (place: Parameters<typeof diffUriOf>[0]) => {
        return diffs.provideFileDecoration(diffUriOf(place) as never);
    };

    beforeEach(() => {
        resetVscodeMock();
        diffs = new ProjectDiffs();
        changed = [];
        diffs.onDidChange((projectPath) => { changed.push(projectPath); });
        diffs.set(PROJECT, undefined, { comparison: SERVER,
            diff: diagramDiffOf(SERVER, REPORT) });
    });

    it("keeps a row's place in its uri, whatever its names hold", () => {
        for (const place of [{ projectPath: PROJECT },
            { projectPath: PROJECT, reference: "Sakila/x" },
            { projectPath: PROJECT, reference: "r:1", objectType: "table",
                name: "a/b%c" }]) {
            expect(diffRowOf(diffUriOf(place) as never)).toEqual(place);
        }
        expect(diffRowOf(Uri.file("/a") as never)).toBeUndefined();
    });

    it("marks objects with git's letters, as the diagram marks them", () => {
        const orders = decoration({ projectPath: PROJECT,
            objectType: "table", name: "orders" });
        expect(orders?.badge).toBe("D");
        expect(orders?.tooltip).toBe("missing on server");
        expect(orders?.color).toEqual({
            id: "gitDecoration.deletedResourceForeground" });
        // Names compared as the server does.
        expect(decoration({ projectPath: PROJECT, objectType: "table",
            name: "customers" })?.badge).toBe("M");
        expect(decoration({ projectPath: PROJECT, objectType: "view",
            name: "v_orders" })?.badge).toBe("?");
        expect(decoration({ projectPath: PROJECT, objectType: "table",
            name: "products" })).toBeUndefined();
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
            expect(decoration({ projectPath: PROJECT, reference: "sakila",
                objectType: "table", name: "orders" })).toBeUndefined();

            diffs.clear(PROJECT, "SAKILA");
            expect(diffs.get(PROJECT, "sakila")).toBeUndefined();
            expect(diffs.get(PROJECT)).toBeDefined();
            expect(changed).toEqual([PROJECT, PROJECT, PROJECT]);
        });

    it("says a diff is older than the schema once the project changes, "
        + "and moves it with the project", () => {
        diffs.changed(PROJECT);
        diffs.changed(PROJECT);
        expect(decoration({ projectPath: PROJECT })?.tooltip).toBe(
            "3 objects differ from Staging (made before the last change: "
            + "compare again to update it)");
        expect(changed).toEqual([PROJECT, PROJECT]);

        diffs.moved(PROJECT, "/work/new.msm.project");
        expect(diffs.get(PROJECT)).toBeUndefined();
        expect(diffs.get("/work/new.msm.project")).toBeDefined();
        diffs.changed("/work/other");
        expect(changed).toHaveLength(4);
    });
});
