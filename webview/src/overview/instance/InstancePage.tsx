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
    type FeatureState,
    type IInstanceInfo,
} from "../../../../src/overview/instance/instanceModel.js";
import {
    pointsWithin,
    STATUS_INTERVAL,
    type IStatusPoint,
} from "../../../../src/overview/instance/instanceStatus.js";
import type { IInstancePageRef }
    from "../../../../src/overview/overviewProtocol.js";
import { CollapsibleSection } from "../CollapsibleSection.js";
import {
    pageConnection,
    useSubPageMessages,
    type ISubPageProps,
} from "../pages.js";
import { PollMark } from "../PollMark.js";
import { StatusCards } from "./StatusCards.js";

/**
 * The Database Instance page of a connection: what MySQL Workbench's
 * Server Status page showed of a server, in collapsible sections: its
 * identity, features and directories, read once as the page opens, and its
 * live status, polled by the host from when the page opens until the tab
 * that opened it closes.
 */

/** What the page knows of the server: nothing yet, what was read, or why not. */
interface IInstanceState {
    info?: IInstanceInfo;
    failed?: string;
}

/** What the pause button says while the status is polled. */
const POLLING_LABEL = "Polling the server's status every "
    + `${String(STATUS_INTERVAL / 1000)} seconds. Click to pause.`;

/** The ids of the page's sections, as their collapsed state is kept. */
const STATUS_SECTION = "instance.status";
const DIRECTORIES_SECTION = "instance.directories";
const FEATURES_SECTION = "instance.features";

/**
 * The live status: what the host kept and sent, why it last failed, and
 * whether its poll was stopped (on the connection's tile).
 */
interface IStatusState {
    points: IStatusPoint[];
    failed?: string;
    stopped?: boolean;
}

/**
 * A row with a dot: green on, gray off, none where the server did not say.
 *
 * @param props `state`; `label`; `value`, what it says beside.
 *
 * @returns The row.
 */
const StateRow = (props: {
    state?: FeatureState;
    label: string;
    value?: string;
}): preact.JSX.Element => {
    const { state, label, value } = props;

    return (
        <>
            <dt>{label}:</dt>
            <dd>
                {state !== undefined && (
                    <span class={`instance-state ${state.replace("/", "")}`}>
                        {state !== "n/a" && <span class="instance-state-dot" />}
                        {{ on: "On", off: "Off", "n/a": "n/a" }[state]}
                    </span>
                )}
                {value !== undefined && (
                    <span class="instance-state-value">{value}</span>
                )}
            </dd>
        </>
    );
};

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
    const [status, setStatus] = useState<IStatusState>({ points: [] });
    const connection = pageConnection(page, snapshot);
    const name = connection?.caption ?? connection?.address
        ?? page.connection.uri;

    useSubPageMessages(pageKey, (message) => {
        switch (message.type) {
            case "instanceInfo": {
                setState({ info: message.info });
                break;
            }

            case "instanceFailed": {
                // What was read before stays, beside why it is stale.
                setState((last) => {
                    return { ...last, failed: message.message };
                });
                break;
            }

            case "statusHistory": {
                setStatus({ points: message.points });
                break;
            }

            case "statusPoint": {
                const { point } = message;
                setStatus((last) => {
                    return { points: pointsWithin([...last.points, point],
                        point.at) };
                });
                break;
            }

            case "statusFailed": {
                setStatus((last) => {
                    return { ...last, failed: message.message };
                });
                break;
            }

            case "statusStopped": {
                setStatus((last) => {
                    return { points: last.points, stopped: true };
                });
                break;
            }

            default: {
                break;
            }
        }
    });

    /**
     * @param section A section's id.
     * @param startCollapsed Whether it starts collapsed, until the user
     *        expands it.
     *
     * @returns Whether it is collapsed, and what collapses it.
     */
    const toggle = (section: string, startCollapsed = false): {
        collapsed: boolean;
        onToggle(isCollapsed: boolean): void;
    } => {
        return {
            collapsed: collapsed[section] ?? startCollapsed,
            onToggle: (isCollapsed) => { setCollapsed(section, isCollapsed); },
        };
    };

    const reachable = state.failed !== undefined ? "failed"
        : state.info === undefined ? "connecting" : "running";

    return (
        <div class="overview-instance">
            <CollapsibleSection
                title="Server Status"
                {...toggle(STATUS_SECTION)}
            >
                {/* What the server is on the left, how it does on the right. */}
                <div class="instance-columns">
                    <div class="instance-column">
                        <div class="instance-title">
                            <span class={"instance-icon overview-icon-"
                                + (connection?.icon ?? "connectionMariaDB")} />
                            <div class="instance-identity">
                                <div class="instance-label">Connection Name</div>
                                <div class="instance-name" title={name}>
                                    {name}
                                </div>
                            </div>
                        </div>
                        {state.info !== undefined && (
                            <>
                                <dl class="instance-info">
                                    {infoRows(state.info).map(([label, value]) => {
                                        return (
                                            <StateRow key={label} label={label}
                                                value={value} />
                                        );
                                    })}
                                </dl>
                                <CollapsibleSection
                                    title="Server Directories"
                                    minor
                                    {...toggle(DIRECTORIES_SECTION, true)}
                                >
                                    <dl class="instance-info">
                                        {state.info.directories.map((directory) => {
                                            return (
                                                <StateRow
                                                    key={directory.name}
                                                    label={directory.name}
                                                    state={directory.state}
                                                    value={directory.path ?? "n/a"}
                                                />
                                            );
                                        })}
                                    </dl>
                                </CollapsibleSection>
                                <CollapsibleSection
                                    title="Available Server Features"
                                    minor
                                    {...toggle(FEATURES_SECTION, true)}
                                >
                                    <dl class="instance-info">
                                        {state.info.features.map((feature) => {
                                            return (
                                                <StateRow
                                                    key={feature.name}
                                                    label={feature.name}
                                                    state={feature.state}
                                                    value={feature.detail}
                                                />
                                            );
                                        })}
                                    </dl>
                                </CollapsibleSection>
                            </>
                        )}
                    </div>
                    <div class="instance-column">
                        <div class={`instance-status ${reachable}`}>
                            <div class="instance-status-line">
                                <span class="instance-dot" />
                                <span class="instance-status-text">
                                    {{
                                        running: "Running",
                                        connecting: "Connecting...",
                                        failed: "Not Reachable",
                                    }[reachable]}
                                </span>
                                {/* The live status: polled, or paused. */}
                                <PollMark
                                    paused={status.stopped === true}
                                    label={status.stopped === true
                                        ? "Resume polling the server's status"
                                        : POLLING_LABEL}
                                    onClick={() => {
                                        if (status.stopped === true) {
                                            setStatus((last) => {
                                                return { points: last.points };
                                            });
                                            send({ type: "resumeStatus" });
                                        } else {
                                            send({ type: "pauseStatus" });
                                        }
                                    }}
                                />
                                {status.stopped === true && (
                                    <span class="instance-paused">Paused</span>
                                )}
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
                        <StatusCards
                            points={status.points}
                            failed={status.failed}
                        />
                    </div>
                </div>
            </CollapsibleSection>
        </div>
    );
};
