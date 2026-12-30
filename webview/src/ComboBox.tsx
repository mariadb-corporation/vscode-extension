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

import { useEffect, useRef, useState } from "preact/hooks";

/** What `useComboList` gives a box with a list of choices under it. */
export interface IComboList {
    open: boolean;
    /** The choice the arrow keys are on, or -1 for none. */
    highlight: number;
    setHighlight(at: number): void;
    /** The list, kept so the highlighted choice stays in sight. */
    listRef: preact.RefObject<HTMLUListElement>;
    /** Opens the list on the selected choice. */
    show(): void;
    close(): void;
    onKeyDown(event: KeyboardEvent): void;
    /** For the box's container: closes the list once focus leaves it. */
    onFocusOut(event: FocusEvent): void;
}

/**
 * The list of a box with choices under it, as ComboBox and the connection
 * picker share it: opened by ArrowDown, moved through with the arrows, a
 * choice taken with Enter, closed with Escape - the dialog staying open -
 * or once focus leaves the box and its button.
 *
 * @param count How many choices the list shows.
 * @param selected The index of the choice the box holds; -1 for none.
 *                 The list opens on it.
 * @param pick Takes the choice at an index; the list then closes.
 * @param onClose Called whenever the list closes.
 * @param pickSole Whether Enter takes the only choice there is without
 *                 arrowing onto it: not for a box whose typing is its
 *                 own value, which Enter would replace.
 *
 * @returns The list's state and handlers.
 */
export const useComboList = (count: number, selected: number,
    pick: (at: number) => void, onClose?: () => void,
    pickSole = false): IComboList => {
    const [open, setOpen] = useState(false);
    const [highlight, setHighlight] = useState(-1);
    const listRef = useRef<HTMLUListElement>(null);

    // The choice the arrow keys moved to stays in sight in a long list.
    useEffect(() => {
        const entry = listRef.current?.children[highlight] as
            HTMLElement | undefined;
        entry?.scrollIntoView?.({ block: "nearest" });
    }, [highlight, open]);

    const show = (): void => {
        setHighlight(selected);
        setOpen(true);
    };

    const close = (): void => {
        setOpen(false);
        onClose?.();
    };

    const onKeyDown = (event: KeyboardEvent): void => {
        const last = count - 1;
        switch (event.key) {
            case "ArrowDown": {
                event.preventDefault();
                if (open) {
                    setHighlight((at) => { return Math.min(at + 1, last); });
                } else {
                    show();
                }
                break;
            }

            case "ArrowUp": {
                if (open) {
                    event.preventDefault();
                    setHighlight((at) => { return Math.max(at - 1, 0); });
                }
                break;
            }

            case "Enter": {
                const at = highlight >= 0 ? highlight
                    : pickSole && count === 1 ? 0 : -1;
                if (open && at >= 0 && at <= last) {
                    event.preventDefault();
                    pick(at);
                    close();
                }
                break;
            }

            case "Escape": {
                if (open) {
                    // The list closes; the dialog does not.
                    event.preventDefault();
                    event.stopPropagation();
                    close();
                }
                break;
            }

            default:
        }
    };

    const onFocusOut = (event: FocusEvent): void => {
        // Closed once focus leaves the box and its button, not when it
        // moves between the two.
        const next = event.relatedTarget as Node | null;
        if (next === null
            || !(event.currentTarget as HTMLElement).contains(next)) {
            close();
        }
    };

    return { open, highlight, setHighlight, listRef, show, close, onKeyDown,
        onFocusOut };
};

/**
 * A text box with a list of choices under a button beside it.
 *
 * Not an `<input list>`: a browser only offers the datalist entries that
 * match what the box holds already, so a box that starts on `12` would
 * never offer `Server on the PATH` until it was emptied by hand. This list
 * always shows every choice; typing is still the box's own.
 *
 * Its styles are in `dialogStyles.css`, which it shares with the
 * connection picker.
 */
export const ComboBox = (props: {
    value: string;
    choices: readonly string[];
    /** How the list shows a choice; the choice itself where left out. */
    label?(choice: string): string;
    onInput(value: string): void;
    invalid?: boolean;
    disabled?: boolean;
    placeholder?: string;
    /** What the button that opens the list is called. */
    listLabel: string;
}): preact.JSX.Element => {
    const list = useComboList(props.choices.length,
        props.choices.indexOf(props.value), (at) => {
            props.onInput(props.choices[at]!);
        });

    return (
        <div class="combo" onFocusOut={list.onFocusOut}>
            <div class="row">
                <input
                    type="text"
                    class={props.invalid ? "invalid" : undefined}
                    aria-invalid={props.invalid}
                    role="combobox"
                    aria-expanded={list.open}
                    aria-autocomplete="list"
                    value={props.value}
                    placeholder={props.placeholder}
                    spellcheck={false}
                    disabled={props.disabled}
                    onInput={(event) => {
                        props.onInput((event.target as HTMLInputElement).value);
                    }}
                    onKeyDown={list.onKeyDown}
                />
                <button
                    type="button"
                    class="icon-button"
                    aria-label={props.listLabel}
                    title={props.listLabel}
                    disabled={props.disabled}
                    onClick={() => {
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
                <ul class="combo-list" role="listbox" ref={list.listRef}>
                    {props.choices.map((choice, at) => {
                        return (
                            <li
                                key={choice}
                                role="option"
                                aria-selected={choice === props.value}
                                class={at === list.highlight
                                    ? "combo-choice highlighted"
                                    : "combo-choice"}
                                // Before the box loses focus, which would
                                // close the list under the pointer.
                                onMouseDown={(event) => {
                                    event.preventDefault();
                                    props.onInput(choice);
                                    list.close();
                                }}
                                onMouseEnter={() => { list.setHighlight(at); }}
                            >
                                {props.label?.(choice) ?? choice}
                            </li>
                        );
                    })}
                </ul>
            ) : null}
        </div>
    );
};
