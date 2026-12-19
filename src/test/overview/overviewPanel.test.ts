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

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { parentFolder } from "../../connections/connectionFolders.js";
import {
    existingFolder,
    folderContents,
    folderTrail,
    movedProjects,
    startingFolder,
    type IOverviewProjects,
    type IOverviewSnapshot,
    type IProjectMove,
} from "../../overview/overviewModel.js";
import {
    OVERVIEW_VIEW_TYPE,
    OverviewPanel,
    overviewDeployments,
    overviewProjects,
    overviewSnapshot,
} from "../../overview/overviewPanel.js";
import type { IOverviewHost } from "../../overview/overviewPanelBase.js";
import {
    OVERVIEW_PAGE_VIEW_TYPE,
    OverviewPagePanel,
} from "../../overview/overviewPagePanel.js";
import {
    pageKey,
    type IInstancePageRef,
    type IOverviewConnectionRef,
    type IProjectPageRef,
    type OverviewPageRef,
    type OverviewWebviewMessage,
    type SubPageHostMessage,
} from "../../overview/overviewProtocol.js";
import { connectionIconFor } from "../../tree/treeItems.js";
import {
    EventEmitter,
    resetVscodeMock,
    Uri,
    webviewPanels,
    type MockWebviewPanel,
} from "../mocks/vscode.js";

const extensionUri = Uri.file("/ext");

const currentPanel = (): MockWebviewPanel => {
    return webviewPanels[webviewPanels.length - 1]!;
};

const settle = async (): Promise<void> => {
    await new Promise((resolve) => { setTimeout(resolve, 0); });
};

const receive = async (message: OverviewWebviewMessage): Promise<void> => {
    currentPanel().webview.receive(message);
    await settle();
};

const SNAPSHOT: IOverviewSnapshot = overviewSnapshot([
    { uri: "mariadb://root@localhost:3306", kind: "gui" },
    {
        uri: "mariadb://app@db:3307/shop?ssl-mode=REQUIRED",
        kind: "mcp",
        path: "/Production",
        caption: "Shop",
        color: "red",
    },
    { uri: "mysql://me@old:3306", kind: "gui", path: "/Production/Legacy" },
    { uri: "mariadb+ssh://root@db:3306?ssh=jump@gw", kind: "gui",
        path: "/Production" },
    { uri: "mysql+ssh://me@old:3307?ssh=jump@gw", kind: "gui",
        path: "/Production/Legacy" },
    { uri: "mariadb://root@localhost:3310", kind: "gui", path: "Sandboxes" },
], ["/Empty"], "root@localhost:3306", { "/Production": "blue" });

/** The titles the view's menus show, as the manifest has them. */
const TITLES: Record<string, string> = {
    "mariadb.startSandbox": "Start Sandbox",
    "mariadb.stopSandbox": "Stop Sandbox",
    "mariadb.deleteSandbox": "Delete Sandbox",
    "mariadb.restd.stop": "Stop REST Daemon",
    "mariadb.restd.openInBrowser": "Open in Browser",
    "mariadb.restd.openLog": "Open REST Daemon Log",
    "mariadb.restd.delete": "Delete REST Daemon",
    "mariadb.msm.showProjectInformation": "Show MSM Project Information...",
    "mariadb.msm.prepareRelease": "Prepare MSM Release...",
    "mariadb.msm.generateDeploymentScript":
        "Generate MSM Deployment Script...",
    "mariadb.msm.deploySchema": "Deploy MSM Schema...",
    "mariadb.msm.openSchemaDiagram": "Open Schema Diagram...",
    "mariadb.msm.newSchemaDiagram": "New Schema Diagram...",
    "mariadb.msm.compareSchema": "Compare With...",
    "mariadb.msm.editProject": "Edit MSM Project...",
    "mariadb.msm.renameSchema": "Rename Schema...",
    "mariadb.msm.removeFromProjects": "Remove from MSM Projects",
};

const daemon = (port: number, extra: object = {}): never => {
    return {
        kind: "restd", directory: `/restd/${String(port)}`, port,
        status: "running", sandbox_port: 3310, ...extra,
    } as never;
};

const DEPLOYMENTS = overviewDeployments([{
    kind: "deploymentFolder",
    label: "Sandboxes",
    children: [
        {
            kind: "sandbox", port: 3310, version: "13.1.1", status: "running",
            daemons: [daemon(8443)],
        },
        {
            kind: "sandbox", port: 3311, version: null, status: "stopped",
            action: "starting", daemons: [],
        },
    ],
}], (command) => { return TITLES[command] ?? command; });

const listedProject = (extra: object): never => {
    return { kind: "project", project: {
        projectPath: "/work/shop.msm.project", folder: "/", caption: "",
        mcpAccess: false, exists: true, ...extra,
    } } as never;
};

const PROJECTS: IOverviewProjects = {
    projects: overviewProjects([
        listedProject({ schemaName: "shop", developmentVersion: "1.0.1",
            mcpAccess: true, folder: "Web/" }),
        listedProject({ projectPath: "/work/hr.msm.project",
            caption: "People", color: "green", developmentVersion: "0.0.1" }),
        listedProject({ projectPath: "/gone/old.msm.project",
            exists: false }),
    ], (command) => { return TITLES[command] ?? command; }),
    customFolders: ["/Later"],
    folderColors: { "/Web": "blue" },
};

const PROJECT_PAGE: IProjectPageRef = {
    kind: "project", projectPath: "/work/shop.msm.project", label: "shop",
};

describe("overviewProjects", () => {
    it("says what each project's row says, by label", () => {
        expect(PROJECTS.projects.map((project) => {
            const { menu: _menu, ...rest } = project;

            return rest;
        })).toEqual([
            { projectPath: "/gone/old.msm.project", path: "/", label: "old",
                description: "missing", missing: true },
            { projectPath: "/work/hr.msm.project", path: "/",
                label: "People", description: "0.0.1", color: "green" },
            { projectPath: "/work/shop.msm.project", path: "/Web",
                label: "shop", description: "1.0.1 · MCP" },
        ]);
    });

    it("gives each its row's menu, titled, a group apiece", () => {
        const menus = PROJECTS.projects.map((project) => {
            return project.menu.map((group) => {
                return group.map((entry) => { return entry.title; });
            });
        });

        // A missing project offers only its removal.
        expect(menus[0]).toEqual([["Remove from MSM Projects"]]);
        expect(menus[2]).toEqual([
            ["Show MSM Project Information...", "Prepare MSM Release...",
                "Generate MSM Deployment Script...", "Deploy MSM Schema...",
                "Open Schema Diagram...", "New Schema Diagram..."],
            ["Compare With..."],
            ["Edit MSM Project...", "Rename Schema..."],
            ["Remove from MSM Projects"],
        ]);
    });
});

describe("overviewDeployments", () => {
    it("says what each sandbox's row says, with its icon and menu", () => {
        expect(DEPLOYMENTS).toEqual([
            {
                port: 3310,
                path: "/Sandboxes",
                description: "13.1.1 · running · REST Daemon running",
                icon: { image: "sandboxDatabaseRunning" },
                menu: [
                    [
                        { command: "mariadb.stopSandbox",
                            title: "Stop Sandbox" },
                        { command: "mariadb.deleteSandbox",
                            title: "Delete Sandbox" },
                    ],
                    [
                        "mariadb.restd.stop", "mariadb.restd.openInBrowser",
                        "mariadb.restd.openLog", "mariadb.restd.delete",
                    ].map((command) => {
                        return { command, title: TITLES[command],
                            directory: "/restd/8443" };
                    }),
                ],
            },
            {
                port: 3311,
                path: "/Sandboxes",
                description: "unknown version · starting…",
                icon: { codicon: "loading~spin" },
                // Nothing while something is done to it.
                menu: [[]],
            },
        ]);
    });

    it("names each daemon by its port where there are several", () => {
        const [sandbox] = overviewDeployments([{
            kind: "deploymentFolder",
            label: "Sandboxes",
            children: [{
                kind: "sandbox", port: 3310, version: "13.1.1",
                status: "stopped",
                daemons: [daemon(8443, { action: "stopping" }),
                    daemon(8444, { status: "stopped" })],
            }],
        }], (command) => { return TITLES[command] ?? command; });

        expect(sandbox!.description)
            .toBe("13.1.1 · stopped · 2 REST Daemons");
        expect(sandbox!.icon).toEqual({ image: "sandboxDatabaseOutline" });
        // A busy daemon keeps its log; a stopped one starts.
        expect(sandbox!.menu.map((group) => {
            return group.map((entry) => { return entry.title; });
        })).toEqual([
            ["Start Sandbox", "Delete Sandbox"],
            ["Open REST Daemon Log (port 8443)"],
            ["mariadb.restd.start (port 8444)",
                "Open REST Daemon Log (port 8444)",
                "Delete REST Daemon (port 8444)"],
        ]);
    });

    it("walks the deployment folders as the connections'", () => {
        expect(folderContents(DEPLOYMENTS, "/")).toEqual({
            folders: [{ path: "/Sandboxes", name: "Sandboxes" }],
            items: [],
        });
        expect(folderContents(DEPLOYMENTS, "/Sandboxes").items
            .map((deployment) => { return deployment.port; }))
            .toEqual([3310, 3311]);
        expect(existingFolder([], "/Sandboxes")).toBe("/");
    });
});

describe("overviewSnapshot", () => {
    it("shows each connection by its address, picture and folder", () => {
        expect(SNAPSHOT.connections.map((connection) => {
            return [connection.address, connection.icon, connection.path,
                connection.isDefault];
        })).toEqual([
            // The Connections view's icons, the default's marked.
            ["root@localhost:3306", "connectionMariaDBDefault", "/", true],
            ["app@db:3307/shop", "connectionMariaDB", "/Production", false],
            // MySQL's schemes have no pictures of their own.
            ["me@old:3306", "connectionMariaDB", "/Production/Legacy", false],
            ["root@db:3306", "connectionMariaDBSSH", "/Production", false],
            ["me@old:3307", "connectionMariaDBSSH", "/Production/Legacy",
                false],
            ["root@localhost:3310", "connectionMariaDB", "/Sandboxes", false],
        ]);
        expect(SNAPSHOT.connections[1]).toMatchObject(
            { caption: "Shop", color: "red", kind: "mcp" });
        expect(SNAPSHOT.customFolders).toEqual(["/Empty"]);
        expect(SNAPSHOT.folderColors).toEqual({ "/Production": "blue" });
    });
});

describe("the connection icons", () => {
    it("marks the connections whose live status is polled", () => {
        const snapshot = overviewSnapshot([
            { uri: "mariadb://root@localhost:3306", kind: "gui" },
            { uri: "mariadb://root@localhost:3306", kind: "mcp" },
        ], [], undefined, {}, new Set(["gui:mariadb://root@localhost:3306"]));

        expect(snapshot.connections.map((connection) => {
            return connection.polled;
        })).toEqual([true, undefined]);
    });

    it("has a picture for every icon the Connections view can show", () => {
        // A tile's icon is a class of the overview's stylesheet, one per
        // file; one missing would leave the tile without a picture.
        const css = readFileSync(
            join(import.meta.dirname, "..", "..", "..", "webview", "src",
                "overviewStyles.css"), "utf8");
        const schemes = ["mariadb", "mariadb+ssh", "mysql", "mysql+ssh",
            "mysqlx", "other"];
        for (const scheme of schemes) {
            for (const isDefault of [false, true]) {
                const icon = connectionIconFor(`${scheme}://u@h:1`, isDefault)
                    .replace(/\.svg$/u, "");
                expect(css).toContain(`.overview-icon-${icon} {`);
                expect(css).toContain(`/images/light/${icon}.svg`);
            }
        }
    });
});

describe("overviewModel", () => {
    it("lists a folder's subfolders first, then its connections", () => {
        const contentsOf = (folder: string) => {
            return folderContents(SNAPSHOT.connections, folder,
                SNAPSHOT.customFolders, SNAPSHOT.folderColors);
        };
        const top = contentsOf("/");

        expect(top.folders).toEqual([
            { path: "/Empty", name: "Empty" },
            { path: "/Production", name: "Production", color: "blue" },
            { path: "/Sandboxes", name: "Sandboxes" },
        ]);
        expect(top.items.map((connection) => { return connection.uri; }))
            .toEqual(["mariadb://root@localhost:3306"]);

        const production = contentsOf("/Production");
        expect(production.folders).toEqual(
            [{ path: "/Production/Legacy", name: "Legacy" }]);
        expect(production.items).toHaveLength(2);
        expect(contentsOf("/Empty")).toEqual({ folders: [], items: [] });
    });

    it("falls back to the nearest folder still there", () => {
        expect(existingFolder(SNAPSHOT.connections, "/Production/Legacy"))
            .toBe("/Production/Legacy");
        expect(existingFolder(SNAPSHOT.connections,
            "/Production/Gone/Deeper")).toBe("/Production");
        // A folder made with New Folder holds the page there, empty.
        expect(existingFolder(SNAPSHOT.connections, "/Empty",
            SNAPSHOT.customFolders)).toBe("/Empty");
        expect(existingFolder(SNAPSHOT.connections, "/Gone")).toBe("/");
    });

    it("starts in the folder of the one item there is", () => {
        expect(startingFolder([{ path: "/Sandboxes" }])).toBe("/Sandboxes");
        expect(startingFolder([])).toBe("/");
        expect(startingFolder(SNAPSHOT.connections)).toBe("/");
    });

    it("walks up, and spells the way down as a trail", () => {
        expect(parentFolder("/Production/Legacy")).toBe("/Production");
        expect(parentFolder("/Production")).toBe("/");
        expect(parentFolder("/")).toBe("/");
        expect(folderTrail("/Production/Legacy")).toEqual([
            { path: "/Production", name: "Production" },
            { path: "/Production/Legacy", name: "Legacy" },
        ]);
        expect(folderTrail("/")).toEqual([]);
    });
});

describe("movedProjects", () => {
    it("moves the project to its new folder, its label with it where it "
        + "was the schema", () => {
        const moved = movedProjects(PROJECTS, {
            from: "/work/shop.msm.project", to: "/work/store.msm.project" });
        expect(moved.projects.map((project) => {
            return [project.projectPath, project.label];
        })).toEqual(PROJECTS.projects.map((project) => {
            return project.projectPath === "/work/shop.msm.project"
                ? ["/work/store.msm.project", "store"]
                : [project.projectPath, project.label];
        }));

        // A caption stays.
        const hr = movedProjects(PROJECTS, {
            from: "/work/hr.msm.project", to: "/work/people.msm.project" });
        expect(hr.projects.find((project) => {
            return project.projectPath === "/work/people.msm.project";
        })?.label).toBe("People");
    });
});

describe("OverviewPanel", () => {
    let host: IOverviewHost & {
        changed: EventEmitter<void>;
        greetingChanged: EventEmitter<void>;
        deploymentsChanged: EventEmitter<void>;
        projectsChanged: EventEmitter<void>;
        projectMoved: EventEmitter<IProjectMove>;
        greeting: boolean;
        failure?: Error;
        projectsFailure?: Error;
        deploymentsFailure?: Error;
        collapsedChanged: EventEmitter<void>;
        collapsed: Record<string, boolean>;
        /** Each sub-page controller made: its page, and how to post. */
        pages: Array<{
            page: OverviewPageRef;
            post(message: SubPageHostMessage): void;
            /** The tab it was made for. */
            holder: object;
        }>;
        calls: unknown[][];
        logs: string[];
    };

    beforeEach(() => {
        OverviewPanel.disposeCurrent();
        OverviewPagePanel.disposeAll();
        resetVscodeMock();
        const changed = new EventEmitter<void>();
        const greetingChanged = new EventEmitter<void>();
        const deploymentsChanged = new EventEmitter<void>();
        const collapsedChanged = new EventEmitter<void>();
        const projectsChanged = new EventEmitter<void>();
        const projectMoved = new EventEmitter<IProjectMove>();
        host = {
            changed,
            projectsChanged,
            projectMoved,
            onDidMoveProject: projectMoved.event as never,
            listProjects: () => {
                return host.projectsFailure === undefined
                    ? Promise.resolve(PROJECTS)
                    : Promise.reject(host.projectsFailure);
            },
            onDidChangeProjects: projectsChanged.event as never,
            newProject: (folder) => {
                host.calls.push(["newProject", folder]);
            },
            openProject: (folder) => {
                host.calls.push(["openProject", folder]);
            },
            revealProject: (projectPath) => {
                host.calls.push(["revealProject", projectPath]);

                return Promise.resolve();
            },
            projectCommand: (command, projectPath) => {
                host.calls.push(["projectCommand", command, projectPath]);

                return Promise.resolve();
            },
            projectDiagram: (projectPath) => {
                host.calls.push(["projectDiagram", projectPath]);

                return Promise.resolve();
            },
            newFolder: (section, parent) => {
                host.calls.push(["newFolder", section, parent]);
            },
            greetingChanged,
            deploymentsChanged,
            collapsedChanged,
            greeting: true,
            collapsed: { "instance.status": true },
            pages: [],
            calls: [],
            logs: [],
            collapsedSections: () => { return host.collapsed; },
            setCollapsed: (section, collapsed) => {
                host.calls.push(["setCollapsed", section, collapsed]);

                return Promise.resolve();
            },
            onDidChangeCollapsed: collapsedChanged.event as never,
            createSubPage: (page, post, holder) => {
                host.pages.push({ page, post, holder });
                host.calls.push(["createSubPage", pageKey(page)]);

                return {
                    start: () => { host.calls.push(["start", pageKey(page)]); },
                    onMessage: (message) => {
                        host.calls.push(["pageMessage", pageKey(page),
                            message]);

                        return Promise.resolve();
                    },
                    dispose: () => {
                        host.calls.push(["dispose", pageKey(page)]);
                    },
                };
            },
            showOverview: (target) => {
                host.calls.push(["showOverview", target]);
            },
            showPage: (page) => { host.calls.push(["showPage", page]); },
            releasePages: (holder) => {
                host.calls.push(["releasePages", host.pages.some((page) => {
                    return page.holder === holder;
                })]);
            },
            list: () => {
                return host.failure === undefined
                    ? Promise.resolve(SNAPSHOT)
                    : Promise.reject(host.failure);
            },
            onDidChange: changed.event as never,
            onDidChangeGreeting: greetingChanged.event as never,
            showGreeting: () => { return host.greeting; },
            closeGreeting: () => {
                host.calls.push(["closeGreeting"]);

                return Promise.resolve();
            },
            openSqlEditor: (connection: IOverviewConnectionRef) => {
                host.calls.push(["openSqlEditor", connection]);

                return Promise.resolve();
            },
            openNotebook: (connection: IOverviewConnectionRef) => {
                host.calls.push(["openNotebook", connection]);

                return Promise.resolve();
            },
            newConnection: (folder) => {
                host.calls.push(["newConnection", folder]);
            },
            connectionAction: (action, connection) => {
                host.calls.push(["connectionAction", action, connection]);

                return Promise.resolve();
            },
            listDeployments: () => {
                return host.deploymentsFailure === undefined
                    ? Promise.resolve(DEPLOYMENTS)
                    : Promise.reject(host.deploymentsFailure);
            },
            onDidChangeDeployments: deploymentsChanged.event as never,
            newDeployment: () => { host.calls.push(["newDeployment"]); },
            deploymentCommand: (command, port, directory) => {
                host.calls.push(["deploymentCommand", command, port,
                    directory]);

                return Promise.resolve();
            },
            log: (message) => { host.logs.push(message); },
        };
    });

    it("loads its own bundle, one overview at a time", () => {
        OverviewPanel.show(extensionUri as never, host);
        OverviewPanel.show(extensionUri as never, host);

        expect(webviewPanels).toHaveLength(1);
        expect(currentPanel().viewType).toBe(OVERVIEW_VIEW_TYPE);
        expect(currentPanel().title).toBe("Overview");
        expect(currentPanel().revealed).toBe(1);
        expect(currentPanel().webview.html)
            .toContain("/ext/dist/webview/overview.js");
    });

    it("sends the connections when ready, and again on a change", async () => {
        OverviewPanel.show(extensionUri as never, host);

        await receive({ type: "ready" });
        // What needs no listing first; then each listing.
        expect(currentPanel().webview.posted).toEqual([
            { type: "greeting", showGreeting: true },
            { type: "collapsed", sections: { "instance.status": true } },
            { type: "connections", ...SNAPSHOT },
            { type: "projects", ...PROJECTS },
            { type: "deployments", deployments: DEPLOYMENTS },
        ]);

        // A listing the page has already is not sent again.
        host.changed.fire();
        host.deploymentsChanged.fire();
        host.projectsChanged.fire();
        await settle();
        expect(currentPanel().webview.posted).toHaveLength(5);

        // Each on its own change, without listing the others; after a
        // failure, the same listing is news again.
        host.failure = new Error("no server");
        host.changed.fire();
        await settle();
        host.failure = undefined;
        host.changed.fire();
        await settle();
        host.projectsFailure = new Error("no msm");
        host.projectsChanged.fire();
        await settle();
        host.projectsFailure = undefined;
        expect(currentPanel().webview.posted.slice(5)).toEqual([
            { type: "failed", section: "connections", message: "no server" },
            { type: "connections", ...SNAPSHOT },
            { type: "failed", section: "projects", message: "no msm" },
        ]);

        // The greeting on its own, without listing again.
        host.greeting = false;
        host.greetingChanged.fire();
        await settle();
        expect(currentPanel().webview.posted.slice(8))
            .toEqual([{ type: "greeting", showGreeting: false }]);

        // And the collapsed sections, as another tab changed them.
        host.collapsedChanged.fire();
        await settle();
        expect(currentPanel().webview.posted.slice(9)).toEqual([
            { type: "collapsed", sections: { "instance.status": true } },
        ]);
    });

    it("says why the connections could not be listed", async () => {
        host.failure = new Error("no server");
        OverviewPanel.show(extensionUri as never, host);

        await receive({ type: "ready" });

        expect(currentPanel().webview.posted).toEqual([
            { type: "greeting", showGreeting: true },
            { type: "collapsed", sections: { "instance.status": true } },
            { type: "failed", section: "connections", message: "no server" },
            { type: "projects", ...PROJECTS },
            { type: "deployments", deployments: DEPLOYMENTS },
        ]);
        expect(host.logs).toEqual(
            ["The overview could not list the connections: no server"]);
    });

    it("says why the deployments could not be listed", async () => {
        host.deploymentsFailure = new Error("no sandboxes");
        OverviewPanel.show(extensionUri as never, host);

        await receive({ type: "ready" });

        expect(currentPanel().webview.posted).toContainEqual(
            { type: "failed", section: "deployments",
                message: "no sandboxes" });
        expect(host.logs).toEqual(
            ["The overview could not list the deployments: no sandboxes"]);
    });

    it("says why the MSM projects could not be listed, and opens New MSM "
        + "Project in the folder shown", async () => {
        host.projectsFailure = new Error("no msm");
        OverviewPanel.show(extensionUri as never, host);

        await receive({ type: "ready" });
        await receive({ type: "newProject", folder: "/Web" });

        expect(currentPanel().webview.posted).toContainEqual(
            { type: "failed", section: "projects", message: "no msm" });
        expect(host.logs).toEqual(
            ["The overview could not list the projects: no msm"]);
        expect(host.calls).toContainEqual(["newProject", "/Web"]);
    });

    it("opens Open MSM Project and New Folder in the folder shown",
        async () => {
            OverviewPanel.show(extensionUri as never, host);

            await receive({ type: "openProject", folder: "/Web" });
            await receive({ type: "newFolder", section: "connections",
                folder: "/Production" });
            await receive({ type: "newFolder", section: "projects",
                folder: "/" });

            expect(host.calls).toEqual([["openProject", "/Web"],
                ["newFolder", "connections", "/Production"],
                ["newFolder", "projects", "/"]]);
        });

    it("stops listening once closed", async () => {
        OverviewPanel.show(extensionUri as never, host);
        OverviewPanel.disposeCurrent();

        host.changed.fire();
        await settle();

        expect(currentPanel().webview.posted).toEqual([]);
    });

    it("hands the tiles' clicks on to the host", async () => {
        OverviewPanel.show(extensionUri as never, host);
        const connection = { uri: "mariadb://root@localhost:3306",
            kind: "gui" } as const;

        await receive({ type: "open", connection, editor: "script" });
        await receive({ type: "newConnection", folder: "/Production" });
        await receive({ type: "connectionAction", action: "edit",
            connection });
        await receive({ type: "closeGreeting" });
        await receive({ type: "newDeployment" });
        await receive({ type: "deploymentCommand",
            command: "mariadb.restd.stop", port: 3310,
            directory: "/restd/8443" });
        await receive({ type: "revealProject",
            projectPath: "/work/shop.msm.project" });
        await receive({ type: "projectCommand",
            command: "mariadb.msm.editProject",
            projectPath: "/work/shop.msm.project" });
        await receive({ type: "projectDiagram",
            projectPath: "/work/shop.msm.project" });

        expect(host.calls).toEqual([
            ["openSqlEditor", connection],
            ["newConnection", "/Production"],
            ["connectionAction", "edit", connection],
            ["closeGreeting"],
            ["newDeployment"],
            ["deploymentCommand", "mariadb.restd.stop", 3310, "/restd/8443"],
            ["revealProject", "/work/shop.msm.project"],
            ["projectCommand", "mariadb.msm.editProject",
                "/work/shop.msm.project"],
            ["projectDiagram", "/work/shop.msm.project"],
        ]);
    });

    it("opens a notebook on a connection", async () => {
        OverviewPanel.show(extensionUri as never, host);
        const connection = {
            uri: "mariadb://root@localhost:3306",
            kind: "gui" as const,
        };

        await receive({ type: "open", connection, editor: "notebook" });

        expect(host.calls).toEqual([["openNotebook", connection]]);
    });

    const PAGE: IInstancePageRef = {
        kind: "instance",
        connection: { uri: "mariadb://dba@localhost:3311", kind: "gui" },
    };
    const OTHER: IInstancePageRef = {
        kind: "instance",
        connection: { uri: "mariadb://root@localhost:3306", kind: "gui" },
    };

    it("runs the controller of the sub-page shown, one at a time",
        async () => {
            OverviewPanel.show(extensionUri as never, host);

            await receive({ type: "openPage", page: PAGE });
            // The page shown already keeps its controller.
            await receive({ type: "openPage", page: PAGE });
            await receive({ type: "page", key: pageKey(PAGE),
                message: { type: "retry" } });
            // A message for a page no longer shown is dropped.
            await receive({ type: "page", key: pageKey(OTHER),
                message: { type: "retry" } });
            await receive({ type: "openPage", page: OTHER });
            await receive({ type: "closePage" });

            expect(host.calls).toEqual([
                ["createSubPage", pageKey(PAGE)],
                ["start", pageKey(PAGE)],
                ["pageMessage", pageKey(PAGE), { type: "retry" }],
                ["dispose", pageKey(PAGE)],
                ["createSubPage", pageKey(OTHER)],
                ["start", pageKey(OTHER)],
                ["dispose", pageKey(OTHER)],
            ]);
            // The overview's tab stays, showing its home page.
            expect(currentPanel().disposed).toBe(false);
        });

    it("posts a controller's messages under its page's key", async () => {
        OverviewPanel.show(extensionUri as never, host);
        await receive({ type: "openPage", page: PAGE });

        host.pages[0]!.post({ type: "instanceFailed", message: "down" });

        expect(currentPanel().webview.posted).toEqual([{
            type: "page",
            key: pageKey(PAGE),
            message: { type: "instanceFailed", message: "down" },
        }]);
    });

    it("stops the controller once closed", async () => {
        OverviewPanel.show(extensionUri as never, host);
        await receive({ type: "openPage", page: PAGE });

        OverviewPanel.disposeCurrent();

        // `true`: the tab let go is the one its controller was made for.
        expect(host.calls.slice(-2)).toEqual([["dispose", pageKey(PAGE)],
            ["releasePages", true]]);
    });

    it("hands moving out, the path and collapsing on to the host",
        async () => {
            OverviewPanel.show(extensionUri as never, host);

            await receive({ type: "movePageOut", page: PAGE });
            await receive({ type: "showOverview",
                target: { section: "connections", folder: "/Sandboxes" } });
            await receive({ type: "setCollapsed", section: "instance.status",
                collapsed: false });

            expect(host.calls).toEqual([
                ["showPage", PAGE],
                ["showOverview", { section: "connections",
                    folder: "/Sandboxes" }],
                ["setCollapsed", "instance.status", false],
            ]);
        });

    it("goes to a place of its home page, once up or at once", async () => {
        const target = { section: "connections", folder: "/" } as const;
        OverviewPanel.show(extensionUri as never, host, target);

        await receive({ type: "ready" });
        expect(currentPanel().webview.posted.slice(0, 3)).toEqual([
            { type: "greeting", showGreeting: true },
            { type: "collapsed", sections: { "instance.status": true } },
            { type: "showHome", target },
        ]);

        OverviewPanel.show(extensionUri as never, host, {});
        expect(currentPanel().revealed).toBe(1);
        expect(currentPanel().webview.posted.at(-1))
            .toEqual({ type: "showHome", target: {} });
    });

    it("reads a restored page again after its webview reloads", async () => {
        OverviewPanel.show(extensionUri as never, host);
        await receive({ type: "openPage", page: PAGE });

        // As a tab moved to another window: ready again, the same page.
        await receive({ type: "ready" });
        await receive({ type: "openPage", page: PAGE });

        expect(host.calls).toEqual([
            ["createSubPage", pageKey(PAGE)],
            ["start", pageKey(PAGE)],
            ["dispose", pageKey(PAGE)],
            ["createSubPage", pageKey(PAGE)],
            ["start", pageKey(PAGE)],
        ]);
    });

    it("shows a connection's sub-page, once up or at once", async () => {
        OverviewPanel.showPage(extensionUri as never, host, PAGE);
        expect(currentPanel().webview.posted).toEqual([]);

        await receive({ type: "ready" });
        expect(currentPanel().webview.posted).toContainEqual(
            { type: "showPage", page: PAGE });

        // Up: the Instance Overview reveals the tab and shows the page.
        OverviewPanel.showPage(extensionUri as never, host, PAGE);
        expect(currentPanel().revealed).toBe(1);
        expect(currentPanel().webview.posted.at(-1))
            .toEqual({ type: "showPage", page: PAGE });
    });

    it("keeps a place asked for before its webview is up", async () => {
        OverviewPanel.show(extensionUri as never, host);
        const target = { section: "connections", folder: "/" } as const;

        OverviewPanel.show(extensionUri as never, host, target);
        expect(currentPanel().webview.posted).toEqual([]);

        await receive({ type: "ready" });
        expect(currentPanel().webview.posted).toContainEqual(
            { type: "showHome", target });
    });

    describe("moved out", () => {
        it("has a tab per page, titled by its connection, started on it",
            () => {
                OverviewPagePanel.show(extensionUri as never, host, PAGE);
                OverviewPagePanel.show(extensionUri as never, host, PAGE);
                OverviewPagePanel.show(extensionUri as never, host, OTHER);

                expect(webviewPanels).toHaveLength(2);
                const [first] = webviewPanels;
                expect(first!.viewType).toBe(OVERVIEW_PAGE_VIEW_TYPE);
                expect(first!.title)
                    .toBe("Database Instance (dba@localhost:3311)");
                expect(first!.revealed).toBe(1);
                expect(first!.webview.html)
                    .toContain("/ext/dist/webview/overview.js");
                expect(first!.webview.html).toContain(
                    "data-page=\"{&quot;kind&quot;:&quot;instance&quot;");
            });

        it("sends what its page needs, and closes where it goes home",
            async () => {
                OverviewPagePanel.show(extensionUri as never, host, PAGE);

                await receive({ type: "ready" });
                expect(currentPanel().webview.posted).toEqual([
                    { type: "collapsed",
                        sections: { "instance.status": true } },
                    { type: "connections", ...SNAPSHOT },
                ]);
                await receive({ type: "openPage", page: PAGE });

                await receive({ type: "closePage" });

                expect(currentPanel().disposed).toBe(true);
                // `true`: the tab let go is the one its controller was made for.
        expect(host.calls.slice(-2)).toEqual([["dispose", pageKey(PAGE)],
            ["releasePages", true]]);

                // Closed, it can be opened again.
                OverviewPagePanel.show(extensionUri as never, host, PAGE);
                expect(webviewPanels).toHaveLength(2);
            });

        it("shows an MSM project's page with the projects alone, titled "
            + "by the project", async () => {
            OverviewPagePanel.show(extensionUri as never, host, PROJECT_PAGE);

            await receive({ type: "ready" });
            expect(currentPanel().title).toBe("MSM Project (shop)");
            expect(currentPanel().webview.posted).toEqual([
                { type: "collapsed", sections: { "instance.status": true } },
                { type: "projects", ...PROJECTS },
            ]);

            // Its own listing's change only.
            host.projectsFailure = new Error("no msm");
            host.changed.fire();
            host.projectsChanged.fire();
            await settle();
            host.projectsFailure = undefined;
            expect(currentPanel().webview.posted.slice(2)).toEqual([
                { type: "failed", section: "projects", message: "no msm" },
            ]);
            expect(pageKey(PROJECT_PAGE))
                .toBe("project:/work/shop.msm.project");
        });

        it("follows its project's folder as it moves, and leaves other "
            + "pages alone", async () => {
            OverviewPagePanel.show(extensionUri as never, host, PROJECT_PAGE);
            OverviewPagePanel.show(extensionUri as never, host, PAGE);
            const [project, instance] = webviewPanels;
            const move = { from: "/work/shop.msm.project",
                to: "/work/store.msm.project" };

            host.projectMoved.fire(move);

            // Titled by its new schema, the caption having been the old.
            expect(project!.title).toBe("MSM Project (store)");
            expect(project!.webview.posted)
                .toEqual([{ type: "projectMoved", ...move }]);
            expect(instance!.title)
                .toBe("Database Instance (dba@localhost:3311)");

            // Asked for again, the page at its new folder is this tab.
            OverviewPagePanel.show(extensionUri as never, host,
                { ...PROJECT_PAGE, projectPath: move.to, label: "store" });
            expect(webviewPanels).toHaveLength(2);
            expect(project!.revealed).toBe(1);
        });

        it("drops a projects listing under way when a project moves",
            async () => {
                OverviewPagePanel.show(extensionUri as never, host,
                    PROJECT_PAGE);
                await receive({ type: "ready" });
                const posted = currentPanel().webview.posted;
                const before = posted.length;
                // Listed before the move: the project at its old folder.
                let resolve = (_projects: IOverviewProjects): void => {
                    // Set below.
                };
                host.listProjects = () => {
                    return new Promise((done) => { resolve = done; });
                };
                host.projectsChanged.fire();
                const move = { from: "/work/shop.msm.project",
                    to: "/work/store.msm.project" };

                host.projectMoved.fire(move);
                resolve({ ...PROJECTS, customFolders: [] });
                await settle();

                expect(posted.slice(before))
                    .toEqual([{ type: "projectMoved", ...move }]);
            });

        it("closes every tab as the extension shuts down", () => {
            OverviewPagePanel.show(extensionUri as never, host, PAGE);
            OverviewPagePanel.show(extensionUri as never, host, OTHER);

            OverviewPagePanel.disposeAll();

            expect(webviewPanels.every((panel) => {
                return panel.disposed;
            })).toBe(true);
        });
    });
});
