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

import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MsmApi, type IMsmSchemaEdit } from "../../mcp/msmApi.js";
import type { IMcpConnection } from "../../mcp/session.js";
import { documentOf } from "../../modeler/modelFormat.js";
import { pendingUpdateScript } from "../../msm/developmentScript.js";
import { scriptSections } from "../../msm/scriptFormat.js";
import { MCP_SERVER_ARGS } from "../../shell/constants.js";
import { splitStatements } from "../../sql/splitStatements.js";

import { addToSection140, hashOf, makeShellHome } from "./shellHome.js";

/**
 * The pending update script folded when a release is prepared: each Save
 * of the table editor is one `msm.edit_schema`, whose statements msm
 * appends to `development/<schema>_update_next.sql`; `msm.prepare_release`
 * runs them through mariadb-lsp's `fold_migration` (`edit --fold`), so a
 * column added by one Save and changed by the next is one ADD COLUMN in
 * the release, and one added and dropped again is not there at all.
 * Opt-in. Run with
 *
 *     MARIADB_SHELL_E2E=/path/to/mariadb-shell \
 *     MARIADB_LSP=/path/to/mariadb-lsp npx vitest run msmFolding.e2e
 *
 * As msmStatements.e2e, with a mariadb-shell-plugins checkout next to
 * this repository (or MARIADB_SHELL_PLUGINS). Skipped where msm's binary
 * does not fold (`lspEditOps.fold_migration`).
 */

const shell = process.env.MARIADB_SHELL_E2E;
const lspBinary = process.env.MARIADB_LSP;

const TABLES = `
CREATE TABLE IF NOT EXISTS \`note\` (\`note_id\` INT PRIMARY KEY,
    \`title\` VARCHAR(80), \`updated_at\` DATETIME);
`;

/**
 * @param file An update script, a release's or the pending one.
 *
 * @returns The body of its Section 240, the changes.
 */
const changesOf = (file: string): string => {
    const text = readFileSync(file, "utf8");
    const section = scriptSections(text).find((found) => {
        return found.id === "240";
    });
    expect(section).toBeDefined();

    return text.slice(section!.bodyStart, section!.bodyEnd);
};

/**
 * @param sql SQL text.
 *
 * @returns Its statements, whitespace collapsed.
 */
const statementsOf = (sql: string): string[] => {
    return splitStatements(sql).filter((statement) => {
        return statement.executable;
    }).map((statement) => { return statement.text.replace(/\s+/g, " "); });
};

describe.runIf(shell !== undefined && lspBinary !== undefined)(
    "the pending update script folded by a release", () => {
        let home: string;
        let connection: IMcpConnection;
        let msm: MsmApi;
        let project: string;
        let pending: string;
        let baseHash: string;
        let folds = false;

        /** One Save of the table editor. */
        const save = async (edits: IMsmSchemaEdit[]): Promise<void> => {
            baseHash = hashOf(await msm.editSchema(project, edits, baseHash));
        };

        beforeAll(async () => {
            const shellHome = makeShellHome("msm_fold_e2e_", shell!,
                lspBinary!);
            ({ home } = shellHome);
            connection = await shellHome.open(MCP_SERVER_ARGS);
            msm = new MsmApi(connection);
            project = await msm.createProject({ schemaName: "notes",
                targetPath: join(home, "projects"), enforceTargetPath: true,
                copyrightHolder: "MariaDB plc", mcpAccess: true });
            // What msm's binary does, which the project's state does not
            // change: nothing more to set up where it does not fold.
            folds = (await msm.projectInformation(project))
                .lspEditOps?.fold_migration === true;
            if (!folds) {
                return;
            }
            pending = (await pendingUpdateScript(project))!;
            addToSection140(join(project, "development", "notes_next.sql"),
                TABLES);
            await msm.updateSchemaDefinition(project);
            // A first release, so the next one has an update script.
            await msm.prepareRelease({ projectPath: project,
                version: "1.0.0", nextVersion: "1.0.1" });
            const [row] = await msm.getSchemaDiagrams(project);
            baseHash = documentOf(row!).source_hash as string;
        }, 120_000);

        afterAll(async () => {
            await connection?.close();
            rmSync(home, { recursive: true, force: true });
        });

        it("folds a column's add and change, and drops an add dropped "
            + "again", async (context) => {
            if (!folds) {
                context.skip("msm's mariadb-lsp has no fold_migration");
            }
            await save([{ op: "add_column", table: "note",
                column: { name: "description", type: "LONGTEXT" },
                after: "updated_at" }]);
            await save([{ op: "modify_column", table: "note",
                column: "description",
                new_column: { name: "description", type: "MEDIUMTEXT" } }]);
            await save([{ op: "add_column", table: "note",
                column: { name: "scratch", type: "INT" } }]);
            await save([{ op: "drop_column", table: "note",
                column: "scratch" }]);
            // Pending: as each Save wrote it.
            expect(statementsOf(changesOf(pending))).toHaveLength(4);

            const files = await msm.prepareRelease({ projectPath: project,
                version: "1.0.1", nextVersion: "1.0.2" });
            const update = files.find((file) => {
                return file.endsWith("_1.0.0_to_1.0.1.sql");
            });
            expect(update, files.join("\n")).toBeDefined();
            const changes = changesOf(update!);
            expect(statementsOf(changes).map((statement) => {
                return statement.toLowerCase();
            })).toEqual(["alter table `note` add column `description` "
                + "mediumtext after `updated_at`"]);
            // One line for the edits folded into it; none for those gone.
            expect(changes.split("\n").filter((line) => {
                return line.startsWith("-- msm.editSchema:");
            })).toEqual([expect.stringMatching(
                /^-- msm\.editSchema: folded: add_column note description .*; modify_column note description/)]);
            expect(statementsOf(changesOf(pending))).toEqual([]);
        }, 120_000);
    });
