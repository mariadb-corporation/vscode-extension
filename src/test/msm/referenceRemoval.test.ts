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
    referencesQuestion,
    removalQuestion,
} from "../../msm/referenceRemoval.js";

describe("removalQuestion", () => {
    it("lists every effect upfront: the file, the figures, and the "
        + "project's own objects left using the schema", () => {
        const { message, detail } = removalQuestion("hr", "shop",
            "/work/shop", {
                schema: "hr", origin: "file",
                file: "/work/shop/development/references/hr.sql",
                diagrams: [
                    { name: "Main", figures: ["hr.staff", "hr.dept"],
                        connections: 2 },
                    { name: "Sales", figures: ["hr.staff"], connections: 0 }],
                foreign_keys: [{ table: "orders", name: "fk_staff",
                    references: { schema: "hr", table: "staff" } }],
                views: [{ name: "staff_orders" }],
            }, ["The snapshot is not current."]);

        expect(message).toBe("Remove hr from shop's referenced schemas?");
        expect(detail).toBe([
            "• The stored reference's file development/references/hr.sql "
                + "is deleted.\n"
                + "• The diagram Main loses 2 figures (hr.staff, hr.dept) "
                + "and 2 lines.\n"
                + "• The diagram Sales loses 1 figure (hr.staff).",
            "shop's own objects still use hr; they are kept as they are, "
                + "but no diagram draws their links to it any more, and "
                + "Deploy Schema's check of the referenced schemas still "
                + "needs hr on the server:\n"
                + "• The foreign key orders.fk_staff references hr.staff.\n"
                + "• The view staff_orders reads hr.",
            "msm may not have found everything: The snapshot is not "
                + "current.",
        ].join("\n\n"));
    });

    it("says so where nothing goes with a linked project's schema", () => {
        expect(removalQuestion("hr", "shop", "/work/shop", {
            schema: "hr", origin: "project", project: "../hr",
            diagrams: [], foreign_keys: [], views: [],
        }, []).detail).toBe("No diagram shows hr's objects.");
    });

    it("asks before Edit MSM Project saves what msm names, and not where "
        + "it names nothing", () => {
        expect(referencesQuestion("shop", "/work/shop", [],
            { removed_schemas: [], warnings: [] })).toBeUndefined();

        expect(referencesQuestion("shop", "/work/shop", ["crm"], {
            removed_schemas: [{ schema: "hr", origin: "file",
                file: "/work/shop/development/references/hr.sql",
                diagrams: [], foreign_keys: [], views: [] }],
            warnings: ["crm's figures in Main follow the new source."],
        })).toEqual({
            message: "Save the changes to shop's referenced schemas?",
            detail: "Removing hr:\n"
                + "• The stored reference's file "
                + "development/references/hr.sql is deleted.\n\n"
                + "msm warns:\n"
                + "• crm's figures in Main follow the new source.",
        });
    });

    it("says a schema still listed gets another source", () => {
        expect(referencesQuestion("shop", "/work/shop", ["CRM"], {
            removed_schemas: [{ schema: "crm", origin: "file",
                file: "/work/shop/development/references/crm.sql",
                diagrams: [], foreign_keys: [{ table: "orders",
                    name: "fk_lead", references: { schema: "crm",
                        table: "lead" } }], views: [] }],
            warnings: [],
        })?.detail).toBe("crm gets another source:\n"
            + "• The stored reference's file "
            + "development/references/crm.sql is deleted.");

        expect(referencesQuestion("shop", "/work/shop", ["hr"], {
            removed_schemas: [{ schema: "hr", origin: "project",
                project: "../hr.msm.project", diagrams: [],
                foreign_keys: [], views: [] }],
            warnings: [],
        })?.detail).toBe("hr gets another source; nothing of it is "
            + "deleted.");
    });
});
