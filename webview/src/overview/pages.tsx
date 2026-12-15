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

import { useEffect, useRef } from "preact/hooks";

import {
    folderTrail,
    type IOverviewConnection,
    type IOverviewListings,
    type IOverviewProject,
    type IOverviewProjects,
    type IOverviewSnapshot,
} from "../../../src/overview/overviewModel.js";
import {
    pageTitle,
    type IInstancePageRef,
    type IProjectPageRef,
    type OverviewHostMessage,
    type OverviewPageRef,
    type OverviewWebviewMessage,
    type PageSection,
    type SubPageHostMessage,
    type SubPageWebviewMessage,
} from "../../../src/overview/overviewProtocol.js";
import { post } from "../vscodeApi.js";
import { InstancePage } from "./instance/InstancePage.js";
import type { IPathStep } from "./PageToolbar.js";
import { ProjectPage } from "./project/ProjectPage.js";

/**
 * The overview's sub-pages, by kind: each one's path and the page itself.
 * A sub-page to come (a deployment's) is one more entry here, its page in
 * a folder of its own, and its controller in the host.
 */

/** What every sub-page is handed. */
export interface ISubPageProps<P extends OverviewPageRef> {
    page: P;
    /** Its `pageKey`, which its messages carry. */
    pageKey: string;
    /** Sends one of its own messages to its controller. */
    send(message: SubPageWebviewMessage): void;
    /** The connections, once listed. */
    snapshot?: IOverviewSnapshot;
    /** The MSM projects, once listed. */
    projects?: IOverviewProjects;
    /** Which sections are collapsed, by id. */
    collapsed: Record<string, boolean>;
    setCollapsed(section: string, collapsed: boolean): void;
}

/** One kind of sub-page. */
interface ISubPageDefinition<P extends OverviewPageRef> {
    /** Its path, the page itself last. */
    path(page: P, listings: IOverviewListings): IPathStep[];
    /**
     * Whether what it is of is gone from its listing; never before that
     * was listed.
     */
    isGone(page: P, listings: IOverviewListings): boolean;
    render(props: Omit<ISubPageProps<P>, "send">): preact.JSX.Element;
}

/**
 * Hands a sub-page its controller's messages, the overview's `page`
 * envelope taken off: those for another page are not its.
 *
 * @param key The page's `pageKey`.
 * @param handler What it does with one: the latest render's, so it sees
 *        that render's state.
 */
export const useSubPageMessages = (
    key: string,
    handler: (message: SubPageHostMessage) => void,
): void => {
    const latest = useRef(handler);
    latest.current = handler;
    useEffect(() => {
        const onMessage = (event: MessageEvent<OverviewHostMessage>): void => {
            if (event.data.type === "page" && event.data.key === key) {
                latest.current(event.data.message);
            }
        };
        window.addEventListener("message", onMessage);

        return () => { window.removeEventListener("message", onMessage); };
    }, [key]);
};

/**
 * @param key A sub-page's `pageKey`.
 *
 * @returns What sends one of its messages to its controller, in the
 *          overview's `page` envelope.
 */
export const sender = (
    key: string,
): ((message: SubPageWebviewMessage) => void) => {
    return (message) => {
        post<OverviewWebviewMessage>({ type: "page", key, message });
    };
};

/**
 * @param page A connection's page.
 * @param snapshot The connections, once listed.
 *
 * @returns The connection, as listed.
 */
export const pageConnection = (
    page: IInstancePageRef,
    snapshot: IOverviewSnapshot | undefined,
): IOverviewConnection | undefined => {
    return snapshot?.connections.find((connection) => {
        return connection.uri === page.connection.uri
            && connection.kind === page.connection.kind;
    });
};

/**
 * @param page A project's page.
 * @param listings The home page's listings.
 *
 * @returns The project, as listed.
 */
export const pageProject = (
    page: IProjectPageRef,
    listings: IOverviewListings,
): IOverviewProject | undefined => {
    return listings.projects?.projects.find((project) => {
        return project.projectPath === page.projectPath;
    });
};

/**
 * @param section The section of the home page a sub-page is listed in.
 * @param title That section's title.
 * @param folder The folder it is filed in.
 * @param page The page's own step.
 *
 * @returns The page's path: home, its section, its folders, itself.
 */
const pathOf = (
    section: PageSection,
    title: string,
    folder: string,
    page: string,
): IPathStep[] => {
    return [
        { label: "Overview", target: {} },
        { label: title, target: { section, folder: "/" } },
        ...folderTrail(folder).map((step) => {
            return { label: step.name, target: { section, folder: step.path } };
        }),
        { label: page },
    ];
};

/**
 * @param props The page's collapsed sections and what collapses one.
 * @param section A section's id.
 * @param startCollapsed Whether it starts collapsed, until the user
 *        expands it.
 *
 * @returns Whether it is collapsed, and what collapses it.
 */
export const sectionToggle = (
    props: Pick<ISubPageProps<OverviewPageRef>, "collapsed" | "setCollapsed">,
    section: string,
    startCollapsed = false,
): { collapsed: boolean; onToggle(isCollapsed: boolean): void } => {
    return {
        collapsed: props.collapsed[section] ?? startCollapsed,
        onToggle: (isCollapsed) => {
            props.setCollapsed(section, isCollapsed);
        },
    };
};

export const SUB_PAGES: {
    [K in OverviewPageRef["kind"]]:
    ISubPageDefinition<Extract<OverviewPageRef, { kind: K }>>
} = {
    instance: {
        path: (page, { snapshot }) => {
            return pathOf("connections", "Database Connections",
                pageConnection(page, snapshot)?.path ?? "/", pageTitle(page));
        },
        isGone: (page, { snapshot }) => {
            return snapshot !== undefined
                && pageConnection(page, snapshot) === undefined;
        },
        render: (props) => {
            return (
                <InstancePage
                    key={props.pageKey}
                    {...props}
                    send={sender(props.pageKey)}
                />
            );
        },
    },
    project: {
        path: (page, listings) => {
            return pathOf("projects", "MSM Projects",
                pageProject(page, listings)?.path ?? "/", pageTitle(page));
        },
        isGone: (page, listings) => {
            return listings.projects !== undefined
                && pageProject(page, listings) === undefined;
        },
        render: (props) => {
            return (
                <ProjectPage
                    key={props.pageKey}
                    {...props}
                    send={sender(props.pageKey)}
                />
            );
        },
    },
};

/**
 * @param page A sub-page.
 *
 * @returns Its kind's definition: found by the page's kind, it is that
 *          page's own.
 */
export const subPageOf = <P extends OverviewPageRef>(
    page: P,
): ISubPageDefinition<P> => {
    return SUB_PAGES[page.kind] as unknown as ISubPageDefinition<P>;
};
