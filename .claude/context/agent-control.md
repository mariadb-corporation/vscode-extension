# Agents changing MSM projects

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md); the rest of MariaDB
Schema Management is in [msm.md](msm.md).

**The user's decision:** a coding agent (Claude Code, Copilot,
mariadb-shell-agent) controls MSM projects through the `msm.*` MCP tools
it already has, and never through this extension's UI. Asked to "move
this figure left", "put these two tables on a new layer" or "change this
column's type", the agent changes the project's files through msm, and
the extension follows them on disk. The user ruled out two other routes:
an MCP server hosted by this extension (ai-plugins already adds many tools)
and VS Code language model tools (they reach Copilot only).

The agent's MCP server is a shell process of its own, started by the
ai-plugins dev plugin, so two processes write the same project: that one
and this extension's `--gui` server.

An agent reaches a project only where both of these allow it:
- **The project's MCP access** (`mcp_access`, set in Edit MSM Project).
  Without it msm refuses the agent's server ("... which its owner keeps
  to the MariaDB VS Code extension"). A project added back to the view
  starts without it.
- **The server's allowed paths** (`mcp setup --addPaths`). A server
  without `--gui` touches nothing outside them.

## The project watcher

`src/msm/projectWatchers.ts` is `ProjectWatchers`. It is free of `vscode`;
the `createFileSystemWatcher` factory is passed in from `extension.ts`.

- **What it watches:** one watcher per project folder, on
  `PROJECT_WATCH_GLOB`, which is
  `{development/**/*.sql,development/schema_definition.json,msm.project.json}`.
  Section 160 (the
  diagrams, and the snapshot until msm moves it) lives in the development
  script or in `development/sections/160_schema_diagrams.sql`; msm's
  snapshot file `development/schema_definition.json` counts as the script
  (a `source_hash` move remakes it alone, with no SQL written). The glob is
  a `RelativePattern` on the folder, since a project can be outside the
  workspace.
- **Which folders:** the projects of the server's list, through the tree
  provider's `listed` hook, which `#list` calls each time the list is
  read. Also every project that has a `ProjectModelSource`, and every
  project a script save named (`run`, kept in `#ran`, so a list read
  without it does not drop it). The watcher stops when a project's folder
  moves (`moved`); Rename Schema cancels what waits first (`cancel`).
- **Settling:** changes settle for 300 ms per project and per kind of file
  (`SettledSaves`), because msm writes the script and its sections one
  after the other.

## What a change on disk leads to

`projectChangedOnDisk` in `extension.ts` handles each settled change. It is
the one path from a write on disk to the views: an agent's msm call, a
text editor, or a script saved in VS Code (`onDidSaveTextDocument` hands
those to `projectWatchers.run`).

- **`msm.project.json` changed:** `msmProjects.relist()` reads the project
  list again, for the version and MCP access on the project's row. Each
  project's diagram and snapshot caches are kept.
- **A script file of a project with nothing open** (no `ProjectModelSource`):
  one summary call. A stale snapshot is made again (`snapshotUpdated`);
  otherwise the tree and Object Details are refreshed, as they read
  lazily. No source is made, and no rows are read.
- **A script file of a project with a source:**
  1. `ProjectModelSource.outsideChanges()` runs in the source's queue,
     before a waiting save can write over an agent's diagram. It is quiet.
     - **The summary comes first** (`listSchemaDiagrams`). It says whether
       the snapshot is stale.
     - **From a shell with diagram hashes,** the summary also says whether
       anything changed (`#unchangedBy`: each diagram's `hash` and the
       snapshot's `source_hash`, against what the source last had). That
       makes the extension's own saves cost one summary call.
     - **Only where the summary cannot tell** are all the rows read. Each
       diagram's `diagramHash` and the snapshot's `source_hash` are then
       compared.
     - It answers `{ changed, reload, stale, diagrams }`.
  2. **`stale`:** `updateSnapshot(true)` makes the snapshot again where
     it still is stale when its turn in the queue comes (two settled runs
     make it once; it flushes waiting saves only then), and
     `snapshotUpdated` reloads everything. The no-source branch does the
     same.
  3. **`changed`:** the tree (`refreshProject`) and Object Details are
     refreshed.
  4. **`reload`:** the open viewer reads the project again
     (`ModelerPanel.reload`). Otherwise only its REST objects are checked
     (`restChanged`), since Section 180 is not what the snapshot is made
     from.

  A failure is logged, not notified, and the tree is refreshed.

## Telling the extension's own writes apart

The source keeps a baseline:

- `#bases`: each diagram's `diagramHash`.
- `#msmHashes`: each diagram's hash as msm stores it (see below).
- `#snapshotHash`.
- `#known`: whether the baseline came from msm's rows.

`#takeRows(rows)` is the one place that sets them from msm's rows. It is
called by `read()`, by `outsideChanges`, and by every `#against` answer,
which carries all the rows.

Its own writes keep the baseline current:

- A save sets the diagram's hashes.
- A remove forgets them (`#forget`).
- A layout and the new name of a rename are put in `#adopt`, so their next
  hash is taken as the project's.
- An `updateSnapshot` sets `#adoptSnapshot`.

Without a baseline (a source that never read anything), `outsideChanges`
answers `changed` without `reload`, and the caller refreshes the tree and
Object Details only. A diagram created by a tree command outside the
source counts as an outside change. That costs one extra refresh, and nothing is lost.

## Unsaved viewer changes against an agent's

- A diagram changed outside while it has a pending save asks the user
  through `keepChanges`, a modal: Keep My Changes / Use the Project's. The
  modal runs inside the queue, so the save waits for the answer.
- Use the Project's drops the pending save and its draft (`#drop`).
- Keep My Changes rebases the draft on the project's new hash, and the
  save then writes over the agent's change.
- **A save made against an old diagram.** `#msmHashes` holds msm's own
  diagram hashes, from each row's `hash` and from each `set` answer.
  - `#setDiagram` sends the hash as `base_hash`, so msm refuses a save
    made against a diagram an agent wrote meanwhile (`isStaleDiagram`).
  - A refusal asks the same `keepChanges` question
    (`#savedOverOutside`). Keep re-reads the diagram's hash and saves
    over the project's version. Use the Project's drops the changes, and
    the watcher shows the project's version.
  - A shell before diagram hashes sends no `hash`. Saves then go without
    `base_hash` and overwrite as before, so the guard switches on with
    the shell release and needs no gate.

## The exported API

`src/api/extensionApi.ts` defines `IMariaDbShellApi`, which `activate`
returns. Another extension reads it with
`vscode.extensions.getExtension("mariadb.mariadb-shell")?.exports`. It is
frozen and read only. Members are added under the same `version`; the
version goes up only when a member changes or is removed.

```ts
{ version: 1,
  msm: { getContext(): IMsmContext | undefined,
         onDidChangeContext: Event<void> } }
IMsmContext = { project, schema, diagram, active, visible,
                selection: { kind, name }[] }
```

`ModelerPanel` holds the state behind it:

- `#front` is the project panel last in front. It changes on
  `onDidChangeViewState`; a live schema's viewer never becomes `#front`.
  A panel restored behind another tab after a restart does not take it.
  When `#front` closes, the active project panel takes its place, else a
  visible one, else any.
- `#selected` comes from the page's `selection` message, converted by
  `selectedOf`:
  - the selected figures' schema objects, with `kind` set to their
    `ObjectType`;
  - a selected layer, as `layer`;
  - a REST object figure, as `rest` with its request path.
- Showing another diagram clears the selection.
- `active` says the diagram's tab is the active editor; `visible` that its
  group shows it. A chat opened as an editor beside the diagram takes
  `active` away while the user types into it, so mariadb-shell-agent sends
  its line while `visible`.
- `onDidChangeContext` fires only where `msmContext()` answers
  differently (`#contextMayChange` compares it as JSON): a selection
  redrawn or a tab clicked in again fires nothing.

mariadb-shell-agent reads this API in its patch
`0020-mariadb-extension-context` and adds a line such as
`[MSM diagram "Orders" of /path/shop.msm.project; selected: orders, customers]`
to the prompt, so the agent knows what "this" means. The ai-plugins skill
tells agents what that line is.

## What msm provides (mariadb-shell-plugins #146)

Agreed with mariadb-shell-plugins; MariaDB Shell 26.12.0, the floor, is the
first release carrying it (see Known gaps in the index).

- **Project write lock:** taken by the outermost `@changes_project`
  call, on a file outside the project
  (`<temp>/mariadb-shell-msm-locks-<uid>/<hash of the real path>.lock`).
  Writes become atomic: a temp file `.<file>.<random>.tmp` in the same
  folder, then `os.replace`. The watcher sees a replace, not a modify,
  and its glob skips the temp files. The lock protects only against
  servers that also lock, so the agent's shell needs that release too:
  the dev plugin's `MARIADB_SHELL_VERSION` pin names it.
- **A `hash` per diagram:** in the summary (`diagrams[i].hash`), in each
  row (`msm.edit_schema`'s rows too, which `#against` takes), and in every
  `edit_schema_diagram` answer except `remove`. The
  summary's `schema_definition` also carries `source_hash`.
- **`base_hash` on `set` and `edit`:** a stale one is refused with
  "The diagram `X` changed since the version the change was made
  against ...". Recognise it by that prefix. `#setDiagram` sends it, see
  above. The shell function `msm.set.schemaDiagram` takes it too.
- `set_development_version` and `rename_schema` hold the lock as well.
- **Feature gate:** `"edit"` appears in the `action` enum of
  `msm.edit_schema_diagram` in tools/list.
- **`action="edit"`:** fine-grained diagram ops in page coordinates, with
  figures named by their object. This is for agents; the viewer keeps
  `set`.
- **`msm.edit_schema` is not `gui_only`:** agents change columns with
  `modify_column`, `base_hash` from the summary's `source_hash`.

## Tests

- Unit tests run msm as a fake: `projectWatchers.test.ts`, the
  `outsideChanges` and diagram-hash blocks of `modelSources.test.ts`, the
  `msmContext` block of `modelerPanel.test.ts`, and the activation tests.
- `src/test/msm/msmConcurrent.e2e.test.ts` (opt-in) runs the real thing:
  two shells on one project, the extension's (`--gui`) and an agent's
  (without it, its projects folder added with `mcp setup --addPaths`).
  It checks the hashes in the rows and the summary, nothing new after a
  look or an own save, an agent's `edit` found, a save refused rather
  than written over the agent's change (and made once the user keeps
  theirs), and an agent's `modify_column` through `msm.edit_schema`.
  `MARIADB_SHELL_E2E=<mariadb-shell> MARIADB_LSP=<mariadb-lsp> npx vitest
  run msmConcurrent.e2e`; the plugins are a mariadb-shell-plugins
  checkout (`MARIADB_SHELL_PLUGINS`, else the one next to this
  repository), which needs #146.
- The UI test `11-msm-diagrams` ("follows an agent changing the project
  while its diagram is open") does it in a real VS Code: the agent's own
  MCP server adds a layer and a table; the watcher shows both, and the
  open viewer does not save its diagram over the layer. Needs a shell
  with #146.

## Gaps

- A reload clears the viewer's undo history and its selection. A planned
  step 2 applies an outside diagram change as one undo step.
- The table editor does not follow outside changes yet.
- Watching folders outside the workspace is untested in Theia.
- msm writes a symlinked project file through the link, onto its target.
  A script or section that links outside the project folder is not
  followed: the watcher watches the folder's own paths.
- msm's diagram hash counts a picture by its length. An image replaced by
  another of exactly the same length counts as no change.
- On a shared `/tmp`, msm refuses to write (PermissionError) when another
  user created the lock folder first.
- With a shell before diagram hashes, each of the extension's own saves
  costs a quiet summary call and an all-rows read; with hashes, the
  summary call alone.
- A reload after an outside change reads the rows `outsideChanges` just
  read once more.
