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

import { describe, expect, it } from "vitest";

import {
    ConnectionManager,
    UI_BACKEND_SESSION,
} from "../../connections/connectionManager.js";
import { inTreeOrder } from "../../connections/connectionFolders.js";
import { OBJECT_GROUP_LABELS } from "../../tree/schemaTree.js";
import {
    ConnectionsModel,
    LIST_PAGE_SIZE,
    filterTargetOf,
    matchesFilter,
    type ConnectionsNode,
    type IConnectionNode,
    type IDiagramsNode,
    type IListPageSizes,
    type ILoadMoreNode,
    type IObjectGroupNode,
    type ISchemaDisplay,
    type ISchemaNode,
} from "../../tree/connectionsModel.js";
import { MrsApi } from "../../mrs/mrsApi.js";
import type { IStatementResult } from "../../mcp/types.js";
import {
    hasDiagramsSql,
    listDiagramsSql,
} from "../../modeler/diagramQueries.js";
import {
    DIAGRAM_SESSION,
    DiagramService,
} from "../../modeler/diagramService.js";
import type { IActionRow } from "../../webview/protocol.js";
import { MrsModel, type IMrsRootNode } from "../../tree/mrsModel.js";
import {
    createFakeApi,
    createFakeRestSql,
    createFakeSettings,
    mrsService,
    mrsStatus,
} from "../helpers.js";

/**
 * The roots of a model whose connections are all at the top level, typed as
 * the connection rows they then are.
 *
 * @param model The model.
 *
 * @returns Its root nodes.
 */
const connectionRoots = async (
    model: ConnectionsModel,
): Promise<IConnectionNode[]> => {
    return (await model.getRoots()) as IConnectionNode[];
};

/**
 * A diagram service over a manager, its Actions rows kept.
 *
 * @param rows Where the rows go.
 *
 * @returns The factory `createModel` takes.
 */
const diagramService = (rows: IActionRow[] = []) => {
    return (connections: ConnectionManager): DiagramService => {
        return new DiagramService({
            connect: (target, name) => { return connections.connect(target, name); },
            api: () => { return connections.api(); },
            put: (_connection, row) => { rows.push(row); },
        });
    };
};

/**
 * @param defaultConnection The default connection, if any.
 * @param connectOnOpen Whether expanding a closed connection opens it.
 * @param sqlResults What chosen statements answer.
 * @param diagrams The service that lists diagrams, if any.
 *
 * @returns A model over a fake server holding one schema with one table.
 */
const createModel = (
    defaultConnection?: string,
    connectOnOpen = false,
    sqlResults?: Record<string, IStatementResult | Error>,
    diagrams?: (manager: ConnectionManager) => DiagramService,
    schemaDisplay?: ISchemaDisplay,
) => {
    const api = createFakeApi({
        sqlResults,
        connections: ["dba@localhost:3310", "app@localhost:3311"],
        connectionIds: { "dba@localhost:3310": "uuid-dba" },
        schemas: [
            {
                schema_name: "world",
                schema_type: "User Schema",
                schema_comment: "the sample",
            },
            {
                schema_name: "mysql",
                schema_type: "System Schema",
                schema_comment: "",
            },
        ],
        objects: {
            "world/table": [
                { name: "city", comment: "BASE TABLE" },
                { name: "country" },
            ],
            "world/view": [{ name: "city_view", comment: "VIEW" }],
        },
    });
    const manager = new ConnectionManager(
        () => {
            return Promise.resolve(api);
        },
        createFakeSettings(defaultConnection),
    );

    return {
        api,
        manager,
        model: new ConnectionsModel(manager, () => { return connectOnOpen; },
            undefined, undefined, undefined, diagrams?.(manager),
            schemaDisplay),
    };
};

describe("ConnectionsModel: the current schema and the system schemas", () => {
    const connection: IConnectionNode = {
        kind: "connection",
        uri: "dba@localhost:3310",
        connected: true,
        isDefault: false,
        connectionKind: "gui",
        expandable: true,
    };
    const display = (current: string | undefined, hides: boolean) => {
        return {
            currentSchema: () => { return current; },
            hidesSystemSchemas: () => { return hides; },
        };
    };
    const schemasOf = async (schemaDisplay: ISchemaDisplay) => {
        const { manager, model } = createModel(undefined, false, undefined,
            undefined, schemaDisplay);
        await manager.connect("dba@localhost:3310", UI_BACKEND_SESSION);

        return (await model.getChildren(connection)) as ISchemaNode[];
    };

    it("marks the current schema, and only it", async () => {
        const schemas = await schemasOf(display("world", false));

        expect(schemas.map((schema) => {
            return [schema.schema, schema.current === true];
        })).toEqual([["world", true], ["mysql", false]]);
    });

    it("leaves the system schemas out where they are hidden", async () => {
        const schemas = await schemasOf(display(undefined, true));

        expect(schemas.map((schema) => { return schema.schema; }))
            .toEqual(["world"]);
    });

    it("keeps a hidden system schema that is the current one, first",
        async () => {
            const schemas = await schemasOf(display("mysql", true));

            // The server left it out, so it is not known what it is.
            expect(schemas.map((schema) => {
                return [schema.schema, schema.current === true,
                    schema.schemaType];
            })).toEqual([["mysql", true, undefined],
                ["world", false, "User Schema"]]);
        });

    it("has the server leave the system schemas out", async () => {
        const { api, manager, model } = createModel(undefined, false,
            undefined, undefined, display(undefined, true));
        await manager.connect("dba@localhost:3310", UI_BACKEND_SESSION);
        await model.getChildren(connection);

        expect(api.schemaListings).toMatchObject([
            { limit: LIST_PAGE_SIZE + 1, includeSystemSchemas: false },
        ]);
    });

    it("does not show a current schema that does not exist", async () => {
        // Every schema listed and none hidden: it is not one of them.
        const schemas = await schemasOf(display("gone", false));

        expect(schemas.map((schema) => { return schema.schema; }))
            .toEqual(["world", "mysql"]);
    });

    it("says on the connection row that its system schemas are hidden",
        async () => {
            const { model } = createModel(undefined, false, undefined,
                undefined, display(undefined, true));
            const roots = await model.getRoots();

            expect(roots.every((node) => {
                return node.kind !== "connection"
                    || node.hidesSystemSchemas === true;
            })).toBe(true);
        });
});

describe("ConnectionsModel folders", () => {
    /**
     * @returns A model over connections filed in nested folders, and the
     *          fake behind it.
     */
    const createFiled = () => {
        const api = createFakeApi({
            connections: [
                "top@localhost:1",
                "sb1@localhost:2",
                "note@localhost:3",
                "deep@localhost:4",
            ],
            guiConnections: ["mine@localhost:5"],
            paths: {
                "sb1@localhost:2": "/Sandboxes",
                "note@localhost:3": "/Sandboxes/note_app",
                "deep@localhost:4": "/Archive/2025/q4",
                "mine@localhost:5": "/Sandboxes",
            },
        });
        const model = new ConnectionsModel(
            new ConnectionManager(
                () => { return Promise.resolve(api); },
                createFakeSettings(),
            ),
            () => { return false; },
        );

        return { api, model };
    };

    /**
     * @param nodes Tree nodes.
     *
     * @returns What each row is, briefly.
     */
    const describeNodes = (nodes: ConnectionsNode[]): string[] => {
        return nodes.map((node) => {
            return node.kind === "folder"
                ? `folder ${node.path}`
                : `connection ${node.uri}`;
        });
    };

    it("lists the connections in the order inTreeOrder gives", async () => {
        // The SQL editor's connection picker orders by inTreeOrder; the two
        // must not drift apart.
        const { api, model } = createFiled();

        /**
         * @param nodes The rows to walk, every folder expanded.
         *
         * @returns The connections among them, top to bottom.
         */
        const walk = async (nodes: ConnectionsNode[]): Promise<string[]> => {
            const uris: string[] = [];
            for (const node of nodes) {
                if (node.kind === "folder") {
                    uris.push(...await walk(await model.getChildren(node)));
                } else if (node.kind === "connection") {
                    uris.push(node.uri);
                }
            }

            return uris;
        };

        const shown = await walk(await model.getRoots());
        const listed = await new ConnectionManager(
            () => { return Promise.resolve(api); },
            createFakeSettings(),
        ).listStoredConnections();

        expect(shown).toEqual(inTreeOrder(listed).map(({ uri }) => {
            return uri;
        }));
        expect(shown).toHaveLength(5);
    });

    it("puts the top-level folders first, then the top-level connections",
        async () => {
            const { model } = createFiled();

            expect(describeNodes(await model.getRoots())).toEqual([
                "folder /Archive",
                "folder /Sandboxes",
                "connection top@localhost:1",
            ]);
        });

    it("opens a folder onto its subfolders and its connections, of both lists",
        async () => {
            const { model } = createFiled();
            const roots = await model.getRoots();
            const sandboxes = roots[1]!;

            const children = await model.getChildren(sandboxes);

            expect(sandboxes).toEqual({
                kind: "folder", path: "/Sandboxes", name: "Sandboxes",
                empty: false,
            });
            expect(describeNodes(children)).toEqual([
                "folder /Sandboxes/note_app",
                "connection sb1@localhost:2",
                "connection mine@localhost:5",
            ]);
            expect(describeNodes(await model.getChildren(children[0]!)))
                .toEqual(["connection note@localhost:3"]);
        });

    it("shows a folder that only holds other folders", async () => {
        // Nothing is filed in /Archive or /Archive/2025 themselves; they
        // exist because /Archive/2025/q4 does.
        const { model } = createFiled();
        const [archive] = await model.getRoots();

        const [year] = await model.getChildren(archive!);
        const [quarter] = await model.getChildren(year!);

        expect(year).toMatchObject({ path: "/Archive/2025", name: "2025" });
        expect(describeNodes(await model.getChildren(quarter!)))
            .toEqual(["connection deep@localhost:4"]);
    });

    it("shows the folders the user made, empty until something is in them",
        async () => {
            const api = createFakeApi({
                connections: ["a@b:1"],
                paths: { "a@b:1": "/Work" },
            });
            const model = new ConnectionsModel(
                new ConnectionManager(
                    () => { return Promise.resolve(api); },
                    createFakeSettings(),
                ),
                () => { return false; },
                undefined,
                () => { return ["/Empty/Inner", "/Work"]; },
            );

            const roots = await model.getRoots();

            expect(roots).toEqual([
                { kind: "folder", path: "/Empty", name: "Empty", empty: true },
                { kind: "folder", path: "/Work", name: "Work", empty: false },
            ]);
            expect(await model.getChildren(roots[0]!)).toEqual([{
                kind: "folder", path: "/Empty/Inner", name: "Inner", empty: true,
            }]);
        });

    it("opens a folder from the listing the roots came from", async () => {
        const { api, model } = createFiled();
        const roots = await model.getRoots();
        let listed = 0;
        const listEntries = api.listConnectionEntries.bind(api);
        api.listConnectionEntries = (kind) => {
            listed += 1;

            return listEntries(kind);
        };

        await model.getChildren(roots[1]!);

        expect(listed).toBe(0);
    });
});

describe("ConnectionsModel.getRoots", () => {
    it("lists both connection lists, each knowing which it came from",
        async () => {
            // A connection in the shared MCP list is as usable from the
            // editor as one of the extension's own, so the tree shows both -
            // and has to remember which is which, since that is half of what
            // identifies a connection.
            const api = createFakeApi({
                connections: ["shared@localhost:3306"],
                guiConnections: ["mine@localhost:3307"],
            });
            const model = new ConnectionsModel(
                new ConnectionManager(
                    () => { return Promise.resolve(api); },
                    createFakeSettings(),
                ),
                () => { return false; },
            );

            expect((await connectionRoots(model)).map((node) => {
                return [node.uri, node.connectionKind];
            })).toEqual([
                ["shared@localhost:3306", "mcp"],
                ["mine@localhost:3307", "gui"],
            ]);
        });

    it("lists one node per configured connection", async () => {
        const { model } = createModel();

        await expect(connectionRoots(model)).resolves.toEqual([
            {
                kind: "connection",
                uri: "dba@localhost:3310",
                path: "/",
                connected: false,
                isDefault: false,
                connectionKind: "mcp",
                expandable: false,
            },
            {
                kind: "connection",
                uri: "app@localhost:3311",
                path: "/",
                connected: false,
                isDefault: false,
                connectionKind: "mcp",
                expandable: false,
            },
        ]);
    });

    it("gives a closed connection a twistie only where opening it connects",
        async () => {
            // The twistie is the whole gesture in that mode, and a twistie
            // that can never show anything is a dead end in the other.
            const explicit = await connectionRoots(createModel().model);
            const onOpen = await connectionRoots(createModel(undefined, true).model);

            expect(explicit.map((node) => { return node.expandable; }))
                .toEqual([false, false]);
            expect(onOpen.map((node) => { return node.expandable; }))
                .toEqual([true, true]);
        });

    it("gives an open connection a twistie in either mode", async () => {
        const { manager, model } = createModel();
        await manager.connect("dba@localhost:3310", UI_BACKEND_SESSION);

        expect((await connectionRoots(model))[0].expandable).toBe(true);
    });

    it("marks the default connection", async () => {
        const { model } = createModel("app@localhost:3311");

        const roots = await connectionRoots(model);

        expect(roots.map((node) => {
            return node.isDefault;
        })).toEqual([false, true]);
    });

    it("marks it whether or not the setting names its scheme", async () => {
        // The setting was written before connections carried one, and what
        // db.list_connections reports now always does. They are one
        // connection, so the marker has to survive the difference - either
        // way round, since a setting written now carries the scheme and a
        // connection stored before the change is still listed without one.
        const withScheme = await connectionRoots(createModel(
            "mariadb://app@localhost:3311",
        ).model);

        expect(withScheme.map((node) => { return node.isDefault; }))
            .toEqual([false, true]);

        const api = createFakeApi({
            connections: ["mariadb://app@localhost:3311"],
        });
        const listed = new ConnectionsModel(
            new ConnectionManager(
                () => { return Promise.resolve(api); },
                createFakeSettings("app@localhost:3311"),
            ),
            () => { return false; },
        );

        expect((await connectionRoots(listed))[0].isDefault).toBe(true);
    });

    it("marks an open connection", async () => {
        const { manager, model } = createModel();
        await manager.connect("dba@localhost:3310", UI_BACKEND_SESSION);

        const roots = await connectionRoots(model);

        expect(roots[0].connected).toBe(true);
        expect(roots[1].connected).toBe(false);
    });
});

describe("ConnectionsModel.getChildren", () => {
    const connectionNode = (connected: boolean): IConnectionNode => {
        return {
            kind: "connection",
            uri: "dba@localhost:3310",
            connected,
            isDefault: false,
            connectionKind: "gui",
            expandable: connected,
        };
    };

    it("gives a closed connection no children", async () => {
        const { model } = createModel();

        await expect(model.getChildren(connectionNode(false)))
            .resolves.toEqual([]);
    });

    it("does not open a closed connection to answer for its children",
        async () => {
            // Even where expanding the row is what opens a connection: the
            // tree asks again on every refresh, so a connection that opened
            // itself here could never be disconnected.
            const { manager, model } = createModel(undefined, true);

            await expect(model.getChildren(connectionNode(false)))
                .resolves.toEqual([]);
            expect(manager.isConnected("dba@localhost:3310")).toBe(false);
        });

    it("marks a connection an editor has open, though the tree has not",
        async () => {
            const { manager, model } = createModel();
            await manager.connect("dba@localhost:3310");

            const [node] = await connectionRoots(model);

            // What the row says, and what disconnecting it closes, is
            // the whole of what is open on the connection.
            expect(node.connected).toBe(true);
            // The tree browses on its own connection, which is not open
            // yet, so it has nothing to show until it is.
            await expect(model.getChildren(node)).resolves.toEqual([]);
        });

    it("lists the schemas of an open connection", async () => {
        const { manager, model } = createModel();
        await manager.connect("dba@localhost:3310", UI_BACKEND_SESSION);

        await expect(model.getChildren(connectionNode(true)))
            .resolves.toEqual([
                {
                    kind: "schema",
                    uri: "dba@localhost:3310",
                    schema: "world",
                    schemaType: "User Schema",
                    comment: "the sample",
                },
                {
                    kind: "schema",
                    uri: "dba@localhost:3310",
                    schema: "mysql",
                    schemaType: "System Schema",
                    comment: "",
                },
            ]);
    });

    it("gives a schema one folder per object type, and no Diagrams folder "
        + "where it has no msm_metadata view",
        async () => {
            const { api, manager, model } = createModel(undefined, false,
                undefined, diagramService());
            await manager.connect("dba@localhost:3310", UI_BACKEND_SESSION);
            const schema: ISchemaNode = {
                kind: "schema",
                uri: "dba@localhost:3310",
                schema: "world",
                schemaType: "User Schema",
                comment: "",
            };

            const groups = await model.getChildren(schema);

            expect(groups.map((node) => {
                return (node as IObjectGroupNode).objectType;
            })).toEqual([
                "table", "view", "function", "procedure",
                "sequence", "trigger", "event",
            ]);
            // Expanding a schema costs one look for the diagrams view, and
            // nothing more until a folder is opened.
            expect(api.scripts).toEqual([]);
            expect(api.statements.map((statement) => {
                return statement.sql;
            })).toEqual([hasDiagramsSql("world")]);
        });

    it("names every object group", () => {
        expect(Object.values(OBJECT_GROUP_LABELS)).toEqual([
            "Tables", "Views", "Functions", "Procedures",
            "Sequences", "Triggers", "Events",
        ]);
    });

    it("lists the objects of a group", async () => {
        const { manager, model } = createModel();
        await manager.connect("dba@localhost:3310", UI_BACKEND_SESSION);
        const group: IObjectGroupNode = {
            kind: "objectGroup",
            uri: "dba@localhost:3310",
            schema: "world",
            objectType: "table",
        };

        await expect(model.getChildren(group)).resolves.toEqual([
            {
                kind: "object",
                uri: "dba@localhost:3310",
                schema: "world",
                objectType: "table",
                name: "city",
                comment: "BASE TABLE",
            },
            {
                kind: "object",
                uri: "dba@localhost:3310",
                schema: "world",
                objectType: "table",
                name: "country",
                comment: undefined,
            },
        ]);
    });

    it("gives an empty group no children", async () => {
        const { manager, model } = createModel();
        await manager.connect("dba@localhost:3310", UI_BACKEND_SESSION);

        await expect(model.getChildren({
            kind: "objectGroup",
            uri: "dba@localhost:3310",
            schema: "world",
            objectType: "event",
        })).resolves.toEqual([]);
    });

    it("gives a group of a closed connection no children", async () => {
        const { model } = createModel();

        await expect(model.getChildren({
            kind: "objectGroup",
            uri: "dba@localhost:3310",
            schema: "world",
            objectType: "table",
        })).resolves.toEqual([]);
    });

    it("gives an object no children", async () => {
        const { model } = createModel();

        await expect(model.getChildren({
            kind: "object",
            uri: "dba@localhost:3310",
            schema: "world",
            objectType: "table",
            name: "city",
        })).resolves.toEqual([]);
    });
});

describe("a connection's caption and color", () => {
    it("reaches the connection's node", async () => {
        const api = createFakeApi({
            connections: ["shop@localhost:1", "plain@localhost:2"],
            looks: { "shop@localhost:1": { caption: "Shop", color: "red" } },
        });
        const model = new ConnectionsModel(
            new ConnectionManager(
                () => { return Promise.resolve(api); },
                createFakeSettings(),
            ),
            () => { return false; },
        );

        const [shop, plain] = await model.getRoots();

        expect(shop).toMatchObject({
            uri: "shop@localhost:1", caption: "Shop", color: "red",
        });
        expect(plain).not.toHaveProperty("caption");
        expect(plain).not.toHaveProperty("color");
    });
});

describe("ConnectionsModel with the REST Service", () => {
    /**
     * @param answers What the server answers REST SQL with.
     *
     * @returns A model with REST Service rows over a fake server.
     */
    const createMrsModel = (answers: Record<string, unknown> = {}) => {
        const api = createFakeRestSql({
            answers,
            connections: ["dba@localhost:3310"],
            connectionIds: { "dba@localhost:3310": "uuid-dba" },
            schemas: [{
                schema_name: "world",
                schema_type: "User Schema",
                schema_comment: "",
            }],
        });
        const manager = new ConnectionManager(
            () => { return Promise.resolve(api); },
            createFakeSettings(),
        );
        const mrs = new MrsModel(new MrsApi(async () => {
            return await manager.api();
        }), (uri) => {
            return manager.connectionIdFor(uri, UI_BACKEND_SESSION);
        });
        const model = new ConnectionsModel(manager, () => { return false; },
            undefined, undefined, mrs);

        return { api, manager, model };
    };

    const connectionNode: IConnectionNode = {
        kind: "connection",
        uri: "dba@localhost:3310",
        connected: true,
        isDefault: false,
        connectionKind: "mcp",
        expandable: true,
    };

    it("puts the REST Service root before the schemas", async () => {
        const { manager, model } = createMrsModel({
            "SHOW REST METADATA SCHEMAS FORMAT=JSON": [{
                schema_name: "mariadb_rest_service",
                version: "5.0.0",
                current: true,
            }],
            "SHOW REST METADATA STATUS FORMAT=JSON": mrsStatus(),
        });
        await manager.connect("dba@localhost:3310", UI_BACKEND_SESSION);

        const children = await model.getChildren(connectionNode);

        expect(children.map((child) => { return child.kind; }))
            .toEqual(["mrsRoot", "schema"]);
        expect(children[0]).toEqual({
            kind: "mrsRoot",
            uri: "dba@localhost:3310",
            status: mrsStatus(),
            showPrivate: false,
        });
    });

    it("shows only the schemas where there is no REST metadata",
        async () => {
            const { manager, model } = createMrsModel({
                "SHOW REST METADATA SCHEMAS FORMAT=JSON": [],
            });
            await manager.connect("dba@localhost:3310", UI_BACKEND_SESSION);

            const children = await model.getChildren(connectionNode);

            expect(children.map((child) => { return child.kind; }))
                .toEqual(["schema"]);
        });

    it("asks nothing about REST while the connection is closed",
        async () => {
            const { api, model } = createMrsModel();

            await expect(model.getChildren(connectionNode))
                .resolves.toEqual([]);
            expect(api.sent).toEqual([]);
        });

    it("hands a REST Service row's children to the REST model", async () => {
        const { manager, model } = createMrsModel({
            "SHOW REST SERVICES FORMAT=JSON": [mrsService()],
        });
        await manager.connect("dba@localhost:3310", UI_BACKEND_SESSION);
        const root: IMrsRootNode = {
            kind: "mrsRoot",
            uri: "dba@localhost:3310",
            status: mrsStatus(),
            showPrivate: false,
        };

        const children = await model.getChildren(root);

        expect(children.map((child) => { return child.kind; })).toEqual([
            "mrsService", "mrsDaemonGroup", "mrsAuthAppGroup"]);
    });

    it("gives a REST Service row nothing without a REST model", async () => {
        const { manager } = createMrsModel();
        const model = new ConnectionsModel(manager, () => { return false; });

        await expect(model.getChildren({
            kind: "mrsAuthAppGroup", uri: "dba@localhost:3310",
        })).resolves.toEqual([]);
    });
});

describe("ConnectionsModel: a schema's diagrams", () => {
    const uri = "dba@localhost:3310";
    const schema: ISchemaNode = {
        kind: "schema", uri, schema: "world", schemaType: "User Schema",
        comment: "",
    };
    const folder: IDiagramsNode = { kind: "diagrams", uri, schema: "world" };
    const withView = {
        [hasDiagramsSql("world")]: {
            result_sets: [{ columns: ["TABLE_NAME"],
                rows: [{ TABLE_NAME: "msm_metadata" }] }],
        },
        [listDiagramsSql("world", "msm_metadata")]: {
            result_sets: [{
                columns: ["name"],
                rows: [{ name: "MRS" }, { name: "MRS Status" }],
            }],
        },
    };

    it("puts a Diagrams folder first where the schema has the view",
        async () => {
            const { manager, model } = createModel(undefined, false, withView,
                diagramService());
            await manager.connect(uri, UI_BACKEND_SESSION);

            const children = await model.getChildren(schema);

            expect(children[0]).toEqual(folder);
            expect((children[1] as IObjectGroupNode).objectType).toBe("table");
        });

    it("leaves the folder out where the schema cannot be looked into",
        async () => {
            const { manager, model } = createModel(undefined, false, {
                [hasDiagramsSql("world")]: new Error("access denied"),
            }, diagramService());
            await manager.connect(uri, UI_BACKEND_SESSION);

            const children = await model.getChildren(schema);

            expect(children[0].kind).toBe("objectGroup");
        });

    it("marks the folders of a system schema, where nothing is added",
        async () => {
            const { manager, model } = createModel(undefined, false, withView);
            await manager.connect(uri, UI_BACKEND_SESSION);

            const user = await model.getChildren(schema);
            const system = await model.getChildren({ ...schema,
                schemaType: "System Schema" });

            expect((user[0] as IObjectGroupNode).system).toBeUndefined();
            expect((system[0] as IObjectGroupNode).system).toBe(true);
        });

    it("shows no Diagrams folder without a service to list them", async () => {
        const { api, manager, model } = createModel(undefined, false, withView);
        await manager.connect(uri, UI_BACKEND_SESSION);

        const children = await model.getChildren(schema);

        expect(children[0].kind).toBe("objectGroup");
        expect(api.statements).toEqual([]);
    });

    it("lists the diagrams the view names", async () => {
        const { manager, model } = createModel(undefined, false, withView,
            diagramService());
        await manager.connect(uri, UI_BACKEND_SESSION);

        await expect(model.getChildren(folder)).resolves.toEqual([
            { kind: "diagram", uri, schema: "world", name: "MRS" },
            { kind: "diagram", uri, schema: "world", name: "MRS Status" },
        ]);
    });

    it("lists them out of msm's old view where the schema has only that",
        async () => {
            const { api, manager, model } = createModel(undefined, false, {
                [hasDiagramsSql("world")]: {
                    result_sets: [{ columns: ["TABLE_NAME"],
                        rows: [{ TABLE_NAME: "msm_schema_diagrams" }] }],
                },
                [listDiagramsSql("world", "msm_schema_diagrams")]: {
                    result_sets: [{ columns: ["name"], rows: [{ name: "MRS" }] }],
                },
            }, diagramService());
            await manager.connect(uri, UI_BACKEND_SESSION);

            expect((await model.getChildren(schema))[0]).toEqual(folder);
            await expect(model.getChildren(folder)).resolves.toEqual([
                { kind: "diagram", uri, schema: "world", name: "MRS" },
            ]);
            expect(api.statements.at(-1)?.sql).toBe(
                "SELECT `name` FROM `world`.`msm_schema_diagrams` "
                + "WHERE `format` LIKE '%diagram%'");
        });

    it("lists them on the Diagram session, put in the Actions", async () => {
        const rows: IActionRow[] = [];
        const { api, manager, model } = createModel(undefined, false,
            withView, diagramService(rows));
        await manager.connect(uri, UI_BACKEND_SESSION);

        const diagrams = await model.getChildren(folder);

        expect(diagrams).toHaveLength(2);
        expect(manager.connectionIdFor(uri, DIAGRAM_SESSION)).toBeDefined();
        expect(api.statements.at(-1)?.sql).toBe(listDiagramsSql("world", "msm_metadata"));
        // The spinner while it runs, then what it read, both on the
        // Diagram session with the look for the view and the listing
        // under it.
        expect(rows.map((row) => { return row.kind; }))
            .toEqual(["pending", "info"]);
        expect(rows[1]).toMatchObject({
            connection: uri,
            connectionLabel: DIAGRAM_SESSION,
            message: "Listed 2 diagrams of world",
        });
        expect(rows[1].children?.map((row) => {
            return [row.statement, row.message];
        })).toEqual([
            [hasDiagramsSql("world"), "Found world.msm_metadata"],
            [listDiagramsSql("world", "msm_metadata"), "Listed 2 diagrams of world"],
        ]);
        expect(rows[0].id).toBe(rows[1].id);
    });
});

/** The connection the paging and filter tests browse. */
const PAGED_URI = "dba@localhost:3310";

/**
 * @returns A fresh row of it: the model knows a row by its URI, so each
 *          test can have its own.
 */
const pagedConnection = (): IConnectionNode => {
    return {
        kind: "connection",
        uri: PAGED_URI,
        connected: true,
        isDefault: false,
        connectionKind: "gui",
        expandable: true,
    };
};

/** The Tables folder of its schema `big`. */
const bigTables: IObjectGroupNode = {
    kind: "objectGroup",
    uri: PAGED_URI,
    schema: "big",
    objectType: "table",
};

/**
 * @param prefix What each name starts with.
 * @param count How many.
 *
 * @returns `prefix00000` and on, sorted as the server sorts them.
 */
const numbered = (prefix: string, count: number): string[] => {
    return Array.from({ length: count }, (_, index) => {
        return `${prefix}${String(index).padStart(5, "0")}`;
    });
};

/**
 * @param nodes Rows listed.
 *
 * @returns What each says: a name, or where a Load More row is.
 */
const rowNames = (nodes: ConnectionsNode[]): string[] => {
    return nodes.map((node) => {
        switch (node.kind) {
            case "schema": { return node.schema; }
            case "object": { return node.name; }
            case "loadMore": { return `more after ${node.shown}`; }
            default: { return node.kind; }
        }
    });
};

/**
 * @param schemas The names of the server's user schemas.
 * @param tables The names of the tables of its schema `big`.
 * @param current The connection's current schema.
 * @param pageSizes How many are listed at a time; left out, the default.
 *
 * @returns A model over it, its connection opened, and the fake behind it.
 */
const createPaged = async (schemas: string[], tables: string[] = [],
    current?: string, pageSizes?: IListPageSizes) => {
    const api = createFakeApi({
        connections: [PAGED_URI],
        connectionIds: { [PAGED_URI]: "uuid-dba" },
        schemas: schemas.map((schema_name) => {
            return { schema_name, schema_type: "User Schema",
                schema_comment: "" };
        }),
        objects: {
            "big/table": tables.map((name) => { return { name }; }),
        },
    });
    const manager = new ConnectionManager(
        () => { return Promise.resolve(api); },
        createFakeSettings(),
    );
    const model = new ConnectionsModel(manager, () => { return false; },
        undefined, undefined, undefined, undefined, {
            currentSchema: () => { return current; },
            hidesSystemSchemas: () => { return false; },
        }, pageSizes);
    await manager.connect(PAGED_URI, UI_BACKEND_SESSION);

    return { api, model };
};

describe("ConnectionsModel: listings in pages", () => {
    it("shows the first page of schemas, then a Load More row", async () => {
        const { api, model } = await createPaged(numbered("s", 450));
        const connection = pagedConnection();
        const first = await model.getChildren(connection);

        expect(first).toHaveLength(LIST_PAGE_SIZE + 1);
        expect(rowNames(first).slice(-2))
            .toEqual(["s00199", "more after 200"]);
        // One more than is shown, which is how it knows there are more.
        expect(api.schemaListings).toEqual([
            { limit: LIST_PAGE_SIZE + 1, includeSystemSchemas: true },
        ]);

        model.loadMore(first.at(-1) as ILoadMoreNode);
        const second = await model.getChildren(connection);
        expect(rowNames(second).slice(-2))
            .toEqual(["s00399", "more after 400"]);

        model.loadMore(second.at(-1) as ILoadMoreNode);
        const last = await model.getChildren(connection);
        expect(last).toHaveLength(450);
        expect(last.at(-1)!.kind).toBe("schema");
    });

    it("has no Load More row where one page holds them all", async () => {
        const { model } = await createPaged(numbered("s", LIST_PAGE_SIZE));
        const schemas = await model.getChildren(pagedConnection());

        expect(schemas).toHaveLength(LIST_PAGE_SIZE);
        expect(schemas.some((node) => { return node.kind === "loadMore"; }))
            .toBe(false);
    });

    it("shows a current schema not loaded yet first, and once only",
        async () => {
            const { model } = await createPaged(numbered("s", 450), [],
                "s00300");
            const connection = pagedConnection();
            const first = await model.getChildren(connection);

            expect(rowNames(first).slice(0, 2)).toEqual(["s00300", "s00000"]);
            expect((first[0] as ISchemaNode).current).toBe(true);

            model.loadMore(first.at(-1) as ILoadMoreNode);
            const second = await model.getChildren(connection);
            expect(rowNames(second).filter((name) => {
                return name === "s00300";
            })).toHaveLength(1);
            expect(rowNames(second)[0]).toBe("s00000");
            expect((second[300] as ISchemaNode).current).toBe(true);
        });

    it("pages an object folder's objects", async () => {
        const { api, model } = await createPaged(["big"],
            numbered("t", 250));
        const first = await model.getChildren(bigTables);

        expect(rowNames(first).slice(-2)).toEqual(["t00199", "more after 200"]);
        expect(api.objectListings).toEqual([
            { group: "big/table", options: { limit: LIST_PAGE_SIZE + 1 } },
        ]);

        model.loadMore(first.at(-1) as ILoadMoreNode);
        const all = await model.getChildren(bigTables);
        expect(all).toHaveLength(250);
        expect(all.at(-1)!.kind).toBe("object");
    });

    it("lists schemas and objects in the page sizes set for each",
        async () => {
            let schemas = 3;
            const { api, model } = await createPaged(numbered("s", 10),
                numbered("t", 10), undefined, {
                    schemas: () => { return schemas; },
                    objects: () => { return 4; },
                });
            const connection = pagedConnection();

            const first = await model.getChildren(connection);
            expect(rowNames(first)).toEqual(["s00000", "s00001", "s00002",
                "more after 3"]);
            expect((first.at(-1) as ILoadMoreNode).pageSize).toBe(3);
            expect(rowNames(await model.getChildren(bigTables)).at(-1))
                .toBe("more after 4");
            expect(api.objectListings.at(-1)!.options)
                .toMatchObject({ limit: 5 });

            // A click lists the page its row offered, whatever the
            // setting says by then.
            schemas = 5;
            model.loadMore(first.at(-1) as ILoadMoreNode);
            expect(rowNames(await model.getChildren(connection)).at(-1))
                .toBe("more after 6");
        });

    it("shows at least a page once the page size is raised past Load More",
        async () => {
            let schemas = 50;
            const { model } = await createPaged(numbered("s", 1500), [],
                undefined, {
                    schemas: () => { return schemas; },
                    objects: () => { return LIST_PAGE_SIZE; },
                });
            const connection = pagedConnection();
            model.loadMore((await model.getChildren(connection))
                .at(-1) as ILoadMoreNode);
            expect(rowNames(await model.getChildren(connection)).at(-1))
                .toBe("more after 100");

            schemas = 1000;
            const listed = await model.getChildren(connection);
            expect(rowNames(listed).at(-1)).toBe("more after 1000");
            expect((listed.at(-1) as ILoadMoreNode).pageSize).toBe(1000);
        });

    it("starts at one page again once the connection's pages are forgotten",
        async () => {
            const { model } = await createPaged(numbered("s", 450),
                numbered("t", 250));
            const connection = pagedConnection();
            model.loadMore((await model.getChildren(connection))
                .at(-1) as ILoadMoreNode);
            model.loadMore((await model.getChildren(bigTables))
                .at(-1) as ILoadMoreNode);

            // Spelled with its scheme, as the manager may have it.
            model.forgetPages(`mariadb://${PAGED_URI}`);

            expect(await model.getChildren(connection))
                .toHaveLength(LIST_PAGE_SIZE + 1);
            expect(await model.getChildren(bigTables))
                .toHaveLength(LIST_PAGE_SIZE + 1);
        });
});

describe("ConnectionsModel: filters", () => {
    const schemas = ["hr", "sales_eu", "Sales_us"];
    const tables = ["staff", "Salary", "sales_bonus"];

    it("lists only the schemas starting with the filter, in any case",
        async () => {
            const { api, model } = await createPaged(schemas);
            const connection = pagedConnection();
            model.setFilter(connection, "sales");

            expect(rowNames(await model.getChildren(connection)))
                .toEqual(["sales_eu", "Sales_us"]);
            expect(api.schemaListings.at(-1)).toEqual({
                limit: LIST_PAGE_SIZE + 1,
                namePrefix: "sales",
                includeSystemSchemas: true,
            });
        });

    it("lists only the objects starting with the filter", async () => {
        const { api, model } = await createPaged(["big"], tables);
        model.setFilter(bigTables, "sal");

        expect(rowNames(await model.getChildren(bigTables)))
            .toEqual(["Salary", "sales_bonus"]);
        expect(api.objectListings.at(-1)!.options)
            .toEqual({ limit: LIST_PAGE_SIZE + 1, namePrefix: "sal" });
        // Any row of the folder has it: the model knows it by place.
        expect(model.filterOf({ ...bigTables })).toBe("sal");
    });

    it("says so where a filter matches no schema", async () => {
        const { model } = await createPaged(schemas);
        const connection = pagedConnection();
        model.setFilter(connection, "xyz");

        expect(await model.getChildren(connection)).toEqual([{
            kind: "noMatches",
            uri: PAGED_URI,
            parent: connection,
            filter: "xyz",
        }]);
    });

    it("says so where a filter matches no object", async () => {
        const { model } = await createPaged(["big"], tables);
        model.setFilter(bigTables, "xyz");

        expect(await model.getChildren(bigTables)).toMatchObject([
            { kind: "noMatches", parent: bigTables, filter: "xyz" },
        ]);
    });

    it("has Filter and Clear Filter on a No Matches row act on its parent",
        async () => {
            const { model } = await createPaged(schemas);
            const connection = pagedConnection();
            model.setFilter(connection, "xyz");
            const [noMatches] = await model.getChildren(connection);

            expect(noMatches!.kind).toBe("noMatches");
            expect(filterTargetOf(noMatches)).toBe(connection);
            expect(filterTargetOf(connection)).toBe(connection);
            expect(filterTargetOf(bigTables)).toBe(bigTables);
            // Any other row, and none from the palette, has no filter.
            expect(filterTargetOf({ kind: "schema", uri: PAGED_URI,
                schema: "hr", comment: "" })).toBeUndefined();
            expect(filterTargetOf(undefined)).toBeUndefined();
        });

    it("leaves an empty listing with no filter empty", async () => {
        const { model } = await createPaged(["big"]);

        expect(await model.getChildren(bigTables)).toEqual([]);
    });

    it("lists everything again once cleared", async () => {
        const { model } = await createPaged(schemas);
        const connection = pagedConnection();
        model.setFilter(connection, "sales");
        model.setFilter(connection, "");

        expect(rowNames(await model.getChildren(connection)))
            .toEqual(schemas);
        expect(model.filterOf(connection)).toBeUndefined();
    });

    it("starts at one page again when the filter changes", async () => {
        const { model } = await createPaged(numbered("s", 450));
        const connection = pagedConnection();
        model.setFilter(connection, "s");
        model.loadMore((await model.getChildren(connection))
            .at(-1) as ILoadMoreNode);
        expect(await model.getChildren(connection)).toHaveLength(401);

        model.setFilter(connection, "s0");
        expect(await model.getChildren(connection))
            .toHaveLength(LIST_PAGE_SIZE + 1);
    });

    it("shows a current schema not loaded yet first if it matches",
        async () => {
            const { model } = await createPaged(numbered("s", 450), [],
                "s00300");
            const connection = pagedConnection();

            model.setFilter(connection, "S00");
            expect(rowNames(await model.getChildren(connection))[0])
                .toBe("s00300");
        });

    it("matches a name to a filter as the server does", () => {
        // Case and accents aside, and ß as s: the catalog's general_ci.
        expect(matchesFilter("Café_eu", "cafe")).toBe(true);
        expect(matchesFilter("cafe_eu", "CAFÉ")).toBe(true);
        expect(matchesFilter("straße", "stras")).toBe(true);
        expect(matchesFilter("sales", undefined)).toBe(true);
        expect(matchesFilter("hr", "s")).toBe(false);
    });

    it("leaves out a current schema the filter does not match", async () => {
        // "hr" would be shown first, as 450 schemas start with "s" - more
        // than a page - but it does not start with "s".
        const { model } = await createPaged(["hr", ...numbered("s", 450)],
            [], "hr");
        const connection = pagedConnection();
        model.setFilter(connection, "s");

        const listed = rowNames(await model.getChildren(connection));
        expect(listed).not.toContain("hr");
        expect(listed.at(-1)).toBe("more after 200");
    });

    it("keeps a filter across a lost session, unlike the pages",
        async () => {
            const { model } = await createPaged(numbered("s", 450));
            const connection = pagedConnection();
            model.setFilter(connection, "s");
            model.forgetPages(PAGED_URI);

            expect(model.filterOf(connection)).toBe("s");
        });
});
