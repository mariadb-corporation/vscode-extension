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
 * What a diff report says of one object, and of its parts, as a diff view
 * marks it: the diagram's cards and the MSM Projects view's rows alike.
 *
 * The side shown (`diagramSide`) is the one the view draws: a diagram's
 * development, or a server's catalog. What only that side has is marked
 * struck through where it is what should be (missing on the server), as new
 * where it is what is (not in the release). What msm could not tell apart
 * for certain (`uncertain`) is marked apart, and counts nowhere.
 */

import {
    DIFF_KIND_SINGULAR,
    kindDiffOf,
    type DiffKind,
    type IDiagramDiff,
    type IDiffMemberChange,
    type IDiffTableChange,
    type IDiffUncertain,
} from "./modelFormat.js";

/**
 * How a diff view marks a line: it differs, only the newer side has it,
 * one side lacks it, or it may only be written differently.
 */
export type DiffMark = "changed" | "added" | "dropped" | "uncertain";

/**
 * @param a A name.
 * @param b Another.
 *
 * @returns Whether they name the same object, as the server compares
 *          names: without regard to case.
 */
export const sameName = (a: string | undefined,
    b: string | undefined): boolean => {
    return a !== undefined && b !== undefined
        && a.toLowerCase() === b.toLowerCase();
};

/** A line's mark, and why: what its tooltip says. */
export interface IDiffLineMark {
    mark: DiffMark;
    tip: string;
}

/** The parts of a changed table, by the card's sections they mark. */
export const TABLE_PARTS = [
    ["columns", "Columns", "column"],
    ["indexes", "Indexes", "index"],
    ["foreign_keys", "Foreign Keys", "foreign key"],
    ["checks", "Checks", "check"],
] as const;


/**
 * @param names Names.
 * @param name A name.
 *
 * @returns Whether it is among them, as the server compares names.
 */
export const among = (names: readonly string[] | undefined, name: string): boolean => {
    return (names ?? []).some((each) => { return sameName(each, name); });
};

/**
 * @param value A value of a member, as msm reports it.
 *
 * @returns It as text: a JSON value other than a string as JSON, none as
 *          "none".
 */
const diffValue = (value: unknown): string => {
    if (value === undefined || value === null) {
        return "none";
    }

    return typeof value === "string" ? value : JSON.stringify(value);
};

/**
 * @param diff The diff shown.
 *
 * @returns The diff lists holding what only the diagram's side has, and
 *          what only the other side has.
 */
export const sidesOf = (diff: IDiagramDiff): {
    own: "added" | "dropped";
    other: "added" | "dropped";
} => {
    return diff.diagramSide === "expected"
        ? { own: "dropped", other: "added" }
        : { own: "added", other: "dropped" };
};

/** @returns What a line only the diagram's side has is marked with. */
export const ownOnly = (diff: IDiagramDiff): IDiffLineMark => {
    return diff.diagramSide === "expected"
        ? { mark: "dropped", tip: `Missing on ${diff.actualLabel}` }
        : { mark: "added", tip: `Not in ${diff.expectedLabel}` };
};

/** @returns What a ghost line only the other side has is marked with. */
export const otherOnly = (diff: IDiagramDiff): IDiffLineMark => {
    return diff.diagramSide === "expected"
        ? { mark: "added", tip: `Only on ${diff.actualLabel}` }
        : { mark: "dropped", tip: `Only in ${diff.expectedLabel}` };
};


/**
 * @param diff The diff shown.
 * @param changes What differs of a thing.
 *
 * @returns The tooltip's lines: each member with both sides' values.
 */
export const changeLines = (diff: IDiagramDiff,
    changes: readonly IDiffMemberChange[]): string[] => {
    return changes.map((change) => {
        return `${change.member}: ${diff.expectedLabel} `
            + `${diffValue(change.expected)} · ${diff.actualLabel} `
            + `${diffValue(change.actual)}`;
    });
};

/**
 * @param diff The diff shown.
 * @param entries Texts msm could not tell apart for certain.
 *
 * @returns Their mark, both texts and why in its tooltip; none for none.
 */
export const uncertainMark = (diff: IDiagramDiff,
    entries: readonly IDiffUncertain[]): IDiffLineMark | undefined => {
    if (entries.length === 0) {
        return undefined;
    }

    return { mark: "uncertain", tip: entries.map((entry) => {
        const what = [entry.part, entry.item, entry.member].filter((each) => {
            return typeof each === "string" && each !== "";
        }).join(" ");
        const reason = entry.reason === undefined ? ""
            : ` (${entry.reason}${entry.detail === undefined
                ? "" : `: ${entry.detail}`})`;

        return [
            `${what}: written differently, maybe only rewritten by the `
                + `server${reason}`,
            `${diff.expectedLabel}: ${diffValue(entry.expected)}`,
            `${diff.actualLabel}: ${diffValue(entry.actual)}`,
        ].join("\n");
    }).join("\n\n") };
};

/**
 * @param diff The diff shown.
 * @param kind A kind of object.
 * @param name An object.
 *
 * @returns Its `uncertain` entries.
 */
export const uncertainOf = (diff: IDiagramDiff, kind: DiffKind,
    name: string): IDiffUncertain[] => {
    return diff.report.uncertain.filter((entry) => {
        return entry.kind === DIFF_KIND_SINGULAR[kind]
            && sameName(entry.name, name);
    });
};

/**
 * @param diff The diff shown.
 * @param table A table.
 *
 * @returns What differs of it, where it is changed.
 */
export const tableChange = (diff: IDiagramDiff,
    table: string): IDiffTableChange | undefined => {
    return kindDiffOf(diff.report, "tables").changed?.find((each) => {
        return sameName(each.name, table);
    });
};

/**
 * @param diff The diff shown.
 * @param kind A kind of object.
 * @param name An object of it.
 *
 * @returns What its line in a list (a routine group's, a table's
 *          triggers) is marked with; none where it does not differ.
 */
export const objectMark = (diff: IDiagramDiff, kind: DiffKind,
    name: string): IDiffLineMark | undefined => {
    const kindDiff = kindDiffOf(diff.report, kind);
    if (among(kindDiff[sidesOf(diff).own], name)) {
        return ownOnly(diff);
    }
    const changed = kindDiff.changed?.find((change) => {
        return sameName(change.name, name);
    });
    if (changed !== undefined) {
        return { mark: "changed",
            tip: changeLines(diff, changed.changes ?? []).join("\n")
                || "Differs" };
    }

    return uncertainMark(diff, uncertainOf(diff, kind, name));
};


/**
 * @param diff The diff shown.
 * @param mark What a card's title is marked with.
 *
 * @returns The badge its title carries.
 */
export const badgeOf = (diff: IDiagramDiff, mark: IDiffLineMark): string => {
    switch (mark.mark) {
        case "dropped": {
            return diff.diagramSide === "expected"
                ? `missing on ${diff.actualLabel.replace(/^the /u, "")}`
                : `only in ${diff.expectedLabel}`;
        }

        case "added": {
            return diff.diagramSide === "expected"
                ? `only on ${diff.actualLabel.replace(/^the /u, "")}`
                : `new since ${diff.expectedLabel}`;
        }

        case "changed": {
            return "differs";
        }

        default: {
            return "uncertain";
        }
    }
};

/**
 * @param diff The diff shown.
 * @param table A table.
 * @param change What differs of it.
 *
 * @returns What its card's title is marked with: the table missing on one
 *          side, or changed (every change in the tooltip, those its rows
 *          cannot show too); none where it does not differ.
 */
export const tableTitleMark = (diff: IDiagramDiff, table: string,
    change: IDiffTableChange | undefined = tableChange(diff, table)): IDiffLineMark | undefined => {
    const own = objectMark(diff, "tables", table);
    if (own?.mark === "added" || own?.mark === "dropped") {
        return own;
    }
    const sides = sidesOf(diff);
    const lines: string[] = [];
    for (const [part, , noun] of TABLE_PARTS) {
        const partDiff = change?.[part];
        for (const name of partDiff?.[sides.own] ?? []) {
            lines.push(`${noun} ${name}: ${ownOnly(diff).tip.toLowerCase()}`);
        }
        for (const name of partDiff?.[sides.other] ?? []) {
            lines.push(`${noun} ${name}: `
                + `${otherOnly(diff).tip.toLowerCase()}`);
        }
        for (const each of partDiff?.changed ?? []) {
            lines.push(...changeLines(diff, [each]).map((line) => {
                return `${noun} ${each.name}, ${line}`;
            }));
        }
    }
    if (change?.columns?.reordered === true) {
        lines.push("columns: in another order");
    }
    lines.push(...changeLines(diff, change?.options ?? []).map((line) => {
        return `option ${line}`;
    }));
    if (lines.length > 0) {
        return { mark: "changed", tip: lines.join("\n") };
    }

    return uncertainMark(diff, uncertainOf(diff, "tables", table));
};

/**
 * @param diff The diff shown.
 * @param kind A kind of object.
 * @param name An object of it, on the side shown.
 *
 * @returns What the object as a whole is marked with: a table's title
 *          mark, which every change of its parts makes; none where it
 *          does not differ.
 */
export const objectDiffMark = (diff: IDiagramDiff, kind: DiffKind,
    name: string): IDiffLineMark | undefined => {
    return kind === "tables" ? tableTitleMark(diff, name)
        : objectMark(diff, kind, name);
};
