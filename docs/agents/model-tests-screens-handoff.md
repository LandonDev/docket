# Model tests: the Models page and judging (slices 3 and 4): hand-off

Thread YzgRzqDn10k3. Branch `r7-model-tests-screens`, on top of
`model-tests-tasks-and-fenced-attempts` at `7519a358d` (the host slice; this lands after it). Not landed.
Council: round one 7/10 (four MUSTs, fixed), second look 9/10 (may land after its base). This round does the
first review's SHOULDs.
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

## SHOULDs, after the second look

The first review's SHOULD list, in its order, and the master's network ruling:

- **A failed pane read loaded forever.** Done: a test whose results cannot be read holds its reason
  (`useUnread`), and the pane shows "These results could not be read", the reason and Retry (`readAgain`).
  The store no longer retries on its own.
- **A push redrew the whole table.** Done: rows that did not change keep their objects across a read
  (`rowsOf`); the pane's reads run once per set of tests, not once per push; a save no longer reads the run's
  lists (the host's push does), a Reveal still does.
- **The letter showed three times on desktop.** Done: the pane's letter toggle is `lg:hidden`; the table's
  ring and "Rank C" say it.
- **The reason read as the letter's.** Done: "Reason" has its own label on the rank's column.
- **The key line was incomplete.** Done: dropped. The keys are on the grid's `aria-keyshortcuts` and in
  Reveal's tip, with Backspace, R and Enter.
- **Ten results.** Done: the tip says "1–9" at most; on a phone the cells shrink to 1.25rem and the title
  keeps 7rem.
- **Stop had no confirm.** Done: "Stop…" through `useConfirm()`; what has finished stays to judge.
- **A disabled "Run…" in the Tests header.** Done: the verb shows from the first tick.
- **Words.** Done: "What it left is below." and the dialog's title and brief placeholders are gone.
- **A diff of several files lost its names.** Done: each file shows its name and counts, then its own lines
  (`diffLines`); the separate file list is gone, so no name shows twice.
- **`lineup.ts` hard-coded the model ids.** Done: the seats are the models his rules allow (`rules.models`,
  any not turned off) on the two fenced harnesses, one seat per model; the old list stands only until his
  rules are read. Picks are kept by seat, so his rules arriving late never seat a model he turned off.
- **Allow network (the master's ruling).** Done: drawn off, unticked, with "Not yet: every test runs with no
  network."; the dialog sends no `network`.
- **The hand-off was stale.** This file.
- Not done: asking for a setup's host keys (`setupKeys`); Judge again kept across a reload.

## What changed in these rounds

Round one: `Running.tsx`, `store.ts`, `store.test.ts` (new), `Judge.tsx`, `TaskDialog.tsx`, `RunSheet.tsx`,
`fixtures.ts` (moments `onetest`, `refused`), `Models.preview.tsx`, `Models.dom.test.tsx`.
The SHOULDs: `store.ts`, `Judge.tsx`, `ResultView.tsx`, `Running.tsx`, `Tasks.tsx`, `TaskDialog.tsx`, `RunSheet.tsx`,
`lineup.ts`, `parts.tsx` (the key line's part gone), `result.test.ts` (new), `Models.dom.test.tsx`,
`docs/agents/model-tests-screens.md`.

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

On the Mac, touched tests only: `features/modelTests` (four files, 25 tests), `Pages.dom.test.tsx` and
`pilot.dom.test.tsx` (53): 78 of 78 pass on the head before the pictures.

## Not proved

- **Typecheck and guards: left to landing.** No typecheck has run since the host's reviewed contract.
- **His real data and the real host.** Every picture and test talks to the made-up host (`fixtures.ts`). To
  picture on the box after both branches land: Pages → Models empty; New test… with a repo start and three
  models, Start test; the Running view of that one-test run; To judge when it ends (rank by keys, a tie, one
  unusable, a reason, Reveal, Next test); four letters ranked in under a second, then Enter, then the page
  closed and opened again; ten attempts at 390 wide; the Judged view; Remove… and Stop…; the Claude and Codex
  marks (missing in the preview).
- The confirm's own dialog is not drawn in a picture (it rides its own chunk); the test checks what it asks.

## Choices

Look A without its time and cost before Reveal. One page, four views, no Runbook tab until slice 5. Ranks with
ties, Unusable and one reason; Reveal waits for a whole judgement. The models his rules allow, at high. A repo start is
the box's checkout at one of its last 20 commits. "Allow network" is drawn off until the host allows it. Round one: a failed save
goes back to the host's last answer (never a half-kept press); a one-test run shows no counts by model at all,
blind or not; Remove keeps a test's runs and judgements, as the host does.
