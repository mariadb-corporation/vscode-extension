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
import { SchemaEditor } from "../src/schemaEditor/SchemaEditor.js";
import type { SchemaEditorHostMessage }
    from "../../src/schemaEditor/schemaEditorProtocol.js";
import type {
    ISchemaEditorData,
    ISchemaFields,
} from "../../src/schemaEditor/schemaFields.js";

let host: HTMLDivElement;

const WORLD: ISchemaFields = {
    name: "world", charset: "utf8mb4", collation: "utf8mb4_bin", comment: "",
};

const dataOf = (
    original?: ISchemaFields,
    commentSupported = true,
): ISchemaEditorData => {
    return {
        connectionLabel: "root@localhost:3310",
        ...(original === undefined ? {} : { original }),
        collations: [
            { charset: "latin1", collation: "latin1_swedish_ci" },
            { charset: "utf8mb4", collation: "utf8mb4_bin" },
            { charset: "utf8mb4", collation: "utf8mb4_uca1400_ai_ci" },
        ],
        serverCharset: "utf8mb4",
        serverCollation: "utf8mb4_uca1400_ai_ci",
        commentSupported,
    };
};

const send = async (message: SchemaEditorHostMessage): Promise<void> => {
    await act(async () => {
        window.dispatchEvent(new MessageEvent("message", { data: message }));
        await Promise.resolve();
    });
};

const mount = async (data?: ISchemaEditorData): Promise<void> => {
    await act(async () => {
        render(<SchemaEditor />, host);
        await Promise.resolve();
    });
    if (data !== undefined) {
        await send({ type: "load", data });
    }
};

const input = (id: string): HTMLInputElement => {
    return host.querySelector<HTMLInputElement>(`#${id}`)!;
};

const select = (id: string): HTMLSelectElement => {
    return host.querySelector<HTMLSelectElement>(`#${id}`)!;
};

const type = async (id: string, value: string): Promise<void> => {
    await act(async () => {
        input(id).value = value;
        input(id).dispatchEvent(new Event("input", { bubbles: true }));
        await Promise.resolve();
    });
};

const pick = async (id: string, value: string): Promise<void> => {
    await act(async () => {
        select(id).value = value;
        select(id).dispatchEvent(new Event("change", { bubbles: true }));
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

const click = async (label: string): Promise<void> => {
    await act(async () => {
        button(label).click();
        await Promise.resolve();
    });
};

const sql = (): string => {
    return host.querySelector("pre.sql")?.textContent ?? "";
};

describe("SchemaEditor", () => {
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
        expect(host.textContent).toContain("Reading the server…");
    });

    it("starts a new schema on its name, with nothing to apply yet",
        async () => {
            await mount(dataOf());

            expect(document.activeElement).toBe(input("schema-name"));
            expect(input("schema-name").disabled).toBe(false);
            expect(button("Apply").disabled).toBe(true);
            expect(sql()).toBe("");
            // Not a problem before anything was typed.
            expect(host.querySelector(".warning")).toBeNull();
            expect(select("schema-charset").options[0]!.textContent)
                .toBe("Server default (utf8mb4)");
            expect(select("schema-collation").disabled).toBe(true);
        });

    it("previews the CREATE SCHEMA as it is typed, and applies it",
        async () => {
            await mount(dataOf());
            await type("schema-name", "shop");
            await pick("schema-charset", "utf8mb4");
            await pick("schema-collation", "utf8mb4_bin");
            await type("schema-comment", "The shop");

            expect(sql()).toBe("CREATE SCHEMA `shop`\n"
                + "    CHARACTER SET utf8mb4\n    COLLATE utf8mb4_bin\n"
                + "    COMMENT 'The shop';");
            expect(host.querySelector(".badge")?.textContent)
                .toBe("1 statement");
            posted.length = 0;

            await click("Apply");

            expect(posted).toEqual([{ type: "apply", fields: { name: "shop",
                charset: "utf8mb4", collation: "utf8mb4_bin",
                comment: "The shop" } }]);
            expect(button("Applying…").disabled).toBe(true);
        });

    it("offers a character set's own collations, and drops the one picked "
        + "when the character set changes", async () => {
        await mount(dataOf());
        await type("schema-name", "shop");
        await pick("schema-charset", "utf8mb4");
        await pick("schema-collation", "utf8mb4_bin");
        await pick("schema-charset", "latin1");

        expect([...select("schema-collation").options].map((option) => {
            return option.value;
        })).toEqual(["", "latin1_swedish_ci"]);
        expect(sql()).toBe("CREATE SCHEMA `shop`\n    CHARACTER SET latin1;");
    });

    it("names an emptied name as the problem", async () => {
        await mount(dataOf());
        await type("schema-name", "shop");
        await type("schema-name", "");

        expect(host.querySelector(".warning")?.textContent)
            .toBe("The schema needs a name.");
        expect(host.querySelector(".badge")?.textContent).toBe("Not ready");
        expect(button("Apply").disabled).toBe(true);
    });

    it("keeps a schema's name as it is, and alters what changed",
        async () => {
            await mount(dataOf(WORLD));

            expect(input("schema-name").disabled).toBe(true);
            expect(input("schema-name").value).toBe("world");
            expect(host.textContent).toContain(
                "MariaDB cannot rename a schema.");
            expect(document.activeElement).toBe(select("schema-charset"));
            // A schema has a character set: none is left to the server.
            expect([...select("schema-charset").options].map((option) => {
                return option.value;
            })).toEqual(["latin1", "utf8mb4"]);
            expect(host.querySelector(".badge")?.textContent)
                .toBe("No changes");
            expect(button("Apply").disabled).toBe(true);

            await type("schema-comment", "Countries");

            expect(sql()).toBe(
                "ALTER SCHEMA `world`\n    COMMENT 'Countries';");
            expect(button("Apply").disabled).toBe(false);
        });

    it("has no comment where the server keeps none", async () => {
        await mount(dataOf(undefined, false));

        expect(host.querySelector("#schema-comment")).toBeNull();
    });

    it("shows why an Apply failed, and lets it be tried again",
        async () => {
            await mount(dataOf());
            await type("schema-name", "shop");
            await click("Apply");
            await send({ type: "applyFailed", message: "Access denied" });
            await send({ type: "busy", busy: false });

            expect(host.querySelector(".outcome.failed")?.textContent)
                .toBe("Access denied");
            expect(button("Apply").disabled).toBe(false);
        });

    it("cancels from its button and on Escape", async () => {
        await mount(dataOf());
        posted.length = 0;

        await click("Cancel");
        await act(async () => {
            input("schema-name").dispatchEvent(new KeyboardEvent("keydown",
                { key: "Escape", bubbles: true }));
            await Promise.resolve();
        });

        expect(posted).toEqual([{ type: "cancel" }, { type: "cancel" }]);
    });

    it("applies on Enter in a field", async () => {
        await mount(dataOf());
        await type("schema-name", "shop");
        posted.length = 0;

        await act(async () => {
            input("schema-name").dispatchEvent(new KeyboardEvent("keydown",
                { key: "Enter", bubbles: true }));
            await Promise.resolve();
        });

        expect(posted).toEqual([{ type: "apply", fields: { name: "shop",
            charset: "", collation: "", comment: "" } }]);
    });

    it("offers to close where the server could not be read", async () => {
        await mount();
        await send({ type: "loadFailed", message: "down" });
        posted.length = 0;

        expect(host.textContent).toContain("down");
        await click("Close");

        expect(posted).toEqual([{ type: "cancel" }]);
    });
});
