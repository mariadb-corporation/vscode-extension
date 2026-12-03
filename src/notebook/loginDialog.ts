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
    loginDefaults,
    type ILoginContext,
    type ILoginDialogValues,
} from "../mrs/mrsDialogs.js";
import type { IMrsDialogSpec } from "../mrs/mrsDialogPanel.js";

/**
 * The login dialog of a notebook's `mrsAuthenticate`, the MySQL Shell's
 * MRS authentication dialog: the worker logs in with the SDK, so the
 * dialog stays open while it does, and says why where it did not.
 *
 * One login goes back and forth: the worker asks for a login
 * ({@link LoginDialogs.ask}), the dialog's OK answers it and stays busy,
 * and the worker either reports success ({@link LoginDialogs.succeeded}),
 * which closes the dialog, or asks again with the failure, which the
 * dialog shows before it waits for the next OK. Closing the dialog
 * answers "no login".
 */

/** What the worker asks a login with. */
export interface ILoginAsk {
    serviceUrl: string;
    /** The app and user the cell named, if it did. */
    app?: string;
    username?: string;
    /** Why the login before this one did not go through. */
    error?: string;
}

/**
 * Shows the login dialog.
 *
 * @param spec The dialog.
 *
 * @returns What closes it.
 */
export type LoginDialogShow = (spec: IMrsDialogSpec) => () => void;

/** The dialog's title. */
export const LOGIN_TITLE = "MariaDB REST Service Login";

/** One login, from its first ask until it succeeds, gives up or is closed. */
class Login {
    /** The ask the dialog's next OK answers. */
    #answer?: (login: ILoginDialogValues | undefined) => void;
    /** The OK the worker is logging in with: settled by how it went. */
    #attempt?: { resolve(): void; reject(error: Error): void };
    #close?: () => void;
    #closed = false;

    /**
     * @param show Shows the dialog.
     * @param apps The service's authentication apps.
     */
    public constructor(
        private readonly show: LoginDialogShow,
        private readonly apps: string[],
    ) { }

    /**
     * @param request What the worker asks with.
     *
     * @returns The login to try, or none once the dialog was closed.
     */
    public ask(request: ILoginAsk): Promise<ILoginDialogValues | undefined> {
        if (this.#closed) {
            return Promise.resolve(undefined);
        }

        const answer = new Promise<ILoginDialogValues | undefined>((resolve) => {
            this.#answer = resolve;
        });
        const attempt = this.#attempt;
        this.#attempt = undefined;
        if (attempt !== undefined) {
            // The OK before failed: the dialog says why, and waits.
            attempt.reject(new Error(request.error ?? "Not logged in."));
        } else if (this.#close === undefined) {
            this.#close = this.show(this.#spec(request));
        }

        return answer;
    }

    /** The login tried last went through: the dialog closes. */
    public succeeded(): void {
        const attempt = this.#attempt;
        this.#attempt = undefined;
        attempt?.resolve();
    }

    /** The cell's run is over: whatever is left of the login goes. */
    public end(): void {
        if (!this.#closed) {
            this.#closed = true;
            this.#close?.();
        }
        this.#settle();
    }

    /**
     * @param request The first ask.
     *
     * @returns The dialog for it.
     */
    #spec(request: ILoginAsk): IMrsDialogSpec {
        const context: ILoginContext = {
            serviceUrl: request.serviceUrl,
            apps: this.apps,
        };

        return {
            dialog: "login",
            title: LOGIN_TITLE,
            values: loginDefaults(context, request.app, request.username),
            context,
            save: (values) => {
                const { app, username, password } =
                    values as ILoginDialogValues;

                return new Promise<void>((resolve, reject) => {
                    this.#attempt = { resolve, reject };
                    const answer = this.#answer;
                    this.#answer = undefined;
                    answer?.({ app: app.trim(), username: username.trim(),
                        password });
                });
            },
            onClosed: () => {
                this.#closed = true;
                this.#settle();
            },
        };
    }

    /**
     * Answers what still waits: no login, and no attempt to wait for. The
     * dialog is gone, so its OK ends quietly: a failure would only pop up
     * as an error notification, or in the dialog that replaced it.
     */
    #settle(): void {
        const answer = this.#answer;
        this.#answer = undefined;
        answer?.(undefined);
        const attempt = this.#attempt;
        this.#attempt = undefined;
        attempt?.resolve();
    }
}

/**
 * The logins of one cell's run, by the id the worker gives each: ended
 * with the run, so a cell interrupted while its dialog is open leaves no
 * dialog behind waiting for it.
 */
export class LoginDialogs {
    readonly #logins = new Map<number, Login>();

    /**
     * @param show Shows the dialog.
     */
    public constructor(private readonly show: LoginDialogShow) { }

    /**
     * Asks the user for a login: opens the dialog on the first ask of a
     * login, and shows the failure of the one before on the next.
     *
     * @param id The login, as the worker numbers it.
     * @param request What the worker asks with.
     * @param apps The service's authentication apps, for the first ask.
     *
     * @returns The login to try, or none where the user closed the dialog.
     */
    public ask(
        id: number,
        request: ILoginAsk,
        apps: string[],
    ): Promise<ILoginDialogValues | undefined> {
        let login = this.#logins.get(id);
        if (login === undefined) {
            login = new Login(this.show, apps);
            this.#logins.set(id, login);
        }

        return login.ask(request);
    }

    /**
     * @param id The login that went through.
     *
     * @returns Nothing.
     */
    public succeeded(id: number): void {
        this.#logins.get(id)?.succeeded();
        this.#logins.delete(id);
    }

    /**
     * Ends every login of the run.
     *
     * @returns Nothing.
     */
    public end(): void {
        for (const login of this.#logins.values()) {
            login.end();
        }
        this.#logins.clear();
    }
}
