# MSM extensions and the MSM Extension wizard

Back to [`../PROJECT_CONTEXT.md`](../PROJECT_CONTEXT.md). The MSM Projects
view is [`msm.md`](msm.md), the diagram viewer [`modeler.md`](modeler.md).

## What it is

An MSM extension is a MariaDB Shell plugin function declared with `msm=`
on `@plugin_function`, which works on a schema project (the bundled one:
`msmAuditLog.generateTriggers`, audit log triggers for a selection of
tables). The contract is mariadb-shell-plugins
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
  `{kinds (singular)}`, `parameters`, `last_run` `{objects, object,
  options}` or null, `stale`. A field msm leaves out is filled in (null,
  `[]`, false): the wizard tells an extension's kind by `objects` /
  `object` being null. The kinds are msm's, the same as the compare's
  (`MsmExtensionKind` is `DiffKind`; `EXTENSION_KINDS` /
  `EXTENSION_KIND_SINGULAR` are `DIFF_KINDS` / `DIFF_KIND_SINGULAR`).
- `runExtension(extension, projectPath, {objects} | {object}, options)`
  → `msm.run_extension`: `{extension, message, files (absolute),
  warnings}`; anything else it answers is dropped. Default timeout (seconds; it holds the project's
  write lock, which a diagram save waits on rather than being refused).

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
- The targets go into the context key `mariadb.msmExtensionTargets` (an
  array, `EXTENSION_TARGETS` order). `mariadb.msm.runExtension` (Run MSM
  Extension..., `$(extensions)`, the puzzle piece) has two menu entries
  per target, inline (`inline@8`, before Open Definition) and in the
  row's menu (`3_extension@0`): `viewItem == mariadbMsmProject`,
  `mariadbMsmSchema(\.diffed)?`, `mariadbMsmObject.<kind>`, each `&&
  '<target>' in mariadb.msmExtensionTargets`. Referenced schemas' rows
  never get it (their context values differ, and `extensionTargetOf`
  refuses `referenced` / `reference` nodes).
- The Overview's MSM project page mirrors the project row's menu:
  `msmProjectCommandGroups(project, extensions)` adds the group where an
  extension targets `project`; a targets change fires the page's
  `projectsChanged`. `rowCommands.test.ts` holds both together.
- Diagram figures: the `load` message carries `extensionTargets`, an
  `extensionTargets` message follows changes
  (`ModelerPanel.extensionTargetsChanged`). A project's viewer gives
  `EerFigureSet` `offersExtension` / `onRunExtension`; a table, view or
  sequence figure of the project's own schema (`extensionObjectOf` in
  `tableCard.ts`: a figure with `schema` is a referenced one's) gets Run
  MSM Extension... at the top of its menu where its kind is a target, and
  posts `runExtension {kind, name}`; the host calls `MsmExtensions.run`
  (`open` with the error reported) with `{projectPath, item}` directly,
  not through the command, whose `extensionTargetOf` takes tree rows
  only.

## The wizard

- `src/msm/extensionWizard.ts` (no vscode, shared with the page): the
  rules. `offeredFor` (targets hold the item's kind), `namesOf` (the
  snapshot's objects by plural kind), `initialSelection`, `removedBy`,
  `removalLine`, `initialOptions`, `optionsOf`, `initialObject`,
  `selectionOf`.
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
  number inputs, `object` / `array` / `any` JSON text, else text;
  pre-filled from `last_run.options`, else `default`. `required` refuses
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
  `vite.msmExtension.config.ts`). One extension offered: it opens on it;
  several: a list to pick (Back returns to it). The run is an action of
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
  matching (`spelled`, lower-case) are worked out by the extension, not
  msm: `msm.run_extension` has no `preview`. The warning is a guess for
  an extension whose output is not per object, and must follow msm's
  name rule (`_checked_objects`) if it changes. The fix is a `preview` on
  `msm.run_extension` (as `set_project_settings` has for Remove
  Referenced Schema), asked of mariadb-shell-plugins first.
- `package.json` has two menu entries per target (18). One context key
  holding the covered rows' context values (`viewItem in ...`) would make
  it one entry per menu.
- Figures offer the entry for tables, views and sequences only
  (`extensionObjectOf`); routine and event group figures never do, even
  where an extension targets their kind.

## Tests

`src/test/msm/extensionWizard.test.ts` (the rules),
`msmExtensions.test.ts` (targets, the command, the panel and a run),
`msmPackage.test.ts` (menus), `rowCommands.test.ts`,
`src/test/mcp/msmApi.test.ts`, `src/test/modeler/modelerPanel.test.ts`,
`webview/test/ExtensionWizard.test.tsx`, `webview/test/modeler/
tableCard.test.tsx`, and the opt-in `msmExtensions.e2e.test.ts`, which
lists and runs the audit log through a real shell.
