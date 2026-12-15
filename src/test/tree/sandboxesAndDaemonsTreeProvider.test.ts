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

import { beforeEach, describe, expect, it } from "vitest";

import type { IDeploymentSandboxNode } from "../../tree/deploymentsTreeProvider.js";
import type { IRestdNode } from "../../tree/restdTreeProvider.js";
import {
    SANDBOXES_AND_DAEMONS_VIEW_STATE_CONTEXT_KEY,
    SandboxesAndDaemonsTreeProvider,
} from "../../tree/sandboxesAndDaemonsTreeProvider.js";
import type { ISandboxNode } from "../../tree/sandboxesTreeProvider.js";
import type { IconResolver } from "../../tree/schemaTree.js";
import {
    contextKeys,
    EventEmitter,
    resetVscodeMock,
    TreeItemCollapsibleState,
} from "../mocks/vscode.js";

/** Resolves an icon to its file name, which is what the tests compare. */
const resolveIcon: IconResolver = (name: string) => {
    return { light: `light/${name}`, dark: `dark/${name}` } as never;
};

const running: ISandboxNode = {
    kind: "sandbox", port: 3310, version: "12.3.2", status: "running",
};
const stopped: ISandboxNode = {
    kind: "sandbox", port: 3320, version: "11.8.9", status: "stopped",
};
const daemon = (extra: Partial<IRestdNode> = {}): IRestdNode => {
    return {
        kind: "restd",
        directory: "/sandboxes/3310/restd",
        port: 8443,
        url: "https://localhost:8443",
        status: "running",
        metadata_schema: "mysql_rest_service_metadata",
        log_path: "/sandboxes/3310/restd/log/mariadb-restd.log",
        host: "127.0.0.1",
        server_port: 3310,
        pid: 4711,
        connection_uri: "mariadb://root@127.0.0.1:3310",
        sandbox_port: 3310,
        ...extra,
    };
};
/** A sandbox's daemon, and one set up for another server. */
const sandboxDaemon = daemon();
const serverDaemon = daemon({
    directory: "/home/u/.mariadb-restd", port: 8444, status: "stopped",
    host: "db.example.com", server_port: 3306, sandbox_port: null,
    connection_uri: "mariadb://dba@db.example.com:3306",
});

/** A source of rows, as the sandboxes' and the daemons' providers are. */
interface IFakeSource<T> {
    rows: T[];
    /** Makes the listing reject. */
    failing: boolean;
    emitter: EventEmitter<unknown>;
    nodes(): Promise<T[]>;
    onDidChangeTreeData: EventEmitter<unknown>["event"];
}

const createSource = <T,>(rows: T[]): IFakeSource<T> => {
    const emitter = new EventEmitter<unknown>();
    const source: IFakeSource<T> = {
        rows,
        failing: false,
        emitter,
        nodes: () => {
            return source.failing
                ? Promise.reject(new Error("Unknown tool"))
                : Promise.resolve(source.rows);
        },
        onDidChangeTreeData: emitter.event,
    };

    return source;
};

describe("SandboxesAndDaemonsTreeProvider", () => {
    let logs: string[];

    beforeEach(() => {
        resetVscodeMock();
        logs = [];
    });

    const create = (
        sandboxes: IFakeSource<ISandboxNode>,
        daemons: IFakeSource<IRestdNode>,
    ): SandboxesAndDaemonsTreeProvider => {
        return new SandboxesAndDaemonsTreeProvider(
            { sandboxes, daemons } as never,
            resolveIcon,
            (message) => { logs.push(message); },
        );
    };

    it("lists the sandboxes with their REST Daemons, then any other "
        + "server's daemons", async () => {
        const provider = create(createSource([running, stopped]),
            createSource([serverDaemon, sandboxDaemon]));

        const rows = await provider.getChildren();

        expect(rows).toEqual([
            { ...running, daemons: [sandboxDaemon] },
            { ...stopped, daemons: [] },
            serverDaemon,
        ]);
        expect(contextKeys.get(SANDBOXES_AND_DAEMONS_VIEW_STATE_CONTEXT_KEY))
            .toBe("listed");
        const sandbox = rows[0] as IDeploymentSandboxNode;
        expect(provider.getTreeItem(sandbox).collapsibleState)
            .toBe(TreeItemCollapsibleState.Expanded);
        expect(await provider.getChildren(sandbox)).toEqual([sandboxDaemon]);
        expect(await provider.getChildren(serverDaemon)).toEqual([]);
        // The rows' own commands take them as they are.
        expect(provider.getTreeItem(serverDaemon).contextValue)
            .toBe("mariadbRestd.stopped");
    });

    it("draws the rows with the extension's images", async () => {
        const provider = create(createSource([running, stopped]),
            createSource([sandboxDaemon, serverDaemon]));
        const [first, second, third] = await provider.getChildren();

        expect([first!, second!, third!, sandboxDaemon].map((node) => {
            const { iconPath } = provider.getTreeItem(node);

            return (iconPath as unknown as { light: string }).light;
        })).toEqual([
            "light/sandboxDatabaseRunning.svg",
            "light/sandboxDatabaseOutline.svg",
            "light/restDaemonNotActive.svg",
            "light/restDaemonRunning.svg",
        ]);
    });

    it("keeps a daemon whose sandbox is not listed at the top", async () => {
        const provider = create(createSource([stopped]),
            createSource([sandboxDaemon]));

        expect(await provider.getChildren())
            .toEqual([{ ...stopped, daemons: [] }, sandboxDaemon]);
    });

    it("lists the REST Daemons of other servers with no sandbox",
        async () => {
            const provider = create(createSource([]),
                createSource([serverDaemon]));

            expect(await provider.getChildren()).toEqual([serverDaemon]);
        });

    it("redraws whenever the lists it draws from change", () => {
        const sandboxes = createSource([running]);
        const daemons = createSource([sandboxDaemon]);
        const provider = create(sandboxes, daemons);
        let redraws = 0;
        provider.onDidChangeTreeData(() => { redraws += 1; });

        sandboxes.emitter.fire(undefined);
        daemons.emitter.fire(undefined);

        expect(redraws).toBe(2);
        provider.dispose();
        sandboxes.emitter.fire(undefined);
        expect(redraws).toBe(2);
    });

    it("shows the sandboxes where the daemons cannot be listed",
        async () => {
            const daemons = createSource([sandboxDaemon]);
            daemons.failing = true;
            const provider = create(createSource([running]), daemons);

            expect(await provider.getChildren())
                .toEqual([{ ...running, daemons: [] }]);
            expect(logs).toEqual(
                ["Failed to list the REST Daemons: Unknown tool"]);
        });

    it("shows any server's daemons where the sandboxes cannot be listed",
        async () => {
            const sandboxes = createSource([running]);
            sandboxes.failing = true;
            const provider = create(sandboxes, createSource([serverDaemon]));

            expect(await provider.getChildren()).toEqual([serverDaemon]);
            expect(provider.state).toBe("listed");
            expect(logs).toEqual(
                ["Failed to list the sandboxes: Unknown tool"]);
        });

    it("says the listing failed where the daemons fail and there is no "
        + "sandbox", async () => {
        const daemons = createSource([serverDaemon]);
        daemons.failing = true;
        const provider = create(createSource([]), daemons);

        expect(await provider.getChildren()).toEqual([]);
        expect(provider.state).toBe("failed");
        expect(logs).toEqual(
            ["Failed to list the REST Daemons: Unknown tool"]);
    });

    it("says the listing failed, logging why", async () => {
        const sandboxes = createSource([running]);
        sandboxes.failing = true;
        const provider = create(sandboxes, createSource([]));

        expect(await provider.getChildren()).toEqual([]);

        expect(provider.state).toBe("failed");
        expect(contextKeys.get(SANDBOXES_AND_DAEMONS_VIEW_STATE_CONTEXT_KEY))
            .toBe("failed");
        expect(logs).toEqual(["Failed to list the sandboxes: Unknown tool"]);
    });
});
