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
 * The Database Instance page's live status: the status variables polled,
 * and turning two samples of them into the cards' figures. Pure; shared
 * by the webview and the host.
 */

/** How often the status is read while polled: Workbench's interval. */
export const STATUS_INTERVAL = 3000;

/** How far back the cards reach. */
export const STATUS_WINDOW = 5 * 60 * 1000;

/**
 * The longest step between two samples that still joins them: past it
 * the stretch between them had no samples, and is shaded.
 */
export const STATUS_GAP = 2.5 * STATUS_INTERVAL;

/**
 * The counters of the statements that change rows: the SQL card's DML
 * line is their sum. MariaDB counts a multi-table UPDATE or DELETE, and
 * an INSERT or REPLACE ... SELECT, apart from the plain ones.
 */
const DML_COUNTERS = [
    "Com_insert",
    "Com_insert_select",
    "Com_update",
    "Com_update_multi",
    "Com_delete",
    "Com_delete_multi",
    "Com_replace",
    "Com_replace_select",
] as const;

/** The global status variables polled: only those the cards use. */
export const STATUS_VARIABLES = [
    "Uptime",
    "Threads_connected",
    "Threads_running",
    "Bytes_sent",
    "Bytes_received",
    "Com_select",
    ...DML_COUNTERS,
    "Questions",
    "Innodb_buffer_pool_pages_free",
    "Innodb_buffer_pool_pages_total",
    "Innodb_data_reads",
    "Innodb_data_writes",
    // The donuts': the latest values only.
    "Threads_cached",
    "Open_files",
    "Open_streams",
    "Open_table_definitions",
    "Open_tables",
    "Table_open_cache_hits",
    "Table_open_cache_misses",
    "Innodb_buffer_pool_read_requests",
    "Innodb_buffer_pool_reads",
    "Innodb_checkpoint_age",
    "Innodb_checkpoint_max_age",
] as const;

/** One read of the status variables. */
export interface IStatusSample {
    /** When, in milliseconds since the epoch. */
    at: number;
    /** Each number by its variable's name, lower case. */
    values: Record<string, number>;
}

/**
 * What the cards draw of one sample: gauges as read, counters as rates
 * per second since the sample before. A figure the server did not give,
 * or a rate with no sample close enough before it, is left out.
 */
export interface IStatusPoint {
    at: number;
    /** `Threads_connected`. */
    connected?: number;
    /** `Threads_running`, the poll's own thread left out. */
    running?: number;
    /** `Bytes_sent` per second. */
    sent?: number;
    /** `Bytes_received` per second. */
    received?: number;
    /** `Com_select` per second, the poll's own left out. */
    selects?: number;
    /** The DML counters' (`DML_COUNTERS`) sum per second. */
    dml?: number;
    /** `Questions` per second, the poll's own left out. */
    questions?: number;
    /** The InnoDB buffer pool's pages in use, in percent. */
    bufferPool?: number;
    /** `Innodb_data_reads` per second. */
    dataReads?: number;
    /** `Innodb_data_writes` per second. */
    dataWrites?: number;
    /**
     * `Innodb_buffer_pool_reads` per second: the reads the buffer pool
     * could not answer, which went to the disk.
     */
    diskReads?: number;
    /** `Threads_cached`. */
    cached?: number;
    /** `Open_files`. */
    openFiles?: number;
    /** `Open_streams`. */
    openStreams?: number;
    /** `Open_table_definitions`. */
    openDefinitions?: number;
    /** `Open_tables`. */
    openTables?: number;
    /** `Table_open_cache_hits`, since the server started. */
    cacheHits?: number;
    /** `Table_open_cache_misses`, since the server started. */
    cacheMisses?: number;
    /** `Innodb_buffer_pool_read_requests`, since the server started. */
    readRequests?: number;
    /** `Innodb_buffer_pool_reads`, since the server started. */
    poolReads?: number;
    /** `Innodb_checkpoint_age`, in bytes of redo log. */
    checkpointAge?: number;
    /**
     * `Innodb_checkpoint_max_age`: the age at which writes wait for a
     * checkpoint. InnoDB flushes harder from 7/8 of it on.
     */
    checkpointMaxAge?: number;
}

/**
 * @param values A sample's values.
 * @param name A variable's name, lower case.
 *
 * @returns Its number, if the server gave one.
 */
const valueOf = (
    values: Readonly<Record<string, number>>,
    name: string,
): number | undefined => {
    const value = values[name];

    return Number.isFinite(value) ? value : undefined;
};

/**
 * @param variables Status variables by name, lower case, as `variablesOf`
 *                  gives them.
 * @param at When they were read.
 *
 * @returns The sample: the numbers among them.
 */
export const statusSampleOf = (
    variables: Readonly<Record<string, string>>,
    at: number,
): IStatusSample => {
    const values: Record<string, number> = {};
    for (const [name, text] of Object.entries(variables)) {
        const value = Number(text);
        if (text.trim() !== "" && Number.isFinite(value)) {
            values[name] = value;
        }
    }

    return { at, values };
};

/**
 * Turns a sample into the cards' figures. A rate needs the sample before
 * it, no further back than `STATUS_GAP` and of the same server run (the
 * counters start again from 0 when it restarts).
 *
 * @param sample The sample.
 * @param previous The sample before it, if any.
 *
 * @returns The figures.
 */
export const statusPointOf = (
    sample: IStatusSample,
    previous?: IStatusSample,
): IStatusPoint => {
    const { values } = sample;
    const step = previous === undefined ? 0 : sample.at - previous.at;
    // The sample before, where a rate can be taken from it.
    const before = previous !== undefined && step > 0 && step <= STATUS_GAP
        && (valueOf(values, "uptime") ?? 0)
            >= (valueOf(previous.values, "uptime") ?? 0)
        ? previous.values : undefined;

    /**
     * @param name A counter's name, lower case.
     * @param own How much the poll itself adds to it per sample.
     *
     * @returns Its rate per second, if there is one.
     */
    const rate = (name: string, own = 0): number | undefined => {
        const now = valueOf(values, name);
        const then = before === undefined ? undefined : valueOf(before, name);
        if (now === undefined || then === undefined || now < then) {
            return undefined;
        }

        return Math.max(0, now - then - own) / (step / 1000);
    };

    // The sum of those the server gave a rate for.
    const dmlRates = DML_COUNTERS.map((name) => {
        return rate(name.toLowerCase());
    }).filter((value) => { return value !== undefined; });

    const running = valueOf(values, "threads_running");
    const free = valueOf(values, "innodb_buffer_pool_pages_free");
    const total = valueOf(values, "innodb_buffer_pool_pages_total");

    return {
        at: sample.at,
        connected: valueOf(values, "threads_connected"),
        // The poll is one running thread, one SELECT and one question.
        running: running === undefined ? undefined : Math.max(0, running - 1),
        sent: rate("bytes_sent"),
        received: rate("bytes_received"),
        selects: rate("com_select", 1),
        dml: dmlRates.length === 0 ? undefined
            : dmlRates.reduce((sum, value) => { return sum + value; }, 0),
        questions: rate("questions", 1),
        bufferPool: free === undefined || total === undefined || total <= 0
            ? undefined : (total - free) / total * 100,
        dataReads: rate("innodb_data_reads"),
        dataWrites: rate("innodb_data_writes"),
        diskReads: rate("innodb_buffer_pool_reads"),
        cached: valueOf(values, "threads_cached"),
        openFiles: valueOf(values, "open_files"),
        openStreams: valueOf(values, "open_streams"),
        openDefinitions: valueOf(values, "open_table_definitions"),
        openTables: valueOf(values, "open_tables"),
        cacheHits: valueOf(values, "table_open_cache_hits"),
        cacheMisses: valueOf(values, "table_open_cache_misses"),
        readRequests: valueOf(values, "innodb_buffer_pool_read_requests"),
        poolReads: valueOf(values, "innodb_buffer_pool_reads"),
        checkpointAge: valueOf(values, "innodb_checkpoint_age"),
        checkpointMaxAge: valueOf(values, "innodb_checkpoint_max_age"),
    };
};

/**
 * The server's errors for a privilege the user lacks: 1044 (no access to
 * a schema), 1142 / 1143 (a table's or column's command denied), 1227
 * (`Access denied; you need ... the PROCESS privilege(s)`), as the shell
 * writes them: `(1227) ...` (older shells: `MySQL Error (1227): ...`).
 */
const PRIVILEGE_ERROR = /\((?:1044|1142|1143|1227)\)/u;

/**
 * @param message Why a read failed, as the shell wrote it.
 *
 * @returns Whether it failed for a privilege the user lacks: the server
 *          was reached, but the status is not the user's to read.
 */
export const isPrivilegeError = (message: string): boolean => {
    return PRIVILEGE_ERROR.test(message);
};

/**
 * @param points Points, oldest first.
 * @param end The newest time kept.
 *
 * @returns Those within the window before `end`, and the one just before
 *          it, which the lines start from at the window's edge.
 */
export const pointsWithin = <T extends { at: number }>(
    points: readonly T[],
    end: number,
): T[] => {
    const first = points.findIndex((point) => {
        return point.at >= end - STATUS_WINDOW;
    });

    return first === -1 ? points.slice(-1) : points.slice(Math.max(0,
        first - 1));
};
