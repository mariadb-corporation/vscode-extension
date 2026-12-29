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

import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    ConnectionManager,
    UI_BACKEND_SESSION,
} from "../../connections/connectionManager.js";
import type { IToolCaller } from "../../mcp/mariaDbApi.js";
import type { IToolResult } from "../../mcp/protocol.js";
import type { IMrsAction } from "../../mrs/mrsActions.js";
import {
    columnsSql,
    dbObjectsSql,
    MRS_TOOL_TIMEOUT_MS,
    MRS_UPLOAD_TIMEOUT_MS,
    MrsApi,
    RestToolsApi,
} from "../../mrs/mrsApi.js";
import {
    MRS_DOCS_URL,
    MrsCommands,
    restDaemonUrl,
    sameId,
} from "../../mrs/mrsCommands.js";
import {
    MrsDialogPanel,
    type IMrsDialogSpec,
} from "../../mrs/mrsDialogPanel.js";
import type {
    IAuthAppContext,
    IAuthAppDialogValues,
    IConfigureValues,
    IContentSetDialogValues,
    IObjectContext,
    IObjectDialogValues,
    ISchemaContext,
    ISchemaDialogValues,
    ISdkExportValues,
    IServiceDialogValues,
    IUserContext,
    IUserDialogValues,
} from "../../mrs/mrsDialogs.js";
import { dbObjectKey } from "../../mrs/mrsDialogs.js";
import { ENABLED_STATE, type IMrsColumns } from "../../mrs/mrsTypes.js";
import type { IOutlineRest } from "../../mrs/restOutline.js";
import type { IRestSource } from "../../mrs/restSource.js";
import type { IObjectPlace } from "../../mrs/dataMapping.js";
import type { IMsmRestItem, IMsmRestSdkOptions } from "../../mcp/msmApi.js";
import type { IProjectRestSource } from "../../msm/projectRestSource.js";
import { projectRestSource } from "../../msm/projectRestSource.js";
import type {
    IConnectionNode,
    IObjectNode,
    ISchemaNode,
} from "../../tree/connectionsModel.js";
import {
    MrsModel,
    type IMrsAuthAppNode,
    type IMrsContentFileNode,
    type IMrsContentSetNode,
    type IMrsDaemonNode,
    type IMrsObjectNode,
    type IMrsRootNode,
    type IMrsSchemaNode,
    type IMrsServiceAuthAppNode,
    type IMrsServiceNode,
    type IMrsUserNode,
} from "../../tree/mrsModel.js";
import {
    createFakeRestSql,
    createFakeSettings,
    createRecordingLog,
    mrsAuthApp,
    mrsContentFile,
    mrsContentSet,
    mrsDaemon,
    mrsObject,
    mrsSchema,
    mrsService,
    mrsStatus,
    mrsUser,
} from "../helpers.js";
import {
    commands,
    configuration,
    env,
    errorMessages,
    fileDialogs,
    files,
    informationMessageCalls,
    informationMessages,
    inputBoxAnswers,
    openedExternally,
    quickPickAnswers,
    quickPickCalls,
    registeredCommands,
    resetVscodeMock,
    setInformationMessageAnswer,
    setWarningMessageAnswer,
    Uri,
    warningMessageCalls,
    warningMessages,
    webviewPanels,
} from "../mocks/vscode.js";

const URI = "dba@localhost:3310";
const DEV = "dev_mariadb_rest_service";
const USE_DEV = `USE REST METADATA SCHEMA \`${DEV}\`;`;
const METADATA_SCHEMAS = "SHOW REST METADATA SCHEMAS FORMAT=JSON";
const STATUS = "SHOW REST METADATA STATUS FORMAT=JSON";
const SERVICES = "SHOW REST SERVICES FORMAT=JSON";
const ANY_APPS = "SHOW REST AUTH APPS ON ANY SERVICE FORMAT=JSON";
const ROLES = "SHOW REST ROLES ON ANY SERVICE FORMAT=JSON";
const VENDORS = "SHOW REST AUTH VENDORS FORMAT=JSON";
const CONTENT_SETS =
    "SHOW REST CONTENT SETS ON SERVICE /myService FORMAT=JSON";

const metadataSchema = (name: string) => {
    return { schema_name: name, version: "5.0.0", current: true };
};

/** One configured metadata schema: what most servers have. */
const CONFIGURED = {
    [METADATA_SCHEMAS]: [metadataSchema("mariadb_rest_service")],
    [STATUS]: mrsStatus(),
};

/**
 * @param answers What the server answers REST SQL with.
 * @param options Whether the tree's connection is open, and what the
 *        `rest.*` tools answer.
 *
 * @returns The registered commands over a fake server, and what they
 *          touched.
 */
const setup = async (
    answers: Record<string, unknown> = {},
    options: {
        open?: boolean;
        toolAnswers?: Record<string, IToolResult>;
        uris?: string[];
        /** The REST Daemons' provider's lookup of a connection's daemon. */
        restdUrl?: (uri: string, metadataSchema?: string)
            => Promise<string | undefined>;
        /** An MSM project as the dialogs' source. */
        projectRest?: (projectPath: string) => IProjectRestSource | undefined;
    } = {},
) => {
    const uris = options.uris ?? [URI];
    const api = createFakeRestSql({
        answers,
        connections: uris,
        connectionIds: Object.fromEntries(uris.map((uri, index) => {
            return [uri, `uuid-${index + 1}`];
        })),
    });
    const connections = new ConnectionManager(
        () => { return Promise.resolve(api); },
        createFakeSettings(),
    );
    // What goes to the Actions tab, in the order it was reported.
    const actions: IMrsAction[] = [];
    const reportAction = (action: IMrsAction): void => {
        actions.push(action);
    };
    const mrsApi = new MrsApi(async () => { return await connections.api(); },
        reportAction);
    const model = new MrsModel(mrsApi, (uri) => {
        return connections.connectionIdFor(uri, UI_BACKEND_SESSION);
    });
    const toolCalls: Array<{
        name: string;
        args: Record<string, unknown>;
        timeoutMs?: number;
    }> = [];
    const caller: IToolCaller = {
        callTool: (name, args, timeoutMs) => {
            toolCalls.push({
                name, args, ...(timeoutMs === undefined ? {} : { timeoutMs }),
            });

            return Promise.resolve(options.toolAnswers?.[name]
                ?? { content: [] });
        },
    };
    const tools = new RestToolsApi(caller, reportAction);
    const log = createRecordingLog();
    const state = {
        refreshed: 0,
        /** The connections the panel was brought up on, after failures. */
        shownActions: [] as Array<string | undefined>,
    };
    const mrsCommands = new MrsCommands({
        extensionUri: Uri.file("/ext") as never,
        api: mrsApi,
        tools: () => { return Promise.resolve(tools); },
        model,
        connections,
        refresh: () => { state.refreshed += 1; },
        showActions: (uri) => { state.shownActions.push(uri); },
        log,
        ...(options.restdUrl === undefined
            ? {} : { restdUrl: options.restdUrl }),
        ...(options.projectRest === undefined
            ? {} : { projectRest: options.projectRest }),
    });
    const disposables = mrsCommands.register();
    if (options.open !== false) {
        await connections.connect(uris[0]!, UI_BACKEND_SESSION);
    }

    return {
        actions, api, connections, disposables, log, model, mrsCommands,
        state, toolCalls,
    };
};

/** Runs a registered command, as a menu would. */
const run = async (id: string, ...args: unknown[]): Promise<void> => {
    await commands.executeCommand(id, ...args);
};

/** The dialogs opened since the last reset. */
let shown: IMrsDialogSpec[] = [];

/** The one dialog a command opened. */
const dialog = (): IMrsDialogSpec => {
    expect(shown).toHaveLength(1);

    return shown[0]!;
};

const service = mrsService();
const schema = mrsSchema();

const root = (metadataSchema?: string): IMrsRootNode => {
    return {
        kind: "mrsRoot",
        uri: URI,
        ...(metadataSchema === undefined ? {} : { metadataSchema }),
        status: mrsStatus(),
        showPrivate: false,
    };
};

const serviceNode = (metadataSchema?: string): IMrsServiceNode => {
    return {
        kind: "mrsService",
        uri: URI,
        ...(metadataSchema === undefined ? {} : { metadataSchema }),
        service,
        showPrivate: false,
    };
};

const schemaNode: IMrsSchemaNode = {
    kind: "mrsSchema", uri: URI, service, schema, showPrivate: false,
};
const objectNode: IMrsObjectNode = {
    kind: "mrsObject", uri: URI, service, schema, object: mrsObject(),
};
const contentSetNode: IMrsContentSetNode = {
    kind: "mrsContentSet", uri: URI, service, contentSet: mrsContentSet(),
    showPrivate: false,
};
const contentFileNode: IMrsContentFileNode = {
    kind: "mrsContentFile", uri: URI, service, contentSet: mrsContentSet(),
    file: mrsContentFile(),
};
const authAppNode: IMrsAuthAppNode = {
    kind: "mrsAuthApp", uri: URI, authApp: mrsAuthApp(),
};
const serviceAuthAppNode: IMrsServiceAuthAppNode = {
    kind: "mrsServiceAuthApp", uri: URI, service, authApp: mrsAuthApp(),
};
const userNode: IMrsUserNode = {
    kind: "mrsUser", uri: URI, authApp: mrsAuthApp(), user: mrsUser(),
};
const daemonNode: IMrsDaemonNode = {
    kind: "mrsDaemon", uri: URI, daemon: mrsDaemon(), requiresUpgrade: false,
};

const connectionNode: IConnectionNode = {
    kind: "connection",
    uri: URI,
    connected: true,
    isDefault: false,
    connectionKind: "mcp",
    expandable: true,
};

const dbSchemaNode: ISchemaNode = {
    kind: "schema", uri: URI, schema: "sakila", schemaType: "User Schema",
    comment: "",
};

const tableNode: IObjectNode = {
    kind: "object", uri: URI, schema: "sakila", objectType: "table",
    name: "actor",
};

const ACTOR_COLUMNS: IMrsColumns = {
    schema: "sakila",
    name: "actor",
    type: "TABLE",
    columns: [{
        position: 1,
        name: "actor_id",
        db_column: { name: "actor_id", datatype: "int", is_primary: true },
        reference_mapping: null,
    }],
};

/** The text written to a file through `workspace.fs`. */
const written = (path: string): string => {
    return new TextDecoder().decode(files.get(path));
};

beforeEach(() => {
    MrsDialogPanel.disposeAll();
    resetVscodeMock();
    shown = [];
    const show = MrsDialogPanel.show.bind(MrsDialogPanel);
    vi.spyOn(MrsDialogPanel, "show").mockImplementation(
        (extensionUri, spec, host) => {
            shown.push(spec);

            return show(extensionUri, spec, host);
        });
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("MrsCommands.register", () => {
    it("registers every REST Service command the package contributes",
        async () => {
            const packageJson = JSON.parse(readFileSync(new URL(
                "../../../package.json", import.meta.url), "utf8")) as {
                contributes: { commands: Array<{ command: string }> };
            };
            const contributed = packageJson.contributes.commands.map(
                (entry) => { return entry.command; }).filter((id) => {
                return id.startsWith("mariadb.mrs.");
            }).sort();

            const { disposables } = await setup();

            expect([...registeredCommands.keys()].sort()).toEqual(contributed);
            expect(disposables).toHaveLength(contributed.length);

            for (const disposable of disposables) {
                disposable.dispose();
            }
            expect(registeredCommands.size).toBe(0);
        });

    it("does nothing for a command run without its row", async () => {
        const { api, toolCalls } = await setup();

        for (const id of registeredCommands.keys()) {
            await run(id);
        }

        expect(api.sent).toEqual([]);
        expect(toolCalls).toEqual([]);
        expect(shown).toEqual([]);
        expect(errorMessages).toEqual([]);
    });

    it("does nothing for a command run on the wrong row", async () => {
        const { api } = await setup();
        const wrong = { kind: "mrsAuthAppGroup", uri: URI };

        for (const id of ["deleteService", "setCurrentService",
            "linkAuthApp", "unlinkAuthApp", "deleteSchema", "deleteDbObject",
            "deleteContentSet", "deleteContentFile", "deleteAuthApp",
            "deleteUser", "deleteDaemon", "editService", "editSchema",
            "editDbObject", "editContentSet", "editAuthApp", "editUser",
            "addUser", "copyCreateServiceSql", "copyCreateSchemaSql",
            "copyCreateDbObjectSql", "copyCreateContentSetSql",
            "copyCreateContentFileSql", "copyCreateAuthAppSql",
            "copyCreateUserSql", "addSchema", "addTableToService",
            "addViewToService", "addProcedureToService",
            "addFunctionToService",
            "showPrivateItems", "hidePrivateItems", "exportServiceSdk",
            "dumpServiceAsProject", "addContentSet", "addAndLinkAuthApp",
            "copyDbObjectRequestPath", "openDbObjectRequestPath",
            "openContentSetRequestPath", "openContentFileRequestPath",
            "dumpCreateServiceSql", "dumpCreateSchemaSql",
            "dumpCreateDbObjectSql", "dumpCreateContentSetSql",
            "dumpCreateAuthAppSql", "dumpCreateUserSql"]) {
            await run(`mariadb.mrs.${id}`, wrong);
        }

        expect(api.sent).toEqual([]);
        expect(shown).toEqual([]);
        expect(warningMessageCalls).toEqual([]);
    });

    it("reports a failure with the log, and shows its Actions", async () => {
        const { api, log, state } = await setup();
        api.errors["USE REST SERVICE /myService"] = "No such service";

        await run("mariadb.mrs.setCurrentService", serviceNode());

        expect(errorMessages).toEqual(["MariaDB: No such service"]);
        expect(log.lines).toEqual(["No such service"]);
        expect(informationMessages).toEqual([]);
        // The failed action is a row there, with its REST SQL.
        expect(state.shownActions).toEqual([URI]);
    });

    it("says a connection is not open rather than running anything",
        async () => {
            const { api } = await setup({}, { open: false });

            await run("mariadb.mrs.setCurrentService", serviceNode());

            expect(errorMessages).toEqual(
                [`MariaDB: The connection ${URI} is not open.`]);
            expect(api.sent).toEqual([]);
        });
});

describe("deleting", () => {
    const cases: Array<{
        id: string;
        node: unknown;
        question: string;
        action: string;
        sql: string;
    }> = [
        {
            id: "deleteService",
            node: serviceNode(),
            question: "Are you sure the MRS service /myService should be "
                + "deleted?",
            action: "Delete REST Service",
            sql: "DROP REST SERVICE /myService;",
        },
        {
            id: "deleteSchema",
            node: schemaNode,
            question: "Are you sure the MRS schema /sakila should be deleted?",
            action: "Delete REST Schema",
            sql: "DROP REST SCHEMA /sakila FROM SERVICE /myService;",
        },
        {
            id: "deleteDbObject",
            node: objectNode,
            question: "Are you sure you want to delete the REST DB Object "
                + "/actor?",
            action: "Delete DB Object",
            sql: "DROP REST VIEW /actor FROM SERVICE /myService SCHEMA "
                + "/sakila;",
        },
        {
            id: "deleteContentSet",
            node: contentSetNode,
            question: "Are you sure you want to drop the static content set "
                + "/app?",
            action: "Delete Static Content Set",
            sql: "DROP REST CONTENT SET /app FROM SERVICE /myService;",
        },
        {
            id: "deleteContentFile",
            node: contentFileNode,
            question: "Are you sure you want to delete the content file "
                + "/index.html?",
            action: "Delete Content File",
            // A path with a dot is quoted.
            sql: "DROP REST CONTENT FILE `/index.html` FROM SERVICE "
                + "/myService CONTENT SET /app;",
        },
        {
            id: "deleteAuthApp",
            node: authAppNode,
            question: "Are you sure the MRS authentication app MRS should be "
                + "deleted?",
            action: "Delete Authentication App",
            sql: "DROP REST AUTH APP 'MRS';",
        },
        {
            id: "deleteUser",
            node: userNode,
            question: "Are you sure the MRS user anna should be deleted?",
            action: "Delete User",
            sql: "DROP REST USER 'anna'@'MRS';",
        },
        {
            id: "deleteDaemon",
            node: daemonNode,
            question: "Are you sure the MariaDB REST Daemon host1:8443 should "
                + "be deleted?",
            action: "Delete REST Daemon",
            sql: "DROP REST DAEMON '88888888-0000-0000-0000-000000000001';",
        },
    ];

    for (const entry of cases) {
        it(`${entry.id} asks first, then drops and redraws`, async () => {
            const { api, state } = await setup();
            setWarningMessageAnswer(entry.action);

            await run(`mariadb.mrs.${entry.id}`, entry.node);

            expect(warningMessageCalls).toEqual([{
                message: entry.question,
                items: [
                    {
                        modal: true,
                        detail: "This operation cannot be reverted!",
                    },
                    entry.action,
                ],
            }]);
            expect(api.sent).toEqual([entry.sql]);
            expect(state.refreshed).toBe(1);
            expect(informationMessages).toEqual([]);
        });

        it(`${entry.id} drops nothing when declined`, async () => {
            const { api, state } = await setup();

            await run(`mariadb.mrs.${entry.id}`, entry.node);

            expect(warningMessageCalls).toHaveLength(1);
            expect(api.sent).toEqual([]);
            expect(state.refreshed).toBe(0);
            expect(informationMessages).toEqual([]);
        });
    }

    it("drops in the row's metadata schema", async () => {
        const { api } = await setup();
        setWarningMessageAnswer("Delete REST Service");

        await run("mariadb.mrs.deleteService", serviceNode(DEV));

        expect(api.scripts).toEqual([
            `${USE_DEV}\nDROP REST SERVICE /myService;`]);
    });

    it("names a daemon without an address by its name", async () => {
        await setup();

        await run("mariadb.mrs.deleteDaemon", {
            ...daemonNode, daemon: mrsDaemon({ address: "" }),
        });

        expect(warningMessageCalls[0]!.message).toBe(
            "Are you sure the MariaDB REST Daemon daemon1 should be deleted?");
    });

    it("cannot delete a user without a name", async () => {
        const { api } = await setup();

        await run("mariadb.mrs.deleteUser", {
            ...userNode, user: mrsUser({ name: null }),
        });

        expect(warningMessageCalls).toEqual([]);
        expect(api.sent).toEqual([]);
    });
});

describe("services", () => {
    it("makes a service the current one", async () => {
        const { api, state } = await setup();

        await run("mariadb.mrs.setCurrentService", serviceNode());

        expect(api.sent).toEqual(["USE REST SERVICE /myService;"]);
        expect(state.refreshed).toBe(1);
        // Done is a row of the connection's Actions, not a notification.
        expect(informationMessages).toEqual([]);
    });

    it("links an auth app picked from those not linked yet", async () => {
        const { api, state } = await setup({
            "SHOW REST AUTH APPS ON SERVICE /myService FORMAT=JSON":
                [mrsAuthApp()],
            [ANY_APPS]: [
                mrsAuthApp(),
                mrsAuthApp({ name: "Google", auth_vendor: "Google" }),
            ],
        });
        quickPickAnswers.push("Google");

        await run("mariadb.mrs.linkAuthApp", serviceNode());

        expect(quickPickCalls).toEqual([
            [{ label: "Google", description: "Google" }]]);
        expect(api.sent.at(-1)).toBe(
            "ALTER REST SERVICE /myService ADD AUTH APP 'Google';");
        expect(state.refreshed).toBe(1);
        // Done is a row of the connection's Actions, not a notification.
        expect(informationMessages).toEqual([]);
    });

    it("links nothing when the pick is cancelled", async () => {
        const { api } = await setup({
            "SHOW REST AUTH APPS ON SERVICE /myService FORMAT=JSON": [],
            [ANY_APPS]: [mrsAuthApp()],
        });

        await run("mariadb.mrs.linkAuthApp", serviceNode());

        expect(quickPickCalls).toHaveLength(1);
        expect(api.sent.filter((sql) => {
            return sql.startsWith("ALTER");
        })).toEqual([]);
    });

    it("says every app is linked already, asking nothing", async () => {
        await setup({
            "SHOW REST AUTH APPS ON SERVICE /myService FORMAT=JSON":
                [mrsAuthApp()],
            [ANY_APPS]: [mrsAuthApp()],
        });

        await run("mariadb.mrs.linkAuthApp", serviceNode());

        expect(quickPickCalls).toEqual([]);
        expect(informationMessages).toEqual(["Every REST authentication app "
            + "is linked to this service already."]);
    });

    it("unlinks an auth app once confirmed", async () => {
        const { api } = await setup();
        setWarningMessageAnswer("Unlink");

        await run("mariadb.mrs.unlinkAuthApp", serviceAuthAppNode);

        expect(warningMessageCalls[0]!.message).toBe("Are you sure the MRS "
            + "authentication app \"MRS\" should be unlinked from the "
            + "service \"/myService\"?");
        expect(api.sent).toEqual([
            "ALTER REST SERVICE /myService REMOVE AUTH APP 'MRS';"]);
        // Done is a row of the connection's Actions, not a notification.
        expect(informationMessages).toEqual([]);
    });

    it("unlinks nothing when declined", async () => {
        const { api } = await setup();

        await run("mariadb.mrs.unlinkAuthApp", serviceAuthAppNode);

        expect(api.sent).toEqual([]);
    });

    it("opens the new service dialog, and its save creates the service",
        async () => {
            const { api } = await setup({
                [ANY_APPS]: [mrsAuthApp(), mrsAuthApp({ name: "Google" })],
            });

            await run("mariadb.mrs.addService", root());

            const spec = dialog();
            expect(spec.dialog).toBe("service");
            expect(spec.title).toBe(
                "Add New REST Service");
            expect(spec.context).toEqual({
                allAuthApps: ["MRS", "Google"], linkedAuthApps: [],
            });
            const values = spec.values as IServiceDialogValues;
            expect(values.path).toBe("/myService/v1");
            expect(values.authApps).toEqual(["MRS"]);
            expect(webviewPanels).toHaveLength(1);

            api.sent.length = 0;
            await expect(spec.save({ ...values, path: "/shop" }))
                .resolves.toBeUndefined();
            expect(api.scripts.at(-1)).toMatch(/^CREATE REST SERVICE \/shop\n/);
            expect(api.sent.at(-1)).toBe("USE REST SERVICE /shop;");
        });

    it("opens the service dialog on a service, and its save alters it",
        async () => {
            const { api } = await setup({
                [ANY_APPS]: [mrsAuthApp(), mrsAuthApp({ name: "Google" })],
                "SHOW REST AUTH APPS ON SERVICE /myService FORMAT=JSON":
                    [mrsAuthApp()],
            });

            await run("mariadb.mrs.editService", serviceNode());

            const spec = dialog();
            expect(spec.title).toBe("Adjust the REST Service Configuration");
            expect(spec.context).toEqual({
                allAuthApps: ["MRS", "Google"],
                linkedAuthApps: ["MRS"],
                existingPath: "/myService",
            });
            const values = spec.values as IServiceDialogValues;
            expect(values.authApps).toEqual(["MRS"]);
            expect(values.makeCurrent).toBe(false);

            await expect(spec.save({ ...values, authApps: ["Google"] }))
                .resolves.toBeUndefined();
            const sql = api.sent.at(-1)!;
            expect(sql).toMatch(/^ALTER REST SERVICE \/myService\n/);
            expect(sql).toContain("'Google'");
        });

    it("redraws after a save through the panel, telling nobody", async () => {
        const { state } = await setup({ [ANY_APPS]: [] });
        await run("mariadb.mrs.addService", root());
        const panel = webviewPanels[0]!;

        panel.webview.receive({
            type: "save", values: dialog().values,
        });
        await new Promise((resolve) => { setTimeout(resolve, 0); });

        expect(state.refreshed).toBe(1);
        // Done is a row of the connection's Actions, not a notification.
        expect(informationMessages).toEqual([]);
        expect(panel.disposed).toBe(true);
    });
});

describe("copying and dumping REST SQL", () => {
    const CREATE = "CREATE REST SERVICE /myService;";

    const copies: Array<[string, unknown, string]> = [
        ["copyCreateServiceSql", serviceNode(),
            "SHOW CREATE REST SERVICE /myService"],
        ["copyCreateServiceSqlIncludeDatabaseEndpoints", serviceNode(),
            "SHOW CREATE REST SERVICE /myService INCLUDING DATABASE ENDPOINTS"],
        ["copyCreateSchemaSql", schemaNode,
            "SHOW CREATE REST SCHEMA /sakila ON SERVICE /myService"],
        ["copyCreateDbObjectSql", objectNode,
            "SHOW CREATE REST VIEW /actor ON SERVICE /myService SCHEMA "
            + "/sakila"],
        ["copyCreateContentSetSql", contentSetNode,
            "SHOW CREATE REST CONTENT SET /app ON SERVICE /myService"],
        ["copyCreateContentFileSql", contentFileNode,
            "SHOW CREATE REST CONTENT FILE `/index.html` ON SERVICE "
            + "/myService CONTENT SET /app"],
        ["copyCreateAuthAppSql", authAppNode,
            "SHOW CREATE REST AUTH APP 'MRS'"],
        ["copyCreateAuthAppSql", serviceAuthAppNode,
            "SHOW CREATE REST AUTH APP 'MRS'"],
        ["copyCreateUserSql", userNode, "SHOW CREATE REST USER 'anna'@'MRS'"],
    ];

    for (const [id, node, sql] of copies) {
        it(`${id} copies what ${sql} answers`, async () => {
            const { api } = await setup({ [sql]: CREATE });

            await run(`mariadb.mrs.${id}`, node);

            expect(api.sent).toEqual([`${sql};`]);
            expect(env.clipboard.text).toBe(CREATE);
            expect(informationMessages).toEqual([
                "The CREATE statement was copied to the system clipboard"]);
        });
    }

    it("copies a procedure with its own keyword", async () => {
        const { api } = await setup();

        await run("mariadb.mrs.copyCreateDbObjectSql", {
            ...objectNode,
            object: mrsObject({ object_type: "PROCEDURE", request_path: "/p" }),
        });

        expect(api.sent).toEqual([
            "SHOW CREATE REST PROCEDURE /p ON SERVICE /myService SCHEMA "
            + "/sakila;"]);
    });

    it("dumps a service with the endpoints picked to a file", async () => {
        const sql = "SHOW CREATE REST SERVICE /myService INCLUDING ALL "
            + "ENDPOINTS";
        const { api } = await setup({ [sql]: CREATE });
        quickPickAnswers.push("Export SQL Script Including All Endpoints");
        fileDialogs.saveAnswer = Uri.file("/out/svc.mrs.sql");

        await run("mariadb.mrs.dumpCreateServiceSql", serviceNode());

        expect(quickPickCalls[0]!.map((item) => { return item.label; }))
            .toEqual([
                "Export SQL Script Including All Endpoints",
                "Export SQL Script Including Database Endpoints Only",
                "Export SQL Script Including Database and Static Endpoints "
                + "Only",
            ]);
        expect(api.sent).toEqual([`${sql};`]);
        expect(fileDialogs.saveCalls[0]).toMatchObject({
            title: "Export REST Service SQL to file...",
            saveLabel: "Export SQL File",
            filters: { "REST SQL": ["sql"] },
        });
        expect((fileDialogs.saveCalls[0] as { defaultUri: Uri }).defaultUri
            .path).toMatch(/\/myService\.mrs\.sql$/);
        // A file ends its last line.
        expect(written("/out/svc.mrs.sql")).toBe(`${CREATE}\n`);
        expect(informationMessages).toEqual([
            "The REST Service SQL was exported"]);
    });

    it("dumps the endpoints of each choice", async () => {
        for (const [label, endpoints] of [
            ["Export SQL Script Including Database Endpoints Only",
                "DATABASE"],
            ["Export SQL Script Including Database and Static Endpoints Only",
                "DATABASE AND STATIC"],
        ]) {
            resetVscodeMock();
            const { api } = await setup();
            quickPickAnswers.push(label!);

            await run("mariadb.mrs.dumpCreateServiceSql", serviceNode());

            expect(api.sent).toEqual([`SHOW CREATE REST SERVICE /myService `
                + `INCLUDING ${endpoints} ENDPOINTS;`]);
        }
    });

    it("dumps nothing when the endpoints are not picked", async () => {
        const { api } = await setup();

        await run("mariadb.mrs.dumpCreateServiceSql", serviceNode());

        expect(api.sent).toEqual([]);
        expect(fileDialogs.saveCalls).toEqual([]);
    });

    it("writes nothing when the save dialog is cancelled", async () => {
        await setup({
            "SHOW CREATE REST SCHEMA /sakila ON SERVICE /myService":
                "CREATE REST SCHEMA /sakila;\n",
        });

        await run("mariadb.mrs.dumpCreateSchemaSql", schemaNode);

        expect(fileDialogs.saveCalls).toHaveLength(1);
        expect(files.size).toBe(0);
        expect(informationMessages).toEqual([]);
    });

    const dumps: Array<[string, unknown, string, string, string]> = [
        ["dumpCreateSchemaSql", schemaNode,
            "SHOW CREATE REST SCHEMA /sakila ON SERVICE /myService",
            "Schema", "sakila.myService.mrs.sql"],
        ["dumpCreateDbObjectSql", objectNode,
            "SHOW CREATE REST VIEW /actor ON SERVICE /myService SCHEMA /sakila",
            "Object", "actor.sakila.mrs.sql"],
        ["dumpCreateContentSetSql", contentSetNode,
            "SHOW CREATE REST CONTENT SET /app ON SERVICE /myService",
            "Content Set", "app.myService.mrs.sql"],
        ["dumpCreateAuthAppSql", serviceAuthAppNode,
            "SHOW CREATE REST AUTH APP 'MRS'", "Auth App", "mrs.mrs.sql"],
        ["dumpCreateUserSql", userNode, "SHOW CREATE REST USER 'anna'@'MRS'",
            "User", "anna.mrs.mrs.sql"],
    ];

    for (const [id, node, sql, kind, name] of dumps) {
        it(`${id} writes what ${sql} answers`, async () => {
            await setup({ [sql]: "CREATE;\n" });
            fileDialogs.saveAnswer = Uri.file("/out/x.sql");

            await run(`mariadb.mrs.${id}`, node);

            const options = fileDialogs.saveCalls[0] as {
                title: string;
                defaultUri: Uri;
            };
            expect(options.title).toBe(`Export REST ${kind} SQL to file...`);
            expect(options.defaultUri.path.endsWith(`/${name}`)).toBe(true);
            expect(written("/out/x.sql")).toBe("CREATE;\n");
            expect(informationMessages).toEqual([
                `The REST ${kind} SQL was exported`]);
        });
    }
});

describe("request paths", () => {
    it("copies and opens an object's URL on the REST Daemon", async () => {
        await setup();

        await run("mariadb.mrs.copyDbObjectRequestPath", objectNode);
        await run("mariadb.mrs.openDbObjectRequestPath", objectNode);

        expect(env.clipboard.text).toBe(
            "https://localhost:8443/myService/sakila/actor");
        expect(informationMessages).toEqual([
            "The DB Object Path was copied to the system clipboard"]);
        expect(openedExternally.map(String)).toEqual([
            "https://localhost:8443/myService/sakila/actor"]);
    });

    it("opens a content set and a content file", async () => {
        await setup();

        await run("mariadb.mrs.openContentSetRequestPath", contentSetNode);
        await run("mariadb.mrs.openContentFileRequestPath", contentFileNode);

        expect(openedExternally.map(String)).toEqual([
            "https://localhost:8443/myService/app/",
            "https://localhost:8443/myService/app/index.html",
        ]);
    });

    it("goes by the daemon URL setting, trailing slashes left off",
        async () => {
            expect(restDaemonUrl()).toBe("https://localhost:8443");
            configuration.set("mariadb.mrs.restDaemonUrl",
                "http://rest.example.com:8080//");
            expect(restDaemonUrl()).toBe("http://rest.example.com:8080");

            await setup();
            await run("mariadb.mrs.openDbObjectRequestPath", objectNode);

            expect(openedExternally.map(String)).toEqual([
                "http://rest.example.com:8080/myService/sakila/actor"]);
        });

    it("goes to the REST Daemon of the row's server and metadata schema",
        async () => {
            const asked: Array<[string, string | undefined]> = [];
            await setup({}, {
                restdUrl: (uri, metadataSchema) => {
                    asked.push([uri, metadataSchema]);

                    return Promise.resolve("https://localhost:8444/");
                },
            });

            await run("mariadb.mrs.openDbObjectRequestPath", objectNode);
            await run("mariadb.mrs.openContentSetRequestPath", {
                ...contentSetNode, metadataSchema: DEV,
            });

            expect(asked).toEqual([[URI, undefined], [URI, DEV]]);
            expect(openedExternally.map(String)).toEqual([
                "https://localhost:8444/myService/sakila/actor",
                "https://localhost:8444/myService/app/",
            ]);
        });

    it("goes by the setting where no local daemon serves the server",
        async () => {
            const { log } = await setup({}, {
                restdUrl: (uri) => {
                    return uri === URI
                        ? Promise.reject(new Error("MCP is down"))
                        : Promise.resolve(undefined);
                },
            });

            await run("mariadb.mrs.openDbObjectRequestPath", objectNode);
            await run("mariadb.mrs.openDbObjectRequestPath",
                { ...objectNode, uri: "dba@db1:3306" });

            expect(openedExternally.map(String)).toEqual([
                "https://localhost:8443/myService/sakila/actor",
                "https://localhost:8443/myService/sakila/actor",
            ]);
            expect(log.lines.join("\n")).toContain(
                `Could not look up the REST Daemon of ${URI}: MCP is down`);
        });

    it("opens the documentation", async () => {
        await setup();

        await run("mariadb.mrs.docs");

        expect(openedExternally.map(String)).toEqual([MRS_DOCS_URL]);
        expect(MRS_DOCS_URL).toMatch(/^https:\/\/mariadb\.com\//);
    });
});

describe("private items", () => {
    it("shows and hides a root's private items, redrawing", async () => {
        const { model, state } = await setup(CONFIGURED);

        await run("mariadb.mrs.showPrivateItems", root());
        expect((await model.rootsOf(URI))[0]).toMatchObject({
            showPrivate: true,
        });

        await run("mariadb.mrs.hidePrivateItems", root());
        expect((await model.rootsOf(URI))[0]).toMatchObject({
            showPrivate: false,
        });
        expect(state.refreshed).toBe(2);
    });
});

describe("configure", () => {
    it("deploys the metadata on a connection that has none", async () => {
        const { api } = await setup({
            [METADATA_SCHEMAS]: [],
            [STATUS]: mrsStatus({
                service_configured: false, current_metadata_version: null,
            }),
        });

        await run("mariadb.mrs.configure", connectionNode);

        const spec = dialog();
        expect(spec.dialog).toBe("configure");
        expect(spec.title).toBe(
            "Configure Instance for MariaDB REST Service Support");
        expect(spec.context).toMatchObject({ init: true });
        const values = spec.values as IConfigureValues;
        expect(values.metadataSchema).toBe("mariadb_rest_service");

        api.sent.length = 0;
        api.scripts.length = 0;
        await expect(spec.save({
            ...values, authAppUser: "admin", authAppPassword: "Secret1!x",
        })).resolves.toBeUndefined();
        // The new schema may not be chosen before it exists.
        expect(api.sent.some((sql) => { return sql.startsWith("USE"); }))
            .toBe(false);
        expect(api.sent[0]).toMatch(/^CONFIGURE REST METADATA\n/);
        expect(api.sent.some((sql) => {
            return sql.startsWith("CREATE REST AUTH APP IF NOT EXISTS 'MRS'");
        })).toBe(true);
    });

    it("configures the one metadata schema there is", async () => {
        const { api } = await setup(CONFIGURED);

        await run("mariadb.mrs.configure", connectionNode);

        const spec = dialog();
        expect(spec.title).toBe("MariaDB REST Service Configuration");
        expect(spec.context).toMatchObject({ init: false });
        expect(api.sent).toEqual([`${METADATA_SCHEMAS};`, `${STATUS};`]);

        api.sent.length = 0;
        await spec.save(spec.values);
        expect(api.sent).toHaveLength(1);
        expect(api.sent[0]).toMatch(/^CONFIGURE REST METADATA\n    ENABLED/);
    });

    it("asks which of several metadata schemas, and configures it",
        async () => {
            const { api } = await setup({
                [METADATA_SCHEMAS]: [
                    metadataSchema("mariadb_rest_service"),
                    metadataSchema(DEV),
                ],
                [STATUS]: mrsStatus({ metadata_schema: DEV }),
            });
            quickPickAnswers.push(DEV);

            await run("mariadb.mrs.configure", connectionNode);

            expect(quickPickCalls[0]!.map((item) => { return item.label; }))
                .toEqual(["mariadb_rest_service", DEV,
                    "New REST metadata schema..."]);
            expect(api.scripts).toEqual([`${USE_DEV}\n${STATUS};`]);
            const spec = dialog();
            expect(spec.title).toBe("MariaDB REST Service Configuration");

            api.scripts.length = 0;
            await spec.save(spec.values);
            expect(api.scripts).toHaveLength(1);
            expect(api.scripts[0]!.startsWith(`${USE_DEV}\nCONFIGURE`))
                .toBe(true);
        });

    it("deploys a new metadata schema beside the others", async () => {
        const { api } = await setup({
            [METADATA_SCHEMAS]: [
                metadataSchema("mariadb_rest_service"),
                metadataSchema(DEV),
            ],
        });
        quickPickAnswers.push("New REST metadata schema...");

        await run("mariadb.mrs.configure", connectionNode);

        const spec = dialog();
        expect(spec.title).toBe(
            "Configure Instance for MariaDB REST Service Support");
        expect((spec.values as IConfigureValues).metadataSchema).toBe("");
        // Nothing read but the list: there is no status for a new one.
        expect(api.sent).toEqual([`${METADATA_SCHEMAS};`]);

        await spec.save({
            ...spec.values as IConfigureValues,
            metadataSchema: "test_mariadb_rest_service",
            createAuthApp: false,
        });
        expect(api.sent.at(-1)).toMatch(
            /^CONFIGURE REST METADATA\n {4}SCHEMA `test_mariadb_rest_service`/);
    });

    it("opens nothing when the metadata schema is not picked", async () => {
        await setup({
            [METADATA_SCHEMAS]: [metadataSchema("a"), metadataSchema("b")],
        });

        await run("mariadb.mrs.configure", connectionNode);

        expect(shown).toEqual([]);
    });

    it("configures a root's own metadata schema", async () => {
        const { api } = await setup({ [STATUS]: mrsStatus() });

        await run("mariadb.mrs.configure", root(DEV));

        expect(api.scripts).toEqual([`${USE_DEV}\n${STATUS};`]);
        expect(dialog().title).toBe("MariaDB REST Service Configuration");
    });

    it("opens the connection it is asked on", async () => {
        const { connections } = await setup(CONFIGURED, { open: false });

        await run("mariadb.mrs.configure", connectionNode);

        expect(connections.connectionIdFor(URI, UI_BACKEND_SESSION))
            .toBe("uuid-1");
        expect(shown).toHaveLength(1);
    });
});

describe("REST schemas", () => {
    it("adds a database schema to the REST service", async () => {
        const { api } = await setup({
            ...CONFIGURED,
            [SERVICES]: [service],
        });

        await run("mariadb.mrs.addSchema", dbSchemaNode);

        const spec = dialog();
        expect(spec.dialog).toBe("schema");
        expect(spec.title).toBe("Create REST Schema from Database Schema");
        // The database schema has no objects the fake server lists.
        expect(spec.context).toEqual({ services: ["/myService"], dbObjects: [] });
        const values = spec.values as ISchemaDialogValues;
        expect(values).toMatchObject({
            dbSchema: "sakila", servicePath: "/myService", restObjects: [],
        });

        await expect(spec.save(values)).resolves.toBeUndefined();
        expect(api.sent.at(-1)!.startsWith("CREATE REST SCHEMA /sakila "
            + "ON SERVICE /myService FROM `sakila`")).toBe(true);
    });

    it("creates the REST objects ticked with the schema, in one action",
        async () => {
            const actor = { name: "actor", type: "TABLE", details: "InnoDB" };
            const { api, actions } = await setup({
                ...CONFIGURED,
                [SERVICES]: [service],
                [dbObjectsSql("sakila")]: [actor,
                    { name: "film", type: "TABLE", details: "InnoDB" }],
                ["SHOW REST COLUMNS FROM TABLE `sakila`.`actor` FORMAT=JSON"]:
                    ACTOR_COLUMNS,
            });

            await run("mariadb.mrs.addSchema", dbSchemaNode);

            const spec = dialog();
            expect((spec.context as ISchemaContext).dbObjects).toEqual([actor,
                { name: "film", type: "TABLE", details: "InnoDB" }]);
            api.sent.length = 0;
            await expect(spec.save({
                ...(spec.values as ISchemaDialogValues),
                restObjects: [dbObjectKey(actor)],
            })).resolves.toBeUndefined();

            // The columns first, then the schema and its object together.
            const created = api.sent.filter((sql) => {
                return sql.startsWith("CREATE");
            });
            expect(created.map((sql) => {
                return sql.split(/\s+/u).slice(0, 4).join(" ");
            })).toEqual(["CREATE REST SCHEMA /sakila", "CREATE REST VIEW /actor"]);
            const done = actions.filter((action) => {
                return action.pending !== true;
            }).at(-1)!;
            expect(done.message).toBe("Created REST Schema '/sakila'");
            expect(done.statements?.map((statement) => {
                return statement.sql.split(/\s+/u).slice(0, 3).join(" ");
            })).toEqual(["CREATE REST SCHEMA", "CREATE REST VIEW"]);
        });

    it("reads columns by one mapping of object type, for every dialog",
        () => {
            // The REST object dialog and a new schema's REST objects both
            // read through it.
            expect(["TABLE", "VIEW", "PROCEDURE", "FUNCTION", "BASE TABLE"]
                .map((type) => {
                    return columnsSql(type, "s", "o").split(" ")[4];
                })).toEqual(["TABLE", "VIEW", "PROCEDURE", "FUNCTION",
                "TABLE"]);
        });

    it("lists a database schema's objects past group_concat_max_len",
        () => {
            // The server cuts JSON_ARRAYAGG at the limit, with a warning
            // only: raised for the one statement, the session's untouched.
            const sql = dbObjectsSql("it's");
            expect(sql).toMatch(/^SET STATEMENT group_concat_max_len = 1073741824 FOR\nSELECT JSON_ARRAYAGG\(/u);
            expect(sql).toContain("t.TABLE_SCHEMA = 'it''s'");
        });

    it("still creates a REST schema where its objects cannot be listed",
        async () => {
            for (const failure of ["error", "cut"] as const) {
                shown = [];
                warningMessages.length = 0;
                const { api, log } = await setup({
                    ...CONFIGURED,
                    [SERVICES]: [service],
                    // A list longer than group_concat_max_len is cut short.
                    ...(failure === "cut"
                        ? { [dbObjectsSql("sakila")]: '[{"name": "act' } : {}),
                });
                if (failure === "error") {
                    api.errors[dbObjectsSql("sakila")] = "Unknown column 'x'";
                }

                await run("mariadb.mrs.addSchema", dbSchemaNode);

                // Opened without the REST Objects tab, and says why.
                const spec = dialog();
                expect(spec.context).toEqual({ services: ["/myService"] });
                expect(warningMessages).toHaveLength(1);
                expect(warningMessages[0]).toMatch(/^MariaDB: The objects of `sakila` could not be listed, so the REST schema is created without REST objects: /u);
                expect(log.lines.at(-1)).toMatch(
                    /^Failed to list the objects of `sakila`: /u);

                await expect(spec.save(spec.values)).resolves.toBeUndefined();
                expect(api.sent.some((sql) => {
                    return sql.startsWith("CREATE REST SCHEMA /sakila");
                })).toBe(true);
            }
        });

    it("reads the ticked objects' columns in one round trip, before "
        + "creating anything", async () => {
        const actor = { name: "actor", type: "TABLE", details: "" };
        const film = { name: "film", type: "TABLE", details: "" };
        const { api } = await setup({
            ...CONFIGURED,
            [SERVICES]: [service],
            [dbObjectsSql("sakila")]: [actor, film],
            ["SHOW REST COLUMNS FROM TABLE `sakila`.`actor` FORMAT=JSON"]:
                ACTOR_COLUMNS,
            ["SHOW REST COLUMNS FROM TABLE `sakila`.`film` FORMAT=JSON"]:
                { ...ACTOR_COLUMNS, name: "film" },
        });
        await run("mariadb.mrs.addSchema", dbSchemaNode);
        const spec = dialog();
        const values = {
            ...(spec.values as ISchemaDialogValues),
            restObjects: [dbObjectKey(actor), dbObjectKey(film)],
        };

        api.scripts.length = 0;
        await spec.save(values);
        const reads = api.scripts.filter((script) => {
            return script.includes("SHOW REST COLUMNS");
        });
        expect(reads).toHaveLength(1);
        expect(reads[0]!.match(/SHOW REST COLUMNS/gu)).toHaveLength(2);

        // One that cannot be read stops the save with nothing created.
        api.errors["SHOW REST COLUMNS FROM TABLE `sakila`.`film` FORMAT=JSON"]
            = "Table 'sakila.film' doesn't exist";
        api.sent.length = 0;
        await expect(spec.save(values)).rejects.toThrow(
            "Table 'sakila.film' doesn't exist");
        expect(api.sent.some((sql) => { return sql.startsWith("CREATE"); }))
            .toBe(false);
    });

    it("keeps the REST objects ticked to the database schema listed",
        async () => {
            const actor = { name: "actor", type: "TABLE", details: "InnoDB" };
            const { api } = await setup({
                ...CONFIGURED,
                [SERVICES]: [service],
                [dbObjectsSql("sakila")]: [actor],
            });
            await run("mariadb.mrs.addSchema", dbSchemaNode);
            const spec = dialog();
            api.sent.length = 0;

            // Under `world`, `actor` would be another table, or none.
            await expect(spec.save({
                ...(spec.values as ISchemaDialogValues),
                dbSchema: "world",
                restObjects: [dbObjectKey(actor)],
            })).rejects.toThrow("The REST objects ticked are those of "
                + "`sakila`. Untick them to use another database schema.");
            expect(api.sent).toEqual([]);
        });

    it("says the REST Service is not configured where it is not",
        async () => {
            await setup({ [METADATA_SCHEMAS]: [] });

            await run("mariadb.mrs.addSchema", dbSchemaNode);

            expect(errorMessages).toEqual(["The MariaDB REST Service is not "
                + "configured on this connection. Use Configure MariaDB REST "
                + "Service first."]);
            expect(shown).toEqual([]);
        });

    it("says a service is needed first", async () => {
        await setup({ ...CONFIGURED, [SERVICES]: [] });

        await run("mariadb.mrs.addSchema", dbSchemaNode);

        expect(errorMessages).toEqual([
            "Please create a REST Service before adding a DB Schema."]);
        expect(shown).toEqual([]);
    });

    it("asks which metadata schema where there are several", async () => {
        const { api } = await setup({
            [METADATA_SCHEMAS]: [
                metadataSchema("mariadb_rest_service"),
                metadataSchema(DEV),
            ],
            [STATUS]: mrsStatus(),
            [SERVICES]: [service],
        });
        quickPickAnswers.push(DEV);

        await run("mariadb.mrs.addSchema", dbSchemaNode);

        expect(quickPickCalls.at(-1)!.map((item) => { return item.label; }))
            .toEqual(["mariadb_rest_service", DEV]);
        expect(api.scripts.at(-1)).toBe(`${USE_DEV}\n${SERVICES};`);
        expect(shown).toHaveLength(1);
    });

    it("adds nothing when no metadata schema is picked", async () => {
        await setup({
            [METADATA_SCHEMAS]: [metadataSchema("a"), metadataSchema("b")],
            [STATUS]: mrsStatus(),
        });

        await run("mariadb.mrs.addSchema", dbSchemaNode);

        expect(shown).toEqual([]);
        expect(errorMessages).toEqual([]);
    });

    it("edits a REST schema", async () => {
        const { api } = await setup({ [SERVICES]: [service] });

        await run("mariadb.mrs.editSchema", schemaNode);

        const spec = dialog();
        expect(spec.title).toBe("Adjust the REST Schema Configuration");
        expect(spec.context).toEqual({
            services: ["/myService"], existingPath: "/sakila",
            existingService: "/myService",
        });

        await expect(spec.save(spec.values)).resolves.toBeUndefined();
        expect(api.sent.at(-1)).toMatch(/^ALTER REST SCHEMA \/sakila/);
    });
});

describe("REST objects", () => {
    const COLUMNS = "SHOW REST COLUMNS FROM TABLE `sakila`.`actor` FORMAT=JSON";
    const SCHEMAS = "SHOW REST SCHEMAS ON SERVICE /myService FORMAT=JSON";
    const OTHER_SCHEMAS = "SHOW REST SCHEMAS ON SERVICE /other FORMAT=JSON";

    it("adds a table to the schema's REST schema", async () => {
        const { api } = await setup({
            ...CONFIGURED,
            [SERVICES]: [service],
            [SCHEMAS]: [schema],
            [COLUMNS]: ACTOR_COLUMNS,
        });

        await run("mariadb.mrs.addTableToService", tableNode);

        const spec = dialog();
        expect(spec.dialog).toBe("object");
        expect(spec.title).toBe(
            "Enter Configuration Values for the New REST Object");
        expect(spec.context as IObjectContext).toEqual({
            services: ["/myService"],
            schemas: { "/myService": ["/sakila"] },
        });
        const values = spec.values as IObjectDialogValues;
        expect(values).toMatchObject({
            servicePath: "/myService",
            schemaPath: "/sakila",
            requestPath: "/actor",
        });
        expect(values.document.fields.length).toBeGreaterThan(0);

        api.sent.length = 0;
        await expect(spec.save(values)).resolves.toBeUndefined();
        expect(api.sent[0]).toMatch(/^CREATE REST VIEW \/actor/);

        await expect(spec.loadColumns!("sakila", "film")).resolves
            .toBeUndefined();
        expect(api.sent.at(-1)).toBe(
            "SHOW REST COLUMNS FROM TABLE `sakila`.`film` FORMAT=JSON;");
    });

    it("refuses an object type REST does not serve", async () => {
        const { api } = await setup(CONFIGURED);

        await run("mariadb.mrs.addTableToService", {
            ...tableNode, objectType: "trigger",
        });

        expect(errorMessages).toEqual([
            "The database object type 'trigger' is not supported at this "
            + "time"]);
        expect(api.sent).toEqual([]);
    });

    it("says the REST Service is not configured where it is not",
        async () => {
            await setup({ [METADATA_SCHEMAS]: [] });

            await run("mariadb.mrs.addTableToService", tableNode);

            expect(errorMessages).toHaveLength(1);
            expect(errorMessages[0]).toMatch(/^The MariaDB REST Service is /);
        });

    it("says a service is needed first", async () => {
        await setup({ ...CONFIGURED, [SERVICES]: [] });

        await run("mariadb.mrs.addTableToService", tableNode);

        expect(errorMessages).toEqual([
            "Please create a REST Service before adding DB Objects."]);
    });

    it("adds to the current service of several, asking nothing",
        async () => {
            await setup({
                ...CONFIGURED,
                [SERVICES]: [
                    mrsService({ full_service_path: "/other" }),
                    { ...service, is_current: true },
                ],
                [SCHEMAS]: [schema],
                [OTHER_SCHEMAS]: [],
                [COLUMNS]: ACTOR_COLUMNS,
            });

            await run("mariadb.mrs.addTableToService", tableNode);

            expect(quickPickCalls).toEqual([]);
            expect((dialog().values as IObjectDialogValues).servicePath)
                .toBe("/myService");
        });

    it("asks which service where none is current", async () => {
        await setup({
            ...CONFIGURED,
            [SERVICES]: [mrsService({ full_service_path: "/other" }), service],
            [SCHEMAS]: [schema],
            [OTHER_SCHEMAS]: [],
            [COLUMNS]: ACTOR_COLUMNS,
        });
        quickPickAnswers.push("/myService");

        await run("mariadb.mrs.addTableToService", tableNode);

        expect(quickPickCalls[0]!.map((item) => { return item.label; }))
            .toEqual(["/other", "/myService"]);
        expect((dialog().values as IObjectDialogValues).servicePath)
            .toBe("/myService");
    });

    it("says no service was picked when none is", async () => {
        await setup({
            ...CONFIGURED,
            [SERVICES]: [mrsService({ full_service_path: "/other" }), service],
        });

        await run("mariadb.mrs.addTableToService", tableNode);

        expect(errorMessages).toEqual(["No REST Service selected."]);
        expect(shown).toEqual([]);
    });

    it("offers to add the schema first, and adds it", async () => {
        const { api, state } = await setup({
            ...CONFIGURED,
            [SERVICES]: [service],
            [SCHEMAS]: [],
            [COLUMNS]: ACTOR_COLUMNS,
        });
        // The schema exists once it was created.
        const execute = api.executeSql;
        api.executeSql = (connectionId, sql, page) => {
            if (sql.startsWith("CREATE REST SCHEMA")) {
                api.answers[SCHEMAS] = [schema];
            }

            return execute(connectionId, sql, page);
        };
        setInformationMessageAnswer("Yes");

        await run("mariadb.mrs.addTableToService", tableNode);

        expect(informationMessageCalls[0]).toEqual({
            message: "The database schema sakila has not been added to the "
                + "REST Service. Do you want to add the schema now?",
            items: [{ modal: true }, "Yes"],
        });
        expect(api.sent).toContain(
            "CREATE REST SCHEMA /sakila ON SERVICE /myService FROM `sakila`;");
        expect(state.refreshed).toBe(1);
        expect(dialog().dialog).toBe("object");
    });

    it("adds neither schema nor object when that is declined", async () => {
        const { api } = await setup({
            ...CONFIGURED,
            [SERVICES]: [service],
            [SCHEMAS]: [],
        });

        await run("mariadb.mrs.addTableToService", tableNode);

        expect(informationMessageCalls).toHaveLength(1);
        expect(api.sent.some((sql) => { return sql.startsWith("CREATE"); }))
            .toBe(false);
        expect(shown).toEqual([]);
    });

    it("stops where the schema added cannot be found", async () => {
        await setup({
            ...CONFIGURED,
            [SERVICES]: [service],
            [SCHEMAS]: [],
        });
        setInformationMessageAnswer("Yes");

        await run("mariadb.mrs.addTableToService", tableNode);

        expect(shown).toEqual([]);
    });

    it("edits an object with its stored data mapping", async () => {
        const stored = { ...mrsObject(), data_mappings: [] };
        const { api } = await setup({
            [SERVICES]: [service],
            [SCHEMAS]: [schema],
            [COLUMNS]: ACTOR_COLUMNS,
            ["SHOW CREATE REST VIEW /actor ON SERVICE /myService SCHEMA "
                + "/sakila FORMAT=JSON"]: stored,
        });

        await run("mariadb.mrs.editDbObject", objectNode);

        const spec = dialog();
        expect(spec.title).toBe("Adjust the REST Object Configuration");
        expect((spec.context as IObjectContext).existingPath).toBe("/actor");

        api.sent.length = 0;
        await expect(spec.save(spec.values)).resolves.toBeUndefined();
        expect(api.sent[0]).toMatch(/^ALTER REST VIEW \/actor/);
    });

    it("reads a procedure's parameters", async () => {
        const { api } = await setup({
            [SERVICES]: [service],
            [SCHEMAS]: [schema],
            ["SHOW REST COLUMNS FROM PROCEDURE `sakila`.`film_in_stock` "
                + "FORMAT=JSON"]: {
                schema: "sakila",
                name: "film_in_stock",
                type: "PROCEDURE",
                parameters: [],
            },
        });

        await run("mariadb.mrs.editDbObject", {
            ...objectNode,
            object: mrsObject({
                name: "film_in_stock", object_type: "PROCEDURE",
                request_path: "/filmInStock",
            }),
        });

        expect(api.sent).toContain("SHOW CREATE REST PROCEDURE /filmInStock "
            + "ON SERVICE /myService SCHEMA /sakila FORMAT=JSON;");
        expect(shown).toHaveLength(1);
    });
});

describe("content sets", () => {
    const LANGUAGE = "rest.get_folder_mrs_script_language";
    const DEFINITIONS = "rest.get_folder_mrs_script_definitions";

    it("uploads a folder as a new content set, then applies the dialog",
        async () => {
            const { actions, api, toolCalls } = await setup({
                [SERVICES]: [service],
                "SHOW REST CONTENT SETS ON SERVICE /myService FORMAT=JSON":
                    [mrsContentSet({ request_path: "/web" })],
            }, {
                toolAnswers: {
                    "rest.load_content_set": {
                        content: [{
                            type: "text",
                            text: JSON.stringify({ files: ["/a", "/b"] }),
                        }],
                    },
                },
            });

            await run("mariadb.mrs.addContentSet", serviceNode());

            const spec = dialog();
            expect(spec.dialog).toBe("contentSet");
            expect(spec.title).toBe("Enter Configuration Values for the New "
                + "MRS Static Content Set");
            expect(spec.context).toEqual({ services: ["/myService"] });
            const values = spec.values as IContentSetDialogValues;
            expect(values.servicePath).toBe("/myService");

            api.sent.length = 0;
            await expect(spec.save({
                ...values, directory: "/src/web", requestPath: " /web ",
            })).resolves.toBeUndefined();
            expect(toolCalls).toEqual([{
                name: "rest.load_content_set",
                args: {
                    connection_id: "uuid-1",
                    directory: "/src/web",
                    content_set_path: "/web",
                    service_path: "/myService",
                    ignore_list: values.ignoreList,
                    load_scripts: false,
                    requires_auth: values.requiresAuth,
                    replace: true,
                },
                timeoutMs: MRS_UPLOAD_TIMEOUT_MS,
            }]);
            expect(api.sent.at(-1)).toMatch(/^ALTER REST CONTENT SET \/web/);
            // One action, however long the upload takes: a spinner, then
            // what it came to, with the upload and the settings under it.
            const reported = actions.slice(-2);
            expect(reported[0]).toMatchObject({
                message: "Creating REST Content Set '/web'\u2026",
                pending: true,
            });
            expect(reported[1]).toMatchObject({
                id: reported[0]!.id,
                message: "Created REST Content Set '/web'", detail: "2 files",
            });
            expect(reported[1]!.statements?.map((step) => {
                return step.sql.split("(")[0]!.split(" ").slice(0, 4).join(" ");
            })).toEqual(["rest.load_content_set", "SHOW REST CONTENT SETS",
                "ALTER REST CONTENT SET"]);
        });

    it("deploys the OpenAPI UI of the service it is asked on", async () => {
        const other = { ...service, full_service_path: "/other",
            url_context_root: "/other", is_current: true };
        const { toolCalls, actions } = await setup({
            [SERVICES]: [other, service],
            "SHOW REST CONTENT SETS ON SERVICE /myService FORMAT=JSON":
                [mrsContentSet({ request_path: "/openApiUi" })],
        }, {
            toolAnswers: {
                "rest.load_content_set": {
                    content: [{
                        type: "text",
                        text: JSON.stringify({ files: ["/index.html"] }),
                    }],
                },
            },
        });

        await run("mariadb.mrs.deployOpenApiUi", serviceNode());

        const spec = dialog();
        expect(spec.title).toBe("Deploy the OpenAPI Web UI");
        expect(spec.context).toEqual({ services: ["/other", "/myService"],
            openApiUi: true });
        const values = spec.values as IContentSetDialogValues;
        // The service right-clicked, not the current one; open to everyone.
        expect(values).toMatchObject({ servicePath: "/myService",
            requestPath: "/openApiUi", requiresAuth: false, directory: "" });

        await expect(spec.save(values)).resolves.toBeUndefined();
        // No folder: the plugin downloads Swagger UI itself.
        expect(toolCalls).toEqual([{
            name: "rest.load_content_set",
            args: {
                connection_id: "uuid-1", content_set_path: "/openApiUi",
                service_path: "/myService", open_api_ui: true,
                requires_auth: false, replace: true,
            },
            timeoutMs: MRS_UPLOAD_TIMEOUT_MS,
        }]);
        expect(actions.at(-1)).toMatchObject({
            message: "Created REST Content Set '/openApiUi'", detail: "1 file",
        });
    });

    it("leaves the scripts to the plugin where they are to be loaded",
        async () => {
            const { toolCalls } = await setup({
                [SERVICES]: [service], [CONTENT_SETS]: [],
            }, {
                toolAnswers: {
                    "rest.load_content_set": {
                        content: [{ type: "text", text: "{\"files\":[]}" }],
                    },
                },
            });
            await run("mariadb.mrs.addContentSet", serviceNode());

            await dialog().save({
                ...dialog().values as IContentSetDialogValues,
                directory: "/d", loadScripts: true,
            });

            expect(toolCalls[0]!.args).not.toHaveProperty("load_scripts");
        });

    it("chooses the metadata schema before the upload", async () => {
        const { api, toolCalls } = await setup({
            [SERVICES]: [service], [CONTENT_SETS]: [],
        }, {
            toolAnswers: {
                "rest.load_content_set": {
                    content: [{ type: "text", text: "{\"files\":[]}" }],
                },
            },
        });
        await run("mariadb.mrs.addContentSet", serviceNode(DEV));
        api.calls.length = 0;

        await dialog().save({
            ...dialog().values as IContentSetDialogValues, directory: "/d",
        });

        expect(api.calls[0]!.statements).toEqual([USE_DEV]);
        expect(toolCalls).toHaveLength(1);
    });

    it("analyzes a folder's MRS scripts for the dialog", async () => {
        const { toolCalls } = await setup({ [SERVICES]: [service] }, {
            toolAnswers: {
                [LANGUAGE]: { content: [{ type: "text", text: "TypeScript" }] },
                [DEFINITIONS]: {
                    content: [{
                        type: "text", text: "{\"script_modules\":[]}",
                    }],
                },
            },
        });
        await run("mariadb.mrs.addContentSet", serviceNode());

        await expect(dialog().analyzeFolder!("/d", "x")).resolves.toEqual({
            language: "TypeScript",
            definitions: { script_modules: [] },
        });
        expect(toolCalls.map((call) => { return call.name; }))
            .toEqual([LANGUAGE, DEFINITIONS]);
    });

    it("reports no scripts for a folder without any", async () => {
        const { toolCalls } = await setup({ [SERVICES]: [service] }, {
            toolAnswers: {
                [LANGUAGE]: { content: [{ type: "text", text: "null" }] },
            },
        });
        await run("mariadb.mrs.addContentSet", serviceNode());

        await expect(dialog().analyzeFolder!("/d", "")).resolves.toEqual({});
        expect(toolCalls).toHaveLength(1);
    });

    it("says a service is needed first", async () => {
        await setup({ [SERVICES]: [] });

        await run("mariadb.mrs.addContentSet", serviceNode());

        expect(errorMessages).toEqual([
            "Please create a REST Service before adding a content set."]);
    });

    it("edits a content set with ALTER only", async () => {
        const { api, toolCalls } = await setup({ [SERVICES]: [service] });

        await run("mariadb.mrs.editContentSet", contentSetNode);

        const spec = dialog();
        expect(spec.title).toBe(
            "Adjust the MRS Static Content Set Configuration");
        expect(spec.context).toEqual({
            services: ["/myService"], existingPath: "/app",
        });
        await expect(spec.save(spec.values)).resolves.toBeUndefined();
        expect(api.sent.at(-1)).toMatch(/^ALTER REST CONTENT SET \/app/);
        expect(toolCalls).toEqual([]);
    });

    it("has a content set's files follow a change of its authentication",
        async () => {
            const { api } = await setup({
                [SERVICES]: [service],
                [STATUS]: mrsStatus({ metadata_schema: "acme_rest" }),
            });

            await run("mariadb.mrs.editContentSet", contentSetNode);

            const spec = dialog();
            await spec.save({
                ...spec.values as IContentSetDialogValues,
                requiresAuth: true,
            });
            expect(api.sent.at(-1)).toContain(
                "UPDATE `acme_rest`.`content_file` SET requires_auth = 1"
                + " WHERE content_set_id = "
                + "'44444444-0000-0000-0000-000000000001'");
        });

    it("uploads an Explorer folder to the one open connection", async () => {
        await setup({ ...CONFIGURED, [SERVICES]: [service] });

        await run("mariadb.mrs.addFolderAsContentSet",
            Uri.file("/home/me/shop/dist"));

        const values = dialog().values as IContentSetDialogValues;
        expect(values.directory).toBe("/home/me/shop/dist");
        expect(values.requestPath).toBe("/shopContent");
    });

    it("asks which connection where several are open", async () => {
        const other = "app@localhost:3311";
        const { connections } = await setup({
            ...CONFIGURED, [SERVICES]: [service],
        }, { uris: [URI, other] });
        await connections.connect(other, UI_BACKEND_SESSION);
        quickPickAnswers.push(other);

        await run("mariadb.mrs.addFolderAsContentSet", Uri.file("/d"));

        expect(quickPickCalls[0]!.map((item) => { return item.label; }))
            .toEqual([URI, other]);
        expect(shown).toHaveLength(1);
    });

    it("needs an open connection for an Explorer folder", async () => {
        await setup({}, { open: false });

        await run("mariadb.mrs.addFolderAsContentSet", Uri.file("/d"));

        expect(errorMessages).toEqual(["Please open a connection with the "
            + "MariaDB REST Service configured in the Connections view "
            + "first."]);
        expect(quickPickCalls).toEqual([]);
    });
});

describe("auth apps", () => {
    const vendors = [
        { id: "30000000-0000-0000-0000-000000000000", name: "MRS",
            comments: null, enabled: true },
        { id: "11000000-0000-0000-0000-000000000000", name: "Google",
            comments: null, enabled: true },
    ];
    const roles = [{
        id: "r1", caption: "Full Access", derived_from_role_id: null,
        specific_to_service_id: null, description: null, options: null,
    }];

    it("adds an app", async () => {
        const { api } = await setup({ [VENDORS]: vendors, [ROLES]: roles });

        await run("mariadb.mrs.addAuthApp", {
            kind: "mrsAuthAppGroup", uri: URI,
        });

        const spec = dialog();
        expect(spec.dialog).toBe("authApp");
        expect(spec.title).toBe("Enter Configuration Values for the New MRS "
            + "Authentication App");
        expect(spec.context as IAuthAppContext).toEqual({
            vendors: [
                { id: vendors[0]!.id, name: "MRS" },
                { id: vendors[1]!.id, name: "Google" },
            ],
            roles: ["Full Access"],
            hasSecret: false,
        });
        expect((spec.values as IAuthAppDialogValues).defaultRole)
            .toBe("Full Access");

        await expect(spec.save({
            ...spec.values as IAuthAppDialogValues, name: "Mine",
        })).resolves.toBeUndefined();
        expect(api.sent.at(-1))
            .toMatch(/^CREATE REST AUTH APP 'Mine' VENDOR MRS/);
    });

    it("adds an app and links it to the service", async () => {
        const { api } = await setup({ [VENDORS]: vendors, [ROLES]: roles });

        await run("mariadb.mrs.addAndLinkAuthApp", serviceNode());

        const spec = dialog();
        expect((spec.context as IAuthAppContext).linkToService)
            .toBe("/myService");
        await spec.save({ ...spec.values as IAuthAppDialogValues, name: "A" });
        expect(api.sent.at(-1)).toBe(
            "ALTER REST SERVICE /myService ADD AUTH APP 'A';");
    });

    it("edits an app from either of its rows", async () => {
        for (const node of [authAppNode, serviceAuthAppNode]) {
            shown = [];
            const { api } = await setup({ [VENDORS]: vendors, [ROLES]: roles });

            await run("mariadb.mrs.editAuthApp", {
                ...node, authApp: mrsAuthApp({ has_app_secret: true }),
            });

            const spec = dialog();
            expect(spec.title).toBe(
                "Adjust the MRS Authentication App Configuration");
            expect(spec.context).toMatchObject({
                existingName: "MRS", hasSecret: true,
            });
            await expect(spec.save(spec.values)).resolves.toBeUndefined();
            expect(api.sent.at(-1)).toMatch(/^ALTER REST AUTH APP 'MRS'/);
        }
    });
});

describe("users", () => {
    const roles = [
        {
            id: "r1", caption: "Full Access", derived_from_role_id: null,
            specific_to_service_id: null, description: null, options: null,
        },
        {
            id: "r2", caption: "Shop Reader", derived_from_role_id: null,
            specific_to_service_id: "s1", specific_to_service: "/myService",
            description: null, options: null,
        },
    ];

    it("adds a user with the app's default role", async () => {
        const { api } = await setup({ [ROLES]: roles });

        await run("mariadb.mrs.addUser", {
            ...authAppNode, authApp: mrsAuthApp({ default_role_id: "r1" }),
        });

        const spec = dialog();
        expect(spec.dialog).toBe("user");
        expect(spec.title).toBe("Enter new MariaDB REST User Values");
        expect(spec.context as IUserContext).toEqual({
            authApp: "MRS",
            authAppVendorId: "30000000-0000-0000-0000-000000000000",
            allRoles: ["Full Access", "Shop Reader"],
            roleServices: {
                "Full Access": null, "Shop Reader": "/myService",
            },
            existingRoles: [],
            hasPassword: false,
        });
        const values = spec.values as IUserDialogValues;
        expect(values.roles).toEqual(["Full Access"]);

        await expect(spec.save({
            ...values, name: "bob", password: "Secret1!x",
        })).resolves.toBeUndefined();
        expect(api.sent.at(-2)).toMatch(
            /^CREATE REST USER 'bob'@'MRS' IDENTIFIED BY 'Secret1!x'/);
        expect(api.sent.at(-1)).toBe(
            "GRANT REST ROLE 'Full Access' ON ANY SERVICE TO 'bob'@'MRS';");
    });

    it("edits a user as SHOW CREATE has it", async () => {
        const full = mrsUser({
            roles: [{ role_id: "r2", caption: "Shop Reader" }],
        });
        const { api } = await setup({
            [ROLES]: roles,
            "SHOW CREATE REST USER 'anna'@'MRS' FORMAT=JSON": full,
        });

        await run("mariadb.mrs.editUser", userNode);

        const spec = dialog();
        expect(spec.title).toBe("Adjust the REST User");
        expect(spec.context).toMatchObject({
            existingName: "anna",
            existingRoles: ["Shop Reader"],
            hasPassword: true,
        });

        await expect(spec.save({
            ...spec.values as IUserDialogValues, roles: ["Full Access"],
        })).resolves.toBeUndefined();
        expect(api.sent.slice(-3)).toEqual([
            expect.stringMatching(/^ALTER REST USER 'anna'@'MRS'/),
            "REVOKE REST ROLE 'Shop Reader' ON SERVICE /myService FROM "
            + "'anna'@'MRS';",
            "GRANT REST ROLE 'Full Access' ON ANY SERVICE TO 'anna'@'MRS';",
        ]);
    });

    it("edits a user without a name from its list entry", async () => {
        const { api } = await setup({ [ROLES]: roles });

        await run("mariadb.mrs.editUser", {
            ...userNode, user: mrsUser({ name: null, has_password: false }),
        });

        expect(api.sent.some((sql) => {
            return sql.startsWith("SHOW CREATE REST USER");
        })).toBe(false);
        expect(dialog().context).not.toHaveProperty("existingName");
    });
});

/**
 * @param calls The tools called.
 *
 * @returns Those that wrote an SDK, not the read of a folder's options.
 */
const dumps = <T extends { name: string }>(calls: T[]): T[] => {
    return calls.filter((call) => {
        return call.name !== "rest.get_sdk_options";
    });
};

describe("the rest tools", () => {
    it("exports the SDK with the options the folder keeps", async () => {
        const { toolCalls } = await setup({}, {
            toolAnswers: {
                "rest.get_sdk_options": {
                    content: [{
                        type: "text",
                        text: JSON.stringify({ sdkLanguage: "Python" }),
                    }],
                },
            },
        });
        fileDialogs.saveAnswer = Uri.file("/out/my.mrs.sdk");

        await run("mariadb.mrs.exportServiceSdk", serviceNode());

        expect(fileDialogs.saveCalls[0]).toMatchObject({
            title: "Export REST Service SDK Files...",
            saveLabel: "Export SDK Files",
        });
        expect(toolCalls).toEqual([{
            name: "rest.get_sdk_options", args: { directory: "/out/my.mrs.sdk" },
        }]);
        const spec = dialog();
        expect(spec.dialog).toBe("sdkExport");
        expect(spec.title).toBe("Export MRS SDK Files for /myService");
        expect(spec.values).toEqual({
            directory: "/out/my.mrs.sdk",
            serviceUrl: "https://localhost:8443/myService",
            sdkLanguage: "Python",
            addAppBaseClass: "",
            header: "",
        });

        await expect(spec.save({
            ...spec.values as ISdkExportValues,
            addAppBaseClass: "MrsBaseAppPreact.ts",
            header: "// hi",
        })).resolves.toBeUndefined();
        expect(toolCalls[1]).toEqual({
            name: "rest.dump_sdk_service_files",
            args: {
                connection_id: "uuid-1",
                directory: "/out/my.mrs.sdk",
                options: {
                    url_context_root: "/myService",
                    service_url: "https://localhost:8443/myService",
                    sdk_language: "Python",
                    add_app_base_class: "MrsBaseAppPreact.ts",
                    header: "// hi",
                },
            },
            timeoutMs: MRS_TOOL_TIMEOUT_MS,
        });
    });

    it("starts the SDK export from the defaults where none are kept",
        async () => {
            const { api, toolCalls } = await setup({}, {
                toolAnswers: {
                    "rest.get_sdk_options": {
                        isError: true,
                        content: [{ type: "text", text: "no options" }],
                    },
                },
            });
            fileDialogs.saveAnswer = Uri.file("/out/x");

            await run("mariadb.mrs.exportServiceSdk", serviceNode(DEV));

            const spec = dialog();
            expect(spec.values).toMatchObject({ sdkLanguage: "TypeScript" });
            await spec.save(spec.values);
            expect(api.sent).toEqual([USE_DEV]);
            expect(toolCalls[1]!.args.options).toEqual({
                url_context_root: "/myService",
                service_url: "https://localhost:8443/myService",
                sdk_language: "TypeScript",
            });
        });

    it("exports nothing when the folder is not picked", async () => {
        const { toolCalls } = await setup();

        await run("mariadb.mrs.exportServiceSdk", serviceNode());

        expect(toolCalls).toEqual([]);
        expect(shown).toEqual([]);
    });

    it("dumps a service as a project", async () => {
        const { toolCalls } = await setup();
        fileDialogs.saveAnswer = Uri.file("/out/Shop.ZIP");
        inputBoxAnswers.push("shop", "The shop", "MariaDB", "2.0.0");
        fileDialogs.openAnswer = [Uri.file("/icon.png")];

        await run("mariadb.mrs.dumpServiceAsProject", serviceNode());

        expect(toolCalls).toEqual([{
            name: "rest.dump_service",
            args: {
                connection_id: "uuid-1",
                kind: "project",
                project_path: "/out/Shop.ZIP",
                services: [{
                    name: "/myService",
                    include_database_endpoints: true,
                    include_static_endpoints: true,
                    include_dynamic_endpoints: true,
                }],
                settings: {
                    name: "shop",
                    description: "The shop",
                    publisher: "MariaDB",
                    version: "2.0.0",
                    icon_path: "/icon.png",
                },
                overwrite: false,
                zip: true,
            },
            timeoutMs: MRS_TOOL_TIMEOUT_MS,
        }]);
        // Done is a row of the connection's Actions, not a notification.
        expect(informationMessages).toEqual([]);
    });

    it("dumps a project folder without an icon", async () => {
        const { api, toolCalls } = await setup();
        fileDialogs.saveAnswer = Uri.file("/out/shop");
        inputBoxAnswers.push("shop", "", "", "1.0.0");

        await run("mariadb.mrs.dumpServiceAsProject", serviceNode(DEV));

        expect(api.sent).toEqual([USE_DEV]);
        expect(toolCalls[0]!.args).toMatchObject({ zip: false });
        expect((toolCalls[0]!.args.settings as object))
            .not.toHaveProperty("icon_path");
    });

    describe("a REST project's target", () => {
        let folder: string;

        beforeEach(async () => {
            folder = await mkdtemp(join(tmpdir(), "rest-project-"));
        });

        afterEach(async () => {
            await rm(folder, { recursive: true, force: true });
        });

        it("replaces a ZIP file only once that is confirmed", async () => {
            const zip = join(folder, "shop.zip");
            await writeFile(zip, "old");
            fileDialogs.saveAnswer = Uri.file(zip);
            const { toolCalls } = await setup();

            await run("mariadb.mrs.dumpServiceAsProject", serviceNode());

            expect(warningMessages)
                .toEqual(["Replace the existing file shop.zip?"]);
            expect(toolCalls).toEqual([]);

            setWarningMessageAnswer("Replace");
            inputBoxAnswers.push("shop", "", "", "1.0.0");
            await run("mariadb.mrs.dumpServiceAsProject", serviceNode());

            expect(toolCalls).toHaveLength(1);
            expect(toolCalls[0]!.args).toMatchObject(
                { project_path: zip, zip: true, overwrite: true });
        });

        it("takes an empty folder, without overwriting", async () => {
            fileDialogs.saveAnswer = Uri.file(folder);
            inputBoxAnswers.push("shop", "", "", "1.0.0");
            const { toolCalls } = await setup();

            await run("mariadb.mrs.dumpServiceAsProject", serviceNode());

            expect(warningMessages).toEqual([]);
            expect(toolCalls[0]!.args).toMatchObject(
                { project_path: folder, zip: false, overwrite: false });
        });

        it("refuses a place the project cannot go to, and asks again",
            async () => {
                const file = join(folder, "file");
                const zipFolder = join(folder, "folder.zip");
                await writeFile(file, "");
                await mkdir(zipFolder);

                for (const [path, problem] of [
                    [folder, `The folder ${folder} is not empty.`],
                    [file, `${file} is a file, not a folder.`],
                    [zipFolder, `${zipFolder} is a folder, not a ZIP file.`],
                ] as const) {
                    resetVscodeMock();
                    const { toolCalls } = await setup();
                    fileDialogs.saveAnswer = Uri.file(path);
                    setWarningMessageAnswer("Choose Another");

                    await run("mariadb.mrs.dumpServiceAsProject",
                        serviceNode());

                    // Asked again, refused again, and then given up.
                    expect(fileDialogs.saveCalls).toHaveLength(2);
                    expect(warningMessages).toEqual([problem, problem]);
                    expect(toolCalls).toEqual([]);
                }
            });
    });

    it("dumps no project when a question is cancelled", async () => {
        for (const answers of [[undefined], ["shop", undefined]]) {
            resetVscodeMock();
            const { toolCalls } = await setup();
            fileDialogs.saveAnswer = Uri.file("/out/shop");
            inputBoxAnswers.push(...answers);

            await run("mariadb.mrs.dumpServiceAsProject", serviceNode());

            expect(toolCalls).toEqual([]);
        }
    });

    it("dumps no project when the target is not picked", async () => {
        const { toolCalls } = await setup();

        await run("mariadb.mrs.dumpServiceAsProject", serviceNode());

        expect(inputBoxAnswers).toEqual([]);
        expect(toolCalls).toEqual([]);
    });

    it("loads a project from disk", async () => {
        const { api, state, toolCalls } = await setup();
        fileDialogs.openAnswer = [Uri.file("/p.zip")];

        await run("mariadb.mrs.loadProjectFromDisk", serviceNode(DEV));

        expect(api.sent).toEqual([USE_DEV]);
        expect(toolCalls).toEqual([{
            name: "rest.load_service",
            args: { connection_id: "uuid-1", kind: "project",
                project_path: "/p.zip" },
            timeoutMs: MRS_TOOL_TIMEOUT_MS,
        }]);
        expect(state.refreshed).toBe(1);
        // Done is a row of the connection's Actions, not a notification.
        expect(informationMessages).toEqual([]);
    });

    it("loads no project when none is picked", async () => {
        const { toolCalls } = await setup();

        await run("mariadb.mrs.loadProjectFromDisk", root());

        expect(toolCalls).toEqual([]);
    });

    it("loads a service from disk, under another path if given",
        async () => {
            const { state, toolCalls } = await setup();
            fileDialogs.openAnswer = [Uri.file("/svc.mrs.sql")];
            inputBoxAnswers.push("  ", " /copy ");

            await run("mariadb.mrs.loadServiceFromDisk", root());
            await run("mariadb.mrs.loadServiceFromDisk", root());

            expect(toolCalls.map((call) => { return call.args; })).toEqual([
                { connection_id: "uuid-1", file_path: "/svc.mrs.sql" },
                {
                    connection_id: "uuid-1",
                    file_path: "/svc.mrs.sql",
                    as_path: "/copy",
                },
            ]);
            expect(toolCalls[0]!.name).toBe("rest.load_service");
            expect(state.refreshed).toBe(2);
        });

    it("loads no service when cancelled", async () => {
        const { toolCalls } = await setup();

        await run("mariadb.mrs.loadServiceFromDisk", root());
        fileDialogs.openAnswer = [Uri.file("/svc.mrs.sql")];
        await run("mariadb.mrs.loadServiceFromDisk", root());

        expect(toolCalls).toEqual([]);
    });

    it("rebuilds an SDK folder of the Explorer", async () => {
        const { toolCalls } = await setup(CONFIGURED);

        await run("mariadb.mrs.rebuildMrsSdk", Uri.file("/app/x.mrs.sdk"));

        // The folder's options say whether a project made it: none did.
        expect(toolCalls).toEqual([{
            name: "rest.get_sdk_options",
            args: { directory: "/app/x.mrs.sdk" },
        }, {
            name: "rest.dump_sdk_service_files",
            args: {
                connection_id: "uuid-1",
                directory: "/app/x.mrs.sdk",
                options: {},
            },
            timeoutMs: MRS_TOOL_TIMEOUT_MS,
        }]);
        // Done is a row of the connection's Actions, not a notification.
        expect(informationMessages).toEqual([]);
    });

    it("rebuilds in the metadata schema picked", async () => {
        const { api, toolCalls } = await setup({
            [METADATA_SCHEMAS]: [
                metadataSchema("mariadb_rest_service"), metadataSchema(DEV),
            ],
            [STATUS]: mrsStatus(),
        });
        quickPickAnswers.push(DEV);

        await run("mariadb.mrs.rebuildMrsSdk", Uri.file("/x.mrs.sdk"));

        expect(api.sent.at(-1)).toBe(USE_DEV);
        expect(toolCalls.map((call) => { return call.name; })).toEqual([
            "rest.get_sdk_options", "rest.dump_sdk_service_files"]);
    });

    it("rebuilds nothing without the REST Service", async () => {
        const { toolCalls } = await setup({ [METADATA_SCHEMAS]: [] });

        await run("mariadb.mrs.rebuildMrsSdk", Uri.file("/x.mrs.sdk"));

        expect(dumps(toolCalls)).toEqual([]);
        expect(errorMessages).toHaveLength(1);
    });

    it("needs an open connection to rebuild, offering no empty pick",
        async () => {
            const { toolCalls } = await setup({}, { open: false });

            await run("mariadb.mrs.rebuildMrsSdk", Uri.file("/x.mrs.sdk"));

            expect(errorMessages).toEqual(["Please open a connection with "
                + "the MariaDB REST Service configured in the Connections "
                + "view first."]);
            expect(dumps(toolCalls)).toEqual([]);
            // As adding a folder does: nothing to pick from is not asked.
            expect(quickPickCalls).toEqual([]);
        });
});

describe("an MSM project's rows", () => {
    const PROJECT = "/work/shop.msm.project";
    const restRoot = { kind: "restRoot", projectPath: PROJECT };
    const projectSchema = { kind: "schema", projectPath: PROJECT,
        schema: "shop" };
    const projectTable = { kind: "object", projectPath: PROJECT,
        schema: "shop", objectType: "table", name: "item" };

    /** A project whose REST SQL is kept in memory, as the commands' host. */
    const project = (
        sql = "\n-- Create a REST service\n\n\n",
        outline?: IOutlineRest,
    ) => {
        const state = { sql, saved: 0, failed: 0, asked: [] as string[],
            /** What was sent to msm to put into Section 180. */
            writes: [] as Array<{ statements: string[];
                replaces?: IObjectPlace; }>,
            /** What was sent to msm to remove from it. */
            drops: [] as Array<[IMsmRestItem, string]>,
            /** The SDKs msm was asked to write. */
            sdks: [] as Array<{ service: string; directory: string;
                options: IMsmRestSdkOptions; }> };
        const source = projectRestSource({
            snapshot: () => {
                return Promise.resolve({
                    format: "msm-schema/1", schema: "shop",
                    tables: [{
                        name: "item",
                        columns: [{ name: "id", type: "INT" },
                            { name: "name", type: "VARCHAR(45)" }],
                        indexes: [{ name: null, kind: "primary",
                            columns: ["id"] }],
                    }],
                    views: [{ name: "items" }],
                });
            },
            restSql: () => { return Promise.resolve(state.sql); },
            // msm places them; appended here, so that the dialogs read
            // them back.
            write: (statements, replaces) => {
                state.writes.push({ statements,
                    ...(replaces === undefined ? {} : { replaces }) });
                state.sql += statements.map((statement) => {
                    return `\n${statement}\n`;
                }).join("");

                return Promise.resolve();
            },
            drop: (item, statement) => {
                state.drops.push([item, statement]);

                return Promise.resolve();
            },
            dumpSdk: (service, directory, options) => {
                state.sdks.push({ service, directory, options });

                return Promise.resolve();
            },
            // mariadb-lsp's outline; none where it lacks the details.
            restOutline: () => { return Promise.resolve(outline); },
            saved: () => { state.saved += 1; },
            failed: () => { state.failed += 1; },
        });

        return {
            state,
            projectRest: (projectPath: string) => {
                state.asked.push(projectPath);

                return source;
            },
        };
    };

    const SERVICE = "CREATE OR REPLACE REST SERVICE /svc;";
    const SCHEMA = "CREATE OR REPLACE REST SCHEMA /shop ON SERVICE /svc "
        + "FROM `shop`;";

    it("adds a REST service with the Connections view's dialog, written "
        + "to the project as CREATE OR REPLACE", async () => {
        const { projectRest, state } = project();
        const { api } = await setup({}, { projectRest });

        await run("mariadb.mrs.addService", restRoot);

        const spec = dialog();
        expect(state.asked).toEqual([PROJECT]);
        expect(spec.dialog).toBe("service");
        expect(spec.title).toBe("Add New REST Service");
        // The built-in apps are there to pick, on no server's word.
        expect(spec.context).toEqual({
            allAuthApps: ["MariaDB", "MRS"], linkedAuthApps: [],
            forScript: true,
        });
        const values = spec.values as IServiceDialogValues;
        expect(values.authApps).toEqual(["MRS"]);

        await spec.save({ ...values, path: "/svc" });

        expect(state.writes).toHaveLength(1);
        const [statement] = state.writes[0]!.statements;
        expect(statement).toMatch(
            /^CREATE OR REPLACE REST SERVICE \/svc\n {4}ENABLED\n/u);
        expect(statement).toMatch(/ {4}ADD AUTH APP 'MRS';$/u);
        // A script has no session: no USE, and nothing goes to a server.
        expect(state.writes[0]!.statements).toHaveLength(1);
        expect(api.sent).toEqual([]);
    });

    it("sends msm the statement of a service the project has already, "
        + "which msm puts in the old one's place",
        async () => {
            const { projectRest, state } = project(`\n${SERVICE}\n\n${SCHEMA}\n`);
            await setup({}, { projectRest });

            await run("mariadb.mrs.addService", restRoot);
            const spec = dialog();
            await spec.save({
                ...spec.values as IServiceDialogValues, path: "/svc",
                published: true,
            });

            expect(state.writes).toEqual([{ statements: [
                expect.stringMatching(
                    /^CREATE OR REPLACE REST SERVICE \/svc\n {4}ENABLED\n {4}PUBLISHED\n/u),
            ] }]);
        });

    it("adds the schema with the objects ticked, as CREATE OR REPLACE",
        async () => {
            const { projectRest, state } = project(`\n${SERVICE}\n`);
            await setup({}, { projectRest });

            await run("mariadb.mrs.addSchema", projectSchema);

            const spec = dialog();
            expect(spec.dialog).toBe("schema");
            expect(spec.context).toEqual({
                services: ["/svc"],
                dbObjects: [
                    { name: "item", type: "TABLE", details: "2 columns" },
                    { name: "items", type: "VIEW", details: "" },
                ],
                forScript: true,
            });
            const values = spec.values as ISchemaDialogValues;
            expect(values).toMatchObject({
                servicePath: "/svc", requestPath: "/shop", dbSchema: "shop" });

            await spec.save({ ...values, restObjects: [
                dbObjectKey({ name: "item", type: "TABLE" }),
                dbObjectKey({ name: "items", type: "VIEW" })] });

            // In one call, the schema first; each names its service and
            // schema, as msm wants them.
            expect(state.writes).toHaveLength(1);
            const [schema, item, items] = state.writes[0]!.statements;
            expect(schema).toMatch(
                /^CREATE OR REPLACE REST SCHEMA \/shop ON SERVICE \/svc FROM `shop`\n/u);
            expect(item).toMatch(new RegExp("^CREATE OR REPLACE REST VIEW "
                + "/item\n {4}ON SERVICE /svc SCHEMA /shop\n {4}AS "
                + "`shop`\\.`item` CLASS `SvcShopItem` \\{\n", "u"));
            // A view whose columns the snapshot does not know is left to
            // the server to map.
            expect(items).toMatch(new RegExp("^CREATE OR REPLACE REST VIEW "
                + "/items\n {4}ON SERVICE /svc SCHEMA /shop\n {4}AS "
                + "`shop`\\.`items` CLASS `SvcShopItems`\n", "u"));
        });

    const ITEM = "CREATE OR REPLACE REST VIEW /item\n"
        + "    ON SERVICE /svc SCHEMA /shop\n"
        + "    AS `shop`.`item` CLASS `Item` @INSERT {\n"
        + "        id: id @SORTABLE @KEY\n"
        + "    }\n"
        + "    PRIVATE\n"
        + "    ITEMS PER PAGE 10\n"
        + "    COMMENT 'Items';";

    /** The project's REST object row of /item, as the tree makes it. */
    const itemRow = async (
        projectRest: (projectPath: string) => IRestSource | undefined,
    ): Promise<unknown> => {
        const source = projectRest(PROJECT)!;
        const [service] = await source.services();
        const [schema] = await source.schemas("/svc");
        const [object] = await source.objects("/svc", "/shop");

        return { kind: "restObject", projectPath: PROJECT, file: "dev.sql",
            line: 0, service, schema, object };
    };

    /** /item as mariadb-lsp's outline reports it (rest_object_details). */
    const ITEM_OUTLINE: IOutlineRest = { services: [{ path: "/svc",
        schemas: [{ path: "/shop", schema: "shop", objects: [{
            kind: "view", path: "/item", object_schema: null,
            object_name: "item", class: "Item", crud: ["INSERT"],
            fields: [{ name: "id", column: "id", reference: null,
                options: ["SORTABLE", "KEY"], datatype: null,
                json_schema: null }],
            parameters: null, results: [], enabled: "PRIVATE",
            requires_auth: null, items_per_page: 10, comment: "Items",
            media_type: null, media_type_autodetect: false, format: null,
            auth_procedure: null, options: null, merge_options: false,
            metadata: null, force: false,
        }] }] }] };

    it("edits a project's REST object with the Connections view's dialog, "
        + "read from mariadb-lsp's outline", async () => {
        const { projectRest, state } = project(
            `\n${SERVICE}\n\n${SCHEMA}\n\n${ITEM}\n`, ITEM_OUTLINE);
        await setup({}, { projectRest });

        await run("mariadb.mrs.editDbObject", await itemRow(projectRest));

        const spec = dialog();
        expect(spec.title).toBe("Adjust the REST Object Configuration");
        expect(spec.context).toMatchObject({ existingPath: "/item",
            forScript: true });
        const values = spec.values as IObjectDialogValues;
        expect(values).toMatchObject({ servicePath: "/svc",
            schemaPath: "/shop", requestPath: "/item",
            enabled: ENABLED_STATE.private, itemsPerPage: "10",
            comments: "Items" });
        expect(values.document.className).toBe("Item");
        expect(values.document.crud.insert).toBe(true);
        // What the block leaves out is off.
        expect(values.document.fields.map((field) => {
            return [field.name, field.enabled, field.allowSorting];
        })).toEqual([["id", true, true], ["name", false, false]]);

        // Renamed: no ALTER; msm puts it where the old one stood.
        await spec.save({ ...values, requestPath: "/things" });

        expect(state.writes).toEqual([{
            statements: [expect.stringMatching(
                /^CREATE OR REPLACE REST VIEW \/things\n/u)],
            replaces: { servicePath: "/svc", schemaPath: "/shop",
                requestPath: "/item" },
        }]);
        expect(state.writes[0]!.statements[0]).not.toContain("ALTER");
    });

    it("refuses to edit a project's REST object where mariadb-lsp does not "
        + "report its details: no SQL is parsed here", async () => {
        const { projectRest, state } = project(
            `\n${SERVICE}\n\n${SCHEMA}\n\n${ITEM}\n`);
        const { mrsCommands } = await setup({}, { projectRest });
        const before = state.sql;

        await run("mariadb.mrs.editDbObject", await itemRow(projectRest));

        expect(shown).toEqual([]);
        expect(errorMessages.join("\n")).toContain("rest_object_details");
        // A figure's entry finds the object by its paths, then is refused
        // the same way.
        await expect(mrsCommands.editProjectRestObject(PROJECT, "/SVC",
            "/shop", "/Item")).rejects.toThrow(/mariadb-lsp/u);
        expect(state.sql).toBe(before);
    });

    /** /svc and /shop as mariadb-lsp's outline reports them (rest_settings). */
    const settingsOutline = (): IOutlineRest => {
        const outline = structuredClone(ITEM_OUTLINE);
        Object.assign(outline.services![0]!, {
            request_path: "/svc", developers: [], enabled: true,
            published: true, protocol: "HTTP", comment: "Main",
            auth_path: "/login", auth_redirection: null,
            auth_validation: null, auth_page_content: null,
            options: { a: 1 }, merge_options: false, metadata: null,
            auth_apps: [{ name: "MRS" }, { name: "MariaDB" }],
        });
        Object.assign(outline.services![0]!.schemas![0]!, {
            enabled: "DISABLED", requires_auth: true, items_per_page: 30,
            comment: "Shop", options: null, merge_options: false,
            metadata: { m: 1 },
        });

        return outline;
    };

    it("edits a project's REST service with the Connections view's dialog, "
        + "its statement replaced where it stands", async () => {
        const { projectRest, state } = project(
            `\n${SERVICE}\n\n${SCHEMA}\n\n${ITEM}\n`, settingsOutline());
        await setup({}, { projectRest });
        const [service] = await projectRest(PROJECT)!.services();

        await run("mariadb.mrs.editService", { kind: "restService",
            projectPath: PROJECT, file: "dev.sql", line: 0, service });

        const spec = dialog();
        expect(spec.title).toBe("Adjust the REST Service Configuration");
        expect(spec.context).toEqual({ allAuthApps: ["MariaDB", "MRS"],
            linkedAuthApps: ["MRS", "MariaDB"], existingPath: "/svc",
            forScript: true });
        const values = spec.values as IServiceDialogValues;
        expect(values).toMatchObject({ path: "/svc", enabled: true,
            published: true, protocol: "HTTP", comments: "Main",
            authPath: "/login", authApps: ["MRS", "MariaDB"] });

        await spec.save({ ...values, comments: "Changed",
            authApps: ["MRS"] });

        // Its statement again, which msm puts in the old one's place.
        expect(state.writes).toHaveLength(1);
        const [statement] = state.writes[0]!.statements;
        expect(state.writes[0]!.statements).toHaveLength(1);
        expect(statement).toMatch(/^CREATE OR REPLACE REST SERVICE \/svc\n/u);
        expect(statement).toContain("COMMENT 'Changed'");
        expect(statement).toContain("REMOVE AUTH APP 'MariaDB' IF EXISTS");
        expect(statement).not.toContain("ALTER");

        // A rename would leave its schemas and objects behind.
        await expect(spec.save({ ...values, path: "/other" }))
            .rejects.toThrow(/renamed/u);
    });

    it("edits a project's REST schema with the Connections view's dialog",
        async () => {
            const { projectRest, state } = project(
                `\n${SERVICE}\n\n${SCHEMA}\n\n${ITEM}\n`,
                settingsOutline());
            await setup({}, { projectRest });
            const source = projectRest(PROJECT)!;
            const [service] = await source.services();
            const [schema] = await source.schemas("/svc");

            await run("mariadb.mrs.editSchema", { kind: "restSchema",
                projectPath: PROJECT, file: "dev.sql", line: 0, service,
                schema });

            const spec = dialog();
            expect(spec.title).toBe("Adjust the REST Schema Configuration");
            expect(spec.context).toMatchObject({ existingPath: "/shop",
                existingService: "/svc", forScript: true });
            const values = spec.values as ISchemaDialogValues;
            expect(values).toMatchObject({ servicePath: "/svc",
                requestPath: "/shop", dbSchema: "shop",
                enabled: ENABLED_STATE.disabled, requiresAuth: true,
                itemsPerPage: "30", comments: "Shop" });

            await spec.save({ ...values, itemsPerPage: "50" });

            expect(state.writes).toEqual([{ statements: [
                expect.stringMatching(
                    /^CREATE OR REPLACE REST SCHEMA \/shop ON SERVICE \/svc/u),
            ] }]);
            expect(state.writes[0]!.statements[0]).toContain(
                "ITEMS PER PAGE 50");
            await expect(spec.save({ ...values, requestPath: "/store" }))
                .rejects.toThrow(/renamed/u);
        });

    it("refuses MERGE OPTIONS, which the dialog would make the whole",
        async () => {
            const merged = structuredClone(ITEM_OUTLINE);
            merged.services![0]!.schemas![0]!.objects![0]!.merge_options = true;
            const { projectRest } = project(
                `\n${SERVICE}\n\n${SCHEMA}\n\n${ITEM}\n`, merged);
            await setup({}, { projectRest });

            await run("mariadb.mrs.editDbObject", await itemRow(projectRest));

            expect(shown).toEqual([]);
            expect(errorMessages.join("\n")).toContain("MERGE OPTIONS");
        });

    it("asks for a REST service first", async () => {
        const { projectRest } = project();
        await setup({}, { projectRest });

        await run("mariadb.mrs.addSchema", projectSchema);
        await run("mariadb.mrs.addTableToService", projectTable);

        expect(shown).toEqual([]);
        expect(errorMessages).toEqual([
            "Please create a REST Service before adding a DB Schema.",
            "Please create a REST Service before adding DB Objects."]);
    });

    it("adds a table to its REST schema, adding the schema where the "
        + "service has none for it", async () => {
        const { projectRest, state } = project(`\n${SERVICE}\n`);
        await setup({}, { projectRest });
        setInformationMessageAnswer("Yes");

        await run("mariadb.mrs.addTableToService", projectTable);

        expect(state.sql).toBe(`\n${SERVICE}\n\n${SCHEMA}\n`);
        expect(state.saved).toBe(1);
        const spec = dialog();
        expect(spec.dialog).toBe("object");
        expect(spec.context).toEqual({
            services: ["/svc"], schemas: { "/svc": ["/shop"] },
            forScript: true,
        });
        const values = spec.values as IObjectDialogValues;
        expect(values).toMatchObject({
            servicePath: "/svc", schemaPath: "/shop", requestPath: "/item" });

        await spec.save(values);
        // Saved again, its statement again: msm replaces the first.
        await spec.save({ ...values, requiresAuth: false });

        expect(state.writes.slice(1)).toEqual([
            { statements: [expect.stringMatching(
                /^CREATE OR REPLACE REST VIEW \/item\n/u)] },
            { statements: [expect.stringMatching(
                /AUTHENTICATION NOT REQUIRED/u)] },
        ]);
    });

    it("deletes a project's REST service, schema and object through msm, "
        + "once confirmed", async () => {
        const { projectRest, state } = project(
            `\n${SERVICE}\n\n${SCHEMA}\n\n${ITEM}\n`);
        const { api } = await setup({}, { projectRest });
        const row = await itemRow(projectRest) as {
            service: unknown; schema: unknown; };

        setWarningMessageAnswer("Delete REST Object");
        await run("mariadb.mrs.deleteDbObject", row);
        setWarningMessageAnswer("Delete REST Schema");
        await run("mariadb.mrs.deleteSchema", { kind: "restSchema",
            projectPath: PROJECT, service: row.service, schema: row.schema });
        setWarningMessageAnswer("Delete REST Service");
        await run("mariadb.mrs.deleteService", { kind: "restService",
            projectPath: PROJECT, service: row.service });

        expect(state.drops).toEqual([
            [{ kind: "object", service: "/svc", schema: "/shop",
                object: "/item" },
            "DROP REST VIEW /item FROM SERVICE /svc SCHEMA /shop;"],
            [{ kind: "schema", service: "/svc", schema: "/shop" },
                "DROP REST SCHEMA /shop FROM SERVICE /svc;"],
            [{ kind: "service", service: "/svc" }, "DROP REST SERVICE /svc;"],
        ]);
        expect(state.saved).toBe(3);
        // Nothing goes to a server.
        expect(api.sent).toEqual([]);
    });

    it("deletes nothing from a project where the user says no", async () => {
        const { projectRest, state } = project(`\n${SERVICE}\n`);
        await setup({}, { projectRest });
        const [service] = await projectRest(PROJECT)!.services();

        setWarningMessageAnswer(undefined);
        await run("mariadb.mrs.deleteService", { kind: "restService",
            projectPath: PROJECT, service });

        expect(state.drops).toEqual([]);
        expect(state.saved).toBe(0);
    });

    it("writes a project service's REST client SDK through msm, from the "
        + "project alone", async () => {
        const { projectRest, state } = project(`\n${SERVICE}\n`);
        const { api, toolCalls } = await setup({}, { projectRest });
        const [service] = await projectRest(PROJECT)!.services();
        fileDialogs.saveAnswer = Uri.file("/out/svc.mrs.sdk");

        await run("mariadb.mrs.exportServiceSdk", { kind: "restService",
            projectPath: PROJECT, service });

        const spec = dialog();
        expect(spec.dialog).toBe("sdkExport");
        // On no server: the setting's REST Daemon URL.
        expect(spec.values).toMatchObject({
            directory: "/out/svc.mrs.sdk",
            serviceUrl: "https://localhost:8443/svc",
            sdkLanguage: "TypeScript",
        });
        await spec.save({ ...spec.values as ISdkExportValues,
            header: "// hi" });

        expect(state.sdks).toEqual([{
            service: "/svc",
            directory: "/out/svc.mrs.sdk",
            options: { service_url: "https://localhost:8443/svc",
                sdk_language: "TypeScript", header: "// hi" },
        }]);
        // Only the folder's options were read; nothing went to a server.
        expect(dumps(toolCalls)).toEqual([]);
        expect(api.sent).toEqual([]);
    });

    it("rebuilds an SDK folder a project's service was dumped to from the "
        + "project, with no connection", async () => {
        const { projectRest, state } = project(`\n${SERVICE}\n`);
        const { toolCalls } = await setup({}, {
            open: false,
            projectRest,
            toolAnswers: {
                "rest.get_sdk_options": {
                    content: [{
                        type: "text",
                        text: JSON.stringify({ serviceId: null,
                            msmProject: { path: "../../shop.msm.project",
                                service: "/svc" } }),
                    }],
                },
            },
        });

        await run("mariadb.mrs.rebuildMrsSdk",
            Uri.file("/work/app/svc.mrs.sdk"));

        expect(state.asked).toEqual([PROJECT]);
        expect(state.sdks).toEqual([{ service: "/svc",
            directory: "/work/app/svc.mrs.sdk", options: {} }]);
        expect(dumps(toolCalls)).toEqual([]);
        expect(errorMessages).toEqual([]);
    });
});

describe("a notebook's REST SDK", () => {
    const SCHEMAS = "SHOW REST SCHEMAS ON SERVICE /myService FORMAT=JSON";
    const VIEWS = "SHOW REST VIEWS ON SERVICE /myService SCHEMA /sakila "
        + "FORMAT=JSON";
    const LISTED = {
        ...CONFIGURED,
        [SERVICES]: [service],
        [SCHEMAS]: [schema],
        [VIEWS]: [mrsObject()],
        [CONTENT_SETS]: [],
        "SHOW REST AUTH APPS ON SERVICE /myService FORMAT=JSON": [mrsAuthApp()],
        [ANY_APPS]: [mrsAuthApp()],
    };

    it("tells ids apart in any of their forms", () => {
        expect(sameId("11111111-0000-0000-0000-000000000001",
            "0x11111111000000000000000000000001")).toBe(true);
        expect(sameId("AB-cd", "abcd")).toBe(true);
        expect(sameId("11111111-0000-0000-0000-000000000001",
            "11111111-0000-0000-0000-000000000002")).toBe(false);
    });

    it("opens the service dialog on the service an id names", async () => {
        const { mrsCommands } = await setup(LISTED);

        await mrsCommands.openForNotebook(URI, "mrsEditService",
            "0x11111111000000000000000000000001");

        const spec = dialog();
        expect(spec.dialog).toBe("service");
        expect(spec.title).toBe("Adjust the REST Service Configuration");
    });

    it("adds a service where no id is given", async () => {
        const { mrsCommands } = await setup(LISTED);

        await mrsCommands.openForNotebook(URI, "mrsEditService");

        expect(dialog().dialog).toBe("service");
        expect((dialog().context as { existingPath?: string }).existingPath)
            .toBeUndefined();
    });

    it("opens the schema and object dialogs on what an id names",
        async () => {
            const { mrsCommands } = await setup({
                ...LISTED,
                ["SHOW REST COLUMNS FROM TABLE `sakila`.`actor` FORMAT=JSON"]:
                    ACTOR_COLUMNS,
                ["SHOW CREATE REST VIEW /actor ON SERVICE /myService SCHEMA "
                    + "/sakila FORMAT=JSON"]: { ...mrsObject(),
                    data_mappings: [] },
            });

            await mrsCommands.openForNotebook(URI, "mrsEditSchema",
                schema.id);
            await mrsCommands.openForNotebook(URI, "mrsEditDbObject",
                mrsObject().id);

            expect(shown.map((spec) => { return spec.dialog; }))
                .toEqual(["schema", "object"]);
        });

    it("opens the content set dialog on a folder the cell gives",
        async () => {
            const { mrsCommands } = await setup(LISTED);

            await mrsCommands.openForNotebook(URI, "mrsAddContentSet",
                service.id, "/work/web");

            const spec = dialog();
            expect(spec.dialog).toBe("contentSet");
            expect((spec.values as { directory: string }).directory)
                .toBe("/work/web");
        });

    it("says where an id names nothing", async () => {
        const { mrsCommands } = await setup(LISTED);

        await expect(mrsCommands.openForNotebook(URI, "mrsEditSchema", "x"))
            .rejects.toThrow(/no REST schema x/);
        await expect(mrsCommands.openForNotebook(URI, "mrsEditDbObject", "x"))
            .rejects.toThrow(/no REST object x/);
        await expect(mrsCommands.openForNotebook(URI, "mrsEditSchema"))
            .rejects.toThrow(/needs the id/);
        expect(shown).toEqual([]);
    });

    it("says where the connection has no REST metadata", async () => {
        const { mrsCommands } = await setup({ [METADATA_SCHEMAS]: [] });

        await expect(mrsCommands.openForNotebook(URI, "mrsEditService", "s"))
            .rejects.toThrow(/not configured/);
    });
});
