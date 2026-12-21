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

import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import * as vscode from "vscode";

import {
    callArguments,
    GENERAL_ACTIONS,
} from "../connections/connectionActivity.js";
import {
    connectionChoices,
    type IListedConnection,
} from "../connections/connectionChoices.js";
import { normalizeCaption } from "../connections/connectionDetails.js";
import { connectionLabel } from "../connections/connectionUri.js";
import {
    normalizeFolder,
    ROOT_FOLDER,
} from "../connections/connectionFolders.js";
import { reportError } from "../errorMessages.js";
import { pathExists } from "../shell/nodeRuntime.js";
import {
    MSM_LICENSES,
    changedOnlineAlter,
    msmToolArgs,
    type IMsmApi,
    type IMsmCreateOptions,
    type IMsmDeployOptions,
    type IMsmDeployVerification,
    type IMsmDeploymentScriptOptions,
    type IMsmImportOptions,
    type IMsmImportResult,
    type IMsmListedProject,
    type IMsmLiveSchema,
    type IMsmProjectDetails,
    type IMsmProjectInfo,
    type IMsmProjectSettings,
    type IMsmReleaseOptions,
    type MsmSchemaDependency,
} from "../mcp/msmApi.js";
import { ActionGroup, type ActionPutter } from "../restd/actionGroup.js";
import { counted, errorText } from "../text.js";
import {
    createDefaults,
    currentYear,
    CUSTOM_LICENSE,
    dependenciesOf,
    dependenciesProblem,
    deployDefaults,
    deploymentScriptDefaults,
    editDefaults,
    importDefaults,
    importedObjects,
    isProjectFolder,
    MSM_TITLES,
    projectFolderName,
    releaseDefaults,
    schemaNameOfFolder,
    storedCopyrights,
    type IMsmCreateValues,
    type IMsmDependencyValues,
    type IMsmEditValues,
    type IMsmImportValues,
    type IMsmListValues,
    type IMsmDeploymentScriptValues,
    type IMsmDeployValues,
    type IMsmOnlineAlterContext,
    type IMsmProblem,
    type IMsmProjectContext,
    type IMsmReleaseValues,
} from "./msmFields.js";
import {
    entryKey,
    generalOf,
    type IOnlineAlterEntry,
    readTexts,
    withGeneral,
} from "../tableEditor/onlineAlter.js";
import type { ITaskStarted, ITaskState } from "../mcp/taskApi.js";
import type { IFollowOptions } from "../util/taskMonitor.js";
import { expandHome, pickFolder } from "../webview/dialogPanel.js";
import type { IMsmOpenMessage, IMsmResult } from "./msmProtocol.js";
import { pendingUpdateScript } from "./developmentScript.js";
import {
    projectRelative,
    referencesQuestion,
    REMOVE_REFERENCE,
    removalQuestion,
    SAVE_REFERENCES,
} from "./referenceRemoval.js";
import { DIFF_KIND_SINGULAR } from "../modeler/modelFormat.js";
import { sameName } from "../modeler/objectDiffMarks.js";
import {
    msmFolderOf,
    type MsmProjectsNode,
} from "../tree/msmProjectsTreeProvider.js";
import {
    MsmDialogPanel,
    type IMsmDialogHost,
    type IMsmDialogSpec,
} from "./msmDialogPanel.js";

/** What the MariaDB Schema Management commands need from the extension. */
export interface IMsmCommandsHost {
    extensionUri: vscode.Uri;
    msmApi(): Promise<IMsmApi>;
    /**
     * Opens a session of the extension's on a URI, by its name; its
     * connection id.
     */
    connect(uri: string, session: string): Promise<string>;
    /** Closes a session `connect` opened. */
    disconnect(uri: string, session: string): Promise<void>;
    /** The configured connections, which a schema can be deployed onto. */
    storedConnections(): Promise<readonly IListedConnection[]>;
    /** The default connection, which Deploy Schema starts on. */
    defaultConnection(): string | undefined;
    /** Where a folder is created from the palette: the workspace's. */
    defaultFolder(): string;
    put: ActionPutter;
    /** Brings up the panel on a connection's actions. */
    showActions(connection: string): void;
    /** A deploy changed a server: the tree and completion read it again. */
    refresh(uri: string): void;
    /**
     * Opens a schema's diagram on a server with the diff of its deployment
     * against the server's objects now.
     */
    openDrift(connection: string, schema: string): Promise<void>;
    /** Whether a path exists; the disk's, unless a test says otherwise. */
    exists?(path: string): Promise<boolean>;
    /** The MSM Projects list changed: the view reads it again. */
    projectsChanged?(): void;
    /** A project was taken off the MSM Projects list. */
    projectRemoved?(projectPath: string): void;
    /** The folders of the MSM Projects view, which the dialogs offer. */
    projectFolders?(): Promise<string[]>;
    /** A project as the MSM Projects view last listed it, if it does. */
    listedProject?(projectPath: string): Promise<IMsmListedProject | undefined>;
    /** Shows a project in the MSM Projects view. */
    revealProject?(projectPath: string): Promise<void>;
    /**
     * Follows a task until it ends: the Tasks view, its notification and
     * its row of the connection's Actions.
     */
    followTask(started: ITaskStarted,
        options: IFollowOptions): Promise<ITaskState>;
    /** Puts up a task that did not start, as a row of its connection's. */
    startFailed(connection: string, title: string, call: string,
        error: string): void;
    log(message: string): void;
}

/**
 * What a deploy's own session is called, numbered per deploy. Not the
 * tree's: a deployment script can run for half an hour, a backup dump
 * first, and changes the session's schema, which the Connections view and
 * completion would otherwise wait behind and see.
 */
export const MSM_DEPLOY_SESSION = "MSM Deploy";

/**
 * What an import's own session is called, numbered per import: the
 * listing's and the task's, never the tree's, which the import would
 * otherwise hold for as long as it reads the schema.
 */
export const MSM_IMPORT_SESSION = "MSM Import";

/**
 * Makes the sessions of deploys and imports unique, as they may overlap:
 * one count for both.
 */
let ownSessions = 0;

/**
 * @param prefix What the session is for: {@link MSM_DEPLOY_SESSION} or
 *               {@link MSM_IMPORT_SESSION}.
 *
 * @returns A name for a session of its own, not used yet.
 */
const ownSession = (prefix: string): string => {
    ownSessions += 1;

    return `${prefix} ${String(ownSessions)}`;
};

/**
 * @param values What New MSM Project, or from Schema, says.
 *
 * @returns What msm.create_project and msm.import_live_schema are both
 *          told of the new project. Filed and shown in the MSM Projects
 *          list as it is made; only what differs from a new project's
 *          place there - the top level, no caption or color - is sent. msm
 *          makes no project with a license text: it is made with none,
 *          then given the text.
 */
const newProjectOptions = (
    values: IMsmCreateValues,
): Omit<IMsmCreateOptions, "schemaName" | "allowSpecialChars"> => {
    const folder = normalizeFolder(values.folder);
    const caption = values.caption.trim();

    return {
        targetPath: values.targetPath.trim(),
        copyrightHolder: values.copyrightHolder.trim(),
        license: values.license === CUSTOM_LICENSE ? "None" : values.license,
        overwriteExisting: values.overwriteExisting,
        enforceTargetPath: values.createTargetPath,
        yearOfCreation: values.yearOfCreation.trim(),
        mcpAccess: values.mcpAccess,
        ...(folder === ROOT_FOLDER ? {} : { folder }),
        ...(caption === "" ? {} : { caption }),
        ...(values.color === "" ? {} : { color: values.color }),
    };
};

/** What the shell's msm.deploy_schema can do, as Deploy Schema offers it. */
interface IDeployAbilities {
    /** It takes `verify`. */
    verifies: boolean;
    /** It takes `check_drift`. */
    checksDrift: boolean;
}

/** The dialogs on a project read first, each a command of the Explorer's. */
const PROJECT_DIALOGS = ["info", "release", "deploymentScript",
    "deploy"] as const;

type ProjectDialogKind = typeof PROJECT_DIALOGS[number];

/** The dialogs the Explorer's MariaDB Schema Management commands open. */
type ExplorerDialogKind = "create" | "edit" | ProjectDialogKind;

/** The MSM Projects list's commands, beside the dialogs'. */
export const MSM_LIST_COMMANDS = {
    newProject: "mariadb.msm.newProjectInView",
    openProject: "mariadb.msm.openProjectInView",
    addToProjects: "mariadb.msm.addToProjects",
    removeFromProjects: "mariadb.msm.removeFromProjects",
} as const;

/**
 * @param listed A project as the list has it.
 *
 * @returns How the dialogs show its filing.
 */
const listValuesOf = (listed: IMsmListedProject): IMsmListValues => {
    return {
        folder: listed.folder,
        caption: listed.caption,
        color: listed.color ?? "",
        mcpAccess: listed.mcpAccess,
    };
};

/**
 * @param values How a project is to be filed and shown.
 * @param before How it is, where it is listed.
 *
 * @returns What has to be sent: what differs, all of it for a new one.
 */
export const changedDetails = (
    values: IMsmListValues,
    before?: IMsmListValues,
): IMsmProjectDetails => {
    // Each in its one spelling, so `Shop/` against `/Shop` is no change.
    const normalized = (list: IMsmListValues): IMsmListValues => {
        return {
            folder: normalizeFolder(list.folder),
            caption: normalizeCaption(list.caption),
            color: list.color,
            mcpAccess: list.mcpAccess,
        };
    };
    const now = normalized(values);
    const was = before === undefined ? undefined : normalized(before);

    return Object.fromEntries(Object.entries(now).filter(([key, value]) => {
        return was?.[key as keyof IMsmListValues] !== value;
    })) as IMsmProjectDetails;
};

/**
 * @param arg What a command was handed: the Explorer's folder, a row of
 *            the MSM Projects view, or nothing from the palette.
 *
 * @returns The project folder it names, if it names one.
 */
export const projectPathOf = (arg: unknown): string | undefined => {
    if (arg instanceof vscode.Uri) {
        return arg.fsPath;
    }
    const row = arg as MsmProjectsNode | undefined;

    if (row?.kind === "project") {
        return row.project.projectPath;
    }

    // The rows of a project's schema carry their project.
    return row !== undefined && row.kind !== "folder" && row.kind !== "file"
        ? row.projectPath : undefined;
};

/**
 * New MSM Project from Schema, on a Connections view schema row: not one
 * of the Explorer's, which are {@link MSM_COMMANDS}.
 */
export const MSM_IMPORT_COMMAND = "mariadb.msm.importLiveSchema";

/** What New MSM Project from Schema's command is used on: a schema row. */
interface ILiveSchemaRow {
    kind: string;
    uri: string;
    schema: string;
}

/**
 * @param counts How many of each thing, by what it is called, singular.
 * @param none What it says where there are none at all.
 *
 * @returns "3 tables, 1 view", those with none left out.
 */
const countsDetail = (
    counts: ReadonlyArray<readonly [number, string]>,
    none: string,
): string => {
    const parts = counts.filter(([count]) => {
        return count > 0;
    }).map(([count, what]) => { return counted(count, what); });

    return parts.length === 0 ? none : parts.join(", ");
};

/**
 * @param live A schema, as msm lists it.
 *
 * @returns What an import can take of it: "3 tables, 1 view", or
 *          "Nothing to import".
 */
export const liveSchemaDetail = (live: IMsmLiveSchema): string => {
    return countsDetail([
        [live.tables.length, "table"], [live.sequences.length, "sequence"],
        [live.views.length, "view"], [live.procedures.length, "procedure"],
        [live.functions.length, "function"], [live.triggers.length, "trigger"],
        [live.events.length, "event"],
    ], "Nothing to import");
};

/**
 * @param result What an import ended with.
 *
 * @returns What it took: "3 tables, 2 routines", or "No objects".
 */
export const importDetail = (result: IMsmImportResult): string => {
    return countsDetail([
        [result.tables, "table"], [result.sequences, "sequence"],
        [result.views, "view"], [result.routines, "routine"],
        [result.triggers, "trigger"], [result.events, "event"],
    ], "No objects");
};

/** The commands, by the dialog each opens. */
export const MSM_COMMANDS: Record<ExplorerDialogKind, string> = {
    create: "mariadb.msm.createProject",
    edit: "mariadb.msm.editProject",
    info: "mariadb.msm.showProjectInformation",
    release: "mariadb.msm.prepareRelease",
    deploymentScript: "mariadb.msm.generateDeploymentScript",
    deploy: "mariadb.msm.deploySchema",
};

/**
 * @param name The tool.
 * @param args Its arguments, as `msmToolArgs` builds them.
 *
 * @returns The call as its row shows it, as every other call's is:
 *          `msm.prepare_release(version=1.0.0, next_version=1.0.1)`. The
 *          connection's id is left out: a UUID says nothing to a reader,
 *          and the action names the connection.
 */
export const msmCall = (
    name: string,
    args: Record<string, unknown>,
): string => {
    return `${name}(${callArguments({ ...args, connection_id: undefined })})`;
};

/**
 * Runs one msm call as an action of its own, of the General Actions, with
 * that call as its one step; a failure brings the Actions tab up on it.
 *
 * @param host Where the rows go up, and what brings the tab up.
 * @param host.put Puts a row up.
 * @param host.showActions Brings the Actions tab up on a connection's.
 * @param words What the action and its step say.
 * @param call The call, as its row shows it.
 * @param work Makes it.
 * @param detail What its result came to, for the Information column.
 *
 * @returns What the call answered.
 */
export const msmAction = async <T>(
    host: { put: ActionPutter; showActions(connection: string): void },
    words: { doing: string; done: string },
    call: string,
    work: () => Promise<T>,
    detail: (value: T) => string,
): Promise<T> => {
    const group = new ActionGroup(host.put, GENERAL_ACTIONS, words);
    try {
        return await group.run(() => {
            return group.step(words, call, work, { detail });
        }, detail);
    } catch (error) {
        host.showActions(GENERAL_ACTIONS);
        throw error;
    }
};

/**
 * @param info What the server read of the project.
 * @param projectPath Its folder.
 *
 * @returns What the dialogs show of it.
 */
export const projectContext = (
    info: IMsmProjectInfo,
    projectPath: string,
): IMsmProjectContext => {
    const year = info.yearOfCreation ?? currentYear();
    const listed = (info.copyrights ?? []).filter((copyright) => {
        return copyright.holder !== "";
    });
    // An older msm, or project, has the one holder alone.
    const stored = listed.length > 0 || info.copyrightHolder === undefined
        || info.copyrightHolder === "" ? listed
        : [{ holder: info.copyrightHolder, yearOfCreation: year }];
    const copyrights = stored.map((copyright) => {
        return {
            holder: copyright.holder,
            yearOfCreation: String(copyright.yearOfCreation ?? year),
            yearOfLastUpdate: copyright.yearOfLastUpdate === undefined
                ? "" : String(copyright.yearOfLastUpdate),
            tracksUpdates: copyright.tracksUpdates ?? false,
        };
    });

    return {
        projectPath,
        schemaName: info.schemaName,
        // msm reads the name in any case.
        license: info.license?.toUpperCase() === CUSTOM_LICENSE
            ? CUSTOM_LICENSE : info.license ?? "None",
        customLicense: info.customLicense ?? "",
        copyrights,
        currentDevelopmentVersion: info.currentDevelopmentVersion,
        ...(info.lastReleasedVersion === null
            ? {} : { lastReleasedVersion: info.lastReleasedVersion }),
        releasedVersions: info.releasedVersions,
        deploymentScriptVersions: info.deploymentScriptVersions,
        missingDeploymentScripts: info.missingDeploymentScripts,
        unreleasedDeploymentScripts: info.unreleasedDeploymentScripts,
        schemaDevelopmentFilePath: info.schemaDevelopmentFilePath,
        checkReferences: info.checkReferences ?? false,
        checkDrift: info.checkDrift ?? false,
        dependencies: dependenciesOf(info.schemaDependencies),
    };
};

/**
 * @param projectPath The project folder.
 * @param dependencies The schemas it references, as Edit MSM Project has
 *                     them.
 *
 * @returns msm.project.json's `schemaDependencies` for them: a stored
 *          reference's name; a linked project's `{schema, project}`, a
 *          folder picked made relative to the project, with `/`.
 */
const storedDependencies = (
    projectPath: string,
    dependencies: readonly IMsmDependencyValues[],
): MsmSchemaDependency[] => {
    return dependencies.map((dependency) => {
        const schema = dependency.schema.trim();
        if (dependency.origin === "file") {
            return schema;
        }
        const folder = dependency.project.trim();

        return { schema, project: projectRelative(projectPath, folder) };
    });
};

/**
 * @param project The project, as read.
 * @param dependencies The referenced schemas as a dialog has them.
 *
 * @returns Them as msm.project.json stores them; undefined where that is
 *          the list the project has.
 */
const changedDependencies = (
    project: IMsmProjectContext,
    dependencies: readonly IMsmDependencyValues[],
): MsmSchemaDependency[] | undefined => {
    const stored = storedDependencies(project.projectPath, dependencies);

    return JSON.stringify(stored) === JSON.stringify(storedDependencies(
        project.projectPath, project.dependencies)) ? undefined : stored;
};

/**
 * @param project The project.
 * @param schema One of its referenced schemas.
 *
 * @returns Its referenced schemas without that one; throws where it
 *          references no such schema.
 */
const withoutReference = (
    project: IMsmProjectContext,
    schema: string,
): IMsmDependencyValues[] => {
    const kept = project.dependencies.filter((dependency) => {
        return !sameName(dependency.schema, schema);
    });
    if (kept.length === project.dependencies.length) {
        throw new Error(`The MSM project ${project.schemaName} references `
            + `no schema ${schema}.`);
    }

    return kept;
};

/**
 * The Explorer's MariaDB Schema Management submenu: creating a schema
 * project in a folder, and on a `*.msm.project` folder its information,
 * preparing a release, generating a deployment script and deploying the
 * schema. Each opens a dialog, and each thing done - the project read
 * included - is one action of the Actions tab, with a row per `msm.*`
 * call under it.
 */
export class MsmCommands {
    public constructor(private readonly host: IMsmCommandsHost) { }

    /**
     * @returns The registrations, for the extension to dispose.
     */
    public register(): vscode.Disposable[] {
        const command = (
            id: string,
            handler: (folder: string, arg: unknown) => Promise<void>,
            pick?: () => Promise<string | undefined>,
        ): vscode.Disposable => {
            return vscode.commands.registerCommand(id,
                async (folder?: unknown) => {
                    try {
                        const path = projectPathOf(folder) ?? await pick?.();
                        if (path !== undefined) {
                            await handler(path, folder);
                        }
                    } catch (error) {
                        reportError(this.host.log, error);
                    }
                });
        };
        return [
            command(MSM_COMMANDS.create, (folder) => {
                return this.createProject(folder);
            }, () => { return Promise.resolve(this.host.defaultFolder()); }),
            ...PROJECT_DIALOGS.map((kind) => {
                return command(MSM_COMMANDS[kind], (folder) => {
                    return this.open(kind, folder);
                }, () => {
                    return pickFolder("Choose a Schema Project Folder");
                });
            }),
            command(MSM_COMMANDS.edit, (folder, arg) => {
                const row = arg as MsmProjectsNode | undefined;

                return this.edit(folder,
                    row?.kind === "project" ? row.project : undefined);
            }, () => {
                return pickFolder("Choose a Schema Project Folder");
            }),
            command(MSM_LIST_COMMANDS.addToProjects, (folder) => {
                return this.addToProjects(folder);
            }, () => {
                return pickFolder("Choose a Schema Project Folder");
            }),
            // Only on a listed project's row: nothing to pick it from.
            command(MSM_LIST_COMMANDS.removeFromProjects, (folder) => {
                return this.removeFromProjects(folder);
            }),
            vscode.commands.registerCommand(MSM_IMPORT_COMMAND,
                async (row?: ILiveSchemaRow) => {
                    try {
                        // Only on a schema row: nothing to pick it from.
                        if (row?.kind === "schema") {
                            await this.importLiveSchema(row.uri, row.schema);
                        }
                    } catch (error) {
                        reportError(this.host.log, error);
                    }
                }),
            this.#viewCommand(MSM_LIST_COMMANDS.newProject, (folder) => {
                return this.newProjectInView(folder);
            }),
            this.#viewCommand(MSM_LIST_COMMANDS.openProject, (folder) => {
                return this.openProjectInView(folder);
            }),
        ];
    }

    /**
     * @param id A command of the MSM Projects view's toolbar or folders.
     * @param handler What it does, in the folder of the list it was used on.
     *
     * @returns Its registration.
     */
    #viewCommand(
        id: string,
        handler: (folder: string) => Promise<void>,
    ): vscode.Disposable {
        return vscode.commands.registerCommand(id, async (row?: unknown) => {
            try {
                await handler(msmFolderOf(row as MsmProjectsNode | undefined)
                    ?? ROOT_FOLDER);
            } catch (error) {
                reportError(this.host.log, error);
            }
        });
    }

    /**
     * New MSM Project from the MSM Projects view: a file dialog names the
     * project folder - where it goes and the schema it is for - and New
     * MSM Project opens on that, for the rest.
     *
     * @param listFolder The folder of the view it is filed in.
     */
    public async newProjectInView(listFolder: string): Promise<void> {
        const chosen = await vscode.window.showSaveDialog({
            title: "New MSM Project: Name the Project Folder",
            saveLabel: "Continue",
            defaultUri: vscode.Uri.file(join(this.host.defaultFolder(),
                "schema.msm.project")),
        });
        if (chosen === undefined) {
            return;
        }

        await this.createProject(dirname(chosen.fsPath),
            schemaNameOfFolder(basename(chosen.fsPath)), { folder: listFolder },
            "view");
    }

    /**
     * Open MSM Project from the MSM Projects view: a file dialog picks a
     * project folder, and it is added. On macOS it may pick the folder's
     * `msm.project.json` too; Windows and Linux have no dialog that picks
     * both, so there it picks the folder only.
     *
     * @param listFolder The folder of the view it is filed in.
     */
    public async openProjectInView(listFolder: string): Promise<void> {
        const chosen = await vscode.window.showOpenDialog({
            title: "Open MSM Project",
            openLabel: "Open MSM Project",
            canSelectFiles: process.platform === "darwin",
            canSelectFolders: true,
            canSelectMany: false,
            defaultUri: vscode.Uri.file(this.host.defaultFolder()),
        });
        const path = chosen?.[0]?.fsPath;
        if (path === undefined) {
            return;
        }

        await this.addToProjects(basename(path) === "msm.project.json"
            ? dirname(path) : path, listFolder);
    }

    /**
     * Adds a project to the MSM Projects list, as an action, and shows it
     * in the view.
     *
     * @param projectPath The project folder.
     * @param listFolder The folder of the view to file it in; left out, a
     *                   listed project stays where it is.
     */
    public async addToProjects(
        projectPath: string,
        listFolder?: string,
    ): Promise<void> {
        const name = basename(projectPath);
        const words = {
            doing: `Adding MSM project ${name} to the MSM Projects view`,
            done: `Added MSM project ${name} to the MSM Projects view`,
        };
        const details: IMsmProjectDetails = listFolder === undefined
            ? {} : { folder: listFolder };
        await this.#listAction(words, msmCall("msm.add_project",
            msmToolArgs.addProject(projectPath, details)), async (api) => {
            return (await api.addProject(projectPath, details)).projectPath;
        });
        this.host.projectsChanged?.();
        this.#afterwards(async () => {
            await this.host.revealProject?.(projectPath);
        });
    }

    /**
     * Takes a project off the MSM Projects list; its folder stays.
     *
     * @param projectPath The project folder, as listed.
     */
    public async removeFromProjects(projectPath: string): Promise<void> {
        const name = basename(projectPath);
        const words = {
            doing: `Removing MSM project ${name} from the MSM Projects view`,
            done: `Removed MSM project ${name} from the MSM Projects view`,
        };
        try {
            await this.#listAction(words, msmCall("msm.remove_project",
                msmToolArgs.removeProject(projectPath)), (api) => {
                return api.removeProject(projectPath);
            });
            this.host.projectRemoved?.(projectPath);
        } finally {
            this.host.projectsChanged?.();
        }
    }

    /**
     * Changes the MSM Projects list in one call, as an action of its own
     * with that call as its one step; a failure brings the Actions tab up
     * on it.
     *
     * @param words What the action and its step say.
     * @param call The call, as its row shows it.
     * @param run Makes it, answering with the project folder it was on.
     */
    async #listAction(
        words: { doing: string; done: string },
        call: string,
        run: (api: IMsmApi) => Promise<string>,
    ): Promise<void> {
        await msmAction(this.host, words, call, async () => {
            return run(await this.host.msmApi());
        }, (path) => { return path; });
    }

    /**
     * Opens Edit MSM Project: the project read, and how the list has it.
     *
     * @param projectPath The project folder.
     * @param row How the list has it, where the command came from its row;
     *            else as the MSM Projects view last listed it.
     */
    public async edit(
        projectPath: string,
        row?: IMsmListedProject,
    ): Promise<void> {
        const listed = row ?? await this.host.listedProject?.(projectPath);
        if (listed === undefined) {
            throw new Error(`${basename(projectPath)} is not in the MSM `
                + "Projects view. Add it there first.");
        }
        const [project, folders, online, { checksDrift }] = await Promise.all([
            this.#read(projectPath), this.#folders(),
            this.#onlineAlter(projectPath), this.#deployAbilities(),
        ]);
        const before = listValuesOf(listed);
        const title = `${MSM_TITLES.edit} - ${project.schemaName}`;
        const general = "context" in online ? online.context.setting
            : undefined;
        MsmDialogPanel.show(this.host.extensionUri, {
            kind: "edit",
            title,
            project,
            values: editDefaults(project, before, general),
            licenses: MSM_LICENSES,
            folders,
            checksDrift,
            ...("context" in online ? { onlineAlter: online.context }
                : { onlineAlterProblem: online.problem }),
        }, {
            check: (values) => {
                return this.#confirmReferences(project, values);
            },
            submit: (values) => {
                return this.#update(project, before, values, general,
                    checksDrift);
            },
            onFailed: () => { this.host.showActions(GENERAL_ACTIONS); },
            log: this.host.log,
        });
    }

    /**
     * @param projectPath The project folder.
     *
     * @returns Its online ALTER TABLE setting, for Edit MSM Project's
     *          Online Schema Change tab; or why msm gave none.
     */
    async #onlineAlter(projectPath: string): Promise<
        { context: IMsmOnlineAlterContext } | { problem: string }> {
        try {
            const read = await (await this.host.msmApi())
                .getOnlineAlterSettings(projectPath);

            return { context: {
                defaults: read.defaults,
                setting: generalOf(read.setting),
                tables: Object.keys(read.setting.tables ?? {}).sort(),
            } };
        } catch (error) {
            return { problem: "Online schema change settings need a "
                + `MariaDB Shell whose msm has them: ${errorText(error)}` };
        }
    }

    /**
     * @returns The folders the dialogs offer; none where they cannot be
     *          listed, which leaves the field to be typed into.
     */
    async #folders(): Promise<string[]> {
        try {
            return await this.host.projectFolders?.() ?? [];
        } catch {
            return [];
        }
    }

    /**
     * Links another MSM project to a project as a schema it references,
     * as Edit MSM Project's Link Project... does: msm.project.json's
     * `schemaDependencies` with the new entry, checked as the dialog
     * checks them, written in one action of the General Actions tab. msm
     * makes the snapshot's referenced schemas again; the caller shows the
     * project again.
     *
     * @param project The project, as just read.
     * @param schema The other project's schema.
     * @param folder The other project's folder.
     *
     * @returns Once written; throws where the list is refused, here or by
     *          msm.
     */
    public async linkProject(
        project: IMsmProjectContext,
        schema: string,
        folder: string,
    ): Promise<void> {
        const dependencies: IMsmDependencyValues[] = [...project.dependencies,
            { schema, origin: "project", project: folder }];
        const problem = dependenciesProblem(project, dependencies);
        if (problem !== undefined) {
            throw new Error(problem.message);
        }
        await this.#writeDependencies(project, dependencies, {
            doing: `Linking ${schema} to MSM project ${project.schemaName}`,
            done: `Linked ${schema} to MSM project ${project.schemaName}`,
        });
    }

    /**
     * Writes a project's referenced schemas (msm.set_project_settings), in
     * one action of the General Actions tab.
     *
     * @param project The project.
     * @param dependencies The whole new list.
     * @param words The action's texts.
     * @param words.doing While it runs.
     * @param words.done Once done.
     */
    async #writeDependencies(
        project: IMsmProjectContext,
        dependencies: readonly IMsmDependencyValues[],
        words: { doing: string; done: string },
    ): Promise<void> {
        const { projectPath } = project;
        const settings: IMsmProjectSettings = {
            schemaDependencies: storedDependencies(projectPath, dependencies),
        };
        await msmAction(this.host, words, msmCall("msm.set_project_settings",
            msmToolArgs.setProjectSettings(projectPath, settings)),
        async () => {
            return (await this.host.msmApi()).setProjectSettings(projectPath,
                settings);
        }, () => { return projectPath; });
    }

    /**
     * Remove Referenced Schema...: takes a schema out of the project's
     * `schemaDependencies` once the user agreed to what msm says goes with
     * it (msm.set_project_settings' preview, listed upfront in the
     * confirmation), written in one action of the General Actions tab. msm
     * drops the schema's figures from the diagrams and deletes a stored
     * reference's file in that write; the caller shows the project again.
     *
     * @param project The project, as just read.
     * @param schema The referenced schema.
     *
     * @returns Whether it was removed: not where the user declined.
     */
    public async removeReference(
        project: IMsmProjectContext,
        schema: string,
    ): Promise<boolean> {
        const { projectPath } = project;
        const settings: IMsmProjectSettings = {
            schemaDependencies: storedDependencies(projectPath,
                withoutReference(project, schema)),
        };
        const api = await this.host.msmApi();
        const preview = await api.previewProjectSettings(projectPath,
            settings);
        const { message, detail } = removalQuestion(schema,
            project.schemaName, projectPath,
            preview.removed_schemas.find((removed) => {
                return sameName(removed.schema, schema);
            }), preview.warnings);
        if (await vscode.window.showWarningMessage(message,
            { modal: true, detail }, REMOVE_REFERENCE) !== REMOVE_REFERENCE) {
            return false;
        }
        // Read again, as a drop does after its question: a change made
        // meanwhile (Edit MSM Project, a drop, outside VS Code) is kept,
        // only this schema taken out.
        const now = projectContext(await api.projectInformation(projectPath),
            projectPath);
        await this.#writeDependencies(now, withoutReference(now, schema), {
            doing: `Removing ${schema} from MSM project ${project.schemaName}`,
            done: `Removed ${schema} from MSM project ${project.schemaName}`,
        });

        return true;
    }

    /**
     * Applies Edit MSM Project: the development version, where it
     * changed, then how the list files and shows it.
     *
     * @param project The project, as read.
     * @param before How the list had it.
     * @param values What Edit MSM Project says.
     * @param onlineBefore The project's general online ALTER TABLE
     *                     values, as read; undefined where msm gave none,
     *                     which leaves them as they are.
     * @param checksDrift Whether it offered the `checkDrift` setting.
     */
    async #update(
        project: IMsmProjectContext,
        before: IMsmListValues,
        values: IMsmEditValues,
        onlineBefore?: IOnlineAlterEntry,
        checksDrift = false,
    ): Promise<void> {
        const version = values.developmentVersion.trim();
        const details = changedDetails(values, before);
        const online = readTexts(values.onlineAlter).entry;
        const onlineChanged = onlineBefore !== undefined
            && entryKey(online) !== entryKey(onlineBefore);
        const copyrights = storedCopyrights(values.copyrights);
        const copyrightsChanged = JSON.stringify(copyrights)
            !== JSON.stringify(storedCopyrights(project.copyrights));
        // A template drops the text; msm wants both in one call.
        const license = values.license === CUSTOM_LICENSE
            ? { license: CUSTOM_LICENSE, customLicense: values.customLicense }
            : { license: values.license, customLicense: null };
        const licenseChanged = license.license !== project.license
            || (license.customLicense ?? "") !== project.customLicense;
        const dependencies = changedDependencies(project,
            values.dependencies);
        const checkChanged = values.checkReferences
            !== project.checkReferences;
        // Only where the box was offered: a shell before the setting
        // refuses it.
        const driftChanged = checksDrift
            && values.checkDrift !== project.checkDrift;
        const words = {
            doing: `Updating MSM project ${project.schemaName}`,
            done: `Updated MSM project ${project.schemaName}`,
        };
        const group = new ActionGroup(this.host.put, GENERAL_ACTIONS, words);
        const { projectPath } = project;
        try {
            await group.run(async () => {
                if (version !== project.currentDevelopmentVersion) {
                    await group.step({
                        doing: `Setting the development version to ${version}`,
                        done: `Set the development version to ${version}`,
                    }, msmCall("msm.set_development_version",
                        msmToolArgs.setDevelopmentVersion(projectPath,
                            version)), async () => {
                        await (await this.host.msmApi())
                            .setDevelopmentVersion(projectPath, version);
                    });
                }
                if (Object.keys(details).length > 0) {
                    await group.step({
                        doing: "Updating the MSM Projects view's entry",
                        done: "Updated the MSM Projects view's entry",
                    }, msmCall("msm.update_project",
                        msmToolArgs.updateProject(projectPath, details)),
                    async () => {
                        return (await this.host.msmApi()).updateProject(
                            projectPath, details);
                    });
                }
                // One call for what msm.project.json holds, with what
                // changed; the online setting as a whole, read just now.
                if (onlineChanged || copyrightsChanged || licenseChanged
                    || dependencies !== undefined || checkChanged
                    || driftChanged) {
                    const api = await this.host.msmApi();
                    const onlineAlter = onlineChanged ? await group.step({
                        doing: "Reading the online ALTER TABLE setting",
                        done: "Read the online ALTER TABLE setting",
                    }, msmCall("msm.get_online_alter_settings",
                        msmToolArgs.getOnlineAlterSettings(projectPath)),
                    () => {
                        return changedOnlineAlter(api, projectPath,
                            (setting) => {
                                return withGeneral(setting, online);
                            });
                    }) : undefined;
                    const settings: IMsmProjectSettings = {
                        ...(licenseChanged ? license : {}),
                        ...(copyrightsChanged ? { copyrights } : {}),
                        ...(onlineAlter === undefined ? {} : { onlineAlter }),
                        ...(dependencies === undefined
                            ? {} : { schemaDependencies: dependencies }),
                        ...(checkChanged
                            ? { checkReferences: values.checkReferences }
                            : {}),
                        // Off removes it: msm's default.
                        ...(driftChanged
                            ? { checkDrift: values.checkDrift ? true : null }
                            : {}),
                    };
                    await group.step({
                        doing: "Writing the project settings",
                        done: "Wrote the project settings",
                    }, msmCall("msm.set_project_settings",
                        msmToolArgs.setProjectSettings(projectPath,
                            settings)), () => {
                        return api.setProjectSettings(projectPath, settings);
                    });
                }
            }, () => { return projectPath; });
        } finally {
            this.host.projectsChanged?.();
        }
    }

    /**
     * Edit MSM Project's check before anything is written: where the
     * References tab changed the list, msm's preview of it, and what it
     * names (the figures, files and links of a schema taken out, a
     * schema given another source) confirmed in a modal first. A shell
     * without the preview saves as it always did.
     *
     * @param project The project, as read.
     * @param values What Edit MSM Project says.
     *
     * @returns Why nothing was saved, where the user declined; the dialog
     *          stays open.
     */
    async #confirmReferences(
        project: IMsmProjectContext,
        values: IMsmEditValues,
    ): Promise<IMsmProblem | undefined> {
        const schemaDependencies = changedDependencies(project,
            values.dependencies);
        if (schemaDependencies === undefined) {
            return undefined;
        }
        const api = await this.host.msmApi();
        if (!await api.canPreviewProjectSettings()) {
            return undefined;
        }
        const question = referencesQuestion(project.schemaName,
            project.projectPath, schemaDependencies.map((dependency) => {
                return typeof dependency === "string" ? dependency
                    : dependency.schema;
            }), await api.previewProjectSettings(project.projectPath,
                { schemaDependencies }));
        if (question === undefined || await vscode.window.showWarningMessage(
            question.message, { modal: true, detail: question.detail },
            SAVE_REFERENCES) === SAVE_REFERENCES) {
            return undefined;
        }

        return { message: "Nothing was saved: the changes to the "
            + "referenced schemas were not confirmed." };
    }

    /**
     * Opens New MSM Project on a folder.
     *
     * @param folder The folder the project is to be made in.
     * @param schemaName The schema, where it was named already.
     * @param list How it is to be filed in the MSM Projects view.
     * @param from Where it was asked for: the new project is shown there,
     *             so the side bar stays as it is.
     */
    public async createProject(
        folder: string,
        schemaName = "",
        list: Partial<IMsmListValues> = {},
        from: "explorer" | "view" = "explorer",
    ): Promise<void> {
        MsmDialogPanel.show(this.host.extensionUri, {
            kind: "create",
            title: MSM_TITLES.create,
            values: createDefaults(folder, schemaName, list),
            licenses: MSM_LICENSES,
            folders: await this.#folders(),
        }, {
            check: (values) => { return this.#checkCreate(values); },
            submit: (values) => { return this.#create(values, from); },
            onFailed: () => { this.host.showActions(GENERAL_ACTIONS); },
            log: this.host.log,
        });
    }

    /**
     * Opens New MSM Project from Schema on a schema of a server: lists
     * what msm can take of it, as an action of the connection's, then the
     * wizard, the objects first.
     *
     * @param uri The connection.
     * @param schema The schema.
     * @param folder The folder the project is to be made in.
     */
    public async importLiveSchema(
        uri: string,
        schema: string,
        folder = this.host.defaultFolder(),
    ): Promise<void> {
        const group = new ActionGroup(this.host.put, uri, {
            doing: `Reading schema ${schema} for an MSM project`,
            done: `Read schema ${schema} for an MSM project`,
        });
        // Read meanwhile: the wizard offers them.
        const folders = this.#folders();
        let live: IMsmLiveSchema;
        try {
            live = await group.run(() => {
                return this.#inSession(group, uri, MSM_IMPORT_SESSION,
                    (connectionId) => {
                        return group.step({
                            doing: "Listing the schema's objects",
                            done: "Listed the schema's objects",
                        }, msmCall("msm.list_live_schema_objects",
                            msmToolArgs.listLiveSchemaObjects(connectionId,
                                schema)),
                        async () => {
                            return (await this.host.msmApi())
                                .listLiveSchemaObjects(connectionId, schema);
                        }, { detail: liveSchemaDetail });
                    });
            }, liveSchemaDetail);
        } catch (error) {
            this.host.showActions(uri);
            throw error;
        }

        MsmDialogPanel.show(this.host.extensionUri, {
            kind: "import",
            title: `${MSM_TITLES.import} - ${schema}`,
            values: importDefaults(uri, live, folder),
            liveSchema: live,
            source: connectionLabel(uri),
            licenses: MSM_LICENSES,
            folders: await folders,
        }, {
            check: (values) => { return this.#checkCreate(values); },
            submit: (values) => { return this.#import(uri, live, values); },
            onFailed: () => { this.host.showActions(uri); },
            log: this.host.log,
        });
    }

    /**
     * Starts the import, which closes the dialog once msm took it on - what
     * would refuse it refuses the call, and stays in the dialog - then
     * follows it as a task and, once done, opens the project as New MSM
     * Project does.
     *
     * @param uri The connection the dialog was opened on.
     * @param live The schema, as listed for the dialog.
     * @param values What New MSM Project from Schema says.
     */
    async #import(
        uri: string,
        live: IMsmLiveSchema,
        values: IMsmImportValues,
    ): Promise<void> {
        const objects = importedObjects(live, values.objects);
        const title = `Import schema ${live.schema} into an MSM project`;
        // The task's session, open until it ended: the task opens one of
        // its own from it as it starts.
        const session = ownSession(MSM_IMPORT_SESSION);
        let call = msmCall("db.connect", { uri });
        let started: ITaskStarted;
        try {
            const connectionId = await this.host.connect(uri, session);
            const options: IMsmImportOptions = {
                connectionId,
                schema: live.schema,
                ...newProjectOptions(values),
                ...(objects === undefined ? {} : { objects }),
            };
            call = msmCall("msm.import_live_schema",
                msmToolArgs.importLiveSchema(options));
            started = await (await this.host.msmApi()).importLiveSchema(options);
        } catch (error) {
            await this.#closeSession(uri, session);
            // No task to follow, so its row says so itself.
            this.host.startFailed(uri, title, call, errorText(error));
            throw error;
        }
        this.host.log(`Started ${title}.`);

        // Followed from here on, not awaited: the dialog closes as soon as
        // the work runs.
        this.#afterwards(async () => {
            let state: ITaskState;
            try {
                state = await this.host.followTask(started, {
                    title, connection: uri, call,
                });
            } finally {
                await this.#closeSession(uri, session);
            }
            if (state.status !== "completed") {
                // The monitor told how it ended.
                return;
            }
            const result = state.result as unknown as IMsmImportResult | null;
            this.host.projectsChanged?.();
            if (result === null || typeof result.project_path !== "string") {
                throw new Error(`${title}: msm told no project folder.`);
            }
            const warnings = result.warnings ?? [];
            this.host.log(`${title}: ${importDetail(result)}.`);
            if (warnings.length > 0) {
                const [first] = warnings;
                const more = warnings.length - 1;
                void vscode.window.showWarningMessage(`${title}: ${first}`
                    + (more > 0 ? ` (and ${counted(more, "more warning")}, `
                        + "in the task's log)" : ""));
            }
            await this.#openNewProject(result.project_path, values, "view");
        });
    }

    /**
     * Shows a project just made, once its dialog closed: gives it its
     * custom license, as msm makes none with one, reads it back, opens its
     * development script and shows it where it was asked for - the folder
     * in the Explorer, or its row in the MSM Projects view. Not both, as
     * showing the row switches the side bar to the view.
     *
     * @param projectPath The project folder.
     * @param values What New MSM Project, or from Schema, said.
     * @param from Where to show it.
     */
    async #openNewProject(
        projectPath: string,
        values: IMsmCreateValues,
        from: "explorer" | "view",
    ): Promise<void> {
        if (values.license === CUSTOM_LICENSE) {
            await this.#setCustomLicense(projectPath, values.customLicense);
        }
        const info = await this.#readBack(projectPath);
        await this.#showFile(info.schemaDevelopmentFilePath);
        if (from === "view") {
            await this.host.revealProject?.(projectPath);
        } else {
            await this.#reveal(projectPath);
        }
    }

    /**
     * Runs work on a session of its own, numbered, as steps of an action:
     * connecting first, the session closed after however the work went.
     *
     * @param group The action.
     * @param uri The connection.
     * @param prefix What the session is called, before its number.
     * @param work The work, given the session's connection id.
     *
     * @returns What the work returned.
     */
    async #inSession<T>(
        group: ActionGroup,
        uri: string,
        prefix: string,
        work: (connectionId: string) => Promise<T>,
    ): Promise<T> {
        const server = connectionLabel(uri);
        const session = ownSession(prefix);
        const connectionId = await group.step({
            doing: `Connecting to ${server}`,
            done: `Connected to ${server}`,
        }, msmCall("db.connect", { uri }), () => {
            return this.host.connect(uri, session);
        });

        try {
            return await work(connectionId);
        } finally {
            // Its work done, whichever way: nothing else uses it.
            await this.#closeSession(uri, session);
        }
    }

    /**
     * Closes a session of the extension's, saying so in the log only where
     * that fails: its work is done either way.
     *
     * @param uri The connection.
     * @param session The session.
     */
    async #closeSession(uri: string, session: string): Promise<void> {
        await this.host.disconnect(uri, session).catch((error: unknown) => {
            this.host.log(`Closing ${session} on ${connectionLabel(uri)} `
                + `failed: ${String(error)}`);
        });
    }

    /**
     * Reads a project and opens a dialog on it.
     *
     * @param kind The dialog.
     * @param projectPath The `*.msm.project` folder.
     */
    public async open(
        kind: ProjectDialogKind,
        projectPath: string,
    ): Promise<void> {
        if (!isProjectFolder(projectPath)) {
            throw new Error(`${basename(projectPath)} is not a schema `
                + `project folder: its name has to end in .msm.project.`);
        }

        // Deploy Schema's connections, and what the shell's deploy can do,
        // are read side by side with it.
        const connections = kind === "deploy"
            ? this.host.storedConnections() : undefined;
        // Handled where it is awaited; not left unhandled should the
        // project's reading fail first.
        connections?.catch(() => { /* awaited in #show */ });
        const abilities = kind === "deploy" ? this.#deployAbilities()
            : undefined;
        await this.#show(kind, await this.#read(projectPath), connections,
            abilities);
    }

    /**
     * What a Project Information button opens, on the project it shows.
     *
     * @param what The development script, or one of the project's dialogs.
     * @param project The project, as read.
     */
    public async openFrom(
        what: IMsmOpenMessage["what"],
        project: IMsmProjectContext,
    ): Promise<void> {
        if (what === "developmentFile") {
            await this.#showFile(project.schemaDevelopmentFilePath);
        } else {
            // In its place, on the project as read.
            await this.#show(what, project);
        }
    }

    /**
     * Opens a dialog on a project read already.
     *
     * @param kind The dialog.
     * @param project The project.
     * @param storedConnections The connections Deploy Schema offers, where
     *                          they are being read already.
     * @param abilities What the shell's deploy can do, where that is
     *                  being asked already.
     */
    async #show(
        kind: ProjectDialogKind,
        project: IMsmProjectContext,
        storedConnections?: Promise<readonly IListedConnection[]>,
        abilities?: Promise<IDeployAbilities>,
    ): Promise<void> {
        const title = `${MSM_TITLES[kind]} - ${project.schemaName}`;
        const show = <K extends ProjectDialogKind>(
            spec: Omit<IMsmDialogSpec<K>, "title" | "project">,
            host: Omit<IMsmDialogHost<K>, "log">,
        ): void => {
            MsmDialogPanel.show(this.host.extensionUri, {
                ...spec, title, project,
            } as IMsmDialogSpec<K>, {
                onFailed: () => { this.host.showActions(GENERAL_ACTIONS); },
                ...host,
                log: this.host.log,
            });
        };

        switch (kind) {
            case "info": {
                show({ kind, values: {} }, {
                    open: (what) => { return this.openFrom(what, project); },
                });
                break;
            }

            case "release": {
                show({ kind, values: releaseDefaults(project) }, {
                    submit: (values) => {
                        return this.#release(project, values);
                    },
                });
                break;
            }

            case "deploymentScript": {
                show({ kind, values: deploymentScriptDefaults(project) }, {
                    submit: (values) => {
                        return this.#generate(project, values);
                    },
                });
                break;
            }

            default: {
                const [stored, { verifies, checksDrift }] = await Promise.all([
                    storedConnections ?? this.host.storedConnections(),
                    abilities ?? this.#deployAbilities(),
                ]);
                const connections = connectionChoices(stored);
                show({
                    kind, connections, verifies, checksDrift,
                    values: deployDefaults(project, connections, {
                        preferred: this.host.defaultConnection(),
                        checksDrift,
                    }),
                }, {
                    submit: (values) => {
                        return this.#deploy(project, values, checksDrift);
                    },
                    // An action of the connection deployed onto.
                    onFailed: (values) => {
                        this.host.showActions(values.connection);
                    },
                });
            }
        }
    }

    /**
     * @returns What the shell's msm.deploy_schema can do. Where it cannot
     *          be told, Verify is offered (unticked, an older shell drops
     *          the argument and deploys as asked) and the drift check is
     *          not (ticked, it would drop it and upgrade unchecked).
     */
    async #deployAbilities(): Promise<IDeployAbilities> {
        try {
            const api = await this.host.msmApi();
            const [verifies, checksDrift] = await Promise.all([
                api.canVerifyDeployment(), api.canCheckDrift()]);

            return { verifies, checksDrift };
        } catch {
            return { verifies: true, checksDrift: false };
        }
    }

    /**
     * Reads a project, as one action: its information, with its releases
     * and its deployment scripts.
     *
     * @param projectPath The project folder.
     *
     * @returns What the dialogs show of it.
     */
    async #read(projectPath: string): Promise<IMsmProjectContext> {
        const name = basename(projectPath);
        const group = new ActionGroup(this.host.put, GENERAL_ACTIONS, {
            doing: `Reading MSM project ${name}`,
            done: `Read MSM project ${name}`,
        });
        const at = msmToolArgs.project(projectPath);
        try {
            return await group.run(async () => {
                const api = await this.host.msmApi();
                const info = await group.step({
                    doing: "Reading the project information",
                    done: "Read the project information",
                }, msmCall("msm.get_project_information", at), () => {
                    return api.projectInformation(projectPath);
                }, {
                    detail: (read) => {
                        return `Schema ${read.schemaName}, development `
                            + `version ${read.currentDevelopmentVersion}; `
                            + versionsDetail("released version",
                                read.releasedVersions)
                            + "; " + versionsDetail("deployment script",
                                read.deploymentScriptVersions);
                    },
                });

                return projectContext(info, projectPath);
            }, (project) => {
                return `${project.schemaName} `
                    + project.currentDevelopmentVersion;
            });
        } catch (error) {
            this.host.showActions(GENERAL_ACTIONS);
            throw error;
        }
    }

    /**
     * Refuses what the server would, before calling it, where the reason
     * belongs to a field: a project folder there already, or a folder that
     * is not there.
     *
     * @param values What New MSM Project says.
     *
     * @returns The problem, if there is one.
     */
    async #checkCreate(
        values: IMsmCreateValues,
    ): Promise<IMsmProblem | undefined> {
        const exists = this.host.exists ?? pathExists;
        // As the plugin reads it: `~` is the home folder. A relative path
        // it resolves against its own folder, which is not known here, so
        // that is left to it.
        const target = expandHome(values.targetPath.trim());
        if (!isAbsolute(target)) {
            return undefined;
        }
        if (!values.createTargetPath && !await exists(target)) {
            return {
                field: "targetPath",
                message: "This folder does not exist. Tick Create the Folder "
                    + "to have it made.",
            };
        }
        const project = join(target, projectFolderName(values.schemaName));
        if (!values.overwriteExisting && await exists(project)) {
            return {
                field: "schemaName",
                message: `${basename(project)} exists in this folder already. `
                    + "Tick Replace Existing Project to create it anew.",
            };
        }

        return undefined;
    }

    /**
     * Creates the project, then opens its development script and shows
     * the project where it was asked for: the folder in the Explorer, or
     * its row in the MSM Projects view. Not both, as showing the row
     * switches the side bar to the view.
     *
     * @param values What New MSM Project says.
     * @param from Where New MSM Project was asked for.
     */
    async #create(
        values: IMsmCreateValues,
        from: "explorer" | "view",
    ): Promise<void> {
        const schemaName = values.schemaName.trim();
        const group = new ActionGroup(this.host.put, GENERAL_ACTIONS, {
            doing: `Creating MSM project for schema ${schemaName}`,
            done: `Created MSM project for schema ${schemaName}`,
        });
        const options: IMsmCreateOptions = {
            schemaName,
            allowSpecialChars: values.allowSpecialChars,
            ...newProjectOptions(values),
        };
        const projectPath = await group.run(() => {
            return group.step({
                doing: "Creating the project folder",
                done: "Created the project folder",
            }, msmCall("msm.create_project",
                msmToolArgs.createProject(options)), async () => {
                return (await this.host.msmApi()).createProject(options);
            }, { detail: (path) => { return path; } });
        }, (path) => { return path; });
        this.host.projectsChanged?.();

        // The project is made once the folder is: reading it back, to open
        // its development script, is not the creation failing - pressing
        // Create again would be refused, the folder being there.
        this.#afterwards(() => {
            return this.#openNewProject(projectPath, values, from);
        });
    }

    /**
     * Gives a project just created its custom license, as an action of its
     * own: the project is made already, with none, should this fail.
     *
     * @param projectPath The project folder.
     * @param text The license's text.
     */
    async #setCustomLicense(projectPath: string, text: string): Promise<void> {
        const name = basename(projectPath);
        const group = new ActionGroup(this.host.put, GENERAL_ACTIONS, {
            doing: `Setting the custom license of ${name}`,
            done: `Set the custom license of ${name}`,
        });
        const settings = { license: CUSTOM_LICENSE, customLicense: text };
        await group.run(() => {
            return group.step({
                doing: "Writing the project settings",
                done: "Wrote the project settings",
            }, msmCall("msm.set_project_settings",
                msmToolArgs.setProjectSettings(projectPath, settings)),
            async () => {
                return (await this.host.msmApi()).setProjectSettings(
                    projectPath, settings);
            });
        });
    }

    /**
     * Reads a project just created, as an action of its own.
     *
     * @param projectPath The project folder.
     *
     * @returns Its information.
     */
    async #readBack(projectPath: string): Promise<IMsmProjectInfo> {
        const name = basename(projectPath);
        const words = {
            doing: `Reading the new MSM project ${name}`,
            done: `Read the new MSM project ${name}`,
        };
        const group = new ActionGroup(this.host.put, GENERAL_ACTIONS, words);
        try {
            return await group.run(() => {
                return group.step(words, msmCall("msm.get_project_information",
                    msmToolArgs.project(projectPath)), async () => {
                    return (await this.host.msmApi())
                        .projectInformation(projectPath);
                }, {
                    detail: (info) => { return info.schemaDevelopmentFilePath; },
                });
            }, (info) => { return info.schemaDevelopmentFilePath; });
        } catch (error) {
            throw new Error(`${name} was created, but could not be read: `
                + errorText(error));
        }
    }

    /**
     * Prepares the release, then opens the files it wrote but the emptied
     * pending update script.
     *
     * @param project The project.
     * @param values What Prepare Release says.
     */
    async #release(
        project: IMsmProjectContext,
        values: IMsmReleaseValues,
    ): Promise<void> {
        const version = values.version.trim();
        const nextVersion = values.nextVersion.trim();
        const words = {
            doing: `Preparing release ${version} of ${project.schemaName}`,
            done: `Prepared release ${version} of ${project.schemaName}`,
        };
        const group = new ActionGroup(this.host.put, GENERAL_ACTIONS, words);
        const options: IMsmReleaseOptions = {
            projectPath: project.projectPath, version, nextVersion,
            allowToStayOnSameVersion: values.allowToStayOnSameVersion,
            overwriteExisting: values.overwriteExisting,
        };
        const files = await group.run(() => {
            return group.step(words, msmCall("msm.prepare_release",
                msmToolArgs.prepareRelease(options)), async () => {
                return (await this.host.msmApi()).prepareRelease(options);
            }, {
                detail: (written) => {
                    return [`${counted(written.length, "file")} written`,
                        ...written.map((file) => { return basename(file); })]
                        .join("\n");
                },
            });
        }, () => { return `Development goes on with ${nextVersion}`; });

        // Opened side by side; shown in order, so the tabs keep it. Not the
        // pending update script msm lists as written: it only emptied it,
        // having moved its statements into the update script opened.
        this.#afterwards(async () => {
            const pending = await pendingUpdateScript(project.projectPath);
            const shown = files.filter((file) => {
                return pending === undefined
                    || resolve(file) !== resolve(pending);
            });
            const documents = await Promise.all(shown.map((file) => {
                return vscode.workspace.openTextDocument(vscode.Uri.file(file));
            }));
            for (const document of documents) {
                await vscode.window.showTextDocument(document,
                    { preview: false });
            }
        });
    }

    /**
     * Generates the deployment script, then opens it.
     *
     * @param project The project.
     * @param values What Generate Deployment Script says.
     */
    async #generate(
        project: IMsmProjectContext,
        values: IMsmDeploymentScriptValues,
    ): Promise<void> {
        const what = `the deployment script for ${project.schemaName} `
            + values.version;
        const words = {
            doing: `Generating ${what}`, done: `Generated ${what}`,
        };
        const group = new ActionGroup(this.host.put, GENERAL_ACTIONS, words);
        const options: IMsmDeploymentScriptOptions = {
            projectPath: project.projectPath,
            version: values.version,
            overwriteExisting: values.overwriteExisting,
        };
        const script = await group.run(() => {
            return group.step(words, msmCall("msm.generate_deployment_script",
                msmToolArgs.generateDeploymentScript(options)), async () => {
                return (await this.host.msmApi()).generateDeploymentScript(
                    options);
            }, { detail: (path) => { return path; } });
        }, (path) => { return path; });

        this.#afterwards(() => { return this.#showFile(script); });
    }

    /**
     * Deploys the schema onto a connection, as an action of that
     * connection's, on a session of its own, and has the tree and
     * completion read the server again.
     *
     * @param project The project.
     * @param values What Deploy Schema says.
     * @param checksDrift Whether it offered Check for Drift First.
     */
    async #deploy(
        project: IMsmProjectContext,
        values: IMsmDeployValues,
        checksDrift: boolean,
    ): Promise<IMsmResult> {
        const { version } = values;
        const backupDirectory = values.backup
            && values.backupDirectory.trim() !== ""
            ? values.backupDirectory.trim() : undefined;
        const server = connectionLabel(values.connection);
        const what = `${project.schemaName} ${version} onto ${server}`;
        const group = new ActionGroup(this.host.put, values.connection, {
            doing: `Deploying ${what}`,
            done: `Deployed ${what}`,
        });
        try {
            const output = await group.run(() => {
                return this.#inSession(group, values.connection,
                    MSM_DEPLOY_SESSION, (connectionId) => {
                        const options: IMsmDeployOptions = {
                            projectPath: project.projectPath, connectionId,
                            version, backup: values.backup,
                            ...(backupDirectory === undefined
                                ? {} : { backupDirectory }),
                            // Always when ticked, so a setting changed
                            // since the dialog opened cannot skip it (a
                            // shell before the option refuses it); unticked
                            // only against the setting, which msm reads
                            // itself, so such a shell deploys as it did.
                            ...(values.checkReferences
                                || project.checkReferences
                                ? { checkReferences: values.checkReferences }
                                : {}),
                            // Unticked only: msm verifies unless told not
                            // to, and a shell before the option neither
                            // verifies nor knows the argument.
                            ...(values.verify ? {} : { verify: false }),
                            // As the references: always when ticked,
                            // unticked only against the setting, and only
                            // where the box was offered: a hidden one,
                            // where the listing could not be read, must
                            // not turn the setting off.
                            ...(values.checkDrift
                                || (checksDrift && project.checkDrift)
                                ? { checkDrift: values.checkDrift } : {}),
                        };

                        return group.step({
                            doing: `Deploying schema ${project.schemaName}`,
                            done: `Deployed schema ${project.schemaName}`,
                        }, msmCall("msm.deploy_schema",
                            msmToolArgs.deploySchema(options)), async () => {
                            return (await this.host.msmApi())
                                .deploySchema(options);
                        }, { detail: (said) => { return said.message; } });
                    });
            }, (said) => { return said.message; });

            const { verification } = output;
            if (verification?.status === "differs") {
                this.#afterwards(() => {
                    return this.#warnDrift(project, values.connection, server,
                        verification);
                });
            }

            // Shown in the dialog, which stays open on it until Close.
            return { message: `Deployed ${what}.`,
                detail: output.message.trim() };
        } finally {
            // However it went: a script that failed partway may have made
            // or changed the schema already, or a backup been loaded back.
            this.host.refresh(values.connection);
        }
    }

    /**
     * Says that the schema on the server differs from the version just
     * deployed, and offers its live diagram's diff of the deployment.
     *
     * @param project The project deployed.
     * @param connection The connection deployed onto.
     * @param server The connection, as the user knows it.
     * @param verification What msm found verifying the deployment.
     */
    async #warnDrift(project: IMsmProjectContext, connection: string,
        server: string, verification: IMsmDeployVerification): Promise<void> {
        const objects = verification.objects ?? [];
        const named = objects.slice(0, 5).map((object) => {
            return `${DIFF_KIND_SINGULAR[object.kind]} ${object.name}`;
        });
        const more = objects.length > named.length
            ? ` and ${String(objects.length - named.length)} more` : "";
        const which = named.length === 0 ? ""
            : `: ${named.join(", ")}${more}`;
        const open = "Open Drift View";
        const answer = await vscode.window.showWarningMessage(
            `${project.schemaName} on ${server} differs from release `
            + `${verification.version} in ${counted(objects.length,
                "object")}${which}. The deployment stands.`,
            open);
        if (answer === open) {
            await this.host.openDrift(connection, project.schemaName);
        }
    }

    /**
     * Shows what the work wrote, once it is done and its dialog closes: a
     * file that cannot be opened is not the work failing - it was done, and
     * doing it again would be refused - so it is said on its own.
     *
     * @param show What to show.
     */
    #afterwards(show: () => Promise<void>): void {
        void show().catch((error: unknown) => {
            reportError(this.host.log, error);
        });
    }

    /**
     * Opens a file in an editor of its own, kept open.
     *
     * @param path The file.
     */
    async #showFile(path: string): Promise<void> {
        const document = await vscode.workspace.openTextDocument(
            vscode.Uri.file(path));
        await vscode.window.showTextDocument(document, { preview: false });
    }

    /**
     * Shows a folder in the Explorer, where it is in the workspace: one
     * outside it the Explorer does not show.
     *
     * @param path The folder.
     */
    async #reveal(path: string): Promise<void> {
        const uri = vscode.Uri.file(path);
        if (vscode.workspace.getWorkspaceFolder(uri) !== undefined) {
            await vscode.commands.executeCommand("revealInExplorer", uri);
        }
    }
}

/**
 * @param what What is listed, singular.
 * @param versions The versions.
 *
 * @returns What a list of versions came to: "2 released versions: 1.0.0,
 *          1.0.1", or "no released versions".
 */
const versionsDetail = (what: string, versions: string[]): string => {
    return versions.length === 0 ? `no ${what}s`
        : `${counted(versions.length, what)}: ${versions.join(", ")}`;
};
