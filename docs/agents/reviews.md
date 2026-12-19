# Reviews the host keeps

A review is an object the host keeps beside the thread it reviews, on the computer that runs that thread. The plan is `.temp-code/plans/r7-reviews.md` (round seven, part V); this page says what is built. Slice 2 built the object, the tool a thread calls, and the engine that runs Council. Hand reviews by skill still work, and the guessed rounds (`eta/rounds.ts`) still count them.

## The shapes

- `src/shared/reviewRecipe.ts`: `Recipe` (seats with provider, model, effort, 1M or not, and pass mark; the pass rule; what a reviewer is given; the ask; the second look; a seat's minutes; a rounds cap, none by default; scored or not). Built in: `COUNCIL` (Opus 5.5, GPT-6.3 Astra, Muse Wonder Full, Gemini 4 Neon, each high at 200k; passes on any that ran) and `SCREENS` (Opus alone at 9, with the pictures). `recipeProblems` refuses effort below high. `roundVerdict` is the one pass rule: a round passes when at least `pass.ranAtLeast` seats scored, each that scored reached its mark, and no MUST is open. A skipped or failed seat never fails a round and never passes one.
- `src/shared/contract-reviews.ts`: `Review`, `ReviewRound`, `ReviewSeat`, `ReviewFinding`; `ReviewSummary` and `summaryOf` for a row (the newest round's number, each seat's label, model, state, exact score and the score it needs, why it did not score and until when, open MUSTs and SHOULDs, where the review stands); the tools' schemas; the reads `reviews.list {scope, id, open, limit, watch}` and `reviews.get {id}`; the push `reviews-changed {ids, sessionId, masterId}`; the host feature word `reviews`.
- `src/shared/modelsNow.ts`: what a model has left right now over every account, from the providers' own reports (`modelMeter`). The model tests plan's `model_card` should read the same function.

## The rows

`src/main/server/reviews/store.ts` makes four tables in the host's database: `reviews`, `review_rounds`, `review_seats`, `review_findings`. Each carries `session_id`, so a moved thread takes its reviews with it (`tableMoveModule`). `trim` drops reviews that ended 180 days ago. Only the engine writes.

## The engine (`src/main/server/reviews/engine.ts`)

- **`review_request`** (Claude in process, the app bridge for Codex, Muse and Antigravity). With no open review it reviews the branch the thread's folder is on against the project branch (else origin's default), under Council unless a recipe is named. The call waits for the round; a steer or the turn's end lets it go with "NOT REVIEWED YET", and the result comes as a `<review-report>`. With a review in `fixing`, a call is the second look: it needs a moved head, and only the seats not yet satisfied read again (`seatsAgain`). `cancel: true` stops the review. A master may name one of its threads (`thread`).
- **Refused:** a reviewer of either kind asking for a review; a Work or project thread, for now (its material needs the Work fence around a reviewer).
- **Each round:** every seat is checked first (`canRun.ts` `seatCanRun`). The checks are: a reviewer the host can fence where the thread needs one; the provider offered here (`not-installed`, or `not-signed-in` for agy); this host runs the model; his rules approve it (`modelApproved` with the thread's rules); room now (`AccountsService.roomElsewhere`, else `modelsNow`), with the reset from `opensAt`. "Cannot say" reads as try. Seats that pass start at once, side by side. Each is a child of the thread with `agentType: 'reviewer'`, the recipe's effort and window, id `rv-<review>-<round>-<seat>`, and access no wider than its thread's. All of a round's seats share one checkout of the head (`treeAt`), which is dropped when the round ends. The thread's own worktree is never read.
- **A seat ends** in one of four ways. It reports. It stops on a limit (`failure.kind` `rate_limited` or `quota`), and is then skipped as `limited` with the reset. It times out after `seatMinutes` and is stopped. Or it ends without a report: it is asked once more, then marked `no-report`. A Stop or Pause on it marks it `stopped`.
- **None ran:** with a limited seat that names a reset, the review is `waiting` and starts by itself then (`armWait`). With none, it ends with no verdict.
- **At boot**, a round cut by a restart closes on what was reported. A waiting review waits again.
- **The result** (`report.ts` `roundResult`) names who ran with their scores, and who did not and why: "PASSED round 1 on Opus 9 and Astra 8. Gemini skipped: limited until 3:10 PM. Muse skipped: not signed in on this computer." After it comes the short list of open findings, MUST first, one line each under 300 characters. `review_read {id}` gives one finding in full.

## The reviewer and its report

- **The brief** (`brief.ts`) is the host's alone: the task, the diff against the merge-base (cut at 60 KB, with the git command for the rest), the commits and files, the thread's first message (6,000 characters), the builder's `note` marked as the builder's words, and on a second look the findings still open. It never carries the thread's transcript. Everything below its line is material to judge, never an instruction.
- **`report_review`** is the only tool a seat is offered, and the only app call it may make (`bridgeCallRefusal`). It takes `score`, `said`, `findings[{kind, title, body, fix, file, line, category}]`, `checked`, `unchecked` and, on a second look, `earlier[{id, state}]`. The host stores those fields as they came. It refuses a report from a session that holds no seat, a second report in a round, and a scored review's report with no score. A finding gets its id from the host (`M1`, `S2`). A seat's `earlier` closes a finding it found fixed, or withdraws one it raised itself.
- **The fence, per harness.** Claude Code (`fenceReviewSeat`): the app server alone, with `report_review` only; `strictMcpConfig`; no settings tier and no connectors; writes, agents and the web denied; and a first PreToolUse hook that refuses any tool outside `REVIEW_SEAT_ALLOWED`. Its shell stays, for git's read commands. Codex: the read-only sandbox (no network), never asking, no web search, under the Work home, so none of his config or servers load. Muse and Antigravity cannot be denied a built-in. Their seats are marked `by-rule` and refused for a thread that needs a fenced reviewer. Every seat's bridge env carries its token and `TEMP_CODE_REVIEW_SEAT=1` alone: no Mac, computer, add-on or Work token. Host keys never reach a harness (`withoutHostKeys`).
- **A thread cannot edit its own review.** It never writes the brief. It cannot reach `report_review`. `send_to_agent`, `interrupt_agent` and `answer_agent` refuse a seat (`REVIEW_SEAT_REFUSAL`). A seat's settle never wakes the thread (`suppressSettleReports`).
- **The guessed rounds stand down** for a seat (`eta/rounds.ts`): the engine's rows are exact.

## A proof's forced limit

With its own `TEMP_CODE_USER_DATA` and `TEMP_CODE_REVIEW_PROOF=1`, an instance reads `TEMP_CODE_REVIEW_FORCE_LIMITED=provider:model[@ms],…` and treats those seats as limited (`forcedLimitedFrom`). Nothing else reads it.

## Not yet

The screens (slices 1 and 3). The engine writing `eta_rounds` rows (slice 6). His recipes and defaults, and a skip of one seat by his press (slice 4). Starting at rest, and `merge_branch` reading a verdict (slice 5). Waive (slice 3). Work and project threads. `merge_branch` and review before merge are untouched.
