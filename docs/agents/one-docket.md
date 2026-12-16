# One Docket on desktop

In Settings → General → Window, turn on **One Docket**. Turn it off there to return to the previous layout. Only the string `true` at `docket.oneDocket.enabled.v1` in this profile opts in. Missing, unreadable or malformed storage leaves the switch off. An import or render failure offers **Use previous layout**. If saving fails, the window can still turn the frame off.

## Try the pilot

Choose a Work workspace with a sector on a connected computer. Open Tasks directly or through Pages. On a task with a thread, use **Open thread**. Tasks uses its existing link and thread opener. Nothing in the frame starts work. Leave a reply unsent, switch workspaces and come back. Repeat with a new chat draft. The same pane and text should survive turning the switch off.

The top row keeps the current workspace in view. More workspaces lists the rest. Linked copies offer a computer choice when the native path reader can distinguish them. For identical paths the row offers only the copy that reader resolves. A shared project draft on another computer stays there. Arrow keys, Home and End move focus in the row. At narrow widths Activity shows the native navigation and Pages includes Settings. Overview lists up to 50 open threads until its full view registers. Space previews a row. Enter or a click opens its thread. Back or an unhandled Escape returns focus to the row. A native shortcut uncovers its destination. Zoom and full screen keep the current view open. Back, Escape or Cancel stops a pending lookup or thread open and leaves the current page in view. Before a delayed switch takes effect, the frame checks the computer, folder owner, project and draft again. An offline choice keeps the current screen open and offers Retry for the chosen computer. On startup, only the same local or web connection can resolve its temporary address. Back during a theme change cancels that choice and keeps the current page in view.

## Code and state

The top row and native rail share the same computer check and Retry action. They keep the chosen computer and workspace together through a theme change or thread load. Only their own threads and drafts qualify, even when two computers share a folder path. At the last step the frame checks the owner again. Search, Space preview and moving focus to another pane cancel a pending open, including a task link still loading its thread. A catalog refresh alone leaves the choice in place. Work skips saved pages and events tagged for another computer or sector.

All paths below start at `src/renderer/src`. `App.tsx` mounts `oneDocket/frame/Mount.tsx` beside the existing shell. Both layouts keep the same pane tree, Work hosts and native actions. Only the enabled frame loads its feature modules. Switching off removes their listeners, releases stores and restores the native navigation. A slot that throws while rendering falls back to the native control.

- `oneDocket/navigation/routes.ts` defines Route v1. Use a host and native workspace, project or session ID. Global and Work Chats have null targets. Workspace chats require an explicit null project. An explicit native destination takes precedence over memory.
- `switch/places.ts` keeps the current page visible until Chats commits. A link from Today, search or Back opens the requested page without creating a tab. The top row and rail restore the saved Work page and its valid thread on the same computer. A page link may reuse an open tab in that workspace. If none is available, closing the page shows New chat. The frame selects or parks the pane before a link starts loading Files or Scheduling. An empty active tab ID parks all tabs. Back and Forward record the empty workspace and its computer. Closing Settings after switch-off or reloading leaves that workspace open. The previous pane keeps its draft and gets no read marks until you return to it. In either layout, file links and diffs in an empty workspace open an editor tab without starting a chat. Filing a draft under Another job moves its record and session before the window follows. The composer stays focused. After a relaunch, returning to that workspace checks the remembered draft ID and computer before reopening it, even under a saved page. A file lookup that finishes after you change tabs or workspaces leaves the new tab alone in either layout.
- `navigation/native.ts` checks the selected copy, registry, Work switch and view at the press. A page goes straight to the native Work view. A normal visit tries the last page, thread, editor or draft, then the existing landing rule. The [catalog](one-docket-catalog.md) can group copies. It grants no access. Missing copies stay unavailable. Unsupported hosts can use a verified native copy. A cold thread link asks the native store for metadata and checks the owner before opening.
- `navigation/usePlaces.ts` keeps the last place in `docket.oneDocket.places.v1`, up to 64 workspaces per window and eight windows. A new window inherits the last saved window’s places until it records its own. It stores IDs, including tab and pane IDs, and the selected page with its item. It never stores content. The native [Back and Forward trail](navigation.md) and [Work return records](work-return.md) still own history and page state. Push uses the native recorder. Replace changes the current visit. Restore can move back to a matching visit while retaining Forward.
- Overview and compact Activity suspend local and host read marks, including Work messages. Panel commands still target the native pane. A new choice cancels an offline retry or a delayed thread open. On return, the frame checks that the focus signal names the destination before resuming host marks.
- The composer, project draft store and native tab layout own unsent text, picks, files and pane state. On reload the draft ID finds its original record. The active draft recovers its title, Master choice, type and rules before the writer starts. Snapshot hydration retains matching checkout metadata until native startup clears legacy checkout pins and any provider session tied to the old worktree. Work Chats and global Chats keep separate drafts even when both use the home folder. The saved home folder (`~`) keeps global Chats selected on relaunch. Only older layouts with no folder infer one from the focused pane. The top row uses the native rail’s list so locally archived workspaces stay hidden. With One Docket on, a workspace switch and a thread open keep drafts with content or picks, including a context chip on its own. Native cleanup can reclaim untouched starter tabs once you select a different tab. The frame never sends, archives or copies a draft.

## Add a feature

Use `oneDocket/features/<id>/entry.ts`. The enabled frame discovers these paths with a lazy glob in `ports/useFeatures.ts`. Export a default object that satisfies `Entry` in `ports/index.ts`. Each UI entry has `version: 1`, its directory name as `id` and a `slots` object. Each slot is a component taking `{ ports: FramePorts }`. Keep state in the owning feature. Avoid edits to the frame or another feature's registry.

| Entry directory | Owned slots |
| --- | --- |
| settings | settings |
| footer | footer, chatPicker |
| pages | pages, favorites |
| sidebar | sidebar |
| overview | overview |
| returnControls | returnControls |
| awayHistory | awayHistory |
| search | search |

Use `ports.getRoute()`, `navigate(route, mode)`, `openThread(ref, anchor?)`, `preview(ref)` and `back()`. A hidden Overview stays mounted once visited. Check the route before requesting activity. Pass visible thread refs to `ports.interest(refs)` and call the returned cleanup when the list changes or hides.

Data entries export `{ version: 1, id, connect }`. The store provides `getSnapshot`, `subscribe` and `dispose`. Catalog resolves native targets. Activity receives the union of visible refs. The frame joins [activity](etas.md) by host and native IDs. Optional catalogSync supplies shared snapshots and `apply`. Optional results supplies `set` for one observed event, identified by host, session ID and sequence number. A missing provider is null. Keep shared writes unavailable while it is absent. The loader ignores unknown directories, old versions and foreign or duplicate slots.

Focused tests live under `oneDocket/{frame,navigation,ports}`. The Tasks test uses an isolated task client and the native thread port. The desktop setting and tab sweep have separate tests in `surfaces/settings` and `stores`.
