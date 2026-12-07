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
import { useLayoutEffect, useRef, useState } from "preact/hooks";

/**
 * Content of a sub-page's section that scrolls past a height of its own,
 * faded into the background at an edge where there is more to scroll to:
 * at the bottom until it is scrolled to the end, at the top once it is
 * scrolled down. The fades are drawn over the content and let clicks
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
    const content = useRef<HTMLDivElement>(null);
    const [edges, setEdges] = useState({ top: false, bottom: false });

    useLayoutEffect(() => {
        const element = box.current;
        if (element === null) {
            return undefined;
        }
        const measure = (): void => {
            const { scrollTop, scrollHeight, clientHeight } = element;
            // A pixel of slack: a zoomed view scrolls in fractions.
            const top = scrollTop > 1;
            const bottom = scrollTop + clientHeight < scrollHeight - 1;
            setEdges((last) => {
                return last.top === top && last.bottom === bottom
                    ? last : { top, bottom };
            });
        };
        measure();
        element.addEventListener("scroll", measure, { passive: true });
        // The box resized, or what is in it grew or shrank.
        const observer = typeof ResizeObserver === "undefined"
            ? undefined : new ResizeObserver(measure);
        observer?.observe(element);
        if (content.current !== null) {
            observer?.observe(content.current);
        }

        return () => {
            element.removeEventListener("scroll", measure);
            observer?.disconnect();
        };
    }, []);

    return (
        <div
            ref={box}
            class={`scroll-fade ${props.class}`
                + (edges.top ? " fade-top" : "")
                + (edges.bottom ? " fade-bottom" : "")}
        >
            <div ref={content}>{props.children}</div>
        </div>
    );
};
