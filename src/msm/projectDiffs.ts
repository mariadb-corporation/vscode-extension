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

/**
 * The diffs of the MSM projects' schemas, as the MSM Projects view marks
 * its rows with them, the way the Explorer marks files git changed: the
 * project's own schema (compared with a release or a server, from its row
 * or its diagram's Diff bar) and each schema it references (compared with
 * a server).
 *
 * A diff is only ever made when the user asks for one; it is kept until
 * the user clears it or compares again, and marked stale when the project
 * changes, not compared again.
 */

import * as vscode from "vscode";

import { DIFF_KIND_SINGULAR, differingCount, diffKindOf, kindDiffOf,
    kindDifferingCount, type DiffKind,
    type IDiagramDiff } from "../modeler/modelFormat.js";
import { badgeOf, objectDiffMark, otherOnly, sidesOf,
    type DiffMark } from "../modeler/objectDiffMarks.js";
import type { DiffComparison } from "../modeler/schemaDiff.js";
import { counted } from "../text.js";

/** The scheme of the rows' `resourceUri`s the diffs decorate. */
export const DIFF_SCHEME = "mariadb-msm-diff";

/** A schema's diff: what it was compared with, and what was found. */
export interface IProjectSchemaDiff {
    comparison: DiffComparison;
    diff: IDiagramDiff;
}

/**
 * What a diff was made against: the project whose change may make it old
 * (the project itself, or the linked project a referenced schema is of),
 * and the hash of what was compared there.
 */
export interface IDiffBasis {
    watch: string;
    hash?: string;
}

/** A project's diffs, as its diagrams show them. */
export interface IProjectDiffs {
    own?: IProjectSchemaDiff;
    /** By the referenced schema's lower-cased name. */
    referenced: Record<string, IDiagramDiff>;
}

/**
 * Where a schema's or folder's row is, as its `resourceUri` says it. An
 * object's row has none: IObjectRowPlace.
 */
interface IDiffRowPlace {
    projectPath: string;
    /** The schema the project references; none for its own. */
    reference?: string;
    /** The folder of a kind of object, singular: `table`. */
    objectType?: string;
}

/** Where an object's row is. */
export interface IObjectRowPlace {
    projectPath: string;
    /** The schema the project references; none for its own. */
    reference?: string;
    /** Its kind, singular: `table`. */
    objectType: string;
    name: string;
}

/** The color of what changed, as git's in the Explorer. */
const MODIFIED_COLOR = "gitDecoration.modifiedResourceForeground";

/**
 * The letter, color and icon of each mark, as git's in the Explorer and
 * the Source Control view.
 */
const MARK_LOOKS: Readonly<Record<DiffMark,
    { badge: string; color?: string; icon: string }>> = {
    changed: { badge: "M", color: MODIFIED_COLOR, icon: "diff-modified" },
    added: { badge: "A", color: "gitDecoration.addedResourceForeground",
        icon: "diff-added" },
    dropped: { badge: "D", color: "gitDecoration.deletedResourceForeground",
        icon: "diff-removed" },
    uncertain: { badge: "?", icon: "question" },
};

/**
 * What an object's row shows of its diff. Not a decoration: VS Code drags
 * a row with a `resourceUri` as a resource, and the editor area's drop
 * overlay would take its drop onto a diagram.
 */
export interface IObjectRowMark {
    /** Git's letter, for the row's description. */
    letter: string;
    /** The row's icon in place of its kind's: a codicon, in git's color. */
    icon: vscode.ThemeIcon;
    /** What differs, for the row's tooltip. */
    tooltip: string;
}

/** What a project's row shows of its schemas' diffs. */
export interface IProjectDiffSummary {
    /** For the row's description: that a diff is on, and against what. */
    description: string;
    /** For the row's tooltip: each schema's diff. */
    tooltip: string;
}

/** The most a count badge shows: a badge has two characters. */
const MAX_BADGE = 99;

/**
 * @param reference A referenced schema; none for the project's own.
 *
 * @returns The key its diff is kept under: names compared as the server
 *          does, without regard to case; the own schema's is empty, as no
 *          schema's name is.
 */
const keyOf = (reference?: string): string => {
    return reference?.toLowerCase() ?? "";
};

/**
 * @param place A row of a project's schema, or of one it references.
 *
 * @returns The `resourceUri` the row is decorated by.
 */
export const diffUriOf = (place: IDiffRowPlace): vscode.Uri => {
    const segments = [place.projectPath,
        place.reference === undefined ? "o" : `r:${place.reference}`,
        ...place.objectType === undefined ? [] : [place.objectType]];

    return vscode.Uri.from({ scheme: DIFF_SCHEME,
        path: `/${segments.map(encodeURIComponent).join("/")}` });
};

/**
 * @param uri A row's `resourceUri`.
 *
 * @returns Where the row is; undefined for another scheme's.
 */
export const diffRowOf = (uri: vscode.Uri): IDiffRowPlace | undefined => {
    if (uri.scheme !== DIFF_SCHEME) {
        return undefined;
    }
    const [projectPath, schema, objectType] = uri.path.slice(1)
        .split("/").map(decodeURIComponent);
    if (projectPath === undefined || schema === undefined) {
        return undefined;
    }

    return { projectPath,
        ...schema.startsWith("r:") ? { reference: schema.slice(2) } : {},
        ...objectType === undefined ? {} : { objectType } };
};

/**
 * @param node A schema row.
 * @param node.schema The schema's name.
 * @param node.referenced What the project keeps of it, where it references
 *                        it.
 *
 * @returns The schema it is, where the project references it; none for
 *          the project's own.
 */
export const referenceOf = (node: { schema: string;
    referenced?: unknown; }): string | undefined => {
    return node.referenced === undefined ? undefined : node.schema;
};

/**
 * @param diff A diff.
 *
 * @returns What a row's tooltip adds where the diff is older than the
 *          schema.
 */
const staleNote = (diff: IDiagramDiff): string => {
    return diff.stale === true
        ? " (made before the last change: compare again to update it)" : "";
};

/**
 * @param count A number of objects.
 *
 * @returns It as a badge.
 */
const countBadge = (count: number): string => {
    return String(Math.min(count, MAX_BADGE));
};

/**
 * @param count A number of objects.
 * @param singular What they are.
 *
 * @returns That they differ, as a tooltip says it.
 */
export const differ = (count: number, singular: string): string => {
    return `${counted(count, singular)} ${count === 1 ? "differs" : "differ"}`;
};

/**
 * The diffs, by project and schema, and the decorations of the MSM
 * Projects view's rows they make.
 */
export class ProjectDiffs implements vscode.FileDecorationProvider,
    vscode.Disposable {
    readonly #diffs = new Map<string, Map<string, IProjectSchemaDiff>>();
    /** What each diff was made against, by the diff. */
    readonly #bases = new WeakMap<IProjectSchemaDiff, IDiffBasis>();
    readonly #onDidChange = new vscode.EventEmitter<string>();
    readonly #onDidChangeFileDecorations =
        new vscode.EventEmitter<undefined>();

    /** Fires with a project whose diffs changed. */
    public readonly onDidChange = this.#onDidChange.event;
    public readonly onDidChangeFileDecorations =
        this.#onDidChangeFileDecorations.event;

    /**
     * @param basisOf What a schema's diff is made against as things are
     *                now; none where it cannot be read, and its diffs are
     *                never marked stale.
     */
    public constructor(private readonly basisOf?: (projectPath: string,
        reference?: string) => Promise<IDiffBasis | undefined>) {}

    /**
     * @param projectPath A project.
     * @param reference A schema it references; none for its own.
     *
     * @returns The schema's diff, where one was made.
     */
    public get(projectPath: string,
        reference?: string): IProjectSchemaDiff | undefined {
        return this.#diffs.get(projectPath)?.get(keyOf(reference));
    }

    /**
     * @param projectPath A project.
     *
     * @returns Its diffs, as its diagrams show them: its own schema's, and
     *          each referenced schema's by its lower-cased name.
     */
    public ofProject(projectPath: string): IProjectDiffs {
        const referenced: Record<string, IDiagramDiff> = {};
        let own: IProjectSchemaDiff | undefined;
        for (const [key, entry] of this.#diffs.get(projectPath) ?? []) {
            if (key === "") {
                own = entry;
            } else {
                referenced[key] = entry.diff;
            }
        }

        return { ...own === undefined ? {} : { own }, referenced };
    }

    /**
     * Keeps a schema's diff, in place of the one before.
     *
     * @param projectPath A project.
     * @param reference A schema it references; none for its own.
     * @param diff What it was compared with, and what was found.
     */
    public set(projectPath: string, reference: string | undefined,
        diff: IProjectSchemaDiff): void {
        let project = this.#diffs.get(projectPath);
        if (project === undefined) {
            project = new Map();
            this.#diffs.set(projectPath, project);
        }
        project.set(keyOf(reference), diff);
        this.#changed(projectPath);
        // The hash msm compared, where it says it (mariadb-shell-plugins
        // #206): a change made since, or a snapshot read before, cannot
        // stand in for it. Only the own schema's is the hash basisOf reads
        // back (its snapshot's); a referenced schema's is not (a linked
        // project's development, a stored reference's file), so it would
        // mark the diff stale on the first change of anything.
        // A null, as msm may send for none, is no hash.
        const reported: unknown = diff.diff.report.source_hash;
        const compared = reference === undefined && typeof reported === "string"
            ? reported : undefined;
        if (compared !== undefined) {
            this.#bases.set(diff, { watch: projectPath, hash: compared });
            return;
        }
        // Where to watch, a linked project's folder; and the hash, as near
        // as the extension can tell, from an msm that does not say it.
        void this.basisOf?.(projectPath, reference).then((basis) => {
            if (basis !== undefined) {
                this.#bases.set(diff, basis);
            }
        }, () => { /* Never marked stale. */ });
    }

    /**
     * @param projectPath A project.
     *
     * @returns What its row shows of its schemas' diffs: that a diff is
     *          on, so the marks below it are read as one; none where it
     *          has none.
     */
    public summaryOf(projectPath: string): IProjectDiffSummary | undefined {
        const project = this.#diffs.get(projectPath);
        if (project === undefined || project.size === 0) {
            return undefined;
        }
        const own = project.get("")?.diff;
        const stale = [...project.values()].some((entry) => {
            return entry.diff.stale === true;
        });
        // Each as its schema's row says it.
        const lines = [...project].map(([key, { diff }]) => {
            return `${key === "" ? "Schema" : `Referenced schema ${key}`}: `
                + String(schemaDecoration(diff).tooltip);
        });

        return {
            description: `${own === undefined ? "diff"
                : `diff with ${own.against}`}${stale ? " (old)" : ""}`,
            tooltip: [...lines, "Clear Diff on the project's row turns the "
                + "marks off."].join("\n"),
        };
    }

    /**
     * Drops all of a project's diffs: its rows are drawn without marks.
     *
     * @param projectPath A project.
     *
     * @returns The schemas whose diffs it dropped: undefined for its own,
     *          a referenced one by its lower-cased name.
     */
    public clearProject(projectPath: string): Array<string | undefined> {
        const project = this.#diffs.get(projectPath);
        if (project === undefined || project.size === 0) {
            return [];
        }
        const dropped = [...project.keys()].map((key) => {
            return key === "" ? undefined : key;
        });
        project.clear();
        this.#changed(projectPath);

        return dropped;
    }

    /**
     * Drops a schema's diff: its rows are drawn without marks again.
     *
     * @param projectPath A project.
     * @param reference A schema it references; none for its own.
     */
    public clear(projectPath: string, reference?: string): void {
        if (this.#diffs.get(projectPath)?.delete(keyOf(reference)) === true) {
            this.#changed(projectPath);
        }
    }

    /**
     * A project was read again, after a change in VS Code or outside it:
     * the diffs made against its snapshot (its own schema's, a stored
     * reference's, those of projects linking to it) are marked older than
     * the schema where what they were made against moved. They are kept,
     * and say so; a change of diagrams alone marks none.
     *
     * @param changedPath The project that changed.
     */
    public async projectChanged(changedPath: string): Promise<void> {
        const checks: Array<Promise<void>> = [];
        for (const [projectPath, project] of this.#diffs) {
            for (const [key, entry] of project) {
                // Its own project too: a reference may now link elsewhere.
                const basis = this.#bases.get(entry);
                if (basis === undefined || entry.diff.stale === true
                    || (basis.watch !== changedPath
                        && projectPath !== changedPath)) {
                    continue;
                }
                checks.push(this.#checkStale(projectPath,
                    key === "" ? undefined : key, entry, basis));
            }
        }
        await Promise.all(checks);
    }

    /**
     * Moves a project's diffs along with it.
     *
     * @param from Where it was.
     * @param to Where it is.
     */
    public moved(from: string, to: string): void {
        // Watched where it is now, its own and those linking to it, even
        // where it has no diffs of its own.
        for (const each of this.#diffs.values()) {
            for (const entry of each.values()) {
                const basis = this.#bases.get(entry);
                if (basis?.watch === from) {
                    this.#bases.set(entry, { ...basis, watch: to });
                }
            }
        }
        const project = this.#diffs.get(from);
        if (project === undefined) {
            return;
        }
        this.#diffs.delete(from);
        this.#diffs.set(to, project);
        this.#changed(from);
        this.#changed(to);
    }

    public provideFileDecoration(
        uri: vscode.Uri,
    ): vscode.FileDecoration | undefined {
        const place = diffRowOf(uri);
        if (place === undefined) {
            return undefined;
        }
        const diff = this.get(place.projectPath, place.reference)?.diff;
        if (diff === undefined) {
            return undefined;
        }
        if (place.objectType === undefined) {
            return schemaDecoration(diff);
        }
        const kind = diffKindOf(place.objectType);

        return kind === undefined ? undefined : groupDecoration(diff, kind);
    }

    /**
     * @param place An object's row: its project, the referenced schema it
     *              is of where it is, its kind and name.
     *
     * @returns What the row shows of its schema's diff; none where the
     *          schema has none, or the object does not differ.
     */
    public objectMark(place: IObjectRowPlace): IObjectRowMark | undefined {
        const diff = this.get(place.projectPath, place.reference)?.diff;
        const kind = diffKindOf(place.objectType);
        if (diff === undefined || kind === undefined) {
            return undefined;
        }
        const mark = objectDiffMark(diff, kind, place.name);
        if (mark === undefined) {
            return undefined;
        }
        const look = MARK_LOOKS[mark.mark];

        return {
            letter: look.badge,
            icon: new vscode.ThemeIcon(look.icon, look.color === undefined
                ? undefined : new vscode.ThemeColor(look.color)),
            tooltip: `${badgeOf(diff, mark)}${staleNote(diff)}`,
        };
    }

    public dispose(): void {
        this.#onDidChange.dispose();
        this.#onDidChangeFileDecorations.dispose();
    }

    /**
     * Marks a diff stale where what it was made against moved, unless it
     * was replaced or cleared meanwhile.
     */
    async #checkStale(projectPath: string, reference: string | undefined,
        entry: IProjectSchemaDiff, basis: IDiffBasis): Promise<void> {
        const now = await this.basisOf?.(projectPath, reference)
            .catch(() => { return undefined; });
        if (now === undefined
            || (now.watch === basis.watch && now.hash === basis.hash)
            || this.#diffs.get(projectPath)?.get(keyOf(reference)) !== entry) {
            return;
        }
        // The report stays the same object: a diagram showing it keeps it.
        entry.diff = { ...entry.diff, stale: true };
        this.#changed(projectPath);
    }

    /** @param projectPath A project whose diffs changed. */
    #changed(projectPath: string): void {
        this.#onDidChange.fire(projectPath);
        this.#onDidChangeFileDecorations.fire(undefined);
    }
}

/**
 * @param diff A schema's diff.
 *
 * @returns Its row's decoration: how many objects differ, or a check mark
 *          where none does.
 */
const schemaDecoration = (diff: IDiagramDiff): vscode.FileDecoration => {
    const differing = differingCount(diff.report);
    if (differing === 0) {
        return new vscode.FileDecoration("✓",
            `No differences with ${diff.against}${staleNote(diff)}`);
    }

    return new vscode.FileDecoration(countBadge(differing),
        `${differ(differing, "object")} from ${diff.against}`
            + staleNote(diff),
        new vscode.ThemeColor(MODIFIED_COLOR));
};

/**
 * @param diff A schema's diff.
 * @param kind The kind of a folder of its objects.
 *
 * @returns The folder's decoration: how many of its objects differ, those
 *          only the other side has named, as they have no row.
 */
const groupDecoration = (diff: IDiagramDiff,
    kind: DiffKind): vscode.FileDecoration | undefined => {
    const differing = kindDifferingCount(diff.report, kind);
    if (differing === 0) {
        return undefined;
    }
    // Those only the other side has have no row: named here.
    const others = kindDiffOf(diff.report, kind)[sidesOf(diff).other] ?? [];
    const only = others.length === 0 ? ""
        : `; ${otherOnly(diff).tip.toLowerCase()}: ${others.join(", ")}`;

    return new vscode.FileDecoration(countBadge(differing),
        `${differ(differing, DIFF_KIND_SINGULAR[kind])} from `
            + `${diff.against}${only}${staleNote(diff)}`,
        new vscode.ThemeColor(MODIFIED_COLOR));
};

