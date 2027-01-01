# SQL highlighting in the dialogs

Status: implemented. lsp-server implemented `mariadb/highlight` as
proposed (lsp-server #81; first in mariadb-lsp 26.12.1). How it works now:
`.claude/context/language-server.md`, "The colours of the SQL the dialogs
show".

## Goal

The SQL the dialogs show read only (the table editor's SQL Preview, the
REST dialogs' SQL, and the like) is coloured.

- Simplicity comes first. The SQL may show as plain text at first and get
  its colours a moment later.
- `mariadb-lsp` is the only tokenizer: it parses the SQL in full. No
  grammar, tokenizer or word list goes into the webviews. The host classes
  the server's tokens as our grammar scopes them (with the grammar's
  function list), so the colours match the editor's.
- One UI control does it for every webview.

## Design

### 1. One request to the language server

A stateless request, `mariadb/highlight`, added to `mariadb-lsp`:

- Params: `{ text: string, sqlMode?: string, connection?: string }`.
  - `text`: one or more statements, delimiter `;`.
  - `sqlMode`: as in `mariadb/documentContext` (ANSI_QUOTES and the like).
  - `connection`: a connection URI, so the server can take that
    connection's `sql_mode` where it already has it, and classify
    identifiers later. It must not start a catalog reading.
- Result: `{ data: number[] }`, encoded as
  `textDocument/semanticTokens/full` against the legend of the initialize
  result; `null` above `semanticTokensFullLimit`.
- No document is created, no diagnostics are published, nothing is kept.
  It works before any document was opened.

lsp-server took this shape. The `sql_mode` comes from `sqlMode`, else from
the connection where the server has read it, else from its setting. An
older server answers -32601, so the extension checks no version.

Rejected: opening a synthetic document on the server (`didOpen`,
`semanticTokens/full`, `didClose`). It needs no server change, but costs
three messages per preview, and the diagnostics the server publishes for
those documents would have to be kept out of the Problems view.

### 2. One host-side function

`LanguageServer.highlight(sql, connection?)` in `src/lsp/`:

- starts the server if need be, as `format` does;
- sends `mariadb/highlight` with the text alone: generated SQL quotes
  names with backticks, so a connection's `sql_mode` would change nothing;
- decodes the answer into `[start, length, type]` triples (UTF-16
  offsets into the text), in a pure helper shared with the webviews;
- answers nothing when the server is unavailable, older than the request,
  or the request fails. The SQL then stays plain, with no error shown.

### 3. One message pair

- Webview to host: `highlightSql { id, sql }`.
- Host to webview: `sqlTokens { id, tokens }`.

`serveSqlHighlight(webview)` (`src/webview/sqlHighlight.ts`) answers them,
as a listener of its own, so no dialog's protocol carries them. The
`DialogPanel` base attaches it to every dialog; the table editor, the
result view, its maximized tab and Object Details attach it themselves.

### 4. One control

`<SqlCode sql={...} />` in `webview/src/`:

- renders the text as a plain `<pre>` at once and asks for its tokens,
  debounced;
- wraps the token ranges in spans when the answer arrives, and drops an
  answer for a text that is no longer shown;
- takes its colours from the colour theme: webviews cannot read a
  theme's token colours, so the host reads the theme's file and resolves
  its rules for the grammar's scopes; the page makes them a stylesheet,
  with brackets coloured by depth as the editor's bracket pair colours.
  Until they arrive, stand-ins built on the theme variables every webview
  gets apply.

Token types of the server's legend: keyword, string, number, comment,
variable, operator, function, parameter, identifier.

### 5. Where it is used

| Place | File |
| --- | --- |
| Table editor: SQL Preview, DDL tab | `webview/src/tableEditor/TableEditor.tsx` |
| Schema editor: SQL Preview | `webview/src/schemaEditor/SchemaEditor.tsx` |
| Result view: Preview SQL | `webview/src/SqlPreview.tsx` |
| New <Object> form: query preview | `webview/src/NewObjectForm.tsx` |
| JSON-Relational Duality View: SQL preview | `webview/src/mrs/DataMappingEditor.tsx` |
| Object Details: code block | `webview/src/details/ObjectDetails.tsx` |

Out of scope: SQL the user types into a field (textareas).

## Checked

- REST statements are covered: `mariadb-lsp` 26.12.0 lexes
  `CREATE REST VIEW ... { ... }` and `CREATE REST SERVICE ... OPTIONS {...}`
  and `check` accepts them, and the semantic tokens come from the same
  lexer. The REST annotations (`@INSERT`, `@SORTABLE`) get no class today;
  lsp-server was told.
- The server gives identifiers no class, so table and column names stay
  uncoloured until it classifies them. The control needs no change for
  that.

The REST dialogs' other blocks are JSON and error text, not SQL.

## Checked with mariadb-lsp 26.12.1

- `08-lsp` (UI test, `lsp` suite) opens the table editor's DDL tab on the
  sandbox's `uitest.city` and finds it coloured: keywords, backticked
  names, `NULL` as a constant, a type before `(` as a keyword, the theme's
  keyword colour apart from plain text, brackets by depth.
- A name spelled as a non-reserved keyword (`id`, unquoted) is now an
  identifier: the server finds it from a parse.
