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

import { cleanup, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
    IDiagramDiff,
    IDiffReport,
    IModelDiagram,
    IModelFigure,
    IOutlineTable,
} from "../../../src/modeler/modelFormat.js";
import { DiffBar } from "../../src/modeler/DiffBar.js";
import {
    diffSummary,
    figureDiff,
    foreignKeyMark,
    withDiff,
} from "../../src/modeler/diffMarks.js";
import {
    layoutCard,
    routineCardContent,
    tableCardContent,
    viewCardContent,
    type ICardItem,
} from "../../src/modeler/tableCard.js";

/** The fixture table every painting case is shown on. */
const table: IOutlineTable = {
    name: "orders",
    columns: [
        { name: "id", type: "INT", nullable: false },
        { name: "total", type: "DECIMAL(10,2)", nullable: false },
        { name: "note", type: "TEXT", nullable: true },
        { name: "legacy", type: "INT", nullable: true },
    ],
    indexes: [{ name: null, kind: "primary", columns: ["id"] },
        { name: "idx_total", kind: "index", columns: ["total"] }],
    foreign_keys: [{ name: "fk_customer", columns: ["id"],
        references: { schema: null, table: "customer", columns: ["id"] } }],
};

const figure: IModelFigure = {
    id: "f1", type: "TableFigure", name: "orders", left: 0, top: 0,
    width: 200, table: "orders", columnsExpanded: true,
    indicesExpanded: true, foreignKeysExpanded: true,
};

/** A diff on a server: the diagram draws the expected side. */
const onServer = (report: Partial<IDiffReport>): IDiagramDiff => {
    return {
        report: { schema: "shop", equal: false, diff: {}, uncertain: [],
            ...report },
        diagramSide: "expected",
        expectedLabel: "the deployment",
        actualLabel: "the server",
        against: "Production",
    };
};

const SERVER = onServer({
    diff: { tables: { changed: [{
        name: "orders",
        columns: {
            changed: [{ name: "total", member: "type",
                expected: "DECIMAL(10,2)", actual: "DECIMAL(12,2)" }],
            dropped: ["legacy"],
            added: ["discount"],
            reordered: true,
        },
        indexes: { added: ["idx_note"] },
        foreign_keys: { dropped: ["fk_customer"] },
    }] } },
    uncertain: [{ kind: "table", name: "orders", part: "columns",
        item: "note", member: "default", expected: "''", actual: "_utf8mb4''",
        reason: "no-key" }],
});

/**
 * @param diff The diff.
 *
 * @returns The fixture table's card, marked, laid out.
 */
const marked = (diff: IDiagramDiff, of = table): ICardItem[] => {
    return layoutCard(withDiff(tableCardContent(of, figure), "table",
        "orders", diff)!, figure).items;
};

const row = (items: ICardItem[], text: string): ICardItem | undefined => {
    return items.find((item) => { return item.text === text; });
};

describe("diff marks", () => {
    it("marks a changed column in the warning colour, both texts in its "
        + "tooltip", () => {
        const total = row(marked(SERVER), "total");
        expect(total?.diff).toBe("changed");
        expect(total?.tip).toBe("type: the deployment DECIMAL(10,2) · "
            + "the server DECIMAL(12,2)");
    });

    it("strikes a column the server lacks through", () => {
        expect(row(marked(SERVER), "legacy")).toMatchObject({
            diff: "dropped", tip: "Missing on the server" });
    });

    it("appends what only the server has as a ghost row of its section",
        () => {
            const items = marked(SERVER);
            const discount = row(items, "discount");
            expect(discount).toMatchObject({ kind: "column", diff: "added",
                ghost: true, tip: "Only on the server" });
            // Under the columns, before the indexes' heading.
            const order = items.map((item) => { return item.text; });
            expect(order.indexOf("discount")).toBe(order.indexOf("legacy") + 1);
            expect(row(items, "idx_note")).toMatchObject({ kind: "index",
                ghost: true });
        });

    it("notes reordered columns under the heading", () => {
        expect(row(marked(SERVER), "Columns")?.detail).toBe("reordered");
    });

    it("marks an uncertain text apart, with its reason", () => {
        const note = row(marked(SERVER), "note");
        expect(note?.diff).toBe("uncertain");
        expect(note?.tip).toContain("(no-key)");
        expect(note?.tip).toContain("the deployment: ''");
        expect(note?.tip).toContain("the server: _utf8mb4''");
    });

    it("badges a table the server lacks, its border in the error colour",
        () => {
            const content = withDiff(tableCardContent(table, figure),
                "table", "orders",
                onServer({ diff: { tables: { dropped: ["orders"] } } }))!;
            expect(content.diff).toEqual({ mark: "dropped",
                tip: "Missing on the server", badge: "missing on server" });
            expect(layoutCard(content, figure).diff?.mark).toBe("dropped");
        });

    it("marks what is new since a release where the diagram is development",
        () => {
            const diff: IDiagramDiff = {
                report: { schema: "shop", equal: false, uncertain: [],
                    diff: { tables: { changed: [{ name: "orders",
                        columns: { added: ["note"], dropped: ["old"] } }] } } },
                diagramSide: "actual",
                expectedLabel: "release 1.0.0",
                actualLabel: "development",
                against: "release 1.0.0",
            };
            const items = marked(diff);
            expect(row(items, "note")).toMatchObject({ diff: "added",
                tip: "Not in release 1.0.0" });
            expect(row(items, "old")).toMatchObject({ diff: "dropped",
                ghost: true, tip: "Only in release 1.0.0" });
        });

    it("marks a referenced schema's figure by that schema's diff, and none "
        + "where it was not compared", () => {
        const referenced: IModelFigure = { ...figure, id: "f2",
            name: "Sakila.orders", schema: "Sakila" };
        const sakila = onServer({ schema: "sakila" });
        expect(figureDiff(figure, "shop", SERVER, { sakila })).toBe(SERVER);
        expect(figureDiff(referenced, "shop", SERVER, { sakila }))
            .toBe(sakila);
        expect(figureDiff(referenced, "shop", SERVER)).toBeUndefined();
        // The project's own schema named on a figure is the project's.
        expect(figureDiff({ ...figure, schema: "SHOP" }, "shop", undefined,
            { shop: sakila })).toBeUndefined();
    });

    it("leaves the figure and the content as they are", () => {
        const before = JSON.stringify(figure);
        const content = tableCardContent(table, figure);
        const plain = JSON.stringify(content);
        withDiff(content, "table", "orders", SERVER);
        expect(JSON.stringify(figure)).toBe(before);
        expect(JSON.stringify(content)).toBe(plain);
        // Nothing of another table differs: drawn as it is.
        expect(withDiff(content, "table", "customer", SERVER))
            .toBeUndefined();
    });

    it("marks a view's card and a routine group's rows", () => {
        const view: IModelFigure = { id: "v", type: "ViewFigure",
            name: "totals", left: 0, top: 0 };
        const diff = onServer({ diff: {
            views: { changed: [{ name: "totals", changes: [
                { member: "algorithm", expected: "MERGE",
                    actual: "TEMPTABLE" }] }] },
            procedures: { dropped: ["refill"] },
        } });
        expect(withDiff(viewCardContent({ name: "totals" }, view), "view",
            "totals", diff)?.diff).toMatchObject({ mark: "changed",
            badge: "differs" });

        const group: IModelFigure = { id: "g", type: "RoutineGroupFigure",
            name: "Routines", left: 0, top: 0, routines: ["refill"] };
        const content = withDiff(routineCardContent([{ name: "refill",
            kind: "procedure", parameters: [] }], group), "routines",
        "Routines", diff);
        expect(content?.sections[0]?.lines[0]).toMatchObject({
            text: "refill()", diff: "dropped" });
    });

    it("marks a foreign key line the server lacks", () => {
        expect(foreignKeyMark(SERVER, "orders", "fk_customer")).toEqual({
            mark: "dropped",
            tip: "Foreign key fk_customer: missing on the server" });
        expect(foreignKeyMark(SERVER, "orders", "fk_other")).toBeUndefined();
        expect(foreignKeyMark(undefined, "orders", "fk_customer"))
            .toBeUndefined();
    });

    it("lists in the bar what the diagram does not show", () => {
        const diagram: IModelDiagram = { name: "Main", width: 1, height: 1,
            layers: [], connections: [], figures: [figure] };
        const diff = onServer({ diff: {
            tables: { added: ["audit"], changed: [
                { name: "orders", foreign_keys: { added: ["fk_new"] } },
                { name: "items", columns: { added: ["x"] } }] },
            events: { dropped: ["nightly"] },
        }, uncertain: [{ kind: "view", name: "v", member: "definition" }] });

        const summary = diffSummary(diff, diagram);
        expect(summary.differing).toBe(4);
        expect(summary.uncertain).toBe(1);
        expect(summary.elsewhere).toEqual([
            { kind: "table", name: "audit", state: "only on the server" },
            { kind: "table", name: "items", state: "differs" },
            { kind: "event", name: "nightly",
                state: "missing on the server" },
            { kind: "foreign key", name: "orders.fk_new",
                state: "only on the server" },
        ]);
    });
});

describe("DiffBar", () => {
    afterEach(() => {
        cleanup();
    });

    it("says how many objects differ, and offers Refresh and Hide", () => {
        const onRefresh = vi.fn();
        const onHide = vi.fn();
        render(<DiffBar diff={SERVER}
            diagram={{ name: "Main", width: 1, height: 1, layers: [],
                connections: [], figures: [figure] }}
            onRefresh={onRefresh} onCompareWith={vi.fn()} onHide={onHide} />);

        expect(screen.getByRole("status").textContent)
            .toBe("1 object differs on Production.");
        expect(screen.getByText("1 text uncertain")).toBeTruthy();
        screen.getByText("Refresh").click();
        screen.getByText("Hide").click();
        expect(onRefresh).toHaveBeenCalledOnce();
        expect(onHide).toHaveBeenCalledOnce();
        expect(screen.getByLabelText("Legend").textContent)
            .toContain("Missing on the server");
    });

    it("offers Compare With only where there is a choice", () => {
        const onCompareWith = vi.fn();
        const { unmount } = render(<DiffBar diff={SERVER}
            onRefresh={vi.fn()} onHide={vi.fn()} />);
        // A live schema's diagram: its deployment is all there is.
        expect(screen.queryByText("Compare With...")).toBeNull();
        unmount();

        render(<DiffBar diff={SERVER} onRefresh={vi.fn()}
            onCompareWith={onCompareWith} onHide={vi.fn()} />);
        screen.getByText("Compare With...").click();
        expect(onCompareWith).toHaveBeenCalledOnce();
    });

    it("shows a comparison under way, and a stale report", () => {
        render(<DiffBar busy="Comparing with Production…"
            diff={{ ...SERVER, stale: true }}
            onRefresh={vi.fn()} onCompareWith={vi.fn()} onHide={vi.fn()} />);
        expect(screen.getByRole("status").textContent)
            .toBe("Comparing with Production…");
        expect(screen.getByText("Refresh").hasAttribute("disabled"))
            .toBe(true);
    });
});
