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

import { homedir } from "node:os";

import { beforeEach, describe, expect, it } from "vitest";

import { expandHome, pickFolder } from "../../webview/dialogPanel.js";
import { fileDialogs, resetVscodeMock, Uri } from "../mocks/vscode.js";

/** @returns Where the last picker started; undefined where it was not told. */
const started = (): string | undefined => {
    return (fileDialogs.openCalls.at(-1) as { defaultUri?: Uri })
        .defaultUri?.fsPath;
};

describe("pickFolder", () => {
    beforeEach(() => { resetVscodeMock(); });

    it("reads ~ as the home folder, alone or before a separator", () => {
        expect(expandHome("~")).toBe(homedir());
        expect(expandHome("~/docs")).toBe(`${homedir()}/docs`);
        expect(expandHome("~\\docs")).toBe(`${homedir()}\\docs`);
        expect(expandHome("~user/docs")).toBe("~user/docs");
        expect(expandHome("docs")).toBe("docs");
    });

    it("starts where the value points: ~ the home folder, a relative path "
        + "the base's, and nowhere without a base", async () => {
        fileDialogs.openAnswer = [Uri.file("/picked")];
        expect(await pickFolder("t", " /abs ", "/base")).toBe("/picked");
        expect(started()).toBe("/abs");
        expect(fileDialogs.openCalls.at(-1)).toMatchObject(
            { title: "t", canSelectFolders: true, canSelectFiles: false });

        await pickFolder("t", "docs", "/base");
        expect(started()).toBe("/base/docs");
        await pickFolder("t", "~/docs", "/base");
        expect(started()).toBe(`${homedir()}/docs`);
        await pickFolder("t", "docs");
        expect(started()).toBeUndefined();
        await pickFolder("t", "  ", "/base");
        expect(started()).toBeUndefined();

        fileDialogs.openAnswer = undefined;
        expect(await pickFolder("t")).toBeUndefined();
    });
});
