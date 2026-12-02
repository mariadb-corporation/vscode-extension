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

import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import { placeBelowOrAbove } from "./position.js";

/** How long the pointer rests on a hint's element before it shows. */
export const HINT_DELAY_MS = 500;

/** The gap between the element and its hint. */
const HINT_GAP = 4;

/** How far the hint stays clear of the window's edges. */
const HINT_MARGIN = 8;

/**
 * Something with a hint that shows once the pointer rests on it - moving
 * starts the wait over - and at once on a click, which also closes it
 * again. A `title` stands in for none of that: it may never come up in a
 * webview, and a click does nothing to it. Leaving, Escape or a click
 * elsewhere closes it.
 *
 * Around a button, whose click is its own (`onClick: false`), the hint
 * comes only on resting, and the click closes it; the button keeps its
 * own focus and label.
 *
 * @param props.hint What it says.
 * @param props.className The element's class.
 * @param props.onClick Whether a click shows the hint; true by default.
 * @param props.children The element's content.
 */
export const WithHint = ({ hint, className, onClick = true, children }: {
    hint: string;
    className?: string;
    onClick?: boolean;
    children: ComponentChildren;
}): JSX.Element => {
    const anchor = useRef<HTMLSpanElement>(null);
    const popup = useRef<HTMLSpanElement | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout>>();
    // Shown, as the element was then.
    const [place, setPlace] = useState<DOMRect>();

    const open = (): void => {
        clearTimeout(timer.current);
        setPlace(anchor.current?.getBoundingClientRect());
    };
    const close = (): void => {
        clearTimeout(timer.current);
        setPlace(undefined);
    };

    // On the page's body, where no box around the element clips it;
    // measured before it is painted, then put below the element where it
    // fits and above where it does not, clear of the window's edges.
    useLayoutEffect(() => {
        if (place === undefined) {
            return undefined;
        }
        const element = document.createElement("span");
        element.className = "hintPopup";
        element.setAttribute("role", "tooltip");
        element.textContent = hint;
        document.body.appendChild(element);
        popup.current = element;
        const at = placeBelowOrAbove(place,
            { width: element.offsetWidth, height: element.offsetHeight },
            { width: window.innerWidth, height: window.innerHeight },
            { gap: HINT_GAP, margin: HINT_MARGIN });
        element.style.top = `${at.top}px`;
        element.style.left = `${at.left}px`;

        return () => {
            element.remove();
            popup.current = null;
        };
    }, [place, hint]);
    const rest = (): void => {
        if (place !== undefined) {
            return;
        }
        clearTimeout(timer.current);
        timer.current = setTimeout(open, HINT_DELAY_MS);
    };

    useEffect(() => {
        if (place === undefined) {
            return undefined;
        }
        const onKey = (event: KeyboardEvent): void => {
            if (event.key === "Escape") {
                close();
            }
        };
        const onDown = (event: MouseEvent): void => {
            const target = event.target as Node;
            if (!anchor.current?.contains(target)
                && !popup.current?.contains(target)) {
                close();
            }
        };
        window.addEventListener("keydown", onKey);
        window.addEventListener("mousedown", onDown);

        return () => {
            window.removeEventListener("keydown", onKey);
            window.removeEventListener("mousedown", onDown);
        };
    }, [place]);
    useEffect(() => { return () => { clearTimeout(timer.current); }; }, []);

    return <span ref={anchor}
        className={`withHint${onClick ? " withHintClick" : ""} ${
            className ?? ""}`}
        tabIndex={onClick ? 0 : undefined}
        aria-label={onClick ? hint : undefined}
        onMouseEnter={rest} onMouseMove={rest} onMouseLeave={close}
        onClick={() => {
            if (onClick && place === undefined) {
                open();
            } else {
                close();
            }
        }}
        onKeyDown={onClick ? (event) => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                open();
            }
        } : undefined}>
        {children}
    </span>;
};
