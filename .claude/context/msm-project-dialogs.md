# MSM: the New and Edit MSM Project dialogs

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md); the rest of MariaDB
Schema Management, the MSM Projects view and the other dialogs, is in
[msm.md](msm.md).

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
