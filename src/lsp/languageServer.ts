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
 * The MariaDB SQL language server (`mariadb-lsp`): started the first time
 * a SQL document is open, told which connection each document runs on,
 * restarted when its settings change.
 */

import * as vscode from "vscode";

import { withDefaultScheme } from "../connections/connectionUri.js";
import { isSqlDocument } from "../editor/sqlLanguage.js";
import type { ISessionState } from "../connections/sqlModes.js";
import type { ShellEnvironment } from "../shell/locator.js";
import { errorText } from "../text.js";
import {
    functions,
    reserved,
    unreserved,
} from "../../syntaxes/words.json";
import {
    decodeSemanticTokens,
    type ISqlToken,
} from "../webview/sqlTokens.js";
import type { IDbCallParams } from "./dbCall.js";
import {
    describeLspLocation,
    locateLanguageServer,
    type LspLocation,
} from "./locator.js";
import { ParseProgressStatus, type IParseProgress } from "./parseProgress.js";
import {
    LIVE_SERVER_SETTINGS,
    RESTART_SERVER_SETTINGS,
    serverSettings,
} from "./settings.js";

/** The notification that tells the server about a document's connection. */
export const DOCUMENT_CONTEXT_NOTIFICATION = "mariadb/documentContext";

/** The request that makes the server read a connection's catalog again. */
export const REFRESH_CATALOG_REQUEST = "mariadb/refreshCatalog";

/**
 * The longest script, in UTF-8 bytes, that goes along with
 * `REFRESH_CATALOG_REQUEST`. A longer one (a dump, a schema script)
 * changes most of what was read anyway, and the server would split all
 * of it again: without it the server reads again what it had read.
 * Agreed with lsp-server (2026-12-05; its own chunk size for splitting).
 */
export const REFRESH_SQL_MAX_BYTES = 256 * 1024;

/**
 * The request that answers a text's semantic tokens with no document open
 * (lsp-server, 2026-12-19, first in mariadb-lsp 26.12.1): the colours of
 * the SQL the dialogs show. An older server answers "method not found".
 */
export const HIGHLIGHT_REQUEST = "mariadb/highlight";

/**
 * The names the grammar colours as functions before `(`: the server calls
 * any name before `(` one, `VARCHAR(` too, which the editor shows as a
 * keyword.
 */
const GRAMMAR_FUNCTIONS: ReadonlySet<string> = new Set(functions);

/**
 * The words the grammar colours as keywords: a name before `(` that is
 * neither (`my_func(`) is an identifier there.
 */
const GRAMMAR_KEYWORDS: ReadonlySet<string> =
    new Set([...reserved, ...unreserved]);

/** The notification that hands the server changed settings. */
export const DID_CHANGE_CONFIGURATION_NOTIFICATION =
    "workspace/didChangeConfiguration";

/** The section all of the server's settings are in. */
const SECTION = "mariadb.lsp";

/**
 * @param event A configuration change.
 * @param names Settings below `mariadb.lsp`.
 *
 * @returns Whether any of them changed.
 */
const affects = (
    event: vscode.ConfigurationChangeEvent,
    names: readonly string[],
): boolean => {
    return names.some((name) => {
        return event.affectsConfiguration(`${SECTION}.${name}`);
    });
};

/** What {@link LanguageServer.format} did. */
export type FormatResult =
    /** The document changed. */
    | "formatted"
    /** There was nothing to change. */
    | "unchanged"
    /** Another editor became active while the server started. */
    | "skipped"
    /** No server is running. */
    | "unavailable";

/** A running language client, as far as the controller needs it. */
export interface ILanguageClientHandle {
    /** Starts the server and completes the initialize handshake. */
    start(): Promise<void>;
    /** Shuts the server down. */
    stop(): Promise<void>;
    /**
     * @param method The notification.
     * @param params Its parameters.
     *
     * @returns Once it was written.
     */
    sendNotification(method: string, params: unknown): Promise<void>;
    /**
     * @param method The request.
     * @param params Its parameters.
     *
     * @returns Its result.
     */
    sendRequest(method: string, params: unknown): Promise<unknown>;
    /**
     * @returns The token types of the server's semantic token legend, by
     *          index, from its initialize result; empty before it started.
     */
    tokenTypes(): readonly string[];
}

/** What a language client is built from. */
export interface ILanguageClientOptions {
    /** The executable. */
    command: string;
    /** Its arguments. */
    args: string[];
    /** The `initializationOptions` of the `initialize` request. */
    initializationOptions: Record<string, unknown>;
    /**
     * Called after the server was told a document opened, which is when
     * it takes a `mariadb/documentContext` for it.
     */
    onDidOpen(document: vscode.TextDocument): void;
    /** Called after the server was told a document closed. */
    onDidClose(document: vscode.TextDocument): void;
    /** Called with each `mariadb/parseProgress` from the server. */
    onParseProgress(progress: IParseProgress): void;
    /**
     * Called when the client stopped: when it was stopped, and when it
     * gave up restarting a server that kept crashing.
     */
    onDidStop(): void;
    /**
     * Answers a `mariadb/dbCall`: the server reads a connection's
     * catalog through the extension's MCP server.
     */
    onDbCall(params: IDbCallParams): Promise<unknown>;
}

/** Builds a language client; `nodeClient.ts` has the real one. */
export type LanguageClientFactory = (
    options: ILanguageClientOptions,
) => ILanguageClientHandle;

/** What the controller needs from the rest of the extension. */
export interface ILanguageServerDependencies {
    /** Builds the client. */
    createClient: LanguageClientFactory;
    /** Where the binary is looked for. */
    environment: ShellEnvironment;
    /** The MariaDB output channel. */
    log: (message: string) => void;
    /**
     * @param document A SQL document.
     *
     * @returns The connection URI it runs on, if any.
     */
    connectionFor(document: vscode.TextDocument): string | undefined;
    /**
     * Listens for anything that may change which connection a document
     * runs on: a pick, the default connection.
     *
     * @param listener Called on each.
     *
     * @returns A function that stops listening.
     */
    onDidChangeConnections(listener: () => void): () => void;
    /**
     * Listens for scripts run on a connection.
     *
     * @param listener Called with the connection URI, the script,
     *        whether a statement of it that changes the catalog succeeded,
     *        and the schema the script started in (undefined for none).
     *
     * @returns A function that stops listening.
     */
    onDidRunScript(
        listener: (
            connection: string, script: string, changedCatalog: boolean,
            schema: string | undefined,
        ) => void,
    ): () => void;
    /**
     * What the editors' session on a connection reported of itself: the
     * server reads its catalogs on a session of its own, which does not
     * follow a `SET sql_mode` or a `USE` run in an editor.
     *
     * @param connection The connection.
     *
     * @returns Its `sql_mode` and schema, where a run reported them.
     */
    sessionOf(connection: string): ISessionState;
    /**
     * Listens for what an editors' session reported changing.
     *
     * @param listener Called on each.
     *
     * @returns A function that stops listening.
     */
    onDidChangeSession(listener: () => void): () => void;
    /**
     * Makes a `db.*` tool call on the MCP server for the language
     * server, which runs with `--mcp` and connects to nothing itself.
     *
     * @param params The connection, the tool and its arguments.
     *
     * @returns The tool's result.
     */
    dbCall(params: IDbCallParams): Promise<unknown>;
}

/** Where the server is in its life. */
type State =
    | { kind: "stopped" }
    | { kind: "starting"; done: Promise<void> }
    | { kind: "running"; client: ILanguageClientHandle }
    | { kind: "unavailable" };

/** Starts, feeds and stops the language server. */
export class LanguageServer implements vscode.Disposable {
    #state: State = { kind: "stopped" };
    /**
     * Document URI -> the connection last sent for it (null for none),
     * for every document the server has open.
     */
    readonly #sent = new Map<string, string | null>();
    /**
     * Document URI -> the session state last sent with its connection,
     * as JSON, so an unchanged one is not sent again.
     */
    readonly #sentSession = new Map<string, string>();
    /**
     * Counts the clients started, so what a stopped one still reports is
     * told from what the current one does.
     */
    #generation = 0;
    /**
     * The client while it starts, so a stop can end a start that would
     * otherwise never settle: a server that never answers `initialize`.
     */
    #launching?: ILanguageClientHandle;
    readonly #progress = new ParseProgressStatus();
    readonly #disposables: vscode.Disposable[] = [this.#progress];

    /**
     * @param deps What the controller needs from the rest of the extension.
     */
    public constructor(private readonly deps: ILanguageServerDependencies) {
        this.#disposables.push(
            vscode.workspace.onDidOpenTextDocument((document) => {
                if (isSqlDocument(document)) {
                    void this.start();
                }
            }),
            // The connection header may have been typed or edited.
            vscode.workspace.onDidChangeTextDocument((event) => {
                if (this.#sent.has(event.document.uri.toString())) {
                    this.#sendContext(event.document);
                }
            }),
            vscode.workspace.onDidChangeConfiguration((event) => {
                if (affects(event, RESTART_SERVER_SETTINGS)) {
                    void this.restart();
                } else if (affects(event, LIVE_SERVER_SETTINGS)) {
                    this.#sendSettings();
                }
            }),
            {
                dispose: deps.onDidChangeConnections(() => {
                    this.#syncAll();
                }),
            },
            {
                dispose: deps.onDidChangeSession(() => {
                    this.#syncAll();
                }),
            },
            {
                dispose: deps.onDidRunScript(
                    (connection, script, changedCatalog, schema) => {
                        if (changedCatalog) {
                            this.refreshCatalog(connection,
                                { sql: script, currentSchema: schema });
                        }
                    }),
            },
        );

        // A SQL file open before the extension was activated is as good a
        // reason to start as one opened after.
        if (vscode.workspace.textDocuments.some(isSqlDocument)) {
            void this.start();
        }
    }

    /** Whether the server is up. */
    public get running(): boolean {
        return this.#state.kind === "running";
    }

    /**
     * Starts the server unless it is up, coming up, disabled or missing.
     *
     * @returns Once it is up, or it was found it cannot be.
     */
    public async start(): Promise<void> {
        switch (this.#state.kind) {
            case "starting":
                return await this.#state.done;
            case "stopped": {
                const done = this.#start().catch((error: unknown) => {
                    // Never left "starting", or every later start and
                    // stop would wait on this one for good.
                    this.deps.log(`The SQL language server did not start: `
                        + `${errorText(error)}`);
                    this.#state = { kind: "unavailable" };
                    this.#progress.clear();
                });
                this.#state = { kind: "starting", done };

                return await done;
            }
            default:
                return;
        }
    }

    /**
     * Lays out the queries of the active editor's document with VS Code's
     * own Format Selection, when something is selected, else Format
     * Document: the same formatting, and the same formatter, as the
     * editor's commands and format-on-save. The server is started first,
     * so the button works in a file opened before the server ran.
     *
     * @param editor The active editor.
     *
     * @returns What was done.
     */
    public async format(editor: vscode.TextEditor): Promise<FormatResult> {
        await this.start();
        if (this.#state.kind !== "running") {
            return "unavailable";
        }
        const { document } = editor;
        // The commands work on the active editor: one that changed while
        // the server started would be formatted in place of this one.
        if (vscode.window.activeTextEditor?.document !== document) {
            return "skipped";
        }
        const version = document.version;
        await vscode.commands.executeCommand(editor.selection.isEmpty
            ? "editor.action.formatDocument"
            : "editor.action.formatSelection");

        return document.version === version ? "unchanged" : "formatted";
    }

    /**
     * The colours of SQL that is in no document: the dialogs' previews.
     * The server is started first, as for formatting.
     *
     * @param sql The SQL, statements ending in `;`.
     *
     * @returns Its tokens; none where the server is not there, is older
     *          than `HIGHLIGHT_REQUEST`, or failed. The SQL then stays
     *          plain, with nothing said about it.
     */
    public async highlight(sql: string): Promise<ISqlToken[]> {
        if (sql === "") {
            return [];
        }
        await this.start();
        if (this.#state.kind !== "running") {
            return [];
        }
        const { client } = this.#state;
        try {
            const result = await client.sendRequest(HIGHLIGHT_REQUEST,
                { text: sql }) as { data?: number[] } | null;

            return result?.data === undefined ? []
                : decodeSemanticTokens(sql, result.data, client.tokenTypes(),
                    GRAMMAR_FUNCTIONS, GRAMMAR_KEYWORDS);
        } catch {
            return [];
        }
    }

    /**
     * Stops the server and starts it again, looking for the binary anew.
     *
     * @returns Once it is up again, or it was found it cannot be.
     */
    public async restart(): Promise<void> {
        await this.stop();
        if (vscode.workspace.textDocuments.some(isSqlDocument)) {
            await this.start();
        }
    }

    /**
     * Looks for the binary again if none was found: a MariaDB Shell that
     * was just installed carries one next to itself.
     *
     * @returns Once it is up, or it was found it cannot be.
     */
    public async shellInstalled(): Promise<void> {
        // A lookup still under way may have looked before the install.
        if (this.#state.kind === "starting") {
            await this.#state.done;
        }
        if (this.#state.kind === "unavailable") {
            await this.restart();
        }
    }

    /**
     * Stops the server.
     *
     * @returns Once it is down.
     */
    public async stop(): Promise<void> {
        if (this.#state.kind === "starting") {
            const { done } = this.#state;
            // What the start still reports is not this one's to keep.
            this.#generation += 1;
            try {
                await this.#launching?.stop();
            } catch {
                // It is being ended, either way.
            }
            await done;
        }
        const state = this.#state;
        this.#state = { kind: "stopped" };
        this.#generation += 1;
        this.#sent.clear();
        this.#sentSession.clear();
        this.#progress.clear();
        if (state.kind === "running") {
            try {
                await state.client.stop();
            } catch (error) {
                this.deps.log(`The SQL language server did not stop `
                    + `cleanly: ${errorText(error)}`);
            }
        }
    }

    public dispose(): void {
        for (const disposable of this.#disposables) {
            disposable.dispose();
        }
        void this.stop();
    }

    /**
     * Looks for the binary and starts it.
     *
     * @returns Once the state is settled.
     */
    async #start(): Promise<void> {
        const settings = vscode.workspace.getConfiguration(SECTION);
        if (!settings.get<boolean>("enabled", true)) {
            this.deps.log("The SQL language server is off "
                + "(mariadb.lsp.enabled).");
            this.#state = { kind: "unavailable" };

            return;
        }

        let location: LspLocation | undefined;
        try {
            location = await locateLanguageServer(this.deps.environment,
                settings.get<string>("path", ""), this.deps.log);
        } catch (error) {
            this.deps.log(`Looking for the SQL language server failed: `
                + `${errorText(error)}`);
        }
        if (!location) {
            this.deps.log("No usable mariadb-lsp was found, so SQL files "
                + "get no diagnostics or completion. A MariaDB Shell "
                + "installation that has it next to mariadb-shell, one on "
                + "the PATH or mariadb.lsp.path gives it; then run MariaDB: "
                + "Restart SQL Language Server.");
            this.#state = { kind: "unavailable" };

            return;
        }
        this.deps.log(describeLspLocation(location));

        // --mcp: the server reads catalogs through this extension's MCP
        // server (mariadb/dbCall) and needs no credentials of its own.
        const args = ["lsp", "--stdio", "--mcp"];
        const threads = settings.get<number>("threads", 0);
        if (Number.isInteger(threads) && threads > 0) {
            args.push("--threads", String(threads));
        }
        const initializationOptions = serverSettings(settings);

        const generation = this.#generation;
        const client = this.deps.createClient({
            command: location.binaryPath,
            args,
            initializationOptions,
            // What a stopped client still reports would change the state
            // its successor keeps, so only the current one's counts.
            onDidOpen: (document) => {
                if (generation !== this.#generation) {
                    return;
                }
                // Opened again after the client restarted a crashed
                // server: a check the old one had under way never ends.
                this.#progress.forget(document.uri.toString());
                this.#sent.set(document.uri.toString(), null);
                this.#sentSession.delete(document.uri.toString());
                this.#sendContext(document);
            },
            onDidClose: (document) => {
                if (generation !== this.#generation) {
                    return;
                }
                this.#sent.delete(document.uri.toString());
                this.#sentSession.delete(document.uri.toString());
                this.#progress.forget(document.uri.toString());
            },
            onDbCall: async (params) => {
                return await this.deps.dbCall(params);
            },
            onParseProgress: (progress) => {
                // One still on its way when the document closed would
                // otherwise stay in the status bar.
                if (generation === this.#generation
                    && this.#sent.has(progress.uri)) {
                    this.#progress.update(progress);
                }
            },
            onDidStop: () => {
                // The library gave up restarting a server that kept
                // crashing: a restart, by hand or by a setting, is what
                // brings it back.
                if (generation === this.#generation
                    && this.#state.kind === "running") {
                    this.deps.log("The SQL language server stopped. Run "
                        + "MariaDB: Restart SQL Language Server to start it "
                        + "again.");
                    this.#state = { kind: "unavailable" };
                    this.#sent.clear();
                    this.#sentSession.clear();
                    this.#progress.clear();
                }
            },
        });
        this.#launching = client;
        try {
            await client.start();
        } catch (error) {
            if (generation !== this.#generation) {
                // Ended by a stop, which settles the state itself.
                return;
            }
            this.deps.log(`The SQL language server did not start: `
                + `${errorText(error)}`);
            this.#state = { kind: "unavailable" };
            this.#progress.clear();

            return;
        } finally {
            this.#launching = undefined;
        }
        if (generation !== this.#generation) {
            // Stopped while it started.
            return;
        }
        this.#state = { kind: "running", client };
        this.#syncAll();
    }

    /**
     * Hands the running server the settings as they are now; one that
     * is not running reads them when it starts.
     *
     * @returns Nothing.
     */
    #sendSettings(): void {
        if (this.#state.kind !== "running") {
            return;
        }
        this.#state.client.sendNotification(
            DID_CHANGE_CONFIGURATION_NOTIFICATION, {
                settings: {
                    mariadb: serverSettings(
                        vscode.workspace.getConfiguration(SECTION)),
                },
            }).catch((error: unknown) => {
            this.deps.log(`Could not send the changed settings to the SQL `
                + `language server: ${errorText(error)}`);
        });
    }

    /**
     * Has the server read catalogs again, so completion and hover see
     * objects created or dropped since: the server reads a catalog once
     * and then only when asked (unless `catalogRefreshSeconds` is set).
     *
     * @param connection The connection whose catalog changed; none for
     *        every catalog the server has read, and the workspace catalog.
     * @param ran The script that changed it, and the schema its session
     *        was in as it started: the server finds the schemas its
     *        statements changed and reads again only what it had read of
     *        those, not the whole catalog. None where no script is known
     *        (a load, a copy, the refresh button), or where it is longer
     *        than `REFRESH_SQL_MAX_BYTES`: everything it had read is read
     *        again.
     *
     * @returns Nothing.
     */
    public refreshCatalog(connection?: string,
        ran?: { sql: string; currentSchema?: string }): void {
        if (this.#state.kind !== "running") {
            return;
        }
        let params = {};
        if (connection !== undefined) {
            // The request names a document, and the server refreshes that
            // document's connection.
            const wanted = withDefaultScheme(connection);
            const document = [...this.#sent].find(([, sent]) => {
                return sent !== null && withDefaultScheme(sent) === wanted;
            })?.[0];
            if (document === undefined) {
                // No document uses it, so the server never read it.
                return;
            }
            // A server before these members ignores them, and reads the
            // whole catalog again.
            const small = ran !== undefined
                && Buffer.byteLength(ran.sql, "utf8") <= REFRESH_SQL_MAX_BYTES;
            params = { textDocument: { uri: document },
                ...(small ? ran : {}) };
        }
        this.#state.client.sendRequest(REFRESH_CATALOG_REQUEST, params)
            .catch((error: unknown) => {
                this.deps.log(`Could not have the SQL language server read `
                    + `${connection ?? "the catalogs"} again: `
                    + `${errorText(error)}`);
            });
    }

    /** Sends the context of every open document whose connection moved. */
    #syncAll(): void {
        for (const document of vscode.workspace.textDocuments) {
            if (this.#sent.has(document.uri.toString())) {
                this.#sendContext(document);
            }
        }
    }

    /**
     * Tells the server the connection a document runs on, with what its
     * editors' session reported of its `sql_mode` and schema, if that is
     * not what it was told last. Each message is whole: what it leaves
     * out, the server takes from the connection again.
     *
     * @param document A document the server has open.
     *
     * @returns Nothing.
     */
    #sendContext(document: vscode.TextDocument): void {
        if (this.#state.kind !== "running") {
            // Sent for every open document once it is.
            return;
        }
        const key = document.uri.toString();
        const connection = this.deps.connectionFor(document) ?? null;
        const session = connection === null ? {}
            : this.deps.sessionOf(connection);
        const context: Record<string, string> = {};
        if (session.sqlMode !== undefined) {
            context.sqlMode = session.sqlMode;
        }
        if (typeof session.schema === "string") {
            context.currentSchema = session.schema;
        }
        const sessionKey = JSON.stringify(context);
        if (this.#sent.get(key) === connection
            && (this.#sentSession.get(key) ?? "{}") === sessionKey) {
            return;
        }
        this.#sent.set(key, connection);
        this.#sentSession.set(key, sessionKey);
        this.#state.client.sendNotification(DOCUMENT_CONTEXT_NOTIFICATION, {
            textDocument: { uri: key },
            connection,
            ...context,
        }).catch((error: unknown) => {
            this.deps.log(`Could not send the connection of ${key} to the `
                + `SQL language server: ${errorText(error)}`);
        });
    }
}
