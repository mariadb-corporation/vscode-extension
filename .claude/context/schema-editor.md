# The schema editor

Creates a schema on a connection, or changes one that is there: its
default character set, collation and comment - never its name, which
MariaDB cannot change. Modelled on the table editor
([table-editor.md](table-editor.md)): the fields, and under them the SQL
Preview of what Apply runs.

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md).

| File | Purpose |
| --- | --- |
| `src/schemaEditor/schemaFields.ts` | Pure, shared with the page: `ISchemaFields`, `ISchemaEditorTarget` (a new schema where `schema` is left out), `ISchemaEditorData`, `schemaStatements` (the CREATE SCHEMA, or the ALTER SCHEMA of what changed), `schemaProblems`, `scriptOf`, `charsetsOf` / `collationsOf`, `schemaEditorKey`. |
| `src/schemaEditor/schemaReader.ts` | `readSchema` over a query: the schema's row of `information_schema.SCHEMATA`, the collations, the server's defaults. |
| `src/schemaEditor/schemaEditorPanel.ts`, `schemaEditorProtocol.ts` | `SchemaEditorPanel` (on `DialogPanel`), one per schema and one per connection for a new schema, and its messages: `load`, `loadFailed`, `applyFailed`, `busy`; `ready`, `apply`, `cancel`. |
| `webview/src/schemaEditor/SchemaEditor.tsx`, `schemaEditor.tsx`, `schemaEditorStyles.css`, `vite.schemaEditor.config.ts` | The page, its own build (`dist/webview/schemaEditor.{js,css}`), drawn with the table editor's stylesheet plus a few rules of its own. |

## Where it opens from

- **Add Schema…** (`mariadb.addSchema`): a connection's context menu in
  the Connections view (`5_schemas@0`, above Show / Hide System Schemas),
  and the `+` at the right of the filter in the Schemas heading of the
  Overview's Database Instance page (disabled until the server is
  reached).
- **Edit Schema…** (`mariadb.editSchema`): a schema row's hover icon
  (`inline@0`, `$(edit)`) and context menu (`0_current@2`) in the
  Connections view, and a hover button over the right end of a schema's
  entry on the Database Instance page (`.schema-entry-action`, shown only
  while the pointer is on the entry or the button has the focus; a click
  on it does not open the schema's tab).
- Both go through `editSchema(uri, schema?)` in `extension.ts`; the page
  sends `editSchema` (with or without `schema`) to its controller, which
  calls `IInstanceCatalog.editSchema`.
- It opens beside the schema editors already open, else in the group
  below the active one (`columnBelowActive`), as the table editor does.
  Asking for an open one reveals it.

## How it behaves

- **Fields**: Schema Name (a new schema starts with the focus in it;
  disabled for a schema that is there, with "MariaDB cannot rename a
  schema." under it, the focus then on Character Set), Character Set,
  Collation, Comment. A new schema's character set can be left to the
  server (`Server default (<character_set_server>)`), its collation then
  too (disabled); a schema that is there always has one. Picking another
  character set drops the collation picked: "Default of the character
  set" names none, so the server decides (MariaDB's
  `character_set_collations` may make that another than `IS_DEFAULT`
  says). **Comment is shown only where the server keeps one**: where
  `SCHEMATA` has a `SCHEMA_COMMENT` column (MariaDB from 10.5; not
  MySQL), told from the row read - `information_schema`'s own for a new
  schema.
- **The collations** come from
  `information_schema.COLLATION_CHARACTER_SET_APPLICABILITY`, by
  `FULL_COLLATION_NAME` where the server has it: MariaDB's collations
  that go with several character sets (`uca1400_ai_ci`) have no
  character set in `COLLATIONS`, and a schema takes the full name
  (`utf8mb4_uca1400_ai_ci`).
- **The SQL Preview is worked out in the page**, from the same
  `schemaStatements` the panel runs on Apply - the panel works them out
  again from the fields sent and what it read, never from SQL the page
  sent. Its header is the table editor's: the toggle, a badge (`No name
  yet` / `No changes` / `Not ready` / `1 statement`), Copy SQL, Cancel and
  Apply. An ALTER names the character set whenever it or the collation
  changed, the collation only where one was picked.
- **Apply** runs on the connection's UI Backend session through
  `executeSql`, as the table editor's, so it is not an Actions row; a
  failure stays in the editor (`applyFailed`), a success closes it
  (`runBusy`). Enter in a text field applies, Escape cancels. **The
  first field is focused again when the webview itself gets the focus
  while nothing in it has it**: VS Code focuses a new panel's frame after
  the page loaded, and the focus set on load was then lost (the UI test
  found it). An empty
  name is called a problem only once the name was typed in.
- **After an Apply** (`applied`, handed the script that ran): the
  connection's row is redrawn (`tree.refreshConnection`), the language
  server reads again only the schema the script changed
  (`refreshCatalog(uri, { sql })`), Object Details is refreshed, and
  `schemasChanged` fires for the connection: the Database Instance pages
  of it get `schemasChanged` and list their schemas again, the filter
  kept. **A run that changed the catalog fires it too** (the one
  `onDidRunScript` listener that redraws the tree), and so does
  `refreshServer` (Load Dump, MSM deploy, the table editor), so a
  `CREATE` / `DROP DATABASE` from an editor or Drop Schema shows on the
  page without a new read.
- The host reads and runs on the connection's UI session through
  `uiSql(uri)` in `extension.ts`, which the table editor's live source
  uses too.

## Tests

`src/test/schemaEditor/` (the statements and problems, the reader over a
fake server, the panel), `webview/test/SchemaEditor.test.tsx` (the page),
and the Schemas section's in `src/test/overview/instance.test.ts` and
`webview/test/OverviewSubPages.test.tsx`. The UI test is
`ui-test/tests/12-schema-editor.test.ts`, in the `core` suite (see
[ui-tests.md](ui-tests.md)).
