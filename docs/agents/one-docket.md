# One Docket on desktop

Open a job to see its threads, those in its linked repos among them. A repo
outside a job has its own tab. **Chats** lists the threads outside
workspaces: the plain ones, then **Chats across jobs**, which read every
job's data. Docket picks the computer when you navigate.

## Switch at restart

Classic is the default on desktop. In **Settings → General → Window**,
turn on **One Docket** and press **Restart**. Turn it off and restart to
return to Classic. Until then, the row says **Restart to apply**. You can
undo the change. Reloading or opening another window keeps the current
layout. The web app has no switch.

- In `src/main/windowFrame.ts`, `LAYOUT_SWITCH_RELEASED` enables the
  switch in packaged builds. For unpackaged builds, `layoutSwitchAvailable`
  still requires `TEMP_CODE_ONE_DOCKET_PROOF=1` and a separate data
  directory. See the [box proof guide](../../scripts/one-docket-proof/README.md).
- `src/main/windows.ts` gives all eligible windows one launch ID. Under
  `src/renderer/src`, `root/choice.ts` owns `docket.oneDocket.enabled.v2`.
  `bootChoice` stamps the running and pending choices in `docket.layout.launch`.
  Without a launch ID it returns false. It ignores the
  [1.0.524 pilot](one-docket-pilot.md) preference.
- `main.tsx` picks the root once. If the One Docket import or render fails,
  **Restart in the old layout** saves the off choice and asks to relaunch.

## Two roots, one shell

`shell/AppShell.tsx` owns the panes, commands and overlays. It passes
`ShellParts` to the chosen layout. Both layouts use `ShellBody`. Keep
conversation, composer, master board and Work screens there. The one
screen One Docket draws differently is a master's page, through a port the
shared page reads ("The master page" below).

| Root | What it mounts |
| --- | --- |
| `App.tsx` | `ClassicLayout` mounts `Sidebar` and passes the title bar, panes and overlays to `ShellBody`. |
| `oneDocket/root/OneApp.tsx` | `OneLayout` mounts `Frame` beside the same body. It uses `SettingsNav` while Settings is open. |

The One Docket module binds the Activity command before `AppShell` reads
it. The first render includes the pane. Overview and the phone drawer cover
it in place. `lib/paneCover.ts` lets commands and read tracking tell when
the pane is covered. The composer and native panes keep drafts and files.

Keep imports from `oneDocket/` out of shared screens. Pass actions through
the layout. `lib/oneDocketFence.test.ts` checks the preference boundary,
the classic root’s static imports and the absence of the classic sidebar
from the One Docket root.

## Workspace routes

Renderer paths below start at `src/renderer/src/oneDocket/`.
`identity/groups.ts` builds groups from the window’s native rows.
`workspaceKey` gives each group its address.

| Row | Key | How Docket finds it |
| --- | --- | --- |
| Code copies | `code:<linkId>` | The [existing linker](one-project-across-hosts.md) stamps the copies. Only code enters `linkIndex`. |
| Job | `job:<sector>` | Work rows share a sector even when an old row still carries a code stamp. |
| Single row without a shared key | `code:<host>:<workspaceId>` or `job:<host>:<workspaceId>` | Keep it separate until a link or sector arrives. `wireHost` resolves window aliases. |
| Loose threads | `chats` or `workChats` | Scope picks the home when both workspace and project are absent. |

`identity/index.ts` builds `workspaceIdentity` from those groups and
the [job’s links](workspace-links.md). A project is a job and its linked
repos. It keeps the job key. A repo may belong to several jobs. Only a
repo with no job gets a separate code tab. `tabsFor` returns all the tabs
that contain a native member. There is no separate catalog to import.

`ownerTab` uses `linkFrom` to pick the job that started a shared repo’s
thread. Otherwise it chooses the first owner in the identity’s tab order.
`threadWorkspace` applies that rule to the list and the badge. A Work row
can name its sector while the host’s rows load. A thread with a project
but no workspace yet waits for its row. `unreadByTab` counts each unread
root once by wire host and session ID. Children and housed rows add no
second badge.

`workingByTab` uses the same owner and wire key. It counts the threads
working in a tab: every thread starting, running or watching
(`threadWorking`, `ownWork` in src/shared/mastersRules.ts), at any depth of
a batch, each once. A queued thread is not working and adds nothing
(`threadAtWork`, which a master's Running word uses, still holds it as
not done). A thread at rest over its own landing or live
subagents is watching. A subagent adds nothing: its thread stands for it.
A master adds one only while its own turn runs: resting over its batch,
its threads are the count. Each activity row carries its part as `atWork`,
and a master's row adds the threads of its batch that only its brief
lists, a far sub-master's batch included, so a Mac and the box agree. A
thread done, failed, stopped, paused or waiting on him adds nothing. The
side column's Running counts rows, the tab counts every depth, so the two
can differ; the tab's tooltip and label say "N working".

A tab's numbers sit in its tail (`Tail`, frame/WorkspaceRow.tsx), which
takes room only when it holds one, so the gap between tabs is the same
with and without counts (`tailWidth` gives the hidden rack the same
room). The unread count comes first, 4px after the name, in the
foreground tone at medium weight. The working mark follows 8px on, its
number 2px after it, both muted. A "+N" menu row draws the same tail at
its end. A narrow row drops the working number first (`compact`), then
the unread count (`minimal`); the mark goes last.

A thread's header draws its step at the end of the bar, before the
controls (`HeaderEnd`, chrome/ThreadHeader.tsx). The step takes only the
room the title and crumb leave (`basis-0`, grow, text at the end): it is
drawn whole while the bar has room, it alone is cut when the bar runs
short, and it is not drawn or read aloud in less than 72px (a container rule on its room). The title never pays for
it. The controls keep their width. A window
under 960px draws no step. To measure it, run `bun run ui:preview
"src/renderer/src/chrome/ThreadHeader.preview.tsx#HeaderStatusRoom" --fresh --shot`.

He closes a notice line with its X (`features/doors/closed.ts`, kept per
computer). A closed limit line also rides the layout record as `notices`
(src/shared/workspaceLayout.ts: the newest close per line, 32 at most,
dropped after 90 days), so it stays closed on his other computers; the
update row, the watch sign and sign-in are closed per computer. A line
comes back when what it says changes.

Hover over a tab to see how many threads are working. Chats combines both
chat homes. Pages marks each home separately. Activity keeps the marks
on the threads. **More workspaces**
includes overflow and hidden tabs, with a mark on each matching row.
To preview the row with sample names, run
`bun run ui:preview src/renderer/src/oneDocket/frame/WorkspaceRow.preview.tsx#WorkspaceRowPreview --fresh --shot`.

### Asks

Pages lists **Asks** first under Docket: one list of what he asked for, for
the workspace in front or for all of them, as a timeline by release. The
host keeps it as events that every one of his computers merges
(`src/shared/askList.ts`, `src/main/server/askList.ts`); a thread may record
and move asks with `note_asks` and never has to; only his window presses
Still wrong, rewords, merges or deletes. The page is
`features/asks/`, mounted in its own slot and covering the pane as Away
history does. The long account is [asks-list.md](asks-list.md).

**A page that throws.** Every page that covers the pane (Away history, Asks,
Reviews, Your ways, Models, Resources) is mounted through `PageGuard`
(`frame/PageGuard.tsx`, by `slot` in Frame.tsx). Thrown, it shows its own
header with Back, one red line and Retry; the top row and the tabs go on, any
press there leaves it, and it can be opened again. A new page of the frame
gets its row in `guarded`. A pane that throws is held the same way in both
layouts by the `ChunkBoundary` round `PaneTree` (AppShell.tsx), which tries
again when another thread or tab is shown (`shows`). Each is named in
stalls.log (`page=Models`).

`navigation/routes.ts` defines version 2. A workspace or page carries
`workspaceKey`. A workspace can also name a code project by `projectId`.
A `repoKey` on a job must still belong to that job. A thread keeps its
host and session ID even if membership changes. Saved results can check
the native target and jump to the event at `anchor`.

`navigation/workspaces.ts` mounts `useWorkspaceLinks`. Tabs and Pages
share the answer. `navigation/resolve.ts` checks it again before entering
the code leader’s folder or the job’s home. A plain job visit restores its
last place. An explicit page opens that view. Native Back and Forward own
the visit trail. A missing home keeps its tab and offers **Retry**. A
deleted workspace offers **Dismiss**.

### A tab reopens on the pane left in it

Press another tab, Chats, Overview, Settings or a utility page, then the
first tab: it shows the thread, draft, file or page it showed before. A
reload keeps it, for each window; the record is written to last a restart
too. An unsent draft comes back only while the window still holds it: a
relaunch that drops the draft opens the tab's start.

The remembered pane wins a tab press over running or unread work in that
workspace, on purpose, by his words of 1.0.535: "Leaving and coming back
to a workspace should take you to the thread or page you were on when you
left like it did before". 1.0.527 had taken it out in three commits, as a
simplification: `ca65941e7` stopped the press recalling a thread ("only
the native rail knows which session should win this press"), `2363ff349`
dropped the thread's write and the membership check, and `8aa6f1823`
dropped the page memory. Every press then took the rail's landing rule.

- `navigation/lastPlace.ts` keeps one pane for each tab, under the tab's
  key in the window's return record (`work.return.v1`, place key `last`,
  written with `keepPlace`). It is no second store. The shape is
  `{ at, of?, thread?, target?, tabId? }`: a thread or draft, or a native
  tab on a file or a terminal, or neither for the workspace's own start.
  `of` names the repo the pane belongs to when that is not the tab itself.
- `usePlaces` writes it once the pane has settled: the pane's workspace
  is the folder's, the route is no utility page and the computer has
  named itself.
- A pane stays with the tab it was seen in while that tab holds its repo.
  Once it does not (the repo was linked into a job, or unlinked from
  one), the repo's first owner takes it: `lastPlace` reads every entry
  through `identity.moves` and takes the newest that is this tab's. So
  the place follows a repo into a job and out again, and a repo linked
  into two jobs keeps a pane in each. A thread belongs to the job it
  started in (`linkFrom`); a page or file of a repo in two jobs counts as
  the first job's, as its route does.
- A remembered file tab comes back only while it still shows a file or
  terminal of this workspace (`tabStands`): native tabs are reused.
- Only the tab press recalls it (`select` in `frame/Frame.tsx`). Pages,
  **Add**, the status line and search ask for the workspace's start. A thread
  opens through the thread route, so its parked tab comes back with its
  scroll and draft. A file tab comes back through `restorePlace`.
- A thread that is archived, gone or on a computer out of reach opens the
  tab's start, with no notice. The start is the rail's landing rule, and
  for a job its [Work return record](work-return.md).
- A tab's own thread opened from Overview is no Overview result, so it
  offers no way back there.
- The resolver closes Settings before it enters a workspace or a page
  (`shell.closeOverlays()` in `navigation/resolve.ts`). The rail leaves
  Settings open and does nothing for the folder it is already in.

Who owns what: the tab memory says which pane of a workspace was last.
Work return says a job's view, meeting and own thread, and each view's
inner place. The visit trail owns Back and Forward. The native tabs own
each open thread's scroll and draft. Changes and Project settings are
dialogs over a place and are not remembered.

## One home per job

The box keeps `work_job_homes` by sector. It seeds missing entries from
its own job rows. A home can also live on another computer. The box checks
the claim and the owner of a custom sector. `work.home.list` reports the
homes and second copies. The scan moves no files. On the computer with
the copy the owner can [fold it into its home](work.md#fold-a-second-copy).
Its folder stays on that computer and the job keeps one tab.

- `src/main/server/work/home/index.ts` checks claims in `WorkHomes`.
  `store.ts` saves them. `rule.ts` excludes code, stand-ins and Work Chats.
- On a far start, `StandIns.ensure` in `work/home/standIn.ts` can create a local
  Work row for the same job. Its `home` names the home computer. It asks
  home for settings, rules and links. It cannot take over as home.
- In the window, `jobHome` tries the box, the primary computer and then
  the owner’s order. It requires a reachable Work host and a real job row.
  A home mark restricts that choice. Conflicting marks leave the job out
  of reach. A saved link can keep a repo in the list during an outage.
  It cannot grant access.

See [home claims](work.md#one-home-for-a-job) and
[running a job elsewhere](work.md#running-a-job-elsewhere).

### Sectors

`features/newWorkspace/SectorPicker.tsx` and `useSectors.ts` use the
[LifeOS directory](work-lifeos.md#sector-directory-v1). A new sector
grants no workspace access. Rename and move leave project links and drafts
alone. Archive blocks new filing and links. Restore keeps the key.
**Retry edit** repeats the same request after a lost reply.

For older mail, follow LifeOS `docs/SECTORS.md`. Audit each owner on a copy
before relying on file access checks. Run `internal.sectors.indexMailFiles`
for that owner with the returned cursor until `done`. The rollout check
has covered fixtures only.

## Project threads

**Pages → Projects → Add repo…** and a repo tab’s **Add to a project…**
call `work.links.set` on the job’s home. Only the owner can grant or
remove that link. Undo removes the new grant. Removing one job’s link
leaves the other jobs, existing threads and files in place.

Linking a repo leaves existing threads’ permissions alone. To start a
[project thread](workspace-links.md#project-threads) in a repo, the
window sends `session.create` with the repo’s workspace or project ID,
`scope: 'work'` and `fromJob: {host, workspaceId}`. The host checks the
job, sector and live grant. The stored code thread carries `linkFrom`
with `by: 'thread'` and `projectSector`. Each Work call checks that job
again. Removing the grant cuts access. The thread keeps its birth fence.
A job with no LifeOS sector starts its repo threads too, as
[marked threads](workspace-links.md#a-job-with-no-sector) on its own computer.

A thread there starts others in the job and in any repo linked to it,
here or on another computer, and reaches his computers by the job’s own
switches. It starts nothing in another job.
The thread gets that job’s Work tools and the private checkout. It keeps
the Work provider fence, and loads the workspace's servers: his add-ons
and his own servers, each on unless he switched it off there
([Workspace servers](add-ons.md#workspace-servers)). Each held act needs the owner’s
press, even when the job allows automatic approval. `projectPress` carries
that rule into Work descendants. It grants no tools. `merge_branch` checks
the thread’s branch and requires review for each new diff. The
[project thread rules](workspace-links.md#project-threads) explain the
limits of these checks on a full-access shell.

## A repo is one project

A workspace holds projects, and nothing stands under a project. A repo
linked to a job is one of its projects, beside LifeOS's; there is no
level under it to see, pick or make.

- **The rows stay.** The host still keeps `projects` rows under a repo (a
  topic at its root, a worktree, a folder). Not one is deleted, archived,
  renamed or given another thread: an old thread keeps its row, folder,
  branch and tools (src/main/server/ownWorktree.registry.test.ts fails
  when a row or a thread's row changes).
- **Shown as the repo's.** Every list names such a thread by its repo:
  `shownProject` (features/project/shown.ts) where the window's identity
  is at hand, `projectLabel` and `repoOfRow` (lib/projectLabel.ts) in the
  lists both layouts share, on when the layout says `repoIsProject`
  (lib/layoutWords.ts). Classic says its own names.
- **None is made.** A new thread, a master and a thread a thread starts
  file in the row at the repo's root, made once for a repo with none
  (`makeRoot`, placePick.ts). A new thread's worktree is a checkout of its
  own (below). A start on another computer lands in that repo's root row
  there (`EnsureLinkedArgs.asRepo`), in a worktree of its branch when it
  came from one. New master from this… stays in the old one's folder.
- **A thread that an old thread starts** follows its starter's row, so a
  batch keeps one branch to land on.
- **Rows still copied between computers:** the linker and Clone all copy
  the rows that exist (one-project-across-hosts.md). They make no other.

## A repo's home project

A new thread or master never asks which project. A repo draft with no
project takes the repo's home project (`homeProject`,
features/project/home.ts), by the first of three steps that answers:

1. The project of the thread he stands in, when it is a root project of
   this repo.
2. Else the root project holding the newest thread he started himself: a
   master, or a thread with no master. A batch thread and a subagent
   never count.
3. Else the oldest root project.

A root project is unarchived, `mode: 'local'`, and at the repo's own
folder. A worktree project or one in a subfolder is never home. Copies
of a linked project are one project (`linkId`), so the rule names one
project for every copy; `chooseCopy` still picks the computer, as it
does for a draft that names its project, and with no copy in reach the
draft stays filed and the send names the computer that is away. The
rule reads the threads this window holds: a window that cannot reach a
computer may choose differently in a repo with several root projects.
A new thread asked for from a worktree's or a folder's row starts at the
repo's root too (`rowUnderRepo`, start.ts). A repo with no root project
starts in its folder; a pick in the place menu makes the row first.

So a One Docket master makes no project of its own. It is filed in the
repo's home project, and a Classic window or the phone lists it there.

`place` in features/project/start.ts applies the rule. A job's repo
draft takes the home project's copy on the job's home computer and
keeps the job's mark (`origin`); with no copy there it takes that
computer's own root project by the same rule, and the repo's folder
only where it has none. A job's own draft and a Work Chat get
no project.

### Which computer a repo's thread runs on

A job's repo draft runs on the first of these that holds (`seatOf`,
features/project/start.ts):

1. the computer he picked for this draft (`pickHost`, draftOrigin.ts), kept
   over a relaunch as the draft's words are;
2. the job's home computer, when the repo is there or that computer can
   fetch it (`canRunOn`, checkout.ts: linked, with a GitHub remote) and
   can tell its copy is the linked repo (`homeKnows`: a link made before
   the repo had a second copy names the first one alone);
3. the computer that has the repo.

Wherever it runs, the thread is the job's: `origin` names the job's home,
and the computer it runs on asks that home for the link before the thread
starts ([workspace-links.md](workspace-links.md)). A job with
[no LifeOS sector](workspace-links.md#a-job-with-no-sector) runs on its
home alone, his pick or not; a send of a repo that is not there says to
copy it there.

The draft row names that computer (chrome/DraftHostPicker.tsx, through
`useDraftSeat` in lib/workspacePolicy.ts) for every unsent draft in a repo
when the window has two or more computers, a repo with no copy elsewhere
too. Its menu offers each computer that has the repo or can fetch it, and
holds the others with the reason. The send asks the same rule again, so
the thread starts where the row said. A send that cannot start names the
computer and what to press.

With no copy on the job's home, a new thread is filed in the repo's own
home project on the computer that has it, so the draft takes every type.

A repo of two jobs has two tabs. An unsent draft stands in the tab of the
job he opened it from (`openOrigin`, `tabOfDraft`), and New thread from the
other job's tab makes the repo's one unsent draft that job's.

New thread at the head of the side column starts in the tab; the
draft's own row picks another place.

### Where a new thread files

Every draft's row under the box leads with one control that names where
the thread files: a job's own draft, a repo's and a chat's
(`PlaceControl`, features/project/PlaceControl.tsx, seated through
`draftPlacePort.Where`; Classic leaves that empty and keeps its filing
control and folder picker). Its menu holds every place of the job
(`placesOf`, features/project/places.ts), each once, whether or not a
thread lives there: **No project**, loose in the job, then one flat list
of the job's projects, LifeOS's live ones by target date and its linked
repos. Only the mark tells them apart: a repo's own image, the Projects
view's for the rest. A LifeOS project with no thread yet is made at the
pick (`work.project.open`), a repo with no row at its root gets it
(`project.create`), and Send waits for either.

The list stands in the order of the side column. Past eight rows the
menu opens with a field that filters by name; under that, typing brings
the field. **Another job** lists the top row's tabs in its order, without
the ones he hid and without a job whose sector he archived
(`JobGroup.retired`), and a press on one shows its places the same way.
The top row tells the control its order through frame/shownRail.ts.

**Start a thread in a project…** on a task lists the same projects of the
task's job (`TaskPlaces`, PlaceControl.tsx, seated through
`draftPlacePort.TaskPlaces`); Classic keeps its own list there.

A pick files the draft on the copy on the job's home computer, where it
has one, and keeps the job it was picked in (`moveOrigin`), so a repo in two jobs starts as
the right one's thread. The control asks the job's home computer for its
LifeOS projects each time the menu opens (`useHostProjects`,
hostProjects.ts, over `work.projects.overview`): One Docket has no column
that reads them, and that read answers every computer of his, where a
LifeOS session of the window's own does not.

### A thread's own worktree

A repo draft works in the repo's own folder unless he says otherwise.
Where the classic draft row picks the branch, One Docket's names where
the thread will work (`WorktreeSeat`, features/project/WorktreeControl.tsx,
seated through lib/draftPlacePort.ts, which the classic app leaves
empty). Its menu, **Work in**, lists:

- the repo's folder, with the branch it is on: the default, no press;
- each worktree he made before, by its branch alone: the repo copy's unarchived
  worktree rows on the computer the thread will run on (`worktreesOf`,
  `runsOn`). A pick files the draft in that row at once
  (`workInWorktree` over `fileWorkDraft`), as a Classic window files a
  thread in a worktree project;
- **New worktree…**, a dialog: the old New project dialog's branch field
  (chrome/BranchFields.tsx), named for him when left empty, and for a new
  branch what it forks from (current HEAD, a local or a remote branch), a
  picker of its own that filters once the repo holds more than ten
  branches. A name that already has a folder picks that folder: a
  worktree he has, or the repo's own. The branch list is read from that
  computer (`project.branches`).

The dialog makes nothing. The pick rides the draft by its id
(`worktreePicks`, features/project/worktree.ts, kept in localStorage)
and names a branch and a ref, never a folder or a computer, so `place`
and the computer picker move the draft and lose nothing. At the first
send `projectPolicy.prepare` chooses the checkout as before, and the
thread's own create carries the pick (`makeWorktree`, then
`session.create`'s `worktree`). The host makes the git worktree and runs
the thread in it, filed in the repo's root row: no `projects` row is
made (sessions.ts `ownWorktree`). A lost folder is made again on its
branch at the next start (`ensureCwd`). Changes, Files and the repo's
pages follow the thread's folder (`ownTreeOf`, lib/openedRepos.ts).

A job's thread has a worktree and a branch of its own in any case, so
there the form asks only what to start from (`ownBranch`), and the host
cuts the thread's branch from it (`jobWorktree`, orchestration.ts).

A host that lacks the `create.worktree` feature would drop the pick
unread, so the send stops and says to update Docket there.

A worktree that could not be made stops the send with his words
(`worktreeFailure`: a start that is no branch there, a name git refuses,
a folder with no repo, a computer out of reach or one that takes no
such request yet), said after "Not sent:" over the field. The draft, its
text and its pick stay, and the form shows a start the repo no longer
has as Current HEAD. A named
branch is never made without that computer saying which branch its
folder is on (the host would hand the folder itself back as the
worktree): where it cannot say, the send stops in words.

New thread pressed while he stands in a worktree's thread starts at the
repo's root; Work in takes it to a worktree.

A worktree with no branch of his is named from the thread's name, else
his message's first words (`autoName`); the host makes `tc/<name>`.
While a draft is in a worktree the row's folder control still names the
repo (`draftPlacePort.folderOf`). The control never waits for git: the
folder's branch comes from the repo's own project row at once and from
that copy's own computer when it answers (`project.branches` on its
link, which the relay carries; never a read by path, since two of his
computers may hold the same path; asked when the draft shows and when he
opens the menu, not on every git change), and the menu and the form open
either way. A pick belongs to the repo it was made in (`repoKey`: the
link id, so every copy of it): a draft he moves to another repo, a
folder that is no repo, a job's own folder or a chat shows none, and its
send drops the pick and starts where the draft now is. The form says a branch exists as the host
will judge it: local, or on origin. Once the thread has started, its
branch is the Changes head's, as for any thread.

Not here: a master keeps the classic branch picker and stays in the
repo's folder, since its batch lands on that folder's branch. No worktree is made for a
master's draft, and a draft that stood in a worktree when he made it a
Master is filed back in the folder (`WorktreeSeat`). New master from
this… is left alone: it follows the old master, a worktree included. A job's own draft names no
repo and has no control; a job's repo draft has it, and its worktree is
made on [the computer the thread runs on](#which-computer-a-repos-thread-runs-on).
Where that computer has no copy of the repo yet, the lists come from the copy the draft is on and the names
are checked at the send. The draft row no longer switches the repo
folder's branch in place in One Docket; the Changes head still does,
and the classic app is unchanged.

In a workspace whose project list he has applied
([below](#a-workspace-read-by-project)) a project's new thread is filed
in the project's own row (`beginInProject`, features/projects/begin.ts,
over `startOf` in filing.ts): its code row in the home repo, on its
branch first, which `place` then moves to the job's home copy as it does
every filed draft; the repo's own draft where the home repo holds no row
of the project; and with no repo its LifeOS mirror in the job's own
workspace, made first (`work.project.open`) when it has none. A project
with neither a repo nor a LifeOS project yet has nowhere to start.

## One set of thread types

A new thread has the same type choices in every workspace: Chat, Master,
Prototype, then Plan, Project plan, Implement and Research behind the
control beside them. A job's own draft, with a linked repo or none, and
a Work Chat's draw the repo draft's row (type, options, name) under
Work's row. Work's row holds the model and Access,
with no settings popover. A job's composer differs from a repo's by the
walls alone: the place control stands where the folder and branch
would, the model list is Work's four providers, and a Work draft has one
home, so there is no computer to pick.

`projectPolicy` answers `everyType` for a job's own thread and for a
Work Chat (features/project/start.ts). The shared composer, the thread menu's Type
and a Work master's Add thread ask `everyTypeAt` (lib/workspacePolicy.ts).
The classic root registers no policy, so its Work pickers are unchanged.

The host decides what a thread is. It stamps `scope: 'work'` from the
workspace, parent or starter before it reads the type, so a type from any
window changes no scope, fence, Work tool or grant
([Types](work-scope.md#scope-the-row-decides), work/scope.test.ts,
work/fence.test.ts). What each type does in a job or a Work Chat:

| Type | In a job |
|---|---|
| Chat, Research | As before. |
| Master | A chat born pinned, with no project. Its batch holds the job's threads of any type. It has a batch's tools, `batch_gate` among them, and it lands nothing until it opens a repo. |
| Plan | Writes the job's steps. **Start build** or `plan_complete` starts a job thread that carries them out. |
| Project plan | Writes goals and milestones to the job's folder. **Plan milestone** and **Build milestone** start job threads. Ticks and the pin need a filed project; otherwise the thread ticks on his word. |
| Implement | A job thread with the job's files and tools. Nothing lands, and no review or merge control is drawn. It reaches a linked repo with [`repo_open`](workspace-links.md#a-job-opens-a-repo). |
| Prototype | Looks are pages and pictures in the job's folder. **Build this** starts a job thread. |

Every send stays held for his press in each of them.

A Work Chat stands outside every workspace, and what it starts stays
there. A master born in Work Chats holds a batch of Work Chats. **Start
build**, **Build this** and a plan's milestone buttons start Work Chats.
None reaches a job or a repo. A project plan outside every project and
workspace keeps a file of its own, `plans/project-<thread>.md`, since
such threads share one folder (`ownProjectPlanPathFor`,
src/shared/projectPlan.ts); a chat outside every workspace gets the same.

Still to do:

- The phone offers Chat and Research for a job and for Work Chats
  (ios/TempCodeClient/Sources/TempCodeClient/Rendering/ThreadChoices.swift).
  Its `ProjectPlan.isPlanPath` (Rendering/ProjectPlan.swift) knows
  `plans/project.md` and not a thread's own `plans/project-<thread>.md`;
  nothing calls it today.

## Tab order and page stars

Drag a tab or use right-click or Shift+F10 to move or hide it. The same
menu works under **More workspaces**. Use **Hidden → Show** to bring a
tab back. Moving tabs preserves places for hidden and absent keys.
New jobs follow the last saved job, or come first. New repos go at the
end. Thread updates leave the order alone.

`src/shared/workspaceLayout.ts` gives the whole order one clock. Each
workspace key has separate clocks for visibility, colour, mascot and each page star. The
newest value wins for each field. An unstar records false so an older
copy cannot immediately bring the star back.

`navigation/useWorkspaceLayout.ts` connects the frame to
`features/layout/index.ts`. The tab row and Pages share the resulting
order. `features/pages/favorites.tsx` reads `layout.favorites` and calls
`workspaceLayout.star` or `unstar`. At startup `features/pages/legacy.ts`
takes the old window’s own stars once, with their clocks. It skips a
follower’s copy. The store resolves temporary keys as hosts and links arrive.

`src/main/server/remote/workspaceLayoutSync.ts` keeps the host record.
The box accepts the giver and verified own computers. A follower can
read but cannot edit. Off keeps changes local. Peers exchange updates
when they reconnect. The classic rail keeps its own order. See
[workspace layout](appearance.md#workspace-layout) for offline reads,
clock limits and cleanup.

## Workspace actions

**New…** follows the last tab or ends **More workspaces**. New… and tab
actions share a menu: a tab’s menu ends with New… too. The dialog
offers a project or a folder. A project uses the linked box
when Work is on there, otherwise this computer with Work on. A read-only
link cannot create a project. The folder button opens the rail’s existing
local picker. The shell handles known folders and the setup of new ones.
With projects open, **Folder** lists them under **Project**,
None first. A chosen project opens its Add repos dialog on the folder
chooser, so the folder joins the project by that dialog's Add press.
A project's Add repos dialog has the same door: **Choose folder…**
([workspace links](workspace-links.md#add-repos)).

The table follows the old door numbers. `OneLayout` passes its existing
rail callbacks through `FramePorts.rail`. The menu and dialogs
live in `features/workspaceMenu`. The New workspace dialog lives in
`features/newWorkspace`.

| Doors | Classic action | Tab or dialog |
| --- | --- | --- |
| 1 | Add workspace | New… → Folder → Choose folder… uses `onOpenProject`. |
| 2 | Work + | New… → Project uses `SectorPicker`, allows no sector, and opens the result of `createWorkWorkspace` through `onSelectProject`. Today’s Add workspace, shown while no job exists, opens the same dialog on Project (`workAddPort`, which `WorkspaceRow` holds). |
| 14, 15 | Rename and Customize | Sector jobs take their names from LifeOS. Other names use workspace.rename, which writes linked names at home. Customize saves colour and mascot by workspace key for the owner. |
| 16, 17 | Pin, Unpin and manual order | Move → Move to start puts a tab first. Drag or move it back to unpin. The synced order replaces the rail’s local pinned group. |
| 18 | Reveal | Only a local code copy has a folder the desktop can reveal. A browser has no local file manager. |
| 19 | Mark all read | A tab marks its job and every repo thread that counts towards its badge. A repo submenu marks only that repo’s threads in this project. The rail sends marks to each thread’s host. |
| 20 | Pause, Resume, Stop and Archive done | Each uses the rail’s confirmation rules. The tab’s own rows cover the whole workspace. Each linked repo has its own submenu, scoped by its path. |
| 21 | Archive workspace | Hide tab and Show replace the local archive list so all windows agree. |
| 22 | Remove | Only a single unlinked folder can be deleted. Wait for the host to count active and archived threads. Show the count only when positive. Leave an active folder for Chats before removal. Hide other tabs. Remove from a project keeps the repo and its threads. |
| 23 | Held actions | Read keys omit host edits. Unreachable actions wait with a reason. Tab order and visibility still follow layout permissions. |
| 24, 25 | Link to and LifeOS sector | Add repo… and Add to a project… use the project grant. The tab omits the old direct sector link because it bypasses that grant. The new project’s sector belongs to the job. |

### Thread controls for the whole workspace

Mark all read, Pause all, Resume all, Stop all, Archive done and Archive
dormant threads are one set of rows (`threadRows`,
`features/workspaceMenu/actions.ts`) with two doors: the tab’s menu, and
**Thread actions** at the head of the side column, after the Filter
field. The head’s button is there because a right-click menu is easy to
miss. Those rows show only where this window may operate one of the
tab’s computers. The same menu holds the column's own choices: Show
finished threads, and in a tab of several places Show running only, Open
all and Close all.

The rows act on the tab’s threads by membership (`threadWorkspace`): the
job’s own, each linked repo’s, and the threads a master keeps under it.
The press fixes that list as ids (`tabScope`, a named `threads` scope in
`lib/threadBatch.ts`), so the confirm counts and names what the run
takes: “Stop 2 running threads in Shop?”. A thread on a computer this
window may not operate is left out. With no computer in reach the rows
are held and say so. A computer that fails mid-run is named in the
batch’s toast, as in Classic. A repo’s submenu keeps the path scope.

**Add to a project…** opens the existing grant dialog on a standalone
repo. Once the home confirms the link, the frame opens that repo through
the rail under its project. A workspace route with `repoKey` requires a
job key and a current membership.

## The status line

One line runs across the foot of the window on every route
(features/footer/StatusLine.tsx, the `footer` slot): 32px and its hairline,
44px at 760px and below or under a coarse pointer, every word 12px, 8px in
from each edge. It says three things with no press, from the stores
Overview reads and through Overview's own rules, so the two never differ:

- **Needs you N**: Overview's Needs you list (`needing`, with a master's
  raised needs from `masterNeeds`). A press opens the first of them.
- **Working N**: the threads at work, the tabs' counts summed
  (`threadsAtWork`). A press opens Overview.
- **A master whose card is not on screen**: its title, its count, then its
  percent and about-time, or "No finish yet" with why in its tip, read
  through activity/progress.tsx (`estimatedPercent`, `passPercent`,
  `finishOf`, `FinishWords`); with neither from its host, nothing there.
  `lineMaster` (footer/line.ts) names none on Overview, where every master
  is a block; on a page with no side column, the first Overview's Running
  lists; elsewhere the first outside the tab in front, whose own the side
  column draws. A press opens it.

Each count's button is named its word and number ("Needs you, 2"), so a
narrow window that hides the words still names it. On Overview the line
says neither count, since the page's tabs say them. With nothing that
needs him and nothing at work it says **Nothing running**. Until activity
arrives it says nothing: no count is made up. Its right end holds usage,
Away and the thread's menu, which the side column's foot held before; the
foot is gone and usage shows once. The notice rows under the top bar keep
limits and a computer out of reach: the line does not say them again.

As the window narrows the least fact goes first, and whole: below 1280px
length off the usage bars; below 1100px Away's word and track; when the
facts run short (a container query at 420px on `.one-status-facts`) the master's
title is cut, then the master goes; below 760px every word, each fact
keeping its mark and number, each provider its mark and bar, and its Out
when no account has room. Needs you and
Working are never covered.

The line reads activity at most once a second (`sampled`,
footer/StatusLine.tsx): the first push after a quiet spell at once, a
burst's last at its end, so its walk over every row never runs per push.
Each turn takes the store's current snapshot, the one Overview has just
read, and Overview and the line ask for one dataset (`sharedDataset`,
overview/model.ts): the second reader takes what the first made. The line
seats the toasts on every route when no pane has, so a toast never covers
it. On a thread's route it holds All chats (footer/AllChats.tsx: ⌘⇧J, or
Pages → All chats through footer/door.ts, which Pages subscribes to).

What the old bar did and where it went: the chat tabs are gone (the side
column lists the threads, All chats finds any by title); **New thread in**
is gone (New thread at the head of the side column, the draft's own row);
Manage is in the workspace tab's menu; Agents, Computer and Open beside
are back in the thread's own strip; the Overview button's "N running" is
the line's Working.

## Where the controls went

The numbers match the desktop control inventory. Use **Pages** on a
narrow window when a top bar shortcut drops out.

| Old control | Where to use it in One Docket |
| --- | --- |
| Update, Watched, Sign in, Limits (4, 6–8) | Notice rows below the top bar. Stop ends screen viewing or control. Resume acts on the stopped threads the connection can reach. |
| What’s New (3) | Pages → Docket → What’s New. Settings keeps Check for updates. |
| Away and Usage (5, 9) | The status line's right end (see [The status line](#the-status-line)). Away is all workspaces in one press; right-click it for the ones that are away. A tab's menu holds that workspace's own Away. Before Away the line draws one bar per provider that adds every account up: the provider's mark, the bar, then what is used of the whole ("896% of 1450%"). One account of the provider's largest plan, fully used, is 100%, and a smaller plan counts by its price (`sumUsage`, src/shared/usageSum.ts). A plan with no price takes the number its name ends in ("Pro 100"); with no price on any account all count alike; else it counts as the smallest priced plan and the view says so. A free plan counts as nothing unless free plans are all there is. The week alone is summed on the line. An account counts once over every connected computer, by its own id (`joinAccounts`; the host adds `accountId` to each profile, `withAccountIds` in main/server/accounts.ts; an older host's rows join by name). A signed-out account and a failed read are in neither side, and the view counts them. The line reads the accounts alone, so the numbers and the order are the same whatever thread, tab, workspace or computer is in front and whatever models run; it names no model. Up to three providers draw in the app's order, else two and a count. The bar and number take the warning tone only when under a tenth of the provider's whole is left, or when every account's week or 5 hours is spent: then the line says Out and when the first account has room again. An account that was not read may have room, so Out is not said while there is one. A press opens the view: per provider one bar with a segment per account, as long as its plan counts and filled by its use, whose tip names the account, its plan, its use and its reset (one tab stop, the arrow keys walk it); the next refill; the 5-hour window, summed the same way on its own; then each model with a cap of its own that has spent some of it (Fable, a Codex model's bucket). Such a model needs its cap and the week, so on each account the larger use counts, and it never shows more left than the week. A model with no cap of its own is the week and is not shown. The line names no account. `UsagePreview` (features/footer/Usage.preview.tsx) draws both on made-up accounts (`usageShape.fixtures.ts`). The view's list scrolls above its foot and fades the edge it cuts; the list, not the foot, takes the focus on open, so the arrow keys scroll it. The foot, Manage accounts, closes the view and opens Settings › AI accounts (`shell.openSettings("accounts")`); the web page, which draws no such page, has no foot. With nothing to add yet the line keeps the word Usage for that door. `LineUsage` (features/footer/Usage.tsx) owns the reads, so an accounts push redraws it alone; `UsageLine` and `ProviderUsage` (features/footer/UsageBars.tsx) draw them in the words of features/footer/usageWords.ts. Away history is under Pages → Docket, listed while its view is mounted; so is Models, the model tests page ([model-tests.md](model-tests.md) "The Models page"). Your ways, his playbook page, is under Pages with the workspace in front (else under Docket), listed while its view is mounted ([master-playbook.md](master-playbook.md) "His page in the window"). |
| Settings and its section list (10, 61) | Settings in the wide top bar or Pages → Docket → Settings. The side column shows the same settings list and Back. |
| Back and Forward (11, 68) | Leading edge of the top bar. Forward appears when the visit trail allows it. Native pages keep their own Back. |
| Sidebar toggle and resize handles (12, 13) | Activity folds the desktop list. At 760 px and below it opens a drawer and leaves the saved fold alone. The column has a set width. |
| Tab order, Hide and Show (17, 50) | Drag or open the tab menu. Press a tab to enter it. More workspaces holds overflow and hidden tabs. |
| Link a repo and choose a sector (24, 25) | Add repo… in the job’s Pages or Add to a project on a repo. The link grants access. A sector label alone grants none. |
| Projects and archived projects (28–30, 40) | New thread at the head of the side column starts in the tab, and the draft's own row picks [any place of the job](#where-a-new-thread-files). A new thread takes the repo's [home project](#a-repos-home-project). Manage in the workspace tab's menu names each repo: see [The repo's menu](#the-repos-menu). The existing project picker handles an empty folder choice. |
| Rename and row actions (31, 32) | Double-click a thread title to rename it or use the context menu on the activity row. Access controls which actions appear. |
| Thread menu, Recent and Archived threads (33, 45, 71) | The menu at the status line's right end keeps the thread’s commands, including Move and Open on when available, on every route with a thread list; the pane's strip shows none while the line holds it. |
| Drag a chip into a pane (34) | Drag the existing chip in the thread strip. |
| Agents, Computer, Open beside (35, 47) | The thread's own strip above the composer shows the live cues and the Work thread’s file picker. **Open beside** opens a file. |
| Plan and Changes (36, 62, 73) | Pages lists each repo once. Choose Plan or Changes under its name. |
| Files, Go to file, Find in Files (37, 38) | Pages → repo → Files. The tree toolbar holds both searches. The active reachable checkout wins, then the saved computer order. |
| Terminal (39) | Under the repo in Pages. The terminal needs a local checkout. The disabled control explains when it has none. |
| Next or previous computer (41) | No computer switcher in navigation. A workspace spans copies. The thread menu handles deliberate moves. |
| Attention marks (42) | Pages and the Inbox, Masters, Computers and Outbox entries show the rail’s counts and warnings. |
| Unused sidebar props and startup work (43, 44) | Unused props add no commands. `features/doors/Notices.tsx` reports resumed threads once and warms the editor for the selected folder. |
| Panel and Build (46, 75) | Panel stays at the pane’s top right. Its views include Build. |
| Work heading, workspace and Work pages (48, 64–66) | The open thread keeps its heading. Pages lists the job’s views. All jobs holds Today, All projects and Review. No side column stands beside those three, so frame.css hides their header’s Sidebar button. |
| Outbox and Search jobs (49, 56, 63) | Pages → All jobs. Connections also lives here. |
| Chats and Chats across jobs (51, 52) | Open Chats in the tab row. Find Chats across jobs below Chats when Work is on, or under All jobs. |
| Search and Inbox (53, 54) | Search in the top bar. Inbox has a wide-screen shortcut. Pages → Docket also offers both. |
| Notes, Masters, Computers, Mark all read, Accounts and Stats (55, 57–60) | Pages → Docket on desktop. Mark all read sits at the foot of Pages. |
| A workspace’s Mark all read and fleet switches (19, 20) | The tab’s menu, or Thread actions at the head of Activity. |
| New thread, thread list and chat tabs (67, 69, 70) | New thread at the head of the side column, and in the top bar while that column is off screen. Select a row in Activity. **All chats** (⌘⇧J, or Pages → All chats on a thread's route) finds any chat by title. |
| Working (72) | The status line's Working count, and Overview → Running. |
| Window controls and development label (74, 76) | The frame reserves room for window controls. The development label belongs to development builds. |

Use Command on Mac and Control elsewhere. **J** with that modifier keeps
Terminal and **P** keeps Go to file. Add Shift for **All chats** and
**Pages** respectively. `features/doors/shortcut.ts` leaves editors,
dialogs and menus in charge of their own keys.

### The repo's menu

The workspace tab's menu ends with one row, Manage, after a line
(`projectRows`, features/doors/Projects.tsx, read in
frame/WorkspaceRow.tsx as the menu opens). In a tab of several repos
Manage lists a submenu a repo. In a tab of one repo the repo's rows stand
in Manage itself, and a lone row stands in the menu with no Manage at
all. The rows are Settings and Preamble… of the repo's home project,
Customize…, then Pause all…, Resume all, Stop all… and Archive dormant
threads… over every live row under the repo. No row under it is named,
made, archived or deleted here; Classic still can. The dialogs are
Classic's. Each row needs the key's right to its act (`linkMay`): a
window that may change nothing gets no rows.

Plan in Pages (features/pages/RepoPlan.tsx) opens the plan of the folder
the checkout is at, else the repo's own, and never asks which. Rows in
one folder share its plan file (`planFolders`), and it takes the newest
plan thread any of them holds (`planOf`).

A project that is a folder and no repo (features/pages/FolderRepos.tsx) opens its Files and Terminal as any other.
Changes and Plan say in one line that it is no repo and list the repos inside, read from the disk each time. In
Changes a repo carries its counts and opens its own changes. A plan the folder does have opens as before.

Search (features/search/scope.ts) lists each repo once and nothing under
it. File search still reads every copy, and a thread is named and
filtered by its repo.

## Workspace activity

`features/sidebar/scope.ts` groups the job’s threads and its repos’
threads in a single list. A batch has one root. Expand it to see the
whole batch. The master board keeps every thread.

Every tab reads as one column, top to bottom (`column` in
`features/sidebar/column.ts`, over the scope's groups).

**The head** holds New thread, the Filter field when the list has one, and
Thread actions. New thread stands first, on the rows' mark axis, so it
keeps one position whether or not the Filter shows. It is the top row's
button moved here (`ports.newThread`). The top row draws its own only
while the column's is off screen: on Overview, on a page with no column,
with the column folded or its drawer closed (`.one-new`, frame.css).

**Needs you** comes first, with its count, above every place. It holds
every thread of the tab whose own row needs him (`ownNeed`): a master, a
batch thread, a plain thread, a Work thread. Each stands by itself. It
names the repo it runs in, or the place it is listed in, where the tab
has several places, and its master when it is a batch thread. Under its
name it says what it needs, whole, and its right end keeps a 28px slot for
Clear so nothing moves when Clear shows. A thread listed here is listed
nowhere else. Its master keeps counting it and says nothing of it, and no
heading carries its mark. No fold hides the group. When the need ends or
he clears it, the row returns to its place. origin/master draws no Needs
you mark on a tab: the group's count is `column(...).needs.length`, the
one rule a tab's mark should read when it has one.

**Then each place.** A tab of one place (a job with no repo, or one repo)
has no heading: the tab already names it, and nothing folds. A tab of
several lists the job's own threads under the job's name, then each
linked repo under its name, in the order he gave them and, for a place he
never moved, the order the repos were linked (`orderPlaces`). That order
never follows activity. He moves a place with **Move up** and **Move
down** in the heading's menu, or by dragging its heading with a mouse
(`useSortable`, as the tabs move). A finger's press on a heading starts
no drag, so it scrolls the list: on a touch screen the menu is the way.
A move swaps a place with the next one drawn, so it always shows.

In a place what is at work leads (`.local-working`): its masters, then
its threads. A row is at work when it or a thread under it counts in the
tab's working number (`workOf`, the sum of `atWork` that `workingByTab`
makes), so the column and the top row never disagree. 16px below come the
masters at rest in one block (`.local-masters`), then the other threads in
state order: Unread, Waiting, Review later, Recent. A heading says the
place's name and how many threads it lists, and at its right edge the
tab's own working mark with the number of threads at work listed under
it. The headings' numbers, with the Needs you heading's, add up to the
tab's number in the top row.

**A heading starts a thread in its place.** A + stands at the heading's
right end, always in sight, beside the heading's button and never in it
("New thread in <project>"; the workspace's own section by the tab's
name). The heading's menu leads with the same New thread. Both stand on
one answer (`starter` in Sidebar.tsx, `startable` in project/door.ts):
where no computer in reach can start a thread there, neither is drawn.
The heading keeps the slot, so nothing in it moves. A press is
`startThread`'s, so an unsent draft there opens again, as at the head of
the column. Tab reaches the +; the arrow keys pass over it. The Chats
lists have none.

**A place has three folds** (`Fold`, `nextFold`): open, with everything;
running only, with the heading, what is at work and one **Show N more**
row that opens it; and closed, with the heading alone, which then also
says how many threads are unread under it ("1 unread"), before the
working unit: the word stays, so no bare number sits between the place's
count and the working number. A press on the heading steps
through them, and its menu names the three. With nothing at work the
middle fold shows what the closed one does, so a press there opens the
place. A place folded to running only still shows the thread he has open.
Thread actions sets every place at once: **Show running only**, **Open
all**, **Close all**. A place he never folded is open in a tab of up to
five places and running only in a tab of more (`defaultFold`), counted
by the tab's places, so activity never flips it.

The folds and the order are his choices for the workspace. They are saved
in the workspace layout record, on the tab's row: `places` is the order
and `folds` the fold of each place, each with one stamp, newest wins
(src/shared/workspaceLayout.ts, `setSide` and `side` in features/layout).
They reach his other computers with the tab order. A computer on an
older build drops the two fields from what it reads and keeps working,
and a record without them changes neither. The two fields are read
leniently: a place this build cannot name (a kind of key a newer build
added), a fold it does not know or a place listed twice is dropped alone,
and never refuses the row's other choices. A follower or read-only
window keeps its choices until it closes. A place whose key no other
computer knows yet keeps its own fold in the window, and the folds of
the other places are saved all the same; an order that names such a
place waits in the window whole. All of a tab's folds share one stamp:
folding one place on one computer and another on a second before they
sync keeps the later change alone.

A root runs under the project of its own workspace, else under the job.
A master's threads stay under the master. A Work chat that starts a
thread is a master from that start, as a code chat is, so it leads with
the threads it started under it and none of them stays at the top of the
tab (master-threads.md "A Work chat's earlier starts"). A chat he pins
with Make master thread takes in the threads it started the same way. A
thread brought in this way keeps its unread mark until he reads it or it
runs again, and the master reads unread while it holds one
(read-and-unread.md). A project with nothing to show takes no room.

### A workspace read by project

A workspace groups its threads into projects, with or without a repo
([work-projects.md](work-projects.md) "Workspace projects on the job
home"). The window keeps each job's saved list (`work.projects.list`,
features/projects/store.ts): read when a tab's column mounts, when its
home's link opens, when the window comes forward and after his own Apply, and kept in the window's storage so the
column draws from its first frame. The host sends no push for it. A
computer that has never read a job's list holds the column in its bones
while the first read is on its way and the home is in reach (`reading`
from `useProjects`), so it never draws by repo and then by project.

**Until he has applied a list the column is as above, by repo.** A list
is applied once it holds a project that is not `earlier` (`applied`,
features/projects/filing.ts). From then on the tab reads: Needs you, then
the workspace's own section, **No project**, then one section per
project in the list's order (`scope` with a `Filing`; `column.ts` is
unchanged, the same folds, order rules and cards). A thread is of the
project its row is a member of (`projectOfRow`, by link id or LifeOS id
from any computer, by row id on the home alone); a thread with no row,
and one whose project was left as `earlier`, sits under No project.

- **A heading** is the project's name, led by its home repo's image
  (`homeRepo`); a project with no repo has none, and then every heading
  keeps the image's slot so the names start on one edge. In a tab with no
  repo at all there is no slot. No project has no image.
- **A row names only what its heading does not**: the repo it runs in
  when that is not its project's home, with that repo's mark; under a
  workspace-level master, the project a batch thread is of, with that
  project's home repo's image; a LifeOS project whose name is not the
  heading's. In Needs you a row names its project.
- **A master leads its project's section.** One started at the workspace
  leads No project, and its thread in a project carries that project's
  name on its row.
- **A live project with no threads at all** keeps its heading, its name
  alone, shut: he applied it, so it stays in sight, and a press on it
  starts its first thread there (`beginInProject`). One whose threads
  are all finished is at rest, as a repo is: hidden, its count with Show
  finished threads. No project with no threads takes no room.
- **Paused and backlog projects** are one line under the live ones
  ("3 paused"); a press lists them, another puts them back. **Done and
  archived** ones have a line of their own after it ("1 finished"),
  shown with **Show finished threads**, so a finished project never
  reads as paused or live. These are two gates: Show finished threads
  lets the finished line be drawn at all, and the line's own press lists
  the finished projects under it. Each line stands before the projects it
  lists.
  Either kind stands with the live ones while a thread of it works, is
  unread or is the one he has open (`bandOf`). The host's list says
  active, done, archived and earlier today, so the paused line shows only
  once a list carries those states.
- **A tab of six or more live sections** opens each on what runs alone
  (`defaultFold`), counted by the live sections it draws with threads, No
  project among them. A tab by repo counts its places, as before.
- **A project heading's menu** holds New thread, its fold, Move up and
  Move down. Under a title filter it holds New thread and Project
  settings… alone. A project is renamed, merged and archived in Review
  projects.

A project section's fold and place are kept in this window's storage
(features/projects/side.ts), not in the workspace layout record: that
record names a place by a workspace key, and a project's id is not one.
They do not reach his other computers yet: the joining pass makes the
synced layout record name a project section.

**Review projects has no door until he has applied a list**
(`reviewsProjects`): its sheet lists the rows under each repo, the level
[a repo no longer has](#a-repo-is-one-project). None of his jobs has one.

**Review projects** (features/projects/: `Review`, `ReviewProjects`,
`ReviewSheet`, `ReviewDialogs`, `reviewRules.ts`) opens from the workspace
tab's menu (**Review projects…**, `reviewsProjects` in
workspaceMenu/actions.ts) and from Pages, where **Review projects**
stands after the job's Projects page, so "projects" in the field finds
both. It shows where the window may read the list (`work.projects.propose`
needs approve) and is held with its reason while the home is out of
reach. The sheet is one staged review, before and after the first Apply
alike: it holds his edits, previews the result with
`work.projects.propose` after each one, and writes once, at **Apply**
(`work.projects.apply` with the preview's revision, his press alone). A
list changed under it previews again and keeps his edits; **Undo**
names the edit it takes back ("Undo merge"). Each project row says its
name, home repo and branch and where it came from, with its thread count
in one column under a quiet **Threads** label, and under the count
"New in LifeOS" where Apply makes its LifeOS project, or its state. Rename,
Merge into, Move out, Home repo and Archive open from the row's menu,
each in a dialog over a dimmed sheet. Moving out a member that came from
a merge is a choice of its own: it restores the project it came from,
and the other members wait. A project still being made has **Check
again** and **Stop making it…**. The rows left out stand under
**Earlier** with why. When LifeOS does not answer, Apply waits with one
line and Retry; a failed first read offers Close alone. A window that may
not apply reads the list and has no edits.

**A master's fold** lists only its threads that are still out: at work,
queued, paused or held, with an unread one and the one he has open
(`batchRows`). Everything over, done, idle, failed or stopped, folds
under one **Finished** row at the top of the list, with its count. It is
closed until he opens it and closed again in a new window; open, it shows
40 threads a page. A failed thread that needs him is in Needs you, so
Finished holds none he must act on. A sub-master follows the same rule in
its own fold. **A master with nothing at work and nothing owed has no
fold**: its row says what it ended on, and its board holds its threads.
One that holds the open thread keeps its fold, so the open row has a
place.

The 40 row page counts every row of a place but its masters at work:
the threads at work, then the masters at rest, then the threads at rest.
A master at work is always shown. A tab that keeps every master it ever
had lists forty rows and Show more threads. A title search
lists its hits flat under each place's heading, with no group and no
fold but the heading's own. In Chats and Chats across jobs the two lists keep
their order by last update and their one heading each; a folded master
there still carries the Needs you mark of a thread under it, since those
lists have no group.

No row names a code project: the tab and the heading say it. A row names
a place only when it runs in another repo than its section's, as a
master's thread in another repo does: it keeps that repo's mark and name.
A Work thread filed under a LifeOS project names it (`lifeosProject` on
the row, activity.ts); a thread in another repo names the repo first.

Each project has one mark and no colour of its own (`ProjectMark`,
`features/layout/ProjectMark.tsx`): the logo he set, else the mascot he
picked, else the repo's own image, else its host's mark (GitHub or
GitLab), else the folder the Pages row drew before marks. Nothing sits
behind it: no tile, ring, fill or tint, and no inline style (a test
holds that). A mascot is drawn in the text colour around it, the job's
too; the workspace's colour stays on its tab in the top row. The box is
20px at a heading and 18px in a row or menu, with the glyph at 16px and
14px inside, so a name beside it never moves. Releases 536 and 537 gave
each project a colour tile; a colour they stored stays in the layout
record's `color` field of the project's entry (`code:<linkId>`), is
parsed, merged and synced as before so older computers keep theirs, and
this window neither reads nor writes it. `projectAppearance`
(appearance.ts) is the one resolver, and Customize opens on what it
answers; for a project the dialog has no Colour row
(`CustomizeGroupDialog`'s `showColor`), and the tab's own Customize
keeps it. The image comes from the cache the classic rail fills
(`workspaceStore.icon`): `projectIcon` takes the first copy that holds
one and asks one copy at a time, only on computers in reach, so a
computer without the checkout shows what another knows. An image that
fails to load leaves the host's mark or the folder, never a mascot he
did not pick (`WorkspaceGlyphView`'s `fallback`). A glyph he picked for
a repo replaces its image, and a repo's Customize offers the image back:
**Use the repo's image**, first among the mascots, saves an empty mascot
(the dialog's `plainSymbol`). The mark shows only where the
project's name is written: the side column's project heading, a row
under another project's heading beside its project word, Pages' Code
rows, and Overview's place line where it
names a repo, in panels, briefs and rows (overview/Place.tsx). He chooses in three places, all opening the tab's own
Customize dialog (`customizeIntent`, workspaceMenu/actions.ts): the
heading's menu (right-click, the menu key or Shift+F10, `projectMenu`),
the mark itself in Pages' Code rows, and Customize… under the repo's
name in the tab's menu. A project this computer may change
nothing about opens no menu and offers no button.

The arrow keys run through the column in the order it reads: the Needs
you rows, then each place's rows, from a section's last row to the next
section's first, over a folded one (`useRowKeys`, in every tab). In an
open master they pass its count, the Finished row, then its threads.

A thread whose sends wait in the Outbox reads Needs you, master or not
(`withHeldSends`, `features/activity/heldSends.ts`; `needsHim` picks the
items). A send an agent wrote counts for every thread above it, as the
host's head lists it (`rootOf`, work/threads/record.ts), so the row he
opens is the row that says it. A writer with no row, an archived agent,
is counted on the nearest thread above it that has one and on that
thread's parents, by the store's parent links (`Lineage`, the chain the
open thread's line reads), so the row and the line count the same
items; a clear of such a send is still written on the writer's own
record. A writer with no listed thread above it is counted on no row:
its item waits in the Outbox alone. A job's send is held at the job's
home while its thread may run on another computer: the row follows the
writer there (in the item's job, or when one thread alone has that
session id), and the open thread's line counts its tree's sends whatever
Outbox holds them (`writtenUnder`, lib/threads/agents.ts), so no row
says a need its thread stays silent on. The row says what waits after the
mark, in the host's words (`sendWords`, src/shared/work/threadRecord.ts:
"2 mails to send", "3 items to approve", "Couldn't send" once one
failed), carried as `heldNeed`; the last task falls to the row's second
line. A held send keeps the amber Needs you on the row, where DESIGN.md
says held is not Needs you: he must act on it and no other surface
raises it. The need ends when the last item is sent, discarded,
scheduled or dismissed.

A thread whose agent waits on him reads Needs you too (`asks`,
`features/activity/activity.ts`), and its row says what for: `askNeed`,
from `askWords` (lib/threads/askNeed.ts: "An agent has a question", "An
agent needs approval", "An agent is waiting", "2 agents are waiting").
The agents are counted by parent alone: a master's batch is its board's
to state. A thread that itself waits says its own need, and the agents'
words come before a held send's, one row saying one thing.

Overview's panel, tile and Peek say the same words as the row's detail
(`features/overview/facts.ts`), in place of a count of Outbox items;
in the side column's Needs you group the row draws the amber mark and the
words, with no "Needs you" before them: the heading says it. The open thread names
the need once above the composer, at rest and while a turn runs
(`NeedLine`, docs/DESIGN.md "The slot above the composer"), so a Needs
you row of a plain thread leads to the thing it needs. In One Docket
the line says the state as the row does, with one act and Clear:

| The thread's need | The line | The act |
| --- | --- | --- |
| Sends held in the Outbox, its agents' too | Needs you, "2 mails to send" | Open: the item's own sheet |
| A send that failed | "Couldn't send" in red | Open: that item |
| An agent's question or approval | Needs you, "An agent has a question" | Open: that agent |
| Its own question or approval | Needs you, "It asked you a question", "It needs your approval" | Show: its card in the transcript |
| Its own failed turn | Failed, the reason | Show: the failure's card |
| Stopped | the strip's own Stopped row | Resume |

The thread's own need on the line and on its row is one rule read
twice: `ownNeedOf` (`features/activity/activity.ts`) is the board's
group rule over the record, `projectActivity` reads it with the batch's
facts and `lineNeedOf` reads it for the open thread through
`needLinePort`. A limit stop the host clears by itself is no need on
either. The line reads the record alone, so three needs are the row's
only: a thread that blocks its batch, a prototype showing looks, and a
failure whose branch has landed (quiet on the row, still said on the
line). `activity.test.ts` holds the two readers to one answer per kind.

The words of its own question come from the open card in its
transcript (`hasPendingQuestion`, `pendingApprovalIndex`), since the
host's record of a wait often names neither; with no card read yet the
line says "It waits on you". While the line names a failed or stopped
thread's reason, the title bar draws no step (`useOwnNeed` in
`chrome/ThreadHeader.tsx`): the layout's step falls back to that same
reason, so it would stand twice. After a Clear the bar says it again.

A thread whose host holds no messages (a start that failed before its
brief landed) draws the same line above its composer when it has a need
of its own (`SessionPane`'s no-rows pane). Its failed line has no Show,
there being no card to go to, and the pane's own line then says "No
messages yet" so the reason stands once. The old app draws no line
there, as before.

Not done: a master's board counts no waiting send. Its needs are the
host's (`needsOf`, src/shared/mastersRules.ts), read by the board, the
Masters page, the menu bar and the phone, so a count in the window alone
would make them disagree; the host's brief would have to read the Outbox
by each thread's tree. Also open: a held draft never ages, an item
whose writer is archived with no listed thread above it is found in the
Outbox alone, and Open shows one item at a time where the Outbox is the
better door for several.

A master's card counts the pass now on, not the batch's whole history
(`batchPass` in scope.ts, over `passOf` in src/shared/batchPass.ts;
master-threads.md "A pass"). A master at work is three lines: its name,
one status line, and its progress line, which is its fold's button. The
line holds four things: the bar across, and under it the threads of the
pass ("1/5 threads", `passCount`), the percent and one about-time. It
has no timer. The bar is drawn only with a percent: an empty one would
read as nought. A batch with no finish, because a thread of it has no
estimate, says **No finish yet** where the time would be, with which
thread and why in that phrase's tip and on the board, never as a line of
the row and never as what a waiting master needs: beside its amber mark
the card says its agents' question, the first item the master raised
(`ActivityRow.raisedNeed`) or its held send, else its newest step.
Overview's block says a raised item first. Between passes the line says the whole count ("21 threads") and
the time, with no percent and no bar: there is no pass for a percent to
be of. The batch's whole count is otherwise not on the line: it is the
done master's summary and the Finished row's number. **The bar's fill is the percent the card
prints**, one number from one selector (`estimatedPercent`,
features/activity/progress.tsx, which Overview reads too): the host's
estimate of the work behind the batch over the work expected, each
thread by its own expected work, for the pass now on (eta/host.ts
`batchProgress`), never the count of threads done. With no estimate
there is no bar and no percent.

A thread at work is three lines too: its name, one status line, and one
progress line with the bar across and under it the working mark, its
checklist as "7/9 tasks" where it has one, the percent and one
about-time. The status line is one thing: what holds the thread (a
limit, a stall), else its newest step, else where its job stands; the
others are in the line's tip. The time is one instant: a weak forecast's
range is in its tip, never on the line. Where there is no checklist the
time spent leads the line; a thread with neither says its finish beside
the working mark, so the line reads as one fact. The checklist is
words and the bar is the percent's, so the two never read as one
measure. At rest a master says the whole count alone
("57 threads") and draws no bar. Overview's master block says the same
progress line, word for word (`Batch.tsx`). The host's percent and "Waiting on 3 of 5 threads" follow the
same rule, so the status line, the board, the Masters page, the menu bar and
the phone agree: the phone's Live Activity counts the pass too
(`batchTally`, batch.ts), and the whole batch when no pass is on. This
"pass" is a batch's; the board's **New pass** (`NewPassDialog`) is a
thread's new turn.

What the pass cannot yet tell (master-threads.md "A pass" has each in
full): a thread's rest time is its `updatedAt`, so a rename, a pin or a
model change tonight counts yesterday's thread in tonight's pass as
done; a finished thread woken in a later pass brings all its recorded
work into the percent; and a batch that last rested before `doneAt`
existed may jump once at its first pass.

A row tells a thread at work from one at rest by its shape and its
place. A thread at work leads its place and carries the working mark
before its live time. It, and one that wants him or is held (an unread
result, queued, paused, stopped, failed), keeps the card: the title, the
model's mark alone (the column is too narrow for its name, which the tip
gives; the phone's full-width list shows it), the step lines, its clock
or its counts. A dormant row is one line of 28px: the mark, the name in
the muted ink and regular weight, and at the right edge the place it
names, then the time, then the computer where the list spans several.
The name gives way first, down to 96px, then the place; the time never
does. `dormant(item)` in sidebar/scope.ts is the one rule:
`finished(item)`, no action pending, and no section but Review later.
The card draws it from `data-dormant` (sidebar.css). A dormant row drops
the model, the step lines and the clock; it keeps a second muted line
only for a checklist it rested short of.

A master that is over is dormant too, with no fold and no chevron. For
48 hours after it rested it says the status it ended on under its name,
with how many threads it ran at the right ("65 threads"). After that, or
with no status, it is one line: the name, the count, and the day alone
(`dayShort`), since the line has no room for the hour too. A master that
is unread or needs him is not over for this: it keeps its card and its
fold. The landed count is not on the row: the window's row does not hold
it, and the board says it.

A dormant row's glyph, the type's or a master's star, takes its name's
muted ink, so the tints left are the rows that run or ask something.
The open row keeps its name in the full ink and its glyph's own. A dormant row and a card
stand 8px further apart where they meet, whichever comes first. Nothing
here animates. A bar is work under way: a thread that rested short of
its list says "8 of 9 tasks" with no bar.

A running row's time moves each second in a leaf of its own
(`Elapsed`, features/activity/Elapsed.tsx): the row carries
`activeSince`, the leaf reads the shared second hand while its text can
be seen and the half-minute hand while it is scrolled out of view or
its pane is parked, and the row itself does not render
(renderer-over-time.md). In a hidden window it reads no hand at all
(`useStillClock`, lib/turnClock.ts): the text is true at each render
and costs no tick.
The side column's card and Overview's panels and tiles use the same
leaf, and each mounts it only for a row that has a time (`clocked`), so
the leaf's span is there to be watched from its first render.

Workspace lists use `visibleByDefault` in
`features/activity/membership.ts`. Overview lists only what is at work
and what needs him. Keep working, queued and waiting threads,
open questions and approvals, unseen failures, every master and the open
thread. Keep a result outside a batch until the reader opens it or marks it
read. Read results leave the list once the reader moves on. Badges, unread
counts and the separate Chats and Chats across jobs lists use the full set.

A master whose own turn is over (watching, or idle) reads Running while
any thread of its batch, at any depth, is starting, running, watching or
queued, or rests over its own landing or live subagents (`masterRunning`,
`batchThreadStatus`, src/shared/mastersRules.ts). `projectActivity`
writes that onto the row's `status`, so its word and mark, the tab's
running count, the side column, Overview's Running view, its master
block, panel and Peek all follow; All chats reads the same brief
(`useMastersAtWork`, footer/details.ts). Needs you still comes first. A
paused, failed or stopped child lifts nothing: the row says Watching.

The side column hides finished threads until he asks: **Show finished
threads** in Thread actions is the one switch, ticked while they show,
with how many it hides. A list with nothing but finished threads draws
one row, **Show 12 finished**, as the way to them. Each list remembers
the choice by workspace and window slot in `features/activity/reveal.ts`. Search includes hidden titles and batch
children without changing that choice.

Show a computer glyph only if
the list spans computers. A fold or filter does not change that choice.
When one computer holds every thread and goes offline, the list uses
`awaySentence` once. A finished row that names a place shares one line for it and the time.
Only a batch keeps its count when all tasks finish.

**All chats** starts in the current workspace. The other filters search
across workspaces. The field stays put as results change. Below 420px
one picker replaces the filter buttons. Resting chats show the update
time. The strip caps titles only when the whole set will not fit.
[Chats outside workspaces](chats-outside-workspaces.md) explains the
two chat homes and new drafts.

### Clearing a Needs you

He can put a Needs you away without doing what it asks. **Clear Needs
you** stands where the amber mark stands, in sight at rest and never on
a hover alone: a small cross at the top right of a row in the side
column; a seat in a panel’s and a brief’s head; in words on each Needs
you row of Overview; first in the row’s menu; in words in Peek’s head,
where a cross means Close; and the word Clear on the line above the
composer, before the line’s act (in a running turn’s row, after the need
and before Stop), which for the thread on screen is the top of its pane
(“A thread’s need at the top” below). One seat shows on hover or focus: the cross on a
thread’s row inside an Overview master block, where it lies over the
row’s end. The line’s Clear puts away what the
line names and no more: the sends it counts, the agents that ask, the
thread’s own question, failure or stop. A stopped thread has one Clear
beside Resume. The cross’s tooltip and name say what a press clears, so
it reads as neither Close nor Archive: “Clear Needs you”, counted where
the mark stands for more than one need (“on 3 threads”, “on 1 of 3
threads” where this window reaches only some, “on 2 items” for what a
master raised, “on 1 thread and 2 items” for both; `clearWords`). Where a press would
clear nothing, the control is still
drawn and is off, and its tooltip says why (`clearBlock`): “This window
does not reach that thread’s computer”, “Clear it from a computer that
manages the box”, the link’s own words while a computer is away, or,
where the mark stands for a need Clear does not put away
(`NeedTarget.kept`), where to look: “Open it to see what failed”, “Answer its
sign-in card”, “Answer its server card” (an act on a server, whose card
stands in the row: servers.md section 7). A mark with no cause the window knows says “Nothing here
to clear”;
the menu’s row is disabled with the same words. Off, it is
`aria-disabled` and not `disabled`: Tab still stops on it, the tooltip
opens on focus, and the reason is its description, so he can read it
without a pointer; a press on it clears nothing, does not open the row,
and says the reason in a toast, since the press closes the tooltip. No
press of Clear is silent: a refused one says what stayed and the host’s
words. It follows the links, each computer’s state and the session
store, so it turns on when a thread’s computer becomes known. In the side column that is
every row with the mark: a master among its place’s masters, in Chats a
folded master for the threads it hides, and a row of a tab of one place, which
has no heading. It hides the need and performs nothing: a held mail stays in
the Outbox, a question stays answerable in the thread, nothing is sent,
approved, retried or stopped. The toast “Needs you cleared” has Undo, but
for an item a master raised (below).
Where this window could clear only part of a mark, the toast says what
stayed and where (“Needs you cleared, but 1 on the box stays”,
`clearedWords`); where the mark also holds a need Clear does not put away,
it says “Needs you cleared, but 1 stays” over where to look.

The record is the host’s, like the read mark, so it holds on every
computer, after a reload and after a restart: `SessionMeta.clearedNeed`
is `{ at, own?, sends? }` in `sessions.need_cleared`. `own` is the
status the thread had when he cleared its own need. The host drops it
when the status moves (`clearedAfterMove`), so the next need shows.
A second question or approval card raised while the first is still open
leaves the status at `waiting`, so the host drops `own` there as well:
every such row passes `append` in `src/main/server/sessions.ts`, which
calls the store’s `needCardRaised`. `sends` lists the held Outbox items
he cleared; a new send has a new id and shows. A need that comes from another thread is cleared on that
thread: an agent’s question on the asking child, a held send on the
thread that wrote it. The rule is `needCleared` in
`src/shared/needEnds.ts`; `needsOf` in `src/shared/mastersRules.ts`
takes it as an optional argument, which Classic does not pass.

Only he may write it. `session.clearNeed` needs the `approve`
capability, and `needClearRefusal` (`src/main/server/needClear.ts`)
takes it from his window alone: a client key that holds approve, or the
local socket of a host with his desktop once that socket has said the
window’s secret. No thread, tool, bridge or Away path reaches it; a local socket that said nothing is refused at the
door before this rule is asked (remote-access.md "The local socket: only his window presses"). Undo
is the same call with `undo: true`.

The window’s secret is what tells his window from a thread’s shell,
which can open the same local socket. The main process makes 32 random
bytes at each boot (`src/main/windowSecret.ts`). The window asks for
them over the boot channel `window-secret`, which answers a window’s own
page and no webview or subframe, and only while that page is the app’s
own: the built renderer at `tempcode-app://renderer`, or in a dev build
the dev renderer it names (`windowSecretFor`). The secret is in no
environment variable, file, log, launch snapshot or URL, so a child
process cannot read it. After the host’s hello the window sends it once
as the text frame `#window <secret>` (`src/shared/windowProof.ts`), only
to `ws://127.0.0.1:<port>`, and again on each new socket. The host
compares it in constant time and marks that one socket’s principal
`ownWindow` (`markOwnWindow`). A socket that named a thread the host
knows is the thread’s and is never marked. One that named a thread the
host does not know is a bare socket, refused like any other until it
says the secret. A wrong secret marks nothing and the socket serves
every other call as before. A headless host has no secret and
marks no one; the box takes a clear from a paired key.

Old and new code mix safely, as a code-only update can pair an old
preload with new `out/` or the reverse. An old preload has no
`getWindowSecret`, an old main has no handler, and an old host drops
the frame it does not know: in each case the window connects as before
and its presses are refused, as a bare socket's are (remote-access.md).

This guards one call. Every other local call still trusts the local
socket as it did, the Outbox’s `mustBePerson` among them; asking the
same mark there is a follow-up.

Whoever holds a window’s debug port drives the window, and so presses
as him. A dev build opens the port it is given. A packaged app opens
one only as an isolated instance, with `TEMP_CODE_USER_DATA` set
(`debugPort`, `src/main/harness.ts`), so the installed app on his data
opens none from `TEMP_CODE_DEBUG_PORT` alone. The guard holds for the
boot it runs in. A thread that changes the app or the way it starts
before a restart is outside it: its files, both variables in its
environment, or Chromium’s own `--remote-debugging-port` switch. So is
one that reads the secret off the wire or out of memory: a capture of
loopback traffic shows the frame (on macOS that needs access to bpf),
and a crash dump of this boot holds it.

A cleared thread reads its true state without the mark (`needMark`,
`features/needMark.ts`): a thread waiting on a question or approval
reads **Waiting** in muted ink and leaves Overview's Needs you, a
failed one Failed, a stopped one Stopped. The tab’s count, the
side column and Overview’s counts drop with it. A master’s own failed
turn is its thread’s need: the same record clears it, here and in the
brief (`ClearedOfMaster.failure`, `needsOf`), until the status moves. A
master’s failed step is no need Clear puts away: it ends when the step
passes or its batch does, or by the seen mark that Classic’s Masters page
and the menu bar write. One Docket writes none yet.

**An item a master raised** (`needs_you`) is cleared by the same control:
`NeedTarget.items` holds its id and when it was raised, and the press sends
`batch.clearNeed { masterId, id }` to the master’s own computer, which
drops it from the batch for every window (`operate`; a master that
carries a job is no different). The item leaves this window at the press,
from every row, count and the master’s board (`features/raised.ts`,
`ClearedOfMaster.item`; the board’s Dismiss goes the same way through
`needLinePort.adds.raised`), and comes back with the host’s words if it is
refused. Overview and the side column name the item, and the
tip, the menu’s row and the control’s name count what a press takes, since
an item does not come back. The same thing raised again shows. The host keeps no copy to
bring back: a press of items alone has no Undo, and beside a thread’s own
need Undo brings back the thread’s alone, as the toast says. A
master’s X in a tab’s side column stands for its own needs, the items it
raised and the questions its batch waits on, and never for a batch thread
that failed or stopped: that thread’s row has its own. In Chats, where no
row is lifted out, a folded master’s X stands for all that it hides.

One limit. Classic receives the record and does not read it yet. The
phone's board and its Masters page read it and write it
(`Rendering/NeedCleared.swift`, `EnvironmentClient.clearNeeds`).

### A thread’s need at the top

The open thread’s own need is said first, at the top of its pane, in the
alert slot above the panes (`chrome/ThreadBanners.tsx`): its question or
approval with Show, its failure with its reason and Show, its waiting
sends with their one press, an agent’s ask with Open, each with its
Clear, in the words the line above the composer would use. A stop is
its own row there, Stopped with its reason and a Clear; Resume stays
with the composer, as do Stop and Continue in a turn’s row. A stop with
waiting sends is two rows, each with its Clear.

The need is said once. While the top draws a thread (`needTop.hold`,
`useNeedAtTop` in `lib/threads/needLinePort.ts`) that thread’s composer
line says none of it, and its strip keeps only the turn’s time and its
buttons. The thread on screen is the focused pane’s, or the subagent or
footer seat shown in it; in a split the other panes keep their line
above the composer. One rule makes both (`useThreadNeed`,
`surfaces/threads/threadNeed.tsx`), so the words cannot part. Show from
the top finds the card in the pane on screen that draws the thread
(`data-session-drop`; `goToCard.ts` takes the pane itself). A Work
thread whose head rows say its sends draws no sends row at the top. A
cleared stop leaves the top and reads Stopped in muted ink in the
strip again. A screen reader hears a stop once: the strip’s live word
says nothing while the top says it, and its Resume reads “Resume” and
the thread’s title.

The bars after it name other threads’ needs, so they never read as this
one’s: one title, two (“Ship and Docs”), or two and a count (“Ship, Docs
and 3 more”). `namedThreads` keeps the titles and the count apart, and
`namedWords` joins them: each title in full ink, cut on its own, the
joins and the count muted and never cut. Where the bar is under 32rem
the second title goes into the count (“Ship and 1 more”); both forms are
drawn and the bar’s own width picks one. Classic draws no top and keeps
“2 threads”. The slot is bound by `bindNeedLine` (`features/clearNeed.tsx`,
`Top: NeedTop` from `features/needTop.tsx`).

## The master page

His pick of 2026-12-19 (look B, "Sister beside"). `MasterView` reads
`lib/threads/masterFacesPort.ts`; One Docket fills it at load
(`bindMasterPage`, oneDocket/features/master/faces.tsx). Empty, in Classic,
the page is the board beside the master's chat, as before, and nothing of
this section is drawn or read.

- **The work log** is the board's Updates section, read from `batch.log`
  (docs/agents/master-threads.md) and headed Work log: the
  master's updates, his messages and the log's own lines, newest first,
  under Needs you and over Working. What the master said to him is its
  sentence on the updates' edge, in their ink (medium while newer than his
  last look, muted after), three lines at most; only words that run past
  them, or that the host cut, make the row a press that opens them whole,
  named by its time and words, with the rest of cut words one press further
  in the transcript. While `batch.log` answers `filling` the board reads its
  head again every 800 ms (`FILL_AGAIN_MS`) until it stops. Where the
  pages held stop short of his seen mark and hold no update new to him (a
  long master), the log is laid out as at rest, the newest few in view and
  Load older updates at its foot (`gapAtRest`), never as a rule over one
  fold. Classic keeps its split. A stretch of the master's seen words folds
  under its newest, and the head's live line says what the master does between posts
  (master-threads.md, the board's head and Updates). A card that
  waited on him, a page, a need and a run plan are one line each on the
  thread lines' grid, the word in the name's column ("Asked you", "Made a
  page", "Raised", "Cleared", "Run plan"), all history in muted ink: what
  still waits on him stands in Needs you, never twice in the warning tone.
  A card opens the transcript at the card; a page opens over the window.
- **Hide work log**, the last press in the section's own heading, hides that
  section for every master at once ("Hide" where the pane is narrow). Hidden,
  one quiet line stands where the heading stood, **Show work log**, and
  brings it back; the focus goes from each press to the other. The header
  has no control for it (AccountRows.tsx `hidden`, `onHide`, `onShow`).
  Hidden, the section is not mounted and `batch.log` is not read
  (`useTimeline` goes idle). His looks still count (`useFeedSeen`):
  the board's new marks and the head's ink take their seen mark from them,
  so a line the master said while the log was hidden reads as seen once he
  has looked at the board. The choice is the appearance record's
  `workLog` (lib/threads/workLog.ts, docs/agents/appearance.md "On every
  computer"): it survives a restart and follows him to his other computers,
  default shown. It is not a Settings row, since that would be a second
  control for one choice. The ⋯ menu's Hide updates is Classic's alone.
- **The master's field docks under the board column**, log shown or hidden,
  its empty field saying who hears: "Tell the master what to do" (ChatOpts
  `hearer`). It is one element in every form of the page (SplitShell
  `foot`), so his draft and the caret stay as the page changes form.
- **One pane beside a file.** While a canvas item stands on screen beside
  the page, whoever opened it, the page is one pane at any width. One row of
  tabs heads it: Transcript, Board, Sister, Resources. The header has no
  fold control then. The first file brings Transcript forward. The tab he
  picks after that stands through more files, their tabs, pushes and a trip
  into a thread, until the last file closes. The two panes then come back
  with the face and fold he left. His pick beside a file is held apart from
  that record, in memory (faceMemory.ts `useBesidePick`). The field stands
  under Transcript and Board; Sister and Resources cover it, and a passage
  put in his draft from the file (Ask) brings Transcript back. If he types
  to the sister as a file opens, he stays with her. A sheet's editor takes
  the focus as it loads; the page puts the caret back where he was typing
  (keepCaret.ts). Her unsent words and
  waiting question are kept per master (sister/living.ts `keepField`).
- **What counts as beside** is what he sees (lib/threads/itemBeside.ts). The
  canvas seat says it (work/canvas/CanvasSeat.tsx): an open item, or a file
  still opening. A file's own tab says it for the thread docked beside it.
  An item the thread lies over, in a pane under 680px, does not count, nor
  do items of a thread with no seat. A page in the browser pane and the
  right panel do not count.
- **The narrow page is the same one pane** (under 680px, `NARROW_FOLD`), with
  the same row and the field under Transcript. With no file beside it, it
  opens on the face he left and what he picks is kept.
- **The pane beside** (MasterPage.tsx, on SplitShell) holds the faces,
  **Transcript** first (his words of 2026-12-21: "transcript tab should be
  first"), built in: the master's own live transcript, to watch what it
  does and thinks without asking it (his words of 2026-12-20). After it
  come those bound (OneApp.tsx binds the sister, then Resources, with
  `bindSideFace`: a `Body`, a `Mark` for its tab's glyph slot, told whether the
  face is in `front`, and an `Unseen` for the fold). Transcript is mounted only
  while it is the face in front of an open pane, never with the field (that
  is the page's own foot; a host that gives the chat whole, without slots,
  leaves the field in it), and a jump from a log line or a card brings it
  forward at its row (`toTranscript`), as does a place in it asked for elsewhere
  (`pendingTranscriptJump`: a page opened in Resources, a search hit). A master with no board has no
  Transcript face: its chat is already the page. The faces sit under one
  segmented toggle; the pane folds from the header's toggle named for them
  ("Transcript, Sister and Resources"). Folded on a wide window no
  tab shows, so each bound face's `Unseen` (the sister's new answer, a new
  resource) is the kit's `UnreadMark` in that toggle's top corner, one dot
  however many faces hold something. The control stands for the tabs it
  folds: it also wears the Transcript's working mark, in its glyph's place,
  while the master's turn runs (`FoldGlyph`: the two glyphs swap through
  the kit's `SwapIcon`), and nothing while the
  master watches or rests, which the board's head says. Its name gains what
  is said there, joined once (`FoldSays`): ": working, a new answer, a new
  resource". Her working shows only on her tab; her answer raises the dot
  when it is done.
- **The three tabs are one control** (his words of 2026-12-21: "put a
  loading spinner on sister when it is working too and an unread badge on
  resources when there is a new one"). Every tab of the switcher leads with
  a glyph in a 14px slot, 6px before its name (`GlyphSlot`, MasterPage.tsx:
  a conversation, a question in a bubble, Resources' own; the board's
  columns on the one pane's row), and a tab's sign stands in that slot in the glyph's
  place: the status vocabulary's mark or the kit's `UnreadMark`, with
  hidden words in the tab's name. It is DESIGN.md's rule for a busy tab
  (state is drawn in the glyph slot, and the slot keeps its 14px). His
  words of 2026-12-21 made it so, after the first build put the sign in a
  box after the name: "The new spinning or watching icons ... take up the
  spacing between them and make them look really uneven and wrong". Now a
  sign takes no room of its own: no tab changes width, no name moves, the
  gap from one name to the next tab's glyph is 20px in every state, and
  the pill is the whole tab, its glyph and name centred in it. The
  sister's tab spins while she works on an answer (`sisterSign`,
  sister/mark.tsx, from `live` in living.ts), her face in front or not,
  and wears the dot for an answer unseen while another face is in front.
  The Resources tab wears the dot while the master holds a resource he
  has not seen (resources/mark.tsx). Seen has one rule: he had the
  Resources face before him, the pane open on it and the page shown, once
  the hosts had said what the master holds. The mark is the time the
  newest resource he saw was made, kept in the window's return record
  (`resources:<id>`, faceMemory.ts): it holds across a restart and stays
  on this computer. What goes to every computer is the host's own mark
  that he opened a resource (`MadeRow.seen`): one he opened anywhere
  raises no dot anywhere. A master this window never looked at starts
  seen, so nothing old raises a dot; a resource made while he looks is
  read into the list at once, over the pages he already loaded
  (`withHead`, useMade.ts), and is seen. The master's turn and her answer
  are two workers, so the Transcript tab and the Sister tab may both spin;
  each mark is its own tab's. No host pushes a new resource, so the tab
  asks the master's computers (`resources.made.list`, the newest five
  unpinned) when it mounts, when a thread of the batch starts or ends a
  turn, when he opens the face and when the page comes back in view,
  never on a timer: a resource made mid-turn raises the dot at the next
  of those. A state's mark that comes while the page stands grows in, and
  the glyph shrinks out, by the stylesheet alone (the slot's sign wrapper
  going from `:empty` to not); reduced motion fades them. A sign that
  goes leaves at once and the glyph is back at once. Nothing in a
  slot moves until the master's page has stood `BOARD_LIVE.openMs`
  (`useStood`): a sign read just after it opens, or the next master's
  signs when he switches, draw at once. The unread dot never moves.
- **The Transcript tab's sign** says, whichever face is in front, what
  the transcript's own foot says of the master's turn (TurnEnd.tsx): it
  works (the turn runs) or it watches (the turn ended behind a batch,
  subagents or background work). It draws `StatusMark`'s own glyph for the
  state (the spinner, the ring; docs/DESIGN.md "Status vocabulary"), and
  the tab's name says it in words ("Transcript: working"). Nothing at
  rest. This is the turn, not the row's rule: a master's row reads Running
  while its batch is at work (`masterRunning`, "A workspace read by
  project"), because a row stands for the whole batch; on its own page the board
  beside the tab says the batch, and the tab says only whether the
  master itself is writing or waiting (`transcriptSign`, faces.tsx; his
  words name both states). So a master at rest over a batch at work
  spins on its row and wears the ring here, as its transcript's foot
  does. Needs you, paused and failed draw no sign: the board's head and
  Needs you say those. Folded, the control wears this sign for working
  alone (`FoldGlyph`, above) and nothing for watching or rest: the board's
  head is in view and says those.
- **His send, with the transcript out of view** (his words of
  2026-12-21: "we need some sort of animation or visual effect to know it
  was sent and the transcript is now working"). The sign is working from
  his press: the window marks the master's open session busy the moment
  he sends, before its host answers (`signFromPress`, faces.tsx), and a
  send that fails takes it back, the failure in the transcript and in the
  field as before. While the Transcript face is not in front, the place
  the transcript lives (its tab; folded, the fold control) also washes
  once in the kit's press tone (`SendWash`: opacity alone, `--dur-slow`,
  held for its first half, none under reduced motion), and the working mark
  grows into the tab's glyph slot as any sign does. Nothing travels across
  the page: a send is frequent and
  comes from a key. Folded, the fold control takes the working mark at the
  press and keeps it until the turn ends. A message sent into a running
  turn washes the same way; the sign is already there.
- **The run plan** binds into the slot under the board's head
  (`bindRunPlan`, OneApp): one line, or open beneath it, by his one choice for
  every master (master-threads.md "The run plan card"). A master with no thread
  and no plan leaves the slot empty, with no gap.
- **One fact once**: the status line names a master only when its card is
  off screen (`lineMaster`), so it never repeats the page in front; the
  faces' bodies carry no heading of their tab's name.
- **The face he left** is kept per window in the return record under the
  master's workspace, `master:<id>` (faceMemory.ts): open or folded, and
  which face. A master with none opens on the board alone, and its pane,
  once he opens it, on Transcript, the first face; a face he left stays as
  he left it.

## Overview

Overview has two views and nothing else: **Running** and **Needs you**
(`features/overview/model.ts` `views`). It opens on Running at each
fresh visit. A return from a thread it opened keeps the view he left.
Each view's name carries one count. Needs you counts its rows. Running
counts threads at work, the tabs' own counts summed
(`threadsAtWork`, `sumByTab` over `workingByTab` in
`identity/index.ts`), never the blocks on the page: one master with six
threads at work reads "Running 6", its tab reads 6 and the status line
reads "Working 6". The three come from one helper. The page has no other filter, no view picker, no search, no time
range, no pager and no list of saved or finished threads. The table
below says where each of those lives now.

| Left Overview | Where it is |
| --- | --- |
| Unread threads and **Mark all read** | Each tab's badge and its thread list. Mark all read is in the tab's menu, in Thread actions at the head of Activity, and at the foot of Pages. |
| Finished threads | **Show N finished** in a tab's thread list. |
| Waiting and queued threads | The tab's thread list, and a master's board. |
| Saved results (Review later) | A thread's row in its tab lists each **Saved result**. Peek still saves one and lists a thread's saved results. |
| Search across threads | All chats (⌘⇧J, or Pages → All chats) and the app's search (Cmd+K). |
| Timeline, Inspector, Catch-up | Gone. A thread's time is on its row, its panel and its master's board. |
| The Overview button's counts | Gone. The tabs carry unread; the status line counts threads at work, the tabs' counts summed. |

### Running

Running lists what is at work, by workspace
(`running` in model.ts). A workspace is one quiet heading: its tab's
glyph and name. Workspaces keep the order he gave the tabs
(`workspaceLayout.order`); one he has not placed keeps the catalog's
order. Under a heading come the workspace's masters whose batch is at
work, newest made first, then its other threads at work in the order
their runs began. The order never follows a finish time or a status, so
nothing moves under a field he types in. A family is listed when
something in it works (`working` in `sidebar/scope.ts`, the side column's
own Running rule), whatever else it asks: a master that needs him while
its batch works is on both views.

**A master's block** (`Batch.tsx`) reads as its board at a glance. It
is one flat surface under a hairline, with no box inside it:

- Its title, then on the title's text edge its place where the tab
  holds more than one, and one status line in its own words
  (`StatusWords`, the board's part). The line is the side column's for
  the same master: what holds it, else its row's newest step. Where the
  row has no words of the master's own (a master at rest over a working
  batch, with no post since its turn began), the block says its newest
  status line as its host holds it (the brief's `line`, the board's head
  sentence), else its newest post from its live session, the source a
  panel reads (`statusLineOf`).
- One progress line and nothing else on it: the bar, the pass's count
  ("2/11 threads", `passCount` in `sidebar/scope.ts`), the percent and
  one about-time. It reads as the side column's card does for the same
  master, word for word: both take the percent from `estimatedPercent`
  through `passPercent` and the finish from `finishOf` and `FinishWords`
  (`features/activity/progress.tsx`, the one file; no second formula).
  The bar's fill and the percent are one number: the host's estimate for
  the pass now on, the percent the master's board prints
  (`percentOf(progress, asOf, now)` over the batch's `progress`, which
  weighs each thread by its expected work and leaves out threads done in
  an earlier pass: `batchProgress` in `eta/host.ts`, `passOf` in
  `src/shared/batchPass.ts`). It is never the share of threads done.
  With no percent there is no bar: an empty track reads as nought. A
  batch with no finish says **No finish yet** where the time goes, with
  which thread and why in its tip (`noFinishWords`). A computer out of
  reach or a stalled run says its one word there.
- Its threads at work as rows (`batchThreads`, the board's own
  `boardGroupOf`): the type glyph, the name on one line (cut at its end,
  whole in its tip), the step under it, the thread's own percent and
  time, and the repo it runs in with its mark where that is another than
  the master's. A thread that needs him comes first and says what it
  needs; Clear is on that row, the app's one control (`ClearNeed`,
  features/clearNeed.tsx), drawn off with why where this window may not
  clear. The rest hold the order their runs began
  in, never the order of their finish times, so no row moves when a
  finish does. The rows fit as many columns as hold 400px each: three at
  1440, two at 864. A thread he picked keeps its name alone on its row,
  since its panel right under the block says its step, percent and time.
  Threads that wait their turn and threads at rest are the board's
  alone.
- The master's own composer (`Bar.tsx` `MasterBar`), under the rows: the
  one its page has, so he can write to a master from Running. Its box
  starts on the title's text edge at every width and is the chat
  column's width at most (768px). It shows
  no transcript: the rows are the block's body. It is one of the four
  live fields. Past four it is one line, "Message …", that a press makes
  live.

A need is said once, on the thread that has it. The block's head says a
need only when it is the master's own row in Needs you: an item or a
failed step its board raised, its own question, or a thread this window
holds no row of. The words beside the mark are the board's for a raised
item, else the row's `askNeed` or `heldNeed`, the side column's words
for the same master; why the batch has no finish is the progress line's
alone (`needDetail` in facts.ts). Clear stands in the head beside that
need, drawn off with why where this window may not clear.

A press on the block opens the master. A press on a thread's row makes
that thread a live panel right under the block; a second press puts it
away. The panels stand in the order of their rows (`pickedOf`), whatever
order he picked them in. Space peeks, Enter opens.

**A thread at work with no master** is a panel (`Panel.tsx`): its title,
the place it names beyond its workspace and its model, its step, what
it runs, one progress line in the same place in every panel
(`Finish.tsx`: time spent, percent and bar from `EstimatedProgress`,
about when), the transcript's tail, and the thread's own composer. A master at work with no thread out is a panel
too, so he can read and answer it.

Four fields are live at once (`livePanels`, `LIVE_MAX`), panels and
masters' composers together: the fields he types in, then the threads
he picked, newest pick first, then each master's composer, then the
threads with no master in the page's order. The rest are briefs: the
same head and facts with no transcript. A press on a brief makes it
live, and the last live one that he is not typing in becomes a brief. A
field with focus or with words in it never gives up its slot (`held` in
Overview.tsx): a new pick takes another's, and with all four typed in
it waits as a brief. Live panels and briefs stand in separate grids, so a
row never mixes the two heights.

How it fits the window: live panels are one column below 840px of list
width, two from 840px, three across for three from 1260px, and two by
two for four. An odd one out takes the whole row. A panel is 460px to
620px tall, 52% of the page's height, so its tail keeps room to read. A wide panel keeps one column:
its step and progress stand on the transcript's own edges, 800px at
most. Briefs and a block's thread rows fill as many columns as fit
(296px and 400px each). At 390px everything is one column, and a
thread's row stacks: its name whole, its step, its time.

If the first snapshot takes more than five seconds, Overview shows
“Activity unavailable” until the feed responds. While it waits it draws
bones from three sample briefs. With nothing running it says “Nothing
running” and nothing else. A hidden Overview releases its interest in
the rows and its subscription to the master feed.

`Place.tsx` names whose a thread is. Under a workspace's heading the
line holds only what the heading cannot say: another repo of the tab
with its mark, a Work thread's LifeOS project, or its master's title
for a batch thread listed apart from its batch (`apart`, set by `alone`
in model.ts: a Needs you row and a picked panel). A thread with none
has no line. A code project's name is on no line. The peek's head and
its side list name the workspace too. The glyph is the tab’s:
`SpaceGlyph` reads the tab row from `SpaceLooks` (`workspaceRows`, as
the tab bar does) and the synced look from `workspaceLayout`.

### Live panels

A panel gives the reader all loaded blocks. If the first page leaves
room and the host has older rows, a live panel asks for one more page.
Short replies start at the top. Long threads stay pinned to the newest
words with a 28px fade at the top. Open the thread to read back.
Looking at a panel leaves focus and the read mark alone.

`features/overview/live.ts` shares four slots across visible panels and
Peek. Scrolling a panel out of view, hiding Overview or opening Peek
releases its hold. Work docks count toward the limit. Each surface
releases only its own hold. A panel waiting for a slot shows any text
already in memory without loading more, and has no composer.

`Tail.tsx` subscribes to one session. The transcript alone shows bones
while it loads. If the computer goes offline, its name and state appear
above any text already in view. The newest status post in the last 60
events replaces the activity row’s latest step. A panel makes no extra
request for status.

### The composer in a panel

A panel that holds a live slot ends in the thread's own composer
(`Composer.tsx` `PanelComposer`): the one its page has, from
`useThreadChat`, with the + menu for files, the model and access row,
steer and queue while a turn runs, and Stop. It is not a second
composer and not a one-line field. A brief, a panel waiting for a slot
and a thread this window has not loaded have none.

The composer holds the thread's one draft from `lib/composerDrafts.ts`
while the panel is live. `CoveredDraft` borrows first from the thread's
own composer when that one stays mounted under Overview, and hands the
edits back when the panel leaves. A panel that gives up its slot saves
its words under its own thread; the peek, the thread's page and the
panel when it returns open with them. A send goes through
`SessionActions.onSubmit` to the panel's thread alone, and moves no read
mark. While the thread's computer is out of reach the bar shows and
takes nothing.

Overview’s keys skip a text field, so typing peeks, opens and moves
nothing.

### Needs you

Needs you lists every thread that itself waits on him, across every
workspace, each once (`needing` in model.ts), under the same workspace
headings. A thread's own need is what a press of Clear writes for it:
its question, its failed or stopped turn, its agents' questions, its
held sends. A master is listed too for what its board raised (an item,
a failed step, its own question) and for a thread of its batch this
window holds no row of. A batch thread listed on its own row is not
said again by its master, and its row names its master.

A row (`Need.tsx`) has the side column's shape at every width: the
thread's name, and under it on the name's text edge its place and what
it needs in words (the row's own line, as its tab says it). The view is
named Needs you, so a plain ask keeps its amber mark and its words and
drops the mark's word; Failed, Stopped and the rest keep theirs. At the
row's end stand one act and Clear, both at rest. The act is **Answer**
for a question and **Open** otherwise, both opening the thread where
the question or the held item is; a paused or stopped thread gets
**Continue** or **Resume**, pressed on the row. Clear puts away that
thread's own need (see "Clearing a Needs you"). Where his window may
not clear it (no link to the thread's computer, or a key that may not),
Clear is drawn off with the reason in its tip, in the same place, so the
row never jumps. The reason is the computer's own words only while the
computer is out of reach; with it online the tip says this window may
not clear it. Below 560px of list width the act and Clear take a line
of their own. With nothing to list the view says “Nothing needs you”.

### Peek

Press Space on a block, a thread's row, a panel or a Needs you row, or
press its preview button. The thread opens beside a single list. Below
640px it covers the list. Peek leaves the current tab, last place and
read mark alone. It uses the thread’s own transcript, composer and
draft, and takes the live slots while it is open. A queued thread shows
its status until it starts. Offline threads keep their loaded text.

Focus stays in the list. Up and Down move the peek. Home and End jump
to the ends. Tab moves into the header, transcript and composer. Escape
there returns focus to the list. Escape or Space in the list closes Peek
on the last row you viewed. If that row fits at the original scroll
position, Overview restores it. Otherwise it scrolls just far enough to
show the row.

Enter in the list, a double-click or **Open** opens the full thread.
Back returns to the row with Peek closed. **Mark read** marks just the
result you saw. **Review later** saves the newest result and lists the
thread's saved results by time. **Clear Needs you** stands in the head
of a thread that needs him.

The return line shows Back, thread type, title and rank. Its Previous
and Next use the page's order at the time of the press: each block,
its threads at work, then the panels.

`features/overview/navigation.ts` keeps the view, the order, the index
and the scroll offset. `navigation/overviewCaller.ts` keeps the calling
route. Back or an unhandled Escape returns to the list on the same view.
If the row has left the list, focus moves to the next surviving row or
the list itself. See [read and unread](read-and-unread.md).

## Pages and favorites

Open **Pages**, type a name and press Enter to visit the first
match. Escape closes the directory. From Chats or a repo you can pick a
job and then a page. Pin a page to put it at the head of the side column,
above the thread list. Every pin shows there, two to a row
(`features/pages/favorites.tsx`, the frame's `favorites` slot in
`.one-side`). The top row holds no pins. With the column folded, on
Overview and on a utility page, use Pages, which lists every page. On a
narrow window the pins head the Activity drawer. Pins carry no marks; the
Pages button and directory keep them.

The field stays put as results change. Workspace rows use the same
glyphs as the tabs. **Project settings** opens the job’s settings.
**Mark all read** sits below the directory and needs a direct press.

`features/pages/directory.ts` reads the Work view and place registries.
`useDirectory.ts` resolves the workspace and dispatches the choice.
`ProjectCode.tsx` groups the repo actions. Work pages use the job’s
home. **Beside thread** keeps a Work page and its chat together when
there is room. It differs from the file picker in the thread's strip.

## Add a feature

`ports/useFeatures.ts` discovers `features/*/entry.ts`. A UI entry exports
a default object with `version: 1`, `id` and `slots`. Check `Entry` and
`FramePorts` in `ports/index.ts` before adding an action. The layout
passes the shell’s `rail` and `titleActions`. Call those handlers in place.

| Entry | Slots or store |
| --- | --- |
| `sidebar`, `doors` | `sidebar`, `notices` |
| `footer`, `pages` | `footer` (the status line), `pages`, `favorites` |
| `overview`, `returnControls`, `awayHistory`, `search` | Each supplies the slot with its own name. |
| `activity`, `results` | Each exports `connect` and returns a store with `getSnapshot`, `subscribe` and `dispose`. |

Visit through the frame ports. Check `getRoute()` before requesting
activity. Register visible thread references with `interest` and release
them when the view closes. A hidden Overview can remain mounted. A
remembered host may have no link in this window. Check `registry.link`
or `registry.holds` before using it.

## Resources

Pages lists **Resources** for the tab in front: what its threads made, by day or as previews. It covers the
pane and keeps the side column; pin it to head the column. A master's Resources is its page's third face. The
thread menu's clean-up row reads **Clean up…** here. The More menu on a filed row offers Pin, Rename, Move and Delete. Undo puts a file back from Trash. Keep on a chat page files it; a master's own pages are there as they are shown, and Show in transcript goes to where one was shown. See [Resources](resources.md).

## Checks

Use [the box proof rig](../../scripts/one-docket-proof/README.md) for the
read-only windows (four at once), isolated copies, paired Work checks, cleanup and audit. Keep private rows and shots
outside the repository. For a code change, run the relevant tests with
`NODE_ENV=test`.

- Startup and isolation live in `root/choice.dom.test.ts`,
  `oneDocket/root/OneApp.dom.test.tsx` and `lib/oneDocketFence.test.ts`
  under `src/renderer/src`.
- The home project lives in `features/project/home.test.ts`, its use in
  `features/project/start.dom.test.ts`, Manage in `features/footer/scopes.test.ts`; the status line in
  `features/footer/line.test.ts` and `features/footer/footer.dom.test.tsx`.
- A workspace read by project lives in `features/projects/filing.test.ts`,
  `features/sidebar/scope.test.ts` and
  `features/sidebar/Sidebar.projects.dom.test.tsx` (its empty heading's
  press through `projects/begin.ts`); Review projects in
  `features/projects/reviewRules.test.ts` and
  `features/projects/ReviewProjects.dom.test.tsx`, its doors in
  `features/workspaceMenu/actions.dom.test.tsx` and
  `features/pages/project.test.ts`. Look:
  `sidebar/ProjectColumn.preview.tsx#ProjectColumnPreview` and
  `projects/ReviewProjects.preview.tsx#ReviewProjectsPreview`.
- Thread types in a job live in `features/project/start.dom.test.ts`,
  `chrome/Composer.layout.dom.test.tsx` and `lib/tcserver/commands.test.ts`.
- Grouping and navigation live in `identity/identity.test.ts`,
  `navigation/routes.dom.test.tsx` and `frame/Frame.dom.test.tsx`.
- Clearing a need lives in `src/shared/needEnds.test.ts`,
  `src/main/server/needClear.server.test.ts`, `features/needMark.test.ts`
  and `features/clearNeed.dom.test.tsx`; the open thread’s line in
  `surfaces/threads/WorkingStrip.need.dom.test.tsx`,
  `surfaces/threads/NeedLine.dom.test.tsx`,
  `surfaces/transcript/HeldNeed.dom.test.tsx` and
  `lib/threads/askNeedPort.dom.test.tsx`; the row and the line agreeing
  in `features/activity/activity.test.ts`; a writer with no row in
  `features/activity/heldSends.test.ts`; the window’s secret in
  `src/main/windowSecret.test.ts`, `src/shared/windowProof.test.ts` and
  `lib/connection/transport.test.ts`; the second card in
  `src/main/server/sessions-held-questions.test.ts`. The tab’s thread controls live in
  `features/workspaceMenu/actions.dom.test.tsx`.
- Layout tests cover reconnects, followers and old stars in
  `features/pages/legacy.dom.test.ts`, `features/layout/layout.dom.test.ts`,
  `src/shared/workspaceLayout.test.ts`
  and `src/main/server/remote/workspaceLayoutSync.test.ts`.
- The [pilot notes](one-docket-pilot.md) separate old checks from current
  behavior. `src/main/server/desktop524.pair.test.ts` needs the release
  commit to run the older client.

## The new shape in a job

One kind of thread is on in every job unless he turned it off (`work_settings.oneKind`, absent reads as on;
[workspace-links.md](workspace-links.md), "One kind of thread"), so One Docket draws every job as a workspace of
projects, each with one repo or none, holding threads of one kind. New thread starts in the project of the thread on
screen, or at the workspace, and asks no kind. A project heading's menu holds New thread and Project settings…, a
small sheet with the project's repo and ship steps; Edit opens the step editor, and only his press saves it. A
thread's head names its project in place of the job. The workspace's own settings sheet holds his limit, a switch off
by default: "Keep work and code apart". Where he switched it on, and in Purdue (withheld, with no switch), the job
looks and acts as it did before the shape. The code and its tests still call a job with the kind on "flipped". The
account and what is not proven: "A8 hand-off: the new shape in view" below, written while the kind was off by default.

## Sections for the next changes

### Job files from any computer

### A job thread opens a repo with `repo_open`

The thread’s panel then lists Changes and Files on that checkout, with a menu
of repos in their first row when it opened more than one. Undo, a terminal,
Dev server and edit from a row work there too
([workspace-links.md](workspace-links.md#a-repo-a-thread-opened)).

### The project view

### Workspace menu commands (14–16, 18–23, 26–27)

The tab menu groups all four moves under **Move**. **Hide tab** stays
in the main menu. On a project, **Projects** heads the repo submenus and
**Add repo…** when available.

### New workspace dialog (1–2)

**Project** asks for a name and an optional sector. **Folder**
opens the local folder picker. When Work is off or the window lacks
permission, the Project view explains why and offers only Cancel.

### Workspace servers in Project settings

The job’s Project settings sheet shows [Servers](add-ons.md#workspace-servers)
below Code for a window that can change the home’s settings. Between them
stand two switches of the job, both his limits and off by default: Keep
work and code apart, and Keep threads to this job
([workspace-links.md](workspace-links.md) "One kind of thread", "Who reads
what"); Purdue has the second alone. A server’s switch changes access to that job alone. Open a server to search all tools and
review their shared rules. Each row shows failures, changed tools and
calls waiting in this job. The editor names other jobs sharing the rules.
Save rules applies only the edits made in the dialog. Closing a draft
asks whether to discard it. The sheet never retries a change after a lost reply.

## A8 hand-off: the new shape in view

Branch `r7-new-shape`, built on the owner's MacBook Pro. A workspace holds optional projects, each with one repo or
none, and every thread is one kind. When this was written One Docket drew that shape only for a workspace whose flip
he had pressed on (`work_settings.oneKind` on the job's home, [one-kind-of-thread.md](one-kind-of-thread-handoff.md)).
Since round eleven the flip is on unless he turned it off ("The new shape in a job" above), so "flipped" below means
every job but Purdue and one he limited. With it off, or in Classic, nothing looks or acts differently.

### Base and range

- Cut from origin/master `1b7409c4a`. On top, in order: a merge of `origin/r7-projects-host` (A5), then picks of
  `r7-projects-screens`, `r7-one-kind-of-thread` and `r7-ship-steps` (A6), ending at `77c78575f`. CLAUDE.md is
  master's, whole.
- Then three base fixes, picked from the bases' newer tips so the typecheck is clean: `e651ab020` (projects-host),
  `8d82b9ae2` (one kind), `6b159c9da` (ship steps). They drop out once those tips are under this branch.
- This slice's own commits are the three after those picks, and the pictures commit. The last one only adds
  `.handoff-pictures/`, which the train drops. Rebase only these once the bases are on master.

### What is built

- **The flip in the window.** `oneKind.ts` holds each job's flip as last read from its home (`work.workspace.get`,
  read while a sidebar or settings sheet is mounted): on until the home says he turned it off, never on for a
  withheld job, and his off is kept across launches, so the first frame matches.
  `JobSwitches` puts the answer of its own read and save there too.
- **One door.** In a flipped workspace, the window's New thread (Frame.tsx → `oneDoor`) starts in the project of
  the thread on screen, or at the workspace when it is in none, and never asks code or Work. Its tip and
  accessible name say where (`useDoorLabel`): "New thread in Launch", or plain "New thread" at the workspace. A project with a repo
  starts in that repo's checkout (its own row, or the repo's home project with this job pinned as origin); a
  LifeOS project with no repo starts in its mirror at the workspace; a thread outside every project starts at the
  workspace. The host stamps the kind at birth (A7). Where the place is out of reach or no start port is set, the
  door returns false and today's New thread runs.
- **A heading's menu.** In a flipped workspace, the column's own section's menu leads with New thread; a project's
  leads with New thread (when it has somewhere to start) and Project settings…. Fold, Move and the repo's rows
  follow, as today.
- **The project's sheet** (`ProjectSheet.tsx`, a small modal named after the project): Repo, or None; Ship steps as
  a numbered list, a shell step showing its command. Edit opens the step editor (`StepList`, the master's rules
  editor pulled out and shared) in its own dialog; Save sends `work.projects.setSteps` against the list revision
  read. Edit shows only where the link may call it; the host takes only his press (A6). A refusal stays in the
  editor, worded. Bones while the list is read; a failed read says so with Retry; the sheet closes if a later read
  drops the project. Save is held while a shell step's draft is open, and Enter in the draft adds the step (here and
  in the master's rules dialog).
- **Where a thread lives.** Its head names its project in place of the job (WorkCrumb `project`), once, with no
  chip and no link. A thread in no project keeps the job's name. Lists already file rows under project headings
  and name the project on a Needs you row (A5 screens).
- **Servers and tool rules** keep their one home: the workspace's settings sheet (workspace grants are per job).
  The project sheet links nowhere else and repeats nothing.

### Words

A thread is "a thread", in "a workspace". No string he reads in One Docket, and no answer the host sends, names a kind:
never Work thread, code thread, project thread, marked, fenced or plain thread, Work Chat, or a Work or code workspace,
session or master. Where two things must be told apart, say what matters to him: the job's name, the repo's name, "a
thread that reads mail", "a thread another thread started". `lib/kindWordsGuard.test.ts` holds it over this tree, the
shared parts and the host's strings, with each exception justified in its list. A shared part whose words differ in
Classic takes them from `lib/layoutWords.ts`: Classic's stand unless `OneApp.tsx` brings `oneDocket/words.ts`.

- Threads outside workspaces are **Chats**; those that read every job's data are **Chats across jobs** (the host's
  `CROSS_JOB_CHATS`). Pages lists what spans jobs under **All jobs**, with **Search jobs**.
- A job's repos stand under **Projects**, in Pages and the workspace menu, with **Add repo…**: linking is of a repo. No string
  says "project" for a row under a repo. New workspace asks **Project** or **Folder**.
- The message box, the access names and the type hints are one set in every thread.

The switch is his limit, "Keep work and code apart", with a line under it saying what holds ("Threads do work and code"; with the
limit on, "New threads do work or code"). In One Docket a task's start is "Start a thread in a project…"
(`repoThreadItem`); Classic keeps "Open a code thread…".
New words: New thread and Project settings… in a heading's menu; Repo, None, Ship steps, Edit in the sheet; Ship
steps as the editor's title.

### Decisions

1. Built on cherry-picked bases; master's CLAUDE.md taken whole.
2. Everything is gated on the flip; flip off is the older app, proven by the unchanged menu test. (The flip is on by default since round eleven.)
3. New thread uses the shown thread's project, and falls back to today's door where it cannot start.
4. No project page: threads stay in the column under the heading, the sheet holds repo and steps.
5. Servers and tool rules stay in the workspace's settings (one home per setting).
6. StepList is shared with the master's rules dialog, whose behaviour and tests are unchanged.
7. Save is held while a shell step's draft is open, in the sheet's editor and the rules dialog alike; Enter in the
   draft adds the step rather than submitting.
8. The head names the project through two optional policy methods; Classic registers no policy.
9. The sheet's two facts, Repo and Ship steps, share one label voice: small muted headings.
10. "Work chats" became one label everywhere, the Away list included: "Chats across jobs" since round eleven.
11. settings.md names a project's homes: steps in its sheet, servers, tool rules and the flip on the workspace.

### Contract changes

- No host method, table or column. The sheet calls A6's `work.projects.setSteps`; the flip is A7's.
- Renderer only: `WorkspacePolicy` gains optional `projectName(id)` and `subscribePlace(listener)`; `WorkCrumb`
  takes an optional `project`; `features/projects/store.ts` exports `setSteps`; `filing.ts` exports `Groups`.

### Tests

`Sidebar.projects.dom.test.tsx` (flipped menu, sheet from the menu, fallback door; the flip-off menu test
unchanged; New thread's name in and out of a project, flip on and off), `ProjectSheet.dom.test.tsx` (bones,
failed with Retry, repo, none, steps, may not, dropped, save refused then saved, Save held over a shell draft and
Enter adding it), `RulesDialog.dom.test.tsx` (the same draft rule),
`door.dom.test.ts` (on until he turns it off, his off kept across a reload, never a withheld job), `start.dom.test.ts` (head names no project where he turned it off), `WorkCrumb.dom.test.tsx`;
RulesDialog and MasterRulesDialog tests rerun.

### Not proven

- No window proof: pictures are `ui:preview` fixtures with made-up names, of the project sheet (ProjectSheet.preview)
  and a thread's head naming its project (WorkCrumb.preview's last row, cropped). The New thread door has tests, no picture. A live start through each door (row,
  repo, mirror) and the head's project name on a running thread want a pass on the mini.
- The flip is read when a sidebar or the settings sheet mounts; a flip changed on another computer shows on the
  next read (the column mounting again, or the link reopening), not at once.
- `scripts/claudeMdBudget.test.ts` "links every file in docs/agents exactly once" fails on this file, as it already
  does on the bases' hand-offs: the brief adds no CLAUDE.md line. The train takes or drops hand-offs as it does theirs.

### Left for the next release

The door, the words, the project in the head and the project sheet are whole. From the review, left as they are:

- New workspace's choice says "Project | Folder" (`NewWorkspace.tsx`), where "project" now means the thing inside a
  workspace.
- "Project settings…" opens a sheet whose only setting is its steps; "Project…" may read truer.
- The job's coloured dot sits before a project's name in the head; check on real data that it does not read as the
  project's own colour.
- The flip held in localStorage can lag on another computer until the column mounts again; a push of
  `work.workspace` changes would close it.

typecheck: clean at the hand-off's head (`~/r7-ship/tc.sh`); guards: left to landing
