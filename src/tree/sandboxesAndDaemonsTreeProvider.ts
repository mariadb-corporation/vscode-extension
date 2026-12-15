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
import type { ISandboxNode } from "./sandboxesTreeProvider.js";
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
        } catch {
            // Logged by rows(), not notified, as in the other views.
            this.#viewState.failed();

            return [];
        }
    }

    /**
     * The view's top-level rows. Each list that fails is logged; the other
     * is still shown where it has rows.
     *
     * @returns The sandboxes, by port as they are listed, each with its
     *          daemons; then the daemons of no sandbox listed. Rejects
     *          where nothing could be listed: the sandboxes failed and no
     *          daemon was listed, or the daemons failed and there is no
     *          sandbox - the view must not say none has been set up.
     */
    public async rows(): Promise<SandboxOrDaemonNode[]> {
        let daemonsFailed: unknown;
        const listing = this.sources.daemons.nodes().catch((error: unknown) => {
            daemonsFailed = error ?? new Error("unknown error");
            this.log(`Failed to list the REST Daemons: ${errorText(error)}`);

            return [] as IRestdNode[];
        });

        let listed: ISandboxNode[];
        try {
            listed = await this.sources.sandboxes.nodes();
        } catch (error) {
            this.log(`Failed to list the sandboxes: ${errorText(error)}`);
            // Any connection's REST Daemons are still worth showing.
            const daemons = await listing;
            if (daemons.length === 0) {
                throw error;
            }

            return daemons;
        }

        const daemons = await listing;
        if (daemonsFailed !== undefined && listed.length === 0) {
            throw daemonsFailed;
        }
        const sandboxes = listed.map((sandbox): IDeploymentSandboxNode => {
            return {
                ...sandbox,
                daemons: daemons.filter((daemon) => {
                    return daemon.sandbox_port === sandbox.port;
                }),
            };
        });
        const ports = new Set(sandboxes.map((sandbox) => {
            return sandbox.port;
        }));

        return [
            ...sandboxes,
            ...daemons.filter((daemon) => {
                return daemon.sandbox_port === null
                    || !ports.has(daemon.sandbox_port);
            }),
        ];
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
