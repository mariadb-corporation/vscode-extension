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

import * as vscode from "vscode";

import { reportError } from "../errorMessages.js";
import type { IObjectScriptTemplates } from "../mcp/msmApi.js";
import { errorText } from "../text.js";
import {
    GROUP_ICONS,
    type IconResolver,
    OBJECT_GROUP_LABELS,
} from "../tree/schemaTree.js";
import {
    BUILT_IN_TEMPLATE,
    SCRIPT_KINDS,
    type ITemplateChoice,
    type ScriptKind,
} from "./objectScriptFields.js";
import {
    templateNameProblem,
    type IUserTemplate,
    type ScriptTemplateStore,
} from "./scriptTemplates.js";

export const OBJECT_TEMPLATES_VIEW_ID = "mariadb.objectTemplates";

/** The scheme msm's templates are shown under, read only. */
export const BUILT_IN_TEMPLATE_SCHEME = "mariadb-object-template";

/** The view's commands. */
export const OBJECT_TEMPLATE_COMMANDS = {
    open: "mariadb.objectTemplates.open",
    clone: "mariadb.objectTemplates.clone",
    rename: "mariadb.objectTemplates.rename",
    delete: "mariadb.objectTemplates.delete",
    refresh: "mariadb.objectTemplates.refresh",
} as const;

/** What msm's template is called among the user's. */
export const BUILT_IN_LABEL = "Default";

/** A kind's row. */
export interface ITemplateKindNode {
    kind: "templateKind";
    objectKind: ScriptKind;
}

/** A template's row: msm's where `name` is left out. */
export interface ITemplateNode {
    kind: "template";
    objectKind: ScriptKind;
    language: string;
    name?: string;
}

/** Why there is nothing to list. */
export interface ITemplateMessageNode {
    kind: "templateMessage";
    text: string;
}

export type ObjectTemplatesNode = ITemplateKindNode | ITemplateNode
    | ITemplateMessageNode;

/** What the view needs of the extension. */
export interface IObjectTemplatesHost {
    store: ScriptTemplateStore;
    /** msm's templates; refused by a shell without the tool. */
    builtIns: BuiltInTemplates;
    /** Finds the extension's images: the kinds' icons. */
    resolveIcon: IconResolver;
    log(message: string): void;
}

/**
 * msm's templates, asked for once: they change only with the shell. A
 * failure is not kept, so a Refresh asks again.
 */
export class BuiltInTemplates {
    #answer?: Promise<IObjectScriptTemplates>;

    public constructor(
        private readonly ask: () => Promise<IObjectScriptTemplates>) { }

    /**
     * @returns msm's templates.
     */
    public get(): Promise<IObjectScriptTemplates> {
        const answer = this.#answer ?? this.ask();
        this.#answer = answer;
        answer.catch(() => {
            if (this.#answer === answer) {
                this.#answer = undefined;
            }
        });

        return answer;
    }

    /** Forgets them: the next {@link get} asks again. */
    public forget(): void {
        this.#answer = undefined;
    }

    /**
     * @param kind A kind.
     *
     * @returns The languages msm has a template of it in, SQL first.
     */
    public async languagesOf(kind: ScriptKind): Promise<string[]> {
        return Object.keys((await this.get()).templates[kind] ?? {})
            .sort((a, b) => {
                return a === "SQL" ? -1 : b === "SQL" ? 1 : a.localeCompare(b);
            });
    }

    /**
     * @param kind A kind.
     * @param language A language.
     *
     * @returns msm's template of it, or undefined where it has none.
     */
    public async textOf(kind: ScriptKind,
        language: string): Promise<string | undefined> {
        return (await this.get()).templates[kind]?.[language];
    }
}

/**
 * @param node A template's row.
 *
 * @returns The user's template it is, or undefined for msm's.
 */
export const userTemplateOf = (node: ITemplateNode): IUserTemplate | undefined => {
    return node.name === undefined
        ? undefined
        : { kind: node.objectKind, language: node.language, name: node.name };
};

/**
 * @param kind A kind.
 * @param language A language.
 *
 * @returns The read-only document msm's template of it is shown in.
 */
export const builtInTemplateUri = (kind: ScriptKind,
    language: string): vscode.Uri => {
    return vscode.Uri.from({
        scheme: BUILT_IN_TEMPLATE_SCHEME,
        path: `/${kind}/${language}/${BUILT_IN_LABEL} ${kind}.sql`,
    });
};

/**
 * @param uri A document of {@link BUILT_IN_TEMPLATE_SCHEME}.
 *
 * @returns The kind and language it shows, or undefined.
 */
export const builtInTemplateOf = (uri: vscode.Uri): {
    kind: ScriptKind; language: string;
} | undefined => {
    const [, kind, language] = uri.path.split("/");

    return (SCRIPT_KINDS as readonly string[]).includes(kind)
        && language !== undefined && language !== ""
        ? { kind: kind as ScriptKind, language }
        : undefined;
};

/**
 * @param kind A kind.
 * @param language The language of the script.
 * @param store The user's templates.
 *
 * @returns The templates the form offers: msm's first, then the user's.
 */
export const templateChoices = async (kind: ScriptKind, language: string,
    store: ScriptTemplateStore): Promise<ITemplateChoice[]> => {
    return [
        { id: BUILT_IN_TEMPLATE, label: `${BUILT_IN_LABEL} (built-in)` },
        ...(await store.list(kind, language)).map((name) => {
            return { id: name, label: name };
        }),
    ];
};

/**
 * @param name A name.
 * @param taken The names there are.
 *
 * @returns The name, or the first of `<name> 2`, `<name> 3`, ... that is
 *          free, case ignored.
 */
export const freeName = (name: string, taken: readonly string[]): string => {
    const lower = new Set(taken.map((other) => { return other.toLowerCase(); }));
    let candidate = name;
    for (let n = 2; lower.has(candidate.toLowerCase()); n += 1) {
        candidate = `${name} ${String(n)}`;
    }

    return candidate;
};

/**
 * The Object Templates view: every kind's templates, msm's and the
 * user's, below the Tasks view. msm's are read only; Clone makes one of
 * the user's from either, which opens as a file to edit and save.
 */
export class ObjectTemplatesTreeProvider
implements vscode.TreeDataProvider<ObjectTemplatesNode>,
    vscode.TextDocumentContentProvider {
    readonly #changed = new vscode.EventEmitter<
        ObjectTemplatesNode | undefined>();

    public readonly onDidChangeTreeData = this.#changed.event;

    public constructor(private readonly host: IObjectTemplatesHost) {
        host.store.onDidChange(() => { this.refresh(); });
    }

    /** Lists everything again. */
    public refresh(): void {
        this.#changed.fire(undefined);
    }

    /**
     * msm's template, for its read-only document.
     *
     * @param uri The document.
     *
     * @returns The template's text.
     */
    public async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
        const which = builtInTemplateOf(uri);
        const text = which === undefined
            ? undefined
            : await this.host.builtIns.textOf(which.kind, which.language);

        return text ?? "-- msm has no such template.\n";
    }

    public getTreeItem(node: ObjectTemplatesNode): vscode.TreeItem {
        switch (node.kind) {
            case "templateKind": {
                const item = new vscode.TreeItem(
                    OBJECT_GROUP_LABELS[node.objectKind],
                    vscode.TreeItemCollapsibleState.Collapsed);
                item.contextValue = "mariadbObjectTemplateKind";
                // The Connections view's group icon. Without one, VS Code
                // draws the templates' icons where the twistie would be
                // (its tree's align-icon-with-twisty), so they and their
                // captions sit a step left of where a child's belong.
                const icon = GROUP_ICONS[node.objectKind];
                item.iconPath = typeof icon === "string"
                    ? this.host.resolveIcon(icon) : icon;

                return item;
            }

            case "template": {
                const builtIn = node.name === undefined;
                const item = new vscode.TreeItem(node.name ?? BUILT_IN_LABEL);
                item.description = [builtIn ? "built-in" : undefined,
                    node.language === "SQL" ? undefined : node.language]
                    .filter(Boolean).join(", ") || undefined;
                item.iconPath = new vscode.ThemeIcon(builtIn
                    ? "lock" : "file-code");
                item.contextValue = builtIn
                    ? "mariadbObjectTemplate.builtIn"
                    : "mariadbObjectTemplate.user";
                item.tooltip = builtIn
                    ? "msm's template: read only. Clone it to make one of "
                    + "your own."
                    : "Your template: edit and save it.";
                item.command = {
                    command: OBJECT_TEMPLATE_COMMANDS.open,
                    title: "Open Template",
                    arguments: [node],
                };

                return item;
            }

            case "templateMessage": {
                const item = new vscode.TreeItem(node.text);
                item.iconPath = new vscode.ThemeIcon("info");
                item.tooltip = node.text;

                return item;
            }
        }
    }

    public async getChildren(
        node?: ObjectTemplatesNode,
    ): Promise<ObjectTemplatesNode[]> {
        if (node === undefined) {
            return SCRIPT_KINDS.map((objectKind) => {
                return { kind: "templateKind", objectKind };
            });
        }
        if (node.kind !== "templateKind") {
            return [];
        }

        const kind = node.objectKind;
        let languages: string[];
        try {
            languages = await this.host.builtIns.languagesOf(kind);
        } catch (error) {
            this.host.log(`The object templates could not be read: ${
                errorText(error)}`);

            return [{ kind: "templateMessage", text: errorText(error) }];
        }

        const own = await Promise.all(languages.map(async (language) => {
            return (await this.host.store.list(kind, language)).map((name) => {
                return { kind: "template", objectKind: kind, language,
                    name } as const;
            });
        }));

        return [
            ...languages.map((language) => {
                return { kind: "template", objectKind: kind, language } as const;
            }),
            ...own.flat(),
        ];
    }
}

/** The view's commands. */
export class ObjectTemplateCommands {
    public constructor(private readonly host: IObjectTemplatesHost,
        private readonly tree: ObjectTemplatesTreeProvider) { }

    /**
     * @returns The registrations, for the extension to dispose.
     */
    public register(): vscode.Disposable[] {
        const on = (id: string,
            handler: (node: ITemplateNode) => Promise<void>,
            what: string): vscode.Disposable => {
            return vscode.commands.registerCommand(id, async (row?: unknown) => {
                const node = row as ITemplateNode | undefined;
                if (node?.kind !== "template") {
                    return;
                }
                try {
                    await handler(node);
                } catch (error) {
                    reportError(this.host.log, error, what);
                }
            });
        };

        return [
            vscode.workspace.registerTextDocumentContentProvider(
                BUILT_IN_TEMPLATE_SCHEME, this.tree),
            on(OBJECT_TEMPLATE_COMMANDS.open, (node) => {
                return this.open(node);
            }, "open the template"),
            on(OBJECT_TEMPLATE_COMMANDS.clone, (node) => {
                return this.clone(node);
            }, "clone the template"),
            on(OBJECT_TEMPLATE_COMMANDS.rename, (node) => {
                return this.rename(node);
            }, "rename the template"),
            on(OBJECT_TEMPLATE_COMMANDS.delete, (node) => {
                return this.delete(node);
            }, "delete the template"),
            vscode.commands.registerCommand(OBJECT_TEMPLATE_COMMANDS.refresh,
                () => {
                    this.host.builtIns.forget();
                    this.tree.refresh();
                }),
        ];
    }

    /**
     * Opens a template: msm's read only, the user's as its file.
     *
     * @param node The template's row.
     */
    public async open(node: ITemplateNode): Promise<void> {
        const own = userTemplateOf(node);
        const uri = own === undefined
            ? builtInTemplateUri(node.objectKind, node.language)
            : vscode.Uri.file(this.host.store.fileOf(own));
        const document = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(document, { preview: true });
    }

    /**
     * Makes one of the user's templates from a template, and opens it.
     *
     * @param node The template's row.
     */
    public async clone(node: ITemplateNode): Promise<void> {
        const own = userTemplateOf(node);
        const text = own === undefined
            ? await this.host.builtIns.textOf(node.objectKind, node.language)
            : await this.host.store.read(own);
        if (text === undefined) {
            throw new Error("msm has no such template.");
        }
        const taken = await this.host.store.list(node.objectKind,
            node.language);
        const name = await vscode.window.showInputBox({
            title: `Clone ${node.name ?? BUILT_IN_LABEL} Template of ${
                OBJECT_GROUP_LABELS[node.objectKind]}`,
            prompt: "The name of your new template",
            value: freeName(`My ${node.objectKind}`, taken),
            validateInput: (value) => {
                return templateNameProblem(value, taken);
            },
        });
        if (name === undefined) {
            return;
        }
        const made = { kind: node.objectKind, language: node.language, name };
        await this.host.store.create(made, text);
        await this.open({ ...node, name });
    }

    /**
     * Renames one of the user's templates.
     *
     * @param node The template's row.
     */
    public async rename(node: ITemplateNode): Promise<void> {
        const own = userTemplateOf(node);
        if (own === undefined) {
            return;
        }
        const others = (await this.host.store.list(own.kind, own.language))
            .filter((other) => { return other !== own.name; });
        const name = await vscode.window.showInputBox({
            title: `Rename Template ${own.name}`,
            value: own.name,
            validateInput: (value) => {
                return templateNameProblem(value, others);
            },
        });
        if (name === undefined || name === own.name) {
            return;
        }
        await this.#closeEditorsOf(own);
        await this.host.store.rename(own, name);
    }

    /**
     * Deletes one of the user's templates, once confirmed.
     *
     * @param node The template's row.
     */
    public async delete(node: ITemplateNode): Promise<void> {
        const own = userTemplateOf(node);
        if (own === undefined) {
            return;
        }
        const answer = await vscode.window.showWarningMessage(
            `Delete the template ${own.name}?`, { modal: true }, "Delete");
        if (answer !== "Delete") {
            return;
        }
        await this.#closeEditorsOf(own);
        await this.host.store.delete(own);
    }

    /** Closes the editors of a template's file, which is going away. */
    async #closeEditorsOf(template: IUserTemplate): Promise<void> {
        const file = vscode.Uri.file(this.host.store.fileOf(template))
            .toString();
        const tabs = vscode.window.tabGroups.all.flatMap((group) => {
            return group.tabs;
        }).filter((tab) => {
            return tab.input instanceof vscode.TabInputText
                && tab.input.uri.toString() === file;
        });
        if (tabs.length > 0) {
            await vscode.window.tabGroups.close(tabs);
        }
    }
}
