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

import * as vscode from "vscode";

import { normalizeFolder } from "../connections/connectionFolders.js";
import type { IStoredConnection } from "../connections/connectionStore.js";
import {
    connectionLabel,
    isDefaultConnection,
} from "../connections/connectionUri.js";
import type { ConnectionColor } from "../mcp/types.js";
import type { IDeploymentFolderNode } from "../tree/deploymentsTreeProvider.js";
import {
    projectDescription,
    msmProjectCommandGroups,
    projectLabel,
    type IMsmProjectNode,
} from "../tree/msmProjectsTreeProvider.js";
import {
    restdCommandIds,
    restdState,
    type IRestdNode,
} from "../tree/restdTreeProvider.js";
import {
    sandboxCommandIds,
    sandboxDescription,
    sandboxIcon,
} from "../tree/sandboxesTreeProvider.js";
import { connectionIconFor } from "../tree/treeItems.js";
import type {
    IOverviewDeployment,
    IOverviewProject,
    IOverviewSnapshot,
} from "./overviewModel.js";
import { OverviewPanelBase, type IOverviewHost } from "./overviewPanelBase.js";
import {
    connectionKey,
    type IOverviewHomeTarget,
    type IOverviewShowHomeMessage,
    type IOverviewShowPageMessage,
    type OverviewPageRef,
} from "./overviewProtocol.js";

/** What sends the overview somewhere: a place of its home page, or a sub-page. */
type GoMessage = IOverviewShowHomeMessage | IOverviewShowPageMessage;

/** The view type the panel is registered under. */
export const OVERVIEW_VIEW_TYPE = "mariadb.overview";

/** The tab's title. */
const TITLE = "Overview";

/**
 * Turns the configured connections into what the overview shows.
 *
 * @param stored Every configured connection.
 * @param customFolders The folders the user made and has not filled.
 * @param defaultConnection The default connection's URI, if there is one.
 * @param folderColors The colors the user gave folders, by path.
 * @param polled The keys (`connectionKey`) of the connections whose live
 *               status is polled: their tiles carry the mark.
 *
 * @returns The snapshot.
 */
export const overviewSnapshot = (
    stored: IStoredConnection[],
    customFolders: string[],
    defaultConnection: string | undefined,
    folderColors: Record<string, ConnectionColor> = {},
    polled: ReadonlySet<string> = new Set(),
): IOverviewSnapshot => {
    return {
        connections: stored.map((connection) => {
            const isDefault =
                isDefaultConnection(connection.uri, defaultConnection);

            return {
                uri: connection.uri,
                kind: connection.kind,
                path: normalizeFolder(connection.path ?? "/"),
                ...(connection.caption === undefined
                    ? {} : { caption: connection.caption }),
                ...(connection.color === undefined
                    ? {} : { color: connection.color }),
                address: connectionLabel(connection.uri),
                isDefault,
                icon: connectionIconFor(connection.uri, isDefault)
                    .replace(/\.svg$/u, ""),
                ...(polled.has(connectionKey(connection))
                    ? { polled: true } : {}),
            };
        }),
        customFolders,
        folderColors,
    };
};

/**
 * Turns the MSM Projects view's projects into what the overview shows:
 * each as its row says it.
 *
 * @param projects The projects, as `MsmProjectsTreeProvider.projects`
 *                 lists them.
 * @param titleOf A command's title, as the manifest gives it.
 * @param extensions Whether an installed MSM extension targets projects.
 *
 * @returns Each project, filed in its folder, by label as the view sorts
 *          them, with its row's menu.
 */
export const overviewProjects = (
    projects: IMsmProjectNode[],
    titleOf: (command: string) => string,
    extensions = false,
): IOverviewProject[] => {
    return projects.map((node): IOverviewProject => {
        const { project } = node;

        return {
            projectPath: project.projectPath,
            path: normalizeFolder(project.folder),
            label: projectLabel(project),
            description: projectDescription(node),
            ...(project.color === undefined ? {} : { color: project.color }),
            ...(project.exists ? {} : { missing: true }),
            menu: msmProjectCommandGroups(project, extensions).map((group) => {
                return group.map((command) => {
                    return { command, title: titleOf(command) };
                });
            }),
        };
    }).sort((a, b) => {
        return a.label.localeCompare(b.label);
    });
};

/**
 * @param daemons A sandbox's REST Daemons.
 *
 * @returns What its tile says of them: the one's state, or how many.
 */
const daemonSummary = (daemons: IRestdNode[]): string | undefined => {
    if (daemons.length === 1) {
        return `REST Daemon ${restdState(daemons[0]!)}`;
    }

    return daemons.length > 1
        ? `${String(daemons.length)} REST Daemons` : undefined;
};

/**
 * Turns the Deployments view's folders into what the overview shows: each
 * sandbox as its row says it, with its icon, and its menu - the commands
 * that apply to it and its REST Daemons now, by the view's own rules.
 *
 * @param folders The folders, as `DeploymentsTreeProvider.listFolders`
 *                gives them.
 * @param titleOf A command's title, as the view's menus show it.
 *
 * @returns Each sandbox, filed in its folder.
 */
export const overviewDeployments = (
    folders: IDeploymentFolderNode[],
    titleOf: (command: string) => string,
): IOverviewDeployment[] => {
    return folders.flatMap((folder) => {
        return folder.children.map((sandbox): IOverviewDeployment => {
            const summary = daemonSummary(sandbox.daemons);
            // Which daemon an entry is for, where there is more than one.
            const which = (daemon: IRestdNode): string => {
                return sandbox.daemons.length > 1
                    ? ` (port ${String(daemon.port)})` : "";
            };

            return {
                port: sandbox.port,
                path: normalizeFolder(folder.label),
                description: [sandboxDescription(sandbox),
                    ...(summary === undefined ? [] : [summary])].join(" · "),
                icon: sandboxIcon(sandbox),
                menu: [
                    sandboxCommandIds(sandbox).map((command) => {
                        return { command, title: titleOf(command) };
                    }),
                    ...sandbox.daemons.map((daemon) => {
                        return restdCommandIds(daemon).map((command) => {
                            return {
                                command,
                                title: titleOf(command) + which(daemon),
                                directory: daemon.directory,
                            };
                        });
                    }),
                ],
            };
        });
    });
};

/**
 * The MariaDB Workbench overview: a welcome text and a tile per
 * connection and folder, in an editor tab, below them the MSM projects as
 * the MSM Projects view lists them, and then the deployments as the
 * Deployments view does. A click on a connection's tile opens its
 * Database Instance page in the same tab, one on a project's its MSM
 * Project page, one on a deployment's its menu, one on a folder's goes
 * into it.
 *
 * One at a time: asking again reveals the one that is up.
 */
export class OverviewPanel extends OverviewPanelBase {
    static #current: OverviewPanel | undefined;

    /** Where the overview is to go once the webview is up. */
    #pending?: GoMessage;
    /** Whether the webview has said it is up: a message before is lost. */
    #ready = false;

    private constructor(
        extensionUri: vscode.Uri,
        host: IOverviewHost,
        go?: GoMessage,
    ) {
        super(OVERVIEW_VIEW_TYPE, TITLE, extensionUri, host);
        this.#pending = go;
        this.listening.push(
            host.onDidChangeGreeting(() => { this.#sendGreeting(); }),
            host.onDidChangeDeployments(() => {
                void this.#sendDeployments();
            }),
        );
    }

    /**
     * Shows the overview.
     *
     * @param extensionUri The root of the installed extension.
     * @param host What the overview needs from the extension.
     * @param target A place of the home page to show; left out, the page
     *               the tab shows stays.
     *
     * @returns Nothing.
     */
    public static show(
        extensionUri: vscode.Uri,
        host: IOverviewHost,
        target?: IOverviewHomeTarget,
    ): void {
        OverviewPanel.open(extensionUri, host,
            target === undefined ? undefined : { type: "showHome", target });
    }

    /**
     * Shows the overview at a sub-page: the Connections view's Instance
     * Overview.
     *
     * @param extensionUri The root of the installed extension.
     * @param host What the overview needs from the extension.
     * @param page The sub-page.
     *
     * @returns Nothing.
     */
    public static showPage(
        extensionUri: vscode.Uri,
        host: IOverviewHost,
        page: OverviewPageRef,
    ): void {
        OverviewPanel.open(extensionUri, host, { type: "showPage", page });
    }

    /**
     * Shows the overview, sent where a message says once its webview is
     * up.
     *
     * Not `static #open`: as a private static `#show`, Rollup's
     * tree-shaking dropped both calls to it, which left `show` and
     * `showPage` empty in the built extension (the unit tests run the
     * source, so only the UI tests saw it).
     *
     * @param extensionUri The root of the installed extension.
     * @param host What the overview needs from the extension.
     * @param go Where to; left out, the page the tab shows stays.
     */
    private static open(
        extensionUri: vscode.Uri,
        host: IOverviewHost,
        go?: GoMessage,
    ): void {
        const current = OverviewPanel.#current;
        if (current) {
            current.panel.reveal(vscode.ViewColumn.Active);
            if (go !== undefined) {
                if (current.#ready) {
                    current.post(go);
                } else {
                    current.#pending = go;
                }
            }

            return;
        }

        OverviewPanel.#current = new OverviewPanel(extensionUri, host, go);
    }

    /**
     * Closes the overview, if it is open. Used when the extension shuts
     * down.
     *
     * @returns Nothing.
     */
    public static disposeCurrent(): void {
        OverviewPanel.#current?.close();
    }

    protected onClosed(): void {
        OverviewPanel.#current = undefined;
    }

    protected async onReady(): Promise<void> {
        this.#ready = true;
        this.#sendGreeting();
        this.sendCollapsed();
        if (this.#pending !== undefined) {
            this.post(this.#pending);
            this.#pending = undefined;
        }
        // Each as soon as it is listed: neither waits on the other.
        await Promise.all([this.sendConnections(), this.sendProjects(),
            this.#sendDeployments()]);
    }

    /**
     * Sends whether the welcome text is shown.
     *
     * @returns Nothing.
     */
    #sendGreeting(): void {
        this.post({ type: "greeting", showGreeting: this.host.showGreeting() });
    }

    /**
     * Lists the deployments and sends them.
     *
     * @returns Nothing.
     */
    async #sendDeployments(): Promise<void> {
        await this.sendListing("deployments", async () => {
            return {
                type: "deployments",
                deployments: await this.host.listDeployments(),
            };
        });
    }
}
