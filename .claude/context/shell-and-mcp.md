# The shell and the MCP server

Finding, installing and launching the MariaDB Shell, the MCP session it
hosts, what `--gui` changes about that server, and how its answers are
decoded.

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md). The connection editor,
which is what most of GUI mode exists for, is in
[connection-editor.md](connection-editor.md).

## `src/shell/`

| File | Purpose |
| --- | --- |
| `constants.ts` | Minimum shell version, MCP server arguments, installer URLs. |
| `version.ts` | Version parsing and comparison, including the `mariadb-shell --version` line. |
| `locator.ts` | Finds a usable shell on the PATH or among the managed installations. |
| `installer.ts` | Downloads the release's install script (`InstallScripts`), runs it as a file, reporting its progress. |
| `bootstrap.ts` | `ensureShell()` — locate, else install, else fail. |
| `shellResolver.ts` | `ShellResolver` — runs that lookup once however many callers ask, for both servers on the shell (this extension's and Copilot's, see [copilot.md](copilot.md)), telling each caller, late joiners too, when the installer runs. |
| `mcpServer.ts` | Builds the command that makes a shell host the MCP server, for this extension (`gui`) or for an agent such as Copilot (`agent`, without `--gui`). |
| `lineReader.ts` | Reassembles whole lines from chunked child process output. |
| `nodeRuntime.ts` | The real `child_process` / `fs` / `fetch` implementations of the interfaces above, `createNodeInstallScripts` among them. |
| `vscodeProgress.ts` | The `vscode.window.withProgress` implementation of `ProgressHost`. |

## `src/mcp/`

| File | Purpose |
| --- | --- |
| `types.ts` | The `db.*` result shapes and the `IMariaDbApi` interface. |
| `protocol.ts` | Decodes MCP tool results into the values the Python tools returned. |
| `mariaDbApi.ts` | The `db.*` tools as typed calls, and `IToolCaller`, whose `callTool` takes an optional `timeoutMs` for a tool that outlasts the SDK's 60 s default. `getObjectDetails` is the one call that classifies its failure: "no such object" is rejected as a typed `ObjectNotFoundError` (type, schema, name), so no caller matches error text - see [running-sql.md](running-sql.md). `hasTool(name, argument?)` answers by what the server lists, not by its version (a build between releases has a new tool or argument under the older number): `IToolCaller.listTools` gives each tool's name and its argument names (its input schema's `properties`), read once per API, as one API is one server's run, and asked again after a failed listing. A caller without `listTools` (most tests') has every tool and argument. |
| `sandboxApi.ts` | The `sandbox.*` tools as typed calls (`ISandboxApi`), with their timeouts; see [sandboxes.md](sandboxes.md). |
| `session.ts` | `McpSession` — starts the server once and hands out the API, and `sandboxApi` beside it on the same connection. |
| `serverStarter.ts` | `ServerStarter` — the whole way up (locate, install, start) once however many callers ask, and the phase the Connections view follows. |
| `sdkConnector.ts` | The real connector, on `@modelcontextprotocol/sdk`'s stdio transport. Passes `timeoutMs` as the request's `timeout`. Starts the server with `serverEnvironment()`: the SDK's default variables (HOME, PATH and the like; given no `env` it passes only those) plus every `MARIADB_*` one, as the shell reads its plugin path (`MARIADB_SHELL_PLUGINS_PATH`, `MARIADB_SHELL_DISABLE_BUILTIN_PLUGINS`) and the REST Daemon proxy settings from the environment only. Nothing else of the extension host's environment; the prefix ignores case on Windows, and values that look like shell functions are skipped as the SDK skips them. The other launches (Copilot's server, the version probe, `mariadb-lsp`) inherit the full environment. `listTools` pages through `tools/list` with plain requests, not `client.listTools()`: that caches the tools' output schemas and task modes and then checks every `callTool` against them, and each page clears the last one's. |

## Startup behaviour

The extension activates on `onStartupFinished` and on `onLanguage:` for
`mariadb-sql` and the built-in `sql`, but
starts **nothing** at activation: the MCP server comes up the first time
something actually needs it, so an editor that never touches MariaDB never
pays for a shell process. `ConnectionManager.api()` is the single place
that decides to start it, and `ensureShell()` in `src/shell/bootstrap.ts`
drives the shell lookup:

1. **PATH** — run `mariadb-shell --version` (`mariadb-shell.exe` on
   Windows) and accept it if it reports at least `MINIMUM_SHELL_VERSION`
   (in `src/shell/constants.ts`, set by the release tooling's
   `tools/update_version`; the HARD floor is 26.11.0: 26.9.3 is the first
   shell whose parser accepts `mariadb://`, which the MCP plugin stores
   connection URIs WITH, and 26.9.4 the first whose plugin serves
   `db.test_connection` and per-statement script results. 26.11.0 is the
   first with the shell's own tasks and the `task.*` tools that follow
   them, with no `util.get_task` to fall back to).
   A development build on the PATH that reports an older version is
   skipped, not used.
2. **Local installation** — look under the prefix the installer uses,
   `~/.local/share/mariadb-shell/<version>` on macOS and Linux and
   `%LOCALAPPDATA%\Programs\mariadb-shell\<version>` on Windows, honouring
   `MARIADB_SHELL_PREFIX`. Version directories are tried newest first; the
   binary at `<version>/bin/mariadb-shell` is probed, and what it reports
   wins over what the directory is called.
3. **Install** — if neither has a new enough shell, run the official
   installer for the platform with `MARIADB_SHELL_TAG` pinned: the
   release tag's own `install.sh` / `install.ps1`
   (`installScriptUrl`, `raw/v<version>/...`), downloaded with `fetch`
   into a temporary folder and run as a file - `/bin/sh <file>`, or
   `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy
   RemoteSigned -File <file>` - then deleted. **Never piped into an
   interpreter**: curl-into-bash and `irm | iex`, what the shell's own
   documentation has users paste, are what malware does and what a
   Marketplace malware scan is likeliest to flag
   (`tools/checkPackage.mts` keeps them out of the package). `RemoteSigned` is
   enough on Windows, whose default policy runs no script at all: a file
   the extension wrote has no mark of having come from the internet. A
   download that fails is an error of its own, naming the URL. It runs inside
   `vscode.window.withProgress()` at `ProgressLocation.Notification`; both
   installer scripts prefix their progress with `==> `, so `Downloading`,
   `Verifying checksum` and `Unpacking into ...` become the notification's
   message as they arrive. The notification is **cancellable**: the
   script's download is aborted, and the runner spawns the installer in
   its own process group (POSIX) and kills the group, so the curl the
   script runs goes too.

`McpSession` then starts
`<shell> -- mcp start-server --transport=stdio --gui` through the MCP SDK's
stdio transport, which owns the process. Its stdin and stdout carry the
protocol; stderr goes to the **MariaDB** output channel, read from the
SDK's PassThrough **before** `connect()` so a server that dies on the way
up still says why - its last lines are quoted in the error. An exit
nobody asked for is logged with a pointer to Restart MCP Server.

`ServerStarter` serializes the whole way up, not just the server start:
without it the tree, the toolbar and the panel each ran `ensureShell`
when the window opened and, finding no shell, each ran the installer into
the same directory. Its phases (`stopped`, `locating`, `installing`,
`starting`, `ready`, `failed`) drive the Connections view's welcome
content - see [connections.md](connections.md).

## What the MariaDB output channel says

Every line is timestamped. It is meant to be enough on its own to say why
something failed:

- On activation: extension version, VS Code version, platform, arch,
  Node, and the shell version needed.
- The lookup: the PATH searched (an editor started from the dock has a
  different PATH from a terminal), what `mariadb-shell` there reported
  and why it was not used, the local installations found and why each
  was skipped. `createNodeShellEnvironment(log)` adds why a probe could
  not run: not found, not executable (EACCES), timed out, or the error.
- The install: the script's URL, the full command (with
  `MARIADB_SHELL_TAG`), every installer line (curl's
  carriage-return progress bar filtered out), exit code and duration.
  The thrown error quotes the installer's own `install.sh:` /
  `install.ps1:` message and curl's error (`summarizeInstallerFailure`).
- The server: the start command, all of its stderr, a failed start, an
  unexpected exit.

Every error notification carries a **Show Log** button
(`src/errorMessages.ts`).

## GUI mode (`--gui`)

`--gui` tells the MCP server its client is this extension rather than an
autonomous agent, and that changes two things about the server:

- **Every local path is accessible.** Without it the server keeps an
  allowed-path list (`mcp.setup`) and asks, by MCP elicitation, before
  touching anything outside it. The extension names paths the user just
  picked in VS Code's own dialogs, so there is nothing left to confirm.
- **The connection list is writable**, through `db.add_connection`,
  `db.update_connection`, `db.delete_connection` and `db.test_connection`,
  which a server serves in this mode only. The last two exist for the
  editor: nothing can read a stored password back, so `update` is what
  re-keys a connection without one having to come out, and `test` is the
  only way to try credentials before the connection exists (`db.connect`
  opens configured connections only, and `add` stores on success).
  `db.test_connection` is GUI-only for a reason beyond symmetry: it opens a
  session to any host and credentials it is handed, which given to an
  autonomous client is a way to try passwords against any reachable server.
  There are then **two** lists, told apart by a `kind`:

  | kind | who owns it | secret prefix |
  | --- | --- | --- |
  | `mcp` (the default) | `mcp.setup`; every MCP client can open these | `MCP:CONN:` |
  | `gui` | this extension, via the tools above | `GUI:CONN:` |

  `db.list_connections` reports **one kind per call**, so the extension
  asks twice to see both and always knows which list an entry is in — which
  it needs, since a connection is deleted from the list it is in. The same
  server may be in both under different credentials; `db.connect` then
  opens the `gui` one.

  What it reports is `scheme://user@host:port` from shell 26.9.3 on. A
  connection configured before that is stored WITHOUT a scheme and is
  reported with `mariadb://` filled in — the key is left alone, so nothing
  had to migrate, and every tool resolves either spelling back to it. The
  one place the difference shows in the extension is a URI IT wrote down
  earlier: see `withDefaultScheme` in
  [`connections.md`](connections.md).

`MCP_SERVER_ARGS` in `src/shell/constants.ts` is where the flag is passed.
The shell's command line **refuses an option the plugin function does not
declare** (`ERROR: The following option is invalid: --bogusOption`, and no
server), checked against 26.11.2. So an option goes only to a shell known to
take it: `--gui` and `--toolNameSeparator` are both safe from
`MINIMUM_SHELL_VERSION` on, so `buildMcpServerCommand` checks no version.
`MariaDbApi.listConnections`/`addConnection`/`deleteConnection` leave `kind`
and `verify` out of the call entirely when they were not given, so a tool
older than those parameters still accepts the call.

### Tool names

The server names a tool `<group><separator><name>`. `mcp setup
--toolNameSeparator` saves a separator for every server, and `mcp
start-server --toolNameSeparator` sets it for one. This extension's client
calls the dotted names (`db.connect`). A `--gui` server keeps those
whatever `mcp setup` saved, so `MCP_SERVER_ARGS` passes no separator.
Copilot's server gets `_` (see [copilot.md](copilot.md)).

`start-server --toolNameSeparator` comes with mariadb-shell-plugins #134,
first in shell 26.11.3, the floor since extension 26.11.3, so
`AGENT_MCP_SERVER_ARGS` carries `--toolNameSeparator=_` itself.

To see what names a server serves, pipe `initialize`,
`notifications/initialized` and `tools/list` into
`mariadb-shell -- mcp start-server --transport=stdio [...]` and read the
`"name"` fields. To try plugin changes not yet in a shell release, the
shell loads its plugins from `~/.mariadb-shell/plugins`, whose entries can
be symlinks to a mariadb-shell-plugins checkout's `mcp_plugin`,
`msm_plugin` and so on. Pointing `MARIADB_SHELL_PLUGINS_PATH` at the
checkout's root instead fails with `ImportError: cannot import name
'sandbox'`.

## The MCP wire format

The server is a FastMCP server, so a tool's return value is rendered into
the `content` array rather than into one JSON document. `src/mcp/protocol.ts`
decodes all four shapes, which were read off the running server:

| Tool returns | `content` |
| --- | --- |
| a list | one text item per element (JSON for dicts, bare text for strings) |
| a dict | one text item holding its JSON |
| a scalar | one text item |
| an error | `isError: true`, the message as text |

A tool with a typed return annotation (`Optional[list]`, `str`, ...) also
sends the value itself as `structuredContent.result`; one annotated with a
bare `list` or `dict` does not. The text items are not always the value:
they flatten a list of lists (`[[1, 0, 0]]` arrives as "1", "0", "0") and
are empty for both `[]` and None. So `decodeList` takes the structured
result where it is a list (null: none), and the text items otherwise;
`decodeScalar` takes it where it is a string.

## The merged MCP tools

Five groups have a few tools that are told what to do by an argument
(mariadb-shell-plugins #270 to #276), and no other names for it, not under
`--gui` either. What that asks of the shell floor is in
[PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md)'s Known gaps.

- `sandbox.get_info` (detail) and `sandbox.run_action` (action);
  `restd.get_status` and `restd.run_action`; `util.dump` and `util.copy`
  (scope); `rest.dump_service` and `rest.load_service` (kind);
  `msm.get_project` (detail), `msm.run_release_action` (action) and
  `msm.import_schema` (source, `dry_run`).
- An argument the choice does not take is refused by name, and `false`,
  `""` and `[]` count as given: leave it out.
- What was a list comes wrapped under the name of what was asked,
  `{"instances": [...]}`: `decodeMember` in `src/mcp/protocol.ts`.
