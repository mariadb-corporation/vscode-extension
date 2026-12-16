# New schema objects from scripts, and the Object Templates view

Views, functions, procedures, sequences, triggers and events are added to
a schema on a server by writing SQL: the extension asks for the name in a
form, has msm fill a template, and opens the script in a new SQL editor
for the user to finish and run. Tables and schemas have editors of their
own ([table-editor.md](table-editor.md), [schema-editor.md](schema-editor.md)).
This is the live-schema side; the MSM Projects view's Add commands, whose
templates are msm's project templates, are in
[msm-schema-objects.md](msm-schema-objects.md).

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md).

| File | Purpose |
| --- | --- |
| `src/objectScripts/objectScriptFields.ts` | Pure, shared with the page: `ScriptKind` (msm's `MsmObjectKind`), `SCRIPT_KINDS` (the tree's order), `SCRIPT_KIND_LABELS` (`OBJECT_TYPE_LABELS` of `src/mcp/types.ts`), `INewObjectForm` / `INewObjectValues`, `objectNameProblem` (not empty, then `identifierProblem`), `templatesFor`, `takenNameSql` (the kind's namespace in `information_schema`: tables, views and sequences share one), `triggerTablesSql`, `formIdOf`, `formCaption`. |
| `src/sql/queryBuilder.ts` | `identifierProblem`: msm's rules for a schema object's name, shared with the MSM Projects view's Add items - 64 characters at most (code points), no NUL, no space at the end, nothing outside the BMP (names are utf8mb3, an emoji fails with error 1300). A backtick is fine: quoting doubles it. |
| `src/objectScripts/scriptTemplates.ts` | `ScriptTemplateStore`: the user's templates, a file each, `<kind>/<language lower>/<name>.sql` under the global storage's `object-script-templates/`; `templateNameProblem` (a name a file can have, unique per kind and language, case ignored). Never overwrites. |
| `src/objectScripts/objectTemplatesView.ts` | The Object Templates view (`mariadb.objectTemplates`), `BuiltInTemplates` (msm's, asked once, a failure not kept), the read-only `mariadb-object-template:` documents, `templateChoices`, and the view's commands. |
| `src/objectScripts/objectScriptCommands.ts` | Add <Kind>… on the Connections view's group rows, Create View from Statement…, and Open Editor (`#submit`). |
| `webview/src/NewObjectForm.tsx`, `newObjectForm.css` | The form, a tab of the MariaDB panel (see [result-view.md](result-view.md)). |

## The msm tools (mariadb-shell-plugins #180)

Both are `gui_only`, read only, and need no connection:

- `msm.get_object_script(object_type, schema_name, object_name, language?,
  table_name?, query?, template?)` -> `{sql, cursor, selection_end}`
  (`MsmApi.getObjectScript`, which sends only what is set and turns
  `selection_end` into `selectionEnd`, the cursor's where it is missing).
  Places are line and column from 0, columns in UTF-16 units, so they go
  straight into a `vscode.Position`.
- `msm.get_object_script_templates()` -> `{templates: {kind: {language:
  text}}, placeholders: {kind: [names]}}`.

The scripts are runnable: schema-qualified names, `CREATE OR REPLACE`,
`DELIMITER //` around a body, and statements that try the object out
(`CALL`, `SELECT`) after it. The cursor goes to the sample body, which is
selected, so the first key replaces it; with a view's `query`, to the
query's end, nothing selected. Templates are string.Template text:
`${schema}`, `${name}`, a trigger's `${table}`, a view's `${query}`, and the
marks `${cursor}` / `${cursor_end}`; `$$` is a `$`. msm refuses a
placeholder the kind does not take, naming the line. A view's query is
read with `mariadb-lsp split` and must be one statement. JavaScript is
refused ("not supported yet"); the templates are kept per language so
JavaScript routines get their own later.

These are not msm's project templates (`msm.get_object_templates`, plain
unqualified CREATEs for project scripts). A shell without the tools gets
the Update the MariaDB Shell message (`msmTool` in extension.ts). The
floor (`MINIMUM_SHELL_VERSION`) is 26.12.1 from extension 26.12.1, the
first shell with them.

## Where it opens from

- **Add View… / Function… / Procedure… / Sequence… / Trigger… /
  Event…** (`ADD_OBJECT_COMMANDS`, `mariadb.add<Kind>`): inline `$(add)`
  (`inline@0`) and first in the menu (`0_add@0`) of the kind's group row
  in the Connections view, never on Tables (the table editor's) and never
  in a system schema: the group rows of one carry `.system`
  (`mariadbObjectGroup.<type>[.system][.filtered]`, set from the schema's
  `schemaType` in `ConnectionsModel.#groupsOf`), which the menus' `when`
  leaves out. Hidden from the palette.
- **Create View from Statement…** (`mariadb.createViewFromStatement`): the
  editor context menu of SQL files and MariaDB Notebook SQL cells
  (`editorLangId`, no `notebookEditorFocused` condition) and the palette.
  Takes the selection, else the statement at the cursor
  (`statementAtOffset`, the connection's ANSI_QUOTES); refused unless it
  reads rows (`isQuery`: SELECT, WITH, VALUES or TABLE first, past
  comments and parentheses). The connection is the editor's or the
  cell's notebook's (`connectionFor`). Its form picks the schema: the
  user schemas (`db.list_schemas` without the system ones, as the
  Connections view decides them), the connection's current schema first. Each opens a form
  of its own (its id carries the time), as its statement is its own.

## The form

`ResultViewProvider.openForm(form, submit)` adds it to the panel's forms
(one per id: asking again shows the open one, what was typed kept), makes
its connection the one on show, shows the panel WITH the focus
(`show(false)`: the name is typed straight away) and sends `showForm`.
Fields, each with a hint under it: the name (focused, its hint turning
into its problem once typed in or submitted), the schema (fixed, or picked
for a view of a statement), a trigger's table (the schema's base and
system-versioned tables, listed when the form opens), the language (shown
only for more than one: SQL alone today), the template (msm's "Default
(built-in)" first, then the user's of the kind - listed for the form's
first language only, so `templatesFor` offers just msm's in another, and
a change of language goes back to it; the last one used per kind is
picked, kept in `globalState`, `mariadb.objectScripts.lastTemplate`),
and a view's statement, read only. Cancel, Open Editor; Enter submits,
Escape cancels; the tab has a close icon (a `span`: a button cannot hold
another).

**Open Editor** (`submitForm`): the panel calls `submit`; a failure posts
`formFailed` and the form stays, with the error and what was typed; a
success drops the form and the panel goes back to the Actions tab. The
submit checks the name again, and the language and template against the
form's (the template's name becomes a file path), refuses a name the
schema has in the kind's namespace (`takenNameSql` on the UI session;
`CREATE OR REPLACE` would replace it unasked), then reads the user's
template where one is picked, asks
msm for the script and opens it with `SqlEditorBinding.openSqlEditor(uri,
script)`: the connection header, a blank line, then the script, its place
(msm's `IObjectScript`, as is) moved down the header's two lines, the
selection from the cursor to
`selectionEnd`. The editor is unsaved and bound to the connection;
running it redraws the connection's tree like any CREATE.

## The Object Templates view

Below Tasks in the MariaDB Shell container, collapsed at first. A row per
kind, with the Connections view's group icon (`GROUP_ICONS`, the user's
call: without an icon on the parent, VS Code's `align-icon-with-twisty`
draws the templates' icons in the twistie's place, a step too far left),
under it msm's template of each language msm has (`Default`,
"built-in", a lock; context `mariadbObjectTemplate.builtIn`) and then the
user's (`mariadbObjectTemplate.user`). A kind whose templates cannot be
read (no tool) shows why in a row of its own. A click opens a template:
msm's as a read-only `mariadb-object-template:/<kind>/<language>/...`
document (a `TextDocumentContentProvider`), the user's as its file, edited
and saved in place, since the file IS the template. Clone (`$(copy)`
inline, any template) asks for a name (`freeName`: `My <kind>`, `My
<kind> 2`, ...) and opens the copy; Rename… and Delete… (`$(trash)`
inline, a modal confirmation) only on the user's, closing the file's
editors first. Refresh (view title) asks msm again. The store tells the
view when it changes.

## What is left

- JavaScript routines: msm's templates and a second language in the form
  (the user's templates of a second language are not listed yet:
  `templateChoices` reads the first language's only).
- The MSM Projects view's per-kind templates are to move into each
  project's own files, so a team shares them through git (a follow-up).
