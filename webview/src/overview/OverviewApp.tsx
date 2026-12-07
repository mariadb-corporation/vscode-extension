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

import { useEffect, useRef, useState } from "preact/hooks";

import { ROOT_FOLDER } from "../../../src/connections/connectionFolders.js";
import {
    existingFolder,
    type IOverviewDeployment,
    type IOverviewSnapshot,
} from "../../../src/overview/overviewModel.js";
import {
    pageKey,
    type IOverviewHomeTarget,
    type OverviewHostMessage,
    type OverviewPageRef,
    type OverviewWebviewMessage,
} from "../../../src/overview/overviewProtocol.js";
import { loadState, post, saveState } from "../vscodeApi.js";
import { HomePage, sectionId } from "./HomePage.js";
import { PageToolbar } from "./PageToolbar.js";
import { SUB_PAGES } from "./pages.js";
import type { IListing } from "./Section.js";

/**
 * The overview's webview: the home page, or one of its sub-pages under a
 * toolbar with the path back. The overview's tab starts on the home page
 * (or the page it showed before a reload); a moved out page's tab shows
 * only its one page, and its path shows the overview's tab instead.
 */

/**
 * What the page keeps across a reload: the folder each section shows,
 * none where the user has not picked one and it starts where
 * `startingFolder` says, and the sub-page shown.
 */
interface IOverviewState {
    folder?: string;
    deploymentFolder?: string;
    page?: OverviewPageRef;
}

/** Where the home page is to scroll to once shown: a target, or back. */
type HomeScroll = IOverviewHomeTarget | "restore";

/**
 * @param asked The folder the section was asked to show; none where the
 *        user has not picked one.
 * @param items What the section lists, once listed.
 * @param extraFolders Folders there are with nothing in them.
 *
 * @returns The folder it shows: the one asked for, its starting folder,
 *          or the nearest one above either still there.
 */
const shownFolder = (
    asked: string | undefined,
    items: ReadonlyArray<{ path: string }> | undefined,
    extraFolders?: readonly string[],
): string => {
    return items === undefined
        ? asked ?? ROOT_FOLDER
        : existingFolder(items, asked, extraFolders);
};

/**
 * The folder asked for follows the one shown: a folder made again under a
 * path the section has left is not to pull it back in unasked. A starting
 * folder other than the top level is kept the same way, so the second
 * connection made in it does not throw the section back out.
 *
 * @param asked The folder asked for; none where the user has not picked one.
 * @param shown The folder shown.
 *
 * @returns The folder to ask for from now on.
 */
const keptFolder = (
    asked: string | undefined,
    shown: string,
): string | undefined => {
    return asked === undefined && shown === ROOT_FOLDER ? undefined : shown;
};

/**
 * @returns What scrolls the page.
 */
const scroller = (): Element => {
    return document.scrollingElement ?? document.documentElement;
};

/**
 * The overview's webview.
 *
 * @param props `fixedPage`: the one page a moved out tab shows.
 *
 * @returns The page shown.
 */
export const OverviewApp = (props: {
    fixedPage?: OverviewPageRef;
}): preact.JSX.Element => {
    const { fixedPage } = props;
    const [kept] = useState(() => {
        return loadState() as IOverviewState | undefined;
    });
    const [showGreeting, setShowGreeting] = useState(false);
    const [connections, setConnections] =
        useState<IListing<IOverviewSnapshot>>({});
    const [deployments, setDeployments] =
        useState<IListing<IOverviewDeployment[]>>({});
    const [folder, setFolder] = useState(kept?.folder);
    const [deploymentFolder, setDeploymentFolder] =
        useState(kept?.deploymentFolder);
    const [page, setPage] = useState(fixedPage ?? kept?.page);
    const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
    const [homeScroll, setHomeScroll] = useState<HomeScroll>();
    // Where the home page was scrolled to when a sub-page replaced it.
    const homeTop = useRef(0);

    /**
     * Shows the home page, at the place named, or where it was left.
     *
     * @param target The place; none to go back where it was.
     */
    const goHome = (target?: IOverviewHomeTarget): void => {
        if (target?.folder !== undefined) {
            setFolder(target.folder);
        }
        setPage(undefined);
        setHomeScroll(target ?? "restore");
    };

    /**
     * Shows a sub-page, the home page's scroll position kept for its way
     * back.
     *
     * @param next The sub-page.
     */
    const showPage = (next: OverviewPageRef): void => {
        setPage((shownPage) => {
            if (shownPage === undefined) {
                homeTop.current = scroller().scrollTop;
            }

            return next;
        });
        scroller().scrollTop = 0;
    };

    useEffect(() => {
        const onMessage = (event: MessageEvent<OverviewHostMessage>): void => {
            const message = event.data;
            switch (message.type) {
                case "greeting": {
                    setShowGreeting(message.showGreeting);
                    break;
                }

                case "connections": {
                    // The message is the snapshot, with its type on top.
                    setConnections({ data: message });
                    break;
                }

                case "deployments": {
                    setDeployments({ data: message.deployments });
                    break;
                }

                case "failed": {
                    // What was listed before stays, beside why it is stale.
                    const failed = message.message;
                    if (message.section === "connections") {
                        setConnections((listing) => {
                            return { ...listing, failed };
                        });
                    } else {
                        setDeployments((listing) => {
                            return { ...listing, failed };
                        });
                    }
                    break;
                }

                case "collapsed": {
                    setCollapsed(message.sections);
                    break;
                }

                case "showHome": {
                    goHome(message.target);
                    break;
                }

                case "showPage": {
                    showPage(message.page);
                    break;
                }

                default: {
                    break;
                }
            }
        };
        window.addEventListener("message", onMessage);
        post<OverviewWebviewMessage>({ type: "ready" });

        return () => { window.removeEventListener("message", onMessage); };
    }, []);

    // The host runs the controller of the sub-page shown, and stops it
    // once the home page is back.
    // On load only a restored page is news: the home page has nothing
    // running to stop.
    const shownKey = page === undefined ? undefined : pageKey(page);
    const sentKey = useRef<string>();
    useEffect(() => {
        if (page !== undefined) {
            post<OverviewWebviewMessage>({ type: "openPage", page });
        } else if (sentKey.current !== undefined) {
            post<OverviewWebviewMessage>({ type: "closePage" });
        }
        sentKey.current = shownKey;
    }, [shownKey]);

    // A sub-page whose connection was deleted goes back home: the
    // overview's tab shows its home page, a moved out tab closes.
    const snapshot = connections.data;
    useEffect(() => {
        if (page !== undefined && snapshot !== undefined
            && SUB_PAGES[page.kind].isGone(page, snapshot)) {
            goHome();
        }
    }, [snapshot, shownKey]);

    // The home page, back, scrolls to where it was asked to go.
    useEffect(() => {
        if (page !== undefined || homeScroll === undefined) {
            return;
        }
        if (homeScroll === "restore") {
            scroller().scrollTop = homeTop.current;
        } else if (homeScroll.section === undefined) {
            scroller().scrollTop = 0;
        } else {
            document.getElementById(sectionId(homeScroll.section))
                ?.scrollIntoView();
        }
        setHomeScroll(undefined);
    }, [shownKey, homeScroll]);

    // A section the user has not walked yet starts in its one item's
    // folder; a folder moved, renamed or emptied away leaves it in the
    // nearest one still there.
    const shown = shownFolder(folder, snapshot?.connections,
        snapshot?.customFolders);
    const shownDeployments = shownFolder(deploymentFolder, deployments.data);
    useEffect(() => {
        const nextFolder = keptFolder(folder, shown);
        const nextDeploymentFolder =
            keptFolder(deploymentFolder, shownDeployments);
        if (nextFolder !== folder
            || nextDeploymentFolder !== deploymentFolder) {
            // Saved by the run the change brings.
            setFolder(nextFolder);
            setDeploymentFolder(nextDeploymentFolder);

            return;
        }
        saveState({ folder, deploymentFolder, page } satisfies IOverviewState);
    }, [shown, shownDeployments, folder, deploymentFolder, shownKey]);

    if (page !== undefined && shownKey !== undefined) {
        const definition = SUB_PAGES[page.kind];
        // The overview's tab goes home itself, and can move the page out;
        // a moved out tab's path shows the overview's tab instead.
        const navigation = fixedPage === undefined ? {
            go: goHome,
            onMoveOut: () => {
                post<OverviewWebviewMessage>({ type: "movePageOut", page });
                goHome();
            },
        } : {
            go: (target: IOverviewHomeTarget) => {
                post<OverviewWebviewMessage>({ type: "showOverview", target });
            },
        };

        return (
            <div class="overview overview-subpage">
                <PageToolbar
                    steps={definition.path(page, snapshot)}
                    {...navigation}
                />
                {definition.render({
                    page,
                    pageKey: shownKey,
                    snapshot,
                    collapsed,
                    setCollapsed: (section, isCollapsed) => {
                        // At once, not when the host's echo comes back.
                        setCollapsed((sections) => {
                            return { ...sections, [section]: isCollapsed };
                        });
                        post<OverviewWebviewMessage>({
                            type: "setCollapsed",
                            section,
                            collapsed: isCollapsed,
                        });
                    },
                })}
            </div>
        );
    }

    if (fixedPage !== undefined) {
        // A moved out tab has no home page: it closes on its way there.
        return <div class="overview" />;
    }

    return (
        <HomePage
            showGreeting={showGreeting}
            onCloseGreeting={() => {
                setShowGreeting(false);
                post<OverviewWebviewMessage>({ type: "closeGreeting" });
            }}
            connections={connections}
            deployments={deployments}
            shown={shown}
            shownDeployments={shownDeployments}
            setFolder={setFolder}
            setDeploymentFolder={setDeploymentFolder}
            openPage={showPage}
        />
    );
};
