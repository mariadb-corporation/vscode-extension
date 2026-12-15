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
import type { IProjectPageRef }
    from "../../../../src/overview/overviewProtocol.js";
import { ProjectInformation } from "../../msm/ProjectInformation.js";
import { CollapsibleSection } from "../CollapsibleSection.js";
import { SchemasSection } from "../instance/SchemasSection.js";
import { useSubPageMessages, type ISubPageProps } from "../pages.js";

/**
 * The MSM Project page: what the project's files say about it, with the
 * Project Information dialog's buttons, and below it the project's schema
 * and the schemas it references, as the Database Instance page lists a
 * server's - from the project's development script, not a server.
 */

/** The ids its sections are kept collapsed under. */
const INFORMATION_SECTION = "project.information";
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
    const { pageKey, collapsed, setCollapsed, send } = props;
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

    /**
     * @param section A section's id.
     *
     * @returns Whether it is collapsed, and what collapses it.
     */
    const toggle = (section: string): {
        collapsed: boolean;
        onToggle(isCollapsed: boolean): void;
    } => {
        return {
            collapsed: collapsed[section] ?? false,
            onToggle: (isCollapsed) => { setCollapsed(section, isCollapsed); },
        };
    };

    const { project, failed } = state;

    return (
        <div class="overview-project">
            <CollapsibleSection
                title="MSM Project Information"
                {...toggle(INFORMATION_SECTION)}
            >
                {failed !== undefined && (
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
                )}
                {project === undefined && failed === undefined && (
                    <div class="schema-note">Reading the project...</div>
                )}
                {project !== undefined && (
                    <ProjectInformation
                        project={project}
                        onOpen={(what) => {
                            send({ type: "projectOpen", what });
                        }}
                    />
                )}
            </CollapsibleSection>
            {/* Listed once the project was read, and not again for each
                read after it: the host says when its schemas changed. */}
            <SchemasSection
                pageKey={pageKey}
                reached={project === undefined ? undefined : pageKey}
                {...toggle(SCHEMAS_SECTION)}
                send={send}
                project={{ schema: project?.schemaName }}
            />
        </div>
    );
};
