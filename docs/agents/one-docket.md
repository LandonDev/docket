# One Docket on desktop

Packaged builds open the classic app. An opt-in from 1.0.524 never enables
the new layout. On the first eligible launch, `root/choice.ts` removes the
old preference without reading it. Only this module reads and writes
`docket.oneDocket.enabled.v2`.
To try the switch, run an unpackaged preview with its own
`TEMP_CODE_USER_DATA`, `TEMP_CODE_ALIAX_DATA_DIR` and
`TEMP_CODE_ONE_DOCKET_PROOF=1`. Keep the hub and APNS variables out of
that process. The installed data directory and links to it cannot enable
the preview switch, even with `dev:prod`. The web app has no switch. Keep `LAYOUT_SWITCH_RELEASED` in
`src/main/windowFrame.ts` false until acceptance.

In Settings → General → Window, change **One Docket**. The row says
**Restart to apply**. Undo the change or press **Restart**. The usual quit
check lets the window save its work. A new window or a reload keeps this
launch’s layout. Only a restart applies the change.

`src/main/windows.ts` gives every window of an eligible launch one id
through preload. Under `src/renderer/src`, `root/choice.ts` stamps the
running and pending values in localStorage. Only `main.tsx` picks a root.
It loads `oneDocket/root/OneApp.tsx` through `defineChunk` only when
selected. If that import or the root render fails, **Restart in the old
layout** saves the off choice and requests a normal relaunch.

Both roots use `shell/AppShell.tsx`. The shell passes rail actions,
title bar props, panes and overlays to the layout. Only `App.tsx` mounts
the classic Sidebar. OneLayout supplies its own frame and calls the same
handlers. Both layouts keep the thread title bar and its controls. During
Settings, OneLayout mounts the same SettingsNav list in its side column.
Its activity column lists a job’s threads and its linked repos’ threads
together across computers. Read threads without a saved result stay in
Recent. Each batch appears once. A shared repo’s thread follows its
origin job, or the first owner when it has no origin. The list and its
unread badge share `identity.threadWorkspace`. Only a list that
spans computers shows host glyphs. A filter or fold keeps that choice.

[Chats](chats-outside-workspaces.md) lists global Chats first and Work
Chats second when Work is on. At 760px and below, Activity opens the same
column over the pane. The classic sidebar never mounts. Saved results
and Away history resolve the workspace by host and thread ID. Saved
results keep the event number too.

Keep shared code independent of `oneDocket/`. Only `main.tsx` and
`root/choice.ts` may reach that folder or name the preference outside it.
Run `lib/oneDocketFence.test.ts` to check both roots’ static dependencies.

Search helpers live in `lib/search/`. The classic app keeps its own search
filters and Work picker. `lib/paneCover.ts` tells read tracking and commands
when another view covers the pane. `lib/awayRows.ts` holds row filters.
The classic app shows Away decisions inline and leaves `EnvLink`'s
`quietAway` option off.

## Workspace routes

The top row uses `oneDocket/identity`. A job holds all the repos he linked
to it. A repo in two jobs appears in both. Only a repo outside every job
gets its own tab. The [workspace layout](appearance.md#workspace-layout)
sets the order, including any mix of jobs and repos. New jobs follow the
last saved job or go first if there is none. New repos go at the end.
Within each new group, the most recent activity at launch comes first.
Thread updates leave tabs in place. Pages reads the same order from
`FramePorts.workspaceOrder`.

Drag a tab or open its menu with a right-click or Shift+F10. The same
gestures open actions on a row in **More workspaces**. A plain press
opens that workspace. Move left or right, move to either
end, or choose **Hide tab**. Find hidden tabs under **Hidden** and choose
**Show** to restore one. Moving the other tabs keeps slots for hidden
and absent keys. Until the host confirms editing rights, the window
can open a hidden workspace but cannot change the layout.

**Add to a project…** opens the existing grant dialog on a standalone
repo. Once the home confirms the link, the frame opens that repo through
the rail under its project. A workspace route with `repoKey` requires a
job key and a current membership.

A tab keeps its look by workspace key and honours older custom looks.
More workspaces holds the next tab until about four letters fit beside
its glyph and count. A tip expands a cut name
or shows the repo for a repeated name. Arrow keys, Home and
End move focus. Enter opens the workspace.

`navigation/workspaces.ts` reads the workspace store and mounts
`useWorkspaceLinks` once. Tabs and Pages share its `workspaceLinks` port.
The hook reads each job home’s links and listens for replacement pushes.
The existing host feed and Work
switch tell `jobHome` which copies can serve a page. A missing home keeps
the tab and shows **This job is out of reach.** with **Retry**. A deleted
workspace offers **Dismiss** alone.

`navigation/routes.ts` defines Route v2. Use `workspaceKey` for a tab or
page. Code uses `code:<linkId>`, jobs use `job:<sector>`, and a row with
neither uses its kind, environment and native ID. Loose chats use `chats`
or `workChats`. A thread keeps its host and session ID. Its optional
native target checks a saved result. The frame gives slots the same
`identity` and the native `member` while their lists still use it.

`navigation/resolve.ts` sends the linked rail’s leader path or the job
home’s path to `rail.onSelectProject`. The rail owns the landing and draft.
A plain job press restores its thread and view through `workReturn`. Only
an explicit page route sets a page after entry. A thread follows its host
and session ID even if its repo changes jobs. The One root clears
both retired places keys on startup. Native Back and Forward own the
visit trail.

## Workspace sync and older desktops

Code workspaces use the [existing linker](one-project-across-hosts.md) and
its `linkId`. Work jobs use their sector. The box no longer offers the
pilot’s shared layout. There is no setup or import step. Leave any old
layout and operation tables alone. Docket neither reads nor drops them.

A 1.0.524 desktop with One Docket on sees no layout feature in the box’s
hello. Its sync client reports `unsupported` and keeps the native workspace
and project lists. To check both lists against a temporary server, run
`NODE_ENV=test bunx vitest run src/main/server/desktop524.pair.test.ts`
in a checkout that includes the 1.0.524 release commit.

`oneDocket/features/newWorkspace/` keeps `SectorPicker` and `useSectors`
for the new workspace sheet. Creating a [sector](work-lifeos.md#sector-directory-v1)
in LifeOS grants no workspace access. [Workspace links](workspace-links.md)
still control access between jobs and code.

Use **Manage sectors** to rename, move, archive or restore. The name and order come from LifeOS. These edits leave workspace names, drafts and project links alone. Archive blocks new links and filing. It keeps existing access and scheduled work. Restore puts the same key last.

A lost reply offers **Retry edit** for the same request. A conflict keeps the draft for review against the latest list. After a link fails, retry the link. Older hosts still offer the six existing choices. See [directory v1](work-lifeos.md#sector-directory-v1).

Sector rollout is separate. Before relying on file access checks for old
mail, follow LifeOS `docs/SECTORS.md`. Audit each owner on a copy and run
`internal.sectors.indexMailFiles` for that owner, passing the returned
cursor until `done`. Only fixtures have exercised this step.

## 1.0.524 trial and rollback

The rest of this page records the retired pilot. These steps apply only to
1.0.524. [Pilot notes](one-docket-pilot.md) describe the original checks.

- For a [linked task](workspace-links.md#one-docket-task-handoffs),
  keep an uncertain start pending until the original host confirms it.
  Outbox approvals still apply.
- [Read marks](read-and-unread.md) use the update time the reader saw and
  the host's `unreadVersion` when present. Hosts without `readAt` use local
  marks. Preview and Review later leave the read mark alone.
- [Phone links](ios-client.md) use `tempcode://` with native IDs. Recheck the
  host, Work job and sector before opening a task. A result link needs
  `reviewPins` and the exact available event. Older hosts can still open
  thread links. Links carry no draft text, file paths or permissions.
- Returning from [Away](away-from-computer.md) opens nothing. Older hosts
  keep inline records. Providers without `note_decision` keep their report.
  A supporting host keeps the thread's quiet setting until a send or queue
  request updates it. Switching off changes it on the next such request.

## Try the pilot

Choose a Work workspace with a sector on a connected computer. Open Tasks directly or through Pages. On a task with a thread, use **Open thread**. Tasks uses its existing link and thread opener. Nothing in the frame starts work. Leave a reply unsent, switch workspaces and come back. Repeat with a new chat draft. The same pane and text should survive turning the switch off.

The top row keeps the current workspace in view. More workspaces lists the rest. Linked copies offer a computer choice when the native path reader can distinguish them. For identical paths the row offers only the copy that reader resolves. A shared project draft on another computer stays there. Arrow keys, Home and End move focus in the row. At narrow widths Activity shows the native navigation and Pages includes Settings. A native shortcut uncovers its destination. Zoom and full screen keep the current view open. Back, Escape or Cancel stops a pending lookup or thread open and leaves the current page in view. Before a delayed switch takes effect, the frame checks the computer, folder owner, project and draft again. An offline choice keeps the current screen open and offers Retry for the chosen computer. On startup, only the same local or web connection can resolve its temporary address. Back during a theme change cancels that choice and keeps the current page in view.

## Workspace activity

Tab reaches each section and its list once. Up and Down move between rows and saved results. Right expands a batch and Left folds it. Home and End reach the ends of the list.

The sidebar shows the first 40 top-level threads in each section and the selected top-level thread if it falls outside that page. Counts include the rest. **Filter activity by title** searches all top-level titles when a section has more than 40 threads. **Show more threads** adds 40 and moves focus to the first new row. Folding a section or switching to the native sidebar releases its forecast requests.

## Overview

Open **Overview** in the top bar. It starts in Workspaces and remembers the last view on this device in `docket.overview.view`. The other controls stay with the open window. Away history has its own slot in the same bar.

- **Workspaces** groups threads by workspace. Select a heading to fold or expand the group. The sidebar counts each batch once. Overview counts children in place when you expand a batch. Select the thread count to expand nested batches in any view. Each child keeps its own host, model, saved results and estimate. Global Chats and Work Chats stay separate.
- **Catch-up** lists results first, with ongoing work beside them on wide screens and below them on narrow screens. The time range limits finished results and keeps ongoing work in view.
- **Inspector** shows details beside the list when there’s room. Use Info to inspect any row.
- **Timeline** shows elapsed time as a solid bar and the forecast as stripes. A dot marks a finished thread. Scale changes the axis without filtering the list. When the axis crosses midnight, both ends show the date.

All four use the same workspace, time range, search, sort and filter. Search matches words across titles, steps, workspace, project, model name or ID and computer. Counts cover all matches. Search and Review later list matching children directly. Overview starts with 100 matches. **Show more threads** adds another 100. Running, Unread, Waiting, Needs you, Finished and Review later can overlap. An unread result can also be finished and saved.

Click a row or press Enter to open the full thread. Info or Space previews it without marking it read. A queued child shows its title, computer and status until its thread starts. In a preview, **Mark read** applies to the observed update. **Review later** saves an exact host event when a connected owner supplies one. A saved thread can have several results. The filter opens its newest available save. Each result in the preview opens its own event. Remove clears only that save. See [Read and unread](read-and-unread.md).

**Previous result** and **Next result** follow the list’s order when you first opened a thread, even if new results arrive. The return line names the thread and shows its rank among all matches. To reach the next page, go back to Overview and choose **Show more threads**. A saved result keeps its exact computer, workspace, thread and event. If the Mac opens only the newest messages first, the jump waits for older messages to load. **Back to Overview** or an unhandled Escape returns to the list at the last thread you viewed. On small screens the button reads **Back**. Editors, menus, dialogs and text composition take Escape first.

The list keeps its view, search, filters, sort, time range, folded workspaces and expanded batches. If a matching thread moves below the loaded pages, Overview keeps that thread in reach without loading the intervening pages. If reading clears a row from Unread, the next surviving row takes its place. If none follows, focus moves to the preceding row, then to the first new row or the empty list. Back again returns to the original workspace, draft or Work page. If it’s unavailable, retry or dismiss the error.

`features/overview/navigation.ts` keeps the ordered references, index and scroll offset for each frame. The `returnControls` slot updates the index when the native pane opens. `navigation/overviewCaller.ts` keeps the calling route and recovers an item that a Work page already consumed. A hidden Overview releases its forecast requests. If Overview opens before its provider or view loads, the frame keeps the native list through that visit and any Back to Overview. The next fresh visit picks up the full view.

## Pages and favorites

Open **Pages** from the top bar. Type a name and press Enter to open the first match. Mark all read needs a direct press. Escape closes the directory. From Chats or Code, choose a job by name, then a page. Each job appears once across all its copies. This works even if the job has no project or chat. The directory lists the job’s own Projects separately from **All projects**, Today, Review and Outbox. Search for Meeting or Scheduling to reach Agenda. Choose an event there to prepare or follow up, or use Agenda’s Scheduling control.

Workspaces start with Mail, Tasks, Agenda and Messages. On a wide screen the top bar shows the first four available favorites and puts the rest under More favorites. On a small screen use Pages. A Code thread with a checkout and room for its panel can open Changes. The Work switch on each computer controls which jobs appear. A page keeps its own sign-in, account and access checks.

The native shortcuts and directory work without a shared layout.

On a Work page, **Beside thread** shows the job’s current single-pane chat when the content area has at least 866 pixels. Narrowing the window, changing pages or choosing another tab ends the split. Thread closes the page. Read marks follow the visible chat or its displayed child until another view covers it. The same pane owns the reply throughout. Mail keeps its draft, Files keeps its tabs and Agenda remembers its day and view through their existing stores.

The frame loads `oneDocket/features/pages/entry.ts` into its Pages and favorites slots. `directory.ts` reads the Work view and place registries. The controls use the frame’s native routes, the shell’s utility actions and the existing Changes panel. `App.tsx` checks the selected tab against `beside.ts` before it exposes a pane. The split choice stays in this window.

Run `NODE_ENV=test bunx vitest run src/renderer/src/oneDocket/features/pages/Pages.dom.test.tsx` for the directory, return state, split and shortcut checks.

## Code and state

The computer picker, top row and native rail share the same computer check and Retry action. They keep the chosen computer and workspace together through a theme change or thread load. Only their own threads and drafts qualify, even when two computers share a folder path. At the last step the frame checks the owner again. Search, Space preview and moving focus to another pane cancel a pending open, including a task link still loading its thread. Work skips saved pages and events tagged for another computer or sector. On return, Tasks uses its latest sheet selection, including a sheet the user closed. A new selection updates the current history entry. Back returns to the sheet after Open thread and to the list after dismissal or a failed link. A task that leaves the list clears the sheet without cancelling a pending open. Refreshing a computer preserves each existing folder’s position. An empty visit saves its computer and workspace IDs in the window layout. The window also keeps the owner for editors and project tabs. A focused session identifies its own computer. A computer with no workspaces opens a loose chat in Chats. Work waits for that computer before reading or updating its page. Turning the frame off clears the selection guard, and the old layout ignores saved frame owners. A rename updates the label. At relaunch the saved copy takes priority over other computers at the same path, even if it answers last. When you turn the frame back on, the active pane identifies its computer again. Selecting a tab or workspace on another computer changes the owner even if the path is the same.

New thread and both split shortcuts (⌘D and ⇧⌘D) check the computer, workspace and project before they focus or create a draft. A linked project needs exactly one matching copy on the chosen computer. If a copy goes missing, choose another workspace or wait for it to return. With no saved layout, startup opens a recent folder’s draft only when the folder has one clear owner. Otherwise the window opens Chats without writing a draft. The first send checks the computer before submission and again before creating a thread. The native draft keeps its words and attachments until the host confirms creation. A refused send returns the words and context chips to the open composer. Text typed during the wait stays with the draft. The first send keeps its chosen computer even if you turn off the frame. Filing a draft moves its record and sets the next New thread destination, including No project. An archived or explicitly deleted project leaves the selection. Its workspace can reopen empty. A project card can still open a linked thread on its own computer. A split follows the focused thread, including the pane left after closing its sibling. Choose folder can register a new folder on the chosen computer before it moves a blank draft. A failed request leaves the draft in place. An editor remembers which workspace or Chats opened it, even for project checkouts. Closing the only file in an empty job returns to the job. Back skips tabs whose workspace is unavailable and keeps them open. The frame refuses duplicate workspace IDs because native Work resolves those by ID alone. If Back cannot open a page, Retry keeps the original Forward history.

All paths below start at `src/renderer/src`. `App.tsx` mounts `oneDocket/frame/Mount.tsx` beside the existing shell. Both layouts keep the same pane tree, Work hosts and native actions. Only the enabled frame loads its feature modules. Switching off removes their listeners, releases stores and restores the native navigation. A slot that throws while rendering falls back to the native control.

- `oneDocket/navigation/routes.ts` defines Route v1. Use a host and native workspace, project or session ID. Global and Work Chats have null targets. Workspace chats require an explicit null project. An explicit native destination takes precedence over memory.
- `switch/places.ts` keeps the current page visible until Chats commits. A link from Today, search or Back opens the requested page without creating a tab. The top row and rail restore the saved Work page and its valid thread on the same computer. A page link may reuse an open tab in that workspace. If none is available, closing the page shows New chat. The frame selects or parks the pane before a link starts loading Files or Scheduling. An empty active tab ID parks all tabs. Back and Forward record the empty workspace and its computer. Closing Settings after switch-off or reloading leaves that workspace open. The previous pane keeps its draft and gets no read marks until you return to it. Back follows a linked tab to its own computer. Files in an empty job use that computer’s project or the job folder. In either layout, file links and diffs in an empty workspace open an editor tab without starting a chat. Filing a draft under Another job checks the destination computer and folder before moving its record and session. A successful move cancels older navigation. An unreachable copy leaves the draft where it was. The composer stays focused. After a relaunch, returning to that workspace checks the remembered draft ID and computer before reopening it, even under a saved page. A file lookup that finishes after you change tabs or workspaces leaves the new tab alone in either layout.
- `navigation/native.ts` checks the selected copy, registry, Work switch and view at the press. A page goes straight to the native Work view. A normal visit tries the last page, thread, editor or draft, then the existing landing rule. Missing copies stay unavailable. Unsupported hosts can use a verified native copy. A cold thread link asks the native store for metadata and checks the owner before opening.
- `navigation/usePlaces.ts` keeps the last place in `docket.oneDocket.places.v1`, up to 64 workspaces per window and eight windows. A new window inherits the last saved window’s places until it records its own. It stores IDs, including tab and pane IDs, and the selected page with its item. It never stores content. The native [Back and Forward trail](navigation.md) and [Work return records](work-return.md) still own history and page state. Push uses the native recorder. Replace changes the current visit. Restore can move back to a matching visit while retaining Forward.
- Overview and compact Activity suspend local and host read marks, including Work messages. Panel commands still target the native pane. A new choice cancels an offline retry or a delayed thread open. On return, the frame checks that the focus signal names the destination before resuming host marks.
- The composer, project draft store and native tab layout own unsent text, picks, files and pane state. On reload the draft ID finds its original record. The active draft recovers its title, Master choice, type and rules before the writer starts. Snapshot hydration retains matching checkout metadata until native startup clears legacy checkout pins and any provider session tied to the old worktree. Work Chats and global Chats keep separate drafts even when both use the home folder. The saved home folder (`~`) keeps global Chats selected on relaunch. Only older layouts with no folder infer one from the focused pane. The top row uses the native rail’s list so locally archived workspaces stay hidden. With One Docket on, a workspace switch and a thread open keep drafts with content or picks, including a context chip on its own. Native cleanup can reclaim untouched starter tabs once you select a different tab. The frame never sends, archives or copies a draft.

## Add a feature

Use `oneDocket/features/<id>/entry.ts`. The enabled frame discovers these paths with a lazy glob in `ports/useFeatures.ts`. Export a default object that satisfies `Entry` in `ports/index.ts`. Each UI entry has `version: 1`, its directory name as `id` and a `slots` object. Each slot is a component taking `{ ports: FramePorts }`. Keep state in the owning feature. Avoid edits to the frame or another feature's registry.

| Entry directory | Owned slots |
| --- | --- |
| footer | footer, chatPicker |
| pages | pages, favorites |
| sidebar | sidebar |
| overview | overview |
| returnControls | returnControls |
| awayHistory | awayHistory |
| search | search |

Use `ports.getRoute()`, `navigate(route, mode)`, `openThread(ref, anchor?)`, `preview(ref)` and `back()`. A hidden Overview stays mounted once visited. Check the route before requesting activity. Pass visible thread refs to `ports.interest(refs)` and call the returned cleanup when the list changes or hides.

Data entries export `{ version: 1, id, connect }`. The store provides `getSnapshot`, `subscribe` and `dispose`. Activity receives the union of visible refs. The frame joins [activity](etas.md) by host and native IDs. Optional results supplies `set` for one observed event, identified by host, session ID and sequence number. A missing provider is null. Keep shared writes unavailable while it is absent. The loader ignores unknown directories, old versions and foreign or duplicate slots.

Focused tests live under `oneDocket/{frame,navigation,ports}`. The Tasks test uses an isolated task client and the native thread port. The desktop setting and tab sweep have separate tests in `surfaces/settings` and `stores`.

## Mac development check on 7b634f86a

An isolated Electron window on the same Mac used 1,004 synthetic threads and eight workspaces. Three alternating launches per layout gave median process-to-first-paint times of 1,254 ms in the previous layout and 1,221 ms with the shell. The host logged first paint. This small sample uses warm Vite assets and says nothing about packaged startup.

At 1,440 × 900, switching the same two native thread tabs took a median 78 ms in the previous layout and 84 ms with the shell over 12 switches each after two warmups. The probe waited for the target pane to become visible and then one more frame. Before the CSS fix, focus changes repeatedly made Chromium recalculate styles for nearly 9,000 elements. Keep relational selectors off the window root, including at narrow widths.

In a separate check, opening event 24 from Review later reached the right message after the first 60 of 100 events loaded from the end. Back restored the filtered Timeline and row focus. One return took 120 ms to show the row plus one frame. This is a single observation. The earlier browser-only footer figure measures a different action.

The window checks covered 320, 761, 820, 864 and 1,440 px, emulated touch and reduced motion, a long workspace name, keyboard paging, Away history, the native sidebar and Pages → Notes. Focused tests cover offline hosts, nested batches, Work pages and remote history. This run used no live remote account, physical touchscreen or installed app.
