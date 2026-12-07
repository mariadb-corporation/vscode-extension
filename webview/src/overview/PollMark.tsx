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

/**
 * The mark of a connection's live status being polled: a pulse, a stop
 * sign under the pointer, which stops it on a click; where it is paused, a
 * pause sign, and a start sign under the pointer that resumes it; where
 * the user lacks the privileges for it, a warning sign, and the start
 * sign under the pointer that tries again. On a connection's tile, over
 * its icon's corner, and on its Database Instance page at the right end
 * of the Server Status heading.
 *
 * @param props `paused`; `denied`; `label`, its tooltip; `onClick`;
 *              `class`, where it goes.
 *
 * @returns The mark.
 */
export const PollMark = (props: {
    paused?: boolean;
    denied?: boolean;
    label: string;
    onClick(): void;
    class?: string;
}): preact.JSX.Element => {
    const { paused, denied, label, onClick } = props;

    return (
        <button
            type="button"
            class={"overview-poll-mark" + (paused === true ? " paused" : "")
                + (denied === true ? " denied" : "")
                + (props.class === undefined ? "" : ` ${props.class}`)}
            data-tooltip={label}
            aria-label={label}
            onClick={(event) => {
                // On a tile: the mark's own click, the tile not opened.
                event.stopPropagation();
                onClick();
            }}
            onKeyDown={(event) => { event.stopPropagation(); }}
        >
            {denied === true ? (
                <>
                    <span class="codicon codicon-warning" />
                    <span class="codicon codicon-debug-start" />
                </>
            ) : paused === true ? (
                <>
                    <span class="codicon codicon-debug-pause" />
                    <span class="codicon codicon-debug-start" />
                </>
            ) : (
                <>
                    <span class="codicon codicon-pulse" />
                    <span class="codicon codicon-debug-stop" />
                </>
            )}
        </button>
    );
};
