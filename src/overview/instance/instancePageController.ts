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

import { OBJECT_GROUP_LABELS } from "../../mcp/types.js";
import { errorText } from "../../text.js";
import type { IOverviewSubPage } from "../overviewSubPage.js";
import type { IInstancePageRef } from "../overviewProtocol.js";
import {
    listBatch,
    type IBatch,
    type IInstanceCatalog,
} from "./instanceCatalog.js";
import type { InstanceMonitors, IStatusWatch } from "./instanceMonitor.js";
import type { InstanceHostMessage, InstanceWebviewMessage }
    from "./instanceProtocol.js";
import type { IInstanceReader } from "./instanceReader.js";
import { isMariaDb, type IInstanceInfo } from "./instanceModel.js";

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
 * asks, a batch at a time, and so does its User Accounts section.
 */
export class InstancePageController implements IOverviewSubPage {
    #disposed = false;
    /** Each read; a newer one makes the one under way stale. */
    #reading = 0;
    #watch?: IStatusWatch;
    /** The listening for the connection's schemas changing. */
    #schemas?: { dispose(): void };
    /** What the last read found: which server the accounts are on. */
    #info?: IInstanceInfo;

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
        this.#schemas = this.services.catalog.onDidChangeSchemas(
            this.page.connection,
            () => { this.post({ type: "schemasChanged" }); });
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
                await this.#list("the schemas", catalog.pageSizes.schemas(),
                    (limit) => {
                        return catalog.listSchemas(connection,
                            { limit, offset, namePrefix: filter });
                    },
                    ({ names, ...batch }) => {
                        return { type: "schemas", filter, offset, ...batch,
                            names: names.map((schema) => {
                                return schema.name;
                            }),
                            system: names.filter((schema) => {
                                return schema.system;
                            }).map((schema) => { return schema.name; }) };
                    },
                    (error) => {
                        return { type: "schemasFailed", filter, offset,
                            message: error };
                    });
                break;
            }

            case "listObjects": {
                const { schema, objectType, filter, offset } = message;
                await this.#list(`the ${OBJECT_GROUP_LABELS[objectType]
                    .toLowerCase()} in '${schema}'`,
                    catalog.pageSizes.objects(),
                    (limit) => {
                        return catalog.listObjects(connection, schema,
                            objectType, { limit, offset, namePrefix: filter });
                    },
                    (batch) => {
                        return { type: "objects", schema, objectType, filter,
                            offset, ...batch };
                    },
                    (error) => {
                        return { type: "objectsFailed", schema, objectType,
                            filter, offset, message: error };
                    });
                break;
            }

            case "listAccounts": {
                const { filter, offset } = message;
                // Listed once the server was read: MariaDB until known.
                const mariadb = this.#info === undefined
                    || isMariaDb(this.#info);
                await this.#list("the user accounts",
                    catalog.pageSizes.accounts(),
                    (limit) => {
                        return this.services.reader.listAccounts(connection,
                            { limit, offset, namePrefix: filter }, mariadb);
                    },
                    (batch) => {
                        return { type: "accounts", filter, offset, ...batch };
                    },
                    (error) => {
                        return { type: "accountsFailed", filter, offset,
                            message: error };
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

            case "editSchema": {
                catalog.editSchema(connection, message.schema);
                break;
            }

            default: {
                break;
            }
        }
    }

    public dispose(): void {
        this.#disposed = true;
        this.#schemas?.dispose();
        // The poll goes on for the tab: the tile shows it, and stops it.
        this.#watch?.dispose();
    }

    /**
     * Lists one batch the Schemas or User Accounts section asked for and
     * sends it, or why it could not be listed; neither once the page
     * closed. A reply the
     * page has moved on from (another filter, a batch that does not follow
     * those shown) is the page's to drop: it knows what it shows.
     *
     * @param what What is listed, for the log.
     * @param pageSize How many a batch holds.
     * @param list Lists at most `limit` names.
     * @param listed The message that sends the batch.
     * @param failed The message that says why it could not be listed.
     *
     * @returns Nothing.
     */
    async #list<T>(
        what: string,
        pageSize: number,
        list: (limit: number) => Promise<T[]>,
        listed: (batch: IBatch<T>) => InstanceHostMessage,
        failed: (message: string) => InstanceHostMessage,
    ): Promise<void> {
        try {
            const batch = await listBatch(pageSize, list);
            if (!this.#disposed) {
                this.post(listed(batch));
            }
        } catch (error) {
            if (!this.#disposed) {
                this.services.log(`The Database Instance page could not list ${
                    what} of '${this.page.connection.uri}': ${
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
                this.#info = info;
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
