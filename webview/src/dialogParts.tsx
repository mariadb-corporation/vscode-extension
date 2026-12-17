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

import type { RefObject } from "preact";
import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from "preact/hooks";

import { colorLabel } from "../../src/connections/connectionDetails.js";
import {
    CONNECTION_COLORS,
    type ConnectionColor,
} from "../../src/mcp/types.js";
import { placeBelowOrAbove } from "./position.js";

/**
 * What the two dialogs - the connection editor and New Sandbox - are both
 * built from, so they lay out and behave alike.
 */

/** A labelled row, which is how every field is laid out. */
export const Field = (props: {
    caption: string;
    hint?: string;
    children: preact.ComponentChildren;
}): preact.JSX.Element => {
    return (
        <label class="field">
            <span class="field-caption">{props.caption}</span>
            {props.children}
            {props.hint === undefined
                ? null
                : <span class="field-hint">{props.hint}</span>}
        </label>
    );
};

/**
 * A labelled checkbox, as the MSM dialogs' object lists tick objects and
 * whole kinds: `some` shows a kind some of whose objects are ticked as
 * neither ticked nor unticked.
 */
export const TickBox = (props: {
    name: string;
    checked: boolean;
    label: string;
    disabled: boolean;
    onTick: (on: boolean) => void;
    value?: string;
    tooltip?: string;
    some?: boolean;
}): preact.JSX.Element => {
    const some = props.some ?? false;

    return (
        <label class="checkbox" data-tooltip={props.tooltip}>
            <input
                type="checkbox"
                name={props.name}
                value={props.value}
                checked={props.checked}
                ref={(element) => {
                    if (element !== null) {
                        element.indeterminate = some;
                    }
                }}
                disabled={props.disabled}
                onChange={(event) => {
                    props.onTick(event.currentTarget.checked);
                }}
            />
            <span>{props.label}</span>
        </label>
    );
};

/**
 * The connections' six colors and None, as round swatches to pick from:
 * the Color field of the connection editor and of the MSM dialogs.
 *
 * Not a `Field`: a <label> hands a click anywhere in it to its first
 * button.
 */
export const ColorSwatches = (props: {
    /** The caption's id, which names the radio group. */
    id: string;
    /** The color picked; "" for none. */
    value: string;
    disabled: boolean;
    /** A line under the swatches, if they need one. */
    hint?: string;
    onPick: (color: ConnectionColor | "") => void;
    /**
     * What each colour is where it is not the theme's: a diagram figure's,
     * stored as such.
     */
    palette?: Readonly<Record<ConnectionColor, string>>;
}): preact.JSX.Element => {
    return (
        <div class="field">
            <span class="field-caption" id={props.id}>Color</span>
            <div
                class="row wrap colors"
                role="radiogroup"
                aria-labelledby={props.id}
            >
                {(["", ...CONNECTION_COLORS] as const).map((choice) => {
                    const name = colorLabel(choice || undefined);

                    return (
                        <button
                            key={choice || "none"}
                            type="button"
                            role="radio"
                            name="color"
                            value={choice}
                            aria-checked={props.value === choice}
                            aria-label={name}
                            data-tooltip={name}
                            class={props.value === choice
                                ? "swatch selected" : "swatch"}
                            style={choice === "" ? undefined : {
                                background: props.palette?.[choice]
                                    ?? `var(--vscode-charts-${choice})`,
                            }}
                            disabled={props.disabled}
                            onClick={() => { props.onPick(choice); }}
                        >
                            {choice === "" ? (
                                <span
                                    class="codicon codicon-circle-slash"
                                    aria-hidden="true"
                                />
                            ) : null}
                        </button>
                    );
                })}
            </div>
            {props.hint === undefined ? null
                : <span class="field-hint">{props.hint}</span>}
        </div>
    );
};

/** Which edges of a scrolling area have content hidden past them. */
export interface IScrollFades {
    above: boolean;
    below: boolean;
    /**
     * How wide the area's scrollbar is, which the fades stop short of. Zero
     * where scrollbars overlay the content, as macOS draws them by default:
     * leaving room there would leave an unfaded strip down the edge.
     */
    scrollbar: number;
}

/**
 * Tracks whether an area can be scrolled further up or down, so a fade can
 * say so at the edge where fields are cut off. A tab's lower fields are
 * otherwise easy to miss: nothing about a half-empty looking panel says it
 * scrolls.
 *
 * Measured after every render - and once more on the frame after, since a
 * webview is still being sized, styled and given its fonts while the first
 * renders happen - and on every other thing that moves the answer: a scroll,
 * the area or its content resizing, the window resizing, the fonts arriving,
 * the content being swapped by a tab switch. The pointer entering the area
 * is the last resort: whatever was missed, the user is about to look there.
 *
 * @param area The scrolling element.
 *
 * @returns The edges with more beyond them.
 */
export const useScrollFades = (
    area: RefObject<HTMLElement>,
): IScrollFades => {
    const [fades, setFades] = useState<IScrollFades>({
        above: false, below: false, scrollbar: 0,
    });

    const measure = (): void => {
        const element = area.current;
        if (element === null) {
            return;
        }
        // A pixel of slack: zoomed layouts report fractional heights, and
        // a fade over nothing is worse than none.
        const above = element.scrollTop > 1;
        const below = element.scrollTop + element.clientHeight
            < element.scrollHeight - 1;
        // The borders are the only other thing between the two widths.
        const style = getComputedStyle(element);
        const scrollbar = Math.max(0, element.offsetWidth
            - element.clientWidth
            - (parseFloat(style.borderLeftWidth) || 0)
            - (parseFloat(style.borderRightWidth) || 0));
        setFades((current) => {
            return current.above === above && current.below === below
                && current.scrollbar === scrollbar
                ? current
                : { above, below, scrollbar };
        });
    };

    useLayoutEffect(() => {
        measure();
        const frame = requestAnimationFrame(measure);

        return () => { cancelAnimationFrame(frame); };
    });

    useEffect(() => {
        const element = area.current;
        if (element === null) {
            return undefined;
        }

        element.addEventListener("scroll", measure, { passive: true });
        element.addEventListener("pointerenter", measure);
        window.addEventListener("resize", measure);
        document.fonts?.addEventListener("loadingdone", measure);
        void document.fonts?.ready.then(measure);

        // Watching the content as well as the area: a group that appears
        // grows the content without resizing the area around it. The content
        // is re-watched whenever it is swapped, which a tab switch does.
        const resizes = typeof ResizeObserver === "undefined"
            ? undefined
            : new ResizeObserver(measure);
        const watchContent = (): void => {
            resizes?.disconnect();
            resizes?.observe(element);
            for (const child of element.children) {
                resizes?.observe(child);
            }
        };
        watchContent();
        const swaps = new MutationObserver(() => {
            watchContent();
            measure();
        });
        swaps.observe(element, { childList: true });

        return () => {
            element.removeEventListener("scroll", measure);
            element.removeEventListener("pointerenter", measure);
            window.removeEventListener("resize", measure);
            document.fonts?.removeEventListener("loadingdone", measure);
            resizes?.disconnect();
            swaps.disconnect();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return fades;
};

/**
 * The row of tabs above a dialog's body, one button per tab.
 *
 * @param props The tabs, which one is showing, and what a click does.
 *
 * @returns The rendered tab list.
 */
export const TabStrip = <T extends string>(props: {
    tabs: readonly T[];
    current: T;
    /** What each tab's tooltip says it holds, where it has one. */
    tooltips?: Record<T, string>;
    onSelect(tab: T): void;
}): preact.JSX.Element => {
    return (
        <nav class="tabs" role="tablist">
            {props.tabs.map((name) => {
                return (
                    <button
                        key={name}
                        type="button"
                        role="tab"
                        aria-selected={props.current === name}
                        class={props.current === name ? "tab selected" : "tab"}
                        data-tooltip={props.tooltips?.[name]}
                        onClick={() => { props.onSelect(name); }}
                    >
                        {name}
                    </button>
                );
            })}
        </nav>
    );
};

/**
 * The scrolling body under the tabs, with a fade at whichever edge has
 * content hidden past it (see {@link useScrollFades}).
 *
 * @param props The showing tab's fields.
 *
 * @returns The rendered body and its fades.
 */
export const TabBody = (props: {
    children: preact.ComponentChildren;
}): preact.JSX.Element => {
    const body = useRef<HTMLDivElement>(null);
    const fades = useScrollFades(body);

    return (
        <div class="tab-scroller">
            <div class="tab-body" ref={body}>
                {props.children}
            </div>
            <div
                class={fades.above ? "scroll-fade top shown" : "scroll-fade top"}
                style={{ right: `${fades.scrollbar}px` }}
                aria-hidden="true"
            />
            <div
                class={fades.below
                    ? "scroll-fade bottom shown"
                    : "scroll-fade bottom"}
                style={{ right: `${fades.scrollbar}px` }}
                aria-hidden="true"
            />
        </div>
    );
};

/** How long the pointer rests on an element before its tooltip shows. */
export const TOOLTIP_DELAY_MS = 350;

/** The gap between an element and its tooltip, and the window's edge. */
const TOOLTIP_GAP_PX = 4;

/**
 * The tooltips of every element carrying `data-tooltip`, drawn by the page.
 * A `title`'s tooltip is the browser's: it waits about a second, and inside
 * a VS Code webview it often does not show at all.
 *
 * One tooltip for the whole page, fixed rather than hung from its element,
 * so a scrolling area cannot clip it and the window's edges can be kept
 * clear: it goes under its element, or over it where there is no room
 * below, and moves in from either side. It shows after
 * {@link TOOLTIP_DELAY_MS} on hover, at once on keyboard focus, and goes
 * on a click, a scroll or the pointer leaving - and stays gone after a
 * click until the pointer comes back. An element that explains itself
 * on a click (`data-tooltip-click`, the table editor's OAT badge) shows
 * its tooltip at once on one instead, and hides it on the next.
 *
 * @returns The tooltip, while one is shown.
 */
export const Tooltips = (): preact.JSX.Element | null => {
    const [shown, setShown] = useState<{
        text: string;
        anchor: DOMRect;
    } | undefined>(undefined);
    const tooltip = useRef<HTMLDivElement>(null);

    useEffect(() => {
        let target: HTMLElement | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        // What a click showed the tooltip of, if it is still shown: one
        // shown by resting on it is shown again by a click, not hidden.
        let clicked: HTMLElement | undefined;

        const show = (element: HTMLElement): void => {
            const text = element.dataset.tooltip ?? "";
            if (text !== "") {
                setShown({ text, anchor: element.getBoundingClientRect() });
            }
        };

        // Hidden, but the element is still the one under the pointer: the
        // tooltip does not come back until another one is.
        const dismiss = (): void => {
            clearTimeout(timer);
            clicked = undefined;
            setShown(undefined);
        };

        const onDown = (event: Event): void => {
            const element = (event.target as Element | null)
                ?.closest<HTMLElement>("[data-tooltip-click]") ?? undefined;
            const toggled = element !== undefined && clicked !== element;
            dismiss();
            if (toggled) {
                target = element;
                clicked = element;
                show(element);
            }
        };

        const leave = (): void => {
            dismiss();
            target = undefined;
        };

        const onOver = (event: Event): void => {
            const element = (event.target as Element | null)
                ?.closest<HTMLElement>("[data-tooltip]") ?? undefined;
            if (element === target) {
                return;
            }
            leave();
            if (element !== undefined) {
                target = element;
                timer = setTimeout(() => { show(element); },
                    TOOLTIP_DELAY_MS);
            }
        };

        const onOut = (event: MouseEvent): void => {
            // Out of the window altogether: nothing is under the pointer.
            if (event.relatedTarget === null) {
                leave();
            }
        };

        const onFocus = (event: Event): void => {
            const element = event.target as HTMLElement;
            if (element.matches("[data-tooltip]:focus-visible")) {
                clearTimeout(timer);
                target = element;
                show(element);
            }
        };

        document.addEventListener("mouseover", onOver);
        document.addEventListener("mouseout", onOut);
        document.addEventListener("mousedown", onDown);
        document.addEventListener("keydown", dismiss);
        document.addEventListener("focusin", onFocus);
        document.addEventListener("focusout", leave);
        // Capturing, to hear a scrolling area as well as the page.
        document.addEventListener("scroll", leave, true);

        return () => {
            clearTimeout(timer);
            document.removeEventListener("mouseover", onOver);
            document.removeEventListener("mouseout", onOut);
            document.removeEventListener("mousedown", onDown);
            document.removeEventListener("keydown", dismiss);
            document.removeEventListener("focusin", onFocus);
            document.removeEventListener("focusout", leave);
            document.removeEventListener("scroll", leave, true);
        };
    }, []);

    // Placed once it is drawn, since where it fits depends on its size.
    useLayoutEffect(() => {
        const element = tooltip.current;
        if (shown === undefined || element === null) {
            return;
        }

        const { top, left } = placeBelowOrAbove(
            shown.anchor,
            element.getBoundingClientRect(),
            { width: window.innerWidth, height: window.innerHeight },
            { gap: TOOLTIP_GAP_PX, margin: TOOLTIP_GAP_PX },
        );
        element.style.left = `${left}px`;
        element.style.top = `${top}px`;
        element.style.visibility = "visible";
    }, [shown]);

    return shown === undefined ? null : (
        <div
            ref={tooltip}
            class="tooltip"
            role="tooltip"
            // Hidden until placed, so it never shows where it does not fit.
            style={{ visibility: "hidden" }}
        >
            {shown.text}
        </div>
    );
};

/**
 * An indeterminate progress bar, for a dialog whose host is at work - a
 * deploy that takes seconds would otherwise look like nothing happening.
 * VS Code's own: its colour, two pixels high.
 *
 * @param props What the work is, said under the bar and to a screen
 *              reader.
 *
 * @returns The bar and its text.
 */
export const ProgressBar = (props: {
    label: string;
}): preact.JSX.Element => {
    return (
        <div class="dialog-busy">
            {/* Indeterminate: the host cannot say how far it is. */}
            <div class="progress" role="progressbar" aria-label={props.label}>
                <div class="progress-bar" />
            </div>
            <p class="message">{props.label}</p>
        </div>
    );
};
