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

import { errorText } from "../text.js";
import { DialogPanel } from "../webview/dialogPanel.js";
import { buildWebviewHtml } from "../webview/html.js";
import type {
    IOverviewDeployment,
    IOverviewProjects,
    IOverviewSnapshot,
    IProjectMove,
} from "./overviewModel.js";
import {
    pageKey,
    type IOverviewConnectionRef,
    type IOverviewHomeTarget,
    type OverviewConnectionAction,
    type OverviewHostMessage,
    type OverviewPageRef,
    type OverviewSection,
    type PageSection,
    type OverviewWebviewMessage,
} from "./overviewProtocol.js";
import type { IOverviewSubPage, SubPageFactory } from "./overviewSubPage.js";

/**
 * The workspace state key of the sub-pages' collapsed sections: per
 * workspace, shared by the overview's tab and every moved out page.
 */
export const OVERVIEW_COLLAPSED_KEY = "mariadb.overview.collapsedSections";

/** What the overview needs from the extension, so a test can supply it. */
export interface IOverviewHost {
    /** Everything to show; rejects where the connections cannot be listed. */
    list(): Promise<IOverviewSnapshot>;
    /** Fires whenever what `list` answers may have changed. */
    readonly onDidChange: vscode.Event<unknown>;
    /** Fires whenever what `showGreeting` answers may have changed. */
    readonly onDidChangeGreeting: vscode.Event<unknown>;
    /** Whether the welcome text is shown. */
    showGreeting(): boolean;
    /** Keeps the welcome text closed from now on. */
    closeGreeting(): Promise<void>;
    /** Opens a new SQL editor on the connection. */
    openSqlEditor(connection: IOverviewConnectionRef): Promise<void>;
    /** Opens a new MariaDB Notebook on the connection. */
    openNotebook(connection: IOverviewConnectionRef): Promise<void>;
    /** Opens the connection editor for a new one, filed in the folder. */
    newConnection(folder: string): void;
    /** Does what a tile's More Actions menu asked for. */
    connectionAction(
        action: OverviewConnectionAction,
        connection: IOverviewConnectionRef,
    ): Promise<void>;
    /** The MSM Projects list; rejects where it cannot be listed. */
    listProjects(): Promise<IOverviewProjects>;
    /** Fires whenever what `listProjects` answers may have changed. */
    readonly onDidChangeProjects: vscode.Event<unknown>;
    /** Fires when a project's folder moved, before it is listed again. */
    readonly onDidMoveProject: vscode.Event<IProjectMove>;
    /** Opens New MSM Project, the project to be filed in the folder. */
    newProject(folder: string): void;
    /** Opens Open MSM Project, the project to be filed in the folder. */
    openProject(folder: string): void;
    /** Shows a project's row in the MSM Projects view, expanded. */
    revealProject(projectPath: string): Promise<void>;
    /**
     * Runs a project tile's menu entry or button: one of the MSM Projects
     * view's commands on the project's row.
     */
    projectCommand(command: string, projectPath: string): Promise<void>;
    /** Opens a project's first diagram, or makes one where it has none. */
    projectDiagram(projectPath: string): Promise<void>;
    /**
     * Asks for a new folder in the folder, as the section's view's New
     * Folder does.
     */
    newFolder(section: PageSection, parent: string): void;
    /** The deployments; rejects where they cannot be listed. */
    listDeployments(): Promise<IOverviewDeployment[]>;
    /** Fires whenever what `listDeployments` answers may have changed. */
    readonly onDidChangeDeployments: vscode.Event<unknown>;
    /** Opens the New Deployment wizard. */
    newDeployment(): void;
    /**
     * Runs a deployment tile's menu entry: one of the Deployments view's
     * commands on the sandbox, or on one of its REST Daemons.
     */
    deploymentCommand(
        command: string,
        port: number,
        directory?: string,
    ): Promise<void>;
    /** Which of the sub-pages' sections are collapsed, by id. */
    collapsedSections(): Record<string, boolean>;
    /** Keeps a section collapsed, or expanded, in this workspace. */
    setCollapsed(section: string, collapsed: boolean): Promise<void>;
    /** Fires whenever what `collapsedSections` answers may have changed. */
    readonly onDidChangeCollapsed: vscode.Event<unknown>;
    /** Makes the controller of a sub-page that opens. */
    createSubPage: SubPageFactory;
    /** Ends what a tab's sub-pages kept going: the tab closed. */
    releasePages(holder: object): void;
    /** Shows the overview's tab, at a place of its home page if one is named. */
    showOverview(target?: IOverviewHomeTarget): void;
    /** Shows a sub-page in an editor tab of its own. */
    showPage(page: OverviewPageRef): void;
    log(message: string): void;
}

/**
 * What the overview's tab and a moved out sub-page's tab share: the one
 * bundle, the connections and MSM projects they both walk, the collapsed
 * sections, the sub-page shown and its controller, and the clicks either
 * can send.
 */
export abstract class OverviewPanelBase
    extends DialogPanel<OverviewHostMessage, OverviewWebviewMessage> {
    protected readonly listening: vscode.Disposable[];
    /** The sub-page shown, and its controller. */
    #page?: { key: string; controller: IOverviewSubPage };
    /** Each section's listing being sent; a newer one makes it stale. */
    readonly #sending: Record<OverviewSection, number> =
        { connections: 0, projects: 0, deployments: 0 };
    /**
     * Each section's listing as the page has it, as text: one that is the
     * same again is not sent (the MSM Projects view redraws as a whole
     * for a diagram saved).
     */
    #sent: Partial<Record<OverviewSection, string>> = {};

    /**
     * @param viewType The panel's view type.
     * @param title Its tab's title.
     * @param extensionUri The root of the installed extension.
     * @param host What the overview needs from the extension.
     * @param page The sub-page a moved out tab shows; none for the
     *             overview's own.
     */
    protected constructor(
        viewType: string,
        title: string,
        extensionUri: vscode.Uri,
        protected readonly host: IOverviewHost,
        page?: OverviewPageRef,
    ) {
        super(viewType, title, extensionUri);
        this.panel.iconPath = {
            light: vscode.Uri.joinPath(extensionUri, "images", "light",
                "connectionMariaDB.svg"),
            dark: vscode.Uri.joinPath(extensionUri, "images", "dark",
                "connectionMariaDB.svg"),
        };
        this.listening = [
            host.onDidChange(() => { void this.sendConnections(); }),
            host.onDidChangeProjects(() => { void this.sendProjects(); }),
            host.onDidMoveProject((move) => {
                this.onProjectMoved(move);
                // A listing under way has the project at its old folder:
                // sent after the move, it would take the page away. The
                // list read again after the move replaces it.
                ++this.#sending.projects;
                // The page follows, and asks for its controller anew.
                this.post({ type: "projectMoved", ...move });
            }),
            host.onDidChangeCollapsed(() => { this.sendCollapsed(); }),
        ];
        this.panel.webview.html = buildWebviewHtml(this.panel.webview,
            extensionUri, "overview", title,
            page === undefined ? {} : { page: JSON.stringify(page) });
    }

    /** The webview is up: send it what it shows. */
    protected abstract onReady(): Promise<void>;

    /** The panel is gone: forget it. */
    protected abstract onClosed(): void;

    /**
     * @param section One of the listings both kinds of tab can show.
     *
     * @returns Whether this tab shows it: the overview's shows both, a
     *          moved out page's the one its page is in.
     */
    protected shows(_section: PageSection): boolean {
        return true;
    }

    /**
     * A project's folder moved: a moved out tab of its page follows it.
     *
     * @param _move Where it moved.
     */
    protected onProjectMoved(_move: IProjectMove): void {
        // The overview's tab has its page in the webview alone.
    }

    /** The home page is shown again; a moved out tab closes. */
    protected onPageClosed(): void {
        // The overview's tab stays.
    }

    protected onDisposed(): void {
        this.#closePage();
        this.host.releasePages(this);
        for (const listening of this.listening) {
            listening.dispose();
        }
        this.onClosed();
    }

    /**
     * Sends which sections are collapsed.
     *
     * @returns Nothing.
     */
    protected sendCollapsed(): void {
        this.post({ type: "collapsed",
            sections: this.host.collapsedSections() });
    }

    /**
     * Lists one section and sends it, unless a newer listing of it has
     * started meanwhile; says why where it could not.
     *
     * @param section Which.
     * @param list How it is listed, into the message that carries it.
     *
     * @returns Nothing.
     */
    protected async sendListing(
        section: OverviewSection,
        list: () => Promise<OverviewHostMessage>,
    ): Promise<void> {
        const sending = ++this.#sending[section];
        try {
            const message = await list();
            const text = JSON.stringify(message);
            if (sending === this.#sending[section]
                && text !== this.#sent[section]) {
                this.#sent[section] = text;
                this.post(message);
            }
        } catch (error) {
            this.host.log(`The overview could not list the ${section}: ${
                errorText(error)}`);
            if (sending === this.#sending[section]) {
                // The next listing is news again, even the one before.
                this.#sent[section] = undefined;
                this.post({ type: "failed", section,
                    message: errorText(error) });
            }
        }
    }

    /**
     * Lists the connections and sends them.
     *
     * @returns Nothing.
     */
    protected async sendConnections(): Promise<void> {
        if (!this.shows("connections")) {
            return;
        }
        await this.sendListing("connections", async () => {
            return { type: "connections", ...await this.host.list() };
        });
    }

    /**
     * Lists the MSM projects and sends them.
     *
     * @returns Nothing.
     */
    protected async sendProjects(): Promise<void> {
        if (!this.shows("projects")) {
            return;
        }
        await this.sendListing("projects", async () => {
            return { type: "projects", ...await this.host.listProjects() };
        });
    }

    /**
     * Starts the controller of the sub-page shown, stopping the one before;
     * the page shown already keeps its own.
     *
     * @param page The page.
     */
    #openPage(page: OverviewPageRef): void {
        const key = pageKey(page);
        if (this.#page?.key === key) {
            return;
        }
        this.#closePage();
        const controller = this.host.createSubPage(page, (message) => {
            this.post({ type: "page", key, message });
        }, this);
        this.#page = { key, controller };
        controller.start();
    }

    /** Stops the controller of the sub-page shown, if one is. */
    #closePage(): void {
        this.#page?.controller.dispose();
        this.#page = undefined;
    }

    /**
     * Handles one message from the webview.
     *
     * @param message The message that arrived.
     *
     * @returns Nothing.
     */
    protected async onMessage(message: OverviewWebviewMessage): Promise<void> {
        switch (message.type) {
            case "ready": {
                // A reloaded webview (a tab moved to another window) asks
                // for its restored page again: it needs a fresh read.
                this.#closePage();
                // It has none of the listings any more.
                this.#sent = {};
                await this.onReady();
                break;
            }

            case "openPage": {
                this.#openPage(message.page);
                break;
            }

            case "closePage": {
                this.#closePage();
                this.onPageClosed();
                break;
            }

            case "page": {
                if (this.#page?.key === message.key) {
                    await this.#page.controller.onMessage(message.message);
                }
                break;
            }

            case "movePageOut": {
                this.host.showPage(message.page);
                break;
            }

            case "showOverview": {
                this.host.showOverview(message.target);
                break;
            }

            case "setCollapsed": {
                await this.host.setCollapsed(message.section,
                    message.collapsed);
                break;
            }

            case "open": {
                if (message.editor === "notebook") {
                    await this.host.openNotebook(message.connection);
                } else {
                    await this.host.openSqlEditor(message.connection);
                }
                break;
            }

            case "newConnection": {
                this.host.newConnection(message.folder);
                break;
            }

            case "connectionAction": {
                await this.host.connectionAction(message.action,
                    message.connection);
                break;
            }

            case "newProject": {
                this.host.newProject(message.folder);
                break;
            }

            case "openProject": {
                this.host.openProject(message.folder);
                break;
            }

            case "revealProject": {
                await this.host.revealProject(message.projectPath);
                break;
            }

            case "projectCommand": {
                await this.host.projectCommand(message.command,
                    message.projectPath);
                break;
            }

            case "projectDiagram": {
                await this.host.projectDiagram(message.projectPath);
                break;
            }

            case "newFolder": {
                this.host.newFolder(message.section, message.folder);
                break;
            }

            case "newDeployment": {
                this.host.newDeployment();
                break;
            }

            case "deploymentCommand": {
                await this.host.deploymentCommand(message.command,
                    message.port, message.directory);
                break;
            }

            case "closeGreeting": {
                await this.host.closeGreeting();
                break;
            }

            default: {
                break;
            }
        }
    }
}
