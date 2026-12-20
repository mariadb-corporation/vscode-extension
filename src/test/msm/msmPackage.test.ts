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

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
    MSM_COMMANDS,
    MSM_IMPORT_COMMAND,
    MSM_LIST_COMMANDS,
} from "../../msm/msmCommands.js";
import { MRS_ADD_OBJECT_COMMANDS } from "../../mrs/mrsCommands.js";
import { MSM_NAVIGATION_COMMANDS } from "../../msm/projectNavigation.js";
import { MSM_REFERENCE_COMMANDS } from "../../msm/referenceImport.js";
import { MSM_REMOVE_REFERENCE_COMMAND } from "../../msm/referenceRemoval.js";
import {
    MSM_EXTENSION_ROWS_KEY,
    MSM_RUN_EXTENSION_COMMAND,
} from "../../msm/extensionWizard.js";
import { MSM_COMPARE_COMMANDS } from "../../msm/schemaCompare.js";
import { SHOW_GIT_DECORATIONS_SETTING } from "../../connections/settings.js";
import { MSM_FOLDER_COMMANDS } from "../../msm/msmProjectsCommands.js";
import {
    MSM_ADD_COMMANDS,
    MSM_DELETE_COMMANDS,
    MSM_TEMPLATE_COMMANDS,
} from "../../msm/schemaObjects.js";
import {
    MSM_DIAGRAM_COMMANDS,
    MSM_ROW_CLICK_COMMAND,
    MSM_SCHEMA_COMMANDS,
} from "../../tree/msmProjectsTreeProvider.js";

const EXTENSION_ROOT = join(
    dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

interface IMenuEntry {
    command?: string;
    submenu?: string;
    when?: string;
    group?: string;
}

const manifest = JSON.parse(readFileSync(
    join(EXTENSION_ROOT, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
    contributes: {
        commands: Array<{
            command: string;
            title: string;
            category?: string;
            icon?: string;
        }>;
        menus: Record<string, IMenuEntry[]>;
        submenus: Array<{ id: string; label: string }>;
        viewsWelcome: Array<{ view: string; contents: string; when?: string }>;
        views: Record<string, Array<{ id: string; initialSize?: number }>>;
        configuration: { properties: Record<string,
            { type: string; default: unknown }> };
    };
};
const { commands, menus, submenus } = manifest.contributes;

const SUBMENU = "mariadb.msm.explorer";

/** What a `when` clause says of a folder, as VS Code would judge it. */
const shownOn = (when: string, folder: string): boolean => {
    const isProject = /\.msm\.project$/u.test(folder);
    const clause = when
        .replace("explorerResourceIsFolder", "true")
        .replace("!(resourceFilename =~ /\\.msm\\.project$/)", String(!isProject))
        .replace("resourceFilename =~ /\\.msm\\.project$/", String(isProject));
    if (!/^(?:true|false)(?: && (?:true|false))*$/u.test(clause)) {
        throw new Error(`Cannot judge '${when}'.`);
    }

    return !clause.includes("false");
};

describe("the MSM side bar", () => {
    it("opens with MSM Projects on 3/5 of its height, Object Details on "
        + "2/5", () => {
        // VS Code shares a container's height out by the views' sizes.
        expect(manifest.contributes.views["mariadb-msm"].map((view) => {
            return [view.id, view.initialSize];
        })).toEqual([["mariadb.msmProjects", 60],
            ["mariadb.msmObjectDetails", 40]]);
    });
});

describe("New MSM Project from Schema", () => {
    it("is on a Connections view schema row only, not in the palette", () => {
        expect(commands).toContainEqual({ command: MSM_IMPORT_COMMAND,
            title: "New MSM Project from Schema...", category: "MariaDB" });
        expect(menus["view/item/context"].filter((entry) => {
            return entry.command === MSM_IMPORT_COMMAND;
        })).toEqual([{ command: MSM_IMPORT_COMMAND,
            when: "view == mariadb.connections"
                + " && viewItem =~ /^mariadbSchema(\\.current)?(\\.system)?$/",
            group: "6_msm@1" }]);
        expect(menus.commandPalette).toContainEqual(
            { command: MSM_IMPORT_COMMAND, when: "false" });
    });
});

describe("adding schema objects to a project", () => {
    const rowMenu = menus["view/item/context"];

    it("puts an Add on each object group row, inline and in its menu",
        () => {
            for (const [type, id] of Object.entries(MSM_ADD_COMMANDS)) {
                const when = "view == mariadb.msmProjects && viewItem == "
                    + `mariadbMsmObjectGroup.${type}`;
                expect(rowMenu.filter((entry) => {
                    return entry.command === id;
                }), id).toEqual([{ command: id, when, group: "inline@0" },
                    { command: id, when, group: "0_add@0" }]);
                expect(commands.find((entry) => {
                    return entry.command === id;
                })).toMatchObject({ icon: "$(add)",
                    title: expect.stringMatching(/^Add \w+\.\.\.$/u) });
                expect(menus.commandPalette).toContainEqual(
                    { command: id, when: "false" });
            }
        });

    it("puts a Delete in each object row's menu, by its kind", () => {
        for (const [type, id] of Object.entries(MSM_DELETE_COMMANDS)) {
            expect(rowMenu.filter((entry) => {
                return entry.command === id;
            }), id).toEqual([{ command: id, when: "view == "
                + `mariadb.msmProjects && viewItem == mariadbMsmObject.${type}`,
            group: "9_delete@0" }]);
            expect(commands.find((entry) => {
                return entry.command === id;
            })?.title).toMatch(/^Delete \w+\.\.\.$/u);
            expect(menus.commandPalette).toContainEqual(
                { command: id, when: "false" });
        }
    });

    it("offers a template's commands on every group row but Tables", () => {
        for (const id of Object.values(MSM_TEMPLATE_COMMANDS)) {
            const when = rowMenu.find((entry) => {
                return entry.command === id;
            })?.when ?? "";
            const pattern = new RegExp(/=~ \/(.*)\/$/u.exec(when)![1], "u");
            expect(pattern.test("mariadbMsmObjectGroup.view"), id).toBe(true);
            expect(pattern.test("mariadbMsmObjectGroup.sequence")).toBe(true);
            expect(pattern.test("mariadbMsmObjectGroup.table")).toBe(false);
        }
    });
});

describe("the MariaDB Schema Management menu", () => {
    it("contributes every command, in the MariaDB category", () => {
        for (const id of Object.values(MSM_COMMANDS)) {
            const command = commands.find((entry) => {
                return entry.command === id;
            });
            expect(command?.category, id).toBe("MariaDB");
            // Each opens a dialog, or a picker first.
            expect(command?.title, id).toMatch(/\.\.\.$/u);
        }
        const all = [...Object.values(MSM_COMMANDS),
            ...Object.values(MSM_LIST_COMMANDS),
            ...Object.values(MSM_FOLDER_COMMANDS),
            ...Object.values(MSM_DIAGRAM_COMMANDS),
            ...Object.values(MSM_SCHEMA_COMMANDS),
            ...Object.values(MSM_ADD_COMMANDS),
            ...Object.values(MSM_DELETE_COMMANDS),
            ...Object.values(MSM_NAVIGATION_COMMANDS),
            ...Object.values(MSM_TEMPLATE_COMMANDS),
            ...Object.values(MSM_REFERENCE_COMMANDS),
            ...Object.values(MSM_COMPARE_COMMANDS), MSM_IMPORT_COMMAND,
            MSM_ROW_CLICK_COMMAND, MSM_REMOVE_REFERENCE_COMMAND,
            MSM_RUN_EXTENSION_COMMAND];
        expect(commands.filter((entry) => {
            return entry.command.startsWith("mariadb.msm.");
        }).map((entry) => { return entry.command; }).sort())
            .toEqual(all.sort());
    });

    it("is a submenu of the Explorer's folders, beside the REST Service's",
        () => {
            expect(submenus).toContainEqual({
                id: SUBMENU, label: "MariaDB Schema Management",
            });
            expect(menus["explorer/context"]).toContainEqual({
                submenu: SUBMENU, when: "explorerResourceIsFolder",
                group: "7_mariadb@2",
            });
        });

    it("offers New MSM Project on a plain folder only", () => {
        const shown = menus[SUBMENU].filter((entry) => {
            return shownOn(entry.when ?? "", "/work/shop");
        }).map((entry) => { return entry.command; });

        expect(shown).toEqual([MSM_COMMANDS.create]);
    });

    it("offers the project's commands on a project folder", () => {
        const shown = menus[SUBMENU].filter((entry) => {
            return shownOn(entry.when ?? "", "/work/sakila.msm.project");
        }).map((entry) => { return entry.command; });

        expect(shown).toEqual([
            MSM_COMMANDS.info, MSM_DIAGRAM_COMMANDS.open, MSM_COMMANDS.release,
            MSM_COMMANDS.deploymentScript, MSM_COMMANDS.deploy,
            MSM_LIST_COMMANDS.addToProjects,
        ]);
    });

    it("lists every command in the submenu, grouped in order", () => {
        // Edit MSM Project is on the MSM Projects view's rows: it edits
        // how the view lists a project, which one in the Explorer may not be.
        expect(menus[SUBMENU].map((entry) => { return entry.command; }).sort())
            .toEqual([...Object.values(MSM_COMMANDS).filter((id) => {
                return id !== MSM_COMMANDS.edit;
            }), MSM_LIST_COMMANDS.addToProjects,
            MSM_DIAGRAM_COMMANDS.open].sort());
        expect(menus[SUBMENU].map((entry) => { return entry.group; })).toEqual([
            "1_create@1", "2_project@1", "2_project@2", "3_release@1",
            "3_release@2", "4_deploy@1", "5_list@1",
        ]);
    });
});

describe("the MSM Projects view's menus", () => {
    const VIEW = "view == mariadb.msmProjects";
    const onRow = (viewItem: string, inline: boolean): Array<string | undefined> => {
        return menus["view/item/context"].filter((entry) => {
            const when = entry.when ?? "";
            if (!when.startsWith(`${VIEW} && viewItem `)) {
                return false;
            }
            const test = when.slice(`${VIEW} && viewItem `.length);
            const matches = test.startsWith("== ")
                ? test.slice(3) === viewItem
                : new RegExp(test.slice(4, -1), "u").test(viewItem);

            return matches && (entry.group ?? "").startsWith("inline")
                === inline;
        }).map((entry) => { return entry.command; });
    };

    it("has New, Open, New Folder and Refresh in its toolbar", () => {
        expect(menus["view/title"].filter((entry) => {
            return entry.when?.startsWith(VIEW) === true;
        }).map((entry) => { return entry.command; })).toEqual([
            MSM_LIST_COMMANDS.newProject, MSM_LIST_COMMANDS.openProject,
            MSM_FOLDER_COMMANDS.newFolder, MSM_FOLDER_COMMANDS.refresh,
        ]);
    });

    it("keeps only Refresh in its toolbar on a shell without MSM Projects",
        () => {
            const unsupported = "mariadb.msmProjectsView != unsupported";
            expect(menus["view/title"].filter((entry) => {
                return entry.when === `${VIEW} && ${unsupported}`;
            }).map((entry) => { return entry.command; })).toEqual([
                MSM_LIST_COMMANDS.newProject, MSM_LIST_COMMANDS.openProject,
                MSM_FOLDER_COMMANDS.newFolder,
            ]);
        });

    it("says how the listing goes, as the other views do", () => {
        const welcome = manifest.contributes.viewsWelcome.filter((entry) => {
            return entry.view === "mariadb.msmProjects";
        });
        const key = "mariadb.msmProjectsView";
        expect(welcome.map((entry) => { return entry.when; })).toEqual([
            [`${key} != installing`, `${key} != failed`, `${key} != listed`,
                `${key} != unsupported`].join(" && "),
            `${key} == installing`,
            `${key} == failed`,
            `${key} == listed`,
            `${key} == unsupported`,
        ]);
        expect(welcome[2].contents)
            .toContain("(command:mariadb.msm.refreshProjects)");
        expect(welcome[3].contents)
            .toContain("(command:mariadb.msm.newProjectInView)");
    });

    it("asks for a newer MariaDB Shell where it has no MSM Projects", () => {
        const welcome = manifest.contributes.viewsWelcome.find((entry) => {
            return entry.view === "mariadb.msmProjects"
                && entry.when === "mariadb.msmProjectsView == unsupported";
        });
        expect(welcome?.contents).toBe("This version of the MariaDB Shell "
            + "does not support MSM Projects. Please update to a newer "
            + "version of the MariaDB Shell to use this view.");
    });

    it("offers the Explorer's operations on a project, as icons too", () => {
        const operations = [MSM_COMMANDS.info, MSM_COMMANDS.release,
            MSM_COMMANDS.deploymentScript, MSM_COMMANDS.deploy];
        // Compare With... as an icon until a diff is on, then Clear Diff.
        expect(onRow("mariadbMsmProject", true)).toEqual([...operations,
            MSM_COMPARE_COMMANDS.compare]);
        expect(onRow("mariadbMsmProject.diffed", true)).toEqual([...operations,
            MSM_COMPARE_COMMANDS.clear]);
        const menu = [...operations,
            MSM_DIAGRAM_COMMANDS.open, MSM_DIAGRAM_COMMANDS.create,
            MSM_COMPARE_COMMANDS.compare, MSM_COMMANDS.edit,
            MSM_SCHEMA_COMMANDS.rename, MSM_LIST_COMMANDS.removeFromProjects];
        expect(onRow("mariadbMsmProject", false)).toEqual(menu);
        expect(onRow("mariadbMsmProject.diffed", false)).toEqual([
            ...menu.slice(0, 7), MSM_COMPARE_COMMANDS.clear,
            ...menu.slice(7)]);
        for (const id of [...operations, ...Object.values(
            MSM_COMPARE_COMMANDS)]) {
            expect(commands.find((entry) => {
                return entry.command === id;
            })?.icon, id).toMatch(/^\$\(.+\)$/u);
        }
    });

    it("opens a project's diagrams from their folder and their rows, and "
        + "renames, lays out and deletes one from its row", () => {
        expect(onRow("mariadbMsmDiagram", true))
            .toEqual([MSM_DIAGRAM_COMMANDS.open]);
        expect(onRow("mariadbMsmDiagram", false)).toEqual([
            MSM_DIAGRAM_COMMANDS.open, MSM_DIAGRAM_COMMANDS.setup,
            MSM_DIAGRAM_COMMANDS.rename, MSM_DIAGRAM_COMMANDS.layout,
            MSM_DIAGRAM_COMMANDS.remove]);
    });

    it("makes a project's schema snapshot again from its schema row, and "
        + "renames the schema", () => {
        expect(onRow("mariadbMsmSchema", true)).toEqual([
            MSM_SCHEMA_COMMANDS.updateSnapshot,
            MSM_NAVIGATION_COMMANDS.openDefinition]);
        const ownMenu = [
            MSM_SCHEMA_COMMANDS.updateSnapshot, MSM_DIAGRAM_COMMANDS.create,
            MSM_REFERENCE_COMMANDS.import, MSM_COMPARE_COMMANDS.compare,
            MSM_SCHEMA_COMMANDS.rename, "mariadb.mrs.addSchema",
            MSM_NAVIGATION_COMMANDS.openDefinition];
        expect(onRow("mariadbMsmSchema", false)).toEqual(ownMenu);
        // A schema compared offers the same, and Clear Diff.
        expect(onRow("mariadbMsmSchema.diffed", true)).toEqual(
            onRow("mariadbMsmSchema", true));
        expect(onRow("mariadbMsmSchema.diffed", false)).toEqual([
            ...ownMenu.slice(0, 4), MSM_COMPARE_COMMANDS.clear,
            ...ownMenu.slice(4)]);
    });

    it("opens a schema's, object's or REST item's statement, and shows a "
        + "diagram's layer or figure in it, from a button and the menu",
    () => {
        for (const row of ["mariadbMsmSchema", "mariadbMsmObject.table",
            "mariadbMsmObject.event", "mariadbMsmRestService",
            "mariadbMsmRestSchema", "mariadbMsmRestObject"]) {
            expect(onRow(row, true), row)
                .toContain(MSM_NAVIGATION_COMMANDS.openDefinition);
            expect(onRow(row, false), row)
                .toContain(MSM_NAVIGATION_COMMANDS.openDefinition);
        }
        for (const row of ["mariadbMsmDiagramLayer",
            "mariadbMsmDiagramFigure.table", "mariadbMsmDiagramFigure.rest",
            "mariadbMsmDiagramMember.function"]) {
            expect(onRow(row, true), row)
                .toEqual([MSM_NAVIGATION_COMMANDS.showInDiagram]);
            expect(onRow(row, false), row)
                .toEqual([MSM_NAVIGATION_COMMANDS.showInDiagram]);
        }
        expect(onRow("mariadbMsmDiagram", true)).not
            .toContain(MSM_NAVIGATION_COMMANDS.showInDiagram);
        expect(onRow("mariadbMsmObjectGroup.table", true)).not
            .toContain(MSM_NAVIGATION_COMMANDS.openDefinition);
    });

    it("offers a referenced schema's rows only what is done where they are "
        + "kept, and Add to Diagram on its objects", () => {
        for (const row of ["mariadbMsmRefSchema.stored",
            "mariadbMsmRefSchema.linked"]) {
            expect(onRow(row, true), row)
                .toEqual([MSM_NAVIGATION_COMMANDS.openDefinition]);
        }
        // A stored reference is refreshed from a server; a linked
        // project's schema is changed in that project.
        // Both are compared with a server, and removed from the project.
        expect(onRow("mariadbMsmRefSchema.stored", false)).toEqual([
            MSM_REFERENCE_COMMANDS.refresh, MSM_COMPARE_COMMANDS.compare,
            MSM_REMOVE_REFERENCE_COMMAND,
            MSM_NAVIGATION_COMMANDS.openDefinition]);
        expect(onRow("mariadbMsmRefSchema.linked", false)).toEqual([
            MSM_COMPARE_COMMANDS.compare, MSM_REMOVE_REFERENCE_COMMAND,
            MSM_NAVIGATION_COMMANDS.openDefinition]);
        expect(onRow("mariadbMsmRefSchema.stored.diffed", false)).toEqual([
            MSM_REFERENCE_COMMANDS.refresh, MSM_COMPARE_COMMANDS.compare,
            MSM_COMPARE_COMMANDS.clear, MSM_REMOVE_REFERENCE_COMMAND,
            MSM_NAVIGATION_COMMANDS.openDefinition]);
        expect(onRow("mariadbMsmRefSchema.linked.diffed", true))
            .toEqual([MSM_NAVIGATION_COMMANDS.openDefinition]);
        for (const row of ["mariadbMsmRefObject.view",
            "mariadbMsmRefObject.sequence"]) {
            expect(onRow(row, true), row)
                .toEqual([MSM_NAVIGATION_COMMANDS.openDefinition]);
            expect(onRow(row, false), row).toEqual(["mariadb.addToDiagram",
                MSM_NAVIGATION_COMMANDS.openDefinition]);
        }
        expect(onRow("mariadbMsmRefObject.table", false)).toEqual([
            "mariadb.addToDiagram", "mariadb.editTable",
            MSM_NAVIGATION_COMMANDS.openDefinition]);
        for (const row of ["mariadbMsmRefObjectGroup.table",
            "mariadbMsmRefObjectGroup.view"]) {
            expect(onRow(row, true), row).toEqual([]);
            expect(onRow(row, false), row).toEqual([]);
        }
    });

    it("adds a REST service from a project's MariaDB REST Service row, its "
        + "+ and its menu, with the Connections view's command", () => {
        expect(onRow("mariadbMsmRestRoot", true))
            .toEqual(["mariadb.mrs.addService"]);
        expect(onRow("mariadbMsmRestRoot", false))
            .toEqual(["mariadb.mrs.addService"]);
    });

    it("adds a project's tables, views, procedures and functions to a REST "
        + "service, as the Connections view's", () => {
        // Each kind its own command, so the entry names the kind.
        for (const [type, id] of Object.entries(MRS_ADD_OBJECT_COMMANDS)) {
            expect(onRow(`mariadbMsmObject.${type}`, false), type)
                .toContain(id);
            expect(menus["view/item/context"]).toContainEqual({
                command: id, group: "5_mrs@1", when: "view == "
                    + `mariadb.connections && viewItem == mariadbObject.${type}`,
            });
            expect(onRow("mariadbMsmObject.trigger", false)).not.toContain(id);
            const kind = type.charAt(0).toUpperCase() + type.slice(1);
            expect(commands.find((entry) => {
                return entry.command === id;
            })?.title).toBe(`Add ${kind} to REST Service...`);
        }
        expect(onRow("mariadbMsmObject.table", false)).not
            .toContain(MRS_ADD_OBJECT_COMMANDS.view);
        // A project's REST service and schema are edited and deleted with
        // the Connections view's commands (msm removes their statements),
        // and a service's client SDK dumped with its command (msm writes
        // it from the project); a server's other menus stay off them.
        expect(onRow("mariadbMsmRestService", false))
            .toEqual(["mariadb.mrs.editService",
                "mariadb.mrs.exportServiceSdk", "mariadb.mrs.deleteService",
                MSM_NAVIGATION_COMMANDS.openDefinition]);
        expect(onRow("mariadbMsmRestSchema", false))
            .toEqual(["mariadb.mrs.editSchema", "mariadb.mrs.deleteSchema",
                MSM_NAVIGATION_COMMANDS.openDefinition]);
        // A REST object goes onto a diagram, as the project's objects do,
        // and is edited with the Connections view's dialog, as its table
        // is with the table editor.
        expect(onRow("mariadbMsmRestObject", false))
            .toEqual(["mariadb.addToDiagram", "mariadb.mrs.editDbObject",
                "mariadb.mrs.deleteDbObject",
                MSM_NAVIGATION_COMMANDS.openDefinition]);
    });

    it("adds an empty diagram from the Diagrams folder's + and its menu, "
        + "and from the project's menu", () => {
        // The + first, then open.
        expect(onRow("mariadbMsmDiagrams", true)).toEqual([
            MSM_DIAGRAM_COMMANDS.create, MSM_DIAGRAM_COMMANDS.open]);
        expect(onRow("mariadbMsmDiagrams", false)).toEqual([
            MSM_DIAGRAM_COMMANDS.open, MSM_DIAGRAM_COMMANDS.create]);
        expect(commands.find((entry) => {
            return entry.command === MSM_DIAGRAM_COMMANDS.create;
        })?.icon).toBe("$(add)");
    });

    it("only offers removing a project whose folder is gone", () => {
        expect(onRow("mariadbMsmProject.missing", true))
            .toEqual([MSM_LIST_COMMANDS.removeFromProjects]);
        expect(onRow("mariadbMsmProject.missing", false))
            .toEqual([MSM_LIST_COMMANDS.removeFromProjects]);
    });

    it("offers Remove Folder on an empty folder only", () => {
        const folder = onRow("mariadbMsmFolder", false);
        expect(folder).toEqual([MSM_LIST_COMMANDS.newProject,
            MSM_LIST_COMMANDS.openProject, MSM_FOLDER_COMMANDS.newFolder,
            MSM_FOLDER_COMMANDS.renameFolder,
            MSM_FOLDER_COMMANDS.setFolderColor]);
        expect(onRow("mariadbMsmFolder.empty", false))
            .toEqual([...folder, MSM_FOLDER_COMMANDS.removeFolder]);
    });

    it("builds the dialogs' frontend with the other webviews", () => {
        expect(manifest.scripts["build:webview"])
            .toContain("vite build --config vite.msm.config.ts");
    });
    it("builds the MSM Extension wizard with the other webviews", () => {
        expect(manifest.scripts["build:webview"])
            .toContain("vite build --config vite.msmExtension.config.ts");
    });
});

describe("Run MSM Extension...", () => {
    const entries = (inline: boolean) => {
        return menus["view/item/context"].filter((entry) => {
            return entry.command === MSM_RUN_EXTENSION_COMMAND
                && (entry.group ?? "").startsWith("inline") === inline;
        });
    };

    it("is on the rows the installed extensions target, inline and in "
        + "their menus: one entry each", () => {
        for (const inline of [true, false]) {
            expect(entries(inline).map((entry) => { return entry.when; }))
                .toEqual([`view == mariadb.msmProjects && viewItem in `
                    + MSM_EXTENSION_ROWS_KEY]);
        }
    });
});

describe("the MSM Projects view's settings", () => {
    it("shows git's marks on a project's files by default", () => {
        expect(manifest.contributes.configuration.properties[
            `mariadb.${SHOW_GIT_DECORATIONS_SETTING}`]).toMatchObject({
            type: "boolean", default: true });
    });
});
