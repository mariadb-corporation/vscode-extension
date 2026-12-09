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

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { MsmApi } from "../../mcp/msmApi.js";
import { createSdkConnector } from "../../mcp/sdkConnector.js";
import type { IMcpConnection } from "../../mcp/session.js";
import { DiagramDrafts } from "../../modeler/diagramDrafts.js";
import {
    documentOf,
    type IDiagramDocument,
} from "../../modeler/modelFormat.js";
import type { SaveState } from "../../modeler/modelerProtocol.js";
import { ProjectModelSource } from "../../modeler/modelSources.js";
import {
    AGENT_MCP_SERVER_ARGS,
    MCP_SERVER_ARGS,
} from "../../shell/constants.js";

/**
 * An agent and this extension changing one MSM project at once, each
 * through a shell of its own, as they do in VS Code: the agent's server
 * (no `--gui`) edits the diagram and the schema, the extension's
 * `ProjectModelSource` tells those changes from its own saves and refuses
 * to save over them unasked. Needs mariadb-shell-plugins #146 (the project
 * lock, diagram hashes, `base_hash`, the `edit` action).
 * Opt-in. Run with
 *
 *     MARIADB_SHELL_E2E=/path/to/mariadb-shell \
 *     MARIADB_LSP=/path/to/mariadb-lsp npx vitest run msmConcurrent.e2e
 *
 * The shells run with a configuration home of their own, whose plugins are
 * a mariadb-shell-plugins checkout (MARIADB_SHELL_PLUGINS, else the one
 * next to this repository).
 */

const shell = process.env.MARIADB_SHELL_E2E;
const lspBinary = process.env.MARIADB_LSP;

const TABLES = `
CREATE TABLE IF NOT EXISTS \`customer\` (\`customer_id\` INT PRIMARY KEY,
    \`name\` VARCHAR(40));
CREATE TABLE IF NOT EXISTS \`orders\` (\`order_id\` INT PRIMARY KEY,
    \`placed_at\` DATETIME, \`customer_id\` INT);
`;

describe.runIf(shell !== undefined && lspBinary !== undefined)(
    "an agent and the extension changing one project", () => {
        let home: string;
        let extension: IMcpConnection;
        let agent: IMcpConnection;
        let msm: MsmApi;
        let project: string;
        let source: ProjectModelSource;
        const states: SaveState[] = [];
        const asked: string[] = [];
        let keepMine = false;

        /** What a look finds where nothing changed. */
        const NOTHING = { changed: false, reload: false, stale: false,
            diagrams: [] };

        /**
         * Calls a tool on the agent's server, whose names have `_` for
         * the group's dot.
         */
        const agentCall = async (name: string,
            args: Record<string, unknown>): Promise<unknown> => {
            const result = await agent.callTool(name, {
                schema_project_path: project, ...args });
            const text = (result.content as Array<{ text?: string }>)
                .map((part) => { return part.text ?? ""; }).join("");
            if (result.isError === true) {
                throw new Error(text);
            }

            return result.structuredContent ?? text;
        };

        /** The diagram as msm has it now. */
        const stored = async (): Promise<IDiagramDocument> => {
            const rows = await msm.getSchemaDiagrams(project, "Main");
            const row = rows.find((entry) => { return entry.name === "Main"; });

            return documentOf(row!) as unknown as IDiagramDocument;
        };

        /** The diagram with a table figure moved, as the viewer sends it. */
        const moved = (document: IDiagramDocument, table: string,
            dx: number): IDiagramDocument => {
            return {
                ...document,
                figures: document.figures.map((figure) => {
                    return figure.table === table
                        ? { ...figure, left: figure.left + dx } : figure;
                }),
            };
        };

        const leftOf = (document: IDiagramDocument, table: string): number => {
            return document.figures.find((figure) => {
                return figure.table === table;
            })!.left;
        };

        /** Waits for the saves started to end. */
        const settled = async (): Promise<void> => {
            await vi.waitFor(() => {
                expect(["saved", "failed"]).toContain(states.at(-1)?.state);
            }, { timeout: 30_000 });
        };

        beforeAll(async () => {
            home = mkdtempSync(join(tmpdir(), "msm_concurrent_e2e_"));
            const plugins = join(home, "plugins");
            mkdirSync(plugins, { recursive: true });
            const repo = resolve(process.env.MARIADB_SHELL_PLUGINS
                ?? join(__dirname, "../../../..", "mariadb-shell-plugins"));
            for (const plugin of ["mcp_plugin", "rest_plugin", "msm_plugin"]) {
                symlinkSync(join(repo, plugin), join(plugins, plugin));
            }
            // The agent's server, without --gui, reaches allowed paths only,
            // as a real agent's does.
            const projects = join(home, "projects");
            mkdirSync(projects);
            execFileSync(shell!, ["--", "mcp", "setup",
                `--lspPath=${lspBinary!}`, `--addPaths=${projects}`],
            { env: { ...process.env, MARIADB_SHELL_USER_CONFIG_HOME: home } });
            const open = (args: string[]): Promise<IMcpConnection> => {
                return createSdkConnector().open({
                    command: "/usr/bin/env",
                    args: [`MARIADB_SHELL_USER_CONFIG_HOME=${home}`, shell!,
                        ...args],
                }, () => { /* the shell's log is not checked */ });
            };
            extension = await open(MCP_SERVER_ARGS);
            agent = await open(AGENT_MCP_SERVER_ARGS);
            msm = new MsmApi(extension);
            project = await msm.createProject({ schemaName: "shop",
                targetPath: projects, enforceTargetPath: true,
                copyrightHolder: "MariaDB plc", mcpAccess: true });
            const script = join(project, "development", "shop_next.sql");
            const text = readFileSync(script, "utf8");
            // Below the section's banner: the `-- ###` line that closes it.
            const banner = text.indexOf("MSM Section 140");
            const closing = text.indexOf("\n-- ###", banner);
            if (banner < 0 || closing < 0) {
                throw new Error("No MSM Section 140 banner in the script.");
            }
            const end = text.indexOf("\n", closing + 1);
            writeFileSync(script, `${text.slice(0, end)}\n${TABLES}`
                + text.slice(end));
            await msm.updateSchemaDefinition(project);
            // The agent draws the diagram, every table on it.
            await agentCall("msm_edit_schema_diagram",
                { action: "create", diagram: "Main" });

            source = new ProjectModelSource(project, {
                msmApi: () => { return Promise.resolve(msm); },
                put: () => { /* the Actions tab is not looked at */ },
                drafts: new DiagramDrafts(join(home, "drafts")),
                keepDraft: () => { return Promise.resolve(false); },
                keepChanges: (name) => {
                    asked.push(name);

                    return Promise.resolve(keepMine);
                },
                log: () => { /* not looked at */ },
            }, 0);
            source.onSaveState = (state) => { states.push(state); };
        }, 180_000);

        afterAll(async () => {
            await extension?.close();
            await agent?.close();
            rmSync(home, { recursive: true, force: true });
        });

        it("reads diagram hashes and the snapshot's in the rows and the "
            + "summary", async () => {
            const { model } = await source.read();
            expect(model.diagrams.map((diagram) => {
                return [diagram.name, diagram.figures.length];
            })).toEqual([["Main", 2]]);
            const rows = await msm.getSchemaDiagrams(project);
            expect(typeof rows.find((row) => {
                return row.name === "Main";
            })?.hash).toBe("string");
            const listing = await msm.listSchemaDiagrams(project);
            expect(typeof listing.diagrams[0]?.hash).toBe("string");
            expect(listing.schemaDefinition?.source_hash)
                .toBe(model.sourceHash);
        }, 60_000);

        it("finds nothing new in a look, nor after its own save", async () => {
            expect(await source.outsideChanges()).toEqual(NOTHING);

            source.changed(moved(await stored(), "customer", 40));
            await settled();

            expect(states.at(-1)).toEqual({ state: "saved" });
            expect(await source.outsideChanges()).toEqual(NOTHING);
        }, 60_000);

        it("finds the diagram the agent moved a figure on", async () => {
            const before = leftOf(await stored(), "orders");
            await agentCall("msm_edit_schema_diagram", { action: "edit",
                diagram: "Main",
                edits: [{ op: "move_figures", figures: ["orders"], dx: -30,
                    dy: 0 }] });

            expect(leftOf(await stored(), "orders")).toBe(before - 30);
            expect(await source.outsideChanges()).toEqual({ changed: true,
                reload: true, stale: false, diagrams: ["Main"] });
            expect(await source.outsideChanges()).toEqual(NOTHING);
        }, 60_000);

        it("does not save over the agent's change unasked, and saves over "
            + "it once the user keeps their own", async () => {
            const read = await stored();
            await agentCall("msm_edit_schema_diagram", { action: "edit",
                diagram: "Main",
                edits: [{ op: "move_figures", figures: ["orders"], dx: -10,
                    dy: 0 }] });
            const agents = leftOf(await stored(), "orders");

            // Made against the diagram before the agent's move: refused.
            source.changed(moved(read, "customer", 5));
            await settled();

            expect(asked).toEqual(["Main"]);
            expect(leftOf(await stored(), "orders")).toBe(agents);

            keepMine = true;
            await source.outsideChanges();
            await agentCall("msm_edit_schema_diagram", { action: "edit",
                diagram: "Main",
                edits: [{ op: "move_figures", figures: ["orders"], dx: -10,
                    dy: 0 }] });
            const mine = moved(read, "customer", 7);
            source.changed(mine);
            await settled();

            expect(asked).toEqual(["Main", "Main"]);
            expect(states.at(-1)).toEqual({ state: "saved" });
            expect(leftOf(await stored(), "customer"))
                .toBe(leftOf(mine, "customer"));
        }, 60_000);

        it("finds the schema the agent changed a column of", async () => {
            await source.outsideChanges();
            const listing = await msm.listSchemaDiagrams(project);
            await agentCall("msm_edit_schema", {
                base_hash: listing.schemaDefinition?.source_hash,
                edits: [{ op: "modify_column", table: "customer",
                    column: "name",
                    new_column: { name: "name", type: "VARCHAR(320)" } }] });

            expect(await source.outsideChanges()).toMatchObject({
                changed: true, reload: true, stale: false });
            const { model } = await source.read();
            expect(model.tables.find((table) => {
                return table.name === "customer";
            })?.columns.find((column) => {
                return column.name === "name";
            })?.type).toMatch(/^VARCHAR\(320\)$/iu);
        }, 60_000);
    });
