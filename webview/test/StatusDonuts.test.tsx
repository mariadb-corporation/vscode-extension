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
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { IStatusPoint }
    from "../../src/overview/instance/instanceStatus.js";
import {
    formatShare,
    innodbDonuts,
    mysqlDonuts,
    StatusDonuts,
} from "../src/overview/instance/StatusDonuts.js";

const POINT: IStatusPoint = {
    at: 1000,
    connected: 6,
    running: 1,
    cached: 3,
    openFiles: 10,
    openStreams: 0,
    openDefinitions: 40,
    openTables: 50,
    cacheHits: 940,
    cacheMisses: 60,
    bufferPool: 25,
    checkpointAge: 1024 * 1024,
    checkpointMaxAge: 8 * 1024 * 1024,
    readRequests: 10000,
    poolReads: 5,
};

describe("The donut tiles", () => {
    let host: HTMLDivElement;

    beforeEach(() => {
        host = document.createElement("div");
        document.body.append(host);
    });

    afterEach(() => {
        render(null, host);
        host.remove();
    });

    it("writes a share with decimals only where it is small", () => {
        expect(formatShare(940, 1000)).toBe("94%");
        expect(formatShare(25, 1000)).toBe("2.5%");
        expect(formatShare(5, 10000)).toBe("0.05%");
        expect(formatShare(0, 0)).toBe("0%");
    });

    it("works out the MySQL Status donuts", () => {
        const [cache, threads, objects] = mysqlDonuts(POINT);

        expect(cache.center).toBe("94%");
        expect(cache.slices?.map((slice) => { return slice.value; }))
            .toEqual([940, 60]);
        // The poll's own connection is left out: it is the one running
        // that `running` already does not count.
        expect(threads.slices?.map((slice) => {
            return [slice.label, slice.value];
        })).toEqual([["Running", 1], ["Idle", 4], ["Cached", 3]]);
        expect(threads.center).toBe("5");
        expect(objects.center).toBe("100");
    });

    it("works out the InnoDB Status donuts", () => {
        const [pool, checkpoint, reads] = innodbDonuts(POINT);

        expect(pool.center).toBe("25%");
        // Async flushing starts at 7/8 of the maximum age.
        expect(checkpoint.slices?.map((slice) => { return slice.value; }))
            .toEqual([1024 * 1024, 6 * 1024 * 1024, 1024 * 1024]);
        expect(checkpoint.center).toBe("13%");
        expect(reads.center).toBe("0.05%");
        expect(reads.slices?.[1].value).toBe(9995);
    });

    it("leaves a donut empty where the server gave no figures", () => {
        expect(mysqlDonuts(undefined).every((donut) => {
            return donut.slices === undefined;
        })).toBe(true);
        // A checkpoint age with no maximum makes no donut.
        expect(innodbDonuts({ at: 0, checkpointAge: 5 })[1].slices)
            .toBeUndefined();
    });

    it("draws both tiles, each slice and label with the page's tooltip",
        () => {
            render(<StatusDonuts latest={POINT} />, host);

            // No captions: the tiles are named for assistive technology.
            expect(host.querySelector(".status-card-title")).toBeNull();
            expect([...host.querySelectorAll(".status-donut-card")]
                .map((tile) => { return tile.getAttribute("aria-label"); }))
                .toEqual(["MySQL Status", "InnoDB Status"]);
            expect(host.querySelectorAll(".status-donut")).toHaveLength(6);
            const hits = host.querySelector(
                ".status-donut[aria-label=\"Table Cache\"] .status-green");
            expect(hits?.getAttribute("data-tooltip"))
                .toBe("Hits: 940 (94%) - the table was in the cache.");
            expect(hits?.hasAttribute("title")).toBe(false);
            expect(host.querySelector(".status-donut-label")
                ?.getAttribute("data-tooltip")).toContain("table open cache");
            // A slice of nothing is not drawn: Open Streams is 0.
            expect(host.querySelectorAll(
                ".status-donut[aria-label=\"Open Objects\"] "
                + ".status-donut-slice")).toHaveLength(3);
        });

    it("says where a donut has no figures", () => {
        render(<StatusDonuts latest={undefined} />, host);

        expect(host.querySelectorAll(".status-donut-slice")).toHaveLength(0);
        expect(host.querySelector(".status-donut-empty")
            ?.getAttribute("data-tooltip"))
            .toBe("Table Cache: not reported by the server.");
        expect(host.querySelector(".status-donut-center")?.textContent)
            .toBe("-");
    });
});
