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

import {
    folderContents,
    type IOverviewConnection,
    type IOverviewDeployment,
    type IOverviewSnapshot,
} from "../../../src/overview/overviewModel.js";
import {
    connectionKey,
    type IOverviewConnectionRef,
    type OverviewConnectionAction,
    type OverviewPageRef,
    type OverviewWebviewMessage,
} from "../../../src/overview/overviewProtocol.js";
import { openMenuBelow, type IContextMenuItem } from "../contextMenu.js";
import { post } from "../vscodeApi.js";
import { Section, type IListing } from "./Section.js";
import { Tile } from "./Tile.js";

/**
 * The overview's home page, as the MySQL Shell's DB Connection Overview
 * was: a welcome text that can be closed, and a tile for each connection
 * and folder of the folder shown, with a breadcrumb above to go back up;
 * below them the deployments, the same way. A connection's tile opens its
 * Database Instance page; hovering it shows its actions - its menu, a new
 * notebook and a new SQL editor.
 */

/** The welcome text, the first line of the MySQL Shell's. */
export const GREETING =
    "Welcome to the MariaDB Shell for VS Code extension.";

/** What a connection's More Actions menu offers, in order; `{}` divides. */
const CONNECTION_MENU: Array<{ label?: string;
    action?: OverviewConnectionAction; }> = [
    { label: "Edit Connection…", action: "edit" },
    { label: "Copy Connection URI", action: "copyUri" },
    {},
    { label: "Delete Connection…", action: "delete" },
];

/**
 * @param connection A connection.
 *
 * @returns The two halves of what identifies it.
 */
export const refOf = (connection: IOverviewConnection): IOverviewConnectionRef => {
    return { uri: connection.uri, kind: connection.kind };
};

/**
 * @param connection A connection.
 *
 * @returns The line under its tile's caption: its address where the
 *          caption replaces it, and whether it is shared with MCP clients
 *          or the default.
 */
const descriptionOf = (connection: IOverviewConnection): string => {
    const parts = [
        ...(connection.caption === undefined ? [] : [connection.address]),
        ...(connection.kind === "mcp" ? ["MCP"] : []),
        ...(connection.isDefault ? ["default"] : []),
    ];

    return parts.length === 0 ? "Database Connection" : parts.join(" · ");
};

/**
 * @param deployment A sandbox.
 *
 * @returns Its menu, as the host worked it out: each group of commands -
 *          the sandbox's, then each REST Daemon's - divided from the next.
 */
const deploymentMenu = (deployment: IOverviewDeployment): IContextMenuItem[] => {
    return deployment.menu.filter((group) => { return group.length > 0; })
        .flatMap((group, index) => {
            return [
                ...(index === 0 ? [] : [{}]),
                ...group.map((entry): IContextMenuItem => {
                    return {
                        label: entry.title,
                        onClick: () => {
                            post<OverviewWebviewMessage>({
                                type: "deploymentCommand",
                                command: entry.command,
                                port: deployment.port,
                                ...(entry.directory === undefined
                                    ? {} : { directory: entry.directory }),
                            });
                        },
                    };
                }),
            ];
        });
};

/**
 * @param deployment A sandbox.
 *
 * @returns Its icon's classes: its row's codicon, `~spin` made the
 *          codicon modifier.
 */
const deploymentIcon = (deployment: IOverviewDeployment): string => {
    const [id, modifier] = deployment.icon.split("~");

    return `codicon codicon-${id ?? ""}`
        + (modifier === undefined ? "" : ` codicon-modifier-${modifier}`);
};

/**
 * @param section One of the home page's sections.
 *
 * @returns Its element's id.
 */
export const sectionId = (section: "connections" | "deployments"): string => {
    return `overview-${section}`;
};

/** What the home page shows, and what it does, from the overview's state. */
export interface IHomePageProps {
    showGreeting: boolean;
    /** The welcome text was closed. */
    onCloseGreeting(): void;
    connections: IListing<IOverviewSnapshot>;
    deployments: IListing<IOverviewDeployment[]>;
    /** The folder each section shows. */
    shown: string;
    shownDeployments: string;
    setFolder(folder: string): void;
    setDeploymentFolder(folder: string): void;
    /** Opens a sub-page: a connection tile's click. */
    openPage(page: OverviewPageRef): void;
    /**
     * The connections whose live status is polled, by `connectionKey`: their
     * tiles carry a mark that stops it.
     */
    polling: ReadonlySet<string>;
}

/**
 * The home page.
 *
 * @param props What it shows and does.
 *
 * @returns The page.
 */
export const HomePage = (props: IHomePageProps): preact.JSX.Element => {
    const { showGreeting, connections, deployments, shown, shownDeployments,
        setFolder, setDeploymentFolder } = props;
    const snapshot = connections.data;

    const openSqlEditor = (connection: IOverviewConnection): void => {
        post<OverviewWebviewMessage>({
            type: "open",
            connection: refOf(connection),
            editor: "script",
        });
    };

    const openNotebook = (connection: IOverviewConnection): void => {
        post<OverviewWebviewMessage>({
            type: "open",
            connection: refOf(connection),
            editor: "notebook",
        });
    };

    const openMenu = (
        connection: IOverviewConnection,
        anchor: HTMLElement,
    ): void => {
        openMenuBelow(anchor, CONNECTION_MENU.map((entry): IContextMenuItem => {
            const { label, action } = entry;

            return action === undefined ? {} : {
                label,
                onClick: () => {
                    post<OverviewWebviewMessage>({
                        type: "connectionAction",
                        action,
                        connection: refOf(connection),
                    });
                },
            };
        }));
    };

    return (
        <div class="overview">
            {showGreeting && (
                <section class="overview-greeting">
                    <div class="overview-greeting-heading">
                        <span class="overview-logo" aria-hidden="true" />
                        <h1 class="overview-title">
                            <span class="overview-title-product">MariaDB Shell</span>
                            {" "}
                            <span class="overview-title-workbench">Workbench</span>
                        </h1>
                    </div>
                    <p class="overview-description">{GREETING}</p>
                    <button
                        type="button"
                        class="overview-close"
                        data-tooltip="Close Greeting"
                        aria-label="Close Greeting"
                        onClick={props.onCloseGreeting}
                    >
                        <span class="overview-icon-close" />
                    </button>
                </section>
            )}

            <Section
                id={sectionId("connections")}
                title="Database Connections"
                noun="connections"
                shown={shown}
                go={setFolder}
                listing={connections}
                contents={snapshot === undefined ? undefined : folderContents(
                    snapshot.connections, shown, snapshot.customFolders,
                    snapshot.folderColors)}
                folderDescription="Connection Folder"
                item={(connection) => {
                    return (
                        <Tile
                            key={`${connection.kind}:${connection.uri}`}
                            variant="connection"
                            caption={connection.caption ?? connection.address}
                            description={descriptionOf(connection)}
                            icon={`overview-icon-${connection.icon}`}
                            color={connection.color}
                            title={connection.uri}
                            onOpen={() => {
                                props.openPage({
                                    kind: "instance",
                                    connection: refOf(connection),
                                });
                            }}
                            badge={props.polling.has(connectionKey(connection))
                                ? {
                                    label: "Polling the server's status "
                                        + "every 3 seconds. Click to stop.",
                                    onClick: () => {
                                        post<OverviewWebviewMessage>({
                                            type: "stopPolling",
                                            connection: refOf(connection),
                                        });
                                    },
                                }
                                : undefined}
                            actions={{
                                onMenu: (anchor) => {
                                    openMenu(connection, anchor);
                                },
                                onSqlEditor: () => {
                                    openSqlEditor(connection);
                                },
                                onNotebook: () => {
                                    openNotebook(connection);
                                },
                            }}
                        />
                    );
                }}
                create={{
                    caption: "New Connection",
                    description: "Add a new database connection",
                    onOpen: () => {
                        post<OverviewWebviewMessage>({
                            type: "newConnection",
                            folder: shown,
                        });
                    },
                }}
            />

            <Section
                id={sectionId("deployments")}
                title="Database Deployments"
                noun="deployments"
                shown={shownDeployments}
                go={setDeploymentFolder}
                listing={deployments}
                contents={deployments.data === undefined ? undefined
                    : folderContents(deployments.data, shownDeployments)}
                folderDescription="Deployment Folder"
                item={(deployment) => {
                    const caption = `localhost:${String(deployment.port)}`;

                    return (
                        <Tile
                            key={`sandbox:${caption}`}
                            variant="deployment"
                            caption={caption}
                            description={deployment.description}
                            icon={deploymentIcon(deployment)}
                            iconColor={deployment.iconColor}
                            title={`Sandbox on port ${String(deployment.port)}`}
                            onOpen={(tile) => {
                                const items = deploymentMenu(deployment);
                                if (items.length > 0) {
                                    openMenuBelow(tile, items);
                                }
                            }}
                        />
                    );
                }}
                create={{
                    caption: "New Deployment",
                    description: "Deploy a new MariaDB server",
                    onOpen: () => {
                        post<OverviewWebviewMessage>({
                            type: "newDeployment",
                        });
                    },
                }}
            />
        </div>
    );
};
