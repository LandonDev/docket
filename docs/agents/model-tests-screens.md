# Model tests: the Models page

The screens for model tests (plan `.temp-code/plans/r7-model-tests.md`,
slices 3 and 4). The host side, its contract and the fence are in
[model-tests.md](model-tests.md). His pick was look A, the judging table.

## Where it is

One Docket only: `src/renderer/src/oneDocket/features/modelTests/`. Its
`entry.ts` fills the frame's `modelTests` slot (`owners` in ports/index.ts),
and the page opens from Pages → Docket → Models and from the frame's Pages
menu, listed only while the slot is mounted (`modelTestsMounted`, door.ts).
It covers the pane the way Away history does (`data-show-models`,
`coverFrame`), with its own Back. Classic imports nothing from it.

## The views

One header: Back, Models, the four views as one segmented `Tabs` with their
counts (none at zero), and New test… at the right. Below 640px the tabs take
a row of their own.

- **To judge.** The judging table (`Judge.tsx`). Every test whose attempts
  have all ended is a row; every result a cell under its letter. ← → move
  between letters, ↑ ↓ between tests, 1 to N rank (the same rank twice is a
  tie, the same key again takes it off), X marks unusable, Backspace clears,
  R goes to the reason, Enter reveals. The result under the cursor fills the
  pane beside the table: the result's letters, Brief, the result (the check,
  the reply and file as markdown, the change with its files), then Rank as a
  toggle group, the reason, the keys and Reveal. A press is kept at once
  (`tests.judge.set`, a revision each); the reason is kept after a pause in
  typing or on leaving the field. Reveal is off, with the reason in its tip,
  until every letter is ranked or unusable. A revealed test stays in front
  until Next test. A save or a Reveal the host refuses puts the test back
  as the host last answered it and says so on one line over Rank ("Not
  saved", the host's reason, Retry).
- **Running.** Each run at work: its state line (`holdWords`: why it waits),
  then its tests with how many attempts have ended, then its models with how
  many of their tests have ended. While the run is blind (a test of it is not
  revealed) an attempt that did not finish counts as ended and is said
  nowhere here: which one failed is said in To judge, under its letter. A run
  of one test lists its models with no counts, since each model's count would
  be that test's own attempt. No row pairs a test with a model. Stop.
- **Judged.** The revealed tests in the same table; the pane lists the
  letters best first with each one's model (provider's mark and plain name),
  its worked time and tokens, then his reason. Judge again opens the rank
  pane for that test; what he saves then is a not-blind revision (host).
- **Tests.** Every test, newest first, ticked to run together: Run N tests…
  opens the run sheet (`RunSheet.tsx`: models, at once, what it will take
  from `tests.run.estimate`; At once starts at his saved default,
  `tests.settings.get`). A press on a test opens it to edit, with Remove…,
  which asks first (`useConfirm`): the test goes, its runs and judgements
  stay.

New test… (`TaskDialog.tsx`): Title, Workspace (the synced key), Kind of
work, Brief, Starts from (nothing, or the workspace's checkout on the box at
one of its last twenty commits, with a command to run first), Allow network
(off unless he ticks it; the host's `network`), Models. Save
keeps the test; Start test keeps it and starts a run of it on the models.

## Blind

The judging views read only `tests.judge.list`, `.get`, `.set` and
`tests.reveal`, which name no model, time or tokens before Reveal. The
Running view, which reads `tests.run.get` and names models, is a different
view and is unmounted while he judges. `Models.dom.test.tsx` reads every
word and attribute of the To judge view and fails on any catalog model's id
or label, on a time or on a token count.

## Writes

`store.ts` holds each test as the last read with every press since laid
over it. `changeJudgment` takes a change, not a whole judgement, so two
presses inside one round trip both hold. A test's writes go to the host one
at a time in the order he pressed; a read that began before a write is
dropped, and the test is read again once its last write has ended. When the
newest write fails the test goes back to the last read and
`useJudgeProblem` gives the pane its line and Retry (`store.test.ts`).

## Seats

`lineup.ts` offers the current models on the two fenced harnesses (Fable
5.2, Opus 5.5, Muse Wonder and Spark on Claude Code; GPT-6.3 Astra on Codex)
at high effort, and keeps his last lineup in this window's localStorage. The
first time it is Fable 5.2, Opus 5.5 and GPT-6.3 Astra.

## Pictures and tests

`Models.preview.tsx` draws the page on a made-up host (`fixtures.ts`,
`answerWith` in store.ts) at each moment: `empty`, `twelve`, `tie`,
`failed`, `ready`, `revealed`, `running`, `onetest`, `refused`;
`{"view":"tests"}`,
`{"editing":"new"}` and `{"view":"tests","picked":[…]}` for the list, the
dialog and the run sheet. `judgeKeys.test.ts` holds
the key rules; `store.test.ts` the order of writes; `Models.dom.test.tsx`
the views, blindness (the judging table and a run of one test with a
failure), ranking by keys, ties, Reveal, a refused save, Remove… and the
Pages door.
