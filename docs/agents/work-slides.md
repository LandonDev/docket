# Work: slides

**In brief:** A deck presented: the slideshow and the presenter's view, two windows the main window draws, `src/main/present.ts`, `work/slides/show/`; its builds the show's steps, each its own picture, with fades, pushes, video and sound, `slides/builds.ts`, `steps.ts`, `media.ts`; a phone as its clicker over `work.slides.show.*`, `slides/clicker.ts`, `/ui`; a deck kept by its file, each tab a seat with its own mode, `deckKey`; its picture kept slide by slide and drawn by one LibreOffice kept running, `slides/pictures.ts`, `resident.ts`; edited by hand, `work/slides/edit/`: a shape picked, moved, sized and turned on the stage, words typed in a box on the slide under work-kit's format row, the Format sheet with its Animate tab, slides in the strip and the Sorter; his own edits written at once, `work.slides.edit`, `slides/hand.ts`, by a deck tool kept running, `slides/deckResident.ts`, undone by packs of the parts each changed; every edit an agent's too through `slides_edit`, all but `copy` proven in real PowerPoint; Preview and export, `slides/out.ts`, `work/slides/preview/`, `presentPdf`; a .ppt, .odp, .key or Google deck read only until Make a copy to edit, `slides/formatsIn.ts`, `copyToEdit.ts`; In PowerPoint, PowerPoint's own slideshow of a deck, offered on his Mac alone, `office/present.ts` `PRESENT_PROVEN`.

Milestone 33 of the Work plan built this pillar. [work.md](work.md) says what
is mounted for the `slides` pillar and how it registers. The wire is
`src/shared/contract-work-slides.ts`; the server is
`src/main/server/work/slides/`.

## The server

### How it works

A deck is a .pptx file, and the file stays the truth. The host reads it with
python-pptx (its outline: slides by id, shapes, notes, sections, layouts) and
renders it to a PDF with LibreOffice, which the canvas draws. An agent's
revision is a list of edits by slide id (`SlideOp`: `text`, `cell`, `notes`,
`chart`, `add`, `remove`, `move`). The host keeps the edits as rows beside the
file and replays them onto a copy to draw the proposed deck. The owner steps
through the changes from the bar; accept writes a change into the file, reject
drops it. Agents suggest; the owner accepts.

- **The file.** `view.ts` `deckPath`: the item's source through `sourcePath`
  (pdf/file.ts), or `deck.pptx` in the item's own folder for a deck a thread
  made. A `.pptx` must be a PowerPoint package; an imported format is its
  converted snapshot ("Every format in" below). A PowerPoint web URL is
  refused: opening it from there is not built. A Google deck is its mirror.
- **Kept by the deck, not the item** (`deckKey`, `view.ts`). A file on this
  host is one deck whichever canvas items show it: a thread's canvas and a
  Files tab on one file share one list of waiting edits, one last write and
  one queue. The key is `file:<real path>` for a file (a link and its
  target are one deck; a file that is not there yet is keyed by its
  folder's real path and its name) and the item's own id for a deck only
  that item can hold (one a thread made, a mail's attachment). Each item
  that shows a deck takes a seat on it (`seatOf`, `work_slides_seats`);
  rows kept under the item from before this rule move to the deck's key
  the first time it is opened, and two such items' waiting edits are both
  kept, in the order they are opened.
- **The mode is the seat's.** "Agent writes" is a leave he gives an agent
  in one tab. Kept by the file it would reach every thread that ever opens
  that file, so each seat has its own mode (`SlidesStore.mode(itemId)`), as
  each item had before, and a seat that goes takes its mode with it.
- **Shared is the deck's.** Whether others can open a deck is asked of the
  deck, not of one item (`sharedDeck`): it is shared when this item's
  source says so (`deckShared`) or any other seat's on the same file does.
  So two seats that name one file differently (a path in a library, the
  same path as a plain file) hold it to the stricter word: its
  suggestions stay on this host through every seat, every conversion
  carries `shared: true`, and what an earlier seat kept by the file is
  removed when a shared seat sits down.
- **Where a deck keeps its files** (`deckDir`). His own file keeps its
  versions by the file, under `<data>/work-slides/<sha256 of the key, 32
  characters>/history/`, and what can be made again (renders, pages,
  scratch copies) under `<data>/work-slides/.cache/<the same>/`, which the
  box's backup leaves out. So every seat shares them and its versions
  outlive a closed tab. A deck only the item holds, and a file others can
  open, keep them in the item's own folder (`canvas/<thread>/<item>/`) and
  they go with the item: nothing made from a shared file outlives its tab.
  On a shared file the Undo of an agent's direct write is offered only in
  the tab that made it (the copy from before is in that item's folder) and
  goes with that tab.
- **When a seat leaves.** A closed Files tab comes through `itemsRemoved`
  (`itemsGone`); a removed thread's items do not, so `sessionsRemoved`
  (`sessionsGone`) lets its seats go by the same rules. A deck only that
  item held goes with it. A file others can open drops its waiting edits
  and its last write with its last seat. His own file keeps its waiting
  edits and its versions for the next time it is opened; only its
  pictures, which can be drawn again, go with the last seat, on the deck's
  own queue so a render still running is not cut from under, and the
  show's job that made them goes with them (`stopShow`), so the next seat
  makes them again. A removed
  thread's own suggestions on a file go with it (`by` names the thread).
  An item that never took a seat (never opened since this rule) leaves the
  deck as its other seats hold it.
- **A file renamed or moved** (`fileMoved`, registered with
  `registerFileMoved`): the deck's rows and seats take the new path's key
  and its folders go with them, so the waiting edits, each seat's mode,
  Undo and the versions are still the deck's under its new name. A key
  with nothing kept under it moves nothing. Files' rename and move call
  every hook (`files/moved.ts` `fileMoved`); a rename in Finder leaves the
  rows under the old key.
- **Renders.** Each version of a deck is kept in the deck's `render/` folder
  as `<key>.{json,pdf}`: the outline and the PDF. The file's key is the
  sha256 of its bytes. The proposed deck's key is the sha256 of that hash and
  the JSON of the pending edits, and its copy is `<key>.pptx`. Both are
  salted with a hash of the deck script and the filter, so a new script
  makes them again. Every step reads a copy of the file taken first (in the
  deck's `tmp/` folder), so a save meanwhile never lands under the old key.
  Each output is written beside its place and moved onto it, so a job cut
  short leaves nothing half written. So nothing is read or rendered twice.
  The newest four keys stay. The PDF keeps hidden slides
  (`impress_pdf_Export:{"ExportHiddenSlides":…}`), so page n is slide n. With
  no LibreOffice on this host or one it reaches, the view carries
  `renderError` and the outline alone.
- **A picture that keeps up** (`pictures.ts`, `deckPicture`). The outline
  gives every slide `draws`: the sha256 of every part the slide is drawn
  from (the slide, its layout, master and theme, each picture, chart and
  media file it names; never its notes or another slide), of what it takes
  from the deck itself (`deck_draws`: the slide size, the number slides
  count from, the default text style, embedded fonts and table styles; not
  the list of slides), and of its number when it shows one. Each slide's
  one-page PDF is kept in the deck's `pages/` folder, named
  `pageName(salt, draws)`: the salt is the deck script, the filter and the
  toolchain as installed (its state file's time and size), so a new
  LibreOffice or font pack draws every slide again. A font put on the host
  by hand is not seen. To make a version's PDF: when every page
  is kept, they are put together (pdf-lib; 12 pages 61 ms, 48 pages 165 ms)
  and nothing is drawn; when up to four are missing (`ONE_AT_A_TIME`) and a
  LibreOffice is kept running (`setSlideRenderer`), those slides alone are
  drawn; otherwise the whole deck is exported once and its pages kept one by
  one. A slide drawn alone is refused when LibreOffice counts other slides
  than the outline does (page n would be another slide), and a kept page
  that will not read is dropped and drawn again. A deck past 400 slides (`RESIDENT_MOST`) is never handed to the kept
  LibreOffice: it opens the whole file for each job and a job has ten
  seconds. Any failure of the kept LibreOffice falls back to a LibreOffice
  started for the job, the way a deck was always drawn. A page split from a
  whole export and put back is the same picture, pixel for pixel
  (`pictures.test.ts`). The newest 1,200 pages a deck stay (`PAGES_KEPT`).
- **The LibreOffice kept running** (`resident.ts`, `residentScript.ts`).
  One per host, started at the first deck drawn while Work is on (the
  module's `start`), in `<data>/work-slides/.cache/resident/` with a profile
  of its own. One child: LibreOffice's bundled Python runs `RESIDENT_PY`,
  which starts soffice with the formats pillar's options and a UNO listener
  on a pipe, and drives it, one JSON line a job. Each job opens the deck
  hidden and read-only, with no link refreshed and no macro ever run,
  exports with `impress_pdf_Export` (hidden slides kept, `PageRange` for one
  slide), and closes it. One job at a time. A job with no answer in 10 s
  kills the tree; a crash, a failed start and a stop all reject with
  `ResidentUnavailable`, and the caller draws the old way. A job cancelled
  while it runs is answered at once, runs out and has its picture dropped:
  UNO cannot cancel it, and a kill would cost the next job a start. It
  stops after ten idle minutes, past 1.5 GiB of memory, and when Work is
  turned off; a start waits for the old one to end, so two never share the
  profile. If the app dies, the driver ends soffice whether it reads the
  end of its stdin or fails to write an answer.
  The pipe: LibreOffice puts a pipe only under `/tmp/OSL_PIPE_<uid>_<name>`,
  so the name is random and that path is a link the module makes (never
  followed if it exists) to a 0700 folder of its own, where the socket
  lives; its own dangling links are swept at the next start. No TCP port. Linux and macOS; Windows has none and draws the old
  way. Measured on the box under load: one slide of a 12-slide deck 0.13 to
  0.21 s, of 50 slides 0.37 to 0.47 s, of 200 slides 1.3 to 1.9 s (opening
  the file is nearly all of it). One slide drawn alone is the same picture
  as that page of a whole export, 0 pixels apart in 24 pairs
  (`resident.test.ts`, behind the gate).
- **A slide drawn alone can be drawn from a copy that holds it alone: off
  until proven** (`deckResident.ts` `slideAlone`, the script's `solo`).
  It runs only with `TEMP_CODE_DECK_TOOL=alone`; without it every slide is
  drawn from the whole deck, as before. It is off because the copy's
  picture has not yet been held against the slide's picture in its deck:
  the first form of the copy printed a wrong slide number (LibreOffice
  ignored the `firstSlideNum` it set), the form below has not been drawn
  and compared, and a wrong picture is worse than a slow one. The test
  that decides it is `deckResident.test.ts` "a slide cut out alone, drawn
  by LibreOffice", behind the gate; when it passes, the line in
  `slideAlone` that reads the switch goes. What it is for: the kept
  LibreOffice opens the whole file for each job, and opening is nearly all
  of a job. On the box one slide of a 50-slide deck was drawn in 263 to
  327 ms in its deck and in 34 to 45 ms from its copy, which took 12 to
  18 ms to cut; in a real window (load 13 to 19, the copy in its first,
  wrong form) the host answered an edit in a median 402 and 442 ms and
  the stage showed the picture after 491 and 511 ms. With the switch on,
  the renderer the module sets (`setSlideRenderer` in `index.ts`) first
  has the deck tool kept running cut the slide out: `solo <in> <n> <out>` writes a copy of the deck
  with slide n and no other, its sections and custom shows taken out.
  LibreOffice prints a slide's place in the file for its number and does
  not read `firstSlideNum`, so in the copy every slide-number field of the
  slide, its layout and its master is the number itself, as a run of
  words with the field's own look; a deck whose `firstSlideNum` is not 1
  is refused and drawn whole. LibreOffice draws page 1 of the copy, and a
  copy it does not count one slide in is not used. The copy lies beside the page
  (`<page>.tmp.solo.pptx`, in the deck's `pages/` folder, so a shared
  file's copy is in the item's own folder) for the length of the draw and
  is removed; one left by a crash is swept with the folder's other strays.
  Where the copy cannot be made or drawn (no kept tool, a tool that is
  busy for a second, `TEMP_CODE_DECK_TOOL=once`, any failure), the whole
  deck is opened, as before. The gated test draws a slide cut out alone
  and the same slide in its deck and wants them 0 pixels apart, on a
  50-slide deck that prints every slide's number, with a hidden slide and
  two sections, and on the fixture decks (`TEMP_CODE_SOLO_DECKS` holds any
  other deck to the same rule); it has not passed yet. The count the renderer answers is the deck tool's own, which is
  the outline's, so `deckPicture`'s check that both agree on the slides
  always passes here: the slide is picked by the outline's own order and
  not by LibreOffice's page number.
- **One slide's own picture** (`slidePath`, `work.slides.slide`). A client
  that wants one slide reads that slide's one-page PDF by range, named by
  its id in the file or the proposed deck. The phone reads its deck's first
  slide this way before the whole render (its view's slides carry `id` and
  `pic`; work-phone-files.md "The first page before the whole file"). `DeckSlide.pic` carries its `rev`
  (the first 16 characters of the page's name) and size, so a client keeps the
  picture of a slide an edit did not touch and reads only the one that
  changed. A page not kept yet is split from the deck's PDF.
- **A render never holds up a write** (`predraw`). Before a read takes its
  turn on the deck's queue, the pictures it will need are drawn beside the
  queue: on the queue only the outlines are read and the missing PDFs
  named; the drawing runs off it, once for a PDF however many ask. So his
  next edit goes into the file while the picture of the last is still
  being drawn. A picture that turns out stale is kept under its own key
  and harms nothing; one that fails beside the queue is drawn again on it,
  which then says why.
- **One chain per deck.** `serial(ctx, item, fn)` runs every step that reads
  or writes a deck's files after the one before, in the deck's own line
  (`seatOf`): two opens at once render once, a write never races a render,
  and two seats on one file wait in the same line. A step on the chain never
  waits on another step of the same chain.
- **The strip** (`stripOf`). `DeckView.slides` is the proposed order. A
  removed slide, and the place a moved slide leaves, are ghosts
  (`key: 'ghost:<id>'`, `number: null`, `tint: 'del'`, `from: 'file'`), each
  put after the nearest earlier slide of the file that stays where it was. A
  changed, added or moved slide has `tint: 'add'` and its `change`.
  `changed` holds the boxes of the shapes whose words or data differ between
  the two outlines.
- **Changes** (`changesOf`). One change per slide (`slide-<id>`), counted by
  `slideOfOp`: an edit's slide, or an add's own id. Its kind is `added`,
  `removed`, `changed` or `moved`, in that order of weight. `edits` is the
  words before and after per shape, per cell (`<name>, row r, column c`, from
  1), per chart (each series as `name: category value, …`) and for the notes
  (`Notes`).
- **A new edit is checked before it is stored.** The pending edits and the new
  ones go onto the copy the deck was hashed from, never the live file; if one of the new ones fails, nothing is kept and the
  agent gets the sentences, numbered as its own list. An older suggestion
  the file has outgrown does not block a new one; it waits for the owner to
  reject it.
- **Every write** (`writeInto`, Undo) works from a copy and replaces the
  file only while it is still what was read: a save the owner made
  meanwhile is never overwritten, and the write is refused with a sentence.
  The copy from before goes to `history/` first, so a write that fails
  leaves the file as it was. A link is followed, so its target is written,
  and the file's mode is kept.
- **Accept** (`accept`). Every waiting change at once replays the edits as
  they were made, which is how the proposed deck was drawn. Some of them: an
  `add` or `move` goes after the nearest slide before it in the proposed
  order that is in the file or lands in this accept, so it lands where the
  strip showed it, and what still waits is anchored again on that order, so
  the next accept lands there too. A trial run on the copy finds the
  changes whose edits no longer fit the file (he deleted a shape, or added
  a slide with the id a waiting add holds); those stay waiting, the rest go
  in, and the method answers with a `StaleChangesError` naming each by its
  title and its edit within the change ("“Four”: its edit 2 of 2: slide 259
  has no shape Body 2."), after pushing the view. The write goes onto a
  copy under strict, the old file goes to `history/<time>.pptx` (the newest
  ten stay), and the copy replaces the file whole (`copyWhole`). Their rows
  go. An edit left waiting that was anchored on a slide the accepted change
  removed takes the nearest earlier slide still there.
- **Reject** (`reject`). The rows go. Any other edit anchored on a rejected
  add takes that add's own `after`.
- **Direct writes.** In `writes` mode an edit goes into the file at once when
  its reason holds: `because: 'own'` on a deck nobody else can open, or
  `because: 'asked'` with a `quote` that `ctx.threads.ownerSaid` finds whole
  in one of the owner's own messages (milestone 6: at least 12 letters,
  case and spacing aside; an error reads as no). `own` on a deck others can
  open is always a suggestion ("Suggestions stay private", below). So is any edit made while suggestions wait: the agent
  reads the deck with them in, so its edit belongs with them. The mode is
  read on the item's queue, so an edit that waited behind a render follows
  a switch the owner made meanwhile. A direct write keeps the file before it in `history/` and
  records `written: { id, text, at, before, after }`; Undo puts the copy back
  only while the file's sha256 is still `after`.

### Suggestions stay private

The owner's ruling (2026-11-23), for every kind of file: nothing an agent
suggests may be seen by anyone else on the team until he approves it and
the file is really edited. For a deck:

- **The word stays while the deck is open.** A seat that knew the deck as
  one others can open (a PowerPoint tab) passes that word to every seat
  still on it when it leaves (store.ts `keepShared`), and a seat's own
  plain source never takes it back; the word goes with the deck's last
  seat. So closing the PowerPoint tab never lifts the hold off the plain
  tab and the changes that wait there.
- **Which decks.** `deckShared(ctx, item)` (`view.ts`): a deck that lives in
  PowerPoint (`{at: 'microsoft'}`), and any file `sharedOf` (the files
  pillar's `policy.ts`) says others can open: a Teams or OneDrive library,
  any cloud folder of this computer, a file on another host.
- **A suggestion is rows and a copy on this host.** The edits are rows in
  `work_slides_ops`; the proposed deck (`render/<key>.pptx`), its outline
  and its picture are under the item's own folder in app data, never beside
  the file. The file is not opened for writing until he accepts: a waiting
  suggestion leaves it byte for byte as it was and writes nothing into its
  folder, so nothing syncs.
- **`own` never writes a shared deck**, whatever the mode says: in "Agent
  writes" an agent's own idea on such a deck is still a suggestion, and the
  agent is told so. What he asked for in so many words (`asked` with his
  quote) is written at once, as the ruling allows, but only in a message
  of his that names this deck by its path and no other file (as the canvas
  writes it and a file chip carries it: threads.ts `ownerSaid` with `about`
  and `only`; a message about two decks says neither surely), so a slide
  number in words about another deck is never this deck's; and only what
  his words name without doubt as slides to change (`quoteNames`,
  `slidesIn`, tools.ts): a slide named after "after", "before", "to",
  "behind" and the like is a place, where a move or an add may go but no
  edit may change, and only on the side the words say (after a slide named
  after "after", "behind", "following", "below" or "past"; just before one
  named after "before", "above" or "ahead of", the moved slide aside; "to",
  "into" and "between" say no side and clear nothing; the start only by
  "start", "beginning", "front" or "top", never in words that leave
  something out); every slide the batch changes must be named in
  the quote by number ("slide 3"; "slides 2-4", "slides 2 to 4"; after
  "slide" one number alone, so "move slide 2 to 5" names slide 2; "or" is
  no list), by place ("the second slide", "the last slide") or by a title
  said whole that no other slide's title is or holds ("Plan" beside
  "Travel Plan" names neither by title); an add by the slide it goes
  after, a copy by the slide it copies, an edit of a slide the batch adds
  by that add. Words that spare a slide ("don't", "not", "except", "leave",
  "but" …) name nothing. An edit of the deck as a whole (the theme, a
  section taken away or renamed) is named by no slide. A batch that reaches
  further than the quote waits whole as a suggestion, and the agent is told
  why. Whether the deck is shared is read on its queue, as the write is.
- **No copy leaves the host.** Every conversion of a shared deck's copy
  (the outline, the picture, a checked edit, `slides_image`'s PNG) is
  marked `shared: true`, so the runner runs it here or fails and never
  carries it to another host (work-formats.md "Jobs").
- **A new deck is not put where others can see it.** `slides_new` with a
  `save` path in such a place is refused in words; the deck is made in the
  thread and he moves it.
- **Who sees the review.** `work.slides.open`, `read` and the `work.slides`
  push reach only a caller who could name the file itself (`fenceItem`,
  `pushFor`): his own window and his own keys. On a deck others can open
  (`othersOpen`: `sharedDeck`, or a copy made from such a file), a caller
  that is not his press (`pressesFor`: his window, a key with `approve`;
  never another host's call or a thread) is a viewer, as in Docs and
  Sheets: every write method answers `NEEDS_PRESS`, and `open` answers the
  file alone (`viewFrom(…, viewer)`: no change that waits, no
  `changesRev`, no proposed picture, no `mode`, no `written`, no `hand`).
  The push goes in two shapes: the whole view to the sockets that hold
  `approve` (`PushTo.need`), the file alone to every other
  (`PushTo.lacks`). `work.slides.build` serves only the step pictures the
  file's own show named (`showOf`), never another page of the `pages/`
  folder, where the proposed slides lie too. Asked where it counts: a
  request that waited on the deck's queue while another seat found the
  file shared (a seat that names it as PowerPoint's) is answered as that
  file's (`viewOf` asks once the deck is read; a proposed picture is
  refused after its read), and every write asks again on the queue just
  before it writes (a guard through `writing`), as a copy out of it does;
  Preview tells a viewer no count of waiting suggestions. A verdict on
  such a deck must
  carry the revision he saw (`rev`): one with none, from an older client,
  is refused (`NAME_THE_REV`) and changes nothing. A deck is not guestable, the
  PowerPoint side of the switch opens his file in his own PowerPoint (no
  suggestion goes with it). Save to Google Slides sends the saved bytes of a
  deck of his own on his press.
- **Accept** writes the change into the file as an ordinary edit; from then
  on it syncs like any save.

Tests: `slides.test.ts`, "a deck in a place others can open".

### Edits by hand

Built by SLD4 (`hand.ts`, `handLine.ts`). He edits a deck himself: the edit
is his own, so it goes into the file at once, whatever the tab's mode and
whoever else can open the file. A thread cannot call any of this: an agent
edits through `slides_edit`, where the mode and the hold decide what reaches
the file.

- **Two edits for words and their look** (`SlideOpSchema`, `deckScript.ts`
  `op_runs`, `op_format`), which `slides_edit` takes too, under the rules
  that stand:
  - `runs`: a shape's (or one cell's) paragraphs as runs. A paragraph `from`
    an old paragraph keeps its spacing, level and list; a run `from` an old
    run (`[paragraph, run]`, counted as the outline lists them, line breaks
    and fields included) keeps that run's own properties, and what the run
    sets (`font`, `size`, `bold`, `italic`, `underline`, `color`) goes on
    top. A run from nowhere takes its paragraph's first look. A line break
    in a run's words is a break; a field he did not retype stays a field;
    an empty paragraph keeps the look his next words will take.
  - `format`: a look on a whole shape (every cell, for a table), on one
    cell, or on a `range` of characters (`[paragraph, character]`, a line
    break counting one), cutting runs in two where the range does. It sets
    the run look and `level`, `align` and `list`.
  - What is written is what PowerPoint writes: a run's properties in the
    schema's order (`RPR_ORDER`; PowerPoint 16 opened one out of order
    with no word, but a stricter reader may not), a font as `a:latin` and
    `a:cs`, a colour as `a:srgbClr` or the theme's own `a:schemeClr`, a
    size in hundredths of a point (divided by the shape's shrink, so the
    size he asks for is the size drawn), a list as PowerPoint's own bullet
    or `arabicPeriod` with its hanging indent, a paragraph taken out of a
    list with `a:buNone` and no indent.
- **One job of the tool for an edit.** `pptx → pptxstep` applies the edits
  under strict (an edit of his that does not go in whole writes nothing),
  makes the pack that reverses them and reads the new deck's outline, all
  in one job of the deck tool; the three come back as one file (`joinStep`,
  `splitStep`: the conversion runner carries one file each way). The
  outline is kept under the new file's key (`keepOutline`), so the view is
  not read again.
- **The tool is kept running** (`deckResident.ts`, the script's `serve`
  verb). One Python a host stays up with python-pptx loaded, and an edit
  (`apply`, `step`, `unstep`) is one line on its stdin: the tool's own
  arguments, with one line back. Reading a deck (`inspect`, `layouts`) is
  still one run of the tool. Between jobs the tool keeps what an edit would
  otherwise work out again for every slide it did not touch: a part's
  canonical form (`c14n`, which `finish` compares each part by), a rels
  file's rows (`rels_of`) and a slide's entry in the outline
  (`slide_info`). Measured in a real window on the box (a 50-slide deck,
  load 21 to 24, `landed/slides-fast-edit/`): the edit itself answers in
  104 to 148 ms once the tool is warm, and `work.slides.edit` in a median
  642 to 753 ms where one run of the tool an edit gave 1,160; the rest of
  that answer is the wait for the slide's picture (`viewOf` awaits
  `drawAhead`: 459 to 603 ms). The first edit after a start pays for the
  whole deck (about a second).
  It also cuts a slide out for its picture (`solo`, "A slide drawn alone
  is drawn from a copy that holds it alone" above).
  - **Kept by bytes alone.** Each thing is kept under the bytes it was
    made from, never a path or a time, so a deck another program saved, a
    restored version or another deck under the same name is simply not
    found and is read afresh. A slide's entry is kept under its id, its
    `draws` hash (the slide and every part it reaches, the deck's own
    settings, its number where one is printed), its own part's and rels'
    bytes, its notes' bytes, the slide's size, and one hash of the masters
    in the deck's order with every part they reach, by name, bytes and
    rels. What a job did not use is dropped at the end of the next job
    that used any, so no more than two jobs' worth is held, in the tool's
    memory only: nothing of it is a file.
  - **The same bytes as one run.** The resident runs the script the
    one-shot run does, through the same `main`. `deckResident.test.ts`
    holds it behind the gate: a run of edits, each on the deck the last
    left and each taken back, gives the deck, the pack and the outline one
    run of the tool gives, byte for byte.
  - **One job at a time, in order.** Jobs are short, so a job that meets
    one in hand waits its turn; one that has waited a second (`WAIT_MS`)
    is answered `busy` and is done the old way (one run of the tool for an
    edit, the whole deck for a picture). So his next edit is not sent to a
    slow run because a picture's copy was being cut. The old way is also
    the answer to a job with no answer in ten seconds (`JOB_MS`: the tree
    is killed, and the one-shot run has its five minutes), a crash, a
    start that fails, and any error that is not the tool's own word (the
    tool then drops all it kept). A job cancelled while it runs is
    answered at once and runs out, its answer dropped: Python cannot be
    stopped mid-job, and a kill would cost the next edit a start and all
    the tool keeps.
    The tool's own refusal (`Fail`: `DeckRefused`) is the answer either
    way and nothing is run twice.
  - **When it ends.** After thirty idle minutes (`IDLE_MS`), once its peak
    memory passes 512 MiB (`MEMORY_CAP`, said by the tool with each
    answer), when Work is turned off (`stopDeckResident`), and with the
    app: its stdin ends and it ends itself. The first edit of a deck after
    a start pays for the whole deck, as every edit did before.
  - **Its script** is `work-tools/run/deck-tool/deck-<16 hex of its own
    sha256>.py`, in a folder of mode 0700, written once by rename: two
    builds on one data folder (the app, and a test on its toolchain) never
    read each other's, and none reads half a file. Another build's script
    is swept after a day.
  - **Switches.** `TEMP_CODE_DECK_TOOL=alone` turns the one-slide draw on
    (above). For chasing a fault: `TEMP_CODE_DECK_TOOL=once`: no
    resident, every edit is one run of the tool. `TEMP_CODE_DECK_CHECK=1`:
    the tool reads everything afresh as well as from what it kept and
    fails the job on a difference, and no failure is quietly run the old
    way (`deck.test.ts` passes under it).
- **Undo and Redo walk packs.** A pack (`pack`, `unpack` in the script) is
  what turns one deck back into another, part for part: the first deck's
  order of parts, and the bytes of each part the second changed or lost.
  Applying it puts every part back byte for byte, so the byte rule holds
  both ways and an undone picture or chart leaves no part behind.
  `pptxstep → pptxstep` applies a pack and answers the pack that reverses
  that. The packs are files in the deck's `undo/` folder (under `.cache`
  for his own file, in the item's folder for a shared one); which comes
  next is kept in memory (`hands`), so his undo ends when the app does, as
  it does in PowerPoint. The last 100 edits can be taken back. The line is
  kept where its packs are (`handKey`): the deck's own for his file, so
  every tab on it walks one line; each tab's own on a file others can open,
  so a second tab on the same Teams file offers no Undo whose pack it
  cannot find, and an edit from one tab ends the other's line.
- **The line holds only while the file is what it left.** It is checked by
  the file's hash: an accepted suggestion, an agent's write, a restored
  version or a save from another program ends it, and `DeckView.hand` then
  says `{undo: false, redo: false}`. A suggestion that waits changes
  nothing in the file and leaves the line as it is; his edit lands under
  it and the proposed deck is drawn again on the new file.
- **A save he makes meanwhile is never overwritten**: the file is replaced
  only while it is still what was read (`replaceKeeping`), as every write
  is.
- **Every write is said to Files** (`fileWritten`, files/save.ts): a Files
  tab's copy of a deck on another computer of his, or in the Windows VM, is
  sent to its file by the host as soon as the deck wrote it
  (work-files.md "A copy saves back"), with no ask of his window. A step
  on the deck's queue that may write the file (`writing`: his edit, Undo and
  Redo, a restore, an accept, an agent's Undo or direct write) is work on
  that file (`workingOn`) from the moment it is queued: a copy is judged or
  sent only once it has ended. A read (the view, a picture, the show) is
  not, so a copy's send never waits behind the pictures his window reads
  after an edit.
- **His words in an open box are sent before the tab closes.** The box
  commits when the body unmounts, and the tab's close awaits that commit
  (`registerFlush`, canvas/flush.ts, `HandSession.flush`), so the edit
  reaches the host while the item still stands; a send already on its way
  is waited for, not passed over. When the host refuses the words the
  close is refused too (`CloseRefused`, the one failure `flushItem` passes
  on; any other kind's failed send still lets its tab go): the tab stays
  open with the box, its words and the state line's Retry or Reload, and
  Files says the tab did not close. Just before the close's 8 s wait runs
  out, any words of the box the host has not yet said it holds (behind a
  slow keep in this window, or a write still on its way that may yet be
  refused, whatever an earlier try did) refuse the close too ("The words
  in the open box are not saved yet"), so they are never lost with the
  item; so does a send still unanswered while the box matches its old
  words (his Undo back to them waits behind it). No box opens over words
  not saved yet (a conflict that waits for Reload, a refused send): the
  press says so. Escape never drops them: it leaves the box as ⌘↩ does
  (a commit), and after a refused send the box keeps them for Retry or
  Reload, the keyboard back on the shape. A conflict whose shape another
  save took off the slide cannot draw its box: the line offers Copy words,
  which puts them on his clipboard and then lets the box go (`drop`); a copy that
  fails says so and keeps them. A pause in his
  typing sends them sooner, the box left open (`keep`, below).
- **A box's edit names the words it was opened on** (`runs`' `was`: the
  shape's runs' words, a paragraph each, as the box's `from`s read them;
  an older window sends a paragraph's words whole). Runs, not words alone:
  a look changed in PowerPoint cuts a run in two with the words alike.
  `handEdit` reads the outline of the file as it is (kept by its hash, read
  only when it is not) and refuses the edit with `CHANGED_WHILE` when the
  shape's runs are no longer those: a save from PowerPoint, another
  window's edit or an agent's write since never has his stale box written
  over it. His window calls it a conflict, and Reload puts his words over
  the shape as it is now.
- **A rename carries the line** (`handMoved`, with `fileMoved`).

### Shapes, slides and the deck

Built by SLD5 (`deckScript.ts`). Each is an edit of `SlideOpSchema`: his own
through `work.slides.edit`, an agent's through `slides_edit` under the rules
that stand. Each was held, on a real deck through python-pptx, to **the
exact parts it may change** (`deck.test.ts` "his own edits: shapes, slides
and the deck"); every other part keeps its bytes.

| Edit | What it does | Parts it may change |
|---|---|---|
| `geometry` | a shape's box as it lies on the slide before any turn (`box`: left, top, width, height in EMU), its turn in degrees, its flips | the slide |
| `order` | `front`, `back`, `forward`, `backward`, within its own group | the slide |
| `insert` | a text box, a drawn shape by PowerPoint's name for its outline (`preset`), a table, in a `box` | the slide |
| `insert` a picture | the file it brings | the slide, its relationships, the new media part (and a content type, for the deck's first picture of a kind) |
| `insert` a chart | its data | the slide, its relationships, the content types; a chart part with its own workbook |
| `insert` a video | the file it brings | the slide (with its timing node), its relationships, the media and a poster picture |
| `delete` | a shape off its slide, with what only it used (its picture, chart or media) and the effects that played on it | the slide, its relationships; the parts only it used go |
| `fill`, `line` | a colour or none; the outline's weight in points and its dash | the slide |
| `grid` | a table's row or column put in before a place, or taken out; the table grows and shrinks by it | the slide |
| `hide` | a slide left out of the show | the slide |
| `copy` | a copy of a shape on top of a slide's shapes (`to`, else its own), in `box` (else where it lay; a shape in a group needs one, and comes out of the group), a new id for each shape it holds, its connector ends dropped on another slide; a placeholder on a slide of another layout, or from another deck, is a shape of its own where it lay (its words keep only their own look). Its pictures and media are shared within the deck and brought from another, a chart copied; its effects stay with the first. With `file`, the shape comes from a slide another deck cut out (`work.slides.clip`), and `slide` and `shape` are that deck's; a link to a slide of that deck goes | the slide (a picture or a chart from another deck: its relationships and the parts it brings) |
| `duplicate` | a copy right after its slide, with its own copy of each chart and workbook; pictures and media are shared, as PowerPoint shares them; its notes page copied whole (looks, pictures and what they hold) onto the copy's own (`copy_notes`) | the new slide and what it holds for itself, the presentation, the content types |
| `section` | one started at a slide, one renamed, one taken away (its slides join the one before; the first one's, the next) | the presentation |
| `layout` | another of the deck's layouts for a slide | the slide's relationship to its layout |
| `theme` | twelve colours and two fonts, into the theme of every slide master | the theme parts |
| `transition` | how a slide comes in a show: a cut, a fade or a push from a side; whether a press moves on; the seconds after which it moves on by itself. Replaces what the slide had, PowerPoint's wrapped newer kinds too | the slide |
| `builds` | the shapes that come in on a press, one a press, in order: those also named in `fade` by PowerPoint's Fade, the rest by its Appear; none takes the builds away. A shape that already came in that way on a press of its own keeps its effect as the file has it (how long a fade takes, its delay: `own_presses`); any other gets PowerPoint's own first form (a fade of half a second). A slide whose timing is more than Appear and Fade entrances of whole shapes (a video's play, a motion path, a trigger, paragraphs one by one) keeps it: "edit them in PowerPoint". With `replace: true` (his confirmed Remove animations… in the Animate tab) every animation the slide had goes first, whatever it was | the slide |

- **A colour** is a hex, or one of the theme's by its slot with Office's
  tint (`{slot: 'accent1', tint: 0.4}`: `a:schemeClr` with `lumMod` and
  `lumOff`), so it stays the theme's when the theme changes. The same for
  a run's colour in `runs` and `format`.
- **Where a shape is** comes with the outline as `DeckShape.own`: its box
  on the slide before any turn, its own turn and its flips, which is what
  `geometry` takes. A shape in a plain group is placed in the group's own
  numbers and lands where the slide says. A shape in a group that is
  turned or flipped has no `own` and is moved in PowerPoint. A table, a
  chart or a diagram cannot be turned.
- **What is PowerPoint's.** A layout is offered only where each of the
  slide's placeholders has its match in the new one (same index and
  kind): any other change says "change this layout in PowerPoint". The
  outline says which those are for each slide (`SlideInfo.fits`,
  `DeckSlide.layoutsFit`), by the edit's own test, so the picker offers
  exactly what the host takes. A
  table with merged cells keeps its rows and columns for PowerPoint. A
  table's and a chart's fill are set there.
- **Effects go with their shape.** A `delete` takes the shape's effects
  out of the slide's timing (the whole effect, and any group it leaves
  empty, up to the main sequence), so no timing names a shape that is
  gone, which PowerPoint would repair.
- **The outline** also says a table's `cells`, the paragraphs and frame
  of a drawn shape with no words (so it can be typed into; it stays kind
  `other`), where the shapes a change takes off a slide lay
  (`DeckSlide.removed`, tinted as removed on the stage), and a shape's own
  `fill` and `line` where it says
  them itself, and the stepper says a change of this kind in words
  ("Moved or resized", "Added", "Removed", "fill #FF0000", "Hidden").
  An edit of the deck itself (its theme, a section renamed) is one change
  of its own, "The deck" (`DECK_ITSELF`).

### Files an edit brings

`attach.ts`. A picture or a video for an `insert` is a file the host keeps
in the deck's `attach/` folder under a name of its own (a token), and an
edit names it by that token and nothing else, never a path.

- **By hand**: `work.slides.attach` takes the file in pieces of at most
  4 MB; the first piece names it and is answered the token. A picture up
  to 50 MB, a video, or a pasted shape's slide (a `.pptx`, for `copy`), up
  to 500 MB. A thread is refused.
- **An agent** names an absolute path on the deck's host in `slides_edit`;
  the tool copies the file in at once and stores the token, so the
  suggestion still has its picture when the file it came from moves on.
- **When the edit runs** the files ride with the deck as one input
  (`pptxplus`: the deck, then each file, `joinStep`), so a job another
  host runs has them; the tool finds them as `files/f0.png` beside the
  edits.
- **They go** once his edit has put them in the file, and an hour after
  they came where no waiting edit names them (`sweepAttached`, after any
  change). His own file's are kept by the file with its versions (a
  waiting suggestion outlives a closed tab); a shared file's in the
  item's folder.

### The layouts' picture

The layout picker shows each layout as a picture. The deck tool makes a deck
of one slide per layout of the file (`layouts_deck`: every slide of the file
gone, each layout's title saying the layout's name and its text places
saying what they are), and it is drawn as any deck is, beside the deck's
queue when the deck opens. The PDF is kept in the deck's `render/` folder,
named by one hash of what the layouts are drawn from (`layoutsDraws`: the
masters, their layouts and themes and what those hold; no slide), so an
edit to a slide never draws it again, and the newest two stay. The view
names it (`DeckView.layoutsPic {rev, size}`), page n being the nth entry of
`DeckView.layouts`; `work.slides.read {which: 'layouts'}` reads it by range.
A file others can open keeps it in its tab's own folder and draws it on this
host alone.

### A new deck by hand

`blankDeck.ts` holds a blank .pptx (16:9, one Title Slide, PowerPoint's own
eleven layouts, the Office theme). Its core properties are empty: no author,
no last editor, no maker's note and no dates (python-pptx's template named
its own author as last editor). The module registers the deck kind's
maker with Files (`registerFileMaker`, form `pptx`): Files writes it where
it says, never over a file, and the deck kind then edits it in place.
`src/shared/work/deckThemes.ts` lists the themes a deck can be given
(`DECK_THEMES`: Office, TempCode, Office 2007 to 2010, Greyscale), each a
`theme` edit (`themeEdit`).

### Proven against real PowerPoint

Every edit of SLD4 and SLD5, and the older ones, on real decks, in
Microsoft 365's PowerPoint in the box's Windows VM (2026-11-23;
`.temp-code/plans/landed/SLD45-powerpoint-proof.md`, its decks, scripts and
read-backs in `landed/SLD45-proof/`): 29 decks, 340 checks, none failed.

- Each deck, and the copy PowerPoint saved of it, opened with no repair
  prompt, by automation's `Open` and the way a double-click opens it (the
  only way that showed PowerPoint's own "found a problem… Repair" on a
  deck broken on purpose).
- PowerPoint read back what each edit set: each run's words, font, size,
  bold, italic, underline and colour (a theme colour with its tint as the
  theme's); a shape's `Left`, `Top`, `Width`, `Height`, `Rotation` and
  flips to within 0.6 pt; its order, fill and line; a table's rows,
  columns and cells; a chart's series; a picture and a video; a hidden
  slide; the slides' order; the sections; `CustomLayout.Name`; the theme's
  fonts and colours; the notes.
- An edit taken back and put back (`pptxstep → pptxstep`) gives the base
  and the edited deck again, byte for byte on the box and in what
  PowerPoint reads.
- What makes PowerPoint repair is a dangling reference (a timing node
  naming a shape that is gone): `delete` takes a shape's effects with it
  and opened clean. Run properties out of the schema's order, and an
  unknown element, opened with no word.

### Versions

`history/` holds copies of the deck from before changes (`keepHistory`):

- An agent's direct write always keeps one: its Undo needs it. His own
  edits keep one a minute (`VERSION_EVERY_MS`).
- The newest thirty stay; the first ever, the deck as it was before
  TempCode changed it (`….first.pptx`), stays for good; the one an agent's
  Undo points at is never dropped.
- `work.slides.versions` lists them newest first; `work.slides.restore`
  puts one in the file's place, through the queue and `replaceKeeping`,
  keeping the deck as it is now first, so a restore can itself be taken
  back from the list; the copy he picked is spared while room is made
  (`keepHistory`'s `spare`), so the oldest of thirty can still be put back.
  A version is named by its file's name and nothing else, never a path.
- `work.slides.version` (version.ts, `versionRead`) draws one kept copy to
  look at before Restore: a scratch copy of it drawn whole into a PDF by the
  LibreOffice kept running (else a pptx→pdf job), once a copy and what draws
  it (`rev`: the version's name, its size and `pictureSalt`), kept under the
  deck's `versions/` folder (the newest six), and read by range. Named by
  `VERSION_NAME` alone, as a restore is; fenced as every slides method
  (`fenceItem`: a remote key only under roots it could name itself); `read`,
  so a read key sees it; refused for a thread, whose way into a deck is
  `slides_read`.
- His own file's versions live by the file and outlive a closed tab; a
  shared file's live in the item's folder and go with it.

### A slide for Files

`preview.ts` registers the deck kind's previewer (`registerFilePreviewer`):
slide `page` of a .pptx on this host as a PNG, with the deck's count of
slides so Files' preview pages through it. Where a tab is open on the
file its kept picture is used and nothing is drawn. Else the slide is drawn
once (by the LibreOffice kept running, else a whole export) into a scratch
folder under `.cache/preview/` that goes when the picture is read. A file
others can open is drawn on this host alone and keeps nothing.

### Tables

`store.ts`, made in `ensure` (no `BEGIN` or `COMMIT`: it runs inside the
host's savepoint). The first two are move modules (`slides-items`,
`slides-ops`). Their `item_id` column holds the deck's key (the name is from
before decks were kept by the file), and `session_id` is the thread for a
deck only an item holds and empty for a file's, whose rows belong to no
thread (`rowSession`):

- `work_slides_items`: `item_id` (the deck), `session_id`, `written` (the
  last direct write, JSON, with the item it was made from), `updated_at`.
  Its `mode` column is from before the mode was the seat's: read once,
  when an old item takes its seat.
- `work_slides_ops`: one pending edit a row: `id`, `item_id` (the deck),
  `session_id`, `seq`, `slide` (what the stepper counts it under), `op`
  (JSON), `by`, `at`. A row that no longer parses is left out.
- `work_slides_seats`: `item_id` (the canvas item), `deck`, `session_id`,
  `mode` (`suggests` or `writes`: what an agent may do from this tab),
  `shared` (this seat's source is one others can open). Every seat on a
  deck is pushed its view when the deck changes (`announce`), each as its
  own item, in its own mode.

`sessionsRemoved` and `itemsRemoved` are "When a seat leaves" above.

### Methods

| Method | Capability | What it does |
|---|---|---|
| `work.slides.open` | read | → `DeckView`: reads and renders the deck and the proposed deck |
| `work.slides.copyToEdit` | operate | his press: writes a `.pptx` of a read-only deck (an import, a Google deck) into the workspace's folder or the thread's own, never over a file, and opens it in the same seat → `{ itemId }` |
| `work.slides.read` | read | → `{ data, size, rev }`: bytes of the `file` or `proposed` render by range, at most 4 MB a call |
| `work.slides.slide` | read | → `{ data, size, rev }`: bytes of one slide's own one-page PDF (`{itemId, which, slide, offset, length}`, the slide by its id in the `file` or the `proposed` deck), at most 4 MB a call; `rev` is the picture's, so it changes only when that slide's picture does |
| `work.slides.show` | read | → `ShowDeck`: the file's slides in the file's own order (`id`, `number`, `page`, `title`, `notes`, `hidden`, and where they have them `steps`, `transition` and `media`), its render, its `rev` and `changed` (how many effects and transitions the show plays otherwise or leaves out), for a show. A waiting suggestion is never in it: a show presents the deck as it is on disk. The render is read with `work.slides.read {which: 'file'}`. It starts the deck's background work ("Builds", "Video and sound") |
| `work.slides.build` | read | → `{ data, size, rev }`: bytes of one step's picture (a one-page PDF) by its `ShowStep.pic.rev`, at most 4 MB a call |
| `work.slides.media` | read | → `{ data, size, rev }`: bytes of a slide's clip as the app plays it, by its `ShowMedia.file.rev`, at most 4 MB a call |
| `work.slides.review` | operate | accept or reject changes by id, or `all` → `DeckView`; an optional `rev` (the proposed render's, as the view advertised it) binds the press to that preview: when the changes moved on since, nothing is accepted or rejected, every client is told the deck as it is, and the call fails with "The suggestions changed since this preview". The phone always sends it and reads the render's bytes only at that rev; the desktop's strip sends none and is not checked |
| `work.slides.mode` | operate | `suggests` or `writes` → `DeckView` |
| `work.slides.undo` | operate | puts the file back before the agent's direct write → `DeckView` |
| `work.slides.edit` | operate | his own edits (`{itemId, ops}`), written into the file at once, whole or not at all → `DeckView`; refused for a thread |
| `work.slides.step` | operate | `{itemId, dir: 'undo' \| 'redo'}`: takes his last edit back or puts back the one he took back → `DeckView`; refused for a thread |
| `work.slides.versions` | read | → `DeckVersion[]`, the kept copies newest first |
| `work.slides.version` | read | `{itemId, version, offset, length}`: bytes of a kept copy's picture, drawn the first time → `{data, size, rev}`; refused for a thread |
| `work.slides.restore` | operate | `{itemId, version}`: puts a kept copy in the file's place → `DeckView`; refused for a thread |
| `work.slides.attach` | operate | one piece of a picture, a video or a pasted shape's slide he is adding by hand → `{token}`; refused for a thread |
| `work.slides.clip` | operate | `{itemId, slide, offset, length}` → `{ data, size, rev }`: a slide of the file cut out of the deck (a .pptx of it alone, the tool's `solo` as the `pptx → pptxclip` job), for a shape he copies into another deck; kept in the deck's `clips/` by the deck's bytes and the slide (`rev`), the newest four; at most 4 MB a call; refused for a thread. Operate, not read: a read key gets no file bytes from it |
| `work.slides.preview` | operate | `{itemId, format, layout?, hidden?, page?, picture?, video?, office?}` → `DeckOut`: the deck as a format holds it ("Preview and export"), made from the file as it is now, or the one already made when the file did not change |
| `work.slides.previewRead` | read | → `{ data, size, rev }`: bytes of a file `work.slides.preview` made, by its 32-character rev, at most 4 MB a call |
| `work.slides.reach` | read | → `DeckReach` (`pdf`, `video`): whether PowerPoint draws this deck from this host: `ready`, `asleep`, `not open` or `none` |
| `work.slides.show.run` | operate | the window that runs a show: `{itemId, showId, live, answered?}`, its state (`live` null: the show ended) and the answer to the last press it took → `{press}`, held until a press comes, a newer call of the show takes its place, or 20 s pass ("The clicker") |
| `work.slides.show.state` | read | `{itemId?}` → `{shows: ShowLive[]}`: the running shows of a deck, or of every deck, the caller could name |
| `work.slides.show.press` | operate | `{showId, act, at?, rev}`: a clicker's press → `ShowPressAnswer` (`applied`, or `dropped: 'ended' \| 'moved'`, with the state as it is now) |

A thread's own call (`kind: 'model'`) may not review or set the mode. Every
change pushes `work.slides` with the view; `work.slides.ready` (`itemId`,
`rev`) says more of that revision's show is ready (a step's picture, a clip),
and a show of it reads the deck again. There is no method named `list`.

The listener's path fence reads only the paths a request names, and these
methods name an item id. So `handle` fences the item itself, once, before
any method runs: `fenceItem` (pdf/file.ts) asks the listener's own fence
(`ctx.reaches`) and refuses a remote key every one of the twelve methods on a
deck whose file it could not name itself, with the fence's own error. The
key gets nothing of the view and changes nothing. A deck a thread made sits
in its own folder and passes; this host's own window always passes.

The `work.slides` push names the deck's file (`pushFor`, `PushTo.path`), so
it reaches only the sockets whose caller could name that file: the host's
own window, and a key whose roots hold it, admin or not.

### Tools

- `slides_read { item, slide? }`: the outline (each slide's number, id, layout,
  title, every shape's id, name and words, a table by rows, a chart's data,
  the notes, the sections, the layouts). The proposed deck when edits wait.
  With `slide` (an id), that one slide in full (`slideDetail`): each
  shape's box in EMU as a `geometry` edit takes it, its turn, fill and
  outline, its words run by run, each named `[paragraph, run]` as a `runs`
  edit's `from` names it, with its font, size and colour, and how the slide
  comes and builds. An agent reads this before it changes a look or a
  place.
- `slides_image { item, slide }`: one slide as a PNG, through `pdf → png`
  (the pdf pillar's converter) on the render.
- `slides_edit { item, ops, because, quote?, summary? }`: the rules above. An
  `add` without an `id` gets one `HOST_ID_GAP` (10,000) above the deck's
  highest id and above every id given before it, the waiting adds' included
  (`allocateIds`), so two adds are never next to each other. PowerPoint
  gives a slide the owner adds the highest id plus one; after a partial
  accept lands one add, that is still no waiting add's id. Near 2^31 the
  next free id is used. The answer names the ids.
- `slides_new { title, slides, theme?, save? }`: a new deck on pptxgenjs
  (`newDeck.ts`). With `save`, an absolute path to a new .pptx (never an
  existing file, nor where a thread may not write: work-files.md "A file
  named to another tool"), it is a file there; else it is the thread's own
  `deck.pptx`. It opens in the canvas and renders while the answer goes back.

### The outline

`DeckInfo` (`deck.ts`, written by `DECK_PY`) is what the host knows of a deck
without drawing it. Since SLD3 it carries what a hand editor needs:

- **Where each shape is, turned and flipped.** `walk` carries a 2 by 3
  transform through every group (a group's child space, its rotation and
  its flips), so a shape's `quad` is its four corners on the slide in
  points, in the shape's own order, with `rot` and `flip`; `bbox` is the box
  around them. Measured against LibreOffice's picture of each kind
  (`fixtures/kinds.pptx`, `boxes.test.ts`, at 1920 wide): a text box 0.8 px,
  a picture 0.8, a table 1.5, a chart 1.9, a video 0.9, an arrow 2.4, a
  triangle 1.6, a turned ellipse 0.2. A turned shape was up to 89 px out
  before. A connector is 5.5 px out: its line is routed by the app that
  draws it.
- **What kind a shape is** (`DeckShapeKind`): `text`, `table`, `chart`,
  `picture`, `media`, `connector`, `frame` (a diagram or an embedded
  object) or `other`; `shape` names its preset geometry, `media` its video
  or audio, `group` the group it is in.
- **Its words as they are set.** `paragraphs`: each paragraph's level,
  alignment and bullet and each run's words, font, size, weight, slant,
  underline and colour, resolved through the placeholder, layout, master
  and theme where the run names none (`style_chain`, `theme_of`); a
  paragraph with no runs (an empty placeholder's) says the look its first
  words take as `end`. `frame` holds the text box's insets, anchor, wrap
  and autofit, each from the nearest frame that says it: the shape's own,
  else its layout's and master's placeholder (`bodypr_chain`), as
  PowerPoint inherits them (a blank deck's title sits in the middle).
  `prompt` (view.ts `promptOf`) is the words PowerPoint shows in an empty
  title, subtitle or text placeholder ("Click to add title"); the file
  never holds them.
- **Each slide's** `draws` (above), `transition` (its kind, speed and
  whether it advances on a click or after a time) and layout; the deck's
  `layoutInfo` (each layout's name and placeholders) and `theme` (its
  colours and fonts).

- **Its timing** (`timing`): the slide's `p:timing` as a plain tree, each
  element its name, attributes, children and text (`timing_of`, cut to
  `{over: true}` past 4,000 elements), and **its builds** (`builds`,
  `SlideBuilds`), read from that tree by the host once the outline is read
  (`withBuilds`, builds.ts) and carried on `DeckSlide.builds`: below.

### Builds

Built by SLD6. A slide's timing tree becomes the show's steps only where the
reader (builds.ts `buildsOf`, pure) is sure:

- **What it reads.** The main sequence's presses. Each press holds time
  groups and each group its effects; an effect is an entrance or an exit
  (`presetClass` `entr`, `exit`) of a whole shape (an outer group by its own
  id) or of a run of a text shape's paragraphs (`p:txEl/p:pRg`).
  With-previous and after-previous go into the press they follow; a group
  that starts by itself before the first press is the slide as it comes up.
  PowerPoint's own play and pause on a press of a video or sound (an
  interactive sequence of `mediacall` effects on a media shape) and the
  media nodes are left to the show's transport.
- **What it makes.** `steps`: one entry a press, the first the slide as it
  comes up, each what is unseen at that step (`StepHides`: shapes by id, and
  paragraph runs `{shape, from, to}`). A shape whose first effect brings it
  in starts unseen; one whose first effect takes it away starts seen.
- **What makes a slide one step, shown whole** (`whole` says which): a
  trigger (an interactive sequence on anything but a clip's own play and
  pause), an emphasis or a motion path that changes where things end (one
  that goes back as it was, by auto-reverse or not held, is left out and
  keeps its press), a part of a shape the reader does not know (a chart by
  series, a diagram by part, a shape's background, a range of letters), an
  effect on a shape the slide does not have or a paragraph past its last, an
  entrance or exit that undoes itself, a start on an event, any other
  nesting, a tree past the cap.
- **The order a `builds` edit would write back** (`order`, and `fade`:
  those of it that come in by Fade): set only when the timing is exactly
  that, each press one whole shape outside any group brought in by Appear
  or by Fade as the press's own effect, nothing that starts by itself, no
  media node, no interactive sequence. The Animate tab sets a slide's
  builds only then (or where it has none): an edit anywhere else would
  turn a fly-in into Appear, drop an entrance that starts by itself, or
  take a clip's timing with it. A `builds` edit with that order and that
  `fade` writes the timing back as it stood, each press's own node moved
  and nothing in it changed but the time nodes' numbers.
- **Counted** (`changed`): an entrance or exit other than Appear or Fade
  (the show plays each as a 240 ms fade), an emphasis or motion path left
  out, a clip the main sequence starts, every effect of a slide shown whole,
  and (in `ShowDeck.changed`) every transition but a fade, a push or a cut.
  The Present menu's "In PowerPoint" row reads `ShowDeck.changed`.

The decision's table, as built:

| In the file | In our show |
|---|---|
| Entrance and exit effects on a click | each press shows the next state, with a 240 ms fade whatever the effect was |
| "With previous" and "after previous" | folded into the same press |
| Emphasis effects, motion paths | left out where they end as they began; else the slide is shown whole |
| Effects started by pressing a shape | the slide is shown whole |
| Slide transitions | fade and push as authored (on the app's tokens, not the file's speed); any other is a cut |
| Morph | a cut |
| Advance after N seconds | honoured, at each step |
| Video and audio on a slide | played by the app over the shape's box |
| A slide whose timing the reader cannot make sense of | shown whole, in one press |

**The pictures of the steps** (steps.ts). A step that hides nothing is the
slide's own picture. Every other step is drawn from a copy of the deck in
which what it has not shown yet (or has taken away) is unseen: the step tool
(`STEPS_PY` in stepsScript.ts, the `pptx → pptxsteps` converter) takes a
shape out of the slide's tree (an `mc:AlternateContent` around it with it)
and makes a paragraph's runs fully clear (alpha 0, no effects, the
underline in the clear colour) in their place and its bullet a character of
no width (LibreOffice draws a bullet whatever its colour's alpha), so nothing
around them moves and nothing of them is drawn; the numbered paragraphs
still seen are given the numbers they had (`startAt`).
One copy a step number holds that step of every slide (`stepJobs`,
`hidePlan`); its pages are drawn one at a time by the LibreOffice kept
running when there are up to four, else the copy is exported whole and split
(`makeSteps`), with the toolchain's own export where the kept one fails. A
step's picture is kept in the deck's `pages/` folder beside the slides' own,
as `<stepKey>.pdf`: the sha256 of the step script's hash, the slide's
`draws`, the step and what it hides, so an edit to the slide (its timing is
in its XML) draws its steps again and an edit elsewhere does not.
Marking the shape `hidden="1"` instead drew the same pixels in LibreOffice
26.8.3; taking it out is used, as every reader honours that.

**Made in the background** (show.ts `prepareShow`). When a deck is opened or
told again (`onDeckOpened`, view.ts) and when a show reads it, a job of its
own, off the deck's queue, copies the file, checks it still hashes as read,
and makes every step picture and clip the revision lacks, pushing
`work.slides.ready` after each step number and each clip. One job a
deck's pictures' folder (`showKey`: the deck's for his own file, each
tab's own on a file others can open), gone with that folder's pictures;
a newer revision stops the older; a revision is made once while the app
runs (one that failed is tried again at its next change). The job keeps
what it could not make (`left`); a show read that finds anything else of
its revision missing (a step picture let go to make room among the pages,
`prunePages`) starts it again, so what was let go is made again and never
called failed; so does a running show's read of a step it was told of
that finds it gone (`stepPath`), and the window tries a failed step read
again at each new read of the show. Making room among clips never lets go of one the revision
names (`pruneMedia`'s spare). A write never
waits on it; an edit's own picture waits at most for the one page the kept
LibreOffice is drawing. A step with no picture says why (`ShowStep.missing`):
`making` while the revision's job runs, `failed` once it has ended without
it; the job's end is told too (`work.slides.ready`), so a show waiting on a
step learns it failed. The show holds the picture before such a step,
never the slide's final picture, which would show the room what the builds
hide. `work.slides.build` serves only the step pictures the file's own
show named (`showOf`). Everything goes under `deckDir`, so a shared
library's file keeps its step pictures and clips in the item's own folder,
and every job is marked `shared` and never leaves the host.

**The gate, picture by picture** (`steps.gate.test.ts`, behind
`TEMP_CODE_WORK_TOOLS_DATA`): on the lab's feature deck and the two build
decks (`fixtures/steps-make.py`), every step picture is made the app's way
and step k differs from step k−1 only inside the boxes (the quads' boxes,
12 px of slack at 1920 wide for a theme's shadow, which reached 10) of what
step k shows or takes away, a paragraph made clear changes rows no other
step of its shape changes, and a copy made with nothing hidden draws every
page as the file does. A 959.98 pt page at 1920 wide ends in a partial
column and row, which a one-page export and a whole one draw unlike; the
gate leaves that edge out. Measured on the box (LibreOffice 26.8.3, load
near 28 on 32 cores): the feature deck 2 step pictures in 0.9 s, the kinds
deck 19 in 3.4 s, the talk 7 in 2.2 s; 41 pairs, 0 pixels changed outside
the boxes; no slide had to be shown whole for failing it (the kinds deck's
five slides shown whole are the kinds the reader refuses).

### Video and sound

A media shape (`kind: 'media'`) is played by the show over its box
(media.ts). The clip is taken out of the package once (`pptx → slidemedia`:
the part `p14:media` embeds, else the one `a:videoFile` or `a:audioFile`
names; a linked file outside the package is not played), and made playable
(`slidemedia → playable`, `needs: 'ffmpeg'`, ffprobe and ffmpeg as processes
of their own): a file the app's Chromium plays (an MP4 or MOV of H.264 in
4:2:0, VP8, VP9, AV1 or Theora, in MP4, WebM or Ogg; AAC, MP3, Opus,
Vorbis, FLAC or PCM sound) is kept as it is; anything else (WMV, AVI, ProRes,
H.264 in 4:2:2, WMA) becomes an .mp4 of H.264 and AAC, or AAC alone. It is
kept by the sha256 of its bytes (`<hash>.play` in the deck's `media/`
folder), so the same clip is made once whatever edits are made around it,
and each shape's note (`<sha256 of draws and shape>.json`) names its file and
its type (by its first bytes). The newest 24 clips stay. Where ffmpeg cannot
run, the clip is kept as it is.


### Converters

`deck.ts` registers these, all `needs: 'python-pptx'`, so a host without it
forwards them (the `pptxstep` pairs are "Edits by hand" above; a `pptxplus`
input is the deck with the files its edits bring):

- `pptx → deckinfo`: writes `DeckInfo` as JSON (to a file, never to stdout:
  `runTool` keeps only the last half megabyte).
- `pptx → pptxedit`: applies `options.ops`; `strict` fails the whole list on
  any warning and keeps nothing. Options from another host's key that are not
  a list of edits are refused.

`steps.ts` registers three more for the show:

- `pptx → pptxsteps` (`needs: 'python-pptx'`): a copy with `options.plan`'s
  shapes taken out and paragraphs made clear ("Builds"). A plan from another
  host's key that is not one is refused.
- `pptx → slidemedia` (`needs: 'python-pptx'`): the bytes of the clip
  `options.slide` and `options.shape` play.
- `slidemedia → playable` (`needs: 'ffmpeg'`): the clip as the app plays it
  ("Video and sound").

`video.ts` registers two for Preview and export:

- `pdf → slidepics` (`needs: 'pdf-tools'`): chosen pages of a PDF as PNG or
  JPEG at a width (pypdfium2 and Pillow), packed as a zip of named files or
  joined in one file the next job reads (`readJoined`). Pages, sizes and names
  from another host's key are checked.
- `slidepics → slidevideo` (`needs: 'ffmpeg'`): those pictures in a row,
  `seconds` each with a `fade` between, silent (`videoArgs`).

The Python is `DECK_PY` in `deckScript.ts`, `SLIDEPICS_PY` in `video.ts` and `STEPS_PY` in
`stepsScript.ts`, each a `String.raw` (no backtick, no `${`), written into
the job's scratch folder and run with `python -I`. `pptx → pdf` is the
toolchain's LibreOffice converter.

### Preview and export

Built by SLD7 of the editors plan. Export… in the pane's More, File →
Export… (⇧⌘E), File → Print… (⌘P) and Export… in the Present menu open the
one Preview frame of docs/agents/work-editors.md over the deck
(`work/slides/preview/DeckPreview.tsx`, `DeckPreviewLayer` around the Body;
the deck stays mounted under it, `inert` and unseen). The deck's
`PreviewSource` is `work/slides/preview/source.ts` (`deckPreviewSource`); the
host's side is `slides/out.ts` (`deckOut`).

| Format | The file | The picture | His rows |
|---|---|---|---|
| PowerPoint | the .pptx itself | the deck's own render, "As drawn here"; "Check in PowerPoint" draws `pptx → pdf+powerpoint` on his press | none |
| PDF | the slides, notes pages, or handouts of 2, 3, 4 or 6 a page | the file itself | Layout; Paper for notes and handouts; Hidden slides |
| Print | the same pages, handed to this computer's PDF viewer (`printPdf`) | "As it will print" | as PDF |
| Pictures | a .zip of `Slide 01.png` … (PNG or JPEG) | the files, as small pictures | Type; Size (1,280, 1,920 or 3,840 wide) |
| Video | an .mp4 of the slides, or PowerPoint's own | its first frame | Each slide (3, 5 or 10 s); Quality (720p, 1080p); Made by, where PowerPoint is in reach |
| OpenDocument | the .odp LibreOffice writes | drawn from that .odp, not from the deck's picture | none |

- **Made from the file, kept by rev.** `deckOut` takes a copy of the file and
  of its render on the deck's queue (`withDeck`), then makes the format off
  the queue, so an edit never waits on a video. What it made is kept in the
  deck's `out` folder (`deckDir`) under a rev of the render's key and what he
  picked (`planOf`, `outRev`): asked again for an unchanged deck it answers
  at once, so Export writes the file as it stands and costs nothing when he
  only looked. Six are kept; two asks of one rev at once share one making.
  Print alone goes out only as drawn: the source keeps the rev of the print
  file Preview drew, and a Print whose answer has another rev (the deck
  changed since), or that comes before a draw finished, prints nothing and
  rejects with `PictureMoved`: Preview draws the pages again and he prints
  again.
- **Slides, notes pages and handouts.** A PDF of the slides is the deck's own
  render with its hidden slides taken out unless he asks for them
  (`keepPages`, pdf-lib). Notes pages and handouts are laid out here
  (`slides/handouts.ts`: `sheetsOf`, the page maths in points, and
  `paperHtml`) from the slides as JPEGs 1,600 wide and printed by Chromium
  through the formats pillar's `printToPdf`, as a document's PDF is. A notes
  page is the slide across the top 45% of the room, its notes under it;
  handouts fill a grid row by row, three a page keeping half of each row for
  rules to write on; the deck's name over each page and the page number
  under it take a 20 pt band each when on. Paper is the locale's (Letter or
  A4), portrait, half-inch margins, the page number on.
- **The video of the slides** (decision 8): the slides as PNGs at the height
  picked and the deck's own shape, then ffmpeg (`videoArgs`): each slide held
  its seconds, a 0.5 s crossfade into the next, the k-th fade starting at
  k × seconds, so 12 slides at 5 s run exactly 60 s. H.264, 30 fps, silent.
  Its length is read from the file's own header (`mp4Seconds`). With
  PowerPoint in reach, Made by PowerPoint is `pptx → mp4+powerpoint`
  (`secondsPerSlide`, `height`) on his press.
- **What each format leaves out** (`deckDrops`) is counted from the file by
  the host (`factsOf`: hidden slides, slides with notes, slides with builds
  or effects, transitions, videos, sounds, slides with waiting suggestions)
  and said in plain lines: "Animations and transitions do not play in a
  PDF", "1 video becomes a picture", "1 sound is left out", "Speaker notes
  on 7 slides stay behind" (not for notes pages), "The video is silent"
  first for the video made here, then "Animations do not play" and
  "Transitions become fades", and in
  every format "Suggestions on 2 slides stay out until you accept them". The
  .pptx and the .odp say nothing more: the .odp's picture is its own.
- **His press.** "Check in PowerPoint" is offered for the PowerPoint format
  alone (`office(format)`: PowerPoint draws a deck's slides, not handouts),
  when `work.slides.reach` says `ready` or `asleep`; the press carries
  `pressOf(by)`, so a thread's call or another host's never wakes the
  Windows VM. A deck the Mac serves gets `none` until a Mac pair is proven
  (`RENDER_PROVEN.mac` is empty), and so does a host whose only route to
  PowerPoint is a linked host: `deckReach` reads this host's own pairs.
- **A file others can open.** Every job of such a deck is `shared`
  (`sharedJob`), so it is converted on this host and never forwarded, and its
  `out` folder is the item's own (`deckDir`), which goes when the item goes.
  `out.test.ts` holds both, with the library's folder left as it was.
- **Rows that change nothing are not drawn**: Paper while the PDF is the
  slides themselves, Hidden slides on a deck with none, Made by where
  PowerPoint is out of reach. The frame takes the deck's rows through its
  `rowsFor` prop (a Page section of the kind's own rows, or none, and rows
  of the format's own with no heading for Pictures and Video); a change hands the
  frame a new source, which draws again.
- **Live proof** (`out.live.test.ts`, behind `TEMP_CODE_WORK_TOOLS_DATA`;
  with `SLIDES_PLAYWRIGHT` naming a playwright-core, notes pages and handouts
  are printed by a real Chromium): see the numbers in the landing note
  `.temp-code/plans/landed/SLD7-preview.md`.

### Presenting a PDF

`presentPdf` (exported by `work/slides/show/Show.tsx`) runs the same show
over any PDF's pages: each page a slide, no notes, builds, transitions or
clips, the bytes read by range at the PDF's own rev (`pdfShowHost`,
`show/pdfShow.ts`), from the start or a page he names. The PDF kind's Present
row that calls it is the Files build's to add.

### A new deck

`writeNewDeck` (`newDeck.ts`) makes each of our layouts a real named layout
(`Title`, `Title and Content`, `Table`, `Chart`, `Section Header`), so
python-pptx can add a slide from it by name. Each has real title and body
placeholders. Sizes and colours are set on the text too, since a layout's
size does not reach the text in every reader. A chart is native, with its
workbook. `theme` gives a dark or light ground and an accent.

### The byte rule

python-pptx re-serialises every part and renames slide parts to deck order
on save, so a PowerPoint-saved file comes back changed everywhere. After it
saves, `finish()` writes the output zip itself and keeps the input's bytes
(and the entry's date) for every part whose content did not change:

- slides and their notes pair by `p:sldId/@id`, never by part name;
- XML compares by C14N 2.0, with blank text between tags dropped, as
  python-pptx reads it (pptxgenjs writes a newline in each empty element);
- `.rels` compare as sets of resolved targets, `[Content_Types].xml` as a
  set; anything else by bytes.

Entry order is the input's, `[Content_Types].xml` first. `finish` refuses
(a `Fail` with a sentence, nothing written) a zip in which a name repeats,
so no edit can write a corrupt deck over his file.

How it is proven (`deck.test.ts`, behind `TEMP_CODE_WORK_TOOLS_DATA`, a
userData whose toolchain has python-pptx; `/srv/agents/temp-code-data` on the
box): on `fixtures/04-groups.pptx`, saved by PowerPoint, one `text` edit
changes exactly one zip entry, `ppt/slides/slide1.xml`. Every other slide,
layout, master, theme and media part is byte-identical, the entry order holds,
and the run's look survives. A move, an add and a remove keep the untouched
slides' hashes; a cell and a chart edit on a pptxgenjs deck keep every other
slide's.

### Traps

- python-pptx renames slide parts only the first time `prs.slides` is read,
  and names a new slide by the count of slides. After a remove, a second add
  took a name a slide still held, and one overwrote the other in the zip. The
  script now renames the parts to deck order before each add.
- A removed slide that another slide links to (a jump link, any
  relationship to its part) stayed reachable, so python-pptx saved it under
  its old name, and the next rename gave that name to a second slide: two
  `slide3.xml` entries, a deck LibreOffice cannot open. `op_remove` now drops
  every relationship that points at the slide, with the link elements that
  name it (`a:hlinkClick`, `a:hlinkHover`), and takes the slide out of every
  `p:custShow`, which otherwise kept a dangling `r:id`. Each link it takes
  out comes back as a note, `note: edit N: slide 256 linked to slide 258;
  that link was taken out`: no failure under strict, and `slides_edit` tells
  the agent ("Note on edit 2: …"). Anything else that names the slide's
  relationship makes the remove fail with a sentence, and nothing changes.
- `ctx.convert` reads `WORK_MODULES`, not the list `startWork` got: a test
  puts its converters there.
- The tool kept running holds a slide's outline entry under a key
  (`serve`'s `kept_info`). Anything new that `slide_info` reads of the deck
  must be in that key, or an edit elsewhere leaves the entry stale. Run
  `deck.test.ts` and `deckResident.test.ts` with `TEMP_CODE_DECK_CHECK=1`
  after any change to what the outline reads. The same holds for a function
  the verb wraps (`c14n`, `rels_of`): each must stay a function of its
  arguments' bytes alone.
- A deck with sections needs every slide in one; add, move and remove keep
  `p14:sectionLst` in step (tested on a pptxgenjs deck with two sections).
- `shape_type` raises on a `p:sp` with no geometry, which some exporters
  write; the script finds groups by their tag alone.
- PowerPoint needs a slide id below 2^31; the script refuses one above.
- A `notes` edit on a deck with no notes master adds a notes master and a
  theme: more than one part changes.
- A `notes` edit sends the notes whole as words, but the script rewrites only
  the paragraphs whose words changed (`keep_paragraphs`: the paragraphs matched
  by their words, Python's `difflib`): one with the same words keeps its XML as
  it was (bold in one run, a link, a slide-number field), a changed one keeps
  its level and rewrites only the runs his change touched (`edit_paragraph`:
  the words before and after the change keep their runs, links and fields;
  words put in at a run's edge go to the run before, unless it is a link or
  a field, where they get a run of their own in its look without the link),
  a new one takes its neighbour's look, one gone is removed. A paragraph split
  by Enter, or two joined by Backspace, keeps its runs: each run, link and field
  moves with its words into the paragraph they now fall in, a run cut where a
  line now ends, and any words changed with it are put right as above
  (`move_paragraphs`); the paragraph split off takes the look of the one its
  words came from. Only a change that puts in a line break inside a paragraph
  (`\v`, `a:br`) rewrites the paragraph in its first run's look.
  A key in the field never strips a colleague's looks from the rest.

### Tests

- `deck.test.ts`: `allocateIds` and `slideOfOp`; behind the gate, every edit
  through a `JobRunner` on the converters, the byte rule, sections, the
  failure sentences, a removed slide another slide links to (no name twice,
  LibreOffice opens each result), a custom show, and `finish`'s refusal of
  a repeated name.
- `deckResident.test.ts`: the kept-running tool's life against a fake
  process (one start for many jobs, jobs in order, busy after a second's
  wait, a hang killed at ten seconds, a crash, a failed start, a refusal, a
  cancel, the idle stop, the memory cap, `stop`); `deck.ts`'s fallback and
  `slideAlone` against a stand-in for the tool written in shell; behind
  the gate, a run of fourteen edits and their undos through the real tool
  under `check`, each against one run of the tool, a deck changed under
  the same path, a step through the converter, and with LibreOffice a
  slide cut out alone against the same slide in its deck, pixel for pixel
  (not yet passed: the one-slide draw stays off until it has).
- `newDeck.test.ts`: the bytes through jszip; behind the gate, read back
  through `pptx → deckinfo`.
- `slides.test.ts`: the store, and the module end to end through a real
  in-memory database and `startWork` with a fake deck tool (a "pptx" that is
  `PK\3\4` and JSON). Behind the gate, a 12-slide pptxgenjs deck renders
  through LibreOffice, one page a slide, a suggestion shows on the proposed
  render, and `slides_image` returns a PNG. "A deck kept by its file, drawn
  slide by slide": two seats on one file share the waiting edits, each in
  its own mode, and are both told; a closed tab and a removed thread keep
  his own file's edits and versions and drop its pictures; an item that
  never sat changes nothing; a deck any seat calls shared is shared for
  all; a shared deck's Undo stays with the tab that wrote; one edited slide
  is the only one drawn; `work.slides.slide` by range. Behind the gate, an
  edit through the module draws one slide with the real LibreOffice kept
  running, which ends when Work is turned off.
- `slides.test.ts` "his own edits to a deck": an edit written at once and
  told to every seat, in one run of the tool; a thread refused; an edit
  that does not go in whole; Undo, Redo and what an edit after an undo
  drops; the 100 steps; what ends the line; an edit under a waiting
  suggestion; a save meanwhile; versions kept, listed, restored and
  pruned; a rename; a shared file; a write that does not wait for a
  render. "A slide as a picture for Files": drawn once and nothing kept,
  a tab's picture used, a shared file, what is not a deck.
- `deck.test.ts` "his own edits" (behind the gate, real python-pptx):
  `runs` and `format` on a PowerPoint-saved deck (one part changes, the
  look kept and set, the schema's order, a range that cuts runs, a
  table), and an edit taken back and put back part for part.
- `deck.test.ts` "his own edits: shapes, slides and the deck" (behind the
  gate): each edit of SLD5 by the parts it may change, what it refuses,
  and LibreOffice opening a deck that holds one of each.
- `slides.test.ts` "the files an edit brings": a picture by hand in
  pieces, under a token, as one input, gone once it is in the file; what
  is refused; an agent's by its path; the sweep.
- `blankDeck.test.ts`: the blank deck, the maker for Files, the themes.
- `view.test.ts`: a look-only change said in words; a shape added,
  removed, moved, recoloured and reordered; a change of the deck itself.
- `pictures.test.ts`: split and stitch (the same bytes each time), the
  three ways a version's PDF is made, the same picture twice drawn once,
  a new engine drawing every slide again, a slide count that does not
  match, a kept page that will not read, each failure's fallback, an
  abort, and the pages kept.
- `resident.test.ts`: the lifecycle against a fake process (one job at a
  time, the 10 s kill, a crash, a failed start, idle and memory stops, a
  cancelled job, a start that waits for the old one, the pipe's folder and
  link); behind the gate, one slide equal to its page of a whole export on
  12, 50 and 200 slides.
- `deck.test.ts` "the outline of the feature deck" and the box test (behind
  the gate): every kind's corners against LibreOffice's picture
  (`fixtures/kinds.pptx`, `kinds-pixels.json`), runs and their resolved
  fonts, transitions, layouts, the theme, and `draws`: an edit moves its
  own slide's alone, notes move none, the theme or the deck's settings
  move them all.
- The renderer: `geometry.test.ts` (hit testing through turned and grouped
  shapes, the selection's handles, the typing box's place
  through a turn and both flips, the ground's colour), `boxes.test.ts` (the
  measured corners within their bounds), the picking cases of
  `SlidesCanvas.dom.test.tsx`, `edit/drag.test.ts` (moving, resizing, turning, the snap and the
  guides, the nudge, his units), `edit/add.test.ts` (where a new shape lands, the layouts a slide
  can take, a slide's new place), `edit/model.test.ts` (the outline read in,
  a look on a range splitting runs, a caret's word and its waiting look,
  Return, a paste, what the row shows, the `runs` edit, nothing changed,
  `rebase`), `edit/dom.test.ts` (drawn and read back, words the browser
  puts in no run, two paragraphs joined, its own last break, places and
  selections) and `HandEditor.dom.test.tsx` (the box's whole life in the
  real pane: open by a second press, Return and F2, Escape keeping his
  words and after a refused send holding them for Retry, a look on a
  range, the commit's edit, nothing sent, the old picture kept until the
  new one paints, a refused edit, a conflict and Reload, Return, a line
  break, a paste and the box's own undo, Shift-Tab to the row and Escape
  back, the commit on close, a slide with a suggestion; the row present,
  absent and resting, the picked shape's look and its `format` edit, the
  box's selection, the keys; History and its loading and empty states;
  what saved means). His hand on shapes and slides, in the same pane
  (`stage.testkit.tsx`): `ShapeEditor.dom.test.tsx` (a drag's one
  `geometry` edit, the carried picture until the new paint, Escape, the
  guides and the snap, Alt, resize with Shift, a handle press, the turn,
  the nudge run, Delete, a suggested slide, a suggestion's tints),
  `DeckRow.dom.test.tsx` (the layouts that map, by name and by picture,
  fill, Arrange, each Insert, a picture through the attach pieces, Theme,
  the view switch), `SlideStrip.dom.test.tsx` (the slide's menu, sections,
  Delete, reorder by drag in the strip and the Sorter, the Sorter's grid)
  and `FormatSheet.dom.test.tsx` (the fields in his units, the outline, a
  table's rows and columns, the sheet under the slide),
  `AnimateTab.dom.test.tsx` (the tab with nothing picked and kept on close;
  each transition and builds edit with its exact op; a kind it does not
  play; the order by keyboard; a slide built by Fade listed, moved, added
  to and taken from with each Fade kept; each "Edit in PowerPoint" case;
  Remove animations… confirmed; a suggested slide) and
  `edit/animation.test.ts`.

## Every format in: read only until he makes a copy

Files and the slides canvas open `.ppt`, `.pps`, `.ppsx`, `.odp` and `.key`.
Such a deck is **read only here**, whoever can open it: it opens as a
converted picture of itself. He reads it, Presents it, Previews and Exports
it, and an agent reads it (`slides_read`, `slides_image`); nobody edits it.
Why: an edit kept in a hidden converted copy was lost when a shared file's
tab closed, wiped when the file was later found shared, and left behind when
the original changed. A copy he can see in Files has none of these faults.

- **The snapshot** (`formatsIn.ts` `convertedDeck`). LibreOffice makes a
  `.pptx` of it on first open: `pps → pptx`, `ppsx → pptx` and `key → pptx`
  are registered here, the formats pillar supplies `ppt` and `odp`. Beside
  the snapshot, `source.json` keeps the original's size, time and sha256 as
  they were before the conversion began. On each open a moved size or time
  hashes the original again; other bytes convert again (there are no edits
  to lose), the same bytes keep the snapshot. For a file of his own the
  snapshot lies under `.cache` by the file (`deckCache/converted`), so it
  is left out of the backup and made again when needed. For a file others
  can open each tab has its own (`tabCache`, `work-slides/.cache/tabs/<item>`,
  outside the canvas tree a thread move carries), every job of it carries
  `shared: true`, and nothing of it leaves this host. A file found shared
  later drops what was kept by the file; each tab converts its own.
- **Gone with the tab.** A removed item (a Files tab closed, a thread
  deleted) drops its tab's snapshot on the file's queue, after any picture
  still being drawn into it (`dropTabCopy`). A thread's tab closes softly:
  `sweepClosedCopies` drops closed tabs' snapshots when Work starts and,
  not awaited, whenever a deck opens; it asks again on the queue whether
  the tab opened meanwhile.
- **Read only** (`view.ts` `readOnlyWhy`). The view carries `readOnly:
  {from}` and no `hand`, no `mode`, no changes, no Undo. `slides_edit` and
  every write method (`review`, `mode`, `undo`, `edit`, `step`, `restore`,
  `attach`) refuse it with one sentence naming the format: "This is a
  PowerPoint 97–2003 file, read only here. Make a copy to edit." (a
  PowerPoint show, an OpenDocument file, a Keynote file). `versions` answers
  none.
- **Make a copy to edit** (`copyToEdit.ts`, `work.slides.copyToEdit`).
  His press only: his window here or any of his own remote windows (his
  Mac, his phone reach the box as `remote`); a thread and another host's
  call are refused, and a key without `approve` takes nothing out of a place
  others can open (Files' own rule for his hand). The copy is `<name>.pptx`
  written through the Files door (`files/write.ts` `makeFile`, never over a
  file: a taken name tries "<name> 2.pptx", "<name> 3.pptx"). In a Work
  workspace's pane (a Files tab, a Work thread) it goes in the workspace's
  own folder: beside the original when that is his own file there, else at
  the folder's top (never into a library linked inside it). In a chat
  outside every workspace it is the thread's own deck (`{at: 'thread'}`)
  and goes with the thread. A Files tab's item is replaced by the copy; a
  thread opens it beside. A Google deck takes the same press.
- **Keynote.** Before a `.key` reaches a converter it must be a zip, or a
  package folder; anything else (a `server.key`) is "This is not a Keynote
  deck." with no job sent anywhere. A package folder, and a zip LibreOffice
  cannot read, say "Export this from Keynote as PowerPoint"
  (`KEYNOTE_EXPORT` in `@shared/work/slideFormats`: the wire carries a
  failure as its sentence alone, so the one constant is the kind both ends
  know). A missing converter, a machine asleep, a timeout or a stop keep
  their own words and the canvas's Retry.
- **A deck not where it was.** The host's sentence "… is not where it was."
  (`ItemFileError` `missing`, matched by `MISSING` in SlidesCanvas.tsx, the
  same way as `KEYNOTE_EXPORT`) has no Retry, which cannot bring a moved
  file back: `OpenFailed`'s `instead` is "Show in Files", the folder it was
  in as a page tab of the item's workspace (`openInFiles`, loaded at the
  press).
- **A show file.** A `.pps` or `.ppsx` he opens from a row of Files starts its
  show at the first slide once the deck is ready, as PowerPoint does: Files'
  opener (`openEntry`, work/files/open.ts) calls `noteSlidesOpenedByHand(env,
  item)` (`openShow.ts`) with the item the host answered, and the deck's
  `useOpenShow` starts it. Only his own press in this window does: a restore,
  a push, an agent's open or another window opens the deck with Present one
  press away.
- Files previews for these formats give no picture; opening the deck draws
  the snapshot.

`formatsIn.test.ts` runs the LibreOffice imports with
`TEMP_CODE_WORK_TOOLS_DATA`. `TEMP_CODE_SLIDES_KEYNOTE_FIXTURES` can point
to the lab's `formats` folder for the Keynote 5 and 6 tests.

## Google Slides decks

Opening a picked Google Slides deck checks Drive and reads its PPTX
export if the mirror is missing or out of date (`google/deckMirror.ts`).
When Drive cannot be reached and a mirror was read before, that mirror
opens and the view carries `readOnly: {from: 'google', offline: true,
readAt}`: `readAt` is when that copy was last read from Drive (exported, or
found to be Drive's version still) in this run, else the mirror's file time
(`mirrorReadAt`); the line says "Copy from 1:40 PM" first, then "Couldn't
reach Google" in regular muted, which is the part cut beside a thread, so
the time stays whole. With no time known it says "Couldn't reach Google".
Read again from Google gets a fresh export. The deck is read only as an
import is, with the Google sentence; it Presents, and its More has Read
again from Google, Open in Google and Make a copy to edit. The slides body
asks `work.google.watch` once and hears the `work.google` push for its
own item: when someone changed it in Drive (`behind`), the notice line says
so with Read again. [Google pillar](work-google.md)

On a deck of his own, More has Save to Google Slides: a Drive account, then
Save uploads the saved PowerPoint bytes (an import's snapshot) as a new
Google presentation. A shared library's deck stays on this host.

## A mail's attachment

A slide deck from a mail (`{at: 'mail'}`) opens through the PDF pillar's `sourcePath`, which answers the copy the host fetched into the item's own folder (work-canvas.md "Fetched sources").

## The canvas

All in `src/renderer/src/work/slides/`. The approved design is
`.temp-code/prototypes/work-workspaces-2/slides.html`, "Filmstrip and
stage".

| File | What it does |
|---|---|
| `canvas.ts` | The kind's def |
| `SlidesCanvas.tsx` | The chunk: `Body` (the format row, the strip and the stage or the Sorter, the Format sheet), `Bar` (History, Present where the row does not hold it, the line while PowerPoint shows the deck; nothing for a read-only deck, whose quiet line ends with the zoom, where it has 560px, and Present) and `TabEnd` (the TempCode and PowerPoint switch) |
| `Strip.tsx`, `Sorter.tsx`, `Picture.tsx` | The strip and the Sorter, each with a slide's menu, reorder by drag and Delete; a slide's picture at a width |
| `geometry.ts` | Hit testing, the selection's outline and handles, which kinds can be picked, where a shape's words are laid (`textFrameOf`) and the ground under them (`groundOf`) (pure) |
| `deck.ts` | `DeckHost` (the methods and the push), the per-item store the three parts share (the view, the slide on the stage, which app shows it), and `useRender`, which opens one of the deck's renders in pdf.js and keeps the one shown until the next has opened |
| `Present.tsx` | Present: the split button at the end of the deck's bar (its 20px chevron's press reaches 24px on its outer side), the ways to present as menu rows (`usePresentMenu`, which the format row's way out shares), and the keys that start a show while the keyboard is in the deck |
| `edit/model.ts` | His words in a shape as runs (pure): the outline read in, a look laid on a range, typing, Return, a paste, what the row shows, the `runs` and `format` edits |
| `edit/dom.ts` | The typing box's words in the page: drawn from the model, read back run by run, places and selections both ways |
| `edit/session.ts` | `HandSession`: the shape picked, the typing box's life, the box's own undo, and his edits on their way to the host (one per item and host, shared by the body, the row and the bar); the open box's unsent words kept on this computer (`note`, `journalTo`: `DraftBody` kind `deck`, the shape's words as the box opened on them and the box's model with its runs and looks) and offered as the deck opens: Restore sends one `runs` edit as a commit does, refused by the host if the shape moved on; over a shape whose words changed, Copy Words and Discard, nothing sent; no box opens until he answers (work-files.md "Drafts survive a crash") |
| `edit/TypingBox.tsx`, `edit/DeckRow.tsx`, `edit/History.tsx` | The box over a shape, the deck's format row (its glyphs are in `work/icons.tsx`), History in the bar |
| `edit/drag.ts`, `edit/Manipulate.tsx` | A shape moved, resized, turned and nudged (the maths pure, in EMU), and the stage's layer for it: the carried picture, the guides, the label |
| `edit/add.ts`, `edit/Insert.tsx` | What Insert adds and where it lands (pure: boxes, the layouts a slide can take, what an edit made), and Insert's rows with the file choosers |
| `edit/LayoutSelect.tsx`, `edit/ThemeMenu.tsx`, `edit/FormatSheet.tsx`, `edit/sheetParts.tsx` | The layout select and its pictures, Theme, the Format sheet and the parts its tabs share |
| `edit/Animate.tsx`, `edit/animation.ts` | The sheet's Animate tab, and its rules (pure) |
| `edit/slides.ts`, `edit/SectionName.tsx` | A slide's menu and what each row writes, a slide's place moved; a section's name |
| `show/` | The show, a chunk of its own loaded when the pointer first reaches Present: `state.ts` (the state and its keys), `timer.ts`, `Show.tsx` (a show running), `places.ts` (the documents it is drawn in), `Audience.tsx` (the slideshow), `Presenter.tsx` (the presenter's view), `pictures.tsx` (a slide painted at a window's size) |
| `testkit.ts`, `stage.testkit.tsx`, `*.dom.test.tsx`, `SlidesCanvas.preview.tsx` | A host that keeps one view and answers his edits (every kind of them), the pane with a deck in it for the DOM tests, the tests, the preview |

How it works:

- **A slide is a page of the render.** The host renders the deck to a PDF
  with LibreOffice; the canvas draws its pages with the PDF kind's engine
  (`../pdf/engine.ts`), read by range through `work.slides.read`, so there
  are no thumbnails to make on the host. The deck as it is and the
  proposed deck are two renders; each `DeckSlide` says which one holds its
  picture and on which page.
- **An edit reads the slide it changed** (perf M7, `filePictures.ts`). The
  file's slides are pictured slide by slide: the first view reads the
  whole file render; a later one keeps each slide whose `pic.rev` is the
  same and reads each changed slide's own one-page PDF with
  `work.slides.slide` (`DeckHost.slide`), so a save of his typing reads one
  slide. The whole render is read again for a slide with no `pic`, more
  than `SLIDE_READS_MOST` (4) changed, or a host with no `slide`. A new set
  replaces the one shown once all of it is open; a doc goes once no slide
  shows it. The pictures of the `KEPT_DECKS` (3) decks left last are kept
  for their tab shown again and go with their item. The proposed render is
  read whole (`useRender`).
- **The strip** is 140px on `sidebar`: each slide a 96px picture in a 3px
  frame at 6px radius that carries the tint (`--add-bg` for a slide a
  change rewords, adds or lands; `--del-bg` for the place a slide leaves,
  its picture at 45%), the current slide's frame ringed in a 2px `accent` outline with its number semibold
  `foreground` (`SLIDE_PICKED`, `NUMBER_PICKED` in slides/picked.ts, the Sorter's and the presenter's strip's
  too; no fill under it), its number 12px tabular to its left, and a
  section's name over the slide that starts it. A thumbnail paints only
  near the view and after the stage, and lets pdf.js free its page when it
  leaves. Under 400px of canvas the
  strip becomes a row under the stage.
- **The stage** fills the pane with a 16px inset at Fit (`stageWidth`: the
  room, short enough that the notes start on screen; it was held to 760px,
  mostly empty stage on his 3200pt display), or is the slide at 50, 75, 100,
  150 or 200% of its own size (`ZOOMS`; 100% is 96 CSS pixels an inch, as
  PowerPoint's) from Zoom in the bar, kept per item while the window lives
  (`DeckState.zoom`); a zoomed slide wider than the pane scrolls from its
  left edge. ⌘+ and ⌘− stay the window's own zoom. The loading skeleton's
  slide takes Fit's size by container units, so nothing moves when the deck
  lands. The changed shapes' boxes are tinted on the
  picture, in the theme the picture is in: `--add-bg-dark-pic` on a dark
  slide, `--add-bg-paper` on a light one, read from the drawn pixels
  (`toneOf`). A press on a shape with words selects it and feeds Ask
  ("“6,200 stream viewers”, slide 3").
- **Picking a shape** (`geometry.ts`). A press on the stage picks the top
  shape under the pointer: `hit` tests the point against each shape's
  `quad` from the front back, so a turned shape is picked where it is
  drawn, and a shape with no area takes no press. The selection is drawn over the picture along
  the quad with eight 8px handles and a turn handle 22px above the top edge
  (`Selection`, an SVG that takes no pointer), the handles only where his
  hand can move the shape ("Moving a shape" below). Each pickable shape is
  also a button, named for a screen reader by
  what it is on its slide and its words ("Title: Who comes"; the host's
  `DeckShape.label`, never PowerPoint's name for it), in a group named
  "Shapes on this slide". Tab walks the slide from the back to the front,
  focus picks, the arrows nudge the picked shape (they no longer walk),
  Escape lets go, and a
  press by pointer takes the keyboard to the shape it picked. A press on the bare slide lets go
  too. A picked shape with words still feeds Ask.
- **Which kinds can be picked** (`PICKABLE`): text, a plain shape, a
  picture, a table, a chart and a video or audio clip. A connector and a
  frame cannot: a connector's drawn line is not where its box says, and a
  frame has nothing a hand can change here.
- **What changed**, under the stage: each edit's place (a shape, a cell,
  the notes) at 12px muted, then the words before, struck, on `--del-bg`
  and the words after on `--add-bg`. Then Notes, 14/22 under a 12px medium
  muted "Notes": a field he types in where his hand can change the slide
  ("Notes he types" below), else words, and no Notes block for a slide with
  none.
- **The stepper** counts one change a slide (`SlideChange`), in the view's
  order; stepping moves the stage to the slide where the change lands, or
  to the place a removed slide leaves. Accept and Reject call
  `work.slides.review` with that change. A move shows twice: tinted where
  it lands and where it leaves.
- **The mode, the written line and the state line** come from the view:
  "Agent writes" shows the last direct write with Undo; a host with no
  LibreOffice in reach says "Can't draw the slides" once (its reason, the way
  out, wrapped whole on a line of its own under the words) and the strip and
  stage show each slide's title on a blank. While a drawn slide's page
  comes, the stage is its paper with a slide's bones, a title and a
  subtitle centred, drawn by Skullet from sample words on the `paper` ground
  (`PaperBones`, pdf/PaperBones.tsx), in the box the
  picture fills; a thumbnail keeps its title.
- **PowerPoint.** For a deck that lives in PowerPoint (`hosted`), the tab
  row has the TempCode and PowerPoint switch, where the sheet's Excel
  switch goes, wherever desktop PowerPoint is installed on the computer the
  file is on (`work.office.status` asked of that host, `powerpoint.tsx`
  `usePowerPointOn`); where it is not, the switch is absent, never greyed.
  The PowerPoint side opens the deck there (`work.office.switch`), and the
  canvas says "In PowerPoint", centred, over "On" and the computer as the
  rail names it in a line (`hostName` of `hostOf`; none where the window
  has no way to it) (a spinner and "Opening in PowerPoint…"
  while the switch runs; "Couldn't open it in PowerPoint" with the
  office pillar's words and Retry when it fails, no Retry when PowerPoint
  is not installed there, `cureless`); the bar says how many
  suggestions wait in TempCode, with Review to go back to them.

### Shapes and slides by hand

The window's side of SLD5 (the look is docs/DESIGN.md "The slide editor").
Every act is one or a few `work.slides.edit` ops (the host's "Shapes, slides
and the deck" above), sent through `HandSession.edit`, which says a refusal
once as a toast; `saving` and `saved` on the save line follow it.

- **Moving a shape** (`edit/drag.ts`, pure, in EMU; `edit/Manipulate.tsx`).
  A shape moves where it has `own` (its box before any turn), on a slide no
  suggestion changes, while no typing box is open. The drawn corners are
  the host's own sum (`about` in deckScript.ts): the box flipped, then
  turned clockwise about its centre (`cornersOf`, `quadOf`). A move adds the
  pointer's way in EMU; a resize reads the pointer in the box's own axes
  (`axesOf`) and keeps the far side's drawn place, with the handle's offset
  from the press kept so it stays under the pointer (`resizeTo`); a turn
  adds the angle the pointer went round the centre (`turnTo`). The snap
  (`moveTo`) pulls the drawn box's left, centre or right (and top, middle or
  bottom) onto the nearest of the slide's edges and centre and the other
  shapes' (`linesOf`) within 6 screen pixels, and the guides are the lines
  it then lies on within half a pixel. On release `geometryOp` sends only
  what changed. The carried picture (`carryOf`) is the stage's canvas cut
  along the shape's corners into its own unturned box (a `drawImage` through
  the inverse of the shape's affine), laid where the shape goes by one CSS
  matrix; with no canvas (a test, the preview) it is a clipped copy of what
  is painted. It stays until `HandSession.painted` sees the slide drawn at
  another revision (`Landing`, as the typing box waits), or goes at once
  when the edit fails. Nudges gather for 400ms into one edit. A delete lays
  the slide's colour from just outside the shape's edges (`groundAt` with a
  negative inset) over its place until the new picture lands. The layer's
  cursor answers what a press there would do (`ManipulateHandle.cursor`,
  the same aim as `down`): `move`, a handle's way (`resizeCursor`: the
  handle's own direction laid on the shape's drawn axes, to the nearest
  eighth of a turn, so it turns and mirrors with the shape), `grab` on the
  turn handle and `grabbing` while a turn is live. It is set on the element
  on each pointer move, never through React.
- **The row** (`edit/DeckRow.tsx`) adds the layout select (`LayoutSelect`:
  `layoutsFor` offers the slide's own layout and each whose placeholders
  hold every one of its layout's by `idx` and `kind`, the host's own test,
  with the layout's placeholders standing for the slide's; its pictures are
  `DeckView.layoutsPic`, read with `work.slides.read {which: 'layouts'}` the
  first time the popover opens, else the names alone), shape fill (`fill`,
  a theme swatch as `{slot, tint}`), Arrange (`order`), Format (the sheet,
  kept in the deck's store as `sheet`), Insert, Theme (`themeEdit` of
  `DECK_THEMES`; a deck that wears none of them has its own first, from
  `officeTheme` under `DeckView.theme.name`, the theme's name the deck tool
  reads from the file) and the view switch (`look`: `slide` or `sorter`).
- **Insert** (`edit/Insert.tsx`, boxes in `edit/add.ts`): a text box with the
  word "Text" (the outline lists an empty box as no text shape, so it could
  take no words), a preset, a table, a picture or a video. No chart: nothing
  here changes a chart's data yet, and one with PowerPoint's sample data was
  a chart he could not make his (decision 7; an agent still inserts one with
  its own data). The new shape is the one in the answered view whose
  id was not there (`madeShape`); it is picked, and a text box opens its
  typing box with the word selected, a table on its first cell. A file is read for its size in the
  window (`createImageBitmap`, a video's metadata), sent in 4 MB pieces
  (`DeckHost.attach`, `ATTACH_PIECE`: 5,592,408 characters of base64 under
  the method's 5.6 million) and named by its token; meanwhile `adding` draws
  its place, and for a file of more than one piece what the host holds of
  it (`attach`'s `sent`, `progressWords`). New slide adds after the slide on the stage in its layout (the
  next layout with a body after a title slide: `layoutAfter`) and goes to it.
- **The Format sheet** (`edit/FormatSheet.tsx`): `geometry` from the X, Y,
  W, H and Rotation fields (in his units, `parseLength` reading "2.5",
  "3 cm" or "1 in"), `line` for the outline (PowerPoint's own dashes read
  as solid, dash or dot: `dashOf`), `grid` for a table's rows and columns
  (their count from the outline's cells; the one named is filled on the
  stage while under his pointer or focus, `bandOf` and `HandSession.mark`). Shadow and crop are not offered:
  the host has no edit for them. Its two tabs are kept in the deck's store
  (`DeckState.sheetTab`), so the sheet opens on the tab he left.
- **The Animate tab** (`edit/Animate.tsx`, the rules pure in
  `edit/animation.ts`; the look is docs/DESIGN.md "The slide editor"). About
  the slide on the stage, so it works with nothing picked. Every change is
  one edit through `HandSession.edit`, and Undo and Redo walk it as any
  other. **Transition**: None, Fade or Push, a push's side in PowerPoint's
  words (`PUSH_SIDES`: From bottom is `u`, From left `r`, From right `l`,
  From top `d`, as the show draws them), On click and After N seconds;
  each change sends the whole `transition` (`transitionOp`: kind, `dir` for
  a push, `click`, `after` in seconds or null). A kind the app does not play
  (`wipe`, `morph`) shows by its own name with "Plays in PowerPoint; a cut
  here", its On click and After held; only a press on None, Fade or Push
  replaces it, its timing kept. **Builds** (`buildsHold`): where the
  outline gives `order` (or the slide has no builds), the shapes that come
  in on a press, in order, each by the label the stage reads to a screen
  reader (`shapeLabel`, geometry.ts), one that fades in saying "Fade"; drag
  (`useSortable`), ⌥↑ and ⌥↓ on a focused row, Delete or its remove button
  (a row under the pointer or focused outlines its shape on the stage:
  `HandSession.mark`, drawn by `MarkOn`, the pick left as it was),
  and "Appear on click" to add a shape of the slide in no group
  (`addable`), which comes by Appear; each change sends one `builds` with
  the whole new order and, in `fade`, the shapes still in it that fade
  (`buildsOp`), so each keeps its Fade as PowerPoint timed it; shown at once
  until the deck comes back. The tab has no switch between Appear and Fade.
  Anything else reads "Edit in PowerPoint" with why in a few words (a
  trigger, a motion path, paragraphs one at a time, a shape leaving, more
  than one shape a press, a video or sound on the slide, any other effect:
  a fly-in, a wipe).
  Remove animations… asks first (`ConfirmDialog`) and sends `builds` with
  `replace: true`; it is not offered on a slide with a video or a sound,
  whose own timing would go with it. On a slide a suggestion changes the
  tab shows the proposed values, read only, under the hand's refusal
  ("Accept or reject the suggestion on this slide first"), and what the
  change's words name (`Transition`, `Builds`) in the added tint. The
  stepper says builds put in another order, or brought in by another
  effect, by what comes in, in turn ("Title, Picture (Fade)" then "Picture
  (Fade), Title": `editsOf`, view.ts). An agent reads the order and who
  fades in `slides_read` ("3 presses (order 2, 5, 4; fade 5)") and names
  them again in `fade`, or its edit turns them into Appear.
- **Slides** (`edit/slides.ts`, `Strip.tsx`, `Sorter.tsx`): a slide's menu
  writes `add`, `duplicate`, `hide`, `layout`, `section` (its place counted
  from the slides that start one, `sectionIndex`) and `remove`; a drag
  writes one `move` after the slide before it in the new order (`moveOp`),
  and the strip keeps the new order until the deck comes back (`useDropped`;
  a refusal puts it back). All of it only while no suggestion waits
  (`slidesOpen`): the strip shows the proposed order then, which is not the
  file's, and a right-click or Delete on a slide says why in one toast
  (`sayWaits`, `SUGGESTIONS_WAIT`). The Format sheet, with a shape picked on
  a slide a suggestion changes, says the hand's refusal (`SUGGESTED`) where
  it would say "Pick a shape on the slide".
- **A render on screen is drawn with its own pages.** A new view can name
  pages a render not yet opened has (a slide moved, added or taken out);
  the body keeps each render's pages by slide as its view had them
  (`remember`, the newest eight) and `pictureOf` paints the render on
  screen from those, a slide it does not hold as its title on a blank, until
  the new render has opened.
- **An agent's shape edits** read on the stage as the host says them: its
  boxes (`changed`) tint a moved or added shape where it now lies, and the
  stepper's words come from `editsOf` ("Moved or resized", "Added",
  "Removed", "fill #FF0000"). A removed shape's place is tinted as removed,
  at the box it lay in before (`removed`).

### Typing on a slide

His own hand on the deck (SLD4; the look is docs/DESIGN.md "The slide
editor"). It is offered where the view carries `hand`: a .pptx on this
host that he can write. The host writes each of his edits into the file at
once (`work.slides.edit`), whole or not at all.

- **The box.** A second press on a picked text shape (a shape the outline
  lists with `paragraphs`), a double-click on any text shape, Return or F2
  on it, opens the typing box over it; on an empty placeholder with a
  `prompt` one press does. The prompt is drawn where its words will go, in
  the look they will take (`Prompt`, edit/TypingBox.tsx), only where he can
  type, and goes while a box is open on it. The box is the shape's own
  size, so words that overflow lie about its anchor as the new picture
  draws them and nothing jumps on commit; only a shape that grows to its
  words (`fit: 'grow'`) grows with them; one that shrinks its words to fit
  (`fit: 'shrink'`) draws them smaller as he types past its bottom
  (`shrinkToFit` in edit/dom.ts: the largest scale at most 1 at which the box
  does not overflow, CSS `zoom` on the words so they wrap as the smaller
  words will, `SHRINK_FLOOR` a quarter); the host's own shrink, already in
  the sizes the view sends, is where it starts.
  On a table (`typesIn`) the box opens on one cell (`BoxState.cell`): the
  cell under the press (`cellAt`, from the view's `grid`, the file's column
  widths and row heights in EMU, which the deck tool reads), else the first
  (Return, F2, and Insert → Table). `cellShape` makes the cell a text shape
  of its own on its corners, a line of `cells` a paragraph, with
  PowerPoint's cell margins and no look of its own, so the box draws its
  words in the ink that reads on the cell's ground (`inkOn`) and the commit
  sends no look: the file keeps the table style's. Every send is the same
  `runs` edit with `row` and `col`, its `was` the cell's lines as the box
  opened on them: the host reads that cell from the outline's `cells` in its
  write turn and refuses with `CHANGED_WHILE` when a co-author's save changed
  it since (the outline keeps a cell's words, not its runs),
  and the crash journal keeps the cell with the words. The box holds the outline's runs as the model (`modelOf`: each run with the
  `[paragraph, run]` it came from and the look it is drawn in), drawn into a
  contenteditable one span a run (`edit/dom.ts`), in the faces the slide's
  picture is drawn with: `TypingBox` registers the free twin of each font its
  words name (`ensureFonts`, work/formats/fonts.ts), so a title keeps its face
  and width when typing ends (the M11 walk's N4). He types into it as into
  any text; the browser's own words are read back after each keystroke
  (`readModel`), each piece into the run whose span holds it. A look, a
  Return, a line break, a paste and his undo go through the model and the
  box is drawn again (`act`), so the browser never makes its own `<b>` or
  history: `beforeinput` takes its bold, its paragraph and its undo.
- **A look on a range** splits the runs at its ends and sets the look on
  those between (`applyLook`); a caret in a word takes the word, as
  PowerPoint does, and a caret elsewhere keeps the look for the next words
  typed (`pending`, a run of their own).
- **The commit** is one `runs` edit (`runsOp`): every paragraph with the
  paragraph it came from (a paragraph made by Return keeps the one it was
  split from, so its level and list), every run with the run it came from
  and only what he set on it; words in a paragraph that had none carry the
  run the paragraph's cut continued, else nothing (the host gives them the
  paragraph's first look). Nothing is sent when the op equals the shape's
  own (`unchanged`). A press anywhere but the box, the row and the row's
  layers commits, as do Escape and ⌘↩ (Escape keeps his words, as
  PowerPoint and Keynote do), Tab out of it, the tab closing (the body's
  unmount, which the close awaits) and a show started from it.
- **His words are kept while he types** (`keep`): a pause of 2 s
  (`TYPING_SAVE_MS`) sends the box's words as the same `runs` edit with
  the box left open and his caret in it; the words written become what the
  box opened on, so a commit with nothing typed since sends nothing. An undo or a
  redo in the box is a change too, sent after the same pause. While words
  in the box are not in the file the deck's saved line says saving, never
  saved. Words over a shape that changed are not kept: the commit calls
  them a conflict, as before.
- **A keep moves the box onto what it wrote** (`renumber`, edit/model.ts).
  The host writes paragraph i of the edit as the shape's paragraph i, and
  a run as one of the file's runs a piece between line breaks, each break
  one (`op_runs`). Once a keep lands, every `from` the box, its undo and
  its redo hold is moved onto those: a run by the run it came from and what
  he set on it (two runs alike in both are written alike); a paragraph
  likewise. One whose run or paragraph of the file was written with
  another look on top (his box's Undo took back a look the keep wrote)
  still names it, so it keeps all its own held (a link, a raised letter, a
  custom mark, margins), and sets over it only what differs from what the
  keep wrote there (`lookOver`, `paraOver`: bold off, the alignment back).
  One whose source was not written at all (words taken out, then brought
  back) names nothing: it sets its whole look as drawn, a paragraph its
  level, alignment and list. So a Return and more typing keeps "Budget" its
  level and bullet, words typed into the plain half of a run made half bold
  stay plain, a bold word deleted, kept, then undone comes back bold, and a
  linked word made bold then undone stays linked. Reload after a conflict
  (`rebase`) follows each run and paragraph to the same one in the new
  words (its words and look; a paragraph by a run of it still there),
  never to what now stands at its old place, and sets the look of what has
  none; the box's Undo and Redo move with it. Not kept: a run the keep took
  out whole, then brought back by the box's Undo, sets its look as drawn,
  but what the outline does not carry (a link, a raised letter) is gone
  with the run it lay in.
- **One send of the box at a time.** A keep waits for one on its way; a
  commit stops the box (`saving`) and waits for the keep on its way, then
  sends over what it wrote, so a commit, or a close, never sends `from`s of
  the file before that keep.
- **Until the picture lands** the box stays (`landing`), drawn and taking
  no pointer, and goes once the stage paints the slide from a render other
  than the one it was opened over (`painted`), or at once where there is no
  picture to wait for, or when the paint fails. `useRender` keeps the old
  render open (and every picture painted from it) until the new one has
  opened, and pdf.js replaces a picture only once the new one is whole, so
  neither the stage nor the strip blanks between two revisions. The box is
  filled with the colour most samples just inside the shape's edges share
  (`groundOf`, read from the stage's canvas); on a picture or a gradient
  ground that is one flat colour while he types, which hides the old words
  and flattens the ground under the box until the new picture lands.
- **A refused edit** puts the box back to typing with his words and says
  why on the pane's state line ("Couldn't save your words", the host's
  sentence, Retry). **A conflict**: the shape's words in the view are no
  longer the ones the box opened on (another program, an agent's direct
  write, an accept from another seat), or the host says the file moved
  while it was written. Nothing is sent; the box keeps his words; the state
  line says "The deck changed while you typed" with Reload, which reads the
  deck again and keeps his words over the shape as it is now, each `from`
  the new words still have kept (`rebase`), so the next commit sends them
  over what is there. In a Files tab each is said once, in the save line
  under the file's name (the pane draws no state line marked `saving` where
  `saveLine` is set, CanvasPane.tsx): a refusal reads "Not saved." and the
  host's sentence with Retry, at once and never Saving… while his words wait
  in the box (`HandSession.saved`); a conflict reads its words with Reload,
  a shape gone with Copy words. Beside a thread, which has no save line, the
  state line says them.
- **A slide an agent's suggestion changes** takes no box and no look from
  the row: its picture and shapes are the proposed deck's, and a hand edit
  built on them would write the suggestion's words as his. The press says
  "Accept or reject the suggestion on this slide first".
- **The floating bar.** Picking a shape feeds Ask (`shell.selection`) with
  a rect under the slide's bottom-left corner (`askAnchor`: 42px under the
  picture's bottom edge), not the shape's own: the frame lays its bar above
  the rect (canvas/SelectionBar.tsx, `side="top"`, 6px off, 28 to 32px
  tall), so it falls under the picture and never takes a press meant for
  the next shape. Measured in a browser on the preview: 8px under the
  slide on a 290px stage beside a thread and on a 544px one. It is taken
  back while the box is open and fed again, with the new words, when the
  box goes.
- **The row** (`edit/DeckRow.tsx`) acts on the box's selection while the
  box is open (sent with its commit), else on the picked text shape whole:
  one `format` edit with what he set, at once, the look shown over the
  shape until the deck comes back with it (`shapeLook`). Undo and Redo are
  the box's own while it is open, else `work.slides.step`, live by
  `view.hand`. A colour goes as the hex it resolves to in the deck's theme
  (the edit holds no theme colour yet); Automatic is the theme's `dk1` on a
  light slide and `lt1` on a dark one. Present is the row's way out and
  leaves the bar. The body's root is marked `data-editor-keys="slides"`
  (`read` without `hand`), so ⌘B and ⌘K are the editor's there; the row's
  keys come from work-kit's table (`formatKeyOf`, kind `slides`).
- **History** (`edit/History.tsx`) lists `work.slides.versions` on each
  opening; a row opens the copy to look at (`VersionLook`): the window opens
  its picture by range through `work.slides.version` (`DeckHost.version`,
  every read after the first held to the first's `rev`) and draws its pages
  with the PDF engine; Restore there puts it back with `work.slides.restore`.
- **What saved means** (`shell.saved`, FILES-SEAM.md "Save state"):
  `saving` once an edit has been on its way 600 ms or the box's words have
  waited past their pause (canvas/calm.ts), `saved` with the time of the
  last one after, `conflict` with Reload as above; nothing without
  `hand`. The frame draws it nowhere beside a thread.
- **Fonts.** A run is set in `fontStack(name)` (work-kit/fonts): the font
  itself, then its free twin. The box does not call `ensureFonts`
  (work/formats/fonts.ts) yet, so it draws with the machine's fonts where
  the twin is not loaded.

What it does not know yet, from the outline: a paragraph's indents and
spacing (the box hangs a list's mark a quarter inch in and sets lines at
1.2).

Where it differs from the prototype: the prototype draws its slides in
HTML, so it tints the changed words in place and strikes the removed ones.
A real slide is a picture, so the changed shapes are tinted on it and the
words before and after are listed under the stage. The grid and the
outline (the prototype's other variations) and someone else's presence in
the deck (it needs real co-authoring) are not built.

Proven in a real browser: a 12-slide deck written by `writeNewDeck` and
drawn to PDF by LibreOffice 26.8.3 paints in the strip and on the stage
through the real pdf.js (`src/renderer/src/work/pdf/proof/run.ts` with
`M33_DECK_PDF`). The DOM tests (`SlidesCanvas.dom.test.tsx`) drive a
12-slide strip, a revision of five changes stepped and accepted from the
bar with a move tinted where it lands and where it leaves, a shape asked
about, the push, the PowerPoint switch, a deck with no picture and the
written line.


### Notes he types

Where his hand can change the slide (the view carries `hand`, no suggestion
changes the slide), its speaker notes under the stage are a field
(`edit/NotesField.tsx`), shown empty too, with "Add notes" in it. His words
are kept as the box's are (`HandSession.typeNotes`, `keepNotes`): one
`notes` edit after a 2 s pause (`TYPING_SAVE_MS`), or at once when he
leaves the field, presses Escape (which gives the keyboard back to the
slide), the stage leaves the slide or the tab closes (`flush` waits for
them). Each edit names the notes it was written over (`was`: what the host
last took from the field while that send is on its way, refused or still the
deck's notes, else what the field began from, so his words typed again over
another save that came into the field since go over that save, `notesBase`); the host
refuses one whose slide's notes changed since (`handEdit`, the box's
`CHANGED_WHILE`): the save line names the slide, "Notes on slide 3 changed
while you typed", with Replace and Reload for that slide's notes alone
(`notesConflict`; another slide's in conflict stay in its field and draft and
are named next), and nothing of his notes is sent
until he presses one: another key keeps them his and sends nothing, and a
close is refused (`CloseRefused`), as M1 did for files. Replace writes them
over the notes as they are now (`retryNotes`), the other save kept in the
deck's versions; Reload drops them and the field takes the deck's notes
(`reloadNotes`, `notesReload`). Any other refusal is said as "Not saved." and
why, with Retry (`notesFailure`), and Retry, his next keep or the close
writes them over the notes as they are now. His words stay in the field
(`notesPending`), and the field drawn again on the slide starts from them
(`pendingNotes`), never from the deck's older notes. Inside
the 2 s pause his notes are an edit waiting (`notesEditedAt`, canvas/calm.ts),
not a send, so the line keeps its Saved; it says saving once a send has been
out 600 ms, as the box's does. From his first key they
are also kept on this computer (`DraftBody` kind `notes`, docs/agents/work-files.md
"Drafts survive a crash"), so a crash in the pause offers them, with
Restore, the next time the deck opens; two slides' drafts are offered one
after the other, each naming its place ("Notes on slide 5 from 2:30 PM were
not saved"), and his new words, in this session's own slot, never go
over a draft he has not answered. The offer shown is read again each time the
deck's view changes (`recheckOffer`): once newer notes of that slide save, from
this window or another, or the shape's words move on, Restore turns to Copy
Words, never back. A box's words keep a slot of their own the
same way, and no box opens until the first look for kept drafts answers. Notes as long as the outline carries
(20,000 characters, the deck tool's `TEXT_CAP`, `NOTES_SHOWN_MAX`) may be cut,
so they are words he cannot type in, with one muted "Too long to edit here"
(`notesCut`), and the deck tool refuses a `notes` edit over notes longer than
that, so a key never saves them cut; each draft is let go only by its own
send's answer, so an earlier send landing never drops the words of a later
one still waiting or on its way. Each slide's notes are their own: the send
on its way, the refusal and the draft on this computer are kept by slide
(`notesSending`, `notesRefused`, `notesJournals`, one journal twin a slide),
so his key in one slide's notes clears only that slide's refusal, and Retry
or a close sends every slide's refused notes (Replace one slide's). The line names a conflict
first, else the last refusal still standing (`refusedLine`). A slide an agent's
suggestion changes, and a deck he cannot edit, draw the notes as words (a
change to them as the struck and added words), and none when there are none.
A line break inside a notes paragraph (Shift+Return in PowerPoint, `a:br`,
which the deck tool reads as `\v`) draws as a line break in the field, the
read-only notes and the presenter's view (`notesShown`, slides/notesText.ts),
never as a box; the field writes it back as one where it was, and a line he
starts with Return is a paragraph (`notesTyped`). A break is one letter shown
as one, so the field's text matches the notes letter for letter: what lies
before and after his edit is kept as it was, and only the part he changed is
read again, each old end in it matched at most once by its lines, never two
breaks in one paragraph. The field's caret says where the edit ends, so Return
just before a break makes the paragraph before it (`first\n\vsecond`) and just
after it after it (`first\v\nsecond`), though both show alike.

### Copy and paste

His hand's Duplicate, Copy and Paste of a shape (`edit/clipboard.ts`), each
one `copy` edit, picked once it lands, as an added shape is:

- **⌘D** (Ctrl+D off the Mac) on the picked shape lays a copy 12 points
  (`COPY_STEP`) down and right. A second ⌘D on that copy after he moved it
  lays the next as far again from it, as PowerPoint's does. A shape with
  no box of its own goes without one: the host places it, or says why not.
  View → Split Right gives ⌘D up while the caret is in a deck he edits by
  hand (`editorHeld` names `split_right`, `EDITOR_KEY_IDS`).
- **⌘C** is the window's own copy event: with the keyboard in the deck and
  not in a field, the picked shape is held for this window (where it came
  from, its box) and its words go on the clipboard as text, beside a mark
  of the clipboard's own type (`SHAPE_TYPE`), on a deck he can only read
  too. A copy anywhere else since takes the mark away.
- **⌘V** is the paste event, on a deck he edits, while the clipboard's mark
  is the held shape's: it lies on the slide on the stage, over its first
  (a step on) where it came from that slide and in its own place on
  another, a step further on each paste after. Within the deck the edit
  names the shape as it is now. From another deck in this window (another
  item, another host), its slide is cut out on its own host
  (`work.slides.clip`, read by range, one `rev`), brought here as a file
  (`work.slides.attach`, "Pasted shape.pptx") while its place is outlined
  with "Adding", then the `copy` names it by its token.
- A field keeps its keys and its clipboard (the notes, the typing box,
  find); a slide a suggestion changes says the stage's refusal once.

Not proven in real PowerPoint yet: `op_copy` reads back in python-pptx and
LibreOffice on the box, and its pack takes it back byte for byte; the VM
proof ("Proven against real PowerPoint") waits for the next run there.

### A picture pasted or dropped

A picture on the clipboard (a screenshot, an image copied in a browser),
pasted with ⌘V while the keyboard is in a deck he edits and not in a field,
and a picture or a video from the desktop dropped on the slide, go in as
Insert → Picture… and Video… put them (`bringMedia`, edit/Insert.tsx): read
in the window for their proportions, fitted to three fifths of the slide,
brought to the host in pieces while their place is outlined with "Adding"
(counting what the host holds of a file of more than one piece), one
`insert`, then picked. A paste lies in the slide's middle; a drop lies
centred where he let it go, kept on the slide (`centredAt`). The shape this
window copied wins over a picture on the clipboard. Only the types a deck
holds are taken (`mediaOf`, the chooser's own lists): any other file
dropped on the stage keeps its old meaning (the pane opens it, canvas/
fileDrop.tsx), and a slide a suggestion changes, or a deck he cannot edit,
takes nothing.

### New slide

⌘M (Ctrl+M off the Mac), with the keyboard in a deck he edits and not in a
field, is Insert → New slide (`newSlideAfter`, edit/slides.ts, which both
call): one `add` after the slide on the stage, in that slide's layout, or,
after a title slide, the next layout of its master that holds a body, as
PowerPoint gives; the new slide goes on the stage. While a suggestion waits
it says "Accept or reject the suggestions first" once, as the strip does.
The page's key resolver leaves ⌘M to the deck; the menu has no row with it.

### Find

Edit → Find… and ⌘F in a deck (`DeckFind.tsx`, the matching in `find.ts`,
pure). `DeckPreviewLayer` answers the `find` work command (`useWorkCommands`
on the root that answers Export… and Print…, so `data-editor-answers` lists
all three and the menu's Find… gives up ⌘F while the caret is in the deck,
docs/agents/work-editors.md "Who hears a key"), on a deck he can only read
too, never while PowerPoint shows it. The bar's state is the deck store's
`find` (open, his words, Match case and Whole word, the match in hand, and a
count of asks so ⌘F again chooses the field's words); closed, it keeps his
last words for the next ⌘F.

It reads the outline the view holds and asks the host nothing: each slide in
the strip's order (a slide a suggestion takes out left out), its shapes in
the outline's order (back to front, as PowerPoint's Find walks them), a
table cell by cell, then the slide's notes. Whole word is a match with no
letter, digit or `_` on either side. Past 1,000 matches the count says
"1,000+". As he types the match in hand is the first on the slide on the
stage or after it; each match in hand puts its slide on the stage (the slide
view, from the Sorter too) and outlines its shape (`MarkOn`, `found`), or,
in the notes, scrolls them into view. Escape and Close find close it: on a
shape the stage can pick, the shape is picked with the keyboard on it (so the
row, Delete and the arrows act on it at once); on notes, their field takes
the focus with the match chosen; else the slide. There is no Replace: his
words change only by his hand in the box or the notes. A field's keys stay
its own, so F5 or ⌘↩ in the find field starts no show.

## The show

Built by SLD1 of the editors plan (`.temp-code/plans/editors/slides.md`;
the look and every key are docs/DESIGN.md "The show"). He presses Present on
a deck and gives a talk from it: the slideshow full screen or in a window,
a presenter's view with the notes, the next press and a timer, and every
key a clicker sends. While the deck is read, the presenter's notes are two
lines of sample words in Skullet's bones (Presenter.tsx `SAMPLE_SHOW_NOTES`),
never "None", which is said only of a slide with no notes.

- **What is shown.** The file as it is, read with `work.slides.show`: its
  slides in its own order and the file's render. An agent's suggestion that
  still waits is never presented. When the file changes under a show (an
  edit lands, a change is accepted) the deck's push names a new `rev`; the
  show reads the deck again and keeps its place by the slide's id (a slide
  gone takes the one in its place, or the next the room would reach when
  that one is hidden, else the one before), and the
  picture on screen stays until the new render has painted that slide
  (`SlidePicture`), so a save mid-talk never blanks the room's screen. A
  read that fails is asked again by itself (after 2 s, then twice as long
  each time, to 30 s): with no deck up yet both windows say why meanwhile;
  with one up it stays up and the presenter's view says "Reconnecting to
  the deck…". A read the file moved on from is read again at once.
- **One state.** `show/state.ts` is a pure reducer: the slide, the build
  (a slide takes one press a step after its first, `ShowSlide.steps`),
  blank, the end, the number being typed, the picker. Hidden slides are
  passed by Next and Previous; a jump by number or from the strip shows one;
  Previous onto a slide with steps lands on its last. `keyAct` maps the
  keys.
- **Builds and transitions** (`show/stage.tsx`, `pictures.tsx`). Each step
  that has its own picture is read from the host by its `rev`
  (`work.slides.build`) and opened as a one-page render while the show is on
  its slide or the next press reaches it (`useStepDocs`); one still being
  read, not made yet, or that could not be made (`missing`) or read
  (`failed` in `useStepDocs`) holds the picture shown (nothing but the
  matte at a show's first step), and a failed one puts one line in the
  presenter's view, "This build could not
  be drawn here. The room keeps the picture before it.". His next press goes on
  as ever, so the last step, which hides nothing, shows the slide whole.
  When the show ends, a picture still opening is let go as it lands and no
  more of it is read; a clip on its way stops asking for chunks and makes
  no object URL.
  `motionBetween` decides how a picture comes in: a step of the same slide
  fades, either way; a press on to the next slide plays that slide's
  transition when it is a fade or a push (a push fades under reduced
  motion); anything else cuts. The motion is a Web Animation on the
  picture's layer (opacity, or transform for a push) on the window's own
  tokens, the one replaced kept whole under it until it ends; a press
  during it ends it at once. The values are in docs/DESIGN.md "Motion
  values".
- **Advance after.** `autoAfter` is the slide's time, counted again at each
  of its steps from when that step's picture is painted where the room sees
  it (the slideshow's, or the presenter's view when it runs alone, told by
  `SlidePicture`'s `onShown` with the picture it painted, so a picture of
  the same place drawn again after the file changed counts from its own
  paint; a held step holds the clock too; a picture whose paint failed is
  said by `onFailed`, "This slide could not be drawn here. The room keeps
  the picture before it.", and holds it too), and null on
  a black screen, with the picker open or at the end. A notice that more of
  the show is ready, come while the show was still reading that revision,
  is counted and read once more when the read is done. One timer in the show's root dispatches `{t: 'auto', at, step}`; the
  reducer moves on only if the show is still at that place, so both windows
  move together and a press meanwhile wins. A slide that does not advance on
  a press (`click: false`) still does here: a clicker must never be stuck.
- **Video and sound.** A slide's clips are read whole from the host by
  their `rev` (`work.slides.media`) into one object URL of the main
  window's, which both windows play (`useMediaUrls`; let go when the show
  ends). One state a clip (`playReducer`: playing, started, time, duration,
  a seek) moves both copies: the slideshow's copy is heard and reports its
  time, the presenter's plays muted in step (sent where the heard one is
  when they drift past 0.3 s). A video lies over its shape's box (its quad:
  centre, width, height and turn) once started, so until then the slide's
  own poster shows; a sound has no box. The transport (Play or Pause, Play
  from the start, the place as a bar and "0:12 / 1:04") is in the
  presenter's view only, one row a clip under the picture the room sees;
  with no presenter's view a press on the clip's box starts and stops it.
  A clip a step hides is not played over its place. Leaving the slide stops
  its clips.
- **Its windows are drawn by the main window**, as the pop-out is, not
  pages of their own: the page asks main for a show (`window.tcShow`, the
  preload's `show:begin`), main answers a frame name for each window, made
  for that one show (`tc-show-<id>`, so nothing else in the page can ask
  for a show's window by a name it knows), the page opens each under its
  name (`showWindowOptions` in `src/main/present.ts`, asked first by the
  open handler in `windows.ts`, lets it through once), mirrors its
  stylesheets and theme into it (`mirrorLook`) and fills it through a
  portal from a React root of its own. The names both sides share are in
  `src/shared/slidesShow.ts`, which has no zod. So the two
  windows cannot fall out of step, a show reaches the deck's host as the
  page does (no second sign-in), and it goes on whatever the main window
  shows meanwhile. The slideshow's document never takes the light theme's
  class. A child window has none of the main window's preload.
- **Main owns what a page cannot** (`createShows`): where each window goes
  (`planShow`), full screen (taken once the window is shown, never while it
  is hidden; on a Mac the window is laid over its display with no Space of
  its own, `setSimpleFullScreen`, since a Space of its own blanks the other
  displays where they share Spaces), the display kept awake for the show's life (a
  `prevent-display-sleep` power assertion of its own, let go at the end),
  the page kept drawing (below), and a display that leaves. Where a show
  goes:

  | He asks | One display | Two or more |
  |---|---|---|
  | Present, From the start, From this slide (`full`) | the slideshow, full screen | the slideshow full screen on the other display (or the one he picked), the presenter's view filling his own display's work area |
  | Presenter view (`presenter`) | the presenter's view alone, in a window: a rehearsal | as above |
  | In a window (`windowed`) | the slideshow at 640 by 360 and the presenter's view at 744 by 582 beside it, centred, shrunk together on a smaller screen | the same, on his own display |

  A display removed mid-show: main tells the page (`show:display-gone`),
  which closes the slideshow's window and keeps the presenter's view with a
  line saying so; main closes the window itself a second later if the page
  did not. The page going (a reload, its window closing, its process
  dying) ends its show in main.
- **The page must keep drawing behind its own slideshow.** The main
  window's page is the show: it paints every slide (pdf.js schedules its
  drawing on that window's animation frames) and keeps the timer. A
  full-screen slideshow over the main window makes that page hidden, and a
  hidden page gets no frames at all (the first live run showed a black
  slideshow for exactly this) and, after five minutes, one timer tick a
  minute. So for a show's life main turns the asking page's background
  throttling off (`keepLive`: `setBackgroundThrottling(false)`, which also
  keeps the page visible to itself) and puts it back at the end.
- **A show's document waits for its stylesheets** (`held` in `places.ts`):
  the mirrored `<link>` sheets load a moment after the window opens, and
  until they have (or 1.5 s pass) its body is unseen, so the room never
  sees a frame of bare, unstyled words.
- **In a browser** (`/ui`) there are no child windows: the surface is a
  frame over the page (`openFramePlace`), and the slideshow takes the
  page's own full screen, asked for in the press that started the show.
  Leaving full screen ends the show. In a window is not offered there, and
  Presenter view is the presenter's view filling the page.
- **A show ends** on Escape, End, a press past "End of show" (in the
  presenter's view the end in Next's place, and the Now box once ended, are
  presses: the one that ends the show, then the one that closes it), either window
  closed by hand, or a new show. Ending tells main at once and closes its
  windows; a new show asks for its windows only after the one before it has
  ended in main, and a second press while a show is starting is that same
  start.
- **Whose key it is.** Every key of the table moves the show from either
  window. Return and Space on a control he tabbed to press that control
  (End show, Pause, the target's menu); after a press made with the
  pointer the keyboard goes back to the view, so Space is the next slide
  and never a second press of the button he last used.
- **In PowerPoint.** The Present menu ends with "In PowerPoint" where
  desktop PowerPoint is on the computer the deck's file is on and that
  place is offered: the deck's host answers `work.office.present {source,
  check: true}` with `{can}` and opens nothing ([work-office.md](work-office.md)
  "Presenting in PowerPoint"). His press opens the deck there and runs
  PowerPoint's own slideshow from the first slide. Its second line, 12px
  muted, counts what our show plays otherwise or leaves out ("3 effects
  play only there"), from the file's slides in the view
  (`effectsChanged` in contract-work-slides.ts: each slide's
  `builds.changed`, and each transition but a fade, a push or a cut, the
  same sum as `ShowDeck.changed`); with none, no second line. A plain
  .pptx on his disk presents as much as a Microsoft file. The window finds
  the deck's computer by the id each host says of itself (`hostOf` in
  `powerpoint.tsx`: a file names its host by the host's own id, which the
  window knows as `local`), and offers nothing of PowerPoint, the switch
  included, where it has no link to that computer. Proven in the
  box's Windows VM (`.temp-code/plans/landed/SLD679-powerpoint-proof.md`:
  the show comes to the front, hears his keys and leaves his deck saved),
  and on his Mac (`landed/slides-mac-powerpoint-report.md`), and offered on
  his Mac alone (`PRESENT_PROVEN`): a show in the VM runs on a screen he is
  not at. The quits of the first Mac run were TempCode's own process guard
  ending a PowerPoint a proof's shell had started; the app's own start
  carries no thread's mark.
- A menu in a child window cannot use the app's popover or
  menu components, which mount in the main window's page: the slideshow's
  picker and the presenter's target menu are panels of their own.

### The clicker

Built by SLD9. A running show is stepped from any of his own devices
through the app's own wire; the show runs in one window, whose state
(`show/state.ts`) stays the one truth.

- **The window that runs a show** tells the deck's host its public state
  (`ShowLive`: the deck's name, a revision, the slide's number and the
  count, the step and the steps, what the next press shows with the next
  slide's title, the notes of the slide shown, the time talked with
  paused and target, blank, ended) whenever any of it but the running time
  changes. It does so with `work.slides.show.run`, a call the host holds
  until a press comes for it (or 20 s pass, or a newer call takes its
  place), so presses reach a window on any host and through any socket
  without a push to one socket (`show/remote.ts` `usePublish`, in
  `Show.tsx`). The host keeps the state in memory only (`clicker.ts`, no
  table) and pushes `work.slides.show {itemId, showId, live}` to every
  socket that could name the deck's file. It forgets a show when its
  window says it ended (`live: null`, sent as the show's root unmounts),
  when that window's socket goes while its call waits, after 45 s with no
  call, and when Work is turned off. The time is counted on from when the
  host heard it, so no device's clock is trusted.
- **A press** (`work.slides.show.press {showId, act, at?, rev}`, `act` one
  of next, prev, blank, goto with `at`, end, pause, resume) is handed to
  the window, which runs it through the same reducer as a key (`actOf`;
  pause and resume through the timer) and answers with its next call.
  Dropped, never applied to a slide he did not see: a press whose `rev` is
  not the state's (checked by the host, and again by the window, which may
  have moved on by a key in between), one no window takes within 5 s, one
  for a show that ended. The answer says `applied` or `dropped: 'ended' |
  'moved'` with the state as it is now. A press no window took in time
  answers `ended` with the running show's state; the web clicker says it
  in its failure line ("The show didn't take that press. Press again.",
  `pressDropped`) until the show moves on. One dropped as the show moved
  or ended says nothing: the state it answers with is told as the push
  would tell it (`withPressAnswers`), so a clicker that missed a push while
  its socket was down catches up with its next press; the live shows are
  read again when the wire comes back (`ShowRemote.onOpen`). One check for
  every word, a push, a press's answer and a list read whole alike: a show
  told ended never comes back, a word older than the newest heard changes
  nothing, a list read whole gives way to what was heard while it was read
  and only the newest read counts. A press the window took but did not
  answer in time is answered with the show as it still runs.
- **Who may.** His own window and his keys that could name the deck's
  file (`fenceItem`); a key whose caps lack `operate` is refused a press
  ("Only his own devices drive a show."), and the wire's own gate refuses it
  first; the web clicker says that refusal, as any failed press, in a line
  of its own ("This device can only watch the show.", `pressFailure`),
  never in a toast, which it would cover. A window whose key may not press
  (`linkMay`, docs/agents/work.md "The switch") draws no press at all: the
  deck's name, the time, the place and the notes, and that line in the
  presses' place (`Clicker` `mayPress`, `WATCH_ONLY`). A thread is refused all three ("A thread never drives a show: a
  show is his, from his own devices."). A guest link's page reaches only
  the work service's `/g/` routes, never this wire. A call relayed from
  another host of his (`by.peer`, carried by the relay's default:
  `SLIDES_RELAY` names none of these) drives as his own device.
- **On the phone** it is the app's own page (`/ui`): at most 640px wide,
  while a show of the deck runs elsewhere, the deck's item is the clicker
  (`show/Clicker.tsx`, drawn over the page: docs/DESIGN.md "The
  clicker") and goes back to the canvas when the show ends.
- **In the iPhone app** the clicker is native (ios Work/Clicker/, the iPhone
  plan's M3c): `work.slides.show.state` and `press` and the
  `work.slides.show` push are in the Swift subset (`ShowLivePhoneSchema`,
  `ShowPressAnswerPhoneSchema`, `WorkSlidesShowPushSchema`). `WorkHost.shows`
  holds the running shows by id, read at each open and kept by the push
  (newer `rev` wins, an ended show goes); `ShowLink` maps the wire onto the
  clicker's `ClickerWire` (`ClickerShow(live)`, `ClickerPress.act`: Previous
  is `prev`). The way in: a "Showing on <computer>" row at the Work list's
  foot while a show runs (one row a host, the newest show), and Clicker in a
  deck's More while a show of that item runs. A show is matched to a deck by
  its item id, so a deck the phone opened as another item (a Files tab beside
  the thread's) reaches its show from the Work list's row.

Tests: `clicker.test.ts` (a second device drives, a jump, a stale press
dropped before and after the window took it, a press no window takes, the
window's socket going and its silence, a thread and a read-only key
refused, a deck the key could not name, a relayed call, the time counted
on), `show/Clicker.dom.test.tsx` (the clicker at 390px in jsdom: the
prototype's parts, each press with its revision, builds, the end, the
timer; the item a clicker at phone width and the canvas again when the
show ends; the publishing window runs a fresh press, drops a stale one and
ends the show when it unmounts). There is no WebKit run for `/ui` in the
repo: the clicker was not run in WebKit.

Tests: `builds.test.ts` (the timing tree to steps on the build decks'
outlines, `fixtures/steps-kinds.json` and `steps-talk.json`, and on trees
made by hand: presses, with-previous and after-previous folded, exits,
paragraph builds, each kind shown whole), `steps.test.ts` (which step
pictures are made, from which copy, how, and where a show reads them; what
plays as it is), `media.test.ts`, `slides.test.ts` "a show's builds and
clips, made in the background" (through the module, a shared library's kept
in its item), `steps.gate.test.ts` (behind the gate, above),
`show/state.test.ts` (the state, every key, the timer, steps, advance after,
the motion between two states),
`show/Show.dom.test.tsx` (both surfaces, and a whole show on places that
stand in for its windows: one state in two places, the file changing under
it, a window closed, the display leaving, a browser's frame, each step's own
picture in both windows, advance after, a video in both windows started from
the presenter's view, a sound started from the slideshow itself),
`Present.dom.test.tsx`, `SlidesCanvas.dom.test.tsx` (Present in the bar and
the keys), `src/main/present.test.ts` (the plan for one, two and three
displays, the frames, the power assertion, a display removed).
