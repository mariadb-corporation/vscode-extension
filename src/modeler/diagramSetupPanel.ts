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
 * The Diagram Setup editor's panel: one per diagram of an MSM project, and
 * one per project for a new diagram, in the editor group below the one the
 * user worked in, as the table editor's.
 */

import * as vscode from "vscode";

import { columnBelowActive } from "../webview/columnBelowActive.js";
import { DialogPanel } from "../webview/dialogPanel.js";
import { buildWebviewHtml } from "../webview/html.js";
import { errorText } from "../text.js";
import { setupProblems, type IDiagramSetup } from "./diagramSetup.js";
import type {
    DiagramSetupHostMessage,
    DiagramSetupWebviewMessage,
    IDiagramSetupData,
} from "./diagramSetupProtocol.js";

/** What the editor is of: a project's diagram, or a new one. */
export interface IDiagramSetupTarget {
    projectPath: string;
    /** The diagram; left out for a new one. */
    diagram?: string;
}

/** What a Diagram Setup editor needs of the extension. */
export interface IDiagramSetupHost {
    extensionUri: vscode.Uri;
    /** @returns What the page starts from, read from the project. */
    read(): Promise<IDiagramSetupData>;
    /**
     * Creates the diagram, or sets it up. Rejects where msm refused.
     *
     * @param setup The setup as entered.
     * @param data What the page started from.
     */
    apply(setup: IDiagramSetup, data: IDiagramSetupData): Promise<void>;
    log(message: string): void;
}

/** The view type the panel is registered under. */
export const DIAGRAM_SETUP_VIEW_TYPE = "mariadb.diagramSetup";

/**
 * @param target A diagram, or a new one.
 *
 * @returns Its editor's key: one editor each.
 */
const setupKey = (target: IDiagramSetupTarget): string => {
    return `${target.projectPath}\0${target.diagram ?? ""}`;
};

/**
 * @param target A diagram, or a new one.
 *
 * @returns Its editor's title.
 */
const setupTitle = (target: IDiagramSetupTarget): string => {
    return target.diagram === undefined
        ? "New Schema Diagram" : `Diagram Setup ${target.diagram}`;
};

/** One diagram's setup. */
export class DiagramSetupPanel
    extends DialogPanel<DiagramSetupHostMessage, DiagramSetupWebviewMessage> {
    static readonly #open = new Map<string, DiagramSetupPanel>();
    /** The editors being opened: asked for again, they are waited for. */
    static readonly #opening = new Map<string, Promise<void>>();

    /** What the page was loaded with: what an Apply is checked against. */
    #data?: IDiagramSetupData;

    private constructor(
        private readonly target: IDiagramSetupTarget,
        private readonly host: IDiagramSetupHost,
        column: vscode.ViewColumn,
    ) {
        const title = setupTitle(target);
        super(DIAGRAM_SETUP_VIEW_TYPE, title, host.extensionUri, column);
        this.panel.iconPath = {
            light: vscode.Uri.joinPath(host.extensionUri, "images", "light",
                "toolbar-diagram-setup.svg"),
            dark: vscode.Uri.joinPath(host.extensionUri, "images", "dark",
                "toolbar-diagram-setup.svg"),
        };
        this.panel.webview.html = buildWebviewHtml(this.panel.webview,
            host.extensionUri, "diagramSetup", title);
    }

    /**
     * Opens a diagram's setup, or shows the one open.
     *
     * @param target The diagram, or a new one.
     * @param host What the editor needs of the extension.
     *
     * @returns Once it is open.
     */
    public static async show(
        target: IDiagramSetupTarget,
        host: IDiagramSetupHost,
    ): Promise<void> {
        const key = setupKey(target);
        const open = DiagramSetupPanel.#open.get(key);
        if (open !== undefined) {
            open.panel.reveal(open.panel.viewColumn, false);

            return;
        }
        const opening = DiagramSetupPanel.#opening.get(key);
        if (opening !== undefined) {
            return opening;
        }
        const created = (async (): Promise<void> => {
            DiagramSetupPanel.#open.set(key, new DiagramSetupPanel(target,
                host, await columnBelowActive()));
        })().finally(() => { DiagramSetupPanel.#opening.delete(key); });
        DiagramSetupPanel.#opening.set(key, created);

        return created;
    }

    /** Closes every editor. Used when the extension shuts down. */
    public static disposeAll(): void {
        for (const editor of [...DiagramSetupPanel.#open.values()]) {
            editor.close();
        }
    }

    protected onDisposed(): void {
        const key = setupKey(this.target);
        if (DiagramSetupPanel.#open.get(key) === this) {
            DiagramSetupPanel.#open.delete(key);
        }
    }

    protected async onMessage(
        message: DiagramSetupWebviewMessage,
    ): Promise<void> {
        switch (message.type) {
            case "ready": {
                await this.#load();
                break;
            }

            case "apply": {
                await this.#apply(message.setup);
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

    /** @returns What the editor is of, in a message. */
    #what(): string {
        return this.target.diagram === undefined
            ? `the project ${this.target.projectPath} for a new diagram`
            : `the diagram ${this.target.diagram} of `
                + this.target.projectPath;
    }

    /**
     * Creates the diagram or sets it up, and closes the editor.
     *
     * @param setup The setup as it is on screen.
     *
     * @returns Nothing.
     */
    async #apply(setup: IDiagramSetup): Promise<void> {
        const data = this.#data;
        if (data === undefined) {
            this.post({ type: "busy", busy: false });

            return;
        }
        // Checked again here, not taken from the page.
        const problem = setupProblems(setup, data.others, data.extent)[0];
        if (problem !== undefined) {
            this.post({ type: "applyFailed", message: problem });
            this.post({ type: "busy", busy: false });

            return;
        }
        await this.runBusy(async () => {
            await this.host.apply({ ...setup, name: setup.name.trim() }, data);
        }, {
            message: (text) => {
                return { type: "applyFailed", message: text };
            },
            log: (text) => {
                this.host.log(`Could not ${data.isNew ? "create" : "set up"} `
                    + `${this.#what()}: ${text}`);
            },
        });
    }
}
