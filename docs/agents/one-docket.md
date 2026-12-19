# One Docket on desktop

Open a job to see its Work threads and the threads in its linked repos.
A repo outside a job has its own tab. **Chats** opens the two lists for
threads outside workspaces. Docket picks the computer when you navigate.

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
conversation, composer, master board and Work screens there.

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
  **Add**, the footer and search ask for the workspace's start. A thread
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

**Pages → Code → Add code…** and a repo tab’s **Add to a project…**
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

The thread gets that job’s Work tools and the private checkout. It keeps
the Work provider and MCP restrictions. Each held act needs the owner’s
press, even when the job allows automatic approval. `projectPress` carries
that rule into Work descendants. It grants no tools. `merge_branch` checks
the thread’s branch and requires review for each new diff. The
[project thread rules](workspace-links.md#project-threads) explain the
limits of these checks on a full-access shell.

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
A draft already filed in a project keeps it. A repo with no root
project starts in its folder, as before.

So a One Docket master makes no project of its own. It is filed in the
repo's home project, and a Classic window or the phone lists it there.
A folder of its own comes only when he asks: New folder… in the repo's
row of the footer's menu.

`place` in features/project/start.ts applies the rule. A job's repo
draft takes the home project's copy on the job's home computer and
keeps the job's mark (`origin`); with no copy there it takes that
computer's own root project by the same rule, and the repo's folder
only where it has none. A job's own draft and a Work Chat get
no project.

The footer's **New thread in** lists the tab and, where the tab holds
more than one place, each repo (features/footer/scopes.ts). No code
project is a choice. The tick stands on the repo he is in.

## One set of thread types

A new thread has the same type choices in every workspace: Chat, Master,
Prototype, then Plan, Project plan, Implement and Research behind the
control beside them. A job's own draft, with a linked repo or none, and
a Work Chat's draw the repo draft's row (type, options, name) under
Work's row. Work's row holds the filing control, the model and Access,
with no settings popover. A job's composer differs from a repo's by the
walls alone: the filing control stands where the folder and branch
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
| Master | A chat born pinned, with no project. Its batch holds the job's threads of any type. It has `batch_rules` and no `batch_gate` or `merge_branch`. |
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
- In a job and in Work Chats the place (the filing control) leads row one;
  in a repo the place leads row two. Moving it to row two would match the
  two layouts control for control, and needs new rules for a narrow row.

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
offers a Work project or a code folder. A project uses the linked box
when Work is on there, otherwise this computer with Work on. A read-only
link cannot create a project. The folder button opens the rail’s existing
local picker. The shell handles known folders and the setup of new ones.
With projects open, the code folder kind lists them under **Project**,
None first. A chosen project opens its Add code dialog on the folder
chooser, so the folder joins the project by that dialog's Add press.
A project's Add code dialog has the same door: **New code folder…**
([workspace links](workspace-links.md#add-code)).

The table follows the old door numbers. `OneLayout` passes its existing
rail callbacks through `FramePorts.rail`. The menu and dialogs
live in `features/workspaceMenu`. The New workspace dialog lives in
`features/newWorkspace`.

| Doors | Classic action | Tab or dialog |
| --- | --- | --- |
| 1 | Add workspace | New… → Code folder → Choose folder… uses `onOpenProject`. |
| 2 | Work + | New… → Project uses `SectorPicker`, allows no sector, and opens the result of `createWorkWorkspace` through `onSelectProject`. |
| 14, 15 | Rename and Customize | Sector jobs take their names from LifeOS. Other names use workspace.rename, which writes linked names at home. Customize saves colour and mascot by workspace key for the owner. |
| 16, 17 | Pin, Unpin and manual order | Move → Move to start puts a tab first. Drag or move it back to unpin. The synced order replaces the rail’s local pinned group. |
| 18 | Reveal | Only a local code copy has a folder the desktop can reveal. A browser has no local file manager. |
| 19 | Mark all read | A tab marks its job and every repo thread that counts towards its badge. A repo submenu marks only that repo’s threads in this project. The rail sends marks to each thread’s host. Overview’s Unread filter marks the threads it lists. |
| 20 | Pause, Resume, Stop and Archive done | Each uses the rail’s confirmation rules. The tab’s own rows cover the whole workspace. Each linked repo has its own submenu, scoped by its path. |
| 21 | Archive workspace | Hide tab and Show replace the local archive list so all windows agree. |
| 22 | Remove | Only a single unlinked code folder can be deleted. Wait for the host to count active and archived threads. Show the count only when positive. Leave an active folder for Chats before removal. Hide other tabs. Remove from a project keeps the repo and its threads. |
| 23 | Held actions | Read keys omit host edits. Unreachable actions wait with a reason. Tab order and visibility still follow layout permissions. |
| 24, 25 | Link to and LifeOS sector | Add code… and Add to a project… use the project grant. The tab omits the old direct sector link because it bypasses that grant. The new project’s sector belongs to the job. |

### Thread controls for the whole workspace

Mark all read, Pause all, Resume all, Stop all, Archive done and Archive
dormant threads are one set of rows (`threadRows`,
`features/workspaceMenu/actions.ts`) with two doors: the tab’s menu, and
**Thread actions** at the head of the side column, beside the Filter
field. The head’s button is there because a right-click menu is easy to
miss. It shows only in a workspace, and only where this window may
operate one of the tab’s computers.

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

## Where the controls went

The numbers match the desktop control inventory. Use **Pages** on a
narrow window when a top bar shortcut drops out.

| Old control | Where to use it in One Docket |
| --- | --- |
| Update, Watched, Sign in, Limits (4, 6–8) | Notice rows below the top bar. Stop ends screen viewing or control. Resume acts on the stopped threads the connection can reach. |
| What’s New (3) | Pages → Docket → What’s New. Settings keeps Check for updates. |
| Away and Usage (5, 9) | Foot of Activity. Away is all workspaces in one press; right-click it for the ones that are away. A tab's menu holds that workspace's own Away. Usage opens the account meters. Away history has its own control in the top bar. |
| Settings and its section list (10, 61) | Settings in the wide top bar or Pages → Docket → Settings. The side column shows the same settings list and Back. |
| Back and Forward (11, 68) | Leading edge of the top bar. Forward appears when the visit trail allows it. Native pages keep their own Back. |
| Sidebar toggle and resize handles (12, 13) | Activity folds the desktop list. At 760 px and below it opens a drawer and leaves the saved fold alone. The column has a set width. |
| Tab order, Hide and Show (17, 50) | Drag or open the tab menu. Press a tab to enter it. More workspaces holds overflow and hidden tabs. |
| Link a repo and choose a sector (24, 25) | Add code in the job’s Pages or Add to a project on a repo. The link grants access. A sector label alone grants none. |
| Projects and archived projects (28–30, 40) | **New thread in** in the footer lists the tab and its repos. A new thread takes the repo's [home project](#a-repos-home-project). Below the draft choices the menu names each repo: see [The repo's menu](#the-repos-menu). The existing project picker handles an empty folder choice. |
| Rename and row actions (31, 32) | Double-click a thread title to rename it or use the context menu on the activity row or chat tab. Access controls which actions appear. |
| Thread menu, Recent and Archived threads (33, 45, 71) | The menu at the foot of Activity keeps the thread’s commands, including Move and Open on when available. The title bar takes over when the foot is out of view. |
| Drag a chip into a pane (34) | Drag the existing chip in the thread strip. |
| Agents, Computer, Open beside (35, 47) | The footer shows live cues and the Work thread’s file picker. **Open beside** opens a file. |
| Plan and Changes (36, 62, 73) | Pages lists each repo once. Choose Plan or Changes under its name. Plan asks which folder only when the checkout's projects sit in more than one. |
| Files, Go to file, Find in Files (37, 38) | Pages → repo → Files. The tree toolbar holds both searches. The active reachable checkout wins, then the saved computer order. |
| Terminal (39) | Under the repo in Pages. The terminal needs a local checkout. The disabled control explains when it has none. |
| Next or previous computer (41) | No computer switcher in navigation. A workspace spans copies. The thread menu handles deliberate moves. |
| Attention marks (42) | Pages and the Inbox, Masters, Computers and Outbox entries show the rail’s counts and warnings. |
| Unused sidebar props and startup work (43, 44) | Unused props add no commands. `features/doors/Notices.tsx` reports resumed threads once and warms the editor for the selected folder. |
| Panel and Build (46, 75) | Panel stays at the pane’s top right. Its views include Build. |
| Work heading, workspace and Work pages (48, 64–66) | The open thread keeps its heading. Pages lists the job’s views. Across Work holds Today, All projects and Review. |
| Outbox and Work search (49, 56, 63) | Pages → Across Work. Connections also lives here. |
| Chats and Work Chats (51, 52) | Open Chats in the tab row. Find Work Chats below Chats when Work is on, or under Across Work. |
| Search and Inbox (53, 54) | Search in the top bar. Inbox has a wide-screen shortcut. Pages → Docket also offers both. |
| Notes, Masters, Computers, Mark all read, Accounts and Stats (55, 57–60) | Pages → Docket on desktop. Mark all read sits at the foot of Pages. |
| A workspace’s Mark all read and fleet switches (19, 20) | The tab’s menu, or Thread actions at the head of Activity. Overview → Unread has Mark all read for the threads it lists. |
| New thread, thread list and chat tabs (67, 69, 70) | New thread in the top bar. Select a row in Activity or return to an open chat in the footer. **All chats** searches history. |
| Working (72) | Overview → Running. |
| Window controls and development label (74, 76) | The frame reserves room for window controls. The development label belongs to development builds. |

Use Command on Mac and Control elsewhere. **J** with that modifier keeps
Terminal and **P** keeps Go to file. Add Shift for **All chats** and
**Pages** respectively. `features/doors/shortcut.ts` leaves editors,
dialogs and menus in charge of their own keys.

### The repo's menu

The footer's menu no longer says project. The draft choices name each
repo once; below them one row, Manage, holds the rest (`projectRows`,
features/doors/Projects.tsx). In a tab of several repos Manage lists a
submenu a repo, then Folders and Earlier projects. In a tab of one repo
the repo's rows stand in Manage itself, with no level of their own, and
a lone row stands in the menu with no Manage at all.

| Row | What it holds |
| --- | --- |
| The repo's name | Settings and Preamble… of the repo's home project, Customize…, New folder… (the New project dialog, on a git repo alone), then Pause all…, Resume all, Stop all… and Archive dormant threads… over every project at the repo's own folder. The home project has no Archive or Delete here. |
| Folders | Each project in a folder of its own, by the folder's name, with the same rows and Archive and Delete…. Two folders of one name show the project's name at the row's end. Archived holds the archived folders, with Restore and Delete…. A tab with no folder has no such row. |
| Earlier projects | The other projects at the repo's own folder, by their names, with their own rows; Archived holds the archived ones. Nothing merges them: each keeps its threads, settings and preamble, and Classic and the phone list them as before. |

A tab of several repos heads the rows inside Folders and Earlier
projects with the repo's name, a line between repos. The dialogs are Classic's and keep its
words. Each row needs the key's right to its act (`linkMay`): a window
that may change nothing gets no rows.

Plan in Pages (features/pages/RepoPlan.tsx) reads the checkout's
projects by folder (`planFolders`). Projects in one folder share its
plan file, so one folder opens the plan with no question, and it takes
the newest plan thread any of them holds (`planOf`). Several folders ask
once, by folder name, the repo's own first.

Search (features/search/scope.ts) lists each repo once and each other
folder once, by the folder's name. A project at the repo's own folder is
the repo's row. File search still reads every copy.

## Workspace activity

`features/sidebar/scope.ts` groups the job’s threads and its repos’
threads in a single list. A batch has one root. Expand it to see the
whole batch. The master board keeps every thread.

Every tab lists by place. A tab of one place (a job with no repo, or one
repo) has one group and no heading: the tab already names it. A tab with
several projects lists them (`projects` in the scope's answer): the job's
own threads under the job's name, then each linked repo under its name, in
the order the repos were linked (`tab.code`, by the link's `madeAt`).
That order never follows activity, so an update cannot move a project.

In each place the masters come first, in one block (`.local-masters`):
live masters, newest made first, then masters at rest by their last
update (`rested`, scope.ts: a master that is a quiet row once read, so
reading one moves nothing). Needing him, failing or being read moves no
master. Coming to rest moves it below the live ones, and starting again
moves it back. It says Needs you, its count or its time on its own row,
and the tab and Overview raise what needs him. 16px under the masters come the other threads in
state order: Needs you, Running, Unread, Waiting, Review later, Recent.
Each row says its own state. No tab has a state heading, and nothing
says "Masters" or "Threads". A root runs under the project of its own
workspace, else under the job. A master's threads stay under the master.
A Work chat that starts a thread is a master from that start, as a code
chat is, so it leads its place with the threads it started under it and
none of them stays at the top of the tab (master-threads.md "A Work
chat's earlier starts"). A chat he pins with Make master thread takes
in the threads it started the same way. A thread brought in this way
keeps its unread mark until he reads it or it runs again, and the folded
master reads unread while it holds one (read-and-unread.md). In Work Chats the list keeps its
order by last update and the threads still fold under their master.
A project with nothing to show takes no room. Folding works one project at
a time. The 40 row page counts a place's other threads alone, so no master
waits behind Show more threads. Folds last as long as the window. A title
search lists its hits flat, with no gap. Chats lists keep their order by
last update.

No row names a code project: the tab and the heading say it. A row names
a place only when it runs in another repo than its section's, as a
master's thread in another repo does: it keeps that repo's mark and name.
A Work thread filed under a LifeOS project names it (`lifeosProject` on
the row, activity.ts); a thread in another repo names the repo first.

Each project has a colour and an image of its own (`ProjectMark`,
`features/layout/ProjectMark.tsx`): a small filled tile in its colour
with the repo's image set inside it, else its glyph cut out of the tile.
The job's mark is its mascot or logo. The colour is the `color` of the
project's own layout entry (`code:<linkId>` for a repo, the job's key
for the job), so it syncs and follows a key move as a tab's look does,
with no field of its own. A colour he chose always wins and may repeat. It moves no other
project's colour, save one whose colour it takes: that project takes the
colour the chosen one would have had.
With no choice, the projects of a tab take theirs in the tab's order,
which is the link order, so every computer derives the same ones and a
new thread reshuffles nothing (`projectColours`,
features/layout/projectColours.ts): a project keeps the colour its
Classic repo had unless an earlier project of the tab holds that colour
or one near it, else it takes the first of twelve defaults
(`PROJECT_DEFAULTS`) whose hue family is free, and only a tab with more
projects than families repeats one. A family's second default differs
from its first in lightness as well as hue (a pale orange and lime, a
deep indigo and brown), and a test holds each of them 18 (CIEDE2000)
from every other. The tab's own project keeps the
tab's colour, and that colour's family is held first, so no repo's
default sits beside it. Every mark is given the tab it is drawn in
(`ProjectMark`'s `tab`: the side column's tab, Pages' and the footer's,
Overview's item's own, or the tab that holds the repo when a master's
child runs in one its master's tab does not: `markTab`,
overview/model.ts), and the defaults are worked out in that tab. So
a repo two jobs share, with no colour of its own, may differ between
them; his own choice is one value everywhere. Once the layout record is
confirmed only its colours count toward the defaults, so every computer
derives the same ones; before that this computer's Classic colours
stand in. `projectAppearance` (appearance.ts) is the one resolver, and
Customize opens on what it answers. The glyph on a tile with no image
takes one of two tones by the tile's luminance (`lightTile`: the dark
tone above 0.18, where it reads better than the light one), through the
tokens `--on-light-tile` and `--on-dark-tile`, which have a value per
theme. The image comes from the cache the classic rail fills
(`workspaceStore.icon`): `projectIcon` takes the first copy that holds
one and asks one copy at a time, only on computers in reach, so a
computer without the checkout shows what another knows. A glyph he
picked for a repo replaces its image. The mark shows only where the
project's name is written: the side column's project heading, a row
under another project's heading beside its project word, Pages' Code
rows, the footer's New thread in rows, and Overview's place line where it
names a repo, in panels, briefs and rows (overview/Place.tsx). He chooses in three places, all opening the tab's own
Customize dialog (`customizeIntent`, workspaceMenu/actions.ts): the
heading's menu (right-click, the menu key or Shift+F10, `projectMenu`),
the mark itself in Pages' Code rows, and Customize… under the repo's name
in the footer's menu. A project this computer may change
nothing about opens no menu and offers no button.

With no Needs you heading, a folded batch or project must still say when
a thread inside needs him. The master's row carries the Needs you mark
while its batch is folded (`needs` on `ActivityLine`), in Chats and Work
Chats too, and a folded project's heading carries it beside the count. Neither says Running or
any other state. The arrow keys step from a section's last row to the next
section's first, over a folded one (`useRowKeys`, in every tab).

A thread whose sends wait in the Outbox reads Needs you, master or not
(`withHeldSends`, `features/activity/heldSends.ts`; `needsHim` picks the
items). A send an agent wrote counts for every thread above it, as the
host's head lists it (`rootOf`, work/threads/record.ts), so the row he
opens is the row that says it; an agent whose meta the window has not
loaded has no row to carry it up. A job's send is held at the job's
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
under the Needs you heading the words stand alone. The open thread names
the need once above the composer with Open, at rest and while a turn
runs (`NeedLine`, docs/DESIGN.md "The slot above the composer"), so a
Needs you row of a plain thread leads to the thing it needs.

Not done: a master's board counts no waiting send. Its needs are the
host's (`needsOf`, src/shared/mastersRules.ts), read by the board, the
Masters page, the menu bar and the phone, so a count in the window alone
would make them disagree; the host's brief would have to read the Outbox
by each thread's tree. Also open: a held draft never ages and a failed
item whose writer has no row waits for ever, and Open shows one item at
a time where the Outbox is the better door for several.

A master's card counts the pass now on, not the batch's whole history
(`batchPass` and `passWords` in scope.ts, over `passOf` in
src/shared/batchPass.ts; master-threads.md "A pass"). In a pass it reads
"1 of 5 threads" over its bar, with the batch's whole count once beside
it ("57 total") only when that differs. At rest it says the whole count
alone ("57 threads") and draws no bar. Overview's panel head says the
same words. Its mini board leaves out the threads that finished before
the pass began (`earlier` on the item); one of those that still needs
him stays. The host's percent and "Waiting on 3 of 5 threads" follow the
same rule, so the footer, the board, the Masters page, the menu bar and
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

A row tells a thread at work from one at rest by its shape. A thread at
work, and one that wants him or is held (Needs you, an unread result,
queued, paused, stopped, failed), keeps the full card: title, model, step
lines, its clock or its counts. A dormant row is one line: the mark, the
name in the muted ink and regular weight, and the time on the right.
`dormant(item)` in sidebar/scope.ts is the one rule: `finished(item)`,
no action pending, and no section but Review later. The card draws it
from `data-dormant` (sidebar.css). A dormant row drops the model name,
the step lines and the clock; it keeps a second muted line only for
another repo's name, a LifeOS project, a computer, or a checklist it rested short of,
and a master at rest keeps its "57 threads" fold. The open row keeps its
name in the full ink. A dormant row and a card stand 8px further apart
where they meet, whichever comes first. Nothing here animates. A bar is work under way: a thread that
rested short of its list says "8 of 9 tasks" with no bar, as a master at
rest says its count with none.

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

Workspace lists and Overview share `visibleByDefault` in
`features/activity/membership.ts`. Keep working, queued and waiting threads,
open questions and approvals, unseen failures, every master and the open
thread. Keep a result outside a batch until the reader opens it or marks it
read. Read results leave the list once the reader moves on. Badges, unread
counts and the separate Chats and Work Chats lists use the full set.

A master whose own turn is over (watching, or idle) reads Running while
any thread of its batch, at any depth, is starting, running, watching or
queued, or rests over its own landing or live subagents (`masterRunning`,
`batchThreadStatus`, src/shared/mastersRules.ts). `projectActivity`
writes that onto the row's `status`, so its word and mark, the tab's
running count, the side column, Overview's filters and order, the panel,
tile, mini board and Peek all follow; the footer reads the same brief
(`useFooterMasters`, footer/details.ts). Needs you still comes first. A
paused, failed or stopped child lifts nothing: the row says Watching.

In the side column, **Show 12 finished** reveals the hidden rows.
**Hide 12 finished** hides them again. Each list remembers the choice by workspace and window slot
in `features/activity/reveal.ts`. Search includes hidden titles and batch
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
two chat homes, new drafts and closing a footer tab.

### Clearing a Needs you

He can put a Needs you away without doing what it asks. **Clear Needs
you** stands where the amber mark stands: a small cross at the top
right of a row in the side column and of Overview’s rows and briefs,
shown on hover or focus; a seat in a panel’s head; first in the row’s
menu; in words in Peek’s head, where a cross means Close; and after
the words of the line above the composer. In the side column that is
every row with the mark: a master among its place’s masters, a folded
master for the threads it hides, and a row of a tab of one place, which
has no heading. It hides the need and performs nothing: a held mail stays in
the Outbox, a question stays answerable in the thread, nothing is sent,
approved, retried or stopped. The toast “Needs you cleared” has Undo.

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
window’s secret. No thread, tool, bridge or Away path reaches it. Undo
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
and only Clear is refused.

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
reads **Waiting** in muted ink and stays under Overview’s Waiting
filter, a failed one Failed, a stopped one Stopped. The tab’s count, the
side column and Overview’s counts drop with it. A master’s own failed
turn is its thread’s need: the same record clears it, here and in the
brief (`ClearedOfMaster.failure`, `needsOf`), until the status moves. A
master’s raised items and failed steps keep the board’s own Dismiss.

One limit. The phone and Classic receive the record and do not read it
yet.

## Overview

**Active** starts with the same threads as the workspace lists. **All**
includes the rest. **Finished** keeps its own count, including finished
masters and unread results. Choose **Active** or **All** in the filter row
or the compact picker. Overview remembers that choice for each workspace
and for **All workspaces**. Clearing a search keeps the saved choice.

**Workspaces** orders the filtered threads by workspace and section.
**Catch-up** puts In progress before Results. Each master counts once.
**Timeline** always shows rows with elapsed time and a forecast.
**Inspector** keeps its table. From 960px, one live panel follows the
focused row. It starts on the first row.

On the **Unread** filter, **Mark all read** leads the right-hand group
of the filter row. One press marks every unread thread the filter
lists, on every page, in the workspace scope chosen
(`features/overview/markRead.ts`). It sends each thread’s listed
`updatedAt`, so a thread that changed since it was listed stays unread.
A listed master may hold the mark of a thread of its batch (`hushed`,
read-and-unread.md): the unread threads under a listed row are marked
with it. It skips a thread whose computer is out of reach and holds the button
when none is in reach. It has no Undo, as in Classic.

### Live panels

`features/overview/form.ts` picks the layout from the list’s width, height
and root count. One thread fills the list. Two sit side by side from
680px and stack below that. Three and four use briefs below 680px.
From 680px, three use two columns and a full row below until 1020px.
Four use two rows until 1360px. Each panel row gets at least 300px.

Five to eight threads use briefs, one per 340px of width, up to four
across. At 1360px wide with at least 640px of list height, the first
four get panels above the briefs. Nine or more use rows.
Workspace rows keep the title and model on one line, the step and time
on the next, and the progress bar below both columns. In workspace columns
narrower than 380px, the mark keeps its tooltip and the title takes the
space the model name usually fills. Forecasts take
priority over elapsed time. Catch-up shows up to four lines of result text.
A finished thread can show its latest step or task. The activity feed
has no separate result summary.

If the first snapshot takes more than five seconds, Overview shows
“Activity unavailable” until the feed responds. Hidden rows release
their subscriptions to the master feed.

The tiles show what needs attention, the latest step, current work,
elapsed time and the available forecast. A master’s tallies come from
its activity rows, including pending children. Panels also show the
first three child rows, two in a two-row grid. At 880px of tile width,
the facts move to the right of the transcript area and up to eight
children fit. The board makes no batch request.

`Place.tsx` names whose a thread is on one line under its title, the same
in a panel, a brief and a row: the workspace’s glyph in the title’s icon
column, then its name. A second name follows the slash only when it adds
something: another repo of the tab with its mark (a tab of several
places), a Work thread's LifeOS project, or its master's title for a batch
thread listed apart from its batch (`apart`, set by `select` in model.ts
when a search or a save finds the thread on its own). A code project's
name is on no line, though the search still finds a thread by it (`filed`).
Under a workspace’s own heading the line holds that second name alone, and
a thread with none has no line. Overview keeps its own order and its state
headings: it sorts by need, and the tab holds still.
The line is muted, so the title leads and the glyph carries the identity.
The glyph is the tab’s: `SpaceGlyph` reads the tab row from `SpaceLooks`
(`workspaceRows`, as the tab bar does) and the synced look from
`workspaceLayout`, then draws `tabAppearance` of the two. The Workspaces
headings draw the same glyph.
The project’s own glyph goes before `.ov-project`, where the comment says.

Tiles keep their places within a section. Filter, search, sort, workspace
and size changes take effect at once. A count from a live update must
hold for 1.5 seconds. A press can hold off a roomier layout until release.
Arrows follow the grid. Home and End reach the first and last tile.

A panel gives the reader all loaded blocks. If the first page leaves
room and the host has older rows, a live panel asks for one more page.
Short replies start at the top. Long threads stay pinned to the newest
words with a 28px fade at the top. Open the thread to read back.
Looking at a panel leaves focus and the read mark alone.

`features/overview/live.ts` shares four slots across visible panels and
Peek. Scrolling a panel out of view, hiding Overview or opening Peek
releases its hold. Work docks count toward the limit. Each surface
releases only its own hold. A panel waiting for a slot shows any text
already in memory without loading more. The store keeps its usual
recent history.

`Tail.tsx` subscribes to one session. The transcript alone shows bones
while it loads. If the computer goes offline, its name and state appear
above any text already in view. The newest status post in the last 60
events replaces the activity row’s latest step. The store keeps the
latest post alongside the event cursor while folding cached rows,
new pages and pushes. A panel makes no extra request for status.

### Reply in a panel

A panel holding a live slot ends in one line, **Reply** (`Reply.tsx`).
It is always there, muted under a hairline, and grows up to 132px as he
types. The send control shows once there are words. A panel waiting for a
slot, a brief and a row have none: Peek is their composer. A panel that
loses its slot while its field holds words keeps the field until they go.

The field holds the thread’s one draft from `lib/composerDrafts.ts` while
the panel shows. One layout effect takes the saved draft, then borrows
from a composer mounted underneath and takes what that gave, and
registers as the draft’s field. The order matters: a borrow saves the
parked composer’s draft over the stored one, and an empty draft deletes
it. Its cleanup saves the words and hands them back, so Peek and the
full thread open with them. The field shows words alone. A draft with
files or chips stays whole for the thread’s composer: the line reads
**Open draft**, and a press opens the peek on it.

A send goes through `SessionActions.onSubmit`, as the composer’s does,
with the intent from `decideComposerAction`: Enter sends, Shift+Enter
adds a line, the modifier swaps queue and steer while the thread runs,
and Option+Enter compacts first where the harness can. A refused send
keeps the words and says why under the hairline. A Work or project
thread’s send meets the same holds. A send moves no read mark.

Overview’s keys skip a text field, so typing peeks, opens and moves
nothing. Escape returns focus to the panel. `useReplyFocus` in the grid
gives the caret back when a re-formed grid moves the field in the
document. A panel that leaves saves its words to its own thread.

No field shows for an archived thread, a computer that is not online, a
link that may not send, or a harness the computer lacks
(`useComposerAsks`). When one of these turns true under words he typed,
the field stays, read-only, with the reason under the hairline: Archived,
the computer’s state in `hostWords`, the refusal, or “Not available”
when the computer is in no named state. The words stay in the thread’s
draft.

### Peek

Click a row, tile, board child or preview button, or press Space. The
thread opens beside a single list. Below 640px it covers the list.
Peek leaves the current tab, last place and read mark alone. It uses
the thread’s own transcript, composer and draft. A queued child shows
its status until it starts. Offline threads keep their loaded text.

Focus stays in the list. Up and Down move the peek, as do Left and
Right in tile layouts. Home and End jump to the ends. Tab moves into
the header, transcript and composer. Escape there returns focus to the
list. Escape or Space in the list closes Peek on the last row you viewed.
If that row fits at the original scroll position, Overview restores it.
Otherwise it scrolls just far enough to show the row.

Enter in the list, a double-click or **Open** opens the full thread.
Back returns to the row with Peek closed. **Mark read** marks just the
result you saw. **Review later** saves the newest result and lists saved
events by time. In the Review later filter, Peek jumps to the saved event.

The return line shows Back, thread type, title and rank. Its Previous
and Next use the order at the time of the press. The rank covers all
matches. To reach unloaded rows, return and choose **Show more threads**.

`features/overview/navigation.ts` keeps the order, index and scroll offset.
`navigation/overviewCaller.ts` keeps the calling route. Back or an
unhandled Escape returns to the list with the same filters and selection.
If a row leaves Unread, focus moves to the next surviving row or the one
before it. See [read and unread](read-and-unread.md).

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
there is room. It differs from the file picker in the thread footer.

## Add a feature

`ports/useFeatures.ts` discovers `features/*/entry.ts`. A UI entry exports
a default object with `version: 1`, `id` and `slots`. Check `Entry` and
`FramePorts` in `ports/index.ts` before adding an action. The layout
passes the shell’s `rail` and `titleActions`. Call those handlers in place.

| Entry | Slots or store |
| --- | --- |
| `sidebar`, `doors` | `sidebar`, `notices`, `sideFoot` |
| `footer`, `pages` | `footer`, `chatPicker`, `pages`, `favorites` |
| `overview`, `returnControls`, `awayHistory`, `search` | Each supplies the slot with its own name. |
| `activity`, `results` | Each exports `connect` and returns a store with `getSnapshot`, `subscribe` and `dispose`. |

Visit through the frame ports. Check `getRoute()` before requesting
activity. Register visible thread references with `interest` and release
them when the view closes. A hidden Overview can remain mounted. A
remembered host may have no link in this window. Check `registry.link`
or `registry.holds` before using it.

## Checks

Use [the box proof rig](../../scripts/one-docket-proof/README.md) for the
read-only window, isolated copies, paired Work checks, cleanup and audit. Keep private rows and shots
outside the repository. For a code change, run the relevant tests with
`NODE_ENV=test`.

- Startup and isolation live in `root/choice.dom.test.ts`,
  `oneDocket/root/OneApp.dom.test.tsx` and `lib/oneDocketFence.test.ts`
  under `src/renderer/src`.
- The home project lives in `features/project/home.test.ts`, its use in
  `features/project/start.dom.test.ts`, the menu in `features/footer/scopes.test.ts`.
- Thread types in a job live in `features/project/start.dom.test.ts`,
  `chrome/Composer.layout.dom.test.tsx` and `lib/tcserver/commands.test.ts`.
- Grouping and navigation live in `identity/identity.test.ts`,
  `navigation/routes.dom.test.tsx` and `frame/Frame.dom.test.tsx`.
- Clearing a need lives in `src/shared/needEnds.test.ts`,
  `src/main/server/needClear.server.test.ts`, `features/needMark.test.ts`
  and `features/clearNeed.dom.test.tsx`; the window’s secret in
  `src/main/windowSecret.test.ts`, `src/shared/windowProof.test.ts` and
  `lib/connection/transport.test.ts`; the second card in
  `src/main/server/sessions-held-questions.test.ts`. Mark all read on Unread lives in
  `features/overview/markRead.test.ts`. The tab’s thread controls live in
  `features/workspaceMenu/actions.dom.test.tsx`.
- Layout tests cover reconnects, followers and old stars in
  `features/pages/legacy.dom.test.ts`, `features/layout/layout.dom.test.ts`,
  `src/shared/workspaceLayout.test.ts`
  and `src/main/server/remote/workspaceLayoutSync.test.ts`.
- The [pilot notes](one-docket-pilot.md) separate old checks from current
  behavior. `src/main/server/desktop524.pair.test.ts` needs the release
  commit to run the older client.

## Sections for the next changes

### Job files from any computer

### A job thread opens a repo with `repo_open`

### The project view

### Workspace menu commands (14–16, 18–23, 26–27)

The tab menu groups all four moves under **Move**. **Hide tab** stays
in the main menu. On a project, **Code** heads the repo submenus and
**Add code…** when available.

### New workspace dialog (1–2)

**Project** asks for a name and an optional sector. **Code folder**
opens the local folder picker. When Work is off or the window lacks
permission, the Project view explains why and offers only Cancel.
