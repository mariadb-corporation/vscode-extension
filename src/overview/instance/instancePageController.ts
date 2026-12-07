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
import type { InstanceHostMessage, InstanceWebviewMessage }
    from "./instanceProtocol.js";
import type { IInstanceReader } from "./instanceReader.js";

/**
 * The host's half of the Database Instance page: reads the server once
 * the page opens, and again when it asks after a failure.
 */
export class InstancePageController implements IOverviewSubPage {
    #disposed = false;
    /** Each read; a newer one makes the one under way stale. */
    #reading = 0;

    /**
     * @param page The page: the connection it is of.
     * @param reader Where the server is read.
     * @param post Sends a message to the page.
     * @param log Writes to the extension's log.
     */
    public constructor(
        private readonly page: IInstancePageRef,
        private readonly reader: IInstanceReader,
        private readonly post: (message: InstanceHostMessage) => void,
        private readonly log: (message: string) => void,
    ) { }

    public start(): void {
        void this.#read();
    }

    public async onMessage(message: InstanceWebviewMessage): Promise<void> {
        if (message.type === "retry") {
            await this.#read();
        }
    }

    public dispose(): void {
        this.#disposed = true;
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
            const info = await this.reader.readInfo(this.page.connection);
            if (current()) {
                this.post({ type: "instanceInfo", info });
            }
        } catch (error) {
            if (current()) {
                this.log(`The Database Instance page could not read '${
                    this.page.connection.uri}': ${errorText(error)}`);
                this.post({ type: "instanceFailed",
                    message: errorText(error) });
            }
        }
    }
}
