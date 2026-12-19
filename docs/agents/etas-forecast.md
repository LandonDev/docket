# From build to landing

[Job boundaries and replay](etas-jobs.md) define what counts as done.
The host advertises `eta.jobs`. An older reader can ignore the optional
stage on a thread, summary, agent or remote estimate.

## What the host counts

`jobHost.ts` supplies the evidence that `job.ts` can see at each reading.
A direct request or a review step means a review is due. A rule about
how to review a change does not by itself order a review. With no plan,
three closed siblings can supply the first-round rate. Otherwise the
host uses the project's past jobs and falls back to the wider group.
An explicit plan without review keeps the turn forecast until evidence
of a review arrives.

The build uses open build steps or the build phase. Whole-turn estimates
already include reviews, so the host leaves them out of this sum. It
adds the likely time for each read and its fixes, weighted by the chance
of reaching it, then adds landing once. The current read or fix uses its
elapsed time. A master reads on the wall clock. The thread works on its
own reads and on fixes.

At rest, `between.ts` keeps a build under Working while the master reviews
it. A named reviewer counts before the master replies. If this batch or job
has seen a master review or return, an active batch also gets a short wait.
The host uses the 90th percentile of up to 100 recent return times, with a
two-minute floor and a 15-minute cap. Desktop and phone read `job.between`.

`Rounds.onRound` teaches read and fix lengths. `Jobs.onEnd` teaches the
host how often a job has a review, who reviews it and how often another
read follows. A round can mean a short check, a test or a closing read.
A council limit alone cannot rule out those checks. The comparison
below also tries a separate count for scored passes with a cap and a
separate count for other checks.

`calib/job` learns the ratio of time left to the stage sum. Each stage
borrows from its own history. The host also checks work left against
similar lists. Sparse samples alone mark a forecast weak; a wide range
does not.
`Etas.jobMoveCause` gives the schedule a round result or a later
restatement with the thread's reason when available.

## The range

`job.ts` `ends` sets the range's two ends at the 10th and 90th points of
where past builds truly finished against this forecast at this stage.
Each job end teaches `calibUp/job/…/<band>` and `calibDown/job/…/<band>`
one sample a quarter: how far the shown time missed, on its own side
(work.ts `calibrate`). `ends` reads the parent levels, so the three
worked bands pool. It takes the nearest level with ten samples on the
two sides together. Each end leaves a tenth of past finishes beyond it;
a side's share of the misses sets how far out its end sits, as a
half-normal over that side's mean miss. A side with a tenth of the
misses or fewer puts its end on the time itself. With fewer than ten at
every level, `ends` falls back to the key's own spread at
±`JOB_RANGE_Z` (1.2816). Readers that turn a job's far end back into a
spread (`spreadOf`, the host's `queuedLength`) divide by the same z. The sum of each stage's worst case is
gone; it made ranges ten hours wide.

The host shows a weak forecast's range in the time's place only while it
is at most 90 minutes wide (estimate.ts `rangeShown`, `WEAK_RANGE_MAX`,
applied in `settle`). Past that, it clears `job.weak` before the wire,
so every surface shows one time and keeps the range in the hover. No
client changed: an older desktop or phone reads the cleared flag as
before, and an older host still sends `weak` with a wide range.

`fitJobs` fits the side keys in a second pass over the leaned model, so
they judge the time as the host shows it. `jobGuard.test.ts`
`rangeFailures` holds every cell of at least 30 builds to 70–92% held
and to a median `high/left` of 4 at the first reading, 3.5 at a quarter
and three quarters, and 3.3 at half. On the old code it fails eleven
cells: the old `high/left` ran 6.6 to 10.6 after the first reading. The guard is in sample: the
side keys are fitted on the same traces it scores, so it proves the
shape, not the hold on unseen weeks. The final week of the replay, run
long, held 73–86%.

## Progress

Divide the work so far across turns by that work plus the work left.
Leave out a master's read and off-clock waits. The clock stops between
turns. The usual floor protects progress until a move explains a fall.
A running job tops out at 99%. A turn end inside a build through landing
leaves the history open. Job acceptance closes the history and scores
the observations.

## Repeat the comparison

After exporting the [job fixture](etas-jobs.md#check-job-forecasts), run
these commands through the heavy queue from the checkout.

```sh
NODE_ENV=test .temp-code/bin/heavy node_modules/.bin/vite-node --config vitest.config.ts scripts/eta-job-evidence.ts
.temp-code/bin/heavy bun scripts/eta-job-replay.ts --compare --seed all
.temp-code/bin/heavy bun scripts/eta-job-replay.ts --ranges
```

The first command adds dated plan and round facts without prompts. The
second fits each model before the final seven days, compares both with
the recorded board and writes the all-round seed. Omit `--seed all` to
compare without writing. `--ranges` prints, for each mark, how often
the range held the real finish and the median `high/left` and `low/left`
(`jobReplay.ts` `rangeScore`) under a fresh fit; `--ranges --seed
committed` scores the committed seed instead. A replay reading cannot see a later verdict,
fix or sibling finish. The replay uses the recorded turn estimate when
the job model has no review to price. It keeps the old wait evidence
and cannot reconstruct every tick or message the host sent.

## December 17 replay

The 30 days end at 19:10 UTC. The fit stops on December 10 at 19:10 UTC.
It uses 631 reviewed implementation jobs with completed turns for round
costs and follow-up rates. The guard uses the same 2,105 job traces as
the original baseline. Of those, 286 builds have an opening forecast
and a landing or hold. The other scopes keep their recorded readings.

Each time column gives the median absolute miss in minutes. Ratio means
the opening forecast divided by the time left. Progress gives the
midpoint miss in percentage points.

| Builds | Model | First | 25% | Half | 75% | Last | Ratio | Progress |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| All 286 | Recorded | 30.07 | 18.51 | 12.28 | 6.74 | 6.26 | 0.94 | 33.38 |
| | All rounds | 26.51 | 18.17 | 11.96 | 6.77 | 6.26 | 0.96 | 15.00 |
| | Split | 25.78 | 17.91 | 11.96 | 6.69 | 6.26 | 0.98 | 15.00 |
| Reviewed 85 | Recorded | 49.80 | 28.04 | 20.31 | 12.07 | 13.20 | 0.57 | 20.34 |
| | All rounds | 32.17 | 25.11 | 19.96 | 10.14 | 11.04 | 0.68 | 14.00 |
| | Split | 34.28 | 25.11 | 19.96 | 10.14 | 11.07 | 0.68 | 13.50 |
| No round 201 | Recorded | 25.37 | 16.27 | 10.27 | 5.72 | 4.86 | 1.16 | 39.00 |
| | All rounds | 23.12 | 16.46 | 10.03 | 5.57 | 4.54 | 1.06 | 15.00 |
| | Split | 23.83 | 16.52 | 10.03 | 5.57 | 4.54 | 1.06 | 15.00 |

| Opening miss | Fit jobs | Recorded | All rounds | Split | Held out | Recorded | All rounds | Split |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| All | 129 | 43.35 | 29.39 | 29.07 | 157 | 24.04 | 23.12 | 23.71 |
| Reviewed | 41 | 51.32 | 32.40 | 32.40 | 44 | 47.59 | 31.22 | 35.16 |
| No round | 88 | 42.20 | 27.56 | 27.56 | 113 | 20.15 | 20.57 | 21.59 |

Count every read. On reviewed jobs that cut opening error by 2.11 minutes
against the split count and by 3.94 in the last week. Split did better
across all 286 openings. For self-review with a list, the host weighs the
turn time against the stage sum as a second estimate of the same finish.
It never adds the two. A scored pass ends review. Open tasks still help
time the work through landing. The range allows closing checks.
The host omits the council cap from the displayed count when the expected
number of reads exceeds it.

The fitted chance of another read after the first and second was 77.18%
and 78.57% for the thread, 51.43% and 62.50% for a master. The model
learns by project and ordinal through six, pooling later reads. Across
reviewers, the rates were 65.17% after passing, 90.15% one point short,
93.48% two or more short and 82.34% with no gap. In the split fit, the
thread's first two scored reads gave 81.14% and 65.98%, its unscored
reads 68.49% and 76.79%. Masters had 47.50% and 60.00% for unscored
reads and no observed repeat after their first scored read.

The reviewed opening miss exceeded the 24.90 target by 7.27 minutes.
The ratio fell short of 0.80, especially in the last week (0.62).
An early forecast often has no list or evidence of who will read the
work. A common rule covers both short checks and long reviews. Progress
missed the 11-point goal by four points. Other batch threads stayed at
48.31 points and agents at 20.00. Solo threads and masters had no midpoint
score. The separate 300-trace turn replay gave identical time and progress
cells.

### Late forecasts for reviewed builds

At 75%, 39 jobs showed landing, 14 review, 11 fixes, four a wait between
turns and three build. Ten used the turn estimate and four showed no time.
The 65% follow-up rate after a pass affected only the range. The first
model dropped the plan after a pass. Across 16 such readings the median
forecast ran 21.41 minutes short. For six jobs fixing a master's findings it
counted possible future reads too soon and ran long by a median 34.25
minutes. The host now uses the active fix list through landing and keeps
possible master reads in the time until a new wait starts. Since
December 19 the range comes from past misses instead (see The range).

| Reviewed jobs | Board 75% | Before | Now | Board last | Before | Now |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Fit 41 | 19.09 | 19.09 | 13.84 | 34.11 | 16.58 | 16.92 |
| Held out 44 | 6.47 | 15.73 | 8.30 | 4.69 | 7.90 | 8.42 |
| All 85 | 12.07 | 18.38 | 10.14 | 13.20 | 10.03 | 11.04 |

Both late readings still trail the board in the held-out week. Opening
errors and all no-round cells stayed the same. The guard now checks
`lands-reviewed` on its own and rejects any loss against the recorded
board at 75% or last across the 85 jobs, even after baseline updates.

### Nine returned builds

Master `674cced4-8fbd-42a8-b18c-4b29cfa6b9be` had nine multi-turn builds
among the first 31 clean build turns from 12:00 UTC on December 17.
The earlier baseline kept a 15.0-minute median board estimate. Old board
entries expire, so the replay uses the first surviving history or sample
in the fixed traces. The last turn can follow a landing or end before it.

| Build | Replay first | Job forecast | To landing | To last turn |
| --- | ---: | ---: | ---: | ---: |
| Remove the box catalog | 12.9 | 31.9 | 30.7 | 32.0 |
| Build the real-data proof rig | 34.7 | 32.7 | 37.6 | 71.0 |
| Old app, checks removed | 32.2 | 31.2 | 31.8 | 32.0 |
| Two roots at launch | 19.2 | 32.2 | 49.4 | 49.6 |
| Placement knows Work | 34.6 | 32.6 | 27.8 | 27.9 |
| Tab order and favourites, synced | 17.0 | 32.0 | 53.5 | 71.9 |
| One home for a job | 34.8 | 32.8 | 60.5 | 44.5 |
| One identity for a workspace | 32.2 | 31.2 | 22.8 | 22.9 |
| Combine a job with code | 17.2 | 32.2 | 46.6 | 72.2 |
| Median | 32.2 | 32.2 | 37.6 | 44.5 |

## December 19 replay: the range

The same fixture, model fitted before December 10, 19:10 UTC, scoring
every build that lands. "Held" is the share whose real finish fell in
the range; `high/left` is the median far end over the time left.

| Builds | Mark | Jobs | Held before | Held now | high/left before | high/left now |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| All | First | 195 | 78% | 73% | 3.70 | 3.93 |
| All | Quarter | 77 | 86% | 74% | 6.78 | 3.29 |
| All | Half | 88 | 89% | 73% | 8.22 | 3.14 |
| All | Three quarters | 95 | 91% | 78% | 10.10 | 3.25 |
| Reviewed | First | 72 | 94% | 86% | 5.06 | 3.50 |
| Reviewed | Quarter | 50 | 96% | 80% | 6.64 | 3.32 |
| Reviewed | Half | 63 | 95% | 81% | 7.98 | 3.19 |
| Reviewed | Three quarters | 71 | 96% | 85% | 10.58 | 3.32 |

Held falls a little short of 75% across all builds because the final
week ran longer than the fit (truth over time left 1.21 to 1.74). Half
sits at 3.14 against a goal of 3; a narrower far end lost more held than
it gained. The time itself is unchanged: the job guard's misses and the
batch replay's finish (first, halfway and last) are the same before and
after. The middle runs short (truth over time left 1.19 to 1.90) only in
the held-out week and among reviewed builds; a looser correction did not
move it, so it stays as it was.

