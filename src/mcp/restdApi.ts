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
import { decodeMember, decodeObject, McpToolError } from "./protocol.js";

/** Whether a REST Daemon is serving. */
export type RestdStatus = "running" | "stopped";

/** One REST Daemon deployment, as `restd.get_status` lists it. */
export interface IRestdDeployment {
    /** The deployment's folder, which names it in every other call. */
    directory: string;
    /** The server it serves. */
    host: string | null;
    server_port: number | null;
    /** The port the daemon serves HTTPS on. */
    port: number;
    /** `https://localhost:<port>`. */
    url: string;
    status: RestdStatus;
    pid: number | null;
    /** The daemon's own log. */
    log_path: string;
    metadata_schema: string;
    /** The connection it was set up with. */
    connection_uri: string | null;
    /**
     * The socket of the server it serves, where it was set up through one;
     * null, or missing from an older server's answer, otherwise.
     */
    socket?: string | null;
    /** The sandbox it belongs to, or null. */
    sandbox_port: number | null;
}

/** What the action `configure` of `restd.run_action` came to. */
export interface IRestdSetup extends IRestdDeployment {
    /** Whether mariadb-restd was installed for it. */
    installed: boolean;
    /** What `mariadb-restd --setup` printed. */
    setup_output: string;
    /** The install's log, where one ran. Missing from an older server's. */
    install_output?: string;
}

/** Whether this system trusts the REST Daemons' HTTPS certificate. */
export interface IRestdCertificateStatus {
    /** Whether the first setup has made it. */
    exists: boolean;
    trusted: boolean;
    /** The local certificate authority's certificate. */
    ca_path: string;
}

/** What the action `trust_certificate` did. */
export interface IRestdCertificateTrust {
    trusted: boolean;
    /** Whether it was registered now, rather than trusted already. */
    changed: boolean;
    ca_path: string;
}

/** What the action `configure` is asked to set up. */
export interface IRestdConfigureOptions {
    /** A connection to the server, opened with `db.connect`. */
    connectionId: string;
    /** The account's password; its stored one when left out. */
    password?: string;
    /** The sandbox the server is, for a sandbox's daemon. */
    sandboxPort?: number;
    /** The port to serve on; the server picks one when left out. */
    port?: number;
    /** Needed only where the server has several metadata schemas. */
    metadataSchema?: string;
}

/** What every action of `restd.run_action` answers. */
interface IRestdAnswer {
    message: string;
    /** The deployment as it is now; null where the action leaves none. */
    deployment: IRestdDeployment | null;
    /** Null but for `trust_certificate`. */
    certificate: IRestdCertificateTrust | null;
    /** These three for `configure` alone. */
    installed?: boolean;
    setup_output?: string;
    install_output?: string;
}

/**
 * The mariadb-restd release the extension needs, pinned as
 * `MINIMUM_SHELL_VERSION` pins the shell: the action `configure` passes over
 * an installed daemon older than this, and where there is none new enough it
 * installs exactly this release (`MARIADB_RESTD_TAG=v<version>`), not the
 * newest one, with the install script at that release's tag, as
 * `installScriptUrl` takes the shell's. `/release` moves it as it moves
 * `MINIMUM_SHELL_VERSION`, and checks what it must name: a published release
 * whose tag carries `install.sh` and `install.ps1` - 26.11.0 is the first
 * that does, and the hard floor. Raise it by hand only when the extension
 * comes to need a newer daemon between releases.
 */
export const MINIMUM_RESTD_VERSION = "26.12.2";

/**
 * How long a setup may take. Where mariadb-restd is not installed, it is
 * downloaded first, which takes far more than the transport's minute.
 */
export const RESTD_SETUP_TIMEOUT_MS = 20 * 60 * 1000;

/**
 * How long a start, stop or delete may take: the server waits up to 30
 * seconds for a daemon to listen or to end, and then kills it.
 */
export const RESTD_LIFECYCLE_TIMEOUT_MS = 2 * 60 * 1000;

/**
 * How long registering the certificate may take: macOS and Windows wait
 * for the user to answer their dialog.
 */
export const RESTD_TRUST_TIMEOUT_MS = 11 * 60 * 1000;

const RUN_ACTION = "restd.run_action";

/**
 * @param answer What an action that leaves a deployment answered.
 *
 * @returns The deployment.
 */
const deploymentOf = (answer: IRestdAnswer): IRestdDeployment => {
    if (answer.deployment === null) {
        throw new McpToolError(RUN_ACTION,
            `${RUN_ACTION} answered without deployment.`);
    }

    return answer.deployment;
};

/** The `restd.*` tools, as typed calls. */
export interface IRestdApi {
    getStatus(): Promise<IRestdDeployment[]>;
    configure(options: IRestdConfigureOptions): Promise<IRestdSetup>;
    start(directory: string): Promise<IRestdDeployment>;
    stop(directory: string): Promise<IRestdDeployment>;
    delete(directory: string, connectionId?: string): Promise<string>;
    certificateStatus(): Promise<IRestdCertificateStatus>;
    trustCertificate(): Promise<IRestdCertificateTrust>;
}

/** The REST Daemon tools of the MariaDB MCP server. */
export class RestdApi implements IRestdApi {
    /**
     * @param caller Calls the tools.
     * @param log The MariaDB output channel, where a mariadb-restd install
     *            is logged as the shell's is.
     */
    public constructor(
        private readonly caller: IToolCaller,
        private readonly log?: (message: string) => void,
    ) { }

    /**
     * @returns Every deployment the server knows of: the sandboxes' and
     *          those set up for other servers, running or not.
     */
    public async getStatus(): Promise<IRestdDeployment[]> {
        return await this.#status<IRestdDeployment[]>("deployments");
    }

    /**
     * Sets a daemon up for a server and starts it: configuring the REST
     * metadata where there is none, and installing mariadb-restd
     * `MINIMUM_RESTD_VERSION` where none that new is installed.
     *
     * @param options What to set up.
     *
     * @returns The new deployment.
     */
    public async configure(
        options: IRestdConfigureOptions,
    ): Promise<IRestdSetup> {
        const answer = await this.#run("configure", {
            connection_id: options.connectionId,
            ...(options.password === undefined
                ? {} : { password: options.password }),
            ...(options.sandboxPort === undefined
                ? {} : { sandbox_port: options.sandboxPort }),
            ...(options.port === undefined ? {} : { port: options.port }),
            ...(options.metadataSchema === undefined
                ? {} : { metadata_schema: options.metadataSchema }),
            restd_version: MINIMUM_RESTD_VERSION,
        }, RESTD_SETUP_TIMEOUT_MS);
        const setup: IRestdSetup = {
            ...deploymentOf(answer),
            installed: answer.installed === true,
            setup_output: answer.setup_output ?? "",
            ...(answer.install_output === undefined
                ? {} : { install_output: answer.install_output }),
        };
        // The plugin writes its lines in the shape installer.ts gives the
        // shell's install (`Installing ... with <url>.`, `Running the
        // installer: ...`, `  installer: <line>`, `The installer exited
        // ...`), so one channel line each reads as the shell's does.
        for (const line of (setup.install_output ?? "").split("\n")) {
            if (line !== "") {
                this.log?.(line);
            }
        }

        return setup;
    }

    /**
     * Starts a deployment's daemon; nothing happens where it runs already.
     *
     * @param directory The deployment.
     *
     * @returns It, started.
     */
    public async start(directory: string): Promise<IRestdDeployment> {
        return deploymentOf(await this.#run("start", { directory },
            RESTD_LIFECYCLE_TIMEOUT_MS));
    }

    /**
     * Stops a deployment's daemon; nothing happens where it is stopped.
     *
     * @param directory The deployment.
     *
     * @returns It, stopped.
     */
    public async stop(directory: string): Promise<IRestdDeployment> {
        return deploymentOf(await this.#run("stop", { directory },
            RESTD_LIFECYCLE_TIMEOUT_MS));
    }

    /**
     * @returns Whether this system trusts the one HTTPS certificate every
     *          REST Daemon here serves. Makes nothing.
     */
    public async certificateStatus(): Promise<IRestdCertificateStatus> {
        return await this.#status<IRestdCertificateStatus>("certificate");
    }

    /**
     * Has this system trust the REST Daemons' HTTPS certificate: macOS and
     * Windows ask the user to confirm in a dialog of their own.
     *
     * @returns What was done; nothing where it was trusted already.
     */
    public async trustCertificate(): Promise<IRestdCertificateTrust> {
        const { certificate } = await this.#run("trust_certificate", {},
            RESTD_TRUST_TIMEOUT_MS);
        if (certificate === null) {
            throw new McpToolError(RUN_ACTION,
                `${RUN_ACTION} answered without certificate.`);
        }

        return certificate;
    }

    /**
     * Stops a daemon and deletes its deployment.
     *
     * @param directory The deployment.
     * @param connectionId A connection to its server, to drop the account
     *                     the setup created with. Left out, only the
     *                     folder goes: for a sandbox about to be deleted.
     *
     * @returns The server's confirmation.
     */
    public async delete(
        directory: string,
        connectionId?: string,
    ): Promise<string> {
        const { message } = await this.#run("delete", {
            directory,
            ...(connectionId === undefined
                ? { drop_accounts: false } : { connection_id: connectionId }),
        }, RESTD_LIFECYCLE_TIMEOUT_MS);

        return message;
    }

    async #status<T>(detail: "deployments" | "certificate"): Promise<T> {
        const name = "restd.get_status";

        return decodeMember<T>(name,
            await this.caller.callTool(name, { detail }), detail);
    }

    async #run(
        action: "configure" | "start" | "stop" | "delete"
            | "trust_certificate",
        args: Record<string, unknown>,
        timeoutMs: number,
    ): Promise<IRestdAnswer> {
        return decodeObject<IRestdAnswer>(RUN_ACTION,
            await this.caller.callTool(RUN_ACTION, { action, ...args },
                timeoutMs));
    }
}
