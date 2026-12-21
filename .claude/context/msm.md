# MariaDB Schema Management (MSM)

The Explorer's **MariaDB Schema Management** submenu on folders: creating a
schema project, and on a `*.msm.project` folder its information, a release,
its deployment script, deploying it and adding it to the MSM Projects view.
The MSM Projects view lists the projects the user works on, with the same
operations on its rows. Each opens a dialog; each thing done is an action of
the Actions tab.

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md). The server side is the
MCP plugin's `msm` group (`mcp_plugin/lib/msm_functions.py`), which wraps
`msm_plugin/management.py`.

| File | Purpose |
| --- | --- |
| `src/mcp/msmApi.ts` | `IMsmApi` / `MsmApi`: the `msm.*` tools used, typed (two of them, `list_live_schema_objects` and `import_live_schema`, with `IMPORTED_KINDS`, New MSM Project from Schema's, below) (the four of the schema diagrams - `get_schema_diagrams` (the summary, every row with `all_rows`, or one diagram), `edit_schema_diagram` (every diagram write, by `action`), `get_schema_diagram_image`, `edit_schema` - are the diagram viewer's, see modeler.md; an older shell's rows where the summary is asked for are refused with `OutdatedMsmError`, Update the MariaDB Shell) (the list's four, read with `listedProject`: an unknown color dropped, a missing `mcp_access` read as true, as the server reads an old entry); `msmToolArgs`, each tool's arguments by the server's names, which the Actions tab shows the call with (all but `connection_id`). `MSM_LICENSES` (no tool lists them: kept in step with `msm_plugin/templates/license`, which a test checks when a plugins checkout is beside this repo). Deploy gets 30 min, `dump_rest_sdk` 10. The webviews bundle it: it imports nothing Node-only (not `mrsApi.ts`, whose `AsyncLocalStorage` breaks their build), and the unit tests build no webview to catch it - `npm run build` does. |
| `src/msm/msmFields.ts` | Pure, shared with the webview: per dialog its values, defaults and `*Problem` checks, version parsing / comparing (numbers, so 1.10 > 1.9), `projectFolderName` as the plugin names it. |
| `src/msm/msmProtocol.ts`, `msmDialogPanel.ts` | The dialog's messages and panel, a `DialogPanel` typed by the dialog's kind: one at a time, checks the values again (and `host.check`, the disk) before `host.submit`; a failure stays in the dialog, or is notified once it was closed. |
| `src/msm/msmCommands.ts` | `MsmCommands`: the dialogs' six commands and the list's four (`MSM_LIST_COMMANDS`), reading the project, the work as `ActionGroup`s (`src/restd/actionGroup.ts`); `msmAction`, one msm call as a one-step action of the General Actions that brings the Actions tab up on a failure (the list's add / remove, and Rename Schema from `extension.ts`); `changedDetails`, what an add or update sends. |
| `src/msm/msmProjectsCommands.ts` | The MSM Projects view's refresh and folder commands (`MSM_FOLDER_COMMANDS`): New / Rename Folder, Set Folder Color, Remove Folder. |
| `webview/src/MsmDialog.tsx`, `msm.tsx`, `msmStyles.css`, `vite.msm.config.ts` | The dialog, one component for the five kinds (New and Edit MSM Project in pages, see below); its own bundle, on `dialogStyles.css` as Dump and Load's and New Sandbox's. |
| `webview/src/msm/ProjectInformation.tsx`, `projectInformation.css` | The Project Information dialog's body - the project's title, its facts and versions in two columns, and its four buttons - which the Overview's MSM Project page shows too (see [overview-project.md](overview-project.md)). |
| `src/tree/msmProjectsTreeProvider.ts` | The MSM Projects view: folders, projects, and under each project its Diagrams folder first (from the summary of `msm.get_schema_diagrams`; a shell without it, or an `OutdatedMsmError`, shows none and logs it), its schema row (its tables, views and routines from msm's snapshot, see [object-details.md](object-details.md)) and its files; drag and drop; the folders, collapsed folders and folder colors it keeps itself. |

## The MSM Projects view

Its own activity bar container, `mariadb-msm`, titled "MariaDB Schema
Management", with the icon `images/activityBar-msm.svg`; its one view is
MSM Projects (`mariadb.msmProjects`).

- **The list is the server's**: msm_plugin keeps it in
  `plugin_data/msm_plugin/projects.json` (mariadb-shell-plugins #80), read
  with `msm.list_projects` and changed with `msm.add_project` /
  `update_project` / `remove_project`. Each entry is the project folder's
  path with a list `folder`, `caption`, `color` (the connections' six) and
  `mcp_access`; the listing also carries each project's
  `development_version` (null where the server could not read it, which
  leaves it out of the row). The provider lists once per refresh - one call,
  no project read per row - and keeps the listing until the next; New
  Folder and Remove Folder change only what is kept here, so they redraw
  without listing again. A project's `folder` is put through
  `normalizeFolder` as it is listed: another client may write `Shop/`,
  and folder rows compare normalized paths. `folders()` (New MSM
  Project's folder list) answers from the listing kept, or with the New
  Folder folders alone where there is none yet, so opening the dialog
  from the Explorer never waits for the server to start. A project's
  files that cannot be read are reported as that folder's read, not as
  the listing failing (`whatFailed`).
- **Rows.** Folders first (sorted), then projects by label: the caption,
  else the schema, else the folder name without `.msm.project`. A project's
  description is its development version, and ` · MCP` after it where LLMs
  may work on it (the user's call: like a connection row's `· MCP`);
  `missing` for a folder that is gone, which then only offers Remove (inline
  and in the menu, `contextValue` `mariadbMsmProject.missing`). Its icon
  is MSM's project image, `msmProject.svg` (light and dark; the user's
  call, not the `package` codicon), the `warning` codicon for a missing
  one. A colored
  project carries `colorUriOf(color, "msmProject", path)`, drawn by
  `ConnectionColorDecorations`. A project expands into its folder's files
  (folders first, `node:fs` `readdir`), each with its own `resourceUri` so
  the theme's file icons show, a file opening with `vscode.open` on a click;
  rows have `id`s (`msmFolder:`, `msmProject:`, `msmFile:` + path), and
  `getParent` serves `reveal`, which shows a project once it is added, or
  created from the view. `TreeView.reveal` opens the view's container, so a
  project created from the Explorer is revealed in the Explorer only
  (`createProject`'s `from`), keeping its side bar; Add to MSM Projects
  does switch to the view.
- **Folders work as the Connections view's** (see connection-folders.md):
  the server knows a folder only as where a project is filed, so New Folder,
  the collapsed folders and the folders' colors are `FolderSet` /
  `FolderColors` in `globalState` under `mariadb.msmProjects.*` keys of their
  own (`FolderColors` took a key argument for it). Every other row left
  expanded (project, schema, Diagrams, object groups, a project's files)
  is kept by item id (`ExpandedRows`, `mariadb.msmProjects.expandedRows`)
  and drawn expanded after a restart, which VS Code does not do for an
  extension's tree; the rows of projects no longer listed are forgotten
  on the next listing (`rowIdOf` makes the ids, `isRowOf` matches a
  project's, so `/a/p` is not taken for `/a/p2`; a project folder that moved has its rows' ids rewritten with the same match, `projectMoved`, which re-reads the list and that project only). Drag and drop on a MIME of
  its own (`application/vnd.mariadb.msmprojects`) moves projects and whole
  folders with one `msm.update_project(folder=)` per project that moves,
  sent one at a time: each call rewrites the server's one `projects.json`
  and the MCP connector does not serialize calls, so parallel ones lose
  moves (`fileConnections` does the same for connections). Rename Folder
  goes through the same `#refile`. Remove Folder is on an
  empty folder only. No New Folder with Selection.
- **The toolbar**: New MSM Project... (`+`), Open MSM Project..., New
  Folder..., Refresh. New asks with `showSaveDialog` for the project
  folder - its folder is where it is created, its name (`.msm.project` taken
  off, `schemaNameOfFolder`) the schema - then opens New MSM Project on that,
  filed in the selected row's folder (a toolbar command gets the focused
  row). Open takes a folder, or on macOS its `msm.project.json` too: only
  macOS has a dialog that picks files and folders, so elsewhere
  `canSelectFiles` is off. Both are on a folder row's menu
  too, and the welcome content has them as buttons.
- **The welcome content** follows `ViewStateTracker` (`viewState.ts`), as
  the Connections, Sandboxes and Deployments views' does, on the context
  key `mariadb.msmProjectsView`: `looking` and `installing` while the
  server starts (the provider is given its `status`), `failed` when the
  listing failed (logged, not notified; Show Log and Retry), `listed`
  (New and Open as buttons), and `unsupported`, which the tracker has for
  this view: a shell without the list answers `Unknown tool:
  msm.list_projects` (`msm_list_projects` under `--toolNameSeparator=_`;
  `isUnsupportedShell` matches `msm[._]`). Logged without an error message,
  the welcome content asks for a newer MariaDB Shell; New, Open and New
  Folder leave the toolbar, Refresh stays. A server started again clears
  `unsupported` and `failed`, as it may be a newer shell.
- **New MSM Project's list settings**: Folder (a `<datalist>` of the view's
  folders), Caption, Color (the swatches of the connection editor), and
  Allow MCP Access, ticked by default (the user's call;
  `LIST_DEFAULTS`, which only New MSM Project and New MSM Project from
  Schema start from), which sits on the Project page rather
  than with the others (an agent is refused a project without it, so it is
  where the user starts). All of them go with `msm.create_project`, in
  the one call and the one Actions-tab step (the plugin checks them before
  the folder is made, mariadb-shell-plugins #80); only what differs from a
  new project's place - the top level, no caption or color - is sent. The
  Explorer's New MSM Project has them too.
- **Pages**: New and Edit MSM Project hold too much for one page, so their
  fields are split (`PAGES` / `PAGE_FIELDS` in `MsmDialog.tsx`; a
  `PAGE_FIELDS` name also covers `<name>.…`): Project (schema, license,
  copyright holder, Year of Creation, Allow Special Characters; Edit: what
  was read and the development version; both: Allow MCP Access), Copyright
  (Edit only; below), Location (New only: Create In, Create the Folder,
  Replace Existing Project), MSM Projects View (Folder, Caption, Color),
  Referenced Schemas and Online Schema Change
  (both Edit only; below). New is a **wizard**: numbered steps (`.wizard-steps`, shared
  with New Deployment in `editorStyles.css`; a step done is a button back
  to it), Back, Next, and Create Project on the last page only. Next goes on
  unless the first problem is on this page or before it, then marks that
  field and stays; `createProblem` checks in the pages' order (copyright
  holder and year before the target folder) for this to hold. Edit has tabs (`TabStrip` /
  `TabBody`). A problem found on Create Project / Update, or sent by the
  host (the project exists: `schemaName`; no folder: `targetPath`), turns
  to its field's page. Only the page shown is rendered, so a test reaches a
  field by going to its page first.
- **Custom license** (New's Project step, Edit's Project tab,
  `licenseFields`): the License list is msm's templates (`MSM_LICENSES`,
  sent to New and Edit) plus Custom (`CUSTOM_LICENSE`, msm's `CUSTOM`),
  which shows a License Text box, prefilled with `CUSTOM_LICENSE_START`.
  `customLicenseProblem` checks it as msm does (not empty; only
  `${copyright_notices}`, `${copyright_holder}`, `${year}` as `$name` or
  `${name}`, `$$` for a `$`, Python's string.Template) and that it is an SQL
  comment (`/* ... */`, or every line `--` / `#`), as it heads every script.
  msm.create_project refuses CUSTOM, so New creates with None and then, as
  an action of its own in `#afterwards` (`#setCustomLicense`), sends
  `{license: CUSTOM, customLicense}` through `msm.set_project_settings`; a
  failure there leaves a project with no license, mended in Edit. Edit
  sends license and text together where either changed, a template with
  `customLicense: null`. `projectContext` reads the name in any case.
  Textareas take the input colours from `editorStyles.css`.
- **Year of Creation** (New's Project step, `yearOfCreation`, starting at
  `currentYear()`): sent as `msm.create_project`'s `year_of_creation`, for
  work begun in an earlier year; four digits, not in the future
  (`yearProblem`, msm's `check_copyright_year`).
- **A project row's menu**, by group: `0_msm` (Show MSM Project
  Information, Prepare MSM Release, Generate MSM Deployment Script, Deploy
  MSM Schema), `0_msm1_edit` (Edit MSM Project, Rename Schema),
  `0_msm2_diagram` (Open / New Schema Diagram), `1_diff` (Compare With,
  Clear Diff), `2_list` (Remove from MSM Projects), `3_extension`. The
  names sort in that order; `msmProjectCommandGroups` mirrors it for the
  overview's project tile, and `rowCommands.test.ts` holds the two
  together.
- **Edit MSM Project** (a project row's menu; `MSM_COMMANDS.edit`, kind
  `edit`) shows the schema as read, and edits the license (above), the
  development version (`msm.set_development_version`, not below the last
  release) and the list settings; Update sends only what changed
  (`changedDetails`, the folder through `normalizeFolder` and the caption
  through `normalizeCaption` on both sides, so `Shop/` against `/Shop` is
  no change). The entry comes from the row it was used on, else from the
  view's last listing (`listedProject`, the host's hook over `projectAt`):
  no second listing. It is not in the Explorer submenu: it edits a list
  entry, which an Explorer folder may not have.
- **One settings call**: everything Edit changes in msm.project.json - the
  license and its text, the copyrights, the referenced schemas, the
  deploy check and the Online Schema Change values - goes in one
  `msm.set_project_settings(settings)` (mariadb-shell-plugins #102), with
  only the keys that changed; each value replaces the stored one as a
  whole. msm has no per-setting writers of msm.project.json (the user's
  decision: no MCP function per msm.project.json parameter), and reads
  them all with
  `msm.get_project_information`. The development version (the development
  script) and the list entry (`msm.update_project`) are not msm.project.json
  and keep their own calls.
- **Copyright** (Edit's second tab, `copyrightSettings`): a row per holder
  - Holder, First Year, Last Year, Follows Updates (`tracksUpdates`),
  Remove (never the last) - and Add Holder. `IMsmProjectContext.copyrights`
  and `IMsmEditValues.copyrights` are `IMsmCopyrightValues` (years as
  strings, "" for no last year); `projectContext` falls back to the single
  `copyrightHolder` of an older project. Fields are `copyrights.<i>.<key>`
  (`withPath` sets a dotted path through arrays too); `copyrightsProblem`
  checks first in `editProblem` (holder, four-digit years not in the
  future, last not before first). Update sends `storedCopyrights` (trimmed,
  no empty last year) where they differ from what was read; msm rewrites
  the development files' notices (the license block too for a changed
  holder). An empty Last Year shows what it becomes: this year for a
  holder that follows updates, as msm moves it on with the change, else
  the first year. The information dialog shows `Ada (2024, 2026); Bob
  (2025)` (`copyrightYears`, as the notice writes them).
- **Referenced Schemas** (Edit's fourth tab, `referenceSettings`):
  msm.project.json's `schemaDependencies`, a row per schema - Schema,
  Kept In (Stored reference / Linked project), the linked project's
  folder with Browse..., Remove - and Add Stored Reference and Link
  Project... (a linked row, the folder picker opened at once; a picked
  folder names an unnamed row's schema, `withBrowsed` through
  `schemaOfFolder`; a reply for a row removed meanwhile is dropped;
  msmDialogPanel starts the picker at a relative folder resolved against
  the project). Below them Check Referenced Schemas Before
  Deploying, the `checkReferences` setting Deploy Schema's box starts
  from. Its drift counterpart, Check for Drift Before an Upgrade (the
  `checkDrift` setting, which agents cannot set: `msm.set_project_settings`
  is gui_only), is on the Project tab, shown only where `canCheckDrift`
  (a shell before it refuses the setting as unknown; a hidden box keeps
  the value read, so `#update` needs no gate of its own); Update writes it
  where it changed, `true` ticked and `null` unticked (removed: off is
  msm's default). `IMsmDependencyValues` `{schema, origin: "file" | "project", project}`;
  `dependenciesOf` reads msm's two entry forms (a name; `{schema,
  project}`) and leaves others out. Fields `dependencies.<i>.<key>`;
  `dependenciesProblem` refuses an empty name, one listed twice (case
  ignored), the project's own schema and a linked row without a folder;
  msm checks the names themselves. Update sends `storedDependencies`
  (`msmCommands.ts`: a stored reference's name, a linked project's
  `{schema, project}` with a picked folder made relative to the project,
  `/`-separated) where it differs from what was read, and
  `checkReferences` where it changed. A stored reference added here has
  no file until Import Schema Reference... writes it; msm makes the
  snapshot's referenced schemas again when the list changes.
  **Confirmed first** (the edit dialog's `check`,
  `MsmCommands.#confirmReferences`, so before any write): where the list
  changed and the shell has the preview (`canPreviewProjectSettings`,
  the listing showing `preview`), msm.set_project_settings with
  `preview: true` on the new list; where it names anything,
  `referencesQuestion` (`referenceRemoval.ts`) asks in a modal - per
  schema taken out what Remove Referenced Schema... lists (see
  [object-details.md](object-details.md)), a schema still listed under
  "<schema> gets another source" (`lostEffects`: its stored file and
  any figures msm names, never its keys and views, which stay valid;
  "nothing of it is deleted" where msm names none), then "msm warns:"
  with msm's warnings (a schema given another source names the diagrams
  whose figures follow the new source; the snapshot warnings come only
  with a schema removed). Declined, the dialog stays open saying nothing
  was saved. Only adding (msm then names nothing), or a shell without
  the preview, saves without asking, as before. A preview that fails
  blocks the whole save with its error, rather than writing unconfirmed.
- **Online Schema Change** (Edit's last tab): the project's general
  `onlineAlter` values of msm.project.json (`enabled` plus msm's limits,
  the table editor's Online Alter Table keys and parsing from
  `src/tableEditor/onlineAlter.ts`), which every table without its own
  entry takes; a field left empty takes msm's default, shown as its
  placeholder. The tab names the tables with entries of their own. Read
  with `msm.get_online_alter_settings` without a table (`#onlineAlter`,
  not an action of its own); the tab gets the general values
  (`generalOf`) and the tables' names. Update, only where `entryKey` of
  the general values differs, reads the setting again and sends
  `withGeneral(setting, values)` (`changedOnlineAlter` in `msmApi.ts`, the
  one read-change-write of the setting, also the table editor's), so a
  table entry saved in the meantime is kept. Values are `IMsmEditValues.onlineAlter` (`OnlineAlterTexts`),
  fields named `onlineAlter.<key>` (the dialog's `update` / `field` take a
  dotted name; `PAGE_FIELDS` names the `onlineAlter` prefix);
  `onlineAlterProblem` is `readTexts`' first keyed problem, checked after
  the list settings. The hints are `ONLINE_ALTER_HINTS` of `onlineAlter.ts`,
  shared with the table editor's tab.
  An msm that cannot read the setting gives `onlineAlterProblem` on the load
  message, shown on the tab, and Update then leaves the setting alone.
  An msm without `msm.set_project_settings` fails such an Update with its
  error.
- **MCP access**: the server refuses every path of a project whose entry
  says no to any MCP server without `--gui` (see mcp_plugin's
  `context/siblings.md`), so the `--gui` server of this extension is the
  only one that reaches it; only that server offers the argument.

## REST services of a project

A project's MariaDB REST Service row, below its schema, and the REST
commands on its schema and object rows, and its REST objects on its
diagrams: see [mrs-msm.md](mrs-msm.md).

## New MSM Project from Schema, adding schema objects

See [msm-schema-objects.md](msm-schema-objects.md).

## Links that open a project's diagram

The `<scheme>://mariadb.mariadb-shell/msm/openDiagram` links a coding
agent writes so the user can review a project it made: see
[msm-links.md](msm-links.md).

## The commands

| Command | Shown on | Does |
| --- | --- | --- |
| `mariadb.msm.createProject` | A folder NOT named `*.msm.project` | New MSM Project, a wizard: schema name, license (a template or a custom text), copyright holder and year of creation, Allow Special Characters / Allow MCP Access, the folder (Browse), Create the Folder / Replace Existing Project, the MSM Projects View settings. Opens `development/<schema>_next.sql` and reveals the project folder in the Explorer. |
| `mariadb.msm.importLiveSchema` | A Connections view schema row | New MSM Project from Schema...: the wizard above, the schema's objects first; the import a task. |
| `mariadb.msm.showProjectInformation` | `*.msm.project` | The project's information, with buttons to open the development script and to go on to the three dialogs below (in its place). Replaces the old extension's JSON document. |
| `mariadb.msm.prepareRelease` | `*.msm.project` | Release version (the development version) and next version (its patch + 1, following the first until typed into), Stay on the Same Version, Replace Existing Files. Opens the files written, but the pending update script (`development/<schema>_update_next.sql`, `pendingUpdateScript`): msm lists it as written only because it emptied it, its statements moved into the update script opened. **Folded** where msm's mariadb-lsp says `fold_migration` in `edit --ops` (`lspEditOps.fold_migration`; lsp-server's `edit --fold`): msm folds Section 240 into the release's copy only (Section 260 as it is), so a column added by one Save and changed by the next is one ADD COLUMN; the rules are lsp-server's (`docs/edit-format.md`, `edit --fold`). MODIFY then MODIFY is always the last one, a narrowing then a widening keeping data the statements as written would lose (the user's choice: the middle state never shipped). A statement from several edits gets one `-- msm.editSchema: folded: d1; d2` line; those of edits folded away go. With an older binary, or a fold that fails, the copy is verbatim. The return value is unchanged, and the dialog says nothing of it (the user's choice): the update script opened shows it. |
| `mariadb.msm.generateDeploymentScript` | `*.msm.project` | A released version (newest first, marked where it has a script), Replace Existing File. Opens the script. |
| `mariadb.msm.deploySchema` | `*.msm.project` | Connection (the configured ones, each URI once - `connectionChoices` in `src/connections/connectionChoices.ts`, shared with Dump and Load's copy target, as the work connects by URI - shown by address (`connectionLabel`) with TAGS beside it: its scheme (without it `mariadb+ssh` reads as `mariadb`; a tag rather than a prefix, so the addresses line up) and `MCP` where it is in the shared MCP list, in either list; the first caption either list gives it, small under the address; picked with `webview/src/ConnectionPicker.tsx`, NOT a `<select>`, which does not work for hundreds of connections: typing filters, words parted by spaces each a substring of the address, the caption or a tag, in any case (`matchesConnection`: `ssh localhost 3310` finds `dba@localhost:3310` tagged `mariadb+ssh`); the default connection, or the only one, preselected), version (those with a script), Back Up the Schema First (default on) and its folder (empty: the project's `backups`), Check Referenced Schemas First (starts as the project's `checkReferences` setting, read from `msm.get_project_information`; `check_references` is sent whenever the box is ticked, so a setting changed while the dialog is open cannot skip the check, and unticked only where the setting is on, so a shell before mariadb-shell-plugins #204 deploys as before; such a shell, which would drop the argument and deploy unchecked, has a ticked box refused by `MsmApi.deploySchema` (its `msm.deploy_schema` lists no `check_references`) with Update the MariaDB Shell; msm then refuses a deploy whose server lacks another schema's schema, table, view or key column the version's foreign keys or views name; `check_references` and `verify` go through `defined()`, not `given()`, which drops false: msm's default for neither is off), Verify After Deployment (mariadb-shell-plugins #232: msm compares the schema on the server with the version once deployed, report only; ticked, shown only where `canVerifyDeployment` - the tool lists `verify`, asked as the dialog opens beside the connections - and `verify: false` sent only unticked, so an older shell deploys as before), Check for Drift First (mariadb-shell-plugins #234: before an upgrade, under the update lock and before the backup, msm compares the deployment's catalog row with the live schema and with the release's version file, and refuses the upgrade where either differs, or where the check cannot run (no mariadb-lsp, version file missing); a first deployment is not checked. Shown only where `canCheckDrift` - the tool listing shows `check_drift`, and unlike `verify` an unknown listing is not risked, since an older shell drops the argument and upgrades unchecked; `MsmApi.deploySchema` refuses a ticked check on such a shell too. Starts as the project's `checkDrift` setting (`msm.get_project_information`) only where it is offered (`deployDefaults`' `checksDrift`), so a hidden box is never ticked; sent as `check_references` is: whenever ticked, unticked only against the setting, and only where the box was offered (`#deploy`'s `checksDrift`), so a box hidden on an unreadable listing does not turn the setting off. A drift refusal is the tool's error, shown in the dialog like any failure: its message names the objects and the `msm.compare_schema` call that lists them, and unticking the box deploys all the same. Where clean, the answer's `driftCheck` and a "Drift check:" sentence in `result` say so; the sentence shows in the dialog's output, `driftCheck` is not read). The answer is a typed dict, `{result, verification}`, read with `decodeObject` as its JSON text (an older shell's plain message reads as the string); `verification` (`status` verified / differs / failed, `version`, `objects` as `{kind, name}` with the PLURAL kinds of `compare_schema`'s diff, `DIFF_KINDS`) is left out of a no-op deploy and with verify off. On `differs` a warning names up to five objects (`#warnDrift`) with **Open Drift View**: the host's `openDrift` opens the schema's first diagram on the server and `ModelerPanel.compareDeployment` (see modeler-diff.md); a schema with no diagram there says so. Refreshes the tree and the language server's catalog after. **Stays open once done**, unlike the other dialogs: `submit` resolves to an `IMsmResult`, which the panel posts as `done` (`IMsmDoneMessage`: `Deployed <schema> <version> onto <server>.` and msm's output) instead of closing; the fields go read only (a `fieldset.msm-fields`, `display: contents`, carries `disabled`) and Close is the only button. A failure is shown in the dialog as before, which stays open to try again. |
| `mariadb.msm.openSchemaDiagram` | `*.msm.project`, a project row (`0_msm2_diagram@0`, with New Schema Diagram... `@1`), its Diagrams folder and diagrams | Open Schema Diagram...: the diagram viewer on one of the project's schema diagrams (a pick where it has several; a project without any offers New Schema Diagram...), saved through msm as it is changed; see [modeler.md](modeler.md). |
| `mariadb.msm.newSchemaDiagram` | A project row, its schema row, and its Diagrams folder (inline `$(add)`, before Open) | New Schema Diagram...: opens the Diagram Setup editor for a new diagram (its name offered as "Diagram 1", numbered past the names in use; a taken one is refused; paper, pages, description, section options), whose Create adds it with `msm.edit_schema_diagram`'s `create`, `tables: []` (left out, msm would place every table) and `createArgs` (only what is not the default), refreshes the view and opens the diagram to model on with the tool palette; see [modeler.md](modeler.md). msm makes the schema snapshot first where the script changed, so a brand-new project with no tables gets one too, and the palette's edits work at once. |
| `mariadb.msm.diagramSetup` | A diagram row (`0_msm@2`; not in the palette) | Diagram Setup...: the Diagram Setup editor of the diagram (name, description, paper, pages, section options); also the gear at the left of the viewer's toolbar. See [modeler.md](modeler.md). |
| `mariadb.msm.renameSchema` | A project row (`0_msm1_edit@1`) and its schema row (`1_edit@0`); not in the palette | Rename Schema...: `msm.rename_schema` (mariadb-shell-plugins, which needs mariadb-lsp's `rename_schema` edit op), for a project without a release only (the user's choice: databases deployed from a release keep the old name; a migrating rename of released projects is to come as msm's `migrate`, filling the answer's `migration`, which the confirmation already lists). `src/msm/schemaRename.ts`, run on a host so it is tested without VS Code: `last_released_version` from `msm.list_projects` refuses at once (the item stays enabled: VS Code cannot grey out one row's item with a tooltip); a dry run without a name asks msm what does not depend on one (`released`, `restricted`, `lsp-missing`), then the name, a dry run with it (`invalid-name`, `same-name`, `folder-exists`), a modal confirmation saying what changes, then the editors open on the project's files are saved and closed (`projectEditors.ts`: left open, they would show the old files as deleted; one that will not save stops the rename before anything closes; the snapshot update their saves set off is cancelled, `projectWatchers.cancel`, as it would run in the folder msm moves) and the open viewer is closed, then saved (`ModelerPanel.close`: closed first, so no change comes in after the save), the rename runs as an action of the Actions tab (`msmAction`, `renameWords` / `renameSummary`: `Renamed the schema <old> to <new>`, its files and the new folder; the dry runs are not ones; an answer `allowed: false` to the real rename is a failure), and what is kept per project folder follows `project_path` (msm moves the folder only where it still has msm's name): the diagrams' views (`DiagramViews.moveSource`), the rows left open (`MsmProjectsTreeProvider.projectMoved`, `ExpandedRows.rename`), the source dropped; the editors open again in their groups on the files' new paths (`movedFile`: the new folder, a name that started with the schema's starting with the new one), then the viewer on its diagram, so the tabs keep their order (they open again even where following the folder fails); msm's `warnings` (dependents, dynamic SQL, dev servers) are shown. **Linking projects follow** (msm's `dependents`, mariadb-shell-plugins #209; empty from an older shell): each project linking to the renamed one (a linked `schemaDependencies` entry) has its link, SQL qualifiers, diagrams and current snapshot changed by msm, in development only. The confirmation lists them with their file counts (`renameDetail`); their editors and viewer are saved and closed after the project's, from the dry run's list (`closeEditors` cancels their pending snapshot updates too, which msm's writes set off again; every folder still there is looked at again once the rename ends, so one msm did not write, a failed rename or a project that could not follow, keeps its update), and opened again in place after it, also where the rename no longer lists one; the watchers read their changed files again (`projectChangedOnDisk`), as for any msm write; their `warnings` (releases naming the old schema, a project that could not follow) join msm's, prefixed with the folder (`renameWarnings`); the summary counts them. msm picks them the same way for the dry run and the rename, so only a project that came to link while the confirmation was open is not closed first: VS Code's own conflict handling covers an editor with unsaved changes there. A failed rename (or a viewer that would not close) opens the editors and the viewers where they were. An older shell's unknown tool reads as "update the MariaDB Shell". |
| `mariadb.msm.renameSchemaDiagram` | A diagram row (`1_edit@0`; not in the palette) | Rename Schema Diagram...: asks for the new name (`diagramNameProblem`, shared with New Schema Diagram: empty, `schema_definition` (the snapshot row's) or another diagram's in any case are refused; a case-only rename is one), then `ProjectModelSource.renameDiagram`: saves what waits, `msm.edit_schema_diagram`'s `rename` (one write, pictures kept: get + set + remove would lose them, `edit_schema_diagram`'s `set` keeps pictures only under the same name), changes made meanwhile follow the name. Its kept view moves (`DiagramViews.rename`), the tree refreshes, an open viewer follows (`ModelerPanel.renamed`). Needs the msm tool; without it msm's unknown-tool error is reported. |
| `mariadb.msm.deleteSchemaDiagram` | A diagram row (`1_edit@1`; not in the palette) | Delete Schema Diagram...: a modal confirmation, then `ProjectModelSource.removeDiagram`: drops the diagram's pending save and draft (either would make it again), `msm.edit_schema_diagram`'s `remove` after a save under way. Its kept view goes, the tree refreshes; an open viewer follows (`ModelerPanel.removed`): it closes where that was its last diagram (a model read with none is an error), else reads the model again, showing the first diagram where the shown one went. |
| `mariadb.msm.updateSchemaSnapshot` | A project's schema row (inline `$(refresh)`, and its menu) | Update Schema Snapshot: `msm.update_schema_definition`, then the view and the project's open viewer read it again. Hidden from the palette. |
| `mariadb.msm.importSchemaReference` / `refreshSchemaReference` | A project's schema row / a stored reference's row (menu) | Import Schema Reference... / Refresh Stored Reference...: `msm.import_schema_reference` from a connection picked (`referenceImport.ts`, see [object-details.md](object-details.md)). Hidden from the palette. |
| `mariadb.msm.removeReferencedSchema` | A referenced schema's row (menu) | Remove Referenced Schema...: `msm.set_project_settings` with `preview: true`, a modal listing its effects, then the real call (`referenceRemoval.ts`, see [object-details.md](object-details.md)). Hidden from the palette. |
| `mariadb.msm.compareSchema` / `clearSchemaDiff` | A project's row (inline and menu: its own schema; Clear Diff all its schemas') and its schema row and a referenced schema's row (menu); Clear Diff once compared | Compare With... / Clear Diff: `msm.compare_schema` (`reference` for a referenced schema), the rows marked by `ProjectDiffs` (`schemaCompare.ts`, see [modeler-diff.md](modeler-diff.md)). Hidden from the palette. |

From the palette, create starts in the first workspace folder (or home),
and the others ask for the project folder with a folder picker. The old
MySQL Shell extension (`gui/extension/src/MsmCommandHandler.ts`) did the
first four with input boxes one after another; Deploy is new.

## Decisions

- **Every operation is an action**, the project read included (the user's
  request): `ActionGroup` puts a run row with a row per call under it,
  each showing the call (`msmCall`, through `callArguments` as every
  other call: `msm.prepare_release(version=0.0.1, next_version=0.0.2)`)
  and, once done, what it came to; `ActionGroup.run` ends the whole as its
  steps went. A whole whose only step is worded as it is (`msmAction`,
  one call) is that step's row alone (`#showAlone`, a statement row: the
  call while it runs, then what the whole came to and what the call did):
  its child only said the parent's message again (the user: "we should
  remove those child nodes"). A failed one keeps its child, the error
  with the call under "<doing> failed" (the user: "the errors still can
  be a child node"). Reading a project is "Read MSM project <folder>" with one
  step, `msm.get_project_information`, which lists the released versions
  and deployment scripts too (mariadb-shell-plugins #140; msm has no
  separate version tools, and a shell whose answer lacks
  `releasedVersions` is refused with Update the MariaDB Shell). Its
  `missingDeploymentScripts` and `unreleasedDeploymentScripts` go to Deploy
  Schema's form check (`deployProblem`), as `msm.deploy_schema` refuses
  while either is non-empty. File work is filed under General Actions;
  a deploy under its connection, with `db.connect` as its first step.
- **A deploy runs on a session of its own** (`MSM Deploy <n>`, numbered as
  deploys may overlap), closed once it is done however it went, never on
  the tree's `UI Backend`: a deployment script can run for half an hour,
  a backup dump first, and changes the session's schema, which the
  Connections view and completion would otherwise wait behind and see.
- **What the work wrote is shown once its dialog closed** (`#afterwards`):
  a file that cannot be opened is a notification of its own, not the work
  failing - the work was done, and doing it again would be refused. A new
  project is read back the same way, as an action of its own ("Read the
  new MSM project ..."): the creation is done once the folder is.
- **A deploy has the tree and completion read the server again however it
  went**: a script that failed partway may have made the schema already,
  or a backup been loaded back.
- The `~` of a typed target folder is the home folder, as the plugin reads
  it (`expandHome` in `src/webview/dialogPanel.ts`, which `pickFolder`
  also applies where Browse starts); a relative one is the server's to
  resolve, so it is not checked.
  Versions with leading zeros are refused: the plugin names a release's
  files by the version text. A
  failure ends the group failed, brings the panel up on it
  (`showActions`), and is shown in the dialog.
- **Lists of versions come from `structuredContent`**: the version tools
  answer with a list of `[major, minor, patch]`, which the text items
  flatten, so `decodeList` reads the structured result where one is sent
  (see the wire format in [shell-and-mcp.md](shell-and-mcp.md)).
- **A project is read before each dialog**, its information first (it says
  whether the folder is a project at all), then its releases and its
  deployment scripts side by side. The information dialog's buttons go on
  with the project as read, not reading it again.
- **The dialog checks what the plugin would refuse**, beside its field,
  before calling it: a version below the last release, a next version not
  above it (unless staying), a version released or scripted already
  (unless replacing), a project folder that exists, a target folder that
  does not. The schema-name rule (basic Latin, digits, `$`, `_`; not digits
  only; 64 at most) is checked here too: a shell whose bundled plugin
  predates mariadb-shell-plugins #67 has `check_mysql_identifier` inverted
  (it checks only when special characters are allowed, so `123` passes
  it), and even a fixed one says so only after a round trip.
- A problem shows once its field is typed into, or for all on the button;
  a problem with no field (nothing released yet) at once.

## Known gaps

- **Releasing under another version than the development one** broke the
  schema's version in msm_plugin before mariadb-shell-plugins #67 / #68:
  `prepare_release(version='1.0.0')` on a 0.0.1 development script left
  `SELECT 0, 0, 1` in the released script's `msm_schema_version` view, so
  the deployed schema reported 0.0.1 and any later update was refused
  ("version 0.0.1 cannot be updated"). Fixed there (the release keeps the
  template's section 910); a shell whose bundled plugin predates it still
  has it. The dialog defaults to the development version, which works with
  either; the UI test keeps to it.
- The MCP tools take no `substitutions`, so a project declaring them cannot
  be deployed from here; `msm.set_development_version` is not offered.
- A drift refusal offers no button for the `msm.compare_schema` calls its
  message names; the extension matches none of msm's drift texts.
- The scripts the plugin writes still carry MySQL settings
  (`utf8mb4_0900_ai_ci`, `NO_AUTO_CREATE_USER`); MariaDB 12.3 accepts them.
- Rename Schema guesses where an open file went (`movedFile`: a name
  starting `<schema>_` or `<schema>.` takes the new name). A user file named
  so (`shop_notes.md`) that msm leaves alone is guessed wrong, and its
  editor stays closed. The fix is msm answering a `{from, to}` list of what
  it renamed, to ask of mariadb-shell-plugins; its `files` lists only the
  files written, not unchanged ones.
- Rename Schema matches editors to the project by a case-sensitive path
  prefix; on Windows VS Code's `fsPath` lowercases the drive letter, which
  msm's path may not. Unconfirmed.
- A listing of MSM Projects under way while a rename finishes may prune
  the rows `projectMoved` just moved, with the old list: their open state
  is lost. A narrow window; the fix is in `#list`'s pruning.

## Tests

- `src/test/mcp/msmApi.test.ts` (the answers of a real `--gui` server,
  word for word; the list tools' arguments and decoding), `src/test/mcp/protocol.test.ts` (`decodeList` with a structured result).
- `src/test/tree/msmProjectsTreeProvider.test.ts`: rows and their order,
  descriptions, colors, files, drag and drop, rename, collapsed folders,
  `getParent`.
- `src/test/msm/msmFields.test.ts`, `msmCommands.test.ts` (through the
  dialog panel: calls, every action row, failures, Browse, the palette; the
  list's commands, the file dialogs, Edit), `msmPackage.test.ts` (the
  submenu's `when` clauses judged per folder, the view's toolbar and row
  menus).
- `webview/test/MsmDialog.test.tsx` (the Schema Objects page too);
  `msmCommands.test.ts`' "New MSM Project from Schema" (sessions,
  arguments, refusals, warnings, a cancelled task).
- `src/test/msm/shellHome.ts`: what the msm e2e tests share, `makeShellHome` (a temporary shell configuration home with the plugins checkout and mariadb-lsp; `allowProjects` for an agent's server), `addToSection140` and `hashOf` (an edit answer's snapshot hash, for the next edit's `baseHash`).
- `src/test/msm/msmFolding.e2e.test.ts` (opt-in, `MARIADB_SHELL_E2E` and `MARIADB_LSP`; skipped where `lspEditOps.fold_migration` is not true): after a first release, four msm.edit_schema calls (add a column, change its type, add another, drop it) and a second release, whose update script's Section 240 holds the one folded ADD COLUMN under one `folded:` comment.
- `src/test/msm/msmDeployVerify.e2e.test.ts` (opt-in, `MARIADB_SHELL_E2E` and `MARIADB_LSP`, `mariadbd` on the PATH; skipped where `msm.deploy_schema` lists no `verify`): deploys onto a sandbox - verified, then `differs` naming a table changed by hand before the next version, then no verification with verify off - and the drift view's comparison finds that table. The e2e tests share `freePort` from `src/test/helpers.ts`.
- `src/test/msm/schemaRename.e2e.test.ts` (opt-in, `MARIADB_SHELL_E2E` and `MARIADB_LSP`, needs mariadb-shell-plugins #209): Rename Schema through a real shell on a project another links to (an FK into it); the linking project is listed, closed and opened again, and its link and qualifiers name the new schema.
- `src/test/msm/schemaRename.test.ts`: Rename Schema's flow on a recording
  host (refusals before and after the name, the confirmation, editors and
  viewer closed and reopened, a late refusal and a failed follow-up, the
  action's words), and `movedFile`.
- UI: `ui-test/tests/11-msm-diagrams.test.ts` renames the schema with its
  diagram open, from the schema row and back from the project row, and
  the same name doing nothing; `09-msm` has Rename Schema refused on its
  released project before a name is asked.
- UI: `ui-test/tests/10-msm-projects.test.ts`, in suite `msm` before
  `09-msm`, whose create lists its project, see ui-tests.md.
- UI: `ui-test/tests/09-msm.test.ts`, suite `msm` (`npm run ui-test:msm`):
  create, the duplicate refused, the information, a release, a second one
  refused, the deployment script, the deploy onto the suite's sandbox (its
  table in the Connections view; backup unticked, as a new schema has
  nothing to dump), and an unreadable project reported (its
  `msm.project.json` moved aside, then back). The
  suite's VS Code opens `files/workspace` (`WORKSPACE_FILES` in
  `ui-test/run.ts`, passed as `--open_resource`; opening a folder later
  would reload the window); the Explorer helpers are `explorerItem`,
  `explorerSubmenuEntries`, `explorerMenuAction`, `openExplorerDialog`.
