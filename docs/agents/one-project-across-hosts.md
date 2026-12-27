# One project across hosts: linked projects, one rail, host glyphs

On each host, workspace creation matches real folder paths, so symlinks and
trailing slashes reuse one row; new rows keep the supplied path with trailing
slashes stripped. Once at boot (`workspaces-folded:v1`), old duplicates fold
into the oldest row with all project and session references and its link id
(or the oldest linked duplicate's id).

When computers share a folder path, the window uses the first workspace
at that path. A refresh updates each matching workspace in place. New or
moved rows follow the existing ones (lib/tcserver/workspaces.ts).

The classic rail lists every computer it reaches: its own, the box, and his
other computers through the box (several-computers.md "A window sees every
computer"); a linked project's copies there fold into it as the box's do.

docs/box.md "One project across hosts" (five sections) and
docs/LAYOUT.md's sidebar rows are the long account; the proof is
`bun run script:e2e-linked-projects` (scripts/e2e-linked-projects.ts: two
headless instances; the linker stamps both copies, a far start into a
project with no copy creates and links it, a box edit reaches the Mac, a
Mac edit lands on the box, a Mac edit with the box down is refused, a
`@thread:` reference to a box thread yields its digest, `list_agents`
names the far child).
- **The link.** `workspaces.link_id` (`wl_…`) and `projects.link_id`
  (`pl_…`) are the ids a row shares with its copies on other hosts, on the
  wire as `linkId` on `WorkspaceMeta`/`ProjectMeta` (`projects.
  settings_updated_at` → `settingsUpdatedAt` beside it). Linking is automatic
  and has no UI: the linker (src/main/server/remote/projectLinks.ts) runs on
  the host holding the admin peer link (the Mac), on link-up, on the peer's
  `workspaces`/`projects` push, on a local catalog change and every 5 minutes,
  debounced; it pairs with the pure rules of src/shared/projectLinks.ts
  (workspaces by GitHub repo, else folder name; projects by name inside paired
  workspaces; the oldest row when a host has two of a key), decides with
  `decideLink` (one side's id adopted by the other, neither → mint, both
  different → the settings home's wins) and stamps through
  `registry.linkCatalog` here and `catalog.link` (admin) there. It never
  unlinks and never gives one id to a second row on a host; a wrong link is
  undone by deleting one copy, not by renaming it.
- **The job row.** `pairable` excludes Work. `registry.unlinkWorkWorkspaces`
  clears old stamps. Two jobs can have the same folder name and different
  sectors. Matching them by folder could give one job the other’s key.
  The box records [one home per sector](work.md#one-home-for-a-job).
  A far start can create a [stand-in](work.md#running-a-job-elsewhere).
  A custom sector also needs the same LifeOS owner.
  In [One Docket](one-docket.md#workspace-routes), `workspaceKey` uses
  `job:<sector>` for the job and `code:<linkId>` for the repo’s copies.
  A job with no sector keeps its own host and row ID. `jobHome` skips
  stand-ins. A [job’s grant](workspace-links.md#add-repos) puts the repo
  under that job’s tab. This leaves the repo’s `linkId` alone.
- **Missing code projects.** The linker also makes the
  copies still missing, both ways (`makeCopies`): a project with no link id,
  not archived, in a paired workspace whose other copy has no project of
  its name, gets a fresh id and `project.ensureLinked` there with
  `workspaceMustExist` (never a new workspace), and the source takes the id
  once the copy exists; so a project added on either host shows on the
  other within seconds, a host that was offline gets it at link-up, and an
  old one-host project on the next pass. A linked project's missing partner
  is one a person deleted and is never made again (no tombstone needed); an
  archived one gets none. A failed copy logs one line per new reason and
  leaves it on the source row (`ProjectMeta.linkNote`, `projects.link_note`,
  `catalog.link`'s `notes`), which the draft host picker shows on the other
  hosts, disabled; the next run retries. docs/box.md "One project across
  hosts: a new project gets its copies". `project.ensureLinked`
  (operate; src/main/server/projectLinks.ts) is the one function that finds
  or makes this host's copy: by link id, else the workspace by link id,
  mapped folder (`hostPathFor`) or repo, adopting a same-named unlinked
  project or creating one with the caller's name, branch and mode (a
  worktree on the caller's branch, a local copy with a note when that
  fails); no workspace → `cwd: null` and a note naming the folder, or with
  `clone` (D3, every far start asks it) the workspace's GitHub repo cloned
  with this host's sign-in into its work root first (`cloneDest`, github.ts
  `ghRepoClone`; refused from afar on a given or managed computer; a batch
  start says `placingNote` while it clones); `dryRun` for the pickers.
  With `asRepo` the repo is the project (one-docket.md "A repo is one
  project"): the row at the repo's root answers for any row under it, and
  none is made beside it; One Docket's windows and every start on another
  computer ask so.
  `project.cloneAll` is the call behind Clone all, each project in turn
  (docs/box.md "a far start lands in the linked project"). A cross-host `thread.start`/`thread.spawn` carries the
  caller's `project` facts (contract-crosshost.ts `ProjectLinkFactsSchema`,
  filled by crossHostAgents.ts from the project row, the ids minted once by
  `registry.projectLinkFacts`), `CrossHostThreads.place()` calls
  `ensureLinked` first, and `app_start_thread` with `environmentId` admits a
  `projectId` the far host lacks.
- **Settings live on the box.** The settings home of a link is its copy on
  the headless host: the one whose hello says `build.headless` (an older
  build without the field counts when its platform is `linux`; a host not
  heard from yet counts as a box, below one heard to be headless). A desktop
  of any platform, a Mac, a PC or a Linux desktop, is home only when no copy
  sits on such a host; among several of one kind, the environment id sorting
  first (`settingsHomeOf`, `headlessOf`). `hostHeadless()` in
  src/main/buildInfo.ts is the one read of this host's own; a platform played
  through `TEMP_CODE_BUILD_PLATFORM` other than `linux` is a desktop. `project.settings.get` (read) answers
  one bundle (name, archived, preamble, pins, review, plans, build, turn
  pass, `updatedAt`), `project.settings.set` (admin) writes it whole; every
  existing setter stamps `settings_updated_at` and pushes `projects`. The
  follower (src/main/server/remote/projectSettingsSync.ts, on the Mac) pulls
  a linked copy's bundle from its home when the home's stamp is newer, on
  link-up, the home's `projects` push and every 5 minutes; a settings write
  on a non-home host is forwarded to the home (then pulled back with the
  home's stamp) or refused with `refused: settings of <name> live on <host>;
  it is offline`. The dialogs (`lib/projectHome.ts`, ProjectSettingsDialog,
  PreambleDialog, rename, archive every copy, delete asking about the other
  copy) act on the home over its link, footer "Saved on <host>", Save off
  with the reason while the home is out of reach.
- **A workspace's name.** `workspace.rename { workspaceId, name }` (operate)
  changes the name alone: the folder on disk is never renamed and `path`
  never changes. The name is trimmed; an empty one or one over 80 characters
  (`WORKSPACE_NAME_MAX`) is refused. A linked workspace's name follows its
  settings home like a project's: a rename on the Mac goes to the box first
  (`ProjectSettingsSync.renameWorkspace`), then the Mac's row takes the
  box's name, so one call shows on the box's windows, the Mac's and the
  phone; with the box offline it is refused with the same words and nothing
  is written. The Mac's follower reads the box's `workspace.list` on every
  pull and its `workspaces` push, and the home's name wins, so a host that
  was offline catches up at link-up. An unlinked workspace, or a Work one, is
  renamed on its own host alone. The rail shows `workspace.name` (no longer
  the folder's) unless this window saved a label; Rename… (first in the
  row's menu) and Customize…'s name both call it and clear that label.
  Nothing keys on the name. Test: `remote/workspaceRename.pair.test.ts`.
- **A workspace's design system** (docs/agents/prototype-threads.md "The
  design system") follows the same home as its name:
  `workspace.setDesignSystem` on the Mac goes to the box first
  (`ProjectSettingsSync.setWorkspaceDesignSystem`), then the Mac's row takes
  it; with the box offline it is refused with the same words and nothing is
  written. The home is never guessed: a peer in reach whose workspaces the
  Mac has not heard yet is asked `workspace.list` before the save
  (`hearWorkspaces`), and one that will not say refuses it. The follower takes the home's on link-up and on its `workspaces`
  push when the two differ by their JSON. A Work workspace's, or an
  unlinked one's, is written on its own host alone. The peer record keeps
  no design system: the follower reads the home's `workspace.list`. Test:
  `remote/workspaceDesignSystem.pair.test.ts`.
- **The classic rail.** `lib/linkedRail.ts` (`mergeRailSections`, restored from
  a39cc107 and keyed by `linkId`) joins copies into one row led by this
  machine's copy, the other copies aliased to the leader's keys
  (`aliasKeys`) so order, pins, recents, labels, logos, colours, mascots, the
  window folder and the selected-project memory (projectContext
  `folderKey`/`sameFolder`: a box copy's path reads and writes the
  leader's entry) keep theirs; one "Workspaces" section, no host headers, every copy's threads by
  recency, unread sums, Mark all read and the fleet switches over every
  copy, a down host's rows under the offline tint. A project card and the
  title bar's strip list the same roots of every copy: a thread is housed
  in a batch only under an unarchived pinned master the window knows
  (`batchHome` over `railMasters`, lib/threadStripModel.ts), and Archive
  dormant takes each master it archives with its settled batch
  (lib/archiveDormant.ts, loaded by `archiveDormantThreads` when the row
  is picked); docs/box.md "the card and the strip list the same threads".
  Host status is the Computers place's Overview (docs/DESIGN.md
  "Computers"): each computer's state and drift in its sentence, and its
  menu (surfaces/computers/ComputerMenu.tsx: Switch to, Add workspace
  here, Mark all read, the fleet switches, Settings: that computer's own
  page); a boot resume is a toast (chrome/bootResumeToasts.ts).
  `chrome/HostGlyph.tsx` (12 px, laptop for darwin, server otherwise, the
  name on hover, platform from the hello, remembered on the saved host row
  by `rememberPlatform`, preload for this machine; `lib/hostPlatform.ts`)
  marks every thread and agent row with two or more hosts: the rail, ChildRow,
  the right panel's Agents rows, the spawn row, the Inbox, search, the master board.
  The title bar's strip, the workspace column and the rail's Working list draw it
  only while their own threads span two or more hosts (`spansHosts`,
  lib/hostSpan.ts): with every thread on one host each line would say the same
  host. The column and Working hide it by a class on the list (`ONE_HOST`), so
  no row takes a prop; the strip passes the answer to its chips.
  `lib/projectHostChoice.ts` picks a new thread's host (`chooseCopy`: the
  thread on screen's when it is in the project, else the host "New threads
  start on" names when it has a copy and its link is open (where that is the box
  and Linux workers hold copies, the one of them with the most free room:
  several-computers.md "His own starts"), else another
  connected host with a copy, else the named one offline; the draft
  rebuild's `preferredHost` reads the same). "New threads start on" is
  `box` (a host that is not a Mac, `startOnHostOf` in
  src/shared/projectLinks.ts, still read by platform) or `mac` (this
  window's own Mac when it holds a copy, else the default Mac among the
  copies, `defaultMac` in src/shared/hostOrder.ts, never a PC): the global
  value is `ThreadDefaults.startOn` (absent = the box; only the global set's
  counts; its row, "Linked projects start on" on Settings → New threads, shows
  with two or more hosts), a project's own is `ProjectMeta.startOn` (`projects.start_on`,
  `project.setStartOn`, admin, forwarded to the settings home, in the
  settings bundle; the project sheet's New threads section with "Use global
  setting", linked projects only); `startOnOf` takes the copy stamped last.
  No last-used host is remembered:
  `chrome/DraftHostPicker.tsx` in the composer retargets one unsent draft,
  making the copy through `project.ensureLinked` on pick (a chat outside
  every workspace goes to the picked host's home, `retargetLooseDraft`); the master board's
  add sheet offers every host the same way and starts on the master's host
  (the thread on screen). The phone's draft row does not read the setting
  yet: it starts on the draft's saved host, else the project's lead copy.
- **Threads across copies.** `@thread:<env_…>:<id>` names a thread on
  another host (threadMentions.ts; the composer's picker emits the host's
  own id; the attachment carries `environmentId`); sessions.ts reads its
  digest over the new `thread.read` (admin, any thread of that host) into
  the same `.temp-code/refs/<id>.md`, or leaves one line `thread "<title>"
  on <host> is unreachable (<why>)`. The right panel's Agents rows already span hosts
  (the store is global; a far child keeps its parent's bare id).
- **The journal.** A linked project has one journal, though each checkout keeps
  its own `.temp-code/PROJECT.md` as a plain file. The lines one computer lacks
  cross inside the memory exchange (src/main/server/remote/journalSync.ts,
  mirror.ts `takeJournalEntries`), so they follow memory’s switch, sync option,
  computers and moments (docs/box.md "Memory: synced both ways"): within about
  30 seconds of a thread settling, else every 5 minutes. A line is new when neither the
  log nor `PROJECT-archive.md` has it word for word. Lines are only added: one
  he takes out by hand can come back from another computer. A journal offers
  its newest 400 dated lines (96 KB) when it changed, under whatever heading they
  stand, and an older line goes in by its
  day. A Work job’s projects have no `linkId` and send nothing. A computer on an
  older build ignores the field. Test: `remote/journalSync.test.ts`.
- **Checkouts on each computer** (plan two, lane L4). Checkouts are a synced
  kind. Every computer that keeps them (the giver, an own computer, the box;
  never a given or managed one, `keepsCheckouts`) reads each linked project's
  checkout every 10 minutes on the host facts' slow read, a minute after boot first,
  with no timer of its own (src/main/server/checkouts.ts `Checkouts`): branch, ahead and
  behind its upstream, files uncommitted, from one `git status --porcelain=v2 --branch`
  (gitops.ts `gitCheckoutRead`). Where `gh` is signed in it fetches each at most
  every 30 minutes (`gitFetchQuiet`: quiet, no tags, nothing in the tree moves).
  Projects that are worktrees of one repository share a fetch: `gitFetchKey` names
  the git common folder and the remote, and the checkouts with the same key get one
  fetch a round, one fetch time (after Pull too) and one failure, said on each. A
  checkout whose key cannot be read is fetched alone.
  The rows ride the host facts as the slow part `checkouts`
  (src/shared/checkouts.ts `CheckoutsFactSchema`, `HostFactsCollector.checkoutsMoved`),
  and the computer keeps a `checkouts` sync record: behind while a picked project
  has no checkout there or one is behind, failed when a fetch failed
  (`checkoutsStatus`). Sync now fetches every repository, due or not. His pick of
  projects per computer is held on the box in that computer's sync options
  (`sync.policy`, its row's `checkouts`: a list of link ids; none kept is every
  linked project; several-computers.md "Sync options"). A pick L4 kept in its
  own setting, `sync.checkouts.<envId>`, moves into the row the first time it is
  read. `checkouts.list` answers the box's linked projects with what a clone
  needs and every pick, and `checkouts.pick.set {host, projects}` sets one (as
  does `sync.policy.set {environmentId, checkouts}`), both forwarded to the box
  by any other computer. Setting it is a row of the sync policy (`pickRefusal`:
  `mayAct` 'syncPolicy'; a given or managed computer's is fixed). The Sync view's Checkouts cell opens a computer's checkouts
  from its menu, Choose projects… (surfaces/settings/computers/CheckoutsDialog.tsx): each linked project
  with its line and a switch for the pick, then Clone (`project.cloneAll` there
  for the picked ones it lacks and can clone) and Pull (`checkouts.pull {project}` there,
  fast-forward only, for the picked ones behind with nothing of their own on
  top), both on his press alone and refused from afar on a given or managed
  computer. L3 moves it into the Sync view's Checkouts cell. A project Clone
  cannot make says why on its line and is left out of Clone (`cloneBlock`):
  "Not here, not a git project" where the box's folder is no checkout
  (`checkoutsList` marks it `notGit`), "Not here, no GitHub repo on record"
  where its workspace names no repo; with only those left there is no Clone.
  The repo comes from each checkout's git config as it is now:
  `workspace.list` and `checkouts.list` read the configs that changed again,
  at most every 30 s (`listWorkspacesFresh`, sessions.ts). The ask waits 250 ms
  at most for that read (`REPOS_WAIT_MS`), then answers the rows the host has,
  and a repo that changed follows as the catalog's push: `workspace.list` is
  also the window's probe of a link (supervisor.ts `PROBE_METHOD`, 8 s), and on
  2026-12-21 the read took 20 s on a held box, so a live link was dropped. The
  configs' times are read all at once, and a read that failed is asked again
  by the next ask. Until 2026-12-17
  only the GitHub inbox's refresh read them, which the box never ran, so a
  workspace opened before its origin was set kept no repo (SchedUni,
  SeeTheReaction and UnifyLeagues-v2 on the box). With no repo, Clone takes
  a copy he put by hand at its mapped folder or in the work root, as a far
  start does; else its note names the folder it looked for ("no copy of
  SchedUni at …, and no GitHub repo on record to clone it from: copy it
  there by hand"). A linked folder here that is no git checkout (CosmicClient:
  several repos inside, none at its top) is a row `notGit`, "Not a git
  project": nothing to fetch, pull or count behind, and its fetch is never a
  failure of the checkouts kind (`Checkouts.runRound`), so no computer's
  setup checklist stays red for it.
- **Phone.** `ProjectPairs` folds by `linkId` alone, Home draws one row per
  linked project with the `HostGlyph`, the settings sheet saves on the home
  (`ProjectLinks.settingsHome`); the test server's `TC_IOS_SECOND_HOST=1`
  seeds the link; docs/IOS-DESIGN.md "Two hosts".
- **Tests.** shared/projectLinks.test.ts, remote/projectLinks.test.ts,
  shared/checkouts.test.ts, server checkouts.test.ts, gitops.test.ts, hostFacts.test.ts,
  CheckoutsDialog.dom.test.tsx,
  server projectLinks.test.ts, crossHostThreads, crossHostAgents, apptools,
  projectSettingsSync, projectPreamble, sessions-mentions, threadMentions,
  mentionAttachments, agents; the renderer's linkedRail, MergedProjectRail,
  ComputerMenu, BatchMenus, HostGlyph, HostGlyphRows, projectHostChoice,
  DraftHostPicker, AddThreadDialog, ProjectDialogs, projectHome,
  projectPairs; the phone's ProjectPairsTests,
  ProjectLinksTests, EnvironmentStoreTests, FixtureTests.
