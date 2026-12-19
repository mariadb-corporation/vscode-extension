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

import { createContext, type JSX } from "preact";
import { useContext, useEffect, useMemo, useState } from "preact/hooks";

import type {
    ISqlColorsMessage,
    ISqlToken,
    ISqlTokensMessage,
} from "../../src/webview/sqlTokens.js";
import { applySqlColors, BRACKET_LEVELS } from "./sqlTheme.js";
import { post } from "./vscodeApi.js";
import "./sqlCode.css";

/** How long the SQL has to stay the same before its colours are asked for. */
export const HIGHLIGHT_DELAY_MS = 150;

/** The longest text coloured, in UTF-16 code units; a longer one stays plain. */
export const HIGHLIGHT_MAX_LENGTH = 100_000;

/** The most texts whose colours are kept, so a preview shown again is at once. */
const CACHE_SIZE = 50;

/** Colours SQL: its tokens, none where there are none to give. */
export type SqlHighlight = (sql: string) => Promise<ISqlToken[]>;

/** Request id -> what waits for its answer. */
const waiting = new Map<number, (tokens: ISqlToken[]) => void>();
let nextId = 1;

/** Whether the page has the theme's colours: until then, each request asks. */
let themed = false;

/**
 * Asks the webview's host for a text's colours: the language server's
 * tokens, through `serveSqlHighlight`.
 *
 * @param sql The SQL.
 *
 * @returns Its tokens.
 */
export const hostHighlight: SqlHighlight = (sql) => {
    if (nextId === 1) {
        window.addEventListener("message",
            (event: MessageEvent<Partial<ISqlTokensMessage
                | ISqlColorsMessage>>) => {
                const { data } = event;
                if (data?.colors !== undefined
                    && (data.type === "sqlTokens" || data.type === "sqlColors")) {
                    applySqlColors(data.colors);
                    themed = true;
                }
                if (data?.type === "sqlTokens" && data.id !== undefined) {
                    waiting.get(data.id)?.(data.tokens ?? []);
                    waiting.delete(data.id);
                }
            });
    }
    const id = nextId++;

    return new Promise((resolve) => {
        waiting.set(id, resolve);
        post({ type: "highlightSql", id, sql,
            ...themed ? {} : { colors: true } });
    });
};

/**
 * Where SqlCode gets its colours: the host by default; null where the
 * page cannot ask (a notebook's output), which leaves the SQL plain.
 */
export const SqlHighlightContext =
    createContext<SqlHighlight | null>(hostHighlight);

/** Text -> its tokens, asked for or answered; oldest first. */
const cache = new Map<string, Promise<ISqlToken[]>>();

/** Text -> its tokens, once answered. */
const answered = new Map<string, ISqlToken[]>();

/**
 * @param sql A text.
 * @param highlight What colours it.
 *
 * @returns Its tokens: one request however many ask for the same text.
 */
const tokensOf = (sql: string, highlight: SqlHighlight):
    Promise<ISqlToken[]> => {
    let tokens = cache.get(sql);
    if (tokens === undefined) {
        tokens = highlight(sql).then((given) => {
            if (given.length > 0) {
                answered.set(sql, given);
            } else if (cache.get(sql) === tokens) {
                // No server yet, or one that could not colour it: asked
                // again once shown again, as a server may be there by then.
                cache.delete(sql);
            }

            return given;
        });
        cache.set(sql, tokens);
        if (cache.size > CACHE_SIZE) {
            const oldest = cache.keys().next().value as string;
            cache.delete(oldest);
            answered.delete(oldest);
        }
    }

    return tokens;
};

/** Each bracket, by the opening bracket of its kind. */
const BRACKET_KIND: Record<string, string> = {
    "(": "(", ")": "(", "[": "[", "]": "[", "{": "{", "}": "{",
};

/**
 * The depth of the brackets read so far, as the editor counts it for
 * its bracket pair colors: across every kind (`all`), and for each kind
 * on its own, which `independentColorPoolPerBracketType` uses.
 */
interface IBracketDepth {
    all: number;
    own: Record<string, number>;
}

/**
 * @param bracket A bracket.
 * @param depth The depth before it; moved past it.
 *
 * @returns Its classes: the depth its pair sits at, in both pools; or
 *          that it closes nothing.
 */
const bracketClass = (bracket: string, depth: IBracketDepth): string => {
    const kind = BRACKET_KIND[bracket];
    const opens = kind === bracket;
    // `all` is the sum of the kinds' own depths: none open, none overall.
    if (!opens && !depth.own[kind]) {
        return "sql-b-x";
    }
    const step = opens ? 0 : -1;
    const own = (depth.own[kind] ?? 0) + step;
    const all = depth.all + step;
    depth.own[kind] = own + (opens ? 1 : 0);
    depth.all = all + (opens ? 1 : 0);

    return `sql-b-${all % BRACKET_LEVELS} sql-bi-${own % BRACKET_LEVELS}`;
};

/**
 * @param sql A text.
 * @param tokens Its tokens, in order.
 *
 * @returns The text as plain strings and coloured spans: the tokens, and
 *          the brackets between them (and those the server calls
 *          operators), each with its depth.
 */
const segments = (sql: string, tokens: readonly ISqlToken[]):
    Array<string | JSX.Element> => {
    const parts: Array<string | JSX.Element> = [];
    const depth: IBracketDepth = { all: 0, own: {} };
    const plain = (from: number, to: number): void => {
        let at = from;
        for (let i = from; i < to; i++) {
            const char = sql[i];
            if (BRACKET_KIND[char] === undefined) {
                continue;
            }
            if (i > at) {
                parts.push(sql.slice(at, i));
            }
            parts.push(<span key={i} class={bracketClass(char, depth)}>
                {char}</span>);
            at = i + 1;
        }
        if (at < to) {
            parts.push(sql.slice(at, to));
        }
    };
    let at = 0;
    for (const token of tokens) {
        if (token.start < at) {
            continue;
        }
        plain(at, token.start);
        const end = token.start + token.length;
        if (token.type === "operator" && token.length === 1
            && BRACKET_KIND[sql[token.start]] !== undefined) {
            plain(token.start, end);
        } else {
            parts.push(<span key={token.start} class={`sql-${token.type}`}>
                {sql.slice(token.start, end)}</span>);
        }
        at = end;
    }
    plain(at, sql.length);

    return parts;
};

interface ISqlCodeProperties {
    /** The SQL to show. */
    sql: string;
    /** The element's class, for its place's own layout. */
    class?: string;
    /** A `<code>` where a `<pre>` may not go: in a button, say. */
    inline?: boolean;
}

/**
 * SQL shown read only, coloured by the language server. The text shows
 * at once; its colours follow once the server answered, and never where
 * there is no server.
 *
 * @param props The SQL.
 *
 * @returns The rendered code.
 */
export const SqlCode = (props: ISqlCodeProperties): JSX.Element => {
    const { sql } = props;
    const highlight = useContext(SqlHighlightContext);
    // Its own answer, kept: the shared cache may drop the text while it is
    // still on show, and the effect would not ask for it again.
    const [own, setOwn] = useState<{ sql: string; tokens: ISqlToken[] }>();

    useEffect(() => {
        if (highlight === null || sql === "" || answered.has(sql)
            || sql.length > HIGHLIGHT_MAX_LENGTH) {
            return;
        }
        // A stale answer is kept by its text: the text shown reads its own.
        const timer = setTimeout(() => {
            void tokensOf(sql, highlight).then((given) => {
                setOwn({ sql, tokens: given });
            });
        }, HIGHLIGHT_DELAY_MS);

        return () => { clearTimeout(timer); };
    }, [sql, highlight]);

    const kept = own?.sql === sql && own.tokens.length > 0
        ? own.tokens : undefined;
    const tokens = answered.get(sql) ?? kept;
    // Where no colours can come, not even the brackets get any.
    const plain = highlight === null || sql.length > HIGHLIGHT_MAX_LENGTH;
    const parts = useMemo(() => {
        return plain ? [sql] : segments(sql, tokens ?? []);
    }, [sql, tokens, plain]);
    const Tag = props.inline === true ? "code" : "pre";

    return (
        <Tag class={props.class === undefined ? "sql-code"
            : `sql-code ${props.class}`}>{parts}</Tag>
    );
};
