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
import type { IToolResult } from "../../mcp/protocol.js";
import {
    MINIMUM_RESTD_VERSION,
    RESTD_LIFECYCLE_TIMEOUT_MS,
    RESTD_SETUP_TIMEOUT_MS,
    RESTD_TRUST_TIMEOUT_MS,
    RestdApi,
} from "../../mcp/restdApi.js";
import { createRecordingLog } from "../helpers.js";

interface ICall {
    name: string;
    args: Record<string, unknown>;
    timeoutMs?: number;
}

const DEPLOYMENT = {
    directory: "/s/3311/mariadb-restd", host: "127.0.0.1", server_port: 3311,
    port: 33110, url: "https://localhost:33110", status: "running", pid: 42,
    log_path: "/s/3311/mariadb-restd/log/mariadb-restd.log",
    metadata_schema: "mariadb_rest_service",
    connection_uri: "mariadb://root@127.0.0.1:3311", sandbox_port: 3311,
};

/** What an action that leaves a deployment answers. */
const ANSWER = { message: "Done.", deployment: DEPLOYMENT, certificate: null };

const answered = (value: unknown): IToolResult => {
    return { content: [{ type: "text", text: JSON.stringify(value) }] };
};

const createCaller = (
    answers: Record<string, IToolResult> = {},
): IToolCaller & { calls: ICall[] } => {
    const calls: ICall[] = [];

    return {
        calls,
        callTool: (name, args, timeoutMs) => {
            calls.push({ name, args, timeoutMs });

            return Promise.resolve(answers[name] ?? answered(ANSWER));
        },
    };
};

describe("RestdApi", () => {
    it("lists the deployments", async () => {
        const caller = createCaller({ "restd.get_status":
            answered({ deployments: [DEPLOYMENT] }) });

        expect(await new RestdApi(caller).getStatus()).toEqual([DEPLOYMENT]);
        expect(caller.calls[0]).toMatchObject(
            { name: "restd.get_status", args: { detail: "deployments" } });
    });

    it("reads the certificate's status, and has it trusted", async () => {
        const status = { exists: true, trusted: false, ca_path: "/ca.crt",
            proxied: false };
        const certificate = { trusted: true, changed: true,
            ca_path: "/ca.crt" };
        const caller = createCaller({
            "restd.get_status": answered({ certificate: status }),
            "restd.run_action": answered({ message: "Trusted.",
                deployment: null, certificate }),
        });
        const api = new RestdApi(caller);

        expect(await api.certificateStatus()).toEqual(status);
        expect(await api.trustCertificate()).toEqual(certificate);
        expect(caller.calls).toEqual([
            { name: "restd.get_status", args: { detail: "certificate" },
                timeoutMs: undefined },
            { name: "restd.run_action", args: { action: "trust_certificate" },
                timeoutMs: RESTD_TRUST_TIMEOUT_MS },
        ]);
    });

    it("refuses an answer without what the action leaves", async () => {
        const api = new RestdApi(createCaller({ "restd.run_action":
            answered({ ...ANSWER, deployment: null }) }));

        await expect(api.start("/d")).rejects.toThrow("without deployment");
        await expect(api.trustCertificate())
            .rejects.toThrow("without certificate");
    });

    it("sets a sandbox's daemon up with the server's names, and time to install",
        async () => {
            const caller = createCaller();

            await new RestdApi(caller).configure({
                connectionId: "c1", password: "pw", sandboxPort: 3311,
                port: 9443,
            });

            expect(caller.calls).toEqual([{
                name: "restd.run_action",
                args: {
                    action: "configure",
                    connection_id: "c1", password: "pw", sandbox_port: 3311,
                    port: 9443, restd_version: MINIMUM_RESTD_VERSION,
                },
                timeoutMs: RESTD_SETUP_TIMEOUT_MS,
            }]);
        });

    it("leaves out what was not given, so the server decides", async () => {
        const caller = createCaller();

        await new RestdApi(caller).configure({ connectionId: "c1" });

        expect(caller.calls[0]?.args).toEqual({
            action: "configure", connection_id: "c1", restd_version: MINIMUM_RESTD_VERSION,
        });
    });

    it("logs a mariadb-restd install, as the shell's install is logged",
        async () => {
            const caller = createCaller({
                "restd.run_action": answered({
                    ...ANSWER, installed: true, setup_output: "",
                    install_output: "Installing mariadb-restd with "
                        + "https://x/install.sh.\n"
                        + "  installer: ==> Downloading\n"
                        + "The installer exited with code 0 after 9.1s.",
                }),
            });
            const log = createRecordingLog();

            const setup = await new RestdApi(caller, log)
                .configure({ connectionId: "c1" });

            expect(setup).toMatchObject({ ...DEPLOYMENT, installed: true });
            // One channel line per line, as installer.ts writes the shell's.
            expect(log.lines).toEqual([
                "Installing mariadb-restd with https://x/install.sh.",
                "  installer: ==> Downloading",
                "The installer exited with code 0 after 9.1s.",
            ]);
        });

    it("logs nothing where nothing was installed", async () => {
        const log = createRecordingLog();

        await new RestdApi(createCaller(), log).configure({ connectionId: "c1" });

        expect(log.lines).toEqual([]);
    });

    it("starts and stops by folder", async () => {
        const caller = createCaller();
        const api = new RestdApi(caller);

        expect(await api.start(DEPLOYMENT.directory)).toEqual(DEPLOYMENT);
        await api.stop(DEPLOYMENT.directory);

        expect(caller.calls.map((call) => {
            return [call.name, call.args, call.timeoutMs];
        })).toEqual([
            ["restd.run_action", { action: "start", directory: DEPLOYMENT.directory },
                RESTD_LIFECYCLE_TIMEOUT_MS],
            ["restd.run_action", { action: "stop", directory: DEPLOYMENT.directory },
                RESTD_LIFECYCLE_TIMEOUT_MS],
        ]);
    });

    it("drops the account with a connection, else deletes the folder only",
        async () => {
            const caller = createCaller({
                "restd.run_action": answered({ message: "Deleted",
                    deployment: null, certificate: null }),
            });
            const api = new RestdApi(caller);

            expect(await api.delete("/d", "c1")).toBe("Deleted");
            await api.delete("/d");

            expect(caller.calls.map((call) => { return call.args; })).toEqual([
                { action: "delete", directory: "/d", connection_id: "c1" },
                { action: "delete", directory: "/d", drop_accounts: false },
            ]);
        });
});
