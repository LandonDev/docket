# A subagent's file in view

A Work thread hands work to subagents. This is how the host knows which file each one works on, and how the window
shows that file beside the subagent's transcript. The plan is `.temp-code/plan-ZzuLb4S9VV-n.md`.

## The record

One source, kept by the host from the subagent's own tool calls, never guessed in the window.

- **The rules** are pure and shared: `src/shared/work/working.ts`. A thing is an opaque `ref`, a canvas `kind`, the
  pane's `item` when it has one now, and the `effect` of the call: `read`, `open`, `write`, `suggest` or `held`.
  `touched` folds one touch: a change or an open moves its thing to the front and drops what was only read; a read is
  listed only while nothing was changed or opened, and then alone; an open never undoes a change; an equal touch answers
  the same list. At most `WORKING_MAX` (8) things, newest first.
- **The keeper** is `ctx.working`, `src/main/server/work/working.ts` (`WorkingKeeper`). It keeps each thing's private
  `CanvasSource` behind its ref in `sessions.working_json`, a host-only column no meta carries (`Store.sessionWorking`,
  `setSessionWorking`). The ref is a hash of the kind and the source (a thread's own item by its id), so it is the same
  after a restart and says nothing of the file.
- **Who records**: a Work subagent (`scope: 'work'`, a parent) whose every parent row is on this host. A root, a code
  thread, and a child whose parent is missing or on another host keep no record. Nothing records while Work is off;
  what was kept stays.
- **The row** carries the safe part as `SessionMeta.working` (refs, kinds, effects, items): never a title, a path or a
  range, since session rows go to every key with no path fence. The registry asks `workingOf` for a Work subagent in
  `decorate`; a change says that row alone again (`refreshOwnMeta`), and an equal report says nothing. `item` is never
  stored: it is looked up in the root's pane by kind and source each time the row is projected, and again when the
  pane's list changes (`CanvasStore.onListChanged`), so a tab closed or seated later reads true.
- **A move or a history import** carries the column with the row and keeps only what means the same on the other
  host: LifeOS rows, Google files and a thread's own items (`landedWorking` in `src/main/server/historyImport.ts`, which
  the move imports).

## How a tool reports

`tools.call` in `src/main/server/work/ctx.ts`, the one dispatch for Claude Code, Codex and Muse, gives each call
`ToolCtx.touch(thing, where?)`. A tool calls it once its target is resolved and admitted and the effect is true; a
refused call never reaches it, and what was said stands if the call then fails, since the change happened. A report
never fails the call: the keeper's fault is logged. A linked code thread's read and a Result's undo get no reporter.
`itemTouch(item, effect)` is the report for an item a tool reached.

Tools that report now:

| Tool | Says |
| --- | --- |
| `canvas_open` | `open` |
| `sheet_read` | `read` |
| `sheet_write`, `sheet_suggest`, `sheet_format`, `sheet_rule`, `sheet_table`, `sheet_page`, `sheet_note`, `sheet_chart`, `sheet_view` | `write`, or `suggest` when the write rule keeps it as a suggestion |
| `sheet_create`, `doc_create`, `slides_new`, `template_make` | `write`, of the item made |
| `doc_read` | `read` |
| `slides_read`, `slides_image` | `read`, with the slide it shows `{ slide }` |
| `slides_edit` | `write` or `suggest`, with the first slide it changes |
| `pdf_extract`, `pdf_page_image`, `pdf_fields` | `read`, with the page `{ page }` |
| `pdf_fill` | `write` or `suggest`, with the page of its first box or field |
| `pdf_export` | `write`, of the new copy as a file |
| LifeOS's `draft_mail`, `update_mail_draft`, `add_doc`, `update_project_doc`, `write_sheet_range`, `suggest_sheet_cells` | `write` or `suggest`, read from LifeOS's own answer by `addonTouch` (`AddonHost.observe`, installed beside the gate in `src/main/server/work/outbox/ctx.ts`); an answer it cannot read records nothing |
| `office_range_read`, `office_doc_read`, `office_slides_read` | `read`, of the Office file as `{ at: 'microsoft' }` on the host Office ran on |
| `office_range_write`, `office_doc_edit`, `office_slides_replace` | `write`, `suggest`, or `held` when the edit waits in the Outbox; the tool marks its answer and `workTools` reports it on the calling host, whether Office ran here or on a desktop (`officeReport`) |
| `windows_put` | `read`, of the workspace file it copied in |
| `windows_get` | `write`, of the workspace file it made |
| `doc_write`, `doc_suggest`, `doc_format` | `write` or `suggest`; a rewrite says where it landed, `{ block }` (`firstChangedBlock`, the first top-level block that differs: a hint, history keeps the author) |
| `form_read`, `dashboard_read`, `media_info`, `media_frames`, `meeting_read`, `meeting_find`, `google_doc_read`, `google_sheet_read`, `google_slides_read`, `frameio_refresh` | `read` |
| `msform_read`, `msform_answers`, `msform_find` (with `form`) | `read`, of the form by its own source (`at: 'msform'`) |
| `form_create`, `dashboard_create` | `write`, of the item made |
| `form_edit`, `msform_edit`, `media_note`, `media_chapters` | `write`, or `suggest` when the change waits for his review |
| `media_version`, `meeting_notes`, `dashboard_refresh` (one that read its page) | `write` |
| `dashboard_add`, `google_sheet_suggest` | `suggest` |
| `google_doc_suggest`, `google_slides_revise` | `suggest`, the held `google.edit`; `write` when a grant ran it |
| `meeting_open`, `frameio_open` | `open` |
| `form_publish`, `form_close` (reopening), `msform_publish`, `msform_settings`, `msform_close` (reopening), `msform_move`, `google_share`, `frameio_comment`, `frameio_add_version` | `held`; `write` when a grant ran it at once. `form_close` and `msform_close` that close say `write` |

A listing or search with no single target says nothing: `msform_list`, `msform_find` with no form, `frameio_browse`.
Nor do `msform_create`, which makes no form until his press, and `google_unshare`, which has no item to name.

`sheet_create` with no LifeOS makes its `.tcsheet` in the job's own folder (`madeSheetPath`), as `doc_create` makes a
`.tcdoc`, so a window paired from another computer can open it; makes there run one at a time, so two at once never
choose one name; a thread with no folder keeps it among the host's data.
A rewrite's `{ block }` is sent for a direct write alone (a quote's lines count as one block, and a nested list item belongs to the item above it, after a blank line too); a suggestion names no
place in the live text. A sheet or document tool given a `file` rather than an item reports the file's source; the view draws its tab from the
record. `slides_new` and `template_make` open a subagent's new item in its root's pane, where every other tool looks.

## Watching

A window that shows a Work thread whose subagents keep a record asks `work.watch { sessionId, on }` (read,
`src/shared/contract-work-working.ts`, handled in `src/main/server/work/ctx.ts`, kept by `WatchHub` in
`src/main/server/work/watching.ts`). A subagent's id watches its root's pane. The answer is the pane and the names of
its subagents' things that have no item there (`WatchName`: the subagent, the ref, the kind and a title: the one the
tool gave, the file's name, or the kind's word), each cut by the caller's fence. While on, that socket alone gets
`{ push: 'work.touch', pane, by, ref, item?, effect, where?, seq, at }` for that pane: never a touch whose source its
fence does not admit (a remote key and a path its roots do not reach; each touch is fenced by its own source, kept or
not), at most four a second for each item and agent (`TOUCH_GAP_MS`): under that one clock the latest write waits
apart from the latest other touch, so a read, an open or a suggestion never takes a write's place, and the last is
always sent, and the clock is keyed by the thing's ref, so a tab opening or closing never splits it; and `seq` rising per pane from the host's clock, so a host that restarted never sends one below what a window holds. A watch ends with its socket, on
`on: false`, and when Work turns off; a reconnect asks again. It is never relayed (`WORK_CORE_RELAY`): the pushes go to
the socket that asked, on the pane's own host.

## A thing with no tab

A sheet written by path, a document the LifeOS add-on made, a file a subagent made or copied has no item in the pane.
The view draws its tab from the record, and when it shows it the window asks `work.watch.seat { sessionId, ref }`
(operate, handled in `src/main/server/work/ctx.ts`). The caller's reach to the source is checked first, before any
copy or open; a thing whose item is in the pane answers it; else a file opens through the files pillar's own door
(`work.files.toThread` with `recent: false`: its kind, a dated copy of another computer's file, no recent) and any
other source through the canvas's open, which reuses a closed item of the same kind and source. Two asks at once make
one item, made under Work's own signal and fenced and dated for each caller; a file of another computer or the
Windows VM has its path checked by the host that holds it, through Files. A file of another computer opens as a copy here: the answer carries `copy: { host, at }` (whose file, and
when the copy was made), and the keeper keeps which item the copy is (`seat` on the thing, `WorkingKeeper.seated`),
since the copy's own source is its path here and no lookup by source would find it. That copy is used again, with its
date, when its tab was closed or a sibling subagent names the same file later (`savedSeat`): the file is read again from
its computer only on his Retry (`fresh`), which writes the copy's bytes under the same item with a new rev
(`ctx.canvas.bump`), so an open reader reads them again. At the pane's 32-tab cap it is
refused with the store's sentence, and the view offers Retry. It changes no
file and makes no held act.

`files_make`, `files_copy` and `files_move` say `write` of each file they made, copied, moved or renamed that a thread's
pane can show (`threadCanvasOf`); a change held for his press says `held` of the files it waits on.

## The harness's own edits

Claude Code's Write, Edit, MultiEdit and NotebookEdit and Codex's `apply_patch` changes say `write` of their file when
it is under the Work workspace's folder and a thread's pane can show it (`threadCanvasOf`). The registry
(`src/main/server/sessions.ts`) keeps the paths of each final call (`editPaths`; a patch's deletion left out) and tells
Work's hook, `harnessEdited`, once its result lands with no error; the turn's end drops what never answered. The
working part keeps those inside the folder (`harnessEdits`). Nothing is guessed from a shell's timing.

## The view

The look is docs/DESIGN.md "A subagent in a Work thread"; the layout and its departures from a master's child are
docs/LAYOUT.md "A subagent in the chat's place".

- **One door.** Every desktop open of a child goes through `subagentPort.openChild` (`src/renderer/src/lib/subagentPort.ts`,
  first-paint code with no imports). The rule it asks, `placeChild` (`src/renderer/src/work/watch/route.ts`, installed
  as the work-canvas chunk loads), sends a `scope: 'work'` child whose every parent row is listed on its own host into its
  root's pane while that pane's seat is mounted; anything else takes today's path. The Spawned, Finished, Needs you
  and Messaged rows, the single spawn's call, a Work research thread's explorers, the Agents rows and a face in the
  kind's bar use it.
- **The swap.** `ThreadView` keeps the root mounted and hands `CanvasSeat` the subagent's column as `watch`
  (`work/watch/SubagentColumn.tsx`, the `work-watch` chunk). The seat lists the things on the child's
  `SessionMeta.working` as tabs (`watchEntries`, `work/watch/watchSeat.ts`) and keeps the view's tab and fold in memory
  apart from the thread's saved view (`setWatch` in `work/canvas/store.ts`): `work.canvas.view.v1` is never written from
  it, and an `opened` push moves nothing while a subagent shows. The same item stays one mount, so an unsent edit is
  kept. The shown child feeds `session.focus` and the read mark; the right panel stays the root's.
- **Follow.** `watchShown` follows the newest thing with shared `dwell`; a wheel, press or key in the file
  (`CanvasShell.touched`, reported by the pane's body) leaves it. A following view tells the kind's body to go to the
  place last written (`onRejoin`, `rejoined` in `work/watch/follow.ts`) each time it comes to an item: on Follow or a
  press on the subagent's own tab, on opening, when dwell moves it to another file, and when a thing with no tab gets
  its item, from the seat's reply or the host's own pushes, whichever comes first, and when the view goes from one
  subagent to another on the same file, its body kept mounted (one effect in `CanvasSeat`, keyed by the subagent with
  the item and read from the store, so a takeover since the render tells nothing; a body not yet mounted hears it as it
  mounts). Dwell's
  last-write times come through `setWriteClock`.
- **Touches.** `work/watch/touches.ts` asks `work.watch` while a mounted seat's thread has a subagent with a record
  (`hasRecord`, `work/watch/record.ts`), again on a reconnect, and lets go with the last seat. It keeps the newest
  `work.touch` per item and agent, drops one older than the pane's `seq`, and turns them into who is at work on each
  item (`busyOn`, one timer a pane, one primitive key a seat reads: `useBusyKey`), the write clock, and the names of
  things with no item (`useWatchNames`, a ref tab's title). Each agent's newest write in an item, with its place, is
  kept apart from its later reads, so the tab's writing dot keeps its ten seconds and Follow's place stays on the write
  (`touchOf`). A write with a place but no item (a document written by path) is kept under its agent and ref until the
  item is known, then handed to it (`seatRef`), the host's order (`seq`) deciding against a write already there; the
  ref stays mapped to its item, so a later touch naming only the ref reaches the item's body as its own. A record that gains a thing with no item and no name after the watch
  answered asks `work.watch` on again for its name, once (`askNames`). A reopened socket starts the pane's `seq` again,
  and the write clock forgets a write once Follow's dwell is past. Times are this window's arrival times. Agents' hues
  (`agentHues`) are distinct in a file, clear of the people's and never 4 or 7.
- **Marks.** A busy tab draws working's still dot and is named "being written" (`CanvasTabs`); the kind's bar draws the
  agents at work beside the people (`barAgentsOf`, `KindBar`). A sheet marks each agent op it lays from elsewhere
  (`SheetSync.onApplied`, `work/sheets/agentMarks.ts`): the cells tinted with the grid's `recent` mark for `WRITTEN`'s
  hold and fade, the agent's outline on the cells it last wrote while the touches say it is at work there, and, in a
  following view of that subagent, each write and the last on a rejoin brought into view by a scroll alone
  (`showRange`, through Univer's Facade on `handle.api`): the range's tab picked, the grid scrolled at once, his
  selection never touched. Whether to scroll is read from the store as the write lands. It is a jump, not a glide:
  Univer glides only on its own curve and gives the seat no way to stop one, so nothing is left moving under his
  takeover. Each agent's last range lives on the item's `SheetSync` (`agentLast`), so a body shown again finds it. Only books whose
  `work.sheets.since` answers ops (LifeOS sheets, `.tcsheet` and package books) can mark cells; an Excel or Google
  snapshot only reloads.
- **Other kinds.** A kind's body hears its own item's touches (`onItemTouch`; `useItemTouches` and `useFollowedPlace` in
  `work/watch/live.ts`): a document tints the top-level block a write landed in (`where.block`) with `WRITTEN`'s hold and
  fade, a layer anchored at the text's top so the editor's DOM is never touched (`work/docs/writtenTint.tsx`), laid
  once the editor shows the block (or after `WRITTEN.waitMs` on the text as it stands). A following view brings the
  block into view with it, by the seat's glide (`glideScroll` in `work/watch/follow.ts`: the transcript's `DUR.drawer`
  on `EASE_OUT`, at once under reduced motion, one glide a pane at a time), and only while the view still follows that
  author on that item when the mark lands and at each frame; his takeover stops it, and the tint is laid either way; a deck picks the touch's slide in its strip (`slideKeyOf`); a PDF goes to
  the touch's page. A touch that names no place leaves the body as it is. A rejoin is read from the store
  (`watchOf`), since it is told before the view renders again. A mail draft shows in its tab as its own kind draws it.
  No agent caret in a document: the editor's presence is what its collaboration socket hears, and an agent's caret
  would need its writer on the host to publish one.
- **A tab from the record.** A thing with no item shows as a tab; shown, the seat asks `work.watch.seat` under the
  subagent's id and shows the item it answers before the record says so, with the pane's 36px "Opening <name>" row over
  the kind's bones meanwhile and the kind's failed `Empty` with Retry for a refusal (the tab cap's sentence among them),
  headed by the file's name where the watch gave one.
  A file no kind of a thread shows is refused in the host's sentence, with no Retry.
- **Elsewhere.** A file of another computer is a copy the pane's host made (`WatchSeatAnswer.copy`: whose file, and the
  copy's time). The view asks the seat once for each thing it shows and keeps the answer for the window
  (`work/watch/elsewhere.ts`), by the item, so every view of one copy shows one date. While the holder answers, the
  item's quiet line says "A copy", as of its time, with Retry; a kind's own quiet line (Read only) keeps its words and
  takes the copy's time after them (`withCopyLine`). While the holder's link is down (`linkIsDown`), the last copy stays
  under one amber (`needs`) line, the one place that names the computer: "<computer> is not answering", a copy as of
  its time, Retry; the copy still works, and a computer away is no fault of his. A Retry that could not read the file
  again says so in red, its reason after the copy's time, over the amber line too. Retry asks the holder's link to open
  again and the seat again (`fresh`); nothing reads a copy again by itself. A copy read again mounts its item's body
  again (a per-item count in the pane's key, read by the item the pane shows in every view of it, raised by a fresh
  answer or a later date, never by `item.rev`, which a move or a reopen raises too), so a reader shows the new bytes
  under the new date, and Back or another subagent on the same item keeps it mounted. Another window hears the item's
  rev move and asks the seat again, never fresh: a rev that came while a check was out is asked once it settles, and a
  check that failed is asked again when the link opens. A holder this window has no link to is never said to be away. A copy offers no Share and no History (`CanvasBodyProps.copy`).
  The copy, its refusal and its Retry are read by the item the pane shows (`useItemCopy`), so the thread's own view of
  it after Back says the same; a ref seated as an item that closed maps to nothing again (`pruneItems`).
- **Every way in.** App's open path asks `openWorkChild` (`src/renderer/src/lib/openWorkChild.ts`) after its focus of a
  thread already in a pane: a Work child the rule places (`workChildRoot`) opens its root's pane, then shows there. An
  approval toast, an Outbox item's thread, the Computer section's title, a Work Chats child row and search take it; a
  child already in a pane of its own (an older split) is focused as before, and search's split beside opens a Work
  child in place. The Agents row of the shown subagent is selected, and a Work subagent's row has no Open. The
  focus-composer key reaches the shown subagent's composer (`composerOnScreen`). The thread a shown subagent hides still
  asks: its question, hidden under the subagent wide or folded, has one window toast keyed to the shown subagent
  (`HiddenQuestionToast`, chrome/QuestionToast.tsx, riding the banners' chunk off the first paint), and the Needs you
  banner leaves it out as it does an approval's; the toast's Open, like an approval toast's title, sends the subagent
  Back (`bringThreadForward`) and unfolds the thread's conversation, so the card shows in a narrow pane too.

## The journey

J79 (`scripts/journeys/J79-subagent-file.ts`, shape A, fake provider) walks the feature in a built window. The root
spawns one subagent in a scripted turn (`scripts/journeys/lib/subagentProvider.ts`), and he opens it from the Spawned
row in the root's transcript. A second subagent he opens from its Agents row. The journey checks the sheet's grid and
the agent's tint on the second write, one approval notice for the root (its toast, and nothing else that asks) and none for the shown subagent, Follow and Back.
Its row in [work-proofs.md](work-proofs.md) lists what it checks. Its fifth step found that Allow or Deny on a shown
subagent's card sent nothing, since `onApproval` (App.tsx) looked only in the open threads; the card and Stop now find
the thread by id, and the step passes.

## What it cannot see

A file a shell or a script wrote, work in a Windows VM app by clicks (no file identity), LifeOS activity outside the
add-on path, and his own later edits.
