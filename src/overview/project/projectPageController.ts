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

import type { DetailsAction } from "../../details/objectDetails.js";
import { OBJECT_GROUP_LABELS, type ObjectType } from "../../mcp/types.js";
import type { ISchemaDefinition } from "../../modeler/modelFormat.js";
import type { IMsmProjectContext } from "../../msm/msmFields.js";
import { errorText } from "../../text.js";
import type { IOverviewSubPage } from "../overviewSubPage.js";
import type { IProjectPageRef } from "../overviewProtocol.js";
import type {
    IProjectDiagram,
    ProjectHostMessage,
    ProjectOpenTarget,
    ProjectWebviewMessage,
} from "./projectProtocol.js";
import {
    batchOf,
    objectNames,
    projectSchemas,
    schemaObjectsOf,
} from "./projectSchemas.js";

/**
 * How long the controller waits after the MSM Projects view was redrawn
 * before it reads the project again: a change on disk redraws it more
 * than once.
 */
export const PROJECT_SETTLE_MS = 250;

/** What a project without a snapshot says in place of its objects. */
export const NO_SNAPSHOT = "The schema has no snapshot yet. Update Schema "
    + "Snapshot, on the schema's row of the MSM Projects view, makes it "
    + "from the development script.";

/** What the controller needs of the extension. */
export interface IProjectPageServices {
    /**
     * @param projectPath The project folder.
     *
     * @returns What `msm.get_project_information` says of it, as the
     *          project's dialogs show it; quietly, no action of the
     *          Actions tab.
     */
    readProject(projectPath: string): Promise<IMsmProjectContext>;
    /**
     * @param projectPath The project folder.
     *
     * @returns msm's snapshot of its development script, as the MSM
     *          Projects view keeps it until its next refresh; nothing
     *          where the project has none.
     */
    snapshot(projectPath: string): Promise<ISchemaDefinition | undefined>;
    /**
     * @param listener Called whenever the MSM Projects view reads projects
     *                 again: with a project's folder where only its reads
     *                 were dropped, with nothing where the list itself was.
     *
     * @returns What stops the listening.
     */
    onDidChangeProjects(
        listener: (projectPath: string | undefined) => void,
    ): { dispose(): void };
    /**
     * @param projectPath The project folder.
     *
     * @returns Its schema diagrams, as the MSM Projects view lists them.
     */
    diagrams(projectPath: string): Promise<IProjectDiagram[]>;
    /**
     * @param listener Called whenever the MSM Projects view's diagram
     *                 listing may have changed: with a project's folder
     *                 (read again, or a diagram of it saved), with nothing
     *                 for every project.
     *
     * @returns What stops the listening.
     */
    onDidChangeDiagrams(
        listener: (projectPath: string | undefined) => void,
    ): { dispose(): void };
    /**
     * Opens one of the project's diagrams in the diagram viewer.
     *
     * @param projectPath The project folder.
     * @param name The diagram.
     */
    openDiagram(projectPath: string, name: string): void;
    /**
     * Runs New Schema Diagram on the project: asks for the name, makes the
     * diagram and opens it.
     *
     * @param projectPath The project folder.
     *
     * @returns Once done or cancelled.
     */
    newDiagram(projectPath: string): Promise<void>;
    /**
     * Opens the development script, or one of the project's dialogs, as
     * the project information's buttons do.
     *
     * @param project The project, as last read.
     * @param what Which.
     */
    open(project: IMsmProjectContext, what: ProjectOpenTarget): Promise<void>;
    /**
     * Shows an object of the project's schema, or of one it references, in
     * Object Details, as selecting its row in the MSM Projects view does.
     *
     * @param projectPath The project folder.
     * @param type Its type.
     * @param name Its name.
     * @param reference The schema it is of, where that is one the project
     *                  references; left out for the project's own.
     */
    showObject(projectPath: string, type: ObjectType, name: string,
        reference?: string): void;
    /**
     * Does what an object's hover button says: edits a table of the
     * project's schema, or of a schema it references where that table is
     * kept.
     *
     * @param projectPath The project folder.
     * @param schema The table's schema.
     * @param name The table.
     * @param action What to do.
     * @param reference The schema it is of, where that is one the project
     *                  references; left out for the project's own.
     */
    objectAction(
        projectPath: string,
        schema: string,
        name: string,
        action: DetailsAction,
        reference?: string,
    ): void;
    /** How many schemas and objects a batch holds: the views' settings. */
    readonly pageSizes: { schemas(): number; objects(): number };
    /** Writes to the extension's log. */
    log(message: string): void;
}

/**
 * The host's half of the MSM Project page: reads the project's
 * information once the page opens, when its Read Again asks after a
 * failure, and whenever the MSM Projects view was redrawn - then sent
 * only where it differs from what the page has. Its Diagrams section gets
 * the project's diagrams once it asks, and again where they differ after
 * the view's diagram listing changed. Its Schemas section lists
 * the project's schema and the schemas it references from msm's snapshot,
 * the one the MSM Projects view keeps, a batch at a time as a server's
 * are; a snapshot read anew tells the section to list again.
 */
export class ProjectPageController implements IOverviewSubPage {
    #disposed = false;
    /** Each read; a newer one makes the one under way stale. */
    #reading = 0;
    #listening?: { dispose(): void };
    #diagramsListening?: { dispose(): void };
    #settling?: ReturnType<typeof setTimeout>;
    /** What the last read found, and as what text the page has it. */
    #project?: IMsmProjectContext;
    #sent?: string;
    /** The snapshot the section last listed from. */
    #listed?: { definition: ISchemaDefinition | undefined };
    /**
     * The diagrams as the page has them, as text; nothing until the
     * Diagrams section asked for them.
     */
    #diagramsSent?: string;
    /**
     * Whether the Diagrams section asked for them: a change while the
     * first listing is under way lists again.
     */
    #diagramsAsked = false;
    /** Each listing of the diagrams; a newer one makes the one under way stale. */
    #diagramsListing = 0;

    /**
     * @param page The page: the project it is of.
     * @param services What it needs of the extension.
     * @param post Sends a message to the page.
     */
    public constructor(
        private readonly page: IProjectPageRef,
        private readonly services: IProjectPageServices,
        private readonly post: (message: ProjectHostMessage) => void,
    ) { }

    public start(): void {
        this.#listening = this.services.onDidChangeProjects((changed) => {
            // Another project's reads say nothing of this one.
            if (changed !== undefined && changed !== this.page.projectPath) {
                return;
            }
            clearTimeout(this.#settling);
            this.#settling = setTimeout(() => {
                void this.#read(false);
            }, PROJECT_SETTLE_MS);
        });
        this.#diagramsListening = this.services.onDidChangeDiagrams(
            (changed) => {
                if (changed === undefined
                    || changed === this.page.projectPath) {
                    void this.#sendDiagrams(false);
                }
            });
        void this.#read(true);
    }

    public async onMessage(message: ProjectWebviewMessage): Promise<void> {
        const { projectPath } = this.page;
        const { services } = this;
        switch (message.type) {
            case "retry": {
                await this.#read(true);
                break;
            }

            case "projectOpen": {
                if (this.#project !== undefined) {
                    await services.open(this.#project, message.what);
                }
                break;
            }

            case "listDiagrams": {
                await this.#sendDiagrams(true);
                break;
            }

            case "openDiagram": {
                services.openDiagram(projectPath, message.name);
                break;
            }

            // The view's refresh after it sends the new list.
            case "newDiagram": {
                await services.newDiagram(projectPath);
                break;
            }

            case "listSchemas": {
                const { filter, offset } = message;
                await this.#list("the schemas", async () => {
                    const project = await this.#known();
                    const batch = batchOf(
                        projectSchemas(project.schemaName,
                            await this.#snapshot()),
                        filter, offset, services.pageSizes.schemas(),
                        (schema) => { return schema.name; });

                    return {
                        type: "schemas", filter, offset, ...batch,
                        names: batch.names.map((schema) => {
                            return schema.name;
                        }),
                        system: [],
                        referenced: batch.names.filter((schema) => {
                            return schema.referenced;
                        }).map(({ name, error }) => { return { name, error }; }),
                    };
                }, (error) => {
                    return { type: "schemasFailed", filter, offset,
                        message: error };
                });
                break;
            }

            case "listObjects": {
                const { schema, objectType, filter, offset } = message;
                await this.#list(`the ${OBJECT_GROUP_LABELS[objectType]
                    .toLowerCase()} of '${schema}'`, async () => {
                    const project = await this.#known();
                    const definition = await this.#snapshot();
                    if (definition === undefined) {
                        throw new Error(NO_SNAPSHOT);
                    }
                    const objects = schemaObjectsOf(project.schemaName,
                        definition, schema);

                    return {
                        type: "objects", schema, objectType, filter, offset,
                        ...batchOf(objects === undefined ? []
                            : objectNames(objects, objectType),
                        filter, offset, services.pageSizes.objects(),
                        (name) => { return name; }),
                    };
                }, (error) => {
                    return { type: "objectsFailed", schema, objectType,
                        filter, offset, message: error };
                });
                break;
            }

            // A referenced schema's object is shown, and its table edited,
            // where it is kept: its stored reference, or the project it
            // links. The host refuses a schema the project does not
            // reference.
            case "showObject":
            case "objectAction": {
                const own = this.#project?.schemaName;
                if (own === undefined) {
                    break;
                }
                const reference = message.schema === own ? undefined
                    : message.schema;
                if (message.type === "showObject") {
                    services.showObject(projectPath, message.objectType,
                        message.name, reference);
                } else {
                    services.objectAction(projectPath, message.schema,
                        message.name, message.action, reference);
                }
                break;
            }

            default: {
                break;
            }
        }
    }

    public dispose(): void {
        this.#disposed = true;
        clearTimeout(this.#settling);
        this.#listening?.dispose();
        this.#diagramsListening?.dispose();
    }

    /**
     * Lists the project's diagrams and sends them, or why they could not be
     * listed; neither once the page closed or a newer listing started.
     *
     * @param asked Whether the section asked for them: sent even where
     *              they are what the page has. Otherwise sent only where
     *              they differ, and only once the section asked before.
     *
     * @returns Nothing.
     */
    async #sendDiagrams(asked: boolean): Promise<void> {
        if (asked) {
            this.#diagramsAsked = true;
        } else if (!this.#diagramsAsked) {
            return;
        }
        const listing = ++this.#diagramsListing;
        const current = (): boolean => {
            return !this.#disposed && listing === this.#diagramsListing;
        };
        const { projectPath } = this.page;
        try {
            const diagrams = (await this.services.diagrams(projectPath))
                .map(({ name, figures }) => { return { name, figures }; });
            const text = JSON.stringify(diagrams);
            if (current() && (asked || text !== this.#diagramsSent)) {
                this.#diagramsSent = text;
                this.post({ type: "diagrams", diagrams });
            }
        } catch (error) {
            if (current()) {
                this.services.log("The MSM Project page could not list the "
                    + `diagrams of '${projectPath}': ${errorText(error)}`);
                // Listed again by the next change, whatever it finds.
                this.#diagramsSent = "";
                this.post({ type: "diagramsFailed",
                    message: errorText(error) });
            }
        }
    }

    /**
     * @returns The project as last read, read now where it was not yet.
     */
    async #known(): Promise<IMsmProjectContext> {
        this.#project ??= await this.services.readProject(
            this.page.projectPath);

        return this.#project;
    }

    /**
     * @returns The snapshot, as the MSM Projects view keeps it, noted as
     *          the one the section listed from.
     */
    async #snapshot(): Promise<ISchemaDefinition | undefined> {
        const definition = await this.services.snapshot(this.page.projectPath);
        this.#listed = { definition };

        return definition;
    }

    /**
     * Lists one batch the Schemas section asked for and sends it, or why
     * it could not be listed; neither once the page closed.
     *
     * @param what What is listed, for the log.
     * @param list Lists it, into the message that sends the batch.
     * @param failed The message that says why it could not be listed.
     *
     * @returns Nothing.
     */
    async #list(
        what: string,
        list: () => Promise<ProjectHostMessage>,
        failed: (message: string) => ProjectHostMessage,
    ): Promise<void> {
        try {
            const message = await list();
            if (!this.#disposed) {
                this.post(message);
            }
        } catch (error) {
            if (!this.#disposed) {
                // No snapshot yet is the project's state, not a failure.
                if (errorText(error) !== NO_SNAPSHOT) {
                    this.services.log("The MSM Project page could not list "
                        + `${what} of '${this.page.projectPath}': ${
                            errorText(error)}`);
                }
                this.post(failed(errorText(error)));
            }
        }
    }

    /**
     * Reads the project's information and sends it, unless the page
     * closed or a newer read started meanwhile; says why where it could
     * not. A read the MSM Projects view's redraw asked for sends only what
     * differs from what the page has, and tells the Schemas section to
     * list again where the view has read the snapshot anew.
     *
     * @param asked Whether the page asked for it: it opened, or its Read
     *              Again was pressed.
     *
     * @returns Nothing.
     */
    async #read(asked: boolean): Promise<void> {
        const reading = ++this.#reading;
        const current = (): boolean => {
            return !this.#disposed && reading === this.#reading;
        };
        const { projectPath } = this.page;
        try {
            const project = await this.services.readProject(projectPath);
            if (!current()) {
                return;
            }
            const text = JSON.stringify(project);
            this.#project = project;
            if (asked || text !== this.#sent) {
                this.#sent = text;
                this.post({ type: "projectInfo", project });
            }
        } catch (error) {
            if (current()) {
                this.services.log("The MSM Project page could not read "
                    + `'${projectPath}': ${errorText(error)}`);
                this.#sent = undefined;
                this.post({ type: "projectFailed",
                    message: errorText(error) });
            }

            return;
        }
        // Nothing listed yet (the page just opened): nothing to list again.
        // A Read Again checks too: a failed read skipped the check.
        if (this.#listed === undefined) {
            return;
        }
        // Read by the view since the section listed: its objects may
        // have changed.
        const definition = await this.services.snapshot(projectPath)
            .catch(() => { return undefined; });
        if (current() && definition !== this.#listed.definition) {
            this.#listed = undefined;
            this.post({ type: "schemasChanged" });
        }
    }
}
