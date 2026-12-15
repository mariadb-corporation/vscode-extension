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
 * `pageHeader.css` and `projectInformation.css`, which both bundles
 * import.
 */

/**
 * @param project A project, as read.
 *
 * @returns What it is, under its name: a caption and a value each.
 */
const projectIdentityRows = (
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
const projectVersionRows = (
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
        <dl class="page-facts">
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
 *              before its facts (why it could not be read again);
 *              `onEdit`, where given, the edit button beside its label.
 *
 * @returns The project's information and its buttons.
 */
export const ProjectInformation = (props: {
    project: IMsmProjectContext;
    name?: string;
    onOpen(what: IMsmOpenMessage["what"]): void;
    notes?: preact.ComponentChildren;
    onEdit?(): void;
}): preact.JSX.Element => {
    const { project, onOpen } = props;
    const name = props.name ?? project.schemaName;
    const released = project.releasedVersions.length > 0;
    const scripts = project.deploymentScriptVersions.length > 0;

    return (
        <section class="msm-project">
            {/*
              * The title across the top; under it what the project is on
              * the left, where its versions stand on the right.
              */}
            <div class="msm-project-columns">
                <div class="msm-project-head">
                    <ProjectTitle name={name} onEdit={props.onEdit} />
                    {props.notes}
                </div>
                {factList(projectIdentityRows(project))}
                {factList(projectVersionRows(project))}
            </div>
            <div class="msm-info-actions">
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
 * The small edit button beside a page's label: Connection, MSM Project.
 *
 * @param props `label`, its tooltip and accessible name; `onClick`.
 *
 * @returns The button.
 */
export const EditButton = (props: {
    label: string;
    onClick(): void;
}): preact.JSX.Element => {
    return (
        <button
            type="button"
            class="page-label-edit codicon codicon-edit"
            data-tooltip={props.label}
            aria-label={props.label}
            onClick={props.onClick}
        />
    );
};

/**
 * The project's title, as a connection's on its Database Instance page:
 * the MSM Schema Management activity bar icon, and beside it its label
 * over its name.
 *
 * @param props `name`, what the project is called; `onEdit`, where given,
 *              the edit button beside its label.
 *
 * @returns The title.
 */
export const ProjectTitle = (props: {
    name: string;
    onEdit?(): void;
}): preact.JSX.Element => {
    return (
        <div class="page-title">
            <span class="page-icon msm-project-icon" aria-hidden="true" />
            <div class="page-identity">
                <div class="page-label">
                    MSM Project
                    {props.onEdit && (
                        <EditButton label="Edit MSM Project"
                            onClick={props.onEdit} />
                    )}
                </div>
                <div class="page-name" data-tooltip={props.name}>
                    {props.name}
                </div>
            </div>
        </div>
    );
};
