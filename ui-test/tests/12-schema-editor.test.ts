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

import {
    By,
    CustomTreeSection,
    EditorView,
    type WebView,
} from "vscode-extension-tester";

import {
    childLabels,
    CONNECTION,
    contextMenuEntries,
    driver,
    hasTreeItem,
    inEditorWebview,
    inlineAction,
    isDialogOpen,
    menuAction,
    menuConfirm,
    openSection,
    OVERVIEW_TITLE,
    runCommand,
    screenshot,
    SERVER_TIMEOUT,
    treeItem,
    typeInto,
    waitFor,
    waitGone,
} from "../lib/ui";

/**
 * The schema editor: a schema added from the sandbox connection's menu
 * (the name focused, the SQL preview following the fields, Apply), edited
 * from its row's hover icon (the name fixed, an ALTER SCHEMA of what
 * changed) and from its menu (what was applied read back, Cancel); then on
 * the Database Instance page, a schema added with the + of the Schemas
 * heading - the editor under the Overview, the section listing the new
 * schema by itself - and edited from its entry's hover button. Both
 * schemas are dropped again.
 */

/** The schema made and edited from the Connections view. */
const TREE_SCHEMA = "uischema_tree";
/** The schema made and edited on the Database Instance page. */
const PAGE_SCHEMA = "uischema_page";

/** What the schema editor's page shows once it is loaded. */
const LOADED = "#schema-name";

/** What the Database Instance page shows once it is up: it has no `h1`. */
const PAGE_LOADED = "section[aria-label='Schemas']";

let connections: CustomTreeSection;

/**
 * @param view The schema editor.
 *
 * @returns The SQL its preview shows; empty where it shows none.
 */
const previewOf = async (view: WebView): Promise<string> => {
    const shown = await view.findWebElements(By.css("pre.sql"));

    return shown.length === 0 ? "" : await shown[0]!.getText();
};

/**
 * Picks an option of one of the editor's selects.
 *
 * @param view The schema editor.
 * @param id The select's id.
 * @param value The option's value.
 */
const pick = async (
    view: WebView,
    id: string,
    value: string,
): Promise<void> => {
    await (await waitFor(async () => {
        return (await view.findWebElements(By.css(
            `#${id} option[value='${value}']`)))[0];
    }, `${value} in #${id}`)).click();
    await waitFor(async () => {
        return await (await view.findWebElement(By.css(`#${id}`)))
            .getAttribute("value") === value;
    }, `#${id} to be ${value}`);
};

/**
 * Waits for the focus to be in the schema's name, as a new schema's
 * editor opens; fails saying what has it instead.
 *
 * @param view The schema editor.
 */
const focusedOnName = async (view: WebView): Promise<void> => {
    let focused = "";
    try {
        await waitFor(async () => {
            focused = String(await view.getDriver().executeScript(
                "const e = document.activeElement;"
                + "return e ? e.tagName + '#' + e.id : 'nothing';"));

            return focused === "INPUT#schema-name";
        }, "the focus in the schema's name");
    } catch (error) {
        throw new Error(`${String(error)}; the focus is in ${focused}`);
    }
};

/**
 * @param view The schema editor.
 * @param text A button's text.
 *
 * @returns The button.
 */
const button = async (view: WebView, text: string) => {
    return await view.findWebElement(
        By.xpath(`//button[normalize-space()='${text}']`));
};

/**
 * Presses a button of the editor that closes it, and waits for its tab to
 * go; fails with the editor's own message where an Apply failed instead.
 *
 * @param view The schema editor.
 * @param title Its tab title.
 * @param text The button's text.
 */
const closeWith = async (
    view: WebView,
    title: string,
    text: string,
): Promise<void> => {
    await (await button(view, text)).click();
    // Seen from outside: a webview that closed answers lookups with nothing.
    await view.switchBack();
    try {
        await waitFor(async () => {
            if (!await isDialogOpen(title)) {
                return true;
            }
            await view.switchToFrame();
            try {
                const failed = await view.findWebElements(
                    By.css(".outcome.failed"));
                if (failed.length > 0) {
                    throw new Error(`"${title}" says: `
                        + await failed[0]!.getText());
                }
            } finally {
                await view.switchBack();
            }

            return false;
        }, `the editor "${title}" to close`, SERVER_TIMEOUT);
    } finally {
        // What inEditorWebview switches back from in its turn.
        await driver().switchTo().defaultContent();
    }
};

/**
 * Opens the sandbox's Database Instance page in the Overview's tab, from
 * its row's Instance Overview, and waits for its Schemas section.
 */
const openInstancePage = async (): Promise<void> => {
    await menuAction(connections, CONNECTION, ["Instance Overview"],
        async () => { return await isDialogOpen(OVERVIEW_TITLE); },
        "the Overview's tab");
    await inEditorWebview(OVERVIEW_TITLE, PAGE_LOADED, async (view) => {
        await waitFor(async () => {
            return (await view.findWebElements(By.css(
                ".schema-icon[data-tooltip='uitest']"))).length > 0;
        }, "the Schemas section's schemas", SERVER_TIMEOUT);
    });
};

describe("The schema editor", () => {
    before(async () => {
        connections = await openSection("Connections") as CustomTreeSection;
        // An empty editor area: the editor opens in it, not in a split.
        await new EditorView().closeAllEditors();
    });

    it("adds a schema from the connection's menu, previewing its SQL",
        async () => {
            await menuAction(connections, CONNECTION, ["Add Schema…"],
                async () => { return await isDialogOpen("New Schema"); },
                "the schema editor");
            await inEditorWebview("New Schema", LOADED, async (view) => {
                // Typed at once: the name has the focus.
                await focusedOnName(view);
                assert.equal(await (await button(view, "Apply")).isEnabled(),
                    false);
                assert.equal(await previewOf(view), "");

                await driver().switchTo().activeElement()
                    .sendKeys(TREE_SCHEMA);
                await pick(view, "schema-charset", "utf8mb4");
                await pick(view, "schema-collation", "utf8mb4_bin");
                await typeInto(await view.findWebElement(
                    By.css("#schema-comment")), "Made by the UI test");
                await waitFor(async () => {
                    return await previewOf(view) === "CREATE SCHEMA "
                        + `\`${TREE_SCHEMA}\`\n    CHARACTER SET utf8mb4\n`
                        + "    COLLATE utf8mb4_bin\n"
                        + "    COMMENT 'Made by the UI test';";
                }, "the CREATE SCHEMA in the preview");
                assert.equal(await (await view.findWebElement(
                    By.css(".sql-preview .badge"))).getText(), "1 statement");
                await screenshot("12-schema-editor-new");

                await closeWith(view, "New Schema", "Apply");
            });
            // Its row shows without a refresh.
            await waitFor(async () => {
                return (await childLabels(connections, CONNECTION))
                    .includes(TREE_SCHEMA);
            }, "the new schema's row", SERVER_TIMEOUT);
        });

    it("edits the schema from its row's icon, its name fixed", async () => {
        const title = `Edit Schema ${TREE_SCHEMA}`;
        await inlineAction(await treeItem(connections,
            [...CONNECTION, TREE_SCHEMA]), "Edit Schema…");
        await inEditorWebview(title, LOADED, async (view) => {
            const name = await view.findWebElement(By.css("#schema-name"));
            assert.equal(await name.isEnabled(), false);
            assert.equal(await name.getAttribute("value"), TREE_SCHEMA);
            assert.ok((await (await view.findWebElement(
                By.css(".schema-fields"))).getText()).includes(
                "MariaDB cannot rename a schema."));
            // As the server has it.
            assert.equal(await (await view.findWebElement(
                By.css("#schema-collation"))).getAttribute("value"),
            "utf8mb4_bin");
            assert.equal(await (await view.findWebElement(
                By.css("#schema-comment"))).getAttribute("value"),
            "Made by the UI test");
            assert.equal(await (await button(view, "Apply")).isEnabled(),
                false);

            await pick(view, "schema-collation", "utf8mb4_general_ci");
            await waitFor(async () => {
                return await previewOf(view) === "ALTER SCHEMA "
                    + `\`${TREE_SCHEMA}\`\n    CHARACTER SET utf8mb4\n`
                    + "    COLLATE utf8mb4_general_ci;";
            }, "the ALTER SCHEMA in the preview");
            await screenshot("12-schema-editor-edit");

            await closeWith(view, title, "Apply");
        });
    });

    it("shows what was applied, opened from the schema's menu, and "
        + "cancels", async () => {
        const title = `Edit Schema ${TREE_SCHEMA}`;
        const path = [...CONNECTION, TREE_SCHEMA];
        assert.ok(!(await contextMenuEntries(await treeItem(connections,
            CONNECTION))).includes("Edit Schema…"));
        await menuAction(connections, path, ["Edit Schema…"],
            async () => { return await isDialogOpen(title); },
            "the schema editor");
        await inEditorWebview(title, LOADED, async (view) => {
            assert.equal(await (await view.findWebElement(
                By.css("#schema-collation"))).getAttribute("value"),
            "utf8mb4_general_ci");

            await closeWith(view, title, "Cancel");
        });
    });

    it("adds a schema on the Database Instance page, which lists it",
        async () => {
            await openInstancePage();
            await inEditorWebview(OVERVIEW_TITLE, PAGE_LOADED, async (view) => {
                const add = await view.findWebElement(By.css(
                    "section[aria-label='Schemas'] "
                    + "button[aria-label='Add Schema']"));
                // Right of the filter.
                assert.equal(await (await view.findWebElement(By.css(
                    "section[aria-label='Schemas'] "
                    + "button[aria-label='Filter the schemas'] + button")))
                    .getAttribute("aria-label"), "Add Schema");
                await add.click();
            });
            // Under the Overview, which stays in view.
            await inEditorWebview("New Schema", LOADED, async (view) => {
                await focusedOnName(view);
                await driver().switchTo().activeElement()
                    .sendKeys(PAGE_SCHEMA);
                await waitFor(async () => {
                    return await previewOf(view)
                        === `CREATE SCHEMA \`${PAGE_SCHEMA}\`;`;
                }, "the CREATE SCHEMA in the preview");
                await screenshot("12-schema-editor-under-overview");

                await closeWith(view, "New Schema", "Apply");
            });
            // Listed by itself, with no new read of the server.
            await inEditorWebview(OVERVIEW_TITLE, PAGE_LOADED, async (view) => {
                await waitFor(async () => {
                    return (await view.findWebElements(By.css(
                        `.schema-icon[data-tooltip='${PAGE_SCHEMA}']`)))
                        .length > 0;
                }, "the new schema in the Schemas section", SERVER_TIMEOUT);
            });
            assert.ok((await childLabels(connections, CONNECTION))
                .includes(PAGE_SCHEMA));
        });

    it("edits a schema from its entry's hover button on the page",
        async () => {
            const title = `Edit Schema ${PAGE_SCHEMA}`;
            await inEditorWebview(OVERVIEW_TITLE, PAGE_LOADED, async (view) => {
                const entry = await view.findWebElement(By.css(
                    `.schema-icon[data-tooltip='${PAGE_SCHEMA}']`));
                const edit = await view.findWebElement(By.css(
                    `button[aria-label='Edit Schema ${PAGE_SCHEMA}']`));
                // Shown only with the pointer on the entry.
                assert.equal(await edit.getCssValue("opacity"), "0");
                await driver().actions().move({ origin: entry }).perform();
                await waitFor(async () => {
                    return await edit.getCssValue("opacity") === "1";
                }, "the Edit Schema button to show");
                await screenshot("12-schema-entry-hover");
                await edit.click();
                // The button's own click: the schema's tab stays closed.
                assert.equal((await view.findWebElements(
                    By.css(".schema-panel"))).length, 0);
            });
            await inEditorWebview(title, LOADED, async (view) => {
                assert.equal(await (await view.findWebElement(
                    By.css("#schema-name"))).isEnabled(), false);
                await typeInto(await view.findWebElement(
                    By.css("#schema-comment")), "Edited on the page");
                await waitFor(async () => {
                    return await previewOf(view) === "ALTER SCHEMA "
                        + `\`${PAGE_SCHEMA}\`\n`
                        + "    COMMENT 'Edited on the page';";
                }, "the ALTER SCHEMA in the preview");

                await closeWith(view, title, "Apply");
            });
            await new EditorView().closeEditor(OVERVIEW_TITLE);
        });

    it("drops the schemas again", async () => {
        for (const schema of [TREE_SCHEMA, PAGE_SCHEMA]) {
            assert.match(await menuConfirm(connections,
                [...CONNECTION, schema], ["Drop Schema…"], "Drop"),
            new RegExp(schema, "u"));
            await waitGone(connections, [...CONNECTION, schema]);
        }
        assert.ok(await hasTreeItem(connections, [...CONNECTION, "uitest"]));
        // Nothing of the suite's left open for the files after it.
        await runCommand("View: Close All Editors");
    });
});
