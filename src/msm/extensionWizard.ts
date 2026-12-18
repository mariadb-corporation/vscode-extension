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

import type {
    IMsmExtension,
    IMsmExtensionDiagram,
    IMsmExtensionObject,
    IMsmExtensionParameter,
    IMsmExtensionSelection,
    MsmExtensionKind,
} from "../mcp/msmApi.js";
import {
    DIFF_KIND_SINGULAR,
    DIFF_KINDS,
    diffKindOf,
    type ISchemaObjects,
} from "../modeler/modelFormat.js";
import type { ISchemaObjectRef } from "../modeler/modelerProtocol.js";

/**
 * The MSM Extension wizard's rules, shared by the extension and the
 * wizard's page: which extensions an item is offered, what the selection
 * starts as, and what a run is given.
 *
 * An extension writes what it generates from the whole selection it gets
 * (mariadb-shell-plugins `msm_plugin/docs/plans/extensions.md`, "Contract
 * for the wizard"): the selection is the full state, never a delta, so
 * an object it covered and is not given any more loses what it generated.
 */

/** The command, on the MSM Projects view's rows and the diagrams' figures. */
export const MSM_RUN_EXTENSION_COMMAND = "mariadb.msm.runExtension";

/**
 * The context key holding the MSM Projects view's row context values the
 * installed extensions target: one menu entry per menu reads it
 * (`viewItem in mariadb.msmExtensionRows`).
 */
export const MSM_EXTENSION_ROWS_KEY = "mariadb.msmExtensionRows";

/** The object kinds, as an extension's `objects` names them. */
export const EXTENSION_KINDS: readonly MsmExtensionKind[] = DIFF_KINDS;

/** One object of each kind: a target, and `object.kind`. */
export const EXTENSION_KIND_SINGULAR = DIFF_KIND_SINGULAR;

/** The targets an extension can name, in the order menus list rows. */
export const EXTENSION_TARGETS: readonly string[] = ["project", "schema",
    ...EXTENSION_KINDS.map((kind) => { return EXTENSION_KIND_SINGULAR[kind]; }),
    "diagram"];

/**
 * What the wizard was opened on: a project's row, its schema's, an object
 * or a diagram.
 */
export interface IExtensionItem {
    /** `project`, `schema`, an object kind (singular) or `diagram`. */
    kind: string;
    /** An object's name, or a diagram's. */
    name?: string;
    /** A trigger's table. */
    table?: string;
    /** A diagram's selected figures, by id. */
    figures?: string[];
    /** The project's objects those figures show, by kind. */
    objects?: Partial<Record<MsmExtensionKind, string[]>>;
}

/**
 * @param item What the wizard was opened on.
 *
 * @returns The diagram a run is given, with its selected figures, where it
 *          was opened on one.
 */
export const diagramOf = (
    item: IExtensionItem,
): IMsmExtensionDiagram | undefined => {
    return item.kind === "diagram" && item.name !== undefined
        ? { name: item.name, figures: item.figures ?? [] }
        : undefined;
};

/**
 * @param refs The objects a diagram's selected figures show.
 *
 * @returns The project's own of them, by kind, as a selection names them:
 *          a referenced schema's are not the project's.
 */
export const selectedObjectsOf = (
    refs: readonly ISchemaObjectRef[],
): Partial<Record<MsmExtensionKind, string[]>> => {
    const objects: Partial<Record<MsmExtensionKind, string[]>> = {};
    for (const ref of refs) {
        const kind = diffKindOf(ref.type);
        if (kind !== undefined && ref.schema === undefined) {
            const kindNames = (objects[kind] ??= []);
            if (!kindNames.includes(ref.name)) {
                kindNames.push(ref.name);
            }
        }
    }

    return objects;
};

/** The names of a project's objects, by kind, in the snapshot's order. */
export type ExtensionNames = Record<MsmExtensionKind, string[]>;

/**
 * @param extensions The installed extensions.
 * @param kind An item's kind.
 *
 * @returns Those offered for it.
 */
export const offeredFor = (
    extensions: readonly IMsmExtension[],
    kind: string,
): IMsmExtension[] => {
    return extensions.filter((extension) => {
        return extension.targets.includes(kind);
    });
};

/**
 * @param objects A project's snapshot.
 *
 * @returns Its objects' names by kind.
 */
export const namesOf = (objects: ISchemaObjects | undefined): ExtensionNames => {
    const routines = objects?.routines ?? [];
    const named = (list: ReadonlyArray<{ name: string }> | undefined) => {
        return (list ?? []).map((object) => { return object.name; });
    };

    return {
        tables: named(objects?.tables),
        views: named(objects?.views),
        procedures: named(routines.filter((routine) => {
            return (routine.kind ?? "procedure") === "procedure";
        })),
        functions: named(routines.filter((routine) => {
            return routine.kind === "function";
        })),
        triggers: named(objects?.triggers),
        events: named(objects?.events),
        sequences: named(objects?.sequences),
    };
};

/** The selection the wizard starts with, for an extension with `objects`. */
export interface IInitialSelection {
    /** What is ticked, by kind, in the order it is to be sent. */
    selection: Partial<Record<MsmExtensionKind, string[]>>;
    /** What the last run covered and the schema has: unticked, it loses it. */
    covered: Partial<Record<MsmExtensionKind, string[]>>;
    /** What the last run covered and the schema no longer has. */
    missing: Partial<Record<MsmExtensionKind, string[]>>;
}

/**
 * @param names A kind's names in the schema.
 *
 * @returns The schema's spelling of each name, by its lower case: msm may
 *          store a name in another case.
 */
const spellings = (names: readonly string[]): Map<string, string> => {
    const spelling = new Map<string, string>();
    for (const known of names) {
        // The first, where two differ only in case, as a search finds it.
        if (!spelling.has(known.toLowerCase())) {
            spelling.set(known.toLowerCase(), known);
        }
    }

    return spelling;
};

/**
 * What the wizard ticks first: exactly what the last run covered, or the
 * extension's default where it never ran (or ran on msm's default), and
 * the item it was opened on in addition: on a diagram, the objects its
 * selected figures show.
 *
 * @param extension The extension, which takes `objects`.
 * @param names The project's objects.
 * @param item What the wizard was opened on.
 *
 * @returns The selection, what the last run covered, and what it covered
 *          that the schema has no more.
 */
export const initialSelection = (
    extension: IMsmExtension,
    names: ExtensionNames,
    item: IExtensionItem,
): IInitialSelection => {
    const result: IInitialSelection = { selection: {}, covered: {},
        missing: {} };
    const last = extension.last_run?.objects ?? undefined;
    for (const kind of extension.objects?.kinds ?? []) {
        const known = names[kind];
        const spelling = spellings(known);
        let ticked: Set<string>;
        if (last === undefined) {
            ticked = new Set(extension.objects?.default === "all" ? known : []);
        } else {
            ticked = new Set();
            const gone: string[] = [];
            for (const name of last[kind] ?? []) {
                const found = spelling.get(name.toLowerCase());
                if (found === undefined) {
                    gone.push(name);
                } else {
                    ticked.add(found);
                }
            }
            result.covered[kind] = [...ticked];
            if (gone.length > 0) {
                result.missing[kind] = gone;
            }
        }
        // The objects a diagram's selected figures show, or the object it
        // was opened on, in addition.
        const added = [...item.objects?.[kind] ?? [],
            ...item.name !== undefined
                && EXTENSION_KIND_SINGULAR[kind] === item.kind
                ? [item.name] : []];
        for (const name of added) {
            const found = spelling.get(name.toLowerCase());
            if (found !== undefined) {
                ticked.add(found);
            }
        }
        result.selection[kind] = [...ticked];
    }

    return result;
};

/**
 * @param covered What the last run covered.
 * @param selection What is ticked now.
 *
 * @returns What the run takes away: covered, and not ticked any more.
 */
export const removedBy = (
    covered: Partial<Record<MsmExtensionKind, string[]>>,
    selection: Partial<Record<MsmExtensionKind, string[]>>,
): Partial<Record<MsmExtensionKind, string[]>> => {
    const removed: Partial<Record<MsmExtensionKind, string[]>> = {};
    for (const kind of EXTENSION_KINDS) {
        const ticked = selection[kind] ?? [];
        const gone = (covered[kind] ?? []).filter((name) => {
            return !ticked.includes(name);
        });
        if (gone.length > 0) {
            removed[kind] = gone;
        }
    }

    return removed;
};

/**
 * @param selection What is ticked, by kind.
 * @param kind A kind.
 * @param name One of its objects.
 * @param on Whether it is ticked now.
 *
 * @returns The selection with it ticked or not: a name ticked is added at
 *          the end, as the run's order is the selection's.
 */
export const ticked = (
    selection: Partial<Record<MsmExtensionKind, string[]>>,
    kind: MsmExtensionKind,
    name: string,
    on: boolean,
): Partial<Record<MsmExtensionKind, string[]>> => {
    const names = (selection[kind] ?? []).filter((known) => {
        return known !== name;
    });

    return { ...selection, [kind]: on ? [...names, name] : names };
};

/**
 * @param extension An extension.
 *
 * @returns Its fields' first values: the last run's options, else the
 *          defaults, as text (JSON for objects, arrays and `any`).
 */
export const initialOptions = (
    extension: IMsmExtension,
): Record<string, string> => {
    const values: Record<string, string> = {};
    const last = extension.last_run?.options ?? {};
    for (const parameter of extension.parameters) {
        const value = parameter.name in last ? last[parameter.name]
            : parameter.default;
        values[parameter.name] = valueText(parameter, value);
    }

    return values;
};

/**
 * @param parameter A parameter.
 * @param value A value of it.
 *
 * @returns It as its field shows it.
 */
const valueText = (parameter: IMsmExtensionParameter, value: unknown): string => {
    if (value === undefined || value === null) {
        // A required boolean is a checkbox, which always has a value:
        // unticked, it is false.
        return parameter.required && parameter.type === "boolean"
            && (parameter.choices ?? []).length === 0 ? "false" : "";
    }
    if (isJson(parameter) && (parameter.choices ?? []).length === 0) {
        return JSON.stringify(value);
    }

    return String(value);
};

/**
 * @param parameter A parameter.
 *
 * @returns Whether its field takes JSON text.
 */
export const isJson = (parameter: IMsmExtensionParameter): boolean => {
    return parameter.type === "object" || parameter.type === "array"
        || parameter.type === "any";
};

/** A field's problem: its parameter, and what to say. */
export interface IExtensionProblem {
    field?: string;
    message: string;
}

/**
 * @param parameter A parameter.
 * @param text Its field's text.
 *
 * @returns The value it is sent as, or its problem; undefined where it is
 *          left out (an optional one left empty takes its default).
 */
const parsed = (
    parameter: IMsmExtensionParameter,
    text: string,
): { value?: unknown } | IExtensionProblem => {
    const caption = parameter.caption ?? parameter.name;
    if (text.trim() === "") {
        return parameter.required
            ? { field: parameter.name, message: `${caption} needs a value.` }
            : {};
    }
    const choice = (parameter.choices ?? []).find((value) => {
        return String(value) === text;
    });
    if (choice !== undefined) {
        return { value: choice };
    }
    switch (parameter.type) {
        case "integer":
        case "number": {
            const value = Number(text);

            return Number.isFinite(value)
                && (parameter.type === "number" || Number.isInteger(value))
                ? { value }
                : { field: parameter.name, message: `${caption} takes `
                    + `${parameter.type === "integer" ? "a whole number"
                        : "a number"}.` };
        }

        case "boolean": {
            return { value: text === "true" };
        }

        case "object":
        case "array":
        case "any": {
            try {
                const value: unknown = JSON.parse(text);
                const fits = parameter.type === "any"
                    || (parameter.type === "array" && Array.isArray(value))
                    || (parameter.type === "object" && value !== null
                        && typeof value === "object" && !Array.isArray(value));

                return fits ? { value }
                    : { field: parameter.name, message: `${caption} takes `
                        + `a JSON ${parameter.type}.` };
            } catch {
                return { field: parameter.name,
                    message: `${caption} is not valid JSON.` };
            }
        }

        default: {
            // A folder is sent as the picker read it: msm does not trim it.
            return { value: parameter.input === "directory" ? text.trim()
                : text };
        }
    }
};

/**
 * @param extension An extension.
 * @param values Its fields' texts.
 *
 * @returns The options a run sends (an optional one left empty left out,
 *          never null), or the first field's problem.
 */
export const optionsOf = (
    extension: IMsmExtension,
    values: Readonly<Record<string, string>>,
): { options: Record<string, unknown> } | { problem: IExtensionProblem } => {
    const options: Record<string, unknown> = {};
    for (const parameter of extension.parameters) {
        const result = parsed(parameter, values[parameter.name] ?? "");
        if ("message" in result) {
            return { problem: result };
        }
        if ("value" in result) {
            options[parameter.name] = result.value;
        }
    }

    return { options };
};

/**
 * @param extension An extension, which takes `object`.
 * @param item What the wizard was opened on.
 *
 * @returns The object it works on: the item where it is of a kind the
 *          extension takes, else the last run's.
 */
export const initialObject = (
    extension: IMsmExtension,
    item: IExtensionItem,
): IMsmExtensionObject | undefined => {
    if (item.name !== undefined
        && (extension.object?.kinds ?? []).includes(item.kind)) {
        return { kind: item.kind, name: item.name,
            ...(item.kind === "trigger" && item.table !== undefined
                ? { table: item.table } : {}) };
    }

    return extension.last_run?.object ?? undefined;
};

/**
 * @param extension An extension.
 * @param selection What is ticked, for one with `objects`.
 * @param object The object, for one with `object`.
 * @param diagram The diagram it was opened on, with its selected figures.
 *
 * @returns What a run is given: always the whole selection, its kinds
 *          only, or the object; and the diagram, for one with `diagram`;
 *          the problem where there is nothing to run on.
 */
export const selectionOf = (
    extension: IMsmExtension,
    selection: Partial<Record<MsmExtensionKind, string[]>>,
    object: IMsmExtensionObject | undefined,
    diagram?: IMsmExtensionDiagram,
): IMsmExtensionSelection | { problem: IExtensionProblem } => {
    // The diagram goes to one that takes it, where it was opened on one.
    const onDiagram = extension.diagram !== null && diagram !== undefined
        ? { diagram } : {};
    if (extension.object !== null) {
        return object === undefined
            ? { problem: { message: "Pick the object to run it on." } }
            : { object, ...onDiagram };
    }
    if (extension.objects === null) {
        return onDiagram;
    }
    const objects: Partial<Record<MsmExtensionKind, string[]>> = {};
    for (const kind of extension.objects.kinds) {
        objects[kind] = [...selection[kind] ?? []];
    }

    return { objects, ...onDiagram };
};

/**
 * @param removed What a run takes away, by kind.
 *
 * @returns The line saying so before the run; undefined where it takes
 *          nothing away.
 */
export const removalLine = (
    removed: Partial<Record<MsmExtensionKind, string[]>>,
): string | undefined => {
    const total = Object.values(removed).flat().length;
    const parts = EXTENSION_KINDS.flatMap((kind) => {
        const names = removed[kind] ?? [];
        if (names.length === 0) {
            return [];
        }
        const noun = names.length === 1 ? EXTENSION_KIND_SINGULAR[kind] : kind;

        return [`${String(names.length)} ${noun} (${names.join(", ")})`];
    });

    return parts.length === 0 ? undefined
        : `${parts.join(", ")} will lose what the last run generated for `
            + `${total === 1 ? "it" : "them"}.`;
};
