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

import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry }
    from "three/examples/jsm/lines/LineSegmentsGeometry.js";

import type { IMsmSchemaEdit } from "../../../src/mcp/msmApi.js";
import {
    figureColor,
    figureType,
    IMAGE_FIGURE,
    inElevationRange,
    isSectionOption,
    LAYER_COLOR,
    SECTION_OPTIONS,
    sectionOptionOn,
    showsRestObject,
    UPRIGHT_DEPTH,
    type SectionOption,
    type IDiagramDiff,
    type IModelConnection,
    type IModelDiagram,
    type IModelFigure,
    type IModelLayer,
    type IOutlineEvent,
    type IOutlineForeignKey,
    type IOutlineRoutine,
    type IOutlineTable,
    type IRestObjectDefinition,
    type SectionOptions,
} from "../../../src/modeler/modelFormat.js";
import type {
    DiagramObjectRef,
    IRestObjectPaths,
    ISchemaObjects,
} from "../../../src/modeler/modelerProtocol.js";
import {
    applySetup,
    contentExtent,
    fewestPages,
    type IDiagramSetup,
} from "../../../src/modeler/diagramSetup.js";
import {
    pageSettingsOf,
    type IPageSettings,
    type IRect,
} from "../../../src/modeler/pageSettings.js";
import type { IDetailEdits } from "../../../src/details/detailEdits.js";
import type {
    DiagramItem,
    DiagramItemChange,
} from "../../../src/details/objectDetails.js";
import {
    relationshipKindChange,
    relationshipKindOf,
    type IRelationshipKind,
    type ISchemaObjectLists,
} from "./schemaEdits.js";
import type {
    ICanvasHost,
    ICanvasItem,
    IEditSpec,
    IElevateSession,
    IFigureSet,
    IGrab,
    IGrabSession,
    IMenuEntry,
    IMoveSession,
    IProbe,
    IResizeSession,
    IToolSession,
} from "../canvas/canvasTypes.js";
import { boundsOf, type IPoint, type Segment } from "../canvas/geometry.js";
import {
    disposeGroup,
    DRAW_ORDER,
    HANDLE_PX,
    HANDLE_REACH_PX,
    handleSquare,
    liftScale,
    planeCenter,
    polylineSegments,
    rectSegments,
    roundedRect,
    segmentsGeometry,
    setDrawOrder,
    shadeSlab,
    slabUnder,
    Z,
} from "../canvas/threeHelpers.js";
import type { IDiagramTheme } from "../canvas/theme.js";
import {
    foreignKeyOf,
    otherSchemaOf,
    referencedObject,
    sameName,
    type ISchemaCatalog,
} from "./catalog.js";
import { syncConnections } from "./connectionSync.js";
import {
    DiagramTools,
    newId,
    type IPickedImage,
    type IToolEdit,
    type IToolHighlight,
    type IToolHit,
    type IToolPanel,
    type IToolTarget,
} from "./diagramTools.js";
import {
    crowsFoot,
    distanceToSegment,
    oneMarker,
    routeConnection,
    nearestDock,
    pointOnSide,
    sideSlots,
    spreadAnchors,
    standAnchors,
    standingSlots,
    atOfHeight,
    turnedMarker,
    type IAnchors,
    type IEndHeights,
    type IStand,
    type Side,
    splitStubs,
    type IRoute,
} from "./connectionGeometry.js";
import {
    containsPoint,
    containsRect,
    fitAround,
    layerAtPoint,
    layerRect,
    layerUnder,
    MIN_LAYER_HEIGHT,
    MIN_LAYER_WIDTH,
} from "./layerRules.js";
import {
    drawImageFigure,
    drawNote,
    plainFigureSize,
    sizedPicture,
    cssFont,
    parseWorkbenchFont,
} from "./noteCard.js";
import {
    CARD,
    cardItemAt,
    cardWidth,
    contrastingText,
    drawLabel,
    drawSideLabel,
    drawTableCard,
    diffColor,
    editRect,
    kindOf,
    shownObject,
    type FigureKind,
    layoutCard,
    MIN_FIGURE_WIDTH,
    eventCardContent,
    EXTENSION_MEMBER_KINDS,
    extensionMemberOf,
    extensionObjectOf,
    extensionObjectOfCommand,
    restObjectCardContent,
    routineCardContent,
    referencedCardContent,
    runExtensionCommand,
    isSectionToggle,
    SECTIONS,
    sectionShown,
    sectionOpen,
    sequenceCardContent,
    sequenceOf,
    tableCardContent,
    tableOf,
    viewCardContent,
    viewOf,
    type CardIcons,
    type ICardContent,
    type ICardItem,
    type ICardLayout,
    type MeasureText,
    type SectionToggle,
    withSectionOptions,
} from "./tableCard.js";
import { figureDiff, foreignKeyMark, withDiff } from "./diffMarks.js";

/**
 * The EER diagram as a figure set of the canvas: layers on the page, the
 * tables (Workbench's table figures) on them rising in the 3D view, and
 * the foreign keys between the tables in the crow's foot notation.
 *
 * One set per model: it shows one of the model's diagrams at a time
 * (`show`), and keeps the model's history across them, since a table
 * renamed on one diagram is renamed on all.
 *
 * The rules of tables and layers are Workbench's (see `layerRules.ts`): a
 * table lies on the smallest layer it lies fully inside, and is filed
 * under it with its position relative to it. Moving a layer moves every
 * table lying fully on it; raising one (Option + drag, 3D) raises the
 * tables filed under it.
 */

/**
 * How wide the connections are drawn, in CSS pixels. Fat lines: WebGL's
 * own are a pixel wide whatever is asked.
 */
const CONNECTION_WIDTH = 1.6;

/**
 * How wide they are drawn in the Navigator's overview, in CSS pixels: at
 * its scale the main view's width made a relationship a blot between two
 * tiny cards.
 */
const NAVIGATOR_CONNECTION_WIDTH = 0.5;

/**
 * A non-identifying relationship's dashes, as Workbench draws them: on
 * and off, in page units.
 */
const CONNECTION_DASH = { dashSize: 5, gapSize: 4 } as const;

/** The radius of a docking point, where a line meets its table. */
const DOCK_RADIUS = 4;

/** How much darker a docking point is than its table's colour. */
const DOCK_SHADE = 0.7;

/**
 * @param figure A table's figure.
 *
 * @returns The colour of the docking points on its sides: its own,
 *          darkened.
 */
const dockColor = (figure: IModelFigure): THREE.Color => {
    return new THREE.Color(figureColor(figure)).multiplyScalar(DOCK_SHADE);
};

/**
 * @param route A connection's route.
 * @param which One of its ends.
 *
 * @returns Where that end meets its table.
 */
const endPoint = (route: IRoute, which: "start" | "end"): IPoint => {
    return which === "start"
        ? route.points[0] : route.points[route.points.length - 1];
};

/**
 * @param color Its colour, where known already.
 *
 * @returns A docking point's disc, facing up (+z), for `placeDock`.
 */
const newDock = (
    color?: THREE.Color,
): THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial> => {
    const dock = new THREE.Mesh(new THREE.CircleGeometry(DOCK_RADIUS, 16),
        new THREE.MeshBasicMaterial(color === undefined ? {} : { color }));
    setDrawOrder(dock, DRAW_ORDER.connections + 0.5);

    return dock;
};

/**
 * Takes an object off the scene and releases what it holds on the GPU.
 *
 * @param object A mesh, a line or a group of them.
 */
const drop = (object: THREE.Object3D): void => {
    object.removeFromParent();
    disposeGroup(object);
};

/**
 * Puts a docking point on the side of a table's slab a line meets: upright
 * on the side's face, facing out, at the line's height; growing with the
 * lift as the slab does, so it is not seen in the 2D view.
 *
 * @param dock The point's disc, made facing up (+z).
 * @param at Where the line meets the side, on the page.
 * @param side The side.
 * @param z The line's height there.
 * @param lift How far the figures have risen.
 */
const placeDock = (
    dock: THREE.Object3D,
    at: IPoint,
    side: Side,
    z: number,
    lift: number,
): void => {
    // A hair out of the side, so the slab does not cover it.
    const out = 0.05;
    switch (side) {
        case "left": {
            dock.position.set(at.x - out, -at.y, z);
            dock.rotation.set(0, -Math.PI / 2, 0);
            break;
        }
        case "right": {
            dock.position.set(at.x + out, -at.y, z);
            dock.rotation.set(0, Math.PI / 2, 0);
            break;
        }
        // The page's top is the plane's +y.
        case "top": {
            dock.position.set(at.x, -at.y + out, z);
            dock.rotation.set(-Math.PI / 2, 0, 0);
            break;
        }
        default: {
            dock.position.set(at.x, -at.y - out, z);
            dock.rotation.set(Math.PI / 2, 0, 0);
        }
    }
    const size = liftScale(lift);
    dock.scale.set(size, size, size);
};

/** How near a connection a press takes it, in CSS pixels. */
const CONNECTION_REACH_PX = 4;


/**
 * How thick a card is: the slab under it, in page units. Just thick enough
 * for the icon and name its front side shows (`drawSideLabel`); an
 * upright card's depth on the page.
 */
const CARD_THICKNESS = UPRIGHT_DEPTH;

/** How far a card's slab lies inside the card's edge, in page units. */
const SLAB_INSET = 1;

/** `#heightOn`'s plane and hit, kept: a drag reads them every move. */
const HEIGHT_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0));
const HEIGHT_HIT = new THREE.Vector3();
const HEIGHT_RAY = new THREE.Ray();
const HEIGHT_INVERSE = new THREE.Matrix4();

/** How far a card's shadow reaches past the card on each side. */
const SHADOW_SPREAD = 2;

/**
 * How opaque a figure's shadow is: lighter on a light theme, where the
 * dark theme's showed as heavy grey on the white paper.
 */
const SHADOW_OPACITY = { dark: 0.18, light: 0.08 };

/** The corner radius of a layer: a little less than a card's. */
const LAYER_RADIUS = 5;

/**
 * How thick a layer's plate is, in page units: a thin slab it stands on,
 * its face, border and name on top (the user's request: the layers
 * extruded "a tiny bit"). Flat in 2D, as it grows with the lift.
 */
const LAYER_THICKNESS = 3;

/**
 * How near a layer's slab the pointer picks it in 2D Front, in pixels:
 * the slab is only a few pixels high there.
 */
const LAYER_FRONT_REACH_PX = 6;

/** A layer's name: where it sits, in page units from the layer's corner. */
const LAYER_LABEL = { left: 6, top: 4, height: 18, fontSize: 12 } as const;

/** A layer's colour where it has none. */
const DEFAULT_LAYER_COLOR = new THREE.Color("#e0e0e0");

/**
 * @param figure A figure.
 *
 * @returns How far it stands above its layer, kept in the layers' range.
 */
const ownElevation = (figure: IModelFigure): number => {
    return inElevationRange(figure.elevation ?? 0);
};

/** The texture scales a card is drawn at: device pixels per unit. */
const RASTER_STEPS = [0.25, 0.5, 1, 2, 3, 4];

/**
 * The front side's label: a plane as wide as the side is straight, as high
 * as the slab is thick, standing on the slab's front, in the slab's
 * coordinates (so it grows with the lift as the slab does). An upright
 * card's lies on its top instead, facing up, its own top towards the back
 * of the page: what 2D shows of the card.
 *
 * @param width The card's width.
 * @param height The card's height.
 * @param upright Whether the card stands (`uprightGeometry`).
 *
 * @returns The geometry.
 */
const sideLabelGeometry = (
    width: number,
    height: number,
    upright = false,
): THREE.BufferGeometry => {
    const geometry = new THREE.PlaneGeometry(sideLabelWidth(width),
        CARD_THICKNESS);
    if (upright) {
        // A hair above the top, so it wins the depth test.
        geometry.translate(0, CARD_THICKNESS / 2,
            height - SLAB_INSET + 0.05);

        return geometry;
    }
    // Stood up: its normal turns from +z to -y, its top to +z.
    geometry.rotateX(Math.PI / 2);
    // A hair in front of the side, so it wins the depth test.
    geometry.translate(0, -height / 2 + SLAB_INSET - 0.05,
        -CARD_THICKNESS / 2);

    return geometry;
};

/**
 * Stands a card's geometry up: turned up about x, its face towards the
 * page's bottom, where the 3D view looks from, its foot on z = 0, its
 * top (the card's header) at its height, and what was its depth below
 * the face reaching back from y = 0.
 *
 * @param geometry A card's or its slab's geometry, lying as a flat card's.
 * @param height The card's height.
 *
 * @returns It, stood up.
 */
const uprightGeometry = <T extends THREE.BufferGeometry>(
    geometry: T,
    height: number,
): T => {
    geometry.rotateX(Math.PI / 2);
    geometry.translate(0, 0, height / 2);

    return geometry;
};

/**
 * @param width The card's width.
 *
 * @returns How wide the slab's front side is straight, between its
 *          rounded corners.
 */
const sideLabelWidth = (width: number): number => {
    return Math.max(1, width - 2 * CARD.radius);
};

/**
 * @param theme The diagram's theme.
 *
 * @returns A shadow on the page, its geometry still to be set: built
 *          again on a change of theme (`setTheme`).
 */
const shadowMesh = (
    theme: IDiagramTheme,
): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> => {
    const shadow = new THREE.Mesh(new THREE.BufferGeometry(),
        new THREE.MeshBasicMaterial({
            color: theme.shadow,
            transparent: true,
            opacity: theme.dark ? SHADOW_OPACITY.dark : SHADOW_OPACITY.light,
            depthWrite: false,
        }));
    setDrawOrder(shadow, DRAW_ORDER.shadows);

    return shadow;
};

/**
 * A figure's shadow: a rounded rectangle around what it covers of the
 * page, centred on the origin, its corners concentric with the card's.
 *
 * @param width How wide the figure is on the page.
 * @param height How deep it is on the page.
 * @param radius Its corners' radius there: a lying card's, or none for an
 *               upright card's footprint, whose corners are square.
 *
 * @returns The geometry.
 */
const shadowGeometry = (
    width: number,
    height: number,
    radius: number = CARD.radius,
): THREE.BufferGeometry => {
    const w = width + 2 * SHADOW_SPREAD;
    const h = height + 2 * SHADOW_SPREAD;

    return new THREE.ShapeGeometry(
        roundedRect(-w / 2, -h / 2, w, h, radius + SHADOW_SPREAD), 6);
};

/**
 * A card's slab: the card's rounded outline extruded downwards, centred on
 * the origin with its top at z = 0, its sides shaded by the way they face.
 * The canvas's materials are unlit, so the shading is baked into vertex
 * colours.
 *
 * @param width The card's width.
 * @param height The card's height.
 * @param color The slab's colour, fully lit.
 *
 * @returns The geometry.
 */
const slabGeometry = (
    width: number,
    height: number,
    color: THREE.Color,
    upright = false,
): THREE.BufferGeometry => {
    // Inset a unit, inside the card's border: the card's anti-aliased
    // corner pixels are partly clear, and a slab as large as the card
    // showed through them as a light fringe outside the border.
    const geometry = new THREE.ExtrudeGeometry(
        roundedRect(-width / 2 + SLAB_INSET, -height / 2 + SLAB_INSET,
            width - 2 * SLAB_INSET, height - 2 * SLAB_INSET,
            CARD.radius - SLAB_INSET),
        { depth: CARD_THICKNESS, bevelEnabled: false, curveSegments: 8 });
    geometry.translate(0, 0, -CARD_THICKNESS);
    if (upright) {
        uprightGeometry(geometry, height);
    }

    return shadeSlab(geometry, color);
};

/**
 * A colour laid over another at an opacity, mixed in sRGB as the
 * framebuffer blends a transparent material.
 *
 * @param color The colour on top.
 * @param under The colour under it.
 * @param opacity How much of the top colour shows.
 *
 * @returns The mixed colour.
 */
const tintOver = (
    color: THREE.Color,
    under: THREE.Color,
    opacity: number,
): THREE.Color => {
    const top = color.getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
    const base = under.getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
    const mix = (a: number, b: number): number => {
        return b + (a - b) * opacity;
    };

    return new THREE.Color().setRGB(mix(top.r, base.r), mix(top.g, base.g),
        mix(top.b, base.b), THREE.SRGBColorSpace);
};

/**
 * Fat line geometry for segments whose height varies along them: each
 * point at its own z.
 *
 * @param segments The segments, with a height per end.
 *
 * @returns The geometry.
 */
const sloped = (
    segments: Array<[IPoint & { z: number }, IPoint & { z: number }]>,
): LineSegmentsGeometry => {
    const positions = new Float32Array(segments.length * 6);
    segments.forEach(([from, to], index) => {
        positions.set([from.x, -from.y, from.z, to.x, -to.y, to.z], index * 6);
    });

    return new LineSegmentsGeometry().setPositions(positions);
};

/** What a user can change of a table figure. */
type FigureState = Pick<IModelFigure, "left" | "top" | "width" | "height"
    | "manualSizing" | "expanded" | "columnsExpanded" | "indicesExpanded"
    | "foreignKeysExpanded" | "triggersExpanded" | "layer" | "elevation"
    | "color" | "upright" | "depth">;

/** What a user can change of a connection. */
type ConnectionState = Pick<IModelConnection, "middleSegmentOffset"
    | "drawSplit" | "startDock" | "endDock">;

/** What a user can change of a layer. */
type LayerState = Pick<IModelLayer, "left" | "top" | "width" | "height"
    | "name" | "elevation" | "color">;

/** The shown diagram's figures and layers, as they are. */
interface ISnapshot {
    figures: Array<[IModelFigure, FigureState]>;
    layers: Array<[IModelLayer, LayerState]>;
    connections: Array<[IModelConnection, ConnectionState]>;
    /** The diagram's own settings. */
    diagram: [IModelDiagram, DiagramState];
}

/** A diagram's own settings, which its setup and menu change. */
type DiagramState = SectionOptions & Pick<IModelDiagram, "pageSettings"
    | "width" | "height" | "description">;

const sectionOptions = (diagram: IModelDiagram): SectionOptions => {
    return {
        showIndexes: diagram.showIndexes,
        showForeignKeys: diagram.showForeignKeys,
        showSectionNames: diagram.showSectionNames,
    };
};

const diagramState = (diagram: IModelDiagram): DiagramState => {
    return {
        ...sectionOptions(diagram),
        pageSettings: diagram.pageSettings,
        width: diagram.width,
        height: diagram.height,
        description: diagram.description,
    };
};

const figureState = (figure: IModelFigure): FigureState => {
    return {
        left: figure.left,
        top: figure.top,
        width: figure.width,
        height: figure.height,
        manualSizing: figure.manualSizing,
        expanded: figure.expanded,
        columnsExpanded: figure.columnsExpanded,
        indicesExpanded: figure.indicesExpanded,
        foreignKeysExpanded: figure.foreignKeysExpanded,
        triggersExpanded: figure.triggersExpanded,
        layer: figure.layer,
        elevation: figure.elevation,
        color: figure.color,
        upright: figure.upright,
        depth: figure.depth,
    };
};

const connectionState = (connection: IModelConnection): ConnectionState => {
    return {
        middleSegmentOffset: connection.middleSegmentOffset,
        drawSplit: connection.drawSplit,
        startDock: connection.startDock,
        endDock: connection.endDock,
    };
};

const layerState = (layer: IModelLayer): LayerState => {
    return {
        left: layer.left,
        top: layer.top,
        width: layer.width,
        height: layer.height,
        name: layer.name,
        elevation: layer.elevation,
        color: layer.color,
    };
};

/**
 * @param a Objects of a snapshot, each with its state.
 * @param b Those of another.
 *
 * @returns Whether they are the same objects in the same states.
 */
const samePairs = <T, S extends object>(
    a: ReadonlyArray<readonly [T, S]>,
    b: ReadonlyArray<readonly [T, S]>,
): boolean => {
    return a.length === b.length && a.every(([object, state], index) => {
        const [other, otherState] = b[index];

        return object === other && sameState(state, otherState);
    });
};

/**
 * @param a A state.
 * @param b Another of the same kind.
 *
 * @returns Whether they are the same.
 */
const sameState = <T extends object>(a: T, b: T): boolean => {
    return (Object.keys(a) as Array<keyof T>).every((key) => {
        return a[key] === b[key];
    });
};

/**
 * What a figure is drawn as: a card (a table, a view, a routine group),
 * a note, or a picture (an image; a figure of a type the viewer does not
 * know is a frame saying so).
 */
/** A figure on the canvas. */
interface IFigureNode {
    kind: FigureKind;
    figure: IModelFigure;
    /** The layer the table is filed under, if any. */
    layer?: IModelLayer;
    layout: ICardLayout;
    mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
    slab: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    /** The icon and name on the slab's front side; a child of the slab. */
    side: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    shadow: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    /** The size the geometries were made for, so a move keeps them. */
    builtSize?: string;
    /** How far its slab's shading is lifted for the front view, 0..1. */
    builtFront?: number;
    /** Device pixels per unit the texture was drawn at. */
    rasterScale: number;
    item: ICanvasItem;
}

/** A layer on the canvas. */
interface ILayerNode {
    layer: IModelLayer;
    plate: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    /** The plate's slab, under its face. */
    slab: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    border: THREE.LineLoop<THREE.BufferGeometry, THREE.LineBasicMaterial>;
    label: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
    /** Its shadow on the page, while it stands above it. */
    shadow: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    labelWidth: number;
    builtName?: string;
    builtSize?: string;
    item: ICanvasItem;
}

/** A foreign key on the canvas. */
interface IConnectionNode {
    connection: IModelConnection;
    start: IFigureNode;
    end: IFigureNode;
    /** The route: dashed for a non-identifying relationship. */
    line: LineSegments2;
    /** The end markers (crow's foot, bars): solid, whatever the route. */
    markers: LineSegments2;
    /** Whether the foreign key's columns are in its table's primary key. */
    identifying: boolean;
    /** Whether rows may share a parent: a crow's foot, else a bar. */
    many: boolean;
    mandatory: boolean;
    referencedMandatory: boolean;
    /** The route drawn last, for hits and the handle. */
    route?: IRoute;
    item: ICanvasItem;
    selected: boolean;
    /** The handle on a selected connection's middle segment. */
    handle?: THREE.Group;
    /** The handles on a selected connection's ends: start, end. */
    endHandles?: [THREE.Group, THREE.Group];
    /**
     * A diff view's warning triangle beside the middle handle, where the
     * foreign key differs; what it says is the line's tooltip.
     */
    diffMark?: { mesh: THREE.Mesh<THREE.PlaneGeometry,
        THREE.MeshBasicMaterial>; tip: string; color: string; };
    /** The docking points where it meets its tables: start, end. */
    docks: [THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>,
        THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>];
}

/** What the set needs to be made. */
export interface IEerFigureSetOptions {
    /** Where the figures' tables, views and routines come from. */
    catalog: ISchemaCatalog;
    /** Every diagram of the model: a renamed table is renamed on all. */
    diagrams: IModelDiagram[];
    /** Loads the card icons in a colour. */
    loadIcons: (color: string) => Promise<CardIcons>;
    /**
     * Whether schema objects can be renamed: an MSM project's, which msm
     * changes in the SQL. A live schema's view is msm's to write.
     */
    editable?: boolean;
    /**
     * Sends schema edits on, once the viewer shows them; with the diagrams
     * the change changed too (a figure placed for a new table), which are
     * saved only once the edit is made.
     */
    onSchemaEdit?: (edits: IMsmSchemaEdit[], diagrams?: IModelDiagram[],
        failed?: (message: string) => void) => void;
    /** Asks for a picture to place: the image tool's file dialog. */
    pickImage?: () => Promise<IPickedImage | undefined>;
    /** Shows the existing-columns relationship's panel, or no more. */
    onToolPanel?: (panel?: IToolPanel) => void;
    /** Asks for the picture msm left out of an image figure. */
    requestImage?: (diagram: string, figureId: string) => void;
    /**
     * The shown diagram's connections were brought in line with the
     * foreign keys (`syncConnections`): it is to be saved, though no
     * action was made.
     */
    onConnectionsSynced?: () => void;
    /** A table card's Edit Table: the table editor opens on the table. */
    onEditTable?: (table: string) => void;
    /**
     * Whether an installed MSM extension targets an object kind (`table`,
     * `procedure`, `trigger`, ...): asked as a menu opens, so the menus follow the
     * extensions installed. A project's own figures only.
     */
    offersExtension?: (kind: string) => boolean;
    /** A figure's Run MSM Extension...: the wizard opens on its object. */
    onRunExtension?: (kind: string, name: string) => void;
    /**
     * A REST object figure's Edit REST Object: the REST Object dialog opens
     * on the object its paths name.
     */
    onEditRestObject?: (object: IRestObjectPaths) => void;
    /**
     * The REST objects of the project's MSM Section 180, which REST object
     * figures show.
     */
    restObjects?: IRestObjectDefinition[];
    /** The diff painted over the diagrams, where the user asked for it. */
    diff?: IDiagramDiff;
    /**
     * The diffs of schemas the project references, by lower-cased name:
     * their figures are marked with them.
     */
    referencedDiffs?: Readonly<Record<string, IDiagramDiff>>;
}

/** A picture of an image figure, or why there is none yet. */
interface IPicture {
    image?: HTMLImageElement;
    status: string;
}

/**
 * @param diagram A diagram's name.
 * @param figureId A figure of it.
 *
 * @returns The key its picture is kept under: figure ids are a diagram's
 *          own, so the same id can stand for another picture elsewhere.
 */
const pictureKey = (diagram: string, figureId: string): string => {
    return `${diagram}\u0000${figureId}`;
};

/**
 * @param kind What a figure is drawn as.
 *
 * @returns Whether it is a card: a schema object's, with a header and a
 *          menu, laid out from its content.
 */
const isCard = (kind: FigureKind): boolean => {
    return kind !== "note" && kind !== "picture";
};

/**
 * @param kind What a figure is drawn as.
 * @param figure The figure.
 *
 * @returns Whether its card stands upright on the page: its footprint a
 *          slab deep, its top what 2D Top shows, its face what 2D Front
 *          does. As its menu set it; else a REST object's does, and every
 *          other card lies flat.
 */
const isUpright = (kind: FigureKind, figure: IModelFigure): boolean => {
    return isCard(kind) && (figure.upright ?? kind === "rest");
};

export class EerFigureSet implements IFigureSet {
    readonly #options: IEerFigureSetOptions;
    #diagram: IModelDiagram;
    #host?: ICanvasHost;
    #icons?: CardIcons;
    /**
     * The card icons by colour, loaded once each: a mount (every diagram
     * switch) loads again only what a new theme's colours need.
     */
    #iconCache = new Map<string, Promise<CardIcons>>();
    /** The diff view's warning triangles, one texture per colour. */
    readonly #triangles = new Map<string, THREE.CanvasTexture>();
    /** Counts mounts and unmounts, so a mount overtaken while it waits stops. */
    #mounts = 0;
    /** The layers' stacking, by id: see `#restack`. */
    #stackRanks = new Map<string, number>();
    /** The tables whose cards are to be drawn again, on the next frame. */
    #rasterQueue = new Set<IFigureNode>();
    #rasterFrame?: number;
    /** The cards, for hit-testing: kept, since the pointer asks often. */
    #cardMeshes: THREE.Object3D[] = [];
    /**
     * The image figures' pictures, by `pictureKey`, kept across diagrams:
     * a picture can be placed on several diagrams, each figure sized and
     * placed as that diagram has it.
     */
    readonly #pictures = new Map<string, IPicture>();
    /** The pictures asked of the extension, so each is asked once. */
    readonly #picturesAsked = new Set<string>();
    /** Measures texts for the figures sized to their content. */
    #measureContext?: CanvasRenderingContext2D | null;
    #figures = new Map<string, IFigureNode>();
    #layers = new Map<string, ILayerNode>();
    #connections: IConnectionNode[] = [];
    /** The connections by id: the canvas asks for items every frame. */
    #connectionIndex = new Map<string, IConnectionNode>();
    /** Where each connection meets its tables' sides (`spreadAnchors`). */
    #anchors = new Map<string, IAnchors>();
    /** How high each connection's ends are (`standAnchors`). */
    #heights = new Map<string, IEndHeights>();
    /** What this set drew into the canvas's groups, to remove it. */
    #base = new THREE.Group();
    #lifted = new THREE.Group();
    /** The palette's tools, which place and connect figures. */
    readonly #tools: DiagramTools;
    /** What a relationship tool marks, and the marks drawn for it. */
    #toolHighlight?: IToolHighlight;
    #highlightMarks: THREE.Object3D[] = [];
    /** The marks of the area a layer is dragged out over. */
    #bandMarks: THREE.Object3D[] = [];

    public constructor(options: IEerFigureSetOptions) {
        this.#options = options;
        this.#diagram = options.diagrams[0];
        this.#tools = new DiagramTools(this.#toolTarget());
    }

    /** The diagram shown. */
    public get diagram(): IModelDiagram {
        return this.#diagram;
    }

    /** @returns The schema's objects, as the viewer has them now. */
    public objects(): ISchemaObjectLists {
        return this.#options.catalog.objects();
    }

    /**
     * Picks the diagram to show; the canvas's next `load` draws it.
     *
     * @param diagram One of the model's diagrams.
     */
    public show(diagram: IModelDiagram): void {
        this.#diagram = diagram;
    }

    // --- IFigureSet: building -----------------------------------------------

    public async mount(host: ICanvasHost): Promise<void> {
        const mounting = ++this.#mounts;
        this.#host = host;
        // In the theme's colour, which may have changed since the last mount.
        const icons = await this.#iconsIn(host.theme.foreground);
        // Unmounted, or mounted again, while the icons loaded: that mount
        // builds the scene, not this one.
        if (mounting !== this.#mounts) {
            return;
        }
        this.#icons = icons;
        host.base.add(this.#base);
        host.lifted.add(this.#lifted);
        for (const layer of this.#diagram.layers) {
            this.#buildLayer(layer);
        }
        for (const figure of this.#diagram.figures) {
            this.#buildFigure(figure);
        }
        if (this.#syncConnections()) {
            this.#options.onConnectionsSynced?.();
        }
        for (const connection of this.#diagram.connections) {
            this.#buildConnection(connection);
        }
        this.#restack();
        this.viewChanged();
        host.invalidate();
    }

    /**
     * Matches the shown diagram's connections to the foreign keys of its
     * tables, by what the keys are rather than their names.
     *
     * @returns Whether the connections changed.
     */
    #syncConnections(): boolean {
        const { catalog } = this.#options;

        return syncConnections(this.#diagram, catalog.objects().tables, newId,
            catalog.schema?.(), catalog.referencedSchemas?.());
    }

    /** Draws every connection again, after the set of them changed. */
    #rebuildConnections(): void {
        const selected = new Set(this.#connections.filter((node) => {
            return node.selected;
        }).map((node) => { return node.connection.id; }));
        for (const node of this.#connections) {
            this.#disposeConnection(node);
        }
        this.#connections = [];
        for (const connection of this.#diagram.connections) {
            this.#buildConnection(connection);
        }
        for (const node of this.#connections) {
            node.selected = selected.has(node.connection.id);
        }
        this.viewChanged();
    }

    #disposeConnection(node: IConnectionNode): void {
        for (const object of [node.line, node.markers, ...node.docks,
            ...node.endHandles ?? [], ...node.handle ? [node.handle] : []]) {
            drop(object);
        }
        dropTriangle(node);
        this.#connectionIndex.delete(node.connection.id);
    }

    public unmount(): void {
        this.#mounts += 1;
        if (this.#rasterFrame !== undefined) {
            cancelAnimationFrame(this.#rasterFrame);
            this.#rasterFrame = undefined;
        }
        this.#rasterQueue.clear();
        disposeGroup(this.#base);
        disposeGroup(this.#lifted);
        for (const texture of this.#triangles.values()) {
            texture.dispose();
        }
        this.#triangles.clear();
        this.#base.removeFromParent();
        this.#lifted.removeFromParent();
        this.#figures.clear();
        this.#cardMeshes = [];
        this.#layers.clear();
        this.#connections = [];
        this.#connectionIndex.clear();
        // Disposed with the groups.
        this.#highlightMarks = [];
        this.#bandMarks = [];
        this.#host = undefined;
    }

    public extent(): { width: number; height: number } {
        return { width: this.#diagram.width, height: this.#diagram.height };
    }

    // --- Items ----------------------------------------------------------------

    /**
     * @param id An item of the shown diagram.
     * @param editable Whether the diagram can be changed.
     *
     * @returns What Object Details shows of it: a card figure's place and
     *          size, a connection's tables and middle segment. Nothing for
     *          the other items.
     */
    public itemProps(id: string, editable: boolean): DiagramItem | undefined {
        const layer = this.#layers.get(id)?.layer;
        if (layer !== undefined) {
            return {
                kind: "layer",
                id,
                name: layer.name,
                x: layer.left,
                y: layer.top,
                z: this.#elevation(layer),
                width: layer.width,
                height: layer.height,
                tables: this.#filedUnder(layer)
                    .filter((table) => { return table.kind === "table"; })
                    .map((table) => { return tableOf(table.figure); })
                    .sort((a, b) => { return a.localeCompare(b); }),
                color: layer.color,
                editable,
            };
        }
        const node = this.#figures.get(id);
        if (node !== undefined && isCard(node.kind)) {
            const rect = this.#figureRect(node);
            const definition = node.kind === "rest"
                ? this.#restObjectOf(node.figure) : undefined;

            return {
                // A REST object has no schema object to read: its own.
                ...node.kind === "rest" ? { rest: {
                    service: node.figure.restService ?? "",
                    schema: node.figure.restSchema ?? "",
                    object: node.figure.restObject ?? "",
                    ...definition === undefined ? {} : {
                        objectType: definition.objectType,
                        dbSchema: definition.dbSchema,
                        dbObject: definition.dbObject,
                    },
                } } : {},
                kind: "figure",
                id,
                x: rect.left,
                y: rect.top,
                z: ownElevation(node.figure),
                width: rect.width,
                // An upright card's, how high it stands: what a change of
                // it changes.
                height: isUpright(node.kind, node.figure) ? node.layout.height : rect.height,
                autoHeight: node.figure.manualSizing !== true,
                upright: isUpright(node.kind, node.figure),
                color: node.figure.color ?? "",
                editable,
            };
        }
        const connection = this.#connectionById(id);
        if (connection === undefined) {
            return undefined;
        }
        const middle = connection.route?.middle;
        const kind = this.#relationshipKind(connection);

        return {
            ...kind,
            kind: "connection",
            id,
            source: tableOf(connection.start.figure),
            target: tableOf(connection.end.figure),
            // Where the segment is, the route having kept it clear of both
            // tables: what is stored may reach further.
            offset: middle === undefined
                ? connection.connection.middleSegmentOffset ?? 0
                : middle.at - middle.base,
            split: connection.connection.drawSplit === true,
            startDock: connection.connection.startDock?.side,
            endDock: connection.connection.endDock?.side,
            editable,
        };
    }

    /**
     * Changes a figure's place and size, or a connection's middle segment
     * and split, as Object Details asks: one undoable action.
     *
     * @param id The item.
     * @param change What changes.
     */
    public changeItem(id: string, change: DiagramItemChange): void {
        const host = this.#host;
        const node = this.#figures.get(id);
        const layer = this.#layers.get(id);
        const connection = this.#connectionById(id);
        if (host === undefined) {
            return;
        }
        if (layer !== undefined) {
            host.change(`Change Layer ${layer.layer.name}`, () => {
                this.#changeLayer(layer, change);
            });
        } else if (node !== undefined) {
            host.change(`Change ${node.figure.name}`, () => {
                this.#changeFigure(node, change);
            });
        } else if (connection !== undefined
            && (change.many !== undefined || change.identifying !== undefined)) {
            this.#changeRelationshipKind(connection, change);
        } else if (connection !== undefined) {
            host.change("Change Relationship Line", () => {
                const model = connection.connection;
                if (change.offset !== undefined) {
                    // Kept clear of both tables, as a drag keeps it.
                    const middle = connection.route?.middle;
                    model.middleSegmentOffset = middle === undefined
                        ? change.offset
                        : Math.min(middle.max, Math.max(middle.min,
                            middle.base + change.offset)) - middle.base;
                }
                if (change.split !== undefined) {
                    model.drawSplit = change.split;
                }
                if (change.resetDock === "start") {
                    delete model.startDock;
                } else if (change.resetDock === "end") {
                    delete model.endDock;
                }
                // Its tables' other lines move over for it, or back.
                this.#routeAll();
            });
        }
    }

    /**
     * Changes a layer as the pointer would: a move carries the tables on
     * it, a resize keeps them where they are on the page, a new height
     * raises the tables filed under it.
     */
    #changeLayer(node: ILayerNode, change: DiagramItemChange): void {
        const { layer } = node;
        if (change.x !== undefined || change.y !== undefined) {
            const move = this.beginMove([layer.id]);
            move.moveBy((change.x ?? layer.left) - layer.left,
                (change.y ?? layer.top) - layer.top);
            move.finish();
        }
        if (change.width !== undefined || change.height !== undefined) {
            this.#setLayerRect(node, {
                left: layer.left,
                top: layer.top,
                width: Math.max(MIN_LAYER_WIDTH, change.width ?? layer.width),
                height: Math.max(MIN_LAYER_HEIGHT,
                    change.height ?? layer.height),
            });
            this.#fileOnLayer(node);
        }
        if (change.z !== undefined) {
            const elevate = this.beginElevate(layer.id);
            elevate.elevateBy(change.z - this.#elevation(layer));
            elevate.finish();
        }
        if (change.color !== undefined) {
            // None is a new layer's.
            layer.color = change.color === "" ? LAYER_COLOR : change.color;
            this.#placeLayer(node);
        }
    }

    /**
     * @returns A connection's foreign key and the table holding it, where
     *          the catalog has both.
     */
    #foreignKeyOf(node: IConnectionNode): {
        table: IOutlineTable;
        key: IOutlineForeignKey;
    } | undefined {
        const { catalog } = this.#options;
        // The child's table: of a schema the project references where its
        // figure is that schema's.
        const other = otherSchemaOf(node.start.figure, catalog.schema?.());
        const table = other === undefined
            ? catalog.table(node.connection.table)
            : referencedObject(catalog.referencedSchemas?.() ?? [], other,
                "tables", node.connection.table);
        const key = foreignKeyOf(table, node.connection.foreignKey);

        return table === undefined || key === undefined
            ? undefined : { table, key };
    }

    /** @returns What a connection's relationship is, where it is known. */
    #relationshipKind(node: IConnectionNode): IRelationshipKind | undefined {
        const found = this.#foreignKeyOf(node);

        return found === undefined
            ? undefined : relationshipKindOf(found.table, found.key);
    }

    /**
     * Makes a relationship 1:1 or 1:n, identifying or not: a schema
     * change, sent to msm and undone as the relationship tools' are.
     */
    #changeRelationshipKind(
        node: IConnectionNode,
        change: DiagramItemChange,
    ): void {
        // A key of a schema the project references is changed where that
        // schema is kept: msm's edits are the project's schema's.
        if (otherSchemaOf(node.start.figure,
            this.#options.catalog.schema?.()) !== undefined) {
            this.#host?.hint(`${node.start.figure.schema!}.`
                + `${node.connection.table} is of a schema the project `
                + "references: it is changed where it is kept.");

            return;
        }
        const found = this.#foreignKeyOf(node);
        const from = this.#relationshipKind(node);
        if (found === undefined || from === undefined) {
            this.#host?.hint(`${node.connection.foreignKey} is not in the `
                + "schema snapshot.");

            return;
        }
        const to = {
            many: change.many ?? from.many,
            identifying: change.identifying ?? from.identifying,
        };
        if (to.many === from.many && to.identifying === from.identifying) {
            return;
        }
        const result = relationshipKindChange(found.table, found.key, to,
            this.#options.catalog.objects().tables);
        if ("error" in result) {
            this.#host?.hint(result.error);

            return;
        }
        this.#tools.changeSchema(result.change);
    }

    #changeFigure(node: IFigureNode, change: DiagramItemChange): void {
        const figure = node.figure;
        if (change.x !== undefined) {
            figure.left = change.x - (node.layer?.left ?? 0);
        }
        if (change.y !== undefined) {
            figure.top = change.y - (node.layer?.top ?? 0);
        }
        if (change.z !== undefined) {
            figure.elevation = ownElevation({ ...figure, elevation: change.z });
        }
        if (change.width !== undefined) {
            figure.width = Math.max(MIN_FIGURE_WIDTH, change.width);
        }
        if (change.autoHeight === true) {
            figure.manualSizing = false;
        } else if (change.autoHeight === false) {
            // From the height it has, which the user then sizes.
            figure.manualSizing = true;
            figure.height = node.layout.height;
        }
        if (change.height !== undefined) {
            figure.manualSizing = true;
            figure.height = Math.max(CARD.headerHeight, change.height);
        }
        if (change.upright !== undefined) {
            figure.upright = change.upright;
        }
        if (change.color !== undefined) {
            // None is its kind's.
            if (change.color === "") {
                delete figure.color;
            } else {
                figure.color = change.color;
            }
        }
        this.#relayout(node);
        // Moved off or onto a layer, it is filed as a drag files it.
        this.#fileUnderLayer(node);
        this.#routeOf(new Set([node]));
    }

    public item(id: string): ICanvasItem | undefined {
        return this.#figures.get(id)?.item ?? this.#layers.get(id)?.item
            ?? this.#connectionById(id)?.item;
    }

    public itemAt(probe: IProbe): ICanvasItem | undefined {
        // Connections are drawn over the cards.
        const connection = this.#connectionAt(probe);
        if (connection !== undefined) {
            return connection.item;
        }
        const table = this.#figureHit(probe);
        if (table !== undefined) {
            return table.node.item;
        }

        return this.#layerAt(probe)?.item;
    }

    /** The table card under the pointer, and the item on its face there. */
    #figureHit(
        probe: IProbe,
    ): { node: IFigureNode; item?: ICardItem } | undefined {
        // A lying card's side label is no target: its card is, above it -
        // but in 2D Front, where the card is edge-on, it is all there is.
        const front = (this.#host?.front() ?? 0) === 1;
        for (const hit of probe.raycaster.intersectObjects(this.#cardMeshes,
            false)) {
            const node = this.#figures.get(
                (hit.object.userData as { figureId: string }).figureId);
            if (node === undefined || hit.uv === undefined
                || (hit.object === node.side && !front
                    && !isUpright(node.kind, node.figure))) {
                continue;
            }

            // The UV is of the card's face only, not of a side label; it
            // runs from its bottom left, the card's items from its top left.
            const { layout } = node;

            return { node, item: hit.object === node.mesh
                ? cardItemAt(layout, hit.uv.x * layout.width,
                    (1 - hit.uv.y) * layout.height)
                : undefined };
        }

        return undefined;
    }

    /** The layer under the pointer: the inner one, at its own height. */
    #layerAt(probe: IProbe): ILayerNode | undefined {
        const front = probe.frontOn?.("base");
        if (front !== undefined) {
            return this.#layerInFront(front);
        }
        let found: ILayerNode | undefined;
        for (const node of this.#layers.values()) {
            const point = probe.pointOn("base", this.#layerTop(node.layer));
            if (point !== undefined
                && layerAtPoint(point, [node.layer]) !== undefined
                && (found === undefined || node.layer.width * node.layer.height
                    < found.layer.width * found.layer.height)) {
                found = node;
            }
        }

        return found;
    }

    /**
     * The layer whose slab is under the pointer in 2D Front, where a slab
     * is a thin band: within a few pixels of it, the nearest, the inner
     * one where two are as near.
     *
     * @param at The pointer, across and up (`IProbe.frontOn`).
     *
     * @returns The layer, or nothing.
     */
    #layerInFront(at: IPoint): ILayerNode | undefined {
        // Heights show scaled by the lift.
        const reach = LAYER_FRONT_REACH_PX / ((this.#host?.scale() ?? 1)
            * Math.max(0.1, this.#host?.lift() ?? 1));
        let found: { node: ILayerNode; distance: number } | undefined;
        for (const node of this.#layers.values()) {
            const { layer } = node;
            const foot = this.#elevation(layer);
            const distance = at.y < foot ? foot - at.y
                : Math.max(0, at.y - this.#layerTop(layer));
            if (at.x < layer.left || at.x > layer.left + layer.width
                || distance > reach) {
                continue;
            }
            if (found === undefined || distance < found.distance
                || (distance === found.distance && layer.width * layer.height
                    < found.node.layer.width * found.node.layer.height)) {
                found = { node, distance };
            }
        }

        return found?.node;
    }

    /** @returns A layer's elevation, kept in its range. */
    #elevation(layer: IModelLayer | undefined): number {
        return inElevationRange(layer?.elevation ?? 0);
    }

    /** @returns How high a layer's face is: on its slab, at its elevation. */
    #layerTop(layer: IModelLayer): number {
        return this.#elevation(layer) + LAYER_THICKNESS;
    }

    /**
     * @returns How high a figure stands: its layer's and its own. A lying
     *          card's face is there, its slab below; an upright card's
     *          foot a slab lower, so at the same Z it stands where the
     *          lying cards' slabs end (the user's request: "standing on
     *          the same level of the lower extruded plate").
     */
    #figureElevation(node: IFigureNode): number {
        return this.#elevation(node.layer) + ownElevation(node.figure)
            - (isUpright(node.kind, node.figure) ? CARD_THICKNESS : 0);
    }

    /**
     * @returns How high a figure's top is, which 2D shows: an upright
     *          card's is as high as it stands.
     */
    #topElevation(node: IFigureNode): number {
        return this.#figureElevation(node)
            + (isUpright(node.kind, node.figure) ? node.layout.height : 0);
    }

    /**
     * @returns How high a connection meets a table: halfway down the
     *          table's slab, so the line runs into the middle of its side;
     *          into an upright card's face or back, half a slab above its
     *          foot (its edges' lines spread up it: `standAnchors`).
     */
    #lineElevation(node: IFigureNode): number {
        return this.#figureElevation(node) + (isUpright(node.kind, node.figure)
            ? CARD_THICKNESS / 2 : -CARD_THICKNESS / 2);
    }

    /** @returns Where a figure's card stands, if it is upright. */
    #stand(node: IFigureNode): IStand | undefined {
        return isUpright(node.kind, node.figure)
            ? { foot: this.#figureElevation(node), height: node.layout.height }
            : undefined;
    }

    /**
     * @returns What a figure shows 2D Front, as heights: an upright card
     *          from its foot to its top, a lying one its slab's side.
     */
    #frontSpan(node: IFigureNode): { bottom: number; top: number } {
        const top = this.#topElevation(node);

        return {
            bottom: isUpright(node.kind, node.figure)
                ? this.#figureElevation(node) : top - CARD_THICKNESS,
            top,
        };
    }

    /**
     * Sets a figure's own elevation so that it stands at a height: an
     * upright card's foot, a lying one's face (`#figureElevation`).
     *
     * @param node The figure.
     * @param height The height, above the lifted plane.
     */
    #standAt(node: IFigureNode, height: number): void {
        node.figure.elevation = inElevationRange(height
            - this.#elevation(node.layer)
            + (isUpright(node.kind, node.figure) ? CARD_THICKNESS : 0));
    }

    /**
     * @returns Where a figure is on the page: an upright one's footprint,
     *          a slab deep.
     */
    #figureRect(node: IFigureNode): IRect {
        return {
            left: node.figure.left + (node.layer?.left ?? 0),
            top: node.figure.top + (node.layer?.top ?? 0),
            width: node.layout.width,
            height: isUpright(node.kind, node.figure) ? CARD_THICKNESS : node.layout.height,
        };
    }

    /** @returns The layer with an id on the shown diagram. */
    #layerById(id: string | undefined): IModelLayer | undefined {
        return id === undefined ? undefined : this.#layers.get(id)?.layer;
    }

    // --- Layers -----------------------------------------------------------

    #buildLayer(layer: IModelLayer): void {
        const theme = this.#host!.theme;
        // Coloured as it is placed: its colour may change.
        const plate = new THREE.Mesh(new THREE.BufferGeometry(),
            new THREE.MeshBasicMaterial());
        const slab = new THREE.Mesh(new THREE.BufferGeometry(),
            new THREE.MeshBasicMaterial({ vertexColors: true }));
        const border = new THREE.LineLoop(new THREE.BufferGeometry(),
            new THREE.LineBasicMaterial({ transparent: true, opacity: 0.9 }));
        const label = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
            new THREE.MeshBasicMaterial({ transparent: true }));
        setDrawOrder(plate, DRAW_ORDER.base);
        setDrawOrder(slab, DRAW_ORDER.base);
        // A layer's border and name go over its plate.
        setDrawOrder(border, DRAW_ORDER.base + 0.5);
        setDrawOrder(label, DRAW_ORDER.base + 0.5);
        // Its shadow on the page, as a card's on what it lies on: built
        // again on a change of theme (`setTheme`).
        const shadow = shadowMesh(theme);
        this.#base.add(slab, plate, border, label, shadow);

        const node: ILayerNode = {
            layer, plate, slab, border, label, shadow, labelWidth: 0,
            item: {
                id: layer.id,
                plane: "base",
                rect: () => { return layerRect(layer); },
                resizable: true,
                minWidth: MIN_LAYER_WIDTH,
                minHeight: MIN_LAYER_HEIGHT,
                // Its face: on top of its slab.
                elevation: () => { return this.#layerTop(layer); },
                elevatable: true,
                // 2D Front shows its slab: outlined there, moved across
                // and up, sized across only.
                frontSpan: () => {
                    return { bottom: this.#elevation(layer),
                        top: this.#layerTop(layer) };
                },
                // As high as a card's header, so the button is the size
                // of a card's, centred on the name's line.
                menuBand: {
                    top: LAYER_LABEL.top
                        + (LAYER_LABEL.height - CARD.headerHeight) / 2,
                    height: CARD.headerHeight,
                    color: theme.foreground,
                },
            },
        };
        this.#layers.set(layer.id, node);
        this.#placeLayer(node);
    }

    /** Puts a layer's plate, border and name where the layer is. */
    #placeLayer(node: ILayerNode): void {
        const { layer } = node;
        const theme = this.#host?.theme;
        let tint = DEFAULT_LAYER_COLOR;
        if (theme !== undefined) {
            const color = new THREE.Color(layer.color || DEFAULT_LAYER_COLOR);
            // Solid, so that the grid lies under the layer rather than
            // showing through it: the layer's tint over the paper, mixed the
            // way the see-through plate it replaces was blended.
            tint = tintOver(color, new THREE.Color(theme.paper),
                theme.dark ? 0.35 : 0.6);
            node.plate.material.color.copy(tint);
            node.border.material.color.copy(color);
        }
        // The slab's colour is baked into it.
        const size = `${layer.width}x${layer.height}:${tint.getHexString()}`;
        if (node.builtSize !== size) {
            node.builtSize = size;
            const shape = roundedRect(-layer.width / 2, -layer.height / 2,
                layer.width, layer.height, LAYER_RADIUS);
            node.plate.geometry.dispose();
            node.plate.geometry = new THREE.ShapeGeometry(shape, 6);
            node.slab.geometry.dispose();
            node.slab.geometry = slabUnder(shape, LAYER_THICKNESS, tint);
            node.border.geometry.dispose();
            node.border.geometry = new THREE.BufferGeometry()
                .setFromPoints(shape.getPoints(6));
            node.shadow.geometry.dispose();
            node.shadow.geometry = shadowGeometry(layer.width, layer.height,
                LAYER_RADIUS);
        }
        if (node.builtName !== layer.name) {
            node.builtName = layer.name;
            const label = drawLabel(layer.name,
                `bold ${LAYER_LABEL.fontSize}px ${this.#host!.theme.fontFamily}`,
                this.#host!.theme.foreground,
                Math.max(1, window.devicePixelRatio) * 2, LAYER_LABEL.height);
            const texture = new THREE.CanvasTexture(label.canvas);
            texture.colorSpace = THREE.SRGBColorSpace;
            node.label.material.map?.dispose();
            node.label.material.map = texture;
            node.label.material.needsUpdate = true;
            node.label.geometry.dispose();
            node.label.geometry = new THREE.PlaneGeometry(
                Math.max(1, label.width), LAYER_LABEL.height);
            node.labelWidth = label.width;
        }
        const center = planeCenter(layerRect(layer));
        const lift = this.#host?.lift() ?? 0;
        // Its face on top of its slab, which grows with the lift.
        const z = this.#layerTop(layer) * lift;
        node.plate.position.set(center.x, center.y,
            z + Z.plate + this.#stackHeight(layer));
        // Just under the face, so the face wins the depth test.
        node.slab.position.set(center.x, center.y,
            z + Z.plate + this.#stackHeight(layer) - 0.01);
        node.slab.scale.z = liftScale(lift);
        node.border.position.set(center.x, center.y, z + Z.plateBorder);
        // A raised layer's shadow lies on the page, a hair above the paper,
        // offset as a card's; where it stands on the page, or the view is
        // flat, it has none (it would darken its own plate in 2D).
        node.shadow.visible = this.#elevation(layer) > 0 && lift > 0;
        node.shadow.position.set(center.x + 1, center.y - 2, Z.shadow);
        node.label.position.set(
            layer.left + LAYER_LABEL.left + node.labelWidth / 2,
            -(layer.top + LAYER_LABEL.top + LAYER_LABEL.height / 2),
            z + Z.plateText);
    }

    /**
     * How far a layer's plate lies above the others of its height: the
     * plates are solid, and two in one plane would fight over each pixel,
     * so the smaller a layer, the higher - an inner layer always over the
     * one around it. Small enough to stay under the borders and names.
     *
     * @param layer The layer.
     *
     * @returns The offset, in page units.
     */
    #stackHeight(layer: IModelLayer): number {
        return (this.#stackRanks.get(layer.id) ?? 0) * 0.003;
    }

    /**
     * Ranks the layers by size, largest first, for `#stackHeight`: once
     * when they are drawn and again when one is resized, rather than
     * comparing every layer with every other each time one is placed.
     */
    #restack(): void {
        const byArea = [...this.#diagram.layers].sort((a, b) => {
            return b.width * b.height - a.width * a.height;
        });
        this.#stackRanks.clear();
        byArea.forEach((layer, index) => {
            // Layers of one size share a rank, as they did.
            const previous = byArea[index - 1];
            const rank = previous !== undefined
                && previous.width * previous.height === layer.width * layer.height
                ? this.#stackRanks.get(previous.id)!
                : index;
            this.#stackRanks.set(layer.id, rank);
        });
    }

    /**
     * Files a table under the layer it lies on now, keeping its place on
     * the page.
     *
     * @param node The table.
     */
    #fileUnderLayer(node: IFigureNode): void {
        const rect = this.#figureRect(node);
        const target = layerUnder(rect, this.#diagram.layers);
        if (target?.id === node.figure.layer) {
            return;
        }
        node.figure.left = rect.left - (target?.left ?? 0);
        node.figure.top = rect.top - (target?.top ?? 0);
        node.figure.layer = target?.id;
        node.layer = target;
        this.#placeFigure(node);
    }

    /**
     * @param layer A layer.
     *
     * @returns The tables lying fully on it, whatever they are filed under.
     */
    #tablesOn(layer: IModelLayer): IFigureNode[] {
        const rect = layerRect(layer);

        return [...this.#figures.values()].filter((node) => {
            return containsRect(rect, this.#figureRect(node));
        });
    }

    // --- Tables -----------------------------------------------------------

    #buildFigure(figure: IModelFigure): void {
        const host = this.#host!;
        const kind = kindOf(figure);
        const layout = this.#layoutOf(kind, figure);
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
            new THREE.MeshBasicMaterial({ transparent: true }));
        mesh.userData = { figureId: figure.id };
        const slab = new THREE.Mesh(new THREE.BufferGeometry(),
            new THREE.MeshBasicMaterial({ vertexColors: true }));
        // The card is drawn after every slab, so that a slab in front
        // hides a card behind it, but no slab its own card.
        setDrawOrder(slab, DRAW_ORDER.lifted);
        setDrawOrder(mesh, DRAW_ORDER.lifted + 0.5);
        this.#lifted.add(slab, mesh);
        const upright = (): boolean => { return isUpright(kind, figure); };
        const side = new THREE.Mesh(new THREE.BufferGeometry(),
            new THREE.MeshBasicMaterial({ transparent: true }));
        setDrawOrder(side, DRAW_ORDER.lifted + 0.25);
        side.visible = isCard(kind);
        slab.add(side);

        const shadow = shadowMesh(host.theme);
        this.#base.add(shadow);
        // A picture lies on its layer as it is: no card under it, which
        // would show through a transparent one.
        slab.visible = shadow.visible = kind !== "picture";

        const card = isCard(kind);
        const node: IFigureNode = {
            kind,
            figure,
            layer: this.#layerById(figure.layer),
            layout,
            mesh,
            slab,
            side,
            shadow,
            rasterScale: 0,
            item: {
                id: figure.id,
                plane: "lifted",
                rect: () => { return this.#figureRect(node); },
                // An upright card is as high as its content, and sized
                // across only: its footprint is a slab deep.
                resizable: true,
                get widthOnly() { return upright(); },
                minWidth: MIN_FIGURE_WIDTH,
                minHeight: card ? CARD.headerHeight : 20,
                // An upright card's footprint is its top, where it is
                // selected and moved.
                elevation: () => { return this.#topElevation(node); },
                // What 2D Front shows: an upright card's face, foot to
                // top, sized up it as well; a lying one's slab side.
                frontSpan: () => { return this.#frontSpan(node); },
                get frontHeightResizable() { return upright(); },
                // Notes and pictures have no header, and no menu. As high
                // as a card's header, so every button is one size: an
                // upright card's centred on its top, a slab deep. Getters
                // of the item itself, read when drawn - a spread would
                // read them once: the card may stand up or lie down, and
                // its header's colour change.
                get menuBand() {
                    return card ? {
                        top: upright()
                            ? (CARD_THICKNESS - CARD.headerHeight) / 2 : 0,
                        height: CARD.headerHeight,
                        color: contrastingText(figureColor(figure)),
                    } : undefined;
                },
                // An upright card's face has its header too, at its top.
                get frontMenuBand() {
                    return card && upright() ? {
                        top: 0,
                        height: CARD.headerHeight,
                        color: contrastingText(figureColor(figure)),
                    } : undefined;
                },
            },
        };
        this.#figures.set(figure.id, node);
        this.#cardMeshes.push(mesh);
        // Seen from above, only an upright card's top is there to be hit
        // (`#figureHit` passes a lying card's side over).
        side.userData = { figureId: figure.id };
        this.#cardMeshes.push(side);
        if (kind === "picture") {
            this.#preparePicture(figure);
        }
        this.#placeFigure(node);
        void this.#raster(node);
    }

    /**
     * Lays a figure out for what it shows. A figure without a width gets
     * the one its content needs, and keeps it; a card's height follows its
     * content unless sized by hand.
     *
     * @param kind What the figure is drawn as.
     * @param figure The figure.
     *
     * @returns The layout; a note's and a picture's have no items.
     */
    #layoutOf(kind: FigureKind, figure: IModelFigure): ICardLayout {
        if (!isCard(kind)) {
            const font = cssFont(parseWorkbenchFont(figure.font),
                this.#host?.theme.fontFamily ?? "sans-serif");
            const size = plainFigureSize(figure, (line) => {
                return this.#measureIn(font, line);
            });
            figure.width = size.width;
            figure.height = size.height;

            return { ...size, contentHeight: size.height, items: [] };
        }
        const content = withSectionOptions(this.#contentOf(kind, figure),
            this.#diagram);
        const upright = isUpright(kind, figure);
        // Standing or lying, as wide as it was sized, else its content.
        figure.width ??= cardWidth(content, this.#measure);
        let layout = layoutCard(content, figure);
        keepAutoHeight(figure, layout);
        // A diff view marks the card, with ghost rows maybe: as tall as
        // they need, though the figure keeps the height it had.
        // A referenced schema's object by that schema's diff.
        const diff = this.#diffOf(figure);
        const marked = diff === undefined ? undefined
            : withDiff(content, kind, shownObject(kind, figure), diff);
        if (marked !== undefined) {
            layout = layoutCard(marked, figure);
        }
        // What msm's layout keeps clear of the page: an upright card's
        // footprint; a lying one's is the card.
        if (upright) {
            figure.depth = CARD_THICKNESS;
        } else {
            delete figure.depth;
        }

        return layout;
    }

    /**
     * @param kind A card's kind.
     * @param figure The figure.
     *
     * @returns What its card shows, from the catalog.
     */
    #contentOf(kind: FigureKind, figure: IModelFigure): ICardContent {
        const catalog = this.#options.catalog;
        // An object of a schema the project references: msm knows it, and
        // it is edited where it is kept.
        const other = otherSchemaOf(figure, catalog.schema?.());
        if (other !== undefined
            && (kind === "table" || kind === "view" || kind === "sequence")) {
            return referencedCardContent(kind, figure, other,
                catalog.referencedSchemas?.() ?? []);
        }
        switch (kind) {
            case "view": {
                return viewCardContent(catalog.view(viewOf(figure)), figure);
            }

            case "routines": {
                const routines = (figure.routines ?? []).map((name) => {
                    return catalog.routine(name);
                }).filter((routine): routine is IOutlineRoutine => {
                    return routine !== undefined;
                });

                return routineCardContent(routines, figure);
            }

            case "events": {
                const events = (figure.events ?? []).map((name) => {
                    return catalog.event(name);
                }).filter((event): event is IOutlineEvent => {
                    return event !== undefined;
                });

                return eventCardContent(events, figure);
            }

            case "sequence": {
                return sequenceCardContent(
                    catalog.sequence(sequenceOf(figure)), figure);
            }

            case "rest": {
                return restObjectCardContent(this.#restObjectOf(figure),
                    figure);
            }

            default: {
                const table = tableOf(figure);
                return tableCardContent(catalog.table(table), figure,
                    this.#options.editable === true,
                    catalog.triggersOf(table));
            }
        }
    }

    /**
     * @param figure A REST object figure.
     *
     * @returns The REST object of Section 180 it shows, if there is one.
     */
    #restObjectOf(figure: IModelFigure): IRestObjectDefinition | undefined {
        return this.#options.restObjects?.find((definition) => {
            return showsRestObject(figure, definition.servicePath,
                definition.schemaPath, definition.requestPath);
        });
    }

    /**
     * Shows the REST objects of the project's MSM Section 180 as it is
     * now: every REST object figure is laid out again.
     *
     * @param definitions The REST objects.
     */
    public replaceRestObjects(definitions: IRestObjectDefinition[]): void {
        this.#options.restObjects = definitions;
        for (const node of this.#figures.values()) {
            if (node.kind === "rest") {
                this.#relayout(node);
            }
        }
        this.#host?.invalidate();
    }

    /**
     * @param figure A figure.
     *
     * @returns The diff its object is marked with: the project's schema's,
     *          or the referenced schema's it shows an object of.
     */
    #diffOf(figure: IModelFigure): IDiagramDiff | undefined {
        return figureDiff(figure, this.#options.catalog.schema?.(),
            this.#options.diff, this.#options.referencedDiffs);
    }

    /**
     * Paints a diff report over the diagrams, or none: every card is laid
     * out again, every line coloured. The figures are not changed.
     *
     * @param diff The diff; undefined clears it.
     * @param referenced The referenced schemas' diffs, by lower-cased name.
     */
    public setDiff(diff: IDiagramDiff | undefined,
        referenced: Readonly<Record<string, IDiagramDiff>> = {}): void {
        this.#options.diff = diff;
        this.#options.referencedDiffs = referenced;
        for (const node of this.#figures.values()) {
            if (isCard(node.kind)) {
                this.#relayout(node);
            }
        }
        for (const node of this.#connections) {
            this.#markConnection(node);
        }
        this.#host?.invalidate();
    }

    /**
     * @param probe What the pointer is over.
     *
     * @returns What a tooltip there says: a diff view's, over a marked
     *          row, a marked card's title, or a marked line's triangle.
     */
    public tooltipAt(probe: IProbe): string | undefined {
        if (this.#options.diff === undefined && Object.keys(
            this.#options.referencedDiffs ?? {}).length === 0) {
            return undefined;
        }
        const scale = this.#host?.scale() ?? 1;
        for (const node of this.#connections) {
            const mark = node.diffMark;
            if (mark === undefined || !mark.mesh.visible) {
                continue;
            }
            const point = probe.pointOn("lifted",
                this.#handleElevation(node));
            const at = mark.mesh.position;
            const reach = DIFF_TRIANGLE_PX / scale;
            if (point !== undefined && Math.abs(point.x - at.x) <= reach
                && Math.abs(point.y + at.y) <= reach) {
                return mark.tip;
            }
        }
        const connection = this.#connectionAt(probe);
        if (connection?.diffMark !== undefined) {
            return connection.diffMark.tip;
        }
        const hit = this.#figureHit(probe);
        if (hit?.item?.tip !== undefined) {
            return hit.item.tip;
        }

        return undefined;
    }

    /** Measures a text in a card's fonts, in diagram units. */
    readonly #measure: MeasureText = (text, font) => {
        const family = font === "code"
            ? this.#host?.theme.codeFontFamily ?? "monospace"
            : this.#host?.theme.fontFamily ?? "sans-serif";
        const css = font === "title"
            ? `bold ${String(CARD.titleFontSize)}px ${family}`
            : `${font === "detail" ? "italic " : ""}`
                + `${String(CARD.rowFontSize)}px ${family}`;

        return this.#measureIn(css, text);
    };

    /**
     * @param font A CSS font.
     * @param text A text.
     *
     * @returns Its width; an estimate where the page cannot measure.
     */
    #measureIn(font: string, text: string): number {
        if (this.#measureContext === undefined) {
            this.#measureContext = document.createElement("canvas")
                .getContext("2d");
        }
        const context = this.#measureContext;
        if (context === null) {
            return text.length * 6.2;
        }
        context.font = font;

        return context.measureText(text).width;
    }

    /**
     * Loads an image figure's picture, or asks the extension for it where
     * msm left it out; the figure is drawn again once it is there.
     */
    #preparePicture(figure: IModelFigure): void {
        const key = pictureKey(this.#diagram.name, figure.id);
        if (this.#pictures.has(key)) {
            return;
        }
        if (figureType(figure) !== IMAGE_FIGURE) {
            this.#pictures.set(key, {
                status: `A figure of the type ${figureType(figure)}, `
                    + "which the viewer does not show",
            });

            return;
        }
        if (figure.image !== undefined) {
            this.#loadPicture(figure, figure.image);

            return;
        }
        if (figure.image_size !== undefined && this.#options.requestImage) {
            this.#pictures.set(key, { status: "Loading the picture…" });
            if (!this.#picturesAsked.has(key)) {
                this.#picturesAsked.add(key);
                this.#options.requestImage(this.#diagram.name, figure.id);
            }

            return;
        }
        this.#pictures.set(key, { status: "No picture" });
    }

    /** Loads a picture from its data URL, then draws its figure again. */
    #loadPicture(figure: IModelFigure, dataUrl: string): void {
        const diagram = this.#diagram.name;
        const key = pictureKey(diagram, figure.id);
        this.#pictures.set(key, { status: "Loading the picture…" });
        const image = new Image();
        image.onload = () => {
            this.#pictures.set(key, { image, status: "" });
            this.#redrawFigure(diagram, figure.id);
        };
        image.onerror = () => {
            this.#pictures.set(key, {
                status: "The picture cannot be shown",
            });
            this.#redrawFigure(diagram, figure.id);
        };
        image.src = sizedPicture(dataUrl, figure.width ?? 160,
            figure.height ?? 60);
    }

    /** Draws a figure of a diagram again, where that diagram is shown. */
    #redrawFigure(diagram: string, id: string): void {
        if (diagram !== this.#diagram.name) {
            return;
        }
        const node = this.#figures.get(id);
        if (node !== undefined) {
            node.rasterScale = 0;
            this.#requestRaster(node);
        }
    }

    /**
     * Takes the picture of an image figure the extension was asked for.
     *
     * @param diagram The figure's diagram.
     * @param figureId The figure.
     * @param image The picture, a data URL; none where it could not be
     *              had.
     * @param error Why not.
     */
    public pictureArrived(diagram: string, figureId: string, image?: string,
        error?: string): void {
        const figure = this.#options.diagrams.find((candidate) => {
            return candidate.name === diagram;
        })?.figures.find((candidate) => { return candidate.id === figureId; });
        if (figure === undefined) {
            return;
        }
        const key = pictureKey(diagram, figureId);
        if (image === undefined) {
            this.#pictures.set(key, {
                status: `The picture could not be read: ${error ?? ""}`,
            });
            this.#redrawFigure(diagram, figureId);

            return;
        }
        // Kept with the figure, so another diagram's mount has it; a save
        // leaves it out (`diagramDocument`).
        figure.image = image;
        // Loaded now where its diagram is shown, else when it is.
        this.#pictures.delete(key);
        if (diagram === this.#diagram.name) {
            this.#preparePicture(figure);
        }
    }

    /**
     * Puts a figure's card, slab and shadow where its rectangle is; an
     * upright card on its footprint's front edge, as high as the lift lets
     * it, so that 2D shows only its top.
     */
    #placeFigure(node: IFigureNode): void {
        const rect = this.#figureRect(node);
        const center = planeCenter(rect);
        const upright = isUpright(node.kind, node.figure);

        // The shapes depend on the card's size alone; a move only moves
        // them.
        const { width, height } = node.layout;
        // The slab's colour is baked into it, and its standing up.
        const size = `${width}x${height}:${figureColor(node.figure)}:`
            + String(upright);
        if (node.builtSize !== size) {
            node.builtSize = size;
            node.mesh.geometry.dispose();
            const face = new THREE.PlaneGeometry(width, height);
            node.mesh.geometry = upright ? uprightGeometry(face, height) : face;
            node.slab.geometry.dispose();
            node.slab.geometry = slabGeometry(width, height,
                new THREE.Color(figureColor(node.figure)), upright);
            node.builtFront = undefined;
            node.side.geometry.dispose();
            node.side.geometry = sideLabelGeometry(width, height, upright);
            node.shadow.geometry.dispose();
            // Under what the figure covers of the page: an upright card's
            // footprint.
            node.shadow.geometry = upright
                ? shadowGeometry(rect.width, rect.height, 0)
                : shadowGeometry(width, height);
        }

        this.#shadeSlab(node);

        const lift = this.#host?.lift() ?? 0;
        const z = this.#figureElevation(node) * lift;
        // Flat in the 2D view, growing as the tables rise.
        const scale = liftScale(lift);
        if (upright) {
            const front = center.y - rect.height / 2;
            // Just in front of the slab, so the card's face wins the
            // depth test.
            node.mesh.position.set(center.x, front - Z.face + Z.slab, z);
            node.slab.position.set(center.x, front, z);
            node.mesh.scale.z = scale;
        } else {
            node.mesh.scale.z = 1;
            node.mesh.position.set(center.x, center.y, z + Z.face);
            // Just below the card, so the card's face wins the depth test.
            node.slab.position.set(center.x, center.y, z + Z.slab);
        }
        node.slab.scale.z = scale;
        // On the surface under the figure - its layer's face, above the
        // layer's slab, else the page - whatever its own Z: one raised
        // above it casts its shadow down there, where the space between
        // shows how high it stands. Raised with the figure, the shadow hid
        // under its slab. Never an upright card's foot either, a slab
        // lower, which lies under the paper and would hide it in 3D.
        const shadowZ = (node.layer === undefined ? 0
            : this.#layerTop(node.layer)) * lift;
        node.shadow.position.set(center.x + 1, center.y - 2,
            shadowZ + Z.shadow);
    }

    /**
     * Lifts a figure's slab's shading as the view turns to the front: in
     * 2D Front its sides are its colour, unshaded, as its face is (the
     * user's request: a lying card's side, all 2D Front shows of it, in
     * the figure's colour); shaded as `slabGeometry` baked it in the
     * other views, blended between as the view turns.
     */
    #shadeSlab(node: IFigureNode): void {
        const front = this.#host?.front() ?? 0;
        if (node.builtFront === front) {
            return;
        }
        node.builtFront = front;
        const geometry = node.slab.geometry;
        const colors = geometry.getAttribute("color");
        if (!(colors instanceof THREE.BufferAttribute)) {
            return;
        }
        // The shading as baked and the colour unshaded, kept the first
        // time it is lifted: every frame of a turn to the front lifts it.
        const data = geometry.userData as { shaded?: Float32Array;
            full?: number[]; };
        data.shaded ??= Float32Array.from(colors.array as Float32Array);
        data.full ??= new THREE.Color(figureColor(node.figure)).toArray();
        const { shaded, full } = data;
        for (let index = 0; index < shaded.length; index += 1) {
            colors.array[index] = shaded[index]
                + (full[index % 3] - shaded[index]) * front;
        }
        colors.needsUpdate = true;
    }

    /**
     * Lays a table out again, after a change to what it shows. Its card is
     * drawn again on the next frame; its connections are the caller's to
     * route, once for everything it changed.
     */
    #relayout(node: IFigureNode): void {
        node.layout = this.#layoutOf(node.kind, node.figure);
        this.#placeFigure(node);
        node.rasterScale = 0;
        this.#requestRaster(node);
    }

    /**
     * Draws a table's card again on the next frame, once however often it
     * is asked for until then: a resize drag asks on every pointer move.
     */
    #requestRaster(node: IFigureNode): void {
        this.#rasterQueue.add(node);
        this.#rasterFrame ??= requestAnimationFrame(() => {
            this.#rasterFrame = undefined;
            const queued = [...this.#rasterQueue];
            this.#rasterQueue.clear();
            for (const queuedNode of queued) {
                void this.#raster(queuedNode);
            }
        });
    }

    /** The texture scale the zoom calls for. */
    #wantedRasterScale(): number {
        const needed = (this.#host?.scale() ?? 1) * window.devicePixelRatio;

        return RASTER_STEPS.find((step) => { return step >= needed; })
            ?? RASTER_STEPS[RASTER_STEPS.length - 1];
    }

    /**
     * @param color A colour.
     *
     * @returns The card icons in it, loaded once.
     */
    #iconsIn(color: string): Promise<CardIcons> {
        let icons = this.#iconCache.get(color);
        if (icons === undefined) {
            icons = this.#options.loadIcons(color);
            this.#iconCache.set(color, icons);
            // A load that failed is tried again next time, not kept.
            icons.catch(() => { this.#iconCache.delete(color); });
        }

        return icons;
    }

    /** Draws a table's card at the zoom's scale, where it is not yet. */
    async #raster(node: IFigureNode): Promise<void> {
        const host = this.#host;
        const scale = this.#wantedRasterScale();
        if (host === undefined || node.rasterScale === scale
            || this.#icons === undefined) {
            return;
        }
        // In the header's TEXT colour: the figure's own colour is the
        // header's background, on which the icon would not show.
        const headerIcons = await this.#iconsIn(
            contrastingText(figureColor(node.figure)));
        if (this.#figures.get(node.figure.id) !== node) {
            return;
        }
        node.rasterScale = scale;
        const { width, height } = node.layout;
        let canvas: HTMLCanvasElement;
        if (node.kind === "note") {
            canvas = drawNote(node.figure, width, height, host.theme, scale);
        } else if (node.kind === "picture") {
            const picture = this.#pictures.get(
                pictureKey(this.#diagram.name, node.figure.id));
            canvas = drawImageFigure(node.figure, width, height,
                picture?.image, picture?.status ?? "", host.theme, scale);
        } else {
            canvas = drawTableCard(node.layout, node.figure, host.theme,
                this.#icons, headerIcons, scale);
        }
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = host.maxAnisotropy;
        node.mesh.material.map?.dispose();
        node.mesh.material.map = texture;
        node.mesh.material.needsUpdate = true;
        if (isCard(node.kind)) {
            await this.#rasterSide(node, scale);
        }
        host.invalidate();
    }

    /**
     * Draws the icon and name on a card's slab's front side, in the
     * header's text colour.
     */
    async #rasterSide(node: IFigureNode, scale: number): Promise<void> {
        const host = this.#host;
        const title = node.layout.items.find((item) => {
            return item.kind === "title";
        });
        if (host === undefined || title === undefined) {
            return;
        }
        const color = contrastingText(figureColor(node.figure));
        const icons = await this.#iconsIn(color);
        if (this.#figures.get(node.figure.id) !== node
            || node.rasterScale !== scale) {
            return;
        }
        const canvas = drawSideLabel(title.text, icons[title.icon ?? "table"],
            color, host.theme.fontFamily,
            sideLabelWidth(this.#figureRect(node).width), CARD_THICKNESS,
            scale);
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = host.maxAnisotropy;
        node.side.material.map?.dispose();
        node.side.material.map = texture;
        node.side.material.needsUpdate = true;
    }

    // --- Connections ----------------------------------------------------------

    #buildConnection(connection: IModelConnection): void {
        const start = this.#figures.get(connection.startFigure);
        const end = this.#figures.get(connection.endFigure);
        // Foreign keys join tables; views and routines have none.
        if (start?.kind !== "table" || end?.kind !== "table") {
            return;
        }
        const fatLine = (): LineSegments2 => {
            const made = new LineSegments2(new LineSegmentsGeometry(),
                new LineMaterial({
                    color: new THREE.Color(this.#host!.theme.connection),
                    linewidth: CONNECTION_WIDTH,
                    ...CONNECTION_DASH,
                }));
            made.visible = connection.visible !== false;
            setDrawOrder(made, DRAW_ORDER.connections);
            this.#lifted.add(made);

            return made;
        };
        const line = fatLine();
        const markers = fatLine();
        const dock = (): THREE.Mesh<THREE.CircleGeometry,
            THREE.MeshBasicMaterial> => {
            const made = newDock();
            made.visible = connection.visible !== false;
            this.#lifted.add(made);

            return made;
        };
        const node: IConnectionNode = {
            connection, start, end, line, markers,
            docks: [dock(), dock()],
            identifying: false,
            many: true,
            mandatory: true,
            referencedMandatory: true,
            selected: false,
            item: {
                id: connection.id,
                plane: "lifted",
                rect: () => { return this.#connectionRect(node); },
                resizable: false,
                minWidth: 0,
                minHeight: 0,
                elevation: () => {
                    return this.#endElevation(node, "start");
                },
                // Marked selected by its colour and handle, drawn here.
                outlined: false,
            },
        };
        this.#readKey(node);
        this.#connections.push(node);
        this.#connectionIndex.set(connection.id, node);
        // Routed by the caller, once every line is there: the lines on a
        // side are spread over it together.
    }

    /**
     * Reads what a connection's ends show from its foreign key: a crow's
     * foot or a bar, the bars of mandatory sides, a dashed line where it
     * does not identify. Unknown keys draw as many, mandatory, solid.
     */
    #readKey(node: IConnectionNode): void {
        const found = this.#foreignKeyOf(node);
        node.identifying = found !== undefined
            && relationshipKindOf(found.table, found.key).identifying;
        node.many = found?.key.many ?? true;
        node.mandatory = found?.key.mandatory ?? true;
        node.referencedMandatory = found?.key.referenced_mandatory ?? true;
    }

    /** @returns The connection with an id on the shown diagram. */
    #connectionById(id: string): IConnectionNode | undefined {
        return this.#connectionIndex.get(id);
    }

    /** @returns The rectangle a connection's route spans. */
    #connectionRect(node: IConnectionNode): IRect {
        const points = node.route?.points ?? [];

        return points.length === 0
            ? { left: 0, top: 0, width: 0, height: 0 } : boundsOf(points);
    }

    /**
     * @returns The lines a connection is drawn as, each at the elevation of
     *          the table it is drawn at (the middle one, sloping, at both).
     */
    #connectionLines(
        node: IConnectionNode,
    ): Array<{ segment: Segment; elevations: number[] }> {
        const route = node.route;
        if (route === undefined) {
            return [];
        }
        const startElevation = this.#endElevation(node, "start");
        const endElevation = this.#endElevation(node, "end");
        if (node.connection.drawSplit === true) {
            const [first, second] = splitStubs(route);

            return [
                { segment: first, elevations: [startElevation] },
                { segment: second, elevations: [endElevation] },
            ];
        }
        const path = polylineSegments(route.points);
        const middle = Math.floor((path.length - 1) / 2);

        return path.map((segment, index) => {
            return {
                segment,
                elevations: index < middle ? [startElevation]
                    : index > middle ? [endElevation]
                        : [startElevation, endElevation],
            };
        });
    }

    /** The visible connection under the pointer, the nearest one. */
    #connectionAt(probe: IProbe): IConnectionNode | undefined {
        const scale = this.#host?.scale() ?? 1;
        let reach = CONNECTION_REACH_PX / scale;
        let found: IConnectionNode | undefined;
        // Tables stand at few heights: the pointer is found once at each.
        const points = new Map<number, IPoint | undefined>();
        const pointAt = (elevation: number): IPoint | undefined => {
            if (!points.has(elevation)) {
                points.set(elevation, probe.pointOn("lifted", elevation));
            }

            return points.get(elevation);
        };
        for (const node of this.#connections) {
            if (node.connection.visible === false) {
                continue;
            }
            for (const { segment, elevations } of this.#connectionLines(node)) {
                for (const elevation of elevations) {
                    const point = pointAt(elevation);
                    if (point === undefined) {
                        continue;
                    }
                    const distance = distanceToSegment(point, segment);
                    if (distance <= reach) {
                        reach = distance;
                        found = node;
                    }
                }
            }
        }

        return found;
    }

    /**
     * @returns Whether a connection has a middle segment to move: a Z,
     *          whose ends are not in line, drawn whole.
     */
    #movableMiddle(node: IConnectionNode): boolean {
        const points = node.route?.points ?? [];

        // A route has a middle segment only with four points.
        return node.route?.middle !== undefined
            && node.connection.drawSplit !== true
            && (points[1].x !== points[2].x || points[1].y !== points[2].y);
    }

    /** @returns Where a connection's handle is: its middle segment's middle. */
    #handlePoint(node: IConnectionNode): IPoint {
        const points = node.route!.points;

        return {
            x: (points[1].x + points[2].x) / 2,
            y: (points[1].y + points[2].y) / 2,
        };
    }

    /** @returns The elevation the handle is at: halfway up the slope. */
    #handleElevation(node: IConnectionNode): number {
        return (this.#endElevation(node, "start")
            + this.#endElevation(node, "end")) / 2;
    }

    /**
     * Colours a connection as selected or not, and gives a selected one
     * with a middle segment to move its handle, put where that is.
     */
    #markConnection(node: IConnectionNode): void {
        const host = this.#host;
        if (host === undefined) {
            return;
        }
        // The diff of the schema whose table owns the foreign key.
        const owner = this.#figures.get(node.connection.startFigure);
        const mark = foreignKeyMark(owner === undefined ? this.#options.diff
            : this.#diffOf(owner.figure),
            node.connection.table, node.connection.foreignKey);
        const marked = mark === undefined ? undefined
            : { tip: mark.tip, color: diffColor(host.theme, mark.mark) };
        const color = node.selected ? host.theme.selection
            : marked?.color ?? host.theme.connection;
        node.line.material.color.set(color);
        node.markers.material.color.set(color);
        this.#markDiff(node, marked);
        // Each in its own table's colour, darkened.
        node.docks[0].material.color.copy(dockColor(node.start.figure));
        node.docks[1].material.color.copy(dockColor(node.end.figure));
        this.#markEnds(node);
        const wanted = node.selected && this.#movableMiddle(node);
        if (!wanted) {
            if (node.handle !== undefined) {
                drop(node.handle);
                node.handle = undefined;
            }

            return;
        }
        if (node.handle === undefined) {
            node.handle = this.#buildHandle();
            this.#lifted.add(node.handle);
        }
        const at = this.#handlePoint(node);
        node.handle.position.set(at.x, -at.y,
            this.#handleElevation(node) * host.lift() + Z.liftedDecoration);
        const size = HANDLE_PX / host.scale();
        node.handle.scale.set(size, size, 1);
    }

    /**
     * Gives a line a diff view marks its warning triangle, beside the
     * middle handle; takes it from one no longer marked.
     *
     * @param node The connection.
     * @param mark What the triangle says, and its colour; none, no
     *             triangle.
     */
    #markDiff(node: IConnectionNode,
        mark: { tip: string; color: string } | undefined): void {
        if (mark === undefined || node.connection.visible === false) {
            dropTriangle(node);

            return;
        }
        if (node.diffMark?.color !== mark.color) {
            dropTriangle(node);
            let texture = this.#triangles.get(mark.color);
            if (texture === undefined) {
                texture = warningTriangle(mark.color);
                this.#triangles.set(mark.color, texture);
            }
            const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
                new THREE.MeshBasicMaterial({ map: texture,
                    transparent: true, depthTest: false }));
            setDrawOrder(mesh, DRAW_ORDER.decorations);
            this.#lifted.add(mesh);
            node.diffMark = { mesh, tip: mark.tip, color: mark.color };
        }
        node.diffMark.tip = mark.tip;
        this.#placeDiffMark(node);
    }

    /**
     * Puts a line's warning triangle beside its middle handle, as large
     * on the screen at every zoom.
     */
    #placeDiffMark(node: IConnectionNode): void {
        const host = this.#host;
        const mesh = node.diffMark?.mesh;
        if (mesh === undefined || host === undefined
            || node.route === undefined || node.route.points.length < 3) {
            return;
        }
        const scale = host.scale();
        const at = this.#handlePoint(node);
        // Up and to the right of the handle: the handle stays free to drag.
        const offset = (HANDLE_PX + DIFF_TRIANGLE_PX) / scale;
        mesh.position.set(at.x + offset, -(at.y - offset),
            this.#handleElevation(node) * host.lift() + Z.liftedDecoration);
        const size = DIFF_TRIANGLE_PX / scale;
        mesh.scale.set(size, size, 1);
    }

    /**
     * Gives a selected connection a handle on each end, which drags it to
     * another side or place on its table; none for one not selected.
     */
    #markEnds(node: IConnectionNode): void {
        const host = this.#host;
        const route = node.route;
        if (!node.selected || host === undefined || route === undefined) {
            for (const handle of node.endHandles ?? []) {
                drop(handle);
            }
            node.endHandles = undefined;

            return;
        }
        if (node.endHandles === undefined) {
            node.endHandles = [this.#buildHandle(), this.#buildHandle()];
            this.#lifted.add(...node.endHandles);
        }
        const size = HANDLE_PX / host.scale();
        const lift = host.lift();
        (["start", "end"] as const).forEach((which, index) => {
            const at = endPoint(route, which);
            const handle = node.endHandles![index];
            handle.position.set(at.x, -at.y,
                this.#endElevation(node, which) * lift + Z.liftedDecoration);
            handle.scale.set(size, size, 1);
        });
    }

    /**
     * Shows, while a line's end is dragged, where it can dock on its
     * table: on each side, the places the side would have with it there.
     *
     * @returns The points shown, to take away once it is let go.
     */
    #showFreeDocks(
        dragged: IConnectionNode,
        which: "start" | "end",
        table: IFigureNode,
    ): Array<THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>> {
        const host = this.#host;
        if (host === undefined) {
            return [];
        }
        // The lines on each side of the table, the dragged end left out.
        const counts = new Map<Side, number>([["left", 0], ["right", 0],
            ["top", 0], ["bottom", 0]]);
        for (const node of this.#connections) {
            const anchors = this.#anchors.get(node.connection.id);
            for (const end of ["start", "end"] as const) {
                const side = end === "start"
                    ? anchors?.startSide : anchors?.endSide;
                const figure = end === "start" ? node.start : node.end;
                if (side !== undefined && figure === table
                    && !(node === dragged && end === which)) {
                    counts.set(side, counts.get(side)! + 1);
                }
            }
        }
        const rect = this.#figureRect(table);
        const lift = host.lift();
        const z = this.#lineElevation(table) * lift + Z.connection;
        const stand = this.#stand(table);
        const color = dockColor(table.figure);
        const shown: Array<THREE.Mesh<THREE.CircleGeometry,
            THREE.MeshBasicMaterial>> = [];
        const show = (at: IPoint, side: Side, height: number): void => {
            const dock = newDock(color);
            placeDock(dock, at, side, height, lift);
            this.#lifted.add(dock);
            shown.push(dock);
        };
        for (const [side, count] of counts) {
            // An upright card's edges have their places up its height.
            if (stand !== undefined && (side === "left" || side === "right")) {
                for (const height of standingSlots(stand, count + 1,
                    CARD.radius)) {
                    show(pointOnSide(rect, side), side,
                        height * lift + Z.connection);
                }
                continue;
            }
            for (const at of sideSlots(rect, side, count + 1, CARD.radius)) {
                show(pointOnSide(rect, side, at), side, z);
            }
        }
        host.invalidate();

        return shown;
    }

    /**
     * @returns The height a connection's end is at: its table's line, or
     *          its place up an upright card's edge.
     */
    #endElevation(node: IConnectionNode, which: "start" | "end"): number {
        return this.#heights.get(node.connection.id)?.[which]
            ?? this.#lineElevation(which === "start" ? node.start : node.end);
    }

    /**
     * @returns A handle as the canvas draws its own: a unit square filled
     *          with the paper and edged in the selection colour.
     */
    #buildHandle(): THREE.Group {
        const theme = this.#host!.theme;
        const handle = handleSquare(
            new THREE.MeshBasicMaterial({ color: theme.paper }),
            new THREE.LineBasicMaterial({ color: theme.selection }));
        setDrawOrder(handle, DRAW_ORDER.decorations);

        return handle;
    }

    /**
     * Draws a foreign key along its route, sloping from the height of the
     * table it starts at to that of the one it ends at.
     */
    #route(node: IConnectionNode): void {
        const route = routeConnection(this.#figureRect(node.start),
            this.#figureRect(node.end),
            node.connection.middleSegmentOffset ?? 0,
            this.#anchors.get(node.connection.id));
        node.route = route;
        const lift = this.#host?.lift() ?? 0;
        const startZ = this.#endElevation(node, "start") * lift + Z.connection;
        const endZ = this.#endElevation(node, "end") * lift + Z.connection;
        const path = node.connection.drawSplit === true
            ? splitStubs(route)
            : polylineSegments(route.points);
        // Each end at the height of its own table; only the middle segment
        // spans the difference (a split connection's stubs have none).
        const middle = Math.floor((path.length - 1) / 2);
        const segments: Array<[IPoint & { z: number }, IPoint & { z: number }]> =
            node.connection.drawSplit === true
                ? [
                    [{ ...path[0][0], z: startZ }, { ...path[0][1], z: startZ }],
                    [{ ...path[1][0], z: endZ }, { ...path[1][1], z: endZ }],
                ]
                : path.map(([from, to], index) => {
                    const a = index <= middle ? startZ : endZ;
                    const b = index < middle ? startZ : endZ;

                    return [{ ...from, z: a }, { ...to, z: b }];
                });
        // Turned up as the view turns to the front, where lying flat
        // they would be edge-on.
        const angle = (this.#host?.front() ?? 0) * Math.PI / 2;
        const ended = (
            segments: Segment[],
            point: IPoint,
            side: Side,
            z: number,
        ): Array<[IPoint & { z: number }, IPoint & { z: number }]> => {
            return turnedMarker(segments, point, side, angle).map((ends) => {
                return [{ ...ends[0], z: z + ends[0].dz },
                    { ...ends[1], z: z + ends[1].dz }];
            });
        };
        const first = route.points[0];
        const last = route.points[route.points.length - 1];
        const markers = [
            ...ended((node.many ? crowsFoot : oneMarker)(first,
                route.startSide, node.mandatory), first, route.startSide,
            startZ),
            ...ended(oneMarker(last, route.endSide, node.referencedMandatory),
                last, route.endSide, endZ),
        ];
        node.line.geometry.dispose();
        node.line.geometry = sloped(segments);
        // Workbench's notation: a non-identifying relationship is dashed.
        const dashed = !node.identifying;
        if (node.line.material.dashed !== dashed) {
            node.line.material.dashed = dashed;
            node.line.material.needsUpdate = true;
        }
        if (dashed) {
            node.line.computeLineDistances();
        }
        node.markers.geometry.dispose();
        node.markers.geometry = sloped(markers);
        // The docking points the line meets its tables at, on their sides.
        placeDock(node.docks[0], route.points[0], route.startSide, startZ,
            lift);
        placeDock(node.docks[1], route.points[route.points.length - 1],
            route.endSide, endZ, lift);
        this.#markConnection(node);
    }

    /**
     * Works out where every line shown meets its tables, spread over the
     * sides they share, and how high (up an upright card's edges):
     * `#anchors` and `#heights`.
     */
    #spread(): void {
        const shown = this.#connections.filter((node) => {
            return node.connection.visible !== false;
        });
        const ends = shown.map((node) => {
            return {
                id: node.connection.id,
                startFigure: node.start.figure.id,
                endFigure: node.end.figure.id,
                start: this.#figureRect(node.start),
                end: this.#figureRect(node.end),
                startDock: node.connection.startDock,
                endDock: node.connection.endDock,
                startLevel: this.#lineElevation(node.start),
                endLevel: this.#lineElevation(node.end),
                startStand: this.#stand(node.start),
                endStand: this.#stand(node.end),
            };
        });
        const { anchors, heights } = standAnchors(ends,
            spreadAnchors(ends, CARD.radius), CARD.radius);
        this.#anchors = anchors;
        this.#heights = heights;
    }

    #routeAll(): void {
        this.#spread();
        for (const node of this.#connections) {
            this.#route(node);
        }
    }

    /**
     * Routes the connections of some tables, and those of the others whose
     * place on a side moved with them (a side shared with one that came or
     * went, or changed its order); the rest stay as they were.
     *
     * @param tables The tables that moved or changed.
     */
    #routeOf(tables: ReadonlySet<IFigureNode>): void {
        const before = this.#anchors;
        const heightsBefore = this.#heights;
        this.#spread();
        for (const node of this.#connections) {
            const id = node.connection.id;
            const was = before.get(id);
            const now = this.#anchors.get(id);
            const wasHigh = heightsBefore.get(id);
            const nowHigh = this.#heights.get(id);
            if (tables.has(node.start) || tables.has(node.end)
                || was?.start !== now?.start || was?.end !== now?.end
                || wasHigh?.start !== nowHigh?.start
                || wasHigh?.end !== nowHigh?.end) {
                this.#route(node);
            }
        }
    }

    /**
     * @param layer A layer.
     *
     * @returns The tables filed under it.
     */
    #filedUnder(layer: IModelLayer): IFigureNode[] {
        return [...this.#figures.values()].filter((node) => {
            return node.figure.layer === layer.id;
        });
    }

    // --- IFigureSet: the view -----------------------------------------------

    public viewChanged(): void {
        // Fat lines are drawn against the canvas's size, which may have
        // changed with the view.
        const viewport = this.#host?.viewport();
        if (viewport !== undefined) {
            for (const node of this.#connections) {
                for (const line of [node.line, node.markers]) {
                    line.material.resolution.set(viewport.width,
                        viewport.height);
                }
            }
        }
        for (const node of this.#layers.values()) {
            this.#placeLayer(node);
        }
        for (const node of this.#figures.values()) {
            this.#placeFigure(node);
        }
        this.#routeAll();
        this.#drawHighlight();
    }

    public selectionChanged(ids: readonly string[]): void {
        const selected = new Set(ids);
        for (const node of this.#connections) {
            const now = selected.has(node.connection.id);
            if (now !== node.selected) {
                node.selected = now;
                this.#markConnection(node);
            }
        }
    }

    public navigatorRender(drawing: boolean): void {
        const width = drawing ? NAVIGATOR_CONNECTION_WIDTH : CONNECTION_WIDTH;
        for (const node of this.#connections) {
            for (const line of [node.line, node.markers]) {
                line.material.linewidth = width;
            }
        }
    }

    public beforeRender(): void {
        // The handles keep their size on the screen as the zoom changes.
        const scale = this.#host?.scale();
        if (scale === undefined) {
            return;
        }
        const size = HANDLE_PX / scale;
        for (const node of this.#connections) {
            node.handle?.scale.set(size, size, 1);
            for (const handle of node.endHandles ?? []) {
                handle.scale.set(size, size, 1);
            }
            this.#placeDiffMark(node);
        }
    }

    public grabAt(probe: IProbe): IGrab | undefined {
        const reach = HANDLE_REACH_PX / (this.#host?.scale() ?? 1);
        // Whether the pointer is on a handle at a point and height.
        const near = (at: IPoint, elevation: number): boolean => {
            const point = probe.pointOn("lifted", elevation);

            return point !== undefined && Math.abs(point.x - at.x) <= reach
                && Math.abs(point.y - at.y) <= reach;
        };
        // An end's handle first: it sits on the line's end.
        for (const candidate of this.#connections) {
            const route = candidate.route;
            if (candidate.endHandles === undefined || route === undefined) {
                continue;
            }
            for (const which of ["start", "end"] as const) {
                if (near(endPoint(route, which),
                    this.#endElevation(candidate, which))) {
                    return {
                        cursor: "move",
                        begin: () => { return this.#moveEnd(candidate, which); },
                    };
                }
            }
        }
        const node = this.#connections.find((candidate) => {
            return candidate.handle !== undefined
                && near(this.#handlePoint(candidate),
                    this.#handleElevation(candidate));
        });
        const middle = node?.route?.middle;
        if (node === undefined || middle === undefined) {
            return undefined;
        }

        return {
            cursor: middle.axis === "x" ? "ew-resize" : "ns-resize",
            begin: () => { return this.#moveMiddle(node); },
        };
    }

    /**
     * Drags a connection's end around its table: it docks on the side
     * nearest the pointer, among the lines there in the order of where it
     * is let go, placed by hand from then on (`startDock` / `endDock`).
     */
    #moveEnd(node: IConnectionNode, which: "start" | "end"): IGrabSession {
        const elevation = this.#endElevation(node, which);
        const table = which === "start" ? node.start : node.end;
        const free = this.#showFreeDocks(node, which, table);

        return {
            move: (probe) => {
                const point = probe.pointOn("lifted", elevation);
                if (point === undefined) {
                    return;
                }
                const rect = this.#figureRect(table);
                const dock = nearestDock(rect, point, CARD.radius);
                // Up an upright card's edge, its place is where the
                // pointer is up the card, seen on the plane through it.
                const stand = this.#stand(table);
                const height = stand === undefined
                    || (dock.side !== "left" && dock.side !== "right")
                    ? undefined : this.#heightOn(probe, rect);
                if (stand !== undefined && height !== undefined) {
                    dock.at = atOfHeight(stand, height, CARD.radius);
                }
                if (which === "start") {
                    node.connection.startDock = dock;
                } else {
                    node.connection.endDock = dock;
                }
                // Its table's lines, and those whose place on a side moved
                // over for it.
                this.#routeOf(new Set([table]));
            },
            finish: () => {
                for (const dock of free) {
                    drop(dock);
                }
                this.#host?.invalidate();

                return "Move Relationship Line End";
            },
        };
    }

    /**
     * @param probe The pointer.
     * @param rect An upright card's footprint.
     *
     * @returns How high the pointer is on the upright plane through the
     *          footprint's middle; nothing seen from above, where that
     *          plane is edge-on.
     */
    #heightOn(probe: IProbe, rect: IRect): number | undefined {
        const lift = this.#host?.lift() ?? 0;
        if (lift < 0.05) {
            return undefined;
        }
        // In the lifted group's own frame, not the world's (y up): there
        // the page's y is -y, and z the height above the lifted plane.
        this.#lifted.updateWorldMatrix(true, false);
        HEIGHT_RAY.copy(probe.raycaster.ray).applyMatrix4(
            HEIGHT_INVERSE.copy(this.#lifted.matrixWorld).invert());
        HEIGHT_PLANE.constant = rect.top + rect.height / 2;
        const hit = HEIGHT_RAY.intersectPlane(HEIGHT_PLANE, HEIGHT_HIT);

        return hit === null ? undefined : hit.z / lift;
    }

    /**
     * Drags a connection's middle segment along its axis, towards either
     * table, the route keeping it clear of both.
     */
    #moveMiddle(node: IConnectionNode): IGrabSession {
        const elevation = this.#handleElevation(node);

        return {
            move: (probe) => {
                const middle = node.route?.middle;
                const point = probe.pointOn("lifted", elevation);
                if (middle === undefined || point === undefined) {
                    return;
                }
                const at = Math.min(middle.max,
                    Math.max(middle.min, point[middle.axis]));
                node.connection.middleSegmentOffset = at - middle.base;
                this.#route(node);
            },
            finish: () => {
                return "Move Relationship Line";
            },
        };
    }

    public zoomSettled(): void {
        for (const node of this.#figures.values()) {
            void this.#raster(node);
        }
    }

    // --- IFigureSet: moving, resizing, raising ------------------------------

    public beginMove(ids: readonly string[]): IMoveSession {
        const layers = ids.map((id) => { return this.#layers.get(id); })
            .filter((node): node is ILayerNode => { return node !== undefined; });
        const tables = ids.map((id) => { return this.#figures.get(id); })
            .filter((node): node is IFigureNode => { return node !== undefined; });
        // What moves: the selected tables, and every table lying fully on
        // a selected layer.
        const carried = new Set(tables);
        for (const layer of layers) {
            for (const node of this.#tablesOn(layer.layer)) {
                carried.add(node);
            }
        }
        const moving = new Set(layers.map((node) => { return node.layer.id; }));
        // Raised on their own: the selected figures not carried by a
        // selected layer, which rise with it.
        const raised = new Set(tables.filter((node) => {
            return node.figure.layer === undefined
                || !moving.has(node.figure.layer);
        }));
        const layerHeights = new Map<ILayerNode, number>();
        const figureHeights = new Map<IFigureNode, number>();

        return {
            moveBy: (dx, dy) => {
                for (const node of layers) {
                    node.layer.left += dx;
                    node.layer.top += dy;
                    this.#placeLayer(node);
                }
                const placed = new Set<IFigureNode>();
                for (const node of this.#figures.values()) {
                    // A table's position is its layer's plus its own: one
                    // carried along keeps its layer's share, one whose
                    // layer moves without it gives that share back.
                    const isCarried = carried.has(node);
                    const layerMoves = node.figure.layer !== undefined
                        && moving.has(node.figure.layer);
                    const share = (isCarried ? 1 : 0) - (layerMoves ? 1 : 0);
                    if (share !== 0) {
                        node.figure.left += share * dx;
                        node.figure.top += share * dy;
                    }
                    if (isCarried || layerMoves) {
                        this.#placeFigure(node);
                        placed.add(node);
                    }
                }
                this.#routeOf(placed);
            },
            // In 2D Front, up or down: a selected layer with what lies
            // on it, a selected figure on its own. The drag's own heights,
            // before the ranges cut them, so that moving back past a limit
            // does not move an item before the pointer is back.
            elevateBy: (dz) => {
                for (const node of layers) {
                    const wanted = (layerHeights.get(node)
                        ?? this.#elevation(node.layer)) + dz;
                    layerHeights.set(node, wanted);
                    node.layer.elevation = inElevationRange(wanted);
                    this.#placeLayer(node);
                }
                for (const node of carried) {
                    if (raised.has(node)) {
                        const wanted = (figureHeights.get(node)
                            ?? ownElevation(node.figure)) + dz;
                        figureHeights.set(node, wanted);
                        node.figure.elevation = inElevationRange(wanted);
                    }
                    this.#placeFigure(node);
                }
                this.#routeOf(carried);
            },
            finish: () => {
                for (const node of carried) {
                    this.#fileUnderLayer(node);
                }
                this.#routeOf(carried);

                if (layers.length === 1 && tables.length === 0) {
                    return `Move Layer ${layers[0].layer.name}`;
                }
                if (tables.length === 1 && layers.length === 0) {
                    return `Move ${tables[0].figure.name}`;
                }

                return layers.length === 0
                    ? `Move ${tables.length} Tables`
                    : `Move ${layers.length + tables.length} Items`;
            },
        };
    }

    public beginResize(id: string): IResizeSession {
        const layer = this.#layers.get(id);
        if (layer !== undefined) {
            return this.#resizeLayer(layer);
        }
        const node = this.#figures.get(id)!;

        return {
            resizeTo: (rect, handle) => {
                const figure = node.figure;
                figure.left = rect.left - (node.layer?.left ?? 0);
                figure.top = rect.top - (node.layer?.top ?? 0);
                figure.width = rect.width;
                // The top or bottom edge sizes the height by hand from
                // then on; the left and right edges the width alone.
                if (handle.fy !== 0.5) {
                    figure.manualSizing = true;
                    figure.height = rect.height;
                }
                this.#relayout(node);
                this.#routeOf(new Set([node]));
            },
            // In 2D Front: across, and an upright card up its face, its
            // foot or its top moving.
            resizeFrontTo: (rect, handle) => {
                const figure = node.figure;
                figure.left = rect.left - (node.layer?.left ?? 0);
                figure.width = rect.width;
                if (isUpright(node.kind, figure)) {
                    this.#standAt(node, rect.bottom);
                    // The top or foot edge sizes the height by hand, the
                    // top kept where the foot stops at its range's end.
                    if (handle.fy !== 0.5) {
                        figure.manualSizing = true;
                        figure.height = Math.max(node.item.minHeight,
                            rect.bottom + rect.height
                            - this.#figureElevation(node));
                    }
                }
                this.#relayout(node);
                this.#routeOf(new Set([node]));
            },
            finish: () => {
                this.#fileUnderLayer(node);
                this.#routeOf(new Set([node]));

                return `Resize ${node.figure.name}`;
            },
        };
    }

    /**
     * A layer's resize: the tables filed under it keep their places on the
     * page as its corner moves, and are filed again at the end - under it,
     * where they now lie fully on it, or elsewhere where they no longer do.
     */
    #resizeLayer(node: ILayerNode): IResizeSession {
        return {
            resizeTo: (rect) => { this.#setLayerRect(node, rect); },
            // In 2D Front, across only: its depth on the page is not seen.
            resizeFrontTo: (rect) => {
                this.#setLayerRect(node, { ...layerRect(node.layer),
                    left: rect.left, width: rect.width });
            },
            finish: () => {
                this.#fileOnLayer(node);

                return `Resize Layer ${node.layer.name}`;
            },
        };
    }

    /**
     * Gives a layer a new rectangle, the tables filed under it keeping
     * their places on the page.
     */
    #setLayerRect(node: ILayerNode, rect: IRect): void {
        const { layer } = node;
        const dx = rect.left - layer.left;
        const dy = rect.top - layer.top;
        Object.assign(layer, {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
        });
        const filed = new Set(this.#filedUnder(layer));
        for (const table of filed) {
            table.figure.left -= dx;
            table.figure.top -= dy;
            this.#placeFigure(table);
        }
        // A new size can change the stacking of every layer.
        this.#restack();
        for (const other of this.#layers.values()) {
            this.#placeLayer(other);
        }
        this.#routeOf(filed);
    }

    /**
     * Files the tables again after a layer's size changed: under it where
     * they now lie fully on it, elsewhere where they no longer do.
     */
    #fileOnLayer(node: ILayerNode): void {
        const rect = layerRect(node.layer);
        for (const table of this.#figures.values()) {
            if (table.figure.layer === node.layer.id
                || containsRect(rect, this.#figureRect(table))) {
                this.#fileUnderLayer(table);
            }
        }
        this.#routeAll();
    }

    public beginElevate(id: string): IElevateSession {
        const node = this.#layers.get(id)!;
        // The drag's own height, before the range cuts it, so that moving
        // back past the limit does not move the layer before the pointer
        // is back.
        let wanted = this.#elevation(node.layer);

        return {
            elevateBy: (dz) => {
                wanted += dz;
                node.layer.elevation = inElevationRange(wanted);
                // The layer, and the tables filed under it, rise.
                this.#placeLayer(node);
                const filed = new Set(this.#filedUnder(node.layer));
                for (const table of filed) {
                    this.#placeFigure(table);
                }
                this.#routeOf(filed);
            },
            finish: () => {
                return node.layer.elevation === 0
                    ? `Lower Layer ${node.layer.name}`
                    : `Raise Layer ${node.layer.name}`;
            },
        };
    }

    // --- IFigureSet: undo -------------------------------------------------

    public snapshot(): ISnapshot {
        return {
            figures: this.#diagram.figures.map((figure) => {
                return [figure, figureState(figure)];
            }),
            layers: this.#diagram.layers.map((layer) => {
                return [layer, layerState(layer)];
            }),
            connections: this.#diagram.connections.map((connection) => {
                return [connection, connectionState(connection)];
            }),
            diagram: [this.#diagram, diagramState(this.#diagram)],
        };
    }

    public sameSnapshot(a: unknown, b: unknown): boolean {
        const first = a as ISnapshot;
        const second = b as ISnapshot;

        return samePairs(first.figures, second.figures)
            && samePairs(first.layers, second.layers)
            && samePairs(first.connections, second.connections)
            && samePairs([first.diagram], [second.diagram]);
    }

    public restore(snapshot: unknown): void {
        const { figures, layers, connections, diagram } = snapshot as ISnapshot;
        // Every card is laid out again where the options change: only
        // the section options are compared.
        const options = !sameState(sectionOptions(diagram[0]), diagram[1]);
        Object.assign(diagram[0], diagram[1]);
        for (const [layer, state] of layers) {
            Object.assign(layer, state);
        }
        for (const [connection, state] of connections) {
            Object.assign(connection, state);
        }
        const changed = new Set<IModelFigure>();
        for (const [figure, state] of figures) {
            if (!sameState(figureState(figure), state)) {
                Object.assign(figure, state);
                changed.add(figure);
            }
        }
        // Drawn again where shown: the snapshot may be of another diagram.
        this.#restack();
        for (const node of this.#layers.values()) {
            this.#placeLayer(node);
        }
        for (const node of this.#figures.values()) {
            node.layer = this.#layerById(node.figure.layer);
            if (changed.has(node.figure) || (options
                && (node.kind === "table" || node.kind === "view"))) {
                this.#relayout(node);
            } else {
                this.#placeFigure(node);
            }
        }
        this.#routeAll();
    }

    /**
     * Switches one of the diagram's options for its cards' sections, as
     * one undoable change saved with it.
     *
     * @param option The option.
     */
    public toggleSectionOption(option: SectionOption): void {
        const host = this.#host;
        if (host === undefined) {
            return;
        }
        const on = sectionOptionOn(this.#diagram, option);
        host.change(`${on ? "Hide" : "Show"} `
            + SECTION_OPTIONS[option].caption.replace(/^Show /, ""), () => {
            this.#diagram[option] = !on;
            this.#relayoutSectioned();
        });
    }

    /** @returns The paper the shown diagram lies on. */
    public pageSettings(): IPageSettings {
        return pageSettingsOf(this.#diagram);
    }

    /**
     * Gives the shown diagram the settings of a Diagram Setup, but its
     * name, which a rename changes: as one undoable change saved with it.
     *
     * @param setup The setup.
     */
    public applySetup(setup: IDiagramSetup): void {
        const host = this.#host;
        if (host === undefined) {
            return;
        }
        // Checked against the figures as they are here, which may have
        // moved since the editor read the diagram: the pages grow to hold
        // them, as msm grows them.
        const fewest = fewestPages(setup.pageSettings,
            contentExtent(this.#diagram));
        const pages = {
            horizontal: Math.max(setup.pages.horizontal, fewest.horizontal),
            vertical: Math.max(setup.pages.vertical, fewest.vertical),
        };
        host.change("Diagram Setup", () => {
            const before = sectionOptions(this.#diagram);
            applySetup(this.#diagram, { ...setup, pages });
            if (!sameState(before, sectionOptions(this.#diagram))) {
                this.#relayoutSectioned();
            }
        });
    }

    /**
     * @param locked Whether the diagram is locked, which keeps them.
     *
     * @returns The diagram menu's Table Figure Section submenu: the
     *          diagram's options, each run by `toggleSectionOption`.
     */
    public sectionOptionsMenu(locked: boolean): IMenuEntry {
        return {
            id: "tableFigureSection",
            caption: "Table Figure Section",
            items: Object.keys(SECTION_OPTIONS).filter(isSectionOption)
                .map((option) => {
                    return {
                        id: option,
                        caption: SECTION_OPTIONS[option].caption,
                        checked: sectionOptionOn(this.#diagram, option),
                        disabled: locked,
                    };
                }),
        };
    }

    /**
     * Lays the cards with closable sections (tables, views) out again for
     * the diagram's options; the others do not change with them.
     */
    #relayoutSectioned(): void {
        for (const node of this.#figures.values()) {
            if (node.kind === "table" || node.kind === "view") {
                this.#relayout(node);
            }
        }
        this.#routeAll();
    }

    // --- IFigureSet: menus ------------------------------------------------

    /**
     * Run MSM Extension... where an installed extension targets the kind
     * of the line under the pointer (Run MSM Extension on <name>...: a
     * routine or an event of a group, a trigger of a table), else of the
     * figure's object; never on a referenced schema's figure, which is not
     * the project's. The entry's id names what it runs on.
     *
     * @param node A card.
     * @param probe Where the pointer opened its menu.
     *
     * @returns The entry and its separator; none where nothing is offered.
     */
    #extensionEntry(node: IFigureNode, probe?: IProbe): IMenuEntry[] {
        const offers = this.#options.offersExtension;
        if (this.#options.onRunExtension === undefined || offers === undefined
            || node.figure.schema !== undefined) {
            return [];
        }
        // Only these cards have such lines: the pointer is looked at only
        // where an extension could take one.
        const hasMembers = node.kind === "table" || node.kind === "routines"
            || node.kind === "events";
        const hit = probe !== undefined && hasMembers
            && EXTENSION_MEMBER_KINDS.some(offers)
            ? this.#figureHit(probe) : undefined;
        const member = extensionMemberOf(
            hit?.node === node ? hit.item : undefined,
            (name) => { return this.#options.catalog.routine(name)?.kind; });
        if (member !== undefined && offers(member.kind)) {
            return [{ id: runExtensionCommand(member),
                caption: `Run MSM Extension on ${member.name}...` },
                { id: "separatorExtension" }];
        }
        const object = extensionObjectOf(node.kind, node.figure);

        return object === undefined || !offers(object.kind) ? []
            : [{ id: runExtensionCommand(object),
                caption: "Run MSM Extension..." },
                { id: "separatorExtension" }];
    }

    public menu(id: string, probe?: IProbe): IMenuEntry[] {
        const layer = this.#layers.get(id);
        if (layer !== undefined) {
            const empty = this.#tablesOn(layer.layer).length === 0;

            return [
                { id: "renameLayer", caption: "Rename Layer" },
                { id: "selectTables", caption: "Select Tables on Layer",
                    disabled: empty },
                { id: "fitToTables", caption: "Fit to Tables",
                    disabled: empty },
            ];
        }
        const node = this.#figures.get(id);
        if (node === undefined || !isCard(node.kind)) {
            return [];
        }
        const figure = node.figure;
        const expanded = figure.expanded !== false;
        const autoSize: IMenuEntry = {
            id: "autoSize",
            caption: "Auto-Size Height",
            disabled: figure.manualSizing !== true,
        };
        // Lying, a card reads from above (2D Top); standing, from the
        // front (2D Front).
        const stand: IMenuEntry = {
            id: "toggleUpright",
            caption: isUpright(node.kind, figure)
                ? "Lay Flat" : "Stand Upright",
        };
        if (node.kind === "rest") {
            return this.#options.onEditRestObject === undefined
                ? [stand, autoSize]
                : [{ id: "editRestObject", caption: "Edit REST Object..." },
                    { id: "separator0" }, stand, autoSize];
        }
        const extension = this.#extensionEntry(node, probe);
        if (node.kind === "routines") {
            return this.#options.editable === true
                ? [...extension, { id: "addRoutine", caption: "Add Routine" },
                    { id: "separator1" }, stand, autoSize]
                : [...extension, stand, autoSize];
        }
        if (node.kind === "events") {
            return this.#options.editable === true
                ? [...extension, { id: "addEvent", caption: "Add Event" },
                    { id: "separator1" }, stand, autoSize]
                : [...extension, stand, autoSize];
        }
        if (node.kind === "view" || node.kind === "sequence") {
            return [
                ...extension,
                { id: "toggleExpanded",
                    caption: expanded ? "Collapse" : "Expand" },
                { id: "separator1" },
                stand,
                autoSize,
            ];
        }
        // Names are changed in the SQL, through msm: a project's only.
        const rename: IMenuEntry[] = this.#options.editable === true
            ? [{
                id: "rename",
                caption: "Rename Table",
                disabled: node.layout.items[0]?.editable !== true,
            }]
            : [];
        const editTable: IMenuEntry[] = this.#options.onEditTable === undefined
            ? [] : [{ id: "editTable", caption: "Edit Table..." },
                { id: "separator0" }];

        // A section's heading opens and closes it too.
        // The sections the diagram shows at all.
        const toggles = Object.keys(SECTIONS).filter(isSectionToggle)
            .filter((toggle) => { return sectionShown(this.#diagram, toggle); });
        const sections = toggles.map((toggle) => {
            return {
                id: toggle,
                caption: `Expand ${SECTIONS[toggle].heading}`,
                checked: sectionOpen(figure, toggle),
                disabled: !expanded,
            };
        });

        return [
            ...editTable,
            ...extension,
            { id: "toggleExpanded", caption: expanded ? "Collapse" : "Expand" },
            { id: "separator1" },
            ...sections,
            { id: "separator2" },
            stand,
            autoSize,
            ...rename,
        ];
    }

    /**
     * A click on a card's section heading opens or closes the section.
     *
     * @param id The item clicked.
     * @param probe Where.
     */
    public click(id: string, probe: IProbe): void {
        const host = this.#host;
        if (host === undefined || !this.#figures.has(id)) {
            return;
        }
        const hit = this.#figureHit(probe);
        const toggle = hit?.node.figure.id === id
            ? hit.item?.toggle : undefined;
        if (toggle !== undefined) {
            this.#toggleSection(host, hit!.node, toggle);
        }
    }

    /**
     * Opens a section of a figure's card, or closes it to its heading.
     */
    #toggleSection(host: ICanvasHost, node: IFigureNode,
        toggle: SectionToggle): void {
        const open = sectionOpen(node.figure, toggle);
        this.#changeFlags(host, node, `${open ? "Collapse" : "Expand"} `
            + `${SECTIONS[toggle].heading} of ${node.figure.name}`,
        (figure) => { figure[toggle] = !open; });
    }

    /**
     * Changes a figure's flags as one undoable change, saved with the
     * diagram: its card laid out again and its lines routed again.
     *
     * @param host The canvas.
     * @param node The figure.
     * @param label What the history calls it.
     * @param apply The change.
     */
    #changeFlags(host: ICanvasHost, node: IFigureNode, label: string,
        apply: (figure: IModelFigure) => void): void {
        host.change(label, () => {
            apply(node.figure);
            this.#relayout(node);
            this.#routeOf(new Set([node]));
        });
    }

    public runCommand(id: string, command: string): void {
        const host = this.#host;
        if (host === undefined) {
            return;
        }
        const layer = this.#layers.get(id);
        if (layer !== undefined) {
            this.#runLayerCommand(host, layer, command);

            return;
        }
        const node = this.#figures.get(id);
        if (node === undefined) {
            return;
        }
        const extensionObject = extensionObjectOfCommand(command);
        if (extensionObject !== undefined) {
            this.#options.onRunExtension?.(extensionObject.kind,
                extensionObject.name);

            return;
        }
        const name = node.figure.name;
        const change = (label: string, apply: (figure: IModelFigure) => void) => {
            this.#changeFlags(host, node, label, apply);
        };
        if (isSectionToggle(command)) {
            this.#toggleSection(host, node, command);

            return;
        }
        switch (command) {
            case "toggleExpanded": {
                const expanded = node.figure.expanded !== false;
                change(`${expanded ? "Collapse" : "Expand"} ${name}`,
                    (figure) => { figure.expanded = !expanded; });
                break;
            }

            case "autoSize": {
                change(`Auto-Size ${name}`,
                    (figure) => { figure.manualSizing = false; });
                break;
            }

            case "toggleUpright": {
                // As Object Details does: its footprint changes, which may
                // file it under another layer.
                const upright = !isUpright(node.kind, node.figure);
                host.change(`${upright ? "Stand" : "Lay"} ${name}`
                    + (upright ? " Upright" : " Flat"), () => {
                    this.#changeFigure(node, { upright });
                });
                break;
            }

            case "addRoutine": {
                this.#tools.addRoutine(node.figure.id);
                break;
            }

            case "addEvent": {
                this.#tools.addEvent(node.figure.id);
                break;
            }

            case "editTable": {
                this.#options.onEditTable?.(tableOf(node.figure));
                break;
            }

            case "editRestObject": {
                const { restService, restSchema, restObject } = node.figure;
                if (restService !== undefined && restSchema !== undefined
                    && restObject !== undefined) {
                    this.#options.onEditRestObject?.({ service: restService,
                        schema: restSchema, object: restObject });
                }
                break;
            }

            case "rename": {
                const title = node.layout.items[0];
                if (title?.editable === true) {
                    this.#editCardItem(node, title);
                }
                break;
            }

            default:
        }
    }

    #runLayerCommand(host: ICanvasHost, node: ILayerNode, command: string): void {
        switch (command) {
            case "renameLayer": {
                this.#editLayerName(node);
                break;
            }

            case "selectTables": {
                host.select(this.#tablesOn(node.layer).map((table) => {
                    return table.figure.id;
                }));
                break;
            }

            case "fitToTables": {
                const tables = this.#tablesOn(node.layer);
                const rect = fitAround(tables.map((table) => {
                    return this.#figureRect(table);
                }));
                if (rect === undefined) {
                    return;
                }
                host.change(`Fit Layer ${node.layer.name} to Tables`, () => {
                    const session = this.#resizeLayer(node);
                    session.resizeTo(rect, { fx: 0, fy: 0, cursor: "" });
                    session.finish();
                });
                break;
            }

            default:
        }
    }

    // --- Editing names ------------------------------------------------------

    public doubleClick(id: string, probe: IProbe): void {
        const hit = this.#figureHit(probe);
        if (hit !== undefined && hit.node.figure.id === id
            && hit.item?.editable === true) {
            this.#editCardItem(hit.node, hit.item);

            return;
        }
        const layer = this.#layers.get(id);
        if (layer !== undefined) {
            const point = probe.pointOn("base", this.#layerTop(layer.layer));
            const band = {
                ...layerRect(layer.layer),
                height: LAYER_LABEL.top + LAYER_LABEL.height + 4,
            };
            if (point !== undefined && containsPoint(band, point)) {
                this.#editLayerName(layer);
            }
        }
    }

    /**
     * Opens the input over a table's or column's name.
     *
     * @param node The table's figure.
     * @param item The name's item.
     * @param text What the input holds: the name, or one msm refused.
     */
    #editCardItem(node: IFigureNode, item: ICardItem, text = item.text): void {
        const title = item.kind === "title";
        const spec: IEditSpec = {
            text,
            label: title ? "Table name" : "Column name",
            bold: title,
            fontSize: title ? CARD.titleFontSize : CARD.rowFontSize,
            plane: "lifted",
            elevation: () => { return this.#figureElevation(node); },
            area: () => {
                if (this.#figures.get(node.figure.id) !== node) {
                    return undefined;
                }
                const rect = this.#figureRect(node);
                const area = editRect(item);

                return { ...area, left: rect.left + area.left,
                    top: rect.top + area.top };
            },
            commit: (text) => { this.#renameCardItem(node, item, text); },
        };
        this.#host?.startEdit(spec);
    }

    /** Opens the input over a layer's name. */
    #editLayerName(node: ILayerNode): void {
        const { layer } = node;
        this.#host?.startEdit({
            text: layer.name,
            label: "Layer name",
            bold: true,
            fontSize: LAYER_LABEL.fontSize,
            plane: "base",
            elevation: () => { return this.#layerTop(layer); },
            area: () => {
                if (this.#layers.get(layer.id) !== node) {
                    return undefined;
                }

                return {
                    left: layer.left + LAYER_LABEL.left - 2,
                    top: layer.top + LAYER_LABEL.top,
                    width: Math.max(40, Math.min(
                        Math.max(node.labelWidth + 40, 120),
                        layer.width - LAYER_LABEL.left - 30)),
                    height: LAYER_LABEL.height,
                };
            },
            commit: (text) => {
                const name = text.trim();
                const old = layer.name;
                if (name === "" || name === old) {
                    return;
                }
                this.#host?.change(`Rename Layer ${old} to ${name}`, () => {
                    layer.name = name;
                    this.#placeLayer(node);
                });
            },
        });
    }

    /**
     * Renames a table or a column, as one action of the history: shown at
     * once, and sent to msm, which makes the change in the SQL (and, once
     * done, sends the snapshot that says so: `replaceObjects`). Undone, the
     * name goes back the same way.
     */
    #renameCardItem(node: IFigureNode, item: ICardItem, text: string): void {
        const host = this.#host;
        const catalog = this.#options.catalog;
        const name = text.trim();
        if (host === undefined || name === "" || name === item.text) {
            return;
        }
        const table = catalog.table(tableOf(node.figure));
        if (table === undefined) {
            return;
        }
        const tableName = table.name;
        if (item.kind === "title") {
            const other = catalog.table(name);
            if (other !== undefined && other !== table) {
                // Another table has that name; two would be one.
                return;
            }
            const rename = (from: string, to: string,
                failed?: (message: string) => void): void => {
                this.#renameTable(from, to);
                this.#options.onSchemaEdit?.([{
                    op: "rename_table", table: from, new_name: to,
                }], undefined, failed);
            };
            const action = {
                label: `Rename Table ${tableName} to ${name}`,
                undo: () => { rename(name, tableName); },
                redo: () => { rename(tableName, name); },
            };
            rename(tableName, name, (message) => {
                // Refused: the old name again, and the input over it with
                // the name typed, to fix.
                host.history.discard(action);
                this.#renameTable(name, tableName);
                host.hint(message);
                this.#reopenRename(node.figure.id, (entry) => {
                    return entry.kind === "title";
                }, name);
            });
            host.history.record(action);
        } else if (item.kind === "column") {
            const old = item.text;
            if (table.columns.some((column) => {
                return sameName(column.name, name) && !sameName(name, old);
            })) {
                return;
            }
            const figure = node.figure;
            // The table may have been renamed since; it is found through
            // the figure, which follows the table.
            const rename = (from: string, to: string,
                failed?: (message: string) => void): void => {
                const current = tableOf(figure);
                this.#options.catalog.renameColumn(current, from, to);
                this.#relayoutTable(current);
                this.#options.onSchemaEdit?.([{
                    op: "rename_column", table: current, column: from,
                    new_name: to,
                }], undefined, failed);
            };
            const action = {
                label: `Rename Column ${tableName}.${old} to ${name}`,
                undo: () => { rename(name, old); },
                redo: () => { rename(old, name); },
            };
            rename(old, name, (message) => {
                host.history.discard(action);
                const current = tableOf(figure);
                this.#options.catalog.renameColumn(current, name, old);
                this.#relayoutTable(current);
                host.hint(message);
                this.#reopenRename(figure.id, (entry) => {
                    return entry.kind === "column" && entry.text === old;
                }, name);
            });
            host.history.record(action);
        }
    }

    /**
     * Opens a name's input again over its item, with a name msm refused.
     *
     * @param figureId The figure.
     * @param find Finds the item.
     * @param text The name refused.
     */
    #reopenRename(
        figureId: string,
        find: (item: ICardItem) => boolean,
        text: string,
    ): void {
        const node = this.#figures.get(figureId);
        const item = node?.layout.items.find(find);
        if (node !== undefined && item !== undefined) {
            this.#editCardItem(node, item, text);
        }
    }

    /**
     * Renames a table: in the catalog, and on every figure and connection
     * of every diagram that names it, as msm does with the stored
     * diagrams.
     */
    #renameTable(from: string, to: string): void {
        this.#options.catalog.renameTable(from, to);
        for (const diagram of this.#options.diagrams) {
            for (const figure of diagram.figures) {
                if (kindOf(figure) === "table"
                    && sameName(tableOf(figure), from)) {
                    if (sameName(figure.name, from)) {
                        figure.name = to;
                    }
                    figure.table = to;
                }
            }
            for (const connection of diagram.connections) {
                if (sameName(connection.table, from)) {
                    connection.table = to;
                }
            }
        }
        this.#relayoutTable(to);
    }

    /** Draws every shown figure of a table again. */
    #relayoutTable(tableName: string): void {
        const changed = new Set<IFigureNode>();
        for (const node of this.#figures.values()) {
            if (node.kind === "table" && sameName(tableOf(node.figure), tableName)) {
                this.#relayout(node);
                changed.add(node);
            }
        }
        this.#routeOf(changed);
        this.#host?.invalidate();
    }

    /**
     * Takes the snapshot msm made after a schema edit - what the SQL now
     * says - and draws every figure from it.
     *
     * @param objects The snapshot's objects.
     */
    public replaceObjects(objects: ISchemaObjects): void {
        this.#options.catalog.replace(objects);
        this.#refresh();
    }

    /** Lays every card out again from the catalog, and routes again. */
    #refresh(): void {
        if (this.#host === undefined) {
            return;
        }
        // A key dropped, added or renamed: the lines follow the keys.
        if (this.#syncConnections()) {
            this.#rebuildConnections();
            this.#options.onConnectionsSynced?.();
        }
        for (const node of this.#figures.values()) {
            if (isCard(node.kind)) {
                this.#relayout(node);
            }
        }
        // A key's columns or indexes may have changed what its line ends
        // in: a crow's foot or a bar, dashed or not.
        for (const node of this.#connections) {
            this.#readKey(node);
        }
        this.#routeAll();
        this.#host.invalidate();
    }

    // --- The palette's tools ------------------------------------------------

    public toolDown(tool: string, probe: IProbe): IToolSession | undefined {
        return this.#tools.down(tool, probe);
    }

    public toolHover(tool: string, probe: IProbe): void {
        this.#tools.hover(tool, probe);
    }

    public toolCancel(): void {
        this.#tools.cancel();
    }

    /**
     * Moves an existing-columns relationship on to its referenced columns:
     * the button of its panel.
     */
    public pickReferenced(): void {
        this.#tools.pickReferenced();
    }

    /**
     * Makes a change asked for elsewhere (the Object Details view), as one
     * action of the history: shown at once, sent to msm, and taken back
     * where msm refuses it, as a rename typed on a card is.
     *
     * @param change The change: its edits and the edits that undo them.
     *
     * @returns Nothing.
     */
    public applySchemaChange(change: IDetailEdits): void {
        const host = this.#host;
        if (host === undefined || this.#options.editable !== true) {
            return;
        }
        const apply = (edits: readonly IMsmSchemaEdit[]): void => {
            for (const edit of edits) {
                if (edit.op === "rename_table") {
                    this.#renameTable(String(edit.table),
                        String(edit.new_name));
                } else if (edit.op === "rename_column") {
                    this.#options.catalog.renameColumn(String(edit.table),
                        String(edit.column), String(edit.new_name));
                } else {
                    this.#options.catalog.edit([edit]);
                }
            }
            this.#refresh();
        };
        const send = (edits: IMsmSchemaEdit[],
            failed?: (message: string) => void): void => {
            this.#options.onSchemaEdit?.(edits, undefined, failed);
        };
        const action = {
            label: change.label,
            undo: () => { apply(change.inverse); send(change.inverse); },
            redo: () => { apply(change.edits); send(change.edits); },
        };
        apply(change.edits);
        send(change.edits, (message) => {
            host.history.discard(action);
            apply(change.inverse);
            host.hint(message);
        });
        host.history.record(action);
    }

    /**
     * Places objects the schema has on the diagram shown.
     *
     * @param refs The objects.
     * @param point Where the first goes.
     *
     * @returns Nothing.
     */
    public placeObjects(refs: readonly DiagramObjectRef[], point: IPoint): void {
        this.#tools.placeObjects(refs, point);
    }

    /** @returns The set as the tools see it. */
    #toolTarget(): IToolTarget {
        const set = this;

        return {
            catalog: this.#options.catalog,
            get history() { return set.#host!.history; },
            diagram: () => { return this.#diagram; },
            hit: (probe) => { return this.#toolHit(probe); },
            pointOf: (probe) => { return probe.pointOn("base", 0); },
            figureRect: (id) => {
                const node = this.#figures.get(id);

                return node === undefined ? undefined : this.#figureRect(node);
            },
            figure: (id) => {
                return this.#diagram.figures.find((figure) => {
                    return figure.id === id;
                });
            },
            addFigure: (figure) => { this.#addFigure(figure); },
            removeFigure: (id) => { return this.#removeFigure(id); },
            addLayer: (layer) => { this.#addLayer(layer); },
            removeLayer: (id) => { this.#removeLayer(id); },
            addConnection: (connection) => { this.#addConnection(connection); },
            removeConnection: (id) => { this.#removeConnection(id); },
            refresh: () => { this.#refresh(); },
            editItem: (id, find, edit) => { this.#editItem(id, find, edit); },
            highlight: (highlight) => {
                this.#toolHighlight = highlight;
                this.#drawHighlight();
            },
            band: (rect) => { this.#drawBand(rect); },
            select: (ids) => { this.#host?.select(ids); },
            hint: (text) => { this.#host?.hint(text); },
            done: () => { this.#host?.toolDone(); },
            schemaEdit: (edits, failed) => {
                this.#options.onSchemaEdit?.(edits, [this.#diagram], failed);
            },
            pickImage: () => {
                return this.#options.pickImage?.() ?? Promise.resolve(undefined);
            },
            panel: (panel) => { this.#options.onToolPanel?.(panel); },
        };
    }

    /** What is under the pointer for a tool: a figure and its row, or a layer. */
    #toolHit(probe: IProbe): IToolHit | undefined {
        const hit = this.#figureHit(probe);
        if (hit === undefined) {
            const layer = this.#layerAt(probe);

            return layer === undefined ? undefined
                : { figureId: layer.layer.id, layer: true };
        }
        const { node } = hit;
        if (node.kind !== "table") {
            return { figureId: node.figure.id };
        }
        const { item } = hit;

        return {
            figureId: node.figure.id,
            table: tableOf(node.figure),
            // A diff view's ghost row is of no column the table has.
            column: item?.kind === "column" && item.ghost !== true
                ? item.text : undefined,
        };
    }

    #addFigure(figure: IModelFigure): void {
        if (!this.#diagram.figures.includes(figure)) {
            this.#diagram.figures.push(figure);
        }
        if (this.#host === undefined || this.#figures.has(figure.id)) {
            return;
        }
        this.#buildFigure(figure);
        const node = this.#figures.get(figure.id);
        if (node !== undefined && figure.layer === undefined) {
            this.#fileUnderLayer(node);
        }
        this.#host.invalidate();
    }

    /** Removes a figure, and the connections to it, which it returns. */
    #removeFigure(id: string): IModelConnection[] {
        const diagram = this.#diagram;
        const connections = diagram.connections.filter((connection) => {
            return connection.startFigure === id || connection.endFigure === id;
        });
        for (const connection of connections) {
            this.#removeConnection(connection.id);
        }
        diagram.figures = diagram.figures.filter((figure) => {
            return figure.id !== id;
        });
        const node = this.#figures.get(id);
        if (node !== undefined) {
            for (const object of [node.mesh, node.slab, node.shadow]) {
                object.removeFromParent();
                disposeGroup(object);
            }
            this.#figures.delete(id);
            this.#rasterQueue.delete(node);
            this.#cardMeshes = this.#cardMeshes.filter((mesh) => {
                return mesh !== node.mesh && mesh !== node.side;
            });
            this.#host?.select([]);
            this.#host?.invalidate();
        }

        return connections;
    }

    /** Adds a layer, and files the figures lying on it under it. */
    #addLayer(layer: IModelLayer): void {
        if (!this.#diagram.layers.includes(layer)) {
            this.#diagram.layers.push(layer);
        }
        if (this.#host === undefined) {
            return;
        }
        this.#buildLayer(layer);
        this.#restack();
        this.#refile();
    }

    /** Removes a layer; its figures keep their places on the page. */
    #removeLayer(id: string): void {
        const layer = this.#diagram.layers.find((entry) => {
            return entry.id === id;
        });
        this.#diagram.layers = this.#diagram.layers.filter((entry) => {
            return entry.id !== id;
        });
        for (const figure of this.#diagram.figures) {
            if (layer !== undefined && figure.layer === id) {
                figure.left += layer.left;
                figure.top += layer.top;
                figure.layer = undefined;
            }
        }
        const node = this.#layers.get(id);
        if (node !== undefined) {
            for (const object of [node.plate, node.slab, node.border,
                node.label, node.shadow]) {
                object.removeFromParent();
                disposeGroup(object);
            }
            this.#layers.delete(id);
            this.#host?.select([]);
        }
        if (this.#host !== undefined) {
            for (const figure of this.#figures.values()) {
                figure.layer = this.#layerById(figure.figure.layer);
            }
            this.#restack();
            this.#refile();
        }
    }

    /** Files every figure under the layer it lies on, and draws them. */
    #refile(): void {
        for (const node of this.#layers.values()) {
            this.#placeLayer(node);
        }
        for (const node of this.#figures.values()) {
            this.#fileUnderLayer(node);
            this.#placeFigure(node);
        }
        this.#routeAll();
        this.#host?.invalidate();
    }

    #addConnection(connection: IModelConnection): void {
        if (!this.#diagram.connections.includes(connection)) {
            this.#diagram.connections.push(connection);
        }
        if (this.#host !== undefined && !this.#connections.some((node) => {
            return node.connection === connection;
        })) {
            this.#buildConnection(connection);
            this.viewChanged();
            this.#host.invalidate();
        }
    }

    #removeConnection(id: string): void {
        this.#diagram.connections = this.#diagram.connections.filter(
            (connection) => { return connection.id !== id; });
        this.#connections = this.#connections.filter((node) => {
            if (node.connection.id !== id) {
                return true;
            }
            this.#disposeConnection(node);

            return false;
        });
        // The lines left on its tables' sides spread out again.
        this.#routeAll();
        this.#host?.invalidate();
    }

    /** Opens an input over an item of a figure's card, for a tool. */
    #editItem(
        figureId: string,
        find: (item: ICardItem) => boolean,
        edit: IToolEdit,
    ): void {
        const node = this.#figures.get(figureId);
        const item = node?.layout.items.find(find);
        if (node === undefined || item === undefined) {
            edit.cancel?.();

            return;
        }
        const title = item.kind === "title";
        this.#host?.startEdit({
            ...edit,
            bold: title,
            fontSize: title ? CARD.titleFontSize : CARD.rowFontSize,
            plane: "lifted",
            elevation: () => { return this.#figureElevation(node); },
            area: () => {
                // Found again: the card may be laid out anew meanwhile.
                const current = this.#figures.get(figureId);
                const found = current?.layout.items.find(find);
                if (current === undefined || found === undefined) {
                    return undefined;
                }
                const rect = this.#figureRect(current);
                const area = editRect(found);

                return { ...area, left: rect.left + area.left,
                    top: rect.top + area.top };
            },
        });
    }

    /**
     * Takes marks a tool drew off the scene, and frees them.
     *
     * @param marks The marks.
     */
    #clearMarks(marks: readonly THREE.Object3D[]): void {
        for (const mark of marks) {
            mark.removeFromParent();
            disposeGroup(mark);
        }
    }

    /** Draws what a relationship tool marks: tables, and column rows. */
    #drawHighlight(): void {
        this.#clearMarks(this.#highlightMarks);
        this.#highlightMarks = [];
        const highlight = this.#toolHighlight;
        const host = this.#host;
        if (highlight === undefined || host === undefined) {
            host?.invalidate();

            return;
        }
        const color = new THREE.Color(host.theme.selection);
        const lift = host.lift();
        for (const id of new Set(highlight.figures)) {
            const node = this.#figures.get(id);
            if (node === undefined) {
                continue;
            }
            const rect = this.#figureRect(node);
            const outline = new THREE.LineLoop(new THREE.BufferGeometry()
                .setFromPoints(roundedRect(rect.left - 2, -(rect.top - 2)
                    - (rect.height + 4), rect.width + 4, rect.height + 4,
                CARD.radius + 2).getPoints(6)),
            new THREE.LineBasicMaterial({ color }));
            outline.position.z = this.#topElevation(node) * lift
                + Z.liftedDecoration;
            setDrawOrder(outline, DRAW_ORDER.decorations);
            this.#lifted.add(outline);
            this.#highlightMarks.push(outline);
        }
        for (const row of highlight.rows) {
            const node = this.#figures.get(row.figureId);
            const item = node?.layout.items.find((entry) => {
                return entry.kind === "column" && sameName(entry.text, row.column);
            });
            if (node === undefined || item === undefined) {
                continue;
            }
            const card = this.#figureRect(node);
            const rect = { left: card.left + item.rect.left,
                top: card.top + item.rect.top, width: item.rect.width,
                height: item.rect.height };
            const center = planeCenter(rect);
            const fill = new THREE.Mesh(
                new THREE.PlaneGeometry(rect.width, rect.height),
                new THREE.MeshBasicMaterial({ color, transparent: true,
                    opacity: 0.3, depthWrite: false }));
            fill.position.set(center.x, center.y,
                this.#figureElevation(node) * lift + Z.liftedDecoration);
            setDrawOrder(fill, DRAW_ORDER.decorations);
            this.#lifted.add(fill);
            this.#highlightMarks.push(fill);
        }
        host.invalidate();
    }

    /**
     * Draws the area a layer is dragged out over.
     *
     * @param rect The area; none takes the marks away.
     */
    #drawBand(rect?: IRect): void {
        this.#clearMarks(this.#bandMarks);
        this.#bandMarks = [];
        const host = this.#host;
        if (rect === undefined || host === undefined) {
            host?.invalidate();

            return;
        }
        const color = new THREE.Color(host.theme.selection);
        const center = planeCenter(rect);
        const fill = new THREE.Mesh(
            new THREE.PlaneGeometry(Math.max(1, rect.width),
                Math.max(1, rect.height)),
            new THREE.MeshBasicMaterial({ color, transparent: true,
                opacity: 0.12, depthWrite: false }));
        fill.position.set(center.x, center.y, Z.baseDecoration);
        const border = new THREE.LineSegments(
            segmentsGeometry(rectSegments(rect), Z.baseDecoration),
            new THREE.LineBasicMaterial({ color }));
        for (const mark of [fill, border]) {
            setDrawOrder(mark, DRAW_ORDER.decorations);
            this.#base.add(mark);
            this.#bandMarks.push(mark);
        }
        host.invalidate();
    }
}

/**
 * Keeps a figure's height in the model where it follows its content, so
 * that what is stored is what is drawn.
 *
 * @param figure The figure.
 * @param layout Its card's layout.
 */
const keepAutoHeight = (figure: IModelFigure, layout: ICardLayout): void => {
    if (figure.manualSizing !== true) {
        figure.height = layout.height;
    }
};

/** A diff view's warning triangle's size on the screen, in CSS pixels. */
const DIFF_TRIANGLE_PX = 14;

/**
 * Takes a line's warning triangle away: its geometry and material go, the
 * texture is the set's, shared by every triangle of its colour.
 *
 * @param node The connection.
 */
const dropTriangle = (node: IConnectionNode): void => {
    const mesh = node.diffMark?.mesh;
    if (mesh !== undefined) {
        mesh.removeFromParent();
        mesh.geometry.dispose();
        mesh.material.dispose();
        node.diffMark = undefined;
    }
};

/**
 * @param color The triangle's colour.
 *
 * @returns A warning triangle with an exclamation mark, as a texture.
 */
const warningTriangle = (color: string): THREE.CanvasTexture => {
    const side = 64;
    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side;
    const context = canvas.getContext("2d");
    if (context !== null) {
        context.fillStyle = color;
        context.beginPath();
        context.moveTo(side / 2, 4);
        context.lineTo(side - 4, side - 6);
        context.lineTo(4, side - 6);
        context.closePath();
        context.fill();
        context.fillStyle = contrastingText(color);
        context.font = `bold ${String(side * 0.55)}px sans-serif`;
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.fillText("!", side / 2, side * 0.6);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;

    return texture;
};
