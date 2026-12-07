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

/** How long a tile ignores further clicks once clicked. */
const CLICK_GUARD_MS = 200;

/** One tile: what it is, and what a click on it does. */
export interface ITileProps {
    variant: "connection" | "deployment" | "folder" | "back" | "createNew";
    caption: string;
    description: string;
    /**
     * Its picture's classes: `overview-icon-<file>` for a mask, or a
     * codicon's.
     */
    icon: string;
    /**
     * Its color, as `--tile-color`: down a connection's left edge, over a
     * folder's whole tile.
     */
    color?: string;
    /** Its icon's color, a theme color's CSS variable. */
    iconColor?: string;
    title?: string;
    /** What a click does; handed the tile, for a menu to open below it. */
    onOpen(tile: HTMLElement): void;
    /**
     * A mark over its icon's corner, which does something of its own on a
     * click: a connection's live status being polled, and stopping it.
     */
    badge?: {
        label: string;
        onClick(): void;
    };
    /** The actions shown on hover; a connection's tile only. */
    actions?: {
        onMenu(anchor: HTMLElement): void;
        onSqlEditor(): void;
        onNotebook(): void;
    };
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
    const { variant, caption, description, icon, color, iconColor, badge,
        actions } = props;
    const guard = useRef(0);
    const actionsRef = useRef<HTMLDivElement>(null);

    // A double click would open two editors; the first click wins.
    const open = (tile: HTMLElement): void => {
        const now = Date.now();
        if (now - guard.current < CLICK_GUARD_MS) {
            return;
        }
        guard.current = now;
        props.onOpen(tile);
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
                } else if (event.key === "a" && actions
                    && actionsRef.current) {
                    // The MySQL Shell's shortcut: A opens the tile's menu.
                    event.preventDefault();
                    actions.onMenu(actionsRef.current);
                }
            }}
        >
            <span
                class={`overview-tile-icon ${icon}`}
                style={iconColor === undefined ? undefined : {
                    color: `var(--vscode-${iconColor.replaceAll(".", "-")})`,
                }}
            />
            {badge && (
                <button
                    type="button"
                    class="overview-tile-badge"
                    data-tooltip={badge.label}
                    aria-label={badge.label}
                    onClick={(event) => {
                        event.stopPropagation();
                        badge.onClick();
                    }}
                    onKeyDown={(event) => { event.stopPropagation(); }}
                >
                    {/* The pulse while it polls; a stop under the pointer. */}
                    <span class="codicon codicon-pulse" />
                    <span class="codicon codicon-debug-stop" />
                </button>
            )}
            <span class="overview-tile-text">
                <span class="overview-tile-caption">{caption}</span>
                <span class="overview-tile-description">{description}</span>
            </span>
            {actions && (
                <>
                    <div class="overview-tile-actions-background" />
                    <div class="overview-tile-actions" ref={actionsRef}>
                        <button
                            type="button"
                            class="overview-tile-action"
                            data-tooltip="More Actions"
                            aria-label="More Actions"
                            onClick={(event) => {
                                event.stopPropagation();
                                actions.onMenu(
                                    event.currentTarget as HTMLElement);
                            }}
                        >
                            <span class="overview-icon-menu" />
                        </button>
                        <button
                            type="button"
                            class="overview-tile-action"
                            data-tooltip="New Notebook"
                            aria-label="New Notebook"
                            onClick={(event) => {
                                event.stopPropagation();
                                actions.onNotebook();
                            }}
                        >
                            <span class="overview-icon-notebook" />
                        </button>
                        <button
                            type="button"
                            class="overview-tile-action"
                            data-tooltip="New SQL Editor"
                            aria-label="New SQL Editor"
                            onClick={(event) => {
                                event.stopPropagation();
                                actions.onSqlEditor();
                            }}
                        >
                            <span class="overview-icon-script" />
                        </button>
                    </div>
                </>
            )}
        </div>
    );
};

