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

import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { posted } from "./setup.js";
import {
    HIGHLIGHT_DELAY_MS,
    HIGHLIGHT_MAX_LENGTH,
    SqlCode,
    SqlHighlightContext,
} from "../src/SqlCode.js";

let host: HTMLDivElement;

beforeEach(() => {
    vi.useFakeTimers();
    posted.length = 0;
    document.body.innerHTML = "";
    host = document.createElement("div");
    document.body.append(host);
});

afterEach(() => {
    vi.useRealTimers();
});

/** The highlightSql requests posted so far. */
const requests = (): Array<{ id: number; sql: string }> => {
    return posted.filter((message) => {
        return message.type === "highlightSql";
    }) as unknown as Array<{ id: number; sql: string }>;
};

/** The extension's answer to a request. */
const answer = async (id: number,
    tokens: Array<{ start: number; length: number; type: string }>,
): Promise<void> => {
    await act(async () => {
        window.dispatchEvent(new MessageEvent("message",
            { data: { type: "sqlTokens", id, tokens } }));
        await Promise.resolve();
    });
};

const show = (sql: string, inline = false): void => {
    act(() => {
        render(<SqlCode sql={sql} class="sql" inline={inline} />, host);
    });
};

describe("SqlCode", () => {
    it("shows the text at once and colours it once the answer came",
        async () => {
            show("SELECT 'a';");
            expect(host.querySelector("pre.sql-code.sql")?.textContent)
                .toBe("SELECT 'a';");
            expect(host.querySelector("span")).toBeNull();
            // Asked for only once the text stayed the same a moment.
            expect(requests()).toEqual([]);
            act(() => { vi.advanceTimersByTime(HIGHLIGHT_DELAY_MS); });
            const [request] = requests();
            expect(request.sql).toBe("SELECT 'a';");

            await answer(request.id, [
                { start: 0, length: 6, type: "keyword" },
                { start: 7, length: 3, type: "string" },
            ]);
            const spans = [...host.querySelectorAll("span")].map((span) => {
                return `${span.className}:${span.textContent}`;
            });
            expect(spans).toEqual(["sql-keyword:SELECT", "sql-string:'a'"]);
            expect(host.textContent).toBe("SELECT 'a';");
        });

    it("asks no more for a text it coloured before", () => {
        // Answered in the test before.
        show("SELECT 'a';", true);
        expect(host.querySelectorAll("code.sql-code span")).toHaveLength(2);
        act(() => { vi.advanceTimersByTime(HIGHLIGHT_DELAY_MS); });
        expect(requests()).toEqual([]);
    });

    it("drops an answer for a text no longer shown", async () => {
        show("SELECT 1;");
        act(() => { vi.advanceTimersByTime(HIGHLIGHT_DELAY_MS); });
        const [first] = requests();
        show("SELECT 2;");
        await answer(first.id, [{ start: 0, length: 6, type: "keyword" }]);
        expect(host.textContent).toBe("SELECT 2;");
        expect(host.querySelector("span")).toBeNull();
    });

    it("asks once for a text shown twice", () => {
        act(() => {
            render(<>
                <SqlCode sql="SELECT 4;" />
                <SqlCode sql="SELECT 4;" />
            </>, host);
        });
        act(() => { vi.advanceTimersByTime(HIGHLIGHT_DELAY_MS); });
        expect(requests()).toHaveLength(1);
    });

    it("asks nothing for a text too long, or where it cannot ask", () => {
        show(`SELECT '${"x".repeat(HIGHLIGHT_MAX_LENGTH)}';`);
        act(() => {
            render(<SqlHighlightContext.Provider value={null}>
                <SqlCode sql="SELECT 5;" />
            </SqlHighlightContext.Provider>, host);
        });
        act(() => { vi.advanceTimersByTime(HIGHLIGHT_DELAY_MS); });
        expect(requests()).toEqual([]);
        expect(host.textContent).toBe("SELECT 5;");
    });

    it("stays plain when there are no colours to give", async () => {
        show("SELECT 3;");
        act(() => { vi.advanceTimersByTime(HIGHLIGHT_DELAY_MS); });
        await answer(requests()[0].id, []);
        expect(host.querySelector("span")).toBeNull();
        expect(host.textContent).toBe("SELECT 3;");

        // Asked again when shown again: a server may have come up since.
        act(() => { render(null, host); });
        show("SELECT 3;");
        act(() => { vi.advanceTimersByTime(HIGHLIGHT_DELAY_MS); });
        expect(requests()).toHaveLength(2);
    });

    it("colours brackets by depth, between and in the tokens", () => {
        show("((a) [b]) )");
        const classes = [...host.querySelectorAll("span")].map((span) => {
            return `${span.textContent}:${span.className}`;
        });
        expect(classes).toEqual([
            "(:sql-b-0 sql-bi-0", "(:sql-b-1 sql-bi-1", "):sql-b-1 sql-bi-1",
            "[:sql-b-1 sql-bi-0", "]:sql-b-1 sql-bi-0", "):sql-b-0 sql-bi-0",
            "):sql-b-x",
        ]);
    });

    it("takes the theme's colours from either message", async () => {
        show("SELECT 6;");
        act(() => { vi.advanceTimersByTime(HIGHLIGHT_DELAY_MS); });
        await act(async () => {
            window.dispatchEvent(new MessageEvent("message", { data: {
                type: "sqlTokens", id: requests()[0].id,
                tokens: [{ start: 0, length: 6, type: "keyword" }],
                colors: { styles: { keyword: { foreground: "#ff7b72" } },
                    bracketPairs: false, independentBracketPools: false },
            } }));
            await Promise.resolve();
        });
        const sheet = (): string | null | undefined => {
            return document.head.querySelector("style[data-sql-colors]")
                ?.textContent;
        };
        expect(sheet()).toContain(".sql-keyword { color: #ff7b72;");
        expect(document.documentElement.dataset.sqlThemed).toBe("");

        // A change of theme.
        act(() => {
            window.dispatchEvent(new MessageEvent("message", { data: {
                type: "sqlColors",
                colors: { styles: { keyword: { foreground: "#569cd6" } },
                    bracketPairs: false, independentBracketPools: false },
            } }));
        });
        expect(sheet()).toContain(".sql-keyword { color: #569cd6;");
    });
});
