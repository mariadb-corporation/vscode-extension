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

import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { posted } from "./setup.js";

import type { IMsmProjectContext } from "../../src/msm/msmFields.js";
import type { IOverviewProject }
    from "../../src/overview/overviewModel.js";
import {
    pageKey,
    type IProjectPageRef,
    type OverviewHostMessage,
    type OverviewWebviewMessage,
    type SubPageHostMessage,
} from "../../src/overview/overviewProtocol.js";
import { OverviewApp } from "../src/overview/OverviewApp.js";
import { saveState } from "../src/vscodeApi.js";

let host: HTMLDivElement;

const SHOP: IOverviewProject = {
    projectPath: "/work/shop.msm.project",
    path: "/Web",
    label: "Web Shop",
    description: "1.0.1",
    menu: [],
};

const PAGE: IProjectPageRef = {
    kind: "project", projectPath: SHOP.projectPath, label: SHOP.label,
};

const KEY = pageKey(PAGE);

const PROJECT: IMsmProjectContext = {
    projectPath: SHOP.projectPath,
    schemaName: "shop",
    license: "GPL-2.0",
    customLicense: "",
    copyrights: [{ holder: "Ada", yearOfCreation: "2024",
        yearOfLastUpdate: "2026", tracksUpdates: false }],
    currentDevelopmentVersion: "1.0.1",
    lastReleasedVersion: "1.0.0",
    releasedVersions: ["0.9.0", "1.0.0"],
    deploymentScriptVersions: [],
    missingDeploymentScripts: ["0.9.0", "1.0.0"],
    unreleasedDeploymentScripts: [],
    schemaDevelopmentFilePath:
        "/work/shop.msm.project/development/shop_next.sql",
    checkReferences: false,
    checkDrift: false,
    dependencies: [],
};

const send = async (message: OverviewHostMessage): Promise<void> => {
    await act(async () => {
        window.dispatchEvent(new MessageEvent("message", { data: message }));
        await Promise.resolve();
    });
};

/** Sends the page one of its controller's messages. */
const sendPage = async (message: SubPageHostMessage): Promise<void> => {
    await send({ type: "page", key: KEY, message });
};

const sendProjects = async (
    projects: IOverviewProject[] = [SHOP],
): Promise<void> => {
    await send({ type: "projects", projects, customFolders: [],
        folderColors: {} });
};

const mount = async (fixedPage?: IProjectPageRef): Promise<void> => {
    await act(async () => {
        render(<OverviewApp fixedPage={fixedPage} />, host);
        await Promise.resolve();
    });
    await send({ type: "greeting", showGreeting: false });
    await sendProjects();
};

const click = async (element: Element | null | undefined): Promise<void> => {
    if (!element) {
        throw new Error("Nothing to click.");
    }
    await act(async () => {
        (element as HTMLElement).click();
        await Promise.resolve();
    });
};

const tile = (caption: string): HTMLElement | undefined => {
    return [...host.querySelectorAll<HTMLElement>(".overview-tile")]
        .find((node) => {
            return node.querySelector(".overview-tile-caption")
                ?.textContent === caption;
        });
};

const button = (label: string): HTMLButtonElement | undefined => {
    return [...host.querySelectorAll("button")].find((node) => {
        return node.textContent.trim() === label;
    });
};

const section = (title: string): Element | null => {
    return host.querySelector(`section[aria-label="${title}"]`);
};

/** @returns What the page sent its controller, the envelope taken off. */
const sent = (): unknown[] => {
    return (posted as OverviewWebviewMessage[]).flatMap((message) => {
        return message.type === "page" ? [message.message] : [];
    });
};

/** Opens the project's page from its tile, the project read. */
const openProjectPage = async (): Promise<void> => {
    // The one project's folder is where the section starts.
    await click(tile("Web Shop"));
    await sendPage({ type: "projectInfo", project: PROJECT });
};

/**
 * Answers the page's first listing: the project's schema and two more,
 * one of them msm could not read.
 */
const listSchemas = async (): Promise<void> => {
    await sendPage({ type: "schemas", filter: "", offset: 0,
        names: ["shop", "sakila", "hr"], more: false, pageSize: 50,
        system: [], referenced: [{ name: "sakila" },
            { name: "hr", error: "The folder ../hr.msm.project is gone." }] });
};

beforeEach(() => {
    posted.length = 0;
    saveState(undefined);
    host = document.createElement("div");
    document.body.append(host);
});

afterEach(() => {
    render(null, host);
    host.remove();
});

describe("The MSM Project page", () => {
    it("shows its path, with the project's folders, and can move out",
        async () => {
            await mount();
            await click(tile("Web Shop"));

            expect([...host.querySelectorAll(
                ".overview-page-path .overview-crumb")].map((step) => {
                return step.textContent;
            })).toEqual(["Overview", "MSM Projects", "Web",
                "MSM Project (Web Shop)"]);
            expect(posted).toContainEqual({ type: "openPage", page: PAGE });
            expect(host.textContent).toContain("Reading the project...");

            await click(host.querySelector(".overview-page-move"));

            expect(posted).toContainEqual(
                { type: "movePageOut", page: PAGE });
            expect(tile("Web Shop")).toBeDefined();
        });

    it("goes back to the project's folder by its path", async () => {
        await mount();
        await click(tile("Web Shop"));

        await click([...host.querySelectorAll(".overview-crumb")]
            .find((step) => { return step.textContent === "MSM Projects"; }));

        // The section's top folder, not the one the project is in.
        expect(tile("Web")).toBeDefined();
        expect(tile("Web Shop")).toBeUndefined();
    });

    it("follows its project's folder as its schema is renamed, in its "
        + "tab or moved out", async () => {
        const STORE = { ...PAGE, projectPath: "/work/store.msm.project" };
        for (const fixedPage of [undefined, PAGE]) {
            render(null, host);
            posted.length = 0;
            saveState(undefined);
            await mount(fixedPage);
            if (fixedPage === undefined) {
                await click(tile("Web Shop"));
            }

            await send({ type: "projectMoved", from: PAGE.projectPath,
                to: STORE.projectPath });
            // The list read again has it at its new folder only.
            await sendProjects([{ ...SHOP, projectPath: STORE.projectPath }]);

            // Still shown, its controller asked for at its new folder; a
            // caption stays its label.
            expect(host.querySelector(".overview-page-toolbar"))
                .not.toBeNull();
            expect(posted).toContainEqual({ type: "openPage", page: STORE });
            expect(posted).not.toContainEqual({ type: "closePage" });
            expect(host.querySelector(".page-name")?.textContent)
                .toBe("Web Shop");
        }
    });

    it("goes home where its project is no longer listed; a moved out "
        + "tab closes", async () => {
        await mount();
        await click(tile("Web Shop"));

        await sendProjects([]);

        expect(host.querySelector(".overview-page-toolbar")).toBeNull();
        expect(posted.at(-1)).toEqual({ type: "closePage" });
    });

    it("shows the project's information, as its dialog does, with its "
        + "buttons", async () => {
        await mount();
        await openProjectPage();

        const information = section("MSM Project Information")!;
        const rows = [...information.querySelectorAll(".msm-info-row")]
            .map((row) => {
                return [row.querySelector("dt")?.textContent,
                    row.querySelector("dd")?.textContent];
            });
        expect(rows).toEqual([
            ["Schema:", "shop"],
            ["Project Folder:", "/work/shop.msm.project"],
            ["License:", "GPL-2.0"],
            ["Copyright:", "Ada (2024, 2026)"],
            ["Development Version:", "1.0.1"],
            ["Last Release:", "1.0.0"],
            ["Released Versions:", "1.0.0, 0.9.0"],
            ["Deployment Scripts:", "None"],
        ]);
        // Titled as a connection is: the label over the tile's caption.
        expect(information.querySelector(".page-icon"))
            .not.toBeNull();
        expect(information.querySelector(".page-label")?.textContent)
            .toBe("MSM Project");
        expect(information.querySelector(".page-name")?.textContent)
            .toBe("Web Shop");
        // What it is on the left, its versions in a second column.
        const columns = [...information.querySelectorAll(
            ".msm-project-columns > .page-facts")].map((column) => {
            return [...column.querySelectorAll("dt")]
                .map((caption) => { return caption.textContent; });
        });
        expect(columns).toEqual([
            ["Schema:", "Project Folder:", "License:", "Copyright:"],
            ["Development Version:", "Last Release:", "Released Versions:",
                "Deployment Scripts:"],
        ]);
        // No deployment script yet: nothing to deploy.
        expect(button("Deploy Schema...")!.disabled).toBe(true);
        expect(button("Generate Deployment Script...")!.disabled).toBe(false);

        posted.length = 0;
        await click(button("Open Development Script"));
        await click(button("Prepare Release..."));
        await click(button("Generate Deployment Script..."));

        expect(sent()).toEqual([
            { type: "projectOpen", what: "developmentFile" },
            { type: "projectOpen", what: "release" },
            { type: "projectOpen", what: "deploymentScript" },
        ]);

        // The edit button right of the label: Edit MSM Project.
        posted.length = 0;
        await click(information.querySelector<HTMLButtonElement>(
            ".page-label .page-label-edit"));
        expect(posted).toEqual([{ type: "projectCommand",
            command: "mariadb.msm.editProject",
            projectPath: "/work/shop.msm.project" }]);
    });

    it("says why the project could not be read, and reads it again",
        async () => {
            await mount();
            await click(tile("Web Shop"));
            await sendPage({ type: "projectFailed", message: "no such folder" });

            expect(host.textContent).toContain(
                "The project could not be read: no such folder");
            // Under the title its tile gave it.
            expect(host.querySelector(".page-name")?.textContent)
                .toBe("Web Shop");
            // Not read: its schemas wait for it.
            expect(host.textContent).toContain(
                "The schemas are listed once the project is read.");

            posted.length = 0;
            await click(button("Read Again"));

            expect(sent()).toEqual([{ type: "retry" }]);
            expect(host.textContent).not.toContain("could not be read");
        });
});

describe("The MSM Project page's Diagrams section", () => {
    const entries = (): string[][] => {
        return [...host.querySelectorAll(".diagram-entry")].map((entry) => {
            return [entry.querySelector(".account-user")?.textContent ?? "",
                entry.querySelector(".account-host")?.textContent ?? ""];
        });
    };

    it("sits between the information and the schemas, listed once the "
        + "project is read", async () => {
        await mount();
        await click(tile("Web Shop"));
        const titles = [...host.querySelectorAll(".overview-project > section")]
            .map((node) => { return node.getAttribute("aria-label"); });
        expect(titles).toEqual(
            ["MSM Project Information", "Diagrams", "Schemas"]);
        expect(section("Diagrams")?.textContent)
            .toContain("The diagrams are listed once the project is read.");
        expect(sent()).not.toContainEqual({ type: "listDiagrams" });

        await sendPage({ type: "projectInfo", project: PROJECT });
        expect(sent()).toContainEqual({ type: "listDiagrams" });
        expect(section("Diagrams")?.textContent).toContain("Loading...");
    });

    it("draws each diagram as an account is drawn, and opens one on a "
        + "click", async () => {
        await mount();
        await openProjectPage();
        await sendPage({ type: "diagrams", diagrams: [
            { name: "main", figures: 1 }, { name: "sales_2026", figures: 12 },
        ] });

        expect(entries()).toEqual(
            [["main", "1 figure"], ["sales_2026", "12 figures"]]);
        const sales = host.querySelectorAll(".diagram-entry")[1]!;
        expect(sales.querySelector(".account-picture.overview-icon-schemaDiagram"))
            .not.toBeNull();
        expect((sales as HTMLElement).dataset.tooltip)
            .toBe("Open the diagram sales_2026");

        posted.length = 0;
        await click(sales);
        expect(sent()).toEqual([{ type: "openDiagram", name: "sales_2026" }]);

        // A diagram saved: the list as the host sends it now.
        await sendPage({ type: "diagrams",
            diagrams: [{ name: "main", figures: 2 }] });
        expect(entries()).toEqual([["main", "2 figures"]]);
    });

    it("makes a new diagram from its heading's +, once the project is read",
        async () => {
            await mount();
            await click(tile("Web Shop"));
            const add = (): HTMLButtonElement => {
                return section("Diagrams")!.querySelector<HTMLButtonElement>(
                    "button[aria-label='New Schema Diagram']")!;
            };
            expect(add().dataset.tooltip).toBe("New Schema Diagram…");
            expect(add().disabled).toBe(true);

            await sendPage({ type: "projectInfo", project: PROJECT });
            expect(add().disabled).toBe(false);
            posted.length = 0;
            await click(add());
            expect(sent()).toEqual([{ type: "newDiagram" }]);
        });

    it("says the project has none, or why they could not be listed",
        async () => {
            await mount();
            await openProjectPage();
            await sendPage({ type: "diagrams", diagrams: [] });
            expect(section("Diagrams")?.textContent)
                .toContain("The project has no diagrams.");

            await sendPage({ type: "diagramsFailed", message: "busy" });
            expect(section("Diagrams")?.textContent)
                .toContain("Could not be listed: busy");
        });
});

describe("The MSM Project page's Schemas section", () => {
    const icons = (): string[] => {
        return [...host.querySelectorAll(".schema-icon-name")]
            .map((name) => { return name.textContent ?? ""; });
    };

    const iconOf = (name: string): Element | undefined => {
        return [...host.querySelectorAll(".schema-icon")].find((icon) => {
            return icon.querySelector(".schema-icon-name")?.textContent
                === name;
        });
    };

    const objectOf = (name: string): Element | undefined => {
        return [...host.querySelectorAll(".schema-object-row")].find((row) => {
            return row.querySelector(".schema-object-name")?.textContent
                === name;
        });
    };

    it("lists once the project is read, the project's schema opened and "
        + "its tables listed", async () => {
        await mount();
        posted.length = 0;
        await openProjectPage();

        expect(sent()).toEqual([
            { type: "listDiagrams" },
            { type: "listSchemas", filter: "", offset: 0 },
            { type: "listObjects", schema: "shop", objectType: "table",
                filter: "", offset: 0 },
        ]);

        await listSchemas();

        expect(icons()).toEqual(["shop", "sakila", "hr"]);
        expect(iconOf("shop")!.getAttribute("aria-selected")).toBe("true");
        expect(host.querySelector(".schema-panel")
            ?.getAttribute("aria-label")).toBe("shop");
    });

    it("draws a referenced schema with its own icon, opened as the "
        + "project's is", async () => {
        await mount();
        await openProjectPage();
        await listSchemas();

        expect(iconOf("shop")!.querySelector(".overview-icon-schema"))
            .not.toBeNull();
        const sakila = iconOf("sakila")!;
        expect(sakila.querySelector(".overview-icon-schemaReferenced"))
            .not.toBeNull();
        expect(sakila.querySelector(".overview-icon-schema")).toBeNull();
        expect((sakila as HTMLElement).dataset.tooltip)
            .toBe("sakila (referenced schema)");
        expect(sakila.hasAttribute("aria-disabled")).toBe(false);

        // A click opens it in place of the project's schema, and lists
        // its tables.
        posted.length = 0;
        await click(iconOf("sakila"));
        expect(sent()).toEqual([
            { type: "listObjects", schema: "sakila", objectType: "table",
                filter: "", offset: 0 },
        ]);
        expect(iconOf("sakila")!.getAttribute("aria-selected"))
            .toBe("true");
        expect(host.querySelector(".schema-panel")
            ?.getAttribute("aria-label")).toBe("sakila");
    });

    it("warns of a referenced schema msm could not read, on its icon and "
        + "above its objects", async () => {
        await mount();
        await openProjectPage();
        await listSchemas();

        const hr = iconOf("hr")!;
        expect(hr.querySelector(".codicon-warning")).not.toBeNull();
        expect(hr.querySelector(".overview-icon-schemaReferenced"))
            .toBeNull();
        expect((hr as HTMLElement).dataset.tooltip).toBe("hr (referenced "
            + "schema, could not be read): The folder ../hr.msm.project is "
            + "gone.");
        // The project's own schema, opened first, has no note.
        expect(host.querySelector(".schema-unreadable")).toBeNull();

        await click(hr);
        expect(host.querySelector(".schema-panel .schema-unreadable")
            ?.textContent?.trim()).toBe("msm could not read these objects "
            + "where they are kept, so they are those it had: The folder "
            + "../hr.msm.project is gone.");
        await click(iconOf("sakila"));
        expect(host.querySelector(".schema-unreadable")).toBeNull();
    });

    it("edits a referenced schema's table, as Object Details' header "
        + "does", async () => {
        await mount();
        await openProjectPage();
        await listSchemas();
        await click(iconOf("sakila"));
        await sendPage({ type: "objects", schema: "sakila",
            objectType: "table", filter: "", offset: 0, names: ["film"],
            more: false, pageSize: 50 });

        const film = objectOf("film")!;
        expect([...film.querySelectorAll(".schema-object-action")]
            .map((action) => { return action.getAttribute("aria-label"); }))
            .toEqual(["Edit Table... film"]);
        posted.length = 0;
        await click(film.querySelector(".schema-object-action"));
        expect(sent()).toEqual([
            { type: "objectAction", action: "editTable", schema: "sakila",
                name: "film" },
        ]);
    });

    it("adds and edits no schema: they are the project's", async () => {
        await mount();
        await openProjectPage();
        await listSchemas();

        const schemas = section("Schemas")!;
        expect(schemas.querySelector("[aria-label='Add Schema']")).toBeNull();
        expect(schemas.querySelector(".schema-entry-action")).toBeNull();
        // Filtered as a server's are.
        expect(schemas.querySelector("[aria-label='Filter the schemas']"))
            .not.toBeNull();
    });

    it("shows and edits a table of the project's schema", async () => {
        await mount();
        await openProjectPage();
        await listSchemas();
        await sendPage({ type: "objects", schema: "shop",
            objectType: "table", filter: "", offset: 0, names: ["orders"],
            more: false, pageSize: 50 });

        const orders = objectOf("orders")!;
        // A project's table is edited; nothing is selected from it.
        expect([...orders.querySelectorAll(".schema-object-action")]
            .map((action) => { return action.getAttribute("aria-label"); }))
            .toEqual(["Edit Table... orders"]);
        posted.length = 0;
        await click(orders.querySelector(".schema-object"));
        await click(orders.querySelector(".schema-object-action"));
        expect(sent()).toEqual([
            { type: "showObject", schema: "shop", objectType: "table",
                name: "orders" },
            { type: "objectAction", action: "editTable", schema: "shop",
                name: "orders" },
        ]);
    });

    it("keeps the project's schema closed once the user closed it, and "
        + "lists again when the host says its schemas changed", async () => {
        await mount();
        await openProjectPage();
        await listSchemas();
        await click(iconOf("shop"));
        expect(host.querySelector(".schema-panel")).toBeNull();

        // The project read again changes nothing here.
        posted.length = 0;
        await sendPage({ type: "projectInfo",
            project: { ...PROJECT, currentDevelopmentVersion: "1.0.2" } });
        expect(sent()).toEqual([]);
        expect(host.querySelector(".schema-panel")).toBeNull();

        await sendPage({ type: "schemasChanged" });
        expect(sent()).toEqual(
            [{ type: "listSchemas", filter: "", offset: 0 }]);
    });
    it("lists the opened schema's objects again when the host says its "
        + "schemas changed, each group with its filter", async () => {
        await mount();
        await openProjectPage();
        await listSchemas();

        // The tables filtered by the user.
        const panel = host.querySelector(".schema-panel")!;
        await click(panel.querySelector("[aria-label='Filter the tables']"));
        const filter = panel.querySelector<HTMLInputElement>(
            ".schema-filter");
        await act(async () => {
            filter!.value = "ord";
            filter!.dispatchEvent(new Event("input", { bubbles: true }));
            await Promise.resolve();
        });
        await act(async () => {
            await new Promise((resolve) => { setTimeout(resolve, 300); });
        });

        posted.length = 0;
        await sendPage({ type: "schemasChanged" });
        expect(sent()).toEqual([
            { type: "listSchemas", filter: "", offset: 0 },
            { type: "listObjects", schema: "shop", objectType: "table",
                filter: "ord", offset: 0 },
        ]);
        // Listed again, the tables' filter box shows it.
        await listSchemas();
        expect(host.querySelector<HTMLInputElement>(
            ".schema-panel .schema-filter")?.value).toBe("ord");
    });
});
