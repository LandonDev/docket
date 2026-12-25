# Review before merge: an optional second model between the gate and the merge

- [Project threads](workspace-links.md#project-threads) use the owning
  project’s review setting. With review on, the reviewer checks the diff
  and commit messages for job material.
  Reviewers get no Work tools or job key. A timeout holds the merge.
  A pass applies only to the same head, base and target on that branch.
  Even Merge anyway refuses a new project head. After a thread calls
  [repo_open](workspace-links.md#a-job-opens-a-repo), `merge_branch {repo}`
  uses that checkout’s project for review and its private branch for the head.
  If projects share a branch, naming one selects its review setting. A thread
  can pick a project with review off even if another on that branch requires
  review. To require review on that branch, turn it on for each project.
  The landing gate runs even with review off. The host asks the workspace
  home again under the lock, before the target moves and before the push. The reviewer reads a separate
  checkout of that head and keeps the Work fence.
  If the target moved, rebase and call `merge_branch` again.
- Review defaults to off. Settings → Reviews holds the global set; a project's
  settings sheet (its Reviews section) overrides it whole, with "Use global
  setting" to go back. Keys: `review` and `review:project:<id>` in the
  settings table (`src/shared/review.ts` ReviewSettingsSchema: beforeMerge,
  provider + model (default codex gpt-6.1-sol at high; the picker shows only
  models the orchestration rules approve and this machine can run), blockOn
  `confirmed` | `any`, maxMinutes 15). RPCs `review.get` (override, global,
  effective + source), `review.set`, `review.override` (approve).
- The box holds the global Reviews set when both hosts support it.
  On first sync the box's set wins if it has one. If the box has no set,
  it takes this computer's set. Local threads then use that set unless
  the project overrides it. A project's override still follows its own
  project home. Global `review.get` includes `home: { name, online }`
  when another host holds the set. Global `review.set` refuses while that
  host is offline. With an older box that lacks `rulesSync.review`, reads
  and writes use the local set and the reply omits `home`.
- The hook is the `merge_branch` app tool (`src/main/server/mergeReview.ts`,
  the git side in `mergeBranch.ts`), on every thread, claude in-process and
  codex over the bridge: it fast-forwards the project branch to the named
  branch in the project checkout (default: the branch the thread's directory
  is on; a thread working in its own worktree passes `branch`) and pushes
  when the repo has an origin. With the set on, it first starts a reviewer
  child (agentType reviewer, parentId = the thread, titled `Review: <branch>
  → <target>`, run in a checkout of the head made for the review: "What is
  judged is the commit that lands" below) with the diff against
  the merge-base, the commits, the files and the thread's first message, and
  waits for ONE `report_findings` call (the ReportFindings shape: file, line,
  summary, failure_scenario, verdict) or the time limit. Why a tool and not
  an intercepted `git merge`: the harnesses own the model's shell, a git shim
  would miss `git -C`, aliases, scripts and hand-typed pushes, and a held
  merge has to be READ by the model as the next thing in its turn. The
  implementation preamble and the turn pass tell a reviewed project's
  threads to merge only through the tool. `TEMP_CODE_REVIEW_STUB_FILE` makes
  the reviewer report that file's findings (the proof).
- Outcomes land as `notice` rows (kind `review`, payload ReviewNotice) that
  the transcript renders as ReviewCard.tsx: pass → merged, "Reviewed by
  GPT-6.1 Sol: no blocking findings (2 minor)"; blocking findings → the
  merge is held, the card lists file:line, summary and failure scenario with
  a chip to the reviewer thread and "Merge anyway" (`review.override`, which
  merges the branch as it stands now and rows "Merged anyway"; the
  transcript folds that row into the hold it settles, one line ending
  "merged anyway" whose caret opens the blocking and the minor findings,
  and draws it alone, with the same caret, only when the hold is not in
  the loaded rows. A press whose merge went in here and whose push failed
  rows it as well, `unpushed: true` on the notice, before the refusal
  goes back: the hold settles to "Merged but not pushed" under the failed
  mark, so the card never says "merge held" over a target that moved), and the tool
  answers "HELD … Address these before merging, then call merge_branch
  again"; timeout → the reviewer is interrupted and the merge proceeds with a
  row saying so; a review that gives no report → a second reviewer is
  tried, and a second failure holds the merge ("A review that failed to
  run holds the merge" below). A head that passed is not reviewed twice (a failed push retries
  without a new reviewer). Runs persist as `review:run:<id>` so Merge anyway
  survives a restart. A reviewer's settle never wakes the implementation
  thread (orchestration.ts `suppressSettleReports`): the verdict already came
  back through the tool. Reviewers are ordinary children: in the subagent
  list, archived with the thread, in the Inbox only when their own run
  errored. Proof: `bun run script:e2e-merge-review` (headless instance, a
  scratch repo with a bare origin, two real haiku threads, the stub file
  for one blocking finding then none; build first).
  The gate before the fast-forward (typecheck for a batch child, with the
  repo's guards beside it, "Guards at every landing" below; the
  commit tier for a thread outside a batch, both on the host's `GateQueue`)
  is "Master threads" below: the review decides whether the branch may
  merge, the gate whether the tree is green, and a head that passed review
  is not reviewed again when its gate held it.

## A landing never holds a turn against a message

One `merge_branch` call used to hold the turn through the review (up to 15
minutes), the host's gate queue, the gate, the rebase and the push. A
message into the thread waited for all of it: 29 of a master's relays to
its children sat behind it, 3.5 minutes at the median and 127 at the worst
(.temp-code/reports/0ZpYEARoPO6d.md §2.2). Since 2026-12-06 the landing and
the call are two things (`Flight` in mergeReview.ts):

- **One landing per thread.** The first call begins it (`begin`) and waits
  on it (`attend`). With nothing else to do the call waits and answers the
  outcome in the same words as before: no landing costs two turns unless a
  message came.
- **A steer frees the call.** The call races `registry.nextSteer`, as
  `wait_for_agent` does. On a steer it answers at once: "NOT LANDED YET. The
  landing of feature into master is still running: in the gate queue behind
  2 (land other, gate Batch), 1m 10s so far", the message, and what to do
  (`letGo`). The stages are review (model, time used, limit), the gate
  queue (how many ahead and who), the gate step, the batch's word, and merging
  (`where`). A
  message queued for the turn's end does not free it: he chose to wait.
- **agy's limit frees the call.** agy ends any tool call at 3 minutes, so on
  an Antigravity thread the call lets go at 100 s (`heldLong`; callHold.ts,
  app-bridge.md "agy's limit on a call"). On every other harness it waits on.
- **The landing goes on, and reports.** With no call left on it, the
  outcome goes to the thread through `deliverAgentReport` as a
  `<merge-report>` that opens with LANDED or NOT LANDED and then carries
  the same text the call would have answered: the sha, or HELD with the
  findings, or the gate's tail. It wakes an idle thread and waits for a
  busy one's turn to end. The report is `quiet`: it lands no `agent-report`
  row, since the landing's own gate and review rows are the record.
- **A second call joins.** `merge_branch` while a landing is in flight
  starts nothing: it waits on the same landing (and gives way to a steer
  the same way), and its answer says so. A call for another branch is
  refused until the report comes; one that names a branch while the
  landing has yet to read its own waits for that under the same watch, and
  is never turned into a landing of its own (its turn may be over by
  then). The gate queue's line for the repo stays the one lock across threads.
- **Stop is whole.** The turn that waits in `merge_branch` ending cancels
  the landing before its merge (a landing in line has no call on it: "Landings that do not wait in line" below): the reviewer is interrupted, a landing in
  the queue leaves the line at once (`GateQueue.run`'s signal, `LeftQueue`:
  those behind move up and the board stops reading it as waiting), a gate step in flight is stopped and lands no row, and a batch
  asked whether to hold is not followed by a merge. The gate step runs in a
  process group of its own and the stop goes to the group (SIGTERM, SIGKILL
  five seconds later; `GateRunOptions.signal`, gateRun.ts), so the
  compilers a typecheck started end with it. A passed review stands for the
  next call. Once the merge has begun (`stage.at === 'merge'`, set with no
  await after the last check) the landing runs to its end. Either way the
  thread hears at its next turn by `whisper`, never by a turn of the app's
  making: "CANCELLED before the merge … Nothing was merged into master", or
  LANDED with the sha. "The turn ending" is the call's abort signal
  (Claude, in process) or the thread's row leaving running, starting and
  waiting (`onTurnOver`: Stop, Pause or a lost harness on any harness, since
  a bridge call carries no signal); the cancel is set in the same breath,
  with no await, so a landing about to merge reads it first. The line
  waits only for the stopped turn itself to be over (`turnEnd`, fixed at the
  Stop, ten seconds at most): a turn he begins before a slow push ends
  reads the outcome as it runs. One of two calls ending stops nothing while
  the other waits. A landing that no call
  waits on is not the stopped turn's: his Stop does not reach it (it is no
  child of the thread), and it finishes and reports.
- **The thread can cancel it.** A steer frees the call and the landing
  goes on, so "don't land that" needs a way for the thread to obey:
  `merge_branch { cancel: true }` (`cancelLanding`) stops the thread's
  landing the way a Stop does, waits for it to stop, and answers
  "CANCELLED before the merge: merge_branch was called with cancel …";
  with no report, row or line after it, since the call answered. Once the
  merge has begun it answers that it cannot be cancelled, and the
  landing's report says how it ended; with no landing running there is
  nothing to cancel (a branch HELD for the batch's end is the batch's).
  `letGo`'s words name the call. The field was paid for by trimming the
  tool's description, so the Codex and Muse tool list did not grow.
- **Stop while another host's batch is asked.** A thread of another
  host's batch pushes its branch, then asks the master's host whether to
  hold (remote/crossHostThreads.ts `landingHold`), and the landing's
  cancel goes with it. Stopped during the push, that host is not asked.
  The master's host says what it knows on every call it makes there
  (`CrossHostCaller.protocol`, CROSS_HOST_OWNER_PROTOCOL), and the source
  keeps it per host; a call that names none (a Work read or call) leaves
  what was heard as it is. To one that knows it, a landing is a `hold` that names
  the landing's own id (`holdId`), which that host keeps provisional (its
  end merges nothing of it, and the thread is not done there) until a
  `confirm` of the same id, sent before the thread reads HELD. Both phases
  are ones an older host refuses before it stores anything. Stopped while
  it was asked, the source sends a withdraw of that id and the landing is
  cancelled. A lost answer is asked again once; two lost answers refuse
  the landing, and nothing is held. What the landing owes is on disk
  (`crossHost.owedLandings`) before the owner is asked: a withdrawal of
  that id, which becomes the confirm once the hold is taken, cleared only
  when the owner answers. A host that exits mid-handshake (before the
  ask's answer, or with the confirm in flight) sends it at its next start;
  one still up sends it at the retry. A confirm the owner answers "not
  held" is no HELD: the landing is refused and nothing merged. A master's host that says nothing
  (older) gets the `ask` it knows and never a confirm, so no confirm sent
  late can read there as a fresh ask over a newer hold; its own answer to
  a Stop is what the thread is told (it may keep the hold).
- **A stopped reviewer is no failed review.** The thread's Stop and Pause
  reach its children, the reviewer among them. A reviewer that ended
  without reporting because a person stopped or paused it
  (`lastTurnStopped`, its row paused, or archived out of the queue, seen
  at once on its meta and never left to the time limit) cancels the landing, with or
  without a call on it, and the thread hears by `whisper`. Before, that
  read as "the review failed to run" and merged without it. A reviewer
  that ends on its own without reporting is a review that failed to run
  (below). A stopped reviewer is the one case where a landing no call
  waits on is cancelled: his Stop on the thread took its reviewer.
- **Only the head that was checked lands.** A freed thread can commit
  while its landing runs. Under the lock the landing reads the branch's
  head before the rebase and again before the merge (`movedSince`); a head
  that moved, or cannot be read, is refused with "call merge_branch again
  to land the new head". The rebase is made from the checked head in the
  app's own checkout and the branch is moved to its result only if it is
  still at that head (`rebaseOnto`; Merge anyway is not held to it: it
  takes the branch as it stands); and the fast-forward names the checked
  commit, not the branch (`fastForwardMerge`'s `at`). What the thread does
  to the files of its worktree meanwhile (an edit, a file it has not
  added, another branch checked out) changes nothing: the gate and the
  reviewer read their own checkouts. A branch that IS the target and a
  branch a batch holds for its end are held to the commit too. All of it
  is the next section.
- **A batch waits for it.** A child whose turn ended while its landing
  still runs reads idle. The batch asks `MergeReviews.landing(id)`
  (`BatchesDeps.landing`, batch.ts `done`): such a child is not done, so
  the batch's end does not run without its branch, and the landing's end
  has the batch look again (`onFlightEnd`). His Merge anyway press counts
  the same from the press to its end, though it has no flight. A child on another host is
  asked through its host's read: `thread.list` says `landing` while that
  host's `MergeReviews.landing(id)` is set (crossHostThreads.ts `stateOf`,
  a read only), and the batch counts it not done; the read also names its
  last landing, kept as it lands (`keepLanded`), so a `landed` report lost
  on the way is counted from the read, once.
- **The app closing.** `MergeReviews.dispose()` and the batch engine's
  `dispose()` are the first things index.ts's close does, together, before
  any wait and before the registry closes.
  Every landing that has not begun to merge is cancelled ("the app is
  shutting down"): it leaves the gate queue, its step is stopped and lands
  no row, its reviewer is left to the registry's own stop. A landing
  already merging finishes in git, and its report owed
  (`landing:promised:`) is written then, while the store is open. From
  there nothing of a landing is written or told (no row, report, line,
  `onLanded`, run record), a new `merge_branch` or Merge anyway is
  refused (one already waiting in the gate queue leaves it, and one whose
  turn began reads the close again at each step and in the instant before
  the target moves), and the boot report timer is cleared; the next boot tells each
  thread whose landing was cut off to read git (`reportLost`). A held
  landing at the batch's end stops at its next step on either close
  (`landHeld`) with a `ShuttingDown` refusal, which the end reads as its own
  close, never a failed merge: its land step stays running, nothing is
  told, and the next boot runs the end again. `fastForwardFromOrigin` and
  `fetchFastForward` take the engine's signal and read it after the fetch,
  in the instant before the target's ref moves, and again right before the
  push to origin (the one check a close gets when the target already held
  the commit; a move already made stays, and the next pass pushes it);
  batch.ts passes it to both, and Merge anyway's close and a held landing's
  own (plain and rebased, `landHeld`) are read the same way. Merge anyway
  refused at the push, after the move, says the target here holds the
  branch, not pushed, rather than that nothing was merged. The batch's
  check that its master is still there (`landHeld`'s `live`) is read where
  the rebase and the gate start, and a merge's at its first write (the move,
  or the push when the target already holds the commit: mergeBranch.ts
  `atFirstWrite`); a merge that started moves, pushes and reports together.
- **No deadline on the bridge.** A Codex or Muse thread's `merge_branch`
  had the bridge's two-minute client deadline, shorter than a review; the
  call now waits as `wait_for_agent` does (`clientTimeoutMs`).
- **A restart keeps the line.** A run that waits behind another in its repo's line has its place kept in
  settings, by its name (a landing's thread, a batch step's key): `gate:waiting:<id>` = its line and when it
  joined (gateQueue.ts `keepIn`; a run that starts at once writes nothing). A landing waiting in line or
  running its gate, where nothing is merged yet, also keeps `landing:rearm:<thread>` (its id, branch, push
  and stage). When the host closes, the line is frozen first (`freeze`), so the landings that leave it then
  leave their records as they were. From the boot's first read until a flight takes it over or the record
  is dropped, such a landing is the thread's landing (`landing()`): a batch here, its owner's read of this
  host and the at-rest archive all see it landing, so no end runs past it and no archive drops it. At boot,
  once the resume is done (index.ts), `rearm` runs each such
  landing again with no call on it: it reads the branch, skips a review its head already passed, takes its
  old place (ahead of every run that joined since; a kept turn's follower still goes first), and reports
  to its thread as a let-go landing does; the record is the new landing's at once, so a second restart
  runs it again too. Until the boot has brought back what it brings back, plus a minute for setup
  (`settle`), a line with an older place not yet claimed starts nothing that joined after it; then the
  places left are forgotten (at the latest 10 minutes after boot). A thread archived or gone drops its
  landing, and one already landing again keeps its own; either way what was owed is answered at once
  (`answerLost`). A thread's `cancel` before the boot runs its landing again stops it there
  (`cancelRearm`). A landing that cancel or the boot drops gives its place up at once (`forgetPlace`), so
  nothing in its repo's line waits for `settle` behind it; one the thread's new landing took over keeps it,
  and gives it up when that landing ends before it rejoins its line (refused at its start, held, nothing
  to merge).
  A batch step the boot runs again takes its place by its key; one the boot fails as
  lost gives its place up at once (`forgetPlace`, batch.ts `resumeAfterBoot`), so the runs behind it do
  not wait for `settle`. A landing that had begun its merge
  is not run again: the paragraph below tells its thread.
- **A restart owes the report.** A call that let go writes
  `landing:promised:<thread>` in settings (`Owed`: the landing's id and
  names). At boot, five seconds in, each key left is answered
  (`reportLost`): its landing was cut off mid-flight, and its report says
  the app does not know how far the landing got (merged, pushed or
  neither) and to read the project branch and origin before calling again.
  A landing begun since has written the key anew (another id) and answers
  for itself, as does one `rearm` runs again (its thread's `landing:rearm` was there at boot). A landing that ended writes its report into the key first,
  then gives it to the registry, which keeps a parked report on disk until
  the send that carries it is out (sessions.ts `saveParked`, since
  2026-12-07), and the key goes only once the registry says it has the
  report (`deliverAgentReport` answers false when it has closed and kept
  nothing). A boot that finds a report in the key gives that report, not
  the vaguer one. Every landing report is a settle of the landing's own id
  (`landingReport`: `landing:<id>`), and the registry keeps one settle an
  id parked, so a restart between the two writes gives the thread one
  report, not two. A Stop's line is on record the same way until it is
  placed: into a turn that runs (`whisper`), or, with none running, as a
  held report the registry keeps on disk and the next turn reads, which
  wakes nothing.

Tests: mergeReview.test.ts ("a landing gives way to a message", "Stop
under a landing", "the thread cancels its own landing", "what a freed thread cannot slip past its landing", "a
promised report across a restart", "what the review of the change
added"), gateRun.test.ts (the signal and the group), gateQueue.test.ts (leaving
the line), mergeBranch.test.ts
(the commit named, the rebase's start), batch.test.ts (the child whose
landing still runs), app-bridge.test.ts (the deadline),
sessions-queue-order.test.ts (the quiet report). Proof: `bun run
script:e2e-merge-steer` runs the real registry and tool in process on a
scratch repo with real threads: a steer answered in under a second
while the landing waits in the queue, then the push and the report; and
Stop, after which nothing merges and the model is told at its next turn.
Its third and fourth cases are the next section's.

Not built: the transcript's row for a landing that was cancelled or
refused with no call on it (the event it draws from is there: a `notice`
of kind `landing`, below); and `batch_gate`, which is the batch's
(docs/agents/master-threads.md).

## Landings that do not wait in line

His words (2026-12-19): "I don't like the queue or holding things up, again feels so inefficient." Measured before
this: 63 of 131 sampled landings queued a median 10.5 minutes, almost always behind one other; a landing refused on
a rebase conflict had waited a median 21 minutes for nothing; the thread sat in the call the whole time
(.temp-code/reports/workflow-batch-flow.md §1–2). Three changes, none to what a landing checks.

- **Conflicts are found at the call.** Once the bundle is read, and before any review or wait, the rebase the
  landing would make is tried (`conflictsNow` in mergeReview.ts, `tryRebase` in mergeBranch.ts): the commit the call
  read, onto the target as it stands, in a checkout of the app's own beside the gate's (`<trees>/try`, made and
  pointed under `oneAtATime`; the gate's own is the line holder's alone). No branch moves and the thread's worktree
  is not touched. A conflict answers at once, "refused: rebasing … hit conflicts in <files> … found at the call,
  before any review or wait in line" (`MergeRefusal.conflicts`), and so does a rebase that is not the merge a review
  would read (`flattened`). A trial that cannot run (no checkout, git failing) is no verdict: the landing goes on and
  the rebase under the lock decides, as before. A project thread's landing, which never rebases, hears "The target
  moved" at the call instead of after its review. The trial takes its turn with the repo's other checkout jobs
  (`oneAtATime`): behind a stack's rebases or its checkout being pointed, a call can wait a few seconds before it
  answers or lets go. The `try` checkout is kept, as the gate's is: one more tree per repo on disk (about 120 MB here),
  and no `worktree add` at each call. `rebaseOnto` is now `rebaseIn` (the rebase alone) and
  `bringAlong` (the branch and its worktree moved to the result), unchanged in what they do.
- **A landing in line frees its call.** When the landing's stage turns to the queue with a run ahead of it
  (`waitsInLine`), every call on it lets go at once with "NOT LANDED YET. The landing of <branch> into <target> waits
  its turn: in the gate queue behind N (…)", that the thread is free, and that a `<merge-report>` will say how it
  ended (`inLine`). The landing goes on with no call on it, exactly as one a steer freed: its report is owed across a
  restart (`landing:promised:`), it wakes an idle thread and waits for a busy one's turn. A second call while it
  waits answers where it stands then and starts nothing; one for another branch is refused. A landing that starts
  at once (nobody ahead) is waited on as before: no landing costs two turns for nothing. Since no call waits on a
  landing in line, his Stop of the thread's turn is not the landing's (the rule a freed landing already had); the
  thread stops it with `cancel: true`, and the line moves at once.
- **Landings that wait share one check** (`landStack`, gateQueue.ts `take`). When a landing's turn comes, it takes
  the landings waiting right behind it in its repo's line, up to `STACK_MAX` (8) in all, in line order, and they
  share one check:
  - Each landing's own first reads, as its own turn would make them (`firstReads`: a marked thread's access and link,
    the branch still at the commit the call read, none of his commits to push).
  - Each is rebased onto the one before it, the first onto the target, in the gate's checkout (`tryRebase` with
    `onto`), each held to the same rule as a lone rebase: its tree is the one a plain merge of its checked commit
    gives. One that conflicts with the target is refused now with the files; one that conflicts only with a landing
    ahead of it goes back to its place in line, where its own turn decides once those have landed.
  - The step runs once, on the top commit. Green: each landing's last reads (`lastReads`: its branch still at its
    commit; a marked thread's paths read on its own change against the member below it, and its access), then one
    fast-forward of the target to the top commit, which holds each landing's own commit, and one push. The target
    never rests on a commit the step did not run on. Master's history does pass through each member's own commit,
    though, and a member below may be broken where a member above fixed it (the step judged the top only), so a `git
    bisect` can stop on such a commit. Each landing answers its own commit, rows its own green gate
    row and review row, and tells the batch (`onLanded`) as a lone one does. Only then is each branch brought along
    to its commit (`bringAlong`); one that cannot be (work not committed in its way, a commit made meanwhile) has
    landed all the same, and its answer says to rebase there.
  - The merge refused with nothing merged (the target moved under the stack: a push of his, Merge anyway): no one is
    refused for it and no row is written. Each goes back in line, the one whose turn it was goes on by itself, and
    each is rebased again at its turn. Refused with the target where the stack left it (the project checkout dirty, or
    on another branch), each member's answer is that refusal at once: going back in line would only pay a check each
    for the same refusal. A merge that went in here and could not be pushed, or that cannot be read
    back, is each member's answer, with its green row.
  - Red, cut short, or a member falling out after the check (moved, cancelled, his access lowered): nothing merges
    and no branch has moved. A red check is no landing's verdict and lands no row. Each landing goes back to its
    place and, after a red check, lands by itself from there (`Flight.alone`), so the bad branch alone is held, by
    its own check and its own row; the answer of each says the shared check failed first. A red guard is run once
    more on the target, as at a lone landing (`guardsOnTarget`, on the stack's base): when the guards are the only
    red and they are red on the target too, the fault is no member's, so each is held at once with the target's
    words and a row of its own, and none is checked again for it.
  - What rides: only plain waiting landings with the same step, repo, target and push. Never a batch's gate or
    release (the stack ends at the first run that cannot ride, so nothing passes one), a project thread's landing
    (its review is bound to one head and base), a branch that is the target, or a landing its batch may hold for
    its end or that pushes for another host's batch (`mayHold`: batch.ts `wouldHold` and `pushesFirst`; a hold
    names one checked commit on the target alone). A batch that lands all at once still holds.
  - The queue's side: `GateQueue.take(line, by, owners)` moves waiting runs into the running one's turn as `Rider`s.
    A rider waits no more and runs nothing; the taker ends it with its answer (`done`) or puts it `back` in the place
    its join time gives it. A turn that ends with a rider still taken puts it back, so no run is lost. A rider's place
    across a restart stays written until it is done, and its landing keeps `landing:rearm:` at its `gate` stage: a
    host that stops mid-stack has merged nothing, and the boot runs each again in its place (`rearm`). A stack that
    throws after it took its riders puts each back with its line saying it waits again (`land`'s catch).
  - What the expected times read: a rider's run ends with the stack (`onRun` for each, its length the shared check's
    from the moment it was taken), so each rider teaches a check's length honestly; and a row of landings waiting one
    after another costs one check of their kind ahead of a thread, `STACK_MAX` at a time (eta/host.ts
    `gateAheadMs`; a landing that will not ride, a project thread's or one its batch holds, is counted the same, so a
    row may run longer than the time says). A call that let go teaches no land phase (track.ts `Run.letGo`,
    replay.ts `learn`): the worked clock stops while the thread waits, so the run's land phase would read seconds.

Times, from `bun run script:e2e-landing-queue` (in process, isolated data and Aliax folders, real git, the real tool
and queue, a 15 s check standing in for the typecheck), on master's code before this and on this:

| Case | Before: checks, last landing | After: checks, last landing | Each call answered |
|---|---|---|---|
| Five clean branches | 5, 79 s | 1, 16 s | 16–79 s before, under 0.2 s after |
| A conflict in the middle (with master) | 2, 32 s; the conflict said at 16 s | 1, 16 s; the conflict said at the call | |
| A failing check in the middle | 3, 48 s | 4, 64 s | |

The same run with the repo's real `guards` step beside the stand-in (the checks branch, e02b459e3, is "before"):
five clean branches 5 typecheck-and-guards runs and 80 s before, 1 and 16 s after; a conflict 2 runs and 32 s before
(said at 16 s), 1 and 16 s after (said at the call); a red check or a red guard in the middle 3 runs and 48 s before,
4 and 64 s after.

The last row is the price of a red stack: one check more than landing each alone. About 3% of landings were held on
typecheck (65 of 2,069), so a shared check pays for it many times over. No bisecting is built.

Tests: mergeReview.test.ts ("conflicts are found at the call, before any wait", "landings that wait share one
check": two, three and five; a conflict in the middle; a failing check in the middle; a restart mid-stack; a marked
thread in the stack; a cancel during the shared check; a batch that lands all at once), gateQueue.test.ts ("the
line's holder takes the landings behind it into its turn"), mergeBranch.test.ts ("the rebase tried at the call"),
batch.test.ts (`wouldHold`).

## What is judged is the commit that lands

Before a landing let go of its call, the thread sat inside `merge_branch`
and its worktree stood still under the gate. A thread a steer frees can
edit there while the gate runs, so a gate run in that folder could pass or
fail on files that are not in the commit. Since 2026-12-06 the gate, the
reviewer and the rebase each work in a checkout of the app's own, on a
commit named by its sha.

What this guards against is a thread doing its ordinary work at any
moment while its landing runs: editing, adding files, committing,
changing branch. It does not guard against a thread that sets out to
forge a pass. Every thread runs as the same user as the app and can write
the app's checkouts, the repo's hooks and the project branch itself; only
a sandbox or a second user would stop that, and neither is built.

- **The gate's own checkout.** The gate step runs in a checkout the app
  keeps for itself, one per repo per host
  (`~/.temp-code/gates/<instance>/<repo>-<hash>/gate`, a detached git
  worktree). Under the landing lock, after the rebase, `treeAt`
  (mergeBranch.ts) points it at `run.head` (`git checkout --detach
  --force`), takes its own links out, removes every file the commit does
  not track, ignored ones too (`git clean -ffdx`: what an earlier
  landing's run left is not this one's to read), links the dependencies
  again (below), and reads it back
  (`treeOff`: HEAD at the commit, `git status` empty, no index entry marked
  skip-worktree or assume-unchanged, which would hide a changed file from
  that reading and survive the checkout). No hook of the repo's runs in
  these steps (`core.hooksPath` is pointed at nothing). A checkout that
  will not come round is made again from nothing, once. After the step the
  checkout is read once more (`treeMoved`: its commit, its tracked files,
  the index flags), before its row is written: a run on anything else is
  no pass and lands no gate row, and the refusal says why. No such checkout,
  no gate: the landing is refused and nothing merges. A red step's answer
  says it ran on the commit in a clean checkout, so a model that left a
  file out of its commit knows why its own run passed.
- **Dependencies are the one thing taken from the branch's tree.** The
  checkout's `node_modules` is a link to the one in the tree the branch
  is checked out in, and so is a package's own where the commit has that
  package (a `package.json` beside it; `linkModules`). No other folder of
  that name is linked, and the clean takes any a run left. So the step
  resolves what was installed for the branch, not
  what the commit's lockfile names: a package added and imported without
  its `package.json` change committed still passes. Installing from the
  lockfile in the checkout would close that; it is not built (minutes per
  landing under the lock, a private dependency's sign-in, Electron's
  download).
- **Why not prove the worktree clean.** Reading the worktree before and
  after the gate misses an edit made and undone between the two reads; it
  cancels the landing whenever a steered thread edits, which is what the
  steer asked of it; and it still passes a file that was never added. A
  checkout of the commit has none of the three.
- **Why one kept checkout and not a fresh one each time, and what it
  costs.** Typecheck is incremental per checkout (scripts/typecheck.ts
  keeps its build info in the checkout's git dir, which the clean does not
  touch). The kept checkout was last typechecked at the commit that landed
  before, so a landing rechecks what its own branch changed; a fresh one
  would check everything every time. Before, the step ran in the thread's
  worktree, warm from the thread's own run, and rechecked what the target
  had gained since. Either is seconds for a small change and minutes for
  one that touches a type everything imports: on the box under load, a
  whole check of this repo took 8 minutes and so did a recheck after
  `shared/events.ts` changed. A repo's first landing on a host, or one
  whose kept checkout was made again, starts from the seed of the nearest
  commit behind it when there is one (docs/agents/releases.md); a seed
  warms and decides nothing, since tsc checks again every file whose text
  differs from the seed's and every file that reads one. With no seed it
  pays the whole check once. A green check in the kept checkout leaves the
  seed of its commit for new worktrees. A restart or a deploy
  of the host costs a landing nothing: the checkout and its build info
  are on disk, and over 34 box restarts the first landing after each
  gated in a median 68 s against 116 s for later ones
  (.temp-code/reports/eta/hardware-and-load.md, finding 6). It costs one
  tree on disk per repo (about 120 MB here). The gate queue's line for that repo is its only lock: no landing
  points it outside its turn.
- **A line per repo.** The gate queue (gateQueue.ts) keeps one line per repo, named by the repo's git dir
  (`lineOf`: the dir `git rev-parse --git-common-dir` names, read from git's own files so a git that timed
  out once cannot put one repo in two lines; its real path, so every worktree and checkout of one repo
  share a line and two repos never do). Every run that moves a repo's branch takes that repo's line: a
  landing, a batch's held merge (the hold's own checkout's repo; a far host's landing and the origin sync,
  the project's), the batch's gate and release, and its shell steps (the repo of the step's own working
  directory, each-landing ones too, else the project's). The app's checkout folder of a repo is
  keyed by its git dir too (`treesDirOf`), so two bare git dirs in one folder are two folders. Inside a repo the order is strict, since the commit judged must be
  the commit that lands; across repos nothing waits (a Docket landing once waited 40 minutes behind Sky's
  builds and a lifeos landing; he ended waits that spare the box on Nov 26 and Dec 8). A batch's kept
  turn for its release holds its own repo's line. Whatever a waiter is told (its place, who is ahead, the
  board's "Waiting to merge, 2 ahead", the expected times) counts its own repo's line. Per repo already, and unchanged: the release train's
  `.git/auto-release.lock`, the gate's `<git-dir>/temp-code-gate`, the app's checkout trees
  (`oneAtATime`); per run: gateRun's notes folder (`mkdtemp`). Host-wide on purpose: the box's deploy
  trigger (one deploy of the box at a time; only Docket's batches deploy it) and `.temp-code/bin/heavy`,
  which the app's runs never go through.
- **The rebase.** A target that moved is rebased onto under the lock
  (`rebaseOnto`). The rebase runs in the gate's checkout, detached at the
  checked head, with no hook, and its result is the commit the landing
  takes: the branch is never read back by name, where a commit made in
  that instant would ride in. The review was of a change to merge into the
  target, and a rebase that applies cleanly can still make another: a
  merge commit is flattened and what it resolved by hand is gone. So the
  rebased commit's tree must be the tree a plain merge of the checked head
  into the target gives (`git merge-tree --write-tree`, compared as trees,
  which no diff setting can blur); one that is not is refused, and the
  thread rebases by hand and lands that head, which is checked afresh. A
  second review under the lock is not built: a review runs up to 15
  minutes and every landing on the host would wait behind it. Then the
  thread's worktree is read again (still on the branch, still at the
  checked head) and brought along the way a checkout would (`git read-tree
  -m -u`): work it has not committed stays, and where that work is in the
  way of the target's new commits the landing is refused with the file
  named and nothing moved. Last, the branch is moved by compare-and-swap
  (`git update-ref <new> <old>`), so a branch that is no longer at the
  checked head is refused and left as its thread put it, its files put
  back. A worktree that has left for another branch by then is not
  touched again (a put-back there could take out what that branch itself
  tracks): the landing is refused, and the refusal says the target's new
  commits may be left staged there. Files before branch: in the instant between the two the worktree
  holds the target's new commits as changes on the old head, and a commit
  made right then carries them and takes nothing back out. A conflict
  names the files and touches neither the branch nor its worktree. Before
  this the rebase ran in the thread's worktree and refused any uncommitted
  change there.
- **The reviewer's own checkout.** `review-<runId>` beside the gate's, made
  at the head when the review starts and dropped when the landing ends
  (`Flight.reviewTree`). Reviews run side by side, so each has its own.
  Before this a project's reviewer ran in the project's shared checkout on
  the target, where the change was not: sessions.ts gives a project's
  thread the project's folder whatever folder its create names. The host
  now names the folder itself (`create`'s second argument, `cwd`); no
  client's or tool's create reaches that. The reviewer thread's folder is
  gone after the landing: its transcript stays, and a new message to it is
  refused with "this thread's folder no longer exists". If the checkout
  cannot be made the review failed to run, as for any reviewer that cannot
  start (below).
- **One job at a time per repo.** The app's checkouts of one repo are made,
  pointed, rebased in and dropped in turn (`oneAtATime`): two `git
  worktree add` on one repo race for its locks. A checkout's links are
  removed by the app's own hand before the checkout is (`unlinkModules`),
  so no recursive delete is asked to cross one.
- **Where they live.** `treesRootOf(dataDir)`: under the home folder by
  its real path (a Mac's userData path has a space a script may not
  survive, and `~/.temp-code` is a link) and keyed by
  the instance's data folder, so a dev instance never points, runs in or
  sweeps the installed app's. At boot the instance removes the review
  checkouts a dead process left under its own root (`sweepReviewTrees`);
  git forgets them at the repo's next `treeAt`.
- **The bundle names the commit.** `buildMergeBundle` reads the head once
  and takes the merge-base, diff, log and file list by that commit, never
  by the branch's name.
- **The target's own ref moves.** `git merge` moves whatever branch the
  project checkout is on at that instant, and another thread can switch
  it at any moment. So the fast-forward is a push of the repo into itself
  (`moveTarget`: `git push . <sha>:refs/heads/<target>`, the receiving
  side with `receive.denyCurrentBranch=updateInstead`): it moves that one
  ref, fast-forward only, and brings along the worktree where the target
  is checked out (refused when that worktree has changes). A checkout
  switched away after the last check keeps its branch and its files. No
  pre-push or receive hook runs in the push. After the move, when the
  target is the branch the checkout is on, the repo's own `post-merge`
  hook runs as `git merge` ran it (`postMerge`: `git hook run
  --ignore-missing post-merge -- 0`, the repo's hooksPath, five minutes
  at most), so a repo whose hook installs dependencies keeps that; its
  failure is logged and changes nothing, since the target has moved.
- **Landed is read, not assumed.** `fastForwardMerge` resolves the one
  commit first, moves the target to it, then reads the target back: a
  target that does not hold the commit is refused with nothing pushed.
  The push names the commit (`<sha>:refs/heads/<target>`), and `sha` in
  the answer is that commit. A move that fails is read back too, since
  git may have written the ref before it was cut short. A read that fails is not a "no":
  it is reported as not known (`MergeRefusal.unknown`), and a push that
  fails after the merge as merged and not pushed (`MergeRefusal.merged`),
  each under neither LANDED nor NOT LANDED. `merged` and `pushed` say what
  the call moved: a target that already held the commit (another landing
  of the same head got there first) and an origin that already did (`git
  push --porcelain` records no update of the target's ref; no tag rides
  along) were not moved, and a landing that
  moved neither
  answers "nothing to merge", with no row and no second word to the
  batch, for a branch that is the project branch too.
- **A gate step past its time limit** is red whatever its process
  answers on the way out, and is stopped as a cancelled one is: the whole
  process group, gently and then by force (gateRun.ts `stopTree`), and
  once more by force when the wrapper has gone. scripts/gate.ts, told to
  stop, tells its steps' groups, waits up to 3 s for them and kills what
  is left before it exits (`endGroups`); a group whose leader has gone
  stays on its list while any process of it lives, and the script leaves
  by that path on every way out, a red step and an error included. So
  none of it runs on in the checkout the next landing points.
- **A branch that is the project branch.** Its head is gated in the gate's
  checkout and pushed by commit. A commit made on the project branch while
  it landed stays unpushed, and the answer says so: "<sha>, the commit that
  was checked, is pushed to origin/master. master has moved past it since".
- **A branch a batch holds for its end.** Every hold records the commit
  that was checked (`HeldLanding.head`; lane H2 did this for a marked
  thread). The batch's end merges that commit and no other; when the branch
  has moved since, the thread's row and the land step's log say the later
  commits were not checked and did not land. A branch held on another host
  is pushed by commit, and the end refuses an origin branch that is not at
  it. A hold with no commit to its name (a row from before, or a far host
  on an older Docket) is not merged at the end: the land step fails saying
  so, and its thread lands again. The held commits were all checked on one
  target, so after the first merges the next is no fast-forward: the end
  lands each through `MergeReviews.landHeld`, under the landing lock, which
  rebases from the held commit in the app's own checkout (`rebaseOnto`'s
  rule: the rebased tree is the one a plain merge of the checked commit
  gives), runs the landing's gate step on the rebased commit in a clean
  checkout of it (its typecheck, and the repo's guards beside it), and
  merges that commit; what merges is still a commit
  that was reviewed and typechecked. The batch is told the rebased commit
  the moment the branch moves to it (`landHeld`'s `rebased`), and told it
  again as checked once its step passes (`checked`): a pass cut short
  between the two finds the branch at a commit the app made, and with the
  hold naming it (`rebased` on the hold) the next pass gates that commit,
  or rebases from it if the target moved again, instead of refusing the
  branch as moved. The batch keeps that commit on the hold
  (`HeldLanding.rebased`, on the row) and passes it back. One that conflicts, fails its step or
  has left its held commit is refused with why and stays held
  (docs/master-threads.md "The held branches at the end"). A branch held
  on another host lands only by fast-forward from origin, so the far holds
  go first in the pass. A far thread landing the project branch
  itself is never held (`landingHold`): the push the hold needs would be
  the landing.
- **A landing's own row.** A landing that ends short of landed, with no
  gate or review row and no call left to answer it, appends a `notice` of
  kind `landing` (`LandingNotice`, shared/review.ts: branch, target,
  `cancelled`, `refused`, `unpushed` or `unknown`, one sentence of why). A
  Stop under a landing and a refusal after a steer both leave one;
  `unpushed` is the merge that went in here while its push failed, and
  `unknown` the merge git failed in with the target unreadable after. The
  desktop draws it as one notice line (transcript/NoticeRow.tsx
  `LandingNoticeLine`): what happened ("Landing cancelled", "Landing
  refused", "Merged but not pushed", "Not known whether it merged"), the
  branch and where it was going, then the sentence of why; the two that
  leave his branch somewhere he must look lead with the failed mark. The
  sentence is set into the row's comma run (`inRun`: lower case at its
  start, no full stop), and a cancel says where the landing was with no
  running clock (`where(flight, true)` in mergeReview.ts: "in review by
  GPT-6.1 Sol", never "3m 12s so far of at most 15 min"). The
  fold keeps the payload and gives each landing its own row
  (lib/tcserver/fold.ts). The phone shows the message as a plain line.

## Guards at every landing

A batch thread's landing used to check types and nothing else. The tests
that hold a repo rule (`GUARD_TESTS` in scripts/gate.ts: the CLAUDE.md byte
budget, the React Compiler ratchet, the entry graphs, the One Docket fence,
the walls a new contract method must be named at, which are the path
fence's tables, his own computers' table, the manage table and the Work
fence, and the rest) first ran at the batch's end, on the merged tree, after
siblings and other batches had landed. Measured over 13 days: the project
branch sat broken for 22.6 hours in 29 spells, 16 of 30 failed batch ends
were a guard, and each held every batch's release until someone fixed and
landed again (.temp-code/reports/workflow-batch-flow.md, sections 3 and 5).

- **What runs, and what does not.** Where the commit declares guards, a
  batch thread's landing runs them beside its typecheck: `bun run guards`,
  the repo's own script, as `bun run typecheck` is its typecheck
  (gateRun.ts `gateCommand`). Here the script is `bun scripts/gate.ts
  --tier commit --only guards`: the gate's guards row and no other
  (GUARD_TESTS, which holds the One Docket fence and the compiler ratchet),
  with the gate's own rules for it. The landing runs typecheck and guards
  and nothing more: no touched tests (the master's decision, 2026-12-19).
  The commit tier runs no unit test outside GUARD_TESTS either, so a
  touched test cannot turn the batch's end red; the whole suite stays the
  building thread's job. The build, the bundle size, boot-built and
  sheet-typing still run only at the batch's end, which runs the full
  commit tier.
- **How a repo opts in.** By a `guards` script in the package.json at its
  root (gateRun.ts `declaresGuards`), read in the app's checkout of the
  commit that would land, so a branch that adds or changes the script is
  judged by its own. A repo with no such script, or no package.json (a
  Minecraft plugin), has no guards step: its landing runs, says and rows
  exactly what it did before.
- **Where and when.** In the same checkout as the typecheck (`treeAt`, "What
  is judged is the commit that lands" above), at the same point, in the
  same turn of the gate queue: the two start together and the landing waits
  for both (`MergeReviews.gate`), so a landing never queues twice and the
  guards add no wait beside a typecheck that takes longer. A warm checkout's
  typecheck is shorter: measured on the box on 2026-12-19, a small change's
  landing went from 12 s to about 62 to 72 s, and a cold one from 388 s to
  446 s. The pair peaked at 11.3 GiB cold (9.1 for the typecheck, 3.2 for
  the guards) and 6.7 GiB warm. Both run to
  their end, so one answer names every break. The checkout is read once
  more after both (`treeMoved`) before a pass counts.
- **The tree is the one the landing would leave.** The landing rebases the
  branch onto the target under the lock before the step, so the guards
  read the target as it would be after this landing. A budget two branches
  each meet alone and break together (CLAUDE.md's 40,000 bytes, the bundle
  size, the compiler ratchet's count) is caught at the second landing,
  which is held; the project branch never holds the break. Proven on a real
  repo with a real guard run by the real runner (mergeReview.test.ts "two
  branches each inside a shared budget alone").
- **A red guard holds the landing by name.** The answer opens "HELD: guards
  failed on <branch>: <file> > <test>", quotes the end of the run, and says
  to fix it on the branch and call again. The gate lists a red test row's
  failed tests from vitest's JSON report at the end of the row's tail, each
  with the first line of what it threw (scripts/gate.ts `failedTests`,
  read back by src/shared/gate.ts `failedTestsOf`): vitest prints the name
  above a diff and a code frame, which can push it out of the lines a
  landing quotes. A red typecheck and a red guard are both named in the one
  answer, each with its own lines.
- **Red on the target too: not the branch's.** A red guard runs once more
  on the target's own commit (the landing's base, which under the lock is
  the target's head), in a second app checkout beside the gate's
  (`<trees>/<repo>/target`) with the same dependencies
  (`MergeReviews.guardsOnTarget`). The tests red on the branch and not on
  the target are the branch's. When there are none, the answer says the
  same guards are red on the target itself: the target is red, or the
  project checkout's node_modules is stale (a pin moved). It tells the
  thread not to change its branch and to tell its master, and the row's
  detail reads "guards: red on master too: …". When the branch has tests
  of its own red as well, those lead, and the target's are named as not
  its own. A target with no guards, or one that cannot be checked out,
  leaves the branch's words as they were. Only a red guard pays for this
  run.
- **A branch that takes out the guards is said to.** When the commit
  declares no guards but the target's package.json does (read by git at
  the landing's base, `guardsAt`), the landing runs the typecheck alone, as
  the commit asks. The answer and the typecheck row add "The guards did not
  run: this branch takes out the `guards` script that master's package.json
  has." It is said, not held: the script is the branch's to change, as its
  typecheck is.
- **A slow box is not a red guard.** A vitest row whose only faults are
  timeouts runs once more (scripts/gate.ts `rerunVerdict`): vitest's worker
  RPC, a test past its 20 s limit, or a hook past its limit. A failed
  assertion beside them, a file that would not load, or any other
  unhandled error fails at once. The second run's word stands.
- **A guard that cannot run is red, never a pass.** A tool that will not
  start answers "could not start guards" (gateRun.ts) or its own exit; the
  runner never turns either into a pass. The guards row names its files
  (`files` on the step) and, green, passes only when vitest's report shows
  every one of them with a test passed (`judgeFiles`): vitest runs the
  rest and exits green when a named file is missing or every test of one is
  skipped, and a rule file that did not run holds nothing. A green exit
  with no readable report is red for the same reason. This holds for the
  row wherever it runs, the batch's end included.
- **The rows.** No new notice kind and no new step (`GateStepSchema` is
  the phone's contract). Red guards land a `gate` row, "Gate failed on
  <branch>, at guards", its detail the failing test. Green, they are one
  line at the end of the typecheck row's log ("guards passed in 41s"): a
  row saying "Gate passed" would claim the whole gate ran. The line of a
  landing in flight says "running typecheck and the guards".
- **What is as it was.** A thread outside any batch runs the commit tier,
  which holds the guards row already: no second run. A reviewed project
  reviews first; a red guard leaves the passed review standing, as a red
  typecheck does. A batch that lands all at once makes its hold only after
  both passed, and its end runs both again on a commit it rebased
  (`landHeld`). A marked thread's rules and a far batch thread's landing
  are read where they were; the guards run where its typecheck runs, on
  the host that lands it. Merge anyway runs neither.
- **Cost.** Measured on the box on 2026-12-19: see "Measured" in
  .temp-code/reports/r7-landing-guards-handoff.md. The row is one vitest
  pool of four workers beside the two compilers of a typecheck.

## A review that failed to run holds the merge

Until 2026-12-07 a review that gave no report read "Review by … failed to
run — merged without it", and the branch merged unread. In the landing
proof a Claude reviewer did exactly that in three runs of six: it called
Claude Code's own `ReportFindings` tool, which every Claude thread has,
where the brief asks for the app's `report_findings`.

- **Either tool is the report.** The landing reads the reviewer's own rows
  and takes a `ReportFindings` call as the report (`HARNESS_FINDINGS_TOOL`,
  mergeReview.ts `reviewOnce`): the shapes are the same by design
  (shared/review.ts took its shape from that tool), a streamed preview of
  the call is not the call, a call whose input is no report is ignored,
  and so is one a subagent of the reviewer made (its rows carry
  `parentCallId`): only the reviewer's own call is its verdict. Chosen over denying the built-in to a reviewer run: a deny
  rests on that tool's name and on the harness honouring the list for it,
  on each CLI version; this rests on a row the app already records, and
  holds whichever tool the model picks.
- **No report, no merge.** A review gives no report when its checkout
  cannot be made, its reviewer cannot be started or briefed, the reviewer
  ends by itself without reporting, or it is still queued or starting at
  the time limit and never began. It is tried once more
  (`REVIEW_TRIES`), with a new reviewer in the same checkout whose brief
  says the first made no call. A second failure answers "HELD: Review by …
  failed to run (…), in 2 tries; the merge did not run and nothing was
  merged", no gate runs, and the next `merge_branch` reviews afresh. With
  no call left to answer it, the landing's own row says so (`landing`,
  `refused`). No new landing rows a review as "failed"; old rows of that
  outcome stay true of their day, and the card still words them "merged
  without it".
- **Not changed:** the time limit for a review at work. A reviewer still
  working at `maxMinutes` is interrupted and the merge proceeds with the
  row "timed out after N min — merged without it"; that is the setting's
  own rule.
- **Not built:** Merge anyway for a review that failed to run. The card
  offers it only on a review held for findings; here the way through a
  reviewer that cannot run at all is Settings → Reviews, and the HELD
  answer says so.

Tests: mergeReview.test.ts ("a reviewer that ends without reporting is no
review", "a review that gives no report twice holds the merge", "the
harness's own findings tool is the report too", "a findings call a
subagent of the reviewer made", "a reviewer still queued, or still
starting, at the time limit", "no checkout for the reviewer, twice", "a review held for
giving no report, with no call left to answer it").

What is left open:

- Dependencies come from the branch's tree, as said above.
- A thread that sets out to forge a pass can, as said above. An edit to
  the gate's checkout that is undone before the step ends is not seen.
- The branch moves between the last head check and the merge: nothing
  unchecked lands, since the merge names the commit.
- The thread commits in the instant between its files being brought along
  and its branch being moved: that commit holds the target's new commits
  as its own change. The landing is refused, and the next rebase of the
  branch drops what the target already has.
- A merge that went in here while its push failed tells the batch nothing
  and leaves no review row; the thread is told to call `merge_branch` for
  the project branch, and that call pushes it and tells the batch.
- A batch thread on another host whose ask lost its answer twice is told
  NOT LANDED and that the hold may stand: if the master's host wrote it,
  the batch's end merges the commit it was sent.
- The thread changes branch in the instant after its files were brought
  along: the switch carries the target's new commits along staged, unless
  that branch has them. The landing is refused and says so; nothing
  unchecked lands, and `git status` there shows what to drop.
- A Stop's line whispered into a running turn that then refuses it is
  held in memory for the next turn, and a restart before that loses it.
- Whether a parked report has reached the model when its send returns is
  the registry's rule (sessions.ts), not the landing's.
- Merge anyway is his press: it takes the branch as it stands, runs no
  gate, and merges at once in a batch that lands all at once.

Tests: mergeBranch.test.ts ("the app's own checkout of a commit", "the
rebase under the landing lock": the late commit, the hook, uncommitted
work kept and in the way, a flattened merge, a branch left or committed
to mid-way; the commit a branch that is the target pushes, a target that
does not hold the commit, one it already holds, the hooks at the
fast-forward, a checkout switched away and a target moved off the
fast-forward after the last check),
mergeReview.test.ts ("what is judged is the commit that lands", "a
landing's own row", "a landing's report and a restart", "a landing's
report across a restart, by the landing's own id", "the app closing
under a landing (dispose)", "Stop while another host's batch is asked
whether to hold", "a held branch the batch's end rebased, cut short
before its step passed", "the review checkouts a dead process left"),
remote/crossHostThreads.test.ts (Stop during the push and during the
ask, a lost answer), batch.test.ts (the end merges the
commit each hold recorded, a hold with none), gateRun.test.ts (the time
limit), scripts/gate.test.ts (`endGroups`),
sessions-workspaces.test.ts (who may name a project thread's folder),
work/links/landing.test.ts (a real repo: the gate's checkout while the
worktree changes branch). Proof: `bun run script:e2e-merge-steer`, cases 3
and 4, with a real check as the gate step (it fails on any file that holds
the word BROKEN). In case 3 a real reviewer boots in its own checkout,
then a steer frees the thread and the model itself overwrites the branch's
file with BROKEN and adds an untracked file while the gate step is open:
the step ran in the gate's checkout, the reviewed commit lands untouched,
and the same check run in the worktree is red. In case 4 the commit is
broken and the model fixes the file without committing: the check passes
in the worktree, the landing's step reads the commit, and nothing merges.
