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

import {
    MSM_NAVIGATION_COMMANDS,
    ProjectNavigation,
} from "../../msm/projectNavigation.js";
import type { IReferencedSchema } from "../../modeler/modelFormat.js";
import { DoubleClick } from "../../tree/doubleClick.js";
import { MSM_ROW_CLICK_COMMAND } from "../../tree/msmProjectsTreeProvider.js";
import {
    errorMessages,
    registeredCommands,
    resetVscodeMock,
    shownEditors,
} from "../mocks/vscode.js";

const PROJECT = "/work/shop.msm.project";
const SCRIPT = `${PROJECT}/development/shop_next.sql`;

const OUTLINE = {
    schemas: [{ name: "shop", declared: true,
        range: { start: { line: 4, character: 0 },
            end: { line: 4, character: 30 } },
        tables: [{ name: "orders",
            range: { start: { line: 9, character: 0 },
                end: { line: 12, character: 2 } },
            selection_range: { start: { line: 9, character: 13 },
                end: { line: 9, character: 21 } } }] }],
};

const LINKED = "/work/hr.msm.project";
const LINKED_SCRIPT = `${LINKED}/development/hr_next.sql`;
const REFERENCE_FILE = `${PROJECT}/development/references/sakila.sql`;

/** The schemas the project references, as its snapshot has them. */
const REFERENCED: IReferencedSchema[] = [
    { name: "Sakila", origin: "file", files: ["references/sakila.sql"],
        tables: [] },
    { name: "hr", origin: "project", project: "../hr.msm.project",
        files: ["hr_next.sql"], tables: [] },
    { name: "empty", origin: "file", files: [], tables: [] },
    // A link whose entry lost its folder is no stored reference.
    { name: "lost", origin: "project", files: [], tables: [] },
    // An empty folder would be the project itself.
    { name: "blank", origin: "project", project: "", files: [],
        tables: [] },
];

/** A stored reference's file names no schema; a linked script declares it. */
const OUTLINES: Record<string, unknown> = {
    [SCRIPT]: OUTLINE,
    [REFERENCE_FILE]: { schemas: [{ name: null,
        tables: [{ name: "actor",
            range: { start: { line: 6, character: 0 },
                end: { line: 9, character: 2 } },
            selection_range: { start: { line: 6, character: 13 },
                end: { line: 6, character: 20 } } }] }] },
    [LINKED_SCRIPT]: { schemas: [{ name: "hr", declared: true,
        range: { start: { line: 3, character: 0 },
            end: { line: 3, character: 25 } },
        tables: [{ name: "staff",
            range: { start: { line: 20, character: 0 },
                end: { line: 24, character: 2 } },
            selection_range: { start: { line: 20, character: 13 },
                end: { line: 20, character: 20 } } }] }] },
};

describe("ProjectNavigation", () => {
    let now: number;
    let shown: string[];
    let opened: string[];
    let navigation: ProjectNavigation;

    const run = async (id: string, node: unknown): Promise<void> => {
        await registeredCommands.get(id)!(node);
    };

    /** Two clicks on a row, a moment apart. */
    const doubleClick = async (node: unknown): Promise<void> => {
        await run(MSM_ROW_CLICK_COMMAND, node);
        now += 100;
        await run(MSM_ROW_CLICK_COMMAND, node);
    };

    const editor = (index = 0) => {
        const { document, selection } = shownEditors[index] as unknown as {
            document: { fsPath: string };
            selection: { start: { line: number; character: number } }; };

        return [document.fsPath, selection.start.line,
            selection.start.character];
    };

    beforeEach(() => {
        resetVscodeMock();
        now = 1000;
        shown = [];
        opened = [];
        navigation = new ProjectNavigation({
            outline: (file) => { return Promise.resolve(OUTLINES[file]); },
            developmentScript: (projectPath) => {
                return Promise.resolve(projectPath === PROJECT ? SCRIPT
                    : projectPath === LINKED ? LINKED_SCRIPT : undefined);
            },
            referencedSchema: (_projectPath, schema) => {
                return Promise.resolve(REFERENCED.find((entry) => {
                    return entry.name.toLowerCase() === schema.toLowerCase();
                }));
            },
            openDiagram: (projectPath, diagram) => {
                opened.push(`${projectPath} ${diagram}`);
            },
            showInDiagram: (projectPath, diagram, id) => {
                shown.push(`${projectPath} ${diagram} ${id}`);
            },
            log: () => { /* not looked at */ },
        }, new DoubleClick(() => { return now; }));
        navigation.register();
    });

    const table = { kind: "object", projectPath: PROJECT, schema: "shop",
        objectType: "table", name: "orders" };

    it("opens an object's statement on its button, its name selected",
        async () => {
            await run(MSM_NAVIGATION_COMMANDS.openDefinition, table);

            expect(editor()).toEqual([SCRIPT, 9, 13]);
        });

    it("opens it on a double-click only", async () => {
        await run(MSM_ROW_CLICK_COMMAND, table);
        expect(shownEditors).toEqual([]);

        now += 100;
        await run(MSM_ROW_CLICK_COMMAND, table);
        expect(editor()).toEqual([SCRIPT, 9, 13]);
    });

    it("takes two expands of a row without a click command as a "
        + "double-click", async () => {
        const schema = { kind: "schema", projectPath: PROJECT,
            schema: "shop", snapshot: true } as const;
        // A click expands it: one is no double-click.
        await navigation.toggled(schema);
        expect(shownEditors).toEqual([]);

        now += 100;
        // The second click collapses it again.
        await navigation.toggled(schema);
        expect(editor()).toEqual([SCRIPT, 4, 0]);
    });

    it("opens a diagram row's diagram on a double-click", async () => {
        const diagram = { kind: "diagram", projectPath: PROJECT,
            name: "Main", figures: 3 } as const;
        await navigation.toggled(diagram);
        now += 100;
        await navigation.toggled(diagram);

        expect(opened).toEqual([`${PROJECT} Main`]);
    });

    it("opens the schema's CREATE DATABASE", async () => {
        await doubleClick({ kind: "schema", projectPath: PROJECT,
            schema: "shop", snapshot: true });

        expect(editor()).toEqual([SCRIPT, 4, 0]);
    });

    it("opens a REST row's statement where the row has it", async () => {
        await doubleClick({ kind: "restObject", projectPath: PROJECT,
            service: { full_service_path: "/shop" },
            schema: { request_path: "/v1" },
            object: { request_path: "/orders" }, file: SCRIPT, line: 120 });

        expect(editor()).toEqual([SCRIPT, 120, 0]);
    });

    it("says so where the script does not create the object", async () => {
        await run(MSM_NAVIGATION_COMMANDS.openDefinition, { ...table,
            objectType: "view", name: "gone" });

        expect(errorMessages.join()).toMatch(/does not create the view gone/u);
    });

    it("opens a stored reference's object in its file, and the schema as "
        + "the file", async () => {
        const ref = { kind: "object", projectPath: PROJECT, reference: "Sakila",
            schema: "Sakila", objectType: "table", name: "actor" };
        await doubleClick(ref);
        expect(editor()).toEqual([REFERENCE_FILE, 6, 13]);

        // The file declares no schema.
        await run(MSM_NAVIGATION_COMMANDS.openDefinition, { kind: "schema",
            projectPath: PROJECT, schema: "Sakila", snapshot: true,
            referenced: { name: "Sakila", origin: "file", tables: 2,
                current: true } });
        expect(editor(1)).toEqual([REFERENCE_FILE, 0, 0]);

        await run(MSM_NAVIGATION_COMMANDS.openDefinition, { ...ref,
            name: "gone" });
        expect(errorMessages.join()).toMatch(
            /The stored reference's file does not create the table gone/u);
    });

    it("opens a linked project's object in that project's script",
        async () => {
            await run(MSM_NAVIGATION_COMMANDS.openDefinition, {
                kind: "object", projectPath: PROJECT, reference: "HR",
                schema: "HR", objectType: "table", name: "staff" });
            expect(editor()).toEqual([LINKED_SCRIPT, 20, 13]);

            await run(MSM_NAVIGATION_COMMANDS.openDefinition, {
                kind: "schema", projectPath: PROJECT, schema: "hr",
                snapshot: true, referenced: { name: "hr", origin: "project",
                    project: "../hr.msm.project", tables: 1, current: true } });
            expect(editor(1)).toEqual([LINKED_SCRIPT, 3, 0]);
        });

    it("says so where a reference has no file, is no longer one, or "
        + "is a link without its folder",
        async () => {
            await run(MSM_NAVIGATION_COMMANDS.openDefinition, {
                kind: "object", projectPath: PROJECT, reference: "empty",
                schema: "empty", objectType: "table", name: "t" });
            await run(MSM_NAVIGATION_COMMANDS.openDefinition, {
                kind: "object", projectPath: PROJECT, reference: "gone",
                schema: "gone", objectType: "table", name: "t" });
            await run(MSM_NAVIGATION_COMMANDS.openDefinition, {
                kind: "object", projectPath: PROJECT, reference: "lost",
                schema: "lost", objectType: "table", name: "t" });
            await run(MSM_NAVIGATION_COMMANDS.openDefinition, {
                kind: "object", projectPath: PROJECT, reference: "blank",
                schema: "blank", objectType: "table", name: "t" });

            expect(errorMessages[0]).toMatch(
                /no file of the stored reference empty/u);
            expect(errorMessages[1]).toMatch(
                /does not reference the schema gone/u);
            expect(errorMessages[2]).toMatch(
                /links the schema lost to a project, but its snapshot names no folder/u);
            expect(errorMessages[3]).toMatch(
                /links the schema blank to a project, but its snapshot names no folder/u);
            expect(shownEditors).toEqual([]);
        });

    it("shows a figure, a layer or a group's member in its diagram",
        async () => {
            const place = { projectPath: PROJECT, diagram: "Main" };
            await doubleClick({ ...place, kind: "diagramFigure",
                figure: { id: "f1" } });
            await run(MSM_NAVIGATION_COMMANDS.showInDiagram, { ...place,
                kind: "diagramLayer", layer: { id: "L1" } });
            await run(MSM_NAVIGATION_COMMANDS.showInDiagram, { ...place,
                kind: "diagramMember", figureId: "g1" });

            expect(shown).toEqual([`${PROJECT} Main f1`, `${PROJECT} Main L1`,
                `${PROJECT} Main g1`]);
            expect(shownEditors).toEqual([]);
        });
});
