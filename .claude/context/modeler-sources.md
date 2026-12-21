# Where the diagrams come from

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md); the viewer as a
whole is [modeler.md](modeler.md).


- **MSM Section 160, the `msm_metadata` VIEW** (`name`, `format`,
  `document`; msm's older name for it is `msm_schema_diagrams`, which
  released version files of older projects, and a development script until
  msm writes its Section 160 again, still create, so a live schema is read
  by either, `msm_metadata` where it has both (a sandbox can, for a while):
  `DIAGRAMS_VIEWS`, `diagramsViewOf`; keep the fallback, old releases are
  never rewritten), which msm writes (mariadb-shell-plugins
  `msm_plugin/lib/diagrams.py` is the format; its PROJECT_CONTEXT "Schema
  diagrams (Section 160)" the rules): one row `schema_definition` in
  `msm-schema/1`, the snapshot of the objects the CREATE statements define
  in the language server's outline shape (snake_case: a table's `columns`
  with `nullable`, `indexes` with `kind`, `foreign_keys` with
  `references: {table, columns}`, `many`, `mandatory`,
  `referenced_mandatory`; `views` with their declared `columns`;
  `routines` with `parameters` and `returns`; `source_hash`), and one row
  per EER diagram in `msm-diagram/1` (layers, figures, connections,
  Workbench's camelCase keys). `assembleSchemaModel`
  (`src/modeler/modelFormat.ts`) puts them together into the viewer's
  `ISchemaModel` (`tables`, `views`, `routines`, `sourceHash`).
  **Two formats of the objects row** (msm's schema-catalog plan): msm's
  mcp answers (`get_schema_diagrams`, `edit_schema`, ...) keep
  `msm-schema/1`, built from the project file
  `development/schema_definition.json` once msm moves the snapshot out of
  Section 160; a server's view (`ConnectionModelSource`) then has
  `msm-catalog/1` as its first row instead (`CATALOG_FORMAT`: the same
  objects plus `rest` / `rest_outline`, without `range` /
  `selection_range` / `source`, `files`, `notes`). `assembleSchemaModel`
  takes either only with `catalog` set, which `ConnectionModelSource`
  alone passes (msm's answers for a project never fall back), and
  `msm-schema/1` where both are there;
  the modeler reads neither's ranges. `schemaDefinitionOf` stays
  `msm-schema/1` only: its callers (the projects tree, schema objects,
  `ProjectModelSource`) read msm's answers and send `source_hash` back as
  an edit base, which a deployed server's catalog never is. `listDiagramsSql`'s
  `LIKE '%diagram%'` excludes both. A diagram
  is named by its row, other formats are skipped (a deployed server's
  `msm-deployment/1` fingerprint row, say; a new format must not contain
  "diagram", or the tree lists it), a figure without `left`
  / `top` (not placed by `msm.edit_schema_diagram`'s `layout` yet) sits at the
  corner. The `mwb-*` formats never shipped and are gone: no
  compatibility. The MRS metadata schema's project in the mariadb-shell
  repo (`mysqlshdk/libs/mrs/db_schema/mariadb_rest_service.msm.project`,
  section `development/sections/160_schema_diagrams.sql`, made from its
  Workbench model with msm's import, mariadb-shell #125) is the test
  project: two diagrams, MRS (30 tables, 36 connections, 8 layers) and
  MRS Status, tables only. Releases do not carry `development/`, so the
  deployed metadata schema has no such VIEW.
- **Where a viewer reads from and writes to** is its `IModelSource`
  (`src/modeler/modelSources.ts`): `ConnectionModelSource`, a live
  schema's VIEW on the Diagram session, read only (msm writes the VIEW);
  `ProjectModelSource`, an MSM project through the msm tools (below). A
  panel is one per source (`key`), titled "diagram (schema)".
- **The Connections view.** Expanding a schema looks for the view
  (`hasDiagramsSql`: one `information_schema.TABLES` lookup of both names,
  on the UI Backend session; a failure just means no folder) and, where it is there,
  puts a **Diagrams** folder first, before the object groups
  (`IDiagramsNode`, `mariadbDiagrams`). Expanding it lists
  `SELECT name ... WHERE format LIKE '%diagram%'` (`IDiagramNode`,
  `mariadbDiagram`). A diagram opens by its inline button, its menu, or a
  double-click (`DoubleClick`, `src/tree/doubleClick.ts`: the row's
  command reports every click; the second on the same row within 500 ms
  opens).
- **The Diagram session.** Listing a schema's diagrams and reading them
  run on a session of their own, "Diagram" (`DiagramService`,
  `src/modeler/diagramService.ts`), and each is one row in the
  connection's Actions: the spinner while it runs, then what it read or
  its error, "Diagram" in the Conn column (the user's wish: "log the
  queries in the Action tab, as Diagram"). Each first looks up which name
  the schema's view has (`#viewOf`, `hasDiagramsSql`), then lists or reads
  that view (`listDiagramsSql` / `readDiagramsSql` take the view's name),
  both statements under the row; a schema with neither view is an error.
  The name is looked up on every read, never cached or carried on the
  tree's node: an upgrade deployment drops the old VIEW at any time.
  `readDiagrams` returns `{ view, rows }`, so the viewer's source label
  names the view read.
- **The viewer** is one panel per source
  (`ModelerPanel.show(extensionUri, source, diagram, host)`), titled
  "diagram (schema)" (escaped in the page's `<title>` by
  `buildWebviewHtml`: a diagram's name is the database's). It reads the
  model when its page is ready and opens on the diagram asked for
  (`load.diagram`, with `editable` and the `target` it is restored from);
  opening another diagram of that schema reuses it (`showDiagram`), and
  the viewer's own Diagram list retitles it (`diagramShown`). A spinner
  shows in the middle of the canvas where loading takes longer than 0.3 s.
- **An MSM project's diagrams** open from the MSM Projects view (a
  **Diagrams** folder first under each project, listed with
  `msm.get_schema_diagrams` without arguments (the summary), a row per
  diagram with its figure count,
  opened by its inline button, its menu or a double-click through
  `ProjectNavigation`, as the other rows (see object-details.md)) and from the Explorer's MariaDB Schema
  Management submenu on a `*.msm.project` folder: **Open Schema
  Diagram...** (`mariadb.msm.openSchemaDiagram`, also on a project row and
  the palette, where it asks for the folder) quick-picks where the project
  has several. `ProjectModelSource` reads with `msm.get_schema_diagrams`
  and `all_rows: true` (every row; without it msm answers the summary;
  pictures elided to `image_size`), asks `msm.get_schema_diagram_image`
  for each picture an image figure shows, saves with
  `msm.edit_schema_diagram`'s `set` (the name is the document's: msm
  refuses a `diagram` with it) and edits the schema with `msm.edit_schema`.
  Every diagram write is one `msm.edit_schema_diagram(action, ...)`
  (`create`, `layout`, `set`, `rename`, `remove`; mariadb-shell-plugins
  #141; an argument of another action is refused), answering `files`;
  every call is an action of the Actions tab under General Actions
  (`ActionGroup`, the call as its row shows it, a document by its name;
  an `msm.edit_schema` row is titled by its edits, `editTitle` in
  `editTitles.ts`: the first two in words, as "Added the column email to
  orders", then "and N more changes", falling back to "Edited the schema
  of `<schema>`" for an op it has no words for)
  but reading the diagrams and the auto-store's saves, which flooded it
  (the user: "do not log those on the Action tab"; `#quietCall`: a
  failure goes to the log, the viewer showing it as before), and they run
  one at a time per project (msm reads and writes the
  project's files, the connector does not serialize). One source per
  project (`projectSources` in `extension.ts`).
- **Auto Layout** (a project's diagram only: a live schema's is not
  saved): msm lays the diagram out again, `msm.edit_schema_diagram`'s
  `layout` with
  `keep_placed: false` (every table, view, sequence and group figure; ones
  on a layer, notes and images keep their place; foreign keys not drawn get
  a connection). From the diagram row's menu in the MSM Projects view
  (**Auto Layout Schema Diagram...**, `MSM_DIAGRAM_COMMANDS.layout`, after
  Rename) and the toolbar's hamburger (**Auto Layout...**, shown where the
  model is `editable`; the page posts `layoutDiagram`). Both go through
  `layOutDiagram` in `modelerPanel.ts`: a modal first, as the places it
  replaces cannot be restored (no undo: the panel reads the model again),
  then `ProjectModelSource.layoutDiagram` (saves what waits, then the msm
  call, an action of its own: "N figures placed, M connections added"),
  then `ModelerPanel.reload`. The UI test lays it out both ways (the end of
  `11-msm-diagrams`).
- **The auto-store (the user's decision: "auto-store to a temporary
  location after each major change, so when VS Code is closed and
  re-opened, the edited diagrams can be restored").** After every history
  change (the canvas's `onHistory`: a move, resize, raise, menu command,
  rename, undo) the viewer posts `diagramChanged` for each diagram whose
  saved document (`diagramDocument`: no pictures, the notations) differs
  from what it sent last. The source writes a draft at once
  (`DiagramDrafts`, `globalStorage/diagramDrafts/<hash(project)>-<hash(diagram)>.json`,
  written to a temp file and renamed, with the hash of the project's
  diagram it was made from, `diagramHash`: canonical JSON without pictures
  and notations), then saves to the project once changes settle
  (`SAVE_DELAY_MS`, 1 s) and drops the draft; a failed save keeps it. The
  status line says Changed / Saving… / Saved / Not saved: why
  (`saveState`). A panel closed saves what waits (`flush`). Reading a
  project takes its drafts up: kept and saved where the project's diagram
  is still the one they were made from, else a modal asks (Keep My
  Changes / Use the Project's); a draft of a diagram the project no longer
  has is dropped. A `WebviewPanelSerializer` (activation event
  `onWebviewPanel:mariadb.modelViewer`) restores open viewers after a
  restart from the `target` the page keeps in its state (kept current as
  the diagram shown changes); a connection's viewer reads its schema
  again.
