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

## The project watcher

`src/msm/projectWatchers.ts` is `ProjectWatchers`. It is free of `vscode`;
the `createFileSystemWatcher` factory is passed in from `extension.ts`.

- **What it watches:** one watcher per project folder, on
  `PROJECT_WATCH_GLOB`, which is `{development/**/*.sql,msm.project.json}`.
  Section 160 (the diagrams and the snapshot) lives in the development
  script or in `development/sections/160_schema_diagrams.sql`. The glob is
  a `RelativePattern` on the folder, since a project can be outside the
  workspace.
- **Which folders:** the projects of the server's list, through the tree
  provider's `listed` hook, which `#list` calls each time the list is
  read. Also every project that has a `ProjectModelSource`, such as one
  opened from the Explorer. The watcher stops when a project's folder
  moves (`moved`).
- **Settling:** changes settle for 300 ms per project and per kind of file
  (`SettledSaves`), because msm writes the script and its sections one
  after the other.

## What a change on disk leads to

`projectChangedOnDisk` in `extension.ts` handles each settled change.

- **`msm.project.json` changed:** `msmProjects.relist()` reads the project
  list again, for the version and MCP access on the project's row. Each
  project's diagram and snapshot caches are kept.
- **A script file changed:** the steps run in this order.
  1. `ProjectModelSource.outsideChanges()` runs in the source's queue,
     before a waiting save can write over an agent's diagram. It is one
     quiet `msm.get_schema_diagrams` call with `all_rows`. It compares each
     diagram's `diagramHash` and the snapshot's `source_hash` with what the
     source last read or wrote.
  2. `updateSnapshot(true)` runs: a script changed outside msm (a text
     editor, or an agent writing the file) leaves the snapshot stale, the
     same as a save in an editor does. If it makes the snapshot again,
     `snapshotUpdated` reloads everything and nothing more is done.
  3. If nothing changed, it was the extension's own write: done.
  4. Otherwise the tree (`refreshProject`), Object Details and the REST
     objects are refreshed. The open viewer is reloaded (`ModelerPanel.reload`)
     where the snapshot changed, or a diagram changed whose unsaved changes
     the user did not keep.

  A failure is logged, not notified.

## Telling the extension's own writes apart

The source keeps a baseline:

- `#bases`: each diagram's hash.
- `#snapshotHash`.
- `#known`: whether the baseline came from msm's rows. It is set by
  `read()` and by every `#against` answer, which carries all the rows.

Its own writes keep the baseline current:

- A save sets the diagram's hash.
- A remove deletes it.
- A layout and the new name of a rename are put in `#adopt`, so their next
  hash is taken as the project's.
- An `updateSnapshot` sets `#adoptSnapshot`.

Without a baseline (a source that never read anything), `outsideChanges`
returns undefined, and the caller refreshes the tree and Object Details
only. A diagram created by a tree command outside the source counts as an
outside change. That costs one extra refresh, and nothing is lost.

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
  When `#front` closes, another open project panel takes its place.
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
- `onDidChangeContext` fires on each of these changes.

mariadb-shell-agent reads this API in its patch
`0020-mariadb-extension-context` and adds a line such as
`[MSM diagram "Orders" of /path/shop.msm.project; selected: orders, customers]`
to the prompt, so the agent knows what "this" means. The ai-plugins skill
tells agents what that line is.

## Waiting for msm (agreed with mariadb-shell-plugins)

- **Project write lock:** taken by the outermost `@changes_project`
  call, on a file outside the project
  (`<temp>/mariadb-shell-msm-locks-<uid>/<hash of the real path>.lock`).
  Writes become atomic: a temp file `.<file>.<random>.tmp` in the same
  folder, then `os.replace`. The watcher sees a replace, not a modify,
  and its glob skips the temp files. The lock
  protects only against servers that also lock, so the agent's shell needs
  the new release too: the dev plugin's `MARIADB_SHELL_VERSION` pin has to
  move.
- **A `hash` per diagram:** in the summary (`diagrams[i].hash`), in each
  row (`msm.edit_schema`'s rows too, which `#against` takes), and in every
  `edit_schema_diagram` answer except `remove`. The
  summary's `schema_definition` also carries `source_hash`.
- **`base_hash` on `set` and `edit`:** a stale one is refused with
  "The diagram `X` changed since the version the change was made
  against ...". Recognise it by that prefix.
  This extension uses it already, see above.
- **Feature gate:** `"edit"` appears in the `action` enum of
  `msm.edit_schema_diagram` in tools/list.
- **`action="edit"`:** fine-grained diagram ops in page coordinates, with
  figures named by their object. This is for agents; the viewer keeps
  `set`.
- **`msm.edit_schema` loses `gui_only`:** agents change columns with
  `modify_column`.

## Gaps

- A reload clears the viewer's undo history and its selection. A planned
  step 2 applies an outside diagram change as one undo step.
- The table editor does not follow outside changes yet.
- Watching folders outside the workspace is untested in Theia.
- Each of the extension's own saves costs one quiet all-rows read. Once
  msm's hashes are released, the summary call will be enough.
