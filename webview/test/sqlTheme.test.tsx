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

import "./setup.js";
import { BRACKET_LEVELS, sqlColorsCss } from "../src/sqlTheme.js";

/** A root whose computed bracket colours are the ones given, by number. */
const rootWith = (colors: Record<number, string>): HTMLElement => {
    const root = document.createElement("div");
    for (const [n, color] of Object.entries(colors)) {
        root.style.setProperty(
            `--vscode-editorBracketHighlight-foreground${n}`, color);
    }
    document.body.append(root);

    return root;
};

describe("sqlColorsCss", () => {
    it("styles each class as the theme does", () => {
        const css = sqlColorsCss({
            styles: {
                keyword: { foreground: "#ff7b72" },
                quotedIdentifier: { foreground: "#ffa657",
                    fontStyle: "bold underline" },
            },
            bracketPairs: false,
            independentBracketPools: false,
        }, rootWith({}));
        expect(css).toContain(".sql-code .sql-keyword { color: #ff7b72; "
            + "font-style: normal; font-weight: normal; "
            + "text-decoration: none; }");
        expect(css).toContain(".sql-code .sql-quotedIdentifier { color: "
            + "#ffa657; font-style: normal; font-weight: bold; "
            + "text-decoration: underline; }");
        expect(css).not.toContain("sql-b-");
    });

    it("cycles the bracket colours the theme uses, by the pool asked for",
        () => {
            const root = rootWith({ 1: "#ffd700", 2: "#da70d6",
                3: "#179fff", 4: "#00000000" });
            const shared = sqlColorsCss({ styles: {}, bracketPairs: true,
                independentBracketPools: false }, root);
            expect(shared).toContain(".sql-code .sql-b-0 { color: "
                + "var(--vscode-editorBracketHighlight-foreground1); }");
            // The fourth is transparent: the fourth level is the first's.
            expect(shared).toContain(".sql-code .sql-b-3 { color: "
                + "var(--vscode-editorBracketHighlight-foreground1); }");
            expect(shared).toContain(`.sql-b-${BRACKET_LEVELS - 1} `);
            expect(shared).toContain(".sql-code .sql-b-x { color: var("
                + "--vscode-editorBracketHighlight-unexpectedBracket-"
                + "foreground); }");

            const own = sqlColorsCss({ styles: {}, bracketPairs: true,
                independentBracketPools: true }, root);
            expect(own).toContain(".sql-code .sql-bi-0 {");
            expect(own).not.toContain(".sql-code .sql-b-0 {");
        });
});
