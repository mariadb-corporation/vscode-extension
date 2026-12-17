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

import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MsmApi } from "../../mcp/msmApi.js";
import {
    documentOf,
    type IDiagramDocument,
} from "../../modeler/modelFormat.js";
import type { IMcpConnection } from "../../mcp/session.js";
import {
    referencesQuestion,
    removalQuestion,
} from "../../msm/referenceRemoval.js";
import { MCP_SERVER_ARGS } from "../../shell/constants.js";
import { addToSection140, makeShellHome } from "./shellHome.js";

/**
 * Remove Referenced Schema through a real shell: msm.set_project_settings'
 * preview names what goes with a schema, and the change drops its diagram
 * figures and deletes a stored reference's file in one call. Needs
 * mariadb-shell-plugins #214 (`preview`). Opt-in. Run with
 *
 *     MARIADB_SHELL_E2E=/path/to/mariadb-shell \
 *     MARIADB_LSP=/path/to/mariadb-lsp npx vitest run referenceRemoval.e2e
 *
 * The shell runs with a configuration home of its own, whose plugins are
 * a mariadb-shell-plugins checkout (MARIADB_SHELL_PLUGINS, else the one
 * next to this repository; an inherited MARIADB_SHELL_PLUGINS_PATH wins
 * over the home's plugins, so set it to the same checkout).
 */

const shell = process.env.MARIADB_SHELL_E2E;
const lspBinary = process.env.MARIADB_LSP;

const HR_TABLES = `
CREATE TABLE IF NOT EXISTS \`staff\` (\`staff_id\` INT PRIMARY KEY,
    \`name\` VARCHAR(40));
`;

const SHOP_TABLES = `
CREATE TABLE IF NOT EXISTS \`orders\` (\`order_id\` INT PRIMARY KEY,
    \`staff_id\` INT,
    CONSTRAINT \`fk_staff\` FOREIGN KEY (\`staff_id\`)
        REFERENCES \`hr\`.\`staff\` (\`staff_id\`));
`;

describe.runIf(shell !== undefined && lspBinary !== undefined)(
    "Remove Referenced Schema", () => {
        let home: string;
        let extension: IMcpConnection;
        let msm: MsmApi;
        let shop: string;
        let crmFile: string;

        beforeAll(async () => {
            const shellHome = makeShellHome("msm_rmref_e2e_", shell!,
                lspBinary!, true);
            ({ home } = shellHome);
            const { projects } = shellHome;
            extension = await shellHome.open(MCP_SERVER_ARGS);
            msm = new MsmApi(extension);
            const create = (schemaName: string): Promise<string> => {
                return msm.createProject({ schemaName, targetPath: projects,
                    enforceTargetPath: true, copyrightHolder: "MariaDB plc",
                    mcpAccess: true });
            };
            const hr = await create("hr");
            addToSection140(join(hr, "development", "hr_next.sql"),
                HR_TABLES);
            await msm.updateSchemaDefinition(hr);
            shop = await create("shop");
            // A stored reference, its file written as an import writes it.
            crmFile = join(shop, "development", "references", "crm.sql");
            mkdirSync(join(shop, "development", "references"),
                { recursive: true });
            writeFileSync(crmFile, "CREATE TABLE `lead` (`lead_id` INT "
                + "PRIMARY KEY);\n");
            await msm.setProjectSettings(shop, { schemaDependencies: [
                { schema: "hr", project: "../hr.msm.project" }, "crm"] });
            addToSection140(join(shop, "development", "shop_next.sql"),
                SHOP_TABLES);
            await msm.updateSchemaDefinition(shop);
            await extension.callTool("msm.edit_schema_diagram", {
                action: "create", diagram: "Main", schema_project_path: shop,
                referenced: { hr: ["staff"], crm: ["lead"] } });
        }, 180_000);

        afterAll(async () => {
            await extension?.close();
            rmSync(home, { recursive: true, force: true });
        });

        /** @returns The figures of the shop's diagram, by label. */
        const figures = async (): Promise<string[]> => {
            const [row] = (await msm.getSchemaDiagrams(shop, "Main"))
                .filter((entry) => { return entry.name === "Main"; });
            const document = documentOf(row) as unknown as IDiagramDocument;

            return document.figures.map((figure) => {
                const name = figure.table ?? figure.name;

                return figure.schema === undefined
                    ? name : `${figure.schema}.${name}`;
            }).sort();
        };

        it("warns, writing nothing, where a schema would get another "
            + "source", async () => {
            const settings = { schemaDependencies: [
                { schema: "hr", project: "../hr.msm.project" },
                { schema: "crm", project: "../hr.msm.project" }] };

            const preview = await msm.previewProjectSettings(shop, settings);
            // crm's stored file goes; the figures follow the new source.
            expect(preview.removed_schemas).toMatchObject([
                { schema: "crm", origin: "file", file: crmFile }]);
            expect(preview.warnings.join(" ")).toContain("`Main`");
            const detail = referencesQuestion("shop", shop, ["hr", "crm"],
                preview)?.detail;
            expect(detail).toContain("crm gets another source:\n• The "
                + "stored reference's file development/references/crm.sql "
                + "is deleted.");
            expect(detail).toContain("msm warns:");
            expect(existsSync(crmFile)).toBe(true);
        }, 180_000);

        it("names what goes with a linked project's schema, then drops its "
            + "figures", async () => {
            expect(await figures()).toEqual(
                expect.arrayContaining(["crm.lead", "hr.staff"]));
            const settings = { schemaDependencies: ["crm"] };

            const preview = await msm.previewProjectSettings(shop, settings);
            expect(preview.removed_schemas).toMatchObject([{
                schema: "hr", origin: "project",
                diagrams: [{ name: "Main", figures: ["hr.staff"] }],
                foreign_keys: [{ table: "orders", name: "fk_staff",
                    references: { schema: "hr", table: "staff" } }],
                views: [],
            }]);
            expect(preview.removed_schemas[0].file).toBeUndefined();
            // Nothing written by the preview.
            expect(await figures()).toContain("hr.staff");
            const { detail } = removalQuestion("hr", "shop", shop,
                preview.removed_schemas[0], preview.warnings);
            expect(detail).toContain("The diagram Main loses 1 figure "
                + "(hr.staff)");
            expect(detail).toContain("The foreign key orders.fk_staff "
                + "references hr.staff.");

            await msm.setProjectSettings(shop, settings);
            expect(await figures()).not.toContain("hr.staff");
            expect(await figures()).toContain("crm.lead");
        }, 180_000);

        it("deletes a stored reference's file with it", async () => {
            const settings = { schemaDependencies: [] };
            const preview = await msm.previewProjectSettings(shop, settings);
            expect(preview.removed_schemas).toMatchObject([{
                schema: "crm", origin: "file", file: crmFile,
                diagrams: [{ name: "Main", figures: ["crm.lead"] }],
            }]);
            expect(existsSync(crmFile)).toBe(true);

            const written = await msm.setProjectSettings(shop, settings);
            expect(written).toContain(crmFile);
            expect(existsSync(crmFile)).toBe(false);
            expect(await figures()).not.toContain("crm.lead");
        }, 180_000);
    });
