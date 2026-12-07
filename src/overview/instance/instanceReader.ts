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

import { escapeString } from "../../sql/queryBuilder.js";
import type { IOverviewConnectionRef } from "../overviewProtocol.js";
import {
    INFO_PLUGINS,
    INFO_STATUS,
    INFO_VARIABLES,
    instanceInfoOf,
    PLUGIN_PREFIX,
    variablesOf,
    type IInstanceInfo,
} from "./instanceModel.js";
import {
    STATUS_VARIABLES,
    statusSampleOf,
    type IStatusSample,
} from "./instanceStatus.js";

/**
 * Where the Database Instance page reads the server: the one place its
 * SQL is, so a test can do without a server and a tool of the MCP server
 * can replace a statement later.
 */
export interface IInstanceReader {
    /**
     * @param connection The connection.
     *
     * @returns What the page's header shows; rejects where it cannot be
     *          read.
     */
    readInfo(connection: IOverviewConnectionRef): Promise<IInstanceInfo>;

    /**
     * @param connection The connection.
     *
     * @returns The status variables the live cards draw; rejects where
     *          they cannot be read.
     */
    readStatus(connection: IOverviewConnectionRef): Promise<IStatusSample>;
}

/**
 * Runs one statement on a connection's UI session.
 *
 * @param connection The connection.
 * @param sql The statement.
 *
 * @returns Its rows; rejects with the server's error.
 */
export type RowsQuery = (
    connection: IOverviewConnectionRef,
    sql: string,
) => Promise<Array<Record<string, unknown>>>;

/**
 * @param names Variables' names.
 *
 * @returns Them as a list of SQL strings.
 */
const nameList = (names: readonly string[]): string => {
    return names.map((name) => { return `'${escapeString(name)}'`; })
        .join(", ");
};

/**
 * The header's variables, status and plugins in one round trip, named as
 * `SHOW VARIABLES` names its columns; a plugin's name carries
 * `PLUGIN_PREFIX`, its value is its status.
 */
export const INFO_SQL = "SELECT VARIABLE_NAME AS Variable_name, "
    + "VARIABLE_VALUE AS Value FROM information_schema.GLOBAL_VARIABLES "
    + `WHERE VARIABLE_NAME IN (${nameList(INFO_VARIABLES)}) UNION ALL `
    + "SELECT VARIABLE_NAME, VARIABLE_VALUE FROM "
    + "information_schema.GLOBAL_STATUS "
    + `WHERE VARIABLE_NAME IN (${nameList(INFO_STATUS)}) UNION ALL `
    + `SELECT CONCAT('${PLUGIN_PREFIX}', PLUGIN_NAME), PLUGIN_STATUS FROM `
    + "information_schema.PLUGINS "
    + `WHERE PLUGIN_NAME IN (${nameList(INFO_PLUGINS)})`;

/** The live cards' status variables, named as `INFO_SQL` names them. */
export const STATUS_SQL = "SELECT VARIABLE_NAME AS Variable_name, "
    + "VARIABLE_VALUE AS Value FROM information_schema.GLOBAL_STATUS "
    + `WHERE VARIABLE_NAME IN (${nameList(STATUS_VARIABLES)})`;

/** Reads the server with SQL, on the connection's UI session. */
export class SqlInstanceReader implements IInstanceReader {
    /**
     * @param query Runs a statement.
     * @param now The time; a test's own.
     */
    public constructor(
        private readonly query: RowsQuery,
        private readonly now: () => number = Date.now,
    ) { }

    public async readInfo(
        connection: IOverviewConnectionRef,
    ): Promise<IInstanceInfo> {
        return instanceInfoOf(
            variablesOf(await this.query(connection, INFO_SQL)), this.now());
    }

    public async readStatus(
        connection: IOverviewConnectionRef,
    ): Promise<IStatusSample> {
        return statusSampleOf(
            variablesOf(await this.query(connection, STATUS_SQL)), this.now());
    }
}
