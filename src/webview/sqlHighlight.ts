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
 * Answers the webviews' `highlightSql` messages with the language server's
 * tokens and the theme's colours, and tells them when the colours change.
 * Each host attaches it to its webview once, next to its own message
 * handler, so no dialog's protocol has to carry these messages.
 */

import * as vscode from "vscode";

import type {
    IHighlightSqlMessage,
    ISqlColors,
    ISqlColorsMessage,
    ISqlToken,
    ISqlTokensMessage,
} from "./sqlTokens.js";

/** Colours SQL: the language server's `highlight`. */
export type SqlHighlighter = (sql: string) => Promise<ISqlToken[]>;

/** Reads how the theme colours SQL. */
export type SqlColorReader = () => Promise<ISqlColors>;

/** Set once at activation; until then the SQL stays plain. */
let highlighter: SqlHighlighter | undefined;

/** Set once at activation; until then the page's own colours apply. */
let readColors: SqlColorReader | undefined;

/** The colours read, until the theme or a setting changes. */
let colors: Promise<ISqlColors | undefined> | undefined;

/** Every webview served, to tell of a change of colours. */
const served = new Set<vscode.Webview>();

/**
 * @param highlight What colours SQL; undefined to stop.
 */
export const setSqlHighlighter = (
    highlight: SqlHighlighter | undefined,
): void => {
    highlighter = highlight;
};

/**
 * @returns The theme's colours, read once until they change; none where
 *          there is no reader or it failed.
 */
const currentColors = (): Promise<ISqlColors | undefined> => {
    colors ??= readColors?.().catch(() => { return undefined; })
        ?? Promise.resolve(undefined);

    return colors;
};

/**
 * @param webview A webview.
 * @param message A message for it. A webview no longer there is
 *                forgotten.
 */
const send = (webview: vscode.Webview,
    message: ISqlTokensMessage | ISqlColorsMessage): void => {
    const forget = (): void => { served.delete(webview); };
    try {
        void Promise.resolve(webview.postMessage(message)).catch(forget);
    } catch {
        forget();
    }
};

/**
 * Reads the theme's colours for the webviews, and again whenever the
 * theme or a setting that changes them does, telling every webview.
 *
 * @param read Reads them.
 * @param settings The settings that change them.
 *
 * @returns What stops it.
 */
export const watchSqlColors = (
    read: SqlColorReader,
    settings: readonly string[],
): vscode.Disposable => {
    readColors = read;
    colors = undefined;
    const changed = async (): Promise<void> => {
        colors = undefined;
        const now = await currentColors();
        if (now !== undefined) {
            // A page that has not asked yet ignores it, and asks for the
            // colours with its first request.
            for (const webview of served) {
                send(webview, { type: "sqlColors", colors: now });
            }
        }
    };
    const listeners = [
        vscode.window.onDidChangeActiveColorTheme(() => { void changed(); }),
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (settings.some((setting) => {
                return event.affectsConfiguration(setting);
            })) {
                void changed();
            }
        }),
    ];

    return {
        dispose: () => {
            readColors = undefined;
            colors = undefined;
            for (const listener of listeners) {
                listener.dispose();
            }
        },
    };
};

/**
 * Answers a webview's `highlightSql` messages.
 *
 * @param webview The webview.
 *
 * @returns What stops answering. Disposed with the webview: until then it
 *          is told of every change of colours.
 */
export const serveSqlHighlight = (
    webview: vscode.Webview,
): vscode.Disposable => {
    served.add(webview);
    const listener = webview.onDidReceiveMessage(async (message: unknown) => {
        const request = message as Partial<IHighlightSqlMessage> | undefined;
        if (request?.type !== "highlightSql" || typeof request.id !== "number"
            || typeof request.sql !== "string") {
            return;
        }
        const [tokens, theme] = await Promise.all([
            highlighter?.(request.sql) ?? Promise.resolve([]),
            currentColors(),
        ]);
        // The colours go where the page asks for them, as one loaded (or
        // loaded again) does: later changes come as sqlColors.
        const tell = theme !== undefined && request.colors === true;
        send(webview, { type: "sqlTokens", id: request.id, tokens,
            ...tell ? { colors: theme } : {} });
    });

    return {
        dispose: () => {
            served.delete(webview);
            listener.dispose();
        },
    };
};
