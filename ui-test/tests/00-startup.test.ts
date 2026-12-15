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
    ActivityBar,
    By,
    EditorView,
    VSBrowser,
} from "vscode-extension-tester";

import {
    inDialog,
    openSection,
    OVERVIEW_TITLE,
    runCommand,
    screenshot,
    VIEW_CONTAINER,
    DEPLOY_TIMEOUT,
    SERVER_TIMEOUT,
    waitFor,
    SANDBOXES_VIEW,
} from "../lib/ui";

/**
 * The extension comes up: its activity bar entry and both views, the
 * shell found on the PATH and the MCP server started, so the views say
 * there is nothing yet rather than that they are looking.
 */
describe("Startup", () => {
    before(async () => {
        await VSBrowser.instance.waitForWorkbench();
    });

    it("lays the views out for a first start", async () => {
        // package.json's initialSize weights and the collapsed visibility of
        // Tasks and Object Templates, which VS Code applies
        // only while it has no sizes of its own for the views: a new
        // profile, as every run is.
        const control = await waitFor(async () => {
            return await new ActivityBar().getViewControl(VIEW_CONTAINER);
        }, "the MariaDB activity bar entry");
        const content = (await control.openView()).getContent();
        const heights = async (): Promise<Record<string, number>> => {
            const found: Record<string, number> = {};
            for (const pane of await VSBrowser.instance.driver.findElements(
                By.css(".part.sidebar .split-view-view"))) {
                const titles = await pane.findElements(
                    By.css(".pane-header h3"));
                if (titles.length > 0) {
                    found[(await titles[0].getText()).toLowerCase()] =
                        (await pane.getRect()).height;
                }
            }

            return found;
        };
        const ROW = 22;

        const first = await waitFor(async () => {
            const found = await heights();

            return found.tasks === undefined ? undefined : found;
        }, "the MariaDB views");
        await screenshot("00-first-layout");
        // Tasks and Object Templates: their headers only.
        assert.ok(first.tasks! <= 2 * ROW, `Tasks is ${first.tasks}px`);
        assert.ok(first["object templates"]! <= 2 * ROW,
            `Object Templates is ${first["object templates"]}px`);
        // Sandboxes: room for a handful of rows, Connections the rest. The
        // weights (100 : 16) are not kept exactly, and less so the smaller
        // the screen and the more headers of collapsed views take their
        // row out of it - a MacBook Pro 14" gives about 4.8 : 1, a smaller
        // window under 3 : 1 - so the ratio asked for is well below them.
        // The sandboxes and their REST Daemons are one view.
        const sandboxes = first[SANDBOXES_VIEW.toLowerCase()]!;
        assert.ok(sandboxes >= 5 * ROW && sandboxes <= 9 * ROW,
            `${SANDBOXES_VIEW} is ${sandboxes}px`);
        assert.ok(first.connections! > 2.5 * sandboxes,
            `Connections is ${first.connections}px, ${SANDBOXES_VIEW} `
            + `${sandboxes}px`);

        // Opened, Tasks gets a few rows' worth too.
        await (await content.getSection("Tasks")).expand();
        const expanded = await waitFor(async () => {
            const found = await heights();

            return found.tasks! > 2 * ROW ? found : undefined;
        }, "the Tasks view to open");
        assert.ok(expanded.tasks! >= 4 * ROW && expanded.tasks! <= 9 * ROW,
            `Tasks is ${expanded.tasks}px`);
        await (await content.getSection("Tasks")).collapse();
    });

    it("opens the MariaDB Overview, greeting, its sections empty", async () => {
        // By its command: ui-test/settings.json turns off its opening with
        // the view, which the unit tests cover.
        await runCommand("MariaDB: Show MariaDB Overview");
        const found = await inDialog(OVERVIEW_TITLE, async (view) => {
            const text = async (locator: By): Promise<string[]> => {
                return await Promise.all((await view.findWebElements(
                    locator)).map(async (element) => {
                    return await element.getText();
                }));
            };
            // What the section of that title says: its tiles, if any.
            const message = (section: string): By => {
                return By.css(`section[aria-label='${section}'] `
                    + ".overview-message");
            };
            const connections = message("Database Connections");
            const deployments = message("Database Deployments");
            // Each listing arrives after the page is up; an empty one has
            // no tiles, only its note.
            await waitFor(async () => {
                return (await text(connections)).join("").endsWith("yet.")
                    && (await text(deployments)).join("").endsWith("yet.");
            }, "the overview's listings", SERVER_TIMEOUT);

            return {
                title: await text(By.css(".overview-title")),
                sections: await text(By.css(".overview-content-title")),
                connections: await text(connections),
                deployments: await text(deployments),
            };
        });
        await screenshot("00-overview");
        await new EditorView().closeEditor(OVERVIEW_TITLE);

        assert.deepEqual(found.title, ["MariaDB Shell\nWorkbench"]);
        assert.deepEqual(found.sections, ["Database Connections",
            "MSM Projects", "Database Deployments"]);
        // Nothing yet: no tiles, a note each; adding is in the heading.
        assert.deepEqual(found.connections, ["No connections yet."]);
        assert.deepEqual(found.deployments, ["No deployments yet."]);
    });

    it("shows the Connections view, listed and empty", async () => {
        const connections = await openSection("Connections");
        const welcome = await waitFor(async () => {
            const content = await connections.findWelcomeContent();
            const text = await content?.getTextSections();

            return text?.join(" ").includes("No MariaDB connections")
                ? text.join(" ") : undefined;
        }, "the Connections view to list its connections", DEPLOY_TIMEOUT);
        assert.match(welcome, /No MariaDB connections are configured yet/);
        await screenshot("00-connections-empty");
    });

    it("shows the Sandboxes view, listed and empty", async () => {
        const sandboxes = await openSection(SANDBOXES_VIEW);
        const welcome = await waitFor(async () => {
            const content = await sandboxes.findWelcomeContent();
            const text = await content?.getTextSections();

            return text?.join(" ").includes("A sandbox is a MariaDB server")
                ? text.join(" ") : undefined;
        }, "the Sandboxes view to list its sandboxes", SERVER_TIMEOUT);
        assert.match(welcome, /None has/);
    });
});
