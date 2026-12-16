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
import type {
    IInstancePageRef,
    OverviewWebviewMessage,
} from "../../../../src/overview/overviewProtocol.js";
import { EditButton } from "../../msm/ProjectInformation.js";
import { post } from "../../vscodeApi.js";
import { CollapsibleSection } from "../CollapsibleSection.js";
import { SchemasSection } from "./SchemasSection.js";
import {
    pageConnection,
    sectionToggle,
    useSubPageMessages,
    type ISubPageProps,
} from "../pages.js";
import { PollMark } from "../PollMark.js";
import { StatusCards } from "./StatusCards.js";
import { StatusDonuts } from "./StatusDonuts.js";
import { UsersSection } from "./UsersSection.js";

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

/**
 * @param status The live status.
 *
 * @returns What its pause button says.
 */
const statusLabel = (status: IStatusState): string => {
    if (status.denied !== undefined) {
        return "You lack the privileges to read the server's status: "
            + `${status.denied.replace(/\.$/u, "")}. Click to try again.`;
    }

    return status.stopped === true ? "Resume polling the server's status"
        : POLLING_LABEL;
};

/** What the pause button says while the server is not reached. */
const UNREACHED_LABEL = "The server's status is polled once the server "
    + "is reached.";

/** The ids of the page's sections, as their collapsed state is kept. */
const STATUS_SECTION = "instance.status";
const DIRECTORIES_SECTION = "instance.directories";
const FEATURES_SECTION = "instance.features";
const SCHEMAS_SECTION = "instance.schemas";
const USERS_SECTION = "instance.users";

/**
 * The live status: what the host kept and sent, and whether its poll was
 * stopped (on the connection's tile). A failed read makes the server Not
 * Reachable, why only as its state's tooltip.
 */
interface IStatusState {
    points: IStatusPoint[];
    stopped?: boolean;
    /** Why the user may not read it: the poll stopped. */
    denied?: string;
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
    const { page, pageKey, snapshot, send } = props;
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

            // The server could not be read, or a failed poll stopped the
            // live status: Not Reachable, until Connect.
            case "instanceFailed":
            case "statusFailed": {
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

            case "statusDenied": {
                setStatus((last) => {
                    return { points: last.points, denied: message.message };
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

    // Not polled, for the user's stop or a privilege lacking: the pause
    // button starts it again.
    const halted = status.stopped === true || status.denied !== undefined;
    const reachable = state.failed !== undefined ? "failed"
        : state.info === undefined ? "connecting" : "running";

    return (
        <div class="overview-instance">
            <CollapsibleSection
                title="Server Status"
                {...sectionToggle(props, STATUS_SECTION)}
                actions={
                    <>
                        {status.denied !== undefined && (
                            <span class="instance-denied"
                                data-tooltip={status.denied}>
                                Missing privileges to read the server's status
                            </span>
                        )}
                        {/* The live status: polled, paused or denied. */}
                        <PollMark
                            class="instance-poll-mark"
                            paused={status.stopped === true}
                            denied={status.denied !== undefined}
                            disabled={reachable !== "running"}
                            label={reachable === "running"
                                ? statusLabel(status)
                                : UNREACHED_LABEL}
                            onClick={() => {
                                if (halted) {
                                    setStatus((last) => {
                                        return { points: last.points };
                                    });
                                    send({ type: "resumeStatus" });
                                } else {
                                    send({ type: "pauseStatus" });
                                }
                            }}
                        />
                    </>
                }
            >
                {/* What the server is on the left, how it does on the right. */}
                <div class="instance-columns">
                    <div class="instance-column">
                        <div class="page-title">
                            <span class={"page-icon overview-icon-"
                                + (connection?.icon ?? "connectionMariaDB")} />
                            <div class="page-identity">
                                <div class="instance-label-line">
                                    <span class="page-label">
                                        Connection
                                        <EditButton label="Edit Connection"
                                            onClick={() => {
                                                post<OverviewWebviewMessage>({
                                                    type: "connectionAction",
                                                    action: "edit",
                                                    connection: page.connection,
                                                });
                                            }} />
                                    </span>
                                    <span
                                        class={`instance-status ${reachable}`}
                                        data-tooltip={state.failed}
                                    >
                                        <span class="instance-status-text">
                                            {{
                                                running: "Running",
                                                connecting: "Connecting...",
                                                failed: "Not Reachable",
                                            }[reachable]}
                                        </span>
                                        <span class="instance-dot" />
                                    </span>
                                </div>
                                <div class="page-name" data-tooltip={name}>
                                    {name}
                                </div>
                            </div>
                        </div>
                        {state.failed !== undefined && (
                            <div class="instance-unreachable">
                                <button
                                    type="button"
                                    class="instance-connect"
                                    onClick={() => {
                                        setState({});
                                        send({ type: "retry" });
                                    }}
                                >
                                    Connect
                                </button>
                            </div>
                        )}
                        {state.info !== undefined && (
                            <>
                                <dl class="page-facts">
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
                                    {...sectionToggle(props, DIRECTORIES_SECTION, true)}
                                >
                                    <dl class="page-facts">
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
                                    {...sectionToggle(props, FEATURES_SECTION, true)}
                                >
                                    <dl class="page-facts">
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
                        <StatusCards
                            points={status.points}
                        >
                            <StatusDonuts latest={status.points.at(-1)} />
                        </StatusCards>
                    </div>
                </div>
            </CollapsibleSection>
            <SchemasSection
                pageKey={pageKey}
                reached={reachable === "running" ? state.info : undefined}
                {...sectionToggle(props, SCHEMAS_SECTION)}
                send={send}
            />
            <UsersSection
                pageKey={pageKey}
                reached={reachable === "running" ? state.info : undefined}
                // Collapsed until the user expands it: listed only then.
                {...sectionToggle(props, USERS_SECTION, true)}
                send={send}
            />
        </div>
    );
};
