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

/** Whether a feature is on, off, or not told by the server. */
export type FeatureState = "on" | "off" | "n/a";

/** One of the server's features, as Workbench's Available Server Features. */
export interface IInstanceFeature {
    name: string;
    state: FeatureState;
    /** What else to say of it: a policy, the plugins that provide it. */
    detail?: string;
}

/** One of the server's directories or log files. */
export interface IInstanceDirectory {
    name: string;
    /** Where it is; none where the server does not say. */
    path?: string;
    /** For a log: whether it is written. */
    state?: FeatureState;
}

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
    /** Available Server Features. */
    features: IInstanceFeature[];
    /** Server Directories. */
    directories: IInstanceDirectory[];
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
    // Available Server Features.
    "performance_schema",
    "thread_handling",
    "have_ssl",
    "rpl_semi_sync_master_enabled",
    "rpl_semi_sync_slave_enabled",
    "server_audit_logging",
    "wsrep_on",
    "log_bin",
    "innodb_encrypt_tables",
    "query_cache_type",
    "query_cache_size",
    "event_scheduler",
    // Server Directories.
    "basedir",
    "datadir",
    "plugin_dir",
    "tmpdir",
    "log_error",
    "log_output",
    "general_log",
    "general_log_file",
    "slow_query_log",
    "slow_query_log_file",
] as const;

/** The plugins that check passwords: Password Validation. */
const PASSWORD_PLUGINS = ["simple_password_check", "cracklib_password_check",
    "password_reuse_check"] as const;

/** MariaDB's storage engines of its own that come as plugins. */
const ENGINE_PLUGINS = ["Columnstore", "SPIDER", "S3", "CONNECT"] as const;

/**
 * The plugins whose state the features are read from, as
 * `information_schema.PLUGINS` names them; `variablesOf` gives each as
 * `plugin:<name in lower case>`, its value the plugin's status.
 */
export const INFO_PLUGINS = [
    "pam",
    "server_audit",
    ...PASSWORD_PLUGINS,
    ...ENGINE_PLUGINS,
] as const;

/** The prefix `INFO_SQL` puts on a plugin's name. */
export const PLUGIN_PREFIX = "plugin:";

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
 * @param variables The global variables, by `variablesOf`.
 * @param name A plugin's name.
 *
 * @returns Whether it is loaded and active.
 */
const pluginActive = (
    variables: Readonly<Record<string, string>>,
    name: string,
): boolean => {
    return variables[PLUGIN_PREFIX + name.toLowerCase()] === "ACTIVE";
};

/**
 * @param value A variable's value; none where the server has no such
 *              variable.
 * @param on Whether that value means on.
 *
 * @returns The state: `n/a` where the server has no such variable.
 */
const stateOf = (
    value: string | undefined,
    on: (value: string) => boolean = (text) => { return text === "ON"; },
): FeatureState => {
    return value === undefined ? "n/a" : on(value.toUpperCase()) ? "on" : "off";
};

/**
 * @param on Whether it is on.
 *
 * @returns The state.
 */
const onOff = (on: boolean): FeatureState => {
    return on ? "on" : "off";
};

/**
 * Workbench's Available Server Features, as MariaDB has them: its own
 * plugins and variables in place of MySQL's (no memcached, firewall or
 * validate_password; Galera, encryption, the query cache and the storage
 * engines of its own instead).
 *
 * @param variables The global variables and plugins, by `variablesOf`.
 *
 * @returns The features, in Workbench's order.
 */
export const featuresOf = (
    variables: Readonly<Record<string, string>>,
): IInstanceFeature[] => {
    const semisync = [variables.rpl_semi_sync_master_enabled,
        variables.rpl_semi_sync_slave_enabled];
    const passwordPlugins = PASSWORD_PLUGINS.filter((name) => {
        return pluginActive(variables, name);
    });
    const encryption = variables.innodb_encrypt_tables;
    const engines = ENGINE_PLUGINS
        .filter((name) => { return pluginActive(variables, name); });

    return [
        { name: "Performance Schema",
            state: stateOf(variables.performance_schema) },
        { name: "Thread Pool", state: stateOf(variables.thread_handling,
            (value) => { return value === "POOL-OF-THREADS"; }) },
        { name: "Semisync Replication",
            state: semisync.every((value) => { return value === undefined; })
                ? "n/a"
                : onOff(semisync.some((value) => { return value === "ON"; })) },
        { name: "SSL Availability", state: stateOf(variables.have_ssl,
            (value) => { return value === "YES"; }) },
        { name: "PAM Authentication", state: onOff(pluginActive(variables,
            "pam")) },
        { name: "Password Validation", state: onOff(passwordPlugins.length > 0),
            detail: passwordPlugins.length > 0
                ? passwordPlugins.join(", ") : undefined },
        { name: "Audit Log", state: onOff(pluginActive(variables,
            "server_audit") && variables.server_audit_logging === "ON") },
        { name: "Galera Cluster", state: stateOf(variables.wsrep_on) },
        { name: "Binary Log", state: stateOf(variables.log_bin) },
        { name: "Data-at-Rest Encryption", state: stateOf(encryption,
            (value) => { return value !== "OFF"; }),
        detail: encryption !== undefined && encryption !== "OFF"
            ? `(Tables: ${encryption})` : undefined },
        { name: "Query Cache", state: variables.query_cache_type === undefined
            ? "n/a"
            : onOff(variables.query_cache_type !== "OFF"
                && Number(variables.query_cache_size ?? 0) > 0) },
        { name: "Event Scheduler", state: stateOf(variables.event_scheduler) },
        { name: "Storage Engines", state: onOff(engines.length > 0),
            detail: engines.length > 0 ? engines.join(", ")
                // The engines by their product names.
                : "(ColumnStore, Spider, S3, CONNECT)" },
    ];
};

/**
 * @param path A path the server names.
 * @param datadir The data directory, which a relative log file's path is
 *                relative to.
 *
 * @returns The path, made whole.
 */
const underDatadir = (path: string, datadir: string | undefined): string => {
    return datadir === undefined || /^([/\\]|[A-Za-z]:)/.test(path)
        ? path : `${datadir.replace(/[/\\]$/, "")}/${
            path.replace(/^\.[/\\]/, "")}`;
};

/**
 * @param variables The global variables, by `variablesOf`.
 * @param log A query log's variable: `general_log` or `slow_query_log`.
 *
 * @returns The log as a directory row: whether it is written, and where.
 */
const queryLog = (
    variables: Readonly<Record<string, string>>,
    log: "general_log" | "slow_query_log",
): Omit<IInstanceDirectory, "name"> => {
    const output = (variables.log_output ?? "FILE").toUpperCase();
    const file = given(variables[`${log}_file`]);

    return {
        state: variables[log] === undefined ? "n/a"
            : onOff(variables[log] === "ON" && !output.includes("NONE")),
        path: output.includes("FILE")
            ? file === undefined ? undefined
                : underDatadir(file, given(variables.datadir))
            : "[Stored in database]",
    };
};

/**
 * @param variables The global variables, by `variablesOf`.
 *
 * @returns Workbench's Server Directories.
 */
export const directoriesOf = (
    variables: Readonly<Record<string, string>>,
): IInstanceDirectory[] => {
    const datadir = given(variables.datadir);
    const errorLog = given(variables.log_error);

    return [
        { name: "Base Directory", path: given(variables.basedir) },
        { name: "Data Directory", path: datadir },
        { name: "Plugins Directory", path: given(variables.plugin_dir) },
        { name: "Tmp Directory", path: given(variables.tmpdir) },
        // Empty: the server writes its errors to standard error.
        { name: "Error Log", state: variables.log_error === undefined
            ? "n/a" : "on",
        path: errorLog === undefined ? "[Standard error]"
            : underDatadir(errorLog, datadir) },
        { name: "General Log", ...queryLog(variables, "general_log") },
        { name: "Slow Query Log", ...queryLog(variables, "slow_query_log") },
    ];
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
        features: featuresOf(variables),
        directories: directoriesOf(variables),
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

/**
 * One account of the server, as `mysql.user` lists it: a user, at the
 * host it may connect from, or a role, which has no host of its own.
 */
export interface IUserAccount {
    user: string;
    host: string;
    role: boolean;
}

/**
 * @param rows Rows of `user`, `host` and `role`, as `USERS_SQL` names them.
 *
 * @returns The accounts, in their order.
 */
export const accountsOf = (
    rows: ReadonlyArray<Record<string, unknown>>,
): IUserAccount[] => {
    return rows.map(({ user, host, role }) => {
        return { user: String(user ?? ""), host: String(host ?? ""),
            role: Number(role) === 1 };
    });
};

/**
 * @param info What was read of the server.
 *
 * @returns Whether it is MariaDB, as its version says (`11.8.2-MariaDB`):
 *          MySQL's `mysql.user` tells roles apart otherwise.
 */
export const isMariaDb = (info: IInstanceInfo): boolean => {
    return /mariadb/iu.test(`${info.version ?? ""} ${info.versionComment ?? ""}`);
};

/**
 * @param account An account.
 *
 * @returns How it is written: `user@host`; a role without a host (as
 *          MariaDB keeps them) by its name alone, a MySQL role, which has
 *          one, with it.
 */
export const accountName = (account: IUserAccount): string => {
    return account.role && account.host === ""
        ? account.user : `${account.user}@${account.host}`;
};
