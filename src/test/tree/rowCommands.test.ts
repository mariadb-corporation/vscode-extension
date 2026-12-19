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

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
    RestdTreeItem,
    restdCommandIds,
    type IRestdNode,
} from "../../tree/restdTreeProvider.js";
import {
    MSM_EXTENSION_ROWS_KEY,
    MSM_RUN_EXTENSION_COMMAND,
} from "../../msm/extensionWizard.js";
import { extensionRowsOf } from "../../msm/msmExtensions.js";
import { msmProjectCommandGroups } from "../../tree/msmProjectsTreeProvider.js";
import {
    SandboxTreeItem,
    sandboxCommandIds,
    type ISandboxNode,
} from "../../tree/sandboxesTreeProvider.js";

/**
 * The overview's deployment menus are built from `sandboxCommandIds` and
 * `restdCommandIds`; the Deployments view's rows from package.json's
 * `view/item/context` entries, by the rows' `contextValue`. These hold the
 * two together: in every state, the same commands, in the same order.
 */

interface IMenuEntry {
    command: string;
    when?: string;
    group?: string;
}

const MENU = (JSON.parse(readFileSync(
    join(import.meta.dirname, "..", "..", "..", "package.json"), "utf8",
)) as { contributes: { menus: Record<string, IMenuEntry[]> } })
    .contributes.menus["view/item/context"]!;

/**
 * @param entry A menu entry.
 * @param viewItem A row's context value.
 *
 * @param context The array context keys set, by name.
 *
 * @returns Whether the entry's `viewItem` test passes for it. Only the
 *          forms these rows' entries use: `==`, `=~ /.../` and `in <key>`.
 */
const offeredOn = (
    entry: IMenuEntry,
    viewItem: string,
    context: Readonly<Record<string, readonly string[]>> = {},
): boolean => {
    const within = /viewItem in (\S+)/u.exec(entry.when ?? "");
    if (within) {
        return context[within[1]!]?.includes(viewItem) === true;
    }
    const equals = /viewItem == (\S+)/u.exec(entry.when ?? "");
    if (equals) {
        return equals[1] === viewItem;
    }
    const matches = /viewItem =~ \/(.+?)\//u.exec(entry.when ?? "");

    return matches !== null
        && new RegExp(matches[1]!.replaceAll("\\\\", "\\"), "u")
            .test(viewItem);
};

/**
 * @param group A menu entry's group: `0_msm@4`.
 *
 * @returns Its name and its position in it.
 */
const order = (group = ""): [string, number] => {
    const [name, position] = group.split("@");

    return [name ?? "", Number(position ?? 0)];
};

/**
 * @param viewItem A row's context value.
 * @param prefix The commands the row's kind has: `mariadb.restd.`.
 *
 * @returns What the row's context menu offers, in its order: by group,
 *          then by the position within it. The inline buttons repeat the
 *          menu's entries, so they are left out.
 */
const menuOf = (viewItem: string, prefix: RegExp): string[] => {
    return entriesOf(viewItem, prefix).map((entry) => {
        return entry.command;
    });
};

/**
 * @param viewItem A row's context value.
 * @param prefix The commands the row's kind has.
 * @param context The array context keys set, by name.
 *
 * @returns What the row's context menu offers, by its groups.
 */
const menuGroupsOf = (
    viewItem: string,
    prefix: RegExp,
    context?: Readonly<Record<string, readonly string[]>>,
): string[][] => {
    const groups = new Map<string, string[]>();
    for (const entry of entriesOf(viewItem, prefix, context)) {
        const [name] = order(entry.group);
        groups.set(name, [...groups.get(name) ?? [], entry.command]);
    }

    return [...groups.values()];
};

/**
 * @param viewItem A row's context value.
 * @param prefix The commands the row's kind has.
 * @param context The array context keys set, by name.
 *
 * @returns The row's context menu entries, inline buttons left out, in
 *          the menu's order.
 */
const entriesOf = (
    viewItem: string,
    prefix: RegExp,
    context?: Readonly<Record<string, readonly string[]>>,
): IMenuEntry[] => {
    return MENU.filter((entry) => {
        return prefix.test(entry.command)
            && !(entry.group ?? "").startsWith("inline")
            && offeredOn(entry, viewItem, context);
    }).sort((left, right) => {
        const [leftGroup, leftAt] = order(left.group);
        const [rightGroup, rightAt] = order(right.group);

        return leftGroup.localeCompare(rightGroup) || leftAt - rightAt;
    });
};

describe("a sandbox's commands", () => {
    const states: ISandboxNode[] = [
        { kind: "sandbox", port: 3310, version: "13.1.1", status: "running" },
        { kind: "sandbox", port: 3310, version: "13.1.1", status: "stopped" },
        { kind: "sandbox", port: 3310, version: "13.1.1", status: "running",
            action: "stopping" },
    ];

    it.each(states)("are its row's menu: $status, $action", (node) => {
        const viewItem = new SandboxTreeItem(node, () => {
            return { light: "", dark: "" } as never;
        }).contextValue!;

        expect(sandboxCommandIds(node))
            .toEqual(menuOf(viewItem, /Sandbox$/u));
    });
});

describe("a REST Daemon's commands", () => {
    const base = {
        kind: "restd", directory: "/restd/1", host: "127.0.0.1",
        server_port: 3310, port: 8443, url: "https://localhost:8443",
        pid: 1, log_path: "/restd/1/log", metadata_schema: "mysql_rest_service_metadata",
        connection_uri: null,
    } as const;
    const states = [
        { ...base, status: "running" },
        { ...base, status: "stopped" },
        { ...base, status: "running", action: "stopping" },
    ] as unknown as IRestdNode[];

    it.each(states)("are its row's menu: $status, $action", (node) => {
        const viewItem = new RestdTreeItem(node, () => {
            return { light: "", dark: "" } as never;
        }).contextValue!;

        expect(restdCommandIds(node))
            .toEqual(menuOf(viewItem, /^mariadb\.restd\./u));
    });
});

describe("an MSM project's commands", () => {
    // Run MSM Extension... is there only where an extension targets
    // projects (the context key), which the row's menu says too.
    it.each([
        ["mariadbMsmProject", true, false],
        ["mariadbMsmProject.diffed", true, true],
        ["mariadbMsmProject.missing", false, false],
    ])("are its row's menu, by group: %s", (viewItem, exists, diffed) => {
        expect(msmProjectCommandGroups({ exists, diffed }))
            .toEqual(menuGroupsOf(viewItem, /^mariadb\./u));
    });

    it("offer Run MSM Extension... where an extension targets projects, as "
        + "the row's menu does", () => {
        const context = { [MSM_EXTENSION_ROWS_KEY]: extensionRowsOf(["project"]) };
        const groups = menuGroupsOf("mariadbMsmProject", /^mariadb\./u, context);
        expect(msmProjectCommandGroups({ exists: true }, true)).toEqual(groups);
        expect(groups.flat()).toContain(MSM_RUN_EXTENSION_COMMAND);
    });
});
