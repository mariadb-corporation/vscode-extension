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

export type InstanceHostMessage =
    | IInstanceInfoMessage
    | IInstanceFailedMessage;

/** Read the server again, after it failed. */
export interface IInstanceRetryMessage {
    type: "retry";
}

export type InstanceWebviewMessage = IInstanceRetryMessage;
