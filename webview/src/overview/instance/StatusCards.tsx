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

import {
    STATUS_GAP,
    STATUS_WINDOW,
    type IStatusPoint,
} from "../../../../src/overview/instance/instanceStatus.js";
import {
    linePath,
    linearScale,
    linearTicks,
} from "../../graphs/graphMath.js";

/**
 * The Server Status section's live cards: each an uppercase caption, its
 * latest figures with a dot in their line's color, and a line chart of
 * the last five minutes - a light grid, the y labels on the right, from 0
 * to the peak and a bit, the stretches without samples shaded. As the
 * stats panel of slipstream-menubar-item draws them.
 */

/** How a card's numbers are written. */
type Unit = "count" | "bytes" | "percent";

/** The colors the lines are drawn in, as VS Code's chart colors. */
type SeriesColor = "blue" | "green" | "orange" | "purple" | "red" | "yellow";

/** One line of a card. */
interface ISeries {
    key: Exclude<keyof IStatusPoint, "at">;
    label: string;
    color: SeriesColor;
}

/** One card. */
interface ICard {
    title: string;
    series: ISeries[];
    unit: Unit;
    /** A rate: its figures are per second. */
    perSecond?: boolean;
    /** The y axis's top, fixed. */
    yMaximum?: number;
    /** The smallest top of the y axis, so an idle card has labels. */
    minimumTop?: number;
}

/**
 * Workbench's graphs as MariaDB has them: its CPU/Load (it ran `uptime`
 * on the host) is Running threads and Memory here, its Key Efficiency
 * (the MyISAM key cache) is left out.
 */
export const STATUS_CARDS: readonly ICard[] = [
    {
        title: "Connections",
        series: [
            { key: "connected", label: "Connected", color: "blue" },
            { key: "running", label: "Running", color: "green" },
        ],
        unit: "count",
        minimumTop: 4,
    },
    {
        title: "Traffic",
        series: [
            { key: "sent", label: "Sent", color: "blue" },
            { key: "received", label: "Received", color: "purple" },
        ],
        unit: "bytes",
        perSecond: true,
        minimumTop: 1024,
    },
    {
        title: "Queries",
        series: [
            { key: "questions", label: "Questions", color: "orange" },
            { key: "selects", label: "Selects", color: "green" },
        ],
        unit: "count",
        perSecond: true,
        minimumTop: 4,
    },
    {
        title: "InnoDB Buffer Pool",
        series: [{ key: "bufferPool", label: "Usage", color: "orange" }],
        unit: "percent",
        yMaximum: 100,
    },
    {
        title: "InnoDB I/O",
        series: [
            { key: "dataReads", label: "Reads", color: "blue" },
            { key: "dataWrites", label: "Writes", color: "red" },
        ],
        unit: "count",
        perSecond: true,
        minimumTop: 4,
    },
    {
        title: "Memory",
        series: [{ key: "memory", label: "Used", color: "purple" }],
        unit: "bytes",
        minimumTop: 1024 * 1024,
    },
];

/** The plot's own coordinates; the SVG stretches them to its box. */
const PLOT_WIDTH = 1000;
const PLOT_HEIGHT = 100;

/**
 * @param value A number.
 * @param unit How it is written.
 *
 * @returns It, short: `12`, `1.5K`, `3.2 MB`, `45%`.
 */
export const formatFigure = (value: number, unit: Unit): string => {
    if (unit === "percent") {
        return `${value.toFixed(value < 10 && value > 0 ? 1 : 0)}%`;
    }
    const base = unit === "bytes" ? 1024 : 1000;
    const prefixes = unit === "bytes" ? ["B", "KB", "MB", "GB", "TB"]
        : ["", "K", "M", "G", "T"];
    let scaled = value;
    let index = 0;
    while (Math.abs(scaled) >= base && index < prefixes.length - 1) {
        scaled /= base;
        index += 1;
    }
    const digits = scaled === 0 || Number.isInteger(scaled)
        || Math.abs(scaled) >= 100 ? 0 : 1;
    const number = scaled.toFixed(digits);

    return unit === "bytes" ? `${number} ${prefixes[index]}`
        : `${number}${prefixes[index]}`;
};

/**
 * @param points The points, oldest first.
 * @param card The card.
 *
 * @returns The y axis's top: fixed, or 15% over the peak.
 */
const topOf = (points: readonly IStatusPoint[], card: ICard): number => {
    if (card.yMaximum !== undefined) {
        return card.yMaximum;
    }
    const peak = Math.max(0, ...points.flatMap((point) => {
        return card.series.map((series) => { return point[series.key] ?? 0; });
    }));

    return Math.max(peak * 1.15, card.minimumTop ?? 1);
};

/**
 * @param top The y axis's top.
 * @param unit How its labels are written.
 *
 * @returns A few round values from 0 to the top: round in the unit they
 *          are written in, so bytes tick at 128 MB, not 95.4 MB.
 */
export const ticksOf = (top: number, unit: Unit): number[] => {
    let scale = 1;
    if (unit === "bytes") {
        while (top / scale >= 1024) {
            scale *= 1024;
        }
    }

    return linearTicks(0, top / scale, 2).values
        .map((tick) => { return tick * scale; })
        .filter((tick) => { return tick <= top; });
};

/**
 * @param points The points, oldest first.
 *
 * @returns The stretches between two points too far apart to join.
 */
export const gapsOf = (
    points: readonly IStatusPoint[],
): Array<[number, number]> => {
    const gaps: Array<[number, number]> = [];
    for (let index = 1; index < points.length; index += 1) {
        if (points[index].at - points[index - 1].at > STATUS_GAP) {
            gaps.push([points[index - 1].at, points[index].at]);
        }
    }

    return gaps;
};

/**
 * One card's chart.
 *
 * @param props `card`; `points`, oldest first; `gaps`, the stretches
 *              without samples, by `gapsOf`; `end`, the window's end.
 *
 * @returns The chart.
 */
const StatusChart = (props: {
    card: ICard;
    points: readonly IStatusPoint[];
    gaps: ReadonlyArray<[number, number]>;
    end: number;
}): preact.JSX.Element => {
    const { card, points, gaps, end } = props;
    const start = end - STATUS_WINDOW;
    const top = topOf(points, card);
    const x = linearScale([start, end], [0, PLOT_WIDTH]);
    const y = linearScale([0, top], [PLOT_HEIGHT, 0]);
    // The points after a gap: each starts a new run of the lines.
    const afterGap = new Set(gaps.map(([, to]) => { return to; }));
    const ticks = ticksOf(top, card.unit);
    const minutes: number[] = [];
    for (let at = Math.ceil(start / 60000) * 60000; at <= end; at += 60000) {
        minutes.push(at);
    }

    return (
        <div class="status-chart">
            <svg
                class="status-plot"
                viewBox={`0 0 ${String(PLOT_WIDTH)} ${String(PLOT_HEIGHT)}`}
                preserveAspectRatio="none"
                aria-hidden="true"
            >
                {gaps.map(([from, to]) => {
                    return (
                        <rect
                            key={from}
                            class="status-gap"
                            x={x(from)}
                            y={0}
                            width={x(to) - x(from)}
                            height={PLOT_HEIGHT}
                        />
                    );
                })}
                {minutes.map((at) => {
                    return (
                        <line key={`x${String(at)}`} class="status-grid"
                            x1={x(at)} x2={x(at)} y1={0} y2={PLOT_HEIGHT} />
                    );
                })}
                {ticks.map((tick) => {
                    return (
                        <line key={`y${String(tick)}`} class="status-grid"
                            x1={0} x2={PLOT_WIDTH} y1={y(tick)} y2={y(tick)} />
                    );
                })}
                {card.series.map((series) => {
                    // A gap breaks the line, as a point without a figure.
                    const line: Array<[number, number | undefined]> = [];
                    points.forEach((point) => {
                        if (afterGap.has(point.at)) {
                            line.push([x(point.at), undefined]);
                        }
                        const value = point[series.key];
                        line.push([x(point.at),
                            value === undefined ? undefined : y(value)]);
                    });

                    return (
                        <path
                            key={series.key}
                            class={`status-line status-${series.color}`}
                            d={linePath(line)}
                        />
                    );
                })}
            </svg>
            <div class="status-axis" aria-hidden="true">
                {ticks.map((tick) => {
                    return (
                        <span
                            key={tick}
                            style={{ top: `${String(y(tick))}%` }}
                        >
                            {formatFigure(tick, card.unit)}
                        </span>
                    );
                })}
            </div>
        </div>
    );
};

/**
 * The cards.
 *
 * @param props `points`: the live status, oldest first; `failed`: why the
 *              last read failed, if it did; `onResume`: where its poll was
 *              stopped, starts it again.
 *
 * @returns The cards.
 */
export const StatusCards = (props: {
    points: readonly IStatusPoint[];
    failed?: string;
    onResume?(): void;
}): preact.JSX.Element => {
    const { points, failed, onResume } = props;
    const latest = points.at(-1);
    const end = latest?.at ?? Date.now();
    const gaps = gapsOf(points);

    return (
        <div class="status-cards-area">
            {failed !== undefined && (
                <p class="status-failed">
                    The live status could not be read: {failed}
                </p>
            )}
            {onResume !== undefined && (
                <p class="status-stopped">
                    The live status is no longer polled.
                    <button type="button" class="instance-retry"
                        onClick={onResume}>
                        Resume
                    </button>
                </p>
            )}
            <div class="status-cards">
                {STATUS_CARDS.map((card) => {
                    return (
                        <div key={card.title} class="status-card"
                            aria-label={card.title}>
                            <div class="status-card-title">{card.title}</div>
                            <div class="status-figures">
                                {card.series.map((series) => {
                                    const value = latest?.[series.key];

                                    return (
                                        <div key={series.key}
                                            class="status-figure">
                                            <div class="status-figure-label">
                                                {series.label}
                                                <span class={"status-dot "
                                                    + `status-${series.color}`}
                                                />
                                            </div>
                                            <div class="status-figure-value">
                                                {value === undefined ? "-"
                                                    : formatFigure(value,
                                                        card.unit)
                                                    + (card.perSecond
                                                        ? "/s" : "")}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                            <StatusChart card={card} points={points}
                                gaps={gaps} end={end} />
                        </div>
                    );
                })}
            </div>
        </div>
    );
};
