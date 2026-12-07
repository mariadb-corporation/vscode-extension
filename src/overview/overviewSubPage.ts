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
    OverviewPageRef,
    SubPageHostMessage,
    SubPageWebviewMessage,
} from "./overviewProtocol.js";

/**
 * The host's half of one sub-page of the overview: what it reads and
 * sends while the page is shown in a tab. The tab that shows the page
 * makes one when the page opens and disposes of it when the page closes,
 * the tab with it; a sub-page of a kind to come is one more of these.
 */
export interface IOverviewSubPage {
    /** Starts reading, once the page is shown. */
    start(): void;

    /** One of the page's own messages. */
    onMessage(message: SubPageWebviewMessage): Promise<void>;
    /** Stops: nothing is sent from here on. */
    dispose(): void;
}

/**
 * Makes a sub-page's controller.
 *
 * @param page The page.
 * @param post Sends one of its messages to the tab that shows it.
 * @param holder The tab: what a page keeps going after it closes (a
 *               connection's live status) is the tab's, until the tab
 *               closes (`IOverviewHost.releasePages`).
 *
 * @returns The controller.
 */
export type SubPageFactory = (
    page: OverviewPageRef,
    post: (message: SubPageHostMessage) => void,
    holder: object,
) => IOverviewSubPage;
