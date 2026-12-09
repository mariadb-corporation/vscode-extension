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
    InputBox,
    ModalDialog,
    TextEditor,
    type WebElement,
    type WebviewView,
} from "vscode-extension-tester";

import {
    childLabels,
    CONNECTION,
    contextMenuEntries,
    discardEditors,
    driver,
    inlineAction,
    inResults,
    menuAction,
    modalUp,
    openSection,
    PanelWebviewView,
    runCommand,
    screenshot,
    SERVER_TIMEOUT,
    setEditorBody,
    SQL_EDITOR_TITLE,
    sqlEditor,
    TIMEOUT,
    treeItem,
    typeInto,
    waitFor,
    waitGone,
} from "../lib/ui";

/**
 * New <Object> from templates: Add View… on the uitest schema's Views
 * folder opens the New View form in the MariaDB panel (the name focused,
 * an empty and a taken name refused in the form), Open Editor opens msm's
 * script in a new SQL editor (the sample body selected), and running it
 * lists the view. Add Trigger… picks its table. A system schema's folders
 * have no Add. Create View from Statement… makes a view of the query at
 * the cursor of a SQL editor. A template cloned in the Object Templates
 * view, edited and saved, is offered in the form, picked again the next
 * time, and deleted. What was made is dropped again.
 */

const SCHEMA = [...CONNECTION, "uitest"];
/** The view made from msm's template, and run. */
const VIEW = "ui_view";
/** The trigger made from msm's template, and run. */
const TRIGGER = "ui_trigger";
/** The user's template, as Clone names it first. */
const OWN_TEMPLATE = "My view";

let connections: CustomTreeSection;

/**
 * @param view The panel, switched to.
 *
 * @returns The caption of the tab on show.
 */
const activeTabCaption = async (view: WebviewView): Promise<string> => {
    const active = await view.findWebElements(By.css(
        ".contentSelectionBar [role='tab'][aria-selected='true'] .tabCaption"));

    return active.length === 0 ? "" : (await active[0]!.getText()).trim();
};

/**
 * @param view The panel, switched to.
 *
 * @returns The captions of its form tabs.
 */
const formTabs = async (view: WebviewView): Promise<string[]> => {
    const tabs = await view.findWebElements(By.css(
        ".contentSelectionBar [role='tab']:has(.tabClose) .tabCaption"));

    return Promise.all(tabs.map(async (tab) => {
        return (await tab.getText()).trim();
    }));
};

/**
 * Waits for a form on show in the panel.
 *
 * @param view The panel, switched to.
 * @param caption Its tab's caption.
 *
 * @returns The form.
 */
const shownForm = async (view: WebviewView,
    caption: string): Promise<WebElement> => {
    return await waitFor(async () => {
        if (await activeTabCaption(view) !== caption) {
            return undefined;
        }

        return (await view.findWebElements(By.css("form.newObjectForm")))[0];
    }, `the ${caption} form`, SERVER_TIMEOUT);
};

/**
 * @param form The form.
 * @param caption A field's caption.
 *
 * @returns The field's row: its caption, control and hint.
 */
const fieldOf = async (form: WebElement,
    caption: string): Promise<WebElement> => {
    return await form.findElement(By.xpath(".//*[contains(@class, 'field')]"
        + `[span[@class='field-caption' and normalize-space()='${caption}']]`));
};

/**
 * @param form The form.
 * @param caption A field's caption.
 *
 * @returns The hint under it, or the problem shown in its place.
 */
const hintOf = async (form: WebElement, caption: string): Promise<string> => {
    return (await (await (await fieldOf(form, caption)).findElement(
        By.css(".field-hint"))).getText()).trim();
};

/**
 * Picks an option of one of the form's drop-downs.
 *
 * @param form The form.
 * @param caption The field's caption.
 * @param label The option's text.
 */
const pick = async (form: WebElement, caption: string,
    label: string): Promise<void> => {
    const select = await (await fieldOf(form, caption))
        .findElement(By.css("select"));
    await (await select.findElement(
        By.xpath(`.//option[normalize-space()='${label}']`))).click();
    await waitFor(async () => {
        return String(await driver().executeScript(
            "return arguments[0].selectedOptions[0]?.text;", select)) === label;
    }, `${label} picked as the ${caption}`);
};

/**
 * @param form The form.
 * @param caption A drop-down's caption.
 *
 * @returns The texts of its options, and the one picked.
 */
const choicesOf = async (form: WebElement,
    caption: string): Promise<{ options: string[]; picked: string }> => {
    const select = await (await fieldOf(form, caption))
        .findElement(By.css("select"));
    const options = await Promise.all((await select.findElements(
        By.css("option"))).map(async (option) => {
        return (await option.getText()).trim();
    }));

    return {
        options,
        picked: String(await driver().executeScript(
            "return arguments[0].selectedOptions[0]?.text;", select)),
    };
};

/**
 * @param form The form.
 *
 * @returns Its name field.
 */
const nameInput = async (form: WebElement): Promise<WebElement> => {
    return await form.findElement(By.css("input[type='text']"));
};

/**
 * Presses the form's Open Editor.
 *
 * @param form The form.
 */
const openEditor = async (form: WebElement): Promise<void> => {
    await (await form.findElement(
        By.xpath(".//button[normalize-space()='Open Editor']"))).click();
};

/** @returns The titles of the editors open now. */
const openTitles = async (): Promise<string[]> => {
    return await new EditorView().getOpenEditorTitles();
};

/**
 * Waits for the SQL editor Open Editor opens, and reads it: what is
 * selected first, as ExTester's `getText` selects everything to copy it.
 *
 * @param before The titles of the editors open before it.
 *
 * @returns The editor, its text and the text selected in it.
 */
const openedScript = async (before: readonly string[]): Promise<{
    editor: TextEditor; text: string; selected: string;
}> => {
    // Counted: VS Code titles an unsaved file by its first line, the
    // connection's header, which every SQL editor of it starts with.
    const sqlEditors = (titles: readonly string[]): number => {
        return titles.filter((title) => {
            return title.includes(SQL_EDITOR_TITLE);
        }).length;
    };
    const editor = await waitFor(async () => {
        const title = await (await new EditorView().getActiveTab())
            ?.getTitle();

        return title?.includes(SQL_EDITOR_TITLE) === true
            && sqlEditors(await openTitles()) > sqlEditors(before)
            ? new TextEditor() : undefined;
    }, "the new script's editor", SERVER_TIMEOUT);
    const selected = await editor.getSelectedText();

    return { editor, text: await editor.getText(), selected };
};

/**
 * Waits for the focus to be in a form's name, as the form opens; fails
 * saying what has it instead. Read in the panel as it is: opening its tab
 * again, as `inResults` does, would move the focus.
 *
 * @param caption The form's tab caption.
 */
const focusedOnName = async (caption: string): Promise<void> => {
    const view = new PanelWebviewView();
    await view.switchToFrame();
    let focused = "";
    try {
        await shownForm(view, caption);
        await waitFor(async () => {
            focused = String(await driver().executeScript(
                "const e = document.activeElement;"
                + "return (e ? e.tagName + '.' + (e.getAttribute('type') ?? '')"
                + " : 'nothing') + (document.hasFocus() ? '' : ', unfocused');"));

            return focused === "INPUT.text";
        }, "the focus in the name");
    } catch (error) {
        throw new Error(`${String(error)}; the focus is in ${focused}`);
    } finally {
        await view.switchBack();
    }
};

/**
 * Opens a folder's New <Kind> form with its inline Add, the panel's frame
 * switched to for `work`.
 *
 * @param folder The folder's label, under the uitest schema.
 * @param kind What it adds, as its Add says it.
 * @param work What to do with the form.
 *
 * @returns The titles of the editors open before.
 */
const addFrom = async (folder: string, kind: string,
    work: (form: WebElement, view: WebviewView) => Promise<void>,
): Promise<string[]> => {
    // Those of the tests before: tabs scrolled out of sight are not read.
    await discardEditors();
    const before = await openTitles();
    connections = await openSection("Connections");
    await inlineAction(await treeItem(connections, [...SCHEMA, folder]),
        `Add ${kind}…`);
    await focusedOnName(`New ${kind}`);
    await inResults(async (view) => {
        await work(await shownForm(view, `New ${kind}`), view);
    });

    return before;
};

/**
 * Runs the active SQL editor's script and waits for its object's row.
 *
 * @param folder The folder it is listed in.
 * @param name The object.
 */
const runAndList = async (folder: string, name: string): Promise<void> => {
    await runCommand("MariaDB: Run SQL Script");
    // No Refresh: a CREATE redraws the connection's rows.
    await waitFor(async () => {
        return (await childLabels(connections, [...SCHEMA, folder]))
            .includes(name);
    }, `${name} under ${folder}`, SERVER_TIMEOUT);
};

describe("New schema objects from templates", () => {
    before(async () => {
        connections = await openSection("Connections");
        await new EditorView().closeAllEditors();
    });

    it("adds a view from the Views folder, refusing names first",
        async () => {
            const before = await addFrom("Views", "View", async (form) => {
                assert.match(await hintOf(form, "View Name"),
                    /Tables, views and sequences share their names/u);
                assert.match(await (await fieldOf(form, "Schema")).getText(),
                    /uitest/u);

                await openEditor(form);
                await waitFor(async () => {
                    return await hintOf(form, "View Name")
                        === "The view needs a name.";
                }, "the empty name refused");

                // A table's name: tables and views share one namespace.
                await typeInto(await nameInput(form), "city");
                await openEditor(form);
                await waitFor(async () => {
                    const error = await form.findElements(
                        By.css(".formError"));

                    return error.length > 0 && await error[0]!.getText()
                        === "Schema uitest already has a table, view or "
                        + "sequence named city.";
                }, "the taken name refused", SERVER_TIMEOUT);
                await screenshot("13-object-scripts-taken");

                await typeInto(await nameInput(form), VIEW);
                await openEditor(form);
            });

            const script = await openedScript(before);
            assert.ok(script.text.includes(
                `CREATE OR REPLACE VIEW \`uitest\`.\`${VIEW}\` AS\n`
                + "SELECT 1;"), script.text);
            // The sample body selected: typing replaces it.
            assert.equal(script.selected, "SELECT 1");
            // The form went with its editor.
            await inResults(async (view) => {
                await waitFor(async () => {
                    return (await formTabs(view)).length === 0;
                }, "the form's tab to close");
            });

            await runAndList("Views", VIEW);
        });

    it("adds a trigger on the table it picks", async () => {
        const before = await addFrom("Triggers", "Trigger", async (form) => {
            const tables = await choicesOf(form, "Table");
            assert.deepEqual(tables.options, ["city", "country"]);
            await pick(form, "Table", "country");
            await typeInto(await nameInput(form), TRIGGER);
            await openEditor(form);
        });

        const script = await openedScript(before);
        assert.ok(script.text.includes(
            "BEFORE INSERT ON `uitest`.`country`"), script.text);
        await runAndList("Triggers", TRIGGER);
    });

    it("offers no Add in a system schema", async () => {
        connections = await openSection("Connections");
        assert.ok((await contextMenuEntries(await treeItem(connections,
            [...SCHEMA, "Views"]))).includes("Add View…"));
        assert.ok(!(await contextMenuEntries(await treeItem(connections,
            [...CONNECTION, "mysql", "Views"]))).includes("Add View…"));
        // Tables are the table editor's.
        assert.ok(!(await contextMenuEntries(await treeItem(connections,
            [...SCHEMA, "Tables"]))).some((entry) => {
            return entry.startsWith("Add ");
        }));
    });

    it("makes a view of the statement at an editor's cursor", async () => {
        await discardEditors();
        connections = await openSection("Connections");
        const editor = await sqlEditor(connections, CONNECTION,
            "SELECT 2 AS two;\n\nSELECT id, name FROM uitest.city;");
        await editor.moveCursor(4, 10);
        const before = await openTitles();
        await runCommand("MariaDB: Create View from Statement…");

        await inResults(async (view) => {
            const form = await shownForm(view, "New View from Statement");
            assert.match(await (await fieldOf(form, "Statement")).getText(),
                /SELECT id, name FROM uitest\.city/u);
            // The user schemas only.
            const schemas = await choicesOf(form, "Schema");
            assert.ok(schemas.options.includes("uitest"));
            assert.ok(!schemas.options.includes("mysql"));
            await pick(form, "Schema", "uitest");
            await typeInto(await nameInput(form), "ui_city_view");
            await openEditor(form);
        });

        const script = await openedScript(before);
        assert.ok(script.text.includes(
            "CREATE OR REPLACE VIEW `uitest`.`ui_city_view` AS\n"
            + "SELECT id, name FROM uitest.city;"), script.text);
        await discardEditors();
    });

    it("offers a template cloned in the Object Templates view",
        async () => {
            const templates = await openSection("Object Templates");
            assert.deepEqual(await childLabels(templates, ["Views"]),
                ["Default"]);
            await inlineAction(await treeItem(templates,
                ["Views", "Default"]), "Clone Template…");
            // Its first free name, taken as it is.
            const input = await InputBox.create(TIMEOUT);
            await waitFor(async () => {
                return await input.getText() === OWN_TEMPLATE;
            }, `${OWN_TEMPLATE} proposed`);
            await input.confirm();
            const file = `${OWN_TEMPLATE}.sql`;
            const editor = await waitFor(async () => {
                const title = await (await new EditorView().getActiveTab())
                    ?.getTitle();

                return title === file ? new TextEditor() : undefined;
            }, `the template ${file}`);
            assert.match(await editor.getText(), /\$\{cursor\}/u);
            await editor.setText("CREATE OR REPLACE VIEW `${schema}`."
                + "`${name}` AS\n${cursor}SELECT 2 AS two${cursor_end};\n");
            await editor.save();
            await waitFor(async () => {
                return !await editor.isDirty();
            }, "the template saved");
            await new EditorView().closeEditor(file);
            assert.deepEqual(await childLabels(templates, ["Views"]),
                ["Default", OWN_TEMPLATE]);

            const before = await addFrom("Views", "View", async (form) => {
                await pick(form, "Template", OWN_TEMPLATE);
                await typeInto(await nameInput(form), "ui_own_view");
                await openEditor(form);
            });
            const script = await openedScript(before);
            assert.ok(script.text.includes(
                "CREATE OR REPLACE VIEW `uitest`.`ui_own_view` AS\n"
                + "SELECT 2 AS two;"), script.text);
            assert.equal(script.selected, "SELECT 2 AS two");
            await discardEditors();

            // The last one picked comes first the next time.
            await addFrom("Views", "View", async (form) => {
                assert.equal((await choicesOf(form, "Template")).picked,
                    OWN_TEMPLATE);
                await (await form.findElement(By.xpath(
                    ".//button[normalize-space()='Cancel']"))).click();
            });
            await inResults(async (view) => {
                await waitFor(async () => {
                    return (await formTabs(view)).length === 0;
                }, "the cancelled form's tab to close");
            });
        });

    it("deletes the template", async () => {
        const templates = await openSection("Object Templates");
        await menuAction(templates, ["Views", OWN_TEMPLATE],
            ["Delete Template…"], modalUp, "a confirmation");
        // A question without detail, which ExTester's getMessage misses.
        const dialog = new ModalDialog();
        assert.match(await dialog.getText(), new RegExp(OWN_TEMPLATE, "u"));
        await dialog.pushButton("Delete");
        await waitGone(templates, ["Views", OWN_TEMPLATE]);
    });

    it("drops what was made", async () => {
        connections = await openSection("Connections");
        const editor = await sqlEditor(connections, CONNECTION, "");
        await setEditorBody(editor, `DROP TRIGGER uitest.${TRIGGER};\n`
            + `DROP VIEW uitest.${VIEW};`);
        await runCommand("MariaDB: Run SQL Script");
        await waitGone(connections, [...SCHEMA, "Views", VIEW]);
        await waitGone(connections, [...SCHEMA, "Triggers", TRIGGER]);
        await discardEditors();
        await runCommand("View: Close All Editors");
    });
});
