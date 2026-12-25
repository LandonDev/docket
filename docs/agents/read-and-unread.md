# Read and unread: the host's mark

- A thread's host owns its read mark: `sessions.read_at`, on the wire as
  `SessionMeta.readAt`, the thread's `updatedAt` as of the last time the
  person saw it on any client (0: unseen since it began, or marked unread).
  A thread is unread while `updatedAt > readAt`, the rule the desktop and
  the phone already ran on their own maps; the rules that are not about
  sync stay (only settled roots, nothing inside a master, `housedIds`; the
  thread on screen never). The mark is not an edit: it never moves
  `updatedAt` (src/main/server/db.ts `markSessionRead`, never back, never
  past the row). The column's add stamps every existing thread read, so
  the upgrade lights nothing; a thread made since starts unread.
- RPCs `session.markRead { items: [{ sessionId, at? }] }` (one call
  carries a client's coalesced marks; `at` absent = as the row stands) and
  `session.markUnread { sessionIds }`, both `operate` (a read key watches
  without moving them), relayed (`RELAY_METHODS`: a Mac thread read on the
  phone is marked on the Mac, and one read in a window on another of his
  computers too, over that window's lane through the box:
  several-computers.md "A window sees every computer"), in the phone's subset; the meta push carries
  the mark to every client, and the launch mirror keeps it with the rest of
  the meta. An older host sends no `readAt` and its clients keep their own
  maps.
- The desktop (src/renderer/src/lib/readMarks.ts, installed by
  stores/subscriptions.ts `installReadMarks`): the hosts' marks lie over the
  window's own seen map (lib/sessionSeen.ts `installHostMarks`), except the
  thread on screen, which stays the window's; the thread the person looks
  at (`FocusSignal.attended`: the focused pane, the window focused, the
  person present) is marked as its `updatedAt` moves, and every Mark all
  read path (`markSessionsSeen`, `markAllSeen`) sends too. Writes are per
  host, one request 1.5 s after the last mark and never more than 5 s after
  the first, held while the host's link is down and sent when it opens; a
  write not yet heard back covers its thread meanwhile. The window's
  own map stays one key and one form (`docket.tc.lastSeen`, `{id: ms}`,
  which an older app on the same userData reads), but a switch writes it
  once, `SAVE_MS` (250 ms) after the last mark and at `pagehide`, never on
  the switch's path; a mark held when another window writes the key stays
  over its read. The readers (the rail's marks, the Dock badge, the menu,
  the column) hear a mark only when it moves a thread across its
  `updatedAt`: an entry that moved without flipping is set in the snapshot
  in place, so a switch between two read threads recomputes nothing
  (sessionSeen.ts `settle`; the overlay names the threads it moved, and
  answers `markOf` and `updatedAtOf`). The phone
  (ios/TempCodeClient `Client/ReadMarks.swift` and `EnvironmentClient`'s
  `seen`): the same overlay and coalescing, written by `markSeen` while the
  app is in the foreground with an operate key. Tests:
  src/main/server/db-read.test.ts, lib/readMarks.test.ts,
  lib/sessionSeen.test.ts, the phone's ReadMarksTests and
  EnvironmentClientTests.
- **Where unread shows.** A thread's own row says it by its title's
  weight. A row that gathers threads says it with one 6px dot
  (`UnreadMark`, components/ui/status.tsx): a workspace row, after its
  diff in the slot the hover actions take; the Chats and Work Chats rows,
  before their state; a project card's name line, before its time, only while none of its
  shown lines is unread (one fact, said once: a shown line says it by weight). A
  row's rule is `rowUnread` (lib/sidebarRows.ts): a root past its read
  mark, settled (idle or done) or a master watching its batch
  (`unreadCanShow`, lib/threadStripModel.ts), never a housed one. A
  workspace reads every project and linked copy under it (`workspaceMarks`
  through `aliasKeys`); Chats reads the home's. The rail's marks are one
  `useSyncExternalStore` snapshot, made again only when a fact in `MARK_FIELDS`
  moved (`sameMetas`, lib/sameMetas.ts), and `shareMarks` keeps each unchanged
  row's object, so one thread's flip re-renders the one row
  (chrome/WorkspaceRowMarks.push.dom.test.tsx).
- **A master's batch.** Nothing inside a master is unread (`housedIds`),
  with one exception: a thread that joined the batch for work it did
  before (a Work chat's earlier starts, master-threads.md) and has not run
  since. Its master never heard that result, so the host marks it
  `unreported` (`SessionMeta.unreported`) and every client keeps its own
  unread mark (`hushed`, lib/workspaceSessions.ts: housed and not
  unreported). The master's row reads unread while it holds one: the
  Classic row (`cachedRow`), the project card's block (`masterBlocks`),
  the One Docket item and its tab's count (`activityRoots`), the Dock's
  count as that one row, and the phone's row (`ThreadGroups.group`).
  Reading the thread clears its mark as for any thread; "Mark all read"
  takes it; the overview peek's Mark read on a master reads the ones it
  holds. The host drops `unreported` at the thread's next turn start, so
  from then on its master speaks for it like any other member.
  Apart from those, the master is unread for four things only, each set on its host:
  1. A turn that his own message or steer started ends.
  2. It needs him (waiting on a question or an approval) or it failed.
  3. Its batch reached an outcome: done with its end steps run, blocked,
     or an end step failed (batch.ts `tell`). A stall and a host out of
     reach are reported to the master but mark nothing (`quiet`).
  4. It posts the summary he asked for (`post_status` with `summary`:
     sessions.ts `masterPosted`, through `markUnread`), whichever turn it
     posts from. A master posts at nearly every reply, so a plain post
     marks nothing (until 2026-12-20 every post did); its line still
     heads the board. A sub-master's is its own master's to pass on, and
     marks nothing.
  A child that completes a turn marks nothing by itself (until 2026-12-07
  it did, `watchMasterNews`): its report wakes the master, which decides
  whether he should hear of it. A child that errors or that the person
  stopped lights nothing here; its Failed reads on the master's row as
  before. Opening the master clears it like any thread, on every client. A
  child on another host is the same: its settle report still carries
  `completedTurn` (masterNews.ts, for an owner older than the change), and
  the master's host marks nothing from it. In the window a far child is
  housed like a near one: ids are raw across hosts, so a Mac child whose
  `masterId` names the box's master shows no mark and no count of its own;
  while the master's row is not in the window (its host out of reach) the
  child reads as an ordinary root (dockBadge.test.ts, sidebarRows.test.ts;
  the host's rule in sessions-quiet-wakes.test.ts).
- **Quiet wakes.** A turn the app woke marks a read master nothing: no
  weight, no badge, no bounce and no notice. The app wakes it with a
  subagent's or the batch's report, a host restart's nudge, a background
  task's or monitor's notice, a scheduled wake-up and the notes reminder.
  The host knows who started each turn (src/main/server/quietWakes.ts
  `TurnBy`: `person`, `thread` or `app`; `registry.turnStartedBy`): a
  send stamps its writer (`by`, his own through `writtenByOwner`), a steer
  of his makes the running turn his, a turn the harness starts with no
  send is the app's, and a resume after a restart, a pause or a fixed
  error keeps the turn's own origin, read back from the log after a
  restart (`turnByFromLog`). While a read master works on a quiet turn
  its read mark moves with each change (`carryRead` in `notifyMeta`), so
  every client, the phone and the next boot see it read. A question, an
  approval or a failure ends the carry. The notifier's Done for a master
  goes out only for a turn he started, so the hub, the phone's pushes and
  every other sink follow the same rule. A message from another thread
  to a master is the app's news, not his. Plain threads keep their old
  rule: any turn's end is unread, since a turn the app woke there often
  holds the answer he waits for (sessions-quiet-wakes.test.ts).
- **The Dock badge** (macOS): one number, the rows that want the person on
  every host: unread by `rowUnread`, or a thread waiting on him. Each counts
  once, as the row he would open: a subagent as its root, a batch thread
  as its master (lib/dockBadge.ts `badgeCount`). The window reports it
  once every host has painted (`settledEnvironments`), so a launch shows
  the mirror's number and no flash; main shows the largest window's report
  and bounces once when it rises with no window in front
  (src/main/windows.ts `applyBadge`). A minimized window paints no frames,
  so the store flushes its pushes on a timer while the page is hidden
  (tcserver/store.ts `bumpSoon`); waiting on a frame there held the badge
  and the rail still until the window came back, as the Mac's live check
  found. Windows and Linux show none.

## One Docket

This describes the 1.0.524 pilot. The [current app](one-docket.md) always opens the classic layout.

The enabled frame follows the same roots, children and master rules. Both
the local map and the host follow the visible, attended pane. A preview,
a covered pane, an inactive window and a hidden document leave the mark
alone. The frame never samples a departing pane again. Mark all read
takes each selected thread's current `updatedAt` before queuing the batch.
It skips archives and threads housed under a master. A later update
therefore stays unread, even if a client reconnects before it sends.

Mark all read has three doors there and marks nothing by viewing. A
tab's menu and **Thread actions** at the head of the side column mark
the workspace's threads. Overview's **Unread** filter marks the threads
it lists, on every page: only a thread whose `updatedAt` is still the
one listed, with that stamp, and only on a computer in reach
(`oneDocket/features/overview/markRead.ts`). None has an Undo.

A cleared Needs you is a second mark the host owns
(`sessions.need_cleared`, `session.clearNeed`). It never moves the read
mark or `updatedAt`, and a read never clears a need. A new card on the
thread brings the need back
([One Docket](one-docket.md), "Clearing a Needs you").

An explicit `session.markUnread` increments `sessions.unread_version` even
when the thread already reads unread. The host includes `unreadVersion`
in the meta. The frame and phone echo it with each `{sessionId, at}` in
`session.markRead`. The host ignores a stale version. A client that sees
the reset drops its queued mark and holds off automatic reads until the
next visit. A master's summary and a routine can still flag news without
starting that hold. Older clients omit the version. Older hosts without
`readAt` keep the window's local map.

### Review later

The owner database stores only `session_id`, `seq` and the event time in
`review_pins`. Each host supplies its own ID. A save checks the exact
durable assistant message or turn-complete event in the hot or cold log.
It never follows a newer result. A missing event has `available: false`
and the owner can still remove the pin. A hidden source never appears.
The move module carries pins with the thread, keeps them hidden during
import and refuses a move to a host that cannot keep them. Read marks,
thread pins, favorites, approvals and Work's Review stay independent.

Hosts advertise `reviewPins`. A read key can call `reviewPins.list` for
`{revision, pins: [{ref, ts, available}]}` and hear `review-pins-changed`.
Send `{watch: false}` to stop listening. An operate key can call
`reviewPins.set({ref, saved, expectedRevision, operationId})` with
`ref = {host, sessionId, seq}`. Use the revision of that host. A successful
write and its receipt commit together. Replaying the same request returns
the original revision. A different request needs a new operation ID.
A conflict calls for a fresh list and an explicit retry.

The frame loads `oneDocket/features/results/entry.ts` only while enabled.
`ports.results.getSnapshot()` exposes `{version: 1, hosts, pins, changes}`.
Each host reports its state, writability and confirmed revision. Call
`set(ref, saved, expectedRevision, operationId)` on the provider. Show
confirmed pins separately from pending or unsaved changes. Reconnect and
invalidation refresh the list without replaying writes. Loss of access
clears that host's pins. Switch-off drops the watches and keeps host data.

Tests cover the store and moves in `sessionMoveModules.test.ts`, the
socket contract in `reviewPins.server.test.ts`, and the frame in
`features/results/entry.test.ts`, `readMarks.test.ts` and
`subscriptions.test.ts`. See `db-read.test.ts` for stale reads.
