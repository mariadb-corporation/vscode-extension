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
 * A diagram's diff: what `msm.compare_schema` finds between the schema a
 * diagram draws and another side of it, which the viewer paints over the
 * diagram without changing it.
 *
 * A comparison only ever runs when the user asks for one (the Diff button,
 * Refresh), or, while one is shown, after an edit made in the viewer, then
 * only for the objects the edit touched: reading a schema off a server is
 * one `SHOW CREATE` per object.
 *
 * - A live schema's diagram: the catalog its deployment left (which the
 *   diagram draws) against the server's objects now.
 * - A project's diagram: a release (by default the previous one) against
 *   development, which the diagram draws; or development against a server,
 *   picked from the stored connections.
 */

import type { IMsmCompareOptions, IMsmSchemaEdit } from "../mcp/msmApi.js";
import { nameOf, routineKind } from "./editTitles.js";
import {
    differingCount,
    diffKindOf,
    DIFF_KINDS,
    kindDiffOf,
    type DiffKind,
    type DiffObjects,
    type IDiagramDiff,
    type IDiffReport,
    type IDiffUncertain,
} from "./modelFormat.js";
import type { ModelerTarget } from "./modelerProtocol.js";

/** What a diagram is compared with. */
export type DiffComparison =
    /** A live schema's diagram: its deployment's catalog against the server. */
    | { kind: "deployment" }
    /**
     * A project's diagram: a release against development. `previous` is
     * the last release before the development version.
     */
    | { kind: "release"; version: string }
    /**
     * A project's diagram: development against a server's schema; a schema
     * the project references (its stored file, or its linked project)
     * where `reference` names it.
     */
    | { kind: "server"; connection: string; caption: string; schema: string;
        reference?: string };

/** Where a comparison runs, as the panel's source has it. */
export type DiffPlace =
    | { kind: "connection"; connection: string; schema: string }
    | { kind: "project"; projectPath: string; schema: string };

/**
 * @param target What a panel shows.
 * @param schema The schema's name, as the model has it.
 *
 * @returns Where its comparisons run.
 */
export const diffPlaceOf = (target: ModelerTarget,
    schema: string): DiffPlace => {
    return target.kind === "connection"
        ? { kind: "connection", connection: target.connection,
            schema: target.schema }
        : { kind: "project", projectPath: target.projectPath, schema };
};

/**
 * @param place Where the diagram is.
 * @param comparison What it is compared with.
 * @param connectionId The session on the comparison's server, where it has
 *                     one.
 * @param objects Only these objects, where given.
 *
 * @returns The arguments of `msm.compare_schema`.
 */
export const compareOptions = (
    place: DiffPlace,
    comparison: DiffComparison,
    connectionId?: string,
    objects?: DiffObjects,
): IMsmCompareOptions => {
    // `msm.compare_schema`'s arguments leave out what is undefined.
    const projectPath = place.kind === "project" ? place.projectPath
        : undefined;
    switch (comparison.kind) {
        case "deployment": {
            return { expected: "deployed", actual: "live", connectionId,
                schema: place.schema, objects };
        }

        case "release": {
            return { expected: comparison.version, actual: "development",
                projectPath, objects };
        }

        default: {
            return { expected: "development", actual: "live", connectionId,
                schema: comparison.schema, projectPath, objects,
                reference: comparison.reference };
        }
    }
};

/**
 * @param a A comparison.
 * @param b Another.
 *
 * @returns Whether they compare with the same.
 */
export const sameComparison = (a: DiffComparison | undefined,
    b: DiffComparison | undefined): boolean => {
    return a !== undefined && b !== undefined
        && JSON.stringify(a) === JSON.stringify(b);
};

/**
 * @param comparison What a diagram is compared with.
 * @param caption The caption of the connection a live schema's diagram is
 *                of.
 * @param expected The release a report says was compared with, which
 *                 resolves `previous`.
 *
 * @returns What it is compared with, in words: a connection, a release.
 */
export const againstOf = (comparison: DiffComparison, caption: string,
    expected?: string): string => {
    switch (comparison.kind) {
        case "deployment": {
            return caption;
        }

        case "release": {
            const version = expected !== undefined && expected !== "previous"
                ? expected : comparison.version;

            return version === "previous" ? "the previous release"
                : `release ${version}`;
        }

        default: {
            return comparison.caption;
        }
    }
};

/**
 * @param comparison What a diagram was compared with.
 * @param report What the comparison found.
 * @param caption The caption of the diagram's own connection, for a live
 *                schema's.
 *
 * @returns The report as the diagram shows it: which side it draws, and
 *          what the sides are called.
 */
export const diagramDiffOf = (
    comparison: DiffComparison,
    report: IDiffReport,
    caption = "",
): IDiagramDiff => {
    const against = againstOf(comparison, caption, report.expected);
    switch (comparison.kind) {
        case "deployment": {
            return {
                report,
                diagramSide: "expected",
                expectedLabel: report.version === undefined
                    || report.version === null
                    ? "the deployment" : `the deployment of ${report.version}`,
                actualLabel: "the server",
                against,
            };
        }

        case "release": {
            return { report, diagramSide: "actual", expectedLabel: against,
                actualLabel: "development", against };
        }

        default: {
            return { report, diagramSide: "expected",
                expectedLabel: "development", actualLabel: "the server",
                against };
        }
    }
};

/**
 * @param edits The edits the viewer sent msm, made.
 *
 * @returns The objects they touched, by kind: a renamed one under both its
 *          names; undefined where an edit names none it could be told by,
 *          and the whole schema is compared again.
 */
export const editedObjects = (
    edits: readonly IMsmSchemaEdit[],
): DiffObjects | undefined => {
    const objects = Object.fromEntries(DIFF_KINDS.map((kind) => {
        return [kind, new Set<string>()];
    })) as Record<DiffKind, Set<string>>;
    for (const edit of edits) {
        let found = false;
        const add = (kind: DiffKind, value: unknown): void => {
            const name = nameOf(value);
            if (name !== undefined) {
                objects[kind].add(name);
                found = true;
            }
        };
        // Only the figures moved: nothing of the schema changed.
        if (edit.op === "move_figures") {
            continue;
        }
        add("tables", edit.table);
        add("views", edit.view);
        add("events", edit.event);
        add("sequences", edit.sequence);
        add("triggers", edit.trigger);
        // A routine of no kind said: under both.
        const routine = routineKind(edit);
        if (routine !== "function") {
            add("procedures", edit.routine);
        }
        if (routine !== "procedure") {
            add("functions", edit.routine);
        }
        // A rename's other name, of what it renames.
        if (typeof edit.new_name === "string") {
            const kind: DiffKind | undefined = edit.op === "rename_table"
                ? "tables" : edit.op === "rename_trigger" ? "triggers"
                    : undefined;
            if (kind !== undefined) {
                add(kind, edit.new_name);
            }
        }
        if (!found) {
            return undefined;
        }
    }

    return Object.fromEntries(DIFF_KINDS.flatMap((kind) => {
        return objects[kind].size === 0 ? [] : [[kind, [...objects[kind]]]];
    })) as DiffObjects;
};

/**
 * @param names Names of objects, by kind.
 * @param kind A kind.
 * @param name A name.
 *
 * @returns Whether the name is among the kind's, as the server compares
 *          names: without regard to case.
 */
const listed = (names: DiffObjects, kind: DiffKind,
    name: string): boolean => {
    const wanted = name.toLowerCase();

    return (names[kind] ?? []).some((each) => {
        return each.toLowerCase() === wanted;
    });
};

/**
 * Puts what a comparison of some objects found into the report of the
 * whole schema: what the full one said of those objects goes, the new
 * findings come in.
 *
 * @param full The report of the whole schema.
 * @param partial The report of some objects.
 * @param objects The objects the partial report was asked for, with every
 *                other the comparison took along (a table's triggers).
 *
 * @returns The report of the whole schema as it is now.
 */
export const mergeDiffReports = (
    full: IDiffReport,
    partial: IDiffReport,
    objects: DiffObjects,
): IDiffReport => {
    const diff: IDiffReport["diff"] = {};
    for (const kind of DIFF_KINDS) {
        const before = kindDiffOf(full, kind);
        const after = kindDiffOf(partial, kind);
        const keep = <T>(items: T[] | undefined,
            name: (item: T) => string): T[] => {
            return (items ?? []).filter((item) => {
                return !listed(objects, kind, name(item));
            });
        };
        const plain = (name: string): string => { return name; };
        const added = [...keep(before.added, plain), ...after.added ?? []];
        const dropped = [...keep(before.dropped, plain),
            ...after.dropped ?? []];
        const changed = [
            ...keep(before.changed, (change) => { return change.name; }),
            ...after.changed ?? [],
        ];
        if (added.length + dropped.length + changed.length > 0) {
            (diff as Record<string, unknown>)[kind] = {
                ...added.length > 0 ? { added } : {},
                ...dropped.length > 0 ? { dropped } : {},
                ...changed.length > 0 ? { changed } : {},
            };
        }
    }
    const uncertain: IDiffUncertain[] = [
        ...full.uncertain.filter((entry) => {
            const kind = diffKindOf(entry.kind);

            return kind === undefined || !listed(objects, kind, entry.name);
        }),
        ...partial.uncertain,
    ];
    const merged: IDiffReport = {
        ...full,
        // What the server says now: its version, the snapshot.
        ...partial.version === undefined ? {} : { version: partial.version },
        ...partial.snapshot_current === undefined
            ? {} : { snapshot_current: partial.snapshot_current },
        // The hash of what was compared last: the edited snapshot's.
        ...typeof partial.source_hash === "string"
            ? { source_hash: partial.source_hash } : {},
        partial: false,
        diff,
        uncertain,
        warnings: partial.warnings ?? full.warnings,
        equal: true,
    };
    merged.diff.equal = differingCount(merged) === 0;
    merged.equal = merged.diff.equal;

    return merged;
};

/**
 * @param a Objects, by kind.
 * @param b Others.
 *
 * @returns Both, by kind, each name once without regard to case.
 */
export const unionObjects = (a: DiffObjects, b: DiffObjects): DiffObjects => {
    return Object.fromEntries(DIFF_KINDS.flatMap((kind) => {
        const names = [...a[kind] ?? []];
        for (const name of b[kind] ?? []) {
            if (!listed({ [kind]: names }, kind, name)) {
                names.push(name);
            }
        }

        return names.length === 0 ? [] : [[kind, names]];
    })) as DiffObjects;
};

/** The workspace state key a source's last comparison is kept under. */
export const comparisonKey = (sourceKey: string): string => {
    return `mariadb.modeler.diff:${sourceKey}`;
};

/**
 * @param value What the workspace state kept.
 *
 * @returns It, where it is a comparison.
 */
export const comparisonOf = (value: unknown): DiffComparison | undefined => {
    if (typeof value !== "object" || value === null) {
        return undefined;
    }
    const kept = value as Record<string, unknown>;
    switch (kept.kind) {
        case "deployment": {
            return { kind: "deployment" };
        }

        case "release": {
            return typeof kept.version === "string"
                ? { kind: "release", version: kept.version } : undefined;
        }

        case "server": {
            return typeof kept.connection === "string"
                && typeof kept.caption === "string"
                && typeof kept.schema === "string"
                ? { kind: "server", connection: kept.connection,
                    caption: kept.caption, schema: kept.schema }
                : undefined;
        }

        default: {
            return undefined;
        }
    }
};
