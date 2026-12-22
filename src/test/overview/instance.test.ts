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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    listBatch,
    type IInstanceCatalog,
} from "../../overview/instance/instanceCatalog.js";
import { InstanceMonitors } from "../../overview/instance/instanceMonitor.js";
import {
    InstancePageController,
    type IInstancePageServices,
} from "../../overview/instance/instancePageController.js";
import {
    accountName,
    accountsOf,
    isMariaDb,
    directoriesOf,
    featuresOf,
    formatDuration,
    instanceInfoOf,
    runningSince,
    variablesOf,
    type IInstanceInfo,
} from "../../overview/instance/instanceModel.js";
import {
    pointsWithin,
    STATUS_INTERVAL,
    STATUS_WINDOW,
    statusPointOf,
    isPrivilegeError,
    statusSampleOf,
    type IStatusSample,
} from "../../overview/instance/instanceStatus.js";
import type { InstanceHostMessage }
    from "../../overview/instance/instanceProtocol.js";
import {
    INFO_SQL,
    SqlInstanceReader,
    STATUS_SQL,
    usersSql,
    type IInstanceReader,
} from "../../overview/instance/instanceReader.js";
import type {
    IInstancePageRef,
    IOverviewConnectionRef,
} from "../../overview/overviewProtocol.js";

const CONNECTION: IOverviewConnectionRef = {
    uri: "mariadb://dba@localhost:3311",
    kind: "gui",
};

const PAGE: IInstancePageRef = { kind: "instance", connection: CONNECTION };

/** A catalog the tests of the header and the live status never ask. */
const NO_CATALOG: IInstanceCatalog = {
    listSchemas: () => { return Promise.resolve([]); },
    listObjects: () => { return Promise.resolve([]); },
    showObject: () => { /* Not clicked. */ },
    objectAction: () => { /* Not clicked. */ },
    editSchema: () => { /* Not clicked. */ },
    onDidChangeSchemas: () => { return { dispose: () => { /* None. */ } }; },
    pageSizes: { schemas: () => { return 10; }, objects: () => { return 10; },
        accounts: () => { return 10; } },
};

const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 5; turn += 1) {
        await Promise.resolve();
    }
};

/**
 * @param readAt When it was read.
 *
 * @returns What a server that says nothing gives.
 */
const bareInfo = (readAt: number): IInstanceInfo => {
    return instanceInfoOf({}, readAt);
};

describe("The Database Instance page's model", () => {
    it("reads variables' rows by name, in lower case", () => {
        expect(variablesOf([
            { Variable_name: "VERSION", Value: "11.8.2-MariaDB" },
            { Variable_name: "PORT", Value: 3311 },
            { Variable_name: "SOCKET", Value: null },
            { something: "else" },
        ])).toEqual({ version: "11.8.2-MariaDB", port: "3311" });
    });

    it("makes the header's info, leaving out what is empty", () => {
        expect(instanceInfoOf(
            { hostname: "db1", socket: "", version: "11.8.2-MariaDB",
                version_comment: "MariaDB Server", uptime: "3720" },
            1000,
        )).toMatchObject({
            hostname: "db1",
            socket: undefined,
            version: "11.8.2-MariaDB",
            versionComment: "MariaDB Server",
            uptime: 3720,
            readAt: 1000,
        });
        expect(instanceInfoOf({ uptime: "soon" }, 5).uptime).toBeUndefined();
    });

    it("works out when the server started", () => {
        const info: IInstanceInfo = { ...bareInfo(120000), uptime: 60 };

        expect(runningSince(info)?.getTime()).toBe(60000);
        expect(runningSince(bareInfo(1))).toBeUndefined();
    });

    it("maps the server's features to MariaDB's", () => {
        const states = (variables: Record<string, string>): string[] => {
            return featuresOf(variables).map((feature) => {
                return `${feature.name}: ${feature.state}${
                    feature.detail === undefined ? "" : ` ${feature.detail}`}`;
            });
        };

        expect(states({
            performance_schema: "ON",
            thread_handling: "pool-of-threads",
            rpl_semi_sync_master_enabled: "OFF",
            rpl_semi_sync_slave_enabled: "ON",
            have_ssl: "DISABLED",
            "plugin:pam": "ACTIVE",
            "plugin:simple_password_check": "ACTIVE",
            "plugin:cracklib_password_check": "INACTIVE",
            "plugin:server_audit": "ACTIVE",
            server_audit_logging: "ON",
            log_bin: "ON",
            innodb_encrypt_tables: "FORCE",
            query_cache_type: "ON",
            query_cache_size: "0",
            event_scheduler: "DISABLED",
            "plugin:spider": "ACTIVE",
            "plugin:s3": "ACTIVE",
        })).toEqual([
            "Performance Schema: on",
            "Thread Pool: on",
            "Semisync Replication: on",
            "SSL Availability: off",
            "PAM Authentication: on",
            "Password Validation: on simple_password_check",
            "Audit Log: on",
            "Galera Cluster: n/a",
            "Binary Log: on",
            "Data-at-Rest Encryption: on (Tables: FORCE)",
            "Query Cache: off",
            "Event Scheduler: off",
            "Storage Engines: on SPIDER, S3",
        ]);
        expect(states({ wsrep_on: "OFF", "plugin:server_audit": "ACTIVE",
            server_audit_logging: "OFF" })).toEqual([
            "Performance Schema: n/a",
            "Thread Pool: n/a",
            "Semisync Replication: n/a",
            "SSL Availability: n/a",
            "PAM Authentication: off",
            "Password Validation: off",
            "Audit Log: off",
            "Galera Cluster: off",
            "Binary Log: n/a",
            "Data-at-Rest Encryption: n/a",
            "Query Cache: n/a",
            "Event Scheduler: n/a",
            "Storage Engines: off (ColumnStore, Spider, S3, CONNECT)",
        ]);
    });

    it("lists the directories, log files under the data directory", () => {
        expect(directoriesOf({
            basedir: "/opt/mariadb",
            datadir: "/var/lib/mysql/",
            plugin_dir: "/opt/mariadb/lib/plugin/",
            tmpdir: "/tmp",
            log_error: "error.log",
            log_output: "FILE,TABLE",
            general_log: "OFF",
            general_log_file: "host.log",
            slow_query_log: "ON",
            slow_query_log_file: "/var/log/slow.log",
        })).toEqual([
            { name: "Base Directory", path: "/opt/mariadb" },
            { name: "Data Directory", path: "/var/lib/mysql/" },
            { name: "Plugins Directory", path: "/opt/mariadb/lib/plugin/" },
            { name: "Tmp Directory", path: "/tmp" },
            { name: "Error Log", state: "on",
                path: "/var/lib/mysql/error.log" },
            { name: "General Log", state: "off",
                path: "/var/lib/mysql/host.log" },
            { name: "Slow Query Log", state: "on",
                path: "/var/log/slow.log" },
        ]);
        expect(directoriesOf({ log_error: "", log_output: "TABLE",
            general_log: "ON" }).slice(4)).toEqual([
            { name: "Error Log", state: "on", path: "[Standard error]" },
            { name: "General Log", state: "on",
                path: "[Stored in database]" },
            { name: "Slow Query Log", state: "n/a",
                path: "[Stored in database]" },
        ]);
    });

    it("says a duration in its two largest units", () => {
        expect(formatDuration(0)).toBe("0s");
        expect(formatDuration(45)).toBe("45s");
        expect(formatDuration(725)).toBe("12m 5s");
        expect(formatDuration(3720)).toBe("1h 2m");
        expect(formatDuration(3600)).toBe("1h");
        expect(formatDuration(2 * 86400 + 3 * 3600 + 59)).toBe("2d 3h");
    });
});

describe("SqlInstanceReader", () => {
    it("reads the variables and status it shows in one statement",
        async () => {
            const statements: string[] = [];
            const reader = new SqlInstanceReader((connection, sql) => {
                expect(connection).toBe(CONNECTION);
                statements.push(sql);

                return Promise.resolve([
                    { Variable_name: "VERSION", Value: "11.8.2-MariaDB" },
                    { Variable_name: "UPTIME", Value: "10" },
                ]);
            }, () => { return 42; });

            expect(await reader.readInfo(CONNECTION)).toMatchObject({
                version: "11.8.2-MariaDB",
                uptime: 10,
                readAt: 42,
            });
            expect(statements).toEqual([INFO_SQL]);
            expect(INFO_SQL).toMatch(/^SELECT VARIABLE_NAME AS Variable_name, VARIABLE_VALUE AS Value FROM information_schema\.GLOBAL_VARIABLES WHERE VARIABLE_NAME IN \('hostname', .*\) UNION ALL SELECT VARIABLE_NAME, VARIABLE_VALUE FROM information_schema\.GLOBAL_STATUS WHERE VARIABLE_NAME IN \('Uptime'\) UNION ALL SELECT CONCAT\('plugin:', PLUGIN_NAME\), PLUGIN_STATUS FROM information_schema\.PLUGINS WHERE PLUGIN_NAME IN \('pam', .*'CONNECT'\)$/u);
        });

    it("reads the live status in one statement", async () => {
        const reader = new SqlInstanceReader((_connection, sql) => {
            expect(sql).toBe(STATUS_SQL);

            return Promise.resolve([
                { Variable_name: "THREADS_CONNECTED", Value: "3" },
                { Variable_name: "MEMORY_USED", Value: "" },
            ]);
        }, () => { return 7; });

        expect(await reader.readStatus(CONNECTION)).toEqual({ at: 7,
            values: { threads_connected: 3 } });
        expect(STATUS_SQL).toMatch(/FROM information_schema\.GLOBAL_STATUS WHERE VARIABLE_NAME IN \('Uptime', 'Threads_connected', .*'Innodb_checkpoint_max_age'\)$/u);
    });
});

describe("The user accounts", () => {
    it("lists users before roles from mysql.user, a batch at a time", () => {
        expect(usersSql({ limit: 21, offset: 40, namePrefix: "" }, true)).toBe(
            "SELECT User AS user, Host AS host, is_role = 'Y' AS role "
            + "FROM mysql.user ORDER BY role, User, Host LIMIT 21 OFFSET 40");
    });

    it("filters by the start of the users' names, whatever its case", () => {
        expect(usersSql({ limit: 3, offset: 0, namePrefix: "Ap_p%'" }, true))
            .toContain("WHERE LOWER(User) LIKE LOWER('Ap!_p!%''%') "
                + "ESCAPE '!' ORDER BY");
    });

    it("tells a MySQL role by its locked, expired account", () => {
        expect(usersSql({ limit: 3, offset: 0, namePrefix: "" }, false))
            .toContain("SELECT User AS user, Host AS host, (account_locked "
                + "= 'Y' AND password_expired = 'Y' AND authentication_string "
                + "= '') AS role FROM mysql.user");
    });

    it("turns rows into accounts, a role by its name alone", () => {
        const accounts = accountsOf([
            { user: "root", host: "localhost", role: 0 },
            { user: "dba", host: "%", role: "0" },
            { user: "readers", host: "", role: 1 },
            { user: "writers", host: "%", role: 1 },
        ]);

        expect(accounts).toEqual([
            { user: "root", host: "localhost", role: false },
            { user: "dba", host: "%", role: false },
            { user: "readers", host: "", role: true },
            { user: "writers", host: "%", role: true },
        ]);
        // A MySQL role has a host, which tells same-named roles apart.
        expect(accounts.map(accountName)).toEqual(
            ["root@localhost", "dba@%", "readers", "writers@%"]);
    });

    it("lists the accounts with the statement for the server's vendor",
        async () => {
            const statements: string[] = [];
            const reader = new SqlInstanceReader((_connection, sql) => {
                statements.push(sql);

                return Promise.resolve([{ user: "app", host: "%", role: 0 }]);
            });
            const options = { limit: 3, offset: 0, namePrefix: "" };

            expect(await reader.listAccounts(CONNECTION, options, false))
                .toEqual([{ user: "app", host: "%", role: false }]);
            await reader.listAccounts(CONNECTION, options, true);
            expect(statements).toEqual([usersSql(options, false),
                usersSql(options, true)]);
        });

    it("tells MariaDB by its version", () => {
        expect(isMariaDb({ ...bareInfo(0), version: "11.8.2-MariaDB" }))
            .toBe(true);
        expect(isMariaDb({ ...bareInfo(0), version: "8.4.0",
            versionComment: "MySQL Community Server - GPL" })).toBe(false);
    });
});

describe("The live status", () => {
    const sample = (at: number, values: Record<string, number>,
    ): IStatusSample => {
        return { at, values };
    };

    it("tells a missing privilege from a server not reached", () => {
        expect(isPrivilegeError("(1227) Access denied; you need (at least "
            + "one of) the PROCESS privilege(s) for this operation"))
            .toBe(true);
        expect(isPrivilegeError("(1142) SELECT command denied to user "
            + "'mcp'@'localhost' for table `mysql`.`user`")).toBe(true);
        expect(isPrivilegeError("(2003) Can't connect to server on "
            + "'127.0.0.1' (111)")).toBe(false);
        // A login refused is not reaching the server.
        expect(isPrivilegeError("(1045) Access denied for user "
            + "'x'@'localhost' (using password: YES)")).toBe(false);
        // As older shells write them
        expect(isPrivilegeError("MySQL Error (1227): Access denied; you "
            + "need (at least one of) the PROCESS privilege(s) for this "
            + "operation")).toBe(true);
    });

    it("keeps only the numbers a sample has", () => {
        expect(statusSampleOf({ uptime: "5", version: "x", empty: " " }, 1))
            .toEqual({ at: 1, values: { uptime: 5 } });
    });

    it("turns counters into rates, the poll's own left out", () => {
        const first = sample(0, { uptime: 100, bytes_sent: 1000,
            com_select: 10, questions: 20, threads_running: 3,
            com_insert: 4, com_update_multi: 2,
            innodb_buffer_pool_reads: 100, table_open_cache_hits: 7,
            threads_connected: 4, innodb_buffer_pool_pages_free: 25,
            innodb_buffer_pool_pages_total: 100 });
        const second = sample(2000, { uptime: 102, bytes_sent: 3000,
            com_select: 15, questions: 21, threads_running: 1,
            com_insert: 8, com_update_multi: 4,
            innodb_buffer_pool_reads: 110 });

        expect(statusPointOf(first)).toEqual({
            at: 0,
            connected: 4,
            running: 2,
            bufferPool: 75,
            poolReads: 100,
            cacheHits: 7,
        });
        expect(statusPointOf(second, first)).toEqual({
            at: 2000,
            running: 0,
            sent: 1000,
            selects: 2,
            dml: 3,
            questions: 0,
            diskReads: 5,
            poolReads: 110,
        });
    });

    it("makes no rate across a gap or a restart", () => {
        const first = sample(0, { uptime: 100, bytes_sent: 1000 });

        expect(statusPointOf(sample(60000, { uptime: 160, bytes_sent: 2000 }),
            first).sent).toBeUndefined();
        expect(statusPointOf(sample(3000, { uptime: 2, bytes_sent: 2000 }),
            first).sent).toBeUndefined();
    });

    it("keeps the window and the point just before it", () => {
        const points = [{ at: 0 }, { at: 1000 }, { at: STATUS_WINDOW + 500 },
            { at: STATUS_WINDOW + 2000 }];

        expect(pointsWithin(points, STATUS_WINDOW + 2000)).toEqual(
            points.slice(1));
        expect(pointsWithin(points.slice(0, 2), 10 * STATUS_WINDOW)).toEqual(
            [{ at: 1000 }]);
    });
});

/**
 * @param readInfo How the header is read.
 * @param readStatus How the live status is read.
 *
 * @returns A reader over them.
 */
const readerOf = (
    readInfo: IInstanceReader["readInfo"],
    readStatus: IInstanceReader["readStatus"] = () => {
        return Promise.resolve({ at: Date.now(), values: {} });
    },
    listAccounts: IInstanceReader["listAccounts"] = () => {
        return Promise.resolve([]);
    },
): IInstanceReader => {
    return { readInfo, readStatus, listAccounts };
};

describe("InstanceMonitors", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    /**
     * @returns Monitors over a server whose connections count up, each
     *          read, and how many reads there were.
     */
    const counting = (): { monitors: InstanceMonitors; reads(): number } => {
        let reads = 0;
        const monitors = new InstanceMonitors(readerOf(
            () => { return Promise.resolve(bareInfo(0)); },
            () => {
                reads += 1;

                return Promise.resolve({ at: Date.now(),
                    values: { threads_connected: reads } });
            },
        ));

        return { monitors, reads: () => { return reads; } };
    };

    it("polls while any tab holds it, watched or not", async () => {
        const { monitors, reads } = counting();
        const monitor = monitors.of(CONNECTION);
        const changes: string[][] = [];
        monitors.onDidChange(() => {
            changes.push(monitors.polling.map((ref) => { return ref.uri; }));
        });
        const overview = {};
        const movedOut = {};
        const seen: number[] = [];
        const watch = monitor.watch({
            point: (point) => { seen.push(point.connected ?? -1); },
            failed: () => { /* none */ },
            stopped: () => { /* none */ },
            denied: () => { /* none */ },
        });

        monitor.hold(overview);
        monitor.hold(movedOut);
        await settle();
        await vi.advanceTimersByTimeAsync(STATUS_INTERVAL);
        watch.dispose();
        // Not watched: still polled, for the tabs.
        await vi.advanceTimersByTimeAsync(STATUS_INTERVAL);
        expect(seen).toEqual([1, 2]);
        expect(reads()).toBe(3);

        monitors.release(overview);
        await vi.advanceTimersByTimeAsync(STATUS_INTERVAL);
        expect(reads()).toBe(4);
        monitors.release(movedOut);
        await vi.advanceTimersByTimeAsync(5 * STATUS_INTERVAL);
        expect(reads()).toBe(4);
        expect(changes).toEqual([[CONNECTION.uri], []]);
        // Its points are kept for the page shown again.
        expect(monitor.points.map((point) => {
            return point.connected;
        })).toEqual([1, 2, 3, 4]);
        monitors.dispose();
    });

    it("stops for every tab, telling the watchers", async () => {
        const { monitors, reads } = counting();
        const monitor = monitors.of(CONNECTION);
        const told: string[] = [];
        monitor.watch({
            point: () => { told.push("point"); },
            failed: () => { /* none */ },
            stopped: () => { told.push("stopped"); },
            denied: () => { /* none */ },
        });

        monitor.hold({});
        monitor.hold({});
        await settle();
        monitor.stop();
        await vi.advanceTimersByTimeAsync(5 * STATUS_INTERVAL);

        expect(told).toEqual(["point", "stopped"]);
        expect(reads()).toBe(1);
        expect(monitors.polling).toEqual([]);
        monitors.dispose();
    });

    it("tells no watcher of a read that ends after a stop", async () => {
        let finish: (() => void) | undefined;
        const monitors = new InstanceMonitors(readerOf(
            () => { return Promise.resolve(bareInfo(0)); },
            () => {
                return new Promise((resolve) => {
                    finish = () => {
                        resolve({ at: Date.now(), values: {} });
                    };
                });
            },
        ));
        const monitor = monitors.of(CONNECTION);
        const told: string[] = [];
        monitor.watch({
            point: () => { told.push("point"); },
            failed: () => { told.push("failed"); },
            stopped: () => { told.push("stopped"); },
            denied: () => { /* none */ },
        });

        monitor.hold({});
        monitor.stop();
        finish?.();
        await settle();

        expect(told).toEqual(["stopped"]);
        monitors.dispose();
    });

    it("stops a connection no longer listed", async () => {
        const { monitors, reads } = counting();
        monitors.of(CONNECTION).hold({});
        await settle();

        monitors.retain(new Set([`${CONNECTION.kind}:${CONNECTION.uri}`]));
        await vi.advanceTimersByTimeAsync(STATUS_INTERVAL);
        expect(reads()).toBe(2);
        monitors.retain(new Set());
        await vi.advanceTimersByTimeAsync(5 * STATUS_INTERVAL);

        expect(reads()).toBe(2);
        expect(monitors.polling).toEqual([]);
        monitors.dispose();
    });

    it("keeps every tab through a failed read, polled again once reached",
        async () => {
            let up = false;
            let reads = 0;
            const monitors = new InstanceMonitors(readerOf(
                () => { return Promise.resolve(bareInfo(0)); },
                () => {
                    reads += 1;

                    return up ? Promise.resolve({ at: Date.now(), values: {} })
                        : Promise.reject(new Error("gone"));
                },
            ));
            const monitor = monitors.of(CONNECTION);
            const overview = {};
            const movedOut = {};

            monitor.hold(overview);
            monitor.hold(movedOut);
            await settle();
            expect(monitors.polling).toEqual([]);
            expect(reads).toBe(1);

            // Connect in the moved out tab reached the server.
            up = true;
            monitor.reached();
            await settle();
            expect(reads).toBe(2);
            // The overview's tab still holds it: closing the other one
            // does not stop the poll.
            monitors.release(movedOut);
            await vi.advanceTimersByTimeAsync(STATUS_INTERVAL);
            expect(reads).toBe(3);
            expect(monitors.polling).toEqual([CONNECTION]);
            monitors.dispose();
        });

    it("tells the watchers of a pause while it was not polled",
        async () => {
            const { monitors, reads } = counting();
            const monitor = monitors.of(CONNECTION);
            const told: string[] = [];
            monitor.watch({
                point: () => { told.push("point"); },
                failed: () => { told.push("failed"); },
                stopped: () => { told.push("stopped"); },
                denied: () => { told.push("denied"); },
            });

            // Paused before the page reached the server: the page shows
            // the pause, and reaching it does not poll.
            monitor.stop();
            monitor.stop();
            monitor.hold({});
            monitor.reached();
            await vi.advanceTimersByTimeAsync(3 * STATUS_INTERVAL);

            expect(told).toEqual(["stopped"]);
            expect(reads()).toBe(0);
            monitors.dispose();
        });

    it("tells the watchers why a read failed", async () => {
        const monitors = new InstanceMonitors(readerOf(
            () => { return Promise.resolve(bareInfo(0)); },
            () => { return Promise.reject(new Error("gone")); },
        ));
        const monitor = monitors.of(CONNECTION);
        const failures: string[] = [];
        monitor.watch({
            point: () => { /* none */ },
            failed: (message) => { failures.push(message); },
            stopped: () => { /* none */ },
            denied: () => { /* none */ },
        });

        monitor.hold({});
        await settle();
        // Not reachable: the poll stops, and asks no more.
        await vi.advanceTimersByTimeAsync(5 * STATUS_INTERVAL);
        expect(monitors.polling).toEqual([]);
        expect(monitor.paused).toBe(false);
        monitors.dispose();

        expect(failures).toEqual(["gone"]);
    });
});

describe("InstancePageController", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    const HOLDER = {};

    const controllerOver = (reader: IInstanceReader): {
        controller: InstancePageController;
        monitors: InstanceMonitors;
        posted: InstanceHostMessage[];
        info(): InstanceHostMessage[];
        logs: string[];
    } => {
        const posted: InstanceHostMessage[] = [];
        const logs: string[] = [];
        const monitors = new InstanceMonitors(reader);
        const services: IInstancePageServices = {
            reader,
            monitors,
            catalog: NO_CATALOG,
            log: (message) => { logs.push(message); },
        };
        const controller = new InstancePageController(PAGE, services,
            (message) => { posted.push(message); }, HOLDER);

        return {
            controller,
            monitors,
            posted,
            // The header's messages only.
            info: () => {
                return posted.filter((message) => {
                    return message.type.startsWith("instance");
                });
            },
            logs,
        };
    };

    afterEach(() => {
        // Nothing polls on past a test.
        vi.clearAllTimers();
    });

    it("reads the server once started", async () => {
        const { controller, info } = controllerOver(readerOf(
            () => { return Promise.resolve(bareInfo(1)); }));

        controller.start();
        await settle();

        expect(info()).toEqual([{ type: "instanceInfo",
            info: bareInfo(1) }]);
    });

    it("says why it could not, and reads again on a retry", async () => {
        let fail = true;
        const { controller, info, logs } = controllerOver(readerOf(() => {
            return fail ? Promise.reject(new Error("Access denied"))
                : Promise.resolve(bareInfo(2));
        }));

        controller.start();
        await settle();
        fail = false;
        await controller.onMessage({ type: "retry" });

        expect(info()).toEqual([
            { type: "instanceFailed", message: "Access denied" },
            { type: "instanceInfo", info: bareInfo(2) },
        ]);
        expect(logs).toEqual(["The Database Instance page could not read "
            + "'mariadb://dba@localhost:3311': Access denied"]);
    });

    it("sends nothing once disposed, nor for a read overtaken", async () => {
        const reads: Array<(info: IInstanceInfo) => void> = [];
        const { controller, posted, info } = controllerOver(readerOf(() => {
            return new Promise((resolve) => { reads.push(resolve); });
        }));

        controller.start();
        void controller.onMessage({ type: "retry" });
        reads[0]!(bareInfo(1));
        reads[1]!(bareInfo(2));
        await settle();
        expect(info()).toEqual([{ type: "instanceInfo",
            info: bareInfo(2) }]);

        void controller.onMessage({ type: "retry" });
        controller.dispose();
        const sent = posted.length;
        reads[2]!(bareInfo(3));
        await vi.advanceTimersByTimeAsync(2 * STATUS_INTERVAL);
        expect(posted).toHaveLength(sent);
    });

    it("starts the live status for its tab, which outlives the page",
        async () => {
            let reads = 0;
            const { controller, monitors, posted } = controllerOver(readerOf(
                () => { return Promise.resolve(bareInfo(1)); },
                () => {
                    reads += 1;

                    return Promise.resolve({ at: reads * 1000,
                        values: { threads_connected: reads } });
                },
            ));
            const status = (): InstanceHostMessage[] => {
                return posted.filter((message) => {
                    return message.type.startsWith("status");
                });
            };

            controller.start();
            await settle();
            expect(status()).toEqual([
                { type: "statusHistory", points: [] },
                { type: "statusPoint", point: { at: 1000, connected: 1 } },
            ]);

            // The page closed: the tab still keeps it polled.
            controller.dispose();
            await vi.advanceTimersByTimeAsync(STATUS_INTERVAL);
            expect(reads).toBe(2);
            expect(status()).toHaveLength(2);

            monitors.release(HOLDER);
            await vi.advanceTimersByTimeAsync(5 * STATUS_INTERVAL);
            expect(reads).toBe(2);
        });

    it("pauses the poll, says so, and resumes it on asking", async () => {
        let reads = 0;
        const { controller, monitors, posted } = controllerOver(readerOf(
            () => { return Promise.resolve(bareInfo(1)); },
            () => {
                reads += 1;

                return Promise.resolve({ at: reads * 1000, values: {} });
            },
        ));

        controller.start();
        await settle();
        // The page's pause button, as the mark on the tile.
        await controller.onMessage({ type: "pauseStatus" });
        expect(monitors.polling).toEqual([]);
        expect(posted.at(-1)).toEqual({ type: "statusStopped" });

        await controller.onMessage({ type: "resumeStatus" });
        await settle();
        expect(reads).toBe(2);
        expect(monitors.polling).toEqual([CONNECTION]);
        controller.dispose();
        monitors.dispose();
    });

    it("polls only a server it reached, again after Connect", async () => {
        let up = false;
        let reads = 0;
        const { controller, monitors, posted } = controllerOver(readerOf(
            () => {
                return up ? Promise.resolve(bareInfo(1))
                    : Promise.reject(new Error("Can't connect"));
            },
            () => {
                reads += 1;

                return up ? Promise.resolve({ at: reads * 1000, values: {} })
                    : Promise.reject(new Error("Can't connect"));
            },
        ));

        controller.start();
        await settle();
        await vi.advanceTimersByTimeAsync(3 * STATUS_INTERVAL);
        expect(posted.at(-1)).toEqual({ type: "instanceFailed",
            message: "Can't connect" });
        expect(reads).toBe(0);
        expect(monitors.polling).toEqual([]);

        // The page's Connect, the server up again.
        up = true;
        await controller.onMessage({ type: "retry" });
        await settle();
        expect(reads).toBe(1);
        expect(monitors.polling).toEqual([CONNECTION]);

        // Down again: the failed poll stops it, and says so.
        up = false;
        await vi.advanceTimersByTimeAsync(STATUS_INTERVAL);
        expect(posted.at(-1)).toEqual({ type: "statusFailed",
            message: "Can't connect" });
        await vi.advanceTimersByTimeAsync(5 * STATUS_INTERVAL);
        expect(reads).toBe(2);
        expect(monitors.polling).toEqual([]);
        controller.dispose();
        monitors.dispose();
    });

    it("stops at a missing privilege, and asks again only on a try",
        async () => {
            let reads = 0;
            const denied = "(1227) Access denied; you need (at "
                + "least one of) the PROCESS privilege(s) for this operation";
            const reader = readerOf(
                () => { return Promise.resolve(bareInfo(1)); },
                () => {
                    reads += 1;

                    return Promise.reject(new Error(denied));
                },
            );
            const { controller, monitors, posted } = controllerOver(reader);
            controller.start();
            await settle();
            await vi.advanceTimersByTimeAsync(3 * STATUS_INTERVAL);

            expect(reads).toBe(1);
            expect(posted.at(-1)).toEqual({ type: "statusDenied",
                message: denied });
            // Reached all the same: not Not Reachable.
            expect(posted).not.toContainEqual(expect.objectContaining({
                type: "statusFailed" }));
            expect(monitors.of(CONNECTION).denied).toBe(denied);
            controller.dispose();

            // Opened again: told at once, and not polled.
            const reopened = new InstancePageController(PAGE, {
                reader, monitors, catalog: NO_CATALOG,
                log: () => { /* Not looked at. */ },
            }, (message) => { posted.push(message); }, HOLDER);
            posted.length = 0;
            reopened.start();
            await settle();
            await vi.advanceTimersByTimeAsync(3 * STATUS_INTERVAL);
            expect(reads).toBe(1);
            expect(posted).toContainEqual({ type: "statusDenied",
                message: denied });

            // The user tries again: one read, denied again.
            await reopened.onMessage({ type: "resumeStatus" });
            await settle();
            await vi.advanceTimersByTimeAsync(3 * STATUS_INTERVAL);
            expect(reads).toBe(2);
            expect(monitors.polling).toEqual([]);
            reopened.dispose();
            monitors.dispose();
        });

    it("stays paused when the page opens after a stop on the tile",
        async () => {
            let reads = 0;
            const reader = readerOf(
                () => { return Promise.resolve(bareInfo(1)); },
                () => {
                    reads += 1;

                    return Promise.resolve({ at: reads * 1000, values: {} });
                },
            );
            const { controller, monitors, posted } = controllerOver(reader);
            controller.start();
            await settle();
            controller.dispose();

            // The stop on the connection's tile, the page closed.
            monitors.of(CONNECTION).stop();
            const services: IInstancePageServices = {
                reader, monitors, catalog: NO_CATALOG,
                log: () => { /* Not looked at. */ },
            };
            const reopened = new InstancePageController(PAGE, services,
                (message) => { posted.push(message); }, HOLDER);
            posted.length = 0;
            reopened.start();
            await vi.advanceTimersByTimeAsync(3 * STATUS_INTERVAL);

            expect(reads).toBe(1);
            expect(monitors.polling).toEqual([]);
            expect(posted).toContainEqual({ type: "statusStopped" });

            await reopened.onMessage({ type: "resumeStatus" });
            await settle();
            expect(reads).toBe(2);
            expect(monitors.polling).toEqual([CONNECTION]);
            reopened.dispose();
            monitors.dispose();
        });
});

describe("listBatch", () => {
    it("asks for one more than a batch holds, to tell there are more",
        async () => {
            const limits: number[] = [];
            const list = (names: string[]) => {
                return (limit: number): Promise<string[]> => {
                    limits.push(limit);

                    return Promise.resolve(names.slice(0, limit));
                };
            };

            expect(await listBatch(2, list(["a", "b", "c"]))).toEqual(
                { names: ["a", "b"], more: true, pageSize: 2 });
            expect(await listBatch(2, list(["a", "b"]))).toEqual(
                { names: ["a", "b"], more: false, pageSize: 2 });
            expect(limits).toEqual([3, 3]);
        });
});

describe("InstancePageController's Schemas section", () => {
    const HOLDER = {};

    /** A catalog whose listings the test resolves, and what it was asked. */
    const catalogOf = (): {
        catalog: IInstanceCatalog;
        asked: unknown[][];
        resolve(index: number, names: string[]): void;
        reject(index: number, error: Error): void;
        shown: unknown[][];
        /** Says the connection's schemas changed. */
        changeSchemas(): void;
        /** How many listen for the schemas changing. */
        listening(): number;
    } => {
        const listeners = new Set<() => void>();
        const asked: unknown[][] = [];
        const pending: Array<{
            resolve(names: string[]): void;
            reject(error: Error): void;
        }> = [];
        const shown: unknown[][] = [];
        const listed = (...args: unknown[]): Promise<string[]> => {
            asked.push(args);

            return new Promise((resolve, reject) => {
                pending.push({ resolve, reject });
            });
        };

        return {
            catalog: {
                // `mysql` stands for the server's own schemas.
                listSchemas: async (connection, options) => {
                    return (await listed("schemas", connection.uri, options))
                        .map((name) => {
                            return { name, system: name === "mysql" };
                        });
                },
                listObjects: (connection, schema, type, options) => {
                    return listed("objects", connection.uri, schema, type,
                        options);
                },
                showObject: (connection, schema, type, name) => {
                    shown.push([connection.uri, schema, type, name]);
                },
                objectAction: (connection, schema, name, action) => {
                    shown.push([action, connection.uri, schema, name]);
                },
                editSchema: (connection, schema) => {
                    shown.push(["editSchema", connection.uri, schema]);
                },
                onDidChangeSchemas: (_connection, listener) => {
                    listeners.add(listener);

                    return { dispose: () => { listeners.delete(listener); } };
                },
                pageSizes: {
                    schemas: () => { return 2; },
                    objects: () => { return 3; },
                    accounts: () => { return 2; },
                },
            },
            asked,
            resolve: (index, names) => { pending[index]!.resolve(names); },
            reject: (index, error) => { pending[index]!.reject(error); },
            shown,
            changeSchemas: () => {
                for (const listener of listeners) {
                    listener();
                }
            },
            listening: () => { return listeners.size; },
        };
    };

    const controllerWith = (catalog: IInstanceCatalog): {
        controller: InstancePageController;
        posted: InstanceHostMessage[];
        logs: string[];
    } => {
        const posted: InstanceHostMessage[] = [];
        const logs: string[] = [];
        const reader = readerOf(() => { return Promise.resolve(bareInfo(1)); });
        const controller = new InstancePageController(PAGE, {
            reader,
            monitors: new InstanceMonitors(reader),
            catalog,
            log: (message) => { logs.push(message); },
        }, (message) => { posted.push(message); }, HOLDER);

        return { controller, posted, logs };
    };

    it("lists the schemas a page at a time, under the filter", async () => {
        const { catalog, asked, resolve } = catalogOf();
        const { controller, posted } = controllerWith(catalog);

        const first = controller.onMessage(
            { type: "listSchemas", filter: "sa", offset: 0 });
        resolve(0, ["sakila", "sales", "samples"]);
        await first;
        // Load More: the next batch only, after those shown.
        const more = controller.onMessage(
            { type: "listSchemas", filter: "sa", offset: 2 });
        resolve(1, ["samples"]);
        await more;

        expect(asked).toEqual([
            ["schemas", CONNECTION.uri,
                { limit: 3, offset: 0, namePrefix: "sa" }],
            ["schemas", CONNECTION.uri,
                { limit: 3, offset: 2, namePrefix: "sa" }],
        ]);
        expect(posted).toEqual([
            { type: "schemas", filter: "sa", offset: 0,
                names: ["sakila", "sales"], system: [], more: true,
                pageSize: 2 },
            { type: "schemas", filter: "sa", offset: 2, names: ["samples"],
                system: [], more: false, pageSize: 2 },
        ]);
    });

    it("says which schemas listed are the server's own", async () => {
        const { catalog, resolve } = catalogOf();
        const { controller, posted } = controllerWith(catalog);

        const listing = controller.onMessage(
            { type: "listSchemas", filter: "", offset: 0 });
        resolve(0, ["mysql", "shop"]);
        await listing;

        expect(posted).toEqual([{ type: "schemas", filter: "", offset: 0,
            names: ["mysql", "shop"], system: ["mysql"], more: false,
            pageSize: 2 }]);
    });

    it("says why the schemas could not be listed", async () => {
        const { catalog, reject } = catalogOf();
        const { controller, posted, logs } = controllerWith(catalog);

        const listing = controller.onMessage(
            { type: "listSchemas", filter: "", offset: 0 });
        reject(0, new Error("Lost connection"));
        await listing;

        expect(posted).toEqual([{ type: "schemasFailed", filter: "",
            offset: 0, message: "Lost connection" }]);
        expect(logs).toHaveLength(1);
    });

    it("lists a schema's objects of one type, each group on its own",
        async () => {
            const { catalog, asked, resolve } = catalogOf();
            const { controller, posted } = controllerWith(catalog);

            const tables = controller.onMessage({ type: "listObjects",
                schema: "sakila", objectType: "table", filter: "", offset: 0 });
            const views = controller.onMessage({ type: "listObjects",
                schema: "sakila", objectType: "view", filter: "", offset: 0 });
            resolve(1, ["actor_info"]);
            resolve(0, ["actor", "address", "category", "city"]);
            await Promise.all([tables, views]);

            expect(asked).toEqual([
                ["objects", CONNECTION.uri, "sakila", "table",
                    { limit: 4, offset: 0, namePrefix: "" }],
                ["objects", CONNECTION.uri, "sakila", "view",
                    { limit: 4, offset: 0, namePrefix: "" }],
            ]);
            expect(posted).toEqual([
                { type: "objects", schema: "sakila", objectType: "view",
                    filter: "", offset: 0, names: ["actor_info"],
                    more: false, pageSize: 3 },
                { type: "objects", schema: "sakila", objectType: "table",
                    filter: "", offset: 0,
                    names: ["actor", "address", "category"], more: true,
                    pageSize: 3 },
            ]);
        });

    it("lists a group's objects under its filter", async () => {
        const { catalog, asked, reject } = catalogOf();
        const { controller, posted } = controllerWith(catalog);

        const listing = controller.onMessage({ type: "listObjects",
            schema: "sakila", objectType: "table", filter: "act", offset: 3 });
        reject(0, new Error("Lost connection"));
        await listing;

        expect(asked).toEqual([["objects", CONNECTION.uri, "sakila", "table",
            { limit: 4, offset: 3, namePrefix: "act" }]]);
        expect(posted).toEqual([{ type: "objectsFailed", schema: "sakila",
            objectType: "table", filter: "act", offset: 3,
            message: "Lost connection" }]);
    });

    it("sends nothing once the page closed", async () => {
        const { catalog, resolve, reject } = catalogOf();
        const { controller, posted } = controllerWith(catalog);

        const schemas = controller.onMessage(
            { type: "listSchemas", filter: "", offset: 0 });
        const objects = controller.onMessage({ type: "listObjects",
            schema: "sakila", objectType: "table", filter: "", offset: 0 });
        controller.dispose();
        resolve(0, ["sakila"]);
        reject(1, new Error("gone"));
        await Promise.all([schemas, objects]);

        expect(posted).toEqual([]);
    });

    it("shows a clicked object in Object Details", async () => {
        const { catalog, shown } = catalogOf();
        const { controller } = controllerWith(catalog);

        await controller.onMessage({ type: "showObject", schema: "sakila",
            objectType: "view", name: "actor_info" });

        expect(shown).toEqual([[CONNECTION.uri, "sakila", "view",
            "actor_info"]]);
    });

    it("opens the schema editor on a new schema and on a schema",
        async () => {
            const { catalog, shown } = catalogOf();
            const { controller } = controllerWith(catalog);

            await controller.onMessage({ type: "editSchema" });
            await controller.onMessage({ type: "editSchema",
                schema: "sakila" });

            expect(shown).toEqual([
                ["editSchema", CONNECTION.uri, undefined],
                ["editSchema", CONNECTION.uri, "sakila"],
            ]);
        });

    it("tells the page when the connection's schemas changed, until it "
        + "closes", async () => {
        const { catalog, changeSchemas, listening } = catalogOf();
        const { controller, posted } = controllerWith(catalog);
        controller.start();
        await settle();
        posted.length = 0;

        changeSchemas();

        expect(posted).toEqual([{ type: "schemasChanged" }]);

        controller.dispose();

        expect(listening()).toBe(0);
    });

    it("edits a table and selects its rows, as its hover buttons ask",
        async () => {
            const { catalog, shown } = catalogOf();
            const { controller } = controllerWith(catalog);

            await controller.onMessage({ type: "objectAction",
                action: "editTable", schema: "sakila", name: "actor" });
            await controller.onMessage({ type: "objectAction",
                action: "selectRows", schema: "sakila", name: "actor_info" });

            expect(shown).toEqual([
                ["editTable", CONNECTION.uri, "sakila", "actor"],
                ["selectRows", CONNECTION.uri, "sakila", "actor_info"],
            ]);
    });
});

describe("InstancePageController's User Accounts section", () => {
    const catalog: IInstanceCatalog = { ...NO_CATALOG,
        pageSizes: { ...NO_CATALOG.pageSizes, accounts: () => { return 2; } } };

    /**
     * @param listAccounts How the accounts are listed.
     * @param info What the page reads of the server before it lists; not
     *             read, where left out.
     *
     * @returns What the controller posted of the accounts.
     */
    const controllerWith = async (
        listAccounts: IInstanceReader["listAccounts"],
        info?: IInstanceInfo,
    ): Promise<InstanceHostMessage[]> => {
        const posted: InstanceHostMessage[] = [];
        const reader = readerOf(() => {
            return Promise.resolve(info ?? bareInfo(1));
        }, undefined, listAccounts);
        const monitors = new InstanceMonitors(reader);
        const controller = new InstancePageController(PAGE, {
            reader,
            monitors,
            catalog,
            log: () => { /* not checked */ },
        }, (message) => { posted.push(message); }, {});
        if (info !== undefined) {
            await controller.onMessage({ type: "retry" });
        }
        await controller.onMessage({ type: "listAccounts", filter: "a",
            offset: 2 });
        monitors.dispose();

        return posted.filter((message) => {
            return message.type.startsWith("accounts");
        });
    };

    it("lists the accounts a batch at a time, under the filter", async () => {
        const asked: unknown[] = [];
        const posted = await controllerWith((connection, options, onMariaDb) => {
            asked.push([connection.uri, options, onMariaDb]);

            return Promise.resolve([
                { user: "app", host: "%", role: false },
                { user: "audit", host: "localhost", role: false },
                { user: "analysts", host: "", role: true },
            ]);
        });

        expect(asked).toEqual([[CONNECTION.uri,
            { limit: 3, offset: 2, namePrefix: "a" }, true]]);
        expect(posted).toEqual([{ type: "accounts", filter: "a", offset: 2,
            names: [{ user: "app", host: "%", role: false },
                { user: "audit", host: "localhost", role: false }],
            more: true, pageSize: 2 }]);
    });

    it("lists MySQL's accounts with MySQL's statement", async () => {
        const vendors: boolean[] = [];
        await controllerWith((_connection, _options, onMariaDb) => {
            vendors.push(onMariaDb);

            return Promise.resolve([]);
        }, { ...bareInfo(1), version: "8.4.0",
            versionComment: "MySQL Community Server - GPL" });

        expect(vendors).toEqual([false]);
    });

    it("says why the accounts could not be listed", async () => {
        const posted = await controllerWith(() => {
            return Promise.reject(new Error("Lost connection"));
        });

        expect(posted).toEqual([{ type: "accountsFailed", filter: "a",
            offset: 2, message: "Lost connection" }]);
    });
});
