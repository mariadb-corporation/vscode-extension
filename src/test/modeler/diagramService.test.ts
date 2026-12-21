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

import type { IMariaDbApi, IStatementResult } from "../../mcp/types.js";
import {
    diagramsViewOf,
    hasDiagrams,
    hasDiagramsSql,
    listDiagramsSql,
    readDiagramsSql,
} from "../../modeler/diagramQueries.js";
import {
    DIAGRAM_SESSION,
    DiagramService,
} from "../../modeler/diagramService.js";
import {
    CATALOG_FORMAT,
    DIAGRAM_FORMAT,
    SCHEMA_DEFINITION_FORMAT,
} from "../../modeler/modelFormat.js";
import type { IActionRow } from "../../webview/protocol.js";

describe("the diagram queries", () => {
    it("quote the schema", () => {
        expect(listDiagramsSql("my`db", "msm_metadata")).toBe("SELECT `name` FROM "
            + "`my``db`.`msm_metadata` WHERE `format` LIKE '%diagram%'");
        expect(readDiagramsSql("x", "msm_metadata")).toBe("SELECT `name`, `format`, "
            + "`document` FROM `x`.`msm_metadata`");
        expect(hasDiagramsSql("it's")).toContain("TABLE_SCHEMA = 'it''s'");
    });

    it("read the view by the name it has: msm's old one, too", () => {
        expect(readDiagramsSql("x", "msm_schema_diagrams")).toBe("SELECT "
            + "`name`, `format`, `document` FROM `x`.`msm_schema_diagrams`");
        expect(hasDiagramsSql("x")).toContain(
            "TABLE_NAME IN ('msm_metadata', 'msm_schema_diagrams')");
    });

    it("list the diagrams alone: not the snapshot, nor the catalog", () => {
        // The filter as the server applies it: LIKE '%diagram%'.
        const like = /LIKE '%(\w+)%'/u.exec(listDiagramsSql("x", "msm_metadata"))?.[1];
        expect(like).toBe("diagram");
        const listed = (format: string): boolean => {
            return format.includes(like!);
        };
        expect(listed(DIAGRAM_FORMAT)).toBe(true);
        expect(listed(SCHEMA_DEFINITION_FORMAT)).toBe(false);
        expect(listed(CATALOG_FORMAT)).toBe(false);
    });

    it("tell a schema with the view by a row", () => {
        const named = (...names: string[]): IStatementResult => {
            return { result_sets: [{ columns: ["TABLE_NAME"],
                rows: names.map((name) => { return { TABLE_NAME: name }; }) }] };
        };
        expect(hasDiagrams(named("msm_metadata"))).toBe(true);
        expect(hasDiagrams(named("msm_schema_diagrams"))).toBe(true);
        expect(hasDiagrams(named())).toBe(false);
        expect(diagramsViewOf(named("msm_schema_diagrams")))
            .toBe("msm_schema_diagrams");
        // A sandbox can have both for a while: the new name wins.
        expect(diagramsViewOf(named("msm_schema_diagrams", "msm_metadata")))
            .toBe("msm_metadata");
        // Servers differ in the column's case.
        expect(diagramsViewOf({ result_sets: [{ columns: ["table_name"],
            rows: [{ table_name: "msm_metadata" }] }] })).toBe("msm_metadata");
        expect(() => { return hasDiagrams({ error: "denied" }); })
            .toThrow("denied");
    });
});

describe("DiagramService", () => {
    /** What `hasDiagramsSql` answers for a schema with the named views. */
    const views = (...names: string[]): IStatementResult => {
        return { result_sets: [{ columns: ["TABLE_NAME"],
            rows: names.map((name) => { return { TABLE_NAME: name }; }) }] };
    };

    /**
     * @param answer What the view's query answers.
     * @param look What the look for the view answers: the new name.
     */
    const service = (answer: IStatementResult | Error,
        look: IStatementResult | Error = views("msm_metadata")) => {
        const rows: IActionRow[] = [];
        const sessions: string[] = [];
        const statements: string[] = [];
        const api = {
            executeSql: (_id: string, sql: string) => {
                statements.push(sql);
                const reply = sql === hasDiagramsSql("world") ? look : answer;

                return reply instanceof Error
                    ? Promise.reject(reply)
                    : Promise.resolve(reply);
            },
        } as unknown as IMariaDbApi;

        return {
            rows,
            sessions,
            statements,
            service: new DiagramService({
                connect: (_uri, name) => {
                    sessions.push(name);

                    return Promise.resolve("id-1");
                },
                api: () => { return Promise.resolve(api); },
                put: (_connection, row) => { rows.push(row); },
            }),
        };
    };

    const documents: IStatementResult = {
        result_sets: [{
            columns: ["name", "format", "document"],
            rows: [{ name: "MRS", format: "mwb-diagram/1", document: "{}" }],
        }],
    };

    it("reads the rows on the Diagram session, reporting what it read",
        async () => {
            const { rows, sessions, service: diagrams } = service(documents);

            await expect(diagrams.readDiagrams("u", "world")).resolves
                .toEqual({ view: "msm_metadata", rows: [{ name: "MRS",
                    format: "mwb-diagram/1", document: "{}" }] });
            expect(sessions).toEqual([DIAGRAM_SESSION]);
            expect(rows[0]).toMatchObject({ kind: "pending",
                message: "Reading the diagrams of world…" });
            expect(rows[1]).toMatchObject({ kind: "info",
                message: "Read 1 document of world's diagrams" });
            expect(rows[1].children?.map((row) => {
                return [row.statement, row.message];
            })).toEqual([
                [hasDiagramsSql("world"), "Found world.msm_metadata"],
                [readDiagramsSql("world", "msm_metadata"), "Read 1 document of world's diagrams"],
            ]);
        });

    it("reads msm's old view where the schema has only that", async () => {
        const { statements, service: diagrams } = service(documents,
            views("msm_schema_diagrams"));

        await expect(diagrams.readDiagrams("u", "world")).resolves
            .toMatchObject({ view: "msm_schema_diagrams" });
        expect(statements).toEqual([hasDiagramsSql("world"),
            readDiagramsSql("world", "msm_schema_diagrams")]);
    });

    it("reads the new view where the schema has both", async () => {
        const { statements, service: diagrams } = service(documents,
            views("msm_schema_diagrams", "msm_metadata"));

        await expect(diagrams.listDiagrams("u", "world")).resolves
            .toEqual(["MRS"]);
        expect(statements.at(-1)).toBe(listDiagramsSql("world", "msm_metadata"));
    });

    it("says where the schema has neither view, and reads nothing",
        async () => {
            const { rows, statements, service: diagrams } = service(documents,
                views());

            await expect(diagrams.readDiagrams("u", "world")).rejects
                .toThrow("world has no msm_metadata or msm_schema_diagrams "
                    + "view.");
            expect(statements).toEqual([hasDiagramsSql("world")]);
            expect(rows[1].children?.map((row) => {
                return [row.kind, row.message];
            })).toEqual([
                ["info", "Found no view"],
                ["error", "world has no msm_metadata or msm_schema_diagrams "
                    + "view."],
            ]);
        });

    it("reports a failed query once, as an error, and throws it", async () => {
        const { rows, service: diagrams } = service({ error: "no such view" });

        await expect(diagrams.listDiagrams("u", "world")).rejects
            .toThrow("no such view");
        expect(rows.map((row) => { return row.kind; }))
            .toEqual(["pending", "error"]);
        // As every failed action shows: what was being done, the statements
        // run, the failed one last with the server's error.
        expect(rows[1]).toMatchObject({
            role: "run",
            message: "Listing the diagrams of world",
            connectionLabel: DIAGRAM_SESSION,
        });
        expect(rows[1].children?.[1]).toMatchObject({
            kind: "error",
            statement: listDiagramsSql("world", "msm_metadata"),
            message: "no such view",
        });
    });

    it("reports a call that broke off, too", async () => {
        const { rows, service: diagrams } = service(documents,
            new Error("gone"));

        await expect(diagrams.listDiagrams("u", "world")).rejects
            .toThrow("gone");
        expect(rows[1].kind).toBe("error");
        expect(rows[1].children?.[0]?.message).toBe("gone");
    });

    it("reports a session that did not open", async () => {
        const rows: IActionRow[] = [];
        const diagrams = new DiagramService({
            connect: () => { return Promise.reject(new Error("refused")); },
            api: () => { return Promise.reject(new Error("unused")); },
            put: (_connection, row) => { rows.push(row); },
        });

        await expect(diagrams.listDiagrams("u", "world")).rejects
            .toThrow("refused");
        expect(rows[1].children?.map((row) => { return row.message; }))
            .toEqual(["refused"]);
    });
});
