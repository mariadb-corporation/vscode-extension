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
- One MCP function for every mode (user decision): `msm.compare_schema`
  takes `expected`, `actual`, `connection_id`, `schema`,
  `schema_project_path`, `objects`. `added` = only on the actual side,
  `dropped` = only on the expected side. Typed in `src/mcp/msmApi.ts`
  (`compareSchema`), the report's shape in `src/modeler/modelFormat.ts`
  (`IDiffReport`, `DIFF_KINDS`: tables, views, procedures, functions,
  triggers, events, sequences).
- Server sides connect on the `Diagram` session (`DIAGRAM_SESSION`), the
  one diagrams are read on.

## Only on request (user decision)

- A compare reads `SHOW CREATE` for every object, so it never runs by
  itself: not on opening or reopening a diagram, not on tree expand, no
  diff badge in any tree. The toolbar's **Diff** button (toggle) and the
  bar's Refresh / Compare With start one.
- Workspace state keeps only *which* comparison a source used last
  (`comparisonKey(sourceKey)` = `mariadb.modeler.diff:<key>`), never a
  "diff on" state.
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

## Protocol

`requestDiff { pick? }` and `clearDiff` from the page;
`diff { diff?, busy?, error? }` to it. The page re-applies the diff to
the figure set only when its JSON changed, and a reload's new figure set
gets it again.

## Tests

- Unit: `src/test/modeler/schemaDiff.test.ts`, the diff parts of
  `modelerPanel.test.ts`, `webview/test/modeler/diffMarks.test.tsx`.
- UI (`11-msm-diagrams`, Diff): previous release against development with
  no server; a hand-made `ALTER TABLE` on the deployed schema shown on the
  Connections view's diagram. The latter needs the sandbox and skips
  unless `UI_TEST_SANDBOX` is set ([ui-tests.md](ui-tests.md)).
