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

import type { ObjectType } from "../mcp/types.js";
import type {
    DiagramObjectRef,
    ISchemaObjectRef,
    ModelerTarget,
    SchemaObjectPlace,
} from "../modeler/modelerProtocol.js";
import type { IMsmDependencyValues } from "./msmFields.js";

/**
 * Objects of another MSM project dropped on a project's diagram: placed
 * as objects of a schema the diagram's project references, which a drop
 * of a project it does not reference yet offers to link. Pure, and free
 * of `vscode`: the diagram viewer's bundle reads the drop with it.
 */

/** What a schema referenced on a diagram can show: msm's figures. */
const REFERENCEABLE: ReadonlySet<ObjectType> =
    new Set<ObjectType>(["table", "view", "sequence"]);

/** The objects of another project a drop carries, and that project. */
export interface IOtherProjectDrop {
    projectPath: string;
    objects: ISchemaObjectRef[];
}

/**
 * @param dropped A drop's objects, with where each is, none of them of
 *                the diagram's own schema.
 * @param target What the diagram shows.
 *
 * @returns The objects of one other MSM project a project's diagram can
 *          show as a referenced schema's; why the drop places none where
 *          it is of other projects but cannot; nothing where it is of no
 *          other project (a live schema's objects, or none).
 */
export const otherProjectDrop = (
    dropped: ReadonlyArray<{ place: SchemaObjectPlace; ref: DiagramObjectRef }>,
    target: ModelerTarget,
): IOtherProjectDrop | string | undefined => {
    if (target.kind !== "project") {
        return undefined;
    }
    const others = dropped.flatMap(({ place, ref }) => {
        return "projectPath" in place
            && place.projectPath !== target.projectPath
            ? [{ projectPath: place.projectPath, ref }] : [];
    });
    if (others.length === 0) {
        return undefined;
    }
    const projects = new Set(others.map(({ projectPath }) => {
        return projectPath;
    }));
    if (projects.size > 1) {
        return "Objects of one other MSM project at a time can be placed on "
            + "this diagram.";
    }
    // The other project's own: an object it references in turn is not
    // of its schema.
    const objects = others.flatMap(({ ref }) => {
        return ref.type !== "rest" && ref.schema === undefined
            && REFERENCEABLE.has(ref.type) ? [ref] : [];
    });
    if (objects.length === 0) {
        return "Only tables, views and sequences of another MSM project's "
            + "schema can be placed on this diagram.";
    }

    return { projectPath: others[0].projectPath, objects };
};

/**
 * @param dependencies The schemas a project references.
 * @param schema A schema.
 *
 * @returns Its entry among them, whatever its case: msm keeps no two
 *          whose names differ only in case.
 */
export const dependencyOf = (
    dependencies: readonly IMsmDependencyValues[],
    schema: string,
): IMsmDependencyValues | undefined => {
    const name = schema.toLowerCase();

    return dependencies.find((dependency) => {
        return dependency.schema.toLowerCase() === name;
    });
};

/**
 * @param objects Objects of another project's schema.
 * @param schema That schema, as the diagram's project spells it.
 *
 * @returns Them as objects of a schema the project references.
 */
export const referencedRefs = (
    objects: readonly ISchemaObjectRef[],
    schema: string,
): ISchemaObjectRef[] => {
    return objects.map((object) => { return { ...object, schema }; });
};

/**
 * @param objects The objects dropped.
 * @param schema Their schema.
 * @param fromName The name of the project folder they are of.
 * @param projectSchema The diagram's project's schema.
 *
 * @returns The question that links the other project: its message and
 *          its detail.
 */
export const linkQuestion = (
    objects: readonly ISchemaObjectRef[],
    schema: string,
    fromName: string,
    projectSchema: string,
): { message: string; detail: string } => {
    const what = objects.length === 1
        ? `the ${objects[0].type} ${schema}.${objects[0].name}`
        : `${objects.length} objects of ${schema}`;

    return {
        message: `Add ${schema} as a referenced schema of ${projectSchema}?`,
        detail: `The schema ${schema} is kept in the MSM project `
            + `${fromName}, which ${projectSchema} does not reference. `
            + `Linking that project adds ${schema} to ${projectSchema}'s `
            + `referenced schemas, and places ${what} on the diagram.`,
    };
};
