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

/*
 * The New <Object> form of the MariaDB panel, and the templates it fills:
 * pure, shared with the page, so free of `vscode`.
 */

import { escapeString } from "../sql/queryBuilder.js";

/** The kinds of schema object a script is started from, in the tree's order. */
export const SCRIPT_KINDS = ["view", "function", "procedure", "sequence",
    "trigger", "event"] as const;

export type ScriptKind = typeof SCRIPT_KINDS[number];

/** What one object of each kind is called, as a title has it. */
export const SCRIPT_KIND_LABELS: Record<ScriptKind, string> = {
    view: "View",
    function: "Function",
    procedure: "Procedure",
    sequence: "Sequence",
    trigger: "Trigger",
    event: "Event",
};

/** The languages a script can be written in; only SQL so far. */
export const SCRIPT_LANGUAGE_CHOICES = ["SQL"] as const;

/** A template's id within its kind: msm's, or the name of the user's. */
export const BUILT_IN_TEMPLATE = "";

/** A template to pick from in the form. */
export interface ITemplateChoice {
    /** {@link BUILT_IN_TEMPLATE}, or the user's template's name. */
    id: string;
    label: string;
}

/** The New <Object> form as the page shows it. */
export interface INewObjectForm {
    /** Which form: one per kind and schema of a connection. */
    id: string;
    /** The connection it is for. */
    connection: string;
    kind: ScriptKind;
    /** The schema it goes into, where it was given. */
    schema?: string;
    /** The schemas to pick from, where it was not: the first is picked. */
    schemas?: string[];
    /** A trigger's tables to pick from. */
    tables?: string[];
    templates: ITemplateChoice[];
    /** The template picked to start with. */
    template: string;
    /** The languages offered; the field is shown only for more than one. */
    languages: string[];
    /** The statement a view is made of. */
    query?: string;
}

/** What the page sends with Open Editor. */
export interface INewObjectValues {
    name: string;
    schema: string;
    template: string;
    language: string;
    table?: string;
}

/**
 * @param kind A kind.
 * @param fromStatement Whether it is a view made of a statement.
 *
 * @returns The form's tab caption.
 */
export const formCaption = (kind: ScriptKind, fromStatement = false): string => {
    return fromStatement ? "New View from Statement"
        : `New ${SCRIPT_KIND_LABELS[kind]}`;
};

/**
 * @param connection A connection.
 * @param kind A kind.
 * @param schema A schema, or none for a form that picks it.
 *
 * @returns The form's id: asking again for the same reveals it.
 */
export const formIdOf = (connection: string, kind: ScriptKind,
    schema: string | undefined): string => {
    return `form:${kind}:${schema ?? ""}:${connection}`;
};

/**
 * What a name of a schema object may not be: MariaDB's own limits, as msm
 * checks them. A backtick is fine: the script doubles it. A character
 * outside the Basic Multilingual Plane (an emoji) is not: names are kept
 * in utf8mb3, and the script would fail with error 1300.
 *
 * @param name A name.
 * @param what What it names, for the message.
 *
 * @returns The problem, or undefined for none.
 */
export const objectNameProblem = (name: string,
    what = "object"): string | undefined => {
    if (name === "") {
        return `The ${what} needs a name.`;
    }
    if ([...name].length > 64) {
        return "A name has at most 64 characters.";
    }
    if (name.endsWith(" ")) {
        return "A name cannot end with a space.";
    }
    if (name.includes("\0")) {
        return "A name cannot hold a NUL character.";
    }
    if ([...name].some((character) => {
        return character.codePointAt(0)! > 0xFFFF;
    })) {
        return "A name cannot hold a character outside the Basic "
            + "Multilingual Plane, such as an emoji.";
    }

    return undefined;
};

/**
 * The query that finds an object of the kind's namespace by its name:
 * tables, views and sequences share one; a procedure's and a function's
 * are each their own.
 *
 * @param kind A kind.
 * @param schema The schema.
 * @param name The name.
 *
 * @returns A query with a row where the name is taken.
 */
export const takenNameSql = (kind: ScriptKind, schema: string,
    name: string): string => {
    const s = `'${escapeString(schema)}'`;
    const n = `'${escapeString(name)}'`;
    switch (kind) {
        case "view":
        case "sequence": {
            return "SELECT TABLE_TYPE FROM information_schema.TABLES "
                + `WHERE TABLE_SCHEMA = ${s} AND TABLE_NAME = ${n}`;
        }
        case "procedure":
        case "function": {
            return "SELECT ROUTINE_NAME FROM information_schema.ROUTINES "
                + `WHERE ROUTINE_SCHEMA = ${s} AND ROUTINE_NAME = ${n} `
                + `AND ROUTINE_TYPE = '${kind.toUpperCase()}'`;
        }
        case "trigger": {
            return "SELECT TRIGGER_NAME FROM information_schema.TRIGGERS "
                + `WHERE TRIGGER_SCHEMA = ${s} AND TRIGGER_NAME = ${n}`;
        }
        case "event": {
            return "SELECT EVENT_NAME FROM information_schema.EVENTS "
                + `WHERE EVENT_SCHEMA = ${s} AND EVENT_NAME = ${n}`;
        }
    }
};

/**
 * @param schema A schema.
 *
 * @returns The query that lists its base tables, a trigger's choices.
 */
export const triggerTablesSql = (schema: string): string => {
    return "SELECT TABLE_NAME FROM information_schema.TABLES "
        + `WHERE TABLE_SCHEMA = '${escapeString(schema)}' `
        + "AND TABLE_TYPE IN ('BASE TABLE', 'SYSTEM VERSIONED') "
        + "ORDER BY TABLE_NAME";
};

/**
 * @param kind A kind.
 * @param schema The schema.
 * @param name The name taken.
 *
 * @returns What the form says of a name taken.
 */
export const takenNameProblem = (kind: ScriptKind, schema: string,
    name: string): string => {
    const shared = kind === "view" || kind === "sequence"
        ? "a table, view or sequence" : `a ${kind}`;

    return `Schema ${schema} already has ${shared} named ${name}.`;
};

/**
 * Where a script's place is in the editor, with the connection's header
 * and a blank line above it.
 *
 * @param place A place in the script, from 0.
 * @param place.line Its line.
 * @param place.column Its column.
 * @param headerLines The lines above the script.
 *
 * @returns The place in the editor.
 */
export const placeBelowHeader = (place: { line: number; column: number },
    headerLines: number): { line: number; column: number } => {
    return { line: place.line + headerLines, column: place.column };
};
