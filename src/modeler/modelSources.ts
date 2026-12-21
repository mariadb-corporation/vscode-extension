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

import { createHash } from "node:crypto";
import { basename } from "node:path";

import type {
    IMsmApi,
    IMsmDiagramListing,
    IMsmDiagramSet,
    IMsmExpectedObject,
    IMsmRestItem,
    IMsmRestSdkDumped,
    IMsmRestSdkOptions,
    IMsmSchemaEdit,
    IMsmStatementCreated,
    IMsmStatementsOptions,
    IMsmStatementsSet,
} from "../mcp/msmApi.js";
import { isCreated, msmToolArgs } from "../mcp/msmApi.js";
import {
    callArguments,
    GENERAL_ACTIONS,
} from "../connections/connectionActivity.js";
import type { ObjectType } from "../mcp/types.js";
import { schemaNameOfFolder } from "../msm/msmFields.js";
import { dropInSchemaSql } from "../sql/objectStatements.js";
import { ActionGroup, type ActionPutter } from "../restd/actionGroup.js";
import { counted, errorText } from "../text.js";
import type { DiagramDrafts } from "./diagramDrafts.js";
import type { IDiagramViewRows } from "./diagramQueries.js";
import {
    pagesText,
    setDiagramEdit,
    type IDiagramSetup,
} from "./diagramSetup.js";
import { editTitle, nameOf } from "./editTitles.js";
import {
    assembleSchemaModel,
    DIAGRAM_FORMAT,
    diagramDocumentOf,
    documentOf,
    type IDiagramDocument,
    type IDiagramRow,
    type IModelDiagram,
    type IRestObjectDefinition,
    type ISchemaModel,
    schemaDefinitionOf,
    withoutPictures,
} from "./modelFormat.js";
import type { ModelerTarget, SaveState } from "./modelerProtocol.js";

/**
 * Where a viewer's model comes from, and where its changes go: a live
 * schema's `msm_metadata` view (`msm_schema_diagrams` before msm renamed
 * it; read only: msm writes it), or an MSM project through the msm tools,
 * which saves the diagrams and makes schema edits in the project's SQL.
 */

/** What a schema edit came to. */
export interface ISchemaEditOutcome {
    /** The model afterwards: its snapshot is the one to draw. */
    model: ISchemaModel;
    /** What the edits could not change themselves, for the user. */
    notes: string[];
}

/** A viewer's model: where it is read, and where changes go. */
export interface IModelSource {
    /** Tells the panels apart: one per schema of a connection or project. */
    readonly key: string;
    /** What a panel is restored from after a restart. */
    target(diagram: string): ModelerTarget;
    /** The schema's name for the tab's title, before the model is read. */
    readonly schemaTitle: string;
    /** Reads the model, with what it was read from. */
    read(): Promise<{ model: ISchemaModel; source: string }>;
    /** Whether diagrams are saved (the auto-store) and schemas edited. */
    readonly editable: boolean;
    /** The picture msm left out of an image figure. */
    image?(diagram: string, figureId: string): Promise<string>;
    /** A diagram changed in the viewer: kept, then saved. */
    changed?(document: IDiagramDocument): void;
    /**
     * Makes schema edits in the project's SQL.
     *
     * @param edits The edits.
     * @param baseHash The snapshot they are made against.
     * @param documents Diagrams the change changed too: saved once the
     *                  edit is made, dropped where it fails.
     */
    edit?(edits: IMsmSchemaEdit[], baseHash: string,
        documents?: IDiagramDocument[]): Promise<ISchemaEditOutcome>;
    /** Saves what is waiting to be saved, now. */
    flush?(): Promise<void>;
    /**
     * Lays a diagram out again, every figure msm places; read again after.
     *
     * @param name The diagram.
     */
    layoutDiagram?(name: string): Promise<void>;
    /** Where the saves stand, for the viewer to show. */
    onSaveState?: (state: SaveState) => void;
    /** The REST objects REST object figures show, as they are now. */
    restObjects?(): Promise<IRestObjectDefinition[]>;
}

/**
 * @param value A JSON value.
 *
 * @returns It as JSON with every object's keys sorted, so two documents
 *          alike but for the order of their keys read alike.
 */
const canonicalJson = (value: unknown): string => {
    if (Array.isArray(value)) {
        return `[${value.map(canonicalJson).join(",")}]`;
    }
    if (typeof value === "object" && value !== null) {
        return `{${Object.keys(value).sort().map((key) => {
            return `${JSON.stringify(key)}:${canonicalJson(
                (value as Record<string, unknown>)[key])}`;
        }).join(",")}}`;
    }

    return JSON.stringify(value) ?? "null";
};

/**
 * @param document A diagram's document, as msm has it or the viewer sends
 *                 it.
 *
 * @returns What tells its versions apart: the pictures and the
 *          notations are left out, as the viewer sends neither.
 */
export const diagramHash = (document: IModelDiagram): string => {
    const {
        figureNotation: _figure,
        connectionNotation: _connection,
        format: _format,
        ...rest
    } = document as IDiagramDocument;
    const figures = withoutPictures(document.figures);

    return createHash("sha256").update(canonicalJson({ ...rest, figures }))
        .digest("hex");
};

/**
 * @param rows The rows of a diagrams view.
 *
 * @returns Each diagram's hash, by its name.
 */
const hashesOf = (rows: readonly IDiagramRow[]): Map<string, string> => {
    return new Map(rows.filter((row) => {
        return row.format === DIAGRAM_FORMAT;
    }).map((row) => {
        return [row.name,
            diagramHash(documentOf(row) as unknown as IModelDiagram)];
    }));
};

/**
 * @param rows The rows of a diagrams view.
 *
 * @returns Each diagram's hash as msm stores it, by its name: none from a
 *          shell before diagram hashes.
 */
const msmHashesOf = (rows: readonly IDiagramRow[]): Map<string, string> => {
    return new Map(rows.flatMap((row) => {
        return row.format === DIAGRAM_FORMAT && typeof row.hash === "string"
            ? [[row.name, row.hash] as const] : [];
    }));
};

/**
 * @param connection A connection's URI.
 * @param schema One of its schemas.
 *
 * @returns The key of that schema's model source.
 */
export const connectionSourceKey = (connection: string,
    schema: string): string => {
    return JSON.stringify(["connection", connection, schema]);
};

/**
 * @param key A model source's key.
 * @param connection A connection's URI.
 *
 * @returns Whether it is one of that connection's schemas'.
 */
export const isConnectionSourceKey = (key: string,
    connection: string): boolean => {
    try {
        const parsed: unknown = JSON.parse(key);

        return Array.isArray(parsed) && parsed[0] === "connection"
            && parsed[1] === connection;
    } catch {
        return false;
    }
};

/**
 * @param projectPath An MSM project's folder.
 *
 * @returns The key of its model source.
 */
export const projectSourceKey = (projectPath: string): string => {
    return JSON.stringify(["project", projectPath]);
};

/** The schema of a connection, read from its diagrams view. */
export class ConnectionModelSource implements IModelSource {
    public readonly editable = false;

    /**
     * @param connection The connection's URI.
     * @param schema The schema.
     * @param readRows Reads the view's rows.
     */
    public constructor(
        private readonly connection: string,
        private readonly schema: string,
        private readonly readRows: () => Promise<IDiagramViewRows>,
    ) { }

    public get key(): string {
        return connectionSourceKey(this.connection, this.schema);
    }

    public get schemaTitle(): string {
        return this.schema;
    }

    public target(diagram: string): ModelerTarget {
        return {
            kind: "connection",
            connection: this.connection,
            schema: this.schema,
            diagram,
        };
    }

    public async read(): Promise<{ model: ISchemaModel; source: string }> {
        const { view, rows } = await this.readRows();

        return {
            model: assembleSchemaModel(rows, true),
            source: `${this.schema}.${view}`,
        };
    }
}

/** What a project's source needs from the extension. */
export interface IProjectSourceHost {
    msmApi(): Promise<IMsmApi>;
    /** Where the Actions rows go. */
    put: ActionPutter;
    /** Where changes wait until msm has them. */
    drafts: DiagramDrafts;
    /**
     * The REST objects the project's MSM Section 180 creates, which its
     * REST object figures show.
     */
    restObjects?(projectPath: string): Promise<IRestObjectDefinition[]>;
    /**
     * Asks whether to keep changes the viewer kept of a diagram the
     * project changed since.
     *
     * @param diagram The diagram.
     * @param when When the changes were kept.
     *
     * @returns Whether to keep them over the project's diagram.
     */
    keepDraft(diagram: string, when: Date): Promise<boolean>;
    /**
     * Asks whether to keep the viewer's changes of a diagram that was
     * changed outside VS Code (an agent's msm call) before they were saved.
     *
     * @param diagram The diagram.
     *
     * @returns Whether to keep them over the project's diagram; left out,
     *          the project's wins.
     */
    keepChanges?(diagram: string): Promise<boolean>;
    /** A diagram was saved: the MSM Projects view draws it as saved. */
    diagramSaved?(projectPath: string, document: IDiagramDocument): void;
    log(message: string): void;
}

/**
 * What changed in a project outside this source's own calls (an agent's
 * msm call, a text editor): what `ProjectModelSource.outsideChanges` found.
 */
export interface IOutsideChanges {
    /** Whether anything changed outside: the views read the project again. */
    changed: boolean;
    /**
     * Whether the viewer reads it again too: the snapshot changed, or a
     * diagram whose changes in the viewer the user did not keep.
     */
    reload: boolean;
    /** Whether the snapshot is older than the script: to be made again. */
    stale: boolean;
    /** The diagrams added, changed or removed outside. */
    diagrams: string[];
}

/** How long changes settle before they are saved, in ms. */
export const SAVE_DELAY_MS = 1000;

/** A diagram's changes, waiting to be saved. */
interface IPending {
    document: IDiagramDocument;
    /** Counts changes, so a save knows whether a newer one came. */
    version: number;
    timer?: ReturnType<typeof setTimeout>;
}

/**
 * @param projectPath A project folder.
 *
 * @returns Its name without `.msm.project`, until the model says the
 *          schema.
 */
const folderSchema = (projectPath: string): string => {
    return schemaNameOfFolder(basename(projectPath));
};

/**
 * An MSM project's diagrams, through the msm tools. Every call is an
 * action of the Actions tab, and they run one at a time: msm reads and
 * writes the project's files, and the MCP connector does not serialize
 * calls.
 *
 * A changed diagram is kept in the extension's storage at once (a draft,
 * which outlives a VS Code that is closed), then saved to the project once
 * the changes settle; the draft goes once msm has it. Reading the project
 * again picks drafts up: kept where the project's diagram is still the one
 * they were made from, else as the user decides.
 */
export class ProjectModelSource implements IModelSource {
    public readonly editable = true;
    public onSaveState?: (state: SaveState) => void;

    #queue: Promise<unknown> = Promise.resolve();
    #version = 0;
    readonly #pending = new Map<string, IPending>();
    /** Each diagram's hash as the project has it. */
    #bases = new Map<string, string>();
    /**
     * The snapshot each of this source's own changes replaced, by its
     * `source_hash`, with the one it was replaced by: a change queued
     * behind them is made against the newest, not the one its caller read.
     */
    readonly #replaced = new Map<string, string>();
    /**
     * Diagrams deleted or renamed away since the model was last read:
     * changes the page still sends under such a name would make it again.
     */
    readonly #gone = new Set<string>();
    /**
     * Whether `#bases` and `#snapshotHash` were taken from msm's rows, so
     * a change outside can be told from this source's own.
     */
    #known = false;
    /** The snapshot's `source_hash` as the project has it. */
    #snapshotHash?: string;
    /** Whether the next snapshot read is this source's own making. */
    #adoptSnapshot = false;
    /**
     * Diagrams this source's own msm calls wrote without handing back the
     * document (a layout, a rename): their next hash is taken as is.
     */
    readonly #adopt = new Set<string>();
    /**
     * Each diagram's hash as msm stores it, which a save is made against
     * (`base_hash`), so it is refused where an agent changed the diagram
     * meanwhile. Empty with a shell before diagram hashes: saves then
     * write anyway.
     */
    #msmHashes = new Map<string, string | undefined>();
    #schema: string;

    /**
     * @param projectPath The project folder.
     * @param host What the source needs from the extension.
     * @param delayMs How long changes settle before they are saved.
     */
    public constructor(
        private readonly projectPath: string,
        private readonly host: IProjectSourceHost,
        private readonly delayMs = SAVE_DELAY_MS,
    ) {
        this.#schema = folderSchema(projectPath);
    }

    public get key(): string {
        return projectSourceKey(this.projectPath);
    }

    public get schemaTitle(): string {
        return this.#schema;
    }

    public target(diagram: string): ModelerTarget {
        return { kind: "project", projectPath: this.projectPath, diagram };
    }

    public async read(): Promise<{ model: ISchemaModel; source: string }> {
        // Read from disk meanwhile: msm's call does not need them.
        const restObjects = this.restObjects();
        // Not an action: every viewer opened and reload reads them.
        const rows = await this.#enqueue(() => {
            return this.#quietCall(`read the diagrams of ${this.#schema}`,
                (api) => { return api.getSchemaDiagrams(this.projectPath); });
        });
        this.#takeRows(rows);
        this.#adopt.clear();
        this.#gone.clear();
        const model = assembleSchemaModel(rows);
        this.#schema = model.schema;
        model.restObjects = await restObjects;
        await this.#takeDrafts(model);

        return { model, source: this.projectPath };
    }

    /**
     * Puts the drafts the extension kept of the project's diagrams into a
     * model just read, and saves them.
     */
    async #takeDrafts(model: ISchemaModel): Promise<void> {
        const drafts = await this.host.drafts.list(this.projectPath);
        for (const draft of drafts) {
            const index = model.diagrams.findIndex((diagram) => {
                return diagram.name === draft.name;
            });
            const base = this.#bases.get(draft.name);
            const keep = index >= 0 && (draft.base === base
                || await this.host.keepDraft(draft.name, draft.savedAt));
            if (!keep) {
                this.host.log(index < 0
                    ? `Dropped the unsaved changes of the diagram ${draft.name} `
                        + `of ${this.projectPath}: the project no longer has it.`
                    : `Dropped the unsaved changes of the diagram ${draft.name} `
                        + `of ${this.projectPath} for the project's.`);
                this.host.drafts.remove(this.projectPath, draft.name);
                continue;
            }
            // The draft has no pictures: the project's figures carry
            // what stands for them.
            const read = model.diagrams[index];
            const pictures = new Map(read.figures.map((figure) => {
                return [figure.id, figure];
            }));
            model.diagrams[index] = {
                ...draft.document,
                name: draft.name,
                figures: draft.document.figures.map((figure) => {
                    const stored = pictures.get(figure.id);

                    return stored?.image_size === undefined
                        ? figure
                        : { ...figure, image_size: stored.image_size };
                }),
            };
            this.host.log(`Restored the unsaved changes of the diagram `
                + `${draft.name} of ${this.projectPath}.`);
            this.#schedule(draft.document, false);
        }
    }

    /**
     * @returns The REST objects of the project's MSM Section 180; none
     *          where it cannot be read, which the log says.
     */
    public async restObjects(): Promise<IRestObjectDefinition[]> {
        try {
            return await this.host.restObjects?.(this.projectPath) ?? [];
        } catch (error) {
            this.host.log(`Could not read the REST objects of `
                + `${this.projectPath}: ${errorText(error)}`);

            return [];
        }
    }

    public image(diagram: string, figureId: string): Promise<string> {
        return this.#enqueuedAction({
            doing: `Reading a picture of ${diagram}`,
            done: `Read a picture of ${diagram}`,
        }, "msm.get_schema_diagram_image",
        msmToolArgs.getSchemaDiagramImage(this.projectPath, diagram, figureId),
        (api) => {
            return api.getSchemaDiagramImage(this.projectPath, diagram,
                figureId);
        }, (image) => { return `${String(image.length)} characters`; });
    }

    public changed(document: IDiagramDocument): void {
        if (this.#gone.has(document.name)) {
            return;
        }
        this.#schedule(document, true);
    }

    /**
     * Keeps a diagram's changes, and saves them once they settle.
     *
     * @param document The diagram.
     * @param draft Whether to keep it as a draft first.
     */
    #schedule(document: IDiagramDocument, draft: boolean): void {
        const previous = this.#pending.get(document.name);
        if (previous?.timer !== undefined) {
            clearTimeout(previous.timer);
        }
        this.#version += 1;
        const pending: IPending = { document, version: this.#version };
        this.#pending.set(document.name, pending);
        if (draft) {
            this.#keepDraft(document, this.#bases.get(document.name) ?? "");
        }
        this.onSaveState?.({ state: "pending" });
        pending.timer = setTimeout(() => {
            pending.timer = undefined;
            void this.#enqueue(() => { return this.#save(document.name); })
                .catch(() => { /* reported by the save */ });
        }, this.delayMs);
    }

    /** Saves a diagram's changes to the project. */
    async #save(name: string): Promise<void> {
        const pending = this.#pending.get(name);
        if (pending === undefined) {
            return;
        }
        this.onSaveState?.({ state: "saving" });
        let saved: IMsmDiagramSet;
        try {
            saved = await this.#setDiagram(pending.document);
        } catch (error) {
            if (!isStaleDiagram(errorText(error))) {
                // The draft stays, for the next change or the next start.
                this.onSaveState?.({ state: "failed",
                    message: errorText(error) });
                throw error;
            }
            // Changed outside (an agent) since it was read: the user
            // decides, before anything is written over it.
            let kept: IMsmDiagramSet | undefined;
            try {
                kept = await this.#savedOverOutside(pending);
            } catch (overError) {
                this.onSaveState?.({ state: "failed",
                    message: errorText(overError) });
                throw overError;
            }
            if (kept === undefined) {
                if (this.#pending.size === 0) {
                    this.onSaveState?.({ state: "saved" });
                }

                return;
            }
            saved = kept;
        }
        this.#msmHashes.set(name, saved.hash);
        const base = diagramHash(pending.document);
        this.#bases.set(name, base);
        this.host.diagramSaved?.(this.projectPath, pending.document);
        const newer = this.#pending.get(name);
        if (newer === pending) {
            this.#pending.delete(name);
            this.host.drafts.remove(this.projectPath, name);
        } else if (newer !== undefined) {
            // Changes made while this save ran build on what it saved: their
            // draft says so, or the next start would take the save for a
            // change the project made.
            this.#keepDraft(newer.document, base);
        }
        if (this.#pending.size === 0) {
            this.onSaveState?.({ state: "saved" });
        }
    }

    /**
     * Saves a diagram through msm against the hash it has of it, quietly:
     * the auto-store saves after every change, and the viewer's status
     * line says how it went.
     */
    #setDiagram(document: IDiagramDocument): Promise<IMsmDiagramSet> {
        return this.#quietCall(`save the diagram ${document.name} of `
            + this.#schema, (api) => {
            return api.setSchemaDiagram(this.projectPath, document,
                this.#msmHashes.get(document.name));
        });
    }

    /**
     * Follows a save msm refused as the diagram changed outside since it
     * was read: the user keeps the viewer's changes, saved over the
     * project's as it is now, or takes the project's, which the project
     * watcher then shows.
     *
     * @param pending The changes refused.
     *
     * @returns What the save over the project's answered; undefined where
     *          the changes were dropped.
     */
    async #savedOverOutside(
        pending: IPending,
    ): Promise<IMsmDiagramSet | undefined> {
        const name = pending.document.name;
        if (await this.host.keepChanges?.(name) !== true) {
            this.host.log(`Dropped the unsaved changes of the diagram `
                + `${name} of ${this.projectPath}: it was changed outside `
                + "VS Code.");
            if (this.#pending.get(name) === pending) {
                this.#drop(name);
            }

            return undefined;
        }
        const rows = await this.#quietCall(`read the diagram ${name} of `
            + this.#schema, (api) => {
            return api.getSchemaDiagrams(this.projectPath, name);
        });
        this.#msmHashes.set(name, msmHashesOf(rows).get(name));

        return this.#setDiagram(pending.document);
    }

    public async flush(): Promise<void> {
        const saves = [...this.#pending.values()].map((pending) => {
            if (pending.timer !== undefined) {
                clearTimeout(pending.timer);
                pending.timer = undefined;
            }

            return this.#enqueue(() => {
                return this.#save(pending.document.name);
            });
        });
        await Promise.all(saves);
    }

    /**
     * Removes a diagram from the project. Its changes not saved yet go
     * with it - a save or a draft left would make it again - and the
     * removal waits for a save already under way. Where msm does not
     * remove it, they are kept again; changes sent under its name until
     * the model is read again are ignored.
     *
     * @param name The diagram's name.
     *
     * @returns Once msm removed it.
     */
    public async removeDiagram(name: string): Promise<void> {
        const unsaved = this.#pending.get(name)?.document;
        this.#drop(name);
        this.#gone.add(name);
        try {
            await this.#enqueuedAction({
                doing: `Deleting the diagram ${name} of ${this.#schema}`,
                done: `Deleted the diagram ${name} of ${this.#schema}`,
            }, "msm.edit_schema_diagram",
            msmToolArgs.removeSchemaDiagram(this.projectPath, name), (api) => {
                return api.removeSchemaDiagram(this.projectPath, name);
            }, (files) => { return counted(files.length, "file"); });
        } catch (error) {
            this.#gone.delete(name);
            if (unsaved !== undefined) {
                this.#schedule(unsaved, true);
            }
            throw error;
        }
        this.#forget(name);
    }

    /**
     * Lays a diagram of the project out again (msm.edit_schema_diagram's
     * `layout`, every figure it places, not only the unplaced). Its changes
     * are saved first, so msm lays out what the viewer shows.
     *
     * @param name The diagram's name.
     *
     * @returns Once msm wrote the diagram.
     */
    public async layoutDiagram(name: string): Promise<void> {
        await this.flush();
        await this.#enqueuedAction({
            doing: `Laying out the diagram ${name} of ${this.#schema}`,
            done: `Laid out the diagram ${name} of ${this.#schema}`,
        }, "msm.edit_schema_diagram",
        msmToolArgs.layoutSchemaDiagram(this.projectPath, name),
        (api) => {
            return api.layoutSchemaDiagram(this.projectPath, name);
        }, (layout) => {
            return `${counted(layout.placed.length, "figure")} placed`
                + (layout.connections_added === 0 ? ""
                    : `, ${counted(layout.connections_added, "connection")} `
                        + "added");
        });
        // msm wrote it: the next read takes it as the project's.
        this.#forget(name);
        this.#adopt.add(name);
    }

    /**
     * Reads one diagram of the project as it is now, for the Diagram Setup
     * editor: its changes are saved first.
     *
     * @param name The diagram's name.
     *
     * @returns Its document; nothing where the project has no such
     *          diagram.
     */
    public async readDiagram(
        name: string,
    ): Promise<IDiagramDocument | undefined> {
        await this.flush();

        return this.#enqueue(async () => {
            const rows = await this.#quietCall(`read the diagram ${name} of `
                + this.#schema, (api) => {
                return api.getSchemaDiagrams(this.projectPath, name);
            });

            return diagramDocumentOf(rows, name);
        });
    }

    /**
     * Gives a diagram of the project the settings of a setup, but its name
     * (msm.edit_schema_diagram's `set_diagram`). Its changes are saved
     * first, so msm changes what the viewer shows.
     *
     * @param name The diagram's name.
     * @param setup The setup.
     *
     * @returns Once msm wrote the diagram.
     */
    public async setDiagramSettings(
        name: string,
        setup: IDiagramSetup,
    ): Promise<void> {
        await this.flush();
        const edit = setDiagramEdit(setup);
        await this.#enqueuedAction({
            doing: `Setting up the diagram ${name} of ${this.#schema}`,
            done: `Set up the diagram ${name} of ${this.#schema}: `
                + pagesText(setup),
        }, "msm.edit_schema_diagram",
        msmToolArgs.setSchemaDiagramSettings(this.projectPath, name, edit),
        (api) => {
            return api.setSchemaDiagramSettings(this.projectPath, name, edit);
        }, (files) => { return counted(files.length, "file"); });
        // msm wrote it: the next read takes it as the project's.
        this.#forget(name);
        this.#adopt.add(name);
    }

    /**
     * Renames a diagram of the project. Its changes are saved first, so
     * msm renames them too; ones made while it renames follow the name.
     *
     * @param name The diagram's name.
     * @param newName Its new name.
     *
     * @returns Once msm renamed it.
     */
    public async renameDiagram(name: string, newName: string): Promise<void> {
        await this.flush();
        await this.#enqueuedAction({
            doing: `Renaming the diagram ${name} of ${this.#schema}`,
            done: `Renamed the diagram ${name} of ${this.#schema} `
                + `to ${newName}`,
        }, "msm.edit_schema_diagram",
        msmToolArgs.renameSchemaDiagram(this.projectPath, name, newName),
        (api) => {
            return api.renameSchemaDiagram(this.projectPath, name, newName);
        }, (files) => { return counted(files.length, "file"); });
        // The hash takes the name in: the next read has the renamed one's.
        this.#forget(name);
        this.#adopt.add(newName);
        const later = this.#pending.get(name);
        this.#drop(name);
        this.#gone.add(name);
        this.#gone.delete(newName);
        if (later !== undefined) {
            this.#schedule({ ...later.document, name: newName }, true);
        }
    }

    /**
     * Finds what changed in the project since this source last read it or
     * wrote it, now that its files changed on disk: an agent's msm call or
     * a text editor, or this source's own write, which finds nothing. Runs
     * in the queue, so a save waiting does not write meanwhile; where the
     * viewer has changes of a diagram changed outside, the user decides
     * which to keep, and the project's drop them.
     *
     * Quiet: every change on disk looks, the source's own saves included.
     * The summary comes first, which says whether the snapshot is stale
     * and, from a shell with diagram hashes, whether anything changed at
     * all; the rows are read only where it cannot tell.
     *
     * @returns What changed. A source that had nothing to compare with
     *          (never read, nothing written) takes all of it as changed,
     *          but has no viewer to read it again.
     */
    public outsideChanges(): Promise<IOutsideChanges> {
        return this.#enqueue(async () => {
            const listing = await this.#quietCall(`list the diagrams of `
                + this.#schema, (api) => {
                return api.listSchemaDiagrams(this.projectPath);
            });
            const stale = listing.schemaDefinition?.current === false;
            if (this.#unchangedBy(listing)) {
                return { changed: false, reload: false, stale, diagrams: [] };
            }
            const rows = await this.#quietCall(`read the diagrams of `
                + this.#schema, (api) => {
                return api.getSchemaDiagrams(this.projectPath);
            });
            const known = this.#known;
            const before = this.#bases;
            const snapshot = known && !this.#adoptSnapshot
                && schemaDefinitionOf(rows)?.source_hash !== this.#snapshotHash;
            const adopt = new Set(this.#adopt);
            this.#takeRows(rows);
            this.#adopt.clear();
            if (!known) {
                return { changed: true, reload: false, stale, diagrams: [] };
            }
            const now = this.#bases;
            const names = new Set([...before.keys(), ...now.keys()]);
            const diagrams = [...names].filter((name) => {
                return !adopt.has(name) && before.get(name) !== now.get(name);
            });
            const kept: string[] = [];
            for (const name of diagrams) {
                if (!this.#pending.has(name)) {
                    continue;
                }
                if (now.has(name)
                    && await this.host.keepChanges?.(name) === true) {
                    // Saved over the project's in their turn; their draft
                    // is made against the project's diagram now.
                    kept.push(name);
                    const pending = this.#pending.get(name);
                    if (pending !== undefined) {
                        this.#keepDraft(pending.document, now.get(name)!);
                    }
                } else {
                    this.host.log(`Dropped the unsaved changes of the `
                        + `diagram ${name} of ${this.projectPath}: it was `
                        + "changed outside VS Code.");
                    this.#drop(name);
                }
            }

            return {
                changed: snapshot || diagrams.length > 0,
                reload: snapshot || diagrams.some((name) => {
                    return !kept.includes(name);
                }),
                stale,
                diagrams,
            };
        });
    }

    /**
     * @param listing The project's diagram summary.
     *
     * @returns Whether it says the project is as this source last had it:
     *          only a shell with diagram hashes can say so.
     */
    #unchangedBy(listing: IMsmDiagramListing): boolean {
        const snapshot = listing.schemaDefinition?.source_hash;
        if (!this.#known || this.#adoptSnapshot || this.#adopt.size > 0
            || snapshot === undefined || snapshot !== this.#snapshotHash
            || listing.diagrams.length !== this.#msmHashes.size) {
            return false;
        }

        return listing.diagrams.every((diagram) => {
            return diagram.hash !== undefined
                && this.#msmHashes.get(diagram.name) === diagram.hash;
        });
    }

    /**
     * Takes the project's diagrams and snapshot as msm answered them as
     * what changes outside are compared with, and saves made against.
     */
    #takeRows(rows: readonly IDiagramRow[]): void {
        this.#known = true;
        this.#bases = hashesOf(rows);
        this.#msmHashes = msmHashesOf(rows);
        this.#snapshotHash = schemaDefinitionOf(rows)?.source_hash;
        this.#adoptSnapshot = false;
    }

    /** Forgets a diagram's hashes: msm wrote it, or it is gone. */
    #forget(name: string): void {
        this.#bases.delete(name);
        this.#msmHashes.delete(name);
    }

    /** Keeps a diagram's changes as a draft made against a project's hash. */
    #keepDraft(document: IDiagramDocument, base: string): void {
        try {
            this.host.drafts.put(this.projectPath, document, base);
        } catch (error) {
            this.host.log(`Could not keep the changes of the diagram `
                + `${document.name}: ${errorText(error)}`);
        }
    }

    /** Forgets a diagram's changes not saved yet, and their draft. */
    #drop(name: string): void {
        const pending = this.#pending.get(name);
        if (pending?.timer !== undefined) {
            clearTimeout(pending.timer);
        }
        if (this.#pending.delete(name) && this.#pending.size === 0) {
            this.onSaveState?.({ state: "saved" });
        }
        this.host.drafts.remove(this.projectPath, name);
    }

    public async edit(
        edits: IMsmSchemaEdit[],
        baseHash: string,
        documents: IDiagramDocument[] = [],
        reference?: string,
    ): Promise<ISchemaEditOutcome> {
        // msm makes the diagrams follow a rename from what it has stored:
        // the viewer's changes go first.
        await this.flush();
        let result: Awaited<ReturnType<IMsmApi["editSchema"]>>;
        try {
            result = await this.#editAction(edits, baseHash, reference);
        } catch (error) {
            // A figure of an object that was not made goes with it.
            for (const document of documents) {
                this.#drop(document.name);
            }
            throw error;
        }
        for (const document of documents) {
            // Changes made since are newer, and saved in their turn.
            if (!this.#pending.has(document.name)) {
                this.#version += 1;
                this.#pending.set(document.name,
                    { document, version: this.#version });
                // The edit is made either way: a failed save is reported
                // by the save, not as a refused edit.
                await this.#enqueue(() => { return this.#save(document.name); })
                    .catch(() => { /* reported by the save */ });
            }
        }

        return {
            model: assembleSchemaModel(result.rows),
            notes: result.notes.map((note) => { return note.message; }),
        };
    }

    /**
     * Puts CREATE statements of schema objects into the project, where msm
     * keeps each kind, as an edit of the schema in turn with the viewer's.
     *
     * @param statements One CREATE each.
     * @param baseHash The snapshot's `source_hash` they were made against.
     * @param expect What each statement must create.
     *
     * @returns Where each statement went.
     */
    public async setSchemaStatements(
        statements: string[],
        baseHash: string,
        expect: IMsmExpectedObject[],
    ): Promise<IMsmStatementCreated[]> {
        const objects = `${expect.map((object) => {
            return `the ${object.kind} ${object.name}`;
        }).join(", ")} to ${this.#schema}`;
        const set = await this.#setStatements({
            doing: `Adding ${objects}`, done: `Added ${objects}`,
        }, statements, baseHash, { expect }, { expect });

        return set.statements.filter(isCreated);
    }

    /**
     * Puts REST statements into the project's MSM Section 180, where msm
     * keeps them, as an edit of the schema in turn with the viewer's.
     *
     * @param statements One CREATE of a REST item each.
     * @param baseHash The snapshot's `source_hash` they were made against.
     * @param words What the Actions tab says of them.
     * @param replaces The REST object a renamed one stands in for.
     *
     * @returns How many statements were set.
     */
    public async setRestStatements(
        statements: string[],
        baseHash: string,
        words: { doing: string; done: string },
        replaces?: IMsmRestItem,
    ): Promise<number> {
        const set = await this.#setStatements(words, statements, baseHash,
            { replaces }, { statements: statements.length,
                ...(replaces === undefined ? {} : { replaces }) });

        return set.statements.length;
    }

    /**
     * Writes the REST client SDK of a service of the project's MSM
     * Section 180, as an action, after the edits queued before it: it
     * reads what they wrote. The diagrams' waiting saves are not waited
     * for, as the SDK reads no diagram.
     *
     * @param service The service's request path.
     * @param directory The SDK folder.
     * @param options What to write; none regenerates the folder.
     * @param words What the Actions tab says of it.
     *
     * @returns The files written, and what msm warns of.
     */
    public async dumpRestSdk(
        service: string,
        directory: string,
        options: IMsmRestSdkOptions,
        words: { doing: string; done: string },
    ): Promise<IMsmRestSdkDumped> {
        return this.#enqueuedAction(words, "msm.dump_rest_sdk",
            { service, directory }, (api) => {
                return api.dumpRestSdk(this.projectPath, service, directory,
                    options);
            }, sdkDetail);
    }

    /**
     * Removes a REST service, schema or object from the project's MSM
     * Section 180, with what is on it, in turn with the viewer's edits.
     *
     * @param statement Its DROP REST.
     * @param baseHash The snapshot's `source_hash` it was named against.
     * @param words What the Actions tab says of it.
     *
     * @returns msm's notes: one where the project only names the item.
     */
    public async dropRestObject(
        statement: string,
        baseHash: string,
        words: { doing: string; done: string },
    ): Promise<string[]> {
        return notesOf(await this.#setStatements(words, [statement],
            baseHash, {}, { statements: [statement] }));
    }

    /**
     * Drops a schema object from the project, as an edit of the schema in
     * turn with the viewer's.
     *
     * @param kind The object's kind.
     * @param name Its name.
     * @param baseHash The snapshot's `source_hash` it was named against.
     *
     * @returns msm's notes, for a person.
     */
    public async dropSchemaObject(
        kind: ObjectType,
        name: string,
        baseHash: string,
    ): Promise<string[]> {
        const object = `the ${kind} ${name}`;
        const statement = dropInSchemaSql(kind, name);

        return notesOf(await this.#setStatements({
            doing: `Removing ${object} from ${this.#schema}`,
            done: `Removed ${object} from ${this.#schema}`,
        }, [statement], baseHash, {}, { statements: [statement] }));
    }

    /**
     * Writes statements into the project with `msm.set_schema_statements`
     * after the edits waiting, in turn with the viewer's.
     *
     * @param words What the Actions tab says of it.
     * @param statements The statements.
     * @param baseHash The snapshot's `source_hash` they were made against.
     * @param options What each must create, the REST object one replaces.
     * @param args The arguments the Actions tab shows.
     *
     * @returns msm's answer.
     */
    async #setStatements(
        words: { doing: string; done: string },
        statements: string[],
        baseHash: string,
        options: IMsmStatementsOptions,
        args: Record<string, unknown>,
    ): Promise<IMsmStatementsSet> {
        await this.flush();

        return this.#enqueuedAction(words, "msm.set_schema_statements", args,
            (api) => {
                return this.#against(baseHash, (hash) => {
                    return api.setSchemaStatements(this.projectPath,
                        statements, hash, options);
                });
            }, statementsDetail);
    }

    /**
     * Makes the project's schema snapshot again, after the diagrams'
     * changes, in turn with the viewer's edits: one made meanwhile would
     * be refused as made against the old snapshot.
     *
     * @param onlyIfStale Only where the project has a snapshot that msm
     *                    says is not the script's as it is (a script
     *                    saved): one that is current is left alone, so
     *                    making it, which writes Section 160, cannot lead
     *                    to another, and a project without one waits for
     *                    Update Schema Snapshot.
     *
     * @returns Whether it was made.
     */
    public async updateSnapshot(onlyIfStale = false): Promise<boolean> {
        await this.flush();

        return this.#enqueue(async () => {
            if (onlyIfStale) {
                const listing = await (await this.host.msmApi())
                    .listSchemaDiagrams(this.projectPath);
                if (listing.schemaDefinition?.current !== false) {
                    return false;
                }
            }
            await this.#action({
                doing: `Updating the schema snapshot of ${this.#schema}`,
                done: `Updated the schema snapshot of ${this.#schema}`,
            }, "msm.update_schema_definition", {}, (api) => {
                return api.updateSchemaDefinition(this.projectPath);
            }, () => { return ""; });
            this.#adoptSnapshot = true;

            return true;
        });
    }

    /**
     * Reads again, in turn with the viewer's edits, only the schemas the
     * project's snapshot references that msm no longer finds current:
     * after a project it links to changed. Its own script is not read,
     * so nothing waiting to be saved is sent first.
     *
     * @returns Whether msm wrote the snapshot: not where every entry was
     *          current.
     */
    public updateReferencedSchemas(): Promise<boolean> {
        return this.#enqueue(async () => {
            const files = await this.#quietCall(`read again the schemas `
                + `${this.#schema} references`, (api) => {
                return api.updateReferencedSchemas(this.projectPath);
            });
            if (files.length === 0) {
                return false;
            }
            this.#adoptSnapshot = true;

            return true;
        });
    }

    /**
     * Makes a change of the project against its newest snapshot, as it
     * runs in the queue: the one its caller read, or the one this
     * source's own changes since replaced it with. One made outside is
     * still refused as stale.
     *
     * @param baseHash The snapshot's `source_hash` the caller read.
     * @param call The msm call, against a snapshot's hash.
     *
     * @returns What msm answered; the diagrams' and the snapshot's hashes
     *          are taken from it.
     */
    async #against<T extends { rows: IDiagramRow[] }>(baseHash: string,
        call: (hash: string) => Promise<T>): Promise<T> {
        // A change undone gives an earlier hash again: followed once each.
        const seen = new Set([baseHash]);
        let hash = baseHash;
        for (let next = this.#replaced.get(hash);
            next !== undefined && !seen.has(next);
            next = this.#replaced.get(hash)) {
            seen.add(next);
            hash = next;
        }
        const result = await call(hash);
        this.#takeRows(result.rows);
        const now = this.#snapshotHash;
        if (now !== undefined && now !== hash) {
            this.#replaced.set(hash, now);
        }

        return result;
    }

    /**
     * Makes schema edits through msm, as an action of the queue.
     *
     * @param edits The edits.
     * @param baseHash The `source_hash` they were made against: the
     *                 snapshot's, or the reference's entry's.
     * @param reference A stored reference's schema, whose file they
     *                  change; its hash is the entry's, which no change of
     *                  the project's own replaces.
     */
    #editAction(
        edits: IMsmSchemaEdit[],
        baseHash: string,
        reference?: string,
    ): ReturnType<IMsmApi["editSchema"]> {
        return this.#enqueuedAction(editTitle(edits, reference ?? this.#schema),
            "msm.edit_schema", { edits: edits.map(describeEdit).join("; "),
                ...(reference === undefined ? {} : { schema: reference }) },
        async (api) => {
            if (reference !== undefined) {
                const result = await api.editSchema(this.projectPath, edits,
                    baseHash, reference);
                this.#takeRows(result.rows);

                return result;
            }

            return this.#against(baseHash, (hash) => {
                return api.editSchema(this.projectPath, edits, hash);
            });
        }, (edited) => {
            return counted(edited.files.length, "file");
        });
    }

    /** Runs work after everything queued before it. */
    #enqueue<T>(work: () => Promise<T>): Promise<T> {
        const run = this.#queue.then(work, work);
        this.#queue = run.catch(() => { /* the caller's to report */ });

        return run;
    }

    /**
     * Makes one msm call as an action of its own, after the calls queued
     * before it.
     */
    #enqueuedAction<T>(
        words: { doing: string; done: string },
        tool: string,
        args: Record<string, unknown>,
        call: (api: IMsmApi) => Promise<T>,
        detail: (value: T) => string,
    ): Promise<T> {
        return this.#enqueue(() => {
            return this.#action(words, tool, args, call, detail);
        });
    }

    /**
     * Makes one msm call that is no action of its own, now: one made so
     * often that the Actions tab would be full of it. Its failure is
     * logged, and thrown for the caller to show.
     *
     * @param what What it does, for the log: "save the diagram ...".
     * @param call The call.
     *
     * @returns What it returns.
     */
    async #quietCall<T>(
        what: string,
        call: (api: IMsmApi) => Promise<T>,
    ): Promise<T> {
        try {
            return await call(await this.host.msmApi());
        } catch (error) {
            this.host.log(`Could not ${what}: ${errorText(error)}`);
            throw error;
        }
    }

    /**
     * Makes one msm call as an action of its own, now: for work already
     * running in the queue.
     */
    #action<T>(
        words: { doing: string; done: string },
        tool: string,
        args: Record<string, unknown>,
        call: (api: IMsmApi) => Promise<T>,
        detail: (value: T) => string,
    ): Promise<T> {
        const group = new ActionGroup(this.host.put, GENERAL_ACTIONS, words);

        return group.run(() => {
            return group.step(words, `${tool}(${callArguments({
                ...args,
                schema_project_path: this.projectPath,
            })})`, async () => {
                return call(await this.host.msmApi());
            }, { detail });
        }, detail);
    }
}

/**
 * @param dumped What `msm.dump_rest_sdk` wrote.
 *
 * @returns It in a few words for its Actions row: the files, and each of
 *          msm's warnings, which the row is the only place to show.
 */
export const sdkDetail = (dumped: IMsmRestSdkDumped): string => {
    return [counted(dumped.files.length, "file"), ...dumped.warnings]
        .join("; ");
};

/**
 * @param set What `msm.set_schema_statements` did.
 *
 * @returns It in a few words for its Actions row: where each CREATE went,
 *          and what each DROP did.
 */
const statementsDetail = (set: IMsmStatementsSet): string => {
    return set.statements.map((statement) => {
        return isCreated(statement)
            ? `${statement.file}:${String(statement.line)}`
            : `${statement.action} ${statement.kind}`;
    }).join(", ");
};

/**
 * @param set What `msm.set_schema_statements` did.
 *
 * @returns msm's notes, for a person.
 */
const notesOf = (set: IMsmStatementsSet): string[] => {
    return set.notes.map((note) => { return note.message; });
};

/**
 * @param message Why msm refused to save a diagram.
 *
 * @returns Whether the diagram changed since the hash the save was made
 *          against (`base_hash`): an agent's msm call wrote it meanwhile.
 */
export const isStaleDiagram = (message: string): boolean => {
    return message.includes("The diagram `")
        && message.includes(
            "changed since the version the change was made against");
};

/**
 * @param message Why msm refused a schema edit.
 *
 * @returns Whether the project changed since the snapshot the viewer
 *          shows (msm's `StaleSchemaError`): then the viewer's copy is out
 *          of date, and only reading the project again helps.
 */
export const isStaleSnapshot = (message: string): boolean => {
    return /changed since the snapshot the edits were made against|has no schema snapshot yet/
        .test(message);
};

/**
 * @param edit A schema edit.
 *
 * @returns It in a few words, for its Actions row.
 */
export const describeEdit = (edit: IMsmSchemaEdit): string => {
    // A name, or an object named: `add_table`'s table.
    const names = ["table", "view", "routine", "column", "foreign_key",
        "index", "name"].map((key) => { return nameOf(edit[key]); })
        .filter((value) => { return value !== undefined; });
    const renamed = typeof edit.new_name === "string"
        ? [`-> ${edit.new_name}`] : [];

    return [edit.op, ...names, ...renamed].join(" ");
};
