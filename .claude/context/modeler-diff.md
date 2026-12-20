# The diagram viewer's diff view

Back to [the index](../PROJECT_CONTEXT.md). The rest of the viewer:
[modeler.md](modeler.md).

A diagram's schema compared with another side of it through
`msm.compare_schema`, the differences painted over the cards and
connections without changing the diagram.

## What is compared with what

- **A live schema's diagram** (Connections view, the server's msm view):
  `expected: "deployed"` (the catalog its deployment left, which the
  diagram draws) against `actual: "live"` - shows changes made by hand on
  the server. Nothing is asked.
- **A project's diagram**, picked in `diffPicker.ts`'s quick pick:
  - a release against development (`expected: <x.y.z>|"previous"`,
    `actual: "development"`); the diagram draws development. Previous
    Release is offered while there is a release, Another Release... while
    there are two (msm lists releases unordered: `newestFirst`).
  - development against a schema on a stored connection
    (`expected: "development"`, `actual: "live"`); the schema name is
    asked, defaulting to the project's.
  - The last comparison is offered first.
- **A schema the project references** (MSM Projects view only, below):
  development against a server's schema, with `reference: <name of
  schemaDependencies>`: a stored reference's file, or a linked project's
  development (its substitutions at their defaults). msm allows no other
  sides with it; a stored reference is compared on its tables, views and
  sequences only, and warns naming `msm.import_schema_reference` where it
  differs. The answer carries `reference: {name, origin, project?}`, no
  `snapshot_current`. Refused: a schema not in `schemaDependencies`, a
  stored reference with no file yet.
- One MCP function for every mode (user decision): `msm.compare_schema`
  takes `expected`, `actual`, `connection_id`, `schema`,
  `schema_project_path`, `objects`, `reference`. `added` = only on the actual side,
  `dropped` = only on the expected side. Typed in `src/mcp/msmApi.ts`
  (`compareSchema`), the report's shape in `src/modeler/modelFormat.ts`
  (`IDiffReport`, `DIFF_KINDS`: tables, views, procedures, functions,
  triggers, events, sequences).
- Server sides connect on the `Diagram` session (`DIAGRAM_SESSION`), the
  one diagrams are read on.

## Only on request (user decision)

- A compare reads `SHOW CREATE` for every object, so it never runs by
  itself: not on opening or reopening a diagram, not on tree expand. The
  toolbar's **Diff** button (toggle), the bar's Refresh / Compare With,
  the MSM Projects view's Compare With... and a deploy's **Open Drift
  View** start one. That last is `ModelerPanel.compareDeployment(source)`
  on a live schema's panel: compared once the page has the model
  (`#toCompare`, as `#toReveal` / `#toPlace`); a panel up since before
  the deploy is loaded again first, as the deploy rewrote the server's
  diagrams. An older deployment's schema with only an `msm-schema/1` row
  has msm refuse `expected: "deployed"`; the bar shows that error. Tree marks show only
  a diff the user asked for; no tree compares on its own.
- Workspace state keeps only *which* comparison a source used last
  (`comparisonKey(sourceKey)` = `mariadb.modeler.diff:<key>`), never a
  "diff on" state. The tree's compare of the project's own schema shares
  the key with its diagrams; a referenced schema's is
  `<key>:ref:<schema lower>` (`treeComparisonKey`).
- While a diff is shown, an edit made in the viewer re-compares **only
  the objects it touched** (`editedObjects`: a rename under both names, a
  routine of no stated kind under both procedures and functions, a table
  bringing its triggers along in what is cleared; `move_figures` touches
  nothing). The partial report is merged into the shown one
  (`mergeDiffReports`, names compared case-insensitively). An edit that
  names no object falls back to the whole schema.
- Concurrency in `modelerPanel.ts`: `#diffRun` drops an older answer; a
  partial compare under way is superseded by one carrying the union of
  its objects; a whole compare under way makes the next one whole too.
- A change from outside the viewer (source hash moved) marks the shown
  diff **stale**; the bar says so and waits for Refresh.
- A project whose snapshot is older than its development script
  (`snapshot_current: false`) gets a warning offering Update the Snapshot
  and Compare Again (`msm.update_schema_definition`).

## How it is painted (`webview/src/modeler/diffMarks.ts`)

- What one object, and its table parts, are marked with is in
  `src/modeler/objectDiffMarks.ts` (`objectMark`, `tableTitleMark`,
  `badgeOf`, `ownOnly` / `otherOnly`, `objectDiffMark`), shared by the
  cards and the MSM Projects view's rows; `diffMarks.ts` builds the cards'
  sections, ghost rows and the Diff bar's summary on it.

- `diagramSide` says which side the diagram draws (`expected` for
  deployment/server, `actual` for release). What only the diagram's side
  has is already on it and gets marked: **dropped** (red, "Missing on the
  server") where the diagram is what should be, **added** (green, "Not in
  release x") where it is what is. What only the other side has becomes a
  **ghost row** under the card's section, or a line in the Diff bar when
  no figure on the diagram shows it.
- Changed rows are tinted (warning colour) with a tooltip of the member
  differences; a card title carries a badge; reordered columns get a
  "reordered" section note. Colours come from VS Code theme variables
  (`webview/src/canvas/theme.ts`, `diff*`).
- Foreign keys that differ: a warning triangle beside the connection's
  middle handle (`foreignKeyMark`, a texture per colour in
  `EerFigureSet.ts`).
- `uncertain` entries (texts the server may only have rewritten: a view's
  SELECT, expressions, defaults, partitioning; reasons from mariadb-lsp)
  are marked apart in the info colour and never counted.
- Tooltips are a generic canvas feature: a figure set's `tooltipAt(probe)`
  and the canvas's `onTooltip`, drawn by `ModelViewer.tsx`.
- **The Diff bar** (`DiffBar.tsx`) sits below the canvas, above the
  status line: the count and what it is against, what is not on this
  diagram, a legend, Refresh, Compare With, Hide. Hiding sends
  `clearDiff`; the panel forgets the report. Compare With is shown only
  for a project's diagram (the `diff` message's `choice`): a live
  schema's diagram has nothing to pick, its deployment being the one
  thing it is compared with, and the button there only ran Refresh again
  (user decision 2026-12-05).

## In the MSM Projects view (`src/msm/projectDiffs.ts`, `src/msm/schemaCompare.ts`)

- **Compare With...** (menu of the project's schema row and of each
  referenced schema's row): the project's own schema through
  `pickComparison` as its diagrams (a release or a server); a referenced
  one with a server only (no releases offered, `reference` set on the
  `server` comparison). On the `Diagram` session, in a notification's
  progress. The message says how many objects differ (or none), with
  msm's warnings and the old-snapshot note; for a stored reference that
  differs it offers **Refresh Stored Reference...**. **Clear Diff** (on a
  row compared) drops it. A compare's answer is dropped where the schema
  was compared again or cleared while it ran (`#nextRun`).
- **The project's row** says a diff is on: `ProjectDiffs.summaryOf`
  appends `diff with <against>` (or `diff`, only references compared;
  `(old)` once stale) to its description, each schema's result to its
  tooltip, and makes its context value `mariadbMsmProject.diffed`. It
  offers Compare With... (its own schema; inline until a diff is on) and
  Clear Diff (inline and menu, `ProjectDiffs.clearProject`: all its
  schemas', and every comparison of them under way is dropped, a schema
  not yet diffed too). Every `viewItem == mariadbMsmProject` clause in package.json
  takes `(\.diffed)?`, and `extensionRowsOf` lists both values.
- **Files carry git's marks only in a git repository** (`msm/gitMarks.ts`,
  user decision 2026-12-20): a file row's `resourceUri` is the plain file
  URI where the setting `mariadb.msm.showGitDecorations` (default on,
  read through `showGitDecorations()` in `connections/settings.ts`) is on
  and the git extension's `getRepository` finds a repository holding it;
  otherwise it carries the query `mariadb-msm-file` (`FILE_ROW_QUERY`),
  so the theme's icon still goes by its name but git's and the problems'
  decorations, keyed by the file's own URI (query included, in VS Code
  and in Theia alike), miss it. The repository check is what keeps the
  problems' marks off projects outside git. `GitMarks` caches the
  setting, activates and follows `vscode.git` (enablement, repositories
  opened and closed) only once the setting is on, and fires a redraw of
  the whole view only while it is on: `redraw()` also re-lists the
  Overview's projects. A repository git has not opened (a project
  outside the workspace) counts as none: none is opened for it. The
  click opens the plain file URI.
- `ProjectDiffs` keeps one diff per project and schema (own under `""`,
  a referenced one under its lower-cased name) as an `IDiagramDiff`, and
  is a `FileDecorationProvider` of the `mariadb-msm-diff` scheme: schema
  and folder rows of the own and referenced schemas carry
  `diffUriOf({projectPath, reference?, objectType?})` as `resourceUri`;
  the folder gets the count of its kind's objects that differ, naming
  those only the other side has (they have no row); the schema row the
  count, or ✓ where nothing differs.
- **Object rows carry no `resourceUri`** (user decision 2026-12-16): VS
  Code makes a drag of rows with one a drag of resources, whatever the
  controller puts in it, and the editor area's drop overlay then takes a
  drop onto a diagram; the API has no per-row switch for dragging. They
  are marked by `ProjectDiffs.objectMark` (through the tree host's
  `objectMark`) instead: git's letter as the row's description, a codicon
  in git's colour as its icon in place of the kind's (`diff-modified` M
  changed, `diff-removed` D / `diff-added` A only on the side shown,
  `question` ? uncertain, by `objectDiffMark`), what differs in the
  tooltip (`badgeOf`, after the object's comment). The kinds' SVG icons
  cannot be tinted. So an object row's name and letter stay uncoloured
  while its schema's and folder's are: only a `resourceUri`'s decoration
  colours a label (`TreeItemLabel` has highlights, not colours). Asked
  again and kept so on 2026-12-19: dragging onto a diagram wins over the
  colour.
- A project diagram's compare is put there too (`IDiffHost.shown`), so
  the tree shows what the diagram's Diff bar shows; and the other way
  round: `ProjectDiffs.onDidChange` calls `ModelerPanel.diffsChanged
  (projectSourceKey)`, whose panel takes the tree's own-schema diff where
  its report is another object than the one shown (`#adoptKept`; a diff
  only marked stale there is not taken: an edit's partial re-compare
  follows; nor one the diagram hid, `#hiddenReport`) and posts the `diff` message with `referenced`
  (`IDiffHost.kept` → `ofProject`). The panel's own `shown` is skipped
  there (`#diffSharing`): its compare posts the diff itself, and shares
  a stale diff as stale. An edit's partial re-compare is dropped where
  the diff shown was replaced meanwhile by one against another
  comparison: its objects' findings alone are no diff of the schema.
- **Referenced figures on a diagram** are marked by their schema's diff
  from the tree (`figureDiff` in `diffMarks.ts`: `otherSchemaOf` picks
  it, the own diff for the project's figures), and a line by the diff of
  the schema whose table owns its foreign key (its start figure). They
  are marked whether the own diff is shown or not; the Diff bar is the
  own schema's only. Hide hides the own diff: the referenced marks stay
  until Clear Diff on the row. A compared schema's
  row gets `.diffed` appended to its `contextValue` (menus match
  `(\.diffed)?`); the tree redraws on `onDidChange`.
- **Stale:** each diff keeps what it was made against (`IDiffBasis`,
  read by the extension's `basisOf` once it is set): the project to watch
  and a hash - the own snapshot's `source_hash`, a stored reference's
  entry's, or for a linked schema the linked project's own snapshot's,
  watched at the linked project's folder. Every project read again goes
  through `refreshProject` (an edit in VS Code, a table editor save, an
  import, a change outside VS Code the watchers see), whose
  `onDidChangeProject` calls `projectChanged`: a diff whose watched
  project that is gets marked stale (said in the tooltips) where the hash
  moved, so a change of diagrams alone marks none, and one replaced or
  cleared meanwhile is left alone. A project's own change checks its
  diffs too: a reference linked elsewhere (the watched folder moved) or
  gone, and a snapshot made or dropped (no hash), mark them stale. A
  diagram's partial re-compare after its edit puts a fresh one. A linked
  project not in the MSM Projects view has no watcher: its changes go
  unnoticed. A project moved takes its diffs along, and the diffs
  watching it (its own or a linking project's, even where it has none)
  watch it where it is now. The own schema's hash is the one msm's
  compare reports (`IDiffReport.source_hash`, mariadb-shell-plugins #206:
  the snapshot compared), watched as soon as the diff is set. A
  referenced schema's reported hash (a stored reference's file, a linked
  project's development) is not the hash `basisOf` reads back, so its
  diff keeps `basisOf`'s hash and folder. From an msm before #206 the own
  schema's hash too is read after the compare from the view's cached
  snapshot, and a change landing in between can be missed or counted. Nothing persists: a
  restart drops them.

## Protocol

`requestDiff { pick? }` and `clearDiff` from the page;
`diff { diff?, busy?, error?, choice?, referenced? }` to it (`referenced`
by lower-cased schema name). The page re-applies the diff to
the figure set only when its JSON changed, and a reload's new figure set
gets it again.

## Tests

- Unit: `src/test/modeler/schemaDiff.test.ts`, the diff parts of
  `modelerPanel.test.ts`, `webview/test/modeler/diffMarks.test.tsx`,
  `src/test/msm/projectDiffs.test.ts`, `src/test/msm/schemaCompare.test.ts`.
- UI (`11-msm-diagrams`, Diff): previous release against development with
  no server; a hand-made `ALTER TABLE` on the deployed schema shown on the
  Connections view's diagram. The latter needs the sandbox and skips
  unless `UI_TEST_SANDBOX` is set ([ui-tests.md](ui-tests.md)).
