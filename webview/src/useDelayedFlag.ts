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

import { useEffect, useState } from "preact/hooks";

/**
 * Whether a component has been on show for a while: false at first, true
 * once the delay ran out. What only a slow load should show - a spinner -
 * waits on it, so a quick one never flashes it. A remount starts over.
 *
 * @param delayMs How long to wait.
 *
 * @returns True once the delay ran out.
 */
export const useDelayedFlag = (delayMs: number): boolean => {
    const [on, setOn] = useState(false);
    useEffect(() => {
        const timer = setTimeout(() => { setOn(true); }, delayMs);

        return () => { clearTimeout(timer); };
    }, [delayMs]);

    return on;
};
