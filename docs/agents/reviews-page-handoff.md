# Reviews: the Reviews page and reviews over time (hand-off)

Branch `r7-reviews-page`, built on this Mac. Base: the engine branch (`reviews-the-review-and-council` at 6829db4dc) with
the live status branch (`reviews-live-status-from-what-is` at 8a6e594ed) merged in; both are unlanded and in fix rounds.
Not landed: it waits for the master's Opus council. Typecheck and guards: left to landing (the owner's rule of this
evening; `merge_branch` runs the typecheck). The last commit holds `.handoff-pictures/` alone: drop it before landing.

## What changed

**The merge of the two siblings** (commit b8578c7af). The engine's `contract-reviews.ts` is the base. The status
branch's own shapes now live in it under new names: `SummarySeat` (a summary's seat), `SummaryRound` (a round as a
window draws it, from either source) and `ReviewDetail` (a summary with its rounds); the status code imports them under
its old local names, so neither sibling's diff grows. `ReviewSummary` gains `masterId?`; `summaryOf` fills it.
`reviews.list` takes both branches' params (`open`, `live`, `detail`, `limit`, `watch`) and the scope `all` (the status
branch's `host` became `all`). One route answers it: `joinReviews` (reviews/list.ts) puts the engine's kept reviews
beside the ones read back from `eta_rounds`, a thread with a kept review read from it alone; the watch pushes on both
sources. `reviewWords` counts a kept review's open findings where the rounds have a bare count. CLAUDE.md's two review
entries are one. docs/agents/reviews.md holds both accounts.

**The history read.** `reviews.list {history: true}` reads archived threads too and adds each review's build
(`ReviewBuild`: `title`, `builder`, a kept review's `workKind`); `days` sets the window (to 180). Pure sums in
`src/shared/reviewHistory.ts`: open against over (a review stopped at its cap counts as now: it waits on him), how
long each took, a build's scores across its rounds (`scoreTrail`: "Opus 6 → 8 → 9, Astra no score → 9"), the period's
sentence, and the tables by kind of review, by reviewer (first and last score, read time, skips, mean score by week)
and by builder. A score never heard is left out of every mean and reads "No score"; nothing is filled in.

**The ETA tie.** Each round the engine keeps is written to `eta_rounds` as it moves, exact, with a new `review_id`
column (reviews/toRounds.ts; `Rounds.kept`; written on the engine's `changed` in index.ts). A kept review now counts
as a reviewed job (jobHost.ts), a master's review wait (`eta_waits` kind `review`) and a round's read and fix times,
as a read-back round does. The engine's handoff had left this for slice 6. `Rounds.save` now binds its columns in one
fixed order, since rows of two shapes reach the one prepared statement. A round no seat ran is left out. The page says
an open review's round against its kind's usual rounds to pass ("Round 2 of about 3").

**The page** (One Docket only; Classic imports nothing of it). Pages lists **Reviews** in the workspace's group while
the page is mounted (`projectPages`, features/reviews/door.ts). It covers the frame as Away history does
(ReviewsPage.tsx: Back and the workspace's name in a 40px header; "Reviews" in the top row as the way back from a
thread it opened). It asks every computer holding a copy of the workspace, its job and linked repos, for 90 days and
joins them (workspaceReviews.ts), re-reading a host on its `reviews-changed` push at most once a second.
ReviewsView.tsx, a 672px column: **Now**; **Last 30 days**, one sentence with **By model and kind**; **Earlier**, 50
at a time. A row: the title; the state in the status vocabulary (amber only at the cap, red where no reviewer ran)
with the scores across rounds; on the right the rounds and how long it took, under them when it ended or how long so
far. Under 30rem the right column stacks under the status as one line. A press opens the thread with its panel on
Review. Bones from a sample; "No reviews yet"; a computer that did not answer is one red line with Retry.
OverTime.tsx is the dialog: four plain tables (by kind, by reviewer, scores by week, by builder). No chart: DESIGN.md
and impeccable's floor refuse sparklines, so a model's scores over time are a row of weekly means.

## Files

- Host: src/main/server/reviews/{list,toRounds}.ts, eta/rounds.ts (`review_id`, `kept`, fixed column order),
  index.ts (route, watch, the forecast writer, archived threads for history).
- Shared: contract-reviews.ts (merged; `SummaryRound`, `ReviewDetail`, `ReviewBuild`, `roundsOf`, list params),
  reviewHistory.ts, reviewWords.ts (one helper).
- Window: oneDocket/features/reviews/{ReviewsPage,ReviewsView,OverTime,workspaceReviews,door,entry}.tsx/ts,
  reviews.css, ReviewsPage.preview.tsx; ports/index.ts (slot `reviewsPage`), frame/Frame.tsx (the slot),
  pages/directory.ts and useDirectory.ts (the row and its press); ReviewSection.tsx exports `markOf`.
- Docs: reviews.md ("The Reviews page and reviews over time"), etas.md (one paragraph), DESIGN.md (one sentence under
  One Docket), CLAUDE.md (the one Reviews entry).

## What I proved

- Tests, all passing: `reviewHistory.test.ts` (8), `reviews/list.test.ts` (6: the history read, archived builds, the
  join, the window), `reviews/toRounds.test.ts` (2: the exact mapping; written once, moved as the review moves,
  heard by the forecast's listeners), `ReviewsView.dom.test.tsx` (4: rows, opening, empty, bones, a failed computer,
  state marks, no score, the tables), `pages/project.test.ts` (Reviews listed only with a page mounted), and the
  siblings' touched tests after the merge: every `reviews/*` test, `eta/rounds`, `eta/waits`, `reviewWords`,
  `ReviewSection.dom`. Both typechecks were clean once after the merge and once after the page (before the owner's
  new rule), not since the docs and the narrow layout.
- Pictures from `bun scripts/ui-preview.ts` at 1440 and 390, dark and light, on made-up reviews:
  `.handoff-pictures/` Many, None, InFlight, Failed (no reviewer ran, a score never heard, a computer that did not
  answer), LongNames, Loading, ByModelAndKind. The impeccable detector found nothing.

## What I did not prove

- Nothing on real data, and no window: no dev instance ran here. The door, the cover, the way back and the panel
  opening on Review are proved by reading and by the Away history pattern they copy, not driven.
- A live `reviews-changed` re-read, and the join across two computers, are untested beyond the pure parts.
- At 390 the dialog's tables scroll sideways inside the kit's Table, with no fade at the cut edge.
- The engine's own fix rounds will move both bases; this branch must rebase onto them (and take origin/master's
  16 KB CLAUDE.md whole, folding in the one Reviews line).

## For the master's proof on his data (box, proof kit)

Picture: Pages open in a workspace with reviews, showing **Reviews** in its group; the page at 1440 and 390 on a
workspace with recent reviews (Now, the sentence, Earlier); a row pressed, landing on its thread with the panel on
Review and "Reviews" in the top row; Back to the page; **By model and kind** open. Check one sentence and one row by
hand against `eta_rounds` read-only (the rounds' scores, the review's rounds, how long it took).

## Decisions (each recorded with note_decision)

- Merge on the engine's contract, the status shapes renamed beside it.
- The sums are computed in the window from the joined rows (pure, shared), not as a host `reviews.stats`: a mean
  cannot be joined across computers, rows can, and the same code serves both sources.
- "Kind" groups by the kind of review (recipe or who read it), known for every review; kind of work exists only on
  kept reviews and is carried for later.
- A review stopped at its cap is listed under Now.
- Scores over time as weekly means in a table, not a chart.
- The engine's rounds feed `eta_rounds` here, since this slice owns the tie into ETAs.

## Fixes after review

Opus council round 1: 7/10. Each fix has a test. Typecheck and guards: left to landing. Touched tests, all passing:
`reviewHistory.test.ts` (8), `reviews/toRounds.test.ts` (4), `reviews/list.test.ts` (6), `eta/rounds.test.ts` (18),
`ReviewsView.dom.test.tsx` (6), `ReviewSection.dom.test.tsx` (6). Pictures reshot (last commit, drop before landing).

- **M1. At cap is the engine's end, not a Stop.** `atCap` is now `state === 'ended' && cap && round >= cap && verdict
  === 'not-yet'`, used by the split (Now), the state mark (amber "At cap", the one amber word) and the period's sums
  ("1 ended at the cap"). `stopped` (a Stop press) is a plain "Stopped" under Earlier. Fixtures and tests build the
  engine's shape; a test holds a Stop press, an end with no reviewer and an end before the cap out of Now.
- **M2. No double count.** The read-back of hand-made rounds (reviews/list.ts, both of its reads) takes only rows
  with `review_id IS NULL`. Test: a kept review's rounds written to `eta_rounds` list nothing from the read-back, for a
  workspace and for `all`.
- **M3. A round with no reviewer closes.** `recordKept` writes each round that ran and closes, through
  `Rounds.closeKept`, a row written while a round read that then ended none-ran (at its `readEndedAt`). A none-ran
  round that never read writes nothing. Test: open, then closed with its time, and nothing new.
- **M4. Narrow over-time tables.** Under 36rem of the dialog: By kind keeps First score and Rounds to pass; By
  reviewer keeps Last score; By builder keeps First score and Rounds to pass; Scores by week keeps the newest two
  weeks. Weeks are newest first at every width. The dialog no longer scrolls sideways. Picture:
  `ByModelAndKind[.light].390`.
- **Weekly means.** Each review counts once a week, by the score the reviewer gave in its last scored round, in that
  round's week; later rounds no longer weigh more. Test updated to say so.
- **A reviewer that never scored** has no row in Scores by week (its skips stay in By reviewer).
- **Redraws.** A host's new answer keeps the object of every review that did not move (`keptRows`), rows are
  `memo`ed with one stable open function, so a push redraws only the rows it changed. Test on `keptRows`.
- **Retry in place.** `watchWorkspaceReviews` returns `{stop, retry}`; Retry asks only the hosts that failed again,
  and every row stays on the page while they read.

## Fixes after review, round 2

Second look: 8/10, one MUST left. Typecheck and guards: left to landing.

- **M2. The forecast no longer counts a kept round twice.** While the engine has an open review of a thread
  (`engineReviewing` in reviews/seats.ts, set by the host to `reviewStore.openFor`), eta/rounds.ts writes nothing of
  its own for that thread: no round, score hint or cap from its status line, no round from its own helpers
  (`assign`), and no master's read on its return (`returned`). A round it guessed from the status line before the
  engine began gives way to the engine's exact row when `Rounds.kept` writes it. Tests in `eta/rounds.test.ts`, both
  orders: the status line and a helper after the engine began leave one row, the engine's; a status-line round before
  it is replaced by the engine's.
- **Rebased** onto origin/r7-reviews-status (ee3936fcb, on the engine at 4def09734). The status build now answers
  `reviews.list` with summaries and `reviews.view` for one thread, so the page reads a new host method of its own,
  `reviews.history {workspaceId, days?, limit?}` (server/reviews/history.ts, shared/contract-reviewHistory.ts, host
  feature `reviews.history`), from the kept reviews (`viewOf`) and the recorded rounds (`listReviews` with `archived`,
  `days` and `limit`, and `review_id IS NULL`). The page's types are the status build's `ReviewRoundView` and
  `ReviewSeatView`. CLAUDE.md is master's, with the page named in its Reviews entry; index-names.md has its line.
- Touched tests, all passing: `eta/rounds`, `eta/waits`, `reviews/{history,list,toRounds,fromRounds,engine,store}`,
  `reviewHistory`, `ReviewsView.dom`, `ReviewSection.dom`, `pages/project`.
