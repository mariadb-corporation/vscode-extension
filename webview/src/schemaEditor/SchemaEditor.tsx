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
 * The schema editor's page: a schema's name, its default character set
 * and collation and its comment, and below them the SQL preview of what
 * Apply runs, as the table editor's, with Cancel and Apply. A new schema
 * starts on its name; one that is there keeps it, as MariaDB cannot
 * rename a schema.
 */

import { useEffect, useMemo, useRef, useState } from "preact/hooks";

import type {
    SchemaEditorHostMessage,
    SchemaEditorWebviewMessage,
} from "../../../src/schemaEditor/schemaEditorProtocol.js";
import {
    charsetsOf,
    collationsOf,
    EMPTY_SCHEMA_FIELDS,
    SCHEMA_COMMENT_LENGTH,
    SCHEMA_NAME_LENGTH,
    schemaProblems,
    schemaStatements,
    scriptOf,
    type ISchemaEditorData,
    type ISchemaFields,
} from "../../../src/schemaEditor/schemaFields.js";
import { post } from "../vscodeApi.js";

/** Why a schema's name field is disabled. */
const NO_RENAME = "MariaDB cannot rename a schema.";

/** The page. */
export const SchemaEditor = (): preact.JSX.Element => {
    const [data, setData] = useState<ISchemaEditorData | undefined>();
    const [loadError, setLoadError] = useState<string | undefined>();
    const [fields, setFields] = useState<ISchemaFields>(EMPTY_SCHEMA_FIELDS);
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<string | undefined>();
    const [previewOpen, setPreviewOpen] = useState(true);
    // Whether the name was typed in: an empty one is no problem before.
    const [touched, setTouched] = useState(false);
    const name = useRef<HTMLInputElement>(null);

    const send = (message: SchemaEditorWebviewMessage): void => {
        post(message);
    };

    useEffect(() => {
        const onMessage = (
            event: MessageEvent<SchemaEditorHostMessage>,
        ): void => {
            const message = event.data;
            switch (message.type) {
                case "load": {
                    setData(message.data);
                    setFields(message.data.original ?? EMPTY_SCHEMA_FIELDS);
                    setLoadError(undefined);
                    break;
                }

                case "loadFailed": {
                    setLoadError(message.message);
                    break;
                }

                case "applyFailed": {
                    setFailure(message.message);
                    break;
                }

                case "busy": {
                    setBusy(message.busy);
                    break;
                }

                default:
            }
        };
        window.addEventListener("message", onMessage);
        send({ type: "ready" });

        return () => { window.removeEventListener("message", onMessage); };
    }, []);

    const isNew = data !== undefined && data.original === undefined;

    // A new schema starts on its name, for it to be typed at once; one
    // that is there on its character set, the first field to change.
    useEffect(() => {
        if (data === undefined) {
            return undefined;
        }
        const focusFirst = (): void => {
            (isNew ? name.current
                : document.getElementById("schema-charset"))?.focus();
        };
        focusFirst();
        // Again once the webview itself gets the focus, while nothing in
        // it has it: VS Code may focus a new panel's frame only after the
        // page loaded.
        const onFocus = (): void => {
            if (document.activeElement === null
                || document.activeElement === document.body) {
                focusFirst();
            }
        };
        window.addEventListener("focus", onFocus);

        return () => { window.removeEventListener("focus", onFocus); };
    }, [data]);

    const original = data?.original;
    const problems = useMemo(() => {
        return schemaProblems(fields, original);
    }, [fields, original]);
    const statements = useMemo(() => {
        return data === undefined || (isNew && fields.name === "")
            ? [] : schemaStatements(fields, original);
    }, [data, fields, original]);
    const charsets = useMemo(() => {
        const listed = charsetsOf(data?.collations ?? []);
        const own = original?.charset ?? "";

        // The schema's own, even where the server lists none for it.
        return own === "" || listed.includes(own) ? listed
            : [...listed, own].sort();
    }, [data]);
    const collations = useMemo(() => {
        const listed = collationsOf(data?.collations ?? [], fields.charset);
        const own = original?.charset === fields.charset
            ? original.collation : "";

        return own === "" || listed.includes(own) ? listed
            : [...listed, own].sort();
    }, [data, fields.charset]);

    if (data === undefined) {
        return (
            <div class="table-editor schema-editor loading">
                {loadError === undefined ? "Reading the server…" : (
                    <div class="outcome failed">
                        {loadError}
                        <span class="spacer" />
                        <button type="button" class="ghost"
                            onClick={() => { send({ type: "cancel" }); }}>
                            Close
                        </button>
                    </div>
                )}
            </div>
        );
    }

    const change = (changed: Partial<ISchemaFields>): void => {
        setFailure(undefined);
        setFields({ ...fields, ...changed });
    };
    const dirty = statements.length > 0;
    // An empty name is said only once it was typed in, or Apply tried.
    const shown = isNew && fields.name === "" && !touched ? [] : problems;
    const ready = dirty && problems.length === 0;
    const sql = scriptOf(statements);
    const apply = (): void => {
        setTouched(true);
        if (!ready || busy) {
            return;
        }
        setFailure(undefined);
        // Busy at once: a second click sends no second Apply before the
        // panel's busy comes back.
        setBusy(true);
        send({ type: "apply", fields });
    };
    const onKeyDown = (event: KeyboardEvent): void => {
        if (event.key === "Escape") {
            send({ type: "cancel" });
        } else if (event.key === "Enter"
            && event.target instanceof HTMLInputElement) {
            event.preventDefault();
            apply();
        }
    };
    const serverDefault = data.serverCharset === "" ? "Server default"
        : `Server default (${data.serverCharset})`;
    const charsetDefault = fields.charset === ""
        ? (data.serverCollation === "" ? "Server default"
            : `Server default (${data.serverCollation})`)
        : "Default of the character set";

    return (
        <div class="table-editor schema-editor" onKeyDown={onKeyDown}>
            <div class="schema-fields">
                <label class="field-label" for="schema-name">
                    Schema Name
                </label>
                <input id="schema-name" ref={name}
                    class="text-field schema-name"
                    value={fields.name} spellcheck={false}
                    maxLength={SCHEMA_NAME_LENGTH}
                    placeholder="Enter schema name…"
                    disabled={!isNew}
                    data-tooltip={isNew ? undefined : NO_RENAME}
                    onInput={(event) => {
                        setTouched(true);
                        change({ name: event.currentTarget.value });
                    }} />
                {!isNew && <span class="hint">{NO_RENAME}</span>}

                <label class="field-label" for="schema-charset">
                    Character Set
                </label>
                <select id="schema-charset" value={fields.charset}
                    onChange={(event) => {
                        // Another character set's collations are its own.
                        change({ charset: event.currentTarget.value,
                            collation: "" });
                    }}>
                    {isNew && <option value="">{serverDefault}</option>}
                    {charsets.map((charset) => {
                        return (
                            <option key={charset} value={charset}>
                                {charset}
                            </option>
                        );
                    })}
                </select>

                <label class="field-label" for="schema-collation">
                    Collation
                </label>
                <select id="schema-collation" value={fields.collation}
                    disabled={fields.charset === ""}
                    onChange={(event) => {
                        change({ collation: event.currentTarget.value });
                    }}>
                    <option value="">{charsetDefault}</option>
                    {collations.map((collation) => {
                        return (
                            <option key={collation} value={collation}>
                                {collation}
                            </option>
                        );
                    })}
                </select>

                {data.commentSupported && (
                    <>
                        <label class="field-label" for="schema-comment">
                            Comment
                        </label>
                        <input id="schema-comment" class="text-field"
                            value={fields.comment}
                            maxLength={SCHEMA_COMMENT_LENGTH}
                            placeholder="Add comment…"
                            onInput={(event) => {
                                change({ comment: event.currentTarget.value });
                            }} />
                    </>
                )}
            </div>
            <section class={previewOpen ? "sql-preview open" : "sql-preview"}>
                <div class="sql-preview-header">
                    <button type="button" class="ghost toggle"
                        onClick={() => { setPreviewOpen(!previewOpen); }}>
                        <span class={`codicon codicon-chevron-${previewOpen
                            ? "down" : "right"}`} />
                        SQL Preview
                    </button>
                    <span class={ready ? "badge ready" : "badge"}>
                        {shown.length > 0 ? "Not ready" : !dirty
                            ? (isNew ? "No name yet" : "No changes")
                            : `${statements.length} statement${
                                statements.length === 1 ? "" : "s"}`}
                    </span>
                    <span class="spacer" />
                    <button type="button" class="ghost" disabled={sql === ""}
                        onClick={() => {
                            void navigator.clipboard.writeText(sql);
                        }}>
                        <span class="codicon codicon-copy" />Copy SQL
                    </button>
                    <button type="button" class="ghost"
                        onClick={() => { send({ type: "cancel" }); }}>
                        Cancel
                    </button>
                    <button type="button" class="primary"
                        disabled={!ready || busy} onClick={apply}>
                        {busy ? "Applying…" : "Apply"}
                    </button>
                </div>
                {previewOpen && (
                    <div class="sql-preview-body">
                        {shown.map((problem) => {
                            return (
                                <div key={problem} class="warning">
                                    {problem}
                                </div>
                            );
                        })}
                        {failure !== undefined && (
                            <div class="outcome failed">{failure}</div>
                        )}
                        {sql !== "" ? <pre class="sql">{sql}</pre> : (
                            <div class="muted">
                                {isNew ? "Name the schema to see its "
                                    + "CREATE SCHEMA." : "No changes."}
                            </div>
                        )}
                    </div>
                )}
            </section>
        </div>
    );
};
