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
 * What the Database Instance page shows of a server, and turning what the
 * server answers into it. Pure; shared by the webview and the host.
 */

/** What the page's header says of the server, as read once on open. */
export interface IInstanceInfo {
    hostname?: string;
    socket?: string;
    port?: string;
    version?: string;
    /** `version_comment`: the distribution, `mariadb.org binary distribution`. */
    versionComment?: string;
    /** `version_compile_os`. */
    compileOs?: string;
    /** `version_compile_machine`. */
    compileMachine?: string;
    /** The server's `Uptime`, in seconds, when it was read. */
    uptime?: number;
    /** When it was read, in milliseconds since the epoch. */
    readAt: number;
}

/** The global variables the header is read from. */
export const INFO_VARIABLES = [
    "hostname",
    "socket",
    "port",
    "version",
    "version_comment",
    "version_compile_os",
    "version_compile_machine",
] as const;

/** The global status variables the header is read from. */
export const INFO_STATUS = ["Uptime"] as const;

/**
 * @param rows Rows of a variable's name and value, as `Variable_name` and
 *             `Value` (`SHOW VARIABLES`' own names).
 *
 * @returns Each value by its variable's name, lower case.
 */
export const variablesOf = (
    rows: ReadonlyArray<Record<string, unknown>>,
): Record<string, string> => {
    const variables: Record<string, string> = {};
    for (const { Variable_name: name, Value: value } of rows) {
        if (typeof name === "string" && value !== undefined
            && value !== null) {
            variables[name.toLowerCase()] = String(value);
        }
    }

    return variables;
};

/**
 * @param value A variable's value.
 *
 * @returns It, or nothing where it is empty.
 */
const given = (value: string | undefined): string | undefined => {
    return value === undefined || value.trim() === "" ? undefined : value;
};

/**
 * @param variables The global variables and status, by `variablesOf`.
 * @param readAt When they were read.
 *
 * @returns What the header shows.
 */
export const instanceInfoOf = (
    variables: Readonly<Record<string, string>>,
    readAt: number,
): IInstanceInfo => {
    const uptime = Number(variables.uptime ?? Number.NaN);

    return {
        hostname: given(variables.hostname),
        socket: given(variables.socket),
        port: given(variables.port),
        version: given(variables.version),
        versionComment: given(variables.version_comment),
        compileOs: given(variables.version_compile_os),
        compileMachine: given(variables.version_compile_machine),
        uptime: Number.isFinite(uptime) ? uptime : undefined,
        readAt,
    };
};

/**
 * @param seconds A duration.
 *
 * @returns It in its two largest units: `45s`, `12m 5s`, `3h 4m`,
 *          `2d 3h`.
 */
export const formatDuration = (seconds: number): string => {
    const whole = Math.max(0, Math.floor(seconds));
    const units: Array<[string, number]> = [
        ["d", Math.floor(whole / 86400)],
        ["h", Math.floor(whole / 3600) % 24],
        ["m", Math.floor(whole / 60) % 60],
        ["s", whole % 60],
    ];
    const first = units.findIndex(([, value]) => { return value > 0; });
    if (first === -1) {
        return "0s";
    }

    return units.slice(first, first + 2)
        .filter(([, value], index) => { return index === 0 || value > 0; })
        .map(([unit, value]) => { return `${String(value)}${unit}`; })
        .join(" ");
};

/**
 * @param info What was read.
 *
 * @returns When the server started, where its uptime was read.
 */
export const runningSince = (info: IInstanceInfo): Date | undefined => {
    return info.uptime === undefined
        ? undefined : new Date(info.readAt - info.uptime * 1000);
};
