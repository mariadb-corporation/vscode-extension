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

import type { DeploymentWebviewMessage }
    from "../../src/deployments/deploymentProtocol.js";
import type { DetailsWebviewMessage }
    from "../../src/details/objectDetails.js";
import type { EditorWebviewMessage }
    from "../../src/connections/editorProtocol.js";
import type { MrsWebviewMessage } from "../../src/mrs/mrsDialogProtocol.js";
import type { MsmWebviewMessage } from "../../src/msm/msmProtocol.js";
import type { ExtensionWebviewMessage }
    from "../../src/msm/extensionProtocol.js";
import type { OverviewWebviewMessage }
    from "../../src/overview/overviewProtocol.js";
import type { ModelerWebviewMessage }
    from "../../src/modeler/modelerProtocol.js";
import type { SandboxWebviewMessage }
    from "../../src/sandboxes/sandboxProtocol.js";
import type { UtilWebviewMessage }
    from "../../src/util/utilProtocol.js";
import type { SchemaEditorWebviewMessage }
    from "../../src/schemaEditor/schemaEditorProtocol.js";
import type { DiagramSetupWebviewMessage }
    from "../../src/modeler/diagramSetupProtocol.js";
import type { TableEditorWebviewMessage }
    from "../../src/tableEditor/tableEditorProtocol.js";
import type { WebviewMessage } from "../../src/webview/protocol.js";
import type { IHighlightSqlMessage } from "../../src/webview/sqlTokens.js";

/** The bridge VS Code injects into every webview. */
interface IVsCodeApi {
    postMessage(message: unknown): void;
    getState(): unknown;
    setState(state: unknown): void;
}

declare function acquireVsCodeApi(): IVsCodeApi;

// acquireVsCodeApi may be called only once per webview, so the handle is
// taken once and shared from there - on first use, not at module load: a
// notebook renderer bundles the result view, and runs in VS Code's output
// page, which is not ours to take the handle of.
let handle: IVsCodeApi | undefined;

/**
 * @returns The webview's handle on VS Code.
 */
const vscodeApi = (): IVsCodeApi => {
    handle ??= acquireVsCodeApi();

    return handle;
};

/**
 * Sends a message to the extension.
 *
 * The webviews - the result view, the connection editor and New Sandbox -
 * speak different protocols but load the same module, so this accepts any
 * of them. A
 * webview only ever sends one of them, and the type parameter is what keeps
 * a call site honest about which.
 *
 * @param message The message to send.
 *
 * @returns Nothing.
 */
export const post = <
    T extends WebviewMessage | EditorWebviewMessage | SandboxWebviewMessage
    | MrsWebviewMessage | UtilWebviewMessage | ModelerWebviewMessage
    | MsmWebviewMessage | ExtensionWebviewMessage
    | DeploymentWebviewMessage | OverviewWebviewMessage
    | DetailsWebviewMessage | TableEditorWebviewMessage
    | SchemaEditorWebviewMessage
    | DiagramSetupWebviewMessage | IHighlightSqlMessage,
>(
    message: T,
): void => {
    vscodeApi().postMessage(message);
};

/**
 * What the webview kept with `saveState`: VS Code holds it across a reload
 * of the webview and a restart.
 *
 * @returns The state, or nothing where none was kept.
 */
export const loadState = (): unknown => {
    return vscodeApi().getState();
};

/**
 * Keeps a state for the webview, replacing what was kept.
 *
 * @param state The state; plain JSON.
 *
 * @returns Nothing.
 */
export const saveState = (state: unknown): void => {
    vscodeApi().setState(state);
};
