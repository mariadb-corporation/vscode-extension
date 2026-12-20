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
    ConnectionManager,
    LANGUAGE_SERVER_SESSION,
    UI_BACKEND_SESSION,
} from "./connections/connectionManager.js";
import {
    connectOnOpen,
    createWorkspaceSettings,
    objectPageSize,
    publishConnectMode,
    schemaPageSize,
} from "./connections/settings.js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { applyKeybindings } from "./editor/keybindings.js";
import type { ITaskApi } from "./mcp/taskApi.js";
import type { IUtilApi } from "./mcp/utilApi.js";
import { TaskActionLog } from "./util/taskActions.js";
import {
    type IReferencedSchema,
    type ISchemaDefinition,
    referencedSchemaOf,
    referencedSchemasOf,
} from "./modeler/modelFormat.js";
import {
    ObjectTemplates,
    SchemaObjectCommands,
} from "./msm/schemaObjects.js";
import { TaskLogs } from "./util/taskLogs.js";
import { TaskMonitor } from "./util/taskMonitor.js";
import {
    showRunningTasks,
    TASKS_VIEW_ID,
    TasksTreeProvider,
} from "./util/tasksTreeProvider.js";
import { UtilCommands, ZIP_DUMPS_KEY } from "./util/utilCommands.js";
import {
    changedOnlineAlter, type IMsmApi, type IMsmRestItem, isUnknownTool,
    msmToolArgs,
} from "./mcp/msmApi.js";
import {
    msmAction, msmCall, MsmCommands, projectContext, projectPathOf,
} from "./msm/msmCommands.js";
import {
    projectOfScriptFile,
    schemaNameOfFolder,
    type IMsmProjectContext,
} from "./msm/msmFields.js";
import { sameName } from "./modeler/objectDiffMarks.js";
import { MsmLinkHandler, notAProject } from "./msm/msmLinks.js";
import { dependencyOf, linkQuestion } from "./msm/referenceDrop.js";
import { MSM_REMOVE_REFERENCE_COMMAND } from "./msm/referenceRemoval.js";
import { MsmExtensions } from "./msm/msmExtensions.js";
import { GitMarks } from "./msm/gitMarks.js";
import { ReferenceImport } from "./msm/referenceImport.js";
import { ProjectDiffs, type IDiffBasis } from "./msm/projectDiffs.js";
import { SchemaCompare } from "./msm/schemaCompare.js";
import { closeEditorsIn, openEditorsAt } from "./msm/projectEditors.js";
import {
    renameSchema, renameSummary, renameWords,
} from "./msm/schemaRename.js";
import {
    createExtensionApi,
    type IMariaDbShellApi,
} from "./api/extensionApi.js";
import {
    PROJECT_WATCH_GLOB,
    ProjectWatchers,
    type ProjectFileKind,
} from "./msm/projectWatchers.js";
import { SqlEditorBinding } from "./editor/sqlEditorBinding.js";
import { StatementDecorator } from "./editor/statementDecorations.js";
import { guard, reportError } from "./errorMessages.js";
import { counted, errorText } from "./text.js";
import { createSdkConnector } from "./mcp/sdkConnector.js";
import {
    ServerStarter,
    type ServerStepPhase,
} from "./mcp/serverStarter.js";
import { McpSession } from "./mcp/session.js";
import { rowsOf, type IMariaDbApi } from "./mcp/types.js";
import { registerCopilotMcpServer } from "./copilot/mcpServerProvider.js";
import { answerDbCall, DbCallError } from "./lsp/dbCall.js";
import { LanguageServer } from "./lsp/languageServer.js";
import { createNodeLanguageClient } from "./lsp/nodeClient.js";
import { ensureShell, type BootstrapResult } from "./shell/bootstrap.js";
import { MINIMUM_SHELL_VERSION } from "./shell/constants.js";
import { buildMcpServerCommand } from "./shell/mcpServer.js";
import {
    createNodeInstallScripts,
    createNodeProcessRunner,
    createNodeShellEnvironment,
} from "./shell/nodeRuntime.js";
import {
    ShellResolver,
    type IShellResolver,
} from "./shell/shellResolver.js";
import { createNotificationProgressHost } from "./shell/vscodeProgress.js";
import {
    ConnectionsTreeProvider,
    CONNECTIONS_VIEW_ID,
} from "./tree/connectionsTreeProvider.js";
import { createIconResolver } from "./tree/treeItems.js";
import {
    ADD_TO_DIAGRAM_COMMAND,
    draggedObjects,
    isSystemSchemaType,
    objectRefOf,
} from "./tree/schemaTree.js";
import {
    diagramRowItem,
    diagramRowObject,
    type DiagramRowNode,
} from "./tree/diagramRows.js";
import {
    diagramItemIdOf,
    isDiagramRow,
    ProjectNavigation,
} from "./msm/projectNavigation.js";
import {
    COLLAPSED_FOLDERS_KEY,
    FolderColors,
    FolderSet,
} from "./tree/customFolders.js";
import {
    ROOT_FOLDER,
    commonFolder,
} from "./connections/connectionFolders.js";
import { ConnectionEditorPanel } from "./connections/connectionEditorPanel.js";
import {
    connectionLabel,
    withDefaultScheme,
} from "./connections/connectionUri.js";
import {
    OBJECT_DETAILS_VIEWS,
    ObjectDetailsProvider,
} from "./details/objectDetailsProvider.js";
import type {
    ISandboxApi,
    ISandboxChange,
    ISandboxDeployOptions,
} from "./mcp/sandboxApi.js";
import { GENERAL_ACTIONS } from "./connections/connectionActivity.js";
import { createLoggingSandboxApi } from "./sandboxes/sandboxActivity.js";
import { SandboxStore } from "./sandboxes/sandboxStore.js";
import { SandboxEditorPanel } from "./sandboxes/sandboxEditorPanel.js";
import { DiagramDrafts } from "./modeler/diagramDrafts.js";
import { DiagramViews } from "./modeler/diagramViews.js";
import {
    MODELER_VIEW_TYPE,
    layOutDiagram,
    ModelerPanel,
    type IModelerHost,
} from "./modeler/modelerPanel.js";
import type {
    DiagramObjectRef,
    ISchemaObjectRef,
    ModelerTarget,
    SchemaObjectPlace,
} from "./modeler/modelerProtocol.js";
import {
    ConnectionModelSource,
    isConnectionSourceKey,
    ProjectModelSource,
    projectSourceKey,
    type IModelSource,
} from "./modeler/modelSources.js";
import { DIAGRAM_SESSION, DiagramService } from "./modeler/diagramService.js";
import { DoubleClick } from "./tree/doubleClick.js";
import { DIAGRAM_CLICK_COMMAND, LOAD_MORE_COMMAND } from "./tree/treeItems.js";
import type { IDiagramNode } from "./tree/connectionsModel.js";
import type { IActionRow } from "./webview/protocol.js";
import { reportMrsAction } from "./mrs/mrsActivity.js";
import { MrsApi } from "./mrs/mrsApi.js";
import { MrsCommands } from "./mrs/mrsCommands.js";
import { describeRestSql } from "./mrs/mrsActions.js";
import {
    REST_SECTION,
    restObjectDefinitions,
} from "./mrs/restScript.js";
import type { IObjectPlace } from "./mrs/dataMapping.js";
import type { IOutlineRest } from "./mrs/restOutline.js";
import {
    type IProjectRestSource,
    projectRestSource,
} from "./msm/projectRestSource.js";
import {
    developmentScript,
    linkedProjectPath,
    referenceFile,
    requireReferencedSchema,
    restDefinitionOf,
} from "./msm/developmentScript.js";
import { MrsDialogPanel } from "./mrs/mrsDialogPanel.js";
import { MsmDialogPanel } from "./msm/msmDialogPanel.js";
import { UtilDialogPanel } from "./util/utilDialogPanel.js";
import { MrsModel } from "./tree/mrsModel.js";
import { sandboxConnectionUri } from "./sandboxes/sandboxFields.js";
import {
    SandboxesTreeProvider,
    SANDBOXES_VIEW_ID,
    sandboxCommandIds,
    type ISandboxNode,
} from "./tree/sandboxesTreeProvider.js";
import { SandboxesAndDaemonsTreeProvider } from "./tree/sandboxesAndDaemonsTreeProvider.js";
import type { IRestdApi } from "./mcp/restdApi.js";
import { RestdCommands, writeRestdLog } from "./restd/restdCommands.js";
import {
    deploySandboxWithRest,
    followSandbox,
    type SandboxChange,
} from "./restd/sandboxRest.js";
import { restdFor } from "./restd/restdUrl.js";
import {
    RestdTreeProvider,
    restdCommandIds,
} from "./tree/restdTreeProvider.js";
import {
    DEPLOYMENTS_VIEW_ID,
    DeploymentsTreeProvider,
} from "./tree/deploymentsTreeProvider.js";
import { DeploymentWizardPanel } from "./deployments/deploymentWizardPanel.js";
import {
    OverviewPanel,
    overviewDeployments,
    overviewProjects,
    overviewSnapshot,
} from "./overview/overviewPanel.js";
import {
    ProjectPageController,
    type IProjectPageServices,
} from "./overview/project/projectPageController.js";
import {
    connectionKey,
    type IOverviewConnectionRef,
} from "./overview/overviewProtocol.js";
import { OverviewPagePanel } from "./overview/overviewPagePanel.js";
import {
    OVERVIEW_COLLAPSED_KEY,
    type IOverviewHost,
} from "./overview/overviewPanelBase.js";
import { InstancePageController }
    from "./overview/instance/instancePageController.js";
import type { IInstanceCatalog }
    from "./overview/instance/instanceCatalog.js";
import { InstanceMonitors } from "./overview/instance/instanceMonitor.js";
import type { DetailsAction } from "./details/objectDetails.js";
import { SqlInstanceReader } from "./overview/instance/instanceReader.js";
import { redrawWhenShown } from "./tree/redrawWhenShown.js";
import {
    askForFolderName,
    askForNewFolder,
    pickFolderColor,
} from "./tree/folderPrompts.js";
import {
    MSM_DIAGRAM_COMMANDS,
    MSM_SCHEMA_COMMANDS,
    MSM_PROJECTS_VIEW_ID,
    MsmProjectsTreeProvider,
    msmProjectCommandGroups,
    isUnsupportedShell,
    restObjectRefOf,
    type IMsmDiagramNode,
    type MsmProjectsNode,
} from "./tree/msmProjectsTreeProvider.js";
import { registerMsmProjectsCommands } from "./msm/msmProjectsCommands.js";
import {
    VENDORS_VIEW_ID,
    VendorDecorations,
    VendorsTreeProvider,
} from "./tree/vendorsTreeProvider.js";
import {
    deleteConnection,
    type IStoredConnection,
} from "./connections/connectionStore.js";
import { SqlModes } from "./connections/sqlModes.js";
import { CurrentSchemas } from "./connections/currentSchemas.js";
import { SystemSchemaVisibility } from "./tree/systemSchemas.js";
import { registerSchemaRowCommands } from "./tree/schemaRowCommands.js";
import { ConnectionColorDecorations } from "./tree/connectionColors.js";
import {
    connectionNodeOf,
    filterTargetOf,
    folderOf,
    type ConnectionsNode,
    type IConnectionNode,
    type ISchemaNode,
    type IConnectionStatusNode,
    type IFolderNode,
    type ILoadMoreNode,
    type IObjectNode,
} from "./tree/connectionsModel.js";
import {
    ResultViewProvider,
    RESULT_VIEW_ID,
} from "./webview/resultViewProvider.js";
import { VALUE_SCHEME } from "./webview/valueDocuments.js";
import { NotebookController } from "./notebook/notebookController.js";
import {
    isMariaDbNotebook,
    openNewNotebook,
} from "./notebook/notebookConnection.js";
import { NOTEBOOK_TYPE } from "./notebook/notebookFormat.js";
import { NotebookSerializer } from "./notebook/notebookSerializer.js";
import { NotebookResults } from "./notebook/notebookResults.js";
import { LanguageSwitcher } from "./notebook/languageSwitcher.js";
import { ScriptRunner } from "./notebook/scriptRunner.js";
import {
    NotebookSdk,
    publishSdkTypings,
} from "./notebook/notebookSdk.js";
import { locateLanguageServer } from "./lsp/locator.js";
import { LspEdit } from "./tableEditor/lspEdit.js";
import {
    type ILiveTable,
    OnlineAlterStore,
} from "./tableEditor/onlineAlterStore.js";
import { withTable } from "./tableEditor/onlineAlter.js";
import type { TableEditorTarget } from "./tableEditor/tableEditorProtocol.js";
import { TableEditorPanel } from "./tableEditor/tableEditorPanel.js";
import { SchemaEditorPanel } from "./schemaEditor/schemaEditorPanel.js";
import { DiagramSetupPanel } from "./modeler/diagramSetupPanel.js";
import {
    contentExtent,
    createArgs,
    diagramNamed,
    diagramNameProblem,
    newDiagramName,
    newDiagramSetup,
    settingsDiffer,
    setupOf,
} from "./modeler/diagramSetup.js";
import { readSchema } from "./schemaEditor/schemaReader.js";
import { ObjectScriptCommands } from "./objectScripts/objectScriptCommands.js";
import {
    BuiltInTemplates,
    OBJECT_TEMPLATES_VIEW_ID,
    ObjectTemplateCommands,
    ObjectTemplatesTreeProvider,
} from "./objectScripts/objectTemplatesView.js";
import { ScriptTemplateStore } from "./objectScripts/scriptTemplates.js";
import { setSqlHighlighter, watchSqlColors } from "./webview/sqlHighlight.js";
import { readSqlColors, SQL_COLOR_SETTINGS } from "./webview/themeColors.js";
import {
    LiveTableSource,
    onlineAlterOutcome,
    ProjectTableSource,
    type ITableSource,
} from "./tableEditor/tableSources.js";

/**
 * Everything the extension builds on activation, kept together so
 * deactivate can take it all down again.
 */
interface IExtensionState {
    session: McpSession;
    connections: ConnectionManager;
    languageServer?: LanguageServer;
}

let state: IExtensionState | undefined;

/**
 * Finds or installs the MariaDB Shell, saying so when it had to install it.
 *
 * @param log Where to write progress and errors.
 * @param onInstalling Called when the installer starts.
 *
 * @returns The shell, and whether it was just installed.
 */
const locateOrInstallShell = async (
    log: (message: string) => void,
    onInstalling: () => void,
): Promise<BootstrapResult> => {
    const result = await ensureShell({
        environment: createNodeShellEnvironment(log),
        runner: createNodeProcessRunner(),
        scripts: createNodeInstallScripts(),
        progress: createNotificationProgressHost(),
        log,
        minimumVersion: MINIMUM_SHELL_VERSION,
        onInstalling,
    });

    if (result.installed) {
        void vscode.window.showInformationMessage(
            `MariaDB Shell ${MINIMUM_SHELL_VERSION} was installed.`,
        );
    }

    return result;
};

/**
 * Finds or installs the MariaDB Shell and starts the MCP server on it.
 *
 * @param session The session to start.
 * @param shell Where the shell comes from.
 * @param onPhase Told when the installer starts and when the server does.
 *
 * @returns The typed API to call the server with.
 */
const startServer = async (
    session: McpSession,
    shell: IShellResolver,
    onPhase: (phase: ServerStepPhase) => void,
): Promise<IMariaDbApi> => {
    const { location } = await shell.ensure(() => { onPhase("installing"); });

    onPhase("starting");

    return await session.start(buildMcpServerCommand(location, "gui"));
};

/**
 * Shows views as busy - their progress bar - until work settles, however
 * it settles: its outcome is for the caller.
 *
 * @param viewIds The views.
 * @param work The work.
 *
 * @returns Nothing.
 */
const showBusyIn = (viewIds: string[], work: Promise<unknown>): void => {
    const settled = work.catch(() => { return undefined; });
    for (const viewId of viewIds) {
        void vscode.window.withProgress({ location: { viewId } }, () => {
            return settled;
        });
    }
};

/**
 * Shows the views the server feeds as busy for as long as the
 * server is on its way up, which is the one sign of life the view itself can give while
 * its welcome content says what is happening.
 *
 * @param starter The startup to follow.
 *
 * @returns Nothing.
 */
const showStartupInView = (starter: ServerStarter): void => {
    let busy: (() => void) | undefined;
    starter.onDidChangePhase((phase) => {
        const underWay = phase === "locating"
            || phase === "installing"
            || phase === "starting";
        if (underWay && !busy) {
            // They all wait on the same server.
            showBusyIn([CONNECTIONS_VIEW_ID, SANDBOXES_VIEW_ID,
                DEPLOYMENTS_VIEW_ID], new Promise<void>((resolve) => {
                busy = resolve;
            }));
        } else if (!underWay && busy) {
            busy();
            busy = undefined;
        }
    });
};

/**
 * @param node A connection's row.
 *
 * @returns The connection as the editor takes it: both halves of what
 *          identifies it - the URI is the key and the kind says which of
 *          the two lists it is the key in - and its folder, caption and
 *          color, which the dialog would otherwise show none of.
 */
const storedOf = (node: IConnectionNode): IStoredConnection => {
    return {
        uri: node.uri,
        kind: node.connectionKind,
        path: node.path,
        ...(node.caption === undefined ? {} : { caption: node.caption }),
        ...(node.color === undefined ? {} : { color: node.color }),
    };
};

/**
 * @param arg What a command was invoked on: an MSM project's node, or
 *            nothing.
 * @param title The title of the folder picker.
 *
 * @returns The MSM project's folder: the one invoked on, or one picked;
 *          none where the picker was closed.
 */
const projectPathOrPick = async (
    arg: unknown,
    title: string,
): Promise<string | undefined> => {
    return projectPathOf(arg) ?? (await vscode.window.showOpenDialog({
        canSelectFolders: true,
        canSelectFiles: false,
        title,
    }))?.[0]?.fsPath;
};

/**
 * Activates the extension.
 *
 * @param context The extension context.
 *
 * @returns The API other extensions read (`src/api/extensionApi.ts`).
 */
export const activate = (
    context: vscode.ExtensionContext,
): IMariaDbShellApi => {
    const output = vscode.window.createOutputChannel("MariaDB");
    context.subscriptions.push(output);

    const log = (message: string): void => {
        try {
            output.appendLine(`[${new Date().toISOString()}] ${message}`);
        } catch {
            // The channel is closed while the extension shuts down, before
            // the MCP server's last words.
        }
    };

    const packageJson = context.extension?.packageJSON as
        | { version?: string }
        | undefined;
    log(`MariaDB extension ${packageJson?.version ?? "(unknown version)"} `
        + `on VS Code ${vscode.version}, ${process.platform} `
        + `${process.arch}, Node ${process.versions.node}. `
        + `Needs MariaDB Shell ${MINIMUM_SHELL_VERSION} or newer.`);

    // One lookup for both servers on the shell - this extension's and
    // Copilot's - so they never run the installer side by side.
    // Told once the language server exists, which then looks again for
    // the mariadb-lsp an installed shell carries.
    let shellInstalled = (): void => { /* set below */ };
    const shell = new ShellResolver(async (onInstalling) => {
        const result = await locateOrInstallShell(log, onInstalling);
        if (result.installed) {
            shellInstalled();
        }

        return result;
    });
    const session = new McpSession(createSdkConnector(), log);
    const starter = new ServerStarter((onPhase) => {
        return startServer(session, shell, onPhase);
    }, log);
    // A part of the server's tools, by the session's getter for it: asking
    // for one starts the server, which serves them all.
    const serverApi = async <T>(get: () => T | undefined): Promise<T> => {
        if (get() === undefined) {
            await starter.start();
        }
        const api = get();
        if (api === undefined) {
            throw new Error("The MCP server is not running.");
        }

        return api;
    };
    context.subscriptions.push(registerCopilotMcpServer(shell, log));
    showStartupInView(starter);
    // The actions are the workspace's, kept for its next session.
    const resultView = new ResultViewProvider(context.extensionUri, log,
        context.workspaceState);
    const settings = createWorkspaceSettings();
    const connections = new ConnectionManager(
        async () => {
            return session.api ?? await starter.start();
        },
        settings,
        // Everything that happens on an open connection is a row of that
        // connection's output, not only the SQL an editor runs on it.
        (event) => { void resultView.appendEvent(event); },
    );
    state = { session, connections };

    // The folders made with New Folder, kept until a connection is in them
    // and after: the server only knows a folder as a connection's path.
    const customFolders = new FolderSet(context.globalState);
    // Which folders were left closed, so a restart comes back as it was.
    const collapsedFolders =
        new FolderSet(context.globalState, COLLAPSED_FOLDERS_KEY);
    // The colors given to folders, which the server has no place for.
    const folderColors = new FolderColors(context.globalState);
    // Each connection's current schema - its URI's until one is picked or
    // a run's USE moves it - and the connections whose system schemas the
    // view leaves out.
    const currentSchemas = new CurrentSchemas(connections);
    context.subscriptions.push(currentSchemas);
    const systemSchemas = new SystemSchemaVisibility(context.globalState);
    // The REST Service rows read REST SQL on the session the tree browses
    // with, through the connection manager's API. That API passes
    // db.execute_sql through unreported (a SQL run reports itself), so
    // MrsApi reports its REST SQL itself, and the rest.* tools theirs, to the
    // connection's Actions in the panel.
    const logAllCalls = (): boolean => {
        return settings.logAllCalls?.() ?? false;
    };
    const mrsActivity = {
        sessionOf: (connectionId: string) => {
            return connections.sessionOf(connectionId);
        },
        put: (connection: string, row: IActionRow) => {
            void resultView.putAction(connection, row);
        },
        logAllCalls,
    };
    session.onMrsAction = (action) => {
        reportMrsAction(mrsActivity, action);
    };
    /** Two quick clicks on a diagram's row open it. */
    const diagramClicks = new DoubleClick();

    // A schema's diagrams are listed and read on a session of their own,
    // and every query is put in the Actions as it runs.
    const diagrams = new DiagramService({
        connect: (uri, name) => { return connections.connect(uri, name); },
        api: () => { return connections.api(); },
        put: (connection, row) => {
            void resultView.putAction(connection, row);
        },
    });

    /**
     * @param uri A connection.
     * @param schema A schema of it.
     *
     * @returns Its diagrams, read from its `msm_schema_diagrams` view on
     *          the Diagram session: shown, never saved, as msm writes the
     *          view.
     */
    const connectionDiagrams = (uri: string, schema: string): IModelSource => {
        return new ConnectionModelSource(uri, schema, () => {
            return diagrams.readDiagrams(uri, schema);
        });
    };

    /**
     * Opens a schema's diagram in the viewer - in the schema's viewer
     * where one is up - which reads every document of the schema's
     * `msm_schema_diagrams` view and shows the diagram asked for.
     *
     * @param node The diagram's row.
     */
    const openSchemaDiagram = (node: IDiagramNode): void => {
        ModelerPanel.show(context.extensionUri,
            connectionDiagrams(node.uri, node.schema), node.name, modelerHost);
    };

    // Where every call is logged, the listings and reads are too, and the
    // REST SQL of each action is the rows under it.
    const mrsApi = new MrsApi(async () => { return await connections.api(); },
        (action) => { reportMrsAction(mrsActivity, action); }, logAllCalls);
    const mrsModel = new MrsModel(mrsApi, (uri) => {
        return connections.connectionIdFor(uri, UI_BACKEND_SESSION);
    }, log);
    const tree = new ConnectionsTreeProvider(
        connections,
        createIconResolver(context.extensionUri),
        log,
        connectOnOpen,
        starter,
        customFolders,
        collapsedFolders,
        mrsModel,
        diagrams,
        folderColors,
        {
            currentSchema: (uri) => { return currentSchemas.of(uri); },
            hidesSystemSchemas: (uri) => { return systemSchemas.hides(uri); },
        },
        { schemas: schemaPageSize, objects: objectPageSize },
    );
    // The REST Daemon a tree row's URL goes to; the REST Daemons' provider
    // keeps the list, and is defined further down.
    let restdUrl: (uri: string, schema?: string) => Promise<string | undefined>
        = () => { return Promise.resolve(undefined); };
    // An MSM project as the REST dialogs' source; defined further down,
    // with what reads and writes a project.
    let projectRest: (projectPath: string) => IProjectRestSource | undefined
        = () => { return undefined; };
    const mrsCommands = new MrsCommands({
        restdUrl: (uri, schema) => { return restdUrl(uri, schema); },
        projectRest: (projectPath) => { return projectRest(projectPath); },
        extensionUri: context.extensionUri,
        api: mrsApi,
        tools: () => { return serverApi(() => { return session.restTools; }); },
        model: mrsModel,
        connections,
        refresh: () => { tree.refresh(); },
        showActions: (uri) => { void resultView.showActions(uri); },
        log,
    });
    // The sandbox tools come with the server, so asking for them is asking
    // for the server. Every call is a General Action: none is made on an
    // open connection.
    //
    // The server can be restarted, which hands out a new API to wrap;
    // anything else would go on calling the dead one. So the wrapper is
    // kept with the API it was built over, as `ConnectionManager.api` does.
    let loggedSandboxApi: { plain: ISandboxApi; logging: ISandboxApi } |
        undefined;
    const plainSandboxApi = (): Promise<ISandboxApi> => {
        return serverApi(() => { return session.sandboxApi; });
    };
    const sandboxApi = async (): Promise<ISandboxApi> => {
        const plain = await plainSandboxApi();

        if (loggedSandboxApi?.plain !== plain) {
            loggedSandboxApi = {
                plain,
                logging: createLoggingSandboxApi(
                    plain,
                    (event) => { void resultView.appendEvent(event); },
                    () => { return settings.logAllCalls?.() ?? false; },
                    (connection, row) => {
                        void resultView.putAction(connection, row);
                    },
                ),
            };
        }

        return loggedSandboxApi.logging;
    };
    const sandboxStore = new SandboxStore(sandboxApi);
    const resolveIcon = createIconResolver(context.extensionUri);
    const sandboxes =
        new SandboxesTreeProvider(sandboxStore, resolveIcon, log);
    // The REST Daemons: a sandbox's, set up with it, and any connection's.
    const restdApi = (): Promise<IRestdApi> => {
        return serverApi(() => { return session.restdApi; });
    };
    const restdTree = new RestdTreeProvider(async () => {
        return (await restdApi()).getStatus();
    }, resolveIcon, log);
    // Every deployment, drawn from the two lists above: the sandboxes,
    // each with its REST Daemons.
    const deployments = new DeploymentsTreeProvider(
        { sandboxes, daemons: restdTree }, resolveIcon, log, starter);
    // The Sandboxes & REST Daemons view, drawn from the same two lists:
    // the sandboxes with their daemons, then any connection's daemons.
    const sandboxesAndDaemons = new SandboxesAndDaemonsTreeProvider(
        { sandboxes, daemons: restdTree }, resolveIcon, log, starter);
    // A failed setup's full text, for its row to open; kept beside the
    // task logs.
    restdUrl = async (uri, schema) => {
        return restdFor(await restdTree.deployments(), uri, schema)?.url;
    };
    const restdLogFolder = path.join(
        (context.storageUri ?? context.globalStorageUri).fsPath, "restd-logs");
    const putAction = (connection: string, row: IActionRow): void => {
        void resultView.putAction(connection, row);
    };
    // What an msm action outside MsmCommands puts its rows up with.
    const actionHost = {
        put: putAction,
        showActions: (connection: string) => {
            void resultView.showActions(connection);
        },
    };
    // The daemon of a sandbox follows it, each step a row of the
    // sandbox's action.
    const followHost = {
        put: putAction,
        deployments: () => { return restdTree.deployments(); },
    };
    // A sandbox's change, its daemon following; the REST Daemons are
    // listed again however it went.
    const follow = async (
        node: ISandboxNode,
        change: SandboxChange,
        work: () => Promise<ISandboxChange>,
    ): Promise<void> => {
        try {
            await followSandbox(followHost, node.port, change, work);
        } finally {
            restdTree.refresh();
        }
    };
    // What a sandbox deployed with the REST Service is set up through.
    const sandboxRestHost = {
        put: putAction,
        // Not through the store's API, which puts up a row of its own:
        // the deploy is one step of the REST action.
        deploy: async (options: ISandboxDeployOptions) => {
            try {
                return await (await plainSandboxApi()).deploy(options);
            } finally {
                await sandboxStore.settle(options.port);
            }
        },
        connect: (uri: string) => {
            return connections.connect(uri, UI_BACKEND_SESSION);
        },
        api: () => { return connections.api(); },
        restdApi,
        writeLog: (name: string, text: string) => {
            return writeRestdLog(restdLogFolder, name, text);
        },
    };
    // A deploy registers a connection to the new sandbox and a delete
    // removes it, both server-side, so the Connections view reads its list
    // again.
    const connectionsChanged = (): void => {
        connections.invalidateStoredConnections();
        tree.refresh();
    };
    // Whatever the extension has open on a sandbox stops working when the
    // server does, so it is closed first rather than left to fail on its
    // next use. Compared with the scheme filled in: a sandbox deployed
    // before the scheme was kept is stored without one.
    const disconnectSandbox = async (port: number): Promise<void> => {
        const uri = sandboxConnectionUri(String(port));
        for (const open of connections.openConnections) {
            if (withDefaultScheme(open) === uri) {
                await connections.disconnect(open);
            }
        }
    };
    // What each connection's sql_mode says about double quotes, which
    // the runs, the highlighting and the gutter markers all follow.
    const sqlModes = new SqlModes(connections, log);
    const editors = new SqlEditorBinding(connections, resultView, log,
        sqlModes, currentSchemas);
    // The current schema's row shows it, wherever it was changed.
    context.subscriptions.push({
        dispose: currentSchemas.onDidChange((uri) => {
            tree.refreshConnection(uri);
        }),
    });
    context.subscriptions.push(...registerSchemaRowCommands({
        connections,
        editors,
        currentSchemas,
        systemSchemas,
        refreshTree: () => { tree.refresh(); },
        log,
    }));
    // A connection whose schemas may have changed: the Database Instance
    // pages of it list them again.
    const schemasChanged = new vscode.EventEmitter<string>();
    // A schema, table or view created, changed or dropped from an editor
    // shows under its connection, the open rows staying open.
    const stopRefreshingTree = editors.onDidRunScript(
        (uri, _script, changedCatalog) => {
            if (changedCatalog) {
                tree.refreshConnection(uri);
                schemasChanged.fire(uri);
            }
        });
    context.subscriptions.push(schemasChanged,
        { dispose: stopRefreshingTree });
    // MariaDB Notebooks: the file format, and the one kernel that runs
    // their cells on the notebook's connection.
    context.subscriptions.push(
        vscode.workspace.registerNotebookSerializer(NOTEBOOK_TYPE,
            new NotebookSerializer(), { transientOutputs: false }),
    );
    // A cell's result sets are the panel's view, kept live through the
    // renderer's messaging.
    const notebookResults = new NotebookResults(resultView, editors,
        connections, log);
    // A cell's language follows what is typed in it; its TypeScript runs
    // in a worker of the notebook's own.
    const notebookLanguages = new LanguageSwitcher(log);
    // The REST client SDK a TypeScript cell runs with: its connection's
    // current REST service's, reached through the daemon serving it.
    const notebookSdks = new NotebookSdk({
        connect: (uri) => { return connections.connect(uri); },
        // Quiet: reading the services is no run to drop the SDK for.
        query: (uri, sql) => {
            return editors.queryRows(uri, sql, { quiet: true });
        },
        tools: () => { return serverApi(() => { return session.restTools; }); },
        restdUrl: (uri) => { return restdUrl(uri); },
        certificateAuthority: async () => {
            const status = await (await restdApi()).certificateStatus();

            return status.exists
                ? await fs.promises.readFile(status.ca_path, "utf8")
                : undefined;
        },
        publishTypings: (sdk) => {
            void publishSdkTypings(vscode.Uri.joinPath(
                context.globalStorageUri, "notebook-sdk"), sdk, log);
        },
        // Each build is a row of the connection's Actions, as REST
        // Service work is.
        group: (connectionId, said, work, detail) => {
            return mrsApi.group(connectionId, said, work, detail);
        },
        log,
    });
    // DDL - REST SQL above all - may have changed what the SDK has.
    const stopFollowingSdks = editors.onDidRunScript(
        (uri, script, changedCatalog) => {
            if (changedCatalog || /\bREST\b/i.test(script)) {
                notebookSdks.invalidate(uri);
            }
        });
    context.subscriptions.push(
        notebookResults,
        notebookLanguages,
        { dispose: stopFollowingSdks },
        new NotebookController(editors, notebookResults,
            ScriptRunner.fromFile(vscode.Uri.joinPath(context.extensionUri,
                "dist", "notebookWorker.js").fsPath),
            notebookSdks, notebookLanguages, log, {
                // The login says how it went in the dialog and the cell,
                // so it is no action of the panel's.
                showLogin: (spec) => {
                    return MrsDialogPanel.show(context.extensionUri, spec, {
                        onSaved: () => { /* the cell says it */ },
                        onFailed: () => { /* the dialog says it */ },
                        log: () => { /* no password failure in the log */ },
                    // Under the notebook, as the table editor opens under
                    // its diagram.
                    }, "belowActive");
                },
                openRestDialog: (uri, dialog, id, directory) => {
                    return mrsCommands.openForNotebook(uri, dialog, id,
                        directory);
                },
            }),
    );
    // Marks where each statement begins. The ranges come from the SQL
    // scanner for now; a language server would report the same thing.
    const statementDots = new StatementDecorator(context.extensionUri, {
        ansiQuotesFor: (document) => {
            return editors.ansiQuotesFor(document);
        },
    });
    // Diagnostics, completion, hover and the rest for SQL files, from
    // mariadb-lsp; started when the first SQL file is open.
    const languageServer = new LanguageServer({
        createClient: createNodeLanguageClient,
        environment: createNodeShellEnvironment(log),
        log,
        connectionFor: (document) => {
            return editors.connectionFor(document);
        },
        onDidChangeConnections: (listener) => {
            const unbind = editors.onDidBindConnection(listener);
            const unwatch = connections.onDidChange(listener);

            return () => {
                unbind();
                unwatch();
            };
        },
        onDidRunScript: (listener) => {
            return editors.onDidRunScript(listener);
        },
        // The editors' session's sql_mode, and the schema it is in or is
        // put into before its next run.
        sessionOf: (connection) => {
            const schema = currentSchemas.changed(connection);

            return {
                ...sqlModes.sessionOf(connection),
                ...(schema === undefined ? {} : { schema }),
            };
        },
        onDidChangeSession: (listener) => {
            const unwatchSessions = sqlModes.onDidChangeSession(listener);
            const unwatchSchemas = currentSchemas.onDidChange(listener);

            return () => {
                unwatchSessions();
                unwatchSchemas();
            };
        },
        // The server's catalog reads, made on this extension's MCP server
        // and a session of their own on the URI: an editor's would make
        // completion wait for whatever the editor runs, and the tree's
        // would make a click in the tree wait for every table described.
        dbCall: async (params) => {
            return await answerDbCall({
                listConnections: async () => {
                    return await connections.listConnections();
                },
                connect: async (uri) => {
                    // Asked again with the server's back-off, so it reads
                    // the catalog once something opens the connection.
                    if (connections.wasDisconnected(uri)) {
                        throw new DbCallError(`${uri} was disconnected`,
                            false);
                    }

                    return await connections.connect(uri,
                        LANGUAGE_SERVER_SESSION);
                },
                api: async () => {
                    return await connections.api();
                },
                log,
            }, params);
        },
    });
    context.subscriptions.push(languageServer);
    setSqlHighlighter((sql) => { return languageServer.highlight(sql); });
    context.subscriptions.push({ dispose: () => { setSqlHighlighter(undefined); } },
        watchSqlColors(readSqlColors, SQL_COLOR_SETTINGS));
    state.languageServer = languageServer;
    shellInstalled = () => {
        void languageServer.shellInstalled();
    };
    // A connection whose sql_mode turned out to have ANSI_QUOTES, or
    // whose script changed it, may end its statements elsewhere.
    const stopFollowingSqlModes = sqlModes.onDidChange(() => {
        statementDots.refresh();
    });
    resultView.setRefreshHandler(async (resultSet, target) => {
        await editors.refreshResultSet(resultSet, target);
    });
    resultView.setConnectionLister(async () => {
        return await connections.listConnections();
    });
    resultView.setSessionLister((uri) => {
        return connections.sessionsOf(uri).map((open) => {
            return open.label;
        });
    });
    resultView.setRevealHandler(async (source) => {
        await editors.revealStatement(source);
    });

    const connectionsView = vscode.window.createTreeView(CONNECTIONS_VIEW_ID, {
        treeDataProvider: tree,
        showCollapseAll: true,
        // Several connections can be picked at once, which is what dragging
        // a handful of them into a folder needs.
        canSelectMany: true,
        dragAndDropController: tree,
    });

    // Where connecting is implicit, this is what makes it happen: opening a
    // connection row is the gesture, and the tree provider decides whether
    // the mode in force means anything by it.
    connectionsView.onDidExpandElement((event) => {
        void tree.expanded(event.element);
    });
    // A folder's icon shows whether it is open, which VS Code does not
    // swap by itself.
    connectionsView.onDidCollapseElement((event) => {
        void tree.collapsed(event.element);
    });

    const sandboxesView = vscode.window.createTreeView(SANDBOXES_VIEW_ID, {
        treeDataProvider: sandboxesAndDaemons,
    });
    const deploymentsView = vscode.window.createTreeView(DEPLOYMENTS_VIEW_ID, {
        treeDataProvider: deployments,
        showCollapseAll: true,
    });
    // Where deployments can be made; none is configured yet.
    const vendorsView = vscode.window.createTreeView(VENDORS_VIEW_ID, {
        treeDataProvider: new VendorsTreeProvider(),
    });
    // The files of the projects listed, and of those whose diagrams are
    // open, are followed: what an agent's msm calls write shows here.
    const projectWatchers = new ProjectWatchers((projectPath, changed) => {
        const watcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(vscode.Uri.file(projectPath),
                PROJECT_WATCH_GLOB));
        const report = (uri: vscode.Uri): void => { changed(uri.fsPath); };
        watcher.onDidChange(report);
        watcher.onDidCreate(report);
        watcher.onDidDelete(report);

        return watcher;
    }, (projectPath, kind) => {
        return projectChangedOnDisk(projectPath, kind);
    });
    context.subscriptions.push(projectWatchers);
    // The MSM Projects list the server keeps, in folders of its own.
    // The diffs the MSM Projects view's schema rows are marked with, each
    // marked stale once the snapshot it was made against moved.
    const projectDiffs: ProjectDiffs = new ProjectDiffs(async (projectPath,
        reference): Promise<IDiffBasis | undefined> => {
        // A schema with no snapshot, or a reference gone, has no hash:
        // one made or dropped later moves it.
        if (reference === undefined) {
            return { watch: projectPath,
                hash: (await msmProjects.snapshot(projectPath))?.source_hash };
        }
        const entry = await referencedSchema(projectPath, reference);
        if (entry === undefined) {
            return { watch: projectPath };
        }
        // A linked project's development, as its own snapshot has it.
        const linked = linkedProjectPath(projectPath, entry);
        if (linked !== undefined) {
            return { watch: linked,
                hash: (await msmProjects.snapshot(linked))?.source_hash };
        }

        return { watch: projectPath, hash: entry.source_hash ?? undefined };
    });
    // Git's marks on the project's files, where they are in a repository.
    const gitMarks = new GitMarks();
    void gitMarks.start();
    const msmProjects = new MsmProjectsTreeProvider({
        gitMarks: (path) => { return gitMarks.shows(path); },
        diffed: (projectPath, reference) => {
            return projectDiffs.get(projectPath, reference) !== undefined;
        },
        objectMark: (place) => { return projectDiffs.objectMark(place); },
        diffSummary: (projectPath) => {
            return projectDiffs.summaryOf(projectPath);
        },
        listed: (projectPaths) => {
            // Called once the list is read, long after activation.
            projectWatchers.set([...projectPaths, ...projectSources.keys()]);
        },
        restDefinition: restDefinitionOf,
        msmApi: () => { return serverApi(() => { return session.msmApi; }); },
        status: starter,
        memento: context.globalState,
        resolveIcon: createIconResolver(context.extensionUri),
        log,
    });
    const msmProjectsView = vscode.window.createTreeView<MsmProjectsNode>(
        MSM_PROJECTS_VIEW_ID, {
            treeDataProvider: msmProjects,
            canSelectMany: true,
            dragAndDropController: msmProjects,
        });
    // A folder's icon shows whether it is open, and a closed one stays
    // closed across a restart, as in the Connections view.
    msmProjectsView.onDidExpandElement((event) => {
        void msmProjects.expanded(event.element);
    });
    context.subscriptions.push(projectDiffs, gitMarks,
        gitMarks.onDidChange(() => { msmProjects.redraw(); }),
        projectDiffs.onDidChange((projectPath) => {
            msmProjects.redraw();
            ModelerPanel.diffsChanged(projectSourceKey(projectPath));
        }),
        msmProjects.onDidMoveProject(({ from, to }) => {
            projectDiffs.moved(from, to);
        }),
        // Every project read again, after a change in VS Code or outside.
        msmProjects.onDidChangeProject((projectPath) => {
            if (projectPath !== undefined) {
                void projectDiffs.projectChanged(projectPath);
            }
        }));
    msmProjectsView.onDidCollapseElement((event) => {
        void msmProjects.collapsed(event.element);
    });

    /**
     * Does what an object's row button in the Connections view does, from
     * Object Details' header or the Overview's Database Instance page:
     * edits a table, or selects a table's or view's rows (on a server).
     *
     * @param action What to do.
     * @param place Where the object is.
     * @param schema Its schema.
     * @param name The table or view.
     * @param referenced The schema of a project's referenced schema's
     *                   table, edited where it is kept; `schema` is
     *                   then not used.
     */
    const runObjectAction = (action: DetailsAction, place: SchemaObjectPlace,
        schema: string, name: string, referenced?: string): void => {
        if (action === "editTable" && referenced !== undefined
            && "projectPath" in place) {
            editReferencedTable(place.projectPath, referenced, name);
        } else if (action === "editTable") {
            editTable({ ...("projectPath" in place
                ? { kind: "project", projectPath: place.projectPath }
                : { kind: "connection", connection: place.connection }),
                schema, table: name });
        } else if ("connection" in place) {
            void guard(log, async () => {
                await editors.selectRows(place.connection, schema, name);
            });
        }
    };
    // The object selected - on a diagram, or in either tree - read only,
    // below MSM Projects and below Connections.
    const objectDetails = new ObjectDetailsProvider({
        extensionUri: context.extensionUri,
        log,
        snapshot: (projectPath) => { return msmProjects.snapshot(projectPath); },
        liveDetails: async (connection, schema, ref) => {
            const connectionId = connections.connectionIdFor(connection,
                UI_BACKEND_SESSION);
            if (connectionId === undefined) {
                throw new Error("The connection is not open.");
            }

            return (await connections.api()).getObjectDetails(connectionId,
                schema, ref.name, ref.type);
        },
        connectionLabel,
        // The header's buttons, as the Connections view's row buttons.
        runAction: (action, place, schema, ref) => {
            runObjectAction(action, place, schema, ref.name, ref.schema);
        },
    });
    /**
     * Shows a diagram's layer, figure or group member selected in the MSM
     * Projects view in Object Details, as a click on it on the diagram
     * would: where the diagram is open, by selecting it there (its
     * selection comes back editable); else as the diagram was saved, read
     * only. A member is a routine or event, not a figure: its object.
     *
     * @param node The row.
     */
    const showDiagramRow = (node: DiagramRowNode): void => {
        const place = { projectPath: node.projectPath };
        const ref = diagramRowObject(node);
        if (node.kind === "diagramMember") {
            if (ref !== undefined) {
                objectDetails.show(place, ref);
            }

            return;
        }
        if (ModelerPanel.select(projectDiagrams(node.projectPath),
            node.diagram, diagramItemIdOf(node))) {
            return;
        }
        const item = diagramRowItem(node);
        objectDetails.showSelection(place, ref === undefined ? [] : [ref],
            item === undefined ? undefined : { item });
    };
    context.subscriptions.push(objectDetails,
        ...OBJECT_DETAILS_VIEWS.map((id) => {
            return vscode.window.registerWebviewViewProvider(id,
                objectDetails);
        }),
        msmProjectsView.onDidChangeSelection((event) => {
            const [node] = event.selection;
            if (node?.kind === "object") {
                objectDetails.show({ projectPath: node.projectPath },
                    objectRefOf(node));
            } else if (node !== undefined && isDiagramRow(node)) {
                showDiagramRow(node);
            }
        }),
        connectionsView.onDidChangeSelection((event) => {
            const [node] = event.selection;
            if (node?.kind === "object") {
                objectDetails.show({ connection: node.uri,
                    schema: node.schema }, objectRefOf(node));
            }
        }));
    /** How each diagram was last looked at. */
    const diagramViews = new DiagramViews(context.workspaceState);
    /** The configured connections, with the captions the pickers show. */
    const storedConnections = async (): Promise<Array<{ uri: string;
        caption: string; }>> => {
        return (await connections.listStoredConnections()).map((stored) => {
            return { uri: stored.uri,
                caption: stored.caption ?? connectionLabel(stored.uri) };
        });
    };
    /** What a diagram viewer tells the views around it. */
    const modelerHost: IModelerHost = {
        log,
        views: diagramViews,
        diff: {
            msmApi: () => { return msmApi(); },
            // On the Diagram session the diagrams are read on.
            connect: (uri) => {
                return connections.connect(uri, DIAGRAM_SESSION);
            },
            connections: storedConnections,
            caption: async (uri) => {
                const stored = (await connections.listStoredConnections())
                    .find((each) => { return each.uri === uri; });

                return stored?.caption ?? connectionLabel(uri);
            },
            state: context.workspaceState,
            shown: (projectPath, comparison, diff) => {
                projectDiffs.set(projectPath, undefined, { comparison, diff });
            },
            kept: (projectPath) => { return projectDiffs.ofProject(projectPath); },
        },
        schemaChanged: (target) => {
            if (target.kind === "project") {
                msmProjects.refreshProject(target.projectPath);
            }
            objectDetails.refreshed();
        },
        draggedObjects: () => { return draggedObjects.take(); },
        referencedObjects: async (projectPath, from, objects) => {
            try {
                return await referencedObjectsOf(projectPath, from, objects);
            } catch (error) {
                reportError(log, error, "place the other project's objects");

                return undefined;
            }
        },
        selected: (target, objects, item, edit) => {
            const place = target.kind === "project"
                ? { projectPath: target.projectPath }
                : { connection: target.connection, schema: target.schema };
            objectDetails.showSelection(place, objects,
                item === undefined ? undefined : { item, edit });
        },
        itemChanged: (target, item) => {
            objectDetails.itemChanged(target.kind === "project"
                ? { projectPath: target.projectPath }
                : { connection: target.connection, schema: target.schema },
            item);
        },
    };
    const restdCommands = new RestdCommands({
        extensionUri: context.extensionUri,
        connect: (uri) => {
            return connections.connect(uri, UI_BACKEND_SESSION);
        },
        metadataSchemas: async (connectionId) => {
            return (await mrsApi.metadataSchemas(connectionId))
                .map((schema) => { return schema.schema_name; });
        },
        restdApi,
        tree: restdTree,
        pickConnection: async () => {
            // Every stored connection, once by its URI: one shared with MCP
            // clients is the same server.
            const stored = [...new Map((await connections
                .listStoredConnections()).map((connection) => {
                return [connection.uri, connection] as const;
            })).values()];
            if (stored.length === 0) {
                void vscode.window.showInformationMessage("A REST Daemon "
                    + "serves a connection's server, and there is no "
                    + "connection yet: add one in the Connections view "
                    + "first.");

                return undefined;
            }
            const picked = await vscode.window.showQuickPick(
                stored.map((connection) => {
                    return {
                        label: connection.caption ?? connection.uri,
                        description: connection.caption === undefined
                            ? undefined : connection.uri,
                        uri: connection.uri,
                    };
                }), {
                    title: "New REST Daemon",
                    placeHolder: "The connection whose server it is to serve",
                });

            return picked?.uri;
        },
        put: putAction,
        showActions: (connection) => {
            void resultView.showActions(connection);
        },
        logFolder: restdLogFolder,
        log,
    });
    context.subscriptions.push(restdTree, sandboxesAndDaemons,
        ...restdCommands.register(),
        // The two containers' views follow each other while one is hidden.
        // Shown again, the REST Daemons are listed afresh, as the old REST
        // Daemons view's redraw did; that redraws this view too.
        redrawWhenShown(sandboxesView, {
            onDidChangeTreeData: sandboxesAndDaemons.onDidChangeTreeData,
            refresh: () => { restdTree.refresh(); },
        }),
        redrawWhenShown(deploymentsView, deployments),
        // Changed from the Explorer's MSM submenu while its container is
        // closed.
        redrawWhenShown(msmProjectsView, msmProjects));

    context.subscriptions.push(...mrsCommands.register());
    // Dumps, loads, copies, exports and imports run as tasks in the server;
    // the monitor follows them, and the Tasks view lists them.
    const utilApi = (): Promise<IUtilApi> => {
        return serverApi(() => { return session.utilApi; });
    };
    const taskApi = (): Promise<ITaskApi> => {
        return serverApi(() => { return session.taskApi; });
    };
    const taskOutput = vscode.window.createOutputChannel("MariaDB Tasks");
    // Kept in the workspace state, so the tasks of the last window are
    // still listed, those it stopped among them.
    const taskMonitor = new TaskMonitor(taskApi, taskOutput, log,
        context.workspaceState);
    const tasksTree = new TasksTreeProvider(taskMonitor);
    const tasksView = vscode.window.createTreeView(TASKS_VIEW_ID, {
        treeDataProvider: tasksTree,
    });
    // VS Code gives no chance to warn when the window is about to close, so
    // the view says it while tasks run.
    showRunningTasks(tasksView, taskMonitor);
    taskMonitor.onDidChange(() => { showRunningTasks(tasksView, taskMonitor); });
    // Each task is a row of its connection's Actions in the panel, with
    // what it reported under it, and has a log file of its own that
    // outlives the window and goes when its row leaves the Tasks view.
    //
    // The logs are kept with the task list, which is the workspace's: in
    // its own storage, which no other window uses. A window without a
    // workspace has none, and shares the global storage with every other
    // such window, so it deletes only the logs of its own tasks.
    const taskLogs = new TaskLogs(path.join(
        (context.storageUri ?? context.globalStorageUri).fsPath, "task-logs"), log);
    const taskActions = new TaskActionLog(putAction, UI_BACKEND_SESSION, undefined, (taskId) => {
        return taskLogs.pathOf(taskId);
    });
    taskMonitor.onDidReport((report) => {
        taskActions.report(report);
        void taskLogs.report(report);
    });
    const listedTasks = (): string[] => {
        return taskMonitor.tasks.map((tracked) => {
            return tracked.state.task_id;
        });
    };
    if (context.storageUri !== undefined) {
        void taskLogs.sweep(listedTasks());
    }
    void taskLogs.prune(listedTasks());
    taskMonitor.onDidChange(() => { void taskLogs.prune(listedTasks()); });
    taskMonitor.openLog = (tracked): void => {
        const file = taskLogs.pathOf(tracked.state.task_id);
        void (async () => {
            try {
                const document = await vscode.workspace.openTextDocument(
                    vscode.Uri.file(file));
                await vscode.window.showTextDocument(document,
                    { preview: true });
            } catch {
                void vscode.window.showInformationMessage(
                    `No log was kept for ${tracked.state.title}.`);
            }
        })();
    };
    // Where a dialog starts a folder, and what reads a changed server again:
    // its tree and its completion. Shared by Dump and Load and by MSM.
    const workspaceFolder = (): string => {
        return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
            ?? os.homedir();
    };
    const refreshServer = (uri: string): void => {
        tree.refresh();
        languageServer.refreshCatalog(uri);
        schemasChanged.fire(uri);
    };
    /**
     * @param uri A connection.
     *
     * @returns What queries it and runs statements on it, on its UI
     *          session: as the table and schema editors do.
     */
    const uiSql = (uri: string): {
        query: (sql: string) => Promise<Array<Record<string, unknown>>>;
        execute: (sql: string) => Promise<void>;
    } => {
        const connectionId = async (): Promise<string> => {
            return await connections.connect(uri, UI_BACKEND_SESSION);
        };

        return {
            query: async (sql) => {
                return rowsOf(await (await connections.api()).executeSql(
                    await connectionId(), sql, { limit: 100000, offset: 0 }));
            },
            execute: async (sql) => {
                const result = await (await connections.api()).executeSql(
                    await connectionId(), sql);
                if (result.error !== undefined) {
                    throw new Error(result.error);
                }
            },
        };
    };
    const utilCommands = new UtilCommands({
        extensionUri: context.extensionUri,
        connect: async (uri) => {
            return await connections.connect(uri, UI_BACKEND_SESSION);
        },
        storedConnections: () => {
            return connections.listStoredConnections();
        },
        utilApi,
        monitor: taskMonitor,
        // What the task changed is new to completion too.
        refresh: refreshServer,
        defaultFolder: workspaceFolder,
        startFailed: (connection, title, call, error) => {
            taskActions.startFailed(connection, title, call, error);
        },
        showActions: (uri, atFailure) => {
            void resultView.showActions(uri, atFailure);
        },
        zipDumps: {
            get: () => {
                return context.workspaceState.get<boolean>(ZIP_DUMPS_KEY,
                    false);
            },
            set: (zip) => {
                void context.workspaceState.update(ZIP_DUMPS_KEY, zip);
            },
        },
        log,
    });
    context.subscriptions.push(taskOutput, taskMonitor, tasksTree, tasksView,
        ...utilCommands.register());

    // MariaDB Schema Management, from the Explorer's menu on folders: each
    // thing it does is an action of the Actions tab.
    const msmApi = (): Promise<IMsmApi> => {
        return serverApi(() => { return session.msmApi; });
    };

    // A project's diagrams are read and saved through msm; what changed
    // waits in the extension's storage until msm has it, so a VS Code
    // closed in between loses nothing.
    const diagramDrafts = new DiagramDrafts(path.join(
        context.globalStorageUri.fsPath, "diagramDrafts"));
    /**
     * Asks whether a diagram's changes in the viewer are kept over the
     * project's.
     *
     * @param message What happened.
     *
     * @returns Whether to keep them.
     */
    const askKeepMine = async (message: string): Promise<boolean> => {
        const keep = "Keep My Changes";
        const answer = await vscode.window.showWarningMessage(message,
            { modal: true }, keep, "Use the Project's");

        return answer === keep;
    };
    /** One source per project, so its msm calls run one at a time. */
    const projectSources = new Map<string, ProjectModelSource>();
    const projectDiagrams = (projectPath: string): ProjectModelSource => {
        let source = projectSources.get(projectPath);
        if (source === undefined) {
            source = new ProjectModelSource(projectPath, {
                msmApi,
                put: putAction,
                drafts: diagramDrafts,
                restObjects: async (path) => {
                    const section = await restDefinitionOf(path);

                    return section === undefined
                        ? [] : restObjectDefinitions(section.sql);
                },
                keepDraft: (diagram, when) => {
                    return askKeepMine(`The diagram ${diagram} has changes `
                        + `from ${when.toLocaleString()} that were not `
                        + "saved, and the project's diagram changed since.");
                },
                keepChanges: (diagram) => {
                    return askKeepMine(`The diagram ${diagram} was changed `
                        + "outside VS Code (by an agent, for example) while "
                        + "it had changes here that were not saved yet.");
                },
                diagramSaved: (path, document) => {
                    msmProjects.diagramSaved(path, document);
                },
                log,
            });
            projectSources.set(projectPath, source);
            projectWatchers.add(projectPath);
        }

        return source;
    };
    /**
     * Shows a project's snapshot made again: trees, details, its viewer.
     * The tree first: it drops the snapshot it keeps, which Object Details
     * reads a project's objects from.
     */
    const snapshotUpdated = async (projectPath: string): Promise<void> => {
        msmProjects.refreshProject(projectPath);
        objectDetails.refreshed();
        await ModelerPanel.reload(projectDiagrams(projectPath));
    };
    /**
     * @param projectPath A project folder.
     *
     * @returns What msm.get_project_information says of it, as the
     *          dialogs show it; read quietly, no action of its own.
     */
    const readProjectContext = async (
        projectPath: string,
    ): Promise<IMsmProjectContext> => {
        return projectContext(await (await msmApi())
            .projectInformation(projectPath), projectPath);
    };
    /**
     * Objects of another MSM project dropped on a project's diagram: as
     * objects of the schema the project references, linking the other
     * project first where it references no schema of that name and the
     * user agrees; the diagram's model is read again with the new
     * reference (msm makes the snapshot's referenced schemas again as the
     * settings change).
     *
     * @param projectPath The diagram's project.
     * @param from The other project's folder.
     * @param objects Its objects dropped.
     *
     * @returns The objects to place, as the referenced schema's; nothing
     *          where the user declined or the schemas are one.
     */
    const referencedObjectsOf = async (
        projectPath: string,
        from: string,
        objects: ISchemaObjectRef[],
    ): Promise<ISchemaObjectRef[] | undefined> => {
        // The other project's schema as listed, read where it is not.
        const [project, schema] = await Promise.all([
            readProjectContext(projectPath),
            msmProjects.projectAt(from).then(async (node) => {
                return node?.project.schemaName
                    ?? (await readProjectContext(from)).schemaName;
            }),
        ]);
        if (sameName(schema, project.schemaName)) {
            void vscode.window.showWarningMessage(`The MSM project `
                + `${path.basename(from)} is of the schema ${schema} too, `
                + "so its objects cannot be placed on this diagram as a "
                + "referenced schema's.");

            return undefined;
        }
        // Referenced already, linked or stored: drawn from that entry.
        let known = dependencyOf(project.dependencies, schema);
        if (known === undefined) {
            const link = "Add Referenced Schema";
            const { message, detail } = linkQuestion(objects, schema,
                path.basename(from), project.schemaName);
            if (await vscode.window.showInformationMessage(message,
                { modal: true, detail }, link) !== link) {
                return undefined;
            }
            // Read again: the list written is the one msm has now, not the
            // one read before the question (another drop or Edit MSM
            // Project may have changed it meanwhile).
            const now = await readProjectContext(projectPath);
            known = dependencyOf(now.dependencies, schema);
            if (known === undefined) {
                await msmCommands.linkProject(now, schema, from);
                await snapshotUpdated(projectPath);
            }
        }

        return objects.map((object) => {
            return { ...object, schema: known?.schema ?? schema };
        });
    };
    /**
     * @param projectPath A project folder.
     *
     * @returns Its snapshot, which msm makes first for a project that has
     *          none yet: a new one's first object is added against it.
     */
    const snapshotOrMake = async (
        projectPath: string,
    ): Promise<ISchemaDefinition | undefined> => {
        const kept = await msmProjects.snapshot(projectPath);
        if (kept !== undefined) {
            return kept;
        }
        await projectDiagrams(projectPath).updateSnapshot();
        await snapshotUpdated(projectPath);

        return await msmProjects.snapshot(projectPath);
    };
    /**
     * Reads again, in the other listed projects that link a schema to a
     * project, the entries msm no longer finds current, in each one's
     * queue, and shows those projects again where it wrote any. Their own
     * writes come back here through the watcher, so a project linked in
     * turn is followed too; msm writes nothing where every entry is
     * current, which ends it.
     *
     * @param projectPath A project whose script or snapshot changed.
     */
    const referencesChanged = async (projectPath: string): Promise<void> => {
        let linking: string[];
        try {
            linking = await msmProjects.linking(projectPath);
        } catch (error) {
            log(`Could not find the projects linking to ${projectPath}: `
                + errorText(error));

            return;
        }
        await Promise.all(linking.map(async (path) => {
            const written = await projectDiagrams(path)
                .updateReferencedSchemas().catch(() => {
                    // The source logged why, its rows say which entries
                    // are not current; the next change, or Refresh, tries
                    // again.
                    return false;
                });
            if (written) {
                await snapshotUpdated(path).catch((error: unknown) => {
                    log(`Could not show ${path} again: ${errorText(error)}`);
                });
            }
        }));
    };
    /**
     * Shows what changed in a project's files on disk: an agent's msm
     * call, a script saved in an editor or changed by a text editor, or
     * the extension's own write, which the source finds nothing new in.
     *
     * @param projectPath The project folder.
     * @param kind Which of its files changed.
     */
    const projectChangedOnDisk = async (
        projectPath: string,
        kind: ProjectFileKind,
    ): Promise<void> => {
        if (kind === "settings") {
            // Its version or MCP access, which its row shows.
            msmProjects.relist();

            return;
        }
        // The projects linking to it, whatever made the change.
        void referencesChanged(projectPath);
        try {
            const source = projectSources.get(projectPath);
            if (source === undefined) {
                // Nothing of it open, nothing to compare: the trees read it
                // again as drawn, after a script changed outside msm gets
                // its snapshot made again.
                const listing = await (await msmApi())
                    .listSchemaDiagrams(projectPath);
                // Checked again in the source's queue: a run of the same
                // project settled meanwhile may have made it already.
                if (listing.schemaDefinition?.current === false
                    && await projectDiagrams(projectPath)
                        .updateSnapshot(true)) {
                    await snapshotUpdated(projectPath);
                } else {
                    msmProjects.refreshProject(projectPath);
                    objectDetails.refreshed();
                }

                return;
            }
            // Before a save waiting writes over a diagram changed outside:
            // the user decides about those.
            const changes = await source.outsideChanges();
            if (changes.stale && await source.updateSnapshot(true)) {
                // Read again whole, Section 180 with it.
                await snapshotUpdated(projectPath);

                return;
            }
            if (changes.changed) {
                log(`The project ${projectPath} changed outside VS Code: `
                    + (changes.diagrams.length === 0 ? "its schema"
                        : `the diagrams ${changes.diagrams.join(", ")}`));
                msmProjects.refreshProject(projectPath);
                objectDetails.refreshed();
            }
            if (changes.reload) {
                await ModelerPanel.reload(source);
            } else {
                // Section 180 is not what the snapshot is made from: a save
                // may have changed its REST objects alone.
                await ModelerPanel.restChanged(source);
            }
        } catch (error) {
            // Not a notification for every write on disk: the schema row
            // says a snapshot is older than the script, the log why; the
            // next write, or Refresh, reads it again.
            log(`Could not follow the changes of '${projectPath}' on disk: `
                + errorText(error));
            msmProjects.refreshProject(projectPath);
        }
    };
    /**
     * @param projectPath A project folder.
     *
     * @returns The names of its diagrams, as msm lists them.
     */
    const diagramNamesOf = async (projectPath: string): Promise<string[]> => {
        return (await (await msmApi()).listSchemaDiagrams(projectPath))
            .diagrams.map((diagram) => { return diagram.name; });
    };
    const openProjectDiagram = (projectPath: string, name: string): void => {
        ModelerPanel.show(context.extensionUri, projectDiagrams(projectPath),
            name, modelerHost);
    };
    /**
     * Renames a project's diagram: through msm, then its kept view and an
     * open viewer follow.
     *
     * @param projectPath The project folder.
     * @param name The diagram's name.
     * @param newName Its new name.
     *
     * @returns Once renamed.
     */
    const renameProjectDiagram = async (projectPath: string, name: string,
        newName: string): Promise<void> => {
        const source = projectDiagrams(projectPath);
        await source.renameDiagram(name, newName);
        await diagramViews.rename(source.key, name, newName);
        msmProjects.refreshProject(projectPath);
        await ModelerPanel.renamed(source, name, newName);
    };
    /**
     * Opens the Diagram Setup editor: of a project's diagram, or for a new
     * one, which it creates and opens.
     *
     * @param projectPath The project folder.
     * @param diagram The diagram; left out for a new one.
     *
     * @returns Once the editor is open.
     */
    const openDiagramSetup = (
        projectPath: string,
        diagram?: string,
    ): Promise<void> => {
        const source = projectDiagrams(projectPath);

        return DiagramSetupPanel.show({ projectPath, diagram }, {
            extensionUri: context.extensionUri,
            log,
            read: async () => {
                const project = path.basename(projectPath);
                if (diagram === undefined) {
                    const taken = await diagramNamesOf(projectPath);

                    return { isNew: true, project, others: taken,
                        setup: newDiagramSetup(newDiagramName(taken)) };
                }
                const [taken, document] = await Promise.all([
                    diagramNamesOf(projectPath), source.readDiagram(diagram)]);
                if (document === undefined) {
                    throw new Error(`The project ${project} has no diagram `
                        + `${diagram}.`);
                }

                return {
                    isNew: false,
                    project,
                    others: taken.filter((name) => { return name !== diagram; }),
                    setup: setupOf(document),
                    extent: contentExtent(document),
                };
            },
            apply: async (setup, data) => {
                if (data.isNew) {
                    await msmTool("msm.edit_schema_diagram",
                        "Creating a schema diagram", async () => {
                            await (await msmApi()).createEmptySchemaDiagram(
                                projectPath, setup.name, createArgs(setup));
                        });
                    await diagramViews.forget(source.key, setup.name);
                    msmProjects.refresh();
                    openProjectDiagram(projectPath, setup.name);

                    return;
                }
                const changed = settingsDiffer(setup, data.setup);
                if (changed) {
                    // Before the rename, and for the viewer too, whose
                    // auto-store an older msm would save without them.
                    await (await msmApi()).checkDiagramSetup();
                }
                if (setup.name !== data.setup.name) {
                    await renameProjectDiagram(projectPath, data.setup.name,
                        setup.name);
                    // Renamed: an Apply tried again where the settings
                    // fail sets up the diagram under its new name.
                    data.setup = { ...data.setup, name: setup.name };
                }
                // Where the diagram's viewer is up, it takes the settings
                // as a change the user can undo; else msm sets them.
                if (changed
                    && !ModelerPanel.applySetup(source, setup.name, setup)) {
                    await source.setDiagramSettings(setup.name, setup);
                    msmProjects.refreshProject(projectPath);
                }
            },
        });
    };
    /**
     * Opens a diagram of a project: the one named, else one asked for where
     * the project has several.
     *
     * @param projectPath The project folder.
     * @param wanted The diagram's name, in any case; where the project has
     *               none of that name, the user is told and asked.
     */
    const pickProjectDiagram = async (
        projectPath: string,
        wanted?: string,
    ): Promise<void> => {
        const listing = await (await msmApi()).listSchemaDiagrams(
            projectPath);
        if (wanted !== undefined) {
            const name = diagramNamed(listing.diagrams.map((diagram) => {
                return diagram.name;
            }), wanted);
            if (name !== undefined) {
                openProjectDiagram(projectPath, name);

                return;
            }
            // With no diagrams at all, the message below says enough.
            if (listing.diagrams.length > 0) {
                void vscode.window.showWarningMessage(
                    `${path.basename(projectPath)} has no schema diagram `
                    + `named ${wanted}.`);
            }
        }
        if (listing.diagrams.length === 0) {
            const create = "New Schema Diagram...";
            void vscode.window.showInformationMessage(
                `${path.basename(projectPath)} has no schema diagrams yet.`,
                create).then((answer) => {
                if (answer === create) {
                    void vscode.commands.executeCommand(
                        MSM_DIAGRAM_COMMANDS.create, vscode.Uri.file(projectPath));
                }
            });

            return;
        }
        const picked = listing.diagrams.length === 1
            ? listing.diagrams[0]
            : (await vscode.window.showQuickPick(listing.diagrams.map(
                (diagram) => {
                    return {
                        label: diagram.name,
                        description: counted(diagram.figures, "figure"),
                        diagram,
                    };
                }), { title: "Open Schema Diagram" }))?.diagram;
        if (picked !== undefined) {
            openProjectDiagram(projectPath, picked.name);
        }
    };
    /**
     * Places tables, views and routines of a tree, and a project's REST
     * objects, on the diagram of their schema that is open, opening one of
     * a project's where none is.
     *
     * @param arg The row the command was run on.
     * @param selected Every row selected, where several are.
     */
    const addToDiagram = async (arg: unknown, selected: unknown):
        Promise<void> => {
        const rows = (Array.isArray(selected) && selected.length > 0
            ? selected : [arg]) as Array<MsmProjectsNode | ConnectionsNode>;
        const first = rows[0];
        if (first?.kind !== "object" && first?.kind !== "restObject") {
            return;
        }
        // A referenced schema's objects carry it (`schema`).
        const refs = rows.flatMap((row): DiagramObjectRef[] => {
            return row.kind === "object" ? [objectRefOf(row)]
                : row.kind === "restObject" ? [restObjectRefOf(row)] : [];
        });
        if ("projectPath" in first) {
            const source = projectDiagrams(first.projectPath);
            if (!ModelerPanel.place(source, refs)) {
                await pickProjectDiagram(first.projectPath);
                ModelerPanel.place(source, refs);
            }

            return;
        }
        if (!ModelerPanel.place(connectionDiagrams(first.uri, first.schema),
            refs)) {
            void vscode.window.showInformationMessage(
                `Open a diagram of ${first.schema} first: its objects are `
                + "placed on the diagram shown.");
        }
    };
    // The table editor: Edit Table on a table of either tree or of a
    // diagram. It runs mariadb-lsp itself, found as the language server is.
    let lspBinary: Promise<string | undefined> | undefined;
    const lspEdit = new LspEdit(() => {
        const found = lspBinary ?? locateLanguageServer(
            createNodeShellEnvironment(log),
            vscode.workspace.getConfiguration("mariadb.lsp")
                .get<string>("path", ""), log).then((location) => {
            // None found is looked for again next time: one may be
            // installed meanwhile.
            if (location === undefined) {
                lspBinary = undefined;
            }

            return location?.binaryPath;
        }, (error: unknown) => {
            // Nor is a lookup that failed kept.
            lspBinary = undefined;
            throw error;
        });
        lspBinary = found;

        return found;
    });
    /**
     * Refuses work on a project's development script as it is on disk
     * while an editor has unsaved changes on it.
     *
     * @param projectPath The project folder.
     *
     * @returns The script; undefined where the folder has none.
     */
    const refuseUnsavedScript = async (
        projectPath: string,
    ): Promise<string | undefined> => {
        const file = await developmentScript(projectPath);
        const open = vscode.workspace.textDocuments.find((document) => {
            return file !== undefined && document.uri.fsPath === file;
        });
        if (open?.isDirty === true) {
            throw new Error(`${path.basename(open.uri.fsPath)} has unsaved `
                + "changes. Save or revert them first.");
        }

        return file;
    };
    /**
     * @param projectPath A project folder.
     *
     * @returns The `source_hash` of its snapshot, which msm makes first
     *          for a project that has none: REST is changed against it.
     */
    const projectBaseHash = async (projectPath: string): Promise<string> => {
        const hash = (await snapshotOrMake(projectPath))?.source_hash;
        if (hash === undefined) {
            throw new Error(`The MSM project ${projectPath} has no schema `
                + "snapshot: run Update Schema Snapshot on its schema row "
                + "first.");
        }
        // msm writes the script on disk: an editor's unsaved changes on it
        // would be lost, and what the dialog was offered was read from disk.
        await refuseUnsavedScript(projectPath);

        return hash;
    };
    /**
     * Runs an msm tool, saying what a MariaDB Shell without it lacks.
     *
     * @param tool The tool.
     * @param doing What it is called for, for the message.
     * @param call The call.
     * @param otherwise How else it can be done, `, or ...`.
     *
     * @returns What it answered.
     */
    const msmTool = async <T>(tool: string, doing: string,
        call: () => Promise<T>, otherwise = ""): Promise<T> => {
        try {
            return await call();
        } catch (error) {
            if (isUnknownTool(error, tool)) {
                throw new Error(`${doing} needs a MariaDB Shell whose msm `
                    + `has ${tool}. Update the MariaDB Shell${otherwise}.`);
            }
            throw error;
        }
    };
    /** {@link msmTool} for msm's REST statements. */
    const restTool = <T>(call: () => Promise<T>): Promise<T> => {
        return msmTool("msm.set_schema_statements",
            "Changing the REST services of an MSM project",
            call, `, or edit MSM Section ${REST_SECTION} of the development `
            + "script");
    };
    /**
     * Has msm put REST statements a dialog saved into MSM Section 180 of a
     * project's development script, where it keeps them, as an action of
     * the Actions tab; the snapshot is made again with it, and the trees
     * and diagrams follow.
     *
     * @param projectPath The project folder.
     * @param statements One CREATE of a REST item each.
     * @param replaces The REST object a renamed one stands in for.
     *
     * @returns Once msm has written them.
     */
    const writeRestStatements = async (
        projectPath: string,
        statements: string[],
        replaces?: IObjectPlace,
    ): Promise<void> => {
        const said = describeRestSql(statements);
        const project = `the MSM project ${projectDiagrams(projectPath)
            .schemaTitle}`;
        const baseHash = await projectBaseHash(projectPath);
        await restTool(() => {
            return projectDiagrams(projectPath).setRestStatements(statements,
                baseHash, {
                    doing: `${said.doing.replace(/\u2026$/u, "")} in ${project}`,
                    done: `${said.done} in ${project}`,
                }, replaces === undefined ? undefined : {
                    kind: "object", service: replaces.servicePath,
                    schema: replaces.schemaPath, object: replaces.requestPath,
                });
        });
        await snapshotUpdated(projectPath);
    };
    /**
     * Has msm remove a REST item from a project's MSM Section 180, with
     * what is on it, as an action of the Actions tab.
     *
     * @param projectPath The project folder.
     * @param item The item.
     * @param statement Its DROP REST.
     *
     * @returns Once msm has removed it.
     */
    const dropRestItem = async (
        projectPath: string,
        item: IMsmRestItem,
        statement: string,
    ): Promise<void> => {
        const named = `${item.service}${item.schema ?? ""}${item.object ?? ""}`;
        const project = `the MSM project ${projectDiagrams(projectPath)
            .schemaTitle}`;
        const baseHash = await projectBaseHash(projectPath);
        const notes = await restTool(() => {
            return projectDiagrams(projectPath).dropRestObject(statement,
                baseHash, {
                doing: `Removing the REST ${item.kind} ${named} from ${project}`,
                done: `Removed the REST ${item.kind} ${named} from ${project}`,
            });
        });
        await snapshotUpdated(projectPath);
        for (const note of notes) {
            void vscode.window.showInformationMessage(note);
        }
    };
    projectRest = (projectPath) => {
        return projectRestSource({
            // A new project's first REST object may come before its first
            // snapshot.
            snapshot: () => { return snapshotOrMake(projectPath); },
            restSql: async () => {
                return (await restDefinitionOf(projectPath))?.sql ?? "";
            },
            write: (statements, replaces) => {
                return writeRestStatements(projectPath, statements, replaces);
            },
            drop: (item, statement) => {
                return dropRestItem(projectPath, item, statement);
            },
            dumpSdk: async (service, directory, options) => {
                // msm reads the script on disk: an SDK of what the editor
                // shows would differ from it.
                if (await refuseUnsavedScript(projectPath) === undefined) {
                    // A rebuild's folder may name a project moved or gone:
                    // no model source is made, and kept, for it.
                    throw new Error(`The MSM project ${projectPath} has no `
                        + "development script.");
                }
                const model = projectDiagrams(projectPath);
                const what = `the REST Client SDK of ${service} in the MSM `
                    + `project ${model.schemaTitle} to ${directory}`;
                await msmTool("msm.dump_rest_sdk",
                    "Writing the REST Client SDK of an MSM project", () => {
                        return model.dumpRestSdk(service, directory, options,
                            { doing: `Dumping ${what}`, done: `Dumped ${what}` });
                    });
            },
            // Read from disk, as the dialog's save refuses unsaved changes.
            restOutline: async (feature) => {
                if (!(await lspEdit.outlineFeatures()).includes(feature)) {
                    return undefined;
                }
                const file = await developmentScript(projectPath);
                if (file === undefined) {
                    throw new Error(`The MSM project ${projectPath} has no `
                        + "development script.");
                }

                return ((await lspEdit.outline(file)) as
                    { rest?: IOutlineRest } | null)?.rest ?? {};
            },
            // The script's save has the snapshot and the schema's rows
            // follow; what the dialog changed is the REST rows.
            // The script's save shows it on the diagram too (the project
            // watcher).
            saved: () => { msmProjects.refreshRest(projectPath); },
            failed: () => { void resultView.showActions(GENERAL_ACTIONS); },
        });
    };
    const onlineAlterStore = new OnlineAlterStore(context.workspaceState);
    /**
     * @param projectPath A project.
     * @param schema A schema it references.
     *
     * @returns That schema's entry in the project's snapshot.
     */
    const referencedSchema = async (projectPath: string,
        schema: string): Promise<IReferencedSchema | undefined> => {
        const definition = await msmProjects.snapshot(projectPath);

        return definition === undefined
            ? undefined : referencedSchemaOf(definition, schema);
    };
    /**
     * @param projectPath An MSM project.
     *
     * @returns Whether the binary msm edits it with moves kept columns.
     */
    const msmMovesColumns = async (projectPath: string): Promise<boolean> => {
        const info = await (await msmApi()).projectInformation(projectPath);

        return info.lspEditOps?.column_moves === true;
    };
    const tableSource = (target: TableEditorTarget): ITableSource => {
        if (target.kind === "project" && target.reference === true) {
            const { projectPath, schema } = target;

            return new ProjectTableSource(schema, target.table, {
                snapshot: () => { return msmProjects.snapshot(projectPath); },
                edit: async (edits, baseHash) => {
                    return (await projectDiagrams(projectPath)
                        .edit(edits, baseHash, [], schema)).notes;
                },
                scriptFile: async () => {
                    const entry = await referencedSchema(projectPath, schema);

                    return entry === undefined
                        ? undefined : referenceFile(projectPath, entry);
                },
                lsp: lspEdit,
                movesColumns: () => { return msmMovesColumns(projectPath); },
                reference: true,
            });
        }
        if (target.kind === "project") {
            const projectPath = target.projectPath;

            return new ProjectTableSource(target.schema, target.table, {
                // A new table may be the project's first object.
                snapshot: () => {
                    return target.table === "" ? snapshotOrMake(projectPath)
                        : msmProjects.snapshot(projectPath);
                },
                edit: async (edits, baseHash) => {
                    return (await projectDiagrams(projectPath)
                        .edit(edits, baseHash)).notes;
                },
                scriptFile: () => { return developmentScript(projectPath); },
                lsp: lspEdit,
                movesColumns: () => { return msmMovesColumns(projectPath); },
                onlineAlter: {
                    get: async (table) => {
                        return await (await msmApi()).getOnlineAlterSettings(
                            projectPath, table);
                    },
                    set: async (table, entry) => {
                        const api = await msmApi();
                        await api.setProjectSettings(projectPath, {
                            onlineAlter: await changedOnlineAlter(api,
                                projectPath, (setting) => {
                                    return withTable(setting, table, entry);
                                }),
                        });
                    },
                },
            });
        }
        const uri = target.connection;
        const live = (table: string): ILiveTable => {
            return { connection: uri, schema: target.schema, table };
        };
        const connectionId = async (): Promise<string> => {
            return await connections.connect(uri, UI_BACKEND_SESSION);
        };

        return new LiveTableSource(target.schema, target.table, {
            ...uiSql(uri),
            lsp: lspEdit,
            onlineAlter: {
                defaults: async () => {
                    return await (await msmApi()).onlineAlterDefaults();
                },
                get: (table) => { return onlineAlterStore.get(live(table)); },
                set: (table, entry) => {
                    return onlineAlterStore.set(live(table), entry);
                },
                rename: (table, name) => {
                    return onlineAlterStore.rename(live(table), name);
                },
                // A task of its own, in sessions msm opens: the Tasks view
                // shows its steps, and Cancel stops the running statement.
                run: async (table, spec, options, sql) => {
                    const started = await (await msmApi()).onlineAlterTable(
                        await connectionId(), target.schema, table, spec,
                        options);

                    return onlineAlterOutcome(await taskMonitor.follow(
                        started, {
                            title: `ALTER TABLE ${target.schema}.${table} `
                                + "online",
                            connection: uri,
                            call: `msm.online_alter_table(${target.schema}, `
                                + `${table}, ${spec})`,
                            sql: `${sql};`,
                            percent: true,
                        }));
                },
            },
        });
    };
    const editTable = (target: TableEditorTarget): void => {
        void TableEditorPanel.show(target, () => { return tableSource(target); },
            {
                extensionUri: context.extensionUri,
                log,
                changed: (changed, renamedFrom) => {
                    const place: SchemaObjectPlace = changed.kind === "project"
                        ? { projectPath: changed.projectPath }
                        : { connection: changed.connection,
                            schema: changed.schema };
                    if (renamedFrom !== undefined) {
                        objectDetails.renamed(place, { type: "table",
                            name: renamedFrom, ...changed.kind === "project"
                                && changed.reference === true
                                ? { schema: changed.schema } : {} },
                        changed.table);
                    }
                    if (changed.kind === "project") {
                        void snapshotUpdated(changed.projectPath);
                    } else {
                        refreshServer(changed.connection);
                        objectDetails.refreshed();
                        void ModelerPanel.reload(connectionDiagrams(
                            changed.connection, changed.schema));
                    }
                },
                viewData: (shown) => {
                    if (shown.kind === "connection") {
                        void editors.selectRows(shown.connection, shown.schema,
                            shown.table);
                    }
                },
            }).catch((error: unknown) => {
            reportError(log, error, "open the table editor");
        });
    };
    /**
     * Opens the table editor on a table of a schema a project references:
     * a stored reference's in its file; a linked project's in that
     * project, added to the MSM Projects view where it is not listed.
     *
     * @param projectPath The project.
     * @param schema The schema it references.
     * @param table A table of it.
     */
    const editReferencedTable = (projectPath: string, schema: string,
        table: string): void => {
        void guard(log, async () => {
            const entry = requireReferencedSchema(
                await referencedSchema(projectPath, schema), projectPath,
                schema);
            const linked = linkedProjectPath(projectPath, entry);
            if (linked === undefined) {
                editTable({ kind: "project", projectPath, schema: entry.name,
                    table, reference: true });

                return;
            }
            if (await msmProjects.projectAt(linked) === undefined) {
                const refused = await notAProject(linked);
                if (refused !== undefined) {
                    throw new Error(refused);
                }
                await msmCommands.addToProjects(linked);
            }
            editTable({ kind: "project", projectPath: linked,
                schema: entry.name, table });
        });
    };
    // Open Definition and Show in Diagram on the MSM Projects rows, and
    // a double-click on them.
    const projectNavigation = new ProjectNavigation({
        outline: (file) => { return lspEdit.outline(file); },
        developmentScript,
        referencedSchema,
        openDiagram: openProjectDiagram,
        showInDiagram: (projectPath, diagram, itemId) => {
            openProjectDiagram(projectPath, diagram);
            ModelerPanel.reveal(projectDiagrams(projectPath), diagram, itemId);
        },
        log,
    });
    context.subscriptions.push(...projectNavigation.register(),
        // A row that can be expanded has no click command, or a click
        // would not expand it: its double-click is the two expands it
        // makes.
        msmProjectsView.onDidExpandElement((event) => {
            void projectNavigation.toggled(event.element);
        }),
        msmProjectsView.onDidCollapseElement((event) => {
            void projectNavigation.toggled(event.element);
        }));
    // Add Table... and the other kinds' Add on a project's group rows.
    context.subscriptions.push(...new SchemaObjectCommands({
        msmApi,
        snapshot: snapshotOrMake,
        addObject: async (projectPath, statement, expect, baseHash) => {
            const [added] = await msmTool("msm.set_schema_statements",
                "Adding schema objects to an MSM project", () => {
                    return projectDiagrams(projectPath).setSchemaStatements(
                        [statement], baseHash, [expect]);
                });
            if (added === undefined) {
                throw new Error(`msm did not say where it added the `
                    + `${expect.kind} ${expect.name}.`);
            }

            return added;
        },
        dropObject: async (projectPath, kind, name) => {
            const baseHash = await projectBaseHash(projectPath);

            return msmTool("msm.set_schema_statements",
                "Deleting schema objects of an MSM project", () => {
                    return projectDiagrams(projectPath).dropSchemaObject(kind,
                        name, baseHash);
                });
        },
        newTable: (projectPath, schema) => {
            editTable({ kind: "project", projectPath, schema, table: "" });
        },
        snapshotUpdated,
        templates: new ObjectTemplates(path.join(
            context.globalStorageUri.fsPath, "msm-object-templates")),
        log,
    }).register());
    // New <Object> on the Connections view's group rows and Create View
    // from Statement: a form in the panel, then msm's script in an editor.
    // The templates are msm's and the user's own, listed in the Object
    // Templates view below Tasks.
    const scriptTemplates = new ScriptTemplateStore(path.join(
        context.globalStorageUri.fsPath, "object-script-templates"));
    const builtInScriptTemplates = new BuiltInTemplates(async () => {
        return msmTool("msm.get_object_script_templates",
            "Starting a schema object from a template", async () => {
                return (await msmApi()).getObjectScriptTemplates();
            });
    });
    const objectTemplatesHost = { store: scriptTemplates,
        builtIns: builtInScriptTemplates,
        resolveIcon: createIconResolver(context.extensionUri), log };
    const objectTemplatesTree = new ObjectTemplatesTreeProvider(
        objectTemplatesHost);
    context.subscriptions.push(
        vscode.window.createTreeView(OBJECT_TEMPLATES_VIEW_ID, {
            treeDataProvider: objectTemplatesTree,
        }),
        ...new ObjectTemplateCommands(objectTemplatesHost,
            objectTemplatesTree).register(),
        ...new ObjectScriptCommands({
            openForm: (form, submit) => {
                return resultView.openForm(form, submit);
            },
            store: scriptTemplates,
            builtIns: builtInScriptTemplates,
            getObjectScript: (request) => {
                return msmTool("msm.get_object_script",
                    "Starting a schema object from a template", async () => {
                        return (await msmApi()).getObjectScript(request);
                    });
            },
            query: (uri, sql) => { return uiSql(uri).query(sql); },
            userSchemas: async (uri) => {
                const connectionId = await connections.connect(uri,
                    UI_BACKEND_SESSION);
                const schemas = await (await connections.api()).listSchemas(
                    connectionId, { includeSystemSchemas: false });

                return schemas.map((schema) => { return schema.schema_name; });
            },
            connectionFor: (document) => {
                return editors.connectionFor(document);
            },
            ansiQuotesFor: (document) => {
                return editors.ansiQuotesFor(document);
            },
            currentSchema: (uri) => { return currentSchemas.of(uri); },
            openEditor: async (uri, script) => {
                await editors.openSqlEditor(uri, script);
            },
            memento: context.globalState,
            log,
        }).register());
    modelerHost.editRestObject = (target, object) => {
        if (target.kind !== "project") {
            return;
        }
        mrsCommands.editProjectRestObject(target.projectPath, object.service,
            object.schema, object.object).catch((error: unknown) => {
            reportError(log, error, "open the REST Object dialog");
        });
    };
    modelerHost.diagramSetup = (target) => {
        if (target.kind === "project") {
            openDiagramSetup(target.projectPath, target.diagram)
                .catch((error: unknown) => {
                    reportError(log, error, "open the Diagram Setup");
                });
        }
    };
    modelerHost.editTable = (target, table) => {
        editTable(target.kind === "project"
            ? { kind: "project", projectPath: target.projectPath,
                schema: projectDiagrams(target.projectPath).schemaTitle,
                table }
            : { kind: "connection", connection: target.connection,
                schema: target.schema, table });
    };
    /**
     * @param target What a viewer showed before a restart.
     *
     * @returns Where its model comes from now.
     */
    const sourceOf = (target: ModelerTarget): IModelSource => {
        return target.kind === "project"
            ? projectDiagrams(target.projectPath)
            : connectionDiagrams(target.connection, target.schema);
    };
    context.subscriptions.push(
        // A diagram viewer open when VS Code closed comes back with it,
        // with the changes that were not saved yet.
        vscode.window.registerWebviewPanelSerializer(MODELER_VIEW_TYPE, {
            deserializeWebviewPanel: (panel, state: unknown) => {
                const target = (state as { target?: ModelerTarget } | undefined)
                    ?.target;
                if (target === undefined) {
                    panel.dispose();

                    return Promise.resolve();
                }
                ModelerPanel.revive(context.extensionUri, panel,
                    sourceOf(target), target.diagram, modelerHost);

                return Promise.resolve();
            },
        }),
        vscode.commands.registerCommand(MSM_DIAGRAM_COMMANDS.open,
            async (arg?: unknown) => {
                try {
                    const node = arg as MsmProjectsNode | undefined;
                    if (node?.kind === "diagram") {
                        openProjectDiagram(node.projectPath, node.name);

                        return;
                    }
                    const projectPath = await projectPathOrPick(arg,
                        "Open Schema Diagram of an MSM Project");
                    if (projectPath !== undefined) {
                        await pickProjectDiagram(projectPath);
                    }
                } catch (error) {
                    reportError(log, error, "open the schema diagram");
                }
            }),
        vscode.commands.registerCommand(MSM_DIAGRAM_COMMANDS.create,
            async (arg?: unknown) => {
                try {
                    const projectPath = await projectPathOrPick(arg,
                        "New Schema Diagram in an MSM Project");
                    if (projectPath !== undefined) {
                        await openDiagramSetup(projectPath);
                    }
                } catch (error) {
                    reportError(log, error, "create the schema diagram");
                }
            }),
        vscode.commands.registerCommand(MSM_DIAGRAM_COMMANDS.setup,
            async (node?: IMsmDiagramNode) => {
                if (node?.kind !== "diagram") {
                    return;
                }
                try {
                    await openDiagramSetup(node.projectPath, node.name);
                } catch (error) {
                    reportError(log, error, "open the Diagram Setup");
                }
            }),
        // Remove Referenced Schema...: what goes with it listed upfront,
        // then the project shown again without it.
        vscode.commands.registerCommand(MSM_REMOVE_REFERENCE_COMMAND,
            async (node?: MsmProjectsNode) => {
                if (node?.kind !== "schema" || node.referenced === undefined) {
                    return;
                }
                const { projectPath, schema } = node;
                try {
                    if (await msmCommands.removeReference(
                        await readProjectContext(projectPath), schema)) {
                        projectDiffs.clear(projectPath, schema);
                        await snapshotUpdated(projectPath);
                    }
                } catch (error) {
                    reportError(log, error, "remove the referenced schema");
                }
            }),
        vscode.commands.registerCommand(MSM_SCHEMA_COMMANDS.rename,
            async (node?: MsmProjectsNode) => {
                const projectPath = projectPathOf(node);
                if (projectPath === undefined) {
                    return;
                }
                try {
                    const listed = (await msmProjects.projectAt(projectPath))
                        ?.project;
                    const schema = node?.kind === "schema" ? node.schema
                        : listed?.schemaName
                            ?? schemaNameOfFolder(path.basename(projectPath));
                    // The folders whose snapshot updates were cancelled:
                    // those msm did not write (a failed rename, a linking
                    // project that could not follow) are looked at again.
                    const cancelled = new Set<string>();
                    await renameSchema({ projectPath, schema,
                        lastReleasedVersion: listed?.lastReleasedVersion }, {
                        api: await msmApi(),
                        askName: async (current) => {
                            return await vscode.window.showInputBox({
                                title: "Rename Schema",
                                prompt: `The new name of the schema ${current}`,
                                value: current,
                                validateInput: (value) => {
                                    return value.trim() === ""
                                        ? "The schema needs a name." : undefined;
                                },
                            });
                        },
                        confirm: async (message, detail) => {
                            const rename = "Rename";

                            return await vscode.window.showWarningMessage(
                                message, { modal: true, detail },
                                rename) === rename;
                        },
                        refuse: (message) => {
                            void vscode.window.showErrorMessage(message);
                        },
                        warn: (message) => {
                            void vscode.window.showWarningMessage(message);
                        },
                        closeEditors: async (folder) => {
                            const places = await closeEditorsIn(folder);
                            // Its scripts' saves would make the snapshot
                            // again under msm: in the renamed project's
                            // folder, about to move, or in a linking
                            // project's, about to change. msm's own writes
                            // set the watcher off again.
                            projectWatchers.cancel(folder);
                            cancelled.add(folder);

                            return places;
                        },
                        openEditors: openEditorsAt,
                        closeViewer: (folder) => {
                            return ModelerPanel.close(projectDiagrams(folder));
                        },
                        asAction: (renaming, work) => {
                            return msmAction(actionHost, renameWords(renaming),
                                msmCall("msm.rename_schema",
                                    msmToolArgs.renameSchema(
                                        renaming.projectPath, renaming.newName,
                                        false)), work, renameSummary);
                        },
                        moved: async (from, to) => {
                            projectSources.delete(from);
                            projectWatchers.remove(from);
                            await diagramViews.moveSource(
                                projectSourceKey(from), projectSourceKey(to));
                            await msmProjects.projectMoved(from, to);
                        },
                        openDiagram: openProjectDiagram,
                    }).finally(() => {
                        // A folder msm moved away is gone; the others are
                        // compared with what was last read, so one msm
                        // wrote is not made again.
                        for (const folder of cancelled) {
                            if (fs.existsSync(folder)) {
                                projectWatchers.run(folder, "script");
                            }
                        }
                    });
                } catch (error) {
                    reportError(log, error, isUnsupportedShell(error)
                        ? "rename the schema: update the MariaDB Shell, "
                            + "whose msm has no msm.rename_schema"
                        : "rename the schema");
                }
            }),
        vscode.commands.registerCommand(MSM_DIAGRAM_COMMANDS.rename,
            async (node?: IMsmDiagramNode) => {
                if (node?.kind !== "diagram") {
                    return;
                }
                const { projectPath, name } = node;
                try {
                    // A case-only rename of itself is one.
                    const others = (await diagramNamesOf(projectPath))
                        .filter((other) => { return other !== name; });
                    const newName = (await vscode.window.showInputBox({
                        title: "Rename Schema Diagram",
                        prompt: `The new name of the diagram ${name} in `
                            + `${path.basename(projectPath)}`,
                        value: name,
                        validateInput: (value) => {
                            return diagramNameProblem(others, value);
                        },
                    }))?.trim();
                    if (newName === undefined || newName === name) {
                        return;
                    }
                    await renameProjectDiagram(projectPath, name, newName);
                } catch (error) {
                    reportError(log, error, "rename the schema diagram");
                }
            }),
        vscode.commands.registerCommand(MSM_DIAGRAM_COMMANDS.layout,
            async (node?: IMsmDiagramNode) => {
                if (node?.kind !== "diagram") {
                    return;
                }
                const { projectPath, name } = node;
                if (await layOutDiagram(projectDiagrams(projectPath), name,
                    log)) {
                    // Its figure count may grow: connections are added.
                    msmProjects.refreshProject(projectPath);
                }
            }),
        vscode.commands.registerCommand(MSM_DIAGRAM_COMMANDS.remove,
            async (node?: IMsmDiagramNode) => {
                if (node?.kind !== "diagram") {
                    return;
                }
                const { projectPath, name } = node;
                // Modal: msm keeps no copy, and there is no undo.
                const confirmed = await vscode.window.showWarningMessage(
                    `Delete the schema diagram '${name}'?`,
                    { modal: true, detail: "It is removed from the project "
                        + `${path.basename(projectPath)}. The tables and `
                        + "other objects it shows stay in the schema." },
                    "Delete",
                );
                if (confirmed !== "Delete") {
                    return;
                }
                try {
                    const source = projectDiagrams(projectPath);
                    await source.removeDiagram(name);
                    await diagramViews.forget(source.key, name);
                    msmProjects.refreshProject(projectPath);
                    await ModelerPanel.removed(source, name);
                } catch (error) {
                    reportError(log, error, "delete the schema diagram");
                }
            }),
        vscode.commands.registerCommand(MSM_SCHEMA_COMMANDS.updateSnapshot,
            async (arg?: unknown) => {
                const projectPath = projectPathOf(arg);
                if (projectPath === undefined) {
                    return;
                }
                try {
                    await vscode.window.withProgress({
                        location: { viewId: MSM_PROJECTS_VIEW_ID },
                    }, async () => {
                        await projectDiagrams(projectPath).updateSnapshot();
                    });
                    await snapshotUpdated(projectPath);
                } catch (error) {
                    reportError(log, error, "update the schema snapshot");
                }
            }),
        // A script saved in an editor is a change on disk like any other;
        // said here too for a project not followed yet (opened from the
        // Explorer), which is followed from now on. The watcher's report of
        // the same write settles with it.
        vscode.workspace.onDidSaveTextDocument((document) => {
            const projectPath = projectOfScriptFile(document.uri.fsPath);
            if (projectPath !== undefined) {
                projectWatchers.run(projectPath, "script");
            }
        }),
        vscode.commands.registerCommand(ADD_TO_DIAGRAM_COMMAND,
            async (arg?: unknown, selected?: unknown) => {
                try {
                    await addToDiagram(arg, selected);
                } catch (error) {
                    reportError(log, error, "add the objects to the diagram");
                }
            }),
        vscode.commands.registerCommand("mariadb.editTable",
            (node?: MsmProjectsNode | ConnectionsNode) => {
                if (node?.kind !== "object" || node.objectType !== "table") {
                    return;
                }
                if ("projectPath" in node && node.reference !== undefined) {
                    editReferencedTable(node.projectPath, node.reference,
                        node.name);

                    return;
                }
                editTable("projectPath" in node
                    ? { kind: "project", projectPath: node.projectPath,
                        schema: node.schema, table: node.name }
                    : { kind: "connection", connection: node.uri,
                        schema: node.schema, table: node.name });
            }),
    );
    const msmCommands = new MsmCommands({
        extensionUri: context.extensionUri,
        msmApi,
        connect: (uri, session) => {
            return connections.connect(uri, session);
        },
        disconnect: (uri, session) => {
            return connections.disconnect(uri, session);
        },
        storedConnections: () => {
            return connections.listStoredConnections();
        },
        defaultConnection: () => { return connections.defaultConnection; },
        defaultFolder: workspaceFolder,
        ...actionHost,
        // A deployed schema is new to the tree and to completion.
        refresh: refreshServer,
        // The schema's first diagram on the server, its deployment's diff
        // shown: the server's diagrams are the ones deployed.
        openDrift: async (uri, schema) => {
            const names = await diagrams.listDiagrams(uri, schema);
            if (names.length === 0) {
                void vscode.window.showInformationMessage(`${schema} has no `
                    + "diagram on the server to show the differences on.");

                return;
            }
            const source = connectionDiagrams(uri, schema);
            ModelerPanel.show(context.extensionUri, source, names[0],
                modelerHost);
            ModelerPanel.compareDeployment(source);
        },
        projectsChanged: () => { msmProjects.refresh(); },
        projectRemoved: (projectPath) => {
            const removed = projectSourceKey(projectPath);
            void diagramViews.forgetSources((key) => {
                return key === removed;
            });
        },
        projectFolders: () => { return msmProjects.folders(); },
        listedProject: async (projectPath) => {
            return (await msmProjects.projectAt(projectPath))?.project;
        },
        revealProject: async (projectPath) => {
            const node = await msmProjects.projectAt(projectPath);
            if (node !== undefined) {
                await msmProjectsView.reveal(node, { select: true });
            }
        },
        // New MSM Project from Schema's import, a task of the Tasks view.
        followTask: (started, options) => {
            return taskMonitor.follow(started, options);
        },
        startFailed: (connection, title, call, error) => {
            taskActions.startFailed(connection, title, call, error);
        },
        log,
    });
    // MSM extensions: one listing per server start offers the puzzle
    // piece on the rows and figures whose kind some extension targets.
    const msmExtensions = new MsmExtensions({
        extensionUri: context.extensionUri,
        msmApi,
        projectPaths: async () => {
            return (await msmProjects.projects()).filter((node) => {
                return node.project.exists;
            }).map((node) => { return node.project.projectPath; });
        },
        snapshot: (projectPath) => { return msmProjects.snapshot(projectPath); },
        written: snapshotUpdated,
        setContext: (key, value) => {
            return vscode.commands.executeCommand("setContext", key, value);
        },
        ...actionHost,
        log,
    });
    modelerHost.extensionTargets = () => { return msmExtensions.targets; };
    modelerHost.runExtension = (target, item) => {
        if (target.kind === "project") {
            void msmExtensions.run({ projectPath: target.projectPath, item });
        }
    };
    const extensionsFollow = (phase: string): void => {
        if (phase === "ready") {
            void msmExtensions.refresh();
        } else if (phase === "stopped" || phase === "failed") {
            msmExtensions.stopped();
        }
    };
    starter.onDidChangePhase(extensionsFollow);
    extensionsFollow(starter.phase);
    context.subscriptions.push(msmExtensions, ...msmExtensions.register(),
        msmExtensions.onDidChangeTargets((targets) => {
            ModelerPanel.extensionTargetsChanged(targets);
            // The Overview's project tiles offer what the rows offer.
            projectsChanged.fire();
        }),
        msmProjects.onDidChangeTreeData(() => {
            msmExtensions.projectsChanged();
        }));
    context.subscriptions.push(...msmCommands.register(),
        ...registerMsmProjectsCommands(msmProjects, log),
        // Stored references read from a server.
        ...new ReferenceImport({
            msmApi,
            connections: storedConnections,
            connect: (uri) => {
                return connections.connect(uri, UI_BACKEND_SESSION);
            },
            schemas: async (connectionId) => {
                return (await (await connections.api()).listSchemas(
                    connectionId, { includeSystemSchemas: false }))
                    .map((schema) => { return schema.schema_name; });
            },
            referencedSchemas: async (projectPath) => {
                const definition = await msmProjects.snapshot(projectPath);

                return definition === undefined ? []
                    : referencedSchemasOf(definition);
            },
            ...actionHost,
            imported: snapshotUpdated,
            log,
        }).register(),
        ...new SchemaCompare({
            msmApi,
            connections: storedConnections,
            // On the Diagram session, as a diagram's Diff bar compares.
            connect: (uri) => {
                return connections.connect(uri, DIAGRAM_SESSION);
            },
            sourceKey: projectSourceKey,
            state: context.workspaceState,
            diffs: projectDiffs,
            log,
        }).register(),
        // The links an agent writes to show an MSM project it made (see
        // msmLinks.ts). Registered before activate returns: Theia looks
        // for the handler right after activating for a link.
        vscode.window.registerUriHandler(new MsmLinkHandler({
            addToProjects: (projectPath) => {
                return msmCommands.addToProjects(projectPath);
            },
            openDiagram: pickProjectDiagram,
            warn: (message) => {
                void vscode.window.showWarningMessage(message);
            },
            log,
        })));

    context.subscriptions.push(
        // Draws a connection's color on its row (see connectionColors.ts).
        vscode.window.registerFileDecorationProvider(
            new ConnectionColorDecorations()),
        // Grays out the vendors not configured (see vendorsTreeProvider.ts).
        vscode.window.registerFileDecorationProvider(new VendorDecorations()),
        // Marks the MSM Projects view's rows with a diff, as git's.
        vscode.window.registerFileDecorationProvider(projectDiffs),
        vendorsView,
        msmProjects,
        msmProjectsView,
        tree,
        sandboxes,
        sandboxesView,
        deployments,
        deploymentsView,
        editors,
        statementDots,
        { dispose: stopFollowingSqlModes },
        sqlModes,
        resultView,
        connectionsView,
        // Grid values opened in editors, as files of their own scheme.
        vscode.workspace.registerFileSystemProvider(
            VALUE_SCHEME,
            resultView.valueDocuments,
            { isCaseSensitive: true },
        ),
        vscode.window.registerWebviewViewProvider(
            RESULT_VIEW_ID,
            resultView,
            // The grid's pending edits must survive the panel being
            // hidden, which happens whenever another panel tab is picked.
            { webviewOptions: { retainContextWhenHidden: true } },
        ),
    );

    // The setting can be changed in the settings editor as well as from
    // the tree, and the tree has to follow either way.
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration("mariadb.defaultConnection")) {
                tree.refresh();
                editors.updateStatusBar();
            }

            if (event.affectsConfiguration(
                "mariadb.resultSet.showColumnDataTypes")) {
                void resultView.settingsChanged();
            }

            if (event.affectsConfiguration("mariadb.keybindings")) {
                void applyKeybindings();
            }

            // Lists the open schemas and folders again in the new size.
            if (event.affectsConfiguration("mariadb.connections.schemaPageSize")
                || event.affectsConfiguration(
                    "mariadb.connections.objectPageSize")) {
                tree.refresh();
            }

            // Both the twistie on a closed connection and the Connect
            // button follow the mode, so the tree and the menus have to
            // be told when it changes.
            if (event.affectsConfiguration(
                "mariadb.connections.connectMode")) {
                void publishConnectMode();
                tree.refresh();
            }

            // Files that have not been switched by hand follow the
            // setting, so the toolbar button has to catch up.
            if (event.affectsConfiguration("mariadb.execute.stopOnError")) {
                editors.updateStatusBar();
            }
        }),
    );

    // The contributed keybindings are gated on context keys, which is how
    // the chosen chords reach them.
    void applyKeybindings();
    void publishConnectMode();

    /**
     * The folder the Connections view's selection is in: a folder row is
     * its own, any other row its connection's, and several rows share the
     * deepest folder they are all in.
     *
     * @returns The folder, or undefined when nothing is selected.
     */
    const selectedFolder = async (): Promise<string | undefined> => {
        const rows = connectionsView.selection;
        if (rows.length === 0) {
            return undefined;
        }

        const folders: string[] = [];
        for (const row of rows) {
            if (row.kind === "folder" || row.kind === "connection") {
                folders.push(folderOf(row) ?? ROOT_FOLDER);
                continue;
            }

            // A schema or object under a connection: that connection's. The
            // list is cached, and was read to draw the row at all.
            const stored = await connections.listStoredConnections();
            folders.push(stored.find((connection) => {
                return connection.uri === row.uri;
            })?.path ?? ROOT_FOLDER);
        }

        return commonFolder(folders);
    };

    // What the connection editor needs of the extension, whether it is
    // opened on a new connection or an existing one.
    const connectionEditorHost = {
        api: () => { return connections.api(); },
        listStored: () => {
            return connections.listStoredConnections();
        },
        onSaved: () => { tree.refresh(); },
        log,
    };

    /**
     * Opens the editor on a new connection.
     *
     * @param folder The folder it starts in; undefined for the top level.
     *
     * @returns Nothing.
     */
    const addConnectionIn = (folder: string | undefined): void => {
        ConnectionEditorPanel.show(
            context.extensionUri,
            connectionEditorHost,
            undefined,
            folder,
        );
    };

    // The overview shows what the Connections view does, so it lists
    // again whenever the whole view is redrawn - a row's own redraw, a
    // folder opening or a connection connecting, changes nothing it shows -
    // and when the default connection changes, which redraws nothing.
    const overviewChanged = new vscode.EventEmitter<void>();
    const projectsChanged = new vscode.EventEmitter<void>();
    const greetingChanged = new vscode.EventEmitter<void>();
    const collapsedChanged = new vscode.EventEmitter<void>();
    context.subscriptions.push(
        overviewChanged,
        projectsChanged,
        greetingChanged,
        collapsedChanged,
        tree.onDidChangeTreeData((node) => {
            if (node === undefined) {
                overviewChanged.fire();
            }
        }),
        // The MSM projects alike: only the whole view's redraw is news.
        msmProjects.onDidChangeTreeData((node) => {
            if (node === undefined) {
                projectsChanged.fire();
            }
        }),
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration("mariadb.defaultConnection")) {
                overviewChanged.fire();
            }
            if (event.affectsConfiguration("mariadb.overview.showGreeting")) {
                greetingChanged.fire();
            }
        }),
    );

    /**
     * @param ref A connection the overview names.
     *
     * @returns Its node, as the Connections view's commands take it.
     *          Rejects where it is no longer configured.
     */
    const overviewNode = async (
        ref: IOverviewConnectionRef,
    ): Promise<IConnectionNode> => {
        const stored = (await connections.listStoredConnections())
            .find((connection) => {
                return connection.uri === ref.uri
                    && connection.kind === ref.kind;
            });
        if (stored === undefined) {
            throw new Error(`The connection '${ref.uri}' is gone.`);
        }

        return connectionNodeOf(stored, connections, connectOnOpen());
    };

    // The titles the view's menus show the extension's commands under:
    // the manifest's own, so the overview's menus read the same.
    const commandTitles = new Map<string, string>(
        ((context.extension?.packageJSON as {
            contributes?: { commands?: Array<{ command: string; title: string }> };
        } | undefined)?.contributes?.commands ?? []).map((entry) => {
            return [entry.command, entry.title];
        }));
    const commandTitle = (command: string): string => {
        return commandTitles.get(command) ?? command;
    };

    /**
     * Opens the schema editor: on a schema of a connection, or on a new
     * one. It reads and runs on the connection's UI session, as the table
     * editor does.
     *
     * @param uri The connection.
     * @param schema The schema to edit; left out, a new one.
     */
    const editSchema = (uri: string, schema?: string): void => {
        const { query, execute } = uiSql(uri);
        void guard(log, async () => {
            await SchemaEditorPanel.show({ connection: uri, schema }, {
                extensionUri: context.extensionUri,
                log,
                read: async () => { return await readSchema(query, schema); },
                execute,
                // Completion reads again only the schema the script
                // changed.
                applied: (sql) => {
                    tree.refreshConnection(uri);
                    languageServer.refreshCatalog(uri, { sql });
                    objectDetails.refreshed();
                    schemasChanged.fire(uri);
                },
            });
        });
    };

    // The Database Instance page reads the server on the UI session, so
    // it neither waits behind an editor's run nor shows in its actions.
    const instanceReader = new SqlInstanceReader(async (ref, sql) => {
        // Quiet: a server that is down fills no Actions tab with failures.
        const connectionId = await connections.connect(ref.uri,
            UI_BACKEND_SESSION, { quiet: true });
        return rowsOf(await (await connections.api()).executeSql(
            connectionId, sql));
    });
    // The page's Schemas section lists as the Connections view does: a
    // page at a time, its system schemas hidden where the view hides them.
    const instanceCatalog: IInstanceCatalog = {
        listSchemas: async (ref, options) => {
            const connectionId = await connections.connect(ref.uri,
                UI_BACKEND_SESSION, { quiet: true });
            const schemas = await (await connections.api()).listSchemas(
                connectionId, { ...options,
                    includeSystemSchemas: !systemSchemas.hides(ref.uri) });

            return schemas.map((schema) => {
                return { name: schema.schema_name,
                    system: isSystemSchemaType(schema.schema_type) };
            });
        },
        listObjects: async (ref, schema, type, options) => {
            const connectionId = await connections.connect(ref.uri,
                UI_BACKEND_SESSION, { quiet: true });
            const objects = await (await connections.api()).listObjects(
                connectionId, schema, type, options);

            return objects.map((object) => { return object.name; });
        },
        showObject: (ref, schema, type, name) => {
            const place = { connection: ref.uri, schema };
            objectDetails.show(place, { type, name });
            objectDetails.reveal(place);
        },
        objectAction: (ref, schema, name, action) => {
            runObjectAction(action, { connection: ref.uri, schema }, schema,
                name);
        },
        editSchema: (ref, schema) => { editSchema(ref.uri, schema); },
        onDidChangeSchemas: (ref, listener) => {
            return schemasChanged.event((uri) => {
                if (withDefaultScheme(uri) === withDefaultScheme(ref.uri)) {
                    listener();
                }
            });
        },
        // The User Accounts section pages as the schemas do.
        pageSizes: { schemas: schemaPageSize, objects: objectPageSize,
            accounts: schemaPageSize },
    };
    // A connection's live status is polled from when its page opens until
    // the tabs that opened it close, or the stop on its tile.
    // The tiles mark the connections polled: a change relists them.
    // The poll reads on its own account: it leaves a connection that was
    // disconnected alone rather than open it again every interval.
    const instanceMonitors = new InstanceMonitors({
        readStatus: async (ref) => {
            if (connections.wasDisconnected(ref.uri)) {
                throw new Error(`${ref.uri} was disconnected`);
            }

            return await instanceReader.readStatus(ref);
        },
    });
    context.subscriptions.push(
        instanceMonitors.onDidChange(() => { overviewChanged.fire(); }),
        { dispose: () => { instanceMonitors.dispose(); } });

    // An MSM project's page reads the project as its dialogs do, without
    // an action of its own, and its schemas from the snapshot the MSM
    // Projects view keeps.
    const projectPageServices: IProjectPageServices = {
        readProject: readProjectContext,
        snapshot: (projectPath) => { return msmProjects.snapshot(projectPath); },
        onDidChangeProjects: (listener) => {
            return msmProjects.onDidChangeProject(listener);
        },
        diagrams: (projectPath) => { return msmProjects.diagrams(projectPath); },
        onDidChangeDiagrams: (listener) => {
            return msmProjects.onDidChangeDiagrams(listener);
        },
        openDiagram: openProjectDiagram,
        newDiagram: async (projectPath) => {
            // As from the project's row; the command reports its failures.
            await vscode.commands.executeCommand(MSM_DIAGRAM_COMMANDS.create,
                await msmProjects.projectAt(projectPath)
                    ?? vscode.Uri.file(projectPath));
        },
        open: async (project, what) => {
            await guard(log, async () => {
                await msmCommands.openFrom(what, project);
            });
        },
        showObject: (projectPath, type, name, reference) => {
            const place = { projectPath };
            objectDetails.show(place, reference === undefined
                ? { type, name } : { type, name, schema: reference });
            objectDetails.reveal(place);
        },
        objectAction: (projectPath, schema, name, action, reference) => {
            runObjectAction(action, { projectPath }, schema, name, reference);
        },
        pageSizes: { schemas: schemaPageSize, objects: objectPageSize },
        log,
    };

    const overviewHost: IOverviewHost = {
        list: async () => {
            const snapshot = overviewSnapshot(
                await connections.listStoredConnections(),
                customFolders.list(),
                connections.defaultConnection,
                folderColors.all(),
                new Set(instanceMonitors.polling.map(connectionKey)),
            );
            // A deleted connection's poll stops with it.
            instanceMonitors.retain(
                new Set(snapshot.connections.map(connectionKey)));

            return snapshot;
        },
        onDidChange: overviewChanged.event,
        onDidChangeGreeting: greetingChanged.event,
        showGreeting: () => {
            return vscode.workspace.getConfiguration("mariadb.overview")
                .get<boolean>("showGreeting", true);
        },
        closeGreeting: async () => {
            await vscode.workspace.getConfiguration("mariadb.overview")
                .update("showGreeting", false,
                    vscode.ConfigurationTarget.Global);
        },
        openSqlEditor: async (ref) => {
            await guard(log, async () => {
                await vscode.commands.executeCommand("mariadb.newSqlEditor",
                    await overviewNode(ref));
            });
        },
        openNotebook: async (ref) => {
            await guard(log, async () => {
                await vscode.commands.executeCommand("mariadb.newNotebook",
                    await overviewNode(ref));
            });
        },
        newConnection: (folder) => { addConnectionIn(folder); },
        listProjects: async () => {
            try {
                return {
                    projects: overviewProjects(await msmProjects.projects(),
                        commandTitle,
                        msmExtensions.targets.includes("project")),
                    customFolders: msmProjects.customFolders.list(),
                    folderColors: msmProjects.folderColors.all(),
                };
            } catch (error) {
                // As the MSM Projects view's welcome content says it.
                throw isUnsupportedShell(error) ? new Error(
                    "this version of the MariaDB Shell does not support "
                    + "MSM Projects. Please update to a newer version of "
                    + "the MariaDB Shell.") : error;
            }
        },
        onDidChangeProjects: projectsChanged.event,
        onDidMoveProject: msmProjects.onDidMoveProject,
        newProject: (folder) => {
            void guard(log, async () => {
                await msmCommands.newProjectInView(folder);
            });
        },
        openProject: (folder) => {
            void guard(log, async () => {
                await msmCommands.openProjectInView(folder);
            });
        },
        revealProject: async (projectPath) => {
            await guard(log, async () => {
                const node = await msmProjects.projectAt(projectPath);
                if (node !== undefined) {
                    // Switches to the Schema Management container; the
                    // overview keeps the focus.
                    await msmProjectsView.reveal(node,
                        { select: true, focus: false, expand: true });
                }
            });
        },
        projectCommand: async (command, projectPath) => {
            await guard(log, async () => {
                // The row the tile was drawn from, from the same listing.
                const node = await msmProjects.projectAt(projectPath);
                if (node === undefined) {
                    throw new Error(`The MSM project ${projectPath} is no `
                        + "longer listed.");
                }
                // Only what the row offers now: the page could have been
                // drawn before its folder went.
                if (!msmProjectCommandGroups(node.project,
                    msmExtensions.targets.includes("project")).flat()
                    .includes(command)) {
                    log(`'${command}' does not apply to that project now.`);

                    return;
                }
                await vscode.commands.executeCommand(command, node);
            });
        },
        projectDiagram: async (projectPath) => {
            await guard(log, async () => {
                const [first] = await diagramNamesOf(projectPath);
                if (first !== undefined) {
                    openProjectDiagram(projectPath, first);

                    return;
                }
                // New Schema Diagram, its name asked for as from the row.
                await vscode.commands.executeCommand(
                    MSM_DIAGRAM_COMMANDS.create,
                    await msmProjects.projectAt(projectPath)
                        ?? vscode.Uri.file(projectPath));
            });
        },
        newFolder: (section, parent) => {
            void guard(log, async () => {
                if (section === "connections") {
                    await newFolderIn(parent);
                } else {
                    // As the MSM Projects view's New Folder.
                    const path = await askForNewFolder("New Folder", parent);
                    if (path !== undefined) {
                        await msmProjects.newFolder(path);
                    }
                }
            });
        },
        listDeployments: async () => {
            return overviewDeployments(await deployments.listFolders(),
                commandTitle);
        },
        onDidChangeDeployments: deployments.onDidChangeTreeData,
        newDeployment: () => {
            void vscode.commands.executeCommand("mariadb.newDeployment");
        },
        deploymentCommand: async (command, port, directory) => {
            await guard(log, async () => {
                // The row the tile was drawn from, from the same listing.
                const sandbox = (await deployments.listFolders())
                    .flatMap((folder) => { return folder.children; })
                    .find((node) => { return node.port === port; });
                const node = directory === undefined
                    ? sandbox
                    : sandbox?.daemons.find((daemon) => {
                        return daemon.directory === directory;
                    });
                if (node === undefined) {
                    throw new Error(directory === undefined
                        ? `The sandbox on port ${String(port)} is gone.`
                        : "The REST Daemon is gone.");
                }
                // Only what the row offers now: the page could have been
                // drawn before its state changed.
                const offered = node.kind === "restd"
                    ? restdCommandIds(node) : sandboxCommandIds(node);
                if (!offered.includes(command)) {
                    log(`'${command}' does not apply to that row now.`);

                    return;
                }
                await vscode.commands.executeCommand(command, node);
            });
        },
        connectionAction: async (action, ref) => {
            if (action === "stopPolling") {
                instanceMonitors.of(ref).stop();

                return;
            }
            await guard(log, async () => {
                const command = {
                    edit: "mariadb.editConnection",
                    copyUri: "mariadb.copyConnectionUri",
                    delete: "mariadb.deleteConnection",
                }[action];
                await vscode.commands.executeCommand(command,
                    await overviewNode(ref));
            });
        },
        collapsedSections: () => {
            return context.workspaceState.get<Record<string, boolean>>(
                OVERVIEW_COLLAPSED_KEY, {});
        },
        setCollapsed: async (section, collapsed) => {
            await context.workspaceState.update(OVERVIEW_COLLAPSED_KEY, {
                ...context.workspaceState.get<Record<string, boolean>>(
                    OVERVIEW_COLLAPSED_KEY, {}),
                [section]: collapsed,
            });
            collapsedChanged.fire();
        },
        onDidChangeCollapsed: collapsedChanged.event,
        createSubPage: (page, post, holder) => {
            if (page.kind === "project") {
                return new ProjectPageController(page, projectPageServices,
                    post);
            }

            return new InstancePageController(page, {
                reader: instanceReader,
                monitors: instanceMonitors,
                catalog: instanceCatalog,
                log,
            }, post, holder);
        },
        releasePages: (holder) => { instanceMonitors.release(holder); },
        showOverview: (target) => {
            OverviewPanel.show(context.extensionUri, overviewHost, target);
        },
        showPage: (page) => {
            OverviewPagePanel.show(context.extensionUri, overviewHost, page);
        },
        log,
    };
    const showOverview = (): void => {
        OverviewPanel.show(context.extensionUri, overviewHost);
    };

    // As the MySQL Shell did with its DB Connection Overview: the first
    // time one of the extension's three view containers is shown in a
    // window - opening its activity bar entry, or the window starting with
    // it open - the overview opens too. A container counts as shown where
    // any of its tree views is (one of them may be collapsed).
    const containerViews: Array<Pick<vscode.TreeView<unknown>,
        "visible" | "onDidChangeVisibility">> = [
        // MariaDB Shell.
        connectionsView, sandboxesView, tasksView,
        // MariaDB Schema Management.
        msmProjectsView,
        // MariaDB Deployments.
        deploymentsView, vendorsView,
    ];
    let overviewShown = false;
    const showOverviewOnce = (): void => {
        if (overviewShown || !containerViews.some((view) => {
            return view.visible;
        })) {
            return;
        }
        overviewShown = true;
        if (vscode.workspace.getConfiguration("mariadb.overview")
            .get<boolean>("showOnStartup", true)) {
            showOverview();
        }
    };
    context.subscriptions.push(...containerViews.map((view) => {
        return view.onDidChangeVisibility(() => { showOverviewOnce(); });
    }));
    showOverviewOnce();

    /**
     * Makes a folder the user named. The tree is not redrawn here: what
     * follows the folder differs by command.
     *
     * @param path The folder's path.
     *
     * @returns Nothing.
     */
    const createFolder = async (path: string): Promise<void> => {
        await customFolders.add(path);
        log(`Created the folder '${path}'.`);
    };

    /**
     * Asks for a new folder's name and makes it.
     *
     * @param parent The folder it goes in; `/` for the top level.
     *
     * @returns Nothing.
     */
    const newFolderIn = async (parent: string): Promise<void> => {
        const path = await askForNewFolder("New Folder", parent, "Sandboxes");
        if (path === undefined) {
            return;
        }

        await createFolder(path);
        tree.refresh();
    };

    context.subscriptions.push(
        vscode.commands.registerCommand("mariadb.refreshConnections", () => {
            // The one thing that reads the list again on its own account:
            // everything else works from what was read last.
            connections.invalidateStoredConnections();
            tree.refresh();
            // Where one looks when something is missing; completion may
            // miss it too, after a change made outside the editors.
            languageServer.refreshCatalog();
        }),

        vscode.commands.registerCommand(
            "mariadb.addConnection",
            (node?: IFolderNode | IConnectionNode) => {
                // From a row, the new connection starts in that row's folder.
                addConnectionIn(folderOf(node));
            },
        ),

        // The view's toolbar runs its commands on the tree's FOCUSED row,
        // which stays focused after its selection is cleared, so a toolbar
        // button sharing the row's command would act in a folder the user
        // no longer has selected. Its own command goes by the selection.
        vscode.commands.registerCommand(
            "mariadb.toolbarAddConnection",
            async () => { addConnectionIn(await selectedFolder()); },
        ),

        vscode.commands.registerCommand(
            "mariadb.selectRows",
            async (node?: IObjectNode) => {
                if (node?.kind !== "object") {
                    return;
                }

                await editors.selectRows(node.uri, node.schema, node.name);
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.newFolder",
            async (node?: IFolderNode | IConnectionNode) => {
                await newFolderIn(folderOf(node) ?? ROOT_FOLDER);
            },
        ),

        // The toolbar's, for the reason given at toolbarAddConnection.
        vscode.commands.registerCommand(
            "mariadb.toolbarNewFolder",
            async () => {
                await newFolderIn(await selectedFolder() ?? ROOT_FOLDER);
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.newFolderWithSelection",
            async (node?: ConnectionsNode, selection?: ConnectionsNode[]) => {
                // A menu on a multi-select tree is handed the row it was
                // opened on and the whole selection; only connections move.
                const picked = (selection && selection.length > 0
                    ? selection
                    : node === undefined ? [] : [node]
                ).filter((row): row is IConnectionNode => {
                    return row.kind === "connection";
                });
                if (picked.length === 0) {
                    return;
                }

                // Inside the folder they are in already, or the deepest one
                // they share when they come from several.
                const path = await askForNewFolder(
                    "New Folder with Selection",
                    commonFolder(picked.map((row) => {
                        return folderOf(row) ?? ROOT_FOLDER;
                    })),
                    "Sandboxes",
                );
                if (path === undefined) {
                    return;
                }

                // Kept as made even if a move below fails, so the folder the
                // user named is there to try again with.
                await createFolder(path);
                await tree.fileInFolder(picked, path);
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.renameFolder",
            async (node?: IFolderNode) => {
                if (node?.kind !== "folder") {
                    return;
                }

                const name = await askForFolderName(node, "connection");
                if (name === undefined) {
                    return;
                }

                await tree.renameFolder(node, name);
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.setFolderColor",
            async (node?: IFolderNode) => {
                if (node?.kind !== "folder") {
                    return;
                }

                const picked = await pickFolderColor(node.path,
                    folderColors.get(node.path));
                if (picked === undefined) {
                    return;
                }

                await folderColors.set(node.path, picked.color);
                tree.refresh();
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.removeFolder",
            async (node?: IFolderNode) => {
                // Offered on an empty folder only: one with connections in
                // it is not a thing of its own but where they are filed.
                if (node?.kind !== "folder" || !node.empty) {
                    return;
                }

                await tree.removeFolder(node);
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.editConnection",
            (node?: IConnectionNode) => {
                if (node === undefined) {
                    return;
                }

                ConnectionEditorPanel.show(context.extensionUri,
                    connectionEditorHost, storedOf(node));
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.duplicateConnection",
            (node?: IConnectionNode) => {
                if (node?.kind !== "connection") {
                    return;
                }

                // A new connection that starts as a copy of this one, in
                // its folder. Its password is not copied: it is in the
                // secret store, out of reach.
                const stored = storedOf(node);
                ConnectionEditorPanel.show(context.extensionUri,
                    connectionEditorHost, undefined, node.path, {
                        ...stored,
                        ...(stored.caption === undefined
                            ? {}
                            : { caption: `${stored.caption} (copy)` }),
                    });
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.deleteConnection",
            async (node?: IConnectionNode) => {
                if (node === undefined) {
                    return;
                }

                // Modal, because this throws away a stored credential and
                // there is no undo. The MCP list is called out by name: a
                // connection there may be in use by something that is not
                // this editor.
                const detail = node.connectionKind === "mcp"
                    ? "It is in the shared MCP connection list, so any MCP "
                    + "client configured to use it will lose it too. Its "
                    + "stored password is deleted."
                    : "Its stored password is deleted.";

                const confirmed = await vscode.window.showWarningMessage(
                    `Delete the connection '${node.uri}'?`,
                    { modal: true, detail },
                    "Delete",
                );
                if (confirmed !== "Delete") {
                    return;
                }

                await guard(log, async () => {
                    // Closed first: the server drops what is open on a
                    // connection it deletes, and the sessions here go by
                    // URI, which another list's connection may share - left
                    // in place, they would hold ids the server forgot.
                    await connections.disconnect(node.uri);
                    await deleteConnection(await connections.api(), {
                        uri: node.uri,
                        kind: node.connectionKind,
                    });
                    log(`Deleted the connection '${node.uri}'.`);
                    await diagramViews.forgetSources((key) => {
                        return isConnectionSourceKey(key, node.uri);
                    });
                    tree.refresh();
                });
            },
        ),

        vscode.commands.registerCommand("mariadb.showOverview", () => {
            showOverview();
        }),

        // The Connections view's Instance Overview: the connection's
        // Database Instance page, in the overview's tab.
        vscode.commands.registerCommand(
            "mariadb.instanceOverview",
            (node?: IConnectionNode) => {
                if (node === undefined) {
                    return;
                }

                OverviewPanel.showPage(context.extensionUri, overviewHost, {
                    kind: "instance",
                    connection: { uri: node.uri, kind: node.connectionKind },
                });
            },
        ),

        // Add Schema on a connection's row and Edit Schema on a schema's:
        // the schema editor, as the Database Instance page opens it.
        vscode.commands.registerCommand("mariadb.addSchema",
            (node?: IConnectionNode) => {
                if (node?.kind === "connection") {
                    editSchema(node.uri);
                }
            }),
        vscode.commands.registerCommand("mariadb.editSchema",
            (node?: ISchemaNode) => {
                if (node?.kind === "schema") {
                    editSchema(node.uri, node.schema);
                }
            }),

        vscode.commands.registerCommand("mariadb.newDeployment", () => {
            DeploymentWizardPanel.show(context.extensionUri, {
                newSandbox: () => {
                    void vscode.commands.executeCommand("mariadb.addSandbox");
                },
                log,
            });
        }),
        vscode.commands.registerCommand("mariadb.refreshDeployments", () => {
            // What the Deployments view draws from, read again. The REST
            // Daemons first: each redraw of the sandboxes lists the
            // deployments - the overview's among them - which starts the
            // daemons' listing, and one begun before the drop would be
            // thrown away.
            restdTree.refresh();
            sandboxes.reload();
        }),

        vscode.commands.registerCommand("mariadb.refreshSandboxes", () => {
            // The one thing that reads the lists again on its own account,
            // as Refresh is for the connections: the Sandboxes & REST
            // Daemons view's. Daemons first, as above.
            restdTree.refresh();
            sandboxes.reload();
        }),

        // A schema's diagram, from the Connections view: its inline
        // button, its menu, or a double-click on the row.
        vscode.commands.registerCommand("mariadb.openSchemaDiagram",
            (node?: IDiagramNode) => {
                if (node?.kind === "diagram") {
                    openSchemaDiagram(node);
                }
            }),
        vscode.commands.registerCommand(DIAGRAM_CLICK_COMMAND,
            (node?: IDiagramNode) => {
                if (node?.kind === "diagram" && diagramClicks.click(
                    JSON.stringify([node.uri, node.schema, node.name]))) {
                    openSchemaDiagram(node);
                }
            }),

        vscode.commands.registerCommand("mariadb.addSandbox", () => {
            SandboxEditorPanel.show(context.extensionUri, {
                store: sandboxStore,
                // The list the Connections view keeps, so opening the
                // dialog costs no listing.
                connectionUris: async () => {
                    return (await connections.listStoredConnections())
                        .map((stored) => { return stored.uri; });
                },
                // The new sandbox's row shows while it deploys, and both
                // views that list it are busy. The MariaDB panel comes up
                // on General Actions, where the deploy's rows (and the
                // REST Service's steps) report its progress.
                withProgress: (options, work) => {
                    void resultView.showActions(GENERAL_ACTIONS, false);

                    return sandboxes.deploying(options, () => {
                        const deploy = work();
                        showBusyIn([SANDBOXES_VIEW_ID, DEPLOYMENTS_VIEW_ID],
                            deploy);

                        return deploy;
                    });
                },
                certificateTrusted: async () => {
                    return (await (await restdApi()).certificateStatus())
                        .trusted;
                },
                deployWithRest: async (options, rest) => {
                    // The steps go on after the dialog closes. They are
                    // General Actions, shown whichever connection is.
                    const deployed = await deploySandboxWithRest(
                        sandboxRestHost, options, rest);
                    void deployed.rest.then((succeeded) => {
                        restdTree.refresh();
                        if (!succeeded) {
                            // The sandbox is there; what failed after it
                            // is in its row, with a log to open.
                            void resultView.showActions(GENERAL_ACTIONS);
                        }
                    });

                    return deployed.message;
                },
                onCreated: () => {
                    // The sandboxes' views are redrawn as the deploy's row
                    // goes. What was done is the deploy's row in the
                    // Actions tab.
                    connectionsChanged();
                },
                onFailed: () => {
                    void resultView.showActions(GENERAL_ACTIONS);
                },
                log,
            });
        }),

        vscode.commands.registerCommand(
            "mariadb.startSandbox",
            async (node?: ISandboxNode) => {
                if (node?.kind !== "sandbox") {
                    return;
                }

                await guard(log, async () => {
                    await follow(node, "start", () => {
                        return sandboxes.start(node);
                    });
                });
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.stopSandbox",
            async (node?: ISandboxNode) => {
                if (node?.kind !== "sandbox") {
                    return;
                }

                await guard(log, async () => {
                    await disconnectSandbox(node.port);
                    await follow(node, "stop", () => {
                        return sandboxes.stop(node);
                    });
                });
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.deleteSandbox",
            async (node?: ISandboxNode) => {
                if (node?.kind !== "sandbox") {
                    return;
                }

                // Modal, because a sandbox's data directory goes with it
                // and there is no undo.
                const confirmed = await vscode.window.showWarningMessage(
                    `Delete the sandbox on port ${node.port}?`,
                    {
                        modal: true,
                        detail: (node.status === "running"
                            ? "It is running and will be stopped first. "
                            : "")
                            + "Its data directory is deleted, and its "
                            + "connection is removed from the Connections "
                            + "view.",
                    },
                    "Delete",
                );
                if (confirmed !== "Delete") {
                    return;
                }

                await guard(log, async () => {
                    await disconnectSandbox(node.port);
                    try {
                        await follow(node, "delete", () => {
                            return sandboxes.delete(node);
                        });
                    } finally {
                        // Even a failed delete may have got as far as
                        // removing the connection.
                        connectionsChanged();
                    }
                });
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.filterRows",
            async (node?: ConnectionsNode) => {
                const row = filterTargetOf(node);
                if (row !== undefined) {
                    await tree.filter(row);
                }
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.clearRowFilter",
            (node?: ConnectionsNode) => {
                const row = filterTargetOf(node);
                if (row !== undefined) {
                    tree.setFilter(row, undefined);
                }
            },
        ),

        vscode.commands.registerCommand(
            LOAD_MORE_COMMAND,
            (node?: ILoadMoreNode) => {
                if (node?.kind === "loadMore") {
                    tree.loadMore(node);
                }
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.retryConnection",
            async (node?: IConnectionStatusNode) => {
                if (node?.kind === "connectionStatus") {
                    await tree.retry(node);
                }
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.copyConnectionUri",
            async (node?: IConnectionNode) => {
                if (node === undefined) {
                    return;
                }

                // The tree shows a shortened URI, so this is where the whole
                // of it - scheme and options included - can be had.
                await vscode.env.clipboard.writeText(node.uri);
                vscode.window.setStatusBarMessage(
                    "MariaDB: Copied the connection URI.", 3000);
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.connect",
            async (node?: IConnectionNode) => {
                await guard(log, async () => {
                    const uri = node?.uri
                        ?? connections.defaultConnection;
                    if (uri === undefined) {
                        throw new Error("No connection was given.");
                    }
                    // The tree's own connection: connecting here is what
                    // the Connections view then browses on.
                    await connections.connect(uri, UI_BACKEND_SESSION);
                });
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.disconnect",
            async (node?: IConnectionNode) => {
                await guard(log, async () => {
                    if (node?.uri !== undefined) {
                        await connections.disconnect(node.uri);
                    }
                });
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.newSqlEditor",
            async (node?: IConnectionNode) => {
                await guard(log, async () => {
                    const uri = node?.uri
                        ?? connections.defaultConnection;
                    if (uri === undefined) {
                        throw new Error("No connection was given.");
                    }
                    await editors.openSqlEditor(uri);
                });
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.newNotebook",
            async (node?: IConnectionNode) => {
                await guard(log, async () => {
                    // Without a connection it runs on the default one, or
                    // asks at its first run.
                    await openNewNotebook(node?.uri);
                });
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.selectNotebookConnection",
            async () => {
                const notebook = vscode.window.activeNotebookEditor?.notebook;
                if (!isMariaDbNotebook(notebook)) {
                    return;
                }

                await guard(log, async () => {
                    await editors.selectNotebookConnection(notebook);
                });
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.setDefaultConnection",
            async (node?: IConnectionNode) => {
                await guard(log, async () => {
                    if (node?.uri === undefined) {
                        return;
                    }
                    await connections.setDefaultConnection(node.uri);
                    editors.updateStatusBar();
                    void vscode.window.showInformationMessage(
                        `MariaDB: ${node.uri} is now the default connection.`,
                    );
                });
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.clearDefaultConnection",
            async () => {
                await guard(log, async () => {
                    await connections.setDefaultConnection(undefined);
                    editors.updateStatusBar();
                });
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.clearResultView",
            async () => {
                await guard(log, async () => {
                    await resultView.clear();
                });
            },
        ),

        vscode.commands.registerCommand(
            "mariadb.selectEditorConnection",
            async () => {
                const editor = vscode.window.activeTextEditor;
                if (!editor) {
                    return;
                }

                await guard(log, async () => {
                    await editors.selectConnection(editor.document);
                });
            },
        ),

        vscode.commands.registerCommand("mariadb.runSqlFile", async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                return;
            }

            await editors.run(editor);
        }),

        vscode.commands.registerCommand(
            "mariadb.runSqlStatement",
            async () => {
                const editor = vscode.window.activeTextEditor;
                if (!editor) {
                    return;
                }

                await editors.runStatementAtCursor(editor);
            },
        ),

        // One button, two commands: VS Code cannot swap a command's
        // icon, so which of the pair the toolbar shows is what changes.
        ...["mariadb.stopOnError.disable", "mariadb.stopOnError.enable"]
            .map((command) => {
                return vscode.commands.registerCommand(command, () => {
                    const editor = vscode.window.activeTextEditor;
                    if (!editor) {
                        return;
                    }

                    const now = editors.toggleStopOnError(editor.document);
                    void vscode.window.setStatusBarMessage(
                        now
                            ? "MariaDB: this file will stop at the first "
                            + "failing statement."
                            : "MariaDB: this file will run every statement, "
                            + "failures and all.",
                        4000,
                    );
                });
            }),

        vscode.commands.registerCommand(
            "mariadb.restartMcpServer",
            async () => {
                await guard(log, async () => {
                    // What the tree had open is opened again afterwards: its
                    // rows stay expanded across the restart, and an expanded
                    // connection with no session shows nothing at all.
                    const browsed = connections.openConnections.filter(
                        (uri) => {
                            return connections.isConnected(uri,
                                UI_BACKEND_SESSION);
                        });
                    const closed = await connections.disconnectAll();
                    await session.stop();
                    starter.stopped();
                    // Not refreshed on a failure: the tree would ask for
                    // its roots, and that would start a second attempt.
                    // The view says the start failed without it.
                    await starter.start();
                    // Not before: the language server would open its
                    // session on the server being stopped. It opens it
                    // again on its next read.
                    connections.forgetDisconnects(closed);
                    for (const uri of browsed) {
                        try {
                            await connections.connect(uri, UI_BACKEND_SESSION);
                        } catch (error) {
                            log(`Could not open ${uri} again after the `
                                + `restart: ${errorText(error)}`);
                        }
                    }
                    tree.refresh();
                });
            },
        ),

        vscode.commands.registerCommand("mariadb.showMcpServerLog", () => {
            output.show(true);
        }),

        // The toolbar's format button: the selection's statements when
        // something is selected, else the whole file.
        vscode.commands.registerCommand("mariadb.formatSql", async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                return;
            }

            switch (await languageServer.format(editor)) {
                case "unavailable":
                    void vscode.window.showWarningMessage("MariaDB: the SQL "
                        + "language server is not running, so the file cannot "
                        + "be formatted. See the MariaDB output for why.");
                    break;
                case "unchanged":
                    // Says what happened, not why: a request that failed
                    // is reported by the client itself, in its output.
                    void vscode.window.setStatusBarMessage("MariaDB: "
                        + "formatting changed nothing. Only SELECT and WITH "
                        + "statements that parse are laid out.", 4000);
                    break;
                default:
                    break;
            }
        }),

        vscode.commands.registerCommand("mariadb.lsp.restart", async () => {
            await languageServer.restart();
        }),
    );

    // Nothing is started here: the server comes up the first time
    // something actually needs it, which keeps an editor that never
    // touches MariaDB from paying for a shell process.
    log("MariaDB extension activated.");

    // Read by other extensions: mariadb-shell-agent puts the diagram in
    // front into what the user asks its agent.
    return createExtensionApi({
        getContext: () => { return ModelerPanel.msmContext(); },
        onDidChangeContext: ModelerPanel.onDidChangeContext,
    });
};

/**
 * Deactivates the extension, closing the connections and the MCP server.
 *
 * @returns A promise that settles once everything is down.
 */
export const deactivate = async (): Promise<void> => {
    const current = state;
    state = undefined;
    if (!current) {
        return;
    }

    // Before the session goes: the panel's buttons reach for the API, and
    // one left open across a reload would be bound to a server that is gone.
    ConnectionEditorPanel.disposeCurrent();
    SandboxEditorPanel.disposeCurrent();
    SchemaEditorPanel.disposeAll();
    DiagramSetupPanel.disposeAll();
    DeploymentWizardPanel.disposeCurrent();
    OverviewPanel.disposeCurrent();
    OverviewPagePanel.disposeAll();
    MrsDialogPanel.disposeAll();
    UtilDialogPanel.disposeCurrent();
    MsmDialogPanel.disposeCurrent();

    await current.languageServer?.stop();
    await current.connections.disconnectAll();
    await current.session.stop();
};

