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

import type { IToolCaller } from "./mariaDbApi.js";
import { decodeMember, decodeObject } from "./protocol.js";

/** Whether a sandbox's server is up, as `sandbox.get_info` says. */
export type SandboxStatus = "running" | "stopped";

/** One entry of `sandbox.get_info`'s `instances`. */
export interface ISandboxInstance {
    port: number;
    /** `major.minor.patch`, or null where the shell cannot tell. */
    version: string | null;
    status: SandboxStatus;
}

/**
 * What became of one of a sandbox's REST Daemons as the sandbox was
 * started, stopped or deleted. What `restd.get_status` says of it,
 * where that could still be read.
 */
export interface ISandboxRestdOutcome {
    directory: string;
    port?: number;
    url?: string;
    log_path?: string;
    /** Why it failed, or null where it worked. */
    error: string | null;
}

/** What every action of `sandbox.run_action` answers. */
export interface ISandboxChange {
    /** The server's confirmation. */
    message: string;
    /** The sandbox's REST Daemons, which follow it. */
    restd: ISandboxRestdOutcome[];
}

/** What the action `deploy` of `sandbox.run_action` is asked to build. */
export interface ISandboxDeployOptions {
    port: number;
    /** The root password. The shell refuses a deploy without one. */
    password: string;
    /**
     * `11.8.9`, `11.8` or `11`; left out, the server on the PATH is used.
     * A version this machine does not have is downloaded first.
     */
    serverVersion?: string;
    /** The host pattern for a remote root account; `""` makes none. */
    allowRootFrom?: string;
    serverId?: number;
    ssl?: boolean;
    /** `option=value` lines for the `[mysqld]` section. */
    mariadbdOptions?: string[];
    /** Seconds to wait for the server to come up. */
    timeout?: number;
    /**
     * Whether the connection the deploy registers goes into the shared MCP
     * list (any MCP client may open it) or the extension's own. Served by a
     * `--gui` server only; an older one drops it and uses the shared list.
     */
    mcpAccess?: boolean;
}

/**
 * How long a deploy may take. It can download a server - a few hundred
 * megabytes - before it initializes a data directory and starts it, so
 * the transport's one minute would cut short the very case that most
 * needs the wait. The server side bounds its own download.
 */
export const DEPLOY_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * How long a start, stop or delete may take. The shell waits up to a
 * minute for a server to come up or go down, which is exactly the
 * transport's default, so the call needs room above it.
 */
export const LIFECYCLE_TIMEOUT_MS = 3 * 60 * 1000;

/** What `sandbox.get_info` offers to deploy. */
export interface IAvailableVersions {
    /** The versions a deploy can be asked for, oldest first. */
    versions: string[];
    /**
     * MariaDB's word ("Preview", "RC") for those of them that are not GA:
     * the series of MariaDB's next release, which nothing should start on
     * unasked. `{"13.2.1": "RC"}`; empty from a plugin too old to say.
     */
    maturity: Record<string, string>;
}

/** The `sandbox.*` tools the Sandboxes view uses, as typed calls. */
export interface ISandboxApi {
    listInstances(port?: number): Promise<ISandboxInstance[]>;
    listAvailableVersions(series?: string): Promise<IAvailableVersions>;
    deploy(options: ISandboxDeployOptions): Promise<string>;
    start(port: number): Promise<ISandboxChange>;
    stop(port: number): Promise<ISandboxChange>;
    delete(port: number): Promise<ISandboxChange>;
}

/**
 * The sandbox tools of the MariaDB MCP server.
 *
 * Only the default sandbox path is worked on: `sandbox.get_info` lists
 * nothing else unless told to, and an instance the view cannot list is one it
 * should not be starting or deleting either, so no call names another.
 */
export class SandboxApi implements ISandboxApi {
    public constructor(private readonly caller: IToolCaller) { }

    /**
     * @param port The one instance to report, which spares the server
     *             asking every other one for its version and probing its
     *             port. Left out, every instance is listed.
     *
     * @returns The instances deployed in the default sandbox path, by port.
     *          With a port, that one instance, or none when there is no
     *          sandbox on it.
     */
    public async listInstances(port?: number): Promise<ISandboxInstance[]> {
        const name = "sandbox.get_info";
        const detail = "instances";

        return decodeMember<ISandboxInstance[]>(name,
            await this.caller.callTool(name,
                { detail, ...(port === undefined ? {} : { port }) }), detail);
    }

    /**
     * @param series A `major.minor` or `major` version to list every release
     *               below; left out, the latest release of every series.
     *
     * @returns The versions a deploy can be asked for, oldest first, and
     *          the maturity of those that are not GA.
     */
    public async listAvailableVersions(
        series?: string,
    ): Promise<IAvailableVersions> {
        const name = "sandbox.get_info";
        const detail = "available_versions";
        const result = await this.caller.callTool(name,
            { detail, ...(series === undefined ? {} : { series }) });
        const versions = decodeMember<string[]>(name, result, detail);
        // Only in the answers of plugins that ship a Preview or RC series.
        const marked = decodeObject<Record<string, unknown>>(name, result)
            .maturity;
        const maturity: Record<string, string> = {};
        if (typeof marked === "object" && marked !== null) {
            for (const version of versions) {
                const word = (marked as Record<string, unknown>)[version];
                if (typeof word === "string" && word !== "") {
                    maturity[version] = word;
                }
            }
        }

        return { versions, maturity };
    }

    /**
     * Deploys and starts a new instance. The server registers a connection
     * to its root account, filed in `/Sandboxes`.
     *
     * @param options What to deploy.
     *
     * @returns The server's confirmation, naming the version where one was
     *          asked for.
     */
    public async deploy(options: ISandboxDeployOptions): Promise<string> {
        const { message } = await this.#run("deploy", {
            port: options.port,
            password: options.password,
            // Each one left out when not given, so the server's own default
            // applies rather than an explicit nothing.
            ...(options.serverVersion === undefined
                ? {} : { server_version: options.serverVersion }),
            ...(options.allowRootFrom === undefined
                ? {} : { allow_root_from: options.allowRootFrom }),
            ...(options.serverId === undefined
                ? {} : { server_id: options.serverId }),
            ...(options.ssl === undefined ? {} : { ssl: options.ssl }),
            ...(options.mariadbdOptions === undefined
                || options.mariadbdOptions.length === 0
                ? {} : { mariadbd_options: options.mariadbdOptions }),
            ...(options.timeout === undefined
                ? {} : { timeout: options.timeout }),
            ...(options.mcpAccess === undefined
                ? {} : { mcp_access: options.mcpAccess }),
        }, DEPLOY_TIMEOUT_MS);

        return message;
    }

    /**
     * Starts a stopped instance. No server binary is named: the start
     * script written at deploy time records the one it was built with, a
     * downloaded one included.
     *
     * @param port The instance's port.
     *
     * @returns The server's confirmation, and its REST Daemons'.
     */
    public async start(port: number): Promise<ISandboxChange> {
        return await this.#run("start", { port }, LIFECYCLE_TIMEOUT_MS);
    }

    /**
     * Stops a running instance gracefully.
     *
     * @param port The instance's port.
     *
     * @returns The server's confirmation, and its REST Daemons'.
     */
    public async stop(port: number): Promise<ISandboxChange> {
        return await this.#run("stop", { port }, LIFECYCLE_TIMEOUT_MS);
    }

    /**
     * Deletes a stopped instance, and the connection deploy registered.
     *
     * @param port The instance's port.
     *
     * @returns The server's confirmation, and its REST Daemons'.
     */
    public async delete(port: number): Promise<ISandboxChange> {
        return await this.#run("delete", { port }, LIFECYCLE_TIMEOUT_MS);
    }

    async #run(
        action: "deploy" | "start" | "stop" | "delete",
        args: Record<string, unknown>,
        timeoutMs: number,
    ): Promise<ISandboxChange> {
        const name = "sandbox.run_action";

        return decodeObject<ISandboxChange>(name, await this.caller.callTool(
            name, { action, ...args }, timeoutMs));
    }
}
