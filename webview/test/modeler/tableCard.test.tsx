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

import type {
    IModelFigure,
    IOutlineSequence,
    IOutlineTable,
    ISchemaModel,
    SectionOptions,
} from "../../../src/modeler/modelFormat.js";
import {
    catalogFromModel,
    foreignKeyOf,
    primaryKeyColumns,
} from "../../src/modeler/catalog.js";
import {
    CARD,
    cardItemAt,
    cardWidth,
    contrastingText,
    editRect,
    estimateText,
    eventCardContent,
    extensionMemberOf,
    extensionObjectOf,
    extensionObjectOfCommand,
    layoutCard,
    layoutTableCard,
    MAX_AUTO_WIDTH,
    MIN_AUTO_WIDTH,
    referencedCardContent,
    restObjectCardContent,
    routineCardContent,
    runExtensionCommand,
    sequenceCardContent,
    tableCardContent,
    TITLE_RESERVE,
    viewCardContent,
    withSectionOptions,
    type ICardLayout,
} from "../../src/modeler/tableCard.js";

/** A table as msm's snapshot has it: the outline's shape. */
const table: IOutlineTable = {
    name: "actor",
    columns: [
        { name: "actor_id", type: "INT", nullable: false },
        { name: "first_name", type: "VARCHAR(45)", nullable: false },
        { name: "note", type: "TEXT", nullable: true },
        { name: "film_id", type: "INT", nullable: false },
    ],
    foreign_keys: [{
        name: "fk_actor_film", columns: ["film_id"],
        references: { schema: null, table: "film", columns: ["film_id"] },
        many: true, mandatory: true, referenced_mandatory: true,
    }],
    indexes: [
        { name: null, kind: "primary", columns: ["actor_id"] },
        { name: null, kind: "unique", columns: ["first_name", "note"] },
        { name: "idx_film", kind: "index", columns: ["film_id"] },
    ],
};

const figure: IModelFigure = {
    id: "f1", type: "TableFigure", name: "actor", left: 10, top: 20,
    width: 180, height: 100, color: "#98BFDA", table: "actor",
    expanded: true, columnsExpanded: true,
};

describe("layoutTableCard", () => {
    it("puts the title in the header and a row per column", () => {
        const layout = layoutTableCard(table, figure, true);

        expect(layout.width).toBe(180);
        expect(layout.items[0]).toMatchObject({
            kind: "title", text: "actor", editable: true, icon: "table",
            rect: { left: 0, top: 0, width: 180, height: CARD.headerHeight },
        });
        const columns = layout.items.filter((item) => {
            return item.kind === "column";
        });
        expect(columns.map((item) => { return item.text; }))
            .toEqual(["actor_id", "first_name", "note", "film_id"]);
        expect(columns.map((item) => { return item.icon; }))
            .toEqual(["primaryKey", "notNull", "nullable", "notNull"]);
        expect(columns.every((item) => { return item.editable; })).toBe(true);
        expect(columns[0].detail).toBe("INT");
        // The height follows the content: the indexes and foreign keys
        // closed, their headings alone.
        expect(layout.height).toBe(CARD.headerHeight + CARD.padding
            + CARD.headingHeight + 4 * CARD.rowHeight
            + 2 * (CARD.sectionGap + CARD.headingHeight) + CARD.padding);
        expect(layout.items.filter((item) => {
            return item.kind === "heading";
        }).map((item) => {
            return [item.text, item.fold?.toggle, item.fold?.open];
        })).toEqual([
            ["Columns", "columnsExpanded", true],
            ["Indexes", "indicesExpanded", false],
            ["Foreign Keys", "foreignKeysExpanded", false],
        ]);
    });

    it("closes a section to its heading and leaves an empty one out", () => {
        const closed = layoutTableCard(table, {
            ...figure, columnsExpanded: false,
        });
        expect(closed.items.some((item) => {
            return item.kind === "column";
        })).toBe(false);
        expect(closed.height).toBe(CARD.headerHeight + CARD.padding
            + 3 * CARD.headingHeight + 2 * CARD.sectionGap + CARD.padding);

        const bare = layoutTableCard({ ...table, indexes: [],
            foreign_keys: [] }, figure);
        expect(bare.items.filter((item) => {
            return item.kind === "heading";
        }).map((item) => { return item.text; })).toEqual(["Columns"]);
    });

    it("marks a closed section's heading with its rows' diff", () => {
        const content = tableCardContent(table, figure);
        content.sections[1].lines[0].diff = "added";
        const heading = layoutCard(content, figure).items.find((item) => {
            return item.text === "Indexes";
        });

        expect(heading?.diff).toBe("added");
    });

    it("adds the indices and foreign keys where expanded", () => {
        const layout = layoutTableCard(table, {
            ...figure, indicesExpanded: true, foreignKeysExpanded: true,
        });
        const kinds = layout.items.map((item) => { return item.kind; });

        expect(kinds).toContain("index");
        expect(kinds).toContain("foreignKey");
        expect(layout.items.filter((item) => { return item.kind === "heading"; })
            .map((item) => { return item.text; }))
            .toEqual(["Columns", "Indexes", "Foreign Keys"]);
        expect(layout.items.filter((item) => { return item.kind === "index"; })
            .map((item) => { return item.text; }))
            .toEqual(["PRIMARY", "first_name, note", "idx_film"]);
        expect(layout.items.find((item) => { return item.kind === "index"; })
            ?.editable).toBe(false);
    });

    it("edits no names where the schema is not a project's", () => {
        const layout = layoutTableCard(table, figure);

        expect(layout.items.some((item) => { return item.editable; }))
            .toBe(false);
    });

    it("grows with the content unless sized by hand", () => {
        const auto = layoutTableCard(table, { ...figure, height: 40 });
        expect(auto.height).toBe(auto.contentHeight);

        const smaller = layoutTableCard(table, {
            ...figure, manualSizing: true, height: 70,
        });
        expect(smaller.height).toBe(70);
        expect(smaller.contentHeight).toBe(auto.contentHeight);

        const larger = layoutTableCard(table, {
            ...figure, manualSizing: true, height: 300,
        });
        expect(larger.height).toBe(300);

        // Never less than the header.
        expect(layoutTableCard(table, {
            ...figure, manualSizing: true, height: 5,
        }).height).toBe(CARD.headerHeight);
    });

    it("hits no item the card's height cuts off", () => {
        const layout = layoutTableCard(table, {
            ...figure, manualSizing: true,
            height: CARD.headerHeight + CARD.padding + CARD.headingHeight
                + CARD.rowHeight + 4,
        });
        const firstRow = CARD.headerHeight + CARD.padding + CARD.headingHeight;

        expect(cardItemAt(layout, 50, firstRow + 1)?.text).toBe("actor_id");
        // The second row is only partly inside: not editable from there.
        expect(cardItemAt(layout, 50, firstRow + CARD.rowHeight + 1))
            .toBeUndefined();
    });

    it("shows only the header of a collapsed figure", () => {
        const layout = layoutTableCard(table, { ...figure, expanded: false });

        expect(layout.items).toHaveLength(1);
        expect(layout.height).toBe(CARD.headerHeight);
    });

    it("shows a figure whose table is unknown by name, not editable", () => {
        const layout = layoutTableCard(undefined, figure, true);

        expect(layout.items[0].editable).toBe(false);
        expect(layout.items).toHaveLength(1);
    });

    it("finds the item under a point", () => {
        const layout = layoutTableCard(table, figure);

        expect(cardItemAt(layout, 50, 10)?.kind).toBe("title");
        const firstRow = CARD.headerHeight + CARD.padding + CARD.headingHeight;
        expect(cardItemAt(layout, 50, firstRow + 1)?.text).toBe("actor_id");
        expect(cardItemAt(layout, 50, firstRow + CARD.rowHeight + 1)?.text)
            .toBe("first_name");
        // In the padding, nothing.
        expect(cardItemAt(layout, 2, firstRow + 1)).toBeUndefined();
    });
});

describe("editRect", () => {
    it("leaves out the icons and the title's triangle", () => {
        const layout = layoutTableCard(table, figure, true);
        const title = editRect(layout.items[0]);

        // Past the table icon: inset 10, icon 15, gap 5; clear of the
        // menu button's place.
        expect(title.left).toBe(30);
        expect(title.left + title.width).toBe(180 - TITLE_RESERVE);
        // Centred in the header.
        expect(title.top + title.height / 2).toBe(CARD.headerHeight / 2);

        const column = layout.items.find((item) => {
            return item.kind === "column";
        })!;
        expect(editRect(column)).toEqual({
            left: column.rect.left + CARD.iconSize + CARD.gap,
            top: column.rect.top,
            width: column.rect.width - CARD.iconSize - CARD.gap,
            height: column.rect.height,
        });
    });
});

describe("contrastingText", () => {
    it("puts black on a light colour and white on a dark one", () => {
        expect(contrastingText("#98BFDA")).toBe("#000000");
        expect(contrastingText("#203040")).toBe("#ffffff");
        expect(contrastingText("nonsense")).toBe("#000000");
    });
});

describe("the cards of a referenced schema's objects", () => {
    const sakila = [{ name: "Sakila", origin: "file" as const,
        tables: [{ name: "Film", columns: [
            { name: "film_id", type: "INT", primary: true }] }],
        views: [{ name: "film_list", columns: ["title"] }],
        sequences: [{ name: "film_seq" }] }];

    it("titles a table, view or sequence as schema.name, from that "
        + "schema's entry, nothing editable", () => {
        const table = { ...figure, table: "film", schema: "sakila",
            name: "sakila.film" };
        const content = referencedCardContent("table", table, "sakila", sakila);
        // The figure's spelling of the schema, the entry's of the table.
        expect(content.title).toBe("sakila.Film");
        expect(content.titleEditable).toBe(false);
        expect(layoutCard(content, table).items.some((item) => {
            return item.editable;
        })).toBe(false);

        const view = { ...figure, type: "ViewFigure", table: undefined,
            view: "film_list", schema: "Sakila", name: "Sakila.film_list" };
        const viewContent = referencedCardContent("view", view, "sakila",
            sakila);
        expect(viewContent.title).toBe("Sakila.film_list");
        expect(layoutCard(viewContent, view).items.map((item) => {
            return item.text;
        })).toEqual(["Sakila.film_list", "Columns", "title"]);

        const sequence = { ...figure, type: "SequenceFigure", table: undefined,
            sequence: "film_seq", schema: "Sakila", name: "x" };
        expect(referencedCardContent("sequence", sequence, "sakila", sakila)
            .title).toBe("Sakila.film_seq");
    });

    it("shows the figure's name where the entry lacks the object", () => {
        const table = { ...figure, table: "gone", schema: "hr", name: "x" };

        expect(referencedCardContent("table", table, "hr", sakila).title)
            .toBe("hr.gone");
    });
});

describe("the other cards", () => {
    it("shows a view's declared columns", () => {
        const view = { ...figure, type: "ViewFigure", view: "totals",
            table: undefined, name: "Totals" };
        const content = viewCardContent({ name: "totals", columns: ["a", "b"] },
            view);
        const layout = layoutCard(content, view);

        expect(layout.items[0]).toMatchObject({ text: "totals", icon: "view",
            editable: false });
        expect(layout.items.slice(1).map((item) => { return item.text; }))
            .toEqual(["Columns", "a", "b"]);
        // A view without a column list is its header.
        expect(layoutCard(viewCardContent({ name: "totals", columns: [] }, view),
            view).items).toHaveLength(1);
        // One the snapshot lacks shows its figure's name.
        expect(viewCardContent(undefined, view).title).toBe("totals");
    });

    it("lists a group's routines on one card", () => {
        const group = { ...figure, type: "RoutineGroupFigure",
            name: "Routines", routines: ["f", "p"] };
        const layout = layoutCard(routineCardContent([
            { name: "f", parameters: [{ name: "a", type: "INT" }],
                returns: "INT" },
            { name: "p", parameters: [], returns: null },
        ], group), group);

        expect(layout.items[0]).toMatchObject({ text: "Routines",
            icon: "routine" });
        expect(layout.items.slice(2).map((item) => { return item.text; }))
            .toEqual(["f(INT): INT", "p()"]);
        expect(layout.items[2].icon).toBe("routine");
    });

    it("lists a table's triggers unless closed", () => {
        const triggers = [{ name: "actor_bi", timing: "BEFORE",
            events: "INSERT OR UPDATE", table: "actor" }];
        const shown = layoutCard(tableCardContent(table, figure, false,
            triggers), figure);
        const trigger = shown.items.find((item) => {
            return item.kind === "trigger";
        });

        expect(trigger).toMatchObject({ text: "actor_bi",
            detail: "BEFORE INSERT OR UPDATE", icon: "trigger" });
        const closed = { ...figure, triggersExpanded: false };
        const items = layoutCard(tableCardContent(table, closed, false,
            triggers), closed).items;
        expect(items.find((item) => { return item.text === "Triggers"; }))
            .toMatchObject({ kind: "heading", fold: { open: false } });
        expect(items.some((item) => { return item.kind === "trigger"; }))
            .toBe(false);
        // None, no heading.
        expect(layoutTableCard(table, figure).items.map((item) => {
            return item.text;
        })).not.toContain("Triggers");
    });

    it("lists a group's events with their schedules, and a sequence's "
        + "numbers", () => {
        const group = { ...figure, type: "EventGroupFigure", name: "Nightly",
            events: ["purge"] };
        const events = layoutCard(eventCardContent([{ name: "purge",
            schedule: "EVERY 1 DAY" }], group), group);
        expect(events.items[0]).toMatchObject({ text: "Nightly",
            icon: "event" });
        expect(events.items[2]).toMatchObject({ text: "purge",
            detail: "EVERY 1 DAY", icon: "event" });

        const sequence = { ...figure, type: "SequenceFigure", name: "no",
            sequence: "no" };
        const content = sequenceCardContent({ name: "no", type: "BIGINT",
            start: "1000", increment: null, cycle: true }, sequence);
        expect(content.icon).toBe("sequence");
        const texts = (written: IOutlineSequence): string[] => {
            return sequenceCardContent(written, sequence).sections
                .flatMap((section) => {
                    return section.lines.map((line) => { return line.text; });
                });
        };
        // msm's three rows (diagrams.sequence_rows), which it sizes by.
        expect(texts({ name: "no", type: "INT", start: "1000",
            increment: null, cycle: true })).toEqual(
            ["INT", "START WITH 1000", "INCREMENT BY 1"]);
        expect(texts({ name: "no" })).toEqual(
            ["BIGINT", "START WITH 1", "INCREMENT BY 1"]);
        expect(layoutCard(content, { ...sequence, height: undefined }).height)
            .toBe(CARD.headerHeight + 2 * CARD.padding + CARD.headingHeight
                + 3 * CARD.rowHeight);
        expect(sequenceCardContent({ name: "no" },
            { ...sequence, expanded: false }).sections).toEqual([]);
    });

    it("sizes a figure without a width to its content, as msm does", () => {
        const content = tableCardContent(table, figure);
        const width = cardWidth(content);

        // The longest row: padding, icon, gap, "first_name", gap, its type.
        const row = 2 * CARD.padding + CARD.iconSize + CARD.gap
            + estimateText("first_name", "row") + CARD.gap
            + estimateText("VARCHAR(45)", "detail");
        expect(width).toBe(Math.max(MIN_AUTO_WIDTH, Math.ceil(row / 10) * 10));
        expect(layoutCard(content, { ...figure, width: undefined }).width)
            .toBe(width);
        expect(cardWidth({ ...content, title: "x".repeat(200) }))
            .toBe(MAX_AUTO_WIDTH);
        expect(cardWidth({ title: "t", icon: "table", titleEditable: false,
            sections: [] })).toBe(MIN_AUTO_WIDTH);
    });
});

describe("catalogFromModel", () => {
    const model = (): ISchemaModel => {
        return {
            schema: "s",
            tables: [structuredClone(table), {
                name: "film", columns: [{ name: "film_id", type: "INT" }],
                foreign_keys: [],
            }],
            views: [{ name: "Totals" }],
            routines: [{ name: "f" }],
            triggers: [],
            events: [],
            sequences: [],
            diagrams: [],
        };
    };

    it("finds objects by name, whatever the case", () => {
        const catalog = catalogFromModel(model());

        expect(catalog.table("ACTOR")?.columns).toHaveLength(4);
        expect(catalog.view("totals")?.name).toBe("Totals");
        expect(catalog.routine("F")?.name).toBe("f");
        expect(primaryKeyColumns(catalog.table("actor")!))
            .toEqual(new Set(["actor_id"]));
        expect(foreignKeyOf(catalog.table("actor"), "FK_ACTOR_FILM")?.name)
            .toBe("fk_actor_film");
    });

    it("follows a table's rename", () => {
        const catalog = catalogFromModel(model());

        catalog.renameTable("film", "movie");
        expect(catalog.table("film")).toBeUndefined();
        expect(catalog.table("movie")?.name).toBe("movie");
        // The foreign key that pointed at it points at the new name.
        expect(catalog.table("actor")?.foreign_keys?.[0].references.table)
            .toBe("movie");
    });

    it("follows a column's rename, in the keys too", () => {
        const catalog = catalogFromModel(model());

        catalog.renameColumn("film", "FILM_ID", "id");
        catalog.renameColumn("actor", "film_id", "movie_id");
        expect(catalog.table("film")?.columns[0].name).toBe("id");
        const foreignKey = catalog.table("actor")?.foreign_keys?.[0];
        expect(foreignKey?.columns).toEqual(["movie_id"]);
        expect(foreignKey?.references.columns).toEqual(["id"]);
        expect(catalog.table("actor")?.indexes?.[2].columns)
            .toEqual(["movie_id"]);
    });

    it("takes the snapshot msm made after a schema edit", () => {
        const shown = model();
        const catalog = catalogFromModel(shown);

        catalog.replace({ sourceHash: "sha256:new",
            tables: [{ name: "client", columns: [] }], views: [], routines: [],
            triggers: [], events: [], sequences: [] });
        expect(catalog.table("actor")).toBeUndefined();
        expect(catalog.table("client")?.name).toBe("client");
        expect(shown.sourceHash).toBe("sha256:new");
        expect(shown.tables.map((entry) => { return entry.name; }))
            .toEqual(["client"]);
    });
});

describe("a REST object's card", () => {
    const figure = { id: "r", type: "RestObjectFigure", name: "/actor",
        restService: "/svc", restSchema: "/sakila", restObject: "/actor",
        left: 0, top: 0 };

    it("shows its fields as Section 180 writes them, in code", () => {
        const content = restObjectCardContent({ servicePath: "/svc",
            schemaPath: "/sakila", requestPath: "/actor", objectType: "VIEW",
            dbSchema: "sakila", dbObject: "actor",
            lines: ["{", "    actorId: actor_id", "}"] }, figure);

        expect(content.title).toBe("/actor");
        expect(content.icon).toBe("rest");
        expect(content.sections).toEqual([{ heading: "VIEW sakila.actor",
            lines: ["{", "    actorId: actor_id", "}"].map((text) => {
                return { kind: "field", text, editable: false };
            }) }]);
        // Measured in the code font.
        const measured: string[] = [];
        cardWidth(content, (text, font) => {
            measured.push(font);

            return text.length;
        });
        expect(measured).toEqual(["title", "code", "code", "code"]);
    });

    it("says where the statement leaves the fields to the server, or is gone",
        () => {
        expect(restObjectCardContent({ servicePath: "/svc",
            schemaPath: "/sakila", requestPath: "/actor", objectType: "VIEW",
            dbObject: "actor", lines: [] }, figure).sections[0]!.lines
            .map((line) => { return line.text; }))
            .toEqual(["{ every column of actor }"]);
        expect(restObjectCardContent(undefined, figure).sections[0]!.lines
            .map((line) => { return line.text; }))
            .toEqual(["Not created in MSM Section 180"]);
    });
});

describe("extensionObjectOf", () => {
    const figure = (fields: Record<string, unknown>) => {
        return { id: "f", name: "fig", left: 0, top: 0, ...fields } as never;
    };

    it("names a project's table, view or sequence for Run MSM Extension...",
        () => {
            expect(extensionObjectOf("table", figure({ table: "orders" })))
                .toEqual({ kind: "table", name: "orders" });
            expect(extensionObjectOf("view", figure({ view: "v_open" })))
                .toEqual({ kind: "view", name: "v_open" });
            expect(extensionObjectOf("sequence", figure({ sequence: "s" })))
                .toEqual({ kind: "sequence", name: "s" });
            // Its own name where it names none.
            expect(extensionObjectOf("table", figure({})))
                .toEqual({ kind: "table", name: "fig" });
        });

    it("names nothing of other cards", () => {
            expect(extensionObjectOf("routines", figure({}))).toBeUndefined();
            expect(extensionObjectOf("rest", figure({}))).toBeUndefined();
        });
});

describe("extensionMemberOf", () => {
    const kinds: Record<string, string> = { total: "function" };
    const routineKind = (name: string) => { return kinds[name]; };
    /** A card's lines of one kind, as the card lays them out. */
    const linesOf = (
        content: Parameters<typeof layoutCard>[0],
        shown: IModelFigure,
        kind: string,
    ) => {
        return layoutCard(content, shown).items.filter((item) => {
            return item.kind === kind;
        });
    };

    it("names the routine, event or trigger of the line under the pointer",
        () => {
            const group = { ...figure, type: "RoutineGroupFigure",
                name: "Routines", routines: ["total", "refill"] };
            const routines = linesOf(routineCardContent([
                { name: "total", kind: "function",
                    parameters: [{ name: "a", type: "INT" }], returns: "INT" },
                { name: "refill", parameters: [], returns: null },
            ], group), group, "routine");
            // The line shows the parameters; the name is the routine's.
            expect(routines.map((item) => {
                return extensionMemberOf(item, routineKind);
            })).toEqual([{ kind: "function", name: "total" },
                { kind: "procedure", name: "refill" }]);

            const events = { ...figure, type: "EventGroupFigure",
                name: "Nightly", events: ["purge"] };
            const [event] = linesOf(eventCardContent([{ name: "purge",
                schedule: "EVERY 1 DAY" }], events), events, "event");
            expect(extensionMemberOf(event, routineKind))
                .toEqual({ kind: "event", name: "purge" });

            const [trigger] = linesOf(tableCardContent(table, figure, false,
                [{ name: "actor_bi", timing: "BEFORE", events: "INSERT",
                    table: "actor" }]), figure, "trigger");
            expect(extensionMemberOf(trigger, routineKind))
                .toEqual({ kind: "trigger", name: "actor_bi" });
        });

    it("names nothing for another line, or none", () => {
        const [column] = linesOf(tableCardContent(table, figure), figure,
            "column");
        expect(extensionMemberOf(column, routineKind)).toBeUndefined();
        expect(extensionMemberOf(undefined, routineKind)).toBeUndefined();
    });

    it("names the object in the menu entry's id, whatever its name holds",
        () => {
            const object = { kind: "procedure", name: "a:b c" };
            expect(extensionObjectOfCommand(runExtensionCommand(object)))
                .toEqual(object);
            expect(extensionObjectOfCommand("toggleExpanded")).toBeUndefined();
        });
});

describe("a diagram's options for its cards' sections", () => {
    // msm's examples: 3 columns, 2 indexes, 1 trigger, no figure flags.
    const sized: IOutlineTable = {
        name: "t",
        columns: [
            { name: "a", type: "INT", nullable: false },
            { name: "b", type: "INT" },
            { name: "c", type: "INT" },
        ],
        indexes: [{ name: "PRIMARY", kind: "primary", columns: ["a"] },
            { name: "ix", kind: "index", columns: ["b"] }],
        foreign_keys: [{ name: "fk", columns: ["c"],
            references: { schema: null, table: "p", columns: ["id"] } }],
    };
    const triggers = [{ name: "t_bi", timing: "BEFORE", events: "INSERT",
        table: "t" }];
    const card = (options: SectionOptions, flags: Partial<IModelFigure> = {})
        : ICardLayout => {
        const shown = { ...figure, ...flags };

        return layoutCard(withSectionOptions(tableCardContent(sized, shown,
            false, triggers), options), shown);
    };
    const headings = (layout: ICardLayout): string[] => {
        return layout.items.filter((item) => {
            return item.kind === "heading";
        }).map((item) => { return item.text; });
    };

    it("hides the indexes and foreign keys unless shown", () => {
        const plain = card({});
        expect(headings(plain)).toEqual(["Columns", "Triggers"]);
        expect(plain.height).toBe(156);

        const indexes = card({ showIndexes: true });
        expect(headings(indexes)).toEqual(["Columns", "Indexes", "Triggers"]);
        expect(indexes.height).toBe(178);
        expect(headings(card({ showForeignKeys: true })))
            .toEqual(["Columns", "Foreign Keys", "Triggers"]);
    });

    it("parts the sections by lines without names, closed ones left out",
        () => {
            const lines = card({ showSectionNames: false });
            expect(headings(lines)).toEqual([]);
            expect(lines.items.filter((item) => {
                return item.kind === "separator";
            })).toHaveLength(1);
            expect(lines.height).toBe(126);

            const closed = card({ showSectionNames: false },
                { triggersExpanded: false });
            expect(closed.items.some((item) => {
                return item.kind === "separator" || item.kind === "trigger";
            })).toBe(false);
            expect(closed.height).toBe(30 + 8 + 3 * 18 + 8);
        });

    it("leaves a card without closable sections as it is", () => {
        const routines = routineCardContent([], figure);

        expect(withSectionOptions(routines, { showSectionNames: false }))
            .toBe(routines);
    });
});
