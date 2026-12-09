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

import {
    inTreeOrder,
    ROOT_FOLDER,
} from "../connections/connectionFolders.js";
import type { ConnectionManager } from "../connections/connectionManager.js";
import type { CurrentSchemas } from "../connections/currentSchemas.js";
import {
    pageSize,
    stopOnError,
    STOP_ON_ERROR_CONTEXT_KEY,
} from "../connections/settings.js";
import { reportError } from "../errorMessages.js";
import { firstCell, type IMariaDbApi } from "../mcp/types.js";
import {
    captionFor,
    describeStatements,
    ExecutionService,
    type IScriptSource,
    pendingRunRow,
} from "../sql/executionService.js";
import { changesCatalog } from "../sql/catalogChange.js";
import { useSchemaSql } from "../sql/objectStatements.js";
import { quoteIdentifier } from "../sql/queryBuilder.js";
import {
    type ISqlStatement,
    splitStatements,
} from "../sql/splitStatements.js";
import { statementAtOffset } from "../sql/statementAtOffset.js";
import {
    isMariaDbNotebook,
    notebookConnection,
    notebookOf,
    setNotebookConnection,
} from "../notebook/notebookConnection.js";
import { errorText } from "../text.js";
import type { SqlModes } from "../connections/sqlModes.js";
import { AnsiQuotesHighlighter } from "./ansiQuotes.js";
import { isSqlDocument, MARIADB_SQL_LANGUAGE_ID } from "./sqlLanguage.js";
import type {
    IExecutionReport,
    IResultSet,
    IStatementSource,
} from "../webview/protocol.js";
import type {
    IRefreshTarget,
    ResultViewProvider,
    RunInto,
} from "../webview/resultViewProvider.js";

/**
 * The header a generated SQL file carries to record its connection.
 *
 * The in-memory binding is keyed by document URI, and an untitled
 * document's URI changes the moment it is saved, which would silently
 * lose the association. Writing it into the file keeps it across a save,
 * across reopening the file and across sharing it - and leaves it
 * visible, so it can be corrected by editing the line.
 */
export const CONNECTION_HEADER_PREFIX = "-- MariaDB connection:";

/** How far into a file the connection header is looked for. */
const HEADER_SEARCH_LINES = 5;

/**
 * Whether a script may have changed its session's schema: a `USE`, or
 * dropping a schema, which may be the one in use. A plain word match: one
 * read too many is cheap.
 */
const CHANGES_SCHEMA = /\bUSE\b|\bDROP\s+(DATABASE|SCHEMA)\b/i;

/** What the session is asked for its schema after such a script. */
export const SCHEMA_QUERY = "SELECT DATABASE()";

/**
 * Told of a script that has run.
 *
 * @param uri The connection it ran on.
 * @param script The script.
 * @param changedCatalog Whether a statement of it that changes the
 *        catalog - a CREATE, ALTER, DROP or RENAME - succeeded.
 * @param schema The schema the session was in as the script started;
 *        undefined for none, or where the session never opened.
 */
export type ScriptRunListener = (uri: string, script: string,
    changedCatalog: boolean, schema: string | undefined) => void;

/**
 * Builds the header line recording a file's connection.
 *
 * @param uri The connection the file runs on.
 *
 * @returns The header line.
 */
export const buildConnectionHeader = (uri: string): string => {
    return `${CONNECTION_HEADER_PREFIX} ${uri}`;
};

/** The lines a new SQL file's header takes: itself, and a blank one. */
export const HEADER_LINES = 2;

/** What a new SQL file starts with below its header. */
export interface IStartingScript {
    text: string;
    /** Where the cursor goes, in the script: from 0, UTF-16 columns. */
    cursor: { line: number; column: number };
    /** Where the selection from the cursor ends. */
    selectionEnd: { line: number; column: number };
}

/**
 * Reads the connection a file names in its header.
 *
 * @param text The file's contents.
 *
 * @returns The connection URI, or undefined if there is no header.
 */
export const readConnectionHeader = (
    text: string,
): string | undefined => {
    const lines = text.split("\n", HEADER_SEARCH_LINES);
    for (const line of lines) {
        const match = /^\s*--\s*MariaDB connection:\s*(\S.*?)\s*$/i
            .exec(line);
        if (match) {
            return match[1];
        }
    }

    return undefined;
};

/** How a script is run, beyond the connection and the SQL. */
export interface IRunOptions {
    /** What to call the run in the actions. */
    label?: string;
    /** Where the script came from, for the jump links. */
    source?: IScriptSource;
    /**
     * Whether a failing statement ends the run. Left out, the extension
     * setting decides.
     */
    stopOnError?: boolean;
    /**
     * The editor tab the result goes to, rather than the panel's tabs: a
     * maximized result set's key, or the title of a new one.
     */
    into?: RunInto;
}

/** How a script is executed, beyond the connection and the SQL. */
export interface IExecuteOptions {
    /**
     * The run's id, which its rows and result sets are built from; a new
     * one where left out.
     */
    runId?: string;
    /** What to call the run in the actions. */
    label?: string;
    /** Where the script came from, for the jump links. */
    source?: IScriptSource;
    /** Whether a failing statement ends the run. */
    stopOnError: boolean;
    /** Which connection open on the URI it runs on, where already known. */
    connectionLabel?: string;
    /**
     * The script, split by what was known of the sql_mode, where the
     * caller split it already; split again if that turns out wrong.
     */
    statements?: ISqlStatement[];
    /** What `statements` was split by. */
    ansiQuotes?: boolean;
}

/** A script that has run, and what it ran on. */
export interface IExecutedScript {
    report: IExecutionReport;
    connectionId: string;
    service: ExecutionService;
}

/**
 * Binds SQL editors to a connection and runs their contents.
 *
 * Each open .sql document remembers the connection it was last run on;
 * one that has never been run uses the default connection. The choice is
 * shown in the status bar, and can be changed from there or from the
 * editor's toolbar.
 *
 * A cell of a MariaDB Notebook runs on the notebook's connection, which is
 * in its metadata rather than kept here; the status bar shows and changes
 * that one while a notebook is the active editor.
 */
export class SqlEditorBinding implements vscode.Disposable {
    /** Document URI -> the connection chosen for it. */
    readonly #chosen = new Map<string, string>();
    /** Document URI -> its own stop-on-error choice, once made. */
    readonly #stopOnError = new Map<string, boolean>();
    /** Counts the runs, so each one's result sets have their own ids. */
    #runCount = 0;
    /** The stop-on-error state last published to the toolbar, if any. */
    #publishedStopOnError: boolean | undefined;
    readonly #statusItem: vscode.StatusBarItem;
    /** Colours `"..."` as an identifier where ANSI_QUOTES is on. */
    readonly #ansiQuotes: AnsiQuotesHighlighter;
    /** Told when a document is bound to another connection. */
    readonly #bindListeners = new Set<() => void>();
    /** Told when a script has run, whether it succeeded or not. */
    readonly #runListeners = new Set<ScriptRunListener>();
    readonly #disposables: vscode.Disposable[] = [];

    /**
     * @param connections The connections a document can run on.
     * @param resultView Where a run's actions and results are shown.
     * @param log Where failures are noted.
     * @param sqlModes What each connection's sql_mode says about double
     *                 quotes: how a run splits, and what the highlighting
     *                 marks.
     */
    public constructor(
        private readonly connections: ConnectionManager,
        private readonly resultView: ResultViewProvider,
        private readonly log: (message: string) => void,
        private readonly sqlModes: SqlModes,
        private readonly currentSchemas: CurrentSchemas,
    ) {
        this.#statusItem = vscode.window.createStatusBarItem(
            vscode.StatusBarAlignment.Right,
            100,
        );
        this.#disposables.push(this.#statusItem);

        this.#disposables.push(
            vscode.window.onDidChangeActiveTextEditor(() => {
                this.updateStatusBar();
            }),
            vscode.window.onDidChangeActiveNotebookEditor(() => {
                this.updateStatusBar();
            }),
            // Undoing a pick of connection puts the old one back.
            vscode.workspace.onDidChangeNotebookDocument((event) => {
                if (isMariaDbNotebook(event.notebook)
                    && event.metadata !== undefined) {
                    this.#notebookBound();
                }
            }),
            vscode.workspace.onDidCloseTextDocument((document) => {
                this.#chosen.delete(document.uri.toString());
                this.#stopOnError.delete(document.uri.toString());
            }),
        );

        this.#disposables.push({
            dispose: this.connections.onDidChange(() => {
                this.updateStatusBar();
            }),
        });

        this.#ansiQuotes = new AnsiQuotesHighlighter(connections, sqlModes,
            (document) => {
                return this.connectionFor(document);
            });
        this.#disposables.push(this.#ansiQuotes);

        this.updateStatusBar();
    }

    /**
     * The connection a document runs on: the one picked for it, else the
     * one its header names, else the default. A notebook cell's is its
     * notebook's.
     *
     * @param document The document to look up.
     *
     * @returns The connection URI, or undefined if there is no default and
     *          nothing was picked.
     */
    public connectionFor(
        document: vscode.TextDocument,
    ): string | undefined {
        const notebook = notebookOf(document);
        if (notebook !== undefined) {
            return this.notebookConnectionFor(notebook);
        }

        return this.#chosen.get(document.uri.toString())
            // Asked on every change of editor, so only the lines the
            // header can be on are read, not the whole file.
            ?? readConnectionHeader(document.getText(
                new vscode.Range(0, 0, HEADER_SEARCH_LINES, 0)))
            ?? this.connections.defaultConnection;
    }

    /**
     * The connection a MariaDB Notebook runs on: the one its metadata
     * names, else the default.
     *
     * @param notebook The notebook.
     *
     * @returns The connection URI, or undefined if there is no default and
     *          nothing was picked.
     */
    public notebookConnectionFor(
        notebook: vscode.NotebookDocument,
    ): string | undefined {
        return notebookConnection(notebook)
            ?? this.connections.defaultConnection;
    }

    /**
     * Whether the server reads `"..."` in a document as an identifier, as
     * far as is known now - what its statements are split by. The
     * connection's sql_mode, not the highlighting setting: a split has to
     * be what the server makes of the text.
     *
     * @param document The document.
     *
     * @returns True under ANSI_QUOTES; false while it is not known.
     */
    public ansiQuotesFor(document: vscode.TextDocument): boolean {
        const uri = this.connectionFor(document);

        return uri === undefined
            ? false
            : this.sqlModes.known(uri) ?? false;
    }

    /**
     * Whether a failing statement should end a run of this document.
     *
     * The file's own choice once one has been made, and the extension
     * setting until then - so a file starts out doing whatever the
     * setting says and can be switched for the session without changing
     * it for everything else.
     *
     * @param document The document to look up.
     *
     * @returns True to stop at the first failing statement.
     */
    public stopOnErrorFor(document: vscode.TextDocument): boolean {
        return this.#stopOnError.get(document.uri.toString())
            ?? stopOnError();
    }

    /**
     * Flips a document's stop-on-error choice.
     *
     * @param document The document to toggle.
     *
     * @returns What it is now.
     */
    public toggleStopOnError(document: vscode.TextDocument): boolean {
        const next = !this.stopOnErrorFor(document);
        this.#stopOnError.set(document.uri.toString(), next);
        this.updateStatusBar();

        return next;
    }

    /**
     * Pins a document to a connection, without asking.
     *
     * @param document The document to pin.
     * @param uri The connection it should run on.
     *
     * @returns Nothing.
     */
    public bindConnection(
        document: vscode.TextDocument,
        uri: string,
    ): void {
        this.#chosen.set(document.uri.toString(), uri);
        this.updateStatusBar();
        // Another connection may have another sql_mode.
        this.#ansiQuotes.refresh();
        for (const listener of this.#bindListeners) {
            listener();
        }
    }

    /**
     * Listens for scripts that have run, failed ones too: a script that
     * failed part way may still have changed the schema.
     *
     * @param listener Called with the connection, the script, whether
     *        a statement of it that changes the catalog succeeded, and
     *        the schema the script started in.
     *
     * @returns A function that stops listening.
     */
    public onDidRunScript(listener: ScriptRunListener): () => void {
        this.#runListeners.add(listener);

        return () => {
            this.#runListeners.delete(listener);
        };
    }

    /**
     * Listens for a document bound to a connection by hand.
     *
     * @param listener Called after each.
     *
     * @returns A function that stops listening.
     */
    public onDidBindConnection(listener: () => void): () => void {
        this.#bindListeners.add(listener);

        return () => {
            this.#bindListeners.delete(listener);
        };
    }

    /**
     * Opens a new, unsaved SQL file bound to a connection.
     *
     * @param uri The connection the file should run on.
     * @param script What it starts with below the header, and where in it
     *     the cursor and the selection go; left out, it starts empty.
     *
     * @returns The document that was opened.
     */
    public async openSqlEditor(
        uri: string,
        script?: IStartingScript,
    ): Promise<vscode.TextDocument> {
        const header = `${buildConnectionHeader(uri)}\n\n`;
        const document = await vscode.workspace.openTextDocument({
            language: MARIADB_SQL_LANGUAGE_ID,
            content: header + (script?.text ?? ""),
        });

        // The caret goes to the end of the header, on the blank line
        // below it, or where the script says, so the user can start typing
        // straight away. Set as part of showing the document rather than
        // afterwards, so it is never briefly at the top.
        const below = HEADER_LINES;
        const caret = script === undefined
            ? document.positionAt(header.length)
            : new vscode.Position(script.cursor.line + below,
                script.cursor.column);
        const end = script === undefined
            ? caret
            : new vscode.Position(script.selectionEnd.line + below,
                script.selectionEnd.column);
        await vscode.window.showTextDocument(document, {
            selection: new vscode.Selection(caret, end),
        });
        this.bindConnection(document, uri);

        return document;
    }

    /**
     * Shows the status bar entry for the active editor, and hides it for
     * anything that is not SQL.
     *
     * @returns Nothing.
     */
    public updateStatusBar(): void {
        const notebook = vscode.window.activeNotebookEditor?.notebook;
        if (isMariaDbNotebook(notebook)) {
            const uri = this.notebookConnectionFor(notebook);
            this.#statusItem.text = uri === undefined
                ? "$(database) MariaDB: no connection"
                : `$(database) ${uri}`;
            this.#statusItem.command = "mariadb.selectNotebookConnection";
            this.#statusItem.tooltip =
                "The MariaDB connection this notebook runs on";
            this.#statusItem.show();

            return;
        }

        const editor = vscode.window.activeTextEditor;
        if (!editor || !isSqlDocument(editor.document)) {
            this.#statusItem.hide();

            return;
        }

        const uri = this.connectionFor(editor.document);
        this.#statusItem.text = uri === undefined
            ? "$(database) MariaDB: no connection"
            : `$(database) ${uri}`;
        this.#statusItem.command = "mariadb.selectEditorConnection";
        this.#statusItem.tooltip =
            "The MariaDB connection this SQL file runs on";
        this.#statusItem.show();

        // A toolbar button cannot change its own icon, so the two states
        // are two commands and this context key picks which is shown.
        // Published only when it changes: this runs on every change of
        // editor, and the key rarely moves.
        const stopping = this.stopOnErrorFor(editor.document);
        if (stopping !== this.#publishedStopOnError) {
            this.#publishedStopOnError = stopping;
            void vscode.commands.executeCommand(
                "setContext", STOP_ON_ERROR_CONTEXT_KEY, stopping);
        }
    }

    /**
     * Asks the user which connection a document should run on.
     *
     * @param document The document to choose for.
     *
     * @returns The chosen connection, or undefined if the pick was
     *          cancelled.
     */
    public async selectConnection(
        document: vscode.TextDocument,
    ): Promise<string | undefined> {
        const notebook = notebookOf(document);
        if (notebook !== undefined) {
            return this.selectNotebookConnection(notebook);
        }

        const picked = await this.#pickConnection(
            this.connectionFor(document),
            "Select the MariaDB connection for this SQL file");
        if (picked === undefined) {
            return undefined;
        }

        this.#chosen.set(document.uri.toString(), picked);
        this.updateStatusBar();

        return picked;
    }

    /**
     * Asks the user which connection a MariaDB Notebook should run on, and
     * records it in the notebook.
     *
     * @param notebook The notebook to choose for.
     *
     * @returns The chosen connection, or undefined if the pick was
     *          cancelled.
     */
    public async selectNotebookConnection(
        notebook: vscode.NotebookDocument,
    ): Promise<string | undefined> {
        const picked = await this.#pickConnection(
            this.notebookConnectionFor(notebook),
            "Select the MariaDB connection for this notebook");
        if (picked === undefined) {
            return undefined;
        }

        await setNotebookConnection(notebook, picked);
        this.#notebookBound();

        return picked;
    }

    /**
     * Tells everything that follows a document's connection that a
     * notebook's - and so each of its cells' - may have changed.
     *
     * @returns Nothing.
     */
    #notebookBound(): void {
        this.updateStatusBar();
        this.#ansiQuotes.refresh();
        for (const listener of this.#bindListeners) {
            listener();
        }
    }

    /**
     * The quick pick of connections, in the Connections view's order.
     *
     * @param current The connection to show as picked.
     * @param title What the pick is for.
     *
     * @returns The chosen connection, or undefined if the pick was
     *          cancelled or there is nothing to pick from.
     */
    async #pickConnection(
        current: string | undefined,
        title: string,
    ): Promise<string | undefined> {
        const stored = await this.connections.listStoredConnections();
        if (stored.length === 0) {
            // A notification draws no codicon, so the button is named
            // rather than shown; the view it sits in is what is being
            // pointed at.
            void vscode.window.showWarningMessage(
                "No MariaDB connections are configured. Add one with the "
                + "+ button in the MariaDB Connections view.",
            );

            return undefined;
        }

        const defaultUri = this.connections.defaultConnection;

        // In the Connections view's order, each with its folder, so a
        // connection is found where the view has it.
        const picked = await vscode.window.showQuickPick(
            inTreeOrder(stored).map(({ uri, path }) => {
                const tags = [
                    uri === defaultUri ? "default" : "",
                    this.connections.isConnected(uri) ? "connected" : "",
                ].filter(Boolean);
                const folder = path === undefined || path === ROOT_FOLDER
                    ? ""
                    : path;

                return {
                    label: uri,
                    description: [folder, tags.join(", ")].filter(Boolean)
                        .join(" · ") || undefined,
                    picked: uri === current,
                };
            }),
            {
                title,
                matchOnDescription: true,
            },
        );

        return picked?.label;
    }

    /**
     * Runs the active SQL editor's contents, or its selection when there
     * is one, and shows the results in the MariaDB panel.
     *
     * @param editor The editor to run.
     *
     * @returns Nothing.
     */
    public async run(editor: vscode.TextEditor): Promise<void> {
        const wholeFile = editor.selection.isEmpty;
        const script = wholeFile
            ? editor.document.getText()
            : editor.document.getText(editor.selection);
        const baseOffset = wholeFile
            ? 0
            : editor.document.offsetAt(editor.selection.start);

        await this.#runFrom(editor, script, baseOffset,
            wholeFile ? undefined : "the selection");
    }

    /**
     * Runs just the statement the cursor is in.
     *
     * @param editor The editor to run in.
     *
     * @returns Nothing.
     */
    public async runStatementAtCursor(
        editor: vscode.TextEditor,
    ): Promise<void> {
        const offset = editor.document.offsetAt(editor.selection.active);
        const statement = statementAtOffset(
            editor.document.getText(), offset,
            this.ansiQuotesFor(editor.document));

        if (!statement) {
            void vscode.window.showInformationMessage(
                "MariaDB: the cursor is not in a statement.",
            );

            return;
        }

        // Selected as well as run, so it is plain which statement went.
        editor.selection = new vscode.Selection(
            editor.document.positionAt(statement.start),
            editor.document.positionAt(statement.end),
        );

        await this.#runFrom(
            editor, statement.text, statement.start, "1 statement");
    }

    /**
     * Runs a piece of a document, remembering where it came from.
     *
     * @param editor The editor it came from.
     * @param script The SQL to run.
     * @param baseOffset Where the script starts in the document.
     * @param label What to call the run in the actions.
     *
     * @returns Nothing.
     */
    async #runFrom(
        editor: vscode.TextEditor,
        script: string,
        baseOffset: number,
        label?: string,
    ): Promise<void> {
        if (script.trim().length === 0) {
            void vscode.window.showInformationMessage(
                "MariaDB: there is nothing to run.",
            );

            return;
        }

        const uri = this.connectionFor(editor.document)
            ?? await this.selectConnection(editor.document);
        if (uri === undefined) {
            return;
        }

        const { document } = editor;
        await this.runScript(uri, script, {
            label,
            source: {
                uri: document.uri.toString(),
                positionAt: (offsetInScript: number) => {
                    const position = document.positionAt(
                        baseOffset + offsetInScript);

                    return {
                        line: position.line,
                        character: position.character,
                    };
                },
            },
            stopOnError: this.stopOnErrorFor(document),
        });
    }

    /**
     * Puts the cursor on a statement an action row came from.
     *
     * @param source Where the statement is.
     *
     * @returns Nothing.
     */
    public async revealStatement(
        source: IStatementSource,
    ): Promise<void> {
        const document = await vscode.workspace.openTextDocument(
            vscode.Uri.parse(source.uri));
        const position = new vscode.Position(source.line, source.character);

        await vscode.window.showTextDocument(document, {
            selection: new vscode.Range(position, position),
            preserveFocus: false,
        });
    }

    /**
     * Runs a script on a connection and shows what it produced.
     *
     * @param uri The connection to run on.
     * @param script The SQL to run.
     * @param options What to call the run, where it came from, whether a
     *                failing statement ends it and where its result goes.
     *
     * @returns Nothing.
     */
    public async runScript(
        uri: string,
        script: string,
        options: IRunOptions = {},
    ): Promise<void> {
        const { label, source, into } = options;
        // The run is put up before the connection is even opened, which
        // is what the shell may have to be started for, so the actions
        // shows it is under way rather than nothing at all.
        const runId = this.#nextRunId();
        // Split here and handed on, so the row can say what is about to
        // run without the script being split a second time to run it -
        // by what is known of the sql_mode; checked once it is open.
        const ansiQuotes = this.sqlModes.known(uri) ?? false;
        const statements = splitStatements(script, ansiQuotes);
        const what = describeStatements(statements, label);
        // Which connection this will run on has to be known before it is
        // opened, because the row goes up first: the manager answers it
        // from what is open now, and opens that same one below.
        const connectionLabel = this.connections.labelFor(uri);
        const run = pendingRunRow({
            runId,
            connectionUri: uri,
            connectionLabel,
            what,
        });
        await this.resultView.startRun(uri, run, into);

        try {
            const { report, connectionId, service } = await this.executeScript(
                uri, script, {
                    runId,
                    label,
                    source,
                    stopOnError: options.stopOnError ?? stopOnError(),
                    connectionLabel,
                    statements,
                    ansiQuotes,
                });
            await this.resultView.showResults(report, {
                connectionUri: uri,
                connectionId,
                service,
            });
        } catch (error) {
            const message = reportError(
                this.log, error, `run the script on ${uri}`);
            // Shown without an apply context: the failure happened
            // before there was anything editable to write back. It
            // closes off the run that was put up above - same id - so
            // the actions do not keep a run that never ends.
            await this.resultView.showResults({
                connection: uri,
                startedAt: run.time,
                elapsedMs: 0,
                actions: [{
                    ...run,
                    message: `Ran ${what} on ${uri}`,
                    summary: `Execution failed: ${message}`,
                    kind: "error",
                    elapsedMs: 0,
                    children: [{
                        id: `${runId}-error`,
                        time: run.time,
                        connection: uri,
                        connectionLabel,
                        role: "statement",
                        statement: captionFor(script),
                        message,
                        kind: "error",
                    }],
                    jumpToRowId: `${runId}-error`,
                }],
                resultSets: [],
            });
        }
    }

    /**
     * Runs a script on a connection without showing it anywhere: what a
     * run shown in the panel and a notebook cell's run share. Opens the
     * connection, splits by its sql_mode, and afterwards follows a change
     * of schema and tells the run listeners - also where the run failed.
     *
     * @param uri The connection to run on.
     * @param script The SQL to run.
     * @param options The run's id, what to call it, where it came from
     *                and whether a failing statement ends it.
     *
     * @returns The report, and the session and service it ran on.
     *
     * @throws Where the connection could not be opened or the call failed.
     */
    public async executeScript(
        uri: string,
        script: string,
        options: IExecuteOptions,
    ): Promise<IExecutedScript> {
        const connectionLabel = options.connectionLabel
            ?? this.connections.labelFor(uri);

        return this.#onSession(uri, script, false,
            async ({ connectionId, ansiQuotes, api }, changedCatalog) => {
                const statements = options.statements !== undefined
                    && options.ansiQuotes === ansiQuotes
                    ? options.statements
                    : splitStatements(script, ansiQuotes);
                const service = new ExecutionService(api);
                const report = await service.execute({
                    connectionUri: uri,
                    connectionId,
                    connectionLabel,
                    script,
                    statements,
                    runId: options.runId ?? this.#nextRunId(),
                    source: options.source,
                    label: options.label,
                    stopOnError: options.stopOnError,
                    pageSize: pageSize(),
                    ansiQuotes,
                    onSqlMode: (sqlMode) => {
                        this.sqlModes.record(uri, sqlMode);
                    },
                    onCatalogChange: changedCatalog,
                });

                return { report, connectionId, service };
            });
    }

    /**
     * Runs SQL for a script - a notebook's TypeScript cell's `runSql` - and
     * answers its rows: every one, not a page, since a script works on
     * what it asked for. Shown nowhere; the run listeners are told, as for
     * any run, so DDL redraws the Connections view - unless it is quiet.
     *
     * @param uri The connection to run on.
     * @param sql The SQL: one statement or several.
     * @param options Whether the run listeners are left untold: SQL the
     *        extension runs for itself - reading the REST services - is no
     *        run anything follows.
     * @param options.quiet True to leave them untold.
     *
     * @returns The rows of the first result set, an object a row; none
     *          where no statement returned one.
     *
     * @throws What the first failing statement failed with.
     */
    public async queryRows(
        uri: string,
        sql: string,
        { quiet = false }: { quiet?: boolean } = {},
    ): Promise<Array<Record<string, unknown>>> {
        return this.#onSession(uri, sql, quiet,
            async ({ connectionId, ansiQuotes, api }, changedCatalog) => {
                const results = await api.executeScript(connectionId, sql,
                    true, undefined, { ansiQuotes });
                const failed = results.find((result) => {
                    return result.error !== undefined;
                });
                if (failed !== undefined) {
                    throw new Error(failed.error);
                }
                if (changesCatalog(sql)) {
                    changedCatalog();
                }

                return results.find((result) => {
                    return (result.result_sets?.length ?? 0) > 0;
                })?.result_sets?.[0]?.rows ?? [];
            });
    }

    /**
     * What a run and a script's SQL share around the SQL itself: the
     * connection opened and its sql_mode known first; afterwards - also
     * where it failed - a change of schema followed and the run listeners
     * told.
     *
     * @param uri The connection.
     * @param script The SQL, for what it may have changed.
     * @param quiet True to leave the run listeners untold.
     * @param work Runs the SQL on the session; told how to say a statement
     *        that changes the catalog succeeded.
     *
     * @returns What the work came to.
     */
    async #onSession<T>(
        uri: string,
        script: string,
        quiet: boolean,
        work: (
            session: {
                connectionId: string;
                ansiQuotes: boolean;
                api: IMariaDbApi;
            },
            changedCatalog: () => void,
        ) => Promise<T>,
    ): Promise<T> {
        let connectionId: string | undefined;
        let changedCatalog = false;
        // What the script's unqualified names belong to before its USE.
        let schema: string | undefined;
        try {
            connectionId = await this.connections.connect(uri);
            // Read on the first run, known from the last one after that.
            const [ansiQuotes, api] = await Promise.all([
                this.sqlModes.ansiQuotes(uri),
                this.connections.api(),
            ]);
            await this.#enterCurrentSchema(uri, connectionId, api);
            schema = this.currentSchemas.of(uri);

            return await work({ connectionId, ansiQuotes, api }, () => {
                changedCatalog = true;
            });
        } finally {
            // Also after a run that failed part way, past its USE.
            if (connectionId !== undefined && CHANGES_SCHEMA.test(script)) {
                await this.#readSchema(uri, connectionId);
            }
            if (!quiet) {
                for (const listener of this.#runListeners) {
                    listener(uri, script, changedCatalog, schema);
                }
            }
        }
    }

    /**
     * Puts a session into the connection's current schema, where one was
     * picked in the Connections view (or reported by another session)
     * since it was last in it. A `USE` that fails - the schema was dropped
     * elsewhere - is logged, and the schema the session is in is read
     * instead, so the view shows where it really is.
     *
     * @param uri The connection.
     * @param connectionId The session about to run.
     * @param api The server.
     *
     * @returns Nothing.
     */
    async #enterCurrentSchema(
        uri: string,
        connectionId: string,
        api: IMariaDbApi,
    ): Promise<void> {
        const schema = this.currentSchemas.pending(uri, connectionId);
        if (schema === undefined) {
            return;
        }
        try {
            // A statement that failed answers its error rather than
            // throwing it.
            const result = await api.executeSql(connectionId,
                useSchemaSql(schema));
            if (result.error !== undefined) {
                throw new Error(result.error);
            }
            this.currentSchemas.reported(uri, connectionId, schema);
        } catch (error) {
            this.log(`Could not make '${schema}' the current schema on `
                + `${uri}: ${errorText(error)}`);
            await this.#readSchema(uri, connectionId);
        }
    }

    /**
     * Reads the schema a session is in, for the language server, which
     * reads its catalogs on a session of its own.
     *
     * @param uri The connection.
     * @param connectionId The session the script ran on.
     *
     * @returns Nothing; a read that fails is logged.
     */
    async #readSchema(uri: string, connectionId: string): Promise<void> {
        try {
            const api = await this.connections.api();
            const result = await api.executeSql(connectionId, SCHEMA_QUERY);
            if (result.error !== undefined) {
                throw new Error(result.error);
            }
            const value = firstCell(result);
            this.currentSchemas.reported(uri, connectionId,
                typeof value === "string" ? value : null);
        } catch (error) {
            this.log(`Could not read the schema in use on ${uri}: `
                + `${errorText(error)}`);
        }
    }

    /**
     * Re-runs the statement behind a result set, on the connection it was
     * produced by.
     *
     * @param resultSet The result set to reload.
     * @param target The connection it was produced on, and the maximized
     *               tab its new result goes to, if it is in one.
     *
     * @returns Nothing.
     */
    public async refreshResultSet(
        resultSet: IResultSet,
        target: IRefreshTarget,
    ): Promise<void> {
        const uri = target.connectionUri;
        if (uri === undefined || resultSet.statement.trim().length === 0) {
            return;
        }

        await this.runScript(uri, `${resultSet.statement};`, {
            label: "1 statement",
            into: target.into,
        });
    }

    /**
     * Reads every row of a table or view, and shows them in an editor tab
     * of their own titled after it.
     *
     * @param uri The connection it is on.
     * @param schema The schema it is in.
     * @param name The table or view.
     *
     * @returns Nothing.
     */
    public async selectRows(
        uri: string,
        schema: string,
        name: string,
    ): Promise<void> {
        await this.runScript(
            uri,
            `SELECT * FROM ${quoteIdentifier(schema)}.`
            + `${quoteIdentifier(name)};`,
            { label: "1 statement", into: { title: `${schema}.${name}` } },
        );
    }

    /**
     * @returns An id no earlier run has used.
     */
    #nextRunId(): string {
        this.#runCount += 1;

        return `run${this.#runCount}`;
    }

    /**
     * Drops the status bar entry and the listeners.
     *
     * @returns Nothing.
     */
    public dispose(): void {
        for (const disposable of this.#disposables) {
            disposable.dispose();
        }
    }
}
