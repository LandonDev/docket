# Review before merge: an optional second model between the gate and the merge

- Off by default. Settings → Reviews holds the global set; a project's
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
  → <target>`, run in the worktree that has the branch) with the diff against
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
  merges the branch as it stands now and rows "Merged anyway"), and the tool
  answers "HELD … Address these before merging, then call merge_branch
  again"; timeout → the reviewer is interrupted and the merge proceeds with a
  row saying so; a reviewer that ends without reporting → "failed to run",
  merged. A head that passed is not reviewed twice (a failed push retries
  without a new reviewer). Runs persist as `review:run:<id>` so Merge anyway
  survives a restart. A reviewer's settle never wakes the implementation
  thread (orchestration.ts `suppressSettleReports`): the verdict already came
  back through the tool. Reviewers are ordinary children: in the subagent
  list, archived with the thread, in the Inbox only when their own run
  errored. Proof: `bun run script:e2e-merge-review` (headless instance, a
  scratch repo with a bare origin, two real haiku threads, the stub file
  for one blocking finding then none; build first).
  The gate before the fast-forward (typecheck alone for a batch child, the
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
  then). The host's gate queue stays the one lock across threads.
- **Stop is whole.** The turn that waits in `merge_branch` ending cancels
  the landing before its merge: the reviewer is interrupted, a landing in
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
  waits on is not the stopped turn's: it finishes and reports, as a child
  does.
- **A stopped reviewer is no failed review.** The thread's Stop and Pause
  reach its children, the reviewer among them. A reviewer that ended
  without reporting because a person stopped or paused it
  (`lastTurnStopped`, its row paused, or archived out of the queue, seen
  at once on its meta and never left to the time limit) cancels the landing, with or
  without a call on it, and the thread hears by `whisper`. Before, that
  read as "the review failed to run" and merged without it. A reviewer
  that ends on its own without reporting still merges and says so. This is
  the one case where a landing no call waits on does not finish: his Stop
  on the thread took its reviewer.
- **Only the head that was checked lands.** A freed thread can commit
  while its landing runs. Under the lock the landing reads the branch's
  head before the rebase and again before the merge (`movedSince`); a head
  that moved, or cannot be read, is refused with "call merge_branch again
  to land the new head". The rebase says which head it began from
  (`rebaseOnto`'s `from`, git's ORIG_HEAD) and another than the checked one
  is refused (Merge anyway is not held to it: it takes the branch as it
  stands); the fast-forward names the checked commit, not the branch
  (`fastForwardMerge`'s `at`); and a worktree that left the branch while its
  gate ran lands nothing. Not held: a branch that IS the target (its head
  moves with every landing), the branch a batch holds for its end, and
  edits in the worktree while the gate runs there.
- **A batch waits for it.** A child whose turn ended while its landing
  still runs reads idle. The batch asks `MergeReviews.landing(id)`
  (`BatchesDeps.landing`, batch.ts `done`): such a child is not done, so
  the batch's end does not run without its branch, and the landing's end
  has the batch look again (`onFlightEnd`). Children on another host are
  not asked.
- **No deadline on the bridge.** A Codex or Muse thread's `merge_branch`
  had the bridge's two-minute client deadline, shorter than a review; the
  call now waits as `wait_for_agent` does (`clientTimeoutMs`).
- **A restart owes the report.** A call that let go writes
  `landing:promised:<thread>` in settings; the landing's end removes it. At
  boot each one left is answered, five seconds in, with a report that the
  app does not know how far the landing got (merged, pushed or neither) and
  to read the project branch and origin before calling again
  (`reportLost`); the key goes only then, or when a new landing of the
  thread has overtaken it.

Tests: mergeReview.test.ts ("a landing gives way to a message", "Stop
under a landing", "what a freed thread cannot slip past its landing", "a
promised report across a restart", "what the review of the change
added"), gateRun.test.ts (the signal and the group), gateQueue.test.ts (leaving
the line), mergeBranch.test.ts
(the commit named, the rebase's start), batch.test.ts (the child whose
landing still runs), app-bridge.test.ts (the deadline),
sessions-queue-order.test.ts (the quiet report). Proof: `bun run
script:e2e-merge-steer` runs the real registry and tool in process on a
scratch repo with two real threads: a steer answered in under a second
while the landing waits in the queue, then the push and the report; and
Stop, after which nothing merges and the model is told at its next turn.

Not built: a row in the transcript for a landing that was cancelled or
refused after its call let go (the gate and review rows cover landed and
held); a report that outlives a restart between the landing's end and the
thread's next turn (it waits in memory, as every agent report does); and
`batch_gate`, which is the batch's (docs/agents/master-threads.md).
