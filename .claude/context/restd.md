# The MariaDB REST Daemon

A sandbox deployed with the MariaDB REST Service, a REST Daemon set up for
any connection, the Sandboxes & REST Daemons view, and the Actions rows all of them
report. The daemon itself is
run by the MCP server's `restd` group: see the plugin's
`mcp_plugin/.claude/context/restd.md` for how mariadb-restd is driven.

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md).

## What the user decided

- **New Sandbox** gets a checkbox **Configure MariaDB REST Service** below
  the password choice, its note "Setting up the MariaDB REST Service on
  the Sandbox and start a MariaDB REST Daemon to serve the REST
  endpoints". Ticked, it shows REST Daemon Port next to REST Service Name
  (`/myService/v1`, its hint the URL `https://localhost:<port><path>`
  with what is typed), then REST User Name (`dba`) next to REST User
  Password, with the Configure dialog's password rules. Ticking it with
  no REST password takes the cursor there.
- **The REST Daemon port**, a sandbox's as a connection's: 8443, or the
  next free one (the user's call). The field's placeholder shows 8443, and it is left to
  the server unless typed.
- **After the deploy**, in this order: the action `configure` of `restd.run_action` (which
  configures the REST metadata where there is none, installs mariadb-restd
  where none at least `MINIMUM_RESTD_VERSION` is found, sets the daemon up
  and starts it), then the MRS auth
  app, the REST user, and the REST service, published and linked to `MRS`.
  The REST SQL is the MRS dialogs' own builders
  (`defaultAuthAppStatements`, `serviceDefaults` / `serviceStatements`).
- **A failure after the deploy keeps the sandbox**; the user sets the
  daemon up again from the connection's menu.
- **The Actions rows are sub-rows** of the sandbox's row, as a SQL
  script's statements are of its run: `ActionGroup` (`src/restd/
  actionGroup.ts`). The same for start / stop / delete of a sandbox that
  has a daemon: the daemon after the server on start, before it on stop
  and delete (`followSandbox`). A group whose only step is worded as it
  is shows as that one row while it runs and once done; a failed one
  keeps its step's row, with the error, under it (see
  [msm.md](msm.md)).
- **A row offers its log**: a `$(go-to-file)` button (the Tasks view's
  Show Log icon) beside the ↗ and → arrows, from `IActionRow.logPath`.
  A failed row's says why: failed dump & load task rows have it too, for
  their task log. A setup's failure text (all mariadb-restd printed) is
  written to `<storage>/restd-logs/`; a daemon that did not start points
  at its own `log/mariadb-restd.log`. A setup that installed mariadb-restd
  offers the install's log from the same folder although it succeeded
  (`installLogOf`, `ActionGroup`'s `logOfResult`), so a download of
  minutes can be looked at without knowing to scroll the output channel.
  Only a failed step's log is also the whole action's.
- **One view, Sandboxes & REST Daemons** (the user's call), id
  `mariadb.sandboxes`. `SandboxesAndDaemonsTreeProvider` draws it from
  `SandboxesTreeProvider` and `RestdTreeProvider`, which keep the lists
  and back no view of their own, as the Deployments view does: each sandbox with the
  daemons serving it (`sandbox_port`) under it, then every other daemon
  `restd.get_status` lists - any connection's, from
  `~/.mariadb-restd`, or a sandbox's whose sandbox is not listed - at the
  top level. Its welcome key is `mariadb.sandboxesAndDaemonsView`. A
  failed daemon listing is logged and the sandboxes shown without them; a
  failed sandbox listing still shows the daemons (see
  [sandboxes.md](sandboxes.md)). New REST Daemon with no stored
  connection says to add one first.
  Its toolbar: New Sandbox (`sandboxDatabaseAdd.svg`), **New REST Daemon**
  (`mariadb.restd.newDaemon`, `restDaemonAdd.svg`: asks which stored
  connection, any server's, then opens Set Up MariaDB REST Daemon on it),
  and Refresh, which reads both lists again. The daemon rows offer
  Start / Stop / Delete / Open Log / Open in Browser. Delete drops the
  account the setup created, through the deployment's connection; where
  that server cannot be reached it offers to delete the folder only.
- **The daemon rows' icons are the extension's own** (the user's call):
  `restDaemonRunning.svg` / `restDaemonNotActive.svg`, the state's dot
  colored in the image, a spinner while busy; the MRS tree's REST Daemon
  rows use `restDaemonRunning` for an active one, `restDaemonNotActive`,
  and `restDaemonError` where an upgrade is needed. No `server-process`
  codicon anywhere.
- **Set Up MariaDB REST Daemon…** on a connected connection's menu: the
  MRS dialog kind `restd` - port, the account's password (empty for the
  stored one; the server tests it and the privileges), and the metadata
  schema where the server has several. A refusal stays in the dialog.

## Files

- `src/mcp/restdApi.ts`: the `restd.*` tools; setup's timeout is 20 minutes
  (an install), the others 2. `MINIMUM_RESTD_VERSION` pins the daemon as
  `MINIMUM_SHELL_VERSION` pins the shell (its comment says how), and
  `/release` moves it as it moves the floor, to a published rest-daemon
  release whose tag carries the install scripts; every
  `configure` of `restd.run_action` carries it as `restd_version`. A shell whose
  plugin does not know it (every one up to 26.11.0) ignores it and installs
  the newest release; the floor's shell (26.12.0 and later) passes it on,
  so the pin is in effect wherever the extension installed the shell.
  `RestdApi` takes the MariaDB output channel's log (`session.ts` passes
  it): `configure` logs the answer's `install_output` where mariadb-restd
  was installed, one channel line per line, as `installer.ts` logs the
  shell's install - the plugin writes the lines in that shape (`Installing
  ... with <url>.`, `  installer: <line>`, `The installer exited ...`);
  the callers keep the same text in a log file for the setup's row
  (above). Plugins before
  mariadb-shell-plugins #90 answer without it, so nothing is logged there.
  A failed setup's error carries a failed install's log; it goes where the
  callers put failures (the row's log file, and the dialog's line on the
  channel), not through `RestdApi`. Not so an install that succeeded and
  a setup that failed after it (a deployment there already, a missing
  privilege, a taken port, `--setup` or the start): the plugin's error
  carries no install log, so the daemon just downloaded leaves no trace
  anywhere. That is the plugin's to fix (attach the install lines to the
  failures after it), not the extension's.
- `src/restd/actionGroup.ts`: one action with a row per step.
- `src/restd/sandboxRest.ts`: `deploySandboxWithRest`, `followSandbox`.
- `src/restd/restdCommands.ts`: the view's and the connection menu's
  commands, `writeRestdLog`.
- `src/tree/restdTreeProvider.ts`: the view. `deployments()` hands out
  one listing, in flight or done, shared by the view, the Deployments
  view and `src/restd/restdUrl.ts` (which matches tree rows against it
  for their request URLs, see mrs.md); `refresh()` drops it, a listing a
  refresh overtook is not kept, and a failed one is not kept either.
- `src/sandboxes/sandboxFields.ts`: the REST fields, `DEFAULT_RESTD_PORT`,
  `restServiceUrl`, `sandboxRestOptions`.
- `src/mrs/mrsDialogs.ts`: the `restd` dialog's fields and validation;
  `servicePathProblem` and `defaultAuthAppStatements`, shared with the
  sandbox dialog.
- `ui-test/tests/07-restd.test.ts`, suite `restd` (`npm run
  ui-test:restd`): needs a mariadb-restd where the server looks for one.

## The HTTPS certificate

- **The box:** New Sandbox's REST section and the Set Up MariaDB REST Daemon
  dialog offer "Register the REST Daemon's HTTPS certificate with the
  system", ticked by default.
  - It is offered only while the system does not trust it yet: the panel
    asks `restd.get_status` (detail `certificate`) as it loads (`restCertificateTrusted`
    in the sandbox dialog's load message, `certificateTrusted` in the restd
    dialog's context).
  - A status that cannot be read offers the box. That does no harm:
    registering a trusted certificate does nothing.
- **Its step:** "Registering the HTTPS Certificate" is a sub-row of its own,
  and in the sandbox flow the last one, so a cancelled system dialog fails
  only that row.
- **The UI tests untick it** (`declineCertificate`). Ticked, it would bring
  up a system dialog no test can answer.

## Gotchas

- **The extension makes no daemon calls of its own for a sandbox's start,
  stop or delete**: the MCP sandbox tools follow every daemon of the sandbox
  and answer `{message, restd}`, and `followSandbox` makes a row of each
  `restd` entry (with its log where it failed). Whether to put the action's
  group up front is told by `RestdTreeProvider`'s cached list; a daemon
  it does not know of yet gets its rows once the call says so.
- **A sandbox's steps can be watched on any connection**: they are General
  Actions, which every connection's Actions tab shows among its own (see
  result-view.md); there is no hold on the panel any more.
- **A grouped deploy calls the plain sandbox API** (`plainSandboxApi` in
  `extension.ts`), not the logging one, which would put up a row of its
  own; `SandboxStore.settle(port)` then updates the Sandboxes view.
- **The connection's REST Daemon lives in the real `~/.mariadb-restd`**
  during the UI test too; the test deletes it again.
