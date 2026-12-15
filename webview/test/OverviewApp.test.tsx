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

import type {
    IOverviewConnection,
    IOverviewDeployment,
    IOverviewProject,
} from "../../src/overview/overviewModel.js";
import type { OverviewHostMessage }
    from "../../src/overview/overviewProtocol.js";
import { closeCopyMenu } from "../src/contextMenu.js";
import { GREETING } from "../src/overview/HomePage.js";
import { OverviewApp } from "../src/overview/OverviewApp.js";
import { saveState } from "../src/vscodeApi.js";

let host: HTMLDivElement;

const LOCAL: IOverviewConnection = {
    uri: "mariadb://root@localhost:3306",
    kind: "gui",
    path: "/",
    address: "root@localhost:3306",
    isDefault: true,
    icon: "connectionMariaDBDefault",
};

const SHOP: IOverviewConnection = {
    uri: "mariadb://app@db:3307/shop",
    kind: "mcp",
    path: "/Production",
    caption: "Shop",
    color: "red",
    address: "app@db:3307/shop",
    isDefault: false,
    icon: "connectionMariaDB",
};

const send = async (message: OverviewHostMessage): Promise<void> => {
    await act(async () => {
        window.dispatchEvent(new MessageEvent("message", { data: message }));
        await Promise.resolve();
    });
};

const mount = async (showGreeting = true): Promise<void> => {
    await act(async () => {
        render(<OverviewApp />, host);
        await Promise.resolve();
    });
    await send({ type: "greeting", showGreeting });
    await send({
        type: "connections",
        connections: [LOCAL, SHOP],
        customFolders: ["/Empty"],
        folderColors: { "/Production": "blue" },
    });
};

/** @returns Each tile: its kind and caption. */
const tiles = (): string[] => {
    return [...host.querySelectorAll(".overview-tile")].map((tile) => {
        const kind = [...tile.classList].find((name) => {
            return name.startsWith("overview-tile-");
        })!.replace("overview-tile-", "");

        return `${kind}: ${tile.querySelector(".overview-tile-caption")
            ?.textContent ?? ""}`;
    });
};

const tile = (caption: string): HTMLElement => {
    const found = [...host.querySelectorAll<HTMLElement>(".overview-tile")]
        .find((node) => {
            return node.querySelector(".overview-tile-caption")
                ?.textContent === caption;
        });
    if (!found) {
        throw new Error(`No tile '${caption}'.`);
    }

    return found;
};

const click = async (element: Element): Promise<void> => {
    await act(async () => {
        (element as HTMLElement).click();
        await Promise.resolve();
    });
};

/**
 * @param title A section's title.
 *
 * @returns The captions of that section's tiles.
 */
const sectionTiles = (title: string): string[] => {
    const section = host.querySelector(`section[aria-label="${title}"]`);

    return [...section?.querySelectorAll(".overview-tile-caption") ?? []]
        .map((caption) => { return caption.textContent ?? ""; });
};

/**
 * @param label A section heading's button's tooltip.
 *
 * @returns The button.
 */
const action = (label: string): Element => {
    const found = host.querySelector(`button[aria-label="${label}"]`);
    if (!found) {
        throw new Error(`No button '${label}'.`);
    }

    return found;
};

/** @returns The breadcrumb's steps. */
const crumbs = (section = 0): string[] => {
    const breadcrumb = host.querySelectorAll(".overview-breadcrumb")[section];

    return [...breadcrumb?.querySelectorAll(".overview-crumb") ?? []]
        .map((crumb) => { return crumb.textContent ?? ""; });
};

beforeEach(() => {
    posted.length = 0;
    saveState(undefined);
    host = document.createElement("div");
    document.body.append(host);
});

afterEach(() => {
    closeCopyMenu();
    render(null, host);
    host.remove();
});

describe("OverviewApp", () => {
    it("asks for the connections, and says it is looking", async () => {
        await act(async () => {
            render(<OverviewApp />, host);
            await Promise.resolve();
        });

        expect(posted).toEqual([{ type: "ready" }]);
        expect(host.textContent).toContain("Looking for MariaDB connections");
    });

    it("greets and heads the tiles while the connections are looked for",
        async () => {
            await act(async () => {
                render(<OverviewApp />, host);
                await Promise.resolve();
            });

            await send({ type: "greeting", showGreeting: true });

            const order = [...host.querySelectorAll(
                ".overview-greeting, .overview-heading, .overview-message")]
                .map((element) => { return element.className; });
            // Each section's heading, with its own loading line under it.
            expect(order).toEqual([
                "overview-greeting",
                "overview-heading",
                "overview-message",
                "overview-heading",
                "overview-message",
                "overview-heading",
                "overview-message",
            ]);
            expect(host.querySelector(".overview-content-title")?.textContent
                ?.trim()).toBe("Database Connections");
            expect(host.querySelector(".overview-message")?.textContent)
                .toBe("Looking for MariaDB connections...");
        });

    it("greets, as MariaDB Shell Workbench, until the greeting is closed",
        async () => {
            await mount();

            expect(host.querySelector(".overview-title")?.textContent)
                .toBe("MariaDB Shell Workbench");
            expect(host.querySelector(".overview-description")?.textContent)
                .toBe(GREETING);

            await click(host.querySelector(".overview-close")!);

            expect(host.querySelector(".overview-greeting")).toBeNull();
            expect(posted).toContainEqual({ type: "closeGreeting" });
        });

    it("leaves the greeting out where it was closed before", async () => {
        await mount(false);

        expect(host.querySelector(".overview-greeting")).toBeNull();
        expect(tiles()).toContain("connection: root@localhost:3306");
    });

    it("shows folders first, then connections",
        async () => {
            await mount();

            expect(tiles()).toEqual([
                "folder: Empty",
                "folder: Production",
                "connection: root@localhost:3306",
            ]);
            expect(tile("root@localhost:3306")
                .querySelector(".overview-tile-description")?.textContent)
                .toBe("default");
            expect(crumbs()).toEqual(["/"]);
        });

    it("tints a folder's tile with its color, a connection's left edge",
        async () => {
            await mount();

            // The whole tile, through the tint its stylesheet mixes in.
            const production = tile("Production");
            expect(production.style.getPropertyValue("--tile-color"))
                .toBe("var(--vscode-charts-blue)");
            expect(tile("Empty").style.getPropertyValue("--tile-color"))
                .toBe("");

            await click(production);
            expect(tile("Shop").classList.contains("colored")).toBe(true);
            expect(tile("Shop").style.getPropertyValue("--tile-color"))
                .toBe("var(--vscode-charts-red)");
            // The Connections view's icon for each.
            expect(tile("Shop").querySelector(".overview-tile-icon")
                ?.classList.contains("overview-icon-connectionMariaDB"))
                .toBe(true);
        });

    it("goes into a folder, and back up with Back or the breadcrumb",
        async () => {
            await mount();

            await click(tile("Production"));

            expect(tiles()).toEqual([
                "back: Back",
                "connection: Shop",
            ]);
            expect(tile("Shop").querySelector(".overview-tile-description")
                ?.textContent).toBe("app@db:3307/shop · MCP");
            expect(crumbs()).toEqual(["/", "Production /"]);

            await click(tile("Back"));
            expect(crumbs()).toEqual(["/"]);

            await click(tile("Production"));
            await click(host.querySelector(".overview-crumb")!);
            expect(tiles()[0]).toBe("folder: Empty");
        });

    it("opens a connection's Database Instance page on its tile",
        async () => {
            await mount();

            await click(tile("root@localhost:3306"));

            expect(posted).toContainEqual({
                type: "openPage",
                page: {
                    kind: "instance",
                    connection: { uri: LOCAL.uri, kind: "gui" },
                },
            });
            expect(posted).not.toContainEqual(
                expect.objectContaining({ type: "open" }));
            expect(host.querySelector(".overview-page-toolbar")).not.toBeNull();
        });

    it("marks a polled connection's tile, and stops it on the mark",
        async () => {
            await mount();
            const badge = (): HTMLElement | null => {
                return tile("root@localhost:3306")
                    .querySelector(".overview-tile-badge");
            };
            expect(badge()).toBeNull();

            await send({ type: "connections",
                connections: [{ ...LOCAL, polled: true }, SHOP],
                customFolders: ["/Empty"],
                folderColors: { "/Production": "blue" } });
            expect(badge()?.getAttribute("aria-label"))
                .toBe("Polling the server's status every 3 seconds. "
                    + "Click to stop.");
            posted.length = 0;

            await click(badge()!);

            // The mark's own: the tile does not open.
            expect(posted).toEqual([{ type: "connectionAction",
                action: "stopPolling",
                connection: { uri: LOCAL.uri, kind: "gui" } }]);
        });

    it("adds a new connection in the folder shown", async () => {
        await mount();
        await click(tile("Production"));

        await click(action("New Connection..."));

        expect(posted).toContainEqual(
            { type: "newConnection", folder: "/Production" });
    });

    it("offers a connection's actions", async () => {
        await mount();
        const actions = [...tile("root@localhost:3306")
            .querySelectorAll<HTMLButtonElement>(".overview-tile-action")];

        expect(actions.map((button) => {
            return [button.getAttribute("aria-label"), button.disabled];
        })).toEqual([
            ["More Actions", false],
            ["New Notebook", false],
            ["New SQL Editor", false],
        ]);
        // The page draws their tooltips: a title's often does not show in
        // a webview.
        expect(actions.map((button) => { return button.dataset.tooltip; }))
            .toEqual(["More Actions", "New Notebook", "New SQL Editor"]);
        expect(host.querySelectorAll("[title]")).toHaveLength(0);
        expect(tile("root@localhost:3306").dataset.tooltip)
            .toBe(LOCAL.uri);

        posted.length = 0;
        await click(actions[2]!);
        await click(actions[1]!);
        expect(posted).toEqual([{
            type: "open",
            connection: { uri: LOCAL.uri, kind: "gui" },
            editor: "script",
        }, {
            type: "open",
            connection: { uri: LOCAL.uri, kind: "gui" },
            editor: "notebook",
        }]);
    });

    it("acts on a connection from its More Actions menu", async () => {
        await mount();
        posted.length = 0;

        await click(tile("root@localhost:3306")
            .querySelector("[aria-label='More Actions']")!);
        const items = [...document.querySelectorAll(".copyMenuItem")];

        expect(items.map((item) => { return item.textContent; })).toEqual(
            ["Edit Connection…", "Copy Connection URI", "Delete Connection…"]);
        // The menu's own click opens no editor.
        expect(posted).toEqual([]);

        await click(items[0]!);
        expect(posted).toEqual([{
            type: "connectionAction",
            action: "edit",
            connection: { uri: LOCAL.uri, kind: "gui" },
        }]);
    });

    it("leaves a folder that is gone for the nearest one still there",
        async () => {
            await mount();
            await click(tile("Production"));

            await send({
                type: "connections",
                connections: [LOCAL],
                customFolders: [],
                folderColors: {},
            });

            expect(crumbs()).toEqual(["/"]);
            expect(tiles()).toEqual([
                "connection: root@localhost:3306",
            ]);
        });

    it("starts in the folder of its one connection", async () => {
        await act(async () => {
            render(<OverviewApp />, host);
            await Promise.resolve();
        });
        await send({ type: "connections", connections: [],
            customFolders: [], folderColors: {} });
        expect(crumbs()).toEqual(["/"]);

        // The connection a sandbox deployment made.
        await send({ type: "connections",
            connections: [{ ...SHOP, path: "/Sandboxes" }],
            customFolders: [], folderColors: {} });

        expect(crumbs()).toEqual(["/", "Sandboxes /"]);
        expect(tiles()).toEqual([
            "back: Back",
            "connection: Shop",
        ]);
    });

    it("keeps an unpicked folder unpicked, and a landed one, across a reload",
        async () => {
            await mount(false);
            render(null, host);

            // Saved as none: the reload starts in its one connection's folder.
            await act(async () => {
                render(<OverviewApp />, host);
                await Promise.resolve();
            });
            await send({ type: "connections",
                connections: [{ ...SHOP, path: "/Sandboxes" }],
                customFolders: [], folderColors: {} });
            expect(crumbs()).toEqual(["/", "Sandboxes /"]);
            render(null, host);

            // Saved as landed: a second connection does not throw it out.
            await act(async () => {
                render(<OverviewApp />, host);
                await Promise.resolve();
            });
            await send({ type: "connections",
                connections: [LOCAL, { ...SHOP, path: "/Sandboxes" }],
                customFolders: [], folderColors: {} });
            expect(crumbs()).toEqual(["/", "Sandboxes /"]);
        });

    it("says why the connections could not be listed", async () => {
        await act(async () => {
            render(<OverviewApp />, host);
            await Promise.resolve();
        });

        await send({ type: "failed", section: "connections",
            message: "no server" });

        expect(host.querySelector(".overview-failed")?.textContent)
            .toBe("The connections could not be listed: no server");
    });
});

describe("MSM Projects", () => {
    const SHOP_PROJECT: IOverviewProject = {
        projectPath: "/work/shop.msm.project",
        path: "/Web",
        label: "shop",
        description: "1.0.1 · MCP",
        color: "green",
        // What the host worked out its row's menu offers.
        menu: [
            [
                { command: "mariadb.msm.showProjectInformation",
                    title: "Show MSM Project Information..." },
                { command: "mariadb.msm.openSchemaDiagram",
                    title: "Open Schema Diagram..." },
            ],
            [{ command: "mariadb.msm.editProject",
                title: "Edit MSM Project..." }],
            [{ command: "mariadb.msm.removeFromProjects",
                title: "Remove from MSM Projects" }],
        ],
    };
    const OLD_PROJECT: IOverviewProject = {
        projectPath: "/gone/old.msm.project",
        path: "/",
        label: "old",
        description: "missing",
        missing: true,
        menu: [[{ command: "mariadb.msm.removeFromProjects",
            title: "Remove from MSM Projects" }]],
    };

    const mountProjects = async (): Promise<void> => {
        await mount(false);
        await send({
            type: "projects",
            projects: [OLD_PROJECT, SHOP_PROJECT],
            customFolders: ["/Later"],
            folderColors: { "/Web": "blue" },
        });
    };

    it("is looked for between the connections and the deployments",
        async () => {
            await mount(false);

            expect(host.textContent).toContain(
                "Looking for MariaDB schema management projects...");
            expect(sectionTiles("MSM Projects")).toEqual([]);
        });

    it("files the projects in their folders, as the MSM Projects view "
        + "does", async () => {
        await mountProjects();

        expect(sectionTiles("MSM Projects"))
            .toEqual(["Later", "Web", "old"]);
        // A folder's color tints it; a missing project warns.
        expect(tile("Web").style.getPropertyValue("--tile-color"))
            .toBe("var(--vscode-charts-blue)");
        expect(tile("old").querySelector(".codicon-warning")).not.toBeNull();
        expect(tile("old").querySelector(".overview-tile-description")
            ?.textContent).toBe("missing");

        await click(tile("Web"));

        expect(sectionTiles("MSM Projects"))
            .toEqual(["Back", "shop"]);
        expect(crumbs(1)).toEqual(["/", "Web /"]);
        const shop = tile("shop");
        expect(shop.classList.contains("overview-tile-project")).toBe(true);
        expect(shop.classList.contains("colored")).toBe(true);
        expect(shop.querySelector(".overview-icon-msmProject")).not.toBeNull();
        expect(shop.querySelector(".overview-tile-description")?.textContent)
            .toBe("1.0.1 · MCP");
        expect(shop.dataset.tooltip).toBe("/work/shop.msm.project");
    });

    it("opens a project's page on its tile, and New MSM Project in the "
        + "folder shown", async () => {
        await mountProjects();
        await click(tile("Web"));
        posted.length = 0;

        await click(action("New MSM Project..."));
        expect(posted).toEqual([{ type: "newProject", folder: "/Web" }]);

        await click(tile("shop"));
        // Its page, and its row shown in the MSM Projects view.
        expect(posted.slice(-2)).toEqual([
            { type: "revealProject", projectPath: "/work/shop.msm.project" },
            { type: "openPage", page: { kind: "project",
                projectPath: "/work/shop.msm.project", label: "shop" } },
        ]);
        expect(host.querySelector(".overview-page-path")?.textContent)
            .toBe("Overview/MSM Projects/Web/MSM Project (shop)");
    });

    it("offers its row's commands over a project's tile", async () => {
        await mountProjects();
        await click(tile("Web"));
        posted.length = 0;
        const buttons = (caption: string): Array<[string | null, boolean]> => {
            return [...tile(caption).querySelectorAll<HTMLButtonElement>(
                ".overview-tile-action")].map((button) => {
                return [button.getAttribute("aria-label"), button.disabled];
            });
        };

        expect(buttons("shop")).toEqual([
            ["More Actions", false],
            ["Edit MSM Project", false],
            ["Open Schema Diagram", false],
        ]);
        expect(tile("shop").querySelector(".overview-icon-schemaDiagram"))
            .not.toBeNull();

        await click(tile("shop")
            .querySelector("[aria-label='More Actions']")!);
        const menu = [...document.querySelectorAll(
            ".copyMenuItem, .copyMenuSeparator")];
        expect(menu.map((item) => { return item.textContent; })).toEqual([
            "Show MSM Project Information...", "Open Schema Diagram...", "",
            "Edit MSM Project...", "",
            "Remove from MSM Projects",
        ]);
        // The menu and the buttons open no page.
        expect(posted).toEqual([]);

        await click(menu[5]!);
        await click(tile("shop")
            .querySelector("[aria-label='Edit MSM Project']")!);
        await click(tile("shop")
            .querySelector("[aria-label='Open Schema Diagram']")!);
        expect(posted).toEqual([
            { type: "projectCommand",
                command: "mariadb.msm.removeFromProjects",
                projectPath: "/work/shop.msm.project" },
            { type: "projectCommand", command: "mariadb.msm.editProject",
                projectPath: "/work/shop.msm.project" },
            { type: "projectDiagram",
                projectPath: "/work/shop.msm.project" },
        ]);
    });

    it("offers a missing project's tile only its removal", async () => {
        await mountProjects();

        expect([...tile("old").querySelectorAll<HTMLButtonElement>(
            ".overview-tile-action")].map((button) => {
            return button.disabled;
        })).toEqual([false, true, true]);
    });

    it("says why the projects could not be listed", async () => {
        await mount(false);

        await send({ type: "failed", section: "projects",
            message: "no msm" });

        expect(host.textContent).toContain(
            "The schema management projects could not be listed: no msm");
    });
});

describe("Database Deployments", () => {
    const SANDBOX: IOverviewDeployment = {
        port: 3310,
        path: "/Sandboxes",
        description: "13.1.1 · running · REST Daemon running",
        icon: { image: "sandboxDatabaseRunning" },
        // What the host worked out the sandbox and its daemon offer now.
        menu: [
            [
                { command: "mariadb.stopSandbox", title: "Stop Sandbox" },
                { command: "mariadb.deleteSandbox", title: "Delete Sandbox" },
            ],
            [
                { command: "mariadb.restd.stop", title: "Stop REST Daemon",
                    directory: "/restd/8443" },
                { command: "mariadb.restd.openLog",
                    title: "Open REST Daemon Log", directory: "/restd/8443" },
            ],
        ],
    };

    const mountDeployments = async (): Promise<void> => {
        await mount(false);
        await send({ type: "deployments", deployments: [SANDBOX] });
    };

    /** @returns The captions of the Database Deployments section's tiles. */
    const deploymentTiles = (): string[] => {
        return sectionTiles("Database Deployments");
    };

    it("is looked for below the connections, until listed", async () => {
        await mount(false);

        const titles = [...host.querySelectorAll(".overview-content-title")]
            .map((title) => { return title.textContent?.trim(); });
        expect(titles).toEqual(["Database Connections", "MSM Projects",
            "Database Deployments"]);
        expect(host.textContent).toContain("Looking for MariaDB deployments");
    });

    it("files the sandboxes in their folder",
        async () => {
            await mountDeployments();
            await click(tile("Back"));

            expect(deploymentTiles()).toEqual(["Sandboxes"]);

            await click(tile("Sandboxes"));

            expect(deploymentTiles()).toEqual(
                ["Back", "localhost:3310"]);
            expect(crumbs(2)).toEqual(["/", "Sandboxes /"]);
            // The connections' section stays where it was.
            expect(crumbs(0)).toEqual(["/"]);
            const sandbox = tile("localhost:3310");
            expect(sandbox.querySelector(".overview-tile-description")
                ?.textContent).toBe("13.1.1 · running · REST Daemon running");
            // Its row's image, drawn as a mask.
            expect(sandbox.querySelector(
                ".overview-tile-icon.overview-icon-sandboxDatabaseRunning"))
                .not.toBeNull();
        });

    it("opens no menu on a click on its tile, only from its hamburger",
        async () => {
            await mountDeployments();
            posted.length = 0;

            await click(tile("localhost:3310"));

            expect(document.querySelectorAll(".copyMenuItem")).toHaveLength(0);
            expect(posted).toEqual([]);
        });

    it("offers a sandbox's own commands over its tile, as the host does",
        async () => {
            await mountDeployments();
            posted.length = 0;
            const buttons = (): Array<[string | null, boolean]> => {
                return [...tile("localhost:3310").querySelectorAll<
                    HTMLButtonElement>(".overview-tile-action")]
                    .map((button) => {
                        return [button.getAttribute("aria-label"),
                            button.disabled];
                    });
            };

            // Running: Stop, not Start.
            expect(buttons()).toEqual([
                ["More Actions", false],
                ["Start Sandbox", true],
                ["Stop Sandbox", false],
            ]);

            await click(tile("localhost:3310")
                .querySelector("[aria-label='More Actions']")!);
            const menu = [...document.querySelectorAll<HTMLButtonElement>(
                ".copyMenuItem, .copyMenuSeparator")];
            // The sandbox's own, then its REST Daemon's in a submenu.
            expect(menu.map((item) => {
                return [item.textContent, item.disabled ?? false];
            })).toEqual([
                ["Start", true], ["Stop", false], ["", false],
                ["Delete ...", false], ["", false],
                ["REST Daemon", false],
            ]);
            expect(posted).toEqual([]);

            // Its commands as the host sent them.
            await click(menu[5]!);
            expect(posted).toEqual([]);
            const daemon = [...document.querySelectorAll<HTMLButtonElement>(
                ".copySubmenu .copyMenuItem")];
            expect(daemon.map((item) => { return item.textContent; }))
                .toEqual(["Stop REST Daemon", "Open REST Daemon Log"]);

            await click(daemon[0]!);
            expect(posted).toEqual([{ type: "deploymentCommand",
                command: "mariadb.restd.stop", port: 3310,
                directory: "/restd/8443" }]);
            posted.length = 0;

            await click(tile("localhost:3310")
                .querySelector("[aria-label='More Actions']")!);
            await click(document.querySelectorAll(".copyMenuItem")[2]!);
            await click(tile("localhost:3310")
                .querySelector("[aria-label='Stop Sandbox']")!);
            expect(posted).toEqual([
                { type: "deploymentCommand",
                    command: "mariadb.deleteSandbox", port: 3310 },
                { type: "deploymentCommand",
                    command: "mariadb.stopSandbox", port: 3310 },
            ]);

            // Busy: nothing.
            await send({ type: "deployments", deployments: [
                { ...SANDBOX, icon: { codicon: "loading~spin" },
                    menu: [[]] },
            ] });
            expect(buttons()).toEqual([
                ["More Actions", false],
                ["Start Sandbox", true],
                ["Stop Sandbox", true],
            ]);
        });

    it("disables REST Daemon for a sandbox with none set up",
        async () => {
            await mount(false);
            await send({ type: "deployments", deployments: [
                { ...SANDBOX, description: "13.1.1 · running",
                    menu: [SANDBOX.menu[0]!] },
            ] });

            await click(tile("localhost:3310")
                .querySelector("[aria-label='More Actions']")!);
            const daemon = [...document.querySelectorAll<HTMLButtonElement>(
                ".copyMenuItem")].find((item) => {
                return item.textContent === "REST Daemon";
            });
            expect(daemon?.disabled).toBe(true);
            await click(daemon!);
            expect(document.querySelector(".copySubmenu")).toBeNull();
        });

    it("spins while busy", async () => {
        await mount(false);
        await send({ type: "deployments", deployments: [
            { ...SANDBOX, icon: { codicon: "loading~spin" }, menu: [[]] },
        ] });

        expect(tile("localhost:3310").querySelector(
            ".codicon-loading.codicon-modifier-spin")).not.toBeNull();
    });

    it("starts in the folder of its one sandbox, and stays there",
        async () => {
            await mount(false);
            await send({ type: "deployments", deployments: [] });
            expect(deploymentTiles()).toEqual([]);

            // The first sandbox, made from the overview.
            await send({ type: "deployments", deployments: [SANDBOX] });
            expect(crumbs(2)).toEqual(["/", "Sandboxes /"]);

            await send({ type: "deployments", deployments: [
                SANDBOX, { ...SANDBOX, port: 3311 },
            ] });
            expect(deploymentTiles()).toEqual(
                ["Back", "localhost:3310", "localhost:3311"]);
        });

    it("stays at the top level once the user went back to it", async () => {
        await mountDeployments();
        await click(tile("Back"));

        await send({ type: "deployments", deployments: [SANDBOX] });

        expect(crumbs(2)).toEqual(["/"]);
    });

    it("opens the New Deployment wizard", async () => {
        await mountDeployments();
        posted.length = 0;

        await click(action("New Deployment..."));

        expect(posted).toEqual([{ type: "newDeployment" }]);
    });

    it("says why the deployments could not be listed", async () => {
        await mount(false);

        await send({ type: "failed", section: "deployments",
            message: "no sandboxes" });

        expect(host.textContent)
            .toContain("The deployments could not be listed: no sandboxes");
    });
});

describe("The home page's sections", () => {
    /**
     * @param title A section's title.
     *
     * @returns Its heading's button, which collapses and expands it.
     */
    const toggle = (title: string): HTMLButtonElement => {
        return host.querySelector<HTMLButtonElement>(
            `section[aria-label="${title}"] .overview-content-title`)!;
    };

    it("collapse and expand by their title, the twistie left of their "
        + "icon, kept by the host", async () => {
        await mount(false);
        const connections = toggle("Database Connections");
        expect(connections.getAttribute("aria-expanded")).toBe("true");
        expect([...connections.children].map((child) => {
            return child.className;
        })).toEqual([
            "overview-section-twistie codicon codicon-chevron-down",
            "overview-section-icon overview-section-icon-connections",
        ]);

        posted.length = 0;
        await click(connections);

        expect(posted).toEqual([{ type: "setCollapsed",
            section: "home.connections", collapsed: true }]);
        expect(connections.getAttribute("aria-expanded")).toBe("false");
        expect(connections.firstElementChild?.classList
            .contains("codicon-chevron-right")).toBe(true);
        // Its tiles and its folder trail go; the others' stay.
        expect(sectionTiles("Database Connections")).toEqual([]);
        expect(host.querySelector(
            "section[aria-label='Database Connections'] .overview-breadcrumb"))
            .toBeNull();
        expect(host.querySelector(
            "section[aria-label='Database Connections']")?.classList
            .contains("collapsed")).toBe(true);

        // As another tab collapsed them: the host's state.
        await send({ type: "collapsed", sections: {
            "home.connections": false, "home.deployments": true } });
        expect(sectionTiles("Database Connections")).not.toEqual([]);
        expect(toggle("Database Deployments").getAttribute("aria-expanded"))
            .toBe("false");
    });

    it("opens the section a sub-page's path goes to", async () => {
        await mount(false);
        await send({ type: "collapsed",
            sections: { "home.connections": true } });
        await send({ type: "showHome",
            target: { section: "connections", folder: "/" } });

        expect(toggle("Database Connections").getAttribute("aria-expanded"))
            .toBe("true");
        expect(posted).toContainEqual({ type: "setCollapsed",
            section: "home.connections", collapsed: false });
    });
});

describe("The home page's section headings", () => {
    /**
     * @param title A section's title.
     *
     * @returns The tooltips of the buttons at its heading's right end.
     */
    const actions = (title: string): string[] => {
        return [...host.querySelectorAll(`section[aria-label="${title}"] `
            + ".overview-heading-actions > button")].map((button) => {
            return button.getAttribute("aria-label") ?? "";
        });
    };

    /**
     * @param title A section's title.
     * @param label One of its heading's buttons.
     *
     * @returns The button.
     */
    const actionIn = (title: string, label: string): Element => {
        return host.querySelector(`section[aria-label="${title}"] `
            + `.overview-heading-actions > [aria-label="${label}"]`)!;
    };

    it("have New, Open and New Folder, then the filter last, in place of "
        + "a New tile", async () => {
        await mount(false);

        expect(actions("Database Connections")).toEqual([
            "New Connection...", "New Folder...", "Filter the connections"]);
        expect(actions("MSM Projects")).toEqual([
            "New MSM Project...", "Open MSM Project...", "New Folder...",
            "Filter the schema management projects"]);
        // The deployments' folders are the view's own.
        expect(actions("Database Deployments")).toEqual([
            "New Deployment...", "Filter the deployments"]);
        // Dimmed as a view's actions are: their icons, by the stylesheet.
        expect(host.querySelector(".overview-heading-actions .codicon"))
            .not.toBeNull();
        expect(host.querySelector(".overview-tile-createNew")).toBeNull();

        await click(tile("Production"));
        posted.length = 0;
        await click(actionIn("Database Connections", "New Folder..."));
        await click(actionIn("MSM Projects", "New Folder..."));
        await click(actionIn("MSM Projects", "Open MSM Project..."));
        expect(posted).toEqual([
            { type: "newFolder", section: "connections",
                folder: "/Production" },
            { type: "newFolder", section: "projects", folder: "/" },
            { type: "openProject", folder: "/" },
        ]);
    });

    it("filter the folder shown by the start of the names, whatever their "
        + "case", async () => {
        await mount(false);
        posted.length = 0;
        await click(actionIn("Database Connections",
            "Filter the connections"));
        const filter = host.querySelector<HTMLInputElement>(
            "section[aria-label='Database Connections'] .schema-filter")!;
        const type = async (text: string): Promise<void> => {
            await act(async () => {
                filter.value = text;
                filter.dispatchEvent(new Event("input", { bubbles: true }));
                await Promise.resolve();
            });
            await act(async () => {
                await new Promise((resolve) => { setTimeout(resolve, 300); });
            });
        };

        await type("pro");
        expect(sectionTiles("Database Connections")).toEqual(["Production"]);

        await type("ROOT");
        expect(sectionTiles("Database Connections"))
            .toEqual(["root@localhost:3306"]);

        await type("x");
        expect(sectionTiles("Database Connections")).toEqual([]);
        expect(host.querySelector("section[aria-label='Database Connections']")
            ?.textContent).toContain("No name here starts with \"x\".");
        // Nothing is asked of the host: the page has every connection.
        expect(posted.filter((message) => {
            return (message as { type: string }).type !== "setCollapsed";
        })).toEqual([]);
    });

    it("say so where there is nothing, and where a folder is empty",
        async () => {
            await mount(false);
            await send({ type: "projects", projects: [],
                customFolders: ["/Later"], folderColors: {} });

            expect(sectionTiles("MSM Projects")).toEqual(["Later"]);
            await click(tile("Later"));
            expect(sectionTiles("MSM Projects")).toEqual(["Back"]);
            expect(host.querySelector("section[aria-label='MSM Projects']")
                ?.textContent).toContain("This folder is empty.");

            await send({ type: "deployments", deployments: [] });
            expect(host.querySelector(
                "section[aria-label='Database Deployments']")?.textContent)
                .toContain("No deployments yet.");
        });
});
