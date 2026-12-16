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

import { msmToolArgs } from "../../mcp/msmApi.js";
import { pickComparison } from "../../modeler/diffPicker.js";
import {
    differingCount,
    type IDiffReport,
} from "../../modeler/modelFormat.js";
import {
    compareOptions,
    comparisonOf,
    diagramDiffOf,
    diffPlaceOf,
    editedObjects,
    mergeDiffReports,
    type DiffPlace,
} from "../../modeler/schemaDiff.js";
import {
    inputBoxAnswers,
    quickPickAnswers,
    quickPickCalls,
    resetVscodeMock,
} from "../mocks/vscode.js";

const LIVE: DiffPlace = { kind: "connection",
    connection: "dba@localhost:3310", schema: "shop" };
const PROJECT: DiffPlace = { kind: "project",
    projectPath: "/p/shop.msm.project", schema: "shop" };

const report = (over: Partial<IDiffReport> = {}): IDiffReport => {
    return { schema: "shop", equal: true, diff: {}, uncertain: [], ...over };
};

describe("schema diff", () => {
    beforeEach(() => {
        resetVscodeMock();
    });

    it("compares a live schema's diagram with its deployment", () => {
        expect(diffPlaceOf({ kind: "connection", connection: "c",
            schema: "shop", diagram: "Main" }, "shop"))
            .toEqual({ kind: "connection", connection: "c", schema: "shop" });
        const options = compareOptions(LIVE, { kind: "deployment" }, "id-1");
        expect(options).toEqual({ expected: "deployed", actual: "live",
            connectionId: "id-1", schema: "shop" });
        expect(msmToolArgs.compareSchema(options)).toEqual({
            expected: "deployed", actual: "live", connection_id: "id-1",
            schema: "shop" });
    });

    it("compares a project's diagram with a release, without a server",
        () => {
            const options = compareOptions(PROJECT,
                { kind: "release", version: "previous" });
            expect(msmToolArgs.compareSchema(options)).toEqual({
                expected: "previous", actual: "development",
                schema_project_path: "/p/shop.msm.project" });
        });

    it("compares a project's development with a server's schema, some "
        + "objects only", () => {
        const options = compareOptions(PROJECT, { kind: "server",
            connection: "c", caption: "Staging", schema: "shop_test" }, "id-2",
        { tables: ["orders"] });
        expect(msmToolArgs.compareSchema(options)).toEqual({
            expected: "development", actual: "live", connection_id: "id-2",
            schema: "shop_test", schema_project_path: "/p/shop.msm.project",
            objects: { tables: ["orders"] } });
    });

    it("compares a schema the project references with a server's", () => {
        const options = compareOptions(PROJECT, { kind: "server",
            connection: "c", caption: "Staging", schema: "sakila",
            reference: "sakila" }, "id-3");
        expect(msmToolArgs.compareSchema(options)).toEqual({
            expected: "development", actual: "live", connection_id: "id-3",
            schema: "sakila", schema_project_path: "/p/shop.msm.project",
            reference: "sakila" });
    });

    it("names the sides as the diagram shows them", () => {
        expect(diagramDiffOf({ kind: "deployment" },
            report({ version: "1.2.0" }), "Production")).toMatchObject({
            diagramSide: "expected",
            expectedLabel: "the deployment of 1.2.0",
            actualLabel: "the server",
            against: "Production",
        });
        // "previous" comes back as the release it was.
        expect(diagramDiffOf({ kind: "release", version: "previous" },
            report({ expected: "1.1.0", actual: "development" })))
            .toMatchObject({ diagramSide: "actual",
                expectedLabel: "release 1.1.0", actualLabel: "development",
                against: "release 1.1.0" });
    });

    it("tells the objects an edit touched, a rename under both names", () => {
        expect(editedObjects([
            { op: "add_column", table: "orders", column: { name: "x" } },
            { op: "rename_table", table: "items", new_name: "lines" },
            { op: "add_routine", routine: { name: "p", kind: "procedure" } },
            { op: "drop_routine", routine: "f", kind: "function" },
            { op: "add_view", view: { name: "v" } },
            { op: "rename_trigger", trigger: "t1", new_name: "t2" },
            { op: "move_figures" },
        ])).toEqual({
            tables: ["orders", "items", "lines"],
            views: ["v"],
            procedures: ["p"],
            functions: ["f"],
            triggers: ["t1", "t2"],
        });
        // An edit naming nothing: the whole schema again.
        expect(editedObjects([{ op: "split_table", parts: [] }]))
            .toBeUndefined();
    });

    it("puts what a comparison of some objects found into the whole "
        + "report", () => {
        const full = report({
            equal: false,
            diff: {
                tables: {
                    added: ["audit"],
                    changed: [{ name: "orders", columns: { added: ["x"] } },
                        { name: "items", columns: { dropped: ["y"] } }],
                },
                triggers: { dropped: ["orders_bi"] },
            },
            uncertain: [{ kind: "table", name: "orders", part: "columns",
                item: "total", member: "generated" }],
        });
        const partial = report({ partial: true, equal: false, diff: {
            tables: { changed: [{ name: "Orders",
                columns: { changed: [{ name: "id", member: "type",
                    expected: "INT", actual: "BIGINT" }] } }] },
        } });
        const merged = mergeDiffReports(full, partial,
            { tables: ["orders"], triggers: ["orders_bi"] });

        expect(merged.partial).toBe(false);
        expect(merged.equal).toBe(false);
        expect(merged.diff.tables?.added).toEqual(["audit"]);
        expect(merged.diff.tables?.changed?.map((change) => {
            return change.name;
        })).toEqual(["items", "Orders"]);
        expect(merged.diff.triggers).toBeUndefined();
        expect(merged.uncertain).toEqual([]);
        expect(differingCount(merged)).toBe(3);

        // All put right: no diff left.
        const fixed = mergeDiffReports(report({ equal: false, diff: {
            views: { changed: [{ name: "v", changes: [] }] } } }),
        report({ partial: true }), { views: ["v"] });
        expect(fixed.equal).toBe(true);
        expect(fixed.diff.equal).toBe(true);
    });

    it("keeps the hash the comparison of some objects compared", () => {
        const merged = mergeDiffReports(report({ source_hash: "h1" }),
            report({ partial: true, source_hash: "h2" }), { tables: ["t"] });
        expect(merged.source_hash).toBe("h2");

        // From an msm that does not say it: the whole report's.
        expect(mergeDiffReports(report({ source_hash: "h1" }),
            report({ partial: true }), { tables: ["t"] }).source_hash)
            .toBe("h1");
    });

    it("reads back only a comparison it kept", () => {
        expect(comparisonOf({ kind: "release", version: "1.0.0" }))
            .toEqual({ kind: "release", version: "1.0.0" });
        expect(comparisonOf({ kind: "server", connection: "c" }))
            .toBeUndefined();
        expect(comparisonOf("deployment")).toBeUndefined();
    });

    it("asks nothing for a live schema: its deployment is all there is",
        async () => {
            expect(await pickComparison(LIVE,
                { releases: [], connections: [] }))
                .toEqual({ kind: "deployment" });
            expect(quickPickCalls).toEqual([]);
        });

    it("offers a project's previous release first, and a server's schema",
        async () => {
            quickPickAnswers.push("$(history) Previous Release");
            expect(await pickComparison(PROJECT, {
                releases: ["1.0.0", "1.1.0"],
                connections: [{ uri: "c", caption: "Staging" }],
            })).toEqual({ kind: "release", version: "previous" });
            expect(quickPickCalls[0]?.map((item) => {
                return item.label;
            })).toEqual(["$(history) Previous Release",
                "$(tag) Another Release...", "$(server) A Server..."]);

            quickPickAnswers.push("$(server) A Server...", "Staging");
            inputBoxAnswers.push("shop_test");
            expect(await pickComparison(PROJECT, {
                releases: [],
                connections: [{ uri: "c", caption: "Staging" }],
            })).toEqual({ kind: "server", connection: "c",
                caption: "Staging", schema: "shop_test" });
        });

    it("names the newest release the previous one, whatever msm's order",
        async () => {
            quickPickAnswers.push("$(tag) Another Release...", "1.9.0");
            expect(await pickComparison(PROJECT, {
                releases: ["1.10.0", "1.9.0", "1.2.0"], connections: [],
            })).toEqual({ kind: "release", version: "1.9.0" });
            expect(quickPickCalls[0]?.[0]?.label)
                .toBe("$(history) Previous Release");
            expect((quickPickCalls[0]?.[0] as { description?: string })
                .description).toBe("release 1.10.0 against development");
            expect(quickPickCalls[1]?.map((item) => { return item.label; }))
                .toEqual(["1.10.0", "1.9.0", "1.2.0"]);
        });
});
