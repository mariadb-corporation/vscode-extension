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

import { formatTime } from "../sql/executionService.js";
import { ObjectNotFoundError } from "../mcp/mariaDbApi.js";
import type { IListSchemasOptions, IMariaDbApi } from "../mcp/types.js";
import type { IActionRow } from "../webview/protocol.js";
import { counted, errorText } from "../text.js";

/**
 * Something that happened on one open connection: a `db.*` call that was
 * made on it, or its being opened or closed.
 *
 * The actions grid is the log of a connection's life, not only of the SQL
 * run on it, and this is what everything other than a run is reported as.
 */
export interface IActivityEvent {
    /** The connection URI it happened on. */
    connection: string;
    /** Which connection open on that URI: `1`, `2`, `UI Backend`. */
    label: string;
    /** The `db.*` tool that ran, with the arguments worth naming. */
    call: string;
    /** What it did, in the words the Actions column shows. */
    message: string;
    /** When it started. */
    when: Date;
    /** How long it took, in milliseconds. */
    elapsedMs: number;
    /** What went wrong, where the call failed. It replaces the message. */
    error?: string;
    /**
     * A call reported as it starts and again as it ends: both carry this,
     * so what it ended with replaces the row its start put up.
     */
    id?: string;
    /** Whether the call is still going; its time is not known yet. */
    pending?: boolean;
}

/** Where activity is reported to. */
export type ActivityReporter = (event: IActivityEvent) => void;

/**
 * What the calls made on no open connection are filed under - listing,
 * adding, editing, deleting and testing connections. It stands where a
 * connection URI would, which is how it becomes an entry of the panel's
 * connection picker; they are only reported where the user asked for it
 * (`mariadb.actions.logAllCalls`).
 */
export const GENERAL_ACTIONS = "General Actions";

/**
 * Turns an event into the row the actions grid shows it as.
 *
 * An event is a row of its own with nothing under it, which is what
 * `role: "event"` says: no twistie, and the Information column holds the
 * call rather than a statement or a run's summary.
 *
 * @param event What happened.
 * @param id An id no other action row has.
 *
 * @returns The row to put in the actions.
 */
export const activityRow = (
    event: IActivityEvent,
    id: string,
): IActionRow => {
    return {
        id,
        time: formatTime(event.when),
        connection: event.connection,
        connectionLabel: event.label,
        role: "event",
        // The Information column, where a statement row holds its SQL.
        statement: event.call,
        message: event.error ?? event.message,
        kind: event.pending === true ? "pending"
            : event.error === undefined ? "info" : "error",
        ...(event.pending === true ? {} : { elapsedMs: event.elapsedMs }),
    };
};

/** Numbers the calls reported as they start, across every logging API. */
let callCount = 0;

/**
 * @returns An id for a call reported as it starts, which what it ends
 *          with is reported under again.
 */
export const nextCallId = (): string => {
    callCount += 1;

    return `call${String(callCount)}`;
};

/** A call reported as it starts and again as it ends. */
export interface IReportedCall {
    /** The connection URI it is made on, or {@link GENERAL_ACTIONS}. */
    connection: string;
    /** Which connection open on it; "" for a general action. */
    label: string;
    /** The tool and its arguments, as the Information column shows it. */
    call: string;
    /** Says what it is doing, while it runs. */
    doing: string;
}

/**
 * Makes a call and reports it twice under one id: as it starts, pending,
 * and as it ends, with what it came to and how long it took - so a slow
 * one shows what it is waiting on, and its row is replaced, not added to.
 * Every producer of such rows goes through here.
 *
 * @param report Where to send what happened.
 * @param reported What the call is, and where it is filed.
 * @param describe Says what the answer was.
 * @param work The call itself.
 * @param answered Says what a failure means where it is an answer rather
 *                 than an error ("No table x.y"); undefined for an error.
 *
 * @returns Whatever the call returned; a failure is raised again.
 */
export const reportCall = async <T>(
    report: ActivityReporter,
    reported: IReportedCall,
    describe: (value: T) => string,
    work: () => Promise<T>,
    answered?: (error: unknown) => string | undefined,
): Promise<T> => {
    const { doing, ...where } = reported;
    const event = { ...where, when: new Date(), id: nextCallId() };
    const elapsed = (): number => { return Date.now() - event.when.getTime(); };
    report({ ...event, elapsedMs: 0, message: doing, pending: true });

    try {
        const value = await work();
        report({ ...event, elapsedMs: elapsed(), message: describe(value) });

        return value;
    } catch (error) {
        const answer = answered?.(error);
        report({ ...event, elapsedMs: elapsed(),
            ...(answer === undefined
                ? { message: "", error: errorText(error) }
                : { message: answer }) });

        throw error;
    }
};

/**
 * The arguments of a call as the Information column shows them, the ones
 * not given left out: `uri, kind=gui`. A `uri` is shown bare, as the first
 * argument of the tools that take one.
 *
 * @param args The arguments, by name.
 *
 * @returns Them, joined.
 */
export const callArguments = (args: Record<string, unknown>): string => {
    return Object.entries(args)
        .filter(([, value]) => { return value !== undefined; })
        .map(([name, value]) => {
            return name === "uri" ? String(value) : `${name}=${String(value)}`;
        })
        .join(", ");
};

/**
 * Times a call made on no open connection: put up as it starts, pending,
 * and replaced with what it came to as it ends.
 *
 * @param call The tool and its arguments, never a password.
 * @param doing Says what it is doing, while it runs.
 * @param describe Says what the answer was.
 * @param work The call itself.
 *
 * @returns Whatever the call returned.
 */
export type GeneralWatcher = <T>(
    call: string,
    doing: string,
    describe: (value: T) => string,
    work: () => Promise<T>,
) => Promise<T>;

/**
 * Builds what reports a call made on no open connection under
 * {@link GENERAL_ACTIONS}, where that is asked for: the connection list
 * and what changes it, and the sandbox tools. Both wrappers use it, so a
 * general action reads the same whichever API made it.
 *
 * @param report Where to send what happened.
 * @param logAllCalls Whether such calls are reported. Read on every call,
 *                    since the setting behind it can change.
 *
 * @returns The watcher.
 */
export const createGeneralWatcher = (
    report: ActivityReporter,
    logAllCalls: () => boolean,
): GeneralWatcher => {
    return async <T>(
        call: string,
        doing: string,
        describe: (value: T) => string,
        work: () => Promise<T>,
    ): Promise<T> => {
        return logAllCalls()
            ? await reportCall(report,
                { connection: GENERAL_ACTIONS, label: "", call, doing },
                describe, work)
            : await work();
    };
};

/**
 * An answer the caller asked in order to find out - "there is no such
 * table", which is how a SELECT's source turns out to be a view - is
 * reported as the answer it is, not as a failure of the connection. The
 * caller still gets the error.
 *
 * @param error What a call failed with.
 *
 * @returns What it answered, or undefined for a failure.
 */
const notFound = (error: unknown): string | undefined => {
    return error instanceof ObjectNotFoundError
        ? `No ${error.objectType} ${error.schemaName}.${error.objectName}`
        : undefined;
};

/** What resolves an open connection's UUID back to what it is called. */
export type SessionLookup = (
    connectionId: string,
) => { uri: string; label: string } | undefined;

/**
 * The arguments a listing is called with, as `callArguments` shows them:
 * those the API sends, by the names it sends them under.
 *
 * @param options What was asked for; undefined for the whole listing.
 *
 * @returns Them, by name, undefined where they are not sent.
 */
const listArguments = (
    options: IListSchemasOptions | undefined,
): Record<string, unknown> => {
    return {
        name_prefix: options?.namePrefix || undefined,
        limit: options?.limit,
        offset: options?.offset || undefined,
        include_system_schemas:
            options?.includeSystemSchemas === false ? false : undefined,
    };
};

/**
 * Wraps the database API so that every call made on an open connection is
 * reported as it happens.
 *
 * Only the calls that browse a connection are wrapped. The two that open
 * and close one are reported by the `ConnectionManager`, which is what
 * knows the connection by name at that point, and running SQL reports
 * itself: a run is a whole tree of rows - the statements, their times and
 * what each one came to - which no wrapper could produce from a call and
 * its return value.
 *
 * The calls made on no open connection - the connection list and what
 * changes it - are reported too where `logAllCalls` says so, under
 * {@link GENERAL_ACTIONS}. They are off by default because the list is read
 * often: every tree refresh and every look at the panel's picker. A
 * password never appears in what is reported.
 *
 * @param api The API to wrap.
 * @param sessionOf Resolves a connection UUID to the connection it is.
 * @param report Where to send what happened.
 * @param logAllCalls Whether the calls on no connection are reported. Read
 *                    on every call, since the setting behind it can change.
 *
 * @returns The same API, reporting as it goes.
 */
export const createLoggingApi = (
    api: IMariaDbApi,
    sessionOf: SessionLookup,
    report: ActivityReporter,
    logAllCalls: () => boolean = () => { return false; },
): IMariaDbApi => {
    const watchGeneral = createGeneralWatcher(report, logAllCalls);

    /**
     * Times one call and reports what it did.
     *
     * The connection is resolved before the call rather than after it,
     * because a call that closes it - or one that outlives a close
     * running beside it - would otherwise have nothing left to report on.
     *
     * Where every call is reported, it is put up as it starts, pending,
     * and that row replaced with what it came to: a slow one shows what
     * it is waiting on rather than turning up once it is over.
     *
     * @param connectionId The connection the call is made on.
     * @param call The `db.*` tool, as the Information column shows it.
     * @param doing Says what it is doing, while it runs.
     * @param describe Says what the answer was, once there is one.
     * @param work The call itself.
     *
     * @returns Whatever the call returned.
     */
    const watch = async <T>(
        connectionId: string,
        call: string,
        doing: string,
        describe: (value: T) => string,
        work: () => Promise<T>,
    ): Promise<T> => {
        const session = sessionOf(connectionId);
        if (session === undefined) {
            return await work();
        }
        // Browsing is not something done to the connection, and the
        // Actions tab is for what was done: it is reported only where
        // every call is asked for, or where it failed.
        if (logAllCalls()) {
            return await reportCall(report,
                { connection: session.uri, label: session.label, call, doing },
                describe, work, notFound);
        }
        const when = new Date();
        try {
            return await work();
        } catch (error) {
            if (notFound(error) === undefined) {
                report({ connection: session.uri, label: session.label,
                    call, when, elapsedMs: Date.now() - when.getTime(),
                    message: "", error: errorText(error) });
            }

            throw error;
        }
    };

    return {
        // Not connection scoped: these work on the configured list, not
        // on anything that is open, so they are no part of a connection's
        // log - only of the general one, where that is kept.
        listConnections: (kind) => {
            return watchGeneral(
                `db.list_connections(${callArguments({ kind })})`,
                "Listing the connections",
                (uris) => {
                    return `Listed ${counted(uris.length, "connection")}`;
                },
                () => { return api.listConnections(kind); },
            );
        },
        listConnectionEntries: (kind) => {
            // `kind=all` for both lists at once.
            return watchGeneral(
                `db.list_connections(${callArguments({ kind })})`,
                "Listing the connections",
                (entries) => {
                    return `Listed ${counted(entries.length, "connection")}`;
                },
                () => { return api.listConnectionEntries(kind); },
            );
        },
        addConnection: (uri, password, kind, verify, details) => {
            return watchGeneral(
                `db.add_connection(${callArguments({
                    uri, kind, verify, ...details,
                })})`,
                `Storing ${uri}`,
                (stored) => { return `Stored ${stored}`; },
                () => {
                    return api.addConnection(
                        uri, password, kind, verify, details);
                },
            );
        },
        deleteConnection: (uri, kind) => {
            return watchGeneral(
                `db.delete_connection(${callArguments({ uri, kind })})`,
                `Deleting ${uri}`,
                (deleted) => { return `Deleted ${deleted}`; },
                () => { return api.deleteConnection(uri, kind); },
            );
        },
        testConnection: (uri, password) => {
            return watchGeneral(
                `db.test_connection(${callArguments({ uri })})`,
                `Testing ${uri}`,
                (answer) => { return answer; },
                () => { return api.testConnection(uri, password); },
            );
        },
        updateConnection: (uri, newUri, kind, newKind, password, newDetails) => {
            return watchGeneral(
                `db.update_connection(${callArguments({
                    uri,
                    new_uri: newUri,
                    kind,
                    new_kind: newKind,
                    // Whether one was given, never what it is.
                    password: password === undefined ? undefined : "***",
                    new_path: newDetails?.path,
                    new_caption: newDetails?.caption,
                    new_color: newDetails?.color,
                })})`,
                `Updating ${uri}`,
                (updated) => { return `Updated ${updated}`; },
                () => {
                    return api.updateConnection(
                        uri, newUri, kind, newKind, password, newDetails);
                },
            );
        },

        // Reported by the manager, which knows what the connection is
        // called: `connect` before there is a UUID to look one up by, and
        // `close` after there is no longer a connection to look up.
        connect: (uri) => { return api.connect(uri); },
        close: (connectionId) => { return api.close(connectionId); },

        listSchemas: (connectionId, options) => {
            return watch(
                connectionId,
                `db.list_schemas(${callArguments(listArguments(options))})`,
                "Listing the schemas",
                (schemas) => {
                    return `Listed ${counted(schemas.length, "schema")}`;
                },
                () => { return api.listSchemas(connectionId, options); },
            );
        },

        listObjects: (connectionId, schemaName, objectType, options) => {
            // Several types at once (the language server's listings) are
            // objects; every single type pluralizes with an s.
            const noun = typeof objectType === "string"
                && objectType !== "all" ? objectType : "object";
            const types = typeof objectType === "string" ? objectType
                : objectType.join("+");

            return watch(
                connectionId,
                `db.list_objects(${[schemaName, types,
                    callArguments({
                        ...listArguments(options),
                        object_names: options?.objectNames === undefined
                            ? undefined
                            : counted(options.objectNames.length, "name"),
                    })]
                    .filter(Boolean).join(", ")})`,
                `Listing the ${noun}s in ${schemaName}`,
                (objects) => {
                    return `Listed ${counted(objects.length, noun)}`
                        + ` in ${schemaName}`;
                },
                () => {
                    return api.listObjects(connectionId, schemaName,
                        objectType, options);
                },
            );
        },

        getObjectDetails: (
            connectionId,
            schemaName,
            objectName,
            objectType,
        ) => {
            return watch(
                connectionId,
                `db.get_object_details(${schemaName}, ${objectName}, `
                + `${objectType})`,
                `Describing the ${objectType} ${schemaName}.${objectName}`,
                () => {
                    return `Described the ${objectType} `
                        + `${schemaName}.${objectName}`;
                },
                () => {
                    return api.getObjectDetails(connectionId, schemaName,
                        objectName, objectType);
                },
            );
        },

        getSchemaColumns: (connectionId, schemaName, options) => {
            return watch(
                connectionId,
                // How many names, not the names: there may be a hundred.
                `db.get_schema_columns(${[schemaName, callArguments({
                    object_names: options?.objectNames?.length,
                    ...listArguments(options),
                })].filter(Boolean).join(", ")})`,
                `Reading the columns of ${schemaName}`,
                (read) => {
                    // Passed on as it comes, so not taken to have objects:
                    // a throw here would fail a call that worked.
                    const objects: unknown = read.objects;
                    const count = Array.isArray(objects) ? objects.length : 0;

                    return `Read ${counted(count, "object")} `
                        + `of ${schemaName}`;
                },
                () => {
                    return api.getSchemaColumns(connectionId, schemaName,
                        options);
                },
            );
        },

        hasTool: (name) => { return api.hasTool(name); },

        // Reported as a run, by the execution service.
        executeScript: (connectionId, sqlScript, stopOnError, limit,
            options) => {
            return api.executeScript(
                connectionId, sqlScript, stopOnError, limit, options);
        },
        // Reported by the result view, as the page it fetched.
        executeSql: (connectionId, sql, page) => {
            return api.executeSql(connectionId, sql, page);
        },
    };
};
