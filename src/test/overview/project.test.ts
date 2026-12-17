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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ISchemaDefinition } from "../../modeler/modelFormat.js";
import type { IMsmProjectContext } from "../../msm/msmFields.js";
import type { IProjectPageRef } from "../../overview/overviewProtocol.js";
import {
    NO_SNAPSHOT,
    PROJECT_SETTLE_MS,
    ProjectPageController,
    type IProjectPageServices,
} from "../../overview/project/projectPageController.js";
import type { ProjectHostMessage }
    from "../../overview/project/projectProtocol.js";
import {
    batchOf,
    objectNames,
    projectSchemas,
    schemaObjectsOf,
} from "../../overview/project/projectSchemas.js";

const PAGE: IProjectPageRef = {
    kind: "project", projectPath: "/work/shop.msm.project", label: "shop",
};

const PROJECT: IMsmProjectContext = {
    projectPath: PAGE.projectPath,
    schemaName: "shop",
    license: "None",
    customLicense: "",
    copyrights: [],
    currentDevelopmentVersion: "1.0.1",
    lastReleasedVersion: "1.0.0",
    releasedVersions: ["1.0.0"],
    deploymentScriptVersions: [],
    missingDeploymentScripts: ["1.0.0"],
    unreleasedDeploymentScripts: [],
    schemaDevelopmentFilePath:
        "/work/shop.msm.project/development/shop_next.sql",
    checkReferences: false,
    dependencies: [],
};

const table = (name: string): never => {
    return { name, columns: [] } as never;
};

const DEFINITION: ISchemaDefinition = {
    format: "msm-schema/1",
    schema: "shop",
    tables: [table("orders"), table("customers"), table("order_lines")],
    views: [{ name: "open_orders" } as never],
    routines: [{ name: "close_order" } as never,
        { name: "order_total", kind: "function" } as never],
    referenced_schemas: [
        { name: "sakila", origin: "file", tables: [table("film")] },
        { name: "hr", origin: "project", project: "../hr.msm.project",
            tables: [table("staff")], error: "gone" },
    ],
};

describe("The MSM Project page's schemas", () => {
    it("lists the project's schema first, then those it references", () => {
        expect(projectSchemas("shop", DEFINITION)).toEqual([
            { name: "shop", referenced: false },
            { name: "sakila", referenced: true },
            { name: "hr", referenced: true, error: "gone" },
        ]);
        // Without a snapshot, or dependencies: the project's alone.
        expect(projectSchemas("shop", undefined))
            .toEqual([{ name: "shop", referenced: false }]);
    });

    it("finds a schema's objects: the snapshot's own, or a reference's",
        () => {
            expect(objectNames(schemaObjectsOf("shop", DEFINITION, "shop")!,
                "table")).toEqual(["customers", "order_lines", "orders"]);
            expect(objectNames(schemaObjectsOf("shop", DEFINITION, "shop")!,
                "procedure")).toEqual(["close_order"]);
            expect(objectNames(schemaObjectsOf("shop", DEFINITION,
                "sakila")!, "table")).toEqual(["film"]);
            expect(objectNames(schemaObjectsOf("shop", DEFINITION,
                "sakila")!, "view")).toEqual([]);
            expect(schemaObjectsOf("shop", DEFINITION, "other"))
                .toBeUndefined();
        });

    it("pages what starts with the filter, whatever its case", () => {
        const names = ["customers", "order_lines", "orders"];
        const name = (entry: string): string => { return entry; };

        expect(batchOf(names, "", 0, 2, name)).toEqual(
            { names: ["customers", "order_lines"], more: true, pageSize: 2 });
        expect(batchOf(names, "", 2, 2, name))
            .toEqual({ names: ["orders"], more: false, pageSize: 2 });
        expect(batchOf(names, "ORD", 0, 2, name)).toEqual(
            { names: ["order_lines", "orders"], more: false, pageSize: 2 });
    });
});

describe("ProjectPageController", () => {
    let posted: ProjectHostMessage[];
    let calls: unknown[][];
    let logs: string[];
    let listeners: Array<(projectPath: string | undefined) => void>;
    let project: IMsmProjectContext;
    let definition: ISchemaDefinition | undefined;
    let failure: Error | undefined;
    let services: IProjectPageServices;
    let controller: ProjectPageController;

    /** Lets the reads under way, and their timers, come to an end. */
    const settle = async (ms = 0): Promise<void> => {
        await vi.advanceTimersByTimeAsync(ms);
    };

    beforeEach(() => {
        vi.useFakeTimers();
        posted = [];
        calls = [];
        logs = [];
        listeners = [];
        project = PROJECT;
        definition = DEFINITION;
        failure = undefined;
        services = {
            readProject: (projectPath) => {
                calls.push(["readProject", projectPath]);

                return failure === undefined ? Promise.resolve(project)
                    : Promise.reject(failure);
            },
            snapshot: () => { return Promise.resolve(definition); },
            onDidChangeProjects: (listener) => {
                listeners.push(listener);

                return { dispose: () => { listeners = []; } };
            },
            open: (opened, what) => {
                calls.push(["open", opened.projectPath, what]);

                return Promise.resolve();
            },
            showObject: (...args) => { calls.push(["showObject", ...args]); },
            objectAction: (...args) => {
                calls.push(["objectAction", ...args]);
            },
            pageSizes: {
                schemas: () => { return 2; },
                objects: () => { return 2; },
            },
            log: (message) => { logs.push(message); },
        };
        controller = new ProjectPageController(PAGE, services, (message) => {
            posted.push(message);
        });
    });

    afterEach(() => {
        controller.dispose();
        vi.useRealTimers();
    });

    it("reads the project as it opens, and again on Read Again", async () => {
        failure = new Error("not a project");
        controller.start();
        await settle();
        expect(posted).toEqual(
            [{ type: "projectFailed", message: "not a project" }]);
        expect(logs).toEqual(["The MSM Project page could not read "
            + "'/work/shop.msm.project': not a project"]);

        failure = undefined;
        await controller.onMessage({ type: "retry" });
        expect(posted.slice(1))
            .toEqual([{ type: "projectInfo", project: PROJECT }]);
    });

    it("lists the schemas a batch at a time, the referenced ones marked, "
        + "with why msm could not read one",
        async () => {
            controller.start();
            await settle();

            await controller.onMessage(
                { type: "listSchemas", filter: "", offset: 0 });
            await controller.onMessage(
                { type: "listSchemas", filter: "", offset: 2 });
            await controller.onMessage(
                { type: "listSchemas", filter: "S", offset: 0 });

            expect(posted.slice(1)).toEqual([
                { type: "schemas", filter: "", offset: 0,
                    names: ["shop", "sakila"], more: true, pageSize: 2,
                    system: [], referenced: ["sakila"], unreadable: {} },
                { type: "schemas", filter: "", offset: 2, names: ["hr"],
                    more: false, pageSize: 2, system: [],
                    referenced: ["hr"], unreadable: { hr: "gone" } },
                { type: "schemas", filter: "S", offset: 0,
                    names: ["shop", "sakila"], more: false, pageSize: 2,
                    system: [], referenced: ["sakila"], unreadable: {} },
            ]);
        });

    it("lists a schema's objects from the snapshot, its own and a "
        + "referenced one's", async () => {
        controller.start();
        await settle();

        await controller.onMessage({ type: "listObjects", schema: "shop",
            objectType: "table", filter: "", offset: 0 });
        await controller.onMessage({ type: "listObjects", schema: "sakila",
            objectType: "table", filter: "", offset: 0 });

        expect(posted.slice(1)).toEqual([
            { type: "objects", schema: "shop", objectType: "table",
                filter: "", offset: 0, names: ["customers", "order_lines"],
                more: true, pageSize: 2 },
            { type: "objects", schema: "sakila", objectType: "table",
                filter: "", offset: 0, names: ["film"], more: false,
                pageSize: 2 },
        ]);
    });

    it("says a project without a snapshot has none, in place of its "
        + "objects", async () => {
        definition = undefined;
        controller.start();
        await settle();

        await controller.onMessage(
            { type: "listSchemas", filter: "", offset: 0 });
        await controller.onMessage({ type: "listObjects", schema: "shop",
            objectType: "table", filter: "", offset: 0 });

        expect(posted.slice(1)).toEqual([
            { type: "schemas", filter: "", offset: 0, names: ["shop"],
                more: false, pageSize: 2, system: [], referenced: [],
                unreadable: {} },
            { type: "objectsFailed", schema: "shop", objectType: "table",
                filter: "", offset: 0, message: NO_SNAPSHOT },
        ]);
        // The project's state, not a failure to log.
        expect(logs).toEqual([]);
    });

    it("opens what the information's buttons say, shows the objects of "
        + "every schema, and edits each table where it is kept", async () => {
        controller.start();
        await settle();

        await controller.onMessage({ type: "projectOpen", what: "release" });
        await controller.onMessage({ type: "showObject", schema: "shop",
            objectType: "table", name: "orders" });
        await controller.onMessage({ type: "objectAction", schema: "shop",
            name: "orders", action: "editTable" });
        // A referenced schema's are shown, and edited where they are
        // kept.
        await controller.onMessage({ type: "showObject", schema: "sakila",
            objectType: "table", name: "film" });
        await controller.onMessage({ type: "objectAction", schema: "sakila",
            name: "film", action: "editTable" });

        expect(calls.slice(1)).toEqual([
            ["open", PAGE.projectPath, "release"],
            ["showObject", PAGE.projectPath, "table", "orders"],
            ["objectAction", PAGE.projectPath, "shop", "orders", "editTable"],
            ["showObject", PAGE.projectPath, "table", "film", "sakila"],
            ["objectAction", PAGE.projectPath, "sakila", "film", "editTable",
                "sakila"],
        ]);
    });

    it("reads again once the MSM Projects view settled, and sends only "
        + "what changed, for its own project", async () => {
        controller.start();
        await settle();
        await controller.onMessage(
            { type: "listSchemas", filter: "", offset: 0 });
        expect(listeners).toHaveLength(1);

        // Read again twice in a row, nothing changed: one read, nothing
        // sent; another project's reads are not news.
        listeners[0]!(undefined);
        listeners[0]!(PAGE.projectPath);
        listeners[0]!("/work/other.msm.project");
        await settle(PROJECT_SETTLE_MS);
        expect(calls).toEqual([["readProject", PAGE.projectPath],
            ["readProject", PAGE.projectPath]]);
        expect(posted).toHaveLength(2);

        // A release was prepared, and the view read the snapshot anew.
        project = { ...PROJECT, currentDevelopmentVersion: "1.0.2" };
        definition = { ...DEFINITION };
        listeners[0]!(PAGE.projectPath);
        await settle(PROJECT_SETTLE_MS);
        expect(posted.slice(2)).toEqual([
            { type: "projectInfo", project },
            { type: "schemasChanged" },
        ]);
    });

    it("says the schemas changed on Read Again after a failed read",
        async () => {
            controller.start();
            await settle();
            await controller.onMessage(
                { type: "listSchemas", filter: "", offset: 0 });

            // The read fails while the view reads the snapshot anew.
            failure = new Error("busy");
            definition = { ...DEFINITION };
            listeners[0]!(PAGE.projectPath);
            await settle(PROJECT_SETTLE_MS);
            failure = undefined;
            posted.length = 0;
            await controller.onMessage({ type: "retry" });

            expect(posted).toEqual([
                { type: "projectInfo", project },
                { type: "schemasChanged" },
            ]);
        });

    it("sends nothing once closed", async () => {
        controller.start();
        const [listener] = listeners;
        controller.dispose();
        listener!(undefined);
        await settle(PROJECT_SETTLE_MS);
        await controller.onMessage(
            { type: "listSchemas", filter: "", offset: 0 });

        expect(posted).toEqual([]);
        expect(listeners).toEqual([]);
    });
});
