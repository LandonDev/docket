# Expected times

When a thread's result, each of its steps, and a whole batch are expected:
a clock time he can read off the board. Read this before changing
`src/main/server/eta/`, `src/shared/contract-eta.ts` or
`src/shared/etaWords.ts`.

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
  thread that gives no minutes still gets a time, from finished threads
  like it and its pace so far. A step's name on the wire is the task's
  without the estimate (`stripEstimate`); its minutes ride beside it.

- **Every time on the wire is an instant** (epoch ms). The reader says it:
  12-hour, in the device's own timezone (`etaWords.ts`). No formatted time
  crosses the wire. Text the host writes for an agent or a notice uses his
  zone (below), with the zone's name after it ("about 3:40 PM Central"), so
  an agent never takes it for the host's clock.

- **The track** (`eta/track.ts` `foldTrack`). One per root thread, folded
  from its rows as they are appended (`Etas.onRow`; a thread met mid-life is
  read once from its rows by `TRACK_ROWS_SQL`, off the loop, with a
  message's text cut to its length). It holds the steps (each task with its
  kind, when it began, what it took, the thread's estimate), how long the
  thread has worked, its run, its landing in flight and its review round.
  Time is kept twice: the wall clock, and the **worked clock**, which stands
  still while the thread does (idle, stopped on a limit, paused, queued,
  waiting on his answer; `isWorking`: running, starting, watching). A step's
  length and a thread's are worked time; the waits are added back as what is
  known of them. A **run** is from the message that begins the work to the
  thread coming to rest; a message to a thread with steps left open goes on
  with the same run (a resume after a limit). A status no row carries (a
  pause and its resume write their own) reaches the track from the meta
  (`Etas.onMeta`), so the worked clock stops with the thread. The task tools
  name a task by its number, so there a step is its place in the list
  whatever its name becomes; a list written whole (TodoWrite, update_plan)
  may reorder, so there a step is its name, and a name not seen before is a
  new step with nothing carried over.

- **Kinds** (`eta/kinds.ts`). A step's kind is read from its name: `review`
  (review, council, sol-loop), `land` (land, merge, rebase, release, deploy),
  `proof` (proof, verify, test, typecheck, gate), `docs`, `read` (read,
  explore, set up, plan, design), else `build`. The first rule that matches
  wins, in that order. A model is kept by family (`fable`, `opus`, `gpt`).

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
  length: read for one with no list yet), `ratio/thread/<type>` (a thread's
  length over what its master said), `landing`, `gate` (one check on this
  host), `bstep/<kind>` (a batch step), `command/<first words>` (a shell
  command of 20 s or more), `calib/<bucket>` (how the answer has missed).
  The table starts from **the seed** (`eta/seed.json`, each key counting for
  `SEED_WEIGHT` 40 samples at most) and takes every sample this host records
  (`eta_samples`, the newest 20,000 kept, each halving in weight every 30
  days), so the host's own nights soon outweigh the seed.

- **The work left** (`eta/work.ts` `workLeft`, pure, in worked time). Three
  readings. From the steps: each open step takes its kind's length scaled by
  this thread's own pace over the steps it has finished; the one in progress
  is reduced by what has passed and never to nothing (`leftOf`: a step past
  its usual length is expected to run on, the longer the further it is
  over). From the whole: threads like it, given it has worked this long.
  From the thread's own minutes: each corrected by its kind's ratio and by
  how this thread's own estimates have run so far. The first two are put
  together by weights fitted on the finished threads (`Blend`, in the seed;
  which reading to believe changes with how much of the list is done). The
  thread's minutes are then weighed against that by spread
  (`weigh`): estimates never yet judged count for about half, ones that have
  proven close for nearly all. Last the answer is set right by how the same
  reading has missed at the same point of a thread (`calib/list/a|b|c`,
  `calib/none/early|on`), by the mean of the misses, so it leans late,
  where the truth lies. The range is the spread of those misses, 8 in 10.

- **The clock** (`eta/estimate.ts`, pure). `threadEta`: now plus the work
  left for a working thread, with **the waits the host knows, never
  guessed**:
  - the gate queue: `ahead` runs and its own, each taking what a check has
    been taking tonight (`Etas.gateEach`: the middle of the newest five runs
    here, from `GateQueue.onRun`), and once its own runs, what is left of it
    (`GateQueue.runningFor`); the landing cannot answer sooner;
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
  From then it is **late**: `late` counts from the promise, `at` is the
  fresh estimate, and no time in the past is ever shown. A new run starts
  clean.

- **The batch** (`eta/outlook.ts` `outlook`, pure). Its finish is its
  slowest path: the threads working now; the threads queued behind them
  (each starts when its `after` sibling is due, or takes a slot: one the
  host has free now (admission's cap less what runs), else the next one a
  working thread frees, this batch's or another's that has a time; a slot
  freed is taken by one waiter, and a waiter that starts holds its slot
  until it is due; two waiting on one sibling get its slot once, and a
  thread on another host frees none here; with no slot in sight it has no
  time); the threads the
  master said it will start; then the batch's own steps, one after another,
  each by how long its kind has taken here (`bstep/<kind>`; before any run,
  12 min for a gate, 6 a release, 30 a publish, 6 a deploy, counted as one
  sample; a step's length is read from its own runs alone, `stepUsual`,
  since a gate says nothing of a publish). A step that already runs is
  under way beside the threads still out, never in their place. One that
  has begun but waits its turn on the gate queue (`GateQueue.stateOf`, by
  its label) starts after the runs ahead of it. The land step is the
  threads' own landings and is left out, until every thread has its result
  and it still runs: that is the engine's pass over the held branches of a
  batch that lands all at once, counted from when it was first seen. With thirty threads out, one
  of them runs long, so "all done" is not the latest middle: `allDone` works
  out the moment by which every one has probably finished, from each one's
  spread. A thread still out with no time (errored, paused, waiting on him),
  a failed step with others behind it, a step nothing is known of, or a
  planned thread with no start leaves the batch with **no finish**: nothing
  is shown, never a guess. A batch's threads on other hosts are known at
  once from this host's own record (`farKnown`) and timed by their own host
  over the link (`eta.board`, every half minute); one still out whose host
  has given no time holds the finish open, and a time its host gave while
  it worked is dropped once it has stopped or errored.

- **What is coming** (`plan_threads`, master only). A master names the
  threads it will start and has not: the whole list each call, each a title,
  a type, its own minutes and the titles it waits for (`eta_planned`). The
  board shows them with a start and an end, and the finish counts them. An
  entry leaves the list when a thread of the batch starts with its title,
  here or on another host (`matchTitle`: the entry with the same words,
  else the only one that holds the title or is held by it as whole words;
  where two could be meant neither goes; a thread takes one entry, once),
  so nothing shows twice, and the
  thread keeps the master's minutes until it has a list of its own. An
  entry that waits for a name matching no thread and no other entry, or
  for a thread with no time, or in a ring with other entries, shows with no
  time, and the tool's answer says which name matched nothing. `BatchEta.coming` is the planned threads, then the
  batch's steps, in the order they are expected.

- **Kept current** (`eta/host.ts` `Etas`). A row that moves a track, a meta
  that changes, the gate queue: the thread's row on a watched board is
  looked at again (`onThreads` → `BoardDigests.waitsMoved`). Every 30 s
  (`ETA_TICK_MS`) each open batch is looked at whole; an outlook that
  changed is the `board-eta` push.

- **A time that moves** by a quarter of what was left when it was last told,
  and ten minutes at least, or that goes late (`moved`), is one `eta` entry
  in the master's timeline (`BatchTimeline.eta`: the new time, the one
  before, a cause from what changed, `whyMoved`; its `text` is the cause
  alone, `moveCause`, with no clock time in it, since a time written on the
  host would be in the host's zone: the reader says the time with
  `etaMoveWords`) and one line the master reads at its next wake
  (`<eta-moved>`, by `registry.whisper`: never a turn of its own). **The host raises no notice to him for it**: the master
  decides whether a slip is worth a status or a needs-you item.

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
  `startAt`; `BatchEta { finish?, coming }`. A board row: `BoardDigest.eta`.
  The board: `BatchBoard.eta` and the `board-eta` push. A master's brief
  (the Masters page, the menu bar): `MasterBrief.eta`, as the host last
  showed it (`finishShown`: a read that settles nothing). Reads: `eta.get {
  sessionId }` (any root thread, for its own header), `eta.board { masterId
  }`, `eta.usual { kind }` (how long a `gate`, a `landing`, a `step/<kind>`
  or a `command/<first words>` has been taking: for a running command's
  "usually 8 min"). All three are `read`, and relayed over a link.

- **His timezone** (`src/main/server/zone.ts`). The desktop sends its IANA
  zone with `session.focus` when a thread is in focus; the host keeps the
  newest as the `owner.zone` setting, taken from this machine's own window
  or from his paired desktop's key (admin, and no device's), never from a
  key that may merely operate. `hisZone` is that, else the host's
  own. Only text for an agent or a notice uses it.

- **The words** (`src/shared/etaWords.ts`). `etaWords`: "about 3:40 PM",
  to five minutes when more than half an hour off; another day "about 9:15
  AM tomorrow", then the weekday, then the date; never a time in the past.
  `etaLine`: with "late by 20 min, now" before it. `rangeWords`,
  `basisWords` and `etaTitle` for the hover; `etaMoveWords` for the
  timeline; `usualWords` and `usualLeft` for a running command.

- **What a thread is told.** One sentence in the build rules (threads.ts
  `BUILD_LIST_RULES`): end each task's name with its minutes, and rename it
  when what is left changes. One line in `MASTER_MECHANICS`: `plan_threads`
  names what it will start, and "when" comes from its reports' times. The
  prompt budgets stand as they were; `plan_threads` is listed to a master
  alone.

- **History and the seed.** `bun scripts/eta-history.ts` reads every
  finished root thread of a host's database (read only, by session id, hot
  and cold file) into traces of the few rows the track reads, with no text
  (a message is its length). `bun scripts/eta-replay.ts --write` plays them
  and writes `eta/seed.json` (the table and the blend) and
  `eta/replay.fixture.json.gz`. Run both to seed from a newer history.

- **How far off it is** (`eta/replay.ts`, `eta/replay.test.ts`). Finished
  threads are played in the order they ran; at a quarter, half and three
  quarters of each one's working time the estimator is asked what is left,
  knowing only what it had learned from the threads before, and the blend
  is fitted again every 250 threads on those before. History holds no
  estimates of a thread's own, so this measures the floor: a thread that
  names no minutes. On the box's 5,198 finished threads (2026-12-07), over
  the 4,160 runs of five minutes or more after the first 30%, the middle
  miss was 38% of the run's length at a quarter of the way (11 min), 20% at
  half (6 min) and 25% at three quarters (8 min); the range held the truth
  73%, 91% and 74% of the time. Runs of an hour or more: 51% (58 min), 22%
  (26 min), 11% (15 min). The test holds the newest 300 threads to a floor
  (46%, 23%, 29%). Early in a long run the estimate says too little: the
  list grows and reviews multiply, and nothing on the track foretells it.
  The thread's own minutes are what moves these numbers, and
  `ratio/<kind>/<family>` learns how to read them from the first night.

- **Nothing here throws into the registry.** The row, meta and removal
  listeners and the tick are guarded (`Etas.attach`); a failure is one
  warning a minute. A first read that fails installs no track. `dispose`
  stops the timers at the host's close.

- **Not built.** The phone (lane P2: t1-notes.md has the fields). A
  thread's time on its own meta: its header asks `eta.get`. The late mark
  and the promise are in memory: a host restart starts them clean. A
  thread waiting for a slot is timed against this batch's own waiters: the
  host's whole queue across batches is not walked, so an older waiter of
  another batch may take the slot first.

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
