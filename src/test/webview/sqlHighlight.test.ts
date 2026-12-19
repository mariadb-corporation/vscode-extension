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

import type * as vscode from "vscode";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
    fireColorThemeChange,
    fireConfigurationChange,
    MockWebview,
    resetVscodeMock,
} from "../mocks/vscode.js";
import type { ISqlColors, ISqlToken } from "../../webview/sqlTokens.js";
import {
    serveSqlHighlight,
    setSqlHighlighter,
    watchSqlColors,
} from "../../webview/sqlHighlight.js";

const asWebview = (webview: MockWebview): vscode.Webview => {
    return webview as unknown as vscode.Webview;
};

afterEach(() => {
    setSqlHighlighter(undefined);
});

describe("serveSqlHighlight", () => {
    it("answers a webview's request with the highlighter's tokens",
        async () => {
            const tokens: ISqlToken[] = [
                { start: 0, length: 6, type: "keyword" }];
            const highlight = vi.fn(() => { return Promise.resolve(tokens); });
            setSqlHighlighter(highlight);
            const webview = new MockWebview();
            serveSqlHighlight(asWebview(webview));

            webview.receive({ type: "ready" });
            webview.receive({ type: "highlightSql", id: 7, sql: "SELECT 1;" });
            await vi.waitFor(() => { expect(webview.posted).toHaveLength(1); });

            expect(highlight).toHaveBeenCalledTimes(1);
            expect(webview.posted).toEqual([
                { type: "sqlTokens", id: 7, tokens },
            ]);
        });

    it("answers with no tokens before there is a highlighter", async () => {
        const webview = new MockWebview();
        const serving = serveSqlHighlight(asWebview(webview));
        webview.receive({ type: "highlightSql", id: 1, sql: "SELECT 1;" });
        await vi.waitFor(() => { expect(webview.posted).toHaveLength(1); });
        expect(webview.posted).toEqual([
            { type: "sqlTokens", id: 1, tokens: [] },
        ]);

        serving.dispose();
        webview.receive({ type: "highlightSql", id: 2, sql: "SELECT 2;" });
        await Promise.resolve();
        expect(webview.posted).toHaveLength(1);
    });

    it("sends the theme's colours with the tokens, and on every change",
        async () => {
            resetVscodeMock();
            let keyword = "#ff7b72";
            const read = vi.fn((): Promise<ISqlColors> => {
                return Promise.resolve({
                    styles: { keyword: { foreground: keyword } },
                    bracketPairs: true, independentBracketPools: false,
                });
            });
            const watching = watchSqlColors(read, ["workbench.colorTheme"]);
            const webview = new MockWebview();
            const gone = new MockWebview();
            serveSqlHighlight(asWebview(webview));
            serveSqlHighlight(asWebview(gone)).dispose();

            webview.receive({ type: "highlightSql", id: 3, sql: "SELECT 1;",
                colors: true });
            await vi.waitFor(() => { expect(webview.posted).toHaveLength(1); });
            expect(webview.posted[0]).toMatchObject({ type: "sqlTokens",
                colors: { styles: { keyword: { foreground: "#ff7b72" } } } });

            // Read once, and sent where the page asks, until the theme
            // changes.
            webview.receive({ type: "highlightSql", id: 4, sql: "SELECT 2;" });
            await vi.waitFor(() => { expect(webview.posted).toHaveLength(2); });
            expect(read).toHaveBeenCalledTimes(1);
            expect(webview.posted[1]).not.toHaveProperty("colors");

            // The page loaded again, as a tab brought back to the front.
            webview.receive({ type: "highlightSql", id: 5, sql: "SELECT 3;",
                colors: true });
            await vi.waitFor(() => { expect(webview.posted).toHaveLength(3); });
            expect(read).toHaveBeenCalledTimes(1);
            expect(webview.posted[2]).toHaveProperty("colors");

            keyword = "#569cd6";
            fireColorThemeChange();
            await vi.waitFor(() => { expect(webview.posted).toHaveLength(4); });
            expect(webview.posted[3]).toEqual({ type: "sqlColors", colors: {
                styles: { keyword: { foreground: "#569cd6" } },
                bracketPairs: true, independentBracketPools: false } });
            fireConfigurationChange("workbench.colorTheme");
            await vi.waitFor(() => { expect(webview.posted).toHaveLength(5); });
            expect(gone.posted).toEqual([]);

            watching.dispose();
        });
});
