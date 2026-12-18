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
    diagramOf,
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
import { Field, ProgressBar, TickBox } from "./dialogParts.js";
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
    diagrams: string[];
    files: IExtensionFile[];
}

/** What the page holds of the chosen extension. */
interface IChosen extends IInitialSelection {
    extension: IMsmExtension;
    values: Record<string, string>;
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
    return { ...initialSelection(extension, load.names, load.item),
        extension, values: initialOptions(extension),
        object: knownObject(initialObject(extension, load.item), load) };
};

/**
 * @param object The object an extension starts on: the item's, or the
 *               last run's.
 * @param load What the wizard shows.
 *
 * @returns It in the schema's spelling, as the Object list offers it;
 *          undefined where the schema no longer has it.
 */
const knownObject = (
    object: IMsmExtensionObject | undefined,
    load: IExtensionLoadMessage,
): IMsmExtensionObject | undefined => {
    if (object === undefined) {
        return undefined;
    }
    const kind = EXTENSION_KINDS.find((known) => {
        return EXTENSION_KIND_SINGULAR[known] === object.kind;
    });
    const lower = object.name.toLowerCase();
    const name = kind === undefined ? undefined
        : load.names[kind].find((known) => {
            return known.toLowerCase() === lower;
        });
    if (name === undefined) {
        return undefined;
    }
    const table = object.kind === "trigger" ? load.triggerTables[name]
        ?? object.table : undefined;

    return { kind: object.kind, name,
        ...(table === undefined ? {} : { table }) };
};

/**
 * @param covered Whether the last run covered the object.
 * @param on Whether it is ticked.
 * @param ranBefore Whether the extension ran on the project.
 *
 * @returns What its row says of it; undefined where nothing.
 */
const hintOf = (
    covered: boolean,
    on: boolean,
    ranBefore: boolean,
): string | undefined => {
    if (covered) {
        return on ? undefined : "loses what the last run generated";
    }

    return on && ranBefore ? "new" : undefined;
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
                        // starting from the run just made; on opening, the
                        // list comes first, one extension in it too.
                        const keep = message.extensions.find((extension) => {
                            return extension.extension
                                === current?.extension.extension;
                        });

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

                case "browsed": {
                    setChosen((current) => {
                        return current === undefined ? undefined
                            : { ...current, values: { ...current.values,
                                [message.name]: message.path } };
                    });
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

    /** Drops what the page said of the last run or the last try. */
    const clear = (): void => {
        setProblem(undefined);
        setResult(undefined);
    };

    /** @param next The extension now chosen; undefined back at the list. */
    const choose = (next?: IChosen): void => {
        clear();
        setChosen(next);
    };

    const removed = chosen === undefined ? {}
        : removedBy(chosen.covered, chosen.selection);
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
        const { item } = load;
        const selection = selectionOf(chosen.extension, chosen.selection,
            chosen.object, diagramOf(item));
        if ("problem" in selection) {
            setProblem(selection.problem);

            return;
        }
        clear();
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

    const field = (
        current: IChosen,
        parameter: IMsmExtensionParameter,
    ): preact.JSX.Element => {
        const value = current.values[parameter.name] ?? "";
        const caption = parameter.caption ?? parameter.name;
        const invalid = problem?.field === parameter.name;
        const choices = parameter.choices ?? [];
        const input = (): preact.JSX.Element => {
            return (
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
            );
        };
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
                        {/* A required one with no value yet shows none,
                            rather than a choice it does not hold. */}
                        {parameter.required && value !== "" ? null
                            : <option value="" />}
                        {choices.map((choice) => {
                            return (
                                <option key={String(choice)}
                                    value={String(choice)}>
                                    {String(choice)}
                                </option>
                            );
                        })}
                    </select>
                ) : parameter.input === "directory" ? (
                    // A folder: typed, or picked; a relative one is the
                    // project folder's.
                    <div class="row path-row">
                        {input()}
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                                post<ExtensionWebviewMessage>({ type: "browse",
                                    name: parameter.name, current: value });
                            }}
                        >
                            Browse...
                        </button>
                    </div>
                ) : input()}
            </Field>
        );
    };

    const selectionList = (current: IChosen): preact.JSX.Element | null => {
        if (current.extension.objects === null) {
            return null;
        }
        const { kinds } = current.extension.objects;
        const ranBefore = current.extension.last_run !== null;

        return (
            <section class="msm-objects">
                {kinds.map((kind) => {
                    const names = load.names[kind];
                    // Sets, for every row to look up.
                    const on = new Set(current.selection[kind]);
                    const covered = new Set(current.covered[kind]);
                    const missing = current.missing[kind] ?? [];
                    const all = names.length > 0 && names.every((name) => {
                        return on.has(name);
                    });

                    return (
                        <fieldset key={kind} class="msm-object-kind"
                            name={`objects.${kind}`}>
                            <legend>
                                <TickBox name={`objects.${kind}.all`}
                                    checked={all}
                                    label={`${KIND_CAPTIONS[kind]} `
                                        + `(${String(on.size)} of `
                                        + `${String(names.length)})`}
                                    disabled={busy || names.length === 0}
                                    some={!all && on.size > 0}
                                    onTick={(tick) => {
                                        select((selection) => {
                                            const was = selection[kind] ?? [];

                                            return { ...selection,
                                                [kind]: tick ? [...was,
                                                    ...names.filter((name) => {
                                                        return !was
                                                            .includes(name);
                                                    })] : [] };
                                        });
                                    }} />
                            </legend>
                            {names.length === 0 ? (
                                <p class="note">{`The schema has no `
                                    + `${kind}.`}</p>
                            ) : (
                                <ul>
                                    {names.map((name) => {
                                        const hint = hintOf(covered.has(name),
                                            on.has(name), ranBefore);

                                        return (
                                            <li key={name}>
                                                <TickBox name={`objects.${kind}`}
                                                    value={name}
                                                    label={name}
                                                    checked={on.has(name)}
                                                    disabled={busy}
                                                    onTick={(tick) => {
                                                        select((selection) => {
                                                            return ticked(
                                                                selection, kind,
                                                                name, tick);
                                                        });
                                                    }} />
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

    const objectChoice = (current: IChosen): preact.JSX.Element | null => {
        if (current.extension.object === null) {
            return null;
        }
        const { kinds } = current.extension.object;
        const options = EXTENSION_KINDS.filter((kind) => {
            return kinds.includes(EXTENSION_KIND_SINGULAR[kind]);
        }).flatMap((kind) => {
            const singular = EXTENSION_KIND_SINGULAR[kind];

            return load.names[kind].map((name) => {
                return { key: `${singular}:${name}`, kind: singular, name };
            });
        });
        const shown = current.object === undefined ? ""
            : `${current.object.kind}:${current.object.name}`;

        return (
            <Field caption="Object">
                <select
                    name="object"
                    value={shown}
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
                <ul class="msm-extension-grid">
                    {load.extensions.map((extension) => {
                        return (
                            <li key={extension.extension}>
                                <button
                                    type="button"
                                    class="msm-extension-entry"
                                    data-tooltip={extension.description}
                                    disabled={busy}
                                    onClick={() => {
                                        choose(chosenOf(extension, load));
                                    }}
                                >
                                    <span class={"msm-extension-picture "
                                        + `codicon codicon-${
                                            extension.icon ?? "extensions"}`} />
                                    <span class="msm-extension-text">
                                        <span class="msm-extension-caption">
                                            {extension.caption}
                                        </span>
                                        <span class="msm-extension-about">
                                            {extension.description}
                                        </span>
                                    </span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            </section>
        );
    };

    const details = (current: IChosen): preact.JSX.Element => {
        const { extension } = current;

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
                        {extension.parameters.map((parameter) => {
                            return field(current, parameter);
                        })}
                    </div>
                )}
                {objectChoice(current)}
                {selectionList(current)}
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
                {shown.diagrams.length === 0 ? null : (
                    <p class="note">
                        {`Diagrams changed: ${shown.diagrams.join(", ")}.`}
                    </p>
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

            {chosen === undefined ? picker() : details(chosen)}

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
                {chosen !== undefined ? (
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => { choose(); }}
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
