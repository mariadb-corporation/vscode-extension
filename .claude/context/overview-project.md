# The MSM Project page

The Overview's second sub-page: an MSM project of the MSM Projects list,
opened by a click on its tile. How sub-pages work in general (the router,
the path, moving a page out, collapsed sections) is in
[overview.md](overview.md); the Schemas section it shares with the
Database Instance page is described in
[overview-instance.md](overview-instance.md).

Part of [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md).

| File | Purpose |
| --- | --- |
| `src/overview/project/projectProtocol.ts` | `projectInfo` / `projectFailed` to the page, with the Schemas section's `schemas`, `objects`, their `...Failed` and `schemasChanged`; `retry` (Read Again), `projectOpen` (the information's buttons) and the section's `listSchemas`, `listObjects`, `showObject`, `objectAction` from it. |
| `src/overview/project/projectSchemas.ts` | Pure: `projectSchemas` (the project's schema, then the referenced ones), `schemaObjectsOf`, `objectNames`, `batchOf` (a prefix filter, whatever its case, and a page of what is all there already). |
| `src/overview/project/projectPageController.ts` | `ProjectPageController` and `IProjectPageServices` (built in `extension.ts`): reads, lists, and follows the MSM Projects view's redraws. |
| `webview/src/overview/project/ProjectPage.tsx` | The page: MSM Project Information, then `SchemasSection` with its `project` prop. |
| `webview/src/msm/ProjectInformation.tsx`, `projectInformation.css` | `ProjectInformation` (the title, the two columns and the four buttons) and `ProjectTitle`, shared with the Project Information dialog (`MsmDialog.tsx`'s `info`). The CSS, with `webview/src/pageHeader.css` (the `page-title` / `page-facts` classes the Database Instance page's title uses too), is imported by both entries (`msm.tsx`, `overview.tsx`). |

## What the user asked for

- The MSM projects between the connections and the deployments, as the
  MSM Projects view lists them; a click shows a sub-page as a
  connection's, with the path on the left and Open in Its Own Editor Tab
  on the right.
- First section: the MSM Project Information, as the standalone editor
  has it, its action buttons included.
- Below it a Schemas section reusing the Connections sub-page's UI on the
  project's data (as the view's tree does), the project's schema
  auto-selected, the referenced schemas shown too. **Their icon is the
  `link` codicon for now: the user will design a referenced-schema icon.**
- **Referenced schemas** open as the project's schema does, their
  objects shown in Object Details, whose header edits a table where it
  is kept (see [object-details.md](object-details.md)).

## How it behaves

- **The page's ref** is `{ kind: "project", projectPath, label }`: the
  key is the folder alone; the label (the tile's caption when opened) is
  only for the title, `MSM Project (<label>)`, so a caption changed later
  leaves the path and a moved out tab's title as they were until opened
  again. The path: `Overview / MSM Projects / <folders> / MSM Project
  (<label>)`.
- **The information is read quietly**: `msm.get_project_information`
  through `projectContext`, with no action in the Actions tab (as the
  Database Instance page's reads), once the page opens and on Read Again
  after a failure ("The project could not be read: ..."; what was read
  before stays under it).
- **The information is laid out as the Server Status section** (the
  user's call), in the page and in the Project Information dialog alike
  (one `ProjectInformation`, the Database Instance title's `page-*`
  classes from `pageHeader.css`, which the dialog's bundle imports too;
  the buttons styled in `projectInformation.css` as the dialog's): MSM's
  activity bar icon (`activityBar-msm.svg`, a mask) at 44px with "MSM
  Project" over the project's name (`ProjectTitle`; on the page the
  tile's label from the listing, else the ref's; in the dialog, which has
  no listing, the schema; on the page only, a small edit button right of
  the label - `ProjectTitle`'s `onEdit`, `EditButton` - that runs Edit MSM
  Project through `projectCommand`, as the tile's button, the user's
  call), then Schema, Project Folder, License and
  Copyright; Development Version, Last Release, Released Versions and
  Deployment Scripts in a second column, level with them (the title
  and any failure note span both columns of one grid, no offset). The first
  column gets two thirds of the width, the versions being short (one
  column under 600px). Each label ends in `:`, as a connection's details
  do. The buttons sit below both columns. The page shows the title at
  once, "Reading the project..." or why it could not be read under it.
- **The buttons** send `projectOpen`: the development script opens in an
  editor; Prepare Release, Generate Deployment Script and Deploy Schema
  open their dialogs on the project as read, through
  `MsmCommands.openFrom`, as the dialog's own buttons do. Disabled as in the dialog (nothing
  released; no deployment script).
- **It follows the MSM Projects view**: each time the view reads its
  projects again (`MsmProjectsTreeProvider.onDidChangeProject`: the list,
  or this project's reads - not another project's, nor a redraw for a
  diagram or REST SQL saved or a folder), settled for
  `PROJECT_SETTLE_MS`, it reads the information again and sends it only where it differs; where
  the view has read the snapshot anew since the section listed (another
  object than the one listed from), it sends `schemasChanged` (on Read Again
  too, a failed read having skipped the check) and the section lists
  again, its filter kept, and the opened schema's objects with it,
  each group with the filter it was last listed with (`filters` in
  `SchemasSection`; the first batch only, not what Load More added). So a release prepared from the
  page, or a script saved, shows without a reload.
- **The Schemas section is `SchemasSection`** (`project` prop): listed
  once the project is read (`reached` is the page's key, constant, so a
  later `projectInfo` lists nothing again). The data is msm's snapshot as
  the MSM Projects view keeps it (`MsmProjectsTreeProvider.snapshot`),
  paged and filtered here as a server's are (`schemaPageSize`,
  `objectPageSize`). No Add Schema and no Edit Schema buttons. **The
  project's schema is opened the first time it is known** and stays
  closed once the user closed it.
- **Referenced schemas** come from the snapshot's `referenced_schemas`
  (`IReferencedSchema` in `modelFormat.ts`; msm's
  `docs/plans/referenced-schemas.md`, mariadb-shell-plugins #196: stored
  references and linked projects of `schemaDependencies`). The `schemas`
  message names them in `referenced`; the section draws them with the
  link and "(referenced schema)" in the tooltip, and opens them as the
  project's schema: their objects are listed from the entry
  (`schemaObjectsOf`), a click shows one in Object Details (`showObject`
  with the schema; the controller hands `showObject` the schema where it
  is not the project's). Their hover buttons are the project's own
  (`PROJECT_ACTIONS`, as Object Details' header has them): a table has
  Edit Table, which the controller hands `objectAction` with the schema
  as `reference`, so the host's `runObjectAction` edits it where
  it is kept (`editReferencedTable`: the stored reference's file, or the
  linked project, added to MSM Projects where it is not listed); the host
  refuses a schema the project does not reference. A shell whose msm
  keeps no `referenced_schemas` lists the project's schema alone.
- **A referenced schema msm could not read** (the entry's `error`): the
  `schemas` message's `referenced` entry carries it as `error`
  (`IReferencedListing`); its icon (`schemaLook`) is
  the `warning` codicon, its tooltip `<name> (referenced schema, could
  not be read): <why>`, and when opened a note above its groups says its
  objects are those msm had, with why.
- **The project's own objects**: a click shows the object in Object
  Details as selecting its row in the MSM Projects view does; a table has
  Edit Table (the table editor on the project), nothing has Select Rows.
- **A schema rename follows the project**: renaming before the first
  release moves the folder (`MsmProjectsTreeProvider.projectMoved`),
  which fires `onDidMoveProject` before it lists again. Each overview
  tab posts `projectMoved`; the webview moves its page (`movedPage`) and
  the project in its listing (`movedProjects`) in one update, so the
  page is never missing from the list and does not go home, and asks
  for its controller at the new folder (the page remounts and reads
  anew). A moved out tab re-keys itself and takes the new title, and
  after a webview reload starts from its kept page, not the page it was
  made with. A label that was the old schema (no caption) becomes the
  new one.
- **No snapshot yet**: the schema is listed, and each group says so
  (`NO_SNAPSHOT`, pointing at Update Schema Snapshot) in place of its
  objects; not logged.

## Known gaps

- A snapshot read that fails (`services.snapshot` rejecting) counts as a
  changed snapshot: `schemasChanged` is sent and the open groups are
  listed again. Whether a failure should count as unchanged is open.
- No Project Overview command on the MSM Projects view's rows, as
  Instance Overview is on a connection's.
- No hover actions on a project's tile (Edit, Remove, ...).
