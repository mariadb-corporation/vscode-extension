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

import type { IToolCaller } from "../../mcp/mariaDbApi.js";
import { McpToolError, type IToolResult } from "../../mcp/protocol.js";
import {
    DEPLOY_TIMEOUT_MS,
    LIFECYCLE_TIMEOUT_MS,
    SandboxApi,
} from "../../mcp/sandboxApi.js";

interface ICall {
    name: string;
    args: Record<string, unknown>;
    timeoutMs?: number;
}

const answered = (value: unknown): IToolResult => {
    return { content: [{ type: "text", text: JSON.stringify(value) }] };
};

/** Records the calls made, and answers from a canned table. */
const createCaller = (
    answers: Record<string, IToolResult> = {},
): IToolCaller & { calls: ICall[] } => {
    const calls: ICall[] = [];

    return {
        calls,
        callTool: (name, args, timeoutMs) => {
            calls.push({ name, args, timeoutMs });

            return Promise.resolve(answers[name]
                ?? answered({ message: "ok", restd: [] }));
        },
    };
};

describe("SandboxApi", () => {
    it("lists the instances", async () => {
        const instances = [
            { port: 3310, version: "12.3.2", status: "running" },
            { port: 3320, version: null, status: "stopped" },
        ];
        const caller = createCaller({
            "sandbox.get_info": answered({ instances }) });

        expect(await new SandboxApi(caller).listInstances())
            .toEqual(instances);
        expect(caller.calls).toEqual([{
            name: "sandbox.get_info", args: { detail: "instances" },
            timeoutMs: undefined,
        }]);
    });

    it("asks about one instance by its port", async () => {
        const caller = createCaller({
            "sandbox.get_info": answered({ instances: [] }) });

        expect(await new SandboxApi(caller).listInstances(3310)).toEqual([]);
        expect(caller.calls[0]?.args)
            .toEqual({ detail: "instances", port: 3310 });
    });

    it("says why a listing failed", async () => {
        // A shell whose plugin predates the tool answers this way.
        const caller = createCaller({
            "sandbox.get_info": {
                content: [{ type: "text", text: "Unknown tool" }],
                isError: true,
            },
        });

        await expect(new SandboxApi(caller).listInstances())
            .rejects.toThrow(McpToolError);
    });

    it("gives the maturity of the versions that are not GA", async () => {
        const caller = createCaller({ "sandbox.get_info": answered({
            available_versions: ["13.1.2", "13.2.1"],
            // A version it did not offer is not taken from this map.
            maturity: { "13.2.1": "RC", "13.3.0": "Preview" },
        }) });

        expect(await new SandboxApi(caller).listAvailableVersions())
            .toEqual({ versions: ["13.1.2", "13.2.1"], maturity: { "13.2.1": "RC" } });
    });

    it("sends a series only when one is asked about", async () => {
        const caller = createCaller({ "sandbox.get_info": answered(
            { available_versions: ["11.8.9", "12.3.2"] }) });
        const api = new SandboxApi(caller);

        expect(await api.listAvailableVersions())
            .toEqual({ versions: ["11.8.9", "12.3.2"], maturity: {} });
        await api.listAvailableVersions("11.8");

        expect(caller.calls.map((call) => { return call.args; })).toEqual([
            { detail: "available_versions" },
            { detail: "available_versions", series: "11.8" },
        ]);
    });

    it("deploys with only the options that were given", async () => {
        const caller = createCaller();

        await new SandboxApi(caller).deploy({ port: 3310, password: "" });

        // The empty password is sent: the shell refuses a deploy without
        // one, and an empty one is a real choice for a local sandbox.
        expect(caller.calls).toEqual([{
            name: "sandbox.run_action",
            args: { action: "deploy", port: 3310, password: "" },
            timeoutMs: DEPLOY_TIMEOUT_MS,
        }]);
    });

    it("deploys with every option spelled as the server takes it", async () => {
        const caller = createCaller();

        await new SandboxApi(caller).deploy({
            port: 3310,
            password: "secret",
            serverVersion: "11.8",
            allowRootFrom: "",
            serverId: 7,
            ssl: true,
            mariadbdOptions: ["innodb_buffer_pool_size=64M"],
            timeout: 120,
            mcpAccess: false,
        });

        expect(caller.calls[0]?.args).toEqual({
            action: "deploy",
            port: 3310,
            password: "secret",
            server_version: "11.8",
            // Empty is a real value here: no remote root account at all.
            allow_root_from: "",
            server_id: 7,
            ssl: true,
            mariadbd_options: ["innodb_buffer_pool_size=64M"],
            timeout: 120,
            mcp_access: false,
        });
    });

    it("leaves out an empty list of server options", async () => {
        const caller = createCaller();

        await new SandboxApi(caller).deploy({
            port: 3310, password: "", mariadbdOptions: [],
        });

        expect(caller.calls[0]?.args)
            .toEqual({ action: "deploy", port: 3310, password: "" });
    });

    it("gives start, stop and delete room above the shell's own wait",
        async () => {
            const caller = createCaller();
            const api = new SandboxApi(caller);

            await api.start(3310);
            await api.stop(3310);
            await api.delete(3310);

            expect(caller.calls).toEqual([
                { name: "sandbox.run_action",
                    args: { action: "start", port: 3310 },
                    timeoutMs: LIFECYCLE_TIMEOUT_MS },
                { name: "sandbox.run_action",
                    args: { action: "stop", port: 3310 },
                    timeoutMs: LIFECYCLE_TIMEOUT_MS },
                { name: "sandbox.run_action",
                    args: { action: "delete", port: 3310 },
                    timeoutMs: LIFECYCLE_TIMEOUT_MS },
            ]);
            expect(LIFECYCLE_TIMEOUT_MS).toBeGreaterThan(60_000);
        });

    it("answers a deploy with the server's confirmation", async () => {
        const caller = createCaller({ "sandbox.run_action": answered(
            { message: "Sandbox deployed.", restd: [] }) });

        expect(await new SandboxApi(caller)
            .deploy({ port: 3310, password: "" })).toBe("Sandbox deployed.");
    });

    it("returns what became of the sandbox's REST Daemons", async () => {
        const answer = {
            message: "Sandbox instance on port 3310 stopped.",
            restd: [{ directory: "/s/3310/mariadb-restd", port: 8443,
                error: "will not stop" }],
        };
        const caller = createCaller({
            "sandbox.run_action": answered(answer),
        });

        expect(await new SandboxApi(caller).stop(3310)).toEqual(answer);
    });
});
