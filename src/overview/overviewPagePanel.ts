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

import * as vscode from "vscode";

import type { IProjectMove } from "./overviewModel.js";
import { OverviewPanelBase, type IOverviewHost } from "./overviewPanelBase.js";
import {
    movedPage,
    PAGE_SECTIONS,
    pageKey,
    pageTitle,
    type OverviewPageRef,
    type PageSection,
} from "./overviewProtocol.js";

/** The view type a moved out sub-page's panel is registered under. */
export const OVERVIEW_PAGE_VIEW_TYPE = "mariadb.overviewPage";

/**
 * A sub-page of the overview moved out into an editor tab of its own, so
 * it can be kept open beside the overview. The same bundle as the
 * overview's, started on the page; its path shows the overview's tab, and
 * it closes where the page would go back home (its connection deleted,
 * its project removed from the list).
 *
 * One tab per page: asking again reveals it. Not restored after a reload
 * of the window.
 */
export class OverviewPagePanel extends OverviewPanelBase {
    static readonly #open = new Map<string, OverviewPagePanel>();

    private constructor(
        extensionUri: vscode.Uri,
        host: IOverviewHost,
        private page: OverviewPageRef,
    ) {
        super(OVERVIEW_PAGE_VIEW_TYPE, pageTitle(page), extensionUri, host,
            page);
    }

    /**
     * Shows a sub-page in its own tab.
     *
     * @param extensionUri The root of the installed extension.
     * @param host What the overview needs from the extension.
     * @param page The page.
     *
     * @returns Nothing.
     */
    public static show(
        extensionUri: vscode.Uri,
        host: IOverviewHost,
        page: OverviewPageRef,
    ): void {
        const key = pageKey(page);
        const open = OverviewPagePanel.#open.get(key);
        if (open) {
            open.panel.reveal(vscode.ViewColumn.Active);

            return;
        }

        OverviewPagePanel.#open.set(key,
            new OverviewPagePanel(extensionUri, host, page));
    }

    /**
     * Closes every moved out page. Used when the extension shuts down.
     *
     * @returns Nothing.
     */
    public static disposeAll(): void {
        for (const panel of [...OverviewPagePanel.#open.values()]) {
            panel.close();
        }
    }

    protected onClosed(): void {
        OverviewPagePanel.#open.delete(pageKey(this.page));
    }

    protected onPageClosed(): void {
        this.close();
    }

    protected onProjectMoved(move: IProjectMove): void {
        const moved = movedPage(this.page, move);
        if (moved === undefined) {
            return;
        }
        OverviewPagePanel.#open.delete(pageKey(this.page));
        OverviewPagePanel.#open.set(pageKey(moved), this);
        this.page = moved;
        this.panel.title = pageTitle(moved);
    }

    protected shows(section: PageSection): boolean {
        return PAGE_SECTIONS[this.page.kind] === section;
    }

    protected async onReady(): Promise<void> {
        this.sendCollapsed();
        // The one its page is in: where it is filed, whether it is gone.
        await Promise.all([this.sendConnections(), this.sendProjects()]);
    }
}
