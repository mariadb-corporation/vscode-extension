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

import type {
    DiagramItem,
    DiagramItemChange,
} from "../details/objectDetails.js";
import * as vscode from "vscode";

import type { IMsmContext, IMsmSelected } from "../api/extensionApi.js";
import { reportError } from "../errorMessages.js";
import { buildWebviewHtml, webviewOptions } from "../webview/html.js";
import { errorText } from "../text.js";
import type { IDetailEdits } from "../details/detailEdits.js";
import type { DiagramViews } from "./diagramViews.js";
import type { IMsmApi, IMsmSchemaEdit } from "../mcp/msmApi.js";
import type { IProjectDiffs } from "../msm/projectDiffs.js";
import type { IFolderMemento } from "../tree/customFolders.js";
import { pickComparison } from "./diffPicker.js";
import type {
    DiffObjects,
    IDiagramDiff,
    IDiagramDocument,
    IDiffReport,
    ISchemaModel,
} from "./modelFormat.js";
import {
    againstOf,
    compareOptions,
    comparisonKey,
    comparisonOf,
    diagramDiffOf,
    diffPlaceOf,
    editedObjects,
    mergeDiffReports,
    sameComparison,
    unionObjects,
    type DiffComparison,
} from "./schemaDiff.js";
import { isStaleSnapshot, type IModelSource } from "./modelSources.js";
import type {
    DiagramObjectRef,
    IRestObjectPaths,
    ISchemaObjectRef,
    ModelerHostMessage,
    ModelerTarget,
    ModelerWebviewMessage,
} from "./modelerProtocol.js";
import type { IDiagramSetup } from "./diagramSetup.js";
import type { IExtensionItem } from "../msm/extensionWizard.js";

/**
 * The webview panels of the schema diagram viewer: one per schema of a
 * connection, or per MSM project, opened on one of its diagrams. Opening
 * another diagram of the same schema shows it in the panel that is up.
 * Where the model comes from, and where changes go, is its source's
 * business (`modelSources.ts`).
 *
 * What is drawn, and how, lives in the webview (`webview/src/modeler/`).
 */

/**
 * Changes an item of the diagram it was selected on.
 *
 * @param id The item.
 * @param change What changes.
 */
export type DiagramItemEditor = (id: string, change: DiagramItemChange)
    => void;

/** What a panel needs from the outside, so a test can supply its own. */
export interface IModelerHost {
    log(message: string): void;
    /**
     * Called once msm made a schema edit, or refused one as the project
     * changed meanwhile: the trees drawing the schema's objects read them
     * again.
     */
    schemaChanged?(target: ModelerTarget): void;
    /**
     * Called as the figures selected change: the schema objects they
     * show, and what the viewer shows (whose schema they are of).
     */
    selected?(target: ModelerTarget, objects: ISchemaObjectRef[],
        item?: DiagramItem, edit?: DiagramItemEditor): void;
    /** The one item selected changed: moved, resized, undone. */
    itemChanged?(target: ModelerTarget, item?: DiagramItem): void;
    /**
     * The objects of the last drag from a tree, as `text/uri-list`, once:
     * what rows dropped on the page were.
     */
    draggedObjects?(): string | undefined;
    /**
     * Objects of another MSM project dropped on a project's diagram: the
     * same objects as a schema the project references, once it does -
     * linking that project where the user agrees - and the model shown
     * read again with it; nothing where they are not to be placed.
     */
    referencedObjects?(projectPath: string, from: string,
        objects: ISchemaObjectRef[]): Promise<ISchemaObjectRef[] | undefined>;
    /** Opens a table of the shown schema in the table editor. */
    editTable?(target: ModelerTarget, table: string): void;
    /** Opens the Diagram Setup editor of a project's diagram. */
    diagramSetup?(target: ModelerTarget): void;
    /** The targets the installed MSM extensions have. */
    extensionTargets?(): readonly string[];
    /**
     * Run MSM Extension... on an object of a project's figure, or on a
     * diagram with its selected figures and the objects they show.
     */
    runExtension?(target: ModelerTarget, item: IExtensionItem): void;
    /** Opens a project's REST object in the REST Object dialog. */
    editRestObject?(target: ModelerTarget, object: IRestObjectPaths): void;
    /** How each diagram was last looked at, kept by VS Code. */
    views?: DiagramViews;
    /** What comparing a schema for its diff needs; none, no diff. */
    diff?: IDiffHost;
}

/** What a panel needs to compare its schema for its diff. */
export interface IDiffHost {
    msmApi(): Promise<IMsmApi>;
    /**
     * Opens the session comparisons run on, on a connection.
     * @param uri The connection.
     * @returns The session's id.
     */
    connect(uri: string): Promise<string>;
    /** The stored connections, to compare a project with a server's schema. */
    connections(): Promise<Array<{ uri: string; caption: string }>>;
    /** @returns What a connection is shown as. */
    caption(uri: string): Promise<string>;
    /** Where each source's last comparison is kept. */
    state: IFolderMemento;
    /**
     * A project's diagram compared its schema: the MSM Projects view marks
     * the schema's rows with the diff too.
     */
    shown?(projectPath: string, comparison: DiffComparison,
        diff: IDiagramDiff): void;
    /**
     * @param projectPath A project.
     *
     * @returns The diffs the MSM Projects view keeps of it: its own
     *          schema's, which a compare there made or this panel's, and
     *          its referenced schemas' (lower-cased names), whose figures
     *          the diagram marks with them.
     */
    kept?(projectPath: string): IProjectDiffs;
}

/** A panel's diff: what it was compared with, and what was found. */
interface IShownDiff {
    comparison: DiffComparison;
    /** What the diagram's own connection is shown as, for a live schema. */
    caption: string;
    report: IDiffReport;
    /** Whether the schema changed since in a way no edit here says. */
    stale: boolean;
}

/**
 * @param objects The schema objects of the figures selected.
 * @param item The one item selected, where only one is.
 *
 * @returns What the extension API says is selected.
 */
export const selectedOf = (objects: readonly ISchemaObjectRef[],
    item?: DiagramItem): IMsmSelected[] => {
    const selected: IMsmSelected[] = objects.map((object) => {
        return { kind: object.type, name: object.name };
    });
    if (item?.kind === "layer") {
        selected.push({ kind: "layer", name: item.name });
    } else if (item?.kind === "figure" && item.rest !== undefined) {
        selected.push({ kind: "rest", name: item.rest.object });
    }

    return selected;
};

/** The view type the panels are registered under. */
export const MODELER_VIEW_TYPE = "mariadb.modelViewer";

/**
 * @param schema The schema.
 * @param diagram The diagram shown.
 *
 * @returns The panel's title.
 */
const modelerTitle = (schema: string, diagram: string): string => {
    return `${diagram} (${schema})`;
};

/**
 * Lays a diagram out again, as the toolbar's menu and the diagram's row in
 * the MSM Projects view ask: after asking, as the positions it had are not
 * kept. The source's panel, where one is up, reads it again.
 *
 * @param source The project's diagrams.
 * @param name The diagram.
 * @param log Where a failure is logged.
 *
 * @returns Whether it was laid out.
 */
export const layOutDiagram = async (
    source: IModelSource,
    name: string,
    log: (message: string) => void,
): Promise<boolean> => {
    if (source.layoutDiagram === undefined) {
        return false;
    }
    const confirmed = await vscode.window.showWarningMessage(
        `Lay out the diagram '${name}' automatically?`,
        { modal: true, detail: "msm places every table, view, sequence and "
            + "group figure anew, and connects foreign keys not drawn yet. "
            + "Figures on a layer, notes and images keep their place. The "
            + "places the figures have now cannot be restored." },
        "Auto Layout",
    );
    if (confirmed !== "Auto Layout") {
        return false;
    }
    try {
        await source.layoutDiagram(name);
    } catch (error) {
        reportError(log, error, `lay out the diagram ${name}`);

        return false;
    }
    await ModelerPanel.reload(source);

    return true;
};

/** A schema diagram viewer. */
export class ModelerPanel {
    static readonly #open = new Map<string, ModelerPanel>();
    /** The project panel last in front, which the extension API reports. */
    static #front?: ModelerPanel;
    static readonly #contextChanged = new vscode.EventEmitter<void>();
    /** What `msmContext` answered when the event last fired, as JSON. */
    static #contextSent = JSON.stringify(undefined);
    /** Fires as the project diagram in front, or its selection, changes. */
    public static readonly onDidChangeContext =
        ModelerPanel.#contextChanged.event;

    #panel: vscode.WebviewPanel;
    #disposables: vscode.Disposable[] = [];
    /** The diagram to show once the model is there. */
    #diagram: string;
    /** The model being read for the page's first `ready`. */
    #reading?: ReturnType<IModelSource["read"]>;
    /** The snapshot's hash schema edits are made against. */
    #sourceHash?: string;
    /** The schema edits under way, which run one at a time. */
    #editing: Promise<void> = Promise.resolve();
    /** Whether the page has the model: objects to place wait until then. */
    #loaded = false;
    /** The diagrams of the model last read. */
    #diagrams: string[] = [];
    /** The REST objects the page shows, as JSON. */
    #restSent?: string;
    /** Objects to place once the page has the model. */
    #toPlace: DiagramObjectRef[] = [];
    /** An item to show once the page has the model. */
    #toReveal?: { diagram: string; id: string };
    /** Whether to compare with the deployment once the page has the model. */
    #toCompare = false;
    /** What is selected on the diagram shown. */
    #selected: IMsmSelected[] = [];
    #schema: string;
    /** The diff shown, where the user asked for it. */
    #diff?: IShownDiff;
    /** Counts the comparisons started: an older one's answer is dropped. */
    #diffRun = 0;
    /** Whether a comparison of the whole schema is running. */
    #diffWhole = false;
    /**
     * Whether it is handing its diff to the MSM Projects view: it shows the
     * diff itself, not again as the view's diffs change.
     */
    #diffSharing = false;
    /**
     * The report of the diff the user hid: the MSM Projects view keeps it,
     * and it is not taken from there again.
     */
    #hiddenReport?: IDiffReport;
    /**
     * The objects a comparison of some objects under way was asked for,
     * and the ones whose findings it clears: a later one takes them along,
     * as the answer of this one is dropped.
     */
    #diffPartial?: { objects: DiffObjects; cleared: DiffObjects };
    /** The objects of the model last read, for a table's triggers. */
    #model?: Pick<ISchemaModel, "triggers">;

    private constructor(
        panel: vscode.WebviewPanel,
        private readonly source: IModelSource,
        diagram: string,
        private readonly host: IModelerHost,
    ) {
        this.#panel = panel;
        this.#diagram = diagram;
        this.#schema = source.schemaTitle;
    }

    /**
     * Shows a diagram: in the source's panel that is up, else in a new one.
     *
     * @param extensionUri The root of the installed extension.
     * @param source Where the model comes from.
     * @param diagram The diagram to show.
     * @param host What the panel needs from the extension.
     *
     * @returns Nothing.
     */
    public static show(
        extensionUri: vscode.Uri,
        source: IModelSource,
        diagram: string,
        host: IModelerHost,
    ): void {
        const open = ModelerPanel.#open.get(source.key);
        if (open !== undefined) {
            open.#showDiagram(diagram);
            open.#panel.reveal(vscode.ViewColumn.Active);

            return;
        }

        const title = modelerTitle(source.schemaTitle, diagram);
        const panel = vscode.window.createWebviewPanel(
            MODELER_VIEW_TYPE,
            title,
            vscode.ViewColumn.Active,
            {
                ...webviewOptions(extensionUri),
                // The scene is costly to build; keep it while the tab is
                // in the background.
                retainContextWhenHidden: true,
            },
        );
        ModelerPanel.#attach(extensionUri, panel, source, diagram, host);
    }

    /**
     * Takes a panel VS Code restored after a restart, which the webview's
     * state says the source of.
     *
     * @param extensionUri The root of the installed extension.
     * @param panel The panel.
     * @param source Where its model comes from.
     * @param diagram The diagram it showed.
     * @param host What the panel needs from the extension.
     *
     * @returns Nothing.
     */
    public static revive(
        extensionUri: vscode.Uri,
        panel: vscode.WebviewPanel,
        source: IModelSource,
        diagram: string,
        host: IModelerHost,
    ): void {
        const open = ModelerPanel.#open.get(source.key);
        if (open !== undefined) {
            // Restored twice: one panel per source.
            panel.dispose();

            return;
        }
        panel.webview.options = webviewOptions(extensionUri);
        ModelerPanel.#attach(extensionUri, panel, source, diagram, host);
    }

    static #attach(
        extensionUri: vscode.Uri,
        panel: vscode.WebviewPanel,
        source: IModelSource,
        diagram: string,
        host: IModelerHost,
    ): void {
        const title = modelerTitle(source.schemaTitle, diagram);
        panel.title = title;
        panel.webview.html = buildWebviewHtml(panel.webview, extensionUri,
            "modeler", title);

        const current = new ModelerPanel(panel, source, diagram, host);
        // Read while the page starts, not after.
        current.#reading = source.read();
        // A read the page never asks for (closed first) fails quietly.
        current.#reading.catch(() => { /* reported on ready */ });
        ModelerPanel.#open.set(source.key, current);
        source.onSaveState = (save) => {
            current.#post({ type: "saveState", save });
        };
        // A panel restored behind another tab is not the one in front.
        if (panel.active || ModelerPanel.#front === undefined) {
            current.#toFront();
        } else {
            ModelerPanel.#contextMayChange();
        }
        current.#disposables.push(
            panel.onDidChangeViewState(() => {
                if (panel.active) {
                    current.#toFront();
                } else {
                    ModelerPanel.#contextMayChange();
                }
            }),
            panel.webview.onDidReceiveMessage((message: unknown) => {
                void current.#handle(message as ModelerWebviewMessage);
            }),
            panel.onDidDispose(() => { current.dispose(); }),
        );
    }

    #post(message: ModelerHostMessage): void {
        void this.#panel.webview.postMessage(message);
    }

    /** The diagram shown, and the tab's title with it. */
    #setDiagram(name: string): void {
        if (name !== this.#diagram) {
            this.#selected = [];
        }
        this.#diagram = name;
        this.#panel.title = modelerTitle(this.#schema, name);
        ModelerPanel.#contextMayChange();
    }

    /** Whether the panel shows a project's diagrams, not a live schema's. */
    get #isProject(): boolean {
        return this.source.target(this.#diagram).kind === "project";
    }

    /** Makes this panel the one the extension API reports, if a project's. */
    #toFront(): void {
        if (this.#isProject) {
            ModelerPanel.#front = this;
        }
        ModelerPanel.#contextMayChange();
    }

    /**
     * Tells the extension API's listeners where `msmContext` answers
     * differently now: a selection redrawn or a tab clicked in again
     * changes nothing for them.
     */
    static #contextMayChange(): void {
        const now = JSON.stringify(ModelerPanel.msmContext());
        if (now !== ModelerPanel.#contextSent) {
            ModelerPanel.#contextSent = now;
            ModelerPanel.#contextChanged.fire();
        }
    }

    /**
     * @returns The MSM project diagram last in front, for the extension
     *          API; undefined where no project's diagram is open.
     */
    public static msmContext(): IMsmContext | undefined {
        const panel = ModelerPanel.#front;
        const target = panel?.source.target(panel.#diagram);
        if (panel === undefined || target?.kind !== "project") {
            return undefined;
        }

        return {
            project: target.projectPath,
            schema: panel.#schema,
            diagram: panel.#diagram,
            active: panel.#panel.active,
            visible: panel.#panel.visible,
            selection: panel.#selected.map((selected) => {
                return { ...selected };
            }),
        };
    }

    #showDiagram(name: string): void {
        this.#setDiagram(name);
        this.#post({ type: "showDiagram", name });
    }

    async #handle(message: ModelerWebviewMessage): Promise<void> {
        switch (message.type) {
            case "ready": {
                await this.#load();
                break;
            }

            case "diagramShown": {
                this.#setDiagram(message.name);
                break;
            }

            case "viewChanged": {
                void this.host.views?.keep(this.source.key, message.diagram,
                    message.view);
                break;
            }

            case "diagramChanged": {
                this.source.changed?.(message.document);
                break;
            }

            case "imageWanted": {
                await this.#sendImage(message.diagram, message.figureId);
                break;
            }

            case "selection": {
                this.#selected = selectedOf(message.objects, message.item);
                ModelerPanel.#contextMayChange();
                this.host.selected?.(this.source.target(this.#diagram),
                    message.objects, message.item, (id, change) => {
                        // Object Details outlives a panel closed meanwhile.
                        if (ModelerPanel.#open.get(this.source.key) === this) {
                            this.#post({ type: "changeItem", id, change });
                        }
                    });
                break;
            }

            case "item": {
                this.host.itemChanged?.(this.source.target(this.#diagram),
                    message.item);
                break;
            }

            case "editTable": {
                this.host.editTable?.(this.source.target(this.#diagram),
                    message.table);
                break;
            }

            case "runExtension": {
                const { type: _type, ...item } = message;
                this.host.runExtension?.(this.source.target(this.#diagram),
                    item);
                break;
            }

            case "editRestObject": {
                this.host.editRestObject?.(this.source.target(this.#diagram),
                    { service: message.service, schema: message.schema,
                        object: message.object });
                break;
            }

            case "diagramSetup": {
                this.host.diagramSetup?.(this.source.target(message.diagram));
                break;
            }

            case "layoutDiagram": {
                await layOutDiagram(this.source, message.diagram,
                    this.host.log);
                break;
            }

            case "pointerArrived": {
                // Only right after a drag from a tree; otherwise nothing.
                const uriList = this.host.draggedObjects?.();
                if (uriList !== undefined) {
                    this.host.log("Placing the objects dragged from a tree "
                        + "where the pointer came back into the diagram.");
                    this.#post({ type: "treeDropped", uriList,
                        x: message.x, y: message.y });
                }
                break;
            }

            case "referenceDrop": {
                const target = this.source.target(this.#diagram);
                if (target.kind !== "project") {
                    break;
                }
                const objects = await this.host.referencedObjects?.(
                    target.projectPath, message.projectPath, message.objects);
                if (objects !== undefined && objects.length > 0) {
                    this.#panel.reveal(undefined, false);
                    this.#post({ type: "placeObjects", objects,
                        ...(message.at === undefined ? {} : { at: message.at }) });
                }
                break;
            }

            case "treeDrop": {
                const uriList = this.host.draggedObjects?.() ?? "";
                // What reached the page, should a drop place nothing.
                this.host.log(`A drop on the diagram carried `
                    + `${message.types.join(", ") || "no types"}; `
                    + (uriList === "" ? "no objects were dragged from a tree"
                        : `objects dragged from a tree: `
                            + uriList.split(/\r?\n/u).length));
                this.#post({ type: "treeDropped", uriList,
                    x: message.x, y: message.y });
                break;
            }

            case "requestDiff": {
                await this.#requestDiff(message.pick === true);
                break;
            }

            case "clearDiff": {
                // The page hid it already.
                this.#hiddenReport = this.#diff?.report;
                this.#diff = undefined;
                this.#diffRun++;
                this.#diffPartial = undefined;
                break;
            }

            case "schemaEdit": {
                // One after the other: each is made against the snapshot
                // the one before it left.
                const edit = this.#editing.then(() => {
                    return this.#editSchema(message.edits, message.documents,
                        message.recover === true);
                });
                this.#editing = edit;
                await edit;
                break;
            }

            default:
        }
    }

    /** Reads the model, and sends it to the page. */
    async #load(): Promise<void> {
        this.#loaded = false;
        try {
            // Started as the panel opened, alongside the page's own start;
            // a reload of the page reads again.
            const reading = this.#reading ?? this.source.read();
            this.#reading = undefined;
            const { model, source } = await reading;
            this.#schema = model.schema;
            // Read again after a change outside the viewer: the diff
            // shown waits for Refresh.
            if (this.#diff !== undefined && model.sourceHash !== undefined
                && model.sourceHash !== this.#sourceHash) {
                this.#diff.stale = true;
            }
            this.#sourceHash = model.sourceHash;
            this.#model = model;
            this.#diagrams = model.diagrams.map((diagram) => {
                return diagram.name;
            });
            // One deleted, the page shows the first: the title follows.
            this.#setDiagram(this.#diagrams.includes(this.#diagram)
                ? this.#diagram : this.#diagrams[0] ?? this.#diagram);
            // Not waited for: the views read next are the pruned ones.
            void this.host.views?.prune(this.source.key, this.#diagrams);
            this.host.log(`Showing the diagrams of ${model.schema} `
                + `from ${source}`);
            this.#restSent = JSON.stringify(model.restObjects ?? []);
            this.#post({
                type: "load",
                model,
                source,
                diagram: this.#diagram,
                editable: this.source.editable,
                target: this.source.target(this.#diagram),
                views: this.host.views?.of(this.source.key),
                ...(this.host.extensionTargets === undefined ? {}
                    : { extensionTargets: [...this.host.extensionTargets()] }),
            });
            this.#loaded = true;
            // The page's new figures get the diff shown again, and the
            // referenced schemas' figures theirs.
            const kept = this.#kept();
            this.#adoptKept(kept);
            if (this.#diff !== undefined
                || Object.keys(kept?.referenced ?? {}).length > 0) {
                this.#postDiff(undefined, kept);
            }
            if (this.#toPlace.length > 0) {
                this.#post({ type: "placeObjects", objects: this.#toPlace });
                this.#toPlace = [];
            }
            if (this.#toReveal !== undefined) {
                this.#post({ type: "revealItem", ...this.#toReveal });
                this.#toReveal = undefined;
            }
            if (this.#toCompare) {
                this.#toCompare = false;
                void this.#compare({ kind: "deployment" });
            }
        } catch (error) {
            const text = errorText(error);
            this.host.log(`Could not read the diagrams of `
                + `${this.#schema}: ${text}`);
            this.#post({ type: "error", message: text });
        }
    }

    /**
     * Sends the page the diff shown, or that there is none, with what a
     * comparison under way is doing.
     *
     * @param status A comparison running, or why one failed.
     */
    #postDiff(status: { busy?: string; error?: string } = {},
        kept = this.#kept()): void {
        const diff = this.#diff;
        const referenced = kept?.referenced ?? {};
        this.#post({
            type: "diff",
            ...(Object.keys(referenced).length === 0 ? {} : { referenced }),
            ...(diff === undefined ? {} : {
                diff: {
                    ...diagramDiffOf(diff.comparison, diff.report,
                        diff.caption),
                    ...(diff.stale ? { stale: true } : {}),
                },
            }),
            ...status,
            // A live schema's diagram has its deployment alone to be
            // compared with: no Compare With to offer.
            ...(diffPlaceOf(this.source.target(this.#diagram), this.#schema)
                .kind === "project" ? { choice: true } : {}),
        });
    }

    /**
     * @returns The diffs the MSM Projects view keeps of a project's
     *          diagram's schemas: its own, and those it references by
     *          lower-cased name; none for a live schema's diagram.
     */
    #kept(): IProjectDiffs | undefined {
        const place = diffPlaceOf(this.source.target(this.#diagram),
            this.#schema);

        return place.kind === "project"
            ? this.host.diff?.kept?.(place.projectPath) : undefined;
    }

    /**
     * Takes the project's own schema's diff the MSM Projects view made,
     * where it is another report than the one shown: the diagram shows
     * what was compared last, from either. A diff only marked stale there
     * is not taken: an edit here compares its objects again.
     *
     * @param kept What the view keeps of the project.
     *
     * @returns Whether the diff shown changed.
     */
    #adoptKept(kept: IProjectDiffs | undefined): boolean {
        const own = kept?.own;
        if (own === undefined || own.diff.report === this.#diff?.report
            || own.diff.report === this.#hiddenReport) {
            return false;
        }
        this.#diff = { comparison: own.comparison, caption: "",
            report: own.diff.report, stale: own.diff.stale === true };

        return true;
    }

    /**
     * The MSM Projects view's diffs of a project changed: its panel, where
     * one is up, shows them.
     *
     * @param sourceKey The key of the project's source.
     */
    public static diffsChanged(sourceKey: string): void {
        const panel = ModelerPanel.#open.get(sourceKey);
        if (panel === undefined || !panel.#loaded || panel.#diffSharing) {
            return;
        }
        const kept = panel.#kept();
        // A compare of its own under way says so until it is done.
        if (panel.#adoptKept(kept) || !panel.#diffWhole) {
            panel.#postDiff(undefined, kept);
        }
    }

    /**
     * Compares the schema with what it was compared with last, or with
     * what the user picks.
     *
     * @param pick Whether to ask, whatever was compared with last.
     */
    async #requestDiff(pick: boolean): Promise<void> {
        const host = this.host.diff;
        if (host === undefined) {
            return;
        }
        const place = diffPlaceOf(this.source.target(this.#diagram),
            this.#schema);
        const key = comparisonKey(this.source.key);
        const last = comparisonOf(host.state.get<unknown>(key, undefined));
        let comparison = pick ? undefined : last;
        if (comparison === undefined) {
            try {
                const [releases, connections] = place.kind === "project"
                    ? await Promise.all([
                        host.msmApi().then(async (api) => {
                            return (await api.projectInformation(
                                place.projectPath)).releasedVersions;
                        }),
                        host.connections(),
                    ])
                    : [[], []];
                comparison = await pickComparison(place,
                    { releases, connections }, last);
            } catch (error) {
                this.#postDiff({ error: reportError(this.host.log, error,
                    `find what ${this.#schema} can be compared with`) });

                return;
            }
        }
        // Cancelled: the page shows what it showed.
        if (comparison === undefined) {
            this.#postDiff();

            return;
        }
        await host.state.update(key, comparison);
        await this.#compare(comparison);
    }

    /**
     * Compares the schema, or some of its objects, and shows the diff.
     *
     * @param comparison What to compare with.
     * @param objects Only these; the findings go into the diff shown.
     * @param cleared The objects whose findings go, the ones asked for
     *                with the others the comparison takes along.
     */
    async #compare(comparison: DiffComparison, objects?: DiffObjects,
        cleared?: DiffObjects): Promise<void> {
        const host = this.host.diff;
        if (host === undefined) {
            return;
        }
        const run = ++this.#diffRun;
        this.#diffWhole = objects === undefined;
        this.#diffPartial = objects === undefined ? undefined
            : { objects, cleared: cleared ?? objects };
        const place = diffPlaceOf(this.source.target(this.#diagram),
            this.#schema);
        // The connection's own name, where its caption cannot be read.
        const caption = place.kind === "connection"
            ? await host.caption(place.connection).catch(() => {
                return place.connection;
            }) : "";
        const against = againstOf(comparison, caption);
        if (objects === undefined) {
            this.#postDiff({ busy: `Comparing with ${against}…` });
        }
        try {
            const connection = comparison.kind === "server"
                ? comparison.connection
                : place.kind === "connection" ? place.connection : undefined;
            const [connectionId, api] = await Promise.all([
                connection === undefined
                    ? undefined : host.connect(connection),
                host.msmApi(),
            ]);
            let report = await api.compareSchema(compareOptions(place,
                comparison, connectionId, objects));
            if (run !== this.#diffRun) {
                return;
            }
            this.#diffWhole = false;
            this.#diffPartial = undefined;
            const previous = this.#diff;
            if (objects !== undefined) {
                // The diff shown was replaced meanwhile (the MSM Projects
                // view compared with something else): these objects'
                // findings alone are no diff of the schema.
                if (previous === undefined
                    || !sameComparison(previous.comparison, comparison)) {
                    this.#postDiff();

                    return;
                }
                report = mergeDiffReports(previous.report, report,
                    cleared ?? objects);
            }
            const stale = objects !== undefined && previous?.stale === true;
            this.#diff = { comparison, caption, report, stale };
            this.#hiddenReport = undefined;
            if (place.kind === "project") {
                this.#diffSharing = true;
                try {
                    host.shown?.(place.projectPath, comparison, {
                        ...diagramDiffOf(comparison, report, caption),
                        ...stale ? { stale: true } : {},
                    });
                } finally {
                    this.#diffSharing = false;
                }
            }
            this.host.log(`Compared ${this.#schema} with ${against}: `
                + (report.equal ? "no differences" : "differences found")
                + (objects === undefined ? "" : " (the objects edited)"));
            this.#postDiff();
            if (report.snapshot_current === false && objects === undefined
                && place.kind === "project") {
                void this.#offerSnapshotUpdate(comparison, place.projectPath);
            }
        } catch (error) {
            if (run !== this.#diffRun) {
                return;
            }
            this.#diffWhole = false;
            this.#diffPartial = undefined;
            this.#postDiff({ error: reportError(this.host.log, error,
                `compare ${this.#schema} with ${against}`) });
        }
    }

    /**
     * The project's snapshot is older than its development script: the
     * comparison was made with the snapshot. Offers to make it again and
     * compare once more.
     */
    async #offerSnapshotUpdate(comparison: DiffComparison,
        projectPath: string): Promise<void> {
        const update = "Update the Snapshot and Compare Again";
        const answer = await vscode.window.showWarningMessage(
            `The schema snapshot of ${this.#schema} is older than its `
            + "development script: the diff shown is of the snapshot.",
            update);
        if (answer !== update || this.host.diff === undefined) {
            return;
        }
        try {
            await (await this.host.diff.msmApi()).updateSchemaDefinition(
                projectPath);
        } catch (error) {
            reportError(this.host.log, error,
                `update the schema snapshot of ${this.#schema}`);

            return;
        }
        await this.#compare(comparison);
    }

    /**
     * Compares again what an edit made here touched, and shows the diff
     * with what that found; the whole schema where the edits do not say.
     *
     * @param edits The edits made.
     * @param models The model before and after, for the tables' triggers.
     */
    async #diffAfterEdit(edits: readonly IMsmSchemaEdit[],
        models: Array<Pick<ISchemaModel, "triggers"> | undefined>,
    ): Promise<void> {
        const diff = this.#diff;
        if (diff === undefined) {
            return;
        }
        const edited = editedObjects(edits);
        // A whole comparison under way is dropped for this one: whole too.
        if (edited === undefined || this.#diffWhole) {
            await this.#compare(diff.comparison);

            return;
        }
        // Only figures moved: nothing of the schema to compare again.
        if (Object.keys(edited).length === 0) {
            return;
        }
        // One of some objects under way is dropped for this one: its
        // objects come along.
        const pending = this.#diffPartial;
        const objects = pending === undefined ? edited
            : unionObjects(pending.objects, edited);
        // A table edited brings its triggers: their findings go too.
        const tables = new Set((objects.tables ?? []).map((name) => {
            return name.toLowerCase();
        }));
        const triggers = new Set(objects.triggers ?? []);
        for (const model of models) {
            for (const trigger of model?.triggers ?? []) {
                if (tables.has(trigger.table.toLowerCase())) {
                    triggers.add(trigger.name);
                }
            }
        }
        const cleared = unionObjects(pending?.cleared ?? {}, { ...objects,
            ...(triggers.size === 0 ? {} : { triggers: [...triggers] }) });
        await this.#compare(diff.comparison, objects, cleared);
    }

    async #sendImage(diagram: string, figureId: string): Promise<void> {
        if (this.source.image === undefined) {
            return;
        }
        try {
            const image = await this.source.image(diagram, figureId);
            this.#post({ type: "image", diagram, figureId, image });
        } catch (error) {
            this.#post({ type: "image", diagram, figureId,
                error: errorText(error) });
        }
    }

    async #editSchema(
        edits: Parameters<NonNullable<IModelSource["edit"]>>[0],
        documents?: IDiagramDocument[],
        recover = false,
    ): Promise<void> {
        if (this.source.edit === undefined || this.#sourceHash === undefined) {
            this.#post({ type: "schemaEdited",
                error: "The schema of this diagram cannot be edited." });

            return;
        }
        try {
            const { model, notes } = await this.source.edit(edits,
                this.#sourceHash, documents);
            const before = this.#model;
            this.#sourceHash = model.sourceHash;
            this.#model = model;
            this.host.schemaChanged?.(this.source.target(this.#diagram));
            this.#post({
                type: "schemaEdited",
                objects: {
                    ...(model.sourceHash === undefined
                        ? {} : { sourceHash: model.sourceHash }),
                    tables: model.tables,
                    views: model.views,
                    routines: model.routines,
                    triggers: model.triggers,
                    events: model.events,
                    sequences: model.sequences,
                },
            });
            if (notes.length > 0) {
                void vscode.window.showWarningMessage(
                    `The change to ${this.#schema} needs a look: `
                    + notes.join(" "));
            }
            // The diff shown follows the edit: of what it touched only.
            if (this.#diff !== undefined) {
                void this.#diffAfterEdit(edits, [before, model]);
            }
        } catch (error) {
            const text = reportError(this.host.log, error,
                `change the schema ${this.#schema}`);
            this.#post({ type: "schemaEdited", error: text });
            // The viewer showed the change already: it takes it back
            // itself where it can (the SQL is as it was: msm edits whole
            // or not at all), else it goes back to what the project says -
            // always where the project changed since the viewer read it.
            const stale = isStaleSnapshot(text);
            if (!recover || stale) {
                await this.#load();
            }
            // The project changed meanwhile: the trees and Object Details
            // read it again too.
            if (stale) {
                this.host.schemaChanged?.(this.source.target(this.#diagram));
            }
        }
    }

    /**
     * Selects an item of a diagram in the source's panel, where it shows
     * that diagram already: its selection then reaches Object Details as
     * a click on it would, editable. The view stays where it is.
     *
     * @param source Where the model comes from.
     * @param diagram The diagram.
     * @param id The item: a figure's or a layer's id.
     *
     * @returns Whether a panel showed the diagram to select it in.
     */
    public static select(
        source: IModelSource,
        diagram: string,
        id: string,
    ): boolean {
        const panel = ModelerPanel.#open.get(source.key);
        if (panel === undefined || !panel.#loaded
            || panel.#diagram !== diagram) {
            return false;
        }
        panel.#post({ type: "selectItem", diagram, id });

        return true;
    }

    /**
     * Scrolls the source's panel to an item of a diagram and selects it,
     * once the page has the model; the panel is to show that diagram
     * (`show`) first.
     *
     * @param source Where the model comes from.
     * @param diagram The diagram.
     * @param id The item: a figure's or a layer's id.
     *
     * @returns Whether a panel of the source is up to show it.
     */
    public static reveal(
        source: IModelSource,
        diagram: string,
        id: string,
    ): boolean {
        const panel = ModelerPanel.#open.get(source.key);
        if (panel === undefined) {
            return false;
        }
        if (panel.#loaded) {
            panel.#post({ type: "revealItem", diagram, id });
        } else {
            panel.#toReveal = { diagram, id };
        }

        return true;
    }

    /**
     * Compares a live schema's diagram with its deployment, once the
     * source's panel has the model: what Open Drift View after a deploy
     * shows. The panel is to be up (`show`) first.
     *
     * @param source A live schema's diagrams.
     *
     * @returns Whether a panel of the source is up to compare it.
     */
    public static compareDeployment(source: IModelSource): boolean {
        const panel = ModelerPanel.#open.get(source.key);
        if (panel === undefined) {
            return false;
        }
        panel.#toCompare = true;
        if (panel.#loaded) {
            // Up since before the deploy, it shows the diagrams the deploy
            // replaced: read again, then compared.
            void panel.#load();
        }

        return true;
    }

    /**
     * Places objects of the schema on the diagram the source's panel
     * shows, once it has the model, and brings the panel forward.
     *
     * @param source Where the model comes from.
     * @param objects The objects.
     *
     * @returns Whether a panel of the source is up to place them.
     */
    public static place(
        source: IModelSource,
        objects: DiagramObjectRef[],
    ): boolean {
        const panel = ModelerPanel.#open.get(source.key);
        if (panel === undefined) {
            return false;
        }
        panel.#panel.reveal(undefined, false);
        if (panel.#loaded) {
            panel.#post({ type: "placeObjects", objects });
        } else {
            panel.#toPlace.push(...objects);
        }

        return true;
    }

    /**
     * Shows the REST objects of the source's MSM Section 180 as it is now
     * in its panel, where one is up and has the model.
     *
     * @param source Where the model comes from.
     *
     * @returns Once they are sent.
     */
    public static async restChanged(source: IModelSource): Promise<void> {
        const panel = ModelerPanel.#open.get(source.key);
        if (panel === undefined || !panel.#loaded
            || source.restObjects === undefined) {
            return;
        }
        const objects = await source.restObjects();
        // Most saves of the script leave Section 180 as it was.
        const sent = JSON.stringify(objects);
        if (sent !== panel.#restSent) {
            panel.#restSent = sent;
            panel.#post({ type: "restObjects", objects });
        }
    }

    /**
     * Makes a change of the Object Details view in the source's panel,
     * where one is up and has the model: there it joins the history.
     *
     * @param source Where the model comes from.
     * @param change The change.
     *
     * @returns Whether a panel took it.
     */
    public static applySchemaChange(
        source: IModelSource,
        change: IDetailEdits,
    ): boolean {
        const panel = ModelerPanel.#open.get(source.key);
        if (panel === undefined || !panel.#loaded) {
            return false;
        }
        panel.#post({ type: "applySchemaChange", change });

        return true;
    }

    /**
     * The installed MSM extensions' targets changed: every viewer's figure
     * menus follow.
     *
     * @param targets The targets now.
     */
    public static extensionTargetsChanged(targets: readonly string[]): void {
        for (const panel of ModelerPanel.#open.values()) {
            panel.#post({ type: "extensionTargets", targets: [...targets] });
        }
    }

    /**
     * Reads the model again in the source's panel, where one is up: after
     * its schema snapshot was made again, which edits made against the old
     * one would be refused for.
     *
     * @param source Where the model comes from.
     *
     * @returns Once the panel has it.
     */
    public static async reload(source: IModelSource): Promise<void> {
        const panel = ModelerPanel.#open.get(source.key);
        if (panel !== undefined) {
            await panel.#load();
        }
    }

    /**
     * Gives a diagram the settings of a Diagram Setup in the source's
     * panel, where one is up: shown there, as one change the user can
     * undo, which the panel saves as any.
     *
     * @param source Where the model comes from.
     * @param diagram The diagram.
     * @param setup The setup.
     *
     * @returns Whether a panel took it: where none is up, msm sets it.
     */
    public static applySetup(source: IModelSource, diagram: string,
        setup: IDiagramSetup): boolean {
        const panel = ModelerPanel.#open.get(source.key);
        if (panel === undefined || !source.editable) {
            return false;
        }
        panel.#post({ type: "applySetup", diagram, setup });
        panel.#panel.reveal(panel.#panel.viewColumn, true);

        return true;
    }

    /**
     * Follows a diagram renamed: the source's panel, where one is up,
     * shows it under its new name where it showed it, and reads the model
     * again.
     *
     * @param source Where the model comes from.
     * @param from The diagram's old name.
     * @param to Its new name.
     *
     * @returns Once the panel has it.
     */
    public static async renamed(source: IModelSource, from: string,
        to: string): Promise<void> {
        const panel = ModelerPanel.#open.get(source.key);
        if (panel === undefined) {
            return;
        }
        if (panel.#diagram === from) {
            panel.#setDiagram(to);
        }
        // A read started before the rename has the old name.
        panel.#reading = undefined;
        await panel.#load();
    }

    /**
     * Saves what a source's panel waits to save and closes the panel: its
     * project's folder is about to move.
     *
     * @param source Where the model comes from.
     *
     * @returns The diagram it showed; nothing where none was open.
     */
    public static async close(source: IModelSource): Promise<string | undefined> {
        const panel = ModelerPanel.#open.get(source.key);
        const shown = panel === undefined ? undefined : panel.#diagram;
        // Closed first, so no change the page sends comes in after the
        // flush; its dispose follows, on the panel's.
        if (panel !== undefined) {
            panel.#panel.dispose();
        }
        await source.flush?.();

        return shown;
    }

    /**
     * Follows a diagram deleted: the source's panel, where one is up,
     * closes where it was the last (a model has one at least), else reads
     * the model again.
     *
     * @param source Where the model comes from.
     * @param diagram The diagram's name.
     *
     * @returns Once the panel has it.
     */
    public static async removed(source: IModelSource,
        diagram: string): Promise<void> {
        const panel = ModelerPanel.#open.get(source.key);
        if (panel === undefined) {
            return;
        }
        // Not read yet, its diagrams are not known: it reads them.
        if (panel.#diagrams.length > 0
            && panel.#diagrams.every((name) => { return name === diagram; })) {
            // Its own dispose follows, on the panel's.
            panel.#panel.dispose();

            return;
        }
        // A read started before the removal still has it.
        panel.#reading = undefined;
        await panel.#load();
    }

    /**
     * Tears the panel down; what is waiting to be saved is saved.
     *
     * @returns Nothing.
     */
    public dispose(): void {
        if (ModelerPanel.#open.get(this.source.key) === this) {
            ModelerPanel.#open.delete(this.source.key);
        }
        this.source.onSaveState = undefined;
        if (ModelerPanel.#front === this) {
            // The one the user sees, where one is; else any project's.
            const projects = [...ModelerPanel.#open.values()]
                .filter((panel) => { return panel.#isProject; });
            ModelerPanel.#front = projects.find((panel) => {
                return panel.#panel.active;
            }) ?? projects.find((panel) => {
                return panel.#panel.visible;
            }) ?? projects[0];
            ModelerPanel.#contextMayChange();
        }
        void this.source.flush?.().catch((error: unknown) => {
            this.host.log(`Could not save the diagrams of ${this.#schema}: `
                + errorText(error));
        });
        for (const disposable of this.#disposables) {
            disposable.dispose();
        }
        this.#disposables = [];
    }
}
