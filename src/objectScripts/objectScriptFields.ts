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

import type { MsmObjectKind } from "../mcp/msmApi.js";
import { OBJECT_TYPE_LABELS } from "../mcp/types.js";
import { escapeString, identifierProblem } from "../sql/queryBuilder.js";

/** The kinds of schema object a script is started from: msm's. */
export type ScriptKind = MsmObjectKind;

/** The kinds, in the tree's order. */
export const SCRIPT_KINDS: readonly ScriptKind[] = ["view", "function",
    "procedure", "sequence", "trigger", "event"];

/** What one object of each kind is called, as a title has it. */
export const SCRIPT_KIND_LABELS: Record<ScriptKind, string>
    = OBJECT_TYPE_LABELS;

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
 * @param form A form.
 * @param language A language picked in it.
 *
 * @returns The templates it offers in that language: the user's are
 *          listed for its first language only, so in another just msm's.
 */
export const templatesFor = (form: INewObjectForm,
    language: string): ITemplateChoice[] => {
    return language === (form.languages[0] ?? "SQL")
        ? form.templates
        : form.templates.filter((choice) => {
            return choice.id === BUILT_IN_TEMPLATE;
        });
};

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
 * What a name of a schema object may not be: see
 * {@link identifierProblem}.
 *
 * @param name A name.
 * @param what What it names, for the message.
 *
 * @returns The problem, or undefined for none.
 */
export const objectNameProblem = (name: string,
    what = "object"): string | undefined => {
    return name === "" ? `The ${what} needs a name.`
        : identifierProblem(name);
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
