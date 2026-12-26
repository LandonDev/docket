# The shape that scales: many threads exist, a bounded number run

docs/box.md "The shape that scales" has the before numbers, each step's
proof and the sizing rules; the pieces, by name:
- `doctor.profile` (admin): an in-process CPU profile of the main process
  into `<userData>/logs/profiles/`; Help → "Profile the Host for 10 Seconds" on
  the Mac, `tc-local doctor.profile` on the box; read it with
  scripts/profile-summary.ts, the stall log with scripts/stalls-summary.ts.
  `currentLag()` and `untilLoopIdle()` in stalls.ts are what the lane and
  the host's own jobs read.
- `session.focus` and the lanes: "The interactive lane" above.
- What a read of a thread costs. `registry.get(id)` decorates the row (its
  status words, its background work, its tree), and until 2026-12-22 a
  watching master's decoration read its whole batch: `batchReason` asked the
  engine's `get`, which lists the members, which decorates each thread of
  the batch (210 for one status line), each with its runs' places read from
  disk and a store read for whether it had finished a turn. A 60 s profile
  of the box that morning, at 16 threads at work, had the loop busy 41% of
  the time, 17.7 s of it in `decorate`, 11.8 s of that from the run record
  alone (docs/box.md "A busy box still answers"). The rules since:
  a reader that needs what the row itself holds (scope, link, project,
  master, archived, title) asks `registry.rowOf`, never `get` (the batch
  engine's `stored`, the run record's `runFence`); a watching master's line
  comes from `Batches.reasonOf`, the block and the running step with no
  member listed; `hasCompletedTurn` keeps a yes; `RunWatch.sourcesOf` keeps
  the places of a run it does not watch for `PLACES_HOLD_MS` (5 s); a far
  batch's list is read once per starter. Guards: batch.test.ts "what a
  watching master's line costs", sessions-liveness.test.ts "decorated
  without its batch", run.test.ts "judges a fence from the stored rows".
  Whether ONE batch is open is `Batches.batchOpen(id)`, never
  `openMasters().includes(id)`: an expected-time look asks it twice, and the
  whole list decorated every thread of every open batch each time. `open`
  answers from the row (a phase, the end armed, a step running) before it
  lists a thread (`registry.hasBatchChildren` says whether there is one, none
  decorated); guards: batch.test.ts "what `open` reads", engine.test.ts "a
  look at one batch lists no other batch's threads".
  What is left, by the same measure: the engine's `review` still lists (and
  so decorates) the batch once per burst of a child's changes, `open` does
  when its row does not settle it, and the expected-time look (`eta/host.ts`
  `outlookOf`) lists its own batch each time.
- Checkpoints are the host's (src/main/server/checkpointTurns.ts): every
  send refreshes the baseline (`CheckpointStore.ensure`: one `git status`
  listing per send, none per path; a path that became dirty between turns
  is the person's, snapshotted, never claimed by the settle's sync, never
  undone, and shown only once a write tool edits it, when Undo restores
  their bytes; the bytes of 500 are kept, and a path past them is written
  down as `skipped`: never claimed, never undone, counted in the status's
  `left` once the agent changes it; a send git gave no whole answer to leaves
  the manifest `complete: false`, and nothing new is claimed or undone until
  one does; one sent outside a repository says `outside`, and a repository made
  in that turn gives a sync nothing to claim; a file HEAD has not is removed
  only if it is `made`: known not to have been there at the send, whose `there`
  holds a number for each name git's list leaves out (checkpointNames.ts;
  past `MAX_NAMES`, or with no whole answer from git in `ignoredAsk.ms`, none is
  known and every new file is left), and holding no file of
  the person's, moved, else left and counted; one git never lists needs
  `CheckpointTurns.look` as well, before the tool's write, which Claude's hook
  alone waits for, `LOOK_MS` at most; what the person changed since the last
  settle (`marks`) is read again at the send, as theirs, and left by an Undo
  before it (`isFree`; as a turn begins that no send began, `woke` notes which
  known files stand as the settle left them, by `lstat` alone: a change in those
  is the turn's, one in any other is left and counted); a folder is never removed, nor a link written through; and
  whatever its plan is wrong about, Undo first copies all it will write over
  or remove, what was staged, and the baseline's bytes it does not put back,
  into `undone/` in the data folder, or changes nothing: undoCopies.ts; a file
  that changes while they are made is passed by, counted, and keeps its part of
  the checkpoint), a
  settled live edit costs a set lookup (a baseline path's is a no-op), a write tool's complete call (Edit,
  MultiEdit, Write, NotebookEdit) touches the path its input names the same
  way (`writtenPath`; the Edit tool writes through a temporary name and
  renames it onto the target, so the checkpoint never depends on what the
  watcher saw), the mid-turn flush writes only paths on disk and the settle
  forgets a path neither HEAD nor the disk has (made and removed inside the
  turn, or the tool's temporary file whose edit settled after the turn),
  a turn's settle writes the manifest and syncs once and pushes
  `checkpoint-changed`; status, undo and keep take a sessionId only. The strip above the composer
  (chrome/SessionReview.tsx) is their only control, and its Undo confirms.
- A thread's pane tells `loading`, `slow` and `failed` from empty (the
  store's `load` phase, request deadlines and retries in
  lib/connection/transport.ts and link.ts); empty is the host's word
  (`load.empty`: loaded with no persisted row), never a page that folded to
  nothing, and a fetch in flight is joined only by the owner it was made
  for (docs/TRANSCRIPT.md "A fetch belongs to its owner"). A tab restored
  at boot is the store's thread, never a layout stub's: `loadSession`
  answers the store's session when the active pane's first load fails
  (the host's socket not open yet) and the pane retries, and
  `sessionStore.mutate` gives a stub (born of `newSession`, no `status`)
  for a thread the host has named the meta's fields, so a restored master
  keeps `isMaster` and opens on its board (store.test.ts "a layout stub
  for a thread the host has listed", sessionStore.test.ts "loadSession
  when the host is not connected yet"). `ensureMeta` asks the owning host
  first (the entry's, a mirror row's, or a named host), then only
  connected hosts, once each with retry off; past a 300 ms window a tab
  opens a provisional entry the meta fills whole or that reads `gone`, and
  a pane whose thread is gone shows "No longer on <host>" with Close tab
  and Open archived (`SessionGone`); the new-chat screen is a project's one
  remembered draft (lib/projectDrafts.ts, keyed like the strip order, never
  a chip, opened by every New thread path through App's `openProjectDraft`;
  lib/firstSend.ts holds the draft and ignores a second Enter while the
  host creates the thread. On reload the draft writer drops records for
  threads the host already created, so sent words stay out of the field. If
  the host refuses, the sending pane gets its words, chips, files and picks
  back. Later input stays after them and focus stays where he put it.
  The tab sweep keeps a draft with a chip or attachment, even before
  the field saves it. Plain text still returns from the project record.
  Its draft row's "Name this thread" field (chrome/DraftTitleField.tsx, 80
  characters, kept on the record as `title`) is the thread's title from the
  first send, `session.create { title }`: a title that is no placeholder
  (src/shared/placeholderTitles.ts) is never sliced from the message nor
  replaced by the generated one, and an empty field leaves both as before;
  the phone's New thread sheet has the same row;
  coming back to a project, a workspace or the home takes one rule,
  `landingOf` in lib/projectLanding.ts: the newest root that runs or needs
  you (a batch thread's master on its board), else the newest unread (the
  rail's rule), else the newest unarchived root at rest, else the draft
  only once nothing unarchived is left; never an archived thread, and no
  remembered thread or open tab outranks it),
  and the host archives empty placeholder threads a day old at boot
  (`archiveEmptyThreads`); the board under Search, Inbox, Notes,
  Accounts or Settings is parked (`.board-parked`), never display:none.
  A provisional entry resolves on its host's word, never as a draft
  (`resolveProvisional`: the archived sets, owner first; `gone` only once
  the owner listed and answered; `settleDrafts` skips it), and a saved tab
  whose thread existed (`persisted` on its layout stub, or a titled stub
  saved before the stamp, `isPersistedStub`) that no host answered for at
  launch restores as one (`restoreProvisional` in lib/sessionStore.ts)
  carrying its title and place. The host refuses `session.events` for an
  id it shows no row for (`unknown session: <id>`, wire.ts
  `sessionEvents`), which the store reads as `gone` with the meta out of
  the lists. The new-chat screen (`EmptySession`) is a draft's alone; a
  thread its host holds with no rows shows the composer under one muted
  line (`NoRowsLine`: the failure summary, else "No messages yet"). An
  `adopt` loads like any open unless this window created the thread empty
  (`{ created: true }`: a draft's first send, an appshot chat). Delete
  keeps the window on its project (lib/threadDelete.ts `planThreadDelete`,
  decided from the layout before the delete, since `session-removed`
  lands ahead of the answer): the neighbour chip takes the thread on
  screen's place (`deleteNeighbour`, Archive's rule without the outside
  chip), else another tab of the project, else the project's empty
  screen; a split loses only the pane.
- `batch.board { masterId }` (read): the master board's one answer;
  "Master threads" above.
- The gateway's byte path runs in a utility process ("Provider traffic"
  above); the route scope carries the model, so no body is parsed.
- Stats off the loop: `aliax:stats:get` ran the Stats bundle (a dozen
  synchronous `node:sqlite` aggregates over 30 to 120 days, queries.ts) on
  the main loop, 3.2 to 3.5 s every other open once its 60 s cache missed,
  and the first open ran the index (indexer.ts: `statSync` per file, a
  per-line parse, prepared inserts) beside it. Both run in the stats worker
  now (`src/main/aliax/stats/statsWorker.ts`, a fourth main entry beside
  `gateway` in electron.vite.config.ts, a worker thread `statsService.ts`
  starts over `<userData>/stats.db`): `statsEngine.ts` is the index and the
  bundle over one connection (the bundle cached in the worker until it
  writes anything: an index pass, a usage sample, an app event),
  `statsHost.ts` is main's side (one bundle ask in flight shared by every
  caller, the progress mirrored, the samples and app events forwarded, one
  restart, then `unavailable`: the last bundle it gave, else an empty one,
  with the reason on `StatsBundle.unavailable`, which the Stats page says as
  one red line under its title; Reindex starts a worker left down again); the pages' three handlers
  and aliax.ts's usage sample and app event hooks go through the host, and
  main never opens stats.db. A headless host forwards none of them, so its
  worker never starts by itself: no window there can show the page. Proof
  `bun run script:e2e-stats-loop` (the box's real logs indexed twice, on the
  loop and through the worker, the loop's worst lag under each).
- `admission.get` / `admission.set`: the running cap; "Master threads"
  above. A thread inside `wait_for_agent` holds no slot, and a running
  thread's queued helpers start first (master-threads.md "The queue");
  `bun --preload scripts/lib/electron-stub.ts scripts/e2e-queue-helpers.ts
  --cap 6 --parents 12 --helpers 4` times a batch of roots and helpers on an
  isolated registry with a scripted harness (copy it into an older checkout
  to time the old queue). A thread's cost (descriptors, env, idle release, parking a quiet
  watch, the warm pool, the cgroup's room): docket-perf.md "A thread's cost
  on the host".
- Running-thread load on macOS and Linux (`scripts/bench-mac-running-load.ts`,
  isolated instance + loopback fake provider across rest, waiting, streaming and
  tool states plus a 1–80 thread curve): streamed pieces batch at 500 ms / 512 rows
  (`db.ts` `PIECE_FLUSH_MS`, `PIECE_FLUSH_ROWS`), deferred fold watermarks commit
  in one transaction every 10 s (`Store.putFolds`, `FOLD_LAND_MS`), the WAL
  checkpoint worker backs off to 1 s when quiet (`CHECKPOINT_IDLE_POLL_MS`),
  `ProcessGuard` filters unrelated desktop subtrees and batches macOS `ps -E`
  reads (`environBatch`, `GUARD_IDLE_TICK_MS`, skipping `own` and live harness
  pids in `warmMarkers`), Claude and Antigravity handles share one interval each
  (`sharedInterval`, `registerAgyQuietWatch`), `providerRequest` and its
  ticker skip redundant meta pushes for short requests (< 15 s) and turns whose
  activity is not Thinking / Waiting for the provider (such as tool-running or
  compaction), and macOS matches the box's 60 s idle release and watch park.
  (`threadCaps` stays Linux-only so inherited `GOMAXPROCS` / Bun caps do not slow
  agent builds on Macs.) On macOS, `admission.ts` samples whole-tree physical
  footprint via `top -l 1 -stats pid,ppid,mem` (with tree-summed `ps` fallback)
  instead of single-process RSS, keeps the `max(50%, 16 GiB)` desktop reserve
  unchanged with 200 MB (280 MB for Antigravity/Muse) unsampled footprint guesses,
  and bounds the default cap by `min(memoryCap, cores * 5)` (on a 15-core 24 GiB
  Mac mini: 40 unsampled / 75 once sampled on light trees, proven under 80
  streaming threads and 75 threads with 11 concurrent `vitest` runs at 11.8 ms
  max lag and 18.4 ms p95 frames; 70 on a 14-core 36 GiB MBP; 80 on a 16-core
  48 GiB MBP), while `kern.memorystatus_level < 10%` still pauses admission under
  memory pressure.
- A project switch: `bun run script:measure-project-switch`
  (scripts/measure-project-switch.ts, on the Mac: a TEMP_CODE_PROFILE=1
  build under a fresh userData, paired read-only to the box and revoked at
  exit, the named threads with the right panel on Changes or closed, a
  scratch workspace with N untracked files) prints click → paint, long
  tasks, React commit time, the Changes rows mounted and requests per
  click; docs/box.md "Measuring a project switch" has the table.

## Naming an archived thread

A window holds the live threads. A screen that names one it did not open (a mail's origin, a card's thread, a row of
the archive, a mention) asks for it by its id, so no name costs a whole archive:

- `useNamed(id)` reads and asks in one; `useWanted(ids)` asks beside a read done elsewhere; `sessionStore.named(id)`
  waits for the answer, for code that must decide on it; `namedBy(environmentId, ids)` asks one host (Search's hits).
- The ask is `session.list { archived: true, ids }`, 200 ids at most (`LIST_IDS_MAX`), one at a time per host with
  100 ms between them (`NAMES_REST_MS`), so a scroll through a long list gathers its rows. The host answers in pages to
  every window, so no turn of its loop holds more than a page: each thread with its family and master, and nothing
  the same caller's own list would not hold (sessionListIds.server.test.ts). The names land once a frame, after the rows.
  An answer that changes no row tells nobody.
- A chat asks for the threads its loaded rows mention in one go (`useRowMentions`, threadMentions.ts), so a
  scroll meets the names there already. Rows not loaded are not asked for.
- A thread that is here by its name alone is read by its id (`metaOf`, `useNamed`) and stands in no list: `metas()` and
  every hook over it, `childrenOf` and `threadsOf` leave it out, and `metas()` stays the same array when one lands. It
  joins them at once, and for good, when its archive is listed, its host speaks of it (a push, a list) or he opens it,
  which also lists that host's archive behind it. A reader that looks a name up in the whole list, or keeps by the
  list's identity what it read by id, takes `metasNamed()`; one that walks a change's `ids` reads each with `listedMetaOf`. The
  guard below lists both, a reason each (`PAST_THE_LISTS`).
- An id no host has is not asked for again until a new host joins or a host lists whole anew. An ask that failed goes
  once more after 3 s.
- A host that lists whole again (its cursor was too old, or it is another run of its server) is asked once more for the
  threads that parts on screen name (`hold`, by `useWanted`), held or not, and for the newest 200 named by a caller
  that is no part (`want`). The other rows it gave by id stay as they are and are asked for once more when something
  names them again: a search of last week costs a reconnect nothing.
- A host that does not say `list.ids` in its hello is asked for no name; `named` alone falls back to its whole archive.
- Opening a thread still lists the whole archive (`ensureMeta`, `listOpened`).

`threadReadsGuard.test.ts` (a row of the gate's guards) reads every function of the renderer that reads a thread by its
id: it asks, or it stands in `threadReadsList.test-support.ts` with a reason. A **door** is a function in another file that
reads a thread by an id its caller gives. The guard tells an exported one by itself ("(door)" on its line): put it in
`CALLER_ASKS`, or see that its reason holds whoever calls it. One that is no function (an object of readers, a prop) it
cannot tell: whoever writes such a door, or gives a door a new caller, adds it to `DOORS` and sees that the caller asks.
The guard does not see a function that asks for one id and reads another, nor a reason that is wrong. For those, `unaskedNames.ts` counts at run time the ids read, not
held and asked of no host, and writes one line to stalls.log, an hour apart at least, over reloads too:
`[renderer] unasked-names n=<ids> [off=<hosts not heard>] at=<file>:<line>:<column><…*<ids>,…`. The places are in the
built code, innermost first; read the asset of that build at that column. An unsent new chat and a pane of files or
terminals are no threads, and are left out (`installStallRecorder`).
