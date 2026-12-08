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

import { Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import type { IBatch } from "../../../../src/overview/instance/instanceCatalog.js";

/**
 * What the Database Instance page's listings share: the Schemas section's
 * schemas and objects and the User Accounts section's accounts, each a
 * batch at a time, filtered by the start of their names, with a Load More
 * entry last while there are more.
 */

/** How long a filter waits for more typing before it lists. */
export const FILTER_DELAY = 250;

/**
 * One listing as shown: what was listed (names, or for the accounts what
 * stands for them), and what is under way.
 */
export interface IListState<T = string> {
    /** The start of the names listed; empty, all of them. */
    filter: string;
    names: T[];
    /** Whether there are more: Load More. */
    more: boolean;
    /** How many the next Load More lists, as the last batch said. */
    pageSize?: number;
    /** Whether a listing is under way. */
    loading: boolean;
    /** Why the last listing failed. */
    error?: string;
}

/**
 * @param filter A listing's filter.
 *
 * @returns The listing, its first batch under way.
 */
export const loading = <T = string>(filter: string): IListState<T> => {
    return { filter, names: [], more: false, loading: true };
};

/** A batch of a listing, as the host sends it. */
export interface IBatchReply<T> extends IBatch<T> {
    filter: string;
    offset: number;
}

/** Why a batch of a listing could not be listed, as the host says. */
export interface IFailedReply {
    filter: string;
    offset: number;
    message: string;
}

/**
 * @param last A listing as shown.
 * @param reply A batch of it, or why it could not be listed.
 *
 * @returns The listing with the reply: a batch alone at offset 0, else
 *          after the names shown; the listing as it was where the reply is
 *          for another filter, or its batch does not follow the names
 *          shown (stale), whether it is a batch or why one failed.
 */
export const withReply = <T,>(last: IListState<T>,
    reply: IBatchReply<T> | IFailedReply): IListState<T> => {
    if (reply.filter !== last.filter) {
        return last;
    }
    if (reply.offset !== 0 && reply.offset !== last.names.length) {
        return last;
    }
    if ("message" in reply) {
        return { ...last, loading: false, error: reply.message };
    }

    return { ...last,
        names: reply.offset === 0 ? reply.names
            : [...last.names, ...reply.names],
        more: reply.more, pageSize: reply.pageSize, loading: false,
        error: undefined };
};

/**
 * @param name A schema's name.
 *
 * @returns It, with a break allowed after each `_` and `-`, as after a
 *          space.
 */
export const breakable = (name: string): preact.JSX.Element[] => {
    return name.split(/(?<=[_-])/u).map((part, index) => {
        return <Fragment key={index}>{index > 0 && <wbr />}{part}</Fragment>;
    });
};

/**
 * The last entry of a listing with more than it shows, as the Connections
 * view's Load More row: a click lists the next batch, after the ones shown.
 *
 * @param props `state`, the listing; `class`, the entry's own; `onMore`,
 *              the click; `spinner`, whether a batch under way shows a
 *              spinner in place of its ellipsis.
 *
 * @returns The entry.
 */
export const LoadMore = (props: {
    state: IListState<unknown>;
    class: string;
    onMore(): void;
    spinner?: boolean;
}): preact.JSX.Element => {
    const { state, onMore, spinner } = props;
    // Shown once a batch said there are more, which says how many.
    const size = state.pageSize ?? 0;

    return (
        <button
            type="button"
            class={`schema-more ${props.class}`}
            disabled={state.loading}
            data-tooltip={`${state.names.length} shown so far. Click to list `
                + `the next ${size}.`}
            onClick={onMore}
        >
            {spinner === true && state.loading ? (
                <span class="listing-spinner-box">
                    <span class="spinner listing-spinner" role="progressbar"
                        aria-label="Loading" />
                </span>
            ) : <span class="codicon codicon-ellipsis" />}
            <span>{state.loading ? "Loading..." : `Load ${size} more...`}</span>
        </button>
    );
};

/**
 * @param props `state`, a listing; `empty`, what it says when it holds
 *              nothing; `spinner`, whether its first batch under way shows
 *              a spinner beside Loading....
 *
 * @returns Its notes: under way, failed, empty.
 */
export const ListingNotes = (props: {
    state: IListState<unknown>;
    empty: string;
    spinner?: boolean;
}): preact.JSX.Element => {
    const { state, empty, spinner } = props;

    return (
        <>
            {state.error !== undefined && (
                <div class="schema-note schema-error"
                    data-tooltip={state.error}>
                    Could not be listed: {state.error}
                </div>
            )}
            {state.error === undefined && !state.loading
                && state.names.length === 0 && (
                <div class="schema-note">{empty}</div>
            )}
            {state.loading && state.names.length === 0 && (
                <div class="schema-note listing-loading">
                    {spinner === true && (
                        <span class="spinner listing-spinner" role="progressbar"
                            aria-label="Loading" />
                    )}
                    Loading...
                </div>
            )}
        </>
    );
};

/**
 * A heading's filter: a filter button that opens a text box, the focus in
 * it and the button's icon left of it. What is typed is listed for after a
 * pause; left empty, the text box goes back to the button; Escape clears
 * it at once.
 *
 * @param props `noun`, what it filters; `applied`, the filter listed for;
 *              `onFilter`, a new one to list for; `permanent`, whether the
 *              button is always shown, not on hover only; `onOpen`, the
 *              button clicked.
 *
 * @returns The filter.
 */
export const FilterBox = (props: {
    noun: string;
    applied: string;
    onFilter(filter: string): void;
    permanent?: boolean;
    onOpen?(): void;
}): preact.JSX.Element => {
    const { noun, applied, onFilter, permanent, onOpen } = props;
    const [typed, setTyped] = useState(applied);
    const [filtering, setFiltering] = useState(applied !== "");
    const input = useRef<HTMLInputElement>(null);

    // Opened from its button: typed into at once.
    useEffect(() => {
        if (filtering) {
            input.current?.focus();
        }
    }, [filtering]);

    // A pause in typing lists for it.
    useEffect(() => {
        const next = typed.trim();
        if (next === applied) {
            return undefined;
        }
        const timer = setTimeout(() => { onFilter(next); }, FILTER_DELAY);

        return () => { clearTimeout(timer); };
    }, [typed]);

    if (!filtering) {
        return (
            <button
                type="button"
                class={"schema-filter-button codicon codicon-filter"
                    + (permanent === true ? " permanent" : "")}
                aria-label={`Filter the ${noun}`}
                data-tooltip={`Filter the ${noun} by the start of their names`}
                onClick={() => {
                    setFiltering(true);
                    onOpen?.();
                }}
            />
        );
    }

    return (
        <span class="schema-filter-box">
            <span class="schema-filter-icon codicon codicon-filter" />
            <input
                ref={input}
                type="search"
                class="schema-filter"
                placeholder="Filter"
                aria-label={`Filter the ${noun} by the start of their names`}
                value={typed}
                onInput={(event) => { setTyped(event.currentTarget.value); }}
                // Left empty, it goes back to its button.
                onBlur={() => {
                    if (typed.trim() === "") {
                        setFiltering(false);
                    }
                }}
                onKeyDown={(event) => {
                    if (event.key === "Escape") {
                        setTyped("");
                        setFiltering(false);
                        if (applied !== "") {
                            onFilter("");
                        }
                    }
                }}
            />
        </span>
    );
};
