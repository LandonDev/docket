# Expected times for a whole job

Settings → Computers → Expected Times and `bun scripts/eta-report.ts` show Jobs first. Turns keeps the older figures. A job can span several turns, so a turn that ends before a review no longer counts as a finished build in Jobs. The estimator still learns from each turn. The desktop reads the full report. The phone generator still reads its existing fields from the smaller result schema.

The related guides are [etas.md](etas.md) for the host and turns, [ios-client.md](ios-client.md) for the phone, and the companion threads’ guides as they ship. See `etas-rounds.md` for reviews, `etas-briefs.md` for tasks, [etas-forecast.md](etas-forecast.md) for the forecast, [Known waits](#known-waits) for delays and [Check job forecasts](#check-job-forecasts) for the replay check. The batch schedule and the desktop display stay in `etas.md`.

## Boundaries

`src/main/server/eta/jobs.ts` owns `eta_jobs`. The key pairs a session with the opening run’s start. A stop and continuation reuse that key and replace the run’s worked time. A message after acceptance starts the next job. `jobsFor(db).jobAt(id, at)` finds the job for a review or plan. `open(id)` includes provisional jobs. `onEnd` hears a live acceptance once.

- A batch build ends when the merge service reports a landing or the batch agrees to hold the branch for its final pass. A failed review never counts as a hold. The host also checks whether the project branch already contains the child’s branch.
- At boot and on each half-minute check, the host closes idle jobs as `given-up` if the branch or master is gone or the [review window](etas-forecast.md) expired without a live review. Archive and batch close still give up unfinished jobs. The report skips them. A later message starts fresh. Run `scripts/eta-between.ts` with vite-node for the read-only replay.
- Other batch work ends at its last completed turn. The end stays provisional until archive, batch close, the planner’s build or a full day without a later turn. Reads check the day rule.
- A solo thread ends at its landing within the run or at turn completion. A subagent ends when its turn reports. A master ends when the batch closes.

A closed job keeps its checkpoint times and progress errors even after the host trims raw display samples. The host keeps each thread’s forecast history for 90 days after its last row. The job store fills up to 30 days of older jobs in small groups between event loop turns. It joins runs to sessions, timestamped landings and batch closes. The registry gives the archive flag and last update. Old runs lack a turn-complete flag, so the backfill uses the clean-run flag. A landing turn number alone gives no time. The baseline counts those gaps and never infers a merge from a turn end.

## Scores and replay

Compare the first forecast, the forecast at 25%, 50% and 75% of elapsed time, and the last forecast with acceptance. Each job gets one vote. Miss means median absolute error in minutes. Within ten counts either side. Done by forecast includes an exact hit. The ratio divides the first estimate by time left. Silence divides all time with no forecast by total elapsed time. A silent checkpoint predicts completion now. For progress, compare the displayed percent with the fraction of work done across all runs. Interpolate between worked-clock readings within a run. Omit missing percentages and parallel batch progress. Detail rows need five jobs. Before `eta_rounds` exists they split batch work by turns. With rounds they name reviewers and counts, excluding orders.

`jobReplay.ts` takes board history first and falls back to display samples when earlier turns have lost their history. Jobs without an opening forecast stay out of the comparison. `replayJob(trace, forecast)` passes the current reading and elapsed work to the function, with no future end. Return `{ left, percent }` in milliseconds and percentage points, or `null` for silence. The default plays the host’s recorded answers. Run `bun scripts/eta-job-replay.ts --days 30` to see the scores. Add `--write` to save the trace fixture for the replay check.

`bun scripts/eta-jobs.ts` prints both windows at the fixed December 17 cutoff. With `--write` it also updates `src/main/server/eta/baseline.json` and the project’s `.temp-code/reports/eta/2026-12-17/baseline.md`. Both database files open read-only. Use the project’s heavy queue for each command.

## Check job forecasts

Run the guard from the repo root.

```sh
NODE_ENV=test .temp-code/bin/heavy bunx vitest run src/main/server/eta/jobGuard.test.ts
```

The test replays 30 days of traces without message text. It prints the cutoff in its name and warns after 45 days. For each scope, including reviewed builds, it checks the median absolute miss at the first and last forecasts and at 25%, 50% and 75% of elapsed time. Reviewed builds must also match or beat the recorded board at 75% and last. It also checks the progress error halfway through the work. A rise over half a minute or half a point fails. Missing scores and changes to the job count fail too.

The guard runs the host's `forecastJob` on timed evidence for batch builds through landing. It keeps recorded answers for other scopes. Set `ETA_REMOVE_ROUNDS=1` to check that removing the review stage fails the test. On an improvement, run the test with `UPDATE_JOB_BASELINE=1`, inspect the diff in `baseline.json` and commit both changes together. The test checks for losses before it writes.

To renew the sample, run `bun scripts/eta-job-replay.ts --days 30 --at <ISO> --write` through the heavy queue. Then [add the timed evidence and fit the model](etas-forecast.md#repeat-the-comparison). The scripts open the databases read-only. Compare the old and new models on the same new traces. Use the old model's scores and matching cutoff for the initial baseline on that sample. Review the fixture and baseline together.

### Expected Times

The last seven days and the seven before them each need five jobs with opening forecasts for the same model family and effort tier. Settings flags a median absolute miss that at least doubled and rose by five minutes or more. The job end sets the week. The count covers the last seven days.

The Staged plans section counts first batch build plans with minutes for review, fixes or landing. The second row counts replies with minutes after findings, new instructions or a long stop. Both rows group by model family. Older hosts can omit both sections.

## Known waits

At the job baseline cutoff (17 December 2026, 19:10 UTC), 58 of 438 GPT implementation runs ended in the prior seven days with over 30 minutes off the work clock. That is 13.2%. The earlier count used a different window.

| Longest pause in each run | Runs |
| --- | ---: |
| Usage limit | 0 |
| Work slot | 42 |
| Host restart | 4 |
| Waiting for an answer | 0 |
| Master's review | 11 |
| Unknown | 1 |

The trace places 57 of 58 runs (98%). All 42 long queues began within the first minute. A queued row tells us the thread waited for admission. It cannot tell us how much time a full host, a closed queue or downtime cost. Several queues crossed the same boot. A restart needs a gap in running work beyond the clock's 30 minute grace and a status within five minutes of boot. An idle gap alone proves no restart. Review means a master round from the replay of both logs, excluding orders. These labels describe the longest recorded pause, not every minute lost.

Run `.temp-code/bin/heavy node_modules/.bin/vite-node --config vitest.config.ts scripts/eta-waits.ts` from the main checkout. The script reads both logs with `mode=ro` and rebuilds review rounds in memory.

### What the host can time

- A limit uses the next account opening or the failure's reset. Room on another account removes the limit wait. A stop the host has given up on has no time.
- For a resume, each live holder with a forecast frees one slot. The scheduler orders eligible threads. Only a delay past the reset adds time. A closed line or no known slot gives no start. Batch threads keep the scheduler's own outlook, including the work already done.
- On a host with the local deploy runner, the host checks the published release and deploy steps and the local job that `deploy_watch` follows. Only work due to span a restart takes the delay. A process that comes up during the deploy ignores its earlier start. The delay comes from resumed runs, or the middle gap from the last working sample to the first one after a single boot. Gaps over 30 minutes cannot teach the usual length.
- A master's review becomes known when the round closes. The host records it then. It gives no time for an unseen review or a person's reply.

`eta_waits` keeps the thread, run start, kind, start, first known end and actual end. Repeated reads keep the first prediction. Each kind teaches `wait/<kind>`. The store trims rows older than 90 days and rows for deleted threads every 256 inserts. The optional `basis.holds` carries restart and resume times. The existing limit and gate fields keep their meanings.

### Checks against the seven-day baseline

The recorded last forecasts for 157 accepted builds missed by 4.89 minutes in the middle. Ten accepted builds with a known pause in this trace had enough forecast data to score. Their median miss was 3.30 minutes both as recorded and after applying the available timed floors. The smaller group's lower miss does not show that the change improved forecasts. The old logs lack historical scheduler snapshots and planned restart times. The replay never treats a later return or boot as a prediction.

No retained observation across providers in the window paired a timed limit with resumed work. The five-minute reset target remains untested. One idle gap has no clear cause. Its status alone cannot explain it. The trace leaves it unknown.
