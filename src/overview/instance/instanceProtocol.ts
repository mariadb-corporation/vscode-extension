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

import type { IInstanceInfo } from "./instanceModel.js";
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

export type InstanceHostMessage =
    | IInstanceInfoMessage
    | IInstanceFailedMessage
    | IStatusHistoryMessage
    | IStatusPointMessage
    | IStatusFailedMessage
    | IStatusDeniedMessage
    | IStatusStoppedMessage;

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

export type InstanceWebviewMessage =
    | IInstanceRetryMessage
    | IResumeStatusMessage
    | IPauseStatusMessage;
