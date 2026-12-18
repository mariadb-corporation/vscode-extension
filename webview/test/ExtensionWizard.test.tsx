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
import { ExtensionWizard } from "../src/ExtensionWizard.js";
import type { IMsmExtension } from "../../src/mcp/msmApi.js";
import type {
    ExtensionHostMessage,
    IExtensionLoadMessage,
} from "../../src/msm/extensionProtocol.js";
import { namesOf } from "../../src/msm/extensionWizard.js";

let host: HTMLDivElement;

const AUDIT: IMsmExtension = {
    extension: "msmCoreExt.generateAuditLogTriggers",
    caption: "Audit log triggers",
    description: "Writes triggers that log every change.",
    icon: "history",
    targets: ["project", "schema", "table"],
    objects: { kinds: ["tables"], default: "all" },
    object: null,
    diagram: null,
    parameters: [{ name: "row_id_type", type: "string", required: false,
        default: "UUID", caption: "Row id type",
        choices: ["UUID", "BIGINT", "VARCHAR(255)"] }],
    last_run: null,
    stale: false,
};

const LOAD: IExtensionLoadMessage = {
    type: "load",
    schema: "shop",
    item: { kind: "schema" },
    itemLabel: "the schema shop",
    extensions: [AUDIT],
    problems: [],
    names: namesOf({ tables: [{ name: "orders" }, { name: "customer" },
        { name: "staff" }] } as never),
    triggerTables: {},
};

const send = async (message: ExtensionHostMessage): Promise<void> => {
    await act(async () => {
        window.dispatchEvent(new MessageEvent("message", { data: message }));
        await Promise.resolve();
    });
};

const open = async (load: Partial<IExtensionLoadMessage> = {}): Promise<void> => {
    await act(async () => {
        render(<ExtensionWizard />, host);
        await Promise.resolve();
    });
    await send({ ...LOAD, ...load });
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

const click = async (element: HTMLElement): Promise<void> => {
    await act(async () => {
        element.click();
        await Promise.resolve();
    });
};

/** @param index The offered extension to pick, in the list's order. */
const pick = async (index = 0): Promise<void> => {
    await click([...host.querySelectorAll<HTMLButtonElement>(
        "button.msm-extension-entry")][index]!);
};

const box = (name: string): HTMLInputElement => {
    return host.querySelector<HTMLInputElement>(
        `input[name="objects.tables"][value="${name}"]`)!;
};

const runs = () => {
    return posted.filter((message) => {
        return (message as { type: string }).type === "run";
    });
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

describe("MSM Extension wizard", () => {
    it("lists the one extension offered first, every table ticked on a "
        + "first run once picked, and runs on the whole selection, staying "
        + "on it after", async () => {
        await open();
        // The list first, one extension in it too: nothing to run yet.
        expect(host.querySelector("h2")).toBeNull();
        expect(() => { return button("Run"); }).toThrow();
        expect(host.querySelector(".msm-extension-entry")?.textContent)
            .toContain("Audit log triggers");

        await pick();
        expect(host.querySelector("h2")?.textContent)
            .toContain("Audit log triggers");
        expect(host.textContent).toContain("Not run on shop yet.");
        expect(["orders", "customer", "staff"].map((name) => {
            return box(name).checked;
        })).toEqual([true, true, true]);
        expect(host.querySelector<HTMLSelectElement>(
            "select[name=\"row_id_type\"]")!.value).toBe("UUID");

        await click(button("Run"));
        expect(runs()).toEqual([{ type: "run", extension: AUDIT.extension,
            caption: AUDIT.caption,
            selection: { objects: { tables: ["orders", "customer", "staff"] } },
            options: { row_id_type: "UUID" } }]);

        // Read again after the run: the same extension stays picked.
        await send(LOAD);
        expect(host.querySelector("h2")?.textContent)
            .toContain("Audit log triggers");
        await click(button("Back"));
        expect(host.querySelector("h2")).toBeNull();
    });

    it("starts from the last run, adds the table it was opened on, and says "
        + "what unticking takes away", async () => {
        await open({ item: { kind: "table", name: "staff" },
            itemLabel: "the table staff",
            extensions: [{ ...AUDIT, stale: true, last_run: {
                objects: { tables: ["orders", "customer", "gone"] },
                object: null, diagram: null,
                options: { row_id_type: "BIGINT" } } }] });
        await pick();

        expect(host.textContent).toContain("shop changed since the last run");
        expect(["orders", "customer", "staff"].map((name) => {
            return box(name).checked;
        })).toEqual([true, true, true]);
        expect(host.textContent).toContain(
            "No longer in the schema, left out of the run: gone.");
        expect(host.querySelector(".message.warning")).toBeNull();

        await click(box("customer"));
        expect(host.querySelector(".message.warning")?.textContent).toBe(
            "1 table (customer) will lose what the last run generated for it.");

        await click(button("Run"));
        expect(runs()).toEqual([{ type: "run", extension: AUDIT.extension,
            caption: AUDIT.caption,
            selection: { objects: { tables: ["orders", "staff"] } },
            options: { row_id_type: "BIGINT" },
            removal: "1 table (customer) will lose what the last run "
                + "generated for it." }]);
    });

    it("lists the extensions offered where there are several, and the "
        + "definitions msm would not offer", async () => {
        await open({ extensions: [AUDIT, { ...AUDIT, extension: "other",
            caption: "Other", description: "Does more." }],
        problems: ["broken.fn: targets names no kind"] });

        expect(host.querySelector("button.msm-extension-entry")).not.toBeNull();
        expect(() => { return button("Run"); }).toThrow();
        expect(host.textContent).toContain(
            "1 MSM extension definition could not be offered");

        await pick(1);
        expect(host.querySelector("h2")?.textContent).toContain("Other");
        await click(button("Back"));
        expect(host.querySelector("h2")).toBeNull();
    });

    it("takes a folder typed or picked with Browse, from the last run's",
        async () => {
            await open({ extensions: [{ ...AUDIT, parameters: [{
                name: "directory", type: "string", required: true,
                caption: "Directory", input: "directory" }],
            last_run: { objects: null, object: null, diagram: null,
                options: { directory: "docs" } } }] });
            await pick();
            const field = host.querySelector<HTMLInputElement>(
                "input[name=\"directory\"]")!;
            expect(field.value).toBe("docs");

            await click(button("Browse..."));
            expect(posted.at(-1)).toEqual({ type: "browse",
                name: "directory", current: "docs" });
            await send({ type: "browsed", name: "directory",
                path: "/out/docs" });
            expect(field.value).toBe("/out/docs");

            await click(button("Run"));
            expect(runs().at(-1)).toMatchObject(
                { options: { directory: "/out/docs" } });
        });

    it("refuses a required value left empty before anything is sent", async () => {
        await open({ extensions: [{ ...AUDIT, parameters: [{ name: "prefix",
            type: "string", required: true, caption: "Prefix" }] }] });
        await pick();

        await click(button("Run"));

        expect(runs()).toEqual([]);
        expect(host.textContent).toContain("Prefix needs a value.");
    });

    it("runs on a diagram with its selected figures, their tables ticked "
        + "with the last run's", async () => {
        const onDiagram = { ...AUDIT, targets: ["diagram"], diagram: {},
            last_run: { objects: { tables: ["orders"] }, object: null,
                diagram: { name: "Main" }, options: {} } };
        await open({ extensions: [onDiagram], item: { kind: "diagram",
            name: "Main", figures: ["f1"], objects: { tables: ["staff"] } },
        itemLabel: "the diagram Main (1 figure selected)" });
        await pick();

        expect(["orders", "customer", "staff"].map((name) => {
            return box(name).checked;
        })).toEqual([true, false, true]);
        await click(button("Run"));
        expect(runs()).toEqual([{ type: "run", extension: AUDIT.extension,
            caption: AUDIT.caption,
            selection: { objects: { tables: ["orders", "staff"] },
                diagram: { name: "Main", figures: ["f1"] } },
            options: { row_id_type: "UUID" } }]);
    });

    it("shows what a run did, its files as links", async () => {
        await open();
        await send({ type: "result",
            message: "3 tables have audit triggers.", warnings: ["Check x."],
            diagrams: ["Main"],
            files: [{ path: "/w/shop.msm.project/development/a.sql",
                label: "development/a.sql" }] });

        expect(host.textContent).toContain("3 tables have audit triggers.");
        expect(host.textContent).toContain("Check x.");
        expect(host.textContent).toContain("Diagrams changed: Main.");
        const link = host.querySelector<HTMLAnchorElement>(
            ".msm-extension-files a")!;
        expect(link.textContent).toBe("development/a.sql");
        await click(link);
        expect(posted.at(-1)).toEqual({ type: "openFile",
            path: "/w/shop.msm.project/development/a.sql" });
    });
});
