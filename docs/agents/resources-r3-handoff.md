# Resources R3: the run record — hand-off

Branch `r7-resources-r3`. It sits on house-kit-rest (14e8c0c5f), R1 (ce0a68016) and R2 (06aa9af27). Rebase onto
origin/master once both bases land there, as the master asked.

## What is built

- `src/main/server/work/resources/runFacts.ts` reads a master's batch into one `RunFacts`. Its sources are the
  batch row, the whole `batch_timeline`, `eta_planned`, the master's reviews, the shown finish and its
  sub-masters. It turns the facts into kit parts (`runPartsInput`) and preview.md (`runPreview`), and packs them
  into a `.tcrun` zip of run.json, page.json and preview.md (`packRun` / `unpackRun`).
- `runRecord.ts`:
  - `writeRun` writes `Run record.tcrun` in the master's house. It writes over a shell's edit, by the version
    it holds.
  - `RunRecords` rewrites at most once a minute while the batch runs, and once more at its end. Its timers
    are unref'd.
  - `refuseRunWrites` makes Files' edit and move refuse the file.
- `runPage.ts` stores the parts as a kit page under the page store, one file per version, and keeps the
  newest only.
- In `server/index.ts`, `batchRuns.onChange` feeds `RunRecords`, which loads lazily alongside the resource host.
- The window:
  - `run` is a kind in Resources with its own glyph (`Activity`) and words ("Run record").
  - It opens in the page viewer.
  - Rename and Move are absent from its row menu.
- Docs: a "Run records (R3)" section in docs/agents/resources.md, and the CLAUDE.md Resources entry names run
  records (17,402 bytes).

The page follows look E from top to bottom:
1. Score cards: Landed "14 of 54", At work, In review, and Need you in warn. An ended batch shows Landed,
   Need you (when any) and Took.
2. One line: "Done about 5:20 PM · written by Docket at 2:41 PM". An ended batch names its day once:
   "Stopped Dec 19, 9:30 AM" or "Finished Dec 19, …", since the record outlasts the batch's tables.
3. Run plan, as a timeline: steps that ran, then "N more threads planned", then steps still to run, timed
   Next and Later.
4. Every thread exactly once. Up to 12: one Threads table (Thread / Model / Scores / Took), need-you rows
   first. Past 12: Threads holds every open thread (queued, at work, in review, paused, stopped, done but not
   landed) and Landed holds the landed ones, newest first; each has a filter. A table shows at most 500 rows,
   with "The first 500 of N." below.
5. Reviews: "14 threads passed, at 9 on every seat." The chart "Rounds a thread took to pass" comes only from 6
   passed threads, with no empty columns; the line on skipped seats is its caption, or part of the text.
6. Decisions (newest first), then Not proven, then the sub-masters by name.
7. When the 4,000-line timeline cap dropped older lines, a line says so.

## Contract changes (additive)

- `MADE_KINDS` gains `'run'`.
- `ResourceView` gains `{ page: { sessionId, pageId, title, kit } }`.
- `RecordOf.source` gains `'run'`.
- `resources.made.change` refuses rename, move and destinations on a run row with "Docket names and files run
  records."
- The database gains nothing. The record is a `resources` row with source `run`.

## Decisions

- The record opens as a stored kit page in the existing viewer, not as a new canvas. This keeps the kit's
  script, theme and CSP, and works for a remote host through `page.read`.
- Progress is a line of words with no bar, because the kit has no progress part.
- Rename and Move are refused on the host and hidden in the menu. Trash stops the rewrites.
- Fenced threads follow `batch_timeline`'s rule (`wordsReach`). A fence that cannot be read counts as fenced.
- Words from threads have `](` broken with U+2060, so a title cannot form a link.
- A sub-master is named in bold in its master's record, not linked: kit text holds no in-app links.
- The Threads table gets a filter only when it holds more than the full-list limit.

After the UI council (Opus 5.5):
- A child on another host is asked its fence as `env:session`; before, every far child read as fenced.
- A batch is stopped at its failed step's end; an ended batch shows no At work or In review tiles.
- The kit gains an additive column flag `wide: true`: a narrow table (≤520 px) leaves those columns out
  rather than stacking. Model and Took are wide, so the phone shows Thread and Scores.
- Plan rows not yet begun read Next and Later, since the kit refuses a blank time.
- The record's title follows the master's title on each write.
- A review's change nudges the record (`RunRecords.touched`), still at most once a minute.

After the second council (round 2, the master's three MUSTs and the small SHOULDs):
- Each thread appears once (above). Before, a live batch over 12 threads showed its last three landings twice
  and its queued and done-not-landed threads nowhere.
- Step names pass through `safe()` too, so a step named `[x](https://…)` stays words.
- No fact twice: the percent line, Open now and the average rounds went, as did the Stopped tile. "Stopped"
  now names only the batch's end; a paused thread reads "Paused". A thread's title carries no tone.
- A blank score is blank, not "None yet".
- Git's ignore check runs when a record is first made or its file is gone, not on each minute's write.
- Trash removes the record's stored page folder (`dropRunPage`).
- Skipped: escaping `*` and `_` in `safe()`. The kit has no backslash escape, and a joiner between stars
  still reads as emphasis.

## Tests

- `run.test.ts` (12 tests, pass; among them an 80-thread batch where each title appears once, the day on the
  finished and stopped records, a linked step name, a paused thread, the clipped timeline and Trash) runs on `run.fixtures.ts`. The fixtures are three masters: live, finished
  and stopped. It covers:
  - rows → run.json → parts;
  - the once-a-minute rewrite and the final one;
  - the refusal of `resource_file`, Files' edit, and Resources' rename and move;
  - a shell write being replaced;
  - the stored page, with one file per version.
- `resources.test.ts`, `src/shared/pageKit`, `htmlRender.test.ts` and `apptools.test.ts` passed alongside
  it (94 and 73 tests).
- Pictures: `bun scripts/run-record-shots.ts --out <dir>` draws the three fixture masters through the real kit,
  at 1440 and 390, in dark and light. The kit's page check found nothing on any of them. The shots are in
  `.handoff-pictures/` (fixtures only).

## Not proven

- Real data: the master's own proof after landing.
- A picture of the Resources listing with a run row. That needs the window with ports; only the page itself
  is pictured.
- A window proof of opening it from Resources, local or remote.
- "Round N of M" on the progress line: the batch row holds no round count, so the line says only percent and
  finish.
- Windows from before this branch do not know the `run` kind; they show the row as a plain file.
- typecheck and guards: left to landing.
