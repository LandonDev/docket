# Resources: what threads made for him

The plan is `.temp-code/plans/r7-resources.md`. This file says what is built. R2 adds real files to the original list. The host keeps the original plans, reports and Work files where they are.

## What counts

Resources is what a thread, the sister or he made **on purpose** for him to read or use, and every page a master
showed in its own transcript. One rule says so (`madeFor` in store.ts, and `MADE_SQL`, both made from `COUNTED`).
A row counts when its `source` is:

| Source | What it is |
|---|---|
| `tool` | filed by a thread with `resource_file`, `board_edit` or `pictures_edit`, or by the sister's one act |
| `folder` | a real file he or a thread put in the house's folder |
| `keep` | a turn's page he kept with Keep: Keep moves it to `keep` (a page kept before Keep had its own source moves once per database, at the host's first start (`resource_once`); a `publish` page moved later stays out) |
| `shown` | a page a master showed with `html_render`, a sub-master's too ("A master's pages" below) |

Run records (`.tcrun`) never count. The by-products stay where they already live and leave the list: any other
thread's `html_render` pages (`publish`, in the thread: a worker's, a subagent's), looks (`looks`, in the prototype thread), plans and reports (the
plan reader, the reports folder), hand-off files, and Work files nobody filed (the job's Files). Nothing is deleted
on disk; Keep takes such a page, and the rest are read where they live. The list, `counts`, the tab's find, the `resources.made` search source
and `resources_list` all ask that rule; there is no second "everything made" view, because each by-product already
has one home where he reads it and a second list would show the same thing twice.

| Kind | File | Window word |
|---|---|---|
| page | `.tcpage` | Page |
| looks | `.tcpics` | Pictures (the wire name stays `looks` for older hosts) |
| board | `.tcboard` | Board |
| document, sheet, deck | `.tcdoc`, `.tcsheet`, `.pptx` | Document, Sheet, Deck |
| report | `.md` | Report |
| file | anything else | File |

Every list row says its kind as the first fact of its second line, and every tile as the first word of its line
under the title (`Kind, who` wide, `Kind, when` narrow; a master's page says `Page: what it was about`; a count whose noun is the kind stands for it, "4 pictures"), with the kind's glyph (`KIND_GLYPH`, Resources.tsx). A page opens in the page reader (`page.tsx`), a plan or report in the markdown reader (`open.tsx`), a document, sheet or deck in the job's Files.

**A page's title.** A stored page holds no title: the title is in its `html_render` result. A master's pages take
theirs from `resource_pages` (below). For any other thread `pageTitles.ts` reads
each thread's results once, then only rows newer than its last read, and keeps the titles in memory. The read is
on the host's loop, so it goes in slices held to about 8 ms each (`SLICE_MS`): a run of rows that halves when a
slice ran long and doubles when it ran short (25 to 2,000 rows), with the loop given back after each. On the live
hot file a 2,000-row slice took about 3 ms and the largest master's 108,000 rows about 110 ms in all. A page whose
result is in no event row keeps its thread's name. Filing reads these titles; the list reads the filed rows' own.

## A master's pages

A page a master shows is in its Resources by itself, with no Keep (`shown.ts`, `filing.ts`, `ownMaster`). In a
master's own scope only that master's pages stand; a sub-master's stand in its own. A tab's Resources lists every
master's. `html_preview` pictures never count.

- **The table.** `resource_pages` holds a line a page: its title, when it was shown, the row of its transcript
  (`seq`), what it was about and how often its copy was tried. `resource_page_reads` holds how far each master's rows
  were read. The list reads these and no page file.
- **What it was about.** `Reading` (shown.ts) folds the master's rows, read on the reader worker. It is his newest
  message of the turn the page was shown in. In a turn a report started, it is the first sentence the master wrote
  after the page, else the last before it. A press the host wrote in his name, a forward and a summary order are not
  his message. `wordsOf` takes out notices, report blocks and picture stand-ins and says a file by its name, never
  its path. The row carries 200 characters (`ABOUT_LINE_MAX`), the open page the whole.
- **When it is read.** As the page's answer lands and again at the end of its turn (`heard`), and in the sweep.
- **Older pages.** 30 s after the start, and when a master's Resources opens, `fileOlder` files what was never
  filed: one page at a time, 250 ms apart, one try a start of the host and three in all. `meet` first gives every stored page its line, so a page
  is listed before its copy is made. A page he deleted has its row and never comes back.
- **A page with no copy** is listed while its live file exists, with no file actions. It is not in search or
  `resources_list`, which read the copy. When its house cannot be named here (its job's home is another computer),
  only its own master lists it.
- **Opening.** `resources.made.change` `open` answers the live page (`{ page }`, `kit` 0 for a page written by hand),
  and the sealed copy once the live file is gone; both with `about` and `at`, the thread and row. The reader says
  what it was about over the page, four lines until Show more, and **Show in transcript** closes it on that row
  (`PageAbout.tsx`). The master page brings its Transcript face forward for any such jump.
- **Shown again.** One title from one master in one house is one row: the newest, with `earlier` under it
  (`stackVersions`). Counts say it once. "2 earlier" under the row or the tile opens the rest. A pinned page stands
  by itself.
- **Keep** is not offered on a master's own page when its host names `resources.shown`.

**Why pages did not file.** Before 2026-12-24 a page with more than about 8 MB of pictures did not file: the parser held every
character of a picture's data in the worker's 256 MB. `packPage` and `unpackPage` now take the pictures out before the
page is parsed and put them back after, and a stored page may be 28 MB (`STORED_PAGE_BYTES`: the publisher's 25 MB and what the host adds).
On a Mac no copy filed either when the host's PATH held no `lsof` (taskLog.ts names it by its own place now). A page
still does not file where its job's home is another computer, where Git does not ignore the Resources folder, or past
the thread's 500 MB a day; the sweep has no daily limit.

**The list's cost.** A list judges each house once (`houseStands`) and each file by its own stat (`plainIn`):
400 pages took 360 ms before and about 40 ms after on a busy Mac. Opening and changing still ask `fenced`.

## Scopes

`resources.made.list` (`src/shared/contract-resources-made.ts`, read, relay `link`, host feature
`resources.made`) takes `{ master } | { project } | { workspace }`, an optional kind list, words to find in a
title or a maker's name, and a cursor. `src/main/server/work/resources/host.ts` reads the durable rows that count (`madeFor`); `src/main/server/resources/today.ts` keeps only the scope's threads (`scopeThreads`) and the page cursor.

- **master**: the master, every root thread that carries its id, a sub-master's threads, and every subagent
  under them.
- **project**: the threads of a code `projects` row, and their subagents.
- **workspace**: the threads whose workspace, or whose project's workspace, is that row. The projects are read once a
  list: every thread on the host is asked for its workspace, archived ones too.

Pinned rows come first, then newest first by `changedAt`. A cursor is `<changedAt>|<id>`, prefixed with p for a pin. `counts` gives every kind's count under the same words, so the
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
  says: "Nothing made for you yet" needs one answer, and the head offers no find and no kinds.
- **Nothing yet.** A scope with nothing in it at all says "Nothing made for you yet", and the head drops the find
  field, the kind menu and the List and Previews switch: there is nothing to find, narrow or view another way.
- **The head** never scrolls: what leads it, the find field, the kind menu with each kind's count, the List
  and Previews switch, and what ends it. The list's column header sticks under it.
- **The list** (look A): day headings (Today, Yesterday, Earlier this week, Earlier this month, then the month),
  rows of name over kind, maker over model, where it is housed when the scope is wider than one master (left
  empty when that is its maker's own name; the column is not drawn when every row shares one house, `oneHouse`),
  and the time. Today's and yesterday's rows say the hour; older
  ones the day.
- **Reading a page** (`page.tsx`). A page opens in the large dialog, as tall as the window (the markdown
  reader's height, so it never jumps), its title and its maker and time in the head. The page sits in the 768
  column it was drawn for, inside the dialog's 20px inset, on the app's background (the page paints that ground
  too, so it has no edge of its own). The frame fills the room; a taller page takes the height it reports and
  the dialog's one scroller scrolls it, measured again when the dialog's size changes; a page whose height
  answers each resize of its frame stops at the first answer: a report within 200 ms of the reader's resize, over the
  new frame by what the last was over the old (100vh and a margin) or in the same ratio (120vh). Any other report
  is growth and is followed. One bone holds the room until the page reports its size, which its bootstrap does
  before the frame's load. A frame here that loads with no report holds the protocol's "not found": "This page is
  gone", and so on another computer that is online; on one that is not, "‹Computer› did not answer", with Retry. A
  frame not loaded in 15 s says "This page cannot be reached right now", with Retry. The stored file is drawn as
  it is: no rule is added to it, and the frame, its sandbox and a kit page's CSP are the shared
  `HtmlRenderDocument`'s, unchanged (`page.dom.test.tsx`). What an author chose stays theirs: a page
  that paints itself dark in the light look, an image wider than 768. A page the sister filed through her act (source `tool`, maker a session with `sister_of`, host.ts `hers`) opens here as a kit page, drawn from its parts the way a run record is (`filedKitPage`); a master's page opens live; every other filed page, parts or not, opens sealed in the saved reader. Resources opens pages here; Classic, and
  One Docket's transcript Open page and a master's run page, keep `openHtmlRenderOverlay`.
- **Previews** (look C): the same days as tiles. A page draws its own first screen in the sandboxed page
  frame, in the reader's room (808 wide, the same 20px inset) scaled to the tile, so its text keeps a margin
  at any tile width, and only while its tile is within 600px of the screen; a look shows its thumb; a plan or a
  report draws its first lines (a 40-line head read, `fs.readPreview`) without the heading its caption says;
  a Work file shows its kind's glyph. Filed rows store light and dark previews. Until a master's page has its picture its tile draws the live page. Pages use the isolated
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
  `bindSideFace("resources", …)` from `oneDocket/features/master/faces.ts`. The face has no ports of its own: the
  `resources` slot holds the frame's (`holdPorts`), and the face reads them through `subscribeHeld`, so it waits in
  Resources' bones (`ResourcesBones`) while the slot is away (Overview, a utility page, launch) and draws the
  moment they come. Its tab, and the pane's fold control, wear the kit's dot while the master holds a resource he
  has not seen (`mark.tsx`; the seen rule and when the tab asks are in docs/agents/one-docket.md "The master
  page"), and the face reads its list again when the tab learns of a newer one (`again` into `useMade`).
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

`html_render` files project and batch pages at publish; a master's count at once (above). Chats wait for **Keep**. The transcript keeps its
own copy. A .tcpage zip holds page.json, preview.md and picture entries keyed by content. The host seals
the HTML before storage and again before display. The saved copy drops scripts, remote images, frames,
refresh and external links. Its first meta rule denies all network loads. The reader uses an empty sandbox.
There is no guest link. Pinned looks become a .tcpics zip with captions and notes. Current looks open on the prototype stage.
The saved reader works without the thread. He and threads edit a set as below.

Archive and Delete try each outstanding page and picture set and proceed even when filing fails.
The host records failed source ids in `resource_filing_failures`. Backfill can retry surviving sources.
Deleting a thread can remove the only remaining copy of an item that failed to file. **Review older
files** in the tab lists batches and source sizes. It saves other threads' older pages and looks from loss; they stay
by-products, out of the list; a page enters it when he keeps it from its thread. Only the owner’s second press files that list. A change
to its contents calls for another review. The scan has no display page limit. The backup script
`scripts/box/restic-backup.sh` includes /srv/agents, and `70-backups.sh` leaves the job folders in it.

## Run records (R3)

Docket writes one `.tcrun` a master, `Run record.tcrun` in the master's house, from what the host holds: the
batch row, `batch_timeline`, `eta_planned` (the run plan until a plan record lands), the master's reviews and
the finish the ETA shows. `runFacts.ts` reads them into one `RunFacts`; `packRun` zips run.json, page.json (kit
parts) and preview.md. `RunRecords` (`runRecord.ts`) rewrites a record at most once in `RUN_EVERY` (60 s) while
`batchRuns.onChange` fires, and once more when the batch ends. A sub-master keeps its own record; its master's
names it. Whose words stay out of a record (`RunSources.fenced`) is `runFence` (runFacts.ts): it reads the stored
rows (`registry.rowOf`) and each far thread's record once a pass, never the decorated thread, since a record asks
it once per timeline line.
A record reads its timeline back in pages of 200 on the loop, so `Store.batchFacts` reads each page off the index in its
order and sorts no more than a page (dbQueryPlans.test.ts pins it), and `BatchTimeline.reader` names the master's
workspace once for all of them. Its reviews come without their findings, and the resource worker zips the file (`runFile.ts`)
in a lane of its own; past `ZIP_WAIT_MS`, or when it fails, the loop does.

- **No other writer.** `resource_file` refuses `.tcrun`; Files' edit verb and move refuse it
  (`refuseRunWrites`); a shell's write is replaced at the next rewrite. Rename and Move are refused in
  `resources.made.change` and left out of the row menu. Trash stops the rewrites and drops the stored page.
- **Fenced threads** follow the timeline's rule (`wordsReach`): such a thread has no
  status line, review or decision of its own, and its title only where the master may read it (`readsNow`). Words from threads and step names have `](` broken with U+2060,
  so no link forms.
- **The page** lists each thread once: past 12, open threads in Threads and landed ones in Landed. An ended
  record names its day ("Finished Dec 19, 7:42 AM"); a cut timeline (`RUN_TIMELINE_MAX`) is said on the page.
- **Opening.** `resources.made.open` answers `{ page }`: `runPage.ts` writes the parts as a kit page under the
  page store (`run_<hash>/v<hash>.html`, one file a version) and the window opens it in the page reader, local or
  remote, like any page. Classic has none of it.
- **Tests.** `run.test.ts` on `run.fixtures.ts` (three masters: live, finished, stopped). Pictures:
  `bun scripts/run-record-shots.ts --out <dir>`.
## Boards

A board (`.tcboard`) is a free canvas of boxes, arrows and notes that he and a thread both edit. The file is
a zip of `board.json` (the board as it stands, with `rev`) and `ops.jsonl` (who did what, newest last). The
shape, the ops and the merge live in `src/shared/board.ts`; the host side is `work/resources/boards.ts`.
Every op names its fields, and the last writer wins per field, so his drag and a thread's rename of the same
box both land. A thread's Undo takes back only its own ops, and is refused when he has changed one of its items
since. His Undo also takes back what a thread did to his items, with the arrows that went with his boxes; the
log keeps his newest 100 entries however many a thread writes. Words are text on one line: no op carries
markup, line breaks or invisible characters, ids such as `__proto__` are refused, and the window draws words as
text nodes. A writer the log cannot vouch for reads as "~" (Someone), never as him.

His window calls `resources.board.open`, `.edit`, `.undo`, `.versions`, `.restore` and `.make` (New board);
each is `approve` and goes through `boardCall` (`work/resources/boardCalls.ts`), which refuses any socket but
his window (`needClearRefusal`). A thread calls the deferred `board_edit` (`app.resource`): no board and a
title makes one in its house; a `rev` older than the board's brings the whole board back as words, every other
thread named `Thread "<title>"`. Every change sends `board-changed` (`rev`, `by`, the ids changed).

Reading: the zip's directory is checked on the server loop without inflating a byte (`checkBoard`,
`zipRead.ts`: no zip64, at most 3 entries, sizes and ratios checked); the inflating and parsing run in the
resource worker under their own lock (`readBoard` job). A worker that fails throws; it never marks a file
damaged. A file that does not read opens empty and read-only, and nothing is ever saved over it.

Docket keeps each board's last good bytes and up to 30 versions in its own data
(`<dataDir>/resource-boards/<short id>/`), where no thread can write. A torn or damaged file opens from the
good copy, which is written back. A thread's save keeps the board as it stood first (one version per thread
per 5 minutes); his restore keeps the current board too, so a restore can be taken back.

The save follows the walls in Real files: on Linux through the job folder's open handle, elsewhere written
in place through a descriptor whose inode, link count and bytes (hashed through that descriptor) were checked
to be the board read, never renamed over. A board holds at most 400 boxes, 800 arrows and 200 notes; its
`board.json` at most 1 MB (past it the board refuses edits until something goes); its log keeps the newest
1 MB of lines; a file over 4 MB, packed or unpacked, opens read-only. `rev` is held to a safe integer. A
thread's edits count against its day in `resource_daily`. Boards have no share action yet.

The window side is `oneDocket/features/resources/board/`, on xyflow (`@xyflow/react`) in its own chunk:
xyflow gives pan, zoom, select, drag and resize; arrows and the rest are ours.
A board a thread made opens beside that thread, the way the Work canvas opens a file: the row routes to the
thread first and the board keeps to the thread's route (`board/store.ts`). The board takes the pane's left
70%, the thread stays live on the right, never under 360 px: the cover publishes `beside` or `over` and
OneLayout gives the thread that room (`data-board` on `app-shell`). The conversation toggle folds the thread;
under 840 px the board is alone and the toggle shows the thread under the board's header. His own board
covers the pane. One header row (glyph, the row's title, renamed in place through `resources.made.change`,
who made it and when, close, More, the toggle), a 32 px bar (Select, Box, Arrow, Note in words, who is on
the board, the zoom), a read-only answer's reason as one quiet line under it. More holds Undo and
"Restore an earlier version…" (`resources.board.versions`, `.restore`). A thread's name always wears its
mark; "~" reads "Someone". Reads go one at a time (`latestReads`).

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
packing off the server loop, on one worker thread a lane (pages and picture sets, boards, run records), started at the
first job and kept (`archiveJobs.ts`). Never a thread for each job: one that ends with work queued for the engine's
four helper threads waits for them, and once those are stuck it never ends, keeps its memory, and `terminate()` does
not help. Threads then pile up at about 30 MB each, and the host's memory is collected without the helpers until a
restart. A worker that fails or passes 15 s is given up and the next job starts another; with three given up and not
gone (`LEAVING_MAX`) no more are made, and a run record is zipped on the loop.
Existing transcript pages keep the publisher’s size limit.
`resource_daily` records up to 500 MB per thread per UTC day, counting repeated inputs, refused writes and picture notes.
The allowance covers thread filing, automatic publish and updates to pinned looks. Owner Keep, archive
and backfill can recover older material independently.

## Find

Each resource's words go into `resource_words` (FTS5: title, words) as it is filed or changed, at every road:
a page, a look, a tool's file, a picture set filed whole (its captions and notes, `packPictures`; never a private set's), a plan or report
filed. A private set and a resource in Trash keep no words. `Store.find` asks with every term quoted and a prefix,
so a search carries no operator (`ftsQuery`, words.ts).

The seam for picture sets (R4): an edited set's words come from R4's `packSet` (labels, captions, notes and
answers) and reach `resource_words` through the same `file()` road, so nothing here changes when R4 lands.

- **Search.** One Work source, `resources.made` (kind `made`, instant, search.ts): a hit stands in its job and
  sector, so the frame's fence shows a fenced thread or a job filter only what it may read. It opens in Files.
  ⌘⇧K, the picker and `work_search` all read it; its group is "Resources".
- **The tab's find.** `resources.made.list`'s `text` holds a row by its title, its thread's title, or its words
  in `resource_words`. In ⌘⇧K a hit found by a word inside shows those words, its title beside them.

Guest links for kit pages and picture sets are built on branch `r7-resources-r6-share`, unreviewed, for the
next release.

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

`shown.test.ts` covers a master's pages: the rule in code and SQL, what a page was about for each kind of turn, older
pages, a page that cannot be filed, versions, the fence and the list's cost. `resources.test.ts` covers the host, archive, sweep and refusals, and "find (R6)" the words at each filing road,
the search source's job and sector, and private and trashed rows. `actions.dom.test.tsx` covers window controls;
`SearchView.dom.test.tsx` a hit shown by its words.
What counts: "lists only what was made on purpose" and "files a project page at publish but lists a page only once he
keeps it", "carries a page he kept before Keep had its own source" (resources.test.ts); the kind on rows and tiles at both widths: `Resources.dom.test.tsx`, pictures from
`Resources.preview.tsx` (`List`, `Previews`). The sister's act: "the sister's one act" (resources.test.ts), sister.md.
`pictures.test.ts` covers the file, the ops, the requests, the asset scheme, the fence and `pictures_edit`;
`pictures.dom.test.tsx` covers the viewer. The set edits that write run on Linux only.

`today.test.ts` (the scopes, paging), `pageTitles.test.ts`, `model.test.ts`
(days, merging, the view kept, `bodyOf`), `houses.test.ts` (who is asked, where a row is housed, the key that
stays equal), `threadMenu.test.ts` (the clean-up word).

Boards: `shared/board.test.ts` (ops, merge, undo, words, the strict read, caps), `boards.test.ts` (the file,
the calls and who may make them, both sides at once, the house, the bounds, lying zips, a torn save, a
swapped file, versions and restore), `board/model.test.ts` (nodes, edges, arrow paths),
`board/firstPaint.test.ts` (xyflow stays out of One Docket's root and the Resources entry),
`board/store.test.ts` (a board keeps to its thread), `board/Header.dom.test.tsx` (rename in place, the maker), `promptBudget.test.ts` (`board.tool`).

## Proof

A read-only proof window (`scripts/one-docket-proof`) holds a `read` key, and `page.read` is `admin`: its page
tiles draw only pages already in the window's own cache (`<userData>/html-renders-remote/`).

## R5 hand-off: boards (`.tcboard`) in Resources

Branch `r7-resources-r5`, on origin/master, which holds R2.

### What is built

- **The file.** A `.tcboard` is a zip of `board.json` (boxes, arrows, notes, `rev`) and `ops.jsonl` (who did
  what). `src/shared/board.ts` holds the shape, the ops (`add`, `note`, `connect`, `move`, `size`, `rename`,
  `remove`), `applyOps`, `undoOps`, the strict `readBoard` and `boardText` (the board as words).
  `src/main/server/work/resources/boards.ts` reads and writes it under the resource's file lock.
- **Both edit at once.** Last writer wins per field, so his drag and a thread's rename of one box both land.
  A thread's Undo reverts only its own ops; his also takes back what a thread did to his items.
- **His window's calls.** `resources.board.open`, `.edit`, `.undo`, `.versions`, `.restore`, `.make`, all
  through `boardCall` (`boardCalls.ts`); a `board-changed` push to every window that opened a board.
- **Versions.** Docket keeps the last good bytes and up to 30 versions per board in its own data
  (`<dataDir>/resource-boards/<short id>/`). A thread's save keeps the board before it; More, "Restore an
  earlier version…" puts one back, keeping the current board first.
- **The thread tool.** `board_edit`, deferred, through `app.resource`. With no board and a title it makes one
  in the thread's house. A stale `rev` brings the whole board back as words.
- **The window.** A thread's board opens beside its thread (look E): the board on the left, never leaving
  the thread under 360 px, one 40 px header and a 32 px bar with worded tools. Under 840 px the board is
  alone and the toggle shows the thread. His own board takes the pane. It lives in One Docket only (`oneDocket/features/resources/board/`); Classic imports nothing
  from it. It is an xyflow canvas in its own lazy chunk, with Skullet bones while it loads. It has tools for
  select, box, arrow and note, zoom, Undo and close, plus a New board button on the Resources page.
  - A box he opens takes its name and line; a note takes its text.
  - A thread's change shows its name above the item for 6 s.
  - A refused edit puts the item back and says why in a toast.
- **Docs.** "Boards" in `docs/agents/resources.md`; this file.

### The walls, and where each is tested

| Wall | Test |
| --- | --- |
| A lying zip (zip64, 4 billion entries; 64 MB that says 100 bytes) answers at once, read-only, never saved over | `boards.test.ts` "a file that lies about its zip…" |
| The directory is checked on the server loop without inflating; inflate and parse run in the worker | the same; `zipRead.ts` |
| A torn save opens from the kept good copy, which is written back | `boards.test.ts` "a torn save opens from the kept good copy…" |
| A `board.json` that does not parse refuses edits, and its bytes stay | `boards.test.ts` "a file that lies about its zip…" |
| A thread removes his box and its arrows: his Undo, or a restore, brings all three back | `board.test.ts`; `boards.test.ts` "each side's Undo…", "keeps the board before a thread's save…" |
| His newest change stays undoable after 600 thread edits; a box a thread made stays once he joined or renamed it | `board.test.ts` |
| A file swapped in at the board's path before the write is never written (off Linux) | `boards.test.ts` "a file swapped in…" |
| A swapped Resources folder is never written through (Linux) | `boards.test.ts`, `it.runIf` Linux |
| Only his window may make a board call: not a bare local socket, a thread's, a host with no desktop, a link, an MCP key or a pending key | `boards.test.ts` "only his window may make a board call" |
| A thread never signs as him: its name is quoted (`Thread "The owner"`), a writer the log cannot vouch for reads "Someone" | `boards.test.ts` "a thread named like him…"; `board.test.ts` |
| Words stay on one line, without invisible characters (emoji ZWJ kept) | `board.test.ts` |
| Ids like `__proto__` are refused; the window keeps marks in a `Map` | `board.test.ts` |
| A stored `rev` is held to a safe integer | `board.test.ts` |
| A thread reaches only its own house | `boards.test.ts` "keeps a board to its house…" |
| A board past 1 MB of JSON refuses edits; the log keeps its newest 1 MB; a file over 4 MB opens read-only | `boards.test.ts` "bounds a board…" |
| A thread's edits count against its day (`resource_daily`) | `boards.test.ts` "bounds a board…" |
| xyflow stays out of One Docket's root and the Resources entry | `board/firstPaint.test.ts` |
| `board_edit` is deferred and measured | `promptBudget.test.ts` (`board.tool`) |

### Contract changes

- `contract-board.ts` (new): the six requests, `BoardVersion`, `readOnly` on the answer, and `BoardPush`.
  `contract.ts` joins them in.
- `capabilities.ts`: the six are `approve`. `contract-relay.ts`: the six are `link`.
- `contract-resources-made.ts`: `board` in `MADE_KINDS`, `BoardEditInput`, and the `board_edit` call.
- `apptools.ts` and `scripts/app-mcp-bridge.mjs`: `board_edit` (`app.resource`). `promptBudget.ts`:
  `board.tool`, 2,971 bytes, deferred.
- Database: none. A thread's edits use R2's `resource_daily`. Versions are files in Docket's data.
- **New dependency: `@xyflow/react` 13.1.0** (a devDependency, like the rest of the renderer). It gives
  pan, zoom, select, drag, resize and hit-testing that work the same under mouse, trackpad and touch. Writing
  that ourselves would be a large, fragile piece of code. It loads only when a board opens, in its own chunk.
  Arrows, boxes and notes are our own code. Because `bun.lock` changed, the next release needs a full signed
  publish, not a code-only update.

### Decisions

- Requests are `resources.board.*`, not `work.board.*`, because `isWorkMethod` sends every `work.*` to Work.
- Last writer wins per field, and each side has its own Undo. There is no lock and no "someone is editing".
- No share action. A board lives in his job folder like other resources. A share, when it comes, goes
  through `ctx.held.create` and his press.
- All four calls are `approve` and his window only. A peer or a phone key is refused.
- Arrows are our own SVG paths, not xyflow edges' handles. When two boxes share a band, the arrow runs
  straight across it; otherwise it runs from centre toward centre, border to border.
- A board opens fitted with 48 px padding (xyflow 13 reads a number as pixels) and a 60% zoom floor, so a
  phone-width window shows the middle at a size you can read.
- The save follows R2: an in-place write off Linux, no rename, and heavy work bounded by the sizes above.
- Pictures are made from the board's own code in headless Chromium, not `ui:preview`. jsdom cannot measure,
  so xyflow draws no arrows there.

- No Text tool: the board has no text item (boxes, arrows and notes only), so a Text tool would draw nothing
  the file can hold.
- No R2 frame for a board beside its thread existed, so the board builds its own: the cover takes the
  pane's left part and pads `app-shell` so the thread stays live on the right.
- Versions and the good copy live in Docket's data, not beside the board, so no thread can write them.
- A board is packed on the server loop: its input is a board we hold to 1 MB ourselves. Only reading a file,
  whose bytes anyone may have written, goes to the worker.
- A thread's Undo is refused once he has changed one of its items since; his Undo reaches a thread's
  changes to his items.

### Left for the next release

Cut from round 2 to make the release; not started:
- Security 1: making a board costs a thread a few hundred bytes of its day. Charge a fixed floor and cap
  boards per house.
- Security 7: a stale `rev` sends the whole board as words. Cap it near 64 KB and point to `resource_read`.

Done in passing by the window helper before the cut, tested but not asked for in this round: security 9
(`firstPaint.test.ts` starts from `OneApp.tsx`), 10 (one read in flight) and council 11 to 18 (`OpenFailed`,
two-line names, rename in place, the arrow's guide line, the kit's zoom button, a 75% floor when narrow, no
mark on a thread's own note, the mark's fade). The second look may hold them to the same bar or ask that
they wait.

### Not proven

- The Linux write and its swap test did not run here; this Mac takes the off-Linux path, and Windows takes
  that same path.
- `board-changed` is not in `RemotePushSchema`. A board open in a window on another host's link may not hear
  a push there. On his own host it does.
- The live window was not driven: the beside layout on his data, the fit percentages, the thread usable at
  360 px. The pictures use stubbed requests and made-up content.

### Pictures

`.handoff-pictures/board.{dark,light}.{1440,390}.png`, made-up content ("Garden shed rebuild").
