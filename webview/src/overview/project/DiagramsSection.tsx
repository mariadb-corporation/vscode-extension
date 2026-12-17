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

import { useEffect, useState } from "preact/hooks";

import type { SubPageWebviewMessage } from "../../../../src/overview/overviewProtocol.js";
import type { IProjectDiagram }
    from "../../../../src/overview/project/projectProtocol.js";
import { counted } from "../../../../src/text.js";
import { CollapsibleSection } from "../CollapsibleSection.js";
import { breakable, ListingNotes, type IListState } from "../instance/listing.js";
import { useSubPageMessages } from "../pages.js";
import { ScrollFade } from "../ScrollFade.js";

/**
 * The MSM Project page's Diagrams section: the project's schema diagrams
 * as the MSM Projects view lists them, drawn as the Database Instance
 * page's User Accounts are - large icons, each diagram's name over its
 * figure count. A click opens the diagram in the diagram viewer. Listed
 * once the project is read; the host sends the list again whenever it
 * changes. The heading's `+` is New Schema Diagram, as the Schemas
 * section's is Add Schema.
 */

/**
 * One diagram: its icon, and its name over its figure count.
 *
 * @param props `diagram`, the diagram; `onOpen`, opens it.
 *
 * @returns The entry.
 */
const DiagramEntry = (props: {
    diagram: IProjectDiagram;
    onOpen(): void;
}): preact.JSX.Element => {
    const { diagram, onOpen } = props;

    return (
        <button
            type="button"
            class="account-entry diagram-entry"
            role="listitem"
            data-tooltip={`Open the diagram ${diagram.name}`}
            onClick={onOpen}
        >
            <span class="account-picture overview-icon-schemaDiagram" />
            <span class="account-text">
                <span class="account-user">{breakable(diagram.name)}</span>
                <span class="account-host">
                    {counted(diagram.figures, "figure")}
                </span>
            </span>
        </button>
    );
};

/**
 * @param props `pageKey`, the page's; `reached`, set once the project was
 *              read (the diagrams are listed then, once); `canCreate`,
 *              whether New Schema Diagram may run (not for a project
 *              whose folder is gone); `collapsed` / `onToggle`, the
 *              section's; `send`, to the page's controller.
 *
 * @returns The section.
 */
export const DiagramsSection = (props: {
    pageKey: string;
    reached: unknown;
    canCreate: boolean;
    collapsed: boolean;
    onToggle(collapsed: boolean): void;
    send(message: SubPageWebviewMessage): void;
}): preact.JSX.Element => {
    const { pageKey, reached, canCreate, collapsed, onToggle, send } = props;
    const [diagrams, setDiagrams] = useState<IListState<IProjectDiagram>>(
        { filter: "", names: [], more: false, loading: true });

    useEffect(() => {
        if (reached !== undefined) {
            send({ type: "listDiagrams" });
        }
    }, [reached]);

    useSubPageMessages(pageKey, (message) => {
        if (message.type === "diagrams") {
            setDiagrams({ filter: "", names: message.diagrams, more: false,
                loading: false });
        } else if (message.type === "diagramsFailed") {
            setDiagrams({ filter: "", names: [], more: false,
                loading: false, error: message.message });
        }
    });

    return (
        <CollapsibleSection
            title="Diagrams"
            collapsed={collapsed}
            onToggle={onToggle}
            actions={
                <button
                    type="button"
                    class="schema-filter-button permanent codicon codicon-add"
                    aria-label="New Schema Diagram"
                    data-tooltip="New Schema Diagram…"
                    disabled={reached === undefined || !canCreate}
                    onClick={() => { send({ type: "newDiagram" }); }}
                />
            }
        >
            {reached === undefined ? (
                <div class="schema-note">
                    The diagrams are listed once the project is read.
                </div>
            ) : (
                <ScrollFade class="schema-scroll">
                    <div class="account-grid" role="list">
                        {diagrams.names.map((diagram) => {
                            return (
                                <DiagramEntry key={diagram.name}
                                    diagram={diagram}
                                    onOpen={() => {
                                        send({ type: "openDiagram",
                                            name: diagram.name });
                                    }} />
                            );
                        })}
                    </div>
                    <ListingNotes state={diagrams} spinner
                        empty="The project has no diagrams." />
                </ScrollFade>
            )}
        </CollapsibleSection>
    );
};
