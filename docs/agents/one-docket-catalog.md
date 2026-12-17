# One Docket workspace catalog

This describes the 1.0.524 pilot. The [current app](one-docket.md) always opens the classic layout.

The frame loads `src/renderer/src/oneDocket/features/catalog/entry.ts` only when
`docket.oneDocket.enabled.v1` is true. It calls the default export's `connect()`,
reads `getSnapshot()`, listens with `subscribe(listener)` and calls `dispose()`
on exit. The entry exports `projectCatalog(input)` and `resolveTarget(snapshot, ref)`
for callers that already have the data. The connected store takes the ref alone.

The native projection reads the existing lists. It never edits a workspace, project, account,
link, checkout, mirror, session or read mark. It has no path to grant access.
The host checks access when the caller acts. See [workspace links](workspace-links.md).

## Manage workspaces

With One Docket on, open **Settings → General → Manage workspaces**. On a
narrow screen open Settings through Pages. The frame’s `settings` slot in
`src/renderer/src/oneDocket/features/settings/` keeps the original gear and
registers the inline panel and its Settings search result while the slot is mounted.

1. Choose **Set up** once to copy the current names, order and repo
   assignments to the box. Opening the manager never imports anything.
2. **New workspace** offers a shared group or Work on an available computer.
   A group holds projects and zero or more repos. It has no folder or chat
   target of its own. Work creates a native folder with the usual Work
   permissions and a fixed optional sector. The same action adds the job by host and ID.
   If only the box step fails, choose **Add to list** or find the existing
   job under **On your computers**. The same list picks up new native repos.
3. Open a workspace to add projects or manage existing ones. A new shared
   project creates no checkout. To add a native project, use its parent’s
   **On your computers** list. LifeOS keeps its own projects.
4. Open **Edit workspace** or a project row to rename it, set or clear its
   default computer, assign repos or change its archive flag. The default
   records a preference. It never moves a checkout or overrides a native
   target. Clear the archive flag to restore. The arrows change order within
   one list and leave other workspaces’ projects in their slots.

### Access and sectors

Repo checkboxes change membership only. Remove project assignments first,
including those on archived projects. A repo keeps its own source row. A
shared rename leaves the native name and settings alone.

Use **Access links** on the Work job to review the exact pair and confirm a
grant or removal. The job host owns the link. A linked repo takes its sectors
from its jobs. Removing the last link restores its own sector settings. An
unlinked repo can change its own sector on its settings computer. `SectorPicker.tsx` lists active sectors from
the [LifeOS directory](work-lifeos.md#sector-directory-v1). Creating a
sector selects its key for review. Linking it takes a separate owner
action. On older hosts the picker offers the six built-in keys. Keep an
unknown key intact. A failed directory read offers Retry.

Shared edits need a ready box and matching revisions. After setup, an online
job owner can still revoke a link while the box is offline. On conflict the manager
keeps the proposal visible. Reopen a changed row to edit the latest version.
Retry checks a lost box reply with the same operation ID. Switching off One
Docket removes the manager and leaves the shared layout untouched.

Run the manager checks with
`NODE_ENV=test bunx vitest run src/renderer/src/oneDocket/features/settings src/renderer/src/surfaces/settings/General.dom.test.tsx`.
They cover a Work job without Git, two repos in one workspace, sharing a repo
without granting access, owner revocation, offline reads and retry.

## Reading a snapshot

- `workspaces` lists jobs and standalone repos. A job keeps its own key,
  copies and project keys. Follow its `repoKeys` into `repos`, the direct Code
  routes for **all** repos. Two jobs can point to one repo. Use the repo's
  own copies and project keys for Code. Never count a repo's history once per job.
- `projects` lists each project once. Match a native project on host, workspace ID
  and project ID together. A copy keeps its connection ID, checkout path,
  branch, mode, archive flag and settings home. The settings home supplies
  the group label. It does not choose a computer for a new thread.
- `src/shared/oneDocket/identity.ts` defines tagged tuple keys. Compare keys with
  `keyOf`. Only the existing [linker](one-project-across-hosts.md) can pair
  Code copies. The oldest row on a host keeps a duplicate stamp. Extra copies,
  invalid stamps and projects without a stamped parent keep local keys and a
  reason. A project stamp has meaning only within its own repo group.
- Jobs never fold into Code or each other. A Work mirror keeps its native
  address. A matching [LifeOS project](work-projects.md) uses owner, sector and
  source ID. A card without a mirror has no checkout. The observer in
  `work/shell/lifeos.ts` shares the existing sector client's `projects:list`
  query. It opens no session, requests no token and never calls
  `work.project.open`. Without an active sector client, the catalog can show
  native mirrors but cannot list new LifeOS cards.
- Global Chats and Work Chats keep null workspace and project IDs. No catalog
  row stands for either. A loose workspace chat keeps its native workspace
  and a null project. Never infer an address from a name or folder.

## Hosts and changes

`hosts` separates the real host ID from the connection ID. A provisional ID
stays local until the host identifies itself. The catalog listens to
`workspaceStore`, the registry and `workSwitch`. With Work on it reads
`work.links.list` once per connection and follows `work.links` pushes.
It leaves peer refresh to the existing link service. Each link carries its
source, freshness and read time. A copied or unreached link is stale.
An owner list, including an empty one, wins over peer copies. A push wins
over an older read. Losing support for the link method leaves native
Code and Work lists available.

Pass a native ref to `resolveTarget` for an exact computer. A multi-copy key or
an empty group returns `choose`. A missing, archived, offline, unsupported or
refused target never falls through to a different host. A `ready` response
names the computer and native IDs only. Keep the original route on failure.

## Optional box layout

The initial revision is null. The frame can pass a validated v1 view to
`setShared` and clear it with `setShared(null)`. The read adapter in
`shared.ts` expects a revision, workspace and project rows with tagged opaque
keys, and aliases from native source keys to those keys. It checks parentage,
conflicting bindings and bounds, and takes paths and availability only from
native rows. Unknown layouts fall back to native lists. The sync provider owns
writes and account validation. A shared label or membership never creates a
Work link.

Run the focused checks with
`NODE_ENV=test bunx vitest run src/renderer/src/oneDocket/features/catalog/{catalog,entry}.test.ts`.

## Shared edits for settings and pages

Use `catalogSyncOf(ports.catalogSync)` from `oneDocket/features/catalogSync/client.ts`.
It returns the typed store or null. Subscribe to the store and read
`getStatus()` for `state` (loading, ready, offline, unsupported or denied),
`asOf` (last confirmed read in ms), `pending` and `error`. Read the last confirmed
v1 layout with `getSnapshot()`. Null means use native lists. Only ready can write.
Revision zero means the box has no layout yet. On explicit setup call
`apply(importCatalog(ports.catalog.getSnapshot()), 0, crypto.randomUUID())`.
Only `import` can create revision one. With no native rows, send an explicit
import with empty workspace and project arrays. An early create or reorder
returns `invalid` and leaves setup available. Never import on reconnect.

Use `apply(change, snapshot.revision, crypto.randomUUID())`. Only
`{ok: true, revision, key?}` confirms a save. On `{ok: false, reason}`, keep the
edit visible. Retry a lost reply with the **same** change, base revision and
operation ID. On conflict compare the refreshed layout with the pending edit.
A new decision uses a fresh operation ID and the latest revision.

See `src/shared/contract-oneDocket.ts` for `CatalogChange` and `WorkspaceCatalog`.
Use tagged keys throughout. Each change has a `type` field.

- `workspace.create` takes `label` and optional native `source`.
  `project.create` also takes `workspaceKey` and optional `repoKeys`.
- `workspace.update` takes `key` and `patch`. Set any of `label`, `archived`,
  `repoKeys`, `defaultHost`, `defaultPage`, `pinnedPages` and `favorites`.
  The last two are ordered arrays of page IDs per workspace. Use null to clear
  a default. Use the Work view ID for a job, `changes` for Code and
  `place:projects`, `place:today` or `place:review` for Work-wide destinations.
- `project.update` takes `key` and `patch` with `label`, `archived`, `repoKeys`,
  `workspaceKey` or `defaultHost`. A bound project stays with its native parent.
- `workspace.order` or `project.order` takes `keys`, a permutation of the full
  matching array, including archived rows. The box keeps that order.

A job and a repo keep distinct source aliases. Assign a repo to any number
of workspaces by its native repo key. Remove project references before removing
a repo. Membership cannot link, unlink or start anything. Show the impact and
use the existing owner's explicit link action for a grant change. Follow its
response and pushes even when a later layout edit fails.

## Owner, reconnect and rollback

The frame loads `catalogSync/entry.ts` through its existing feature switch.
The client needs exactly one direct headless box with the current contract,
`workspaceCatalog.v1` and an owner admin session. Both RPCs require admin.
The box rejects model calls, MCP keys, peer sockets and relayed requests.
Keys marked `device`, `own` or `pending` cannot read, watch or edit the
layout, even with `admin`. The model picker still uses `catalog.get`.

`workspaceCatalog.get({watch:true})` returns the layout and subscribes this
socket to `workspaceCatalog.changed` revision numbers. A newer number, a
resync or a new connection triggers a fresh read. `get({})` reads once.
Use `refresh()` after a transient read failure. While offline, show the age
of the last confirmed layout. Keep the proposed change separate. The client
keeps both in memory for this connection identity. It drops them on a key
change, loss of authority or switch-off. It never replays an edit on its own.

`workspaceCatalog.apply({baseRevision, operationId, change})` checks the
operation receipt before the revision. The box stores the versioned graph in
`workspace_catalog` and the operation digest and reply in
`workspace_catalog_ops` in one SQLite transaction. Each native source binds
once. The box checks local IDs against the registry. Remote references carry
host IDs or linker stamps. Only the native owner can resolve them to actual
copies and authorize an action. LifeOS cards and mirrors stay in the active
account's live projection. A catalog read creates no tables.

Turn off `docket.oneDocket.enabled.v1` to stop the watch and use the native
lists. No reverse migration runs. Re-enable it to fetch the last committed
layout. An edit based on an older revision still conflicts. A retry with a
matching receipt returns the original result without undoing later changes.
If the version is unknown, leave the data intact and use native routes until
the client and box agree.

## Migration and access checks

Run these checks with a temporary home and test data.

```sh
NODE_ENV=test TEMP_CODE_NO_PROVIDER_CLI=1 TEMP_CODE_WARM_HARNESS=0 bunx vitest run \
  src/main/server/oneDocket/catalog \
  src/renderer/src/oneDocket/features/catalogSync \
  src/renderer/src/oneDocket/navigation/migrationAccess.dom.test.tsx
```

`profileMigration.test.ts` copies a closed SQLite fixture and compares native
rows across setup, a lost reply, a restart and a return to native lists.
Two jobs share a repo. Revoking one grant leaves the other intact.
`ownerAccess.server.test.ts` races direct windows on a temporary server and
checks peer and read-only access, read marks and saved events.
`migrationAccess.dom.test.tsx` checks the exact split pane and attachment
owner through refusal, host loss and return from Overview.

On 2026-12-17 the Mac and box ran these checks on `7b634f86a` with the
migration fixes. Two Mac sync clients also reached a temporary Linux server
over a private SSH socket. They replayed an empty setup, raced two edits
at revision one and agreed on one workspace at revision two. A new client
rejected the stale edit. The socket check used the box's loopback endpoint.
The server tests checked remote keys separately.

The [restart fixture](one-docket-pilot.md) uses two local registries.
The [phone checks](ios-client.md) use Swift package tests with fake sockets.
Neither check exercises production pairing or a packaged app.
