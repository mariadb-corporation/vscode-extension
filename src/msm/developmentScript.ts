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

import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { IReferencedSchema } from "../modeler/modelFormat.js";
import { REST_SECTION } from "../mrs/restScript.js";
import { lineOf } from "../text.js";
import type { IMsmRestDefinition } from "../tree/msmProjectsTreeProvider.js";
import { scriptSections } from "./scriptFormat.js";

/**
 * An MSM project's development script, read from disk. Free of `vscode`.
 */

/**
 * @param projectPath A project folder.
 * @param suffix What follows the schema's file name: `_next.sql`.
 *
 * @returns The file of the development folder msm names so, or undefined
 *          where `msm.project.json` cannot say.
 */
const developmentFile = async (
    projectPath: string,
    suffix: string,
): Promise<string | undefined> => {
    try {
        const settings = JSON.parse(await readFile(
            join(projectPath, "msm.project.json"), "utf8")) as
            { schemaFileName?: string };

        return settings.schemaFileName === undefined ? undefined
            : join(projectPath, "development",
                `${settings.schemaFileName}${suffix}`);
    } catch {
        return undefined;
    }
};

/**
 * @param projectPath A project folder.
 *
 * @returns Its development script, `development/<schema>_next.sql` as msm
 *          names it, or undefined where `msm.project.json` cannot say.
 */
export const developmentScript = (
    projectPath: string,
): Promise<string | undefined> => {
    return developmentFile(projectPath, "_next.sql");
};

/**
 * @param projectPath A project folder.
 *
 * @returns Its pending update script, `development/<schema>_update_next.sql`:
 *          the statements msm.edit_schema keeps for the next release, which
 *          msm.prepare_release moves into the release's update script and
 *          empties. Undefined where `msm.project.json` cannot say.
 */
export const pendingUpdateScript = (
    projectPath: string,
): Promise<string | undefined> => {
    return developmentFile(projectPath, "_update_next.sql");
};

/**
 * @param entry A schema's entry in a project's snapshot, if it has one.
 * @param projectPath The project.
 * @param schema The schema.
 *
 * @returns The entry; it throws where the project does not reference the
 *          schema.
 */
export const requireReferencedSchema = (
    entry: IReferencedSchema | undefined,
    projectPath: string,
    schema: string,
): IReferencedSchema => {
    if (entry === undefined) {
        throw new Error(`The MSM project ${projectPath} does not `
            + `reference the schema ${schema}.`);
    }

    return entry;
};

/**
 * @param projectPath A project folder.
 * @param entry A stored reference of it, as its snapshot has it.
 *
 * @returns The reference's file, `development/references/<schema>.sql`
 *          as msm names it; undefined for a linked project, or a stored
 *          reference whose file is not there.
 */
export const referenceFile = (
    projectPath: string,
    entry: IReferencedSchema,
): string | undefined => {
    const [file] = entry.files ?? [];

    return entry.origin !== "file" || file === undefined ? undefined
        : join(projectPath, "development", file);
};

/**
 * @param projectPath A project folder.
 * @param entry A linked project of it, as its snapshot has it.
 *
 * @returns The linked project's folder, absolute; undefined for a stored
 *          reference. It throws for a linked project whose entry names no
 *          folder, rather than take it for a stored reference.
 */
export const linkedProjectPath = (
    projectPath: string,
    entry: Pick<IReferencedSchema, "name" | "origin" | "project">,
): string | undefined => {
    if (entry.origin !== "project") {
        return undefined;
    }
    // An empty folder would resolve to the project itself.
    if (entry.project === undefined || entry.project === "") {
        throw new Error(`The MSM project ${projectPath} links the schema `
            + `${entry.name} to a project, but its snapshot names no folder `
            + "of it.");
    }

    return resolve(projectPath, entry.project);
};

/**
 * @param script An MSM development script.
 *
 * @returns Its REST SQL - the body of MSM Section 180 - and the line it
 *          starts on, counted from 0; undefined where it has no such
 *          section. It throws a `SectionError` where msm would refuse the
 *          script's sections, rather than read from a script msm would not
 *          write back as it is.
 */
export const restSectionOf = (
    script: string,
): { sql: string; line: number } | undefined => {
    const section = scriptSections(script).find((candidate) => {
        return candidate.id === REST_SECTION;
    });

    return section === undefined ? undefined : {
        sql: script.slice(section.bodyStart, section.bodyEnd),
        line: lineOf(script, section.bodyStart),
    };
};

/**
 * @param projectPath A project folder.
 *
 * @returns Its REST SQL, MSM Section 180 of its development script, or
 *          undefined where it has no script or no such section.
 */
export const restDefinitionOf = async (
    projectPath: string,
): Promise<IMsmRestDefinition | undefined> => {
    const file = await developmentScript(projectPath);
    if (file === undefined) {
        return undefined;
    }
    let script: string;
    try {
        script = await readFile(file, "utf8");
    } catch {
        // msm.project.json names a script that is not there (yet).
        return undefined;
    }
    const section = restSectionOf(script);

    return section === undefined ? undefined : { file, ...section };
};
