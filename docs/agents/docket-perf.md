# Docket's speed: the window, the host and the links

How the whole app's speed is measured in the owner's shape, what each thing he does may cost, and the rules a
kept answer follows. Work's own rows, the kit's commands and the stall report are in
[work-perf.md](work-perf.md); this file is the rest. The pass that built it is
`.temp-code/plans/landed/PERF-docket.md` (the final table, before and after); its baseline is
`.temp-code/plans/perf2/BASELINE.md`.

## His shape

A Mac window and a Windows laptop's, each paired to the box by a remote key over the tunnel; 20 to 40 threads
running on the box; files on a third machine; the phone through the relay. From his Mac: 24 ms to the box in the
middle, one ping in eight at 100 to 147 ms. The kit's pair reproduces it: `--link 60/10/j8` (60 ms there and back,
10 Mbit/s, one chunk in eight 50 to 90 ms late, scripts/lib/slowLink.ts `HIS_JITTER`), `--lifeos 40`, 40 stand-in
threads (`--load 40`, split over two dummy accounts so the fake provider's sockets never queue), the last eight
cores, and the guard (scripts/perf/guarded.ts) that stops a run when the live box's hello passes 800 ms twice or
the disk's pressure passes 30.

## The budgets

`scripts/perf/budgets.ts` holds them as data beside Work's B01 to B33: **D** (the window: launch, opens, switches,
the long transcript, pickers, idle, the long day), **H** (the host's loop, reads, flushes, boot), **G** (send to
first token), **L** (the links: tickets, reconnects, a dead link, catch-up, bulk frames, peers, the phone) and
**P** (pictures). A budget the pair cannot time names what times it in `off` (the soak, the host bench, the Mac).

D21–D32 cover navigation. `budgets.ts` names the stamp and case for each timed target.

| Budget | Measures |
| --- | --- |
| D21–D23 | First frame and settled for Code ↔ Work at normal size and at 5,000 and 15,000 elements. First presses also record usable, with the 300 ms target for a completed idle warm. |
| D24–D26 | First frame and settled for workspace switches, and shell and usable for a never-opened thread. D08 also names the 5,000-element thread-switch case. |
| D27–D30 | Usable and settled for Work views and Settings, plus the first shell for a cold open. Back and Forward inherit the destination's targets. |
| D31–D32 | Asks awaited, script fetches, skeleton commits, nodes built, activations and long tasks. For themes, transition count and order, whole-window style recalculations, duration, delay and interruption. |

P06 holds Screens' cost: at rest one stream, the stage's, and none with nothing picked; a list row opens no stream,
takes no still and runs no low-rate picture; a pick is one `video.open`, and the whole screen it left closes at once
(`lingerOf` in lib/video/streams.ts: no 1.5 s linger for a `screen:` key, so three quick picks never hold three
captures). It is counted, not timed: ComputersView.dom.test.tsx counts the acquires with five computers listed, none
picked and three quick picks; streams.test.ts holds the screen's linger.

The pair reports times by case. A missing or cut-short navigation press fails its row. The publish soak reports counts and the emergency line at twice the applicable time target. Each judge check has a name in `NAV_CHECKS`. M0 leaves `NAV_ENFORCED_CHECKS` empty.

## What times each

- **The code family** (`bun run perf --family code`): rows in scripts/perf/rows/code.ts, send.ts, links.ts on a
  seeded box (scripts/perf/seed-box.ts: a 30,000-row agent thread, a 20,000-file repo, a master with 30
  children). `stall`, `blackhole` and a restart of the box are the link rows' faults.
- **Servers** (`bun run perf --family servers`): scripts/e2e-servers-speed.ts `--judge` on throwaway sshds near, 40 ms
  and 150 ms away, against `SERVERS_BUDGETS` (scripts/perf/servers.ts). Each is a count, a size, a number of round trips
  or Docket's time less bare SSH's in the same moments, so a busy machine alone fails none. `--old <checkout>` runs
  another tree by turns; the numbers are in servers.md "Speed budgets".
- **Navigation on the pair** uses `nav-place-*` for Code ↔ Work and its one-theme and instant-flip controls.
  `nav-heavy` adds the 5,000-element thread switch and Monaco in a padded window. `rest-*` covers jobs, Code
  workspaces, threads, Work views, Settings and history on their respective families. Use `--themes dark/light`
  for Code dark and Work light, the default when navigation rows are selected. The harness applies the themes.
  `nav-place-one` uses the Code theme for both places. Each first place-switch case runs with idle warm off and
  with idle warm requested. Both report `no warm` until the app provides it. Use `NAV_TRACE=1` for detailed
  traces of the rest rows.
- **Navigation in the renderer soak** uses `--gate --scene nav` on the production renderer and a scratch
  synthetic host. It records ten presses each for place, thread, view, job, Code workspace, Settings and
  history, plus a press during a theme transition. The publish row `renderer-soak-nav` records these checks
  in `gate-nav.json` and reports misses.
- **The host bench** (`bun scripts/perf/host.ts --scene connect|loop|read|flush|settle|watch [--browser]`, and
  `--boot [--copy <scrubbed dir>]`): a headless instance under load, the loop's windows and the asks' times.
- **One Docket real-data bench** (`node scripts/perf/one-docket-bench.mjs <proof-window-dir> <label> [spawn-epoch-ms]`):
  drives an isolated `scripts/one-docket-proof/proof window` over CDP and reports boot, host RPCs, Overview, workspace
  tab switches, 194-child master open and face switches, child open/back, Reviews, streaming frame drops/hover latency,
  typing under streaming, and V8 CPU profile hot frames as one private-name-free `BENCH_RESULT` JSON line (dynamically
  selecting the two largest unarchived masters, overridable via `OD_BENCH_MASTER_ID` / `OD_BENCH_ALT_MASTER_ID`).
- **The renderer soak** (`bun scripts/measure-renderer-soak.ts --scene idle|long|day`): idle's CPU, running
  animations (and any left on an element out of the page), main frames with the load held and renders for an off-screen push in three phases (focused, covered, hidden); long's open, stream,
  top and jump in the 30,000-row thread; day's heap, loaded transcripts and raw rows after ten threads opened and
  left. Publish rows `renderer-soak-idle` and `renderer-soak-long` judge what separates a fault (animations,
  idle main frames, renders, the open, a jump that never lands); CPU and the 4 ms frame are reported, since the box cannot meet
  them on any tree.
- **Launch on real-size data** (`bun scripts/launch-timing-linux.ts --copy <dir>`): only on a scratch copy that
  `scripts/perf/scrubCopy.ts` scrubbed (no resume ledger, no saved hosts or keys, every thread idle, Work off, a
  marker the kit checks before it boots). Never the live database.

## The stamps

The navigation probe counts from accepted input. A click normally counts on release. A row that acts on
pointer down can set that trigger in the probe. Key shortcuts count on the action key. **Commit** is the
destination's observed DOM change. **First frame** is the renderer's first frame with the destination drawn,
bones allowed, and with the destination's theme on a place switch. **Usable** waits for the row's content.
**Settled** marks the last change or finite animation before 500 ms of quiet. The probe records the last
change's time without adding the quiet wait. The pair sees the renderer's frame, and a presentation trace
can confirm which frame reached the display.

The trace counts main-thread style passes that touch at least 300 elements, the cutoff used by the baseline.
The probe counts inserted elements and separates socket asks sent from replies that may have held up the
first frame. A reply from the host that arrives within 40 ms before the frame is an estimate of a wait.
The trace and ask timeline give the context needed to check it.

The host writes to `stalls.log`: boot marks (`boot listening`, `boot hello-ready`, `boot resumed n= ms=`), a
send's parts (queue, handle-wait, each MCP server by name, gateway dispatch, first byte, first row), the
gateway's hourly window, a slow flush's serialize, write and commit, the hour's `flush n=` and `checkpoints n=
frames= p95= max=` (a checkpoint has a line of its own only from 500 ms, `CHECKPOINT_LINE_MS`), a reader query that
waited (`reader-wait priority= lock_wait_ms= run_ms= queued= busy= workers= read= n=`) or still runs at 5 s
(`reader-still`, docs/box.md), and a window ticket's legs (`ticket …
wait= peer= https= connect= answer= box= boxloop=`). The window adds `[renderer] first-paint … why= queued= fetch= fold=
text=` from the press, an hourly `first-paint-hist`, `longtask … cause=` (the push or answer it ran for) and
`board-paint … answer= render=`. `placeSwitchStamp.ts` supplies a `place-switch from= to= commit= first=
settled= recalcs= awaited=` line for the place switch's caller. It stamps two frames after the first main
or nav mutation and records the last mutation before 500 ms of quiet. The app has no trace or wait signal at
that call, so `recalcs` and `awaited` read `unknown`. `bun scripts/perf/stall-report.ts` reads these lines.

## A launch's asks and main's boot

- **15 asks to usable, none twice** (launch-code, 2026-12-10: 19, 22 and 21 before; 15, 15 and 15 after). The
  window used to send `session.focus {shown: null}` as it unloaded, which counted toward the next document; hidden is
  now told a task later (lib/tcserver/link.ts), and the closing socket clears focus anyway. The two warm tabs
  asked beside the shown thread's first page; they now wait for it to load and draw (`whenLoaded`, `whenDrawn` in
  lib/perfMarks.ts). A host's second phase (inbox, doctor, Away…) waits for the shown thread's rows too
  (`holdSecondPhase`, launch-mirror.md). The row now waits for usable inside the page, so it counts what was sent
  before usable, not what was sent up to a 200 ms poll later.
- **No ask twice, and three after usable** (R2-8, launch-code on the box, 2026-12-10: 18, 20 and 18 asks before;
  15, 15 and 15 after, usable 1,657, 1,067 and 898 ms → 611, 622 and 558 ms). An open's list no longer
  replays a thread whose first load or replay already ran on that socket (the reload's second `session.events`
  and `queue.list`); a host's resync push still does. The spare
  `remote.ticket`, `hosts.facts` and `macBridge.far.list` wait for the open's second phase (`afterOpen`).
- **The Agent SDK and the MCP SDK load at first use** (launch-code-caches.md). Five Linux launches, median:
  spawn to navigation 650 → 582 ms, tc:ready from spawn 1461 → 1389 ms, main RSS 440 → 435 MB. index.js keeps
  its size, since the Agent SDK was always external; what boot no longer does is read and compile sdk.mjs.

## Reconnect

- **The shown thread resumes with no round trip** (src/shared/resumeAsk.ts). A key's dial (registry.ts, the spare's
  too; never a relayed lane) puts the shown thread and the cursor the store holds for it on the URL
  (`resumeSession`, `resumeAfter`, `resumeTs`; `sessionStore.resumeHint`). A host whose hello says `resume.push`
  judges it as that `session.events` would be judged (the key's refusals, the path fence), reads the page with the
  thread's live rows held, and in one step pushes `{push: 'resume', sessionId, page}`, the rows held behind it, and
  subscribes the socket (`serveResume`, wire.ts). The window's replay takes the page instead of asking
  (`Transport.given`, Subscriptions.resume); a refusal, a lost push (8 s) or an older host asks as before. A page
  for a thread no replay holds (the shown one changed during the dial) is held and replayed from it; one for a
  thread not loaded tells the host to drop the subscription. The push stays out of the phone's schema.
- The rows paint as their page folds: `queue.list` beside it no longer holds the paint, and `session.focus` is
  never awaited.
- reconnect-code on the box (R2-8, 2026-12-10), three presses: hello to the thread current 300, 292 and 213 ms →
  146, 153 and 153 ms; usable 504, 499 and 436 → 571, 374 and 460 ms, the rest being the socket's open (219 to
  425 ms), which this does not touch.

## Host facts and far computers

The fleet perf review's window findings (2, 7, 10 and the window's part of 9; .temp-code/reports/fleet-perf-review.md),
2026-12-10. What one more computer costs a window:

- **An offline far computer costs nothing.** A relayed lane whose computer the box's `hosts.facts` says is down dials
  nothing (`Supervisor.setPaused`, `registry.setPaused`, driven by lib/farHosts.ts): no ticket minted, no 503 at the
  box, no status change, in a visible window as in a hidden one. It reads "Connecting…" (never opened) or
  "Reconnecting…" with no countdown, under the box's word "Offline". A live session is kept; one that closes waits.
  The box saying the computer is back dials it at once, a miss met by the fast waits; his Retry dials it anyway.
  Before: every visible window dialled each one every 2 s, a ticket and a 503 each, and drew its status twice.
- **A relayed lane beats no heartbeat.** It is a socket to the box beside the box's own: the box's heartbeat speaks for
  the path, and the box closes every lane to a computer that leaves, or that links again with no drop said
  (remote/relay.ts). When the box's own socket goes,
  each open lane it carries is probed once (`probe("carrier")`). Before: an `away.get` every 10 s per computer per
  window, which the box refused (it is not in `RELAY_METHODS`).
- **A method a relayed lane does not carry is asked once.** The box's refusal (`relayForbidden`, or the host's
  `relayedRefusal`) is kept on the link (`EnvLink`, `NOT_RELAYED`) and said again with no frame, until the box or
  the computer answers with another build. The reads every store asks at each open (`away.get`,
  `macBridge.far.list`, `devServer.runs`, `commands.list`, `deploy.master`, …) cost one refused round trip a
  lane, not one an open.
- **A facts push draws what it changed.** A thread pane whose link is fine reads no computer's state
  (`useEnvironmentBlock`, `ConnectionLine`); a sent thread's composer mounts no host picker (`DraftHostPicker` is a
  gate, its `Picker` drafts' alone); the master board's and the Masters page's hosts follow `hostStatesKey` (a
  computer's state, whether he is at it and its words) and no longer every status change. A 15 s load push and a
  retry drew every open thread, composer and board; now none (lib/hostRenders.dom.test.tsx counts the commits).
- **Computers' Updates asks no load.** It takes the computers in Overview's order from their states, not
  `useOverview`, which read `load.get` on every computer every 5 s; Updates' `fleet.wants` and `doctor.get` and
  Sync's `sync.status` ask nothing while the window is hidden and once when it is back (`useEveryWhileVisible`,
  hooks/paneVisibility.tsx).
- Checked and left: `useGraceEnd`'s effect with no dependency list runs on a render, not as one, and must see a link
  that went down since; it stays.

## The host's background work

What a host does with no one asking: syncs, pushes, git polls and the answers a master's board waits on.

- **Sync hashes survive a restart.** memorySync.ts and harnessSync.ts keep each file's sha256 in
  `<userData>/memory-sync/hash-cache.json` and `<userData>/harness-sync/hash-cache.json`
  (remote/hashCacheFile.ts `PersistedHashCache`). A hash counts only while the file's dev, inode, size and mtime
  all match; a file changed in the 2 s before a save is left out of it, and past 50,000 entries nothing is written.
  Hashing reads off the loop; harness walks `lstat` 32 files at a time. 2,500 files: 336 ms cold, 98 ms after a
  restart with none hashed again (the box paid 3.2 s for 2,491 before), the loop never held over 2.6 ms.
- **Rates wait a minute.** accounts.ts's push digest leaves out each window's `ratePerMin` and `seenAt`
  (`snapshotDigest(snap, false)`); a change in those alone goes out at most every 60 s (`RATE_REFRESH_MS`), any
  other change at once. The wire is the same. A busy minute with four sockets: 52 pushes and 68.6 kB before,
  8 and 10.5 kB after.
- **git status reads a fresh index.** Status runs with `GIT_OPTIONAL_LOCKS=0`, so it never writes the index, and a
  stat-dirty index made it hash every file each poll. After a status whose diff took 250 ms, at most once a minute
  a repo, gitops.ts `saveIndexRefresh` runs `update-index --refresh` on a hard-linked copy (`GIT_INDEX_FILE`) and
  renames it over the real one only if the index is unchanged and unlocked (else `raced`). Never in a linked
  worktree, a folder it cannot write, or on Windows. 5k files: status 21 → 4 ms; 20k: 91 → 27 ms.
- **The board's answers.** `batch.timeline` holds each master's timeline rows (`TimelineRows`, batchTimeline.ts;
  32 masters, least lately read let go): a page reads only rows appended since by seq, and going back only log no
  page has walked. The read it replaces walked the whole log through `json_extract`: 4 to 37 ms a page on the
  box's largest masters warm, 0.6 to 1.8 s cold, now 0.1 to 0.3 ms. `batch.board` lists the batch, each thread
  decorated, once (twice on a first open) where it listed it three times: 150 → 50 ms with a 50 ms list.
  `batch.masters` asks every master's line at once (mastersBrief.ts): 24 masters with a 20 ms read each,
  489 → 23 ms.
- **/ui is compressed and cached.** remote/ui.ts sends zstd (level 9) where the browser takes it, else gzip, with
  an ETag per coding, `Vary: Accept-Encoding` and 304 on a match; compressed files live in a 64 MB LRU, and a
  file over 8 MB streams with a weak ETag. A first load: 5.8 MB → 1.15 MB (zstd) or 1.30 MB (gzip); a reload
  answers 304s.

- **A frame's checks read memory.** Every frame on a remote socket asks who sent it (index.ts `callerRefusal`):
  its binding, its key, its kind and its sync options. Each is held where it is written: devices/binding.ts holds
  every binding row and drops them on each write through it (`run`; `forget` for a test that writes the table
  itself), remote/auth.ts holds each key row read and drops one on its write, and remote/syncPolicy.ts holds the
  parsed `sync.policy` and drops it on its own write; `refusal` reads the row only for a sync write. A read
  inside a transaction keeps nothing, so a rollback leaves no row behind. The lookups one frame made: 87 → 4 µs,
  six SQLite reads and a JSON parse to none.
- **A host's live threads from the rows.** The cap a far host's threads count against (crossHostThreads.ts
  `liveIdsOf`, on each scheduler pass and each facts snapshot) reads the index's rows (`listRaw`), never `list`,
  which decorates every thread (about 50 ms on the box).
- **Reads the windows and the other computers repeat** (2026-12-22, from the box's stall log of 2026-12-21).
  `reviews.list`: one held answer for every window between two changes; the status noise of unarchived threads
  pushes only to a socket whose own read moved, and every other change to all (docs/agents/reviews.md "What a read
  costs"); before, each window read once a second while threads worked,
  17.7 ms a read on the seeded store before the forecast's part. `resources.listAll`: answered from the ledger's
  held rows in the normal lane (docs/agents/interactive-lane.md); the table read was 0.47 ms and its wait in the
  bulk lane up to 20 s. `harness.manifest` and `harness.commit`: a link-up or nudge with nothing changed only
  pulls (docs/box.md "Harness config"); on a 2,000-file set the box spent 32 ms on the manifest and 3 ms on the
  commit, now nothing, and the pull's 3 ms stays. `workspace.list`: waits 250 ms at most for the repos' read
  (docs/agents/one-project-across-hosts.md). `resources.made.list` is as it was: its answer moves with writes in
  five files of work/resources, the marks, the threads and the folders on disk, and no one hook says so yet; it
  walks each house's folder and parses every resource row at each ask.
- **The relay writes and parses less.** A computer's presence each minute that moves nothing but `lastSeenAt`
  writes `relay.hosts` with the next change, at close, or ten minutes on (relay.ts `SEEN_PERSIST_MS`). A host
  whose carrier's hello lists `relay.rawFrames` (HOST_FEATURES) sends each lane's frames as the text its attach
  wrote, and the box sends them on as they are, reading an answer's id from the text's lead (`frameIdOf`); an
  older host's frames are objects, as before. A 20 kB frame: 96 → 27 µs of JSON across both ends.

## A thread's cost on the host

What one running thread holds on the box, and how many run at once (docs/box.md "The cap", "Idle release",
"Parking a quiet watch").

- **No descriptor of Electron's.** On Linux a child keeps every fd not marked close-on-exec, so each harness
  held 40 to 50 of the main process's (sockets, the database, pipes). `spawnLowered` (childPriority.ts) runs
  the child under a bash prefix that closes every fd above 2 first (about 0.6 ms a spawn), and the unlowered
  helpers go through `spawnClean`. On the box, idle: claude 61 → 15 fds, agy 58 → 12.
- **A clean environment.** `withoutHostKeys` (drivers/binaries.ts) drops `TEMP_CODE_HUB_*`, `TEMP_CODE_APNS_*` and
  `NODE_OPTIONS` from every harness's env, claude's too. On Linux `threadCaps` caps the JSC GC and compiler
  threads for claude (17 → 11 threads, 4 MB less PSS) and sets `GOMAXPROCS=4` for agy (16 to 22 → 8 threads),
  with no change in turn latency over the bench; no other child gets them. Other allocator knobs measured as
  noise and were left out.
- **Put down sooner.** An idle harness goes after one minute on the box (headless Linux) and macOS (two elsewhere, Pi's 30), and a quiet
  `watching` thread is parked after 60 s on the box (headless Linux) and macOS (90 elsewhere), freeing its slot and its process tree.
- **A smaller warm pool.** Each warm shape retires three minutes after its last start (ten before), and the pool
  keeps one shape while free memory is under 25% of the budget or more than ten threads run.
- **Admission reads the real room.** The Linux reserve is the larger of 15% and 8 GiB (25% before), each provider
  is sized by the median of its whole process trees (read off the loop), and the room is the cgroup's when that is tighter than MemAvailable. On the
  box's 92,160 MB budget the unsampled cap is 288 → 326 and the 188 MB median's 367 → 416, while a slice near
  its `memory.high` now pauses admission (2026-12-10: 5.3 GB of room under 29 GB MemAvailable).
  On macOS, `admission.ts` samples whole-tree physical footprint via one `top -l 1 -stats pid,ppid,mem` (falling back
  to tree-summed `ps -axo pid=,ppid=,rss=`) instead of single-process RSS (which counted clean file-backed shared binary
  pages once per process while missing MCP servers and tool children), keeps the desktop reserve at `max(50%, 16 GiB)`
  with 200 MB (280 MB for Antigravity and Muse) unsampled footprint guesses, and bounds the cap by `min(memoryCap, cores * 5)`
  (raising a 15-core 24 GiB Mac mini from 18 unsampled / 41 sampled to 40 unsampled / 75 sampled — proven at 75 threads
  with 11 concurrent `vitest` runs at 11.8 ms max lag, 18.4 ms p95 frames, 67% free, 0 MB swap growth — and a 14-core
  36 GiB MacBook Pro from 40 to 70, while tightening automatically if live whole-tree footprints grow or
  `kern.memorystatus_level` drops below 10%).

## The host's database

What keeps SQLite off the loop and a long thread off an agent's tool call. The numbers are from the box,
2026-12-10, against master at 687db51f5.

- **Streamed pieces land together.** A slow `event flush` was the writer's own fsync: with `synchronous = NORMAL`
  the first commit after each WAL restart syncs the WAL's header, and the box made 60,367 transactions an hour at
  1.8 rows each, with a restart every 1,000 frames. A streamed piece (`assistant-text` or `thinking` with
  `delta: true`) now waits up to 500 ms or 512 rows (db.ts `PIECE_FLUSH_MS`, `PIECE_FLUSH_ROWS`; raised from 40 ms / 64 rows
  so many concurrent streaming threads share leaf pages per transaction); any other row
  lands on the next tick and takes the waiting pieces with it, and every read flushes first, so no reader sees a
  gap. A thread's fold row lands with the row that moves one of its outputs (tally, goal, error), in that
  row's transaction; every other row moves only the watermark, and those commit together every 10 s
  (`Store.putFolds`, sessions.ts `FOLD_LAND_MS`). After a crash the
  boot sweep reads those threads' logs again; no output it finds stored is wrong.
  The checkpoint worker waits for 8,000 frames (dbWorkers.ts `CHECKPOINT_FRAMES`; 20,000 is still "behind") and backs off
  from 100 ms to 1 s when the WAL is quiet (`CHECKPOINT_IDLE_POLL_MS`).
  The initial 40 ms / 64-row setting (2026-12-10, 20 threads streaming for 20 s) cut 4,626–5,605 transactions at
  2.5–3.1 rows down to 551–578 at 25 rows, 24–26 WAL restarts → 1, and flush time 255–278 ms → 134–141 ms; raising
  the window to 500 ms / 512 rows with batched 10 s folds (2026-12-21, `scripts/bench-mac-running-load.ts`) cut WAL
  disk writes a further 65–99% across 1–80 streaming threads on both Linux and the Mac mini and dropped 20-thread main
  GC time from 82 ms to 3 ms with 0 stalls > 50 ms. `openDb` also sets `temp_store = MEMORY`
  and a 16 MiB page cache. Not done: `synchronous = OFF` (a power cut could corrupt the file) and a checkpoint
  that restarts the WAL from the worker (a second writer, and `SQLITE_BUSY` in code outside this pass), so a
  commit after a restart still pays one fsync; it comes an eighth as often.
- **An agent's tool reads a thread from its end.** `check_agent`, `wait_for_agent`, the settle notice, a pending
  card, a thread's digest and a cross-host check read back from the newest row to the last user message, 4,000
  rows at most (2,000 for a pending card; a reviewer's brief reads the first 500), never the whole log
  (historyReadGate.ts `readTail`, `TURN_TAIL_MAX_ROWS`). A turn longer than the cap is its newest rows. The task
  tally is the registry's own fold, never one of the rows read. Two such reads run at a time, the rest in
  order (`historyReads`, `HISTORY_READ_PERMITS`). boundedHistoryReads.test.ts holds each to under 1,500 rows of
  a 50,000-row log.
- **A remote page leaves out what a whole row replaces.** 68% of the box's newest 200,000 rows were streamed
  pieces whose block also has its whole row. A page for a remote window (`Store.eventsAsync(id, { remotePage })`,
  wire.ts `PageRows`) keeps a block's pieces up to its first one with text, its whole row, and every piece after
  the last whole; cursors, `moreBefore` and the 6,000-row walk (`PAGE_SCAN`) are as before, and rows sent as
  stored reuse the log's JSON. Local reads and the sync recipe stay whole. wire.pieces.test.ts folds pages at
  random cuts with the renderer's fold and the phone's text rules and holds them equal to the fold of every row;
  a thought's `doneTs` may be stamped where the full fold leaves it unset. A streamed thread (20,000 rows, 40
  pieces a block): cold open 904 → 305 kB, a history page 524 → 304 kB and 2,052 rows further back, a resume
  after 100 rows 19.3 → 5.0 kB, after 300 rows 904 kB (a reset to the tail) → 18.5 kB in place. The bench's busy
  thread: cold open 282 → 204 kB. wire.perf.test.ts holds each scene to 12.5% over what it measured.
- **Three readers, the thread on screen first.** `EventReader` is a pool that starts one worker and adds one
  while queries overlap, three at most (`READER_POOL_MAX`); an extra one idle for 60 s is put down, and after a
  failure none is added for 5 s. `query(sql, params, { priority })`: a thread's page read is `interactive` and
  goes first; everything else is `bulk` and holds two workers at most, so a scan never takes the last one.
  dbQueryPlans.test.ts pins the plan of each hot read (a thread's rows by seq, the status facts, the session
  lookups, the timeline, search) to a key range or an index.
- **What the bench shows.** `perf:host --scene read` is unchanged beyond noise (tail p95 7.6 → 7.3 ms, history
  4.8 → 4.5 ms, resume 2.2 → 2.8 ms). `--scene flush` logged no flush over 50 ms on either tree that day (three
  in the baseline run), so it cannot tell them apart on a calm disk; the transaction counts above can.
- **Cold open of local and remote threads (2026-12-10).** Cold opens now ask for `COLD_OPEN_TAIL_ROWS = 60` blocks
  (fitting in one un-parted frame under 128 KiB, with remote `queue.list` deferred until after `session.events`
  lands and local `fetchHead` deferred until idle after `whenDrawn`), `db.ts` grows its tail-scan stretch
  geometrically (4x per pass), `ThreadHeaderStrip` and thread rows start loading on primary `pointerdown`, focus,
  or 80 ms hover (`HOVER_MS = 80`), `TranscriptTailCache` (`lib/tcserver/tailCache.ts`; owner `sessionStore`,
  bound 64 remote threads / 180 rows / 160 KiB per entry / 4 MiB RAM / 8 MiB IndexedDB / 14 d TTL, dropped on
  session delete/forget or host removal, reconciled every open via `afterSeq`+`afterTs` with server `reset`)
  paints returning or neighbor-warmed (`warmNeighborTails`, up to 2 adjacent strip chips, no subscription) remote
  threads synchronously, `markdownParse.ts` pre-boots the worker while idle and pre-parses newest tail blocks on
  arrival (`onTailWarm`), and `AgentTranscript.tsx` measures mounted rows synchronously before paint and re-pins
  `scrollTop` in the same pass while following. Isolated xvfb desktop paired to headless box over `60/10/j8`
  SlowLink (pointerdown → first readable paint / settled / jumps): short local 78–95 → 58–79 ms (0 jumps);
  30k-row local 163–184 → 64 ms (0 jumps); short far cold miss 196–279 → 137 ms (cached 64 ms, 0 jumps);
  30k-row far cold miss 199–330 → 192 ms (single frame, 63–69 vs 323–331 kB, 0 jumps), hover 150 ms 200–204 →
  56 ms, neighbor-warmed 54–65 ms, relaunch-cached 67–71 ms (0 jumps).

## Rules a change keeps

- **Rows once, in order.** A transcript's rows fold by seq; pushes are held while a page folds; a held row belongs
  to the socket that delivered it; a resync's hold ends only when that thread's replay succeeds; a big answer in
  parts (`answer.parts`) holds back every push of its own thread and every push after a resync.
- **The work grows with the rows, never their square.** Pages fold through one builder (`FoldBuilder`); the live
  turn extends from its tail; "Load earlier" asks a run of pages and refolds once. A search hit more than 2,000
  rows from the loaded tail opens a window of 300 rows with one gap before the tail (store.ts `openWindow`,
  lib/transcriptJump.ts): only the window folds, the tail's blocks stay, and the thread refolds whole once the gap
  closes.
- **A dropped link comes back fast.** In the first 10 s after the link went, a visible window tries
  again after 250 ms and then every 300 ms (`FAST_RETRY_MS`: a try that cannot reach the host costs one local ask),
  and a dial with another way behind it gives up
  at 2.5 s (`ROUTE_GIVE_UP_MS`; a sole-route spare ticket dial waits 5 s, `SPARE_GIVE_UP_MS`); a key route dials on a spare ticket minted over the live socket
  (lib/connection/spareTicket.ts, TTL counted from ask time); the window ticket skips its peer hedge when the peer link has heard nothing
  in 35 s (`PEER_HEARD_MS`); same-build reconnects skip fresh `catalog.get`, `doctor.get`, and `commands.list`; the shown thread's resume is asked first and read in one query, the open's second phase after it.
  `reconnect-code` went 1,253 → 567 ms with this (2026-12-10, the box): the socket now opens in 221 to 275 ms,
  and the rest is the resume's seven or eight turns on the 60 ms link.
- **Nothing for a screen no one sees.** A spinner turns only where it can be seen; a meta push reaches only the
  readers of that thread; clocks tick only for lines on screen.
- **A kept answer** has an owner, a bound, a drop rule and a staleness test (the list is in PERF-docket.md);
  never a permission, never a resolved real path; a read out when its cache was dropped is never kept.
- **The first paint's bytes** stay under `scripts/check-bundle-size.ts`'s budget: a module only the parse worker
  or a later moment needs leaves the entry (`NEVER_IN_ENTRY`).
