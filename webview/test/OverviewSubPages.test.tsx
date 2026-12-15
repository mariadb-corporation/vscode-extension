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

import type { IInstanceInfo }
    from "../../src/overview/instance/instanceModel.js";
import type { IOverviewConnection }
    from "../../src/overview/overviewModel.js";
import {
    pageKey,
    type IInstancePageRef,
    type OverviewHostMessage,
    type OverviewWebviewMessage,
} from "../../src/overview/overviewProtocol.js";
import { infoRows } from "../src/overview/instance/InstancePage.js";
import { formatFigure, gapsOf, ticksOf }
    from "../src/overview/instance/StatusCards.js";
import { OverviewApp } from "../src/overview/OverviewApp.js";
import { saveState } from "../src/vscodeApi.js";

let host: HTMLDivElement;

const LOCAL: IOverviewConnection = {
    uri: "mariadb://root@localhost:3306",
    kind: "gui",
    path: "/",
    address: "root@localhost:3306",
    isDefault: false,
    icon: "connectionMariaDB",
};

const SANDBOX: IOverviewConnection = {
    uri: "mariadb://dba@localhost:3311",
    kind: "gui",
    path: "/Sandboxes",
    address: "dba@localhost:3311",
    isDefault: false,
    icon: "connectionMariaDB",
};

const PAGE: IInstancePageRef = {
    kind: "instance",
    connection: { uri: SANDBOX.uri, kind: "gui" },
};

const INFO: IInstanceInfo = {
    hostname: "db1",
    socket: "/tmp/mysql.sock",
    port: "3311",
    version: "11.8.2-MariaDB",
    versionComment: "MariaDB Server",
    compileOs: "osx10.20",
    compileMachine: "arm64",
    uptime: 3720,
    readAt: Date.UTC(2026, 11, 7, 12, 0, 0),
    features: [
        { name: "Performance Schema", state: "on" },
        { name: "Galera Cluster", state: "n/a" },
        { name: "Storage Engines", state: "on", detail: "SPIDER, S3" },
    ],
    directories: [
        { name: "Data Directory", path: "/var/lib/mysql/" },
        { name: "General Log", state: "off", path: "/var/lib/mysql/db1.log" },
    ],
};

const send = async (message: OverviewHostMessage): Promise<void> => {
    await act(async () => {
        window.dispatchEvent(new MessageEvent("message", { data: message }));
        await Promise.resolve();
    });
};

const sendConnections = async (
    connections: IOverviewConnection[] = [LOCAL, SANDBOX],
): Promise<void> => {
    await send({
        type: "connections",
        connections,
        customFolders: [],
        folderColors: {},
    });
};

const mount = async (fixedPage?: IInstancePageRef): Promise<void> => {
    await act(async () => {
        render(<OverviewApp fixedPage={fixedPage} />, host);
        await Promise.resolve();
    });
    await send({ type: "greeting", showGreeting: false });
    await sendConnections();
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

/** @returns The toolbar's path, step by step. */
const path = (): string[] => {
    return [...host.querySelectorAll(".overview-page-path .overview-crumb")]
        .map((step) => { return step.textContent ?? ""; });
};

const step = (label: string): Element | undefined => {
    return [...host.querySelectorAll(".overview-page-path .overview-crumb")]
        .find((node) => { return node.textContent === label; });
};

/** Opens the sandbox's page from its tile, in its folder. */
const openSandboxPage = async (): Promise<void> => {
    await click(host.querySelector(".overview-tile-folder"));
    await click(tile("dba@localhost:3311"));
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

describe("A sub-page of the overview", () => {
    it("shows its path, the connection's folders in it", async () => {
        await mount();
        await openSandboxPage();

        expect(path()).toEqual([
            "Overview",
            "Database Connections",
            "Sandboxes",
            "Database Instance (dba@localhost:3311)",
        ]);
        expect(host.querySelector(".overview-page-path .overview-crumb.current")
            ?.textContent).toBe("Database Instance (dba@localhost:3311)");
        expect(posted).toContainEqual({ type: "openPage", page: PAGE });
        expect(host.querySelector(".overview-tile")).toBeNull();
    });

    it("goes back home by its path, to the folder of a step", async () => {
        await mount();
        await openSandboxPage();
        posted.length = 0;

        await click(step("Database Connections"));

        expect(posted).toEqual([{ type: "closePage" }]);
        expect(host.querySelector(".overview-page-toolbar")).toBeNull();
        expect(tile("root@localhost:3306")).toBeDefined();

        await click(tile("Sandboxes"));
        await click(tile("dba@localhost:3311"));
        await click(step("Sandboxes"));
        expect(tile("dba@localhost:3311")).toBeDefined();

        await click(tile("dba@localhost:3311"));
        await click(step("Overview"));
        expect(host.querySelector(".overview-page-toolbar")).toBeNull();
    });

    it("moves out into a tab of its own, and leaves home here", async () => {
        await mount();
        await openSandboxPage();
        posted.length = 0;

        await click(host.querySelector(".overview-page-move"));

        expect(posted).toEqual([
            { type: "movePageOut", page: PAGE },
            { type: "closePage" },
        ]);
        expect(host.querySelector(".overview-page-toolbar")).toBeNull();
    });

    it("is back after a reload, and its controller started again",
        async () => {
            saveState({ page: PAGE });

            await mount();

            expect(posted.slice(0, 2)).toEqual([
                { type: "ready" },
                { type: "openPage", page: PAGE },
            ]);
            expect(path().at(-1)).toBe("Database Instance (dba@localhost:3311)");
        });

    it("goes home where the host asks, and where its connection is gone",
        async () => {
            await mount();
            await openSandboxPage();

            await send({ type: "showHome",
                target: { section: "connections", folder: "/" } });
            expect(host.querySelector(".overview-page-toolbar")).toBeNull();
            expect(tile("root@localhost:3306")).toBeDefined();

            await click(tile("Sandboxes"));
            await click(tile("dba@localhost:3311"));
            posted.length = 0;
            await sendConnections([LOCAL]);
            expect(posted).toEqual([{ type: "closePage" }]);
            expect(host.querySelector(".overview-page-toolbar")).toBeNull();
        });

    it("shows the sub-page the host asks for, from home or another page",
        async () => {
            await mount();
            posted.length = 0;

            await send({ type: "showPage", page: PAGE });
            expect(posted).toEqual([{ type: "openPage", page: PAGE }]);
            expect(host.querySelector(".overview-page-toolbar")).not.toBeNull();

            // Asked again for the page shown: nothing new to start.
            posted.length = 0;
            await send({ type: "showPage", page: PAGE });
            expect(posted).toEqual([]);
        });

    it("collapses a section, kept by the host", async () => {
        await mount();
        await openSandboxPage();
        const toggle = host.querySelector(".overview-subsection-toggle");

        await click(toggle);

        expect(posted).toContainEqual({ type: "setCollapsed",
            section: "instance.status", collapsed: true });
        expect(host.querySelector(".page-title")).toBeNull();
        expect(toggle?.getAttribute("aria-expanded")).toBe("false");

        // As another tab of the workspace changed it.
        await send({ type: "collapsed",
            sections: { "instance.status": false } });
        expect(host.querySelector(".page-title")).not.toBeNull();
    });

    it("starts the server's directories and features collapsed, and "
        + "expands them apart", async () => {
        await mount();
        await openSandboxPage();
        await send({ type: "page", key: pageKey(PAGE),
            message: { type: "instanceInfo", info: INFO } });
        const bodies = (): boolean[] => {
            return [...host.querySelectorAll(
                ".overview-subsection.minor")].map((section) => {
                return section.querySelector(".overview-subsection-body")
                    !== null;
            });
        };
        expect(bodies()).toEqual([false, false]);

        await click(host.querySelector(".overview-subsection.minor[aria-label="
            + "'Available Server Features'] .overview-subsection-toggle"));

        expect(posted).toContainEqual({ type: "setCollapsed",
            section: "instance.features", collapsed: false });
        expect(bodies()).toEqual([false, true]);
    });
});

describe("A moved out sub-page", () => {
    it("shows its page alone, its path showing the overview's tab",
        async () => {
            await mount(PAGE);

            expect(posted.slice(0, 2)).toEqual([
                { type: "ready" },
                { type: "openPage", page: PAGE },
            ]);
            expect(host.querySelector(".overview-page-move")).toBeNull();
            posted.length = 0;

            await click(step("Sandboxes"));

            expect(posted).toEqual([{ type: "showOverview",
                target: { section: "connections", folder: "/Sandboxes" } }]);
            expect(path().at(-1))
                .toBe("Database Instance (dba@localhost:3311)");
        });

    it("closes where its connection is gone", async () => {
        await mount(PAGE);
        posted.length = 0;

        await sendConnections([LOCAL]);

        expect(posted).toEqual([{ type: "closePage" }]);
    });
});

describe("The Database Instance page", () => {
    const key = pageKey(PAGE);

    it("connects, then shows what was read of the server", async () => {
        await mount(PAGE);

        expect(host.querySelector(".instance-status")?.textContent)
            .toContain("Connecting...");
        expect(host.querySelector(".page-name")?.textContent)
            .toBe("dba@localhost:3311");
        // The state at the right of the label: its text, then its dot.
        expect(host.querySelector(".instance-label-line")?.textContent)
            .toBe("ConnectionConnecting...");
        expect(host.querySelector(".instance-status")?.lastElementChild
            ?.classList.contains("instance-dot")).toBe(true);

        // The edit button right of the label opens the connection's editor.
        const edit = host.querySelector<HTMLButtonElement>(
            ".page-label .page-label-edit")!;
        expect(edit.dataset.tooltip).toBe("Edit Connection");
        posted.length = 0;
        await click(edit);
        expect(posted).toEqual([{ type: "connectionAction", action: "edit",
            connection: PAGE.connection }]);

        // Another page's message is not this one's.
        await send({ type: "page", key: "instance:gui:other",
            message: { type: "instanceInfo", info: INFO } });
        expect(host.querySelector(".page-facts")).toBeNull();

        await send({ type: "page", key,
            message: { type: "instanceInfo", info: INFO } });
        expect(host.querySelector(".instance-status")?.textContent)
            .toContain("Running");
        const labels = [...host.querySelectorAll(
            ".page-title + .page-facts dt")]
            .map((node) => { return node.textContent; });
        expect(labels).toEqual(["Host:", "Socket:", "Port:", "Version:",
            "Compiled For:", "Running Since:"]);
        expect(host.querySelector(".page-facts")?.textContent)
            .toContain("11.8.2-MariaDB (MariaDB Server)");

        // The directories first, then the features, under the header,
        // each a section of its own, here expanded.
        await send({ type: "collapsed", sections: {
            "instance.directories": false, "instance.features": false } });
        const minor = [...host.querySelectorAll(
            ".overview-subsection.minor")];
        expect(minor.map((section) => {
            return section.getAttribute("aria-label");
        })).toEqual(["Server Directories", "Available Server Features"]);
        const [directories, features] = minor.map((detail) => {
            return [...detail.querySelectorAll("dd")].map((value) => {
                return `${value.previousElementSibling?.textContent ?? ""} ${
                    value.textContent ?? ""}`;
            });
        });
        expect(features).toEqual(["Performance Schema: On",
            "Galera Cluster: n/a", "Storage Engines: OnSPIDER, S3"]);
        expect(directories).toEqual(["Data Directory: /var/lib/mysql/",
            "General Log: Off/var/lib/mysql/db1.log"]);
    });

    it("draws the live status as it comes", async () => {
        await mount(PAGE);
        const figures = (title: string): string[] => {
            return [...host.querySelectorAll(
                `.status-card[aria-label="${title}"] .status-figure-value`)]
                .map((node) => { return node.textContent ?? ""; });
        };

        expect(figures("Connections")).toEqual(["-", "-"]);

        await send({ type: "page", key, message: { type: "statusHistory",
            points: [{ at: 0, connected: 3, running: 1 }] } });
        await send({ type: "page", key, message: { type: "statusPoint",
            point: { at: 3000, connected: 4, running: 0, sent: 2048,
                received: 512 } } });

        expect(figures("Connections")).toEqual(["4", "0"]);
        expect(figures("Traffic")).toEqual(["2 KB/s", "512 B/s"]);
        const line = host.querySelector(
            ".status-card[aria-label=\"Connections\"] .status-line");
        expect(line?.getAttribute("d")).toMatch(/^M.*L/u);

        // A failed read stops the poll: Not Reachable, with Connect, and
        // no red text over the cards.
        await send({ type: "page", key, message: { type: "statusFailed",
            message: "Lost connection" } });
        expect(host.textContent).not.toContain("Lost connection");
        expect(host.querySelector(".instance-status")?.textContent)
            .toContain("Not Reachable");
        expect(host.querySelector(".instance-connect")).not.toBeNull();
    });

    it("says a missing privilege by its pause button, which tries again",
        async () => {
            await mount(PAGE);
            await send({ type: "page", key,
                message: { type: "instanceInfo", info: INFO } });
            const denied = "MySQL Error (1227): Access denied; you need the "
                + "PROCESS privilege(s) for this operation.";
            await send({ type: "page", key, message: { type: "statusDenied",
                message: denied } });

            const mark = host.querySelector(".instance-poll-mark");
            expect(mark?.classList.contains("denied")).toBe(true);
            expect(mark?.querySelector(".codicon-warning")).not.toBeNull();
            expect(mark?.getAttribute("data-tooltip")).toBe("You lack the "
                + `privileges to read the server's status: ${denied.slice(0,
                    -1)}. Click to try again.`);
            const note = host.querySelector(
                ".overview-subsection-actions .instance-denied");
            expect(note?.textContent)
                .toBe("Missing privileges to read the server's status");
            expect(note?.getAttribute("data-tooltip")).toBe(denied);
            // Reached: no Not Reachable, no Connect.
            expect(host.querySelector(".instance-connect")).toBeNull();
            posted.length = 0;

            await click(mark);

            expect(posted).toEqual([{ type: "page", key,
                message: { type: "resumeStatus" } }]);
            expect(host.querySelector(".instance-denied")).toBeNull();
        });

    it("pauses the poll on its button, and resumes it", async () => {
        await mount(PAGE);
        await send({ type: "page", key,
            message: { type: "instanceInfo", info: INFO } });
        await send({ type: "page", key, message: { type: "statusPoint",
            point: { at: 3000, connected: 4 } } });
        const mark = (): Element | null => {
            // At the Server Status heading's right end.
            return host.querySelector(".overview-subsection-heading "
                + ".overview-subsection-actions .instance-poll-mark");
        };
        posted.length = 0;

        await click(mark());
        expect(posted).toEqual([{ type: "page", key,
            message: { type: "pauseStatus" } }]);

        // Paused, here or by the mark on the connection's tile.
        await send({ type: "page", key,
            message: { type: "statusStopped" } });
        expect(mark()?.classList.contains("paused")).toBe(true);
        expect(mark()?.querySelector(".codicon-debug-pause")).not.toBeNull();
        posted.length = 0;

        await click(mark());

        expect(posted).toEqual([{ type: "page", key,
            message: { type: "resumeStatus" } }]);
        expect(mark()?.classList.contains("paused")).toBe(false);
        expect(mark()?.querySelector(".codicon-debug-pause")).toBeNull();
        // What was drawn stays.
        expect(host.querySelector(".status-figure-value")?.textContent)
            .toBe("4");
    });

    it("writes figures short, and finds the stretches without samples",
        () => {
            expect(formatFigure(0, "count")).toBe("0");
            expect(formatFigure(0.333, "count")).toBe("0.3");
            expect(formatFigure(1500, "count")).toBe("1.5K");
            // Rounded as written before the prefix is picked.
            expect(formatFigure(999.6, "count")).toBe("1.0K");
            expect(formatFigure(1023.7, "bytes")).toBe("1.0 KB");
            expect(formatFigure(1024 * 1024 * 47, "bytes")).toBe("47 MB");
            expect(ticksOf(8, "count")).toEqual([0, 5]);
            expect(ticksOf(381 * 1024 * 1024, "bytes")).toEqual(
                [0, 200 * 1024 * 1024]);
            expect(gapsOf([{ at: 0 }, { at: 3000 }, { at: 60000 },
                { at: 63000 }])).toEqual([[3000, 60000]]);
        });

    it("says the server is not reachable, and connects again", async () => {
        await mount(PAGE);

        await send({ type: "page", key,
            message: { type: "instanceFailed", message: "Access denied" } });
        expect(host.querySelector(".instance-status")?.textContent)
            .toContain("Not Reachable");
        // Why, only as the state's tooltip: nothing in red on the page.
        expect(host.textContent).not.toContain("Access denied");
        expect(host.querySelector(".instance-status")
            ?.getAttribute("data-tooltip")).toBe("Access denied");
        // Nothing to poll: the pause button is disabled, and says why.
        const mark = host.querySelector<HTMLButtonElement>(
            ".instance-poll-mark");
        expect(mark?.disabled).toBe(true);
        expect(mark?.getAttribute("data-tooltip")).toBe("The server's "
            + "status is polled once the server is reached.");
        const connect = host.querySelector(".instance-connect");
        expect(connect?.textContent?.trim()).toBe("Connect");
        posted.length = 0;

        await click(connect);

        expect(posted).toEqual([{ type: "page", key,
            message: { type: "retry" } }]);
        expect(host.querySelector(".instance-status")?.textContent)
            .toContain("Connecting...");
    });

    it("says n/a for what the server did not say", () => {
        const rows = infoRows({ version: "11.8.2-MariaDB", readAt: 0,
            features: [], directories: [] });

        expect(rows).toEqual([
            ["Host", "n/a"],
            ["Socket", "n/a"],
            ["Port", "n/a"],
            ["Version", "11.8.2-MariaDB"],
            ["Compiled For", "n/a"],
            ["Running Since", "n/a"],
        ]);
        expect(infoRows(INFO)[5]![1]).toMatch(/\(1h 2m\)$/u);
    });
});

/** @returns What the page sent its controller, in order. */
const sent = (): unknown[] => {
    return posted.flatMap((message) => {
        const sentOut = message as unknown as OverviewWebviewMessage;

        return sentOut.type === "page" ? [sentOut.message] : [];
    });
};

describe("The Database Instance page's Schemas section", () => {
    const key = pageKey(PAGE);

    const section = (): Element | null => {
        return host.querySelector("section[aria-label='Schemas']");
    };

    const icons = (): string[] => {
        return [...host.querySelectorAll(".schema-icon:not(.schema-more)")]
            .map((icon) => {
            return icon.getAttribute("data-tooltip") ?? "";
        });
    };

    const iconOf = (name: string): Element | undefined => {
        return [...host.querySelectorAll(".schema-icon:not(.schema-more)")]
            .find((icon) => {
            return icon.getAttribute("data-tooltip") === name;
        });
    };

    /** A schema's entry in the grid: its icon and its hover button. */
    const entryOf = (name: string): Element | null | undefined => {
        return iconOf(name)?.parentElement;
    };

    /** Mounts the page and reaches the server. */
    const reach = async (): Promise<void> => {
        await mount(PAGE);
        expect(section()?.textContent).toContain(
            "The schemas are listed once the server is reached.");
        expect(sent()).not.toContainEqual(expect.objectContaining(
            { type: "listSchemas" }));
        await send({ type: "page", key,
            message: { type: "instanceInfo", info: INFO } });
    };

    /** Waits out the filter's pause in typing. */
    const pause = async (): Promise<void> => {
        await act(async () => {
            await new Promise((resolve) => { setTimeout(resolve, 300); });
        });
    };

    it("lists the schemas once the server is reached, a page at a time",
        async () => {
            await reach();

            expect(sent()).toEqual([
                { type: "listSchemas", filter: "", offset: 0 }]);
            expect(section()?.textContent).toContain("Loading...");

            await send({ type: "page", key, message: { type: "schemas", system: [], offset: 0, pageSize: 2,
                filter: "", names: ["sakila", "world_x-data"], more: true } });
            expect(icons()).toEqual(["sakila", "world_x-data"]);
            // A break is allowed after `_` and `-`.
            expect(iconOf("world_x-data")?.querySelectorAll("wbr"))
                .toHaveLength(2);
            posted.length = 0;

            // The grid's last entry, as the Connections view's row.
            const more = host.querySelector(".schema-grid > .schema-more");
            expect(more?.previousElementSibling).toBe(entryOf("world_x-data"));
            expect(more?.textContent).toBe("Load 2 more...");
            expect(more?.getAttribute("data-tooltip"))
                .toBe("2 shown so far. Click to list the next 2.");

            // Only the next batch, after those shown.
            await click(more);
            expect(sent()).toEqual([
                { type: "listSchemas", filter: "", offset: 2 }]);
            expect(more?.textContent).toBe("Loading...");
            await send({ type: "page", key, message: { type: "schemas", system: [],
                offset: 2, pageSize: 2, filter: "", names: ["zoo"],
                more: false } });
            expect(icons()).toEqual(["sakila", "world_x-data", "zoo"]);
            expect(host.querySelector(".schema-more")).toBeNull();

            // A batch that does not follow those shown is stale.
            await send({ type: "page", key, message: { type: "schemas", system: [],
                offset: 7, pageSize: 2, filter: "", names: ["late"],
                more: false } });
            expect(icons()).toEqual(["sakila", "world_x-data", "zoo"]);
        });

    it("filters by the start of the names, after a pause in typing",
        async () => {
            await reach();
            await send({ type: "page", key, message: { type: "schemas", system: [], offset: 0, pageSize: 2,
                filter: "", names: ["sakila", "world"], more: false } });
            posted.length = 0;

            // A button, until clicked: then the text box, typed into.
            expect(host.querySelector(".schema-filter")).toBeNull();
            await click(host.querySelector(
                ".overview-subsection-actions .schema-filter-button.permanent"));
            const filter = host.querySelector<HTMLInputElement>(
                ".overview-subsection-actions .schema-filter-box "
                + ".schema-filter");
            expect(document.activeElement).toBe(filter);
            expect(filter?.previousElementSibling?.classList
                .contains("codicon-filter")).toBe(true);
            await act(async () => {
                filter!.value = "wor";
                filter!.dispatchEvent(new Event("input", { bubbles: true }));
                await Promise.resolve();
            });
            expect(sent()).toEqual([]);
            await pause();
            expect(sent()).toEqual([
                { type: "listSchemas", filter: "wor", offset: 0 }]);

            // A listing for the filter before is stale.
            await send({ type: "page", key, message: { type: "schemas", system: [], offset: 0, pageSize: 2,
                filter: "", names: ["sakila", "world"], more: false } });
            expect(icons()).toEqual([]);
            await send({ type: "page", key, message: { type: "schemas", system: [], offset: 0, pageSize: 2,
                filter: "wor", names: [], more: false } });
            expect(section()?.textContent).toContain(
                "No schema's name starts with \"wor\".");
        });

    it("keeps what it listed when collapsed and expanded again", async () => {
        await reach();
        await send({ type: "page", key, message: { type: "schemas", system: [], offset: 0,
            pageSize: 2, filter: "", names: ["sakila", "world"],
            more: false } });
        posted.length = 0;
        const toggle = section()!.querySelector(".overview-subsection-toggle");

        await click(toggle);
        await click(toggle);

        expect(sent()).not.toContainEqual(expect.objectContaining(
            { type: "listSchemas" }));
        expect(icons()).toEqual(["sakila", "world"]);
    });

    it("says why the schemas could not be listed", async () => {
        await reach();
        await send({ type: "page", key, message: { type: "schemasFailed",
            filter: "", offset: 0, message: "Lost connection" } });

        expect(host.querySelector(".schema-error")?.textContent)
            .toBe("Could not be listed: Lost connection");
    });

    it("opens a schema's tab under its icon's row", async () => {
        // Two icons a row, as the grid lays them out.
        const real = window.getComputedStyle;
        window.getComputedStyle = (element, pseudo) => {
            const style = real(element, pseudo);

            return element.classList.contains("schema-grid")
                ? { ...style, gridTemplateColumns: "88px 88px" } : style;
        };
        try {
            await reach();
            await send({ type: "page", key, message: { type: "schemas", system: [], offset: 0, pageSize: 2,
                filter: "", names: ["a", "b", "c", "d", "e"], more: false } });

            await click(iconOf("a"));
            expect(host.querySelector(".schema-panel")
                ?.previousElementSibling).toBe(entryOf("b"));
            await click(iconOf("d"));
            expect(host.querySelector(".schema-panel")
                ?.previousElementSibling).toBe(entryOf("d"));
            // The last row, not full.
            await click(iconOf("e"));
            expect(host.querySelector(".schema-panel")
                ?.previousElementSibling).toBe(entryOf("e"));
        } finally {
            window.getComputedStyle = real;
        }
    });

    it("opens a schema as a tab, Tables listed at once, the rest when "
        + "opened", async () => {
        await reach();
        await send({ type: "page", key, message: { type: "schemas", system: [], offset: 0, pageSize: 2,
            filter: "", names: ["sakila", "world"], more: false } });
        posted.length = 0;

        await click(iconOf("sakila"));
        expect(iconOf("sakila")?.getAttribute("aria-selected")).toBe("true");
        // Under the row: without a layout, after the last icon.
        const panel = host.querySelector(".schema-grid > .schema-panel");
        expect(panel?.previousElementSibling).toBe(entryOf("world"));
        const toggles = [...panel!.querySelectorAll<HTMLElement>(
            ".overview-subsection-toggle")];
        expect(toggles.map((toggle) => { return toggle.textContent; }))
            .toEqual(["Tables", "Views", "Functions", "Procedures",
                "Sequences", "Triggers", "Events"]);
        expect(toggles.map((toggle) => {
            return toggle.getAttribute("aria-expanded");
        })).toEqual(["true", "false", "false", "false", "false", "false",
            "false"]);
        expect(sent()).toEqual([{ type: "listObjects", schema: "sakila",
            objectType: "table", offset: 0, filter: "" }]);
        await send({ type: "page", key, message: { type: "objects", offset: 0, pageSize: 2,
            schema: "sakila", objectType: "table", filter: "",
            names: ["actor", "address"], more: true } });
        const objects = [...host.querySelectorAll(
            ".schema-object:not(.schema-more)")];
        expect(objects.map((object) => { return object.textContent; }))
            .toEqual(["actor", "address"]);
        expect(objects[0]!.querySelector(".overview-icon-schemaTable"))
            .not.toBeNull();
        posted.length = 0;

        await click(objects[1]);
        // The list's last entry; only the next batch.
        await click(host.querySelector(".schema-objects > li:last-child "
            + ".schema-more"));
        // Views open when clicked, listed then.
        await click(toggles[1]);
        expect(sent()).toEqual([
            { type: "showObject", schema: "sakila", objectType: "table",
                name: "address" },
            { type: "listObjects", schema: "sakila", objectType: "table",
                offset: 2, filter: "" },
            { type: "listObjects", schema: "sakila", objectType: "view",
                offset: 0, filter: "" },
        ]);

        // Another schema moves the tab; the open one's click closes it.
        await click(iconOf("world"));
        expect(iconOf("sakila")?.getAttribute("aria-selected")).toBe("false");
        expect(host.querySelector(".schema-panel")?.getAttribute(
            "aria-label")).toBe("world");
        await click(iconOf("world"));
        expect(host.querySelector(".schema-panel")).toBeNull();
    });

    it("lists a group again that failed, once it opens again", async () => {
        await reach();
        await send({ type: "page", key, message: { type: "schemas", system: [], offset: 0,
            pageSize: 2, filter: "", names: ["sakila"], more: false } });
        await click(iconOf("sakila"));
        await send({ type: "page", key, message: { type: "objectsFailed",
            schema: "sakila", objectType: "table", filter: "", offset: 0,
            message: "Lost connection" } });
        expect(host.querySelector(".schema-panel .schema-error")?.textContent)
            .toBe("Could not be listed: Lost connection");
        posted.length = 0;
        const tables = host.querySelector(".schema-panel "
            + ".overview-subsection-toggle");

        await click(tables);
        await click(tables);

        expect(sent()).toEqual([{ type: "listObjects", schema: "sakila",
            objectType: "table", filter: "", offset: 0 }]);
    });

    it("lists an opened schema's groups again after a new read",
        async () => {
            await reach();
            await send({ type: "page", key, message: { type: "schemas", system: [],
                offset: 0, pageSize: 2, filter: "", names: ["sakila"],
                more: false } });
            await click(iconOf("sakila"));
            await send({ type: "page", key, message: { type: "objects",
                schema: "sakila", objectType: "table", filter: "", offset: 0,
                pageSize: 2, names: ["actor"], more: false } });
            posted.length = 0;

            // Connect after a failure: the server read again.
            await send({ type: "page", key,
                message: { type: "instanceInfo", info: { ...INFO } } });

            expect(sent()).toEqual([
                { type: "listSchemas", filter: "", offset: 0 },
                { type: "listObjects", schema: "sakila", objectType: "table",
                    filter: "", offset: 0 },
            ]);
        });

    it("edits a table and selects a table's or view's rows on hover",
        async () => {
            await reach();
            await send({ type: "page", key, message: { type: "schemas", system: [], offset: 0, pageSize: 2,
                filter: "", names: ["sakila"], more: false } });
            await click(iconOf("sakila"));
            await click(host.querySelectorAll(".schema-panel "
                + ".overview-subsection-toggle")[1]);
            await send({ type: "page", key, message: { type: "objects", offset: 0, pageSize: 2,
                schema: "sakila", objectType: "table", filter: "",
                names: ["actor"], more: false } });
            await send({ type: "page", key, message: { type: "objects", offset: 0, pageSize: 2,
                schema: "sakila", objectType: "view", filter: "",
                names: ["actor_info"], more: false } });
            const actionsOf = (name: string): Element[] => {
                const row = [...host.querySelectorAll(".schema-object-row")]
                    .find((each) => { return each.textContent === name; });

                return [...row!.querySelectorAll(".schema-object-action")];
            };
            expect(actionsOf("actor").map((action) => {
                return action.getAttribute("data-tooltip");
            })).toEqual(["Edit Table...", "Select Rows"]);
            expect(actionsOf("actor_info").map((action) => {
                return action.getAttribute("data-tooltip");
            })).toEqual(["Select Rows"]);
            posted.length = 0;

            await click(actionsOf("actor")[0]);
            await click(actionsOf("actor_info")[0]);

            expect(sent()).toEqual([
                { type: "objectAction", action: "editTable",
                    schema: "sakila", name: "actor" },
                { type: "objectAction", action: "selectRows",
                    schema: "sakila", name: "actor_info" },
            ]);
        });

    it("adds a schema from the + on its heading, once the server is "
        + "reached", async () => {
        await mount(PAGE);
        const add = (): HTMLButtonElement => {
            return section()!.querySelector<HTMLButtonElement>(
                "button[aria-label='Add Schema']")!;
        };
        expect(add().disabled).toBe(true);

        await send({ type: "page", key,
            message: { type: "instanceInfo", info: INFO } });
        // Right of the filter, in the heading.
        expect(add().previousElementSibling?.getAttribute("aria-label"))
            .toBe("Filter the schemas");
        posted.length = 0;
        await click(add());

        expect(sent()).toEqual([{ type: "editSchema" }]);
    });

    it("edits a schema from its hover button, without opening it",
        async () => {
            await reach();
            await send({ type: "page", key, message: { type: "schemas", system: [],
                offset: 0, pageSize: 2, filter: "", names: ["sakila"],
                more: false } });
            posted.length = 0;

            await click(host.querySelector(
                "button[aria-label='Edit Schema sakila']")!);

            expect(sent()).toEqual([
                { type: "editSchema", schema: "sakila" }]);
            expect(host.querySelector(".schema-panel")).toBeNull();
        });

    it("has no Edit Schema button on the server's own schemas", async () => {
        await reach();
        await send({ type: "page", key, message: { type: "schemas",
            system: ["mysql"], offset: 0, pageSize: 2, filter: "",
            names: ["mysql", "sakila"], more: false } });

        expect(host.querySelector(
            "button[aria-label='Edit Schema mysql']")).toBeNull();
        expect(host.querySelector(
            "button[aria-label='Edit Schema sakila']")).not.toBeNull();
    });

    it("lists the schemas again when they changed, the filter kept",
        async () => {
            await reach();
            await send({ type: "page", key, message: { type: "schemas", system: [],
                offset: 0, pageSize: 2, filter: "", names: ["sakila"],
                more: false } });
            posted.length = 0;

            await send({ type: "page", key,
                message: { type: "schemasChanged" } });

            expect(sent()).toEqual([
                { type: "listSchemas", filter: "", offset: 0 }]);

            await send({ type: "page", key, message: { type: "schemas", system: [],
                offset: 0, pageSize: 2, filter: "",
                names: ["sakila", "shop"], more: false } });

            expect(icons()).toEqual(["sakila", "shop"]);
        });

    it("filters a group from the button on its heading", async () => {
        await reach();
        await send({ type: "page", key, message: { type: "schemas", system: [], offset: 0, pageSize: 2,
            filter: "", names: ["sakila"], more: false } });
        await click(iconOf("sakila"));
        posted.length = 0;
        const views = host.querySelectorAll(".schema-panel "
            + "section.overview-subsection.minor")[1]!;

        // Opens its text box, typed into at once, and the group.
        await click(views.querySelector(".schema-filter-button"));
        const input = views.querySelector<HTMLInputElement>(
            ".overview-subsection-actions .schema-filter");
        expect(document.activeElement).toBe(input);
        expect(views.querySelector(".overview-subsection-toggle")
            ?.getAttribute("aria-expanded")).toBe("true");
        expect(sent()).toEqual([{ type: "listObjects", schema: "sakila",
            objectType: "view", offset: 0, filter: "" }]);
        posted.length = 0;

        await act(async () => {
            input!.value = "act";
            input!.dispatchEvent(new Event("input", { bubbles: true }));
            await Promise.resolve();
        });
        await pause();
        expect(sent()).toEqual([{ type: "listObjects", schema: "sakila",
            objectType: "view", offset: 0, filter: "act" }]);

        // The unfiltered listing is stale.
        await send({ type: "page", key, message: { type: "objects", offset: 0, pageSize: 2,
            schema: "sakila", objectType: "view", filter: "",
            names: ["actor_info", "film_list"], more: false } });
        expect(views.querySelectorAll(".schema-object")).toHaveLength(0);
        await send({ type: "page", key, message: { type: "objects", offset: 0, pageSize: 2,
            schema: "sakila", objectType: "view", filter: "act",
            names: [], more: false } });
        expect(views.textContent).toContain(
            "No views whose names start with \"act\".");
        posted.length = 0;

        // Escape clears it, and lists them all again.
        await act(async () => {
            input!.dispatchEvent(new KeyboardEvent("keydown",
                { key: "Escape", bubbles: true }));
            await Promise.resolve();
        });
        expect(views.querySelector(".schema-filter")).toBeNull();
        await pause();
        expect(sent()).toEqual([{ type: "listObjects", schema: "sakila",
            objectType: "view", offset: 0, filter: "" }]);
    });
});

describe("The Database Instance page's User Accounts section", () => {
    const key = pageKey(PAGE);

    /** @returns What the page asked of the accounts, in order. */
    const asked = (): unknown[] => {
        return sent().filter((message) => {
            return (message as { type: string }).type === "listAccounts";
        });
    };

    const section = (): Element | null => {
        return host.querySelector("section[aria-label='User Accounts']");
    };

    /** @returns Each account's entry: its tooltip, picture and text. */
    const entries = (): string[][] => {
        return [...section()!.querySelectorAll(
            ".account-entry:not(.schema-more)")].map((entry) => {
            return [entry.getAttribute("data-tooltip") ?? "",
                entry.querySelector(".account-picture")?.className ?? "",
                entry.querySelector(".account-text")?.textContent ?? ""];
        });
    };

    const toggle = (): Element | null => {
        return section()!.querySelector(".overview-subsection-toggle");
    };

    /**
     * Mounts the page and reaches the server: nothing listed while the
     * section is collapsed, as it starts.
     */
    const reach = async (): Promise<void> => {
        await mount(PAGE);
        expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
        await send({ type: "page", key,
            message: { type: "instanceInfo", info: INFO } });
        expect(asked()).toEqual([]);
        expect(section()!.querySelector(".account-grid")).toBeNull();
    };

    /** Reaches the server and expands the section. */
    const expand = async (): Promise<void> => {
        await reach();
        await click(toggle());
    };

    it("lists the accounts once the server is reached, roles told apart",
        async () => {
            await expand();
            expect(asked()).toEqual([
                { type: "listAccounts", filter: "", offset: 0 }]);
            // A spinner while the first batch is under way.
            expect(section()!.querySelector(
                ".listing-loading .spinner")).not.toBeNull();

            await send({ type: "page", key, message: { type: "accounts",
                offset: 0, pageSize: 2, filter: "", more: true,
                names: [{ user: "root", host: "localhost", role: false },
                    { user: "app_readers", host: "", role: true }] } });
            expect(entries()).toEqual([
                ["root@localhost",
                    "account-picture overview-icon-user", "root@localhost"],
                ["Role app_readers",
                    "account-picture codicon codicon-organization",
                    "app_readersRole"],
            ]);
            posted.length = 0;

            // The grid's last entry: the next batch only.
            const more = section()!.querySelector(
                ".account-grid > .schema-more");
            expect(more?.textContent).toBe("Load 2 more...");
            await click(more);
            expect(asked()).toEqual([
                { type: "listAccounts", filter: "", offset: 2 }]);
            expect(more?.querySelector(".spinner")).not.toBeNull();
            await send({ type: "page", key, message: { type: "accounts",
                offset: 2, pageSize: 2, filter: "", more: false,
                names: [{ user: "app", host: "%", role: false }] } });
            expect(entries().map(([tooltip]) => { return tooltip; }))
                .toEqual(["root@localhost", "Role app_readers", "app@%"]);
            expect(section()!.querySelector(".schema-more")).toBeNull();
        });

    it("calls an empty user name <anonymous>, in italics", async () => {
        await expand();
        await send({ type: "page", key, message: { type: "accounts",
            offset: 0, pageSize: 2, filter: "", more: false,
            names: [{ user: "", host: "localhost", role: false }] } });

        expect(entries()).toEqual([["<anonymous>@localhost",
            "account-picture overview-icon-user", "<anonymous>@localhost"]]);
        expect(section()!.querySelector(".account-user")?.classList
            .contains("anonymous")).toBe(true);
    });

    it("filters by the start of the users' names", async () => {
        await expand();
        posted.length = 0;

        await click(section()!.querySelector(".schema-filter-button"));
        const filter = section()!.querySelector<HTMLInputElement>(
            ".schema-filter");
        await act(async () => {
            filter!.value = "ap";
            filter!.dispatchEvent(new Event("input", { bubbles: true }));
            await Promise.resolve();
        });
        await act(async () => {
            await new Promise((resolve) => { setTimeout(resolve, 300); });
        });

        expect(asked()).toEqual([
            { type: "listAccounts", filter: "ap", offset: 0 }]);
        await send({ type: "page", key, message: { type: "accounts",
            offset: 0, pageSize: 2, filter: "ap", more: false, names: [] } });
        expect(section()?.textContent).toContain(
            "No user's name starts with \"ap\".");
    });

    it("says where mysql.user may not be read", async () => {
        await expand();
        const denied = "MySQL Error (1142): SELECT command denied to user "
            + "'app'@'%' for table 'user'";

        await send({ type: "page", key, message: { type: "accountsFailed",
            filter: "", offset: 0, message: denied } });

        const note = section()!.querySelector(".account-denied");
        expect(note?.textContent).toContain(
            "Your account may not read mysql.user, so the user accounts "
            + "cannot be listed.");
        expect(note?.getAttribute("data-tooltip")).toBe(denied);
        expect(section()!.querySelector(".account-grid")).toBeNull();
    });

    it("says why the accounts could not be listed otherwise", async () => {
        await expand();
        await send({ type: "page", key, message: { type: "accountsFailed",
            filter: "", offset: 0, message: "Lost connection" } });

        expect(section()!.querySelector(".account-denied")).toBeNull();
        expect(section()!.querySelector(".schema-error")?.textContent)
            .toBe("Could not be listed: Lost connection");
    });
});
