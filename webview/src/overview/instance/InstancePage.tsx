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

import { useState } from "preact/hooks";

import {
    formatDuration,
    runningSince,
    type IInstanceInfo,
} from "../../../../src/overview/instance/instanceModel.js";
import type { IInstancePageRef }
    from "../../../../src/overview/overviewProtocol.js";
import { CollapsibleSection } from "../CollapsibleSection.js";
import {
    pageConnection,
    useSubPageMessages,
    type ISubPageProps,
} from "../pages.js";

/**
 * The Database Instance page of a connection: what MySQL Workbench's
 * Server Status page showed of a server, in collapsible sections. So far
 * the server's identity, read once as the page opens.
 */

/** What the page knows of the server: nothing yet, what was read, or why not. */
interface IInstanceState {
    info?: IInstanceInfo;
    failed?: string;
}

/** The ids of the page's sections, kept collapsed per workspace. */
const STATUS_SECTION = "instance.status";

/**
 * @param info What was read.
 *
 * @returns The header's rows: a label and its value, `n/a` where the
 *          server did not say.
 */
export const infoRows = (info: IInstanceInfo): Array<[string, string]> => {
    const since = runningSince(info);
    const pair = (first?: string, second?: string): string | undefined => {
        return first === undefined ? undefined
            : second === undefined ? first : `${first} (${second})`;
    };

    const rows: Array<[string, string | undefined]> = [
        ["Host", info.hostname],
        ["Socket", info.socket],
        ["Port", info.port],
        ["Version", pair(info.version, info.versionComment)],
        ["Compiled For", pair(info.compileOs, info.compileMachine)],
        ["Running Since", since === undefined ? undefined
            : `${since.toLocaleString()} (${
                formatDuration(info.uptime ?? 0)})`],
    ];

    return rows.map(([label, value]) => { return [label, value ?? "n/a"]; });
};

/**
 * The page.
 *
 * @param props What every sub-page is handed.
 *
 * @returns The page.
 */
export const InstancePage = (
    props: ISubPageProps<IInstancePageRef>,
): preact.JSX.Element => {
    const { page, pageKey, snapshot, collapsed, setCollapsed, send } = props;
    const [state, setState] = useState<IInstanceState>({});
    const connection = pageConnection(page, snapshot);

    useSubPageMessages(pageKey, (message) => {
        if (message.type === "instanceInfo") {
            setState({ info: message.info });
        } else {
            // What was read before stays, beside why it is stale.
            setState((last) => { return { ...last, failed: message.message }; });
        }
    });

    const status = state.failed !== undefined ? "failed"
        : state.info === undefined ? "connecting" : "running";

    return (
        <div class="overview-instance">
            <CollapsibleSection
                title="Server Status"
                collapsed={collapsed[STATUS_SECTION] ?? false}
                onToggle={(isCollapsed) => {
                    setCollapsed(STATUS_SECTION, isCollapsed);
                }}
            >
                <div class="instance-header">
                    <span class={"instance-icon overview-icon-"
                        + (connection?.icon ?? "connectionMariaDB")} />
                    <div class="instance-identity">
                        <div class="instance-label">Connection Name</div>
                        <div class="instance-name">
                            {connection?.caption ?? connection?.address
                                ?? page.connection.uri}
                        </div>
                        {state.info !== undefined && (
                            <dl class="instance-info">
                                {infoRows(state.info).map(([label, value]) => {
                                    return [
                                        <dt key={`${label}:label`}>
                                            {label}:
                                        </dt>,
                                        <dd key={`${label}:value`}>{value}</dd>,
                                    ];
                                })}
                            </dl>
                        )}
                    </div>
                    <div class={`instance-status ${status}`}>
                        <div class="instance-status-line">
                            <span class="instance-dot" />
                            <span class="instance-status-text">
                                {{
                                    running: "Running",
                                    connecting: "Connecting...",
                                    failed: "Not Reachable",
                                }[status]}
                            </span>
                        </div>
                        {state.failed !== undefined && (
                            <>
                                <p class="instance-failed">{state.failed}</p>
                                <button
                                    type="button"
                                    class="instance-retry"
                                    onClick={() => {
                                        setState({});
                                        send({ type: "retry" });
                                    }}
                                >
                                    Retry
                                </button>
                            </>
                        )}
                    </div>
                </div>
            </CollapsibleSection>
        </div>
    );
};
