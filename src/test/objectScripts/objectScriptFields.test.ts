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

import { MSM_OBJECT_KINDS } from "../../mcp/msmApi.js";
import {
    formCaption,
    formIdOf,
    objectNameProblem,
    SCRIPT_KINDS,
    takenNameProblem,
    takenNameSql,
    triggerTablesSql,
} from "../../objectScripts/objectScriptFields.js";

describe("objectScriptFields", () => {
    it("covers every kind msm has a script of", () => {
        expect([...SCRIPT_KINDS].sort()).toEqual([...MSM_OBJECT_KINDS].sort());
    });

    it("takes a name msm takes, a backtick among it", () => {
        expect(objectNameProblem("my`view")).toBeUndefined();
        expect(objectNameProblem("ü".repeat(64))).toBeUndefined();
        expect(objectNameProblem("", "view")).toBe("The view needs a name.");
        expect(objectNameProblem("x".repeat(65))).toContain("64");
        expect(objectNameProblem("x ")).toContain("space");
        expect(objectNameProblem("a\0b")).toContain("NUL");
        // utf8mb3: MariaDB keeps no emoji in a name.
        expect(objectNameProblem("größe")).toBeUndefined();
        expect(objectNameProblem("sales_\u{1F4C8}")).toContain("emoji");
    });

    it("looks a name up in the namespace of its kind", () => {
        // Tables, views and sequences share one.
        expect(takenNameSql("view", "shop", "v")).toBe(
            "SELECT TABLE_TYPE FROM information_schema.TABLES "
            + "WHERE TABLE_SCHEMA = 'shop' AND TABLE_NAME = 'v'");
        expect(takenNameSql("sequence", "shop", "s"))
            .toContain("information_schema.TABLES");
        expect(takenNameSql("function", "shop", "f"))
            .toContain("ROUTINE_TYPE = 'FUNCTION'");
        expect(takenNameSql("procedure", "shop", "p"))
            .toContain("ROUTINE_TYPE = 'PROCEDURE'");
        expect(takenNameSql("trigger", "shop", "t"))
            .toContain("information_schema.TRIGGERS");
        expect(takenNameSql("event", "shop", "e"))
            .toContain("information_schema.EVENTS");
    });

    it("quotes the names it compares as strings", () => {
        expect(takenNameSql("event", "o'shop", "it's"))
            .toContain("EVENT_SCHEMA = 'o''shop' AND EVENT_NAME = 'it''s'");
        expect(triggerTablesSql("o'shop")).toContain("'o''shop'");
    });

    it("says what shares the name taken", () => {
        expect(takenNameProblem("view", "shop", "v"))
            .toBe("Schema shop already has a table, view or sequence named v.");
        expect(takenNameProblem("function", "shop", "f"))
            .toBe("Schema shop already has a function named f.");
    });

    it("keys a form by connection, kind and schema", () => {
        expect(formIdOf("dba@h", "view", "shop"))
            .not.toBe(formIdOf("dba@h", "view", "other"));
        expect(formIdOf("dba@h", "view", "shop"))
            .not.toBe(formIdOf("dba@h", "function", "shop"));
        expect(formIdOf("dba@h", "view", "shop")).toMatch(/^form:/);
        expect(formCaption("trigger")).toBe("New Trigger");
        expect(formCaption("view", true)).toBe("New View from Statement");
    });
});
