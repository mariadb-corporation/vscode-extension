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

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
    type INotebookSdkDependencies,
    NotebookSdk,
    publishSdkTypings,
    sdkServiceOf,
} from "../../notebook/notebookSdk.js";
import type { INotebookSdk } from "../../notebook/scriptProtocol.js";
import type { IMrsAction } from "../../mrs/mrsActions.js";
import { MrsApi } from "../../mrs/mrsApi.js";
import type { IMrsService } from "../../mrs/mrsTypes.js";
import {
    mockExtensions,
    resetVscodeMock,
    Uri,
} from "../mocks/vscode.js";

const URI = "root@127.0.0.1:3311";

/**
 * @param fields What differs from a current service.
 *
 * @returns A REST service, as SHOW REST SERVICES FORMAT=JSON has it.
 */
const service = (fields: Partial<IMrsService> = {}): IMrsService => {
    return {
        id: "service-1",
        full_service_path: "/myService/v1",
        url_context_root: "/myService/v1",
        auth_apps: ["MRS"],
        is_current: true,
        ...fields,
    } as IMrsService;
};

/**
 * @param services The connection's REST services; an error where it has
 *                 no REST metadata.
 *
 * @returns Its SDK's builder, and what it was asked.
 */
const createSdk = (services: IMrsService[] | Error = [service()]) => {
    const calls: string[] = [];
    const published: INotebookSdk[] = [];
    const reported: IMrsAction[] = [];
    const actions = new MrsApi(() => {
        return Promise.reject(new Error("No SQL here."));
    }, (action) => { reported.push(action); });
    const deps: INotebookSdkDependencies = {
        connect: () => { return Promise.resolve("uuid-1"); },
        query: (_uri, sql) => {
            calls.push(sql);
            if (services instanceof Error) {
                return Promise.reject(services);
            }

            return Promise.resolve(sql.startsWith("SHOW")
                ? [{ "REST SERVICES": JSON.stringify(services) }]
                : []);
        },
        tools: () => {
            return Promise.resolve({
                getSdkBaseClasses: () => {
                    calls.push("base");

                    return Promise.resolve("class MrsBaseService {}");
                },
                getSdkServiceClasses: (_id, serviceId, serviceUrl) => {
                    calls.push(`service ${String(serviceId)} ${String(serviceUrl)}`);

                    return Promise.resolve("const myServiceV1 = 1;");
                },
                getRuntimeManagementCode: () => {
                    calls.push("management");

                    return Promise.resolve("const mrs = 1;");
                },
            });
        },
        restdUrl: () => { return Promise.resolve("https://localhost:8443"); },
        certificateAuthority: () => { return Promise.resolve("PEM"); },
        publishTypings: (sdk) => { published.push(sdk); },
        group: (connectionId, said, work, detail) => {
            return actions.group(connectionId, said, work, detail);
        },
        log: () => { /* quiet */ },
    };

    return { sdk: new NotebookSdk(deps), calls, published, reported, deps };
};

describe("NotebookSdk", () => {
    beforeEach(() => {
        resetVscodeMock();
    });

    it("picks the current service, else the only one", () => {
        const current = service({ id: "b", is_current: true });
        const other = service({ id: "a", is_current: false });

        expect(sdkServiceOf([other, current])).toBe(current);
        expect(sdkServiceOf([other])).toBe(other);
        expect(sdkServiceOf([other, { ...other, id: "c" }])).toBeUndefined();
    });

    it("builds the service's SDK through its daemon, once", async () => {
        const { sdk, calls, published } = createSdk();

        const built = await sdk.forConnection(URI);
        await sdk.forConnection(URI);

        expect(built).toMatchObject({
            code: "class MrsBaseService {}\nconst myServiceV1 = 1;",
            certificateAuthority: "PEM",
        });
        expect(built?.version).toMatch(/^[0-9a-f]{16}$/);
        expect(calls).toEqual(["SHOW REST SERVICES FORMAT=JSON", "base",
            "service service-1 https://localhost:8443/myService/v1"]);
        expect(published).toEqual([built]);
    });

    it("builds it again once let go of, the base classes kept", async () => {
        const { sdk, calls } = createSdk();
        await sdk.forConnection(URI);

        sdk.invalidate(URI);
        await sdk.forConnection(URI);
        await sdk.refresh(URI);

        expect(calls.filter((call) => { return call === "base"; }))
            .toHaveLength(1);
        expect(calls.filter((call) => { return call.startsWith("service"); }))
            .toHaveLength(3);
    });

    it("has the management code with no service, nothing with several",
        async () => {
            const none = createSdk([]);
            expect((await none.sdk.forConnection(URI))?.code)
                .toBe("class MrsBaseService {}\nconst mrs = 1;");

            const several = createSdk([service({ id: "a", is_current: false }),
                service({ id: "b", is_current: false })]);
            expect(await several.sdk.forConnection(URI)).toBeUndefined();

            const noMetadata = createSdk(new Error("No REST metadata."));
            expect(await noMetadata.sdk.forConnection(URI)).toBeUndefined();
        });

    it("makes a service current, and builds its SDK", async () => {
        const other = service({ id: "other", full_service_path: "/other",
            is_current: false });
        const { sdk, calls } = createSdk([service(), other]);
        await sdk.forConnection(URI);

        await sdk.setCurrentService(URI, "other");

        expect(calls).toContain("USE REST SERVICE /other;");
        await expect(sdk.setCurrentService(URI, "nowhere"))
            .rejects.toThrow(/no REST service nowhere/);
    });

    it("puts each build in the connection's Actions, a build after as "
        + "regenerated", async () => {
        const { sdk, reported } = createSdk();

        await sdk.forConnection(URI);
        sdk.invalidate(URI);
        await sdk.forConnection(URI);

        expect(reported.map((action) => {
            return [action.message, action.pending ?? false,
                action.detail, action.connectionId];
        })).toEqual([
            ["Generating the REST SDK for REST Service '/myService/v1'\u2026",
                true, undefined, "uuid-1"],
            ["Generated the REST SDK for REST Service '/myService/v1'",
                false, "https://localhost:8443/myService/v1", "uuid-1"],
            ["Regenerating the REST SDK for REST Service '/myService/v1'\u2026",
                true, undefined, "uuid-1"],
            ["Regenerated the REST SDK for REST Service '/myService/v1'",
                false, "https://localhost:8443/myService/v1", "uuid-1"],
        ]);
        // A row is reported as it starts and replaced as it ended.
        expect(reported[0]!.id).toBe(reported[1]!.id);
        expect(reported[2]!.id).not.toBe(reported[0]!.id);
    });

    it("puts a failed build in the Actions with why, and none where there "
        + "is nothing to build", async () => {
        const { sdk, reported, deps } = createSdk();
        deps.tools = () => { return Promise.reject(new Error("No shell.")); };

        await expect(sdk.forConnection(URI)).rejects.toThrow("No shell.");
        expect(reported.at(-1)).toMatchObject({
            message: "Generating the REST SDK for REST Service "
                + "'/myService/v1' failed",
            error: "No shell.",
        });

        const none = createSdk(new Error("No REST metadata."));
        await none.sdk.forConnection(URI);
        expect(none.reported).toEqual([]);
    });

    it("says what the management code of a server without services is",
        async () => {
            const { sdk, reported } = createSdk([]);

            await sdk.forConnection(URI);

            expect(reported.at(-1)!.message).toBe("Generated the REST SDK "
                + "for the MariaDB REST Service (no REST service yet)");
        });

    it("names the authentication apps of the service it is for",
        async () => {
            const { sdk } = createSdk([service({ auth_apps: ["MRS", "Google"] })]);
            expect(sdk.authAppsOf(URI)).toEqual([]);

            await sdk.forConnection(URI);

            expect(sdk.authAppsOf(URI)).toEqual(["MRS", "Google"]);
        });

    it("builds the SDK again for a URL a cell gives its service", async () => {
        const { sdk, calls } = createSdk();
        await sdk.forConnection(URI);

        await sdk.setServiceUrl(URI, "https://elsewhere:9443/myService/v1");
        await sdk.refresh(URI);

        expect(calls.filter((call) => { return call.startsWith("service"); }))
            .toEqual([
                "service service-1 https://localhost:8443/myService/v1",
                "service service-1 https://elsewhere:9443/myService/v1",
                "service service-1 https://elsewhere:9443/myService/v1",
            ]);
    });

    it("refuses a URL where the SDK is for no service", async () => {
        const { sdk } = createSdk([]);
        await sdk.forConnection(URI);

        await expect(sdk.setServiceUrl(URI, "https://s"))
            .rejects.toThrow(/for no REST service/);
    });
});

describe("publishSdkTypings", () => {
    const folders: string[] = [];

    beforeEach(() => {
        resetVscodeMock();
    });

    afterEach(() => {
        for (const folder of folders.splice(0)) {
            fs.rmSync(folder, { recursive: true, force: true });
        }
    });

    it("writes the SDK once, drops the ones before, and names it to the "
        + "TypeScript plugin", async () => {
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), "notebook-sdk-"));
        folders.push(folder);
        fs.writeFileSync(path.join(folder, "mrs-sdk-old.ts"), "old");
        fs.writeFileSync(path.join(folder, "other.txt"), "kept");
        const configured: unknown[] = [];
        mockExtensions.set("vscode.typescript-language-features", {
            activate: () => {
                return Promise.resolve({
                    getAPI: () => {
                        return {
                            configurePlugin: (id: string, config: unknown) => {
                                configured.push([id, config]);
                            },
                        };
                    },
                });
            },
        });

        const sdk = { version: "abc", code: "class A {}" };
        await publishSdkTypings(Uri.file(folder) as never, sdk,
            () => { /* quiet */ });
        // The same SDK again: nothing written.
        const written = fs.statSync(path.join(folder, "mrs-sdk-abc.ts")).mtimeMs;
        await new Promise((resolve) => { setTimeout(resolve, 10); });
        await publishSdkTypings(Uri.file(folder) as never, sdk,
            () => { /* quiet */ });

        expect(fs.readdirSync(folder).sort()).toEqual(
            ["mrs-sdk-abc.ts", "other.txt"]);
        expect(fs.readFileSync(path.join(folder, "mrs-sdk-abc.ts"), "utf8"))
            .toBe("class A {}");
        expect(fs.statSync(path.join(folder, "mrs-sdk-abc.ts")).mtimeMs)
            .toBe(written);
        expect(configured[0]).toEqual(["mariadb-notebook-ts-plugin",
            { sdkFile: path.join(folder, "mrs-sdk-abc.ts") }]);
    });

    it("logs where there is no TypeScript extension to tell", async () => {
        const logged: string[] = [];

        const folder = fs.mkdtempSync(path.join(os.tmpdir(), "notebook-sdk-"));
        folders.push(folder);

        await publishSdkTypings(Uri.file(folder) as never,
            { version: "abc", code: "" }, (message) => { logged.push(message); });

        expect(logged).toEqual([]);
    });
});
