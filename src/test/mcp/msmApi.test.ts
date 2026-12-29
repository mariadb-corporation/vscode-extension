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

import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import type { IToolCaller } from "../../mcp/mariaDbApi.js";
import {
    MSM_DEPLOY_TIMEOUT_MS,
    MSM_LICENSES,
    MSM_SDK_TIMEOUT_MS,
    MsmApi,
    OutdatedMsmError,
} from "../../mcp/msmApi.js";
import type { IToolResult } from "../../mcp/protocol.js";

interface ICall {
    name: string;
    args: Record<string, unknown>;
    timeoutMs?: number;
}

const PROJECT = "/work/sakila.msm.project";

/**
 * The plugin's license templates, in a mariadb-shell-plugins checkout next
 * to this repository (or `MARIADB_SHELL_PLUGINS`), as the UI tests find it.
 */
const LICENSE_TEMPLATES = join(process.env.MARIADB_SHELL_PLUGINS
    ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..",
        "mariadb-shell-plugins"), "msm_plugin", "templates", "license");

/*
 * The answers below are what a `mcp start-server --gui` with this
 * repository's msm_plugin answered with, word for word but the paths.
 */

const INFO = {
    copyrights: [{ holder: "Ada", yearOfCreation: "2026", tracksUpdates: true }],
    copyrightHolder: "Ada", customLicense: "", license: "MIT",
    schemaDependencies: [], schemaName: "sakila", schemaFileName: "sakila",
    yearOfCreation: "2026", currentDevelopmentVersion: "0.0.1",
    lastReleasedVersion: null,
    schemaDevelopmentFilePath: `${PROJECT}/development/sakila_next.sql`,
    releasedVersions: ["0.0.1"], deploymentScriptVersions: [],
    missingDeploymentScripts: ["0.0.1"], unreleasedDeploymentScripts: [],
};

const scalar = (value: string): IToolResult => {
    return {
        content: [{ type: "text", text: value }],
        structuredContent: { result: value }, isError: false,
    };
};

/** A result whose text is the JSON of the structured one. */
const structured = (result: unknown): IToolResult => {
    return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: { result }, isError: false,
    };
};

const failure = (message: string): IToolResult => {
    return { content: [{ type: "text", text: message }], isError: true };
};

/**
 * @param tool A tool.
 * @param args The arguments its input schema lists.
 *
 * @returns A caller's listTools answering that tool alone.
 */
const listing = (
    tool: string,
    args: string[],
): Pick<IToolCaller, "listTools"> => {
    return { listTools: () => {
        return Promise.resolve([{ name: tool, arguments: args }]);
    } };
};

const createCaller = (
    answers: Record<string, IToolResult
        | ((args: Record<string, unknown>) => IToolResult)> = {},
): IToolCaller & { calls: ICall[] } => {
    const calls: ICall[] = [];

    return {
        calls,
        callTool: (name, args, timeoutMs) => {
            calls.push({ name, args, ...(timeoutMs === undefined
                ? {} : { timeoutMs }) });

            const answer = answers[name];

            return Promise.resolve(typeof answer === "function"
                ? answer(args as Record<string, unknown>)
                : answer ?? scalar("ok"));
        },
    };
};

/**
 * @param args The arguments msm.deploy_schema's input schema lists.
 *
 * @returns A caller whose listing has msm.deploy_schema with them.
 */
const deployCaller = (args: string[]): IToolCaller & { calls: ICall[] } => {
    return { ...createCaller(), ...listing("msm.deploy_schema", args) };
};

describe("MsmApi", () => {
    it("creates a project with the server's names, sending only what is set",
        async () => {
            const caller = createCaller({
                "msm.create_project": scalar(PROJECT),
            });

            expect(await new MsmApi(caller).createProject({
                schemaName: "sakila", targetPath: "/work",
                copyrightHolder: "Ada", license: "MIT",
                allowSpecialChars: false, overwriteExisting: false,
            })).toBe(PROJECT);
            expect(caller.calls).toEqual([{
                name: "msm.create_project",
                args: {
                    schema_name: "sakila", target_path: "/work",
                    copyright_holder: "Ada", license: "MIT",
                },
            }]);
        });

    it("files a new project in the MSM Projects list as it is made",
        async () => {
            const caller = createCaller({
                "msm.create_project": scalar(PROJECT),
            });

            await new MsmApi(caller).createProject({
                schemaName: "sakila", targetPath: "/work",
                folder: "/Shop", caption: "Prod", color: "green",
            });

            expect(caller.calls[0].args).toEqual({
                schema_name: "sakila", target_path: "/work",
                folder: "/Shop", caption: "Prod", color: "green",
            });
        });

    it("sends the flags of a create that are ticked", async () => {
        const caller = createCaller({ "msm.create_project": scalar(PROJECT) });

        await new MsmApi(caller).createProject({
            schemaName: "my schema", targetPath: "/new",
            overwriteExisting: true, allowSpecialChars: true,
            enforceTargetPath: true,
        });

        expect(caller.calls[0].args).toEqual({
            schema_name: "my schema", target_path: "/new",
            overwrite_existing: true, allow_special_chars: true,
            enforce_target_path: true,
        });
    });

    it("stores a schema reference with msm's default objects, and reads "
        + "what it stored", async () => {
        const caller = createCaller({ "msm.import_schema":
            structured({ schema: "Sakila", file: "/p/development/references/"
                + "sakila.sql", dependency_added: true, tables: 2,
            sequences: 0, views: 1, files: ["/p/msm.project.json"],
            warnings: ["Left out a key."] }) });

        expect(await new MsmApi(caller).importSchemaReference("id-1",
            PROJECT, "sakila")).toEqual({ schema: "Sakila",
            file: "/p/development/references/sakila.sql",
            dependencyAdded: true, tables: 2, sequences: 0, views: 1,
            files: ["/p/msm.project.json"], warnings: ["Left out a key."] });
        expect(caller.calls[0].args).toEqual({ source: "reference",
            connection_id: "id-1", schema: "sakila", schema_project_path: PROJECT });
    });

    it("lists and imports a live schema with msm.import_schema", async () => {
        const live = { schema: "sakila", tables: [] };
        const started = { task_id: "t1", status: "running" };
        const caller = createCaller({ "msm.import_schema": (args) => {
            return structured(args.dry_run === true ? live : started);
        } });
        const api = new MsmApi(caller);

        expect(await api.listLiveSchemaObjects("id-1", "sakila"))
            .toEqual(live);
        expect(await api.importLiveSchema({ connectionId: "id-1",
            schema: "sakila", targetPath: "/work", overwriteExisting: false,
        })).toEqual(started);
        // What the choice does not take, and a flag that is off, is left
        // out: msm refuses the one by name.
        expect(caller.calls.map((call) => { return call.args; })).toEqual([
            { source: "live", dry_run: true, connection_id: "id-1",
                schema: "sakila" },
            { source: "live", connection_id: "id-1", schema: "sakila",
                target_path: "/work" },
        ]);
    });

    it("reads the project information as the dict it is", async () => {
        const caller = createCaller({
            "msm.get_project": structured({ project: INFO }),
        });

        expect(await new MsmApi(caller).projectInformation(PROJECT))
            .toEqual(INFO);
        expect(caller.calls[0]).toEqual({
            name: "msm.get_project",
            args: { schema_project_path: PROJECT },
        });
    });

    it("refuses a shell whose project information lists no versions",
        async () => {
            const { releasedVersions: _released, ...older } = INFO;
            const caller = createCaller({
                "msm.get_project": structured({ project: older }),
            });

            await expect(new MsmApi(caller).projectInformation(PROJECT))
                .rejects.toThrow(/Update the MariaDB Shell/u);
        });

    it("prepares a release and answers with the files written", async () => {
        const file = `${PROJECT}/releases/versions/sakila_1.0.0.sql`;
        const caller = createCaller({
            "msm.run_release_action": structured(
                { version: "1.0.0", files: [file] }),
        });

        expect(await new MsmApi(caller).prepareRelease({
            projectPath: PROJECT, version: "1.0.0", nextVersion: "1.0.1",
        })).toEqual([file]);
        expect(caller.calls[0]).toEqual({
            name: "msm.run_release_action",
            args: {
                action: "prepare",
                schema_project_path: PROJECT, version: "1.0.0",
                next_version: "1.0.1",
            },
        });
    });

    it("sends a release's flags only when ticked", async () => {
        const caller = createCaller({
            "msm.run_release_action": structured(
                { version: "1.0.0", files: [] }),
        });

        await new MsmApi(caller).prepareRelease({
            projectPath: PROJECT, version: "1.0.0", nextVersion: "1.0.0",
            allowToStayOnSameVersion: true, overwriteExisting: true,
        });

        expect(caller.calls[0].args).toMatchObject({
            allow_to_stay_on_same_version: true, overwrite_existing: true,
        });
    });

    it("surfaces a refused release as the server's message", async () => {
        const caller = createCaller({
            "msm.run_release_action": failure("Error executing tool "
                + "msm.run_release_action: The file /x already exists. Please "
                + "explicitly allow to replace existing files."),
        });

        await expect(new MsmApi(caller).prepareRelease({
            projectPath: PROJECT, version: "1.0.0", nextVersion: "1.0.1",
        })).rejects.toThrow("already exists");
    });

    it("generates a deployment script and answers with its path", async () => {
        const script =
            `${PROJECT}/releases/deployment/sakila_deployment_1.0.0.sql`;
        const caller = createCaller({
            "msm.run_release_action": structured(
                { version: "1.0.0", files: [script] }),
        });

        expect(await new MsmApi(caller).generateDeploymentScript({
            projectPath: PROJECT, version: "1.0.0", overwriteExisting: true,
        })).toBe(script);
        expect(caller.calls[0].args).toEqual({
            action: "generate_script",
            schema_project_path: PROJECT, version: "1.0.0",
            overwrite_existing: true,
        });
    });

    it("deploys on a connection, with the time a deployment takes", async () => {
        const caller = createCaller({
            "msm.deploy_schema": scalar("Schema sakila 1.0.0 deployed."),
        });

        expect(await new MsmApi(caller).deploySchema({
            projectPath: PROJECT, connectionId: "c1", version: "1.0.0",
            backup: true, backupDirectory: "/backups", checkReferences: true,
        })).toEqual({ message: "Schema sakila 1.0.0 deployed." });
        expect(caller.calls).toEqual([{
            name: "msm.deploy_schema",
            args: {
                connection_id: "c1", schema_project_path: PROJECT,
                version: "1.0.0", backup: true, backup_directory: "/backups",
                check_references: true,
            },
            timeoutMs: MSM_DEPLOY_TIMEOUT_MS,
        }]);
    });

    it("reads what verifying a deployment found from the answer's JSON "
        + "text", async () => {
        /** A typed dict's answer: its JSON is the text item. */
        const typed = (answer: unknown): IToolResult => {
            return { content: [{ type: "text",
                text: JSON.stringify(answer) }] };
        };
        const message = "Schema sakila 1.0.0 deployed. Verification: the "
            + "schema on the server differs from release 1.0.0 in 1 "
            + "object(s): table `actor`.";
        const options = { projectPath: PROJECT, connectionId: "c1",
            verify: false };

        const differs = createCaller({ "msm.deploy_schema": typed({
            result: message, verification: { status: "differs",
                version: "1.0.0", objects: [
                    { kind: "tables", name: "actor" },
                    { kind: "columns", name: "dropped: not a kind" }] } }) });
        expect(await new MsmApi(differs).deploySchema(options)).toEqual({
            message, verification: { status: "differs", version: "1.0.0",
                objects: [{ kind: "tables", name: "actor" }] } });
        expect(differs.calls[0].args).toEqual({ connection_id: "c1",
            schema_project_path: PROJECT, verify: false });

        // A no-op deploy: no verification.
        const noOp = createCaller({ "msm.deploy_schema": typed({
            result: "Already on 1.0.0." }) });
        expect(await new MsmApi(noOp).deploySchema(options))
            .toEqual({ message: "Already on 1.0.0." });

        const failed = createCaller({ "msm.deploy_schema": typed({
            result: "Deployed.", verification: { status: "failed",
                version: "1.0.0", reason: "No lsp." } }) });
        expect((await new MsmApi(failed).deploySchema(options)).verification)
            .toEqual({ status: "failed", version: "1.0.0" });

        // A shell before it: the message alone.
        const old = createCaller({ "msm.deploy_schema": scalar("Deployed.") });
        expect(await new MsmApi(old).deploySchema(options))
            .toEqual({ message: "Deployed." });
    });

    it("says whether the shell's deploy takes verify", async () => {
        expect(await new MsmApi(deployCaller(["connection_id", "verify"]))
            .canVerifyDeployment()).toBe(true);
        expect(await new MsmApi(deployCaller(["connection_id"]))
            .canVerifyDeployment()).toBe(false);
        // Where it cannot say.
        expect(await new MsmApi(createCaller()).canVerifyDeployment())
            .toBe(true);
    });

    it("refuses to check the referenced schemas on a shell that would "
        + "deploy unchecked", async () => {
        const options = { projectPath: PROJECT, connectionId: "c1" };

        // A shell before the option would drop the argument.
        const old = deployCaller(["connection_id", "schema_project_path"]);
        await expect(new MsmApi(old).deploySchema({ ...options,
            checkReferences: true })).rejects.toThrow(
            "This MariaDB Shell's msm.deploy_schema cannot check the "
            + "referenced schemas. Update the MariaDB Shell");
        // Not checking is what it does anyway.
        await new MsmApi(old).deploySchema({ ...options,
            checkReferences: false });
        await new MsmApi(old).deploySchema(options);
        expect(old.calls).toHaveLength(2);
        // Off is sent: msm would take the project's setting instead.
        expect(old.calls[0].args).toEqual({ connection_id: "c1",
            schema_project_path: PROJECT, check_references: false });

        const current = deployCaller(["connection_id", "schema_project_path",
            "check_references"]);
        await new MsmApi(current).deploySchema({ ...options,
            checkReferences: true });
        expect(current.calls).toHaveLength(1);
    });

    it("says whether the shell's deploy checks drift, only where its "
        + "listing shows it", async () => {
        expect(await new MsmApi(deployCaller(["connection_id", "check_drift"]))
            .canCheckDrift()).toBe(true);
        expect(await new MsmApi(deployCaller(["connection_id"]))
            .canCheckDrift()).toBe(false);
        // Where it cannot say: not risked, an old shell upgrades unchecked.
        expect(await new MsmApi(createCaller()).canCheckDrift()).toBe(false);
    });

    it("refuses the drift check on a shell that would upgrade unchecked, "
        + "and sends it to one that checks", async () => {
        const options = { projectPath: PROJECT, connectionId: "c1" };

        const old = deployCaller(["connection_id", "schema_project_path"]);
        await expect(new MsmApi(old).deploySchema({ ...options,
            checkDrift: true })).rejects.toThrow(
            "This MariaDB Shell's msm.deploy_schema cannot check the schema "
            + "for drift. Update the MariaDB Shell");
        // Off is sent, for msm's setting; an old shell drops it.
        await new MsmApi(old).deploySchema({ ...options, checkDrift: false });
        expect(old.calls).toEqual([expect.objectContaining({ args: {
            connection_id: "c1", schema_project_path: PROJECT,
            check_drift: false } })]);

        const current = deployCaller(["connection_id", "schema_project_path",
            "check_drift"]);
        await new MsmApi(current).deploySchema({ ...options,
            checkDrift: true });
        expect(current.calls.at(-1)?.args).toEqual({ connection_id: "c1",
            schema_project_path: PROJECT, check_drift: true });
    });

    it("reads again only the referenced schemas, and refuses a shell that "
        + "would make the whole snapshot", async () => {
        const answered = { files: ["/work/shop/development/"
            + "schema_definition.json"], warnings: [] };
        const current = { ...createCaller({
            "msm.update_schema_definition": structured(answered),
        }), ...listing("msm.update_schema_definition",
            ["schema_project_path", "references_only"]) };

        expect(await new MsmApi(current).updateReferencedSchemas(PROJECT))
            .toEqual(answered.files);
        expect(current.calls).toEqual([{ name: "msm.update_schema_definition",
            args: { schema_project_path: PROJECT, references_only: true } }]);

        // A shell before the option would drop it.
        const old = { ...createCaller(),
            ...listing("msm.update_schema_definition",
                ["schema_project_path"]) };
        await expect(new MsmApi(old).updateReferencedSchemas(PROJECT))
            .rejects.toThrow("cannot read again only the referenced schemas");
        expect(old.calls).toHaveLength(0);
    });

    it("refuses a Diagram Setup on a shell whose msm would drop it, and "
        + "creates a plain diagram on any", async () => {
        const setup = { setup: { pages: { horizontal: 2 } } };
        const edit = { op: "set_diagram", pages: { horizontal: 2 } };
        const old = { ...createCaller({
            "msm.edit_schema_diagram": structured({ files: [] }),
        }), ...listing("msm.edit_schema_diagram",
            ["schema_project_path", "name"]) };

        await expect(new MsmApi(old).createEmptySchemaDiagram(PROJECT, "x",
            setup)).rejects.toThrow("Paper and page settings need a MariaDB "
            + "Shell");
        await expect(new MsmApi(old).setSchemaDiagramSettings(PROJECT, "x",
            edit)).rejects.toThrow("Paper and page settings need a MariaDB "
            + "Shell");
        await expect(new MsmApi(old).checkDiagramSetup()).rejects.toThrow(
            "Paper and page settings need a MariaDB Shell");
        expect(old.calls).toHaveLength(0);

        await new MsmApi(old).createEmptySchemaDiagram(PROJECT, "x", {});
        expect(old.calls).toHaveLength(1);

        const current = { ...createCaller({
            "msm.edit_schema_diagram": structured({ files: [] }),
        }), ...listing("msm.edit_schema_diagram",
            ["schema_project_path", "name", "setup"]) };
        await new MsmApi(current).createEmptySchemaDiagram(PROJECT, "x",
            setup);
        await new MsmApi(current).setSchemaDiagramSettings(PROJECT, "x", edit);
        await new MsmApi(current).checkDiagramSetup();
        expect(current.calls.map((call) => {
            return call.args.setup ?? call.args.edits;
        })).toEqual([setup.setup, [edit]]);
    });

    it("lists the MSM extensions for a project, and none on a shell "
        + "without the tool", async () => {
        const listed = { extensions: [{ extension: "a.b", targets: ["table"] }],
            problems: ["c.d: no targets"] };
        const current = { ...createCaller({
            "msm.list_extensions": structured(listed),
        }), ...listing("msm.list_extensions", ["schema_project_path"]) };

        // The fields msm leaves out read as none.
        expect(await new MsmApi(current).listExtensions(PROJECT))
            .toEqual({ ...listed, extensions: [{ ...listed.extensions[0],
                objects: null, object: null, diagram: null, parameters: [],
                last_run: null, stale: false }] });
        expect(current.calls).toEqual([{ name: "msm.list_extensions",
            args: { schema_project_path: PROJECT } }]);

        // A parameter's input this side does not know reads as none.
        const inputs = { ...createCaller({
            "msm.list_extensions": structured({ extensions: [{ extension: "a.b",
                parameters: [{ name: "d", input: "directory" },
                    { name: "x", input: "color" }, { name: "y" }] }] }),
        }), ...listing("msm.list_extensions", ["schema_project_path"]) };
        expect((await new MsmApi(inputs).listExtensions(PROJECT)).extensions[0]
            .parameters.map((parameter) => { return parameter.input; }))
            .toEqual(["directory", null, null]);

        // A last run from before the diagram target names no diagram.
        const ran = { ...createCaller({
            "msm.list_extensions": structured({ extensions: [{ extension: "a.b",
                last_run: { objects: null, object: null, options: {} } }] }),
        }), ...listing("msm.list_extensions", ["schema_project_path"]) };
        expect((await new MsmApi(ran).listExtensions(PROJECT)).extensions[0]
            .last_run).toEqual({ objects: null, object: null, diagram: null,
            options: {} });

        const old = { ...createCaller(),
            ...listing("msm.get_project", []) };
        expect(await new MsmApi(old).listExtensions(PROJECT))
            .toEqual({ extensions: [], problems: [] });
        expect(old.calls).toEqual([]);
    });

    it("runs an MSM extension on the whole selection, one object, or a "
        + "diagram", async () => {
        const answered = { extension: "a.b", message: "3 triggers written.",
            files: ["/work/x.sql"], warnings: [], diagrams: ["Main"] };
        const caller = createCaller({
            "msm.run_extension": structured({ ...answered, result: { n: 3 } }) });
        const api = new MsmApi(caller);

        // What else the extension answered is not kept.
        expect(await api.runExtension("a.b", PROJECT,
            { objects: { tables: [] } }, { row_id_type: "UUID" }))
            .toEqual(answered);
        await api.runExtension("a.b", PROJECT,
            { object: { kind: "trigger", name: "t", table: "orders" } }, {});
        await api.runExtension("a.b", PROJECT,
            { diagram: { name: "Main", figures: ["f1"] } }, {});
        expect(caller.calls).toEqual([
            { name: "msm.run_extension", args: { extension: "a.b",
                schema_project_path: PROJECT, objects: { tables: [] },
                options: { row_id_type: "UUID" } } },
            { name: "msm.run_extension", args: { extension: "a.b",
                schema_project_path: PROJECT, object: { kind: "trigger",
                    name: "t", table: "orders" }, options: {} } },
            { name: "msm.run_extension", args: { extension: "a.b",
                schema_project_path: PROJECT,
                diagram: { name: "Main", figures: ["f1"] }, options: {} } }]);
    });

    it("asks what a settings change removes, and refuses a shell that "
        + "would make the change", async () => {
        const removed = { schema: "hr", origin: "file", file:
            "/work/shop/development/references/hr.sql", diagrams: [
                { name: "Main", figures: ["hr.staff"], connections: 1 }],
            foreign_keys: [{ table: "orders", name: "fk_staff",
                references: { schema: "hr", table: "staff" } }],
            views: [{ name: "staff_orders" }] };
        const settings = { schemaDependencies: [] };
        const current = { ...createCaller({
            "msm.set_project_settings": structured(
                { removed_schemas: [removed], warnings: ["stale"] }),
        }), ...listing("msm.set_project_settings",
            ["schema_project_path", "settings", "preview"]) };

        expect(await new MsmApi(current).canPreviewProjectSettings())
            .toBe(true);
        expect(await new MsmApi(current).previewProjectSettings(PROJECT,
            settings)).toEqual({ removed_schemas: [removed],
            warnings: ["stale"] });
        expect(current.calls).toEqual([{ name: "msm.set_project_settings",
            args: { schema_project_path: PROJECT, settings, preview: true } }]);

        // A shell before the option would drop it, and write.
        const old = { ...createCaller(),
            ...listing("msm.set_project_settings",
                ["schema_project_path", "settings"]) };
        await expect(new MsmApi(old).previewProjectSettings(PROJECT,
            settings)).rejects.toThrow("Update the MariaDB Shell");
        expect(old.calls).toHaveLength(0);

        // Where the listing cannot say, it is not risked either.
        for (const unsure of [createCaller(), { ...createCaller(),
            ...listing("msm.get_project", []) }]) {
            await expect(new MsmApi(unsure).previewProjectSettings(PROJECT,
                settings)).rejects.toThrow("Update the MariaDB Shell");
            expect(unsure.calls).toHaveLength(0);
        }
    });

    it("writes a project service's REST client SDK, with the time an SDK "
        + "takes", async () => {
        const dumped = { directory: "/out/svc.mrs.sdk",
            files: ["/out/svc.mrs.sdk/svc.ts"], service: "/svc",
            sdk_language: "TypeScript",
            warnings: ["/svc/shop/item.flag: text"] };
        const caller = createCaller({
            "msm.dump_rest_sdk": {
                content: [{ type: "text", text: JSON.stringify(dumped) }],
                structuredContent: { result: dumped }, isError: false,
            },
        });

        expect(await new MsmApi(caller).dumpRestSdk(PROJECT, "/svc",
            "/out/svc.mrs.sdk", { service_url: "https://h/svc" }))
            .toEqual({ files: dumped.files, warnings: dumped.warnings });
        expect(caller.calls).toEqual([{
            name: "msm.dump_rest_sdk",
            args: { schema_project_path: PROJECT, service: "/svc",
                directory: "/out/svc.mrs.sdk",
                options: { service_url: "https://h/svc" } },
            timeoutMs: MSM_SDK_TIMEOUT_MS,
        }]);
    });

    it("deploys the newest version without a backup when nothing more is said",
        async () => {
            const caller = createCaller();

            await new MsmApi(caller).deploySchema({
                projectPath: PROJECT, connectionId: "c1",
            });

            expect(caller.calls[0].args).toEqual({
                connection_id: "c1", schema_project_path: PROJECT,
            });
        });

    it("lists the MSM Projects list, in the extension's names", async () => {
        const listed = [
            {
                project_path: PROJECT, folder: "/Shop", caption: "Prod",
                color: "green", mcp_access: false, schema_name: "sakila",
                exists: true, development_version: "1.0.1",
                last_released_version: "1.0.0",
            },
            {
                project_path: "/work/gone.msm.project", folder: "/",
                caption: "", color: "teal", schema_name: null, exists: false,
                development_version: null,
            },
        ];
        const caller = createCaller({
            "msm.get_project": structured({ projects: listed }),
        });

        expect(await new MsmApi(caller).listProjects()).toEqual([
            {
                projectPath: PROJECT, folder: "/Shop", caption: "Prod",
                color: "green", mcpAccess: false, schemaName: "sakila",
                exists: true, developmentVersion: "1.0.1",
                lastReleasedVersion: "1.0.0",
            },
            // A color it does not know is dropped; a server that predates
            // mcp_access gave every project access; a version that could
            // not be read is left out.
            {
                projectPath: "/work/gone.msm.project", folder: "/",
                caption: "", mcpAccess: true, exists: false,
            },
        ]);
        expect(caller.calls).toEqual([{ name: "msm.get_project",
            args: { detail: "projects" } }]);
    });

    it("adds, updates and removes a project, sending only what is set",
        async () => {
            const entry = {
                project_path: PROJECT, folder: "/", caption: "", color: "",
                mcp_access: false, schema_name: "sakila", exists: true,
            };
            const answer: IToolResult = {
                content: [{ type: "text", text: JSON.stringify(entry) }],
                isError: false,
            };
            const caller = createCaller({
                "msm.add_project": answer,
                "msm.update_project": answer,
                "msm.remove_project": scalar(PROJECT),
            });
            const api = new MsmApi(caller);

            expect((await api.addProject(PROJECT)).mcpAccess).toBe(false);
            await api.addProject(PROJECT, { folder: "/Shop" });
            await api.updateProject(PROJECT, {
                caption: "", color: "red", mcpAccess: true,
            });
            expect(await api.removeProject(PROJECT)).toBe(PROJECT);
            await api.setDevelopmentVersion(PROJECT, "0.1.0");

            expect(caller.calls.map((call) => {
                return [call.name, call.args];
            })).toEqual([
                ["msm.add_project", { schema_project_path: PROJECT }],
                ["msm.add_project", {
                    schema_project_path: PROJECT, folder: "/Shop",
                }],
                ["msm.update_project", {
                    schema_project_path: PROJECT, caption: "", color: "red",
                    mcp_access: true,
                }],
                ["msm.remove_project", { schema_project_path: PROJECT }],
                ["msm.run_release_action", {
                    action: "set_version",
                    schema_project_path: PROJECT, version: "0.1.0",
                }],
            ]);
        });

    it("creates a project open to LLMs only when asked", async () => {
        const caller = createCaller({ "msm.create_project": scalar(PROJECT) });

        await new MsmApi(caller).createProject({
            schemaName: "s", targetPath: "/w", mcpAccess: true,
        });

        expect(caller.calls[0].args).toMatchObject({ mcp_access: true });
    });

    it("lists, reads and saves a project's schema diagrams", async () => {
        const rows = [{ name: "Main", format: "msm-diagram/1",
            document: { name: "Main" } }];
        const summary = structured({
            schema_definition: { tables: 2, current: false },
            diagrams: [{ name: "Main", figures: 2, connections: 1 }],
        });
        const caller = createCaller({
            // The summary without arguments, rows with all_rows or diagram.
            "msm.get_schema_diagrams": (args) => {
                return args.all_rows === true || args.diagram !== undefined
                    ? structured(rows) : summary;
            },
            "msm.get_schema_diagram_image": scalar("data:image/png;base64,AA"),
            "msm.edit_schema_diagram": structured({ files: ["/p/a.sql"] }),
        });
        const api = new MsmApi(caller);

        expect(await api.listSchemaDiagrams(PROJECT)).toEqual({
            schemaDefinition: { tables: 2, current: false },
            diagrams: [{ name: "Main", figures: 2, connections: 1 }],
        });
        expect(await api.getSchemaDiagrams(PROJECT)).toEqual(rows);
        await api.getSchemaDiagrams(PROJECT, "Main");
        expect(await api.getSchemaDiagramImage(PROJECT, "Main", "logo"))
            .toBe("data:image/png;base64,AA");
        const document = { format: "msm-diagram/1" as const, name: "Main",
            width: 1, height: 1, layers: [], figures: [], connections: [] };
        expect(await api.setSchemaDiagram(PROJECT, document))
            .toEqual({ files: ["/p/a.sql"] });
        expect(caller.calls.map((call) => { return [call.name, call.args]; }))
            .toEqual([
                ["msm.get_schema_diagrams", { schema_project_path: PROJECT }],
                ["msm.get_schema_diagrams", { all_rows: true,
                    schema_project_path: PROJECT }],
                ["msm.get_schema_diagrams", { schema_project_path: PROJECT,
                    diagram: "Main" }],
                ["msm.get_schema_diagram_image", { diagram: "Main",
                    figure_id: "logo", schema_project_path: PROJECT }],
                ["msm.edit_schema_diagram", { action: "set", document,
                    schema_project_path: PROJECT }],
            ]);
    });

    it("refuses an older shell's rows where the diagram summary is asked for",
        async () => {
            const caller = createCaller({
                "msm.get_schema_diagrams": structured([]),
            });

            await expect(new MsmApi(caller).listSchemaDiagrams(PROJECT))
                .rejects.toBeInstanceOf(OutdatedMsmError);
        });

    it("reads a project without diagrams, a schema edit's result, and "
        + "makes an empty diagram",
        async () => {
            const caller = createCaller({
                "msm.get_schema_diagrams": structured({
                    schema_definition: null, diagrams: [],
                }),
                "msm.edit_schema_diagram": (args) => {
                    return structured(args.action === "create"
                        ? { name: "Diagram 1", figures: 0, connections: 0,
                            files: ["/p/a.sql"] }
                        : { files: ["/p/a.sql"] });
                },
                "msm.edit_schema": structured({
                    rows: [], files: ["/p/a.sql"],
                    migration: ["RENAME TABLE `a` TO `b`"],
                    migration_file: null,
                    notes: [{ kind: "string-reference", message: "Look." }],
                }),
            });
            const api = new MsmApi(caller);
            const edits = [{ op: "rename_table", table: "a", new_name: "b" }];

            expect(await api.listSchemaDiagrams(PROJECT))
                .toEqual({ diagrams: [] });
            expect(await api.editSchema(PROJECT, edits, "sha256:x")).toEqual({
                rows: [], files: ["/p/a.sql"],
                migration: ["RENAME TABLE `a` TO `b`"],
                notes: [{ kind: "string-reference", message: "Look." }],
            });
            expect(caller.calls[1]).toEqual({ name: "msm.edit_schema",
                args: { edits, base_hash: "sha256:x",
                    schema_project_path: PROJECT } });
            // A stored reference's file, named by its schema.
            await api.editSchema(PROJECT, edits, "sha256:r", "sakila");
            expect(caller.calls.pop()).toEqual({ name: "msm.edit_schema",
                args: { edits, base_hash: "sha256:r",
                    schema_project_path: PROJECT, schema: "sakila" } });

            // An empty diagram: no tables, which msm would default to all.
            await api.createEmptySchemaDiagram(PROJECT, "Diagram 1");
            expect(caller.calls[2]).toEqual({
                name: "msm.edit_schema_diagram",
                args: { action: "create", diagram: "Diagram 1", tables: [],
                    schema_project_path: PROJECT } });

            // Removed and renamed by name; msm answers the files written.
            expect(await api.removeSchemaDiagram(PROJECT, "Main"))
                .toEqual(["/p/a.sql"]);
            expect(caller.calls[3]).toEqual({
                name: "msm.edit_schema_diagram",
                args: { action: "remove", diagram: "Main",
                    schema_project_path: PROJECT } });
            expect(await api.renameSchemaDiagram(PROJECT, "Main", "Overview"))
                .toEqual(["/p/a.sql"]);
            expect(caller.calls[4]).toEqual({
                name: "msm.edit_schema_diagram",
                args: { action: "rename", diagram: "Main", new_name: "Overview",
                    schema_project_path: PROJECT } });
        });

    it("writes CREATEs and DROPs of schema objects and REST items with "
        + "one tool, its REST notes with msm's", async () => {
        const result = {
            rows: [], files: ["/p/a.sql"], migration: ["DROP VIEW `v`"],
            migration_file: null,
            notes: [{ kind: "string-reference", message: "Look." }],
            rest_notes: ["The service is only named."],
            removed: [{ file: "/p/a.sql", line: 9 }],
            statements: [
                { action: "dropped", kind: "view", names: ["v"], skipped: [] },
                { action: "dropped", kind: "service", service: "/svc" },
            ],
        };
        const caller = createCaller({ "msm.set_schema_statements": {
            content: [{ type: "text", text: JSON.stringify(result) }],
            structuredContent: { result }, isError: false,
        } });
        const api = new MsmApi(caller);
        const statements = ["DROP VIEW `v`;", "DROP REST SERVICE /svc;"];

        expect(await api.setSchemaStatements(PROJECT, statements, "sha256:x"))
            .toEqual({
                rows: [], files: ["/p/a.sql"], migration: ["DROP VIEW `v`"],
                notes: [{ kind: "string-reference", message: "Look." },
                    { kind: "rest", message: "The service is only named." }],
                removed: result.removed, statements: result.statements,
            });
        await api.setSchemaStatements(PROJECT, ["CREATE VIEW `w` AS SELECT 1"],
            "sha256:x", { expect: [{ kind: "view", name: "w" }],
                replaces: { kind: "object", service: "/svc", schema: "/s",
                    object: "/o" } });
        expect(caller.calls.map((call) => { return call.args; })).toEqual([
            { schema_project_path: PROJECT, base_hash: "sha256:x",
                statements },
            { schema_project_path: PROJECT, base_hash: "sha256:x",
                statements: ["CREATE VIEW `w` AS SELECT 1"],
                expect: [{ kind: "view", name: "w" }],
                replaces: { kind: "object", service: "/svc", schema: "/s",
                    object: "/o" } },
        ]);
    });

    it("renames a schema, asking first, a name or none", async () => {
        const moved = "/work/store.msm.project";
        const caller = createCaller({
            "msm.rename_schema": {
                content: [{ type: "text", text: JSON.stringify({
                    allowed: true, reason: null, message: null,
                    project_path: moved, previous_project_path: PROJECT,
                    files: [`${moved}/msm.project.json`], migration: [],
                    warnings: ["Project shop2 depends on sakila."],
                }) }],
                isError: false,
            },
        });
        const api = new MsmApi(caller);

        expect(await api.renameSchema(PROJECT, "store", true)).toEqual({
            allowed: true, projectPath: moved, previousProjectPath: PROJECT,
            files: [`${moved}/msm.project.json`], migration: [],
            warnings: ["Project shop2 depends on sakila."], dependents: [],
        });
        expect(caller.calls[0]).toEqual({ name: "msm.rename_schema",
            args: { schema_project_path: PROJECT, new_schema_name: "store",
                dry_run: true } });
        // Without a name: only what does not depend on one is checked.
        await api.renameSchema(PROJECT, undefined, true);
        expect(caller.calls[1].args).toEqual({ schema_project_path: PROJECT,
            dry_run: true });
    });

    it("reads the projects that follow a rename", async () => {
        const hr = "/work/hr.msm.project";
        const caller = createCaller({
            "msm.rename_schema": {
                content: [{ type: "text", text: JSON.stringify({
                    allowed: true, project_path: PROJECT,
                    previous_project_path: PROJECT, files: [], migration: [],
                    warnings: [], dependents: [
                        { project_path: hr,
                            files: [`${hr}/msm.project.json`],
                            warnings: ["The project could not follow the "
                                + "rename, it was left as it is: denied"] },
                        // Not one msm writes: left out.
                        { files: [] },
                    ],
                }) }],
                isError: false,
            },
        });

        expect((await new MsmApi(caller).renameSchema(PROJECT, "store",
            false)).dependents).toEqual([{ projectPath: hr,
            files: [`${hr}/msm.project.json`],
            warnings: ["The project could not follow the rename, it was "
                + "left as it is: denied"] }]);
    });

    it("reads and writes a table's online ALTER TABLE, and starts one",
        async () => {
            const defaults = { maxRebuildBytes: 10, galeraMaxBytes: 5,
                nboLock: null, maxLockedBytes: null, lockWait: 5,
                maxRetries: 10 };
            const caller = createCaller({
                "msm.get_online_alter_settings": structured({ defaults,
                    setting: { enabled: true }, table: "orders",
                    enabled: true, options: defaults }),
                "msm.set_project_settings": structured(
                    ["/p/msm.project.json"]),
                "msm.get_online_alter_defaults": structured(defaults),
                "msm.online_alter_table": structured({ task_id: "t1",
                    status: "pending" }),
            });
            const api = new MsmApi(caller);

            expect((await api.getOnlineAlterSettings(PROJECT, "orders"))
                .defaults).toEqual(defaults);
            expect((await api.getOnlineAlterSettings(PROJECT)).setting)
                .toEqual({ enabled: true });
            expect(await api.setProjectSettings(PROJECT, { onlineAlter:
                { lockWait: 9 } })).toEqual(["/p/msm.project.json"]);
            expect(await api.onlineAlterDefaults()).toEqual(defaults);
            expect(await api.onlineAlterTable("c1", "shop", "orders",
                "ADD COLUMN `q` INT", { lockWait: 9 }))
                .toEqual({ task_id: "t1", status: "pending" });
            expect(caller.calls.map((call) => {
                return [call.name, call.args];
            })).toEqual([
                ["msm.get_online_alter_settings", { table: "orders",
                    schema_project_path: PROJECT }],
                ["msm.get_online_alter_settings",
                    { schema_project_path: PROJECT }],
                ["msm.set_project_settings", { settings: { onlineAlter:
                    { lockWait: 9 } }, schema_project_path: PROJECT }],
                ["msm.get_online_alter_defaults", {}],
                ["msm.online_alter_table", { connection_id: "c1",
                    schema: "shop", table: "orders",
                    spec: "ADD COLUMN `q` INT", options: { lockWait: 9 } }],
            ]);
        });

    it("names the licenses the plugin ships templates for", () => {
        expect([...MSM_LICENSES].sort()).toEqual(
            ["BSD", "GPL-2.0", "MIT", "None"]);
    });

    // The server has no tool listing them, so a template added to the
    // plugin is to be added to MSM_LICENSES too.
    it.skipIf(!existsSync(LICENSE_TEMPLATES))(
        "names every license template of the plugin checkout", () => {
            const templates = readdirSync(LICENSE_TEMPLATES)
                .filter((file) => { return file.endsWith(".txt"); })
                .map((file) => { return file.slice(0, -4); }).sort();

            expect([...MSM_LICENSES].sort()).toEqual(templates);
        });
});

describe("MsmApi's object scripts", () => {
    it("asks for a script with the server's names, sending only what is set",
        async () => {
            const caller = createCaller({
                "msm.get_object_script": structured({
                    sql: "CREATE OR REPLACE TRIGGER ...",
                    cursor: { line: 5, column: 4 },
                    selection_end: { line: 5, column: 36 },
                }),
            });
            const api = new MsmApi(caller);

            expect(await api.getObjectScript({ kind: "trigger",
                schema: "shop", name: "t", table: "orders",
                template: "my ${name}" })).toEqual({
                sql: "CREATE OR REPLACE TRIGGER ...",
                cursor: { line: 5, column: 4 },
                selectionEnd: { line: 5, column: 36 },
            });
            await api.getObjectScript({ kind: "view", schema: "shop",
                name: "v", language: "SQL", query: "SELECT 1" });

            expect(caller.calls.map((call) => { return call.args; })).toEqual([
                { object_type: "trigger", schema_name: "shop",
                    object_name: "t", table_name: "orders",
                    template: "my ${name}" },
                { object_type: "view", schema_name: "shop", object_name: "v",
                    language: "SQL", query: "SELECT 1" },
            ]);
        });

    it("puts the selection's end at the cursor where msm says none",
        async () => {
            const caller = createCaller({
                "msm.get_object_script": structured({
                    sql: "x", cursor: { line: 0, column: 1 } }),
            });

            expect((await new MsmApi(caller).getObjectScript({ kind: "event",
                schema: "s", name: "e" })).selectionEnd)
                .toEqual({ line: 0, column: 1 });
        });

    it("says why msm refused a script", async () => {
        const caller = createCaller({
            "msm.get_object_script": failure(
                "JavaScript is not supported yet for a procedure script."),
        });

        await expect(new MsmApi(caller).getObjectScript({ kind: "procedure",
            schema: "s", name: "p", language: "JavaScript" }))
            .rejects.toThrow("JavaScript is not supported yet");
    });

    it("reads msm's script templates", async () => {
        const templates = { templates: { view: { SQL: "CREATE ..." } },
            placeholders: { view: ["schema", "name", "query"] } };
        const caller = createCaller({
            "msm.get_object_script_templates": structured(templates),
        });

        expect(await new MsmApi(caller).getObjectScriptTemplates())
            .toEqual(templates);
        expect(caller.calls).toEqual([{
            name: "msm.get_object_script_templates", args: {} }]);
    });
});
