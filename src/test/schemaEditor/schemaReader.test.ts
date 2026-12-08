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
    COLLATIONS_SQL,
    collationChoicesOf,
    readSchema,
    schemataSql,
    SERVER_DEFAULTS_SQL,
} from "../../schemaEditor/schemaReader.js";

type Row = Record<string, unknown>;

/**
 * @param schemata The rows `information_schema.SCHEMATA` answers with.
 *
 * @returns A query over a fake server, and what it was asked.
 */
const serverOf = (schemata: Row[]): {
    query(sql: string): Promise<Row[]>;
    asked: string[];
} => {
    const asked: string[] = [];

    return {
        asked,
        query: (sql) => {
            asked.push(sql);
            if (sql === COLLATIONS_SQL) {
                return Promise.resolve([
                    { COLLATION_NAME: "uca1400_ai_ci",
                        CHARACTER_SET_NAME: "utf8mb4",
                        FULL_COLLATION_NAME: "utf8mb4_uca1400_ai_ci" },
                    { COLLATION_NAME: "latin1_swedish_ci",
                        CHARACTER_SET_NAME: "latin1",
                        FULL_COLLATION_NAME: "latin1_swedish_ci" },
                ]);
            }
            if (sql === SERVER_DEFAULTS_SQL) {
                return Promise.resolve([{ charset: "utf8mb4",
                    collation: "utf8mb4_uca1400_ai_ci" }]);
            }

            return Promise.resolve(schemata);
        },
    };
};

describe("readSchema", () => {
    it("reads a schema's attributes, its comment where the server has one",
        async () => {
            const server = serverOf([{ SCHEMA_NAME: "world",
                DEFAULT_CHARACTER_SET_NAME: "latin1",
                DEFAULT_COLLATION_NAME: "latin1_swedish_ci",
                SCHEMA_COMMENT: "Countries" }]);

            expect(await readSchema(server.query, "world")).toEqual({
                original: { name: "world", charset: "latin1",
                    collation: "latin1_swedish_ci", comment: "Countries" },
                collations: [
                    { charset: "latin1", collation: "latin1_swedish_ci" },
                    { charset: "utf8mb4",
                        collation: "utf8mb4_uca1400_ai_ci" },
                ],
                serverCharset: "utf8mb4",
                serverCollation: "utf8mb4_uca1400_ai_ci",
                commentSupported: true,
            });
            expect(server.asked).toContain(schemataSql("world"));
        });

    it("reads no schema for a new one, only what the server can do",
        async () => {
            // MySQL: lower case is not it, but no SCHEMA_COMMENT is.
            const server = serverOf([{ SCHEMA_NAME: "information_schema",
                DEFAULT_CHARACTER_SET_NAME: "utf8mb3",
                DEFAULT_COLLATION_NAME: "utf8mb3_general_ci" }]);

            const reading = await readSchema(server.query);

            expect(reading.original).toBeUndefined();
            expect(reading.commentSupported).toBe(false);
            expect(server.asked).toContain(schemataSql("information_schema"));
        });

    it("rejects where the schema is gone", async () => {
        await expect(readSchema(serverOf([]).query, "gone")).rejects.toThrow(
            "The schema `gone` is not on the server");
    });

    it("quotes the schema's name as a string", () => {
        expect(schemataSql("it's")).toContain("SCHEMA_NAME = 'it''s'");
    });
});

describe("collationChoicesOf", () => {
    it("falls back to the collation's own name, and skips rows without "
        + "a character set", () => {
        expect(collationChoicesOf([
            { collation_name: "utf8mb4_bin", character_set_name: "utf8mb4" },
            { COLLATION_NAME: "uca1400_ai_ci", CHARACTER_SET_NAME: null },
        ])).toEqual([{ charset: "utf8mb4", collation: "utf8mb4_bin" }]);
    });
});
