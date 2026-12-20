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

import { readdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

import * as vscode from "vscode";

import {
    allFolders,
    folderNames,
    normalizeFolder,
    parentFolder,
    ROOT_FOLDER,
    subfoldersOf,
} from "../connections/connectionFolders.js";
import { reportError } from "../errorMessages.js";
import { McpToolError } from "../mcp/protocol.js";
import type { IServerStatus } from "../mcp/serverStarter.js";
import {
    OutdatedMsmError,
    type IMsmApi, type IMsmDiagramListing, type IMsmDiagramSummary,
    type IMsmListedProject,
    type IMsmReferencedSummary,
} from "../mcp/msmApi.js";
import { OBJECT_TYPES, type ConnectionColor } from "../mcp/types.js";
import { linkedProjectPath } from "../msm/developmentScript.js";
import { schemaNameOfFolder } from "../msm/msmFields.js";
import {
    diffUriOf,
    referenceOf,
    type IObjectRowMark,
    type IObjectRowPlace,
    type IProjectDiffSummary,
} from "../msm/projectDiffs.js";
import {
    diagramDocumentOf,
    referencedSchemaOf,
    schemaDefinitionOf,
    type IDiagramDocument,
    type ISchemaDefinition,
} from "../modeler/modelFormat.js";
import { referenceWhere } from "../details/objectDetails.js";
import { colorUriOf } from "./connectionColors.js";
import type { IFolderNode } from "./connectionsModel.js";
import {
    FolderColors,
    FolderSet,
    foldersToMove,
    isWithin,
    rebase,
    type IFolderMemento,
} from "./customFolders.js";
import {
    diagramRowsOf,
    type DiagramRowNode,
    type IDiagramFigureNode,
    type IDiagramLayerNode,
    type IDiagramMemberNode,
} from "./diagramRows.js";
import { ExpandedRows } from "./expandedRows.js";
import {
    DiagramsTreeItem,
    DiagramTreeItem,
    GROUP_ICONS,
    OBJECT_ICONS,
    ObjectGroupTreeItem,
    objectGroupsOf,
    objectsOf,
    draggedObjects,
    hasObjects,
    objectRefOf,
    objectUriList,
    ObjectTreeItem,
    outlineObjects,
    SchemaTreeItem,
    type IconResolver,
    type IDiagramEntryRow,
    type IDiagramsRow,
    type IObjectGroupRow,
    type IObjectRow,
    type ISchemaRow,
} from "./schemaTree.js";
import {
    objectEntries,
    objectOf,
    parseRestScript,
    schemaEntries,
    schemaOf,
    serviceEntries,
    serviceOf,
    type IRestScriptEntry,
} from "../mrs/restScript.js";
import type { IMrsObject, IMrsSchema, IMrsService } from "../mrs/mrsTypes.js";
import type { IRestObjectRef } from "../modeler/modelerProtocol.js";
import {
    MRS_ROOT_LABEL,
    objectLook,
    schemaLook,
    serviceLook,
} from "./mrsTreeItems.js";
import { MSM_RUN_EXTENSION_COMMAND } from "../msm/extensionWizard.js";
import { FolderTreeItem } from "./treeItems.js";
import { ViewStateTracker, type ViewState } from "./viewState.js";
import { counted, errorText } from "../text.js";

/** The id the MSM Projects view is contributed under. */
export const MSM_PROJECTS_VIEW_ID = "mariadb.msmProjects";

/**
 * The context key the view's welcome content switches on, a `ViewState`:
 * `unsupported` where the MariaDB Shell has no MSM Projects list yet (one
 * released before `msm.list_projects`).
 */
export const MSM_PROJECTS_VIEW_STATE_CONTEXT_KEY = "mariadb.msmProjectsView";

/**
 * @param error Why listing the projects failed.
 *
 * @returns Whether it failed because the MariaDB Shell is too old to have
 *          the MSM Projects list, which answers `Unknown tool: <name>`: the
 *          name with the server's tool-name separator, `.` by default
 *          (`msm.list_projects`), `_` with `--toolNameSeparator=_`; or
 *          whose tool answers in an older shape ({@link OutdatedMsmError}).
 */
export const isUnsupportedShell = (error: unknown): boolean => {
    return error instanceof OutdatedMsmError
        || (error instanceof McpToolError
            && /Unknown tool: msm[._]/u.test(error.message));
};

/** What a drag in the view carries: the rows dragged. */
export const MSM_PROJECTS_DRAG_MIME = "application/vnd.mariadb.msmprojects";

/**
 * Where in the global state the view keeps what the server does not: the
 * folders made with New Folder, the collapsed ones and the folders' colors,
 * as the Connections view does under keys of its own.
 */
export const MSM_FOLDERS_KEY = "mariadb.msmProjects.folders";
export const MSM_COLLAPSED_FOLDERS_KEY = "mariadb.msmProjects.collapsedFolders";
/** Where the rows left expanded (projects, schemas, groups, ...) are kept. */
export const MSM_EXPANDED_ROWS_KEY = "mariadb.msmProjects.expandedRows";
export const MSM_FOLDER_COLORS_KEY = "mariadb.msmProjects.folderColors";

/** A folder of the list, as the Connections view's folders are. */
export type IMsmFolderNode = IFolderNode;

/**
 * @param path A folder of the list.
 * @param empty Whether nothing is filed at or below it.
 *
 * @returns Its row.
 */
const folderNode = (path: string, empty: boolean): IMsmFolderNode => {
    return { kind: "folder", path, name: folderNames(path).at(-1)!, empty };
};

/** A project of the list. */
export interface IMsmProjectNode {
    kind: "project";
    project: IMsmListedProject;
}

/** A file or folder inside a project folder, as the Explorer shows it. */
export interface IMsmFileNode {
    kind: "file";
    path: string;
    directory: boolean;
}

/** Where a row of a project's schema is: the project folder. */
export interface IMsmProjectPlace {
    projectPath: string;
    /**
     * The schema a row is of where that is another one the project
     * references (msm.project.json's `schemaDependencies`): its objects
     * are kept in a stored reference or a linked project, not in the
     * project's script.
     */
    reference?: string;
}

/**
 * A project's schema, first among its rows, as the Connections view draws
 * a live one: its objects are those of the development script, as msm's
 * schema snapshot has them.
 */
export interface IMsmSchemaNode extends IMsmProjectPlace, ISchemaRow {
    /**
     * Whether the snapshot was made from the script as it is; undefined
     * where the project has none yet, or the shell cannot say. Not
     * `current`: to a schema row that is its connection's current schema,
     * which would take the row's menus away.
     */
    snapshotCurrent?: boolean;
    /** Whether the project has a snapshot at all. */
    snapshot: boolean;
    /** A referenced schema's row: what msm's listing says of it. */
    referenced?: IMsmReferencedSummary;
}

/** The folder of a project's schema diagrams, first in the project. */
export interface IMsmDiagramsNode extends IMsmProjectPlace, IDiagramsRow {}

/** A schema diagram of a project. */
export interface IMsmDiagramNode extends IMsmProjectPlace, IDiagramEntryRow {
    figures: number;
}

/** The folder of one type of the project's schema objects. */
export interface IMsmObjectGroupNode extends IMsmProjectPlace, IObjectGroupRow {}

/** A table, view or routine of the project's development script. */
export interface IMsmObjectNode extends IMsmProjectPlace, IObjectRow {}

/**
 * A project's REST SQL: MSM Section 180 of its development script, which
 * the MariaDB REST Service row is drawn from.
 */
export interface IMsmRestDefinition {
    /** The development script. */
    file: string;
    /** The section's body. */
    sql: string;
    /** The line of the script the body starts on, counted from 0. */
    line: number;
}

/** Where a REST row's statement is, which a click on it opens. */
export interface IMsmRestPlace extends IMsmProjectPlace {
    file: string;
    /** Counted from 0. */
    line: number;
}

/**
 * A project's MariaDB REST Service row, below its schema: the REST
 * services its development script creates.
 */
export interface IMsmRestRootNode extends IMsmProjectPlace {
    kind: "restRoot";
}

/** A REST service a project's development script creates. */
export interface IMsmRestServiceNode extends IMsmRestPlace {
    kind: "restService";
    service: IMrsService;
}

/** A REST schema of such a service. */
export interface IMsmRestSchemaNode extends IMsmRestPlace {
    kind: "restSchema";
    service: IMrsService;
    schema: IMrsSchema;
}

/** A REST object of such a schema. */
export interface IMsmRestObjectNode extends IMsmRestPlace {
    kind: "restObject";
    service: IMrsService;
    schema: IMrsSchema;
    object: IMrsObject;
}

export type MsmRestNode = IMsmRestRootNode | IMsmRestServiceNode
    | IMsmRestSchemaNode | IMsmRestObjectNode;

export type MsmProjectsNode = IMsmFolderNode | IMsmProjectNode | IMsmFileNode
    | IMsmSchemaNode | IMsmDiagramsNode | IMsmDiagramNode | DiagramRowNode
    | IMsmObjectGroupNode | IMsmObjectNode | MsmRestNode;

/**
 * @param node A REST object's row.
 *
 * @returns What places it on a diagram: its paths as Section 180 writes
 *          them.
 */
export const restObjectRefOf = (node: IMsmRestObjectNode): IRestObjectRef => {
    return { type: "rest", service: node.service.full_service_path,
        schema: node.schema.request_path, name: node.object.request_path };
};

/**
 * Every click on a row that cannot be expanded (an object, a REST object,
 * a diagram, a layer or figure with nothing under it): a double-click
 * opens it (`ProjectNavigation`). A row that can is left without, as
 * VS Code expands such a row only on its twistie: its double-click is the
 * two expands it makes (`ProjectNavigation.toggled`). Kept here, as the
 * tree draws it.
 */
export const MSM_ROW_CLICK_COMMAND = "mariadb.msm.rowClicked";

/** The commands on a project's diagrams. */
export const MSM_DIAGRAM_COMMANDS = {
    /**
     * Opens a diagram: the row's, else one of a project's (the row's, the
     * Explorer folder's, or one picked), asking which where it has several.
     */
    open: "mariadb.msm.openSchemaDiagram",
    /**
     * Adds an empty diagram to a project, set up in the Diagram Setup
     * editor, and opens it, to model on.
     */
    create: "mariadb.msm.newSchemaDiagram",
    /**
     * Opens a diagram's Diagram Setup editor (its name, paper, pages and
     * options), from its row.
     */
    setup: "mariadb.msm.diagramSetup",
    /** Renames a diagram, from its row. */
    rename: "mariadb.msm.renameSchemaDiagram",
    /** Lays a diagram out again, once confirmed; from its row. */
    layout: "mariadb.msm.layoutSchemaDiagram",
    /** Deletes a diagram from its project, once confirmed; from its row. */
    remove: "mariadb.msm.deleteSchemaDiagram",
} as const;

/** The commands on a project's schema row. */
export const MSM_SCHEMA_COMMANDS = {
    /** Makes msm's snapshot of the development script again. */
    updateSnapshot: "mariadb.msm.updateSchemaSnapshot",
    /** Renames a project's schema, before its first release. */
    rename: "mariadb.msm.renameSchema",
} as const;

/**
 * The commands a project's row offers now, in its menu's order and by its
 * groups - what package.json's `view/item/context` entries offer the row,
 * by its `contextValue` (`rowCommands.test.ts` holds the two together).
 * The overview's project tile offers the same.
 *
 * @param project The project: whether its folder is still there.
 * @param extensions Whether an installed MSM extension targets projects:
 *                   Run MSM Extension... is offered then.
 *
 * @returns The command ids, a group apiece.
 */
export const msmProjectCommandGroups = (
    project: { exists: boolean; diffed?: boolean },
    extensions = false,
): string[][] => {
    const list = ["mariadb.msm.removeFromProjects"];
    if (!project.exists) {
        return [list];
    }

    return [
        [
            "mariadb.msm.showProjectInformation",
            "mariadb.msm.prepareRelease",
            "mariadb.msm.generateDeploymentScript",
            "mariadb.msm.deploySchema",
        ],
        ["mariadb.msm.editProject", MSM_SCHEMA_COMMANDS.rename],
        [MSM_DIAGRAM_COMMANDS.open, MSM_DIAGRAM_COMMANDS.create],
        ["mariadb.msm.compareSchema",
            ...project.diffed === true ? ["mariadb.msm.clearSchemaDiff"] : []],
        list,
        ...extensions ? [[MSM_RUN_EXTENSION_COMMAND]] : [],
    ];
};

/** An existing project's row's context value. */
export const MSM_PROJECT_CONTEXT = "mariadbMsmProject";

/**
 * What a project's or schema's row's context value ends in once it was
 * compared.
 */
export const DIFFED = ".diffed";

/** What the view needs from the extension. */
export interface IMsmProjectsHost {
    msmApi(): Promise<IMsmApi>;
    /** The icons of a schema's rows, as the Connections view has them. */
    resolveIcon: IconResolver;
    /**
     * @param projectPath A project folder.
     *
     * @returns Its REST SQL, or undefined where its development script
     *          has no section for it.
     */
    restDefinition?(projectPath: string):
        Promise<IMsmRestDefinition | undefined>;
    /** How the server's startup is going, which the welcome content says. */
    status?: IServerStatus;
    /** Where the folders, collapsed folders and colors persist. */
    memento?: IFolderMemento;
    /**
     * Called with the project folders each time the server's list is
     * read: the extension follows their files.
     */
    listed?(projectPaths: string[]): void;
    /**
     * @param projectPath A project folder.
     * @param reference A schema it references; none for its own.
     *
     * @returns Whether the schema has a diff its rows are marked with:
     *          its row then offers Clear Diff.
     */
    diffed?(projectPath: string, reference?: string): boolean;
    /**
     * @param place An object's row.
     *
     * @returns What the row shows of its schema's diff, where it differs.
     */
    objectMark?(place: IObjectRowPlace): IObjectRowMark | undefined;
    /**
     * @param projectPath A project folder.
     *
     * @returns What its row shows of its schemas' diffs; none where it has
     *          none: its row then offers no Clear Diff.
     */
    diffSummary?(projectPath: string): IProjectDiffSummary | undefined;
    /**
     * @param path A file or folder of a project.
     *
     * @returns Whether its row carries git's marks (and the problems'),
     *          as the Explorer's does: none where this is missing.
     */
    gitMarks?(path: string): boolean;
    log(message: string): void;
}

/**
 * @param project A listed project.
 *
 * @returns Its schema's name: msm's, else its folder's name without the
 *          suffix.
 */
export const projectSchemaName = (project: IMsmListedProject): string => {
    return project.schemaName
        ?? schemaNameOfFolder(basename(project.projectPath));
};

/**
 * @param project A listed project.
 *
 * @returns What its row is called: its caption, else its schema, else its
 *          folder's name without the suffix.
 */
export const projectLabel = (project: IMsmListedProject): string => {
    if (project.caption !== "") {
        return project.caption;
    }

    return projectSchemaName(project);
};

/**
 * @param node A project row.
 *
 * @returns What its row says beside the label, as a connection's says
 *          `address · MCP`: the development version, and `MCP` where LLMs
 *          may work on it; `missing` for a folder that is gone.
 */
export const projectDescription = (node: IMsmProjectNode): string => {
    if (!node.project.exists) {
        return "missing";
    }

    return [node.project.developmentVersion,
        node.project.mcpAccess ? "MCP" : undefined]
        .filter((part) => { return part !== undefined; })
        .join(" · ");
};

/**
 * @param node A row.
 *
 * @returns The folder of the list it works in: a folder row's own, a
 *          project's folder, nothing for a file.
 */
export const msmFolderOf = (
    node: MsmProjectsNode | undefined,
): string | undefined => {
    if (node === undefined) {
        return undefined;
    }

    switch (node.kind) {
        case "folder": {
            return node.path;
        }

        case "project": {
            return node.project.folder;
        }

        default: {
            return undefined;
        }
    }
};

/**
 * Feeds the MSM Projects view: the MSM Projects list the server keeps
 * (`msm.list_projects`), filed in its folders, each project with its
 * development version and whether LLMs may work on it, and expandable to
 * the files in its folder.
 *
 * As in the Connections view, the server knows a folder only as the place
 * a project is filed: folders made with New Folder, the collapsed ones and
 * the folders' colors are kept here, in the global state.
 */
export class MsmProjectsTreeProvider
    implements vscode.TreeDataProvider<MsmProjectsNode>,
    vscode.TreeDragAndDropController<MsmProjectsNode>, vscode.Disposable {

    // Not text/uri-list: VS Code then marks the drag as one of resources,
    // and the editor area lays its drop overlay over a diagram's webview,
    // which takes the drop even with Shift held. A diagram asks for the
    // objects dragged instead (draggedObjects).
    public readonly dragMimeTypes = [MSM_PROJECTS_DRAG_MIME];
    public readonly dropMimeTypes = [MSM_PROJECTS_DRAG_MIME];

    readonly #onDidChangeTreeData =
        new vscode.EventEmitter<MsmProjectsNode | undefined>();
    public readonly onDidChangeTreeData = this.#onDidChangeTreeData.event;

    /**
     * Fires when what is read of projects is read again: a project's
     * folder where only its reads were dropped, nothing where the list
     * itself was. Not for a redraw that reads nothing again (a diagram or
     * REST SQL saved, a folder made, removed or colored).
     */
    readonly #onDidChangeProject = new vscode.EventEmitter<string | undefined>();
    public readonly onDidChangeProject = this.#onDidChangeProject.event;

    /**
     * Fires when a project's diagram listing may have changed: with its
     * folder where its reads were dropped or a diagram of it was saved
     * from the viewer (the listing's figure count changed, nothing read
     * again); with nothing where every project's reads were dropped.
     */
    readonly #onDidChangeDiagrams =
        new vscode.EventEmitter<string | undefined>();
    public readonly onDidChangeDiagrams = this.#onDidChangeDiagrams.event;

    /**
     * Fires when a project's folder moved (its schema renamed), before the
     * list is read again: what is open on the project can follow it.
     */
    readonly #onDidMoveProject =
        new vscode.EventEmitter<{ from: string; to: string }>();
    public readonly onDidMoveProject = this.#onDidMoveProject.event;

    /** The projects the rows were drawn from, until the next refresh. */
    #listing: Promise<IMsmProjectNode[]> | undefined;
    /** Each project's diagrams and snapshot state, until the next refresh. */
    readonly #listings =
        new Map<string, Promise<IMsmDiagramListing | undefined>>();
    /** Each project's schema snapshot, until the next refresh. */
    readonly #snapshots =
        new Map<string, Promise<ISchemaDefinition | undefined>>();
    /** Each project's REST SQL as read, until the next refresh. */
    readonly #rest = new Map<string, Promise<IRestRead | undefined>>();
    /**
     * Each diagram's document, by project and name (`diagramKey`), until
     * the next refresh or until a save hands over the new one.
     */
    readonly #diagrams =
        new Map<string, Promise<IDiagramDocument | undefined>>();
    readonly #viewState: ViewStateTracker;

    public readonly customFolders: FolderSet;
    public readonly collapsedFolders: FolderSet;
    /** Every other row left expanded; folders are open unless collapsed. */
    public readonly expandedRows: ExpandedRows;
    public readonly folderColors: FolderColors;

    public constructor(private readonly host: IMsmProjectsHost) {
        this.customFolders = new FolderSet(host.memento, MSM_FOLDERS_KEY);
        this.collapsedFolders = new FolderSet(host.memento,
            MSM_COLLAPSED_FOLDERS_KEY);
        this.expandedRows = new ExpandedRows(host.memento,
            MSM_EXPANDED_ROWS_KEY);
        this.folderColors = new FolderColors(host.memento,
            MSM_FOLDER_COLORS_KEY);
        this.#viewState = new ViewStateTracker(
            MSM_PROJECTS_VIEW_STATE_CONTEXT_KEY, host.status);
    }

    /** @returns What the view should say while it has no rows. */
    public get state(): ViewState {
        return this.#viewState.state;
    }

    /**
     * Reads the list again and redraws the view.
     *
     * @returns Nothing.
     */
    public refresh(): void {
        this.#listings.clear();
        this.#snapshots.clear();
        this.#rest.clear();
        this.#diagrams.clear();
        this.relist();
        this.#onDidChangeDiagrams.fire(undefined);
    }

    /**
     * Draws the rows again, from what is read already: a diff made or
     * cleared changes what a schema row offers.
     */
    public redraw(): void {
        this.#onDidChangeTreeData.fire(undefined);
    }

    /**
     * Reads the list of projects again and redraws the view; each
     * project's diagrams and snapshot are kept: what a project's settings
     * changed on disk (its version, its MCP access) shows in its row.
     *
     * @returns Nothing.
     */
    public relist(): void {
        this.#listing = undefined;
        this.#onDidChangeTreeData.fire(undefined);
        this.#onDidChangeProject.fire(undefined);
    }

    /**
     * Follows a project folder that moved (its schema renamed): the rows
     * left open under it, its files' rows too, stay open, and the list is
     * read again.
     *
     * @param from Its folder before.
     * @param to Its folder now.
     *
     * @returns Once the view is redrawn.
     */
    public async projectMoved(from: string, to: string): Promise<void> {
        // The list is dropped first: one asked for once the move is told
        // is read anew, never the one with the project at its old folder.
        this.#listing = undefined;
        this.#onDidMoveProject.fire({ from, to });
        await this.expandedRows.rename((id) => {
            const at = id.indexOf(":") + 1;

            return isRowOf(id, from)
                ? id.slice(0, at) + to + id.slice(at + from.length) : id;
        });
        // The moved project's reads; the others' stay.
        this.refreshProject(from);
    }

    /**
     * Reads a project's diagrams and snapshot again and redraws the view;
     * the list of projects is kept.
     *
     * @param projectPath The project whose schema changed.
     *
     * @returns Nothing.
     */
    public refreshProject(projectPath: string): void {
        this.#listings.delete(projectPath);
        this.#snapshots.delete(projectPath);
        this.#rest.delete(projectPath);
        for (const key of [...this.#diagrams.keys()]) {
            if (key.startsWith(diagramKey(projectPath, ""))) {
                this.#diagrams.delete(key);
            }
        }
        this.#onDidChangeTreeData.fire(undefined);
        this.#onDidChangeProject.fire(projectPath);
        this.#onDidChangeDiagrams.fire(projectPath);
    }

    /**
     * Follows a diagram the viewer saved: its rows are drawn from the
     * document saved, not read again.
     *
     * @param projectPath The project.
     * @param document The diagram as saved.
     *
     * @returns Nothing.
     */
    public diagramSaved(projectPath: string, document: IDiagramDocument): void {
        this.#diagrams.set(diagramKey(projectPath, document.name),
            Promise.resolve(document));
        // The listing keeps the figure count its row shows.
        void (this.#listings.get(projectPath) ?? Promise.resolve(undefined))
            .then((listing) => {
                const listed = listing?.diagrams.find((entry) => {
                    return entry.name === document.name;
                });
                if (listed !== undefined) {
                    listed.figures = document.figures.length;
                }
            }, () => { /* Read again on the next expand. */ })
            .finally(() => {
                this.#onDidChangeTreeData.fire(undefined);
                this.#onDidChangeDiagrams.fire(projectPath);
            });
    }

    /**
     * Reads a project's REST SQL again and redraws the view; its snapshot
     * and the list of projects are kept.
     *
     * @param projectPath The project whose Section 180 changed.
     *
     * @returns Nothing.
     */
    public refreshRest(projectPath: string): void {
        this.#rest.delete(projectPath);
        this.#onDidChangeTreeData.fire(undefined);
    }

    /**
     * @returns The projects, as last listed (listing them where they were
     *          not yet).
     */
    public projects(): Promise<IMsmProjectNode[]> {
        if (this.#listing === undefined) {
            const listing = this.#list();
            this.#listing = listing;
            // A failed listing is tried again on the next draw.
            listing.catch(() => {
                if (this.#listing === listing) {
                    this.#listing = undefined;
                }
            });
        }

        return this.#listing;
    }

    /**
     * @param projectPath A project folder.
     *
     * @returns Its row, where it is listed.
     */
    public async projectAt(
        projectPath: string,
    ): Promise<IMsmProjectNode | undefined> {
        return (await this.projects()).find((node) => {
            return node.project.projectPath === projectPath;
        });
    }

    /**
     * @param projectPath A project folder.
     *
     * @returns The other listed projects whose snapshots link a schema to
     *          it, as their listings - read once until the next refresh -
     *          name them. One that cannot be listed is left out, and so
     *          is an entry that names no folder.
     */
    public async linking(projectPath: string): Promise<string[]> {
        const linked = resolve(projectPath);
        const found = await Promise.all((await this.projects()).map(
            async ({ project }) => {
                if (resolve(project.projectPath) === linked) {
                    return undefined;
                }
                try {
                    const listing = await this.#listingOf(project.projectPath);
                    const links = (listing?.schemaDefinition?.referenced_schemas
                        ?? []).some((entry) => {
                        try {
                            return linkedProjectPath(project.projectPath,
                                entry) === linked;
                        } catch {
                            // An entry naming no folder; the others count.
                            return false;
                        }
                    });

                    return links ? project.projectPath : undefined;
                } catch {
                    return undefined;
                }
            }));

        return found.filter((path) => { return path !== undefined; });
    }

    /**
     * @returns Every folder of the view: those projects are filed in, with
     *          their parents, and those made with New Folder. The projects
     *          are as last listed; before a listing - the view not drawn
     *          yet - only the folders made with New Folder, so a dialog
     *          asking for them does not wait for the server to start.
     */
    public async folders(): Promise<string[]> {
        return this.#foldersOf(this.#listing === undefined
            ? [] : await this.#listing);
    }

    /**
     * @param projects The projects listed.
     *
     * @returns The folders they are filed in, with their parents, and
     *          those made with New Folder.
     */
    #foldersOf(projects: IMsmProjectNode[]): string[] {
        return allFolders([
            ...projects.map((node) => { return node.project.folder; }),
            ...this.customFolders.list(),
        ]);
    }

    public getTreeItem(node: MsmProjectsNode): vscode.TreeItem {
        const item = this.#itemOf(node);
        // VS Code reopens none of an extension's rows after a restart.
        if (node.kind !== "folder" && item.id !== undefined
            && item.collapsibleState
                === vscode.TreeItemCollapsibleState.Collapsed
            && this.expandedRows.has(item.id)) {
            item.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
        }

        return item;
    }

    /**
     * @param node A row.
     *
     * @returns Its item, as it is drawn before the rows left expanded.
     */
    #itemOf(node: MsmProjectsNode): vscode.TreeItem {
        switch (node.kind) {
            case "folder": {
                return this.#folderItem(node);
            }

            case "project": {
                const item = projectItem(node, this.host.resolveIcon);
                const summary = node.project.exists
                    ? this.host.diffSummary?.(node.project.projectPath)
                    : undefined;
                // A diff is on: the marks below are read as one, and the
                // row turns it off.
                if (summary !== undefined) {
                    item.description = [item.description, summary.description]
                        .filter(Boolean).join(" · ");
                    item.tooltip = `${String(item.tooltip)}\n\n`
                        + summary.tooltip;
                    item.contextValue = `${item.contextValue}${DIFFED}`;
                }

                return item;
            }

            case "schema": {
                const item = node.referenced === undefined
                    ? schemaItem(node, this.host.resolveIcon)
                    : referencedSchemaItem(node, node.referenced,
                        this.host.resolveIcon);
                const reference = referenceOf(node);
                // Marked as git marks the Explorer's files, by the diff.
                item.resourceUri = diffUriOf({ projectPath: node.projectPath,
                    reference });
                if (this.host.diffed?.(node.projectPath, reference) === true) {
                    item.contextValue = `${item.contextValue}${DIFFED}`;
                }

                return item;
            }

            case "diagrams": {
                return diagramsItem(node, this.host.resolveIcon);
            }

            case "diagram": {
                return diagramItem(node, this.host.resolveIcon);
            }

            case "diagramLayer":
            case "diagramFigure":
            case "diagramMember": {
                return diagramRowTreeItem(node, this.host.resolveIcon);
            }

            case "objectGroup": {
                const item = new ObjectGroupTreeItem(node, this.host.resolveIcon,
                    node.reference === undefined ? "mariadbMsm" : "mariadbMsmRef");
                item.id = rowIdOf(node);
                item.resourceUri = diffUriOf({ projectPath: node.projectPath,
                    reference: node.reference, objectType: node.objectType });

                return item;
            }

            case "object": {
                // A referenced schema's object has none of the project's
                // object menus but Edit Table... and Open Definition: it
                // is changed where it is kept.
                const item = new ObjectTreeItem(node, this.host.resolveIcon,
                    node.reference === undefined ? "mariadbMsm" : "mariadbMsmRef");
                item.id = rowIdOf(node);
                item.command = rowClick(item, node);
                // Its diff's letter and icon, never a resourceUri: VS Code
                // makes a drag of rows with one a drag of resources, whose
                // editor drop overlay takes a drop onto a diagram.
                const mark = this.host.objectMark?.({
                    projectPath: node.projectPath, reference: node.reference,
                    objectType: node.objectType, name: node.name });
                if (mark !== undefined) {
                    item.description = mark.letter;
                    item.iconPath = mark.icon;
                    item.tooltip = typeof item.tooltip === "string"
                        ? `${item.tooltip}\n${mark.tooltip}` : mark.tooltip;
                }

                return item;
            }

            case "restRoot":
            case "restService":
            case "restSchema":
            case "restObject": {
                return restItem(node, this.host.resolveIcon);
            }

            default: {
                return fileItem(node,
                    this.host.gitMarks?.(node.path) ?? false);
            }
        }
    }

    public async getChildren(
        node?: MsmProjectsNode,
    ): Promise<MsmProjectsNode[]> {
        try {
            if (node === undefined) {
                return await this.#topLevel();
            }

            switch (node.kind) {
                case "folder": {
                    return await this.#folderChildren(node.path);
                }

                case "project": {
                    if (!node.project.exists) {
                        return [];
                    }
                    const [schema, referenced, files] = await Promise.all([
                        this.#schemaOf(node.project),
                        this.#referencedOf(node.project.projectPath),
                        filesIn(node.project.projectPath),
                    ]);

                    // The diagrams first, right below the project; the
                    // schemas it references after its own; what is served
                    // of the schema over REST below them.
                    return [
                        { kind: "diagrams", projectPath: schema.projectPath,
                            schema: schema.schema },
                        schema,
                        ...referenced,
                        { kind: "restRoot", projectPath: schema.projectPath },
                        ...files,
                    ];
                }

                case "schema": {
                    if (node.referenced !== undefined) {
                        return await this.#referencedGroups(node.projectPath,
                            node.schema);
                    }

                    return objectGroupsOf({ projectPath: node.projectPath },
                        node.schema, OBJECT_TYPES);
                }

                case "diagrams": {
                    return await this.#diagramsOf(node.projectPath);
                }

                case "diagram": {
                    // In turn: reading the diagram keeps the snapshot that
                    // comes with it.
                    const document = await this.#diagram(node.projectPath,
                        node.name);
                    const definition = await this.snapshot(node.projectPath);

                    return document === undefined ? [] : diagramRowsOf(
                        { projectPath: node.projectPath, diagram: node.name },
                        document, definition);
                }

                case "diagramLayer": {
                    return node.figures;
                }

                case "diagramFigure": {
                    return node.members;
                }

                case "objectGroup": {
                    const { projectPath, reference } = node;
                    const definition = await this.snapshot(projectPath);
                    const objects = definition === undefined
                        || reference === undefined
                        ? definition : referencedSchemaOf(definition, reference);

                    return objects === undefined ? [] : objectsOf(
                        reference === undefined ? { projectPath }
                            : { projectPath, reference },
                        node, outlineObjects(objects, node.objectType));
                }

                case "restRoot":
                case "restService":
                case "restSchema": {
                    return await this.#restChildren(node);
                }

                case "diagramMember":
                case "object":
                case "restObject": {
                    return [];
                }

                default: {
                    return node.directory ? await filesIn(node.path) : [];
                }
            }
        } catch (error) {
            // A tree that throws shows nothing and says nothing.
            reportError(this.host.log, error, whatFailed(node));

            return [];
        }
    }

    /**
     * @param projectPath A project folder.
     *
     * @returns Its diagrams and its snapshot's state, as msm lists them,
     *          read once until the next refresh; nothing from a MariaDB
     *          Shell too old to have them, which is logged, not notified on
     *          every expand.
     */
    #listingOf(projectPath: string): Promise<IMsmDiagramListing | undefined> {
        return this.#cached(this.#listings, projectPath, async () => {
            try {
                return await (await this.host.msmApi())
                    .listSchemaDiagrams(projectPath);
            } catch (error) {
                if (isUnsupportedShell(error)) {
                    this.host.log("The MariaDB Shell has no schema diagrams "
                        + "for MSM projects; a newer version is needed.");

                    return undefined;
                }
                throw error;
            }
        });
    }

    /**
     * @param projectPath A project folder.
     * @param name One of its diagrams.
     *
     * @returns The diagram's document, read once until the next refresh
     *          (or the next save); nothing where msm has none of the name.
     */
    #diagram(projectPath: string,
        name: string): Promise<IDiagramDocument | undefined> {
        return this.#cached(this.#diagrams, diagramKey(projectPath, name),
            async () => {
                const rows = await (await this.host.msmApi())
                    .getSchemaDiagrams(projectPath, name);
                if (!this.#snapshots.has(projectPath)) {
                    this.#snapshots.set(projectPath,
                        Promise.resolve(schemaDefinitionOf(rows)));
                }
                return diagramDocumentOf(rows, name);
            });
    }

    /**
     * @param projectPath A project folder.
     *
     * @returns Its schema diagrams, as msm lists them, read once until the
     *          next refresh; none from a MariaDB Shell too old to have
     *          them.
     */
    public async diagrams(projectPath: string): Promise<IMsmDiagramSummary[]> {
        return (await this.#listingOf(projectPath))?.diagrams ?? [];
    }

    /**
     * @param projectPath A project folder.
     *
     * @returns msm's schema snapshot of its development script, read once
     *          until the next refresh; nothing where it has none.
     */
    public snapshot(projectPath: string): Promise<ISchemaDefinition | undefined> {
        return this.#cached(this.#snapshots, projectPath, async () => {
            const listing = await this.#listingOf(projectPath);
            if (!listing?.schemaDefinition) {
                return undefined;
            }

            // One diagram's row at most comes with the snapshot, not all.
            return schemaDefinitionOf(await (await this.host.msmApi())
                .getSchemaDiagrams(projectPath, listing.diagrams[0]?.name));
        });
    }

    /**
     * @param node A project's MariaDB REST Service row, a service or a REST
     *             schema under it.
     *
     * @returns The rows under it, as the development script's REST SQL
     *          creates them, in the script's order.
     */
    async #restChildren(
        node: IMsmRestRootNode | IMsmRestServiceNode | IMsmRestSchemaNode,
    ): Promise<MsmRestNode[]> {
        const { projectPath } = node;
        const read = await this.#cached(this.#rest, projectPath, async () => {
            const definition = await this.host.restDefinition?.(projectPath);

            return definition === undefined ? undefined
                : { definition, entries: parseRestScript(definition.sql) };
        });
        if (read === undefined) {
            return [];
        }
        const { definition, entries } = read;
        const place = (entry: IRestScriptEntry): IMsmRestPlace => {
            return { projectPath, file: definition.file,
                line: definition.line + entry.line };
        };

        switch (node.kind) {
            case "restRoot": {
                return serviceEntries(entries).map((entry) => {
                    return { kind: "restService", ...place(entry),
                        service: serviceOf(entry) };
                });
            }

            case "restService": {
                return schemaEntries(entries, node.service.full_service_path)
                    .map((entry) => {
                        return { kind: "restSchema", ...place(entry),
                            service: node.service, schema: schemaOf(entry) };
                    });
            }

            default: {
                return objectEntries(entries, node.service.full_service_path,
                    node.schema.request_path).map((entry) => {
                    return { kind: "restObject", ...place(entry),
                        service: node.service, schema: node.schema,
                        object: objectOf(entry) };
                });
            }
        }
    }

    /**
     * @param cache Where answers are kept until the next refresh.
     * @param key What is asked about.
     * @param read Reads the answer.
     *
     * @returns The kept answer, read where there is none; a failed read is
     *          not kept, so the next draw tries again.
     */
    #cached<T>(cache: Map<string, Promise<T>>, key: string,
        read: () => Promise<T>): Promise<T> {
        const kept = cache.get(key);
        if (kept !== undefined) {
            return kept;
        }
        const reading = read();
        cache.set(key, reading);
        reading.catch(() => {
            if (cache.get(key) === reading) {
                cache.delete(key);
            }
        });

        return reading;
    }

    /**
     * @param project A listed project.
     *
     * @returns Its schema row: named as the project's schema, saying
     *          whether msm's snapshot is the script's as it is.
     */
    async #schemaOf(project: IMsmListedProject): Promise<IMsmSchemaNode> {
        const listing = await this.#listingOf(project.projectPath);

        return {
            kind: "schema",
            projectPath: project.projectPath,
            schema: projectSchemaName(project),
            snapshot: listing?.schemaDefinition !== undefined,
            snapshotCurrent: listing?.schemaDefinition?.current,
        };
    }

    /**
     * @param projectPath A project folder.
     *
     * @returns The rows of the schemas it references, as msm's listing
     *          names them, in msm.project.json's order.
     */
    async #referencedOf(projectPath: string): Promise<IMsmSchemaNode[]> {
        const listing = await this.#listingOf(projectPath);

        return (listing?.schemaDefinition?.referenced_schemas ?? [])
            .map((entry): IMsmSchemaNode => {
                return {
                    kind: "schema",
                    projectPath,
                    schema: entry.name,
                    snapshot: true,
                    snapshotCurrent: entry.current,
                    referenced: entry,
                };
            });
    }

    /**
     * @param projectPath A project folder.
     * @param schema A schema it references.
     *
     * @returns The object groups of that schema that have objects in the
     *          snapshot: a stored reference keeps tables, views and
     *          sequences only, so the others would always be empty.
     */
    async #referencedGroups(projectPath: string,
        schema: string): Promise<IMsmObjectGroupNode[]> {
        const definition = await this.snapshot(projectPath);
        const entry = definition === undefined
            ? undefined : referencedSchemaOf(definition, schema);
        if (entry === undefined) {
            return [];
        }
        const types = OBJECT_TYPES.filter((type) => {
            return hasObjects(entry, type);
        });

        return objectGroupsOf({ projectPath, reference: schema }, schema,
            types);
    }

    /**
     * @param projectPath A project folder.
     *
     * @returns Its schema diagrams, as msm lists them.
     */
    async #diagramsOf(projectPath: string): Promise<IMsmDiagramNode[]> {
        const listing = await this.#listingOf(projectPath);

        return (listing?.diagrams ?? []).map((diagram) => {
            return { kind: "diagram" as const, projectPath,
                name: diagram.name, figures: diagram.figures };
        });
    }

    /**
     * @returns The top level's rows, telling the welcome content how the
     *          listing went: a failure is logged and said there, not
     *          notified on every draw, as in the other views.
     */
    async #topLevel(): Promise<MsmProjectsNode[]> {
        try {
            const children = await this.#folderChildren(ROOT_FOLDER);
            this.#viewState.listed();

            return children;
        } catch (error) {
            if (isUnsupportedShell(error)) {
                this.host.log("The MariaDB Shell has no MSM Projects list; "
                    + "a newer version is needed.");
                this.#viewState.unsupported();
            } else {
                this.host.log("Failed to list the MSM projects: "
                    + errorText(error));
                this.#viewState.failed();
            }

            return [];
        }
    }

    /**
     * @param node A row.
     *
     * @returns The folder row it is in, which `reveal` walks up through;
     *          undefined at the top level and for files, never revealed.
     */
    public getParent(node: MsmProjectsNode): MsmProjectsNode | undefined {
        if (node.kind !== "folder" && node.kind !== "project") {
            return undefined;
        }
        const folder = node.kind === "folder"
            ? parentFolder(node.path) : node.project.folder;

        // A folder something is in.
        return folder === ROOT_FOLDER ? undefined : folderNode(folder, false);
    }

    /**
     * Notes a row the user collapsed: a folder is redrawn closed, any other
 * row is drawn closed after a restart.
     *
     * @param node The row collapsed.
     *
     * @returns Nothing.
     */
    public async collapsed(node: MsmProjectsNode): Promise<void> {
        if (node.kind === "folder") {
            await this.collapsedFolders.add(node.path);
            this.#onDidChangeTreeData.fire(node);
        } else {
            await this.expandedRows.delete(rowIdOf(node));
        }
    }

    /**
     * Notes a row the user expanded: a folder is redrawn open, any other row
 * is drawn open again after a restart.
     *
     * @param node The row expanded.
     *
     * @returns Nothing.
     */
    public async expanded(node: MsmProjectsNode): Promise<void> {
        if (node.kind === "folder") {
            if (await this.collapsedFolders.delete(node.path)) {
                this.#onDidChangeTreeData.fire(node);
            }
        } else {
            await this.expandedRows.add(rowIdOf(node));
        }
    }

    // --- folders ----------------------------------------------------------

    /**
     * Makes a folder, which stays until it is removed.
     *
     * @param path The folder.
     *
     * @returns Nothing.
     */
    public async newFolder(path: string): Promise<void> {
        await this.customFolders.add(path);
        // Kept here alone: the server's list is as it was.
        this.#onDidChangeTreeData.fire(undefined);
    }

    /**
     * Removes an empty folder, and what is kept of it.
     *
     * @param folder The folder.
     *
     * @returns Nothing.
     */
    public async removeFolder(folder: IMsmFolderNode): Promise<void> {
        await Promise.all([
            this.customFolders.remove(folder.path),
            this.collapsedFolders.remove(folder.path),
            this.folderColors.remove(folder.path),
        ]);
        this.#onDidChangeTreeData.fire(undefined);
    }

    /**
     * Renames a folder: every project in and below it is filed anew.
     *
     * @param folder The folder.
     * @param name Its new name, one folder name.
     *
     * @returns Nothing.
     */
    public async renameFolder(
        folder: IMsmFolderNode,
        name: string,
    ): Promise<void> {
        const renamed = normalizeFolder(`${parentFolder(folder.path)}/${name}`);
        if (renamed !== folder.path && renamed !== ROOT_FOLDER) {
            await this.#refile([{ from: folder.path, to: renamed }], []);
        }
    }

    /**
     * @param folder The folder.
     * @param color Its color; undefined for none.
     *
     * @returns Nothing.
     */
    public async setFolderColor(
        folder: IMsmFolderNode,
        color: ConnectionColor | undefined,
    ): Promise<void> {
        await this.folderColors.set(folder.path, color);
        this.#onDidChangeTreeData.fire(undefined);
    }

    // --- drag and drop ----------------------------------------------------

    /**
     * Starts a drag of the projects and folders selected; files stay where
     * they are on disk.
     *
     * @param source The rows dragged.
     * @param dataTransfer What the drag carries.
     */
    public handleDrag(
        source: readonly MsmProjectsNode[],
        dataTransfer: vscode.DataTransfer,
    ): void {
        // Folders and projects are filed elsewhere in the view.
        const dragged = source.filter((node) => {
            return node.kind === "folder" || node.kind === "project";
        });
        if (dragged.length > 0) {
            dataTransfer.set(MSM_PROJECTS_DRAG_MIME,
                new vscode.DataTransferItem(dragged));
        }
        // Tables, views and routines go onto a diagram of the project, as
        // do its REST objects.
        const uris = objectUriList(source.flatMap((node) => {
            if (node.kind !== "object" && node.kind !== "restObject") {
                return [];
            }
            const ref = node.kind === "object"
                ? objectRefOf(node) : restObjectRefOf(node);

            return [{ place: { projectPath: node.projectPath }, ref }];
        }));
        // A webview gets nothing a tree sets: a diagram asks for them on
        // the drop.
        draggedObjects.remember(uris);
    }

    /**
     * Files what was dragged where it was dropped: in the folder dropped
     * on, the folder of the project dropped on, or the top level. A folder
     * moves whole, keeping its name; one dropped into itself goes nowhere.
     *
     * @param target The row dropped on; undefined for empty space.
     * @param dataTransfer What the drag carries.
     *
     * @returns Nothing.
     */
    public async handleDrop(
        target: MsmProjectsNode | undefined,
        dataTransfer: vscode.DataTransfer,
    ): Promise<void> {
        // A drag that ended here is not one for a diagram.
        draggedObjects.take();
        const carried: unknown = dataTransfer.get(MSM_PROJECTS_DRAG_MIME)
            ?.value;
        const rows = Array.isArray(carried)
            ? (carried as Array<MsmProjectsNode | undefined>) : [];
        const into = target === undefined ? ROOT_FOLDER : msmFolderOf(target);
        if (into === undefined) {
            return;
        }

        const folders = foldersToMove(rows.filter(
            (node): node is IMsmFolderNode => { return node?.kind === "folder"; }),
        into);
        // A project dragged along with the folder it is in moves with it.
        const projects = rows.filter((node): node is IMsmProjectNode => {
            return node?.kind === "project" && !folders.some(({ from }) => {
                return isWithin(node.project.folder, from);
            });
        });
        if (folders.length === 0 && projects.length === 0) {
            return;
        }

        await this.#refile(folders, projects.map((node) => {
            return { projectPath: node.project.projectPath, folder: into };
        }));
    }

    /**
     * Moves folders and projects, and redraws the view however it went.
     *
     * @param folders Each folder to move, with all that is in it.
     * @param filings Projects to file somewhere of their own.
     *
     * @returns Nothing.
     */
    async #refile(
        folders: Array<{ from: string; to: string }>,
        filings: Array<{ projectPath: string; folder: string }>,
    ): Promise<void> {
        try {
            const projects = await this.projects();
            const all = [...filings];
            for (const node of projects) {
                for (const { from, to } of folders) {
                    if (isWithin(node.project.folder, from)) {
                        all.push({
                            projectPath: node.project.projectPath,
                            folder: rebase(node.project.folder, from, to),
                        });
                    }
                }
            }

            const api = await this.host.msmApi();
            const listed = new Map(projects.map((node) => {
                return [node.project.projectPath, node.project.folder];
            }));
            // One after the other, as `fileConnections` moves connections:
            // each call rewrites the server's one list, and two at once
            // could lose each other's change.
            for (const { projectPath, folder } of all) {
                if (listed.get(projectPath) !== folder) {
                    await api.updateProject(projectPath, { folder });
                    this.host.log(`Moved '${projectPath}' to '${folder}'.`);
                }
            }
            for (const { from, to } of folders) {
                await Promise.all([
                    this.customFolders.move(from, to),
                    this.collapsedFolders.move(from, to),
                    this.folderColors.move(from, to),
                ]);
            }
        } catch (error) {
            reportError(this.host.log, error, "move the MSM projects");
        } finally {
            this.refresh();
        }
    }

    // --- rows -------------------------------------------------------------

    /**
     * @returns The projects, each with its development version, as the
     *          server lists them.
     */
    async #list(): Promise<IMsmProjectNode[]> {
        const listed = await (await this.host.msmApi()).listProjects();
        this.host.listed?.(listed.map((project) => {
            return project.projectPath;
        }));
        // The rows of projects no longer listed are not kept open.
        void this.expandedRows.prune((id) => {
            return listed.some((project) => {
                return isRowOf(id, project.projectPath);
            });
        });

        return listed.map((project) => {
            // In the one spelling the folder rows are drawn from, whatever
            // wrote the entry: a project filed in `Shop/` is in `/Shop`.
            return {
                kind: "project",
                project: { ...project, folder: normalizeFolder(project.folder) },
            };
        });
    }

    /**
     * @param folder A folder of the list; `/` for the top level.
     *
     * @returns Its subfolders, sorted, then its projects, by label.
     */
    async #folderChildren(folder: string): Promise<MsmProjectsNode[]> {
        const projects = await this.projects();
        const subfolders = subfoldersOf(this.#foldersOf(projects), folder)
            .map((path) => {
                return folderNode(path, !projects.some((node) => {
                    return isWithin(node.project.folder, path);
                }));
            });
        const inHere = projects.filter((node) => {
            return node.project.folder === folder;
        }).sort((left, right) => {
            return projectLabel(left.project)
                .localeCompare(projectLabel(right.project));
        });

        return [...subfolders, ...inHere];
    }

    /**
     * @param node A folder.
     *
     * @returns Its row, open unless the user closed it, in its color.
     */
    #folderItem(node: IMsmFolderNode): vscode.TreeItem {
        return new FolderTreeItem(node, !this.collapsedFolders.has(node.path),
            this.folderColors.get(node.path),
            { id: "msmFolder", contextValue: "mariadbMsmFolder" });
    }

    public dispose(): void {
        this.#viewState.dispose();
        this.#onDidChangeTreeData.dispose();
        this.#onDidChangeProject.dispose();
        this.#onDidChangeDiagrams.dispose();
        this.#onDidMoveProject.dispose();
    }
}

/**
 * @param node A row other than a folder.
 *
 * @returns Its id: the same across refreshes and restarts, so the rows
 *          left expanded are drawn so again.
 */
export const rowIdOf = (node: Exclude<MsmProjectsNode, IMsmFolderNode>): string => {
    switch (node.kind) {
        case "project": {
            return `msmProject:${node.project.projectPath}`;
        }

        case "schema": {
            return node.referenced === undefined
                ? `msmSchema:${node.projectPath}`
                : `msmRefSchema:${node.projectPath}:`
                    + node.schema.toLowerCase();
        }

        case "diagrams": {
            return `msmDiagrams:${node.projectPath}`;
        }

        case "diagram": {
            return `msmDiagram:${node.projectPath}:${node.name}`;
        }

        case "diagramLayer": {
            return `msmDiagramLayer:${node.projectPath}:${node.diagram}:`
                + node.layer.id;
        }

        case "diagramFigure": {
            return `msmDiagramFigure:${node.projectPath}:${node.diagram}:`
                + node.figure.id;
        }

        case "diagramMember": {
            return `msmDiagramMember:${node.projectPath}:${node.diagram}:`
                + `${node.figureId}:${node.objectType}:${node.name}`;
        }

        case "objectGroup": {
            return `msm${referencedId(node)}Group:${node.projectPath}:`
                + `${referencedPart(node)}${node.objectType}`;
        }

        case "object": {
            return `msm${referencedId(node)}Object:${node.projectPath}:`
                + `${referencedPart(node)}${node.objectType}:${node.name}`;
        }

        case "restRoot": {
            return `msmRest:${node.projectPath}`;
        }

        case "restService": {
            return `msmRestService:${node.projectPath}:`
                + node.service.full_service_path;
        }

        case "restSchema": {
            return `msmRestSchema:${node.projectPath}:`
                + `${node.service.full_service_path}:`
                + node.schema.request_path;
        }

        case "restObject": {
            return `msmRestObject:${node.projectPath}:`
                + `${node.service.full_service_path}:`
                + `${node.schema.request_path}:${node.object.request_path}`;
        }

        default: {
            return `msmFile:${node.path}`;
        }
    }
};

/**
 * @param node A row of a project's schema or of one it references.
 *
 * @returns What its id's kind says of that: `Ref` for a referenced one.
 */
const referencedId = (node: IMsmProjectPlace): string => {
    return node.reference === undefined ? "" : "Ref";
};

/**
 * @param node A row of a project's schema or of one it references.
 *
 * @returns The referenced schema in its id, lower case, then `:`; nothing
 *          for the project's own.
 */
const referencedPart = (node: IMsmProjectPlace): string => {
    return node.reference === undefined
        ? "" : `${node.reference.toLowerCase()}:`;
};

/**
 * @param id A row's id, as `rowIdOf` makes it.
 * @param projectPath A project folder.
 *
 * @returns Whether the row is the project's or one of its rows: the path
 *          ends there or goes on into it, so `/a/p` is not taken for
 *          `/a/p2`.
 */
const isRowOf = (id: string, projectPath: string): boolean => {
    const at = id.indexOf(":") + 1;

    return id.startsWith(projectPath, at)
        && ["", ":", "/", "\\"].includes(
            id.charAt(at + projectPath.length));
};

/**
 * @param node A project.
 * @param resolveIcon The icons' lookup.
 *
 * @returns Its row: expandable to its files, colored as the user chose,
 *          with its menu by whether it is still there; MSM's project
 *          image, or a warning where its folder is gone.
 */
const projectItem = (
    node: IMsmProjectNode,
    resolveIcon: IconResolver,
): vscode.TreeItem => {
    const { project } = node;
    const item = new vscode.TreeItem(projectLabel(project), project.exists
        ? vscode.TreeItemCollapsibleState.Collapsed
        : vscode.TreeItemCollapsibleState.None);
    item.id = rowIdOf(node);
    item.description = projectDescription(node);
    item.contextValue = project.exists
        ? MSM_PROJECT_CONTEXT : `${MSM_PROJECT_CONTEXT}.missing`;
    item.iconPath = project.exists
        ? resolveIcon("msmProject.svg") : new vscode.ThemeIcon("warning");
    item.tooltip = [
        project.projectPath,
        project.schemaName === undefined
            ? undefined : `Schema ${project.schemaName}`,
        project.developmentVersion === undefined
            ? undefined : `Development version ${project.developmentVersion}`,
        project.exists ? undefined : "The project folder is missing.",
        project.mcpAccess
            ? "LLMs may work on it through the MariaDB MCP server."
            : "Only this extension works on it: LLMs have no MCP access.",
    ].filter((line) => { return line !== undefined; }).join("\n");
    // Drawn by `ConnectionColorDecorations`, as a connection's color is.
    if (project.color !== undefined) {
        item.resourceUri = colorUriOf(project.color, "msmProject",
            project.projectPath);
    }

    return item;
};

/**
 * @param node A project's schema.
 * @param resolveIcon The icons' lookup.
 *
 * @returns Its row, first among the project's, with the Connections view's
 *          schema icon; it says where msm's snapshot is not the script's.
 */
const schemaItem = (
    node: IMsmSchemaNode,
    resolveIcon: IconResolver,
): vscode.TreeItem => {
    const item = new SchemaTreeItem(node, resolveIcon, "mariadbMsm");
    item.id = rowIdOf(node);
    if (!node.snapshot) {
        item.description = "no snapshot yet";
        item.tooltip = `The schema ${node.schema} has no snapshot yet: `
            + "Update Schema Snapshot makes it from the development script.";
    } else if (node.snapshotCurrent === false) {
        item.description = "snapshot older than the script";
        item.tooltip = `The objects of ${node.schema} as msm's snapshot `
            + "has them, which the development script changed since: Update "
            + "Schema Snapshot makes it again.";
    } else {
        item.tooltip = `The objects of ${node.schema}, as the development `
            + "script has them";
    }

    return item;
};

/**
 * @param node A schema the project references.
 * @param entry What msm's listing says of it.
 * @param resolveIcon The icons' lookup.
 *
 * @returns Its row, after the project's own schema: the referenced
 *          schema icon, where its objects are kept, and why msm could not
 *          read them where it could not.
 */
const referencedSchemaItem = (
    node: IMsmSchemaNode,
    entry: IMsmReferencedSummary,
    resolveIcon: IconResolver,
): vscode.TreeItem => {
    const item = new SchemaTreeItem(node, resolveIcon, "mariadbMsmRef");
    item.id = rowIdOf(node);
    const linked = entry.origin === "project";
    // Object Details' words, in a description's case.
    const said = referenceWhere(entry);
    const where = said.charAt(0).toLowerCase() + said.slice(1);
    item.contextValue = `mariadbMsmRefSchema.${linked ? "linked" : "stored"}`;
    const keptIn = linked ? `the ${where}` : "the project's stored reference";
    if (entry.error !== undefined) {
        item.iconPath = new vscode.ThemeIcon("warning");
        item.description = `${where}, could not be read`;
        item.tooltip = `${node.schema}, referenced by the project: msm could `
            + `not read its objects from ${keptIn}, so it shows those it had.\n`
            + entry.error;

        return item;
    }
    item.iconPath = resolveIcon("schemaReferenced.svg");
    item.description = entry.current ? where : `${where}, snapshot older`;
    item.tooltip = `${node.schema}, referenced by the project: its objects as `
        + `${keptIn} has them${entry.current ? "" : " (changed since the "
            + "snapshot: Update Schema Snapshot reads it again)"}. Something `
        + "else deploys them.";

    return item;
};

/**
 * @param node A project's Diagrams folder.
 * @param resolveIcon The icons' lookup.
 *
 * @returns Its row, first in the project's schema.
 */
const diagramsItem = (
    node: IMsmDiagramsNode,
    resolveIcon: IconResolver,
): vscode.TreeItem => {
    const item = new DiagramsTreeItem(node, resolveIcon, "mariadbMsm",
        "The schema diagrams of the project, kept in MSM Section 160 of its "
        + "development script");
    item.id = rowIdOf(node);

    return item;
};

/**
 * @param node A project's diagram.
 * @param resolveIcon The icons' lookup.
 *
 * @returns Its row: opened by its inline button, its menu, or a
 *          double-click.
 */
const diagramItem = (
    node: IMsmDiagramNode,
    resolveIcon: IconResolver,
): vscode.TreeItem => {
    const item = new DiagramTreeItem(node, resolveIcon, "mariadbMsm",
        MSM_ROW_CLICK_COMMAND);
    item.id = rowIdOf(node);
    // Its layers and figures below it: a click expands it.
    if (node.figures !== 0) {
        item.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
        item.command = undefined;
    }

    return item;
};

/** The icons of the figures below a diagram, by what they show. */
const FIGURE_ICONS: Record<IDiagramFigureNode["figureKind"],
    string | vscode.ThemeIcon> = {
    table: OBJECT_ICONS.table,
    view: OBJECT_ICONS.view,
    sequence: OBJECT_ICONS.sequence,
    routineGroup: GROUP_ICONS.procedure,
    eventGroup: GROUP_ICONS.event,
    rest: "mrsDbObject.svg",
};

/**
 * @param node A layer of a project's diagram, a figure, or what a group
 *             figure lists.
 * @param resolveIcon The icons' lookup.
 *
 * @returns Its row: a layer with the figures lying on it, a group with
 *          its routines or events.
 */
const diagramRowTreeItem = (
    node: IDiagramLayerNode | IDiagramFigureNode | IDiagramMemberNode,
    resolveIcon: IconResolver,
): vscode.TreeItem => {
    const collapsed = vscode.TreeItemCollapsibleState.Collapsed;
    const none = vscode.TreeItemCollapsibleState.None;
    const icon = (name: string | vscode.ThemeIcon) => {
        return typeof name === "string" ? resolveIcon(name) : name;
    };
    let item: vscode.TreeItem;
    if (node.kind === "diagramLayer") {
        item = new vscode.TreeItem(node.layer.name,
            node.figures.length === 0 ? none : collapsed);
        item.iconPath = new vscode.ThemeIcon("layers");
        item.description = counted(node.figures.length, "figure");
        item.contextValue = "mariadbMsmDiagramLayer";
    } else if (node.kind === "diagramFigure") {
        item = new vscode.TreeItem(node.label,
            node.members.length === 0 ? none : collapsed);
        item.iconPath = icon(FIGURE_ICONS[node.figureKind]);
        if (node.figureKind === "rest") {
            item.description = node.figure.restService;
        } else if (node.members.length > 0) {
            item.description = counted(node.members.length,
                node.figureKind === "eventGroup" ? "event" : "routine");
        }
        item.contextValue = `mariadbMsmDiagramFigure.${node.figureKind}`;
    } else {
        item = new vscode.TreeItem(node.name, none);
        item.iconPath = icon(OBJECT_ICONS[node.objectType]);
        item.contextValue = `mariadbMsmDiagramMember.${node.objectType}`;
    }
    item.id = rowIdOf(node);
    // A double-click shows it in its diagram, as the button does.
    item.command = rowClick(item, node);

    return item;
};

/**
 * @param item A row's item, its collapsible state set.
 * @param node The row: a double-click opens its definition, or its
 *             diagram.
 *
 * @returns The command every click on it runs, which tells a double-click;
 *          none where it can be expanded, which a click then does
 *          (see {@link MSM_ROW_CLICK_COMMAND}).
 */
const rowClick = (item: vscode.TreeItem,
    node: MsmProjectsNode): vscode.Command | undefined => {
    const collapsible = item.collapsibleState !== undefined
        && item.collapsibleState !== vscode.TreeItemCollapsibleState.None;

    return collapsible ? undefined
        : { command: MSM_ROW_CLICK_COMMAND, title: "Open",
            arguments: [node] };
};

/**
 * @param projectPath A project folder.
 * @param name One of its diagrams, or "" for the start of the project's
 *             keys.
 *
 * @returns The key of the diagram's document.
 */
const diagramKey = (projectPath: string, name: string): string => {
    return `${projectPath}\0${name}`;
};

/** The context values of a project's REST rows, which their menus go by. */
const MSM_REST_CONTEXT = {
    restRoot: "mariadbMsmRestRoot",
    restService: "mariadbMsmRestService",
    restSchema: "mariadbMsmRestSchema",
    restObject: "mariadbMsmRestObject",
} as const;

/**
 * @param node A project's MariaDB REST Service row, or a row under it.
 * @param resolveIcon The icons' lookup.
 *
 * @returns Its row, looking as the Connections view's of a server - the
 *          same icons, labels and descriptions - with a context value of
 *          its own, so a server's menus stay off it; a click opens the
 *          development script on its statement.
 */
const restItem = (
    node: MsmRestNode,
    resolveIcon: IconResolver,
): vscode.TreeItem => {
    if (node.kind === "restRoot") {
        const item = new vscode.TreeItem(MRS_ROOT_LABEL,
            vscode.TreeItemCollapsibleState.Collapsed);
        item.id = rowIdOf(node);
        item.iconPath = resolveIcon("mrs.svg");
        item.contextValue = MSM_REST_CONTEXT.restRoot;
        item.tooltip = "The REST services of the project, kept in MSM "
            + "Section 180 of its development script";

        return item;
    }

    const look = node.kind === "restService" ? serviceLook(node.service)
        : node.kind === "restSchema" ? schemaLook(node.schema)
            : objectLook(node.object);
    const item = new vscode.TreeItem(look.label, node.kind === "restObject"
        ? vscode.TreeItemCollapsibleState.None
        : vscode.TreeItemCollapsibleState.Collapsed);
    item.description = look.description;
    item.tooltip = look.tooltip;
    item.iconPath = resolveIcon(look.icon);
    item.id = rowIdOf(node);
    item.contextValue = MSM_REST_CONTEXT[node.kind];
    // A double-click opens its statement, as the button does.
    item.command = rowClick(item, node);

    return item;
};

/** What a file row's `resourceUri` carries: see fileItem. */
export const FILE_ROW_QUERY = "mariadb-msm-file";

/** A project's REST SQL, and what it creates. */
interface IRestRead {
    definition: IMsmRestDefinition;
    entries: IRestScriptEntry[];
}

/**
 * @param node A file or folder in a project.
 * @param gitMarks Whether the row carries git's marks.
 *
 * @returns Its row, as the Explorer draws it: the theme's file icon, and
 *          a file opening on a click.
 */
const fileItem = (node: IMsmFileNode, gitMarks: boolean): vscode.TreeItem => {
    const uri = vscode.Uri.file(node.path);
    const item = new vscode.TreeItem(basename(node.path), node.directory
        ? vscode.TreeItemCollapsibleState.Collapsed
        : vscode.TreeItemCollapsibleState.None);
    item.id = rowIdOf(node);
    // The theme's file icon goes by the name. Git's marks (and the
    // problems') go by the file's own URI: where they are not wanted, or
    // the file is in no git repository, the query keeps them off.
    item.resourceUri = gitMarks ? uri : vscode.Uri.from({
        scheme: uri.scheme, path: uri.path, query: FILE_ROW_QUERY });
    item.iconPath = node.directory ? vscode.ThemeIcon.Folder
        : vscode.ThemeIcon.File;
    item.tooltip = node.path;
    if (!node.directory) {
        item.command = {
            command: "vscode.open",
            title: "Open",
            arguments: [uri],
        };
    }

    return item;
};

/**
 * @param node The row whose children could not be listed; undefined for
 *             the top level.
 *
 * @returns What failed, for the error message: the listing, or reading a
 *          folder on disk, named - not the listing, which went fine.
 */
const whatFailed = (node: MsmProjectsNode | undefined): string => {
    if (node?.kind === "project") {
        return `read ${node.project.projectPath}`;
    }
    if (node?.kind === "file") {
        return `read ${node.path}`;
    }
    if (node?.kind === "diagrams") {
        return `list the diagrams of ${node.projectPath}`;
    }
    if (node?.kind === "diagram") {
        return `read the diagram ${node.name} of ${node.projectPath}`;
    }

    return "list the MSM projects";
};

/**
 * @param folder A folder on disk.
 *
 * @returns What is in it, folders first, each sorted by name as the
 *          Explorer sorts.
 */
const filesIn = async (folder: string): Promise<IMsmFileNode[]> => {
    const entries = await readdir(folder, { withFileTypes: true });

    return entries
        .map((entry) => {
            return {
                kind: "file" as const,
                path: join(folder, entry.name),
                directory: entry.isDirectory(),
            };
        })
        .sort((left, right) => {
            if (left.directory !== right.directory) {
                return left.directory ? -1 : 1;
            }

            return basename(left.path).localeCompare(basename(right.path));
        });
};
