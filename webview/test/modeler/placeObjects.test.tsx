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

import {
    isPlaceOf,
    parseSchemaObjectUris,
    schemaObjectUri,
} from "../../../src/modeler/modelerProtocol.js";
import type {
    IModelDiagram,
    IReferencedSchema,
} from "../../../src/modeler/modelFormat.js";
import {
    objectsOfFigures,
    placementOf,
} from "../../src/modeler/placeObjects.js";
import type { ISchemaObjectLists } from "../../src/modeler/schemaEdits.js";

const objects = (): ISchemaObjectLists => {
    return {
        tables: [
            { name: "customer", columns: [{ name: "id", type: "INT" }] },
            { name: "orders", columns: [{ name: "id", type: "INT" }],
                foreign_keys: [
                    { name: "fk_orders_customer", columns: ["customer_id"],
                        references: { schema: null, table: "customer",
                            columns: ["id"] } },
                    { name: "fk_orders_parent", columns: ["parent_id"],
                        references: { schema: null, table: "orders",
                            columns: ["id"] } },
                ] },
            { name: "audit", columns: [{ name: "id", type: "INT" }],
                foreign_keys: [{ name: "fk_audit_customer",
                    columns: ["customer_id"], references: { schema: null,
                        table: "customer", columns: ["id"] } }] },
        ],
        views: [{ name: "customer_ids" }],
        routines: [
            { name: "tidy", kind: "procedure" },
            { name: "total", kind: "function" },
        ],
        triggers: [],
        events: [],
        sequences: [],
    };
};

const diagram = (): IModelDiagram => {
    return {
        name: "Main", width: 1000, height: 800,
        layers: [],
        figures: [{ id: "c", type: "TableFigure", name: "customer",
            table: "customer", left: 0, top: 0 }],
        connections: [],
    };
};

/** @returns Ids 1, 2, 3, ... */
const ids = (): () => string => {
    let next = 0;

    return () => { next += 1; return String(next); };
};

describe("placing the schema's objects", () => {
    it("places a table with its foreign keys to the tables shown, its own "
        + "to itself too", () => {
        const placed = placementOf([{ type: "table", name: "orders" }],
            diagram(), objects(), { x: 100.4, y: 50 }, ids());

        expect(placed.figures).toEqual([{ id: "1", type: "TableFigure",
            name: "orders", table: "orders", left: 100, top: 50 }]);
        expect(placed.connections).toEqual([
            { id: "2", foreignKey: "fk_orders_customer", table: "orders",
                startFigure: "1", endFigure: "c", visible: true },
            { id: "3", foreignKey: "fk_orders_parent", table: "orders",
                startFigure: "1", endFigure: "1", visible: true },
        ]);
        expect(placed.skipped).toEqual([]);
    });

    it("draws the foreign keys between tables placed together, in rows",
        () => {
        const empty = { ...diagram(), figures: [] };
        const placed = placementOf([{ type: "table", name: "audit" },
            { type: "table", name: "customer" }], empty, objects(),
            { x: 0, y: 0 }, ids());

        expect(placed.figures.map((figure) => {
            return [figure.name, figure.left, figure.top];
        })).toEqual([["audit", 0, 0], ["customer", 240, 0]]);
        expect(placed.connections.map((connection) => {
            return connection.foreignKey;
        })).toEqual(["fk_audit_customer"]);
    });

    it("shows a table or view once, and says what it left out", () => {
        const placed = placementOf([{ type: "table", name: "customer" },
            { type: "view", name: "customer_ids" },
            { type: "view", name: "customer_ids" },
            { type: "table", name: "nope" }], diagram(), objects(),
            { x: 0, y: 0 }, ids());

        expect(placed.figures.map((figure) => { return figure.view; }))
            .toEqual(["customer_ids"]);
        expect(placed.skipped).toEqual(["customer is shown already",
            "customer_ids is shown already",
            "nope is not a table of the schema"]);
    });

    it("puts the routines dropped together on one new routine group", () => {
        const placed = placementOf([{ type: "procedure", name: "tidy" },
            { type: "function", name: "total" },
            { type: "function", name: "tidy" }], diagram(), objects(),
            { x: 0, y: 0 }, ids());

        expect(placed.figures).toEqual([{ id: "1",
            type: "RoutineGroupFigure", name: "routines1",
            routines: ["tidy", "total"], left: 0, top: 0 }]);
        expect(placed.skipped).toEqual(["tidy is not a function of the "
            + "schema"]);
    });
});

describe("placing sequences, events and triggers", () => {
    it("gives a sequence a figure, the events one group, and a trigger its "
        + "table", () => {
        const lists = { ...objects(),
            sequences: [{ name: "order_no" }],
            events: [{ name: "purge" }, { name: "report" }],
            triggers: [{ name: "orders_bi", timing: "BEFORE",
                events: "INSERT", table: "orders" },
            { name: "customer_bi", timing: "BEFORE", events: "INSERT",
                table: "customer" }] };
        const placed = placementOf([
            { type: "sequence", name: "order_no" },
            { type: "event", name: "purge" },
            { type: "event", name: "report" },
            { type: "trigger", name: "orders_bi" },
            { type: "trigger", name: "customer_bi" },
        ], diagram(), lists, { x: 0, y: 0 }, ids());

        expect(placed.figures.map((figure) => {
            return [figure.type, figure.name];
        })).toEqual([["SequenceFigure", "order_no"],
            ["TableFigure", "orders"],
            ["EventGroupFigure", "events1"]]);
        expect(placed.figures[2]?.events).toEqual(["purge", "report"]);
        // customer is shown: its card lists its trigger.
        expect(placed.skipped).toEqual(["customer_bi is shown on customer"]);
        expect(objectsOfFigures({ ...diagram(), figures: placed.figures },
            placed.figures.map((figure) => { return figure.id; }), lists))
            .toEqual([{ type: "sequence", name: "order_no" },
                { type: "table", name: "orders" },
                { type: "event", name: "purge" },
                { type: "event", name: "report" }]);
    });
});

describe("the objects of the figures selected", () => {
    it("names a table's, a view's and a routine group's routines", () => {
        const shown = diagram();
        shown.figures.push(
            { id: "v", type: "ViewFigure", name: "ids", view: "customer_ids",
                left: 0, top: 0 },
            { id: "r", type: "RoutineGroupFigure", name: "routines",
                routines: ["total", "gone"], left: 0, top: 0 });

        expect(objectsOfFigures(shown, ["c", "v", "r", "x"], objects()))
            .toEqual([{ type: "table", name: "customer" },
                { type: "view", name: "customer_ids" },
                { type: "function", name: "total" }]);
    });

    it("names a referenced schema's object with its schema, the project's "
        + "own without", () => {
        const shown = diagram();
        shown.figures.push(
            { id: "rt", type: "TableFigure", name: "sakila.film",
                table: "film", schema: "Sakila", left: 0, top: 0 },
            { id: "rv", type: "ViewFigure", name: "sakila.film_list",
                view: "film_list", schema: "Sakila", left: 0, top: 0 },
            { id: "rs", type: "SequenceFigure", name: "sakila.ids",
                sequence: "ids", schema: "sakila", left: 0, top: 0 },
            // Its own schema named, any case: the project's.
            { id: "own", type: "TableFigure", name: "orders", table: "orders",
                schema: "SHOP", left: 0, top: 0 });

        expect(objectsOfFigures(shown, ["rt", "rv", "rs", "own"], objects(),
            "shop")).toEqual([
            { type: "table", name: "film", schema: "Sakila" },
            { type: "view", name: "film_list", schema: "Sakila" },
            { type: "sequence", name: "ids", schema: "sakila" },
            { type: "table", name: "orders" },
        ]);
    });
});

describe("placing a referenced schema's objects", () => {
    /** Sakila, which the project's orders and Sakila's own keys point at. */
    const referenced = (): IReferencedSchema[] => {
        return [{ name: "Sakila", origin: "file",
            tables: [
                { name: "film", columns: [{ name: "id", type: "INT" }] },
                { name: "film_actor", columns: [{ name: "id", type: "INT" }],
                    foreign_keys: [{ name: "fk_fa_film", columns: ["film_id"],
                        references: { schema: null, table: "film",
                            columns: ["id"] } }] },
                // Named as the project's own table, which is another.
                { name: "customer", columns: [{ name: "id", type: "INT" }] },
            ],
            views: [{ name: "film_list" }], sequences: [{ name: "ids" }] }];
    };
    /** The project's orders, with a key into Sakila's film. */
    const withKey = (): ISchemaObjectLists => {
        const lists = objects();
        lists.tables[1]!.foreign_keys!.push({ name: "fk_orders_film",
            columns: ["film_id"], references: { schema: "sakila",
                table: "film", columns: ["id"] } });

        return lists;
    };
    const shown = (): IModelDiagram => {
        const shownDiagram = diagram();
        shownDiagram.figures.push({ id: "o", type: "TableFigure",
            name: "orders", table: "orders", left: 0, top: 0 });

        return shownDiagram;
    };

    it("gives its table, view and sequence a grey figure titled with the "
        + "schema as its entry spells it, with the keys into it", () => {
        const placed = placementOf([
            { type: "table", name: "FILM", schema: "sakila" },
            { type: "view", name: "film_list", schema: "sakila" },
            { type: "sequence", name: "ids", schema: "SAKILA" },
        ], shown(), withKey(), { x: 0, y: 0 }, ids(), "shop", referenced());

        expect(placed.figures).toEqual([
            { id: "1", type: "TableFigure", name: "Sakila.film",
                schema: "Sakila", table: "film", color: "#D0D3D8",
                left: 0, top: 0 },
            { id: "2", type: "ViewFigure", name: "Sakila.film_list",
                schema: "Sakila", view: "film_list", color: "#D0D3D8",
                left: 240, top: 0 },
            { id: "3", type: "SequenceFigure", name: "Sakila.ids",
                schema: "Sakila", sequence: "ids", color: "#D0D3D8",
                left: 480, top: 0 },
        ]);
        // The project's orders to Sakila's film; none from its own
        // orders to itself again, which the diagram lacks but is not new.
        // Its id is any: the lines the shown tables lack are named too.
        expect(placed.connections).toEqual([{ id: expect.any(String),
            foreignKey: "fk_orders_film", table: "orders", startFigure: "o",
            endFigure: "1", visible: true }]);
        expect(placed.skipped).toEqual([]);
    });

    it("draws the keys between referenced tables placed together", () => {
        const placed = placementOf([
            { type: "table", name: "film_actor", schema: "Sakila" },
            { type: "table", name: "film", schema: "Sakila" },
        ], { ...diagram(), figures: [] }, objects(), { x: 0, y: 0 }, ids(),
        "shop", referenced());

        expect(placed.connections).toEqual([{ id: "3",
            foreignKey: "fk_fa_film", table: "film_actor", startFigure: "1",
            endFigure: "2", visible: true }]);
    });

    it("tells its objects from the project's of the same name, and says "
        + "what it left out", () => {
        // The project's customer is shown; Sakila's customer is not.
        const placed = placementOf([
            { type: "table", name: "customer", schema: "Sakila" },
            { type: "table", name: "customer" },
            { type: "table", name: "gone", schema: "Sakila" },
            { type: "function", name: "f", schema: "Sakila" },
            { type: "table", name: "film", schema: "hr" },
        ], diagram(), objects(), { x: 0, y: 0 }, ids(), "shop", referenced());

        expect(placed.figures.map((figure) => { return figure.name; }))
            .toEqual(["Sakila.customer"]);
        expect(placed.skipped).toEqual(["customer is shown already",
            "gone is not a table of Sakila", "f is not a function of Sakila",
            "film is not a table of hr"]);

        // Shown already, in any case.
        const again = placementOf([{ type: "table", name: "CUSTOMER",
            schema: "sakila" }], { ...diagram(), figures: placed.figures },
        objects(), { x: 0, y: 0 }, ids(), "shop", referenced());
        expect(again.skipped).toEqual(["Sakila.customer is shown already"]);
    });

    it("takes the project's own schema named as the project's", () => {
        const placed = placementOf([{ type: "table", name: "audit",
            schema: "SHOP" }], diagram(), objects(), { x: 0, y: 0 }, ids(),
        "shop", referenced());

        expect(placed.figures).toEqual([{ id: "1", type: "TableFigure",
            name: "audit", table: "audit", left: 0, top: 0 }]);
    });
});

describe("schema objects in a drag", () => {
    it("reads back the objects a tree's drag carries, with their schema",
        () => {
        const project = { projectPath: "/work/a b.msm.project" };
        const live = { connection: "mariadb://root@localhost:3306",
            schema: "shop" };
        const list = [
            schemaObjectUri(project, { type: "table", name: "order items" }),
            "# a comment",
            "file:///somewhere/else.sql",
            schemaObjectUri(live, { type: "function", name: "total" }),
            schemaObjectUri(project, { type: "view", name: "film list",
                schema: "Sakila & co" }),
        ].join("\r\n");

        const parsed = parseSchemaObjectUris(list);
        expect(parsed).toEqual([
            { place: project, ref: { type: "table", name: "order items" } },
            { place: live, ref: { type: "function", name: "total" } },
            { place: project, ref: { type: "view", name: "film list",
                schema: "Sakila & co" } },
        ]);
        expect(isPlaceOf(project, { kind: "project",
            projectPath: "/work/a b.msm.project", diagram: "Main" }))
            .toBe(true);
        expect(isPlaceOf(live, { kind: "connection",
            connection: live.connection, schema: "other", diagram: "Main" }))
            .toBe(false);
    });
});

describe("REST objects on a diagram", () => {
    it("gives a REST object an upright figure once, whatever its paths' case",
        () => {
        const ref = { type: "rest" as const, service: "mike@/myService",
            schema: "/sakila", name: "/actor" };
        const placed = placementOf([ref, { ...ref, name: "/ACTOR" }],
            diagram(), objects(), { x: 10, y: 20 }, ids());

        expect(placed.figures).toEqual([{ id: "1", type: "RestObjectFigure",
            name: "/actor", restService: "mike@/myService",
            restSchema: "/sakila", restObject: "/actor", left: 10, top: 20 }]);
        expect(placed.connections).toEqual([]);
        expect(placed.skipped).toEqual(["/ACTOR is shown already"]);
        // Object Details has no schema object to show for it.
        expect(objectsOfFigures({ ...diagram(), figures: placed.figures },
            ["1"], objects())).toEqual([]);
    });

    it("carries a REST object's paths in a drag, each encoded whole", () => {
        const project = { projectPath: "/work/p.msm.project" };
        const ref = { type: "rest" as const, service: "mike,anna@/my svc",
            schema: "/sakila", name: "/actor/list" };
        const uri = schemaObjectUri(project, ref);

        expect(uri).toBe("mariadb-schema-object:/rest/"
            + "mike%2Canna%40%2Fmy%20svc/%2Fsakila/%2Factor%2Flist"
            + "?project=%2Fwork%2Fp.msm.project");
        expect(parseSchemaObjectUris(uri)).toEqual([{ place: project, ref }]);
        // A REST URI without all three paths is not one.
        expect(parseSchemaObjectUris("mariadb-schema-object:/rest/%2Fa/%2Fb"
            + "?project=x")).toEqual([]);
    });
});

describe("a REST object's paths", () => {
    it("are the same whatever their case and the order of the developers",
        () => {
        const placed = placementOf([{ type: "rest", service: "mike,anna@/svc",
            schema: "/s", name: "/o" }, { type: "rest",
            service: "ANNA,mike@/SVC", schema: "/S", name: "/O" }], diagram(),
        objects(), { x: 0, y: 0 }, ids());

        expect(placed.figures).toHaveLength(1);
        expect(placed.skipped).toEqual(["/O is shown already"]);
    });
});
