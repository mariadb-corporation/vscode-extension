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

import { errorText } from "../../text.js";
import {
    connectionKey,
    type IOverviewConnectionRef,
} from "../overviewProtocol.js";
import type { IInstanceReader } from "./instanceReader.js";
import {
    isPrivilegeError,
    pointsWithin,
    STATUS_INTERVAL,
    statusPointOf,
    type IStatusPoint,
    type IStatusSample,
} from "./instanceStatus.js";

/** What the status is read with: a reader's `readStatus`. */
export type StatusReader = Pick<IInstanceReader, "readStatus">;

/** What a page showing a connection's status is told. */
export interface IStatusWatcher {
    /** A new point. */
    point(point: IStatusPoint): void;
    /**
     * The status could not be read: why. The poll has stopped: the server
     * is not reachable, and is not asked again until the page reaches it.
     */
    failed(message: string): void;
    /** The poll was stopped (the stop on the connection's tile). */
    stopped(): void;
    /**
     * The user lacks a privilege the status needs: why. The poll has
     * stopped, and stays so until the user tries again.
     */
    denied(message: string): void;
}

/** Stops watching. */
export interface IStatusWatch {
    dispose(): void;
}

/**
 * Whether a connection's status is polled while tabs hold it: `polling`;
 * `paused` by the user (its tile or page); `denied`, the user lacking a
 * privilege it needs; `unreachable`, a read having failed. Only `resume`
 * leaves `paused` and `denied`, and only `reached` (its page read the
 * server) leaves `unreachable`.
 */
type PollState = "polling" | "paused" | "denied" | "unreachable";

/**
 * One connection's live status. Polled every `STATUS_INTERVAL` while any
 * holder keeps it - a tab of the overview that opened its page, until the
 * tab closes - whether or not a page shows it, and its state is
 * `polling`; watchers are told of each point. Its points of the last
 * `STATUS_WINDOW` are kept, so a page shown again has them at once.
 */
export class InstanceMonitor {
    #points: IStatusPoint[] = [];
    #last?: IStatusSample;
    readonly #holders = new Set<object>();
    readonly #watchers = new Set<IStatusWatcher>();
    #timer?: ReturnType<typeof setTimeout>;
    #reading = false;
    #state: PollState = "polling";
    /** Why it is `denied`. */
    #reason?: string;

    /**
     * @param connection The connection.
     * @param reader Where the status is read.
     * @param changed Called when it starts or stops polling.
     */
    public constructor(
        public readonly connection: IOverviewConnectionRef,
        private readonly reader: StatusReader,
        private readonly changed: () => void,
    ) { }

    /** The points within the window, oldest first. */
    public get points(): IStatusPoint[] {
        const newest = this.#points.at(-1);

        return newest === undefined ? []
            : pointsWithin(this.#points, newest.at);
    }

    /** Whether it is polled. */
    public get polling(): boolean {
        return this.#holders.size > 0 && this.#state === "polling";
    }

    /**
     * Whether the user stopped it, on its tile or its page: opening its
     * page again does not poll it, until the user resumes it there.
     */
    public get paused(): boolean {
        return this.#state === "paused";
    }

    /**
     * Why the user may not read the status, where a poll found so: it is
     * not polled again, opening its page included, until the user tries
     * again (`resume`).
     */
    public get denied(): string | undefined {
        return this.#state === "denied" ? this.#reason : undefined;
    }

    /**
     * Keeps it for a holder, polling at once where it was not polled and
     * its state lets it.
     *
     * @param holder Who keeps it: a tab.
     */
    public hold(holder: object): void {
        this.#change(() => { this.#holders.add(holder); });
    }

    /** Its page read the server: polled again where a read had failed. */
    public reached(): void {
        if (this.#state === "unreachable") {
            this.#change(() => { this.#state = "polling"; });
        }
    }

    /**
     * Polls it again for a holder after the user stopped it, or after it
     * was denied.
     *
     * @param holder Who keeps it: a tab.
     */
    public resume(holder: object): void {
        this.#change(() => {
            this.#state = "polling";
            this.#holders.add(holder);
        });
    }

    /**
     * Lets a holder go; the poll stops with the last one.
     *
     * @param holder The holder.
     */
    public release(holder: object): void {
        this.#change(() => { this.#holders.delete(holder); });
    }

    /**
     * Stops polling for every holder, telling the watchers; it stays
     * paused until it is resumed. They are told whether or not it was
     * polled: a page whose server was not reached yet, or not reached
     * again, shows the pause all the same.
     */
    public stop(): void {
        const was = this.#state;
        this.#change(() => { this.#state = "paused"; });
        if (was !== "paused") {
            for (const watcher of this.#watchers) {
                watcher.stopped();
            }
        }
    }

    /**
     * Tells a watcher of each point from now on.
     *
     * @param watcher The watcher.
     *
     * @returns What stops telling it.
     */
    public watch(watcher: IStatusWatcher): IStatusWatch {
        this.#watchers.add(watcher);

        return { dispose: () => { this.#watchers.delete(watcher); } };
    }

    /**
     * Makes a change to its holders or state, then starts or stops the
     * poll where whether it is polled changed, telling the listeners.
     *
     * @param change The change.
     */
    #change(change: () => void): void {
        const was = this.polling;
        change();
        if (this.polling === was) {
            return;
        }
        if (this.polling) {
            void this.#poll();
        } else {
            this.#halt();
        }
        this.changed();
    }

    /** Stops the timer; a read under way ends without polling again. */
    #halt(): void {
        clearTimeout(this.#timer);
        this.#timer = undefined;
    }

    /**
     * Reads the status once, tells the watchers, and polls again an
     * interval after this read started, while it is polled.
     *
     * @returns Nothing.
     */
    async #poll(): Promise<void> {
        this.#halt();
        if (this.#reading) {
            // The read under way polls again once it is done.
            return;
        }
        this.#reading = true;
        const started = Date.now();
        try {
            const sample = await this.reader.readStatus(this.connection);
            const point = statusPointOf(sample, this.#last);
            this.#last = sample;
            this.#points = pointsWithin([...this.#points, point], point.at);
            // A read that ends after a stop would undo the stop on the
            // page: it is only kept with the points.
            if (this.polling) {
                for (const watcher of this.#watchers) {
                    watcher.point(point);
                }
            }
        } catch (error) {
            if (this.polling) {
                // Not asked again every interval: a server not reachable
                // until its page reaches it, a privilege lacking until the
                // user tries again. Neither is a pause.
                const message = errorText(error);
                const denied = isPrivilegeError(message);
                this.#reason = message;
                this.#change(() => {
                    this.#state = denied ? "denied" : "unreachable";
                });
                for (const watcher of this.#watchers) {
                    if (denied) {
                        watcher.denied(message);
                    } else {
                        watcher.failed(message);
                    }
                }
            }
        } finally {
            this.#reading = false;
        }
        if (this.polling) {
            this.#timer = setTimeout(() => { void this.#poll(); },
                Math.max(0, STATUS_INTERVAL - (Date.now() - started)));
        }
    }
}

/** The live status of each connection whose page was opened. */
export class InstanceMonitors {
    readonly #monitors = new Map<string, InstanceMonitor>();
    readonly #listeners = new Set<() => void>();

    /**
     * @param reader Where the status is read.
     */
    public constructor(private readonly reader: StatusReader) { }

    /**
     * @param connection A connection.
     *
     * @returns Its monitor, made where there was none.
     */
    public of(connection: IOverviewConnectionRef): InstanceMonitor {
        const key = connectionKey(connection);
        let monitor = this.#monitors.get(key);
        if (monitor === undefined) {
            monitor = new InstanceMonitor(connection, this.reader, () => {
                for (const listener of this.#listeners) {
                    listener();
                }
            });
            this.#monitors.set(key, monitor);
        }

        return monitor;
    }

    /** The connections polled. */
    public get polling(): IOverviewConnectionRef[] {
        return [...this.#monitors.values()].filter((monitor) => {
            return monitor.polling;
        }).map((monitor) => { return monitor.connection; });
    }

    /**
     * Tells when a connection starts or stops being polled.
     *
     * @param listener What is told.
     *
     * @returns What stops telling it.
     */
    public onDidChange(listener: () => void): { dispose(): void } {
        this.#listeners.add(listener);

        return { dispose: () => { this.#listeners.delete(listener); } };
    }

    /**
     * Lets a holder go from every connection it kept polled: its tab
     * closed.
     *
     * @param holder The holder.
     */
    public release(holder: object): void {
        for (const monitor of this.#monitors.values()) {
            monitor.release(holder);
        }
    }

    /**
     * Stops polling the connections no longer listed, and forgets them.
     *
     * @param listed The keys (`connectionKey`) of the connections there are.
     */
    public retain(listed: ReadonlySet<string>): void {
        for (const [key, monitor] of this.#monitors) {
            if (!listed.has(key)) {
                monitor.stop();
                this.#monitors.delete(key);
            }
        }
    }

    /** Stops every poll. Used when the extension shuts down. */
    public dispose(): void {
        for (const monitor of this.#monitors.values()) {
            monitor.stop();
        }
        this.#monitors.clear();
        this.#listeners.clear();
    }
}
