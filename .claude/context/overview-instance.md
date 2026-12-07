# The Database Instance page

The Overview's first sub-page: what MySQL Workbench's Administration -
Server Status page showed of a server, for one connection, opened by a
click on its tile. How sub-pages work in general (the router, the path,
moving a page out, collapsed sections) is in [overview.md](overview.md).

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md).

| File | Purpose |
| --- | --- |
| `src/overview/instance/instanceModel.ts` | `IInstanceInfo`, the variables read (`INFO_VARIABLES`, `INFO_STATUS`), turning name / value rows into it (`variablesOf`, `instanceInfoOf`), `formatDuration`, `runningSince`. Pure; shared by the webview and the host. |
| `src/overview/instance/instanceReader.ts` | `IInstanceReader`, the one place with the page's SQL (`INFO_SQL`), and `SqlInstanceReader` over a `RowsQuery` (in `extension.ts`: `connect` on the UI Backend, `executeSql`, `rowsOf`). |
| `src/overview/instance/instancePageController.ts` | The page's controller: reads once it starts and on `retry`, drops a read the page closed on or a newer one overtook. |
| `src/overview/instance/instanceProtocol.ts` | `instanceInfo`, `instanceFailed` to the page; `retry` from it - inside the overview's `page` messages. |
| `webview/src/overview/instance/InstancePage.tsx` | The page: the Server Status section with the header. |

## What it does now

- **The header**, in the Server Status section: the connection's icon, its
  caption (or address), and Host, Socket, Port, Version (`version` and
  `version_comment`), Compiled For and Running Since (from `Uptime`, as a
  date and a duration) - `n/a` where the server says nothing. On the right
  the state: Connecting..., Running, or Not Reachable with the error and
  a Retry button.
- **Read once, as the page opens**, in one statement (`INFO_SQL`): the
  names shown from `information_schema.GLOBAL_VARIABLES` `UNION ALL`
  `GLOBAL_STATUS`, aliased to `SHOW VARIABLES`' column names - the server
  answers the names in upper case, matched case-insensitively. It runs on
  the connection's **`UI Backend` session** (the tree's),
  so it never waits behind an editor's run nor touches its session. The
  reads go through `executeSql`, which the Actions tab does not report.
  Opening the page connects a connection that was not open.

## Still to build, as the user decided

In this order:

1. **Live status** (Server Status section): poll every 3 seconds
   (Workbench's interval), only the status variables used, on the UI
   Backend session, and only while a tab shows the page and the section is
   expanded. Rates from counter deltas over the real elapsed time. A
   5-minute history kept in the host per connection, so a moved out or
   reopened page has it at once; stretches without samples shaded. Cards
   drawn as slipstream-menubar-item's stats panel (uppercase caption,
   figures with color dots, a line chart with a light grid and the y
   labels on the right, 0 to peak x 1.15), hand-made SVG on
   `webview/src/graphs/graphMath.ts`:
   Connections (`Threads_connected`, `Threads_running`), Traffic
   (`Bytes_sent`, `Bytes_received` per second), Queries (`Com_select`,
   `Questions` per second), InnoDB Buffer Pool (usage from
   `Innodb_buffer_pool_pages_free` / `_total`), InnoDB I/O
   (`Innodb_data_reads`, `Innodb_data_writes` per second), Memory
   (`Memory_used`). Workbench's CPU/Load (it ran `uptime` on the host) is
   replaced by Running Threads and Memory; Key Efficiency (the MyISAM key
   cache) is dropped; Configuration File and Disk Space are left out -
   SQL cannot reach the host. Then **Available Server Features** mapped to
   MariaDB (Performance Schema, Thread Pool, Semisync Replication, SSL,
   PAM, Password Validation, Audit Log, Galera, Binary Log, Data-at-Rest
   Encryption, Query Cache, Event Scheduler, ColumnStore / Spider / S3 /
   CONNECT) with On / Off / n/a dots, and **Server Directories** (Base,
   Data, Plugins, Tmp, Error / General / Slow Query Log with their dots).
2. **Schemas**: the first `mariadb.connections.schemaPageSize` schemas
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
3. **User Accounts**: large icons, `user@host`, roles told apart; not
   expandable yet. Where `mysql.user` cannot be read, the section says so.
