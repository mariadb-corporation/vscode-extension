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

import { useState } from "preact/hooks";

import {
    parentFolder,
} from "../../../src/connections/connectionFolders.js";
import {
    folderTrail,
    type IOverviewContents,
} from "../../../src/overview/overviewModel.js";
import type { OverviewSection }
    from "../../../src/overview/overviewProtocol.js";
import { FilterBox } from "./instance/listing.js";
import { Tile } from "./Tile.js";

/** What a section is filled from: its listing, or why there is none. */
export interface IListing<T> {
    data?: T;
    failed?: string;
}

/**
 * @param name A folder's or an item's name.
 * @param filter What the section is filtered by; empty for nothing.
 *
 * @returns Whether the name starts with it, whatever its case.
 */
const matches = (name: string, filter: string): boolean => {
    return name.toLowerCase().startsWith(filter.toLowerCase());
};

/**
 * One section of the page, headed as a view of the primary side bar is: a
 * line above it, and its title collapses and expands it, the twistie left
 * of it. Then the way to the folder it shows, and at the heading's right
 * end its filter and the button that adds something, as the Database
 * Instance page's Schemas section has them. Then its tiles - Back, and the
 * folders and items of the folder shown whose names start with the
 * filter - or what it says while it has none.
 *
 * @param props What it shows.
 *
 * @returns The section.
 */
export const Section = <T,>(props: {
    /** Its element's id, a path step's way to scroll to it. */
    id: string;
    title: string;
    /**
     * The picture left of its title: the activity bar icon of the view
     * container it mirrors, as an `overview-section-icon-<name>` class.
     */
    icon: OverviewSection;
    /** Whether it is collapsed, and what collapses or expands it. */
    collapsed: boolean;
    onToggle(collapsed: boolean): void;
    /** What it lists, in the plural: `connections`. */
    noun: string;
    shown: string;
    go(path: string): void;
    listing: IListing<unknown>;
    contents?: IOverviewContents<T>;
    folderDescription: string;
    item(item: T): preact.JSX.Element;
    /** An item's name, as its tile's caption: what the filter matches. */
    nameOf(item: T): string;
    /**
     * The heading's buttons right of its filter: each one's tooltip
     * (`New Connection...`), its codicon (`add`), and what it does.
     */
    actions: Array<{ label: string; codicon: string; onClick(): void }>;
}): preact.JSX.Element => {
    const { title, noun, shown, go, listing, contents, actions, collapsed,
        onToggle } = props;
    // Kept while the user walks the folders; not across a reload.
    const [filter, setFilter] = useState("");
    const folders = contents?.folders.filter((entry) => {
        return matches(entry.name, filter);
    }) ?? [];
    const items = contents?.items.filter((item) => {
        return matches(props.nameOf(item), filter);
    }) ?? [];

    return (
        <section
            class={"overview-section" + (collapsed ? " collapsed" : "")}
            id={props.id}
            aria-label={title}
        >
            <div class="overview-heading">
                <button
                    type="button"
                    class="overview-content-title"
                    aria-expanded={!collapsed}
                    onClick={() => { onToggle(!collapsed); }}
                >
                    <span class={"overview-section-twistie codicon "
                        + `codicon-chevron-${collapsed ? "right" : "down"}`}
                    aria-hidden="true" />
                    <span class={"overview-section-icon "
                        + `overview-section-icon-${props.icon}`}
                    aria-hidden="true" />
                    {title}
                </button>
                {!collapsed && (
                    <nav
                        class="overview-breadcrumb"
                        aria-label={`${title} folder`}
                    >
                        <button
                            type="button"
                            class={"overview-crumb"
                                + (shown === "/" ? " current" : "")}
                            onClick={() => { go("/"); }}
                        >
                            /
                        </button>
                        {folderTrail(shown).map((step) => {
                            return (
                                <button
                                    type="button"
                                    key={step.path}
                                    class={"overview-crumb"
                                        + (step.path === shown
                                            ? " current" : "")}
                                    onClick={() => { go(step.path); }}
                                >
                                    {`${step.name} /`}
                                </button>
                            );
                        })}
                    </nav>
                )}
                <span class="overview-heading-actions">
                    <FilterBox noun={noun} applied={filter} permanent
                        onFilter={setFilter}
                        onOpen={() => {
                            if (collapsed) {
                                onToggle(false);
                            }
                        }} />
                    {actions.map((action) => {
                        return (
                            <button
                                type="button"
                                key={action.label}
                                class={"schema-filter-button permanent "
                                    + `codicon codicon-${action.codicon}`}
                                aria-label={action.label}
                                data-tooltip={action.label}
                                onClick={action.onClick}
                            />
                        );
                    })}
                </span>
            </div>

            {!collapsed && listing.failed !== undefined && (
                <p class="overview-message overview-failed">
                    The {noun} could not be listed: {listing.failed}
                </p>
            )}
            {!collapsed && contents === undefined
                && listing.failed === undefined && (
                <p class="overview-message">
                    Looking for MariaDB {noun}...
                </p>
            )}
            {!collapsed && contents !== undefined && (shown !== "/"
                || folders.length > 0 || items.length > 0) && (
                <div class="overview-tiles">
                    {shown !== "/" && (
                        <Tile
                            variant="back"
                            caption="Back"
                            description="Go up one folder level"
                            icon="overview-icon-back"
                            onOpen={() => { go(parentFolder(shown)); }}
                        />
                    )}
                    {folders.map((entry) => {
                        return (
                            <Tile
                                key={`folder:${entry.path}`}
                                variant="folder"
                                caption={entry.name}
                                description={props.folderDescription}
                                icon="overview-icon-folder"
                                color={entry.color}
                                title={entry.path}
                                onOpen={() => { go(entry.path); }}
                            />
                        );
                    })}
                    {items.map(props.item)}
                </div>
            )}
            {!collapsed && contents !== undefined && folders.length === 0
                && items.length === 0 && (
                <p class="overview-message">
                    {filter !== ""
                        ? `No name here starts with "${filter}".`
                        : shown === "/" ? `No ${noun} yet.`
                            : "This folder is empty."}
                </p>
            )}
        </section>
    );
};

