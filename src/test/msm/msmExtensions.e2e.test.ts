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

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MsmApi, type IMsmExtension } from "../../mcp/msmApi.js";
import type { IMcpConnection } from "../../mcp/session.js";
import {
    diagramOf,
    initialOptions,
    initialSelection,
    namesOf,
    offeredFor,
    optionsOf,
    removalLine,
    removedBy,
    selectedObjectsOf,
    selectionOf,
} from "../../msm/extensionWizard.js";
import {
    documentOf,
    type IDiagramDocument,
    type IModelFigure,
} from "../../modeler/modelFormat.js";
import { MCP_SERVER_ARGS } from "../../shell/constants.js";
import { addToSection140, makeShellHome } from "./shellHome.js";

/**
 * The MSM Extension wizard's calls through a real shell: the bundled audit
 * log extension listed for a project, run on a selection, and run again
 * on a smaller one, which drops the triggers of the table left out. Needs
 * a MariaDB Shell with `msm=` on `@plugin_function` (mariadb-shell #239)
 * and mariadb-shell-plugins #216. Opt-in. Run with
 *
 *     MARIADB_SHELL_E2E=/path/to/mariadb-shell \
 *     MARIADB_LSP=/path/to/mariadb-lsp npx vitest run msmExtensions.e2e
 *
 * The shell runs with a configuration home of its own, whose plugins are
 * a mariadb-shell-plugins checkout (MARIADB_SHELL_PLUGINS, else the one
 * next to this repository); an inherited MARIADB_SHELL_PLUGINS_PATH is
 * searched after them. The diagram test adds a plugin of its own there,
 * and needs a mariadb-shell-plugins with the `diagram` target; the schema
 * overview, one with msm's core extensions (mariadb-shell-plugins #222).
 */

const shell = process.env.MARIADB_SHELL_E2E;
const lspBinary = process.env.MARIADB_LSP;

const AUDIT = "msmCoreExt.generateAuditLogTriggers";
const OVERVIEW = "msmCoreExt.exportSchemaOverview";

const TABLES = `
CREATE TABLE IF NOT EXISTS \`orders\` (\`order_id\` INT PRIMARY KEY,
    \`total\` DECIMAL(10,2));
CREATE TABLE IF NOT EXISTS \`customer\` (\`customer_id\` INT PRIMARY KEY,
    \`name\` VARCHAR(40));
`;

describe.runIf(shell !== undefined && lspBinary !== undefined)(
    "MSM extensions", () => {
        let home: string;
        let extension: IMcpConnection;
        let msm: MsmApi;
        let shop: string;

        beforeAll(async () => {
            const shellHome = makeShellHome("msm_ext_e2e_", shell!,
                lspBinary!, true);
            ({ home } = shellHome);
            extension = await shellHome.open(MCP_SERVER_ARGS);
            msm = new MsmApi(extension);
            shop = await msm.createProject({ schemaName: "shop",
                targetPath: shellHome.projects, enforceTargetPath: true,
                copyrightHolder: "MariaDB plc", mcpAccess: true });
            addToSection140(join(shop, "development", "shop_next.sql"),
                TABLES);
            await msm.updateSchemaDefinition(shop);
        }, 180_000);

        afterAll(async () => {
            await extension?.close();
            rmSync(home, { recursive: true, force: true });
        });

        /** @returns The audit log extension, as listed for the project now. */
        const audit = async (): Promise<IMsmExtension> => {
            const { extensions } = await msm.listExtensions(shop);
            const found = extensions.find((entry) => {
                return entry.extension === AUDIT;
            });
            expect(found).toBeDefined();

            return found!;
        };

        it("lists the bundled audit log for a table, a project and a schema, "
            + "never run yet", async () => {
            const found = await audit();

            expect(found.targets).toEqual(
                expect.arrayContaining(["project", "schema", "table"]));
            expect(found.objects?.kinds).toEqual(["tables"]);
            expect(found.last_run).toBeNull();
            expect(found.parameters.map((parameter) => {
                return parameter.name;
            })).toEqual(expect.arrayContaining(["row_id_type"]));
            expect(offeredFor([found], "table")).toHaveLength(1);
            expect(offeredFor([found], "view")).toHaveLength(0);
        }, 180_000);

        it("runs on the whole selection, then on a smaller one, which drops "
            + "the triggers of the table left out", async () => {
            const names = namesOf({ tables: [{ name: "orders" },
                { name: "customer" }] } as never);
            const first = await audit();
            // Default "all": every table, the explicit list sent.
            const start = initialSelection(first, names, { kind: "schema" });
            const selection = selectionOf(first, start.selection, undefined);
            expect(selection).toEqual(
                { objects: { tables: ["orders", "customer"] } });

            const run = await msm.runExtension(AUDIT, shop,
                selection as { objects: { tables: string[] } },
                { row_id_type: "BIGINT" });
            expect(run.message).not.toBe("");
            const generated = run.files.find((file) => {
                return file.includes("audit");
            });
            expect(generated).toBeDefined();
            expect(readFileSync(generated!, "utf8")).toContain("customer");

            // The wizard starts from the run just made.
            const again = await audit();
            expect(again.last_run?.objects).toEqual(
                { tables: ["orders", "customer"] });
            expect(again.last_run?.options).toMatchObject(
                { row_id_type: "BIGINT" });
            const next = initialSelection(again, names,
                { kind: "table", name: "orders" });
            const smaller = { tables: ["orders"] };
            expect(removalLine(removedBy(next.covered, smaller))).toBe(
                "1 table (customer) will lose what the last run generated "
                + "for it.");

            await msm.runExtension(AUDIT, shop, { objects: smaller },
                { row_id_type: "BIGINT" });
            const text = readFileSync(generated!, "utf8");
            expect(text).toContain("orders");
            expect(text).not.toMatch(/ON `?customer`?/u);
        }, 180_000);

        it("exports the schema overview into a folder typed relative to the "
            + "project, or picked outside it, and keeps the folder as typed",
        async () => {
            const { extensions } = await msm.listExtensions(shop);
            const overview = extensions.find((entry) => {
                return entry.extension === OVERVIEW;
            })!;
            expect(overview).toBeDefined();
            expect(offeredFor([overview], "schema")).toHaveLength(1);
            const directory = overview.parameters.find((parameter) => {
                return parameter.name === "directory";
            });
            expect(directory).toMatchObject({ required: true,
                input: "directory" });

            const names = namesOf({ tables: [{ name: "orders" },
                { name: "customer" }] } as never);
            const start = initialSelection(overview, names, { kind: "schema" });
            const selection = selectionOf(overview, start.selection,
                undefined) as { objects: Record<string, string[]> };
            expect(selection.objects.tables).toEqual(["orders", "customer"]);

            // Typed relative, with a blank around it: sent trimmed, and
            // msm takes it from the project folder.
            const typed = optionsOf(overview, { ...initialOptions(overview),
                directory: " docs/overview " });
            expect(typed).toEqual({ options: expect.objectContaining(
                { directory: "docs/overview" }) as unknown });
            const run = await msm.runExtension(OVERVIEW, shop, selection,
                (typed as { options: Record<string, unknown> }).options);
            const written = join(shop, "docs", "overview", "shop_overview.md");
            expect(run.files).toContain(written);
            expect(readFileSync(written, "utf8")).toContain("customer");

            // The wizard starts from the folder as it was typed.
            const { extensions: after } = await msm.listExtensions(shop);
            const ran = after.find((entry) => {
                return entry.extension === OVERVIEW;
            })!;
            expect(initialOptions(ran).directory).toBe("docs/overview");

            // Picked outside the project, as HTML.
            const outside = join(home, "exported");
            const html = await msm.runExtension(OVERVIEW, shop, selection,
                { directory: outside, format: "html" });
            expect(html.files).toContain(join(outside, "shop_overview.html"));

            // A blank folder is the wizard's to refuse before any run.
            expect(optionsOf(overview, { ...initialOptions(overview),
                directory: "  " })).toEqual({ problem: { field: "directory",
                message: "Directory needs a value." } });
        }, 180_000);
    });

/** A plugin of the test's: an MSM extension that works on a diagram. */
const DIAGRAM_PLUGIN = `
from mysqlsh.plugin_manager import plugin, plugin_function


@plugin
class msmE2eDiagram:
    """Marks a diagram's selected figures."""


@plugin_function(
    "msmE2eDiagram.markFigures",
    shell=True,
    msm={
        "caption": "Mark figures",
        "targets": ["diagram"],
        "objects": {"kinds": ["tables"], "default": "none"},
        "diagram": {},
    },
)
def mark_figures(schema_project_path, objects=None, diagram=None):
    """Colors the selected figures of a diagram red.

    Args:
        schema_project_path (str): The project folder.
        objects (dict): The tables ticked.
        diagram (dict): The diagram, its selected figures and their objects.

    Returns:
        What it did.
    """
    from msm_plugin.lib import extension_api

    seen = extension_api.get_diagram(schema_project_path, diagram["name"])
    edits = [{"op": "set_figure", "figure": figure, "color": "#FF0000"}
             for figure in diagram["figures"]]
    extension_api.edit_diagram(schema_project_path, diagram["name"], edits,
                               seen["hash"])
    shown = sorted(diagram["objects"].get("tables", []))
    ticked = sorted((objects or {}).get("tables", []))
    return {"message": f"marked {len(edits)}: {shown}, ticked {ticked}"}
`;

const MARK = "msmE2eDiagram.markFigures";

describe.runIf(shell !== undefined && lspBinary !== undefined)(
    "MSM extensions on a diagram", () => {
        let home: string;
        let extension: IMcpConnection;
        let msm: MsmApi;
        let shop: string;

        beforeAll(async () => {
            const shellHome = makeShellHome("msm_ext_diagram_e2e_", shell!,
                lspBinary!, true);
            ({ home } = shellHome);
            const plugin = join(shellHome.plugins, "msm_e2e_diagram_plugin");
            mkdirSync(plugin);
            writeFileSync(join(plugin, "init.py"), DIAGRAM_PLUGIN);
            extension = await shellHome.open(MCP_SERVER_ARGS);
            msm = new MsmApi(extension);
            shop = await msm.createProject({ schemaName: "shop",
                targetPath: shellHome.projects, enforceTargetPath: true,
                copyrightHolder: "MariaDB plc", mcpAccess: true });
            addToSection140(join(shop, "development", "shop_next.sql"),
                TABLES);
            await msm.updateSchemaDefinition(shop);
            // Without tables: msm places every one of the schema's.
            await extension.callTool("msm.edit_schema_diagram", {
                action: "create", diagram: "Main", schema_project_path: shop });
        }, 180_000);

        afterAll(async () => {
            await extension?.close();
            rmSync(home, { recursive: true, force: true });
        });

        /** @returns The Main diagram's figures, as msm keeps them. */
        const figures = async (): Promise<IModelFigure[]> => {
            // The snapshot comes with it, in a row of its own.
            const row = (await msm.getSchemaDiagrams(shop, "Main"))
                .find((entry) => { return entry.name === "Main"; });

            return (documentOf(row!) as unknown as IDiagramDocument).figures;
        };

        it("runs on the diagram's selected figures, which msm turns into "
            + "their objects, and names the diagram it changed",
        async () => {
            const { extensions } = await msm.listExtensions(shop);
            const mark = extensions.find((entry) => {
                return entry.extension === MARK;
            });
            expect(mark).toMatchObject({ targets: ["diagram"], diagram: {} });
            expect(offeredFor(extensions, "diagram")).toContain(mark);

            const orders = (await figures()).find((figure) => {
                return figure.table === "orders";
            });
            expect(orders).toBeDefined();
            // As the viewer sends it: the figures and the objects they show.
            const item = { kind: "diagram", name: "Main", figures: [orders!.id],
                objects: selectedObjectsOf([{ type: "table", name: "orders" }]) };
            const names = namesOf({ tables: [{ name: "orders" },
                { name: "customer" }] } as never);
            const start = initialSelection(mark!, names, item);
            expect(start.selection).toEqual({ tables: ["orders"] });
            const selection = selectionOf(mark!, start.selection, undefined,
                diagramOf(item));
            expect(selection).toEqual({ objects: { tables: ["orders"] },
                diagram: { name: "Main", figures: [orders!.id] } });

            const run = await msm.runExtension(MARK, shop,
                selection as { objects: { tables: string[] } }, {});
            expect(run.message).toBe("marked 1: ['orders'], ticked ['orders']");
            expect(run.diagrams).toEqual(["Main"]);
            expect((await figures()).find((figure) => {
                return figure.id === orders!.id;
            })?.color).toBe("#FF0000");

            // Only the diagram's name is kept, never its figures.
            const { extensions: after } = await msm.listExtensions(shop);
            expect(after.find((entry) => {
                return entry.extension === MARK;
            })?.last_run?.diagram).toEqual({ name: "Main" });
        }, 180_000);
    });
