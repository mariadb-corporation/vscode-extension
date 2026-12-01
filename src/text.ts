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
 * Small text helpers shared by the extension host and the webviews. This
 * module must stay free of `vscode` so the webview bundles can import it.
 */

/**
 * @param error Whatever a `catch` clause received.
 *
 * @returns The message of an `Error`, or the value as text otherwise.
 */
export const errorText = (error: unknown): string => {
    return error instanceof Error ? error.message : String(error);
};

/**
 * @param count How many of something came back.
 * @param singular What one of them is called.
 *
 * @returns `1 schema`, `4 schemas`.
 */
export const counted = (count: number, singular: string): string => {
    return `${count} ${singular}${count === 1 ? "" : "s"}`;
};

/**
 * @param text Text a terminal program wrote.
 *
 * @returns It without the escape sequences that colour a terminal, which
 *          show as garbage anywhere else.
 */
export const stripAnsi = (text: string): string => {
    return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/gu, "");
};

/**
 * @param bytes A size.
 *
 * @returns It for a person: `1.4 KB`.
 */
export const formatBytes = (bytes: number): string => {
    const units = ["bytes", "KB", "MB", "GB"];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }

    return unit === 0
        ? `${bytes} bytes`
        : `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
};

/**
 * A line break as VS Code and msm count them: `\r\n`, `\n` or a lone `\r`
 * (msm opens files in Python's text mode, which turns each into `\n`). A
 * pattern's source, to build into a regular expression.
 */
export const LINE_BREAK = String.raw`\r\n?|\n`;

/** `LINE_BREAK` to search with; each use sets its `lastIndex` first. */
const LINE_BREAKS = new RegExp(LINE_BREAK, "gu");

/**
 * @param text A text.
 * @param offset A place in it.
 * @param from A place before it, and the line that is on.
 * @param from.offset The place.
 * @param from.line Its line.
 *
 * @returns The line the place is on, counted from 0, its lines broken by
 *          `LINE_BREAK`. A place on the `\n` of a `\r\n` is still on the
 *          line that pair ends.
 */
export const lineOf = (
    text: string,
    offset: number,
    from = { offset: 0, line: 0 },
): number => {
    LINE_BREAKS.lastIndex = from.offset;
    let line = from.line;
    while (LINE_BREAKS.exec(text) !== null
        && LINE_BREAKS.lastIndex <= offset) {
        line += 1;
    }

    return line;
};
