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

import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
    ScriptTemplateStore,
    templateNameProblem,
} from "../../objectScripts/scriptTemplates.js";

const store = (): { folder: string; templates: ScriptTemplateStore } => {
    const folder = mkdtempSync(join(tmpdir(), "script-templates-"));

    return { folder, templates: new ScriptTemplateStore(folder) };
};

describe("templateNameProblem", () => {
    it("takes a name a file can have", () => {
        expect(templateNameProblem("With audit columns")).toBeUndefined();
        expect(templateNameProblem("")).toBe("The template needs a name.");
        expect(templateNameProblem(" x")).toContain("space");
        expect(templateNameProblem("a/b")).toContain("/");
        expect(templateNameProblem("a:b")).toBeDefined();
        expect(templateNameProblem(".hidden")).toContain("dot");
        expect(templateNameProblem("x".repeat(101))).toContain("100");
    });

    it("refuses a name taken, case ignored", () => {
        expect(templateNameProblem("Audit", ["audit"]))
            .toBe("There is a template named Audit already.");
    });
});

describe("ScriptTemplateStore", () => {
    it("keeps a template as a file per kind and language", async () => {
        const { folder, templates } = store();
        let changes = 0;
        templates.onDidChange(() => { changes += 1; });

        const file = await templates.create(
            { kind: "view", language: "SQL", name: "Audit" }, "CREATE VIEW");

        expect(file).toBe(join(folder, "view", "sql", "Audit.sql"));
        expect(readFileSync(file, "utf8")).toBe("CREATE VIEW");
        expect(await templates.list("view", "SQL")).toEqual(["Audit"]);
        expect(await templates.list("function", "SQL")).toEqual([]);
        expect(await templates.read(
            { kind: "view", language: "SQL", name: "Audit" }))
            .toBe("CREATE VIEW");
        expect(changes).toBe(1);
    });

    it("lists the templates sorted", async () => {
        const { templates } = store();
        for (const name of ["b", "a", "c"]) {
            await templates.create({ kind: "event", language: "SQL", name }, "");
        }

        expect(await templates.list("event", "SQL")).toEqual(["a", "b", "c"]);
    });

    it("never overwrites a template", async () => {
        const { templates } = store();
        const audit = { kind: "view", language: "SQL", name: "Audit" } as const;
        await templates.create(audit, "first");

        await expect(templates.create({ ...audit, name: "audit" }, "second"))
            .rejects.toThrow("already");
        expect(await templates.read(audit)).toBe("first");
    });

    it("renames and deletes a template", async () => {
        const { templates } = store();
        const audit = { kind: "view", language: "SQL", name: "Audit" } as const;
        await templates.create(audit, "text");
        await templates.create({ ...audit, name: "Other" }, "");

        await expect(templates.rename(audit, "Other")).rejects.toThrow("already");
        const renamed = await templates.rename(audit, "Logged");
        expect(await templates.list("view", "SQL")).toEqual(["Logged", "Other"]);
        expect(readFileSync(renamed, "utf8")).toBe("text");

        await templates.delete({ ...audit, name: "Logged" });
        expect(existsSync(renamed)).toBe(false);
        expect(await templates.list("view", "SQL")).toEqual(["Other"]);
    });
});
