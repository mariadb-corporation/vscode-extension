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
 * section of the project's page in the MariaDB Overview, laid out as that
 * page's Database Instance sibling lays out a server - its icon and name,
 * what it is under them, and its versions in a second column. Styled by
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
 * @returns What it is, under its name: a caption and a value each.
 */
export const projectIdentityRows = (
    project: IMsmProjectContext,
): Array<[string, string]> => {
    return [
        ["Schema", project.schemaName],
        ["Project Folder", project.projectPath],
        ["License", project.license],
        ["Copyright", project.copyrights.map((copyright) => {
            return `${copyright.holder} (${copyrightYears(copyright)})`;
        }).join("; ") || "None"],
    ];
};

/**
 * @param project A project, as read.
 *
 * @returns Where its versions stand, the second column: a caption and a
 *          value each.
 */
export const projectVersionRows = (
    project: IMsmProjectContext,
): Array<[string, string]> => {
    return [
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
 * @param rows Facts of a project, by caption.
 *
 * @returns Them as a list, a caption and its value a line.
 */
const factList = (rows: Array<[string, string]>): preact.JSX.Element => {
    return (
        <dl class="msm-project-facts">
            {rows.map(([caption, value]) => {
                return (
                    <div key={caption} class="msm-info-row">
                        {/* As a connection's details are labelled. */}
                        <dt>{caption}:</dt>
                        <dd>{value}</dd>
                    </div>
                );
            })}
        </dl>
    );
};

/**
 * @param props `project`, as read; `name`, what it is called (its caption
 *              in the MSM Projects list), its schema where left out;
 *              `onOpen`, what a button does: the development script, or
 *              one of the project's dialogs; `notes`, said under its name
 *              before its facts (why it could not be read again).
 *
 * @returns The project's information and its buttons.
 */
export const ProjectInformation = (props: {
    project: IMsmProjectContext;
    name?: string;
    onOpen(what: IMsmOpenMessage["what"]): void;
    notes?: preact.ComponentChildren;
}): preact.JSX.Element => {
    const { project, onOpen } = props;
    const name = props.name ?? project.schemaName;
    const released = project.releasedVersions.length > 0;
    const scripts = project.deploymentScriptVersions.length > 0;

    return (
        <section class="msm-project">
            {/* What it is on the left, where its versions stand on the right. */}
            <div class="msm-project-columns">
                <div class="msm-project-column">
                    <ProjectTitle name={name} />
                    {props.notes}
                    {factList(projectIdentityRows(project))}
                </div>
                <div class="msm-project-column msm-project-versions">
                    {factList(projectVersionRows(project))}
                </div>
            </div>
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

/**
 * The project's title, as a connection's on its Database Instance page:
 * the MSM project icon, and beside it its label over its name.
 *
 * @param props `name`, what the project is called.
 *
 * @returns The title.
 */
export const ProjectTitle = (props: { name: string }): preact.JSX.Element => {
    return (
        <div class="msm-project-title">
            <span class="msm-project-icon codicon codicon-package"
                aria-hidden="true" />
            <div class="msm-project-identity">
                <div class="msm-project-label">MSM Project</div>
                <div class="msm-project-name" data-tooltip={props.name}>
                    {props.name}
                </div>
            </div>
        </div>
    );
};
