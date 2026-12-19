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

/**
 * How the active colour theme colours SQL, for the webviews: they get the
 * theme's workbench colours as CSS variables, but not its token colours.
 * The theme's file is read as VS Code reads it (its `include`s, then
 * `editor.tokenColorCustomizations`), and its rules are matched against
 * the scopes our grammar gives each class of token.
 */

import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { parse } from "jsonc-parser";
import * as vscode from "vscode";

import {
    SQL_TOKEN_SCOPES,
    type ISqlColors,
    type ISqlTokenStyle,
    type SqlTokenClass,
} from "./sqlTokens.js";

/** One `tokenColors` rule of a theme. */
export interface IThemeRule {
    scope?: string | string[];
    settings?: { foreground?: unknown; fontStyle?: unknown };
}

/** The grammar's scope name: the root every token's scope sits in. */
const ROOT_SCOPE = "source.mariadb-sql";

/**
 * @param part One scope of a selector.
 * @param scope A scope.
 *
 * @returns Whether the selector's scope covers it: the same, or a prefix
 *          of it at a dot.
 */
const covers = (part: string, scope: string): boolean => {
    return scope === part || scope.startsWith(`${part}.`);
};

/**
 * @param selector One selector of a rule: scopes separated by blanks, the
 *                 last one the token's, each before it one of its
 *                 ancestors'; maybe with ` - ` exclusions after it.
 * @param scope The token's scope.
 *
 * @returns How well it matches, higher for more segments in its last
 *          scope, then for naming an ancestor; undefined for no match.
 */
const matchSelector = (selector: string, scope: string): number | undefined => {
    const [path, ...excluded] = selector.split(/\s+-\s+/u);
    const parts = path.trim().split(/\s+/u);
    // The only ancestor a token of ours has is the grammar's root.
    const [ancestor, last] = parts.length === 1 ? [undefined, parts[0]] : parts;
    if (parts.length > 2 || last === "" || !covers(last, scope)
        || (ancestor !== undefined && !covers(ancestor, ROOT_SCOPE))
        || excluded.some((part) => { return covers(part.trim(), scope); })) {
        return undefined;
    }

    return last.split(".").length * 2 + (ancestor === undefined ? 0 : 1);
};

/**
 * The style a theme's rules give a scope, as TextMate themes resolve it:
 * the most specific selector wins, then the later rule; the colour and the
 * font style each from the best rule that sets it.
 *
 * @param rules The rules, in the order they apply.
 * @param scope The scope.
 *
 * @returns The style; empty where no rule matches.
 */
export const styleOf = (rules: readonly IThemeRule[], scope: string):
    ISqlTokenStyle => {
    const style: ISqlTokenStyle = {};
    const best = { foreground: -1, fontStyle: -1 };
    for (const rule of rules) {
        const scopes = typeof rule.scope === "string"
            ? rule.scope.split(",") : rule.scope ?? [];
        for (const selector of scopes) {
            const score = matchSelector(selector.trim(), scope);
            for (const key of ["foreground", "fontStyle"] as const) {
                const value = rule.settings?.[key];
                // At the same score, the later rule wins.
                if (score !== undefined && typeof value === "string"
                    && score >= best[key]) {
                    best[key] = score;
                    style[key] = value;
                }
            }
        }
    }

    return style;
};

/**
 * The scopes VS Code gives `editor.tokenColorCustomizations`' shorthands
 * (its `tokenClassificationRegistry` and theme service); copied, as no API
 * gives them.
 */
const SHORTHAND_SCOPES: Record<string, string[]> = {
    comments: ["comment", "punctuation.definition.comment"],
    strings: ["string", "meta.embedded.assembly"],
    keywords: ["keyword - keyword.operator", "keyword.control", "storage",
        "storage.type"],
    numbers: ["constant.numeric"],
    types: ["entity.name.type", "entity.name.class", "support.type",
        "support.class"],
    functions: ["entity.name.function", "support.function"],
    variables: ["variable", "entity.name.variable"],
};

/**
 * @param customizations `editor.tokenColorCustomizations`, or its part
 *                       for one theme.
 *
 * @returns Its rules, in the order they apply after the theme's.
 */
export const customizationRules = (customizations: unknown): IThemeRule[] => {
    if (typeof customizations !== "object" || customizations === null) {
        return [];
    }
    const rules: IThemeRule[] = [];
    for (const [key, value] of Object.entries(customizations)) {
        const scope = SHORTHAND_SCOPES[key];
        if (scope !== undefined && (typeof value === "string"
            || (typeof value === "object" && value !== null))) {
            rules.push({ scope, settings: typeof value === "string"
                ? { foreground: value } : value });
        }
    }
    const textMate = (customizations as { textMateRules?: unknown })
        .textMateRules;

    return Array.isArray(textMate)
        ? [...rules, ...textMate as IThemeRule[]] : rules;
};

/**
 * @param rules A theme's rules, customizations last.
 *
 * @returns The style of each class of token; a class with none left out.
 */
export const stylesOf = (rules: readonly IThemeRule[]):
    ISqlColors["styles"] => {
    const styles: ISqlColors["styles"] = {};
    for (const [type, scope] of Object.entries(SQL_TOKEN_SCOPES)) {
        const style = styleOf(rules, scope);
        if (Object.keys(style).length > 0) {
            styles[type as SqlTokenClass] = style;
        }
    }

    return styles;
};

/**
 * @param path A theme file.
 * @param seen The files read on the way to it, against an include cycle.
 *
 * @returns Its `tokenColors`, after those of what it includes. A file that
 *          cannot be read, or a `.tmTheme`, gives none.
 */
const readRules = async (path: string, seen = new Set<string>()):
    Promise<IThemeRule[]> => {
    if (seen.has(path) || !path.endsWith(".json")) {
        return [];
    }
    seen.add(path);
    try {
        const theme = parse(await readFile(path, "utf8")) as {
            include?: unknown;
            tokenColors?: unknown;
        } | undefined;
        const included = typeof theme?.include === "string"
            ? await readRules(join(dirname(path), theme.include), seen) : [];

        return Array.isArray(theme?.tokenColors)
            ? [...included, ...theme.tokenColors as IThemeRule[]] : included;
    } catch {
        return [];
    }
};

/** The setting naming the theme for each kind, where it follows the system. */
const PREFERRED_THEMES: Record<vscode.ColorThemeKind, string> = {
    [vscode.ColorThemeKind.Light]: "preferredLightColorTheme",
    [vscode.ColorThemeKind.Dark]: "preferredDarkColorTheme",
    [vscode.ColorThemeKind.HighContrast]: "preferredHighContrastColorTheme",
    [vscode.ColorThemeKind.HighContrastLight]:
        "preferredHighContrastLightColorTheme",
};

/** A colour theme an extension contributes. */
interface IContributedTheme {
    id?: string;
    label?: string;
    path?: string;
    /** `vs`, `vs-dark`, `hc-black` or `hc-light`. */
    uiTheme?: string;
}

/**
 * @param name A colour theme's name, as the settings give it.
 *
 * @returns The theme, by id or label, with its file: from the extension
 *          that contributes it, built-in ones too.
 */
const contributedTheme = (name: string):
    { theme: IContributedTheme; file?: string } | undefined => {
    for (const extension of vscode.extensions.all) {
        const themes = (extension.packageJSON as {
            contributes?: { themes?: IContributedTheme[] };
        }).contributes?.themes ?? [];
        const theme = themes.find((each) => {
            return each.id === name || each.label === name;
        });
        if (theme !== undefined) {
            return { theme, file: theme.path === undefined ? undefined
                : join(extension.extensionUri.fsPath, theme.path) };
        }
    }

    return undefined;
};

/**
 * @returns The name of the colour theme in use: a preferred one where the
 *          theme follows the system's, else `workbench.colorTheme`, its
 *          default where unset. A high contrast theme in use that the
 *          setting does not name came from the system's high contrast
 *          (`window.autoDetectHighContrast`): its preferred one.
 */
const activeThemeName = (): string | undefined => {
    const workbench = vscode.workspace.getConfiguration("workbench");
    const window = vscode.workspace.getConfiguration("window");
    const { kind } = vscode.window.activeColorTheme;
    if (window.get<boolean>("autoDetectColorScheme") === true) {
        return workbench.get<string>(PREFERRED_THEMES[kind]);
    }
    const configured = workbench.get<string>("colorTheme");
    const highContrast = kind === vscode.ColorThemeKind.HighContrast
        || kind === vscode.ColorThemeKind.HighContrastLight;
    const configuredUi = configured === undefined ? undefined
        : contributedTheme(configured)?.theme.uiTheme;
    if (highContrast && window.get<boolean>("autoDetectHighContrast") !== false
        && configuredUi?.startsWith("hc-") !== true) {
        return workbench.get<string>(PREFERRED_THEMES[kind]);
    }

    return configured;
};

/**
 * @param name A colour theme's name, as the settings give it.
 *
 * @returns Its file: from the extension that contributes it, built-in
 *          ones too, by id or label.
 */
const themeFile = (name: string): string | undefined => {
    return contributedTheme(name)?.file;
};

/**
 * @returns How the theme in use colours SQL: its rules matched against
 *          our grammar's scopes, after `editor.tokenColorCustomizations`,
 *          and the editor's bracket pair settings.
 */
export const readSqlColors = async (): Promise<ISqlColors> => {
    const name = activeThemeName();
    const file = name === undefined ? undefined : themeFile(name);
    const customizations = vscode.workspace.getConfiguration("editor")
        .get<Record<string, unknown>>("tokenColorCustomizations") ?? {};
    const rules = [
        ...file === undefined ? [] : await readRules(file),
        ...customizationRules(customizations),
        ...customizationRules(customizations[`[${name}]`]),
    ];
    const brackets = vscode.workspace
        .getConfiguration("editor.bracketPairColorization");

    return {
        styles: stylesOf(rules),
        bracketPairs: brackets.get<boolean>("enabled") ?? true,
        independentBracketPools:
            brackets.get<boolean>("independentColorPoolPerBracketType")
            ?? false,
    };
};

/**
 * The settings that change how SQL is coloured besides the theme: a change
 * of theme, by setting or by the system's, comes as its own event.
 */
export const SQL_COLOR_SETTINGS = [
    "editor.tokenColorCustomizations",
    "editor.bracketPairColorization",
];
