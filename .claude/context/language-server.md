# The SQL language server

`mariadb-lsp`, the MariaDB SQL language server from the
[lsp-server](https://github.com/mariadb-corporation/lsp-server) repository:
how the extension finds it, starts it, and tells it which connection a
document runs on. What the server itself does (diagnostics, completion,
hover, outline, live catalogs, `mariadb/*` messages) is in that
repository's `docs/language-server.md`.

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md).

## `src/lsp/`

| File | Purpose |
| --- | --- |
| `locator.ts` | Finds the binary: `mariadb.lsp.path` alone when set, else `mariadb-lsp` on the PATH, else the one next to `mariadb-shell` in a MariaDB Shell installation, newest version directory first (`shellInstallPath`: `<installPrefix>/<version>/bin/mariadb-lsp`, `.exe` on Windows; the prefix is the shell lookup's, `~/.local/share/mariadb-shell`, `%LOCALAPPDATA%\Programs\mariadb-shell` or `MARIADB_SHELL_PREFIX`). The shell's install scripts (`install.sh`, `install.ps1`) put it there; `~/.local/bin` is not looked at, since only the shell's own symlinks go there. Each candidate is probed with `--version`, which has to print `mariadb-lsp <x.y.z>` at least `MINIMUM_LSP_VERSION` (26.9.4, the first with `--version`). Shares `ShellEnvironment` and the version helpers with the shell lookup. |
| `languageServer.ts` | `LanguageServer`, the controller: states `stopped` / `starting` / `running` / `unavailable`, the restart on settings changes, the `mariadb/documentContext` notifications. Talks to the client through `ILanguageClientHandle`, so it is tested with a fake. |
| `dbCall.ts` | `answerDbCall`: the server's `mariadb/dbCall` requests (`{connection, tool, arguments}`) made as typed `db.*` calls on the MCP server, on a session of its own (`LANGUAGE_SERVER_SESSION`, "Language Server") on that URI, opened if need be: on the tree's, a click in the tree and its Object Details queued behind every table the server described. Only `db.list_schemas`, `db.list_objects`, `db.get_object_details`, `db.get_schema_columns` and `db.execute_sql`. The listings' `limit`, `offset` and `name_prefix` (and `include_system_schemas`) are passed on, as are `db.list_objects`' `object_type` `"all"` or a list of types and `object_names` (mariadb-shell-plugins #178): they keep a reading to one page or one schema, which is the point of lsp-server's on-demand reading (2026-12-05); until then they were dropped and every listing read everything. A plugin before #178 lacks those forms: where `db.list_objects` does not take `object_names` (`IMariaDbApi.hasTool(tool, argument)`, from its listed input schema), they are refused for good before a session is opened, with a message naming #178 - mariadb-lsp has no fallback for such a plugin since lsp-server #75 (28cef84), so the refusal is what tells the user why completion stays empty, and a plugin that old would also ignore `object_names` and list everything. A tool error stays retryable. `db.execute_sql` runs only the statements in `ALLOWED_SQL` (compared with runs of blanks as one space and no `;` at the end; see PROJECT_CONTEXT.md, "Kept in sync with lsp-server"); anything else, and a bad argument, is refused for good (`DbCallError.permanent`), before anything is opened. A refused statement is logged in the MariaDB channel, the one place a server newer than the list shows. A URI that is not a configured connection is refused but may be asked again: it may be added later. `db.get_schema_columns` (a schema's tables and views, columns, keys and outgoing foreign keys in one call; agreed with lsp-server 2026-12-02 so the server stops describing table by table) takes `schema_name` and, only where sent, `object_names` (strings), `limit` (whole, >= 1) and `offset` (whole, >= 0), anything else refused for good. Each tool is an entry of `TOOLS`, which checks its arguments before anything is opened and returns the call to make. Any tool the MCP server lacks (`IMariaDbApi.hasTool`, its tool list read once per server start - not the shell's version, as a build between releases has a new tool under the older number) is refused for good, before a session is opened. |
| `settings.ts` | `serverSettings`: the `mariadb.lsp.*` settings under the server's option names (`progressThresholdMB` becomes bytes; values the server would refuse are left out), and which settings restart the server and which are sent to it. |
| `parseProgress.ts` | `ParseProgressStatus`: the status bar entry for `mariadb/parseProgress`. |
| `nodeClient.ts` | The only file importing `vscode-languageclient/node`: the `LanguageClient` (id `mariadb.lsp`, output channel **MariaDB SQL Language Server**), the document selector (`mariadb-sql` and `sql`, `file`, `untitled` and `vscode-notebook-cell` - a notebook's SQL cells), and the middleware. `extension.test.ts` mocks this module, since the library needs the real `vscode`. The server process is spawned here (server options as a function) rather than by the library, which keeps its process private and, after a failed start, neither stops nor kills it: the handle kills it after a failed start and after `stop()`. All clients share one output channel; the library's own is not disposed on `stop()`, so every restart left another behind. |

## Lifecycle

- **Started lazily**, like the MCP server: when the first SQL document
  opens, or at activation when one is already open. Nothing is spawned
  for a window without SQL.
- **Not found** means a log line in the MariaDB channel and the state
  `unavailable`: no notification, and no new lookup on every file opened.
  `MariaDB: Restart SQL Language Server` (`mariadb.lsp.restart`), or a
  change of `mariadb.lsp.enabled` / `path` / `threads`, looks again.
  When the extension had to install the MariaDB Shell (`ensureShell`),
  `LanguageServer.shellInstalled` looks again (after a lookup still under
  way), since the shell's package carries the server. There is no
  download of the server alone.
- **Crashes**: `vscode-languageclient` restarts a crashed server itself;
  when it gives up (`State.Stopped` not caused by us, `onDidStop`), the
  state goes to `unavailable` with a log line, and a restart brings it
  back. A stop or restart while the server is still starting stops that
  client too, so a server that never answers `initialize` cannot hold
  them for good.
- **Arguments**: `lsp --stdio --mcp`, plus `--threads N` when
  `mariadb.lsp.threads` is above 0. `--mcp` makes the server read every
  connection's catalog through the extension (below) instead of
  connecting itself. `mariadb.lsp.trace.server` is read
  by the client library itself (it follows the client id).
- **Formatting**: the server advertises `documentFormattingProvider` and
  `documentRangeFormattingProvider` (queries only; lsp-server plan P8), so
  "Format Document" works through the language client; `keywordCase`,
  `lineWidth`, `indentClauses` and `indentRoutineClauses` (clauses one
  level deeper than the statement's first line, at the top level and in
  routine bodies) apply; `indentation` (`editor`, the default: the editor's
  `tabSize`/`insertSpaces`; or `tab`, `2 spaces`, `4 spaces`) sets one
  level of indentation, also for the lines completion adds. The
  editor toolbar's format button (`mariadb.formatSql`, icon
  `toolbar-format.svg`, shown while `mariadb.lsp.enabled`) calls
  `LanguageServer.format`, which starts the server and runs VS Code's
  `editor.action.formatSelection` for a selection, else
  `editor.action.formatDocument`: one formatting path for the button,
  the commands and format-on-save. Another SQL formatter set as
  `editor.defaultFormatter` takes the button too, for `sql` files above
  all. A warning when no server runs; nothing done when another editor
  became active while the server started (`"skipped"`); a status bar note
  when the document did not change, which says only that: a request that
  failed is reported by the language client, in its output channel.
  UI tests: Format Document, the button with and without a selection.
- **Outline**: the server's `textDocument/documentSymbol` (schema >
  tables with columns and keys, views, routines, ...) reaches VS Code's
  Outline view, breadcrumbs and Go to Symbol through the language client
  as it is; the extension adds nothing. UI test: the Explorer's Outline
  for a table, a view and a function, and a click on a symbol moving the
  cursor to it.
- **MSM `SOURCE` includes** (lsp-server plan P9,
  `docs/plans/source-includes.md` there): the server reads the files a
  development script's `SOURCE '<path>'[<start>:<end>];` lines include, as
  msm's release does. The extension adds nothing; all of it comes
  through the language client as it is:
  - **Outline:** included objects sit on their directive, `· file:line` in the description.
  - **Links and completion:** `textDocument/documentLink` on the paths; path completion, with `/` added to the trigger characters, the server answering an empty list for `/` outside a `SOURCE` path.
  - **File watcher:** the server registers a `**/*.sql` watcher through `client/registerCapability`, which the library honours, so a section changed on disk is read again.
  - **Navigation and diagnostics:** definition, hover, references and rename across the files; diagnostics with code `source`.
  - **Section files opened alone:** a section opened on its own takes an open including script's schema, `sql_mode` and delimiter. That comes below `mariadb/documentContext`: a `sqlMode`, `delimiter` or `currentSchema` the extension sends wins.

  UI test: a script on disk with one section, its table in the Outline under the script's schema with `140_tables.sql:2`, and path completion listing the section.

  Not done:
  - **Running a script with `SOURCE` lines:** `executeScript` sends the editor's text inline, so they reach the server as they are. Once MariaDB Shell's `db.execute_sql_script` expands them (a `source_dir` argument for inline scripts was proposed to the shell-plugins session), `executeScript` should pass the document's folder for a file-backed editor, left out for a shell that does not have the argument.
  - **`mariadb/outline`:** the extension does not read it. A future reader must take `source` positions as positions in the included files.
- **Settings**: `catalogFiles`, `catalogRefreshSeconds`, `keywordCase`,
  `indentation`, `lineWidth`, `indentClauses`, `indentRoutineClauses`,
  `completionAddsTables` (booleans; anything else is the default), `sqlMode`,
  `serverVersion`, `debounceMs`, `maxDiagnostics` and
  `progressThresholdMB` go to the server as initialization options. A
  change is sent as `workspace/didChangeConfiguration`
  (`{settings: {mariadb: ...}}`, every key each time, so one put back to
  its default reaches the server too), except for `serverVersion`, which
  restarts it like `enabled`, `path` and `threads`: the server ignores a
  version it cannot read, so an emptied setting could not take it back to
  its own. The settings' defaults are the server's.
- **Catalogs through the MCP server (`--mcp`).** The server connects to
  no database: for a connection's tables, columns, routines and
  `sql_mode` it sends `mariadb/dbCall` requests, which `nodeClient.ts`
  hands to `answerDbCall`. The extension's one stdio MCP server serves
  both, the credentials never leave the extension, and no localhost port
  is opened (the HTTP transport was weighed for a second MCP client and
  rejected for that). The calls go to the connection open on the URI,
  on a session of its own (`LANGUAGE_SERVER_SESSION`, `Language Server`
  in the Actions grid), opened if need be: on an editor's session
  completion would wait for whatever the editor runs, and on the tree's
  (`UI Backend`, as it was until 2026-12) a click in the tree and its
  Object Details waited behind every table the server described. A file
  bound to a connection opens it when the server first reads its
  catalog. Collapsing the connection in the tree does not close that
  session; after Restart MCP Server it opens again on the next read, once the restart lifts the `wasDisconnected` marks with `forgetDisconnects` after the new server runs; Disconnect closes every one,
  and one still being opened is closed as it arrives
  (`ConnectionManager`'s abandoned opens; a connect after the disconnect
  opens anew). A connection disconnected as a whole is not opened again
  for the server (`wasDisconnected`): its reads are refused, to be asked
  again, until a run, the tree or anything else connects it. That session
  does not follow a `SET sql_mode` or `USE` run in an editor, so the
  editors' session's state goes with each document's context (below).
  The server reads only what a document needs (lsp-server #75, asked for
  to keep the load off servers with thousands of schemas, the user's
  rule: no call that has no use): a reading is the `sql_mode` query and
  one page of schema names; the current schema's objects are listed up
  front (`db.list_objects` `"all"`, a page), any other schema only when a
  document names it, and details only for the objects a request meets
  (`db.get_schema_columns` by name). A failed call is a JSON-RPC error
  with `data.permanent`; the server retries the others with its
  back-off, and `mariadb/refreshCatalog` reads again at once. It needs
  mariadb-shell-plugins #178 (`"all"`, `object_names`) and
  `db.get_schema_columns`, with no fallback for older plugins (lsp-server
  #75, 28cef84: the shell and its plugins ship with it). `dbCall.ts`
  still refuses for good, naming #178, the forms a plugin before it
  lacks, where its `db.list_objects` does not list `object_names` among
  its arguments (kept on the user's decision, 2026-12-05): the reason
  shows instead of a tool error retried forever, and such a plugin
  would also ignore `object_names` and list everything. Every tool error
  (maybe a lost connection) stays retryable.
- Stopped in `deactivate()` before the connections and the MCP session.
- A start that throws past its own handling leaves the state
  `unavailable`, never `starting`, which every later `start()` and
  `stop()` would wait on.

## Which connection a document runs on

The server reads a connection's catalog, `sql_mode` and version through
the extension, by the URI. The controller sends `mariadb/documentContext`
with `{textDocument: {uri}, connection, sqlMode?, currentSchema?}`,
`connection` being `SqlEditorBinding.connectionFor` (picked, header,
default), and the other two what the editors' session reported (below):

- after the client's `didOpen` (middleware), since the server ignores a
  context for a document it does not have open; a document opened while
  the server was starting gets it once the start has settled;
- when the binding binds a document by hand (`onDidBindConnection`),
  when the connections change (the default among them), and on an edit of
  the document, which may have changed its header line;
- when what the editors' session reported changes (`onDidChangeSession`);
- only when it differs from what was last sent for that document, and
  `null` when a document lost its connection. Nothing is sent for a
  document that never had one: the server starts without.

**After a run.** The server reads a connection's catalog when a document
first names it and then only when asked (`catalogRefreshSeconds` is not
set), so a table created from an editor would never be completed. The
binding tells listeners every script it ran (`onDidRunScript`, failed runs
too) and whether a `CREATE`, `ALTER`, `DROP` or `RENAME` of it succeeded
(`changesCatalog`, the same flag that redraws the Connections view; see
[connections.md](connections.md)), and when one did the controller sends
`mariadb/refreshCatalog` naming a document the server has open on that
connection; none open on it, nothing is sent. The script goes along as
`sql`, exactly as it ran, with `currentSchema`, the schema the editors'
session was in as it started (the listener's fourth argument, read after
the session was put into a picked schema and before the script's own
`USE`): the server finds the schemas the script's CREATE, ALTER, DROP and
RENAME statements changed - the extension parses no SQL for that - and
reads again only what it had read of those, the schema list only after a
CREATE or DROP SCHEMA (agreed with lsp-server 2026-12-05, to keep the
load off servers with thousands of schemas). A server before these
members ignores them and reads the whole catalog again, so they are
always sent - but for a script longer than `REFRESH_SQL_MAX_BYTES`
(256 KiB of UTF-8; a dump or a schema script, which changes most of what
was read anyway), which leaves both out: the server then reads again
only what it had read, not splitting the script (agreed with lsp-server
2026-12-05; its own chunk size for splitting).
`LanguageServer.refreshCatalog` does the same for a load, a copy (the
target's connection) or an import that finished (`UtilCommands`' host
`refresh(uri)`), and with no connection, for every catalog, from the
Connections view's refresh button; neither has a script to send, and the
server then reads again whatever it had read. Changes from other clients, or from
an agent through the MCP server, are seen only after that button or with
`catalogRefreshSeconds`.
The UI test's completion of the sandbox's tables depends on this: the
schema is created after the first SQL editor opened.

**The editors' session.** What the editors' session on a connection is
in (`sessionOf`, `onDidChangeSession`, put together in `extension.ts`):
the full `sql_mode` every run reports, kept by `SqlModes`, and the schema,
kept by `CurrentSchemas` - after a run whose script has `USE` or drops a
schema (also one that failed), `SELECT DATABASE()` read on that session
(`SqlEditorBinding`), or one picked in the Connections view, which the
next run is put into (see connections.md, "Current schema"). The
controller sends them as `sqlMode` and `currentSchema` with the document's
context, and again when they change. Each message is whole: until a run
reported something, or once the connection closed, they are left out and
the server takes the connection's own, which a new session shares. It is
dropped once no editors' session (a numbered label) is open on the
connection, whether the tree's or the language server's is or not; the schema once nothing is open
on it. Kept per connection, like the ANSI_QUOTES state: two editor
sessions on one connection share the last report.

## Progress of a large file's check

For a file of at least `progressThresholdMB` (4 MB by default) the server
sends `mariadb/parseProgress` while it checks it. `ParseProgressStatus`
shows `Checking SQL 42%` on the left of the status bar: the active
editor's file if it is being checked, else any, with `(+N)` for the
others; hidden when no check is under way. The item is created on the
first report (the activation test counts status bar items). Reports from
a client that has been stopped are dropped (`#generation`), and a closed
file or a stopped server clears its entries.

The client tells the server it does not take work done progress
(`window.workDoneProgress: false`, a static feature registered after the
library's own, so it has the last word); otherwise the server would also
report "Checking SQL" through VS Code's own progress, twice in the status
bar. The checks of a few megabytes are over in milliseconds, too quick for
a UI test to catch; the unit tests cover it.

## The colours of the SQL the dialogs show

SQL shown read only in a webview (the table editor's SQL Preview and DDL
tab, the schema editor's SQL Preview, the result view's Preview SQL, the
New <Object> form's statement, the JSON-Relational Duality View's SQL
preview, Object Details' code) is coloured as an editor colours it: the server's tokens,
through `mariadb/highlight` (lsp-server #81; first in mariadb-lsp 26.12.1;
a text's semantic tokens with no document open, so nothing is published
for it), classed as our TextMate grammar scopes them and coloured as the
colour theme colours those scopes.

- **Classes** (`src/webview/sqlTokens.ts`): `SQL_TOKEN_SCOPES` names each
  class with the grammar scope it stands for, and `decodeSemanticTokens`
  classes each server token as the grammar would: `NULL`/`TRUE`/`FALSE`/
  `UNKNOWN` constants, `@INSERT` annotations, backticked names apart from
  plain ones, `'` and `"` strings, block and line comments, `@@` and `@`
  variables. A name before `(` (the server's `function`) is a function
  only if the grammar's function list has it, else a keyword if the
  grammar's reserved or unreserved words have it (`VARCHAR(`), else a name
  (`my_func(`, `orders(`); the word lists come from `syntaxes/words.json`,
  passed in by `languageServer.ts` to keep them out of the webview
  bundles. A REST path, `/` and a name any number of times after a blank
  or at the start, is one `restPath` token, as the grammar has it (`a/b`
  stays a division); the server sends the `/` as an operator and the name
  as an identifier.
- **Theme** (`src/webview/themeColors.ts`): webviews get a theme's
  workbench colours as CSS variables, but not its token colours, so the
  host reads the theme's file. The theme in use is `workbench.colorTheme`
  (its default where unset), or a preferred one under
  `window.autoDetectColorScheme`, or the preferred high contrast one where
  the system switched to high contrast (`window.autoDetectHighContrast`)
  and the setting names no `hc-*` theme; its file is found by id or label in
  `vscode.extensions.all` (the built-in themes are there too), read as
  JSONC (`jsonc-parser`), its `include`s first, then
  `editor.tokenColorCustomizations`
  (the shorthands with VS Code's scopes, `textMateRules`, the `[theme]`
  part). `styleOf` resolves a scope as TextMate themes do: the most
  specific selector wins (more segments in its last scope, then more
  ancestors), then the later rule; colour and font style each from the
  best rule that sets one; a selector naming an ancestor other than the
  grammar's root misses; ` - ` exclusions apply. A `.tmTheme` file gives no
  styles, and the stand-ins stay.
- **Host** (`src/webview/sqlHighlight.ts`): `serveSqlHighlight(webview)`
  is a listener of its own on a webview. It answers `highlightSql
  {id, sql, colors?}` with `sqlTokens {id, tokens, colors?}`: a page asks
  for the colours (`colors: true`) until it has them, so a page reloaded
  in the same webview, or one that missed a `sqlColors` because it had
  shown no SQL yet, asks again; the host keeps no record of who has them.
  `watchSqlColors` (started at activation with `readSqlColors` and
  `SQL_COLOR_SETTINGS`) reads them once, and again on a change of theme
  (its own event, whether by setting or by the system's) or of
  `editor.tokenColorCustomizations` / `editor.bracketPairColorization`,
  then sends `sqlColors` to every served webview. A served
  webview is dropped when its host disposes the listener (every host does,
  with its view) or a post to it fails. `DialogPanel` attaches it to every
  dialog; the table editor, the result view, its maximized tab and Object
  Details attach it themselves.
- **Webview** (`webview/src/SqlCode.tsx`, `sqlTheme.ts`): the one control.
  It shows the text at once in the editor's foreground, as a `<pre>` (a
  `<code>` with `inline`: the result view's preview is a button). Once the
  text has stayed the same for `HIGHLIGHT_DELAY_MS`, it asks for its
  tokens. Each control keeps the tokens it got, so a text dropped from the
  shared cache stays coloured where it is shown; an answer for a text no
  longer shown is not used. The last 50 texts' tokens are kept, as
  promises, so a text asked for twice is asked once and a preview shown
  again is coloured at once; an empty answer is not kept, so a text shown
  before the server was there is asked for again. A text over `HIGHLIGHT_MAX_LENGTH` (100,000
  UTF-16 units) stays plain. `applySqlColors` makes the colours one
  `<style>` and marks the root `data-sql-themed`, which turns off the
  stand-ins of `sqlCode.css`; colours with no styles (a theme that could
  not be read) leave the stand-ins on.
- **Brackets** are coloured by depth, as the editor's bracket pair
  colourisation does: those between tokens and those the server calls
  operators (`{` `}`). Each carries its depth in both pools (`sql-b-N`
  across kinds, `sql-bi-N` per kind), and the stylesheet styles the one
  `editor.bracketPairColorization.independentColorPoolPerBracketType`
  asks for, with the `--vscode-editorBracketHighlight-foreground1..6`
  colours the theme leaves visible, in turn; a closing bracket with no
  partner gets the unexpected-bracket colour. Off where
  `editor.bracketPairColorization.enabled` is.
- **`SqlHighlightContext`** says where tokens come from: the host
  (`hostHighlight`) by default, null under a notebook cell, where `App`
  runs on the renderer's transport and may not post itself, so there the
  preview stays plain.
- **Controller:** `LanguageServer.highlight(sql)` starts the server, as
  `format` does, so a dialog opened with no SQL file open is coloured too.
  It sends `{text}` only: generated SQL quotes names with backticks, so
  the connection's `sql_mode` would change nothing. It decodes against the
  legend of the initialize result (`ILanguageClientHandle.tokenTypes`), so
  a type a server lacks (`identifier` before 26.12.1's) is simply not
  coloured. If there is no server, the server is older than the request
  (-32601) or anything fails, nothing is coloured and nothing is said.
- **What the server sends:** keywords, strings, numbers, comments,
  variables, operators, functions, parameters, and names (`identifier`,
  backticks included; a keyword used as a name, `id`, found from a parse;
  the names of REST paths); REST annotations (`@INSERT`, `id@NOCHECK`) as
  keywords in `CREATE [OR REPLACE] REST` and `ALTER REST` of a
  JSON-Relational Duality View, procedure or function only. `(` `)` get no token.
- **The messages share the webview's channel**, so each side must leave
  the other's alone. `DialogPanel` keeps `highlightSql` from the dialogs'
  `onMessage`: the schema editor's and the MRS dialogs' `default:` branch
  takes an unknown message for a cancel and closes. Object Details' page
  reads only `show` and `item`: it took any message as a new diagram
  item, and a `sqlTokens` answer emptied it. A host or page with a
  catch-all branch that gets `SqlCode` must do the same. The test mock's
  webview (`src/test/mocks/vscode.ts`) keeps every listener, as VS Code's
  does, so tests see both; it also has `window.activeColorTheme`,
  `fireColorThemeChange` and `extensions.all`.
- **Tests:** `src/test/grammar/sqlTokenScopes.test.ts` runs a sample of
  each class through the real grammar and checks `SQL_TOKEN_SCOPES` and
  the constant words against it, so a grammar edit that renames a scope
  fails there. Unit tests of the decoder and its classes, the theme reader
  (on the rules of "Dark 2026" that decide SQL), the stylesheet, the host
  helper, the controller and the control; a dialog staying open on a
  request (`schemaEditorPanel.test.ts`), Object Details keeping its item
  on an answer. The UI test (`08-lsp`, "colours the table editor's DDL")
  opens the table editor on `uitest.city` and checks the DDL tab's classes,
  the theme's keyword colour and the brackets' depths; it needs mariadb-lsp
  26.12.1 or later.
- **Asking the server by hand:** `mariadb-lsp lsp --stdio` (a bare
  `mariadb-lsp` prints its usage and exits), then `initialize` with
  `textDocument.semanticTokens` among the capabilities, and
  `mariadb/highlight {text}`; the legend is in the answer to `initialize`.

## Semantic tokens are switched off on the client

VS Code takes the answer of one semantic token provider, newest
registered first, so the server's tokens would hide the extension's
ANSI_QUOTES marks (`src/editor/ansiQuotes.ts`). The server's tokens add
nothing over the TextMate grammar until it classifies identifiers, so
the middleware answers `undefined` for all three semantic token requests
and no request is sent. Drop that middleware, and the ANSI_QUOTES
provider, once the server's tokens cover both.

## Not done yet (plan P6 in lsp-server)

- No download of `mariadb-lsp` alone: it comes with the MariaDB Shell's
  package, so installing the shell (`ensureShell`) brings it only once
  the shell's package carries it. Until then the third lookup step finds
  nothing an installer put there.
- The gutter's statement markers and the run commands still use the
  TypeScript scanner (`src/sql/statementSpans.ts`), not the server's
  statements.
- No setting for the server's `delimiter` default or
  `semanticTokensFullLimit` (the tokens are off).
