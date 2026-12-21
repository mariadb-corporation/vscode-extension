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
 * A schema's diagrams, as msm keeps them in MSM Section 160 of a schema
 * project: one document per row of the `msm_metadata` view - the
 * schema snapshot (`msm-schema/1`: the objects the CREATE statements
 * define, as the MariaDB SQL language server's outline writes them) and one
 * document per EER diagram (`msm-diagram/1`: layers, figures and
 * connections, with MySQL Workbench's camelCase keys). The format is msm's
 * (mariadb-shell-plugins `msm_plugin/lib/diagrams.py`), the snapshot's
 * objects the outline's (lsp-server `docs/outline-format.md`).
 *
 * Shared by the extension (which reads and saves it) and the model viewer
 * webview (which draws it), so this file is free of `vscode`.
 */

import type { ConnectionColor } from "../mcp/types.js";
import type { IPageSettings } from "./pageSettings.js";

/** A column of a table, as the outline writes it. */
export interface IOutlineColumn {
    name: string;
    /** As written: `VARCHAR(45)`, `INT UNSIGNED`. */
    type: string;
    nullable?: boolean;
    default?: string | null;
    auto_increment?: boolean;
    comment?: string | null;
    /** Lower-cased; null where the column has none of its own. */
    charset?: string | null;
    collation?: string | null;
    /** A generated column's expression, parentheses included. */
    generated?: string | null;
    /** `VIRTUAL`, `PERSISTENT` or `STORED` as written. */
    generated_storage?: string | null;
    /** The `ON UPDATE` expression: `CURRENT_TIMESTAMP(6)`. */
    on_update?: string | null;
    invisible?: boolean;
}

/** A key part of an index, as the outline writes it. */
export interface IOutlineKeyPart {
    column: string;
    /** The prefix length, `a(10)`. */
    length?: number | null;
    /** `ASC` or `DESC`; null where not written. */
    order?: string | null;
}

/** An index of a table, as the outline writes it. */
export interface IOutlineIndex {
    /** Null where unnamed. */
    name: string | null;
    /** `primary`, `unique`, `index`, `fulltext`, `spatial`, `vector`. */
    kind: string;
    columns: string[];
    /** The columns with their prefix lengths and order. */
    key_parts?: IOutlineKeyPart[];
    /** `BTREE`, `HASH` or `RTREE`. */
    using?: string | null;
    comment?: string | null;
}

/** A foreign key of a table, as msm's snapshot has it. */
export interface IOutlineForeignKey {
    /** Every foreign key has one: msm names unnamed ones as MariaDB does. */
    name: string;
    columns: string[];
    references: {
        schema: string | null;
        table: string;
        columns: string[];
    };
    on_delete?: string | null;
    on_update?: string | null;
    /** Whether rows may share a parent: no unique key covers the columns. */
    many?: boolean;
    /** Whether a parent needs a child (always true: SQL cannot say). */
    mandatory?: boolean;
    /** Whether every row needs a parent: no column is nullable. */
    referenced_mandatory?: boolean;
}

/** A table of the snapshot. */
export interface IOutlineTable {
    name: string;
    columns: IOutlineColumn[];
    indexes?: IOutlineIndex[];
    foreign_keys?: IOutlineForeignKey[];
    options?: { comment?: string; [key: string]: unknown };
}

/** A view of the snapshot. */
export interface IOutlineView {
    name: string;
    /** The declared column list only; empty where the SQL has none. */
    columns?: string[];
    definition?: string;
}

/** A procedure or function of the snapshot. */
export interface IOutlineRoutine {
    name: string;
    kind?: "procedure" | "function";
    parameters?: Array<{ mode?: string | null; name: string; type?: string }>;
    /** What a function returns; null for a procedure. */
    returns?: string | null;
}

/** A trigger of the snapshot, on its table. */
export interface IOutlineTrigger {
    name: string;
    /** `BEFORE` or `AFTER`. */
    timing: string;
    /** `INSERT`, or `UPDATE OR DELETE` for several, as the outline writes it. */
    events: string;
    /** The table it is on, without its schema. */
    table: string;
    /** The columns of `UPDATE OF a, b`. */
    update_columns?: string[];
    body?: string;
    order?: { kind: string; trigger: string } | null;
    definer?: string | null;
}

/** An event of the snapshot. */
export interface IOutlineEvent {
    name: string;
    /** `AT ...` or `EVERY ... [STARTS ...] [ENDS ...]`, as written. */
    schedule?: string;
    on_completion_preserve?: boolean | null;
    /** `ENABLE`, `DISABLE`, `DISABLE ON SLAVE`. */
    status?: string | null;
    comment?: string | null;
    body?: string;
    definer?: string | null;
}

/** A sequence of the snapshot; its numbers as written. */
export interface IOutlineSequence {
    name: string;
    type?: string | null;
    start?: string | null;
    increment?: string | null;
    minvalue?: string | null;
    maxvalue?: string | null;
    cache?: string | null;
    cycle?: boolean | null;
    options?: Record<string, unknown>;
}

/** A layer of a diagram: a coloured area grouping figures. */
export interface IModelLayer {
    id: string;
    name: string;
    left: number;
    top: number;
    width: number;
    height: number;
    color: string;
    description?: string;
    /** The ids of the figures on the layer. */
    figures: string[];
    /**
     * How far the layer stands above the page in the 3D view, with the
     * figures on it. The viewer's own; Workbench has no such thing.
     */
    elevation?: number;
}

/** The kinds of figure msm keeps. */
export const TABLE_FIGURE = "TableFigure";
export const VIEW_FIGURE = "ViewFigure";
export const ROUTINE_GROUP_FIGURE = "RoutineGroupFigure";
/** A group of events, listed as a routine group lists routines. */
export const EVENT_GROUP_FIGURE = "EventGroupFigure";
export const SEQUENCE_FIGURE = "SequenceFigure";
export const NOTE_FIGURE = "NoteFigure";
export const IMAGE_FIGURE = "ImageFigure";
/**
 * A REST object of the project's MSM Section 180, standing upright on the
 * page: its title from above, its fields in the 3D view. Not Workbench's.
 */
export const REST_OBJECT_FIGURE = "RestObjectFigure";

/** The colours of new figures by kind, Workbench's. */
export const FIGURE_COLORS: Record<string, string> = {
    [TABLE_FIGURE]: "#98BFDA",
    [VIEW_FIGURE]: "#FEDE58",
    [ROUTINE_GROUP_FIGURE]: "#98D8A5",
    [EVENT_GROUP_FIGURE]: "#F5C39A",
    [SEQUENCE_FIGURE]: "#C9B8E8",
    [NOTE_FIGURE]: "#FEFDED",
    [IMAGE_FIGURE]: "#FFFFFF",
    [REST_OBJECT_FIGURE]: "#6FBF73",
};

/**
 * The colours Object Details offers a figure or a layer, by the names of
 * the connections' colours, which its swatches share: Workbench's own
 * figure colours, and a red.
 */
export const FIGURE_PALETTE: Readonly<Record<ConnectionColor, string>> = {
    red: "#F4A6A6",
    orange: FIGURE_COLORS[EVENT_GROUP_FIGURE]!,
    yellow: FIGURE_COLORS[VIEW_FIGURE]!,
    green: FIGURE_COLORS[ROUTINE_GROUP_FIGURE]!,
    blue: FIGURE_COLORS[TABLE_FIGURE]!,
    purple: FIGURE_COLORS[SEQUENCE_FIGURE]!,
};

/** A new layer's colour, Workbench's. */
export const LAYER_COLOR = "#F0F1FE";

/**
 * The color of a figure of another schema a project references, one for
 * every kind: msm's `REFERENCED_FIGURE_COLOR`, so a figure the viewer
 * places looks like one msm adds.
 */
export const REFERENCED_FIGURE_COLOR = "#D0D3D8";

/**
 * @param color A figure's or a layer's colour, as stored.
 *
 * @returns Its name in `FIGURE_PALETTE`; "" for none; undefined for a
 *          colour of its own, one Workbench or msm gave it.
 */
export const paletteColorOf = (
    color: string | undefined,
): ConnectionColor | "" | undefined => {
    if (color === undefined || color === "") {
        return "";
    }

    return (Object.keys(FIGURE_PALETTE) as ConnectionColor[]).find((name) => {
        return FIGURE_PALETTE[name].toLowerCase() === color.toLowerCase();
    });
};

/**
 * A figure of a diagram; `left` and `top` are relative to the layer where
 * the figure has one, else to the diagram. What it shows depends on its
 * `type` (a table where it has none).
 */
export interface IModelFigure {
    id: string;
    type?: string;
    name: string;
    left: number;
    top: number;
    /** Left out, the viewer sizes the figure to what it shows. */
    width?: number;
    height?: number;
    color?: string;
    /** The id of the layer the figure lies on, if any. */
    layer?: string;
    /**
     * How far the figure stands above its layer (or the page) in the 3D
     * view. The viewer's own, as a layer's `elevation`.
     */
    elevation?: number;
    /** A TableFigure's table. */
    table?: string;
    /**
     * The schema of a TableFigure's table, a ViewFigure's view or a
     * SequenceFigure's sequence where it is another one the project
     * references (the snapshot's `referenced_schemas`, msm.project.json's
     * `schemaDependencies`); left out for the project's own schema.
     */
    schema?: string;
    /** A ViewFigure's view. */
    view?: string;
    /** A RoutineGroupFigure's routines, by name. */
    routines?: string[];
    /** An EventGroupFigure's events, by name. */
    events?: string[];
    /** A SequenceFigure's sequence. */
    sequence?: string;
    /**
     * A RestObjectFigure's REST object: its service's, REST schema's and
     * own path, as Section 180 writes them. Its `height` is how high it
     * stands; on the page it is a slab deep.
     */
    restService?: string;
    restSchema?: string;
    restObject?: string;
    /**
     * Whether a card figure stands upright on the page, as its menu or
     * Object Details set it: then its footprint is `width x depth` and
     * `height` how high it stands. Left out, a RestObjectFigure stands and
     * every other kind lies flat.
     */
    upright?: boolean;
    /**
     * How deep an upright figure's footprint is on the page, which msm's
     * layout keeps clear: its slab's thickness.
     */
    depth?: number;
    /** A NoteFigure's text, its font (`Helvetica Bold 12`) and colour. */
    text?: string;
    font?: string;
    textColor?: string;
    /** An ImageFigure's picture, a data URL. */
    image?: string;
    /**
     * An ImageFigure's picture's length, where msm left the picture out
     * (`msm.get_schema_diagrams`); the viewer asks for it by the figure's
     * id.
     */
    image_size?: number;
    keepAspectRatio?: boolean;
    expanded?: boolean;
    columnsExpanded?: boolean;
    indicesExpanded?: boolean;
    foreignKeysExpanded?: boolean;
    triggersExpanded?: boolean;
    manualSizing?: boolean;
}

/** A connection of a diagram: a foreign key drawn between two figures. */
export interface IModelConnection {
    id: string;
    foreignKey: string;
    /** The table owning the foreign key (the "many" side). */
    table: string;
    startFigure: string;
    endFigure: string;
    visible: boolean;
    caption?: string;
    middleSegmentOffset?: number;
    drawSplit?: boolean;
    /**
     * Ends placed by hand on a side of their table, and where among the
     * lines there (0 to 1 along it). The viewer's own; Workbench has none.
     */
    startDock?: IConnectionDock;
    endDock?: IConnectionDock;
}

/** A side of a table figure: where a connection leaves or enters it. */
export type FigureSide = "left" | "right" | "top" | "bottom";

/** A connection's end placed by hand on a side of its table. */
export interface IConnectionDock {
    side: FigureSide;
    at: number;
}

/** An EER diagram. */
export interface IModelDiagram {
    id?: string;
    name: string;
    description?: string;
    width: number;
    height: number;
    zoom?: number;
    /**
     * The paper the diagram lies on (left out, or a member of it left out,
     * the default's: `pageSettingsOf`). `width` and `height` are whole
     * pages' printable areas of it.
     */
    pageSettings?: Partial<IPageSettings>;
    /**
     * Whether table cards have an Indexes section (left out, none): the
     * viewer's own, kept by msm, which sizes cards by it.
     */
    showIndexes?: boolean;
    /** Whether table cards have a Foreign Keys section (left out, none). */
    showForeignKeys?: boolean;
    /**
     * Whether a card's sections have headings (left out, they do). Without,
     * a line parts them and a closed section is left out.
     */
    showSectionNames?: boolean;
    layers: IModelLayer[];
    figures: IModelFigure[];
    connections: IModelConnection[];
}

/**
 * How deep an upright card stands on the page where its `depth` says
 * nothing: a card's thickness (msm's `UPRIGHT_DEPTH`).
 */
export const UPRIGHT_DEPTH = 20;

/** A diagram's options for its cards' sections. */
export type SectionOptions = Pick<IModelDiagram, "showIndexes"
    | "showForeignKeys" | "showSectionNames">;

/** A diagram option over its cards' sections. */
export type SectionOption = keyof Required<SectionOptions>;

/**
 * The diagram's options for its cards' sections, each with what it is
 * where the diagram leaves it out, its caption in the diagram menu and
 * the Diagram Setup, and what it does:
 * the indexes and foreign keys hidden, the section names shown (as msm
 * sizes the cards).
 */
export const SECTION_OPTIONS: Readonly<Record<SectionOption,
    { on: boolean; caption: string; tooltip: string }>> = {
    showIndexes: { on: false, caption: "Show Indexes",
        tooltip: "Table figures have an Indexes section." },
    showForeignKeys: { on: false, caption: "Show Foreign Keys",
        tooltip: "Table figures have a Foreign Keys section." },
    showSectionNames: { on: true, caption: "Show Section Names",
        tooltip: "Sections are headed by their names; without, a line "
            + "parts them and a closed section is left out." },
};

/** The section options, in the diagram menu's order. */
export const SECTION_OPTION_NAMES = Object.keys(
    SECTION_OPTIONS) as SectionOption[];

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
 * A schema model as the viewer shows it: the snapshot's objects and the
 * schema's diagrams, put together from the rows of its
 * `msm_metadata` view (see `assembleSchemaModel`).
 */
export interface ISchemaModel {
    schema: string;
    /**
     * The snapshot's `source_hash`: what schema edits are made against,
     * so msm can refuse them where the snapshot was made again since.
     */
    sourceHash?: string;
    figureNotation?: string;
    connectionNotation?: string;
    tables: IOutlineTable[];
    views: IOutlineView[];
    routines: IOutlineRoutine[];
    triggers: IOutlineTrigger[];
    events: IOutlineEvent[];
    sequences: IOutlineSequence[];
    /**
     * The REST objects the project's MSM Section 180 creates, which REST
     * object figures show: none for a live schema.
     */
    restObjects?: IRestObjectDefinition[];
    /**
     * The schemas the project references, as the snapshot's
     * `referenced_schemas` has them: what their figures show and their
     * connections follow. None for a server's catalog, which leaves them
     * out.
     */
    referencedSchemas?: IReferencedSchema[];
    diagrams: IModelDiagram[];
}

/**
 * @param entry An entry of a snapshot's `referenced_schemas`, as read.
 *
 * @returns It, where it has a name and a list of tables, its lists of
 *          other kinds made arrays where they are not.
 */
const referencedEntryOf = (entry: unknown): IReferencedSchema | undefined => {
    const candidate = entry as Partial<IReferencedSchema> | null;
    if (typeof candidate?.name !== "string"
        || !Array.isArray(candidate.tables)) {
        return undefined;
    }
    const list = <T>(value: unknown): T[] => {
        return Array.isArray(value) ? value as T[] : [];
    };

    return {
        name: candidate.name,
        origin: candidate.origin === "project" ? "project" : "file",
        ...(typeof candidate.project === "string"
            ? { project: candidate.project } : {}),
        ...(typeof candidate.source_hash === "string"
            ? { source_hash: candidate.source_hash } : {}),
        files: list<unknown>(candidate.files).filter((file): file is string => {
            return typeof file === "string";
        }),
        tables: candidate.tables,
        views: list(candidate.views),
        routines: list(candidate.routines),
        triggers: list(candidate.triggers),
        events: list(candidate.events),
        sequences: list(candidate.sequences),
        ...(typeof candidate.error === "string"
            ? { error: candidate.error } : {}),
    };
};

/**
 * @param definition The snapshot.
 *
 * @returns Its `referenced_schemas` as read: nothing where it is no list.
 */
const rawReferenced = (definition: ISchemaDefinition): unknown[] => {
    const entries = (definition as { referenced_schemas?: unknown })
        .referenced_schemas;

    return Array.isArray(entries) ? entries : [];
};

/**
 * @param definition The snapshot.
 *
 * @returns The schemas it references, the entries that have a name and a
 *          list of tables (`referencedEntryOf`).
 */
export const referencedSchemasOf = (
    definition: ISchemaDefinition,
): IReferencedSchema[] => {
    return rawReferenced(definition).flatMap((entry) => {
        const read = referencedEntryOf(entry);

        return read === undefined ? [] : [read];
    });
};

/**
 * @param entries The schemas a project references.
 * @param schema One of them, any case.
 *
 * @returns That schema's entry, where there is one.
 */
export const referencedEntry = <T extends { name: string }>(
    entries: readonly T[],
    schema: string,
): T | undefined => {
    const lower = schema.toLowerCase();

    return entries.find((entry) => {
        return entry.name.toLowerCase() === lower;
    });
};

/**
 * @param definition The snapshot.
 * @param schema A schema it references, any case.
 *
 * @returns That schema's entry, where it has one: the one read alone.
 */
export const referencedSchemaOf = (
    definition: ISchemaDefinition,
    schema: string,
): IReferencedSchema | undefined => {
    const lower = schema.toLowerCase();

    return referencedEntryOf(rawReferenced(definition).find((entry) => {
        const name = (entry as { name?: unknown } | null)?.name;

        return typeof name === "string" && name.toLowerCase() === lower;
    }));
};

/** A REST object as a project's MSM Section 180 creates it. */
export interface IRestObjectDefinition {
    servicePath: string;
    schemaPath: string;
    requestPath: string;
    /** VIEW, PROCEDURE or FUNCTION. */
    objectType: string;
    dbSchema?: string;
    dbObject: string;
    /**
     * Its fields in the statement's GraphQL notation, a line each, as
     * written but for the statement's indent: a view's `{ ... }` block,
     * a routine's `PARAMETERS` and `RESULT` blocks. None where the
     * statement leaves the fields to the server.
     */
    lines: string[];
}

/** The format of the schema snapshot's document. */
export const SCHEMA_DEFINITION_FORMAT = "msm-schema/1";

/**
 * The format of the schema catalog a deployed server's view has in place of
 * the snapshot: its objects without their places in the script (no
 * `range`, `selection_range` or `source`), which the diagrams do not need.
 */
export const CATALOG_FORMAT = "msm-catalog/1";

/** The format of a diagram's document. */
export const DIAGRAM_FORMAT = "msm-diagram/1";

/** The objects of one schema, by kind, as the snapshot keeps them. */
export interface ISchemaObjects {
    tables: IOutlineTable[];
    views?: IOutlineView[];
    routines?: IOutlineRoutine[];
    triggers?: IOutlineTrigger[];
    events?: IOutlineEvent[];
    sequences?: IOutlineSequence[];
}

/**
 * Another schema a project's objects reference (msm.project.json's
 * `schemaDependencies`), as the snapshot keeps it: the objects of it the
 * project knows, which something else deploys.
 */
export interface IReferencedSchema extends ISchemaObjects {
    name: string;
    /**
     * Where its objects come from: `file`, a stored reference
     * (`development/references/<name>.sql`), or `project`, another MSM
     * project linked.
     */
    origin: "file" | "project";
    /** A linked project's folder, as stored. */
    project?: string;
    source_hash?: string | null;
    /**
     * The files its objects' `source` numbers: a stored reference's file,
     * relative to the project's development folder; a linked project's,
     * relative to that project's.
     */
    files?: string[];
    /** Why its objects could not be read; those it had are kept. */
    error?: string;
}

/** The schema snapshot, or a server's catalog: the objects the diagrams draw. */
export interface ISchemaDefinition extends ISchemaObjects {
    format: typeof SCHEMA_DEFINITION_FORMAT | typeof CATALOG_FORMAT;
    schema: string;
    source_hash?: string;
    /**
     * The schemas the project's objects reference, where it has
     * dependencies and its msm keeps them; a server's catalog has none.
     */
    referenced_schemas?: IReferencedSchema[];
}

/**
 * The kinds of schema object `msm.compare_schema` compares, as its `diff`
 * and its `objects` argument name them.
 */
export const DIFF_KINDS = ["tables", "views", "procedures", "functions",
    "triggers", "events", "sequences"] as const;

export type DiffKind = typeof DIFF_KINDS[number];

/** One object of each kind, as `uncertain` entries name the kinds. */
export const DIFF_KIND_SINGULAR: Readonly<Record<DiffKind, string>> = {
    tables: "table",
    views: "view",
    procedures: "procedure",
    functions: "function",
    triggers: "trigger",
    events: "event",
    sequences: "sequence",
};

/**
 * @param singular One object of a kind: `table`.
 *
 * @returns The kind a diff report lists it under; undefined for one it
 *          does not compare.
 */
export const diffKindOf = (singular: string): DiffKind | undefined => {
    return DIFF_KINDS.find((kind) => {
        return DIFF_KIND_SINGULAR[kind] === singular;
    });
};

/** A member of an object that differs: a column's type, a view's ALGORITHM. */
export interface IDiffMemberChange {
    member: string;
    expected?: unknown;
    actual?: unknown;
}

/** A member of a table's part (a column, an index, ...) that differs. */
export interface IDiffPartChange extends IDiffMemberChange {
    /** The column's, index's, foreign key's or check's name. */
    name: string;
}

/** What differs in one part of a table: its columns, indexes, ... */
export interface IDiffTablePart {
    /** Names only the actual side has. */
    added?: string[];
    /** Names only the expected side has. */
    dropped?: string[];
    changed?: IDiffPartChange[];
}

/** A table that differs. */
export interface IDiffTableChange {
    name: string;
    columns?: IDiffTablePart & {
        /** Whether the columns both sides have are in another order. */
        reordered?: boolean;
    };
    indexes?: IDiffTablePart;
    foreign_keys?: IDiffTablePart;
    checks?: IDiffTablePart;
    options?: IDiffMemberChange[];
}

/** An object of another kind that differs: a view, a routine, ... */
export interface IDiffObjectChange {
    name: string;
    changes?: IDiffMemberChange[];
}

/** What differs among the objects of one kind. */
export interface IKindDiff<Changed = IDiffObjectChange> {
    /** Only on the actual side. */
    added?: string[];
    /** Only on the expected side. */
    dropped?: string[];
    changed?: Changed[];
}

/**
 * What msm could not tell apart for certain: a text the server may only
 * have rewritten (a view's SELECT, an expression). Not counted in `equal`.
 */
export interface IDiffUncertain {
    /** The object's kind, singular as msm writes it: `table`, `view`. */
    kind: string;
    name: string;
    /** The table's part: `columns`, `checks`; none for a view. */
    part?: string | null;
    /** The part's item: the column, the check. */
    item?: string | null;
    /** `definition`, `expression`, `generated`, `default`, `partitioning`. */
    member: string;
    expected?: unknown;
    actual?: unknown;
    /**
     * Why mariadb-lsp could not key the texts: `syntax-error`,
     * `unknown-function`, `unknown-table`, `unresolved-column`,
     * `ambiguous-column`, `unsupported`, `no-key`.
     */
    reason?: string;
    detail?: string;
}

/**
 * What `msm.compare_schema` answers: the schema's objects on the actual
 * side (the server, or a version of the project) against the expected
 * one. `added` is what only the actual side has, `dropped` what only the
 * expected side has.
 */
export interface IDiffReport {
    schema: string;
    /** The expected side, resolved: `deployed`, `development`, `x.y.z`. */
    expected?: string;
    /** The actual side: `live`, `development`, `x.y.z`. */
    actual?: string;
    /** The version msm deployed of the schema, where a server says one. */
    version?: string | null;
    /** The release compared with, where one was. */
    expected_version?: string | null;
    /** Whether the project's snapshot matches its development script. */
    snapshot_current?: boolean;
    /**
     * The hash of the development side compared: the own snapshot's
     * `source_hash`, a stored reference's file's, a linked project's
     * development's; none without a development side, or from an msm
     * before mariadb-shell-plugins #206.
     */
    source_hash?: string;
    /**
     * The schema the project references that was compared, where one was:
     * a stored reference's file, or a linked project.
     */
    reference?: { name: string; origin: "file" | "project"; project?: string };
    /** Whether `objects` limited the comparison to some objects. */
    partial?: boolean;
    equal: boolean;
    diff: Partial<Record<Exclude<DiffKind, "tables">, IKindDiff>> & {
        tables?: IKindDiff<IDiffTableChange>;
        equal?: boolean;
    };
    uncertain: IDiffUncertain[];
    warnings?: string[];
}

/** The objects a comparison is limited to, by kind. */
export type DiffObjects = Partial<Record<DiffKind, string[]>>;

/**
 * A diff report as a diagram shows it: which side the diagram's own
 * objects are, and what the two sides are called.
 */
export interface IDiagramDiff {
    report: IDiffReport;
    /**
     * The side the diagram draws: the expected one (a server's catalog, a
     * project against a server) or the actual one (development against a
     * release). What only the other side has has no row of its own.
     */
    diagramSide: "expected" | "actual";
    /** What the sides are called: `the deployment`, `release 1.2.0`. */
    expectedLabel: string;
    actualLabel: string;
    /** What the comparison was made on: `localhost:3306`. */
    against: string;
    /** Whether the schema changed since: the report waits for Refresh. */
    stale?: boolean;
}

/**
 * @param report A report.
 * @param kind A kind of object.
 *
 * @returns What differs among the report's objects of the kind.
 */
export const kindDiffOf = (report: IDiffReport,
    kind: DiffKind): IKindDiff<IDiffObjectChange & IDiffTableChange> => {
    return (report.diff[kind] ?? {}) as IKindDiff<IDiffObjectChange
        & IDiffTableChange>;
};

/**
 * @param report A report.
 *
 * @returns How many objects differ: each kind's added, dropped and
 *          changed; what is only uncertain is not counted.
 */
export const differingCount = (report: IDiffReport): number => {
    return DIFF_KINDS.reduce((count, kind) => {
        return count + kindDifferingCount(report, kind);
    }, 0);
};

/**
 * @param report A report.
 * @param kind A kind of object.
 *
 * @returns How many objects of the kind differ: added, dropped and
 *          changed.
 */
export const kindDifferingCount = (report: IDiffReport,
    kind: DiffKind): number => {
    const diff = kindDiffOf(report, kind);

    return (diff.added ?? []).length + (diff.dropped ?? []).length
        + (diff.changed ?? []).length;
};

/** A diagram's document: one EER diagram, in a notation. */
export interface IDiagramDocument extends IModelDiagram {
    format: typeof DIAGRAM_FORMAT;
    figureNotation?: string;
    connectionNotation?: string;
}

/** A row of a schema's `msm_metadata` view. */
export interface IDiagramRow {
    name: string;
    format: string;
    /** The JSON document: as text, or already parsed by the driver. */
    document: unknown;
    /**
     * A diagram's hash as msm stores it, which a save is made against
     * (`base_hash`); left out by a shell before diagram hashes, and on the
     * snapshot's row.
     */
    hash?: string;
}

/**
 * The view msm keeps a schema's catalog and diagrams in: its Section 160
 * creates it.
 */
export const DIAGRAMS_VIEW = "msm_metadata";

/**
 * The view's name before msm renamed it: what released version files of
 * older projects still create, and a project's development script until
 * msm writes its Section 160 again.
 */
export const LEGACY_DIAGRAMS_VIEW = "msm_schema_diagrams";

/** Both names of the view, the one read where a schema has both first. */
export const DIAGRAMS_VIEWS = [DIAGRAMS_VIEW, LEGACY_DIAGRAMS_VIEW] as const;

/** How high a figure or a layer can be raised, in page units. */
export const MAX_ELEVATION = 240;

/**
 * @param elevation A height a figure or a layer is raised to.
 *
 * @returns It, kept in the range the viewer keeps heights in.
 */
export const inElevationRange = (elevation: number | undefined): number => {
    return Math.min(MAX_ELEVATION, Math.max(0, elevation ?? 0));
};

/**
 * @param figure A figure.
 *
 * @returns Its type: a table where it names none.
 */
export const figureType = (figure: IModelFigure): string => {
    return figure.type ?? TABLE_FIGURE;
};

/**
 * @param path A REST path as Section 180 writes it.
 *
 * @returns What tells it from other paths, as the server and msm do:
 *          whatever its case, a service's developers in any order
 *          (`mike,anna@/notes` is `anna,mike@/notes`).
 */
const restPathKey = (path: string): string => {
    const lower = path.toLowerCase();
    const at = lower.indexOf("@");

    return at < 0 ? lower
        : `${lower.slice(0, at).split(",").sort().join(",")}${lower.slice(at)}`;
};

/**
 * @param figure A figure.
 * @param service A REST service's path.
 * @param schema A REST schema's path on it.
 * @param object A REST object's request path on that.
 *
 * @returns Whether it is a REST object figure of that object, its paths
 *          compared as `restPathKey` says.
 */
export const showsRestObject = (
    figure: IModelFigure,
    service: string,
    schema: string,
    object: string,
): boolean => {
    const same = (left: string | undefined, right: string): boolean => {
        return left !== undefined && restPathKey(left) === restPathKey(right);
    };

    return figure.type === REST_OBJECT_FIGURE
        && same(figure.restService, service) && same(figure.restSchema, schema)
        && same(figure.restObject, object);
};

/**
 * @param figure A figure.
 *
 * @returns Its colour: its own, else its kind's, else a table's.
 */
export const figureColor = (figure: IModelFigure): string => {
    return figure.color || FIGURE_COLORS[figureType(figure)]
        || FIGURE_COLORS[TABLE_FIGURE];
};

/**
 * @param figures A diagram's figures.
 *
 * @returns The figures without their pictures, which msm keeps apart.
 */
export const withoutPictures = (
    figures: IModelFigure[],
): IModelFigure[] => {
    return figures.map((figure) => {
        const { image: _image, image_size: _size, ...kept } = figure;

        return kept;
    });
};

/**
 * @param routine A routine of the snapshot.
 *
 * @returns The row a routine group figure shows for it, as msm's
 *          `routine_label`: its name with the parameters' types, and what
 *          a function returns.
 */
export const routineLabel = (routine: IOutlineRoutine): string => {
    const parameters = (routine.parameters ?? []).map((parameter) => {
        return parameter.type ?? "";
    }).join(", ");
    const returns = routine.returns ? `: ${routine.returns}` : "";

    return `${routine.name}(${parameters})${returns}`;
};

/**
 * Parses a row's document.
 *
 * @param row The row.
 *
 * @returns The document as an object.
 * @throws If it is not a JSON object.
 */
export const documentOf = (row: IDiagramRow): Record<string, unknown> => {
    const value: unknown = typeof row.document === "string"
        ? JSON.parse(row.document)
        : row.document;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error(`The document of ${row.name} is not a JSON object.`);
    }

    return value as Record<string, unknown>;
};

/**
 * @param rows The rows of a `msm_metadata` view, as msm answers
 *             for a project.
 *
 * @returns Its schema snapshot (`msm-schema/1`), where it has one: never a
 *          server's catalog, whose `source_hash` is no project's edit base.
 * @throws If the snapshot's document is not a JSON object.
 */
export const schemaDefinitionOf = (
    rows: readonly IDiagramRow[],
): ISchemaDefinition | undefined => {
    const row = rows.find((entry) => {
        return entry.format === SCHEMA_DEFINITION_FORMAT;
    });

    return row === undefined
        ? undefined
        : documentOf(row) as unknown as ISchemaDefinition;
};

/**
 * @param rows The rows of a `msm_metadata` view.
 * @param name A diagram's name.
 *
 * @returns The diagram's document (`msm-diagram/1`), where the rows have
 *          it: never the snapshot's row, which may share the name.
 * @throws If its document is not a JSON object.
 */
export const diagramDocumentOf = (
    rows: readonly IDiagramRow[],
    name: string,
): IDiagramDocument | undefined => {
    const row = rows.find((entry) => {
        return entry.format === DIAGRAM_FORMAT && entry.name === name;
    });

    return row === undefined ? undefined
        : { ...documentOf(row) as unknown as IDiagramDocument, name };
};

/**
 * Puts a schema model together out of the rows of its `msm_metadata` view
 * (`msm_schema_diagrams` before msm renamed it): its schema's objects - the
 * snapshot (`msm-schema/1`) of an msm project, or the catalog
 * (`msm-catalog/1`) of a deployed server, the snapshot where both are there
 * - and every diagram (`msm-diagram/1`) in the order the view has them.
 * Rows of another format (a deployed server's `msm-deployment/1`, say) are
 * skipped, so the view can grow. A figure msm has not placed yet (no
 * `left` / `top`, which `msm.edit_schema_diagram`'s `layout` fills) is
 * shown at the corner of its layer or the diagram.
 *
 * @param rows The view's rows.
 * @param catalog Whether a deployed server's catalog may stand in for the
 *                snapshot: a server's view only, never msm's answers for a
 *                project, whose `source_hash` is an edit base.
 *
 * @returns The model.
 * @throws If there is no snapshot, no diagram, or a document of the
 *         formats read is not what they say.
 */
export const assembleSchemaModel = (
    rows: readonly IDiagramRow[],
    catalog = false,
): ISchemaModel => {
    // A project's snapshot, else (a server's view) a deployed catalog.
    const row = rows.find((entry) => {
        return entry.format === SCHEMA_DEFINITION_FORMAT;
    }) ?? (catalog
        ? rows.find((entry) => { return entry.format === CATALOG_FORMAT; })
        : undefined);
    if (row === undefined) {
        throw new Error("The view has no schema snapshot "
            + `(${catalog
                ? `${SCHEMA_DEFINITION_FORMAT} or ${CATALOG_FORMAT}`
                : SCHEMA_DEFINITION_FORMAT}).`);
    }
    const definition = documentOf(row) as unknown as ISchemaDefinition;
    if (!Array.isArray(definition.tables)) {
        throw new Error(`The schema ${row.format === CATALOG_FORMAT
            ? "catalog" : "snapshot"} has no tables.`);
    }
    const diagrams: IDiagramDocument[] = [];
    for (const row of rows) {
        if (row.format === DIAGRAM_FORMAT) {
            const document = documentOf(row);
            for (const key of ["layers", "figures", "connections"]) {
                if (!Array.isArray(document[key])) {
                    throw new Error(`The diagram ${row.name} has no ${key}.`);
                }
            }
            const diagram = document as unknown as IDiagramDocument;
            for (const figure of diagram.figures) {
                figure.left = typeof figure.left === "number" ? figure.left : 0;
                figure.top = typeof figure.top === "number" ? figure.top : 0;
            }
            diagrams.push({
                ...diagram,
                // The row's name is what the tree lists and opens.
                name: row.name,
            });
        }
    }
    if (diagrams.length === 0) {
        throw new Error(`The view has no diagram (${DIAGRAM_FORMAT}).`);
    }
    const referenced = referencedSchemasOf(definition);

    return {
        schema: definition.schema,
        ...(definition.source_hash === undefined
            ? {} : { sourceHash: definition.source_hash }),
        figureNotation: diagrams[0].figureNotation,
        connectionNotation: diagrams[0].connectionNotation,
        tables: definition.tables,
        views: definition.views ?? [],
        routines: definition.routines ?? [],
        triggers: definition.triggers ?? [],
        events: definition.events ?? [],
        sequences: definition.sequences ?? [],
        ...(referenced.length === 0 ? {} : { referencedSchemas: referenced }),
        diagrams,
    };
};

/**
 * The document a diagram is saved as (`msm.edit_schema_diagram`'s `set`). The
 * pictures stay out: msm keeps the stored picture of an image figure sent
 * without one, by its id, so megabytes do not travel with every move.
 *
 * @param diagram The diagram.
 * @param model The model, for the notations.
 *
 * @returns The `msm-diagram/1` document.
 */
export const diagramDocument = (
    diagram: IModelDiagram,
    model: Pick<ISchemaModel, "figureNotation" | "connectionNotation">,
): IDiagramDocument => {
    return {
        ...diagram,
        format: DIAGRAM_FORMAT,
        ...(model.figureNotation === undefined
            ? {} : { figureNotation: model.figureNotation }),
        ...(model.connectionNotation === undefined
            ? {} : { connectionNotation: model.connectionNotation }),
        figures: withoutPictures(diagram.figures),
    };
};
