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

import type { IMsmProjectContext } from "../../msm/msmFields.js";
import type { IMsmOpenMessage } from "../../msm/msmProtocol.js";
import type {
    IInstanceRetryMessage,
    IListObjectsMessage,
    IListSchemasMessage,
    IObjectActionMessage,
    IObjectsFailedMessage,
    IObjectsMessage,
    ISchemasChangedMessage,
    ISchemasFailedMessage,
    ISchemasMessage,
    IShowObjectMessage,
} from "../instance/instanceProtocol.js";

/**
 * What the MSM Project page and its controller say to each other, inside
 * the overview's `page` messages. Its Schemas section is the Database
 * Instance page's, so it speaks that section's messages.
 */

/** A diagram of the project, as its Diagrams section shows it. */
export interface IProjectDiagram {
    name: string;
    figures: number;
}

/**
 * The project's diagrams, as msm lists them: once the section asked, and
 * again whenever they differ from what was sent last.
 */
export interface IDiagramsMessage {
    type: "diagrams";
    diagrams: IProjectDiagram[];
}

/** The project's diagrams could not be listed: why. */
export interface IDiagramsFailedMessage {
    type: "diagramsFailed";
    message: string;
}

/** What was read of the project: what its information section shows. */
export interface IProjectInfoMessage {
    type: "projectInfo";
    project: IMsmProjectContext;
}

/** The project could not be read: why. */
export interface IProjectFailedMessage {
    type: "projectFailed";
    message: string;
}

export type ProjectHostMessage =
    | IProjectInfoMessage
    | IProjectFailedMessage
    | IDiagramsMessage
    | IDiagramsFailedMessage
    | ISchemasMessage
    | ISchemasFailedMessage
    | IObjectsMessage
    | IObjectsFailedMessage
    | ISchemasChangedMessage;

/** What the information section's buttons open: the dialog's. */
export type ProjectOpenTarget = IMsmOpenMessage["what"];

/**
 * One of the information section's buttons: the development script to
 * open, or one of the project's dialogs.
 */
export interface IProjectOpenMessage {
    type: "projectOpen";
    what: ProjectOpenTarget;
}

/** List the project's diagrams, and send them again when they change. */
export interface IListDiagramsMessage {
    type: "listDiagrams";
}

/** Open one of the project's diagrams in the diagram viewer. */
export interface IOpenDiagramMessage {
    type: "openDiagram";
    name: string;
}

/** Make a new diagram in the project, its name asked for, and open it. */
export interface INewDiagramMessage {
    type: "newDiagram";
}

export type ProjectWebviewMessage =
    /** Read the project again, after it failed. */
    | IInstanceRetryMessage
    | IProjectOpenMessage
    | IListDiagramsMessage
    | IOpenDiagramMessage
    | INewDiagramMessage
    | IListSchemasMessage
    | IListObjectsMessage
    | IShowObjectMessage
    | IObjectActionMessage;
