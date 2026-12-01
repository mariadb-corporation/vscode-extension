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

import { lineOf } from "../text.js";

describe("lineOf", () => {
    it("breaks lines at \\r\\n, \\n and a lone \\r, as VS Code does", () => {
        expect(lineOf("a\r\nb\rc\nd", 7)).toBe(3);
        expect(lineOf("a\r\nb\rc\nd", 0)).toBe(0);
    });

    it("keeps a place on the \\n of a \\r\\n on the line that pair ends",
        () => {
            expect(lineOf("a\r\nb", 2)).toBe(0);
            expect(lineOf("a\r\nb", 3)).toBe(1);
        });

    it("counts on from a place before, also one inside a \\r\\n", () => {
        expect(lineOf("a\nb\nc", 4, { offset: 2, line: 1 })).toBe(2);
        expect(lineOf("a\r\nb", 3, { offset: 2, line: 0 })).toBe(1);
    });
});
