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

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import type {
    IConnectionNode,
    IObjectNode,
} from "../../tree/connectionsModel.js";
import {
    CONNECTION_COLOR_SCHEME,
    ConnectionColorDecorations,
} from "../../tree/connectionColors.js";
import {
    DIAGRAM_CLICK_COMMAND,
    FolderTreeItem,
    connectionIconFor,
    createTreeItem,
    type IconResolver,
} from "../../tree/treeItems.js";
import {
    FileDecoration,
    ThemeColor,
    ThemeIcon,
    TreeItemCollapsibleState,
    Uri,
} from "../mocks/vscode.js";

/** The extension's own folder, where `images/` is. */
const EXTENSION_ROOT = join(
    dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Resolves an icon name to a recognisable pair of paths. */
const resolveIcon: IconResolver = (name: string) => {
    return {
        light: Uri.file(`/ext/images/light/${name}`),
        dark: Uri.file(`/ext/images/dark/${name}`),
    } as never;
};

/**
 * @param overrides The fields that differ from a plain closed connection.
 *
 * @returns A connection node.
 */
const connection = (
    overrides: Partial<IConnectionNode> = {},
): IConnectionNode => {
    return {
        kind: "connection",
        uri: "dba@localhost:3310",
        connected: false,
        isDefault: false,
        connectionKind: "gui",
        expandable: false,
        ...overrides,
    };
};

describe("createTreeItem for a connection", () => {
    it("shows a URI without a scheme with the MariaDB icon", () => {
        // One stored before the scheme was kept, which means mariadb://.
        const item = createTreeItem(connection(), resolveIcon);

        expect(item.label).toBe("dba@localhost:3310");
        expect(item.iconPath).toEqual({
            light: Uri.file("/ext/images/light/connectionMariaDB.svg"),
            dark: Uri.file("/ext/images/dark/connectionMariaDB.svg"),
        });
    });

    it("picks the icon by scheme and leaves the scheme out of the label",
        () => {
            for (const [scheme, icon] of [
                ["mariadb", "connectionMariaDB.svg"],
                ["mariadb+ssh", "connectionMariaDBSSH.svg"],
                // MySQL's schemes have no pictures of their own.
                ["mysql", "connectionMariaDB.svg"],
                ["mysql+ssh", "connectionMariaDBSSH.svg"],
                ["mysqlx", "connectionMariaDB.svg"],
                ["MySQL+SSH", "connectionMariaDBSSH.svg"],
            ]) {
                const item = createTreeItem(
                    connection({ uri: `${scheme}://dba@localhost:3310` }),
                    resolveIcon,
                );

                expect(item.label).toBe("dba@localhost:3310");
                expect(item.iconPath).toEqual({
                    light: Uri.file(`/ext/images/light/${icon}`),
                    dark: Uri.file(`/ext/images/dark/${icon}`),
                });
            }
        });

    it("shows the port and schema but not the options", () => {
        const uri = "mariadb+ssh://dba@db:3310/world"
            + "?ssh-host=bastion&ssl-mode=REQUIRED";
        const item = createTreeItem(connection({ uri }), resolveIcon);

        expect(item.label).toBe("dba@db:3310/world");
        // The tooltip is where the whole of it is still to be read.
        expect(item.tooltip).toBe(uri);
    });

    it("has no twistie where the model says it has nothing to show", () => {
        expect(createTreeItem(connection(), resolveIcon).collapsibleState)
            .toBe(TreeItemCollapsibleState.None);
    });

    it("has one where the model says so, open or not", () => {
        // A closed connection is expandable where expanding it is what
        // opens it, which is the model's call and not this one's.
        for (const node of [
            connection({ connected: true, expandable: true }),
            connection({ connected: false, expandable: true }),
        ]) {
            expect(createTreeItem(node, resolveIcon).collapsibleState)
                .toBe(TreeItemCollapsibleState.Collapsed);
        }
    });

    it("carries its state in the context value, for the menus", () => {
        expect(createTreeItem(connection(), resolveIcon).contextValue)
            .toBe("mariadbConnection.disconnected.systemShown.unfiltered.notDefault");
        expect(createTreeItem(
            connection({ connected: true, isDefault: true }), resolveIcon,
        ).contextValue).toBe("mariadbConnection.connected.systemShown.unfiltered.default");
        expect(createTreeItem(
            connection({ connected: true, hidesSystemSchemas: true }),
            resolveIcon,
        ).contextValue)
            .toBe("mariadbConnection.connected.systemHidden.unfiltered.notDefault");
    });

    it("marks a connection the MCP list holds", () => {
        // The difference the checkbox makes is worth seeing at a glance:
        // every MCP client on this machine can open this one, not just the
        // extension.
        const item = createTreeItem(
            connection({ connectionKind: "mcp" }), resolveIcon);

        expect(item.description).toBe("MCP");
        expect(item.tooltip).toContain("MCP access allowed");
    });

    it("leaves one of the extension's own unmarked", () => {
        const item = createTreeItem(
            connection({ connectionKind: "gui" }), resolveIcon);

        expect(item.description).toBeUndefined();
        expect(item.tooltip).toBe("dba@localhost:3310");
    });

    it("shows both marks when a connection is MCP and the default", () => {
        const item = createTreeItem(
            connection({ connectionKind: "mcp", isDefault: true }),
            resolveIcon,
        );

        expect(item.description).toBe("MCP, default");
        expect(item.tooltip)
            .toBe("dba@localhost:3310 (MCP access allowed, default connection)");
    });

    it("keeps the list out of the context value", () => {
        // Edit and delete are handed the node itself, which carries the
        // kind; the menus need nothing of it.
        for (const connectionKind of ["mcp", "gui"] as const) {
            expect(createTreeItem(connection({ connectionKind }), resolveIcon)
                .contextValue)
                .toBe("mariadbConnection.disconnected.systemShown.unfiltered.notDefault");
        }
    });

    it("marks the default connection in the tree", () => {
        const item = createTreeItem(
            connection({ isDefault: true }), resolveIcon);

        expect(item.description).toBe("default");
        expect(item.tooltip).toContain("default connection");
        expect(item.iconPath).toEqual({
            light: Uri.file("/ext/images/light/connectionMariaDBDefault.svg"),
            dark: Uri.file("/ext/images/dark/connectionMariaDBDefault.svg"),
        });
    });

    it("gives every scheme's default its own icon", () => {
        for (const [scheme, icon] of [
            ["mariadb", "connectionMariaDBDefault.svg"],
            ["mariadb+ssh", "connectionMariaDBSSHDefault.svg"],
            ["mysql", "connectionMariaDBDefault.svg"],
            ["mysql+ssh", "connectionMariaDBSSHDefault.svg"],
            ["mysqlx", "connectionMariaDBDefault.svg"],
        ]) {
            const item = createTreeItem(connection({
                uri: `${scheme}://dba@localhost:3310`,
                isDefault: true,
            }), resolveIcon);

            expect(item.iconPath).toEqual({
                light: Uri.file(`/ext/images/light/${icon}`),
                dark: Uri.file(`/ext/images/dark/${icon}`),
            });
        }
    });

    it("ships every icon a connection can be shown with", () => {
        const schemes = ["mariadb", "mariadb+ssh", "mysql", "mysql+ssh",
            "mysqlx", "unknown"];
        for (const scheme of schemes) {
            for (const isDefault of [false, true]) {
                for (const open of [false, true]) {
                    const file = connectionIconFor(
                        `${scheme}://dba@h`, isDefault, open);
                    for (const theme of ["light", "dark"]) {
                        expect(existsSync(join(EXTENSION_ROOT, "images",
                            theme, file)), `${theme}/${file}`).toBe(true);
                    }
                }
            }
        }
    });

    it("shows an open connection with the open variant", () => {
        for (const [uri, isDefault, icon] of [
            ["mariadb://dba@h", false, "connectionMariaDBOpen.svg"],
            ["mariadb://dba@h", true, "connectionMariaDBDefaultOpen.svg"],
            ["mariadb+ssh://dba@h", false, "connectionMariaDBSSHOpen.svg"],
            ["mysql+ssh://dba@h", true,
                "connectionMariaDBSSHDefaultOpen.svg"],
        ] as const) {
            const item = createTreeItem(connection({
                uri, isDefault, connected: true, expandable: true,
            }), resolveIcon);

            expect(item.iconPath).toEqual({
                light: Uri.file(`/ext/images/light/${icon}`),
                dark: Uri.file(`/ext/images/dark/${icon}`),
            });
        }
    });

    it("leaves a non-default connection undecorated", () => {
        expect(createTreeItem(connection(), resolveIcon).description)
            .toBeUndefined();
    });
});

describe("a connection's caption and color", () => {
    it("shows the caption as the label and the address beside it", () => {
        const item = createTreeItem(connection({
            uri: "mariadb://dba@localhost:3310?ssl-mode=REQUIRED",
            caption: "Shop",
            connectionKind: "mcp",
            isDefault: true,
        }), resolveIcon);

        expect(item.label).toBe("Shop");
        expect(item.description).toBe("dba@localhost:3310 · MCP, default");
        expect(item.tooltip).toBe("Shop\nmariadb://dba@localhost:3310"
            + "?ssl-mode=REQUIRED (MCP access allowed, default connection)");
    });

    it("carries its color to the decorations, and no color none", () => {
        const plain = createTreeItem(connection(), resolveIcon);
        const colored = createTreeItem(
            connection({ color: "green" }), resolveIcon);

        expect(plain.resourceUri).toBeUndefined();
        const decoration = new ConnectionColorDecorations()
            .provideFileDecoration(colored.resourceUri as never);
        expect(decoration).toEqual(
            new FileDecoration("●", undefined, new ThemeColor("charts.green")));
    });

    it("decorates nothing but a known color of its own scheme", () => {
        const decorations = new ConnectionColorDecorations();

        expect(decorations.provideFileDecoration(
            Uri.file("/green/gui") as never)).toBeUndefined();
        expect(decorations.provideFileDecoration(Uri.from({
            scheme: CONNECTION_COLOR_SCHEME, path: "/teal/gui",
        }) as never)).toBeUndefined();
    });
});

describe("createTreeItem for a schema", () => {
    it("leaves a user schema undecorated, it being nearly every row", () => {
        const item = createTreeItem({
            kind: "schema",
            uri: "dba@h",
            schema: "world",
            schemaType: "User Schema",
            comment: "the sample",
        }, resolveIcon);

        expect(item.label).toBe("world");
        expect(item.description).toBeUndefined();
        // The type is still there to be read, just not down the tree.
        expect(item.tooltip).toBe("the sample");
        expect(item.contextValue).toBe("mariadbSchema");
        expect(item.collapsibleState)
            .toBe(TreeItemCollapsibleState.Collapsed);
    });

    it("marks the current schema with its own icon and context value", () => {
        const item = createTreeItem({
            kind: "schema",
            uri: "dba@h",
            schema: "world",
            schemaType: "User Schema",
            comment: "",
            current: true,
        }, resolveIcon);

        expect(item.contextValue).toBe("mariadbSchema.current");
        expect((item.iconPath as { light: { path: string } }).light.path)
            .toContain("schemaCurrent.svg");
        expect(item.tooltip).toContain("The current schema");
    });

    it.each([
        "System Schema",
        "System Information Schema",
    ])("says of %s what it is", (schemaType) => {
        const item = createTreeItem({
            kind: "schema",
            uri: "dba@h",
            schema: "mysql",
            schemaType,
            comment: "",
        }, resolveIcon);

        expect(item.description).toBe(schemaType);
        expect(item.tooltip).toBe(`mysql (${schemaType})`);
        // Kept from the schema editor.
        expect(item.contextValue).toBe("mariadbSchema.system");
    });

    it("marks a current system schema as both", () => {
        const item = createTreeItem({
            kind: "schema",
            uri: "dba@h",
            schema: "mysql",
            schemaType: "System Schema",
            comment: "",
            current: true,
        }, resolveIcon);

        expect(item.contextValue).toBe("mariadbSchema.current.system");
    });
});

describe("createTreeItem for an object group", () => {
    it.each([
        ["table", "Tables", "schemaTables.svg"],
        ["view", "Views", "schemaViews.svg"],
        ["function", "Functions", "schemaFunctions.svg"],
        ["procedure", "Procedures", "schemaProcedures.svg"],
        ["trigger", "Triggers", "schemaTableTriggers.svg"],
        ["event", "Events", "schemaEvents.svg"],
    ] as const)("shows %s as %s", (objectType, label, icon) => {
        const item = createTreeItem({
            kind: "objectGroup",
            uri: "dba@h",
            schema: "world",
            objectType,
        }, resolveIcon);

        expect(item.label).toBe(label);
        expect(item.contextValue).toBe(`mariadbObjectGroup.${objectType}`);
        expect(item.iconPath).toEqual({
            light: Uri.file(`/ext/images/light/${icon}`),
            dark: Uri.file(`/ext/images/dark/${icon}`),
        });
    });

    it("draws sequences with an icon of their own", () => {
        const item = createTreeItem({
            kind: "objectGroup",
            uri: "dba@h",
            schema: "world",
            objectType: "sequence",
        }, resolveIcon);

        expect(String((item.iconPath as { light: Uri }).light.path))
            .toBe("/ext/images/light/schemaSequence.svg");
    });
});

describe("createTreeItem for an object", () => {
    const object = (overrides: Partial<IObjectNode> = {}): IObjectNode => {
        return {
            kind: "object",
            uri: "dba@h",
            schema: "world",
            objectType: "table",
            name: "city",
            ...overrides,
        };
    };

    it("is a leaf", () => {
        expect(createTreeItem(object(), resolveIcon).collapsibleState)
            .toBe(TreeItemCollapsibleState.None);
    });

    it("shows the object name with its type's icon", () => {
        const item = createTreeItem(object(), resolveIcon);

        expect(item.label).toBe("city");
        expect(item.contextValue).toBe("mariadbObject.table");
        expect(item.iconPath).toEqual({
            light: Uri.file("/ext/images/light/schemaTable.svg"),
            dark: Uri.file("/ext/images/dark/schemaTable.svg"),
        });
    });

    it("shows a comment as the tooltip", () => {
        expect(createTreeItem(object({ comment: "Cities" }), resolveIcon)
            .tooltip).toBe("Cities");
        expect(createTreeItem(object({ comment: "" }), resolveIcon).tooltip)
            .toBeUndefined();
    });
});

describe("createTreeItem for a connection's status", () => {
    const parent = connection({ connected: false, expandable: true });

    it("spins while the connection opens", () => {
        const item = createTreeItem({
            kind: "connectionStatus",
            uri: parent.uri,
            parent,
            state: "connecting",
        }, resolveIcon);

        expect(item.label).toBe("Connecting...");
        expect(item.iconPath).toEqual(new ThemeIcon("loading~spin"));
        expect(item.collapsibleState).toBe(TreeItemCollapsibleState.None);
        expect(item.contextValue).toBe("mariadbConnectionStatus.connecting");
    });

    it("shows the reason's first line with the error icon", () => {
        const item = createTreeItem({
            kind: "connectionStatus",
            uri: parent.uri,
            parent,
            state: "failed",
            message: "  Access denied for user 'dba'  \nat line 2",
        }, resolveIcon);

        expect(item.label).toBe("Access denied for user 'dba'");
        expect(item.tooltip)
            .toBe("  Access denied for user 'dba'  \nat line 2");
        expect(item.iconPath).toEqual(
            new ThemeIcon("error", new ThemeColor("errorForeground")));
        // What puts the Retry button beside it.
        expect(item.contextValue).toBe("mariadbConnectionStatus.failed");
    });
});

describe("createTreeItem for a folder", () => {
    it("shows its name, open, with the folder icon", () => {
        const item = createTreeItem({
            kind: "folder", path: "/Sandboxes/note_app", name: "note_app",
            empty: false,
        }, resolveIcon);

        expect(item.label).toBe("note_app");
        expect(item.tooltip).toBe("/Sandboxes/note_app");
        expect(item.iconPath).toEqual(new ThemeIcon("folder-opened"));
        expect(item.collapsibleState).toBe(TreeItemCollapsibleState.Expanded);
        expect(item.contextValue).toBe("mariadbFolder");
        // Unique, so VS Code tells folders apart by it across refreshes.
        expect(item.id).toBe("folder:/Sandboxes/note_app");
    });

    it("shows a closed folder closed", () => {
        const item = new FolderTreeItem({
            kind: "folder", path: "/Sandboxes", name: "Sandboxes", empty: false,
        }, false);

        expect(item.iconPath).toEqual(new ThemeIcon("folder"));
        expect(item.collapsibleState)
            .toBe(TreeItemCollapsibleState.Collapsed);
    });

    it("draws a colored folder in its color, as a connection is", () => {
        const plain = new FolderTreeItem({
            kind: "folder", path: "/Work", name: "Work", empty: false,
        });
        const colored = new FolderTreeItem({
            kind: "folder", path: "/Work", name: "Work", empty: false,
        }, true, "green");

        expect(plain.resourceUri).toBeUndefined();
        expect(new ConnectionColorDecorations()
            .provideFileDecoration(colored.resourceUri as never))
            .toEqual(new FileDecoration("●", undefined,
                new ThemeColor("charts.green")));
    });

    it("says it is empty, which is what offers Remove Folder", () => {
        const item = createTreeItem({
            kind: "folder", path: "/New", name: "New", empty: true,
        }, resolveIcon);

        expect(item.contextValue).toBe("mariadbFolder.empty");
    });
});

describe("the diagram rows", () => {
    it("shows a schema's Diagrams folder, expandable", () => {
        const item = createTreeItem({
            kind: "diagrams", uri: "dba@localhost:3310", schema: "world",
        }, resolveIcon);

        expect(item.label).toBe("Diagrams");
        expect(item.contextValue).toBe("mariadbDiagrams");
        expect(item.collapsibleState)
            .toBe(TreeItemCollapsibleState.Collapsed);
    });

    it("shows a diagram, which reports every click to tell a double one",
        () => {
            const node = {
                kind: "diagram" as const, uri: "dba@localhost:3310",
                schema: "world", name: "MRS",
            };
            const item = createTreeItem(node, resolveIcon);

            expect(item.label).toBe("MRS");
            expect(item.contextValue).toBe("mariadbDiagram");
            expect(item.collapsibleState)
                .toBe(TreeItemCollapsibleState.None);
            expect(item.command).toMatchObject({
                command: DIAGRAM_CLICK_COMMAND,
                arguments: [node],
            });
        });
});

describe("createTreeItem for a filtered row", () => {
    it("says a connection's filter with a magnifying glass", () => {
        const item = createTreeItem(connection({
            connected: true,
            isDefault: true,
        }), resolveIcon, "sales");

        expect(item.description).toBe("default · \u{1F50D} sales*");
        expect(item.tooltip).toContain("only names starting with 'sales'");
        // The default stays last: the menus anchor on it.
        expect(item.contextValue)
            .toBe("mariadbConnection.connected.systemShown.filtered.default");
    });

    it("says an object folder's filter, and only then marks it", () => {
        const group = {
            kind: "objectGroup",
            uri: "dba@h",
            schema: "world",
            objectType: "table",
        } as const;

        const filtered = createTreeItem(group, resolveIcon, "ci");
        expect(filtered.description).toBe("\u{1F50D} ci*");
        expect(filtered.contextValue).toBe("mariadbObjectGroup.table.filtered");

        const plain = createTreeItem(group, resolveIcon);
        expect(plain.description).toBeUndefined();
        expect(plain.contextValue).toBe("mariadbObjectGroup.table");
    });

    it("marks an object folder of a system schema, before its filter", () => {
        const group = {
            kind: "objectGroup",
            uri: "dba@h",
            schema: "mysql",
            objectType: "view",
            system: true,
        } as const;

        expect(createTreeItem(group, resolveIcon).contextValue)
            .toBe("mariadbObjectGroup.view.system");
        expect(createTreeItem(group, resolveIcon, "ci").contextValue)
            .toBe("mariadbObjectGroup.view.system.filtered");
    });
});

describe("createTreeItem for a No Matches row", () => {
    const group = {
        kind: "objectGroup",
        uri: "dba@h",
        schema: "world",
        objectType: "view",
    } as const;

    it("says what nothing starts with, and asks again on a click", () => {
        const node = {
            kind: "noMatches",
            uri: "dba@h",
            parent: group,
            filter: "ci",
        } as const;
        const item = createTreeItem(node, resolveIcon);

        expect(item.label).toBe("No views start with 'ci'");
        expect(item.iconPath).toMatchObject({ id: "search-stop" });
        // Clear Filter sits beside it.
        expect(item.contextValue).toBe("mariadbNoMatches");
        expect(item.command).toMatchObject({
            command: "mariadb.filterRows",
            arguments: [node],
        });
    });

    it("names schemas under a connection", () => {
        const item = createTreeItem({
            kind: "noMatches",
            uri: "dba@localhost:3310",
            parent: connection({ connected: true }),
            filter: "sales",
        }, resolveIcon);

        expect(item.label).toBe("No schemas start with 'sales'");
    });
});

