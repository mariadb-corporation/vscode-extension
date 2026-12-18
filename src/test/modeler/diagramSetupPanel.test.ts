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

import { beforeEach, describe, expect, it } from "vitest";

import {
    newDiagramSetup,
    type IDiagramSetup,
} from "../../modeler/diagramSetup.js";
import {
    DIAGRAM_SETUP_VIEW_TYPE,
    DiagramSetupPanel,
    type IDiagramSetupHost,
} from "../../modeler/diagramSetupPanel.js";
import type {
    DiagramSetupHostMessage,
    DiagramSetupWebviewMessage,
    IDiagramSetupData,
} from "../../modeler/diagramSetupProtocol.js";
import {
    resetVscodeMock,
    Uri,
    webviewPanels,
    type MockWebviewPanel,
} from "../mocks/vscode.js";

const PROJECT = "/work/shop.msm.project";

const NEW_DATA: IDiagramSetupData = {
    isNew: true,
    project: "shop.msm.project",
    setup: newDiagramSetup("Diagram 2"),
    others: ["Diagram 1"],
};

interface IHostState {
    host: IDiagramSetupHost;
    applied: IDiagramSetup[];
    logs: string[];
}

const createHost = (options: {
    data?: IDiagramSetupData;
    read?: Error;
    apply?: Error;
} = {}): IHostState => {
    const state: IHostState = {
        host: undefined as unknown as IDiagramSetupHost,
        applied: [], logs: [],
    };
    state.host = {
        extensionUri: Uri.file("/ext") as never,
        read: () => {
            return options.read === undefined
                ? Promise.resolve(options.data ?? NEW_DATA)
                : Promise.reject(options.read);
        },
        apply: (setup) => {
            state.applied.push(setup);

            return options.apply === undefined
                ? Promise.resolve() : Promise.reject(options.apply);
        },
        log: (message) => { state.logs.push(message); },
    };

    return state;
};

const currentPanel = (): MockWebviewPanel => {
    return webviewPanels[webviewPanels.length - 1]!;
};

const posted = (): DiagramSetupHostMessage[] => {
    return currentPanel().webview.posted as DiagramSetupHostMessage[];
};

const receive = async (
    message: DiagramSetupWebviewMessage,
): Promise<void> => {
    currentPanel().webview.receive(message);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
};

describe("DiagramSetupPanel", () => {
    beforeEach(() => {
        DiagramSetupPanel.disposeAll();
        resetVscodeMock();
    });

    it("opens a new diagram's setup and loads it", async () => {
        const { host } = createHost();

        await DiagramSetupPanel.show({ projectPath: PROJECT }, host);

        expect(currentPanel().viewType).toBe(DIAGRAM_SETUP_VIEW_TYPE);
        expect(currentPanel().title).toBe("New Schema Diagram");
        expect(currentPanel().webview.html).toContain(
            "/ext/dist/webview/diagramSetup.js");

        await receive({ type: "ready" });

        expect(posted()).toEqual([{ type: "load", data: NEW_DATA }]);
    });

    it("shows a diagram's setup open rather than a second one", async () => {
        const { host } = createHost();
        const target = { projectPath: PROJECT, diagram: "Main" };

        await DiagramSetupPanel.show(target, host);
        await DiagramSetupPanel.show(target, host);

        expect(webviewPanels).toHaveLength(1);
        expect(currentPanel().title).toBe("Diagram Setup Main");
    });

    it("says why the diagram could not be read", async () => {
        const { host, logs } = createHost({ read: new Error("gone") });

        await DiagramSetupPanel.show({ projectPath: PROJECT }, host);
        await receive({ type: "ready" });

        expect(posted()).toEqual([{ type: "loadFailed", message: "gone" }]);
        expect(logs[0]).toContain("Could not read");
    });

    it("applies a setup, its name trimmed, and closes", async () => {
        const { host, applied } = createHost();

        await DiagramSetupPanel.show({ projectPath: PROJECT }, host);
        await receive({ type: "ready" });
        await receive({ type: "apply",
            setup: { ...NEW_DATA.setup, name: " Orders " } });

        expect(applied).toEqual([{ ...NEW_DATA.setup, name: "Orders" }]);
        expect(currentPanel().disposed).toBe(true);
    });

    it("refuses a setup it checks again, without applying", async () => {
        const { host, applied } = createHost();

        await DiagramSetupPanel.show({ projectPath: PROJECT }, host);
        await receive({ type: "ready" });
        await receive({ type: "apply",
            setup: { ...NEW_DATA.setup, name: "diagram 1" } });

        expect(applied).toEqual([]);
        expect(posted()).toContainEqual({ type: "applyFailed",
            message: "The project has a diagram diagram 1 already." });
    });

    it("stays open with msm's refusal", async () => {
        const { host } = createHost({ apply: new Error("refused") });

        await DiagramSetupPanel.show({ projectPath: PROJECT }, host);
        await receive({ type: "ready" });
        await receive({ type: "apply", setup: NEW_DATA.setup });

        expect(posted()).toContainEqual({ type: "applyFailed",
            message: "refused" });
        expect(currentPanel().disposed).toBe(false);
    });
});
