# Resources: what threads made for him

The plan is `.temp-code/plans/r7-resources.md`. This file says what is built. R2 adds real files to the original list. The host keeps the original plans, reports and Work files where they are.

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
title or a maker's name, and a cursor. `src/main/server/work/resources/host.ts` merges the durable rows with the existing sources in `src/main/server/resources/today.ts`.

- **master**: the master, every root thread that carries its id, a sub-master's threads, and every subagent
  under them.
- **project**: the threads of a code `projects` row, and their subagents.
- **workspace**: the threads whose workspace, or whose project's workspace, is that row.

Pinned rows come first, then newest first by `changedAt`. A cursor is `<changedAt>|<id>`, prefixed with p for a pin. Each original source reads at
most 500 rows. A scope's rows are kept 30 seconds. `counts` gives every kind's count under the same words, so the
kind filter can say what each holds.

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
  a Work file shows its kind's glyph. Filed rows store light and dark previews. Pages use the isolated
  preview window when available. Headless hosts keep a text preview. Private files keep no thumbnail.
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
  `bindSideFace("resources", …)` from `oneDocket/features/master/faces.ts`.
- **The word.** One Docket calls the thread menu's clean-up row "Clean up…" (`nameCleanUp` in
  `lib/threadMenu.ts`, set in `oneDocket/root/OneApp.tsx`), so "Resources" means one thing there. Classic keeps
  "Resources…".

## Real files

The Resources pillar (68) owns `resources`, `resource_houses`, `resource_folders`, `resource_thumbs` and the
`resource_words` full-text index. The host loads the list and tools on demand even with Work off. A house
belongs to one workspace and one master, project or workspace root. Subagents inherit the root thread’s
house. A sub-master has its own folder under its parent. The host fixes each folder name when it first
assigns it. Code projects keep the repo link and project id. Work projects use their LifeOS id when present.

On the job’s home the folder is `Resources/<project>/<master>/` in the job. A repo with no job uses
`.temp-code/resources/`. The host checks the current link, job, path components, Files sharing rules
and the real job root before writing. Only code checkout destinations run Git, from the checkout root
with system and global config disabled. The host pins the directory, verifies its identity before and after
writing, and writes through the open directory descriptor on Linux. Before writing any bytes, the host
checks that the open file and its expected entry have the same device and inode. Off Linux, the host
refuses to replace an existing resource because it cannot bind both paths of the rename. A remote job cannot receive a local write.
If an editor cannot use the house, it keeps its previous default. A thread never supplies a destination. The folder watcher and
each list read pick up files that arrive there. Files marks hold pins and read state. The move hook follows
a Files rename. Resources offers changes only for filed rows. Delete uses the job’s Trash. Undo restores
the file. A tombstone keeps the original transcript from bringing a deleted copy back.

`html_render` files project and batch pages at publish. Chats wait for **Keep**. The transcript keeps its
own copy. A .tcpage zip holds page.json, preview.md and picture entries keyed by content. The host seals
the HTML before storage and again before display. The saved copy drops scripts, remote images, frames,
refresh and external links. Its first meta rule denies all network loads. The reader uses an empty sandbox.
There is no guest link. Pinned looks become a .tcpics zip with captions and notes. Current looks open on the prototype stage.
The saved reader works without the thread. He and threads edit a set as below.

Archive and Delete try each outstanding page and picture set and proceed even when filing fails.
The host records failed source ids in `resource_filing_failures`. Backfill can retry surviving sources.
Deleting a thread can remove the only remaining copy of an item that failed to file. **Review older
files** in the tab lists batches and source sizes. Only the owner’s second press files that list. A change
to its contents calls for another review. The scan has no display page limit. The backup script
`scripts/box/restic-backup.sh` includes /srv/agents, and `70-backups.sh` leaves the job folders in it.

## Run records (R3)

Docket writes one `.tcrun` a master, `Run record.tcrun` in the master's house, from what the host holds: the
batch row, `batch_timeline`, `eta_planned` (the run plan until a plan record lands), the master's reviews and
the finish the ETA shows. `runFacts.ts` reads them into one `RunFacts`; `packRun` zips run.json, page.json (kit
parts) and preview.md. `RunRecords` (`runRecord.ts`) rewrites a record at most once in `RUN_EVERY` (60 s) while
`batchRuns.onChange` fires, and once more when the batch ends. A sub-master keeps its own record; its master's
names it.

- **No other writer.** `resource_file` refuses `.tcrun`; Files' edit verb and move refuse it
  (`refuseRunWrites`); a shell's write is replaced at the next rewrite. Rename and Move are refused in
  `resources.made.change` and left out of the row menu. Trash stops the rewrites and drops the stored page.
- **Fenced threads** follow the timeline's rule (`wordsReach`): such a thread is "A fenced thread", with no
  status line, review or decision of its own. Words from threads and step names have `](` broken with U+2060,
  so no link forms.
- **The page** lists each thread once: past 12, open threads in Threads and landed ones in Landed. An ended
  record names its day ("Finished Dec 19, 7:42 AM"); a cut timeline (`RUN_TIMELINE_MAX`) is said on the page.
- **Opening.** `resources.made.open` answers `{ page }`: `runPage.ts` writes the parts as a kit page under the
  page store (`run_<hash>/v<hash>.html`, one file a version) and the window opens it in the page viewer, local or
  remote, like any page. Classic has none of it.
- **Tests.** `run.test.ts` on `run.fixtures.ts` (three masters: live, finished, stopped). Pictures:
  `bun scripts/run-record-shots.ts --out <dir>`.

## Access

The window uses `resources.made.change` with the same owner check as Clear. All three deferred thread
tools use the app bridge’s own thread identity. `resource_file` copies an owned path or several pictures.
`resources_list` and `resource_read` offer the caller’s house only. The latter returns words, never a
host path. A thread may file proof pictures only from its own directory under ~/.one-docket-proof, into a
code project’s Git-ignored `.temp-code/resources/` outside every Work folder, including for a linked repo.
Private files have no search words or saved thumbnails.

`resource_file` takes at most 50 files, 25 MB each and 100 MB total. An HTML input is at most 2 MB.
The host checks all open descriptors before streaming bytes and verifies each picture as it reads it.
The folder scan skips new files over 25 MB. The `resourceWorker` entry handles page parsing and archive
packing off the server loop. Existing transcript pages keep the publisher’s size limit.
`resource_daily` records up to 500 MB per thread per UTC day, counting repeated inputs, refused writes and picture notes.
The allowance covers thread filing, automatic publish and updates to pinned looks. Owner Keep, archive
and backfill can recover older material independently.

## Picture sets

A `.tcpics` zip holds `set.json` (format 2: title, layout, pictures in order, notes, rev, private), its
pictures by content hash, and `preview.md`, the words search reads (empty for a private set). R2's format 1
reads as format 2: its caption becomes a label and its note a caption. The contract is
`src/shared/contract-resources-pictures.ts`; the code is `src/main/server/work/resources/pictures.ts`.

Every change is a list of ops (`add`, `remove`, `order`, `caption`, `layout`, `note`, `answer`, `done`) applied
as one write. An op on a picture or note that is gone refuses the whole edit in words. A set holds 200
pictures, 1000 notes and 100 MB at most; one added picture is 20 MB at most. `changeSet` takes the
`pictures:<id>` lock, reads, applies, and writes through R2's `file()`, keeping the set's maker, source and house.
On Linux the write goes through the held folder. A set that does not parse is never saved over.
On a Mac or a PC a picture set can be read and made, not edited yet: `changeSet` (and so `addLooks`) refuses
before it opens the set, and `editable` is false. `sets.editable` in pictures.ts is the switch tests turn.
The view's `editable` is also false where the set is out of reach or not writable, and the window then offers
no edit. The next release's first job, from the review: record the set's device and inode at every Docket write
and check them on the open handle; write the old bytes back on error; keep a pending row and recover it at
start-up. The unfinished in-place write is on the branch `r7-resources-r4-inplace`.

A set is read entry by entry, never whole (setFile.ts). `zipList` reads only the central directory and refuses
zip64, encryption, methods other than stored and deflate, duplicate names, more entries than a set holds, and
an entry that claims more than 1100 times its packed size. `set.json` (8 MB at most) is parsed in the resource
worker (`readSet`) under its time and heap limits; each picture inflates on zlib's pool with `maxOutputLength`
at its declared size. Packing runs in the worker too (`packSet`, stored, not deflated). A picture fetch opens
the set by its fenced real path, reads one entry, checks its hash, and caches it by the file's identity
(64 MB, one read per picture in flight).

The host vouches only for what it wrote: `resource_set_sums` keeps the hash of the last `set.json` it wrote.
A set whose `set.json` differs (made outside Docket, or rewritten in place) shows every picture, note and answer
by its maker, or `someone`; never `you`. The watcher lists a set it cannot read with no words.
New pinned looks join a looks set through `addLooks`, which keeps his captions, order and notes.

His window calls `resources.pictures.get` (with `watch`, a `resources-pictures` push per change),
`resources.pictures.edit` and `resources.pictures.new`, with the same owner check as `resources.made.change`.
An add from the window carries base64 `data`. `open` on a set answers `{ set }`. A picture reaches the window
only as a `tempcode-asset://` URL that `bytesUrl` mints on the set's host: the token names the set and entry,
never a path, and each fetch reads the set again and checks that it is still visible and the entry's hash
matches. A set in Trash serves nothing.

The window (`oneDocket/features/resources/pictures/PictureSet.tsx`) keeps which layout shows as its own state,
starting from the set's `layout`: switching between One, Side by side and All is never an op. Where the view
says `editable: false` it offers no edit (no Add picture, no note field or spot to point at, no Reply, Done or
Delete, no picture menu) and no banner. While the set is read, its bones are the body itself drawn from
`SAMPLE_SET`. Each picture holds a bone in its own shape until its bytes land; one that does not load says
"This picture is gone." in that shape, with no pins and no broken image. The strip's and All's pictures are
asked for only as they near the view. A `by` of `someone` reads "Someone".
`pictures/PictureSet.preview.tsx#SetOpened` pictures the set in its dialog for `ui:preview`.

A thread calls the deferred `pictures_edit` tool on a set in its own house. It adds by `path` only, opened
through `resource_file`'s checks; size, links and the 100 MB call total are checked before any byte is read,
and the added bytes count against `resource_daily`. A proof picture goes only into a private set.
`resource_read` gives a thread the set's outline: ids, labels, captions, sizes and notes, no pictures.
A set has no send, post or share of its own.

One Docket's viewer is `oneDocket/features/resources/pictures/`: `PictureSet` (one at a time, side by side
or all in a row; a numbered note on a spot, its answers and Done) and `NewPictureSet` from Resources.

## Tests

`resources.test.ts` covers the host, archive, sweep and refusals. `actions.dom.test.tsx` covers window controls.
`pictures.test.ts` covers the file, the ops, the requests, the asset scheme, the fence and `pictures_edit`;
`pictures.dom.test.tsx` covers the viewer. The set edits that write run on Linux only.

`today.test.ts` (each source, the scopes, paging, the cut, the cache), `pageTitles.test.ts`, `model.test.ts`
(days, merging, the view kept, `bodyOf`), `houses.test.ts` (who is asked, where a row is housed, the key that
stays equal), `threadMenu.test.ts` (the clean-up word).

## Proof

A read-only proof window (`scripts/one-docket-proof`) holds a `read` key, and `page.read` is `admin`: its page
tiles draw only pages already in the window's own cache (`<userData>/html-renders-remote/`).
