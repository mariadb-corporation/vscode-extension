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

import "./contextMenu.css";
import { dismissOnOutside } from "./dismiss.js";
import { clampToViewport } from "./position.js";

/**
 * The menu a right-click on a cell of the actions grid opens: one item,
 * Copy, for that cell's text.
 *
 * It stands in for the menu VS Code puts up on any webview, whose Cut,
 * Copy and Paste act on the text SELECTION - and clicking a grid cell
 * selects nothing, so its Copy copied nothing. Calling `preventDefault()`
 * on the `contextmenu` event is what keeps VS Code's own menu away: the
 * webview only shows it for an event nobody has handled.
 *
 * One menu is shared by the whole page, like the overflow popup; opening
 * it again moves it.
 */

/** How far the menu stays clear of the window's edges. */
const VIEWPORT_MARGIN = 4;

/** What the menu copies, and how. */
export interface ICopyMenuContent {
    /** The cell's text, as it is shown. */
    text: string;
    /** Puts it on the clipboard. */
    onCopy(text: string): void;
}

let menu: HTMLElement | undefined;
let stopListening: (() => void) | undefined;

/**
 * Where the menu goes: at the pointer, moved in from an edge it would run
 * past, so it never opens half off screen at the panel's bottom or right.
 *
 * @param pointer Where the right-click happened, in viewport pixels.
 * @param size The menu's size.
 * @param viewport The window's size.
 *
 * @returns The menu's top-left corner.
 */
export const menuPosition = (
    pointer: { x: number; y: number },
    size: { width: number; height: number },
    viewport: { width: number; height: number },
): { left: number; top: number } => {
    return clampToViewport({ left: pointer.x, top: pointer.y }, size,
        viewport, VIEWPORT_MARGIN);
};

/**
 * Closes the menu, if it is open.
 *
 * @returns Nothing.
 */
export const closeCopyMenu = (): void => {
    stopListening?.();
    stopListening = undefined;
    menu?.remove();
    menu = undefined;
};

/** One entry of a cell's menu; a separator when it has no label. */
export interface IContextMenuItem {
    label?: string;
    disabled?: boolean;
    /** Set for one of a set of choices: a check shows the one picked. */
    checked?: boolean;
    onClick?(): void;
    /**
     * Its own items, in a menu that opens at its right on hover, a click or
     * the right arrow, as VS Code's submenus do. The item runs nothing
     * itself, and is disabled when none of them has a label.
     */
    submenu?: IContextMenuItem[];
}

/**
 * Opens the menu for one cell.
 *
 * @param event The right-click. Its default is prevented here, which is
 *              what keeps VS Code's Cut / Copy / Paste menu away.
 * @param content What to copy.
 *
 * @returns The menu element.
 */
export const openCopyMenu = (
    event: MouseEvent,
    content: ICopyMenuContent,
): HTMLElement => {
    return openContextMenu(event, [{
        label: "Copy",
        disabled: content.text === "",
        onClick: () => { content.onCopy(content.text); },
    }]);
};

/**
 * Opens a menu of the given items at the pointer. Only one is open at a
 * time, whichever grid opened it, and it closes on a pick as it does on
 * anything else happening.
 *
 * @param event The right-click. Its default is prevented here, which is
 *              what keeps VS Code's Cut / Copy / Paste menu away.
 * @param items What it offers, in order.
 *
 * @returns The menu element.
 */
export const openContextMenu = (
    event: MouseEvent,
    items: IContextMenuItem[],
): HTMLElement => {
    event.preventDefault();

    return openMenuAt({ x: event.clientX, y: event.clientY }, items);
};

/**
 * Opens a menu below an element, as the MySQL Shell's opened below the
 * button.
 *
 * @param anchor The element.
 * @param items What it offers, in order; one with no label divides.
 *
 * @returns The menu element.
 */
export const openMenuBelow = (
    anchor: HTMLElement,
    items: IContextMenuItem[],
): HTMLElement => {
    const rect = anchor.getBoundingClientRect();

    return openMenuAt({ x: rect.left, y: rect.bottom }, items);
};

/**
 * Opens a menu of the given items at a point: below a button, say, where
 * no right-click placed it. Otherwise as `openContextMenu`.
 *
 * @param point Where its top-left corner goes, in viewport pixels - moved
 *              in from an edge it would run past.
 * @param items What it offers, in order.
 *
 * @returns The menu element.
 */
export const openMenuAt = (
    point: { x: number; y: number },
    items: IContextMenuItem[],
): HTMLElement => {
    closeCopyMenu();

    const element = document.createElement("div");
    element.className = "copyMenu";
    element.setAttribute("role", "menu");
    const first = fillMenu(element, items);

    document.body.append(element);
    const position = menuPosition(
        point,
        { width: element.offsetWidth, height: element.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
    );
    element.style.left = `${position.left}px`;
    element.style.top = `${position.top}px`;
    menu = element;
    (first ?? element).focus();

    // Whatever else happens next closes it: a click elsewhere, a key, the
    // grid scrolling out from under it, the window going away. A submenu is
    // inside the menu's element, so a click on it is not one elsewhere.
    stopListening = dismissOnOutside(element, closeCopyMenu,
        { scroll: true, resize: true });

    return element;
};

/**
 * How far a submenu sits above its item, so that its first item lines up
 * with it: the menu's top padding and border.
 */
const SUBMENU_LIFT = 5;

/**
 * Where a submenu goes: against the right edge of the menu it opens from,
 * level with its item, or against the left edge where the window has no
 * room at the right; moved in from an edge it would still run past.
 *
 * @param parent The left and right edges of the menu it opens from, and
 *               the top of the item it opens for, in viewport pixels.
 * @param size The submenu's size.
 * @param viewport The window's size.
 *
 * @returns The submenu's top-left corner.
 */
export const submenuPosition = (
    parent: { left: number; right: number; top: number },
    size: { width: number; height: number },
    viewport: { width: number; height: number },
): { left: number; top: number } => {
    const fits = parent.right + size.width + VIEWPORT_MARGIN
        <= viewport.width;

    return clampToViewport({
        left: fits ? parent.right : parent.left - size.width,
        top: parent.top - SUBMENU_LIFT,
    }, size, viewport, VIEWPORT_MARGIN);
};

/**
 * Puts the items into a menu's element, and opens and closes their
 * submenus, one at a time.
 *
 * @param element The menu's element.
 * @param items What it offers, in order; one with no label divides.
 *
 * @returns Its first item that can be picked, for the focus.
 */
const fillMenu = (
    element: HTMLElement,
    items: IContextMenuItem[],
): HTMLButtonElement | undefined => {
    let open: {
        owner: HTMLButtonElement;
        element: HTMLElement;
        first?: HTMLButtonElement;
    } | undefined;

    const closeSubmenu = (): void => {
        if (open) {
            open.owner.classList.remove("open");
            open.owner.setAttribute("aria-expanded", "false");
            open.element.remove();
            open = undefined;
        }
    };

    const openSubmenu = (
        owner: HTMLButtonElement,
        entries: IContextMenuItem[],
    ): HTMLButtonElement | undefined => {
        if (open?.owner === owner) {
            return open.first;
        }
        closeSubmenu();

        const submenu = document.createElement("div");
        submenu.className = "copyMenu copySubmenu";
        submenu.setAttribute("role", "menu");
        const first = fillMenu(submenu, entries);
        // The left arrow goes back to the item it opened for.
        submenu.addEventListener("keydown", (event) => {
            if (event.key === "ArrowLeft") {
                event.preventDefault();
                event.stopPropagation();
                owner.focus();
                closeSubmenu();
            }
        });
        element.append(submenu);

        const menuRect = element.getBoundingClientRect();
        const position = submenuPosition(
            { left: menuRect.left, right: menuRect.right,
                top: owner.getBoundingClientRect().top },
            { width: submenu.offsetWidth, height: submenu.offsetHeight },
            { width: window.innerWidth, height: window.innerHeight },
        );
        submenu.style.left = `${position.left}px`;
        submenu.style.top = `${position.top}px`;
        owner.classList.add("open");
        owner.setAttribute("aria-expanded", "true");
        open = { owner, element: submenu, first };

        return first;
    };

    let first: HTMLButtonElement | undefined;
    for (const entry of items) {
        if (entry.label === undefined) {
            const separator = document.createElement("div");
            separator.className = "copyMenuSeparator";
            separator.setAttribute("role", "separator");
            element.append(separator);
            continue;
        }

        const item = document.createElement("button");
        item.type = "button";
        item.className = entry.checked === true
            ? "copyMenuItem checked" : "copyMenuItem";
        if (entry.checked === undefined) {
            item.setAttribute("role", "menuitem");
        } else {
            item.setAttribute("role", "menuitemradio");
            item.setAttribute("aria-checked", String(entry.checked));
        }
        item.textContent = entry.label;

        const entries = entry.submenu;
        if (entries === undefined) {
            item.disabled = entry.disabled ?? false;
            item.addEventListener("mouseenter", closeSubmenu);
            item.addEventListener("click", () => {
                closeCopyMenu();
                entry.onClick?.();
            });
        } else {
            item.classList.add("hasSubmenu");
            item.setAttribute("aria-haspopup", "menu");
            item.setAttribute("aria-expanded", "false");
            item.disabled = entry.disabled ?? !entries.some((sub) => {
                return sub.label !== undefined;
            });
            item.addEventListener("mouseenter", () => {
                // A disabled button still gets the hover: it opens nothing.
                if (item.disabled) {
                    closeSubmenu();
                } else {
                    openSubmenu(item, entries);
                }
            });
            item.addEventListener("click", () => {
                openSubmenu(item, entries)?.focus();
            });
            item.addEventListener("keydown", (event) => {
                if (event.key === "ArrowRight") {
                    event.preventDefault();
                    openSubmenu(item, entries)?.focus();
                }
            });
        }
        element.append(item);
        if (!first && !item.disabled) {
            first = item;
        }
    }

    return first;
};
