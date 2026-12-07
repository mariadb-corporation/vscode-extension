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
import type { IOverviewSubPage } from "../overviewSubPage.js";
import type { IInstancePageRef } from "../overviewProtocol.js";
import { listBatch, type IInstanceCatalog } from "./instanceCatalog.js";
import type { InstanceMonitors, IStatusWatch } from "./instanceMonitor.js";
import type { InstanceHostMessage, InstanceWebviewMessage }
    from "./instanceProtocol.js";
import type { IInstanceReader } from "./instanceReader.js";

/** What the controller needs of the extension. */
export interface IInstancePageServices {
    /** Where the server is read. */
    reader: IInstanceReader;
    /** The live status of each connection. */
    monitors: InstanceMonitors;
    /** Where the Schemas section lists the schemas and their objects. */
    catalog: IInstanceCatalog;
    /** Writes to the extension's log. */
    log(message: string): void;
}

/**
 * The host's half of the Database Instance page: reads the server once
 * the page opens, and again when its Connect asks after a failure. A read
 * that reaches the server starts its connection's live status, kept polled
 * for the tab that opened it until that tab closes, a poll fails (the
 * server is not reachable: Connect again) or the user stops it, on the
 * tile or the page; stopped, it stays so until the user resumes it on the
 * page. A server not reached is not polled; one whose status the user
 * lacks the privileges for stops at the first poll and is not polled
 * again until the user tries (the pause button). The page is sent the points
 * while it is shown. Its Schemas section lists what it asks for, when it
 * asks: a listing that a newer one of the same overtook is dropped.
 */
export class InstancePageController implements IOverviewSubPage {
    #disposed = false;
    /** Each read; a newer one makes the one under way stale. */
    #reading = 0;
    #watch?: IStatusWatch;
    /** Each listing, by what it lists; a newer one makes it stale. */
    readonly #listing = new Map<string, number>();

    /**
     * @param page The page: the connection it is of.
     * @param services What it needs of the extension.
     * @param post Sends a message to the page.
     * @param holder The tab showing it, which keeps the poll going.
     */
    public constructor(
        private readonly page: IInstancePageRef,
        private readonly services: IInstancePageServices,
        private readonly post: (message: InstanceHostMessage) => void,
        private readonly holder: object,
    ) { }

    public start(): void {
        const monitor = this.services.monitors.of(this.page.connection);
        this.post({ type: "statusHistory", points: monitor.points });
        this.#watch = monitor.watch({
            point: (point) => { this.post({ type: "statusPoint", point }); },
            failed: (message) => {
                this.post({ type: "statusFailed", message });
            },
            stopped: () => { this.post({ type: "statusStopped" }); },
            denied: (message) => {
                this.post({ type: "statusDenied", message });
            },
        });
        if (monitor.paused) {
            // The user stopped it, here or on the tile: it stays stopped.
            this.post({ type: "statusStopped" });
        } else if (monitor.denied !== undefined) {
            // Not the user's to read: not asked again until they try.
            this.post({ type: "statusDenied", message: monitor.denied });
        }
        void this.#read();
    }

    public async onMessage(message: InstanceWebviewMessage): Promise<void> {
        const { connection } = this.page;
        const { catalog, monitors } = this.services;
        switch (message.type) {
            case "retry": {
                await this.#read();
                break;
            }

            case "pauseStatus": {
                monitors.of(connection).stop();
                break;
            }

            case "resumeStatus": {
                if (!this.#disposed) {
                    monitors.of(connection).resume(this.holder);
                }
                break;
            }

            case "listSchemas": {
                const { filter, offset } = message;
                await this.#list("schemas", async () => {
                    const batch = await listBatch(
                        catalog.pageSizes.schemas(), (limit) => {
                            return catalog.listSchemas(connection,
                                { limit, offset, namePrefix: filter });
                        });

                    return { type: "schemas", filter, offset, ...batch };
                }, (error) => {
                    return { type: "schemasFailed", filter, message: error };
                });
                break;
            }

            case "listObjects": {
                const { schema, objectType, filter, offset } = message;
                await this.#list(`objects:${objectType}:${schema}`,
                    async () => {
                        const batch = await listBatch(
                            catalog.pageSizes.objects(), (limit) => {
                                return catalog.listObjects(connection,
                                    schema, objectType,
                                    { limit, offset, namePrefix: filter });
                            });

                        return { type: "objects", schema, objectType,
                            filter, offset, ...batch };
                    }, (error) => {
                        return { type: "objectsFailed", schema, objectType,
                            filter, message: error };
                    });
                break;
            }

            case "showObject": {
                catalog.showObject(connection, message.schema,
                    message.objectType, message.name);
                break;
            }

            case "objectAction": {
                catalog.objectAction(connection, message.schema,
                    message.name, message.action);
                break;
            }

            default: {
                break;
            }
        }
    }

    public dispose(): void {
        this.#disposed = true;
        // The poll goes on for the tab: the tile shows it, and stops it.
        this.#watch?.dispose();
    }

    /**
     * Lists one thing the Schemas section asked for and sends it, or why
     * it could not be listed; neither once the page closed or a newer
     * listing of the same started.
     *
     * @param key What is listed.
     * @param list Lists it: the message that sends it.
     * @param failed The message that says why it could not be listed.
     *
     * @returns Nothing.
     */
    async #list(
        key: string,
        list: () => Promise<InstanceHostMessage>,
        failed: (message: string) => InstanceHostMessage,
    ): Promise<void> {
        const listing = (this.#listing.get(key) ?? 0) + 1;
        this.#listing.set(key, listing);
        const current = (): boolean => {
            return !this.#disposed && this.#listing.get(key) === listing;
        };
        try {
            const message = await list();
            if (current()) {
                this.post(message);
            }
        } catch (error) {
            if (current()) {
                this.services.log(`The Database Instance page could not list ${
                    key} of '${this.page.connection.uri}': ${
                    errorText(error)}`);
                this.post(failed(errorText(error)));
            }
        }
    }

    /**
     * Reads what the header shows and sends it, unless the page closed or
     * a newer read started meanwhile; says why where it could not.
     *
     * @returns Nothing.
     */
    async #read(): Promise<void> {
        const reading = ++this.#reading;
        const current = (): boolean => {
            return !this.#disposed && reading === this.#reading;
        };
        try {
            const info = await this.services.reader.readInfo(this.page.connection);
            if (current()) {
                this.post({ type: "instanceInfo", info });
                // Reached: polled, unless the user stopped it or may not
                // read it - the monitor's to say.
                const monitor = this.services.monitors.of(
                    this.page.connection);
                monitor.hold(this.holder);
                monitor.reached();
            }
        } catch (error) {
            if (current()) {
                this.services.log(`The Database Instance page could not read '${
                    this.page.connection.uri}': ${errorText(error)}`);
                this.post({ type: "instanceFailed",
                    message: errorText(error) });
            }
        }
    }
}
