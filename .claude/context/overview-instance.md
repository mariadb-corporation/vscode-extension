# The Database Instance page

The Overview's first sub-page: what MySQL Workbench's Administration -
Server Status page showed of a server, for one connection, opened by a
click on its tile. How sub-pages work in general (the router, the path,
moving a page out, collapsed sections) is in [overview.md](overview.md).

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md).

| File | Purpose |
| --- | --- |
| `src/overview/instance/instanceModel.ts` | `IInstanceInfo`, the variables and plugins read (`INFO_VARIABLES`, `INFO_STATUS`, `INFO_PLUGINS`), turning name / value rows into it (`variablesOf`, `instanceInfoOf`, `featuresOf`, `directoriesOf`), `formatDuration`, `runningSince`; `IUserAccount`, `accountsOf`, `accountName` (`user@host`; a role without a host - MariaDB's - by its name, a MySQL role, which has one, with it). Pure; shared by the webview and the host. |
| `src/overview/instance/instanceStatus.ts` | The live status: `STATUS_INTERVAL`, `STATUS_WINDOW`, `STATUS_GAP`, `STATUS_VARIABLES`, a sample (`statusSampleOf`) and the cards' figures from two samples (`statusPointOf`), `pointsWithin`. Pure; shared. |
| `src/overview/instance/instanceReader.ts` | `IInstanceReader`, the one place with the page's SQL (`INFO_SQL`, `STATUS_SQL`), `usersSql` (the User Accounts batch from `mysql.user`), and `SqlInstanceReader` over a `RowsQuery` (in `extension.ts`: `connect` on the UI Backend, `executeSql`, `rowsOf`). |
| `src/overview/instance/instanceMonitor.ts` | `InstanceMonitors` / `InstanceMonitor`: per connection, its holders (the tabs) and one `PollState` - `polling`, `paused`, `denied`, `unreachable` - polled only with a holder and `polling`, so `hold` itself respects a stop; the watchers told of each point, the points of the window; `release` (a tab closed), `stop` (the tile's mark or the page's pause: `paused`), `resume` (back to `polling`), `reached` (the page read the server: `unreachable` back to `polling`), `retain` (deleted connections); a failed read turns it `denied` (a privilege error) or `unreachable`, its holders kept. |
| `src/overview/instance/instancePageController.ts` | The page's controller: reads once it starts and on `retry`, drops a read the page closed on or a newer one overtook; holds the live status for its tab and calls `reached` only once a read succeeded - the monitor itself keeps a `paused` or `denied` one stopped, and the controller posts `statusStopped` / `statusDenied` for it as the page opens; watches it while the page is shown, `pauseStatus` stops it, `resumeStatus` resumes it. |
| `src/overview/instance/instanceProtocol.ts` | `instanceInfo`, `instanceFailed`, `statusHistory`, `statusPoint`, `statusFailed`, `statusDenied`, `statusStopped`, `schemas` / `schemasFailed`, `objects` / `objectsFailed` (a batch and its `offset`), `accounts` / `accountsFailed` (all on `IBatchMessage` / `IFailedBatchMessage`) to the page; `retry` (Connect), `pauseStatus`, `resumeStatus`, `listSchemas`, `listObjects`, `listAccounts`, `showObject`, `objectAction`, `editSchema` from it; `schemasChanged` to it - inside the overview's `page` messages. |
| `src/overview/instance/instanceCatalog.ts` | `IInstanceCatalog`, what the Schemas section lists and does (built in `extension.ts`: `db.list_schemas` / `db.list_objects` on the UI Backend session, Object Details' `show` and `reveal`, `runObjectAction`, `editSchema` and `onDidChangeSchemas` - see [schema-editor.md](schema-editor.md) - the view's page sizes: the accounts' is `schemaPageSize`); `listBatch`, a batch and whether more come (asks for one more than the page size); `IBatch<T>`, names or accounts. |
| `webview/src/overview/instance/InstancePage.tsx` | The page: the Server Status section - the header, the cards, the features and directories - the Schemas section and the User Accounts section. |
| `webview/src/overview/instance/SchemasSection.tsx` | The Schemas section: the schema grid, the opened schema's panel placed after its row (columns measured from `gridTemplateColumns`), and the groups (`ObjectGroup`). With its `project` prop it is the MSM Project page's too (see [overview-project.md](overview-project.md)): no Add / Edit Schema, the project's schema opened, referenced schemas with the referenced schema icon. |
| `webview/src/overview/instance/listing.tsx` | What the Schemas and User Accounts listings share: `useListing` (listed once shown and reached, again for a new read or after a failure; a filter typed before kept), `IListState`, `loading`, `withReply` (merges a batch, drops stale ones), `breakable`, `LoadMore`, `ListingNotes`, `FilterBox`. |
| `webview/src/overview/instance/UsersSection.tsx` | The User Accounts section: `AccountEntry`, the denied note. |
| `webview/src/overview/ScrollFade.tsx` | A box that scrolls past its height, faded at an edge with more beyond it (`useScrollFades` from `dialogParts.tsx`); the fades let clicks through. |
| `webview/src/overview/instance/StatusDonuts.tsx` | The two donut tiles: `mysqlDonuts` / `innodbDonuts` (a point to slices, hints and a center figure), `formatShare` (the page's one percentage writer); rings drawn with `graphMath`'s `pieAngles` / `arcPath` (even-odd fill), passed into `StatusCards`' grid as its children. |
| `webview/src/overview/instance/StatusCards.tsx` | The live cards (`STATUS_CARDS`) as hand-made SVG on `graphMath.ts`'s `linePath` and `linearTicks`; `StatusFigures` (a card's legend); `formatFigure`, `ticksOf`, `gapsOf`. |

## What it does now

- **The title**, in the Server Status section: the connection's icon, as
  tall as the Connection label and its caption (or address) beside
  it; at the label's right end, the server's state: Connecting...,
  Running or Not Reachable, then its dot. The name is on one line, cut with `…` where it does not fit (the whole name as
  its tooltip). Under it, from the left
  edge as the lists below: Host, Socket, Port, Version (`version` and
  `version_comment`), Compiled For and Running Since (from `Uptime`, as a
  date and a duration) - `n/a` where the server says nothing.
  Its title and facts are the shared `page-title` / `page-facts` classes
  of `webview/src/pageHeader.css`, which the MSM project's information
  (page and dialog) uses too: restyling one restyles both.
  **A small edit button right of the "Connection" label** (the user's
  call; `EditButton`, `page-label-edit`, the `edit` codicon) opens the
  connection's editor: `connectionAction` `edit`, as the tile's menu.
- **Server Directories and Available Server Features** are sections of
  their own inside Server Status (`CollapsibleSection` with `minor`:
  `instance.directories`, `instance.features`), collapsed per workspace
  as the rest, and **collapsed until the user expands them** (the user's
  call: `sectionToggle`'s `startCollapsed`).
- **Not Reachable** puts a Connect button (the `retry` message) under
  the title; the error is only the state's tooltip. No error text is
  shown in red, neither the server's nor a failed poll's (`statusFailed`
  only turns the page Not Reachable): a stopped server says enough by its
  state (the user's call).
  **The pause button** is at the Server Status heading's right end,
  nudged 2px up and left to sit centered under the toolbar's move-out
  button (`CollapsibleSection`'s `actions`; `PollMark`, the tile's mark: a pulse, a
  stop sign under the pointer; paused, a pause sign, a start sign under
  the pointer - no "Paused" text; disabled and dimmed while the page is
  Connecting... or Not Reachable, as nothing polls then). Pausing (`pauseStatus`) stops the poll
  for every tab, as the tile's mark does; a click again resumes it
  (`resumeStatus`).
- **Read once, as the page opens**, in one statement (`INFO_SQL`): the
  names shown from `information_schema.GLOBAL_VARIABLES` `UNION ALL`
  `GLOBAL_STATUS` `UNION ALL` `PLUGINS` (a plugin as `plugin:<name>`, its
  status as the value), aliased to `SHOW VARIABLES`' column names - the
  server answers the names in upper case, matched case-insensitively. It
  runs on the connection's **`UI Backend` session** (the tree's), so it
  never waits behind an editor's run nor touches its session. The reads
  go through `executeSql`, which the Actions tab does not report. Opening
  the page connects a connection that was not open, **quietly**
  (`connect`'s `{ quiet: true }`): the session's open is not reported in
  the Actions tab either, opened or failed, so a server that is down
  leaves no trail of errors there (the user's call).
- **Two columns** (the user's layout): the title and info, Server
  Directories and Available Server Features on the left (40%), the live
  cards on the right (60%: `2fr 3fr`), two to a row; one column under
  750 px.
- **Live cards**, as slipstream-menubar-item's stats panel draws them at
  half its size (uppercase caption cut with `…`, and on its right, top
  aligned with it, the legend: each line's label, color dot and latest
  figure; below them a line chart with a light
  grid, one line a minute, and the y labels on the right, 0 to peak x
  1.15, the ticks round in the unit shown): Connections
  (`Threads_connected`, `Threads_running`), Traffic (`Bytes_sent`,
  `Bytes_received` per second), SQL (SELECT: `Com_select`; DML: the sum
  of `DML_COUNTERS` - insert, update, delete, replace and their
  `_select` / `_multi` forms; Total: `Questions`; all per second - the
  old MySQL Shell dashboard's SELECT / DML / DDL with DDL dropped, as it
  is almost always 0, and Total kept for the load), InnoDB I/O
  (`Innodb_data_reads`, `_writes`, and Disk: `Innodb_buffer_pool_reads`,
  all per second). Workbench's CPU/Load (it ran `uptime` on the host) is
  replaced by Running threads; Key Efficiency (the MyISAM key cache) is
  dropped; the InnoDB Buffer Pool and Memory (`Memory_used`) line cards
  are dropped to save height, the buffer pool's usage left to its donut
  (the user's calls). The chart takes
  the height a caption row of its own would have (`calc(40px + 0.9em)`),
  so the legend beside the caption gives the lines more room, not a
  shorter card. In the light theme (`body.vscode-light`) the cards get a
  1px inset `box-shadow` border of their background mixed with 3% black:
  the widget background is all but white there (a darker background was
  tried and judged too heavy at any strength).
- **Two donut tiles under the cards**, without captions (only their
  `aria-label`s, MySQL Status and InnoDB Status) (`StatusDonuts`, the old MySQL
  Shell for VS Code's Performance Dashboard pies, the user's pick of
  six): MySQL Status - Table Cache (`Table_open_cache_hits` /
  `_misses`), Threads (running, idle = connected - running - the poll's,
  `Threads_cached`), Open Objects (`Open_files`, `_streams`,
  `_table_definitions`, `_tables`); InnoDB Status - InnoDB Buffer Pool
  (used / free), Checkpoint Age (`Innodb_checkpoint_age` against
  `Innodb_checkpoint_max_age`: age, available up to 7/8 of the maximum,
  where async flushing starts, and that last 1/8), Disk Read Ratio
  (`Innodb_buffer_pool_reads` / `_read_requests`). The old dashboard's
  cumulative `Threads_created` and `Opened_*` slices are left out, as is
  Transactions; ratios are since the server started. The latest point
  only, its key figure in the middle; **every slice and donut label has
  a `data-tooltip`** - never `title`, which a webview does not show. All
  their variables are in the same one `STATUS_SQL` statement.
- **Polled every 3 seconds** (Workbench's interval, `STATUS_SQL`, only
  the variables used) on the UI Backend session, **from when the page's
  info read (`INFO_SQL`) succeeds until the tab that opened it closes or
  a poll fails** - **a server not reached is never polled** (the user's
  call): the first failed poll makes it `unreachable` (not a pause) and
  the page turns Not Reachable (`statusFailed`); only Connect reading the
  server again (`reached`) starts it, for every tab still holding it. **A poll the user lacks a
  privilege for** (`isPrivilegeError`: errors 1044, 1142, 1143, 1227 as
  `(NNNN)` in the shell's text) stops it too, but the server was reached:
  the monitor turns `denied` (sticky like `paused`: opening the page does
  not poll), the page gets `statusDenied` and shows "Missing privileges
  to read the server's status" (the error as its tooltip) left of the
  pause button, which turns into a warning sign that tries again
  (`resumeStatus`). On MariaDB a user with no global privileges can still
  read `information_schema.GLOBAL_STATUS`, so this is for servers that
  restrict it. The tab is the overview's or a moved
  out page's - whether the tab is in front, the page still shown or the
  section collapsed (the user's call). Each tab is a holder of the
  connection's monitor; the poll stops with the last one. **The mark on a
  polled connection's tile** (`PollMark` over the icon's top right
  corner) stops it for every tab (the `stopPolling` connection action);
  a page then showing turns its pause button into a resume. **A stop,
  on the tile or the page, sticks** (the monitor's `paused`): opening
  the page again shows it paused and does not poll, until the user
  resumes it on the page - the user stopped it explicitly. It lasts for
  the extension's lifetime; only `retain` / `dispose` drop it with the
  monitor. The tiles learn which are polled
  from the listing (`polled`): a poll starting or stopping fires the
  overview's change event. Deleting the connection stops it too: the
  host's `list` drops the monitors of connections no longer listed
  (`retain`), with no listing of its own. A connection disconnected in
  the tree is not opened again by the poll (`wasDisconnected`): its read
  fails, which stops the poll; opening the page or Connect opens it. A read
  that ends after a stop is kept with the points but not sent, so the
  page keeps its resume button. A rate is the counter's
  delta over the real time between two samples, none across a gap longer
  than `STATUS_GAP` (2.5 intervals) or a restart (`Uptime` going down).
  The poll's own statement is left out: one running thread, one
  `Com_select` and one `Questions` a sample.
- **The history is the host's**, per connection: a page shown starts
  with `statusHistory` (the window's points), then a `statusPoint` a
  sample, so a page moved out or opened again has the last 5 minutes at
  once. A stretch without samples is shaded and breaks the lines.
- **Available Server Features** mapped to MariaDB (`featuresOf`), with
  On / Off dots or `n/a` where the server has no such variable:
  Performance Schema, Thread Pool (`thread_handling`), Semisync
  Replication (built in, `rpl_semi_sync_*_enabled`), SSL (`have_ssl`),
  PAM, Password Validation (`simple_password_check`,
  `cracklib_password_check`, `password_reuse_check`), Audit Log
  (`server_audit` and `server_audit_logging`), Galera (`wsrep_on`),
  Binary Log, Data-at-Rest Encryption (`innodb_encrypt_tables`), Query
  Cache, Event Scheduler, and the storage engines ColumnStore / Spider /
  S3 / CONNECT.
- **Server Directories** (`directoriesOf`): Base, Data, Plugins, Tmp, and
  the Error / General / Slow Query Log with their dots; a log file's
  relative path is under the data directory, `[Stored in database]`
  where `log_output` has no `FILE`, the error log `[Standard error]` where
  `log_error` is empty. Configuration File and Disk Space are left out:
  SQL cannot reach the host.
- **The Schemas section**, under Server Status (`instance.schemas`),
  listed only once the server is reached, and again after each new read
  (the open groups too): the first `mariadb.connections.schemaPageSize`
  schemas (`db.list_schemas` on the UI Backend session, the system
  schemas hidden where the Connections view hides them), then a "Load N
  more..." entry as the grid's last that lists only the next batch
  (`offset`, never the ones shown again; one more than the page size is
  asked for, to tell whether there are more) - objects alike,
  `objectPageSize` a batch. A grid of entries at least 180px wide,
  stretched to fill the row, as the objects' are: the schema icon
  (18px) on the left, the name beside it in two lines at most, broken
  after `_` or `-`, in a section of a maximum height (480px) that
  scrolls. **A clicked schema's entry becomes a tab label, and its panel
  opens directly under that entry's row**, the grid's full width (past
  its last column), pushing the rows after it down (Workbench's
  Physical Schemas). Another schema's click moves the tab; the open
  one's closes it. The panel holds the Connections view's seven groups
  (Tables, Views, Functions, Procedures, Sequences, Triggers, Events),
  without counts: nothing is read until a group opens; Tables starts
  open, the rest closed. A group whose listing failed is listed again
  when it opens again. Their objects are small icons; a click shows one
  in Object Details as selecting it in the Connections view does,
  revealing the view where it is hidden; on hover, a table has Edit
  Table and Select Rows buttons and a view Select Rows, as their rows in
  the view (`DETAILS_ACTIONS`), drawn over the name only while shown. A
  group's heading has a filter button at its right, shown on hover; the
  section's heading has one always shown, and right of it a **`+`, Add
  Schema**, which opens the schema editor on a new schema; **a schema's
  entry has an Edit Schema button** over its right end (none on a system
  schema: `listSchemas` gives `{ name, system }` and the `schemas`
  message a `system` list of the batch's system names), shown only while
  the pointer is on the entry (the entry and the button share a
  `.schema-entry` span: a button cannot hold another). The section lists
  again, its filter kept, when the host says the schemas changed
  (`schemasChanged`). `useSubPageMessages` calls the latest render's
  handler (kept in a ref), so a handler sees the current state. Either filter opens a text box with
  the focus in it and the filter icon left of it: a name prefix the
  server applies (`namePrefix`), typed with a short delay, Escape clears
  it. A reply for another filter or a stale offset is dropped. A section
  that scrolls past its height fades into the background at an edge
  with more beyond it (`ScrollFade`). The fades have no height until
  shown: 32px tall always, they overflowed a section of one short row,
  which then counted as scrolling and stayed faded.
- **The User Accounts section**, under Schemas (`instance.users`),
  **collapsed until the user expands it** (`sectionToggle`'s `startCollapsed`,
  the user's call) and listed only then - once the server is reached,
  and again after each new read - a spinner (the shared `spinner.css`)
  beside Loading... while the first batch is under way, and in Load
  More's place of its ellipsis while the next one is:
  the accounts of `mysql.user` (`usersSql`, the page's own SQL on the UI
  Backend session - no MCP tool lists them, the user's call), users
  before roles, by name and host, `schemaPageSize` a batch with the same
  "Load N more..." entry and a filter on the heading (the start of the
  user's name, whatever its case: `LOWER(User) LIKE LOWER(...)`, both
  sides lowered by the server; `!`, `%` and `_` escaped with `ESCAPE '!'`,
  as a backslash means two under `NO_BACKSLASH_ESCAPES`). Large icons in a grid of entries at least 210px wide: a user
  as `mrsUser.svg` (`overview-icon-user`, 32px) with its name over
  `@host` (an empty user name, an anonymous account, as `<anonymous>` in
  italics); a role as the `organization` codicon, the same size, its name
  over "Role" (MariaDB's `is_role`; on MySQL, which has no such column,
  a locked, expired account with no password, as `CREATE ROLE` makes it -
  the controller tells the two apart by the version the page read,
  `isMariaDb`). Not expandable yet. **Where
  `mysql.user` cannot be read** (`isPrivilegeError` on `accountsFailed`'s
  message, in the page) the section says "Your account may not read mysql.user, so
  the user accounts cannot be listed." with a warning sign, the error as
  its tooltip; any other failure is "Could not be listed: ..." as the
  Schemas say it.
