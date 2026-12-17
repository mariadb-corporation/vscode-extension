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

import { execFileSync } from "node:child_process";
import {
    mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MsmApi } from "../../mcp/msmApi.js";
import { createSdkConnector } from "../../mcp/sdkConnector.js";
import type { IMcpConnection } from "../../mcp/session.js";
import {
    renameSchema,
    type ISchemaRenameHost,
} from "../../msm/schemaRename.js";
import { MCP_SERVER_ARGS } from "../../shell/constants.js";

/**
 * Rename Schema on a project another project links to, through a real
 * shell: the linking project is listed in the confirmation, closed and
 * opened again around the rename, read again, and follows the new name.
 * Needs mariadb-shell-plugins #209 (`dependents`). Opt-in. Run with
 *
 *     MARIADB_SHELL_E2E=/path/to/mariadb-shell \
 *     MARIADB_LSP=/path/to/mariadb-lsp npx vitest run schemaRename.e2e
 *
 * The shell runs with a configuration home of its own, whose plugins are
 * a mariadb-shell-plugins checkout (MARIADB_SHELL_PLUGINS, else the one
 * next to this repository).
 */

const shell = process.env.MARIADB_SHELL_E2E;
const lspBinary = process.env.MARIADB_LSP;

const SHOP_TABLES = `
CREATE TABLE IF NOT EXISTS \`customer\` (\`customer_id\` INT PRIMARY KEY,
    \`name\` VARCHAR(40));
`;

const HR_TABLES = `
CREATE TABLE IF NOT EXISTS \`account\` (\`account_id\` INT PRIMARY KEY,
    \`customer_id\` INT,
    FOREIGN KEY (\`customer_id\`) REFERENCES \`shop\`.\`customer\`
        (\`customer_id\`));
`;

/**
 * Writes tables into a project's development script, below its MSM
 * Section 140 banner.
 */
const addTables = (project: string, schema: string, tables: string): void => {
    const script = join(project, "development", `${schema}_next.sql`);
    const text = readFileSync(script, "utf8");
    const banner = text.indexOf("MSM Section 140");
    const closing = text.indexOf("\n-- ###", banner);
    if (banner < 0 || closing < 0) {
        throw new Error("No MSM Section 140 banner in the script.");
    }
    const end = text.indexOf("\n", closing + 1);
    writeFileSync(script, `${text.slice(0, end)}\n${tables}`
        + text.slice(end));
};

describe.runIf(shell !== undefined && lspBinary !== undefined)(
    "Rename Schema with a linking project", () => {
        let home: string;
        let extension: IMcpConnection;
        let msm: MsmApi;
        let shop: string;
        let hr: string;

        beforeAll(async () => {
            home = mkdtempSync(join(tmpdir(), "msm_rename_e2e_"));
            const plugins = join(home, "plugins");
            mkdirSync(plugins, { recursive: true });
            const repo = resolve(process.env.MARIADB_SHELL_PLUGINS
                ?? join(__dirname, "../../../..", "mariadb-shell-plugins"));
            for (const plugin of ["mcp_plugin", "rest_plugin", "msm_plugin"]) {
                symlinkSync(join(repo, plugin), join(plugins, plugin));
            }
            const projects = join(home, "projects");
            mkdirSync(projects);
            execFileSync(shell!, ["--", "mcp", "setup",
                `--lspPath=${lspBinary!}`, `--addPaths=${projects}`],
            { env: { ...process.env, MARIADB_SHELL_USER_CONFIG_HOME: home } });
            extension = await createSdkConnector().open({
                command: "/usr/bin/env",
                args: [`MARIADB_SHELL_USER_CONFIG_HOME=${home}`, shell!,
                    ...MCP_SERVER_ARGS],
            }, () => { /* the shell's log is not checked */ });
            msm = new MsmApi(extension);
            const create = (schemaName: string): Promise<string> => {
                return msm.createProject({ schemaName, targetPath: projects,
                    enforceTargetPath: true, copyrightHolder: "MariaDB plc",
                    mcpAccess: true });
            };
            shop = await create("shop");
            addTables(shop, "shop", SHOP_TABLES);
            await msm.updateSchemaDefinition(shop);
            hr = await create("hr");
            await msm.setProjectSettings(hr, { schemaDependencies: [
                { schema: "shop", project: "../shop.msm.project" }] });
            addTables(hr, "hr", HR_TABLES);
            await msm.updateSchemaDefinition(hr);
        }, 180_000);

        afterAll(async () => {
            await extension?.close();
            rmSync(home, { recursive: true, force: true });
        });

        it("lists, closes, opens again and reads again the linking project",
            async () => {
                const steps: string[] = [];
                const host: ISchemaRenameHost = {
                    api: msm,
                    askName: () => { return Promise.resolve("store"); },
                    confirm: (_message, detail) => {
                        steps.push(`confirm ${detail}`);

                        return Promise.resolve(true);
                    },
                    refuse: (message) => { steps.push(`refuse ${message}`); },
                    warn: (message) => { steps.push(`warn ${message}`); },
                    closeEditors: (folder) => {
                        steps.push(`close editors ${folder}`);

                        return Promise.resolve([]);
                    },
                    openEditors: () => { return Promise.resolve(); },
                    closeViewer: (folder) => {
                        steps.push(`close viewer ${folder}`);

                        return Promise.resolve(undefined);
                    },
                    asAction: (_target, work) => { return work(); },
                    moved: () => { return Promise.resolve(); },
                    openDiagram: () => { /* none was open */ },
                    changed: (folder) => { steps.push(`changed ${folder}`); },
                    editorsOpen: () => { return false; },
                };

                const renamed = await renameSchema(
                    { projectPath: shop, schema: "shop" }, host);

                expect(renamed).toBe(join(home, "projects",
                    "store.msm.project"));
                const confirmed = steps.find((step) => {
                    return step.startsWith("confirm ");
                })!;
                expect(confirmed).toMatch(new RegExp("Projects linking to it "
                    + "follow, in development only \\(their releases are not "
                    + `changed\\):\\n${hr}: [1-9]\\d* files?`));
                expect(steps).toContain(`close editors ${hr}`);
                expect(steps).toContain(`close viewer ${hr}`);
                expect(steps).toContain(`changed ${hr}`);
                expect(steps.some((step) => {
                    return step.startsWith("refuse");
                })).toBe(false);

                // The linking project follows the new name.
                const settings = JSON.parse(readFileSync(
                    join(hr, "msm.project.json"), "utf8")) as {
                    schemaDependencies?: unknown[];
                };
                expect(settings.schemaDependencies).toEqual([
                    { schema: "store", project: "../store.msm.project" }]);
                const script = readFileSync(
                    join(hr, "development", "hr_next.sql"), "utf8");
                expect(script).toContain("`store`.`customer`");
                expect(script).not.toContain("`shop`.`customer`");
            }, 180_000);
    });
