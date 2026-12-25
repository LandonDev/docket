# Work: the canvas pane and its items

The canvas is the pane beside a thread that carries a job (a Work thread, or
a job's thread in a repo) that shows what the thread is
working on: a mail, a document, a sheet, a PDF, slides, images and video, a
live browser, an item's history, a meeting, a form, a dashboard. This file
covers the frame every kind shares and how a kind plugs into it. The look
is docs/DESIGN.md "The canvas pane"; the plan's contracts are
`.temp-code/plans/work-architecture.md` §7.

**What is built:** the frame (tab row, the kind's bar, the fold, the one
review stepper, the selection bar with Ask, the composer's chip row, a
kind's own rows in More), the store with its methods, push, tools and move
hook, and both registries. All eleven kinds have their bodies, each
described in its pillar's file (work-mail.md, work-docs.md, work-sheets.md,
work-pdf.md, work-slides.md, work-media.md, work-browser.md,
work-history.md, work-meetings.md, work-forms.md, work-dashboards.md). The history
kind was seen in a running isolated instance (milestone 19's live run), and
the form and dashboard kinds in milestone 36's.

## The pane

A thread whose row says `scope: 'work'` has its view wrapped in `CanvasSeat`
(src/renderer/src/work/canvas/CanvasSeat.tsx), by `ThreadView`. The seat
reads the thread's open items (`useCanvas`, store.ts: `work.canvas.list`
once, then the `work.canvas` push) and seats them in `SplitShell`, the
frame a plan and a report already use:

- The seat is there before the thread has a message: a thread its host
  holds with no rows, or whose rows are still coming, is drawn by
  `SessionPane` as one muted line (or the skeleton) over the composer, and
  for a Work thread that word goes to `ThreadView` as `quiet`, in the
  chat's place inside the same seat, so an item opened before the first
  message (a file from the Files view) shows beside it at once, and the
  first rows replace the word without remounting the item. Before
  2026-11-23 such a thread skipped `ThreadView`, and a file opened from
  Files showed as a new chat with no viewer.
- With no item open the thread fills the pane as it always did. It sits in
  the same place in the tree with and without items, so an item arriving
  never remounts the transcript.
- With items, the shown item is at the left and the thread at the right.
  The item takes 70% (`ITEM_SPLIT`) and the thread never goes under 360px;
  the sash, its double-click reset and the conversation toggle are
  `SplitShell`'s. The tab row is the header's `lead`: tabs in the strip's
  chip shape (`CanvasTabs`), one item alone as a title with one muted fact,
  then the kind's `TabEnd`, More (the kind's own entries, Accept all,
  Reject all, Close, Close others) and the toggle. Tabs reorder by drag (`work.canvas.reorder`),
  close by their ×, on a middle click, and the arrows move along the row.
- Under the row, `CanvasPane` draws the kind's bar (`KindBar`), the one
  state line, the kind's body and the selection bar. Only the shown item's
  body is mounted; a kind keeps what it needs across a tab switch with
  `state` and `setState`. A kind says its own failures on the state line
  with Retry; a body that throws, or whose code never arrives, is caught by
  its chunk's boundary and said the same way (`bodyFailed`,
  CanvasPane.tsx: "Couldn't open this document", then a thrown sentence as
  it is, "It could not be shown" for a fault in the code, or "Its viewer
  did not load", and Retry); what the body fed the frame (its state line,
  stepper, mode, More) goes with it. Never a blank pane or a bare chip.
- Which tab is shown and whether the thread is folded are this window's,
  kept per thread in localStorage (`work.canvas.view.v1`). The items are
  the host's, so they are there after a restart and on every client.

### Closing an item

Every item beside a chat has its ×, the Files tab's own: on the selected tab and on the one under
the pointer, and always after a lone item's name (CanvasTabs.tsx). Before 2026-11-24 Close lived
only in More and on a tab's middle click, and a lone item had no tab to middle-click: the owner
found no way to close one. ⌘W (File → Close Tab) with focus on the item's side of the pane (its
tab row, its bar, its body) closes the item shown, never the thread: each `CanvasSeat` puts its
close in `canvasClosePort` (lib/canvasClosePort.ts, first-paint code) under its thread's id and
marks its tab row `data-canvas-seat`, and App's `onClosePane` asks the port first. Focus in the
chat keeps ⌘W's old meaning.

Every close, by ×, by More, Close others, a middle click or ⌘W, goes through one door
(canvas/closeDoor.ts `readyToClose`), the one a Files tab's close uses too: what the item's kind
still holds reaches the host first (`flushItem`: a sheet's waiting cells, a deck's open box, a
text's waiting words), then a live Office guest unloads (`leaveLive`), and only then does
`closeItem` tell the host. A send that failed or ran past 8 s asks first in the house confirm
(`askCloseUnsent`, Close Anyway; docs/agents/work-files.md "Closing the tab"), and Cancel keeps the
item. A kind that keeps what fails as a draft on this computer registers with `keeps` (a text file:
work-files.md "Drafts survive a crash"), and the ask then says its words are kept and offered when
the file opens again, never that they will be lost. Before 2026-11-24 the pane beside a chat called `closeItem` alone, so a
cell typed just before a close from there was refused by a host that had already closed the item
(the loss of landed/F-workbook-not-saved.md, by the chat's pane). Closing one item shows its
neighbour (`selectedAfter`); closing the last gives the chat the whole pane. A closed item opens
again from its chip in the thread (`work.canvas.open {itemId}`) or from Files (the same kind and
source opens the closed item again). Proof: `scripts/e2e-canvas-close.ts`.

What a kind keeps of an item outside its body (a sheet's book, a PDF's open file, a deck's
pictures: perf M7, each kept for a tab shown again) goes once the host confirms the item closed:
the canvas store tells `itemsGone` (canvas/gone.ts, no imports, so a kind's chunk takes it alone)
after `work.canvas.close` answers, and for an item a push no longer lists.

A subagent's `canvas_open` opens beside its root thread. A research or a
master thread of Work scope keeps its own board; its canvas sits to the
left of that view, which nobody has designed.

### A subagent in the chat's place

Opening a Work subagent from its root's transcript or Agents rows shows it in the root's chat place
(docs/agents/work-subagent-file.md). One door decides: `subagentPort.openChild`
(lib/subagentPort.ts, first-paint code with no imports) asks the rule this chunk installs as it loads
(work/watch/route.ts `placeChild`), which sends a child of `scope: 'work'` whose every parent row is
listed on its own host into its root's pane while the root's seat is mounted (`ThreadView` calls
`subagentPort.seat`); every other child, and every child before the chunk loads, keeps its old path. `ThreadView` keeps
the root's view mounted, hidden and inert under the subagent's column (work/watch/SubagentColumn.tsx,
the `work-watch` chunk), and hands the column to `CanvasSeat` as `watch`. The seat then lists only
the things on the subagent's record (`SessionMeta.working`) in the pane's order and follows the
subagent (work/watch/watchSeat.ts, follow.ts); the same item keeps its one mount, so what it holds
is never sent or lost by the swap. The view's tab and fold are memory alone (store.ts `setWatch`):
`work.canvas.view.v1` is never written from it, and an `opened` push moves no selection while a
subagent shows, so Back finds the thread's tab and fold as he left them. Its tabs take a
`TabRef` for a thing with no item yet (`CanvasTabs`), draw no ×, take no middle click and do not
reorder; More offers no Close and no Open. ⌘W anywhere in the view (the seat's root is marked
`data-watching`) and Escape on its tab row go Back. A wheel, press or key in a body reaches
`CanvasShell.touched`, which leaves Follow; a kind calls it itself only for input its body hears
alone. Ask puts its chip in the shown subagent's composer; History stays the item's.

## The registries

`CANVAS` (work/canvas/registry.ts) holds one `CanvasKindDef` per kind, each
in the folder of the pillar that owns it (`work/<pillar>/canvas.ts`;
`CANVAS_PILLAR` in src/shared/work/canvas.ts maps kind to pillar). The
types are in work/canvas/kind.ts, which a pillar imports. A missing kind
fails typecheck, and registry.test.ts loads every kind's chunk and checks
its `Body`.

`kindFor(source, { mime?, name? })` picks the kind for a thing to open: the
kind that claims the source (a LifeOS row by its table, a Microsoft file by
its Office app, a browser session, a Frame.io file), else the one that
claims the mime type (a Google file's own, or the hint's), else the one
that claims the file extension; null when none does. A pillar corrects its
own `opens`.

`kindForFile(name, mime?)` (the same file, on the work-canvas chunk's
barrel) is the one lookup for a file from outside: a drop, Open file…, a
mail's attachment. It goes by the extension, and by the mime type only when
the name has none, since a desktop's or a mail's type is a guess from the
name (`main.ts` arrives as `video/mp2t`). `doc_find`'s list, which the
host builds, reads extensions from `kindOfFile` (src/shared/work/docFind.ts);
registry.test.ts holds the two to the same claims.

## Fetched sources

An item whose bytes live elsewhere comes to the host before its kind opens
it: today a mail's attachment (`{at: 'mail'}`, work-mail.md
"Attachments"). A pillar registers the fetcher for its `at`
(`registerCanvasFetcher`, src/main/server/work/canvas/fetch.ts; the mail
pillar's `start` registers `mail`), and `work.canvas.fetch {itemId}` runs it
once per item into `canvas/<owner>/<item>/file/<name>`, a part file renamed
into place only when whole, with `work.canvas.fetch` pushes
`{itemId, received, total}` at most every 150 ms. `work.canvas.read
{itemId, offset, length}` gives the bytes back by range (8 MB at most a
read). A kind's host side opens the copy as it opens a file of his:
`fetchedPath` in pdf/file.ts `sourcePath` (the PDF and the deck), sheets/held.ts
`heldOf` (.xlsx, .xlsm, .csv), media/prepare.ts (a copy in the version's
cache, which the media host serves), the meetings service's start (the
recording) and formats/importer.ts (a document read into `<name>.tcdoc`
beside the copy, which the docs pillar holds read only: `fetchedItemOfPath`
knows any file in an attachment's folder; the window names that document by
the attachment's source and its item, never the copy's path, and the host finds
it with `attachmentPathOf`, docs/target.ts). No path of the canvas folder
crosses the wire: every kind names a fetched item by its id, which is how a
window paired by a key reads it past the fence, and the folder is no managed
root. `work.canvas.keep {itemId}`
copies the file into the item's workspace folder (`keepFetched`: Save to
workspace, and the first half of Keep as document). The window's list of those kinds is
`FETCHED_KINDS` (work/canvas/fetched.ts); a kind added there must read the
copy first.

In the pane (`CanvasPane`, `useItemFetch`) the kind's body and its own tools
wait for the copy: the kind's own bones meanwhile (`bones`, below), with a
4px bar and "2.1 of 8.4 MB" once the host says a size of a megabyte or more,
in the place the kind gives it: a document's first line, a sheet's formula
bar, a page's first line, over a deck's slide (`FetchState.tsx`); a failed fetch is `Couldn't open this PDF` (sheet, deck,
file) with the host's sentence and Retry, never bones. Once it is there the
bar has Download, then Save to workspace in a pane with a workspace, before
History, each its glyph alone in the narrow bar.

**A mail draft is Mail's own composer.** The `mail` kind's body (work/mail/MailCanvas.tsx) mounts work-kit's mailbox pinned to the draft's thread with only its pane: the same composer, column and centring as Mail → Drafts at every pane width, its head holding the draft's rounds and Show in Mail. A rewrite waiting in the draft takes no part of the body; the bar's stepper takes or leaves it ([work-mail.md](work-mail.md) "Rounds").

**A mail's file is read only until it is kept.** For an item whose source is `{at: 'mail'}`, in every kind, the frame takes no `mode`, `review` or `written` from the kind (frame.ts `useFrame`) and draws no History: the bar is the kind's own reading tools (pages, zoom, find, play), Download, Save to workspace and the ⋯. What an agent proposes on the private copy stays marks in the body. The host is as it was.

## Panes that are not a thread

A workspace's Mail view owns items as a thread does, under
`mailPaneOf(workspaceId)`: `CanvasStore.open` and `reorder` take it for a
Work workspace of this host (`workWorkspace`), and `workspaceRemoved` drops
its rows and folders. `CanvasSeat` takes `onAsk` for such a pane (Ask goes
where the view says; Open from Google… is not offered) and `chatToggle`
for the word and glyph of the toggle that folds what sits beside the items.

The Files place owns the item behind every file open in one of its tabs,
under `filesPaneOf(workspaceId)` ([work-files.md](work-files.md) "A tab").
`paneWorkspace(owner)` answers the workspace of either pane, null for a
thread. A pane owner is no session: `ctx.scopeOf(owner)` is null, and
whoever acts on its items is his own window, so a kind asks
`sharedOf(ctx, source)` (work/files/policy.ts), never the owner's scope,
whether others can open a file. Four things the store does for panes:

- `forWorkspace` lists the items of a workspace's **threads**: pane owners
  are left out in the query, before its limit, and listed only with
  `panes: true`. A tab is never taken for a thread.
- A Files pane's item is **deleted** when it closes (`close` calls `remove`
  for it): its row, its folder, and what every pillar kept for it. Each
  pillar hears `WorkModule.itemsRemoved(items, ctx)` with the items as they
  were, as it hears `sessionsRemoved` for a deleted thread; a deleted
  workspace's panes are said the same way (`removePanes`). The 33rd open
  there is refused as "32 files are open. Close one to open another."
- `inside(fn)` holds every push back until `fn` has returned, for a caller
  that changes items inside a savepoint of its own (a Files tab and its
  item are one transaction); a throw sends none.
- `replace(owner, oldItemId, open)` (`ctx.canvas.replace`) opens one item in
  the place of another of the same owner as one step, and
  `onItemReplaced` tells whoever keeps a seat by the old item first: a
  Files tab follows a Word file to the document made of it.

A remote key sees a thread's item it could not name cut to its file's name
(`fencedItem`); a Files pane's item is cut to nothing, since its tab was
opened by browsing a folder the key may not list.

`ACT_VIEWS` (work/acts/registry.ts) holds one `ActKindView` per held act
kind, in `work/<pillar>/act.ts` for the pillar `ACT_PILLAR` names.
`chunk: null` means the Outbox's generic view (the summary and the payload
as text); a pillar gives a kind its own by pointing `chunk` at a module
that exports `View`. The Outbox draws them (work/acts/ActView.tsx,
[work-outbox.md](work-outbox.md)).

## Registering a kind

The document kind, as its thread would write it. Nothing outside the
pillar's folder changes.

```ts
// src/renderer/src/work/docs/canvas.ts
import { defineChunk } from "../../lib/lazyChunk";
import { Doc } from "../icons";
import { defineCanvasKind } from "../canvas/kind";
import type { DocState } from "./DocumentCanvas";

export const documentCanvas = defineCanvasKind<DocState>({
  kind: "document",
  label: "Document",
  icon: Doc,
  opens: { sources: [{ at: "lifeos", table: "docs" }, { at: "microsoft", app: "word" }], ext: ["tcdoc", "docx"] },
  phone: "web",
  guestable: true,
  chunk: defineChunk("work-docs-canvas", () => import("./DocumentCanvas")),
});
```

A kind that holds more than one sort of file may give `iconOf(item)`: the tab and a lone item's title wear that
glyph (`glyphOf`); the media kind gives a video the video glyph and an image the picture's, as Files' rows do.

```tsx
// src/renderer/src/work/docs/DocumentCanvas.tsx: the chunk. `Body` is required; `Bar` and `TabEnd` are optional.
import { useEffect } from "react";
import type { CanvasBodyProps, ReviewAdapter } from "../canvas/kind";

export interface DocState { scrollTop: number }

export function Body({ item, source, env, state, setState, shell }: CanvasBodyProps<DocState>) {
  const doc = useDocument(env, source);            // the pillar's own data
  const changes = doc.pending;                      // [{ id, group, … }]

  // Who else is in it, and what the agent does to it.
  useEffect(() => shell.presence(doc.people), [shell, doc.people]);
  useEffect(() => {
    shell.mode({ value: doc.shared ? "suggests" : "writes", set: doc.setMode, note: doc.shared ? "Others can edit this, so changes wait for you" : undefined });
    return () => shell.mode(null);
  }, [shell, doc.shared, doc.setMode]);

  // The pending changes: the pane draws Previous, 2/6, Next, Reject, Accept, and Accept all in More.
  useEffect(() => {
    const review: ReviewAdapter | null = changes.length === 0 ? null : {
      groups: doc.branches.map((b) => ({ id: b.id, label: b.label, by: b.by, count: b.count })),
      index: doc.caretChange,                       // -1 when the caret is in none
      count: changes.length,
      step: (to) => doc.goTo(changes[to]),          // scroll it into view and outline it
      accept: (which) => doc.accept(which),         // a number, { group }, or "all"
      reject: (which) => doc.reject(which),
    };
    shell.review(review);
    return () => shell.review(null);
  }, [shell, changes, doc]);

  // A source that did not answer: one line over the last copy, read only, with its one action.
  useEffect(() => shell.statusLine(doc.error ? { tone: "failed", word: "LifeOS did not answer", detail: `Read only, as of ${doc.asOf}`, action: { label: "Retry", run: doc.retry } } : null), [shell, doc]);

  // A selection: the pane floats Ask over it; Ask puts the chip in the thread's composer.
  const onSelect = (text: string, rect: DOMRect | null) =>
    shell.selection(rect ? { chip: { kind: "selection", label: `“${text.slice(0, 40)}”, ${item.title}`, ref: source, quote: text }, rect, tools: <CommentButton /> } : null);

  return <Editor doc={doc} scrollTop={state?.scrollTop ?? 0} onScroll={(scrollTop) => setState({ scrollTop })} onSelect={onSelect} />;
}

/** The kind's own tools in the bar, after the mode. */
export function Bar({ shell }: CanvasBodyProps<DocState>) {
  return <Button variant="ghost" size="xs" onClick={shell.openHistory}>History</Button>;
}
```

What a kind should know:

- `shell` is stable for an item, so an effect may depend on it. Each feed
  replaces what the kind said before; null takes it back. The pane forgets
  every feed when another tab is shown, and drops a call that comes late
  from a body that left.
- The feeds: `review`, `selection({ chip, rect, tools })`, `presence`,
  `mode({ value, set?, note? })` (null: the kind has no mode; no `set`: the
  mode shows and cannot be switched), `statusLine` (`failed`, or `needs`
  for the one amber case, a source that needs the person to sign in; with
  `wrap`, a word that wraps (a long computer's name) puts its detail on a
  12px muted line of its own under it, on the word's edge and wrapping too,
  so "The draft is kept in LifeOS" is never the part cut off),
  `written({ text, undo? })` (what the agent last wrote directly, in the
  stepper's place), `detail` (one fact after a lone item's name: where a
  browser runs), `ready(open)` (whether the item has opened: History, which
  the pane draws for a `history: true` def, waits for the kind's chunk and
  is held back while the kind says false, so a loading or failed item is
  never a bar holding History alone; a kind that never says is drawn as
  opened. The document says it; a Word file being imported says false),
  `saved({ state, at?, where?, pending?, detail?, actions? })` (what saved
  means for the item now: `saved`, `saving`, `offline`, `conflict`,
  `readonly`, `copy`, `downloading` or `asleep`, kind.ts `SavedLine`. The
  frame keeps it in `feeds.saved` and draws it nowhere beside a thread; a
  file's header in the Files place reads it. Call it as `shell.saved?.(…)`:
  a kind saves as he works, says `conflict` with Reload and Keep mine as a
  copy when the file changed under it, and flushes when its body unmounts,
  since a tab can close under it from another window. The `file` kind's text
  (files/fileSession.ts) that could not reach the host says `offline` with
  Retry, and goes again by itself when the link opens again (`reopened`, on
  the link's `onOpen`): saving, then saved, or `conflict` where the file
  changed meanwhile).
  The calls: `openHistory()` opens a `history` item on the
  same source; `ask(chip)` puts a chip in the thread's composer, unfolding
  the thread first, as the selection bar's Ask does; `held(ref)` opens a held act where held acts are shown
  (`onOpenHeld` in work/canvas/held.ts, which the Outbox registers).
- An item of a kind this build does not know (a host a release ahead made
  it) is never a crash: every lookup by an item's kind goes through
  `kindDefOf` (registry.ts), which stands a plain file in for it. The tab row
  draws it by its name with the file glyph, and the pane says "Update
  TempCode to open this" with no bar and no History; the tabs beside it work
  as before.
- A kind's own pillar tells Files three more things on the host, through
  registries that are empty until something registers and are kept whenever
  it does (src/main/server/work/files/hooks.ts, which imports only types):
  `registerFileMaker(kind, { forms, blank(target) })` writes a blank file of
  a form its editor then edits in place (`FileForm`,
  src/shared/work/fileForms.ts), at a path Files hands it and moves into
  place itself; `registerFilePreviewer(kind, (source, { page, width }) =>
  PNG)` draws one page; `registerFileMoved((from, to, { db }) => …)` re-keys
  what the pillar keeps by a file's path, inside the rename's own savepoint.
- A kind's loading view is its own shape: `bones(item, progress)` on its
  `CanvasKindDef`, a small piece outside its chunk (the sheet's `SheetBones`,
  the deck's `DeckSkeleton` in slides/bones.tsx, the PDF's `PageSkeleton` in
  pdf/PaperBones.tsx), drawn by the pane while the kind's code comes, while a
  fetched file's bytes come and while a read is asked again (`PaneBones`, the
  `again` of `OpenFailed`), and by the body for its own first wait, so the
  chunk's wait and the data's read as one. A kind with none draws a
  document's, `ItemBones` / `ItemSkeleton` (work/canvas/ItemBones.tsx): a
  title and paragraphs in the editor's own type and rhythm, its column the
  document's (the margin's 296px from `MARGIN_FROM`, read off the pane). A
  failed load shows its failure, never bones; a title known at once (the
  item's name, a fetch's progress) stands outside them, as it is. The bar's
  place while the kind's code loads is one `Bone` (`data-bar-bone`).
- A document's live copy waits under `DocTextBones`, the same paragraphs,
  given to work-kit's editor as its `fallback` through `useTextBones` (and
  the format row's place under `FormatRowBones` until the text is in), never
  work-kit's own grey bars; trouble before any copy came hands the place back
  to the editor's read-only view under its line. lib/bonesGuard.test.ts holds
  every `DocumentEditor` to it.
- The tab row scrolls when its tabs pass what fits, past their 36px floor
  (CanvasTabs: `OVERFLOW_FADE` and `useOverflowEdges`, the title strip's
  settled row), and brings the selected tab into view. A tab names its item
  as he reads it, through Files' `shownName` (no ".tcdoc" or ".tcsheet": the
  glyph says the kind), and tabs that share a start keep the word that tells
  them apart (`tabEnds`); under 5.5rem of name the start goes whole and the
  end is drawn alone (`TabName`, shared with Files' row).
- The stepper prints "2/6" with a change in hand, and the count alone ("6")
  with none (`index` -1), never "0/6". Next then takes the first change,
  unless the adapter says `enter: false` (stepping from there shows nothing,
  as on a form's Responses), when it is not lit.
- While the item's host link is down, every kind's Reject and Accept rest,
  with More's Accept all and Reject all, and the steps stay live: one hold in
  the bar (`useLinkHeld`, KindBar.tsx, on `useHostLinkDown`), the same as a
  kind's own `verdictsHeld`. No kind holds it on its own.
- While a kind's code loads, the bar holds a 12px bone in its tools slot
  (`data-bar-bone`), the document's own, so the body does not drop 32px
  when the code lands. A kind whose code has no `Bar` and no History says
  so (`bar: false` on its definition: the file kind), and holds none, so no
  bar comes for a moment and goes, taking the body up 32px. The tools that
  replace the bone (24px buttons for its 12px) stand in the same 32px bar:
  nothing under it moves. A document he may edit keeps its format row's 36px
  from the first paint (`rowKept`, DocumentCanvas.tsx), and a sheet keeps its
  row's bone until its view names its controls (SheetBody.tsx), so neither
  body drops when the editor draws its row.
  A load that failed holds no bone (nothing is loading): the body says
  "Couldn't open this document" with Retry, and Retry loads the code again
  (`useKindLoad`, `loadAgain` in CanvasPane.tsx). Only once it lands are
  the bars and bodies of every pane that saw it fail woken together, so no
  pane shows its kind's tools over a body that still says it could not
  open; a Retry that fails again wakes none. lib/lazyChunk.tsx is
  unchanged.
- The bar is drawn only while the kind has something in it. Its order is
  fixed: people, the mode, the kind's `Bar`, History (drawn by the pane for
  a def with `history: true`), then the stepper or the written line.
- A `Bar` that renders nothing (null, or an empty fragment) leaves no bar
  when nothing else is fed: the bar is then drawn only while its tools
  slot (`[data-canvas-tools]`) has something in it, by a CSS rule
  (`BAR_TOOLS_ONLY` in KindBar.tsx), and the `Bar` stays mounted so it can
  fill it later. A meeting with no recording yet has no bar.
- Once the kind's own `Bar` has drawn something for an item, the bar keeps
  its 32px: tools that go from a bone to nothing and on to Share never move
  the body up and back (`useHeld` in KindBar.tsx, read before paint from
  the tools slot). The pane's bone while the kind's code loads
  (`data-bar-bone`) does not count, so a meeting with no recording still
  has no bar. A kind that has nothing yet but whose bar is coming draws
  `BarHold` (canvas/barHold.tsx), an empty mark that keeps the slot from
  being empty: a Word file while it becomes a document does, since the
  document has a bar, and it is no bone, which a failed import would leave
  standing.
- A shut item lets the hold go, so no empty 32px band stands over it: the
  centred failure (`OpenFailed`) and a PDF's password ask tell the pane
  while they show (`useShutsBar`, `BarShut` in canvas/barHold.tsx, held in
  `CanvasPane`'s state), and so does a quiet line that ends with History
  (an item he can only read). The bar is then drawn only for what it still
  holds, and History is not offered; Retry brings the kind's bone, and the
  hold, back. A damaged file (`damagedFile` in lib/workErrorWords.ts) is
  offered no Retry, which would read the same bytes again; only the press
  that can help, where the kind gives one. One rule for the document, the PDF, the deck and the sheet;
  the hold's mark alone (`BarHold`, a Word file becoming a document) counts as
  nothing once shut, so a failed import leaves no band (`BAR_TOOLS_ONLY`).
  A bar with no hold whose tools are all ones the narrow form hides
  (`data-narrow-hide`: a read-only sheet's Share, which goes to More there)
  draws nothing in the narrow form: a container query on the box around the
  bar (`BAR_BOX`, `@container/barbox`, 580px of box being the bar's 560px
  content box), since the bar cannot hide itself by its own query.
- A mode he cannot change ("Agent suggests" with no menu) is a Tab stop
  whose tip says why, where the kind gives a reason (`CanvasMode.note`:
  "Others review this, so the agent's notes wait for you").
- The kind's tools slot takes the bar's free room, so a tool given
  `ms-auto` sits at the slot's end, just before History and the stepper.
- The bar is a size container (`@container/bar`), and under `BAR_NARROW`
  (560px of canvas) it takes its narrow form by CSS alone, the same at run
  time and in a static render: the people go, the mode reads "Suggests" or
  "Writes" (the full words stay its name and its menu's rows), History is
  its glyph with a tip, and the stepper drops its group's name and trades
  Previous and Next for one Next that goes round from the last change to
  the first ("Step to the next change"), keeping "1/3", Reject and Accept,
  so every change is reachable before any is decided. While the adapter is
  `held` every step rests too, the count still drawn. The end group gives
  up room only through words (the group's name, a written line); History,
  the count and the verbs never shrink, and the bar clips rather than
  spill. The narrow form starts when the bar's content box (its width less
  its 20px of padding) is under 560px.
- A tool is whole or hidden, never cut mid-word by the slot's clip. A kind
  marks each tool that can go in the narrow form with `data-narrow-hide`
  (any element in its `Bar`; a switch, a long label, a second verb), and
  the tools slot hides it under `BAR_NARROW` (`TOOLS_NARROW` in
  KindBar.tsx), and above it too while the slot cannot hold its tools
  (the slot's `data-tight`, set by `useTight` from its scroll width, kept
  until the slot is as wide as the tools needed). An unmarked tool is
  clipped to the slot like any overflow, so what a narrow bar still needs
  stays unmarked and must fit beside the stepper; the kind can also use
  `NARROW_HIDE` on a part of a tool (its word beside a glyph).
- `more(entries)` puts the kind's own verbs in the pane's More, first,
  over the frame's own (Accept all and Reject all, then Close and Close
  others): `{ id, label, icon, disabled?, run }`, each a 14px glyph and a
  verb as every menu row is. A `run` that throws or rejects is said once
  in the thread's toast stack. Like every feed it is forgotten when
  another tab is shown; null takes the entries back. It is optional on
  `CanvasShell` only so a stand-in shell written before it still types;
  the pane always gives it.
- A pillar that is not the item's kind adds a verb to an item's More through
  `registerItemVerb` (`src/renderer/src/work/canvas/itemVerbs.ts`): `{id, label, icon,
  when(item, kind), run(item, {environmentId})}`. The pane's More lists the verbs whose
  `when` holds after its own rows and before Close. Money's File as receipt is the first
  (docs/agents/work-money.md).
- `state` is undefined until the kind keeps something; it is one value for
  `Body`, `Bar` and `TabEnd`, held in memory while the window lives.
- `ReviewAdapter.index` counts across all groups, from 0. With more than
  one group the stepper names the group the current change is in.
- A glyph only Work draws goes in work/icons.tsx, never chrome/icons.tsx,
  which is in the first paint.
- Tints for a change, a selection and the rest are tokens
  (docs/DESIGN.md "Canvas tints"): `bg-(--add-bg)`, `bg-(--del-bg)`,
  `bg-(--sel-bg)`. A pillar adds no token.
- A test can drive the frame with its own kinds: `<CanvasSeat kinds={…}>`
  and work/canvas/testkit.tsx (`fakeHost`, `drivenKinds`).

## Where this differs from the architecture's §7.3

The types are the contract a kind builds to; where they differ from
`work-architecture.md` §7.3, this file is right.

- `shell.mode` is a feed, `mode({ value, set?, note? } | null)`, not a
  property with `setMode`: the kind knows whether an item is shared and its
  own tools must honour the mode, so the kind keeps it and tells the pane.
- `shell.selection` takes `{ chip, rect, tools? }`, not a bare
  `ContextChip`: the bar needs to know where the selection is and what the
  kind's own controls are.
- `shell.written`, `shell.detail`, the def's `history` and the chunk's
  `TabEnd` are added, each for a part of the approved design §7.3 has no
  home for (the line after a direct write, where a browser runs, History in
  the bar, the switch to real Excel in the tab row).
- `state` is `S | undefined`: the pane cannot know a kind's first state.
- `Bar` and `TabEnd` take the body's props; there is no `CanvasBarProps`.
- The types live in `kind.ts`, and `registry.ts` re-exports them.
- The push is `work.canvas` (the naming rule) and carries `opened`;
  `work.canvas.open` takes `itemId` to open a closed item again.

## Opening a file from outside

A file dragged from the desktop (Finder, Explorer, a Linux file manager)
opens in the viewer of its kind; so does one picked with From this computer…,
the last row of Open beside chat… (below), or the File menu's Open File…,
through the system's open dialog.

**Where a drop opens** (work/canvas/fileDrop.tsx, `dropPlaceOf`). One
listener on the document, mounted while Work is on (`FileDrops`, in
WorkRailHost), marks a file drop that means "open" in the capture phase
(`claimFileDrop`, lib/workSwitch.ts), so the composer, which takes a drop
anywhere else in its pane, lets it pass (`fileDropClaimed`); it acts in the
bubble phase, and only when no surface inside took the file first
(`defaultPrevented`):

| Where | Opens in |
|---|---|
| a Work thread's pane, anywhere but the composer's box | that thread's canvas; the wash covers the canvas when it has items, else the pane |
| a job's thread in a repo | attached to the message, as in any code thread; Open File… opens one beside it |
| a Work draft's pane (a Work workspace's or a Work Chat's draft), anywhere but its composer | the draft, made a thread first (`ensureCreated`) |
| a Work view (`[data-file-opens]` on its region: Files, Tasks, Mail and the rest) | a Files tab of the view's workspace, as a double-click on its row in Files: the file kept in the workspace's folder under the Files pane's upload (`landFile` with `filesPaneOf`), then `openInFiles`, one tab a file with Files shown, a file no kind of ours shows too; no thread starts (openOutside.tsx `openInFilesTabs`) |
| the composer's box | attached to the message, as before |
| a surface that takes files itself: a document (makes a document of a Word, markdown, HTML or PDF file), an empty meeting (its recording), Mail's composer (an attachment) | that surface, as before |

Nothing moves while a file is dragged. The wash goes when the drag leaves:
a drag from the desktop that leaves the window sends nothing more, so no
dragover for 350 ms ends it (`DRAG_QUIET_MS`). Code workspaces are out of it:
a code thread's or code draft's pane keeps the composer's drop. Open File…
in the File menu is greyed unless a thread that carries a job, a Work draft or a Work view is in front
(`workFilePort`, which the router fills; lib/openFilePlace.ts `filePlaceOf`).

**Which kind.** `kindForFile` (above). Several files at once open one after
another, the first shown and the rest as its tabs. Files no kind shows are
one toast, "No viewer for <name>", whose action, Add to the thread as a
file, puts them in the thread's composer as attachments (`giveComposerFiles`,
lib/composerDrafts.ts). From a view every file opens in Files instead
(above).

**Where the bytes go** (work/canvas/fileOpen.ts, `openFiles`; for a job's thread in a repo "the workspace's own folder" is the job's, never the repo's: attachmentDir.ts `workspaceFolderOf`). A file a kind
shows is uploaded to the thread's host with `attachment.begin {into:
'workspace'}`: it lands in the workspace's own folder under its real name
(`keptFileName`, `Name (1).ext` on a collision), or the thread's attachment
dir for a Work Chat (which goes with the thread: deleted with it, or 30 days
after it is archived), and opens as `{ at: 'file', host, path }` like any file item,
which Files and `doc_find` then list as the folder's. A file already inside the
workspace's folder on the thread's own host opens in place, with no copy. A
file with a path is read on its own host in ranges (`hostSource`), so a big
one never sits whole in the window; the host's `attachment.maxBytes` holds
(200 MB by default); a file with no path (dragged from another app's
memory) is read whole in the window first. While it goes up, the pane says so
(`setOpening`, one entry per open so two at once keep their own lines;
CanvasSeat's `OpeningState`: the name, a bar from 4 MB, and Cancel); Cancel
stops before the next chunk, or before the open once the last chunk is in, and
the host drops the partial file, so nothing is written. A host that dies mid
upload leaves its hidden `.upload-<id>.part` behind. An agent sees the item as any other
(`work.canvas.list`, `canvas_open`'s list).

## Open beside chat

He puts a thing of the job beside an existing Work thread himself, when the
thread made or named it and did not open it, when he closed its tab, or when
he wants another file there. Code threads are unchanged; the phone has no
new screen.

**The presses** (all open one picker for the thread, lib/besidePort.ts
`openBesidePicker`, mounted by App from its own chunk, `besideChunk` →
work/beside): Open… in the canvas pane's ⋯ (CanvasSeat, where Open file…
was), Open beside chat… first in the composer's + (chrome/ComposerBar.tsx
`BesideRow`, drawn only for a composer inside a thread's own seat, which
CanvasSeat marks `data-beside-seat`: a chat docked beside a file or a mail
has none), and File → Open Beside Chat… with ⌥⌘O (menu-bar.md; greyed with
no Work thread in front, gone with Work off). With no item open there is no
pane; the composer's +, the key and the title bar's button reach it: Open a
file beside this chat (chrome/OpenBesideButton.tsx, `FilePlus`, left of ⋯ at
its size), drawn for a sent Work thread in front and in its own seat, never
under a Work view or place, on a subagent's view or a draft. A docked chat's
head has none, as its composer's + has none: the dock draws no pane, so the
file would open out of sight.

**The picker** (work/beside/Picker.tsx `BesidePicker`, rules in
work/beside/model.ts) is Work search's own shell and rows (`PickerDialog`,
`SearchController`, `Results`), held to the thread's job, no second index:

- **This chat** first: the thread's own items, open and closed, through the
  `@` list's `item` source (`work.canvas.mentions` with `kinds: ['item']`),
  the ones its tabs show left out. A closed one opens again as the same item.
- Then Work search's rows held to what a pane shows (`BESIDE_KINDS`: files
  of every place Files reaches, LifeOS documents, Microsoft forms), Recent
  with nothing typed; a group's "All …" only for those kinds; a thing This
  chat names by title is shown once. Mail, tasks and people are views, not
  items, and are left out; a mail draft the thread made is one of its items.
- **From this computer…** last: the system's open dialog
  (openOutside.tsx `pickAndOpen`), what Open file… was.

Return opens the row as an item of THIS thread's pane (work/beside/open.ts
`openInThread`): an item by its id (`work.canvas.open {itemId}`), anything
else by `work.files.toThread {workspaceId, sessionId, ref, name}` on the
thread's host, which seats it as `work.files.open` seats a Files tab (a form
by its pillar's `registerRefSeat`, a LifeOS document by LifeOS, a Drive file
by Google, a library's Office file with its app source, a folder file in its
kind) but in the thread's pane, never a tab. A file of another computer or of
the VM comes in as the thread's own copy (`copyIn`, the copy a docked
thread's first send makes; a snapshot, since only a Files tab's copy saves
back); a file others can open keeps its hold rules, since its source is the
same path. Text only a Files tab edits opens as a document, and a file no
kind of a thread shows is refused in words that name Files ("… has no
viewer beside a chat. Open it in Files."), its toast's action Open in
Files. The canvas keeps one item a source (store.ts `open`), so a thing
the pane held before opens as that item: never a second tab. A copy's
folder is the thread's for that file, so a second open is the same copy.

**The thread is told nothing.** No turn starts and no message is sent: the
item is in the pane, and the composer's `@` offers it as it offers the
pane's other items (a form through Forms' own mention source).

**The other way** (Open beside a chat…, `openChatPicker`): a file's row in
Files (model.ts `actsFor` `beside`, a form's and a mail's file too), a row of
Work search (its menu, `besideOf`) and a Microsoft form's row in the Forms
view open a picker of the job's live root threads on every host, the one
whose pane holds the thing first (`work.files.threads`, as Ask's dock finds
it, its fact "Has it open"), then the newest (`chatRows`; a thread is the
job's where the rail puts it, `workspaceIdOf`, so one filed under a project
of the job is listed); Return opens the
thing in that thread's pane by the same `work.files.toThread`, and one toast
says "Opened beside <chat>" with Show. Dropping a Files row on a thread's
row in the column is not built: those rows take no drops.

**What a thread said** opens beside it with one click: a sent `file` or
Microsoft form chip (SentChips.tsx `openerOf`; a Work Chat keeps the Files
tab), and a Work tool row whose answer opened an item ("Opened X (<id>)",
"…as item <id>": surfaces/itemLink.ts `itemOpenedBy`) ends with Show
(CallPortLink.tsx `ItemLink`), which shows that same item, its tab reopened
if he closed it. A mail or a person named in a reply (`LifeosChip`) opens in
its view, as before.

**A form beside a chat** is the same `msform` item the Forms view opens. Its
Forms page is the live guest (`LiveBody`): it hides at once when its tab is
not the one shown (the body unmounts), when the thread is switched away (the
board is parked) and while the chat lies over a narrow item (the board's
body is `inert`, which `seatShown` reads); it is never drawn clipped or over
the chat. Closing its tab ends the guest (`closeThroughDoor` → `leaveLive`).
Between the fold and full width the item keeps at least 320px and Forms draws
its own narrow layout. The live page needs his Microsoft sign-in in that
window; Responses read through the box's carrier as before.

## The composer's chips

What a message is about (a task, a mail, an event, a selection) is a
`ContextChip` held per thread in src/renderer/src/work/canvas/chips.ts
until the composer sends:

- `addContextChip(sessionId, chip)` puts one in a thread's or a draft's
  composer. A view that starts a thread from a task calls it on the draft
  (it is also on the work-canvas chunk's barrel); Ask in a canvas calls it
  on the thread beside the item, unfolds the thread and gives the composer
  the caret.
- The composer is in the first paint and the store is not, so the composer
  asks through a port (`chipPort`, src/renderer/src/lib/contextChips.ts)
  that the store fills as it loads: how many chips a thread holds, the
  message with the chips' lines in it when it sends, and what a create is
  about. With no Work
  code loaded there are no chips and the composer is as it was.
- The composer draws the row over its field (`ComposerChips`, mounted only
  while it holds a chip), lets a chip alone be sent, and writes each chip
  into the message as a line the model reads (`chipLine`: `About this
  task: Book the ballroom (LifeOS tasks k1)`; a selection's words quoted
  under it). The lines go above his words, or after them when the message
  opens with a slash command, which a harness reads only at the start.
- A draft's first chip, when it is a LifeOS row, also rides `session.create`
  as `about` (`createAbout` over `aboutFor`, read by `ensureCreated`, kept
  until the thread exists so a create tried again still says it; a file's
  chip never rides it, since its path may be another computer's and the
  fence refuses that in a create), which the host answers through
  `work.admitSession` and links in LifeOS (`ctx.links.link`, work-lifeos.md).
- Ask's key is ⌘L (Ctrl+L off macOS), live while a kind feeds a selection.
  Settings → Shortcuts lists it in the Work group while Work is on.

The sent bubble draws the chips back from their lines (`sentChipsOf`,
work/canvas/sentChipsOf.ts, which takes a line only when its brackets hold a
reference `refWords` writes; `SentChips`, work/canvas/SentChips.tsx) over his words,
the lines and their quoted words gone from the text and Copy still copying
the message whole. Only a message that may hold chip lines (it opens with
"About this ", or has one after a blank line) asks for the work-canvas
chunk; until it lands the words show as they went. A chip opens what it names when this window can
show it: a LifeOS document or a canvas item in the thread's pane, a held act
in the Outbox, a task, mail, event or routine in its workspace's view (the
view, not the row in it). A person, a project, a selection's file and
anything in a Work Chat that needs a workspace's view are labels.

## Mentions

The composer's `@` offers Work's things beside files, threads and notes:
LifeOS's tasks, mail threads, events, projects, people and documents, the
workspace's files, the thread's own canvas items, the held acts waiting in
the Outbox, the workspace's routines, its Microsoft forms, and its polls and
booking pages (`meet`, work-meet.md "Search and @"). A pick becomes a chip, and the message carries its
line with a short excerpt quoted under it (`chipLine`), so the model gets a
reference it can open with its tools and a few words of what it says.

**Where it is offered.** A Work thread, a Work Chat (its draft included),
and a code thread of a workspace linked to a sector, on a host with Work
on. The host decides what each may read, from the row, or for a draft from
where it will be made (`mentionReachOf`, work/scope.ts, `ctx.mentionReach`):

| Thread | Offered |
|---|---|
| a Work workspace's | its sector's LifeOS things; the workspace's files; its own pane's items; the workspace's held acts and routines |
| a Work Chat | every sector's LifeOS things; its own pane's items; the held acts outside every workspace |
| a code thread of a linked workspace | that sector's LifeOS things, nothing of Work's own |
| an unlinked code thread, a loose chat, a Work thread with no Work home | nothing |

The host reads LifeOS as the owner, so the sector is the fence on the
host: a LifeOS row is kept only when its sector is in reach, whatever
LifeOS answered, and a workspace with no sector reads none. Items are the
pane's alone (open and closed): another thread's item cannot be opened by
id from this one, by the window or by `canvas_open`.

**The wire.** `work.canvas.mentions {sessionId, draft?, text, kinds?}` →
`MentionAnswer {hits, failed}` (src/shared/work/mentions.ts). It needs
`approve`, as `work.lifeos.jwt` does (it reads his mail), and is carried to
a far host only while its screen is unlocked. Each kind answers at most
five hits (`MENTION_PER_KIND`), best or newest first; the answer is in kind
order (`MENTION_ORDER`). A kind that throws or takes over 4 s is named in
`failed` and the rest answer; the LifeOS kinds are named there while
LifeOS is not connected.

**Registering a kind.** A pillar lists its own on its module:
`mentions: MentionSource[]` (modules.ts), each `{kind, lifeos?, search(text,
reach, ctx)}`. `lifeos: true` marks a kind read from LifeOS, the only kinds
a code thread is offered. The router (canvas/mentions.ts `searchMentions`)
asks every module's list; nothing else changes. The kind's name is one of
`CHIP_KINDS` (src/shared/work/canvas.ts), which the phone's generated
contract reads; `card` is there already for a project's cards, so the
projects suite adds its source in its own folder and edits no shared file.
A kind not in `CHIP_KINDS` adds its word there, its glyph to `CHIP_GLYPH`
(ComposerChips.tsx), its group to `GROUP` (canvas/mentions.ts) and its noun
to `CHIP_NOUN`; until then it draws with the item glyph and noun. The ref is
one of the chip's (`{at: 'lifeos', table}`, a `CanvasSource`, `{at:
'item', id}`, `{at: 'work', pillar, id}`); a sent chip opens only what
`openerOf` (SentChips.tsx) knows.

**Files.** The files pillar's source (`file`) offers a Work workspace's
own thread the files of its places by name, his recents first, each a
`file` chip carrying its source and its place and path in words, never
words from inside it; it is the one source fenced by the caller as well
(`MentionSource.search`'s `by`), so a remote key hears only of files it
could name (work-files.md "Agents").

**The list** (chrome/useWorkMentions.ts, chrome/CommandPopover.tsx): on a
host with Work on, the text is asked a beat (120 ms) after the last key,
the first ask at once, through the work-canvas chunk (`askWorkMentions`),
which loads the first time and decides whether the thread may mention
Work's things at all (`mentionPlace`). The last answer
stays on screen until the next lands, so the list never empties under the
typing; until the first, one muted row says Loading…, and a kind that could
not be searched says so in one muted row: LifeOS's kinds alone in the
host's LifeOS state as this window last heard it, its computer named
(`mentionFailWords`, canvas/mentionFail.ts, `lifeosHeardWords`: "Not signed in
to LifeOS on the box", "LifeOS is still connecting on the box", "LifeOS did not answer
the box"), else "Couldn't search everything". Run a play…'s picker says the
same, muted. Each
kind is a group under its name with its glyph, a muted fact (a sender, a
place, the canvas kind) and a time; in a Work thread they lead the list,
in a code thread they follow the files, threads and notes. Enter or a click
takes the typed `@words` out and adds the chip.

**The phone** (docs/agents/ios-client.md "A thread with its things"): a
Work thread's composer asks the same method on the same beat when the box
ends on `@words`, draws the rows over the box, and holds the picks in the
thread's own chip box until Send writes their `chipLine`s above his words;
the sent bubble reads them back as `sentChipsOf` does. A Files, Outbox or
People row dropped on the box, and Files' Add to Thread…, add the same
chip. The Item segment's switcher moves the shown item up or down
(`work.canvas.reorder`).

## The first paint

Nothing here is in the first paint (docs/agents/work.md "The first
paint"). `surfaces/chunks.ts` has one chunk, `workCanvasChunk`
(`work-canvas`), asked for by a Work thread's view, by a composer that
holds a chip or asks `@` for Work's things, and by a bubble that went with
chips; each kind's body is its own chunk behind that. The first paint
carries only the chip port (`lib/contextChips.ts`, a type from
`@shared/work` and no value), a few lines in the composer, the `@` hook
(chrome/useWorkMentions.ts: the timing and nothing else), a few lines in
the bubble (UserMessage.tsx `useSentChips`) and the seat's mount in
`ThreadView`, with the subagent port (`lib/subagentPort.ts`, counted by name in
scripts/entryGraph.test.ts). Who may mention, the rows, the stale-row filter, the
sent-chip parser and the chips themselves are the chunk's. Measured in
the build that moved them there (with the question card's own chunk,
surfaces/chunks.ts `questionChunk`), the entry is in the commit that says so.

## The store

The server keeps a thread's canvas items in one table and pushes the open list on every change. The files are all under src/main/server/work/canvas/: `store.ts` (the table, `CanvasStore`, the folders), `ctx.ts` (the part that makes the store and `ctx.canvas`), `index.ts` (the module: methods, tools, deleted threads), `tools.ts` (the two tools) and `move.ts` (the move hook). The wire is src/shared/contract-work-canvas.ts.

### The table

`work_canvas_items`, made by the module's `ensure` at every boot, Work on or off, with indexes on `(session_id, state, position)` and `(workspace_id, state, updated_at)`:

| Column | Meaning |
|---|---|
| `id` | a `randomUUID()` |
| `session_id`, `workspace_id` | the thread, and its workspace when the item was made (a move rewrites it) |
| `kind`, `title` | one of `CANVAS_KINDS`; the tab's label |
| `source` | JSON `CanvasSource`: where the item's truth lives |
| `state` | `open` (in the tab row) or `closed` (out of it, row and files kept) |
| `position` | the tab order among the open items |
| `rev` | goes up by one on every change to the row |
| `created_at`, `updated_at` | ms |

A row whose `kind` or `source` no longer parses is left out of every list and logged once; nothing throws.

### The methods

| Method | Capability | Does |
|---|---|---|
| `work.canvas.list {sessionId}` | read | `{ items }`: the open items, in tab order |
| `work.canvas.open {sessionId, itemId?, kind?, source?, title?}` | operate | opens an item last in the tab row and answers it; one that is already open keeps its place and is only shown. With `itemId`, that item of the thread again. Without, `kind`, `source` and `title` are all needed, and an item of the thread with the same kind and source (open or closed) opens again instead of a second one. Each open of `{ at: 'thread' }` makes a new item. |
| `work.canvas.close {itemId}` | operate | the item leaves the tab row; its row and its folder stay |
| `work.canvas.reorder {sessionId, order}` | operate | `{ items }`: the ids in `order` first, then the open items it left out, in their old order; ids that are not open items of the thread are ignored |

- Only a thread that carries a job has items, filed under that job: an open for any other, or after his link to the thread's repo is gone, throws `this thread carries no job: <id>`. The tools that make a document, a sheet, a deck or a file from a template before they open it ask `ctx.canvas.check` first, so a refusal leaves nothing behind. One for a thread that does not exist throws `unknown thread: <id>`. A close, reorder or reopen of an item or thread that does not exist throws a plain sentence too.
- The host may open an item behind the tab he is on (`CanvasStore.open` with `behind`): the push then names no opened item, so no tab, pane or focus moves. A server an agent first uses opens so: kind `terminal`, source `{ at: 'server', serverId }`, one item a server ([servers.md](servers.md) section 9).
- A thread holds at most 32 open items (`CANVAS_OPEN_MAX`); the 33rd open throws. Opening an item that is already open is no new tab.
- An item whose source is `{ at: 'thread' }` owns `<userData>/canvas/<sessionId>/<itemId>/` (`canvasItemDir`), made with mode 0700 when it opens and kept when it closes. `canvasDirOf` is the thread's whole folder. Both refuse an id outside `[A-Za-z0-9_-]`.
- Every method is carried on a relayed lane to the host the lane names (`CANVAS_RELAY` is empty: work.md "The relay"). The path fence reads the file a `source` names, so a remote key cannot open `/etc/passwd` as `{ at: 'file' }`.

### The push

Every change sends `{ push: 'work.canvas', sessionId, items, opened? }` through `ctx.push` to every client socket: `items` is the thread's whole open list in tab order, and `opened` names the item an open just made or opened again, for the pane to select.

A remote key sees only the paths it could name itself. A source's path (`{ at: 'file' }`, and a Microsoft workbook opened by path) that the listener's fence does not admit (`ctx.reaches`) reaches a remote key cut to the file's name (`fencedItem`, store.ts): in `work.canvas.list`, `open` and `reorder` answers by the caller, and in the push, which then goes twice, whole to this host's windows (`{ only: 'local' }`) and cut to remote keys (`{ only: 'remote' }`). While every path is one a key may name, one push goes to all (F3).

### How the module and the part share one store

A module's `handle` gets the context and nothing else, but the store needs the session registry and the data dir, which only a part gets. So the part (`canvasPart` in ctx.ts) makes the database's one `CanvasStore` from `deps` at boot and leaves it in a `WeakMap` keyed by the database (`setCanvasStore`). The module and the tools find it with `canvasStoreOf(ctx.db)`. `ctx.canvas.open`, `close` and `forSession` are the same store's methods, so they push the same push. `ctx.canvas.get(itemId)` reads any item, open or closed (null when there is none), and `ctx.canvas.paneOf(sessionId)` is the thread whose pane a thread's items show in (its root thread). A pillar reads items through these two and never imports `canvasStoreOf` from canvas/store.

### The tools

Both act on the calling thread's pane, which for a subagent is its root thread's (`CanvasStore.paneOf`): a subagent has no pane the person looks at, so what it opens shows beside the thread he reads.

- `canvas_open {kind?, title?, source?, item?}`: opens a new item (all of `kind`, `title` and `source`) or one of the thread's items again (`item`). It answers one line naming the item and its id, then the open items as `id  kind  title  path` lines (another source than a file's is shown whole). A file named without its full path is looked up in the job's places, a `.tcdoc` or `.tcsheet` with no file is refused, and so is a document, sheet or deck the thread may not write (work-files.md "A file named to another tool").
- `canvas_close {item}`: closes one of the thread's own items.

A bad set of arguments, another thread's item or a refusal from the store comes back as `isError: true` with a sentence, never a throw.

### Deleted threads and workspaces

`sessionsRemoved` deletes the threads' rows and their `canvas/<sessionId>/` folders. `workspaceRemoved` does nothing: a deleted workspace's threads are removed too, through `sessionsRemoved`.

### What a move carries

The part registers the canvas as a move module at boot, Work on or off (`tableMoveModule('canvas', 'work_canvas_items', …)` in move.ts, through `registerMoveModule` in src/main/server/sessionMove.ts). When a thread moves to another host:

- every row of the thread and its subagents, open and closed, rides in the manifest's `modules.canvas` and lands with the workspace the thread lands in there;
- the files under `canvas/<sessionId>/` ride as `module` file entries (`rel` is `canvas/<path inside the folder>`);
- the source drops both once the move finishes, and a dropped landing leaves neither on the receiver;
- once the landing is the thread, the receiver pushes each landed thread's open list and tells LifeOS the thread's new host, so what the thread stamped there (`LifeosOrigin.host`) follows it: `workLinks:moved` with `{ threadId, host }` (`lifeosMoved` in move.ts is the one place that names it; the LifeOS milestones confirm the name and arguments). A move LifeOS could not be told of, because it is not built, not paired or down, is written in `work_canvas_moved` and told again when Work turns on and every five minutes while Work is on, each thread on its own, until LifeOS answers.

A host on this build without the canvas module refuses such a move at its start, by name. A host from before the move modules cannot land the thread without its items either: the digest the two hosts compare at the commit covers the modules' rows, an older host's does not, so the move fails there and the thread stays where it was, whole. Sources are not rewritten by a move: a file or a browser session names its host, and stays on it. History import (src/main/server/historyImport.ts) carries the rows and the `canvas/<sessionId>/` folders too, as it carries every `work_*` table with a `session_id` column.
