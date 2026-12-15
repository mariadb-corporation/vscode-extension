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

import type {
    ISandboxChange,
    ISandboxDeployOptions,
    ISandboxInstance,
} from "../mcp/sandboxApi.js";
import type { IServerStatus } from "../mcp/serverStarter.js";
import type { ISandboxStore } from "../sandboxes/sandboxStore.js";
import { errorText } from "../text.js";
import type { IconResolver } from "./schemaTree.js";
import { ViewStateTracker, type ViewState } from "./viewState.js";

/** The id the Sandboxes view is contributed under. */
export const SANDBOXES_VIEW_ID = "mariadb.sandboxes";

/**
 * The context key the Sandboxes view's welcome content switches on, for
 * the same reason the Connections view has one: an empty list means
 * "not asked yet" for as long as the server takes to come up.
 */
export const SANDBOXES_VIEW_STATE_CONTEXT_KEY = "mariadb.sandboxesView";

/** What the Sandboxes view is showing when it has no rows. */
export type SandboxesViewState = ViewState;

/** What is being done to a sandbox while its row shows a spinner. */
export type SandboxAction = "deploying" | "starting" | "stopping" | "deleting";

/** A row of the Sandboxes view. */
export interface ISandboxNode extends ISandboxInstance {
    kind: "sandbox";
    /** Set while a start, stop or delete of it is under way. */
    action?: SandboxAction;
}

/** How each action reads on the row while it runs. */
const ACTION_CAPTIONS: Record<SandboxAction, string> = {
    deploying: "deploying…",
    starting: "starting…",
    stopping: "stopping…",
    deleting: "deleting…",
};

/**
 * @param node A sandbox.
 *
 * @returns What it is doing: what is being done to it, while something
 *          is, otherwise running or stopped.
 */
export const sandboxState = (node: ISandboxNode): string => {
    return node.action === undefined ? node.status : ACTION_CAPTIONS[node.action];
};

/**
 * @param node A sandbox.
 *
 * @returns Its version and what it is doing, as its row's description.
 */
export const sandboxDescription = (node: ISandboxNode): string => {
    return `${node.version ?? "unknown version"} · ${sandboxState(node)}`;
};

/**
 * @param node A sandbox.
 *
 * @returns Its icon, its row's and its overview tile's: the extension's
 *          own image, `sandboxDatabaseRunning` or `sandboxDatabaseOutline`
 *          (light and dark variants under `images/`), or the `loading~spin`
 *          codicon while something is done to it.
 */
export const sandboxIcon = (
    node: ISandboxNode,
): { codicon: string } | { image: string } => {
    if (node.action !== undefined) {
        return { codicon: "loading~spin" };
    }

    return {
        image: node.status === "running"
            ? "sandboxDatabaseRunning" : "sandboxDatabaseOutline",
    };
};

/**
 * The commands that apply to a sandbox now, in its menu's order - what
 * package.json's `view/item/context` entries offer its row, by the
 * `contextValue` below (a test holds the two together). Nothing while
 * something is being done to it.
 *
 * @param node A sandbox.
 *
 * @returns The command ids.
 */
export const sandboxCommandIds = (node: ISandboxNode): string[] => {
    if (node.action !== undefined) {
        return [];
    }

    return [
        node.status === "running"
            ? "mariadb.stopSandbox" : "mariadb.startSandbox",
        "mariadb.deleteSandbox",
    ];
};

/**
 * The item drawn for one sandbox.
 *
 * Its `contextValue` is `mariadbSandbox.<running|stopped|busy>`, which is
 * what the inline buttons switch on: Start on a stopped one, Stop on a
 * running one, Delete on both, and nothing while an action is under way -
 * a second click would only be refused by the shell.
 */
export class SandboxTreeItem extends vscode.TreeItem {
    /**
     * @param node The sandbox.
     * @param resolveIcon Finds the extension's images, its icon among them.
     * @param collapsibleState Whether it has rows under it: the
     *                         Deployments view hangs its REST Daemons there.
     */
    public constructor(
        public readonly node: ISandboxNode,
        resolveIcon: IconResolver,
        collapsibleState = vscode.TreeItemCollapsibleState.None,
    ) {
        super(`localhost:${node.port}`, collapsibleState);

        const version = node.version ?? "unknown version";
        const state = sandboxState(node);
        this.description = sandboxDescription(node);
        this.tooltip = `Sandbox on port ${node.port}\n`
            + `Server version: ${version}\n`
            + `Status: ${state}`;
        this.contextValue = node.action === undefined
            ? `mariadbSandbox.${node.status}`
            : "mariadbSandbox.busy";

        const icon = sandboxIcon(node);
        this.iconPath = "codicon" in icon
            ? new vscode.ThemeIcon(icon.codicon)
            : resolveIcon(`${icon.image}.svg`);

        // A port names one sandbox, so it tells rows apart across refreshes.
        this.id = `sandbox:${node.port}`;
    }
}

/**
 * Feeds the Sandboxes view: the instances in the default sandbox path, as
 * `sandbox.list_instances` reports them, and the start, stop and delete
 * run from their rows.
 *
 * Everything goes through the store, which keeps the list: the view redraws
 * on every action, and a redraw must not cost a listing. `refresh` redraws
 * from what is kept; `reload` is the Refresh button, and reads it again.
 */
export class SandboxesTreeProvider
    implements vscode.TreeDataProvider<ISandboxNode>, vscode.Disposable {

    readonly #onDidChangeTreeData =
        new vscode.EventEmitter<ISandboxNode | undefined>();
    /** What the view says while it has no rows. */
    readonly #viewState: ViewStateTracker;
    /** The actions under way, by port. */
    readonly #actions = new Map<number, SandboxAction>();
    /**
     * The sandboxes being deployed, by port, with the version asked for:
     * a stand-in row for each until the server lists it, so the deploy -
     * minutes, where a server is downloaded - shows it is under way.
     */
    readonly #deploying = new Map<number, string | undefined>();

    public readonly onDidChangeTreeData = this.#onDidChangeTreeData.event;

    /**
     * @param store The sandboxes, kept, and the calls that change them.
     * @param resolveIcon Finds the extension's images, the rows' icons.
     * @param log Where to write a failure.
     * @param status How the server's startup is going, which is what the
     *               view says while it has nothing to list yet.
     */
    public constructor(
        private readonly store: ISandboxStore,
        private readonly resolveIcon: IconResolver,
        private readonly log: (message: string) => void,
        status?: IServerStatus,
    ) {
        this.#viewState =
            new ViewStateTracker(SANDBOXES_VIEW_STATE_CONTEXT_KEY, status);
    }

    /**
     * Redraws the view from the sandboxes kept.
     *
     * @returns Nothing.
     */
    public refresh(): void {
        this.#onDidChangeTreeData.fire(undefined);
    }

    /**
     * Reads the sandboxes again and redraws the view: the Refresh button.
     *
     * @returns Nothing.
     */
    public reload(): void {
        this.store.invalidate();
        this.refresh();
    }

    /**
     * @param node The node to show.
     *
     * @returns The item VS Code should draw for it.
     */
    public getTreeItem(node: ISandboxNode): vscode.TreeItem {
        return new SandboxTreeItem(node, this.resolveIcon);
    }

    /**
     * @param node Undefined for the root; a sandbox has no children.
     *
     * @returns The sandboxes, by port.
     */
    public async getChildren(node?: ISandboxNode): Promise<ISandboxNode[]> {
        if (node !== undefined) {
            return [];
        }

        try {
            const nodes = await this.nodes();
            this.#viewState.listed();

            return nodes;
        } catch (error) {
            // Logged, not notified: the view's welcome content says the
            // listing failed and offers the log, and the Connections view
            // has already put up a notification when the server itself
            // could not be started.
            this.log("Failed to list the sandboxes: "
                + errorText(error));
            this.#viewState.failed();

            return [];
        }
    }

    /**
     * The sandboxes as their rows show them, for this view and the
     * Deployments view alike: each with what is being done to it, and the
     * ones being deployed among them.
     *
     * @returns The sandboxes, by port. Rejects where they cannot be listed.
     */
    public async nodes(): Promise<ISandboxNode[]> {
        const instances = await this.store.listInstances();

        return this.#withDeploying(instances).map((instance): ISandboxNode => {
            const action = this.#actions.get(instance.port);

            return {
                kind: "sandbox",
                ...instance,
                ...(action === undefined ? {} : { action }),
            };
        });
    }

    /**
     * @param instances The sandboxes listed.
     *
     * @returns Them, and a stand-in for each sandbox being deployed that
     *          the server does not list yet, by port.
     */
    #withDeploying(instances: ISandboxInstance[]): ISandboxInstance[] {
        const listed = new Set(instances.map((instance) => {
            return instance.port;
        }));
        const pending = [...this.#deploying]
            .filter(([port]) => { return !listed.has(port); })
            .map(([port, version]): ISandboxInstance => {
                return { port, version: version ?? null, status: "stopped" };
            });

        return [...instances, ...pending].sort((a, b) => {
            return a.port - b.port;
        });
    }

    /**
     * Shows a sandbox's row for as long as it is being deployed. The work
     * is the deploy; the store asks the server about the new sandbox
     * before it settles, so the row it leaves behind is the real one.
     *
     * @param options What is being deployed.
     * @param work The deploy.
     *
     * @returns What the work returned.
     */
    public async deploying<T>(
        options: ISandboxDeployOptions,
        work: () => Promise<T>,
    ): Promise<T> {
        return await this.#run(options.port, "deploying", async () => {
            this.#deploying.set(options.port, options.serverVersion);
            try {
                return await work();
            } finally {
                // Before #run redraws: the stand-in goes with the action.
                this.#deploying.delete(options.port);
            }
        });
    }

    /**
     * @returns What the view should say while it has no rows.
     */
    public get state(): SandboxesViewState {
        return this.#viewState.state;
    }

    /**
     * Starts a stopped sandbox.
     *
     * @param node Its row.
     *
     * @returns The server's confirmation. Rejects with the shell's reason.
     */
    public async start(node: ISandboxNode): Promise<ISandboxChange> {
        return await this.#change(node.port, "starting", async () => {
            return await this.store.start(node.port);
        });
    }

    /**
     * Stops a running sandbox.
     *
     * @param node Its row.
     *
     * @returns The server's confirmation. Rejects with the shell's reason.
     */
    public async stop(node: ISandboxNode): Promise<ISandboxChange> {
        return await this.#change(node.port, "stopping", async () => {
            return await this.store.stop(node.port);
        });
    }

    /**
     * Deletes a sandbox, stopping it first if it is running: the shell
     * refuses to delete one that is, and a user who asked for it gone has
     * no use for being told to stop it by hand.
     *
     * @param node Its row.
     *
     * @returns The server's confirmation. Rejects with the shell's reason.
     */
    public async delete(node: ISandboxNode): Promise<ISandboxChange> {
        return await this.#change(node.port, "deleting", async () => {
            if (node.status === "running") {
                await this.store.stop(node.port);
            }

            return await this.store.delete(node.port);
        });
    }

    /**
     * Runs an action on one sandbox, showing it on the row while it runs.
     * The view is redrawn afterwards either way: the store has updated its
     * list to match a success, and dropped it after a failure - a failed
     * stop may still have stopped the server - so the redraw asks again.
     *
     * @param port The sandbox's port.
     * @param action What is being done.
     * @param work The calls to make.
     *
     * @returns What the work returned.
     */
    async #run<T>(
        port: number,
        action: SandboxAction,
        work: () => Promise<T>,
    ): Promise<T> {
        if (this.#actions.has(port)) {
            throw new Error(`The sandbox on port ${port} is already `
                + `${ACTION_CAPTIONS[this.#actions.get(port)!]}`);
        }

        this.#actions.set(port, action);
        this.refresh();
        try {
            return await work();
        } finally {
            this.#actions.delete(port);
            this.refresh();
        }
    }

    /**
     * Starts, stops or deletes a sandbox from its row, logging what the
     * server said of it.
     *
     * @param port The sandbox's port.
     * @param action What is being done.
     * @param work The calls to make.
     *
     * @returns What the work returned.
     */
    async #change(
        port: number,
        action: SandboxAction,
        work: () => Promise<ISandboxChange>,
    ): Promise<ISandboxChange> {
        const changed = await this.#run(port, action, work);
        this.log(changed.message);

        return changed;
    }

    /**
     * Stops listening to the server's startup.
     *
     * @returns Nothing.
     */
    public dispose(): void {
        this.#viewState.dispose();
        this.#onDidChangeTreeData.dispose();
    }
}
