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
    type IOverviewCommand,
    type IOverviewConnection,
    type IOverviewDeployment,
    type IOverviewProject,
    type IOverviewProjects,
    type IOverviewSnapshot,
} from "../../../src/overview/overviewModel.js";
import { STATUS_INTERVAL }
    from "../../../src/overview/instance/instanceStatus.js";
import type {
    IOverviewConnectionRef,
    OverviewConnectionAction,
    OverviewPageRef,
    OverviewSection,
    OverviewWebviewMessage,
} from "../../../src/overview/overviewProtocol.js";
import { openMenuBelow, type IContextMenuItem } from "../contextMenu.js";
import { post } from "../vscodeApi.js";
import { Section, type IListing } from "./Section.js";
import { Tile, type ITileAction } from "./Tile.js";

/**
 * The overview's home page, as the MySQL Shell's DB Connection Overview
 * was: a welcome text that can be closed, and a tile for each connection
 * and folder of the folder shown, with a breadcrumb above to go back up;
 * below them the MSM projects and then the deployments, the same way. A
 * connection's tile opens its Database Instance page; hovering it shows
 * its actions - its menu, a new notebook and a new SQL editor. A project's
 * tile opens its MSM Project page.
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
 * @param groups A tile's menu, as the host worked it out: each group of
 *               commands, with their titles.
 * @param run Runs an entry's command.
 *
 * @returns The menu: each group divided from the next, empty ones left out.
 */
const commandMenu = <T extends IOverviewCommand>(
    groups: T[][],
    run: (entry: T) => void,
): IContextMenuItem[] => {
    return groups.filter((group) => { return group.length > 0; })
        .flatMap((group, index) => {
            return [
                ...(index === 0 ? [] : [{}]),
                ...group.map((entry): IContextMenuItem => {
                    return {
                        label: entry.title,
                        onClick: () => { run(entry); },
                    };
                }),
            ];
        });
};

/** The command a project tile's Edit button runs, from its row's menu. */
const PROJECT_EDIT = "mariadb.msm.editProject";

/**
 * @param project An MSM project.
 *
 * @returns The buttons over its tile, as a connection's has: its menu (its
 *          MSM Projects row's, as the host sent it), Edit MSM Project, and
 *          its diagram - the first, or a new one where it has none. Edit
 *          and the diagram are disabled for a project whose folder is gone.
 */
const projectActions = (project: IOverviewProject): ITileAction[] => {
    const run = (command: string): void => {
        post<OverviewWebviewMessage>({
            type: "projectCommand",
            command,
            projectPath: project.projectPath,
        });
    };
    const offers = project.menu.some((group) => {
        return group.some((entry) => { return entry.command === PROJECT_EDIT; });
    });

    return [{
        label: "More Actions",
        icon: "overview-icon-menu",
        onClick: (anchor) => {
            openMenuBelow(anchor, commandMenu(project.menu, (entry) => {
                run(entry.command);
            }));
        },
    }, {
        label: "Edit MSM Project",
        icon: "codicon codicon-edit",
        disabled: !offers,
        onClick: () => { run(PROJECT_EDIT); },
    }, {
        label: "Open Schema Diagram",
        icon: "overview-icon-schemaDiagram",
        disabled: project.missing === true,
        onClick: () => {
            post<OverviewWebviewMessage>({
                type: "projectDiagram",
                projectPath: project.projectPath,
            });
        },
    }];
};

/** A sandbox's own commands, as its tile's buttons and their menu offer them. */
const SANDBOX_START = "mariadb.startSandbox";
const SANDBOX_STOP = "mariadb.stopSandbox";
const SANDBOX_DELETE = "mariadb.deleteSandbox";

/**
 * @param deployment A sandbox.
 *
 * @returns The buttons over its tile, as a connection's has: its menu
 *          (Start, Stop, a separator, Delete ..., a separator, then REST
 *          Daemon, a submenu of each REST Daemon's commands as the host
 *          sent them, a group apiece - disabled for a sandbox with no
 *          REST Daemon set up), then Start, then Stop. The sandbox's own
 *          are disabled where the host did not offer them now (its menu's
 *          first group), so all of them while something is done to it.
 */
const deploymentActions = (deployment: IOverviewDeployment): ITileAction[] => {
    const offered = new Set((deployment.menu[0] ?? []).map((entry) => {
        return entry.command;
    }));
    const run = (command: string): void => {
        post<OverviewWebviewMessage>({
            type: "deploymentCommand",
            command,
            port: deployment.port,
        });
    };
    const item = (label: string, command: string): IContextMenuItem => {
        return {
            label,
            disabled: !offered.has(command),
            onClick: () => { run(command); },
        };
    };

    return [{
        label: "More Actions",
        icon: "overview-icon-menu",
        onClick: (anchor) => {
            const daemons = commandMenu(deployment.menu.slice(1),
                (entry) => {
                    post<OverviewWebviewMessage>({
                        type: "deploymentCommand",
                        command: entry.command,
                        port: deployment.port,
                        ...(entry.directory === undefined
                            ? {} : { directory: entry.directory }),
                    });
                });
            openMenuBelow(anchor, [
                item("Start", SANDBOX_START),
                item("Stop", SANDBOX_STOP),
                {},
                item("Delete ...", SANDBOX_DELETE),
                {},
                // Disabled, having no items, where none is set up.
                { label: "REST Daemon", submenu: daemons },
            ]);
        },
    }, {
        label: "Start Sandbox",
        icon: "codicon codicon-debug-start",
        disabled: !offered.has(SANDBOX_START),
        onClick: () => { run(SANDBOX_START); },
    }, {
        label: "Stop Sandbox",
        icon: "codicon codicon-debug-stop",
        disabled: !offered.has(SANDBOX_STOP),
        onClick: () => { run(SANDBOX_STOP); },
    }];
};

/**
 * @param deployment A sandbox.
 *
 * @returns Its icon's classes: its row's image as a mask, or its codicon,
 *          `~spin` made the codicon modifier.
 */
const deploymentIcon = (deployment: IOverviewDeployment): string => {
    const { icon } = deployment;
    if ("image" in icon) {
        return `overview-icon-${icon.image}`;
    }
    const [id, modifier] = icon.codicon.split("~");

    return `codicon codicon-${id ?? ""}`
        + (modifier === undefined ? "" : ` codicon-modifier-${modifier}`);
};

/**
 * @param section One of the home page's sections.
 *
 * @returns Its element's id.
 */
export const sectionId = (section: OverviewSection): string => {
    return `overview-${section}`;
};

/**
 * @param section One of the home page's sections.
 *
 * @returns The id its collapsed state is kept under.
 */
export const homeSectionKey = (section: OverviewSection): string => {
    return `home.${section}`;
};

/** What the mark on a polled connection's tile says. */
const POLLING_LABEL = "Polling the server's status every "
    + `${String(STATUS_INTERVAL / 1000)} seconds. Click to stop.`;

/** What the home page shows, and what it does, from the overview's state. */
export interface IHomePageProps {
    showGreeting: boolean;
    /** The welcome text was closed. */
    onCloseGreeting(): void;
    connections: IListing<IOverviewSnapshot>;
    projects: IListing<IOverviewProjects>;
    deployments: IListing<IOverviewDeployment[]>;
    /** The folder each section shows. */
    shown: string;
    shownProjects: string;
    shownDeployments: string;
    setFolder(folder: string): void;
    setProjectFolder(folder: string): void;
    setDeploymentFolder(folder: string): void;
    /** Opens a sub-page: a connection's or a project's tile's click. */
    openPage(page: OverviewPageRef): void;
    /** Which sections are collapsed, by id (`homeSectionKey`). */
    collapsed: Record<string, boolean>;
    setCollapsed(section: string, collapsed: boolean): void;
}

/**
 * The home page.
 *
 * @param props What it shows and does.
 *
 * @returns The page.
 */
export const HomePage = (props: IHomePageProps): preact.JSX.Element => {
    const { showGreeting, connections, projects, deployments, shown,
        shownProjects, shownDeployments, setFolder, setProjectFolder,
        setDeploymentFolder } = props;
    const snapshot = connections.data;
    const listed = projects.data;

    /**
     * @param section A section.
     *
     * @returns Whether it is collapsed, and what collapses it.
     */
    const toggle = (section: OverviewSection): {
        collapsed: boolean;
        onToggle(collapsed: boolean): void;
    } => {
        const key = homeSectionKey(section);

        return {
            collapsed: props.collapsed[key] ?? false,
            onToggle: (collapsed) => { props.setCollapsed(key, collapsed); },
        };
    };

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
                icon="connections"
                {...toggle("connections")}
                noun="connections"
                shown={shown}
                go={setFolder}
                listing={connections}
                contents={snapshot === undefined ? undefined : folderContents(
                    snapshot.connections, shown, snapshot.customFolders,
                    snapshot.folderColors)}
                folderDescription="Connection Folder"
                nameOf={(connection) => {
                    return connection.caption ?? connection.address;
                }}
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
                            badge={connection.polled === true ? {
                                label: POLLING_LABEL,
                                onClick: () => {
                                    post<OverviewWebviewMessage>({
                                        type: "connectionAction",
                                        action: "stopPolling",
                                        connection: refOf(connection),
                                    });
                                },
                            } : undefined}
                            actions={[{
                                label: "More Actions",
                                icon: "overview-icon-menu",
                                onClick: (anchor) => {
                                    openMenu(connection, anchor);
                                },
                            }, {
                                label: "New Notebook",
                                icon: "overview-icon-notebook",
                                onClick: () => { openNotebook(connection); },
                            }, {
                                label: "New SQL Editor",
                                icon: "overview-icon-script",
                                onClick: () => { openSqlEditor(connection); },
                            }]}
                        />
                    );
                }}
                actions={[{
                    label: "New Connection...",
                    codicon: "add",
                    onClick: () => {
                        post<OverviewWebviewMessage>({
                            type: "newConnection",
                            folder: shown,
                        });
                    },
                }, {
                    label: "New Folder...",
                    codicon: "new-folder",
                    onClick: () => {
                        post<OverviewWebviewMessage>({ type: "newFolder",
                            section: "connections", folder: shown });
                    },
                }]}
            />

            <Section
                id={sectionId("projects")}
                title="MSM Projects"
                icon="projects"
                {...toggle("projects")}
                noun="schema management projects"
                shown={shownProjects}
                go={setProjectFolder}
                listing={projects}
                contents={listed === undefined ? undefined : folderContents(
                    listed.projects, shownProjects, listed.customFolders,
                    listed.folderColors)}
                folderDescription="Project Folder"
                nameOf={(project) => { return project.label; }}
                item={(project) => {
                    return (
                        <Tile
                            key={`project:${project.projectPath}`}
                            variant="project"
                            caption={project.label}
                            description={project.description === ""
                                ? "MSM Project" : project.description}
                            // MSM's activity bar icon; a warning for a
                            // project whose folder is gone.
                            icon={project.missing === true
                                ? "codicon codicon-warning"
                                : "overview-icon-msmProject"}
                            color={project.color}
                            title={project.projectPath}
                            onOpen={() => {
                                props.openPage({
                                    kind: "project",
                                    projectPath: project.projectPath,
                                    label: project.label,
                                });
                                // And its row in the MSM Projects view.
                                post<OverviewWebviewMessage>({
                                    type: "revealProject",
                                    projectPath: project.projectPath,
                                });
                            }}
                            actions={projectActions(project)}
                        />
                    );
                }}
                actions={[{
                    label: "New MSM Project...",
                    codicon: "add",
                    onClick: () => {
                        post<OverviewWebviewMessage>({
                            type: "newProject",
                            folder: shownProjects,
                        });
                    },
                }, {
                    label: "Open MSM Project...",
                    codicon: "folder-opened",
                    onClick: () => {
                        post<OverviewWebviewMessage>({
                            type: "openProject",
                            folder: shownProjects,
                        });
                    },
                }, {
                    label: "New Folder...",
                    codicon: "new-folder",
                    onClick: () => {
                        post<OverviewWebviewMessage>({ type: "newFolder",
                            section: "projects", folder: shownProjects });
                    },
                }]}
            />

            <Section
                id={sectionId("deployments")}
                title="Database Deployments"
                icon="deployments"
                {...toggle("deployments")}
                noun="deployments"
                shown={shownDeployments}
                go={setDeploymentFolder}
                listing={deployments}
                contents={deployments.data === undefined ? undefined
                    : folderContents(deployments.data, shownDeployments)}
                folderDescription="Deployment Folder"
                nameOf={(deployment) => {
                    return `localhost:${String(deployment.port)}`;
                }}
                item={(deployment) => {
                    const caption = `localhost:${String(deployment.port)}`;

                    return (
                        <Tile
                            key={`sandbox:${caption}`}
                            variant="deployment"
                            caption={caption}
                            description={deployment.description}
                            icon={deploymentIcon(deployment)}
                            title={`Sandbox on port ${String(deployment.port)}`}
                            // A click does nothing of its own: the menu is
                            // the hamburger's (the user's call).
                            onOpen={() => { /* nothing */ }}
                            actions={deploymentActions(deployment)}
                        />
                    );
                }}
                actions={[{
                    label: "New Deployment...",
                    codicon: "add",
                    onClick: () => {
                        post<OverviewWebviewMessage>({
                            type: "newDeployment",
                        });
                    },
                }]}
            />
        </div>
    );
};
