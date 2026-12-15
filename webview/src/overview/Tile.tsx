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

import { useRef } from "preact/hooks";

import { PollMark } from "./PollMark.js";

/** How long a tile ignores further clicks once clicked. */
const CLICK_GUARD_MS = 200;

/** One tile: what it is, and what a click on it does. */
export interface ITileProps {
    variant: "connection" | "project" | "deployment" | "folder" | "back";
    caption: string;
    description: string;
    /**
     * Its picture's classes: `overview-icon-<file>` for a mask, or a
     * codicon's.
     */
    icon: string;
    /**
     * Its color, as `--tile-color`: down a connection's or a project's
     * left edge, over a folder's whole tile.
     */
    color?: string;
    title?: string;
    /**
     * What a click does, handed the tile; left out where a click does
     * nothing.
     */
    onOpen?(tile: HTMLElement): void;
    /**
     * A mark over its icon's corner, which does something of its own on a
     * click: a connection's live status being polled, and stopping it.
     */
    badge?: {
        label: string;
        onClick(): void;
    };
    /**
     * The buttons shown on hover, top to bottom, the first its menu: a
     * connection's and a sandbox's tile.
     */
    actions?: ITileAction[];
}

/** One of a tile's hover buttons. */
export interface ITileAction {
    /** Its tooltip and accessible name: `More Actions`. */
    label: string;
    /** Its picture's classes: `overview-icon-<file>`, or a codicon's. */
    icon: string;
    /** Whether it does nothing now: a running sandbox's Start. */
    disabled?: boolean;
    /** What a click does; handed the button, for a menu to open below it. */
    onClick(anchor: HTMLElement): void;
}

/**
 * A tile. It is a `div` with the button role rather than a `button`,
 * since its actions are buttons and a button cannot hold another.
 *
 * @param props What it shows and does.
 *
 * @returns The tile.
 */
export const Tile = (props: ITileProps): preact.JSX.Element => {
    const { variant, caption, description, icon, color, badge, actions } =
        props;
    const guard = useRef(0);
    const actionsRef = useRef<HTMLDivElement>(null);

    // A double click would open two editors; the first click wins.
    const open = (tile: HTMLElement): void => {
        const now = Date.now();
        if (now - guard.current < CLICK_GUARD_MS) {
            return;
        }
        guard.current = now;
        props.onOpen?.(tile);
    };

    return (
        <div
            class={`overview-tile overview-tile-${variant}`
                + (color === undefined ? "" : " colored")}
            role="button"
            tabIndex={0}
            data-tooltip={props.title}
            style={color === undefined
                ? undefined
                : { "--tile-color": `var(--vscode-charts-${color})` }}
            onClick={(event) => { open(event.currentTarget); }}
            onKeyDown={(event) => {
                if (event.target !== event.currentTarget) {
                    return;
                }
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    open(event.currentTarget);
                } else if (event.key === "a" && actions?.[0]
                    && actionsRef.current) {
                    // The MySQL Shell's shortcut: A opens the tile's menu.
                    event.preventDefault();
                    actions[0].onClick(actionsRef.current);
                }
            }}
        >
            <span class={`overview-tile-icon ${icon}`} />
            {badge && (
                <PollMark
                    class="overview-tile-badge"
                    label={badge.label}
                    onClick={badge.onClick}
                />
            )}
            <span class="overview-tile-text">
                <span class="overview-tile-caption">{caption}</span>
                <span class="overview-tile-description">{description}</span>
            </span>
            {actions && (
                <>
                    <div class="overview-tile-actions-background" />
                    <div class="overview-tile-actions" ref={actionsRef}>
                        {actions.map((action) => {
                            return (
                                <button
                                    key={action.label}
                                    type="button"
                                    class="overview-tile-action"
                                    data-tooltip={action.label}
                                    aria-label={action.label}
                                    disabled={action.disabled === true}
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        action.onClick(
                                            event.currentTarget as HTMLElement);
                                    }}
                                >
                                    <span class={action.icon} />
                                </button>
                            );
                        })}
                    </div>
                </>
            )}
        </div>
    );
};

