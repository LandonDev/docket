# Expected times: what a thread is told, and what it says back

How a build thread, a subagent and a master are briefed on keeping their expected time true, and how the host
keeps each plan they say. Read this before changing `src/main/server/eta/brief.ts`, `plans.ts`, `staged.ts`,
`restate.ts`, the brief in threads.ts `buildListRules`, or `orchSpawnAgent`'s title minutes. The rest of the
estimator is [etas.md](etas.md).

Three rules hold all of it. A thread is told past ranges and counts, never the host's forecast for it. A thread
says its minutes in the list it already keeps: there is no tool and no parameter for an estimate. The host
keeps numbers alone: no title, task name or status text enters a table.

## The words

`eta/brief.ts` holds every sentence; the host fills the numbers (`Etas.jobBrief`, `subBrief`, `classLines`).
brief.test.ts holds them word for word and by the byte.

**A build thread** (code and Work, every provider, through `threadPreamble`). After the tried sentence that
asks for its minutes (etas.md "What a thread is told"), three lines, 642 bytes at their fullest:

```
Keeping your expected time true is part of this job. Jobs like it on your model: 41 min of work (15 to 118 for 8 in 10), landing 4. A review, where one was asked for: a round 12 min, its fixes 7, 2 rounds usual. 6 landings wait ahead. Your model's builds said 60 min and took 35.
After your build tasks, list the landing as a task with its minutes, as in "Land (4m)". If a review was asked for, list its rounds before it: "Review round 1 (10m)", "Fixes, round 1 (8m)".
When scope grows, a step proves harder, findings come back or you are blocked, rename the tasks left with the minutes left and say why in your status; split a step over 30m.
```

- The first sentence always stands. Each clause after it needs five finished samples (`BRIEF_MIN`) and is left
  out with fewer: the work before review (`phaseKey('work')`), a landing (`landing`), a review round (`review-round`), its
  fixes (`job-fix`) and the usual rounds (`job-rounds`, else the start table's), the landings at
  the merge queue now (a count from `gateLine`, the runs labelled `land`), and how its model's builds ran: what
  builds that said an hour took, from the level of these words, else of the words before.
- **A review is always said as a condition** ("where one was asked for"), since no thread runs one by default
  ([reviews.md](reviews.md) "None unless asked"). Until 2026-12-24 the second line said "list each review round you
  expect", and builds given it planned two rounds nobody had asked for ("The trial" below). The words stay version
  4: the sentence that asks for the minutes did not change.
- A thread told nothing of rounds gets the landing alone: `After your build tasks, list the landing as a task
  with its minutes, as in "Land (4m)".` That is a thread outside a batch, and a batch whose rule allows no
  review round. The round and rounds clauses go with it.
- Before the estimator is up, or where it faults, the brief carries no number (`bareBrief`).
- The words are version 4 (`ESTIMATE_WORDS_VERSION`), so their level is learned apart from version 3's and
  starts from it (`LEVEL_SEED`).

**A subagent.** A parent ends a subagent's title with minutes, as its own rules now ask (`PARENT_LINE`, 101
bytes, in `spawnNote`): `End a subagent's title with the minutes you expect it to take, as in "Review the
payment flow (10m)".` `orchSpawnAgent` reads them, takes them off the title, and ends the child's task with one
line, 233 bytes as below, 320 at most:

```
Your parent expects this in about 15 min. Past reviewers on your model took 6 min (3 to 14 for 8 in 10). If it will run past 10 min, keep a task list with your own minutes, as in "Read the diff (4m)", and rename it when that changes.
```

The second sentence needs twenty finished runs of the role on the model (`SUB_ROLE_MIN`, from
`sub-runAll/agent-<type>/<family>`). With neither minutes nor a role the task gets nothing. The minutes stand
for the child until it has a list of its own (`Etas.expect`, as a master's minutes do for a planned thread)
and are one plan row of kind `parent`. Every provider's `spawn_agent` reaches the same handler
(host.brief.test.ts). A child on another host gets the same line in its task; its minutes are not yet known to
the estimator there.

**A master.** `plan_threads` answers with whole jobs by model, once five have finished
(`job/<type>/<family>`, the three models with the most): `An implementation job on Opus took 44 min from start
to landing in the middle (30 to 110), with 2 returns.` Before that, the old line of how threads of the type
worked. It ends: `Give each thread the whole job's minutes, landing and any review he asked for in them. Call again
the moment a thread is added, sent back or dropped, and say why in your status.` The last sentence is said once more, in
the next report, after a thread is added or sent back (`linesFor`).

## The staged plan

`eta/staged.ts` reads a list by place: build tasks up to the first review task, the review stage up to the
first landing task, the landing after. `kindOf` still reads a task alone, so "Fixes, round 1 (8m)" is a build
by kind and part of the review by stage. A list with no review task opens its review stage at a name with
"round N" or "findings". `stagedOf` gives the minutes of each stage, the fixes apart from the reviews, and the
rounds named.

## The record

`eta_plans` (plans.ts) takes one row each time a plan is said, on the host that runs the thread: `first` (a
run's first list; given a task at a time it stays one row and takes the minutes as they stand), `restate`
(with `why`), `parent` (a subagent's minutes from its parent) and `master` (a `plan_threads` call). A row is
minutes by stage, rounds, the count of tasks, the words' version, model family and harness. `why` is the class
of the status posted within two minutes of the restatement (`whyAt`: blocked, findings, scope, harder, other),
or the cause of the ask it answered; `asked` is that ask's id in `eta_asks`. Rows go after ninety days and
with their thread.

## Event restatements

The host asks at the events that change what is left, not on a timer (restate.ts `askNow`, host.ts `noted`):

- `findings`: a review's findings came back in a run that is not the thread's first.
- `scope`: a message of 200 characters or more reached it mid-run.
- `resumed`: it is back after 30 minutes or more off the clock.
- `stages`: its list has minutes and names nothing after the build. Once a run, for code builds, never while a
  background command holds it.

One ask for each event, findings before scope before a stop; any ask after an event stands for it, and a
thread that said its minutes after the event is not asked. The line rides the next tool result, 270 bytes at
most, and never starts a turn:

```
<estimate-check>
Review findings came back. If what is left has changed, rename the tasks left with the minutes left now, as in "Fix the parser (4m left)", and say why in your status. If your minutes still hold, change nothing. Do not answer this line.
</estimate-check>
```

## The report

`bun scripts/eta-plans.ts [--db <docket.db>] [--days 14]` prints, per model and version of the words
(`planShares` in plans.ts): the builds that gave minutes in their first run, the batch builds whose first plan
named a review round or the landing, the event asks answered with minutes, and the level of said minutes.

| measure | before (words 3) | aim (words 4) |
|---|---|---|
| GPT builds giving minutes in their first run | 63% | 85% or more |
| batch builds naming a review round or the landing | not asked | 70% or more |
| event asks GPT answered with minutes | 4 of 18 | 4 in 10 or more |
| level: took over said | Opus 0.33, GPT 0.71, Fable 0.77 | nearer 1 |

On 2026-12-17 the tables held no row under words 4: the report says "none yet" until threads run on them.

## The trial

On 2026-12-17 two helpers got the build brief at its fullest ahead of a ten-minute job (a missing test in
src/shared/estimate.ts, ending in a commit): GPT-6.3 Astra and Opus 5.5, medium effort. Both wrote build tasks,
"Review round 1", "Fixes, round 1", "Review round 2", "Fixes, round 2" and "Land", each with minutes; GPT took
the brief's 12, 7 and 4 for the stages, Opus gave its own (10, 5, 8, 4, 4). Sent findings, Opus renamed "Fixes,
round 1 (5m)" to 7m and said why; GPT split it into two tasks of 1m each and said why. No word was changed.
Two runs show the words can be followed, not how often: the report above counts that.

## Bytes

A first message with the brief at its fullest, measured by `src/main/server/promptBudget.test.ts` against
`src/shared/promptBudget.ts`: Codex build 5,328 of 5,632 (2026-12-24), Claude build 6,254 of 6,860,
a subagent's line 247 of 320 with four-digit minutes. [prompt-overhead.md](prompt-overhead.md) "The brief on
expected time" has the before and after.
