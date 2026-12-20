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
  R goes to the reason, Enter reveals (on the grid's `aria-keyshortcuts` and in
  Reveal's tip; no key line in the pane). The result under the cursor fills the
  pane beside the table: Brief (and the letters, on a phone alone: on a desktop
  the table's ring says which), the result (the check,
  the reply and file as markdown, the change file by file, each under its
  name and counts), then Rank as a toggle group, the test's Reason on the same
  label column, and Reveal. A press is kept at once
  (`tests.judge.set`, a revision each); the reason is kept after a pause in
  typing or on leaving the field. Reveal is off, with the reason in its tip,
  until every letter is ranked or unusable. A revealed test stays in front
  until Next test. A save or a Reveal the host refuses puts the test back
  as the host last answered it and says so on one line over Rank ("Not
  saved", the host's reason, Retry). Results that could not be read say so,
  with Retry, in place of the pane.
- **Running.** Each run at work: its state line (`holdWords`: why it waits),
  then its tests with how many attempts have ended, then its models with how
  many of their tests have ended. While the run is blind (a test of it is not
  revealed) an attempt that did not finish counts as ended and is said
  nowhere here: which one failed is said in To judge, under its letter. A run
  of one test lists its models with no counts, since each model's count would
  be that test's own attempt. No row pairs a test with a model. Stop… asks
  first: what has finished stays to judge.
- **Judged.** The revealed tests in the same table; the pane lists the
  letters best first with each one's model (provider's mark and plain name),
  its worked time and tokens, then his reason. Judge again opens the rank
  pane for that test; what he saves then is a not-blind revision (host).
- **Tests.** Every test, newest first, ticked to run together: Run N tests…
  (shown from the first tick)
  opens the run sheet (`RunSheet.tsx`: models, at once, what it will take
  from `tests.run.estimate`; At once starts at his saved default,
  `tests.settings.get`). A press on a test opens it to edit, with Remove…,
  which asks first (`useConfirm`): the test goes, its runs and judgements
  stay.

New test… (`TaskDialog.tsx`): Title, Workspace (the synced key), Kind of
work, Brief, Starts from (nothing, or the workspace's checkout on the box at
one of its last twenty commits, with a command to run first), Allow network
(drawn off with "Not yet: every test runs with no network.": the host refuses
the network to attempts until an outward-only network exists; the dialog sends
no `network`), Models. Save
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
`useJudgeProblem` gives the pane its line and Retry (`store.test.ts`). A save
asks for no list of runs: the host's `tests.run` push does that; a Reveal
reads its run at once. Rows that did not change keep their objects across a
read, and a test is read once per set of tests, not once per push.

## Seats

`lineup.ts` offers the models his rules allow (Settings, Orchestration,
`rules.models`: any not turned off) that the catalog serves on the two fenced
harnesses, a model both serve once, on Claude Code; each at high effort.
Until his rules are read it offers the models in use when this was written.
His picks are kept by seat in this window's localStorage, and a seat his rules
drop leaves the lineup. The first time it is Fable 5.2, Opus 5.5 and GPT-6.3
Astra.

## Pictures and tests

`Models.preview.tsx` draws the page on a made-up host (`fixtures.ts`,
`answerWith` in store.ts) at each moment: `empty`, `twelve`, `tie`,
`failed`, `ready`, `revealed`, `running`, `onetest`, `refused`;
`{"view":"tests"}`,
`{"editing":"new"}` and `{"view":"tests","picked":[…]}` for the list, the
dialog and the run sheet. `judgeKeys.test.ts` holds
the key rules; `store.test.ts` the order of writes; `result.test.ts` a
diff's files and the seats his rules allow; `Models.dom.test.tsx`
the views, blindness (the judging table and a run of one test with a
failure), ranking by keys, ties, Reveal, a refused save, results that could
not be read, Remove…, Stop…, Allow network drawn off and the Pages door.
