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

import type { Readable } from "node:stream";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
    getDefaultEnvironment, StdioClientTransport,
} from "@modelcontextprotocol/sdk/client/stdio.js";
import { ListToolsResultSchema } from "@modelcontextprotocol/sdk/types.js";

import { version } from "../../package.json";
import type { McpServerCommand } from "../shell/mcpServer.js";
import { LineReader } from "../shell/lineReader.js";
import type { IToolInfo } from "./mariaDbApi.js";
import type { IToolResult } from "./protocol.js";
import type { IMcpConnection, IMcpConnector } from "./session.js";
import { errorText } from "../text.js";

/** How many of the server's last stderr lines a start failure quotes. */
const STDERR_LINES_KEPT = 5;

/**
 * Identifies this extension to the server during the handshake. MCP requires
 * a name and a version there; the server only logs them, so the version is
 * the extension's own, read from package.json when the bundle is built.
 */
const CLIENT_INFO = { name: "mariadb-vscode", version };

/** The prefix of the variables the shell and its plugins read. */
const SHELL_VARIABLE_PREFIX = "MARIADB_";

/**
 * The environment the server is started with.
 *
 * Given no `env`, the SDK passes on only a handful of variables (HOME, PATH
 * and the like), which drops the MARIADB_* ones the shell reads its plugin
 * path and the REST Daemon proxy settings from - and the shell reads those
 * nowhere else. The rest of the extension host's environment (Electron's,
 * VS Code's) is none of the server's business, so it stays behind.
 *
 * Names are matched without regard to case on Windows, whose environment
 * is case-insensitive, and values that look like exported shell functions
 * are skipped, as the SDK skips them.
 *
 * @returns The SDK's default variables plus every MARIADB_* one.
 */
export const serverEnvironment = (): Record<string, string> => {
    const env = getDefaultEnvironment();
    const windows = process.platform === "win32";
    for (const [name, value] of Object.entries(process.env)) {
        const key = windows ? name.toUpperCase() : name;
        if (key.startsWith(SHELL_VARIABLE_PREFIX) && value !== undefined
            && !value.startsWith("()")) {
            env[name] = value;
        }
    }

    return env;
};

/**
 * The real connector, backed by the MCP SDK's stdio transport.
 *
 * The transport spawns the shell itself and owns its stdin and stdout,
 * which carry the protocol; only stderr is ours to read, and it is where
 * the server's log output arrives.
 *
 * @returns A connector that starts servers with the MCP SDK.
 */
export const createSdkConnector = (): IMcpConnector => {
    return {
        open: async (
            command: McpServerCommand,
            onLog: (line: string) => void,
        ): Promise<IMcpConnection> => {
            const transport = new StdioClientTransport({
                command: command.command,
                args: [...command.args],
                env: serverEnvironment(),
                stderr: "pipe",
            });

            // Attached before the process exists: the SDK hands out a
            // stream up front for exactly this, and a server that dies
            // while starting says why on stderr, before any handshake.
            const recent: string[] = [];
            const reader = new LineReader((line) => {
                recent.push(line);
                if (recent.length > STDERR_LINES_KEPT) {
                    recent.shift();
                }
                onLog(line);
            });
            // Typed as a bare Stream by the SDK, but `stderr: "pipe"` above
            // makes it a readable PassThrough onto the process's stderr.
            const stderr = transport.stderr as Readable | null;
            stderr?.setEncoding("utf8");
            stderr?.on("data", (chunk: string) => {
                reader.push(chunk);
            });

            const client = new Client(CLIENT_INFO, { capabilities: {} });
            try {
                await client.connect(transport);
            } catch (error) {
                reader.flush();
                const message = errorText(error);
                const said = recent.length > 0
                    ? ` Its last output: ${recent.join(" | ")}`
                    : "";
                throw new Error(
                    `The MCP server did not start (${command.command}): `
                    + `${message}.${said}`,
                );
            }

            // Only a close nobody asked for is news: the calls that follow
            // will all fail, and this is the line that says why.
            let closing = false;
            client.onclose = () => {
                if (!closing) {
                    onLog("The MCP server exited unexpectedly. Run "
                        + "'MariaDB: Restart MCP Server' to start it again.");
                }
            };

            return {
                callTool: async (
                    name: string,
                    args: Record<string, unknown>,
                    timeoutMs?: number,
                ): Promise<IToolResult> => {
                    return await client.callTool(
                        { name, arguments: args },
                        undefined,
                        timeoutMs === undefined ? undefined : { timeout: timeoutMs },
                    ) as IToolResult;
                },

                listTools: async (): Promise<IToolInfo[]> => {
                    const tools: IToolInfo[] = [];
                    let cursor: string | undefined;
                    // Asked with a plain request, not client.listTools():
                    // that caches the tools' output schemas and task
                    // modes, after which every callTool is checked
                    // against them - and each page clears the last one's.
                    do {
                        const page = await client.request({
                            method: "tools/list",
                            ...(cursor === undefined
                                ? {} : { params: { cursor } }),
                        }, ListToolsResultSchema);
                        tools.push(...page.tools.map((tool) => {
                            return { name: tool.name, arguments: Object.keys(
                                tool.inputSchema.properties ?? {}) };
                        }));
                        // An empty cursor would ask for the same page again.
                        cursor = page.nextCursor || undefined;
                    } while (cursor !== undefined);

                    return tools;
                },

                close: async (): Promise<void> => {
                    closing = true;
                    await client.close();
                    reader.flush();
                },
            };
        },
    };
};
