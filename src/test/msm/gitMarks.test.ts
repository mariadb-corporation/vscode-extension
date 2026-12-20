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

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
    configuration,
    EventEmitter,
    fireConfigurationChange,
    mockExtensions,
    resetVscodeMock,
    type Uri,
} from "../mocks/vscode.js";
import { SHOW_GIT_DECORATIONS_SETTING } from "../../connections/settings.js";
import { GIT_EXTENSION_ID, GitMarks } from "../../msm/gitMarks.js";

const SETTING = `mariadb.${SHOW_GIT_DECORATIONS_SETTING}`;

/** A git extension holding a repository at each of the roots. */
const fakeGit = (roots: string[], enabled = true) => {
    const opened = new EventEmitter<unknown>();
    const closed = new EventEmitter<unknown>();
    const enablement = new EventEmitter<boolean>();
    const git = {
        enabled,
        onDidChangeEnablement: enablement.event,
        getAPI: () => {
            return {
                getRepository: (uri: Uri) => {
                    return roots.some((root) => {
                        return uri.fsPath.startsWith(`${root}/`);
                    }) ? {} : null;
                },
                onDidOpenRepository: opened.event,
                onDidCloseRepository: closed.event,
            };
        },
    };
    mockExtensions.set(GIT_EXTENSION_ID, { isActive: true, exports: git });

    return { git, roots, opened, enablement };
};

describe("GitMarks", () => {
    let marks: GitMarks;
    let changes: number;

    beforeEach(() => {
        resetVscodeMock();
        marks = new GitMarks();
        changes = 0;
        marks.onDidChange(() => { changes += 1; });
    });

    afterEach(() => {
        marks.dispose();
    });

    it("marks only the files of a repository git has open", async () => {
        const { roots, opened } = fakeGit(["/work/repo"]);
        await marks.start();

        expect(marks.shows("/work/repo/shop.msm.project/msm.project.json"))
            .toBe(true);
        expect(marks.shows("/elsewhere/shop.msm.project/msm.project.json"))
            .toBe(false);

        // One opened later: its rows are drawn again.
        const before = changes;
        roots.push("/elsewhere");
        opened.fire({});
        expect(changes).toBe(before + 1);
        expect(marks.shows("/elsewhere/shop.msm.project/msm.project.json"))
            .toBe(true);
    });

    it("marks nothing where the setting is off", async () => {
        fakeGit(["/work/repo"]);
        await marks.start();
        const before = changes;

        configuration.set(SETTING, false);
        fireConfigurationChange(SETTING);

        expect(changes).toBe(before + 1);
        expect(marks.shows("/work/repo/a.sql")).toBe(false);
    });

    it("marks nothing without git, or with git turned off", async () => {
        await marks.start();
        expect(marks.shows("/work/repo/a.sql")).toBe(false);

        const { git, enablement } = fakeGit(["/work/repo"], false);
        const other = new GitMarks();
        await other.start();
        expect(other.shows("/work/repo/a.sql")).toBe(false);

        git.enabled = true;
        enablement.fire(true);
        expect(other.shows("/work/repo/a.sql")).toBe(true);
        other.dispose();
    });

    it("follows git only once the setting is on", async () => {
        configuration.set(SETTING, false);
        const off = new GitMarks();
        const { opened } = fakeGit(["/work/repo"]);
        let fired = 0;
        off.onDidChange(() => { fired += 1; });
        await off.start();
        opened.fire({});
        expect(fired).toBe(0);
        expect(off.shows("/work/repo/a.sql")).toBe(false);

        configuration.set(SETTING, true);
        fireConfigurationChange(SETTING);
        await Promise.resolve();
        expect(off.shows("/work/repo/a.sql")).toBe(true);
        off.dispose();
    });
});
