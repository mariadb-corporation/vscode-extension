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
 * The editors open on an MSM project's files, closed while msm renames
 * and moves them, then opened again: left open, they would show the old
 * files as deleted.
 */

import { existsSync } from "node:fs";
import { sep } from "node:path";

import * as vscode from "vscode";

import type { IEditorPlace } from "./schemaRename.js";

/**
 * @param tab A tab.
 *
 * @returns The file it shows: a text editor's or a notebook's; nothing
 *          for a webview, a diff or anything else.
 */
const fileOf = (tab: vscode.Tab): vscode.Uri | undefined => {
    const input = tab.input;
    if (input instanceof vscode.TabInputText
        || input instanceof vscode.TabInputNotebook) {
        return input.uri.scheme === "file" ? input.uri : undefined;
    }

    return undefined;
};

/**
 * @param folder A folder.
 *
 * @returns Whether a file is in it.
 */
const insideOf = (folder: string) => {
    return (uri: vscode.Uri): boolean => {
        return uri.fsPath.startsWith(folder + sep);
    };
};

/**
 * @param folder A folder.
 *
 * @returns The tabs open on files in it, with their files, in the order
 *          of their groups and tabs.
 */
const tabsIn = (folder: string): Array<{ tab: vscode.Tab;
    uri: vscode.Uri; }> => {
    const inside = insideOf(folder);

    return vscode.window.tabGroups.all.flatMap((group) => {
        return group.tabs.flatMap((tab) => {
            const uri = fileOf(tab);

            return uri !== undefined && inside(uri) ? [{ tab, uri }] : [];
        });
    });
};

/**
 * @param folder A folder.
 *
 * @returns Whether an editor is open on a file in it.
 */
export const editorsOpenIn = (folder: string): boolean => {
    return tabsIn(folder).length > 0;
};

/**
 * Saves and closes the editors open on files in a folder.
 *
 * @param folder The folder.
 *
 * @returns Where they were, in the order of their groups and tabs.
 * @throws Where a changed file cannot be saved: nothing is closed then.
 */
export const closeEditorsIn = async (
    folder: string,
): Promise<IEditorPlace[]> => {
    const inside = insideOf(folder);
    const open = tabsIn(folder);
    if (open.length === 0) {
        return [];
    }
    // Saved first, all of them: one that will not save stops the rename
    // before anything is closed.
    for (const document of [...vscode.workspace.textDocuments,
        ...vscode.workspace.notebookDocuments]) {
        if (document.isDirty && inside(document.uri)
            && !await document.save()) {
            throw new Error(`${document.uri.fsPath} could not be saved.`);
        }
    }
    const places = open.map(({ tab, uri }): IEditorPlace => {
        return { path: uri.fsPath, column: tab.group.viewColumn };
    });
    await vscode.window.tabGroups.close(open.map(({ tab }) => {
        return tab;
    }));

    return places;
};

/**
 * Opens editors again, each in its group; a file no longer there, or one
 * that will not open, is left out: the rename is done, or its failure is
 * what to report.
 *
 * @param places Where they were.
 */
export const openEditorsAt = async (places: IEditorPlace[]): Promise<void> => {
    for (const { path, column } of places) {
        if (existsSync(path)) {
            await vscode.commands.executeCommand("vscode.open",
                vscode.Uri.file(path), { viewColumn: column,
                    preview: false, preserveFocus: true })
                .then(undefined, () => { /* left closed */ });
        }
    }
};
