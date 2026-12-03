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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    PROJECT_WATCH_GLOB,
    projectFileKind,
    ProjectWatchers,
    type ProjectFileKind,
} from "../../msm/projectWatchers.js";

const SHOP = "/work/shop.msm.project";
const WORLD = "/work/world.msm.project";

describe("projectFileKind", () => {
    it("tells the settings from the script and its sections", () => {
        expect(projectFileKind(`${SHOP}/msm.project.json`)).toBe("settings");
        expect(projectFileKind("C:\\work\\shop.msm.project\\msm.project.json"))
            .toBe("settings");
        expect(projectFileKind(`${SHOP}/development/shop_next.sql`))
            .toBe("script");
        expect(projectFileKind(
            `${SHOP}/development/sections/160_schema_diagrams.sql`))
            .toBe("script");
    });
});

describe("PROJECT_WATCH_GLOB", () => {
    it("follows the snapshot msm keeps beside the script, as the script",
        () => {
            // msm remakes it alone where only its source_hash moves.
            expect(PROJECT_WATCH_GLOB).toBe("{development/**/*.sql,"
                + "development/schema_definition.json,msm.project.json}");
            expect(projectFileKind(
                `${SHOP}/development/schema_definition.json`)).toBe("script");
        });
});

describe("ProjectWatchers", () => {
    /** The folders followed, each with what reports a change in it. */
    let watching: Map<string, (path: string) => void>;
    let stopped: string[];
    let work: Array<[string, ProjectFileKind]>;
    let watchers: ProjectWatchers;

    beforeEach(() => {
        vi.useFakeTimers();
        watching = new Map();
        stopped = [];
        work = [];
        watchers = new ProjectWatchers((path, changed) => {
            watching.set(path, changed);

            return {
                dispose: () => {
                    stopped.push(path);
                    watching.delete(path);
                },
            };
        }, (path, kind) => {
            work.push([path, kind]);

            return Promise.resolve();
        }, 300);
    });

    afterEach(() => {
        watchers.dispose();
        vi.useRealTimers();
    });

    it("follows the folders it is given, once each, and stops the others",
        () => {
            watchers.set([SHOP, WORLD, SHOP]);
            expect([...watching.keys()]).toEqual([SHOP, WORLD]);

            watchers.add(SHOP);
            watchers.set([WORLD]);

            expect([...watching.keys()]).toEqual([WORLD]);
            expect(stopped).toEqual([SHOP]);
        });

    it("waits for a project's writes to settle, per kind of file", () => {
        watchers.set([SHOP, WORLD]);
        const shop = watching.get(SHOP)!;
        shop(`${SHOP}/development/sections/160_schema_diagrams.sql`);
        vi.advanceTimersByTime(200);
        shop(`${SHOP}/development/shop_next.sql`);
        shop(`${SHOP}/msm.project.json`);
        watching.get(WORLD)!(`${WORLD}/development/world_next.sql`);
        vi.advanceTimersByTime(299);
        expect(work).toEqual([]);

        vi.advanceTimersByTime(1);

        expect(work).toEqual([[SHOP, "script"], [SHOP, "settings"],
            [WORLD, "script"]]);
    });

    it("drops what waits of a folder no longer followed", () => {
        watchers.set([SHOP]);
        watching.get(SHOP)!(`${SHOP}/development/shop_next.sql`);
        watchers.remove(SHOP);
        vi.advanceTimersByTime(1000);

        expect(work).toEqual([]);
        expect(stopped).toEqual([SHOP]);
    });

    it("stops every folder when disposed", () => {
        watchers.set([SHOP, WORLD]);
        watchers.dispose();

        expect(stopped.sort()).toEqual([SHOP, WORLD]);
        expect(watching.size).toBe(0);
    });

    it("settles a save known otherwise with the watcher's report of it, "
        + "and follows the folder from then on", () => {
        watchers.run(SHOP, "script");
        watching.get(SHOP)!(`${SHOP}/development/shop_next.sql`);
        vi.advanceTimersByTime(300);

        expect(work).toEqual([[SHOP, "script"]]);
    });

    it("keeps following a folder a save named when the list is read "
        + "without it, until it is removed", () => {
        watchers.run(SHOP, "script");
        watchers.set([WORLD]);

        expect([...watching.keys()].sort()).toEqual([SHOP, WORLD]);

        watchers.remove(SHOP);
        watchers.set([WORLD]);

        expect([...watching.keys()]).toEqual([WORLD]);
    });
});
