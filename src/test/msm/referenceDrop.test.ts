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
    parseSchemaObjectUris,
    type ModelerTarget,
} from "../../modeler/modelerProtocol.js";
import {
    dependencyOf,
    linkQuestion,
    otherProjectDrop,
    referencedRefs,
} from "../../msm/referenceDrop.js";

const TARGET: ModelerTarget = { kind: "project", projectPath: "/w/shop",
    diagram: "Main" };

/** A drop's objects, from their URIs. */
const drop = (...uris: string[]): ReturnType<typeof parseSchemaObjectUris> => {
    return parseSchemaObjectUris(uris.join("\n"));
};

describe("otherProjectDrop", () => {
    it("takes another project's tables, views and sequences", () => {
        expect(otherProjectDrop(drop(
            "mariadb-schema-object:/table/staff?project=%2Fw%2Fhr",
            "mariadb-schema-object:/view/staff_list?project=%2Fw%2Fhr",
            "mariadb-schema-object:/sequence/ids?project=%2Fw%2Fhr",
            // Not of the schema's figures, or the other project's own.
            "mariadb-schema-object:/procedure/hire?project=%2Fw%2Fhr",
            "mariadb-schema-object:/table/film?project=%2Fw%2Fhr"
                + "&referenced=sakila",
        ), TARGET)).toEqual({ projectPath: "/w/hr", objects: [
            { type: "table", name: "staff" },
            { type: "view", name: "staff_list" },
            { type: "sequence", name: "ids" },
        ] });
    });

    it("says why it places none of other projects' objects", () => {
        expect(otherProjectDrop(drop(
            "mariadb-schema-object:/table/staff?project=%2Fw%2Fhr",
            "mariadb-schema-object:/table/lead?project=%2Fw%2Fcrm",
        ), TARGET)).toBe("Objects of one other MSM project at a time can be "
            + "placed on this diagram.");
        expect(otherProjectDrop(drop(
            "mariadb-schema-object:/procedure/hire?project=%2Fw%2Fhr",
        ), TARGET)).toBe("Only tables, views and sequences of another MSM "
            + "project's schema can be placed on this diagram.");
    });

    it("is not for a live schema's objects, or a live schema's diagram",
        () => {
            expect(otherProjectDrop(drop("mariadb-schema-object:/table/a"
                + "?connection=c&schema=s"), TARGET)).toBeUndefined();
            expect(otherProjectDrop(drop(
                "mariadb-schema-object:/table/staff?project=%2Fw%2Fhr",
            ), { kind: "connection", connection: "c", schema: "s",
                diagram: "Main" }))
                .toBeUndefined();
        });
});

describe("a referenced schema for a drop", () => {
    it("finds a referenced schema whatever its case, and names the objects "
        + "by it", () => {
        const hr = { schema: "HR", origin: "project" as const,
            project: "../hr" };
        expect(dependencyOf([hr], "hr")).toBe(hr);
        expect(dependencyOf([hr], "crm")).toBeUndefined();
        expect(referencedRefs([{ type: "table", name: "staff" }], "HR"))
            .toEqual([{ type: "table", name: "staff", schema: "HR" }]);
    });

    it("asks to link the project, naming what is placed", () => {
        expect(linkQuestion([{ type: "table", name: "staff" }], "hr",
            "hr.msm.project", "shop")).toEqual({
            message: "Add hr as a referenced schema of shop?",
            detail: "The schema hr is kept in the MSM project "
                + "hr.msm.project, which shop does not reference. Linking "
                + "that project adds hr to shop's referenced schemas, and "
                + "places the table hr.staff on the diagram.",
        });
        expect(linkQuestion([{ type: "table", name: "a" },
            { type: "view", name: "b" }], "hr", "hr.msm.project", "shop")
            .detail).toContain("places 2 objects of hr on the diagram.");
    });
});
