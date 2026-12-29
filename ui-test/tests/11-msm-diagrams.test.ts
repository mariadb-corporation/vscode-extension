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

import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import {
    By,
    CustomTreeSection,
    EditorView,
    VSBrowser,
} from "vscode-extension-tester";

import { middleOf, moveMouse, shiftDrag } from "../lib/cdp.js";
import {
    actionRows,
    answerFileDialog,
    answerInput,
    answerModal,
    clickButton,
    CONNECTION,
    contextMenu,
    DEPLOY_TIMEOUT,
    discardEditors,
    driver,
    extensionLog,
    failOnErrorNotification,
    fieldValue,
    FrontWebView,
    hasTreeItem,
    inDialog,
    inEditorWebview,
    inputUp,
    inResults,
    isDialogOpen,
    menuAction,
    modalUp,
    openExplorerDialog,
    openSection,
    pickOption,
    pickQuick,
    runCommand,
    SANDBOX_PORT,
    screenshot,
    selectOption,
    SERVER_TIMEOUT,
    setChecked,
    sleep,
    sqlEditor,
    submitDialog,
    treeItem,
    typeInto,
    viewAction,
    waitFor,
    waitForAction,
    waitGone,
    WORKSPACE,
} from "../lib/ui.js";

/**
 * Schema diagrams of an MSM project: its snapshot made from the script,
 * a diagram made and opened, and tables placed on it from the MSM
 * Projects view, with Add to Diagram and dragged from the tree. Runs
 * after 10-msm-projects, whose project (`msm_view`, at the top level of
 * the view) it gives tables.
 */

const CONTAINER = "MariaDB Schema Management";
const VIEW = "MSM Projects";
const SCHEMA = "msm_view";
const DIAGRAM = "Main";
/**
 * @param schema A project's schema.
 *
 * @returns Its folder, named as msm names it.
 */
const projectFolder = (schema: string): string => {
    return join(WORKSPACE, "projects", `${schema}.msm.project`);
};
const PROJECT = projectFolder(SCHEMA);
/** The project's development script. */
const SCRIPT = join(PROJECT, "development", `${SCHEMA}_next.sql`);
/** The project's row: named as its schema. */
const PROJECT_ROW = SCHEMA;
/** The project's schema row, below its Diagrams row. */
const SCHEMA_ROW = [PROJECT_ROW, SCHEMA];

const TABLES = `
CREATE TABLE IF NOT EXISTS \`customer\` (
    \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
    PRIMARY KEY (\`id\`)
);

CREATE TABLE IF NOT EXISTS \`orders\` (
    \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
    \`customer_id\` INT UNSIGNED NOT NULL,
    PRIMARY KEY (\`id\`),
    CONSTRAINT \`fk_orders_customer\` FOREIGN KEY (\`customer_id\`)
        REFERENCES \`customer\` (\`id\`)
);
`;

/**
 * Starts the MCP server a coding agent runs: a shell of its own, without
 * `--gui`, through the run's `mariadb-shell` wrapper on the PATH, which
 * takes the run's configuration home. Its tools are named with `_`.
 *
 * @returns A client of it.
 */
const startAgent = async (): Promise<Client> => {
    // An agent's server reaches allowed paths only.
    execFileSync("mariadb-shell", ["--", "mcp", "setup",
        `--addPaths=${join(WORKSPACE, "projects")}`]);
    const client = new Client({ name: "ui-test-agent", version: "1.0.0" });
    await client.connect(new StdioClientTransport({
        command: "mariadb-shell",
        args: ["--", "mcp", "start-server", "--transport=stdio",
            "--toolNameSeparator=_"],
        env: process.env as Record<string, string>,
        stderr: "ignore",
    }));

    return client;
};

/**
 * Calls a tool of the agent's server on the project.
 *
 * @param agent The agent's client.
 * @param name The tool.
 * @param args Its arguments besides the project.
 */
const agentCall = async (agent: Client, name: string,
    args: Record<string, unknown>): Promise<void> => {
    const result = await agent.callTool({ name,
        arguments: { schema_project_path: PROJECT, ...args } });
    if (result.isError === true) {
        throw new Error(`${name}: ${JSON.stringify(result.content)}`);
    }
};

const view = (): Promise<CustomTreeSection> => {
    return openSection(VIEW, CONTAINER);
};

/**
 * @param project The project's folder.
 *
 * @returns Its development script and its section files.
 */
const scriptText = (project = PROJECT): string => {
    const folder = join(project, "development");

    return readdirSync(folder, { recursive: true, encoding: "utf8" })
        .filter((name) => { return name.endsWith(".sql"); })
        .map((name) => { return readFileSync(join(folder, name), "utf8"); })
        .join("\n");
};

/** @returns The saved figures' places, in the order they are written. */
const places = (): string[] => {
    return [...scriptText().matchAll(
        /"(left|top)": (-?[\d.]+)/gu)].map((match) => {
        return `${match[1]}=${match[2]}`;
    });
};

/**
 * @param table A table.
 * @param schema The project's schema, which names its folder.
 *
 * @returns Whether the project's diagram has a figure of it, as saved.
 */
const hasFigure = (table: string, schema = SCHEMA): boolean => {
    return new RegExp(`"type": "TableFigure",\\s*"name": "${table}"`, "u")
        .test(scriptText(projectFolder(schema)));
};

/**
 * Waits for a table's figure to be saved to the project: a placed figure
 * is saved a moment after the viewer settles.
 */
const waitForFigure = async (table: string, how: string): Promise<void> => {
    await waitFor(async () => { return hasFigure(table); },
        `a figure of ${table} saved to the project, placed ${how}`,
        SERVER_TIMEOUT).catch((error: unknown) => {
        throw new Error(`${String(error)}\nThe extension's log:\n`
            + extensionLog(40));
    });
};

describe("MSM schema diagrams", () => {
    before(async function () {
        if (WORKSPACE === "") {
            // Run through the msm suite, which opens the workspace.
            this.skip();
        }
        await VSBrowser.instance.waitForWorkbench();
        // Two tables in the script's Section 140, written as a user would.
        const script = readFileSync(SCRIPT, "utf8");
        const marker = /(-- CREATE TABLE statements and standard INSERTs\.\n-- #+\n)/u;
        assert.match(script, marker, "Section 140 of the script");
        writeFileSync(SCRIPT, script.replace(marker, `$1${TABLES}`));
    });

    it("makes the project's snapshot, which lists its tables", async () => {
        await menuAction(await view(), SCHEMA_ROW,
            ["Update Schema Snapshot"], async () => {
                return await hasTreeItem(await view(),
                    [...SCHEMA_ROW, "Tables", "orders"]);
            }, "the script's tables in the view");
        assert.ok(await hasTreeItem(await view(),
            [...SCHEMA_ROW, "Tables", "customer"]));
    });

    it("makes a diagram in the Diagram Setup editor and opens it", async () => {
        await menuAction(await view(), [PROJECT_ROW, "Diagrams"],
            ["New Schema Diagram..."], async () => {
                return await isDialogOpen("New Schema Diagram");
            }, "the Diagram Setup editor");
        await inEditorWebview("New Schema Diagram", "#diagram-name",
            async (setup) => {
                await typeInto(await setup.findWebElement(
                    By.css("#diagram-name")), DIAGRAM);
                await screenshot("11-diagram-setup-new");
                await clickButton(setup, "Create");
            });
        await waitFor(async () => {
            return (await new EditorView().getOpenEditorTitles())
                .includes(`${DIAGRAM} (${SCHEMA})`);
        }, "the diagram's editor", SERVER_TIMEOUT);
        await hasTreeItem(await view(), [PROJECT_ROW, "Diagrams", DIAGRAM]);
        await screenshot("11-diagram-open");
    });

    it("places a table with Add to Diagram", async () => {
        await menuAction(await view(), [...SCHEMA_ROW, "Tables", "customer"],
            ["Add to Diagram"], async () => { return hasFigure("customer"); },
            "a figure of customer saved to the project");
        await screenshot("11-add-to-diagram");
    });

    it("places a table dragged from the tree where the pointer comes back",
        async () => {
            // Electron refuses a drop from the workbench into a webview, so
            // the drag passes over the diagram and ends outside it (see
            // shiftDrag), and the diagram places the table as the pointer
            // next moves in it.
            const row = await treeItem(await view(),
                [...SCHEMA_ROW, "Tables", "orders"]);
            const editor = await driver().findElement(By.css(
                ".editor-group-container.active .editor-container"));
            const to = await middleOf(editor);
            await shiftDrag(row, to);
            await sleep(600);
            await moveMouse({ x: to.x + 10, y: to.y + 10 });
            await screenshot("11-drag-placed");
            await waitForFigure("orders", "by a drag from the tree");
        });

    it("lays the diagram out from its row's menu, once asked", async () => {
        const before = places();
        await menuAction(await view(), [PROJECT_ROW, "Diagrams", DIAGRAM],
            ["Auto Layout Schema Diagram..."], modalUp,
            "the Auto Layout confirmation");
        assert.equal(await answerModal("Auto Layout"),
            `Lay out the diagram '${DIAGRAM}' automatically?`);

        await waitForAction(/^Laid out the diagram Main of msm_view/u);
        // Both tables have new places, saved by msm.
        await waitFor(async () => {
            const after = places();

            return after.length > 0 && after.join() !== before.join();
        }, "the figures' new places saved", SERVER_TIMEOUT);
        assert.ok(hasFigure("customer") && hasFigure("orders"));
        await screenshot("11-auto-layout-row");
    });

    it("lays it out from the diagram toolbar's menu too", async () => {
        await new EditorView().openEditor(`${DIAGRAM} (${SCHEMA})`);
        const diagram = new FrontWebView();
        await diagram.switchToFrame(SERVER_TIMEOUT);
        try {
            const menu = await waitFor(async () => {
                return (await diagram.findWebElements(
                    By.css("button[aria-label='More Options']")))[0];
            }, "the toolbar's menu button");
            await menu!.click();
            const entry = await waitFor(async () => {
                return (await diagram.findWebElements(By.xpath(
                    "//*[@role='menu']//button[normalize-space()="
                    + "'Auto Layout...']")))[0];
            }, "the menu's Auto Layout entry");
            await screenshot("11-auto-layout-menu");
            await entry!.click();
        } finally {
            await diagram.switchBack();
        }
        assert.equal(await answerModal("Auto Layout"),
            `Lay out the diagram '${DIAGRAM}' automatically?`);

        // A second layout, as an action of its own.
        await inResults(async (results) => {
            await waitFor(async () => {
                return (await actionRows(results)).filter((row) => {
                    return /^Laid out the diagram Main of msm_view/u.test(row);
                }).length === 2;
            }, "a second Auto Layout action", SERVER_TIMEOUT);
        });
        await screenshot("11-auto-layout-toolbar");
    });

    it("sets the open diagram up from the toolbar's gear", async () => {
        await new EditorView().openEditor(`${DIAGRAM} (${SCHEMA})`);
        const diagram = new FrontWebView();
        await diagram.switchToFrame(SERVER_TIMEOUT);
        try {
            const gear = await waitFor(async () => {
                return (await diagram.findWebElements(
                    By.css("button[aria-label='Diagram Setup...']")))[0];
            }, "the toolbar's gear");
            await gear!.click();
        } finally {
            await diagram.switchBack();
        }
        await inEditorWebview(`Diagram Setup ${DIAGRAM}`, "#diagram-name",
            async (setup) => {
                await pickOption(setup, "paper-size", "A3");
                await pickOption(setup, "pages-vertical", "2");
                await screenshot("11-diagram-setup-edit");
                await clickButton(setup, "Apply");
            });
        // The viewer takes it as a change, and saves it as any.
        await waitFor(async () => {
            return /"paper": "A3"/u.test(scriptText());
        }, "the diagram saved on A3", SERVER_TIMEOUT);
        await screenshot("11-diagram-setup-applied");
    });

    it("follows an agent changing the project while its diagram is open",
        async () => {
            // A coding agent changes the project through msm, from a shell
            // of its own, as it does next to VS Code: the project watcher
            // shows its changes, and the open viewer, reloaded, does not
            // save its own diagram over them. The user lets agents in
            // first: msm refuses them a project without MCP access.
            const title = `Edit MSM Project - ${SCHEMA}`;
            await menuAction(await view(), [PROJECT_ROW],
                ["Edit MSM Project..."], async () => {
                    return await isDialogOpen(title);
                }, "the Edit MSM Project dialog");
            await inDialog(title, async (dialog) => {
                await setChecked(dialog, "mcpAccess", true);
                await submitDialog(dialog, "Update", SERVER_TIMEOUT,
                    "Updating the project...");
            });
            await waitForAction(/^Updated MSM project msm_view/u);
            const agent = await startAgent();
            try {
                await agentCall(agent, "msm_edit_schema_diagram", {
                    action: "edit", diagram: DIAGRAM,
                    edits: [{ op: "add_layer", name: "Sales",
                        figures: ["customer"] }] });
                await waitFor(async () => {
                    return hasTreeItem(await view(),
                        [PROJECT_ROW, "Diagrams", DIAGRAM, "Sales"]);
                }, "the agent's layer under the diagram's row",
                SERVER_TIMEOUT);
                assert.match(extensionLog(80),
                    /changed outside VS Code: the diagrams Main/u);
                // Longer than the viewer's save delay: had it saved its
                // own diagram over the agent's, the layer would be gone.
                await sleep(3000);
                assert.match(scriptText(), /"name": "Sales"/u,
                    "the agent's layer kept in the project");

                await agentCall(agent, "msm_set_schema_statements", {
                    statements: ["CREATE TABLE `invoice` (`id` INT UNSIGNED "
                        + "NOT NULL AUTO_INCREMENT, PRIMARY KEY (`id`));"] });
                await waitFor(async () => {
                    return hasTreeItem(await view(),
                        [...SCHEMA_ROW, "Tables", "invoice"]);
                }, "the agent's table under the schema's row",
                SERVER_TIMEOUT);
                await screenshot("11-agent-changes");
            } finally {
                await agent.close();
            }
        });

    it("dumps a project's REST service's client SDK, with no server",
        async () => {
            // A REST service in Section 180, written as a user would; taken
            // out again after, as Rename Schema below does not expect it.
            const marker = "-- Create a REST service, schema and endpoints\n";
            const rest = "CREATE OR REPLACE REST SERVICE /shop;\n"
                + `CREATE OR REPLACE REST SCHEMA /msm ON SERVICE /shop FROM \`${SCHEMA}\`;\n`
                + "CREATE OR REPLACE REST VIEW /customer ON SERVICE /shop "
                + `SCHEMA /msm AS \`${SCHEMA}\`.\`customer\` CLASS \`Customer\` {\n`
                + "    id: id @KEY\n};\n";
            const script = readFileSync(SCRIPT, "utf8");
            assert.ok(script.includes(marker), "Section 180 of the script");
            writeFileSync(SCRIPT, script.replace(marker, `${marker}${rest}`));
            // Written outside VS Code: the view reads it again once asked.
            const section = await view();
            await viewAction(section, "Refresh MSM Projects");
            // The REST rows are the project's, beside its schema row.
            const service = [PROJECT_ROW, "MariaDB REST Service", "/shop"];
            const target = join(WORKSPACE, "shop.mrs.sdk");
            try {
                await contextMenu(await treeItem(section, service),
                    "Dump REST Client SDK Files...");
                await answerFileDialog(target);
                await inDialog("Export MRS SDK Files for /shop", async (dialog) => {
                    // On no server: the setting's REST Daemon URL.
                    assert.equal(await fieldValue(dialog, "serviceUrl"),
                        "https://localhost:8443/shop");
                    await submitDialog(dialog, "Export", SERVER_TIMEOUT,
                        "Writing the SDK files...");
                });
                await waitForAction(/^Dumped the REST Client SDK of \/shop in the MSM project msm_view/u);
                const config = JSON.parse(readFileSync(
                    join(target, "mrs.config.json"), "utf8")) as {
                    msmProject?: { service?: string }; };
                assert.equal(config.msmProject?.service, "/shop");
                assert.ok(readdirSync(target, { recursive: true,
                    encoding: "utf8" }).some((name) => {
                    return name.endsWith(".ts") && readFileSync(
                        join(target, name), "utf8").includes("Customer");
                }), "the service's TypeScript classes");
                await screenshot("11-project-sdk");
            } finally {
                // Taken out of the script as it is now, not put back as it
                // was: the open diagram may have saved its figures into it.
                writeFileSync(SCRIPT, readFileSync(SCRIPT, "utf8")
                    .replace(`${marker}${rest}`, marker));
                await viewAction(section, "Refresh MSM Projects");
                await waitGone(section, service);
            }
        });

    describe("Rename Schema", () => {
        /** The name the schema is renamed to, and back from. */
        const RENAMED = "msm_renamed";

        /**
         * Picks Rename Schema... on a row and types a name.
         *
         * @param row The row: the project's or its schema's.
         * @param to The name typed.
         */
        const askRename = async (row: string[], to: string): Promise<void> => {
            await menuAction(await view(), row, ["Rename Schema..."],
                inputUp, "the new schema name asked");
            await answerInput(to);
        };

        /**
         * Renames the schema from a row's menu, confirming msm's plan.
         *
         * @param row The row: the project's or its schema's.
         * @param from The schema's name.
         * @param to Its new name.
         */
        const rename = async (row: string[], from: string,
            to: string): Promise<void> => {
            await askRename(row, to);
            await waitFor(modalUp, "the rename's confirmation",
                SERVER_TIMEOUT);
            assert.equal(await answerModal("Rename"),
                `Rename the schema ${from} to ${to}?`);
        };

        /**
         * Checks the project is under its schema's name everywhere: the
         * view's rows, the reopened viewer, the files on disk.
         *
         * @param schema The schema's name.
         * @param old Its name before.
         */
        const renamedTo = async (schema: string, old: string):
        Promise<void> => {
            const folder = projectFolder(schema);
            await waitFor(() => {
                return Promise.resolve(existsSync(folder)
                    && !existsSync(projectFolder(old)));
            }, `the project folder moved to ${folder}`, SERVER_TIMEOUT);
            assert.ok(existsSync(join(folder, "development",
                `${schema}_next.sql`)), "the script under the new name");
            const settings = JSON.parse(readFileSync(
                join(folder, "msm.project.json"), "utf8")) as {
                schemaName?: string;
            };
            assert.equal(settings.schemaName, schema);

            // The project's row, and its schema row, under the new name.
            await treeItem(await view(), [schema, schema], SERVER_TIMEOUT);
            // Redrawn by now: the rows shown are read once.
            const labels = await Promise.all((await (await view())
                .getVisibleItems()).map((item) => { return item.getLabel(); }));
            assert.ok(!labels.includes(old), `no row of ${old} left`);
            // The viewer, opened again on the same diagram, and the script's
            // editor on the renamed file, none left on a deleted one.
            await waitFor(async () => {
                const titles = await new EditorView().getOpenEditorTitles();

                return titles.includes(`${DIAGRAM} (${schema})`)
                    && !titles.includes(`${DIAGRAM} (${old})`)
                    && titles.includes(`${schema}_next.sql`)
                    && !titles.includes(`${old}_next.sql`);
            }, `the diagram reopened as ${DIAGRAM} (${schema}), and the `
                + `script as ${schema}_next.sql`, SERVER_TIMEOUT);
            await waitForAction(new RegExp(
                `^Renamed the schema ${old} to ${schema}`, "u"));
        };

        it("renames it from the schema row, the diagram open", async () => {
            const titles = await new EditorView().getOpenEditorTitles();
            assert.ok(titles.includes(`${DIAGRAM} (${SCHEMA})`),
                "the diagram open");
            assert.ok(titles.includes(`${SCHEMA}_next.sql`),
                "the script open, since 10-msm-projects");
            await rename(SCHEMA_ROW, SCHEMA, RENAMED);
            await renamedTo(RENAMED, SCHEMA);
            // The diagram kept its figures.
            assert.ok(hasFigure("customer", RENAMED)
                && hasFigure("orders", RENAMED));
            await screenshot("11-renamed");
        });

        it("renames it back from the project row", async () => {
            await rename([RENAMED], RENAMED, SCHEMA);
            await renamedTo(SCHEMA, RENAMED);
            assert.ok(hasFigure("customer") && hasFigure("orders"));
        });

        it("does nothing for the same name", async () => {
            await askRename(SCHEMA_ROW, SCHEMA);
            // It returns before asking msm anything: no confirmation can
            // come once the box closed.
            await waitFor(async () => { return !await inputUp(); },
                "the input box closed");
            assert.ok(!await modalUp(), "no confirmation");
            await failOnErrorNotification();
            assert.ok(existsSync(PROJECT), "the project where it was");
        });
    });

    /**
     * A diagram's diff, always on request: development against the
     * previous release, with no server; then the deployed schema against
     * the server, after a change made there by hand.
     */
    describe("Diff", () => {
        /** The version released, read from the project's information. */
        let released = "";

        /**
         * Clicks the diagram's Diff button, and waits for the Diff bar to
         * say what it found.
         *
         * @param title The diagram's editor.
         * @param pick What to compare with, where the viewer asks.
         * @param said What the bar says once compared.
         *
         * @returns The bar's text.
         */
        const showDiff = async (title: string, pick: string | undefined,
            said: RegExp): Promise<string> => {
            await new EditorView().openEditor(title);
            const diagram = new FrontWebView();
            await diagram.switchToFrame(SERVER_TIMEOUT);
            try {
                const button = await waitFor(async () => {
                    return (await diagram.findWebElements(By.xpath(
                        "//button[normalize-space()='Diff']")))[0];
                }, "the toolbar's Diff button");
                await button!.click();
            } finally {
                await diagram.switchBack();
            }
            if (pick !== undefined) {
                await pickQuick(pick);
            }
            await diagram.switchToFrame(SERVER_TIMEOUT);
            try {
                return await waitFor(async () => {
                    const bar = (await diagram.findWebElements(
                        By.css(".diffBar")))[0];
                    const text = bar === undefined ? "" : await bar.getText();

                    return said.test(text) ? text : undefined;
                }, `the Diff bar to say ${String(said)}`, SERVER_TIMEOUT);
            } finally {
                await diagram.switchBack();
            }
        };

        it("shows what changed since the previous release, with no server",
            async () => {
                const agent = await startAgent();
                try {
                    const info = await agent.callTool({
                        name: "msm_get_project",
                        arguments: { schema_project_path: PROJECT } });
                    const said = (info.content as Array<{ text?: string }>)
                        .map((part) => { return part.text ?? ""; }).join("");
                    released = /"currentDevelopmentVersion":\s*"([\d.]+)"/u
                        .exec(said)?.[1] ?? "";
                    assert.notEqual(released, "", "the development version");
                    const [major, minor, patch] = released.split(".");
                    await agentCall(agent, "msm_run_release_action", {
                        action: "prepare",
                        version: released,
                        next_version: `${major}.${minor}.`
                            + String(Number(patch) + 1) });
                    // Development moves on: a table the release lacks.
                    await agentCall(agent, "msm_set_schema_statements", {
                        statements: ["CREATE TABLE `refund` (`id` INT "
                            + "UNSIGNED NOT NULL AUTO_INCREMENT, "
                            + "PRIMARY KEY (`id`));"] });
                } finally {
                    await agent.close();
                }
                await waitFor(async () => {
                    return hasTreeItem(await view(),
                        [...SCHEMA_ROW, "Tables", "refund"]);
                }, "the new table under the schema's row", SERVER_TIMEOUT);

                const text = await showDiff(`${DIAGRAM} (${SCHEMA})`,
                    "Previous Release",
                    /objects? changed since release \d+\.\d+\.\d+/u);
                // Not on the diagram: listed in the bar.
                assert.match(text, /not on this diagram/u);
                await screenshot("11-diff-release");
            });

        it("shows a change made by hand on the deployed schema",
            async function () {
                // It deploys to the sandbox: a suite without one skips it.
                if (process.env.UI_TEST_SANDBOX === undefined) {
                    this.skip();
                }
                const agent = await startAgent();
                try {
                    await agentCall(agent, "msm_run_release_action",
                        { action: "generate_script", version: released });
                } finally {
                    await agent.close();
                }
                const title = `Deploy Schema - ${SCHEMA}`;
                await openExplorerDialog(
                    ["projects", `${SCHEMA}.msm.project`],
                    ["MariaDB Schema Management", "Deploy MSM Schema..."],
                    title);
                await inDialog(title, async (dialog) => {
                    await selectOption(dialog, "connection",
                        `root@127.0.0.1:${String(SANDBOX_PORT)}`);
                    await setChecked(dialog, "backup", false);
                    await submitDialog(dialog, "Deploy", DEPLOY_TIMEOUT,
                        "Deploying the schema...");
                });
                await waitForAction(new RegExp(`^Deployed ${SCHEMA} `, "u"),
                    DEPLOY_TIMEOUT);

                // A column added on the server, past msm.
                const connections = await openSection("Connections");
                const editor = await sqlEditor(connections, CONNECTION,
                    `ALTER TABLE \`${SCHEMA}\`.\`orders\` ADD COLUMN `
                    + "`hand_made` INT NULL;");
                await editor.moveCursor(2, 5);
                await runCommand("MariaDB: Run SQL Statement at Cursor");
                await waitForAction(/^Ran 1 statement on /u, SERVER_TIMEOUT);
                await discardEditors();

                // The deployed diagram, opened from its schema's Diagrams.
                const row = await waitFor(async () => {
                    return await hasTreeItem(connections,
                        [...CONNECTION, SCHEMA, "Diagrams", DIAGRAM])
                        ? await treeItem(connections,
                            [...CONNECTION, SCHEMA, "Diagrams", DIAGRAM])
                        : undefined;
                }, "the deployed schema's diagram", SERVER_TIMEOUT);
                // The project's diagram has the same title: closed first.
                await new EditorView().closeEditor(`${DIAGRAM} (${SCHEMA})`);
                await driver().actions().doubleClick(row!).perform();
                await waitFor(async () => {
                    return (await new EditorView().getOpenEditorTitles())
                        .includes(`${DIAGRAM} (${SCHEMA})`);
                }, "the deployed diagram's editor", SERVER_TIMEOUT);

                // Its deployment is all there is to compare with: nothing
                // asked.
                const text = await showDiff(`${DIAGRAM} (${SCHEMA})`,
                    undefined, /1 object differs on /u);
                assert.match(text, /Missing on the server/u, "the legend");
                await screenshot("11-diff-deployed");
            });
    });
});
