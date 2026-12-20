# The master's playbook

What a master knows when it starts, and where it looks up the rest. Plan: `.temp-code/plans/r7-playbook.md`
(round seven, part B). Built so far: slice 0 (the measure) and slice 1 (the core, the chapters and the tool). His own
page (slice 2), the ledger of past batches (slice 5) and the looks (slice 3) are later builds.

The rule over all of it: the playbook is what a master knows, never a limit on a thread. Nothing here refuses a call
or tells a thread how to work; the few things that must hold are held by the host in other plans (the run plan's
Start, the Outbox's press).

## The core

`playbookCore(job)` (src/shared/playbook/core.ts) is the master's block: `MASTER_MECHANICS` and
`masterMechanicsFor` (orchestration.ts) are the core and Away's report line, with `JOB_MASTER_NOTE` and
`SUB_MASTER_MECHANICS` after it as before. It says, in this order: what a master is; real work goes to real
threads (`app_start_thread`), `spawn_agent` is for its own errands, and the supervision tools reach every batch
thread by its id; open with the plan (`plan_threads` takes a title, type, minutes and what a thread waits for; the
models, computers and reviews go to him in words until the run plan lands); let reports wake it, a question is not a
go; what is its own (no code while a thread is live, archive never delete, its tools before his hands, the end steps
through `batch_rules`, never the gate or release from here or by a thread); what he likes (the batch spread over all
his computers, `move_thread` with the branch pushed first; threads run only the tests they touched, since each
landing runs the repo's typecheck and guards); how to tell him (`post_status`, `needs_you`, times from reports); his word wins; and the list of
chapters, each with the moment to open it. "What he likes" is said as his liking, not as a rule: nothing here stops
a thread.

- **Where it rides.** Claude reads it in the system prompt, now **before** the subagent block (`mechanicsFor`), so
  "real threads" is read before `spawn_agent`. agy reads it in its system-prompt append, Codex and Muse once in
  their first message, after their type's words, as before. Its words name no position ("below"), so each order
  reads true.
- **The list comes from the table** (`chaptersFor`), so the core and the chapters cannot drift. A master whose batch
  came from a job (`fencedSession`) is listed the `work` chapter too.
- **Budget.** `playbook.core` (src/shared/promptBudget.ts) holds the core and Away's line to the 3,293 bytes of the
  block it replaced; it is 3,199 (3,266 with a job's chapter listed).

## The chapters

`CHAPTERS` (src/shared/playbook/chapters.ts), each its own file under `chapters/`, each at most 4,096 bytes
(`playbook.chapter`). Written from master-threads.md and the research of 2026-12-19
(`.temp-code/reports/r7-how-masters-ran-work.md`): what each thing is, when it is right, and what masters did by
hand in its place.

| Chapter | Open when |
|---|---|
| `rounds` | before the first `plan_threads`: threads or subagents, how many, what waits, plan first or build |
| `show` | before a build that changes what he sees: a look round, pictures on his data before a release |
| `models` | before naming a model, and when one is limited |
| `computers` | before work goes to a Mac or PC, and when one drops: `list_hosts`, `needs`, `restart_elsewhere` |
| `reviews` | before ordering or judging a review |
| `trouble` | a limit, an error, a stalled thread, a failed step: each `<batch-report>` and the next move |
| `ending` | before `batch_rules`, and at the last landing: steps by kind of project, what done means |
| `talking` | status, Needs you, Away, a night run, his questions |
| `handover` | the window fills, or the batch is done: notes, a successor with `from`, sub-masters |
| `tools` | every tool a master has, and what each replaces by hand |
| `work` | a batch that came from a job (listed to such a master alone) |

## The tool

`playbook { chapter? }`, read-only, master only (src/shared/playbook/tool.ts `playbookAnswer`, orchestration.ts
`playbookFor`). A chapter's text; no chapter, or an unknown one, answers the list; a thread that is no master now is
refused. `job` comes from the live row, so a Work master reads `work` and a code master is told no such chapter.

- **Claude:** the `app` server lists it beside `plan_threads` (apptools.ts), loaded for a master, deferred for a
  chat that may pin itself, and allowed in `APP_TOOLS`.
- **The bridge:** `MASTER_TOOLS` in scripts/app-mcp-bridge.mjs (a master alone, never a chat that may pin),
  `METHOD_FOR.playbook` → `app.playbook` (contract.ts, capabilities.ts `local`, index.ts). app-bridge.test.ts holds
  the bridge's words to the shared ones.
- **Room for it.** `batch_rules`' description lost its long account to the `ending` chapter (both paths), and
  Claude's `standing` parameter lists as an open object, as the bridge's does: `Batches.rulesTool` checks it against
  `StandingPatchSchema` and refuses with the field's path, as before. Claude's `batch_rules` went from 6,243 to
  3,255 bytes.

## Pointers where the need is

A `<batch-report>` names the chapter for its moment (batch.ts `pointer`, `withPointer`): a failed or blocked report
ends `(playbook: trouble)`, a thread whose host dropped `(playbook: computers)`, the done report
`(playbook: ending)`. Other done reports carry none.

**A gap, accepted.** `batch_rules`' words ("A master's playbook('ending') has the full account") and these pointers
are also read where no `playbook` tool is listed: on the bridge, a chat that may pin itself, and a Codex or Muse master
started before this change, until its harness starts again. Both are rare and short-lived; listing the tool to every
chat that may pin would cost every such chat's request.

## Measured

`bun scripts/measure-first-request.ts --master --reasoning high --tree <dir>` pins each thread as a master at its
create (`session.create { master: true }`) and runs it on its own copy of the host's vault (deleted after), with
the hub's and phone's keys stripped. The numbers are in prompt-overhead.md "A master's first request".

## Proof (2026-12-19)

Real Fable 5.2 High 1M masters on isolated instances, three on today's tree and three on this one, the same ask,
their started threads held in the queue (handoff: `.temp-code/reports/r7-playbook-core-handoff.md`). Every playbook
master opened five or six chapters unprompted before its first plan. With a plan file in the ask both sides planned
the same batch; with an open ask the playbook masters planned first and put a look round before each screen build
(3 of 3), where today's did neither (planned first 1 of 3, looks 0 of 3). The open ask is the evidence; the plan-file
ask is only a check that nothing broke, since both sides read the playbook plan, which holds the draft core and the
chapter table. On the open ask the started threads exited at once on the isolated copy, on both sides, so only each
master's first plan counts.

## Open

- His second most repeated order, high effort and 1M (208 lines), is only in the `models` chapter. No proof run went
  below high; his page (slice 2) is where it would be said to every master as his own line.
- A master's moments at a batch's end and when a computer drops were never reached in the proof (first turns only).

## Tests

src/main/server/playbook.test.ts (the list equals the table; a job's chapter only for a job; the core and each
chapter within budget; every tool a master is listed on the bridge, and every tool Claude's two servers register, is
named in `tools`; the answers; the rules a master must
hear, real threads before `spawn_agent`); promptBudget.test.ts (`claude.appTools.master`, `firstMessage.codex.master`,
`playbook.core`, `playbook.chapter`); app-bridge.test.ts (the bridge's copy); orchestration.test.ts (the block
first on Claude); batch.test.ts (the pointers).
