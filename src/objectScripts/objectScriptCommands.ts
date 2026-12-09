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

import * as vscode from "vscode";

import { reportError } from "../errorMessages.js";
import type {
    IObjectScript,
    IObjectScriptRequest,
} from "../mcp/msmApi.js";
import { fieldOf } from "../mcp/types.js";
import { statementAtOffset } from "../sql/statementAtOffset.js";
import { stripLiteralsAndComments } from "../sql/statementTarget.js";
import type { IObjectGroupNode } from "../tree/connectionsModel.js";
import {
    BUILT_IN_TEMPLATE,
    formIdOf,
    objectNameProblem,
    SCRIPT_KINDS,
    takenNameProblem,
    takenNameSql,
    triggerTablesSql,
    type INewObjectForm,
    type INewObjectValues,
    type ScriptKind,
} from "./objectScriptFields.js";
import { templateChoices, type BuiltInTemplates } from "./objectTemplatesView.js";
import type { ScriptTemplateStore } from "./scriptTemplates.js";

/** Add <Kind>... on the Connections view's group rows, by kind. */
export const ADD_OBJECT_COMMANDS: Record<ScriptKind, string> = {
    view: "mariadb.addView",
    function: "mariadb.addFunction",
    procedure: "mariadb.addProcedure",
    sequence: "mariadb.addSequence",
    trigger: "mariadb.addTrigger",
    event: "mariadb.addEvent",
};

/** Create View from Statement... in SQL editors and notebook cells. */
export const CREATE_VIEW_FROM_STATEMENT_COMMAND
    = "mariadb.createViewFromStatement";

/** The schemas a view made of a statement is not offered to go into. */
const SYSTEM_SCHEMAS = new Set(["information_schema", "performance_schema",
    "mysql", "sys"]);

/** Where the last template picked of each kind is kept. */
const LAST_TEMPLATE_KEY = "mariadb.objectScripts.lastTemplate";

/** A row of a result set, its columns by name. */
type Row = Record<string, unknown>;

/** What the commands need of the extension. */
export interface IObjectScriptHost {
    /** Opens a New <Object> form as a tab of the MariaDB panel. */
    openForm(form: INewObjectForm,
        submit: (values: INewObjectValues) => Promise<void>): Promise<void>;
    store: ScriptTemplateStore;
    builtIns: BuiltInTemplates;
    /** msm's script, refused by a shell without the tool. */
    getObjectScript(request: IObjectScriptRequest): Promise<IObjectScript>;
    /** Runs a query on a connection's UI session. */
    query(uri: string, sql: string): Promise<Row[]>;
    /** The connection a document runs on. */
    connectionFor(document: vscode.TextDocument): string | undefined;
    /** Whether a document's connection reads `"..."` as an identifier. */
    ansiQuotesFor(document: vscode.TextDocument): boolean;
    /** A connection's current schema, where it has one. */
    currentSchema(uri: string): string | undefined;
    /** Opens a new SQL editor on a connection with the script. */
    openEditor(uri: string, script: IObjectScript): Promise<void>;
    /** Where the last template picked of each kind is kept. */
    memento: vscode.Memento;
    log(message: string): void;
}

/**
 * @param statement A statement.
 *
 * @returns Whether it reads rows, so a view can be made of it.
 */
export const isQuery = (statement: string): boolean => {
    return /^[\s(]*(select|with|values|table)\b/i.test(
        stripLiteralsAndComments(statement));
};

/**
 * @param editor An editor.
 * @param ansiQuotes Whether `"..."` is an identifier there.
 *
 * @returns The statement a view is to be made of: the one selected, else
 *          the one the cursor is in.
 */
export const statementOf = (editor: vscode.TextEditor,
    ansiQuotes: boolean): string | undefined => {
    const { document, selection } = editor;
    if (!selection.isEmpty) {
        const text = document.getText(selection).trim();

        return text === "" ? undefined : text;
    }

    return statementAtOffset(document.getText(),
        document.offsetAt(selection.active), ansiQuotes)?.text.trim();
};

/** The New <Object> commands. */
export class ObjectScriptCommands {
    public constructor(private readonly host: IObjectScriptHost) { }

    /**
     * @returns The registrations, for the extension to dispose.
     */
    public register(): vscode.Disposable[] {
        return [
            ...SCRIPT_KINDS.map((kind) => {
                return vscode.commands.registerCommand(
                    ADD_OBJECT_COMMANDS[kind], async (row?: unknown) => {
                        const group = row as IObjectGroupNode | undefined;
                        // Only on a group row of its kind: nothing to pick
                        // the schema from otherwise.
                        if (group?.kind !== "objectGroup"
                            || group.objectType !== kind) {
                            return;
                        }
                        try {
                            await this.add(group.uri, kind, group.schema);
                        } catch (error) {
                            reportError(this.host.log, error,
                                `start a new ${kind}`);
                        }
                    });
            }),
            vscode.commands.registerCommand(
                CREATE_VIEW_FROM_STATEMENT_COMMAND, async () => {
                    try {
                        await this.createViewFromStatement();
                    } catch (error) {
                        reportError(this.host.log, error,
                            "make a view of the statement");
                    }
                }),
        ];
    }

    /**
     * Opens the New <Kind> form for a schema of a connection.
     *
     * @param uri The connection.
     * @param kind What is added.
     * @param schema The schema it goes into.
     */
    public async add(uri: string, kind: ScriptKind,
        schema: string): Promise<void> {
        const tables = kind === "trigger"
            ? (await this.host.query(uri, triggerTablesSql(schema)))
                .map((row) => { return String(fieldOf(row, "TABLE_NAME")); })
            : undefined;
        await this.#open({
            connection: uri, kind, schema,
            ...tables === undefined ? {} : { tables },
        });
    }

    /**
     * Opens the New View from Statement form, with the statement selected
     * in the active editor or the one its cursor is in.
     */
    public async createViewFromStatement(): Promise<void> {
        const editor = vscode.window.activeTextEditor;
        if (editor === undefined) {
            throw new Error("There is no SQL editor to take the statement "
                + "from.");
        }
        const uri = this.host.connectionFor(editor.document);
        if (uri === undefined) {
            throw new Error("The editor has no connection: pick one for it "
                + "first.");
        }
        const query = statementOf(editor,
            this.host.ansiQuotesFor(editor.document));
        if (query === undefined) {
            throw new Error("There is no statement at the cursor.");
        }
        if (!isQuery(query)) {
            throw new Error("Only a query (SELECT, WITH, VALUES or TABLE) "
                + "can be made into a view.");
        }

        const names = (await this.host.query(uri, "SELECT SCHEMA_NAME FROM "
            + "information_schema.SCHEMATA ORDER BY SCHEMA_NAME"))
            .map((row) => { return String(fieldOf(row, "SCHEMA_NAME")); })
            .filter((name) => { return !SYSTEM_SCHEMAS.has(name.toLowerCase()); });
        if (names.length === 0) {
            throw new Error("The server has no schema for the view to go "
                + "into.");
        }
        // The current schema first: it is the one the statement reads from.
        const current = this.host.currentSchema(uri);
        const schemas = current !== undefined && names.includes(current)
            ? [current, ...names.filter((name) => { return name !== current; })]
            : names;
        await this.#open({ connection: uri, kind: "view", schemas, query });
    }

    /**
     * Opens a form in the panel.
     *
     * @param what Its connection, kind and what it is filled with.
     */
    async #open(what: Omit<INewObjectForm,
        "id" | "templates" | "template" | "languages">): Promise<void> {
        const { kind } = what;
        // msm's templates first: a shell without the tool says so here,
        // before a form is opened that could not be used.
        const languages = await this.host.builtIns.languagesOf(kind);
        const language = languages[0] ?? "SQL";
        const templates = await templateChoices(kind, language,
            this.host.store);
        const last = this.host.memento.get<Record<string, string>>(
            LAST_TEMPLATE_KEY)?.[kind];
        const template = templates.some((choice) => {
            return choice.id === last;
        }) ? last! : BUILT_IN_TEMPLATE;
        // A view of a statement is a form of its own: its statement is
        // not another view's.
        const id = what.query === undefined
            ? formIdOf(what.connection, kind, what.schema)
            : `${formIdOf(what.connection, kind, undefined)}:${
                String(Date.now())}`;

        await this.host.openForm({ ...what, id, templates, template, languages },
            async (values) => {
                await this.#submit({ ...what, id, templates, template,
                    languages }, values);
            });
    }

    /**
     * Open Editor: checks the name, has msm fill the template and opens
     * the script.
     *
     * @param form The form.
     * @param values What it was filled in with.
     */
    async #submit(form: INewObjectForm,
        values: INewObjectValues): Promise<void> {
        const { kind } = form;
        const schema = form.schema ?? values.schema;
        const problem = objectNameProblem(values.name, kind);
        if (problem !== undefined) {
            throw new Error(problem);
        }
        if (form.schemas !== undefined && !form.schemas.includes(schema)) {
            throw new Error(`${schema} is no schema of the form's.`);
        }
        if (kind === "trigger" && !(form.tables ?? []).includes(
            values.table ?? "")) {
            throw new Error("Pick the table the trigger is on.");
        }
        // CREATE OR REPLACE would replace it unasked.
        const taken = await this.host.query(form.connection,
            takenNameSql(kind, schema, values.name));
        if (taken.length > 0) {
            throw new Error(takenNameProblem(kind, schema, values.name));
        }

        const own = values.template === BUILT_IN_TEMPLATE
            ? undefined
            : await this.host.store.read({ kind, language: values.language,
                name: values.template });
        const script = await this.host.getObjectScript({
            kind,
            schema,
            name: values.name,
            ...values.language === "SQL" ? {} : { language:
                values.language as IObjectScriptRequest["language"] },
            ...kind === "trigger" ? { table: values.table } : {},
            ...form.query === undefined ? {} : { query: form.query },
            ...own === undefined ? {} : { template: own },
        });

        const last = this.host.memento.get<Record<string, string>>(
            LAST_TEMPLATE_KEY) ?? {};
        await this.host.memento.update(LAST_TEMPLATE_KEY,
            { ...last, [kind]: values.template });
        await this.host.openEditor(form.connection, script);
    }
}
