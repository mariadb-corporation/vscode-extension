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
    belowActive,
    type IEditorLayout,
} from "../tableEditor/editorLayout.js";

/**
 * Where an editor that goes with the active one opens - the table editor
 * under its diagram, the REST login under its notebook: the group below
 * the active one, made only where the active one is not split top and
 * bottom already (or the editor area is empty), so splits do not nest.
 *
 * @param fallback Where it goes in a host without VS Code's editor layout
 *                 commands (Eclipse Theia has neither
 *                 `vscode.getEditorLayout` nor
 *                 `workbench.action.newGroupBelow`).
 *
 * @returns The view column, a new group below the active one made where
 *          it needs one.
 */
export const columnBelowActive = async (
    fallback: vscode.ViewColumn = vscode.ViewColumn.Beside,
): Promise<vscode.ViewColumn> => {
    try {
        const active = vscode.window.tabGroups.activeTabGroup;
        if (active.tabs.length === 0) {
            return vscode.ViewColumn.Active;
        }
        const layout = await vscode.commands.executeCommand<
            IEditorLayout | undefined>("vscode.getEditorLayout");
        const below = layout === undefined
            ? "split" : belowActive(layout, active.viewColumn);
        if (below === "split") {
            await vscode.commands.executeCommand(
                "workbench.action.newGroupBelow");

            return vscode.ViewColumn.Active;
        }

        return below === "active" ? vscode.ViewColumn.Active : below.column;
    } catch {
        return fallback;
    }
};
