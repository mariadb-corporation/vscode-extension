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

import { rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MariaDbApi } from "../../mcp/mariaDbApi.js";
import { MsmApi } from "../../mcp/msmApi.js";
import { SandboxApi } from "../../mcp/sandboxApi.js";
import type { IMcpConnection } from "../../mcp/session.js";
import { differingCount, documentOf } from "../../modeler/modelFormat.js";
import { compareOptions } from "../../modeler/schemaDiff.js";
import { MCP_SERVER_ARGS } from "../../shell/constants.js";

import { addToSection140, makeShellHome } from "./shellHome.js";

/**
 * Deploy Schema's verification against a real MariaDB Shell: msm checks
 * the schema on the server after a deployment, and the extension reads
 * what it found, and the drift view's comparison shows it. Opt-in. Run
 * with
 *
 *     MARIADB_SHELL_E2E=/path/to/mariadb-shell \
 *     MARIADB_LSP=/path/to/mariadb-lsp npx vitest run msmDeployVerify.e2e
 *
 * with `mariadbd` on the PATH, and a mariadb-shell-plugins checkout next
 * to this repository (or MARIADB_SHELL_PLUGINS) whose msm.deploy_schema
 * takes `verify`; skipped where it does not.
 */

const shell = process.env.MARIADB_SHELL_E2E;
const lspBinary = process.env.MARIADB_LSP;
const PASSWORD = "Verify_e2e_root_1";

const freePort = async (): Promise<number> => {
    return await new Promise((done) => {
        const server = createServer();
        server.listen(0, () => {
            const address = server.address();
            const port = typeof address === "object" && address !== null
                ? address.port : 0;
            server.close(() => { done(port); });
        });
    });
};

describe.runIf(shell !== undefined && lspBinary !== undefined)(
    "a deployment verified against a real shell", () => {
        let home: string;
        let connection: IMcpConnection;
        let db: MariaDbApi;
        let msm: MsmApi;
        let sandbox: SandboxApi;
        let port: number | undefined;
        let connectionId: string;
        let project: string;
        let verifies = false;

        /** Releases a version, with its deployment script. */
        const release = async (version: string, next: string,
            table: string): Promise<void> => {
            const [row] = await msm.getSchemaDiagrams(project);
            await msm.setSchemaStatements(project, [`CREATE TABLE \`${table}\` `
                + "(`id` INT PRIMARY KEY)"],
            documentOf(row!).source_hash as string);
            await msm.prepareRelease({ projectPath: project, version,
                nextVersion: next });
            await msm.generateDeploymentScript({ projectPath: project,
                version });
        };

        beforeAll(async () => {
            const shellHome = makeShellHome("msm_verify_e2e_", shell!,
                lspBinary!);
            ({ home } = shellHome);
            connection = await shellHome.open(MCP_SERVER_ARGS);
            db = new MariaDbApi(connection);
            msm = new MsmApi(connection);
            sandbox = new SandboxApi(connection);
            verifies = await msm.canVerifyDeployment();
            if (!verifies) {
                return;
            }

            project = await msm.createProject({ schemaName: "notes",
                targetPath: join(home, "projects"), enforceTargetPath: true,
                copyrightHolder: "MariaDB plc", mcpAccess: true });
            addToSection140(join(project, "development", "notes_next.sql"),
                "CREATE TABLE IF NOT EXISTS `note` (`note_id` INT PRIMARY "
                + "KEY, `title` VARCHAR(80));\n");
            await msm.updateSchemaDefinition(project);
            await msm.prepareRelease({ projectPath: project,
                version: "1.0.0", nextVersion: "1.0.1" });
            await msm.generateDeploymentScript({ projectPath: project,
                version: "1.0.0" });

            port = await freePort();
            await sandbox.deploy({ port, password: PASSWORD,
                mcpAccess: false });
            connectionId = await db.connect(
                `mariadb://root@127.0.0.1:${port}`);
        }, 600_000);

        afterAll(async () => {
            try {
                if (port !== undefined) {
                    await sandbox.stop(port);
                    await sandbox.delete(port);
                }
            } finally {
                await connection?.close();
                rmSync(home, { recursive: true, force: true });
            }
        }, 300_000);

        it("verifies a deployment, finds the drift of one changed by hand, "
            + "and verifies none when told not to", async (context) => {
            if (!verifies) {
                context.skip("msm.deploy_schema does not take verify");
            }

            const first = await msm.deploySchema({ projectPath: project,
                connectionId, version: "1.0.0" });
            expect(first.verification, first.message).toEqual(
                expect.objectContaining({ status: "verified",
                    version: "1.0.0" }));
            expect(first.message).toContain("Verified: the schema on the "
                + "server matches release 1.0.0.");

            // Changed by hand, then the next version deployed over it.
            const altered = await db.executeSql(connectionId,
                "ALTER TABLE notes.note ADD COLUMN scratch INT");
            expect(altered.error).toBeUndefined();
            await release("1.0.1", "1.0.2", "tag");
            const second = await msm.deploySchema({ projectPath: project,
                connectionId, version: "1.0.1" });
            expect(second.verification, second.message).toEqual({
                status: "differs", version: "1.0.1",
                objects: [{ kind: "tables", name: "note" }] });
            expect(second.message).toContain("Verification: the schema on "
                + "the server differs from release 1.0.1");

            // What Open Drift View compares: the deployment against the
            // server, on the live schema's diagram.
            const drift = await msm.compareSchema(compareOptions(
                { kind: "connection", connection: "", schema: "notes" },
                { kind: "deployment" }, connectionId));
            expect(differingCount(drift)).toBe(1);
            expect(JSON.stringify(drift.diff.tables)).toContain("note");

            await release("1.0.2", "1.0.3", "label");
            const third = await msm.deploySchema({ projectPath: project,
                connectionId, version: "1.0.2", verify: false });
            expect(third.verification, third.message).toBeUndefined();
            expect(third.message).not.toContain("erif");
        }, 600_000);
    });
