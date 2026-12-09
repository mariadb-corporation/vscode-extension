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

import { spawn, spawnSync } from "node:child_process";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";

/**
 * Runs the UI tests: VS Code with the packaged extension, driven by
 * ExTester through WebDriver.
 *
 *     MARIADB_SHELL=/path/to/mariadb-shell npm run ui-test [suite...]
 *
 * The shell loads mcp_plugin, rest_plugin and msm_plugin from a
 * mariadb-shell-plugins checkout: `MARIADB_SHELL_PLUGINS`, or by default
 * the `mariadb-shell-plugins` folder next to this repository.
 *
 * The tests are split into suites by area - `core` (startup, connections,
 * SQL and results, the sandbox lifecycle), `mrs`, `dump-load`, `restd`
 * and `lsp` - so a
 * change to one area is tested without running the rest. Each suite runs
 * in a VS Code of its own with a sandbox of its own: `01-sandbox` deploys
 * it and creates the `uitest` schema every suite works on, and
 * `99-cleanup` deletes it again. Name suites to run only those (`npm run
 * ui-test -- mrs`, or `npm run ui-test:mrs`); none named runs them all,
 * one after the other, and a suite that fails does not stop the next.
 *
 * The extension takes the first `mariadb-shell` on the PATH, so each
 * suite puts a wrapper there that starts the given shell with a
 * configuration home of its own: its connections, its sandboxes (in a
 * directory of the suite's), its secrets (the login-path credential
 * helper, its login file in that home) and the plugins above,
 * never the user's. `mariadbd` has to be on the PATH for the
 * sandboxes, and `mariadb-lsp` for the language server (or named with
 * `MARIADB_LSP`). Everything a suite made is removed when it ends, also when
 * its tests fail.
 *
 * Arguments that name no suite are passed to `extest setup-and-run`;
 * `UI_TEST_GLOB` runs the files it matches as one run instead, without
 * the suites' setup and cleanup. `UI_TEST_SUITE_MINUTES` (default 20)
 * is how long a suite may take before it is stopped. Ctrl-C, SIGTERM
 * or SIGHUP stop the suite running and end the run.
 */

const root = resolve(__dirname, "../..");
/** The mariadb-shell-plugins checkout whose plugins the shell loads. */
const repo = resolve(process.env.MARIADB_SHELL_PLUGINS
    ?? join(root, "..", "mariadb-shell-plugins"));
const PLUGINS = ["mcp_plugin", "rest_plugin", "msm_plugin"];
const compiled = "out/ui-test/tests";

/**
 * How long a suite may run. ExTester does not exit when ChromeDriver
 * fails to start - its port taken in the moment between being picked
 * and being bound - so without a limit such a run waits forever and the
 * suites after it never start.
 *
 * @returns The limit in milliseconds, or undefined when
 *          `UI_TEST_SUITE_MINUTES` is not a positive number.
 */
const suiteTimeoutMs = (): number | undefined => {
    const minutes = Number(process.env.UI_TEST_SUITE_MINUTES ?? "20");

    return Number.isFinite(minutes) && minutes > 0
        ? minutes * 60_000
        : undefined;
};

/** Deploys the suite's sandbox and creates the schema the tests use. */
const SETUP = "01-sandbox";
/** Deletes the suite's sandbox, and its connection with it. */
const CLEANUP = "99-cleanup";

/**
 * The suites, by name: the test files of each, in the order they run.
 * Each starts with SETUP and ends with CLEANUP - `core` with `00-startup`
 * first, as it checks the views of a first start, before anything is in
 * them - and `msm` with `10-msm-projects` before `09-msm`, as it checks
 * the MSM Projects view empty, and a project created in the Explorer is
 * listed there.
 */
const SUITES: Record<string, string[]> = {
    core: ["00-startup", SETUP, "03-connections", "12-schema-editor",
        "04-sql-results", "05-lifecycle", CLEANUP],
    mrs: [SETUP, "02-mrs", CLEANUP],
    "dump-load": [SETUP, "06-dump-load", CLEANUP],
    restd: [SETUP, "07-restd", CLEANUP],
    lsp: [SETUP, "08-lsp", CLEANUP],
    msm: [SETUP, "10-msm-projects", "11-msm-diagrams", "09-msm", CLEANUP],
    // The MSM Projects view and schema diagrams alone: no sandbox needed.
    "msm-diagrams": ["10-msm-projects", "11-msm-diagrams"],
    "object-scripts": [SETUP, "13-object-scripts", CLEANUP],
};

/**
 * The test files that need a workspace folder, `files/workspace`: the
 * Explorer's menus are on the files of a workspace, which the others do
 * without. A run of one of them opens it at the start, as opening a folder
 * later reloads the window.
 */
const WORKSPACE_FILES = ["09-msm", "10-msm-projects", "11-msm-diagrams"];

/**
 * @param testFiles A run's test files, or the glob naming them.
 *
 * @returns Whether one of them needs a workspace folder.
 */
const needsWorkspace = (testFiles: string[]): boolean => {
    return testFiles.some((file) => {
        return WORKSPACE_FILES.some((name) => { return file.includes(name); });
    });
};

/** The signals that end the run, with the exit code each ends it with. */
const STOP_SIGNALS = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 } as const;

/** The process group of the suite running now, while one is. */
let runningGroup: number | undefined;

/** The exit code of the signal that ended the run, once one did. */
let interruptedWith: number | undefined;

/**
 * Kills the process group of the suite running now, if there is one.
 *
 * @param reason Why, for the log.
 *
 * @returns Nothing.
 */
const stopRunningGroup = (reason: string): void => {
    if (runningGroup === undefined) {
        return;
    }
    console.error(`The run was stopped: ${reason}`);
    try {
        process.kill(-runningGroup, "SIGKILL");
    } catch {
        // Gone already.
    }
};

/*
 * A suite runs in a process group of its own, which neither the terminal's
 * Ctrl-C nor a closed terminal nor a SIGTERM from a task reaches: each is
 * passed on to it here, and ends the run - no suite after it starts. The
 * handlers stay for the whole run, so a second Ctrl-C does not kill the
 * runner before it has cleaned up. And should the runner exit anyway, the
 * group goes with it.
 */
for (const [signal, code] of Object.entries(STOP_SIGNALS)) {
    process.on(signal, () => {
        interruptedWith ??= code;
        stopRunningGroup(signal);
    });
}
process.on("exit", () => {
    stopRunningGroup("the runner exited");
    restoreClipboard();
});

/**
 * The clipboard's text as the run found it, while the run has it. Two
 * tests check what a Copy command put there (`clipboard()` in
 * `lib/ui.ts`), clearing it first: the clipboard is the whole machine's,
 * so they would take away what the user had copied. It is given back when
 * the runner exits, however - finished, failed or interrupted. Text only:
 * `pbpaste` reads nothing else, so an image copied is not given back (and
 * an empty clipboard is left as the tests left it).
 */
let savedClipboard: string | undefined;

/** Keeps the clipboard's text, on macOS, where the tests use it. */
const saveClipboard = (): void => {
    if (process.platform !== "darwin") {
        return;
    }
    const pasted = spawnSync("pbpaste", { encoding: "utf8" });
    if (pasted.status === 0 && pasted.stdout !== "") {
        savedClipboard = pasted.stdout;
    }
};

/** Gives the clipboard's text back, once. */
const restoreClipboard = (): void => {
    if (savedClipboard === undefined) {
        return;
    }
    spawnSync("pbcopy", { input: savedClipboard });
    savedClipboard = undefined;
};

/**
 * Runs a command in a process group of its own, stopping the whole group
 * - ExTester, the VS Code and the ChromeDriver it started - when the
 * time is up or the run is interrupted. A kill of the command alone
 * would leave those running, holding their ports and the storage the
 * next suite needs.
 *
 * @param command The command.
 * @param args Its arguments.
 * @param options Where, with what environment, and for how long.
 *
 * @returns Its exit code, 1 when it was stopped or could not start.
 */
const runGroup = async (
    command: string,
    args: string[],
    options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number },
): Promise<number> => {
    if (interruptedWith !== undefined) {
        // Interrupted while the suite was being set up.
        return interruptedWith;
    }
    const { timeoutMs, ...spawnOptions } = options;
    const child = spawn(command, args,
        { ...spawnOptions, stdio: "inherit", detached: true });
    // No pid when it could not start; the error event says why.
    runningGroup = child.pid;
    const timer = setTimeout(() => {
        stopRunningGroup(`over ${String(timeoutMs / 60_000)} minutes`);
    }, timeoutMs);

    try {
        return await new Promise<number>((done) => {
            child.once("error", (error) => {
                console.error(`Could not run ${command}: ${error.message}`);
                done(1);
            });
            child.once("exit", (code) => { done(code ?? 1); });
        });
    } finally {
        clearTimeout(timer);
        runningGroup = undefined;
    }
};

const freePort = async (): Promise<number> => {
    return await new Promise((done) => {
        const server = createServer();
        server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            const port = typeof address === "object" && address !== null
                ? address.port : 0;
            server.close(() => { done(port); });
        });
    });
};

/**
 * Runs test files in a VS Code of their own, with a shell home, a
 * sandbox directory and ports of their own.
 *
 * @param shell The mariadb-shell to test with.
 * @param testFiles The files, in the order they run.
 * @param extraArgs Passed on to `extest setup-and-run`.
 * @param timeoutMs How long the run may take.
 *
 * @returns The exit code of the run.
 */
const runFiles = async (
    shell: string,
    testFiles: string[],
    extraArgs: string[],
    timeoutMs: number,
): Promise<number> => {
    const workspace = needsWorkspace(testFiles);
    const work = mkdtempSync(join(tmpdir(), "mariadb-ui-test-"));
    const home = join(work, "shell-home");
    const bin = join(work, "bin");
    const sandboxes = join(work, "sandboxes");
    const files = join(work, "files");
    const folder = join(files, "workspace");
    for (const dir of [join(home, "plugins"), bin, sandboxes, files,
        ...(workspace ? [folder] : [])]) {
        mkdirSync(dir, { recursive: true });
    }
    for (const plugin of PLUGINS) {
        symlinkSync(join(repo, plugin), join(home, "plugins", plugin));
    }
    // The secrets too: the keychain is the whole user's, whatever the
    // configuration home, so the connections would be the user's. The
    // login-path helper keeps them in the login file MYSQL_TEST_LOGIN_FILE
    // names, here in the home (~/.mylogin.cnf without it). Release builds
    // have it; the plaintext helper is a development build's only.
    writeFileSync(join(home, "options.json"), JSON.stringify({
        "sandboxDir": sandboxes,
        "credentialStore.helper": "login-path",
    }, undefined, 4));
    const wrapper = join(bin, "mariadb-shell");
    writeFileSync(wrapper, "#!/bin/sh\n"
        + `MARIADB_SHELL_USER_CONFIG_HOME='${home}' `
        + `MYSQL_TEST_LOGIN_FILE='${join(home, ".mylogin.cnf")}' `
        + `exec '${shell}' "$@"\n`);
    chmodSync(wrapper, 0o755);
    // The language server: MARIADB_LSP if given, else whatever the PATH has.
    const lsp = process.env.MARIADB_LSP;
    if (lsp !== undefined && lsp !== "") {
        symlinkSync(resolve(lsp), join(bin, "mariadb-lsp"));
    }

    const storage = join(root, ".vscode-test", "extest");
    // ExTester installs the current build here but never removes others:
    // an older build left from a past run, one under another name too,
    // registers the same views first and hides the build under test. The
    // extension has no dependencies, so the folder starts empty.
    const extensions = join(storage, "extensions");
    rmSync(extensions, { recursive: true, force: true });
    // A run started from inside VS Code - its terminal, or an agent in its
    // extension host - inherits what makes Electron run as plain Node and
    // what ties a window to that VS Code; the test instance must have none
    // of it, or it exits the moment ChromeDriver starts it.
    const inherited = Object.fromEntries(Object.entries(process.env).filter(
        ([name]) => {
            return !name.startsWith("VSCODE_") && !name.startsWith("ELECTRON_");
        }));
    const env = {
        ...inherited,
        PATH: [bin, process.env.PATH ?? ""].join(delimiter),
        // Says the environment is final. Without it VS Code on macOS reads
        // the login shell's environment and takes ITS PATH, which finds the
        // user's own shell - with the user's own connections - before the
        // wrapper.
        VSCODE_CLI: "1",
        // And should anything still start the shell another way, it is the
        // run's configuration it gets.
        MARIADB_SHELL_USER_CONFIG_HOME: home,
        // What the tests read: ports for the sandboxes they deploy, and a
        // directory for the files they write and upload.
        UI_TEST_PORT: String(await freePort()),
        UI_TEST_PORT2: String(await freePort()),
        UI_TEST_FILES: files,
        ...(workspace ? { UI_TEST_WORKSPACE: folder } : {}),
        // Set where the run deploys the sandbox that later files use.
        ...(testFiles.some((file) => { return file.includes(SETUP); })
            ? { UI_TEST_SANDBOX: "1" } : {}),
        UI_TEST_SCREENSHOTS: join(storage, "screenshots"),
        UI_TEST_STORAGE: storage,
    };

    try {
        return await runGroup(join(root, "node_modules", ".bin", "extest"), [
            "setup-and-run",
            ...testFiles,
            // Before the next option: it takes every argument up to one.
            ...(workspace ? ["--open_resource", folder] : []),
            "--storage", storage,
            "--extensions_dir", extensions,
            "--code_settings", join(root, "ui-test", "settings.json"),
            "--mocha_config", join(root, "ui-test", ".mocharc.json"),
            "--code_version", process.env.UI_TEST_CODE_VERSION ?? "max",
            ...extraArgs,
        ], { cwd: root, env, timeoutMs });
    } finally {
        // A sandbox a failed run left behind stops with its directory gone.
        spawnSync("pkill", ["-f", sandboxes]);
        // A server that was killed may still be writing for a moment.
        rmSync(work, {
            recursive: true, force: true, maxRetries: 10, retryDelay: 500,
        });
    }
};

const main = async (): Promise<number> => {
    saveClipboard();
    const shell = process.env.MARIADB_SHELL;
    if (shell === undefined || shell === "") {
        console.error("Set MARIADB_SHELL to the mariadb-shell to test with.");

        return 2;
    }
    const missing = PLUGINS.filter((plugin) => !existsSync(join(repo, plugin)));
    if (missing.length > 0) {
        console.error(`${repo} has no ${missing.join(", ")}: set `
            + "MARIADB_SHELL_PLUGINS to a mariadb-shell-plugins checkout.");

        return 2;
    }
    const timeoutMs = suiteTimeoutMs();
    if (timeoutMs === undefined) {
        console.error("Set UI_TEST_SUITE_MINUTES to a number of minutes "
            + `above 0, not "${process.env.UI_TEST_SUITE_MINUTES ?? ""}".`);

        return 2;
    }

    const named: string[] = [];
    const extraArgs: string[] = [];
    for (const arg of process.argv.slice(2)) {
        (Object.hasOwn(SUITES, arg) ? named : extraArgs).push(arg);
    }
    if (process.env.UI_TEST_GLOB !== undefined) {
        return await runFiles(shell, [process.env.UI_TEST_GLOB], extraArgs,
            timeoutMs);
    }

    const outcomes: Array<[string, number]> = [];
    for (const name of named.length > 0 ? named : Object.keys(SUITES)) {
        if (interruptedWith !== undefined) {
            console.log(`${name}: not run, the run was interrupted`);
            continue;
        }
        console.log(`\n=== UI test suite: ${name} ===\n`);
        // One pattern per file, so the order holds: ExTester adds the
        // files of one pattern in no set order.
        const files = SUITES[name].map((file) => {
            return `${compiled}/${file}.test.js`;
        });
        outcomes.push(
            [name, await runFiles(shell, files, extraArgs, timeoutMs)]);
    }

    if (outcomes.length > 1) {
        console.log("\n=== UI test suites ===");
        for (const [name, code] of outcomes) {
            console.log(`${name}: ${code === 0 ? "passed" : "FAILED"}`);
        }
    }

    if (interruptedWith !== undefined) {
        return interruptedWith;
    }

    return outcomes.some(([, code]) => { return code !== 0; }) ? 1 : 0;
};

void main().then((code) => { process.exitCode = code; });
