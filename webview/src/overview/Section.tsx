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

import {
    parentFolder,
} from "../../../src/connections/connectionFolders.js";
import {
    folderTrail,
    type IOverviewContents,
} from "../../../src/overview/overviewModel.js";
import type { OverviewSection }
    from "../../../src/overview/overviewProtocol.js";
import { Tile } from "./Tile.js";

/** What a section is filled from: its listing, or why there is none. */
export interface IListing<T> {
    data?: T;
    failed?: string;
}

/**
 * One section of the page, headed as a view of the primary side bar is: a
 * line above it, and its title collapses and expands it, the twistie left
 * of it. Then the way to the folder it shows, and its tiles - Back, the
 * folders, what the folder holds, and the one that adds something - or
 * what it says while it has none.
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
    create: { caption: string; description: string; onOpen(): void };
}): preact.JSX.Element => {
    const { title, noun, shown, go, listing, contents, create, collapsed,
        onToggle } = props;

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
            {!collapsed && contents !== undefined && (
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
                    {contents.folders.map((entry) => {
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
                    {contents.items.map(props.item)}
                    <Tile
                        variant="createNew"
                        caption={create.caption}
                        description={create.description}
                        icon="overview-icon-plus"
                        onOpen={create.onOpen}
                    />
                </div>
            )}
        </section>
    );
};

