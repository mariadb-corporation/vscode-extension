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
 * Whether the MSM Projects view's file rows carry git's marks, as the
 * Explorer draws them: only where the `mariadb.msm.showGitDecorations`
 * setting is on and VS Code's git extension has a repository holding the
 * file. Elsewhere the rows carry no marks at all, the problems' neither.
 */

import * as vscode from "vscode";

import { CONFIG_SECTION, SHOW_GIT_DECORATIONS_SETTING,
    showGitDecorations } from "../connections/settings.js";

/** The id of VS Code's built-in git extension. */
export const GIT_EXTENSION_ID = "vscode.git";

/** The part of the git extension's API (version 1) read here. */
export interface IGitApi {
    getRepository(uri: vscode.Uri): object | null;
    readonly onDidOpenRepository: vscode.Event<unknown>;
    readonly onDidCloseRepository: vscode.Event<unknown>;
}

/** What the git extension exports. */
export interface IGitExtension {
    readonly enabled: boolean;
    readonly onDidChangeEnablement: vscode.Event<boolean>;
    getAPI(version: 1): IGitApi;
}

/**
 * Follows the setting and, once it is on, the git extension's
 * repositories; fires when the file rows have to be drawn again.
 */
export class GitMarks implements vscode.Disposable {
    readonly #onDidChange = new vscode.EventEmitter<void>();
    #enabled = showGitDecorations();
    #api: IGitApi | undefined;
    /** The git extension's listeners: its enablement's, its API's. */
    #enablementListener: vscode.Disposable | undefined;
    #apiListeners: vscode.Disposable[] = [];
    #started = false;
    #disposed = false;
    readonly #configListener = vscode.workspace.onDidChangeConfiguration(
        (event) => {
            if (event.affectsConfiguration(
                `${CONFIG_SECTION}.${SHOW_GIT_DECORATIONS_SETTING}`)) {
                this.#enabled = showGitDecorations();
                this.#onDidChange.fire();
                void this.start();
            }
        });

    /**
     * Fired when the setting changes, or, while it is on, the
     * repositories git has open.
     */
    public readonly onDidChange = this.#onDidChange.event;

    /**
     * Starts following the git extension's repositories, once the setting
     * is on and the extension is active; where it is missing or turned
     * off, no file is in one.
     *
     * @returns Nothing: done once the git extension answered.
     */
    public async start(): Promise<void> {
        if (!this.#enabled || this.#started) {
            return;
        }
        this.#started = true;
        const extension = vscode.extensions
            .getExtension<IGitExtension>(GIT_EXTENSION_ID);
        if (extension === undefined) {
            return;
        }
        let git: IGitExtension;
        try {
            git = extension.isActive ? extension.exports
                : await extension.activate();
        } catch {
            return;
        }
        if (this.#disposed) {
            return;
        }
        const changed = (): void => {
            if (this.#enabled) {
                this.#onDidChange.fire();
            }
        };
        const follow = (): void => {
            dispose(this.#apiListeners);
            this.#api = git.enabled ? git.getAPI(1) : undefined;
            this.#apiListeners = this.#api === undefined ? [] : [
                this.#api.onDidOpenRepository(changed),
                this.#api.onDidCloseRepository(changed),
            ];
            changed();
        };
        this.#enablementListener = git.onDidChangeEnablement(follow);
        follow();
    }

    /**
     * @param path A file or folder of a project.
     *
     * @returns Whether its row carries git's marks: the setting is on and
     *          git has a repository holding it.
     */
    public shows(path: string): boolean {
        return this.#enabled && this.#api !== undefined
            && this.#api.getRepository(vscode.Uri.file(path)) !== null;
    }

    public dispose(): void {
        this.#disposed = true;
        this.#configListener.dispose();
        this.#enablementListener?.dispose();
        dispose(this.#apiListeners);
        this.#onDidChange.dispose();
    }
}

/**
 * @param disposables What to dispose of, emptied.
 */
const dispose = (disposables: vscode.Disposable[]): void => {
    for (const disposable of disposables.splice(0)) {
        disposable.dispose();
    }
};
