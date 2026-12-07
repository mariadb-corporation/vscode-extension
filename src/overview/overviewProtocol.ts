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
    IOverviewDeployment,
    IOverviewSnapshot,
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

/** A section's listing failed: the connections, or the deployments. */
export interface IOverviewFailedMessage {
    type: "failed";
    section: "connections" | "deployments";
    message: string;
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
 * The MSM project and deployment pages are to join it.
 */
export interface IInstancePageRef {
    kind: "instance";
    connection: IOverviewConnectionRef;
}

export type OverviewPageRef = IInstancePageRef;

/**
 * What each kind of sub-page is, beside its page: what tells one from the
 * others of its kind, and its title - the tab's of a moved out page, the
 * last step of its path.
 */
/**
 * @param connection A connection.
 *
 * @returns Its key: its kind and URI.
 */
export const connectionKey = (connection: IOverviewConnectionRef): string => {
    return `${connection.kind}:${connection.uri}`;
};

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
};

/**
 * @param page A sub-page.
 *
 * @returns What tells it from every other: its messages carry it, and a
 *          moved out page has a tab per key.
 */
export const pageKey = (page: OverviewPageRef): string => {
    return `${page.kind}:${PAGE_KINDS[page.kind].key(page)}`;
};

/**
 * @param page A sub-page.
 *
 * @returns Its title: `Database Instance (root@localhost:3306)`.
 */
export const pageTitle = (page: OverviewPageRef): string => {
    return PAGE_KINDS[page.kind].title(page);
};

/** What a sub-page and its controller say to each other. */
export type SubPageHostMessage = InstanceHostMessage;
export type SubPageWebviewMessage = InstanceWebviewMessage;

/** Where on the home page to go back to; its top where nothing is said. */
export interface IOverviewHomeTarget {
    /** The section to scroll to. */
    section?: "connections";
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

/** A sub-page's own message, from its controller. */
export interface IOverviewPageHostMessage {
    type: "page";
    /** The page's `pageKey`: one for a page no longer shown is dropped. */
    key: string;
    message: SubPageHostMessage;
}

/**
 * The connections whose live status is polled - a page of theirs opened
 * in a tab still open - for the mark on their tiles.
 */
export interface IOverviewPollingMessage {
    type: "polling";
    connections: IOverviewConnectionRef[];
}

export type OverviewHostMessage =
    | IOverviewGreetingMessage
    | IOverviewConnectionsMessage
    | IOverviewFailedMessage
    | IOverviewDeploymentsMessage
    | IOverviewCollapsedMessage
    | IOverviewShowHomeMessage
    | IOverviewPageHostMessage
    | IOverviewPollingMessage;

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
export type OverviewConnectionAction = "edit" | "copyUri" | "delete";

/** Act on one connection, from its tile's menu. */
export interface IOverviewConnectionActionMessage {
    type: "connectionAction";
    action: OverviewConnectionAction;
    connection: IOverviewConnectionRef;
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

/** Stop polling a connection's live status: its tile's mark clicked. */
export interface IOverviewStopPollingMessage {
    type: "stopPolling";
    connection: IOverviewConnectionRef;
}

export type OverviewWebviewMessage =
    | IReadyMessage
    | IOverviewOpenPageMessage
    | IOverviewClosePageMessage
    | IOverviewMovePageOutMessage
    | IOverviewShowOverviewMessage
    | IOverviewSetCollapsedMessage
    | IOverviewPageWebviewMessage
    | IOverviewStopPollingMessage
    | IOverviewOpenMessage
    | IOverviewNewConnectionMessage
    | IOverviewConnectionActionMessage
    | IOverviewNewDeploymentMessage
    | IOverviewDeploymentCommandMessage
    | IOverviewCloseGreetingMessage;
