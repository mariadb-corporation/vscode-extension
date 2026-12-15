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

import * as vscode from "vscode";

import type { IServerStatus } from "../mcp/serverStarter.js";
import { errorText } from "../text.js";
import {
    deploymentTreeItem,
    type IDeploymentSandboxNode,
    type IDeploymentSources,
} from "./deploymentsTreeProvider.js";
import type { IRestdNode } from "./restdTreeProvider.js";
import type { IconResolver } from "./schemaTree.js";
import { ViewStateTracker, type ViewState } from "./viewState.js";

/**
 * The context key the Sandboxes & REST Daemons view's welcome content
 * switches on.
 */
export const SANDBOXES_AND_DAEMONS_VIEW_STATE_CONTEXT_KEY =
    "mariadb.sandboxesAndDaemonsView";

/** A row of the Sandboxes & REST Daemons view. */
export type SandboxOrDaemonNode = IDeploymentSandboxNode | IRestdNode;

/**
 * Feeds the Sandboxes & REST Daemons view: the sandboxes, each with the
 * REST Daemons that serve it under it, then the REST Daemons set up for
 * any other server - every deployment `restd.get_restd_status` lists.
 *
 * It lists nothing of its own, as the Deployments view does not: the
 * sandboxes' and the daemons' providers keep their lists and know what is
 * being done to each row, so this draws from them and redraws whenever
 * either does.
 */
export class SandboxesAndDaemonsTreeProvider
    implements vscode.TreeDataProvider<SandboxOrDaemonNode>, vscode.Disposable {

    readonly #onDidChangeTreeData =
        new vscode.EventEmitter<SandboxOrDaemonNode | undefined>();
    readonly #viewState: ViewStateTracker;
    readonly #subscriptions: vscode.Disposable[];

    public readonly onDidChangeTreeData = this.#onDidChangeTreeData.event;

    /**
     * @param sources Where the rows come from.
     * @param resolveIcon Finds the extension's images, the rows' icons.
     * @param log Where to write a failure.
     * @param status How the server's startup is going.
     */
    public constructor(
        private readonly sources: IDeploymentSources,
        private readonly resolveIcon: IconResolver,
        private readonly log: (message: string) => void,
        status?: IServerStatus,
    ) {
        this.#viewState = new ViewStateTracker(
            SANDBOXES_AND_DAEMONS_VIEW_STATE_CONTEXT_KEY, status);
        this.#subscriptions = [
            sources.sandboxes.onDidChangeTreeData(() => { this.refresh(); }),
            sources.daemons.onDidChangeTreeData(() => { this.refresh(); }),
        ];
    }

    /**
     * Redraws the view from what the two providers keep.
     *
     * @returns Nothing.
     */
    public refresh(): void {
        this.#onDidChangeTreeData.fire(undefined);
    }

    /**
     * @param node The node to show.
     *
     * @returns The item VS Code should draw for it.
     */
    public getTreeItem(node: SandboxOrDaemonNode): vscode.TreeItem {
        return deploymentTreeItem(node, this.resolveIcon);
    }

    /**
     * @param node Undefined for the root.
     *
     * @returns The sandboxes and the other REST Daemons, or a sandbox's
     *          daemons.
     */
    public async getChildren(
        node?: SandboxOrDaemonNode,
    ): Promise<SandboxOrDaemonNode[]> {
        if (node !== undefined) {
            return node.kind === "sandbox" ? node.daemons : [];
        }

        try {
            const rows = await this.rows();
            this.#viewState.listed();

            return rows;
        } catch (error) {
            // Logged, not notified, as in the other views.
            this.log(`Failed to list the sandboxes: ${errorText(error)}`);
            this.#viewState.failed();

            return [];
        }
    }

    /**
     * The view's top-level rows.
     *
     * @returns The sandboxes, by port as they are listed, each with its
     *          daemons; then the daemons of no sandbox listed. Rejects
     *          where the sandboxes cannot be listed.
     */
    public async rows(): Promise<SandboxOrDaemonNode[]> {
        // Both at once. A failed listing of the daemons comes back empty:
        // the sandboxes are still worth showing without them.
        const daemons = this.#daemons();
        const sandboxes = await this.sources.sandboxes.nodes();
        const listed = await daemons;
        const ports = new Set(sandboxes.map((sandbox) => {
            return sandbox.port;
        }));

        return [
            ...sandboxes.map((sandbox): IDeploymentSandboxNode => {
                return {
                    ...sandbox,
                    daemons: listed.filter((daemon) => {
                        return daemon.sandbox_port === sandbox.port;
                    }),
                };
            }),
            ...listed.filter((daemon) => {
                return daemon.sandbox_port === null
                    || !ports.has(daemon.sandbox_port);
            }),
        ];
    }

    /**
     * @returns The REST Daemons, or none where they cannot be listed.
     */
    async #daemons(): Promise<IRestdNode[]> {
        try {
            return await this.sources.daemons.nodes();
        } catch (error) {
            this.log(`Failed to list the REST Daemons: ${errorText(error)}`);

            return [];
        }
    }

    /** @returns What the view should say while it has no rows. */
    public get state(): ViewState {
        return this.#viewState.state;
    }

    /**
     * Stops listening to the providers and the server's startup.
     *
     * @returns Nothing.
     */
    public dispose(): void {
        for (const subscription of this.#subscriptions) {
            subscription.dispose();
        }
        this.#viewState.dispose();
        this.#onDidChangeTreeData.dispose();
    }
}
