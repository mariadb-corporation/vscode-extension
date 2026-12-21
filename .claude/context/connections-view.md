# Connections view

The Connections view in the activity bar: its rows, what they say and
their menus, system schemas hidden per connection, schemas and objects
listed in pages with a filter, and the welcome content.

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md). The connections the
view browses on, what is reported on them and each connection's current
schema are in [connections.md](connections.md); its folders in
[connection-folders.md](connection-folders.md).

Contributed into its own activity bar container (titled "MariaDB Shell";
the UI tests' `VIEW_CONTAINER`), and into a panel container ("MariaDB"),
both with the extension's icon (`images/activityBar-shell.svg`, kept as a
vector). The MariaDB Deployments view has a container of its own, with
`images/activityBar-dba.svg` (see [deployments.md](deployments.md)).

**First-start layout**: `initialSize` weights in package.json,
Connections 100, Object Details 40, Sandboxes 16, REST Daemons 16, Tasks
16 and Object Templates 16, the last three with `visibility: "collapsed"`
(REST Daemons collapsed: the user's call).
VS Code sizes a view it has no stored size for as `container height *
weight / sum of the weights` (default weight 20, `computeInitialSizes` in
the workbench), so it is proportional, not a row count: on the UI tests'
1320px side bar Sandboxes gets about 6 rows, Tasks its header, Connections
the rest; Tasks opened gets about 6 rows too. It applies only to a profile
without stored sizes - an existing install keeps its own.
Every collapsed view's header takes a row from the others, so
`00-startup`'s "lays the views out for a first start" asks Connections
for only 2.5 times Sandboxes' height.

The tree is:

```text
dba@localhost:3310/world      connection (icon by scheme; "default" if default)
└── world                     schema
    ├── Diagrams              where it has an msm_metadata view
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
- **An object folder of a system schema is marked** (`.system` after its
  type in the context value, before `.filtered`, by `ObjectGroupTreeItem`;
  `IObjectGroupRow.system` from the schema's `schemaType`), which keeps the Add <Kind>… items off
  it. Every other folder but Tables has an Add of its kind (inline `$(add)`
  and first in its menu), which opens the New <Kind> form in the panel
  (see [object-scripts.md](object-scripts.md)).
- A schema lists all seven object folders without querying for them; the
  query happens when a folder is opened. Its one query is the look for an
  `msm_metadata` view, or msm's older name `msm_schema_diagrams`
  (`hasDiagramsSql`, UI Backend session; a failure means no folder), which
  puts a **Diagrams** folder first where either is. Its diagrams are
  listed on the "Diagram" session, put in the Actions, after the same look
  tells which name to read (`diagramsViewOf`: `msm_metadata` where a
  schema has both); see [modeler-sources.md](modeler-sources.md).
- **A connection row is labelled `connectionLabel(uri)`**: the URI without
  its scheme and without its `?options`, so `user@host:port/schema`. The
  scheme is shown by the icon instead - `connectionMariaDB`,
  `connectionMariaDBSSH` (MySQL's schemes, `mysqlx` too, get the same:
  their own pictures were removed, the user's call) - and the whole URI
  is the tooltip and what
  Copy Connection URI puts on the clipboard. Two connections differing only
  in scheme or options can therefore share a label; it is a caption, never
  a key - everything still goes by `node.uri`. The DEFAULT connection
  gets the `...Default.svg` variant of its scheme's icon
  (`connectionIconFor`), as well as "default" in its description. An open
  connection gets the `...Open.svg` one (`connectionMariaDBSSHDefaultOpen`
  for both; a green dot, so multi-color). The overview's tiles keep the
  closed ones: they do not know which connections are open.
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
  are handed the node itself, which carries `connectionKind`. The menu's
  `1_connection` group runs Connect / Disconnect (or Retry) and Instance
  Overview (its Database Instance page in the Overview tab); `1_open`,
  after a separator, New SQL Editor, New Notebook, Load SQL Script.
  `5_schemas` starts with **Add Schema…**; a schema row has **Edit
  Schema…** as its hover icon and in its menu - both open the schema
  editor ([schema-editor.md](schema-editor.md)).
- A schema row's `contextValue` is
  `mariadbSchema[.current][.system]`: `.current` on the current schema,
  `.system` on one whose `schema_type` is not `User Schema`
  (`isSystemSchemaType` in `src/tree/schemaTree.ts`, the split
  `include_system_schemas` makes). The schema row clauses match
  `/^mariadbSchema(\.current)?(\.system)?$/`; Edit Schema's
  `/^mariadbSchema(\.current)?$/` leaves it off system schemas, and Set
  As Current Schema's `/^mariadbSchema(\.system)?$/` off the current
  one.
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
    and `name_prefix` (mariadb-shell-plugins #154); on an older one the
    tree cannot list, so `MINIMUM_SHELL_VERSION` may not be below the
    release that ships it. The server refuses an `offset` without a
    `limit`; the tree never sends one, as it always lists from row 0.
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
    (`matchesFilter`). A filtered listing that comes back empty shows one
    **No Matches row** (`INoMatchesNode`, `NoMatchesTreeItem`,
    `No schemas start with 'x'`, `$(search-stop)`); a click runs
    `mariadb.filterRows` and Clear Filter sits beside it, both handed
    the row and acting on its parent (`filterTargetOf`, which the two
    command handlers in `extension.ts` share). An unfiltered empty
    listing stays empty.
  - `include_system_schemas: false` leaves out only what `db.list_schemas`
    classifies as system: `mysql`, `information_schema` and the REST
    metadata schemas. `performance_schema` and `sys` are still `User
    Schema` there, so Hide System Schemas still shows them.
  - **Known limits.** Load More lists every row shown again, so the
    tenth click of 200 fetches about 2,000 rows; fetching only the next
    page would need the rows kept between draws. The Actions log counts
    the extra row asked for ("Listed 201 schemas" with 200 shown). With
    system schemas hidden, a current schema dropped elsewhere still shows
    as a row (it is taken for one the server left out).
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
