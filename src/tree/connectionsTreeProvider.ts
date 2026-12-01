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

import type { DiagramService } from "../modeler/diagramService.js";
import * as vscode from "vscode";

import {
    UI_BACKEND_SESSION,
    type ConnectionManager,
} from "../connections/connectionManager.js";
import {
    ROOT_FOLDER,
    normalizeFolder,
    parentFolder,
} from "../connections/connectionFolders.js";
import {
    fileConnections,
    type IFiling,
    type IStoredConnection,
} from "../connections/connectionStore.js";
import {
    connectionLabel,
    withDefaultScheme,
} from "../connections/connectionUri.js";
import { reportError } from "../errorMessages.js";
import type { IServerStatus } from "../mcp/serverStarter.js";
import {
    ConnectionsModel,
    folderOf,
    type ConnectionsNode,
    type IConnectionNode,
    type IFolderNode,
    type IConnectionStatusNode,
    type ILoadMoreNode,
    type IOpenAttempt,
    type IListPageSizes,
    type ISchemaDisplay,
    type PagedNode,
} from "./connectionsModel.js";
import {
    COLLAPSED_FOLDERS_KEY,
    FolderColors,
    FolderSet,
    foldersToMove,
    isWithin,
    rebase,
} from "./customFolders.js";
import {
    FolderTreeItem,
    createTreeItem,
    type IconResolver,
} from "./treeItems.js";
import { isMrsNode, type MrsModel } from "./mrsModel.js";
import {
    OBJECT_GROUP_LABELS,
    draggedObjects,
    objectRefOf,
    objectUriList,
} from "./schemaTree.js";
import { ViewStateTracker, type ViewState } from "./viewState.js";
import { errorText } from "../text.js";

/** What the tree needs of the folders the user made. */
export interface ICustomFolders {
    list(): string[];
    move(from: string, to: string): Promise<void>;
    remove(path: string): Promise<void>;
}

/** The id the Connections view is contributed under. */
export const CONNECTIONS_VIEW_ID = "mariadb.connections";

/**
 * What a drag out of the Connections view carries: the connection and
 * folder rows dragged.
 *
 * Deliberately NOT the tree's own `application/vnd.code.tree.<view id>`:
 * VS Code fills that one in by itself, with the handles of whatever is
 * dragged, so reading it back as rows breaks on anything this did not put
 * there.
 */
export const CONNECTIONS_DRAG_MIME = "application/vnd.mariadb.connections";

/**
 * The context key saying what the Connections view is waiting for, which
 * is what picks its welcome content.
 *
 * The list comes from the MCP server, which has to be found - or
 * downloaded - and started first, so an empty tree means "not asked yet"
 * for as long as that takes, and telling the user in that window that
 * nothing is configured would be telling them something untrue. It lives
 * here rather than with the settings keys because nothing configures it:
 * the tree is what knows.
 */
export const CONNECTIONS_VIEW_STATE_CONTEXT_KEY = "mariadb.connectionsView";

/** What the Connections view is showing when it has no rows. */
export type ConnectionsViewState = ViewState;

/**
 * Feeds the Connections view in the primary sidebar.
 *
 * The shape of the tree lives in ConnectionsModel; this only turns its
 * nodes into VS Code items and refreshes when the connection state changes.
 */
export class ConnectionsTreeProvider
    implements vscode.TreeDataProvider<ConnectionsNode>,
    vscode.TreeDragAndDropController<ConnectionsNode>,
    vscode.Disposable {

    // Not text/uri-list: VS Code then marks the drag as one of resources,
    // and the editor area lays its drop overlay over a diagram's webview,
    // which takes the drop even with Shift held. A diagram asks for the
    // objects dragged instead (draggedObjects).
    public readonly dragMimeTypes = [CONNECTIONS_DRAG_MIME];
    public readonly dropMimeTypes = [CONNECTIONS_DRAG_MIME];

    readonly #model: ConnectionsModel;
    readonly #onDidChangeTreeData =
        new vscode.EventEmitter<ConnectionsNode | undefined>();
    readonly #unsubscribe: () => void;
    /** What the view says while it has no rows. */
    readonly #viewState: ViewStateTracker;
    /**
     * The tree's attempts at opening a connection, by URI, while they are
     * under way and after they failed. Cleared once one succeeds.
     */
    readonly #attempts = new Map<string, IOpenAttempt>();
    /**
     * The connection rows last listed, by URI with its scheme filled in:
     * VS Code redraws a row only when handed the very node it was given.
     * One URI can be in both lists, so a row each.
     */
    #connectionRows = new Map<string, IConnectionNode[]>();
    /** The connections the tree has its own session open on. */
    readonly #browsing = new Set<string>();
    /**
     * How often the tree's session on each connection went away, which
     * is part of its row's id. VS Code takes a row's collapsible state
     * only from a row it has not seen and keeps it open otherwise, with
     * nothing under it once the session is gone; there is no call that
     * collapses one row. A row with a new id is a new row, drawn closed.
     */
    readonly #sessionsLost = new Map<string, number>();
    /**
     * Part of every connection row's id too: no session outlives the
     * window, so a row VS Code kept open from the last one is not to be
     * drawn open in this one.
     */
    readonly #window = Date.now().toString(36);

    public readonly onDidChangeTreeData = this.#onDidChangeTreeData.event;

    /**
     * @param connections The open connections and the default one.
     * @param resolveIcon The icon lookup the items share.
     * @param log Where to write a failure the tree cannot show.
     * @param connectOnOpen Whether expanding a closed connection opens it.
     * @param status How the server's startup is going, which is what the
     *               view says while it has nothing to list yet.
     * @param customFolders The folders the user made that may be empty.
     * @param collapsedFolders The folders the user collapsed, persisted so a
     *        restart comes back as it was left. Folders are drawn open, so
     *        the ones NOT here are open - which picks each one's state and
     *        icon on the very first draw.
     * @param mrs The REST Service rows under each connection; left out,
     *        none are shown.
     * @param diagrams Lists a schema's diagrams on their own session,
     *        putting the query in the Actions; left out, no schema shows a
     *        Diagrams folder.
     * @param folderColors The colors the user gave folders, moved along
     *        with them.
     * @param schemaDisplay Each connection's current schema, and whether
     *        its system schemas are hidden; left out, neither is shown.
     * @param pageSizes How many schemas and objects are listed at a time;
     *        left out, 200 of each.
     */
    public constructor(
        private readonly connections: ConnectionManager,
        private readonly resolveIcon: IconResolver,
        private readonly log: (message: string) => void,
        private readonly connectOnOpen: () => boolean,
        status?: IServerStatus,
        private readonly customFolders: ICustomFolders = new FolderSet(),
        private readonly collapsedFolders =
        new FolderSet(undefined, COLLAPSED_FOLDERS_KEY),
        mrs?: MrsModel,
        diagrams?: DiagramService,
        private readonly folderColors = new FolderColors(),
        schemaDisplay?: ISchemaDisplay,
        pageSizes?: IListPageSizes,
    ) {
        this.#model = new ConnectionsModel(connections, connectOnOpen,
            (uri) => { return this.#attempts.get(uri); },
            () => { return customFolders.list(); }, mrs, diagrams,
            schemaDisplay, pageSizes);
        this.#unsubscribe = connections.onDidChange(() => {
            this.#followSessions();
            this.refresh();
        });
        this.#viewState =
            new ViewStateTracker(CONNECTIONS_VIEW_STATE_CONTEXT_KEY, status);
    }

    /**
     * Notes each connection the tree's own session on went away - closed,
     * disconnected, its sandbox stopped, dropped as lost - so its row is
     * drawn closed.
     *
     * @returns Nothing.
     */
    #followSessions(): void {
        for (const uri of this.#browsing) {
            if (!this.connections.isConnected(uri, UI_BACKEND_SESSION)) {
                this.#browsing.delete(uri);
                // Opened again, its listings start at one page.
                this.#model.forgetPages(uri);
                this.#sessionsLost.set(uri,
                    (this.#sessionsLost.get(uri) ?? 0) + 1);
            }
        }
        for (const uri of this.connections.openConnections) {
            if (this.connections.isConnected(uri, UI_BACKEND_SESSION)) {
                this.#browsing.add(uri);
            }
        }
    }

    /**
     * Redraws the tree, or one subtree of it.
     *
     * @param node The node to redraw, or undefined for the whole tree.
     *
     * @returns Nothing.
     */
    public refresh(node?: ConnectionsNode): void {
        this.#onDidChangeTreeData.fire(node);
    }

    /**
     * Reads what is under a connection again - its schemas, and what is
     * under each one that is open, which VS Code keeps open - after a
     * statement run on it changed them. A connection not listed, or not
     * open in the view, has nothing to redraw.
     *
     * @param uri The connection.
     *
     * @returns Nothing.
     */
    public refreshConnection(uri: string): void {
        for (const node of this.#rowsOf(uri)) {
            if (this.connections.isConnected(node.uri, UI_BACKEND_SESSION)) {
                this.refresh(node);
            }
        }
    }

    /**
     * @param uri A connection.
     *
     * @returns Its rows as last listed, one per list it is in.
     */
    #rowsOf(uri: string): IConnectionNode[] {
        return this.#connectionRows.get(withDefaultScheme(uri)) ?? [];
    }

    /**
     * @param node The node to show.
     *
     * @returns The item VS Code should draw for it.
     */
    public getTreeItem(node: ConnectionsNode): vscode.TreeItem {
        if (node.kind === "folder") {
            return new FolderTreeItem(node,
                !this.collapsedFolders.has(node.path),
                this.folderColors.get(node.path));
        }

        const item = createTreeItem(node, this.resolveIcon,
            node.kind === "connection" || node.kind === "objectGroup"
                ? this.#model.filterOf(node) : undefined);
        if (node.kind === "connection") {
            // Unique as long as the row stands for the same session: a
            // URI can be in both lists, and a folder's id starts `folder:`.
            item.id = `connection:${node.connectionKind}:${node.uri}`
                + `#${this.#window}.${this.#sessionsLost.get(node.uri) ?? 0}`;
        }

        return item;
    }

    /**
     * Notes a folder the user collapsed, and redraws it closed.
     *
     * @param node The node that was collapsed.
     *
     * @returns Nothing.
     */
    public async collapsed(node: ConnectionsNode): Promise<void> {
        if (node.kind === "folder") {
            await this.collapsedFolders.add(node.path);
            this.refresh(node);
        }
    }

    /**
     * @param node The node to expand, or undefined for the root.
     *
     * @returns Its children.
     */
    public async getChildren(
        node?: ConnectionsNode,
    ): Promise<ConnectionsNode[]> {
        try {
            if (node !== undefined) {
                return this.#noteConnections(
                    await this.#model.getChildren(node));
            }

            // The whole tree is listed again, folder by folder.
            this.#connectionRows = new Map();
            const roots = this.#noteConnections(await this.#model.getRoots());
            this.#viewState.listed();

            return roots;
        } catch (error) {
            if (node !== undefined && isMrsNode(node)) {
                // One REST Service row that cannot be read does not make
                // the view as a whole a failure.
                this.#report("read the REST Service", error);

                return [];
            }
            if (node?.kind === "connection") {
                // The session the schemas were asked on is gone - the
                // server went away, or the shell was restarted - or of no
                // use. Closed, the row is drawn closed, and expanding it
                // opens a new one.
                this.#report(`list the schemas of '${node.uri}'`, error);
                void this.#dropSession(node.uri);

                return [];
            }
            this.#report("list the connections", error);
            this.#viewState.failed();

            return [];
        }
    }

    /**
     * Closes the tree's own session on a connection, leaving the others.
     *
     * @param uri The connection.
     *
     * @returns Nothing; a close the server refuses is logged. The session
     *          is dropped from what is open either way.
     */
    async #dropSession(uri: string): Promise<void> {
        try {
            await this.connections.disconnect(uri, UI_BACKEND_SESSION);
        } catch (error) {
            this.log(`Failed to close the session on '${uri}': ${
                errorText(error)}`);
        }
    }

    /**
     * @param nodes Rows just listed.
     *
     * @returns The rows, the connections among them noted for
     *          `refreshConnection`.
     */
    #noteConnections(nodes: ConnectionsNode[]): ConnectionsNode[] {
        for (const node of nodes) {
            if (node.kind === "connection") {
                const uri = withDefaultScheme(node.uri);
                // A row listed again replaces the one before it.
                const rows = (this.#connectionRows.get(uri) ?? [])
                    .filter((row) => {
                        return row.connectionKind !== node.connectionKind;
                    });
                this.#connectionRows.set(uri, [...rows, node]);
            }
        }

        return nodes;
    }

    /**
     * @returns What the view should say while it has no rows.
     */
    public get state(): ConnectionsViewState {
        return this.#viewState.state;
    }

    /**
     * Opens the connection the tree browses with, for a node the user
     * just expanded.
     *
     * This hangs off the user's expand rather than off `getChildren`, which
     * the tree also calls on every refresh: a closed connection that opened
     * itself whenever it was asked for its children could never be
     * disconnected. The children come from the refresh that opening fires,
     * so there is nothing to return here.
     *
     * A connection something else already has open is expanded even in
     * the explicit mode. What that mode is about is not connecting to a
     * server behind the user's back, and the server has been connected
     * to; all this adds is the connection the tree browses on, without
     * which the row would expand to nothing and stay that way.
     *
     * @param node The node that was expanded.
     *
     * @returns Nothing.
     */
    public async expanded(node: ConnectionsNode): Promise<void> {
        if (node.kind === "folder") {
            // Redrawn open; only a folder that was closed needs it. Its own
            // entry only: the folders inside it keep theirs.
            if (await this.collapsedFolders.delete(node.path)) {
                this.refresh(node);
            }

            return;
        }

        if (node.kind !== "connection") {
            return;
        }

        if (!this.connectOnOpen() && !this.connections.isConnected(node.uri)) {
            return;
        }

        await this.#open(node);
    }

    /**
     * Lists the next page under a Load More row's parent: the parent is
     * redrawn, listing one page more than it showed.
     *
     * @param node The Load More row.
     *
     * @returns Nothing.
     */
    public loadMore(node: ILoadMoreNode): void {
        this.#model.loadMore(node);
        this.refresh(node.parent);
    }

    /**
     * Asks for the filter of a connection's schemas, or of an object
     * folder's objects, and lists them again from the first page: only the
     * names starting with what was typed, whatever the case. Emptied, the
     * filter is cleared; cancelled, nothing changes.
     *
     * @param node The row.
     *
     * @returns Nothing.
     */
    public async filter(node: PagedNode): Promise<void> {
        const current = this.#model.filterOf(node);
        const what = node.kind === "connection"
            ? "schemas" : OBJECT_GROUP_LABELS[node.objectType].toLowerCase();
        const typed = await vscode.window.showInputBox({
            title: node.kind === "connection"
                ? `Filter the Schemas of ${connectionLabel(node.uri)}`
                : `Filter the ${OBJECT_GROUP_LABELS[node.objectType]} of `
                    + node.schema,
            prompt: `Only the ${what} whose names start with this are `
                + "listed, ignoring case and accents. Leave it empty to list "
                + "them all.",
            placeHolder: "Start of the name",
            ...(current === undefined ? {} : { value: current }),
        });
        if (typed !== undefined) {
            this.setFilter(node, typed.trim());
        }
    }

    /**
     * Sets or clears the filter of a row, and redraws it: the row says
     * what it is filtered by, and lists its children from the first page.
     * A connection's filter holds for its rows in both lists.
     *
     * @param node The row, as the tree holds it.
     * @param filter Only the names starting with this; empty or undefined
     *               clears it.
     *
     * @returns Nothing.
     */
    public setFilter(node: PagedNode, filter: string | undefined): void {
        this.#model.setFilter(node, filter);
        // VS Code redraws only the very nodes it holds. An object folder's
        // filter is shared by the same folder in the other list, which the
        // tree does not keep: redrawing the connection's rows reaches it.
        const rows = new Set<ConnectionsNode>([node,
            ...this.#rowsOf(node.uri)]);
        for (const row of rows) {
            this.refresh(row);
        }
    }

    /**
     * Tries again to open the connection a failed status row stands under.
     *
     * @param node The failed status row.
     *
     * @returns Nothing.
     */
    public async retry(node: IConnectionStatusNode): Promise<void> {
        await this.#open(node.parent);
    }

    /**
     * Opens the tree's own connection on a connection row, showing how it
     * goes under the row: a spinner while it is under way, the reason if it
     * fails. The failure is shown there rather than in a notification - the
     * user is looking at the row, and it has a Retry button beside it.
     *
     * @param node The connection row, as the tree holds it.
     *
     * @returns Nothing.
     */
    async #open(node: IConnectionNode): Promise<void> {
        if (this.connections.isConnected(node.uri, UI_BACKEND_SESSION)
            || this.#attempts.get(node.uri)?.state === "connecting") {
            return;
        }

        this.#attempts.set(node.uri, { state: "connecting" });
        this.refresh(node);
        try {
            await this.connections.connect(node.uri, UI_BACKEND_SESSION);
            // Opening fired the refresh that lists the schemas already.
            this.#attempts.delete(node.uri);
        } catch (error) {
            const message = errorText(error);
            this.log(`Failed to open '${node.uri}': ${message}`);
            this.#attempts.set(node.uri, { state: "failed", message });
            this.refresh(node);
        }
    }

    /**
     * Starts a drag of the connections and folders selected. What is under
     * an open connection stays: it is the connection's database, not the
     * view's to rearrange.
     *
     * @param source The rows being dragged, all of the selection.
     * @param dataTransfer What the drag carries.
     *
     * @returns Nothing.
     */
    public handleDrag(
        source: readonly ConnectionsNode[],
        dataTransfer: vscode.DataTransfer,
    ): void {
        const dragged = source.filter((node) => {
            return node.kind === "connection" || node.kind === "folder";
        });
        if (dragged.length > 0) {
            dataTransfer.set(CONNECTIONS_DRAG_MIME,
                new vscode.DataTransferItem(dragged));
        }
        // Tables, views and routines go onto a diagram of their schema.
        const uris = objectUriList(source.flatMap((node) => {
            return node.kind === "object"
                ? [{ place: { connection: node.uri, schema: node.schema },
                    ref: objectRefOf(node) }]
                : [];
        }));
        // A webview gets nothing a tree sets: a diagram asks for them on
        // the drop.
        draggedObjects.remember(uris);
    }

    /**
     * Files what was dragged where it was dropped: in the folder dropped on,
     * in the folder of the connection dropped on, or at the top level when
     * dropped on empty space.
     *
     * A folder moves whole and keeps its name: every connection in or below
     * it is re-filed under its new path, and so are the empty folders made
     * inside it. A folder dropped into itself or into a folder of its own is
     * left where it is, and so is a connection dragged along with the folder
     * it is in - it moves with that folder.
     *
     * @param target The row dropped on, or undefined for empty space.
     * @param dataTransfer What the drag carries.
     *
     * @returns Nothing.
     */
    public async handleDrop(
        target: ConnectionsNode | undefined,
        dataTransfer: vscode.DataTransfer,
    ): Promise<void> {
        // A drag that ended here is not one for a diagram.
        draggedObjects.take();
        // Checked rather than trusted: anything this did not put there
        // carries no rows, and nothing then moves.
        const carried: unknown = dataTransfer.get(CONNECTIONS_DRAG_MIME)?.value;
        const rows = Array.isArray(carried)
            ? (carried as Array<ConnectionsNode | undefined>)
            : [];
        const into = dropFolder(target);
        if (into === undefined) {
            return;
        }

        const folders = foldersToMove(rows.filter(
            (node): node is IFolderNode => { return node?.kind === "folder"; }),
        into);
        // A connection dragged along with the folder it is in moves with it.
        const connections = rows.filter((node): node is IConnectionNode => {
            return node?.kind === "connection" && !folders.some(({ from }) => {
                return isWithin(node.path ?? ROOT_FOLDER, from);
            });
        });
        if (folders.length === 0 && connections.length === 0) {
            return;
        }

        await this.#refile(
            folders,
            connections.map((node) => {
                return { connection: storedOf(node), path: into };
            }),
            `move to '${into}'`,
        );
    }

    /**
     * Files connections in a folder - what New Folder with Selection does
     * once the folder is named.
     *
     * @param nodes The connection rows to move.
     * @param path The folder to file them in.
     *
     * @returns Nothing.
     */
    public async fileInFolder(
        nodes: IConnectionNode[],
        path: string,
    ): Promise<void> {
        const folder = normalizeFolder(path);

        await this.#refile([], nodes.map((node) => {
            return { connection: storedOf(node), path: folder };
        }), `move to '${folder}'`);
    }

    /**
     * Removes a folder the user made and left empty, and what is kept of
     * it - collapsed or not, its color - so a folder made again under the
     * name starts afresh.
     *
     * @param folder The folder.
     *
     * @returns Nothing.
     */
    public async removeFolder(folder: IFolderNode): Promise<void> {
        await this.customFolders.remove(folder.path);
        await this.collapsedFolders.remove(folder.path);
        await this.folderColors.remove(folder.path);
        this.log(`Removed the folder '${folder.path}'.`);
        this.refresh();
    }

    /**
     * Renames a folder, re-filing every connection in and below it and the
     * empty folders made inside it. A folder of the new name already there
     * is merged with, as a drop onto it would be.
     *
     * @param folder The folder to rename.
     * @param name Its new name: one folder name, no `/`.
     *
     * @returns Nothing.
     */
    public async renameFolder(folder: IFolderNode, name: string): Promise<void> {
        const renamed = normalizeFolder(`${parentFolder(folder.path)}/${name}`);
        if (renamed === folder.path || renamed === ROOT_FOLDER) {
            return;
        }

        await this.#refile(
            [{ from: folder.path, to: renamed }], [],
            `rename '${folder.path}'`);
    }

    /**
     * Moves folders and connections, and redraws the tree.
     *
     * @param folders Each folder to move, from its path to its new one.
     *                Everything in or below it goes along.
     * @param filings Connections to file somewhere of their own.
     * @param what What is being done, for the log if it fails.
     *
     * @returns Nothing.
     */
    async #refile(
        folders: Array<{ from: string; to: string }>,
        filings: IFiling[],
        what: string,
    ): Promise<void> {
        try {
            const api = await this.connections.api();
            const all = await this.#filingsOf(folders, filings);

            for (const connection of await fileConnections(api, all)) {
                this.log(`Moved '${connection.uri}' to '${connection.path}'.`);
            }

            for (const { from, to } of folders) {
                await this.customFolders.move(from, to);
                // A collapsed folder stays collapsed where it went, and a
                // colored one keeps its color.
                await this.collapsedFolders.move(from, to);
                await this.folderColors.move(from, to);
                this.log(`Moved the folder '${from}' to '${to}'.`);
            }
        } catch (error) {
            this.#report(what, error);
        } finally {
            // Whatever made it, including a part-way failure.
            this.refresh();
        }
    }

    /**
     * Every connection a move re-files: those named, and everything in or
     * below the moved folders - not only what is in sight, a closed
     * folder's connections go too.
     *
     * @param folders Each folder to move, from its path to its new one.
     * @param filings Connections to file somewhere of their own.
     *
     * @returns Each connection with the folder it goes to.
     */
    async #filingsOf(
        folders: Array<{ from: string; to: string }>,
        filings: IFiling[],
    ): Promise<IFiling[]> {
        const all = [...filings];
        if (folders.length === 0) {
            return all;
        }

        const stored = await this.connections.listStoredConnections();
        for (const { from, to } of folders) {
            for (const connection of stored) {
                const path = connection.path ?? ROOT_FOLDER;
                if (isWithin(path, from)) {
                    all.push({ connection, path: rebase(path, from, to) });
                }
            }
        }

        return all;
    }

    /**
     * Surfaces a failure the tree itself cannot show.
     *
     * A tree that throws shows nothing and says nothing, so the reason
     * goes to the log and to a notification.
     *
     * @param what The attempt that failed, as a verb phrase.
     * @param error What went wrong.
     *
     * @returns Nothing.
     */
    #report(what: string, error: unknown): void {
        reportError(this.log, error, what);
    }

    /**
     * Stops listening to the connection manager.
     *
     * @returns Nothing.
     */
    public dispose(): void {
        this.#unsubscribe();
        this.#viewState.dispose();
        this.#onDidChangeTreeData.dispose();
    }
}

/**
 * The folder a drop on a row files into.
 *
 * @param target The row dropped on, or undefined for empty space.
 *
 * @returns The folder, or undefined where a drop means nothing - on a
 *          schema or an object, say, which belong to a connection's database.
 */
const dropFolder = (target: ConnectionsNode | undefined): string | undefined => {
    return target === undefined ? ROOT_FOLDER : folderOf(target);
};

/**
 * A connection row as the store knows the connection.
 *
 * @param node The row.
 *
 * @returns The connection.
 */
const storedOf = (node: IConnectionNode): IStoredConnection => {
    return { uri: node.uri, kind: node.connectionKind, path: node.path };
};
