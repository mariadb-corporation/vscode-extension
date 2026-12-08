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
    charsetsOf,
    collationsOf,
    EMPTY_SCHEMA_FIELDS,
    schemaEditorKey,
    schemaProblems,
    schemaStatements,
    scriptOf,
    withOwn,
    type ISchemaFields,
} from "../../schemaEditor/schemaFields.js";

const WORLD: ISchemaFields = {
    name: "world", charset: "utf8mb4", collation: "utf8mb4_uca1400_ai_ci",
    comment: "",
};

const COLLATIONS = [
    { charset: "utf8mb4", collation: "utf8mb4_uca1400_ai_ci" },
    { charset: "latin1", collation: "latin1_swedish_ci" },
    { charset: "utf8mb4", collation: "utf8mb4_bin" },
];

describe("schemaStatements", () => {
    it("creates a schema with only what was filled in", () => {
        expect(schemaStatements({ ...EMPTY_SCHEMA_FIELDS, name: "shop" }))
            .toEqual(["CREATE SCHEMA `shop`"]);
        expect(schemaStatements({ name: "my`shop", charset: "utf8mb4",
            collation: "utf8mb4_bin", comment: "Bob's" })).toEqual([
            "CREATE SCHEMA `my``shop`\n    CHARACTER SET utf8mb4\n"
            + "    COLLATE utf8mb4_bin\n    COMMENT 'Bob''s'",
        ]);
    });

    it("alters only what changed, and never the name", () => {
        expect(schemaStatements(WORLD, WORLD)).toEqual([]);
        expect(schemaStatements({ ...WORLD, name: "other",
            comment: "Countries" }, WORLD)).toEqual([
            "ALTER SCHEMA `world`\n    COMMENT 'Countries'",
        ]);
        expect(schemaStatements({ ...WORLD, collation: "utf8mb4_bin" },
            WORLD)).toEqual([
            "ALTER SCHEMA `world`\n    CHARACTER SET utf8mb4\n"
            + "    COLLATE utf8mb4_bin",
        ]);
    });

    it("leaves the collation to a changed character set", () => {
        expect(schemaStatements({ ...WORLD, charset: "latin1",
            collation: "" }, WORLD)).toEqual([
            "ALTER SCHEMA `world`\n    CHARACTER SET latin1",
        ]);
    });

    it("clears a comment with an empty one", () => {
        expect(schemaStatements(WORLD, { ...WORLD, comment: "old" }))
            .toEqual(["ALTER SCHEMA `world`\n    COMMENT ''"]);
    });
});

describe("schemaProblems", () => {
    it("asks a new schema for a name that fits", () => {
        expect(schemaProblems(EMPTY_SCHEMA_FIELDS)).toEqual([
            "The schema needs a name."]);
        expect(schemaProblems({ ...EMPTY_SCHEMA_FIELDS,
            name: "x".repeat(65) })).toEqual([
            "A schema's name has at most 64 characters."]);
        expect(schemaProblems({ ...EMPTY_SCHEMA_FIELDS, name: "shop " }))
            .toEqual(["A schema's name cannot end with a space."]);
        expect(schemaProblems({ ...EMPTY_SCHEMA_FIELDS, name: "shop" }))
            .toEqual([]);
    });

    it("does not judge the name of a schema that is there", () => {
        expect(schemaProblems({ ...WORLD, name: "" }, WORLD)).toEqual([]);
    });

    it("refuses a comment that is too long", () => {
        expect(schemaProblems({ ...WORLD, comment: "c".repeat(1025) },
            WORLD)).toEqual(["A schema's comment has at most 1024 characters."]);
    });
});

describe("the schema editor's helpers", () => {
    it("lists the character sets and each one's collations by name", () => {
        expect(charsetsOf(COLLATIONS)).toEqual(["latin1", "utf8mb4"]);
        expect(collationsOf(COLLATIONS, "utf8mb4")).toEqual([
            "utf8mb4_bin", "utf8mb4_uca1400_ai_ci"]);
        expect(collationsOf(COLLATIONS, "")).toEqual([]);
    });

    it("writes the statements as a script", () => {
        expect(scriptOf(["A", "B"])).toBe("A;\n\nB;");
        expect(scriptOf([])).toBe("");
    });

    it("tells a new schema's editor from a schema's, per connection", () => {
        expect(schemaEditorKey({ connection: "mariadb://a" }))
            .not.toBe(schemaEditorKey({ connection: "mariadb://b" }));
        expect(schemaEditorKey({ connection: "mariadb://a" }))
            .not.toBe(schemaEditorKey({ connection: "mariadb://a",
                schema: "world" }));
    });

    it("adds a schema's own name to a list that lacks it", () => {
        expect(withOwn(["latin1", "utf8mb4"], "")).toEqual(["latin1", "utf8mb4"]);
        expect(withOwn(["latin1", "utf8mb4"], "latin1"))
            .toEqual(["latin1", "utf8mb4"]);
        expect(withOwn(["latin1", "utf8mb4"], "koi8r"))
            .toEqual(["koi8r", "latin1", "utf8mb4"]);
    });
});
