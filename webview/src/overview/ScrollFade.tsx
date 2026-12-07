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
import { useRef } from "preact/hooks";

import { useScrollFades } from "../dialogParts.js";

/**
 * Content of a sub-page's section that scrolls past a height of its own,
 * faded into the background at an edge where there is more to scroll to:
 * at the bottom until it is scrolled to the end, at the top once it is
 * scrolled down - measured as the dialogs' scrolling areas are
 * (`useScrollFades`). The fades are drawn over the content and let clicks
 * through.
 *
 * @param props `class`, the scrolling box's own class, which sets its
 *              height; `children`, what it holds.
 *
 * @returns The box.
 */
export const ScrollFade = (props: {
    class: string;
    children: ComponentChildren;
}): preact.JSX.Element => {
    const box = useRef<HTMLDivElement>(null);
    const { above, below } = useScrollFades(box);

    return (
        <div
            ref={box}
            class={`overview-scroll-fade ${props.class}`
                + (above ? " fade-top" : "")
                + (below ? " fade-bottom" : "")}
        >
            {/* One child: the hook watches it grow and shrink. */}
            <div>{props.children}</div>
        </div>
    );
};
