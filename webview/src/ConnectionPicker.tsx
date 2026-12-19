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

import type { IConnectionChoice } from "../../src/connections/connectionChoices.js";
import { useComboList } from "./ComboBox.js";

/** What the MCP tag says on hover. */
const MCP_TOOLTIP = "In the shared MCP list, which every MCP client on this "
    + "machine can open.";

/**
 * @param choice A connection.
 *
 * @returns Its tags, in the order they are shown: its scheme, then `MCP`
 *          where it is in the shared MCP list.
 */
const tagsOf = (choice: IConnectionChoice): string[] => {
    return choice.mcp ? [choice.scheme, "MCP"] : [choice.scheme];
};

/**
 * @param choice A connection.
 * @param words What is typed, lowercased and parted by spaces: each word
 *              has to be in the connection's address, its caption or one
 *              of its tags, in any case. `ssh localhost 3310` finds
 *              `dba@localhost:3310` tagged `mariadb+ssh`.
 *
 * @returns Whether the connection is one the words ask for.
 */
const matchesConnection = (choice: IConnectionChoice,
    words: readonly string[]): boolean => {
    // Kept apart by line breaks, so no word matches across two of them.
    const haystack = [choice.label, choice.caption ?? "", ...tagsOf(choice)]
        .join("\n").toLowerCase();

    return words.every((word) => { return haystack.includes(word); });
};

/**
 * A connection's tags, drawn small after its address: its scheme outlined,
 * `MCP` filled.
 */
const Tags = (props: { choice: IConnectionChoice }): preact.JSX.Element => {
    return (
        <>
            {tagsOf(props.choice).map((tag) => {
                return tag === "MCP" ? (
                    <span key={tag} class="connection-picker-tag mcp"
                        title={MCP_TOOLTIP}>
                        {tag}
                    </span>
                ) : <span key={tag} class="connection-picker-tag">{tag}</span>;
            })}
        </>
    );
};

/**
 * A connection field for a list of any length: the box shows the chosen
 * connection, typing in it filters the list under it by address, caption
 * and tags, and each entry shows its caption small under its address and
 * its tags beside it: its scheme, and `MCP` where it is in the shared MCP
 * list. What a `<select>` can do for ten connections, not for hundreds.
 *
 * Its styles are in `dialogStyles.css`.
 */
export const ConnectionPicker = (props: {
    name: string;
    /** The URI chosen; `""` for none. */
    value: string;
    choices: readonly IConnectionChoice[];
    onPick(uri: string): void;
    invalid?: boolean;
    disabled?: boolean;
}): preact.JSX.Element => {
    // What is typed while the list is filtered; undefined while the box
    // shows the chosen connection.
    const [query, setQuery] = useState<string | undefined>(undefined);

    const chosen = props.choices.find((choice) => {
        return choice.uri === props.value;
    });
    const typed = query?.trim() ?? "";
    const words = typed.toLowerCase().split(/\s+/);
    const shown = typed === "" ? props.choices : props.choices.filter(
        (choice) => { return matchesConnection(choice, words); });

    const list = useComboList(shown.length,
        shown.findIndex((choice) => { return choice.uri === props.value; }),
        (at) => { props.onPick(shown[at]!.uri); },
        () => { setQuery(undefined); }, true);

    return (
        <div
            class="combo connection-picker"
            onFocusOut={list.onFocusOut}
        >
            {/* One control: the box, the chosen connection's tags at its
                right and the button that opens the list share a border. */}
            <div class="row connection-picker-box">
                <input
                    type="text"
                    name={props.name}
                    class={props.invalid ? "invalid" : undefined}
                    aria-invalid={props.invalid}
                    role="combobox"
                    aria-expanded={list.open}
                    aria-autocomplete="list"
                    autocomplete="off"
                    value={query ?? chosen?.label ?? ""}
                    placeholder={props.choices.length === 0
                        ? "No connection"
                        : "Type to filter the connections"}
                    spellcheck={false}
                    disabled={props.disabled}
                    onClick={() => {
                        if (!list.open) {
                            list.show();
                        }
                    }}
                    onInput={(event) => {
                        setQuery((event.target as HTMLInputElement).value);
                        list.show();
                        list.setHighlight(0);
                    }}
                    onKeyDown={list.onKeyDown}
                />
                {query === undefined && chosen !== undefined
                    ? <Tags choice={chosen} /> : null}
                <button
                    type="button"
                    class="icon-button"
                    aria-label="Show the connections"
                    title="Show the connections"
                    disabled={props.disabled}
                    onClick={(event) => {
                        // Not the label's own click, which would focus the
                        // box and open the list again.
                        event.preventDefault();
                        if (list.open) {
                            list.close();
                        } else {
                            list.show();
                        }
                    }}
                >
                    <span class="codicon codicon-chevron-down" aria-hidden="true" />
                </button>
            </div>
            {list.open ? (
                <ul class="combo-list connection-picker-list" role="listbox"
                    ref={list.listRef}>
                    {shown.length === 0 ? (
                        <li class="connection-picker-none">
                            No connection matches &ldquo;{typed}&rdquo;.
                        </li>
                    ) : shown.map((choice, at) => {
                        const caption = choice.caption === choice.label
                            ? undefined : choice.caption;

                        return (
                            <li
                                key={choice.uri}
                                role="option"
                                aria-selected={choice.uri === props.value}
                                class={at === list.highlight
                                    ? "combo-choice highlighted"
                                    : "combo-choice"}
                                // Before the box loses focus, which would
                                // close the list under the pointer.
                                onMouseDown={(event) => {
                                    event.preventDefault();
                                    props.onPick(choice.uri);
                                    list.close();
                                }}
                                onClick={(event) => {
                                    // The label would focus the box and
                                    // open the list again.
                                    event.preventDefault();
                                }}
                                onMouseEnter={() => {
                                    list.setHighlight(at);
                                }}
                            >
                                <span class="connection-picker-line">
                                    <span class="connection-picker-label">
                                        {choice.label}
                                    </span>
                                    <Tags choice={choice} />
                                </span>
                                {caption === undefined ? null : (
                                    <span class="connection-picker-caption">
                                        {caption}
                                    </span>
                                )}
                            </li>
                        );
                    })}
                </ul>
            ) : null}
        </div>
    );
};
