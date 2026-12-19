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
 * The theme's colours for SqlCode: the host reads the colour theme's token
 * rules (webviews get its workbench colours only), and they are made into
 * one stylesheet here, with the editor's bracket pair colours.
 */

import type {
    ISqlColors,
    ISqlTokenStyle,
} from "../../src/webview/sqlTokens.js";

/** The bracket depths styled; deeper ones repeat them, as the editor's do. */
export const BRACKET_LEVELS = 30;

/** The editor's bracket pair colours: as many as the theme gives. */
const BRACKET_COLORS = 6;

/**
 * @param value A CSS colour, as computed.
 *
 * @returns Whether it shows: VS Code leaves the bracket colours a theme
 *          does not use transparent.
 */
const shows = (value: string): boolean => {
    const color = value.trim().toLowerCase();

    return color !== "" && color !== "transparent"
        && !/^#(?:[0-9a-f]{3}0|[0-9a-f]{6}00)$/u.test(color)
        && !/^rgba\(.*,\s*0(?:\.0+)?\)$/u.test(color);
};

/** TextMate's font styles that are CSS text decorations, as CSS names them. */
const DECORATIONS: Record<string, string> = {
    underline: "underline",
    strikethrough: "line-through",
};

/**
 * @param style A token class's style.
 *
 * @returns Its CSS declarations.
 */
const declarations = (style: ISqlTokenStyle): string => {
    const font = new Set(style.fontStyle?.split(/\s+/u));
    const decorations = Object.entries(DECORATIONS).filter(([name]) => {
        return font.has(name);
    }).map(([, css]) => { return css; });

    return [
        ...style.foreground === undefined ? []
            : [`color: ${style.foreground};`],
        `font-style: ${font.has("italic") ? "italic" : "normal"};`,
        `font-weight: ${font.has("bold") ? "bold" : "normal"};`,
        `text-decoration: ${decorations.length === 0
            ? "none" : decorations.join(" ")};`,
    ].join(" ");
};

/**
 * @param colors How the theme colours SQL.
 * @param root The page's root element, whose computed colours say which
 *             bracket colours the theme uses.
 *
 * @returns The stylesheet for SqlCode.
 */
export const sqlColorsCss = (colors: ISqlColors,
    root: Element = document.documentElement): string => {
    const rules = Object.entries(colors.styles).map(([type, style]) => {
        return `.sql-code .sql-${type} { ${declarations(style)} }`;
    });
    if (colors.bracketPairs) {
        const computed = getComputedStyle(root);
        const used: string[] = [];
        for (let n = 1; n <= BRACKET_COLORS; n++) {
            const name = `--vscode-editorBracketHighlight-foreground${n}`;
            if (shows(computed.getPropertyValue(name))) {
                used.push(`var(${name})`);
            }
        }
        // Each bracket carries its depth in both pools; the setting
        // picks which one counts.
        const pool = colors.independentBracketPools ? "sql-bi" : "sql-b";
        for (let level = 0; used.length > 0 && level < BRACKET_LEVELS;
            level++) {
            rules.push(`.sql-code .${pool}-${level} { color: ${
                used[level % used.length]}; }`);
        }
        rules.push(`.sql-code .sql-b-x { color: var(`
            + "--vscode-editorBracketHighlight-unexpectedBracket-foreground); }");
    }

    return rules.join("\n");
};

/** The stylesheet, once there are colours. */
let sheet: HTMLStyleElement | undefined;

/**
 * Colours every SqlCode of the page as the theme does, in place of the
 * colours it has until then.
 *
 * @param colors How the theme colours SQL.
 */
export const applySqlColors = (colors: ISqlColors): void => {
    if (sheet === undefined) {
        sheet = document.createElement("style");
        sheet.dataset.sqlColors = "";
        document.head.append(sheet);
    }
    // A theme whose rules could not be read gives no styles: the stand-in
    // colours stay then, rather than none at all.
    if (Object.keys(colors.styles).length > 0) {
        document.documentElement.dataset.sqlThemed = "";
    } else {
        delete document.documentElement.dataset.sqlThemed;
    }
    sheet.textContent = sqlColorsCss(colors);
};
