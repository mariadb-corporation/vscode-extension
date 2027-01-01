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

import { readdir, stat } from "node:fs/promises";
import { basename } from "node:path";

import * as vscode from "vscode";

import {
    UI_BACKEND_SESSION,
    type ConnectionManager,
} from "../connections/connectionManager.js";
import { reportError } from "../errorMessages.js";
import { counted, errorText } from "../text.js";
import type { IConnectionNode, IObjectNode, ISchemaNode } from "../tree/connectionsModel.js";
import type { IObjectRow, ISchemaRow } from "../tree/schemaTree.js";
import type {
    IMrsAuthAppGroupNode,
    IMrsAuthAppNode,
    IMrsContentFileNode,
    IMrsContentSetNode,
    IMrsDaemonNode,
    IMrsNodeBase,
    IMrsObjectNode,
    IMrsRootNode,
    IMrsSchemaNode,
    IMrsServiceAuthAppNode,
    IMrsServiceNode,
    IMrsUserNode,
    MrsModel,
} from "../tree/mrsModel.js";
import {
    buildDocument,
    camelCase,
    defaultClassName,
    loadReference,
    referencesToLoad,
    updateField,
    type IMappingDocument,
} from "./dataMapping.js";
import type {
    IMrsScope,
    IMrsSdkOptions,
    MrsApi,
    RestToolsApi,
} from "./mrsApi.js";
import {
    APP_BASE_CLASSES,
    authAppDefaults,
    authAppStatements,
    configureContextOf,
    configureDefaults,
    configureStatements,
    contentSetDefaults,
    openApiUiDefaults,
    changesContentSetAuth,
    contentSetStatements,
    DEFAULT_METADATA_SCHEMA,
    hasCacheTime,
    objectDefaults,
    objectStatements,
    requestPathFor,
    dbObjectKey,
    schemaDefaults,
    schemaObjectStatements,
    schemaStatements,
    SDK_LANGUAGES,
    serviceDefaults,
    serviceStatements,
    userDefaults,
    userStatements,
    type IAuthAppContext,
    type IAuthAppDialogValues,
    type IConfigureContext,
    type IConfigureValues,
    type IContentSetContext,
    type IContentSetDialogValues,
    type IDbObject,
    type IObjectContext,
    type IObjectDialogValues,
    type ISchemaContext,
    type ISchemaDialogValues,
    type ISdkExportValues,
    type IServiceContext,
    type IServiceDialogValues,
    type IUserContext,
    type IUserDialogValues,
} from "./mrsDialogs.js";
import { words } from "./mrsActions.js";
import { found, liveRestSource, type IRestSource } from "./restSource.js";
import type { IMsmRestItem, IMsmRestSdkOptions } from "../mcp/msmApi.js";
import {
    msmProjectOf,
    type IProjectRestSource,
} from "../msm/projectRestSource.js";
import { MrsDialogPanel, type IMrsDialogSpec } from "./mrsDialogPanel.js";
import type { RestDialogCall } from "../notebook/scriptProtocol.js";
import type {
    IMrsDataMappingField,
    IMrsObject,
    IMrsSchema,
    IMrsService,
    IMrsStatus,
    MrsObjectType,
} from "./mrsTypes.js";
import {
    dropAuthAppSql,
    dropContentFileSql,
    dropContentSetSql,
    dropDaemonSql,
    dropObjectSql,
    dropSchemaSql,
    dropServiceSql,
    dropUserSql,
    linkAuthAppSql,
    objectKeyword,
    plainSchemaSql,
    quoteRequestPath,
    quoteServicePath,
    serviceSchemaSelector,
    useServiceSql,
    userRef,
    quoteText,
    samePath,
} from "./restSql.js";

/**
 * The commands of the REST Service rows, and of the database rows that
 * add to a REST service: what the MySQL Shell for VS Code extension
 * offers on its MySQL REST Service tree, through REST SQL and the `rest.*`
 * tools.
 */

/** Where the MariaDB REST Service documentation is. */
export const MRS_DOCS_URL =
    "https://mariadb.com/docs/tools/community/mariadb-rest-service/";

/** What the commands need from the extension. */
export interface IMrsCommandsHost {
    extensionUri: vscode.Uri;
    api: MrsApi;
    tools(): Promise<RestToolsApi>;
    model: MrsModel;
    connections: ConnectionManager;
    /** Redraws the Connections view. */
    refresh(): void;
    /**
     * Brings up the panel on a connection's Actions, where what failed is:
     * success needs no telling there, a failure is notified and shown.
     *
     * @param uri The connection, where the failure is on one.
     */
    showActions(uri?: string): void;
    /**
     * The URL of the local REST Daemon serving a connection's metadata
     * schema, where there is one; the setting's URL is used otherwise.
     */
    restdUrl?(uri: string, metadataSchema?: string): Promise<string | undefined>;
    /**
     * An MSM project as the dialogs' source, for the rows of the MSM
     * Projects view: what they save goes to its development script.
     *
     * @param projectPath The project folder.
     */
    projectRest?(projectPath: string): IProjectRestSource | undefined;
    log(message: string): void;
}

/**
 * Where a REST service's client SDK comes from: a server's REST metadata,
 * or an MSM project.
 */
interface ISdkTarget {
    /** The REST Daemon the SDK's default service URL starts with. */
    daemonUrl(): Promise<string>;
    /**
     * Writes the SDK.
     *
     * @param directory The SDK folder.
     * @param options What to write; none regenerates the folder as its
     *        stored options say.
     */
    dump(directory: string, options: IMsmRestSdkOptions): Promise<void>;
    /** What shows the dump's success, and its failure. */
    shows: Pick<IRestSource, "saved" | "failed">;
}

/** A row of the MSM Projects view: it is in a project, not on a server. */
interface IProjectRow {
    projectPath: string;
}

/** A REST service's row of a project in the MSM Projects view. */
interface IProjectRestServiceRow extends IProjectRow {
    kind: "restService";
    service: IMrsService;
}

/** A REST schema's row of a project in the MSM Projects view. */
interface IProjectRestSchemaRow extends IProjectRow {
    kind: "restSchema";
    service: IMrsService;
    schema: IMrsSchemaNode["schema"];
}

/** A REST object's row of a project in the MSM Projects view. */
interface IProjectRestObjectRow extends IProjectRow {
    kind: "restObject";
    service: IMrsService;
    schema: IMrsSchemaNode["schema"];
    object: IMrsObjectNode["object"];
}

/** What a connection without REST metadata is said to be. */
const NOT_CONFIGURED = "The MariaDB REST Service is not configured";

/** The title of the dialog adding a REST service, on a server or a project. */
const ADD_SERVICE_TITLE = "Add New REST Service";

/** The setting naming where REST requests reach the REST Daemon. */
const DAEMON_URL_SETTING = "mrs.restDaemonUrl";

/**
 * @returns Where the REST Daemon serves, from the settings:
 *          `https://localhost:8443` unless set.
 */
export const restDaemonUrl = (): string => {
    const url = vscode.workspace.getConfiguration("mariadb")
        .get<string>(DAEMON_URL_SETTING, "https://localhost:8443");

    return url.replace(/\/+$/, "");
};

/**
 * @param service A service.
 *
 * @returns The path its requests go to: its context root, which a
 *          developer service shares with the published one.
 */
const servicePathOf = (service: IMrsService): string => {
    return service.url_context_root;
};

/**
 * Asks before something is removed, as the MySQL Shell does: a modal
 * warning whose button says what it does.
 *
 * @param message The question.
 * @param action The button.
 *
 * @returns Whether to go ahead.
 */
const confirm = async (message: string, action: string): Promise<boolean> => {
    const answer = await vscode.window.showWarningMessage(message,
        { modal: true, detail: "This operation cannot be reverted!" }, action);

    return answer === action;
};

/** Where a REST project goes, as picked and looked at. */
interface IProjectTarget {
    path: string;
    zip: boolean;
    /** Whether the user agreed to replace the zip that is there. */
    overwrite: boolean;
}

/**
 * Looks at where a REST project is to go. The server runs on this machine,
 * so the extension sees the same files.
 *
 * @param path The folder or `.zip` file.
 * @param zip Whether it is a file.
 *
 * @returns Whether a file is there that could be replaced, or why the
 *          project cannot go there: never into a folder that holds
 *          something, which a dump would write into and could leave half
 *          updated.
 */
const lookAtProjectTarget = async (
    path: string,
    zip: boolean,
): Promise<{ replaces: boolean; problem?: string }> => {
    try {
        const folder = (await stat(path)).isDirectory();
        if (zip) {
            return folder
                ? { replaces: false,
                    problem: `${path} is a folder, not a ZIP file.` }
                : { replaces: true };
        }
        if (!folder) {
            return { replaces: false,
                problem: `${path} is a file, not a folder.` };
        }

        return (await readdir(path)).length === 0 ? { replaces: false }
            : { replaces: false, problem: `The folder ${path} is not empty.` };
    } catch {
        // ENOENT: the dump makes it. Anything else, the shell reports.
        return { replaces: false };
    }
};

/**
 * Asks where a REST project goes, again where it cannot go there.
 *
 * @param name What the project is called at first.
 *
 * @returns The place, or undefined where the user gave up.
 */
const pickProjectTarget = async (
    name: string,
): Promise<IProjectTarget | undefined> => {
    for (;;) {
        const target = await vscode.window.showSaveDialog({
            title: "Dump REST Project...",
            saveLabel: "Dump REST Project",
            defaultUri: vscode.Uri.file(`${process.env.HOME ?? ""}/${name}`),
        });
        if (target === undefined) {
            return undefined;
        }
        const path = target.fsPath;
        const zip = path.toLowerCase().endsWith(".zip");
        const { problem, replaces } = await lookAtProjectTarget(path, zip);
        if (problem === undefined) {
            if (replaces && !await confirm(
                `Replace the existing file ${basename(path)}?`, "Replace")) {
                return undefined;
            }

            return { path, zip, overwrite: replaces };
        }
        const again = "Choose Another";
        if (await vscode.window.showWarningMessage(problem, { modal: true,
            detail: "Dump the REST project to a new or an empty folder, or "
                + "to a .zip file." }, again) !== again) {
            return undefined;
        }
    }
};

/**
 * Add <Kind> to REST Service..., by the kind of the object row it is on:
 * one command per kind, as a menu entry's title cannot follow the row.
 */
export const MRS_ADD_OBJECT_COMMANDS = {
    table: "mariadb.mrs.addTableToService",
    view: "mariadb.mrs.addViewToService",
    procedure: "mariadb.mrs.addProcedureToService",
    function: "mariadb.mrs.addFunctionToService",
} as const;

/** The MRS commands, registered by {@link MrsCommands.register}. */
export class MrsCommands {
    public constructor(private readonly host: IMrsCommandsHost) { }

    /**
     * @returns The commands, to dispose with the extension.
     */
    public register(): vscode.Disposable[] {
        const commands: Record<string, (...args: never[]) => Promise<void>> = {
            "mariadb.mrs.configure": this.configure,
            "mariadb.mrs.showPrivateItems": this.showPrivateItems,
            "mariadb.mrs.hidePrivateItems": this.hidePrivateItems,
            "mariadb.mrs.docs": this.docs,
            "mariadb.mrs.addService": this.addService,
            "mariadb.mrs.editService": this.editService,
            "mariadb.mrs.deleteService": this.deleteService,
            "mariadb.mrs.setCurrentService": this.setCurrentService,
            "mariadb.mrs.linkAuthApp": this.linkAuthApp,
            "mariadb.mrs.addAndLinkAuthApp": this.addAndLinkAuthApp,
            "mariadb.mrs.unlinkAuthApp": this.unlinkAuthApp,
            "mariadb.mrs.copyCreateServiceSql": this.copyCreateServiceSql,
            "mariadb.mrs.copyCreateServiceSqlIncludeDatabaseEndpoints":
                this.copyCreateServiceSqlWithEndpoints,
            "mariadb.mrs.dumpCreateServiceSql": this.dumpCreateServiceSql,
            "mariadb.mrs.exportServiceSdk": this.exportServiceSdk,
            "mariadb.mrs.dumpServiceAsProject": this.dumpServiceAsProject,
            "mariadb.mrs.loadProjectFromDisk": this.loadProjectFromDisk,
            "mariadb.mrs.loadServiceFromDisk": this.loadServiceFromDisk,
            "mariadb.mrs.addSchema": this.addSchema,
            "mariadb.mrs.editSchema": this.editSchema,
            "mariadb.mrs.deleteSchema": this.deleteSchema,
            "mariadb.mrs.copyCreateSchemaSql": this.copyCreateSchemaSql,
            "mariadb.mrs.dumpCreateSchemaSql": this.dumpCreateSchemaSql,
            ...Object.fromEntries(Object.values(MRS_ADD_OBJECT_COMMANDS)
                .map((id) => { return [id, this.addDbObject]; })),
            "mariadb.mrs.editDbObject": this.editDbObject,
            "mariadb.mrs.deleteDbObject": this.deleteDbObject,
            "mariadb.mrs.copyDbObjectRequestPath": this.copyDbObjectRequestPath,
            "mariadb.mrs.openDbObjectRequestPath": this.openDbObjectRequestPath,
            "mariadb.mrs.copyCreateDbObjectSql": this.copyCreateDbObjectSql,
            "mariadb.mrs.dumpCreateDbObjectSql": this.dumpCreateDbObjectSql,
            "mariadb.mrs.addContentSet": this.addContentSet,
            "mariadb.mrs.deployOpenApiUi": this.deployOpenApiUi,
            "mariadb.mrs.addFolderAsContentSet": this.addFolderAsContentSet,
            "mariadb.mrs.editContentSet": this.editContentSet,
            "mariadb.mrs.deleteContentSet": this.deleteContentSet,
            "mariadb.mrs.openContentSetRequestPath":
                this.openContentSetRequestPath,
            "mariadb.mrs.copyCreateContentSetSql": this.copyCreateContentSetSql,
            "mariadb.mrs.dumpCreateContentSetSql": this.dumpCreateContentSetSql,
            "mariadb.mrs.openContentFileRequestPath":
                this.openContentFileRequestPath,
            "mariadb.mrs.copyCreateContentFileSql":
                this.copyCreateContentFileSql,
            "mariadb.mrs.deleteContentFile": this.deleteContentFile,
            "mariadb.mrs.addAuthApp": this.addAuthApp,
            "mariadb.mrs.editAuthApp": this.editAuthApp,
            "mariadb.mrs.deleteAuthApp": this.deleteAuthApp,
            "mariadb.mrs.copyCreateAuthAppSql": this.copyCreateAuthAppSql,
            "mariadb.mrs.dumpCreateAuthAppSql": this.dumpCreateAuthAppSql,
            "mariadb.mrs.addUser": this.addUser,
            "mariadb.mrs.editUser": this.editUser,
            "mariadb.mrs.deleteUser": this.deleteUser,
            "mariadb.mrs.copyCreateUserSql": this.copyCreateUserSql,
            "mariadb.mrs.dumpCreateUserSql": this.dumpCreateUserSql,
            "mariadb.mrs.deleteDaemon": this.deleteDaemon,
            "mariadb.mrs.rebuildMrsSdk": this.rebuildMrsSdk,
        };

        return Object.entries(commands).map(([id, handler]) => {
            return vscode.commands.registerCommand(id, async (...args: never[]) => {
                try {
                    await handler.apply(this, args);
                } catch (error) {
                    reportError(this.host.log, error);
                    // The node the command was run on names the connection.
                    const node = args[0] as { uri?: unknown } | undefined;
                    this.host.showActions(typeof node?.uri === "string"
                        ? node.uri : undefined);
                }
            });
        });
    }

    // --- helpers -----------------------------------------------------

    /**
     * Where the REST services of a tree row are served: the local REST
     * Daemon of its server and metadata schema, as the REST Daemons'
     * provider knows them, or else the mariadb.mrs.restDaemonUrl setting.
     *
     * @param node A row of the tree.
     *
     * @returns The daemon's URL, without a trailing slash.
     */
    async #daemonUrl(node: IMrsNodeBase): Promise<string> {
        try {
            const url = await this.host.restdUrl?.(node.uri,
                node.metadataSchema);
            if (url !== undefined) {
                return url.replace(/\/+$/, "");
            }
        } catch (error) {
            this.host.log("Could not look up the REST Daemon of "
                + `${node.uri}: ${errorText(error)}`);
        }

        return restDaemonUrl();
    }

    /**
     * @param node A REST Service row.
     *
     * @returns Where its calls go.
     */
    #scope(node: IMrsNodeBase): IMrsScope {
        const scope = this.host.model.scopeOf(node);
        if (scope === undefined) {
            throw new Error(`The connection ${node.uri} is not open.`);
        }

        return scope;
    }

    /**
     * The REST metadata of a connection the user picked a database row
     * on: the one there is, or the one picked where there are several.
     *
     * @param uri The connection.
     *
     * @returns Its root, or undefined where it has none or none was
     *          picked.
     */
    async #rootOf(uri: string): Promise<IMrsRootNode | undefined> {
        const roots = await this.#rootsOf(uri);
        if (roots.length === 0) {
            void vscode.window.showErrorMessage(`${NOT_CONFIGURED} on this `
                + "connection. Use Configure MariaDB REST Service first.");

            return undefined;
        }
        if (roots.length === 1) {
            return roots[0];
        }

        const picked = await vscode.window.showQuickPick(roots.map((root) => {
            return { label: root.metadataSchema ?? DEFAULT_METADATA_SCHEMA, root };
        }), { title: "Select the REST metadata schema" });

        return picked?.root;
    }

    /** Runs statements and redraws the tree. */
    async #run(scope: IMrsScope, statements: string[]): Promise<void> {
        await this.host.api.run(scope, statements);
        this.host.refresh();
    }

    /**
     * @param node A REST Service row.
     *
     * @returns The server's REST metadata it is of, as the dialogs' source.
     */
    #live(node: IMrsNodeBase): IRestSource {
        const scope = this.#scope(node);

        return liveRestSource(this.host.api, scope, this.#shows(scope));
    }

    /**
     * @param scope Where a dialog's calls go.
     *
     * @returns What shows its save, and its failure.
     */
    #shows(scope: IMrsScope): Pick<IRestSource, "saved" | "failed"> {
        return {
            saved: () => { this.host.refresh(); },
            failed: () => {
                this.host.showActions(
                    this.host.connections.sessionOf(scope.connectionId)?.uri);
            },
        };
    }

    /**
     * @param node A row: a REST Service root, a live database row of the
     *             Connections view, or a row of a project in the MSM
     *             Projects view.
     *
     * @returns Where REST is added for it - the root's REST metadata, the
     *          connection's (the one picked, where it has several), or the
     *          project - or undefined where there is none.
     */
    async #sourceOf(
        node: IMrsRootNode | { uri: string } | IProjectRow,
    ): Promise<IRestSource | undefined> {
        if ("projectPath" in node) {
            return this.host.projectRest?.(node.projectPath);
        }
        const root = "kind" in node && node.kind === "mrsRoot" ? node
            : await this.#rootOf(node.uri);

        return root === undefined ? undefined : this.#live(root);
    }

    /**
     * @param source Where a dialog reads and saves.
     *
     * @returns What its context says of a script: nothing for a server.
     */
    #scriptContext(source: IRestSource): { forScript?: true } {
        return source.forScript ? { forScript: true } : {};
    }

    /**
     * Opens a dialog.
     *
     * @param spec The dialog.
     * @param shows What shows its save, and its failure.
     */
    #show(spec: IMrsDialogSpec, shows: Pick<IRestSource, "saved" | "failed">,
    ): void {
        MrsDialogPanel.show(this.host.extensionUri, spec, {
            onSaved: shows.saved,
            onFailed: shows.failed,
            log: this.host.log,
        });
    }

    async #copy(text: string): Promise<void> {
        await vscode.env.clipboard.writeText(text);
        void vscode.window.showInformationMessage(
            "The CREATE statement was copied to the system clipboard");
    }

    /**
     * Writes REST SQL to a file the user picks.
     *
     * @param text The statements.
     * @param kind What they create, for the dialog: `Service`.
     * @param name The default file name, without `.mrs.sql`.
     *
     * @returns Nothing.
     */
    async #dump(text: string, kind: string, name: string): Promise<void> {
        const target = await vscode.window.showSaveDialog({
            title: `Export REST ${kind} SQL to file...`,
            saveLabel: "Export SQL File",
            defaultUri: vscode.Uri.file(`${process.env.HOME ?? ""}/${name}.mrs.sql`),
            filters: { "REST SQL": ["sql"] },
        });
        if (target === undefined) {
            return;
        }
        await vscode.workspace.fs.writeFile(target,
            new TextEncoder().encode(text.endsWith("\n") ? text : `${text}\n`));
        void vscode.window.showInformationMessage(
            `The REST ${kind} SQL was exported`);
    }

    /**
     * Asks for confirmation, then has msm remove a REST item from a
     * project's MSM Section 180, with what is on it: its statements, not
     * a server's endpoint (a release's update script drops that).
     *
     * @param projectPath The project.
     * @param item The item.
     * @param statement Its DROP REST, as on a server.
     * @param action The confirming button.
     */
    async #dropFromProject(
        projectPath: string,
        item: IMsmRestItem,
        statement: string,
        action: string,
    ): Promise<void> {
        const source = this.host.projectRest?.(projectPath);
        const named = `${item.service}${item.schema ?? ""}${item.object ?? ""}`;
        const onIt = item.kind === "object" ? ""
            : `, and everything on it,`;
        if (source === undefined || !await confirm(`Are you sure the REST `
            + `${item.kind} ${named}${onIt} should be removed from the `
            + "project's development script?", action)) {
            return;
        }
        try {
            await source.drop(item, statement);
        } catch (error) {
            source.failed();
            throw error;
        }
        source.saved();
    }

    /** Asks for confirmation, then drops what the statement drops. */
    async #drop(
        node: IMrsNodeBase,
        question: string,
        action: string,
        statement: string,
    ): Promise<void> {
        if (!await confirm(question, action)) {
            return;
        }
        await this.#run(this.#scope(node), [statement]);
    }

    // --- metadata ----------------------------------------------------

    /**
     * Opens the configuration dialog: on a connection, for its REST
     * metadata - deploying it where there is none - and on a root, for
     * that root's.
     */
    public async configure(node?: IConnectionNode | IMrsRootNode): Promise<void> {
        if (node === undefined) {
            return;
        }
        const connectionId = await this.host.connections.connect(node.uri,
            UI_BACKEND_SESSION);

        let scope: IMrsScope = { connectionId };
        let status: IMrsStatus | undefined;
        if (node.kind === "mrsRoot") {
            scope = this.#scope(node);
            status = await this.host.api.status(scope);
        } else {
            const schemas = await this.host.api.metadataSchemas(connectionId);
            if (schemas.length === 1) {
                status = await this.host.api.status(scope);
            } else if (schemas.length > 1) {
                const NEW = "New REST metadata schema...";
                const picked = await vscode.window.showQuickPick([
                    ...schemas.map((schema) => { return schema.schema_name; }),
                    NEW,
                ], { title: "Select the REST metadata schema to configure" });
                if (picked === undefined) {
                    return;
                }
                if (picked !== NEW) {
                    scope = { connectionId, metadataSchema: picked };
                    status = await this.host.api.status(scope);
                }
            } else {
                status = await this.host.api.status(scope);
            }
        }

        // A server with several schemas reports one of them; a new one is
        // what the dialog is to deploy then.
        const effective: IMrsStatus = status ?? {
            service_configured: false,
            service_enabled: true,
            service_upgradeable: false,
            service_upgrade_ignored: false,
            service_count: 0,
            service_being_upgraded: false,
            major_upgrade_required: false,
            current_metadata_version: null,
            available_metadata_version: "",
            required_rest_daemon_version: "",
            metadata_version: null,
            metadata_schema: "",
        };
        const context = configureContextOf(effective);
        const values = configureDefaults(effective);
        if (status === undefined) {
            values.metadataSchema = "";
        }

        this.#show({
            dialog: "configure",
            title: context.init
                ? "Configure Instance for MariaDB REST Service Support"
                : "MariaDB REST Service Configuration",
            values,
            context,
            save: async (saved) => {
                const statements = configureStatements(
                    saved as IConfigureValues, context as IConfigureContext);
                // A new metadata schema is named by the statement itself,
                // and may not be chosen before it exists.
                await this.host.api.run(context.init
                    ? { connectionId: scope.connectionId } : scope, statements);
            },
        }, this.#shows(scope));
    }

    public async showPrivateItems(node?: IMrsRootNode): Promise<void> {
        if (node?.kind === "mrsRoot") {
            this.host.model.setShowPrivate(node, true);
            this.host.refresh();
        }
    }

    public async hidePrivateItems(node?: IMrsRootNode): Promise<void> {
        if (node?.kind === "mrsRoot") {
            this.host.model.setShowPrivate(node, false);
            this.host.refresh();
        }
    }

    public async docs(): Promise<void> {
        await vscode.env.openExternal(vscode.Uri.parse(MRS_DOCS_URL));
    }

    // --- services ----------------------------------------------------

    async #serviceDialog(
        source: IRestSource,
        service: IMrsService | undefined,
    ): Promise<void> {
        const allApps = await source.authApps();
        const linked = service === undefined ? []
            : await source.authApps(service.full_service_path);
        const context: IServiceContext = {
            allAuthApps: allApps,
            linkedAuthApps: linked,
            ...(service === undefined
                ? {} : { existingPath: service.full_service_path }),
            ...this.#scriptContext(source),
        };
        if (context.forScript === true && service?.options === null) {
            context.defaultOptions = true;
        }

        this.#show({
            dialog: "service",
            title: service === undefined
                ? ADD_SERVICE_TITLE : "Adjust the REST Service Configuration",
            values: serviceDefaults(service, linked, allApps),
            context,
            save: async (values) => {
                await source.run(serviceStatements(
                    values as IServiceDialogValues, context));
            },
        }, source);
    }

    /**
     * Adds a REST service: to a server's REST metadata, or to an MSM
     * project, from its MariaDB REST Service row.
     */
    public async addService(node?: IMrsRootNode | IProjectRow): Promise<void> {
        const source = node === undefined ? undefined
            : await this.#sourceOf(node);
        if (source !== undefined) {
            await this.#serviceDialog(source, undefined);
        }
    }

    /**
     * Opens the REST service dialog on a service: a server's of the
     * Connections view, or a project's of the MSM Projects view, read from
     * mariadb-lsp's outline of its development script and saved there.
     */
    public async editService(
        node?: IMrsServiceNode | IProjectRestServiceRow,
    ): Promise<void> {
        if (node?.kind === "mrsService") {
            await this.#serviceDialog(this.#live(node), node.service);
        } else if (node?.kind === "restService") {
            const source = await this.#sourceOf(node);
            if (source !== undefined) {
                await this.#serviceDialog(source, await source.service(
                    node.service.full_service_path));
            }
        }
    }

    public async deleteService(
        node?: IMrsServiceNode | IProjectRestServiceRow,
    ): Promise<void> {
        if (node?.kind === "restService") {
            await this.#dropFromProject(node.projectPath,
                { kind: "service", service: node.service.full_service_path },
                dropServiceSql(node.service.full_service_path),
                "Delete REST Service");

            return;
        }
        if (node?.kind !== "mrsService") {
            return;
        }
        await this.#drop(node,
            `Are you sure the MRS service ${node.service.full_service_path} `
            + "should be deleted?",
            "Delete REST Service",
            dropServiceSql(node.service.full_service_path));
    }

    public async setCurrentService(node?: IMrsServiceNode): Promise<void> {
        if (node?.kind !== "mrsService") {
            return;
        }
        await this.#run(this.#scope(node),
            [useServiceSql(node.service.full_service_path)]);
    }

    public async linkAuthApp(node?: IMrsServiceNode): Promise<void> {
        if (node?.kind !== "mrsService") {
            return;
        }
        const scope = this.#scope(node);
        const linked = new Set((await this.host.api.authApps(scope,
            node.service.full_service_path)).map((app) => { return app.name; }));
        const apps = (await this.host.api.authApps(scope)).filter((app) => {
            return !linked.has(app.name);
        });
        if (apps.length === 0) {
            void vscode.window.showInformationMessage("Every REST "
                + "authentication app is linked to this service already.");

            return;
        }
        const picked = await vscode.window.showQuickPick(apps.map((app) => {
            return { label: app.name, description: app.auth_vendor };
        }), {
            title: "Select a REST Authentication app to link it to this service.",
            placeHolder: "Type the name of an existing REST authentication app",
        });
        if (picked === undefined) {
            return;
        }
        await this.#run(scope, [linkAuthAppSql(node.service.full_service_path,
            picked.label, true)]);
    }

    public async addAndLinkAuthApp(node?: IMrsServiceNode): Promise<void> {
        if (node?.kind === "mrsService") {
            await this.#authAppDialog(node, undefined,
                node.service.full_service_path);
        }
    }

    public async unlinkAuthApp(node?: IMrsServiceAuthAppNode): Promise<void> {
        if (node?.kind !== "mrsServiceAuthApp") {
            return;
        }
        const app = node.authApp.name;
        const service = node.service.full_service_path;
        if (!await confirm(`Are you sure the MRS authentication app "${app}" `
            + `should be unlinked from the service "${service}"?`,
        "Unlink")) {
            return;
        }
        await this.#run(this.#scope(node),
            [linkAuthAppSql(service, app, false)]);
    }

    async #createServiceSql(
        node: IMrsServiceNode,
        endpoints: string | undefined,
    ): Promise<string> {
        return await this.host.api.text(this.#scope(node),
            `SHOW CREATE REST SERVICE ${quoteServicePath(
                node.service.full_service_path)}`
            + (endpoints === undefined ? "" : ` INCLUDING ${endpoints} ENDPOINTS`));
    }

    public async copyCreateServiceSql(node?: IMrsServiceNode): Promise<void> {
        if (node?.kind === "mrsService") {
            await this.#copy(await this.#createServiceSql(node, undefined));
        }
    }

    public async copyCreateServiceSqlWithEndpoints(
        node?: IMrsServiceNode,
    ): Promise<void> {
        if (node?.kind === "mrsService") {
            await this.#copy(await this.#createServiceSql(node, "DATABASE"));
        }
    }

    public async dumpCreateServiceSql(node?: IMrsServiceNode): Promise<void> {
        if (node?.kind !== "mrsService") {
            return;
        }
        const picked = await vscode.window.showQuickPick([
            { label: "Export SQL Script Including All Endpoints", value: "ALL" },
            {
                label: "Export SQL Script Including Database Endpoints Only",
                value: "DATABASE",
            },
            {
                label: "Export SQL Script Including Database and Static "
                    + "Endpoints Only",
                value: "DATABASE AND STATIC",
            },
        ], { title: "Select the endpoints to include" });
        if (picked === undefined) {
            return;
        }
        await this.#dump(await this.#createServiceSql(node, picked.value),
            "Service", camelCase(servicePathOf(node.service)));
    }

    /**
     * Where a REST service's client SDK is dumped from.
     *
     * @param node The service's row in the Connections view, or a REST
     *             Service root where the folder names the service.
     * @param service The service's path; none for a folder that keeps it.
     *
     * @returns The server's REST metadata as an SDK's source.
     */
    #liveSdkTarget(node: IMrsNodeBase, service?: string): ISdkTarget {
        const scope = this.#scope(node);

        return {
            daemonUrl: () => { return this.#daemonUrl(node); },
            dump: async (directory, options) => {
                // The plugin works on the session's metadata schema.
                if (scope.metadataSchema !== undefined) {
                    await this.host.api.run(scope, []);
                }
                await (await this.host.tools()).dumpSdkServiceFiles(
                    scope.connectionId, directory, {
                        ...(service === undefined
                            ? {} : { url_context_root: service }),
                        ...options,
                    });
            },
            shows: this.#shows(scope),
        };
    }

    /**
     * @param projectPath The MSM project.
     * @param service The service's path, as its MSM Section 180 names it.
     *
     * @returns The project as an SDK's source (`msm.dump_rest_sdk`), which
     *          needs no server; undefined without msm.
     */
    #projectSdkTarget(projectPath: string,
        service: string): ISdkTarget | undefined {
        const project = this.host.projectRest?.(projectPath);

        return project === undefined ? undefined : {
            // The project's service is on no server: the setting's URL.
            daemonUrl: () => { return Promise.resolve(restDaemonUrl()); },
            dump: (directory, options) => {
                return project.dumpSdk(service, directory, options);
            },
            shows: project,
        };
    }

    /**
     * @param directory An SDK folder.
     *
     * @returns The options it keeps; none for a new folder.
     */
    async #storedSdkOptions(directory: string): Promise<IMrsSdkOptions> {
        return (await this.host.tools()).getSdkOptions(directory).catch(
            (): IMrsSdkOptions => { return {}; });
    }

    /**
     * Writes a REST service's client SDK to a folder the user picks: a
     * server's service from its REST metadata, or a project's of the MSM
     * Projects view from the project alone, with the same dialog.
     */
    public async exportServiceSdk(
        node?: IMrsServiceNode | IProjectRestServiceRow,
    ): Promise<void> {
        if (node?.kind !== "mrsService" && node?.kind !== "restService") {
            return;
        }
        const service = node.service;
        const sdkTarget = node.kind === "mrsService"
            ? this.#liveSdkTarget(node, service.full_service_path)
            : this.#projectSdkTarget(node.projectPath,
                service.full_service_path);
        if (sdkTarget === undefined) {
            return;
        }
        const folder = await vscode.window.showSaveDialog({
            title: "Export REST Service SDK Files...",
            saveLabel: "Export SDK Files",
            defaultUri: vscode.Uri.file(`${process.env.HOME ?? ""}/`
                + `${camelCase(servicePathOf(service))}.mrs.sdk`),
        });
        if (folder === undefined) {
            return;
        }
        const stored = await this.#storedSdkOptions(folder.fsPath);
        const values: ISdkExportValues = {
            directory: folder.fsPath,
            serviceUrl: stored.serviceUrl
                ?? `${await sdkTarget.daemonUrl()}${servicePathOf(service)}`,
            sdkLanguage: stored.sdkLanguage ?? "TypeScript",
            addAppBaseClass: stored.addAppBaseClass ?? "",
            header: stored.header ?? "",
        };

        this.#show({
            dialog: "sdkExport",
            title: `Export MRS SDK Files for ${service.full_service_path}`,
            values,
            context: { languages: SDK_LANGUAGES, baseClasses: APP_BASE_CLASSES },
            save: async (saved) => {
                const sdk = saved as ISdkExportValues;
                await sdkTarget.dump(sdk.directory, {
                    service_url: sdk.serviceUrl,
                    sdk_language: sdk.sdkLanguage,
                    ...(sdk.addAppBaseClass === ""
                        ? {} : { add_app_base_class: sdk.addAppBaseClass }),
                    ...(sdk.header === "" ? {} : { header: sdk.header }),
                });
            },
        }, sdkTarget.shows);
    }

    public async dumpServiceAsProject(node?: IMrsServiceNode): Promise<void> {
        if (node?.kind !== "mrsService") {
            return;
        }
        const scope = this.#scope(node);
        const target = await pickProjectTarget(
            camelCase(servicePathOf(node.service)));
        if (target === undefined) {
            return;
        }
        const ask = async (prompt: string, value = ""): Promise<string | undefined> => {
            return await vscode.window.showInputBox({ prompt, value });
        };
        const name = await ask("Enter the name of the REST Project",
            camelCase(servicePathOf(node.service)));
        if (name === undefined) {
            return;
        }
        const description = await ask("Enter the description of the REST Project");
        const publisher = await ask("Enter the publisher of the REST Project");
        const version = await ask("Enter the REST Project version", "1.0.0");
        if (description === undefined || publisher === undefined
            || version === undefined) {
            return;
        }
        const icon = await vscode.window.showOpenDialog({
            title: "Select the icon of the REST Project (optional)",
            canSelectMany: false,
            filters: { Images: ["jpg", "jpeg", "png", "svg", "ico"] },
        });

        if (scope.metadataSchema !== undefined) {
            await this.host.api.run(scope, []);
        }
        await (await this.host.tools()).dumpServiceProject(scope.connectionId, {
            projectPath: target.path,
            servicePath: node.service.full_service_path,
            name,
            description,
            publisher,
            version,
            ...(icon?.[0] === undefined ? {} : { iconPath: icon[0].fsPath }),
            zip: target.zip,
            overwrite: target.overwrite,
        });
    }

    public async loadProjectFromDisk(
        node?: IMrsRootNode | IMrsServiceNode,
    ): Promise<void> {
        if (node === undefined) {
            return;
        }
        const scope = this.#scope(node);
        const picked = await vscode.window.showOpenDialog({
            title: "Load REST Project",
            canSelectFiles: true,
            canSelectFolders: true,
            canSelectMany: false,
            filters: { "REST Project": ["zip"] },
        });
        if (picked?.[0] === undefined) {
            return;
        }
        if (scope.metadataSchema !== undefined) {
            await this.host.api.run(scope, []);
        }
        await (await this.host.tools()).loadServiceProject(scope.connectionId,
            picked[0].fsPath);
        this.host.refresh();
    }

    public async loadServiceFromDisk(node?: IMrsRootNode): Promise<void> {
        if (node === undefined) {
            return;
        }
        const scope = this.#scope(node);
        const picked = await vscode.window.showOpenDialog({
            title: "Load REST Service SQL Script",
            canSelectMany: false,
            filters: { "REST SQL": ["sql"] },
        });
        if (picked?.[0] === undefined) {
            return;
        }
        const asPath = await vscode.window.showInputBox({
            prompt: "Create the REST service under another request path "
                + "(leave empty to use the one in the script)",
        });
        if (asPath === undefined) {
            return;
        }
        if (scope.metadataSchema !== undefined) {
            await this.host.api.run(scope, []);
        }
        await (await this.host.tools()).loadService(scope.connectionId,
            picked[0].fsPath, asPath.trim() === "" ? undefined : asPath.trim());
        this.host.refresh();
    }

    // --- REST schemas -------------------------------------------------

    async #schemaDialog(
        source: IRestSource,
        dbSchema: string,
        service: IMrsService | undefined,
        schema: IMrsSchemaNode["schema"] | undefined,
    ): Promise<void> {
        const services = await source.services();
        if (services.length === 0) {
            void vscode.window.showErrorMessage(
                "Please create a REST Service before adding a DB Schema.");

            return;
        }
        // A new one can be created with REST objects for any of the
        // database schema's objects at once. Where they cannot be listed,
        // it can still be created on its own, without that tab.
        let dbObjects: IDbObject[] | undefined;
        if (schema === undefined) {
            try {
                dbObjects = await source.dbObjects(dbSchema);
            } catch (error) {
                const message = errorText(error);
                this.host.log("Failed to list the objects of "
                    + `\`${dbSchema}\`: ${message}`);
                void vscode.window.showWarningMessage("MariaDB: The objects "
                    + `of \`${dbSchema}\` could not be listed, so the REST `
                    + `schema is created without REST objects: ${message}`);
            }
        }
        const context: ISchemaContext = {
            services: services.map((candidate) => {
                return candidate.full_service_path;
            }),
            ...(schema === undefined
                ? (dbObjects === undefined ? {} : { dbObjects })
                : { existingPath: schema.request_path,
                    ...(service === undefined
                        ? {} : { existingService: service.full_service_path }) }),
            ...this.#scriptContext(source),
        };

        this.#show({
            dialog: "schema",
            title: schema === undefined
                ? "Create REST Schema from Database Schema"
                : "Adjust the REST Schema Configuration",
            values: schemaDefaults(services, schema, dbSchema,
                service?.full_service_path),
            context,
            save: async (values) => {
                const fields = values as ISchemaDialogValues;
                const ticked = (context.dbObjects ?? []).filter((object) => {
                    return fields.restObjects.includes(dbObjectKey(object));
                });
                // The objects listed are the database schema's the dialog
                // opened on; under another one they could be missing, or
                // be other objects of the same name.
                if (ticked.length > 0 && fields.dbSchema.trim() !== dbSchema) {
                    throw new Error("The REST objects ticked are those of "
                        + `\`${dbSchema}\`. Untick them to use another `
                        + "database schema.");
                }
                // Read before anything is created, so a database object
                // that cannot be read stops the save with nothing done;
                // all of them in one round trip.
                const columns = await source.columnsOfEach(
                    ticked.map((object) => {
                        return {
                            objectType: object.type, schema: dbSchema,
                            name: object.name,
                        };
                    }));
                const objects = ticked.map((object, index) => {
                    return { object, columns: columns[index]! };
                });
                // One run, so one action: the schema's row, with each
                // statement - the schema's, then each object's - a row
                // under it.
                await source.run([
                    ...schemaStatements(fields, context),
                    ...schemaObjectStatements(fields, objects,
                        source.forScript),
                ]);
            },
        }, source);
    }

    /**
     * Adds a database schema to a REST service: a live one of the
     * Connections view, or a project's of the MSM Projects view.
     */
    public async addSchema(
        node?: ISchemaNode | (ISchemaRow & IProjectRow),
    ): Promise<void> {
        if (node?.kind !== "schema") {
            return;
        }
        const source = await this.#sourceOf(node);
        if (source !== undefined) {
            await this.#schemaDialog(source, node.schema, undefined, undefined);
        }
    }

    /**
     * Opens the REST schema dialog on a REST schema: a server's of the
     * Connections view, or a project's of the MSM Projects view, read from
     * mariadb-lsp's outline of its development script and saved there.
     */
    public async editSchema(
        node?: IMrsSchemaNode | IProjectRestSchemaRow,
    ): Promise<void> {
        if (node?.kind === "mrsSchema") {
            await this.#schemaDialog(this.#live(node), node.schema.name,
                node.service, node.schema);
        } else if (node?.kind === "restSchema") {
            const source = await this.#sourceOf(node);
            if (source !== undefined) {
                const schema = await source.schema(
                    node.service.full_service_path, node.schema.request_path);
                await this.#schemaDialog(source, schema.name, node.service,
                    schema);
            }
        }
    }

    public async deleteSchema(
        node?: IMrsSchemaNode | IProjectRestSchemaRow,
    ): Promise<void> {
        if (node?.kind === "restSchema") {
            await this.#dropFromProject(node.projectPath, { kind: "schema",
                service: node.service.full_service_path,
                schema: node.schema.request_path },
            dropSchemaSql(node.schema.request_path,
                node.service.full_service_path), "Delete REST Schema");

            return;
        }
        if (node?.kind !== "mrsSchema") {
            return;
        }
        await this.#drop(node,
            `Are you sure the MRS schema ${node.schema.request_path} should `
            + "be deleted?",
            "Delete REST Schema",
            dropSchemaSql(node.schema.request_path,
                node.service.full_service_path));
    }

    async #createSchemaSql(node: IMrsSchemaNode): Promise<string> {
        return await this.host.api.text(this.#scope(node),
            `SHOW CREATE REST SCHEMA ${quoteRequestPath(node.schema.request_path)}`
            + ` ON SERVICE ${quoteServicePath(node.service.full_service_path)}`);
    }

    public async copyCreateSchemaSql(node?: IMrsSchemaNode): Promise<void> {
        if (node?.kind === "mrsSchema") {
            await this.#copy(await this.#createSchemaSql(node));
        }
    }

    public async dumpCreateSchemaSql(node?: IMrsSchemaNode): Promise<void> {
        if (node?.kind === "mrsSchema") {
            await this.#dump(await this.#createSchemaSql(node), "Schema",
                `${camelCase(node.schema.request_path)}.`
                + camelCase(servicePathOf(node.service)));
        }
    }

    // --- REST objects -------------------------------------------------

    /**
     * Loads the referenced tables of every enabled reference of a
     * document, so the dialog shows what is stored.
     */
    async #loadStoredReferences(
        source: IRestSource,
        document: IMappingDocument,
        stored: IMrsDataMappingField[],
    ): Promise<IMappingDocument> {
        let fields = document.fields;
        const tables = [`${document.dbSchema}.${document.dbObject}`];
        for (let round = 0; round < 8; round += 1) {
            const pending = referencesToLoad(fields);
            if (pending.length === 0) {
                break;
            }
            for (const field of pending) {
                const mapping = field.reference!.mapping;
                const columns = await source.columns("TABLE",
                    mapping.referenced_schema, mapping.referenced_table);
                fields = updateField(fields, field.key, (current) => {
                    return loadReference(current, columns.columns ?? [],
                        stored, tables);
                });
            }
        }

        return { ...document, fields };
    }

    async #objectDialog(
        source: IRestSource,
        service: IMrsService,
        schema: IMrsSchemaNode["schema"],
        object: IMrsObjectNode["object"] | undefined,
        newObject?: { name: string; objectType: string },
    ): Promise<void> {
        const objectType = object?.object_type ?? newObject!.objectType;
        const dbObject = object?.name ?? newObject!.name;
        // A script's statement may name no schema: its REST schema's.
        const dbSchema = object === undefined || object.schema_name === ""
            ? schema.name : object.schema_name;
        const stored = object === undefined ? undefined
            : await source.object(object.object_type,
                service.full_service_path, schema.request_path,
                object.request_path);
        // The tree's row may be old, and a project's has no page size.
        const pageSize = object === undefined ? null
            : (await source.schema(service.full_service_path,
                schema.request_path)).items_per_page;
        const columns = await source.columns(objectType, dbSchema, dbObject);
        const mappings = stored?.data_mappings ?? [];
        let document = buildDocument(objectType, dbSchema, dbObject, columns,
            mappings, defaultClassName(service.full_service_path,
                schema.request_path, dbObject));
        const storedFields = mappings.flatMap((mapping) => {
            return mapping.fields;
        });
        document = await this.#loadStoredReferences(source, document,
            storedFields);

        const services = await source.services();
        const schemas: Record<string, string[]> = {};
        for (const candidate of services) {
            schemas[candidate.full_service_path] = (await source.schemas(
                candidate.full_service_path)).map((item) => {
                return item.request_path;
            });
        }
        const context: IObjectContext = {
            services: services.map((candidate) => {
                return candidate.full_service_path;
            }),
            schemas,
            ...(object === undefined ? {} : {
                existingPath: object.request_path,
                paged: (stored?.items_per_page ?? null) !== null,
                cached: hasCacheTime(stored?.options),
            }),
            ...this.#scriptContext(source),
        };

        this.#show({
            dialog: "object",
            title: object === undefined
                ? "Enter Configuration Values for the New REST Object"
                : "Adjust the REST Object Configuration",
            values: objectDefaults(stored ?? {
                name: dbObject,
                object_type: objectType as MrsObjectType,
            }, document, service.full_service_path, schema.request_path,
            pageSize),
            context,
            save: async (values) => {
                // In a script, the edited object's statement is where its
                // new one goes, whatever path that names.
                await source.run(objectStatements(
                    values as IObjectDialogValues, context),
                object === undefined ? undefined : {
                    servicePath: service.full_service_path,
                    schemaPath: schema.request_path,
                    requestPath: object.request_path,
                });
            },
            loadColumns: async (refSchema, table) => {
                return await source.columns("TABLE", refSchema, table);
            },
        }, source);
    }

    /**
     * Adds a table, view, procedure or function to REST: a live one of the
     * Connections view, or a project's of the MSM Projects view.
     */
    public async addDbObject(
        node?: IObjectNode | (IObjectRow & IProjectRow),
    ): Promise<void> {
        if (node?.kind !== "object") {
            return;
        }
        const objectType = node.objectType.toUpperCase();
        if (!["TABLE", "VIEW", "PROCEDURE", "FUNCTION"].includes(objectType)) {
            void vscode.window.showErrorMessage(`The database object type `
                + `'${node.objectType}' is not supported at this time`);

            return;
        }
        const source = await this.#sourceOf(node);
        if (source === undefined) {
            return;
        }
        const services = await source.services();
        if (services.length === 0) {
            void vscode.window.showErrorMessage(
                "Please create a REST Service before adding DB Objects.");

            return;
        }
        let service = services.length === 1 ? services[0]
            : services.find((candidate) => { return candidate.is_current === true; });
        if (service === undefined) {
            const picked = await vscode.window.showQuickPick(
                services.map((candidate) => {
                    return { label: candidate.full_service_path, candidate };
                }), { title: "Select the REST service to add the object to" });
            if (picked === undefined) {
                void vscode.window.showErrorMessage("No REST Service selected.");

                return;
            }
            service = picked.candidate;
        }

        let schema = (await source.schemas(service.full_service_path))
            .find((candidate) => {
                return candidate.name === node.schema;
            });
        if (schema === undefined) {
            const answer = await vscode.window.showInformationMessage(
                `The database schema ${node.schema} has not been added to the `
                + "REST Service. Do you want to add the schema now?",
                { modal: true }, "Yes");
            if (answer !== "Yes") {
                return;
            }
            await source.run([plainSchemaSql(service.full_service_path,
                node.schema, requestPathFor(node.schema, "schema"),
                source.forScript)]);
            source.saved();
            schema = (await source.schemas(service.full_service_path))
                .find((candidate) => {
                    return candidate.name === node.schema;
                });
            if (schema === undefined) {
                return;
            }
        }

        await this.#objectDialog(source, service, schema, undefined,
            { name: node.name, objectType });
    }

    /**
     * Opens the REST Object dialog on a REST object: a server's of the
     * Connections view, or a project's of the MSM Projects view, read back
     * from its statement in the project's MSM Section 180 and saved there.
     */
    public async editDbObject(
        node?: IMrsObjectNode | IProjectRestObjectRow,
    ): Promise<void> {
        if (node?.kind === "mrsObject") {
            await this.#objectDialog(this.#live(node), node.service,
                node.schema, node.object);
        } else if (node?.kind === "restObject") {
            const source = await this.#sourceOf(node);
            if (source !== undefined) {
                await this.#objectDialog(source, node.service, node.schema,
                    node.object);
            }
        }
    }

    /**
     * Opens the REST Object dialog on a project's REST object by its paths,
     * as a diagram's REST object figure names it.
     *
     * @param projectPath The project.
     * @param servicePath The object's REST service.
     * @param schemaPath Its REST schema.
     * @param requestPath Its path.
     */
    public async editProjectRestObject(
        projectPath: string,
        servicePath: string,
        schemaPath: string,
        requestPath: string,
    ): Promise<void> {
        const source = this.host.projectRest?.(projectPath);
        if (source === undefined) {
            return;
        }
        const what = `REST object ${servicePath}${schemaPath}${requestPath}`
            + " in the project's development script";
        let service: IMrsService;
        let schema: IMrsSchema;
        let object: IMrsObject;
        try {
            service = found(await source.services(), (candidate) => {
                return samePath(candidate.full_service_path, servicePath);
            }, what);
            schema = found(await source.schemas(service.full_service_path),
                (candidate) => {
                    return samePath(candidate.request_path, schemaPath);
                }, what);
            object = found(await source.objects(service.full_service_path,
                schema.request_path), (candidate) => {
                return samePath(candidate.request_path, requestPath);
            }, what);
        } catch (error) {
            void vscode.window.showErrorMessage((error as Error).message);

            return;
        }
        await this.#objectDialog(source, service, schema, object);
    }

    public async deleteDbObject(
        node?: IMrsObjectNode | IProjectRestObjectRow,
    ): Promise<void> {
        if (node?.kind === "restObject") {
            await this.#dropFromProject(node.projectPath, { kind: "object",
                service: node.service.full_service_path,
                schema: node.schema.request_path,
                object: node.object.request_path },
            dropObjectSql(node.object.object_type, node.object.request_path,
                node.service.full_service_path, node.schema.request_path),
            "Delete REST Object");

            return;
        }
        if (node?.kind !== "mrsObject") {
            return;
        }
        await this.#drop(node,
            "Are you sure you want to delete the REST DB Object "
            + `${node.object.request_path}?`,
            "Delete DB Object",
            dropObjectSql(node.object.object_type, node.object.request_path,
                node.service.full_service_path, node.schema.request_path));
    }

    async #objectUrl(node: IMrsObjectNode): Promise<string> {
        return `${await this.#daemonUrl(node)}${servicePathOf(node.service)}`
            + `${node.schema.request_path}${node.object.request_path}`;
    }

    public async copyDbObjectRequestPath(node?: IMrsObjectNode): Promise<void> {
        if (node?.kind === "mrsObject") {
            await vscode.env.clipboard.writeText(await this.#objectUrl(node));
            void vscode.window.showInformationMessage(
                "The DB Object Path was copied to the system clipboard");
        }
    }

    public async openDbObjectRequestPath(node?: IMrsObjectNode): Promise<void> {
        if (node?.kind === "mrsObject") {
            await vscode.env.openExternal(vscode.Uri.parse(await this.#objectUrl(node)));
        }
    }

    async #createObjectSql(node: IMrsObjectNode): Promise<string> {
        return await this.host.api.text(this.#scope(node),
            `SHOW CREATE REST ${objectKeyword(node.object.object_type)} `
            + quoteRequestPath(node.object.request_path)
            + serviceSchemaSelector(node.service.full_service_path,
                node.schema.request_path));
    }

    public async copyCreateDbObjectSql(node?: IMrsObjectNode): Promise<void> {
        if (node?.kind === "mrsObject") {
            await this.#copy(await this.#createObjectSql(node));
        }
    }

    public async dumpCreateDbObjectSql(node?: IMrsObjectNode): Promise<void> {
        if (node?.kind === "mrsObject") {
            await this.#dump(await this.#createObjectSql(node), "Object",
                `${camelCase(node.object.request_path)}.`
                + camelCase(node.schema.request_path));
        }
    }

    // --- content sets ------------------------------------------------

    async #contentSetDialog(
        node: IMrsNodeBase,
        service: IMrsService | undefined,
        contentSet: IMrsContentSetNode["contentSet"] | undefined,
        directory = "",
        openApiUi = false,
    ): Promise<void> {
        const scope = this.#scope(node);
        const services = await this.host.api.services(scope);
        if (services.length === 0) {
            void vscode.window.showErrorMessage(
                "Please create a REST Service before adding a content set.");

            return;
        }
        const context: IContentSetContext = {
            services: services.map((candidate) => {
                return candidate.full_service_path;
            }),
            ...(contentSet === undefined
                ? {} : { existingPath: contentSet.request_path }),
            ...(openApiUi ? { openApiUi } : {}),
        };
        const tools = await this.host.tools();

        this.#show({
            dialog: "contentSet",
            title: openApiUi
                ? "Deploy the OpenAPI Web UI"
                : contentSet === undefined
                    ? "Enter Configuration Values for the New MRS Static Content Set"
                    : "Adjust the MRS Static Content Set Configuration",
            // The UI of the service it was asked on, not the current one.
            values: openApiUi && service !== undefined
                ? openApiUiDefaults(services, service.full_service_path)
                : contentSetDefaults(services, contentSet,
                    service?.full_service_path, directory),
            context,
            save: async (saved) => {
                const values = saved as IContentSetDialogValues;
                if (contentSet !== undefined) {
                    // Its files' authentication follows the set's, which
                    // takes the metadata schema's name.
                    const metadataSchema = changesContentSetAuth(values,
                        contentSet)
                        ? scope.metadataSchema
                            ?? (await this.host.api.status(scope)).metadata_schema
                        : undefined;
                    await this.host.api.run(scope, contentSetStatements(
                        values, context, contentSet, metadataSchema));

                    return;
                }

                // One action in the Actions tab, however long the upload
                // takes: the upload and the settings are its steps.
                const path = values.requestPath.trim();
                await this.host.api.group(scope.connectionId,
                    words(`Creating REST Content Set '${path}'`,
                        `Created REST Content Set '${path}'`),
                    async () => {
                        if (scope.metadataSchema !== undefined) {
                            await this.host.api.run(scope, []);
                        }
                        const upload = openApiUi
                            ? await tools.loadOpenApiUi(scope.connectionId,
                                path, values.servicePath, values.requiresAuth)
                            : await tools.loadContentSet(
                                scope.connectionId, values.directory, path,
                                values.servicePath, values.ignoreList,
                                values.loadScripts ? undefined : false,
                                values.requiresAuth);
                        // The upload makes the set as the plugin does; its
                        // settings are this dialog's, applied once it
                        // exists.
                        const created = (await this.host.api.contentSets(
                            scope, values.servicePath)).find((candidate) => {
                            return candidate.request_path === path;
                        });
                        await this.host.api.run(scope, contentSetStatements(
                            values, { ...context, existingPath: path },
                            created));

                        return upload;
                    },
                    (upload) => { return counted(upload.files.length, "file"); });
            },
            analyzeFolder: async (folder, ignoreList) => {
                const language = await tools.folderScriptLanguage(folder,
                    ignoreList);
                if (language === undefined) {
                    return {};
                }

                return {
                    language,
                    definitions: await tools.folderScriptDefinitions(folder,
                        ignoreList),
                };
            },
        }, this.#shows(scope));
    }

    public async addContentSet(node?: IMrsServiceNode): Promise<void> {
        if (node?.kind === "mrsService") {
            await this.#contentSetDialog(node, node.service, undefined);
        }
    }

    /**
     * Deploys a service's OpenAPI UI: a content set of Swagger UI, which
     * the MCP server downloads and patches to show the service's OpenAPI
     * catalog. The content set dialog asks where and how it is served.
     */
    public async deployOpenApiUi(node?: IMrsServiceNode): Promise<void> {
        if (node?.kind === "mrsService") {
            await this.#contentSetDialog(node, node.service, undefined, "",
                true);
        }
    }

    /** Uploads a folder of the Explorer as a content set. */
    public async addFolderAsContentSet(folder?: vscode.Uri): Promise<void> {
        if (folder === undefined) {
            return;
        }
        const connected = this.host.connections.openConnections;
        if (connected.length === 0) {
            void vscode.window.showErrorMessage("Please open a connection with "
                + "the MariaDB REST Service configured in the Connections "
                + "view first.");

            return;
        }
        const uri = connected.length === 1 ? connected[0]
            : (await vscode.window.showQuickPick(connected, {
                title: "Select the connection to upload the folder to",
            }));
        if (uri === undefined) {
            return;
        }
        const root = await this.#rootOf(uri);
        if (root !== undefined) {
            await this.#contentSetDialog(root, undefined, undefined,
                folder.fsPath);
        }
    }

    public async editContentSet(node?: IMrsContentSetNode): Promise<void> {
        if (node?.kind === "mrsContentSet") {
            await this.#contentSetDialog(node, node.service, node.contentSet);
        }
    }

    public async deleteContentSet(node?: IMrsContentSetNode): Promise<void> {
        if (node?.kind !== "mrsContentSet") {
            return;
        }
        await this.#drop(node,
            "Are you sure you want to drop the static content set "
            + `${node.contentSet.request_path}?`,
            "Delete Static Content Set",
            dropContentSetSql(node.contentSet.request_path,
                node.service.full_service_path));
    }

    public async openContentSetRequestPath(
        node?: IMrsContentSetNode,
    ): Promise<void> {
        if (node?.kind === "mrsContentSet") {
            await vscode.env.openExternal(vscode.Uri.parse(
                `${await this.#daemonUrl(node)}${servicePathOf(node.service)}`
                + `${node.contentSet.request_path}/`));
        }
    }

    async #createContentSetSql(node: IMrsContentSetNode): Promise<string> {
        return await this.host.api.text(this.#scope(node),
            "SHOW CREATE REST CONTENT SET "
            + `${quoteRequestPath(node.contentSet.request_path)} ON SERVICE `
            + quoteServicePath(node.service.full_service_path));
    }

    public async copyCreateContentSetSql(
        node?: IMrsContentSetNode,
    ): Promise<void> {
        if (node?.kind === "mrsContentSet") {
            await this.#copy(await this.#createContentSetSql(node));
        }
    }

    public async dumpCreateContentSetSql(
        node?: IMrsContentSetNode,
    ): Promise<void> {
        if (node?.kind === "mrsContentSet") {
            await this.#dump(await this.#createContentSetSql(node),
                "Content Set", `${camelCase(node.contentSet.request_path)}.`
                + camelCase(servicePathOf(node.service)));
        }
    }

    public async openContentFileRequestPath(
        node?: IMrsContentFileNode,
    ): Promise<void> {
        if (node?.kind === "mrsContentFile") {
            await vscode.env.openExternal(vscode.Uri.parse(
                `${await this.#daemonUrl(node)}${servicePathOf(node.service)}`
                + `${node.contentSet.request_path}${node.file.request_path}`));
        }
    }

    public async copyCreateContentFileSql(
        node?: IMrsContentFileNode,
    ): Promise<void> {
        if (node?.kind === "mrsContentFile") {
            await this.#copy(await this.host.api.text(this.#scope(node),
                "SHOW CREATE REST CONTENT FILE "
                + `${quoteRequestPath(node.file.request_path)} ON SERVICE `
                + `${quoteServicePath(node.service.full_service_path)} `
                + "CONTENT SET "
                + quoteRequestPath(node.contentSet.request_path)));
        }
    }

    public async deleteContentFile(node?: IMrsContentFileNode): Promise<void> {
        if (node?.kind !== "mrsContentFile") {
            return;
        }
        await this.#drop(node,
            `Are you sure you want to delete the content file `
            + `${node.file.request_path}?`,
            "Delete Content File",
            dropContentFileSql(node.file.request_path,
                node.service.full_service_path, node.contentSet.request_path));
    }

    // --- auth apps and users -----------------------------------------

    async #authAppDialog(
        node: IMrsNodeBase,
        app: IMrsAuthAppNode["authApp"] | undefined,
        linkToService?: string,
    ): Promise<void> {
        const scope = this.#scope(node);
        const [vendors, roles] = [
            await this.host.api.authVendors(scope),
            await this.host.api.roles(scope),
        ];
        const context: IAuthAppContext = {
            vendors: vendors.map((vendor) => {
                return { id: vendor.id, name: vendor.name };
            }),
            roles: roles.map((role) => { return role.caption; }),
            hasSecret: app?.has_app_secret ?? false,
            ...(app === undefined ? {} : { existingName: app.name }),
            ...(linkToService === undefined ? {} : { linkToService }),
        };

        this.#show({
            dialog: "authApp",
            title: app === undefined
                ? "Enter Configuration Values for the New MRS Authentication App"
                : "Adjust the MRS Authentication App Configuration",
            values: authAppDefaults(app, roles),
            context,
            save: async (values) => {
                await this.host.api.run(scope, authAppStatements(
                    values as IAuthAppDialogValues, context));
            },
        }, this.#shows(scope));
    }

    public async addAuthApp(node?: IMrsAuthAppGroupNode): Promise<void> {
        if (node !== undefined) {
            await this.#authAppDialog(node, undefined);
        }
    }

    public async editAuthApp(
        node?: IMrsAuthAppNode | IMrsServiceAuthAppNode,
    ): Promise<void> {
        if (node?.kind === "mrsAuthApp" || node?.kind === "mrsServiceAuthApp") {
            await this.#authAppDialog(node, node.authApp);
        }
    }

    public async deleteAuthApp(node?: IMrsAuthAppNode): Promise<void> {
        if (node?.kind !== "mrsAuthApp") {
            return;
        }
        await this.#drop(node,
            `Are you sure the MRS authentication app ${node.authApp.name} `
            + "should be deleted?",
            "Delete Authentication App",
            dropAuthAppSql(node.authApp.name));
    }

    async #createAuthAppSql(
        node: IMrsAuthAppNode | IMrsServiceAuthAppNode,
    ): Promise<string> {
        return await this.host.api.text(this.#scope(node),
            `SHOW CREATE REST AUTH APP ${quoteText(node.authApp.name)}`);
    }

    public async copyCreateAuthAppSql(
        node?: IMrsAuthAppNode | IMrsServiceAuthAppNode,
    ): Promise<void> {
        if (node?.kind === "mrsAuthApp" || node?.kind === "mrsServiceAuthApp") {
            await this.#copy(await this.#createAuthAppSql(node));
        }
    }

    public async dumpCreateAuthAppSql(
        node?: IMrsAuthAppNode | IMrsServiceAuthAppNode,
    ): Promise<void> {
        if (node?.kind === "mrsAuthApp" || node?.kind === "mrsServiceAuthApp") {
            await this.#dump(await this.#createAuthAppSql(node),
                "Auth App", camelCase(node.authApp.name));
        }
    }

    async #userDialog(
        node: IMrsNodeBase,
        app: IMrsAuthAppNode["authApp"],
        user: IMrsUserNode["user"] | undefined,
    ): Promise<void> {
        const scope = this.#scope(node);
        const roles = await this.host.api.roles(scope);
        const full = user === undefined || user.name === null ? user
            : await this.host.api.user(scope, user.name, app.name);
        const defaultRole = roles.find((role) => {
            return role.id === app.default_role_id;
        })?.caption;
        const values = userDefaults(full, defaultRole);
        const context: IUserContext = {
            authApp: app.name,
            authAppVendorId: app.auth_vendor_id,
            allRoles: roles.map((role) => { return role.caption; }),
            roleServices: Object.fromEntries(roles.map((role) => {
                return [role.caption, role.specific_to_service ?? null];
            })),
            existingRoles: user === undefined ? [] : values.roles,
            hasPassword: full?.has_password ?? false,
            ...(user?.name === undefined || user.name === null
                ? {} : { existingName: user.name }),
        };

        this.#show({
            dialog: "user",
            title: user === undefined
                ? "Enter new MariaDB REST User Values" : "Adjust the REST User",
            values,
            context,
            save: async (saved) => {
                const userValues = saved as IUserDialogValues;
                await this.host.api.run(scope, userStatements(userValues,
                    context));
            },
        }, this.#shows(scope));
    }

    public async addUser(node?: IMrsAuthAppNode): Promise<void> {
        if (node?.kind === "mrsAuthApp") {
            await this.#userDialog(node, node.authApp, undefined);
        }
    }

    public async editUser(node?: IMrsUserNode): Promise<void> {
        if (node?.kind === "mrsUser") {
            await this.#userDialog(node, node.authApp, node.user);
        }
    }

    public async deleteUser(node?: IMrsUserNode): Promise<void> {
        if (node?.kind !== "mrsUser" || node.user.name === null) {
            return;
        }
        await this.#drop(node,
            `Are you sure the MRS user ${node.user.name} should be deleted?`,
            "Delete User",
            dropUserSql(node.user.name, node.authApp.name));
    }

    async #createUserSql(node: IMrsUserNode): Promise<string> {
        return await this.host.api.text(this.#scope(node),
            `SHOW CREATE REST USER ${userRef(node.user.name ?? "",
                node.authApp.name)}`);
    }

    public async copyCreateUserSql(node?: IMrsUserNode): Promise<void> {
        if (node?.kind === "mrsUser") {
            await this.#copy(await this.#createUserSql(node));
        }
    }

    public async dumpCreateUserSql(node?: IMrsUserNode): Promise<void> {
        if (node?.kind === "mrsUser") {
            await this.#dump(await this.#createUserSql(node), "User",
                `${camelCase(node.user.name ?? "user")}.`
                + camelCase(node.authApp.name));
        }
    }

    // --- REST Daemons -------------------------------------------------

    public async deleteDaemon(node?: IMrsDaemonNode): Promise<void> {
        if (node?.kind !== "mrsDaemon") {
            return;
        }
        await this.#drop(node,
            `Are you sure the MariaDB REST Daemon ${node.daemon.address || node.daemon.name} `
            + "should be deleted?",
            "Delete REST Daemon",
            dropDaemonSql(node.daemon.id));
    }

    // --- the Explorer --------------------------------------------------

    /** Writes an SDK folder's files again, with the options it keeps. */
    public async rebuildMrsSdk(folder?: vscode.Uri): Promise<void> {
        if (folder === undefined) {
            return;
        }
        // A folder an MSM project's service was dumped to is written again
        // from the project, which needs no server.
        const made = msmProjectOf(await this.#storedSdkOptions(folder.fsPath),
            folder.fsPath);
        if (made !== undefined) {
            const project = this.#projectSdkTarget(made.path, made.service);
            // No source at all: MSM projects are not open to this command;
            // a project moved or gone is said by the dump itself.
            if (project === undefined) {
                throw new Error(`The SDK in ${folder.fsPath} was made from `
                    + `the MSM project ${made.path}, and MSM projects are `
                    + "not available here.");
            }
            await project.dump(folder.fsPath, {});

            return;
        }
        const connected = this.host.connections.openConnections;
        const uri = connected.length <= 1 ? connected[0]
            : await vscode.window.showQuickPick(connected, {
                title: "Select the connection the REST service is on",
            });
        if (uri === undefined) {
            void vscode.window.showErrorMessage("Please open a connection with "
                + "the MariaDB REST Service configured in the Connections "
                + "view first.");

            return;
        }
        const root = await this.#rootOf(uri);
        if (root === undefined) {
            return;
        }
        await this.#liveSdkTarget(root).dump(folder.fsPath, {});
    }

    // --- a notebook's REST SDK -----------------------------------------

    /**
     * Opens the dialog a notebook's REST SDK asks for, as the old runtime's
     * functions did: on the service, schema or object of the notebook's
     * connection its id names, read as the Connections view reads them.
     *
     * @param uri The notebook's connection.
     * @param dialog The function that asked for it.
     * @param id The service, schema or object; none to add a service.
     * @param directory The folder a new content set is made of, if given.
     *
     * @returns Once the dialog is up.
     *
     * @throws Where the connection has no REST metadata, or nothing of
     *         that id.
     */
    public async openForNotebook(
        uri: string,
        dialog: RestDialogCall,
        id?: string,
        directory?: string,
    ): Promise<void> {
        if (id === undefined) {
            if (dialog !== "mrsEditService") {
                throw new Error(`${dialog} needs the id of what it is for.`);
            }
            const root = await this.#rootOf(uri);
            if (root !== undefined) {
                await this.addService(root);
            }

            return;
        }

        const services = await this.#servicesOf(uri);
        const service = (): IMrsServiceNode => {
            return orThrow(services.find((each) => {
                return sameId(each.service.id, id);
            }), `There is no REST service ${id} on ${uri}.`);
        };
        switch (dialog) {
            case "mrsEditService": {
                await this.editService(service());
                break;
            }

            case "mrsExportServiceSdk": {
                await this.exportServiceSdk(service());
                break;
            }

            case "mrsAddContentSet": {
                const node = service();
                await this.#contentSetDialog(node, node.service, undefined,
                    directory ?? "");
                break;
            }

            case "mrsEditSchema": {
                await this.editSchema(orThrow((await this.#schemasOf(services))
                    .find((each) => { return sameId(each.schema.id, id); }),
                `There is no REST schema ${id} on ${uri}.`));
                break;
            }

            case "mrsEditDbObject": {
                const objects = (await Promise.all((await this.#schemasOf(
                    services)).map(async (schema) => {
                    return await this.host.model.getChildren(schema);
                }))).flat().filter((child): child is IMrsObjectNode => {
                    return child.kind === "mrsObject";
                });
                await this.editDbObject(orThrow(objects.find((each) => {
                    return sameId(each.object.id, id);
                }), `There is no REST object ${id} on ${uri}.`));
                break;
            }
        }
    }

    /**
     * @param uri A connection, which this opens.
     *
     * @returns The REST metadata roots of its every metadata schema.
     */
    async #rootsOf(uri: string): Promise<IMrsRootNode[]> {
        await this.host.connections.connect(uri, UI_BACKEND_SESSION);

        return (await this.host.model.rootsOf(uri)).filter(
            (root): root is IMrsRootNode => { return root.kind === "mrsRoot"; });
    }

    /**
     * @param uri A connection, which this opens.
     *
     * @returns The REST services of its every metadata schema, the private
     *          ones too: the SDK names any of them.
     */
    async #servicesOf(uri: string): Promise<IMrsServiceNode[]> {
        const roots = await this.#rootsOf(uri);
        if (roots.length === 0) {
            throw new Error(`${NOT_CONFIGURED} on ${uri}.`);
        }

        return (await Promise.all(roots.map(async (root) => {
            return await this.host.model.getChildren(
                { ...root, showPrivate: true });
        }))).flat().filter((child): child is IMrsServiceNode => {
            return child.kind === "mrsService";
        });
    }

    /**
     * @param services REST services, the private ones shown.
     *
     * @returns Their REST schemas, as the tree reads them.
     */
    async #schemasOf(services: IMrsServiceNode[]): Promise<IMrsSchemaNode[]> {
        return (await Promise.all(services.map(async (service) => {
            return await this.host.model.getChildren(service);
        }))).flat().filter((child): child is IMrsSchemaNode => {
            return child.kind === "mrsSchema";
        });
    }
}

/**
 * @param value What was looked for.
 * @param missing The error where it was not found.
 *
 * @returns The value.
 *
 * @throws Where it is undefined.
 */
const orThrow = <T>(value: T | undefined, missing: string): T => {
    if (value === undefined) {
        throw new Error(missing);
    }

    return value;
};

/**
 * Compares two REST metadata ids, whichever of their forms each is in: a
 * UUID with or without hyphens, or `0x` and its hex digits - the SDK's
 * and the FORMAT=JSON listings' may differ.
 *
 * @param a One id.
 * @param b The other.
 *
 * @returns Whether they are the same.
 */
export const sameId = (a: string, b: string): boolean => {
    const plain = (id: string): string => {
        return id.trim().toLowerCase().replace(/^0x/, "").replace(/-/g, "");
    };

    return plain(a) === plain(b);
};
