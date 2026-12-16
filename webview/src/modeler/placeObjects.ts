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

/**
 * Placing objects the schema has already on a diagram: what an object
 * dragged from a tree (or added with its Add to Diagram) puts there. Pure, so it is tested without a scene.
 *
 * As in Workbench, a table or view is shown once per diagram, and a table
 * comes with the connections of its foreign keys to the tables shown, and
 * of theirs to it. The routines dropped together go on one new routine
 * group, the events on one new event group; a sequence gets a figure; a
 * trigger is shown on its table's card, which comes where it is not
 * shown. A REST object of the project's MSM Section 180 gets an upright
 * figure, once per diagram. A table, view or sequence of a schema the
 * project references gets a figure with that `schema`, titled
 * `schema.name` and grey, as msm adds one; its lines follow the same rule
 * as the diagram's others (`syncConnections`).
 */

import type {
    DiagramObjectRef,
    ISchemaObjectRef,
} from "../../../src/modeler/modelerProtocol.js";
import {
    EVENT_GROUP_FIGURE,
    figureType,
    REFERENCED_FIGURE_COLOR,
    referencedEntry,
    REST_OBJECT_FIGURE,
    ROUTINE_GROUP_FIGURE,
    showsRestObject,
    SEQUENCE_FIGURE,
    TABLE_FIGURE,
    VIEW_FIGURE,
    type IModelConnection,
    type IModelDiagram,
    type IModelFigure,
    type IOutlineTable,
    type IReferencedSchema,
} from "../../../src/modeler/modelFormat.js";
import type { ISchemaObjectLists } from "./schemaEdits.js";
import { numberedName } from "./schemaEdits.js";
import { otherSchemaOf, sameName } from "./catalog.js";
import { syncConnections } from "./connectionSync.js";

/** What placing objects adds, and what it leaves out and why. */
export interface IPlacement {
    figures: IModelFigure[];
    connections: IModelConnection[];
    /** Each object not placed, with why: "customer is shown already". */
    skipped: string[];
}

/** How far apart figures placed together are, left edge to left edge. */
const FIGURE_STEP = 240;

/** How many figures placed together go in a row. */
const FIGURES_PER_ROW = 4;

/** How far apart the rows are. */
const ROW_STEP = 220;

/**
 * @param refs The objects, as dropped or asked for.
 * @param diagram The diagram they go on.
 * @param objects The schema's objects, as the viewer has them.
 * @param point Where the first goes; the others follow in rows.
 * @param newId Makes a figure's or connection's id.
 * @param schema The diagram's schema, where known.
 * @param referenced The schemas the project references.
 *
 * @returns The figures and connections to add.
 */
export const placementOf = (
    refs: readonly DiagramObjectRef[],
    diagram: IModelDiagram,
    objects: ISchemaObjectLists,
    point: { x: number; y: number },
    newId: () => string,
    schema?: string,
    referenced: readonly IReferencedSchema[] = [],
): IPlacement => {
    const figures: IModelFigure[] = [];
    const skipped: string[] = [];
    const routines: string[] = [];
    const events: string[] = [];
    const at = (): { left: number; top: number } => {
        const index = figures.length;

        return {
            left: Math.round(point.x
                + (index % FIGURES_PER_ROW) * FIGURE_STEP),
            top: Math.round(point.y
                + Math.floor(index / FIGURES_PER_ROW) * ROW_STEP),
        };
    };
    const shown = (test: (figure: IModelFigure) => boolean): boolean => {
        return diagram.figures.some(test) || figures.some(test);
    };
    // The project's own schema's figure of a kind: not another schema's
    // of the same name.
    const own = (figure: IModelFigure): boolean => {
        return otherSchemaOf(figure, schema) === undefined;
    };

    for (const ref of refs) {
        if (ref.type !== "rest" && ref.schema !== undefined
            && !sameName(ref.schema, schema)) {
            const placed = referencedFigure(ref, ref.schema, referenced,
                newId);
            if (typeof placed === "string") {
                skipped.push(placed);
            } else if (shown((figure) => {
                return figureType(figure) === placed.type
                    && otherSchemaOf(figure, schema)
                        === placed.schema!.toLowerCase()
                    && sameName(figure.table ?? figure.view
                        ?? figure.sequence ?? "", ref.name);
            })) {
                skipped.push(`${placed.name} is shown already`);
            } else {
                figures.push({ ...placed, ...at() });
            }
            continue;
        }
        switch (ref.type) {
            case "rest": {
                // The tree's row is Section 180's: the figure says where
                // the object is not, should it go from there.
                if (shown((figure) => {
                    return showsRestObject(figure, ref.service, ref.schema,
                        ref.name);
                })) {
                    skipped.push(`${ref.name} is shown already`);
                } else {
                    figures.push({ id: newId(), type: REST_OBJECT_FIGURE,
                        name: ref.name, restService: ref.service,
                        restSchema: ref.schema, restObject: ref.name,
                        ...at() });
                }
                break;
            }

            case "table": {
                const table = objects.tables.find((entry) => {
                    return entry.name === ref.name;
                });
                if (table === undefined) {
                    skipped.push(`${ref.name} is not a table of the schema`);
                } else if (shown((figure) => {
                    return own(figure) && figure.table === table.name;
                })) {
                    skipped.push(`${table.name} is shown already`);
                } else {
                    figures.push({ id: newId(), type: TABLE_FIGURE,
                        name: table.name, table: table.name, ...at() });
                }
                break;
            }

            case "view": {
                const view = objects.views.find((entry) => {
                    return entry.name === ref.name;
                });
                if (view === undefined) {
                    skipped.push(`${ref.name} is not a view of the schema`);
                } else if (shown((figure) => {
                    return own(figure) && figure.view === view.name;
                })) {
                    skipped.push(`${view.name} is shown already`);
                } else {
                    figures.push({ id: newId(), type: VIEW_FIGURE,
                        name: view.name, view: view.name, ...at() });
                }
                break;
            }

            case "sequence": {
                const sequence = objects.sequences.find((entry) => {
                    return entry.name === ref.name;
                });
                if (sequence === undefined) {
                    skipped.push(`${ref.name} is not a sequence of the schema`);
                } else if (shown((figure) => {
                    return own(figure) && figure.sequence === sequence.name;
                })) {
                    skipped.push(`${sequence.name} is shown already`);
                } else {
                    figures.push({ id: newId(), type: SEQUENCE_FIGURE,
                        name: sequence.name, sequence: sequence.name,
                        ...at() });
                }
                break;
            }

            case "event": {
                const event = objects.events.find((entry) => {
                    return entry.name === ref.name;
                });
                if (event === undefined) {
                    skipped.push(`${ref.name} is not an event of the schema`);
                } else if (events.includes(event.name) || shown((figure) => {
                    return figure.events?.includes(event.name) ?? false;
                })) {
                    skipped.push(`${event.name} is shown already`);
                } else {
                    events.push(event.name);
                }
                break;
            }

            case "trigger": {
                // Its table's card lists it: the table comes, if it is not
                // shown yet.
                const trigger = objects.triggers.find((entry) => {
                    return entry.name === ref.name;
                });
                const table = objects.tables.find((entry) => {
                    return entry.name === trigger?.table;
                });
                if (trigger === undefined || table === undefined) {
                    skipped.push(`${ref.name} is not a trigger of the schema`);
                } else if (shown((figure) => {
                    return own(figure) && figure.table === table.name;
                })) {
                    skipped.push(`${trigger.name} is shown on ${table.name}`);
                } else {
                    figures.push({ id: newId(), type: TABLE_FIGURE,
                        name: table.name, table: table.name, ...at() });
                }
                break;
            }

            default: {
                const routine = objects.routines.find((entry) => {
                    return entry.name === ref.name
                        && (entry.kind ?? "procedure") === ref.type;
                });
                if (routine === undefined) {
                    skipped.push(`${ref.name} is not a ${ref.type} of the `
                        + "schema");
                } else if (routines.includes(routine.name) || shown(
                    (figure) => {
                        return figure.routines?.includes(routine.name)
                            ?? false;
                    })) {
                    skipped.push(`${routine.name} is shown already`);
                } else {
                    routines.push(routine.name);
                }
            }
        }
    }
    if (routines.length > 0) {
        figures.push({
            id: newId(),
            type: ROUTINE_GROUP_FIGURE,
            name: numberedName("routines", diagram.figures.map((figure) => {
                return figure.name;
            })),
            routines,
            ...at(),
        });
    }
    if (events.length > 0) {
        figures.push({
            id: newId(),
            type: EVENT_GROUP_FIGURE,
            name: numberedName("events", diagram.figures.map((figure) => {
                return figure.name;
            })),
            events,
            ...at(),
        });
    }

    return { figures, connections: connectionsOf(figures, diagram,
        objects.tables, newId, schema, referenced), skipped };
};

/** The figure type of each kind a referenced schema's object can be. */
const REFERENCED_FIGURES = {
    table: { list: "tables", type: TABLE_FIGURE },
    view: { list: "views", type: VIEW_FIGURE },
    sequence: { list: "sequences", type: SEQUENCE_FIGURE },
} as const;

/**
 * @param ref An object of a schema the project references.
 * @param schema That schema, as the ref spells it.
 * @param referenced The schemas the project references.
 * @param newId Makes the figure's id.
 *
 * @returns Its figure, placed nowhere yet: its `schema` and name as the
 *          entry spells them, titled `schema.name`; or why there is none.
 */
const referencedFigure = (
    ref: ISchemaObjectRef,
    schema: string,
    referenced: readonly IReferencedSchema[],
    newId: () => string,
): Omit<IModelFigure, "left" | "top"> | string => {
    const kind = ref.type === "table" || ref.type === "view"
        || ref.type === "sequence" ? REFERENCED_FIGURES[ref.type] : undefined;
    const entry = referencedEntry(referenced, schema);
    const object = kind === undefined ? undefined
        : (entry?.[kind.list] ?? []).find((candidate) => {
            return sameName(candidate.name, ref.name);
        });
    if (kind === undefined || entry === undefined || object === undefined) {
        return `${ref.name} is not a ${ref.type} of ${schema}`;
    }

    return { id: newId(), type: kind.type,
        name: `${entry.name}.${object.name}`, schema: entry.name,
        [ref.type]: object.name, color: REFERENCED_FIGURE_COLOR };
};

/**
 * @param placed The figures being placed.
 * @param diagram The diagram, before them.
 * @param tables The schema's tables.
 * @param newId Makes a connection's id.
 * @param schema The diagram's schema, where known.
 * @param referenced The schemas the project references.
 *
 * @returns A connection for each foreign key between two tables shown,
 *          one of them just placed, that has none yet: what
 *          `syncConnections` adds to the diagram with them.
 */
const connectionsOf = (
    placed: readonly IModelFigure[],
    diagram: IModelDiagram,
    tables: readonly IOutlineTable[],
    newId: () => string,
    schema: string | undefined,
    referenced: readonly IReferencedSchema[],
): IModelConnection[] => {
    const ids = new Set(placed.map((figure) => { return figure.id; }));
    const had = new Set(diagram.connections.map((connection) => {
        return connection.id;
    }));
    // A copy: the sync changes the diagram it is given.
    const copy: IModelDiagram = { ...diagram,
        figures: [...diagram.figures, ...placed],
        connections: diagram.connections.map((connection) => {
            return { ...connection };
        }) };
    syncConnections(copy, tables, newId, schema, referenced);

    return copy.connections.filter((connection) => {
        return !had.has(connection.id) && (ids.has(connection.startFigure)
            || ids.has(connection.endFigure));
    });
};

/**
 * @param diagram The diagram shown.
 * @param ids The figures selected.
 * @param objects The schema's objects.
 * @param schema The diagram's schema, where known.
 *
 * @returns The schema objects they show, for the Object Details view: a
 *          table's, a view's, a routine group's routines; a referenced
 *          schema's with its `schema`.
 */
export const objectsOfFigures = (
    diagram: IModelDiagram,
    ids: readonly string[],
    objects: ISchemaObjectLists,
    schema?: string,
): ISchemaObjectRef[] => {
    return ids.flatMap((id): ISchemaObjectRef[] => {
        const figure = diagram.figures.find((entry) => {
            return entry.id === id;
        });
        const other = figure === undefined
            || otherSchemaOf(figure, schema) === undefined
            ? {} : { schema: figure.schema! };
        if (figure?.table !== undefined) {
            return [{ type: "table", name: figure.table, ...other }];
        }
        if (figure?.view !== undefined) {
            return [{ type: "view", name: figure.view, ...other }];
        }
        if (figure?.sequence !== undefined) {
            return [{ type: "sequence", name: figure.sequence, ...other }];
        }
        if (figure?.events !== undefined) {
            return figure.events.map((name): ISchemaObjectRef => {
                return { type: "event", name };
            });
        }

        return (figure?.routines ?? []).flatMap((name) => {
            const routine = objects.routines.find((entry) => {
                return entry.name === name;
            });

            return routine === undefined ? []
                : [{ type: routine.kind ?? "procedure", name }];
        });
    });
};
