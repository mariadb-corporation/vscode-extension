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
import type { SubPageWebviewMessage } from "../../../../src/overview/overviewProtocol.js";
import { CollapsibleSection } from "../CollapsibleSection.js";
import { useSubPageMessages } from "../pages.js";
import { ScrollFade } from "../ScrollFade.js";
import {
    breakable,
    FilterBox,
    ListingNotes,
    LoadMore,
    loading,
    withReply,
    useListing,
    type IListState,
} from "./listing.js";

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
    return [type, detailsActionsOf({ connection: "", schema: "" }, { type })];
})) as Record<ObjectType, DetailsAction[]>;

/**
 * What tells the section of an MSM project's page from a server's: its
 * schemas are the project's own and those it references, read from the
 * project, none of them added or edited here.
 */
export interface IProjectSchemas {
    /** The project's schema: opened once it is listed. */
    schema?: string;
}

/**
 * An object's hover buttons in a schema an MSM project only references,
 * as Object Details' header has them: a table is edited where it is kept.
 */
const REFERENCED_ACTIONS = Object.fromEntries(OBJECT_TYPES.map((type) => {
    return [type, detailsActionsOf({ projectPath: "" }, { type, schema: "" })];
})) as Record<ObjectType, DetailsAction[]>;

/** An object's hover buttons in an MSM project: a table is edited. */
const PROJECT_ACTIONS = Object.fromEntries(OBJECT_TYPES.map((type) => {
    return [type, detailsActionsOf({ projectPath: "" }, { type })];
})) as Record<ObjectType, DetailsAction[]>;

/** The group open when a schema is first opened. */
const OPEN_FIRST: ObjectType = "table";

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
 * One group of an opened schema: its heading, with a filter that shows on
 * hover, and its objects, each with its hover buttons over its right end.
 *
 * @param props `type`, what it lists; `state`, its listing, if it was
 *              listed; `open` / `onToggle`, whether it is open; `onFilter`,
 *              a new filter; `onMore`, its Load More; `onShow`, an object
 *              clicked, left out where a click shows nothing; `actions`,
 *              its objects' hover buttons; `onAction`, one of them clicked.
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
    onShow?(name: string): void;
    actions: DetailsAction[];
    onAction(name: string, action: DetailsAction): void;
}): preact.JSX.Element => {
    const { type, open, onToggle, onFilter, onMore, onShow, onAction,
        actions } = props;
    const label = OBJECT_GROUP_LABELS[type];
    const noun = label.toLowerCase();
    const state = props.state ?? loading("");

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
                                <button type="button"
                                    class={"schema-object"
                                        + (onShow === undefined
                                            ? " plain" : "")}
                                    data-tooltip={name}
                                    onClick={() => { onShow?.(name); }}>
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
 *              `send`, to the page's controller; `project`, on an MSM
 *              project's page, whose schemas are listed once the project
 *              is read.
 *
 * @returns The section.
 */
export const SchemasSection = (props: {
    pageKey: string;
    reached: unknown;
    collapsed: boolean;
    onToggle(collapsed: boolean): void;
    send(message: SubPageWebviewMessage): void;
    project?: IProjectSchemas;
}): preact.JSX.Element => {
    const { pageKey, reached, collapsed, onToggle, send, project } = props;
    const [opened, setOpened] = useState<string>();
    // The schemas a project only references, as listed.
    const [referenced, setReferenced] =
        useState<ReadonlySet<string>>(new Set());
    // Those msm could not read where they are kept, with why.
    const [unreadable, setUnreadable] =
        useState<ReadonlyMap<string, string>>(new Map());
    const [groups, setGroups] = useState<Record<string, IListState>>({});
    // The filter each group was last listed with, by `groupKey`: a
    // project's groups are listed with it again after its snapshot is
    // read anew. A new read of a server drops them with the groups.
    const filters = useRef<Record<string, string>>({});
    // The groups opened or closed by the user, by `groupKey`.
    const [toggled, setToggled] = useState<Record<string, boolean>>({});
    const grid = useRef<HTMLDivElement>(null);
    const [columns, setColumns] = useState(0);
    // Counts the reads of the server listed for: a new one lists an opened
    // schema's open groups again.
    const [generation, setGeneration] = useState(0);
    // The server's own schemas listed: they get no Edit Schema button.
    const [system, setSystem] = useState<ReadonlySet<string>>(new Set());
    // A new read of the server drops the groups listed before it.
    const listing = useListing<string>(reached, collapsed,
        (filter, offset) => { send({ type: "listSchemas", filter, offset }); },
        () => {
            setGroups({});
            filters.current = {};
            setGeneration((last) => { return last + 1; });
        });
    const schemas = listing.state;
    useSubPageMessages(pageKey, (message) => {
        switch (message.type) {
            case "schemas": {
                listing.reply(message);
                if (message.offset === 0) {
                    setReferenced(new Set(message.referenced ?? []));
                    setUnreadable(new Map(
                        Object.entries(message.unreadable ?? {})));
                } else {
                    if ((message.referenced ?? []).length > 0) {
                        setReferenced((last) => {
                            return new Set([...last,
                                ...message.referenced ?? []]);
                        });
                    }
                    if (Object.keys(message.unreadable ?? {}).length > 0) {
                        setUnreadable((last) => {
                            return new Map([...last,
                                ...Object.entries(message.unreadable ?? {})]);
                        });
                    }
                }
                if (message.system.length > 0) {
                    setSystem((last) => {
                        return new Set([...last, ...message.system]);
                    });
                }
                break;
            }

            case "schemasFailed": {
                listing.reply(message);
                break;
            }

            case "schemasChanged": {
                // One was made or changed: listed again, the filter kept.
                listing.filter(schemas.filter);
                if (project !== undefined) {
                    // A project's snapshot read anew: its objects may have
                    // changed too, so the opened schema's groups are
                    // listed again, each with its filter.
                    setGroups({});
                    setGeneration((last) => { return last + 1; });
                }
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

    // A project's own schema is opened once it is known, the first time
    // only: closed by the user, it stays closed.
    const ownSchema = project?.schema;
    const openedOwn = useRef(false);
    useEffect(() => {
        if (ownSchema !== undefined && !openedOwn.current) {
            openedOwn.current = true;
            setOpened(ownSchema);
        }
    }, [ownSchema]);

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
     *
     * @returns The filter it was last listed with; empty for none.
     */
    const filterOf = (schema: string, type: ObjectType): string => {
        return filters.current[groupKey(schema, type)] ?? "";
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
        filters.current[key] = filter;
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
                listObjects(opened, type, filterOf(opened, type), 0);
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
            {unreadable.has(opened) && (
                <p class="schema-note schema-unreadable">
                    <span class="codicon codicon-warning" />
                    {" msm could not read these objects where they are "
                        + `kept, so they are those it had: ${
                            unreadable.get(opened)}`}
                </p>
            )}
            {OBJECT_TYPES.map((type) => {
                const key = groupKey(opened, type);
                const group = groups[key];

                return (
                    // Its own per schema: the filter typed is that schema's.
                    <ObjectGroup
                        key={key}
                        type={type}
                        // Not listed (again) yet: its filter kept.
                        state={group ?? loading(filterOf(opened, type))}
                        open={isOpen(opened, type)}
                        onToggle={(open) => {
                            setToggled({ ...toggled, [key]: open });
                            // Listed the first time it opens, and again
                            // where its listing failed.
                            if (open && (group === undefined
                                || group.error !== undefined)) {
                                listObjects(opened, type,
                                    filterOf(opened, type), 0);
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
                        actions={project === undefined
                            ? OBJECT_ACTIONS[type]
                            : referenced.has(opened)
                                ? REFERENCED_ACTIONS[type]
                                : PROJECT_ACTIONS[type]}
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
                <>
                    <FilterBox noun="schemas" applied={schemas.filter}
                        permanent
                        onFilter={listing.filter}
                        onOpen={() => {
                            if (collapsed) {
                                onToggle(false);
                            }
                        }} />
                    {project === undefined && (
                        <button
                            type="button"
                            class={"schema-filter-button permanent codicon "
                                + "codicon-add"}
                            aria-label="Add Schema"
                            data-tooltip="Add Schema…"
                            disabled={reached === undefined}
                            onClick={() => { send({ type: "editSchema" }); }}
                        />
                    )}
                </>
            }
        >
            {reached === undefined ? (
                <div class="schema-note">
                    {project === undefined
                        ? "The schemas are listed once the server is reached."
                        : "The schemas are listed once the project is read."}
                </div>
            ) : (
                <ScrollFade class="schema-scroll">
                    <div class="schema-grid" ref={grid} role="tablist">
                        {names.map((name, position) => {
                            const isOpened = name === opened;
                            const isReferenced = referenced.has(name);
                            const error = unreadable.get(name);

                            return (
                                <Fragment key={name}>
                                    {/* The entry and, over its right end
                                        while the pointer is on it, its
                                        Edit Schema button: a button
                                        cannot hold another. */}
                                    <span class="schema-entry">
                                        <button
                                            type="button"
                                            role="tab"
                                            aria-selected={isOpened}
                                            class={"schema-icon"
                                                + (isOpened ? " open" : "")}
                                            data-tooltip={error !== undefined
                                                ? `${name} (referenced `
                                                    + "schema, could not be "
                                                    + `read): ${error}`
                                                : isReferenced
                                                    ? `${name} (referenced `
                                                        + "schema)"
                                                    : name}
                                            onClick={() => {
                                                setOpened(isOpened
                                                    ? undefined : name);
                                            }}
                                        >
                                            <span class={"schema-icon-picture "
                                                + (error !== undefined
                                                    ? "codicon codicon-warning"
                                                    : isReferenced
                                                        ? "codicon codicon-link"
                                                        : "overview-icon-schema"
                                                )} />
                                            <span class="schema-icon-name">
                                                {breakable(name)}
                                            </span>
                                        </button>
                                        {project === undefined
                                            && !system.has(name) && (
                                            <button
                                                type="button"
                                                class={"schema-entry-action "
                                                    + "codicon codicon-edit"}
                                                aria-label={
                                                    `Edit Schema ${name}`}
                                                data-tooltip="Edit Schema…"
                                                onClick={() => {
                                                    send({ type: "editSchema",
                                                        schema: name });
                                                }}
                                            />
                                        )}
                                    </span>
                                    {position === rowEnd && panel}
                                </Fragment>
                            );
                        })}
                        {schemas.more && (
                            <>
                                <LoadMore state={schemas} class="schema-icon"
                                    onMore={listing.more} />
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
