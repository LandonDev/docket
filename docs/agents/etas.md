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
  length: read for one with no list yet), `planRatio/<type>` (a thread's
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
  From then it is **late**: `late` is the time shown less the promise (the
  new time less the plan: promised 8:45 and now due 10:00, it is 1 hr 15
  min, and a reader takes it from the time shown and has the plan; the
  plan is the one last told, so a move from 9:15 to 9:30 told at 9:05
  makes 9:30 the plan, and 10:00 then reads 30 min later, not 45), `at`
  is the fresh estimate, and no time in the past is ever shown. A new run
  starts clean. **A thread's tasks are settled in order**: a hold never
  leaves a later task ahead of the one it follows (two due 9:15 and 9:16,
  a fresh pass that puts both at 9:17: the list reads 9:17, 9:17, never
  9:17 then 9:16). A held time stands only inside what the host knows (`settle`'s
  options): never before the earliest the waits allow (`earliest`: four
  runs ahead on the merge queue at 13 minutes each rule out a time held
  from before they joined), and while what the thread runs has printed
  nothing for a while (`busyWith.quietSince`) never sooner than it was
  shown.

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
  each by how long its kind has taken here, which for a step that ran on
  the gate queue is what the queue says its run took as it ends (`onRun`
  with the run's key, `Etas.stepRan`), never the time since it began to
  wait its turn (`bstep/<kind>`; before any run,
  12 min for a gate, 6 a release, 30 a publish, 6 a deploy, counted as one
  sample; a step's length is read from its own runs alone, `stepUsual`,
  since a gate says nothing of a publish). A step that already runs is
  under way beside the threads still out, never in their place. One that
  has begun but waits its turn on the gate queue (`GateQueue.stateOf`, by
  the run's own key, batch.ts `stepRunKey`: the master and the step's id,
  since two masters may each queue a step called Tests) starts after the
  runs ahead of it; the queue tells of a run once its start is set, so a
  look at that moment finds it running. The land step is the
  threads' own landings and is left out, until every thread has its result
  and it still runs: that is the engine's pass over the held branches of a
  batch that lands all at once, counted from when it was first seen. With thirty threads out, one
  of them runs long, so "all done" is not the latest middle: `allDone` works
  out the moment by which every one has probably finished, from each one's
  spread. **The finish is the latest time under it** (the status lane's
  ruling: the head never promises a time no row shows): the last end
  step's own row where one is still to start (it starts after every
  thread, allowing that one of several runs long), else whichever row is
  latest; the far end of its range keeps the doubt.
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
  landing; `owesChecks` answers with when it last landed, kept on the
  batch's row (`landedAt`), and the host counts it as owing once it is
  in a later turn than the one that moment fell in: the track counts the
  turns that ended and notes the turn each message began (`Track.turns`,
  `turn`, `ends`, `turnAt`), so the report it writes after its merge, a
  question to him in it and the background work it watches after are not
  another landing to come, while a thread sent back is; no look's timing
  is in it and a restart loses none of it; a thread whose rows are not
  read yet owes nothing until they are, and a landing recorded before
  the moment was kept never owes again); one marked to land nothing owes
  none. A landing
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
  it worked is dropped once it has stopped or errored. **A time another
  host gave is no time once its moment has passed**: it is dropped before
  the plan is made, never counted on as a fresh minute from now, nothing
  behind it is timed from it, and its host is asked again (at most once
  in ten seconds). What that host says next is told as it arrives
  (`readFar` → `lookNow`), a reply that takes a time away too. A reply
  that was out when its host was seen to drop answers nothing for that
  host's threads (`farLeft`): what it carries may be from before the
  drop, and only a read begun since clears the thread or times it.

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
  free until then (`gaps`): a planned thread that fits in that stretch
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
  way. What counts as moved is set against the rows as they were last
  told (`rowsTold`), never the look kept for reads: a board someone else
  opened makes a look of its own, and a row moved since must still leave
  with the next head. **One forecast is told together**: `lookNow`
  marks the batch, and one microtask later each marked batch is looked at
  once, however many events marked it; the rows whose time moved leave
  with the batch's own times (`onThreads(ids, together)`, which the board
  digests send at once, then `board-eta`), so a head never shows one
  forecast over a row from the one before. A read inside that turn is of
  a fresh look. These looks are the forecast and its pushes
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
  so nothing shows twice, and the
  thread keeps the master's minutes until it has a list of its own. **A
  master's minutes stand** (`masterLength`): they are corrected only by how
  such minutes have run on this host (`planRatio/<type>`, once three have
  been judged), never pulled toward what threads of the type usually take:
  a master that says a day means a day. (The first build weighed them a
  third against the type's usual length: 300 minutes read as 55.) A chain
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
  key that may merely operate. `hisZone` is that; else the zone
  his desktop told Work's digest (`workDeskZone`, `work_digest_settings`:
  a host deployed while he is away, or a desktop whose build is from
  before it sent one, has heard nothing on `session.focus` yet); else the
  host's
  own. Only text for an agent or a notice uses it.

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
  everywhere: Lord Howe's is half of one. `etaWords` is "about " before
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
  knowing only what it had learned from threads that had ended before this
  one began (one that began before another and ended after it is unknown
  to all of the other's answers), and the blend is fitted again every 250
  threads on the rows in hand. Only runs that came to a clean end, every step done, are scored,
  as only those teach the host. History holds no estimates of a thread's
  own, so this measures the floor: a thread that names no minutes. On the
  box's 5,205 finished threads (2026-12-07), over the 3,992 such runs of
  five minutes or more after the first 30% (`bun scripts/eta-replay.ts`),
  the middle miss as a share of the run's whole length:

  | | first fit | by length (undone) | now |
  |---|---|---|---|
  | Every run, a quarter in | 39% (11 min) | 31% (9 min) | 39% (11 min) |
  | half way | 20% (6 min) | 36% (11 min) | 20% (6 min) |
  | three quarters | 24% (7 min) | 70% (22 min) | 24% (7 min) |
  | Runs of an hour or more, a quarter in | 51% (57 min) | 32% (37 min) | 51% (57 min) |
  | half way | 24% (26 min) | 17% (23 min) | 24% (26 min) |
  | three quarters | 11% (14 min) | 41% (51 min) | 11% (14 min) |
  | Range holds the truth, every run | not measured so | 95%, 97%, 84% | 88%, 97%, 84% |
  | runs of an hour or more | not measured so | 92%, 98%, 98% | 82%, 98%, 94% |
  | Range's middle width, far end over near | not measured so | 19, 21, 27 times | 12, 13, 13 times |
  | the same in minutes, every run | not measured so | 80, 114, 153 | 41, 58, 68 |

  The time is the first fit's again. The test holds the newest 300 threads
  to floors for all six cells, the range's hold in each, and its width.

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

- **What he sees** (2026-12-07, drawn in the places the status lane left;
  docs/LAYOUT.md "Master" has the board's account). Every time is said on
  the reading device's own clock, in the foreground, and a late one in the
  same ink, with how late in muted words beside it. A time's hover says
  the range and what it rests on (`etaTitle`). With no time nothing is
  drawn, and a time whose moment has passed with no new one is no time
  (`etaLive`, in the head, a row, a task, a thing not started, the strip,
  the Masters page and the menu).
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
  in Updates, shown with the thread lines: "Now about 4:10 PM: the tests
  failed once and are running again", said as it stood when it moved; the
  batch's own as "The batch is now due about …" (`saidOf`). Nothing is
  drawn at the end of an old update: a finish printed beside a past update
  would age into a wrong time. A thread's own strip above its composer:
  "Done about 3:40 PM" after the turn's time, asked with `eta.get` while it
  works, each minute and when its tally moves (`useThreadEta`,
  `ThreadFinish`); its hover lists each step left with its time. Never for
  a subagent, nor for a master, whose batch's finish is its board's head.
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
