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

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import type {
    IMsmApi,
    IMsmListedProject,
    IMsmProjectDetails,
} from "../../mcp/msmApi.js";
import { diffRowOf } from "../../msm/projectDiffs.js";
import { McpToolError } from "../../mcp/protocol.js";
import { parseSchemaObjectUris } from "../../modeler/modelerProtocol.js";
import type { IFolderMemento } from "../../tree/customFolders.js";
import { draggedObjects } from "../../tree/schemaTree.js";
import { EXTENSION_TARGETS } from "../../msm/extensionWizard.js";
import { extensionRowsOf } from "../../msm/msmExtensions.js";
import type { IServerStatus } from "../../mcp/serverStarter.js";
import {
    FILE_ROW_QUERY,
    MSM_ROW_CLICK_COMMAND,
    MSM_EXPANDED_ROWS_KEY,
    MSM_PROJECTS_DRAG_MIME,
    MSM_PROJECTS_VIEW_STATE_CONTEXT_KEY,
    MsmProjectsTreeProvider,
    projectDescription,
    projectLabel,
    type IMsmFileNode,
    type IMsmFolderNode,
    type IMsmProjectsHost,
    type IMsmRestDefinition,
    type IMsmProjectNode,
    type MsmProjectsNode,
} from "../../tree/msmProjectsTreeProvider.js";
import {
    contextKeys,
    DataTransfer,
    DataTransferItem,
    errorMessages,
    resetVscodeMock,
    ThemeIcon,
    TreeItemCollapsibleState,
    Uri,
} from "../mocks/vscode.js";

/** Resolves an icon name to a recognisable pair of paths. */
const resolveIcon = (name: string) => {
    return {
        light: Uri.file(`/ext/images/light/${name}`),
        dark: Uri.file(`/ext/images/dark/${name}`),
    } as never;
};

/** A project folder on disk, with a file and a folder in it. */
const makeProject = (root: string, name: string): string => {
    const folder = join(root, `${name}.msm.project`);
    mkdirSync(join(folder, "development"), { recursive: true });
    writeFileSync(join(folder, "msm.project.json"), "{}");
    writeFileSync(join(folder, "development", `${name}_next.sql`), "");

    return folder;
};

const listed = (
    projectPath: string,
    changes: Partial<IMsmListedProject> = {},
): IMsmListedProject => {
    return {
        projectPath, folder: "/", caption: "", mcpAccess: false,
        schemaName: "shop", exists: true, ...changes,
    };
};

/** The project's diagram: a layer with a table, and figures on none. */
const MAIN_DIAGRAM = {
    format: "msm-diagram/1", name: "Main", width: 1000, height: 800,
    layers: [{ id: "L1", name: "Sales", left: 0, top: 0, width: 400,
        height: 300, color: "#F0F1FE", figures: ["f1"] }],
    figures: [
        { id: "f1", type: "TableFigure", name: "orders", table: "orders",
            left: 10, top: 10, layer: "L1" },
        { id: "f2", type: "RoutineGroupFigure", name: "Routines", left: 500,
            top: 10, routines: ["count_orders", "tidy"] },
        { id: "f3", type: "NoteFigure", name: "Note", left: 500, top: 300,
            text: "Hello" },
        { id: "f4", type: "RestObjectFigure", name: "orders", left: 700,
            top: 10, restService: "/svc", restSchema: "/shop",
            restObject: "/orders" },
    ],
    connections: [],
};

/** What msm's listing says of the schemas the refs project references. */
const REFERENCED = [
    { name: "Sakila", origin: "file", tables: 2, current: false },
    { name: "hr", origin: "project", project: "../hr.msm.project",
        tables: 1, current: false, error: "gone" },
];

interface IFake {
    tree: MsmProjectsTreeProvider;
    updates: Array<[string, IMsmProjectDetails]>;
    projects: IMsmListedProject[];
}

const setUp = (
    projects: IMsmListedProject[],
    memento?: IFolderMemento,
    restDefinition?: (projectPath: string) =>
    Promise<IMsmRestDefinition | undefined>,
    diffed?: (projectPath: string, reference?: string) => boolean,
    objectMark?: IMsmProjectsHost["objectMark"],
    diffSummary?: IMsmProjectsHost["diffSummary"],
    gitMarks?: IMsmProjectsHost["gitMarks"],
): IFake => {
    const updates: Array<[string, IMsmProjectDetails]> = [];
    const api = {
        listProjects: () => { return Promise.resolve(projects); },
        listSchemaDiagrams: (path: string) => {
            return Promise.resolve(path.endsWith("shop.msm.project")
                ? { schemaDefinition: { tables: 2, current: false },
                    diagrams: [{ name: "Main", figures: 3, connections: 1 }] }
                : path.endsWith("fresh.msm.project")
                    ? { schemaDefinition: { tables: 2, current: true },
                        diagrams: [] }
                    : path.endsWith("refs.msm.project")
                        ? { schemaDefinition: { tables: 2, current: true,
                            referenced_schemas: REFERENCED },
                        diagrams: [] }
                        : { diagrams: [] });
        },
        getSchemaDiagrams: () => {
            return Promise.resolve([{
                name: "schema_definition", format: "msm-schema/1",
                document: JSON.stringify({
                    format: "msm-schema/1", schema: "shop",
                    tables: [
                        { name: "orders", columns: [] },
                        { name: "Customer", columns: [],
                            options: { comment: "Who buys" } },
                    ],
                    views: [{ name: "customer_ids" }],
                    routines: [
                        { name: "count_orders", kind: "function" },
                        { name: "tidy" },
                    ],
                    triggers: [{ name: "orders_bi", timing: "BEFORE",
                        events: "INSERT", table: "orders" }],
                    events: [{ name: "purge", schedule: "EVERY 1 DAY",
                        comment: "Old rows" }],
                    sequences: [{ name: "order_no" }],
                    referenced_schemas: [
                        { name: "Sakila", origin: "file", tables: [
                            { name: "film", columns: [] },
                            { name: "actor", columns: [] },
                        ], views: [{ name: "film_list" }], sequences: [] },
                        { name: "hr", origin: "project",
                            project: "../hr.msm.project", error: "gone",
                            tables: [{ name: "staff", columns: [] }] },
                    ],
                }),
            }, {
                name: "Main", format: "msm-diagram/1",
                document: JSON.stringify(MAIN_DIAGRAM),
            }]);
        },
        // The listing carries the versions: no project is read for them.
        projectInformation: () => {
            throw new Error("projectInformation is not to be called");
        },
        updateProject: (path: string, details: IMsmProjectDetails) => {
            updates.push([path, details]);
            const project = projects.find((entry) => {
                return entry.projectPath === path;
            })!;
            Object.assign(project, details);

            return Promise.resolve(project);
        },
    } as unknown as IMsmApi;
    const tree = new MsmProjectsTreeProvider({
        resolveIcon,
        msmApi: () => { return Promise.resolve(api); },
        log: () => { /* not looked at */ },
        memento,
        ...(restDefinition === undefined ? {} : { restDefinition }),
        ...(diffed === undefined ? {} : { diffed }),
        ...(objectMark === undefined ? {} : { objectMark }),
        ...(diffSummary === undefined ? {} : { diffSummary }),
        ...(gitMarks === undefined ? {} : { gitMarks }),
    });

    return { tree, updates, projects };
};

/**
 * @param error What listing the projects fails with.
 *
 * @returns A view whose listing fails so.
 */
const treeFailing = (error: Error): MsmProjectsTreeProvider => {
    return new MsmProjectsTreeProvider({
        resolveIcon,
        msmApi: () => {
            return Promise.resolve({
                listProjects: () => { return Promise.reject(error); },
            } as unknown as IMsmApi);
        },
        log: () => { /* not looked at */ },
    });
};

const labels = (fake: IFake, nodes: MsmProjectsNode[]): string[] => {
    return nodes.map((node) => {
        return String(fake.tree.getTreeItem(node).label);
    });
};

describe("the MSM Projects view", () => {
    let root: string;

    beforeEach(() => {
        resetVscodeMock();
        root = mkdtempSync(join(tmpdir(), "msm-tree-"));
    });

    it("shows the folders first, then the projects at the top level",
        async () => {
            const fake = setUp([
                listed("/p/b.msm.project", { schemaName: "beta" }),
                listed("/p/a.msm.project", { caption: "Alpha" }),
                listed("/p/c.msm.project", { folder: "/Shop/Prod" }),
            ]);
            await fake.tree.newFolder("/Archive");

            const roots = await fake.tree.getChildren();
            expect(labels(fake, roots)).toEqual(
                ["Archive", "Shop", "Alpha", "beta"]);
            expect((roots[0] as IMsmFolderNode).empty).toBe(true);
            expect(fake.tree.getTreeItem(roots[0]).contextValue)
                .toBe("mariadbMsmFolder.empty");
            expect(fake.tree.getTreeItem(roots[1]).contextValue)
                .toBe("mariadbMsmFolder");

            const shop = await fake.tree.getChildren(roots[1]);
            const [prod] = shop;
            expect(labels(fake, await fake.tree.getChildren(prod)))
                .toEqual(["shop"]);
            expect(await fake.tree.folders())
                .toEqual(["/Archive", "/Shop", "/Shop/Prod"]);
        });

    it("describes a project by its development version, and MCP where "
        + "LLMs may work on it, as a connection's row says MCP", async () => {
        const fake = setUp([
            listed("/p/open.msm.project",
                { mcpAccess: true, developmentVersion: "0.0.3" }),
            listed("/p/kept.msm.project", { developmentVersion: "0.0.3" }),
            listed("/p/gone.msm.project", { exists: false }),
            // The server could not read its version.
            listed("/p/broken.msm.project", { mcpAccess: true }),
        ]);
        const nodes = await fake.tree.getChildren() as IMsmProjectNode[];
        const byPath = (path: string): IMsmProjectNode => {
            return nodes.find((node) => {
                return node.project.projectPath === path;
            })!;
        };

        expect(projectDescription(byPath("/p/open.msm.project")))
            .toBe("0.0.3 · MCP");
        expect(projectDescription(byPath("/p/kept.msm.project")))
            .toBe("0.0.3");
        expect(projectDescription(byPath("/p/gone.msm.project")))
            .toBe("missing");
        // Its version could not be read: only what is known.
        expect(projectDescription(byPath("/p/broken.msm.project")))
            .toBe("MCP");

        const gone = fake.tree.getTreeItem(byPath("/p/gone.msm.project"));
        expect(gone.contextValue).toBe("mariadbMsmProject.missing");
        expect(gone.collapsibleState).toBe(TreeItemCollapsibleState.None);
        const kept = fake.tree.getTreeItem(byPath("/p/kept.msm.project"));
        expect(kept.contextValue).toBe("mariadbMsmProject");
        // Run MSM Extension... names the rows as the view builds them.
        const extensionRows = extensionRowsOf(EXTENSION_TARGETS);
        expect(extensionRows).toContain(kept.contextValue);
        expect(extensionRows).not.toContain(gone.contextValue);
        expect(kept.collapsibleState)
            .toBe(TreeItemCollapsibleState.Collapsed);
        // MSM's project image; a warning where the folder is gone.
        expect(kept.iconPath).toEqual(resolveIcon("msmProject.svg"));
        expect((gone.iconPath as { id: string }).id).toBe("warning");
        expect(String(kept.tooltip)).toMatch(/LLMs have no MCP access/u);
        expect(String(kept.tooltip)).toMatch(/Development version 0\.0\.3/u);
        expect(String(fake.tree.getTreeItem(
            byPath("/p/broken.msm.project")).tooltip))
            .not.toMatch(/Development version/u);
    });

    it("names a project by its caption, schema, else its folder", () => {
        expect(projectLabel(listed("/p/x.msm.project", { caption: "Shop" })))
            .toBe("Shop");
        expect(projectLabel(listed("/p/x.msm.project")))
            .toBe("shop");
        const { schemaName: _left, ...unread } = listed("/p/x.msm.project");
        expect(projectLabel(unread)).toBe("x");
    });

    it("says on a project's row that a diff is on, which it then clears",
        async () => {
            const fake = setUp([listed("/p/a.msm.project"),
                listed("/p/b.msm.project")], undefined, undefined, undefined,
            undefined, (projectPath) => {
                return projectPath === "/p/a.msm.project" ? {
                    description: "diff with release 1.0.0",
                    tooltip: "Schema compared with release 1.0.0" }
                    : undefined;
            });
            const [diffed, plain] = (await fake.tree.getChildren())
                .map((node) => { return fake.tree.getTreeItem(node); });

            expect(diffed.contextValue).toBe("mariadbMsmProject.diffed");
            expect(String(diffed.description))
                .toMatch(/diff with release 1\.0\.0$/u);
            expect(String(diffed.tooltip))
                .toContain("\n\nSchema compared with release 1.0.0");
            expect(plain.contextValue).toBe("mariadbMsmProject");
            expect(String(plain.description)).not.toContain("diff");
        });

    it("draws a project's color with the connections' decoration",
        async () => {
            const fake = setUp([listed("/p/a.msm.project", { color: "blue" })]);
            const [node] = await fake.tree.getChildren();

            const uri = fake.tree.getTreeItem(node).resourceUri;
            expect(uri?.scheme).toBe("mariadb-connection");
            expect(uri?.path).toBe("/blue/msmProject");
        });

    it("draws a project's REST services below its schema, as the "
        + "development script creates them", async () => {
        const project = makeProject(root, "shop");
        const file = join(project, "development", "shop_next.sql");
        const sql = [
            "",
            "-- Create a REST service, schema and endpoints",
            "CREATE REST SERVICE IF NOT EXISTS /svc PUBLISHED;",
            "CREATE REST SERVICE IF NOT EXISTS /other DISABLED;",
            "CREATE OR REPLACE REST SCHEMA /shop ON SERVICE /svc FROM `shop`;",
            "CREATE OR REPLACE REST VIEW /item",
            "    ON SERVICE /svc SCHEMA /shop AS `shop`.`item`",
            "    AUTHENTICATION REQUIRED;",
            "CREATE OR REPLACE REST PROCEDURE /tidy",
            "    ON SERVICE /svc SCHEMA /shop AS `shop`.`tidy`;",
            "",
        ].join("\n");
        let reads = 0;
        const fake = setUp([listed(project)], undefined, (projectPath) => {
            reads += 1;
            expect(projectPath).toBe(project);

            return Promise.resolve({ file, sql, line: 100 });
        });
        const [node] = await fake.tree.getChildren();
        const rows = await fake.tree.getChildren(node);

        // Diagrams, the schema, then what is served of it.
        expect(rows.map((row) => { return row.kind; }).slice(0, 3))
            .toEqual(["diagrams", "schema", "restRoot"]);
        const rest = rows[2]!;
        const restItem = fake.tree.getTreeItem(rest);
        expect(restItem.label).toBe("MariaDB REST Service");
        expect(restItem.contextValue).toBe("mariadbMsmRestRoot");
        expect(restItem.id).toBe(`msmRest:${project}`);
        expect(restItem.collapsibleState)
            .toBe(TreeItemCollapsibleState.Collapsed);

        const services = await fake.tree.getChildren(rest);
        expect(labels(fake, services)).toEqual(["/svc", "/other"]);
        const svc = fake.tree.getTreeItem(services[0]!);
        expect(svc.description).toBe("Published");
        expect(fake.tree.getTreeItem(services[1]!).description)
            .toBe("Disabled");
        // Its own context value: a server's menus stay off it.
        expect(svc.contextValue).toBe("mariadbMsmRestService");
        expect(svc.id).toBe(`msmRestService:${project}:/svc`);
        // A click expands it: no click command, its double-click being
        // the two expands.
        expect(svc.command).toBeUndefined();
        expect(services[0]).toMatchObject({ file, line: 102 });

        const schemas = await fake.tree.getChildren(services[0]);
        expect(labels(fake, schemas)).toEqual(["/shop (shop)"]);
        expect(fake.tree.getTreeItem(schemas[0]!).contextValue)
            .toBe("mariadbMsmRestSchema");
        expect(await fake.tree.getChildren(services[1])).toEqual([]);

        const objects = await fake.tree.getChildren(schemas[0]);
        expect(objects.map((object) => {
            const item = fake.tree.getTreeItem(object);

            return [item.label, item.description, item.contextValue,
                item.collapsibleState];
        })).toEqual([
            ["/item", "item", "mariadbMsmRestObject",
                TreeItemCollapsibleState.None],
            ["/tidy", "tidy", "mariadbMsmRestObject",
                TreeItemCollapsibleState.None],
        ]);
        // Nothing under it: a double-click opens the script on the
        // statement it has.
        expect(fake.tree.getTreeItem(objects[1]!).command).toEqual({
            command: MSM_ROW_CLICK_COMMAND, title: "Open",
            arguments: [objects[1]] });
        expect(objects[1]).toMatchObject({ line: 108 });
        expect(await fake.tree.getChildren(objects[0])).toEqual([]);

        // Dragged to a diagram, a REST object goes by its paths.
        fake.tree.handleDrag([objects[0]!], new DataTransfer() as never);
        expect(parseSchemaObjectUris(draggedObjects.take() ?? "")).toEqual([{
            place: { projectPath: project },
            ref: { type: "rest", service: "/svc", schema: "/shop",
                name: "/item" },
        }]);

        // Read once, until the project is refreshed.
        expect(reads).toBe(1);
        fake.tree.refreshProject(project);
        await fake.tree.getChildren(rest);
        expect(reads).toBe(2);
    });

    it("shows no REST services where the script has no section for them",
        async () => {
            const project = makeProject(root, "shop");
            const fake = setUp([listed(project)], undefined, () => {
                return Promise.resolve(undefined);
            });
            const [node] = await fake.tree.getChildren();
            const rows = await fake.tree.getChildren(node);

            expect(await fake.tree.getChildren(rows[2])).toEqual([]);
        });

    it("expands a project into its files, which open on a click",
        async () => {
            const project = makeProject(root, "shop");
            const fake = setUp([listed(project)]);
            const [node] = await fake.tree.getChildren();

            const [, , , ...files] = await fake.tree.getChildren(node) as
                IMsmFileNode[];
            expect(labels(fake, files))
                .toEqual(["development", "msm.project.json"]);
            const folder = fake.tree.getTreeItem(files[0]);
            expect(folder.collapsibleState)
                .toBe(TreeItemCollapsibleState.Collapsed);
            expect(folder.command).toBeUndefined();

            const file = fake.tree.getTreeItem(files[1]);
            // The file's icon by its name, without git's marks: those go
            // by the file's own uri, which opens on the click.
            expect(file.resourceUri?.fsPath)
                .toBe(join(project, "msm.project.json"));
            expect(file.resourceUri?.query).toBe(FILE_ROW_QUERY);
            expect(file.command).toMatchObject({ command: "vscode.open" });
            expect((file.command?.arguments?.[0] as Uri).query).toBe("");

            expect(labels(fake, await fake.tree.getChildren(files[0])))
                .toEqual(["shop_next.sql"]);
        });

    it("gives a file in a git repository git's marks, where they are on",
        async () => {
            const project = makeProject(root, "shop");
            const asked: string[] = [];
            const fake = setUp([listed(project)], undefined, undefined,
                undefined, undefined, undefined, (path) => {
                    asked.push(path);

                    return path.endsWith(".json");
                });
            const [node] = await fake.tree.getChildren();
            const [, , , folder, settings] = await fake.tree.getChildren(
                node) as IMsmFileNode[];

            // The file's own uri, which git's marks go by.
            const file = fake.tree.getTreeItem(settings);
            expect(file.resourceUri?.fsPath)
                .toBe(join(project, "msm.project.json"));
            expect(file.resourceUri?.query).toBe("");
            expect(fake.tree.getTreeItem(folder).resourceUri?.query)
                .toBe(FILE_ROW_QUERY);
            expect(asked).toEqual([join(project, "msm.project.json"),
                join(project, "development")]);
        });

    it("shows a project's schema below its diagrams, with the Connections "
        + "view's object rows", async () => {
            const project = makeProject(root, "shop");
            const fake = setUp([listed(project)]);
            const [node] = await fake.tree.getChildren();
            const [, schema] = await fake.tree.getChildren(node);

            const item = fake.tree.getTreeItem(schema);
            expect(item.label).toBe("shop");
            expect(item.contextValue).toBe("mariadbMsmSchema");
            expect(extensionRowsOf(["schema"])).toContain(item.contextValue);
            expect(String((item.iconPath as { light: Uri }).light.path))
                .toBe("/ext/images/light/schema.svg");
            expect(item.description).toBe("snapshot older than the script");
            const rows = await fake.tree.getChildren(schema);
            expect(rows.map((row) => {
                return fake.tree.getTreeItem(row).label;
            })).toEqual(["Tables", "Views", "Functions",
                "Procedures", "Sequences", "Triggers", "Events"]);
            expect(fake.tree.getTreeItem(rows[0]).contextValue)
                .toBe("mariadbMsmObjectGroup.table");
        });

    it("keeps a schema row's menus and icon while its snapshot is current",
        async () => {
            // A current snapshot is not the connection's current schema,
            // whose context value would take the row's menus away.
            const project = makeProject(root, "fresh");
            const fake = setUp([listed(project)]);
            const [node] = await fake.tree.getChildren();
            const [, schema] = await fake.tree.getChildren(node);

            const item = fake.tree.getTreeItem(schema);
            expect(item.contextValue).toBe("mariadbMsmSchema");
            expect(String((item.iconPath as { light: Uri }).light.path))
                .toBe("/ext/images/light/schema.svg");
            expect(item.description).toBeUndefined();
        });

    it("lists the script's objects as msm's snapshot has them, by name",
        async () => {
            const project = makeProject(root, "shop");
            const fake = setUp([listed(project)]);
            const [node] = await fake.tree.getChildren();
            const [, schema] = await fake.tree.getChildren(node);
            const [tables, views, functions, procedures] =
                await fake.tree.getChildren(schema);
            const names = async (group: MsmProjectsNode) => {
                return (await fake.tree.getChildren(group)).map((row) => {
                    return fake.tree.getTreeItem(row).label;
                });
            };

            expect(await names(tables)).toEqual(["Customer", "orders"]);
            expect(await names(views)).toEqual(["customer_ids"]);
            expect(await names(functions)).toEqual(["count_orders"]);
            // A routine without a kind is a procedure.
            expect(await names(procedures)).toEqual(["tidy"]);
            const [, , , , sequences, triggers, events] =
                await fake.tree.getChildren(schema);
            expect(await names(sequences)).toEqual(["order_no"]);
            expect(await names(triggers)).toEqual(["orders_bi"]);
            expect(await names(events)).toEqual(["purge"]);
            const [purge] = await fake.tree.getChildren(events);
            expect(fake.tree.getTreeItem(purge).tooltip).toBe("Old rows");
            const [customer] = await fake.tree.getChildren(tables);
            expect(customer).toMatchObject({ kind: "object", projectPath:
                project, schema: "shop", objectType: "table",
                name: "Customer", comment: "Who buys" });
            const item = fake.tree.getTreeItem(customer);
            expect(item.contextValue).toBe("mariadbMsmObject.table");
            expect(extensionRowsOf(["table"])).toContain(item.contextValue);
            expect(item.tooltip).toBe("Who buys");
        });

    it("shows the schemas a project references after its own, where they "
        + "are kept, with their objects and none of the project's menus but "
        + "their own",
    async () => {
        const project = makeProject(root, "refs");
        const fake = setUp([listed(project)]);
        const [node] = await fake.tree.getChildren();
        const rows = await fake.tree.getChildren(node);
        expect(labels(fake, rows.slice(0, 5))).toEqual(["Diagrams", "shop",
            "Sakila", "hr", "MariaDB REST Service"]);
        const [, , sakila, hr] = rows;

        const stored = fake.tree.getTreeItem(sakila);
        expect(stored.contextValue).toBe("mariadbMsmRefSchema.stored");
        expect(stored.iconPath).toEqual(resolveIcon("schemaReferenced.svg"));
        expect(stored.description).toBe("stored reference, snapshot older");
        expect(stored.id).toBe(`msmRefSchema:${project}:sakila`);
        const linked = fake.tree.getTreeItem(hr);
        expect(linked.contextValue).toBe("mariadbMsmRefSchema.linked");
        expect((linked.iconPath as { id: string }).id).toBe("warning");
        expect(linked.description)
            .toBe("linked project ../hr.msm.project, could not be read");
        expect(String(linked.tooltip)).toContain("\ngone");

        // Only the kinds it has objects of: a stored reference keeps
        // tables, views and sequences.
        const groups = await fake.tree.getChildren(sakila);
        expect(labels(fake, groups)).toEqual(["Tables", "Views"]);
        expect(fake.tree.getTreeItem(groups[0]).contextValue)
            .toBe("mariadbMsmRefObjectGroup.table");
        expect(fake.tree.getTreeItem(groups[0]).id)
            .toBe(`msmRefGroup:${project}:sakila:table`);
        const tables = await fake.tree.getChildren(groups[0]);
        expect(labels(fake, tables)).toEqual(["actor", "film"]);
        expect(tables[0]).toMatchObject({ kind: "object", projectPath: project,
            reference: "Sakila", schema: "Sakila", objectType: "table",
            name: "actor" });
        const actor = fake.tree.getTreeItem(tables[0]);
        expect(actor.contextValue).toBe("mariadbMsmRefObject.table");
        // A double-click opens its definition where it is kept.
        expect(actor.command?.command).toBe(MSM_ROW_CLICK_COMMAND);
        expect(actor.id).toBe(`msmRefObject:${project}:sakila:table:actor`);
        // The objects msm kept of a schema it could not read.
        const [staffTables] = await fake.tree.getChildren(hr);
        expect(labels(fake, await fake.tree.getChildren(staffTables)))
            .toEqual(["staff"]);

        // Dragged to a diagram with its schema.
        fake.tree.handleDrag([tables[0]], new DataTransfer() as never);
        expect(parseSchemaObjectUris(draggedObjects.take() ?? "")).toEqual([{
            place: { projectPath: project },
            ref: { type: "table", name: "actor", schema: "Sakila" } }]);
    });

    it("gives the schemas' and folders' rows the uris their diff marks "
        + "them by, an object differing its letter and icon, and a schema "
        + "compared Clear Diff", async () => {
        const project = makeProject(root, "refs");
        const icon = new ThemeIcon("diff-modified");
        const fake = setUp([listed(project)], undefined, undefined,
            (_projectPath, reference) => { return reference === "Sakila"; },
            (place) => {
                return place.name === "actor" ? { letter: "M",
                    icon: icon as never, tooltip: "differs" } : undefined;
            });
        const [node] = await fake.tree.getChildren();
        const [, shop, sakila] = await fake.tree.getChildren(node);
        const own = fake.tree.getTreeItem(shop);
        expect(own.contextValue).toBe("mariadbMsmSchema");
        expect(diffRowOf(own.resourceUri as never)).toEqual(
            { projectPath: project });
        const stored = fake.tree.getTreeItem(sakila);
        expect(stored.contextValue).toBe("mariadbMsmRefSchema.stored.diffed");
        expect(extensionRowsOf(EXTENSION_TARGETS))
            .not.toContain(stored.contextValue);
        const [tables] = await fake.tree.getChildren(sakila);
        expect(diffRowOf(fake.tree.getTreeItem(tables).resourceUri as never))
            .toEqual({ projectPath: project, reference: "Sakila",
                objectType: "table" });
        // No object row has a uri: VS Code would drag it as a resource,
        // not onto a diagram.
        const [actor, film] = await fake.tree.getChildren(tables);
        const marked = fake.tree.getTreeItem(actor);
        expect(marked.resourceUri).toBeUndefined();
        expect(marked).toMatchObject({ description: "M", iconPath: icon,
            tooltip: "differs" });
        const plain = fake.tree.getTreeItem(film);
        expect(plain.resourceUri).toBeUndefined();
        expect(plain.description).toBeUndefined();
    });

    it("lists a project's diagrams first, right below the project, which "
        + "open on a double-click", async () => {
            const project = makeProject(root, "shop");
            const fake = setUp([listed(project)]);
            const [node] = await fake.tree.getChildren();
            const [diagrams] = await fake.tree.getChildren(node);

            const folder = fake.tree.getTreeItem(diagrams);
            expect(folder.label).toBe("Diagrams");
            expect(folder.contextValue).toBe("mariadbMsmDiagrams");
            const icon = (item: { iconPath?: unknown }): string => {
                return (item.iconPath as { light: { path: string } })
                    .light.path;
            };
            expect(icon(folder)).toMatch(/\/light\/schemaDiagrams\.svg$/u);
            const rows = await fake.tree.getChildren(diagrams);
            expect(rows).toEqual([{ kind: "diagram", projectPath: project,
                name: "Main", figures: 3 }]);
            const row = fake.tree.getTreeItem(rows[0]);
            expect(row.description).toBe("3 figures");
            expect(row.contextValue).toBe("mariadbMsmDiagram");
            expect(extensionRowsOf(["diagram"])).toContain(row.contextValue);
            expect(icon(row)).toMatch(/\/light\/schemaDiagram\.svg$/u);
            // Its figures below it: a click expands it, so it has no
            // click command; its double-click is the two expands.
            expect(row.collapsibleState)
                .toBe(TreeItemCollapsibleState.Collapsed);
            expect(row.command).toBeUndefined();
            expect(fake.tree.getParent(rows[0])).toBeUndefined();
        });

    it("expands a diagram into its layers and figures, and draws a saved "
        + "one as saved", async () => {
            const project = makeProject(root, "shop");
            const fake = setUp([listed(project)]);
            const [node] = await fake.tree.getChildren();
            const [diagrams] = await fake.tree.getChildren(node);
            const [diagram] = await fake.tree.getChildren(diagrams);
            expect(fake.tree.getTreeItem(diagram).collapsibleState)
                .toBe(TreeItemCollapsibleState.Collapsed);

            const rows = await fake.tree.getChildren(diagram);
            const labels = (nodes: readonly unknown[]): unknown[] => {
                return nodes.map((row) => {
                    return fake.tree.getTreeItem(row as never).label;
                });
            };
            // The layer, then the figures on none; the note shows no object.
            expect(labels(rows)).toEqual(["Sales", "Routines", "/shop/orders"]);
            const layer = fake.tree.getTreeItem(rows[0]);
            expect(layer.contextValue).toBe("mariadbMsmDiagramLayer");
            expect(layer.description).toBe("1 figure");
            expect(labels(await fake.tree.getChildren(rows[0])))
                .toEqual(["orders"]);
            // The group's routines, of their kinds in the snapshot.
            const routines = await fake.tree.getChildren(rows[1]);
            expect(routines).toMatchObject([
                { kind: "diagramMember", objectType: "function",
                    name: "count_orders" },
                { kind: "diagramMember", objectType: "procedure", name: "tidy" },
            ]);
            expect(fake.tree.getTreeItem(rows[2]).description).toBe("/svc");

            // A save draws the diagram as saved, without reading it again,
            // and says the project's diagrams changed.
            const changed: Array<string | undefined> = [];
            const listening = fake.tree.onDidChangeDiagrams((path) => {
                changed.push(path);
            });
            fake.tree.diagramSaved(project, { ...MAIN_DIAGRAM, layers: [],
                figures: [MAIN_DIAGRAM.figures[0]] } as never);
            expect(labels(await fake.tree.getChildren(diagram)))
                .toEqual(["orders"]);
            const [listedAgain] = await fake.tree.getChildren(diagrams);
            expect(fake.tree.getTreeItem(listedAgain).description)
                .toBe("1 figure");
            expect(changed).toEqual([project]);
            expect(await fake.tree.diagrams(project)).toMatchObject(
                [{ name: MAIN_DIAGRAM.name, figures: 1 }]);
            listening.dispose();
        });

    it("names the listed projects linking a schema to a project",
        async () => {
            const fake = setUp([listed("/w/refs.msm.project"),
                listed("/w/shop.msm.project"), listed("/w/hr.msm.project")]);

            expect(await fake.tree.linking("/w/hr.msm.project"))
                .toEqual(["/w/refs.msm.project"]);
            // A stored reference links to no project.
            expect(await fake.tree.linking("/w/refs.msm.project"))
                .toEqual([]);
        });

    it("still names a project linking a schema where another of its "
        + "entries names no folder", async () => {
        REFERENCED.unshift({ name: "odd", origin: "project", tables: 0,
            current: false });
        try {
            const fake = setUp([listed("/w/refs.msm.project"),
                listed("/w/hr.msm.project")]);

            expect(await fake.tree.linking("/w/hr.msm.project"))
                .toEqual(["/w/refs.msm.project"]);
        } finally {
            REFERENCED.shift();
        }
    });

    it("shows no diagrams where the MariaDB Shell has none", async () => {
        const logs: string[] = [];
        const tree = new MsmProjectsTreeProvider({
        resolveIcon,
            msmApi: () => {
                return Promise.resolve({
                    listSchemaDiagrams: () => {
                        return Promise.reject(new McpToolError(
                            "msm.get_schema_diagrams",
                            "Unknown tool: msm.get_schema_diagrams"));
                    },
                } as unknown as IMsmApi);
            },
            log: (message) => { logs.push(message); },
        });

        expect(await tree.getChildren({ kind: "diagrams",
            projectPath: "/p/shop.msm.project" })).toEqual([]);
        expect(logs[0]).toContain("a newer version is needed");
    });

    it("carries the tables, views and routines dragged to a diagram",
        async () => {
            const project = makeProject(root, "shop");
            const fake = setUp([listed(project)]);
            const [node] = await fake.tree.getChildren();
            const [, schema] = await fake.tree.getChildren(node);
            const [tables, , functions] = await fake.tree.getChildren(schema);
            const [customer] = await fake.tree.getChildren(tables);
            const [count] = await fake.tree.getChildren(functions);
            const transfer = new DataTransfer();

            fake.tree.handleDrag([tables, customer, count], transfer as never);

            // Not a drag of resources, which the editor area would take
            // from a diagram's webview.
            expect(fake.tree.dragMimeTypes).not.toContain("text/uri-list");
            expect(transfer.get("text/uri-list")).toBeUndefined();
            // Nothing the view files elsewhere.
            expect(transfer.get(MSM_PROJECTS_DRAG_MIME)).toBeUndefined();
            // Kept for a diagram, which asks for them on the drop.
            expect(parseSchemaObjectUris(draggedObjects.take() ?? "")).toEqual([
                { place: { projectPath: project },
                    ref: { type: "table", name: "Customer" } },
                { place: { projectPath: project },
                    ref: { type: "function", name: "count_orders" } },
            ]);

            fake.tree.handleDrag([node], new DataTransfer() as never);
            expect(draggedObjects.take()).toBeUndefined();

            // One dropped on the tree itself is not for a diagram.
            fake.tree.handleDrag([customer], new DataTransfer() as never);
            await fake.tree.handleDrop(undefined, new DataTransfer() as never);
            expect(draggedObjects.take()).toBeUndefined();
        });

    it("moves a dropped project into the folder dropped on", async () => {
        const fake = setUp([
            listed("/p/a.msm.project"),
            listed("/p/b.msm.project", { folder: "/Shop" }),
        ]);
        const roots = await fake.tree.getChildren();
        const shop = roots[0];
        const a = roots[1];
        const transfer = new DataTransfer();
        fake.tree.handleDrag([a], transfer as never);

        await fake.tree.handleDrop(shop, transfer as never);

        expect(fake.updates).toEqual([["/p/a.msm.project", { folder: "/Shop" }]]);
    });

    it("moves a folder whole, and ignores what it did not put there",
        async () => {
            const fake = setUp([
                listed("/p/a.msm.project", { folder: "/Shop" }),
                listed("/p/b.msm.project", { folder: "/Shop/Prod" }),
                listed("/p/c.msm.project", { folder: "/Archive" }),
            ]);
            await fake.tree.folderColors.set("/Shop", "red");
            const roots = await fake.tree.getChildren();
            const [archive, shop] = roots;

            const stranger = new DataTransfer();
            stranger.set(MSM_PROJECTS_DRAG_MIME,
                new DataTransferItem("not rows"));
            await fake.tree.handleDrop(archive, stranger as never);
            expect(fake.updates).toEqual([]);

            const transfer = new DataTransfer();
            fake.tree.handleDrag([shop], transfer as never);
            await fake.tree.handleDrop(archive, transfer as never);

            expect(fake.updates).toEqual([
                ["/p/a.msm.project", { folder: "/Archive/Shop" }],
                ["/p/b.msm.project", { folder: "/Archive/Shop/Prod" }],
            ]);
            expect(fake.tree.folderColors.get("/Archive/Shop")).toBe("red");
        });

    it("renames a folder by filing its projects anew", async () => {
        const fake = setUp([listed("/p/a.msm.project", { folder: "/Shop" })]);
        const [shop] = await fake.tree.getChildren();

        await fake.tree.renameFolder(shop as IMsmFolderNode, "Store");

        expect(fake.updates).toEqual([["/p/a.msm.project", { folder: "/Store" }]]);
    });

    it("keeps a collapsed folder collapsed", async () => {
        const fake = setUp([listed("/p/a.msm.project", { folder: "/Shop" })]);
        const [shop] = await fake.tree.getChildren();

        await fake.tree.collapsed(shop);
        expect(fake.tree.getTreeItem(shop).collapsibleState)
            .toBe(TreeItemCollapsibleState.Collapsed);
        await fake.tree.expanded(shop);
        expect(fake.tree.getTreeItem(shop).collapsibleState)
            .toBe(TreeItemCollapsibleState.Expanded);
    });

    it("opens the rows left expanded again after a restart, and forgets "
        + "those of projects gone", async () => {
        const stored = new Map<string, unknown>();
        const memento: IFolderMemento = {
            get: <T>(key: string, value: T): T => {
                return (stored.get(key) as T | undefined) ?? value;
            },
            update: (key: string, value: unknown) => {
                stored.set(key, value);

                return Promise.resolve();
            },
        };
        const project = makeProject(root, "shop");
        const before = setUp([listed(project)], memento);
        const [node] = await before.tree.getChildren();
        const [, schema] = await before.tree.getChildren(node);
        const [tables] = await before.tree.getChildren(schema);
        await before.tree.expanded(node);
        await before.tree.expanded(schema);
        await before.tree.expanded(tables);
        await before.tree.collapsed(schema);

        const after = setUp([listed(project)], memento);
        const [again] = await after.tree.getChildren();
        const [, schemaAgain] = await after.tree.getChildren(again);
        const [tablesAgain] = await after.tree.getChildren(schemaAgain);
        expect([again, schemaAgain, tablesAgain].map((row) => {
            return after.tree.getTreeItem(row).collapsibleState;
        })).toEqual([TreeItemCollapsibleState.Expanded,
            TreeItemCollapsibleState.Collapsed,
            TreeItemCollapsibleState.Expanded]);

        await setUp([], memento).tree.getChildren();
        expect(stored.get(MSM_EXPANDED_ROWS_KEY)).toEqual([]);
    });

    it("keeps a moved project's rows open under its new folder", async () => {
        const fake = setUp([]);
        const rows = fake.tree.expandedRows;
        await rows.add("msmProject:/w/shop.msm.project");
        await rows.add("msmDiagram:/w/shop.msm.project:Main");
        // Another project whose folder starts the same stays as it is.
        await rows.add("msmProject:/w/shop.msm.project-old");

        await fake.tree.projectMoved("/w/shop.msm.project",
            "/w/store.msm.project");

        expect(rows.has("msmProject:/w/store.msm.project")).toBe(true);
        expect(rows.has("msmDiagram:/w/store.msm.project:Main")).toBe(true);
        expect(rows.has("msmProject:/w/shop.msm.project")).toBe(false);
        expect(rows.has("msmProject:/w/shop.msm.project-old")).toBe(true);
    });

    it("says a project moved before the view is redrawn for it",
        async () => {
            const fake = setUp([]);
            const events: unknown[] = [];
            fake.tree.onDidMoveProject((move) => {
                events.push(["moved", move]);
            });
            fake.tree.onDidChangeProject((projectPath) => {
                events.push(["changed", projectPath]);
            });

            await fake.tree.projectMoved("/w/shop.msm.project",
                "/w/store.msm.project");

            expect(events).toEqual([
                ["moved", { from: "/w/shop.msm.project",
                    to: "/w/store.msm.project" }],
                ["changed", "/w/shop.msm.project"],
            ]);
        });

    it("lists anew for whoever asks once a project's move is told",
        async () => {
            const projects = [listed("/w/shop.msm.project")];
            const fake = setUp(projects);
            await fake.tree.projects();
            let asked: Promise<unknown[]> | undefined;
            fake.tree.onDidMoveProject(() => {
                // msm has moved it: the list says so.
                projects[0] = listed("/w/store.msm.project",
                    { schemaName: "store" });
                asked = fake.tree.projects();
            });

            await fake.tree.projectMoved("/w/shop.msm.project",
                "/w/store.msm.project");

            expect((await asked!).map((node) => {
                return (node as IMsmProjectNode).project.projectPath;
            })).toEqual(["/w/store.msm.project"]);
        });

    it("walks up from a project to its folders, for reveal", () => {
        const fake = setUp([]);
        const node: IMsmProjectNode = {
            kind: "project",
            project: listed("/p/a.msm.project", { folder: "/Shop/Prod" }),
        };

        const parent = fake.tree.getParent(node) as IMsmFolderNode;
        expect(parent.path).toBe("/Shop/Prod");
        expect((fake.tree.getParent(parent) as IMsmFolderNode).path)
            .toBe("/Shop");
        expect(fake.tree.getParent({
            kind: "project", project: listed("/p/b.msm.project"),
        })).toBeUndefined();
    });

    it("files a project by its folder in any spelling, and offers the "
        + "folders made here before a listing", async () => {
        const fake = setUp([listed("/p/a.msm.project", { folder: "Shop/" })]);
        await fake.tree.newFolder("/Archive");
        // No listing yet: a dialog asking does not start the server.
        expect(await fake.tree.folders()).toEqual(["/Archive"]);

        const roots = await fake.tree.getChildren();
        const shop = roots[1] as IMsmFolderNode;
        expect(shop.path).toBe("/Shop");
        expect(shop.empty).toBe(false);
        expect(labels(fake, await fake.tree.getChildren(shop)))
            .toEqual(["shop"]);
        expect(await fake.tree.folders()).toEqual(["/Archive", "/Shop"]);
    });

    for (const tool of ["msm.list_projects", "msm_list_projects"]) {
        it(`asks for a newer MariaDB Shell where ${tool} is unknown to it`,
            async () => {
                const tree = treeFailing(new McpToolError(tool,
                    `Unknown tool: ${tool}`));

                expect(await tree.getChildren()).toEqual([]);
                expect(tree.state).toBe("unsupported");
                expect(contextKeys.get(MSM_PROJECTS_VIEW_STATE_CONTEXT_KEY))
                    .toBe("unsupported");
                // The welcome content says it; no error message on top.
                expect(errorMessages).toEqual([]);
            });
    }

    it("says in its welcome content that the listing failed", async () => {
        const tree = treeFailing(new McpToolError("msm.list_projects",
            "The list could not be read."));

        expect(await tree.getChildren()).toEqual([]);
        expect(contextKeys.get(MSM_PROJECTS_VIEW_STATE_CONTEXT_KEY))
            .toBe("failed");
        expect(errorMessages).toEqual([]);
    });

    it("waits for the MariaDB Shell's startup in its welcome content", () => {
        const tree = new MsmProjectsTreeProvider({
        resolveIcon,
            msmApi: () => { return new Promise(() => { /* never */ }); },
            status: {
                phase: "installing",
                onDidChangePhase: () => { return () => { /* nothing */ }; },
            } as unknown as IServerStatus,
            log: () => { /* not looked at */ },
        });

        expect(tree.state).toBe("installing");
        expect(contextKeys.get(MSM_PROJECTS_VIEW_STATE_CONTEXT_KEY))
            .toBe("installing");
    });

    it("notes a listing for the welcome content", async () => {
        const fake = setUp([]);

        expect(await fake.tree.getChildren()).toEqual([]);
        expect(contextKeys.get(MSM_PROJECTS_VIEW_STATE_CONTEXT_KEY))
            .toBe("listed");
    });
});
