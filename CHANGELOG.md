# Change Log

All notable changes to the "mariadb" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

### Added

- **The REST object dialog has a Cache Time.** It says how long the
  responses of a REST view may come from the REST Daemon's cache: pick
  OFF or a time from 1s to 30s on the Settings tab, or type the seconds.
  Until now it could only be set as `cacheTimeToLive` in the options. A
  new view without one gets that of its REST schema, or 1 second.

### Changed

- **Needs the MariaDB Shell released together with it.** The shell's MCP
  server has fewer tools now, merged and renamed, and the extension calls
  the new ones: an older shell does not have them, and an older extension
  does not work with the new shell. Update both.
- **REST views are now called JSON-Relational Duality Views**, not REST data
  mapping views. The tab of a view in the REST object dialog is
  **JSON-Relational Duality**, and the REST SQL is
  `CREATE REST JSON RELATIONAL DUALITY VIEW`, or `CREATE REST VIEW` as
  before. `DATA MAPPING` before `VIEW` is no longer accepted, so change it
  in the scripts of your MSM projects.
- **New REST services, schemas and objects leave their defaults out.** The
  REST SQL of the dialogs wrote every setting, such as
  `ITEMS PER PAGE 25`, which kept a REST object from following the page
  size of its REST schema. It now has only what differs, on a server and
  in an MSM project. The Items per Page field of a REST object is empty
  when it has that of its REST schema, and clearing it goes back to that.
- **New REST services no longer get the option `includeLinksInResults`.**
  The REST Daemon never read it. Results have no navigation links by
  default now; `{"result": {"includeLinks": true}}` adds them.

### Fixed

- **Editing a REST object of an MSM project no longer makes it public.**
  An object whose statement has no authentication clause requires
  authentication, but the dialog showed that it did not, and saving it
  wrote `AUTHENTICATION NOT REQUIRED`. Its icon in the MSM Projects view
  did not show that either.
- **Editing a REST view of an MSM project keeps its `CACHE` clause.**
- **New sandboxes no longer start on a release candidate.** The New
  Sandbox dialog starts on the newest GA MariaDB Server release, and its
  list names a preview or release candidate as MariaDB does, such as
  "13.2.1 RC". It can still be picked.
- **Dump REST Project no longer writes over what is there.** It asks
  before it replaces a ZIP file, and asks for another place where the
  folder picked is not empty.

### Removed

- **The connection editor no longer offers `mysqlx`.** MariaDB Shell
  has no X Protocol, and it now refuses a `mysqlx://` URI as soon as it
  reads one, so a connection saved with that scheme could never open.

## [26.12.3] - 2026-12-25

### Added

- **Deploy Schema can check for drift before an upgrade.** Tick
  **Check for Drift First** and the upgrade is refused, before anything
  is backed up or run, where the schema on the server was changed since
  its version was deployed, or that release's file since. The message
  names the objects that differ; untick the box to deploy all the same.
  The box starts as the project's `checkDrift` setting. A first
  deployment is not checked. Needs a MariaDB Shell whose
  `msm.deploy_schema` takes `check_drift`, and the MariaDB SQL language
  server; with an older shell the box is not offered.
  Edit MSM Project's Project tab sets it: **Check for Drift Before an
  Upgrade**.

- **Deploy Schema verifies the deployment.** Once a version is
  deployed, the schema on the server is compared with it, and the
  dialog's result says whether they match. Where they differ, a warning
  names the objects and offers **Open Drift View**: the schema's diagram
  on the server, showing its deployment's diff against the server's
  objects now. The deployment stands either way. Untick **Verify After
  Deployment** to skip it. Needs a MariaDB Shell whose
  `msm.deploy_schema` verifies; with an older one the box is not
  offered, and deploys are as before.

- **Git's marks on an MSM project's files, as a setting.** The files
  below a project in the MSM Projects view carry git's color and letter
  again, as in the Explorer, but only where the file is in a git
  repository that VS Code has open; a project in no repository shows no
  marks. Turn them off with **MariaDB > Msm: Show Git Decorations**
  (`mariadb.msm.showGitDecorations`).

- **A release folds the table editor's Saves.** Each Save of a project's
  table adds its statements to the pending update script; Prepare
  Release now folds them where that is safe, so a column added by one
  Save and changed by the next is one `ADD COLUMN` with the final
  definition, not an ADD followed by a MODIFY that copies the whole
  table. A column, index or foreign key added and dropped again leaves
  nothing, and two changes of one column are the last one. Needs a
  MariaDB Shell whose language server folds; an older one writes the
  release as before.

- **The dialogs' SQL is coloured.** The SQL shown read only - the
  table and schema editors' SQL Preview, the result view's Preview SQL,
  the New <Object> form, a REST object's data mapping view and Object
  Details - is coloured by the MariaDB SQL language server, in the
  colour theme's colours, with brackets coloured by depth.

- **Rename Schema follows the projects that link to it.** Renaming an
  MSM project's schema also updates the development scripts of the
  projects that reference it as a linked project. The confirmation
  lists each of them with its file count; their open editors and
  diagrams are saved and closed around the rename and opened again.

- **Connections are typed to find them.** Deploy Schema's Connection
  and the Copy dialogs' Target Connection are boxes that filter the
  list under them as you type, so a long list of connections stays
  usable. Each entry shows its address, its caption small under it, and
  tags beside it: its scheme, so `mariadb+ssh` is told from `mariadb`,
  and MCP where it is in the shared MCP list. Each word typed has to be
  in the address, the caption or a tag: `ssh localhost 3310` finds the
  tunnelled connection to `localhost:3310`. A server in both lists is
  offered once.

- **An MSM project's menu reads in steps.** Edit MSM Project and
  Rename Schema follow the release and deploy commands, then Open and New
  Schema Diagram come after a separator of their own, then Compare With.
  The overview's project tile offers the same order.

- **Prepare Release opens no empty file.** The pending update script
  (`development/<schema>_update_next.sql`), which the release empties
  once its statements are in the update script, is no longer opened
  with the release's files.

- **Deploy Schema stays open on its result.** Once the deployment is
  done the dialog shows what was deployed and msm's output, its fields
  read only, until Close is pressed; a failed deployment shows its
  error there, as before, to be tried again.

- **Row menus in the table editor.** The Columns tab's Actions column
  and the drop buttons at the left of the Indexes, Foreign Keys and
  Triggers rows are gone: each row ends in a hamburger menu (Move Up,
  Move Down, Copy Column, Drop / Restore on Columns; Drop / Restore on
  the others), its column frozen at the right so it stays in view
  however far the grid scrolls sideways.

- **Column order in the table editor.** Move Up and Move Down in a
  column's row menu, and Alt+Up / Alt+Down in the row, move a column. Save sends a move only for the columns read that changed
  place, as few as give the new order (`MODIFY COLUMN ... AFTER` or
  `FIRST`); their row number shows in the warning colour. New columns
  move with any SQL language server; columns the table already has need
  a mariadb-lsp that writes moves (`edit --ops` says `column_moves`);
  for a project's table, the one MariaDB Shell's msm uses too.

- **Diagram Setup.** A project diagram's name, description, paper
  (A3, A4, A5, Letter, Legal, Tabloid; portrait or landscape; margins),
  its pages across and down - picked from two lists or from a grid of
  sheets, page counts too small for the figures greyed out - and its
  table figure sections, in one editor. It opens from the gear at the
  left of the diagram's toolbar and from Diagram Setup... on the
  diagram's row in MSM Projects; New Schema Diagram... opens it too, to
  set a new diagram up before it is made. An open diagram takes the
  change as one step to undo. Paper and pages other than one A4 page,
  for a diagram not open, need a MariaDB Shell whose msm has them.

- **Diagram sections open and close.** A click on a section's heading
  on a table or view figure (Columns, Indexes, Foreign Keys, Triggers)
  closes it to the heading, or opens it again; the table menu's Expand
  Columns / Indexes / Foreign Keys / Triggers do the same. Every section
  with at least one entry shows its heading. What is open is saved with
  the diagram, so it opens as it was left, and undone like any other
  change.

- **A diagram's figure sections.** The diagram menu's Table Figure
  Section submenu has Show Indexes and Show Foreign Keys, which add those
  sections to its table figures; both are
  off by default, so a diagram shows columns and triggers only. Show
  Section Names, on by default, can be turned off: a line then parts
  the sections, and a closed section is left out. All three are saved
  with the diagram.

- **Pick a folder for an MSM extension.** An MSM extension's folder
  field, such as the one the bundled schema overview export writes
  into, has a Browse... button that opens a folder picker; a relative
  path is the project folder's. The bundled extensions are now MSM's
  core extensions: the audit log triggers, a schema overview export to
  Markdown or HTML, and coloring a diagram's selected figures. Needs a
  MariaDB Shell whose msm bundles them.

- **MSM extensions on diagrams.** An MSM extension that works on a
  diagram is offered by Run MSM Diagram Extension... in a project
  diagram's toolbar menu, and by Run MSM Extension... on its row in MSM
  Projects. From the diagram it runs
  on the figures selected there, with their tables ticked in addition to
  those of its last run; the result names the diagrams it changed. Needs
  a MariaDB Shell whose MSM extensions can work on diagrams.

- **Edit MSM Project confirms changes to the referenced schemas.** Where
  the Referenced Schemas tab removes a schema or gives one another
  source, saving first lists what goes with it, as Remove Referenced
  Schema does: the stored reference's file deleted, the figures and
  lines each diagram loses, the project's own foreign keys and views
  that still use it, and the diagrams whose figures follow a new
  source. Declined, nothing is saved and the dialog stays open. Needs a
  MariaDB Shell whose msm can preview the change; an older one saves
  without asking, as before.

- **MSM extensions.** MariaDB Shell plugins that extend MSM, such as the
  bundled audit log triggers, are offered by a puzzle-piece button (Run
  MSM Extension...) on the MSM Projects view's project, schema and object
  rows, in their menus, on the Overview's MSM project page and in the
  diagram figures' menus, wherever an installed extension works on that
  kind of item. The MSM Extension wizard shows the extension's
  description, says when the schema changed since its last run, asks for
  its values and lets you tick the objects it is to cover, starting from
  what its last run covered. Objects you untick are named before the run,
  since they lose what the extension generated for them. After the run it
  shows the message, the warnings and the files written. Needs a MariaDB
  Shell with MSM extensions.

- **Remove Referenced Schema.** A referenced schema's row in MSM Projects
  has Remove Referenced Schema... in its menu. Before anything changes, a
  confirmation lists every effect: the stored reference's file that is
  deleted, the figures and lines each diagram loses, and, as warnings,
  the project's own foreign keys and views that still use the schema.
  Needs a MariaDB Shell whose msm can preview the change.

- **Placing another MSM project's tables on a diagram.** Tables, views
  and sequences dragged from another MSM project onto a project's diagram
  are placed as a referenced schema's. Where the project does not
  reference that schema yet, it asks whether to link the other project
  as a referenced schema first, rather than refusing the drop.

- **Diagrams on the Overview's MSM project page.** A Diagrams section,
  above the Schemas section, lists the project's schema diagrams as large
  icons, each name over its figure count, as the Database Instance page
  lists user accounts. A click opens the diagram, and the heading's `+`
  makes a new one. The list follows diagrams made, removed and saved.

- **Checking referenced schemas before a deploy.** Deploy Schema has
  Check Referenced Schemas First: the deployment is refused where the
  server lacks a schema, table, view or column of another schema that
  the version's foreign keys or views name, which the deployment script
  would otherwise not notice, as it turns foreign key checks off. It
  starts as the project's `checkReferences` setting, and unticking it
  skips the check even where the setting is on. A MariaDB Shell
  too old to check is asked to be updated rather than deploying
  unchecked.

- **Referenced schemas in MSM projects.** The schemas a project references
  (its `schemaDependencies`: stored references and linked projects) show
  in the MSM Projects view as rows after the project's own schema, with a
  referenced schema icon of their own, where their objects are kept, and why msm could not read
  them where it could not. Their tables, views and sequences are listed
  there and on the Overview's project page, and a click shows one in
  Object Details. On diagrams, a referenced schema's views and sequences
  are drawn from its objects as its tables are, titled `schema.name`.
- **Editing referenced tables.** Edit Table... on a stored reference's
  table, in the MSM Projects view or Object Details, opens the table
  editor on the reference's file; Save changes the file through msm and
  keeps no update script. A linked project's table opens in that
  project, which is added to the MSM Projects view where it is not
  listed. Open Definition (and a double-click) on a referenced schema
  or object opens its statement in the reference's file or the linked
  project's script. Once a linked project changes, by an edit here, an
  agent or a saved script, the listed projects linking to it read its
  schema again and show it as changed.
- **Referenced schemas in Edit MSM Project.** A Referenced Schemas tab
  lists the schemas a project references: Link Project... links another
  MSM project, its folder kept relative to the project; Add Stored
  Reference names a schema whose objects Import Schema Reference...
  then stores; Remove drops one. Check Referenced Schemas Before
  Deploying sets the project's default for Deploy Schema's check.
- **Referenced objects on diagrams, and importing references.** A
  referenced schema's tables, views and sequences go onto a project's
  diagram by a drag or Add to Diagram, as grey `schema.name` cards with
  the relationship lines of the keys into them. Import Schema
  Reference... on a project's schema row stores another schema of a
  server in the project; Refresh Stored Reference... writes a stored
  reference again from a server.
- **Schema diffs in the MSM Projects view.** Compare With... on a
  project's schema row compares it with a release or a server's schema,
  as its diagram's Diff bar does; on a referenced schema's row, its
  stored file or linked project with a server's schema. The schema's
  rows are then marked as git marks changes: an object's row with M
  for one that differs, D or A for one only one side has, ? for a text
  the server may only have rewritten, and a diff icon in git's colours;
  each folder and the schema with how many differ. Objects can still be
  dragged onto a diagram while a diff is shown. A diagram's compare marks the rows too, and a
  compare from the rows shows on the project's open diagram, where a
  referenced schema's grey cards are marked with that schema's diff.
  Clear Diff removes the marks; a stored reference that differs offers
  Refresh Stored Reference.... The project's row says when a diff is
  on ("diff with release 1.0.0", its tooltip each schema's result) and
  offers Compare With... and Clear Diff too, inline and in its menu;
  Clear Diff there clears all its schemas' diffs.

### Changed

- **Diagrams on a server are read from msm's renamed view.** msm now
  names the view its Section 160 creates `msm_metadata` (it was
  `msm_schema_diagrams`). The Connections view's Diagrams folder and
  the diagram viewer read either name, `msm_metadata` where a schema has
  both, so schemas deployed from older releases keep their diagrams.

- **MariaDB Shell 26.12.2 is required.** The extension asks for an
  update of an older MariaDB Shell, and installs 26.12.2 where there is
  none. It is the shell the features above ask for where they say
  "Needs a MariaDB Shell": the drift check and the verification of a
  deployment, releases that fold the table editor's Saves, column
  moves, Diagram Setup's paper and pages, MSM extensions and the
  preview of changes to the referenced schemas.

- **Copilot's MariaDB skills come from ai-plugins v26.12.2**: 88
  skills, three of them new, for MSM projects' schema diagrams
  (`mariadb-schema-management-diagrams`), MSM extensions
  (`mariadb-schema-management-extension`) and referenced schemas
  (`mariadb-schema-management-referenced-schemas`).

- **The MariaDB REST Daemon installed is mariadb-restd 26.12.2.** Set
  Up MariaDB REST Daemon and a new sandbox with the REST Service
  install that release where no daemon that new is found.

## [26.12.2] - 2026-12-15

### Added

- **MSM Projects in the MariaDB Overview.** Between Database Connections
  and Database Deployments, the Overview lists the projects of the MSM
  Projects view, in their folders. A click on
  a project opens its page in the Overview, with the path back on the left
  and Open in Its Own Editor Tab on the right, as a connection's page has.
  The page shows the project's information with its buttons - Open
  Development Script, Prepare Release, Generate Deployment Script, Deploy
  Schema - and below it the project's schemas: its own, opened from the
  start, and the schemas it references, marked with a link (they cannot be
  opened yet). The tables, views and other objects are listed from the
  project, not from a server; a table opens in the table editor. The page
  follows the project when its schema is renamed.

### Changed

- **The MariaDB Overview's sections are headed as the side bar's views**:
  a line between them, a twistie that collapses and expands each, and at
  the heading's right end a filter (by the start of the names) and the
  buttons that add: New Folder, New Connection, Open MSM Project, New MSM
  Project and New Deployment, in place of the New Connection and New
  Deployment tiles.

## [26.12.1] - 2026-12-11

### Added

- **New views, functions, procedures, sequences, triggers and events.**
  A + on the Views, Functions, Procedures, Sequences, Triggers and Events
  folders of a schema in the Connections view opens a New <Object> tab in
  the MariaDB panel, with the name to type in, a template to start from
  and, for a trigger, its table. Open Editor opens the object's script in
  a new SQL editor on that connection, ready to run, with the sample body
  selected so typing replaces it. The scripts use CREATE OR REPLACE and
  end with statements that try the object out. A name the schema already
  has is refused. Not offered in the server's own schemas.
- **Create View from Statement…** in the context menu of SQL editors and
  MariaDB Notebook SQL cells makes a view of the selected query, or of the
  query at the cursor, in a schema picked in the same New View tab.
- **An Object Templates view** below Tasks lists the templates of every
  kind of object: msm's own, read only, and your own. Clone makes one of
  your own from any template, which opens to be edited and saved; your
  templates can be renamed and deleted, and are offered in the New
  <Object> tab, the last one used first.
- **A schema editor.** Add Schema… on a connection in the Connections
  view, and the + beside the filter in the Schemas section of the Database
  Instance page, open an editor for a new schema: its name, default
  character set, collation and comment, with an SQL preview of the
  statement and Cancel and Apply buttons. Edit Schema… - the pencil that
  shows on a schema in the Connections view and on the Database Instance
  page, and an entry in the schema's context menu - opens the same editor
  on an existing schema, where the name cannot be changed, as MariaDB
  cannot rename a schema. It is not offered on the server's own schemas,
  such as mysql and information_schema. The Schemas section now also
  updates by itself when a schema is created, changed or dropped.
- **A Database Instance page in the Overview.** A click on a connection's
  tile now opens a page about that server in the Overview, with the
  server's host, socket, port, version, platform and start time. A path at
  the top leads back to the Overview, the Database Connections section or
  the connection's folder, and a button at the top right opens the page in
  an editor tab of its own, so it can stay open. Its sections can be
  collapsed, which is remembered for the workspace. New SQL Editor and New
  Notebook stay on the tile's hover buttons.
- **Live server status on the Database Instance page.** Cards show the
  server's connections and running threads, network traffic, queries per
  second, InnoDB buffer pool usage and I/O, and memory used over the last
  five minutes, updated every 3 seconds from when the page is opened
  until the Overview tab, or the page's own tab, is closed - also while
  another editor is in front. A mark on the connection's tile shows
  that its status is polled; a click on it stops that, as does the pause
  button beside the server's state on the page. Beside the cards,
  under the server's details, its directories and log files and its
  features (Performance Schema, thread pool, replication, SSL, PAM,
  password validation, audit log, Galera, binary log, encryption, query
  cache, event scheduler, storage engines).
- **Schemas on the Database Instance page.** Under Server Status, the
  page lists the server's schemas in batches, with a Load more entry and a
  filter on the name's start. A click on a schema opens its Tables,
  Views, Functions, Procedures, Sequences, Triggers and Events; a click on
  an object shows it in Object Details, and tables and views have Edit
  Table and Select Rows on hover, as in the Connections view.
- **User accounts on the Database Instance page.** A User Accounts
  section, collapsed until opened, lists the server's users and roles in
  batches, with a filter on the user name's start. Where your account may
  not read `mysql.user`, the section says so.
- **A schema diff in diagrams.** A Diff button in the diagram toolbar
  compares the diagram's schema, only when asked. A diagram opened from a
  server compares its deployment with the live schema, so changes made by
  hand on the server show; a project's diagram compares development with
  the previous release, another release or a schema on a server. Tables
  and columns that differ are marked on the diagram, with a tooltip for
  each difference, and a bar below it counts them and lists those not on
  the diagram. The diagram stays editable, and an edit compares again
  what it changed.

### Changed

- **Requires MariaDB Shell 26.12.1** (was 26.12.0), which the extension
  installs when there is none. It brings the MSM tools that New View and
  the other New <Object> scripts use.
- **Copilot's MariaDB skills come from ai-plugins v26.12.1** (was
  v26.12.0): the same 85 skills, updated for MariaDB Shell 26.12.1.
- **Set Up MariaDB REST Daemon installs mariadb-restd 26.12.1** (was
  26.12.0) where no daemon that new is found, as does New Sandbox with the
  REST Service.
- **Completion in SQL editors reads less of a large server.** The
  language server now reads a server's schemas and objects in bounded
  pages and only as a document needs them, and after a script that
  changes the schema it reads again only the schemas the script changed,
  instead of the whole server.
- **The Add items of a schema project's folders** (Add View… and the
  others) refuse a name with an emoji, or any other character outside the
  Basic Multilingual Plane, as it is typed, as msm does: MariaDB keeps
  names in utf8mb3.

## [26.12.0] - 2026-12-03

### Added

- **The Connections view lists in pages, with a filter.** A connection's
  schemas and a folder's objects are listed 200 at a time, with a
  **Load N more...** row for the next page, so a server with many schemas
  shows its tree at once. The page sizes are the new settings
  `mariadb.connections.schemaPageSize` and
  `mariadb.connections.objectPageSize`. A filter button on an open
  connection and on an object folder lists only the names that start with
  the text given, ignoring case and accents. Hide System Schemas now
  filters on the server, so a page holds a full page of user schemas.
- **An MSM project follows changes made by an agent.** When Copilot,
  Claude Code or another agent changes an MSM project through the MariaDB
  Shell's MCP tools, the MSM Projects view, Object Details and an open
  diagram follow the change. When an open diagram with unsaved changes was
  changed outside, the extension asks whether to keep your changes or use
  the project's.
- **A REST login dialog in notebooks.** A REST service's `authenticate`
  in a notebook opens the REST Service login dialog below the notebook,
  in place of the earlier input boxes. `mrsEditService`,
  `mrsExportServiceSdk`, `mrsAddContentSet`, `mrsEditSchema` and
  `mrsEditDbObject` open the REST Service dialogs, and the REST SDK is
  built as soon as a cell is TypeScript, so it completes before anything
  has run.
- **Edit Table and Select Rows in Object Details**, at the right of its
  title, and an Edit Table button on a table's row in the Connections
  view. A connection's row has a New Notebook button.

### Changed

- **Requires MariaDB Shell 26.12.0** (was 26.11.3), which the extension
  installs when there is none. It brings the MSM tools the MSM project
  features use and the paged schema and object lists of the Connections
  view.
- **Copilot's MariaDB skills come from ai-plugins v26.12.0** (was
  v26.11.1): the same 85 skills, updated for MariaDB Shell 26.12.0.
- **Set Up MariaDB REST Daemon installs mariadb-restd 26.12.0** (was
  26.11.0) where no daemon that new is found, as does New Sandbox with the
  REST Service.
- **MSM projects go through MariaDB Shell 26.12.0's MSM tools.** Adding,
  changing and deleting schema objects and REST items, reading a project's
  versions and editing its diagrams each use the shell's current tools.
  An agent and the extension can edit one project at a time without
  overwriting each other's diagram changes.
- **Allow MCP Access is on the first page** of New MSM Project, New MSM
  Project from Schema and Edit MSM Project, where it is easier to find.
  An agent is refused a project without it.
- **The table editor marks an online ALTER with an OAT badge** instead of
  adding a comment block to the SQL Preview. The Actions tab shows the
  ALTER TABLE an online change ran.
- **Object Details shows its header at once** with the object's icon,
  name and type, then the object's comment and schema.
- **The Actions tab shows long calls while they run**, as pending rows
  that are replaced when the call ends.
- **SQL completion reads a schema faster.** The language server can read
  a whole schema's columns in one call, where its mariadb-lsp asks for it.
- **Dump to Self-Contained ZIP File** sits under the output path in the
  Dump dialogs, above the tabs.
- **MSM section banners are read as msm reads them.** A development script
  with a repeated or descending section id shows msm's own error instead
  of being read differently.
- **Schema diagrams read the server's new MSM catalog format**
  (`msm-catalog/1`), which coming MSM releases write in place of the schema
  snapshot.
- **One call reads an MSM project.** The project's released versions and
  deployment scripts now come with its information, as the MariaDB Shell's
  MSM plugin serves them, rather than from separate calls.
- **Deploy Schema checks the deployment scripts first.** While a released
  version has no deployment script, or a deployment script belongs to no
  release, the dialog says which, instead of starting a deploy that the
  MSM plugin refuses.
- **The SSL mode says what it does for the connection's protocol.** A
  `mariadb://` connection follows the mariadb client, so its default requires
  TLS and verifies the server certificate; a `mysql://` connection follows
  MySQL Shell, with PREFERRED by default. The SSL Mode list is captioned for
  the protocol chosen, and keeps a stored value when the protocol changes.
  Use `mysql://` for a MySQL server.

### Fixed

- **A sandbox deployed with the REST Service grants its REST user Full
  Access.** The user had no REST role, so every protected endpoint
  answered 403 for it. Configure's option to create an auth app and user
  grants the role too.

## [26.11.3] - 2026-11-28

### Added

- **Dumps to one ZIP file.** The Dump dialogs have a new option, Dump to
  Self-Contained ZIP File, which writes the dump as one
  `.mariadb.dump.zip` file instead of a folder. The dialogs remember the
  choice for the next dump. A zip that exists already keeps the dialog
  open with the reason.
- **Load Dump shows what a dump holds.** Load Dump from Disk asks for the
  dump first, a `.mariadb.dump.zip` or a folder, and its dialog then lists
  what the dump holds on a new Objects tab: its schemas with their tables,
  views, functions, procedures and events, and its user accounts. Untick
  what not to load; Load stays disabled while nothing is ticked, or a
  schema is ticked with everything under it unticked. Above the tabs, the dialog says what kind of dump it
  is, where and when it was made, how big it is and, for a zip, how much
  free space the load needs. A zip is extracted as it is loaded, and the
  data of tables left out is never extracted.
- **Load Table Dump from Disk**, on a schema's Dump and Load submenu,
  loads a table dump, or the dump of one schema, into that schema - also a
  one-schema dump that does not say which utility made it. Load
  Dump from Disk on a connection says to use it for a table dump.
- **The Actions tab comes up as a dump or load starts**, at the task's
  row, which follows its stages - extracting and packing a zip included.
- **More in the Connections view's menus.** A connection has Duplicate
  Connection... (the password is not copied), Load SQL Script from Disk...
  and Show / Hide System Schemas. Schemas and their objects have Copy to
  Clipboard and Send to SQL Editor, each with the name or the CREATE
  statement, and Drop Schema... / Drop Table... and the other kinds, after
  a confirmation.
- **A current schema per connection.** Set As Current Schema, or a `USE`
  you run, makes a schema the connection's current one: its row is marked,
  SQL editors run in it, and the language server completes against it.
- **Dump REST Client SDK Files... on an MSM project's REST services.** The
  SDK is written from the project alone, with no server; Rebuild MRS SDK
  rebuilds such a folder from its project.

### Changed

- **Requires MariaDB Shell 26.11.3** (was 26.11.2), which the extension
  installs when there is none.
- **GitHub Copilot's MariaDB skills** come from ai-plugins v26.11.1 (was
  v26.11.0): the same 85 skills, updated.
- The Load dialog's typed include and exclude lists are replaced by the
  Objects tab, and its User accounts box by the tree's.
- Saving a connection whose URI another connection already has is refused,
  instead of overwriting that connection's password.

### Fixed

- **GitHub Copilot gets the MariaDB MCP server's tools.** VS Code drops
  tools whose names contain a dot, which all of the server's did
  (`db.list_connections`), so Copilot had none. Copilot's server now names
  them with an underscore (`db_list_connections`), which MariaDB Shell
  26.11.3 makes possible.

## [26.11.2] - 2026-11-14

### Fixed

- **The table editor opens in MariaDB Shell Workbench.** Opening a table
  failed there with "Command with id 'vscode.getEditorLayout' is not
  registered". Where an editor host lacks VS Code's editor layout
  commands, the table editor now opens beside the active editor. Still
  requires MariaDB Shell 26.11.2, with the Copilot skills of ai-plugins
  v26.11.0 and mariadb-restd 26.11.0, as 26.11.1 did.

## [26.11.1] - 2026-11-14

### Changed

- **A new description.** The Marketplace listing and the README now
  describe the extension as "MariaDB Shell UI and MariaDB AI Plugin
  Copilot integration."
- **MariaDB Shell 26.11.2 is required.** The extension now needs MariaDB
  Shell 26.11.2 or newer (up from 26.11.1), and installs 26.11.2 where no
  shell that new is found.
- **Copilot skills from ai-plugins v26.11.0.** The MariaDB agent skills
  contributed to Copilot now come from ai-plugins v26.11.0 (up from
  v26.10.6): the same 85 skills, none added or removed, updated to what
  MariaDB Shell 26.11.2 offers.

## [26.11.0] - 2026-11-13

### Added

- **MariaDB Notebooks (preview).** New Notebook, on a connection's context
  menu and its tile in the Overview, opens a `.mariadb-notebook`: SQL,
  TypeScript and Markdown cells, a code cell's language following what is
  typed in it unless picked by hand. Each SQL cell runs on the notebook's
  connection with its result sets shown under it as the MariaDB panel
  shows them: a tab each, with the result set toolbar - paging, editing,
  the SQL preview, refresh. A TypeScript cell runs with `print`, `runSql`
  and the graphs of the MySQL Shell's notebooks (`Graph.render` for pie,
  line and bar graphs, `PieGraph.render`), shows the value of its last
  expression, and what it declares is there for the cells after it; its
  editor knows the runtime for completion and hover. It runs with the REST
  client SDK of the connection's current REST service too - `myServiceV1`
  and `mrs`, as in the MySQL Shell's notebooks - reaching the REST Daemon
  on this machine, logging in where asked, and built again as the REST
  metadata changes.
  The connection is picked from the notebook's toolbar or the status bar
  and saved with the notebook, as are the last results.
- **MariaDB Deployments view.** A second activity bar icon opens a view of
  the MariaDB deployments you manage: for now every sandbox, in a
  Sandboxes folder, with its REST Daemons under it. Its `+` opens the New
  Deployment wizard, which leads on to New Sandbox; a sandbox shows in the
  view while it is being deployed. A Deployment Vendors view below it
  lists the places deployments are to be made, none configured yet. The first activity bar entry is now
  called MariaDB Shell, with a new icon.
- **MariaDB Schema Management view.** A third activity bar icon opens the
  MSM Projects view: the schema projects you work on, filed in folders,
  with a caption and a color each, as connections are. Its `+` names a new
  project with a file dialog and opens New MSM Project on it; Open MSM
  Project adds an existing one, and so does Add to MSM Projects on a
  project folder in the Explorer. A project shows its development
  version, opens into its files, and has the Explorer's operations as
  icons and in its menu, with Edit MSM Project... (the development
  version and how the view shows it) and Remove from MSM Projects. Each
  project says whether LLMs may work on it through the MariaDB MCP server
  (`MCP` beside its version): one added here starts without access, which
  New and Edit MSM Project can give it. Needs a shell whose bundled
  msm and mcp plugins have the project list; with an older one the view
  says so and asks for a newer MariaDB Shell.
- **A new Marketplace icon.**
- **Formatting and completion settings.** `mariadb.lsp.indentClauses` and
  `mariadb.lsp.indentRoutineClauses` (on by default) put the clauses of a
  query or DML statement one level deeper than its first line, at the top
  level of a file and in routine bodies, for formatting and for the `FROM`
  completion adds; `mariadb.lsp.completionAddsTables` (on by default)
  adds a column's table as a `FROM` or `JOIN` on completion, off leaves
  the column alone. They need a
  `mariadb-lsp` that has them; an older one ignores them.

### Changed

- **Requires MariaDB Shell 26.11.1** (was 26.10.3), and installs it when
  there is none. 26.11.0 is the first release whose background tasks are
  the shell's own (`mysqlsh.task_manager`): dumps, loads, copies, exports
  and imports are followed and cancelled with the MCP server's `task.get`
  and `task.cancel` (were `util.get_task` and `util.cancel_task`, which the
  server no longer has). 26.11.1 is the first whose bundled plugins have
  the MSM project list that the MariaDB Schema Management view needs.
- **Installs mariadb-restd 26.11.0.** Set Up MariaDB REST Daemon, and New
  Sandbox with the REST Service, install exactly this release of the
  MariaDB REST Daemon where none at least that new is found (was the
  newest release, whatever it was).
- **Copilot skills from ai-plugins v26.10.6** (were v26.10.5): the same
  85 MariaDB agent skills, in their newer release.
- The `LICENSE` file follows legal's review: MariaDB plc, for its
  modifications and additions, also grants the additional permission to
  link with separately licensed software, and the third-party list adds
  the packages the VS Code extension's notebooks bundle (sucrase and its
  dependencies, acorn).
- The connection icons, SSH tunnel ones included, and the schema icons
  are redrawn on one database shape, a connection's with a play arrow.
- The Overview's tiles are 250px wide (were 270px), and a connection
  tile's text keeps clear of its actions only while they are shown.

## [26.10.1] - 2026-10-21

### Added

- **MariaDB Schema Management in the Explorer.** A **MariaDB Schema
  Management** submenu on Explorer folders: **New MSM Project...** on a
  folder, and on a `*.msm.project` folder **Show MSM Project
  Information...**, **Prepare MSM Release...**, **Generate MSM Deployment
  Script...** and **Deploy MSM Schema...**, each a dialog that checks what
  it is given beside its fields. Deploy Schema runs a deployment script on
  a configured connection, backing the schema up first if asked. Every
  operation - reading a project included - is a row of the MariaDB
  panel's Actions tab, with a row per call under it. The commands are in
  the Command Palette too.

- **SQL language server.** SQL files get diagnostics, completion, hover,
  go to definition, references, rename, signature help, the outline and
  folding from `mariadb-lsp`, the MariaDB SQL language server, which the
  MariaDB Shell's installation carries (or found on the `PATH`, or at
  `mariadb.lsp.path`). Completion knows
  the tables and columns of the file's connection, read through the
  extension's MCP server and read again after a script that changes them,
  a load or a copy, or a refresh of the Connections view. Queries are laid
  out by Format Document, Format Selection and a format button in the SQL
  editor's toolbar. A large file shows how far its check has got
  in the status bar. Settings `mariadb.lsp.enabled`, `.path`, `.threads`,
  `.catalogFiles` (SQL files whose tables every file sees),
  `.catalogRefreshSeconds`, `.keywordCase`, `.indentation`, `.lineWidth`,
  `.sqlMode`, `.serverVersion`, `.debounceMs`, `.maxDiagnostics`,
  `.progressThresholdMB` and `.trace.server`; command **MariaDB: Restart
  SQL Language Server**.

- **MSM `SOURCE` includes.** In a MariaDB Schema Management development
  script, the files `SOURCE '<path>'[<start>:<end>];` includes are read
  with it:
  - Their objects show in the Outline, each naming its file and line.
  - Go to definition, hover, references and rename reach into them.
  - Each path is a link, and completion lists the folders and `.sql` files while a path is typed.
  - Problems with a directive are marked: a missing file, a bad slice, a nested `SOURCE` that msm does not expand.
  - A section file opened on its own takes the schema, `sql_mode` and delimiter of an open script that includes it.

  Running such a script expands its `SOURCE` lines, as MariaDB Shell's `db.execute_sql_script` does from 26.10.3.

- **GitHub Copilot support.** The 85 MariaDB agent skills of the
  [ai-plugins](https://github.com/mariadb-corporation/ai-plugins) release
  v26.10.5 are contributed to Copilot (`contributes.chatSkills`), and the MariaDB
  Shell's MCP server is offered to it as the **MariaDB** server
  (`contributes.mcpServerDefinitionProviders`), started in agent mode -
  without `--gui` - and installing the shell first if there is none. The
  `mariadb.copilot.enabled` setting turns both off. `package.json` pins
  the release (`aiPlugins.release`); `npm run build` fetches its skills
  into the uncommitted `skills/` first (`npm run sync:skills`).

- Startup check for a MariaDB Shell of at least version 26.10.3, looking at
  the `PATH` first and at the local installation directory second, and
  running the official installer when neither has one. The download and
  extraction are reported in a progress notification.
- The MCP server is started from the located shell with
  `mariadb-shell -- mcp start-server --transport=stdio` and driven with the
  official MCP SDK. Its output is written to the *MariaDB* output channel.
- The MariaDB seal as the activity bar icon and as the connection icon in
  the tree, both as vectors.
- A **Connections** view in the primary sidebar, browsing the configured
  connections, their schemas and the tables, views, functions, procedures,
  sequences, triggers and events in each. The icons are taken from the
  MySQL Shell for VS Code extension.
- Connect and disconnect from a connection's context menu, and **Set as
  Default Connection**, stored in the `mariadb.defaultConnection` setting.
- Expanding a connection in the **Connections** view opens it, and the
  Connect button is left off the row. `mariadb.connections.connectMode`
  set to `explicit` brings the button back and stops the tree opening a
  connection on its own.
- A connection picker and a run button in the editor toolbar of `.sql`
  files, plus a status bar entry showing which connection the file runs on
  and a `Ctrl`/`Cmd`+`Enter` keybinding.
- **New SQL Editor**, beside Connect on a connection in the Connections
  view, opens an unsaved `.sql` file bound to that connection. The binding
  is also written into the file as a `-- MariaDB connection: ...` header,
  so it survives saving the file.
- A **MariaDB** result view, docked in the bottom panel beside Problems,
  Output, Debug Console and Ports. It is a Preact webview with a tab for
  the text output and one tab per result set; the tabs sit along the
  bottom and an error, when there is one, is shown below them.
- The result grids are [Tabulator](https://tabulator.info) tables, as in
  the MySQL Shell extension, themed with the editor's own colours.
- **Preview SQL** shows the `UPDATE`, `INSERT` and `DELETE` statements the
  pending edits would run, before running them. They are generated by the
  same code that executes them, and clicking one goes to the grid row it
  came from. A failed apply opens the preview with the error under the
  statement that caused it.
- The **MariaDB: Restart MCP Server** and **MariaDB: Show MCP Server Log**
  commands.
- **Deploy OpenAPI Web UI...** on a REST service's context menu: the
  service's OpenAPI UI as a content set at `/openApiUi`, served without
  authentication. The files of an uploaded content set take its **Requires
  Auth** setting, and follow it when the content set is edited.

- Blue dots in the editor gutter marking where each SQL statement starts.
  They are scanned in time slices, so the first dots appear almost
  immediately even in a very large file. The ranges come from the
  statement scanner for now, and are the same thing a language server
  would later provide.

### Changed

- **Requires MariaDB Shell 26.10.3** (was 26.10.2), the first release
  with the MariaDB REST Service module the REST Service tree uses, and the
  one the extension installs where there is none.

- The `LICENSE` file is updated to include the licenses of the latest
  third-party components.
- **The MCP server's REST groups are renamed.** The REST Service tree and
  dialogs call the REST Service tools as `rest.*` (were `mrs.*`), and the
  REST Daemon features call the daemon tools as `restd.*` (were `rest.*`),
  as mariadb-shell-plugins#57 renames them, which MariaDB Shell 26.10.3
  carries.
- The SQL splitter is now a port of the MySQL Shell's
  `determineStatementRanges`: an offset-based scanner that runs at about
  120 MB/s instead of accumulating each statement's text as it goes. It
  yields statements as it finds them, which is what lets the gutter dots
  appear progressively.

- A connection picker at the left of the result view's bottom bar, and a
  **Clear Output** button in the view's own toolbar. Output and results
  are kept per connection, so one connection's results can be read while
  another is being worked on, and clearing empties the output and the
  result tabs of the connection on show.
- The output tab is now a Tabulator grid with one row per statement,
  showing the time to the millisecond, the elapsed time, the rows
  returned or affected, the statement and the server's message. A row
  whose statement produced a result set offers an arrow that jumps to
  its tab, as long as that tab has not been replaced by a later run.
- Output now accumulates across executions; only the result set tabs are
  replaced by each run. A **Clear Output** button in the toolbar discards
  the output gathered for the connection on show.

- A second editor toolbar button that runs only the statement the cursor
  is in, and selects it. `Cmd`/`Ctrl`+`Enter` runs the whole script,
  `Shift`+`Enter` the statement at the cursor; both chords can be moved
  in the extension's settings.
- Every execution now opens and closes with a line in the output saying
  what is about to run and how it went, so a run reads as a block.
- Every output row that came from a file offers an arrow that puts the
  cursor on its statement. The closing line of a failed run points at
  that run's first error, in the output and in the editor.
- `mariadb.execute.stopOnError` chooses between ending a script at the
  first failing statement and running all of them. A third editor
  toolbar button toggles it for one file, starting from the setting and
  leaving it alone.

- Statement rows now show their own execution time, measured by the
  server, rather than the run's total repeated on every line. The total
  is on the closing line.

- The result view now uses the editor's UI font at the UI size
  throughout. The monospace editor font is kept for SQL alone: the
  output grid's Statement column and the SQL preview.
- Every output row shares one background, the Primary Sidebar's. What a
  row means is carried by an info, warning or error marker drawn with
  the codicon font in the Problems panel's colours, rather than by a
  different background. The marker and the message lead the row, with no
  rule between them.

- The extension is now bundled with Vite and tested with Vitest.

### Fixed

- The result grids came out with a white background in dark themes.
  Tabulator's stylesheet paints the table element behind the rows, and
  its placeholder text, sortable header hover and sort arrows, in fixed
  light colours; all of them now follow the editor's theme.

- A script whose first statement was preceded by a line comment had every
  result paired with the wrong statement, because the server counts such a
  comment as a statement of its own and the client's split did not. This
  lost the statement text of each result and made editable grids read
  only.
- An off-by-one carried over from the upstream scanner, where a word
  starting with `d` that is not DELIMITER reported its content as
  starting one character in (`delete from t` as `elete from t`).
