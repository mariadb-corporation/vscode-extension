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

import { randomUUID } from "node:crypto";

import * as vscode from "vscode";

import { stopOnError } from "../connections/settings.js";
import type { SqlEditorBinding } from "../editor/sqlEditorBinding.js";
import { MARIADB_SQL_LANGUAGE_ID } from "../editor/sqlLanguage.js";
import { TYPESCRIPT_LANGUAGE_ID } from "./languageDetection.js";
import type { LanguageSwitcher } from "./languageSwitcher.js";
import {
    NOTEBOOK_TYPE,
    outputsOf,
    STDERR_MIME,
    STDOUT_MIME,
    succeeded,
} from "./notebookFormat.js";
import { GRAPH_MIME } from "./notebookProtocol.js";
import { notebookOf } from "./notebookConnection.js";
import type { NotebookResults } from "./notebookResults.js";
import { LoginDialogs, type LoginDialogShow } from "./loginDialog.js";
import type { NotebookSdk } from "./notebookSdk.js";
import { toCellOutput } from "./notebookSerializer.js";
import {
    REST_DIALOG_CALLS,
    type INotebookSdk,
    type PrintedValue,
    type RestDialogCall,
} from "./scriptProtocol.js";
import type { ScriptRunner } from "./scriptRunner.js";
import { errorText } from "../text.js";

const encoder = new TextEncoder();

/** What a cell is told where it needs a connection and there is none. */
const NO_CONNECTION = "No connection: pick one for the notebook with Select "
    + "Connection in its toolbar.";

/** The controller's id: the one kernel a MariaDB Notebook has. */
export const NOTEBOOK_CONTROLLER_ID = "mariadb-notebook-kernel";

/**
 * @param value What a cell passed.
 *
 * @returns It, where it is text.
 */
const text = (value: unknown): string | undefined => {
    return typeof value === "string" ? value : undefined;
};

/**
 * The dialogs a TypeScript cell's REST SDK opens: the login, and the REST
 * Service dialogs of the notebook's connection.
 */
export interface INotebookDialogs {
    /** Shows the login dialog of `mrsAuthenticate`. */
    showLogin: LoginDialogShow;
    /**
     * Opens one of the REST Service dialogs, as the SDK's generated code
     * asks: once it is up, not once it is saved.
     *
     * @param uri The notebook's connection.
     * @param dialog The old runtime's function that asked for it.
     * @param id The service, schema or object it is for; none to add a
     *           service.
     * @param directory The folder a content set is made of, if given.
     */
    openRestDialog(
        uri: string,
        dialog: RestDialogCall,
        id?: string,
        directory?: string,
    ): Promise<void>;
}

/**
 * Runs the cells of a MariaDB Notebook on the notebook's connection, one
 * after the other, and puts what each produced under it: what the
 * statements said as text, errors in red, and the result sets as the
 * MariaDB panel shows them - a tab each, with their toolbar - kept live
 * by `NotebookResults`.
 *
 * A SQL cell runs as a script, the way a SQL file does: every statement in
 * it, stopping at the first that fails where stop-on-error is set. Nothing
 * of it goes to the MariaDB panel. A TypeScript cell runs in its
 * notebook's worker (`ScriptRunner`), what it prints - text, JSON, graphs
 * - shown as it prints it; Interrupt ends that worker.
 */
export class NotebookController implements vscode.Disposable {
    readonly #controller: vscode.NotebookController;
    /** Counts the runs, so each cell's run has an order number. */
    #executionOrder = 0;
    /** Lets go of a closed notebook's worker. */
    readonly #closing: vscode.Disposable;
    /** Builds the REST SDK once a cell becomes TypeScript. */
    readonly #typescriptCells: vscode.Disposable;
    /** Notebook -> the run of its cells under way, which the next waits for. */
    readonly #running = new Map<string, Promise<void>>();
    /** Notebook -> how often it was interrupted: what waited is let go of. */
    readonly #interruptions = new Map<string, number>();
    /**
     * The connections whose SDK could not be built ahead of a run: only a
     * run tries again, not every TypeScript cell opened.
     */
    readonly #unprepared = new Set<string>();

    /**
     * @param editors Which connection a notebook runs on, and running a
     *                script on it.
     * @param results Where a run's result sets are kept for their view.
     * @param scripts Runs the TypeScript cells.
     * @param sdks The REST client SDK a TypeScript cell runs with.
     * @param languages Settles a cell's language before it runs, where it
     *                  was run before typing paused.
     * @param log Where failures are noted.
     * @param dialogs The dialogs the REST SDK opens.
     */
    public constructor(
        private readonly editors: SqlEditorBinding,
        private readonly results: NotebookResults,
        private readonly scripts: ScriptRunner,
        private readonly sdks: NotebookSdk,
        private readonly languages: LanguageSwitcher,
        private readonly log: (message: string) => void,
        private readonly dialogs: INotebookDialogs,
    ) {
        this.#controller = vscode.notebooks.createNotebookController(
            NOTEBOOK_CONTROLLER_ID, NOTEBOOK_TYPE, "MariaDB");
        this.#controller.supportedLanguages = [
            MARIADB_SQL_LANGUAGE_ID,
            TYPESCRIPT_LANGUAGE_ID,
        ];
        this.#controller.supportsExecutionOrder = true;
        this.#controller.description =
            "Runs SQL and TypeScript on the notebook's connection";
        this.#controller.executeHandler = (cells, notebook) => {
            return this.#queue(cells, notebook);
        };
        this.#controller.interruptHandler = (notebook) => {
            const key = notebook.uri.toString();
            this.#interruptions.set(key,
                (this.#interruptions.get(key) ?? 0) + 1);
            this.scripts.interrupt(key);
        };
        this.#closing = vscode.workspace.onDidCloseNotebookDocument(
            (notebook) => {
                this.scripts.interrupt(notebook.uri.toString());
            });
        // VS Code opens a cell's document again in its new language, so a
        // cell switched to TypeScript - by what was typed or by hand - and
        // a notebook opened with TypeScript cells both come by here.
        this.#typescriptCells = vscode.workspace.onDidOpenTextDocument(
            (document) => { this.#prepareSdk(document); });
    }

    /**
     * Builds the REST SDK of a TypeScript cell's notebook connection ahead
     * of its first run, so the editor completes `myServiceV1.` before
     * anything ran. A notebook with no connection is not asked for one.
     *
     * @param document A document that was opened.
     *
     * @returns Nothing.
     */
    #prepareSdk(document: vscode.TextDocument): void {
        if (document.languageId !== TYPESCRIPT_LANGUAGE_ID) {
            return;
        }
        const notebook = notebookOf(document);
        const uri = notebook === undefined
            ? undefined
            : this.editors.notebookConnectionFor(notebook);
        if (uri !== undefined && !this.#unprepared.has(uri)) {
            // A failure is the next run's to show: it builds it again.
            this.sdks.forConnection(uri).catch((error: unknown) => {
                this.#unprepared.add(uri);
                this.log(`The REST SDK of ${uri} could not be built: `
                    + errorText(error));
            });
        }
    }

    /**
     * Runs cells one after the other, after whatever the notebook is
     * running already: VS Code hands over each run gesture as it is made,
     * a cell run while another still runs included, and a notebook's cells
     * run one at a time - on its one connection, in its one worker.
     * Interrupt lets go of what waited, as of what ran: those cells end
     * unrun.
     *
     * @param cells The cells to run, in order.
     * @param notebook The notebook they are in.
     *
     * @returns Once they have run.
     */
    async #queue(
        cells: readonly vscode.NotebookCell[],
        notebook: vscode.NotebookDocument,
    ): Promise<void> {
        const key = notebook.uri.toString();
        const interruptions = this.#interruptions.get(key) ?? 0;
        const before = this.#running.get(key) ?? Promise.resolve();
        const run = before.catch(() => { /* its own cells' */ })
            .then(async () => {
                for (const cell of cells) {
                    if ((this.#interruptions.get(key) ?? 0) !== interruptions) {
                        this.#skip(cell);
                        continue;
                    }
                    await this.#run(cell, notebook);
                }
            });
        this.#running.set(key, run);
        try {
            await run;
        } finally {
            if (this.#running.get(key) === run) {
                this.#running.delete(key);
            }
        }
    }

    /**
     * Ends a cell unrun: one that waited on a run that was interrupted.
     *
     * @param cell The cell.
     *
     * @returns Nothing.
     */
    #skip(cell: vscode.NotebookCell): void {
        const execution = this.#controller.createNotebookCellExecution(cell);
        execution.start(Date.now());
        execution.end(undefined, Date.now());
    }

    /**
     * Runs one cell.
     *
     * @param cell The cell.
     * @param notebook The notebook it is in.
     *
     * @returns Nothing; a failure ends up as the cell's output.
     */
    async #run(
        cell: vscode.NotebookCell,
        notebook: vscode.NotebookDocument,
    ): Promise<void> {
        const execution = this.#controller.createNotebookCellExecution(cell);
        this.#executionOrder += 1;
        execution.executionOrder = this.#executionOrder;
        execution.start(Date.now());
        try {
            await this.#runCell(execution, cell, notebook);
        } catch (error) {
            // Whatever failed around the run - the pick of a connection,
            // the worker's start - ends the cell, rather than leaving it
            // running for good.
            const message = errorText(error);
            this.log(`Could not run the cell: ${message}`);
            await this.#fail(execution, message);
        }
    }

    /**
     * Runs one cell, its execution started.
     *
     * @param execution The cell's execution.
     * @param cell The cell.
     * @param notebook The notebook it is in.
     *
     * @returns Nothing.
     *
     * @throws What failed around the run; the run's own failures are the
     *         cell's output.
     */
    async #runCell(
        execution: vscode.NotebookCellExecution,
        cell: vscode.NotebookCell,
        notebook: vscode.NotebookDocument,
    ): Promise<void> {
        await execution.clearOutput();
        this.results.forgetCell(cell);

        const script = cell.document.getText();
        if (script.trim().length === 0) {
            execution.end(true, Date.now());

            return;
        }

        await this.languages.detectNow(cell.document);
        if (cell.document.languageId === TYPESCRIPT_LANGUAGE_ID) {
            await this.#runTypeScript(execution, notebook, script);

            return;
        }

        const uri = this.editors.notebookConnectionFor(notebook)
            ?? await this.editors.selectNotebookConnection(notebook);
        if (uri === undefined) {
            await this.#fail(execution, NO_CONNECTION);

            return;
        }

        try {
            const source = {
                uri: cell.document.uri.toString(),
                positionAt: (offset: number) => {
                    const position = cell.document.positionAt(offset);

                    return {
                        line: position.line,
                        character: position.character,
                    };
                },
            };
            const { report, connectionId, service } =
                await this.editors.executeScript(uri, script, {
                    stopOnError: stopOnError(),
                    source,
                });
            const viewId = randomUUID();
            if (report.resultSets.length > 0) {
                this.results.register({
                    viewId,
                    notebook,
                    cell,
                    connection: uri,
                    applyContext: { connectionUri: uri, connectionId, service },
                    resultSets: report.resultSets,
                });
            }
            await execution.replaceOutput(outputsOf(report,
                { viewId, connection: uri }).map(toCellOutput));
            execution.end(succeeded(report), Date.now());
        } catch (error) {
            // Logged, not notified: the cell's output already says it.
            const message = errorText(error);
            this.log(`Could not run the cell on ${uri}: ${message}`);
            await this.#fail(execution, message);
        }
    }

    /**
     * Ends a cell's run unsuccessful, saying why as its output.
     *
     * @param execution The cell's execution.
     * @param text Why.
     *
     * @returns Nothing.
     */
    async #fail(
        execution: vscode.NotebookCellExecution,
        text: string,
    ): Promise<void> {
        try {
            await execution.replaceOutput(toCellOutput({
                items: [{ mime: STDERR_MIME, text: `${text}\n` }],
            }));
        } finally {
            execution.end(false, Date.now());
        }
    }

    /**
     * Runs a TypeScript cell in its notebook's worker, showing what it
     * prints as it prints it: text as a stream, one output for as long as
     * the stream goes on, and a value JSON can hold as JSON.
     *
     * @param execution The cell's execution.
     * @param notebook The notebook it is in.
     * @param code The cell's TypeScript.
     *
     * @returns Once it is over.
     */
    async #runTypeScript(
        execution: vscode.NotebookCellExecution,
        notebook: vscode.NotebookDocument,
        code: string,
    ): Promise<void> {
        // Printed in order: each append waits for the one before.
        let shown = Promise.resolve();
        let stream: {
            mime: string;
            output: vscode.NotebookCellOutput;
        } | undefined;

        const show = async (value: PrintedValue): Promise<void> => {
            // JSON and graphs are an output each, the stream broken off.
            // The text/plain copy comes first: Theia renders an output's
            // first item and gives up when no renderer takes its type, and
            // none takes application/json; VS Code picks by its own order
            // of types, whatever the items' order.
            if (value.kind !== "text") {
                stream = undefined;
                await execution.appendOutput(toCellOutput({
                    items: value.kind === "graph"
                        ? [{ mime: GRAPH_MIME, text: value.json }]
                        : [{ mime: "text/plain", text: value.json },
                            { mime: "application/json", text: value.json }],
                }));

                return;
            }

            const mime = value.stream === "stderr" ? STDERR_MIME : STDOUT_MIME;
            const item = new vscode.NotebookCellOutputItem(
                encoder.encode(`${value.text}\n`), mime);
            if (stream?.mime === mime) {
                await execution.appendOutputItems(item, stream.output);
            } else {
                const output = new vscode.NotebookCellOutput([item]);
                stream = { mime, output };
                await execution.appendOutput(output);
            }
        };

        // The REST SDK of the notebook's connection, where it has one: not
        // asked for, a cell that runs no SQL needs none.
        const bound = this.editors.notebookConnectionFor(notebook);
        let sdk: INotebookSdk | undefined;
        if (bound !== undefined) {
            try {
                sdk = await this.sdks.forConnection(bound);
                // Built again: an opened TypeScript cell may build it ahead.
                this.#unprepared.delete(bound);
            } catch (error) {
                await show({ kind: "text", stream: "stderr", text: "The REST "
                    + `SDK could not be built: ${errorText(error)}` });
            }
        }

        // Asked for only once a cell runs SQL: one that does not needs none.
        let uri: string | undefined;
        const connection = async (): Promise<string> => {
            uri ??= this.editors.notebookConnectionFor(notebook)
                ?? await this.editors.selectNotebookConnection(notebook);
            if (uri === undefined) {
                throw new Error(NO_CONNECTION);
            }

            return uri;
        };
        // Its logins' dialogs go with the run.
        const logins = new LoginDialogs(this.dialogs.showLogin);
        const outcome = await this.scripts.run(notebook.uri.toString(), code, {
            print: (value) => {
                shown = shown.then(() => { return show(value); })
                    .catch((error) => {
                        // One that could not be shown holds up neither
                        // the rest nor the cell's end.
                        this.log("Could not show what a cell printed: "
                            + errorText(error));
                    });
            },
            call: async (call, args) => {
                const on = await connection();
                switch (call) {
                    case "runSql": {
                        return { value: await this.editors.queryRows(on,
                            String(args.sql)) };
                    }

                    case "authenticate": {
                        return { value: await logins.ask(Number(args.login), {
                            serviceUrl: String(args.serviceUrl),
                            app: text(args.app),
                            username: text(args.username),
                            error: text(args.error),
                        }, this.sdks.authAppsOf(on)) };
                    }

                    case "loggedIn": {
                        logins.succeeded(Number(args.login));

                        return {};
                    }

                    case "refreshSdk": {
                        return { sdk: await this.sdks.refresh(on) };
                    }

                    case "setCurrentService": {
                        return { sdk: await this.sdks.setCurrentService(on,
                            String(args.serviceId)) };
                    }

                    case "setServiceUrl": {
                        return { sdk: await this.sdks.setServiceUrl(on,
                            String(args.serviceUrl)) };
                    }

                    case "openDialog": {
                        const dialog = REST_DIALOG_CALLS.find((each) => {
                            return each === args.dialog;
                        });
                        if (dialog === undefined) {
                            throw new Error(
                                `There is no dialog ${String(args.dialog)}.`);
                        }
                        await this.dialogs.openRestDialog(on, dialog,
                            text(args.id), text(args.directory));

                        return {};
                    }
                }
            },
        }, sdk);
        logins.end();
        await shown;

        if (outcome.interrupted === true) {
            await show({
                kind: "text",
                stream: "stderr",
                text: "Interrupted. The notebook's TypeScript starts afresh: "
                    + "what its cells declared is gone.",
            });
        } else if (outcome.error !== undefined) {
            await show({ kind: "text", stream: "stderr", text: outcome.error });
        }
        execution.end(outcome.error === undefined
            && outcome.interrupted !== true, Date.now());
    }

    /**
     * Drops the controller, and every notebook's worker.
     *
     * @returns Nothing.
     */
    public dispose(): void {
        this.#closing.dispose();
        this.#typescriptCells.dispose();
        this.scripts.dispose();
        this.#controller.dispose();
    }
}
