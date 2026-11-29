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

import { SettledSaves } from "./settledSaves.js";

/** What changed in a project folder. */
export type ProjectFileKind = "script" | "settings";

/**
 * The files of a project a watcher follows, relative to its folder: the
 * development script with its sections (Section 160 holds the diagrams
 * and the snapshot), and `msm.project.json`.
 */
export const PROJECT_WATCH_GLOB = "{development/**/*.sql,msm.project.json}";

/**
 * @param path A file that changed in a project folder.
 *
 * @returns Which of the project's files it is.
 */
export const projectFileKind = (path: string): ProjectFileKind => {
    return /[\\/]msm\.project\.json$/u.test(path) ? "settings" : "script";
};

/** Something to stop. */
export interface IStoppable {
    dispose(): void;
}

/**
 * Starts following a project folder's files.
 *
 * @param projectPath The project folder.
 * @param changed Called with each file created, changed or deleted.
 *
 * @returns What stops it.
 */
export type ProjectWatchFactory = (projectPath: string,
    changed: (path: string) => void) => IStoppable;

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
    readonly #watchers = new Map<string, IStoppable>();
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

    /** The project folders followed. */
    public get projects(): string[] {
        return [...this.#watchers.keys()];
    }

    /**
     * Follows exactly these project folders: new ones start, others stop.
     *
     * @param projectPaths The folders.
     */
    public set(projectPaths: readonly string[]): void {
        const wanted = new Set(projectPaths);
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
     * Stops following a project folder, its changes waiting dropped.
     *
     * @param projectPath The folder.
     */
    public remove(projectPath: string): void {
        this.#watchers.get(projectPath)?.dispose();
        this.#watchers.delete(projectPath);
        for (const kind of ["script", "settings"] as const) {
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
