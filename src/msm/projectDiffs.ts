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

import { DIFF_KIND_SINGULAR, DIFF_KINDS, differingCount, kindDiffOf,
    type DiffKind, type IDiagramDiff } from "../modeler/modelFormat.js";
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

/** A project's diffs, as its diagrams show them. */
export interface IProjectDiffs {
    own?: IProjectSchemaDiff;
    /** By the referenced schema's lower-cased name. */
    referenced: Record<string, IDiagramDiff>;
}

/** Where a row is, as its `resourceUri` says it. */
interface IDiffRowPlace {
    projectPath: string;
    /** The schema the project references; none for its own. */
    reference?: string;
    /** The folder of a kind of object, singular: `table`. */
    objectType?: string;
    name?: string;
}

/** The letter and color of each mark, as git's in the Explorer. */
const MARK_LOOKS: Readonly<Record<DiffMark,
    { badge: string; color?: string }>> = {
    changed: { badge: "M", color: "gitDecoration.modifiedResourceForeground" },
    added: { badge: "A", color: "gitDecoration.addedResourceForeground" },
    dropped: { badge: "D", color: "gitDecoration.deletedResourceForeground" },
    uncertain: { badge: "?" },
};

/** The most a count badge shows: a badge has two characters. */
const MAX_BADGE = 99;

/**
 * @param reference A referenced schema; none for the project's own.
 *
 * @returns The key its diff is kept under: names compared as the server
 *          does, without regard to case.
 */
const keyOf = (reference?: string): string => {
    return reference === undefined ? "" : `ref:${reference.toLowerCase()}`;
};

/**
 * @param place A row of a project's schema, or of one it references.
 *
 * @returns The `resourceUri` the row is decorated by.
 */
export const diffUriOf = (place: IDiffRowPlace): vscode.Uri => {
    const segments = [place.projectPath,
        place.reference === undefined ? "o" : `r:${place.reference}`,
        ...place.objectType === undefined ? [] : [place.objectType],
        ...place.name === undefined ? [] : [place.name]];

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
    const [projectPath, schema, objectType, name] = uri.path.slice(1)
        .split("/").map(decodeURIComponent);
    if (projectPath === undefined || schema === undefined) {
        return undefined;
    }

    return { projectPath,
        ...schema.startsWith("r:") ? { reference: schema.slice(2) } : {},
        ...objectType === undefined ? {} : { objectType },
        ...name === undefined ? {} : { name } };
};

/**
 * @param objectType A tree folder's kind of object, singular.
 *
 * @returns The kind a diff report lists it under; undefined for one it
 *          does not compare.
 */
const diffKindOf = (objectType: string): DiffKind | undefined => {
    return DIFF_KINDS.find((kind) => {
        return DIFF_KIND_SINGULAR[kind] === objectType;
    });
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
 * @param diff A diff.
 * @param kind A kind of object.
 *
 * @returns The objects of the kind that differ, the ones only the other
 *          side has with them; and those only, by name.
 */
const kindCounts = (diff: IDiagramDiff, kind: DiffKind): {
    differing: number;
    otherOnly: string[];
} => {
    const kindDiff = kindDiffOf(diff.report, kind);
    const sides = sidesOf(diff);
    const others = kindDiff[sides.other] ?? [];

    return { differing: (kindDiff[sides.own]?.length ?? 0) + others.length
        + (kindDiff.changed?.length ?? 0), otherOnly: others };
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
const differ = (count: number, singular: string): string => {
    return `${counted(count, singular)} ${count === 1 ? "differs" : "differ"}`;
};

/**
 * The diffs, by project and schema, and the decorations of the MSM
 * Projects view's rows they make.
 */
export class ProjectDiffs implements vscode.FileDecorationProvider,
    vscode.Disposable {
    readonly #diffs = new Map<string, Map<string, IProjectSchemaDiff>>();
    readonly #onDidChange = new vscode.EventEmitter<string>();
    readonly #onDidChangeFileDecorations =
        new vscode.EventEmitter<undefined>();

    /** Fires with a project whose diffs changed. */
    public readonly onDidChange = this.#onDidChange.event;
    public readonly onDidChangeFileDecorations =
        this.#onDidChangeFileDecorations.event;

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
                referenced[key.slice("ref:".length)] = entry.diff;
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
     * Marks a project's diffs as older than its schemas: they are kept, and
     * say so.
     *
     * @param projectPath A project that changed.
     */
    public changed(projectPath: string): void {
        const project = this.#diffs.get(projectPath);
        if (project === undefined) {
            return;
        }
        let any = false;
        for (const entry of project.values()) {
            if (entry.diff.stale !== true) {
                entry.diff = { ...entry.diff, stale: true };
                any = true;
            }
        }
        if (any) {
            this.#changed(projectPath);
        }
    }

    /**
     * Moves a project's diffs along with it.
     *
     * @param from Where it was.
     * @param to Where it is.
     */
    public moved(from: string, to: string): void {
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
        const entry = place === undefined
            ? undefined : this.get(place.projectPath, place.reference);
        if (place === undefined || entry === undefined) {
            return undefined;
        }
        const { diff } = entry;
        const kind = place.objectType === undefined
            ? undefined : diffKindOf(place.objectType);
        if (place.objectType === undefined) {
            return schemaDecoration(diff);
        }
        if (kind === undefined) {
            return undefined;
        }

        return place.name === undefined ? groupDecoration(diff, kind)
            : objectDecoration(diff, kind, place.name);
    }

    public dispose(): void {
        this.#onDidChange.dispose();
        this.#onDidChangeFileDecorations.dispose();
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
        new vscode.ThemeColor(MARK_LOOKS.changed.color!));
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
    const counts = kindCounts(diff, kind);
    if (counts.differing === 0) {
        return undefined;
    }
    const only = counts.otherOnly.length === 0 ? ""
        : `; ${otherOnly(diff).tip.toLowerCase()}: `
            + counts.otherOnly.join(", ");

    return new vscode.FileDecoration(countBadge(counts.differing),
        `${differ(counts.differing, DIFF_KIND_SINGULAR[kind])} from `
            + `${diff.against}${only}${staleNote(diff)}`,
        new vscode.ThemeColor(MARK_LOOKS.changed.color!));
};

/**
 * @param diff A schema's diff.
 * @param kind A kind of object.
 * @param name An object of it, on the side the view shows.
 *
 * @returns Its row's decoration: git's letter for what the diff says of
 *          it; none where it does not differ.
 */
const objectDecoration = (diff: IDiagramDiff, kind: DiffKind,
    name: string): vscode.FileDecoration | undefined => {
    const mark = objectDiffMark(diff, kind, name);
    if (mark === undefined) {
        return undefined;
    }
    const look = MARK_LOOKS[mark.mark];

    return new vscode.FileDecoration(look.badge,
        `${badgeOf(diff, mark)}${staleNote(diff)}`,
        look.color === undefined ? undefined : new vscode.ThemeColor(look.color));
};
