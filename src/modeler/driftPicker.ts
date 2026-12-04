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

/** Asks what a diagram's schema is compared with, for its drift. */

import * as vscode from "vscode";

import { newestFirst } from "../versionOrder.js";
import type { DriftComparison, DriftPlace } from "./schemaDrift.js";

/** What the picker offers. */
export interface IDriftChoices {
    /** The project's releases, in any order. */
    releases: readonly string[];
    /** The stored connections. */
    connections: ReadonlyArray<{ uri: string; caption: string }>;
}

interface IComparisonItem extends vscode.QuickPickItem {
    comparison?: DriftComparison;
    /** Picks a release, or a connection, next. */
    next?: "release" | "server";
}

/**
 * Asks what a diagram's schema is compared with. A live schema's diagram
 * has only its deployment to be compared with: nothing is asked.
 *
 * @param place Where the diagram is.
 * @param choices What there is to compare with.
 * @param last What it was compared with last, offered first.
 *
 * @returns The comparison; undefined where the user cancelled.
 */
export const pickComparison = async (
    place: DriftPlace,
    choices: IDriftChoices,
    last?: DriftComparison,
): Promise<DriftComparison | undefined> => {
    if (place.kind === "connection") {
        return { kind: "deployment" };
    }
    // msm lists the releases in no order of their versions.
    const releases = newestFirst(choices.releases);
    const items: IComparisonItem[] = [];
    if (last !== undefined && last.kind === "server") {
        items.push({
            label: `$(server) ${last.caption}`,
            description: `development against ${last.schema} on the server`,
            comparison: last,
        });
    }
    if (releases.length > 0) {
        items.push({
            label: "$(history) Previous Release",
            description: `release ${releases[0]} `
                + "against development",
            comparison: { kind: "release", version: "previous" },
        });
    }
    // A release other than the previous one compared with last: first.
    if (last !== undefined && last.kind === "release"
        && last.version !== "previous") {
        items.unshift({
            label: `$(tag) Release ${last.version}`,
            description: "against development",
            comparison: last,
        });
    }
    if (releases.length > 1) {
        items.push({ label: "$(tag) Another Release...", next: "release" });
    }
    if (choices.connections.length > 0) {
        items.push({ label: "$(server) A Server...", next: "server",
            description: "development against a schema on a server" });
    }
    if (items.length === 0) {
        void vscode.window.showInformationMessage("The project has no "
            + "release to compare with yet, and there is no connection to "
            + "compare with a server: add one in the Connections view.");

        return undefined;
    }
    const picked = await vscode.window.showQuickPick(items, {
        title: `Compare ${place.schema} with`,
        placeHolder: "What the diagram's drift is shown against",
    });
    if (picked === undefined) {
        return undefined;
    }
    if (picked.comparison !== undefined) {
        return picked.comparison;
    }
    if (picked.next === "release") {
        const version = await vscode.window.showQuickPick(
            releases, {
                title: `Compare development of ${place.schema} with release`,
            });

        return version === undefined ? undefined
            : { kind: "release", version };
    }
    const connection = await vscode.window.showQuickPick(
        choices.connections.map((each) => {
            return { label: each.caption, description: each.uri,
                uri: each.uri };
        }), { title: `Compare development of ${place.schema} with the `
            + "schema on" });
    if (connection === undefined) {
        return undefined;
    }
    const schema = await vscode.window.showInputBox({
        title: `The schema on ${connection.label}`,
        value: last?.kind === "server" && last.connection === connection.uri
            ? last.schema : place.schema,
        validateInput: (value) => {
            return value.trim() === "" ? "A schema is needed." : undefined;
        },
    });

    return schema === undefined ? undefined
        : { kind: "server", connection: connection.uri,
            caption: connection.label, schema: schema.trim() };
};
