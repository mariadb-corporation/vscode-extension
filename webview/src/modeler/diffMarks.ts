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
 * A diff report painted over a diagram, without changing it: what a card's
 * rows and title, and a foreign key's line, are marked with, and what the
 * Diff bar lists.
 *
 * The diagram draws one side of the comparison (`diagramSide`). What only
 * that side has is in the diagram already, and is marked: struck through
 * where the diagram is what should be (missing on the server), as new where
 * it is what is (not in the release). What only the other side has gets a
 * ghost row under its section, or a line in the Diff bar.
 *
 * What msm could not tell apart for certain (`uncertain`) is marked apart,
 * in a neutral colour, and counts nowhere.
 */

import {
    differingCount,
    DIFF_KIND_SINGULAR,
    DIFF_KINDS,
    kindDiffOf,
    type DiffKind,
    type IDiagramDiff,
    type IDiffTablePart,
    type IDiffUncertain,
    type IModelDiagram,
    type IModelFigure,
} from "../../../src/modeler/modelFormat.js";
import {
    among,
    badgeOf,
    changeLines,
    objectMark,
    otherOnly,
    ownOnly,
    sidesOf,
    TABLE_PARTS,
    tableChange,
    tableTitleMark,
    uncertainMark,
    uncertainOf,
    type IDiffLineMark,
} from "../../../src/modeler/objectDiffMarks.js";
import { otherSchemaOf, sameName } from "./catalog.js";
import {
    kindOf,
    shownObject,
    type FigureKind,
    type ICardContent,
    type ICardSection,
} from "./tableCard.js";

/** The kinds a group card's lines are of, by what the figure is. */
const GROUP_KINDS: Partial<Record<FigureKind, DiffKind[]>> = {
    routines: ["procedures", "functions"],
    events: ["events"],
};

/** The kind a single object's card shows, by what the figure is. */
const CARD_KINDS: Partial<Record<FigureKind, DiffKind>> = {
    table: "tables",
    view: "views",
    sequence: "sequences",
};

/**
 * Marks lines by what the diff has for each.
 *
 * @param lines The lines.
 * @param markOf A line's mark, by its object's name.
 */
const markLines = (lines: ICardSection["lines"],
    markOf: (name: string) => IDiffLineMark | undefined): void => {
    for (const line of lines) {
        const mark = markOf(line.key ?? line.text);
        if (mark !== undefined) {
            line.diff = mark.mark;
            line.tip = mark.tip;
        }
    }
};

/**
 * Marks a section's lines, by the names the diff has for them; adds a
 * ghost line for each name only the other side has.
 *
 * @param diff The diff shown.
 * @param section The card's section.
 * @param part What differs in the part the section shows.
 * @param uncertain The section's `uncertain` entries, by item.
 */
const markSection = (diff: IDiagramDiff, section: ICardSection,
    part: IDiffTablePart | undefined,
    uncertain: IDiffUncertain[]): void => {
    const sides = sidesOf(diff);
    markLines(section.lines, (name) => {
        if (among(part?.[sides.own], name)) {
            return ownOnly(diff);
        }
        const changed = part?.changed?.filter((change) => {
            return sameName(change.name, name);
        }) ?? [];
        if (changed.length > 0) {
            return { mark: "changed",
                tip: changeLines(diff, changed).join("\n") };
        }

        return uncertainMark(diff, uncertain.filter((entry) => {
            return typeof entry.item === "string"
                && sameName(entry.item, name);
        }));
    });
    const ghost = otherOnly(diff);
    for (const name of part?.[sides.other] ?? []) {
        section.lines.push({
            kind: section.lines[0]?.kind ?? "column",
            text: name,
            editable: false,
            diff: ghost.mark,
            ghost: true,
            tip: ghost.tip,
        });
    }
};

/**
 * Marks a table card's content with the table's diff: its title, the
 * rows of its columns, indexes, foreign keys and triggers, ghost rows for
 * what only the other side has, a note where the columns are reordered.
 *
 * @param content The card's content, as the table's snapshot has it.
 * @param diff The diff shown.
 * @param table The table.
 */
const markTable = (content: ICardContent, diff: IDiagramDiff,
    table: string): void => {
    const change = tableChange(diff, table);
    const title = tableTitleMark(diff, table, change);
    if (title !== undefined) {
        content.diff = { ...title, badge: badgeOf(diff, title) };
    }
    const uncertain = uncertainOf(diff, "tables", table);
    for (const section of content.sections) {
        if (section.heading === "Triggers") {
            markLines(section.lines, (name) => {
                return objectMark(diff, "triggers", name);
            });
            continue;
        }
        const part = TABLE_PARTS.find(([, heading]) => {
            return heading === section.heading;
        })?.[0];
        if (part === undefined) {
            continue;
        }
        markSection(diff, section, change?.[part], uncertain.filter((each) => {
            return each.part === part;
        }));
        if (part === "columns" && change?.columns?.reordered === true) {
            section.note = "reordered";
        }
    }
};

/**
 * Marks a card's content with the diff of what it shows; the figure is
 * not changed.
 *
 * @param content The card's content, left as it is.
 * @param kind What the figure is drawn as.
 * @param name The object it shows: a table's, a view's, a sequence's name.
 * @param diff The diff shown.
 *
 * @returns The content marked, a copy; undefined where nothing of it
 *          differs, and the content is drawn as it is.
 */
export const withDiff = (content: ICardContent, kind: FigureKind,
    name: string, diff: IDiagramDiff): ICardContent | undefined => {
    const marked = structuredClone(content);
    const single = CARD_KINDS[kind];
    const group = GROUP_KINDS[kind];
    if (kind === "table") {
        markTable(marked, diff, name);
    } else if (single !== undefined) {
        const mark = objectMark(diff, single, name);
        if (mark !== undefined) {
            marked.diff = { ...mark, badge: badgeOf(diff, mark) };
        }
    } else if (group !== undefined) {
        for (const section of marked.sections) {
            markLines(section.lines, (line) => {
                return group.map((each) => {
                    return objectMark(diff, each, line);
                }).find((mark) => { return mark !== undefined; });
            });
        }
    }

    return marked.diff !== undefined || marked.sections.some((section) => {
        return section.note !== undefined || section.lines.some((line) => {
            return line.diff !== undefined;
        });
    }) ? marked : undefined;
};

/**
 * @param diff The diff shown.
 * @param table The table owning a foreign key.
 * @param foreignKey The foreign key a line draws.
 *
 * @returns What its line is marked with: red with a warning triangle where
 *          the server lacks it; none where it does not differ.
 */
export const foreignKeyMark = (diff: IDiagramDiff | undefined,
    table: string, foreignKey: string): IDiffLineMark | undefined => {
    if (diff === undefined) {
        return undefined;
    }
    const own = ownOnly(diff);
    const ownList = sidesOf(diff).own;
    // The table only one side has: its foreign keys with it.
    if (among(kindDiffOf(diff.report, "tables")[ownList], table)) {
        return own;
    }
    const part = tableChange(diff, table)?.foreign_keys;
    if (among(part?.[ownList], foreignKey)) {
        return { ...own,
            tip: `Foreign key ${foreignKey}: ${own.tip.toLowerCase()}` };
    }
    const changed = part?.changed?.filter((each) => {
        return sameName(each.name, foreignKey);
    }) ?? [];

    return changed.length === 0 ? undefined
        : { mark: "changed", tip: [`Foreign key ${foreignKey}`,
            ...changeLines(diff, changed)].join("\n") };
};

/** A line of the Diff bar's list. */
interface IDiffListEntry {
    /** `table`, `view`, `foreign key`. */
    kind: string;
    name: string;
    /** `only on the server`, `differs`. */
    state: string;
}

/** What the Diff bar says. */
interface IDiffSummary {
    /** How many objects differ: what is only uncertain is not counted. */
    differing: number;
    /** How many texts msm could not tell apart for certain. */
    uncertain: number;
    /**
     * What the diagram does not show: objects only the other side has,
     * objects that differ without a figure here, foreign keys only the
     * other side has.
     */
    elsewhere: IDiffListEntry[];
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
 * @param diff The diff shown.
 * @param diagram The diagram shown.
 * @param triggersOf The triggers of a table, by its lower-cased name, as
 *                   the diagram's snapshot has them: a table card lists
 *                   them.
 *
 * @returns What the Diff bar says of it.
 */
export const diffSummary = (diff: IDiagramDiff, diagram: IModelDiagram,
    triggersOf: (table: string) => readonly string[] = () => { return []; },
): IDiffSummary => {
    const shown = new Set(diagram.figures.flatMap(shownBy));
    for (const key of [...shown]) {
        if (key.startsWith("tables:")) {
            for (const trigger of triggersOf(key.slice("tables:".length))) {
                shown.add(`triggers:${trigger.toLowerCase()}`);
            }
        }
    }
    const isShown = (kind: DiffKind, name: string): boolean => {
        return shown.has(`${kind}:${name.toLowerCase()}`);
    };
    const sides = sidesOf(diff);
    const onOther = otherOnly(diff).tip.toLowerCase();
    const onOwn = ownOnly(diff).tip.toLowerCase();
    const elsewhere: IDiffListEntry[] = [];
    for (const kind of DIFF_KINDS) {
        const kindDiff = kindDiffOf(diff.report, kind);
        const noun = DIFF_KIND_SINGULAR[kind];
        for (const name of kindDiff[sides.other] ?? []) {
            elsewhere.push({ kind: noun, name, state: onOther });
        }
        for (const name of kindDiff[sides.own] ?? []) {
            if (!isShown(kind, name)) {
                elsewhere.push({ kind: noun, name, state: onOwn });
            }
        }
        for (const change of kindDiff.changed ?? []) {
            if (!isShown(kind, change.name)) {
                elsewhere.push({ kind: noun, name: change.name,
                    state: "differs" });
            }
        }
    }
    // A foreign key only the other side has is listed, not drawn: the
    // diagram's lines are not changed by a diff view.
    for (const table of kindDiffOf(diff.report, "tables").changed ?? []) {
        if (!isShown("tables", table.name)) {
            continue;
        }
        for (const name of table.foreign_keys?.[sides.other] ?? []) {
            elsewhere.push({ kind: "foreign key", name: `${table.name}.${name}`,
                state: onOther });
        }
    }

    return {
        differing: differingCount(diff.report),
        uncertain: diff.report.uncertain.length,
        elsewhere,
    };
};

/**
 * @param figure A figure.
 * @param schema The project's schema, where known.
 * @param diff The project's schema's diff shown, where there is one.
 * @param referenced The diffs of schemas it references, by lower-cased
 *                   name.
 *
 * @returns The diff the figure's object is marked with: the project's
 *          schema's, or that of the referenced schema it shows an object
 *          of; none where that schema was not compared.
 */
export const figureDiff = (figure: IModelFigure, schema: string | undefined,
    diff: IDiagramDiff | undefined,
    referenced: Readonly<Record<string, IDiagramDiff>> = {},
): IDiagramDiff | undefined => {
    const other = otherSchemaOf(figure, schema);

    return other === undefined ? diff : referenced[other];
};
