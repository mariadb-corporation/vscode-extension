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
import { describe, expect, it } from "vitest";

import { InstancePageController }
    from "../../overview/instance/instancePageController.js";
import {
    formatDuration,
    instanceInfoOf,
    runningSince,
    variablesOf,
    type IInstanceInfo,
} from "../../overview/instance/instanceModel.js";
import type { InstanceHostMessage }
    from "../../overview/instance/instanceProtocol.js";
import {
    INFO_SQL,
    SqlInstanceReader,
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

const settle = async (): Promise<void> => {
    await new Promise((resolve) => { setTimeout(resolve, 0); });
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
        )).toEqual({
            hostname: "db1",
            version: "11.8.2-MariaDB",
            versionComment: "MariaDB Server",
            uptime: 3720,
            readAt: 1000,
        });
        expect(instanceInfoOf({ uptime: "soon" }, 5)).toEqual({ readAt: 5 });
    });

    it("works out when the server started", () => {
        const info: IInstanceInfo = { uptime: 60, readAt: 120000 };

        expect(runningSince(info)?.getTime()).toBe(60000);
        expect(runningSince({ readAt: 1 })).toBeUndefined();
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

            expect(await reader.readInfo(CONNECTION)).toEqual({
                version: "11.8.2-MariaDB",
                uptime: 10,
                readAt: 42,
            });
            expect(statements).toEqual([INFO_SQL]);
            expect(INFO_SQL).toBe("SELECT VARIABLE_NAME AS Variable_name, "
                + "VARIABLE_VALUE AS Value FROM "
                + "information_schema.GLOBAL_VARIABLES WHERE VARIABLE_NAME "
                + "IN ('hostname', 'socket', 'port', 'version', "
                + "'version_comment', 'version_compile_os', "
                + "'version_compile_machine') UNION ALL SELECT VARIABLE_NAME, "
                + "VARIABLE_VALUE FROM information_schema.GLOBAL_STATUS "
                + "WHERE VARIABLE_NAME IN ('Uptime')");
        });
});

describe("InstancePageController", () => {
    const controllerOver = (reader: IInstanceReader): {
        controller: InstancePageController;
        posted: InstanceHostMessage[];
        logs: string[];
    } => {
        const posted: InstanceHostMessage[] = [];
        const logs: string[] = [];
        const controller = new InstancePageController(PAGE, reader,
            (message) => { posted.push(message); },
            (message) => { logs.push(message); });

        return { controller, posted, logs };
    };

    it("reads the server once started", async () => {
        const { controller, posted } = controllerOver({
            readInfo: () => { return Promise.resolve({ readAt: 1 }); },
        });

        controller.start();
        await settle();

        expect(posted).toEqual([{ type: "instanceInfo",
            info: { readAt: 1 } }]);
    });

    it("says why it could not, and reads again on a retry", async () => {
        let fail = true;
        const { controller, posted, logs } = controllerOver({
            readInfo: () => {
                return fail ? Promise.reject(new Error("Access denied"))
                    : Promise.resolve({ readAt: 2 });
            },
        });

        controller.start();
        await settle();
        fail = false;
        await controller.onMessage({ type: "retry" });

        expect(posted).toEqual([
            { type: "instanceFailed", message: "Access denied" },
            { type: "instanceInfo", info: { readAt: 2 } },
        ]);
        expect(logs).toEqual(["The Database Instance page could not read "
            + "'mariadb://dba@localhost:3311': Access denied"]);
    });

    it("sends nothing once disposed, nor for a read overtaken", async () => {
        const reads: Array<(info: IInstanceInfo) => void> = [];
        const { controller, posted } = controllerOver({
            readInfo: () => {
                return new Promise((resolve) => { reads.push(resolve); });
            },
        });

        controller.start();
        void controller.onMessage({ type: "retry" });
        reads[0]!({ readAt: 1 });
        reads[1]!({ readAt: 2 });
        await settle();
        expect(posted).toEqual([{ type: "instanceInfo",
            info: { readAt: 2 } }]);

        void controller.onMessage({ type: "retry" });
        controller.dispose();
        reads[2]!({ readAt: 3 });
        await settle();
        expect(posted).toHaveLength(1);
    });
});
