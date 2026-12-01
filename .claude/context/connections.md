# Connections

The several connections one URI can have open, what is reported on them,
the cached connection list, the Connections view in the activity bar, its
folders, and the default connection. The connection editor itself is in
[connection-editor.md](connection-editor.md).

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md). The two connection
lists these work over, and the `--gui` tools that write them, are in
[shell-and-mcp.md](shell-and-mcp.md). What the result view does with the
activity reported here is in [result-view.md](result-view.md).

## Several connections on one URI

`db.connect` hands out a UUID per call, so one configured connection can
have several open at once, and `ConnectionManager` keeps them in a list of
`IOpenConnection` - the URI, the UUID, and a **label** saying which one it
is. The label is what the result view's second picker offers and what its
Conn column shows; the UUID never leaves the manager.

There are two producers, and they deliberately do not share:

| Label | Who opens it | Why it is its own |
| --- | --- | --- |
| `1`, `2`, … | An editor running SQL | The user's session: its temporary tables, its current schema, its open transaction. |
| `UI Backend` | The Connections view, and the SQL language server's catalog reads | Walking the tree, or completing, neither waits behind whatever an editor is running nor disturbs its session state. |

- `connect(uri)` reuses the lowest numbered connection open on the URI,
  so an editor goes on running on the one it has been running on, and
  `connect(uri, name)` reuses the named one. `UI_BACKEND_SESSION` is that
  name, and the tree, the `mariadb.connect` command and
  `ConnectionsTreeProvider.expanded` all pass it.
- **`labelFor(uri)` answers before anything is opened.** The result view
  puts a run up the moment the user asks for it, which is before the
  connection it runs on has been opened - so the label has to be knowable
  in advance, and it is the one `connect` will then pick.
- **Opens under way are shared.** Callers asking for the same URI and
  label while it is being opened (the language server's catalog reads, a
  run) wait for that one open rather than each opening a session.
- `disconnect(uri)` closes **every** connection open on the URI, which is
  what Disconnect in the tree means; `disconnect(uri, name)` closes one.
  An open still under way that it matches is abandoned: what it opens is
  closed as it arrives and its caller gets an error, and a connect after
  the disconnect starts an open of its own. `disconnectAll` covers those
  opens too.
- **`wasDisconnected(uri)`** is true after `disconnect(uri)` (the whole
  connection: the tree's Disconnect, a sandbox stopped, a connection
  deleted) until the next `connect` on the URI. The language server's
  catalog reads check it and leave such a connection closed rather than
  undo the disconnect.
- `isConnected(uri)` asks whether any is open, `isConnected(uri, name)`
  about one. The tree's rows use the first - what a row says, and what
  disconnecting it closes, is the whole of what is open on the connection
  - and its children the second, since that is what it browses on.

## What happens on a connection is reported

Everything done on an open connection becomes a row of that connection's
actions, not only the SQL an editor runs on it. `connectionActivity.ts`
holds the shape (`IActivityEvent`), the row it becomes (`activityRow`) and
the wrapper that produces them:

- `ConnectionManager` reports the two ends itself - `db.connect` before
  there is a UUID to look a connection up by, `db.close` after there is no
  longer a connection to look up.
- `createLoggingApi` wraps the calls that browse one: `db.list_schemas`,
  `db.list_objects` and `db.get_object_details`. It times each, says what
  came back (`Listed 12 tables in world`) and reports a failure as the row
  instead. **A browsing call that worked is reported only with
  `logAllCalls` on**: the user found the Actions tab drowning in
  listings, and it is for what was done (runs, opening and closing, tasks,
  MRS changes). A failure is reported either way. A UUID it cannot resolve
  - one closed while the call was in flight - is reported as nothing at
  all.
- **General Actions** (`mariadb.actions.logAllCalls`, off by default; it
  also turns the browsing calls above back on): the calls made on NO open
  connection - `db.list_connections` and the
  add/update/delete/test tools - are reported too, under the pseudo
  connection `GENERAL_ACTIONS` (`"General Actions"`, empty label), which is
  how they get an entry of the panel's connection picker. The setting is
  `IConnectionSettings.logAllCalls?()`, read on EVERY call through
  `createLoggingApi`'s 4th argument, so turning it on needs no restart. Off
  by default because the list is read constantly (every tree refresh, the
  picker's own listing). The call text names the arguments given; a
  password is never in it - `update_connection` shows `password=***` only
  to say one was given. Calls ON a connection still go under it alone, so
  nothing is logged twice. The `sandbox.*` calls are logged here too (see
  [sandboxes.md](sandboxes.md)); `createGeneralWatcher` is shared by both
  wrappers.
- **General Actions shows until a connection reports.** With the logging on
  it is usually the first thing logged, so the
  first event of ANY kind picks what the view shows, not only a
  connection's; General Actions picked that way
  (`#generalByDefault`) gives way to the first connection that reports
  something, while General Actions picked by the user stays.
- `ConnectionManager.api()` is what hands the wrapped API out, so
  everything that goes through the manager is reported and nothing has to
  remember to do it. The list tools are passed straight through: they work
  on the configured list, not on anything open.
- **Running SQL reports itself.** A run is a whole tree of rows - the
  statements, their times, what each came to - which no wrapper could
  build from a call and its return value, so `db.execute_sql_script` is
  passed through. The two uses of it that are not a run are the schema
  probe behind an unqualified table name, which is silent, and writing a
  grid's edits back, which the result view reports as an event of its own.

## The connection list is read once

`ConnectionManager.listStoredConnections()` caches the list (`#stored`, the
in-flight promise, so concurrent callers share one read) and asks the server -
ONE `db.list_connections(kind="all")`, whose entries carry their `kind`;
a released shell refuses `"all"`, and `connectionStore.listConnections` then
falls back to one call per list (also when an answer's entries name no
kind - without the fallback the view would break on every shell out
today) - ONLY:

- the first time anything needs it;
- after `invalidateStoredConnections()`, which the view's **Refresh** button
  calls, and which every `addConnection` / `updateConnection` /
  `deleteConnection` made through `api()` calls on its own (the manager wraps
  the API with `#invalidating`, success or failure - a failed update may have
  changed something). One reload after a batch, not one per row.

Before this every tree redraw re-listed, and the tree redraws on every
connection opened or closed; with General Actions logging on, the list
events redrew the panel, which re-listed for its picker, which logged more.
Everything - tree roots and folders, the panel picker (its own 5 s TTL on
top is redundant but harmless), the editor's folder list
(`IConnectionEditorHost.listStored`), SQL-file connection choice, a folder
move - reads the cache. A read that FAILS is not cached, so the next call
retries. Known cost: a connection another client adds (`mcp.setup`, an
agent's `sandbox.deploy`) shows up at the next Refresh.

## Connections view

Contributed into its own activity bar container (titled "MariaDB Shell";
the UI tests' `VIEW_CONTAINER`), and into a panel container ("MariaDB"),
both with the extension's icon (`images/activityBar-shell.svg`, kept as a
vector). The MariaDB Deployments view has a container of its own, with
`images/activityBar-dba.svg` (see [deployments.md](deployments.md)).

**First-start layout**: `initialSize` weights in package.json,
Connections 100, Sandboxes 16, REST Daemons 16 and Tasks 16, the last two
with `visibility: "collapsed"` (REST Daemons collapsed: the user's call).
VS Code sizes a view it has no stored size for as `container height *
weight / sum of the weights` (default weight 20, `computeInitialSizes` in
the workbench), so it is proportional, not a row count: on the UI tests'
1320px side bar Sandboxes gets about 6 rows, Tasks its header, Connections
the rest; Tasks opened gets about 6 rows too. It applies only to a profile
without stored sizes - an existing install keeps its own.
`00-startup`'s "lays the views out for a first start" checks it.

The tree is:

```text
dba@localhost:3310/world      connection (icon by scheme; "default" if default)
└── world                     schema
    ├── Diagrams              where it has an msm_schema_diagrams view
    │   └── MRS               diagram: opens the diagram viewer
    ├── Tables                object group, one per supported type
    │   └── city              object
    ├── Views / Functions / Procedures / Sequences / Triggers / Events
```

- The shape of the tree lives in `src/tree/connectionsModel.ts`, which is
  pure data and has no VS Code import; `connectionsTreeProvider.ts` only
  maps its nodes onto items.
- A connection the tree has **not opened its own connection on has no
  children**, even where an editor has one open. `getChildren` never opens
  one, not even in the connect-on-open mode below: the tree asks a node
  for its children again on every refresh, so a connection that opened
  itself there could never be disconnected - the refresh that
  disconnecting fires would open it straight back up.
- **A run that changed the catalog redraws its connection** (the user's
  call), no Refresh needed: where a CREATE, ALTER, DROP or RENAME of a
  script run from an editor succeeded (`changesCatalog` in
  `src/sql/catalogChange.ts`, the first keyword past blanks, comments and
  into an executable `/*!...` comment; `ExecutionService`'s
  `onCatalogChange`), `onDidRunScript` says so and
  `ConnectionsTreeProvider.refreshConnection(uri)` redraws that
  connection's row, if the tree has it open. VS Code reads every open row
  under it again and keeps them open: rows have no ids, so it matches
  them by label. The provider keeps the connection rows it last listed,
  by URI with the scheme filled in, since VS Code redraws only the very
  node it was given. The whole connection rather than the one schema: a
  statement can touch several (`RENAME TABLE a.t TO b.t`, `DROP
  DATABASE`), and an unqualified name would need the session's schema.
  DDL run by a `CALL`, another client or an agent still needs Refresh.
  `01-sandbox`'s CREATEs show up without it.
- A schema lists all seven object folders without querying for them; the
  query happens when a folder is opened. Its one query is the look for an
  `msm_schema_diagrams` view (`hasDiagramsSql`, UI Backend session; a
  failure means no folder), which puts a **Diagrams** folder first where
  the view is. Its diagrams are listed on the "Diagram"
  session, put in the Actions; see [modeler.md](modeler.md).
- **A connection row is labelled `connectionLabel(uri)`**: the URI without
  its scheme and without its `?options`, so `user@host:port/schema`. The
  scheme is shown by the icon instead - `connectionMariaDB`,
  `connectionMariaDBSSH`, `connectionMySQL`, `connectionMySQLSSH` (`mysqlx`
  borrows the MySQL one) - and the whole URI is the tooltip and what
  Copy Connection URI puts on the clipboard. Two connections differing only
  in scheme or options can therefore share a label; it is a caption, never
  a key - everything still goes by `node.uri`. The DEFAULT connection
  gets the `...Default.svg` variant of its scheme's icon
  (`connectionIconFor`), as well as "default" in its description.
  `mariadbConnection.svg` is gone; the Connections and Results views'
  own icons in `package.json` are `connectionMariaDB.svg`.
- Icons are the MySQL Shell extension's, copied into `images/light` and
  `images/dark`. The upstream set has no sequence icon, so sequences fall
  back to the `symbol-numeric` codicon. Upstream's `light/schemaPrcoedure.svg`
  typo was corrected to `schemaProcedure.svg` on copy.
- A connection item's `contextValue` is
  `mariadbConnection.<connected|disconnected>.<systemShown|systemHidden>.<default|notDefault>`,
  which is what the context menu switches its entries on. The default
  stays LAST: the `when` clauses anchor on it (`/notDefault$/`,
  `/\.default$/`). The connection's LIST is deliberately not in it. Edit and delete
  are handed the node itself, which carries `connectionKind`.
- A connection in the shared MCP list is described `MCP` in the tree, and
  `MCP, default` when it is both. The view lists **both** lists: the checkbox
  says who else may open a connection, not whether this extension can.
- **System schemas can be hidden per connection** (Show / Hide System
  Schemas on its row): `SystemSchemaVisibility` (`src/tree/systemSchemas.ts`)
  keeps the URIs, scheme filled in, in `globalState`
  (`mariadb.connections.hiddenSystemSchemas`); shown by default, as they
  always were. `ConnectionsModel.#schemasOf` then asks `db.list_schemas`
  for `include_system_schemas: false`, so the server filters before it
  cuts the page - and shows the current schema, whatever it is (below).
  The connection's
  `contextValue` carries it as a third segment,
  `mariadbConnection.<connected|disconnected>.<systemShown|systemHidden>.<default|notDefault>`,
  which the Show / Hide clauses match wherever it sits
  (`/^mariadbConnection\..*\.systemHidden(\.|$)/`).
- **Schemas and an object folder's objects are listed in pages**, so a
  server with 100,000 schemas shows the first 200 at once. The sizes are
  two settings of their own, `mariadb.connections.schemaPageSize` and
  `mariadb.connections.objectPageSize` (200 each, read by
  `schemaPageSize()` / `objectPageSize()` in `settings.ts`, independent of
  the result grid's `mariadb.execute.pageSize`); changing either redraws
  the tree. `ConnectionsModel.#page` is the one place a listing is paged:
  it asks for one more row than it shows (`limit: shown + 1`); if it gets
  it, a **Load More row**
  (`ILoadMoreNode`, `LoadMoreTreeItem`) goes last, and a click runs
  `mariadb.loadMoreRows`. That command is click-only, so it isn't in
  `package.json`. The row carries the page size it was drawn with, and a
  click raises its parent's count in `#shown` by that much (keyed by the
  URI with `withDefaultScheme`, plus schema and type for a folder), then
  redraws the parent. Each draw
  lists again from the top, as many rows as are shown, so a refresh
  after a statement shows what changed and keeps the user's place. A
  lost session forgets the counts (`forgetPages`, from
  `#followSessions`).
  - The **current schema is always shown**: marked where it is listed,
    else first, with no type - a system schema the server left out, or
    one on a page not loaded yet (not shown twice once it is loaded).
    With every schema listed and none hidden, a current schema not
    among them does not exist, and is not shown.
  - `MariaDbApi` sends `limit`, `offset` and `include_system_schemas`
    **only when set**, so a call without them (the language server's
    `db.*` calls) is the one every shell understands. The paged call
    needs a shell whose `db.list_schemas` / `db.list_objects` take them
    (mariadb-shell-plugins PR #154), and the `MINIMUM_SHELL_VERSION`
    floor has to rise to the shell release that ships it. The server
    refuses an `offset` without a `limit`; the tree never sends one, as
    it always lists from row 0.
  - **Filters**: a connection's schemas and an object folder's objects
    can be limited to the names starting with a text, ignoring case and
    accents (the server compares in the catalog's `general_ci`, so `cafe`
    finds `café` and `s` finds `ß`; `matchesFilter` folds names the same
    way)
    (`mariadb.filterRows`, an inline `$(filter)` button, prompting with
    `showInputBox`; `mariadb.clearRowFilter`, `$(clear-all)`). The text
    goes to the server as `name_prefix`, which escapes `%` and `_`
    itself; the filter is applied before the page is cut.
    `ConnectionsModel.#filters` keeps it by `#listingKey` for as long
    as the window is open, across lost sessions; nodes do not carry it.
    `ConnectionsTreeProvider.getTreeItem` looks it up and hands it to
    `createTreeItem`, so a redrawn row says `🔍 sales*` in its
    description. A new filter starts at one page.
    The connection's context value carries `filtered|unfiltered` before
    the default segment (which stays last); an object folder's gets
    `.filtered` only when it is, added in `createTreeItem` rather than in
    `ObjectGroupTreeItem`, which the MSM Projects view shares and whose
    plain value is matched exactly.
    A current schema not loaded yet is shown first only if it matches
    (`matchesFilter`).
  - `include_system_schemas: false` leaves out only what `db.list_schemas`
    classifies as system: `mysql`, `information_schema` and the REST
    metadata schemas. `performance_schema` and `sys` are still `User
    Schema` there, so they stay - as they did before paging.
- A schema is described by its type **only where that is not `User
  Schema`**, which is what `db.list_schemas` calls everything that is not
  the server's own. Nearly every row is one, and a column of the same
  word beside the schemas the user came for says nothing; `System Schema`
  and `System Information Schema` are the ones worth marking. The
  tooltip still names the type, so it is there to be read.
- The view's welcome content is **four messages**, because an empty tree
  means different things. The list comes from the MCP server, which has
  to be found - or downloaded - and started first. What picks between
  them is the `mariadb.connectionsView` context key
  (`CONNECTIONS_VIEW_STATE_CONTEXT_KEY`), which `ConnectionsTreeProvider`
  sets from its own listing and from the `ServerStarter`'s phase:

  | state | when | says |
  | --- | --- | --- |
  | `looking` (and unset) | server being found or started | `Looking for MariaDB connections...` |
  | `installing` | the installer is running | downloading and installing, + Show Log |
  | `failed` | listing failed, or the server did not start | the log says why, + Show Log and Retry |
  | `listed` | the roots came back | nothing configured, + New Connection… and New Folder… buttons |

  `failed` rather than `listed` on a failure: otherwise the view claims
  nothing is configured when the shell could not even be installed.
  A new start attempt (phase `locating`) clears a listing failure back
  to `looking`. The machine is `ViewStateTracker` (`src/tree/viewState.ts`:
  `listed()`, `failed()`, `state`, the phase subscription and the
  `setContext` write-on-change), one instance per view - the Sandboxes
  view has the same four states under its own key. The view also shows its busy bar for the whole startup
  (`withProgress` at `{ viewId }`, in `showStartupInView`). It cannot
  show the failure's text: setting `TreeView.message` hides welcome
  content (VS Code's `shouldShowWelcome` requires it empty), so the
  reason goes to the notification and the log instead.
  `SqlEditorBinding.selectConnection` points at the same button when a
  SQL file is asked what to run on and nothing is configured, naming it
  in words rather than the codicon, a notification drawing none.

## Folders

Moved to [connection-folders.md](connection-folders.md).

## Opening a connection

Two modes, set by `mariadb.connections.connectMode`:

- **`onOpen`**, the default. A closed connection is drawn with a twistie
  and expanding the row opens it. The trigger is the tree view's
  `onDidExpandElement`, wired in `extension.ts` to
  `ConnectionsTreeProvider.expanded` - an expand the *user* performed, as
  against `getChildren`, which the tree also calls on every refresh. That
  method opens the connection and returns nothing: the children arrive
  with the refresh the manager fires when the connection opens.
- **`explicit`**. What it did before: a closed connection has no twistie
  and only the Connect button or command opens it. A connection something
  else already has open is the exception: expanding it opens the tree's
  own connection in this mode too. What the mode is about is not
  connecting to a server behind the user's back, and the server has been
  connected to; all this adds is the connection the tree browses on,
  without which the row would expand to nothing and stay that way.

The mode reaches the menus as the `mariadb.connectOnOpen` context key,
published by `publishConnectMode` on activation and on every change to the
setting. Its one job is to drop the inline Connect button from a row in
the `onOpen` mode, where it duplicates the twistie; the context menu
entry stays in both modes, since the palette and the keyboard need it.
Disconnect is untouched - nothing implicit closes a connection.

**Opening shows itself under the row.** `ConnectionsTreeProvider.#open`
(behind both `expanded` and `retry`) records an `IOpenAttempt` per URI and
redraws the row at once, and while the tree's own connection is not open
`ConnectionsModel` answers the row's children with ONE
`IConnectionStatusNode` instead of `[]`: `Connecting...` with the
`loading~spin` codicon, then - on failure - the reason's first line with
the `error` codicon (whole text in the tooltip) and an inline Retry
(`mariadb.retryConnection`, on `viewItem == mariadbConnectionStatus.failed`).
A failed open is logged but NOT notified any more: the user is looking at
the row. A second expand while one is connecting is ignored. The status
node carries its `parent` row because VS Code knows elements by identity,
and a retry has to redraw the very object the tree holds. Success deletes
the attempt; the manager's own change event has already listed the schemas.
The Connect command does not use this - its row is collapsed, so there is
nothing to show a spinner in.

**A closed connection's row is drawn collapsed** (the user's call), never
open over nothing. VS Code takes a row's collapsible state only from a
row it has not seen, keeps the rest as the user left them, and has no
call that collapses one row; the row of a connection whose session went
away stayed open and empty. So a connection row has an id (the only rows
under the view with one besides folders and the REST Service's):
`connection:<kind>:<uri>#<window>.<n>`, where `n` counts how often the
tree's own session on it went away (`#followSessions`, on every manager
change: Disconnect, the result view closing that session, a sandbox
stopped) and `<window>` is new per activation, since no session outlives
the window. A new id is a new row, drawn closed. The same session keeps
its id, so a refresh (`refreshConnection` after DDL among them) keeps
what is open under it. A connection whose schemas cannot be listed has
the tree's session closed (`#dropSession`, the editors' left alone): the
server went away or the shell was restarted, and expanding opens a new
one. The failure is notified as before, without marking the whole view
failed. `03-connections` checks the row collapses on Disconnect.

Whether a node is drawn with a twistie is `IConnectionNode.expandable`,
which the model works out (`connected || connectOnOpen()`), not something
`treeItems.ts` decides: the shape of the tree stays in one place, and the
model is where it can be tested without VS Code.

## Current schema

Each connection has a **current schema**: the one its editors' sessions
run in. `CurrentSchemas` (`src/connections/currentSchemas.ts`, no VS Code
import) keeps it by URI, scheme filled in:

- It starts as the schema the URI names (`schemaOfUri`), none where it
  names none.
- **Set As Current Schema** on a schema row (`mariadb.setCurrentSchema`)
  makes it the current one (`set`).
- **A `USE` is followed.** After a run whose script matches
  `CHANGES_SCHEMA` (`USE`, `DROP DATABASE/SCHEMA`), the binding reads
  `SELECT DATABASE()` on that session, as it already did for the language
  server, and hands it to `reported`. A `USE`
  inside a routine called with `CALL` is not seen. Neither is one run by
  another client, or a notebook's TypeScript `runSql` that has none in its
  text.
- **A picked schema is put into each session before its next run.**
  `SqlEditorBinding.#onSession` asks `pending(uri, connectionId)` once the
  session is open and runs `USE \`schema\`` (`useSchemaSql`) where the
  session is not in it yet (`reported` then counts it among the sessions
  in it; a new current schema empties that set). So a session opened after
  the pick starts there too, and a pick never runs anything until there
  is a run. A `USE` that fails (the schema was dropped elsewhere) is
  logged, and `DATABASE()` is read instead, so the row shows where the
  session really is.
- A schema dropped while in use leaves NO current schema (`reported(...,
  null)`): no row has the icon.
- Kept while anything is open on the connection, the tree's session
  included; once nothing is, it is forgotten and the URI's schema is the
  current one again, as the next session will be.
- **Drawn** with `schemaCurrent.svg` (the MySQL Shell's) and the context
  value `mariadbSchema.current` (so its menu has no Set As Current
  Schema; the other clauses match `/^mariadbSchema(\.current)?$/`), and
  "The current schema" in its tooltip. Every change redraws the
  connection (`tree.refreshConnection`), which lists the schemas again.
- **The language server** gets it too, from here alone: `SqlModes` keeps
  only the `sql_mode`, and `sessionOf` in `extension.ts` puts the two
  together (`CurrentSchemas.changed(uri)`, left out until something was
  picked or reported); `onDidChangeSession` fires on either.

The schema and object rows' other commands - Copy to Clipboard / Send to
SQL Editor (Name, Create Statement) and Drop - are in
`src/tree/schemaRowCommands.ts`, with the statements in
`src/sql/objectStatements.ts` (built, never parsed); see commands.md.

## Default connection

Stored in the `mariadb.defaultConnection` setting — in the workspace where
there is one, so a project can default to its own database, and in the user
settings otherwise. Set and cleared from a connection's context menu in the
tree, and honoured by every SQL editor that has not picked its own.

**It is the one URI the extension writes down itself, which is why it needs
`withDefaultScheme`.** A setting written before shell 26.9.3 holds a
scheme-less URI, and `db.list_connections` reports every connection with a
scheme, so a plain `===` would stop matching and the tree's default marker
would quietly disappear — nothing fails, the star is just gone.
`ConnectionsModel.getRoots` puts BOTH sides through the fill-in, which also
covers the mirror case: a setting written now, against a connection still
stored without one. Everything else that reads the setting hands it to
`db.connect`, which resolves it server-side, so it needs nothing.
