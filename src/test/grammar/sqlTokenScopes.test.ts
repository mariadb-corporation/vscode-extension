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

import { tokenize } from "./tokenize.js";
import {
    SQL_TOKEN_SCOPES,
    type SqlTokenClass,
} from "../../webview/sqlTokens.js";

/** For each class: SQL, and the text of a token the grammar scopes so. */
const SAMPLES: Record<SqlTokenClass, [string, string]> = {
    keyword: ["SELECT 1", "SELECT"],
    constant: ["SELECT TRUE", "TRUE"],
    annotation: ["CREATE REST VIEW /v ON SERVICE /s AS t @INSERT { id: id }",
        "@INSERT"],
    identifier: ["SELECT a FROM t", "a"],
    quotedIdentifier: ["SELECT `a` FROM t", "a"],
    string: ["SELECT 'a'", "a"],
    doubleString: ["SELECT \"a\"", "a"],
    number: ["SELECT 1", "1"],
    lineComment: ["-- c", "-- c"],
    blockComment: ["/* c */", " c "],
    function: ["SELECT NOW()", "NOW"],
    userVariable: ["SELECT @v", "@v"],
    systemVariable: ["SELECT @@v", "@@v"],
    parameter: ["SELECT ?", "?"],
    operator: ["SELECT 1 = 1", "="],
    restPath: ["CREATE REST SERVICE /s/d", "/s/d"],
};

/**
 * @param sql One line of SQL.
 * @param text A token's text.
 *
 * @returns The scopes the grammar gives that token.
 */
const scopesOfToken = async (sql: string, text: string): Promise<string[]> => {
    const [tokens] = await tokenize(sql);

    return tokens.find((token) => { return token.text === text; })?.scopes
        ?? [];
};

describe("SQL_TOKEN_SCOPES", () => {
    it.each(Object.entries(SAMPLES))(
        "names the scope the grammar gives a %s", async (type, [sql, text]) => {
            const scope = SQL_TOKEN_SCOPES[type as SqlTokenClass];
            // The same scope, or one the grammar refines it to
            // (`keyword.operator.comparison.sql`).
            const stem = scope.replace(/\.sql$/u, "");
            expect(await scopesOfToken(sql, text)).toSatisfy(
                (scopes: string[]) => {
                    return scopes.some((each) => {
                        return each === scope || each.startsWith(`${stem}.`);
                    });
                });
        });

    it("agrees with the grammar on which keywords are constants", async () => {
        for (const word of ["NULL", "TRUE", "FALSE", "UNKNOWN"]) {
            expect((await scopesOfToken(`SELECT ${word}`, word))
                .some((each) => { return each.startsWith("constant.language"); }))
                .toBe(true);
        }
    });
});
