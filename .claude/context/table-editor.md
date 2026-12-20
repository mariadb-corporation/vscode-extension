# The table editor

Back to [`../PROJECT_CONTEXT.md`](../PROJECT_CONTEXT.md). The trees and
Object Details are [`object-details.md`](object-details.md), the diagram's
card menu [`modeler.md`](modeler.md), the edit ops
[`modeler-tools.md`](modeler-tools.md).

## What the user asked for

A table editor for a live connection's tables and an MSM project's, with
DBX's layout (github.com/t8y2/dbx, `TableStructureEditor.vue`): a header
with the table's path and comment, then tabs, in VS Code's controls; the
Columns grid in Tabulator. Opened by **Edit Table...** on a table row of
the Connections view and of MSM Projects, and from a diagram's table card
menu, in the lower half of a vertical split of the main editor. The
read-only Object Details view left editing to this editor.

## Where it lives

| File | Role |
| --- | --- |
| `src/tableEditor/tableDraft.ts` | Pure, shared with the page: the draft (`draftOf`; each row's `origin`, its place in the table as read, so a rename is not a drop and an add, and an unnamed index can still be dropped; `dropped` rows), `tableEdits` (draft → ops), `draftProblems`, the column order (`movedColumns`, `moveColumn`, `columnMoveTarget`), the type and key-part text helpers |
| `src/tableEditor/lspEdit.ts` | `LspEdit`: `mariadb-lsp edit` on a script's text (stdin) or a file, the request in a temp file; no edits reads the outline. `mergesAlters` asks `edit --ops` once whether the binary merges a table's ALTERs (`merge_alters`, lsp-server #33), then each ALTER TABLE has `table` and `spec`; `movesColumns` reads `column_moves` from the same kept answer |
| `src/tableEditor/onlineAlter.ts`, `onlineAlterStore.ts` | The Online Alter Table tab's model, pure, shared with the page (msm's camelCase option keys, sizes as `10 GiB` / `unlimited`, `textsOf` / `readTexts` with problems keyed by field and a lock wait from 1 s, `entryKey`, the shared `ONLINE_ALTER_HINTS`, `withGeneral` / `withTable` for the whole setting); `OnlineAlterStore`, a live table's entry in workspace state (`mariadb.onlineAlterTables`, by connection, schema and table; a rename moves it) |
| `src/tableEditor/tableSources.ts` | `LiveTableSource`, `ProjectTableSource` (read, preview, apply), `COMMON_COLLATIONS` |
| `src/tableEditor/tableEditorPanel.ts`, `tableEditorProtocol.ts` | The panel (one per table, `tableEditorKey`) and its messages |
| `webview/src/tableEditor/OnlineAlterTab.tsx` | The Online Alter Table tab: on / off / inherited, the five limits and the NBO lock, each field empty = the inherited value shown as its placeholder |
| `webview/src/tableEditor/TableEditor.tsx`, `ControlGrid.tsx`, `tableEditor.tsx`, `tableEditorStyles.css`, `vite.tableEditor.config.ts` | The page, its own build (`dist/webview/tableEditor.{js,css}`) |

## How it behaves

- **Where it opens**: beside the table editors already open; else below
  the active group (`src/webview/columnBelowActive.ts`, shared with the
  notebook's REST login dialog; `editorLayout.ts`, `belowActive` on
  `vscode.getEditorLayout`): where that group is already in a stack (split
  top and bottom), the group under it, or the group itself if it is the
  lowest; only otherwise `workbench.action.newGroupBelow`, so splits do
  not nest. A group alone is always split: VS Code reports a single
  group as a stack of one (its grid's root is a top and bottom branch).
  View columns count the groups in the grid's order. In an empty
  editor area, the active group. Asking for an open table's editor
  reveals it.
- **Layout (DBX's, without its path bar, for room)**: Table name and
  Comment (the rest of the row); tabs DDL, Columns, Indexes, Foreign
  Keys, Triggers, Online Alter Table drawn as
  the MariaDB Panel's (`.tab` in `styles.css`) but turned over, the bar
  above its content, the tab on show open downwards into it; the bar
  and the tab's content run edge to edge (the page has no side padding,
  its other parts a margin); the tab's
  actions to their right (View Data, live only, through `selectRows`;
  Columns: search, Add Column; each tab's Add; last, on every tab, Refresh
  Structure (an icon; with changes not applied it asks first, in words)
  and a hamburger, both borderless (`button.bare`), the hamburger (`openMenuBelow`): Copy Column Names on Columns, then the rows'
  spacing Compact / Standard / Comfortable, the one picked checked
  (`checked` of `IContextMenuItem`)); under the tab the SQL
  Preview with Copy SQL, Discard Changes, and Apply Changes (Save to
  Project for a project).
- **Text fields are square**, as the other dialogs' are; selects keep
  their rounded corners.
- **The grids** (`ControlGrid`) are Tabulator with cells of controls
  that always show (inputs, checkboxes, selects; a text input with a ▾
  of choices, `comboInput`), as DBX's. New rows `replaceData` the grid;
  the control that had the focus is found again by `data-key` /
  `data-field`, so Tab survives the commit of the input left (refocused
  so, marked `data-refocus`: a combo opens no list). Formatters call the
  page's column specs of the latest render (not the first). A text input
  commits a value once, however often `change` comes.
- **Keys**: Up/Down in a grid's text input move to the same field a row
  up or down, Enter (as in a spreadsheet) a row down (a capture listener
  on the grid; disabled controls skipped; the input left commits first;
  a combo keeps Up/Down, and Enter while its list is open); Down or
  Enter in the last row calls `onAddRow` with the control left (Columns:
  Add Column, but not from a new column whose name is still empty). Down in the Table name goes to the first
  column's name, or adds one. The page asks for a focus with the grid's
  `focus` prop, honoured once `replaceData` built the row (Add Column
  focuses the new name so); `addColumn` sets the draft functionally, as
  the commit of the input just left lands first.
- **Row menus**: every grid (Columns, Indexes, Foreign Keys, Triggers)
  ends in a hamburger column frozen at the right (`rowMenuColumn`;
  `IGridColumn.frozen`, Tabulator's `FrozenColumnsModule`), so it stays
  in view however the grid is scrolled sideways. Columns: Move Up, Move
  Down (a disabled line says when only a newer mariadb-lsp would allow a
  move), Copy Column, then Drop / Remove / Restore (`columnMenu`); the
  other grids: Drop / Remove / Restore (`dropItem`). Their actions work
  on the draft as it is when picked (`changeNow`, a functional
  `setDraft`), not as the menu was built: the click on the hamburger
  blurs an input whose commit lands after the menu opened. A frozen cell is opaque, the row's
  `--row-tint` (hover, selection, dropped) over the editor background,
  and its edge the theme's widget border, not Tabulator's light line.
- **Column moves**: Alt+Up/Down in any control of a Columns row (the
  grid's `onMoveRow`, from its own capture listener `onMoveKey`; the
  input commits first) and Move Up / Move
  Down in the row's menu move the column past the next row the search
  shows (`columnMoveTarget`); `moveColumnBy` sets the draft functionally
  and keeps the focus on the field. A kept column passes another kept
  one (a hidden one included) only where `canMoveColumns` (the page data; `LspEdit.movesColumns`:
  `edit --ops` says `column_moves`, lsp-server #83, read from the one kept `--ops` answer
  `mergesAlters` reads too); new columns move either way. A project's
  table (a stored reference's too) also needs msm's binary to say so,
  since Save runs that one: `movesColumns` in the source's deps,
  `msm.get_project_information`'s `lspEditOps.column_moves`
  (mariadb-shell-plugins #226; an msm
  without `lspEditOps`, or a failed call: no kept moves). A moved
  row's number shows in the warning colour (`grid-moved`).
- **`comboInput`** (the Type): focused, its text is selected and its own
  list opens (on the body, `position: fixed`: a cell cuts off overflow;
  one open at a time); typing narrows it to choices starting so, Up/Down
  move through it putting the choice in the input, Enter or a mouse down
  takes one, the ▾ toggles it.
- **Type and length**: a type taken in the Type field (`typeChanged` in
  `tableDraft.ts`) keeps a length typed with it (`varchar(100)`); a
  changed type gets its default length from `COLUMN_TYPES` (varchar 45,
  char 1, decimal 10,2, ...), one without a default loses it; the same
  type keeps its own. The Length/Values field holds all that goes between the
  parentheses (`10,2`, ENUM's `'a','b'`), with a placeholder saying so
  for such types (`M,D`, `'a','b'`, `fsp`); focused by the user it
  selects its text (`selectOnFocus`). A redraw keeps a selection of a
  whole field whole, so a default a commit just set is selected.
- **Column titles stay on one line**, cut short with an ellipsis, the
  whole title as the tooltip (`titleFormatter`).
- **Row bars are index membership**, DBX's colours: primary amber, unique
  red, index green, fulltext purple, spatial cyan; not "changed". A
  dropped row stays, struck out, with Restore; a new row removed goes.
- **Columns**: #, Column, Type (the
  type without its parentheses, `smallint unsigned`), Length/Values (what
  is in them), Nullable, Primary Key (ticking it clears Nullable; the primary
  key comes from these boxes, not the Indexes tab), Default (presets),
  Comment, Charset, Collation, Extended (Virtual: the generated
  expression and its storage; Auto Increment; Auto Update Time: `ON
  UPDATE CURRENT_TIMESTAMP`). Indexes: name, kind, key parts as text
  (`col(10) DESC, col`; the ▾ adds a column), USING, comment. Foreign
  keys: a grid (DBX has cards), referenced table and columns from the
  schema. Triggers: a grid of name, timing, event; the selected one's
  body in a text area below.
- **Save** works out the edits from the draft (`tableEdits`): rename the
  table first, drop changed / gone foreign keys, triggers, indexes and
  columns, modify changed columns (whole: a member left out takes the
  outline's default), add new columns after the one before them (or
  `first`), then the primary key, indexes, foreign keys, the comment,
  trigger renames and (re)creates. A changed trigger is dropped and
  created. Kept columns that change place (`movedColumns`: all but a
  longest run still in the order read) are modified with `after` the
  kept column before them in the draft, or `first`, taken in the draft's
  order before the adds, so each names a column already placed and
  renamed; a moved column that also changed is one `modify_column`.
  On InnoDB (MariaDB 12.3) a move runs INSTANT; a table that refuses
  that (ROW_FORMAT=COMPRESSED) takes online ALTER's next steps, as msm's
  sandbox tests pin down.
- **The preview** posts the edits 250 ms after the draft settles; the
  extension answers with the migration statements.
- **A live table** is read as its `SHOW CREATE TABLE`, the tables a
  foreign key joins it to (same schema), and its triggers' `SHOW CREATE
  TRIGGER` (in `DELIMITER $$`), which `mariadb-lsp edit` with no edits
  reads into the outline; the schema's columns
  (`information_schema.COLUMNS`) and collations for the pickers. The
  preview and Apply run the same script with the edits: the other tables
  in it make a changed column that their foreign keys use come with the
  DROP / ADD CONSTRAINT MariaDB needs (error 1833). Apply runs `USE` and
  then each statement through `db.execute_sql` on the UI backend
  session, stopping at the first error: the ones before it stay run
  (`PartlyAppliedError`), the table is read again and the page says how
  many ran. msm's `trigger-created` notes are dropped there.
- **A project's table** is msm's snapshot's; Save calls
  `ProjectModelSource.edit` (the diagrams' source, so in the project's
  queue) with the snapshot's `source_hash`. The DDL tab and the preview
  run the binary on the development script
  (`development/<schemaFileName>_next.sql`, from `msm.project.json`),
  reading nothing msm does not; the DDL is the table's range of the file
  (or of the included file its `source` names).
- **A stored reference's table** (the target's `reference: true`, its
  `schema` the referenced one; `tableEditorKey` adds `|ref:<schema>`, so
  it is not the project's own table of that name): read from the
  snapshot's entry of the schema (`referencedSchemaOf`), the keys'
  pickers its tables; no triggers, no Online Alter Table tab (nothing
  deploys a reference). The DDL tab and the preview run the binary on
  the reference file with no schema (it names none); the preview says
  first that a reference keeps no update script
  (`REFERENCE_PREVIEW_NOTE`). Save calls `ProjectModelSource.edit` with
  the schema, `msm.edit_schema`'s `schema`, against the entry's
  `source_hash` (taken as it is: `#against` follows only the project's
  own hashes); an entry with `error` or without a file is refused
  first. A linked project's table opens in that project instead (see
  [`object-details.md`](object-details.md)).
- **A new table** (a project's only, from Add Table... on its Tables
  row): the target's `table` is `""` until the first Save. The source
  reads an empty table with `isNew` (its snapshot is `snapshotOrMake`'s in
  `extension.ts`: msm makes a project's first, as for Add View...), the page starts with the
  focus on the Table name (placeholder "Enter table name…"), and its
  edits are `newTableEdits`: `add_table` with the columns and the primary
  key, then what `tableEdits` adds to a table so made (indexes, foreign
  keys, the comment, triggers). Enter in the Table name or Comment of a
  new table with no column adds its first, `firstColumn`: `id`, `uuid`, NOT
  NULL, `DEFAULT UUID()`, the primary key, its name focused; with columns
  Enter goes to the first's name, as Down does (Down on a table with none
  adds an empty column, as before). The Save's `add_table` names the
  table (`createdTable`), the panel follows it as a rename (its title was
  New Table), which the trees are not told of as one.
- After a Save: a project's goes through `snapshotUpdated`
  (`extension.ts`): the tree first (`refreshProject` drops the snapshot it
  keeps, which Object Details reads a project's table from; the other way
  round Object Details shows the table as it was), then Object Details,
  then the open diagram. A connection's: `refreshServer`, Object Details,
  the diagram. A rename is passed on
  (`changed(target, renamedFrom)` → `ObjectDetailsProvider.renamed`), so
  the view goes on showing the table under its new name.
- The binary is found as the language server is (`mariadb.lsp.path`,
  PATH, the shell's installations), once; none found is looked for again.

## Online Alter Table

msm runs an ALTER TABLE the least disruptive way the server accepts
(INSTANT, NOCOPY, INPLACE and COPY with LOCK=NONE, a Galera NBO,
LOCK=SHARED, LOCK=EXCLUSIVE; mariadb-shell-plugins `msm_plugin/.claude/
context/online-alter.md`). `maxRebuildBytes` bounds both online rebuilds
(INPLACE, COPY). msm refuses a spec that changes the partitioning or names
ALGORITHM/LOCK; the table editor makes neither. The tab sets it per
table, agreed with the msm session:

- **Settings**: `enabled` plus msm's limits (`maxRebuildBytes`,
  `galeraMaxBytes`, `nboLock`, `maxLockedBytes`, `lockWait`,
  `maxRetries`); a key left out takes the inherited value, a size of null
  is no limit. On by default, live tables too (msm's decision). A field
  whose inherited value msm left out shows "default".
  - Project table: `msm.get_online_alter_settings(table)`; inherited = the
    project's general values over msm's `defaults`. Save runs
    msm.edit_schema first, then the table's entry under the name the Save
    leaves (`ProjectTableSource.#keepOnlineAlter`): msm takes the setting
    only as a whole, so `extension.ts` reads it again
    (`changedOnlineAlter`), changes the entry (`withTable`) and sends it all
    with `msm.set_project_settings({onlineAlter})`;
    msm.edit_schema itself carries an entry over a `rename_table` and drops
    it with a `drop_table`. Deployments use it. The SQL preview asks for
    merged ALTERs, as msm.edit_schema does. Each Save's statements are
    appended to the pending update script as they are; a release folds
    them (`fold_migration`, see msm.md's Prepare Release). Nothing in the
    editor changes with it. Where the settings write
    fails after the edits were saved, the Save fails as a
    `PartlyAppliedError` with `changed` set and no `done`: the panel
    follows the rename and reads the table again.
  - Live table: the workspace (`OnlineAlterStore`; user's decision);
    inherited = `msm.get_online_alter_defaults()`. An msm without these
    tools gives the tab `onlineAlterProblem` to show instead, and every
    statement then runs as written. The defaults are asked once per
    source.
- **Live Apply** (`LiveTableSource.apply`): the migration is asked with
  `merge_alters` (one ALTER per table). Each ALTER of this table (by its
  `table`, under its old or new name) with a `spec` goes to
  `msm.online_alter_table` with the entry's options, followed by
  `TaskMonitor.follow(percent: true)`, its full statement as `sql`, the
  Actions tab's first row under the task's (the stages' percent moves the bar;
  Cancel = KILL QUERY); everything else runs in order on the UI session
  as before. NEEDS_EXTERNAL (`applied: false`) stops the Save with the
  reason, the statements before it kept (`PartlyAppliedError`); a
  binary without `merge_alters` gives no `spec`, so all runs as written.
  Dropping and re-adding a foreign key of one name stays two statements
  only in a binary with lsp-server #34; an older one merges them.
- **Live SQL Preview**: the statements show as written; where Apply runs
  one online, the preview says `online` and an OAT badge beside the
  statement count carries `ONLINE_ALTER_HINT` (msm runs it through the
  steps and leaves the table as it is where none can) as its hint: a
  the page's tooltip (`data-tooltip`, `Tooltips` in dialogParts.tsx,
  mounted by tableEditor.tsx; styles in tooltip.css), with
  `data-tooltip-click` so a click shows it at once and the next hides
  it - a `title` never came up there. `Tooltips` places it below or above
  its element inside the window (`placeBelowOrAbove`). A first version
  had its own `WithHint` component; review folded it into `Tooltips`.
  `#runsOnline` is the one rule for the preview and Apply; the preview
  request carries the tab's entry while it is changed and valid, so an
  unsaved "Off" already shows the statements as written.
- Changing settings alone is a Save of its own (badge "Online ALTER
  settings"), which refreshes no tree or diagram.

## Not done yet

- DBX's Copy Fields from Another Table, Paste fields, Insert Preset
  Fields, the column settings gear, the table's engine / charset /
  collation, an ENUM values popover, a multi-select column picker for
  indexes, the DDL tab being editable.
- Dragging a column's row (Tabulator's `movableRows`); moves are the
  row menu and Alt+Up/Down only.
- Apply asks nothing first (DBX asks for production connections only).
- A live Apply is not on the Actions tab; it is logged.
- An AUTO_INCREMENT column that only becomes a key in the same Save fails
  (MODIFY runs before `set_primary_key`).
- Object Details follows a rename made here only; a table renamed on a
  diagram or in the script leaves it on the old name.
- The tab bar's CSS is a copy of the MariaDB Panel's `.tab` rules in
  `styles.css`, turned over (the page does not load that sheet), and
  `button.bare` repeats its `.toolbarIcon`: a change to one is made in
  both, until they share a stylesheet.

## Checked

- `tableDraft` unit tests; the page around the grids
  (`webview/test/TableEditor.test.tsx`; Tabulator never builds in jsdom).
- `LiveTableSource` against the real binary with canned query answers
  (sakila's actor and film_actor, a trigger): the ALTERs, the foreign
  key dropped and added back around a column change, no edit for
  unchanged columns. `ProjectTableSource`'s DDL and preview on a real
  project's script.
- The page rendered in headless Chrome with a dark theme's variables.
- Online ALTER: `src/test/tableEditor/onlineAlter.test.ts`,
  `tableSources.test.ts` (fake binary and msm), the tab in
  `webview/test/TableEditor.test.tsx`.
- The grid's controls alone (`webview/test/ControlGrid.test.tsx`: the
  combo's list and keys, select on focus, one commit per value). The
  row keys (Up/Down/Enter, a new row) and the focus requests need the
  built grid: no unit test, tried in VS Code only.
- Online ALTER end to end, opt-in: `src/test/tableEditor/
  onlineAlter.e2e.test.ts` runs a live table's preview and Saves on a
  sandbox through the real MCP server and mariadb-lsp (INPLACE for an
  added column plus index, COPY for a type change, NEEDS_EXTERNAL with
  the table unchanged, off, a rename), and each task's stages: skipped
  up to the step that applied it, that one completed (a shell with
  mariadb-shell #130). `MARIADB_SHELL_E2E=<mariadb-shell>
  MARIADB_LSP=<mariadb-lsp> npx vitest run onlineAlter.e2e`, `mariadbd`
  on the PATH, the plugins from `MARIADB_SHELL_PLUGINS` or the checkout
  next to this repository. The project side (settings tools,
  msm.edit_schema moving an entry) has no end-to-end test.
- Column moves: `tableDraft.test.ts` replays `tableEdits`' column edits
  on the names for random reorderings (adds, renames, drops) and checks
  the draft's order with as few moves as `movedColumns`; opt-in against
  a real binary, `MARIADB_LSP=<mariadb-lsp with column_moves> npx vitest
  run columnMoves.e2e`, on a table made by one CREATE TABLE and on one
  whose columns later ALTER TABLEs add (`ADD COLUMN (d, e)` too): the
  outline's order, one placed MODIFY per moved column, the foreign key
  on a moved or renamed column kept (it is kept only because a kept
  column's `type` goes back as the outline wrote it). Renames go through
  `renameColumn`, so indexes follow.
  The row keys and menus need the built grid: no unit test; rendered
  headless (see [`testing-and-debugging.md`](testing-and-debugging.md))
  and tried in VS Code.
- A stored reference's table: `tableSources.test.ts` (the entry read,
  the hash, the refusals), `modelSources.test.ts` (the queue), the
  `schema` argument in `msmApi.test.ts`.
- **Not yet tried in a running VS Code**: a project's Save through msm,
  the Online Alter Table tab itself, a stored reference's Save.
