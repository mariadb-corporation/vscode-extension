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
 * What the msm e2e tests share: a shell configuration home of their own
 * and tables written into a project's development script.
 */

import { execFileSync } from "node:child_process";
import {
    existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { IMsmSchemaEditResult } from "../../mcp/msmApi.js";
import { createSdkConnector } from "../../mcp/sdkConnector.js";
import type { IMcpConnection } from "../../mcp/session.js";
import { documentOf } from "../../modeler/modelFormat.js";

/** A shell configuration home, and the shells started with it. */
export interface IShellHome {
    home: string;
    /** Its plugins folder, which the shells load: a test's plugin goes in. */
    plugins: string;
    /** Where the projects are made. */
    projects: string;
    /**
     * Starts a shell as an MCP server with this home.
     *
     * @param args The server's arguments.
     */
    open(args: string[]): Promise<IMcpConnection>;
}

/** The plugins a shell home links, from a mariadb-shell-plugins checkout. */
const SHELL_PLUGINS = ["mcp_plugin", "rest_plugin", "msm_plugin"];

/**
 * Makes a shell configuration home in a temporary folder, whose plugins
 * are a mariadb-shell-plugins checkout (MARIADB_SHELL_PLUGINS, else the
 * one next to this repository), and sets the mariadb-lsp msm uses.
 *
 * @param prefix The temporary folder's name prefix.
 * @param shell The shell binary.
 * @param lsp The mariadb-lsp binary.
 * @param allowProjects Whether a server without `--gui` (an agent's) may
 *                      reach the projects folder.
 *
 * @returns The home.
 */
export const makeShellHome = (prefix: string, shell: string, lsp: string,
    allowProjects = false): IShellHome => {
    const home = mkdtempSync(join(tmpdir(), prefix));
    const plugins = join(home, "plugins");
    mkdirSync(plugins, { recursive: true });
    const repo = resolve(process.env.MARIADB_SHELL_PLUGINS
        ?? join(__dirname, "../../../..", "mariadb-shell-plugins"));
    for (const plugin of SHELL_PLUGINS) {
        symlinkSync(join(repo, plugin), join(plugins, plugin));
    }
    const projects = join(home, "projects");
    if (allowProjects) {
        mkdirSync(projects);
    }
    // An inherited plugins path is searched instead of the home's plugins:
    // the home's go first, and a plugins checkout there is left out.
    const inherited = process.env.MARIADB_SHELL_PLUGINS_PATH;
    const env: Record<string, string> = {
        MARIADB_SHELL_USER_CONFIG_HOME: home,
        ...inherited === undefined ? {} : {
            MARIADB_SHELL_PLUGINS_PATH: [plugins,
                ...inherited.split(":").filter((folder) => {
                    return folder !== "" && !SHELL_PLUGINS.some((plugin) => {
                        return existsSync(join(folder, plugin));
                    });
                })].join(":"),
        },
    };
    execFileSync(shell, ["--", "mcp", "setup", `--lspPath=${lsp}`,
        ...allowProjects ? [`--addPaths=${projects}`] : []],
    { env: { ...process.env, ...env } });

    return {
        home,
        plugins,
        projects,
        open: (args) => {
            return createSdkConnector().open({
                command: "/usr/bin/env",
                args: [...Object.entries(env).map(([key, value]) => {
                    return `${key}=${value}`;
                }), shell, ...args],
            }, () => { /* the shell's log is not checked */ });
        },
    };
};

/**
 * Writes SQL into a development script below its MSM Section 140 banner
 * (the `-- ###` line that closes it), as a user writes tables there.
 *
 * @param script The development script.
 * @param sql What to write.
 */
export const addToSection140 = (script: string, sql: string): void => {
    const text = readFileSync(script, "utf8");
    const banner = text.indexOf("MSM Section 140");
    const closing = text.indexOf("\n-- ###", banner);
    if (banner < 0 || closing < 0) {
        throw new Error("No MSM Section 140 banner in the script.");
    }
    const end = text.indexOf("\n", closing + 1);
    writeFileSync(script, `${text.slice(0, end)}\n${sql}${text.slice(end)}`);
};

/**
 * @param result What an msm edit answered.
 *
 * @returns The snapshot's hash in its rows, for the next edit.
 */
export const hashOf = (result: IMsmSchemaEditResult): string => {
    const hash = documentOf(result.rows[0]!).source_hash;
    if (typeof hash !== "string") {
        throw new Error("The edit's snapshot has no source_hash.");
    }

    return hash;
};
