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

import { posted } from "../setup.js";
import { DiagramSetup } from "../../src/modeler/DiagramSetup.js";
import {
    newDiagramSetup,
    type IDiagramSetup,
} from "../../../src/modeler/diagramSetup.js";
import type {
    DiagramSetupHostMessage,
    IDiagramSetupData,
} from "../../../src/modeler/diagramSetupProtocol.js";
import {
    DEFAULT_PAGE_SETTINGS,
    printableSize,
} from "../../../src/modeler/pageSettings.js";

let host: HTMLDivElement;

const page = printableSize(DEFAULT_PAGE_SETTINGS);

const MAIN: IDiagramSetup = {
    ...newDiagramSetup("Main"),
    pages: { horizontal: 2, vertical: 1 },
};

/** Main's figures reach well into its second page across. */
const MAIN_DATA: IDiagramSetupData = {
    isNew: false,
    project: "shop.msm.project",
    setup: MAIN,
    others: ["Other"],
    extent: { width: page.width * 1.8, height: 100 },
};

const send = async (message: DiagramSetupHostMessage): Promise<void> => {
    await act(async () => {
        window.dispatchEvent(new MessageEvent("message", { data: message }));
        await Promise.resolve();
    });
};

const mount = async (data?: IDiagramSetupData): Promise<void> => {
    await act(async () => {
        render(<DiagramSetup />, host);
        await Promise.resolve();
    });
    if (data !== undefined) {
        await send({ type: "load", data });
    }
};

const element = <T extends HTMLElement>(id: string): T => {
    return host.querySelector<T>(`#${id}`)!;
};

const type = async (id: string, value: string): Promise<void> => {
    await act(async () => {
        const input = element<HTMLInputElement>(id);
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await Promise.resolve();
    });
};

const pick = async (id: string, value: string): Promise<void> => {
    await act(async () => {
        const select = element<HTMLSelectElement>(id);
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        await Promise.resolve();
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

const click = async (target: HTMLElement): Promise<void> => {
    await act(async () => {
        target.click();
        await Promise.resolve();
    });
};

const sheet = (label: string): HTMLButtonElement => {
    return host.querySelector<HTMLButtonElement>(
        `.sheet[aria-label="${label}"]`)!;
};

const applied = (): unknown[] => {
    return posted.filter((message) => {
        return (message as { type: string }).type === "apply";
    });
};

describe("DiagramSetup", () => {
    beforeEach(() => {
        host = document.createElement("div");
        document.body.append(host);
        posted.length = 0;
    });

    afterEach(() => {
        render(null, host);
        host.remove();
    });

    it("asks for its state, and says so while it waits", async () => {
        await mount();

        expect(posted).toEqual([{ type: "ready" }]);
        expect(host.textContent).toContain("Reading the diagram…");
    });

    it("creates a new diagram as it is offered", async () => {
        await mount({ isNew: true, project: "shop.msm.project",
            setup: newDiagramSetup("Diagram 2"), others: ["Diagram 1"] });

        expect(host.querySelector("h1")?.textContent)
            .toBe("New Schema Diagram");
        expect(element<HTMLInputElement>("diagram-name").value)
            .toBe("Diagram 2");

        await click(button("Create"));

        expect(applied()).toEqual([{ type: "apply",
            setup: newDiagramSetup("Diagram 2") }]);
    });

    it("applies nothing before something changed", async () => {
        await mount(MAIN_DATA);

        expect(button("Apply").disabled).toBe(true);

        await type("diagram-description", "The orders");

        expect(button("Apply").disabled).toBe(false);
    });

    it("picks the pages from the sheets, too few for the figures not", async () => {
        await mount(MAIN_DATA);

        // Within the pages chosen it is filled, though no end of them.
        const inChosen = sheet("1 × 1 page of A4 portrait");
        expect(inChosen.disabled).toBe(true);
        expect(inChosen.classList.contains("too-small")).toBe(false);
        const tooSmall = sheet("1 × 2 pages of A4 portrait");
        expect(tooSmall.disabled).toBe(true);
        expect(tooSmall.classList.contains("too-small")).toBe(true);
        expect(element<HTMLSelectElement>("pages-horizontal")
            .querySelector<HTMLOptionElement>("option[value='1']")!.disabled)
            .toBe(true);

        await click(sheet("3 × 2 pages of A4 portrait"));

        expect(element<HTMLSelectElement>("pages-horizontal").value).toBe("3");
        expect(element<HTMLSelectElement>("pages-vertical").value).toBe("2");

        await click(button("Apply"));

        expect(applied()).toEqual([{ type: "apply", setup: { ...MAIN,
            pages: { horizontal: 3, vertical: 2 } } }]);
    });

    it("grows the pages where another paper needs more", async () => {
        await mount(MAIN_DATA);

        await pick("paper-size", "A5");

        // A5's printable area is narrower: the figures need 3 across.
        expect(element<HTMLSelectElement>("pages-horizontal").value).toBe("3");
        expect(sheet("3 × 1 pages of A5 portrait")).toBeTruthy();
    });

    it("grows the pages from those chosen, not from a margin typed on "
        + "the way", async () => {
        await mount(MAIN_DATA);

        await type("margin-marginLeft", "150");
        expect(Number(element<HTMLSelectElement>("pages-horizontal").value))
            .toBeGreaterThan(2);

        await type("margin-marginLeft", "15");
        expect(element<HTMLSelectElement>("pages-horizontal").value).toBe("2");
    });

    it("says what keeps it from applying", async () => {
        await mount(MAIN_DATA);

        await type("diagram-name", "other");

        expect(host.textContent).toContain(
            "The project has a diagram other already.");
        expect(button("Apply").disabled).toBe(true);

        await type("diagram-name", "Orders");
        await type("margin-marginTop", "");

        expect(host.textContent).toContain(
            "The top margin needs to be a number of millimetres");
        expect(button("Apply").disabled).toBe(true);
    });

    it("sets the table figures' section options", async () => {
        await mount(MAIN_DATA);

        await click(host.querySelector<HTMLInputElement>(
            "input[name='showIndexes']")!);
        await click(button("Apply"));

        expect(applied()).toEqual([{ type: "apply",
            setup: { ...MAIN, showIndexes: true } }]);
    });

    it("shows msm's refusal and stays", async () => {
        await mount(MAIN_DATA);
        await type("diagram-description", "x");
        await click(button("Apply"));
        await send({ type: "busy", busy: false });
        await send({ type: "applyFailed", message: "refused" });

        expect(host.textContent).toContain("refused");
    });
});
