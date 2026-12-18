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

import { describe, expect, it } from "vitest";

import type { IMsmExtension } from "../../mcp/msmApi.js";
import {
    diagramOf,
    initialObject,
    initialOptions,
    initialSelection,
    namesOf,
    offeredFor,
    optionsOf,
    removalLine,
    removedBy,
    selectedObjectsOf,
    selectionOf,
    ticked,
} from "../../msm/extensionWizard.js";

/** The bundled audit log, as msm.list_extensions describes it. */
const AUDIT: IMsmExtension = {
    extension: "msmCoreExt.generateAuditLogTriggers",
    caption: "Audit log triggers",
    description: "Writes triggers that log every change.",
    icon: "history",
    targets: ["project", "schema", "table"],
    objects: { kinds: ["tables"], default: "all" },
    object: null,
    diagram: null,
    parameters: [
        { name: "row_id_type", type: "string", required: false,
            default: "UUID", caption: "Row id type",
            choices: ["UUID", "BIGINT", "VARCHAR(255)"] },
        { name: "file_name", type: "string", required: false,
            default: "150-50_audit_log_triggers.sql" },
    ],
    last_run: null,
    stale: false,
};

const NAMES = namesOf({ tables: [
    { name: "orders", columns: [] }, { name: "customer", columns: [] },
    { name: "staff", columns: [] }] } as never);

describe("MSM Extension wizard", () => {
    it("offers an extension only where its targets name the item's kind", () => {
        const view = { ...AUDIT, extension: "v", targets: ["view"] };

        expect(offeredFor([AUDIT, view], "table")).toEqual([AUDIT]);
        expect(offeredFor([AUDIT, view], "view")).toEqual([view]);
        expect(offeredFor([AUDIT, view], "procedure")).toEqual([]);
    });

    it("ticks every table at first where the default is all, the clicked "
        + "one among them", () => {
        expect(initialSelection(AUDIT, NAMES, { kind: "schema" }))
            .toEqual({ selection: { tables: ["orders", "customer", "staff"] },
                covered: {}, missing: {} });
        expect(initialSelection({ ...AUDIT, objects: { kinds: ["tables"],
            default: "none" } }, NAMES, { kind: "table", name: "staff" })
            .selection).toEqual({ tables: ["staff"] });
    });

    it("ticks exactly what the last run covered, adds the clicked table, and "
        + "says what the schema no longer has", () => {
        const ran = { ...AUDIT, last_run: { objects: { tables: ["ORDERS",
            "dropped"] }, object: null, diagram: null, options: {} } };

        const start = initialSelection(ran, NAMES,
            { kind: "table", name: "staff" });

        // The schema's spelling; a dropped table is left out of the run.
        expect(start).toEqual({
            selection: { tables: ["orders", "staff"] },
            covered: { tables: ["orders"] },
            missing: { tables: ["dropped"] },
        });
        // A last run on msm's default (null): the extension's default.
        expect(initialSelection({ ...ran, last_run: { objects: null,
            object: null, diagram: null, options: {} } }, NAMES, { kind: "project" })
            .selection.tables).toHaveLength(3);
    });

    it("says what unticking a covered table takes away, and always sends "
        + "the whole selection", () => {
        const covered = { tables: ["orders", "customer", "staff"] };
        let selection = ticked(covered, "tables", "customer", false);
        selection = ticked(selection, "tables", "staff", false);

        expect(removedBy(covered, selection))
            .toEqual({ tables: ["customer", "staff"] });
        expect(removalLine(removedBy(covered, selection))).toBe(
            "2 tables (customer, staff) will lose what the last run "
            + "generated for them.");
        expect(removalLine({ tables: ["staff"] })).toBe(
            "1 table (staff) will lose what the last run generated for it.");
        expect(removalLine({})).toBeUndefined();
        // Ticked again, it goes last: the run's order is the selection's.
        expect(ticked(selection, "tables", "staff", true))
            .toEqual({ tables: ["orders", "staff"] });

        expect(selectionOf(AUDIT, selection, undefined))
            .toEqual({ objects: { tables: ["orders"] } });
        expect(selectionOf(AUDIT, { tables: [] }, undefined))
            .toEqual({ objects: { tables: [] } });
    });

    it("starts on a diagram from the last run plus its selected figures' "
        + "objects, and sends the diagram to one that takes it", () => {
        // The project's own tables; a referenced schema's are not.
        const objects = selectedObjectsOf([
            { type: "table", name: "STAFF" }, { type: "view", name: "v" },
            { type: "table", name: "staff", schema: "hr" },
            { type: "table", name: "STAFF" }]);
        expect(objects).toEqual({ tables: ["STAFF"], views: ["v"] });

        const ran = { ...AUDIT, targets: ["diagram"], diagram: {},
            last_run: { objects: { tables: ["orders"] }, object: null,
                diagram: { name: "Main" }, options: {} } };
        const item = { kind: "diagram", name: "Main", figures: ["f1", "f2"],
            objects };
        expect(initialSelection(ran, NAMES, item).selection)
            .toEqual({ tables: ["orders", "staff"] });

        const diagram = diagramOf(item);
        expect(diagram).toEqual({ name: "Main", figures: ["f1", "f2"] });
        expect(diagramOf({ kind: "table", name: "orders" })).toBeUndefined();
        expect(selectionOf(ran, { tables: ["orders"] }, undefined, diagram))
            .toEqual({ objects: { tables: ["orders"] }, diagram });
        // A diagram's own: the diagram only.
        expect(selectionOf({ ...ran, objects: null }, {}, undefined, diagram))
            .toEqual({ diagram });
        // One that takes no diagram is not given it.
        expect(selectionOf(AUDIT, { tables: [] }, undefined, diagram))
            .toEqual({ objects: { tables: [] } });
    });

    it("fills the fields from the last run, else the defaults, and leaves "
        + "an optional one left empty out", () => {
        expect(initialOptions(AUDIT)).toEqual({ row_id_type: "UUID",
            file_name: "150-50_audit_log_triggers.sql" });
        expect(initialOptions({ ...AUDIT, last_run: { objects: null,
            object: null, diagram: null, options: { row_id_type: "BIGINT" } } })
            .row_id_type)
            .toBe("BIGINT");

        expect(optionsOf(AUDIT, { row_id_type: "BIGINT", file_name: "" }))
            .toEqual({ options: { row_id_type: "BIGINT" } });

        // A folder is sent trimmed, where the picker started; text as typed.
        const folder: IMsmExtension = { ...AUDIT, parameters: [
            { name: "directory", type: "string", required: false,
                input: "directory" },
            { name: "prefix", type: "string", required: false }] };
        expect(optionsOf(folder, { directory: " docs ", prefix: " a " }))
            .toEqual({ options: { directory: "docs", prefix: " a " } });
    });

    it("refuses a required value left empty and values of the wrong type", () => {
        const typed: IMsmExtension = { ...AUDIT, parameters: [
            { name: "count", type: "integer", required: true },
            { name: "ratio", type: "number", required: false },
            { name: "flag", type: "boolean", required: false },
            { name: "map", type: "object", required: false },
            { name: "list", type: "array", required: false },
        ] };

        expect(optionsOf(typed, {})).toEqual({ problem: { field: "count",
            message: "count needs a value." } });
        expect(optionsOf(typed, { count: "1.5" })).toEqual({ problem: {
            field: "count", message: "count takes a whole number." } });
        expect(optionsOf(typed, { count: "2", map: "[1]" })).toEqual({
            problem: { field: "map", message: "map takes a JSON object." } });
        expect(optionsOf(typed, { count: "2", list: "{" })).toEqual({
            problem: { field: "list", message: "list is not valid JSON." } });
        expect(optionsOf(typed, { count: "2", ratio: "0.5", flag: "true",
            map: "{\"a\":1}", list: "[1,2]" })).toEqual({ options: {
            count: 2, ratio: 0.5, flag: true, map: { a: 1 }, list: [1, 2] } });
        // A choice keeps its type.
        expect(optionsOf({ ...AUDIT, parameters: [{ name: "n",
            type: "integer", required: true, choices: [1, 2] }] }, { n: "2" }))
            .toEqual({ options: { n: 2 } });
    });

    it("runs an extension with object on the item, a trigger with its table", () => {
        const one: IMsmExtension = { ...AUDIT, targets: ["trigger", "view"],
            objects: null, object: { kinds: ["trigger", "view"] } };

        expect(initialObject(one, { kind: "trigger", name: "t_ins",
            table: "orders" })).toEqual({ kind: "trigger", name: "t_ins",
            table: "orders" });
        expect(initialObject(one, { kind: "view", name: "v" }))
            .toEqual({ kind: "view", name: "v" });
        expect(initialObject(one, { kind: "schema" })).toBeUndefined();
        expect(selectionOf(one, {}, undefined)).toEqual(
            { problem: { message: "Pick the object to run it on." } });
        expect(selectionOf(one, {}, { kind: "view", name: "v" }))
            .toEqual({ object: { kind: "view", name: "v" } });
    });

    it("names the snapshot's objects by kind, procedures apart from functions", () => {
        expect(namesOf({ tables: [], routines: [{ name: "p" },
            { name: "f", kind: "function" }], triggers: [{ name: "t" }] } as
            never)).toEqual({ tables: [], views: [], procedures: ["p"],
            functions: ["f"], triggers: ["t"], events: [], sequences: [] });
        expect(namesOf(undefined).tables).toEqual([]);
    });
});
