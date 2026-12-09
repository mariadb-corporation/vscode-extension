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

import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import {
    objectNameProblem,
    SCRIPT_KIND_LABELS,
    type INewObjectForm,
    type INewObjectValues,
} from "../../src/objectScripts/objectScriptFields.js";

/** What the form was filled in with, kept while its tab is not on show. */
export interface INewObjectDraft extends INewObjectValues {
    /** Whether the name was typed in: its problem shows only then. */
    touched: boolean;
}

/**
 * @param form A form.
 *
 * @returns What it starts with.
 */
export const initialDraft = (form: INewObjectForm): INewObjectDraft => {
    return {
        name: "",
        schema: form.schema ?? form.schemas?.[0] ?? "",
        template: form.template,
        language: form.languages[0] ?? "SQL",
        ...form.tables === undefined ? {} : { table: form.tables[0] ?? "" },
        touched: false,
    };
};

/**
 * @param form A form.
 * @param draft What it was filled in with.
 *
 * @returns Why Open Editor cannot go ahead, or undefined.
 */
export const draftProblem = (form: INewObjectForm,
    draft: INewObjectDraft): string | undefined => {
    const what = SCRIPT_KIND_LABELS[form.kind].toLowerCase();
    if (draft.schema === "") {
        return "Pick the schema it goes into.";
    }
    if (form.kind === "trigger" && (draft.table ?? "") === "") {
        return form.tables?.length === 0
            ? `Schema ${draft.schema} has no table for a trigger to be on.`
            : "Pick the table the trigger is on.";
    }

    return objectNameProblem(draft.name, what);
};

/**
 * @param form The form.
 *
 * @returns The hint under the name.
 */
const nameHint = (form: INewObjectForm): string => {
    const what = SCRIPT_KIND_LABELS[form.kind].toLowerCase();
    const shared = form.kind === "view" || form.kind === "sequence"
        ? " Tables, views and sequences share their names." : "";

    return `The name of the new ${what}: one the schema does not have `
        + `yet.${shared} At most 64 characters.`;
};

/**
 * A New <Object> form, a tab of the panel: the name, and what the script
 * is made from. Open Editor asks msm for the script and opens it in a new
 * SQL editor, the cursor where the body is written.
 *
 * @param props What it shows and does.
 * @param props.form The form.
 * @param props.draft What it was filled in with.
 * @param props.focusRequest Counts the requests to focus the name.
 * @param props.busy Whether Open Editor is under way.
 * @param props.error Why the last Open Editor failed.
 * @param props.onChange Takes what it is filled in with now.
 * @param props.onSubmit Open Editor.
 * @param props.onCancel Cancel.
 *
 * @returns The form.
 */
export const NewObjectForm = (props: {
    form: INewObjectForm;
    draft: INewObjectDraft;
    focusRequest: number;
    busy: boolean;
    error?: string;
    onChange: (draft: INewObjectDraft) => void;
    onSubmit: () => void;
    onCancel: () => void;
}): JSX.Element => {
    const { form, draft } = props;
    const nameInput = useRef<HTMLInputElement>(null);
    const [submitted, setSubmitted] = useState(false);

    // The name is what is typed first: focused on opening and whenever
    // the form is asked for again.
    useEffect(() => {
        nameInput.current?.focus();
        nameInput.current?.select();
    }, [props.focusRequest, form.id]);

    const problem = draftProblem(form, draft);
    const nameProblem = objectNameProblem(draft.name,
        SCRIPT_KIND_LABELS[form.kind].toLowerCase());
    const showNameProblem = nameProblem !== undefined
        && (draft.touched || submitted);
    const update = (change: Partial<INewObjectDraft>): void => {
        props.onChange({ ...draft, ...change });
    };
    const submit = (): void => {
        setSubmitted(true);
        if (problem === undefined && !props.busy) {
            props.onSubmit();
        }
    };

    return (
        <form
            class="newObjectForm"
            onSubmit={(event) => {
                event.preventDefault();
                submit();
            }}
            onKeyDown={(event) => {
                if (event.key === "Escape") {
                    event.preventDefault();
                    props.onCancel();
                }
            }}
        >
            <div class="newObjectFields">
                <label class="field">
                    <span class="field-caption">
                        {SCRIPT_KIND_LABELS[form.kind]} Name
                    </span>
                    <input
                        ref={nameInput}
                        type="text"
                        class={showNameProblem ? "invalid" : undefined}
                        value={draft.name}
                        spellcheck={false}
                        disabled={props.busy}
                        onInput={(event) => {
                            update({
                                name: (event.target as HTMLInputElement).value,
                                touched: true,
                            });
                        }}
                    />
                    <span class="field-hint">
                        {showNameProblem ? nameProblem : nameHint(form)}
                    </span>
                </label>

                {form.schema === undefined
                    ? (
                        <label class="field">
                            <span class="field-caption">Schema</span>
                            <select
                                value={draft.schema}
                                disabled={props.busy}
                                onChange={(event) => {
                                    update({ schema: (event.target as
                                        HTMLSelectElement).value });
                                }}
                            >
                                {(form.schemas ?? []).map((schema) => {
                                    return (
                                        <option key={schema} value={schema}>
                                            {schema}
                                        </option>
                                    );
                                })}
                            </select>
                            <span class="field-hint">
                                The schema the{" "}
                                {SCRIPT_KIND_LABELS[form.kind].toLowerCase()}
                                {" "}goes into.
                            </span>
                        </label>
                    )
                    : (
                        <div class="field">
                            <span class="field-caption">Schema</span>
                            <span class="fixedValue">{form.schema}</span>
                            <span class="field-hint">
                                The schema the{" "}
                                {SCRIPT_KIND_LABELS[form.kind].toLowerCase()}
                                {" "}goes into.
                            </span>
                        </div>
                    )}

                {form.tables !== undefined && (
                    <label class="field">
                        <span class="field-caption">Table</span>
                        <select
                            value={draft.table}
                            disabled={props.busy || form.tables.length === 0}
                            onChange={(event) => {
                                update({ table: (event.target as
                                    HTMLSelectElement).value });
                            }}
                        >
                            {form.tables.map((table) => {
                                return (
                                    <option key={table} value={table}>
                                        {table}
                                    </option>
                                );
                            })}
                        </select>
                        <span class="field-hint">
                            {form.tables.length === 0
                                ? "The schema has no table for a trigger "
                                + "to be on."
                                : "The table whose changed rows fire the "
                                + "trigger."}
                        </span>
                    </label>
                )}

                {form.languages.length > 1 && (
                    <label class="field">
                        <span class="field-caption">Language</span>
                        <select
                            value={draft.language}
                            disabled={props.busy}
                            onChange={(event) => {
                                update({ language: (event.target as
                                    HTMLSelectElement).value });
                            }}
                        >
                            {form.languages.map((language) => {
                                return (
                                    <option key={language} value={language}>
                                        {language}
                                    </option>
                                );
                            })}
                        </select>
                        <span class="field-hint">
                            The language its body is written in.
                        </span>
                    </label>
                )}

                <label class="field">
                    <span class="field-caption">Template</span>
                    <select
                        value={draft.template}
                        disabled={props.busy}
                        onChange={(event) => {
                            update({ template: (event.target as
                                HTMLSelectElement).value });
                        }}
                    >
                        {form.templates.map((template) => {
                            return (
                                <option key={template.id} value={template.id}>
                                    {template.label}
                                </option>
                            );
                        })}
                    </select>
                    <span class="field-hint">
                        What the script starts from. Clone one in the Object
                        Templates view to make your own.
                    </span>
                </label>

                {form.query !== undefined && (
                    <div class="field wideField">
                        <span class="field-caption">Statement</span>
                        <pre class="queryPreview">{form.query}</pre>
                        <span class="field-hint">
                            The SELECT the view is made of.
                        </span>
                    </div>
                )}
            </div>

            {props.error !== undefined && (
                <p class="formError" role="alert">{props.error}</p>
            )}

            <div class="formButtons">
                <button
                    type="button"
                    class="secondary"
                    disabled={props.busy}
                    onClick={props.onCancel}
                >
                    Cancel
                </button>
                <button
                    type="submit"
                    class="primary"
                    disabled={props.busy || (submitted && problem !== undefined)}
                    title={submitted ? problem : undefined}
                >
                    Open Editor
                </button>
            </div>
        </form>
    );
};
