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
 * One connection's live status. Polled every `STATUS_INTERVAL` while any
 * holder keeps it - a tab of the overview that opened its page, until the
 * tab closes - whether or not a page shows it, until a read fails; watchers are told of each
 * point. Its points of the last `STATUS_WINDOW` are kept, so a page shown
 * again has them at once.
 */
export class InstanceMonitor {
    #points: IStatusPoint[] = [];
    #last?: IStatusSample;
    readonly #holders = new Set<object>();
    readonly #watchers = new Set<IStatusWatcher>();
    #timer?: ReturnType<typeof setTimeout>;
    #reading = false;
    #paused = false;
    #denied?: string;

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
        return this.#holders.size > 0;
    }

    /**
     * Whether the user stopped it, on its tile or its page: opening its
     * page again does not poll it, until the user resumes it there.
     */
    public get paused(): boolean {
        return this.#paused;
    }

    /**
     * Why the user may not read the status, where a poll found so: it is
     * not polled again, opening its page included, until the user tries
     * again (`resume`).
     */
    public get denied(): string | undefined {
        return this.#denied;
    }

    /**
     * Keeps it polled for a holder, polling at once where it was not.
     *
     * @param holder Who keeps it: a tab.
     */
    public hold(holder: object): void {
        const was = this.polling;
        this.#holders.add(holder);
        if (!was) {
            void this.#poll();
            this.changed();
        }
    }

    /**
     * Polls it again for a holder after the user stopped it.
     *
     * @param holder Who keeps it: a tab.
     */
    public resume(holder: object): void {
        this.#paused = false;
        this.#denied = undefined;
        this.hold(holder);
    }

    /**
     * Lets a holder go; the poll stops with the last one.
     *
     * @param holder The holder.
     */
    public release(holder: object): void {
        if (this.#holders.delete(holder) && !this.polling) {
            this.#halt();
            this.changed();
        }
    }

    /**
     * Stops polling for every holder, telling the watchers; it stays
     * paused until it is resumed.
     */
    public stop(): void {
        this.#paused = true;
        if (!this.polling) {
            return;
        }
        this.#holders.clear();
        this.#halt();
        for (const watcher of this.#watchers) {
            watcher.stopped();
        }
        this.changed();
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

    /** Stops the timer; a read under way ends without polling again. */
    #halt(): void {
        clearTimeout(this.#timer);
        this.#timer = undefined;
    }

    /**
     * Reads the status once, tells the watchers, and polls again an
     * interval after this read started, while it is held.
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
                // Not reachable: asked again only once the page reached
                // it, not every interval. Not a pause: the user did not
                // ask for it.
                this.#holders.clear();
                const message = errorText(error);
                // Reached, but not the user's to read: asked again only
                // when the user tries, not each time the page opens.
                this.#denied = isPrivilegeError(message) ? message
                    : undefined;
                for (const watcher of this.#watchers) {
                    if (this.#denied === undefined) {
                        watcher.failed(message);
                    } else {
                        watcher.denied(message);
                    }
                }
                this.changed();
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
