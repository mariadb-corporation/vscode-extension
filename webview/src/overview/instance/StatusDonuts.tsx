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

import type {
    IStatusPoint,
} from "../../../../src/overview/instance/instanceStatus.js";
import { arcPath, pieAngles } from "../../graphs/graphMath.js";
import { formatFigure } from "./StatusCards.js";

/**
 * The Server Status section's two donut tiles, under the live cards: MySQL
 * Status (Table Cache, Threads, Open Objects) and InnoDB Status (InnoDB
 * Buffer Pool, Checkpoint Age, Disk Read Ratio), as the old MySQL Shell
 * for VS Code's Performance Dashboard had them, with no caption of their
 * own (those names are only their `aria-label`s). Each shows the latest
 * point, its key figure in the middle; a slice's tooltip says what it is
 * and how much, a donut's label what the donut is.
 */

/** A slice's color: a chart color, or `rest` for what is left over. */
type SliceColor = "blue" | "green" | "orange" | "purple" | "yellow" | "rest";

/** One slice of a donut. */
interface ISlice {
    label: string;
    value: number;
    color: SliceColor;
    /** Its tooltip, after its label and value. */
    hint: string;
    /** How its value is written; a count by default. */
    figure?: string;
}

/** One donut, worked out of a point. */
interface IDonut {
    label: string;
    /** What the donut is: its label's tooltip. */
    hint: string;
    /** The slices, or nothing where the server gave no figures. */
    slices?: ISlice[];
    /** The figure in the middle. */
    center?: string;
}

/**
 * @param part A part.
 * @param whole Its whole.
 *
 * @returns The part as a percentage, with decimals only where small.
 */
export const formatShare = (part: number, whole: number): string => {
    const share = whole <= 0 ? 0 : part / whole * 100;
    const digits = share === 0 || share >= 10 ? 0 : share >= 1 ? 1 : 2;

    return `${share.toFixed(digits)}%`;
};

/**
 * @param part A count.
 * @param whole Its whole.
 *
 * @returns The count, and its share of the whole: `940 (94%)`.
 */
const countShare = (part: number, whole: number): string => {
    return `${part.toLocaleString("en")} (${formatShare(part, whole)})`;
};

/**
 * @param point The latest point, if there is one.
 *
 * @returns The MySQL Status donuts.
 */
export const mysqlDonuts = (point: IStatusPoint | undefined): IDonut[] => {
    const { cacheHits, cacheMisses, connected, running, cached, openFiles,
        openStreams, openDefinitions, openTables } = point ?? {};
    const donuts: IDonut[] = [{
        label: "Table Cache",
        hint: "How often opening a table found it in the table open cache, "
            + "since the server started.",
    }, {
        label: "Threads",
        hint: "The server's client threads: running a statement, connected "
            + "but idle, and kept in the thread cache for reuse.",
    }, {
        label: "Open Objects",
        hint: "What the server has open: files, streams, table "
            + "definitions and tables.",
    }];

    const [cache, threads, objects] = donuts;
    if (cacheHits !== undefined && cacheMisses !== undefined) {
        const total = cacheHits + cacheMisses;
        cache.slices = [{
            label: "Hits", value: cacheHits, color: "green",
            figure: countShare(cacheHits, total),
            hint: "the table was in the cache.",
        }, {
            label: "Misses", value: cacheMisses, color: "rest",
            figure: countShare(cacheMisses, total),
            hint: "the table had to be opened anew. Many mean "
                + "table_open_cache is too small.",
        }];
        cache.center = formatShare(cacheHits, total);
    }
    if (connected !== undefined && running !== undefined
        && cached !== undefined) {
        // `running` leaves the poll's own thread out already.
        const idle = Math.max(0, connected - running - 1);
        threads.slices = [{
            label: "Running", value: running, color: "green",
            hint: "running a statement, the poll's own left out.",
        }, {
            label: "Idle", value: idle, color: "blue",
            hint: "connected, waiting for a statement.",
        }, {
            label: "Cached", value: cached, color: "yellow",
            hint: "no connection, kept for the next one "
                + "(thread_cache_size).",
        }];
        threads.center = String(running + idle);
    }
    if (openFiles !== undefined && openStreams !== undefined
        && openDefinitions !== undefined && openTables !== undefined) {
        objects.slices = [{
            label: "Files", value: openFiles, color: "blue",
            hint: "files the server has open, its own and the storage "
                + "engines' that go through it.",
        }, {
            label: "Streams", value: openStreams, color: "purple",
            hint: "streams open, mostly for logging.",
        }, {
            label: "Table Definitions", value: openDefinitions,
            color: "orange",
            hint: "cached .frm definitions (table_definition_cache).",
        }, {
            label: "Tables", value: openTables, color: "green",
            hint: "table instances in the table open cache "
                + "(table_open_cache).",
        }];
        objects.center = String(openFiles + openStreams + openDefinitions
            + openTables);
    }

    return donuts;
};

/**
 * @param point The latest point, if there is one.
 *
 * @returns The InnoDB Status donuts.
 */
export const innodbDonuts = (point: IStatusPoint | undefined): IDonut[] => {
    const { bufferPool, checkpointAge, checkpointMaxAge, readRequests,
        poolReads } = point ?? {};
    const donuts: IDonut[] = [{
        label: "InnoDB Buffer Pool",
        hint: "How much of the InnoDB buffer pool's pages are in use.",
    }, {
        label: "Checkpoint Age",
        hint: "The redo log written since the last checkpoint, against "
            + "the most it may grow to (Innodb_checkpoint_max_age).",
    }, {
        label: "Disk Read Ratio",
        hint: "How many of InnoDB's page reads had to go to the disk, "
            + "since the server started.",
    }];

    const [pool, checkpoint, reads] = donuts;
    if (bufferPool !== undefined) {
        pool.slices = [{
            label: "Used", value: bufferPool, color: "orange",
            figure: formatShare(bufferPool, 100),
            hint: "pages holding data.",
        }, {
            label: "Free", value: 100 - bufferPool, color: "rest",
            figure: formatShare(100 - bufferPool, 100),
            hint: "pages not in use yet.",
        }];
        pool.center = formatShare(bufferPool, 100);
    }
    if (checkpointAge !== undefined && checkpointMaxAge !== undefined
        && checkpointMaxAge > 0) {
        // From 7/8 of the maximum on, InnoDB flushes harder (async).
        const asyncFrom = checkpointMaxAge * 7 / 8;
        const age = Math.min(checkpointAge, checkpointMaxAge);
        const available = Math.max(0, asyncFrom - age);
        const asyncRange = checkpointMaxAge - age - available;
        checkpoint.slices = [{
            label: "Checkpoint Age", value: age, color: "orange",
            figure: `${formatFigure(checkpointAge, "bytes")} (${
                formatShare(checkpointAge, checkpointMaxAge)})`,
            hint: "redo log written since the last checkpoint.",
        }, {
            label: "Available", value: available, color: "green",
            figure: formatFigure(available, "bytes"),
            hint: "before InnoDB starts flushing pages harder.",
        }, {
            label: "Async Flush Range", value: asyncRange, color: "yellow",
            figure: formatFigure(asyncRange, "bytes"),
            hint: "InnoDB flushes harder here; at its end, writes wait "
                + "for a checkpoint.",
        }];
        checkpoint.center = formatShare(checkpointAge, checkpointMaxAge);
    }
    if (readRequests !== undefined && poolReads !== undefined) {
        const memory = Math.max(0, readRequests - poolReads);
        reads.slices = [{
            label: "Disk Reads", value: poolReads, color: "orange",
            figure: countShare(poolReads, readRequests),
            hint: "the page was not in the buffer pool.",
        }, {
            label: "Memory Reads", value: memory, color: "rest",
            figure: countShare(memory, readRequests),
            hint: "the page was in the buffer pool.",
        }];
        reads.center = formatShare(poolReads, readRequests);
    }

    return donuts;
};

/** The ring's radii, in a 100 x 100 box. */
const INNER = 28;
const OUTER = 48;

/** The whole ring, drawn under the slices. */
const [RING] = pieAngles([1]);

/**
 * One donut: its label, the ring of its slices, and its figure inside.
 *
 * @param props `donut`.
 *
 * @returns The donut.
 */
const Donut = (props: { donut: IDonut }): preact.JSX.Element => {
    const { donut } = props;
    const slices = donut.slices ?? [];
    const angles = pieAngles(slices.map((slice) => {
        return Math.max(0, slice.value);
    }));
    const empty = angles.every((angle) => {
        return angle.endAngle <= angle.startAngle;
    });

    return (
        <div class="status-donut" aria-label={donut.label}>
            <div class="status-donut-label" data-tooltip={donut.hint}>
                {donut.label}
            </div>
            <svg class="status-donut-ring" viewBox="0 0 100 100">
                <g transform="translate(50 50)">
                    <path class="status-donut-empty"
                        d={arcPath(RING, INNER, OUTER)}
                        data-tooltip={empty
                            ? `${donut.label}: not reported by the server.`
                            : undefined} />
                    {slices.map((slice, index) => {
                        const d = arcPath(angles[index], INNER, OUTER);

                        return d === "" ? null : (
                            <path
                                key={slice.label}
                                class={"status-donut-slice "
                                    + `status-${slice.color}`}
                                d={d}
                                data-tooltip={`${slice.label}: ${
                                    slice.figure
                                        ?? slice.value.toLocaleString("en")
                                } - ${slice.hint}`}
                            />
                        );
                    })}
                </g>
                <text class="status-donut-center" x={50} y={50}>
                    {donut.center ?? "-"}
                </text>
            </svg>
        </div>
    );
};

/**
 * The two donut tiles.
 *
 * @param props `latest`: the latest point, if there is one.
 *
 * @returns The tiles, as cards of the live cards' grid.
 */
export const StatusDonuts = (props: {
    latest: IStatusPoint | undefined;
}): preact.JSX.Element => {
    const { latest } = props;
    const tiles: Array<[string, IDonut[]]> = [
        ["MySQL Status", mysqlDonuts(latest)],
        ["InnoDB Status", innodbDonuts(latest)],
    ];

    return (
        <>
            {tiles.map(([title, donuts]) => {
                return (
                    <div key={title} class="status-card status-donut-card"
                        aria-label={title}>
                        <div class="status-donuts">
                            {donuts.map((donut) => {
                                return <Donut key={donut.label} donut={donut} />;
                            })}
                        </div>
                    </div>
                );
            })}
        </>
    );
};
