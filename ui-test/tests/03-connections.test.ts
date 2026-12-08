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
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import {
    By,
    CustomTreeItem,
    CustomTreeSection,
    EditorView,
    TextEditor,
} from "vscode-extension-tester";

import {
    answerFileDialog,
    answerInput,
    byCaption,
    cellTexts,
    childLabels,
    clearClipboard,
    clickButton,
    clipboard,
    contextMenuEntries,
    dialogErrors,
    discardEditors,
    FILES,
    hasTreeItem,
    inDialog,
    inlineAction,
    inputUp,
    inResults,
    isDialogOpen,
    menuAction,
    menuConfirm,
    openDialog,
    OVERVIEW_TITLE,
    openSection,
    runCommand,
    SANDBOX_PASSWORD,
    SANDBOX_PORT,
    screenshot,
    SERVER_TIMEOUT,
    setFieldByCaption,
    sqlEditor,
    submitDialog,
    treeItem,
    typeInto,
    updateUserSettings,
    waitFor,
    waitGone,
} from "../lib/ui";

/**
 * The Connections view's own work: a connection added with the connection
 * editor, tested, edited, duplicated (the copy's current schema set,
 * followed and used, its system schemas hidden, a table's and a schema's
 * names and CREATE statements copied and sent to an editor, a table and a
 * schema dropped, a script loaded onto it), made the default, copied,
 * its schemas and a folder's tables listed in pages and filtered, filed in
 * a folder, opened and closed, and deleted again. It connects to
 * the sandbox the tests deployed, under a caption of its own.
 */

const CAPTION = "UI Copy";
const ADDRESS = `root@127.0.0.1:${SANDBOX_PORT}`;
const URI = `mariadb://${ADDRESS}`;
/** The duplicate of the renamed connection, its URI naming `uitest`. */
const DUPLICATE = `${CAPTION} 2 (copy)`;

let connections: CustomTreeSection;

/**
 * @param row A tree row.
 *
 * @returns The icon it is drawn with, as its CSS has it.
 */
const iconOf = async (row: CustomTreeItem): Promise<string> => {
    const icon = await row.findElement(
        By.css(".custom-view-tree-node-item-icon"));

    return await icon.getCssValue("background-image");
};

/**
 * @param schema A schema of the duplicate.
 *
 * @returns Whether its row is drawn as the current schema.
 */
const isCurrent = async (schema: string): Promise<boolean> => {
    return (await iconOf(await treeItem(connections, [DUPLICATE, schema])))
        .includes("schemaCurrent.svg");
};

/** Opens a new SQL editor on the duplicate, holding the text. */
const duplicateEditor = async (text: string): Promise<TextEditor> => {
    return await sqlEditor(connections, [DUPLICATE], text);
};

/** Runs the active editor's script and waits for a cell saying `text`. */
const runAndSee = async (text: string): Promise<void> => {
    await runCommand("MariaDB: Run SQL Script");
    await inResults(async (view) => {
        await waitFor(async () => {
            return (await cellTexts(view)).includes(text);
        }, `a cell saying ${text}`, SERVER_TIMEOUT);
    });
};

/** The schemas the paging and filter tests make, and drop again. */
const PAGED_SCHEMAS = ["uipage_a", "uipage_b", "uipage_c", "uipage_d",
    "uipage_e"];

/** The duplicate's Tables folder of `uitest`: `city` and `country`. */
const TABLES = [DUPLICATE, "uitest", "Tables"];

/**
 * @param path The labels on the way to a row.
 * @param done Whether its children are as wanted, by their labels.
 * @param what What is waited for, for the failure message.
 *
 * @returns Its children's labels, once they are.
 */
const waitForChildren = async (path: string[],
    done: (labels: string[]) => boolean, what: string): Promise<string[]> => {
    return await waitFor(async () => {
        const labels = await childLabels(connections, path);

        return done(labels) ? labels : undefined;
    }, what, SERVER_TIMEOUT);
};

/**
 * Runs Filter... from a row's inline button and answers its prompt.
 *
 * @param path The labels on the way to the row.
 * @param text What the names are to start with; empty clears it.
 *
 * @returns Nothing.
 */
const filterRow = async (path: string[], text: string): Promise<void> => {
    await inlineAction(await treeItem(connections, path), "Filter...");
    await answerInput(text);
};

/**
 * Collapses the rows above the duplicate. Its schemas, more of them for
 * the paging tests, are then on screen: VS Code draws only the rows in
 * view, and a test can only see what is drawn.
 *
 * @returns Nothing.
 */
const makeRoomForDuplicate = async (): Promise<void> => {
    for (const path of [["Sandboxes"], [`${CAPTION} 2`]]) {
        const row = await treeItem(connections, path);
        if (await row.isExpanded()) {
            await row.collapse();
        }
    }
};

/** Fills in the editor's Basic tab for the sandbox. */
const fillBasic = async (view: Parameters<Parameters<typeof inDialog>[1]>[0])
    : Promise<void> => {
    await setFieldByCaption(view, "Caption", CAPTION);
    await typeInto(await view.findWebElement(
        By.css("[aria-label='Host Name/IP']")), "127.0.0.1");
    await setFieldByCaption(view, "Port", String(SANDBOX_PORT));
    await setFieldByCaption(view, "User Name", "root");
    await clickButton(view, "Set Password");
    const password = await view.findWebElement(
        By.css("[aria-label='Password']"));
    await password.sendKeys(SANDBOX_PASSWORD);
};

describe("Connections", () => {
    before(async () => {
        connections = await openSection("Connections");
    });

    it("adds a connection with the connection editor, after a test",
        async () => {
            await runCommand("MariaDB: New Connection…");
            await inDialog("New Database Connection", async (view) => {
                await fillBasic(view);
                await clickButton(view, "Test Connection");
                await waitFor(async () => {
                    const messages = await view.findWebElements(
                        By.css(".message.ok"));

                    return messages.length > 0;
                }, "the connection test to succeed");
                await screenshot("03-connection-editor");
                await submitDialog(view, "Create");
            });
            await waitFor(async () => {
                return await hasTreeItem(connections, [CAPTION]);
            }, "the new connection's row");
            const row = await treeItem(connections, [CAPTION]);
            // The caption replaces the address, which moves beside it.
            assert.match(await row.getDescription() ?? "", /127\.0\.0\.1/);
        });

    it("refuses a connection without a host or user", async () => {
        await runCommand("MariaDB: New Connection…");
        await inDialog("New Database Connection", async (view) => {
            await clickButton(view, "Create");
            await waitFor(async () => {
                return (await view.findWebElements(
                    By.css(".message.error, .invalid"))).length > 0;
            }, "the editor to say what is missing");
            await clickButton(view, "Cancel");
        });
        await waitFor(async () => {
            return !await isDialogOpen("New Database Connection");
        }, "the editor to close");
    });

    it("renames the connection with Edit Connection", async () => {
        await openDialog(connections, [CAPTION], ["Edit Connection"],
            `Edit ${URI}`);
        await inDialog(`Edit ${URI}`, async (view) => {
            await setFieldByCaption(view, "Caption", `${CAPTION} 2`);
            await submitDialog(view, "Save");
        });
        await waitFor(async () => {
            return await hasTreeItem(connections, [`${CAPTION} 2`]);
        }, "the renamed row");
        await waitGone(connections, [CAPTION]);
    });

    it("duplicates the connection, refusing a copy left as it was",
        async () => {
            const title = `Duplicate ${URI}`;
            await openDialog(connections, [`${CAPTION} 2`],
                ["Duplicate Connection…"], title);
            await inDialog(title, async (view) => {
                assert.equal(await (await view.findWebElement(
                    byCaption("Caption"))).getAttribute("value"), DUPLICATE);
                // As copied, it would be stored over the original.
                await clickButton(view, "Create");
                const errors = await waitFor(async () => {
                    const shown = await dialogErrors(view);

                    return shown.length > 0 ? shown : undefined;
                }, "the copy to be refused");
                assert.match(errors[0], /is a connection already/);

                await setFieldByCaption(view, "Default Schema", "uitest");
                // Changed, it is no longer the one refused - and an error
                // still shown would fail the save below.
                await waitFor(async () => {
                    return (await dialogErrors(view)).length === 0;
                }, "the refusal to clear");
                // Its password is not copied.
                await clickButton(view, "Set Password");
                await (await view.findWebElement(
                    By.css("[aria-label='Password']")))
                    .sendKeys(SANDBOX_PASSWORD);
                await submitDialog(view, "Create");
            });
            await waitFor(async () => {
                return await hasTreeItem(connections, [DUPLICATE]);
            }, "the duplicate's row");
            assert.match(await (await treeItem(connections, [DUPLICATE]))
                .getDescription() ?? "", /\/uitest/);
            // The original is still there.
            assert.ok(await hasTreeItem(connections, [`${CAPTION} 2`]));
        });

    it("marks the schema the URI names as the current one", async () => {
        await waitFor(async () => {
            return await isCurrent("uitest");
        }, "uitest drawn as the current schema", SERVER_TIMEOUT);
        assert.equal(await isCurrent("mysql"), false);
        await screenshot("03-current-schema");
        // Already current: nothing to set.
        const entries = await contextMenuEntries(
            await treeItem(connections, [DUPLICATE, "uitest"]));
        assert.ok(!entries.includes("Set As Current Schema"),
            entries.join(", "));
        assert.ok(entries.includes("Drop Schema…"), entries.join(", "));
    });

    it("hides the system schemas, and shows them again", async () => {
        assert.ok((await childLabels(connections, [DUPLICATE]))
            .includes("mysql"));
        await menuAction(connections, [DUPLICATE], ["Hide System Schemas"],
            async () => {
                const labels = await childLabels(connections, [DUPLICATE]);

                return !labels.includes("mysql")
                    && !labels.includes("information_schema")
                    && labels.includes("uitest");
            }, "the system schemas to go");
        await menuAction(connections, [DUPLICATE], ["Show System Schemas"],
            async () => {
                return (await childLabels(connections, [DUPLICATE]))
                    .includes("mysql");
            }, "the system schemas back");
    });

    it("sets another current schema, which the next run is in", async () => {
        await menuAction(connections, [DUPLICATE, "mysql"],
            ["Set As Current Schema"], async () => {
                return await isCurrent("mysql") && !await isCurrent("uitest");
            }, "mysql drawn as the current schema");

        // A session opened after the pick is put into it before it runs.
        await duplicateEditor("SELECT DATABASE() AS db;");
        await runAndSee("mysql");
        await discardEditors();
    });

    it("follows a USE run in an editor", async () => {
        await duplicateEditor("USE uitest;");
        await runCommand("MariaDB: Run SQL Script");
        await waitFor(async () => {
            return await isCurrent("uitest") && !await isCurrent("mysql");
        }, "uitest drawn as the current schema again", SERVER_TIMEOUT);
        await discardEditors();
    });

    it("copies a table's and a schema's name and CREATE statement",
        async () => {
            const city = [DUPLICATE, "uitest", "Tables", "city"];
            clearClipboard();
            await menuAction(connections, city,
                ["Copy to Clipboard", "Name"], async () => {
                    return clipboard() === "city";
                }, "the table's name on the clipboard");
            await menuAction(connections, city,
                ["Copy to Clipboard", "Create Statement"], async () => {
                    return clipboard().startsWith("CREATE TABLE `city`");
                }, "the table's CREATE statement on the clipboard");
            await menuAction(connections, [DUPLICATE, "uitest"],
                ["Copy to Clipboard", "Create Statement"], async () => {
                    return /^CREATE DATABASE `uitest`/.test(clipboard());
                }, "the schema's CREATE statement on the clipboard");
        });

    it("sends a name and a CREATE statement to the SQL editor", async () => {
        const editor = await duplicateEditor("");
        const city = [DUPLICATE, "uitest", "Tables", "city"];
        await menuAction(connections, city, ["Send to SQL Editor", "Name"],
            async () => {
                return (await new TextEditor().getText()).includes("city");
            }, "the name in the editor");
        await menuAction(connections, city,
            ["Send to SQL Editor", "Create Statement"], async () => {
                return (await new TextEditor().getText())
                    .includes("CREATE TABLE `city`");
            }, "the CREATE statement in the editor");
        // Into the editor that was open, not a new one.
        assert.ok((await editor.getText()).includes("MariaDB connection"));
        await discardEditors();
    });

    it("drops a table and a schema, once the user confirmed it", async () => {
        await duplicateEditor(
            "CREATE DATABASE uidrop;\nCREATE TABLE uidrop.t (id INT);");
        await runCommand("MariaDB: Run SQL Script");
        // The CREATEs redraw the connection.
        await waitFor(async () => {
            return await hasTreeItem(connections,
                [DUPLICATE, "uidrop", "Tables", "t"]);
        }, "the table to drop", SERVER_TIMEOUT);
        await discardEditors();

        assert.match(await menuConfirm(connections,
            [DUPLICATE, "uidrop", "Tables", "t"], ["Drop Table…"], "Drop"),
        /Drop the table uidrop\.t\?/);
        await waitGone(connections, [DUPLICATE, "uidrop", "Tables", "t"]);

        // Not dropped where the user said no.
        await menuConfirm(connections, [DUPLICATE, "uidrop"],
            ["Drop Schema…"], "Cancel");
        assert.ok(await hasTreeItem(connections, [DUPLICATE, "uidrop"]));
        assert.match(await menuConfirm(connections, [DUPLICATE, "uidrop"],
            ["Drop Schema…"], "Drop"), /Drop the schema uidrop\?/);
        await waitGone(connections, [DUPLICATE, "uidrop"]);
    });

    it("loads a SQL script from disk onto the connection", async () => {
        const file = join(FILES, "uitest-load.sql");
        writeFileSync(file, "SELECT DATABASE() AS db;\n");
        await menuAction(connections, [DUPLICATE],
            ["Load SQL Script from Disk…"], inputUp, "the file dialog");
        await answerFileDialog(file);
        await waitFor(async () => {
            return await (await new EditorView().getActiveTab())
                ?.getTitle() === "uitest-load.sql";
        }, "the script's editor");
        // Run on the duplicate, the one connection whose current schema
        // is uitest.
        await runAndSee("uitest");
        await discardEditors("uitest-load.sql");
    });

    it("lists schemas in pages, and the next one on Load more", async () => {
        await makeRoomForDuplicate();
        await duplicateEditor(PAGED_SCHEMAS.map((schema) => {
            return `CREATE DATABASE ${schema};`;
        }).join("\n"));
        await runCommand("MariaDB: Run SQL Script");
        await waitFor(async () => {
            return await hasTreeItem(connections, [DUPLICATE, "uipage_e"]);
        }, "the schemas to page through", SERVER_TIMEOUT);
        await discardEditors();

        updateUserSettings({ "mariadb.connections.schemaPageSize": 2 });
        try {
            // The current schema stays on top; then the first two.
            const first = await waitForChildren([DUPLICATE], (labels) => {
                return labels.at(-1) === "Load 2 more...";
            }, "a page of two schemas and a Load more row");
            assert.ok(!first.includes("uipage_e"), first.join(", "));
            assert.ok(first.includes("uitest"), first.join(", "));
            const more = await treeItem(connections,
                [DUPLICATE, "Load 2 more..."]);
            assert.equal(await more.getDescription(), "2 shown");
            await screenshot("03-load-more");

            await more.click();
            await waitForChildren([DUPLICATE], (labels) => {
                return labels.length === first.length + 2
                    && labels.at(-1) === "Load 2 more...";
            }, "two more schemas above the Load more row");
        } finally {
            updateUserSettings(
                { "mariadb.connections.schemaPageSize": undefined });
        }
        await waitForChildren([DUPLICATE], (labels) => {
            return labels.includes("uipage_e")
                && !labels.some((label) => { return label.startsWith("Load"); });
        }, "every schema once the page size is back to 200");
    });

    it("filters the schemas, and says when nothing matches", async () => {
        await filterRow([DUPLICATE], "UIPAGE");
        await waitForChildren([DUPLICATE], (labels) => {
            return PAGED_SCHEMAS.every((schema) => {
                return labels.includes(schema);
            }) && !labels.includes("mysql") && !labels.includes("uitest");
        }, "only the uipage schemas, whatever the case");
        assert.match(await (await treeItem(connections, [DUPLICATE]))
            .getDescription() ?? "", /\u{1F50D} UIPAGE\*/u);
        await screenshot("03-filtered");

        // From the context menu, offering the filter there is.
        await menuAction(connections, [DUPLICATE], ["Filter..."], inputUp,
            "the filter prompt");
        await answerInput("nomatch");
        const noMatches = "No schemas start with 'nomatch'";
        await waitForChildren([DUPLICATE], (labels) => {
            return labels.includes(noMatches);
        }, "the No Matches row");

        await inlineAction(await treeItem(connections,
            [DUPLICATE, noMatches]), "Clear Filter");
        await waitForChildren([DUPLICATE], (labels) => {
            return labels.includes("mysql") && labels.includes("uipage_a");
        }, "every schema again");
        assert.doesNotMatch(await (await treeItem(connections, [DUPLICATE]))
            .getDescription() ?? "", /\u{1F50D}/u);
    });

    it("pages and filters a folder's tables", async () => {
        updateUserSettings({ "mariadb.connections.objectPageSize": 1 });
        try {
            await waitForChildren(TABLES, (labels) => {
                return labels.join() === "city,Load 1 more...";
            }, "one table and a Load more row");
            await (await treeItem(connections,
                [...TABLES, "Load 1 more..."])).click();
            await waitForChildren(TABLES, (labels) => {
                return labels.join() === "city,country";
            }, "both tables, and no Load more row");
        } finally {
            updateUserSettings(
                { "mariadb.connections.objectPageSize": undefined });
        }

        await filterRow(TABLES, "cou");
        await waitForChildren(TABLES, (labels) => {
            return labels.join() === "country";
        }, "only country");
        assert.equal(await (await treeItem(connections, TABLES))
            .getDescription(), "\u{1F50D} cou*");

        await filterRow(TABLES, "zz");
        await waitForChildren(TABLES, (labels) => {
            return labels.join() === "No tables start with 'zz'";
        }, "the No Matches row");
        // A click on the row asks again; emptied, the prompt clears it.
        await (await treeItem(connections,
            [...TABLES, "No tables start with 'zz'"])).click();
        await answerInput("");
        await waitForChildren(TABLES, (labels) => {
            return labels.join() === "city,country";
        }, "both tables again");
    });

    it("drops the schemas it paged through", async () => {
        await duplicateEditor(PAGED_SCHEMAS.map((schema) => {
            return `DROP DATABASE ${schema};`;
        }).join("\n"));
        await runCommand("MariaDB: Run SQL Script");
        await waitGone(connections, [DUPLICATE, "uipage_a"]);
        await discardEditors();
    });

    it("deletes the duplicate", async () => {
        await menuConfirm(connections, [DUPLICATE], ["Delete Connection"],
            "Delete");
        await waitGone(connections, [DUPLICATE]);
        assert.ok(await hasTreeItem(connections, [`${CAPTION} 2`]));
    });

    it("makes it the default connection, and clears that again", async () => {
        const path = [`${CAPTION} 2`];
        await menuAction(connections, path, ["Set as Default Connection"],
            async () => {
                return (await (await treeItem(connections, path))
                    .getDescription() ?? "").includes("default");
            }, "the default marker");
        await menuAction(connections, path, ["Clear Default Connection"],
            async () => {
                return !(await (await treeItem(connections, path))
                    .getDescription() ?? "").includes("default");
            }, "the default marker to go");
    });

    it("copies the connection's URI", async () => {
        clearClipboard();
        await menuAction(connections, [`${CAPTION} 2`],
            ["Copy Connection URI"], async () => {
                return clipboard().trim() === URI;
            }, "the URI on the clipboard");
    });

    it("files the connection in a new folder, and renames it", async () => {
        await menuAction(connections, [`${CAPTION} 2`],
            ["New Folder with Selection…"], async () => {
                return true;
            }, "the folder prompt");
        await answerInput("Team");
        await waitFor(async () => {
            return await hasTreeItem(connections, ["Team", `${CAPTION} 2`]);
        }, "the connection in the folder");

        await menuAction(connections, ["Team"], ["Rename Folder…"],
            async () => { return true; }, "the rename prompt");
        await answerInput("Crew");
        await waitFor(async () => {
            return await hasTreeItem(connections, ["Crew", `${CAPTION} 2`]);
        }, "the renamed folder");
    });

    it("opens the connection, and closes it with Disconnect", async () => {
        const path = ["Crew", `${CAPTION} 2`];
        assert.ok((await childLabels(connections, path)).includes("uitest"));
        assert.ok((await contextMenuEntries(await treeItem(connections,
            path))).includes("Disconnect"));
        await menuAction(connections, path, ["Disconnect"], async () => {
            return (await contextMenuEntries(await treeItem(connections,
                path))).includes("Connect");
        }, "the connection to close");
        // Open before, with its schemas under it: closed now, not open
        // over nothing.
        await waitFor(async () => {
            return !await (await treeItem(connections, path)).isExpanded();
        }, "the closed connection's row to collapse");
        await menuAction(connections, path, ["Connect"], async () => {
            return (await contextMenuEntries(await treeItem(connections,
                path))).includes("Disconnect");
        }, "the connection to open");
    });

    it("opens the sandbox's Database Instance page from the overview",
        async () => {
            await runCommand("MariaDB: Show MariaDB Overview");
            const found = await inDialog(OVERVIEW_TITLE, async (view) => {
                const section = "section[aria-label='Database Connections']";
                const tile = By.css(`${section} `
                    + `.overview-tile[data-tooltip='mariadb://${ADDRESS}']`);
                await waitFor(async () => {
                    return (await view.findWebElements(By.css(
                        `${section} .overview-tile`))).length > 0;
                }, "the connection tiles", SERVER_TIMEOUT);
                // The sandbox's connection is in its folder.
                if ((await view.findWebElements(tile)).length === 0) {
                    for (const folder of await view.findWebElements(By.css(
                        `${section} .overview-tile-folder`))) {
                        if ((await folder.getText()).includes("Sandboxes")) {
                            await folder.click();
                            break;
                        }
                    }
                }
                await (await waitFor(async () => {
                    return (await view.findWebElements(tile))[0];
                }, "the sandbox's tile")).click();

                const text = async (css: string): Promise<string[]> => {
                    return await Promise.all((await view.findWebElements(
                        By.css(css))).map(async (element) => {
                        return await element.getText();
                    }));
                };
                // Read once, then polled: a figure in every card, and the
                // rates once a second sample came.
                await waitFor(async () => {
                    return (await text(".instance-status-text"))
                        .includes("Running");
                }, "the server to be read", SERVER_TIMEOUT);
                await waitFor(async () => {
                    return !(await text(".status-figure-value"))
                        .includes("-");
                }, "every card's figures", SERVER_TIMEOUT);

                const page = {
                    path: await text(".overview-page-path .overview-crumb"),
                    cards: await text(".status-card-title"),
                    features: await text(".overview-subsection.minor h3"),
                    lines: (await view.findWebElements(By.css(
                        ".status-line[d^='M']"))).length,
                };
                await screenshot("03-instance-page");

                // The Schemas section lists the server's schemas; one
                // opens on a click, its tables listed at once.
                const uitest = await waitFor(async () => {
                    return (await view.findWebElements(By.css(
                        ".schema-icon[data-tooltip='uitest']")))[0];
                }, "uitest in the Schemas section", SERVER_TIMEOUT);
                await uitest.click();
                const tables = await waitFor(async () => {
                    const names = await text(".schema-panel[aria-label="
                        + "'uitest'] .schema-object-name");

                    return names.length > 0 ? names : undefined;
                }, "uitest's tables", SERVER_TIMEOUT);
                await screenshot("03-instance-schemas");

                // The User Accounts section starts collapsed, listed only
                // once expanded: the sandbox's root and MariaDB's own
                // mariadb.sys among its accounts.
                const users = "section[aria-label='User Accounts']";
                const usersToggle = await view.findWebElement(By.css(
                    `${users} .overview-subsection-toggle`));
                const usersCollapsed = await usersToggle
                    .getAttribute("aria-expanded") === "false";
                await usersToggle.click();
                const accounts = await waitFor(async () => {
                    const names = await Promise.all((await view
                        .findWebElements(By.css(`${users} .account-entry`
                            + ":not(.schema-more)"))).map(async (entry) => {
                        return await entry.getAttribute("data-tooltip");
                    }));

                    return names.length > 0 ? names : undefined;
                }, "the user accounts", SERVER_TIMEOUT);
                // Below the Schemas: scrolled up, to be in the screenshot.
                await usersToggle.getDriver().executeScript(
                    "arguments[0].scrollIntoView({ block: 'start' });",
                    await view.findWebElement(By.css(users)));
                await screenshot("03-instance-users");

                // Back home, the tile says its status is polled, and its
                // mark stops that.
                await (await view.findWebElement(By.css(
                    ".overview-page-path .overview-crumb"))).click();
                const badge = By.css(`${section} .overview-tile`
                    + `[data-tooltip='mariadb://${ADDRESS}'] `
                    + ".overview-tile-badge");
                const mark = await waitFor(async () => {
                    return (await view.findWebElements(badge))[0];
                }, "the polling mark on the sandbox's tile");
                await screenshot("03-instance-polling");
                await mark.click();
                await waitFor(async () => {
                    return (await view.findWebElements(badge)).length === 0;
                }, "the polling mark to go");

                return { ...page, tables, usersCollapsed, accounts };
            });
            await new EditorView().closeEditor(OVERVIEW_TITLE);

            assert.deepEqual(found.path, ["Overview", "Database Connections",
                "Sandboxes", `Database Instance (${ADDRESS})`]);
            assert.deepEqual(found.cards, ["CONNECTIONS", "TRAFFIC", "SQL",
                "INNODB I/O"]);
            assert.deepEqual(found.features,
                ["Server Directories", "Available Server Features"]);
            assert.ok(found.lines >= 6, `${String(found.lines)} lines drawn`);
            assert.deepEqual(found.tables, ["city", "country"]);
            assert.ok(found.usersCollapsed, "User Accounts starts collapsed");
            assert.ok(found.accounts.includes("root@localhost")
                && found.accounts.includes("mariadb.sys@localhost"),
            found.accounts.join(", "));
        });

    it("deletes the connection, then the empty folder", async () => {
        assert.match(await menuConfirm(connections, ["Crew", `${CAPTION} 2`],
            ["Delete Connection"], "Delete"), /UI Copy 2|127\.0\.0\.1/);
        await waitGone(connections, ["Crew", `${CAPTION} 2`]);
        // The folder stays, empty, until it is removed.
        await menuAction(connections, ["Crew"], ["Remove Folder"],
            async () => {
                return !await hasTreeItem(connections, ["Crew"]);
            }, "the folder to go");
        // The sandbox's own connection is untouched.
        assert.ok(await hasTreeItem(connections, ["Sandboxes", ADDRESS]));
    });
});
