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
 * The Diagram Setup editor's page: a diagram's name and description, its
 * paper (size, orientation, margins), how many pages across and down -
 * two dropdowns, and under them a grid of sheets to pick the arrangement
 * from - and its options for the table figures' sections. The same page
 * makes a new diagram.
 */

import { useEffect, useMemo, useRef, useState } from "preact/hooks";

import {
    fewestPages,
    MARGINS,
    mostPages,
    pagesText,
    setupProblems,
    settingsDiffer,
    type IDiagramSetup,
} from "../../../src/modeler/diagramSetup.js";
import type {
    DiagramSetupHostMessage,
    DiagramSetupWebviewMessage,
    IDiagramSetupData,
} from "../../../src/modeler/diagramSetupProtocol.js";
import {
    SECTION_OPTION_NAMES,
    SECTION_OPTIONS,
} from "../../../src/modeler/modelFormat.js";
import {
    paperSize,
    PAPER_FORMATS,
    printableSize,
    type IPageCount,
    type IPageSettings,
} from "../../../src/modeler/pageSettings.js";
import { TickBox } from "../dialogParts.js";
import { post } from "../vscodeApi.js";

/** The longer side of a sheet in the page picker, in CSS pixels. */
const SHEET_PX = 30;

/** The fewest sheets the picker shows across and down. */
const PICKER_LEAST = 4;

/**
 * @param most The most pages offered.
 *
 * @returns The page counts a select offers: 1 to the most.
 */
const pageChoices = (most: number): number[] => {
    return Array.from({ length: most }, (_, index) => {
        return index + 1;
    });
};

/**
 * @param value A margin as typed.
 *
 * @returns It in millimetres; NaN where it is no number.
 */
const millimetres = (value: string): number => {
    return value.trim() === "" ? Number.NaN : Number(value);
};

/**
 * @param value A number of millimetres.
 *
 * @returns It as the field shows it: no trailing zeros.
 */
const shownMillimetres = (value: number): string => {
    return String(Math.round(value * 100) / 100);
};

/**
 * The grid of sheets the pages are picked from, as a word processor's
 * table picker: the pointer over a sheet marks the arrangement up to it,
 * a click takes it. Arrangements too small for the figures are greyed out.
 *
 * @param props The paper, the pages chosen, the fewest the figures need.
 *
 * @returns The picker.
 */
const PagePicker = (props: {
    settings: IPageSettings;
    pages: IPageCount;
    fewest: IPageCount;
    disabled: boolean;
    onPick: (pages: IPageCount) => void;
}): preact.JSX.Element => {
    const [hover, setHover] = useState<IPageCount>();
    const { settings, pages, fewest } = props;
    const paper = paperSize(settings);
    const ratio = paper.width / paper.height;
    const width = ratio >= 1 ? SHEET_PX : SHEET_PX * ratio;
    const height = ratio >= 1 ? SHEET_PX / ratio : SHEET_PX;
    // One more than the largest arrangement in play, so it can grow.
    const span = (key: keyof IPageCount): number => {
        return Math.min(mostPages(fewest)[key], Math.max(PICKER_LEAST,
            Math.max(pages[key], fewest[key], hover?.[key] ?? 0) + 1));
    };
    const columns = span("horizontal");
    const rows = span("vertical");
    const marked = hover ?? pages;
    const cells: preact.JSX.Element[] = [];
    for (let row = 1; row <= rows; row += 1) {
        for (let column = 1; column <= columns; column += 1) {
            const arrangement = { horizontal: column, vertical: row };
            const tooSmall = column < fewest.horizontal
                || row < fewest.vertical;
            const inMarked = column <= marked.horizontal
                && row <= marked.vertical;
            const chosen = column <= pages.horizontal
                && row <= pages.vertical;
            const label = pagesText({ pages: arrangement,
                pageSettings: settings });
            cells.push(
                <button key={`${column}x${row}`} type="button"
                    class={"sheet" + (chosen ? " chosen" : "")
                        + (inMarked ? " marked" : "")
                        // Part of the pages marked, it is no end too small.
                        + (tooSmall && !inMarked ? " too-small" : "")}
                    style={{ width: `${width}px`, height: `${height}px` }}
                    aria-label={label}
                    aria-pressed={column === pages.horizontal
                        && row === pages.vertical}
                    disabled={props.disabled || tooSmall}
                    data-tooltip={tooSmall
                        ? "Too small for the diagram's figures" : undefined}
                    onMouseEnter={() => {
                        if (!tooSmall) {
                            setHover(arrangement);
                        }
                    }}
                    onClick={() => { props.onPick(arrangement); }}
                />,
            );
        }
    }

    return (
        <div class="page-picker">
            <div class="sheets"
                style={{ gridTemplateColumns: `repeat(${columns}, auto)` }}
                onMouseLeave={() => { setHover(undefined); }}>
                {cells}
            </div>
            <span class="field-hint">
                {`${marked.horizontal} × ${marked.vertical}`}
            </span>
        </div>
    );
};

/** The page. */
export const DiagramSetup = (): preact.JSX.Element => {
    const [data, setData] = useState<IDiagramSetupData>();
    const [loadError, setLoadError] = useState<string>();
    const [setup, setSetup] = useState<IDiagramSetup>();
    // The pages as last chosen, or loaded: what another paper grows from,
    // so pages grown for a margin typed half-way shrink back.
    const [chosen, setChosen] = useState<IPageCount>();
    // The margins as typed, which may be no number for a moment.
    const [margins, setMargins] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<string>();
    // Whether the name was typed in: an empty one is no problem before.
    const [touched, setTouched] = useState(false);
    const nameRef = useRef<HTMLInputElement>(null);

    const send = (message: DiagramSetupWebviewMessage): void => {
        post(message);
    };

    useEffect(() => {
        const onMessage = (
            event: MessageEvent<DiagramSetupHostMessage>,
        ): void => {
            const message = event.data;
            switch (message.type) {
                case "load": {
                    setData(message.data);
                    setSetup(message.data.setup);
                    setChosen(message.data.setup.pages);
                    setMargins(Object.fromEntries(MARGINS.map(([key]) => {
                        return [key, shownMillimetres(
                            message.data.setup.pageSettings[key])];
                    })));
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

    // The name first: a new diagram's is offered selected, to type over.
    useEffect(() => {
        if (data !== undefined) {
            nameRef.current?.focus();
            nameRef.current?.select();
        }
    }, [data]);

    const problems = useMemo(() => {
        return setup === undefined || data === undefined ? []
            : setupProblems(setup, data.others, data.extent);
    }, [setup, data]);

    if (data === undefined || setup === undefined) {
        return (
            <div class="editor diagram-setup">
                {loadError === undefined
                    ? <p class="note">Reading the diagram…</p> : (
                    <>
                        <p class="message error">{loadError}</p>
                        <footer class="editor-footer">
                            <span class="spacer" />
                            <button type="button"
                                onClick={() => { send({ type: "cancel" }); }}>
                                Close
                            </button>
                        </footer>
                    </>
                )}
            </div>
        );
    }

    const settings = setup.pageSettings;
    const fewest = fewestPages(settings, data.extent);
    const change = (changed: Partial<IDiagramSetup>): void => {
        setFailure(undefined);
        setSetup({ ...setup, ...changed });
    };
    const choosePages = (pages: IPageCount): void => {
        setChosen(pages);
        change({ pages });
    };
    // Another paper keeps the pages chosen where the figures fit, and
    // grows them where not, as msm does.
    const changePaper = (changed: Partial<IPageSettings>): void => {
        const pageSettings = { ...settings, ...changed };
        const least = fewestPages(pageSettings, data.extent);
        const from = chosen ?? setup.pages;
        change({
            pageSettings,
            pages: {
                horizontal: Math.max(from.horizontal, least.horizontal),
                vertical: Math.max(from.vertical, least.vertical),
            },
        });
    };
    const changed = data.isNew || setup.name.trim() !== data.setup.name
        || settingsDiffer(setup, data.setup);
    // An empty name is said only once it was typed in, or Apply tried.
    const shown = setup.name.trim() === "" && !touched ? problems.filter(
        (problem) => { return problem !== "Enter a name."; }) : problems;
    const ready = changed && problems.length === 0 && !busy;
    const apply = (): void => {
        setTouched(true);
        if (!ready) {
            return;
        }
        setFailure(undefined);
        // Busy at once: a second click sends no second Apply.
        setBusy(true);
        send({ type: "apply", setup });
    };
    const onKeyDown = (event: KeyboardEvent): void => {
        if (event.key === "Escape") {
            send({ type: "cancel" });
        } else if (event.key === "Enter"
            && event.target instanceof HTMLInputElement
            && event.target.type !== "checkbox") {
            event.preventDefault();
            apply();
        }
    };
    const printable = printableSize(settings);
    const areaMm = (units: number, count: number): number => {
        return Math.round(units * count / settings.scale);
    };
    const pagesSelect = (key: keyof IPageCount, caption: string)
        : preact.JSX.Element => {
        return (
            <label class="field page-count">
                <span class="field-caption">{caption}</span>
                <select id={`pages-${key}`} value={String(setup.pages[key])}
                    disabled={busy}
                    onChange={(event) => {
                        choosePages({ ...setup.pages,
                            [key]: Number(event.currentTarget.value) });
                    }}>
                    {pageChoices(mostPages(fewest)[key]).map((count) => {
                        return (
                            <option key={count} value={String(count)}
                                disabled={count < fewest[key]}>
                                {count}
                            </option>
                        );
                    })}
                </select>
            </label>
        );
    };

    return (
        <div class="editor diagram-setup" onKeyDown={onKeyDown}>
            <header class="editor-header">
                <h1>{data.isNew ? "New Schema Diagram"
                    : `Diagram Setup: ${data.setup.name}`}</h1>
                <p class="editor-description">
                    {data.isNew ? `A new diagram of the project ${data.project}.`
                        : `A diagram of the project ${data.project}.`}
                </p>
            </header>

            <section class="grid">
                <label class="field wide">
                    <span class="field-caption">Name</span>
                    <input id="diagram-name" ref={nameRef} type="text"
                        value={setup.name}
                        spellcheck={false} disabled={busy}
                        onInput={(event) => {
                            setTouched(true);
                            change({ name: event.currentTarget.value });
                        }} />
                </label>
                <label class="field wide">
                    <span class="field-caption">Description</span>
                    <textarea id="diagram-description" rows={2}
                        value={setup.description}
                        disabled={busy}
                        placeholder="What the diagram shows…"
                        onInput={(event) => {
                            change({ description: event.currentTarget.value });
                        }} />
                </label>

                <div class="group">
                    <h2>Paper</h2>
                    <div class="row wrap paper-row">
                        <label class="field">
                            <span class="field-caption">Size</span>
                            <select id="paper-size" value={settings.paper}
                                disabled={busy}
                                onChange={(event) => {
                                    changePaper({
                                        paper: event.currentTarget.value });
                                }}>
                                {PAPER_FORMATS.map((format) => {
                                    return (
                                        <option key={format.name}
                                            value={format.name}>
                                            {`${format.name} (${format.width} `
                                                + `× ${format.height} mm)`}
                                        </option>
                                    );
                                })}
                            </select>
                        </label>
                        <div class="field">
                            <span class="field-caption">Orientation</span>
                            <div class="row orientation" role="radiogroup">
                                {(["portrait", "landscape"] as const).map(
                                    (orientation) => {
                                        return (
                                            <label key={orientation}
                                                class="checkbox">
                                                <input type="radio"
                                                    name="orientation"
                                                    checked={settings
                                                        .orientation
                                                        === orientation}
                                                    disabled={busy}
                                                    onChange={() => {
                                                        changePaper({
                                                            orientation });
                                                    }} />
                                                <span class={"sheet-icon "
                                                    + orientation} />
                                                <span>{orientation
                                                    === "portrait"
                                                    ? "Portrait"
                                                    : "Landscape"}</span>
                                            </label>
                                        );
                                    })}
                            </div>
                        </div>
                    </div>
                    <div class="row wrap margins">
                        {MARGINS.map(([key, caption]) => {
                            return (
                                <label key={key} class="field margin">
                                    <span class="field-caption">
                                        {`${caption} margin (mm)`}
                                    </span>
                                    <input id={`margin-${key}`} type="number" min="0"
                                        step="0.01"
                                        value={margins[key] ?? ""}
                                        disabled={busy}
                                        onInput={(event) => {
                                            const text
                                                = event.currentTarget.value;
                                            setMargins({ ...margins,
                                                [key]: text });
                                            changePaper({
                                                [key]: millimetres(text) });
                                        }} />
                                </label>
                            );
                        })}
                    </div>
                </div>

                <div class="group">
                    <h2>Pages</h2>
                    <div class="row wrap">
                        {pagesSelect("horizontal", "Across")}
                        <span class="times">×</span>
                        {pagesSelect("vertical", "Down")}
                    </div>
                    <PagePicker settings={settings} pages={setup.pages}
                        fewest={fewest} disabled={busy}
                        onPick={choosePages} />
                    <p class="note">
                        {Number.isFinite(printable.width)
                            && printable.width > 0 && printable.height > 0
                            ? `${pagesText(setup)}: a drawing area of `
                                + `${areaMm(printable.width,
                                    setup.pages.horizontal)} × `
                                + `${areaMm(printable.height,
                                    setup.pages.vertical)} mm.` : ""}
                        {data.extent === undefined ? "" : " The figures "
                            + `need at least ${fewest.horizontal} × `
                            + `${fewest.vertical}.`}
                    </p>
                </div>

                <div class="group">
                    <h2>Table Figures</h2>
                    <div class="row wrap table-figures">
                        {SECTION_OPTION_NAMES.map((key) => {
                            const { caption, tooltip } = SECTION_OPTIONS[key];

                            return (
                                <TickBox key={key} name={key} label={caption}
                                    tooltip={tooltip} checked={setup[key]}
                                    disabled={busy}
                                    onTick={(on) => {
                                        change({ [key]: on });
                                    }} />
                            );
                        })}
                    </div>
                </div>
            </section>

            {shown.map((problem) => {
                return <p key={problem} class="message error">{problem}</p>;
            })}
            {failure !== undefined && (
                <p class="message error">{failure}</p>
            )}

            <footer class="editor-footer">
                <span class="spacer" />
                <button type="button" disabled={busy}
                    onClick={() => { send({ type: "cancel" }); }}>
                    Cancel
                </button>
                <button type="button" class="primary" disabled={!ready}
                    onClick={apply}>
                    {busy ? (data.isNew ? "Creating…" : "Applying…")
                        : (data.isNew ? "Create" : "Apply")}
                </button>
            </footer>
        </div>
    );
};
