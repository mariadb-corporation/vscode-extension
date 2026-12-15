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
    copyrightYears,
    type IMsmProjectContext,
} from "../../../src/msm/msmFields.js";
import type { IMsmOpenMessage } from "../../../src/msm/msmProtocol.js";
import { newestFirst } from "../../../src/versionOrder.js";

/**
 * What an MSM project's files say about it, with the buttons that go on
 * from there: the Project Information dialog's body, and the first
 * section of the project's page in the MariaDB Overview. Styled by
 * `projectInformation.css`, which both bundles import.
 */

/**
 * @param rows Each fact of a project, by its caption.
 *
 * @returns Them as a list of captions and values.
 */
export const infoRows = (rows: Array<[string, string]>): preact.JSX.Element => {
    return (
        <dl>
            {rows.map(([caption, value]) => {
                return (
                    <div key={caption} class="msm-info-row">
                        <dt>{caption}</dt>
                        <dd>{value}</dd>
                    </div>
                );
            })}
        </dl>
    );
};

/**
 * @param project A project, as read.
 *
 * @returns What is said of it, a caption and a value each.
 */
export const projectInfoRows = (
    project: IMsmProjectContext,
): Array<[string, string]> => {
    return [
        ["Schema", project.schemaName],
        ["Project Folder", project.projectPath],
        ["License", project.license],
        ["Copyright", project.copyrights.map((copyright) => {
            return `${copyright.holder} (${copyrightYears(copyright)})`;
        }).join("; ") || "None"],
        ["Development Version", project.currentDevelopmentVersion],
        ["Last Release", project.lastReleasedVersion ?? "Not released yet"],
        ["Released Versions",
            newestFirst(project.releasedVersions).join(", ") || "None"],
        ["Deployment Scripts",
            newestFirst(project.deploymentScriptVersions).join(", ")
            || "None"],
    ];
};

/**
 * @param props `project`, as read; `onOpen`, what a button does: the
 *              development script, or one of the project's dialogs.
 *
 * @returns The project's information and its buttons.
 */
export const ProjectInformation = (props: {
    project: IMsmProjectContext;
    onOpen(what: IMsmOpenMessage["what"]): void;
}): preact.JSX.Element => {
    const { project, onOpen } = props;
    const released = project.releasedVersions.length > 0;
    const scripts = project.deploymentScriptVersions.length > 0;

    return (
        <section class="msm-info">
            {infoRows(projectInfoRows(project))}
            <div class="row wrap msm-info-actions">
                <button type="button" onClick={() => {
                    onOpen("developmentFile");
                }}>
                    Open Development Script
                </button>
                <button type="button" onClick={() => { onOpen("release"); }}>
                    Prepare Release...
                </button>
                <button
                    type="button"
                    disabled={!released}
                    title={released
                        ? undefined : "No version has been released yet."}
                    onClick={() => { onOpen("deploymentScript"); }}
                >
                    Generate Deployment Script...
                </button>
                <button
                    type="button"
                    disabled={!scripts}
                    title={scripts
                        ? undefined : "There is no deployment script yet."}
                    onClick={() => { onOpen("deploy"); }}
                >
                    Deploy Schema...
                </button>
            </div>
        </section>
    );
};
