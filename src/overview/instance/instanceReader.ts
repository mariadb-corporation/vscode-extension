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
import type { IBatchRequest } from "./instanceCatalog.js";
import {
    accountsOf,
    INFO_PLUGINS,
    INFO_STATUS,
    INFO_VARIABLES,
    instanceInfoOf,
    PLUGIN_PREFIX,
    variablesOf,
    type IInstanceInfo,
    type IUserAccount,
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

    /**
     * @param connection The connection.
     * @param options How many at most, how many to skip first, and the
     *                start of the users' names (a prefix, whatever its
     *                case); empty, all of them.
     *
     * @returns The accounts, users before roles, each by name and host;
     *          rejects where `mysql.user` cannot be read.
     */
    listAccounts(
        connection: IOverviewConnectionRef,
        options: IBatchRequest,
    ): Promise<IUserAccount[]>;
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

/**
 * How a role is told from a user: MariaDB's `is_role` column; MySQL has
 * none, and keeps a role as a locked, expired account with no password,
 * as `CREATE ROLE` makes it.
 */
const MARIADB_ROLE = "is_role = 'Y'";
const MYSQL_ROLE = "(account_locked = 'Y' AND password_expired = 'Y' "
    + "AND authentication_string = '')";

/**
 * @param options The batch: how many, after how many, and the start of
 *                the users' names, whatever its case.
 * @param withRoleColumn Whether `mysql.user` has MariaDB's `is_role`.
 *
 * @returns The statement that lists it from `mysql.user`, users before
 *          roles, by name and host.
 */
export const usersSql = (options: IBatchRequest,
    withRoleColumn = true): string => {
    // LIKE's own wildcards and escape matched as themselves.
    const prefix = options.namePrefix.toLowerCase()
        .replaceAll(/[\\%_]/gu, "\\$&");
    const where = prefix === "" ? ""
        : ` WHERE LOWER(User) LIKE '${escapeString(`${prefix}%`)}'`;

    return "SELECT User AS user, Host AS host, "
        + `${withRoleColumn ? MARIADB_ROLE : MYSQL_ROLE} AS role `
        + `FROM mysql.user${where} ORDER BY role, User, Host `
        + `LIMIT ${String(options.limit)} OFFSET ${String(options.offset)}`;
};

/**
 * @param error A failed statement's error.
 *
 * @returns Whether it names a column the table lacks (1054): MySQL's
 *          `mysql.user` has no `is_role`.
 */
const isUnknownColumn = (error: unknown): boolean => {
    return /\(1054\)|Unknown column/u.test(String(error));
};

/** Reads the server with SQL, on the connection's UI session. */
export class SqlInstanceReader implements IInstanceReader {
    /** The connections whose `mysql.user` has no `is_role`: MySQL's. */
    readonly #withoutRoleColumn = new Set<string>();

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

    public async listAccounts(
        connection: IOverviewConnectionRef,
        options: IBatchRequest,
    ): Promise<IUserAccount[]> {
        if (!this.#withoutRoleColumn.has(connection.uri)) {
            try {
                return accountsOf(
                    await this.query(connection, usersSql(options)));
            } catch (error) {
                if (!isUnknownColumn(error)) {
                    throw error;
                }
                this.#withoutRoleColumn.add(connection.uri);
            }
        }

        return accountsOf(
            await this.query(connection, usersSql(options, false)));
    }
}
