# One Docket workspace catalog

The frame loads `src/renderer/src/oneDocket/features/catalog/entry.ts` only when
`docket.oneDocket.enabled.v1` is true. It calls the default export's `connect()`,
reads `getSnapshot()`, listens with `subscribe(listener)` and calls `dispose()`
on exit. The entry exports `projectCatalog(input)` and `resolveTarget(snapshot, ref)`
for callers that already have the data. The connected store takes the ref alone.

The catalog reads the existing lists. It never edits a workspace, project, account,
link, checkout, mirror, session or read mark. It has no path to grant access.
The host checks access when the caller acts. See [workspace links](workspace-links.md).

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
