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

import type {
    IModelFigure,
    IRestObjectDefinition,
    IOutlineEvent,
    IOutlineRoutine,
    IOutlineSequence,
    IOutlineTable,
    IOutlineTrigger,
    IOutlineView,
    IReferencedSchema,
    SectionOptions,
} from "../../../src/modeler/modelFormat.js";
import {
    EVENT_GROUP_FIGURE,
    figureColor,
    figureType,
    NOTE_FIGURE,
    REST_OBJECT_FIGURE,
    ROUTINE_GROUP_FIGURE,
    routineLabel,
    SEQUENCE_FIGURE,
    TABLE_FIGURE,
    VIEW_FIGURE,
} from "../../../src/modeler/modelFormat.js";
import type { DiffMark } from "../../../src/modeler/objectDiffMarks.js";
import type { IRect } from "../../../src/modeler/pageSettings.js";
import type { IDiagramTheme } from "../canvas/theme.js";
import { primaryKeyColumns, referencedObject } from "./catalog.js";

/**
 * The figures' cards: the Workbench default notation as the MySQL Shell's
 * Pixi designer drew it - a header strip in the figure's colour with the
 * object's icon and name, then its rows. A table card has its columns
 * with their key / not-null / nullable icons and types, and the indexes
 * and foreign keys where the figure has them expanded; a view card its
 * declared columns; a routine group card one row per routine,
 * `name(param types): returns`. Notes and images are drawn on cards of
 * their own (`drawNote`, `drawImageFigure`).
 *
 * The layout is pure and in diagram units: every item records its
 * rectangle, so a double-click can be mapped to the name under it. The
 * drawing rasterises the layout into a canvas at a given scale, which the
 * scene puts on a plane as a texture.
 */

/** The card's measurements in diagram units. */
export const CARD = {
    headerHeight: 30,
    padding: 8,
    rowHeight: 18,
    headingHeight: 16,
    sectionGap: 6,
    /** The band a line parts sections in, where they have no headings. */
    separatorHeight: 8,
    iconSize: 10,
    gap: 5,
    radius: 8,
    titleFontSize: 14,
    headingFontSize: 12,
    rowFontSize: 11,
} as const;

/** What an item of a card shows. */
export type CardItemKind = "title" | "heading" | "separator" | "column"
    | "index" | "foreignKey" | "routine" | "trigger" | "event" | "property"
    | "field";

/** The icon an item carries. */
export type CardIcon = "table" | "view" | "routine" | "primaryKey"
    | "notNull" | "nullable" | "index" | "foreignKey" | "trigger" | "event"
    | "sequence" | "rest";

/** What a card's title is marked with in a diff view. */
export interface ICardDiff {
    mark: DiffMark;
    /** What the tooltip over the title says. */
    tip: string;
    /** What the title's badge says: `missing on server`. */
    badge: string;
}

/** One line of a card. */
export interface ICardItem {
    kind: CardItemKind;
    /** Where the item lies, relative to the card's top left corner. */
    rect: IRect;
    /** The name shown, which is what a double-click edits. */
    text: string;
    /** What follows the name: a column's type. */
    detail?: string;
    icon?: CardIcon;
    /** Whether the name can be edited in place. */
    editable: boolean;
    /** The object or part the line is of, where its text is more. */
    key?: string;
    /** How a diff view marks it. */
    diff?: DiffMark;
    /** A diff view's line of what only the other side has. */
    ghost?: boolean;
    /** What a tooltip over it says. */
    tip?: string;
    /** A closable section's heading: the flag a click on it toggles. */
    toggle?: SectionToggle;
}

/** A card's layout. */
export interface ICardLayout {
    width: number;
    /** The card's height: its content's, or the user's (`manualSizing`). */
    height: number;
    /** What the content needs, whatever the card's height. */
    contentHeight: number;
    items: ICardItem[];
    /** How a diff view marks the card. */
    diff?: ICardDiff;
}

/**
 * A figure's flag that opens and closes a section of its card, as
 * Workbench keeps them: a click on the heading toggles it.
 */
export type SectionToggle = "columnsExpanded" | "indicesExpanded"
    | "foreignKeysExpanded" | "triggersExpanded";

/** A closable section's flag, and whether the figure has it open. */
export interface ISectionFold {
    toggle: SectionToggle;
    open: boolean;
}

/**
 * A section of a card: a heading and its rows; an empty one is left out.
 * A closable one (`fold`, made by `closableSection`) that is closed shows
 * its heading alone.
 */
export interface ICardSection {
    heading: string;
    /** What follows the heading: `reordered`. */
    note?: string;
    lines: Array<Omit<ICardItem, "rect">>;
    fold?: ISectionFold;
    /**
     * Drawn without its heading, a line parting it from the section
     * above: the diagram hides section names (`withSectionOptions`).
     */
    unnamed?: boolean;
}

/** A diagram option over its cards' sections. */
export type SectionOption = keyof Required<SectionOptions>;

/**
 * The diagram's options for its cards' sections, each with what it is
 * where the diagram leaves it out and its caption in the diagram menu:
 * the indexes and foreign keys hidden, the section names shown (as msm
 * sizes the cards).
 */
export const SECTION_OPTIONS: Readonly<Record<SectionOption,
    { on: boolean; caption: string }>> = {
    showIndexes: { on: false, caption: "Show Indexes" },
    showForeignKeys: { on: false, caption: "Show Foreign Keys" },
    showSectionNames: { on: true, caption: "Show Section Names" },
};

/**
 * @param options A diagram's options.
 * @param option One of them.
 *
 * @returns Whether it is on.
 */
export const sectionOptionOn = (
    options: SectionOptions,
    option: SectionOption,
): boolean => {
    return options[option] ?? SECTION_OPTIONS[option].on;
};

/**
 * @param id A menu command's id.
 *
 * @returns Whether it switches a diagram option: its id is the option.
 */
export const isSectionOption = (id: string): id is SectionOption => {
    return Object.hasOwn(SECTION_OPTIONS, id);
};

/**
 * The closable sections, in a table card's order: each one's heading,
 * whether it is open where the figure has no flag (Workbench's defaults,
 * msm's `_table_sections`: the columns and triggers open, the indexes and
 * foreign keys closed), and the diagram option without which no card has
 * it.
 */
export const SECTIONS: Readonly<Record<SectionToggle,
    { heading: string; open: boolean; shownBy?: SectionOption }>> = {
    columnsExpanded: { heading: "Columns", open: true },
    indicesExpanded: { heading: "Indexes", open: false,
        shownBy: "showIndexes" },
    foreignKeysExpanded: { heading: "Foreign Keys", open: false,
        shownBy: "showForeignKeys" },
    triggersExpanded: { heading: "Triggers", open: true },
};

/**
 * @param options A diagram's options.
 * @param toggle A closable section's flag.
 *
 * @returns Whether the diagram's cards have the section at all.
 */
export const sectionShown = (
    options: SectionOptions,
    toggle: SectionToggle,
): boolean => {
    const option = SECTIONS[toggle].shownBy;

    return option === undefined || sectionOptionOn(options, option);
};

/**
 * @param id A menu command's id.
 *
 * @returns Whether it opens or closes a section: its id is the flag.
 */
export const isSectionToggle = (id: string): id is SectionToggle => {
    return Object.hasOwn(SECTIONS, id);
};

/**
 * @param figure A table or view figure.
 * @param toggle One of its sections' flags.
 *
 * @returns Whether the section is open.
 */
export const sectionOpen = (
    figure: IModelFigure,
    toggle: SectionToggle,
): boolean => {
    return figure[toggle] ?? SECTIONS[toggle].open;
};

/**
 * @param figure The figure whose card it is.
 * @param toggle The section's flag, which names it too.
 * @param lines Its rows.
 *
 * @returns The section, open or closed as the figure has it.
 */
const closableSection = (figure: IModelFigure, toggle: SectionToggle,
    lines: ICardSection["lines"]): ICardSection => {
    return {
        heading: SECTIONS[toggle].heading,
        fold: { toggle, open: sectionOpen(figure, toggle) },
        lines,
    };
};

/** What a card shows, before it is laid out. */
export interface ICardContent {
    title: string;
    icon: CardIcon;
    titleEditable: boolean;
    sections: ICardSection[];
    /** How a diff view marks the card. */
    diff?: ICardDiff;
}

/**
 * @param content What a card shows.
 * @param options The diagram's options for its cards' sections.
 *
 * @returns What it shows on that diagram: of its closable sections, those
 *          the diagram shows, and where it hides section names, the open
 *          ones only, each without its heading. Other sections stay as
 *          they are.
 */
export const withSectionOptions = (
    content: ICardContent,
    options: SectionOptions,
): ICardContent => {
    const names = sectionOptionOn(options, "showSectionNames");
    const sections: ICardSection[] = [];
    for (const section of content.sections) {
        const { fold } = section;
        if (fold === undefined) {
            sections.push(section);
        } else if (sectionShown(options, fold.toggle) && (names || fold.open)) {
            sections.push(names ? section : { ...section, unnamed: true });
        }
    }

    return { ...content, sections };
};

/** The narrowest a figure can be sized to. */
export const MIN_FIGURE_WIDTH = 60;

/** The width a figure sized to its content gets at least, and at most. */
export const MIN_AUTO_WIDTH = 120;
export const MAX_AUTO_WIDTH = 360;

/**
 * Room kept free at the right of the header: the menu button of a
 * selected figure goes there.
 */
export const TITLE_RESERVE = 26;

/** The title's icon size and its left inset, in diagram units. */
const TITLE_ICON = 15;
const TITLE_INSET = 10;

/**
 * @param figure A table figure.
 *
 * @returns The table it shows: its own name where it names none.
 */
export const tableOf = (figure: IModelFigure): string => {
    return figure.table ?? figure.name;
};

/**
 * @param figure A view figure.
 *
 * @returns The view it shows: its own name where it names none.
 */
export const viewOf = (figure: IModelFigure): string => {
    return figure.view ?? figure.name;
};

/** What a figure is drawn as. */
export type FigureKind = "table" | "view" | "routines" | "events" | "sequence"
    | "rest" | "note" | "picture";

/**
 * @param figure A figure.
 *
 * @returns What it is drawn as.
 */
export const kindOf = (figure: IModelFigure): FigureKind => {
    switch (figureType(figure)) {
        case TABLE_FIGURE: {
            return "table";
        }

        case VIEW_FIGURE: {
            return "view";
        }

        case ROUTINE_GROUP_FIGURE: {
            return "routines";
        }

        case EVENT_GROUP_FIGURE: {
            return "events";
        }

        case SEQUENCE_FIGURE: {
            return "sequence";
        }

        case REST_OBJECT_FIGURE: {
            return "rest";
        }

        case NOTE_FIGURE: {
            return "note";
        }

        default: {
            return "picture";
        }
    }
};

/**
 * @param kind What a figure is drawn as.
 * @param figure The figure.
 *
 * @returns The name of the object it shows: a table's, a view's, a
 *          sequence's; its own for a group or anything else.
 */
export const shownObject = (kind: FigureKind, figure: IModelFigure): string => {
    switch (kind) {
        case "table": {
            return tableOf(figure);
        }

        case "view": {
            return viewOf(figure);
        }

        case "sequence": {
            return sequenceOf(figure);
        }

        default: {
            return figure.name;
        }
    }
};

/**
 * @param table The table; undefined where the snapshot has none of the
 *              figure's name, which leaves the card its header.
 * @param figure The figure, for what is expanded and its name.
 * @param editable Whether names can be edited (in an MSM project).
 *
 * @returns What the table's card shows.
 */
export const tableCardContent = (
    table: IOutlineTable | undefined,
    figure: IModelFigure,
    editable = false,
    triggers: readonly IOutlineTrigger[] = [],
): ICardContent => {
    const content: ICardContent = {
        title: table?.name ?? tableOf(figure),
        icon: "table",
        titleEditable: editable && table !== undefined,
        sections: [],
    };
    if (table === undefined) {
        return content;
    }
    // Every section is there, open or not: a closed one shows its
    // heading, which opens it again; an empty one is left out.
    const primary = primaryKeyColumns(table);
    content.sections.push(
        closableSection(figure, "columnsExpanded",
            table.columns.map((column) => {
                return {
                    kind: "column" as const,
                    text: column.name,
                    detail: column.type,
                    icon: primary.has(column.name.toLowerCase())
                        ? "primaryKey" as const
                        : column.nullable === false ? "notNull" as const
                            : "nullable" as const,
                    editable,
                };
            })),
        closableSection(figure, "indicesExpanded",
            (table.indexes ?? []).map((index) => {
                return {
                    kind: "index" as const,
                    text: index.name ?? (index.kind === "primary"
                        ? "PRIMARY" : index.columns.join(", ")),
                    icon: "index" as const,
                    editable: false,
                };
            })),
        closableSection(figure, "foreignKeysExpanded",
            (table.foreign_keys ?? []).map((foreignKey) => {
                return {
                    kind: "foreignKey" as const,
                    text: foreignKey.name,
                    icon: "foreignKey" as const,
                    editable: false,
                };
            })),
        closableSection(figure, "triggersExpanded",
            triggers.map((trigger) => {
                return {
                    kind: "trigger" as const,
                    text: trigger.name,
                    detail: `${trigger.timing} ${trigger.events}`,
                    icon: "trigger" as const,
                    editable: false,
                };
            })),
    );

    return content;
};

/**
 * @param events The events the figure lists that the snapshot has.
 * @param figure The event group figure, for its name.
 *
 * @returns What the group's card shows: each event with its schedule.
 */
export const eventCardContent = (
    events: readonly IOutlineEvent[],
    figure: IModelFigure,
): ICardContent => {
    return {
        title: figure.name,
        icon: "event",
        titleEditable: false,
        sections: [{
            heading: "Events",
            lines: events.map((event) => {
                return {
                    kind: "event" as const,
                    text: event.name,
                    detail: event.schedule ?? "",
                    icon: "event" as const,
                    editable: false,
                };
            }),
        }],
    };
};

/**
 * @param figure A sequence figure.
 *
 * @returns The name of the sequence it shows.
 */
export const sequenceOf = (figure: IModelFigure): string => {
    return figure.sequence ?? figure.name;
};

/**
 * @param sequence The sequence; undefined where the snapshot has none.
 * @param figure The figure.
 *
 * @returns What the sequence's card shows: its type, start and
 *          increment, as msm counts them.
 */
export const sequenceCardContent = (
    sequence: IOutlineSequence | undefined,
    figure: IModelFigure,
): ICardContent => {
    const content: ICardContent = {
        title: sequence?.name ?? sequenceOf(figure),
        icon: "sequence",
        titleEditable: false,
        sections: [],
    };
    if (sequence === undefined || figure.expanded === false) {
        return content;
    }
    // msm's three rows (diagrams.sequence_rows), the server's defaults
    // where nothing is written: msm sizes and lays the card out by them.
    const lines = [
        sequence.type || "BIGINT",
        `START WITH ${sequence.start || "1"}`,
        `INCREMENT BY ${sequence.increment || "1"}`,
    ].map((text) => {
        return { kind: "property" as const, text, editable: false };
    });
    content.sections.push({ heading: "Sequence", lines });

    return content;
};

/**
 * @param view The view; undefined where the snapshot has none.
 * @param figure The figure.
 *
 * @returns What the view's card shows: its declared columns (the outline
 *          lists no others).
 */
export const viewCardContent = (
    view: IOutlineView | undefined,
    figure: IModelFigure,
): ICardContent => {
    const content: ICardContent = {
        title: view?.name ?? viewOf(figure),
        icon: "view",
        titleEditable: false,
        sections: [],
    };
    if (view !== undefined) {
        content.sections.push(closableSection(figure, "columnsExpanded",
            (view.columns ?? []).map((column) => {
                return {
                    kind: "column" as const,
                    text: column,
                    icon: "nullable" as const,
                    editable: false,
                };
            })));
    }

    return content;
};

/**
 * @param kind The card's kind: a table, view or sequence.
 * @param figure Its figure, of a schema the project references.
 * @param schema That schema, lower case (otherSchemaOf).
 * @param referenced The schemas the project references.
 *
 * @returns What its card shows: the object as msm knows it in that
 *          schema, titled `schema.name` with the figure's spelling of the
 *          schema, nothing editable (it is changed where it is kept) and
 *          no triggers (msm keeps none of another schema).
 */
export const referencedCardContent = (
    kind: "table" | "view" | "sequence",
    figure: IModelFigure,
    schema: string,
    referenced: readonly IReferencedSchema[],
): ICardContent => {
    const titled = (content: ICardContent, name: string): ICardContent => {
        return { ...content, title: `${figure.schema!}.${name}` };
    };
    switch (kind) {
        case "view": {
            const name = viewOf(figure);
            const view = referencedObject(referenced, schema, "views", name);

            return titled(viewCardContent(view, figure), view?.name ?? name);
        }

        case "sequence": {
            const name = sequenceOf(figure);
            const sequence = referencedObject(referenced, schema, "sequences",
                name);

            return titled(sequenceCardContent(sequence, figure),
                sequence?.name ?? name);
        }

        default: {
            const name = tableOf(figure);
            const table = referencedObject(referenced, schema, "tables", name);

            return titled(tableCardContent(table, figure),
                table?.name ?? name);
        }
    }
};

/**
 * @param routines The routines the figure lists that the snapshot has.
 * @param figure The routine group figure, for its name.
 *
 * @returns What the group's one card shows.
 */
export const routineCardContent = (
    routines: readonly IOutlineRoutine[],
    figure: IModelFigure,
): ICardContent => {
    return {
        title: figure.name,
        icon: "routine",
        titleEditable: false,
        sections: [{
            heading: "Routines",
            lines: routines.map((routine) => {
                return {
                    kind: "routine" as const,
                    text: routineLabel(routine),
                    key: routine.name,
                    icon: "routine" as const,
                    editable: false,
                };
            }),
        }],
    };
};

/**
 * @param definition The REST object as Section 180 creates it; undefined
 *                   where it creates none of the figure's paths.
 * @param figure The REST object figure.
 *
 * @returns What its upright card shows: its request path, and its fields
 *          in the statement's GraphQL notation, a row per line.
 */
export const restObjectCardContent = (
    definition: IRestObjectDefinition | undefined,
    figure: IModelFigure,
): ICardContent => {
    const lines = definition === undefined
        ? ["Not created in MSM Section 180"]
        : definition.lines.length === 0
            ? [definition.objectType === "VIEW"
                ? `{ every column of ${definition.dbObject} }`
                : `{ every parameter of ${definition.dbObject} }`]
            : definition.lines;

    return {
        title: figure.restObject ?? figure.name,
        icon: "rest",
        titleEditable: false,
        sections: [{
            heading: definition === undefined ? "REST object"
                : `${definition.objectType} ${definition.dbSchema === undefined
                    ? "" : `${definition.dbSchema}.`}${definition.dbObject}`,
            lines: lines.map((text) => {
                return { kind: "field" as const, text, editable: false };
            }),
        }],
    };
};

/** Measures a text in one of the card's fonts, in diagram units. */
export type MeasureText = (
    text: string,
    font: "title" | "row" | "detail" | "code",
) => number;

/**
 * Measures as msm's layout estimates (`lib/layout.py`): an average
 * character width per font. Where no canvas can measure.
 *
 * @param text The text.
 * @param font The font.
 *
 * @returns Its width.
 */
export const estimateText: MeasureText = (text, font) => {
    return text.length * (font === "title" ? 8.4 : font === "code" ? 6.6
        : 6.2);
};

/**
 * The width a card needs for its title and its rows, as msm sizes the
 * figures it lays out: rounded up to 10, between `MIN_AUTO_WIDTH` and
 * `MAX_AUTO_WIDTH`; the card cuts off what is longer.
 *
 * @param content What the card shows.
 * @param measure Measures a text.
 *
 * @returns The width.
 */
export const cardWidth = (
    content: ICardContent,
    measure: MeasureText = estimateText,
): number => {
    let widest = TITLE_INSET + TITLE_ICON + CARD.gap
        + measure(content.title, "title") + TITLE_RESERVE;
    // A closed section's rows are not shown, so take no width.
    for (const section of content.sections) {
        if (section.fold?.open === false) {
            continue;
        }
        for (const line of section.lines) {
            const icon = line.icon === undefined ? 0 : CARD.iconSize + CARD.gap;
            const detail = line.detail === undefined
                ? 0 : CARD.gap + measure(line.detail, "detail");
            widest = Math.max(widest, 2 * CARD.padding + icon
                + measure(line.text, line.kind === "field" ? "code" : "row")
                + detail);
        }
    }

    return Math.min(MAX_AUTO_WIDTH,
        Math.max(MIN_AUTO_WIDTH, Math.ceil(widest / 10) * 10));
};

/**
 * @param lines A closed section's rows.
 *
 * @returns The diff mark its heading carries: changed where its rows are
 *          marked in more than one way, the rows' own mark where in one.
 */
const markOf = (lines: ICardSection["lines"]): { diff?: DiffMark } => {
    let diff: DiffMark | undefined;
    for (const line of lines) {
        if (line.diff !== undefined && line.diff !== diff) {
            if (diff !== undefined) {
                return { diff: "changed" };
            }
            diff = line.diff;
        }
    }

    return diff === undefined ? {} : { diff };
};

/**
 * Lays a card out at the figure's width (the content's, where the figure
 * has none).
 *
 * The height grows with the content - unless the user sized the figure
 * (`manualSizing`, as Workbench calls it), in which case it stays the
 * figure's own and what does not fit is cut off. A collapsed figure is
 * its header.
 *
 * @param content What the card shows.
 * @param figure The figure, for its width, its height where sized by
 *               hand, and whether it is collapsed.
 *
 * @returns The layout.
 */
export const layoutCard = (
    content: ICardContent,
    figure: IModelFigure,
): ICardLayout => {
    const width = figure.width ?? cardWidth(content);
    const items: ICardItem[] = [{
        kind: "title",
        rect: { left: 0, top: 0, width, height: CARD.headerHeight },
        text: content.title,
        icon: content.icon,
        editable: content.titleEditable,
        ...(content.diff === undefined ? {} : {
            diff: content.diff.mark, tip: content.diff.tip }),
    }];
    let top = CARD.headerHeight + CARD.padding;
    const sections = figure.expanded === false ? [] : content.sections.filter(
        (section) => { return section.lines.length > 0; });
    const inner = width - 2 * CARD.padding;
    for (const [index, section] of sections.entries()) {
        const rect = (height: number): IRect => {
            return { left: CARD.padding, top, width: inner, height };
        };
        if (section.unnamed === true) {
            // A line parts it from the section above.
            if (index > 0) {
                items.push({ kind: "separator", text: "", editable: false,
                    rect: rect(CARD.separatorHeight) });
                top += CARD.separatorHeight;
            }
        } else {
            if (index > 0) {
                top += CARD.sectionGap;
            }
            const open = section.fold?.open !== false;
            items.push({
                kind: "heading",
                rect: rect(CARD.headingHeight),
                text: section.heading,
                ...(section.note === undefined ? {} : { detail: section.note }),
                ...(section.fold === undefined
                    ? {} : { toggle: section.fold.toggle }),
                // Closed, its heading shows that a row of it is marked.
                ...(open ? {} : markOf(section.lines)),
                editable: false,
            });
            top += CARD.headingHeight;
            if (!open) {
                continue;
            }
        }
        for (const line of section.lines) {
            items.push({ ...line, rect: rect(CARD.rowHeight) });
            top += CARD.rowHeight;
        }
    }
    const contentHeight = sections.length === 0
        ? CARD.headerHeight : top + CARD.padding;
    const sized = figure.manualSizing === true && figure.expanded !== false
        && figure.height !== undefined;

    return {
        width,
        height: sized
            ? Math.max(CARD.headerHeight, figure.height!)
            : contentHeight,
        contentHeight,
        items,
        ...(content.diff === undefined ? {} : { diff: content.diff }),
    };
};

/**
 * Lays a table's card out, see `layoutCard`.
 *
 * @param table The table.
 * @param figure The figure showing it.
 * @param editable Whether its names can be edited.
 *
 * @returns The layout.
 */
export const layoutTableCard = (
    table: IOutlineTable | undefined,
    figure: IModelFigure,
    editable = false,
): ICardLayout => {
    return layoutCard(tableCardContent(table, figure, editable), figure);
};

/**
 * The item of a card under a point.
 *
 * @param layout The card's layout.
 * @param x The point, relative to the card's top left corner.
 * @param y The point.
 *
 * @returns The item, or nothing between items.
 */
export const cardItemAt = (
    layout: ICardLayout,
    x: number,
    y: number,
): ICardItem | undefined => {
    // An item the card's height cuts off is not there to be hit.
    return layout.items.find((item) => {
        return item.rect.top + item.rect.height <= layout.height
            && x >= item.rect.left && x < item.rect.left + item.rect.width
            && y >= item.rect.top && y < item.rect.top + item.rect.height;
    });
};

/** The primary key icon's square, in diagram units. */
const PRIMARY_KEY_ICON = 12;

/**
 * Where an item's name is edited in place: the text alone, without the
 * icon in front of it or the menu button's room after it.
 *
 * @param item The item.
 *
 * @returns The rectangle, relative to the card's top left corner.
 */
export const editRect = (item: ICardItem): IRect => {
    const { rect } = item;
    if (item.kind === "title") {
        const left = TITLE_INSET + TITLE_ICON + CARD.gap;
        const height = CARD.titleFontSize + 8;

        return {
            left,
            top: rect.top + (rect.height - height) / 2,
            // The menu button's place stays clear.
            width: Math.max(20, rect.width - left - TITLE_RESERVE),
            height,
        };
    }
    const iconWidth = item.icon === undefined ? 0 : CARD.iconSize + CARD.gap;

    return {
        left: rect.left + iconWidth,
        top: rect.top,
        width: Math.max(20, rect.width - iconWidth),
        height: rect.height,
    };
};

/**
 * Whether black or white reads better on a colour.
 *
 * @param color A `#rrggbb` colour.
 *
 * @returns The text colour.
 */
export const contrastingText = (color: string): string => {
    const hex = /^#([0-9a-f]{6})$/i.exec(color.trim())?.[1];
    if (hex === undefined) {
        return "#000000";
    }
    const value = Number.parseInt(hex, 16);
    const luminance = (0.299 * ((value >> 16) & 0xff)
        + 0.587 * ((value >> 8) & 0xff) + 0.114 * (value & 0xff)) / 255;

    return luminance > 0.55 ? "#000000" : "#ffffff";
};

/** The icons a card draws, loaded as images. */
export type CardIcons = Record<CardIcon, HTMLImageElement>;

/**
 * Turns an SVG's text into an image, in a colour: the icons are black
 * shapes, and take the colour of the text beside them.
 *
 * @param svg The SVG document.
 * @param color The fill to give every shape.
 *
 * @returns The image, once it has loaded.
 */
export const svgImage = (
    svg: string,
    color: string,
): Promise<HTMLImageElement> => {
    // The index icon's paths have no fill of their own.
    const coloured = svg.replace(/<path\b[^>]*>/g, (tag) => {
        return tag.includes("fill=")
            ? tag.replace(/fill="#000000"/, `fill="${color}"`)
            : tag.replace("<path", `<path fill="${color}"`);
    });
    const image = new Image();
    const loaded = new Promise<HTMLImageElement>((resolve, reject) => {
        image.onload = () => { resolve(image); };
        image.onerror = () => { reject(new Error("Could not load an icon.")); };
    });
    image.src = `data:image/svg+xml;charset=utf-8,`
        + encodeURIComponent(coloured);

    return loaded;
};

/**
 * Starts a figure's canvas at a scale.
 *
 * @param width The figure's width, in diagram units.
 * @param height Its height.
 * @param scale Device pixels per diagram unit.
 *
 * @returns The canvas and its context, or no context in a page that
 *          cannot draw.
 */
export const startCanvas = (
    width: number,
    height: number,
    scale: number,
): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D | null } => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(width * scale));
    canvas.height = Math.max(1, Math.ceil(height * scale));
    const context = canvas.getContext("2d");
    context?.scale(scale, scale);

    return { canvas, context };
};

/**
 * @param theme The theme.
 * @param mark How a diff view marks something.
 *
 * @returns The colour it is marked in.
 */
export const diffColor = (theme: IDiagramTheme, mark: DiffMark): string => {
    switch (mark) {
        case "changed": {
            return theme.diffChanged;
        }

        case "added": {
            return theme.diffAdded;
        }

        case "dropped": {
            return theme.diffDropped;
        }

        default: {
            return theme.diffUncertain;
        }
    }
};

/** How strongly a marked row's background is tinted in its colour. */
const DIFF_TINT = 0.16;
/** The width of the bar at a marked row's left, in diagram units. */
const DIFF_BAR = 2;
/** The badge's font size, and its padding. */
const BADGE_FONT_SIZE = 10;
const BADGE_PADDING = 4;

/**
 * Draws the badge of a card a diff view marks, at the right of its header.
 *
 * @returns Where the badge starts: the title ends before.
 */
const drawBadge = (context: CanvasRenderingContext2D, diff: ICardDiff,
    theme: IDiagramTheme, width: number, middle: number): number => {
    context.font = `bold ${BADGE_FONT_SIZE}px ${theme.fontFamily}`;
    const textWidth = context.measureText(diff.badge).width;
    const badgeWidth = Math.min(textWidth + 2 * BADGE_PADDING,
        Math.max(0, width / 2));
    const left = width - TITLE_RESERVE - badgeWidth;
    const height = BADGE_FONT_SIZE + 6;
    const color = diffColor(theme, diff.mark);
    context.fillStyle = color;
    context.beginPath();
    context.roundRect(left, middle - height / 2, badgeWidth, height,
        height / 2);
    context.fill();
    context.fillStyle = contrastingText(color);
    drawClipped(context, diff.badge, left + BADGE_PADDING, middle,
        badgeWidth - 2 * BADGE_PADDING);

    return left;
};

/**
 * Marks a row a diff view marks: its background tinted in its colour
 * with a bar at its left, a dashed outline where only the other side has
 * it.
 */
const drawRowMark = (context: CanvasRenderingContext2D, item: ICardItem,
    theme: IDiagramTheme): void => {
    if (item.diff === undefined) {
        return;
    }
    const { rect } = item;
    const color = diffColor(theme, item.diff);
    context.save();
    context.fillStyle = color;
    context.globalAlpha = DIFF_TINT;
    context.fillRect(rect.left - CARD.padding / 2, rect.top,
        rect.width + CARD.padding, rect.height);
    context.globalAlpha = 1;
    context.fillRect(rect.left - CARD.padding / 2, rect.top, DIFF_BAR,
        rect.height);
    if (item.ghost === true) {
        context.strokeStyle = color;
        context.lineWidth = 1;
        context.setLineDash([3, 2]);
        context.strokeRect(rect.left - CARD.padding / 2 + 0.5, rect.top + 0.5,
            rect.width + CARD.padding - 1, rect.height - 1);
    }
    context.restore();
};

/**
 * Draws a card into a canvas.
 *
 * @param layout The card's layout.
 * @param figure The figure, for its colour.
 * @param theme The theme.
 * @param icons The icons, in the theme's text colour.
 * @param headerIcons The icons, in the header's text colour.
 * @param scale Device pixels per diagram unit.
 *
 * @returns The canvas.
 */
export const drawTableCard = (
    layout: ICardLayout,
    figure: IModelFigure,
    theme: IDiagramTheme,
    icons: CardIcons,
    headerIcons: CardIcons,
    scale: number,
): HTMLCanvasElement => {
    const { width, height } = layout;
    const { canvas, context } = startCanvas(width, height, scale);
    if (context === null) {
        return canvas;
    }
    const headerColor = figureColor(figure);
    const headerText = contrastingText(headerColor);

    const outline = new Path2D();
    outline.roundRect(0.5, 0.5, width - 1, height - 1, CARD.radius);
    context.save();
    context.clip(outline);
    context.fillStyle = theme.figureBackground;
    context.fillRect(0, 0, width, height);
    context.fillStyle = headerColor;
    context.fillRect(0, 0, width, CARD.headerHeight);

    context.textBaseline = "middle";
    for (const item of layout.items) {
        const { rect } = item;
        const middle = rect.top + rect.height / 2;
        switch (item.kind) {
            case "title": {
                context.drawImage(headerIcons[item.icon ?? "table"], TITLE_INSET,
                    middle - TITLE_ICON / 2, TITLE_ICON, TITLE_ICON);
                const end = layout.diff === undefined
                    ? width - TITLE_RESERVE
                    : drawBadge(context, layout.diff, theme, width, middle)
                        - CARD.gap;
                context.font = `bold ${CARD.titleFontSize}px ${theme.fontFamily}`;
                context.fillStyle = headerText;
                drawClipped(context, item.text, TITLE_INSET + TITLE_ICON
                    + CARD.gap, middle, end - TITLE_INSET - TITLE_ICON
                    - CARD.gap);
                break;
            }

            case "heading": {
                // A closed section's heading carries its rows' diff mark.
                drawRowMark(context, item, theme);
                context.font = `bold ${CARD.headingFontSize}px `
                    + theme.fontFamily;
                context.fillStyle = theme.foreground;
                const headingWidth = Math.min(
                    context.measureText(item.text).width, rect.width);
                drawClipped(context, item.text, rect.left, middle, rect.width);
                // A diff view's note: the columns are reordered.
                if (item.detail !== undefined
                    && headingWidth + CARD.gap < rect.width) {
                    context.font = `italic ${CARD.rowFontSize}px `
                        + theme.fontFamily;
                    context.fillStyle = theme.diffChanged;
                    drawClipped(context, item.detail,
                        rect.left + headingWidth + CARD.gap, middle,
                        rect.width - headingWidth - CARD.gap);
                }
                break;
            }

            case "separator": {
                // Inset from the card's sides, as the rows are.
                context.strokeStyle = theme.figureBorder;
                context.lineWidth = 1;
                context.beginPath();
                context.moveTo(rect.left, middle);
                context.lineTo(rect.left + rect.width, middle);
                context.stroke();
                break;
            }

            default: {
                drawRowMark(context, item, theme);
                let x = rect.left;
                if (item.icon !== undefined) {
                    // The icons are square drawings, drawn square. The key
                    // is a tall shape in the middle of its square, so it
                    // gets a larger one to stand as tall as a row.
                    const side = item.icon === "primaryKey"
                        ? PRIMARY_KEY_ICON
                        : CARD.iconSize;
                    context.drawImage(icons[item.icon],
                        x + (CARD.iconSize - side) / 2, middle - side / 2,
                        side, side);
                    x += CARD.iconSize + CARD.gap;
                }
                // A REST object's fields are code, indented as written.
                context.font = `${item.ghost === true ? "italic " : ""}`
                    + `${CARD.rowFontSize}px ${item.kind === "field"
                        ? theme.codeFontFamily : theme.fontFamily}`;
                context.fillStyle = item.ghost === true ? theme.dimmed
                    : theme.foreground;
                const available = rect.left + rect.width - x;
                const nameWidth = Math.min(context.measureText(item.text).width,
                    available);
                drawClipped(context, item.text, x, middle, available);
                // What one side lacks is struck through.
                if (item.diff === "dropped") {
                    context.save();
                    context.strokeStyle = theme.diffDropped;
                    context.lineWidth = 1;
                    context.beginPath();
                    context.moveTo(x, middle + 0.5);
                    context.lineTo(x + nameWidth, middle + 0.5);
                    context.stroke();
                    context.restore();
                }
                if (item.detail !== undefined && nameWidth + CARD.gap < available) {
                    context.font = `italic ${CARD.rowFontSize}px `
                        + theme.fontFamily;
                    context.fillStyle = theme.dimmed;
                    drawClipped(context, item.detail, x + nameWidth + CARD.gap,
                        middle, available - nameWidth - CARD.gap);
                }
            }
        }
    }
    context.restore();

    // A card a diff view marks: its border in the mark's colour.
    context.strokeStyle = layout.diff === undefined ? theme.figureBorder
        : diffColor(theme, layout.diff.mark);
    context.lineWidth = layout.diff === undefined ? 1 : 2;
    context.stroke(outline);

    return canvas;
};

/**
 * Draws a card's icon and name for the front side of its slab, the side
 * facing the 3D camera: the header's title laid on the card's edge.
 *
 * @param text The figure's name.
 * @param icon The icon, in the text's colour.
 * @param color The text colour.
 * @param fontFamily The theme's font family.
 * @param width The side's width, in diagram units.
 * @param height The side's height: the card's thickness.
 * @param scale Device pixels per diagram unit.
 *
 * @returns The canvas, clear where nothing is drawn.
 */
export const drawSideLabel = (
    text: string,
    icon: HTMLImageElement,
    color: string,
    fontFamily: string,
    width: number,
    height: number,
    scale: number,
): HTMLCanvasElement => {
    const { canvas, context } = startCanvas(width, height, scale);
    if (context === null) {
        return canvas;
    }
    const middle = height / 2;
    const iconSize = Math.min(TITLE_ICON, height - 2);
    context.drawImage(icon, CARD.gap, middle - iconSize / 2, iconSize,
        iconSize);
    context.font = `bold ${CARD.titleFontSize}px ${fontFamily}`;
    context.fillStyle = color;
    context.textBaseline = "middle";
    const x = CARD.gap + iconSize + CARD.gap;
    drawClipped(context, text, x, middle, width - x - CARD.gap);

    return canvas;
};

/**
 * Draws text cut off with an ellipsis where it does not fit.
 *
 * @param context The canvas.
 * @param text The text.
 * @param x Where it starts.
 * @param y Its middle line.
 * @param width How much room it has.
 */
const drawClipped = (
    context: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    width: number,
): void => {
    if (width <= 0) {
        return;
    }
    let shown = text;
    if (context.measureText(shown).width > width) {
        while (shown.length > 0
            && context.measureText(`${shown}…`).width > width) {
            shown = shown.slice(0, -1);
        }
        shown = `${shown}…`;
    }
    context.fillText(shown, x, y);
};

/**
 * Draws a line of text into a canvas of its own, for a label.
 *
 * @param text The text.
 * @param font The CSS font.
 * @param color The text colour.
 * @param scale Device pixels per diagram unit.
 * @param lineHeight The canvas height in diagram units.
 *
 * @returns The canvas, and the text's width in diagram units.
 */
export const drawLabel = (
    text: string,
    font: string,
    color: string,
    scale: number,
    lineHeight: number,
): { canvas: HTMLCanvasElement; width: number } => {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (context === null) {
        return { canvas, width: 0 };
    }
    context.font = font;
    const width = Math.ceil(context.measureText(text).width) + 2;
    canvas.width = Math.max(1, Math.ceil(width * scale));
    canvas.height = Math.max(1, Math.ceil(lineHeight * scale));
    context.scale(scale, scale);
    context.font = font;
    context.fillStyle = color;
    context.textBaseline = "middle";
    context.fillText(text, 1, lineHeight / 2);

    return { canvas, width };
};

/**
 * @param kind A card's kind.
 * @param figure Its figure.
 *
 * @returns The object an MSM extension would run on: a table's, view's
 *          or sequence's; undefined for any other card. Whether the figure
 *          is the project's own is the menu's to check.
 */
export const extensionObjectOf = (
    kind: string,
    figure: IModelFigure,
): { kind: string; name: string } | undefined => {
    return kind === "table" || kind === "view" || kind === "sequence"
        ? { kind, name: shownObject(kind, figure) } : undefined;
};

/** The kinds of the card lines an MSM extension can run on. */
export const EXTENSION_MEMBER_KINDS = ["procedure", "function", "event",
    "trigger"];

const RUN_EXTENSION = "runExtension:";

/**
 * @param object What Run MSM Extension... runs on.
 *
 * @returns Its menu entry's id, which names the object.
 */
export const runExtensionCommand = (
    object: { kind: string; name: string },
): string => {
    return `${RUN_EXTENSION}${object.kind}:${object.name}`;
};

/**
 * @param command A menu entry's id.
 *
 * @returns The object a Run MSM Extension... entry names; undefined for
 *          any other entry.
 */
export const extensionObjectOfCommand = (
    command: string,
): { kind: string; name: string } | undefined => {
    if (!command.startsWith(RUN_EXTENSION)) {
        return undefined;
    }
    const rest = command.slice(RUN_EXTENSION.length);
    const colon = rest.indexOf(":");

    return colon < 0 ? undefined
        : { kind: rest.slice(0, colon), name: rest.slice(colon + 1) };
};

/**
 * @param item A card's line under the pointer.
 * @param routineKind A routine's kind, by its name, as the snapshot has it.
 *
 * @returns The object of the line that an MSM extension can run on: a
 *          routine or an event of a group, a trigger of a table; undefined
 *          for any other line, or none.
 */
export const extensionMemberOf = (
    item: ICardItem | undefined,
    routineKind: (name: string) => string | undefined,
): { kind: string; name: string } | undefined => {
    switch (item?.kind) {
        case "routine": {
            // The line shows the parameters too; its key is the name.
            const name = item.key ?? item.text;

            return { kind: routineKind(name) ?? "procedure", name };
        }

        case "event":
        case "trigger": {
            return { kind: item.kind, name: item.text };
        }

        default: {
            return undefined;
        }
    }
};
