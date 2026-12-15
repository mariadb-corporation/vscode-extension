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

import { render } from "preact";

import type { OverviewPageRef }
    from "../../src/overview/overviewProtocol.js";
import { Tooltips } from "./dialogParts.js";
import { OverviewApp } from "./overview/OverviewApp.js";
import { SUB_PAGES } from "./overview/pages.js";
import "./overviewStyles.css";
import "./pageHeader.css";
import "./msm/projectInformation.css";
import "./overview/subPageStyles.css";

/**
 * @param data The root's `data-page`: a moved out tab's page, as JSON.
 *
 * @returns The page, where there is one.
 */
const fixedPageOf = (data: string | undefined): OverviewPageRef | undefined => {
    if (data === undefined) {
        return undefined;
    }
    const page = JSON.parse(data) as Partial<OverviewPageRef>;

    return page.kind !== undefined && page.kind in SUB_PAGES
        ? page as OverviewPageRef : undefined;
};

const root = document.getElementById("root");
if (root) {
    // Drawn by the page: a title's tooltip often does not show in a
    // webview.
    render(<><OverviewApp fixedPage={fixedPageOf(root.dataset.page)} />
        <Tooltips /></>, root);
}
