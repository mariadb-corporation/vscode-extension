# MSM extensions and the MSM Extension wizard

Back to [`../PROJECT_CONTEXT.md`](../PROJECT_CONTEXT.md). The MSM Projects
view is [`msm.md`](msm.md), the diagram viewer [`modeler.md`](modeler.md).

## What it is

An MSM extension is a MariaDB Shell plugin function declared with `msm=`
on `@plugin_function`, which works on a schema project. msm bundles
`msm_core_extensions_plugin` (class `msmCoreExt`):
`msmCoreExt.generateAuditLogTriggers` (audit log triggers for a selection
of tables), `msmCoreExt.exportSchemaOverview` (a Markdown or HTML overview
written into a folder outside the project, listed in the run's `files`)
and `msmCoreExt.colorFigures` (colors a diagram's selected figures). The contract is mariadb-shell-plugins
`msm_plugin/docs/extensions.md` and `msm_plugin/docs/plans/extensions.md`
§ "Contract for the wizard". Needs a shell with mariadb-shell #239 and
mariadb-shell-plugins #216; an older shell lists nothing, so no button
shows and nobody is asked to update.

## The tools (`src/mcp/msmApi.ts`)

- `listExtensions(projectPath)` → `msm.list_extensions`: `{extensions,
  problems}`. Always given a path (the tool falls back to the server's
  folder without one). A tool listing without the tool answers nothing
  (`#arguments`), so an older shell is not an error. Each extension:
  `extension` (id), `caption`, `description`, `icon` (codicon),
  `targets`, `objects` `{kinds (plural), default all|none}` or `object`
  `{kinds (singular)}`, `diagram` (`{}` where it works on a diagram, else
  null), `parameters`, `last_run` `{objects, object, diagram: {name},
  options}` or null (a diagram's name only, never its figures), `stale`. A field msm leaves out is filled in (null,
  `[]`, false): the wizard tells an extension's kind by `objects` /
  `object` being null. The kinds are msm's, the same as the compare's
  (`MsmExtensionKind` is `DiffKind`; `EXTENSION_KINDS` /
  `EXTENSION_KIND_SINGULAR` are `DIFF_KINDS` / `DIFF_KIND_SINGULAR`).
- `runExtension(extension, projectPath, {objects?, object?, diagram?},
  options)` → `msm.run_extension`: `{extension, message, files
  (absolute), warnings, diagrams (the names it changed)}`; anything else
  it answers is dropped. Default timeout (seconds; it holds the
  project's write lock, which a diagram save waits on rather than being
  refused).
- **The diagram target** (mariadb-shell-plugins `docs/plans/extensions.md`,
  "Diagrams"): an extension declared with `diagram={}` is offered on the
  target `diagram` and given `diagram: {name, figures (selected ids)}`.
  msm refuses an unknown diagram, drops ids the diagram lacks (with a
  warning) and hands the extension the objects those figures show. It
  changes diagrams only through `extension_api` (msm's diagram edits,
  safe inside a run); its diagram changes are not undoable in the
  viewer.

## Where the button is (`src/msm/msmExtensions.ts`, `package.json`)

- The extensions and their targets are the same for every project, so
  `MsmExtensions.refresh` makes one `listExtensions` call with any listed
  project's folder, on the server's `ready` phase (and once a first
  project is listed, `projectsChanged`, only while the server is up: a
  changed project list must not start a server the user stopped);
  `stopped()` on `stopped` / `failed`. Each listing and stop counts a
  generation, and only the latest listing's answer is kept, so a listing
  still under way across a stop or restart cannot overwrite the state. A
  failure logs and offers nothing.
- The context key `mariadb.msmExtensionRows` holds the context values of
  the rows the targets cover (`extensionRowsOf` in `msmExtensions.ts`,
  built with the tree's own builders: `MSM_PROJECT_CONTEXT`,
  `schemaContextValue` and `DIFFED`, `objectContextValue`; the tree's
  tests check its rows against it).
  `mariadb.msm.runExtension` (Run MSM Extension..., `$(extensions)`, the
  puzzle piece) has one entry inline (`inline@8`, before Open
  Definition) and one in the row's menu (`3_extension@0`), both `view ==
  mariadb.msmProjects && viewItem in mariadb.msmExtensionRows`; a new
  kind changes `extensionRowsOf`, not `package.json`. Referenced
  schemas' rows never get it (`mariadbMsmRef...` values, and
  `extensionTargetOf` refuses `referenced` / `reference` nodes).
  `rowCommands.test.ts`'s `offeredOn` evaluates `viewItem in <key>`
  against a given context.
- The Overview's MSM project page mirrors the project row's menu:
  `msmProjectCommandGroups(project, extensions)` adds the group where an
  extension targets `project`; a targets change fires the page's
  `projectsChanged`. `rowCommands.test.ts` holds both together.
- Diagram figures: the `load` message carries `extensionTargets`, an
  `extensionTargets` message follows changes
  (`ModelerPanel.extensionTargetsChanged`). A project's viewer gives
  `EerFigureSet` `offersExtension` / `onRunExtension`. A right-click
  passes its point (`Canvas.menu(id, at)`, `IFigureSet.menu(id,
  probe)`), so the menu knows the card line under the pointer
  (`#figureHit`): a routine or event of a group card, or a trigger of a
  table card (`extensionMemberOf` in `tableCard.ts`, a routine's kind
  from the catalog), gets "Run MSM Extension on <name>..." where its
  kind is a target; else a table, view or sequence figure gets "Run MSM
  Extension..." (`extensionObjectOf`). Only on the project's own
  figures (a figure with `schema` is a referenced one's), at the top of
  the menu. The pointer is hit-tested only on table, routine and event
  cards, and only where an extension targets a line's kind. The entry's
  id names the object (`runExtensionCommand` /
  `extensionObjectOfCommand`), so the command needs nothing kept from
  the menu; it posts `runExtension {kind, name}`; the host calls `MsmExtensions.run`
  (`open` with the error reported) with `{projectPath, item}` directly,
  not through the command, whose `extensionTargetOf` takes tree rows
  only.
- A diagram: its row in MSM Projects (`mariadbMsmDiagram`, no figures
  selected) and, on a project's diagram, the toolbar menu's Run MSM
  Diagram Extension... (after a separator) where an extension targets
  `diagram`. The viewer posts
  `runExtension {kind: "diagram", name, figures, objects}`: the selected
  ids that are figures (not connections or layers), and the project's own
  objects they show by kind (`selectedObjectsOf(objectsOfFigures(...))`).
  The whole project's panel reloads after a run anyway, so the answer's
  `diagrams` is only listed in the result. Every wizard load (`#load`,
  through `#current`) reads a diagram item's diagram, which brings the
  snapshot along, and keeps only the selected figures it still has
  (`diagramDocumentOf`), so Run again after a run that deleted some
  sends none of them.

## The wizard

- `src/msm/extensionWizard.ts` (no vscode, shared with the page): the
  rules. `offeredFor` (targets hold the item's kind), `namesOf` (the
  snapshot's objects by plural kind), `initialSelection` (on a diagram,
  the last run's objects plus the selected figures'), `removedBy`,
  `removalLine`, `initialOptions`, `optionsOf`, `initialObject`,
  `selectionOf` (the diagram to an extension that takes it; none of
  `objects` to one without), `selectedObjectsOf`.
- **The selection is the full state** (the extension writes its generated
  file from the whole selection; what it covered and is not given loses
  what it generated): ticked first is exactly `last_run.objects`, matched
  to the snapshot case-insensitively and sent in its spelling; names the
  schema no longer has are listed "No longer in the schema, left out of
  the run" (msm refuses a run naming a missing table). No last run, or a
  last run on msm's default (`objects` null): `objects.default` (`all`
  ticks every object). The item it was opened on is ticked in addition.
  Every run sends the explicit list, never null, the first too. What was
  covered and is unticked is said above Run ("2 tables (a, b) will lose
  what the last run generated for them.") and, where there is any, asked
  again in a modal before the run. An empty list is valid.
- Fields: `choices` a dropdown, `boolean` a checkbox, `integer` / `number`
  number inputs, `object` / `array` / `any` JSON text, else text; a
  parameter with `input: "directory"` (`listExtensions` reads any other
  value as null) is text with Browse...: the page posts `browse {name,
  current}`, the panel calls `pickFolder(title, current, projectPath)`,
  which starts where the value points (`expandHome`, a relative one in
  the project folder), and answers `browsed {name, path}`. The value is
  sent as typed or picked, trimmed (`parsed`: msm does not trim it); msm
  resolves a relative one against the project folder and creates it if
  missing.
  Fields are pre-filled from `last_run.options`, else `default`. `required` refuses
  an empty value; an optional left empty is left out (never null).
- A required boolean starts as false (a checkbox always has a value). A
  required dropdown with no value shows an empty choice, not its first
  one, which it would not hold.
- An extension with `object` gets the item (a trigger with its table, from
  the snapshot), else the last run's, picked from a dropdown otherwise.
  Either is matched to the snapshot (`knownObject`, case-insensitively,
  in its spelling); one the schema no longer has is not started with.
- `src/msm/msmExtensions.ts`: `MsmExtensions.open` lists for the project
  (the last runs are per project), refuses with an information message
  where nothing is offered, and opens `ExtensionWizardPanel` (one at a
  time, `mariadb.msmExtension`, bundle `msmExtension`,
  `vite.msmExtension.config.ts`). It opens on the extensions
  offered as large icons to pick (`.msm-extension-grid`, the Overview's
  User Accounts look), one extension too; Back returns to the list, and
  after a run the extension run stays picked. The run is an action of
  the General Actions (`msmAction`), then `written` (`snapshotUpdated`:
  the tree, Object Details and the viewers read the project again; not
  awaited, since the snapshot is dropped at once and the viewers' reload
  need not hold up the page), the listing read again (the page starts from the run just made) and the
  result shown (message, warnings, files as links that open them; one
  that cannot be opened is logged and said on the page). The panel stays
  open. `problems` sit in a collapsed list at the bottom.
- The page is `webview/src/ExtensionWizard.tsx`; its object lists use
  `TickBox` from `webview/src/dialogParts.tsx`, shared with the import
  page of `MsmDialog.tsx`; `.message.warning` (the removal line) is in
  `editorStyles.css` beside `.message.ok` / `.error`. Its entry is
  `webview/src/msmExtension.tsx` (named apart from the component: macOS's
  file system ignores case, so `MsmExtension.tsx` would be the same
  file).

## Known gaps

- What a run takes away (`removedBy`, `removalLine`) and the name
  matching (`spellings`, lower-case) are worked out by the extension, not
  msm: `msm.run_extension` has no `preview`. The warning is a guess for
  an extension whose output is not per object, and must follow msm's
  name rule (`_checked_objects`) if it changes. A `preview` on
  `msm.run_extension` (a dry run through `extension_api`) was considered
  and decided against: the wizard keeps its own guess.

## Tests

`src/test/msm/extensionWizard.test.ts` (the rules),
`msmExtensions.test.ts` (targets, the command, the panel and a run),
`msmPackage.test.ts` (menus), `rowCommands.test.ts`,
`src/test/mcp/msmApi.test.ts`, `src/test/modeler/modelerPanel.test.ts`,
`webview/test/ExtensionWizard.test.tsx`, `webview/test/modeler/
tableCard.test.tsx`, and the opt-in `msmExtensions.e2e.test.ts`, which
lists and runs the audit log through a real shell, and runs a test
plugin of its own (written into the shell home's plugins) on a
diagram's selected figure. `shellHome.ts` puts the home's plugins first
on an inherited `MARIADB_SHELL_PLUGINS_PATH` and leaves out a plugins
checkout there.
