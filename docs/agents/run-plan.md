# The run plan

A master's plan of the threads it will start: rounds, each thread's brief, model, review and computer, what it waits
for, and the end steps. The master proposes it with `plan_threads`. He presses Start. Then the host starts each
thread itself, in the plan's order, when its round has begun and what it waits for is met. The plan:
`.temp-code/plans/r7-run-plan.md`. This page covers slice P1, the host's side. The card (P2) and the refusal of a
master's own `app_start_thread` (P3) come later. Until P3 a master may still start threads as before.

## The object

- `src/shared/runPlan.ts`: the shape (`RunPlan`, `PlanRound`, `PlanThread`) and the pure rules. Nothing there reads a
  clock, a database or a socket.
- `src/shared/contract-runplan.ts`: the wire (zod), the tool's shape (`PLAN_THREADS_SHAPE`) and the calls.
- `src/main/server/runPlan/`: `store.ts` (three tables), `runner.ts` (the host's starts), `tool.ts` (`plan_threads`),
  `index.ts` (`RunPlans`, the one service `server/index.ts` makes at boot).

One document per master, kept by the master's own host in `run_plans`, with a rev that goes up on every change.
Briefs sit apart in `run_plan_briefs`: the host's copy, which is what a start sends. A brief file edited later changes
nothing. Every change is a row of `run_plan_changes`: the rev, when, who (`master`, `him`, `host`), through what
(`tool`, `window`, `key:<id>`, `go:<via>`, `runner`, `boot`) and the change in words. The log is kept for good.

**State is read, never stored.** `planStateOf` gives *proposed*, *edited*, *started*, *running* or *done*.
`threadStateOf` gives *proposed*, *changed*, *waiting*, *due*, *starting*, *held*, *queued*, *running*, *rest*,
*landed* or *dropped*. Both read the document's facts and the host's facts about sessions (`PlanFacts`).

**He approves content, not a name.** Start stores, on each thread, the sha256 of `contentOf`: title, kind, the
model as resolved (its own pick, else its role's recipe row), review, computer, needs, waits, round, how the round
begins and which round comes before, and the brief's sha. A thread starts only while its content still hashes to
that. So a change by the master, a recipe change that moves its model, or a change to its round takes the approval
away until he presses again. The master's change also leaves a `changed` mark holding the values he approved.

## The master's side: `plan_threads`

The tool grew: one tool for proposing and revising. A call with titles alone (no brief, no rounds, no changes) is
today's form: the ETA's list of what is coming, as before (`eta/host.ts planThreads`, `isRunPlanCall`). Anything
else is the run plan:

- `threads` (with `rounds`): the whole plan. Threads already in it are matched by id, else by title, and set. New ones
  are added. Ones it leaves out are dropped, unless they have begun.
- `changes`: `add`, `drop`, `set`, `move`, `addRound`, `setRound`, `dropRound`, by the ids the last answer gave.
- A brief is its text or a `briefPath` the host reads once, only as a plain file inside the master's own folder
  with every link resolved (`readBriefFile`). Every thread of a run plan needs one.
- `after` names ids or titles: any number, in the same or an earlier round, on any computer. A name that matches
  nothing is refused at once, never left to wait forever, and so is a loop.
- Each thread is checked at the proposal as its start would check it: `startRefusal` in apptools.ts (the catalog of
  the computer it names, the effort's ladder, the 1M window, a master only here, seeds only here). A proposal that
  would fail at Start fails when proposed.
- `basedOn` is the rev the master last read. If he edited the plan since, the call is refused and the answer lists
  his changes. His presses (Start, a release, a go) are not edits (`PlanWrite.edit`).
- The answer gives the rev, each thread's id, and "It waits for his Start. End your turn."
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
| `runPlan.sendGo {sessionId, text, attachments?}` | approve | `hisPress` |
| push `run-plan {masterId, rev, state, toApprove}` | | every socket |

`scope` is `'all'`, `{round}` or `{items}` (an addition). Start names the rev he saw. A plan that moved since is
refused with words that start `moved:`; the window reads it again and he presses again. Start all approves every
thread not begun and lets the first round begin. A later round begins by its rule, or by `runPlan.release`.

**Only his press** (`src/main/server/hisPress.ts`, the body of `needClearRefusal` under a general name):

- On the local socket, only his window after it said this start's window secret, on a computer with his desktop.
  The isolated copy's owner key passes too (slice A1's `ownerKey`, read loosely until it lands).
- A paired key passes only if it is a client's, holds `approve` and is not pending. MCP facade keys never pass.
- A peer link never passes, and nor does a socket that names a thread (`tc-local` from a thread's shell).
- A thread's tools run in process as the thread and never reach these calls.

What it does not close: on the box a thread runs as the same Unix user as the app and can write the database itself.
The press is a wall on the socket and a rule on the disk (the model plan's slice A3).

## "Just go" (his answer 10)

His message may carry a go, which skips the Start. The host accepts it only as a control on the send, never from the
message's words and never from a thread: `runPlan.sendGo` is a send and a go in one call, behind `hisPress`, and the
message is stamped his (`userTextByOf`).

- If a plan waits for his Start, the go is Start all on the plan as it stands. The window passes the `rev` he saw;
  a plan that moved since is refused `moved:` and the message is not sent.
- If nothing waits, the go is kept on the plan (`RunPlan.go`). The master's next proposal is approved by it and the
  go is spent. The log says `go:<via>`.
- His next message without the go (`session.send` that passes `hisPress`) takes a kept go back (`heardHim`).
- A kept go lapses after an hour (`PLAN_GO_MS`): a later proposal waits for his Start, and the log says so.

The window's half is the composer's control. It is not built yet: the card's build or a later slice adds it.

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

A round with no thread he approved never begins by its rule. A far thread's state is its record in
`crossHost.children(masterId)`; while its computer is out of reach the last state heard stands (`stale` in its
fact). A run with no row here and no record there is gone, and counts as at rest: the batch holds it no more.
`atOnce` bounds the plan's threads live at once.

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

`runner.test.ts` proves each case. A refusal at start puts `held` on the thread and tells the master. Nothing is
retried in a loop; his next press, or the master's fix, clears it.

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

## Not yet

- The card (P2), editing (`runPlan.edit`, P4), warnings (P5), the board's line (P6), the phone (P7).
- The refusal of a master's own start (P3). Until then a master may start threads itself, and those are not tied to
  plan items.
- The outlook does not yet chain a round to the round before for its times; it reads `after` alone.
- `ifLimited` and `end` are stored and shown, not acted on.
- A far start its computer refuses while placing it drops its record, so its plan thread reads as at rest, not held.
- `<plan-started>` is read at the master's next turn; it does not wake a master at rest.
