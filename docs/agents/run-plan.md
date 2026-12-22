# The run plan

A master's plan of the threads it will start: rounds, each thread's brief, model, review and computer, what it waits
for, and the end steps. The master files it with `plan_threads`, and it begins ("Beginning" below); with his limit on,
it waits for his Start. The host starts each thread itself, in the plan's order, when its round has begun and what it
waits for is met. The plan:
`.temp-code/plans/r7-run-plan.md`. This page covers slice P1, the host's side. The card (P2) is the window's side
(docs/agents/master-threads.md "The run plan card"). The refusal of a master's own `app_start_thread` (P3) comes
later. Until P3 a master may still start threads as before.

## Beginning

His words, 2026-12-22: "The plan build system needs to be able to auto build and queue/start everything properly and
automatically". So a plan begins as it is filed, for every master alike, with a job or none, but in a job
with its own rules (Purdue):

| The master | Its plan |
|---|---|
| he started it | begins as it files it |
| a master he started started it | begins once every batch above it has begun (a thread of that master's plan let go or started, or no plan at all) |
| anything else started it: a helper, a routine, a thread this host cannot name | waits for his Start, until he sets that very master to "Starts by itself" |
| he started it, in a job with its own rules (Purdue: `underOwnRules`) | waits for his Start, until he sets that very master to "Starts by itself" |
| his limit is on, "Run plan: Asks you first" | waits for his Start or his "just go"; Away presses neither |

- **The rule** is `planBegins` (work/scope.ts), by the line a job's master is judged by (`startedByHim`), under
  `askPlan` in the batch's standing rules, which follows down the chain of masters and the line of starters
  (`asksForPlan`). It is asked at the filing and at every look, so the limit turned on later stops what has not been let
  go. Only his press writes it: at `session.setThreadRules`, at a thread's birth (`session.create`), and a master that
  follows another keeps it. The dialog draws what the host answers (`runPlan.get` `begins`), never the rule alone; a
  plan that waited begins when he saves "Starts by itself".
- **What it does** (`beginItself`, src/shared/runPlan.ts): the host approves each thread not begun as it stands
  (`approved.by: 'host'`, via `itself`), additions and changes among them, but never one he pressed Start on himself: a
  change of the master's to that one waits for his next Start. Rounds, `after`, `atOnce`, the running cap
  and the queue then run as after his Start. A round the master set to begin on his word still waits for his word. A
  start that failed is left for the master's fix, never tried again in a loop; set as it stands, it is tried once more.
  While it waits for the batch above, no Needs you is raised: it waits for nothing of his.
- **What stays the master's:** what the host let go it may still move, change or drop until it begins. A thread he
  pressed Start on it may still `set`, never move, and the change waits for his next Start.
- **A plan filed before this** carries no `itself` mark and waits for his Start, so an update starts nothing old.
- **What it gives away:** nothing a master could not do before. It may start each of those threads itself with
  `app_start_thread`; the plan only keeps their order.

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

**An approval covers content, not a name.** Start, or the host where the plan begins by itself, stores, on each thread, the sha256 of `contentOf`: title, kind, the
model as resolved (its own pick, else its role's recipe row), the review as resolved (its own scores, none, or the
batch's bar as it stands), computer, needs, waits, round, how the round begins and which round comes before, and the
brief's sha. A thread starts only while its content still hashes to that. So a change by the master, a recipe or a
review bar changed under the plan, or a change to its round takes the approval away until he presses again. The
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
  his Start.
- The master never writes `approved`, `go`, `hisRev` or a round's release: zod strips keys that are not in the
  tool's shape, and no op sets them.

The host tells the master by host lines (`whisper`, read at its next turn): `<plan-started>` with the ids of the
threads it started, and `<plan-held>` with each thread that could not start and why.

On the bridge (Codex, Muse, Antigravity) the tool is `app.planThreads`. Its JSON Schema in
scripts/app-mcp-bridge.mjs is a copy; app-bridge.test.ts keeps the keys, words and limits equal.

## His side

| Call | Capability | Also |
|---|---|---|
| `runPlan.get {masterId, since?}` → plan, view, changes | read | |
| `runPlan.brief {masterId, itemId}` → the host's copy | read | |
| `runPlan.start {masterId, rev, scope}` | approve | `hisPress` |
| `runPlan.release {masterId, rev, round}` | approve | `hisPress` |
| `runPlan.hold {masterId, rev, round, on}` | approve | `hisPress` |
| `runPlan.sendGo {sessionId, text, attachments?}` | approve | `hisPress`; its attachments pass the path fence as a send's (remote/fence.ts `ATTACHMENT_PARAMS`) |
| push `run-plan {masterId, rev, seq, state, toApprove}` | | every socket |

`scope` is `'all'`, `{round}` or `{items}` (an addition). Start names the rev he saw. A plan that moved since is
refused with words that start `moved:`; the window reads it again and he presses again. `since` is a change's
`seq`. A window reads again whenever a push's `seq` moves, whatever its rev says. The view gives each thread's
resolved `pick` and `review`, and `held`, the count of starts the host could not make. Start all approves every
thread not begun and lets the first round begin. A later round begins by its rule, or by `runPlan.release`.

**Rounds.** Each round says when it begins: With Start (the first), When round N is done (`rest`, or `landed` where
the batch lands), On your word (`press`). The host lets a round go by its rule (`roundsToRelease`). He may begin a
round now (`runPlan.release`) or Hold it (`runPlan.hold`, `PlanRound.holdAt`): a held round waits past its rule until
he releases it or takes the Hold off. On the card both sit in a menu on the round heading's start words, once the plan
has started; a round on his word has Start now there too, and no Hold. A round with nothing he approved in it offers
no Start now: it would start nothing. After his first Start the master may not change how a round begins.

**Nothing he has not seen strands what he has.** A thread he never approved holds no round (`holdsRound`). A round
none of whose threads he ever approved is passed through when a later round holds approved work, so an addition in a
round of its own never stalls the rounds after it. One look lets go every round its rule frees, one after another.
**And the master frees nothing he holds.** A thread he approved holds the round after the one he approved it in
(`approved.round`, `heldRound`), wherever it sits now, and the master may not move it; it keeps holding even once the
master changed or dropped it, and its round is never passed through: only his Start on the changed thread, his own drop, or
his Start now on the next round frees it. The wait line names such a round.

**What waits, in one line** (`waitLineOf`, `PlanView.waitLine`): a start the host could not make; before his first
Start, the plan; after it, the threads the master added or changed and a round that is ready and begins on his word.
His own Hold is not said. The host shows it as the plan's one Needs you on the master (`Batches.planNeed`, not one of
the master's five, not the master's to clear), and the card says the same words in its facts and on its folded line.
After his first Start, what waits for his press (an addition, or a thread the master changed with the value he
approved beside it: "Changed: model was Fable 5.2 High") is listed one by one under its round's heading, under
"Waits for your Start", out of the round's groups and counts. The foot's Start then names what it starts ("Start 1
added thread") and sends exactly those rows (`{items}`). The plan's fallback model, when set, is in the foot
("If a model is out"), so his Start approves a model he can see.

**His ways beside a row** (his answer 8, `waysNotes`): a row still to start carries a note only where it differs from
his ways: a model off his recipe's row for its role ("Your recipe: Fable 5.2 High 1M."), an effort below High
("Below your lowest effort (High)."), a review under his bar ("Your bar: Opus 9."). The row's own value sits in its
column, so the note names only his. The master reads the same notes in `plan_threads`'s answer. Start never waits on
one. His ways are the recipe, the bar and the High floor until the playbook's page lands.

**Only his press** (`src/main/server/hisPress.ts`, on the local socket's proof of slice A1, `localCaller.ts`):

- The three presses are approve rows, so a bare local socket (any process of the machine, a thread's shell among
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

## "Just go" (his answer 10)

His message may carry a go, which skips the Start. The host accepts it only as a control on the send, never from the
message's words and never from a thread: `runPlan.sendGo` is a send and a go in one call, behind `hisPress`.

- **Written only once his message is stored.** The handler first checks the rev he named (`goCheck`: a plan that
  moved is refused `moved:` and nothing is sent), then sends. The go is written when the registry notes his row on
  the master's record (`SessionRegistry.onHisText`). A send that fails before its row leaves no go and no approval.
- **Bound to that one message, for a minute.** The send carries a mark of its own (`SendArgs.goMark`), and only the
  row with that mark is the go: never a later message with the same words. A message that waits in a queue longer
  than a minute, or never arrives, carries no go and lands as a plain message.
- **A plan waits for his Start:** the go is Start all on the rev he saw.
- **Nothing waits:** the go is kept on the plan (`RunPlan.go`). The master's next proposal is approved by it and the
  go is spent. The log says `go:<via>`.
- **Into a running turn:** a go that lands while the master is mid-turn is kept unarmed. That turn's proposal may
  have been written before the master read his words, so it waits for his Start. When the turn ends (`rested`),
  the go is dropped if that turn proposed, else armed for the next turn's proposal.
- **Taken back** by his next message to that master without it, by whatever road it comes (a send, a queued
  message going, a forward, a board order): `onHisText` hears every row the host stamps as his.
- **It lapses** after an hour (`PLAN_GO_MS`): a later proposal waits for his Start, and the log says so.
- A go moves no rev by being kept, armed or taken back. Only what it approves does.

The window's half is One Docket's: his own message to a master that opens with the words "just go" ("just go",
"Just go.", "just go, builds on Opus"; not "don't just go") is sent through `runPlan.sendGo` in place of the plain send
(oneDocket/features/justGo.tsx, a `SessionActions` wrap over One Docket's layout alone), with the rev of the plan his
card shows (`shownPlan`, usePlan.ts). While his words would carry a go, the Send button says "Send and start the
plan" on its face; it is busy until the host answers; a refusal puts his words back in the field with why, and a plan that moved reads again
and sends nothing. A message with Also send to, a new pass, a pause or a compaction keeps its own road. Classic sends as before. A thread that writes "just go", a
steer or a queued message from another thread, and `tc-local` start nothing (`runPlan.server.test.ts` "lets nothing
but his own stamped message carry a go").

**Strict words** (`goWords`, src/shared/runPlan.ts, read by the host and the window alike): a go rides only on a
message whose first words are "just go" as a sentence of their own (the whole message, "just go." or "just go!" before
the next sentence, or "just go, …"; never "just go ahead", "just go over …") and that holds no one else's words: no quoted line (`>`, as the sister's
"Tell the master" draft quotes her), no forwarded block. The host refuses `runPlan.sendGo` on any other text
(`GO_WORDS_REFUSAL`), and nothing is sent. A draft a tool writes into his composer is marked (`noteWrittenDraft`,
lib/composerDrafts.ts; whatever writes a draft calls it), and the send of that composer never carries a go, whatever
it says. A message of his that sat in the queue longer than a minute (`GO_QUEUE_MS`, `goRides`) lands as a plain
message and takes a kept go back.

## The runner

`tick(masterId)` runs on every meta change of a planned batch's thread, every 20 s, on his press and after boot.
It lets go the rounds whose rule is met (`roundsToRelease`). Then it starts the threads `dueItems` names, one at a
time, through `startPlanned` (apptools.ts), as the master, on the pick he approved. That is the same path a master's
own `app_start_thread` takes, so membership, the fence, the recipe, the rules block, the preamble and the relay to
another computer all apply. Past the running cap a thread is made queued, as today. Ticks of one master never overlap.

| `begins` | The round begins when |
|---|---|
| `rest` | every thread of the round before has run and is at rest (`afterState`'s rule) |
| `landed` | as `rest`, and each thread that lands has landed (`owesChecks`; a far thread's `landedSha`) |
| `press` | he presses (`runPlan.release`, or Start this round) |

A round with no thread he approved never begins by its rule. A thread he never approved and that has not begun
holds no round: an addition that waits for his press stalls nothing after it. A far thread's state is its record
in `crossHost.recordOf` (held, or past and so at rest once it is archived; one started again elsewhere is the
thread that goes on with its work, `nowAs`); while its computer is out of reach the last state heard stands (`stale` in its
fact). A thread of this host with no row is deleted, and counts as at rest. A thread started on another computer
with no record here is not known gone, and never frees a wait. `atOnce` bounds the plan's threads live at once.

A thread's meta moves many times a second while it works, so the host asks for one look per master a quarter second
after the first move, and looks asked for while one waits its turn are that one (`tick`).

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
need. Nothing is retried in a loop: the master's fix, a drop, or his next press ends it, and the need with it.

## A master with a plan starts nothing itself

**Off in this build** (`setPlanFirst`, apptools.ts): the master of round seven turns it on once the run plan is proven
on his data. When on, a master that keeps a run plan is refused its own `app_start_thread`, in every form (`planFirstRefusal`,
`PLAN_FIRST_REFUSAL` in apptools.ts): a new thread is an addition, `plan_threads {changes: [{op: "add"}]}`, and waits
for his press. The host's own start passes (`appStartThread(…, {fromPlan: true})`, a flag no tool's schema has). A
master with no run plan starts as before; slice P3 makes the plan every master's.

## Away

Where a plan waits for his Start, Away never presses it and never takes a go: an addition waits for his press while he is away, and what he
approved keeps running by its rounds. A master's away block says so (`AWAY_NIGHT`). The one case that would stall a
night is a model that runs out: the plan's "If a model is out, use …" (`ifLimited`, approved with Start: `planDigest`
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

### The card's read on the master's page

His words, 2026-12-21: "Coming back from a thread showed the skeleton of a new thread plan card but never loaded and
it was never needed". The page drew the card's bones wherever the batch had planned rows, and titles alone make
planned rows too. Now (`MasterView.tsx`, `usePlan.ts`):

- **Bones only on the host's word.** The card's bones, and the line a failed read leaves, stand only where the host
  has said a plan is there: its own need (`PLAN_NEED_ID`), a `run-plan` push for the master, or a plan this window
  read before (`useKnownPlan`, which redraws the page when a push or a read moves it). Planned rows never say it.
- **A started plan that waits on nothing** raises no need. On the first look a window takes at it there are no bones
  and no failed-read line: its folded line arrives when the read answers. Chosen, not missed: the rows cannot tell a
  real plan from titles without a change to the phone's contract, and each mount, reconnect and push asks again.
- **A return paints what was read.** `usePlan` keeps each master's last answer by link (64 masters), a master with
  no plan too. A mount paints it in its first commit with no bones, then always sends one quiet `runPlan.get`: the
  answer replaces the card where it stands, and a read that fails leaves the card as it was.
- **Every read ends.** `runPlan.get` goes with `retry: false` and `RUN_PLAN_GET_TIMEOUT_MS` (10 s); bones it held
  give way to "Couldn't load the run plan" and Try again. A push that lands while a read is out does not start it
  again: one more read goes when it ends, so pushes cannot hold bones up. Try again keeps the failed line, its
  button busy, until the answer replaces it. No read is sent for a page with no master yet.
- **An answer for a master he has left** (a press that lands late) is kept for his return and drawn nowhere: the
  card he is on keeps its own plan and rev.
- `runPlan.*` for the master in focus rides the interactive lane (`lane.ts`), beside `batch.*` and `sister.*`.

## Not yet

- Editing (`runPlan.edit`, P4), warnings (P5), the board's line (P6), the phone (P7).
- The refusal of every master's own start (P3). A master with no run plan may still start threads itself.
- The side door `session.create {masterId}` from a shell is P3's.
- The outlook does not yet chain a round to the round before for its times; it reads `after` alone.
- `end` is stored and shown, not acted on.
- A far start its computer refuses while placing it drops its record here. Its plan thread then reads as running
  with a stale state, and what waits for it waits: the master hears the refusal from the batch and drops the thread.
- `<plan-started>` is read at the master's next turn; it does not wake a master at rest. `<plan-held>` does.
- A recipe changed by the master's own `batch_rules` moves the rev at the host's next look (20 s at most) and
  always before a read or a press; a change through his rules dialog moves it at once.
