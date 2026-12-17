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

import { isAbsolute, relative, sep } from "node:path";

import type {
    IMsmRemovedSchema,
    IMsmSettingsPreview,
} from "../mcp/msmApi.js";
import { sameName } from "../modeler/objectDiffMarks.js";
import { counted } from "../text.js";

/**
 * Remove Referenced Schema...: a schema an MSM project references taken
 * out of its `schemaDependencies`. msm says first what goes with it
 * (msm.set_project_settings' preview), which the confirmation lists
 * upfront; the write then drops the schema's diagram figures and deletes
 * a stored reference's file in one call.
 */

/** The command, on a referenced schema's row of the MSM Projects view. */
export const MSM_REMOVE_REFERENCE_COMMAND = "mariadb.msm.removeReferencedSchema";

/** The confirmation's button. */
export const REMOVE_REFERENCE = "Remove Referenced Schema";

/** Edit MSM Project's confirmation of a changed list: its button. */
export const SAVE_REFERENCES = "Save";

/**
 * @param projectPath The project folder.
 * @param path A path; an absolute one is made relative.
 *
 * @returns It relative to the project, with `/`, as msm.project.json and
 *          the confirmation name it.
 */
export const projectRelative = (projectPath: string, path: string): string => {
    return isAbsolute(path)
        ? relative(projectPath, path).split(sep).join("/") : path;
};

/**
 * @param schema The schema to remove.
 * @param projectSchema The project's own schema.
 * @param projectPath The project folder.
 * @param removed What msm's preview says goes with it; nothing where it
 *                listed none.
 * @param warnings Why msm's lists may be incomplete.
 *
 * @returns The confirmation: its message and, upfront, every effect -
 *          the file deleted, the figures each diagram loses, and the
 *          project's own keys and views left pointing into a schema no
 *          longer referenced.
 */
export const removalQuestion = (
    schema: string,
    projectSchema: string,
    projectPath: string,
    removed: IMsmRemovedSchema | undefined,
    warnings: readonly string[],
): { message: string; detail: string } => {
    const paragraphs = removalEffects(schema, projectSchema, projectPath,
        removed);
    if (warnings.length > 0) {
        paragraphs.push(`msm may not have found everything: ${
            warnings.join(" ")}`);
    }

    return {
        message: `Remove ${schema} from ${projectSchema}'s referenced schemas?`,
        detail: paragraphs.join("\n\n"),
    };
};

/**
 * Edit MSM Project's confirmation, where its References tab changed the
 * list: what goes with each schema taken out, as Remove Referenced
 * Schema... lists it, then msm's warnings (a schema given another
 * source: the diagrams whose figures follow the new source's objects).
 *
 * @param projectSchema The project's own schema.
 * @param projectPath The project folder.
 * @param kept The schemas the new list references: one msm names as
 *             removed but still listed only changes its source (a stored
 *             reference's file goes).
 * @param preview What msm.set_project_settings' preview says of the new
 *                list.
 *
 * @returns The confirmation; undefined where msm names nothing, as for
 *          a schema only added.
 */
export const referencesQuestion = (
    projectSchema: string,
    projectPath: string,
    kept: readonly string[],
    preview: IMsmSettingsPreview,
): { message: string; detail: string } | undefined => {
    if (preview.removed_schemas.length === 0
        && preview.warnings.length === 0) {
        return undefined;
    }
    const paragraphs = preview.removed_schemas.map((removed) => {
        const moved = kept.some((schema) => {
            return sameName(schema, removed.schema);
        });

        if (moved) {
            // Its file and figures go; its keys and views stay valid.
            const lost = lostEffects(projectPath, removed);

            return lost.length === 0
                ? `${removed.schema} gets another source; nothing of it `
                    + "is deleted."
                : `${removed.schema} gets another source:\n${bullets(lost)}`;
        }

        return `Removing ${removed.schema}:\n${removalEffects(removed.schema,
            projectSchema, projectPath, removed).join("\n\n")}`;
    });
    if (preview.warnings.length > 0) {
        paragraphs.push(`msm warns:\n${bullets(preview.warnings)}`);
    }

    return {
        message: `Save the changes to ${projectSchema}'s referenced schemas?`,
        detail: paragraphs.join("\n\n"),
    };
};

/**
 * @param lines Lines of a list.
 *
 * @returns Them as bullets, one per line.
 */
const bullets = (lines: readonly string[]): string => {
    return lines.map((line) => { return `• ${line}`; }).join("\n");
};

/**
 * @param projectPath The project folder.
 * @param removed What msm's preview says goes with a schema, if anything.
 *
 * @returns What it takes along: the stored reference's file deleted, the
 *          figures and lines each diagram loses.
 */
const lostEffects = (
    projectPath: string,
    removed: IMsmRemovedSchema | undefined,
): string[] => {
    const effects: string[] = [];
    if (removed?.file !== undefined) {
        effects.push(`The stored reference's file `
            + `${projectRelative(projectPath, removed.file)} is deleted.`);
    }
    for (const diagram of removed?.diagrams ?? []) {
        effects.push(`The diagram ${diagram.name} loses `
            + `${counted(diagram.figures.length, "figure")} `
            + `(${diagram.figures.join(", ")})`
            + (diagram.connections === 0 ? "."
                : ` and ${counted(diagram.connections, "line")}.`));
    }

    return effects;
};

/**
 * @param schema A schema no longer referenced at all.
 * @param projectSchema The project's own schema.
 * @param projectPath The project folder.
 * @param removed What msm's preview says goes with it, if anything.
 *
 * @returns The paragraphs naming what goes with it: the file deleted and
 *          the figures each diagram loses (or that no diagram shows it),
 *          then the project's own keys and views left pointing into it.
 */
const removalEffects = (
    schema: string,
    projectSchema: string,
    projectPath: string,
    removed: IMsmRemovedSchema | undefined,
): string[] => {
    const effects = lostEffects(projectPath, removed);
    const paragraphs = [effects.length === 0
        ? `No diagram shows ${schema}'s objects.` : bullets(effects)];
    const left = [
        ...(removed?.foreign_keys ?? []).map((key) => {
            return `The foreign key ${key.table}.${key.name} references `
                + `${key.references.schema}.${key.references.table}.`;
        }),
        ...(removed?.views ?? []).map((view) => {
            return `The view ${view.name} reads ${schema}.`;
        }),
    ];
    if (left.length > 0) {
        paragraphs.push(`${projectSchema}'s own objects still use ${schema}; `
            + "they are kept as they are, but no diagram draws their links "
            + "to it any more, and Deploy Schema's check of the referenced "
            + `schemas still needs ${schema} on the server:\n`
            + bullets(left));
    }

    return paragraphs;
};
