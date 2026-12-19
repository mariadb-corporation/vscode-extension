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

/**
 * The colours of the SQL a webview shows read only: the messages that ask
 * the host for them, and the language server's semantic tokens made into
 * ranges of the text. Shared with the webviews, so free of `vscode`.
 */

import { LINE_BREAK } from "../text.js";

/**
 * The classes SQL is coloured by, each with the scope our TextMate grammar
 * (`syntaxes/`) gives such a token in an editor: the theme colours a class
 * as it colours that scope, so a dialog's SQL looks like the editor's.
 */
export const SQL_TOKEN_SCOPES = {
    keyword: "keyword.other.reserved.sql",
    constant: "constant.language.sql",
    annotation: "storage.modifier.annotation.rest.sql",
    identifier: "entity.name.identifier.sql",
    quotedIdentifier: "entity.name.identifier.quoted.sql",
    string: "string.quoted.single.sql",
    doubleString: "string.quoted.double.sql",
    number: "constant.numeric.integer.sql",
    lineComment: "comment.line.double-dash.sql",
    blockComment: "comment.block.sql",
    function: "support.function.sql",
    userVariable: "variable.language.user.sql",
    systemVariable: "variable.language.system.sql",
    parameter: "variable.parameter.placeholder.sql",
    operator: "keyword.operator.sql",
    restPath: "string.unquoted.path.rest.sql",
} as const;

/** A class SQL is coloured by. */
export type SqlTokenClass = keyof typeof SQL_TOKEN_SCOPES;

/** The words the grammar gives `constant.language`, not `keyword`. */
const CONSTANTS = new Set(["NULL", "TRUE", "FALSE", "UNKNOWN"]);

/**
 * @param type A token type of the server's legend.
 * @param text The token's text.
 * @param functions The grammar's function names, upper case: a name before
 *                  `(` that is not one (`VARCHAR(`) is a keyword there.
 * @param keywords The grammar's keywords, upper case: a name before `(`
 *                 that is neither (`my_func(`) is an identifier there.
 *
 * @returns The class the grammar's scope for it comes to; undefined for a
 *          type with none.
 */
export const classify = (type: string, text: string,
    functions?: ReadonlySet<string>,
    keywords?: ReadonlySet<string>): SqlTokenClass | undefined => {
    switch (type) {
        case "function": {
            const name = text.toUpperCase();
            if (functions === undefined || functions.has(name)) {
                return "function";
            }

            return keywords === undefined || keywords.has(name)
                ? "keyword" : text.startsWith("`") ? "quotedIdentifier"
                : "identifier";
        }
        case "keyword":
            return text.startsWith("@") ? "annotation"
                : CONSTANTS.has(text.toUpperCase()) ? "constant" : "keyword";
        case "identifier":
            return text.startsWith("`") ? "quotedIdentifier" : "identifier";
        case "string":
            return text.startsWith("\"") ? "doubleString" : "string";
        case "comment":
            return text.startsWith("/*") ? "blockComment" : "lineComment";
        case "variable":
            return text.startsWith("@@") ? "systemVariable" : "userVariable";
        case "number":
        case "parameter":
        case "operator":
            return type;
        default:
            return undefined;
    }
};

/** One coloured stretch of a text. */
export interface ISqlToken {
    /** Where it starts: a UTF-16 offset into the text. */
    start: number;
    /** Its length, in UTF-16 code units. */
    length: number;
    /** What it is coloured as. */
    type: SqlTokenClass;
}

/** A class's colour and font style, as the theme gives its scope. */
export interface ISqlTokenStyle {
    /** A CSS colour; none where the theme gives the scope none. */
    foreground?: string;
    /** TextMate's: `italic`, `bold`, `underline`, `strikethrough`, spaced. */
    fontStyle?: string;
}

/** How the theme colours SQL. */
export interface ISqlColors {
    /** By class; a class the theme does not colour is left out. */
    styles: Partial<Record<SqlTokenClass, ISqlTokenStyle>>;
    /** Whether brackets are coloured by depth, as the editor does. */
    bracketPairs: boolean;
    /** Each kind of bracket counts its own depth. */
    independentBracketPools: boolean;
}

/** Webview to host: colour this SQL. */
export interface IHighlightSqlMessage {
    type: "highlightSql";
    /** Pairs the answer with the request. */
    id: number;
    sql: string;
    /**
     * The page has no theme colours yet (its first request, or the first
     * since it was loaded again): the answer brings them.
     */
    colors?: boolean;
}

/**
 * Host to webview: the SQL's tokens, none where there are none to give;
 * with the theme's colours where the request asked for them, so a page has
 * them before it shows any.
 */
export interface ISqlTokensMessage {
    type: "sqlTokens";
    id: number;
    tokens: ISqlToken[];
    colors?: ISqlColors;
}

/** Host to webview: the theme, or how it colours SQL, changed. */
export interface ISqlColorsMessage {
    type: "sqlColors";
    colors: ISqlColors;
}

/**
 * @param text A text.
 *
 * @returns Where each of its lines starts, as LSP counts lines: a break is
 *          `\r\n`, `\n` or a lone `\r`.
 */
const lineStarts = (text: string): number[] => {
    const starts = [0];
    for (const match of text.matchAll(new RegExp(LINE_BREAK, "gu"))) {
        starts.push(match.index + match[0].length);
    }

    return starts;
};

/**
 * @param text The text the tokens are of.
 * @param data The tokens, encoded as `textDocument/semanticTokens/full`
 *             answers them: five numbers each, the line and start relative
 *             to the token before.
 * @param types The legend's token types, by index.
 * @param functions The grammar's function names, upper case.
 * @param keywords The grammar's keywords, upper case.
 *
 * @returns The tokens as ranges of the text, in order, classed as the
 *          grammar would class them. A token of a type the legend lacks,
 *          of a type with no class, or outside the text, is left out.
 */
export const decodeSemanticTokens = (
    text: string,
    data: readonly number[],
    types: readonly string[],
    functions?: ReadonlySet<string>,
    keywords?: ReadonlySet<string>,
): ISqlToken[] => {
    const starts = lineStarts(text);
    const tokens: ISqlToken[] = [];
    let line = 0;
    let character = 0;
    for (let i = 0; i + 4 < data.length; i += 5) {
        const deltaLine = data[i];
        line += deltaLine;
        character = deltaLine === 0 ? character + data[i + 1] : data[i + 1];
        const lineStart = starts[line];
        const name = types[data[i + 3]];
        if (lineStart === undefined || name === undefined) {
            continue;
        }
        const start = lineStart + character;
        const length = Math.min(data[i + 2], text.length - start);
        const type = classify(name, text.slice(start, start + length),
            functions, keywords);
        if (length > 0 && type !== undefined) {
            tokens.push({ start, length, type });
        }
    }

    return restPaths(text, tokens);
};

/**
 * @param text The text the tokens are of.
 * @param tokens Its tokens, in order.
 *
 * @returns Them with each REST path, a `/` and a name run together any
 *          number of times (`/service/schema`), made one token, as the
 *          grammar scopes it; the server gives the `/` and the name each
 *          a token of its own.
 */
const restPaths = (text: string, tokens: ISqlToken[]): ISqlToken[] => {
    const isSlash = (token: ISqlToken | undefined): boolean => {
        return token?.type === "operator" && token.length === 1
            && text[token.start] === "/";
    };
    // As the grammar: a path follows a blank or the text's start, so
    // `a/b` stays a division.
    const startsPath = (token: ISqlToken): boolean => {
        return token.start === 0 || /\s/u.test(text[token.start - 1]);
    };
    const out: ISqlToken[] = [];
    for (let i = 0; i < tokens.length; i++) {
        let end = i;
        while (startsPath(tokens[i]) && isSlash(tokens[end])
            && tokens[end + 1]?.type === "identifier"
            && tokens[end + 1].start === tokens[end].start + 1
            && (end === i
                || tokens[end].start === tokens[end - 1].start
                    + tokens[end - 1].length)) {
            end += 2;
        }
        if (end === i) {
            out.push(tokens[i]);
            continue;
        }
        const last = tokens[end - 1];
        out.push({ start: tokens[i].start, type: "restPath",
            length: last.start + last.length - tokens[i].start });
        i = end - 1;
    }

    return out;
};
