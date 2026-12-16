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
    IDiagramDiff,
    IModelDiagram,
} from "../../../src/modeler/modelFormat.js";
import { otherOnly, ownOnly } from "../../../src/modeler/objectDiffMarks.js";
import { counted } from "../../../src/text.js";
import { diffSummary } from "./diffMarks.js";

/** What the Diff bar shows, and what its buttons do. */
export interface IDiffBarProps {
    /** The diff shown, where there is one. */
    diff?: IDiagramDiff;
    /** What a comparison under way compares with. */
    busy?: string;
    /** Why the last comparison failed. */
    error?: string;
    /** The diagram shown: what it has no figure of is listed. */
    diagram?: IModelDiagram;
    /** The triggers of a table, by its lower-cased name: its card lists them. */
    triggersOf?: (table: string) => readonly string[];
    onRefresh: () => void;
    /**
     * Asks what to compare with; none where there is no choice (a live
     * schema's diagram), and no Compare With is shown.
     */
    onCompareWith?: () => void;
    onHide: () => void;
}

/**
 * The bar below a diagram a diff view is on: how many objects differ and
 * on what, what the diagram does not show of it, the legend, and Refresh,
 * Compare With and Hide. Nothing it shows changes the diagram.
 *
 * @returns The bar.
 */
export const DiffBar = (props: IDiffBarProps): JSX.Element => {
    const { diff, diagram, triggersOf } = props;
    const summary = useMemo(() => {
        return diff === undefined || diagram === undefined ? undefined
            : diffSummary(diff, diagram, triggersOf);
    }, [diff, diagram, triggersOf]);
    let headline: string;
    if (diff === undefined || summary === undefined) {
        headline = props.busy ?? "No diff shown.";
    } else if (summary.differing === 0) {
        headline = diff.diagramSide === "expected"
            ? `No differences: ${diff.expectedLabel} and ${diff.actualLabel} `
                + `on ${diff.against} match.`
            : `No changes since ${diff.against}.`;
    } else {
        const objects = counted(summary.differing, "object");
        headline = diff.diagramSide === "expected"
            ? `${objects} ${summary.differing === 1 ? "differs" : "differ"} `
                + `on ${diff.against}.`
            : `${objects} changed since ${diff.against}.`;
    }

    return <div className="diffBar" role="region" aria-label="Diff">
        <div className="diffHeadline">
            {props.busy !== undefined && <span className="spinner diffSpinner"
                aria-hidden="true" />}
            <span role="status">{props.busy ?? headline}</span>
            {diff?.stale === true && props.busy === undefined && <span
                className="diffStale">
                The schema changed since: Refresh to compare again.
            </span>}
            {summary !== undefined && summary.uncertain > 0 && <span
                className="diffUncertainCount"
                title={"Written differently, maybe only rewritten by the "
                    + "server: not counted."}>
                {counted(summary.uncertain, "text")} uncertain
            </span>}
            <span className="diffButtons">
                <button type="button" className="toolbarText"
                    disabled={props.busy !== undefined}
                    onClick={props.onRefresh}>Refresh</button>
                {props.onCompareWith !== undefined && <button type="button"
                    className="toolbarText"
                    disabled={props.busy !== undefined}
                    onClick={props.onCompareWith}>Compare With...</button>}
                <button type="button" className="toolbarText"
                    onClick={props.onHide}>Hide</button>
            </span>
        </div>
        {props.error !== undefined && <div className="diffError"
            role="alert">{props.error}</div>}
        {summary !== undefined && summary.elsewhere.length > 0 && <details
            className="diffElsewhere">
            <summary>
                {counted(summary.elsewhere.length, "difference")}
                {" not on this diagram"}
            </summary>
            <ul>
                {summary.elsewhere.map((entry) => {
                    return <li key={`${entry.kind}:${entry.name}`}>
                        <span className="diffKind">{entry.kind}</span>
                        {` ${entry.name}: ${entry.state}`}
                    </li>;
                })}
            </ul>
        </details>}
        {diff !== undefined && <div className="diffLegend"
            aria-label="Legend">
            <span className="diffSwatch changed">Differs</span>
            <span className={`diffSwatch ${ownOnly(diff).mark}`}>
                {ownOnly(diff).tip}</span>
            <span className={`diffSwatch ${otherOnly(diff).mark} ghost`}>
                {otherOnly(diff).tip}</span>
            <span className="diffSwatch uncertain">Uncertain</span>
            <span className="diffSwatch triangle">
                Foreign key that differs</span>
        </div>}
    </div>;
};
