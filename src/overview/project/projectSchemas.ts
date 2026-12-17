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

import type { ObjectType } from "../../mcp/types.js";
import type {
    ISchemaDefinition,
    ISchemaObjects,
} from "../../modeler/modelFormat.js";
import { referencedSchemaOf } from "../../modeler/modelFormat.js";
import { outlineObjects } from "../../tree/schemaTree.js";
import type { IBatch } from "../instance/instanceCatalog.js";

/**
 * What the MSM Project page's Schemas section lists: the project's schema
 * and the schemas its objects reference, with their objects, all from
 * msm's snapshot of the development script - what the MSM Projects view's
 * schema row is drawn from. Pure.
 */

/** A schema the section lists. */
export interface IProjectSchema {
    name: string;
    /** Whether the project only references it: something else deploys it. */
    referenced: boolean;
    /**
     * Why msm could not read a referenced schema where it is kept: its
     * objects are then those msm had.
     */
    error?: string;
}

/**
 * @param schemaName The project's schema, as its settings name it.
 * @param definition msm's snapshot, where the project has one.
 *
 * @returns The project's schema first, then the schemas it references, in
 *          the snapshot's order.
 */
export const projectSchemas = (
    schemaName: string,
    definition: ISchemaDefinition | undefined,
): IProjectSchema[] => {
    return [
        { name: schemaName, referenced: false },
        ...(definition?.referenced_schemas ?? []).map((entry) => {
            return { name: entry.name, referenced: true,
                ...(entry.error === undefined ? {} : { error: entry.error }) };
        }),
    ];
};

/**
 * @param schemaName The project's schema.
 * @param definition msm's snapshot.
 * @param schema One of the schemas `projectSchemas` lists.
 *
 * @returns That schema's objects: the snapshot's own for the project's
 *          schema, a referenced schema's entry; nothing where the
 *          snapshot has no such schema.
 */
export const schemaObjectsOf = (
    schemaName: string,
    definition: ISchemaDefinition,
    schema: string,
): ISchemaObjects | undefined => {
    return schema === schemaName ? definition
        : referencedSchemaOf(definition, schema);
};

/**
 * @param objects A schema's objects.
 * @param type The type wanted.
 *
 * @returns Their names, sorted as the MSM Projects view lists them.
 */
export const objectNames = (
    objects: ISchemaObjects,
    type: ObjectType,
): string[] => {
    return outlineObjects(objects, type).map((object) => {
        return object.name;
    });
};

/**
 * One batch of a listing that is all there already, as a server's is
 * paged: the names that start with the filter, whatever its case, a
 * page's worth after the ones shown.
 *
 * @param names Every name.
 * @param filter The start of the names wanted; empty, all of them.
 * @param offset How many of them are shown already.
 * @param pageSize How many a batch holds.
 * @param nameOf An entry's name.
 *
 * @returns The batch, and whether more come after it.
 */
export const batchOf = <T>(
    names: readonly T[],
    filter: string,
    offset: number,
    pageSize: number,
    nameOf: (entry: T) => string,
): IBatch<T> => {
    const prefix = filter.toLowerCase();
    const matching = names.filter((entry) => {
        return nameOf(entry).toLowerCase().startsWith(prefix);
    });

    return {
        names: matching.slice(offset, offset + pageSize),
        more: matching.length > offset + pageSize,
        pageSize,
    };
};
