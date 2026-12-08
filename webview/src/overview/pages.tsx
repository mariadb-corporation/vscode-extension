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
    type IOverviewSnapshot,
} from "../../../src/overview/overviewModel.js";
import {
    pageTitle,
    type IInstancePageRef,
    type OverviewHostMessage,
    type OverviewPageRef,
    type OverviewWebviewMessage,
    type SubPageHostMessage,
    type SubPageWebviewMessage,
} from "../../../src/overview/overviewProtocol.js";
import { post } from "../vscodeApi.js";
import { InstancePage } from "./instance/InstancePage.js";
import type { IPathStep } from "./PageToolbar.js";

/**
 * The overview's sub-pages, by kind: each one's path and the page itself.
 * A sub-page to come (an MSM project's, a deployment's) is one more entry
 * here, its page in a folder of its own, and its controller in the host.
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
    /** Which sections are collapsed, by id. */
    collapsed: Record<string, boolean>;
    setCollapsed(section: string, collapsed: boolean): void;
}

/** One kind of sub-page. */
interface ISubPageDefinition<P extends OverviewPageRef> {
    /** Its path, the page itself last. */
    path(page: P, snapshot?: IOverviewSnapshot): IPathStep[];
    /** Whether what it is of is gone from the listed connections. */
    isGone(page: P, snapshot: IOverviewSnapshot): boolean;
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

export const SUB_PAGES: {
    [K in OverviewPageRef["kind"]]:
    ISubPageDefinition<Extract<OverviewPageRef, { kind: K }>>
} = {
    instance: {
        path: (page, snapshot) => {
            const folder = pageConnection(page, snapshot)?.path ?? "/";

            return [
                { label: "Overview", target: {} },
                {
                    label: "Database Connections",
                    target: { section: "connections", folder: "/" },
                },
                ...folderTrail(folder).map((step) => {
                    return {
                        label: step.name,
                        target: { section: "connections" as const,
                            folder: step.path },
                    };
                }),
                { label: pageTitle(page) },
            ];
        },
        isGone: (page, snapshot) => {
            return pageConnection(page, snapshot) === undefined;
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
};
