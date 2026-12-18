# MariaDB Overview

The MariaDB Overview editor tab (its tab says just "Overview"): a welcome text headed "MariaDB Shell Workbench"
and a tile per connection and folder, then the MSM projects and the
deployments the same way, after the MySQL Shell for VS Code's
DB Connection Overview (`gui/frontend/src/modules/db-editor/ConnectionBrowser.tsx`
and `components/ui/ConnectionTile/` in mysql-shell-plugins).

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md).

| File | Purpose |
| --- | --- |
| `src/overview/overviewModel.ts` | The snapshot the page shows (every connection, the folders made with New Folder), the MSM projects (`IOverviewProjects`) and the deployments, and walking any of them: `folderContents`, `existingFolder` (generic over anything with a `path`), `folderTrail`; `IOverviewListings`, what the sub-pages are handed of the listings. Pure; shared by the webview and the host. |
| `src/overview/overviewProtocol.ts` | The messages: `greeting`, `connections`, `projects`, `deployments`, `failed` (with its `section`, an `OverviewSection`), `collapsed`, `showHome`, `showPage`, `page` to the page; `ready`, `open`, `newConnection`, `connectionAction`, `newProject`, `newDeployment`, `deploymentCommand`, `closeGreeting`, `openPage`, `closePage`, `movePageOut`, `showOverview`, `setCollapsed`, `page` from it. `OverviewPageRef` and `pageKey` name a sub-page; `PAGE_SECTIONS` says which listing each kind is in. |
| `src/overview/overviewPanelBase.ts` | `IOverviewHost`, and `OverviewPanelBase` (on `DialogPanel`): what the overview's tab and a moved out page's tab share - the bundle, the connections and the MSM projects (`shows`: a moved out tab lists only the one its page is in), the collapsed sections, the sub-page's controller and every click. |
| `src/overview/overviewPanel.ts` | `OverviewPanel` (one at a time), `overviewSnapshot`, which turns the stored connections into the snapshot, `overviewProjects` and `overviewDeployments`. |
| `src/overview/overviewPagePanel.ts` | `OverviewPagePanel`: a sub-page moved out into a tab of its own, one per `pageKey`. |
| `src/overview/overviewSubPage.ts` | `IOverviewSubPage`, the host's half of a sub-page, and `SubPageFactory`. |
| `webview/src/overview/` | `OverviewApp.tsx` (the router: the state, the messages, home or a sub-page), `HomePage.tsx`, `Tile.tsx`, `Section.tsx`, `PageToolbar.tsx`, `CollapsibleSection.tsx`, `pages.tsx` (the sub-page registry) and a folder per sub-page; `subPageStyles.css`. `webview/src/overview.tsx` is the entry (not `Overview.tsx`: macOS's file system is case-insensitive), `overviewStyles.css` the home page's styles, `assets/overview/` the MySQL Shell's icons, `vite.overview.config.ts` the build. |

## What the user decided

- **It opens with the views**, as the MySQL Shell's did: the first time
  one of the extension's three view containers (MariaDB Shell, MariaDB
  Schema Management, MariaDB Deployments) is shown in a window - its
  activity bar entry opened, or the window coming up with it open - and
  only then, once a window (the user's call). A container counts as shown
  where any of its tree views is (`containerViews` in `extension.ts`),
  since one may be collapsed.
  `mariadb.overview.showOnStartup` (default true) turns that off; the
  view's toolbar (`$(home)`) and **MariaDB: Show MariaDB Overview**
  (`mariadb.showOverview`) open it any time.
- **The welcome text** is the first line of the MySQL Shell's alone,
  "Welcome to the MariaDB Shell for VS Code extension." (the user dropped
  the rest); logo
  `images/activityBar-shell.svg` on the left of the title's two lines,
  "MariaDB Shell" (#DDD in a dark theme, as the logo) over a larger
  "Workbench" in MariaDB's gradient (one for dark, one for light). Its × sets
  `mariadb.overview.showGreeting` to false (globally); the setting turns it
  back on, on an open page too. The MySQL Shell's Learn More /
  Documentation links are left out: there is no public documentation to
  link to yet.
- **The tiles** are the MySQL Shell's, narrowed to 250 x 80 (the text
  keeps 15px clear of the right edge, 39px while a connection's actions
  column is shown on hover or focus), with its colors (dark and
  light, by VS Code's `vscode-light` body class, since VS Code's themes
  have no tile colors). Folders are not the MySQL Shell's bright orange
  (the user's call): an uncolored folder is plain grey, as Back is, so it
  can never be mistaken for a colored one - a yellow default, tried first,
  looked like a folder colored Yellow. A folder the user gave a color is a
  TINT: that chart color mixed into the editor background with `color-mix`
  (15% fill, 50% border), the text in the theme's foreground, so it is calm
  in any theme; the page sets it as `--tile-color` on the tile. A
  Back tile in a folder, folders first, then connections. Above them,
  "Database Connections" and a breadcrumb, `/` and a step per folder.
- **A click on a connection's tile opens its Database Instance page**
  (the user's call) - see
  [overview-instance.md](overview-instance.md). Hovering shows the actions
  column at its right:
  More Actions, New Notebook (`mariadb.newNotebook`, a MariaDB
  Notebook on the connection - see [notebooks.md](notebooks.md)) and New
  SQL Editor. More Actions has Edit Connection…, Copy Connection URI
  and Delete Connection…, the Connections view's own commands.
- **Each section's heading starts with its view container's activity
  bar icon** (the user's call): `activityBar-shell.svg` for Database
  Connections, `activityBar-msm.svg` for MSM Projects,
  `activityBar-dba.svg` for Database Deployments - `Section`'s `icon`,
  drawn as a mask (`overview-section-icon-<section>`, 20px) in the title's
  color, 2px right of the twistie (below).
- **The sections are headed as the primary side bar's views** (the
  user's call, measured on a screenshot of the side bar): a 1px line above
  each but the first (`--vscode-sideBarSectionHeader-border`, else the
  panel border),
  10px short of the page's left and right edges (`--overview-rule-inset`;
  the user asked for both ends, though the side bar's own line reaches
  its right border), the heading 6px under it, and a twistie
  (`codicon-chevron-down` / `-right`) that collapses and expands it. The
  twistie starts at the line's left end with a view's spacing (2px, 16px,
  2px), so the icon and the title sit 8px right of the tiles. The
  twistie, icon and title are one button; collapsed, the folder trail and
  the tiles go and the sections stack without the gap. Kept per
  workspace as `home.<section>` (`homeSectionKey`), as the sub-pages'
  sections are; a path step that goes to a section opens it.
- **No "New" tiles** (the user's call): at a heading's right end, left
  to right as a view's actions are, the section's buttons (`actions`) -
  New Connection / New MSM Project / New Deployment (`add`), Open MSM
  Project (`folder-opened`), New Folder (`codicon-new-folder`;
  Connections and MSM Projects, through `newFolderIn` and
  `MsmProjectsTreeProvider.newFolder` - the Deployments view's one
  folder is its own, so no New Folder there) - then the Schemas
  section's filter (`FilterBox`, `schema-filter-button`), all in the
  folder shown. Their icons are at 70% of the text's color
  (`color-mix`), as a view's actions (measured on a screenshot); a
  sub-page's section headings (`overview-subsection-actions`) draw theirs
  the same, all but the poll mark, which keeps its state's color. The filter is the page's
  alone (every item is listed already): the folder shown's folders and
  items whose names start with it, whatever their case, kept while the
  user walks the folders. An empty section says `No <noun> yet.`, an
  empty folder `This folder is empty.`, a filter that matches nothing
  that no name starts with it.
- **Tooltips are the page's own** (`data-tooltip` and `Tooltips` from
  `dialogParts.tsx`, the table editor's): a tile's (its URI, a folder's
  path, a sandbox's port), the hover actions' and Close Greeting's. A
  `title`'s tooltip often does not show in a webview, so the page has
  none.

- **MSM Projects**, the section between the connections and the
  deployments (the user's call): the MSM Projects view's list
  (`MsmProjectsTreeProvider.projects()`, its New Folder folders and folder
  colors), walked the same way, its folder kept in the webview state
  (`projectFolder`). A project's tile is its row: the label, the
  description (development version, `· MCP`; `missing`), MSM's activity
  bar icon (`overview-icon-msmProject`; the `warning` codicon for a
  missing one), its color down the left edge as
  a connection's. **A click opens its MSM Project page** - see
  [overview-project.md](overview-project.md) - **and shows its row in the
  MSM Projects view, expanded** (the user's call; `revealProject`,
  `reveal(node, { select, focus: false, expand })`, which switches to the
  Schema Management container while the overview keeps the focus). New MSM Project and Open
  MSM Project open their dialogs filed in the folder shown
  (`MsmCommands.newProjectInView`, `openProjectInView`). It
  lists again whenever the whole MSM Projects view is redrawn. A shell
  without the MSM Projects list says so in the section, as the view's
  welcome content does.
  **Hovering shows the actions column** (the user's call;
  `projectActions`): More Actions, Edit MSM Project (`edit` codicon) and
  Open Schema Diagram (`overview-icon-schemaDiagram`, the diagram rows'
  `schemaDiagram.svg`). **More Actions is the row's own menu, kept in
  sync**: `msmProjectCommandGroups` beside the row lists its commands by
  group (only Remove from MSM Projects for a missing one),
  `rowCommands.test.ts` holds it to package.json's `view/item/context`
  entries, and the host sends them titled (`IOverviewProject.menu`); a
  command added to the row's menu fails that test until it is added
  there. A pick, and Edit, send `projectCommand`; the host runs it on the
  listed row only if the row offers it now. The diagram button sends
  `projectDiagram`: the project's first diagram as msm lists them, else
  New Schema Diagram (the Diagram Setup editor, as from the row). Edit and the
  diagram are disabled on a missing project.
- **Database Deployments**, a third section below the projects: the
  Deployments view's folders and sandboxes, walked the same way (its own
  breadcrumb and Back, its folder kept in the webview state too); New
  Deployment opens the wizard (`mariadb.newDeployment`). A
  sandbox's tile is `localhost:<port>` with its version and state, and its
  REST Daemon's (`REST Daemon running`; `2 REST Daemons` for more) - the
  daemons get no tiles of their own (the user's call). It is sand, not
  the other tiles' blue (the user's call): `.overview-tile-deployment`
  sets the `--tile-*` colors, a light and a dark set; an MSM project's
  tile is green the same way (`.overview-tile-project`, the user's call). Its icon is its
  row's (`sandboxIcon`: the extension's own `sandboxDatabaseRunning` /
  `sandboxDatabaseOutline` images, multi-color (a green or grey state
  dot), so drawn as they are, not as a mask - the light variant, the
  dark one in a dark or dark high-contrast theme; the `loading~spin`
  codicon while busy; no codicon `vm` anywhere, the user's call). **A click on the tile does
  nothing** (the user's call; its cursor is the arrow): the menu is the
  hamburger's. **The host works the menu
  out**, from `sandboxCommandIds` / `restdCommandIds` beside the rows'
  `contextValue` (`rowCommands.test.ts` holds them to package.json's
  `when` clauses) and the manifest's titles; the page only draws it. A
  pick sends `deploymentCommand` with the command id; the host finds the
  row in the same listing, runs the command only if the row offers it
  now (the page may be older than the row's state), on that row.
  **Hovering shows the actions column, as a connection's** (the user's
  call; `deploymentActions`, the tile's `actions` a list of buttons):
  More Actions (Start, Stop, a separator, `Delete ...`, a separator, then
  **REST Daemon, a submenu** (the user's call) of each REST Daemon's
  commands its row's menu has now, a group apiece, titled as in the
  view - a port added where a sandbox has several daemons; disabled, its
  submenu empty, where the sandbox has no REST Daemon set up), Start
  Sandbox (`debug-start`), Stop Sandbox (`debug-stop`). The sandbox's own
  are disabled unless the host's first menu group offers their command
  now, so all of them while busy.

## Sub-pages

A sub-page replaces the home page in the same tab, under a toolbar fixed
at the top. The Database Instance page is the first, the MSM Project page
([overview-project.md](overview-project.md)) the second; a deployment's is
to follow. A new kind is one more member of
`OverviewPageRef`, of `PAGE_KINDS` and of `PAGE_SECTIONS`
(`overviewProtocol.ts`: its key and title, the listing it is in, shared
by the host and the webview), one more entry of `SUB_PAGES`
(`webview/src/overview/pages.tsx`: its path, when it is gone, its page;
`subPageOf` finds a page's) and one more controller the host's
`createSubPage` makes. A definition gets the listings (`IOverviewListings`)
and is never gone before its own was listed. A page gets
its controller's messages through `useSubPageMessages` and sends with
its `send` prop: the `page` envelope is the router's, not the page's.
The hook calls the latest render's handler (kept in a ref), so a
handler reads current state and needs no ref of its own.

- **The path** (`PageToolbar`): `Overview / Database Connections /
  <folders> / Database Instance (<address>)`. `Overview` goes home at the
  top, `Database Connections` home at that section, at its top folder, a
  folder step home at the section, in that folder. The page itself is
  the last step, not a link.
- **Move to editor**, the icon at the right: the page in a tab of its own
  (`OverviewPagePanel`, the same bundle started on the page through the
  root's `data-page`), one per page, titled by the connection's address;
  the overview's tab goes home. In a moved out tab the path's steps show
  the overview's tab at that place (`showOverview`, which the overview
  gets as `showHome`). Not restored after a window reload (the user's
  call).
- **Instance Overview**, in the Connections view's context menu of a
  connection (`mariadb.instanceOverview`, right below Connect /
  Disconnect, a separator under it): the connection's Database Instance page in the overview's
  tab. `OverviewPanel.showPage` sends `showPage`, as `show` sends
  `showHome` for a home-page target (either kept until the webview is
  `ready`); the webview's `showPage` is what a tile's
  click does, the home page's scroll position kept.
- **The host runs a controller per page shown** (`IOverviewSubPage`): the
  webview sends `openPage` whenever the page shown becomes a sub-page - a
  reload's restored one too - and `closePage` when the home page is back,
  which closes a moved out tab. A page's own messages go both ways as
  `page` with the page's `pageKey`; one for another page is dropped.
  A controller is made with its tab as `holder`: what its page keeps
  going past the page itself (a connection's live status) is the tab's,
  until the tab closes (`releasePages`, from `onDisposed`).
- **Polled connections are marked on their tiles**: `polled` on the
  listed connection (`overviewSnapshot`'s last argument), relisted as a
  poll starts or stops; the mark's click is the `stopPolling` connection
  action.
- **A sub-page whose connection is gone** (deleted, or its kind changed),
  or whose MSM project is no longer listed, goes home; a moved out tab
  closes. A project page follows its project's folder when its schema is
  renamed (`projectMoved`, see `overview-project.md`).
- **The home page, back,** is where it was left (its scroll position kept
  while the sub-page showed), or at the place a path step named - a
  section found by its element's id (`sectionId`).
- **Collapsed sections** (`CollapsibleSection`, and the home page's
  `Section`) are kept per workspace in
  `workspaceState` (`OVERVIEW_COLLAPSED_KEY`), by section id, shared by
  every tab: a change is sent to them all as `collapsed`. A section's
  `actions` sit at its heading's right end, outside the toggle button
  (a button cannot hold another), with the heading's bottom border.
- **The sub-page shown is kept in the webview state**, so a reload of the
  overview's tab shows it again.

## Decisions

- **The page is never blank while it waits.** On `ready` the host sends
  `greeting` (whether the welcome text is shown) before it lists the
  connections, which can wait for the server to start; the welcome text
  and the "Database Connections" heading show at once, with "Looking for
  MariaDB connections..." under them until the tiles come. `greeting` is
  the only message that carries it, sent again when
  `mariadb.overview.showGreeting` changes - with no listing.
- **The deployments are a listing of their own**:
  `DeploymentsTreeProvider.listFolders()` (which the view's own listing
  wraps, its welcome content saying what failed), turned into tiles by
  `overviewDeployments`. The host sends `deployments` on `ready`, beside
  the connections and not after them, and whenever the Deployments view
  redraws; `failed` with `section: "deployments"` says why it could not.
  One routine (`sendListing`) lists and sends each section, a newer
  listing of it winning; a listing the same as the one the page has (as
  JSON) is not sent again - the MSM Projects view redraws as a whole for
  a diagram saved - until a failure or a reloaded webview's `ready`. On the page both are one `Section` component
  (heading and breadcrumb, its filter and buttons, messages, Back,
  folders, the items), a `<section aria-label>` the UI test finds by
  name.
- **The page walks the folders itself.** The host sends every connection
  and folder at once, so going into a folder costs no message. It sends
  again on `ready`, whenever the whole Connections view is redrawn (a
  row's own redraw - a folder opening, a connection connecting - changes
  nothing it shows, so it is ignored) and when the default connection
  changes; a listing overtaken by a newer one is dropped.
- **A section starts in its one item's folder** (the user's call): until
  the user picks a folder in it (a folder tile, Back, the breadcrumb), a
  section with exactly one connection or deployment shows that one's
  folder (`startingFolder`), so the sandbox a first deployment made and
  its connection, both under `/Sandboxes`, are a click away. Once it has
  landed there it stays, as if the user had picked it, so a second item
  does not throw it back to the top level. An unpicked folder is saved
  as none in the webview state.
- **A folder that goes away** (moved, renamed, emptied) leaves the page in
  the nearest folder above it still there. The folder shown is kept with
  the webview's state, across a reload of it.
- **Tiles are `div role=button`**, not buttons: their actions are buttons,
  and a button cannot hold another. A click is ignored for 200 ms after
  one, as the MySQL Shell did, so a double click opens one editor. A
  focused tile opens on Enter or Space, and `A` opens its menu.
- **The host acts through the Connections view's commands**, handed the
  node the view itself would build (`connectionNodeOf` in
  `connectionsModel.ts`, called by `overviewNode` in `extension.ts`); a
  connection that is gone by then is reported, as a command's failure is.
  What a folder holds is `subfoldersOf` (`connectionFolders.ts`), the
  view's own test.
- **A connection's picture is the Connections view's icon**:
  `overviewSnapshot` takes `connectionIconFor(uri, isDefault)`, so a tile
  has the MariaDB or MySQL icon, its SSH variant for `mariadb+ssh://` and
  `mysql+ssh://`, MySQL's for `mysqlx://`, and the default connection's
  marked one. The page draws it as a mask (`overview-icon-<file>`, one
  class per file under `images/light`) in the tile's text color. A test
  fails where `connectionIconFor` can give an icon with no class. An
  inline `mask-image` with the file's URL was weighed: an inline style's
  URL resolves against the page, not `dist/webview`, so it would work
  only while Vite inlines the files.
- **A tile's color** is one CSS variable, `--tile-color`, set to
  `--vscode-charts-<color>`: a connection draws it down its left edge, a
  folder tints its whole tile with it (above).
  Folder colors come with the snapshot (`folderColors`), from the
  extension's `FolderColors`.

## UI tests

`ui-test/settings.json` sets `mariadb.overview.showOnStartup` to false:
left to itself, the overview opened whenever a test first showed the
Connections view - in `lsp`, over the New Sandbox dialog the test was in.
`00-startup` opens it by its command and checks its greeting, its three
sections and the empty ones' notes ("No connections yet."), then closes
it; opening with the view is a unit
test's. Where an editor webview and another are open, the helpers
enter a webview by the frame that is shown in the area asked for
(`frameShownIn` in `ui-test/lib/ui.ts`): ExTester's own `WebView` went into
the hidden overview's frame instead of a dialog's, and its `WebviewView`
measures the whole workbench, so the result panel's view went into the
overview too.

## Known gaps

- No dragging: the MySQL Shell's tiles were draggable, but its reordering
  was switched off and its drop only made SQLite connections.
- No Duplicate Connection, which the MySQL Shell's menu had: the
  connection editor cannot start from a copy yet.
