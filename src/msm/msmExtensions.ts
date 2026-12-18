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

import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

import * as vscode from "vscode";

import { reportError } from "../errorMessages.js";
import { counted, errorText } from "../text.js";
import type { IMsmApi, IMsmExtensionRun } from "../mcp/msmApi.js";
import { msmToolArgs } from "../mcp/msmApi.js";
import {
    diagramDocumentOf,
    type ISchemaDefinition,
    schemaDefinitionOf,
} from "../modeler/modelFormat.js";
import type { ActionPutter } from "../restd/actionGroup.js";
import { DialogPanel, pickFolder } from "../webview/dialogPanel.js";
import { buildWebviewHtml } from "../webview/html.js";
import type {
    ExtensionHostMessage,
    ExtensionWebviewMessage,
    IExtensionFile,
    IExtensionLoadMessage,
} from "./extensionProtocol.js";
import {
    EXTENSION_TARGETS,
    type IExtensionItem,
    MSM_EXTENSION_ROWS_KEY,
    MSM_RUN_EXTENSION_COMMAND,
    namesOf,
    offeredFor,
} from "./extensionWizard.js";
import { DIFFED, MSM_PROJECT_CONTEXT } from "../tree/msmProjectsTreeProvider.js";
import {
    diagramContextValue,
    objectContextValue,
    schemaContextValue,
} from "../tree/schemaTree.js";
import { msmAction, msmCall } from "./msmCommands.js";
import { schemaOfFolder } from "./msmFields.js";
import { projectRelative } from "./referenceRemoval.js";

/**
 * MSM extensions: shell plugin functions declared with `msm=`, offered on
 * the MSM Projects view's rows and the diagrams' figures whose kind one
 * of them targets, and run from the MSM Extension wizard.
 */

/**
 * @param targets The targets the installed extensions have.
 *
 * @returns The context values of the rows they are offered on, as the MSM
 *          Projects view builds them: a project's, its schema's (compared
 *          or not), its objects' of those kinds and its diagrams'. A referenced schema's
 *          rows have other values, so never get it.
 */
export const extensionRowsOf = (targets: readonly string[]): string[] => {
    return targets.flatMap((target) => {
        switch (target) {
            case "project": {
                return [MSM_PROJECT_CONTEXT];
            }

            case "schema": {
                const schema = schemaContextValue("mariadbMsm");

                return [schema, `${schema}${DIFFED}`];
            }

            case "diagram": {
                return [diagramContextValue("mariadbMsm")];
            }

            default: {
                return [objectContextValue("mariadbMsm", target)];
            }
        }
    });
};

/** What the extensions need of the rest of the extension. */
export interface IMsmExtensionsHost {
    extensionUri: vscode.Uri;
    msmApi(): Promise<IMsmApi>;
    /** The listed projects' folders that exist. */
    projectPaths(): Promise<string[]>;
    /** A project's snapshot; nothing where it has none. */
    snapshot(projectPath: string): Promise<ISchemaDefinition | undefined>;
    /** A project's files were written: the trees and viewers read it again. */
    written(projectPath: string): Promise<void>;
    /** Sets a context key; VS Code's command. */
    setContext(key: string, value: unknown): Thenable<unknown>;
    put: ActionPutter;
    showActions(connection: string): void;
    log(message: string): void;
}

/**
 * What the command is run on: a tree row, a figure's object, or a diagram
 * with its selected figures.
 */
export interface IExtensionTarget {
    projectPath: string;
    item: IExtensionItem;
}

/**
 * @param node A row of the MSM Projects view.
 *
 * @returns What the wizard is opened on; undefined for any other row.
 */
export const extensionTargetOf = (
    node: unknown,
): IExtensionTarget | undefined => {
    if (typeof node !== "object" || node === null) {
        return undefined;
    }
    const row = node as { kind?: string; projectPath?: string;
        project?: { projectPath?: string }; objectType?: string;
        name?: string; referenced?: unknown; reference?: unknown };
    switch (row.kind) {
        case "project": {
            return row.project?.projectPath === undefined ? undefined
                : { projectPath: row.project.projectPath,
                    item: { kind: "project" } };
        }

        case "diagram": {
            return row.projectPath === undefined || row.name === undefined
                ? undefined
                : { projectPath: row.projectPath,
                    item: { kind: "diagram", name: row.name, figures: [] } };
        }

        case "schema": {
            return row.projectPath === undefined || row.referenced !== undefined
                ? undefined
                : { projectPath: row.projectPath, item: { kind: "schema" } };
        }

        case "object": {
            return row.projectPath === undefined || row.reference !== undefined
                || row.objectType === undefined || row.name === undefined
                ? undefined
                : { projectPath: row.projectPath,
                    item: { kind: row.objectType, name: row.name } };
        }

        default: {
            return undefined;
        }
    }
};

/**
 * @param projectPath The project folder.
 * @param file A file msm wrote, absolute.
 *
 * @returns How the result lists it: relative to the project where in it.
 */
const fileOf = (projectPath: string, file: string): IExtensionFile => {
    const inside = projectRelative(projectPath, file);

    return { path: file, label: inside.startsWith("..") || isAbsolute(inside)
        ? file : inside };
};

/**
 * @param item What the wizard was opened on.
 * @param schema The project's schema.
 *
 * @returns How the wizard names it.
 */
const itemLabel = (item: IExtensionItem, schema: string): string => {
    switch (item.kind) {
        case "project": {
            return `the project ${schema}`;
        }

        case "schema": {
            return `the schema ${schema}`;
        }

        case "diagram": {
            const count = item.figures?.length ?? 0;

            return `the diagram ${item.name ?? ""}${count === 0 ? ""
                : ` (${counted(count, "figure")} selected)`}`;
        }

        default: {
            return `the ${item.kind} ${item.name ?? ""}`;
        }
    }
};

export class MsmExtensions implements vscode.Disposable {
    /** The targets some installed extension has. */
    #targets: readonly string[] = [];
    #listed = false;
    /**
     * Whether the server is up, as far as the listings go: a project list
     * changing must not start one the user stopped.
     */
    #up = false;
    #refreshing: Promise<void> | undefined;
    /** Counts the listings and stops: only the latest one's answer is kept. */
    #generation = 0;
    readonly #changed = new vscode.EventEmitter<readonly string[]>();

    /** The targets changed: the viewers' figure menus follow. */
    public readonly onDidChangeTargets = this.#changed.event;

    public constructor(private readonly host: IMsmExtensionsHost) {}

    /** @returns The targets some installed extension has. */
    public get targets(): readonly string[] {
        return this.#targets;
    }

    /**
     * Reads the installed extensions again, from one msm.list_extensions
     * call: they and their targets are the same for every project, so any
     * listed project's folder does. Without a project nothing is asked
     * (no row would show the button); an unknown tool, or a failure,
     * offers none.
     */
    public refresh(): Promise<void> {
        // The latest listing has the say: one still under way from before
        // a stop, or a restart, is dropped when it answers.
        this.#up = true;
        this.#generation += 1;
        const generation = this.#generation;
        const refreshing = (async () => {
            const [projectPath] = await this.host.projectPaths();
            if (generation !== this.#generation) {
                return;
            }
            this.#listed = projectPath !== undefined;
            const targets = projectPath === undefined ? []
                : await this.#targetsOf(projectPath);
            if (generation === this.#generation) {
                this.#set(targets);
            }
        })();
        this.#refreshing = refreshing;
        const settled = (): void => {
            if (this.#refreshing === refreshing) {
                this.#refreshing = undefined;
            }
        };
        refreshing.then(settled, settled);

        return refreshing;
    }

    /**
     * The project list changed: where the extensions were never listed for
     * want of a project, they are now, while the server is up.
     */
    public projectsChanged(): void {
        if (this.#up && !this.#listed && this.#refreshing === undefined) {
            void this.refresh();
        }
    }

    /** The server stopped: nothing is offered until it is up again. */
    public stopped(): void {
        this.#generation += 1;
        this.#up = false;
        this.#listed = false;
        this.#set([]);
    }

    /**
     * @param projectPath A project.
     *
     * @returns The targets its extensions have; none on a failure.
     */
    async #targetsOf(projectPath: string): Promise<string[]> {
        try {
            const { extensions } = await (await this.host.msmApi())
                .listExtensions(projectPath);
            const targets = new Set(extensions.flatMap((extension) => {
                return extension.targets;
            }));

            return EXTENSION_TARGETS.filter((target) => {
                return targets.has(target);
            });
        } catch (error) {
            this.host.log(`The MSM extensions could not be listed: ${
                errorText(error)}`);

            return [];
        }
    }

    /** @param targets The targets to offer. */
    #set(targets: readonly string[]): void {
        if (JSON.stringify(targets) === JSON.stringify(this.#targets)) {
            return;
        }
        this.#targets = targets;
        void this.host.setContext(MSM_EXTENSION_ROWS_KEY,
            extensionRowsOf(targets));
        this.#changed.fire(targets);
    }

    /**
     * Opens the MSM Extension wizard on a row or a figure's object, with
     * the extensions offered for its kind.
     *
     * @param target What it is opened on.
     */
    public async open(target: IExtensionTarget): Promise<void> {
        const load = await this.#load(target);
        if (load.extensions.length === 0) {
            void vscode.window.showInformationMessage(
                `No MSM extension is offered for ${load.itemLabel}.`);

            return;
        }
        const { schema } = load;
        ExtensionWizardPanel.show(this.host.extensionUri, load, {
            load: () => { return this.#load(target); },
            run: (message) => {
                return this.#run(target.projectPath, schema, message);
            },
            log: this.host.log,
            projectPath: target.projectPath,
        });
    }

    /**
     * @param projectPath The project folder.
     * @param item What the wizard is opened on.
     *
     * @returns The project's snapshot, and the item: a diagram's with only
     *          the selected figures the diagram still has, as a run can
     *          take them away. Its read brings the snapshot along; where
     *          it fails, the figures stay, and msm drops the gone ones
     *          with a warning.
     */
    async #current(projectPath: string, item: IExtensionItem): Promise<{
        snapshot: ISchemaDefinition | undefined; item: IExtensionItem }> {
        const figures = item.figures ?? [];
        if (item.kind === "diagram" && item.name !== undefined
            && figures.length > 0) {
            try {
                const rows = await (await this.host.msmApi())
                    .getSchemaDiagrams(projectPath, item.name);
                const ids = new Set(diagramDocumentOf(rows, item.name)?.figures
                    .map((figure) => { return figure.id; }));

                return { snapshot: schemaDefinitionOf(rows), item: { ...item,
                    figures: figures.filter((id) => { return ids.has(id); }) } };
            } catch (error) {
                this.host.log(`The diagram ${item.name} could not be read: ${
                    errorText(error)}`);
            }
        }

        return { snapshot: await this.host.snapshot(projectPath), item };
    }

    /**
     * @param target What the wizard is opened on.
     *
     * @returns What it shows: the extensions offered with the project's
     *          last runs, read now, and the project's objects.
     */
    async #load(target: IExtensionTarget): Promise<IExtensionLoadMessage> {
        const { projectPath } = target;
        const [list, { snapshot, item }] = await Promise.all([
            (await this.host.msmApi()).listExtensions(projectPath),
            this.#current(projectPath, target.item),
        ]);
        const schema = snapshot?.schema ?? schemaOfFolder(projectPath);
        const triggerTables = Object.fromEntries((snapshot?.triggers ?? [])
            .map((trigger) => { return [trigger.name, trigger.table]; }));
        const table = item.kind === "trigger" && item.name !== undefined
            ? triggerTables[item.name] : undefined;

        return {
            type: "load",
            schema,
            item: table === undefined ? item : { ...item, table },
            itemLabel: itemLabel(item, schema),
            extensions: offeredFor(list.extensions, item.kind),
            problems: list.problems,
            names: namesOf(snapshot),
            triggerTables,
        };
    }

    /**
     * Runs an extension as an action of the General Actions, once the user
     * agreed to what it takes away; the project is read again after.
     *
     * @param projectPath The project folder.
     * @param schema The project's schema.
     * @param message What the wizard asks for.
     *
     * @returns What msm answered, and the files as the wizard lists them;
     *          undefined where the user declined.
     */
    async #run(
        projectPath: string,
        schema: string,
        message: Extract<ExtensionWebviewMessage, { type: "run" }>,
    ): Promise<{ run: IMsmExtensionRun; files: IExtensionFile[] }
        | undefined> {
        const { extension, caption, selection, options, removal } = message;
        if (removal !== undefined) {
            const answer = await vscode.window.showWarningMessage(
                `Run ${caption} on ${schema}?`,
                { modal: true, detail: removal }, "Run");
            if (answer !== "Run") {
                return undefined;
            }
        }
        const api = await this.host.msmApi();
        const run = await msmAction(this.host, {
            doing: `Running ${caption} on MSM project ${schema}`,
            done: `Ran ${caption} on MSM project ${schema}`,
        }, msmCall("msm.run_extension", msmToolArgs.runExtension(extension,
            projectPath, selection, options)), () => {
            return api.runExtension(extension, projectPath, selection, options);
        }, (answer) => { return answer.message; });
        // The snapshot is dropped at once; the open diagrams' reload is not
        // waited for, so the page reads the new last run sooner.
        void this.host.written(projectPath).catch((error: unknown) => {
            this.host.log(`The MSM project could not be read again: ${
                errorText(error)}`);
        });

        return { run, files: run.files.map((file) => {
            return fileOf(projectPath, file);
        }) };
    }

    /**
     * Opens the wizard, reporting a failure: the command's and the
     * figures' menus' way in.
     *
     * @param target What it is opened on.
     */
    public async run(target: IExtensionTarget): Promise<void> {
        try {
            await this.open(target);
        } catch (error) {
            reportError(this.host.log, error, "open the MSM Extension wizard");
        }
    }

    /**
     * @returns The command, on the MSM Projects view's rows (where the
     *          targets context key offers it).
     */
    public register(): vscode.Disposable[] {
        return [
            vscode.commands.registerCommand(MSM_RUN_EXTENSION_COMMAND,
                async (node: unknown) => {
                    const target = extensionTargetOf(node);
                    if (target !== undefined) {
                        await this.run(target);
                    }
                }),
        ];
    }

    public dispose(): void {
        this.#changed.dispose();
        ExtensionWizardPanel.disposeCurrent();
    }
}

/** What the wizard asks of the extension. */
interface IExtensionWizardHost {
    /** Reads what it shows again: after a run, the new last run. */
    load(): Promise<IExtensionLoadMessage>;
    run(message: Extract<ExtensionWebviewMessage, { type: "run" }>):
        Promise<{ run: IMsmExtensionRun; files: IExtensionFile[] }
            | undefined>;
    log(message: string): void;
    /** The project folder: a relative folder path is its. */
    projectPath: string;
}

export const MSM_EXTENSION_VIEW_TYPE = "mariadb.msmExtension";

/**
 * The MSM Extension wizard, in an editor: one at a time, as the other
 * dialogs are. It stays open after a run, showing what the run did.
 */
export class ExtensionWizardPanel
    extends DialogPanel<ExtensionHostMessage, ExtensionWebviewMessage> {
    static #current: ExtensionWizardPanel | undefined;

    private constructor(
        extensionUri: vscode.Uri,
        private load: IExtensionLoadMessage,
        private readonly host: IExtensionWizardHost,
    ) {
        const title = `MSM Extension - ${load.schema}`;
        super(MSM_EXTENSION_VIEW_TYPE, title, extensionUri);
        this.panel.webview.html = buildWebviewHtml(this.panel.webview,
            extensionUri, "msmExtension", title);
    }

    /**
     * Opens the wizard, replacing one that is open.
     *
     * @param extensionUri The extension's folder.
     * @param load What it shows.
     * @param host What it does.
     */
    public static show(
        extensionUri: vscode.Uri,
        load: IExtensionLoadMessage,
        host: IExtensionWizardHost,
    ): void {
        ExtensionWizardPanel.disposeCurrent();
        ExtensionWizardPanel.#current = new ExtensionWizardPanel(extensionUri,
            load, host);
    }

    public static disposeCurrent(): void {
        ExtensionWizardPanel.#current?.close();
    }

    protected onDisposed(): void {
        if (ExtensionWizardPanel.#current === this) {
            ExtensionWizardPanel.#current = undefined;
        }
    }

    protected async onMessage(message: ExtensionWebviewMessage): Promise<void> {
        switch (message.type) {
            case "ready": {
                this.post(this.load);
                break;
            }

            case "run": {
                await this.#run(message);
                break;
            }

            case "browse": {
                // Sent as typed or picked: msm resolves a relative one
                // against the project folder, as the picker starts there.
                const current = message.current.trim().replace(/^~(?=$|\/)/,
                    homedir());
                const path = await pickFolder("Select a Folder",
                    current === "" || isAbsolute(current) ? current
                        : resolve(this.host.projectPath, current));
                if (path !== undefined) {
                    this.post({ type: "browsed", name: message.name, path });
                }
                break;
            }

            case "openFile": {
                try {
                    await vscode.window.showTextDocument(
                        vscode.Uri.file(message.path), { preview: false });
                } catch (error) {
                    const text = `${message.path} could not be opened: ${
                        errorText(error)}`;
                    this.host.log(text);
                    this.post({ type: "error", message: text });
                }
                break;
            }

            case "close": {
                this.close();
                break;
            }

            default:
        }
    }

    /** @param message The run asked for. */
    async #run(
        message: Extract<ExtensionWebviewMessage, { type: "run" }>,
    ): Promise<void> {
        this.post({ type: "busy", busy: true });
        try {
            const done = await this.host.run(message);
            if (done === undefined) {
                return;
            }
            // The last run is the one just made: the page starts from it.
            try {
                this.load = await this.host.load();
                this.post(this.load);
            } catch (error) {
                this.host.log(`The MSM extensions could not be read again: ${
                    errorText(error)}`);
            }
            this.post({ type: "result", message: done.run.message,
                warnings: done.run.warnings, diagrams: done.run.diagrams,
                files: done.files });
        } catch (error) {
            const text = errorText(error);
            this.host.log(`MSM Extension failed: ${text}`);
            this.post({ type: "error", message: text });
        } finally {
            this.post({ type: "busy", busy: false });
        }
    }
}
