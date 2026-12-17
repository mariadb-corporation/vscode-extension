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

import { useState } from "preact/hooks";

import type { IMsmProjectContext } from "../../../../src/msm/msmFields.js";
import { PROJECT_EDIT_COMMAND }
    from "../../../../src/overview/overviewModel.js";
import type {
    IProjectPageRef,
    OverviewWebviewMessage,
} from "../../../../src/overview/overviewProtocol.js";
import {
    ProjectInformation,
    ProjectTitle,
} from "../../msm/ProjectInformation.js";
import { post } from "../../vscodeApi.js";
import { CollapsibleSection } from "../CollapsibleSection.js";
import { SchemasSection } from "../instance/SchemasSection.js";
import {
    pageProject,
    sectionToggle,
    useSubPageMessages,
    type ISubPageProps,
} from "../pages.js";
import { DiagramsSection } from "./DiagramsSection.js";

/**
 * The MSM Project page: what the project's files say about it, with the
 * Project Information dialog's buttons, below it the project's diagrams,
 * and then the project's schema and the schemas it references, as the
 * Database Instance page lists a server's - from the project's
 * development script, not a server.
 */

/** The ids its sections are kept collapsed under. */
const INFORMATION_SECTION = "project.information";
const DIAGRAMS_SECTION = "project.diagrams";
const SCHEMAS_SECTION = "project.schemas";

/** What the page has of the project: what was read, or why it was not. */
interface IProjectState {
    project?: IMsmProjectContext;
    failed?: string;
}

/**
 * The page.
 *
 * @param props What every sub-page is handed.
 *
 * @returns The page.
 */
export const ProjectPage = (
    props: ISubPageProps<IProjectPageRef>,
): preact.JSX.Element => {
    const { page, pageKey, projects, send } = props;
    const [state, setState] = useState<IProjectState>({});
    useSubPageMessages(pageKey, (message) => {
        switch (message.type) {
            case "projectInfo": {
                setState({ project: message.project });
                break;
            }

            case "projectFailed": {
                // What was read before stays, beside why it is stale.
                setState((last) => {
                    return { ...last, failed: message.message };
                });
                break;
            }

            default: {
                break;
            }
        }
    });

    const { project, failed } = state;
    // As its tile has it: the caption, else the schema, else the folder.
    const listed = pageProject(page, { projects });
    const name = listed?.label ?? page.label;
    // Edit MSM Project, as from the project's row and tile - only where
    // its row offers it: not for a project whose folder is gone.
    const editProject = listed?.missing !== true ? (): void => {
        post<OverviewWebviewMessage>({
            type: "projectCommand",
            command: PROJECT_EDIT_COMMAND,
            projectPath: page.projectPath,
        });
    } : undefined;
    // Why it could not be read (again), and the button that reads it.
    const notes = failed !== undefined && (
        <div class="project-failed">
            <p class="schema-note schema-error">
                The project could not be read: {failed}
            </p>
            <button
                type="button"
                class="instance-connect"
                onClick={() => {
                    setState({ project });
                    send({ type: "retry" });
                }}
            >
                Read Again
            </button>
        </div>
    );

    return (
        <div class="overview-project">
            <CollapsibleSection
                title="MSM Project Information"
                {...sectionToggle(props, INFORMATION_SECTION)}
            >
                {/* Titled at once, by the project's tile; what was read
                    follows, or why it could not be. */}
                {project === undefined ? (
                    <>
                        <ProjectTitle name={name} onEdit={editProject} />
                        {failed === undefined ? (
                            <div class="schema-note project-reading">
                                Reading the project...
                            </div>
                        ) : notes}
                    </>
                ) : (
                    <ProjectInformation
                        project={project}
                        name={name}
                        notes={notes}
                        onOpen={(what) => {
                            send({ type: "projectOpen", what });
                        }}
                        onEdit={editProject}
                    />
                )}
            </CollapsibleSection>
            {/* Listed once the project was read, and not again for each
                read after it: the host sends what changed. */}
            <DiagramsSection
                pageKey={pageKey}
                reached={project === undefined ? undefined : pageKey}
                canCreate={listed?.missing !== true}
                {...sectionToggle(props, DIAGRAMS_SECTION)}
                send={send}
            />
            <SchemasSection
                pageKey={pageKey}
                reached={project === undefined ? undefined : pageKey}
                {...sectionToggle(props, SCHEMAS_SECTION)}
                send={send}
                project={{ schema: project?.schemaName }}
            />
        </div>
    );
};
