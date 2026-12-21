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

import {
    UI_BACKEND_SESSION,
    type ConnectionManager,
} from "../connections/connectionManager.js";
import {
    ROOT_FOLDER,
    allFolders,
    folderNames,
    subfoldersOf,
} from "../connections/connectionFolders.js";
import type { IStoredConnection } from "../connections/connectionStore.js";
import { hasDiagrams, hasDiagramsSql } from "../modeler/diagramQueries.js";
import {
    isSystemSchemaType,
    objectGroupsOf,
    objectsOf,
} from "./schemaTree.js";
import type { DiagramService } from "../modeler/diagramService.js";
import {
    isDefaultConnection,
    withDefaultScheme,
} from "../connections/connectionUri.js";
import {
    OBJECT_TYPES,
    type ConnectionColor,
    type ConnectionKind,
    type IListObjectsOptions,
    type ObjectType,
} from "../mcp/types.js";
import {
    isMrsNode,
    type IMrsMessageNode,
    type IMrsRootNode,
    type MrsModel,
    type MrsNode,
} from "./mrsModel.js";

/**
 * A folder of connections. Folders exist as the paths connections are filed
 * under, plus the ones the user made with New Folder and has not filled yet,
 * which the extension keeps for itself (see `FolderSet`).
 */
export interface IFolderNode {
    kind: "folder";
    /** The whole path, `/Sandboxes/note_app`. */
    path: string;
    /** The last name in it, which is what the row shows: `note_app`. */
    name: string;
    /**
     * Whether no connection is filed in it or below it - one the user made
     * with New Folder and has not moved anything into yet. Only such a
     * folder can be removed: a folder with connections in it is not a thing
     * of its own but where they are filed.
     */
    empty: boolean;
}

/** A connection, shown at the root of the tree or in its folder. */
export interface IConnectionNode {
    kind: "connection";
    uri: string;
    /** The folder it is filed in; `/` for the top level. */
    path?: string;
    /** What the row shows instead of the URI; undefined for none. */
    caption?: string;
    /** The color the row is drawn in; undefined for none. */
    color?: ConnectionColor;
    connected: boolean;
    isDefault: boolean;
    /**
     * Which list it is configured in. Half of what identifies it, so editing
     * and deleting both need it - and it is what the "MCP" marker shows.
     */
    connectionKind: ConnectionKind;
    /** Whether the server's own schemas are left out of its children. */
    hidesSystemSchemas?: boolean;
    /**
     * Whether the row has a twistie. An open connection always has one;
     * a closed one only where opening it is what expanding the row does,
     * since a twistie that can never show anything is a dead end.
     */
    expandable: boolean;
}

/**
 * How the tree's attempt to open a connection is going, while it is not
 * open: `connecting` until the server answers, `failed` with the reason
 * once it has refused.
 */
export interface IOpenAttempt {
    state: "connecting" | "failed";
    /** Why it failed; set only when it did. */
    message?: string;
}

/**
 * The one row a connection shows while its opening is under way or has
 * failed, standing in for the schemas it does not have yet.
 */
export interface IConnectionStatusNode extends IOpenAttempt {
    kind: "connectionStatus";
    uri: string;
    /**
     * The row it sits under, as the tree holds it. A retry redraws that
     * row, and VS Code knows a node by identity, not by value.
     */
    parent: IConnectionNode;
}

/** A schema of an open connection. */
export interface ISchemaNode {
    kind: "schema";
    uri: string;
    schema: string;
    /**
     * What `db.list_schemas` calls it. Unknown for the current schema
     * where it is shown ahead of the pages listed so far.
     */
    schemaType?: string;
    comment: string;
    /** Whether it is the connection's current schema. */
    current?: boolean;
}

/** How a connection's schemas are shown, by connection. */
export interface ISchemaDisplay {
    /** The connection's current schema; undefined for none. */
    currentSchema(uri: string): string | undefined;
    /** Whether the server's own schemas are left out under it. */
    hidesSystemSchemas(uri: string): boolean;
}


/** The folder holding all objects of one type in a schema. */
export interface IObjectGroupNode {
    kind: "objectGroup";
    uri: string;
    schema: string;
    objectType: ObjectType;
    /** Set in a system schema, where nothing is added. */
    system?: true;
}

/** One database object. */
export interface IObjectNode {
    kind: "object";
    uri: string;
    schema: string;
    objectType: ObjectType;
    name: string;
    comment?: string;
}

/**
 * The folder of a schema's diagrams: there where the schema has an
 * `msm_metadata` view (`msm_schema_diagrams` before msm renamed it).
 */
export interface IDiagramsNode {
    kind: "diagrams";
    uri: string;
    schema: string;
}

/** One diagram of a schema, as its `msm_metadata` view names it. */
export interface IDiagramNode {
    kind: "diagram";
    uri: string;
    schema: string;
    name: string;
}

/**
 * How many rows a connection's schemas, or an object folder's objects, are
 * listed in at a time where nothing says otherwise: a server with 100,000
 * schemas shows the first 200 at once, rather than nothing until it has
 * sent them all.
 */
export const LIST_PAGE_SIZE = 200;

/**
 * How many rows the tree lists at a time, each read when a listing is
 * made, as the settings behind them can change while the tree is up.
 */
export interface IListPageSizes {
    /** Under a connection. */
    schemas(): number;
    /** Under an object folder. */
    objects(): number;
}

/** A row whose children are listed in pages, and can be filtered. */
export type PagedNode = IConnectionNode | IObjectGroupNode;

/**
 * @param node A row, or nothing - a command run from the palette.
 *
 * @returns Whether it is one whose children are paged and filtered.
 */
export const isPagedNode = (
    node: ConnectionsNode | undefined,
): node is PagedNode => {
    return node?.kind === "connection" || node?.kind === "objectGroup";
};

/**
 * The last row of a listing that has more than it shows: a click lists
 * the next page.
 */
export interface ILoadMoreNode {
    kind: "loadMore";
    uri: string;
    /**
     * The row it sits under, as the tree holds it: VS Code redraws a row
     * only when handed the very node it was given.
     */
    parent: PagedNode;
    /** How many rows are shown above it. */
    shown: number;
    /** How many more a click lists: the page size it was drawn with. */
    pageSize: number;
}

/**
 * A name as the server's `name_prefix` compares it: in the catalog's
 * `general_ci` collation, which ignores case and accents and takes `ß` for
 * `s`.
 *
 * @param name The name.
 *
 * @returns It folded: `Café` is `cafe`.
 */
const foldName = (name: string): string => {
    return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
        .replace(/ß/g, "s");
};

/**
 * Whether a name passes a row's filter as the server applies it: it starts
 * with the filter, whatever the case and accents.
 *
 * @param name The name.
 * @param filter The filter; undefined for none.
 *
 * @returns Whether it is listed.
 */
export const matchesFilter = (
    name: string,
    filter: string | undefined,
): boolean => {
    return filter === undefined
        || foldName(name).startsWith(foldName(filter));
};

/**
 * The one row of a filtered listing nothing matched, standing in for the
 * rows it does not have: an expanded row with nothing under it looks
 * like nothing is happening.
 */
export interface INoMatchesNode {
    kind: "noMatches";
    uri: string;
    /** The filtered row it sits under, as the tree holds it. */
    parent: PagedNode;
    /** What nothing starts with. */
    filter: string;
}

/**
 * The row a Filter... or Clear Filter run on a row acts on.
 *
 * @param node The row the command was run on, or nothing - a command run
 *             from the palette.
 *
 * @returns The row itself where it is filtered; for a No Matches row, the
 *          filtered row it stands under; undefined for any other.
 */
export const filterTargetOf = (
    node: ConnectionsNode | undefined,
): PagedNode | undefined => {
    const row = node?.kind === "noMatches" ? node.parent : node;

    return isPagedNode(row) ? row : undefined;
};

export type ConnectionsNode =
    | IFolderNode
    | IConnectionNode
    | IConnectionStatusNode
    | ISchemaNode
    | IDiagramsNode
    | IDiagramNode
    | IObjectGroupNode
    | IObjectNode
    | ILoadMoreNode
    | INoMatchesNode
    | MrsNode;

/**
 * The folder a row stands for: a folder row is its own, a connection row
 * the one it is filed in. Where a command on a row or a drop onto it
 * works.
 *
 * @param node The row, or undefined when there is none - a command run
 *             from the toolbar, say.
 *
 * @returns The folder, `/` for a connection at the top level; undefined
 *          for no row and for the rows under a connection, which belong
 *          to its database rather than to a folder.
 */
export const folderOf = (
    node: ConnectionsNode | undefined,
): string | undefined => {
    switch (node?.kind) {
        case "folder": {
            return node.path;
        }

        case "connection": {
            return node.path ?? ROOT_FOLDER;
        }

        default: {
            return undefined;
        }
    }
};

/**
 * The contents of the Connections view, as plain data.
 *
 * Nothing here touches VS Code, so the whole shape of the tree - what has
 * children, what a node is called, what happens when a connection is not
 * open - is testable against a fake server.
 */
/**
 * A configured connection's node, as the Connections view and its
 * commands have it - also for the overview, which acts on a connection
 * through those commands.
 *
 * @param connection The connection, as listed.
 * @param connections What is open, and the default connection.
 * @param connectOnOpen Whether expanding a closed connection opens it.
 *
 * @returns Its node.
 */
export const connectionNodeOf = (
    connection: IStoredConnection,
    connections: Pick<ConnectionManager, "isConnected" | "defaultConnection">,
    connectOnOpen: boolean,
): IConnectionNode => {
    // Any connection open on it, not only the one the tree browses with:
    // what the row says, and what disconnecting it closes, is the whole of
    // what is open on the connection.
    const connected = connections.isConnected(connection.uri);

    return {
        kind: "connection",
        uri: connection.uri,
        path: connection.path ?? ROOT_FOLDER,
        ...(connection.caption === undefined
            ? {}
            : { caption: connection.caption }),
        ...(connection.color === undefined
            ? {}
            : { color: connection.color }),
        connected,
        isDefault: isDefaultConnection(connection.uri,
            connections.defaultConnection),
        connectionKind: connection.kind,
        expandable: connected || connectOnOpen,
    };
};

export class ConnectionsModel {
    /**
     * @param connections The open connections and the default one.
     * @param connectOnOpen Whether expanding a closed connection opens it.
     *   Read on every call, because the setting behind it can change while
     *   the tree is up.
     * @param openAttempt How the tree's attempt to open a connection is
     *   going, by URI; undefined where none is under way or failed.
     * @param customFolders The folders the user made that the connections
     *   may not imply yet. Read on every call.
     * @param mrs The REST Service rows; left out, a connection shows its
     *   schemas only.
     * @param pageSizes How many schemas and objects are listed at a time;
     *   left out, `LIST_PAGE_SIZE` of each.
     */
    public constructor(
        private readonly connections: ConnectionManager,
        private readonly connectOnOpen: () => boolean,
        private readonly openAttempt:
            (uri: string) => IOpenAttempt | undefined = () => {
                return undefined;
            },
        private readonly customFolders: () => string[] = () => { return []; },
        private readonly mrs?: MrsModel,
        private readonly diagrams?: DiagramService,
        private readonly schemaDisplay?: ISchemaDisplay,
        private readonly pageSizes: IListPageSizes = {
            schemas: () => { return LIST_PAGE_SIZE; },
            objects: () => { return LIST_PAGE_SIZE; },
        },
    ) { }

    /**
     * The connections as last listed for the roots. A folder's children come
     * from the same listing, so a folder and the roots it sits in cannot
     * disagree - and opening a folder costs no call to the server.
     */
    #listing?: Promise<IStoredConnection[]>;

    /**
     * How many rows each listing shows, where Load More raised it above
     * one page, by `#listingKey`. A refresh lists them again from the top,
     * as many as were shown, so what a statement changed shows and the
     * user keeps their place.
     */
    readonly #shown = new Map<string, number>();

    /**
     * @param node A row whose children are listed in pages.
     *
     * @returns What `#shown` and `#filters` know its listing by: the
     *          connection's URI, scheme filled in, followed by the schema
     *          and type for an object folder. Both lists' rows of one URI
     *          browse on the one session, so they share it.
     */
    #listingKey(node: PagedNode): string {
        const uri = withDefaultScheme(node.uri);

        return node.kind === "connection"
            ? uri
            : `${uri}\n${node.schema}\n${node.objectType}`;
    }

    /**
     * The filters the user set, by `#listingKey`: only the names starting
     * with one are listed under its row. They last as long as the window
     * does, and outlive the session: a connection opened again lists what
     * it did.
     */
    readonly #filters = new Map<string, string>();

    /**
     * @param node A row whose children can be filtered.
     *
     * @returns Its filter; undefined for none.
     */
    public filterOf(node: PagedNode): string | undefined {
        return this.#filters.get(this.#listingKey(node));
    }

    /**
     * Sets or clears the filter of a row. Its listing starts at one page
     * again; redrawing the row is the tree's job.
     *
     * @param node The row.
     * @param filter Only the names starting with this; empty or undefined
     *               clears it.
     *
     * @returns Nothing.
     */
    public setFilter(node: PagedNode, filter: string | undefined): void {
        const key = this.#listingKey(node);
        this.#shown.delete(key);
        if (filter) {
            this.#filters.set(key, filter);
        } else {
            this.#filters.delete(key);
        }
    }

    /**
     * Lists one row's children as far as they are shown: one page, or as
     * many as Load More got to, under its filter. One more row than is
     * shown is asked for, which tells whether there are more.
     *
     * @param node The row.
     * @param list Lists its children with the options given.
     *
     * @returns The rows to show, and the Load More row to put after them
     *          where there are more.
     */
    async #page<T>(
        node: PagedNode,
        list: (options: IListObjectsOptions) => Promise<T[]>,
    ): Promise<{ rows: T[]; more?: ILoadMoreNode }> {
        const pageSize = node.kind === "connection"
            ? this.pageSizes.schemas() : this.pageSizes.objects();
        // Never less than a page: the setting may have been raised past
        // what Load More got to.
        const shown = Math.max(
            this.#shown.get(this.#listingKey(node)) ?? 0, pageSize);
        const listed = await list({
            limit: shown + 1,
            namePrefix: this.filterOf(node),
        });

        return listed.length > shown
            ? {
                rows: listed.slice(0, shown),
                more: {
                    kind: "loadMore",
                    uri: node.uri,
                    parent: node,
                    shown,
                    pageSize,
                },
            }
            : { rows: listed };
    }

    /**
     * Shows one more page under a Load More row's parent, the next time
     * its children are asked for.
     *
     * @param node The Load More row.
     *
     * @returns Nothing.
     */
    public loadMore(node: ILoadMoreNode): void {
        // Never fewer than shown already: the same listing in the other
        // list, or a stale row, may have got further.
        const key = this.#listingKey(node.parent);
        this.#shown.set(key, Math.max(this.#shown.get(key) ?? 0,
            node.shown + node.pageSize));
    }

    /**
     * Forgets how far a connection's listings were paged, once the tree's
     * session on it is gone: opened again, it starts at one page.
     *
     * @param uri The connection.
     *
     * @returns Nothing.
     */
    public forgetPages(uri: string): void {
        uri = withDefaultScheme(uri);
        for (const key of [...this.#shown.keys()]) {
            if (key === uri || key.startsWith(`${uri}\n`)) {
                this.#shown.delete(key);
            }
        }
    }

    /**
     * The root of the tree: the top-level folders, then the connections filed
     * at the top level.
     *
     * @returns The root nodes.
     */
    public async getRoots(): Promise<Array<IFolderNode | IConnectionNode>> {
        this.#listing = this.connections.listStoredConnections();

        return this.#contentsOf(ROOT_FOLDER, await this.#listing);
    }

    /**
     * What one folder holds: its subfolders, sorted by name, then the
     * connections filed directly in it, in listing order.
     *
     * @param folder The folder; `/` for the top level.
     * @param stored Every configured connection.
     *
     * @returns Its nodes.
     */
    #contentsOf(
        folder: string,
        stored: IStoredConnection[],
    ): Array<IFolderNode | IConnectionNode> {
        const filedIn = stored.map((connection) => {
            return connection.path ?? ROOT_FOLDER;
        });
        const subfolders = subfoldersOf(allFolders([
            ...filedIn,
            ...this.customFolders(),
        ]), folder).map((path): IFolderNode => {
            return {
                kind: "folder",
                path,
                name: folderNames(path).at(-1)!,
                empty: !filedIn.some((filed) => {
                    return filed === path || filed.startsWith(`${path}/`);
                }),
            };
        });

        const filed = stored.filter((connection) => {
            return (connection.path ?? ROOT_FOLDER) === folder;
        });

        return [...subfolders, ...this.#connectionNodes(filed)];
    }

    /**
     * Turns configured connections into their rows.
     *
     * @param stored The connections.
     *
     * @returns The connection nodes.
     */
    #connectionNodes(stored: IStoredConnection[]): IConnectionNode[] {
        // A settings read; once per listing rather than once per row.
        const connectOnOpen = this.connectOnOpen();

        return stored.map((connection) => {
            const node = connectionNodeOf(connection, this.connections,
                connectOnOpen);

            return this.schemaDisplay?.hidesSystemSchemas(node.uri) === true
                ? { ...node, hidesSystemSchemas: true }
                : node;
        });
    }

    /**
     * The children of a node.
     *
     * A connection that is not open has no children. Opening it is not
     * this method's job even where expanding the row is what opens it:
     * the tree asks a node for its children again on every refresh, and a
     * closed connection that answers by opening itself could never be
     * disconnected - the refresh that follows would open it straight back
     * up. Only an expand the user performed opens a connection, which is
     * why that lives on the tree provider.
     *
     * @param node The node to expand.
     *
     * @returns Its children, empty when it has none.
     */
    public async getChildren(
        node: ConnectionsNode,
    ): Promise<ConnectionsNode[]> {
        switch (node.kind) {
            case "folder": {
                this.#listing ??= this.connections.listStoredConnections();

                return this.#contentsOf(node.path, await this.#listing);
            }

            case "connection": {
                return await this.#schemasOf(node);
            }

            case "schema": {
                return [...await this.#diagramsFolderOf(node),
                    ...this.#groupsOf(node)];
            }

            case "diagrams": {
                return await this.#diagramsOf(node);
            }

            case "objectGroup": {
                return await this.#objectsOf(node);
            }

            default: {
                return this.mrs !== undefined && isMrsNode(node)
                    ? await this.mrs.getChildren(node)
                    : [];
            }
        }
    }

    /**
     * Lists the schemas of an open connection.
     *
     * @param node The connection node.
     *
     * @returns Its schema nodes, or the status of opening it while it is
     *          not open.
     */
    async #schemasOf(
        node: IConnectionNode,
    ): Promise<Array<ISchemaNode | IConnectionStatusNode | IMrsRootNode
        | IMrsMessageNode | ILoadMoreNode | INoMatchesNode>> {
        const connectionId = this.connections.connectionIdFor(
            node.uri, UI_BACKEND_SESSION);
        if (connectionId === undefined) {
            // Not open yet: an attempt under way, or one that failed, is
            // shown in place of the schemas - an expanded row with nothing
            // under it looks like nothing is happening.
            const attempt = this.openAttempt(node.uri);

            return attempt === undefined
                ? []
                : [{
                    kind: "connectionStatus",
                    uri: node.uri,
                    parent: node,
                    ...attempt,
                }];
        }

        const api = await this.connections.api();
        // The REST Service comes first, as in the MySQL Shell's tree: it
        // is one row, and the schemas can be many.
        const roots = this.mrs === undefined
            ? [] : await this.mrs.rootsOf(node.uri);
        const hides = this.schemaDisplay?.hidesSystemSchemas(node.uri)
            === true;
        const { rows, more } = await this.#page(node, (options) => {
            return api.listSchemas(connectionId,
                { ...options, includeSystemSchemas: !hides });
        });
        const schemas = rows.map((schema): ISchemaNode => {
            return {
                kind: "schema",
                uri: node.uri,
                schema: schema.schema_name,
                schemaType: schema.schema_type,
                comment: schema.schema_comment,
            };
        });

        // The current schema is always shown, as it is where the editors
        // run: marked where it is listed, else first - a system schema the
        // server left out, or one on a page not loaded yet, which is not
        // shown twice once it is. With every schema listed and none
        // hidden, one not listed does not exist. A filter it does not
        // match leaves it out, as the user asked.
        const current = this.schemaDisplay?.currentSchema(node.uri);
        const listedCurrent = schemas.find((schema) => {
            return schema.schema === current;
        });
        if (listedCurrent !== undefined) {
            listedCurrent.current = true;
        } else if (current !== undefined && (hides || more !== undefined)
            && matchesFilter(current, this.filterOf(node))) {
            schemas.unshift({
                kind: "schema",
                uri: node.uri,
                schema: current,
                comment: "",
                current: true,
            });
        }

        return [...roots, ...schemas.length === 0
            ? this.#noMatchesOf(node)
            : [...schemas, ...more ? [more] : []]];
    }

    /**
     * @param node A row whose listing came back empty.
     *
     * @returns The No Matches row to show under it where it is filtered;
     *          nothing where it is not, as then it is simply empty.
     */
    #noMatchesOf(node: PagedNode): INoMatchesNode[] {
        const filter = this.filterOf(node);

        return filter === undefined
            ? []
            : [{ kind: "noMatches", uri: node.uri, parent: node, filter }];
    }

    /**
     * The object type folders of a schema. They are listed unconditionally,
     * rather than only where the schema holds objects of that type, so that
     * they cost expanding a schema no queries.
     *
     * @param node The schema node.
     *
     * @returns One group node per object type.
     */
    #groupsOf(node: ISchemaNode): IObjectGroupNode[] {
        return objectGroupsOf({ uri: node.uri,
            ...isSystemSchemaType(node.schemaType) ? { system: true } : {} },
        node.schema, OBJECT_TYPES);
    }

    /**
     * The Diagrams folder of a schema, first among its children, where the
     * schema has an `msm_metadata` view, or msm's older
     * `msm_schema_diagrams`: the one query expanding a
     * schema costs. A schema it cannot be told of (no privileges to look,
     * say) just has no folder.
     *
     * @param node The schema node.
     *
     * @returns The folder, or nothing.
     */
    async #diagramsFolderOf(node: ISchemaNode): Promise<IDiagramsNode[]> {
        const connectionId = this.connections.connectionIdFor(
            node.uri, UI_BACKEND_SESSION);
        // Without the service there is nothing to list the diagrams with.
        if (connectionId === undefined || this.diagrams === undefined) {
            return [];
        }
        try {
            const api = await this.connections.api();
            if (!hasDiagrams(await api.executeSql(connectionId,
                hasDiagramsSql(node.schema)))) {
                return [];
            }
        } catch {
            return [];
        }

        return [{ kind: "diagrams", uri: node.uri, schema: node.schema }];
    }

    /**
     * Lists the diagrams of a schema, as its `msm_metadata` view has
     * them.
     *
     * @param node The Diagrams folder.
     *
     * @returns Its diagram nodes.
     */
    async #diagramsOf(node: IDiagramsNode): Promise<IDiagramNode[]> {
        // On the Diagram session, put in the Actions as it runs.
        const names = await this.diagrams?.listDiagrams(node.uri,
            node.schema) ?? [];

        return names.map((name) => {
            return { kind: "diagram", uri: node.uri, schema: node.schema, name };
        });
    }

    /**
     * Lists the objects of one group.
     *
     * @param node The group node.
     *
     * @returns Its object nodes.
     */
    async #objectsOf(
        node: IObjectGroupNode,
    ): Promise<Array<IObjectNode | ILoadMoreNode | INoMatchesNode>> {
        const connectionId = this.connections.connectionIdFor(
            node.uri, UI_BACKEND_SESSION);
        if (connectionId === undefined) {
            return [];
        }

        const api = await this.connections.api();
        const { rows, more } = await this.#page(node, (options) => {
            return api.listObjects(connectionId, node.schema,
                node.objectType, options);
        });

        return rows.length === 0
            ? this.#noMatchesOf(node)
            : [...objectsOf({ uri: node.uri }, node, rows),
                ...more ? [more] : []];
    }

}
