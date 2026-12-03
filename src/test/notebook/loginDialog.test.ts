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

import { describe, expect, it } from "vitest";

import { validateLogin } from "../../mrs/mrsDialogs.js";
import type { IMrsDialogSpec } from "../../mrs/mrsDialogPanel.js";
import { LOGIN_TITLE, LoginDialogs } from "../../notebook/loginDialog.js";

/**
 * @returns Logins whose dialogs are recorded, not shown.
 */
const createLogins = () => {
    const specs: IMrsDialogSpec[] = [];
    let closed = 0;
    const logins = new LoginDialogs((spec) => {
        specs.push(spec);

        return () => { closed += 1; };
    });

    return { logins, specs, closed: () => { return closed; } };
};

const URL = "https://localhost:8443/myService/v1";

describe("LoginDialogs", () => {
    it("opens the dialog on what the cell named, and answers its OK",
        async () => {
            const { logins, specs } = createLogins();

            const asked = logins.ask(1, { serviceUrl: URL, username: "jane" },
                () => { return ["MRS", "Google"]; });

            expect(specs).toHaveLength(1);
            expect(specs[0]!.dialog).toBe("login");
            expect(specs[0]!.title).toBe(LOGIN_TITLE);
            expect(specs[0]!.context).toEqual({ serviceUrl: URL,
                apps: ["MRS", "Google"] });
            expect(specs[0]!.values).toEqual({ app: "", username: "jane",
                password: "" });

            const saved = specs[0]!.save({ app: "Google", username: " jane ",
                password: "secret" });
            await expect(asked).resolves.toEqual({ app: "Google",
                username: "jane", password: "secret" });

            // The dialog stays busy until the login is known to work.
            logins.succeeded(1);
            await expect(saved).resolves.toBeUndefined();
        });

    it("keeps the dialog open with the failure, for another try",
        async () => {
            const { logins, specs } = createLogins();
            const apps = (): string[] => { return ["MRS"]; };

            const first = logins.ask(1, { serviceUrl: URL }, apps);
            expect(specs[0]!.values).toEqual({ app: "MRS", username: "",
                password: "" });
            const failing = specs[0]!.save({ app: "MRS", username: "jane",
                password: "no" });
            await first;

            const second = logins.ask(1, { serviceUrl: URL,
                error: "Invalid credentials." }, apps);
            await expect(failing).rejects.toThrow("Invalid credentials.");
            // The same dialog, not another one.
            expect(specs).toHaveLength(1);

            void specs[0]!.save({ app: "MRS", username: "jane",
                password: "pw" });
            await expect(second).resolves.toMatchObject({ password: "pw" });
        });

    it("answers no login once the dialog is closed", async () => {
        const { logins, specs } = createLogins();

        const asked = logins.ask(1, { serviceUrl: URL }, () => { return []; });
        specs[0]!.onClosed?.();

        await expect(asked).resolves.toBeUndefined();
        await expect(logins.ask(1, { serviceUrl: URL, error: "x" },
            () => { return []; })).resolves.toBeUndefined();
        expect(specs).toHaveLength(1);
    });

    it("closes what is left of its logins with the run", async () => {
        const { logins, specs, closed } = createLogins();

        const asked = logins.ask(1, { serviceUrl: URL }, () => { return []; });
        logins.end();

        await expect(asked).resolves.toBeUndefined();
        expect(closed()).toBe(1);
        // Asked again in a new run: a new dialog.
        void logins.ask(1, { serviceUrl: URL }, () => { return []; });
        expect(specs).toHaveLength(2);
    });

    it("leaves a dialog that closed itself after a login be", async () => {
        const { logins, specs, closed } = createLogins();

        const asked = logins.ask(1, { serviceUrl: URL }, () => { return []; });
        const saved = specs[0]!.save({ app: "MRS", username: "jane",
            password: "pw" });
        await asked;
        logins.succeeded(1);
        await saved;
        logins.end();

        expect(closed()).toBe(0);
    });
});

describe("validateLogin", () => {
    it("wants an app, a user and a password", () => {
        expect(validateLogin({ app: "", username: " ", password: "" })
            .map((problem) => { return problem.field; }))
            .toEqual(["app", "username", "password"]);
        expect(validateLogin({ app: "MRS", username: "jane",
            password: " " })).toEqual([]);
    });
});
