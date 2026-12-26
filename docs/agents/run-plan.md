# The run plan

A master's threads as one plan: rounds, each thread's brief, model and computer, what it waits for, and the end steps.
The master files it with `plan_threads`; the host starts each thread itself, in the plan's order, when its round has
begun and what it waits for is met. Every thread of the batch is in the plan the window shows, those the master started
or adopted itself too. Nothing on the card presses: he steers the plan by telling its master.

## Beginning

A plan begins as it is filed, for every master alike, with a job or none, but in a job with its own rules (Purdue):

| The master | Its plan |
|---|---|
| he started it | begins as it files it |
| a master he started started it | begins once every batch above it has begun (a thread of that master's plan let go or started, or no plan at all) |
| anything else started it: a helper, a routine, a thread this host cannot name | waits for his word, until he sets that very master to "Starts by itself" |
| he started it, in a job with its own rules (Purdue: `underOwnRules`) | waits for his word, until he sets that very master to "Starts by itself" |
| his limit is on, "Run plan: Asks you first" | waits for his word |

- **The rule** is `planBegins` (work/scope.ts), by the line a job's master is judged by (`startedByHim`), under
  `askPlan` in the batch's standing rules, which follows down the chain of masters and the line of starters
  (`asksForPlan`). It is asked at the filing and at every look, so the limit turned on later stops what has not been let
  go. Only his press writes it: at `session.setThreadRules`, at a thread's birth (`session.create`), and a master that
  follows another keeps it.
- **What it does** (`beginItself`, src/shared/runPlan.ts): the host lets each thread not begun go as it stands
  (`approved.by: 'host'`, via `itself`), additions and changes among them, but never one he said go to himself: a
  change of the master's to that one waits for his next word. Rounds, `after`, `atOnce`, the running cap and the queue
  then run. A round set to begin on his word (`press`) waits for its master to start it. A start that failed is left for
  the master's fix, never tried again in a loop. While a plan waits for the batch above, no Needs you is raised.
- **A plan filed before plans began by themselves** carries no `itself` mark. It waits for his word, an update starts
  nothing of it, and neither does a change of its master's. Filed whole again (`threads`), it is a new filing.

## His word

A plan that waits for him has no button. His Needs you says "Tell the master to start its plan", and the master starts
it with `plan_threads {changes: [{op: "start"}]}` (`startPlan`, runPlan/tool.ts). The host does not take the master's
claim: it reads the master's own stored rows (runPlan/word.ts) and wants a message that is

- **his**: stamped by the host as it landed as the owner's (`writtenByOwner`), so never another thread's, a report's, a
  host line's, a bare local socket's or a key that could not approve;
- **his own words** (`ownWords`): not a forward, an Ask or a board's order, and with no quoted line (`>`) in it, which
  every draft a tool writes into his composer carries;
- **after what it starts**: later than the master's last change of the plan (`filedAt`) and than the last message the
  master started something on (`wordAt`). So one message begins what waited then, and never what is added after it.

What the message says is the master's to read; the host judges only whose it is and when it came. Away gives no word.
A start in the same call as a change is refused where his word is needed: he has not said go to the change. The need
ends when the plan begins, or when the master drops what waited.

## The object

- `src/shared/runPlan.ts`: the shape (`RunPlan`, `PlanRound`, `PlanThread`) and the pure rules. Nothing there reads a
  clock, a database or a socket.
- `src/shared/contract-runplan.ts`: the wire (zod), the tool's shape (`PLAN_THREADS_SHAPE`) and the calls.
- `src/main/server/runPlan/`: `store.ts` (three tables), `runner.ts` (the host's starts), `tool.ts` (`plan_threads`),
  `index.ts` (`RunPlans`, the one service `server/index.ts` makes at boot).

One document per master, kept by the master's own host in `run_plans`, with a rev that goes up on every change.
Briefs sit apart in `run_plan_briefs`: the host's copy, which is what a start sends. A brief file edited later changes
nothing. Every change is a row of `run_plan_changes`: its `seq`, the rev it left, when, who (`master`, `him`,
`host`), through what (`tool`, `window`, `key:<id>`, `go:<via>`, `rules`, `runner`, `boot`) and the change in words.
A plan, its briefs and its log go with their master when it is deleted for good (`RunPlans.forget`).

**State is read, never stored.** `planStateOf` gives *proposed*, *edited*, *started*, *running* or *done*.
`threadStateOf` gives *proposed*, *changed*, *waiting*, *due*, *starting*, *held*, *queued*, *running*, *rest*,
*landed* or *dropped*. Both read the document's facts and the host's facts about sessions (`PlanFacts`).

**An approval covers content, not a name.** His word, or the host where the plan begins by itself, stores, on each thread, the sha256 of `contentOf`: title, kind, the
model as resolved (its own pick, else its role's recipe row), the review as resolved (its own scores, none, or the
batch's bar as it stands), computer, needs, waits, round, how the round begins and which round comes before, and the
brief's sha. A thread starts only while its content still hashes to that. So a change by the master, a recipe or a
review bar changed under the plan, or a change to its round takes the approval away until his next word. The
master's change also leaves a `changed` mark holding the values he approved.

Not covered by his approval, and so the master's to change after Start: the batch's tests rule and standing lines,
and the plan's proposed `end` (which waits for a press of its own, slice P4).

**The rev is what he presses against.** `rev` goes up with every change to what the plan says or what he approved:
the master's proposal, his edit, his press. The host's own bookkeeping (a start, a held start, a round let go by its
rule, a go kept or taken back) is a `quiet` write: it moves `seq` and the log, never the rev, so his Start on an
addition is not refused because a thread started meanwhile. Each write also keeps `digest`, the hash of what the
plan would start as things stand (`planDigest`: each thread not begun with its content hash, the rounds, the plan's
bounds). A recipe or a review bar changed under the plan makes no write, so the store checks the digest first in
every write of any kind (`store.ts sync`), and the host before every read and every look: when it no longer matches,
the rev moves, the log says so (`host`, `rules`) and the card is pushed. A quiet write can therefore never take
the new digest for its own and leave the rev where he read it. A press that names the rev he read is then refused `moved:`. He never
approves a model or a review he did not see.

## The master's side: `plan_threads`

The tool grew: one tool for proposing and revising. A call with titles alone (no brief, no rounds, no changes) is
today's form: the ETA's list of what is coming, as before (`eta/host.ts planThreads`, `isRunPlanCall`). Anything
else is the run plan:

- `threads` (with `rounds`): the whole plan. Threads already in it are matched by id, else by title, and set. New ones
  are added. Ones it leaves out are dropped, unless they have begun.
- `changes`: `add`, `drop`, `set`, `move`, `addRound`, `setRound`, `dropRound`, by the ids the last answer gave.
- `start`, `hold` and `release`, in `changes` too, steer what has not begun. `start` with no id begins all that waits;
  with a round's id, that round now, past its rule; with a thread's, that thread, and one that could not start is tried
  once more. `hold` keeps a round or a thread back; `release` takes the hold off.
- A brief is its text or a `briefPath` the host reads once, only as a plain file inside the master's own folder
  with every link resolved (`readBriefFile`). A folder that holds keys or the app's data (a home folder, `/`) reads
  nothing, and neither does a file that is a key or a sign-in by its name (`ownerHolds`, `ownerSecret`). Every
  thread of a run plan needs one.
- `after` names ids or titles: any number, in the same or an earlier round, on any computer. A name that matches
  nothing is refused at once, never left to wait forever, and so is a loop.
- Each thread is checked at the proposal as its start would check it: `startRefusal` in apptools.ts (the catalog of
  the computer it names, the effort's ladder, the 1M window, a master only here, seeds only here). A proposal that
  would fail at Start fails when proposed.
- `basedOn` is the rev the master last read. If he edited the plan since, the call is refused and the answer lists
  his changes. His presses (Start, a release, a go) are not edits (`PlanWrite.edit`).
- The answer gives the rev, each thread's id, and whether it begins now, waits for its starter's batch, or waits for
  his word.
- The master never writes `approved`, `go`, `hisRev` or a round's release: zod strips keys that are not in the
  tool's shape, and no op sets them.

The host tells the master by host lines: `<plan-started>` with the ids of the threads it started, `<plan-held>` with
each thread that could not start and why, and `<plan-stuck>` once when the plan will not move by itself ("Nothing
strands silently").

On the bridge (Codex, Muse, Antigravity) the tool is `app.planThreads`. Its JSON Schema in
scripts/app-mcp-bridge.mjs is a copy; app-bridge.test.ts keeps the keys, words and limits equal.

## The window's side

| Call | Capability | Also |
|---|---|---|
| `runPlan.get {masterId, since?}` → plan, view, joined, shown, changes | read | |
| `runPlan.brief {masterId, itemId}` → the host's copy | read | |
| push `run-plan {masterId, rev, seq, state, toApprove}` | | a change of the plan, every socket |
| push `run-plan-live {masterId, shown}` | | what the card shows moved, every socket |
| `runPlan.start`, `.release`, `.hold`, `.sendGo` | approve | `hisPress`; for windows from before the card lost its presses |

The four old calls answer as they did, so an older window on this host still starts, releases, holds and sends a go
("An older window"). No window of this version sends them.

**Every thread of the batch.** `joined` is each root thread of the batch no row of the plan names, here and on other
computers, archived ones too (`RunnerDeps.members`). It is read at every look and never written, so nothing of it can
be left behind: a deleted thread is gone from it, and a moved one keeps its id. Each stands in the round that was
running when it started (`roundAt`: the last round let go by then), or in a plain group outside the rounds. It holds no
round and counts for no wait. A thread the master starts under the title of a row still to start, or of one whose run
failed, stopped or was deleted, is that row's run (`tiesOf`, written once as a run `by: 'master'`): it is shown once,
and the host never starts the same work again. A thread started again elsewhere is followed by `nowAs`.

**Live.** `RunPlans.touch(masterId)` looks at the plan and pushes `run-plan-live` only when `shown`, the digest of all
the card draws, is another one. server/index.ts asks for it when a batch thread's status, name, archive or batch moves
(never on the rest of its meta), when the batch counts a landing, when a far thread's record moves, when a computer
comes or goes, and each 20 s: one look per master a quarter second after the first of them.
The look each 20 s is `RunPlans.touchAll`: one plan in each turn of the loop, never two rounds at once. All of them in
one turn held the host for a fifth of a second, three times a minute.
A look or a card that fails stops nothing else and is one line in the host's log (`[run-plan]`), once until the plan's rev
moves, the error is another, or it succeeds (`RunPlanRunner.part`).

**Rounds.** Each round says when it begins: with the plan (the first), when round N is done (`rest`, or `landed` where
the batch lands), on his word (`press`). The host lets a round go by its rule (`roundsToRelease`). The master may
`start` one now or `hold` it (`PlanRound.holdAt`).

**Nothing he has not seen strands what he has.** A thread he never approved holds no round (`holdsRound`). A round
none of whose threads he ever approved is passed through when a later round holds approved work, so an addition in a
round of its own never stalls the rounds after it. One look lets go every round its rule frees, one after another.
**And the master frees nothing by moving it.** A thread he said go to holds the round after the one he saw it in
(`approved.round`, `heldRound`), wherever its master moves it, and even once it is changed or dropped: his word on it,
or on the next round, frees it. The wait line names such a round.

**What waits, in one line** (`waitLineOf`, `PlanView.waitLine`): a start the host could not make; else what waits for
his word (`asksHim`): the plan, the threads added or changed since, a round that is ready and begins on his word. The
host shows it as the plan's one Needs you on the master (`Batches.planNeed`, not one of the master's five, not the
master's to clear), and the card says the same words on its line.

**His ways beside a row** (`waysNotes`): a row that waits for his word carries a note only where it differs from his
ways: a model off his recipe's row for its role ("Your recipe: Fable 5.2 High 1M."), an effort below High, a review
under his bar. The master reads the same notes in `plan_threads`'s answer. Nothing waits on one.

### An older window

**Only his press** (`src/main/server/hisPress.ts`, on the local socket's proof of slice A1, `localCaller.ts`):

- The presses are approve rows, so a bare local socket (any process of the machine, a thread's shell among
  them) is refused them at the door, before the request is read (`localRefusal`).
- A local socket passes only once it proved it: his window said this start's window secret; on an isolated copy a
  proof's script said the copy's owner key; on a host with no window root opened the operator's door.
- **While the operator's door is open on the box, any local socket that names no thread presses as him**, a
  thread's shell that leaves `?thread=` off among them: the door is for the minutes a pairing or a repair takes,
  and root closes it. Every press is logged with who made it: the plan's change log (`via`: `window`, `key:<id>`,
  `owner-key`, `operator`, `go:<via>`) and one line in the app's log (`[run-plan] runPlan.start by operator on …`).
- A socket that names a thread (`tc-local` from a thread's shell) never passes, whatever else it says.
- A paired key passes only if it is a client's, holds `approve` and is not waiting for Allow: his phone, his window
  on another computer. A bare local socket mints no key above read and operate (`BARE_MINT`), so no shell makes
  itself such a key. The MCP facade's keys cannot hold `approve` at all.
- A socket that registered as another computer's link never passes.
- A thread's tools run in process as the thread and never reach these calls.
- `runPlan/runPlan.server.test.ts` drives each of these on real sockets of a real server, and checks that nothing a
  refused caller did approved, released, kept a go, stored a message or made a thread.

Rules, not walls:

- On the box a thread runs as the same Unix user as the app. It can write `run_plans` in the database itself, or
  read a saved key of his from disk and press as that key (the model plan's slice A3).
- A press relayed from his phone through the box to a master on a Mac is the box's word on who pressed
  (`remote/relayServe.ts`): the Mac trusts the principal the box hands it.
- A far thread's state is the last one its computer told this host.

**A go with his message.** `runPlan.sendGo` is a send and a go in one call: his message whose first words are "just go"
(`goWords`), with nothing quoted or forwarded in it. The host writes the go only once that very message is stored
(`SendArgs.goMark`, within a minute), and then a plan that waits starts as he saw it (`rev`), or with none waiting the
go is kept for the master's next proposal: for an hour, armed only once a turn already running has ended with nothing
proposed, and taken back by his next message without one. A thread, a steer from another thread and `tc-local` carry
none (`runPlan.server.test.ts`).

## The runner

`tick(masterId)` runs at every `touch` ("Live" above), after each call of the master's, and after boot.
It lets go the rounds whose rule is met (`roundsToRelease`). Then it starts the threads `dueItems` names, one at a
time, through `startPlanned` (apptools.ts), as the master, on the pick he approved. That is the same path a master's
own `app_start_thread` takes, so membership, the fence, the recipe, the rules block, the preamble and the relay to
another computer all apply. Past the running cap a thread is made queued, as today. Ticks of one master never overlap.

| `begins` | The round begins when |
|---|---|
| `rest` | every thread of the round before has run and is at rest (`afterState`'s rule) |
| `landed` | as `rest`, and each thread that lands has landed (`owesChecks`; a far thread's `landedSha`) |
| `press` | its master starts it, once he says so where the plan waits for his word |

A round with no thread he approved never begins by its rule. A thread he never approved and that has not begun
holds no round: an addition that waits for his press stalls nothing after it. A far thread's state is its record
in `crossHost.recordOf` (held, or past and so at rest once it is archived; one started again elsewhere is the
thread that goes on with its work, `nowAs`); while its computer is out of reach the last state heard stands (`stale` in its
fact). A thread of this host with no row is deleted, and counts as at rest. A thread started on another computer
with no record here is not known gone, and never frees a wait. `atOnce` bounds the plan's threads live at once.

Looks asked for while one waits its turn are that one.

**One start per thread, across a crash.** Before a start the runner writes the id it will use (`starting`). The
session is made under that id: a local row's id (`plannedId` → `startWith {id}`), or a far start's `childId`, which
crossHostAgents keeps and sends again unchanged. After the start it writes the run. At boot, held until the boot
resume ends as the scheduler is, `reconcile` settles each mark left behind:

- A local session under the id with its brief on disk is the run.
- A far record under the id is the run.
- A local row with no brief is no run: `dropUnbriefed` removes it, and the thread starts again under a new id.
- Nothing under the id: it starts again under a new id.
- A start whose path cannot name an id (across a workspace link, a linked task) is held with "may have gone
  through", never started twice.

`runner.test.ts` proves each case. A look also settles a start left open (its closing write failed) from what it
left, at its head, where no start can be in flight.

**Nothing strands silently.** A refusal at start puts `held` on the thread. The host then wakes the master with a
`<plan-held>` report that starts a turn of its own (`deliverAgentReport`: a whisper would wait for a turn nobody
starts), naming each thread, its id and why. And it shows him one Needs you on the master while any start is held
(`Batches.planNeed`, id `plan`: not one of the master's five, not the master's to clear), so he sees that the batch
waits whether or not the master's turn fixes it. A round held by a held thread is the same thread and the same
need. Nothing is retried in a loop: the master's fix, a drop or its `start` ends it, and the need with it.

A round that begins once the one before has landed waits for good on a build that ended without landing, or failed.
Nothing then runs, nothing waits for him, and no rule will move it (`stuckOn`). The host tells the master once, in a
`<plan-stuck>` line that names those threads and the start that goes on without them. It starts a turn when the plan
came to be stuck while this host watched, and is read at the master's next turn when it was so at the first look after
a boot, so an update wakes no old batch.

## A master with a plan starts nothing itself

**Off in this build** (`setPlanFirst`, apptools.ts), and not needed for the plan to be whole: a thread the master starts
itself joins it. When on, a master that keeps a run plan is refused its own `app_start_thread`, in every form (`planFirstRefusal`,
`PLAN_FIRST_REFUSAL` in apptools.ts): a new thread is an addition, `plan_threads {changes: [{op: "add"}]}`. The host's own start passes (`appStartThread(…, {fromPlan: true})`, a flag no tool's schema has). A
master with no run plan starts as before.

## Away

Where a plan waits for his word, Away gives none: an addition waits while he is away, and what was let go keeps running
by its rounds. A master's away block says so (`AWAY_NIGHT`). The one case that would stall a
night is a model that runs out: the plan's "If a model is out, use …" (`ifLimited`, approved with the rest: `planDigest`
covers it) is acted on at start. A thread whose model is out on every account (`accounts.opensAt`) starts on the
fallback with no press, unless the fallback is out too; `<plan-started>` names the swap.

## Every kind of master

- A sub-master is a plan thread with `master: true`. It keeps its own plan on its own page.
- A Work master uses the same object. Its code threads are `linkedTask` items, started through `linkedTaskTool`
  unchanged.
- A master on a Mac keeps its plan on the Mac. A window or the phone reaches it through the box: every `runPlan.*` is
  `link` in RELAY_METHODS.

## The board

`Etas.setRunPlan` makes the plan's threads still to start the batch's planned list, in place of titles. Their waits
are said by title, a round's name rides on `Coming.round` (in the phone's contract, optional), and a thread's own
pick times its length (`plannedLength`). A started thread leaves the list and hands its minutes to its session.

### The card

One card for Classic and One Docket (surfaces/threads/master/runPlan/; docs/agents/master-threads.md "The run plan
card"). How it reads:

- **States are the board's.** For a thread that began, the window asks `rowStateOf` (rowState.ts), which is the board's
  own decision for the same thread (`rowPlace`, `boardLine`), off this window's row of it. So a state shows on the plan
  and the board in the same moment. A thread this window holds no row of, or only an old one of a computer it cannot
  reach, is read from `view` (`status`, `landed`, `stale`) through the same function. One nobody reaches says "Out of
  reach". A turn that failed leaves its thread idle with a failure to continue: both say Failed (`judgedStatus`).
- **Bones only where a plan is known to be there:** its own need (`PLAN_NEED_ID`), a `run-plan` push for the master, or
  an answer this window kept (`useKnownPlan`). Planned rows alone never say it. They are the line's bones while he keeps
  the plan folded.
- **A return paints what was read.** `usePlan` keeps each master's last answer by link (64 masters). A mount paints it
  in its first commit, then sends one quiet `runPlan.get`; a read that fails leaves the card as it was.
- **Every read ends:** `retry: false` and `RUN_PLAN_GET_TIMEOUT_MS` (10 s), then "Couldn't load the run plan" and Try
  again. A push that lands while a read is out asks for one more read when it ends (`movedBy`).
- `runPlan.*` for the master in focus rides the interactive lane (`lane.ts`), beside `batch.*` and `sister.*`.

## Not yet

- The phone reads the plan and presses nothing on it (docs/IOS-DESIGN.md "Master: the batch is the hero";
  `Rendering/RunPlanPage.swift` is planModel.ts and planWords.ts, `Client/MasterPages.swift` asks `runPlan.get` and hears
  `run-plan` and `run-plan-live`). It names no model and no computer, and shows no outlook.
- A far thread recorded before `recordedAt` was kept has no start time here, so it stands outside the rounds.
- The outlook does not yet chain a round to the round before for its times; it reads `after` alone.
- `end` is stored and shown, not acted on.
- A far start its computer refuses while placing it drops its record here. Its plan thread then reads as running
  with a stale state, and what waits for it waits: the master hears the refusal from the batch and drops the thread.
- `<plan-started>` is read at the master's next turn; it does not wake a master at rest. `<plan-held>` and
  `<plan-stuck>` do.
- A recipe changed by the master's own `batch_rules` moves the rev at the host's next look (20 s at most) and
  always before a read or a press; a change through his rules dialog moves it at once.
