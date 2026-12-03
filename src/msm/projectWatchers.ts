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

import type * as vscode from "vscode";

import { SettledSaves } from "./settledSaves.js";

/** The kinds of file of a project a watcher tells apart. */
const PROJECT_FILE_KINDS = ["script", "settings"] as const;

/** What changed in a project folder. */
export type ProjectFileKind = typeof PROJECT_FILE_KINDS[number];

/**
 * The files of a project a watcher follows, relative to its folder: the
 * development script with its sections (Section 160 holds the diagrams,
 * and the snapshot before msm moved it), the snapshot msm keeps in
 * `development/schema_definition.json` - remade on its own where only its
 * `source_hash` moves - and `msm.project.json`.
 */
export const PROJECT_WATCH_GLOB =
    "{development/**/*.sql,development/schema_definition.json,"
    + "msm.project.json}";

/**
 * @param path A file that changed in a project folder.
 *
 * @returns Which of the project's files it is.
 */
export const projectFileKind = (path: string): ProjectFileKind => {
    return /[\\/]msm\.project\.json$/u.test(path) ? "settings" : "script";
};

/**
 * Starts following a project folder's files.
 *
 * @param projectPath The project folder.
 * @param changed Called with each file created, changed or deleted.
 *
 * @returns What stops it.
 */
export type ProjectWatchFactory = (projectPath: string,
    changed: (path: string) => void) => vscode.Disposable;

/**
 * Follows the files of MSM projects on disk, so what msm writes for an
 * agent (or a text editor) shows in the views: the extension's own msm
 * calls write the same files, which the work tells apart (it compares what
 * the project has with what it last read or wrote).
 *
 * Changes settle first, per project and kind: msm writes the script and its
 * sections one after the other, and one look is enough for them.
 */
export class ProjectWatchers {
    readonly #watchers = new Map<string, vscode.Disposable>();
    /**
     * Folders followed from a change known otherwise (`run`): kept by
     * `set`, which the server's list alone does not name.
     */
    readonly #ran = new Set<string>();
    readonly #settled: SettledSaves;

    /**
     * @param watch Starts following a folder.
     * @param work What a project's settled changes lead to; its failure is
     *             the caller's to report.
     * @param delayMs How long changes of a project settle.
     */
    public constructor(
        private readonly watch: ProjectWatchFactory,
        work: (projectPath: string, kind: ProjectFileKind) => Promise<void>,
        delayMs = 300,
    ) {
        this.#settled = new SettledSaves((key) => {
            const at = key.indexOf("\n");

            return work(key.slice(at + 1),
                key.slice(0, at) as ProjectFileKind);
        }, delayMs);
    }

    /**
     * Follows exactly these project folders, and those a change known
     * otherwise (`run`) named: new ones start, others stop.
     *
     * @param projectPaths The folders.
     */
    public set(projectPaths: readonly string[]): void {
        const wanted = new Set([...projectPaths, ...this.#ran]);
        for (const path of [...this.#watchers.keys()]) {
            if (!wanted.has(path)) {
                this.remove(path);
            }
        }
        for (const path of wanted) {
            this.add(path);
        }
    }

    /**
     * Follows a project folder too, where it is not yet.
     *
     * @param projectPath The folder.
     */
    public add(projectPath: string): void {
        if (this.#watchers.has(projectPath)) {
            return;
        }
        this.#watchers.set(projectPath, this.watch(projectPath, (path) => {
            this.#settled.run(`${projectFileKind(path)}\n${projectPath}`);
        }));
    }

    /**
     * Takes a change of a project's file that is known otherwise (a save
     * in an editor), and follows the folder from now on: it settles with
     * the watcher's report of the same write.
     *
     * @param projectPath The folder.
     * @param kind Which of its files changed.
     */
    public run(projectPath: string, kind: ProjectFileKind): void {
        this.#ran.add(projectPath);
        this.add(projectPath);
        this.#settled.run(`${kind}\n${projectPath}`);
    }

    /**
     * Stops following a project folder, its changes waiting dropped.
     *
     * @param projectPath The folder.
     */
    public remove(projectPath: string): void {
        this.#watchers.get(projectPath)?.dispose();
        this.#watchers.delete(projectPath);
        this.#ran.delete(projectPath);
        this.cancel(projectPath);
    }

    /**
     * Drops a project folder's changes waiting; it is still followed.
     *
     * @param projectPath The folder.
     */
    public cancel(projectPath: string): void {
        for (const kind of PROJECT_FILE_KINDS) {
            this.#settled.cancel(`${kind}\n${projectPath}`);
        }
    }

    /** Stops following every folder. */
    public dispose(): void {
        for (const watcher of this.#watchers.values()) {
            watcher.dispose();
        }
        this.#watchers.clear();
        this.#settled.dispose();
    }
}
