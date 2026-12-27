# Expected times

When a thread's result, each of its steps, and a whole batch are expected:
a clock time he can read off the board. Read this before changing
`src/main/server/eta/`, `src/shared/contract-eta.ts` or
`src/shared/etaWords.ts`.

## One Docket activity

This describes the 1.0.524 pilot. The [current app](one-docket.md) always opens the classic layout.

The opt-in frame loads `src/renderer/src/oneDocket/features/activity/entry.ts`.
Call `connect()` once per window. Read `getSnapshot()` and `subscribe(listener)`
from the returned store. Pass `setInterest(refs)` the union of visible
`{host, sessionId}` pairs from the sidebar and Overview. An empty list stops
the reads and the shared minute clock. Call `dispose()` when the frame closes
or the switch goes off. Importing the entry starts no work.

`selectActivity(snapshot, filter, now)` uses the host, workspace, project,
`needsYou` and `rootsOnly` filters. A row carries its native refs and
`environmentId` for routing. Use `row.ref` as the key. Each thread supplies
its own provider, model, reasoning and type. A linked child keeps its Code
project and also matches the job in `linkFrom`. A master keeps remote
`pendingChildren` until their own rows arrive. Use `rootsOnly` to collapse
subagents and housed children. Keep all rows for direct access. This store
passes through `readAt` and `updatedAt`. The existing unread rules own the
counts and marks.

`done` and `total` come from the current task list. Null means no list.
`estimatedPercent` uses `percentOf` and tops out at 99, even when the last
task has closed. A missing or expired forecast has no percent. A master
uses its batch finish and progress together. `heldBy` explains a missing
finish when the host knows why. Read `currentTask` separately from
`latestStep`, which can carry a status post or a live command. The host's
quiet and never-started signals distinguish stalls from planned waits.

Hosts advertise `eta.summaries` in hello. This link read accepts 1 to 100
session IDs, skips duplicates, missing and archived rows, and returns
`{asOf, rows}`. It uses the session index, stored status facts and the same
forecasts as the board. It opens no board or conversation. One request
runs per host at a time. Changed tasks, runs, live children and the minute
clock refresh visible work. The store also listens for board and master
updates. It drops late replies after a change of run, owner or connection.
Offline and stale clocks freeze. Older hosts keep their metadata and any
available board times without a separate request per thread. The open
thread still reads `eta.get`.

### Workspace activity sidebar

The pilot loads `oneDocket/features/sidebar/entry.ts` into the sidebar slot.
The route selects the workspace. Include its catalog copies and threads that
name it as their link origin. Without a catalog, use the exact host and
workspace ID. Without a target or activity store, leave native navigation
in place. The Sidebar button brings it back while the pilot runs.

Show each root once. Fold a master's children under it, even across hosts.
A child replaces its pending pointer. Expand the count to reach nested batches.
Use the latest step or fall back to the current task. Count tasks or known batch
threads in segments. Show the host's forecast percent and finish time on
the elapsed line. After disconnect, keep the counts and hide the estimate.
Register expanded rows with `ports.interest`. Closing the phone drawer,
folding a group or leaving the workspace releases those refs.

Read marks decide which settled threads appear in Unread. Each available
saved result opens at its own sequence number on the same thread row.
Opening a group never writes a read mark. A missing results store leaves
the other groups usable.

## Finish and progress checks, December 15

**When the last task closes**, `track.ts` records the change from open work
to a complete, nonempty list. A repeated list leaves that instant alone.
For 30 seconds `Etas.thread` prevents a new whole-run estimate from moving
the finish out. It keeps only a live time from this run. If that time has
passed, the remaining grace gives the parent a live dependency. The same
answer sets progress. A real wait takes effect at once. Reopening work
clears the close time. “Finishing” can stay beside a fresh time after
30 seconds, and only the end of the turn counts as a finish.

**After a pause or review**, keep the first return to work after at least
30 minutes off the active clock, and each observed review round through
eight. Use the policy known then. A clean first build teaches how much
active time followed each event. `work.ts` looks for four prior examples
by event, round, cap, resume and family. With less data it can use the
usual review length for a capped resume or an observed review. An
uninterrupted first review needs both four examples and 20 minutes of
work before review. A request alone changes nothing. The effect fades as
work continues. Skip short remainders, work near its end, open-ended
reviews, landings, Persistent, subagents and turns without open steps.
A review the host runs (`review_request`) writes its rounds to `eta_rounds`
exact, each with its `review_id` (reviews/toRounds.ts), so it counts here as
an observed round does (docs/agents/reviews.md).

**What Settings measures.** `eta/accuracy.ts` and `eta/report.ts` supply
the 7 and 30 day views and the report command. Compare the first forecast,
the one in force halfway from that reading to the finish, and the last.
Show median absolute minutes, the share within ten minutes either way,
and the share finished by the forecast. The board total includes rows
with no exact match. Split by thread and exact end time, then show model
version and effort where at least five finishes or five runs at a progress
mark support a split. Keep ordinary threads, Persistent, subagents and
whole batches apart. The batch engine supplies the finish. Parallel work
has no single active-time total, so omit batch percent error.

For runs of at least five active minutes, choose one reading nearest each
of 25%, 50% and 75% of actual work, within ten points. Take the median
absolute error in points. `eta_observations` keeps up to 120,000 recent
samples at pruning. The host samples on a read after 30 seconds or a
change of forecast or state. It records percent after holds, the floor,
work, raw and adjusted time left, missing readings, waits, review and
restart context, and host start. It records no task text. This samples
host answers. It cannot tell whether a window was open or reproduce every
tick. Older runs use `eta_percent` before holds and omit some waits. The
report counts the sources separately and keeps its older fields for
earlier clients. Missing history stays missing.

**A long run's end goes down its samples in steps.** A run can hold
thousands of samples. Past 100 open ones, `Observations` keeps the end
in `eta_ends` with one write, then stamps 100 rows a write, a turn of the
loop between, the oldest end first. The last write drops the kept end. A
start goes on with what a crash left. Until then a row with no `ended_at`
may be owed one. `owed` is the one place to ask, for a run's end and for
whether it is open, and a test holds every reader to it. A host older
than the table reads such a run as still open.

**Read-only checks.** The seven days ending 2026-12-15 18:41 UTC gave
490 board finishes. The median miss was 24.09 minutes at first, 9.98
halfway and 11.88 at last. The last forecast was within ten minutes
47.35% of the time and 88.98% finished by it. The 245 ordinary midpoint
readings missed by 12 points, the 105 subagent readings by 11. There
were no old whole-batch or subagent finish series. The audit's 30-second
simulation on 202 matched first builds cut the last miss from 15.94 to
4.38 minutes and raised within-ten from 44.6% to 79.7%. On-time fell
from 85.6% to 77.7%. That simulation cannot check live wait overrides.

Run `bun scripts/eta-phase-replay.ts /path/to/docket.db` with the adjacent
cold database. Both sides use the same seed. Only events known at each
reading enter the estimate. Only earlier finishes teach the new phase
keys. Match clean first runs of five minutes or more by start, end and
active time within a minute, with all three readings. Groups overlap.
The table gives median absolute misses before → after.

| Group | Runs | Quarter minutes | Quarter points | Midpoint minutes | Midpoint points |
| --- | ---: | ---: | ---: | ---: | ---: |
| Builds | 205 | 11.31 → 11.03 | 10.64 → 10.49 | 7.60 → 7.13 | 13.74 → 13.74 |
| Astra without Persistent | 68 | 7.35 → 5.84 | 9.70 → 9.16 | 4.98 → 4.70 | 12.50 → 11.99 |
| Astra, at most one review | 41 | 3.76 → 3.76 | 6.76 → 6.18 | 1.95 → 2.34 | 8.07 → 8.04 |
| Astra, multiple reviews | 27 | 27.53 → 26.75 | 24.18 → 22.83 | 14.55 → 14.55 | 20.98 → 20.98 |
| Resumed | 37 | 17.18 → 16.92 | 22.01 → 17.57 | 11.58 → 11.58 | 19.79 → 19.79 |
| Multiple reviews | 52 | 17.76 → 16.99 | 16.27 → 14.26 | 11.59 → 11.59 | 16.09 → 16.09 |
| Last three days | 63 | 8.06 → 7.73 | 10.19 → 9.59 | 5.92 → 4.95 | 12.27 → 11.89 |

All readings held steady for 30 Astra builds under 20 minutes and 90
subagents, including 55 reviewers. At three quarters the build miss rose
from 8.61 to 8.64 points, and multiple-review time error rose from 5.91
to 6.07 minutes. The 27 multi-review Astra builds came from one batch.
The last three days cover three masters and overlap the study period.
These are active-time estimates before display holds. Test again on
fresh batches before drawing conclusions about a model or effort.

## How the host estimates work

- **The one idea.** A thread's steps are its task list, the list the row's
  bar already counts (todos.ts). The thread adds its own estimate by ending
  a task's name with its minutes: "Fix the parser (40m)", "(1h 30m)",
  "(~20 min)" (`minutesIn`, eta/kinds.ts). Renaming the task changes the
  estimate (what is left of it, from then); marking it done is the task
  list's own move. So there is one list, no second one and no call of its
  own: a tool for it did not fit the tool lists' byte budgets, and this
  costs none. The host does the rest: it corrects the minutes by how such
  estimates have run, adds the waits it knows, and keeps a clock time for
  each step and for the result, with no further word from the thread. A
  thread outside Persistent that gives no minutes can get a time from finished threads
  like it and its pace so far. A step's name on the wire is the task's
  without the estimate (`stripEstimate`); its minutes ride beside it.

- **Every time on the wire is an instant** (epoch ms). The reader says it:
  12-hour, in the device's own timezone (`etaWords.ts`). No formatted time
  crosses the wire. Text the host writes for an agent or a notice uses his
  zone (below), with the zone's name after it ("about 3:40 PM Central"), so
  an agent never takes it for the host's clock.

- **The track** (`eta/track.ts` `foldTrack`). One per thread, a
  subagent's too ("Subagents"), folded
  from its rows as they are appended (`Etas.onRow`; a thread met mid-life is
  read once from its rows by `TRACK_ROWS_SQL`, off the loop, with a
  message's text cut to its length). It holds the steps (each task with its
  kind, when it began, what it took, the thread's estimate), how long the
  thread has worked, its run, its landing in flight and its review round.
  A call to land is out until its answer, and no longer than its turn:
  the turn's settle, or the message that begins the next turn, ends it
  (an answer past the stored rows' cut, or one never written before a
  restart, leaves no call out in later turns; within the turn the
  call was out, after a restart, it stands until that turn settles); a landing that runs on
  after its call is the merge service's to say (`landingLive`).
  Time is kept twice: the wall clock, and the **worked clock**, which stands
  still while the thread does (idle, stopped on a limit, paused, queued,
  waiting on his answer; `isWorking`: running, starting, watching). A step's
  length and a thread's are worked time; the waits are added back as what is
  known of them. A **run** is from the message that begins the work to the
  thread coming to rest; a message to a thread with steps left open goes on
  with the same run (a resume after a limit). A status no row carries (a
  pause and its resume write their own) reaches the track from the meta
  (`Etas.onMeta`), so the worked clock stops with the thread, at the time
  the meta came. It is taken once that turn of events is over
  (`pendingStatus`, a microtask): the registry tells a settle's meta
  before its row, and the row is the owner's word (it carries his Stop,
  `stopped`), so a status row that comes first takes the meta's place.
  Folded from the meta at once, a stopped Codex turn's idle once wrote a
  finish and scored its percents before the stamped row came. The task tools
  name a task by its number, so there a step is its place in the list
  whatever its name becomes; a list written whole (TodoWrite, update_plan)
  may reorder, so there a step is its name, and a name not seen before is a
  new step with nothing carried over.
  **The worked clock stops where the work stopped** (`strideOf`,
  `STALE_MS` 30 min; thread-lengths.md §5 and §7.6). A status left at
  running after a harness died or the host restarted was read as work
  until a reconcile set it right: 47% of the raw worked clock over the
  box's history, 6.7% in builds, most of a planning thread's far tail. So
  a stretch that a status ends more than half an hour after the work's
  last sign of life counts to half an hour past that sign, and no more is
  given for it by a later status. A sign of life is any row the work
  writes (`WORK_ROWS`: a tool's call and result, the model's words, a
  background job's end, a subagent's report), folded or not, and a
  thread's turn to working: the host tells the track of each as it is
  appended, a subagent's for itself and every thread above it
  (`Etas.alive`, `lineOf`, `sawWork`), and a track read from stored rows gets it with each status
  as `prev` (`prevWorkSql`, one seek on the events key; `{events}` in
  `TRACK_PAYLOAD_SQL` is the table read, db.ts `readRows`). A stretch the
  work itself ends (a two-hour wait that ends with its tool's result)
  counts whole, and one still open counts whole until the row that ends
  it. **Only a status ends a stretch early**: of the 6,509 phantom hours
  a status ended 6,066 and a message 227, and a message that reaches a
  thread in a long wait on its subagent is no sign it had stopped. So a
  message counts its stretch whole, and the status after it, finding no
  work since the last sign of life, takes the surplus back (`unseen`:
  work at minute 2, a steer at 65 and idle at 125 read 32 minutes, not
  64). A stored row knows the thread's own
  rows alone: read back after a restart, a wait in which only a subagent
  wrote, ended by a status (a pause), counts half an hour. The history
  script carries the same `prev`, so the replay measures this rule.

- **Subagents** (2026-12-11; his order: "I want the ETA pipeline to work
  on subagents"). A subagent, any `spawn_agent` child on any harness at
  any depth, is timed as a thread is: a track of its own from its rows,
  its task list as steps with the minutes it gives ("(4m left)" read as
  a thread's are), a finish, each step's end, a percent. Until this the
  engine skipped every session with a parent.
  **Its kind is its role** (`agentKind`, `whoOf`): `agent-explorer`,
  `agent-reviewer`, `agent-implementer`, `agent-orchestrator`, in place
  of a thread's type, and it is in no batch of its own.
  **It learns in trees of its own** (model.ts `SubModel`, `subKey`):
  every key a subagent teaches or is judged into is kept as `sub-<key>`
  (`sub-step/build/opus`, `sub-runAll/agent-reviewer/…`, `sub-calib/…`),
  so no key a thread is timed from takes a sample of a subagent's. They
  are kept apart on disk too: the newest 20,000 `sub-` samples in a
  window of their own (`SUB_SAMPLES_KEPT`), as a command's are, since
  subagents outnumber threads many times over and in one window would
  push out what a thread's time rests on; `eta_runs` and `eta_percent`
  are pruned by the two kinds apart for the same reason. Read, a key
  answers from the subagents' tree pulled
  toward the threads' reading of the same key by how few samples that
  tree has (SHRINK), so a host that has timed none starts from threads;
  a count (how the answer has missed, how a model's minutes run) is the
  subagents' own alone. The two readings are put together by weights
  fitted on finished subagents (the seed's `subBlend`).
  **Its percent is said with or without a task list**
  (`withProgress`). Of 12,959 finished subagents on the box, 87% of the
  runs of five minutes or more kept no list (reviewers and explorers
  almost never; implementers one run in eight), and the percent was as
  near the truth with none as with one: 12.2 points off in the middle
  with no list, 14.4 with one, against a thread's 12.5 with a list and
  15.9 without. So a subagent is asked for no list and no minutes (it
  would cost every spawn's prompt and made the percent no truer); the
  minutes one writes are read. No review and no landing is counted
  after its list (`tailOf`), and it waits in no line at the merge queue:
  its result is its report.
  **The thread above finishes no sooner** (`agentsDue`, `agentIds`,
  `KnownWaits.agents`; estimate.ts). A thread's subagents are read from
  the index's own rows (`EtasDeps.agents`, registry.childRows: a status
  each, nothing decorated; without that dep, the live ones its meta
  lists): each one at work, and each at rest that has subagents of its
  own, is timed by `thread`, so the time counted is the one its own page
  shows, and a chain is counted through a subagent that sleeps behind
  its own (a thread over an orchestrator at rest over three explorers
  still has a time). At work (blocked in `wait_for_agent`, or working
  beside it), the thread's time is the later of its own and the last
  subagent's, with that one's range at both ends, and `earliest` holds
  it there; `EtaBasis.agents { count, until }` says so only where the
  time is the subagent's. **At rest behind one** (its turn over, the
  report still to wake it; the batch's own rule says it is not done,
  batch.ts `done`): with steps left open, what is left of its run begins
  when the subagent is due, and its percent stands still through the
  wait as its worked clock does (`withProgress`: the whole is the work
  so far and everything to the finish as last worked out), then goes on
  from there when the report wakes it; with its run over, its time is
  the subagent's and it is said no percent (`behindAgents`: the report
  begins another run, of which nothing is known), though its batch still
  counts it. Either way its row keeps a time, so its batch keeps a
  finish where it had "no estimate" (`outlookNow`'s `behind`: a thread
  whose time is a subagent's is not done, at any depth, and a master on
  another host hears it as watching, `states`; its history's finish is
  the end of the turn its subagent's report begins, and where no report
  will come (a subagent whose watch ends, or one archived:
  shared/session-lifecycle.ts `isSettleReport`), the moment that
  subagent leaves its work, `agentLeft`; the batch's own
  end, batch.ts `done`, reads a thread's live subagents alone, so over a
  subagent that sleeps behind its own the forecast keeps a thread the
  end would not wait for). A subagent with no time says nothing: the
  thread keeps its own.
  **No answer that is the subagent's teaches the thread** (`thread`'s
  `shoot`): a run is judged by its own worked clock, which stops when the
  thread ends its turn to wait, so an answer whose time was the
  subagent's (`basis.agents`) is never remembered for the calibration or
  the percent's score. Scored, a build that slept behind a 40-minute
  subagent after eight minutes of work taught its own range a miss of
  five times and scored "13% said, truly 100".
  **Kept current**: a subagent's row or meta that moves its time is
  looked at again in every thread above it (`touch`, `lineOf`), so the
  row of the thread at the top is sent again with it.
  **The wire**: `eta.get` answers for a subagent; a board row's digest
  carries `agents`, each live subagent's `AgentEta { at, asOf, slip?,
  progress? }` by id, at any depth (`agentTimes`, boardDigest.ts).
  **The record**: its runs go into `eta_runs` by role, and the percent
  it was said into `eta_percent` with `sub` set, which the report leaves
  out (it is of root threads).
  **Measured** (`bun scripts/eta-history.ts --subagents`, then
  `eta-replay.ts --subagents <file>`; the first three tenths only teach):
  every row of a thread's tables is the same line for line with the
  subagents played among them. The subagents' own rows, 7,033 runs of
  five minutes or more: the middle miss 34.2% of the run a quarter in
  (3.9 min), 18.6% half way (2.3 min), 27.4% at three quarters (3.4
  min); the range held the truth 87%, 96%, 81%; before a run had worked,
  42.1% (4.7 min), said/true 1.01. By role at the three marks:
  implementers 39.1%, 22.6%, 44.6%; explorers 31.5%, 15.6%, 20.3%;
  reviewers 28.4%, 15.3%, 18.9%. Runs of half an hour or more: 52.7%
  (22 min), 23.7%, 13.1%; a quarter into a long subagent the time is
  short by half, as a thread's is. With the weights fitted on subagents
  against an even hand of the two readings: 34.2/18.6/27.4 against
  37.3/19.8/27.2, the percent 12.3 points against 13.3. `--write-subs`
  put the subagents' 1,060 keys and that fit into seed.json and left
  every other key as it was.
  **What is kept of a subagent** goes ten minutes after it comes to
  rest (`sweepAgents`, `SUB_TRACK_REST_MS`, at the half-minute look; a
  follow-up message reads its rows again), never one at rest behind
  subagents of its own: a host starts thousands a day and archives few.
  The half-minute look passes subagents by with no read of the registry
  (`subs`).
  **The review** (2026-12-11, Opus 5.5, one read: 7, two blockers). The
  two: a thread's own calibration and percent score learned from answers
  the subagent set, and subagents' samples shared the threads' window on
  disk. Also: the percent counted on through the wait and fell at the
  wake; a subagent at rest behind its own cut the chain; every lookup
  decorated the family and tracks were never dropped; a time up to half
  a minute in the past; the near end of the range left before the
  subagent's. Each is fixed with a test (host.test.ts "subagents on the
  host", estimate.test.ts).
  **Not built**: asking a subagent about its minutes (`checkMinutes`
  still asks root builds alone); a subagent on another host under a
  thread here (its time is its own host's, and this host's row says
  none for it); a slot a subagent holds counted as freeing when it is
  due (`slotsFor` reads root threads); the replay playing a thread's
  wait behind its subagent (it scores each alone).

- **Kinds** (`eta/kinds.ts`). A step's kind is read from its name: `review`
  (review, council, sol-loop), `land` (land, merge, rebase, release, deploy),
  `proof` (proof, verify, test, typecheck, gate), `docs`, `read` (read,
  explore, set up, plan, design), else `build`. The first rule that matches
  wins, in that order. A model is kept by family (`fable`, `opus`, `gpt`;
  `gemini` for agy, whose threads are harness `antigravity`),
  and under it by the reasoning effort it runs at and its version
  (`tierOf`: `high/opus-5-5`; "Version and effort" below).

- **What it learns** (`eta/model.ts`). For each key, the count, mean and
  spread of the logarithm of each sample: lengths of work are close to
  log-normal, so the middle of the logs is the usual length and their spread
  the doubt. A key is a path, `step/review/opus`, and a sample counts at the
  key and at each parent; a key with few samples is pulled toward its
  parent (`SHRINK` 8), so a new model starts from what is known of the rest.
  The keys: `step/<kind>/<family>` (a step's length), `ratio/<kind>/<family>`
  (what a step took over what the thread said it would),
  `run/<type>/<family>/<size>` (a thread with a list of that size),
  `runAll/<type>/<family>/<brief>` (any thread of that type, by its brief's
  length: read for one with no list yet), `planRatio/<type>` (a thread's
  length over what its master said), `landing`, `gate` (one check on this
  host), `landing/u<0|6|12|18>` (a landing's call to answer, by the
  quarter of the day), `phase-<part>/…` (a run's work, review and
  landing, how often it has each, and its rounds: "Review and landing
  from the start"), `bstep/<kind>` (a batch step), `cmd/<key>/<workspace>` (a shell
  command by what it is: "Commands" below), `calib/<bucket>` (how the answer has missed),
  `calibUp/<bucket>` and `calibDown/<bucket>` (how far the truth fell on
  each side of the time shown).
  The table starts from **the seed** (`eta/seed.json`, each key counting for
  `SEED_WEIGHT` 40 samples at most) and takes every sample this host records
  (`eta_samples`, the newest 20,000 kept and beside them the newest 300 of
  each command key, each halving in weight every 30 days), so the host's
  own nights soon outweigh the seed. **A length that grows with the tree
  halves in a week** (`halfLifeOf`, operations.ts: the whole typecheck,
  the build, the gate and its rows, the whole suite, a landing's check,
  a batch's gate and release): the whole typecheck rose fourfold in five
  weeks and the build threefold (operations.md §5.5), and a month's
  memory keeps last month's number in the middle.

- **Version and effort** (measured 2026-12-07). The step, ratio and run
  keys end with the effort and then the version: `step/build/opus/high/
  opus-5-5`, `run/implementation/opus/t7/high/opus-5-5`. A sample is
  **kept** at the whole path and a length is **read** at the effort
  (`runKey`, `stepKey`, `ratioKey`: `deep` is the kept path). The public
  record says effort moves a task's time many times over and versions of
  a family half again or more (public-knowledge.md §6 row 1). On the
  box's history, read at the effort no cell moved by more than 0.3 of a
  point and the start improved (73.1% to 71.9%); read at the version too,
  the early cells improved by a point and a half (a quarter into a long
  run 51.1% to 49.6%) and the late ones worsened (half way in every run
  20.6% to 21.4%, three quarters of a long run 11.0% to 11.6%), in either
  order of the two. A newer version's runs are the newer, longer runs, so
  the version key is the same dial as "Two fits": early against late. It
  is kept and not read, so the level fills for the day a model is unlike
  its family.

- **Commands** (`eta/commands.ts`, `eta/operations.ts`; operations.md
  §2.2, §5). A shell command is timed by what it is, not by its first
  words: `classifyCommand` (the research's classify.py in TypeScript, its
  39 examples the test) unwraps Codex's `/bin/bash -lc "…"`, drops
  heredocs, splits a chain, strips `cd`, variables, `timeout`, `nohup`,
  the heavy queue's wrapper and an absolute tool path, and names each
  segment's kind; `commandKey` adds the detail that moves the time
  twofold: `vitest/<1|2-3|4-10|11+>/<explicit|pattern>` and
  `vitest/whole`, `e2e/<script>`, `gate/<only or tier>`, a chain of
  different kinds `chain/<a>+<b>`; a wait loop, a `sleep` and a read have
  no key. (The first-words key gave none to 42% of typechecks and 35% of
  vitest runs.) **A whole typecheck is one of two piles**
  (`typecheck/changed`, `typecheck/unchanged`: 153 s against 13 s in the
  middle): the host keeps, by checkout, whether a file under it was
  edited (Edit, Write, apply_patch) or its tree moved (a rebase, merge,
  pull or install that ended) since the last whole typecheck there
  (`Etas.treeChanged`; a first one in a checkout is the slow kind).
  **A run in the background is timed to its end**: one begun there, or
  moved there at its timeout or by a steer, is timed to the
  `background-task` row of the task its result names, and only when that
  says completed (the host once skipped the first, 45% of typechecks and
  71% of builds, and cut the second at the timeout). A sample is kept
  under `cmd/<key>/<workspace id>`: the same `bun run typecheck` is an
  8-second job in another repository; a workspace with few runs of its
  own reads the key's. Runs of two seconds or more are kept. The tree
  starts from **the box's own table** (`seedOperations`: each kind's
  10th, 50th and 90th percentile from operations.md, six samples a row).
  Samples kept under the first-words key (`command/…`) are read by
  nothing and go at the next prune. `eta.usual { kind: 'command/<the
  command>' }` answers for what the command is.

- **The work left** (`eta/work.ts` `workLeft`, pure, in worked time). Three
  readings. From the steps: each open step takes its kind's length scaled by
  this thread's own pace over the steps it has finished; the one in progress
  is reduced by what has passed and never to nothing (`leftOf`: a step past
  its usual length is expected to run on, the longer the further it is
  over). From the whole: threads like it, given it has worked this long.
  From the thread's own minutes: each corrected by its model's level and by
  how this thread's own estimates have run so far ("A thread's own
  minutes: the level"). The first two are put
  together by weights fitted on the finished threads (`Blend`, in the seed;
  which reading to believe changes with how much of the list is done). The
  thread's minutes are then weighed against that by spread
  (`weigh`): a spread of 1.2 until five runs of its model have been judged,
  0.8 after. Before a run has worked a minute, with no list, none of this
  is asked: the start table answers ("The start"). Last the answer is set right by how the same
  reading has missed at the same point of a thread (`calib/list/a|b|c`,
  `calib/none/early|on`), by the mean of the misses, so it leans late,
  where the truth lies.

- **The start** (`startLength`, `startKey`, `START_MS` a minute; thread-
  lengths.md §3, §7.1). The running answer for a thread with no list reads
  every run alike, and most runs are a follow-up of two minutes: asked
  before a run had worked, it said a third of the truth for the runs
  someone waits on (five minutes or more) and a twelfth for runs of an hour
  or more, and its range held the truth half the time and one time in
  twenty. So runs of five minutes or more are kept apart
  (`start/<type>/<batch|solo>/<first|later>`: the thread's type, with
  `master` for a master; whether it is in a batch; whether the run is the
  thread's first, the work its first message asks for), and that table
  answers where no run has worked yet: **a thread waiting to start**
  (`wholeOf`), **one the master will start** with no minutes of its own
  (`plannedLength`), and **a thread's own first minute** while it has no
  list (`workLeft`). Its range is the class's own 8 in 10 (a spread of 0.8
  at least, `START_TAIL`), and a review with no round limit counts in it
  as it does after. A class with under five runs is not read. From
  a minute in, the running answer is as it was, and the range shown is
  its own though the time may be held (`settle`'s `freshRange`): a quarter of the way into
  a five-minute run is 75 seconds, so no judged answer changes, and a
  start answer is judged into no bucket. Measured: the start's middle miss
  71.7% of the run to 60.1% (said/true 0.35 to 0.86, the range holding
  56% to 79%); for runs of an hour or more 91.4% to 70.5% (0.09 to 0.29,
  5% to 60%). Tried and left out: the brief's size as a level under these
  (62.0%: worse, and a thread waiting to start has no brief to read); the
  model's family, effort and version under these (62.7% to 63.2%); the
  table read for a run's first five minutes (a quarter into every run
  39.0% to 41.1%: it reads long for a run of ten minutes); `master` as a
  type in the running answer's keys (two cells a tenth of a point worse);
  a step's kind read from the task's subject, where the list names a task
  by the form it shows while it runs (the batch's finish 0.6 of a point
  worse); and the research's model of a dozen signals of the brief (five
  points more at the start in its own trial, for counts of the brief's
  words the track does not carry).

- **A thread's own minutes: the level** (`ownLevel`, `levelKey`; thread-
  estimates.md §6). Threads' minutes rank their work better than history
  does and sit at the wrong level by one factor a model: under the first
  words Opus said 3.4 times the truth and GPT-6.2 Sol 2.4. Telling a
  thread its bias did not work (Opus ignored it, Sol overshot), so the
  host corrects: a thread's minutes are multiplied by how runs of its
  model have gone against the minutes their threads gave. A clean run's
  own minutes are the sum of what it first said for each step, when it
  said some for every one (`TrackFact.said`: a step with no minutes makes
  the run longer than what was said), and its sample is what the run took
  over that, kept under `ownLevel/w<words>/<family>/<harness>`.
  The level starts from the trials' value, counting for three samples,
  never from 1 (`LEVEL_SEED`: under the first words Opus 0.29, GPT 0.41,
  Fable 0.24; under the words of 2026-12-07 Opus 0.61, GPT 1.42, Fable
  0.5, untried; a family never tried, the middle of those), and about five
  judged runs settle it. **Which words asked** is on the track
  (`Track.words`), since a thread given the first sentence answers at
  another level than one given the second. A thread's rows do not hold
  the instructions it was sent (they are added after its row is stored),
  so the host notes the version as it builds them (`Etas.asked`, from
  `likeLine`; kept in `eta_words` and set on the thread's track, read
  back at boot; the history script reads the table); a thread nothing
  was noted for was asked with the first. A third wording takes a third
  number (`ESTIMATE_WORDS_VERSION`). The box's own runs of
  that first day agree with the trials: five Opus runs at 0.24, one Fable
  run at 0.24 (in the seed). Within a thread, how its own finished steps
  ran against that level corrects the rest (`mine`). The kind's ratio
  (`ratio/<kind>/<family>`) is still kept at each step's end and is read
  by nothing: in a thread that delegates it books a wait under the wrong
  kind. **The range is history's**: a thread's minutes move the time and
  never narrow the range (the first build drew it at the weighed spread
  where that was less; of the fourteen runs with minutes in the history
  it then held the truth 36% of the time at three quarters, and 71%
  now). A master's minutes for a thread it plans stand as before
  (`masterLength`); the one judged case (0.75) is not seeded.

- **The batch's finish, measured** (the research's slice D; public-
  knowledge.md §5 and TL;DR 3, 6; thread-lengths.md §7.7). Past batches
  are looked at each half hour of their life (`batchLooks`; 736 looks
  where two threads or more were at work), and the outlook's answer is
  set beside the moment the last of those threads ended, two ways: **its
  last row** (`outlookFinish`: a batch with no end step finishes at its
  latest row, by the status lane's ruling) and **every thread done**
  (`outlookAllDone`: the moment the product rule gives, which a batch's
  end steps start from).
  The last row reads early: said/true 0.56, the batch done by then 26%
  of the time. It is each thread's own middle, and with several out one
  runs long. Every thread done is centred: said/true 1.09, done by then
  55% of the time (60% with four threads or more), the middle miss 60%
  of what was left. **Where the time sits**: shipped systems promise
  from the late side (the 80th to 95th point), so each point of "every
  thread done" was tried: the 60th says 1.37 times the truth and holds
  62% of the time, the 70th 1.72 and 72%, the 80th 2.27 and 80%, the
  90th 3.43 and 88%. To be right 8 times in 10 the head would say more
  than twice the truth: a time nobody can plan by. So the finish stays
  the middle, and the promise and "later than planned" carry a slip.
  **The range** was the product rule's own 10th to 90th point, and held
  the truth 69% of the time (the last row's: 74%): threads of one batch
  run long together (one slow day, one tree), which the rule's
  independence does not know. Its ends are now the 5th and the 97th
  point (`FINISH_LOW`, `FINISH_HIGH`), which hold it 81% (84%).
  **A chain's far end** (`asLate`, `endOf`, `moments`): lengths that
  follow one another add in their means, not their middles (two runs of
  40 minutes in the middle with a spread of 1 end at 97 in the middle,
  not 80; five at 284, not 200). The rows and the finish keep the sum of
  the middles, since each row says its own length and the head never
  says a time no row shows (the field fault of release 459 was a finish
  hours past its last row with nothing said between); what a chain adds
  is carried on the far end of the range, as the log-normal with the
  path's own mean and variance, which gives 97 and 284 as the report's
  simulation of 20,000 draws did. Not built: the draws themselves (the
  match gives a chain's numbers with no random stream to hold steady;
  what it does not give is the wait for a slot when the cap binds, 347
  said against 430 true for thirty threads at six at once, and the box's
  cap is near 120), and a speed factor shared by a batch's threads (the
  range's two ends stand in for it).

- **Waits as their own things** (the research's slice C; thread-lengths.md
  §2: long threads are long because they wait, and the model's share of
  the time falls from 60% in short runs to 18% past two hours).
  [Known waits](etas-jobs.md#known-waits) gives the seven-day trace. The host keeps
  a reset separate from a later slot and adds a local restart only to work
  that crosses it. It records master reviews when the round closes.
  **Load** (`loadStretch`, operations.ts; hardware-and-load.md §2): what
  the box's cores do takes `1 + slope × (load − 8)` times as long past a
  1-minute load of 8 (a typecheck and a batch thread's landing 0.05,
  vitest 0.03, the gate, a release and a landing outside a batch 0.025, a
  build 0.02; a proof, git and an install not at all: a proof waits on
  fixed timeouts; a chain of commands as the slowest-moving of them). The
  host reads the load in one call (`EtasDeps.load`, `os.loadavg`). A
  command's run, a merge-queue run and a batch step's run are kept at the
  length they would have had on a quiet box (divided by the stretch at
  their start or end), and read at the load now: `eta.usual`, the runs
  ahead on the merge queue, a batch's gate and release (`stepUsual`).
  (Runs kept in the hours before this, 2026-12-07, are as they ran; a
  merge-queue run kept with no kind is read by nothing.) A step an hour off will meet a load
  nobody knows; it is read at the load now. **The landing line** by its
  entries is "The clock" above. **Review rounds** are read from the plain
  words the review skills post since 2026-12-07, which name no number
  (`reviewRound`: "In review: …" names no pass, the first or the one a
  review is in; "In review, second pass: …" the second, the pass read
  before the colon alone; "Reviewed and ready to merge" and "Review
  ended …" end it and give the last round its length, which nothing told
  before). The first
  wording ("Review round 2 of 5") is read as it was. **The typecheck's
  two piles** are under "Commands". Not built, with why: the chance of
  another round from a round's score (thread-lengths.md §4: 6% after a 9,
  half after an 8, 86% after a 7): one status line in 432 names a score,
  so it needs the round as an event with its score (listed under "What
  is not recorded"); Mac work by its shape (operations.md §5.12): a Mac
  child's start and end are not on the box; the re-land risk and the
  restart hazard on the far end (operations.md §5.9, §5.14): each widens
  a range that already holds the truth 8 times in 10 and is 12 times
  wide, for a risk the range has already paid for in its misses; a
  limit's reset from the provider's text: the limits lane fills
  `resetsAt` (failureKind.ts `opensAt`).

- **Review and landing from the start** (2026-12-17). For batch builds that
  land, [the job forecast](etas-forecast.md) replaces the turn tail when
  review lies ahead. It uses build work alone from the list or phase clock.
  A thread can have a review time between turns. The host closes history
  and observations when the job ends. The following figures describe the
  earlier turn model.

  **Turn estimates** (2026-12-08; his order after a
  night on which three threads ran 13 to 58 minutes late for "the review
  asked for another round" and "the test queue is longer"). **What the
  history says** (5,557 clean runs of five minutes or more): of builds
  started in a batch, 72% are reviewed, and the work before the first
  sign of a review is 43% of the run in the middle: more than half of
  such a run is its review and its landing. A run's length goes with its
  rounds (none: 35 min in the middle; one: 38; two: 81; three: 95; four:
  132; six or more: 379), and a brief that names a round limit is a
  longer job (85 min against 45, 1.85 rounds against 1.25). A landing
  that goes through takes 0.9 min from call to answer in the middle, 3.6
  for 8 in 10 and 8.1 for 9 in 10, with no pattern by hour worth a rule
  (0.3 to 1.5 min in the middle), and a run that lands calls three times.
  **So the first time said has them in it already**, on average: it is
  read from finished runs, which had them (the start says 0.86 of the
  truth). What it did not have is the night itself: a line at the merge
  queue no usual landing knows.
  **The parts** (`TrackRun.reviewAt`, `landAt`; work.ts `phaseKey`,
  `phasesLeft`). A run's track marks the worked clock at its first sign
  of a review (a reviewer spawned, a status that names one) and at its
  first call to land. At its clean end a run of five minutes or more
  teaches the three lengths (`phase-work|phase-review|phase-land/<type>/
  <batch|solo>/<first|later>/<capped|free>/<family>`: the work up to its
  review or landing, the review up to the call to land, the landing to
  the end), how often runs like it have each (`phase-reviewed`,
  `phase-landed`: a share kept as a length is, each sample e for yes and
  1 for no, so it fades, seeds and leans on its parent as every key
  does: `shareSample`, `shareOf`), and how many rounds a review ran
  (`phase-rounds`). Each part is a key tree of its own: a key with few
  samples leans on its parents, and a length, a share and a count must
  never lean on one another (under one `phase/` root, a class with one
  unreviewed run read as always reviewed, for 122 rounds). **A reviewer
  spawned while the thread's call to land is out** is the landing's own
  second read (review before merge): part of the landing, no round and
  no start of a review (`foldReviewer`). **A landing that was refused**,
  by the merge service's word and never by a reply's text (mergeReview's
  `onFlightEnd` with `refused`: a red gate, a held review, a refusal; a
  call a steer let go with "NOT LANDED YET", a cancel, a Stop and a branch
  held for the batch's end are none; `Etas.refused`, track.ts
  `foldRefusal`; a refusal of a landing asked for before the run began,
  by the flight's own start, `askedAt`, is an earlier run's and charges
  this one nothing), leaves the run in its landing part with no call out (`phase.tried`):
  the hover says Landing is still to come, not under way, no review is
  said to be under way, and the line at the queue counts again. `capped` is whether the run's messages name a round
  limit (`reviewAsk`'s `capped`): the cap its brief names, as far as the
  track can know it. **Fence code it cannot know**: no row says what
  code a thread touches before it has, and the words are a batch's own.
  **The steps** (`tailOf`, `WorkLeft.tail`, `ThreadEta.after`: `EtaAfter
  { kind: 'review' | 'landing', status, at, rounds? }`). The review and
  the landing are listed after a thread's own list as steps with their
  own times: parts of the time said, never added to it. The review's end
  falls inside the time by how the three parts of runs like it compare
  (each counted part at the length of a run that has one), and the
  landing ends with the result. A part is counted when the thread is in
  it (`status: 'in_progress'`: a reviewer is out, or it has called to
  land); before the thread has a list, when half of runs like it or more
  have one; and a landing whenever the host says the thread lands (a
  batch thread that works toward a branch, `EtasDeps.landable`). Never a
  part the thread lists itself (a task named for a review or a landing:
  its own list carries it, with its own time), and **no review for a
  thread whose list names none**: of the answers a quarter of the way in
  that counted one for such a thread, one run in six then had one. The
  listed steps end that much sooner (`share`), and are left alone once a
  part has begun. `rounds` is the middle of what reviews of runs like it
  ran, never fewer than it has begun. `settle` holds the review's time
  as it holds a task's. Measured before a run has worked: a review was
  counted in 1,779 answers and 71% of those runs then had one, its end
  put at 0.73 of where it was (the whole time is 0.86 of the truth
  there); a landing in 1,373 answers, 51% had one, its call put at 0.91.
  **The line at the merge queue** (`Etas.lineWait`, `KnownWaits.line`,
  `GateQueue.line` of the thread's own repo, `lineName`: another repo's runs are never ahead of it; a
  wall-clock wait, judged by the live record). For a
  thread that has yet to call to land (a batch thread that lands, or
  one whose list names a landing still to do), the time is later by how
  much longer its landing will wait than landings usually take at that
  hour (`landing/u0|u6|u12|u18`: a landing's call to answer by the
  quarter of the day, UTC; `landingKey`). Two readings of the line now,
  the longer taken: the middle of what the newest landings of the
  thread's own repo took (three or more inside an hour and a half: the
  line as landings have met it, the second read before a merge and a
  refused call with it; each known from the landing itself,
  `Etas.landed` from mergeReview's `onLanded`, the call's start to the
  merge, whatever the call answered, kept by the queue's line it took,
  `EtasDeps.repoOf`, the `lineName` `gateLine` reads, in `eta_line`, and
  read back at boot from there: three Sky landings of forty minutes are
  no wait of Docket's, before a restart or after; the samples kept with
  no repo, `landing/u…`, seed no line), and the runs on the
  queue now, each priced by its kind (`gateAheadMs`), less what will
  have run by the time the thread gets there, and then its own check (a
  call's whole length, as the usual one is). When it gets there is the
  end of the step before the landing where its own list names one, else
  where the host counts the landing after the list. It is added
  on top of the work, since the work left has a usual landing in it, and
  named as a wait (`gate-queue`, with how many runs stand on the queue),
  so the hover says "40 min in the test queue behind 6" and a move it
  causes is told as the queue's. Where its own list names the landing,
  that task and those after it end that much later too
  (`KnownWaits.line.step`), so a listed landing is never due before its
  own queue lets it finish; the tasks before it are where they were.
  While its landing is in flight by the merge service's word
  (`EtasDeps.landingLive`; a steer lets the call go and the landing runs
  on) no line is counted: the queue's floor is the landing's. The far end
  of the range moves with it; the near end does not (a line may be gone
  by then). **A held time
  says the waits it was worked out with**: a line that came, went or
  changed by less than a move worth showing is in neither the time nor
  its words (`lineShown`), so a hover never names minutes the time
  shown leaves out. Once the thread's own landing is on the queue, the
  queue's floor counts that one ("The clock") and this is not counted.
  **A landing's answer** is read as a landing where it begins with the
  review's line ("Reviewed by …: no blocking findings", `landedOk`): a
  reviewed merge was once counted as a refusal by the track. A call that
  joined a landing under way answers its outcome first, then "This is the
  landing already under way" (mergeReview's `attend`), so its first words
  are the landing's. That reading teaches the history's landing length
  alone (the replay); live, what a landing takes is the merge service's
  own call to merge (`Etas.landed` keeps the `landing/u…` sample), never a
  call's reply: a call that joined a landing under way waited a part of
  it. A refusal is the merge service's word too (above).
  **The start table** takes a run whose messages name a round limit as
  a level of its own (`start/<type>/<batch>/<first>/capped`; one that
  names none stays with its class, so a thread reads the same class
  waiting to start and once started). Start, every run 60.1% to 59.9%;
  an hour or more 70.4% to 69.9%; no other cell moves.
  **Tried and not taken: each trades one cell for another**, and the
  rule is that no cell gets worse (base 39.0, 20.5, 23.6; 51.2, 23.3,
  10.6). The answer by the parts as a reading of the blend: 37.2, 21.6,
  23.4; 50.1, 23.3, 10.9 (and with flags for "in review", the rounds
  begun and "landing": 37.2, 21.8, 23.2; 49.9, 23.5, 10.9). A
  calibration bucket by the round a review is in: 38.4, 21.6, 21.8;
  50.7, 24.4, 10.8. A floor from the review's own length while a thread
  is in one: three quarters of every run 23.6 to 26.0. The start set
  right by how it has missed: the start 60.1% to 60.9% (said/true 0.86
  to 0.92, done by held 44% to 47%; an hour or more 70.4% to 67.7%).
  **Where the answer is short, and stays so**: at the moment a batch
  build's review begins it says 17 min where 24 are left (0.72 of the
  truth, done by held 38%), at the second round 30 where 46 are (0.73),
  and at the first call to land 15 where 9 are (1.26). The bucket by
  round would bring the second round to 0.81 at the cost above; if those
  moments matter more than the half-way cell, that is the change to
  take, and it is one function (`calibKey`).
  **The review** (GPT-6.2 Sol, one read: 4, four blockers and five
  more, the cap): a merge's own reviewer read as the thread's review
  and a refused call as a landing under way; a reviewed merge's answer
  read as a refusal, so the line's reading never filled; a listed
  landing task hiding a queue still ahead; the parts' keys leaning on
  one another through a shared root; the standing queue without the
  thread's own check; a held time whose words named a wait it left
  out; a held review time ahead of the task it follows; a no-limit
  review's allowance stretching the listed steps; the replay folding a
  reviewer ahead of answers asked before it was spawned; the newest
  landings lost at a restart. Each is fixed with a test (track.test.ts,
  work.test.ts, estimate.test.ts, host.test.ts "the line at the merge
  queue"); the fixes are unread.
  **Left out**: the cap's number (a status line that says "round 2 of
  5" is read as before; a brief's "one read" is not parsed: this
  batch's one-read slice ran 90 minutes from its first reviewer to its
  call to land, since the fixes are the time); the hour as a level of
  the landing's part of a run (the call-to-answer key carries the hour).

- **A persistent turn** (2026-12-15, `eta/persistent.ts`).
  Codex gives GPT-6.3 Astra Persistent 24 hours and renews that allowance
  every 12 hours. The host uses neither deadline as a forecast or a cap.
  It keeps task minutes, even on a partial list, plan minutes and real
  waits. For a history estimate alone it sends no time or percent. The
  desktop says “Estimating” or “Finishing” and explains the allowance on
  hover. Older hosts can still send `basis.budget`.
  - **Asked twelve hours apart at most** (`askNow`'s `gap`,
    `Etas.checkMinutes`). Every ask is a line into the turn, input to a
    model that may be asleep. On a persistent turn no two asks are closer
    than the budget's refresh, and a step that runs long (`over`) or
    minutes grown old (`stale`) is not asked about until the run, or the
    last ask, is twelve hours behind it: both are its way of working. What
    it learned at its first step, a review's start and a refused landing
    are asked once, as on any thread. While the model sleeps by its own
    choice (`busyWith.until`) nothing is asked: the ask would end the
    sleep (the registry refuses the line too, sessions.ts `asleep`).
  - **Score separately.** Keep the record and score progress. Skip
    Persistent in live learning, replay learning, blend fitting and
    calibration. The 13 finished Persistent board runs in the Dec 15
    audit came from one batch. They had 22 forecasts over 12 hours out.
    The old host kept no comparable Persistent percent series.

- **Minutes kept true** (2026-12-08; his order: "The threads should be
  constantly knowing to update the eta and percentage (as fine as
  possible) just as things go"). A thread could always rename a task's
  minutes; nothing made it, and nothing noticed when it did not.
  **The words** (threads.ts `buildListRules`): from 2026-12-08 a habit
  sentence followed the tried sentence (version 3 of
  `ESTIMATE_WORDS_VERSION`). Since 2026-12-17 the brief of
  [etas-briefs.md](etas-briefs.md) stands in its place (version 4): that
  keeping its expected time true is part of the job, what jobs like it
  took by stage, a list that names the landing (and a review's rounds,
  where one was asked for), and when to say the minutes left again and why. The level of
  version 4 starts from version 3's (`LEVEL_SEED`) and is learned apart.
  **Bytes**: a Codex build's first message is 5,328 of 5,632 with the
  brief at its fullest (src/shared/promptBudget.ts).
  **The carrier** is the list it already keeps: a task's name may say
  that its minutes are what is left ("Fix the parser (4m left)", "(10
  min more)", "(1h to go)": src/shared/estimate.ts, and the phone's twin
  in BoardTimes.swift; digits are the ASCII ones in both). No tool, and
  no percent of a step: a share of a step would have to be turned into
  minutes with the host's clock, and a board checks a task's minutes
  against its name. **A rename with no status is a rename** in all
  three folds (the server's todos.ts, the desktop's lib/tcserver/
  todos.ts, the phone's ThreadFold.swift): `TaskUpdate { taskId,
  subject }` once changed the estimate and left the name, so a board
  that checks a task's minutes against its name gave that list no
  times. Where a call names a task two ways, the estimate is read from
  the name the list takes (its active form, else its subject or
  content), then from the other.
  **A restatement** (`TrackStep.est.re`, `TrackRun.restates`) is minutes
  that take the place of minutes a step already had: other minutes, or
  the same number newly said to be what is left ("(10m left)" over
  "(10m)", once: `est.left`; the same words again are an echo, as a list
  written whole says them at every call). A finished restatement is
  judged against how restatements run, not against a first guess
  (`mine`). It is read at the
  level restatements have run at (`restateLevel`, kept under
  `restate/w<words>/<family>/<harness>` at each such step's end: what
  was left then took, over what the thread said was left), which starts
  from the level of its first minutes and is pulled to its own by what
  is judged; and it counts for more than a first guess (`RESTATE_SD`
  0.5 against 1.2: about four fifths of the answer for the step in
  hand), since a thread that says again is inside the step and knows
  what history cannot, and history knows only the step's kind. Weighed
  alike, a thread's "3h left" read as 50 minutes; now it reads as about
  70 more than before, at Opus's level of 0.61. From five judged
  restatements of a model the spread is the one they had, a third at the
  least. The host still corrects the level: a thread is asked for fresh
  minutes and never told its bias.
  **The percent and the time follow at once**: the row that renames a
  task is looked at in the same half second (`touch`), the time moves
  when it is off by enough to show (`hold`), and the percent is the work
  behind over the whole that time implies, counted on a point at a time
  between the thread's words; a fall comes only with a told move ("The
  percent").
  **The host asks** where a thread has gone quiet on it (eta/restate.ts
  `askNow`, pure; `Etas.checkMinutes` at the half-minute look): its
  first step is done and it has not said since (it has read the ground
  and is about to build); its review has begun and it has not said
  since; the step in hand has run half again past its minutes and five
  minutes over at least, once for each estimate of each step (by the
  step's name and when the estimate was said, so a list written whole
  that moves the task asks nothing twice); a call of its to land was
  refused since it last said, once for each refusal (by the merge
  service's word: a call a steer let go is none); its minutes are
  45 minutes of work old and the work has moved (a step ended, a review
  began), no more often than every 45 minutes; its list carries no
  minutes at all, after five minutes of work, once. Never inside twenty
  minutes of the last ask, never inside ten of the thread giving or
  changing minutes, never a master, a subagent, a thread at rest, one
  whose call to land is out or whose landing is in flight by the merge
  service's word (`EtasDeps.landingLive`: a steer lets the call go while
  the landing runs on), or one this host did not ask for minutes;
  past its first call to land only a refusal and a step run over are
  asked about. The line (`askLine`,
  `<estimate-check>`) goes into the thread's live turn at its next tool
  result and starts none (`EtasDeps.ask`, the registry's
  `whisperLive(…, true)`). **The driver owns the line's life**
  (`untilRead`): the ask answers true once the line is handed to the
  model (Claude Code: at the hook's hand-over), false when the harness
  does not take it (agy takes it only into an open prompt) or the turn ends before it is read
  (claude.ts `returnWhispers` answers it unread and keeps it out of the
  lines held for the next message, since it speaks of a task of that
  turn). One ask a thread is out until then, and only a line handed over
  counts: the cooldown runs, and `eta_asks` is written, from the moment
  it was read. A long tool wait past the ask gap, then his Stop, leaves
  no ask on record and none in his next message. An answer that comes
  after the thread has begun another run, or is gone, records nothing. It says why, asks for the task in hand and those after
  it to be renamed with the minutes left now, and says to change nothing
  where the minutes still hold: nothing is rewritten to look fresh.
  **The record**: `eta_asks` (each ask: why, the model, the harness, the
  words, and when a restatement answered it, inside a quarter of an
  hour; an ask for minutes a list carried none of is answered by the
  first minutes it gives, which are no restatement) and `eta_restates` (each restatement: whether it answered an
  ask, and when the host reckoned the work would end just before and
  just after, read with `leftNow`, which settles nothing: the work left
  alone, no wait and nothing held, so not the time a board showed).
  **The report** (`EtaReport.restate`: rows of the table on a computer's
  page in Settings, `reportTable`, and a line the command prints,
  `reportWords`): "Minutes kept true, the last 7 days: Opus on Claude
  Code, asked 14 times, it answered with minutes after 9. 6 of 9 builds
  restated. The host's reckoning was 12 min from the end after a
  restatement, 31 min before (17 restatements)." Builds and
  restatements are those of runs that ended in the window, whenever in
  the run the restatement was made. An answer is minutes given after an
  ask, first minutes for a list that carried none as well as minutes
  said again, so the table's row is "Answered with minutes" and the
  line "it answered with minutes after 9". A model that never answered an
  ask with minutes reads "it never answered with minutes", as one that
  gives none is named; one that gave first minutes once and never restated
  reads "it answered with minutes after 1". A host from before the record says nothing.
  **The review** (GPT-6.2 Sol, one read: 5, four blockers and five
  more, the cap): the same number newly said to be left was ignored; a
  rename with no status changed the estimate and not the name, and the
  folds disagreed; an ask its turn never read was held for the next
  run's first message; a harness answering late charged the next run; a
  finished restatement judged against a first guess; a second ask for
  one estimate after a list moved its task; no ask after a refused
  landing; the report's windows and its words "the time shown"; the
  phone's digits. Each is fixed with a test (track.test.ts,
  restate.test.ts, report.test.ts, work.test.ts, host.test.ts "minutes
  kept true on the host", sessions-notes.test.ts, fold.test.ts); the
  fixes are unread.
  **Measured**: the history holds 7 runs with minutes and 6
  restatements, so the replay cannot judge this (its row is the same,
  cell for cell); the record above is the measure, and what it says
  after a week of threads is the thing to read.
  **A master** is told in `plan_threads`' answer to call again "the
  moment work is added or a thread's brief changes, with its minutes as
  they now stand"; its own prompt (25 bytes left) is unchanged.
  **Not built**: asking a plan, a chat or a research thread (they are
  not asked for minutes at all); a percent of a step in the name.

- **Every answer judged counts alike** (`calibrate`). The replay judges
  each finished run at a quarter, half and three quarters of its length;
  the host remembers the answers it gave along a run (`Etas.shoot`: each a
  fifth again as far in as the last, as it was shown, held and past the
  gate's floor) and at the clean end of a run of five minutes or more
  judges the one nearest each of those marks (`marksOf`, within a fifth of
  the mark), so the host learns as the seed did. The answers are kept by run: those of a run given up with
  steps open are dropped when the next run begins.

- **The range** (`RANGE_UP_Z` 1.6, `RANGE_DOWN_Z` 1.7, each a count of
  spreads of the answer's misses on that side: `calibUp/<bucket>/<band>`,
  `calibDown/<bucket>/<band>`, the band how long the thread has worked,
  under 15 min, under an hour, or more; a band with under ten misses reads
  every band together). It is meant to hold the truth 8 times in 10 in
  each of six cells: a quarter, half and three quarters of the way through
  a run, for every run and for runs of an hour or more. The two widths are
  the least that do over the whole history. It is wide: in the middle the
  far end is 12 to 13 times the near end, about a third of the time below
  it and four times above. That is the doubt there is: nothing a thread
  shows tells a quarter of a long run from the end of a short one. Keeping
  the sides by worked band is what narrowed it (from 16 times, and from 19
  to 27 times in the rework that was undone). A review with **no round
  limit** (`reviewAsk`: its brief, its batch's rules in the preamble, or a
  later message says so) widens the far end by four long rounds, and the
  hover says so: of loops that passed two rounds, half ran two more and
  one in four ran four more. The time itself takes two usual rounds more
  (`NO_LIMIT_ROUNDS`, about 40 min): what a loop that has passed two rounds
  runs on in the middle. No brief in the history says what a no-limit loop
  takes, so it is no more than that. The widening is kept apart from
  the range's spread (`WorkLeft.allowance`, added last in `threadEta`, past
  any wait; `EtaBasis.noLimit` carries it in ms): a batch reading a
  thread's spread takes it off (`spreadOf`), since it is not doubt about
  the time. "No limit" counts only in a message that speaks of a review or
  of rounds; a later message that names a rule ("stop after 2 rounds")
  sets the limit again, and the far end moves at once though the time is
  held (`settle`).

- **The clock** (`eta/estimate.ts`, pure). `threadEta`: now plus the work
  left for a working thread, with **the waits the host knows, never
  guessed**:
  - the gate queue: the runs ahead and its own, **each priced by what it
    is** (`gateAheadMs`, `gateKindOf`: a batch's step by its kind
    whatever it is named, from the run's key, so a gate called Tests is a
    gate; a landing by its thread, `land` for a batch thread's, whose
    check is a typecheck, `solo` for one outside a batch, which runs the
    commit tier; the queue says who is ahead, gateQueue.ts `aheadRuns`).
    A kind takes the middle of its own newest five runs here
    (`Etas.gateEach(kind)`, from `GateQueue.onRun`, kept as
    `gate/<kind>`), else its own kept runs from before this boot, else
    the middle of every kind's, else 2.5 min, what a landing ahead has
    cost; the one running, what is left of it and a fifth of its length
    at least. Where the line the queue names is not the line the count is
    of, each run is priced as the thread's own. (The newest five of every kind mixed a
    landing's one-minute check with a commit tier's 3.4 and a release's 8:
    operations.md §3.2, §5.8.) Once its own runs, what is left of it
    (`GateQueue.runningFor`); the landing cannot answer sooner. Where its
    list names the landing, that floor is met at the first open task
    that names it: the task ends no sooner, what it adds there carries to
    the tasks after it and to the result, and a time held from an
    earlier look gives way to it (`settle`'s `floor`); with no task after
    the landing, the result rides with the landing's answer as before;
  - a usage limit: the work starts at the reset (`failure.limit.resetsAt`);
    with room already back, now; a reset the host does not know, or a stop
    the host resumes no more, has no time;
  - a thread not started: when its sibling is due, or when a slot frees
    (the outlook, below);
  - a review: the round its status line names and the cap it names are on
    the track (`track.review`), and each round's length teaches the
    `review` kind.
  A thread at rest, paused, errored, or waiting on his answer has no time:
  nothing is shown.
  `settle` is what is shown: a time holds until the new one is off by two
  minutes or a tenth of what is left (`hold`), so a row does not flicker.
  Beside the time shown is **the promise**: the first time shown, moved only
  by a move worth telling (`moved`, below). The time shown may creep, as a
  step that runs on is read a little further out at every look; the promise
  does not, so a thread that slips a little at a time still runs past it.
  From then it is **late**: `slip` (the wire's field since the council's
  round 8; `late` carried two meanings on older hosts, so no host sends it
  now and no reader words it) is the time shown less the promise (the
  new time less the plan: promised 8:45 and now due 10:00, it is 1 hr 15
  min, and a reader takes it from the time shown and has the plan; the
  plan is the one last told, so a move from 9:15 to 9:30 told at 9:05
  makes 9:30 the plan, and 10:00 then reads 30 min later, not 45), `at`
  is the fresh estimate, and no time in the past is ever shown. A new run
  starts clean. When two threads need the same merge slot, the board adds
  the wait to the later landing and its finish. It measures a slip from
  the time it showed, even after the queue clears.
  **A thread's tasks are settled in order**: a hold never
  leaves a later task ahead of the one it follows (two due 9:15 and 9:16,
  a fresh pass that puts both at 9:17: the list reads 9:17, 9:17, never
  9:17 then 9:16). A held time stands only inside what the host knows (`settle`'s
  options): never before the earliest the waits allow (`earliest`: four
  runs ahead on the merge queue at 13 minutes each rule out a time held
  from before they joined), and while what the thread runs has printed
  nothing for a while (`busyWith.quietSince`) never sooner than it was
  shown.

- **The batch** (`eta/outlook.ts` `outlook`, pure). Each child counts through
  the end of its job. At rest, only a [live or likely review](etas-forecast.md)
  keeps a build waiting. A remote host says so with `open`. A job
  without a time holds the finish open. Batch progress counts work through
  acceptance and excludes slot and merge waits. A new turn keeps the work
  from the earlier turns of that job. The scheduler still decides who may start.
  Its finish is its
  slowest path: the threads working now; the threads queued behind them
  (each starts when its `after` sibling is due, or takes a slot: one the
  host has free now (admission's cap less what runs), else the next one a
  working thread frees, this batch's or another's that has a time; a slot
  freed is taken by one waiter, and a waiter that starts holds its slot
  until it is due; two waiting on one sibling get its slot once, and a
  thread on another host frees none here; with no slot in sight it has no
  time); the threads the
  master said it will start; then the batch's own steps, one after another
  (a publish and a deploy written next to each other start together, and the
  later of the two counts: `OutlookStep.beside`, from batch.ts `beside`),
  each by its own runs under `bstep/<kind>/<workspace>/<name>`. With few
  runs, `stepUsual` gives more weight to the kind. For a step that ran on
  the gate queue the host uses the length the queue reports (`onRun`
  with the run's key, `Etas.stepRan`), never the time since it began to
  wait its turn (`bstep/<kind>`; before any run, what such a step took on
  the box, operations.ts `STEP_DEFAULT_MS` from operations.md §5.11:
  4 min for a gate (3.5 in the middle of ten), 8 a release (7.9), 12 a
  publish (6.9 on the Mac and 3 for the Windows leg), 2 a deploy from a
  release (1.9); the first build guessed 12, 6, 30 and 6. Counted as one
  sample for the kind). A step that already runs is
  under way beside the threads still out, never in their place. One that
  has begun but waits its turn on the gate queue (`GateQueue.stateOf`, by
  the run's own key, batch.ts `stepRunKey`: the master and the step's id,
  since two masters may each queue a step called Tests) starts after the
  runs ahead of it; the queue tells of a run once its start is set, so a
  look at that moment finds it running. The land step is the
  threads' own landings and is left out, until every thread has its result
  and it still runs: that is the engine's pass over the held branches of a
  batch that lands all at once, counted from when it was first seen.
  **Before then that pass is owed, and is a step still to start** (round
  8): the engine says how many branches the end will merge (batch.ts
  `mergeOwed`: those held, and one for each thread still out that works
  toward a branch), and while that is not none the land step stands after
  the threads and ahead of the end steps, by how long the pass has taken
  here (`bstep/land`, four minutes before any run). A last child due 9:20
  with Tests of twelve minutes reads 9:36, not 9:32. With thirty threads out, one
  of them runs long, so "all done" is not the latest middle: `allDone` works
  out the moment by which every one has probably finished, from each one's
  spread. **The finish is the latest time under it** (the status lane's
  ruling: the head never promises a time no row shows): the last end
  step's own row where one is still to start (it starts after every
  thread, allowing that one of several runs long), else whichever row is
  latest; the far end of its range keeps the doubt.
  When two local jobs need the merge queue at once, the next waits for
  the check ahead. Each length already includes its own check, so only
  the overlap delays the job and anything waiting for it.
  **The checks a landing still owes are rows, and the finish counts them**
  (the council's round 7). A batch that runs checks after each landing
  owes one run of them for every landing still to come (`lands`: a thread
  out, waiting to start or planned whose result is a landing, batch.ts
  `owesChecks`). The runs go one at a time in the order the threads are
  due, each starting when its landing is made and the run before it is
  over; the board lists the last run's checks (`Coming.landing`, ids
  `landing:<step id>`, "After Sync engine merges"), each with its time,
  and the end steps start after them. A thread that landed and is taken
  up again owes a run again (the engine runs the checks after every
  landing; `owesChecks` answers whether it has landed, and the host counts
  it as owing once it is in a later turn than the one it landed in. A
  turn is named by its count from the thread's first message
  (`Track.turn`: a message that reaches it mid-turn, or his answer to its
  question, begins none), and the turn of a landing is noted as the
  landing is made, on the host that runs the thread (`Etas.landed`, from
  mergeReview's `onLanded`; kept in `eta_landed`). It is the turn the
  merge was called in, by the call's own time (`Landed.askedAt`, the
  flight's start, kept on a held review for his merge past it; set against
  the turns' starts, `Track.starts`, `turnAt`), so a landing that answers
  after the next turn began, after a later call was refused, or by his
  merge past a held review is still the earlier turn's: the report it writes
  after its merge, a question to him in it and the background work it
  watches after are not another landing to come, while a thread sent back
  is; no clock is set against another, no look's timing is in it, and a
  restart reads it back. **Where that turn was never noted** (a landing
  from before it was kept, a thread whose rows are not read, another host
  that does not say) **whether the checks are owed is not known**: they
  are listed with no time and the batch has no finish (`lands: 'unsure'`),
  never one that leaves them out; it resolves when that thread's turn
  ends. One marked to land nothing owes none. A landing
  to come whose thread has no time keeps its checks in the list, with no
  time, after that thread where it is the only one. The checks still to start of a run
  in hand are rows the same way (`landing: {}`) once the engine names
  them. A check with no known length gives those rows no time and the
  batch no finish, and `heldBy` names it; one no engine named has no row,
  and while the end waits for it there is no finish.
  A thread still out with no time (errored, paused, waiting on him),
  a failed step with others behind it, a step nothing is known of, or a
  planned thread with no start leaves the batch with **no finish**: nothing
  is shown, never a guess. Then a step still to start has no time either
  (`threadsKnown`): its time would be drawn from the threads that happen to
  have one, and a master's report printed it as a finish (the field, release
  460: "then Gate: done about 9:05 AM" with a 41-hour chain unplaced). A
  step that already runs keeps its own, timed by its own run whatever else
  is known; the steps behind a failed one have none until it is run again;
  and a check that runs after each landing (`OutlookStep.each`, batch.ts
  `eachLanding`) is no part of the end's chain: it has a time only while it
  runs, and is not listed otherwise. **A thread at rest is done** by the
  batch engine's own test and no other (`EtasDeps.done`, batch.ts
  `threadDone`: a completed turn, no failure, no subagent at work, no
  landing in flight, a sub-master's own batch closed), whatever its task
  list still holds, so a planned thread that waits for it may start. (The
  first build asked for an empty list too: a thread idle between slices
  then had "no time", every entry waiting for it lost its start, and the
  report read "not started" with no times.) One idle before its first
  message or cut off mid-turn is not done and holds what waits for it. A
  message that takes a done one up again gives it a time again. A thread on
  a host out of reach is not done whatever it last said (`farKnown`'s
  `down`), and has no time: the batch's own end holds for it the same way.
  A thread the batch landed and that was then archived is done as well: it
  is looked for by title among the batch's own landing record
  (`EtasDeps.archived`) only for a name that no thread still listed and no
  planned entry answers to, and only where the name means one archived
  landing. A batch's threads on other hosts are known at
  once from this host's own record (`farKnown`) and timed by their own host
  over the link (`eta.board`, every half minute); one still out whose host
  has given no time holds the finish open, and a time its host gave while
  it worked is dropped once it has stopped or errored. **Where a far
  thread stands is its own host's word, said with its time** (round 8:
  `eta.board`'s `states`, `Etas.states`, `FarState`): this host's record
  of it may be from its last turn (he sent it back to work on the Mac,
  and the record still says idle). The reply's state is taken over the
  record once it answers a read begun after the record last changed
  (`farSeen`, `farStates`); a record that moves is asked about at once
  (`farWant`: one read at a time, the next behind the one that is out).
  Where the two cannot be set in order (an older host that sends no
  state, an answer from before the record moved), a time for a thread
  recorded at rest is unresolved: the thread is neither done nor timed,
  and nothing that waits for it starts on the record's word. The same
  answer says which turn the thread is in and which it landed in, for the
  checks after a landing (above). Hosts are asked at once, so a slow one
  holds no other's answer back. **A time another
  host gave is no time once its moment has passed**: it is dropped before
  the plan is made, never counted on as a fresh minute from now, nothing
  behind it is timed from it, and its host is asked again (at most once
  in ten seconds). What that host says next is told as it arrives
  (`readFar` → `lookNow`), a reply that takes a time away too. A reply
  that was out when its host was seen to drop answers nothing for that
  host's threads (`farLeft`): what it carries may be from before the
  drop, and only a read begun since clears the thread or times it.

- **A sub-master's batch is required work** (round 8). The engine does
  not count a master of its own done until its batch is (batch.ts `done`,
  `subBatchOpen`), whatever its own turn has left. So its row on the
  board above is its batch's finish where that is later than its own
  time (`subFinish`, `joinEta`), and it has no time while that batch has
  none: the head above then says no finish and names it. The batch above
  is looked at again whenever the sub-batch's forecast moves (`publish`).
  Two masters that named each other are not asked in a circle (`looking`).
  Its own turn is work too: stopped on a question to him it has no time,
  whatever its batch says. Its turn over (`watching`, as a master with a
  batch open rests), its row is its batch's finish, and of its own time
  only minutes it stated itself and a wait it is in (its own landing in
  the gate queue) still count. To the host that runs the batch above it
  says `watching` too (`Etas.states`), so its time there is this one. One at rest that has named
  threads and started none is not done either, though no batch is open
  for the engine to speak of: its row is its plan's finish. A sub-master's
  row says no slip; its own board does.

- **One forecast** (the design council's round 6, and the two reads of its
  fixes). Everything the outlook works out from the threads' own times is
  one plan: each thread not yet started, each thing that is coming, and
  the finish. A row, what waits for it and the head are read off the same
  look. A thread not started has one length (`queuedLength`): what it
  will itself show the moment it starts, by the working row's own
  reckoning (`workOf`), so its time does not jump at its start. One that
  worked before and waits to go on, a resume queued at boot, has what its
  tasks have left, or with no list its master's minutes less what it
  worked; a new one its whole length, by its master's minutes where it
  gave them. Its row is the plan's own entry: it was
  once recalculated beside it, so the row said 9:03, the head 9:02 and a
  pending step started at 9:02. Which kind of thread it is, its rows say:
  until they are read it has no length, and the batch is looked at again
  when they are.
  **The plan is counted from where it stood** (`OutlookInput.from`,
  `eta/schedule.ts`). A thing that could start now and has not is, at
  every look, a minute later than at the last one: a sole planned thread
  of an hour read 10:00, 10:01, 10:03. So the host keeps the moment the
  plan last moved (`anchors`) and asks the outlook twice: counted from
  now, and counted from that moment. Only what is free to start is
  counted from the earlier moment; every wait the host knows (a thread's
  own time, a slot, the merge queue, the checks left) is in both as it is
  now, so the kept plan can never put a step before the work it waits
  for. The kept one is shown while it times the same things and each of
  its times is ahead and close to the fresh one (`stands`: `hold`'s two
  minutes or a tenth); else the fresh one is, whole, and the plan is
  counted from now. It is kept so for five minutes at most
  (`PLAN_HOLD_MAX_MS`): a day of work planned at 9:00 and not begun at
  11:00 is a day from 11:00, never 9:00 the next morning, and what waits
  for it moves with it. A wait that ends or begins, a thing that joins or
  leaves, and a plan the master states again or gives another
  prerequisite, is another plan (`planShape`, `setPlanned`): it is counted
  from then, never from before it could start. No thing still to start
  ends before the next minute, in the plan as on its row (`least`): what
  waits for a one-minute thread starts when that thread's own time says,
  never a minute before it. (The first build held the times themselves:
  a held Tests stood at 10:00 under a thread the merge queue had moved to
  10:05, and a second run of the landing checks did not move a long
  Release.)
  **Threads not started are admitted as the scheduler admits them**
  (scheduler.ts): at each slot that opens, the oldest thread that is ready
  by then, never one whose wait is unmet, so a younger thread that is
  ready starts in a free slot while an older one waits for its sibling.
  The scheduler asks no length of a thread before it starts it: one whose
  rows are unread takes its slot all the same, and when it frees it is not
  known. One whose start is reserved (among the scheduler's `live`, still
  marked queued) starts on the slot it holds, and takes no other. The
  line is the host's whole line, as the scheduler itself has it
  (`Scheduler.line`: its waiters in the order its pass takes them, and
  whether it admits any now): a thread of another batch that waits for a
  slot here takes its slot in its turn, and is no row and no part of the
  finish here. One of them that waits for a thread of its own is behind
  that thread: the slot it frees is the waiter's, never a younger thread
  of this batch's, and the thread it waits for is read at that look.
  While the scheduler admits nothing (memory low, held) no waiter has a
  start, and the batch no finish; the cap moving, memory crossing its
  floor and the boot's hold ending are each looked at as they happen
  (admission's `onChange`, index.ts). **A thread the master will start
  waits for a slot too**, behind the threads already waiting: it takes
  the latest slot open by the time it is ready, else the next to open (a
  ten-minute plan on a host whose one slot is held until 9:30 ends 9:40,
  not 9:10), and with none in sight it has no start. Planned threads are
  placed in the order they are ready, the master's order for ties, never
  the order they were named in (one that waits for a thread due 9:30
  holds no slot from 9:00 while one ready now waits behind it; ready
  means all it waits for is probably done, `plannedReady`); one with
  no length known takes its slot all the same, and when it frees it is
  not known. A slot open before the thread that has it is ready stands
  free until then (`gaps`): a planned thread starts at the earliest of a
  slot of its own and a stretch it fits in (a slot free now beats a
  stretch that opens at 9:20), and one that fits in a stretch
  runs in it (two older threads of another batch that wait for a thread
  due 3:30 leave the free slot free until 3:30). The host gives the outlook its slots whenever the batch has
  a thread waiting or a plan. A host that says
  nothing of its slots puts no such wait on it. A
  slot opens when a thread that holds one is due: one of this batch with a
  harness up (`OutlookChild.holds`, from the scheduler's `live`; one
  stopped on a limit holds none), or one outside the batch, whose time is
  read at that look (`slotsFor`: an outside thread that has stopped for
  him with its harness up has no time, and frees no slot the forecast can
  count on). A host over its cap pays that down first: `slots.free` below
  zero drops so many of the first slots freed, the one a reserved start
  frees among them. A queued thread whose
  `after` is a thread outside the batch gets that thread's time, or none,
  and then neither it nor the finish has one (`OutlookChild.outside`);
  such a thread answers to no planned name, whatever its title, and hides
  no archived landing of the batch's own under that name. Nor does the
  title of the very plan that waits ("Search API client" after "Search
  API"): a plan never waits for itself.
  The checks still to start after a landing are the engine's list
  (batch.ts `landingLeft`, `checksLeft`), since a check keeps the last
  landing's outcome until it runs again and its status cannot say it is
  still to come. One that has begun and waits its turn on the merge queue
  is timed after the runs ahead of it, on its own row.
  **A state change is looked at at once** (`Etas.onMeta` → `lookNow`). A
  thread's state for this is what decides whether it has a time and
  whether another may wait for it (`stateOf`: its status, why it stopped,
  whether its host will take it up again and when, its batch, the thread
  it waits for). When it changes, its own batch and every open batch with
  a thread still to start (which may wait for this one, or for the slot
  it holds) are looked at then, and the board, the rows whose time moved
  and the briefs hear in the same breath, not at the next 30-second look.
  An archive is such a change, of a batch's own thread whether or not its
  state was ever pushed here: the thread that waited for it waits no more,
  and a batch it held open with no time has one. So is every move of the
  merge queue, a batch's own step on it too (gateQueue.ts tells of a run
  with no thread of its own), a run of it ending, and whatever else a
  batch's times rest on in its engine: a landing's run of checks joining
  the line or ending, a step beginning or ending, the batch closing
  (`waitsChanged`, from the gate queue and batch.ts `onTimesMoved`; a
  check leaves the list of those still to start as its step begins, so it
  is never neither). So is a host's link opening or closing, and this
  host's record of a far thread changing, a plan stated, and the model
  learning a length (a task or a run ending anywhere corrects every
  thread's time: `sample`). A row that moves a thread's time (new
  minutes, a task done) has its batch looked at inside the same half
  second (`touch`), and with it every batch that waits for a slot here
  (`around`). The half-minute look tells its rows with its head the same
  way. **Each forecast has a number** (`revs`; round 8): the head's push
  carries it and so do the rows that left with it, and the desktop holds
  such a row until the head with its number is in and applies the two in
  one turn (`forecastStage.ts`: a second at most, then the row alone), so
  a row never says 10:00 under a head still saying 9:15. The phone reads
  each frame as it comes, as before. What counts as moved is set against the rows as they were last
  told (`rowsTold`), never the look kept for reads: a board someone else
  opened makes a look of its own, and a row moved since must still leave
  with the next head. **One forecast is told together**: `lookNow`
  marks the batch, and one microtask later each marked batch is looked at
  once, however many events marked it; the rows whose time moved leave
  with the batch's own times (`onThreads(ids, together)`, which the board
  digests send at once, then `board-eta`), so a head never shows one
  forecast over a row from the one before. A read inside that turn is of
  a fresh look. Inside that flush each thread is timed once, and each
  one still to start has its length worked out once, for every batch that
  asks (`Once`, eta/flush.test.ts), but for what turns on when it is
  asked: a thread at a limit or queued, one at rest with a time, a
  subagent asked after for the thread above it. A change heard inside the flush drops what it touches,
  and nothing is kept past it. These looks are the forecast and its pushes
  alone (`publish`); the reads of other hosts and the lines for the master
  stay the tick's, and a batch has one read of its far threads out at a
  time, so a late answer never lands over a newer one (`readFar`). A batch
  the engine has closed runs no step, whatever its stored list holds: it
  has no finish, and no kept answer gives one back. An answer is
  kept for a second and never past the first time it names
  (`looks`' `until`).

- **What is coming** (`plan_threads`, master only). A master names the
  threads it will start and has not: the whole list each call, each a title,
  a type, its own minutes and the titles it waits for (`eta_planned`). The
  board shows them with a start and an end, and the finish counts them. An
  entry leaves the list when a thread of the batch starts with its title,
  here or on another host (`matchTitle`: the entry with the same words,
  else the only one that holds the title or is held by it as whole words;
  where two could be meant neither goes; a thread takes one entry, once),
  so nothing shows twice. `Coming.from` says `master` when the master
  supplied minutes and `history` when the host used past jobs alone.
  The host reads `job/<type>/<family>/<tier>` for the recipe's model.
  `masterLength` multiplies the minutes by the ratio of work through
  acceptance to the minutes given. It reads only `planRatio/<type>/job`
  to exclude older first-turn samples. With fewer than three judgments
  the host takes the geometric mean of that estimate and the class
  length if it has one. The next reported delay after an addition carries
  `threads-added`, the count and up to three titles from the latest call
  that added entries. Starting a named thread does not erase the cause.
  A chain
  of entries adds up: each starts when what it waits for ends, one that
  waits for several starts when all are probably done (`allDone`), and only
  the ends of chains are counted in the finish, each with the doubt of its
  whole chain. The tool's answer says what the finish is made of
  (`finishWords`: every thread by a time, then the batch's steps and how
  long they take; and, where "every thread" is later than the last one's
  own time, that one of several is likely to run long). An
  entry that waits for a name matching no thread and no other entry, or
  for a thread with no time, or in a ring with other entries, shows with no
  time, and the tool's answer says which name matched nothing. `BatchEta.coming` is the planned threads, then the
  batch's steps, in the order they are expected.

  **Replay, December 17.** Over the 30 days ending at 19:10 UTC, the
  store retained 19 batch finishes and only two days of display samples.
  The table gives median absolute error in minutes at the same three
  readings as `accuracy.ts`. The partial replay used the job fixture,
  plans visible by each reading, and ratios from jobs already closed.
  It kept the recorded forecast when no schedule could be rebuilt.
  The logs lack historical slot counts and the full batch step list.
  Some masters added most work after the opening forecast. This test
  cannot establish live accuracy.

  | Reading | Recorded | Partial replay | Rebuilt | Goal |
  | --- | ---: | ---: | ---: | ---: |
  | First | 87.4 | 94.4 | 12/19 | 45 |
  | Halfway | 37.2 | 33.1 | 13/19 | 20 |
  | Last | 3.8 | 3.8 | 8/19 | 5 |

  Separately, `schedule.ts` `jobBatchShots` passes child readings through
  `batchShots` with the time to acceptance as truth. At five-minute
  intervals with at least two timed jobs, the median miss went from
  36.5 minutes over 793 readings to 34.2 over 803. On December 17 the
  moves to 1:23, 2:09 and 3:03 PM Central carried 5, 8 and 5 additions.

- **Kept current** (`eta/host.ts` `Etas`). A row that moves a track, a meta
  that changes, the gate queue: the thread's row on a watched board is
  looked at again (`onThreads` → `BoardDigests.waitsMoved`). Every 30 s
  (`ETA_TICK_MS`) each open batch is looked at whole; an outlook that
  changed is the `board-eta` push, to the sockets watching that board. A
  master's brief elsewhere (the Masters page, the menu bar) reads no board:
  `MasterBrief.eta` is the finish as shown when the briefs were asked for,
  and the `master-eta` push keeps it current (`Etas.onFinish`, to every
  socket and to this host's own watch; `foldMasterPush`). It is sent when
  the instant itself is another (the reader rounds it against its own
  clock, so the host does not round for it) or lateness began or ended, and
  with null when the finish goes. A host that pushes says so in its answer
  (`MasterBriefs.etaLive`): a finish from one that does not (the build
  before the push) is as of the ask alone and is dropped
  (`MastersWatch.fill`), and a host out of reach says none. A batch that
  closes sends its board one last `board-eta` with nothing in it.

- **A time that moves** by a quarter of what was left when it was last told,
  and ten minutes at least, or that goes late (`moved`), is one `eta` entry
  in the master's timeline (`BatchTimeline.eta`: the new time, the one
  before, a cause from what changed, `whyMoved`; its `text` is the cause
  alone, `moveCause`, with no clock time in it, since a time written on the
  host would be in the host's zone: the reader says the time with
  `etaMoveWords`) and one line the master reads at its next wake
  (`<eta-moved>`, by `registry.whisper`: never a turn of its own). **The host raises no notice to him for it**: the master
  decides whether a slip is worth a status or a needs-you item.

- **The history of a thread's times** (`eta/history.ts`, table
  `eta_history`; 2026-12-07, his order: "see on landed threads what their
  etas were and when they actually finished and how the etas changed over
  time"). For every batch thread, on the host that runs it: the time first
  said (`first`: when, the time, the step it was on), each told move
  (`move`: when, from what to what, why, the step that caused it and the
  step it was on) and the end of its run (`finish`). One row each, written
  as it happens, so it is there after a restart. The first is the first
  time given out of the thread (`said` → `firstSaid`: a board's answer, its
  row's digest, a master's report, the tick): a board may read before the
  half-minute tick, and what it read is what the history opens with; a
  time worked out for the look and given of another row alone is not said.
  **The moves are the ones
  the timeline tells** (`moved`: a quarter of what was left, ten minutes
  at least), and they are the same ones by construction: `tell` reads a
  thread's plan (the time as last told) from its history, so the timeline
  fact and the history row are one decision, and a move across a restart
  is still told. Smaller moves are not kept: a time creeps a minute at
  most looks, and hundreds of rows a thread would say nothing he was not
  shown. **The finish is when the run ended**: the turn over and the
  thread at rest (the track's `run` fact, `turned`), which is the moment a
  Landed row's clock says and the moment the fit's samples are measured
  to. A landing comes a minute or so before it (the report is written
  after the merge); a stop mid-turn ends no run, nor does a turn that
  failed (a harness reports that one complete too: the thread's
  `failure` says so), nor the rest of a master of its own whose work goes
  on (its batch open, or threads named and none started: `ended`,
  `unended`): the run stays open, nothing is said of how it went,
  and its history goes on when it is taken up. A run that ended while the
  host was down (its last rows saved, its history not) is found when the
  thread's rows are next read: an open run takes the end of the last
  completed turn its rows hold (`ensure`, `Track.ended`; `past` and
  `pastOf` ask for that read), only where that end is no earlier than
  the last time said of the run (an earlier one is another run's, or the
  rows were not read whole), and never for a master of its own, whose end
  is its batch's. A row the table would not take (a busy file) is owed
  and goes down in order at the next write or tick (`retry`), so the plan
  a restart reads back is the one the master was told from; while a row
  is owed the thread reads as kept with nothing said yet, and a table
  that takes none for five hundred rows costs those threads their whole
  history (`torn`), never a part that would read as another run's. A thread whose master is another host's is kept the
  same way on its own host, by the half-minute tick (`tick`: "elsewhere"),
  and nothing is told there. A run is the rows from a `first` to the next
  `finish`; a thread taken up again starts another, and a later turn that
  ends with no time said leaves the last timed run standing (it is that
  work's account). A thread at work when its host first kept times has
  a history that begins then: its first row is the first time kept, not
  the first it ever showed. A thread no time was ever said for has one `finish`
  row: kept, none said. A thread with no row ended before its host kept
  any. A thread keeps its open run and the one before it: older runs go
  as a new one starts. Rows go with a removed thread, and after ninety
  days.
  **One field carries it**, `EtaPast { kept, first?, moves, more?,
  finish? }` (contract-eta.ts; instants only): on a row's digest once it
  is at rest (`BoardDigest.past`, where `eta` stood; absent from a host
  that kept nothing for it) and in `eta.get`'s answer (`past`, which for a
  thread nothing was kept for says when it came to rest, from its rows).
  `moves` are the newest four, `more` counts the rest. No new call.
  **The words** are etaWords.ts `pastLines` (a list: "1:10 AM, First said
  about 2:10 AM"; "2:05 AM, Moved to about 3:00 AM: a check failed before merge"; "3:34 AM, Finished 1 hr 25 min later than first said,
  35 min later than last said"), `pastFinish` (one line) and
  `pastSentence` (one sentence for a reader with no pointer). A time is
  rounded as it was said then; a line before the finish says its day only
  where that is another day than the finish's; "last said" is the plan as
  last told, not the time shown in the final minute, which is right by
  then. Within two minutes is on time, counted from the time as it was
  said (one said to the hour, "about 3 AM", is 26 minutes early at 3:26,
  whatever minute the host had in mind).
  **Where he sees it**: a Landed row's menu on the board ends with
  "Expected times", a submenu that holds the list (master/pastTimes.tsx
  `pastMenuRows`, hooked in MasterView's `orderApi` `rowsFor`, once the
  row's host has sent its digest: `BoardDigests.has`); the row draws
  nothing new at rest, and its clock carries the sentence as its
  `aria-description`. Not a hover on the clock, which S1 ruled first: the
  clock fades under the pointer and the row's actions lie over it. The
  thread's own strip, at rest, says "Finished 3:34 AM, 1 hr 25 min later
  than first said" where its finish stood while it worked, and a press
  opens the list (ThreadFinish.tsx `ThreadPast`, `StripPast`; asked once
  through `eta.get`). A thread nothing was kept for says "No expected
  times were kept"; one no time was ever said for shows nothing. No
  picture of the estimate over time: seven lines of times say it.
  **How it relates to the samples the fit learns from**: both are measured
  to the same end, a run's, and neither reads the other. The samples
  (`eta_samples`) are by kind and nameless: how long a step, a run, a
  check took, and what the answers given at a quarter, half and three
  quarters of a run missed by (`calibrate`), weighted and fading; they
  correct the next thread's time. The history is by thread and is what he
  was told: it corrects nothing. It is where the fit's known faults show
  on one thread (a long run's first time said is short by about half,
  below), and what a later replay could be checked against, since it
  holds what was shown and not what would be worked out again.
  Two reads by GPT-6.2 Sol (5, then the fixes alone: 5): the first named
  five faults and a renderer one, the second nearer cases of four of
  them; all are fixed with tests (host.test.ts "the read of the history",
  "the narrow read of those fixes"; etaWords.test.ts), the second read's
  fixes unread.
  A turn he stopped that its harness reports complete with no error
  (Codex does) is no finish: the registry stamps the settle row of his
  Stop `stopped: true` (sessions.ts, beside the stopped error row), and
  every fold reads it from the row (track.ts), live and in a track
  rebuilt from the rows after a restart.
  Left: a thread stopped on a usage
  limit on another host has the time its own host gave as its first,
  though the master's host withheld it from the batch's finish; a finish
  and the row's clock are read from two places and may fall a minute
  apart when the thread comes to rest within a few milliseconds of a
  minute's turn; rows owed when the host goes down are lost (the history
  then misses those lines, and a move may be told again).

- **What a master's minutes are set beside** (`classLines`; thread-
  estimates.md §5). A master's minutes for the threads it planned were
  round guesses (300, 600, 1,440) for want of a reference class, and its
  finish slipped because work was added after the estimate. So
  `plan_threads` answers, after the times: for each type it planned, what
  threads of that type started in a batch have worked here, in the middle
  and for 8 in 10; once three are judged, how its own minutes have run;
  what a review round costs (the host's own `review-round` once it has
  ten, else 10 min under /sol-loop and 25 under /council) and how many a
  review runs (2 to 3 in the middle, 6 at the long end), so it counts the
  rounds its own rules allow; and to give each thread its own working
  minutes, not a person's, and call again as soon as work is added.

- **What a master is told.** Every batch thread's settle report ends with
  the times of the threads still out, what has not started and the finish
  (`Etas.linesFor`, eight threads at most); `list_agents` rows carry
  `expectedDone`; `plan_threads` answers with the times. A thread hears its
  own when it posts a status: `post_status` answers "posted. The board
  shows your result about 3:40 PM Central" (`Etas.statusNote`; a master
  hears its batch's finish), and when its sentence names a clock time that
  disagrees with the board's by more than the board's range, that it does
  and to post again with the board's time or say why (`statusTimeClash`).
  The status is posted either way.
  The finish on the board is the host's number.

- **The wire** (`src/shared/contract-eta.ts`). `Eta { at, low, high, asOf,
  late?, basis }`; `ThreadEta` adds `step`, `steps` (12 at most, `more`),
  `after` (its review and its landing where the host counts them after
  the list), `startAt`, `progress`; `BatchEta { finish?, coming }`. A board row: `BoardDigest.eta`,
  and its subagents' times `BoardDigest.agents` ("Subagents").
  The board: `BatchBoard.eta` and the `board-eta` push. A master's brief
  (the Masters page, the menu bar): `MasterBrief.eta`, as the host last
  showed it (`finishShown`: a read that settles nothing). Reads: `eta.get {
  sessionId }` (any thread or subagent, for its own header), `eta.board { masterId
  }`, `eta.report {}` (how good the times have been: "The report"),
  `eta.usual { kind }` (how long a `gate`, a `landing`, a `step/<kind>`
  or a `command/<the command>` has been taking: for a running command's
  "usually 8 min"; "Commands"). All four are `read`, and relayed over a link.

- **His timezone** (`src/main/server/zone.ts`). The desktop sends its IANA
  zone with `session.focus` when a thread is in focus; the host keeps the
  newest as the `owner.zone` setting, taken from this machine's own window
  or from his paired desktop's key (admin, and no device's), never from a
  key that may merely operate. `hisZone` is that; else the zone
  his desktop told Work's digest (`workDeskZone`, `work_digest_settings`:
  a host deployed while he is away, or a desktop whose build is from
  before it sent one, has heard nothing on `session.focus` yet); else the
  host's
  own. Only text for an agent or a notice uses it. A thread that talks to
  him reads the zone in its prompt (`zoneLine`, with this computer's beside
  it where the two differ), and nothing where only the host's own is known
  (`saidZone` is null).

- **The words** (`src/shared/etaWords.ts`). One function says a time
  something is due, `dueClock`, so the head, the column, a thread's strip,
  the Masters page and the menu say one instant in the same words (the
  design owner's ruling, round 6: the column once rounded any time on a
  later calendar day to the hour and worded it unlike the head, "Tue 12
  AM" under "about 12:20 AM tomorrow"). It rounds by how far off the time
  is, never by the calendar: to the minute within half an hour, to five
  minutes beyond, to the hour only from twelve hours off ("Wed 11 AM",
  said with no minutes). A later time never reads earlier than a nearer
  one: where the coarser rounding would fall behind the last time the
  finer one says (9:41:01 against 9:41 half an hour off; 9:20 PM against
  9:19 PM twelve hours off), or run ahead of the first one said past
  twelve hours (11:38 PM as 11:40 over 11:39 PM), the finer one is kept
  (`dueAt` is the instant said, and a test walks forty hours of it from a
  spread of moments). Rounding never leaves the
  time's own local day: 11:37 PM a day off stays "Tue 11:37 PM", minutes
  as they are, where the nearest hour is the next day's midnight; an hour
  the zone's clock skips keeps its minutes too. The board's own words are
  never a clash with a status that repeats them (`statusTimeClash` takes
  the reader's `now` and sets clock against clock: "Wed 11 AM" for 11:29
  agrees, and so does "Sun 3 AM" for 1:40 AM on the night the clocks go
  forward; a time named that night is read as the clock ran, and a day
  the status names must be the board's). In the hour that comes twice
  the night the clocks go back, a time says which it is ("Sun 1:10 AM
  CST"). Another day is said day first with the short weekday, "Tue 12:20
  AM"; past six days the date, with a comma, "Dec 15, 9 AM"; today has no
  day word and nothing says "tomorrow". A day gone by is its date too
  ("Dec 7, 11:59 PM", read just past midnight while that time still
  stands), never bare and never a weekday next week's could share. A
  range whose ends round to one instant is that instant, said once. The stretch that comes twice is
  found by the zone's own change (`offsetOf`), which is not an hour
  everywhere: Lord Howe's is half of one. With no zone named the words
  are in the device's own, asked of the runtime at most once a second
  (`localZone`) and the key of the formatters kept: a zone that changes
  under a running app is followed, not held until the next restart. `etaWords` is "about " before
  it; never a time long past. `clockWords` says an instant as it is, to the minute, with
  the same day words (a limit's reset, the time a moved time was).
  A finish that has slipped past the first time shown for it says so in
  words, never in a colour (amber is for what needs him): `laterWords`
  after the time in a line ("Done about 10:30 AM, 45 min later than
  planned"), `lateFact` as a row's one fact ("20 min late").
  `noFinishWords` says why a batch with work left has none ("No finish
  yet: iPad layout has no estimate", from `BatchEta.heldBy`; "no thread
  is called Foundation" where a planned thread waits for a name that
  is no thread of the batch; `noFinishParts` keeps the name apart so a
  long one is cut before what happened to it). `etaLive`
  is whether a time still stands: one whose moment passed two minutes ago
  outlived what it was worked out from (a sleep, a silent link), and is
  drawn nowhere until the host answers; short of that a time just passed
  is said as it was (9:10 at 9:11 reads 9:10: the minute it is read in is
  a time nobody gave). The board's "Done by" asks the same question
  (`expiryOf`, boardModel.ts): a group whose times have all passed says no
  word, and the list is laid out again when one more does, never each tick.
  `etaLine`: the time, then ", 30 min later than planned" once it has
  slipped, the board's own words, for a master's report too. `rangeWords`,
  `basisWords` and `etaTitle` for the hover; `etaMoveWords` for the
  timeline; `usualWords` and `usualLeft` for a running command.

- **What a thread is told** (thread-estimates.md §3, §7). One sentence in
  the build rules (threads.ts `buildListRules`), the wording tried on
  thirty past briefs, word for word (threads.test.ts holds it): "End each
  task's name with your estimate of your own working minutes for it, as
  an agent, not a person's, as in "Fix the parser (6m)"." What follows
  it since 2026-12-08 is the habit of keeping them true ("Minutes kept
  true"), and since 2026-12-17 the brief the host fills for that thread
  (`Etas.jobBrief` through eta/like.ts, so the words pull in nothing of
  the estimator; [etas-briefs.md](etas-briefs.md) has the words): past
  ranges by stage on its model, each clause left out under five
  finished samples. It took the place of the one line "Threads like
  this one worked 41 min in the middle (15 to 118 for 8 in 10)." In the
  trial that line put the raw level at 0.61 (Opus) and 1.42 (Sol) of the
  truth where the sentence before left it at 0.29 and 0.41, and raised
  the rank correlation from 0.72 and 0.67 to 0.79 and 0.75. A table of
  operation times in the prompt flattened Sol's ranking and a checklist
  of forgotten steps made Opus worse: neither is sent. Change a word of
  the sentence and it is to be tried again (§3 says how), and takes a
  new number (`ESTIMATE_WORDS_VERSION`). **A clock**: `post_status` answers a
  working thread with the time now and how long its run has worked ("It
  is 3:01 PM Central; this run has worked 1 hr 20 min.", `clockNote`;
  with or without a time on the board, never a master): with a clock an agent
  judges how long a thing took almost exactly, without one it misses by
  2.6 to 5.4 times (public-knowledge.md TL;DR 5). One line in
  `MASTER_MECHANICS` (the playbook's core since 2026-12-19): `plan_threads`
  names every thread before the first start, again when work is added, and
  "when" comes from its reports' times; what a master's minutes need is in
  the tool's answer (below). `plan_threads` is listed to a master alone.

- **History and the seed.** `bun scripts/eta-history.ts` reads every
  finished root thread of a host's database (read only, by session id, hot
  and cold file) into traces of the few rows the track reads, with no text
  (a message is its length and two facts about reviews, read in SQL; a
  status carries when the work last showed life before it),
  each with its model, effort, master and the sibling it was queued
  behind. `bun scripts/eta-replay.ts --write` plays them
  and writes `eta/seed.json` (the table and the blend) and
  `eta/replay.fixture.json.gz`. Run both to seed from a newer history
  (half a minute, then two seconds).

- **How far off it is** (`eta/replay.ts`, `eta/replay.test.ts`). Finished
  threads are played in the order they ran; at a quarter, half and three
  quarters of each one's working time the estimator is asked what is left,
  knowing only what it had learned from threads that had ended before this
  one began (one that began before another and ended after it is unknown
  to all of the other's answers), and the blend is fitted again every 250
  threads on the rows in hand. Only runs that came to a clean end, every step done, are scored,
  as only those teach the host. History holds no estimates of a thread's
  own, so this measures the floor: a thread that names no minutes. Three
  more things are measured since the research (2026-12-07):
  **the start**, the answer before a run has worked (`START_POINT`,
  scored and never judged into the range); **how often "done by" held**,
  the share of runs that had ended by the time said (`ReplayRow.held`);
  and **the batch's finish**: each past batch of three threads or more is
  looked at every half hour of its life (`batchLooks`), and where two
  threads or more were at work, those and the threads queued behind them
  go through the outlook with the times the estimator gave them, and its
  finish is set beside the moment the last of them ended (`batchShots`,
  in worked time: a stop for a limit or for him is in neither). The
  replay keeps no half-life, where the host halves a sample in a month:
  with one, the early cells improve by a point and three quarters of
  every run worsens by a point and a half ("Two fits": the same dial).
  On the box's 5,214 finished threads (`bun scripts/eta-replay.ts --md
  <label>` prints a row), over the 3,981 clean runs of five minutes or
  more after the first 30%, 1,160 of them an hour or more (the first
  build's clock: 4,002 and 1,179), the middle miss as a share of the
  run's whole length:

  (C and D change no cell of this table but the last row's range: C is
  the waits the host reads live, D the batch's range and a chain's far
  end. With D the batch's last row holds the truth 84% of the time, and
  "every thread done" 81%, from 69%: "The batch's finish, measured".)

  (The slice of 2026-12-08, "Review and landing from the start", moves
  the start alone: every run 60.1% to 59.9%, an hour or more 70.4% to
  69.9%.)

  | | the first build | counted right (A) | the start table, the level (B) |
  |---|---|---|---|
  | Every run, a quarter in | 38.9% (11 min) | 39.0% (11 min) | 39.0% (11 min) |
  | half way | 20.4% (6 min) | 20.5% (6 min) | 20.5% (6 min) |
  | three quarters | 24.1% (7 min) | 23.6% (7 min) | 23.6% (7 min) |
  | Runs of an hour or more, a quarter in | 51.0% (57 min) | 51.2% (57 min) | 51.2% (57 min) |
  | half way | 23.5% (26 min) | 23.3% (26 min) | 23.3% (26 min) |
  | three quarters | 10.9% (14 min) | 10.6% (14 min) | 10.6% (14 min) |
  | The start, every run | 73.1%, said/true 0.33, range holds 54% | 71.7%, 0.35, 56% | 60.1%, 0.86, 79% |
  | the start, an hour or more | 91.9%, said/true 0.08, range holds 5% | 91.4%, 0.09, 5% | 70.5%, 0.29, 60% |
  | Range holds the truth, every run | 88%, 97%, 84% | 88%, 97%, 83% | 88%, 97%, 84% |
  | runs of an hour or more | 82%, 98%, 93% | 81%, 97%, 93% | 82%, 97%, 93% |
  | Range's middle width, far end over near | 12.1, 12.6, 13.3 times | 11.9, 12.9, 13.3 times | 11.9, 12.9, 13.3 times |
  | "Done by" held, every run | 22%, 47%, 86% | 22%, 47%, 85% | 22%, 47%, 85% |
  | runs of an hour or more | 1%, 13%, 65% | 1%, 13%, 64% | 1%, 13%, 64% |
  | The batch's finish | 58.3% of what was left (82 min), said/true 0.57, range holds 75%, done by held 26% | 58.7% (77 min), 0.56, 74%, 25% | 58.8% (77 min), 0.56, 74%, 26% |

  The first column is the first build's code on the history as it stood
  at 5:00 PM (its own table of that morning read 39%, 20%, 24% and 51%,
  24%, 11% on 5,205 threads); A and B are on the history as read at 6:40
  PM and kept (5,217 threads, 4,030 scored runs, 1,183 of an hour or
  more, 736 looks at batches; /srv/agents/tmp/t2-eta/traces4.jsonl).
  Slice A changes what is counted, not the fit: the worked clock's
  correction changes the truth itself, and each cell is within half a
  point of the first build's. Slice B changes the answer before a run
  has worked and leaves every judged answer as it was; the batch's
  finish moves by one look in 736 (a thread waiting behind another reads
  its start class). Each slice's row is in
  `.temp-code/plans/docket-philosophy/t2-scores.md`. The test holds the
  newest 300 threads to floors for all six cells, the range's hold in
  each, its width, and the start.

- **A known limit: early in a long run the time is short by about half.**
  A quarter of the way into a run of an hour or more, the middle miss is
  51% of the run's length (57 min), and the time said is a third of the
  truth in the middle (said/true 0.32); half way it is 24% (26 min); at
  three quarters, 11% (14 min). It is not a fault to tune away. Nothing a
  thread shows by then tells a long run from a short one near its end: the
  task list does not grow, and what makes a run long (review rounds,
  messages into it) comes later ("What does not foretell a long run"). A
  fit that leans late for it was tried and undone: it read 70% at three
  quarters of every run ("Two fits"). The one early signal is the thread's
  own minutes in its task names, which no history yet holds; each is kept
  with what the step truly took (`ratio/<kind>/<family>`), so the host can
  learn to read them. Until the replay shows that with estimates in the
  history, change nothing here: measure first (`bun scripts/eta-replay.ts`,
  all six cells), and take no change that makes any cell worse.

- **Two fits, and why the time is the first** (measured 2026-12-07). The
  first fit counts every finished run alike. A second counted each look by
  the stretch of run it stood for, as a look at a random moment meets
  them: it was right a quarter of the way into a long run and far late
  near the end of every run. Each is good where the other is not, and to
  use each where it is right one must know how far along a thread is. It
  cannot be known from what a thread shows: the share of tasks done is
  0.38 in the middle a quarter of the way in (0.11 to 0.80 for eight runs
  in ten) and 0.73 at three quarters (0.50 to 0.90), and a long run is
  mostly one whose list is nearly done while its review goes on. A gate
  between the two fits by tasks done, the last step, the landing begun,
  an open review and the time worked, fitted on the first two thirds of
  the history to hold every cell near the better fit and scored on the
  rest, read 37%, 29%, 50% for every run and 38%, 17%, 21% for long runs,
  where the first fit there read 40%, 21%, 30% and 49%, 20%, 12%. Told the
  true mark, the same gate reaches all six, which is the proof of what is
  missing. A fixed mix trades the same way: a fifth of the way to the
  second fit gives 37%, 20%, 31% and 48%, 20%, 13%. So there is one dial,
  early accuracy in long runs against late accuracy in every run, and it
  is set where no cell is worse than the first fit, since "when is this
  done?" is asked near the end. Counted by length the first fit says 0.60
  of the truth: at a look at a random moment a time is more often early
  than late, and the range's far side and the late mark carry that.

- **What does not foretell a long run** (measured 2026-12-07, left out).
  The task list does not grow: its greatest size over its size a quarter
  of the way in is 1.00 for three runs in four and 1.17 at the ninth
  decile of long runs. Long runs are long by review rounds and by messages
  that reach them: a run that asks for a review (/council, /sol-loop) runs
  52 min in the middle against 33, each round about 19 min (10 to 34), and
  a loop that has passed two rounds goes on one time in two, past four
  three times in four; with three or more messages into it a run is an
  hour or more nine times in ten. None of it is visible a quarter of the
  way in. Adding what the brief asks, the rounds and messages so far, the
  time since the last step and a mark for the end of the list to the fit
  moved the long-run miss by a point or less; a boosted tree model over 48
  such signals did no better (52% a quarter into a long run against 51%).
  The landing tail is short: 2 min in the middle from the first
  `merge_branch`, 18 at the ninth decile. What would tell a long run early
  is what the thread knows and the list does not: its own minutes, and
  from the review skills the score against the bar.

- **A thread's own minutes, as of 2026-12-07.** The line that asks for
  them is in every build thread's first message, on every harness, from a
  plan or from scratch, in code and in Work (threads.test.ts holds it). The
  box ran release 458 that day, from before the line: the threads then
  running were not sent it and no task of theirs carried minutes. Given
  the line, a Claude Opus 5.5 thread (TaskCreate) and a GPT-6.2 Sol thread
  (update_plan) each ended every task's name with its minutes; their rows,
  read by the host's own cut (`TRACK_ROWS_SQL`) and folded, gave each step
  its estimate and, at its end, a `ratio/<kind>/<family>` sample of what it
  took over what was said. Muse could not be tried: the box has no Meta
  key. A step is counted as five seconds at least, so a one-minute
  estimate for a two-second step teaches a ratio of a twelfth.

- **Nothing here throws into the registry.** The row, meta and removal
  listeners and the tick are guarded (`Etas.attach`); a failure is one
  warning a minute. A first read that fails installs no track. `dispose`
  stops the timers at the host's close.

- **Bounds: a forecast never stops the host** (eta/bound.ts; after the
  21:05Z hang of 2026-12-07, whose cause was not found: account in
  .temp-code/plans/landed/F-host-hang-eta.md). Every loop of a forecast
  counts its passes against the size of what it walks (`pass`: the
  outlook's threads waiting to start and its planned threads, a look's
  threads, the host's line, threads on other hosts, the slots' holders),
  and every pass reads the forecast's clock: one look has
  `FORECAST_BUDGET_MS` (1 s). A forecast past its count or its time, or
  one whose inputs throw, gives its batch no time (no finish, nothing
  coming, every row blank: `noTime`) and writes one stall line, once a
  minute a batch: `eta-stopped batch=<id> loop="<loop>" past its time`
  (or `past its count`, or `threw="…"`). A look cut short is no answer in
  two cases, and the finish shown stands: the second was another batch's
  that asked for this one's finish (`subFinish`), or the batch is looked at
  once more at the end of the same flush, over the threads it had timed
  (`flushLooks`). Its rows wait for that look too (`toCome`), so no board
  is sent a blank that the flush then fills. A ring of looks has no room
  either: looks made back to back with no turn of the loop between them
  (`lookNow` queues them as microtasks) wait a turn past 50 of them in
  200 ms (`LOOK_CHAIN_MAX`, `LOOK_CHAIN_MS`; stall line `eta-chain`), and
  a sub-master's move asks the batch above to look again only when that
  batch does not rest on it in turn (`restsOn`: two masters naming each
  other once asked each other without end). The half-minute look takes one
  batch, then a turn of the loop, then the next (`tickSliced`; `tick`
  stays whole for tests), and a batch whose part held the loop 100 ms or
  more says so (`eta-slow batch=<id> <ms>ms`). eta/bound.test.ts holds each
  of these.

- **What he sees** (2026-12-07, drawn in the places the status lane left;
  docs/LAYOUT.md "Master" has the board's account). Every time is said on
  the reading device's own clock, in the foreground, and a late one in the
  same ink, with how late in muted words beside it. A time's hover says
  the range and what it rests on (`etaTitle`). With no time nothing is
  drawn, and a time whose moment has passed with no new one is no time
  (`etaLive`, in the head, a row, a task, a thing not started, the strip,
  the Masters page and the menu).
  A job's stage (2026-12-17; a thread's time carries `job`, contract-eta.ts
  `EtaStage`): where the job is past its build the row says so once, in the
  stamp step under its finish on the Done by edge, where "Finishing" and
  "Estimating" stand: "In review", "Fixing", "Landing" (`stageWords`,
  rowBody.ts `rowStage`; nothing while it builds or for a stage this build
  does not know; Finishing wins). The strip says it before the finish ("In
  review · Done about 3:40 PM", ThreadFinish.tsx), the sidebar and the
  overview on the thread's status line. The hover leads with the whole of
  it: "In review by its master, round 2 of about 3", "Fixing after review
  round 2" (`stageHover`, first in `etaHover`). A thread at rest between the
  turns of a job still open (`job.between`: its master reviews it, or it
  waits to land) is not done: it stays under Working (`openJob`,
  lib/threadGroups.ts; `boardGroupOf` takes `between` from the digest's
  time), its glyph the watching ring, its line its own status or nothing,
  never "Done", and its finish goes on counting. Its strip says the stage and
  the live finish where the turn's time stood (`StripPast`). While the
  forecast is weak (`job.weak`) the range stands in the instant's place
  with no "about": "Done 2:10 to 2:50 PM" (`weakRange`, `finishClock`,
  `FinishWords`' `range`), on the row (two lines, broken after "to", in the
  clock column), the strip, the sidebar and the overview; the hover then
  leaves out "Likely <range>", and ends that read as one time fall back to
  the instant. `job.weak` means "show the range": the host sets it for thin
  evidence alone and clears it when the range is wider than 90 minutes
  (estimate.ts `rangeShown`, in `settle`), so a wide range is one time on
  every surface with the range in the hover; the ends are the 10th and 90th
  points of past misses (job.ts `ends`, etas-forecast.md "The range"). An
  older host still sends `weak` on a wide range. The batch's own finish (the head, the Masters page, the menu)
  has no weak flag on the wire and stays one instant. A row from a host that
  sends no `job` draws as before, to the pixel (board.preview.tsx
  `BoardOlderHost`). The phone says the same from the digest:
  `EtaWords.stageWords`, `EtaWords.weakRange`, `MasterBoard.due(_:now:)`,
  `MasterBoard.openJob` and `RowFacts.stage` (BoardTimes.swift,
  BoardModel.swift `group(…open:)`), the stage on the live Working row
  alone. Previews: `BoardStages`, `StripStages`.
  The board's head: "Done about 9:40 AM" first on its second line, the time
  in medium weight, then ", 45 min later than planned" once it has slipped
  (`HeadFinish`, `FinishLine`, master/boardTimes.tsx; `FinishWords` and
  `FinishLate` are the words everywhere). With no finish on a host that
  says why, the same place says what holds it, muted: "No finish yet:
  iPad layout has no estimate" (the thread at the root of it by name,
  "and 2 more" for others out with no time and for threads waiting to
  start with no start in sight, each cause counted once and never one
  that waits behind another thread with no time; "Tests failed" for a
  step; "no thread is called Foundation" for a plan's missing
  prerequisite; and no
  reason at all where the cause has no sure name, a name two threads
  could be meant by or plans that wait on each other, since a wrong
  reason is worse than none; the host's `heldBy`, eta/host.ts). The board folded, its strip above the
  composer says the finish ahead of the age in the same words (`LiveStrip`;
  with no room beside the status sentence the two go under it, and the
  age gives way where it has no room beside the finish). After a finish
  that ends in muted words (how late it is, why there is none) the age is
  not drawn, in the head at any width and in the strip: two muted facts
  parted by space alone read as one, and the update's age is in Updates. A row of Working or
  Waiting: its finish in the clock column, bare ("8:20 AM"; another day
  "Tue 12:20 AM", `dueClock`: the head's finish and the last row under it
  are the same instant in the same words), under one word at the group's
  heading, "Done by". A row whose finish has slipped says "20 min late"
  as its one fact after its line, muted (`rowFact`: the amber quiet fact
  first, then how late, then the command's count or sign of life; it is in
  the row's name for a reader, and on no hover, since the clock gives way
  to the row's presses; the words on screen are hidden from a reader, so
  the name says them once). A Waiting row whose clock is its finish (a
  thread waiting to merge) says the quiet fact or the slip after its
  cause the same way. A row whose command has gone quiet keeps its
  clock in the column's muted ink (`DUE_UNSURE_CLASS`), in either group:
  it may well be later, and the host does not move it sooner. A task's
  own time that has passed says nothing while its thread's finish stands. The word
  shows only over a group with a finish under it, and every row under it
  says its finish or nothing: how long a row has run under that word would
  lie (`boardItems`' `times`; a host that keeps no times draws the board as
  before). A running step's row the same. Under Waiting, after its threads:
  what has not started, in the order it will run (`comingRows`,
  `ComingRowView`): a thread the master will start (a dashed circle, "After
  Conflict screen") and each of the batch's steps not yet a row ("When
  every thread is done", "After the tests"), with its time; a check a
  landing still owes says the thread whose merge it follows ("After Sync
  engine merges"). A row's open
  task list ends each task not done with when it should end (`taskDues`:
  the host's steps are the tasks not done, in order; a name that no longer
  matches says nothing), and task names show without their minutes
  (`stripEstimate`, src/shared/estimate.ts). A moved time is a thread line
  in Updates, shown with the thread lines: "Now about 4:10 PM: a check failed before merge", said as it stood when it moved; the
  batch's own as "The batch is now due about …" (`saidOf`). Where the host named the cause
  (`EtaCause` on the entry and on a past move) that is the reason said, before the older `why`:
  "Now about 4:10 PM: 3 threads were added", "review round 2 needs fixes (6.5/10)", "the scope grew",
  "the host is restarting" (`causeWords`); added threads are named where their titles came
  (`causeSaid`: `"Search offline" was added`, `4 threads were added ("Search offline", "Outbox", "Sync"
  and 1 more)`). The past list says it as over ("Moved to about 3:00 AM: the host was restarting",
  "review round 1 needed fixes (6/10)", `causePast`). A cause this build does not know leaves the older
  reason in place. The phone says the same (`EtaWords.causeSaid`). Nothing is
  drawn at the end of an old update: a finish printed beside a past update
  would age into a wrong time. A thread's own strip above its composer:
  "Done about 3:40 PM" after the turn's time (a column of its own,
  `STRIP_TIME` in WorkingStrip.tsx, so the finish starts on one edge), with its stage before it past the build ("In review · Done about 3:40 PM"). **The time never pays for a
  word**: a line with no room gives up "Done about" first, then the stage (the hover still says it), then a
  weak forecast's range for the one time (the hover then says "Likely 3:30 to 4:10 PM"); it is measured
  before paint and tried whole again when the row widens or the words change (`useGiven`, ThreadFinish.tsx;
  shot at 400 and 320). It is asked with `eta.get` while it
  works, each minute and when its tally moves (`useThreadEta`,
  `ThreadFinish`); its hover lists each step left with its time. Never for
  a master, whose batch's finish is its board's head. **A subagent** says
  it in the same places a thread does (2026-12-11): its own view's strip
  (the same `StripFinish`, in the board's place, a pane, or Work's
  subagent view), its detail's header after its status word
  (fleet/AgentDetailHeader.tsx, `DetailFinish`: the strip's part, muted
  as a status detail is), and its line under its thread's row on a
  master's board, on the row's own columns: its percent with a bar in
  the percent's band on the Done column's edge and its finish on the
  Done by edge, in 12px (MasterRow.tsx `AgentLines`, rowBody.ts
  `agentTime`, from the row's `BoardDigest.agents`; docs/LAYOUT.md "The
  rows"). The phone says both too: its thread screen's finish line, with
  the percent after the time for any thread ("Done about 2:12 PM, 62%",
  `ThreadFinishLine`), and on a master's board one line for each
  subagent at work that its host has a time for (`MasterBoard.agentTime`,
  `agentLines`, BoardRows.swift `AgentTimeLine`; docs/agents/ios-client.md).
  The Masters page: the finish ahead of the status's age on a working
  master's row; the menu bar: "Done about 9:40 AM." before the master's
  line; both with how late after it, as the head says it (on a narrow
  Masters page the finish goes under the status, whole; `finishOf`, mastersRules.ts: only while the master works and its
  turn has not failed; never beside what landed, a failure or a thread that
  blocks it; nothing for a host out of reach).
  Nothing stale: while the master's host is out of reach the board draws no
  finish, no "Done by" and no time on what is coming (`boardItems`'
  `untimed`), a row of another host out of reach says none, a whole
  `batch.board` answer replaces the times held (none from a host that keeps
  none), and a strip's answer is dropped when its asking stops (a pause, a
  move to another host), so the next turn starts with nothing. A quiet
  limit row under "Done by" says no time of its own, and Waiting's word
  needs a finish in view (a row behind the queue's closed fold is not one).
  A step that is over is never listed as coming, whatever the last look
  said. A master that has named threads and started none has a board for
  them (`hasPlanned`). The words that say a time stay out of the first
  paint: the strip's finish is a chunk of its own (`threadFinishChunk`),
  held by `check:bundle`'s list. What a time's hover says is its
  `aria-description` too. `<batch-news>` says nothing
  of a moved time: `<eta-moved>` already tells the master, with the clock
  time in his zone.

- **The percent** (2026-12-17). A build through landing carries worked
  time across turns. [Job progress](etas-forecast.md#progress) includes
  likely fixes and landing. It stands still during a master's review.
  Other turns use the rule below.

  **Turn progress** (2026-12-07; `src/shared/etaPercent.ts` `percentOf`,
  `EtaProgress` in contract-eta.ts, host.ts `withProgress`,
  `heldProgress`, `batchProgress`). How far through its run a thread is,
  as a whole percent from the estimator itself, never from the count of
  tasks ticked: **the work behind it over that and the middle of what the
  estimator expects is left, on the worked clock the times are made on**.
  For a thread at work the whole is the work so far plus the time left to
  the finish shown, so the percent and the time are one story: half the
  expected work behind it reads 50, and at the instant of the time shown
  it reads 99. A wait the thread is in while it works (its landing on the
  merge queue) is in the time and so in the whole: a thread waiting to
  merge is nearly done. Stopped on a limit its clock stands still (the
  work so far over that and the work left). Not started: 0. With no time,
  no percent.
  **The wire carries what it is made of, not a number that goes stale**:
  `progress { worked, total, rate, floor? }` on a `ThreadEta` and on a
  `BatchEta` (ms of work behind it as of the time's own `asOf`, the whole,
  how many clocks run; the work behind it is counted back from the
  host's instant at that rate, so it is exact now whatever the clock did
  since `asOf`), and every reader says it with the one function
  `percentOf(progress, asOf, now)`, so it counts on, a point at a time,
  with no push (`PERCENT_CASES` are the cases the function is held to;
  the phone's twin reads the same rows). What is sent does not change
  while the time is held and the clock runs.
  **Never 100 before the thread is done**: 99 at most. Past its time the
  host reads what is left again at each look (a step past its usual
  length is expected to run on), so the percent climbs slowly; a reader
  between looks stays at 99.
  **The slipping rule** (`heldProgress`): the percent may fall only on a
  move worth telling (`moved`: a quarter of what was left and ten minutes
  at least, or gone late: the threshold that writes a moved-time line),
  judged against the very plan that line is judged against: a batch
  thread's time as last told (its history's `plan`, `planOf`), the
  batch's its own told finish. So the percent falls on the move that
  writes its Update and on no other, and only once that Update is
  written (the plan told since it was held, `toldAt`): a restatement
  that lifts it and a slip back short of a told move leave it held, and
  a move that undoes itself before the half-minute tick tells it leaves
  no fall behind. The move's row in the kept history carries the percent that
  move releases (its floor off), the one a reader sees next. A thread with no plan (no
  master, nothing said yet) is judged against the time it last rose with. Short of that it
  holds where a reader has it now (what was last sent, counted on to
  this instant: `floor`) until the work catches up. So he does
  not watch 80 become 76 for a time that crept, and is not told 80 when
  the time moved an hour: then it falls with the line that says why. A
  new run starts clean.
  **A batch** (`batchProgress`): the work behind its threads over the
  work expected of them and of what is coming (the threads its master
  will start, the steps not begun), each by its expected work. A thread
  with its result counts whole (its work from its track, else from
  `eta_runs`), one the batch landed and that was archived since too, each
  only when it is of **the pass now on** (`passOf`, src/shared/batchPass.ts,
  with the batch's `passFloor`: the threads live now and those at rest
  since the batch was last all done; master-threads.md "A pass"). A
  thread finished in an earlier pass is on neither side, so a master with
  52 threads done yesterday and one of tonight's five finished reads
  about a fifth, not 93%. One
  held at a percent counts at it, one at the end of its expected work at
  that, and neither clock adds anything until the work catches up or the
  time moves. A step that runs is under way beside the threads and is on
  neither side. Only with a finish (a batch with none ends what its
  percent held); and none while a thread out on another host has a time
  and sends nothing to make a percent of (an older build). A master of
  its own has no percent on its row above (its own board says its
  batch's), and counts in the batch above as its batch does.
  **Where no percent is said.** A thread at work with no task list has a
  time and no percent (`withProgress`): measured, below. A subagent is
  said one with no list too: its percent is as near the truth with none
  ("Subagents").
  **Measured** (`percentRows`, `bun scripts/eta-replay.ts`: each scored
  run asked at every twentieth of its length, 76,570 looks; the truth is
  to the nearest 5). When the percent said about N (within 5 points),
  where the run truly was, in the middle and for 8 in 10:

  | it said | every run | an hour or more | with a task list | with no list |
  |---|---|---|---|---|
  | 10% | 10% (5 to 20) | 5% (5 to 10) | 10% (5 to 25) | 10% (5 to 20) |
  | 25% | 25% (10 to 55) | 10% (5 to 25) | 25% (10 to 45) | 25% (10 to 65) |
  | 50% | 55% (25 to 85) | 35% (10 to 70) | 50% (25 to 80) | 60% (20 to 90) |
  | 75% | 75% (40 to 95) | 70% (35 to 90) | 75% (45 to 95) | 70% (30 to 90) |
  | 90% | 80% (40 to 95) | 75% (35 to 95) | 85% (45 to 95) | 70% (35 to 95) |
  | middle distance, said to true | 13.6 points | 16.4 | 12.4 | 15.9 |

  At the start it reads 0 by its making. Over every run the percent is
  centred: it says 25, 50 and 75 where the run is at 25, 55 and 75. It is
  not sharp: 8 times in 10 a thread that says 50 is between a quarter
  and 85 of the way. **In a run of an hour or more it reads high early**
  (25 said at a true 10, 50 at a true 35), the known limit under "A known
  limit": nothing a thread shows early tells a long run from a short one
  near its end. **A correction was tried and not taken**: the middle
  truth learned for each ten points said, alone and by how long the
  thread has worked (six bands) and by list or none, on the first half of
  the looks and scored on the second, left the middle distance at 15.0
  points from 15.1, and for runs of an hour or more made it 20.0 from
  15.9. How long a thread has worked does not say how long it will. So
  the percent is the estimator's own with no map over it, and it keeps
  its meaning: 50 is half the expected work. **The line**: with no task
  list and five minutes or more worked, the middle distance is 20.2
  points and a percent of 90 is said at a true 70; with a list it is
  13.8 (6.9 in the first five minutes). So a percent is sent for a thread
  with a task list, and for one not started (0); a thread at work with no
  list has none. The time table is untouched: all six cells, the start
  and the batch rows are as before this change.
  **Where it is said**: a master's digest lines ("…, done about 3:40 PM,
  62% through", "The batch is 41% through its expected work."), a
  thread's own strip beside its finish ("Done about 3:40 PM, 62%": the
  percent a muted clause after the time, as a slip is said, counted on
  by the strip's own one-second clock; `ThreadFinish.tsx`). The board draws it by the status
  lane's ruling (t2-notes.md "For S1"); the phone by its twin ("For P2").
  The kept history and the report carry the percent too: "The percent
  scored on live threads", next.

- **The percent scored on live threads** (2026-12-08; so drift shows
  without a study). **Kept with each time said**: a thread's history
  row carries the percent done its time was said with (`eta_history.pct`,
  a column a table from before gains at boot; `EtaPast.first.percent`,
  `EtaPastMove.percent`), and `pastLines` says it ("First said about
  2:10 AM, 8% done"; "Moved to about 3:00 AM, 41% done: a check failed before merge"), so a Landed row's list shows what the thread
  looked like each time it gave a time. **Scored at each run's end**
  (`Etas.scorePercent`, table `eta_percent`): each answer the host keeps
  along a run (`shoot`: each a fifth again as far in as the last, 48 at
  most) carries the percent a reader was said with it, to the point
  (`Shot.pct`: `percentOf` of the progress sent, before any hold; worked
  out again from the time, it once read 80 where a reader ten seconds
  from a held finish read 96). At the end of a run of five minutes or
  more that truly ended (every task done, its turn over, no failure: a
  stop after the last task closed is no finish, by the registry's word
  stamped on the settle row, `stopped`, whatever the harness said of the
  turn: Codex reports a stopped turn complete) each is set beside the
  truth, the work behind it over what the run took. Only answers that
  said a percent count: none is said for a thread with no task list, nor
  for a master's own turn. A subagent's looks are kept with `sub` set
  and left out of the legacy figure. A run's looks go down in one statement, so a
  fault never leaves a run sampled only early, and a run is its thread
  and when it began (`started_at`). The newest
  60,000 looks are kept. **The legacy report** (`EtaReport.percent`,
  `reportWords`): of the looks at which the percent read within ten
  points of 25, 50 and 75, where the run truly was, in the middle and
  for 8 in 10, and the middle distance over every look: "The percent
  done, the last 7 days: said 25, a thread was truly 20% through in the
  middle (10 to 45 for 8 in 10); said 50, truly 55% through (25 to 85);
  said 75, truly 70% through (40 to 95). Off by 13 points in the middle;
  412 looks at 18 finished runs." A mark fewer than five looks stand
  behind is left out; where no mark has enough, the distance over every
  look is still said ("off by 15 points in the middle over 100 looks at
  4 finished runs; too few near 25, 50 or 75 to say where a thread truly
  was"); with no look, the line says so; a host from before the record
  says nothing. It is the live twin of the replay's
  table ("The percent": said 50, truly 55 in the middle over the
  history), read off what was shown and not worked out again, so a
  change to the fit or to how threads keep their minutes shows here
  first. Not scored: a batch's percent (its truth needs every thread's
  end), and a percent held at a floor is scored as the unheld one (what
  the estimator said, not what a hold kept on the row).
  **The review** (GPT-6.2 Sol, one read: 6, two blockers and five more,
  the cap): the score worked the percent out again from a time rounded
  up to a minute; a stop after the last task closed scored as a finish;
  a master's own turn scored though it is said none; two processes
  adding the column at once; two runs with one end counted as one; no
  distance said where no mark had enough looks; a fault part way
  through a run's looks. Each is fixed with a test (host.test.ts "the
  percent scored on live threads", report.test.ts "the percent, in the
  report") but the column's race, which is a catch and a second look;
  the fixes are unread.

- **The report** (thread-estimates.md §8). How good the times are, in
  lines he can read, on each computer's page in the Computers place (Computers → a
  computer, "Expected times": that host's own record, asked
  when the page opens). The host answers numbers alone (`eta.report {}` →
  `{ reports }`, the last 7 days then the last 30: `Etas.report`,
  `eta/report.ts` `etaReport`, `EtaReport` in contract-eta.ts; a read,
  relayed over a link; no NaN crosses the wire, a number there is none of
  is null), and two pure functions read them. The page draws a table
  (`reportTable`, src/shared/etaReportTable.ts, drawn by
  `ExpectedTimes.tsx` on the design system's `Table`): a row a measure,
  a column a window ("7 days", "30 days"), each figure right-aligned in
  tabular figures under its window's name, so the week and the month are
  read across. Its sections are the lines' own, in their order: Threads'
  own minutes (a model a row group of its own under its name, which
  keeps its provider's mark and says which words asked under it; one
  that gave no minutes after those with figures), The board's
  times, Minutes kept true, The percent done, The host. A window that
  kept nothing for a row says "None" there; a section nothing was kept
  for says so once in its rows' place; a section the host keeps no
  record for is not drawn. The command
  `bun scripts/eta-report.ts [--db <docket.db>] [--days 7]` prints the
  same numbers as sentences (`reportWords`,
  src/shared/etaReportWords.ts), a window after a window. Both say a
  figure one way (the words file's `times`, `modelWords`, `wording`),
  and a part added to `EtaReport` is added to both: etaReportTable.test.ts
  fails on a part the table does not read (`TABLE_READS`). A
  host from before the method draws no section. The sentences, as the
  command prints them: From what the host kept
  and nothing else (numbers, no word of a thread):
  "Threads' own minutes, the last 7 days: Opus on Claude Code ran 1.4
  times long (a run took 0.70 of what its thread said, 0.50 to 3.0 for 8
  in 10; 4 runs). Within twice as said 8 times in 10; 8 times in 10
  after the host's correction. 4 of 5 builds gave minutes (asked with
  the wording of 2026-12-07)." (one line a
  model, harness and wording; a model whose builds gave none is named,
  since a model that drops its minutes is a fault in the words); "The
  board's times, the last 7 days: 15 finished runs. Done by the time
  first said 6 times in 10, by the time last said 10 times in 10; in the
  middle a run took 0.93 times what the first time allowed." (the box's
  own first read, 2026-12-07; a time already past when it was said is no
  promise and is not scored, and a thread taken up again is two runs);
  "The host started 4.0 times a day." A fault reading the file is heard,
  never read as nothing kept. A build
  is counted when it is a thread's first run, came to a clean end and
  worked five minutes or more. Run it after the first five Opus, five
  GPT and five Fable builds under the new words: the level the report
  shows is what `LEVEL_SEED` should have said.

- **What is recorded for it** (the research's "what to record" lists;
  each is something a reader of the history could not answer).
  `eta_runs`: one row a run that ended here, written over when a run
  given up is taken up again and ends (`Etas.record`: the thread,
  when it began and ended, how long it worked, its type, family, effort
  and version, harness, whether in a batch, whether its first run, clean
  or given up, its tasks, the minutes it gave, which words asked, the
  level they were read at, the messages into it and its review rounds;
  the newest 20,000). `eta_words`: which words asked a thread for its
  minutes, and when. `eta_boots`: one row a start of the host, the
  restart ledger. `eta_samples` holds each command's run by kind and
  workspace with its background end, and each merge-queue run by kind,
  both at a quiet box's length. `eta_history` (the lane before) holds
  each thread's first time said, each told move and its finish.
  **Not recorded yet**, each for a later lane: a reason on every status
  row the host writes at a reconcile or a restart; a limit's account and
  who moved the thread on; a background job's kind and exit code, and a
  row for one that died with the host; a heartbeat, so a silence is a
  fact; what started each turn; a review round as an event with its
  seat, score and verdict (the chance of another round needs it); the
  master's standing rules on each child; the host a Mac child ran on and
  its own start and end on the box; the count ahead at a landing's
  enqueue; the load and busy threads beside each command (the load is
  used and not kept); a minutes field on `post_status`; a master's
  finish sentence beside the batch's real end.

- **Not built.** The phone (lane P2: t1-notes.md has the fields). A
  thread's time on its own meta: its strip asks `eta.get`. The late mark
  and the promise are in memory: a host restart starts them clean.

- **The review** (2026-12-07, GPT-6.2 Sol, two reads, the batch's cap): 5,
  then 7 with changes asked. Every finding of the second read was fixed
  with a test after it, and not read a third time: a pause during a first
  read, a slot given twice, the all-at-once landing pass, a stopped far
  thread's old time, the row that starts a read, a far thread taking two
  entries, a failed write half applied, the gate listener at shutdown, a
  queued gate step, a plan-only batch's finish. Declined: the host-wide
  queue order (above). After the review, at the rebase, the estimate tool
  gave way to minutes in a task's name (the status tool had taken the last
  room in the tool lists), and `statusTimeClash` got its caller in
  `post_status`'s answer; both have tests and neither was read by the
  reviewer.

- **The second change's review** (2026-12-07, GPT-6.2 Sol, one read: 5,
  changes asked). Fixed after it, each with a test and none read again:
  "no limit" about something else no longer counts and a later rule sets
  the limit again; the far end moves at once when the limit changes; the
  widening stays out of a batch's spread and goes on after the gate's
  floor; answers are kept by run; the range is judged around the answer as
  shown; the replay teaches a thread only at its end and scores clean runs
  only; the three-mark measure is named as such and a test fits the blend
  through a refit. Declined: a count of looks beside a bucket's weight.
  The master then refused the by-length fit itself (four of six cells
  worse than the first fit) and it was taken out: "Two fits" above.

- **The third change's review** (2026-12-07, GPT-6.2 Sol: 7, one blocker).
  Fixed and read again: the answers remembered along a run were spaced a
  minute apart at least, so a six-minute run gave one mark where the
  replay judges three (a quarter of a minute now); a run under five
  minutes taught the host where the replay leaves it out. Also fixed: the
  harness test reads the provider catalog; the long runs' range has its
  own width floor. Declined: asserting the line in a delivered kickoff
  beside the preamble test.

- **A field report, the same day** (release 459, the master's first
  `plan_threads`). Three faults fixed: its minutes were not kept (above);
  the answer's finish stood hours past its last thread with nothing said
  between (a chain was counted as so many independent threads, any of
  which might run long; and the steps were not listed); and the times were
  said on the box's clock, since the host had heard no zone on
  `session.focus` (the setting is kept in the database and survives a
  restart; it had never been set). A no-limit review now counts in the
  time, not only the range.

- **The field fixes' review** (2026-12-07, GPT-6.2 Sol, the read of the
  final diff: 6, two blockers; fixed, then read once more). A finish held
  from an earlier look could stand before a step of the present one, and
  the answer's breakdown mixed the two: the breakdown is now one look's
  (`Outlook.threadsAt`, `running`), set against the finish shown, and a
  held finish never stands before what comes before it (`settleBatch`).
  What a no-limit review adds to the time was learned again by the
  bucket's lean: it is taken off the truth there (`WorkLeft.more`,
  `calibrate`). Also: a waiter that takes a thread's slot is counted with
  that thread as one path; a thing waited for is counted once, and not
  beside the one that follows it (`behindOf`); a master's minutes are
  corrected once three have been judged, however much those samples weigh
  after a restart (`Etas.judged`); samples kept under the first key
  (`ratio/thread/…`) are read as `planRatio/…`. Declined: holding Work's
  kept zone to the owner's desktop alone before the ETA text may fall back
  to it; Work already says every time to its own agents in that zone on
  the same trust (`work.digest.here`, operate).
  The read after those fixes (7) named one blocker more: a held finish
  could still stand before the time its own threads are all done (a far
  thread's time moving out); `settleBatch` now counts `threadsAt` too.
  With it: a waiter keeps its sibling when a later slot sets its start;
  the steps running and those left are said apart; three judged minutes
  stand however little they weigh; a truth shorter than the no-limit
  addition teaches the lean nothing. These last fixes have tests and were
  not read.

- **The drawing's review** (2026-12-07, GPT-6.2 Sol, one read: 4, ten
  blockers; all fixed with tests, not read again). Idle alone was taken for
  done (before a thread's first message, cut off mid-turn, over a subagent
  at work, with a landing in flight): the batch engine's own test is used
  now. A thread on a host out of reach counted as done by what it last
  said. An archived thread stood for a landing whether it had landed or
  not, could win a name over a live thread, and cost a scan of every
  session each look: it is found in the batch's landing record, after the
  live names, only where one is meant. The steps behind a failed one kept
  their times, and a running check lost its own behind an end step with
  none. The Masters page and the menu bar could hold a first answer's
  finish for good (a host with no push; a host out of reach; a move
  between two five-minute marks): `etaLive`, no finish for a host that is
  down, and the instant itself is pushed. The board kept its times across
  a reconnect to a host with none and across the batch's close, and listed
  a step that had just passed as coming. A thread's strip could show the
  turn before's time, or another host's. Two tasks of one name swapped
  could take each other's time: a step's own minutes must match too. A
  quiet limit row said how long under "Done by". The column's time for
  another day rounded on the epoch's hours, wrong in a zone half an hour
  off, and chose day or date before rounding. Also: the board's shell no
  longer re-renders for a look that says the same times; a master's report
  names a far thread with no time; a plan alone opens the board; a test
  that read the machine's zone is fixed. A second read of those fixes (5,
  nine named, most of them the first read's cases part closed) was fixed
  the same way and not read again in full: a landing looked up for one
  name answers that name alone (`OutlookChild.only`), so it cannot take a
  live thread's name from another entry; the end waits for a check that
  still runs after a landing, and a failed one does not stop it; a
  prototype is read by its own state, never by what lets the batch end
  over it; a far thread stays away after its host comes back until that
  host has answered a read begun since (`farAway`), and the masters' watch
  and a board hold no time across a new session of a link until it
  answers; a board that read a batch's times hears of its close though no
  push reached it; a strip's answer is read by its thread and host, is
  dropped at a new link session, and only the newest ask's is taken; a
  row's task times are all of one list or none; the column's hour is
  rounded once from the instant, on a whole hour of the zone's own clock.
  A third, short read (7, five named) was fixed too and not read again: a
  prototype that has never run is not done; a far thread stays away while
  its host does not answer, or answers with a time for a thread this
  host's record still has at rest; a name two live threads could each be
  meant by stays unresolved, with no landing in their place; the checks of
  a landing are counted in order behind the one that runs; and a board
  drops its rows' times with the batch's when a host's link opens a new
  session (`BoardDigests.dropTimes`).
  One case is left as the batch engine has it: a thread that completed a
  turn, was taken up again and then stopped by him reads as done there,
  and so here. A time wider than the 64px column at a larger text size
  is not measured. A thread's own strip says how late it is in its hover
  alone, as before: the ruling names the head, the rows, the Masters page
  and the menu.

- **The generator** (`eta/invariants.test.ts`, and the last test of
  `src/shared/etaWords.test.ts`; the council's round 7 asked for it after
  two fix rounds each turned up rarer wrong times). Each seed builds a
  batch on a host of its own and plays 120 random events on it: threads
  that join, start, give minutes, finish tasks, ask him, stop, fail, meet
  a limit, land and are archived; threads of other batches; another host
  that says a time, takes it back, drops and returns; the merge queue; the
  cap and the scheduler closing; the batch's steps and the checks after a
  landing; a plan stated and stated again; the clock moving by seconds
  and by hours. After each event every time the host gives is set against
  the rules a reader holds a board to: two looks at one instant agree;
  nothing is in the past; a range holds its time; a slip is the time
  shown less a time shown before; a thread not at work has no time; a
  thread waiting to start starts after the one it waits for; tasks read
  in order; a planned thread, an owed check and an end step each start
  after what they wait for; the list reads in order; the head is the
  latest thing under it; no finish stands with something under it
  untimed; and what the board was last told is what a read gives. The
  suite runs seeds 1 to 150; `ETA_SEED=60` runs one again,
  `ETA_FROM=151 ETA_TO=9000` hunts further (about a minute), and
  `ETA_DEBUG=1` prints the estimator's inputs and outputs at the fault.
  The host's own timers run on a clock the test moves (a row is told
  half a second on), a move of half a minute or more has the host's look
  in it, and another host is what this one last heard of it; between such
  looks the told-and-read rule rests, since time alone tells no board.
  Its first runs found, and this change fixed: a short step's range that
  did not hold its time; a head later than every row while an end step
  ran and none waited (the "one of several runs long" allowance, now the
  end step's alone); a head a minute past a row due inside the minute;
  and a look kept from before a master's last thread left, read again;
  then, once it stopped mending a mismatch with a look of its own: a
  plan stated and told half a minute late, and a board left on an old
  forecast when another batch's thread taught the model a length.
  The words have one too: random instants in ten zones (an hour's change,
  half an hour's, one at midnight, a quarter-hour offset), on the nights
  the clocks change and round midnight, from just passed to ten days off.
  One instant reads one way in a column, a line and a range; two instants
  never read the same; a later one never reads as an earlier instant.

- **The council's round 7** (2026-12-07; items 12 to 27 of
  `.temp-code/plans/docket-philosophy/s1-for-t1.md`). Wrong times fixed:
  an expired time from another host is no time; another batch's waiters
  keep their own dependencies and the scheduler's order; a step's run is
  asked for by master and step id; the checks a landing owes are rows and
  count; an unstarted plan is held five minutes at most; the slip is the
  new time less the promise; task times read in order. And: the
  half-hour clock change, the grace that no longer rewrites a time, one
  forecast told together, the age giving way after a muted finish, the
  missing-name phrase, the comma after a date.
  One read by GPT-6.2 Sol (6, six named: `t1-review/r7-sol-a.md`), each
  fixed with a test: a reply from before a host's drop; a planned thread
  timed with no slot, and the cap or memory changing unheard; a second
  landing's checks; the half-minute look's rows after its head; a step's
  wait learned as its length; two days read as one at midnight; the
  expiry timer after a clock put back. A second read (6, six named:
  `r7-sol-b.md`), fixed the same way and read once more for those fixes
  alone: a planned thread timed with no slot when no thread of the batch
  waited; plans placed in the order named, not the order ready; a second
  landing missed across a restart or between two looks, and one invented
  by a question in the landing's own turn; an owed check dropped from
  the list when its landing had no time; a running check said as "then";
  one instant given two names in a range; a row told after the head when
  a read came between. That third read named four more in the two newest
  parts, fixed with tests and not read again: a free slot held idle for
  waiters not yet ready; plans ranked before their joint readiness; and
  the turn of a landing, twice (a thread that watches background work
  after its turn, a board opened before its rows were read), which is
  why the landing's moment is now the engine's and the turn the track's.
  Left, and why: a row and the head
  still leave as two frames of one turn (one after the other on one
  socket; a frame carrying both would need a new push the phone must
  learn first); a thread on another host shows its own host's time at
  once while the master's head hears of it at the next half-minute read;
  a status sentence that names a zone is checked by its clock alone; a
  peer on an older build sends `late` in its old meaning until it updates;
  a thread on another host that lands a second time is not counted as
  owing the checks again (this host's record of it says only whether it
  has landed); a turn that he stopped and that ended with a result row
  may count as a turn ended.

- **The oracle** (`eta/oracle.test.ts`, and `eta/engine.test.ts`; round 8).
  The generator's rules hold one forecast to itself, so a forecast that
  leaves work out passes them all: the four wrong times of round 8 did.
  The oracle keeps its own account of the work, as the batch engine and
  the other hosts have it, and sets what the host published against it.
  Each world starts in the shapes that were missed (a sub-master with
  threads of its own still out; a batch that lands all at once with
  branches held; a thread on another host whose host knows more than
  this host's record; threads that landed, in a turn known or not) and
  plays sixty events on them. After each, for every piece of work the
  world says is owed: the finish is no earlier than that work's own
  time, or there is none; a merge or a check that is owed is a row
  before the finish, or there is none; nothing that waits for a thread
  starts before it. 120 seeds run in the suite; `ETA_FROM`/`ETA_TO`,
  `ETA_SEED` and `ETA_DEBUG=1` as for the generator. Each of items 28 to
  31 fails it within the first ten seeds when its fix is taken out.
  `engine.test.ts` is the same claim from the engine's own state: a real
  `Batches` holds the rules, a hold and a landing, an `Etas` is wired to
  it as index.ts wires the two, and the board's answer is read.
  The generator gained three rules as well: no more threads hold a slot
  at any later moment than the cap has; the first ready thread in line
  does not wait with a slot free; and a slip is counted from a plan that
  was shown while it was still to come.

- **The council's round 8** (2026-12-07; items 28 to 36). The ruling: a
  finish may rest only on work the forecast can see whole; where a
  sub-master, another host or a pending merge owes work it cannot see,
  the board shows no time and says why. Fixed: a far thread's state from
  its own host's reply; a sub-master's batch as required work; the
  all-at-once merge ahead of the end steps; repeat landing checks on
  every host and across a restart. Withheld where it cannot be known: a
  far thread recorded at rest while a host that sends no state gives it
  a time; a landing whose turn was never noted. Also: earliest placement
  among slots and stretches, a numbered forecast the desktop draws
  whole, `slip` on the wire, the device's zone followed, the oracle.
  Three reads by GPT-6.2 Sol found nearer cases, each fixed with a test
  (host.test.ts, "the read of these fixes" and "the second read of these
  fixes"): nothing is taken from the record alone for a far thread
  (`farAnswered`: only its host's answer to a read begun after the record
  last changed); a reply that says where a host's other threads stand
  and omits one answers nothing for it and unsays what it said of it
  before (`stating`; a host with no rows for the batch sends an empty
  `states`), and a host in reach that lets two reads go by is no longer
  believed until it speaks of that thread (`farSilent`); hosts
  are asked at once, ten seconds each (`FAR_ANSWER_MS`); the merge counts
  branches still to be held and stands first among the end steps; a
  landing is its run's turn; a row sent outside a forecast leaves with
  every other row that forecast moved, under its number (`withForecast`'s
  `also`).
  Left: a far thread's row is drawn from its own host's link and may be
  ahead of the master's head by up to the half-minute read; the phone
  applies each frame as it comes; with two hosts, a fast one's answer
  waits for a slow one's, ten seconds at most; a Land step that passed
  and is counted again for a thread sent back is in the head's time but
  has no row on the desktop; a landing saved before this build has no
  turn, so its checks show with no time until that thread's turn ends.


- **The council's area K, round 1** (2026-12-08, GPT-6.2 Sol: 6, two
  blockers and four more). Two floor rules: live facts come from their
  owner, and the driver owns an ask's life. Fixed, each with a test: a
  landing in flight and how it ended are the merge service's word
  (`landingLive`, `onFlightEnd`'s `refused`), so a steer's "NOT LANDED
  YET" is no refusal, and a call that joined a landing answers its
  outcome first; the host's asks go `untilRead`, one out a thread until
  it is read or thrown away, counted from the hand-over; the newest
  landings are kept and read by their repo's line, at boot too; the
  percent falls on the move that writes its Update and on no other; a
  stop the registry saw is no finished run, whatever the harness said;
  a listed landing task ends after the line its queue adds. Left: a
  rename of a task's active form alone (`TaskUpdate { activeForm }`)
  moves the host's name and not the desktop's or the phone's, which name
  a task by its subject; the three folds would need one rule for which
  name a task shows, a change of what the transcript draws.

- **The council's area K, round 2** (2026-12-09, Opus 5.5: 8.5, one
  should and four nits). His Stop is the settle row's own word
  (`stopped: true` on the status row, the Swift contract regenerated):
  a track rebuilt from a stopped Codex run's rows after a restart writes
  no finish, and the live dependency that only the live fold read is
  gone. A landing's live length is the merge service's call to merge,
  not a joined call's reply. The percent falls only once its Update is
  written. One `whisperLive` serves both the master's lines and the
  estimator's asks (`running` for the asks).

- **The council's area K, round 3** (2026-12-09, GPT-6.2 Sol: 7.5, four
  shoulds and three nits). A status from the meta waits for the turn's
  rows, so his Stop's stamped row is what the live fold reads (proved
  with the registry and the host wired as index.ts wires them: a stopped
  Codex settle writes no finish and scores nothing, one that ends by
  itself writes both). A call to land ends with its turn. On the merge
  queue the floor holds the listed landing task and those after it. An
  Update names a failed check only for a red gate the merge service
  marked (`onFlightEnd`'s `gate`, `TrackRun.redGates`, `Glance.redGates`);
  a review hold falls through to the other causes. A refusal is charged
  to the run its landing was asked in, and a first set of minutes
  answers an ask for them. **Measured**: a call that ends with its turn
  moves the replay, since a call with no answer in the history no
  longer reads as a landing under way in later turns. No cell of the six
  is worse: three quarters of every run 23.6% to 23.5%, of runs an hour
  or more 10.6% to 10.5%, the rest and the start as they were. Beside
  them the batch's last row went 58.8% to 59.1% (four threads or more
  59.4% to 60.0%), and the range at three quarters of every run holds
  83% where it held 84%.

- **The council's area K, round 5** (2026-12-09, GPT-6.2 Sol: 8.5, one
  should and three nits). A red gate reads as what the merge service
  knows, "a check failed before merge" (the cause code stays
  `gate-failed`; the host's Update, the history's words and the phone's
  fallback, `EtaWords.swift`, say it alike), never that tests ran or ran
  again: the check that failed may be a typecheck, and no second one has
  begun. A landing of the run that goes through clears a red gate it
  followed as a cause (`TrackRun.redOpen`, `Glance.redOpen`); a red gate
  after it counts again. The report says "Answered with minutes". A
  call to land ends with its turn in later turns; within the turn it was
  out, after a restart, it stands until that turn settles.
