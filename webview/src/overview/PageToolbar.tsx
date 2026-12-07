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

import type { IOverviewHomeTarget }
    from "../../../src/overview/overviewProtocol.js";

/** One step of a sub-page's path: where it goes, none for the page itself. */
export interface IPathStep {
    label: string;
    target?: IOverviewHomeTarget;
}

/**
 * The bar fixed at the top of a sub-page: its path on the left, each step
 * back to a place of the home page, and on the right the button that
 * moves the page out into an editor tab of its own (left out where it is
 * in one already).
 *
 * @param props `steps`, the path; `go`, what a step's click does;
 *              `onMoveOut`, what the button does.
 *
 * @returns The toolbar.
 */
export const PageToolbar = (props: {
    steps: IPathStep[];
    go(target: IOverviewHomeTarget): void;
    onMoveOut?(): void;
}): preact.JSX.Element => {
    const { steps, go, onMoveOut } = props;

    return (
        <div class="overview-page-toolbar">
            <nav class="overview-page-path" aria-label="Path">
                {steps.map((step, index) => {
                    const { target } = step;

                    return (
                        <span class="overview-page-step" key={index}>
                            {index > 0 && (
                                <span class="overview-page-separator"
                                    aria-hidden="true">/</span>
                            )}
                            {target === undefined ? (
                                <span class="overview-crumb current"
                                    aria-current="page">
                                    {step.label}
                                </span>
                            ) : (
                                <button
                                    type="button"
                                    class="overview-crumb"
                                    onClick={() => { go(target); }}
                                >
                                    {step.label}
                                </button>
                            )}
                        </span>
                    );
                })}
            </nav>
            {onMoveOut && (
                <button
                    type="button"
                    class="overview-page-move"
                    data-tooltip="Open in Its Own Editor Tab"
                    aria-label="Open in Its Own Editor Tab"
                    onClick={onMoveOut}
                >
                    <span class="codicon codicon-link-external" />
                </button>
            )}
        </div>
    );
};
