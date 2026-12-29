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

import type { IToolCaller } from "./mariaDbApi.js";
import {
    decodeList,
    decodeMember,
    decodeObject,
    decodeScalar,
    decodeVoid,
    McpToolError,
} from "./protocol.js";
import {
    DIFF_KINDS,
    type DiffKind,
    type DiffObjects,
    type IDiagramDocument,
    type IDiagramRow,
    type IDiffReport,
    type IReferencedSchema,
} from "../modeler/modelFormat.js";
import type {
    IOnlineAlterOptions,
    IOnlineAlterSetting,
} from "../tableEditor/onlineAlter.js";
import type { ITaskStarted } from "./taskApi.js";
import {
    CONNECTION_COLORS, type ConnectionColor, type ObjectType,
} from "./types.js";

/** One copyright notice of a schema project. */
export interface IMsmCopyright {
    holder: string;
    yearOfCreation?: string;
    yearOfLastUpdate?: string;
    /** Whether its year follows the current one. */
    tracksUpdates?: boolean;
}

/**
 * What `msm.get_project` answers with: the project's
 * `msm.project.json` and what its files say about its versions.
 */
export interface IMsmProjectInfo {
    schemaName: string;
    /** The name its files are named after. */
    schemaFileName?: string;
    copyrightHolder?: string;
    copyrights?: IMsmCopyright[];
    license?: string;
    customLicense?: string;
    yearOfCreation?: string;
    schemaDependencies?: unknown[];
    /**
     * Whether a deploy checks first that the server has what the version
     * references in other schemas; false where the project has no setting.
     */
    checkReferences?: boolean;
    /**
     * Whether a deploy checks first that an upgraded schema has not drifted
     * from the version the server is on; false where the project has no
     * setting.
     */
    checkDrift?: boolean;
    /** The version `development/<schema>_next.sql` is for. */
    currentDevelopmentVersion: string;
    /** "1.0.0", or null before the first release. */
    lastReleasedVersion: string | null;
    /** `development/<schema>_next.sql`. */
    schemaDevelopmentFilePath: string;
    /** The versions released, "1.0.0", oldest first. */
    releasedVersions: string[];
    /** The versions a deployment script was generated for, oldest first. */
    deploymentScriptVersions: string[];
    /** Released versions with no deployment script, which deploys refuse. */
    missingDeploymentScripts: string[];
    /** Deployment scripts of no release, which deploys refuse. */
    unreleasedDeploymentScripts: string[];
    /**
     * What `mariadb-lsp edit --ops` answers for the binary msm edits the
     * project with; left out by an msm that does not say, null where it
     * has no binary. `column_moves`: Save keeps moves; `fold_migration`:
     * a release folds the pending update script's statements.
     */
    lspEditOps?: Record<string, unknown> | null;
}

/** What `msm.create_project` is asked to make. */
export interface IMsmCreateOptions {
    schemaName: string;
    /** The folder the project folder is made in. */
    targetPath: string;
    copyrightHolder?: string;
    /** One of {@link MSM_LICENSES}. */
    license?: string;
    overwriteExisting?: boolean;
    allowSpecialChars?: boolean;
    /** Make `targetPath` where it does not exist yet. */
    enforceTargetPath?: boolean;
    /** The copyright's first year, `2024`; left out, the current one. */
    yearOfCreation?: string;
    /**
     * Whether LLMs may work on it through an MCP server without `--gui`;
     * left out, they may not.
     */
    mcpAccess?: boolean;
    /** The folder of the MSM Projects list to file it in; `/` if left out. */
    folder?: string;
    /** Its caption in the list. */
    caption?: string;
    /** Its color in the list. */
    color?: ConnectionColor;
}

/**
 * The kinds an import is told which to take of: not triggers, which come
 * with their table.
 */
export const IMPORTED_KINDS = ["tables", "sequences", "views", "procedures",
    "functions", "events"] as const;

export type ImportedKind = typeof IMPORTED_KINDS[number];

/** An object of a live schema, as the listing has it. */
export interface IMsmLiveObject {
    name: string;
    /** A table's or a view's. */
    comment?: string;
    /** A table's, which come with it. */
    triggers?: string[];
    /** A view's sources, see {@link IMsmViewRead}. */
    reads?: IMsmViewRead[] | null;
}

/**
 * An object of the schema a view reads, or calls: a table, a view, a
 * sequence or a stored function, by the listing's key for its kind.
 */
export interface IMsmViewRead {
    kind: ImportedKind;
    name: string;
}

/**
 * A schema on a server, as a dry run of `msm.import_schema`
 * lists what it can take of it; each list sorted by name.
 */
export interface IMsmLiveSchema {
    schema: string;
    tables: Array<{ name: string; comment: string; triggers: string[] }>;
    /**
     * Each view's `reads`: what of the schema it reads, sorted; null
     * where msm could not read its definition (no SHOW VIEW), left out
     * by an msm before mariadb-shell-plugins #104.
     */
    views: Array<{ name: string; comment: string;
        reads?: IMsmViewRead[] | null; }>;
    procedures: Array<{ name: string }>;
    functions: Array<{ name: string }>;
    triggers: Array<{ name: string; table: string }>;
    events: Array<{ name: string }>;
    sequences: Array<{ name: string }>;
    /** The version msm deployed of it, "1.0.0", or null for none. */
    schema_version: string | null;
    /** msm's own objects (its version view, `msm_*` routines), never taken. */
    left_out: string[];
}

/**
 * @param live A schema, as msm lists it.
 * @param kind A kind an import is told about.
 *
 * @returns Its objects of that kind.
 */
export const liveObjectsOf = (
    live: IMsmLiveSchema,
    kind: ImportedKind,
): readonly IMsmLiveObject[] => {
    return live[kind];
};

/** The names of each kind to import. The tables bring their triggers. */
export type MsmLiveObjects = Record<ImportedKind, string[]>;

/** What `msm.import_schema` is told of a live schema: a new project's, and the source. */
export interface IMsmImportOptions extends Omit<IMsmCreateOptions,
    "schemaName" | "allowSpecialChars"> {
    /** The session `db.connect` opened. */
    connectionId: string;
    /** The schema on the server; the project gets its name. */
    schema: string;
    /** Left out, every object, those made meanwhile too. */
    objects?: MsmLiveObjects;
}

/** What an `import_live_schema` task ends with. */
export interface IMsmImportResult {
    project_path: string;
    schema: string;
    tables: number;
    sequences: number;
    views: number;
    routines: number;
    triggers: number;
    events: number;
    schema_version: string | null;
    /**
     * What was left out, and why: a foreign key, an unreadable view; none
     * where it is not there.
     */
    warnings?: string[];
    files: string[];
}

/**
 * A project of the MSM Projects list, as `msm.get_project` reports it.
 * The list is the server's, kept in the msm plugin's data folder.
 */
export interface IMsmListedProject {
    /** The `<schema>.msm.project` folder, absolute. */
    projectPath: string;
    /** The folder of the list it is filed in: `/` or `/Shop/Production`. */
    folder: string;
    /** "" for none. */
    caption: string;
    /** Undefined for none, or one the extension does not know. */
    color?: ConnectionColor;
    /** Whether LLMs may work on it through a server without `--gui`. */
    mcpAccess: boolean;
    /** What its `msm.project.json` says; undefined where it cannot be read. */
    schemaName?: string;
    /** Whether the folder is still a project: a moved one stays listed. */
    exists: boolean;
    /** Its development version; undefined where it cannot be read. */
    developmentVersion?: string;
    /**
     * The last version it released; undefined where it has none, or the
     * shell does not say (read as none).
     */
    lastReleasedVersion?: string;
}

/** Why msm will not rename a project's schema. */
export type SchemaRenameRefusal = "released" | "invalid-name" | "same-name"
    | "folder-exists" | "lsp-missing" | "restricted";

/**
 * What `msm.rename_schema` answers, the same for a dry run (what it would
 * do) and a rename (what it did).
 */
export interface IMsmSchemaRename {
    allowed: boolean;
    /** Why not, where not allowed. */
    reason?: SchemaRenameRefusal | string;
    /** msm's words for it. */
    message?: string;
    /** Where the project is, or will be: its folder may move. */
    projectPath: string;
    previousProjectPath: string;
    /** The files written, or that would be, under the new folder. */
    files: string[];
    /**
     * The statements that move deployed databases to the new name: none
     * while only unreleased projects can be renamed.
     */
    migration: string[];
    /** What msm leaves to the user: dependents, dynamic SQL, dev servers. */
    warnings: string[];
    /**
     * The projects linking to this one (a linked entry of their
     * `schemaDependencies`) that follow the rename, in development only,
     * or would: their link, their SQL's qualifiers, diagrams and snapshot.
     * Empty from a shell whose msm predates mariadb-shell-plugins #209.
     */
    dependents: IMsmRenameDependent[];
}

/** A project that follows another's schema rename. */
export interface IMsmRenameDependent {
    projectPath: string;
    /** Its files written, or that would be. */
    files: string[];
    /** What is left to the user there, or why it did not follow. */
    warnings: string[];
}

/**
 * How a project is filed and shown in the list. Each field is sent only
 * when set; "" clears a caption or a color.
 */
export interface IMsmProjectDetails {
    folder?: string;
    caption?: string;
    color?: ConnectionColor | "";
    mcpAccess?: boolean;
}

/** What the action `prepare` of `msm.run_release_action` is asked to do. */
export interface IMsmReleaseOptions {
    projectPath: string;
    version: string;
    nextVersion: string;
    allowToStayOnSameVersion?: boolean;
    overwriteExisting?: boolean;
}

/** What its action `generate_script` is asked to do. */
export interface IMsmDeploymentScriptOptions {
    projectPath: string;
    version: string;
    overwriteExisting?: boolean;
}

/** What `msm.deploy_schema` is asked to do. */
export interface IMsmDeployOptions {
    projectPath: string;
    /** A connection opened with `db.connect`. */
    connectionId: string;
    /** The newest one a deployment script exists for, left out. */
    version?: string;
    /** Dump an existing schema first, to restore it should the update fail. */
    backup?: boolean;
    /** The project's `backups` folder, left out. */
    backupDirectory?: string;
    /**
     * Check first that the server has the other schemas' tables, views and
     * columns the version's foreign keys and views name, and refuse the
     * deploy where one is missing; left out, the project's
     * `checkReferences` setting decides.
     */
    checkReferences?: boolean;
    /**
     * Compare the schema on the server with the deployed version after
     * the deployment; left out, msm does (a shell before the option
     * does not).
     */
    verify?: boolean;
    /**
     * Before an upgrade, refuse it where the schema on the server was
     * changed since its version was deployed, or that version's release
     * file since; left out, the project's `checkDrift` setting decides.
     * A first deployment is never checked.
     */
    checkDrift?: boolean;
}

/**
 * What `msm.deploy_schema` found comparing the schema on the server with
 * the version it deployed: a report only, the deployment stands either
 * way.
 */
export interface IMsmDeployVerification {
    /** The same, different, or the comparison failed. */
    status: "verified" | "differs" | "failed";
    /** The version deployed, compared with. */
    version: string;
    /** For `differs`: the objects that differ. */
    objects?: Array<{ kind: DiffKind; name: string }>;
}

/** What `msm.deploy_schema` answers with. */
export interface IMsmDeployResult {
    /** What the server says was done, the verification's sentence too. */
    message: string;
    /**
     * Left out where the version was deployed already, where it was not
     * asked for, and by a shell before it.
     */
    verification?: IMsmDeployVerification;
}

const VERIFICATION_STATUSES: ReadonlySet<string> = new Set(["verified",
    "differs", "failed"]);

/**
 * @param value What `msm.deploy_schema`'s structured answer has as its
 *              `verification`.
 *
 * @returns It, where it is one, with the objects of the kinds known.
 */
export const deployVerificationOf = (
    value: unknown,
): IMsmDeployVerification | undefined => {
    if (typeof value !== "object" || value === null) {
        return undefined;
    }
    const given = value as Record<string, unknown>;
    if (typeof given.status !== "string"
        || !VERIFICATION_STATUSES.has(given.status)
        || typeof given.version !== "string") {
        return undefined;
    }
    const objects = Array.isArray(given.objects)
        ? given.objects.filter((object): object is {
            kind: DiffKind; name: string;
        } => {
            const entry = object as Record<string, unknown> | null;

            return typeof entry === "object" && entry !== null
                && typeof entry.kind === "string"
                && (DIFF_KINDS as readonly string[]).includes(entry.kind)
                && typeof entry.name === "string";
        })
        : undefined;

    return {
        status: given.status as IMsmDeployVerification["status"],
        version: given.version,
        ...objects === undefined ? {} : { objects },
    };
};

/**
 * The licenses a project can be created with: the templates
 * `msm_plugin/templates/license` ships. The MCP server has no tool listing
 * them, so they are named here, and a template added there is to be added
 * here too.
 */
export const MSM_LICENSES = ["None", "BSD", "GPL-2.0", "MIT"] as const;

/**
 * How long a deployment may take: it runs a whole script on the server,
 * and may dump the schema first.
 */
export const MSM_DEPLOY_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * How long writing a REST client SDK may take: as long as the live dump's
 * `MRS_TOOL_TIMEOUT_MS`, since it writes as many files. Not imported from
 * there: this module is shared with the webviews, and that one is Node's.
 */
export const MSM_SDK_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * An entry of msm.project.json's `schemaDependencies`: a schema name, a
 * stored reference; or `{schema, project}`, a linked project's folder
 * relative to the project.
 */
export type MsmSchemaDependency = string | { schema: string; project: string };

/**
 * The settings of msm.project.json that `msm.set_project_settings`
 * writes; only those given change.
 */
export interface IMsmProjectSettings {
    /** Every holder, the first one the project's main one. */
    copyrights?: IMsmCopyright[];
    /** A template's name, or CUSTOM with `customLicense` in one call. */
    license?: string;
    /** The text of a CUSTOM license; null drops it, for a template. */
    customLicense?: string | null;
    /** The whole setting, the tables' entries too; null for msm's. */
    onlineAlter?: IOnlineAlterSetting | null;
    /** The whole list of referenced schemas. */
    schemaDependencies?: MsmSchemaDependency[];
    /** Whether msm.deploy_schema checks the referenced schemas by default. */
    checkReferences?: boolean;
    /**
     * Whether msm.deploy_schema checks an upgrade for drift by default;
     * null removes the setting (off, msm's default). A shell before
     * `check_drift` refuses it as an unknown setting.
     */
    checkDrift?: boolean | null;
}

/**
 * A referenced schema a settings change takes away (or keeps, linked
 * now, where it was a stored reference), as msm.set_project_settings'
 * preview says it: what goes with it.
 */
export interface IMsmRemovedSchema {
    schema: string;
    origin: "file" | "project";
    /** A linked project's folder, as stored. */
    project?: string;
    /** The stored reference's file the change deletes, where there is one. */
    file?: string;
    /** The diagrams that lose figures: their labels, and the lines lost. */
    diagrams: Array<{ name: string; figures: string[]; connections: number }>;
    /** The project's own foreign keys into the schema. */
    foreign_keys: Array<{ table: string; name: string;
        references: { schema: string; table: string } }>;
    /** The project's own views reading the schema. */
    views: Array<{ name: string }>;
}

/**
 * The kinds of schema object an MSM extension works on, as `objects`
 * names them (plural) and `object.kind` names one (singular): msm's
 * kinds, as its compare names them too.
 */
export type MsmExtensionKind = DiffKind;

/** The one object an extension with `object` works on. */
export interface IMsmExtensionObject {
    kind: string;
    name: string;
    /** A trigger's table. */
    table?: string;
}

/** A value an extension asks for: a field of the MSM Extension wizard. */
export interface IMsmExtensionParameter {
    name: string;
    /** `string`, `integer`, `boolean`, `number`, `object`, `array`, `any`. */
    type: string;
    /** No default in the signature: msm refuses a missing or null value. */
    required: boolean;
    default?: unknown;
    description?: string;
    caption?: string;
    /** The values to choose from, if any. */
    choices?: unknown[] | null;
    /**
     * How the value is entered: `directory`, a folder path, with a picker
     * (a relative one is the project folder's); null, as its type says.
     * A value this side does not know reads as null.
     */
    input?: "directory" | null;
}

/**
 * An installed MSM extension, as msm.list_extensions describes it for a
 * project: a shell plugin function declared with `msm=`.
 */
export interface IMsmExtension {
    /** Its id: the function's fully qualified name. */
    extension: string;
    caption: string;
    description: string;
    /** A codicon name. */
    icon?: string;
    /**
     * Where it is offered: `project`, `schema`, an object kind or
     * `diagram`.
     */
    targets: string[];
    /** It works on a selection of objects of these kinds. */
    objects: { kinds: MsmExtensionKind[]; default: "all" | "none" } | null;
    /** It works on one object of these kinds (singular). */
    object: { kinds: string[] } | null;
    /**
     * It works on a diagram (and the figures selected in it): offered on
     * the target `diagram`.
     */
    diagram: Record<string, never> | null;
    parameters: IMsmExtensionParameter[];
    /** What its last successful run on the project was given. */
    last_run: {
        objects: Partial<Record<MsmExtensionKind, string[]>> | null;
        object: IMsmExtensionObject | null;
        /** The diagram's name only, never its figures. */
        diagram: { name: string } | null;
        options: Record<string, unknown>;
    } | null;
    /** The development script changed since that run. */
    stale: boolean;
}

/** The diagram an extension with `diagram` is run on. */
export interface IMsmExtensionDiagram {
    name: string;
    /** The ids of the figures selected in it; none where none is. */
    figures: string[];
}

/**
 * What an extension is run on: a selection, or one object; and the
 * diagram, for one with `diagram` opened on a diagram.
 */
export interface IMsmExtensionSelection {
    objects?: Partial<Record<MsmExtensionKind, string[]>>;
    object?: IMsmExtensionObject;
    diagram?: IMsmExtensionDiagram;
}

/** What msm.list_extensions answers. */
export interface IMsmExtensionList {
    extensions: IMsmExtension[];
    /** The definitions msm would not offer, and why. */
    problems: string[];
}

/** What msm.run_extension answers. */
export interface IMsmExtensionRun {
    extension: string;
    message: string;
    /** The files written, absolute. */
    files: string[];
    warnings: string[];
    /** The diagrams it changed, by name. */
    diagrams: string[];
}

/** What msm.set_project_settings with `preview` says a change would do. */
export interface IMsmSettingsPreview {
    removed_schemas: IMsmRemovedSchema[];
    /**
     * Where the lists may be incomplete (no snapshot, or a stale one), and
     * the diagrams whose figures of a schema read from a new source follow
     * its objects; neither where the change only adds schemas.
     */
    warnings: string[];
}

/**
 * msm.set_project_settings takes the `onlineAlter` setting only as a
 * whole, so a writer of one part reads it just before: what another
 * writer changed since is kept.
 *
 * @param api The msm API.
 * @param projectPath The project folder.
 * @param change Changes the part: `withTable` or `withGeneral`.
 *
 * @returns The whole setting to write; null where nothing is left, so
 *          msm.project.json goes back to msm's defaults.
 */
export const changedOnlineAlter = async (
    api: IMsmApi,
    projectPath: string,
    change: (setting: IOnlineAlterSetting) => IOnlineAlterSetting,
): Promise<IOnlineAlterSetting | null> => {
    const changed = change(
        (await api.getOnlineAlterSettings(projectPath)).setting);

    return Object.keys(changed).length === 0 ? null : changed;
};

/** What `msm.edit_schema_diagram`'s `layout` did. */
export interface IMsmDiagramLayout {
    name: string;
    /** The figures laid out, by what they show. */
    placed: string[];
    connections_added: number;
    files: string[];
}

/** A project's online ALTER TABLE setting, as msm gives it for a table. */
export interface IMsmOnlineAlterSettings {
    /** The values where nothing is set. */
    defaults: Required<IOnlineAlterOptions>;
    /** msm.project.json's `onlineAlter`, normalized. */
    setting: IOnlineAlterSetting;
    table?: string | null;
    /** Whether it is on for the table. */
    enabled?: boolean;
}

/**
 * @param answer What `msm.edit_schema_diagram` answered.
 *
 * @returns The files it says it wrote; none where it names none.
 */
const filesOf = (answer: { files?: unknown } | null): string[] => {
    return Array.isArray(answer?.files) ? answer.files as string[] : [];
};

/** A diagram of a project, as `msm.get_schema_diagrams` counts it. */
export interface IMsmDiagramSummary {
    name: string;
    figures: number;
    connections: number;
    /** Its hash as msm stores it; left out by a shell before hashes. */
    hash?: string;
}

/** What `msm.get_schema_diagrams` says of a project's diagrams. */
export interface IMsmDiagramListing {
    /**
     * The snapshot's table count, whether it was made from the
     * development script as it is now, and its `source_hash` (left out by
     * a shell before diagram hashes); undefined without a snapshot.
     */
    schemaDefinition?: { tables: number; current: boolean;
        source_hash?: string;
        /**
         * The schemas the project references (msm.project.json's
         * `schemaDependencies`), as the snapshot has them; left out for a
         * project with none, and by a shell before referenced schemas
         * (mariadb-shell-plugins #196).
         */
        referenced_schemas?: IMsmReferencedSummary[] };
    diagrams: IMsmDiagramSummary[];
}

/**
 * What `msm.get_schema_diagrams` says of a schema a project references:
 * its snapshot entry's name, origin, linked project and error, its table
 * count, and whether the entry is its file's or linked project's now.
 */
export type IMsmReferencedSummary =
    Pick<IReferencedSchema, "name" | "origin" | "project" | "error">
    & { tables: number; current: boolean };

/** What `msm.import_schema` stored as a reference. */
export interface IMsmReferenceImported {
    /** The schema, as the dependency names it. */
    schema: string;
    /** The reference's file. */
    file: string;
    /** Whether the schema was added to `schemaDependencies`. */
    dependencyAdded: boolean;
    tables: number;
    sequences: number;
    views: number;
    /** The files written. */
    files: string[];
    /** Foreign keys left out, objects the server lacks, hand edits gone. */
    warnings: string[];
}

/** What `msm.edit_schema_diagram`'s `set` answers. */
export interface IMsmDiagramSet {
    /** The files written. */
    files: string[];
    /**
     * The diagram's hash as stored now, which the next save is made
     * against; left out by a shell before diagram hashes.
     */
    hash?: string;
}

/**
 * One schema edit of `msm.edit_schema`: an `op` and its members, as the
 * language server's edit format has them (lsp-server
 * `docs/edit-format.md`): `rename_table` (table, new_name),
 * `rename_column` (table, column, new_name), ...
 */
export interface IMsmSchemaEdit {
    op: string;
    [member: string]: unknown;
}

/**
 * The kinds of schema object msm adds from a SQL template
 * (`msm.set_schema_statements`); a table is made with the table editor.
 */
export const MSM_OBJECT_KINDS = ["view", "procedure", "function", "trigger",
    "event", "sequence"] as const;

export type MsmObjectKind = typeof MSM_OBJECT_KINDS[number];

/** What `msm.get_object_templates` answers with. */
export interface IMsmObjectTemplates {
    /**
     * Each kind's default: a plain CREATE statement with string.Template
     * placeholders (`${name}`, a trigger's `${table}`).
     */
    templates: Record<MsmObjectKind, string>;
    /** The placeholders each kind's template may use. */
    placeholders: Record<MsmObjectKind, string[]>;
}

/** A place in a text, as VS Code counts: from 0, columns in UTF-16 units. */
export interface ITextPlace {
    line: number;
    column: number;
}

/** What `msm.get_object_script` is asked for. */
export interface IObjectScriptRequest {
    kind: MsmObjectKind;
    schema: string;
    name: string;
    /**
     * A routine's language, one msm has a template in; SQL where left
     * out.
     */
    language?: string;
    /** A trigger's table. */
    table?: string;
    /** The SELECT a view is of. */
    query?: string;
    /** The user's own template, filled in place of msm's. */
    template?: string;
}

/** What `msm.get_object_script` answers with: a script to run. */
export interface IObjectScript {
    sql: string;
    /** Where the cursor goes. */
    cursor: ITextPlace;
    /** Where the selection from the cursor ends: the cursor's for none. */
    selectionEnd: ITextPlace;
}

/** What `msm.get_object_script_templates` answers with. */
export interface IObjectScriptTemplates {
    /** msm's script templates, by kind and then language. */
    templates: Record<MsmObjectKind, Partial<Record<string, string>>>;
    /** The placeholders each kind's template may use. */
    placeholders: Record<MsmObjectKind, string[]>;
}

/**
 * What a statement of `msm.set_schema_statements` must create, checked by
 * msm before anything is written.
 */
export interface IMsmExpectedObject {
    kind: ObjectType;
    name: string;
    /** A trigger's table. */
    table?: string;
}

/** What `msm.edit_schema` answers with. */
export interface IMsmSchemaEditResult {
    /** The diagrams view afterwards, the new snapshot first. */
    rows: IDiagramRow[];
    files: string[];
    /** The statements kept for the next release's update script. */
    migration: string[];
    migrationFile?: string;
    /** What the edits could not change themselves, for a person. */
    notes: Array<{ kind?: string; message: string }>;
}

/**
 * A REST service, schema or object of a project's MSM Section 180, by its
 * paths as the section writes them (a service with its developers,
 * `mike,anna@/svc`).
 */
export interface IMsmRestItem {
    kind: "service" | "schema" | "object";
    service: string;
    /** A schema's or an object's. */
    schema?: string;
    /** An object's. */
    object?: string;
}

/** What `msm.set_schema_statements` did with a CREATE. */
export interface IMsmStatementCreated {
    action: "added" | "replaced" | "unchanged";
    /**
     * A schema object's kind; a REST item's `service`, `schema` or the
     * object's type (`view`, `procedure`, `function`).
     */
    kind: string;
    /** A schema object's name, and whether the CREATE changed it. */
    name?: string;
    changed?: boolean;
    /** A REST item's paths. */
    service?: string;
    schema?: string;
    object?: string;
    /** Where it went, 1-based, and whether it replaced one. */
    file: string;
    line: number;
    replaced: boolean;
}

/** What `msm.set_schema_statements` did with a DROP. */
export interface IMsmStatementDropped {
    action: "dropped" | "skipped";
    /** A schema object's kind; a REST item's `service`, `schema`, `object`. */
    kind: string;
    /** The schema objects dropped, and those an IF EXISTS skipped. */
    names?: string[];
    skipped?: string[];
    /** A REST item's paths. */
    service?: string;
    schema?: string;
    object?: string;
}

/** What `msm.set_schema_statements` did with one statement, in order. */
export type IMsmStatementSet = IMsmStatementCreated | IMsmStatementDropped;

/**
 * @param statement What msm did with a statement.
 *
 * @returns Whether it was a CREATE, which says where it went.
 */
export const isCreated = (
    statement: IMsmStatementSet,
): statement is IMsmStatementCreated => {
    return statement.action !== "dropped" && statement.action !== "skipped";
};

/** What `msm.set_schema_statements` answers with. */
export interface IMsmStatementsSet extends IMsmSchemaEditResult {
    /** What each statement did, in order. */
    statements: IMsmStatementSet[];
    /** Where each REST statement a DROP removed stood, 1-based. */
    removed: Array<{ file: string; line: number }>;
}

/** What `msm.set_schema_statements` is told besides its statements. */
export interface IMsmStatementsOptions {
    /**
     * What each statement must create, or null: given only for a CREATE
     * of a schema object; a mismatch is refused before anything is
     * written.
     */
    expect?: Array<IMsmExpectedObject | null>;
    /**
     * The REST object the one REST object CREATE stands in for (one
     * renamed in its dialog).
     */
    replaces?: IMsmRestItem;
}

/**
 * What `msm.dump_rest_sdk` writes, by the keys `rest.dump_sdk_service_files`
 * takes; none at all regenerates the folder from the options it keeps.
 */
export interface IMsmRestSdkOptions {
    service_url?: string;
    sdk_language?: string;
    add_app_base_class?: string;
    header?: string;
}

/** What of `msm.dump_rest_sdk`'s answer is shown. */
export interface IMsmRestSdkDumped {
    /** The files written. */
    files: string[];
    /**
     * What the project's definition could not give as a server's metadata
     * would: a field whose type fell back to its `@DATATYPE` or `text`.
     */
    warnings: string[];
}

/**
 * An msm tool answered in an older shape than the one this extension reads:
 * the MariaDB Shell is too old, though the tool is there.
 */
export class OutdatedMsmError extends Error {
    /**
     * @param tool The tool.
     * @param missing What its answer lacks, `released versions`.
     */
    public constructor(tool: string, missing: string) {
        super(`This MariaDB Shell's ${tool} lists no ${missing}. Update the `
            + "MariaDB Shell.");
        this.name = "OutdatedMsmError";
    }
}

/**
 * @param error Why a call of an msm tool failed.
 * @param tool The tool, `msm.dump_rest_sdk`.
 *
 * @returns Whether the MariaDB Shell has no such tool yet: it answers
 *          `Unknown tool: <name>`, the name with the server's tool-name
 *          separator (`.` by default, `_` with `--toolNameSeparator=_`).
 */
export const isUnknownTool = (error: unknown, tool: string): boolean => {
    const name = tool.replace(/^msm\./u, "");

    return error instanceof McpToolError
        && error.message.includes("Unknown tool: msm")
        && (error.message.includes(`msm.${name}`)
            || error.message.includes(`msm_${name}`));
};

/** What `msm.compare_schema` compares: two sides of a schema. */
export interface IMsmCompareOptions {
    /**
     * What the schema should be: `deployed` (the catalog the deployment
     * left on the server), `development`, a release `x.y.z`, `release` (the
     * one the server says it has) or `previous` (the last before the
     * development version).
     */
    expected: string;
    /** What it is: `live` (the server), `development` or a release. */
    actual: string;
    /** The session `db.connect` opened, where a side is on a server. */
    connectionId?: string;
    /** The schema on the server. */
    schema?: string;
    /** The project, where a side is one of its versions. */
    projectPath?: string;
    /** Only these objects, on both sides; the answer is then partial. */
    objects?: DiffObjects;
    /**
     * A schema the project references (a name of its
     * `schemaDependencies`), compared in place of its own: development
     * against live only.
     */
    reference?: string;
}

/** The `msm.*` tools, as typed calls. */
export interface IMsmApi {
    createProject(options: IMsmCreateOptions): Promise<string>;
    listProjects(): Promise<IMsmListedProject[]>;
    addProject(projectPath: string,
        details?: IMsmProjectDetails): Promise<IMsmListedProject>;
    updateProject(projectPath: string,
        details: IMsmProjectDetails): Promise<IMsmListedProject>;
    removeProject(projectPath: string): Promise<string>;
    setDevelopmentVersion(projectPath: string, version: string): Promise<void>;
    projectInformation(projectPath: string): Promise<IMsmProjectInfo>;
    prepareRelease(options: IMsmReleaseOptions): Promise<string[]>;
    generateDeploymentScript(
        options: IMsmDeploymentScriptOptions): Promise<string>;
    deploySchema(options: IMsmDeployOptions): Promise<IMsmDeployResult>;
    /** Whether msm.deploy_schema takes `verify`. */
    canVerifyDeployment(): Promise<boolean>;
    /** Whether msm.deploy_schema takes `check_drift`. */
    canCheckDrift(): Promise<boolean>;
    listSchemaDiagrams(projectPath: string): Promise<IMsmDiagramListing>;
    getSchemaDiagrams(projectPath: string,
        diagram?: string): Promise<IDiagramRow[]>;
    getSchemaDiagramImage(projectPath: string, diagram: string,
        figureId: string): Promise<string>;
    setSchemaDiagram(projectPath: string, document: IDiagramDocument,
        baseHash?: string): Promise<IMsmDiagramSet>;
    createEmptySchemaDiagram(projectPath: string, name: string,
        settings?: Record<string, unknown>): Promise<void>;
    setSchemaDiagramSettings(projectPath: string, name: string,
        edit: Record<string, unknown>): Promise<string[]>;
    checkDiagramSetup(): Promise<void>;
    removeSchemaDiagram(projectPath: string, name: string): Promise<string[]>;
    getOnlineAlterSettings(projectPath: string,
        table?: string): Promise<IMsmOnlineAlterSettings>;
    setProjectSettings(projectPath: string,
        settings: IMsmProjectSettings): Promise<string[]>;
    listExtensions(projectPath: string): Promise<IMsmExtensionList>;
    runExtension(extension: string, projectPath: string,
        selection: IMsmExtensionSelection,
        options: Record<string, unknown>): Promise<IMsmExtensionRun>;
    previewProjectSettings(projectPath: string,
        settings: IMsmProjectSettings): Promise<IMsmSettingsPreview>;
    canPreviewProjectSettings(): Promise<boolean>;
    onlineAlterDefaults(): Promise<Required<IOnlineAlterOptions>>;
    onlineAlterTable(connectionId: string, schema: string, table: string,
        spec: string, options: IOnlineAlterOptions): Promise<ITaskStarted>;
    listLiveSchemaObjects(connectionId: string,
        schema: string): Promise<IMsmLiveSchema>;
    compareSchema(options: IMsmCompareOptions): Promise<IDiffReport>;
    importLiveSchema(options: IMsmImportOptions): Promise<ITaskStarted>;
    layoutSchemaDiagram(projectPath: string,
        name: string): Promise<IMsmDiagramLayout>;
    renameSchemaDiagram(projectPath: string, name: string,
        newName: string): Promise<string[]>;
    renameSchema(projectPath: string, newName: string | undefined,
        dryRun: boolean): Promise<IMsmSchemaRename>;
    updateSchemaDefinition(projectPath: string): Promise<void>;
    updateReferencedSchemas(projectPath: string): Promise<string[]>;
    /**
     * @param schema A stored reference's schema, whose file the edits
     *               change; left out, the project's own.
     */
    editSchema(projectPath: string, edits: IMsmSchemaEdit[],
        baseHash: string, schema?: string): Promise<IMsmSchemaEditResult>;
    /**
     * Stores another schema's tables, sequences and views in a project's
     * reference file, from a server: the objects the file holds, or every
     * table and sequence of a new reference.
     */
    importSchemaReference(connectionId: string, projectPath: string,
        schema: string): Promise<IMsmReferenceImported>;
    getObjectTemplates(): Promise<IMsmObjectTemplates>;
    getObjectScript(request: IObjectScriptRequest): Promise<IObjectScript>;
    getObjectScriptTemplates(): Promise<IObjectScriptTemplates>;
    setSchemaStatements(projectPath: string, statements: string[],
        baseHash: string,
        options?: IMsmStatementsOptions): Promise<IMsmStatementsSet>;
    dumpRestSdk(projectPath: string, service: string, directory: string,
        options: IMsmRestSdkOptions): Promise<IMsmRestSdkDumped>;
}

/** `msm.edit_schema`'s answer, by the server's names. */
interface IEditResultOnTheWire {
    rows?: IDiagramRow[];
    files?: string[];
    migration?: string[];
    migration_file?: string | null;
    notes?: Array<{ kind?: string; message: string }>;
    /** msm.set_schema_statements' notes of its REST statements. */
    rest_notes?: string[];
}

/**
 * @param result What msm.edit_schema, or msm.set_schema_statements, said.
 *
 * @returns It as the extension reads it, every list there.
 */
const editResultOf = (result: IEditResultOnTheWire): IMsmSchemaEditResult => {
    return {
        rows: result.rows ?? [],
        files: result.files ?? [],
        migration: result.migration ?? [],
        ...(typeof result.migration_file === "string"
            ? { migrationFile: result.migration_file } : {}),
        notes: [...result.notes ?? [],
            ...(result.rest_notes ?? []).map((message) => {
                return { kind: "rest", message };
            })],
    };
};

/**
 * @param pairs A tool's arguments.
 *
 * @returns Them without those that were not given: undefined, or a flag
 *          that is off - the tool's own default.
 */
const given = (pairs: Record<string, unknown>): Record<string, unknown> => {
    return Object.fromEntries(Object.entries(pairs).filter(([, value]) => {
        return value !== undefined && value !== false;
    }));
};

/**
 * @param pairs A tool's arguments, a flag among them whose off is not the
 *              tool's default.
 *
 * @returns Them without those left undefined: off is sent.
 */
const defined = (
    pairs: Record<string, unknown>,
): Record<string, unknown> => {
    return Object.fromEntries(Object.entries(pairs).filter(([, value]) => {
        return value !== undefined;
    }));
};

/** A project as the server lists it, by its own names. */
interface IListedOnTheWire {
    project_path: string;
    folder?: string;
    caption?: string;
    color?: string;
    mcp_access?: boolean;
    schema_name?: string | null;
    exists?: boolean;
    development_version?: string | null;
    last_released_version?: string | null;
}

/**
 * @param listed A project as the server lists it.
 *
 * @returns It as the extension reads it: a color it does not know is
 *          dropped, and a server that predates `mcp_access` is read as
 *          giving access, as every project had then.
 */
const listedProject = (listed: IListedOnTheWire): IMsmListedProject => {
    const color = CONNECTION_COLORS.find((known) => {
        return known === listed.color;
    });

    return {
        projectPath: listed.project_path,
        folder: listed.folder === undefined || listed.folder === ""
            ? "/" : listed.folder,
        caption: listed.caption ?? "",
        ...(color === undefined ? {} : { color }),
        mcpAccess: listed.mcp_access ?? true,
        ...(typeof listed.schema_name === "string"
            ? { schemaName: listed.schema_name } : {}),
        exists: listed.exists ?? true,
        ...(typeof listed.development_version === "string"
            ? { developmentVersion: listed.development_version } : {}),
        // An older shell leaves it out: read as no release.
        ...(typeof listed.last_released_version === "string"
            ? { lastReleasedVersion: listed.last_released_version } : {}),
    };
};

/**
 * The arguments of msm.add_project and msm.update_project, which take the
 * same ones.
 *
 * @param projectPath The project folder.
 * @param details What to set.
 *
 * @returns The arguments, the details only those set.
 */
const projectDetailArgs = (
    projectPath: string,
    details: IMsmProjectDetails = {},
): Record<string, unknown> => {
    return defined({
        schema_project_path: projectPath,
        folder: details.folder,
        caption: details.caption,
        color: details.color,
        // Not `given`: an access of false has to be sent.
        mcp_access: details.mcpAccess,
    });
};

/**
 * @param options A new project's, of msm.create_project or
 *                msm.import_schema.
 *
 * @returns The arguments both tools take for it, by the server's names.
 */
const newProjectArgs = (
    options: Omit<IMsmCreateOptions, "schemaName" | "allowSpecialChars">,
): Record<string, unknown> => {
    return {
        target_path: options.targetPath,
        copyright_holder: options.copyrightHolder,
        license: options.license,
        overwrite_existing: options.overwriteExisting,
        enforce_target_path: options.enforceTargetPath,
        year_of_creation: options.yearOfCreation,
        mcp_access: options.mcpAccess,
        folder: options.folder,
        caption: options.caption,
        color: options.color,
    };
};

/**
 * @param action `msm.edit_schema_diagram`'s action.
 * @param projectPath The project folder.
 * @param rest The action's own arguments.
 *
 * @returns The tool's arguments.
 */
const diagramEdit = (
    action: string,
    projectPath: string,
    rest: Record<string, unknown>,
): Record<string, unknown> => {
    return { action, ...rest, schema_project_path: projectPath };
};

/**
 * The arguments each `msm.*` tool is called with, by the server's names:
 * what `MsmApi` sends, and what the Actions tab shows a call with.
 */
export const msmToolArgs = {
    project: (projectPath: string): Record<string, unknown> => {
        return { schema_project_path: projectPath };
    },
    createProject: (options: IMsmCreateOptions): Record<string, unknown> => {
        return given({
            schema_name: options.schemaName,
            allow_special_chars: options.allowSpecialChars,
            ...newProjectArgs(options),
        });
    },
    addProject: projectDetailArgs,
    updateProject: (
        projectPath: string,
        details: IMsmProjectDetails,
    ): Record<string, unknown> => {
        return projectDetailArgs(projectPath, details);
    },
    removeProject: (projectPath: string): Record<string, unknown> => {
        return { schema_project_path: projectPath };
    },
    setDevelopmentVersion: (
        projectPath: string,
        version: string,
    ): Record<string, unknown> => {
        return { action: "set_version", schema_project_path: projectPath,
            version };
    },
    prepareRelease: (options: IMsmReleaseOptions): Record<string, unknown> => {
        return given({
            action: "prepare",
            schema_project_path: options.projectPath,
            version: options.version,
            next_version: options.nextVersion,
            allow_to_stay_on_same_version: options.allowToStayOnSameVersion,
            overwrite_existing: options.overwriteExisting,
        });
    },
    generateDeploymentScript: (
        options: IMsmDeploymentScriptOptions,
    ): Record<string, unknown> => {
        return given({
            action: "generate_script",
            schema_project_path: options.projectPath,
            version: options.version,
            overwrite_existing: options.overwriteExisting,
        });
    },
    getSchemaDiagrams: (
        projectPath: string,
        diagram?: string,
    ): Record<string, unknown> => {
        // Without either, msm answers the summary, not the rows.
        return given({ all_rows: diagram === undefined, diagram,
            schema_project_path: projectPath });
    },
    getSchemaDiagramImage: (
        projectPath: string,
        diagram: string,
        figureId: string,
    ): Record<string, unknown> => {
        return {
            diagram,
            figure_id: figureId,
            schema_project_path: projectPath,
        };
    },
    setSchemaDiagram: (
        projectPath: string,
        document: IDiagramDocument,
        baseHash?: string,
    ): Record<string, unknown> => {
        // The name is the document's: msm refuses a `diagram` with it.
        return diagramEdit("set", projectPath, {
            document,
            ...(baseHash === undefined ? {} : { base_hash: baseHash }),
        });
    },
    createEmptySchemaDiagram: (
        projectPath: string,
        name: string,
        settings: Record<string, unknown> = {},
    ): Record<string, unknown> => {
        // No tables: msm's default is every one of the schema's.
        return diagramEdit("create", projectPath, { diagram: name, tables: [],
            ...settings });
    },
    setSchemaDiagramSettings: (
        projectPath: string,
        name: string,
        edit: Record<string, unknown>,
    ): Record<string, unknown> => {
        return diagramEdit("edit", projectPath, { diagram: name,
            edits: [edit] });
    },
    removeSchemaDiagram: (
        projectPath: string,
        name: string,
    ): Record<string, unknown> => {
        return diagramEdit("remove", projectPath, { diagram: name });
    },
    getOnlineAlterSettings: (
        projectPath: string,
        table?: string,
    ): Record<string, unknown> => {
        return {
            ...(table === undefined ? {} : { table }),
            schema_project_path: projectPath,
        };
    },
    setProjectSettings: (
        projectPath: string,
        settings: IMsmProjectSettings,
    ): Record<string, unknown> => {
        return { settings, schema_project_path: projectPath };
    },
    runExtension: (
        extension: string,
        projectPath: string,
        selection: IMsmExtensionSelection,
        options: Record<string, unknown>,
    ): Record<string, unknown> => {
        return { extension, schema_project_path: projectPath, ...selection,
            options };
    },
    onlineAlterTable: (
        connectionId: string,
        schema: string,
        table: string,
        spec: string,
        options: IOnlineAlterOptions,
    ): Record<string, unknown> => {
        return { connection_id: connectionId, schema, table, spec, options };
    },
    listLiveSchemaObjects: (
        connectionId: string,
        schema: string,
    ): Record<string, unknown> => {
        return { source: "live", dry_run: true, connection_id: connectionId,
            schema };
    },
    compareSchema: (options: IMsmCompareOptions): Record<string, unknown> => {
        return given({
            expected: options.expected,
            actual: options.actual,
            connection_id: options.connectionId,
            schema: options.schema,
            schema_project_path: options.projectPath,
            reference: options.reference,
            objects: options.objects,
        });
    },
    importLiveSchema: (options: IMsmImportOptions): Record<string, unknown> => {
        return given({
            source: "live",
            connection_id: options.connectionId,
            schema: options.schema,
            objects: options.objects,
            ...newProjectArgs(options),
        });
    },
    importSchemaReference: (
        connectionId: string,
        projectPath: string,
        schema: string,
    ): Record<string, unknown> => {
        // No objects: msm's default, the reference's own or a new one's.
        return { source: "reference", connection_id: connectionId, schema,
            schema_project_path: projectPath };
    },
    layoutSchemaDiagram: (
        projectPath: string,
        name: string,
    ): Record<string, unknown> => {
        // Every figure laid out again, not only the unplaced.
        return diagramEdit("layout", projectPath,
            { diagram: name, keep_placed: false });
    },
    renameSchemaDiagram: (
        projectPath: string,
        name: string,
        newName: string,
    ): Record<string, unknown> => {
        return diagramEdit("rename", projectPath,
            { diagram: name, new_name: newName });
    },
    renameSchema: (
        projectPath: string,
        newName: string | undefined,
        dryRun: boolean,
    ): Record<string, unknown> => {
        // A dry run without a name checks what does not depend on one.
        return { schema_project_path: projectPath,
            ...(newName === undefined ? {} : { new_schema_name: newName }),
            dry_run: dryRun };
    },
    editSchema: (
        projectPath: string,
        edits: IMsmSchemaEdit[],
        baseHash: string,
        schema?: string,
    ): Record<string, unknown> => {
        return {
            edits,
            base_hash: baseHash,
            schema_project_path: projectPath,
            ...(schema === undefined ? {} : { schema }),
        };
    },
    setSchemaStatements: (
        projectPath: string,
        statements: string[],
        baseHash: string,
        options: IMsmStatementsOptions = {},
    ): Record<string, unknown> => {
        return given({
            schema_project_path: projectPath,
            statements,
            base_hash: baseHash,
            expect: options.expect,
            replaces: options.replaces,
        });
    },
    dumpRestSdk: (
        projectPath: string,
        service: string,
        directory: string,
        options: IMsmRestSdkOptions,
    ): Record<string, unknown> => {
        return given({
            schema_project_path: projectPath,
            service,
            directory,
            options,
        });
    },
    deploySchema: (options: IMsmDeployOptions): Record<string, unknown> => {
        return {
            ...given({
                connection_id: options.connectionId,
                schema_project_path: options.projectPath,
                version: options.version,
                backup: options.backup,
                backup_directory: options.backupDirectory,
            }),
            // Off is not msm's default for these: the project's setting
            // decides the check, and msm verifies unless told not to.
            ...defined({ check_references: options.checkReferences,
                verify: options.verify, check_drift: options.checkDrift }),
        };
    },
};

/** The MariaDB Schema Management tools of the MariaDB MCP server. */
export class MsmApi implements IMsmApi {
    /**
     * The server's tools and their arguments, read once: one API is one
     * server's run.
     */
    #tools?: Promise<Map<string, Set<string>>>;

    public constructor(private readonly caller: IToolCaller) { }

    /**
     * Creates a project folder, `<schema>.msm.project`, in a folder.
     *
     * @param options What to create.
     *
     * @returns The project folder's path.
     */
    public async createProject(options: IMsmCreateOptions): Promise<string> {
        const name = "msm.create_project";

        return decodeScalar(name, await this.caller.callTool(name,
            msmToolArgs.createProject(options)));
    }

    /**
     * @returns The MSM Projects list, sorted by path.
     */
    public async listProjects(): Promise<IMsmListedProject[]> {
        const name = "msm.get_project";
        const detail = "projects";

        return decodeMember<IListedOnTheWire[]>(name,
            await this.caller.callTool(name, { detail }), detail)
            .map(listedProject);
    }

    /**
     * Adds a project to the list; a listed one gets the details given.
     *
     * @param projectPath The project folder.
     * @param details How to file and show it.
     *
     * @returns It as listed.
     */
    public async addProject(
        projectPath: string,
        details: IMsmProjectDetails = {},
    ): Promise<IMsmListedProject> {
        const name = "msm.add_project";

        return listedProject(decodeObject<IListedOnTheWire>(name,
            await this.caller.callTool(name,
                msmToolArgs.addProject(projectPath, details))));
    }

    /**
     * Changes how a listed project is filed and shown.
     *
     * @param projectPath The project folder, as listed.
     * @param details What to change.
     *
     * @returns It as listed.
     */
    public async updateProject(
        projectPath: string,
        details: IMsmProjectDetails,
    ): Promise<IMsmListedProject> {
        const name = "msm.update_project";

        return listedProject(decodeObject<IListedOnTheWire>(name,
            await this.caller.callTool(name,
                msmToolArgs.updateProject(projectPath, details))));
    }

    /**
     * Takes a project off the list; its folder stays as it is.
     *
     * @param projectPath The project folder, as listed.
     *
     * @returns The path as it was listed.
     */
    public async removeProject(projectPath: string): Promise<string> {
        const name = "msm.remove_project";

        return decodeScalar(name, await this.caller.callTool(name,
            msmToolArgs.removeProject(projectPath)));
    }

    /**
     * @param projectPath The project folder.
     * @param version The version development goes on with.
     */
    public async setDevelopmentVersion(
        projectPath: string,
        version: string,
    ): Promise<void> {
        const name = "msm.run_release_action";

        decodeVoid(name, await this.caller.callTool(name,
            msmToolArgs.setDevelopmentVersion(projectPath, version)));
    }

    /**
     * @param projectPath The project folder.
     *
     * @returns Its settings and versions.
     *
     * @throws When the shell's msm answers without the version lists,
     *         which it had separate tools for before
     *         mariadb-shell-plugins #140.
     */
    public async projectInformation(
        projectPath: string,
    ): Promise<IMsmProjectInfo> {
        const name = "msm.get_project";
        const info = decodeMember<IMsmProjectInfo>(name,
            await this.caller.callTool(name, msmToolArgs.project(projectPath)),
            "project");
        const lists = [info.releasedVersions, info.deploymentScriptVersions,
            info.missingDeploymentScripts, info.unreleasedDeploymentScripts];
        if (!lists.every((list) => { return Array.isArray(list); })) {
            throw new OutdatedMsmError(name, "released versions");
        }

        return info;
    }

    /**
     * Releases the development version, and moves development on.
     *
     * @param options What to release.
     *
     * @returns The files written.
     */
    public async prepareRelease(
        options: IMsmReleaseOptions,
    ): Promise<string[]> {
        const name = "msm.run_release_action";

        return decodeMember<string[]>(name, await this.caller.callTool(name,
            msmToolArgs.prepareRelease(options)), "files");
    }

    /**
     * Writes the script that deploys a released version, from nothing or
     * from any earlier version.
     *
     * @param options What to generate.
     *
     * @returns The script's path.
     */
    public async generateDeploymentScript(
        options: IMsmDeploymentScriptOptions,
    ): Promise<string> {
        const name = "msm.run_release_action";
        const [script] = decodeMember<string[]>(name,
            await this.caller.callTool(name,
                msmToolArgs.generateDeploymentScript(options)), "files");
        if (script === undefined) {
            throw new McpToolError(name, `${name} named no script.`);
        }

        return script;
    }

    /**
     * Runs a version's deployment script on a server: creating the schema,
     * or updating it to that version.
     *
     * @param options What to deploy, and where.
     *
     * @returns What the server says was done, and what verifying it found.
     */
    public async deploySchema(
        options: IMsmDeployOptions,
    ): Promise<IMsmDeployResult> {
        const name = "msm.deploy_schema";
        // A shell before the option drops the argument it does not know and
        // deploys unchecked: the check asked for is refused instead.
        if (options.checkReferences === true
            && await this.#lacks(name, "check_references")) {
            throw new Error(`This MariaDB Shell's ${name} cannot check `
                + "the referenced schemas. Update the MariaDB Shell, or "
                + "deploy without Check Referenced Schemas First.");
        }
        // As with the references, and unknown is not risked: a shell
        // before the option would drop it and upgrade unchecked.
        if (options.checkDrift === true && !await this.canCheckDrift()) {
            throw new Error(`This MariaDB Shell's ${name} cannot check the `
                + "schema for drift. Update the MariaDB Shell, or deploy "
                + "without Check for Drift First.");
        }

        // A shell that verifies answers {result, verification}, as JSON
        // text; one before it, the message alone.
        const answer = decodeObject<{ result?: unknown;
            verification?: unknown; } | string>(name, await this.caller
            .callTool(name, msmToolArgs.deploySchema(options),
                MSM_DEPLOY_TIMEOUT_MS));
        if (typeof answer !== "object" || answer === null) {
            return { message: String(answer) };
        }

        return {
            message: typeof answer.result === "string" ? answer.result
                : JSON.stringify(answer),
            verification: deployVerificationOf(answer.verification),
        };
    }

    /**
     * @returns Whether msm.deploy_schema takes `verify`: a shell before it
     *          neither verifies nor can be told not to. Where it cannot
     *          say, it is taken to.
     */
    public async canVerifyDeployment(): Promise<boolean> {
        return !await this.#lacks("msm.deploy_schema", "verify");
    }

    /**
     * @returns Whether msm.deploy_schema takes `check_drift`: only where
     *          the tool listing shows it, since a shell before the option
     *          drops it and upgrades unchecked.
     */
    public async canCheckDrift(): Promise<boolean> {
        return this.#has("msm.deploy_schema", "check_drift");
    }

    /**
     * @param projectPath The project folder.
     *
     * @returns Its diagrams' names and counts, and its snapshot's state.
     */
    public async listSchemaDiagrams(
        projectPath: string,
    ): Promise<IMsmDiagramListing> {
        const name = "msm.get_schema_diagrams";
        const listing = decodeObject<{
            schema_definition?: IMsmDiagramListing["schemaDefinition"] | null;
            diagrams?: IMsmDiagramSummary[];
        } | unknown[] | null>(name, await this.caller.callTool(name,
            msmToolArgs.project(projectPath)));
        if (Array.isArray(listing) || typeof listing !== "object"
            || listing === null || "format" in listing) {
            // The rows (or the first of them, one text per row): a shell
            // before mariadb-shell-plugins #141.
            throw new OutdatedMsmError(name, "diagram summary");
        }

        return {
            ...(listing.schema_definition
                ? { schemaDefinition: listing.schema_definition } : {}),
            diagrams: listing.diagrams ?? [],
        };
    }

    /**
     * @param projectPath The project folder.
     * @param diagram Only this diagram, with the snapshot; every row where
     *                left out.
     *
     * @returns The rows of its diagrams view; image figures carry
     *          `image_size` in place of their pictures.
     */
    public async getSchemaDiagrams(
        projectPath: string,
        diagram?: string,
    ): Promise<IDiagramRow[]> {
        const name = "msm.get_schema_diagrams";

        return decodeList<IDiagramRow>(name, await this.caller.callTool(name,
            msmToolArgs.getSchemaDiagrams(projectPath, diagram)));
    }

    /**
     * @param projectPath The project folder.
     * @param diagram The diagram.
     * @param figureId The image figure.
     *
     * @returns Its picture, a data URL.
     */
    public async getSchemaDiagramImage(
        projectPath: string,
        diagram: string,
        figureId: string,
    ): Promise<string> {
        const name = "msm.get_schema_diagram_image";

        return decodeScalar(name, await this.caller.callTool(name,
            msmToolArgs.getSchemaDiagramImage(projectPath, diagram,
                figureId)));
    }

    /**
     * Adds a diagram to a project, or replaces the one of its name. An
     * image figure sent without its picture keeps the stored one.
     *
     * @param projectPath The project folder.
     * @param document The diagram.
     * @param baseHash The stored diagram's hash it was made against: msm
     *                 refuses it where the diagram changed since
     *                 (`isStaleDiagram`). Left out, it writes anyway.
     *
     * @returns The files written, and the diagram's hash now.
     */
    public async setSchemaDiagram(
        projectPath: string,
        document: IDiagramDocument,
        baseHash?: string,
    ): Promise<IMsmDiagramSet> {
        const answer = await this.#editDiagram<{
            files?: unknown;
            hash?: unknown;
        } | null>(msmToolArgs.setSchemaDiagram(projectPath, document,
            baseHash));

        return {
            files: filesOf(answer),
            ...(typeof answer?.hash === "string" ? { hash: answer.hash } : {}),
        };
    }

    /**
     * Removes a diagram from a project.
     *
     * @param projectPath The project folder.
     * @param name The diagram's name.
     *
     * @returns The files written.
     */
    public async removeSchemaDiagram(
        projectPath: string,
        name: string,
    ): Promise<string[]> {
        return this.#editedFiles(
            msmToolArgs.removeSchemaDiagram(projectPath, name));
    }

    /**
     * @param args `msm.edit_schema_diagram`'s arguments, its `action` one.
     *
     * @returns What the action answered: every answer has `files`.
     */
    async #editDiagram<T extends object | null>(
        args: Record<string, unknown>,
    ): Promise<T> {
        const tool = "msm.edit_schema_diagram";

        return decodeObject<T>(tool, await this.caller.callTool(tool, args));
    }

    /**
     * @param args `msm.edit_schema_diagram`'s arguments, its `action` one.
     *
     * @returns The files the action wrote; none where it names none.
     */
    async #editedFiles(args: Record<string, unknown>): Promise<string[]> {
        return filesOf(await this.#editDiagram<{ files?: unknown } | null>(
            args));
    }

    /**
     * @param projectPath The project folder.
     * @param table A table of it; left out, the setting alone is read.
     *
     * @returns Its online ALTER TABLE setting, and what the table gets.
     */
    public async getOnlineAlterSettings(
        projectPath: string,
        table?: string,
    ): Promise<IMsmOnlineAlterSettings> {
        const tool = "msm.get_online_alter_settings";

        return decodeObject<IMsmOnlineAlterSettings>(tool,
            await this.caller.callTool(tool,
                msmToolArgs.getOnlineAlterSettings(projectPath, table)));
    }

    /**
     * Writes settings of msm.project.json: each one given replaces what is
     * stored as a whole, null drops an optional one, and the rest stay.
     * msm checks them all first, and rewrites the development files'
     * notices for a change of the copyrights or the license.
     *
     * @param projectPath The project folder.
     * @param settings The settings to change.
     *
     * @returns The files written; none where nothing changed.
     */
    public async setProjectSettings(
        projectPath: string,
        settings: IMsmProjectSettings,
    ): Promise<string[]> {
        const tool = "msm.set_project_settings";

        return decodeList<string>(tool, await this.caller.callTool(tool,
            msmToolArgs.setProjectSettings(projectPath, settings)));
    }

    /**
     * The installed MSM extensions, as offered for a project: the same
     * extensions and targets for every project, with the project's last
     * run of each.
     *
     * @param projectPath The project folder: always given, as the tool
     *                    falls back to the server's folder without one.
     *
     * @returns What msm lists; nothing where the shell has no extensions
     *          (a tool listing without msm.list_extensions).
     */
    public async listExtensions(projectPath: string): Promise<IMsmExtensionList> {
        const tool = "msm.list_extensions";
        if (this.caller.listTools !== undefined
            && await this.#arguments(tool) === undefined) {
            return { extensions: [], problems: [] };
        }
        const answer = decodeObject<Partial<IMsmExtensionList>>(tool,
            await this.caller.callTool(tool, msmToolArgs.project(projectPath)));

        // A field msm leaves out reads as none: the wizard tells an
        // extension's kind by `objects` or `object` being null.
        return { extensions: (answer.extensions ?? []).map((extension) => {
            return { ...extension, targets: extension.targets ?? [],
                objects: extension.objects ?? null,
                object: extension.object ?? null,
                diagram: extension.diagram ?? null,
                parameters: (extension.parameters ?? []).map((parameter) => {
                    return { ...parameter, input: parameter.input
                        === "directory" ? "directory" : null };
                }),
                last_run: extension.last_run === undefined
                    || extension.last_run === null ? null
                    : { ...extension.last_run,
                        diagram: extension.last_run.diagram ?? null },
                stale: extension.stale ?? false };
        }), problems: answer.problems ?? [] };
    }

    /**
     * Runs an MSM extension on a project: it writes what it generates
     * from the whole selection it gets, so what it covered and is not
     * given any more loses what it generated.
     *
     * @param extension Its id.
     * @param projectPath The project folder.
     * @param selection `objects` (every object it is to cover) or
     *                  `object`, as the extension takes, and `diagram`
     *                  for one that takes it.
     * @param options The other values it asks for; one left out takes
     *                its default.
     *
     * @returns What it answered.
     */
    public async runExtension(
        extension: string,
        projectPath: string,
        selection: IMsmExtensionSelection,
        options: Record<string, unknown>,
    ): Promise<IMsmExtensionRun> {
        const tool = "msm.run_extension";
        const answer = decodeObject<Partial<IMsmExtensionRun>>(tool,
            await this.caller.callTool(tool, msmToolArgs.runExtension(
                extension, projectPath, selection, options)));

        return { extension: answer.extension ?? extension,
            message: answer.message ?? "",
            files: answer.files ?? [], warnings: answer.warnings ?? [],
            diagrams: answer.diagrams ?? [] };
    }

    /**
     * What a settings change would do, checked as the change itself is
     * and written nowhere: the referenced schemas it takes away, with the
     * diagram figures, the project's own keys and views, and the stored
     * reference's file that go with each.
     *
     * @param projectPath The project folder.
     * @param settings The settings to change.
     *
     * @returns What msm says; throws for a shell without the preview.
     */
    public async previewProjectSettings(
        projectPath: string,
        settings: IMsmProjectSettings,
    ): Promise<IMsmSettingsPreview> {
        const tool = "msm.set_project_settings";
        if (!await this.canPreviewProjectSettings()) {
            throw new Error(`This MariaDB Shell's ${tool} cannot `
                + "say what a change of the referenced schemas removes. "
                + "Update the MariaDB Shell.");
        }
        const answer = decodeObject<Partial<IMsmSettingsPreview>>(tool,
            await this.caller.callTool(tool, {
                ...msmToolArgs.setProjectSettings(projectPath, settings),
                preview: true }));

        return { removed_schemas: answer.removed_schemas ?? [],
            warnings: answer.warnings ?? [] };
    }

    /**
     * @returns Whether msm.set_project_settings takes `preview`: only
     *          where the tool listing shows it, since a shell before the
     *          option drops it and makes the change - unlike the other
     *          gates (`#lacks`), an unknown listing is not risked.
     */
    public async canPreviewProjectSettings(): Promise<boolean> {
        return this.#has("msm.set_project_settings", "preview");
    }

    /**
     * @returns msm's online ALTER TABLE limits where nothing sets them,
     *          for a live table, which has no project.
     */
    public async onlineAlterDefaults(): Promise<Required<IOnlineAlterOptions>> {
        const tool = "msm.get_online_alter_defaults";

        return decodeObject<Required<IOnlineAlterOptions>>(tool,
            await this.caller.callTool(tool, {}));
    }

    /**
     * Starts one ALTER TABLE of a live table, run online, as a task (type
     * `msm`, kind `online_alter_table`) that the `task.*` tools follow.
     *
     * @param connectionId The connection's session.
     * @param schema The table's schema.
     * @param table The table.
     * @param spec What follows ``ALTER TABLE `t` ``, without ALGORITHM or
     *             LOCK.
     * @param options The limits; left out, msm's defaults.
     *
     * @returns The task to follow.
     */
    public async onlineAlterTable(
        connectionId: string,
        schema: string,
        table: string,
        spec: string,
        options: IOnlineAlterOptions,
    ): Promise<ITaskStarted> {
        const tool = "msm.online_alter_table";

        return decodeObject<ITaskStarted>(tool, await this.caller.callTool(
            tool, msmToolArgs.onlineAlterTable(connectionId, schema, table,
                spec, options)));
    }

    /**
     * Lists what of a schema on a server an import can take.
     *
     * @param connectionId The connection's session.
     * @param schema The schema.
     *
     * @returns Its objects by kind, and msm's own, which are left out.
     */
    public async listLiveSchemaObjects(
        connectionId: string,
        schema: string,
    ): Promise<IMsmLiveSchema> {
        const tool = "msm.import_schema";

        return decodeObject<IMsmLiveSchema>(tool, await this.caller.callTool(
            tool, msmToolArgs.listLiveSchemaObjects(connectionId, schema)));
    }

    /**
     * Compares two sides of a schema: a server's objects with the catalog
     * its deployment left, or with a version of a project, or two versions
     * of a project. Reads only; nothing is written.
     *
     * @param options The two sides, and where they are.
     *
     * @returns What differs.
     */
    public async compareSchema(
        options: IMsmCompareOptions,
    ): Promise<IDiffReport> {
        const tool = "msm.compare_schema";

        return decodeObject<IDiffReport>(tool, await this.caller.callTool(
            tool, msmToolArgs.compareSchema(options)));
    }

    /**
     * Starts making a project from a schema on a server, as a task (type
     * `msm`, kind `import_live_schema`) that the `task.*` tools follow.
     * What would refuse it (the folder, the license, the selection) refuses
     * this call, before a task starts.
     *
     * @param options The source and the new project.
     *
     * @returns The task to follow; it ends with an {@link IMsmImportResult}.
     */
    public async importLiveSchema(
        options: IMsmImportOptions,
    ): Promise<ITaskStarted> {
        const tool = "msm.import_schema";

        return decodeObject<ITaskStarted>(tool, await this.caller.callTool(
            tool, msmToolArgs.importLiveSchema(options)));
    }

    public async importSchemaReference(
        connectionId: string,
        projectPath: string,
        schema: string,
    ): Promise<IMsmReferenceImported> {
        const tool = "msm.import_schema";
        const answer = decodeObject<{ schema?: string; file?: string;
            dependency_added?: boolean; tables?: number; sequences?: number;
            views?: number; files?: string[]; warnings?: string[] }>(tool,
            await this.caller.callTool(tool, msmToolArgs.importSchemaReference(
                connectionId, projectPath, schema)));

        return {
            schema: answer.schema ?? schema,
            file: answer.file ?? "",
            dependencyAdded: answer.dependency_added === true,
            tables: answer.tables ?? 0,
            sequences: answer.sequences ?? 0,
            views: answer.views ?? 0,
            files: answer.files ?? [],
            warnings: answer.warnings ?? [],
        };
    }

    /**
     * Renames a diagram of a project, in one write, its pictures and all;
     * msm refuses a name another diagram has, in any case.
     *
     * @param projectPath The project folder.
     * @param name The diagram's name.
     * @param newName Its new name.
     *
     * @returns The files written.
     */
    /**
     * Lays a diagram of a project out again: every table, view, sequence
     * and group figure; figures on a layer, notes and images keep their
     * place. Foreign keys not drawn get a connection.
     *
     * @param projectPath The project folder.
     * @param name The diagram.
     *
     * @returns What msm placed, and the files it wrote.
     */
    public async layoutSchemaDiagram(
        projectPath: string,
        name: string,
    ): Promise<IMsmDiagramLayout> {
        return this.#editDiagram<IMsmDiagramLayout>(
            msmToolArgs.layoutSchemaDiagram(projectPath, name));
    }

    public async renameSchemaDiagram(
        projectPath: string,
        name: string,
        newName: string,
    ): Promise<string[]> {
        return this.#editedFiles(
            msmToolArgs.renameSchemaDiagram(projectPath, name, newName));
    }

    /**
     * Renames a project's schema, or, as a dry run, says whether it can and
     * what it would change. msm refuses a project with a release; a refused
     * dry run answers why (`reason`), a refused rename throws.
     *
     * @param projectPath The project folder.
     * @param newName The schema's new name; left out of a dry run, what
     *                does not depend on it is checked (a release, MCP
     *                access, mariadb-lsp's `rename_schema`).
     * @param dryRun Whether only to ask.
     *
     * @returns msm's answer.
     */
    public async renameSchema(
        projectPath: string,
        newName: string | undefined,
        dryRun: boolean,
    ): Promise<IMsmSchemaRename> {
        const tool = "msm.rename_schema";
        const answer = decodeObject<{
            allowed?: boolean;
            reason?: string | null;
            message?: string | null;
            project_path?: string;
            previous_project_path?: string;
            files?: string[];
            migration?: string[];
            warnings?: string[];
            dependents?: Array<{ project_path?: string; files?: string[];
                warnings?: string[]; }>;
        }>(tool, await this.caller.callTool(tool,
            msmToolArgs.renameSchema(projectPath, newName, dryRun)));

        return {
            allowed: answer.allowed === true,
            ...(answer.reason ? { reason: answer.reason } : {}),
            ...(answer.message ? { message: answer.message } : {}),
            projectPath: answer.project_path ?? projectPath,
            previousProjectPath: answer.previous_project_path ?? projectPath,
            files: answer.files ?? [],
            migration: answer.migration ?? [],
            warnings: answer.warnings ?? [],
            dependents: (answer.dependents ?? []).flatMap((dependent) => {
                return dependent.project_path === undefined ? []
                    : [{ projectPath: dependent.project_path,
                        files: dependent.files ?? [],
                        warnings: dependent.warnings ?? [] }];
            }),
        };
    }

    /**
     * Adds an empty diagram to a project, to model on. msm makes the
     * schema snapshot again first where the script changed since, so the
     * diagram's tools edit against the current one.
     *
     * @param projectPath The project folder.
     * @param name The new diagram's name; msm refuses one that is taken.
     * @param settings Its `setup` (page settings, pages, description and
     *                 section options), where not the defaults
     *                 (`createArgs`): refused where the shell's msm has
     *                 none, which would drop it.
     *
     * @returns Nothing.
     */
    public async createEmptySchemaDiagram(
        projectPath: string,
        name: string,
        settings?: Record<string, unknown>,
    ): Promise<void> {
        if (settings?.setup !== undefined) {
            await this.checkDiagramSetup();
        }
        await this.#editDiagram<object>(
            msmToolArgs.createEmptySchemaDiagram(projectPath, name, settings));
    }

    /**
     * Refuses a Diagram Setup a shell without one would drop: `create`'s
     * `setup` and the `set_diagram` edit came with it, and an older msm's
     * `set` would not keep a saved diagram's `pageSettings`
     * (mariadb-shell-plugins #225). Called before a setup is applied in
     * an open viewer, which saves it with `set`, too.
     *
     * @returns Nothing: throws, saying to update the shell, where its msm
     *          has no Diagram Setup.
     */
    public async checkDiagramSetup(): Promise<void> {
        if (await this.#lacks("msm.edit_schema_diagram", "setup")) {
            throw new Error("Paper and page settings need a MariaDB Shell "
                + "whose msm has them. Update the MariaDB Shell.");
        }
    }

    /**
     * Gives a diagram of a project its settings: one `set_diagram` edit
     * (`setDiagramEdit`), which sizes the cards again for changed section
     * options and refuses pages too few for the figures.
     *
     * @param projectPath The project folder.
     * @param name The diagram.
     * @param edit The edit.
     *
     * @returns The files written.
     */
    public async setSchemaDiagramSettings(
        projectPath: string,
        name: string,
        edit: Record<string, unknown>,
    ): Promise<string[]> {
        await this.checkDiagramSetup();

        return this.#editedFiles(
            msmToolArgs.setSchemaDiagramSettings(projectPath, name, edit));
    }

    /**
     * Makes the project's schema snapshot again from its development
     * script, as the diagrams and the MSM Projects view read it.
     *
     * @param projectPath The project folder.
     *
     * @returns Nothing.
     */
    public async updateSchemaDefinition(projectPath: string): Promise<void> {
        const tool = "msm.update_schema_definition";
        decodeObject<object>(tool, await this.caller.callTool(tool,
            msmToolArgs.project(projectPath)));
    }

    /**
     * Reads again only the schemas a project's snapshot references that
     * are no longer current (msm's `references_only`): after a project it
     * links to changed. Its own script is not read.
     *
     * @param projectPath The project folder, which has a snapshot.
     *
     * @returns The files written: none where every entry was current.
     */
    public async updateReferencedSchemas(projectPath: string): Promise<string[]> {
        const tool = "msm.update_schema_definition";
        // A shell before the option drops it and makes the whole snapshot
        // again: the referencing project's own script, unasked.
        if (await this.#lacks(tool, "references_only")) {
            throw new Error(`This MariaDB Shell's ${tool} cannot read again `
                + "only the referenced schemas. Update the MariaDB Shell.");
        }
        return filesOf(decodeObject<{ files?: unknown }>(tool,
            await this.caller.callTool(tool, {
                ...msmToolArgs.project(projectPath), references_only: true })));
    }

    /**
     * @param name A tool.
     * @param argument One of its arguments.
     *
     * @returns Whether the server lists the tool without the argument: a
     *          shell older than it, which drops an argument it does not
     *          know. Where it cannot say, the tool is taken to have it.
     */
    async #lacks(name: string, argument: string): Promise<boolean> {
        const args = await this.#arguments(name);

        return args !== undefined && !args.has(argument);
    }

    /**
     * @param name A tool.
     * @param argument One of its arguments.
     *
     * @returns Whether the server lists the tool with the argument: the
     *          strict side of `#lacks`, for an argument an older shell
     *          would drop to harm. Where it cannot say, it is taken not to.
     */
    async #has(name: string, argument: string): Promise<boolean> {
        return (await this.#arguments(name))?.has(argument) === true;
    }

    /**
     * @param name A tool.
     *
     * @returns The arguments its input schema lists; undefined where the
     *          caller has no listing or the listing leaves the tool out.
     */
    async #arguments(name: string): Promise<Set<string> | undefined> {
        if (this.caller.listTools === undefined) {
            return undefined;
        }
        this.#tools ??= this.caller.listTools().then((tools) => {
            return new Map(tools.map((tool) => {
                return [tool.name, new Set(tool.arguments)];
            }));
        });
        try {
            return (await this.#tools).get(name);
        } catch (error) {
            // Asked again next time rather than taken as "none".
            this.#tools = undefined;
            throw error;
        }
    }

    /**
     * Changes schema objects in the project's SQL: the CREATE statements
     * are the source of truth, so a rename in a diagram is made there.
     *
     * @param projectPath The project folder.
     * @param edits The edits, in order.
     * @param baseHash The snapshot's `source_hash` they were made against.
     *
     * @returns The diagrams view afterwards, the files written, the
     *          migration kept for the next release and the notes.
     */
    public async editSchema(
        projectPath: string,
        edits: IMsmSchemaEdit[],
        baseHash: string,
        schema?: string,
    ): Promise<IMsmSchemaEditResult> {
        const name = "msm.edit_schema";

        return editResultOf(decodeObject<IEditResultOnTheWire>(name,
            await this.caller.callTool(name, msmToolArgs.editSchema(
                projectPath, edits, baseHash, schema))));
    }

    /**
     * @returns msm's default template of each kind of schema object it
     *          adds, and the placeholders each may use.
     */
    public async getObjectTemplates(): Promise<IMsmObjectTemplates> {
        const tool = "msm.get_object_templates";

        return decodeObject<IMsmObjectTemplates>(tool,
            await this.caller.callTool(tool, {}));
    }

    /**
     * A new schema object's script: msm's template of its kind and
     * language, or the one given, filled with its names.
     *
     * @param request The object, and what its template needs.
     *
     * @returns The script and where the cursor and the selection go.
     */
    public async getObjectScript(
        request: IObjectScriptRequest,
    ): Promise<IObjectScript> {
        const tool = "msm.get_object_script";
        const answer = decodeObject<{
            sql: string;
            cursor: ITextPlace;
            selection_end?: ITextPlace;
        }>(tool, await this.caller.callTool(tool, {
            object_type: request.kind,
            schema_name: request.schema,
            object_name: request.name,
            ...request.language === undefined
                ? {}
                : { language: request.language },
            ...request.table === undefined ? {} : { table_name: request.table },
            ...request.query === undefined ? {} : { query: request.query },
            ...request.template === undefined
                ? {}
                : { template: request.template },
        }));

        return {
            sql: answer.sql,
            cursor: answer.cursor,
            selectionEnd: answer.selection_end ?? answer.cursor,
        };
    }

    /**
     * @returns msm's script templates of each kind and language, and the
     *          placeholders each kind's may use.
     */
    public async getObjectScriptTemplates(): Promise<IObjectScriptTemplates> {
        const tool = "msm.get_object_script_templates";

        return decodeObject<IObjectScriptTemplates>(tool,
            await this.caller.callTool(tool, {}));
    }

    /**
     * Writes statements into the project, all of them or none, as one edit
     * of the schema: CREATEs and DROPs of schema objects (named without
     * the schema), and of REST services, schemas and objects (Section
     * 180). msm places each where it keeps its kind: a view, routine,
     * trigger or event the project has is replaced where it stands, a
     * table or sequence it has is refused (`msm.edit_schema` changes
     * those), a REST item's statement is replaced where it stands. A DROP
     * removes the object's statements (a table's triggers with it, a REST
     * item's with what is on it) and, once the project has a release,
     * keeps the DROP for the next update script; DROP ... IF EXISTS of an
     * object the project lacks is skipped.
     *
     * @param projectPath The project folder.
     * @param statements One statement each, without DELIMITER lines.
     * @param baseHash The snapshot's `source_hash` they were made against.
     * @param options What each must create, and the REST object a renamed
     *        one stands in for.
     *
     * @returns The edit's result, and what each statement did.
     */
    public async setSchemaStatements(
        projectPath: string,
        statements: string[],
        baseHash: string,
        options?: IMsmStatementsOptions,
    ): Promise<IMsmStatementsSet> {
        const tool = "msm.set_schema_statements";
        const result = decodeObject<IEditResultOnTheWire & {
            statements?: IMsmStatementSet[];
            removed?: IMsmStatementsSet["removed"]; }>(tool,
            await this.caller.callTool(tool, msmToolArgs.setSchemaStatements(
                projectPath, statements, baseHash, options)));

        return { ...editResultOf(result),
            statements: result.statements ?? [],
            removed: result.removed ?? [] };
    }

    /**
     * Writes the REST client SDK of a service the project's MSM Section
     * 180 defines, from the project alone: no server is needed.
     *
     * @param projectPath The project folder.
     * @param service The service's request path, as the section names it.
     * @param directory The SDK folder.
     * @param options What to write; none regenerates the folder as its
     *        stored options say.
     *
     * @returns The files written, and what msm warns of.
     */
    public async dumpRestSdk(
        projectPath: string,
        service: string,
        directory: string,
        options: IMsmRestSdkOptions,
    ): Promise<IMsmRestSdkDumped> {
        const tool = "msm.dump_rest_sdk";
        const result = decodeObject<Partial<IMsmRestSdkDumped>>(tool,
            await this.caller.callTool(tool, msmToolArgs.dumpRestSdk(
                projectPath, service, directory, options),
            MSM_SDK_TIMEOUT_MS));

        return { files: result.files ?? [], warnings: result.warnings ?? [] };
    }
}
