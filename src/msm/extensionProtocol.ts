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
    IMsmExtension,
    IMsmExtensionSelection,
} from "../mcp/msmApi.js";
import type { ExtensionNames, IExtensionItem } from "./extensionWizard.js";

/** The MSM Extension wizard's messages, between its page and the extension. */

/** A file a run wrote: its path and how it is shown. */
export interface IExtensionFile {
    path: string;
    /** Relative to the project, where it is in it. */
    label: string;
}

/** What the wizard shows. */
export interface IExtensionLoadMessage {
    type: "load";
    /** The project's schema. */
    schema: string;
    /** What it was opened on. */
    item: IExtensionItem;
    /** How the item is named: "table orders", "schema shop". */
    itemLabel: string;
    /** The extensions offered for the item, with the project's last runs. */
    extensions: IMsmExtension[];
    /** The definitions msm would not offer, and why. */
    problems: string[];
    /** The project's objects, by kind. */
    names: ExtensionNames;
    /** Each trigger's table, by the trigger's name. */
    triggerTables: Record<string, string>;
}

/** Messages from the extension to the wizard. */
export type ExtensionHostMessage =
    | IExtensionLoadMessage
    | { type: "busy"; busy: boolean }
    | { type: "error"; message: string }
    /** A folder picked with Browse, for the parameter it was picked for. */
    | { type: "browsed"; name: string; path: string }
    | {
        type: "result";
        message: string;
        warnings: string[];
        /** The diagrams the run changed, by name. */
        diagrams: string[];
        files: IExtensionFile[];
    };

/** Messages from the wizard to the extension. */
export type ExtensionWebviewMessage =
    | { type: "ready" }
    | {
        type: "run";
        extension: string;
        /** Its caption, for the question and the action. */
        caption: string;
        selection: IMsmExtensionSelection;
        options: Record<string, unknown>;
        /** What the run takes away, as the page said it: for the question. */
        removal?: string;
    }
    | { type: "openFile"; path: string }
    /**
     * Browse, by a `directory` parameter: the extension opens a folder
     * picker where its value points (a relative one, the project's).
     */
    | { type: "browse"; name: string; current: string }
    | { type: "close" };
