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

import type * as vscode from "vscode";

/** Something selected on a project's diagram. */
export interface IMsmSelected {
    /**
     * What it is: a schema object's type (`table`, `view`, `routine`,
     * ...) for the figures showing one, `rest` for a REST object figure,
     * `layer` for a layer.
     */
    kind: string;
    /** Its name; a REST object's request path. */
    name: string;
}

/** The MSM project diagram in front. */
export interface IMsmContext {
    /** The project folder. */
    project: string;
    schema: string;
    /** The diagram shown. */
    diagram: string;
    /** Whether its tab is the active editor. */
    active: boolean;
    /**
     * Whether its tab is the one shown in its editor group: still true
     * while the user types into a chat opened as an editor beside it.
     */
    visible: boolean;
    selection: IMsmSelected[];
}

/**
 * The API this extension exports from `activate`, for other extensions
 * (mariadb-shell-agent's) to read with
 * `vscode.extensions.getExtension("mariadb.mariadb-shell")?.exports`.
 *
 * Read only, and kept compatible: a member is added under the same
 * `version`, and `version` goes up only where one changes or goes.
 */
export interface IMariaDbShellApi {
    /** The API's version: 1. */
    readonly version: 1;
    /** MariaDB Schema Management. */
    readonly msm: {
        /**
         * @returns The MSM project diagram last in front, with what is
         *          selected on it; undefined where none is open.
         */
        getContext(): IMsmContext | undefined;
        /** Fires as `getContext` would answer differently. */
        readonly onDidChangeContext: vscode.Event<void>;
    };
}

/**
 * @param msm Where its MSM answers come from.
 *
 * @returns The API `activate` returns, frozen.
 */
export const createExtensionApi = (
    msm: IMariaDbShellApi["msm"],
): IMariaDbShellApi => {
    return Object.freeze({
        version: 1 as const,
        msm: Object.freeze({ ...msm }),
    });
};
