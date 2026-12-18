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
    applySetup,
    CONTENT_MARGIN,
    contentExtent,
    createArgs,
    diagramNameProblem,
    fewestPages,
    newDiagramName,
    newDiagramSetup,
    pagesSize,
    pagesText,
    setDiagramEdit,
    settingsDiffer,
    setupOf,
    setupProblems,
} from "../../modeler/diagramSetup.js";
import type { IModelDiagram } from "../../modeler/modelFormat.js";
import {
    DEFAULT_PAGE_SETTINGS,
    printableSize,
} from "../../modeler/pageSettings.js";

/** One A4 portrait page's printable area, in diagram units. */
const page = printableSize(DEFAULT_PAGE_SETTINGS);

const diagramOf = (changes: Partial<IModelDiagram> = {}): IModelDiagram => {
    return {
        name: "Main",
        width: page.width * 2,
        height: page.height,
        layers: [],
        figures: [],
        connections: [],
        ...changes,
    };
};

describe("a diagram's setup", () => {
    it("reads the defaults where the diagram leaves them out", () => {
        expect(setupOf(diagramOf())).toEqual({
            name: "Main",
            description: "",
            pageSettings: DEFAULT_PAGE_SETTINGS,
            pages: { horizontal: 2, vertical: 1 },
            showIndexes: false,
            showForeignKeys: false,
            showSectionNames: true,
        });
    });

    it("reads the stored paper, member by member", () => {
        const setup = setupOf(diagramOf({
            pageSettings: { paper: "A3", orientation: "landscape" },
            showIndexes: true,
            description: "All tables",
        }));

        expect(setup.pageSettings).toEqual({ ...DEFAULT_PAGE_SETTINGS,
            paper: "A3", orientation: "landscape" });
        expect(setup.showIndexes).toBe(true);
        expect(setup.description).toBe("All tables");
    });

    it("starts a new diagram on one page of the default paper", () => {
        expect(newDiagramSetup("Diagram 2")).toEqual({
            ...setupOf(diagramOf({ width: page.width,
                height: page.height })),
            name: "Diagram 2",
        });
    });
});

describe("what the figures need", () => {
    it("covers figures, those on layers relative to them, and layers", () => {
        const extent = contentExtent(diagramOf({
            layers: [{ id: "l1", name: "Layer", left: 100, top: 50,
                width: 300, height: 200, color: "#fff", figures: [] }],
            figures: [
                { id: "f1", table: "a", left: 10, top: 20, width: 100,
                    height: 400 },
                { id: "f2", table: "b", layer: "l1", left: 500, top: 10,
                    width: 100, height: 60 },
                // Upright: only its depth lies on the page.
                { id: "f3", type: "RestObjectFigure", left: 0, top: 900,
                    width: 50, height: 300 },
            ] as IModelDiagram["figures"],
        }));

        expect(extent).toEqual({
            width: 100 + 500 + 100 + CONTENT_MARGIN,
            height: 900 + 20 + CONTENT_MARGIN,
        });
    });

    it("needs nothing of an empty diagram", () => {
        expect(contentExtent(diagramOf())).toBeUndefined();
        expect(fewestPages(DEFAULT_PAGE_SETTINGS, undefined))
            .toEqual({ horizontal: 1, vertical: 1 });
    });

    it("counts whole pages, a page's rounding not one more", () => {
        expect(fewestPages(DEFAULT_PAGE_SETTINGS, {
            width: page.width + 1, height: page.height + 1e-9,
        })).toEqual({ horizontal: 2, vertical: 1 });
    });

    it("sizes the diagram in printable areas", () => {
        expect(pagesSize(DEFAULT_PAGE_SETTINGS,
            { horizontal: 2, vertical: 3 })).toEqual({
            width: page.width * 2, height: page.height * 3,
        });
        expect(pagesText(newDiagramSetup("x")))
            .toBe("1 × 1 page of A4 portrait");
    });
});

describe("the setup's problems", () => {
    const extent = { width: page.width + 10, height: 10 };

    it("has none for a setup that fits", () => {
        expect(setupProblems(setupOf(diagramOf()), ["Other"], extent))
            .toEqual([]);
    });

    it("says a name taken, in any case, or missing", () => {
        expect(setupProblems({ ...setupOf(diagramOf()), name: "other" },
            ["Other"], extent)).toEqual([
            "The project has a diagram other already."]);
        expect(setupProblems({ ...setupOf(diagramOf()), name: " " },
            [], extent)).toEqual(["Enter a name."]);
    });

    it("says pages too few for the figures, with the fewest", () => {
        expect(setupProblems({ ...setupOf(diagramOf()),
            pages: { horizontal: 1, vertical: 1 } }, [], extent)).toEqual([
            "The figures need at least 2 × 1 pages of A4 portrait."]);
    });

    it("takes more than ten pages where the figures need them", () => {
        const wide = { width: page.width * 11.5, height: 10 };
        const setup = { ...setupOf(diagramOf()),
            pages: { horizontal: 12, vertical: 1 } };
        expect(setupProblems(setup, [], wide)).toEqual([]);
        expect(setupProblems({ ...setup, pages: { horizontal: 13,
            vertical: 1 } }, [], wide)).toEqual([
            "Choose 1 to 12 pages across and 1 to 10 down."]);
    });

    it("says margins that are no number, or leave no room", () => {
        const setup = setupOf(diagramOf());

        expect(setupProblems({ ...setup, pageSettings: {
            ...setup.pageSettings, marginTop: Number.NaN, marginLeft: -1 } },
        [], undefined)).toEqual([
            "The top and left margins need to be a number of millimetres, "
                + "0 or more."]);
        expect(setupProblems({ ...setup, pageSettings: {
            ...setup.pageSettings, marginLeft: 210 } }, [], undefined))
            .toEqual(["The margins leave no room on the paper."]);
    });
});

describe("applying a setup", () => {
    it("tells what changed beside the name", () => {
        const setup = setupOf(diagramOf());

        expect(settingsDiffer(setup, { ...setup, name: "Other" })).toBe(false);
        expect(settingsDiffer(setup, { ...setup,
            pageSettings: { ...setup.pageSettings, paper: "A3" } })).toBe(true);
        expect(settingsDiffer(setup, { ...setup,
            pages: { horizontal: 2, vertical: 2 } })).toBe(true);
        expect(settingsDiffer(setup, { ...setup, showIndexes: true }))
            .toBe(true);
    });

    it("sizes the diagram, keeping the default paper out", () => {
        const diagram = diagramOf({ description: "old" });
        const setup = setupOf(diagram);

        applySetup(diagram, { ...setup, name: "Ignored", description: "",
            pages: { horizontal: 1, vertical: 2 }, showSectionNames: false });

        expect(diagram.name).toBe("Main");
        expect(diagram.pageSettings).toBeUndefined();
        expect(diagram.description).toBeUndefined();
        expect(diagram.width).toBe(page.width);
        expect(diagram.height).toBe(page.height * 2);
        expect(diagram.showSectionNames).toBe(false);
    });

    it("stores another paper and keeps members it does not know", () => {
        const diagram = diagramOf({ pageSettings: {
            paper: "A4", future: 1 } as never });
        const setup = setupOf(diagram);
        const pageSettings = { ...setup.pageSettings, paper: "Letter",
            orientation: "landscape" as const };

        applySetup(diagram, { ...setup, pageSettings });

        expect(diagram.pageSettings).toEqual({ ...pageSettings, future: 1 });
        expect(diagram.width).toBe(printableSize(pageSettings).width * 2);
    });

    it("tells msm's create a setup only where it is not the default",
        () => {
        const setup = newDiagramSetup("New");

        expect(createArgs(setup)).toEqual({});
        expect(createArgs({ ...setup, showIndexes: true,
            pages: { horizontal: 2, vertical: 1 }, description: "d" }))
            .toEqual({ setup: {
                pageSettings: DEFAULT_PAGE_SETTINGS,
                pages: { horizontal: 2, vertical: 1 },
                description: "d",
                showIndexes: true,
                showForeignKeys: false,
                showSectionNames: true,
            } });
    });

    it("sets every setting with set_diagram", () => {
        const setup = setupOf(diagramOf());

        expect(setDiagramEdit(setup)).toEqual({
            op: "set_diagram",
            pageSettings: DEFAULT_PAGE_SETTINGS,
            pages: { horizontal: 2, vertical: 1 },
            description: "",
            showIndexes: false,
            showForeignKeys: false,
            showSectionNames: true,
        });
    });
});

describe("newDiagramName", () => {
    it("numbers a new diagram past the names in use, in any case", () => {
        expect(newDiagramName([])).toBe("Diagram 1");
        expect(newDiagramName(["Main", "diagram 1", "Diagram 2"]))
            .toBe("Diagram 3");
    });

    it("takes a name in use in another case for taken", () => {
        expect(diagramNameProblem(["Main", "Diagram 1"], "diagram 1"))
            .toBe("The project has a diagram diagram 1 already.");
        expect(diagramNameProblem(["Main"], "Diagram 1")).toBeUndefined();
        expect(diagramNameProblem(["Main"], "  ")).toBe("Enter a name.");
        expect(diagramNameProblem(["Main"], "schema_definition"))
            .toMatch(/schema snapshot/u);
        expect(diagramNameProblem(["Main"], "Schema_Definition"))
            .toMatch(/schema snapshot/u);
        expect(diagramNameProblem(["Main"], " main ")).toBe(
            "The project has a diagram main already.");
        expect(diagramNameProblem(["Main"], "Overview")).toBeUndefined();
    });
});
