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
        expect(host.querySelector(".instance-title")).toBeNull();
        expect(toggle?.getAttribute("aria-expanded")).toBe("false");

        // As another tab of the workspace changed it.
        await send({ type: "collapsed",
            sections: { "instance.status": false } });
        expect(host.querySelector(".instance-title")).not.toBeNull();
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
        expect(host.querySelector(".instance-name")?.textContent)
            .toBe("dba@localhost:3311");
        // The state at the right of the label: its text, then its dot.
        expect(host.querySelector(".instance-label-line")?.textContent)
            .toBe("ConnectionConnecting...");
        expect(host.querySelector(".instance-status")?.lastElementChild
            ?.classList.contains("instance-dot")).toBe(true);

        // Another page's message is not this one's.
        await send({ type: "page", key: "instance:gui:other",
            message: { type: "instanceInfo", info: INFO } });
        expect(host.querySelector(".instance-info")).toBeNull();

        await send({ type: "page", key,
            message: { type: "instanceInfo", info: INFO } });
        expect(host.querySelector(".instance-status")?.textContent)
            .toContain("Running");
        const labels = [...host.querySelectorAll(
            ".instance-title + .instance-info dt")]
            .map((node) => { return node.textContent; });
        expect(labels).toEqual(["Host:", "Socket:", "Port:", "Version:",
            "Compiled For:", "Running Since:"]);
        expect(host.querySelector(".instance-info")?.textContent)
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
