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
 * A diagram's setup, as the Diagram Setup editor shows it: its name and
 * description, the paper it lies on and how many pages across and down,
 * and its options for the cards' sections. Pure, shared by the extension,
 * the editor's page and the viewer, so free of `vscode` and the DOM.
 *
 * The page count is the diagram's `width` and `height` in whole printable
 * areas of its paper, as msm grows them (agreed with mariadb-shell-plugins:
 * `pageSettings` and `pages` on `create` and `set_diagram`).
 */

import {
    REST_OBJECT_FIGURE,
    SECTION_OPTION_NAMES,
    sectionOptionOn,
    UPRIGHT_DEPTH,
    type IModelDiagram,
} from "./modelFormat.js";
import {
    DEFAULT_PAGE_SETTINGS,
    pageCount,
    pageSettingsOf,
    PAPER_FORMATS,
    printableSize,
    type IPageCount,
    type IPageSettings,
} from "./pageSettings.js";

/**
 * @param taken The names of the project's diagrams.
 *
 * @returns The name a new diagram is offered: "Diagram 1", numbered past
 *          the ones in use, in any case.
 */
export const newDiagramName = (taken: readonly string[]): string => {
    const used = new Set(taken.map((name) => { return name.toLowerCase(); }));
    let number = 1;
    while (used.has(`diagram ${number}`)) {
        number += 1;
    }

    return `Diagram ${number}`;
};

/**
 * Diagram names are unique in any case: their files would collide where
 * the file system ignores case.
 *
 * @param taken The names of the project's diagrams.
 * @param name A diagram's name, in any case.
 *
 * @returns The diagram of that name, the exact one first; `undefined`
 *          where there is none.
 */
export const diagramNamed = (
    taken: readonly string[],
    name: string,
): string | undefined => {
    if (taken.includes(name)) {
        return name;
    }
    const wanted = name.toLowerCase();

    return taken.find((other) => { return other.toLowerCase() === wanted; });
};

/** The name msm keeps for a project's schema snapshot row. */
const SNAPSHOT_ROW_NAME = "schema_definition";

/**
 * @param taken The names of the project's other diagrams.
 * @param value A name entered for a new or a renamed one.
 *
 * @returns Why msm would refuse it, else nothing.
 */
export const diagramNameProblem = (
    taken: readonly string[],
    value: string,
): string | undefined => {
    const name = value.trim();
    if (name === "") {
        return "Enter a name.";
    }
    // In any case: its file would collide where the file system ignores it.
    if (name.toLowerCase() === SNAPSHOT_ROW_NAME) {
        return `${SNAPSHOT_ROW_NAME} is the name of the schema snapshot.`;
    }

    return diagramNamed(taken, name) !== undefined
        ? `The project has a diagram ${name} already.` : undefined;
};

/** The most pages the editor offers in either direction. */
export const MAX_PAGES = 10;

/** A diagram's settings, every one of them given. */
export interface IDiagramSetup {
    name: string;
    description: string;
    pageSettings: IPageSettings;
    pages: IPageCount;
    showIndexes: boolean;
    showForeignKeys: boolean;
    showSectionNames: boolean;
}

const PAGE_SETTING_NAMES = Object.keys(
    DEFAULT_PAGE_SETTINGS) as Array<keyof IPageSettings>;

/**
 * @param name The new diagram's name.
 *
 * @returns A new diagram's setup: one page of the default paper.
 */
export const newDiagramSetup = (name: string): IDiagramSetup => {
    return setupOf({ name, ...pagesSize(DEFAULT_PAGE_SETTINGS,
        { horizontal: 1, vertical: 1 }), layers: [], figures: [],
    connections: [] });
};

/**
 * @param diagram A diagram.
 *
 * @returns Its setup, the defaults filled in.
 */
export const setupOf = (diagram: IModelDiagram): IDiagramSetup => {
    const pageSettings = pageSettingsOf(diagram);

    return {
        name: diagram.name,
        description: diagram.description ?? "",
        pageSettings,
        pages: pageCount(pageSettings, diagram),
        showIndexes: sectionOptionOn(diagram, "showIndexes"),
        showForeignKeys: sectionOptionOn(diagram, "showForeignKeys"),
        showSectionNames: sectionOptionOn(diagram, "showSectionNames"),
    };
};

/** What msm keeps clear around the figures as it grows a page. */
export const CONTENT_MARGIN = 40;

/** A size in diagram units. */
export interface ISize {
    width: number;
    height: number;
}

/**
 * What the figures and layers cover from the page's origin, with msm's
 * margin: the least size the pages must have, as msm grows them.
 *
 * @param diagram A diagram.
 *
 * @returns The size; nothing where it has no figure or layer placed.
 */
export const contentExtent = (diagram: IModelDiagram): ISize | undefined => {
    const layers = new Map(diagram.layers.map((layer) => {
        return [layer.id, layer];
    }));
    let right: number | undefined;
    let bottom: number | undefined;
    const cover = (x: number, y: number): void => {
        right = Math.max(right ?? x, x);
        bottom = Math.max(bottom ?? y, y);
    };
    for (const layer of diagram.layers) {
        cover(layer.left + layer.width, layer.top + layer.height);
    }
    for (const figure of diagram.figures) {
        if (typeof figure.left !== "number" || typeof figure.top !== "number") {
            continue;
        }
        // A figure filed under a layer is placed relative to it.
        const layer = figure.layer === undefined
            ? undefined : layers.get(figure.layer);
        const upright = figure.upright
            ?? figure.type === REST_OBJECT_FIGURE;
        const width = figure.width ?? 0;
        const height = upright ? figure.depth ?? UPRIGHT_DEPTH
            : figure.height ?? 0;
        cover((layer?.left ?? 0) + figure.left + width,
            (layer?.top ?? 0) + figure.top + height);
    }
    if (right === undefined || bottom === undefined) {
        return undefined;
    }

    return { width: right + CONTENT_MARGIN, height: bottom + CONTENT_MARGIN };
};

/**
 * @param settings The paper.
 * @param extent What the figures cover, from `contentExtent`.
 *
 * @returns The fewest pages across and down that hold them.
 */
export const fewestPages = (
    settings: IPageSettings,
    extent: ISize | undefined,
): IPageCount => {
    if (extent === undefined) {
        return { horizontal: 1, vertical: 1 };
    }
    const printable = printableSize(settings);
    const pages = (size: number, page: number): number => {
        // A hair over a page is the model file's rounding, not a page more.
        return page > 0 ? Math.max(1, Math.ceil(size / page - 1e-6)) : 1;
    };

    return {
        horizontal: pages(extent.width, printable.width),
        vertical: pages(extent.height, printable.height),
    };
};

/**
 * @param settings The paper.
 * @param pages The pages across and down.
 *
 * @returns The diagram's size: that many printable areas.
 */
export const pagesSize = (settings: IPageSettings, pages: IPageCount): ISize => {
    const printable = printableSize(settings);

    return {
        width: printable.width * pages.horizontal,
        height: printable.height * pages.vertical,
    };
};

/**
 * @param setup The setup.
 *
 * @returns Its pages and paper in words, as "2 × 1 pages of A4 landscape".
 */
export const pagesText = (setup: Pick<IDiagramSetup, "pages"
    | "pageSettings">): string => {
    const { horizontal, vertical } = setup.pages;
    const one = horizontal * vertical === 1;

    return `${horizontal} × ${vertical} page${one ? "" : "s"} of `
        + `${setup.pageSettings.paper} ${setup.pageSettings.orientation}`;
};

/**
 * @param fewest The fewest pages the figures need.
 *
 * @returns The most pages the editor offers across and down: up to
 *          `MAX_PAGES`, or as many as the figures need where they need
 *          more, so a large diagram can still be set up.
 */
export const mostPages = (fewest: IPageCount): IPageCount => {
    return {
        horizontal: Math.max(MAX_PAGES, fewest.horizontal),
        vertical: Math.max(MAX_PAGES, fewest.vertical),
    };
};

/** The margins' names, for the problems and the form. */
export const MARGINS = [
    ["marginTop", "Top"],
    ["marginBottom", "Bottom"],
    ["marginLeft", "Left"],
    ["marginRight", "Right"],
] as const;

/**
 * @param setup The setup as entered.
 * @param others The names of the project's other diagrams.
 * @param extent What the figures cover; nothing for a new diagram.
 *
 * @returns Why msm would refuse it, or the figures would not fit: none
 *          where it can be applied.
 */
export const setupProblems = (
    setup: IDiagramSetup,
    others: readonly string[],
    extent: ISize | undefined,
): string[] => {
    const problems: string[] = [];
    const name = diagramNameProblem(others, setup.name);
    if (name !== undefined) {
        problems.push(name);
    }
    const settings = setup.pageSettings;
    if (!PAPER_FORMATS.some((format) => {
        return format.name === settings.paper;
    })) {
        problems.push(`There is no paper ${settings.paper}.`);
    }
    const margins = MARGINS.filter(([key]) => {
        return !Number.isFinite(settings[key]) || settings[key] < 0;
    });
    if (margins.length > 0) {
        problems.push(`The ${margins.map(([, caption]) => {
            return caption.toLowerCase();
        }).join(" and ")} margin${margins.length === 1 ? " needs" : "s need"} `
            + "to be a number of millimetres, 0 or more.");
    } else {
        const printable = printableSize(settings);
        if (printable.width <= 0 || printable.height <= 0) {
            problems.push("The margins leave no room on the paper.");
        }
    }
    const { horizontal, vertical } = setup.pages;
    const fewest = fewestPages(settings, extent);
    const most = mostPages(fewest);
    const whole = (count: number, key: keyof IPageCount): boolean => {
        return Number.isInteger(count) && count >= 1 && count <= most[key];
    };
    if (!whole(horizontal, "horizontal") || !whole(vertical, "vertical")) {
        problems.push(most.horizontal === most.vertical
            ? `Choose 1 to ${most.horizontal} pages across and down.`
            : `Choose 1 to ${most.horizontal} pages across and 1 to `
                + `${most.vertical} down.`);
    } else if (problems.length === 0) {
        if (horizontal < fewest.horizontal || vertical < fewest.vertical) {
            problems.push("The figures need at least "
                + `${pagesText({ pages: fewest, pageSettings: settings })}.`);
        }
    }

    return problems;
};

/**
 * @param setup A diagram's setup.
 *
 * @returns Its settings as msm takes them, but its name: `create`'s
 *          `setup` and the members of a `set_diagram` edit.
 */
const settingsOf = (setup: IDiagramSetup): Record<string, unknown> => {
    return {
        pageSettings: setup.pageSettings,
        pages: setup.pages,
        description: setup.description,
        showIndexes: setup.showIndexes,
        showForeignKeys: setup.showForeignKeys,
        showSectionNames: setup.showSectionNames,
    };
};

/**
 * @param first A setup.
 * @param second Another.
 *
 * @returns Whether they differ in anything but the name.
 */
export const settingsDiffer = (
    first: IDiagramSetup,
    second: IDiagramSetup,
): boolean => {
    // The paper member by member: its keys may come in any order.
    const key = (setup: IDiagramSetup): string => {
        return JSON.stringify({ ...settingsOf(setup),
            pageSettings: PAGE_SETTING_NAMES.map((name) => {
                return setup.pageSettings[name];
            }) });
    };

    return key(first) !== key(second);
};

/**
 * @param settings Page settings.
 *
 * @returns Whether they are the default's, which a diagram leaves out.
 */
const isDefaultPaper = (settings: IPageSettings): boolean => {
    return PAGE_SETTING_NAMES.every((key) => {
        return settings[key] === DEFAULT_PAGE_SETTINGS[key];
    });
};

/**
 * Gives a diagram a setup's settings, but its name, which a rename
 * changes: the paper, the size of the pages chosen, the description and
 * the section options. What is the default's is left out, as msm writes
 * it.
 *
 * @param diagram The diagram, changed in place.
 * @param setup The setup.
 */
export const applySetup = (
    diagram: IModelDiagram,
    setup: IDiagramSetup,
): void => {
    if (isDefaultPaper(setup.pageSettings)) {
        delete diagram.pageSettings;
    } else {
        diagram.pageSettings = { ...diagram.pageSettings,
            ...setup.pageSettings };
    }
    const size = pagesSize(setup.pageSettings, setup.pages);
    diagram.width = size.width;
    diagram.height = size.height;
    if (setup.description === "") {
        delete diagram.description;
    } else {
        diagram.description = setup.description;
    }
    for (const option of SECTION_OPTION_NAMES) {
        diagram[option] = setup[option];
    }
};

/**
 * @param setup A new diagram's setup.
 *
 * @returns What `msm.edit_schema_diagram`'s `create` is told beside the
 *          name: its `setup` (mariadb-shell-plugins #225), and only where
 *          the setup is not a new diagram's default, so a shell whose msm
 *          has no `setup` still creates a plain one.
 */
export const createArgs = (setup: IDiagramSetup): Record<string, unknown> => {
    return settingsDiffer(setup, newDiagramSetup(setup.name))
        ? { setup: settingsOf(setup) } : {};
};

/**
 * @param setup A diagram's setup.
 *
 * @returns The `set_diagram` edit of `msm.edit_schema_diagram`'s `edit`
 *          that gives the diagram its settings (its name is a rename's).
 */
export const setDiagramEdit = (
    setup: IDiagramSetup,
): Record<string, unknown> => {
    // The whole paper: a member msm is not sent takes the default.
    return { op: "set_diagram", ...settingsOf(setup) };
};
