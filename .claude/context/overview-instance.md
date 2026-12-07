# The Database Instance page

The Overview's first sub-page: what MySQL Workbench's Administration -
Server Status page showed of a server, for one connection, opened by a
click on its tile. How sub-pages work in general (the router, the path,
moving a page out, collapsed sections) is in [overview.md](overview.md).

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md).

| File | Purpose |
| --- | --- |
| `src/overview/instance/instanceModel.ts` | `IInstanceInfo`, the variables and plugins read (`INFO_VARIABLES`, `INFO_STATUS`, `INFO_PLUGINS`), turning name / value rows into it (`variablesOf`, `instanceInfoOf`, `featuresOf`, `directoriesOf`), `formatDuration`, `runningSince`. Pure; shared by the webview and the host. |
| `src/overview/instance/instanceStatus.ts` | The live status: `STATUS_INTERVAL`, `STATUS_WINDOW`, `STATUS_GAP`, `STATUS_VARIABLES`, a sample (`statusSampleOf`) and the cards' figures from two samples (`statusPointOf`), `pointsWithin`. Pure; shared. |
| `src/overview/instance/instanceReader.ts` | `IInstanceReader`, the one place with the page's SQL (`INFO_SQL`, `STATUS_SQL`), and `SqlInstanceReader` over a `RowsQuery` (in `extension.ts`: `connect` on the UI Backend, `executeSql`, `rowsOf`). |
| `src/overview/instance/instanceMonitor.ts` | `InstanceMonitors` / `InstanceMonitor`: per connection, the poll while any tab holds it, the watchers told of each point, the points of the window; `release` (a tab closed), `stop` (the tile's mark or the page's pause: sets `paused`), `resume` (clears it and holds), `retain` (deleted connections). |
| `src/overview/instance/instancePageController.ts` | The page's controller: reads once it starts and on `retry`, drops a read the page closed on or a newer one overtook; starts the live status for its tab (`hold`) unless the monitor is `paused` (then it posts `statusStopped`), watches it while the page is shown, `pauseStatus` stops it, `resumeStatus` resumes it. |
| `src/overview/instance/instanceProtocol.ts` | `instanceInfo`, `instanceFailed`, `statusHistory`, `statusPoint`, `statusFailed`, `statusStopped` to the page; `retry`, `resumeStatus` from it - inside the overview's `page` messages. |
| `webview/src/overview/instance/InstancePage.tsx` | The page: the Server Status section - the header, the cards, the features and directories. |
| `webview/src/overview/instance/StatusCards.tsx` | The live cards (`STATUS_CARDS`) as hand-made SVG on `graphMath.ts`'s `linePath` and `linearTicks`; `StatusFigures` (a card's legend); `formatFigure`, `ticksOf`, `gapsOf`. |

## What it does now

- **The title**, in the Server Status section: the connection's icon, as
  tall as the Connection Name label and its caption (or address) beside
  it, on one line, cut with `…` where it does not fit (the whole name as
  its tooltip). Under it, from the left
  edge as the lists below: Host, Socket, Port, Version (`version` and
  `version_comment`), Compiled For and Running Since (from `Uptime`, as a
  date and a duration) - `n/a` where the server says nothing.
- **Server Directories and Available Server Features** are sections of
  their own inside Server Status (`CollapsibleSection` with `minor`:
  `instance.directories`, `instance.features`), collapsed per workspace
  as the rest, and **collapsed until the user expands them** (the user's
  call: `toggle`'s `startCollapsed`).
- **The server's state over the cards**: Connecting..., Running, or Not
  Reachable with the error and a Retry button, and **the pause button**
  at the right end of that line (`PollMark`, the tile's mark: a pulse, a
  stop sign under the pointer; paused, a pause sign, a start sign under
  the pointer - no "Paused" text). Pausing (`pauseStatus`) stops the poll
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
  the page connects a connection that was not open.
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
  `Bytes_received` per second), Queries (`Questions`, `Com_select` per
  second), InnoDB Buffer Pool (usage from `Innodb_buffer_pool_pages_free`
  / `_total`, 0 to 100%), InnoDB I/O (`Innodb_data_reads`, `_writes` per
  second), Memory (`Memory_used`). Workbench's CPU/Load (it ran `uptime`
  on the host) is replaced by Running threads and Memory; Key Efficiency
  (the MyISAM key cache) is dropped (the user's calls). The chart takes
  the height a caption row of its own would have (`calc(40px + 0.9em)`),
  so the legend beside the caption gives the lines more room, not a
  shorter card. In the light theme (`body.vscode-light`) the cards get a
  1px inset `box-shadow` border of their background mixed with 3% black:
  the widget background is all but white there (a darker background was
  tried and judged too heavy at any strength).
- **Polled every 3 seconds** (Workbench's interval, `STATUS_SQL`, only
  the variables used) on the UI Backend session, **from when the page
  opens until the tab that opened it closes** - the overview's or a moved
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
  the tree is not opened again by the poll (`wasDisconnected`): its reads
  fail, saying so, until the user opens it; opening the page does. A read
  that ends after a stop is kept with the points but not sent, so the
  page keeps its resume button. A rate is the counter's
  delta over the real time between two samples, none across a gap longer
  than `STATUS_GAP` (2.5 intervals) or a restart (`Uptime` going down).
  The poll's own statement is left out: one running thread, one
  `Com_select` and one `Questions` a sample.
- **The history is the host's**, per connection: a page shown starts
  with `statusHistory` (the window's points), then a `statusPoint` a
  sample, so a page moved out or opened again has the last 5 minutes at
  once. A stretch without samples is shaded and breaks the lines. A
  failed poll says so above the cards until the next point.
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

## Still to build, as the user decided

In this order:

1. **Schemas**: the first `mariadb.connections.schemaPageSize` schemas
   (`db.list_schemas`, the connection's system schemas hidden as in the
   Connections view), Load More past them, as large icons - the schema
   icon above, the name below in two lines at most, broken after `_`, `-`
   or a space - in a section of a maximum height that scrolls. **A clicked
   schema's icon becomes a tab label, and its content opens directly
   under that icon's row**, the full width, pushing the rows after it
   down (Workbench's Physical Schemas, not below the whole grid): Tables
   (n items), Views, Routines and so on as small icons, listed on demand,
   `objectPageSize` at a time. Another schema's click moves the tab; the
   open one's closes it.
2. **User Accounts**: large icons, `user@host`, roles told apart; not
   expandable yet. Where `mysql.user` cannot be read, the section says so.
