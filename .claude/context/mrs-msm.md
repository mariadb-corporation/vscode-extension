# REST in MSM projects

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md); the MariaDB REST
Service as a whole is [mrs.md](mrs.md), the MSM Projects view
[msm.md](msm.md).

The user's request: a project's REST service, schemas and objects made
with the very same dialogs as a server's, written to MSM Section 180 of
its development script, sharing the editors and re-implementing as little
as possible.

- **Section 180 is found by its banner**, read by the grammar msm writes
  and reads: mariadb-shell-plugins `msm_plugin/docs/script-format.md`,
  "Section banners" (column 0, a three-digit id, `:` then a blank or the
  line's end, description lines `--` then a blank or the line's end, a
  closing line of `#` only). Lines break at `\r\n`, `\n` or a lone `\r`,
  as msm (Python's text mode), lsp-server and VS Code count them: the
  pattern and `lineOf` both build on `LINE_BREAK` in `src/text.ts`, so
  msm's line numbers in errors and the REST rows' lines agree.
  `src/msm/scriptFormat.ts` follows msm's `lib/script_format.py`:
  `sectionBanners` lists the banners, and `scriptSections` gives each
  section's body, refusing what
  msm refuses (an id twice; ids that do not ascend, except in a deployment
  script, told by its first section being 003) with msm's own messages as
  a `SectionError`. `restSectionOf` (`src/msm/developmentScript.ts`) takes
  Section 180 from it, so on such a script the MSM Projects view's REST
  rows fail with msm's message in a notification, and the diagram's REST
  figures go, the message in the log. msm's `tests/fixtures/sections/` is
  copied into `src/test/fixtures/sections/` (see its `ORIGIN.md`;
  `.gitattributes` keeps the CRLF case CRLF), and `scriptFormat.test.ts`
  runs every case: a grammar change goes into msm first and is copied from
  there. The script is read as it is, not normalized, so the offsets
  stay its own. A banner may only start a line, and that is checked in
  the pattern (`(?<![^\r\n])`, no `m` flag), not after matching: dropping
  a match that does not start a line drops the text it took with it, and
  a banner right after an indented one is lost (the fixture
  `banner_after_an_indented_one`; msm had that bug, fixed in
  mariadb-shell-plugins #156).
- **One set of commands and dialogs.** `addService`, `addSchema` and
  `addDbObject` (the handler of `MRS_ADD_OBJECT_COMMANDS`, one command per
  kind) take a project's row too (`projectPath` on the node) and
  ask `IMrsCommandsHost.projectRest` for the project as an `IRestSource`;
  a server's rows get `liveRestSource`. The dialogs' code is unchanged but
  for `forScript` on their contexts (`IScriptContext`).
- **`forScript`** makes every statement `CREATE OR REPLACE` (`createRest`),
  the REST service's too: msm's deployment script runs Section 180 on every
  deploy, first install and update alike. mariadb-shell #137 updates what is there in place, for
  every REST object type: the service, schema or object keeps its id, a service its
  schemas, content sets, roles and auth app links (ADD links what is not
  linked; links not named are kept), a schema its objects, an object its
  grants; an option left out goes back to its default, the script being
  the source of truth. An older shell deletes and re-creates. No `USE REST
  SERVICE` (a script has no session; the service dialog hides its Default
  flag), and a view with no column known (a project view without a column
  list) gets no field list, which the server fills.
- **A CREATE leaves defaults out** (`newServiceOptions`, `newSchemaOptions`,
  `objectOptions` with `create`), as a clause written out pins what would be
  inherited; only the authentication is always written. A service without
  `OPTIONS` gets the shell's `DEFAULT_SERVICE_OPTIONS`, so no options are
  `OPTIONS {}`, and a script's statement that had no clause keeps none
  (`defaultOptions`). An ALTER
  writes all of them, as one left out keeps its value; `ITEMS PER PAGE DEFAULT`
  takes an object back to the page size of its REST schema (`paged`).
- **The Cache Time field** (views only) is the `CACHE` / `NOCACHE` clause:
  `objectDefaults` takes `result.cacheTimeToLive` out of the options shown,
  `parseCacheTime` reads the field. Empty writes no clause: a CREATE then
  inherits, or gets the shell's 1 second. An ALTER keeps the time the view has,
  new `OPTIONS` or not (only `MERGE OPTIONS` with a null would remove it), so
  the dialog refuses to clear it there (`cached`); a script's `CREATE OR
  REPLACE` can.
- **In place never prunes**: what a new version removes from Section 180
  stays on servers deployed before, unless a `DROP REST ... IF EXISTS` /
  `REMOVE AUTH APP ... IF EXISTS` says otherwise. The user's decision:
  msm writes them, as for removed routines (#106's Section 260) - a new
  update-script Section 280 (Removal of REST Endpoints) that
  a release (`msm.run_release_action`) fills from the previous release's Section 180, run for
  every updatable version in a new deployment Section 380 before Section
  180, a drop of what the target defines again commented out. A removed
  service also lists the drops of its schemas, objects and auth app links,
  and a removed schema those of its objects, so a service or schema
  defined again by a later version loses what it no longer has. Only a
  service or schema Section 180 creates is dropped, not one it only names
  with ON SERVICE. A REST schema a release moves to another database
  (which mariadb-shell #137 refuses in place while it has objects) is
  dropped with a conditional `DROP REST SCHEMA IF EXISTS ... FOR DATABASE
  <old>`, a no-op on servers already moved; its objects then get new ids.
  mariadb-shell-plugins #112, which reads Section 180
  through mariadb-lsp's outline (lsp-server #39: `rest_auth_app_links`,
  `rest_current_schema`, `rest_declared`). The extension writes nothing
  for it.
- **Writing** (`extension.ts`, `writeRestStatements`): msm's
  `msm.set_schema_statements(statements, base_hash, replaces)`
  (mariadb-shell-plugins, agreed 2026-11-12, as `msm.set_rest_statements`
  until msm took schema and REST statements in one tool, 2026-11-28; user's decision: "only the
  MSM project should know where exactly in the MSM project to add/modify
  them"). The extension sends each CREATE the dialog built, each naming
  its service and schema (`ON SERVICE ... SCHEMA ...`), against the
  snapshot's `source_hash` (`restBaseHash`, made first where there is
  none); msm places it - an item the section creates replaced where it
  stands, its later ALTERs gone but for auth app links, a new one after
  its siblings or parent, in the section's breakout file where it has one
  - writes CREATE OR REPLACE, self-checks through mariadb-lsp's outline
  (`rest_statements`, lsp-server PR #43: every statement of each REST
  item) and makes the snapshot again. Through `ProjectModelSource
  .setRestStatements`, after the diagrams' waiting saves and in turn with
  their edits, as an action of the General Actions; then
  `snapshotUpdated`. An editor with unsaved changes on the script is
  refused (msm writes the file on disk). A MariaDB Shell without the tool
  (`isUnknownTool`) gets a message to update it, and one whose
  mariadb-lsp has no `rest_statements` gets msm's own. The extension
  parses no REST SQL to place a statement.
- **A project service's REST client SDK** (the user's request: the
  Connections view's SDK export on the MSM Projects view too): Dump REST
  Client SDK Files... on a `mariadbMsmRestService` row runs the same
  `exportServiceSdk` and dialog (the service URL defaults to the
  `mrs.restDaemonUrl` setting, as the project's service is on no
  server). `exportServiceSdk` and Rebuild resolve an `ISdkTarget` once
  (its daemon URL, its dump, what shows it): `#liveSdkTarget` (the
  metadata schema's USE, `rest.dump_sdk_service_files`) or
  `#projectSdkTarget`. Saved, a project's calls
  `msm.dump_rest_sdk(schema_project_path, service, directory, options)`
  (mariadb-shell-plugins #129; options are `rest.dump_sdk_service_files`'s
  keys, `{}` regenerating from the folder's) through
  `IProjectRestSource.dumpSdk` and `ProjectModelSource.dumpRestSdk` (not
  waiting for the diagrams' saves: the SDK reads no diagram), an
  action of the General Actions in turn with the diagrams' edits, its
  detail the files written and msm's `warnings` (a field whose type fell
  back to `@DATATYPE` / `text`), which no notification repeats (`sdkDetail`).
  msm builds the SDK from mariadb-lsp's outline of the script on disk
  (`rest_object_details`, `rest_settings`, and `column_types` for the
  server-normalized types, lsp-server #52) and its snapshot, with the
  same generator as the live dump: no REST SQL is parsed here or by a
  regex there. A REST VIEW over a database view gets `@DATATYPE` / `text`
  types with a warning until mariadb-lsp reports a view's output columns.
  An editor with unsaved changes on the script is refused
  (`refuseUnsavedScript`), and so is a project with no development script
  (one a folder's options name that moved or is gone) before a model
  source is made for it. A shell without the tool gets "update the
  MariaDB Shell" (`isUnknownTool`); a too old mariadb-lsp is msm's own
  ToolError. With no `header` option the files get none (the templates
  carry MariaDB plc's line). The folder's `mrs.config.json` keeps `msmProject {path,
  service}` (`path` relative to the folder where it can be; `serviceId`
  null), and **Rebuild MRS SDK** reads it (`rest.get_sdk_options`,
  `msmProjectOf` in `projectRestSource.ts`) to write such a folder again from the project with `{}`
  and no connection, the dispatch kept here, not in rest_plugin. A live
  dump into the same folder drops `msmProject`, so Rebuild goes back to
  the server. `msmStatements.e2e` dumps a project's SDK through the real
  tool and reads the folder's options back as Rebuild does; the
  `11-msm-diagrams` UI test dumps one from the view.
- **Deleting** a project's REST service, schema or object: the Connections
  view's Delete commands on the MSM Projects rows, confirmed, then a
  `DROP REST SERVICE|SCHEMA|VIEW|PROCEDURE|FUNCTION` (`dropServiceSql`,
  `dropSchemaSql`, `dropObjectSql` of `restSql.ts`, built by `mrsCommands.ts`;
  paths quoted as the dialogs' CREATEs; an object's type from its row)
  through `msm.set_schema_statements` (`IProjectRestSource.drop`,
  `dropRestItem`; msm's notes on it come as `rest_notes`, merged into the
  notes shown). One DROP per call: msm refuses two drops of the same REST
  item in one call. msm removes every statement
  of it and of what is on it, their leading comments too, and writes no
  DROP (a release's Section 280 drops it from servers); an item the
  section only names keeps it, with a note shown. Gated as writing is.
- **Opt-in end-to-end**: `src/test/msm/msmStatements.e2e.test.ts` runs a
  real shell (a mariadb-shell-plugins checkout linked in: `MARIADB_SHELL_PLUGINS`,
  else the one next to this repository, as `mrsShell.e2e`) on a new
  project: REST items added, replaced, renamed and deleted, schema objects
  added from msm's templates and replaced, a mismatched `expect` refused
  with the file untouched. `MARIADB_SHELL_E2E=<mariadb-shell>
  MARIADB_LSP=<mariadb-lsp> npx vitest run msmStatements.e2e`. It and
  `msmConcurrent.e2e` write their tables below the line that closes
  Section 140's banner (`-- ###`): msm's banners are line comments, and
  text spliced in elsewhere (a search for `*/` lands in the license
  comment) is refused as a banner msm and mariadb-lsp read differently. msm's MCP
  tools take mariadb-lsp from `mcp setup --lspPath` (the test runs it in
  its own shell home), else the one next to the shell, never from a tool
  argument: a shell whose bundled lsp is older than the plugins is
  refused.
- **The source of a project**: auth apps are `BUILT_IN_AUTH_APPS`
  (MariaDB, MRS), as every metadata has them. A click on a REST row opens
  the script on its statement.
- **Editing a project's REST object** (the user's request: Edit REST
  Object... on its MSM Projects row and in its figure's hamburger menu,
  opening the dialog as Edit Table opens the table editor): the same
  `editDbObject` and dialog. `object()` reads the object from
  **mariadb-lsp's outline** of the development script on disk
  (`IProjectRestHost.restOutline`, `LspEdit.outline`), never from a parser
  here (see "SQL is parsed by mariadb-lsp, never here" in
  [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md); a TypeScript parser written
  for this was deleted). The details are lsp-server's feature
  `rest_object_details` (lsp-server PR #41): on each
  `rest.services[].schemas[].objects[]`, `class`, `crud`, `fields`
  (Field: `name`, `column`, `reference {schema, table, fields}`,
  `options`, `datatype`, `json_schema`), `parameters`, `results`,
  `enabled`, `requires_auth`, `items_per_page`, `comment`, `media_type`,
  `media_type_autodetect`, `format`, `auth_procedure`, `options`,
  `merge_options`, `metadata`, `force`, and the database object unquoted
  (`object_schema`, null where unqualified, and `object_name`); the last
  of a repeated option wins.
  A binary whose `outline --features` lacks it gets the edit refused with
  a message; so does an object with `merge_options` (a patch the dialog
  would save as the whole). `restOutline.ts` maps them
  (`objectStatementOf`, `outlineRestObject`) to what `SHOW CREATE REST ...
  FORMAT=JSON` reports (`storedMappings`: the columns a block leaves out
  stored disabled, a reference's join the foreign key to the table it
  names, from the snapshot; `listedObjectOf`, `storedObject`); `force` is
  not kept. The database schema is the object's own, else its REST
  schema's (`schema`). A REST VIEW serves a table or a view
  (`restColumns`). `restObjectOutline.e2e.test.ts` (opt-in,
  `MARIADB_LSP=...`) reads objects written in another notation through the
  real outline, saves them with the dialog's `objectStatements`, and has
  mariadb-lsp read the result the same (but for the authentication, which
  the dialog always writes out). Finding a figure's object (`objects()`) and the tree still
  go through `restScript.ts` (debt), which knows the same authentication
  defaults as the outline's `storedSchema` and `storedObject`. Saved, a script's object is `CREATE OR REPLACE`
  (no ALTER: `objectSql` with `forScript`); a renamed one is sent with
  `replaces` (its old paths), and msm puts it where the old one stood
  (where the script creates what it now names, that is replaced and the
  old removed). The
  figure's entry (a project's diagrams only, `onEditRestObject`) posts
  `editRestObject` with its paths, which `editProjectRestObject` finds
  through `objects()`.
- **Editing a project's REST service or schema** (the user's request: the
  dialogs Add already uses, sharing the code with the Connections view's
  Edit): `editService` / `editSchema` take a project's row too and run the
  same `#serviceDialog` / `#schemaDialog`, the source's new `service()` /
  `schema()` reading what is stored (a server's from its lists, a
  project's from mariadb-lsp's outline: feature `rest_settings`, agreed
  with lsp-server 2026-11-12, lsp-server PR #42 stacked on #41 - `enabled`,
  `published`, `protocol`, `comment`, `auth_path`, `auth_redirection`,
  `auth_validation`, `auth_page_content`, `options`, `merge_options`,
  `metadata`, `request_path`, `developers` on a service; `enabled`,
  `requires_auth`, `items_per_page`, `comment`, `options`, `merge_options`,
  `metadata` on a schema; null where not written, folded as the shell
  does: CREATE OR REPLACE resets what it does not write, ALTER changes what
  it writes; `storedService` / `storedSchema` in `restOutline.ts`). A
  project's linked auth apps are the outline's (none without the feature).
  `IProjectRestHost.restOutline(feature)` checks the binary's features.
  Saved in a script, `serviceStatements` / `schemaStatements` write `CREATE
  OR REPLACE` again (no ALTER), which replaces the statement where it
  stands; a service's unlinked apps get `REMOVE AUTH APP ... IF EXISTS`
  (the links a CREATE OR REPLACE does not name are kept). A rename, or a
  schema moved to another service (`existingService`), is refused: the
  statements created on it name its path. MERGE OPTIONS (`merge_options`,
  true only for an ALTER on what the file does not declare) is refused.
  mariadb-lsp matches services ignoring quotes and spacing in developers
  and request path (`mike, \`anna\`@/svc` is `anna,mike@/svc`); its `path`
  stays as first written, so `outlineRestService` accepts that or the
  dialog's `developers@request_path`. msm matches the saved statement to
  the one there the same way (`rest_paths.path_key`).
  `restObjectOutline.e2e.test.ts` round-trips objects, services and
  schemas through the real outline (`MARIADB_LSP=...`).
- **The tree**: a project's **MariaDB REST Service** row below its schema
  (`restRoot`, `mariadbMsmRestRoot`, Add REST Service... inline and in its
  menu), its services, their REST schemas and objects looking as a
  server's (`serviceLook` / `schemaLook` / `objectLook` of
  `mrsTreeItems.ts`, which `MrsTreeItem` uses too), with context values of their own
  (`mariadbMsmRest*`, no server menus); a double-click, or the row's
  Open Definition button, opens the script on the statement (see
  [object-details.md](object-details.md)). Read with `IMsmProjectsHost.restDefinition` once per refresh.
- **Checked end to end** with the shell (26.11.1) and mariadb-lsp: msm
  makes the snapshot of a script with these statements in Section 180.
  Not yet checked: deploying such a script, i.e. the REST SQL run by the
  shell.

## REST objects on a project's diagrams

A REST object row of the MSM Projects view goes onto the project's
diagram shown by a drag or its **Add to Diagram** (`mariadbMsmRestObject`,
`0_msm@0`), as a `RestObjectFigure` (drawn upright: see
[modeler-figures.md](modeler-figures.md)). A drag carries
`mariadb-schema-object:/rest/<service>/<schema>/<object>?project=...`
(`IRestObjectRef`, `DiagramObjectRef`; `restObjectRefOf` on a row). The
figure keeps paths only: what it shows is read from Section 180 by the
extension (`restObjectDefinitions`, through `ProjectModelSource.restObjects`
and the host's `restObjects`), sent in the `load` (`model.restObjects`)
and again after a save of the script that did not make the snapshot
again (a dialog's save is one; `ModelerPanel.restChanged`, posting a
`restObjects` message only where they changed,
`EerFigureSet.replaceRestObjects`). Paths are matched by
`showsRestObject` (`modelFormat.ts`), a drag's URIs made by
`objectUriList` for both kinds of row. msm (mariadb-shell-plugins #113) keeps the figure, its layout never moves it and keeps
`width x depth` clear (20 where `depth` is missing), and
`reconcile_diagram` drops one whose (service, schema, object) the
msm-schema/1 snapshot's `rest` member (mariadb-lsp's outline:
`rest.services[].path`, `.schemas[].path`, `.objects[].path`, as Section
180 writes them) no longer has, compared case-insensitively without
quotes; a snapshot from a mariadb-lsp before lsp-server #39 (services
without `declared`) keeps every REST figure. The viewer does not read
that member: the outline has no field lists, so Section 180 is parsed for
them anyway, and is the one source of what a figure shows, a gone
object's figure saying so.
