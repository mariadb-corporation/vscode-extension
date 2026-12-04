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
 * A drift report painted over a diagram, without changing it: what a card's
 * rows and title, and a foreign key's line, are marked with, and what the
 * Drift bar lists.
 *
 * The diagram draws one side of the comparison (`diagramSide`). What only
 * that side has is in the diagram already, and is marked: struck through
 * where the diagram is what should be (missing on the server), as new where
 * it is what is (not in the release). What only the other side has gets a
 * ghost row under its section, or a line in the Drift bar.
 *
 * What msm could not tell apart for certain (`uncertain`) is marked apart,
 * in a neutral colour, and counts nowhere.
 */

import {
    differingCount,
    DRIFT_KIND_SINGULAR,
    DRIFT_KINDS,
    kindDiffOf,
    type DriftKind,
    type IDiagramDrift,
    type IDriftMemberChange,
    type IDriftTableChange,
    type IDriftTablePart,
    type IDriftUncertain,
    type IModelDiagram,
    type IModelFigure,
} from "../../../src/modeler/modelFormat.js";
import { sameName } from "./catalog.js";
import {
    kindOf,
    shownObject,
    type DriftMark,
    type FigureKind,
    type ICardContent,
    type ICardSection,
} from "./tableCard.js";

/** A line's mark, and why: what its tooltip says. */
export interface IDriftLineMark {
    mark: DriftMark;
    tip: string;
}

/** The parts of a changed table, by the card's sections they mark. */
const TABLE_PARTS = [
    ["columns", "Columns", "column"],
    ["indexes", "Indexes", "index"],
    ["foreign_keys", "Foreign Keys", "foreign key"],
    ["checks", "Checks", "check"],
] as const;

/** The kinds a group card's lines are of, by what the figure is. */
const GROUP_KINDS: Partial<Record<FigureKind, DriftKind[]>> = {
    routines: ["procedures", "functions"],
    events: ["events"],
};

/** The kind a single object's card shows, by what the figure is. */
const CARD_KINDS: Partial<Record<FigureKind, DriftKind>> = {
    table: "tables",
    view: "views",
    sequence: "sequences",
};

/**
 * @param names Names.
 * @param name A name.
 *
 * @returns Whether it is among them, as the server compares names.
 */
const among = (names: readonly string[] | undefined, name: string): boolean => {
    return (names ?? []).some((each) => { return sameName(each, name); });
};

/**
 * @param value A value of a member, as msm reports it.
 *
 * @returns It as text: a JSON value other than a string as JSON, none as
 *          "none".
 */
const driftValue = (value: unknown): string => {
    if (value === undefined || value === null) {
        return "none";
    }

    return typeof value === "string" ? value : JSON.stringify(value);
};

/**
 * @param drift The drift shown.
 *
 * @returns The diff lists holding what only the diagram's side has, and
 *          what only the other side has.
 */
const sidesOf = (drift: IDiagramDrift): {
    own: "added" | "dropped";
    other: "added" | "dropped";
} => {
    return drift.diagramSide === "expected"
        ? { own: "dropped", other: "added" }
        : { own: "added", other: "dropped" };
};

/** @returns What a line only the diagram's side has is marked with. */
export const ownOnly = (drift: IDiagramDrift): IDriftLineMark => {
    return drift.diagramSide === "expected"
        ? { mark: "dropped", tip: `Missing on ${drift.actualLabel}` }
        : { mark: "added", tip: `Not in ${drift.expectedLabel}` };
};

/** @returns What a ghost line only the other side has is marked with. */
export const otherOnly = (drift: IDiagramDrift): IDriftLineMark => {
    return drift.diagramSide === "expected"
        ? { mark: "added", tip: `Only on ${drift.actualLabel}` }
        : { mark: "dropped", tip: `Only in ${drift.expectedLabel}` };
};

/**
 * @param drift The drift shown.
 * @param changes What differs of a thing.
 *
 * @returns The tooltip's lines: each member with both sides' values.
 */
const changeLines = (drift: IDiagramDrift,
    changes: readonly IDriftMemberChange[]): string[] => {
    return changes.map((change) => {
        return `${change.member}: ${drift.expectedLabel} `
            + `${driftValue(change.expected)} · ${drift.actualLabel} `
            + `${driftValue(change.actual)}`;
    });
};

/**
 * @param drift The drift shown.
 * @param entries Texts msm could not tell apart for certain.
 *
 * @returns Their mark, both texts and why in its tooltip; none for none.
 */
const uncertainMark = (drift: IDiagramDrift,
    entries: readonly IDriftUncertain[]): IDriftLineMark | undefined => {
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
            `${drift.expectedLabel}: ${driftValue(entry.expected)}`,
            `${drift.actualLabel}: ${driftValue(entry.actual)}`,
        ].join("\n");
    }).join("\n\n") };
};

/**
 * @param drift The drift shown.
 * @param kind A kind of object.
 * @param name An object.
 *
 * @returns Its `uncertain` entries.
 */
const uncertainOf = (drift: IDiagramDrift, kind: DriftKind,
    name: string): IDriftUncertain[] => {
    return drift.report.uncertain.filter((entry) => {
        return entry.kind === DRIFT_KIND_SINGULAR[kind]
            && sameName(entry.name, name);
    });
};

/**
 * @param drift The drift shown.
 * @param table A table.
 *
 * @returns What differs of it, where it is changed.
 */
const tableChange = (drift: IDiagramDrift,
    table: string): IDriftTableChange | undefined => {
    return kindDiffOf(drift.report, "tables").changed?.find((each) => {
        return sameName(each.name, table);
    });
};

/**
 * @param drift The drift shown.
 * @param kind A kind of object.
 * @param name An object of it.
 *
 * @returns What its line in a list (a routine group's, a table's
 *          triggers) is marked with; none where it does not differ.
 */
const objectMark = (drift: IDiagramDrift, kind: DriftKind,
    name: string): IDriftLineMark | undefined => {
    const diff = kindDiffOf(drift.report, kind);
    if (among(diff[sidesOf(drift).own], name)) {
        return ownOnly(drift);
    }
    const changed = diff.changed?.find((change) => {
        return sameName(change.name, name);
    });
    if (changed !== undefined) {
        return { mark: "changed",
            tip: changeLines(drift, changed.changes ?? []).join("\n")
                || "Differs" };
    }

    return uncertainMark(drift, uncertainOf(drift, kind, name));
};

/**
 * Marks lines by what the drift has for each.
 *
 * @param lines The lines.
 * @param markOf A line's mark, by its object's name.
 */
const markLines = (lines: ICardSection["lines"],
    markOf: (name: string) => IDriftLineMark | undefined): void => {
    for (const line of lines) {
        const mark = markOf(line.key ?? line.text);
        if (mark !== undefined) {
            line.drift = mark.mark;
            line.tip = mark.tip;
        }
    }
};

/**
 * @param drift The drift shown.
 * @param mark What a card's title is marked with.
 *
 * @returns The badge its title carries.
 */
const badgeOf = (drift: IDiagramDrift, mark: IDriftLineMark): string => {
    switch (mark.mark) {
        case "dropped": {
            return drift.diagramSide === "expected"
                ? `missing on ${drift.actualLabel.replace(/^the /u, "")}`
                : `only in ${drift.expectedLabel}`;
        }

        case "added": {
            return drift.diagramSide === "expected"
                ? `only on ${drift.actualLabel.replace(/^the /u, "")}`
                : `new since ${drift.expectedLabel}`;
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
 * @param drift The drift shown.
 * @param table A table.
 * @param change What differs of it.
 *
 * @returns What its card's title is marked with: the table missing on one
 *          side, or changed (every change in the tooltip, those its rows
 *          cannot show too); none where it does not differ.
 */
const tableTitleMark = (drift: IDiagramDrift, table: string,
    change: IDriftTableChange | undefined): IDriftLineMark | undefined => {
    const own = objectMark(drift, "tables", table);
    if (own?.mark === "added" || own?.mark === "dropped") {
        return own;
    }
    const sides = sidesOf(drift);
    const lines: string[] = [];
    for (const [part, , noun] of TABLE_PARTS) {
        const diff = change?.[part];
        for (const name of diff?.[sides.own] ?? []) {
            lines.push(`${noun} ${name}: ${ownOnly(drift).tip.toLowerCase()}`);
        }
        for (const name of diff?.[sides.other] ?? []) {
            lines.push(`${noun} ${name}: `
                + `${otherOnly(drift).tip.toLowerCase()}`);
        }
        for (const each of diff?.changed ?? []) {
            lines.push(...changeLines(drift, [each]).map((line) => {
                return `${noun} ${each.name}, ${line}`;
            }));
        }
    }
    if (change?.columns?.reordered === true) {
        lines.push("columns: in another order");
    }
    lines.push(...changeLines(drift, change?.options ?? []).map((line) => {
        return `option ${line}`;
    }));
    if (lines.length > 0) {
        return { mark: "changed", tip: lines.join("\n") };
    }

    return uncertainMark(drift, uncertainOf(drift, "tables", table));
};

/**
 * Marks a section's lines, by the names the drift has for them; adds a
 * ghost line for each name only the other side has.
 *
 * @param drift The drift shown.
 * @param section The card's section.
 * @param part What differs in the part the section shows.
 * @param uncertain The section's `uncertain` entries, by item.
 */
const markSection = (drift: IDiagramDrift, section: ICardSection,
    part: IDriftTablePart | undefined,
    uncertain: IDriftUncertain[]): void => {
    const sides = sidesOf(drift);
    markLines(section.lines, (name) => {
        if (among(part?.[sides.own], name)) {
            return ownOnly(drift);
        }
        const changed = part?.changed?.filter((change) => {
            return sameName(change.name, name);
        }) ?? [];
        if (changed.length > 0) {
            return { mark: "changed",
                tip: changeLines(drift, changed).join("\n") };
        }

        return uncertainMark(drift, uncertain.filter((entry) => {
            return typeof entry.item === "string"
                && sameName(entry.item, name);
        }));
    });
    const ghost = otherOnly(drift);
    for (const name of part?.[sides.other] ?? []) {
        section.lines.push({
            kind: section.lines[0]?.kind ?? "column",
            text: name,
            editable: false,
            drift: ghost.mark,
            ghost: true,
            tip: ghost.tip,
        });
    }
};

/**
 * Marks a table card's content with the table's drift: its title, the
 * rows of its columns, indexes, foreign keys and triggers, ghost rows for
 * what only the other side has, a note where the columns are reordered.
 *
 * @param content The card's content, as the table's snapshot has it.
 * @param drift The drift shown.
 * @param table The table.
 */
const markTable = (content: ICardContent, drift: IDiagramDrift,
    table: string): void => {
    const change = tableChange(drift, table);
    const title = tableTitleMark(drift, table, change);
    if (title !== undefined) {
        content.drift = { ...title, badge: badgeOf(drift, title) };
    }
    const uncertain = uncertainOf(drift, "tables", table);
    for (const section of content.sections) {
        if (section.heading === "Triggers") {
            markLines(section.lines, (name) => {
                return objectMark(drift, "triggers", name);
            });
            continue;
        }
        const part = TABLE_PARTS.find(([, heading]) => {
            return heading === section.heading;
        })?.[0];
        if (part === undefined) {
            continue;
        }
        markSection(drift, section, change?.[part], uncertain.filter((each) => {
            return each.part === part;
        }));
        if (part === "columns" && change?.columns?.reordered === true) {
            section.note = "reordered";
        }
    }
};

/**
 * Marks a card's content with the drift of what it shows; the figure is
 * not changed.
 *
 * @param content The card's content, left as it is.
 * @param kind What the figure is drawn as.
 * @param name The object it shows: a table's, a view's, a sequence's name.
 * @param drift The drift shown.
 *
 * @returns The content marked, a copy; undefined where nothing of it
 *          differs, and the content is drawn as it is.
 */
export const withDrift = (content: ICardContent, kind: FigureKind,
    name: string, drift: IDiagramDrift): ICardContent | undefined => {
    const marked = structuredClone(content);
    const single = CARD_KINDS[kind];
    const group = GROUP_KINDS[kind];
    if (kind === "table") {
        markTable(marked, drift, name);
    } else if (single !== undefined) {
        const mark = objectMark(drift, single, name);
        if (mark !== undefined) {
            marked.drift = { ...mark, badge: badgeOf(drift, mark) };
        }
    } else if (group !== undefined) {
        for (const section of marked.sections) {
            markLines(section.lines, (line) => {
                return group.map((each) => {
                    return objectMark(drift, each, line);
                }).find((mark) => { return mark !== undefined; });
            });
        }
    }

    return marked.drift !== undefined || marked.sections.some((section) => {
        return section.note !== undefined || section.lines.some((line) => {
            return line.drift !== undefined;
        });
    }) ? marked : undefined;
};

/**
 * @param drift The drift shown.
 * @param table The table owning a foreign key.
 * @param foreignKey The foreign key a line draws.
 *
 * @returns What its line is marked with: red with a warning triangle where
 *          the server lacks it; none where it does not differ.
 */
export const foreignKeyMark = (drift: IDiagramDrift | undefined,
    table: string, foreignKey: string): IDriftLineMark | undefined => {
    if (drift === undefined) {
        return undefined;
    }
    const own = ownOnly(drift);
    const ownList = sidesOf(drift).own;
    // The table only one side has: its foreign keys with it.
    if (among(kindDiffOf(drift.report, "tables")[ownList], table)) {
        return own;
    }
    const part = tableChange(drift, table)?.foreign_keys;
    if (among(part?.[ownList], foreignKey)) {
        return { ...own,
            tip: `Foreign key ${foreignKey}: ${own.tip.toLowerCase()}` };
    }
    const changed = part?.changed?.filter((each) => {
        return sameName(each.name, foreignKey);
    }) ?? [];

    return changed.length === 0 ? undefined
        : { mark: "changed", tip: [`Foreign key ${foreignKey}`,
            ...changeLines(drift, changed)].join("\n") };
};

/** A line of the Drift bar's list. */
interface IDriftListEntry {
    /** `table`, `view`, `foreign key`. */
    kind: string;
    name: string;
    /** `only on the server`, `differs`. */
    state: string;
}

/** What the Drift bar says. */
interface IDriftSummary {
    /** How many objects differ: what is only uncertain is not counted. */
    differing: number;
    /** How many texts msm could not tell apart for certain. */
    uncertain: number;
    /**
     * What the diagram does not show: objects only the other side has,
     * objects that differ without a figure here, foreign keys only the
     * other side has.
     */
    elsewhere: IDriftListEntry[];
}

/**
 * @param figure A figure.
 *
 * @returns The objects it shows, as `kind:name` lower-cased.
 */
const shownBy = (figure: IModelFigure): string[] => {
    const kind = kindOf(figure);
    const single = CARD_KINDS[kind];
    if (single !== undefined) {
        return [`${single}:${shownObject(kind, figure).toLowerCase()}`];
    }
    const names = kind === "routines" ? figure.routines
        : kind === "events" ? figure.events : undefined;

    return (GROUP_KINDS[kind] ?? []).flatMap((each) => {
        return (names ?? []).map((name) => {
            return `${each}:${name.toLowerCase()}`;
        });
    });
};

/**
 * @param drift The drift shown.
 * @param diagram The diagram shown.
 * @param triggersOf The triggers of a table, by its lower-cased name, as
 *                   the diagram's snapshot has them: a table card lists
 *                   them.
 *
 * @returns What the Drift bar says of it.
 */
export const driftSummary = (drift: IDiagramDrift, diagram: IModelDiagram,
    triggersOf: (table: string) => readonly string[] = () => { return []; },
): IDriftSummary => {
    const shown = new Set(diagram.figures.flatMap(shownBy));
    for (const key of [...shown]) {
        if (key.startsWith("tables:")) {
            for (const trigger of triggersOf(key.slice("tables:".length))) {
                shown.add(`triggers:${trigger.toLowerCase()}`);
            }
        }
    }
    const isShown = (kind: DriftKind, name: string): boolean => {
        return shown.has(`${kind}:${name.toLowerCase()}`);
    };
    const sides = sidesOf(drift);
    const onOther = otherOnly(drift).tip.toLowerCase();
    const onOwn = ownOnly(drift).tip.toLowerCase();
    const elsewhere: IDriftListEntry[] = [];
    for (const kind of DRIFT_KINDS) {
        const diff = kindDiffOf(drift.report, kind);
        const noun = DRIFT_KIND_SINGULAR[kind];
        for (const name of diff[sides.other] ?? []) {
            elsewhere.push({ kind: noun, name, state: onOther });
        }
        for (const name of diff[sides.own] ?? []) {
            if (!isShown(kind, name)) {
                elsewhere.push({ kind: noun, name, state: onOwn });
            }
        }
        for (const change of diff.changed ?? []) {
            if (!isShown(kind, change.name)) {
                elsewhere.push({ kind: noun, name: change.name,
                    state: "differs" });
            }
        }
    }
    // A foreign key only the other side has is listed, not drawn: the
    // diagram's lines are not changed by a drift view.
    for (const table of kindDiffOf(drift.report, "tables").changed ?? []) {
        if (!isShown("tables", table.name)) {
            continue;
        }
        for (const name of table.foreign_keys?.[sides.other] ?? []) {
            elsewhere.push({ kind: "foreign key", name: `${table.name}.${name}`,
                state: onOther });
        }
    }

    return {
        differing: differingCount(drift.report),
        uncertain: drift.report.uncertain.length,
        elsewhere,
    };
};
