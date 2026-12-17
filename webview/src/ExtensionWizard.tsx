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

import { useEffect, useState } from "preact/hooks";

import type {
    IMsmExtension,
    IMsmExtensionObject,
    IMsmExtensionParameter,
    MsmExtensionKind,
} from "../../src/mcp/msmApi.js";
import type {
    ExtensionHostMessage,
    ExtensionWebviewMessage,
    IExtensionFile,
    IExtensionLoadMessage,
} from "../../src/msm/extensionProtocol.js";
import {
    EXTENSION_KIND_SINGULAR,
    EXTENSION_KINDS,
    type IExtensionProblem,
    type IInitialSelection,
    initialObject,
    initialOptions,
    initialSelection,
    isJson,
    optionsOf,
    removalLine,
    removedBy,
    selectionOf,
    ticked,
} from "../../src/msm/extensionWizard.js";
import { Field, ProgressBar } from "./dialogParts.js";
import { post } from "./vscodeApi.js";

/**
 * The MSM Extension wizard: the extensions offered for the item it was
 * opened on, then the chosen one's description, values and selection.
 * The selection is the whole state the extension is to cover, so what the
 * last run covered and is unticked is said to lose what it generated.
 */

/** Each kind's caption over its list. */
const KIND_CAPTIONS: Record<MsmExtensionKind, string> = {
    tables: "Tables",
    views: "Views",
    procedures: "Procedures",
    functions: "Functions",
    triggers: "Triggers",
    events: "Events",
    sequences: "Sequences",
};

/** What a run did, as the page shows it. */
interface IRunResult {
    message: string;
    warnings: string[];
    files: IExtensionFile[];
}

/** What the page holds of the chosen extension. */
interface IChosen {
    extension: IMsmExtension;
    values: Record<string, string>;
    start: IInitialSelection;
    selection: IInitialSelection["selection"];
    object?: IMsmExtensionObject;
}

/**
 * @param extension The extension chosen.
 * @param load What the wizard shows.
 *
 * @returns What the page starts it with.
 */
const chosenOf = (
    extension: IMsmExtension,
    load: IExtensionLoadMessage,
): IChosen => {
    const start = initialSelection(extension, load.names, load.item);

    return { extension, values: initialOptions(extension), start,
        selection: start.selection,
        object: initialObject(extension, load.item) };
};

export const ExtensionWizard = (): preact.JSX.Element => {
    const [load, setLoad] = useState<IExtensionLoadMessage>();
    const [chosen, setChosen] = useState<IChosen>();
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<IExtensionProblem>();
    const [result, setResult] = useState<IRunResult>();

    useEffect(() => {
        const onMessage = (event: MessageEvent<ExtensionHostMessage>) => {
            const message = event.data;
            switch (message.type) {
                case "load": {
                    setLoad(message);
                    setProblem(undefined);
                    setResult(undefined);
                    setChosen((current) => {
                        // After a run the same extension stays chosen,
                        // starting from the run just made.
                        const keep = message.extensions.find((extension) => {
                            return extension.extension
                                === current?.extension.extension;
                        }) ?? (message.extensions.length === 1
                            ? message.extensions[0] : undefined);

                        return keep === undefined ? undefined
                            : chosenOf(keep, message);
                    });
                    break;
                }

                case "busy": {
                    setBusy(message.busy);
                    break;
                }

                case "error": {
                    setProblem({ message: message.message });
                    break;
                }

                case "result": {
                    setResult(message);
                    break;
                }

                default:
            }
        };
        window.addEventListener("message", onMessage);
        post<ExtensionWebviewMessage>({ type: "ready" });

        return () => { window.removeEventListener("message", onMessage); };
    }, []);

    if (load === undefined) {
        return <div class="editor" />;
    }

    const close = (): void => {
        post<ExtensionWebviewMessage>({ type: "close" });
    };

    const removed = chosen === undefined ? {}
        : removedBy(chosen.start.covered, chosen.selection);
    const removal = removalLine(removed);

    const run = (): void => {
        if (chosen === undefined) {
            return;
        }
        const options = optionsOf(chosen.extension, chosen.values);
        if ("problem" in options) {
            setProblem(options.problem);

            return;
        }
        const selection = selectionOf(chosen.extension, chosen.selection,
            chosen.object);
        if ("problem" in selection) {
            setProblem(selection.problem);

            return;
        }
        setProblem(undefined);
        setResult(undefined);
        post<ExtensionWebviewMessage>({ type: "run",
            extension: chosen.extension.extension,
            caption: chosen.extension.caption, selection,
            options: options.options,
            ...(removal === undefined ? {} : { removal }) });
    };

    const setValue = (name: string, value: string): void => {
        setChosen((current) => {
            return current === undefined ? undefined
                : { ...current, values: { ...current.values, [name]: value } };
        });
    };

    const select = (
        update: (selection: IChosen["selection"]) => IChosen["selection"],
    ): void => {
        setChosen((current) => {
            return current === undefined ? undefined
                : { ...current, selection: update(current.selection) };
        });
    };

    const field = (parameter: IMsmExtensionParameter): preact.JSX.Element => {
        if (chosen === undefined) {
            return <div />;
        }
        const value = chosen.values[parameter.name] ?? "";
        const caption = parameter.caption ?? parameter.name;
        const invalid = problem?.field === parameter.name;
        const choices = parameter.choices ?? [];
        if (parameter.type === "boolean" && choices.length === 0) {
            return (
                <label key={parameter.name} class="checkbox"
                    data-tooltip={parameter.description}>
                    <input
                        type="checkbox"
                        name={parameter.name}
                        checked={value === "true"}
                        disabled={busy}
                        onChange={(event) => {
                            setValue(parameter.name,
                                String(event.currentTarget.checked));
                        }}
                    />
                    <span>{caption}</span>
                </label>
            );
        }

        return (
            <Field key={parameter.name}
                caption={`${caption}${parameter.required ? " *" : ""}`}
                hint={invalid ? problem.message : parameter.description}>
                {choices.length > 0 ? (
                    <select
                        name={parameter.name}
                        class={invalid ? "invalid" : undefined}
                        value={value}
                        disabled={busy}
                        onChange={(event) => {
                            setValue(parameter.name, event.currentTarget.value);
                        }}
                    >
                        {parameter.required ? null : <option value="" />}
                        {choices.map((choice) => {
                            return (
                                <option key={String(choice)}
                                    value={String(choice)}>
                                    {String(choice)}
                                </option>
                            );
                        })}
                    </select>
                ) : (
                    <input
                        type={parameter.type === "integer"
                            || parameter.type === "number" ? "number" : "text"}
                        name={parameter.name}
                        class={invalid ? "invalid" : undefined}
                        value={value}
                        spellcheck={false}
                        placeholder={isJson(parameter) ? "JSON" : undefined}
                        disabled={busy}
                        onInput={(event) => {
                            setValue(parameter.name, event.currentTarget.value);
                        }}
                    />
                )}
            </Field>
        );
    };

    const selectionList = (): preact.JSX.Element | null => {
        if (chosen === undefined || chosen.extension.objects === null) {
            return null;
        }
        const { kinds } = chosen.extension.objects;

        return (
            <section class="msm-objects">
                {kinds.map((kind) => {
                    const names = load.names[kind];
                    const on = chosen.selection[kind] ?? [];
                    const covered = chosen.start.covered[kind] ?? [];
                    const missing = chosen.start.missing[kind] ?? [];
                    const all = names.length > 0 && names.every((name) => {
                        return on.includes(name);
                    });

                    return (
                        <fieldset key={kind} class="msm-object-kind"
                            name={`objects.${kind}`}>
                            <legend>
                                <label class="checkbox">
                                    <input
                                        type="checkbox"
                                        name={`objects.${kind}.all`}
                                        checked={all}
                                        disabled={busy || names.length === 0}
                                        ref={(element) => {
                                            if (element !== null) {
                                                element.indeterminate = !all
                                                    && on.length > 0;
                                            }
                                        }}
                                        onChange={(event) => {
                                            const tick = event.currentTarget
                                                .checked;
                                            select((selection) => {
                                                const was = selection[kind]
                                                    ?? [];

                                                return { ...selection,
                                                    [kind]: tick ? [...was,
                                                        ...names.filter((name) => {
                                                            return !was
                                                                .includes(name);
                                                        })] : [] };
                                            });
                                        }}
                                    />
                                    <span>{`${KIND_CAPTIONS[kind]} `
                                        + `(${String(on.length)} of `
                                        + `${String(names.length)})`}</span>
                                </label>
                            </legend>
                            {names.length === 0 ? (
                                <p class="note">{`The schema has no `
                                    + `${kind}.`}</p>
                            ) : (
                                <ul>
                                    {names.map((name) => {
                                        const isOn = on.includes(name);
                                        const hint = covered.includes(name)
                                            ? (isOn ? undefined
                                                : "loses what the last run "
                                                    + "generated")
                                            : (isOn && chosen.extension
                                                .last_run !== null
                                                ? "new" : undefined);

                                        return (
                                            <li key={name}>
                                                <label class="checkbox">
                                                    <input
                                                        type="checkbox"
                                                        name={`objects.${kind}`}
                                                        value={name}
                                                        checked={isOn}
                                                        disabled={busy}
                                                        onChange={(event) => {
                                                            const tick = event
                                                                .currentTarget
                                                                .checked;
                                                            select((selection) => {
                                                                return ticked(
                                                                    selection,
                                                                    kind, name,
                                                                    tick);
                                                            });
                                                        }}
                                                    />
                                                    <span>{name}</span>
                                                </label>
                                                {hint === undefined ? null : (
                                                    <span class="field-hint">
                                                        {` - ${hint}`}
                                                    </span>
                                                )}
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}
                            {missing.length > 0 ? (
                                <p class="note">
                                    {`No longer in the schema, left out of the `
                                        + `run: ${missing.join(", ")}.`}
                                </p>
                            ) : null}
                        </fieldset>
                    );
                })}
            </section>
        );
    };

    const objectChoice = (): preact.JSX.Element | null => {
        if (chosen?.extension.object === null || chosen === undefined) {
            return null;
        }
        const kinds = chosen.extension.object?.kinds ?? [];
        const options = EXTENSION_KINDS.filter((kind) => {
            return kinds.includes(EXTENSION_KIND_SINGULAR[kind]);
        }).flatMap((kind) => {
            const singular = EXTENSION_KIND_SINGULAR[kind];

            return load.names[kind].map((name) => {
                return { key: `${singular}:${name}`, kind: singular, name };
            });
        });
        const current = chosen.object === undefined ? ""
            : `${chosen.object.kind}:${chosen.object.name}`;

        return (
            <Field caption="Object">
                <select
                    name="object"
                    value={current}
                    disabled={busy}
                    onChange={(event) => {
                        const picked = options.find((option) => {
                            return option.key === event.currentTarget.value;
                        });
                        setChosen((was) => {
                            if (was === undefined) {
                                return undefined;
                            }
                            if (picked === undefined) {
                                return { ...was, object: undefined };
                            }
                            const table = picked.kind === "trigger"
                                ? load.triggerTables[picked.name] : undefined;

                            return { ...was, object: { kind: picked.kind,
                                name: picked.name,
                                ...(table === undefined ? {} : { table }) } };
                        });
                    }}
                >
                    <option value="" />
                    {options.map((option) => {
                        return (
                            <option key={option.key} value={option.key}>
                                {`${option.kind} ${option.name}`}
                            </option>
                        );
                    })}
                </select>
            </Field>
        );
    };

    const picker = (): preact.JSX.Element => {
        return (
            <section class="msm-extension-list">
                <p class="note">
                    {`The MSM extensions offered for ${load.itemLabel}:`}
                </p>
                <ul>
                    {load.extensions.map((extension) => {
                        return (
                            <li key={extension.extension}>
                                <button
                                    type="button"
                                    class="msm-extension-entry"
                                    disabled={busy}
                                    onClick={() => {
                                        setProblem(undefined);
                                        setResult(undefined);
                                        setChosen(chosenOf(extension, load));
                                    }}
                                >
                                    <span class={`codicon codicon-${
                                        extension.icon ?? "extensions"}`} />
                                    <strong>{extension.caption}</strong>
                                    <span class="field-hint">
                                        {extension.description}
                                    </span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            </section>
        );
    };

    const details = (extension: IMsmExtension): preact.JSX.Element => {
        return (
            <section class="msm-extension">
                <h2>
                    <span class={`codicon codicon-${
                        extension.icon ?? "extensions"}`} />
                    {` ${extension.caption}`}
                </h2>
                <p class="editor-description">{extension.description}</p>
                <p class="note">
                    {extension.last_run === null
                        ? `Not run on ${load.schema} yet.`
                        : extension.stale
                            ? `${load.schema} changed since the last run: run `
                                + "it again to bring what it generated up to "
                                + "date."
                            : `Last run on ${load.schema} with what is ticked `
                                + "below."}
                </p>
                {extension.parameters.length === 0 ? null : (
                    <div class="group">
                        {extension.parameters.map(field)}
                    </div>
                )}
                {objectChoice()}
                {selectionList()}
            </section>
        );
    };

    const resultView = (shown: IRunResult): preact.JSX.Element => {
        return (
            <section class="msm-extension-result" role="status">
                <p class="message">{shown.message || "Done."}</p>
                {shown.warnings.length === 0 ? null : (
                    <ul class="msm-extension-warnings">
                        {shown.warnings.map((warning) => {
                            return <li key={warning}>{warning}</li>;
                        })}
                    </ul>
                )}
                {shown.files.length === 0 ? null : (
                    <>
                        <p class="note">Files written:</p>
                        <ul class="msm-extension-files">
                            {shown.files.map((file) => {
                                return (
                                    <li key={file.path}>
                                        <a
                                            href="#"
                                            title={file.path}
                                            onClick={(event) => {
                                                event.preventDefault();
                                                post<ExtensionWebviewMessage>({
                                                    type: "openFile",
                                                    path: file.path });
                                            }}
                                        >
                                            {file.label}
                                        </a>
                                    </li>
                                );
                            })}
                        </ul>
                    </>
                )}
            </section>
        );
    };

    return (
        <div class="editor">
            <header class="editor-header">
                <h1>MSM Extension</h1>
                <p class="editor-description">
                    {`Runs an MSM extension on ${load.itemLabel}: a MariaDB `
                        + "Shell plugin that writes SQL into the project."}
                </p>
            </header>

            {chosen === undefined ? picker() : details(chosen.extension)}

            {result === undefined ? null : resultView(result)}
            {load.problems.length === 0 ? null : (
                <details class="msm-extension-problems">
                    <summary>
                        {`${String(load.problems.length)} MSM extension `
                            + `definition${load.problems.length === 1 ? ""
                                : "s"} could not be offered`}
                    </summary>
                    <ul>
                        {load.problems.map((text) => {
                            return <li key={text}>{text}</li>;
                        })}
                    </ul>
                </details>
            )}
            {busy ? <ProgressBar label="Running the extension..." /> : null}
            {removal === undefined ? null : (
                <p class="message warning">{removal}</p>
            )}
            {problem === undefined || problem.field !== undefined ? null : (
                <p class="message error">{problem.message}</p>
            )}

            <footer class="editor-footer">
                <span class="spacer" />
                <button type="button" disabled={busy} onClick={close}>
                    Close
                </button>
                {chosen !== undefined && load.extensions.length > 1 ? (
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                            setChosen(undefined);
                            setProblem(undefined);
                            setResult(undefined);
                        }}
                    >
                        Back
                    </button>
                ) : null}
                {chosen === undefined ? null : (
                    <button
                        type="button"
                        class="primary"
                        disabled={busy}
                        onClick={run}
                    >
                        Run
                    </button>
                )}
            </footer>
        </div>
    );
};
