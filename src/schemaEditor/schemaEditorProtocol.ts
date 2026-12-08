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

import type {
    IBusyMessage,
    ICancelMessage,
    IReadyMessage,
} from "../webview/dialogProtocol.js";
import type { ISchemaEditorData, ISchemaFields } from "./schemaFields.js";

/**
 * What the schema editor's page and its panel say to each other. Pure,
 * shared by the extension and the webview.
 */

/** The page's starting state, sent once it says it is ready. */
export interface ISchemaLoadMessage {
    type: "load";
    data: ISchemaEditorData;
}

/** The server could not be read: why. Nothing can be edited. */
export interface ISchemaLoadFailedMessage {
    type: "loadFailed";
    message: string;
}

/** An Apply that did not go through; the editor stays open. */
export interface ISchemaApplyFailedMessage {
    type: "applyFailed";
    message: string;
}

export type SchemaEditorHostMessage =
    | ISchemaLoadMessage
    | ISchemaLoadFailedMessage
    | ISchemaApplyFailedMessage
    | IBusyMessage;

/** Create the schema, or change it, to these fields. */
export interface ISchemaApplyMessage {
    type: "apply";
    fields: ISchemaFields;
}

export type SchemaEditorWebviewMessage =
    | IReadyMessage
    | ISchemaApplyMessage
    | ICancelMessage;
