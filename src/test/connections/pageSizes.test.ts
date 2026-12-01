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

import { beforeEach, describe, expect, it } from "vitest";

import {
    DEFAULT_PAGE_SIZE,
    objectPageSize,
    pageSize,
    schemaPageSize,
} from "../../connections/settings.js";
import { configuration, resetVscodeMock } from "../mocks/vscode.js";

describe("page size settings", () => {
    beforeEach(() => {
        resetVscodeMock();
    });

    it("are 200 each where nothing is set", () => {
        expect(DEFAULT_PAGE_SIZE).toBe(200);
        expect([pageSize(), schemaPageSize(), objectPageSize()])
            .toEqual([200, 200, 200]);
    });

    it("are read each from its own setting", () => {
        configuration.set("mariadb.execute.pageSize", 50);
        configuration.set("mariadb.connections.schemaPageSize", 1000);
        configuration.set("mariadb.connections.objectPageSize", 25);

        expect([pageSize(), schemaPageSize(), objectPageSize()])
            .toEqual([50, 1000, 25]);
    });

    it("fall back to 200 where a setting is no count", () => {
        configuration.set("mariadb.connections.schemaPageSize", 0);
        configuration.set("mariadb.connections.objectPageSize", 2.5);

        expect([schemaPageSize(), objectPageSize()]).toEqual([200, 200]);
    });
});
