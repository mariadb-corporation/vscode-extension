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

import type { IMsmApi, IMsmCompareOptions } from "../../mcp/msmApi.js";
import type { IDiffReport } from "../../modeler/modelFormat.js";
import { ProjectDiffs } from "../../msm/projectDiffs.js";
import { MSM_REFERENCE_COMMANDS } from "../../msm/referenceImport.js";
import {
    MSM_COMPARE_COMMANDS,
    SchemaCompare,
    treeComparisonKey,
} from "../../msm/schemaCompare.js";
import {
    informationMessages,
    inputBoxAnswers,
    quickPickAnswers,
    quickPickCalls,
    registeredCommands,
    resetVscodeMock,
    setWarningMessageAnswer,
    warningMessages,
} from "../mocks/vscode.js";

const PROJECT = "/work/shop.msm.project";
const STAGING = { uri: "mariadb://root@staging:3306", caption: "Staging" };

const SCHEMA_ROW = { kind: "schema", projectPath: PROJECT, schema: "shop",
    snapshot: true };
const STORED_ROW = { ...SCHEMA_ROW, schema: "sakila",
    referenced: { name: "sakila", origin: "file", tables: 2,
        current: true } };

describe("SchemaCompare", () => {
    let compared: IMsmCompareOptions[];
    let refreshed: unknown[];
    let state: Map<string, unknown>;
    let diffs: ProjectDiffs;
    let report: IDiffReport;
    let gate: Promise<void> | undefined;

    const run = async (id: string, row: unknown): Promise<void> => {
        await registeredCommands.get(id)!(row);
    };

    beforeEach(() => {
        resetVscodeMock();
        compared = [];
        refreshed = [];
        state = new Map();
        diffs = new ProjectDiffs();
        report = { schema: "sakila", equal: true, diff: {}, uncertain: [] };
        gate = undefined;
        new SchemaCompare({
            msmApi: () => {
                return Promise.resolve({
                    projectInformation: () => {
                        return Promise.resolve({ releasedVersions: ["1.0.0"] });
                    },
                    compareSchema: async (options: IMsmCompareOptions) => {
                        compared.push(options);
                        const answer = report;
                        await gate;

                        return answer;
                    },
                } as unknown as IMsmApi);
            },
            connect: () => { return Promise.resolve("id-1"); },
            connections: () => { return Promise.resolve([STAGING]); },
            sourceKey: (projectPath) => { return `project:${projectPath}`; },
            state: {
                get: <T>(key: string, value?: T) => {
                    return (state.get(key) ?? value) as T;
                },
                update: (key: string, value: unknown) => {
                    state.set(key, value);

                    return Promise.resolve();
                },
            },
            diffs,
            log: () => { /* not looked at */ },
        }).register();
        registeredCommands.set(MSM_REFERENCE_COMMANDS.refresh,
            (row: unknown) => {
                refreshed.push(row);

                return Promise.resolve();
            });
    });

    it("compares a referenced schema with a server only, and keeps what "
        + "it was compared with apart from the project's own", async () => {
        quickPickAnswers.push("$(server) A Server...", "Staging");
        inputBoxAnswers.push("sakila");
        await run(MSM_COMPARE_COMMANDS.compare, STORED_ROW);

        // No release to offer a reference.
        expect(quickPickCalls[0]!.map((item) => { return item.label; }))
            .toEqual(["$(server) A Server..."]);
        expect(compared).toEqual([{ expected: "development", actual: "live",
            connectionId: "id-1", schema: "sakila", projectPath: PROJECT,
            reference: "sakila", objects: undefined }]);
        expect(state.get(treeComparisonKey(`project:${PROJECT}`, "Sakila")))
            .toMatchObject({ kind: "server", reference: "sakila" });
        expect(state.has(treeComparisonKey(`project:${PROJECT}`))).toBe(false);
        expect(diffs.get(PROJECT, "sakila")?.diff.against).toBe("Staging");
        expect(diffs.get(PROJECT)).toBeUndefined();
        expect(informationMessages).toEqual(
            ["sakila has no differences with Staging."]);
    });

    it("offers to refresh a stored reference that differs, with msm's "
        + "warning", async () => {
        report = { ...report, equal: false,
            diff: { tables: { added: ["film"] } },
            warnings: ["Refresh it with msm.import_schema_reference."] };
        quickPickAnswers.push("$(server) A Server...", "Staging");
        inputBoxAnswers.push("sakila");
        setWarningMessageAnswer("Refresh Stored Reference...");
        await run(MSM_COMPARE_COMMANDS.compare, STORED_ROW);

        expect(warningMessages).toEqual(["1 object of sakila differs from "
            + "Staging: marked in the MSM Projects view. Refresh it with "
            + "msm.import_schema_reference."]);
        expect(refreshed).toEqual([STORED_ROW]);
    });

    it("compares the project's own schema as its diagrams do, and clears "
        + "the diff from its row", async () => {
        report = { ...report, schema: "shop" };
        quickPickAnswers.push("$(history) Previous Release");
        await run(MSM_COMPARE_COMMANDS.compare, SCHEMA_ROW);
        expect(compared).toEqual([{ expected: "previous",
            actual: "development", projectPath: PROJECT,
            objects: undefined }]);
        // The diagrams' Diff bar picks up what the tree compared with.
        expect(state.get(treeComparisonKey(`project:${PROJECT}`)))
            .toEqual({ kind: "release", version: "previous" });
        expect(diffs.get(PROJECT)).toBeDefined();

        await run(MSM_COMPARE_COMMANDS.clear, SCHEMA_ROW);
        expect(diffs.get(PROJECT)).toBeUndefined();
    });

    it("keeps no diff of a compare cleared, or compared again, while it "
        + "ran", async () => {
        let open: () => void = () => { /* set below */ };
        gate = new Promise((resolve) => { open = resolve; });
        quickPickAnswers.push("$(history) Previous Release");
        const cleared = run(MSM_COMPARE_COMMANDS.compare, SCHEMA_ROW);
        await new Promise((resolve) => { setTimeout(resolve, 0); });
        expect(compared).toHaveLength(1);
        await run(MSM_COMPARE_COMMANDS.clear, SCHEMA_ROW);
        open();
        await cleared;
        expect(diffs.get(PROJECT)).toBeUndefined();

        gate = new Promise((resolve) => { open = resolve; });
        quickPickAnswers.push("$(history) Previous Release");
        const older = run(MSM_COMPARE_COMMANDS.compare, SCHEMA_ROW);
        await new Promise((resolve) => { setTimeout(resolve, 0); });
        const first = gate;
        gate = undefined;
        report = { ...report, schema: "shop", equal: false,
            diff: { tables: { added: ["film"] } } };
        quickPickAnswers.push("$(history) Previous Release");
        await run(MSM_COMPARE_COMMANDS.compare, SCHEMA_ROW);
        const newer = diffs.get(PROJECT);
        expect(newer?.diff.report.equal).toBe(false);
        open();
        await first;
        await older;
        expect(diffs.get(PROJECT)).toBe(newer);
    });

    it("compares nothing where the pick is cancelled", async () => {
        await run(MSM_COMPARE_COMMANDS.compare, STORED_ROW);
        expect(compared).toEqual([]);
        expect(diffs.get(PROJECT, "sakila")).toBeUndefined();
    });
});
