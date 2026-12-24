# The interactive lane: the thread on screen goes first

- `session.focus { sessionId | null }` (operate): each socket names the
  thread its window's focused pane shows (`FocusSignal` in
  lib/tcserver/commands.ts, sent from SessionPane's focused-pane effect,
  null while the window is blurred or its person is away: locked, asleep or
  no input for 2 minutes, src/main/attention.ts over `app:attention`; again
  after a reconnect). The host's
  `FocusSet` (src/main/server/focus.ts) keeps the union across sockets,
  widened to subagents and a focused master's batch; a closed socket drops
  its own. `RunningServer.isInteractive` and the scheduler's `focused` hook
  read it. Beside it the socket names `shown` (the same pane's thread while
  the document is visible, whatever the window's focus or attention), which
  makes that thread's rows leave the push coalescer at once
  (`FocusSet.pushesAtOnce`); nothing else reads it.
- Requests sort into lanes (src/main/server/lane.ts): interactive (names an
  interactive thread, or the renderer marked it `lane: 'ui'`: send,
  approve, answer, stop, pause, resume, start now, archive, the fleet
  switches, or a `session.events` that says `shown: true`: the window asks
  for a thread on screen, its pane's or one he pressed whose pane is still
  mounting, before `session.focus` names it; the word picks a lane and
  nothing else, the fence and the key's capabilities are checked as for
  any ask, it widens no focus set, and an older host ignores it), bulk (project.changes, project.compare, git.diffStats,
  git.diffIndex, search.project, session.search, github.*, resources.remove,
  doctor.get, fs.watch, the deploy, publish and sync methods), normal (the
  rest). `checkpoint.status` and `commands.list` are normal: a window asks
  them on connect and focus, and they answer what the host last read at
  once, reading again behind it (src/main/server/heldAnswer.ts; a first ask
  waits 250 ms at most, then answers empty, and a thread's review strip
  hears `checkpoint-changed` when the read lands). In bulk they waited 108 s
  and 104 s at load 30 on 2026-11-23 (docs/box.md "Answers under load").
  `github.inbox` (the stored inbox, lane.ts `HELD_METHODS`) and every `resources.` method but `resources.remove` are
  normal too: a screen waits for them. `resources.listAll` is asked by every window at
  link-up, and the ledger answers from the live rows it keeps in memory until a write to the table
  (threadResources.ts `liveRows`, dropped by `write`, which every insert and update goes through). In bulk it waited
  up to 20 s behind a sync on 2026-12-21 for a read of under a millisecond. Two
  of them answer from a host cache, since the panels ask on every mount,
  focus and branch change: `github.prStatus` for 60 s per checkout and
  branch (concurrent asks share one gh child; the host's own PR and
  comment mutations forget the checkout, `invalidatePrStatus`),
  `project.compare` for 30 s per checkout, target and HEAD
  (`COMPARE_TTL_MS`), and `git.diffIndex` / `git.branches` for 3 s per
  checkout while the git dir's HEAD, index, reflog and refs have not moved
  (gitops.ts `gitDiffIndexCached`, `gitCacheTtl`; the host's own readers
  call the plain functions). No helper child forks from the main process:
  every git, gh, ps, ss and lsof runs from the exec broker's utility
  process (src/main/server/execBroker.ts, spawnBudget.ts; docs/box.md
  "The exec broker"), and the guard reads /proc on Linux (procScan.ts). attach() answers through
  `serve(req, sendFrame)`; the `LaneGate` runs bulk two at a time while the
  loop's mean lag is under 50 ms, joins a duplicate read (method and a
  digest of params, from any socket) to the one waiting or running, runs a
  write or fs.watch each in its turn (dropped if its socket closed first),
  and runs anything that waited 20 s, up to twice the bulk cap at once. What another computer's sync asks here
  (`SYNC_TAKES`) runs one at a time, a second only after its 20 s, and leaves the reads a slot. The
  path fence runs before the gate. `request.cancel {id}` (capability read)
  names a bulk read the same socket sent: its answer is never sent; once no
  socket waits on it, it leaves the queue, or, running, its signal aborts
  (requestSignal.ts; search.ts kills its git grep or stops its scan between
  files). The gate keys a read by socket and id, so another socket's id, a
  write, fs.watch or anything outside the bulk lane is refused and changes
  nothing; a socket that joined the same read keeps its answer. The window
  sends it when a newer query replaces an older one (`RequestOptions.signal`
  in transport.ts: Search's `session.search` and `search.project`, Find in
  project).
- Pushes: a socket's own focused thread's rows go at once; other threads'
  rows wait 33 ms, or 100 ms locally and 250 ms remotely while the loop
  lags (wire.ts `eventsWindowMs`). A thread's meta waits for its 100 ms window, the
  newest alone, and goes sooner only to keep the order the host made: ahead
  of that thread's own status row, and ahead of any push the coalescer does
  not hold (a board line, notes, a batch's state), which flushes what
  waits. One that is byte for byte what the socket was last sent for that
  thread is not sent at all (`PushCoalescer.unsent`: the registry says a
  root again for each move of a subagent under it). That memory is emptied
  (`forgetSent`) when an answer goes to the socket, since a list or a page
  may carry a newer meta than the last push, and when the socket's budget
  sheds a meta the coalescer had handed over (`shedMeta`); a thread removed
  or moved away leaves it. The stall log's `pushes=meta:<n>` counts metas handed to the
  sockets' coalescers (each meta once per socket), not frames: the box's
  `meta:234/14ids` of 2026-12-21 was about 20 metas made in that second for
  14 threads, each given to 8 to 14 sockets, and about ten `sessions` frames a
  second left each socket (wire.test.ts "a second of status pushes"
  replays it: 234 in, 11 frames carrying 78 metas out, each change on the
  wire within 100 ms; with board lines and status rows between them the
  frames are more and the metas no more). A socket whose send queue passes the
  backpressure mark sheds the unfocused session and event pushes (the
  replayable ones; control and peer frames stay) and tells the client to
  `resync` once it drained to half; one past 64 MiB is closed (1013,
  `SocketBudget` in wire.ts). A remote window's big content answers
  (`PART_METHODS`: `fs.read`, `session.events`, `session.rowBody`, the
  Work file and preview reads) go in 128 KiB parts behind every other
  frame, with at most 512 KiB of parts out that the window has not acked,
  each part checked against the credit by its own length (wire.ts
  `AnswerParts`, src/shared/answerParts.ts): a push or a small answer goes
  between parts, so the shown thread's rows never sit behind more than
  that, however much the tunnel buffers (cloudflared takes what the host
  writes and holds it, so the host's own unsent bytes undercount what is
  ahead of a frame). A thread's own order holds: while its page or row
  body (`THREAD_METHODS`) is in parts, every push naming it (`event`,
  `events`, `session`, `sessions`) and any `resync` waits behind it and
  goes right after its last part, in the order made; other threads pass,
  except after a held `resync`: every transcript push made after it waits
  behind it, whatever its thread.
  A list never goes in parts: the store keeps the newest meta it heard.
  A part's header is `#part <encoded id> <offset> <last>`; a part never
  ends inside a surrogate pair. A socket's parts hold at most 64 MiB of
  answers and waiting pushes, and parts out with no ack that moves for
  60 s close it (1013, as the budget does). The window asks with `#parts`
  when its host's hello names `answer.parts`, acks every part (`#ack
  <chars>`, a whole count the host takes only within what it sent),
  assembles only answers it waits for, in order from offset 0, and drops
  a partial one whose request timed out (transport.ts); a phone or a peer
  link never sees one (answerParts.test.ts, store.remote.test.ts). Stall lines end
  `lane=bulk:<running>/<held> pool=<ms>` (the last thread-pool probe, a
  `stat` a second; `<age>ms+` while it is still out), and a slow-request
  line names its lane and, in bulk, `gate=<ms>` waited or `gate=joined`; the renderer reports `first-paint
  session=<id> host=<env> ms=<n> why= queued= fetch= fold= text=` past 500 ms, timed from the press, and
  every open in an hourly `first-paint-hist` line (lib/firstPaint.ts; the words in docs/box.md).
- The database's readers keep the same order (dbWorkers.ts `EventReader`): a thread's page read is
  `interactive` and takes the next free worker of the pool's three; search, the status facts and every other
  query are `bulk`, wait behind it and hold two workers at most. A read that waited gets `reader-wait
  priority= lock_wait_ms= run_ms= queued= busy= workers=` in stalls.log: an interactive one from a 50 ms wait
  or 500 ms in all, a bulk one from a 500 ms run. An agent tool's read of another thread's history is bounded
  and takes one of two permits (historyReadGate.ts; [docket-perf.md](docket-perf.md) "The host's database").
- After a new socket (its hello has named the host), each loaded thread on
  screen replays its gap at once, beside `session.changes` and
  `session.list`, not after them (store.ts `replayShown`); the list's own
  replay (`replayMounted`) shares one that replayed on that same socket,
  runs again one that failed or never ran, and the link is fresh only
  after both; a replay still out on an older socket (a better route took
  over with no close between) is waited out and the thread replays on the
  new one (`Entry.replaying`), so each asks once per socket, and the
  rest take turns in the catch-up lane as before (catchUp.ts). Its rows fold
  once and in order by seq whatever the list answers after
  (store.remote.test.ts).
- The host's own jobs pause on `yieldUntilIdle` (cold mover, turn index
  backfill, fold sweep, mirror backfill, archive and attachment sweeps) or
  run through `whenLoopIdle` (liveness sweep, headroom.json save, accounts
  rebuild); the scheduler pass waits for a quiet loop and comes at most
  every 250 ms while the loop lags.
  Server close stops that registry's thread mirror timers and awaits its writes before closing the reader and database (`mirror.ts`, `stopMirrors`).
  `SessionRegistry.close()` marks the registry closed first, clears pending titles and timers, and keeps late title, fold, driver and report callbacks from using the store; `disposeAll()` puts down the harnesses and leaves the registry usable.
- Guard: `src/main/server/connectUnderLoad.server.test.ts` starves every
  queue agents' work can fill (the helper budgets, a thread's checkpoint
  chain, the loop-lag reading, the bulk gate) and holds each request a
  window sends on connect and focus, a socket's open and `/api/hello` to
  500 ms; `scripts/proof-box-load.ts` (shared set-up in
  scripts/lib/connectProbe.ts) runs the same probe on an isolated server
  under a CPU burner of twice the cores, `--starve` adding the guard's
  queues (docs/box.md "Answers under load").
- Proof: `bun run script:e2e-interactive-lane` (200 git.diffStats against a
  scratch repo beside a focused socket reading a 2,000-row thread; on the
  Mac: focused p95 3 ms, 15 git children where 200 runs would spawn 600).
