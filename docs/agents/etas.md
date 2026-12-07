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
  command of 20 s or more), `calib/<bucket>` (how the answer has missed),
  `calibUp/<bucket>` and `calibDown/<bucket>` (how far the truth fell on
  each side of the time shown).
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
  where the truth lies.

- **Every look is counted by the stretch of a run it stands for**
  (`lookWeight`, `calibrate`; the blend's rows the same). A look at a board
  lands on a long run in proportion to its length: of the threads running
  at any moment, most of the hours belong to the long ones. The first fit
  sampled each run at fractions of its own length, which counted an hour of
  a four-hour run as little as five minutes of a twenty-minute one; at a
  look at a random moment it said 0.62 of the truth, early most of the
  time. Now a mark of the replay counts for its run's length (eight hours
  at most), and on the host each answer remembered along a run
  (`Etas.shoot`, each half again as far in as the last, as it was shown:
  held, and past the gate's floor) counts for the stretch to the next one;
  `eta_samples.weight` keeps it. The answers are kept by run: those of a
  run given up with steps open are dropped when the next run begins. A
  bucket's weight is half hours of looked-at run, not a count of looks.

- **The range** (`RANGE_UP_Z` 1.4, `RANGE_DOWN_Z` 2, each a count of
  spreads of the misses on that side: `calibUp`, `calibDown`). It is meant
  to hold the truth 8 times in 10 at a quarter, half and three quarters of
  the way through a run alike, whether runs are counted each alike or by
  their length; at a look at any moment it holds about 9 in 10. The near
  side is the wider: at an equal state a thread may be a quarter into a
  long run or nearly done with a short one, so "any minute now" stays
  inside. A review with **no round limit** (`reviewAsk`: its brief, its
  batch's rules in the preamble, or a later message says "no limit")
  widens the far end by four long rounds, and the hover says so
  (`EtaBasis.noLimit`): of loops that passed two rounds, half ran two more
  and one in four ran four more. The time itself stays put: no brief in
  the history says what a no-limit loop takes. The widening is kept apart
  from the range's spread (`WorkLeft.allowance`, added last in `threadEta`,
  past any wait; `EtaBasis.noLimit` carries it in ms): a batch reading a
  thread's spread takes it off (`spreadOf`), since it is not doubt about
  the time. "No limit" counts only in a message that speaks of a review or
  of rounds; a later message that names a rule ("stop after 2 rounds")
  sets the limit again, and the far end moves at once though the time is
  held (`settle`).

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
  (a message is its length and two facts about reviews, read in SQL). `bun scripts/eta-replay.ts --write` plays them
  and writes `eta/seed.json` (the table and the blend) and
  `eta/replay.fixture.json.gz`. Run both to seed from a newer history.

- **How far off it is** (`eta/replay.ts`, `eta/replay.test.ts`). Finished
  threads are played in the order they ran; at a quarter, half and three
  quarters of each one's working time the estimator is asked what is left,
  knowing only what it had learned from the threads before, and the blend
  is fitted again every 250 threads on those before. History holds no
  estimates of a thread's own, so this measures the floor: a thread that
  names no minutes. A thread teaches the model only once it has ended (one
  that began before another and ended after it is unknown to the other's
  answers), and only runs that came to a clean end, every step done, are
  scored, as only those teach the host. On the box's 5,205 finished threads
  (2026-12-07), over the 3,992 such runs of five minutes or more after the
  first 30% (`bun scripts/eta-replay.ts`; `--unweighted` plays the first
  fit under the same measure):

  | | first fit | now |
  |---|---|---|
  | The three marks, runs counted by length: said/true | 0.60 | 1.15 |
  | the same: off by a factor of, in the middle | 2.07 | 1.89 |
  | Runs of an hour or more, a quarter in | 51% (57 min) | 32% (37 min) |
  | half way | 24% (26 min) | 17% (23 min) |
  | three quarters | 11% (14 min) | 41% (52 min) |
  | Every run alike, a quarter in | 39% (11 min) | 31% (9 min) |
  | half way | 20% (6 min) | 36% (11 min) |
  | three quarters | 24% (7 min) | 70% (22 min) |
  | Truth inside the range at the three marks | 73%, 91%, 74% | 95%, 97%, 84% (by length 87%, 97%, 95%) |

  The percentages are the middle miss as a share of the run's whole
  length. Counted by length, the three marks stand for a look at a random
  moment, as far as three marks tell it. The change is where the estimate
  sits, not how much it knows: it was early by hours a quarter into a long
  run and close near its end; it is now right in the middle at the moment
  he looks, closer through the first half of a long run, and late near the
  end of any run, a short one most of all. The test holds the newest 300
  threads to floors for the marks by length, the long runs, every run and
  the range.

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

- **The second change's review** (2026-12-07, GPT-6.2 Sol, one read: 5,
  changes asked). Fixed after it, each with a test and none read again:
  "no limit" about something else no longer counts and a later rule sets
  the limit again; the far end moves at once when the limit changes; the
  widening stays out of a batch's spread and goes on after the gate's
  floor; answers are kept by run; the range is judged around the answer as
  shown; the replay teaches a thread only at its end and scores clean runs
  only; the three-mark measure is named as such and a test fits the blend
  through a refit. Declined: a count of looks beside a bucket's weight.
