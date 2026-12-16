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
    figureType,
    TABLE_FIGURE,
    type IModelConnection,
    type IModelDiagram,
    type IModelFigure,
    type IOutlineForeignKey,
    type IOutlineTable,
    type IReferencedSchema,
} from "../../../src/modeler/modelFormat.js";
import { otherSchemaOf, sameName } from "./catalog.js";
import { tableOf } from "./tableCard.js";

/**
 * A diagram's relationship lines follow the foreign keys the tables
 * shown define, not the keys' names: a key dropped and added again under
 * another name (as the table editor does with a key it changed), or
 * renamed in the SQL, keeps its line and the line's settings (its middle
 * segment, split, visibility). The stored connections only carry those
 * settings, and are matched to the keys here. Pure, so it can be tested
 * without WebGL.
 *
 * The rule, agreed with msm's `reconcile_diagram`:
 * 1. A connection belongs to its start figure's table (the child, which
 *    holds the key) and its end figure's table (the parent). A table is
 *    one of the project's schema, or, where its figure has a `schema`,
 *    of a schema the project references; a key's `references.schema`
 *    left out is the schema of the table holding it.
 * 2. It is the child's key of its name, case-insensitive, where that key
 *    references the parent; else a key of the child referencing the parent
 *    that no other connection between the same two figures has, the first
 *    in the order they are defined, the connections taken in diagram order
 *    once every name has been matched. A key is had per pair of figures, so
 *    two figures of one table each keep their line.
 * 3. Matched, it takes the key's current name (and the table's); with no
 *    key left to match, or a figure gone, it goes. A connection from a
 *    figure of a referenced schema msm could not read (`error`), or that
 *    the viewer has no tables of (a server's catalog), is kept as it is.
 * 4. Each foreign key between two table figures shown that has no
 *    connection gets one.
 */

/** The project's own schema in a table key. */
const OWN = "";

/**
 * @param schema A schema, lower case; OWN for the project's.
 * @param table A table's name.
 *
 * @returns The key of the table across the project's schema and the ones
 *          it references.
 */
const tableKey = (schema: string, table: string): string => {
    return `${schema}\u0000${table.toLowerCase()}`;
};

/**
 * @param diagram A diagram.
 * @param schema The project's schema, where known.
 *
 * @returns Its table figures by their table's key: the first one of a
 *          table, the one its connections go to.
 */
const tableFigures = (diagram: { figures: readonly IModelFigure[] },
    schema: string | undefined): Map<string, IModelFigure> => {
    const figures = new Map<string, IModelFigure>();
    for (const figure of diagram.figures) {
        const key = tableKey(otherSchemaOf(figure, schema) ?? OWN, tableOf(figure));
        if (figureType(figure) === TABLE_FIGURE && !figures.has(key)) {
            figures.set(key, figure);
        }
    }

    return figures;
};

/**
 * @param tables The schema's tables.
 * @param schema The snapshot's schema, where known.
 * @param referenced The tables of the schemas the project references.
 *
 * @returns Every table by its key; and the referenced schemas whose tables
 *          are known (a figure of any other is taken as it is).
 */
const tableIndex = (
    tables: readonly IOutlineTable[],
    schema: string | undefined,
    referenced: readonly IReferencedSchema[],
): { byKey: Map<string, IOutlineTable>; known: Set<string> } => {
    const byKey = new Map<string, IOutlineTable>();
    for (const table of tables) {
        byKey.set(tableKey(OWN, table.name), table);
    }
    const known = new Set<string>();
    for (const entry of referenced) {
        const name = entry.name.toLowerCase();
        if (sameName(name, schema) || known.has(name)) {
            continue;
        }
        if (entry.error === undefined) {
            known.add(name);
        }
        for (const table of entry.tables) {
            const key = tableKey(name, table.name);
            if (!byKey.has(key)) {
                byKey.set(key, table);
            }
        }
    }

    return { byKey, known };
};

/**
 * @param foreignKey A foreign key.
 * @param holder The schema of the table holding it (OWN for the project's).
 * @param schema The snapshot's schema, where known.
 *
 * @returns The key of the table it references.
 */
const parentKeyOf = (foreignKey: IOutlineForeignKey, holder: string,
    schema: string | undefined): string => {
    const other = foreignKey.references.schema;
    let target = holder;
    if (other !== null && other !== undefined && other !== "") {
        target = sameName(other, schema) ? OWN : other.toLowerCase();
    }

    return tableKey(target, foreignKey.references.table);
};

/** @returns What says a key has a line between two figures. */
const pairKey = (start: string, end: string, keyName: string): string => {
    return `${start}\u0000${end}\u0000${keyName.toLowerCase()}`;
};

/**
 * Rule 4: a line for each foreign key between two table figures shown
 * that has none.
 *
 * @param figures The diagram's figures.
 * @param byKey The tables by key.
 * @param schema The snapshot's schema, where known.
 * @param taken The keys that have a line, per pair of figures; the new
 *              lines are added to it.
 * @param newId Makes a new connection's id.
 * @param wanted Which pairs of child and parent figure are looked at.
 *
 * @returns The new lines.
 */
const missingLines = (
    figures: readonly IModelFigure[],
    byKey: ReadonlyMap<string, IOutlineTable>,
    schema: string | undefined,
    taken: Set<string>,
    newId: () => string,
    wanted: (child: IModelFigure, parent: IModelFigure) => boolean
        = () => { return true; },
): IModelConnection[] => {
    const shown = tableFigures({ figures }, schema);
    const added: IModelConnection[] = [];
    for (const [childKey, child] of shown) {
        const table = byKey.get(childKey);
        if (table === undefined) {
            continue;
        }
        const holder = otherSchemaOf(child, schema) ?? OWN;
        for (const key of table.foreign_keys ?? []) {
            const parent = shown.get(parentKeyOf(key, holder, schema));
            if (parent === undefined || !wanted(child, parent)
                || taken.has(pairKey(child.id, parent.id, key.name))) {
                continue;
            }
            taken.add(pairKey(child.id, parent.id, key.name));
            added.push({ id: newId(), foreignKey: key.name, table: table.name,
                startFigure: child.id, endFigure: parent.id, visible: true });
        }
    }

    return added;
};

/**
 * The lines placing figures on a diagram adds: rule 4 for the pairs one
 * of them is in, the diagram's lines taken as they are (synced on load).
 *
 * @param diagram The diagram, before them.
 * @param placed The figures placed.
 * @param tables The schema's tables.
 * @param newId Makes a new connection's id.
 * @param schema The snapshot's schema, where known.
 * @param referenced The tables of the schemas the project references.
 *
 * @returns The new lines; the diagram is not changed.
 */
export const placedConnections = (
    diagram: IModelDiagram,
    placed: readonly IModelFigure[],
    tables: readonly IOutlineTable[],
    newId: () => string,
    schema?: string,
    referenced: readonly IReferencedSchema[] = [],
): IModelConnection[] => {
    const ids = new Set(placed.map((figure) => { return figure.id; }));
    const taken = new Set(diagram.connections.map((connection) => {
        return pairKey(connection.startFigure, connection.endFigure,
            connection.foreignKey);
    }));

    return missingLines([...diagram.figures, ...placed],
        tableIndex(tables, schema, referenced).byKey, schema, taken, newId,
        (child, parent) => { return ids.has(child.id) || ids.has(parent.id); });
};

/**
 * Brings a diagram's connections in line with the foreign keys of its
 * tables, changing it in place.
 *
 * @param diagram The diagram.
 * @param tables The schema's tables.
 * @param newId Makes a new connection's id.
 * @param schema The snapshot's schema, where known.
 * @param referenced The tables of the schemas the project references.
 *
 * @returns Whether the diagram changed.
 */
export const syncConnections = (
    diagram: IModelDiagram,
    tables: readonly IOutlineTable[],
    newId: () => string,
    schema?: string,
    referenced: readonly IReferencedSchema[] = [],
): boolean => {
    // By key: looked up for both ends of every connection.
    const { byKey, known } = tableIndex(tables, schema, referenced);
    const figureById = new Map(diagram.figures.map((figure) => {
        return [figure.id, figure] as const;
    }));
    // A table figure's schema (OWN for the project's) and its table's key.
    const endOf = (id: string): { holder: string; key: string } | undefined => {
        const figure = figureById.get(id);
        if (figure === undefined || figureType(figure) !== TABLE_FIGURE) {
            return undefined;
        }
        const holder = otherSchemaOf(figure, schema) ?? OWN;

        return { holder, key: tableKey(holder, tableOf(figure)) };
    };
    // Which keys have a line, per pair of figures.
    const taken = new Set<string>();
    const matched = new Map<IModelConnection, IOutlineForeignKey>();
    const asIs = new Set<IModelConnection>();
    let changed = false;

    const pairs = diagram.connections.map((connection) => {
        const start = endOf(connection.startFigure);
        const end = endOf(connection.endFigure);
        if (start !== undefined && end !== undefined && start.holder !== OWN
            && !known.has(start.holder)) {
            asIs.add(connection);
        }

        return {
            connection,
            holder: start?.holder ?? OWN,
            child: start === undefined ? undefined : byKey.get(start.key),
            parent: end?.key,
        };
    });
    // Gives each connection not matched yet the first of its child's keys
    // onto its parent, free between its figures, that a test also takes.
    const claim = (test: (key: IOutlineForeignKey,
        connection: IModelConnection) => boolean): void => {
        for (const { connection, holder, child, parent } of pairs) {
            if (matched.has(connection) || asIs.has(connection)
                || child === undefined || parent === undefined) {
                continue;
            }
            const { startFigure, endFigure } = connection;
            const key = (child.foreign_keys ?? []).find((candidate) => {
                return parentKeyOf(candidate, holder, schema) === parent
                    && !taken.has(pairKey(startFigure, endFigure,
                        candidate.name))
                    && test(candidate, connection);
            });
            if (key !== undefined) {
                taken.add(pairKey(startFigure, endFigure, key.name));
                matched.set(connection, key);
            }
        }
    };
    // By name first, so a key that kept its name keeps its own line; then
    // by what the key is.
    claim((key, connection) => {
        return sameName(key.name, connection.foreignKey);
    });
    claim(() => { return true; });

    const kept: IModelConnection[] = [];
    for (const { connection, child } of pairs) {
        if (asIs.has(connection)) {
            kept.push(connection);
            continue;
        }
        const key = matched.get(connection);
        if (key === undefined || child === undefined) {
            changed = true;
            continue;
        }
        if (connection.foreignKey !== key.name
            || connection.table !== child.name) {
            connection.foreignKey = key.name;
            connection.table = child.name;
            changed = true;
        }
        kept.push(connection);
    }

    // Every key between two tables shown has its line.
    const added = missingLines(diagram.figures, byKey, schema, taken, newId);
    if (added.length > 0) {
        kept.push(...added);
        changed = true;
    }
    if (changed) {
        diagram.connections = kept;
    }

    return changed;
};
