# Commands

Every command the extension contributes, and where it appears.

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md).

| Command | Title | Where |
| --- | --- | --- |
| `mariadb.refreshConnections` | Refresh Connections | Connections view title |
| `mariadb.showOverview` | Show MariaDB Overview | Connections view title (`$(home)`); the palette. Opens the MariaDB Overview (see [overview.md](overview.md)), as the view's first showing does |
| `mariadb.toolbarAddConnection` | New Connection… | Connections view title (`+`). In the selection's folder, the top level when nothing is selected; hidden from the palette |
| `mariadb.editConnection` | Edit Connection | Connection context menu |
| `mariadb.deleteConnection` | Delete Connection | Connection context menu |
| `mariadb.duplicateConnection` | Duplicate Connection… | Connection context menu, between Edit and Delete. Opens the connection editor on a NEW connection filled in from this one (`ConnectionEditorPanel.show`'s `template`), in its folder, captioned `<caption> (copy)`; its password is not copied (the secret store keeps it). Saving it unchanged is refused, as is any new connection already in its list (`saveConnection`): the server would store it over the original. Hidden from the palette |
| `mariadb.loadSqlScript` | Load SQL Script from Disk… | Connection context menu. Opens a file picked (`.sql`, or any) and binds it to the connection, which wins over a header naming another. Hidden from the palette |
| `mariadb.showSystemSchemas` / `mariadb.hideSystemSchemas` | Show / Hide System Schemas | Connection context menu, one at a time by the row's `systemShown` / `systemHidden` segment. Per connection, kept in `globalState` (`SystemSchemaVisibility`); shown by default. Hidden from the palette |
| `mariadb.filterRows` / `mariadb.clearRowFilter` | Filter... / Clear Filter | Inline on (`$(filter)` on an open connection and on an object folder; `$(clear-all)` where filtered and on a No Matches row), and context menu of, a connection, object folder or No Matches row (which stands for the row it is under; a click on it is Filter...). Lists only the names starting with what was typed, ignoring case and accents; kept for the window (see connections-view.md). Hidden from the palette |
| `mariadb.loadMoreRows` | - | The command of a Load More row under a connection's schemas or an object folder's objects: lists the next page. Click only, not in `package.json` |
| `mariadb.addConnection` (on a folder) | New Connection… | Inline on, and context menu of, a folder: the new connection starts in it |
| `mariadb.newFolder` | New Folder… | Context menu of folders; the palette and the empty view's welcome link (top level). Prompts for a name, relative to that folder |
| `mariadb.toolbarNewFolder` | New Folder… | View toolbar. In the selection's folder, the top level when nothing is selected; hidden from the palette |
| `mariadb.newFolderWithSelection` | New Folder with Selection… | Context menu of connections. Prompts for a name and files the selected connections in the new folder, inside the folder they share |
| `mariadb.renameFolder` | Rename Folder… | Context menu of every folder. Re-files everything in and below it |
| `mariadb.setFolderColor` | Set Folder Color… | Context menu of every folder. One of the connections' six colors, or None; kept in the extension (see connection-folders.md). Hidden from the palette |
| `mariadb.removeFolder` | Remove Folder | Context menu of an EMPTY folder only |
| `mariadb.retryConnection` | Retry | Inline on, and context menu of, a connection's failed-to-open row |
| `mariadb.copyConnectionUri` | Copy Connection URI | Connection context menu (the whole URI, which the tree shortens) |
| `mariadb.connect` | Connect | Connection context menu; the inline button only in the explicit connect mode |
| `mariadb.disconnect` | Disconnect | Connection context menu |
| `mariadb.newSqlEditor` | New SQL Editor | Connection row, beside Connect: inline with the Overview's new-script icon (`images/{light,dark}/newScript.svg`, a copy of `webview/src/assets/overview/newScript.svg`), and its menu |
| `mariadb.newNotebook` | New Notebook | Connection row: inline after New SQL Editor with the Overview's new-notebook icon (`images/{light,dark}/newNotebook.svg`), and its context menu; the Overview's New Notebook; the palette, on the default connection. Opens an untitled MariaDB Notebook (see [notebooks.md](notebooks.md)) |
| `mariadb.selectNotebookConnection` | Select Connection | MariaDB Notebook toolbar, status bar while a notebook is active; the palette in a notebook |
| `mariadb.setDefaultConnection` | Set as Default Connection | Connection context menu |
| `mariadb.clearDefaultConnection` | Clear Default Connection | Connection context menu |
| `mariadb.newDeployment` | New Deployment… | MariaDB Deployments view title (`+`); its welcome content (as Create or Import a Deployment...); the palette. Opens the New Deployment wizard (see [deployments.md](deployments.md)) |
| `mariadb.refreshDeployments` | Refresh Deployments | MariaDB Deployments view title; Retry in its failed welcome content. Reads the sandboxes and REST Daemons again. Hidden from the palette |
| `mariadb.addSandbox` | New Sandbox… | Sandboxes & REST Daemons view title (`sandboxDatabaseAdd.svg`); the view's welcome content; the wizard's MariaDB Sandbox Instance |
| `mariadb.restd.newDaemon` | New REST Daemon… | Sandboxes & REST Daemons view title (`restDaemonAdd.svg`); the view's welcome content. Asks which stored connection, then opens Set Up MariaDB REST Daemon on it |
| `mariadb.refreshSandboxes` | Refresh Sandboxes & REST Daemons | Sandboxes & REST Daemons view title; Retry in its failed welcome content. Reads both lists again |
| `mariadb.startSandbox` | Start Sandbox | Inline on, and context menu of, a STOPPED sandbox. The sandbox and REST Daemon row commands show in the Deployments view too |
| `mariadb.stopSandbox` | Stop Sandbox | Inline on, and context menu of, a RUNNING sandbox |
| `mariadb.deleteSandbox` | Delete Sandbox | Inline on, and context menu of, every sandbox not busy. Asks first; stops a running one before deleting |
| `mariadb.restd.setUp` | Set Up MariaDB REST Daemon… | Context menu of a CONNECTED connection (`7_mrs`). Opens the `restd` MRS dialog (see [restd.md](restd.md)) |
| `mariadb.restd.start` | Start REST Daemon | Inline on, and context menu of, a STOPPED daemon |
| `mariadb.restd.stop` | Stop REST Daemon | Inline on, and context menu of, a RUNNING daemon |
| `mariadb.restd.openInBrowser` | Open in Browser | Context menu of a RUNNING daemon: its `https://localhost:<port>` |
| `mariadb.restd.openLog` | Open REST Daemon Log | Context menu of every daemon: its `log/mariadb-restd.log` |
| `mariadb.restd.delete` | Delete REST Daemon | Inline on, and context menu of, every daemon not busy. Asks first; drops the account the setup made through the deployment's connection, or offers to delete the folder only where its server cannot be reached |
| `mariadb.openSchemaDiagram` | Open Diagram | Inline on (`$(open-preview)`), and context menu of, a diagram under a schema's Diagrams folder in the Connections view; a double-click on the row too (`mariadb.diagramClicked`, the row's command, opens on the second click within 500 ms - VS Code trees have no double-click). Opens the schema's diagram viewer on that diagram (see modeler.md). Hidden from the palette |
| `mariadb.addToDiagram` | Add to Diagram | Context menu of a table, view, procedure or function in the Connections view and in MSM Projects, and of a referenced schema's table, view or sequence there. Places the objects selected on the open diagram of their schema, as dragging them there does (see object-details.md). Hidden from the palette |
| `mariadb.editTable` | Edit Table... | Context menu of a table in the Connections view and in MSM Projects, and a table card's menu on a diagram (`editTable` from the viewer). Opens the table editor in the editor group below (see table-editor.md). Hidden from the palette |
| `mariadb.addSchema` | Add Schema… | Context menu of a connection in the Connections view (`5_schemas@0`); the `+` in the Schemas heading of the Database Instance page opens the same. Opens the schema editor on a new schema (see schema-editor.md). Hidden from the palette |
| `mariadb.addView` / `addFunction` / `addProcedure` / `addSequence` / `addTrigger` / `addEvent` | Add View… (...) | Inline on (`$(add)`, `inline@0`), and first in the context menu of (`0_add@0`), the kind's object group in the Connections view; not in a system schema (`.system`). Opens the New <Kind> form in the MariaDB panel (see object-scripts.md). Hidden from the palette |
| `mariadb.createViewFromStatement` | Create View from Statement… | Editor context menu of SQL files and MariaDB Notebook SQL cells (`mariadb@3`); the palette in a SQL editor. Opens the New View from Statement form on the selection or the statement at the cursor (see object-scripts.md) |
| `mariadb.objectTemplates.open` / `clone` / `rename` / `delete` | Open Template / Clone Template… / Rename Template… / Delete Template… | The Object Templates view: a click opens; Clone inline (`$(copy)`) on every template; Rename and Delete (inline `$(trash)`) on the user's only. Hidden from the palette |
| `mariadb.objectTemplates.refresh` | Refresh | Object Templates view title: asks msm for its templates again |
| `mariadb.editSchema` | Edit Schema… | Inline on (`$(edit)`), and context menu of (`0_current@2`), a schema in the Connections view; a schema's hover button on the Database Instance page opens the same. Opens the schema editor on that schema, its name fixed. Hidden from the palette |
| `mariadb.selectRows` | Select Rows | Inline on (`toolbar-execute.svg`), and context menu of, a table or view in the Connections view. Runs `SELECT * FROM \`schema\`.\`name\`` and opens the result maximized, in an editor tab titled `schema.name`. Hidden from the palette |
| `mariadb.setCurrentSchema` | Set As Current Schema | Context menu of a schema in the Connections view that is not the current one (`mariadbSchema`, not `mariadbSchema.current`). See connections.md, "Current schema". Hidden from the palette |
| `mariadb.copyName` / `mariadb.copyCreateStatement` | Name / Create Statement | The **Copy to Clipboard** submenu (`mariadb.copyToClipboard`) of a schema or object in the Connections view. The name is bare; the statement is `SHOW CREATE ...`'s, read on the tree's session (`objectStatements.ts`). Hidden from the palette |
| `mariadb.sendNameToEditor` / `mariadb.sendCreateStatementToEditor` | Name / Create Statement | The **Send to SQL Editor** submenu (`mariadb.sendToEditor`) of the same rows. Replaces the selections of the SQL editor last active, or goes into a new one on the row's connection. Hidden from the palette |
| `mariadb.dropSchema`, `mariadb.drop<Table\|View\|Function\|Procedure\|Sequence\|Trigger\|Event>` | Drop Schema… / Drop Table… (...) | Last in the context menu of a schema, and of each object type's rows, in the Connections view. Modal confirmation, then runs `DROP ...` as a script (`runScript`): it shows in the Actions and redraws the connection. Hidden from the palette |
| `mariadb.dumpInstance` / `loadDump` / `copyInstance` | Dump Instance to Disk... / Load Dump from Disk... / Copy Instance to Another Server... | Dump and Load submenu of a connection. Open the util dialog; see dump-and-load.md. Hidden from the palette |
| `mariadb.dumpSchemas` / `copySchemas` | Dump Schema to Disk... / Copy Schema to Another Server... | Dump and Load submenu of a schema; every selected schema of the connection. Hidden from the palette |
| `mariadb.dumpTables` / `copyTables` | Dump Table to Disk... / Copy Table to Another Server... | Dump and Load submenu of a table or view; every selected one of the schema. Hidden from the palette |
| `mariadb.exportTable` / `importTable` | Export Table Data to File... / Import Data from File... | Dump and Load submenu of a table. Hidden from the palette |
| `mariadb.cancelTask` / `removeTask` | Cancel Task / Remove from List | Inline on, and context menu of, a running / finished (or interrupted) task in the Tasks view. Hidden from the palette |
| `mariadb.resumeTask` | Resume Load | Inline on, and context menu of, a load in the Tasks view that did not complete (`mariadbTask.finished.resumable`). Hidden from the palette |
| `mariadb.showTaskLog` | Show Log | A task's click and context menu: that task's own log file |
| `mariadb.showTaskOutput` / `clearFinishedTasks` | Show Task Output / Clear Finished Tasks | The Tasks view's title bar; Show Task Output (every task's messages, in one channel) also on a task's menu |
| `mariadb.msm.createProject` | New MSM Project... | MariaDB Schema Management submenu of an Explorer folder not named `*.msm.project`; the palette (the first workspace folder). Opens the dialog (see [msm.md](msm.md)) |
| `mariadb.msm.importLiveSchema` | New MSM Project from Schema... | A Connections view schema row (not the palette). Lists the schema's objects, opens the wizard on them, runs the import as a task (see [msm.md](msm.md)) |
| `mariadb.msm.addTable` ... `addSequence` | Add Table... / View... / Procedure... / Function... / Trigger... / Event... / Sequence... | An MSM project's object group row, inline `$(add)` and its menu. A table opens the table editor on a new table; the others are named and added from a template through msm (see [msm.md](msm.md)) |
| `mariadb.msm.deleteTable` ... `deleteSequence` | Delete Table... / View... / Procedure... / Function... / Trigger... / Event... / Sequence... | An MSM project's object row, its menu. Confirmed, then dropped by a DROP through `msm.set_schema_statements` (see [msm-schema-objects.md](msm-schema-objects.md)) |
| `mariadb.msm.openDefinition` | Open Definition | An MSM project's schema, object, referenced schema and object, and REST service / schema / object rows: inline `$(go-to-file)` and the menu. The statement in its file (a stored reference's file, a linked project's script) (see [object-details.md](object-details.md)) |
| `mariadb.msm.importSchemaReference` | Import Schema Reference... | An MSM project's schema row, its menu. A connection and a schema of it picked, stored as a reference by `msm.import_schema_reference` (see [object-details.md](object-details.md)). Hidden from the palette |
| `mariadb.msm.refreshSchemaReference` | Refresh Stored Reference... | A stored reference's row, its menu. A connection picked and a modal confirm, then the reference's file written again from it. Hidden from the palette |
| `mariadb.msm.removeReferencedSchema` | Remove Referenced Schema... | A referenced schema's row (stored or linked), its menu. msm's preview of the effects (figures each diagram loses, the stored file deleted, the project's own foreign keys and views into it as warnings) in a modal confirm, then the one write (see [object-details.md](object-details.md)). Hidden from the palette |
| `mariadb.msm.compareSchema` | Compare With... | An MSM project's row (inline `$(git-compare)` until a diff is on, and its menu: its own schema) and schema row and a referenced schema's row, their menu. The own schema against a release or a server's schema, a referenced one against a server's; the rows marked as git marks files (see [modeler-diff.md](modeler-diff.md)). Hidden from the palette |
| `mariadb.msm.clearSchemaDiff` | Clear Diff | Those rows once compared, their menu; a project's row with a diff on (`mariadbMsmProject.diffed`) inline `$(clear-all)` too, dropping all its schemas' diffs. Drops the marks. Hidden from the palette |
| `mariadb.msm.showInDiagram` | Show in Diagram | A diagram's layer, figure and group member rows below a project's diagram: inline `$(eye)` and the menu. Opens the diagram on the item, selected |
| `mariadb.msm.rowClicked` | Open | Every click on those rows that cannot be expanded (rows that can expand on a click instead; their double-click is two toggles, `ProjectNavigation.toggled`); a double-click does one of the two, or opens a diagram row's diagram. Not in the palette |
| `mariadb.msm.editObjectTemplate`, `resetObjectTemplate` | Edit Template... / Reset Template to msm's Default | The object group rows but Tables. The kind's template, the user's copy in the extension's storage |
| `mariadb.msm.showProjectInformation` | Show MSM Project Information... | MariaDB Schema Management submenu of a `*.msm.project` folder; the palette asks for the folder |
| `mariadb.msm.prepareRelease` | Prepare MSM Release... | As above |
| `mariadb.msm.generateDeploymentScript` | Generate MSM Deployment Script... | As above |
| `mariadb.msm.deploySchema` | Deploy MSM Schema... | As above; onto a configured connection |
| `mariadb.msm.addToProjects` | Add to MSM Projects | MariaDB Schema Management submenu of a `*.msm.project` folder; the palette asks for the folder. Adds it to the MSM Projects view where it is listed, or keeps its place |
| `mariadb.msm.newProjectInView` | New MSM Project... (`$(add)`) | MSM Projects toolbar, a folder row (inline and menu), the welcome content. A save dialog names the project folder, then New MSM Project opens on it, filed in the row's folder |
| `mariadb.msm.openProjectInView` | Open MSM Project... (`$(folder-opened)`) | MSM Projects toolbar, a folder row's menu, the welcome content. An open dialog picks a project folder or its `msm.project.json` |
| `mariadb.msm.editProject` | Edit MSM Project... (`$(edit)`) | A project row's menu; the palette asks for the folder. The development version and the view's folder, caption, color and MCP access, applied with Update |
| `mariadb.msm.removeFromProjects` | Remove from MSM Projects (`$(close)`) | A project row's menu; a missing project's inline button too. The folder stays on disk |
| `mariadb.msm.newProjectFolder` | New Folder... (`$(new-folder)`) | MSM Projects toolbar, a folder row's menu |
| `mariadb.msm.renameProjectFolder` | Rename Folder... | A folder row of MSM Projects |
| `mariadb.msm.setProjectFolderColor` | Set Folder Color... | As above |
| `mariadb.msm.removeProjectFolder` | Remove Folder | An empty folder row of MSM Projects |
| `mariadb.msm.refreshProjects` | Refresh MSM Projects (`$(refresh)`) | MSM Projects toolbar |

The four Explorer operations (information, release, deployment script, deploy) are on a project row of MSM Projects too, as inline icons (`$(info)`, `$(tag)`, `$(file-code)`, `$(cloud-upload)`) and in its menu; their handlers take a `vscode.Uri` from the Explorer or a row (`projectPathOf`).
| `mariadb.clearResultView` | Clear Actions | Result view toolbar |
| `mariadb.selectEditorConnection` | Select Connection for this SQL File | SQL editor toolbar, status bar |
| `mariadb.runSqlFile` | Run SQL Script | SQL editor toolbar, `Ctrl`/`Cmd`+`Enter` (not in a notebook cell, which runs itself) |
| `mariadb.runSqlStatement` | Run SQL Statement at Cursor | SQL editor toolbar, `Shift`+`Enter` |
| `mariadb.stopOnError.disable` / `.enable` | Stop on Error (on/off) | SQL editor toolbar, one shown at a time |
| `mariadb.restartMcpServer` | Restart MCP Server | Command palette |
| `mariadb.showMcpServerLog` | Show MCP Server Log | Command palette |
| `mariadb.lsp.restart` | Restart SQL Language Server | Command palette. Looks for `mariadb-lsp` again, so it is also how a server installed after a failed lookup is picked up (see [language-server.md](language-server.md)) |
| `mariadb.mrs.configure` | Configure MariaDB REST Service... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.showPrivateItems` | Show Private Items | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.hidePrivateItems` | Hide Private Items | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.docs` | Browse the MariaDB REST Service Docs | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.addService` | Add REST Service... | REST Service rows; an MSM project's MariaDB REST Service row (`$(add)` and menu) (see [mrs.md](mrs.md)) |
| `mariadb.mrs.editService` | Edit REST Service... | REST Service rows (see [mrs.md](mrs.md)); a project's REST service rows of the MSM Projects view (see [mrs-msm.md](mrs-msm.md)) |
| `mariadb.mrs.deleteService` | Delete REST Service... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.setCurrentService` | Set as Current REST Service | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.linkAuthApp` | Link REST Authentication App... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.addAndLinkAuthApp` | Add and Link REST Authentication App... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.unlinkAuthApp` | Unlink REST Authentication App... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.copyCreateServiceSql` | Copy CREATE REST SERVICE Statement | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.copyCreateServiceSqlIncludeDatabaseEndpoints` | Copy CREATE REST SERVICE Statement Including Database Objects | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.dumpCreateServiceSql` | Dump REST SERVICE SQL Script... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.exportServiceSdk` | Dump REST Client SDK Files... | REST Service rows (see [mrs.md](mrs.md)); an MSM project's REST service rows (see [mrs-msm.md](mrs-msm.md)) |
| `mariadb.mrs.dumpServiceAsProject` | Dump REST Service as REST Project... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.loadProjectFromDisk` | Load REST Project from Disk... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.loadServiceFromDisk` | Load REST SERVICE SQL Script... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.addSchema` | Add Schema to REST Service... | REST Service rows; an MSM project's schema row (see [mrs.md](mrs.md)) |
| `mariadb.mrs.editSchema` | Edit REST Schema... | REST Service rows (see [mrs.md](mrs.md)); a project's REST schema rows of the MSM Projects view (see [mrs-msm.md](mrs-msm.md)) |
| `mariadb.mrs.deleteSchema` | Delete REST Schema... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.copyCreateSchemaSql` | Copy CREATE REST SCHEMA Statement | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.dumpCreateSchemaSql` | Dump CREATE REST SCHEMA Statement... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.addTableToService` / `addViewToService` / `addProcedureToService` / `addFunctionToService` | Add Table / View / Procedure / Function to REST Service... | A table, view, procedure or function row of the Connections view and of an MSM project, each on its own kind (`MRS_ADD_OBJECT_COMMANDS`; a menu entry's title is fixed per command); all run `addDbObject` (see [mrs.md](mrs.md)) |
| `mariadb.mrs.editDbObject` | Edit REST Object... | REST Service rows (see [mrs.md](mrs.md)); a project's REST object rows of the MSM Projects view, and a REST object figure's menu on a project's diagram (`editProjectRestObject`; see [mrs-msm.md](mrs-msm.md)) |
| `mariadb.mrs.deleteDbObject` | Delete REST Object... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.copyDbObjectRequestPath` | Copy REST Object Request Path | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.openDbObjectRequestPath` | Open REST Object Request Path in Web Browser | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.copyCreateDbObjectSql` | Copy CREATE REST OBJECT Statement | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.dumpCreateDbObjectSql` | Dump CREATE REST OBJECT Statement... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.addContentSet` | Add New REST Content Set... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.deployOpenApiUi` | Deploy OpenAPI Web UI... | REST Service rows: the content set dialog in its OpenAPI UI mode (see [mrs.md](mrs.md)) |
| `mariadb.mrs.addFolderAsContentSet` | Upload Folder to MariaDB REST Service... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.editContentSet` | Edit REST Content Set... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.deleteContentSet` | Delete REST Content Set... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.openContentSetRequestPath` | Open Content Set Request Path in Web Browser | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.copyCreateContentSetSql` | Copy CREATE REST CONTENT SET Statement | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.dumpCreateContentSetSql` | Dump CREATE REST CONTENT SET Statement... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.openContentFileRequestPath` | Open Content File Request Path in Web Browser | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.copyCreateContentFileSql` | Copy CREATE REST CONTENT FILE Statement | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.deleteContentFile` | Delete REST Content File... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.addAuthApp` | Add New Authentication App... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.editAuthApp` | Edit Authentication App... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.deleteAuthApp` | Delete Authentication App... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.copyCreateAuthAppSql` | Copy CREATE REST AUTH APP Statement | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.dumpCreateAuthAppSql` | Dump CREATE REST AUTH APP Statement... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.addUser` | Add User... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.editUser` | Edit User... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.deleteUser` | Delete User... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.copyCreateUserSql` | Copy CREATE REST USER Statement | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.dumpCreateUserSql` | Dump CREATE REST USER Statement... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.deleteDaemon` | Delete REST Daemon... | REST Service rows (see [mrs.md](mrs.md)) |
| `mariadb.mrs.rebuildMrsSdk` | Rebuild MRS SDK | Explorer, a `*.mrs.sdk` folder: from its server, or from the MSM project it was dumped from (see [mrs-msm.md](mrs-msm.md)) |

**The Connections view's toolbar has commands of its own.** VS Code runs a
tree view's toolbar commands with the tree's FOCUSED row as their argument
(`getActionsContext` returns `$focusedTreeItem: true`; the extension host
turns it into `focusedElement`), and a row stays focused after its
selection is cleared. Sharing `addConnection` / `newFolder` with the row
menus therefore created in whatever folder last had focus - a new folder
landed inside the first one. `toolbarAddConnection` and
`toolbarNewFolder` ignore their argument and go by
`connectionsView.selection` instead (`selectedFolder` in `extension.ts`):
a folder row is its own folder, a connection its `path`, a schema or
object its connection's (looked up in the cached list), several rows
their `commonFolder`, nothing selected the top level. The extension host
is handed `$selectedTreeItems: true` too but never turns it into an
argument, so the selection is not there to be had any other way. (A first
fix that always used the top level was wrong: a selected folder has to
count.) A test pins the toolbar to these commands; the mock tree view's
`select` sets its `selection`.
