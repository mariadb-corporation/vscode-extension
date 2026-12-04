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
import { useMemo } from "preact/hooks";

import type {
    IDiagramDrift,
    IModelDiagram,
} from "../../../src/modeler/modelFormat.js";
import { counted } from "../../../src/text.js";
import { driftSummary, otherOnly, ownOnly } from "./driftMarks.js";

/** What the Drift bar shows, and what its buttons do. */
export interface IDriftBarProps {
    /** The drift shown, where there is one. */
    drift?: IDiagramDrift;
    /** What a comparison under way compares with. */
    busy?: string;
    /** Why the last comparison failed. */
    error?: string;
    /** The diagram shown: what it has no figure of is listed. */
    diagram?: IModelDiagram;
    /** The triggers of a table, by its lower-cased name: its card lists them. */
    triggersOf?: (table: string) => readonly string[];
    onRefresh: () => void;
    onCompareWith: () => void;
    onHide: () => void;
}

/**
 * The bar below a diagram a drift view is on: how many objects differ and
 * on what, what the diagram does not show of it, the legend, and Refresh,
 * Compare With and Hide. Nothing it shows changes the diagram.
 *
 * @returns The bar.
 */
export const DriftBar = (props: IDriftBarProps): JSX.Element => {
    const { drift, diagram, triggersOf } = props;
    const summary = useMemo(() => {
        return drift === undefined || diagram === undefined ? undefined
            : driftSummary(drift, diagram, triggersOf);
    }, [drift, diagram, triggersOf]);
    let headline: string;
    if (drift === undefined || summary === undefined) {
        headline = props.busy ?? "No drift shown.";
    } else if (summary.differing === 0) {
        headline = drift.diagramSide === "expected"
            ? `No drift: ${drift.expectedLabel} and ${drift.actualLabel} `
                + `on ${drift.against} match.`
            : `No changes since ${drift.against}.`;
    } else {
        const objects = counted(summary.differing, "object");
        headline = drift.diagramSide === "expected"
            ? `${objects} ${summary.differing === 1 ? "differs" : "differ"} `
                + `on ${drift.against}.`
            : `${objects} changed since ${drift.against}.`;
    }

    return <div className="driftBar" role="region" aria-label="Drift">
        <div className="driftHeadline">
            {props.busy !== undefined && <span className="spinner driftSpinner"
                aria-hidden="true" />}
            <span role="status">{props.busy ?? headline}</span>
            {drift?.stale === true && props.busy === undefined && <span
                className="driftStale">
                The schema changed since: Refresh to compare again.
            </span>}
            {summary !== undefined && summary.uncertain > 0 && <span
                className="driftUncertainCount"
                title={"Written differently, maybe only rewritten by the "
                    + "server: not counted."}>
                {counted(summary.uncertain, "text")} uncertain
            </span>}
            <span className="driftButtons">
                <button type="button" className="toolbarText"
                    disabled={props.busy !== undefined}
                    onClick={props.onRefresh}>Refresh</button>
                <button type="button" className="toolbarText"
                    disabled={props.busy !== undefined}
                    onClick={props.onCompareWith}>Compare With...</button>
                <button type="button" className="toolbarText"
                    onClick={props.onHide}>Hide</button>
            </span>
        </div>
        {props.error !== undefined && <div className="driftError"
            role="alert">{props.error}</div>}
        {summary !== undefined && summary.elsewhere.length > 0 && <details
            className="driftElsewhere">
            <summary>
                {counted(summary.elsewhere.length, "difference")}
                {" not on this diagram"}
            </summary>
            <ul>
                {summary.elsewhere.map((entry) => {
                    return <li key={`${entry.kind}:${entry.name}`}>
                        <span className="driftKind">{entry.kind}</span>
                        {` ${entry.name}: ${entry.state}`}
                    </li>;
                })}
            </ul>
        </details>}
        {drift !== undefined && <div className="driftLegend"
            aria-label="Legend">
            <span className="driftSwatch changed">Differs</span>
            <span className={`driftSwatch ${ownOnly(drift).mark}`}>
                {ownOnly(drift).tip}</span>
            <span className={`driftSwatch ${otherOnly(drift).mark} ghost`}>
                {otherOnly(drift).tip}</span>
            <span className="driftSwatch uncertain">Uncertain</span>
            <span className="driftSwatch triangle">
                Foreign key that differs</span>
        </div>}
    </div>;
};
