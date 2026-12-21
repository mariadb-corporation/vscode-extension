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

import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { posted } from "./setup.js";
import { MsmDialog } from "../src/MsmDialog.js";
import {
    createDefaults,
    currentYear,
    CUSTOM_LICENSE_START,
    deployDefaults,
    deploymentScriptDefaults,
    editDefaults,
    importDefaults,
    LIST_DEFAULTS,
    releaseDefaults,
    type IMsmProjectContext,
} from "../../src/msm/msmFields.js";
import type { IConnectionChoice } from "../../src/connections/connectionChoices.js";
import type { IMsmLiveSchema } from "../../src/mcp/msmApi.js";
import { textsOf } from "../../src/tableEditor/onlineAlter.js";
import type {
    IMsmLoadMessage,
    MsmHostMessage,
} from "../../src/msm/msmProtocol.js";

let host: HTMLDivElement;

const PROJECT: IMsmProjectContext = {
    projectPath: "/work/sakila.msm.project",
    schemaName: "sakila",
    license: "MIT",
    customLicense: "",
    copyrights: [
        { holder: "Ada", yearOfCreation: "2024", yearOfLastUpdate: "2026",
            tracksUpdates: true },
        { holder: "Bob", yearOfCreation: "2025", yearOfLastUpdate: "",
            tracksUpdates: false },
    ],
    currentDevelopmentVersion: "1.0.1",
    lastReleasedVersion: "1.0.0",
    releasedVersions: ["0.9.0", "1.0.0"],
    deploymentScriptVersions: ["0.9.0"],
    missingDeploymentScripts: [],
    unreleasedDeploymentScripts: [],
    schemaDevelopmentFilePath:
        "/work/sakila.msm.project/development/sakila_next.sql",
    checkReferences: false,
    checkDrift: false,
    dependencies: [],
};

const CONNECTIONS: IConnectionChoice[] = [
    { uri: "mariadb://root@a:3306", label: "root@a:3306", scheme: "mariadb",
        mcp: false },
    { uri: "mariadb+ssh://root@b:3306", label: "root@b:3306",
        scheme: "mariadb+ssh", caption: "Staging", mcp: true },
];

const send = async (message: MsmHostMessage): Promise<void> => {
    await act(async () => {
        window.dispatchEvent(new MessageEvent("message", { data: message }));
        await Promise.resolve();
    });
};

const open = async (load: Omit<IMsmLoadMessage, "type">): Promise<void> => {
    await act(async () => {
        render(<MsmDialog />, host);
        await Promise.resolve();
    });
    await send({ type: "load", ...load });
};

const openCreate = (): Promise<void> => {
    return open({
        kind: "create", title: "New MSM Project",
        values: createDefaults("/work"),
        licenses: ["None", "BSD", "GPL-2.0", "MIT"],
    });
};

const openRelease = (project = PROJECT): Promise<void> => {
    return open({
        kind: "release", title: "Prepare Release - sakila", project,
        values: releaseDefaults(project),
    });
};

const button = (label: string): HTMLButtonElement => {
    const found = [...host.querySelectorAll("button")].find((node) => {
        return (node.textContent ?? "").trim() === label;
    });
    if (!found) {
        throw new Error(`No button '${label}'.`);
    }

    return found;
};

const click = async (label: string): Promise<void> => {
    await act(async () => {
        button(label).click();
        await Promise.resolve();
    });
};

const input = (name: string): HTMLInputElement => {
    return host.querySelector(`[name='${name}']`)!;
};

const change = async (name: string, value: string | boolean): Promise<void> => {
    await act(async () => {
        const element = input(name);
        if (typeof value === "boolean") {
            element.checked = value;
            element.dispatchEvent(new Event("change", { bubbles: true }));
        } else {
            element.value = value;
            element.dispatchEvent(new Event(
                element.tagName === "SELECT" ? "change" : "input",
                { bubbles: true }));
        }
        await Promise.resolve();
    });
};

const submitted = (): unknown[] => {
    return posted.filter((message) => { return message.type === "submit"; });
};

/** The wizard's step, or the tab, showing. */
const currentPage = (): string => {
    return (host.querySelector(".wizard-steps .current, .tab.selected")
        ?.textContent ?? "").trim();
};

/** Clicks Next until the wizard is on its last page. */
const toLastPage = async (): Promise<void> => {
    while (currentPage() !== "MSM Projects View") {
        const before = currentPage();
        await click("Next");
        if (currentPage() === before) {
            throw new Error(`Next stays on ${before}.`);
        }
    }
};

const optionsOf = (name: string): string[] => {
    return [...host.querySelectorAll(`[name='${name}'] option`)]
        .map((option) => { return option.textContent ?? ""; });
};

beforeEach(() => {
    posted.length = 0;
    host = document.createElement("div");
    document.body.append(host);
});

afterEach(() => {
    render(null, host);
    host.remove();
});

describe("New MSM Project", () => {
    it("asks for the schema, the copyright and the license, and sends them",
        async () => {
            await openCreate();

            expect(posted[0]).toEqual({ type: "ready" });
            expect(host.querySelector("h1")?.textContent).toBe("New MSM Project");
            expect(currentPage()).toBe("Project");
            expect(optionsOf("license")).toEqual(
                ["None", "BSD", "GPL-2.0", "MIT", "Custom"]);

            await change("schemaName", "sakila");
            await change("copyrightHolder", "Ada");
            await change("license", "MIT");
            await click("Next");
            expect(currentPage()).toBe("Location");
            expect(input("targetPath").value).toBe("/work");
            await click("Next");
            expect(currentPage()).toBe("MSM Projects View");
            expect(() => { return button("Next"); }).toThrow();
            await click("Create Project");

            expect(submitted()).toEqual([{
                type: "submit",
                values: {
                    ...createDefaults("/work"), schemaName: "sakila",
                    copyrightHolder: "Ada", license: "MIT",
                },
            }]);
        });

    it("names the project folder the schema makes", async () => {
        await openCreate();
        expect(host.textContent).toContain("<schema>.msm.project");

        await change("schemaName", "sakila");
        expect(host.textContent).toContain("The project folder is "
            + "sakila.msm.project.");
    });

    it("marks a field once it is typed into, and sends nothing wrong",
        async () => {
            await openCreate();
            // Nothing marked before anything was typed.
            expect(host.querySelector(".invalid")).toBeNull();

            await change("schemaName", "123");
            expect(input("schemaName").getAttribute("aria-invalid")).toBe("true");
            expect(host.textContent).toContain("cannot be digits only");

            await change("copyrightHolder", "Ada");
            // Next does not go past a page with a problem.
            await click("Next");
            expect(currentPage()).toBe("Project");

            await change("allowSpecialChars", true);
            await toLastPage();
            await click("Create Project");
            expect(submitted()).toHaveLength(1);
        });

    it("shows the page's first problem on Next, and stays", async () => {
        await openCreate();
        await click("Next");

        expect(currentPage()).toBe("Project");
        expect(input("schemaName").getAttribute("aria-invalid")).toBe("true");
        expect(host.textContent).toContain("Enter the schema's name.");

        await change("schemaName", "sakila");
        await click("Next");
        expect(host.textContent).toContain("Enter the copyright holder");
        expect(currentPage()).toBe("Project");
    });

    it("goes back with Back and with a step done, keeping the values",
        async () => {
            await openCreate();
            expect(button("Back").disabled).toBe(true);
            await change("schemaName", "sakila");
            await change("copyrightHolder", "Ada");
            await click("Next");
            await change("targetPath", "/elsewhere");
            await click("Next");

            await click("Back");
            expect(currentPage()).toBe("Location");
            expect(input("targetPath").value).toBe("/elsewhere");

            // The steps done are buttons; the ones ahead are not.
            expect(() => { return button("MSM Projects View"); }).toThrow();
            await click("Project");
            expect(currentPage()).toBe("Project");
            expect(input("schemaName").value).toBe("sakila");
        });

    it("does not go on from Location without a folder", async () => {
        await openCreate();
        await change("schemaName", "sakila");
        await change("copyrightHolder", "Ada");
        await click("Next");
        await change("targetPath", "");
        await click("Next");

        expect(currentPage()).toBe("Location");
        expect(host.textContent).toContain("Choose the folder to create");
    });

    it("asks the extension to browse, and takes the folder it picked",
        async () => {
            await openCreate();
            await change("schemaName", "sakila");
            await change("copyrightHolder", "Ada");
            await click("Next");
            await click("Browse...");
            expect(posted.at(-1)).toEqual({
                type: "browse", field: "targetPath", current: "/work",
            });

            await send({ type: "browsed", field: "targetPath", path: "/picked" });
            expect(input("targetPath").value).toBe("/picked");
        });

    it("shows the extension's problem beside its field until it is changed",
        async () => {
            await openCreate();
            await change("schemaName", "sakila");
            await change("copyrightHolder", "Ada");
            await toLastPage();
            // The host's answer to Create Project, shown on its field's
            // page.
            await click("Create Project");
            await send({ type: "error", field: "targetPath",
                message: "This folder does not exist." });

            expect(currentPage()).toBe("Location");
            expect(input("targetPath").getAttribute("aria-invalid")).toBe("true");
            expect(host.textContent).toContain("This folder does not exist.");

            await change("createTargetPath", true);
            expect(host.textContent).not.toContain("This folder does not exist.");
        });

    it("goes back to the schema name where the project exists already",
        async () => {
            await openCreate();
            await change("schemaName", "sakila");
            await change("copyrightHolder", "Ada");
            await toLastPage();
            await click("Create Project");
            await send({ type: "error", field: "schemaName",
                message: "sakila.msm.project exists in this folder already." });

            expect(currentPage()).toBe("Project");
            expect(host.textContent).toContain("exists in this folder already");
        });

    it("shows a failure, and a progress bar while it works", async () => {
        await openCreate();
        await send({ type: "busy", busy: true });

        expect(host.querySelector("[role='progressbar']")?.getAttribute(
            "aria-label")).toBe("Creating the project...");
        expect(button("Next").disabled).toBe(true);
        expect(button("Back").disabled).toBe(true);
        expect(button("Cancel").disabled).toBe(true);

        await send({ type: "busy", busy: false });
        await send({ type: "error", message: "Access denied" });
        expect(host.querySelector("[role='progressbar']")).toBeNull();
        expect(host.querySelector(".message.error")?.textContent)
            .toBe("Access denied");
    });

    it("cancels", async () => {
        await openCreate();
        await click("Cancel");

        expect(posted.at(-1)).toEqual({ type: "cancel" });
    });
});

describe("MSM Project Information", () => {
    const openInfo = (project = PROJECT): Promise<void> => {
        return open({
            kind: "info", title: "MSM Project Information - sakila", project,
            values: {},
        });
    };

    it("lists what the project's files say", async () => {
        await openInfo();

        const rows = [...host.querySelectorAll(".msm-info-row")].map((row) => {
            return [row.querySelector("dt")?.textContent,
                row.querySelector("dd")?.textContent];
        });
        expect(rows).toEqual([
            ["Schema:", "sakila"],
            ["Project Folder:", "/work/sakila.msm.project"],
            ["License:", "MIT"],
            ["Copyright:", "Ada (2024, 2026); Bob (2025)"],
            ["Development Version:", "1.0.1"],
            ["Last Release:", "1.0.0"],
            ["Released Versions:", "1.0.0, 0.9.0"],
            ["Deployment Scripts:", "0.9.0"],
        ]);
    });

    it("goes on to the project's other dialogs and its script", async () => {
        await openInfo();

        await click("Open Development Script");
        expect(posted.at(-1)).toEqual({ type: "open", what: "developmentFile" });
        await click("Prepare Release...");
        expect(posted.at(-1)).toEqual({ type: "open", what: "release" });
        await click("Generate Deployment Script...");
        expect(posted.at(-1)).toEqual({ type: "open", what: "deploymentScript" });
        await click("Deploy Schema...");
        expect(posted.at(-1)).toEqual({ type: "open", what: "deploy" });
    });

    it("offers what a new project cannot do yet disabled", async () => {
        await openInfo({
            ...PROJECT, lastReleasedVersion: undefined, releasedVersions: [],
            deploymentScriptVersions: [],
        });

        expect(host.textContent).toContain("Not released yet");
        expect(button("Generate Deployment Script...").disabled).toBe(true);
        expect(button("Deploy Schema...").disabled).toBe(true);
        expect(button("Prepare Release...").disabled).toBe(false);
    });

    it("closes with its one button", async () => {
        await openInfo();
        expect(() => { return button("Cancel"); }).toThrow();

        await click("Close");
        expect(posted.at(-1)).toEqual({ type: "cancel" });
    });
});

describe("Prepare Release", () => {
    it("starts on the development version, the next one following it",
        async () => {
            await openRelease();

            expect(input("version").value).toBe("1.0.1");
            expect(input("nextVersion").value).toBe("1.0.2");
            expect(host.textContent).toContain("The last release was 1.0.0.");
            expect(host.textContent).toContain("/work/sakila.msm.project");

            await change("version", "1.1.0");
            expect(input("nextVersion").value).toBe("1.1.1");
        });

    it("leaves a next version that was typed in alone", async () => {
        await openRelease();
        await change("nextVersion", "2.0.0");
        await change("version", "1.1.0");

        expect(input("nextVersion").value).toBe("2.0.0");
    });

    it("sends the release", async () => {
        await openRelease();
        await click("Prepare Release");

        expect(submitted()).toEqual([{
            type: "submit",
            values: {
                version: "1.0.1", nextVersion: "1.0.2",
                allowToStayOnSameVersion: false, overwriteExisting: false,
            },
        }]);
    });

    it("asks before releasing a version again, beside its box", async () => {
        await openRelease();
        await change("version", "1.0.0");
        await click("Prepare Release");

        expect(submitted()).toEqual([]);
        expect(host.querySelector(".field-problem")?.textContent)
            .toContain("1.0.0 has been released already");

        await change("overwriteExisting", true);
        await click("Prepare Release");
        expect(submitted()).toHaveLength(1);
    });

    it("says a first release is the first", async () => {
        await openRelease({
            ...PROJECT, currentDevelopmentVersion: "0.0.1",
            lastReleasedVersion: undefined, releasedVersions: [],
        });

        expect(host.textContent).toContain("The first release of the schema.");
        expect(host.textContent).toContain("not released yet");
    });
});

describe("Generate Deployment Script", () => {
    it("offers the releases newest first, saying which have a script",
        async () => {
            await open({
                kind: "deploymentScript", title: "Generate Deployment Script",
                project: PROJECT, values: deploymentScriptDefaults(PROJECT),
            });

            expect(optionsOf("version")).toEqual(
                ["1.0.0", "0.9.0 (has a deployment script)"]);
            await click("Generate");
            expect(submitted()).toEqual([{
                type: "submit",
                values: { version: "1.0.0", overwriteExisting: false },
            }]);
        });

    it("says at once that there is nothing to generate", async () => {
        const fresh = { ...PROJECT, releasedVersions: [],
            lastReleasedVersion: undefined };
        await open({
            kind: "deploymentScript", title: "Generate Deployment Script",
            project: fresh, values: deploymentScriptDefaults(fresh),
        });

        expect(host.querySelector(".message.error")?.textContent)
            .toContain("Prepare a release first.");
    });
});

describe("Deploy Schema", () => {
    const openDeploy = (connections = CONNECTIONS): Promise<void> => {
        return open({
            kind: "deploy", title: "Deploy Schema - sakila", project: PROJECT,
            values: deployDefaults(PROJECT, connections), connections,
        });
    };

    /** The connection picker's entries: address, badge and caption. */
    const entries = (): string[] => {
        return [...host.querySelectorAll(".connection-picker-list li")]
            .map((entry) => {
                if (entry.classList.contains("connection-picker-none")) {
                    return entry.textContent!.trim();
                }

                return [...entry.querySelectorAll(".connection-picker-label, "
                    + ".connection-picker-tag, .connection-picker-caption")]
                    .map((part) => { return part.textContent!.trim(); })
                    .join(" | ");
            });
    };

    const key = async (name: string): Promise<void> => {
        await act(async () => {
            input("connection").dispatchEvent(new KeyboardEvent("keydown",
                { key: name, bubbles: true, cancelable: true }));
            await Promise.resolve();
        });
    };

    it("asks for the connection by address, and sends it by URI", async () => {
        await openDeploy();
        expect(input("connection").value).toBe("");
        await key("ArrowDown");
        expect(entries()).toEqual(
            ["root@a:3306 | mariadb",
                "root@b:3306 | mariadb+ssh | MCP | Staging"]);

        await click("Deploy");
        expect(submitted()).toEqual([]);
        expect(host.textContent)
            .toContain("Choose the connection to deploy onto.");

        await key("ArrowDown");
        await key("ArrowDown");
        await key("Enter");
        expect(input("connection").value).toBe("root@b:3306");
        expect([...host.querySelectorAll(".connection-picker > .row "
            + ".connection-picker-tag")].map((tag) => {
            return tag.textContent?.trim();
        })).toEqual(["mariadb+ssh", "MCP"]);

        await click("Deploy");
        expect(submitted()).toEqual([{
            type: "submit",
            values: {
                connection: "mariadb+ssh://root@b:3306", version: "0.9.0",
                backup: true, backupDirectory: "",
                checkReferences: false, verify: true, checkDrift: false,
            },
        }]);
    });

    it("filters the connections by address, caption and tags as it is "
        + "typed", async () => {
        await openDeploy();

        await change("connection", "stag");
        expect(entries())
            .toEqual(["root@b:3306 | mariadb+ssh | MCP | Staging"]);
        await key("Enter");
        expect(input("connection").value).toBe("root@b:3306");

        // Words parted by spaces, each in the address or a tag.
        await change("connection", "ssh root 3306");
        expect(entries())
            .toEqual(["root@b:3306 | mariadb+ssh | MCP | Staging"]);
        await change("connection", "mcp");
        expect(entries())
            .toEqual(["root@b:3306 | mariadb+ssh | MCP | Staging"]);
        await change("connection", "root a:33");
        expect(entries()).toEqual(["root@a:3306 | mariadb"]);

        await change("connection", "nowhere");
        expect(entries())
            .toEqual(["No connection matches \u201cnowhere\u201d."]);

        // Escape closes the list and shows the chosen connection again.
        await key("Escape");
        expect(entries()).toEqual([]);
        expect(input("connection").value).toBe("root@b:3306");
    });

    it("asks for a backup folder only while backing up", async () => {
        await openDeploy();
        expect(input("backupDirectory")).not.toBeNull();
        expect(host.textContent).toContain("the project's backups folder");

        await change("backup", false);
        expect(input("backupDirectory")).toBeNull();
    });

    it("browses for the backup folder", async () => {
        await openDeploy();
        await click("Browse...");

        expect(posted.at(-1)).toEqual({
            type: "browse", field: "backupDirectory", current: "",
        });
    });

    it("stays open on the result, read only, until Close", async () => {
        await openDeploy();
        await send({ type: "done",
            message: "Deployed sakila 0.9.0 onto root@a:3306.",
            detail: "Schema sakila deployed in version 0.9.0." });

        expect(host.querySelector(".msm-result .message")?.textContent)
            .toBe("Deployed sakila 0.9.0 onto root@a:3306.");
        expect(host.querySelector(".msm-result-detail")?.textContent)
            .toBe("Schema sakila deployed in version 0.9.0.");
        expect(host.querySelector<HTMLFieldSetElement>(".msm-fields")
            ?.disabled).toBe(true);
        expect([...host.querySelectorAll(".editor-footer button")]
            .map((found) => { return found.textContent?.trim(); }))
            .toEqual(["Close"]);

        await click("Close");
        expect(posted.at(-1)).toEqual({ type: "cancel" });
    });

    it("shows a failed deploy's error and lets it be tried again",
        async () => {
            await openDeploy();
            await send({ type: "error", message: "Access denied" });

            expect(host.querySelector(".message.error")?.textContent)
                .toBe("Access denied");
            expect(host.querySelector(".msm-result")).toBeNull();
            expect(button("Deploy").disabled).toBe(false);
        });

    it("says where there is no connection to deploy onto", async () => {
        await openDeploy([]);

        expect(host.textContent).toContain("There is no connection.");
    });

    it("offers Verify After Deployment, ticked, only where the shell "
        + "verifies", async () => {
        await openDeploy();
        expect(input("verify")).toBeNull();

        await open({
            kind: "deploy", title: "Deploy Schema - sakila", project: PROJECT,
            values: deployDefaults(PROJECT, CONNECTIONS),
            connections: CONNECTIONS, verifies: true,
        });
        expect(input("verify").checked).toBe(true);
        expect(host.textContent).toContain("Verify After Deployment");
        await change("verify", false);
        await change("connection", "root a:33");
        await key("Enter");
        await click("Deploy");
        expect(submitted().at(-1)).toEqual(expect.objectContaining({
            values: expect.objectContaining({ verify: false }) as unknown,
        }));
    });

    it("offers Check for Drift First, as the project's setting, only "
        + "where the shell checks", async () => {
        await openDeploy();
        expect(input("checkDrift")).toBeNull();

        const project = { ...PROJECT, checkDrift: true };
        await open({
            kind: "deploy", title: "Deploy Schema - sakila", project,
            values: deployDefaults(project, CONNECTIONS, { checksDrift: true }),
            connections: CONNECTIONS, checksDrift: true,
        });
        expect(input("checkDrift").checked).toBe(true);
        expect(host.textContent).toContain("Check for Drift First");
        await change("checkDrift", false);
        await change("connection", "root a:33");
        await key("Enter");
        await click("Deploy");
        expect(submitted().at(-1)).toEqual(expect.objectContaining({
            values: expect.objectContaining({ checkDrift: false }) as unknown,
        }));
    });
});


describe("the MSM Projects view's settings", () => {
    it("files a new project, captions and colors it, and asks about MCP "
        + "access", async () => {
        await open({
            kind: "create", title: "New MSM Project",
            values: createDefaults("/work", "shop", { folder: "/Shop" }),
            licenses: ["None"], folders: ["/Archive", "/Shop"],
        });

        expect(input("schemaName").value).toBe("shop");
        await change("copyrightHolder", "Ada");
        // On the first page, ticked unless unticked.
        expect(input("mcpAccess").checked).toBe(true);
        await change("mcpAccess", false);
        await toLastPage();
        expect(input("folder").value).toBe("/Shop");
        expect([...host.querySelectorAll("#msm-folders option")]
            .map((option) => { return (option as HTMLOptionElement).value; }))
            .toEqual(["/Archive", "/Shop"]);
        expect(input("mcpAccess")).toBeNull();

        await change("caption", "Shop (prod)");
        await act(async () => {
            host.querySelector<HTMLButtonElement>(
                "button[role='radio'][value='green']")!.click();
            await Promise.resolve();
        });
        await click("Create Project");

        expect(submitted()).toEqual([{
            type: "submit",
            values: {
                ...createDefaults("/work", "shop", { folder: "/Shop" }),
                copyrightHolder: "Ada", caption: "Shop (prod)",
                color: "green", mcpAccess: false,
            },
        }]);
    });

    it("refuses a caption longer than the server keeps", async () => {
        await openCreate();
        await change("schemaName", "shop");
        await change("copyrightHolder", "Ada");
        await toLastPage();
        await change("caption", "x".repeat(101));
        await click("Create Project");

        expect(submitted()).toEqual([]);
        expect(host.textContent).toContain("at most 100 characters");
    });
});

describe("a custom license", () => {
    it("is chosen and written on New MSM Project's first step", async () => {
        await open({ kind: "create", title: "New MSM Project",
            values: createDefaults("/work"), licenses: ["None", "MIT"] });
        await change("schemaName", "sakila");
        await change("copyrightHolder", "Ada");
        expect(input("customLicense")).toBeNull();

        await change("license", "CUSTOM");
        expect(input("customLicense").value).toBe(CUSTOM_LICENSE_START);
        await change("customLicense", "/* ${author} */");
        await click("Next");

        expect(currentPage()).toBe("Project");
        expect(host.textContent).toContain("does not fill ${author}");

        await change("customLicense", "/* ${copyright_notices} Ours. */");
        await toLastPage();
        await click("Create Project");

        expect(submitted()).toEqual([{ type: "submit",
            values: expect.objectContaining({ license: "CUSTOM",
                customLicense: "/* ${copyright_notices} Ours. */" }) as unknown,
        }]);
    });

    it("is offered on Edit MSM Project's Project tab", async () => {
        await open({
            kind: "edit", title: "Edit MSM Project - sakila",
            project: { ...PROJECT, license: "CUSTOM",
                customLicense: "-- ours" },
            values: editDefaults({ ...PROJECT, license: "CUSTOM",
                customLicense: "-- ours" }, LIST_DEFAULTS),
            folders: [], licenses: ["None", "MIT"],
        });

        expect(input("license").value).toBe("CUSTOM");
        expect(input("customLicense").value).toBe("-- ours");
        await change("license", "MIT");
        expect(input("customLicense")).toBeNull();
    });
});

describe("Edit MSM Project", () => {
    const openEdit = (): Promise<void> => {
        return open({
            kind: "edit", title: "Edit MSM Project - sakila", project: PROJECT,
            values: editDefaults(PROJECT, { ...LIST_DEFAULTS, color: "red" }),
            folders: [],
        });
    };

    it("shows what cannot change, and updates what can", async () => {
        await openEdit();

        expect(host.textContent).toContain("License");
        expect(input("schemaName")).toBeNull();
        expect(input("developmentVersion").value).toBe("1.0.1");

        expect(currentPage()).toBe("Project");
        await change("developmentVersion", "1.1.0");
        await change("mcpAccess", true);
        await click("MSM Projects View");
        expect(input("mcpAccess")).toBeNull();
        await click("Update");

        expect(submitted()).toEqual([{
            type: "submit",
            values: {
                developmentVersion: "1.1.0", folder: "/", caption: "",
                color: "red", mcpAccess: true, onlineAlter: textsOf({}),
                copyrights: PROJECT.copyrights,
                license: "MIT", customLicense: CUSTOM_LICENSE_START,
                dependencies: [], checkReferences: false, checkDrift: false,
            },
        }]);
    });

    it("offers the checkDrift setting on the Project tab only where the "
        + "shell knows it", async () => {
        await open({
            kind: "edit", title: "Edit MSM Project - shop", project: PROJECT,
            values: editDefaults(PROJECT, LIST_DEFAULTS), folders: [],
        });
        expect(input("checkDrift")).toBeNull();

        await open({
            kind: "edit", title: "Edit MSM Project - shop", project: PROJECT,
            values: editDefaults(PROJECT, LIST_DEFAULTS), folders: [],
            checksDrift: true,
        });
        expect(host.textContent).toContain(
            "Check for Drift Before an Upgrade");
        expect(input("checkDrift").checked).toBe(false);
        await change("checkDrift", true);
        await click("Update");

        expect(submitted().at(-1)).toEqual({ type: "submit",
            values: expect.objectContaining({ checkDrift: true }) as unknown });
    });

    it("links a project and keeps a stored reference on the Referenced "
        + "Schemas tab", async () => {
        const project: IMsmProjectContext = { ...PROJECT, dependencies: [
            { schema: "world", origin: "file", project: "" }] };
        await open({
            kind: "edit", title: "Edit MSM Project - shop", project,
            values: editDefaults(project, LIST_DEFAULTS), folders: [],
        });
        await click("Referenced Schemas");

        expect(input("dependencies.0.schema").value).toBe("world");
        expect(input("dependencies.0.project").disabled).toBe(true);
        await click("Link Project...");
        expect(posted.at(-1)).toEqual({ type: "browse",
            field: "dependencies.1.project", current: "" });
        // The schema is named after the folder picked.
        await send({ type: "browsed", field: "dependencies.1.project",
            path: "/work/hr.msm.project" });
        expect(input("dependencies.1.schema").value).toBe("hr");
        // A folder picked for a row removed meanwhile changes nothing.
        await send({ type: "browsed", field: "dependencies.2.project",
            path: "/work/crm.msm.project" });
        expect(host.querySelector("[name='dependencies.2.schema']"))
            .toBeNull();
        await change("checkReferences", true);
        await click("Update");

        expect(submitted()).toEqual([{ type: "submit",
            values: expect.objectContaining({ checkReferences: true,
                dependencies: [
                    { schema: "world", origin: "file", project: "" },
                    { schema: "hr", origin: "project",
                        project: "/work/hr.msm.project" },
                ] }) as unknown,
        }]);
    });

    it("refuses a linked project without a folder, on its tab", async () => {
        const project: IMsmProjectContext = { ...PROJECT, dependencies: [
            { schema: "hr", origin: "project", project: "" }] };
        await open({
            kind: "edit", title: "Edit MSM Project - shop", project,
            values: editDefaults(project, LIST_DEFAULTS), folders: [],
        });
        await click("Update");

        expect(submitted()).toEqual([]);
        expect(currentPage()).toBe("Referenced Schemas");
        expect(host.textContent).toContain("Pick the MSM project hr is kept "
            + "in.");
    });

    it("edits the holders and their years on the Copyright tab", async () => {
        await openEdit();
        await click("Copyright");

        expect(input("copyrights.0.holder").value).toBe("Ada");
        expect(input("copyrights.0.yearOfLastUpdate").value).toBe("2026");
        expect(input("copyrights.1.yearOfLastUpdate").placeholder)
            .toBe("2025");
        await change("copyrights.1.yearOfCreation", "2023");
        await click("Add Holder");
        await change("copyrights.2.holder", "Cy");
        await click("Update");

        expect(submitted()).toEqual([{
            type: "submit",
            values: expect.objectContaining({ copyrights: [
                PROJECT.copyrights[0],
                { ...PROJECT.copyrights[1], yearOfCreation: "2023" },
                { holder: "Cy", yearOfCreation: currentYear(),
                    yearOfLastUpdate: "", tracksUpdates: true },
            ] }) as unknown,
        }]);
    });

    it("refuses a copyright year in the future, on its tab", async () => {
        await openEdit();
        await click("Copyright");
        await change("copyrights.0.yearOfCreation", "2999");
        await click("Project");
        await click("Update");

        expect(submitted()).toEqual([]);
        expect(currentPage()).toBe("Copyright");
        expect(host.textContent).toContain("2999 lies in the future");
        expect(input("copyrights.0.yearOfCreation")
            .getAttribute("aria-invalid")).toBe("true");
    });

    it("removes a holder, but never the last one", async () => {
        await openEdit();
        await click("Copyright");
        await act(async () => {
            [...host.querySelectorAll("button")].filter((button) => {
                return button.textContent === "Remove";
            })[1].click();
            await Promise.resolve();
        });

        expect(input("copyrights.1.holder")).toBeNull();
        expect(button("Remove").disabled).toBe(true);
    });

    const ONLINE = {
        defaults: {
            maxRebuildBytes: 10 * 1024 ** 3, galeraMaxBytes: 1024 ** 3,
            nboLock: null, maxLockedBytes: 100 * 1024 ** 2, lockWait: 5,
            maxRetries: 3,
        },
        setting: { enabled: true, lockWait: 10 },
        tables: ["orders"],
    };

    const openOnline = (): Promise<void> => {
        return open({
            kind: "edit", title: "Edit MSM Project - sakila", project: PROJECT,
            values: editDefaults(PROJECT, LIST_DEFAULTS, ONLINE.setting),
            folders: [], onlineAlter: ONLINE,
        });
    };

    it("sets the project's online schema change defaults on a tab", async () => {
        await openOnline();
        await click("Online Schema Change");

        expect(currentPage()).toBe("Online Schema Change");
        expect(input("onlineAlter.enabled").value).toBe("on");
        expect(input("onlineAlter.lockWait").value).toBe("10");
        expect(input("onlineAlter.maxRebuildBytes").placeholder)
            .toBe("10 GiB");
        expect(host.textContent).toContain("orders has settings of its own");

        await change("onlineAlter.maxRebuildBytes", "2 GiB");
        await change("onlineAlter.nboLock", "SHARED");
        await click("Update");

        expect(submitted()).toEqual([{
            type: "submit",
            values: expect.objectContaining({
                onlineAlter: {
                    ...textsOf(ONLINE.setting), maxRebuildBytes: "2 GiB",
                    nboLock: "SHARED",
                },
            }) as unknown,
        }]);
    });

    it("turns the limits off with online ALTER TABLE", async () => {
        await openOnline();
        await click("Online Schema Change");
        await change("onlineAlter.enabled", "off");

        expect(input("onlineAlter.lockWait").disabled).toBe(true);
        expect(input("onlineAlter.nboLock").disabled).toBe(true);
    });

    it("keeps a value msm refuses open to mending, online ALTER off",
        async () => {
            await openOnline();
            await click("Online Schema Change");
            await change("onlineAlter.lockWait", "0");
            await change("onlineAlter.enabled", "off");

            expect(input("onlineAlter.lockWait").disabled).toBe(false);
            expect(input("onlineAlter.maxRetries").disabled).toBe(true);
        });

    it("refuses a value that is no size, on its tab", async () => {
        await openOnline();
        await click("Online Schema Change");
        await change("onlineAlter.galeraMaxBytes", "lots");
        await click("Project");
        await click("Update");

        expect(submitted()).toEqual([]);
        expect(currentPage()).toBe("Online Schema Change");
        expect(host.textContent).toContain('"lots" is no size');
    });

    it("says why the tab has no values, msm giving none", async () => {
        await open({
            kind: "edit", title: "Edit MSM Project - sakila", project: PROJECT,
            values: editDefaults(PROJECT, LIST_DEFAULTS), folders: [],
            onlineAlterProblem: "needs a newer msm",
        });
        await click("Online Schema Change");

        expect(host.textContent).toContain("needs a newer msm");
        expect(input("onlineAlter.enabled")).toBeNull();
    });

    it("refuses a development version below the last release", async () => {
        await openEdit();
        await change("developmentVersion", "0.9.9");
        await click("Update");

        expect(submitted()).toEqual([]);
        expect(host.textContent).toContain("cannot be lower than the last "
            + "released one, 1.0.0");
    });

    it("shows a problem on another tab by going to it", async () => {
        await openEdit();
        await change("developmentVersion", "0.9.9");
        await click("MSM Projects View");
        await click("Update");

        expect(submitted()).toEqual([]);
        expect(currentPage()).toBe("Project");
        expect(input("developmentVersion").getAttribute("aria-invalid"))
            .toBe("true");
    });
});

describe("MsmDialog, New MSM Project from Schema", () => {
    beforeEach(() => {
        host = document.createElement("div");
        document.body.append(host);
        posted.length = 0;
    });

    afterEach(() => {
        render(null, host);
        host.remove();
    });

    const LIVE: IMsmLiveSchema = {
        schema: "sakila",
        tables: [{ name: "actor", comment: "", triggers: ["actor_bi"] },
            { name: "film", comment: "Films", triggers: [] }],
        views: [{ name: "actor_info", comment: "", reads: [
            { kind: "tables", name: "actor" },
            { kind: "tables", name: "film" }] }],
        procedures: [], functions: [],
        triggers: [{ name: "actor_bi", table: "actor" }],
        events: [], sequences: [],
        schema_version: "1.0.0",
        left_out: ["msm_schema_version"],
    };

    const openImport = (): Promise<void> => {
        return open({
            kind: "import", title: "New MSM Project from Schema - sakila",
            values: importDefaults("mariadb://root@a:3306", LIVE, "/work"),
            licenses: ["None", "MIT"], liveSchema: LIVE,
            source: "root@a:3306",
        });
    };

    const object = (kind: string, name: string): HTMLInputElement => {
        return host.querySelector(
            `input[name='objects.${kind}'][value='${name}']`)!;
    };

    const tick = async (element: HTMLInputElement, on: boolean,
    ): Promise<void> => {
        await act(async () => {
            element.checked = on;
            element.dispatchEvent(new Event("change", { bubbles: true }));
            await Promise.resolve();
        });
    };

    it("starts on the schema's objects, every one ticked, the kinds it has "
        + "only", async () => {
        await openImport();

        expect(currentPage()).toBe("Schema Objects");
        expect([...host.querySelectorAll("legend")].map((legend) => {
            return legend.textContent;
        })).toEqual(["Tables (2)", "Views (1)"]);
        expect(object("tables", "actor").checked).toBe(true);
        expect(object("views", "actor_info").checked).toBe(true);
        // Triggers are named with their table, not ticked of their own.
        expect(host.textContent).toContain("Triggers, with the table: "
            + "actor_bi");
        expect(host.querySelector("input[name='objects.triggers']")).toBeNull();
        expect(host.textContent).toContain("deployed by msm at version 1.0.0");
        expect(host.textContent).toContain("msm_schema_version");
    });

    it("ticks a kind as a whole, and refuses an import of nothing",
        async () => {
            await openImport();
            await tick(input("objects.tables.all"), false);
            expect(object("tables", "actor").checked).toBe(false);
            expect(object("tables", "film").checked).toBe(false);
            await tick(object("views", "actor_info"), false);

            await click("Next");
            expect(currentPage()).toBe("Schema Objects");
            expect(host.textContent).toContain("Tick the objects to import.");

            await tick(object("tables", "film"), true);
            expect(input("objects.tables.all").checked).toBe(false);
            // Some of the kind ticked: neither ticked nor not.
            expect(input("objects.tables.all").indeterminate).toBe(true);
            await click("Next");
            expect(currentPage()).toBe("Project");
        });

    it("shows the schema's name, which it cannot change, and sends the "
        + "objects ticked", async () => {
        await openImport();
        await tick(object("tables", "actor"), false);
        await click("Next");

        expect(input("schemaName").value).toBe("sakila");
        expect(input("schemaName").disabled).toBe(true);
        expect(input("allowSpecialChars")).toBeNull();
        await change("copyrightHolder", "Ada");
        await toLastPage();
        await click("Create Project");

        expect(submitted()).toEqual([{ type: "submit", values:
            expect.objectContaining({
                schemaName: "sakila", copyrightHolder: "Ada",
                objects: { tables: ["film"], sequences: [],
                    views: ["actor_info"], procedures: [], functions: [],
                    events: [] },
            }) }]);
    });

    it("notes under a ticked view what it reads that is not ticked",
        async () => {
            await openImport();
            const note = (): string | undefined => {
                return host.querySelector(".msm-reads")?.textContent
                    ?? undefined;
            };
            expect(note()).toBeUndefined();

            await tick(object("tables", "film"), false);
            expect(note()).toBe("Reads the table film, not ticked: the "
                + "project will not deploy the view without it.");
            await tick(object("tables", "actor"), false);
            expect(note()).toBe("Reads the table actor and the table film, "
                + "not ticked: the project will not deploy the view without "
                + "them.");

            // A note, not a problem: Next goes on.
            await click("Next");
            expect(currentPage()).toBe("Project");
            await click("Back");
            await tick(object("views", "actor_info"), false);
            expect(note()).toBeUndefined();
        });
});
