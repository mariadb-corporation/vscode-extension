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
 * A schema's rows, below and including the schema: its Diagrams folder and
 * diagrams, a folder per object type and the objects in it. Two trees draw
 * them: the Connections view, from a live database (a node carries the
 * connection's `uri`), and the MSM Projects view, from a project's
 * development script as msm's schema snapshot has it (a node carries the
 * `projectPath`). What differs is where the objects are read and which
 * menus a row gets, so each tree passes the start of the rows' context
 * values: `mariadb` (`mariadbObject.table`) or `mariadbMsm`
 * (`mariadbMsmObject.table`).
 */

import * as vscode from "vscode";

import {
    OBJECT_GROUP_LABELS,
    OBJECT_TYPE_LABELS,
    type IObjectInfo,
    type ObjectType,
} from "../mcp/types.js";
import type { ISchemaObjects } from "../modeler/modelFormat.js";
import { counted } from "../text.js";
import {
    schemaObjectUri,
    type DiagramObjectRef,
    type ISchemaObjectRef,
    type SchemaObjectPlace,
} from "../modeler/modelerProtocol.js";

/** Resolves an icon name to the light and dark files to show for it. */
export type IconResolver = (name: string) => {
    light: vscode.Uri;
    dark: vscode.Uri;
};

/**
 * Builds an icon resolver over the extension's `images` folder, which holds
 * a `light` and a `dark` variant of every icon.
 *
 * @param extensionUri The root of the installed extension.
 *
 * @returns The resolver.
 */
export const createIconResolver = (
    extensionUri: vscode.Uri,
): IconResolver => {
    return (name: string) => {
        return {
            light: vscode.Uri.joinPath(extensionUri, "images", "light", name),
            dark: vscode.Uri.joinPath(extensionUri, "images", "dark", name),
        };
    };
};

export { OBJECT_GROUP_LABELS, OBJECT_TYPE_LABELS };

/** The icon shown for a group of objects of one type. */
export const GROUP_ICONS: Record<ObjectType, string | vscode.ThemeIcon> = {
    table: "schemaTables.svg",
    view: "schemaViews.svg",
    function: "schemaFunctions.svg",
    procedure: "schemaProcedures.svg",
    sequence: "schemaSequence.svg",
    trigger: "schemaTableTriggers.svg",
    event: "schemaEvents.svg",
};

/** The icon shown for a single object. */
export const OBJECT_ICONS: Record<ObjectType, string | vscode.ThemeIcon> = {
    table: "schemaTable.svg",
    view: "schemaView.svg",
    function: "schemaFunction.svg",
    procedure: "schemaProcedure.svg",
    sequence: "schemaSequence.svg",
    trigger: "schemaTableTrigger.svg",
    event: "schemaEvent.svg",
};

/** The icon of a Diagrams folder. */
const DIAGRAMS_ICON = "schemaDiagrams.svg";

/** The icon of a diagram. */
const DIAGRAM_ICON = "schemaDiagram.svg";

/**
 * The start of a schema row's context value, naming the tree it is in:
 * the menus of one tree are not offered on the other's rows.
 */
export type SchemaRowPrefix = "mariadb" | "mariadbMsm" | "mariadbMsmRef";

/**
 * @param prefix The tree's start of the rows' context values.
 * @param current Whether it is the connection's current schema.
 * @param system Whether it is one of the server's own.
 *
 * @returns A schema row's context value.
 */
export const schemaContextValue = (
    prefix: SchemaRowPrefix,
    current = false,
    system = false,
): string => {
    return `${prefix}Schema${current ? ".current" : ""}${
        system ? ".system" : ""}`;
};

/**
 * @param prefix The tree's start of the rows' context values.
 *
 * @returns A diagram row's context value.
 */
export const diagramContextValue = (prefix: SchemaRowPrefix): string => {
    return `${prefix}Diagram`;
};

/**
 * @param prefix The tree's start of the rows' context values.
 * @param objectType The object's type.
 *
 * @returns An object row's context value.
 */
export const objectContextValue = (
    prefix: SchemaRowPrefix,
    objectType: string,
): string => {
    return `${prefix}Object.${objectType}`;
};

/**
 * What every schema row is drawn from, wherever it lives. A tree's nodes
 * add where that is (`uri` or `projectPath`).
 */
export interface ISchemaRow {
    kind: "schema";
    schema: string;
    /** What `db.list_schemas` says the schema is; left unsaid if a user's. */
    schemaType?: string;
    comment?: string;
    /** Whether it is its connection's current schema. */
    current?: boolean;
}

export interface IObjectGroupRow {
    kind: "objectGroup";
    schema: string;
    objectType: ObjectType;
    /** Set in a system schema, where nothing is added. */
    system?: true;
}

export interface IObjectRow {
    kind: "object";
    schema: string;
    objectType: ObjectType;
    name: string;
    comment?: string;
}

export interface IDiagramsRow {
    kind: "diagrams";
    schema?: string;
}

export interface IDiagramEntryRow {
    kind: "diagram";
    name: string;
    /** How many figures it has, where the tree knows. */
    figures?: number;
}

/**
 * @param place Where the schema is: `{ uri }` or `{ projectPath }`.
 * @param schema The schema.
 * @param objectTypes Its folders, in the order shown.
 *
 * @returns A folder node per object type.
 */
export const objectGroupsOf = <P extends object>(
    place: P,
    schema: string,
    objectTypes: readonly ObjectType[],
): (P & IObjectGroupRow)[] => {
    return objectTypes.map((objectType) => {
        return { ...place, kind: "objectGroup", schema, objectType };
    });
};

/**
 * @param group The folder.
 * @param objects What is in it.
 * @param place Where the schema is, as the folder carries it.
 *
 * @returns An object node per object.
 */
export const objectsOf = <P extends object>(
    place: P,
    group: IObjectGroupRow,
    objects: readonly IObjectInfo[],
): (P & IObjectRow)[] => {
    return objects.map((object) => {
        return {
            ...place,
            kind: "object",
            schema: group.schema,
            objectType: group.objectType,
            name: object.name,
            comment: object.comment,
        };
    });
};

/**
 * @param definition msm's schema snapshot of a project's script.
 * @param objectType The objects wanted.
 *
 * @returns Them as `db.list_objects` lists a live schema's: by name, a
 *          table with its comment. A routine without a kind is taken for a
 *          procedure.
 */
export const outlineObjects = (
    definition: ISchemaObjects,
    objectType: ObjectType,
): IObjectInfo[] => {
    const listed: IObjectInfo[] = (() => {
        switch (objectType) {
            case "table": {
                return definition.tables.map((table) => {
                    const comment = table.options?.comment;

                    return typeof comment === "string" && comment !== ""
                        ? { name: table.name, comment }
                        : { name: table.name };
                });
            }

            case "view": {
                return (definition.views ?? []).map((view) => {
                    return { name: view.name };
                });
            }

            case "function":
            case "procedure": {
                return (definition.routines ?? []).filter((routine) => {
                    return (routine.kind ?? "procedure") === objectType;
                }).map((routine) => { return { name: routine.name }; });
            }

            case "trigger": {
                return (definition.triggers ?? []).map((trigger) => {
                    return { name: trigger.name };
                });
            }

            case "event": {
                return (definition.events ?? []).map((event) => {
                    return event.comment
                        ? { name: event.name, comment: event.comment }
                        : { name: event.name };
                });
            }

            default: {
                return (definition.sequences ?? []).map((sequence) => {
                    return { name: sequence.name };
                });
            }
        }
    })();

    return listed.sort((a, b) => {
        return a.name.localeCompare(b.name, undefined,
            { sensitivity: "base" });
    });
};

/**
 * Places the tables, views and routines run on on the open diagram of
 * their schema: what dragging them there does.
 */
export const ADD_TO_DIAGRAM_COMMAND = "mariadb.addToDiagram";

/**
 * @param objects What rows dragged show, with where each one's schema is.
 *
 * @returns Their `text/uri-list`, which a diagram places where they are
 *          dropped; nothing where there is none.
 */
export const objectUriList = (
    objects: ReadonlyArray<{ place: SchemaObjectPlace; ref: DiagramObjectRef }>,
): string | undefined => {
    const uris = objects.map(({ place, ref }) => {
        return schemaObjectUri(place, ref);
    });

    return uris.length === 0 ? undefined : uris.join("\r\n");
};

/**
 * The objects of the last drag from a tree, for a diagram: Electron refuses
 * a drop from the workbench into a webview (a cross-site frame), so the
 * page asks for them as the pointer comes back after the drag
 * (`pointerArrived`), or on a drop, should one ever reach it (`treeDrop`).
 */
export class DraggedObjects {
    #uriList: string | undefined;
    #at = 0;

    /**
     * @param maxAgeMs How long a drag's objects are kept: a drag that
     *                 ended elsewhere must not be placed by a later drop.
     * @param now The clock.
     */
    public constructor(
        private readonly maxAgeMs = 15_000,
        private readonly now: () => number = Date.now,
    ) {}

    /**
     * Keeps a drag's objects; a drag without any forgets the last ones.
     *
     * @param uriList What `objectUriList` made of the rows dragged.
     */
    public remember(uriList: string | undefined): void {
        this.#uriList = uriList;
        this.#at = this.now();
    }

    /**
     * @returns The objects of the last drag, once: nothing where it had
     *          none or is too old.
     */
    public take(): string | undefined {
        const uriList = this.#uriList;
        this.#uriList = undefined;

        return uriList !== undefined && this.now() - this.#at <= this.maxAgeMs
            ? uriList : undefined;
    }
}

/** The one both trees' drags go into. */
export const draggedObjects = new DraggedObjects();

/**
 * @param row A row of an object: of a schema an MSM project references
 *            where it has a `reference`.
 *
 * @returns The object, with that schema where it is one.
 */
export const objectRefOf = (
    row: IObjectRow & { reference?: string },
): ISchemaObjectRef => {
    return { type: row.objectType, name: row.name,
        ...(row.reference === undefined ? {} : { schema: row.reference }) };
};

/**
 * @param objects A schema's objects.
 * @param objectType A type.
 *
 * @returns Whether it has any of that type: what `outlineObjects` would
 *          list, without listing them.
 */
export const hasObjects = (
    objects: ISchemaObjects,
    objectType: ObjectType,
): boolean => {
    switch (objectType) {
        case "table": {
            return objects.tables.length > 0;
        }

        case "view": {
            return (objects.views ?? []).length > 0;
        }

        case "function":
        case "procedure": {
            return (objects.routines ?? []).some((routine) => {
                return (routine.kind ?? "procedure") === objectType;
            });
        }

        case "trigger": {
            return (objects.triggers ?? []).length > 0;
        }

        case "event": {
            return (objects.events ?? []).length > 0;
        }

        default: {
            return (objects.sequences ?? []).length > 0;
        }
    }
};

/**
 * What a schema's own rows are called before a tree's prefix, and the
 * user's schemas' type, which is not shown.
 */
export const USER_SCHEMA = "User Schema";

/**
 * @param type A schema's type, as `db.list_schemas` gives it.
 *
 * @returns Whether it is one of the server's own schemas (`mysql`,
 *          `information_schema`, `performance_schema`, `sys`), which the
 *          schema editor does not edit: an ALTER of it fails.
 */
export const isSystemSchemaType = (type: string | undefined): boolean => {
    return type !== undefined && type !== USER_SCHEMA;
};

/** A row of a schema's subtree. */
export class SchemaSubtreeItem<T> extends vscode.TreeItem {
    public constructor(
        public readonly node: T,
        label: string,
        icon: string | vscode.ThemeIcon,
        hasChildren: boolean,
        resolveIcon: IconResolver,
    ) {
        super(label, hasChildren
            ? vscode.TreeItemCollapsibleState.Collapsed
            : vscode.TreeItemCollapsibleState.None);
        this.iconPath = typeof icon === "string" ? resolveIcon(icon) : icon;
    }
}

/** A schema. */
export class SchemaTreeItem<T extends ISchemaRow>
    extends SchemaSubtreeItem<T> {

    public constructor(node: T, resolveIcon: IconResolver,
        prefix: SchemaRowPrefix = "mariadb") {
        const current = node.current === true;
        super(node, node.schema, current ? "schemaCurrent.svg" : "schema.svg",
            true, resolveIcon);
        // `.current` keeps Set As Current Schema off the one that is,
        // `.system` Edit Schema off the server's own.
        const type = node.schemaType;
        this.contextValue = schemaContextValue(prefix, current,
            isSystemSchemaType(type));

        // Only a system schema says what it is: a column of "User Schema"
        // down the tree is what the user came for and tells them nothing.
        this.description = type === undefined || type === USER_SCHEMA
            ? undefined : type;
        const tooltip = node.comment
            || (type === undefined ? node.schema : `${node.schema} (${type})`);
        this.tooltip = current
            ? `${tooltip}\nThe current schema: the one SQL editors run in`
            : tooltip;
    }
}

/** The folder of a schema's diagrams, first among its children. */
export class DiagramsTreeItem<T extends IDiagramsRow>
    extends SchemaSubtreeItem<T> {

    public constructor(node: T, resolveIcon: IconResolver,
        prefix: SchemaRowPrefix, tooltip: string) {
        super(node, "Diagrams", DIAGRAMS_ICON, true, resolveIcon);
        this.contextValue = `${prefix}Diagrams`;
        this.tooltip = tooltip;
    }
}

/**
 * A diagram. Opened by its inline button, its menu, or a double-click:
 * VS Code has no double-click on tree rows, so every click runs a command
 * that opens on the second within a moment.
 */
export class DiagramTreeItem<T extends IDiagramEntryRow>
    extends SchemaSubtreeItem<T> {

    public constructor(node: T, resolveIcon: IconResolver,
        prefix: SchemaRowPrefix, clickCommand: string) {
        super(node, node.name, DIAGRAM_ICON, false, resolveIcon);
        this.contextValue = diagramContextValue(prefix);
        if (node.figures !== undefined) {
            this.description = counted(node.figures, "figure");
        }
        this.command = {
            command: clickCommand,
            title: "Open Diagram",
            arguments: [node],
        };
    }
}

/** The folder holding all objects of one type in a schema. */
export class ObjectGroupTreeItem<T extends IObjectGroupRow>
    extends SchemaSubtreeItem<T> {

    public constructor(node: T, resolveIcon: IconResolver,
        prefix: SchemaRowPrefix = "mariadb") {
        super(node, OBJECT_GROUP_LABELS[node.objectType],
            GROUP_ICONS[node.objectType], true, resolveIcon);
        // `.system` keeps the Add items off the server's own schemas.
        this.contextValue = `${prefix}ObjectGroup.${node.objectType}${
            node.system === true ? ".system" : ""}`;
    }
}

/** A single database object. */
export class ObjectTreeItem<T extends IObjectRow>
    extends SchemaSubtreeItem<T> {

    public constructor(node: T, resolveIcon: IconResolver,
        prefix: SchemaRowPrefix = "mariadb") {
        super(node, node.name, OBJECT_ICONS[node.objectType], false,
            resolveIcon);
        this.contextValue = objectContextValue(prefix, node.objectType);
        this.tooltip = node.comment || undefined;
    }
}
