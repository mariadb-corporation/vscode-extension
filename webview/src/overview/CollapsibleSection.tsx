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

import type { ComponentChildren } from "preact";

/**
 * A section of a sub-page whose heading collapses and expands it. Whether
 * it is collapsed is the overview's to keep, per workspace, by the
 * section's id.
 *
 * @param props `title`; `collapsed`; `onToggle`, handed whether it is to
 *              be collapsed; `minor`, a section inside another, headed
 *              smaller; `actions`, buttons at the heading's right end,
 *              outside its toggle; `children`, what it holds.
 *
 * @returns The section.
 */
export const CollapsibleSection = (props: {
    title: string;
    collapsed: boolean;
    onToggle(collapsed: boolean): void;
    minor?: boolean;
    actions?: ComponentChildren;
    children: ComponentChildren;
}): preact.JSX.Element => {
    const { title, collapsed, onToggle, minor, actions } = props;
    const Heading = minor === true ? "h3" : "h2";

    return (
        <section
            class={"overview-subsection" + (minor === true ? " minor" : "")}
            aria-label={title}
        >
            <Heading class="overview-subsection-heading">
                <button
                    type="button"
                    class="overview-subsection-toggle"
                    aria-expanded={!collapsed}
                    onClick={() => { onToggle(!collapsed); }}
                >
                    <span class={"codicon codicon-chevron-"
                        + (collapsed ? "right" : "down")} />
                    {title}
                </button>
                {actions !== undefined && (
                    <span class="overview-subsection-actions">{actions}</span>
                )}
            </Heading>
            {!collapsed && (
                <div class="overview-subsection-body">{props.children}</div>
            )}
        </section>
    );
};
