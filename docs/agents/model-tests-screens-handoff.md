# Model tests: the Models page and judging (slices 3 and 4): hand-off

Thread YzgRzqDn10k3. Branch `r7-model-tests-screens`, on top of
`model-tests-tasks-and-fenced-attempts` at `eb5e59b42` (the host slice; this lands after it). Not landed.
What the page is and how it works: [model-tests-screens.md](model-tests-screens.md).
This file is for the review and goes when the branch lands.

## Fixes after review

Round one: Opus council 7 of 10, four MUSTs. All four are fixed.

1. **Blindness: Running paired a model with a failure.** `Running.tsx`. While the run is blind
   (`progress.blind`), a test's count is its attempts that ended, finished or not ("2 of 4"), and "did not finish"
   is said nowhere in Running: it is in To judge, under its letter. A run of one test lists its models by name
   with no counts. The run's own line counts ended attempts the same way. Once every test of the run is revealed
   the failures show again.
   Test: `Models.dom.test.tsx` "keeps a run of one test blind…" (one finished, one failed, two at work: "2 of 4",
   no "did not finish", no count beside a model).
2. **A fast press could lose a rank or a Reveal.** `store.ts`, the judging half rewritten. Each test is held as the
   last read with every press since laid over it. A press is a change (`changeJudgment(runId, taskId, change)`),
   applied to what the table shows now, so the second of two fast presses builds on the first. Writes go to the
   host one at a time, in the order pressed. A read that began before a write is dropped (a stamp per test), a
   read asked for while one is out marks the test dirty, and the test is read again after its last write.
   Tests: `store.test.ts`, three cases against a host whose answers the test releases one by one: rank A then B
   inside one round trip (both hold, sent in order, one read after the last); a read that began before a press
   never replaces it; Reveal pressed while the read after a save is still out is read again and shows.
3. **A failed save looked saved.** `store.ts` and `Judge.tsx`. When the newest write of a test fails, the test
   goes back to the host's last answer and the pane says so on one line over Rank: "Not saved" (or "Not
   revealed"), the host's reason after it, and Retry, which makes the same press again. The line goes at his next
   press. No `void` hides a failure: the store catches each write and reports it.
   Test: `Models.dom.test.tsx` "goes back and says so when a save fails, and keeps the press on Retry".
4. **Remove asks first.** `TaskDialog.tsx`. The button reads "Remove…" and asks through `useConfirm()`:
   "Remove “<title>”?", "Its runs and what you judged stay.", a red Remove that runs the removal inside the
   confirm, so a refusal stays in it.
   Test: `Models.dom.test.tsx` "asks before it removes a test" (the confirm is queued, nothing is removed).

SHOULDs: the review's own list did not reach this Mac (only the master's four MUSTs did), so these are the ones
from my own pass.

- Done: the run sheet's "At once" starts at his saved default (`tests.settings.get`), until he picks another.
- Not done: asking for a setup's host keys (`setupKeys`) in the test dialog. It needs a field and words of its own.
- Not done: Judge again is kept only while the page stands. After a reload a revealed test shows who made what,
  with Judge again one press away.

## What changed in this round

`Running.tsx`, `store.ts`, `store.test.ts` (new), `Judge.tsx`, `TaskDialog.tsx`, `RunSheet.tsx`, `fixtures.ts`
(moments `onetest`, `refused`), `Models.preview.tsx`, `Models.dom.test.tsx`, `docs/agents/model-tests-screens.md`.

## Pictures

`.handoff-pictures/` in the branch's last commit, `<moment>.<1440|390>.<dark|light>.png`, made-up tests only
(a seed shop, an SMP, a museum, a garden club). The master drops that commit before landing.

| Moment | File stem |
|---|---|
| An empty suite | `empty` |
| Twelve tests waiting for judging | `tojudge`; the result pane on a phone, `result` |
| A tie | `tie` |
| A model that failed a task | `failed` |
| Every result ranked, Reveal on | `ready` |
| Revealed (the Judged view) | `revealed`, `revealedphone` |
| A run at work | `running` |
| A run of one test, one attempt failed (new) | `onetest` |
| A save the host refused (new) | `refused` |
| The tests list, a new test, the run sheet | `tests`, `newtest`, `runsheet` |

## Proved

On the Mac, touched tests only: `features/modelTests` (three files, 19 tests), `Pages.dom.test.tsx` and
`pilot.dom.test.tsx`: 72 of 72 pass on this commit.

## Not proved

- **Typecheck and guards: left to landing.** No typecheck has run since the host's reviewed contract.
- **His real data and the real host.** Every picture and test talks to the made-up host (`fixtures.ts`). To
  picture on the box after both branches land: Pages → Models empty; New test… with a repo start and three
  models, Start test; the Running view of that one-test run; To judge when it ends (rank by keys, a tie, one
  unusable, a reason, Reveal, Next test); the Judged view; Remove… on a test.
- The confirm's own dialog is not drawn in a picture (it rides its own chunk); the test checks what it asks.

## Choices

Look A without its time and cost before Reveal. One page, four views, no Runbook tab until slice 5. Ranks with
ties, Unusable and one reason; Reveal waits for a whole judgement. Current models only, at high. A repo start is
the box's checkout at one of its last 20 commits. "Allow network" is one unticked box. This round: a failed save
goes back to the host's last answer (never a half-kept press); a one-test run shows no counts by model at all,
blind or not; Remove keeps a test's runs and judgements, as the host does.
