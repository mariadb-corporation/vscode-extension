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

import { classify, decodeSemanticTokens } from "../../webview/sqlTokens.js";

const TYPES = ["keyword", "string", "number", "comment"];

describe("decodeSemanticTokens", () => {
    it("makes relative positions offsets into the text", () => {
        // SELECT 1 FROM t;  then, on the next line, a comment.
        const text = "SELECT 1 FROM t;\n-- done";
        expect(decodeSemanticTokens(text, [
            0, 0, 6, 0, 0,
            0, 7, 1, 2, 0,
            0, 2, 4, 0, 0,
            1, 0, 7, 3, 0,
        ], TYPES)).toEqual([
            { start: 0, length: 6, type: "keyword" },
            { start: 7, length: 1, type: "number" },
            { start: 9, length: 4, type: "keyword" },
            { start: 17, length: 7, type: "lineComment" },
        ]);
    });

    it("counts lines as LSP does: \\r\\n, \\n and a lone \\r", () => {
        const text = "a\r\nb\rc\nSELECT";
        expect(decodeSemanticTokens(text, [3, 0, 6, 0, 0], TYPES))
            .toEqual([{ start: 7, length: 6, type: "keyword" }]);
    });

    it("counts UTF-16 code units", () => {
        // 'ä😀' is 4 code units with its quotes; the keyword follows.
        const text = "SELECT 'ä😀' AS x";
        expect(decodeSemanticTokens(text, [
            0, 7, 5, 1, 0,
            0, 6, 2, 0, 0,
        ], TYPES)).toEqual([
            { start: 7, length: 5, type: "string" },
            { start: 13, length: 2, type: "keyword" },
        ]);
    });

    it("leaves out what it cannot place", () => {
        const text = "SELECT";
        expect(decodeSemanticTokens(text, [
            0, 0, 6, 9, 0, // a type the legend lacks
            5, 0, 3, 0, 0, // a line the text lacks
        ], TYPES)).toEqual([]);
        // A token running past the end is cut there; a partial one ignored.
        expect(decodeSemanticTokens(text, [0, 2, 10, 0, 0, 0, 1], TYPES))
            .toEqual([{ start: 2, length: 4, type: "keyword" }]);
    });
});

describe("classify", () => {
    it("classes a token as the grammar scopes it", () => {
        expect([
            classify("keyword", "SELECT"),
            classify("keyword", "null"),
            classify("keyword", "@INSERT"),
            classify("identifier", "`note`"),
            classify("identifier", "note"),
            classify("string", "'a'"),
            classify("string", "\"a\""),
            classify("comment", "/* c */"),
            classify("comment", "# c"),
            classify("variable", "@@sql_mode"),
            classify("variable", "@v"),
            classify("number", "1"),
            classify("operator", "="),
            classify("namespace", "x"),
            classify("function", "varchar", new Set(["NOW"])),
            classify("function", "now", new Set(["NOW"])),
            classify("function", "varchar", new Set(["NOW"]),
                new Set(["VARCHAR"])),
            classify("function", "my_func", new Set(["NOW"]),
                new Set(["VARCHAR"])),
        ]).toEqual(["keyword", "constant", "annotation", "quotedIdentifier",
            "identifier", "string", "doubleString", "blockComment",
            "lineComment", "systemVariable", "userVariable", "number",
            "operator", undefined, "keyword", "function", "keyword",
            "identifier"]);
    });
});

describe("REST paths", () => {
    it("makes a run of / and names one path, as the grammar does", () => {
        const text = "ON SERVICE /s/d AS a / b";
        const types = ["keyword", "operator", "identifier"];
        expect(decodeSemanticTokens(text, [
            0, 0, 2, 0, 0, // ON
            0, 3, 7, 0, 0, // SERVICE
            0, 8, 1, 1, 0, // /
            0, 1, 1, 2, 0, // s
            0, 1, 1, 1, 0, // /
            0, 1, 1, 2, 0, // d
            0, 2, 2, 0, 0, // AS
            0, 3, 1, 2, 0, // a
            0, 2, 1, 1, 0, // / (a division)
            0, 2, 1, 2, 0, // b
        ], types).map((token) => {
            return `${token.type}:${text.slice(token.start,
                token.start + token.length)}`;
        })).toEqual(["keyword:ON", "keyword:SERVICE", "restPath:/s/d",
            "keyword:AS", "identifier:a", "operator:/", "identifier:b"]);
    });

    it("leaves a division with no blanks a division", () => {
        const text = "price/qty";
        expect(decodeSemanticTokens(text, [
            0, 0, 5, 2, 0, // price
            0, 5, 1, 1, 0, // /
            0, 1, 3, 2, 0, // qty
        ], ["keyword", "operator", "identifier"]).map((token) => {
            return token.type;
        })).toEqual(["identifier", "operator", "identifier"]);
    });
});
