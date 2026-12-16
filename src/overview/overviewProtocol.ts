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

import { connectionLabel } from "../connections/connectionUri.js";
import type { IReadyMessage } from "../webview/dialogProtocol.js";
import type { ConnectionKind } from "../mcp/types.js";
import type {
    InstanceHostMessage,
    InstanceWebviewMessage,
} from "./instance/instanceProtocol.js";
import type {
    ProjectHostMessage,
    ProjectWebviewMessage,
} from "./project/projectProtocol.js";
import {
    movedLabel,
    type IOverviewDeployment,
    type IOverviewProjects,
    type IOverviewSnapshot,
    type IProjectMove,
} from "./overviewModel.js";

/**
 * What the MariaDB Workbench overview and its host say to each other.
 * The page walks the folders on its own; the host sends what there is to
 * show, and hears what was clicked.
 */

/** The connections and folders, sent on `ready` and whenever they change. */
export interface IOverviewConnectionsMessage extends IOverviewSnapshot {
    type: "connections";
}

/**
 * Whether the welcome text is shown, sent on `ready` and whenever its
 * setting changes. A message of its own: the connections can wait for the
 * server to start, and the page is not to be blank meanwhile.
 */
export interface IOverviewGreetingMessage {
    type: "greeting";
    showGreeting: boolean;
}

/** The home page's sections, each a listing of its own. */
export type OverviewSection = "connections" | "projects" | "deployments";

/** The sections a sub-page can be listed in. */
export type PageSection = Exclude<OverviewSection, "deployments">;

/** A section's listing failed. */
export interface IOverviewFailedMessage {
    type: "failed";
    section: OverviewSection;
    message: string;
}

/**
 * The MSM Projects list, as the MSM Projects view shows it, sent on
 * `ready` and whenever it changes - on its own, as the deployments are.
 */
export interface IOverviewProjectsMessage extends IOverviewProjects {
    type: "projects";
}

/**
 * A project's folder moved (its schema renamed): its page, shown or moved
 * out, follows it, and the listing has it at its new folder until it is
 * listed again - sent before that listing, so the page is never gone.
 */
export interface IOverviewProjectMovedMessage extends IProjectMove {
    type: "projectMoved";
}

/**
 * The deployments, as the Deployments view lists them, sent on `ready`
 * and whenever they change - on their own, since a sandbox's listing has
 * nothing to do with the connections'.
 */
export interface IOverviewDeploymentsMessage {
    type: "deployments";
    deployments: IOverviewDeployment[];
}

/** One connection: the two halves of what identifies it. */
export interface IOverviewConnectionRef {
    uri: string;
    kind: ConnectionKind;
}

/**
 * A sub-page of the overview: the Database Instance page of a connection.
 * A deployment's page is to join it and the MSM project's.
 */
export interface IInstancePageRef {
    kind: "instance";
    connection: IOverviewConnectionRef;
}

/** The MSM Project page of a project of the MSM Projects list. */
export interface IProjectPageRef {
    kind: "project";
    /** The `<schema>.msm.project` folder, which identifies it. */
    projectPath: string;
    /** Its tile's caption when the page was opened, for its title. */
    label: string;
}

export type OverviewPageRef = IInstancePageRef | IProjectPageRef;

/**
 * @param connection A connection.
 *
 * @returns Its key: its kind and URI.
 */
export const connectionKey = (connection: IOverviewConnectionRef): string => {
    return `${connection.kind}:${connection.uri}`;
};

/**
 * What each kind of sub-page is, beside its page: what tells one from the
 * others of its kind, and its title - the tab's of a moved out page, the
 * last step of its path.
 */
const PAGE_KINDS: {
    [K in OverviewPageRef["kind"]]: {
        key(page: Extract<OverviewPageRef, { kind: K }>): string;
        title(page: Extract<OverviewPageRef, { kind: K }>): string;
    };
} = {
    instance: {
        key: (page) => { return connectionKey(page.connection); },
        title: (page) => {
            return `Database Instance (${
                connectionLabel(page.connection.uri)})`;
        },
    },
    project: {
        key: (page) => { return page.projectPath; },
        title: (page) => { return `MSM Project (${page.label})`; },
    },
};

/** Which of the home page's listings a sub-page of each kind is in. */
export const PAGE_SECTIONS: Record<OverviewPageRef["kind"], PageSection> = {
    instance: "connections",
    project: "projects",
};

/**
 * @param page A sub-page.
 *
 * @returns What its kind is: found by the page's kind, it is that page's
 *          own.
 */
const kindOf = <P extends OverviewPageRef>(page: P): {
    key(page: P): string;
    title(page: P): string;
} => {
    return PAGE_KINDS[page.kind] as unknown as {
        key(page: P): string;
        title(page: P): string;
    };
};

/**
 * @param page A sub-page.
 *
 * @returns What tells it from every other: its messages carry it, and a
 *          moved out page has a tab per key.
 */
export const pageKey = (page: OverviewPageRef): string => {
    return `${page.kind}:${kindOf(page).key(page)}`;
};

/**
 * @param page A sub-page.
 *
 * @returns Its title: `Database Instance (root@localhost:3306)`.
 */
export const pageTitle = (page: OverviewPageRef): string => {
    return kindOf(page).title(page);
};

/**
 * @param page A sub-page.
 * @param move A project's move.
 *
 * @returns The page at the project's new folder where it is the moved
 *          project's; nothing for any other page.
 */
export const movedPage = (
    page: OverviewPageRef,
    move: IProjectMove,
): OverviewPageRef | undefined => {
    return page.kind === "project" && page.projectPath === move.from ? {
        ...page,
        projectPath: move.to,
        label: movedLabel(page.label, move),
    } : undefined;
};

/** What a sub-page and its controller say to each other. */
export type SubPageHostMessage = InstanceHostMessage | ProjectHostMessage;
export type SubPageWebviewMessage =
    | InstanceWebviewMessage
    | ProjectWebviewMessage;

/** Where on the home page to go back to; its top where nothing is said. */
export interface IOverviewHomeTarget {
    /** The section to scroll to. */
    section?: PageSection;
    /** The folder the section is to show. */
    folder?: string;
}

/**
 * Which collapsible sections of the sub-pages are collapsed, by their id:
 * sent on `ready` and whenever one changes, kept per workspace and shared
 * by every tab that shows a sub-page.
 */
export interface IOverviewCollapsedMessage {
    type: "collapsed";
    sections: Record<string, boolean>;
}

/** Go back to the home page, at the place named. */
export interface IOverviewShowHomeMessage {
    type: "showHome";
    target: IOverviewHomeTarget;
}

/**
 * Show a sub-page, in place of the home page or another sub-page: the
 * Connections view's Instance Overview.
 */
export interface IOverviewShowPageMessage {
    type: "showPage";
    page: OverviewPageRef;
}

/** A sub-page's own message, from its controller. */
export interface IOverviewPageHostMessage {
    type: "page";
    /** The page's `pageKey`: one for a page no longer shown is dropped. */
    key: string;
    message: SubPageHostMessage;
}

export type OverviewHostMessage =
    | IOverviewGreetingMessage
    | IOverviewConnectionsMessage
    | IOverviewFailedMessage
    | IOverviewProjectsMessage
    | IOverviewProjectMovedMessage
    | IOverviewDeploymentsMessage
    | IOverviewCollapsedMessage
    | IOverviewShowHomeMessage
    | IOverviewShowPageMessage
    | IOverviewPageHostMessage;

/** Open a connection: `script` in a SQL editor, `notebook` in a notebook. */
export interface IOverviewOpenMessage {
    type: "open";
    connection: IOverviewConnectionRef;
    editor: "script" | "notebook";
}

/** Add a connection, filed in the folder the page shows. */
export interface IOverviewNewConnectionMessage {
    type: "newConnection";
    folder: string;
}

/** What a connection tile's More Actions menu offers. */
export type OverviewConnectionAction =
    | "edit"
    | "copyUri"
    | "delete"
    /** Stop polling its live status: the mark on its tile. */
    | "stopPolling";

/** Act on one connection, from its tile's menu. */
export interface IOverviewConnectionActionMessage {
    type: "connectionAction";
    action: OverviewConnectionAction;
    connection: IOverviewConnectionRef;
}

/** Open New MSM Project, to be filed in the folder the page shows. */
export interface IOverviewNewProjectMessage {
    type: "newProject";
    folder: string;
}

/** New Folder, made in the folder the section shows. */
export interface IOverviewNewFolderMessage {
    type: "newFolder";
    section: PageSection;
    folder: string;
}

/** Open MSM Project, the project opened to be filed in the folder shown. */
export interface IOverviewOpenProjectMessage {
    type: "openProject";
    folder: string;
}

/**
 * A project's tile was clicked: show its row in the MSM Projects view,
 * expanded, as its page opens.
 */
export interface IOverviewRevealProjectMessage {
    type: "revealProject";
    projectPath: string;
}

/**
 * Run one of the MSM Projects view's commands, from a project tile's menu
 * or its Edit button, on the project's row.
 */
export interface IOverviewProjectCommandMessage {
    type: "projectCommand";
    command: string;
    projectPath: string;
}

/**
 * A project tile's diagram button: open the project's first diagram, or
 * make one where it has none.
 */
export interface IOverviewProjectDiagramMessage {
    type: "projectDiagram";
    projectPath: string;
}

/** Open the New Deployment wizard. */
export interface IOverviewNewDeploymentMessage {
    type: "newDeployment";
}

/**
 * Run one of the Deployments view's commands, from a deployment tile's
 * menu, on the row it names: the sandbox, or one of its REST Daemons.
 */
export interface IOverviewDeploymentCommandMessage {
    type: "deploymentCommand";
    command: string;
    /** The sandbox's port. */
    port: number;
    /** The REST Daemon's deployment folder, for a daemon's command. */
    directory?: string;
}

/** The welcome text was closed: keep it closed. */
export interface IOverviewCloseGreetingMessage {
    type: "closeGreeting";
}

/**
 * A sub-page is shown: its controller is to start. Sent whenever the page
 * shown becomes one, a reload's restored page too.
 */
export interface IOverviewOpenPageMessage {
    type: "openPage";
    page: OverviewPageRef;
}

/**
 * The home page is shown again: the sub-page's controller is to stop. A
 * moved out page's tab closes on it.
 */
export interface IOverviewClosePageMessage {
    type: "closePage";
}

/** Open the sub-page in an editor tab of its own. */
export interface IOverviewMovePageOutMessage {
    type: "movePageOut";
    page: OverviewPageRef;
}

/** Show the overview's tab at a place of its home page: a moved out page's path. */
export interface IOverviewShowOverviewMessage {
    type: "showOverview";
    target: IOverviewHomeTarget;
}

/** A collapsible section was collapsed or expanded. */
export interface IOverviewSetCollapsedMessage {
    type: "setCollapsed";
    section: string;
    collapsed: boolean;
}

/** A sub-page's own message, to its controller. */
export interface IOverviewPageWebviewMessage {
    type: "page";
    key: string;
    message: SubPageWebviewMessage;
}

export type OverviewWebviewMessage =
    | IReadyMessage
    | IOverviewOpenPageMessage
    | IOverviewClosePageMessage
    | IOverviewMovePageOutMessage
    | IOverviewShowOverviewMessage
    | IOverviewSetCollapsedMessage
    | IOverviewPageWebviewMessage
    | IOverviewOpenMessage
    | IOverviewNewConnectionMessage
    | IOverviewConnectionActionMessage
    | IOverviewNewProjectMessage
    | IOverviewOpenProjectMessage
    | IOverviewRevealProjectMessage
    | IOverviewProjectCommandMessage
    | IOverviewProjectDiagramMessage
    | IOverviewNewFolderMessage
    | IOverviewNewDeploymentMessage
    | IOverviewDeploymentCommandMessage
    | IOverviewCloseGreetingMessage;
