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

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
    configuration,
    mockExtensions,
    resetVscodeMock,
    Uri,
} from "../mocks/vscode.js";
import {
    customizationRules,
    readSqlColors,
    styleOf,
    type IThemeRule,
} from "../../webview/themeColors.js";

/** The rules of VS Code's "Dark 2026" that decide SQL, its include's first. */
const DARK_2026: IThemeRule[] = [
    // dark_plus / dark_modern, included.
    { scope: "keyword", settings: { foreground: "#569cd6" } },
    { scope: "constant.language", settings: { foreground: "#569cd6" } },
    { scope: ["string", "meta.embedded.assembly"],
        settings: { foreground: "#ce9178" } },
    // 2026-dark itself.
    { scope: ["constant", "variable.language", "entity"],
        settings: { foreground: "#79c0ff" } },
    { scope: ["entity.name", "meta.definition.variable"],
        settings: { foreground: "#ffa657" } },
    { scope: "keyword", settings: { foreground: "#ff7b72" } },
    { scope: ["string", "string punctuation.section.embedded source"],
        settings: { foreground: "#a5d6ff" } },
    { scope: ["markup.heading", "markup.heading entity.name"],
        settings: { foreground: "#79c0ff", fontStyle: "bold" } },
];

describe("styleOf", () => {
    it("resolves a scope as the editor does", () => {
        // The later rule of the same selector wins.
        expect(styleOf(DARK_2026, "keyword.other.reserved.sql"))
            .toEqual({ foreground: "#ff7b72" });
        // The more specific selector wins over a later, shorter one.
        expect(styleOf(DARK_2026, "constant.language.sql"))
            .toEqual({ foreground: "#569cd6" });
        // A selector naming an ancestor the token does not have misses.
        expect(styleOf(DARK_2026, "entity.name.identifier.quoted.sql"))
            .toEqual({ foreground: "#ffa657" });
        expect(styleOf(DARK_2026, "string.quoted.single.sql"))
            .toEqual({ foreground: "#a5d6ff" });
        expect(styleOf(DARK_2026, "comment.block.sql")).toEqual({});
    });

    it("takes colour and font style each from the best rule setting it",
        () => {
            expect(styleOf([
                { scope: "comment", settings: { foreground: "#111111" } },
                { scope: "comment.block", settings: { fontStyle: "italic" } },
                { scope: "source comment.block.sql - comment.line",
                    settings: { foreground: "#222222" } },
                { scope: "comment - comment.block",
                    settings: { foreground: "#333333" } },
            ], "comment.block.sql")).toEqual(
                { foreground: "#222222", fontStyle: "italic" });
        });
});

describe("customizationRules", () => {
    it("reads the shorthands and the TextMate rules", () => {
        const rules = customizationRules({
            keywords: "#123456",
            strings: { foreground: "#abcdef", fontStyle: "bold" },
            textMateRules: [{ scope: "entity.name",
                settings: { foreground: "#fedcba" } }],
            "[Other Theme]": { keywords: "#000000" },
        });
        expect(styleOf(rules, "keyword.other.reserved.sql"))
            .toEqual({ foreground: "#123456" });
        // The shorthand's exclusion keeps operators out.
        expect(styleOf(rules, "keyword.operator.sql")).toEqual({});
        expect(styleOf(rules, "string.quoted.single.sql"))
            .toEqual({ foreground: "#abcdef", fontStyle: "bold" });
        expect(styleOf(rules, "entity.name.identifier.sql"))
            .toEqual({ foreground: "#fedcba" });
        expect(customizationRules(undefined)).toEqual([]);
    });
});

describe("readSqlColors", () => {
    let folder: string;

    beforeEach(async () => {
        resetVscodeMock();
        mockExtensions.clear();
        folder = await mkdtemp(join(tmpdir(), "theme-"));
    });

    afterEach(async () => {
        await rm(folder, { recursive: true, force: true });
    });

    it("reads the theme in use, its includes and the customizations",
        async () => {
            // JSON with comments and a trailing comma, as themes are.
            await writeFile(join(folder, "base.json"), `{
                // the included theme
                "tokenColors": [
                    { "scope": "constant.language",
                      "settings": { "foreground": "#569cd6" } },
                ],
            }`);
            await writeFile(join(folder, "dark.json"), JSON.stringify({
                include: "./base.json",
                tokenColors: [
                    { scope: "constant", settings: { foreground: "#79c0ff" } },
                    { scope: "keyword", settings: { foreground: "#ff7b72" } },
                ],
            }));
            mockExtensions.set("vscode.theme-defaults", {
                extensionUri: Uri.file(folder),
                packageJSON: { contributes: { themes: [
                    { id: "Dark 2026", label: "%dark%", path: "./dark.json" },
                ] } },
            });
            configuration.set("workbench.colorTheme", "Dark 2026");
            configuration.set("editor.tokenColorCustomizations", {
                "[Dark 2026]": { strings: "#a5d6ff" },
            });
            configuration.set(
                "editor.bracketPairColorization.enabled", false);

            expect(await readSqlColors()).toEqual({
                styles: {
                    keyword: { foreground: "#ff7b72" },
                    // No keyword.operator rule: the keyword one covers it.
                    operator: { foreground: "#ff7b72" },
                    constant: { foreground: "#569cd6" },
                    number: { foreground: "#79c0ff" },
                    string: { foreground: "#a5d6ff" },
                    doubleString: { foreground: "#a5d6ff" },
                    restPath: { foreground: "#a5d6ff" },
                },
                bracketPairs: false,
                independentBracketPools: false,
            });
        });

    it("gives no styles for a theme it cannot find", async () => {
        configuration.set("workbench.colorTheme", "Missing");
        const colors = await readSqlColors();
        expect(colors.styles).toEqual({});
        expect(colors.bracketPairs).toBe(true);
    });
});
