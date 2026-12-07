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
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import {
    DETAILS_ACTIONS,
    detailsActionsOf,
    type DetailsAction,
} from "../../../../src/details/objectDetails.js";
import {
    OBJECT_GROUP_LABELS,
    OBJECT_TYPES,
    type ObjectType,
} from "../../../../src/mcp/types.js";
import type {
    IObjectsFailedMessage,
    IObjectsMessage,
    ISchemasFailedMessage,
    ISchemasMessage,
} from "../../../../src/overview/instance/instanceProtocol.js";
import type { SubPageWebviewMessage } from "../../../../src/overview/overviewProtocol.js";
import { CollapsibleSection } from "../CollapsibleSection.js";
import { useSubPageMessages } from "../pages.js";
import { ScrollFade } from "../ScrollFade.js";

/**
 * The Database Instance page's Schemas section, as MySQL Workbench's
 * Physical Schemas showed them: the server's schemas as icons, each with
 * its name beside it, at least 180px an entry, stretched to fill the row,
 * a batch at a time, filtered by the start of their names. A click on one opens it as a tab under its icon's
 * row, the full width, pushing the rows after it down: the Connections
 * view's seven groups of objects, each listed when it is opened (Tables
 * open from the start), a batch at a time, filtered by the start of their
 * names where the filter by a group's heading says so, its objects as
 * small icons that show themselves in Object Details on a click. Nothing
 * is listed before it is shown.
 */

/** The icon class of one object of each type, as the tree draws it. */
const OBJECT_ICONS: Record<ObjectType, string> = {
    table: "overview-icon-schemaTable",
    view: "overview-icon-schemaView",
    function: "overview-icon-schemaFunction",
    procedure: "overview-icon-schemaProcedure",
    sequence: "overview-icon-schemaSequence",
    trigger: "overview-icon-schemaTableTrigger",
    event: "overview-icon-schemaEvent",
};

/**
 * An object's hover buttons, by its type: what its row in the Connections
 * view and Object Details' header offer, on a server.
 */
const OBJECT_ACTIONS = Object.fromEntries(OBJECT_TYPES.map((type) => {
    return [type, detailsActionsOf({ connection: "", schema: "" }, type)];
})) as Record<ObjectType, DetailsAction[]>;

/** The group open when a schema is first opened. */
const OPEN_FIRST: ObjectType = "table";

/** How long a filter waits for more typing before it lists. */
const FILTER_DELAY = 250;

/** One listing as shown: what was listed, and what is under way. */
interface IListState {
    /** The start of the names listed; empty, all of them. */
    filter: string;
    names: string[];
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
const loading = (filter: string): IListState => {
    return { filter, names: [], more: false, loading: true };
};

/**
 * @param last A listing as shown.
 * @param reply A batch of it, or why it could not be listed.
 *
 * @returns The listing with the reply: a batch alone at offset 0, else
 *          after the names shown; the listing as it was where the reply is
 *          for another filter, or its batch does not follow the names
 *          shown (stale), whether it is a batch or why one failed.
 */
const withReply = (last: IListState,
    reply: ISchemasMessage | ISchemasFailedMessage | IObjectsMessage
        | IObjectsFailedMessage): IListState => {
    if (reply.filter !== last.filter) {
        return last;
    }
    if (reply.offset !== 0 && reply.offset !== last.names.length) {
        return last;
    }
    if (reply.type === "schemasFailed" || reply.type === "objectsFailed") {
        return { ...last, loading: false, error: reply.message };
    }

    return { ...last,
        names: reply.offset === 0 ? reply.names
            : [...last.names, ...reply.names],
        more: reply.more, pageSize: reply.pageSize, loading: false,
        error: undefined };
};

/**
 * @param schema A schema.
 * @param type An object type.
 *
 * @returns The key its group's listing is kept under.
 */
const groupKey = (schema: string, type: ObjectType): string => {
    return `${type}:${schema}`;
};

/**
 * @param name A schema's name.
 *
 * @returns It, with a break allowed after each `_` and `-`, as after a
 *          space.
 */
const breakable = (name: string): preact.JSX.Element[] => {
    return name.split(/(?<=[_-])/u).map((part, index) => {
        return <Fragment key={index}>{index > 0 && <wbr />}{part}</Fragment>;
    });
};

/**
 * The last entry of a listing with more than it shows, as the Connections
 * view's Load More row: a click lists the next batch, after the ones shown.
 *
 * @param props `state`, the listing; `class`, the entry's own; `onMore`,
 *              the click.
 *
 * @returns The entry.
 */
const LoadMore = (props: {
    state: IListState;
    class: string;
    onMore(): void;
}): preact.JSX.Element => {
    const { state, onMore } = props;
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
            <span class="codicon codicon-ellipsis" />
            <span>{state.loading ? "Loading..." : `Load ${size} more...`}</span>
        </button>
    );
};

/**
 * @param props `state`, a listing; `empty`, what it says when it holds
 *              nothing.
 *
 * @returns Its notes: under way, failed, empty.
 */
const ListingNotes = (props: {
    state: IListState;
    empty: string;
}): preact.JSX.Element => {
    const { state, empty } = props;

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
                <div class="schema-note">Loading...</div>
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
const FilterBox = (props: {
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

/**
 * One group of an opened schema: its heading, with a filter that shows on
 * hover, and its objects, each with its hover buttons over its right end.
 *
 * @param props `type`, what it lists; `state`, its listing, if it was
 *              listed; `open` / `onToggle`, whether it is open; `onFilter`,
 *              a new filter; `onMore`, its Load More; `onShow`, an object
 *              clicked; `onAction`, an object's hover button.
 *
 * @returns The group.
 */
const ObjectGroup = (props: {
    type: ObjectType;
    state: IListState | undefined;
    open: boolean;
    onToggle(open: boolean): void;
    onFilter(filter: string): void;
    onMore(): void;
    onShow(name: string): void;
    onAction(name: string, action: DetailsAction): void;
}): preact.JSX.Element => {
    const { type, open, onToggle, onFilter, onMore, onShow, onAction } = props;
    const label = OBJECT_GROUP_LABELS[type];
    const noun = label.toLowerCase();
    const state = props.state ?? loading("");
    const actions = OBJECT_ACTIONS[type];

    return (
        <CollapsibleSection
            title={label}
            minor
            collapsed={!open}
            onToggle={(collapsed) => { onToggle(!collapsed); }}
            actions={
                <FilterBox noun={noun} applied={state.filter}
                    onFilter={onFilter}
                    onOpen={() => {
                        if (!open) {
                            onToggle(true);
                        }
                    }} />
            }
        >
            {state.names.length > 0 && (
                <ul class="schema-objects">
                    {state.names.map((name) => {
                        return (
                            <li key={name} class="schema-object-row">
                                <button type="button" class="schema-object"
                                    data-tooltip={name}
                                    onClick={() => { onShow(name); }}>
                                    <span class={"schema-object-icon "
                                        + OBJECT_ICONS[type]} />
                                    <span class="schema-object-name">
                                        {name}
                                    </span>
                                </button>
                                {actions.length > 0 && (
                                    <span class="schema-object-actions">
                                        {actions.map((action) => {
                                            const { title, codicon } =
                                                DETAILS_ACTIONS[action];

                                            return (
                                                <button
                                                    key={action}
                                                    type="button"
                                                    class={"schema-object-action "
                                                        + `codicon ${codicon}`}
                                                    aria-label={`${title} ${name}`}
                                                    data-tooltip={title}
                                                    onClick={() => {
                                                        onAction(name, action);
                                                    }}
                                                />
                                            );
                                        })}
                                    </span>
                                )}
                            </li>
                        );
                    })}
                    {state.more && (
                        <li class="schema-object-row">
                            <LoadMore state={state} class="schema-object"
                                onMore={onMore} />
                        </li>
                    )}
                </ul>
            )}
            <ListingNotes state={state}
                empty={state.filter === "" ? `No ${noun}.`
                    : `No ${noun} whose names start with "${state.filter}".`} />
        </CollapsibleSection>
    );
};

/**
 * @param props `pageKey`, the page's; `reached`, what was read of the
 *              server, which a new read replaces (the schemas are listed
 *              again); `collapsed` / `onToggle`, the section's;
 *              `send`, to the page's controller.
 *
 * @returns The section.
 */
export const SchemasSection = (props: {
    pageKey: string;
    reached: unknown;
    collapsed: boolean;
    onToggle(collapsed: boolean): void;
    send(message: SubPageWebviewMessage): void;
}): preact.JSX.Element => {
    const { pageKey, reached, collapsed, onToggle, send } = props;
    const [schemas, setSchemas] = useState<IListState>(loading(""));
    const [opened, setOpened] = useState<string>();
    const [groups, setGroups] = useState<Record<string, IListState>>({});
    // The groups opened or closed by the user, by `groupKey`.
    const [toggled, setToggled] = useState<Record<string, boolean>>({});
    const grid = useRef<HTMLDivElement>(null);
    const [columns, setColumns] = useState(0);
    // The read of the server and the filter last listed for: expanded
    // again, the section keeps what it listed.
    const listedFor = useRef<{ reached: unknown; filter: string }>();
    // Counts the reads of the server listed for: a new one lists an opened
    // schema's open groups again.
    const [generation, setGeneration] = useState(0);

    useSubPageMessages(pageKey, (message) => {
        switch (message.type) {
            case "schemas":
            case "schemasFailed": {
                setSchemas((last) => { return withReply(last, message); });
                break;
            }

            case "objects":
            case "objectsFailed": {
                const key = groupKey(message.schema, message.objectType);
                setGroups((last) => {
                    const group = last[key];

                    return group === undefined ? last
                        : { ...last, [key]: withReply(group, message) };
                });
                break;
            }

            default: {
                break;
            }
        }
    });

    /**
     * @param filter The start of the names to list; empty, all of them.
     * @param offset How many to skip: 0 for the first batch, else as many
     *               as are shown (Load More).
     */
    const listSchemas = (filter: string, offset: number): void => {
        setSchemas((last) => {
            return offset === 0 ? loading(filter)
                : { ...last, loading: true };
        });
        send({ type: "listSchemas", filter, offset });
    };

    // Listed once shown and the server reached; again for a new read of
    // the server, or where the last listing failed, not for being expanded
    // again. A new read drops the groups listed before it.
    useEffect(() => {
        if (collapsed || reached === undefined
            || (listedFor.current?.reached === reached
                && listedFor.current.filter === schemas.filter
                && schemas.error === undefined)) {
            return;
        }
        if (listedFor.current !== undefined
            && listedFor.current.reached !== undefined
            && listedFor.current.reached !== reached) {
            setGroups({});
            setGeneration((last) => { return last + 1; });
        }
        listedFor.current = { reached, filter: schemas.filter };
        listSchemas(schemas.filter, 0);
    }, [collapsed, reached]);

    // An opened schema the listing no longer shows closes.
    useEffect(() => {
        if (opened !== undefined && !schemas.loading
            && !schemas.names.includes(opened)) {
            setOpened(undefined);
        }
    }, [schemas]);

    // How many icons a row holds, for where an opened schema's tab goes.
    useLayoutEffect(() => {
        const element = grid.current;
        if (element === null) {
            return undefined;
        }
        const measure = (): void => {
            // The tracks as laid out, in pixels; `none` where not a grid.
            setColumns(getComputedStyle(element).gridTemplateColumns
                .split(" ").filter((track) => { return /^\d/u.test(track); })
                .length);
        };
        measure();
        const observer = typeof ResizeObserver === "undefined"
            ? undefined : new ResizeObserver(measure);
        observer?.observe(element);

        return () => { observer?.disconnect(); };
    }, [collapsed, schemas.names.length > 0]);

    /**
     * @param schema A schema.
     * @param type One of its groups.
     *
     * @returns Whether the group is open: as the user left it, else only
     *          Tables.
     */
    const isOpen = (schema: string, type: ObjectType): boolean => {
        return toggled[groupKey(schema, type)] ?? type === OPEN_FIRST;
    };

    /**
     * @param schema A schema.
     * @param type One of its groups.
     * @param filter The start of the names to list; empty, all of them.
     * @param offset How many to skip: 0 for the first batch, else as many
     *               as are shown (Load More).
     */
    const listObjects = (schema: string, type: ObjectType, filter: string,
        offset: number): void => {
        const key = groupKey(schema, type);
        setGroups((last) => {
            const group = last[key];

            return { ...last,
                [key]: group === undefined || offset === 0 ? loading(filter)
                    : { ...group, loading: true } };
        });
        send({ type: "listObjects", schema, objectType: type, filter,
            offset });
    };

    // An opened schema's open groups are listed, the first time, again
    // after a new read of the server, and again where their listing failed.
    useEffect(() => {
        if (opened === undefined) {
            return;
        }
        for (const type of OBJECT_TYPES) {
            const group = groups[groupKey(opened, type)];
            if (isOpen(opened, type)
                && (group === undefined || group.error !== undefined)) {
                listObjects(opened, type, group?.filter ?? "", 0);
            }
        }
    }, [opened, generation]);

    const { names } = schemas;
    // Load More is the grid's last entry.
    const entries = names.length + (schemas.more ? 1 : 0);
    const index = opened === undefined ? -1 : names.indexOf(opened);
    // The last entry of the opened one's row: its tab follows it. Not
    // measured (no layout), the tab follows the last.
    const rowEnd = index < 0 ? -1 : columns > 0
        ? Math.min(entries, (Math.floor(index / columns) + 1) * columns) - 1
        : entries - 1;

    // The opened schema's tab, under its row: its groups.
    const panel = opened !== undefined && (
        <div class="schema-panel" role="tabpanel" aria-label={opened}>
            {OBJECT_TYPES.map((type) => {
                const key = groupKey(opened, type);
                const group = groups[key];

                return (
                    // Its own per schema: the filter typed is that schema's.
                    <ObjectGroup
                        key={key}
                        type={type}
                        state={group}
                        open={isOpen(opened, type)}
                        onToggle={(open) => {
                            setToggled({ ...toggled, [key]: open });
                            // Listed the first time it opens, and again
                            // where its listing failed.
                            if (open && (group === undefined
                                || group.error !== undefined)) {
                                listObjects(opened, type,
                                    group?.filter ?? "", 0);
                            }
                        }}
                        onFilter={(filter) => {
                            listObjects(opened, type, filter, 0);
                        }}
                        onMore={() => {
                            listObjects(opened, type, group?.filter ?? "",
                                group?.names.length ?? 0);
                        }}
                        onShow={(name) => {
                            send({ type: "showObject", schema: opened,
                                objectType: type, name });
                        }}
                        onAction={(name, action) => {
                            send({ type: "objectAction", action,
                                schema: opened, name });
                        }}
                    />
                );
            })}
        </div>
    );

    return (
        <CollapsibleSection
            title="Schemas"
            collapsed={collapsed}
            onToggle={onToggle}
            actions={
                <FilterBox noun="schemas" applied={schemas.filter} permanent
                    onFilter={(filter) => {
                        // Before the server is reached, kept for when it is.
                        if (reached === undefined) {
                            setSchemas(loading(filter));

                            return;
                        }
                        listedFor.current = { reached, filter };
                        listSchemas(filter, 0);
                    }}
                    onOpen={() => {
                        if (collapsed) {
                            onToggle(false);
                        }
                    }} />
            }
        >
            {reached === undefined ? (
                <div class="schema-note">
                    The schemas are listed once the server is reached.
                </div>
            ) : (
                <ScrollFade class="schema-scroll">
                    <div class="schema-grid" ref={grid} role="tablist">
                        {names.map((name, position) => {
                            const isOpened = name === opened;

                            return (
                                <Fragment key={name}>
                                    <button
                                        type="button"
                                        role="tab"
                                        aria-selected={isOpened}
                                        class={"schema-icon"
                                            + (isOpened ? " open" : "")}
                                        data-tooltip={name}
                                        onClick={() => {
                                            setOpened(isOpened ? undefined : name);
                                        }}
                                    >
                                        <span class="schema-icon-picture overview-icon-schema" />
                                        <span class="schema-icon-name">
                                            {breakable(name)}
                                        </span>
                                    </button>
                                    {position === rowEnd && panel}
                                </Fragment>
                            );
                        })}
                        {schemas.more && (
                            <>
                                <LoadMore state={schemas} class="schema-icon"
                                    onMore={() => {
                                        listSchemas(schemas.filter,
                                            names.length);
                                    }} />
                                {rowEnd === names.length && panel}
                            </>
                        )}
                    </div>
                    <ListingNotes state={schemas}
                        empty={schemas.filter === "" ? "No schemas."
                            : "No schema's name starts with "
                                + `"${schemas.filter}".`} />
                </ScrollFade>
            )}
        </CollapsibleSection>
    );
};
