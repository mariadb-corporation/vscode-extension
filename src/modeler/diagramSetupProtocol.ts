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
import type { IDiagramSetup, ISize } from "./diagramSetup.js";

/**
 * What the Diagram Setup editor's page and its panel say to each other.
 * Pure, shared by the extension and the webview.
 */

/** What the editor starts from. */
export interface IDiagramSetupData {
    /** Whether it makes a new diagram, rather than set one up. */
    isNew: boolean;
    /** The project's name, for the heading. */
    project: string;
    /** The diagram's setup as it is, or a new one's. */
    setup: IDiagramSetup;
    /** The names of the project's other diagrams: a name is not taken twice. */
    others: string[];
    /** What its figures cover, with msm's margin: none for a new one. */
    extent?: ISize;
}

/** The page's starting state, sent once it says it is ready. */
export interface IDiagramSetupLoadMessage {
    type: "load";
    data: IDiagramSetupData;
}

/** The diagram could not be read: why. Nothing can be set up. */
export interface IDiagramSetupLoadFailedMessage {
    type: "loadFailed";
    message: string;
}

/** An Apply that did not go through; the editor stays open. */
export interface IDiagramSetupApplyFailedMessage {
    type: "applyFailed";
    message: string;
}

export type DiagramSetupHostMessage =
    | IDiagramSetupLoadMessage
    | IDiagramSetupLoadFailedMessage
    | IDiagramSetupApplyFailedMessage
    | IBusyMessage;

/** Create the diagram, or set it up, as this. */
export interface IDiagramSetupApplyMessage {
    type: "apply";
    setup: IDiagramSetup;
}

export type DiagramSetupWebviewMessage =
    | IReadyMessage
    | IDiagramSetupApplyMessage
    | ICancelMessage;
