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
 * The schema editor's panel: one per schema, and one per connection for a
 * new schema, in the editor group below the one the user worked in, as
 * the table editor's.
 */

import * as vscode from "vscode";

import { columnBelowActive } from "../webview/columnBelowActive.js";
import { DialogPanel } from "../webview/dialogPanel.js";
import { buildWebviewHtml } from "../webview/html.js";
import { errorText } from "../text.js";
import type {
    SchemaEditorHostMessage,
    SchemaEditorWebviewMessage,
} from "./schemaEditorProtocol.js";
import {
    charsetsOf,
    collationsOf,
    schemaEditorKey,
    schemaProblems,
    schemaStatements,
    scriptOf,
    type ISchemaEditorData,
    type ISchemaEditorTarget,
    type ISchemaFields,
    withOwn,
} from "./schemaFields.js";

/**
 * @param fields The fields the page sent.
 * @param data What the page was loaded with.
 *
 * @returns Why they are not what the page offers: a character set or
 *          collation the server does not list, which would go into the
 *          statement as it is, or a comment the server keeps none of.
 */
const offeredProblem = (
    fields: ISchemaFields,
    data: ISchemaEditorData,
): string | undefined => {
    const { original } = data;
    const charsets = withOwn(charsetsOf(data.collations),
        original?.charset ?? "");
    if (fields.charset !== "" && !charsets.includes(fields.charset)) {
        return `The server has no character set ${fields.charset}.`;
    }
    const collations = withOwn(collationsOf(data.collations, fields.charset),
        original?.charset === fields.charset ? original.collation : "");
    if (fields.collation !== ""
        && (fields.charset === "" || !collations.includes(fields.collation))) {
        return `The server has no collation ${fields.collation} for the `
            + `character set ${fields.charset}.`;
    }
    if (!data.commentSupported && fields.comment !== (original?.comment ?? "")) {
        return "The server keeps no comment on a schema.";
    }

    return undefined;
};

/** What a schema editor needs of the extension. */
export interface ISchemaEditorHost {
    extensionUri: vscode.Uri;
    /**
     * @returns What the page is loaded with, read from the server for the
     *          schema the editor is of.
     */
    read(): Promise<ISchemaEditorData>;
    /**
     * Runs one statement on the connection. Rejects where it failed.
     *
     * @param sql The statement, without its `;`.
     */
    execute(sql: string): Promise<void>;
    /**
     * An Apply created or changed the schema.
     *
     * @param script The statements it ran, as a script.
     */
    applied(script: string): void;
    log(message: string): void;
}

/** The view type the panel is registered under. */
export const SCHEMA_EDITOR_VIEW_TYPE = "mariadb.schemaEditor";

/**
 * @param target A schema, or a new one.
 *
 * @returns Its editor's title.
 */
const schemaEditorTitle = (target: ISchemaEditorTarget): string => {
    return target.schema === undefined
        ? "New Schema" : `Edit Schema ${target.schema}`;
};

/** One schema's editor. */
export class SchemaEditorPanel
    extends DialogPanel<SchemaEditorHostMessage, SchemaEditorWebviewMessage> {
    static readonly #open = new Map<string, SchemaEditorPanel>();
    /** The editors being opened: asked for again, they are waited for. */
    static readonly #opening = new Map<string, Promise<void>>();

    /** What the page was loaded with: what an Apply is worked out against. */
    #data?: ISchemaEditorData;

    private constructor(
        private readonly target: ISchemaEditorTarget,
        private readonly host: ISchemaEditorHost,
        column: vscode.ViewColumn,
    ) {
        const title = schemaEditorTitle(target);
        super(SCHEMA_EDITOR_VIEW_TYPE, title, host.extensionUri, column);
        this.panel.iconPath = {
            light: vscode.Uri.joinPath(host.extensionUri, "images", "light",
                "schema.svg"),
            dark: vscode.Uri.joinPath(host.extensionUri, "images", "dark",
                "schema.svg"),
        };
        this.panel.webview.html = buildWebviewHtml(this.panel.webview,
            host.extensionUri, "schemaEditor", title);
    }

    /**
     * Opens a schema's editor, or shows the one open.
     *
     * @param target The schema, or a new one.
     * @param host What the editor needs of the extension.
     *
     * @returns Once it is open.
     */
    public static async show(
        target: ISchemaEditorTarget,
        host: ISchemaEditorHost,
    ): Promise<void> {
        const key = schemaEditorKey(target);
        const open = SchemaEditorPanel.#open.get(key);
        if (open !== undefined) {
            open.panel.reveal(open.panel.viewColumn, false);

            return;
        }
        const opening = SchemaEditorPanel.#opening.get(key);
        if (opening !== undefined) {
            return opening;
        }
        const created = (async (): Promise<void> => {
            SchemaEditorPanel.#open.set(key, new SchemaEditorPanel(target,
                host, await SchemaEditorPanel.#column()));
        })().finally(() => { SchemaEditorPanel.#opening.delete(key); });
        SchemaEditorPanel.#opening.set(key, created);

        return created;
    }

    /**
     * @returns Where a new editor goes: beside the schema editors open,
     *          else in the group below the active one.
     */
    static async #column(): Promise<vscode.ViewColumn> {
        for (const editor of SchemaEditorPanel.#open.values()) {
            if (editor.panel.viewColumn !== undefined) {
                return editor.panel.viewColumn;
            }
        }

        return await columnBelowActive();
    }

    /** Closes every editor. Used when the extension shuts down. */
    public static disposeAll(): void {
        for (const editor of [...SchemaEditorPanel.#open.values()]) {
            editor.close();
        }
    }

    protected onDisposed(): void {
        const key = schemaEditorKey(this.target);
        if (SchemaEditorPanel.#open.get(key) === this) {
            SchemaEditorPanel.#open.delete(key);
        }
    }

    protected async onMessage(
        message: SchemaEditorWebviewMessage,
    ): Promise<void> {
        switch (message.type) {
            case "ready": {
                await this.#load();
                break;
            }

            case "apply": {
                await this.#apply(message.fields);
                break;
            }

            default: {
                this.close();
            }
        }
    }

    async #load(): Promise<void> {
        try {
            this.#data = await this.host.read();
            this.post({ type: "load", data: this.#data });
        } catch (error) {
            this.host.log(`Could not read ${this.#what()}: `
                + errorText(error));
            this.post({ type: "loadFailed", message: errorText(error) });
        }
    }

    /**
     * @returns What the editor is of, in a message.
     */
    #what(): string {
        return this.target.schema === undefined
            ? `the server for a new schema on '${this.target.connection}'`
            : `the schema ${this.target.schema} on `
            + `'${this.target.connection}'`;
    }

    /**
     * Creates or changes the schema and closes the editor.
     *
     * @param fields The fields as they are on screen.
     *
     * @returns Nothing.
     */
    async #apply(fields: ISchemaFields): Promise<void> {
        const original = this.#data?.original;
        if (this.#data === undefined
            || (this.target.schema !== undefined && original === undefined)) {
            // The page went busy as it sent the Apply.
            this.post({ type: "busy", busy: false });

            return;
        }
        // Worked out again here, not taken from the page: this is what
        // runs on the server.
        const problem = schemaProblems(fields, original)[0]
            ?? offeredProblem(fields, this.#data);
        if (problem !== undefined) {
            this.post({ type: "applyFailed", message: problem });
            this.post({ type: "busy", busy: false });

            return;
        }
        const statements = schemaStatements(fields, original);
        const schema = original?.name ?? fields.name;
        await this.runBusy(async () => {
            for (const statement of statements) {
                await this.host.execute(statement);
            }
            this.host.log(`${original === undefined ? "Created" : "Changed"} `
                + `the schema ${schema} on '${this.target.connection}'.`);
            if (statements.length > 0) {
                this.host.applied(scriptOf(statements));
            }
        }, {
            message: (text) => {
                return { type: "applyFailed", message: text };
            },
            log: (text) => {
                this.host.log(`Could not ${original === undefined
                    ? "create" : "change"} the schema ${schema} on `
                    + `'${this.target.connection}': ${text}`);
            },
        });
    }
}
