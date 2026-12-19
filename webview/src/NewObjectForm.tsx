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
    BUILT_IN_TEMPLATE,
    objectNameProblem,
    SCRIPT_KIND_LABELS,
    templatesFor,
    type INewObjectForm,
    type INewObjectValues,
} from "../../src/objectScripts/objectScriptFields.js";
import { Field } from "./dialogParts.js";
import { SqlCode } from "./SqlCode.js";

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
 * @param nameProblem What is wrong with its name, if anything.
 *
 * @returns Why Open Editor cannot go ahead, or undefined.
 */
const draftProblem = (form: INewObjectForm, draft: INewObjectDraft,
    nameProblem: string | undefined): string | undefined => {
    if (draft.schema === "") {
        return "Pick the schema it goes into.";
    }
    if (form.kind === "trigger" && (draft.table ?? "") === "") {
        return form.tables?.length === 0
            ? `Schema ${draft.schema} has no table for a trigger to be on.`
            : "Pick the table the trigger is on.";
    }

    return nameProblem;
};

/**
 * @param form The form.
 * @param what What it makes, in lower case.
 *
 * @returns The hint under the name.
 */
const nameHint = (form: INewObjectForm, what: string): string => {
    const shared = form.kind === "view" || form.kind === "sequence"
        ? " Tables, views and sequences share their names." : "";

    return `The name of the new ${what}: one the schema does not have `
        + `yet.${shared} At most 64 characters.`;
};

/**
 * A drop-down of the form's.
 *
 * @param props What it offers.
 * @param props.value The one picked.
 * @param props.options Each option's value and label.
 * @param props.disabled Whether it can be changed.
 * @param props.onPick Takes the one picked.
 *
 * @returns The drop-down.
 */
const Choice = (props: {
    value: string | undefined;
    options: ReadonlyArray<{ id: string; label: string }>;
    disabled: boolean;
    onPick: (value: string) => void;
}): JSX.Element => {
    return (
        <select
            value={props.value}
            disabled={props.disabled}
            onChange={(event) => {
                props.onPick((event.target as HTMLSelectElement).value);
            }}
        >
            {props.options.map((option) => {
                return (
                    <option key={option.id} value={option.id}>
                        {option.label}
                    </option>
                );
            })}
        </select>
    );
};

/**
 * @param values Values.
 *
 * @returns Them as options, each its own label.
 */
const optionsOf = (values: readonly string[]): Array<{ id: string;
    label: string; }> => {
    return values.map((value) => { return { id: value, label: value }; });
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

    const label = SCRIPT_KIND_LABELS[form.kind];
    const what = label.toLowerCase();
    const nameProblem = objectNameProblem(draft.name, what);
    const problem = draftProblem(form, draft, nameProblem);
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
                <Field
                    caption={`${label} Name`}
                    hint={showNameProblem ? nameProblem : nameHint(form, what)}
                >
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
                </Field>

                <Field caption="Schema" hint={`The schema the ${what} goes into.`}>
                    {form.schema === undefined
                        ? (
                            <Choice
                                value={draft.schema}
                                options={optionsOf(form.schemas ?? [])}
                                disabled={props.busy}
                                onPick={(schema) => { update({ schema }); }}
                            />
                        )
                        : <span class="fixedValue">{form.schema}</span>}
                </Field>

                {form.tables !== undefined && (
                    <Field
                        caption="Table"
                        hint={form.tables.length === 0
                            ? "The schema has no table for a trigger to be on."
                            : "The table whose changed rows fire the trigger."}
                    >
                        <Choice
                            value={draft.table}
                            options={optionsOf(form.tables)}
                            disabled={props.busy || form.tables.length === 0}
                            onPick={(table) => { update({ table }); }}
                        />
                    </Field>
                )}

                {form.languages.length > 1 && (
                    <Field
                        caption="Language"
                        hint="The language its body is written in."
                    >
                        <Choice
                            value={draft.language}
                            options={optionsOf(form.languages)}
                            disabled={props.busy}
                            onPick={(language) => {
                                // The user's templates are of one language.
                                const offered = templatesFor(form, language);
                                update({ language,
                                    template: offered.some((choice) => {
                                        return choice.id === draft.template;
                                    }) ? draft.template : BUILT_IN_TEMPLATE });
                            }}
                        />
                    </Field>
                )}

                <Field
                    caption="Template"
                    hint={"What the script starts from. Clone one in the "
                        + "Object Templates view to make your own."}
                >
                    <Choice
                        value={draft.template}
                        options={templatesFor(form, draft.language)}
                        disabled={props.busy}
                        onPick={(template) => { update({ template }); }}
                    />
                </Field>

                {form.query !== undefined && (
                    <div class="field wideField">
                        <span class="field-caption">Statement</span>
                        <SqlCode class="queryPreview" sql={form.query} />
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
