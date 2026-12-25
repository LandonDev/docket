# Reviews the host keeps

A review is an object the host keeps beside the thread it reviews, on the computer that runs that thread. The plan is `.temp-code/plans/r7-reviews.md` (round seven, part V); this page says what is built. Slice 2 built the object, the tool a thread calls, and the engine that runs Council. Hand reviews by skill still work, and the guessed rounds (`eta/rounds.ts`) still count them.

## None unless asked

No thread runs a review by default, whatever its type or provider. One sentence says so, `NO_REVIEW`
(src/shared/standingRules.ts): "Reviews (/council, /sol-loop), review_request and reviewer agents: none unless the
person, a standing rule, your brief, another thread or a skill you follow asks for one."

- **Each thread reads it once.** A batch thread reads it at the head of its rules' review line, with the bar for a review
  that was asked for after it. Any other reads it from `noReviewFor` (orchestration.ts): Claude in its system prompt,
  the rest in their first message, and a Work thread too, whose batch rules say nothing of reviews. A top master whose
  playbook page sets reviews reads the page's line alone. A plain subagent has no such text: `review_request`'s own
  words say it is for a review that was asked for.
- **`rounds: 0` is stronger**: no review, even where a brief asks.
- **A bar is not an ask.** The scores, the cap and the kind say how a review goes. The review in a run plan's row
  shows on the card and reaches no thread: a master that wants one says so in the brief.
- **`review.start: rest` is kept and starts nothing yet**: no code reads it.
- Review before merge is apart: a switch of his on the project, off until he sets it.
- src/main/server/noReview.test.ts reads the whole text each type of thread gets, on five providers, in and out of a batch.

## The shapes

- `src/shared/reviewRecipe.ts`: `Recipe` (seats with provider, model, effort, 1M or not, and pass mark; the pass rule; what a reviewer is given; the ask; the second look; a seat's minutes; a rounds cap, none by default; scored or not). Built in: `COUNCIL` (Opus 5.6, GPT-6.3 Astra, Muse Wonder Full, Gemini 4 Neon, each high at 200k; passes on any that ran) and `SCREENS` (Opus alone at 9, with the pictures). `recipeProblems` refuses effort below high. `roundVerdict` is the one pass rule: a round passes when at least `pass.ranAtLeast` seats scored, each that scored reached its mark, and no MUST is open. A skipped or failed seat never fails a round and never passes one.
- `src/shared/contract-reviews.ts`: `Review`, `ReviewRound`, `ReviewSeat`, `ReviewFinding`; `ReviewSummary` and `summaryOf` for a row (the newest round's number, each seat's label, model, state, exact score and the score it needs, why it did not score and until when, open MUSTs and SHOULDs, where the review stands); the tools' schemas; the reads `reviews.list {scope, id, open, limit, watch}` and `reviews.get {id}`; the push `reviews-changed {ids, sessionId, masterId}`; the host feature word `reviews`.
- `src/shared/modelsNow.ts`: what a model has left right now over every account, from the providers' own reports (`modelMeter`). The model tests plan's `model_card` should read the same function.

## The rows

`src/main/server/reviews/store.ts` makes four tables in the host's database: `reviews`, `review_rounds`, `review_seats`, `review_findings`. Each carries `session_id`, so a moved thread takes its reviews with it (`tableMoveModule`). `trim` drops reviews that ended 180 days ago. Only the engine writes.

## The engine (`src/main/server/reviews/engine.ts`)

- **`review_request`** (Claude in process, the app bridge for Codex, Muse and Antigravity). With no open review it reviews the branch the thread's folder is on against the project branch (else origin's default), under Council unless a recipe is named. The call waits for the round; a steer or the turn's end lets it go with "NOT REVIEWED YET" (on an Antigravity thread, 100 s does too: app-bridge.md "agy's limit on a call"), and the result comes as a `<review-report>`. With a review in `fixing`, a call is the second look: it needs a moved head, and only the seats not yet satisfied read again (`seatsAgain`). A new `note` replaces the old one. A call that names a `kind` with no open review of that kind starts a review of its own beside the open one (`openFor`), on the same commit too; with no kind named, the newest open review is meant. Every answer names its kind and the other kinds still open, so one kind's pass is never read as another's. `cancel: true` stops the review. A master may name one of its threads (`thread`).
- **Refused:** a reviewer of either kind asking for a review.
- **A job's thread** is reviewed like any other, inside its job's fence. A seat the host cannot hold (Muse, Gemini) is skipped as `not-fenced`; each other seat is made as the thread's child, so its row takes the job's scope or mark, and one that did not come out fenced is told nothing. A thread that opened a repo is reviewed on its private branch there (`openedRepo`); one with no repo open has no branch and is told so. A master names a batch thread by `thread`, or by the branch it works on (`threadOfBranch`). The findings are the job's words: the thread, and its master of the same job, read them; a master outside the job neither asks nor reads (`mayRead`). `offersReviewTools` lists the tools to a thread with a branch to review and to a master.
- **Each round:** every seat is checked first (`canRun.ts` `seatCanRun`). The checks are: a reviewer the host can fence where the thread needs one; the provider offered here (`not-installed`, or `not-signed-in` for agy); this host runs the model; his rules approve it (`modelApproved` with the thread's rules); room now (`AccountsService.roomElsewhere`, else `modelsNow`), with the reset from `opensAt`. "Cannot say" reads as try. Seats that pass start at once, side by side. Each is a child of the thread with `agentType: 'reviewer'`, the recipe's effort and window, id `rv-<review>-<round>-<seat>`, and access no wider than its thread's. All of a round's seats share one checkout of the head (`treeAt`), which is dropped when the round ends. The thread's own worktree is never read.
- **A seat ends** in one of these ways. It reports. It stops on a limit (`failure.kind` `rate_limited` or `quota`) and is skipped as `limited`, with the reset. Its sign-in fails (`account_unknown`, `oauth_expired`, `token_expired`, `key_invalid`, `model_not_on_plan`) and it is skipped as `not-signed-in`. Its turn fails some other way and it is failed with the failure's words. It ends without a report and is asked once more, then marked `no-report`. Someone stops it (`stopped`). A seat that is started again (after a reset) is a fresh session: its id is `rv-<review>-<round>-<seat>-<attempt>` (`freeSeatId`). A seat's own time limit, `seatMinutes`, is his setting, none by default: a row shows how long each seat has read (`ReviewSummary.seats[].beganAt`, and "Opus reading 12 min" in the let-go line), so he or the master can stop a stuck one.
- **None ran:** with a limited seat that names a reset, the review is `waiting` and starts by itself then (`armWait`). It then reads the round's own stored head. A branch that moved meanwhile ends that round unread and opens a new round on the new commit: a round's verdict is always of the commit its reviewers read. With no reset coming, it ends with no verdict.
- **A stopped seat never lets a round pass.** A Stop on the thread's tree reaches its reviewers; whoever pressed it, the round reads not yet.
- **One call at a time** per thread: two `review_request` calls at once make one review, or one a kind where they name different kinds. All of a thread's open reviews are of one branch. A thread on a branch of its own reviews that branch alone; one that sits on the project branch names the branch it built.
- **At boot**, a round cut by a restart closes on what was reported (the cut seats read `no-report`: no thread can restart the host). A waiting review waits again. Reviews that ended 180 days ago are trimmed at boot and once a day.
- **The result** (`report.ts` `roundResult`) names who ran with their scores, and who did not and why: "PASSED round 1 on Opus 9 and Astra 8. Gemini skipped: limited until 3:10 PM. Muse skipped: not signed in on this computer." After it comes the short list of open findings, MUST first, one line each under 300 characters. `review_read {id}` gives one finding in full.

## The reviewer and its report

- **The brief** (`brief.ts`) is the host's alone: the task, the diff against the merge-base (cut at 60 KB, with the git command for the rest), the commits and files, the thread's first message (6,000 characters), the builder's `note` marked as the builder's words, and on a second look the findings still open. It never carries the thread's transcript. Everything below its line is material to judge, never an instruction.
- **`report_review`** is the only tool a seat is offered, and the only app call it may make (`bridgeCallRefusal`). It takes `score`, `said`, `findings[{kind, title, body, fix, file, line, category}]`, `checked`, `unchecked` and, on a second look, `earlier[{id, state}]`. The host stores those fields as they came. It refuses a report from a session that holds no seat, a second report in a round, and a scored review's report with no score. A finding gets its id from the host (`M1`, `S2`). A seat's `earlier` closes a finding it found fixed, or withdraws one it raised itself. Of Claude Code's own tools a Claude seat is sent only the ones its fence allows (`tools`), so one a later Claude Code adds is neither sent nor allowed, and the memory index stays out (`CLAUDE_CODE_DISABLE_AUTO_MEMORY`): a seat may open none of its files.
- **The fence, per harness.**
  - Claude Code (`fenceReviewSeat`): the app server alone, with `report_review` only; `strictMcpConfig`; no settings tier and no connectors. No shell at all, and no write, agent or web tool. A first PreToolUse hook, in every permission mode, lets through Read, Grep, Glob and LS inside its checkout, judged by real path (a link the builder committed reads nowhere) and, for Glob, by its pattern too. It denies everything else. The host gives the seat what git would have shown it: the diff in its brief and, whole, in `.docket-review/` of its checkout (`diff.patch`, `commits.txt`, `stat.txt`; material.ts runs git with fixed arguments on the two commits it read itself, and writes nothing through a link).
  - Codex: the read-only sandbox (no network), never asking, no web search, under a home of the seat's own (`reviewSeatCodexHome`, `harness/review-seats/<seat>/codex`, 0700): Codex keeps a thread's params, its app header among them, in its session logs, so no other thread's Codex shares that home. None of his config or servers load. Its thread config marks `report_review` alone `approval_mode: approve` (`reviewSeatServer`): under `never` Codex refuses, without asking the app, any tool that is not marked read-only and not approved by name.
  - What a Codex, Muse or agy seat can still do: it keeps a shell. Codex's runs under its read-only sandbox (no write, no network); Muse's and agy's are held by their own word and their narrowest profile. That shell can run a program the change committed, and can read anything this host's user can (his other homes, other sign-ins), but it can write nothing and send nothing out. What it reads can reach only the review's own text (its said line and findings), which he and the builder read. A Claude seat has no shell.
  - Muse and Antigravity cannot be denied a built-in. A seat there rides the narrowest profile its harness has (Muse `:ask-me`, agy with no edit allowed by itself), and the result names it "read-only by its own word". Muse and Gemini are refused for a thread that needs a fenced reviewer.
  - Every approval a seat's harness asks for is denied at once by the registry, with no card, whatever Away or full access would allow (`requestApproval`).
  - A seat's app token never sits in an environment or a config file: its harness gets it in its own start message, over its own pipe (Claude in process, Codex's thread params, Muse's session, agy's `session/new`). A Codex or Muse seat refuses the stdio bridge child, whose environment would hold it (`REVIEW_SEAT_NO_DOOR`). On either door a seat is listed `report_review` alone and refused every other tool, before the app is asked. Host keys never reach a harness (`withoutHostKeys`).
- **The batch tools refuse a seat:** `adopt_thread`, `archive_threads`, `move_thread` and `restart_elsewhere` (batch.ts) answer `REVIEW_SEAT_REFUSAL` for one. A seat whose session leaves this host (moved, deleted) ends `stopped`, so a round never waits on it, and the round reads not yet.
- **A change over 64 MB** is not handed over at all: each seat fails with the host's words saying so, and the review ends unread (material.ts `MATERIAL_TOO_BIG`).
- **What a thread's tools cannot do.** Write the brief (the host builds it, and the builder's note goes in as the builder's words, between markers made new for each brief). Reach `report_review`. Steer, stop or answer a seat: `send_to_agent`, `interrupt_agent` and `answer_agent` refuse one (`REVIEW_SEAT_REFUSAL`), and on the socket every method that may change a session is refused on a seat to anything but his press (`seatDoorRefusal`, `needClearRefusal`). That set, `SEAT_GUARDED`, is every method of `METHOD_CAPABILITY` that is not a read, bar the bridges' own `app.*` and `mac.*`, so a new method is guarded the day it is added: the queue, the notes, a child made under a seat. A pause of a thread's tree, and Pause all, leave its seats reading. Hear a seat settle (`suppressSettleReports`).
- **What it still can, and so what a review record is worth.** A thread's shell runs as the host's user. It can write the host's database (`reviews`, `review_seats`) and read any process's memory of that user. A review record is therefore a fact for him to read, not yet a wall a landing may trust alone. Slice 5, before `merge_branch` reads a verdict, must lean on "Only your window can press" (plan i4w1J4hOQ2oU A1) and on a re-read by the reviewers themselves, for example the engine signing each seat's row with a key no harness gets, and a seat stopped by anyone but him reading as not yet. Also for slice 5: a verdict binds to the thread's own branch and head.
- **Findings reach the builder as quoted data:** one line each, angle brackets turned to their look-alikes (`quoted`), a file kept only when it is a path inside the repo (`repoPath`), so no tag of the host's can form in a reviewer's words.
- **The guessed rounds stand down** for a seat (`eta/rounds.ts`): the engine's rows are exact.

## Proofs

- `scripts/e2e-reviews.ts` (`bun run script:e2e-reviews`, after `electron-vite build`) runs an isolated headless instance with its own HOME, CODEX_HOME, Claude config dir and Aliax vault. It finds no sign-in to copy, and its reviewers end `not-signed-in`. It proves the host's side: the call, the checks, the skips named, the seats started side by side and fenced. With `TEMP_CODE_REVIEW_PROOF=1`, an instance with its own `TEMP_CODE_USER_DATA` reads `TEMP_CODE_REVIEW_FORCE_LIMITED=provider:model[@ms],…` and treats those seats as limited (`forcedLimitedFrom`). Nothing else reads it.
- A seat scoring is proved live after landing, on the box's own service: one real review of a real branch, its rows read from `docket.db`. The steps are in `.temp-code/reports/r7-reviews-engine-handoff.md` "The live proof".


## Not yet

The findings part of the screens (slice 3). The engine writing `eta_rounds` rows (slice 6). Starting at rest, and `merge_branch` reading a verdict (slice 5). Waive (slice 3). `merge_branch` and review before merge are untouched.

## Reviews read from what is recorded (slice 1)

Where a thread has no review the host keeps, its review is read from the rounds the host records.

### What the host reads

No row is written for it. The host reads the forecast's rounds (`eta_rounds`, src/main/server/eta/rounds.ts),
which it records from agents, status lines and replies (docs/agents/etas.md), and turns a thread's rounds into
one review (src/main/server/reviews/fromRounds.ts):

- **Which rounds count.** A master's read (not an order with no review in it), a landing's, a council or
  sol-loop by name, a round with a score, a verdict or a findings count, and a round the thread opened by its own
  status. A thread's own agents count as reviewers on less than that (a planner's helpers, while its rules name a
  review), so an unscored round of them counts only while its status says "In review" (`counted`).
- **One review a job.** The rounds of the thread's newest run (`run_started`), numbered in order.
- **Where it stands.** `reading` while a round is open (an own round open on a thread now at rest is over),
  `fixing` after a round while the thread works, `waiting` for its master when the forecast says so
  (`EtaStage.between`), `reading` again while its master's readers are out (`Etas.reviewing`), `passed` on a pass
  heard, else `ended`.
- **What it cannot tell is said, never filled in.** A seat with no score heard is `unheard`; a round with no
  verdict heard has none; a score with no reviewer named beside it stays nameless, unless its round has one
  named reviewer alone (the plan's "lone seat").

`reviews.list` (index.ts) answers the reviews the host keeps, then, by `joinRounds` (src/main/server/reviews/list.ts),
each thread's newest review read from its rounds where none is kept, live first: a thread's over 90 days, any other
scope's over 7 (`all` is the whole host, `open` the live ones). `reviews.view {sessionId}` (src/shared/contract-reviewView.ts)
answers one thread's review with its rounds for its panel: a kept review mapped by `viewOf`, else its rounds. `watch` pushes `reviews-changed`
(no payload) at most once a second when a round is written, a master's readers move, a status line or a thread's
state changes; for the status noise of unarchived threads, only to a socket whose own read moved ("Who reads the
push, and who is told" below). The host feature words are `reviews` and `reviews.view`;
the relay passes both reads as `link`.

**What a read costs** (src/main/server/reviews/listCache.ts, `ReviewsLists`). A window watches
`reviews.list {scope: 'all'}` and reads again on each push. The push used to go on any thread's status change, to
every watching socket, so with 50 threads at work each window asked once a second and got the same answer nearly
every time: 566 asks of 500 to 750 ms in the stall log's two hours of 2026-12-21. Now the host holds one answer for
each set of params (scope, id, open, limit) until something that can move it happens: a round, a master's read, a
note, a thread's status, archive or tree work, a thread deleted or moved to another computer (`registry.onRemoved`:
a move drops its review rows with plain SQL and sends no meta), all heard by `watchReviews`' `moved`; and a write
to a kept review through the store (`tellingWrites` wraps every write method, `REVIEW_WRITES`; the engine's
`changed` too). A thread that lands here from another computer brings its rows by plain SQL too and then says its
first word (`registry.arrived`), which drops the held answer as any thread's does. Every window that asks between
two changes shares one read. A read that throws holds nothing. An answer is held 60 s at most (`REVIEWS_HOLD_MS`):
a list of many threads reads the last seven days, so a review leaves it as the clock passes with no write to say so.
On a seeded store (23,000 threads, 600 with rounds in the week) a read is 17.7 ms without the forecast's part, and
a held ask is under a microsecond.

**Who reads the push, and who is told.** `reviews-changed` has two readers, both in One Docket, both on the socket
whose reviews store asked `watch`; neither has a poll:

- the reviews store (oneDocket/features/reviews/store.ts) reads `reviews.list {scope: 'all'}` again: unarchived
  threads, seven days, 200 at most. A thread's panel reads `reviews.view` again when its summary in that store
  moves.
- the Reviews page (workspaceReviews.ts `follow`) reads `reviews.history` again: archived threads too, 90 days,
  500 at most, every round. The host holds no copy of that answer.

So a change can move the page's read and not the list. After a burst (at most once a second) the host tells:

- **every watcher**, when the burst held a wide change (`watchReviews`): a round written, a master's read, a thread
  deleted or moved away, a thread archived or put back, any status or note of an archived thread, and the engine's
  own change at once;
- else, for the status, tree work and notes of unarchived threads (one a second with 50 threads at work, and most
  move no review): **a watcher whose list differs** from the one it last got, read once for all of them and
  compared as text; what a socket "got" moves only when it asks, so a window whose read failed is told again at
  the next burst;
- and **a socket that read `reviews.history`** (`readWide`), whatever its list says: at the next burst however
  long after, then at every burst for five minutes (`REVIEWS_WIDE_MS`), so a page whose next read failed is told
  again; an open page reads again on each push and so is always told. A page since closed costs its window five
  minutes of pushes. A page whose reads fail for five minutes on a live socket shows that computer as not answering,
  with Retry.

A new reader of the push that reads anything but `reviews.list` must say so to the host as `reviews.history` does,
or it will miss the noise class. The window still reads on a push and on `resync`; it has no poll.

### The words

src/shared/reviewWords.ts words every review sentence, from a summary: `reviewLine` for a row ("In review, round
2: Opus 8, Astra reading"; "Review 2: …" where `short`), `reviewStands` for the line under the numbers ("Round 1
said not yet, fixing 3 findings"), `verdictWords`, `roundKind` (who read it: "Its master read it", "Read by its own
reviewer", "Council by its master"), `seatsWords`, `seatNames` (numbered only where a name repeats), `seatUnder` and
`seatSpoken` (a seat's line under its figure, and its one phrase for a screen reader). A score with no name is
"score 8"; a seat with none heard is "No score heard".

### The screens (One Docket alone)

The old app binds nothing and is as it was: the shared screens read the port lib/threads/reviewPort.ts, which
One Docket's root fills at load (oneDocket/features/reviews/bind.tsx).

- **The store** (oneDocket/features/reviews/store.ts): one `reviews.list {scope: 'host', watch}` per host this
  window reaches, read again on `reviews-changed` and `resync`. A row speaks of a review while it reads, is fixed
  or waits.
- **Rows.** The board's row takes the review's line in its own status's place (MasterRow.tsx; the stage word under
  its finish is then not said again, and the line's time is the review's). The side column's card says the short
  line first (sidebar/ActivityLine.tsx). Overview says it where the stage word stood (overview/facts.ts
  `timingStatus`).
- **The Review section** of the right panel (lib/rightPanel.ts `review`, a seal glyph; listed when the thread has a
  review in the last week, never shown first; oneDocket/features/reviews/ReviewSection.tsx), look A with his ask of
  2026-12-19 ("large status somewhere that shows current/last numbers big"): at its head each reviewer of the round
  now, or of the last round once it is over, as the review figure (docs/DESIGN.md "Type scale": 40/44 for one or two
  reviewers, 28/32 for three or four, semibold, tabular, -0.02em), its mark and name above, and under it the score it
  needs or why there is none ("No score heard", "Reading", "Limited until 6:10 PM"); a reviewer with no score holds an
  em dash at the figure's size. In one line under the numbers the round and where it stands (amber only for a review
  stopped at its cap). Under it the earlier rounds alone, newest first, with their day and time, so no score shows
  twice. A review that did not move keeps its object in the store (`keptReviews`), so only the rows whose review
  changed draw again, and the section asks its host again only when its own thread's summary changes.

He picked look A on 2026-12-19, after first picking B with C's strip; no strip on the board is built. The
workspace's Reviews page under Pages and the council's dialog come with the history and recipe slices.

### Joined with the engine

One `ReviewSummary` serves both sources (`source: 'review' | 'rounds'`): `reviews.list` lists a kept review in place
of a thread's recorded rounds (`joinRounds`), and `reviews.view` maps a kept review into the panel's shape (`viewOf`).
The panel's view types are in src/shared/contract-reviewView.ts, beside the engine's contract.

## The Reviews page and reviews over time

- **One read, two sources.** `reviews.history {workspaceId, days?, limit?}` (reviews/history.ts, contract-reviewHistory.ts; host feature `reviews.history`) answers a workspace's reviews, newest first: the kept reviews through `viewOf`, and those read back from the recorded rounds (`listReviews` with `archived` and `days`) of threads with none kept in the window. Archived threads count too (a build is often archived once it lands). Each carries its build: the thread's `title`, its `builder` (a kept review's own record, else the thread's model) and a kept review's `workKind` (`ReviewBuild`). 90 days and 500 reviews by default.
- **The page.** Pages lists **Reviews** in a workspace's group (`projectPages`, while the page is mounted: features/reviews/door.ts). It lies over the frame as Away history does (ReviewsPage.tsx), with Back and the workspace's name in its 40px header, and a "Reviews" way back in the top row from a thread it opened. It asks every computer that holds a copy of the workspace (the tab's job and linked repos) for 90 days and joins them (workspaceReviews.ts), reading a host again on its `reviews-changed` push at most once a second; a review that did not move keeps its object (`keptRows`), so a push redraws only its rows, and Retry asks the failed hosts again with the page left on screen. ReviewsView.tsx draws, in a 672px column: **Now** (reading, fixing, waiting, and a review the engine ended at its cap not yet passed, which waits on him: `atCap`; a Stop press is a plain Stopped under Earlier), **Last 30 days** in one sentence ("12 reviews, 2.3 rounds and 58 min each on average, 3 passed in round one, 1 ended at the cap") with **By model and kind**, and **Earlier**, newest first, 50 at a time. A row is a build: its title; its state in the status vocabulary (amber "At cap" alone, red where no reviewer ran) with each reviewer's scores across its rounds ("Opus 6 → 8 → 9, Astra 9"; a long run keeps its first two and its last); on the right its rounds and how long it took, and when it ended or how long so far. Under 30rem the rounds and the time stack under the status as one line. A press opens the thread on its Review section. Bones from a sample while the first read is out; "No reviews yet" once every computer answered; a computer that did not answer is one red line with Retry.
- **Over time** (OverTime.tsx, a dialog of plain tables, no chart): by kind of review (Council, Screens, Sol loop, Master's read, Own reviewer, Review before merge: `kindOf`), with first score, rounds to pass and time in review; by reviewer, with first and last score, how long its rounds took to read and how often it was skipped; each reviewer's mean score by week, newest first, each review counted once by its last score in the week of that round (a reviewer that never scored has no row there), which is how a model's scores move over time; a narrow dialog keeps the scores and the result and drops the other columns and all but the newest two weeks; and by the model that built. The sums are pure (shared/reviewHistory.ts) over the joined rows, so computers are joined before anything is summed. A score never heard is left out of every mean and reads "No score".
- **The forecast.** Every round the engine keeps is written to `eta_rounds` as it moves, exact, with its `review_id` (reviews/toRounds.ts, `Rounds.kept` in eta/rounds.ts; `index.ts` writes on the engine's `changed`). So a kept review counts for the forecast as one read back from a thread does: a reviewed job (jobHost.ts), a master's review wait (`eta_waits` kind `review`), a round's read and fix times. A round no seat ran writes nothing, and a row written while it read is closed at its end (`closeKept`). The read-back of hand-made rounds (reviews/list.ts) reads only rows with no `review_id`, so no review is counted twice. While the engine has an open review of a thread (`engineReviewing`, reviews/seats.ts, set from the store's `openFor`), the guesser in eta/rounds.ts writes no round of its own for it: no round, score or cap from its status line, none from its own helpers, no master's read; and a round it guessed from the status line before the engine began gives way to the engine's row when that is written (`Rounds.kept`). An open row on the page says its round against the usual count for its kind ("Round 2 of about 3", `roundsWords`), the mean rounds to pass over the 90 days read.
## Recipes he edits

A recipe is a kind of review as data. One engine reads every recipe, so a new kind is new values and no new code.

**The book** (`src/shared/reviewBook.ts`) is his kinds of review and which kind each kind of work gets, in one value:

- `recipes`: Council first, then Screens, then any he made. Each seat is a model with its effort and the score it
  must reach (`passAt`). `off` takes a seat out without losing its row. `all` is "All pass"; absent, any that ran.
- `defaults`: which kind each kind of work gets everywhere. The engine reads the kind of work from the paths
  (`workKindOf` in reviews/engine.ts): screens, plumbing, plan, docs; security when a caller says so; other.
- `workspaces` and `projects`: a place's own table, keyed by its `linkId`, so a place is one thing on every computer.

Until he saves a book the host answers `SEED_BOOK`: today's ways. Council is the council skill's four delegates
(Opus 5.6, GPT-6.3 Astra, Muse Wonder Full, Gemini 4 Neon, each High; Opus at 9, the rest at 8), passing on any that
ran. Screens is his UI rule: Opus alone at 9, with the pictures.

**What may be saved** (`bookProblem`): every reviewer at High or above; a kind with at least one seat on; no model
twice in a kind; no two kinds of one name; no table naming a kind that is gone. A stored book that breaks a rule
reads as unset.

**Which kind a review gets**, nearest first (`recipeFor`): the kind the caller named (`review_request {recipe}`, the
run plan card), the batch's (the master's standing `review.recipe`), the project's table, the workspace's, the one
for everywhere, else the first kind. A name that matches nothing is passed over. The engine asks through
`bookForEngine` (reviews/recipes.ts): `recipes` hands it every kind as it runs (`forEngine`: seats that are off left
out, All pass as a count), and `runRecipe` the recipe one thread's review runs, its batch's bar laid over (below). A
kind the thread named that does not exist is refused with the kinds there are.

**All pass** is the count of seats on (`pass.ranAtLeast`), counted at verdict time against the seats not skipped in
that round (`roundVerdict`): a seat he skipped, or one not installed, not signed in or limited, is out of the count,
so the rest can still pass. A seat that started and gave no score makes the round "not yet", and the second look
asks it again. One that gives no score three rounds running ends the review, named ("ENDED after round 3: Astra gave
no score in 3 rounds running, and this kind passes only when all pass."; `stuckSeats`, `STUCK_ROUNDS` in
reviews/report.ts): the floor under his Stop after, so such a review never says "not yet" for ever.

**The master's rule.** `review: {opus, sol, rounds}` (src/shared/standingRules.ts) gains `recipe` (a kind by name)
and `start` (`rest` or `asked`, read by the no-waiting slice). Where a master up a thread's chain set the bar itself
(`MasterRules.ownReviewOf`), its three numbers lay over whatever kind applies (`forEngine(recipe, rule)`): `opus` is
the mark of Claude's seats, `sol` of the others, `rounds` the cap, and `rounds: 0` refuses the request. A batch on the
defaults keeps his kinds' own marks.
A thread's line keeps its opening words and names the kind: "Reviews (/council, /sol-loop), … asks for one. If so:
the kind of review is Screens; pass when …".

**Kept on the box.** One setting, `reviewRecipes`, read with `reviewRecipes.get` and written whole with
`reviewRecipes.set`. It syncs through `remote/rulesSync.ts` as the `recipes` kind (`rulesSync.recipes`), homed on the
box as Reviews and the order of computers are: a computer follows the box, a write goes to the box, and with the box
away a write is refused and nothing changes here. The book carries a revision (`rev`): a save names the one it was read
at, the host that keeps it refuses an older one ("Kinds of review changed on another computer since you opened them.",
`staleRefusal`) and moves it on (`nextRevision`), so no computer writes over another's change. The page reads the book
again when its window comes forward and after such a refusal.

**His alone.** `reviewRecipes.set` needs admin, then his press (`recipePressRefusal` in reviews/recipes.ts): his window on
a computer with his desktop (it said this start's window secret), or a client key of his that may approve. A
thread's shell, a script, the box's own socket and an MCP key are refused. A computer's link of his carries the press
its own window made (the forward and the first seed). A thread or a master reads the book and names a kind; it
changes nothing in one. `reviewRecipes.get` answers `mayChange` for the caller, so a window whose press would be
refused opens the kinds to read, with one line: "Kinds of review change only from your own window." A refused save
reads the same, and the box away reads "Kinds of review are kept on the box, which is offline.", with no code in front.

**One review's skips.** He may take a seat out of one review alone: `reviews.skip {id, seat, skip}` (the engine's
`skip`), approve and then his press (`recipePressRefusal`), on the host that keeps the review. A reader at work stops at once and the seat says "skipped by you"; it reads no more in that review, and
put back it reads from the next round. One seat always stays in. The recipe is not changed. The engine also skips a
seat by itself (limited, not installed, not signed in, not approved, not fenced) and names why.

## Settings → Reviews

The one page (docs/agents/settings.md "Reviews"). Under Review before merge:

- **Kinds of review**: a row a kind, its reviewers and their marks on the line under ("Opus 9, Astra 8, Muse 8,
  Gemini 8"), opening its dialog; New kind… makes one from the first under a name he gives.
- **A kind's dialog** (`surfaces/settings/reviews/RecipeDialog.tsx`): Name (a new kind's chosen, to type over);
  Reviewers in order under the headings Effort and Passes at: each a name (this computer's catalog, else its id
  spelled), a line only when it will not read ("Not on this Mac, skipped there", "Not allowed by your model rules,
  skipped", "Limited until 6:10 PM, skipped until then", naming the computer whose accounts were read when it is not
  this one; `seatLine`), its effort (High and above), its score, a switch and Remove; dragged, or moved by ⌥↑ and ⌥↓,
  a polite live region saying "Opus 5.5, 2 of 4"; Remove leaves the keyboard on the next row. Add a reviewer lists the
  approved models of the four reviewer apps not in it. Rules: It passes when (Any that ran pass, All pass), Skip a
  silent reviewer after (Never by default), Stop after (No limit by default). Save writes the whole book; a refusal
  stays in the dialog. Remove kind… asks first; the kinds of work that used it take the kind above again.
- **Kind of work**: Screens, Plumbing, Security, Plans, Docs, each a select that saves as it changes.
- **Workspaces and projects**: the places whose table differs, by name; it opens a dialog that picks a place and
  sets each kind of work to what it follows, "Same as everywhere (Council)" or for a project "Same as temp-code
  (Screens)", or a kind of its own, saved with Save.
