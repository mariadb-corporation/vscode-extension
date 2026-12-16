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

import { beforeEach, describe, expect, it } from "vitest";

import type { IMsmApi, IMsmReferenceImported } from "../../mcp/msmApi.js";
import {
    importableSchemas,
    importedCounts,
    MSM_REFERENCE_COMMANDS,
    ReferenceImport,
} from "../../msm/referenceImport.js";
import {
    informationMessages,
    quickPickAnswers,
    quickPickCalls,
    registeredCommands,
    resetVscodeMock,
    setWarningMessageAnswer,
    warningMessageCalls,
    warningMessages,
} from "../mocks/vscode.js";
import type { IActionRow } from "../../webview/protocol.js";

const PROJECT = "/work/shop.msm.project";
const LOCAL = { uri: "mariadb://root@localhost:3306", caption: "local" };

const SCHEMA_ROW = { kind: "schema", projectPath: PROJECT, schema: "shop",
    snapshot: true };
const STORED_ROW = { ...SCHEMA_ROW, schema: "sakila",
    referenced: { name: "sakila", origin: "file", tables: 2,
        current: true } };

describe("ReferenceImport", () => {
    let calls: unknown[][];
    let rows: IActionRow[];
    let imported: string[];
    let answer: IMsmReferenceImported;

    const run = async (id: string, row: unknown): Promise<void> => {
        await registeredCommands.get(id)!(row);
    };

    beforeEach(() => {
        resetVscodeMock();
        calls = [];
        rows = [];
        imported = [];
        answer = { schema: "sakila", file: "references/sakila.sql",
            dependencyAdded: true, tables: 2, sequences: 1, views: 0,
            files: [], warnings: [] };
        new ReferenceImport({
            msmApi: () => {
                return Promise.resolve({
                    importSchemaReference: (...args: unknown[]) => {
                        calls.push(["import", ...args]);

                        return Promise.resolve(answer);
                    },
                } as unknown as IMsmApi);
            },
            connections: () => { return Promise.resolve([LOCAL]); },
            connect: (uri) => {
                calls.push(["connect", uri]);

                return Promise.resolve("id-1");
            },
            schemas: () => {
                return Promise.resolve(["hr", "sakila", "Shop", "world"]);
            },
            referencedSchemas: () => {
                return Promise.resolve([{ name: "HR", origin: "project" },
                    { name: "World", origin: "file" }]);
            },
            put: (_connection, row) => { rows.push(row); },
            showActions: () => { /* not looked at */ },
            imported: (projectPath) => {
                imported.push(projectPath);

                return Promise.resolve();
            },
            log: () => { /* not looked at */ },
        }).register();
    });

    it("stores a schema of a server picked, neither the project's own nor "
        + "a linked one, as an action", async () => {
        quickPickAnswers.push("local", "sakila");
        await run(MSM_REFERENCE_COMMANDS.import, SCHEMA_ROW);

        expect(quickPickCalls[1]!.map((item) => { return item.label; }))
            .toEqual(["sakila", "world"]);
        expect(calls).toEqual([["connect", LOCAL.uri],
            ["import", "id-1", PROJECT, "sakila"]]);
        expect(imported).toEqual([PROJECT]);
        expect(informationMessages).toEqual([
            "Stored 2 tables and 1 sequence of sakila, now a dependency of "
                + "the project."]);
        // Its row says what was stored.
        expect(rows.at(-1)).toMatchObject({ kind: "info",
            statement: "2 tables and 1 sequence",
            message: "Stored the schema sakila of local as a reference" });
    });

    it("asks first where the schema picked is stored already, as a refresh "
        + "does", async () => {
        quickPickAnswers.push("local", "world");
        await run(MSM_REFERENCE_COMMANDS.import, SCHEMA_ROW);
        expect(warningMessages[0]).toMatch(/Refresh the stored reference World/u);
        expect(calls).toEqual([["connect", LOCAL.uri]]);

        quickPickAnswers.push("local", "world");
        setWarningMessageAnswer("Refresh");
        await run(MSM_REFERENCE_COMMANDS.import, SCHEMA_ROW);
        expect(calls.at(-1)).toEqual(["import", "id-1", PROJECT, "world"]);
    });

    it("refreshes a stored reference only once the user agreed to lose "
        + "its hand edits, and says what msm warned of", async () => {
        quickPickAnswers.push("local");
        await run(MSM_REFERENCE_COMMANDS.refresh, STORED_ROW);
        expect(warningMessages[0]).toMatch(/Refresh the stored reference/u);
        expect(calls).toEqual([]);

        answer = { ...answer, dependencyAdded: false,
            warnings: ["`film.fk` points at `hr`; left out."] };
        quickPickAnswers.push("local");
        setWarningMessageAnswer("Refresh");
        await run(MSM_REFERENCE_COMMANDS.refresh, STORED_ROW);
        expect(calls).toEqual([["connect", LOCAL.uri],
            ["import", "id-1", PROJECT, "sakila"]]);
        expect(warningMessageCalls.at(-1)!.message).toBe("Stored 2 tables and "
            + "1 sequence of sakila. `film.fk` points at `hr`; left out.");
    });

    it("does nothing on rows it is not for, nor where the pick is "
        + "cancelled", async () => {
        await run(MSM_REFERENCE_COMMANDS.refresh, SCHEMA_ROW);
        await run(MSM_REFERENCE_COMMANDS.refresh, { ...STORED_ROW,
            referenced: { ...STORED_ROW.referenced, origin: "project" } });
        await run(MSM_REFERENCE_COMMANDS.import, SCHEMA_ROW);

        expect(calls).toEqual([]);
    });
});

describe("what references are stored of", () => {
    it("leaves out the project's own schema and linked ones, any case",
        () => {
            expect(importableSchemas(["a", "SHOP", "Hr", "b"], "shop", ["hr"]))
                .toEqual(["a", "b"]);
        });

    it("counts what msm stored in words", () => {
        const counts = { schema: "s", file: "", dependencyAdded: false,
            files: [], warnings: [] };
        expect(importedCounts({ ...counts, tables: 1, sequences: 0,
            views: 0 })).toBe("1 table");
        expect(importedCounts({ ...counts, tables: 3, sequences: 2,
            views: 1 })).toBe("3 tables, 2 sequences and 1 view");
        expect(importedCounts({ ...counts, tables: 0, sequences: 0,
            views: 0 })).toBe("no objects");
    });
});
