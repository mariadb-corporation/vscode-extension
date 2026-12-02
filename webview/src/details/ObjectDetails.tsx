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

/**
 * The Object Details view's page: the object selected, compressed for a
 * side bar and read only - a table's columns (one line each, with the
 * diagram card's icons), indexes, foreign keys and comment; a view's
 * columns; a routine's parameters; a trigger's, an event's and a
 * sequence's settings; SQL folded away. Changing an object is the object
 * editor's.
 */

import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";

import type {
    DetailsHostMessage,
    DiagramItem,
    DetailsAction,
    IDetailsLoading,
    IDiagramConnectionItem,
    IDiagramRestObject,
    IObjectDetailsView,
    ObjectDetailsBody,
} from "../../../src/details/objectDetails.js";
import type {
    IOutlineColumn,
    IOutlineEvent,
    IOutlineRoutine,
    IOutlineSequence,
    IOutlineTable,
    IOutlineTrigger,
    IOutlineView,
} from "../../../src/modeler/modelFormat.js";
import columnSvg from "../assets/modeler/schemaTableColumn.svg?raw";
import notNullSvg from "../assets/modeler/schemaTableColumnNN.svg?raw";
import keySvg from "../assets/modeler/schemaTableColumnPK.svg?raw";
import foreignKeySvg from "../assets/modeler/schemaTableForeignKey.svg?raw";
import indexSvg from "../assets/modeler/schemaTableIndex.svg?raw";
// The relationship tools' icons of the diagram's toolbar, one per kind.
import rel11Svg from "../../../images/light/toolbar-diagram-rel11.svg?raw";
import rel11IdSvg from "../../../images/light/toolbar-diagram-rel11id.svg?raw";
import rel1nSvg from "../../../images/light/toolbar-diagram-rel1n.svg?raw";
import rel1nIdSvg from "../../../images/light/toolbar-diagram-rel1nid.svg?raw";
// The trees' icon of a REST object.
import restLight from "../../../images/light/mrsDbObject.svg?raw";
import restDark from "../../../images/dark/mrsDbObject.svg?raw";
// The trees' icons of the object types, light and dark, for the header.
import schemaLight from "../../../images/light/schema.svg?raw";
import schemaDark from "../../../images/dark/schema.svg?raw";
import tableLight from "../../../images/light/schemaTable.svg?raw";
import tableDark from "../../../images/dark/schemaTable.svg?raw";
import viewLight from "../../../images/light/schemaView.svg?raw";
import viewDark from "../../../images/dark/schemaView.svg?raw";
import procedureLight from "../../../images/light/schemaProcedure.svg?raw";
import procedureDark from "../../../images/dark/schemaProcedure.svg?raw";
import functionLight from "../../../images/light/schemaFunction.svg?raw";
import functionDark from "../../../images/dark/schemaFunction.svg?raw";
import triggerLight from "../../../images/light/schemaTableTrigger.svg?raw";
import triggerDark from "../../../images/dark/schemaTableTrigger.svg?raw";
import eventLight from "../../../images/light/schemaEvent.svg?raw";
import eventDark from "../../../images/dark/schemaEvent.svg?raw";
import sequenceLight from "../../../images/light/schemaSequence.svg?raw";
import sequenceDark from "../../../images/dark/schemaSequence.svg?raw";
import { primaryKeyColumns } from "../modeler/catalog.js";
import { useDelayedFlag } from "../useDelayedFlag.js";
import { WithHint } from "../WithHint.js";
import { post } from "../vscodeApi.js";
import {
    DetailsHeader,
    DiagramItemFields,
    ItemHeader,
} from "./DiagramItemFields.js";

/**
 * @param svg An icon's markup.
 *
 * @returns It as an image's source.
 */
const iconSource = (svg: string): string => {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};

/** The diagram card's icons, as the rows of a table's card have them. */
const COLUMN_ICON = iconSource(columnSvg);
const NOT_NULL_ICON = iconSource(notNullSvg);
const KEY_ICON = iconSource(keySvg);
const FOREIGN_KEY_ICON = iconSource(foreignKeySvg);
const INDEX_ICON = iconSource(indexSvg);

/**
 * An icon of a row, in the theme's colour: the card's icons are drawn in
 * black, which a dark side bar would swallow, so each is a mask.
 */
const Icon = ({ src, label }: { src: string; label?: string }):
    JSX.Element => {
    return <span className="detailsIcon" role={label ? "img" : undefined}
        aria-label={label} style={{ maskImage: `url("${src}")`,
            WebkitMaskImage: `url("${src}")` }} />;
};

/** Each object type's icon in the trees, for a light and a dark theme. */
const TYPE_ICONS: Record<string, { light: string; dark: string }> = {
    rest: { light: iconSource(restLight), dark: iconSource(restDark) },
    schema: { light: iconSource(schemaLight), dark: iconSource(schemaDark) },
    table: { light: iconSource(tableLight), dark: iconSource(tableDark) },
    view: { light: iconSource(viewLight), dark: iconSource(viewDark) },
    procedure: { light: iconSource(procedureLight), dark: iconSource(procedureDark) },
    function: { light: iconSource(functionLight), dark: iconSource(functionDark) },
    trigger: { light: iconSource(triggerLight), dark: iconSource(triggerDark) },
    event: { light: iconSource(eventLight), dark: iconSource(eventDark) },
    sequence: { light: iconSource(sequenceLight), dark: iconSource(sequenceDark) },
};

/**
 * An object type's icon, as the trees show it: in its colours, so not a
 * mask; the theme's variant shows (`detailsTypeIcon` in the styles).
 */
const TypeIcon = ({ type }: { type: string }): JSX.Element | null => {
    const icon = TYPE_ICONS[type];

    return icon === undefined ? null : <span className="detailsTypeIcon">
        <img className="detailsTypeIconLight" src={icon.light} alt="" />
        <img className="detailsTypeIconDark" src={icon.dark} alt="" />
    </span>;
};

/** What each object type is called. */
const TYPE_LABELS: Record<string, string> = {
    table: "Table",
    view: "View",
    procedure: "Procedure",
    function: "Function",
    trigger: "Trigger",
    event: "Event",
    sequence: "Sequence",
};

/**
 * @param column A column.
 *
 * @returns What its row says beyond its name and type: the flags and the
 *          default, in a few characters.
 */
const columnFlags = (column: IOutlineColumn): string => {
    return [
        column.auto_increment === true ? "AI" : "",
        column.default === null || column.default === undefined
            ? "" : `= ${column.default}`,
    ].filter((part) => { return part !== ""; }).join(" ");
};

/** A table's columns, one line each, its primary key marked. */
const ColumnsSection = ({ table }: { table: IOutlineTable }): JSX.Element => {
    const key = primaryKeyColumns(table);

    return <section>
        <h3>Columns</h3>
        <ul className="detailsList">
            {table.columns.map((column) => {
                const inKey = key.has(column.name.toLowerCase());
                const flags = columnFlags(column);

                return <li key={column.name} title={[`${column.name} ${column.type}`,
                    flags, column.comment ?? ""].filter((part) => {
                    return part !== "";
                }).join(" · ")}>
                    <Icon label={inKey ? "Primary key"
                        : column.nullable === false ? "Not null" : undefined}
                        src={inKey ? KEY_ICON : column.nullable === false
                            ? NOT_NULL_ICON : COLUMN_ICON} />
                    <span className="detailsItem">{column.name}</span>
                    <span className="detailsDataType">{column.type}
                        {flags === "" ? null
                            : <span className="detailsMuted"> {flags}</span>}
                    </span>
                </li>;
            })}
        </ul>
    </section>;
};

/** A table's indexes other than its primary key. */
const IndexesSection = ({ table }: { table: IOutlineTable }):
    JSX.Element | null => {
    const indexes = (table.indexes ?? []).filter((index) => {
        return index.kind !== "primary";
    });
    if (indexes.length === 0) {
        return null;
    }

    return <section>
        <h3>Indexes</h3>
        <ul className="detailsList">
            {indexes.map((index, at) => {
                return <li key={index.name ?? at} title={`${index.kind
                    .toUpperCase()} (${index.columns.join(", ")})`}>
                    <Icon src={INDEX_ICON} />
                    <span className="detailsItem">
                        {index.name ?? index.columns.join("_")}</span>
                    <span className="detailsDataType">
                        {index.kind === "index" ? "" : `${index.kind
                            .toUpperCase()} `}({index.columns.join(", ")})
                    </span>
                </li>;
            })}
        </ul>
    </section>;
};

/** A table's foreign keys. */
const ForeignKeysSection = ({ table }: { table: IOutlineTable }):
    JSX.Element | null => {
    const keys = table.foreign_keys ?? [];
    if (keys.length === 0) {
        return null;
    }

    return <section>
        <h3>Foreign Keys</h3>
        <ul className="detailsList">
            {keys.map((key) => {
                const actions = [
                    key.on_delete ? `ON DELETE ${key.on_delete}` : "",
                    key.on_update ? `ON UPDATE ${key.on_update}` : "",
                ].filter((entry) => { return entry !== ""; }).join(", ");

                return <li key={key.name} title={[`${key.name}: (${key.columns
                    .join(", ")}) → ${key.references.table}(${key.references
                    .columns.join(", ")})`, actions].filter((part) => {
                    return part !== "";
                }).join(" · ")}>
                    <Icon src={FOREIGN_KEY_ICON} />
                    <span className="detailsItem">{key.name}</span>
                    <span className="detailsDataType">({key.columns.join(", ")})
                        {" → "}{key.references.table}
                        ({key.references.columns.join(", ")})</span>
                </li>;
            })}
        </ul>
    </section>;
};

/** A table in full. */
const TableDetails = ({ table }: { table: IOutlineTable }): JSX.Element => {
    return <>
        <ColumnsSection table={table} />
        <IndexesSection table={table} />
        <ForeignKeysSection table={table} />
    </>;
};

/** A view: its columns and its SELECT. */
const ViewDetails = ({ view }: { view: IOutlineView }): JSX.Element => {
    return <>
        {(view.columns ?? []).length === 0 ? null : <section>
            <h3>Columns</h3>
            <ul className="detailsList">
                {view.columns!.map((column) => {
                    return <li key={column}>
                        <Icon src={COLUMN_ICON} />
                        <span className="detailsItem">{column}</span>
                    </li>;
                })}
            </ul>
        </section>}
        <Code title="Definition" text={view.definition} />
    </>;
};

/** A routine: its parameters and what it returns. */
const RoutineDetails = ({ routine }: { routine: IOutlineRoutine }):
    JSX.Element => {
    const parameters = routine.parameters ?? [];

    return <>
        <section>
            <h3>Parameters</h3>
            {parameters.length === 0 ? <div className="detailsNote">None</div>
                : <ul className="detailsList">
                    {parameters.map((parameter) => {
                        return <li key={parameter.name}>
                            <span className="detailsItem">
                                {parameter.mode ? <span className="detailsMuted">
                                    {parameter.mode} </span> : null}
                                {parameter.name}</span>
                            <span className="detailsDataType">
                                {parameter.type ?? ""}</span>
                        </li>;
                    })}
                </ul>}
        </section>
        {routine.returns ? <section>
            <Fields fields={[["Returns", routine.returns]]} />
        </section> : null}
    </>;
};

/** A trigger: when it fires, on what, and its body. */
const TriggerDetails = ({ trigger }: { trigger: IOutlineTrigger }):
    JSX.Element => {
    return <>
        {trigger.table === "" ? null : <section>
            <Fields fields={[
                ["Table", trigger.table],
                ["Fires", `${trigger.timing} ${trigger.events}`
                    + ((trigger.update_columns ?? []).length > 0
                        ? ` OF ${trigger.update_columns!.join(", ")}` : "")],
                ["Order", trigger.order
                    ? `${trigger.order.kind} ${trigger.order.trigger}` : ""],
                ["Definer", trigger.definer ?? ""],
            ]} />
        </section>}
        <Code title="Body" text={trigger.body} />
    </>;
};

/** An event: its schedule, status and body. */
const EventDetails = ({ event }: { event: IOutlineEvent }): JSX.Element => {
    return <>
        <section>
            <Fields fields={[
                ["Schedule", event.schedule ?? ""],
                ["Status", event.status ?? ""],
                ["On completion", event.on_completion_preserve === true
                    ? "PRESERVE" : event.on_completion_preserve === false
                        ? "NOT PRESERVE" : ""],
                ["Definer", event.definer ?? ""],
            ]} />
        </section>
        <Code title="Body" text={event.body} />
    </>;
};

/** A sequence: its type and numbers. */
const SequenceDetails = ({ sequence }: { sequence: IOutlineSequence }):
    JSX.Element => {
    return <section>
        <Fields fields={[
            ["Type", sequence.type ?? ""],
            ["Start", sequence.start ?? ""],
            ["Increment", sequence.increment ?? ""],
            ["Min value", sequence.minvalue ?? ""],
            ["Max value", sequence.maxvalue ?? ""],
            ["Cache", sequence.cache ?? ""],
            ["Cycle", sequence.cycle === true ? "CYCLE"
                : sequence.cycle === false ? "NOCYCLE" : ""],
        ]} />
    </section>;
};

/** Label and value rows; the empty ones are left out. */
const Fields = ({ fields }: { fields: Array<[string, string]> }):
    JSX.Element => {
    return <table className="detailsGrid"><tbody>
        {fields.filter(([, value]) => { return value !== ""; })
            .map(([label, value]) => {
                return <tr key={label}>
                    <th>{label}</th>
                    <td>{value}</td>
                </tr>;
            })}
    </tbody></table>;
};

/** SQL as written, folded away until asked for. */
const Code = ({ title, text }: { title: string; text?: string }):
    JSX.Element | null => {
    return text === undefined ? null : <details className="detailsFold">
        <summary>{title}</summary>
        <pre className="detailsCode">{text}</pre>
    </details>;
};

/**
 * @param object What is shown.
 *
 * @returns Its name.
 */
const objectName = (object: ObjectDetailsBody): string => {
    switch (object.type) {
        case "table": { return object.table.name; }
        case "view": { return object.view.name; }
        case "trigger": { return object.trigger.name; }
        case "event": { return object.event.name; }
        case "sequence": { return object.sequence.name; }
        default: { return object.routine.name; }
    }
};

/**
 * @param object An object.
 *
 * @returns Its comment, where its type has one and it is set.
 */
const objectComment = (object: ObjectDetailsBody): string | undefined => {
    switch (object.type) {
        case "table": {
            const comment = object.table.options?.comment;

            return typeof comment === "string" ? comment : undefined;
        }
        case "event": { return object.event.comment ?? undefined; }
        default: { return undefined; }
    }
};

/** What is shown of the object, by its type. */
const Body = ({ object }: { object: ObjectDetailsBody }): JSX.Element => {
    switch (object.type) {
        case "table": { return <TableDetails table={object.table} />; }
        case "view": { return <ViewDetails view={object.view} />; }
        case "trigger": { return <TriggerDetails trigger={object.trigger} />; }
        case "event": { return <EventDetails event={object.event} />; }
        case "sequence": {
            return <SequenceDetails sequence={object.sequence} />;
        }
        default: { return <RoutineDetails routine={object.routine} />; }
    }
};

/** What each header button is called and drawn with. */
const ACTIONS: Record<DetailsAction, { title: string; codicon: string }> = {
    editTable: { title: "Edit Table...", codicon: "codicon-edit" },
    selectRows: { title: "Select Rows", codicon: "codicon-play" },
};

/**
 * The header's buttons: what the Connections view's row offers, done to
 * the object shown.
 */
const HeaderActions = ({ actions }: { actions: DetailsAction[] }):
    JSX.Element | undefined => {
    return actions.length === 0 ? undefined : <>
        {actions.map((action) => {
            // The hint on resting, as the OAT badge's: a title may never
            // come up in a webview.
            return <WithHint key={action} hint={ACTIONS[action].title}
                onClick={false}>
                <button type="button" className="detailsAction"
                    aria-label={ACTIONS[action].title}
                    onClick={() => { post({ type: "action", action }); }}>
                    <span className={`codicon ${ACTIONS[action].codicon}`}
                        aria-hidden="true" />
                </button>
            </WithHint>;
        })}
    </>;
};

/**
 * An object's header: its icon, name and type, the buttons right of them; under the rule its comment,
 * then its schema after a schema icon, where that is as its tooltip. The
 * same while it is read - with no comment yet - and after.
 */
const ObjectHeader = ({ type, name, comment, schema, where, actions }: {
    type: IDetailsLoading["type"];
    name: string;
    actions?: DetailsAction[];
    comment?: string;
    schema?: string;
    where?: string;
}): JSX.Element => {
    return <DetailsHeader icon={<TypeIcon type={type} />} name={name}
        kind={TYPE_LABELS[type] ?? ""} comment={comment} under={schema}
        actions={actions === undefined ? undefined
            : <HeaderActions actions={actions} />}
        underIcon={<TypeIcon type="schema" />}
        underTitle={schema === undefined ? undefined
            : `${schema} · ${where ?? ""}`} />;
};

/** The whole object, with the figure it was selected as on a diagram. */
const Details = ({ details, figure, actions }: {
    details: IObjectDetailsView;
    figure?: JSX.Element;
    actions?: DetailsAction[];
}): JSX.Element => {
    const object = details.object;

    return <>
        <ObjectHeader type={object.type} name={objectName(object)}
            comment={objectComment(object)} schema={details.schema}
            where={details.where} actions={actions} />
        <Body object={object} />
        {figure}
    </>;
};

/** How long a read runs before the view says it is still reading. */
export const LOADING_SPINNER_DELAY_MS = 500;

/**
 * An object being read: its header at once, nothing of the object before,
 * and a spinner once the read takes longer than a moment. Keyed on the
 * object, so the next one starts its wait over.
 */
const Loading = ({ loading, figure, actions }: {
    loading: IDetailsLoading;
    figure?: JSX.Element;
    actions?: DetailsAction[];
}): JSX.Element => {
    const slow = useDelayedFlag(LOADING_SPINNER_DELAY_MS);

    return <>
        <ObjectHeader {...loading} actions={actions} />
        {slow ? <div className="spinner detailsLoading" role="progressbar"
            aria-label="Reading the details" /> : null}
        {figure}
    </>;
};

/** The relationship tools' icons of the toolbar, by kind. */
const RELATIONSHIP_ICONS = {
    oneToOne: iconSource(rel11Svg),
    oneToOneIdentifying: iconSource(rel11IdSvg),
    oneToMany: iconSource(rel1nSvg),
    oneToManyIdentifying: iconSource(rel1nIdSvg),
};

/**
 * A relationship line's icon: the toolbar's tool that draws its kind, in
 * the theme's colour (a mask, as the toolbar draws it). A line whose key
 * the snapshot lacks takes 1:n's.
 */
const RelationshipIcon = ({ item }: { item: IDiagramConnectionItem }):
    JSX.Element => {
    const identifying = item.identifying === true;
    const src = item.many === false
        ? identifying ? RELATIONSHIP_ICONS.oneToOneIdentifying
            : RELATIONSHIP_ICONS.oneToOne
        : identifying ? RELATIONSHIP_ICONS.oneToManyIdentifying
            : RELATIONSHIP_ICONS.oneToMany;

    return <span className="detailsHeaderIcon"><Icon src={src} /></span>;
};

/** What a REST object serves, as its header says. */
const REST_TYPE_LABELS: Record<string, string> = {
    VIEW: "REST View",
    PROCEDURE: "REST Procedure",
    FUNCTION: "REST Function",
};

/**
 * A REST object figure's head, as an object's: the trees' REST object
 * icon, its request path, what it is; under the rule its full path, the
 * database object it serves as that line's tooltip.
 */
const RestHeader = ({ rest }: { rest: IDiagramRestObject }): JSX.Element => {
    const path = `${rest.service}${rest.schema}${rest.object}`;
    const served = rest.dbObject === undefined ? undefined
        : rest.dbSchema === undefined ? rest.dbObject
            : `${rest.dbSchema}.${rest.dbObject}`;

    return <DetailsHeader icon={<TypeIcon type="rest" />} name={rest.object}
        kind={REST_TYPE_LABELS[rest.objectType?.toUpperCase() ?? ""]
            ?? "REST Object"}
        under={path}
        underTitle={served === undefined ? path : `${path} · ${served}`} />;
};

type ShowMessage = Extract<DetailsHostMessage, { type: "show" }>;

/** The view's page. */
export const ObjectDetails = (): JSX.Element => {
    const [shown, setShown] = useState<ShowMessage>();
    const [item, setItem] = useState<DiagramItem>();

    useEffect(() => {
        const onMessage = (event: MessageEvent<DetailsHostMessage>): void => {
            const message = event.data;
            if (message.type === "show") {
                setShown(message);
            }
            setItem(message.item);
        };
        window.addEventListener("message", onMessage);
        post({ type: "ready" });

        return () => { window.removeEventListener("message", onMessage); };
    }, []);

    const fields = item === undefined ? undefined
        : <DiagramItemFields item={item} change={(change) => {
            post({ type: "changeItem", id: item.id, change });
        }} />;

    return <div className="objectDetails">
        {shown?.details !== undefined
            ? <Details details={shown.details} actions={shown.actions}
                figure={item?.kind === "figure" ? fields : undefined} />
            : shown?.loading !== undefined
                ? <Loading loading={shown.loading} actions={shown.actions}
                    key={JSON.stringify(shown.loading)}
                    figure={item?.kind === "figure" ? fields : undefined} />
            : item !== undefined && item.kind !== "figure"
                ? <><ItemHeader item={item} icon={item.kind === "connection"
                    ? <RelationshipIcon item={item} /> : undefined} />
                {fields}</>
                : item?.rest !== undefined
                    ? <><RestHeader rest={item.rest} />{fields}</>
                    : <>
                    <div className="detailsNote">{shown?.message ?? ""}</div>
                    {/* A table not in the snapshot keeps its place and size. */}
                    {item?.kind === "figure" ? fields : null}
                    </>}
    </div>;
};
