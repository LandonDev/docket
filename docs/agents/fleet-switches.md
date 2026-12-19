# The fleet switches: one click for every thread of a scope

Archive dormant threads opens `chrome/ArchiveDormantDialog.tsx` from a
workspace or project in both shells. It shows each type present, all
checked. The verb counts selected roots. A master counts once, separate
from chats. The per-type shortcuts still take one press when several types
qualify. `lib/threadStripModel.ts` picks dormant roots and spares the
focused tree and its enclosing masters. The host checks again with
`session.archive` and `dormantExclude`. A dormant archive takes a whole
settled batch or leaves it alone. A single protected member, even one
under a sub-master or on an offline computer, keeps the whole batch.
A plan with a build can go with its master. The host leaves already
archived members alone, including ones on another computer. If any
selected roots stay, the window shows the count once.
Direct archive and restore follow [Master threads](master-threads.md).
Every thread archive keeps all resources, even from an older client.

Pause all, Resume all, Stop all and Archive done sit beside Mark all read in
a project's menu (rail row and project header; on a project linked across
hosts they act on every copy, one `session.batch` per host), a computer's
menu on the Computers place's Overview (surfaces/computers/ComputerMenu.tsx:
that computer's threads, and with two or more computers an "Every computer"
submenu over all of them, the `all` scope), and the Threads menu for
everything; a project card in the
workspace column offers Pause all, Resume all and Stop all over the project
and its linked copies (the `projects` scope, `ids` of every copy), its
archiving staying Archive dormant. A master's board selection, on the
desktop and the phone alike, runs three of them — Pause, Resume, Stop —
over the rows he selected (the `threads` scope: the threads by id, with no
words of its own in the confirm, "Pause 2 running threads?"; a thread
whose host this window's key may not operate is left; the bar is
master/SelectionBar.tsx, docs/LAYOUT.md "Master", "Selection"; the phone's
`SelectFoot.actions`, MasterView.swift). One Docket's tab runs all four
over its whole workspace through the same scope with a `name`: the ids of
the job's threads, its linked repos' and a master's batch, fixed at the
press, and the confirm says where ("Stop 2 running threads in Shop?";
`tabScope`, oneDocket/features/workspaceMenu/actions.ts). The rows sit in
the tab's menu and in Thread actions at the head of the side column. Archive done is not a selection
switch (I R14-S1, R15-S1): it is the batch's whole-list act and lives in
the board's Batch actions menu alone (`batch.archive`), where its count is
the host's eligibility list. Roots only, subagents follow their parent; a row with nothing to
act on is disabled. The rules per row and the toast line are
`src/renderer/src/lib/threadBatch.ts`, the confirm copy with its live count
`lib/threadBatchCopy.ts` (out of the first paint; both unit-tested); the
confirm is red for Stop alone: archiving loses nothing, since A BATCH
ARCHIVE NEVER DELETES ANYTHING (I R15) — a thread's worktrees, simulators
and dev instances are removed only from its Resources, by name;
the menus' rows are `threadBatchMenu.ts` (Stop all in the menu's ink, not red: only its confirm's verb is); the dialog and toast are
`chrome/ThreadBatchDialog.tsx` and `chrome/ThreadBatchToasts.tsx` (a sonner
toast per batch, through `chrome/toastSync.ts`). Pause,
Stop and Archive confirm; Resume and Mark all read do not. Pause all's
confirm says one line everywhere it is asked, the rail's switches and a
master board's ⋯ alike (`PAUSE_ALL_BODY` in threadBatch.ts, "Each turn holds
where it is, until Resume all."); Archive done's menu row reads "Archive
done…", as the board's does. The server side
is `session.batch {action, ids}` (operate; an older client's `cleanup`
rides in and is ignored), answered by
`SessionRegistry.batch` through `src/main/server/sessionBatch.ts`: ids
mapped to roots once, the existing per-session calls four at a time, every
id answered. `unqueue` is the half of a Stop whose confirm counted threads
as waiting in the queue ("remove 1 from the queue"): the host takes each
out only while it is still queued, or paused as a queued row, with no
start in flight, judged and done in one synchronous step
(`leaveQueueOnly`, which cancels its owed start), and one that has
started, or whose start is claimed while its row still reads queued
(`kickoffs`), is left running and answered in `failed`
(`QUEUE_LEFT_BEHIND`), where a plain Stop interrupts the turn it is
becoming. It is an action of its own and not a field on `stop`, so a host
or relay from before it refuses the request; a field would have been
dropped and the turn stopped. Stop itself is as it was. The phone's board
selection sends `unqueue` for the threads its confirm counted in the queue
and `stop` for the rest (`BatchShown.queued`), and so does the desktop for
every scope: the confirm keeps the ids it counted as queued beside the
ids it counted (`ThreadBatchDialog`), and `runThreadBatch` splits a Stop
into the two orders (`stopOrders`, lib/threadBatch.ts; one notice for the
press; with no confirm behind a run the store's word at that moment
splits it). A host from before `unqueue` refuses that half whole and its
threads are named in the toast (sessions-queue-only-stop.test.ts,
threadBatch.test.ts). Two more actions are the limits strip's presses and no menu
row (`continueLimit`, `continueAsFallback`: of the ids given, the threads
stopped on a usage limit go on, as they are or as Opus 5.5, each thread
given answered itself, not its root; `runSessionBatch` hands each root the
ids given under it;
docs/agents/provider-traffic.md "The limits strip"); the renderer sends
them through `batchOver` in lib/threadBatch.ts, the fan-out every fleet
switch uses, and their toast reads "Resumed 3" or "Resumed 3 as Opus".
The host takes a thread only on room it can vouch for, the same verdict
as its own resume (`roomRead`: a read from the provider after the stop),
and his press starts the night's count over for the threads pressed and
what is under them, never for a sibling. Pause and Resume reach a thread
stopped on a limit too: the pause makes its stop his, and his Resume of
the tree gives back what the pause found (`unpaused`): owed again, or
given up as before, with nothing told twice. A night's tries are each
thread's own, three per thread.
No archive here removes a
resource (round 15 took the clean-up checkbox out everywhere): removal is
the Resources dialog's alone, row by row. Proof:
`bun run script:e2e-thread-batch`. docs/box.md "The fleet switches". The
phone has the same rows in its host and project menus
(ios/TempCode/Sources/Shell/FleetSwitches.swift over the client package's
ThreadBatch.swift, the rules and copy ported with tests mirroring
threadBatch.test.ts), one `session.batch` per host.
