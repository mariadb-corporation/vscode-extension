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

import type { IStoredConnection } from "./connectionStore.js";
import { connectionLabel, schemeOf } from "./connectionUri.js";

/**
 * A connection a dialog's connection field offers (Deploy Schema, Copy
 * Schemas / Tables / Instance), as `webview/src/ConnectionPicker.tsx`
 * shows it. The webviews bundle this module: it imports nothing Node-only.
 */
export interface IConnectionChoice {
    /** Its URI, which is what is sent back. */
    uri: string;
    /** The address, without the scheme: `dba@host:3306`. */
    label: string;
    /**
     * The scheme, `mariadb+ssh`, shown as a tag beside the address: without
     * it a tunnelled connection reads as the plain one.
     */
    scheme: string;
    /** The name the user gave it, where there is one. */
    caption?: string;
    /** Whether it is in the shared MCP list. */
    mcp: boolean;
}

/** A configured connection, as a connection field needs to know it. */
export type IListedConnection = Pick<IStoredConnection, "uri" | "kind"
    | "caption">;

/**
 * What a connection field offers: each URI once, as the work connects by
 * URI, in the order the lists have them. One in both lists is marked MCP
 * and keeps the first caption either gives it.
 *
 * @param stored The connections of both lists.
 * @param except A URI to leave out: the one copied from.
 *
 * @returns The choices.
 */
export const connectionChoices = (
    stored: readonly IListedConnection[],
    except?: string,
): IConnectionChoice[] => {
    const byUri = new Map<string, IConnectionChoice>();
    for (const connection of stored) {
        if (connection.uri === except) {
            continue;
        }
        const choice = byUri.get(connection.uri)
            ?? { uri: connection.uri, label: connectionLabel(connection.uri),
                scheme: schemeOf(connection.uri), mcp: false };
        choice.mcp ||= connection.kind === "mcp";
        const caption = connection.caption?.trim();
        if (choice.caption === undefined && caption) {
            choice.caption = caption;
        }
        byUri.set(connection.uri, choice);
    }

    return [...byUri.values()];
};
