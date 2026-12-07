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
    OBJECT_TYPES,
    type ObjectType,
} from "../../../../src/mcp/types.js";
import type { ObjectAction }
    from "../../../../src/overview/instance/instanceCatalog.js";
import type { SubPageWebviewMessage } from "../../../../src/overview/overviewProtocol.js";
import { CollapsibleSection } from "../CollapsibleSection.js";
import { useSubPageMessages } from "../pages.js";
import { ScrollFade } from "../ScrollFade.js";

/**
 * The Database Instance page's Schemas section, as MySQL Workbench's
 * Physical Schemas showed them: the server's schemas as icons, each with
 * its name beside it, 180px an entry, a page at a time, filtered by the
 * start of their names. A click on one
 * opens it as a tab under its icon's row, the full width, pushing the rows
 * after it down: the Connections view's seven groups of objects, each
 * listed when it is opened (Tables open from the start), filtered by the
 * start of their names where the filter by a group's heading says so, its
 * objects as small icons that show themselves in Object Details on a
 * click. Nothing is listed before it is shown.
 */

/** The group each object type is listed under, in the tree's order. */
const GROUP_LABELS: Record<ObjectType, string> = {
    table: "Tables",
    view: "Views",
    function: "Functions",
    procedure: "Procedures",
    sequence: "Sequences",
    trigger: "Triggers",
    event: "Events",
};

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

/** The group open when a schema is first opened. */
const OPEN_FIRST: ObjectType = "table";

/**
 * An object's hover buttons, as its row's in the Connections view: Edit
 * Table on a table, Select Rows on a table or view.
 */
const OBJECT_ACTIONS: Array<{
    action: ObjectAction;
    types: readonly ObjectType[];
    icon: string;
    label: string;
}> = [
    { action: "editTable", types: ["table"], icon: "codicon-edit",
        label: "Edit Table..." },
    { action: "selectRows", types: ["table", "view"], icon: "codicon-play",
        label: "Select Rows" },
];

/** How long the filter waits for more typing before it lists. */
const FILTER_DELAY = 250;

/** One listing as shown: what was listed, and what is under way. */
interface IListState {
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

/** Nothing listed yet: the first page is under way. */
const LOADING: IListState = { names: [], more: false, loading: true };

/** A group's listing, and the filter it is listed under. */
interface IGroupState extends IListState {
    /** The start of the names listed; empty, all of them. */
    filter: string;
}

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
 * @param last A listing as shown.
 * @param batch A batch of it: its names after the first `offset`.
 *
 * @returns The listing with the batch: the batch alone at 0, else after
 *          the names shown; the listing as it was where the batch does not
 *          follow them (stale).
 */
const withBatch = <T extends IListState>(last: T, batch: {
    offset: number;
    names: string[];
    more: boolean;
    pageSize: number;
}): T => {
    if (batch.offset !== 0 && batch.offset !== last.names.length) {
        return last;
    }

    return { ...last,
        names: batch.offset === 0 ? batch.names
            : [...last.names, ...batch.names],
        more: batch.more, pageSize: batch.pageSize, loading: false,
        error: undefined };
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
            <span class="schema-more-label">
                {state.loading ? "Loading..." : `Load ${size} more...`}
            </span>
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
 * it and the button's icon left of it. Left empty, the text box goes back
 * to the button; Escape clears it.
 *
 * @param props `noun`, what it filters; `typed` / `onType`, its text;
 *              `permanent`, whether the button is always shown, not on
 *              hover only; `onOpen`, the button clicked.
 *
 * @returns The filter.
 */
const FilterBox = (props: {
    noun: string;
    typed: string;
    onType(typed: string): void;
    permanent?: boolean;
    onOpen?(): void;
}): preact.JSX.Element => {
    const { noun, typed, onType, permanent, onOpen } = props;
    const [filtering, setFiltering] = useState(typed !== "");
    const input = useRef<HTMLInputElement>(null);

    // Opened from its button: typed into at once.
    useEffect(() => {
        if (filtering) {
            input.current?.focus();
        }
    }, [filtering]);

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
                onInput={(event) => { onType(event.currentTarget.value); }}
                // Left empty, it goes back to its button.
                onBlur={() => {
                    if (typed.trim() === "") {
                        setFiltering(false);
                    }
                }}
                onKeyDown={(event) => {
                    if (event.key === "Escape") {
                        onType("");
                        setFiltering(false);
                    }
                }}
            />
        </span>
    );
};

/**
 * One group of an opened schema: its heading, with a filter that shows
 * on hover and opens as a text box on a click, and its objects.
 *
 * @param props `type`, what it lists; `state`, its listing, if it was
 *              listed; `open` / `onToggle`, whether it is open; `onFilter`,
 *              a new filter typed; `onMore`, its Load More; `onShow`, an
 *              object clicked; `onAction`, an object's hover button.
 *
 * @returns The group.
 */
const ObjectGroup = (props: {
    type: ObjectType;
    state: IGroupState | undefined;
    open: boolean;
    onToggle(open: boolean): void;
    onFilter(filter: string): void;
    onMore(): void;
    onShow(name: string): void;
    onAction(name: string, action: ObjectAction): void;
}): preact.JSX.Element => {
    const { type, state, open, onToggle, onFilter, onMore, onShow,
        onAction } = props;
    const actions = OBJECT_ACTIONS.filter((each) => {
        return each.types.includes(type);
    });
    const label = GROUP_LABELS[type];
    const noun = label.toLowerCase();
    const applied = state?.filter ?? "";
    const [typed, setTyped] = useState(applied);

    // A pause in typing lists for it.
    useEffect(() => {
        const next = typed.trim();
        if (next === applied) {
            return undefined;
        }
        const timer = setTimeout(() => { onFilter(next); }, FILTER_DELAY);

        return () => { clearTimeout(timer); };
    }, [typed]);

    const shown = state ?? { ...LOADING, filter: "" };

    return (
        <CollapsibleSection
            title={label}
            minor
            collapsed={!open}
            onToggle={(collapsed) => { onToggle(!collapsed); }}
            actions={
                <FilterBox noun={noun} typed={typed} onType={setTyped}
                    onOpen={() => {
                        if (!open) {
                            onToggle(true);
                        }
                    }} />
            }
        >
            {shown.names.length > 0 && (
                <ul class="schema-objects">
                    {shown.names.map((name) => {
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
                                {actions.map((each) => {
                                    return (
                                        <button
                                            key={each.action}
                                            type="button"
                                            class={"schema-object-action "
                                                + `codicon ${each.icon}`}
                                            aria-label={`${each.label} ${name}`}
                                            data-tooltip={each.label}
                                            onClick={() => {
                                                onAction(name, each.action);
                                            }}
                                        />
                                    );
                                })}
                            </li>
                        );
                    })}
                    {shown.more && (
                        <li class="schema-object-row">
                            <LoadMore state={shown} class="schema-object"
                                onMore={onMore} />
                        </li>
                    )}
                </ul>
            )}
            <ListingNotes state={shown}
                empty={applied === "" ? `No ${noun}.`
                    : `No ${noun} whose names start with "${applied}".`} />
        </CollapsibleSection>
    );
};

/**
 * An opened schema: its groups, each listed when it is opened.
 *
 * @param props `schema`; `groups`, the listings by `groupKey`; `isOpen`,
 *              whether a group is open; `onToggle`, a group opened or
 *              closed; `onFilter`, a group's filter changed; `onMore`, a
 *              group's Load More; `onShow`, an object clicked; `onAction`,
 *              an object's hover button.
 *
 * @returns The schema's tab.
 */
const SchemaPanel = (props: {
    schema: string;
    groups: Record<string, IGroupState>;
    isOpen(type: ObjectType): boolean;
    onToggle(type: ObjectType, open: boolean): void;
    onFilter(type: ObjectType, filter: string): void;
    onMore(type: ObjectType): void;
    onShow(type: ObjectType, name: string): void;
    onAction(name: string, action: ObjectAction): void;
}): preact.JSX.Element => {
    const { schema, groups, isOpen, onToggle, onFilter, onMore,
        onShow, onAction } = props;

    return (
        <div class="schema-panel" role="tabpanel" aria-label={schema}>
            {OBJECT_TYPES.map((type) => {
                const key = groupKey(schema, type);

                return (
                    // Its own per schema: the filter typed is that schema's.
                    <ObjectGroup
                        key={key}
                        type={type}
                        state={groups[key]}
                        open={isOpen(type)}
                        onToggle={(open) => { onToggle(type, open); }}
                        onFilter={(filter) => { onFilter(type, filter); }}
                        onMore={() => { onMore(type); }}
                        onShow={(name) => { onShow(type, name); }}
                        onAction={onAction}
                    />
                );
            })}
        </div>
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
    // What is typed, and what was listed for after a pause in typing.
    const [typed, setTyped] = useState("");
    const [filter, setFilter] = useState("");
    const [schemas, setSchemas] = useState<IListState>(LOADING);
    const [opened, setOpened] = useState<string>();
    const [groups, setGroups] = useState<Record<string, IGroupState>>({});
    // The groups opened or closed by the user, by `groupKey`.
    const [toggled, setToggled] = useState<Record<string, boolean>>({});
    const grid = useRef<HTMLDivElement>(null);
    const [columns, setColumns] = useState(0);
    // The filter the shown listing is for: the handler below outlives
    // the render it was made in.
    const filterOf = useRef(filter);
    filterOf.current = filter;

    useSubPageMessages(pageKey, (message) => {
        switch (message.type) {
            case "schemas":
            case "schemasFailed": {
                setSchemas((last) => {
                    // A listing for a filter since changed is stale.
                    if (message.filter !== filterOf.current) {
                        return last;
                    }

                    return message.type === "schemas"
                        ? withBatch(last, message)
                        : { ...last, loading: false, error: message.message };
                });
                break;
            }

            case "objects":
            case "objectsFailed": {
                const key = groupKey(message.schema, message.objectType);
                setGroups((last) => {
                    const group = last[key];
                    // A listing for a filter since changed is stale.
                    if (group === undefined
                        || group.filter !== message.filter) {
                        return last;
                    }

                    return {
                        ...last,
                        [key]: message.type === "objects"
                            ? withBatch(group, message)
                            : { ...group, loading: false,
                                error: message.message },
                    };
                });
                break;
            }

            default: {
                break;
            }
        }
    });

    // A pause in typing lists for it.
    useEffect(() => {
        const timer = setTimeout(() => { setFilter(typed.trim()); },
            FILTER_DELAY);

        return () => { clearTimeout(timer); };
    }, [typed]);

    // Listed once shown and the server reached; again for a new filter or
    // a new read of the server.
    useEffect(() => {
        if (collapsed || reached === undefined) {
            return;
        }
        setSchemas({ ...LOADING });
        send({ type: "listSchemas", filter, offset: 0 });
    }, [collapsed, reached, filter]);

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
     * @param offset How many to skip: 0 for the first batch, else as many
     *               as are shown (Load More).
     * @param filter The start of the names to list; empty, all of them.
     */
    const listObjects = (schema: string, type: ObjectType, offset: number,
        filter: string): void => {
        const key = groupKey(schema, type);
        setGroups((last) => {
            const group = last[key];

            return { ...last,
                // A first batch, or a new filter, starts over.
                [key]: group === undefined || offset === 0
                    || group.filter !== filter
                    ? { ...LOADING, filter }
                    : { ...group, loading: true } };
        });
        send({ type: "listObjects", schema, objectType: type, offset,
            filter });
    };

    // An opened schema's open groups are listed, the first time.
    useEffect(() => {
        if (opened === undefined) {
            return;
        }
        for (const type of OBJECT_TYPES) {
            if (isOpen(opened, type)
                && groups[groupKey(opened, type)] === undefined) {
                listObjects(opened, type, 0, "");
            }
        }
    }, [opened]);

    const { names } = schemas;
    // Load More is the grid's last entry.
    const entries = names.length + (schemas.more ? 1 : 0);
    const index = opened === undefined ? -1 : names.indexOf(opened);
    // The last entry of the opened one's row: its tab follows it. Not
    // measured (no layout), the tab follows the last.
    const rowEnd = index < 0 ? -1 : columns > 0
        ? Math.min(entries, (Math.floor(index / columns) + 1) * columns) - 1
        : entries - 1;

    // The opened schema's tab, under its row.
    const panel = opened !== undefined && (
        <SchemaPanel
            schema={opened}
            groups={groups}
            isOpen={(type) => { return isOpen(opened, type); }}
            onToggle={(type, open) => {
                const key = groupKey(opened, type);
                setToggled({ ...toggled, [key]: open });
                // Listed the first time it opens.
                if (open && groups[key] === undefined) {
                    listObjects(opened, type, 0, "");
                }
            }}
            onFilter={(type, filter) => {
                listObjects(opened, type, 0, filter);
            }}
            onMore={(type) => {
                const group = groups[groupKey(opened, type)];
                listObjects(opened, type, group?.names.length ?? 0,
                    group?.filter ?? "");
            }}
            onShow={(type, name) => {
                send({ type: "showObject", schema: opened,
                    objectType: type, name });
            }}
            onAction={(name, action) => {
                send({ type: "objectAction", action, schema: opened,
                    name });
            }}
        />
    );

    return (
        <CollapsibleSection
            title="Schemas"
            collapsed={collapsed}
            onToggle={onToggle}
            actions={
                <FilterBox noun="schemas" typed={typed} onType={setTyped}
                    permanent onOpen={() => {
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
                                        setSchemas({ ...schemas,
                                            loading: true });
                                        send({ type: "listSchemas", filter,
                                            offset: names.length });
                                    }} />
                                {rowEnd === names.length && panel}
                            </>
                        )}
                    </div>
                    <ListingNotes state={schemas}
                        empty={filter === "" ? "No schemas."
                            : `No schema's name starts with "${filter}".`} />
                </ScrollFade>
            )}
        </CollapsibleSection>
    );
};
