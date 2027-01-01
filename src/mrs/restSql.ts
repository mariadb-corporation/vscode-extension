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

import {
    ENABLED_STATE,
    MARIADB_VENDOR_ID,
    MRS_VENDOR_ID,
    type EnabledState,
    type JsonObject,
} from "./mrsTypes.js";

/**
 * The REST SQL the extension sends: every statement is built here, so the
 * quoting is decided once. The shell's `mrs` module runs them; the
 * dialogs' SQL preview shows the same text. Free of `vscode`.
 *
 * Text is single quoted, which reads the same with and without
 * ANSI_QUOTES; a backslash is doubled, which is what a session without
 * NO_BACKSLASH_ESCAPES - the shell's default - reads back as one.
 */

/**
 * @param text Any text.
 *
 * @returns It as a REST SQL string literal.
 */
export const quoteText = (text: string): string => {
    return `'${text.replaceAll("\\", "\\\\").replaceAll("'", "''")}'`;
};

/**
 * @param name A database name.
 *
 * @returns It back-tick quoted.
 */
export const quoteIdentifier = (name: string): string => {
    return `\`${name.replaceAll("`", "``")}\``;
};

/**
 * @param schema A database schema.
 * @param name An object in it.
 *
 * @returns `` `schema`.`name` ``.
 */
export const qualifiedName = (schema: string, name: string): string => {
    return `${quoteIdentifier(schema)}.${quoteIdentifier(name)}`;
};

/** A request path the lexer reads as it is: `/a/b_c`. */
const PLAIN_PATH = /^(\/[A-Za-z_][A-Za-z0-9_]*)+$/;

/**
 * @param path A request path, `/sakila`.
 *
 * @returns It as REST SQL: as it is where the lexer reads it so, else back
 *          tick quoted - a path with a dot, a dash or a leading digit.
 */
export const quoteRequestPath = (path: string): string => {
    return PLAIN_PATH.test(path) ? path : quoteIdentifier(path);
};

/**
 * @param fullPath A service's full path, `/svc` or `mike,anna@/svc`.
 *
 * @returns Its developers with their `@` - empty for a published
 *          service - and its request path.
 */
export const servicePathParts = (
    fullPath: string,
): { developers: string; path: string } => {
    const at = fullPath.lastIndexOf("@/") + 1;

    return { developers: fullPath.slice(0, at), path: fullPath.slice(at) };
};

/**
 * @param fullPath A service's full path, `/svc` or `mike,anna@/svc`, as
 *                 `full_service_path` reports it: developers quoted
 *                 where they need to be.
 *
 * @returns It as REST SQL.
 */
export const quoteServicePath = (fullPath: string): string => {
    const { developers, path } = servicePathParts(fullPath);

    return `${developers}${quoteRequestPath(path)}`;
};

/**
 * @param value A JSON value.
 *
 * @returns It as REST SQL JSON: the JSON text itself.
 */
export const jsonText = (value: unknown): string => {
    return JSON.stringify(value, undefined, 4);
};

/**
 * @param state Whether the object is served.
 *
 * @returns `ENABLED`, `DISABLED` or `PRIVATE`.
 */
export const enabledKeyword = (state: EnabledState): string => {
    switch (state) {
        case ENABLED_STATE.disabled: {
            return "DISABLED";
        }

        case ENABLED_STATE.private: {
            return "PRIVATE";
        }

        default: {
            return "ENABLED";
        }
    }
};

/** Joins option lines under a statement's first line. */
const statement = (head: string, options: string[]): string => {
    return [head, ...options.map((line) => {
        return `    ${line.replaceAll("\n", "\n    ")}`;
    })].join("\n") + ";";
};

/** `ON SERVICE /svc SCHEMA /schema`, or less where a part is not given. */
export const serviceSchemaSelector = (
    servicePath?: string,
    schemaPath?: string,
): string => {
    const parts = [
        ...(servicePath === undefined
            ? [] : [`SERVICE ${quoteServicePath(servicePath)}`]),
        ...(schemaPath === undefined
            ? [] : [`SCHEMA ${quoteRequestPath(schemaPath)}`]),
    ];

    return parts.length === 0 ? "" : ` ON ${parts.join(" ")}`;
};

// --- metadata ---------------------------------------------------------

/** `CONFIGURE REST METADATA` as the configuration dialog sends it. */
export interface IConfigureMetadataValues {
    enabled: boolean;
    /** Replaces the configuration options; left out, they stay. */
    options?: JsonObject;
    /** Updates the metadata schema to the bundled version. */
    update?: boolean;
    /**
     * The metadata schema to deploy or configure, for a server that is to
     * have more than one: `<prefix>mariadb_rest_service<postfix>`.
     */
    metadataSchema?: string;
}

/**
 * @param values What to configure.
 *
 * @returns The statement.
 */
export const configureMetadataSql = (
    values: IConfigureMetadataValues,
): string => {
    return statement("CONFIGURE REST METADATA", [
        ...(values.metadataSchema === undefined
            ? [] : [`SCHEMA ${quoteIdentifier(values.metadataSchema)}`]),
        values.enabled ? "ENABLED" : "DISABLED",
        ...(values.options === undefined
            ? [] : [`OPTIONS ${jsonText(values.options)}`]),
        ...(values.update === true ? ["UPDATE IF AVAILABLE"] : []),
    ]);
};

// --- services ---------------------------------------------------------

/**
 * @param forScript Whether the statement is kept in a script that is run
 *        again and again.
 *
 * @returns How a REST service, schema or object is created: `CREATE
 *          REST`, or for a script `CREATE OR REPLACE REST`, which a second
 *          run takes. A shell updates what is there in place, keeping its
 *          id (mariadb-shell, agreed for MSM Section 180).
 */
export const createRest = (forScript = false): string => {
    return forScript ? "CREATE OR REPLACE REST" : "CREATE REST";
};

/**
 * @param left A path.
 * @param right Another one.
 *
 * @returns Whether both are the same, as the server compares paths:
 *          whatever their case.
 */
export const samePath = (left: string, right: string): boolean => {
    return left.toLowerCase() === right.toLowerCase();
};

/** A service as the service dialog edits it. */
export interface IServiceValues {
    /** `[devs@]/path`. */
    path: string;
    enabled: boolean;
    published: boolean;
    protocol: "HTTP" | "HTTPS";
    comments: string;
    /** Null for the default ones a new service gets, `{}` for none. */
    options: JsonObject | null;
    metadata: JsonObject | null;
    authPath: string;
    authCompletedUrl: string;
    authCompletedUrlValidation: string;
    authCompletedPageContent: string;
}

/**
 * The options a new service starts with, as the shell gives them too
 * when a statement has none.
 */
export const DEFAULT_SERVICE_OPTIONS: JsonObject = {
    headers: {
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Headers":
            "Content-Type, Authorization, X-Requested-With, Origin, X-Auth-Token",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    },
    http: { allowedOrigin: "auto" },
    logging: {
        exceptions: true,
        request: { body: true, headers: true },
        response: { body: true, headers: true },
    },
    returnInternalErrorDetails: true,
};

/** `'text'`, or `DEFAULT` for none. */
const textOrDefault = (text: string): string => {
    return text === "" ? "DEFAULT" : quoteText(text);
};

/** The path users sign in at when a service names none. */
const DEFAULT_AUTH_PATH = "/authentication";

/**
 * @param values A new service.
 * @param addApps The names of the auth apps to link to it.
 * @param removeApps The ones to unlink.
 *
 * @returns Its option lines: what is the default is left out.
 */
const newServiceOptions = (
    values: IServiceValues,
    addApps: string[],
    removeApps: string[],
): string[] => {
    const authentication = [
        ...(values.authPath === "" || values.authPath === DEFAULT_AUTH_PATH
            ? [] : [`    PATH ${quoteText(values.authPath)}`]),
        ...(values.authCompletedUrl === ""
            ? [] : [`    REDIRECTION ${quoteText(values.authCompletedUrl)}`]),
        ...(values.authCompletedUrlValidation === ""
            ? [] : ["    VALIDATION "
                + quoteText(values.authCompletedUrlValidation)]),
        ...(values.authCompletedPageContent === ""
            ? [] : ["    PAGE CONTENT "
                + quoteText(values.authCompletedPageContent)]),
    ];

    return [
        ...(values.enabled ? [] : ["DISABLED"]),
        ...(values.published ? ["PUBLISHED"] : []),
        ...(values.protocol === "HTTPS"
            ? [] : [`PROTOCOL ${values.protocol}`]),
        ...(values.comments === ""
            ? [] : [`COMMENT ${quoteText(values.comments)}`]),
        ...(authentication.length === 0
            ? [] : ["AUTHENTICATION", ...authentication]),
        // Without the clause it gets the default ones; `{}` is none.
        ...(values.options === null
            || jsonText(values.options) === jsonText(DEFAULT_SERVICE_OPTIONS)
            ? [] : [`OPTIONS ${jsonText(values.options)}`]),
        ...(values.metadata === null
            ? [] : [`METADATA ${jsonText(values.metadata)}`]),
        ...authAppLines(addApps, removeApps),
    ];
};

const authAppLines = (addApps: string[], removeApps: string[]): string[] => {
    return [
        ...removeApps.map((name) => {
            return `REMOVE AUTH APP ${quoteText(name)} IF EXISTS`;
        }),
        ...addApps.map((name) => {
            return `ADD AUTH APP ${quoteText(name)}`;
        }),
    ];
};

/** An ALTER's: all of them, as one left out keeps its old value. */
const serviceOptions = (
    values: IServiceValues,
    addApps: string[],
    removeApps: string[],
): string[] => {
    return [
        values.enabled ? "ENABLED" : "DISABLED",
        values.published ? "PUBLISHED" : "UNPUBLISHED",
        `PROTOCOL ${values.protocol}`,
        `COMMENT ${quoteText(values.comments)}`,
        "AUTHENTICATION",
        `    PATH ${textOrDefault(values.authPath)}`,
        `    REDIRECTION ${textOrDefault(values.authCompletedUrl)}`,
        `    VALIDATION ${textOrDefault(values.authCompletedUrlValidation)}`,
        `    PAGE CONTENT ${textOrDefault(values.authCompletedPageContent)}`,
        `OPTIONS ${jsonText(values.options ?? {})}`,
        ...(values.metadata === null
            ? [] : [`METADATA ${jsonText(values.metadata)}`]),
        ...authAppLines(addApps, removeApps),
    ];
};

/**
 * @param values The new service.
 * @param authApps The names of the auth apps to link to it.
 * @param forScript Whether it is kept in a script that is run again and
 *        again: `CREATE OR REPLACE`, which a shell updates in place,
 *        keeping the service's id, its schemas and its auth app links.
 * @param removeApps The auth apps to unlink: a script's edit, as the links
 *        it does not name are kept.
 *
 * @returns `CREATE REST SERVICE`.
 */
export const createServiceSql = (
    values: IServiceValues,
    authApps: string[] = [],
    forScript = false,
    removeApps: string[] = [],
): string => {
    return statement(
        `${createRest(forScript)} SERVICE ${quoteServicePath(values.path)}`,
        newServiceOptions(values, authApps, removeApps));
};

/**
 * @param fullPath The service's path as it is now.
 * @param values Its new settings, its new path among them.
 * @param addApps The auth apps to link.
 * @param removeApps The auth apps to unlink.
 *
 * @returns `ALTER REST SERVICE`.
 */
export const alterServiceSql = (
    fullPath: string,
    values: IServiceValues,
    addApps: string[] = [],
    removeApps: string[] = [],
): string => {
    return statement(
        `ALTER REST SERVICE ${quoteServicePath(fullPath)}`,
        [
            ...(values.path === fullPath
                ? []
                : [`NEW REQUEST PATH ${quoteServicePath(values.path)}`]),
            ...serviceOptions(values, addApps, removeApps),
        ]);
};

/**
 * @param fullPath The service's full path.
 * @param name The auth app to link or unlink.
 * @param link Whether to link it.
 *
 * @returns The `ALTER REST SERVICE` that does it.
 */
export const linkAuthAppSql = (
    fullPath: string,
    name: string,
    link: boolean,
): string => {
    return `ALTER REST SERVICE ${quoteServicePath(fullPath)} `
        + `${link ? "ADD" : "REMOVE"} AUTH APP ${quoteText(name)};`;
};

/** `USE REST SERVICE`, which makes a service the session's current one. */
export const useServiceSql = (fullPath: string): string => {
    return `USE REST SERVICE ${quoteServicePath(fullPath)};`;
};

// --- schemas ----------------------------------------------------------

/** A REST schema as the schema dialog edits it. */
export interface ISchemaValues {
    servicePath: string;
    requestPath: string;
    dbSchema: string;
    enabled: EnabledState;
    requiresAuth: boolean;
    /** Null for the default, 25. */
    itemsPerPage: number | null;
    comments: string;
    options: JsonObject | null;
    metadata: JsonObject | null;
}

/** The page size of a REST schema that names none. */
export const DEFAULT_ITEMS_PER_PAGE = 25;

/**
 * @param options The options of a new REST schema or object.
 *
 * @returns Their clause; none without any, which is what a new one has.
 */
const newOptions = (options: JsonObject | null): string[] => {
    return options === null || Object.keys(options).length === 0
        ? [] : [`OPTIONS ${jsonText(options)}`];
};

/**
 * @param values A new REST schema.
 *
 * @returns Its option lines: what is the default is left out, but for the
 *          authentication, which is to be seen.
 */
const newSchemaOptions = (values: ISchemaValues): string[] => {
    return [
        ...(values.enabled === ENABLED_STATE.enabled
            ? [] : [enabledKeyword(values.enabled)]),
        values.requiresAuth
            ? "AUTHENTICATION REQUIRED" : "AUTHENTICATION NOT REQUIRED",
        ...(values.itemsPerPage === null
            || values.itemsPerPage === DEFAULT_ITEMS_PER_PAGE
            ? [] : [`ITEMS PER PAGE ${values.itemsPerPage}`]),
        ...(values.comments === ""
            ? [] : [`COMMENT ${quoteText(values.comments)}`]),
        ...newOptions(values.options),
        ...(values.metadata === null
            ? [] : [`METADATA ${jsonText(values.metadata)}`]),
    ];
};

/** An ALTER's: all of them, as one left out keeps its old value. */
const schemaOptions = (values: ISchemaValues): string[] => {
    return [
        enabledKeyword(values.enabled),
        values.requiresAuth
            ? "AUTHENTICATION REQUIRED" : "AUTHENTICATION NOT REQUIRED",
        `ITEMS PER PAGE ${values.itemsPerPage ?? DEFAULT_ITEMS_PER_PAGE}`,
        `COMMENT ${quoteText(values.comments)}`,
        `OPTIONS ${jsonText(values.options ?? {})}`,
        ...(values.metadata === null
            ? [] : [`METADATA ${jsonText(values.metadata)}`]),
    ];
};

/**
 * @param values Where a new REST schema goes, and what it is of.
 * @param forScript Whether it is kept in a script: `CREATE OR REPLACE`.
 *
 * @returns The first line of its `CREATE REST SCHEMA`.
 */
const createSchemaHead = (
    values: Pick<ISchemaValues, "servicePath" | "requestPath" | "dbSchema">,
    forScript: boolean,
): string => {
    return `${createRest(forScript)} SCHEMA `
        + `${quoteRequestPath(values.requestPath)} `
        + `ON SERVICE ${quoteServicePath(values.servicePath)} `
        + `FROM ${quoteIdentifier(values.dbSchema)}`;
};

/**
 * @param values The new REST schema.
 * @param forScript Whether it is kept in a script: `CREATE OR REPLACE`.
 *
 * @returns `CREATE REST SCHEMA`.
 */
export const createSchemaSql = (
    values: ISchemaValues,
    forScript = false,
): string => {
    return statement(createSchemaHead(values, forScript),
        newSchemaOptions(values));
};

/**
 * @param servicePath The service.
 * @param dbSchema A database schema.
 * @param requestPath The REST schema's path.
 * @param forScript Whether it is kept in a script: `CREATE OR REPLACE`.
 *
 * @returns The `CREATE REST SCHEMA` with the server's defaults, for a
 *          database schema an object is added from before it was.
 */
export const plainSchemaSql = (
    servicePath: string,
    dbSchema: string,
    requestPath: string,
    forScript = false,
): string => {
    return `${createSchemaHead({ servicePath, requestPath, dbSchema },
        forScript)};`;
};

/**
 * @param requestPath The schema's path as it is now.
 * @param values Its new settings; the service is the one it is on.
 *
 * @returns `ALTER REST SCHEMA`.
 */
export const alterSchemaSql = (
    requestPath: string,
    values: ISchemaValues,
): string => {
    return statement(
        `ALTER REST SCHEMA ${quoteRequestPath(requestPath)} `
        + `ON SERVICE ${quoteServicePath(values.servicePath)}`,
        [
            ...(values.requestPath === requestPath
                ? []
                : [`NEW REQUEST PATH ${quoteRequestPath(values.requestPath)}`]),
            `FROM ${quoteIdentifier(values.dbSchema)}`,
            ...schemaOptions(values),
        ]);
};

// --- REST objects -----------------------------------------------------

/** The settings of a REST object, beside its data mappings. */
export interface IObjectSettings {
    enabled: EnabledState;
    requiresAuth: boolean;
    /** Null for that of the REST schema. */
    itemsPerPage: number | null;
    /** The seconds a REST view's responses are cached, 0 for not at all;
     *  null to say nothing about it. */
    cacheTime: number | null;
    comments: string;
    /** `''` with autodetect off for none. */
    mediaType: string;
    autoDetectMediaType: boolean;
    format: "FEED" | "ITEM" | "MEDIA";
    /** `schema.procedure`; `''` for none. */
    authStoredProcedure: string;
    options: JsonObject | null;
    metadata: JsonObject | null;
}

/**
 * @param settings A REST object's settings.
 * @param routine Whether it is a procedure or function, which have no
 *                result format and pages of their own.
 * @param change What the statement does: `create` it, where what is the
 *               default or inherited from the REST schema is left out, but
 *               for the authentication, which is to be seen; `alter` it,
 *               where one left out keeps its old value; or `alterPaged`,
 *               the same for one that has a page size of its own.
 *
 * @returns Its option lines.
 */
export const objectOptions = (
    settings: IObjectSettings,
    routine: boolean,
    change: "create" | "alter" | "alterPaged" = "create",
): string[] => {
    const create = change === "create";
    const [schema, name] = splitQualified(settings.authStoredProcedure);

    return [
        ...(create && settings.enabled === ENABLED_STATE.enabled
            ? [] : [enabledKeyword(settings.enabled)]),
        settings.requiresAuth
            ? "AUTHENTICATION REQUIRED" : "AUTHENTICATION NOT REQUIRED",
        ...(routine || (settings.itemsPerPage === null
            && change !== "alterPaged")
            ? [] : [`ITEMS PER PAGE ${settings.itemsPerPage ?? "DEFAULT"}`]),
        ...(routine || settings.cacheTime === null
            ? [] : [settings.cacheTime === 0
                ? "NOCACHE" : `CACHE ${settings.cacheTime}`]),
        ...(create && settings.comments === ""
            ? [] : [`COMMENT ${quoteText(settings.comments)}`]),
        ...(settings.autoDetectMediaType
            ? ["MEDIA TYPE AUTODETECT"]
            : settings.mediaType === ""
                ? []
                : [`MEDIA TYPE ${quoteText(settings.mediaType)}`]),
        ...(routine || (create && settings.format === "FEED")
            ? [] : [`FORMAT ${settings.format}`]),
        ...(name === ""
            ? []
            : [`AUTHENTICATION PROCEDURE ${schema === ""
                ? quoteIdentifier(name)
                : qualifiedName(schema, name)}`]),
        ...(create
            ? newOptions(settings.options)
            : [`OPTIONS ${jsonText(settings.options ?? {})}`]),
        ...(settings.metadata === null
            ? [] : [`METADATA ${jsonText(settings.metadata)}`]),
    ];
};

/**
 * @param text `schema.name` or `name`.
 *
 * @returns The two parts; the schema `''` where there is none.
 */
export const splitQualified = (text: string): [string, string] => {
    const trimmed = text.trim();
    const dot = trimmed.indexOf(".");

    return dot < 0
        ? ["", trimmed]
        : [trimmed.slice(0, dot), trimmed.slice(dot + 1)];
};

/** Which REST object statement a database object needs. */
export const objectKeyword = (objectType: string): string => {
    switch (objectType) {
        case "PROCEDURE": {
            return "PROCEDURE";
        }

        case "FUNCTION": {
            return "FUNCTION";
        }

        default: {
            return "VIEW";
        }
    }
};

/**
 * @param objectType The REST object's type.
 * @param requestPath Its path.
 * @param servicePath The service it is on.
 * @param schemaPath The REST schema it is in.
 *
 * @returns `DROP REST VIEW|PROCEDURE|FUNCTION`.
 */
export const dropObjectSql = (
    objectType: string,
    requestPath: string,
    servicePath: string,
    schemaPath: string,
): string => {
    return `DROP REST ${objectKeyword(objectType)} `
        + `${quoteRequestPath(requestPath)} FROM SERVICE `
        + `${quoteServicePath(servicePath)} SCHEMA `
        + `${quoteRequestPath(schemaPath)};`;
};

// --- content sets -----------------------------------------------------

/** A content set's settings, as the content set dialog edits them. */
export interface IContentSetValues {
    servicePath: string;
    requestPath: string;
    enabled: EnabledState;
    requiresAuth: boolean;
    comments: string;
    options: JsonObject | null;
}

/**
 * @param requestPath The content set's path as it is now.
 * @param values Its new settings.
 * @param loadScripts Whether to (re)register its MRS scripts.
 *
 * @returns `ALTER REST CONTENT SET`.
 */
export const alterContentSetSql = (
    requestPath: string,
    values: IContentSetValues,
    loadScripts = false,
): string => {
    return statement(
        `ALTER REST CONTENT SET ${quoteRequestPath(requestPath)} `
        + `ON SERVICE ${quoteServicePath(values.servicePath)}`,
        [
            ...(values.requestPath === requestPath
                ? []
                : [`NEW REQUEST PATH ${quoteRequestPath(values.requestPath)}`]),
            enabledKeyword(values.enabled),
            values.requiresAuth
                ? "AUTHENTICATION REQUIRED" : "AUTHENTICATION NOT REQUIRED",
            `COMMENT ${quoteText(values.comments)}`,
            `OPTIONS ${jsonText(values.options ?? {})}`,
            ...(loadScripts ? ["LOAD TYPESCRIPT SCRIPTS"] : []),
        ]);
};

// --- auth apps --------------------------------------------------------

/** An auth app as the auth app dialog edits it. */
export interface IAuthAppValues {
    name: string;
    vendorId: string;
    vendorName: string;
    enabled: boolean;
    description: string;
    limitToRegisteredUsers: boolean;
    /** The role new users get; `''` for none. */
    defaultRole: string;
    appId: string;
    /** `''` keeps a stored secret. */
    appSecret: string;
    url: string;
}

/**
 * @param vendorId The vendor's id.
 * @param vendorName Its name.
 *
 * @returns How REST SQL names it: the `MRS` and `MARIADB` keywords for the
 *          built-in vendors, else its name as text.
 */
export const vendorClause = (vendorId: string, vendorName: string): string => {
    if (vendorId === MRS_VENDOR_ID) {
        return "MRS";
    }

    return vendorId === MARIADB_VENDOR_ID ? "MARIADB" : quoteText(vendorName);
};

const authAppOptions = (values: IAuthAppValues): string[] => {
    return [
        values.enabled ? "ENABLED" : "DISABLED",
        `COMMENT ${quoteText(values.description)}`,
        values.limitToRegisteredUsers
            ? "DO NOT ALLOW NEW USERS TO REGISTER"
            : "ALLOW NEW USERS TO REGISTER",
        ...(values.defaultRole === ""
            ? [] : [`DEFAULT ROLE ${quoteText(values.defaultRole)}`]),
        ...(values.appId === "" ? [] : [`APP ID ${quoteText(values.appId)}`]),
        ...(values.appSecret === ""
            ? [] : [`APP SECRET ${quoteText(values.appSecret)}`]),
        ...(values.url === "" ? [] : [`URL ${quoteText(values.url)}`]),
    ];
};

/**
 * @param values The new auth app.
 *
 * @returns `CREATE REST AUTH APP`.
 */
export const createAuthAppSql = (values: IAuthAppValues): string => {
    return statement(
        `CREATE REST AUTH APP ${quoteText(values.name)} VENDOR `
        + vendorClause(values.vendorId, values.vendorName),
        authAppOptions(values));
};

/**
 * @param name The app's name as it is now.
 * @param values Its new settings. The vendor cannot change.
 *
 * @returns `ALTER REST AUTH APP`.
 */
export const alterAuthAppSql = (
    name: string,
    values: IAuthAppValues,
): string => {
    return statement(
        `ALTER REST AUTH APP ${quoteText(name)}`,
        [
            ...(values.name === name
                ? [] : [`NEW NAME ${quoteText(values.name)}`]),
            ...authAppOptions(values),
        ]);
};

// --- users ------------------------------------------------------------

/** A REST user as the user dialog edits it. */
export interface IUserValues {
    name: string;
    authApp: string;
    /** `''` keeps the stored password. */
    password: string;
    email: string;
    vendorUserId: string;
    mappedUserId: string;
    loginPermitted: boolean;
    options: JsonObject | null;
    appOptions: JsonObject | null;
}

/** `'name'@'app'`. */
export const userRef = (name: string, authApp: string): string => {
    return `${quoteText(name)}@${quoteText(authApp)}`;
};

const userOptions = (values: IUserValues): string[] => {
    // The email and the two ids are columns of their own, which the shell
    // takes from these keys.
    const options: JsonObject = {
        ...(values.options ?? {}),
        email: values.email === "" ? null : values.email,
        vendor_user_id: values.vendorUserId === ""
            ? null : values.vendorUserId,
        mapped_user_id: values.mappedUserId === ""
            ? null : values.mappedUserId,
    };

    return [
        values.loginPermitted ? "ACCOUNT UNLOCK" : "ACCOUNT LOCK",
        ...(values.appOptions === null
            ? [] : [`APP OPTIONS ${jsonText(values.appOptions)}`]),
        `OPTIONS ${jsonText(options)}`,
    ];
};

/**
 * @param values The new user.
 *
 * @returns `CREATE REST USER`.
 */
export const createUserSql = (values: IUserValues): string => {
    return statement(
        `CREATE REST USER ${userRef(values.name, values.authApp)}`
        + (values.password === ""
            ? "" : ` IDENTIFIED BY ${quoteText(values.password)}`),
        userOptions(values));
};

/**
 * @param name The user's name as it is now; REST SQL cannot rename one.
 * @param values Its new settings.
 *
 * @returns `ALTER REST USER`.
 */
export const alterUserSql = (name: string, values: IUserValues): string => {
    return statement(
        `ALTER REST USER ${userRef(name, values.authApp)}`
        + (values.password === ""
            ? "" : ` IDENTIFIED BY ${quoteText(values.password)}`),
        userOptions(values));
};

/**
 * @param role The role's caption.
 * @param user The user's name.
 * @param authApp The user's auth app.
 * @param grant Whether to grant or revoke it.
 * @param servicePath The service the role is specific to; null or left
 *        out for a role of any service, such as `Full Access` - the shell
 *        looks a role up on the current service unless told otherwise.
 *
 * @returns `GRANT REST ROLE` or `REVOKE REST ROLE`.
 */
export const userRoleSql = (
    role: string,
    user: string,
    authApp: string,
    grant: boolean,
    servicePath: string | null = null,
): string => {
    const scope = servicePath === null
        ? "ON ANY SERVICE" : `ON SERVICE ${quoteServicePath(servicePath)}`;

    return grant
        ? `GRANT REST ROLE ${quoteText(role)} ${scope} TO `
        + `${userRef(user, authApp)};`
        : `REVOKE REST ROLE ${quoteText(role)} ${scope} FROM `
        + `${userRef(user, authApp)};`;
};

// --- dropping ---------------------------------------------------------

export const dropServiceSql = (fullPath: string): string => {
    return `DROP REST SERVICE ${quoteServicePath(fullPath)};`;
};

export const dropSchemaSql = (
    requestPath: string,
    servicePath: string,
): string => {
    return `DROP REST SCHEMA ${quoteRequestPath(requestPath)} FROM SERVICE `
        + `${quoteServicePath(servicePath)};`;
};

export const dropContentSetSql = (
    requestPath: string,
    servicePath: string,
): string => {
    return `DROP REST CONTENT SET ${quoteRequestPath(requestPath)} `
        + `FROM SERVICE ${quoteServicePath(servicePath)};`;
};

export const dropContentFileSql = (
    requestPath: string,
    servicePath: string,
    contentSetPath: string,
): string => {
    return `DROP REST CONTENT FILE ${quoteRequestPath(requestPath)} FROM `
        + `SERVICE ${quoteServicePath(servicePath)} CONTENT SET `
        + `${quoteRequestPath(contentSetPath)};`;
};

export const dropAuthAppSql = (name: string): string => {
    return `DROP REST AUTH APP ${quoteText(name)};`;
};

export const dropUserSql = (name: string, authApp: string): string => {
    return `DROP REST USER ${userRef(name, authApp)};`;
};

export const dropDaemonSql = (id: string): string => {
    return `DROP REST DAEMON ${quoteText(id)};`;
};
