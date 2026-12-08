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

import {
    accountName,
    type IUserAccount,
} from "../../../../src/overview/instance/instanceModel.js";
import type { SubPageWebviewMessage } from "../../../../src/overview/overviewProtocol.js";
import { CollapsibleSection } from "../CollapsibleSection.js";
import { useSubPageMessages } from "../pages.js";
import { ScrollFade } from "../ScrollFade.js";
import {
    breakable,
    FilterBox,
    ListingNotes,
    LoadMore,
    loading,
    withReply,
    type IListState,
} from "./listing.js";

/**
 * The Database Instance page's User Accounts section, as MySQL Workbench's
 * Users and Privileges listed them: the server's accounts from
 * `mysql.user` as large icons, a user as `user@host`, a role by its name
 * with an icon of its own, users first, a batch at a time, filtered by the
 * start of the users' names. Collapsed until the user expands it, and
 * listed only then, a spinner showing while a batch is under way. Not
 * opened on a click yet. Where the user may
 * not read `mysql.user`, the section says so.
 */

/**
 * The accounts as listed, and whether the last listing failed for want of
 * the privilege to read `mysql.user` (why is its `error`).
 */
interface IAccountsState extends IListState<IUserAccount> {
    denied?: boolean;
}

/** What an anonymous account (an empty user name) is called. */
const ANONYMOUS = "<anonymous>";

/**
 * One account: its icon, and its name over its host (a role: over the
 * word Role). An empty user name is an anonymous account: `<anonymous>`,
 * in italics.
 *
 * @param props `account`, the account.
 *
 * @returns The entry.
 */
const AccountEntry = (props: { account: IUserAccount }): preact.JSX.Element => {
    const { account } = props;
    const anonymous = account.user === "";

    return (
        <div
            class={"account-entry" + (account.role ? " role" : "")}
            role="listitem"
            data-tooltip={account.role ? `Role ${account.user}`
                : anonymous ? `${ANONYMOUS}@${account.host}`
                : accountName(account)}
        >
            <span class={account.role
                ? "account-picture codicon codicon-organization"
                : "account-picture overview-icon-user"} />
            <span class="account-text">
                {anonymous ? (
                    <span class="account-user anonymous">{ANONYMOUS}</span>
                ) : (
                    <span class="account-user">{breakable(account.user)}</span>
                )}
                <span class="account-host">
                    {account.role ? "Role" : `@${account.host}`}
                </span>
            </span>
        </div>
    );
};

/**
 * @param props `pageKey`, the page's; `reached`, what was read of the
 *              server, which a new read replaces (the accounts are listed
 *              again); `collapsed` / `onToggle`, the section's; `send`, to
 *              the page's controller.
 *
 * @returns The section.
 */
export const UsersSection = (props: {
    pageKey: string;
    reached: unknown;
    collapsed: boolean;
    onToggle(collapsed: boolean): void;
    send(message: SubPageWebviewMessage): void;
}): preact.JSX.Element => {
    const { pageKey, reached, collapsed, onToggle, send } = props;
    const [accounts, setAccounts] = useState<IAccountsState>(loading(""));
    // The read of the server and the filter last listed for: expanded
    // again, the section keeps what it listed.
    const listedFor = useRef<{ reached: unknown; filter: string }>();

    useSubPageMessages(pageKey, (message) => {
        if (message.type === "accounts" || message.type === "accountsFailed") {
            setAccounts((last) => {
                const next = withReply(last, message);

                return next === last ? last : { ...next,
                    denied: message.type === "accountsFailed"
                        && message.denied };
            });
        }
    });

    /**
     * @param filter The start of the users' names; empty, all of them.
     * @param offset How many to skip: 0 for the first batch, else as many
     *               as are shown (Load More).
     */
    const listAccounts = (filter: string, offset: number): void => {
        setAccounts((last) => {
            return offset === 0 ? loading(filter)
                : { ...last, loading: true };
        });
        send({ type: "listAccounts", filter, offset });
    };

    // Listed once shown and the server reached; again for a new read of
    // the server, or where the last listing failed, not for being expanded
    // again.
    useEffect(() => {
        if (collapsed || reached === undefined
            || (listedFor.current?.reached === reached
                && listedFor.current.filter === accounts.filter
                && accounts.error === undefined)) {
            return;
        }
        listedFor.current = { reached, filter: accounts.filter };
        listAccounts(accounts.filter, 0);
    }, [collapsed, reached]);

    const listing = (): preact.JSX.Element => {
        if (reached === undefined) {
            return (
                <div class="schema-note">
                    The user accounts are listed once the server is reached.
                </div>
            );
        }
        if (accounts.denied === true) {
            return (
                <div class="schema-note account-denied"
                    data-tooltip={accounts.error}>
                    <span class="codicon codicon-warning" />
                    Your account may not read mysql.user, so the user
                    accounts cannot be listed.
                </div>
            );
        }

        return (
            <ScrollFade class="schema-scroll">
                <div class="account-grid" role="list">
                    {accounts.names.map((account) => {
                        return (
                            <AccountEntry key={accountName(account)}
                                account={account} />
                        );
                    })}
                    {accounts.more && (
                        <LoadMore state={accounts} class="account-entry"
                            spinner
                            onMore={() => {
                                listAccounts(accounts.filter,
                                    accounts.names.length);
                            }} />
                    )}
                </div>
                <ListingNotes state={accounts} spinner
                    empty={accounts.filter === "" ? "No user accounts."
                        : "No user's name starts with "
                            + `"${accounts.filter}".`} />
            </ScrollFade>
        );
    };

    return (
        <CollapsibleSection
            title="User Accounts"
            collapsed={collapsed}
            onToggle={onToggle}
            actions={
                <FilterBox noun="user accounts" applied={accounts.filter}
                    permanent
                    onFilter={(filter) => {
                        // Before the server is reached, kept for when it is.
                        if (reached === undefined) {
                            setAccounts(loading(filter));

                            return;
                        }
                        listedFor.current = { reached, filter };
                        listAccounts(filter, 0);
                    }}
                    onOpen={() => {
                        if (collapsed) {
                            onToggle(false);
                        }
                    }} />
            }
        >
            {listing()}
        </CollapsibleSection>
    );
};
