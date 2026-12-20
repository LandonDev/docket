# Resources: what threads made for him

The plan is `.temp-code/plans/r7-resources.md`. This file says what is built. R1 is built: a list of what
already exists. Nothing is stored yet. Files of their own, pins, renames and the four new kinds come in R2 to R5.

## What counts

The host reads, for the threads of a scope, what it already holds:

| Kind | Read from | Opens in |
|---|---|---|
| Page | `html-renders/<thread>/*.html` | the page viewer (`openHtmlRenderOverlay`) |
| Looks | `looks:<thread>` settings row, one row a thread, its newest thumb | the prototype thread itself |
| Plan, Report | `sessions.plan_path` (a report path is under `.temp-code/reports/`) | the markdown reader (`open.tsx`) |
| Plan, Report written by hand | `.md` files in `.temp-code/plans/` and `.temp-code/reports/` of the scope's project folders and workspace paths | the markdown reader |
| Document, Sheet, Deck | `work_canvas_items` of the scope's threads | the job's Files (`openInFiles`) |

**A page's title.** A stored page holds no title: the title is in its `html_render` result. `pageTitles.ts` reads
each thread's results once, then only rows newer than its last read, and keeps the titles in memory. The read is
on the host's loop, so it goes in slices held to about 8 ms each (`SLICE_MS`): a run of rows that halves when a
slice ran long and doubles when it ran short (25 to 2,000 rows), with the loop given back after each. On the live
hot file a 2,000-row slice took about 3 ms and the largest master's 108,000 rows about 110 ms in all. An answer waits 1.5 s for titles at most (`TITLE_WAIT_MS`); a page whose
thread is not read yet says its thread's name, and that answer is kept 3 s, not 30. A page whose result is in no
event row keeps its thread's name.

**Who made a hand-made file.** The thread its frontmatter names (`thread:`, `session:` or `sessionId:`), or no
thread of this scope when that names another. A file that names none goes to the first thread of the scope whose id
its first 4 KB holds. The transcript mirror's `files:` line leaves out every `.temp-code/` path, so it cannot say.
Files' made-by marks keep a thread's name, not its id, so they are not read.

## Scopes

`resources.made.list` (`src/shared/contract-resources-made.ts`, read, relay `link`, host feature
`resources.made`) takes `{ master } | { project } | { workspace }`, an optional kind list, words to find in a
title or a maker's name, and a cursor. `src/main/server/resources/today.ts` answers it (R2 moves it into the
`resources` pillar; the server's entry graph holds only named Work helpers until then).

- **master**: the master, every root thread that carries its id, a sub-master's threads, and every subagent
  under them.
- **project**: the threads of a code `projects` row, and their subagents.
- **workspace**: the threads whose workspace, or whose project's workspace, is that row.

Rows come newest first by `changedAt`. A cursor is `<changedAt>|<id>` of the last row. Each source keeps 500
rows a scope; pages are weighed by their time before that cut, so the newest are never the ones left out. A
scope's rows are kept 30 seconds. `counts` gives every kind's count under the same words, so the kind menu can
say what each holds.

## The window

`src/renderer/src/oneDocket/features/resources/`. Classic has none of it.

- **Who is asked.** Every computer that holds a thread of the scope, each with the scope as it names it
  (`houses.ts`): for a master, its computer and the computers of its batch's threads; for a tab, every copy of
  the tab's job and repos. `useMade.ts` keeps each ask's list apart, pages each on its own cursor, and merges
  them newest first down to the newest edge any list with a page left has read (`merge`), so no older day
  shows while a newer one waits.
- **While it asks.** Bones only on a scope's first read. A change of the words or the kind keeps the last
  answer on screen, with a spinner in the find field, until the new one lands.
- **Who did not answer.** One line with Retry: "X did not answer" for a computer out of reach, "X needs an
  update to list these" for one a release behind. When no computer answered, that line is all the screen
  says: "Nothing made yet" needs one answer, and the head offers no find and no kinds.
- **The head** never scrolls: what leads it, the find field, the kind menu with each kind's count, the List
  and Previews switch, and what ends it. The list's column header sticks under it.
- **The list** (look A): day headings (Today, Yesterday, Earlier this week, Earlier this month, then the month),
  rows of name over kind, maker over model, where it is housed when the scope is wider than one master (left
  empty when that is its maker's own name; the column is not drawn when every row shares one house, `oneHouse`),
  and the time. Today's and yesterday's rows say the hour; older
  ones the day.
- **Previews** (look C): the same days as tiles. A page draws its own first screen in the sandboxed page
  frame, scaled, and only while its tile is within 600px of the screen; a look shows its thumb; a plan or a
  report draws its first lines (a 40-line head read, `fs.readPreview`) without the heading its caption says;
  a Work file shows its kind's glyph. R2 keeps a small picture of every file in both themes and redraws it
  on change (`MadeRow.thumb`).
- **A push redraws only what it changed.** The house names are one string of the masters' and projects' names
  (`houseKey`), equal across pushes that rename none, so `houseOf` and every memoized row and tile stay. The
  merged list and the day groups are memoized on the lists, and `onOpen` is one function for the screen's life.
- **The reader.** A plan or report opens in the app's large Modal, in the window's markdown, without its
  frontmatter and without a first heading equal to the dialog's title (`bodyOf`).
- **The view** he picks is kept per scope in this window's local storage (`docket.resources.view.<scope>`), as
  Beside thread is.
- **Where it opens.** Pages lists "Resources" for the tab in front; pinned, it heads the side column. It covers
  the pane as Overview covers the window, keeps the side column, takes focus, and closes on Escape, on its
  close, or when the route moves (`place.ts`, `ResourcesPage.tsx`, the frame's `resources` slot). A master's
  Resources is the third face of the master page (`ResourcesFace.tsx`), bound by
  `bindSideFace("resources", …)` from `oneDocket/features/master/faces.ts`. The face has no ports of its own: the
  `resources` slot holds the frame's (`holdPorts`), and the face reads them through `subscribeHeld`, so it waits in
  Resources' bones (`ResourcesBones`) while the slot is away (Overview, a utility page, launch) and draws the
  moment they come.
- **The word.** One Docket calls the thread menu's clean-up row "Clean up…" (`nameCleanUp` in
  `lib/threadMenu.ts`, set in `oneDocket/root/OneApp.tsx`), so "Resources" means one thing there. Classic keeps
  "Resources…".

## Tests

`today.test.ts` (each source, the scopes, paging, the cut, the cache), `pageTitles.test.ts`, `model.test.ts`
(days, merging, the view kept, `bodyOf`), `houses.test.ts` (who is asked, where a row is housed, the key that
stays equal), `threadMenu.test.ts` (the clean-up word).

## Proof

A read-only proof window (`scripts/one-docket-proof`) holds a `read` key, and `page.read` is `admin`: its page
tiles draw only pages already in the window's own cache (`<userData>/html-renders-remote/`).
