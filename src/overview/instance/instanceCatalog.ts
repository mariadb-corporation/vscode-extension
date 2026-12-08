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

import type { DetailsAction } from "../../details/objectDetails.js";
import type { ObjectType } from "../../mcp/types.js";
import type { IOverviewConnectionRef } from "../overviewProtocol.js";

/** One batch of a listing, as `db.list_schemas` and `db.list_objects` page. */
export interface IBatchRequest {
    limit: number;
    offset: number;
    namePrefix: string;
}

/**
 * Where the Database Instance page's Schemas section lists a server's
 * schemas and their objects, as the Connections view does: a page at a
 * time, through the MCP server's `db.list_schemas` and `db.list_objects`
 * on the connection's UI session. Nothing is listed before it is shown.
 */
/** A schema the Schemas section lists. */
export interface IListedSchema {
    name: string;
    /** Whether it is one of the server's own, which is not edited. */
    system: boolean;
}

export interface IInstanceCatalog {
    /**
     * @param connection The connection.
     * @param options How many at most, how many to skip first, and the
     *                start of their names (a prefix, whatever its case);
     *                empty, all of them.
     *
     * @returns The schemas, as the Connections view lists them: its
     *          system schemas left out where it hides them.
     */
    listSchemas(
        connection: IOverviewConnectionRef,
        options: IBatchRequest,
    ): Promise<IListedSchema[]>;

    /**
     * @param connection The connection.
     * @param schema The schema.
     * @param type The objects' type.
     * @param options How many at most, how many to skip first, and the
     *                start of their names (a prefix, whatever its case);
     *                empty, all of them.
     *
     * @returns The objects' names.
     */
    listObjects(
        connection: IOverviewConnectionRef,
        schema: string,
        type: ObjectType,
        options: IBatchRequest,
    ): Promise<string[]>;

    /**
     * Shows an object in Object Details, as selecting it in the
     * Connections view does, revealing the view where it is hidden.
     *
     * @param connection The connection.
     * @param schema Its schema.
     * @param type Its type.
     * @param name Its name.
     */
    showObject(
        connection: IOverviewConnectionRef,
        schema: string,
        type: ObjectType,
        name: string,
    ): void;

    /**
     * Does what an object's hover button says, as its row's button in the
     * Connections view and Object Details' header do: edit a table, or
     * select a table's or view's rows.
     *
     * @param connection The connection.
     * @param schema The object's schema.
     * @param name The table or view.
     * @param action What to do.
     */
    objectAction(
        connection: IOverviewConnectionRef,
        schema: string,
        name: string,
        action: DetailsAction,
    ): void;

    /**
     * Opens the schema editor, as Add Schema and Edit Schema in the
     * Connections view do.
     *
     * @param connection The connection.
     * @param schema The schema to edit; left out, a new one.
     */
    editSchema(connection: IOverviewConnectionRef, schema?: string): void;

    /**
     * @param connection The connection.
     * @param listener Called when its schemas changed: one made or changed
     *                 in the schema editor, or a run that changed the
     *                 catalog.
     *
     * @returns What stops the listening.
     */
    onDidChangeSchemas(
        connection: IOverviewConnectionRef,
        listener: () => void,
    ): { dispose(): void };

    /**
     * How many schemas, objects and user accounts a page holds: the view's
     * settings.
     */
    readonly pageSizes: {
        schemas(): number;
        objects(): number;
        accounts(): number;
    };
}

/**
 * One batch of a listing: its names (or, for the accounts, what stands
 * for them), and whether more come after it.
 */
export interface IBatch<T = string> {
    names: T[];
    more: boolean;
    /** How many a batch holds: what the next Load More lists. */
    pageSize: number;
}

/**
 * Lists one batch: a page's worth of names after the ones already shown,
 * and one more, which tells whether there are more. Load More lists the
 * next batch only, never again the ones before it.
 *
 * @param pageSize How many names a batch holds.
 * @param list Lists at most `limit` names.
 *
 * @returns The batch.
 */
export const listBatch = async <T>(
    pageSize: number,
    list: (limit: number) => Promise<T[]>,
): Promise<IBatch<T>> => {
    const listed = await list(pageSize + 1);

    return { names: listed.slice(0, pageSize),
        more: listed.length > pageSize, pageSize };
};
