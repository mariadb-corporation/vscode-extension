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

import type { ObjectType } from "../../mcp/types.js";
import type { IInstanceInfo, IUserAccount } from "./instanceModel.js";
import type { DetailsAction } from "../../details/objectDetails.js";
import type { IBatch } from "./instanceCatalog.js";
import type { IStatusPoint } from "./instanceStatus.js";

/**
 * What the Database Instance page and its controller say to each other,
 * inside the overview's `page` messages.
 */

/** What was read of the server for the header. */
export interface IInstanceInfoMessage {
    type: "instanceInfo";
    info: IInstanceInfo;
}

/** The server could not be read: why. */
export interface IInstanceFailedMessage {
    type: "instanceFailed";
    message: string;
}

/**
 * The live status the host keeps of the connection, as the page starts
 * watching it: every point within the window, oldest first.
 */
export interface IStatusHistoryMessage {
    type: "statusHistory";
    points: IStatusPoint[];
}

/** A new point of the live status. */
export interface IStatusPointMessage {
    type: "statusPoint";
    point: IStatusPoint;
}

/**
 * The live status could not be read: why. The poll stopped; the page is
 * Not Reachable until its Connect reads the server again.
 */
export interface IStatusFailedMessage {
    type: "statusFailed";
    message: string;
}

/**
 * The user lacks a privilege the live status needs: why. The poll stopped;
 * the pause button says so, and tries again on a click.
 */
export interface IStatusDeniedMessage {
    type: "statusDenied";
    message: string;
}

/** The poll was stopped, on the connection's tile. */
export interface IStatusStoppedMessage {
    type: "statusStopped";
}

/**
 * What a listing is of: the start of its names (empty, all of them), and,
 * for a schema's objects, the schema and their type. The page drops a
 * reply whose filter is no longer its own.
 */
export interface ISchemasListing {
    filter: string;
}

export interface IObjectsListing {
    schema: string;
    objectType: ObjectType;
    filter: string;
}

/**
 * A batch of a listing: its first at `offset` 0, else one to add after
 * those shown.
 */
export interface IBatchMessage<T = string> extends IBatch<T> {
    offset: number;
}

/** A batch of a listing that could not be listed: why, and its offset. */
export interface IFailedBatchMessage {
    offset: number;
    message: string;
}

/** The batch of schemas a `listSchemas` asked for. */
export interface ISchemasMessage extends ISchemasListing, IBatchMessage {
    type: "schemas";
    /** Those of `names` that are the server's own: not edited. */
    system: string[];
    /**
     * Those of `names` an MSM project only references: drawn with a link,
     * their tables edited where they are kept.
     */
    referenced?: IReferencedListing[];
}

/** A schema an MSM project only references, as the Schemas section lists it. */
export interface IReferencedListing {
    name: string;
    /**
     * Why msm could not read it where it is kept: drawn with a warning,
     * its objects those msm had.
     */
    error?: string;
}

/** The schemas could not be listed: why, and the batch asked for. */
export interface ISchemasFailedMessage
    extends ISchemasListing, IFailedBatchMessage {
    type: "schemasFailed";
}

/** The batch of a schema's objects of one type a `listObjects` asked for. */
export interface IObjectsMessage extends IObjectsListing, IBatchMessage {
    type: "objects";
}

/** The objects could not be listed: why, and the batch asked for. */
export interface IObjectsFailedMessage
    extends IObjectsListing, IFailedBatchMessage {
    type: "objectsFailed";
}

/**
 * What the accounts' listing is of: the start of the users' names (empty,
 * all of them).
 */
export interface IAccountsListing {
    filter: string;
}

/** The batch of accounts a `listAccounts` asked for. */
export interface IAccountsMessage
    extends IAccountsListing, IBatchMessage<IUserAccount> {
    type: "accounts";
}

/**
 * The accounts could not be listed: why (a privilege error where the user
 * may not read `mysql.user`), and the batch asked for.
 */
export interface IAccountsFailedMessage
    extends IAccountsListing, IFailedBatchMessage {
    type: "accountsFailed";
}

/**
 * The connection's schemas changed - one was made or changed in the schema
 * editor, or a run changed the catalog: the Schemas section lists again.
 */
export interface ISchemasChangedMessage {
    type: "schemasChanged";
}

export type InstanceHostMessage =
    | IInstanceInfoMessage
    | IInstanceFailedMessage
    | IStatusHistoryMessage
    | IStatusPointMessage
    | IStatusFailedMessage
    | IStatusDeniedMessage
    | IStatusStoppedMessage
    | ISchemasMessage
    | ISchemasFailedMessage
    | IObjectsMessage
    | IObjectsFailedMessage
    | IAccountsMessage
    | IAccountsFailedMessage
    | ISchemasChangedMessage;

/** Read the server again, after it failed: the page's Connect. */
export interface IInstanceRetryMessage {
    type: "retry";
}

/** Poll the live status again, after it was stopped or denied. */
export interface IResumeStatusMessage {
    type: "resumeStatus";
}

/**
 * Stop polling the live status, for every tab: the page's pause button,
 * as the mark on the connection's tile does.
 */
export interface IPauseStatusMessage {
    type: "pauseStatus";
}

/**
 * List a batch of the schemas whose names start with `filter` (empty:
 * all), after the first `offset`: the Schemas section shown or its filter
 * changed (0), or its Load More (as many as are shown). A newer one makes
 * the one under way stale.
 */
export interface IListSchemasMessage extends ISchemasListing {
    type: "listSchemas";
    offset: number;
}

/**
 * List a batch of a schema's objects of one type whose names start with
 * `filter` (empty: all), after the first `offset`: its group opened or its
 * filter changed (0), or its Load More (as many as are shown).
 */
export interface IListObjectsMessage extends IObjectsListing {
    type: "listObjects";
    offset: number;
}

/**
 * List a batch of the accounts whose users' names start with `filter`
 * (empty: all), after the first `offset`: the User Accounts section shown
 * or its filter changed (0), or its Load More (as many as are shown).
 */
export interface IListAccountsMessage extends IAccountsListing {
    type: "listAccounts";
    offset: number;
}

/** Show an object in Object Details: a click on it. */
export interface IShowObjectMessage {
    type: "showObject";
    schema: string;
    objectType: ObjectType;
    name: string;
}

/**
 * Edit a table, or select a table's or view's rows: an object's hover
 * buttons, as its row's in the Connections view.
 */
export interface IObjectActionMessage {
    type: "objectAction";
    action: DetailsAction;
    schema: string;
    name: string;
}

/**
 * Open the schema editor: on a new schema (the Schemas heading's +), or on
 * `schema` (a schema's hover button).
 */
export interface IEditSchemaMessage {
    type: "editSchema";
    schema?: string;
}

export type InstanceWebviewMessage =
    | IInstanceRetryMessage
    | IResumeStatusMessage
    | IPauseStatusMessage
    | IListSchemasMessage
    | IListObjectsMessage
    | IListAccountsMessage
    | IShowObjectMessage
    | IObjectActionMessage
    | IEditSchemaMessage;
