# Work: the Files place

**In brief:** The Files place, pillar 54: the finder with tabs, `src/renderer/src/work/files/`; a Google Drive per account of the workspace, `drive.file` only (places/drive.ts, driveVerbs.ts, google/drive.ts); the grammar `src/shared/work/files.ts` with `kindOfEntry`, the one table of file types, `seatOf` (every file opens in a tab) and `threadCanvasOf`; `work.files.*`; tabs kept on the workspace's host, a file tab a canvas item of `filesPaneOf` with no thread, a second file at its side, a window's Beside seat; one door for every change, files/policy.ts `locate`, `admitWrite`, `sharedOf`: a thread's change in a place others can open is the held `file.act`, never run; files/write.ts never writes over anything, files/save.ts replaces bytes by version, or his own lost save; verbs.ts, moved.ts, trash.ts, upload.ts, saveAs.ts (Save As…, linked); the places behind one adapter each: the workspace's folder, Teams and OneDrive on a Mac, a PC or in the Windows VM (vmVerbs.ts), LifeOS with its projects and From mail (places/lifeos.ts), Google Drive (places/drive.ts); search, Go to and saved searches (search.ts, names.ts); previews made on the file's own host (preview.ts), PDF marks and media notes kept by the file; the `file` canvas kind and the save line from `shell.saved`; Ask docks a chat beside the file, a thread only once he sends; the `files_*` tools, the `file` chip and `@`; a file of another host opens as a copy, also from a remote key (`ELSEWHERE_METHODS`); the keys ride the view's chunk (`chords.ts`, `bindings.ts`), the first paint holds `lib/filesKeys.ts`'s port alone; the phone's Files page.

The `files` pillar (id 54): one place in a Work workspace for every file he
works on, wherever it lives. The plan is
`.temp-code/plan-jjspQsZklEYR.md`; the design pages are under
`.temp-code/prototypes/work-files-final/`.

**What is built: every milestone of the plan, F0 to F9.** The Files row
opens this place, in the Teams files view's and the Docs view's stead. The
office pillar's Teams view ([work-teams-files.md](work-teams-files.md)) and
the docs pillar's view ([work-docs.md](work-docs.md)) are gone; their wires
(`work.office.files*`, `work.docs.*`), tools and Settings rows stay. What
exists, each under its heading below:

- the grammar both sides share (`src/shared/work/files.ts`, and
  `filePlaces.ts` for a library's places);
- the wire, `work.files.*` (`src/shared/contract-work-files.ts`);
- the Files pane as an owner of canvas items: a file open in a tab with no
  thread, a second file at a tab's side, a window's Beside seat ("A tab",
  "The screen");
- the one door for every change, safe writes and the operation journal;
- New, rename, move, copy, Trash and uploads in the workspace's folder and
  in a library on this host's own disk, carrying what hangs on a file;
- the same verbs in a library of the Windows VM, through its helper ("The
  Windows VM's verbs");
- a delete in a Teams or OneDrive library, to the computer's own bin, asked
  first, with Undo ("A delete in a library");
- LifeOS as a place with its projects as folders, From mail, each project's
  lens, Add to a project ("LifeOS, From mail and Projects");
- a Google Drive per Google account of the workspace, the narrow form
  ("Google Drive");
- search across places, Go to, Home and saved searches, which are the Docs
  view's saved views ("Search and Go to");
- previews and thumbnails made on the file's own host, a zip's listing,
  and PDF marks and media notes kept by the file ("Previews", "An
  archive's listing", "Marks kept by the file");
- the screen (`src/renderer/src/work/files/`): the sidebar, the tabs, a
  folder in five shapes, Quick Look, a file open as itself, its docked chat
  ("The screen");
- the agents' side: the `files_*` tools, the held `file.act`, the made-by
  marks, the older doors, the `file` chip and `@`, waiting counts
  ("Agents");
- the phone's Files page ("The phone").

What is not proven, and why, is the last section ("Unproven").

## The job folder on its home

On a [stand-in](work.md#running-a-job-elsewhere), `files_places` lists
`job` first. The place `folder` is local scratch space unless the owner
[folded a second copy](work.md#fold-a-second-copy). In that case it keeps
the original files and takes this computer’s name. One Docket opens
the project’s Files page on the home’s lane with the home’s workspace id.
A stand-in cannot supply that page.

A fenced Work thread can list, search and open a file in its job folder.
A project thread can use that same folder only while the home confirms
the repo’s link to its pinned job. A diff reviewer cannot use the folder.
`jobLink.ts` takes a single request from the registered sender. The box
checks that the computers are his and that this sector belongs on that
home. The home checks the job and the LifeOS owner of a custom sector.
`jobFolder.ts` resolves paths from that row’s folder. It refuses absolute
paths, parent steps, links and a destination in another place.

Make, copy, move, rename, Trash and save go through `admitChange` at home.
The home checks the native spelling and real path of each component. It
checks the changed paths again after the write. This catches a local
process swapping in a link before the answer. The check cannot prevent
every race with a process already running on the home.

The thread gets Undo for a private change. A shared change waits in the
stand-in’s outbox. **The stand-in judges the owner’s press.** As with
project threads, the home trusts that decision only because the box
verified the stand-in as one of the owner’s computers. A compromised own
computer could falsely claim a press for a proposal from that job’s
thread. The home checks the file and its version again. It takes the
proposal once, shares the result with concurrent retries and keeps the
receipt for 24 hours. A missing receipt after a crash requires checking
the file. A retry cannot run that proposal twice.

The home keeps proposed edits and prior bytes for Undo in private files
under `work-job-history` in its app data directory. SQLite holds the index
in `work_job_file_changes`. Each file and thread keeps its latest
Undo and every pending proposal. At 512 MiB per job the home drops the oldest
Undo first. If pending proposals and saves in progress leave too little space,
it refuses the new save before writing the file. Versions expire after 30 days. A press or Undo for an
expired version asks the owner to check the file. Moves and other file
verbs still use the existing operation log.

Opening a file makes one private working copy. Each new open asks the home.
Any save of the copy goes home: an editor's (`onFileSaved`), and a document's
or a sheet's that the Work service writes itself (`file-stored`,
[work-service.md](work-service.md)), once it has rested 3 seconds
(`jobCopyTiming`). A document's versions alone are no change to send
(`digestOf`): they go along with the next edit.

A thread that wrote to a copy is answered only after the send (`homeToo`,
farCopy.ts, from `tools.call`), whatever the kind: the job's file has it; it
waits for the owner's press; the home did not answer and the change is sent
when it does; or the home said no, and why. An unanswered change is tried
again when a link comes up and every 30 seconds (`sendWaitingCopies`). One the
home refused waits for a new edit, Save again or the next link. A save whose
answer was lost may have landed: the next one names what it held (`tried`,
kept in `work_job_sent` with the card's id), and the home takes a file that
holds one of those for this copy's own. What became of the card is read off the
card: pressed, the job's file has it; turned down, the thread hears so. His window's save line waits for the
home too, and says when the change waits for his press (`jobDocStored`). A
newer proposal takes the older card's place. A comment on a copied document is refused, since comments stay on the
computer they are made on.

The home also holds a save for the owner's press when a guest link shows the
file, when Save As carries it to a file others open, or when he set the
document to take an agent's changes as suggestions (`asksFirst`, jobBytes.ts):
the thread's own computer knows none of these.
An unreachable home stays listed with Retry. Closing the item, archiving or
deleting the thread, or losing the connection removes clean copies.
A failed save keeps the changed file under `work-job-open` through a
restart. It cannot serve as a current read. The job place in `files_places`
shows “Not saved to” with the home’s name and the **Save again** arguments
for `files_open`. Only the original thread can use them. The home checks
the original version again. For a shared edit, the home must hold the
proposal and the stand-in must record the approval request before the
copy counts as delivered. The owner’s local window can retry with
`work.files.copyBack` or discard with `work.files.tabClose` and
`discard: true`, using `job:<item id>` as the tab id. No folder sync runs.
A working copy blocks stand-in retirement. If the thread is gone, Project
settings on the owner’s computer shows the unsaved file’s local path.
Copy it to a safe place before discarding it. No other thread can save it.

## The model

**A file has one home: a place.** A lens shows files from several places and
is never a home (`isHome`, `PLACE_KINDS`).

| Place | Kind | Its folders | Who else sees it |
|---|---|---|---|
| The workspace's folder (named for the workspace) | `folder` | real folders | only him and his threads |
| My OneDrive | `onedrive` | real folders | whoever he shared with |
| A channel of a team, a site's library, a folder he added | `teams` | real folders | everyone in that team |
| Recent, Starred | `recent`, `starred` (lenses) | none | as their homes |
| A Google Drive (one per Google account of the workspace) | `drive` | Drive folders | by each file's own sharing |
| Trash | `trash` (a lens) | none | him |

Made by threads (`made`, a lens) lists what threads made ("Agents"). LifeOS
(`lifeos`, a place), From mail (`mail`, a lens) and each active project's
lens (`project`) are read now ("LifeOS, From mail and Projects", below), and
so is a Google Drive (`drive`, a place per account, "Google Drive").

A team's Documents library is several places, one per channel
(`placesIn`, `files/places/teams.ts`), as the Teams view always drew it. A
place two computers hold has one `key` (`placeKey`: "RecWell-TeamRecWell" on
a Mac is "RecWell" and "Team RecWell" under Windows), so the window draws it
once.

**Names and keys** (`src/shared/work/files.ts`):

- `FileEntry` is one row: `ref` (a `CanvasSource`, for a file) or `folder` (a
  `FolderRef`, for a folder), its `name`, its `kind` (`ENTRY_KINDS`), and
  what the place knows: `size`, `changed`, `local` (false: its bytes are in
  the cloud), `shared`, one `state` at most, `starred`.
- `FolderRef` names a folder to list: `{ at: 'file', host, path }` (the tag
  the listener's fence reads wherever it sits, so no method has a param named
  `path`), `{ at: 'drive', … }`, `{ at: 'project', id }`, or
  `{ at: 'place', id }` for a place's top or a lens.
- `refKey(ref, lib?)` is the one stable key of a file: what a star, a recent
  and a tab hold. For a file in a library it is the place's key and the path
  inside it (`lib:esportsstaffgeneral:Budgets/2026.xlsx`), so a star is one
  star whichever computer answers.
- `kindOfEntry(name, mime?)` is the one table of file types: a name's kind
  and the canvas kind that opens it. The canvas registry (`kindForFile`), the
  docs pillar's finder (`kindOfFile`) and the Teams view (`teamsCanvasOf`,
  `teamsKindOf`) all read it, and registry.test.ts holds every kind's
  `opens.ext` and `opens.mime` to it both ways. The name decides; a type a
  desktop or a mail gave is read only for a name with no extension. In Files
  every file opens in a tab (`seatOf`): `.md` and `.txt` as the `file`
  kind's text, a sound with Play. A thread's canvas still opens prose text
  as a document (`threadCanvasOf`).
- `nameProblem`, `freeName` ("Untitled document", then "Untitled document
  2"; a file put back beside one of its name is "Name (restored)").
- `compareEntries`, `sortEntries`, `groupEntries`: folders first, then the
  sort, then the name, in one fixed locale, so the host's pages and the
  window's order agree.

## What a place lets a hand do

`refusal(place, verb, entry, to)` is the table below as code, with each
refusal's one sentence and its one press; `canDo` is a refusal that is null;
`questionFor` is whether his window asks before a change others will see, and
`deleteAsk` the words of a delete's question (the thing by name, or "3
items", then who can open it by the team's own name). Both
sides read them, so a menu never offers what the host will refuse.
`files.test.ts` holds every row and every sentence.

| Act | His own places | A place others can open | Mail |
|---|---|---|---|
| Rename, move within the place | at once | at once (his own hand) | "A mail's file is read only. Keep it first." Keep |
| Copy in from elsewhere | at once | asked once: "Copy to Esports Staff? Everyone in that team can open it." | — |
| Copy out, or move out | at once (a move is a copy, a check, then the source to Trash) | into another place others can open on the same computer (a library, a network drive; never the Windows VM's): asked once, a thread's held; a move from a drive with no bin says first that the source is deleted there for good. A copy into the workspace's own folder, on any computer: by his switch on the place ("Copying out"), asked once in his window, a thread's at once; off: "Copying out of R: Esports is off. The owner can turn it on in Settings → Work → Files → R: Esports." A move into it never ("Files of R: Esports are copied out, never moved: copy it instead."). Anywhere else each refusal says why, with Open it here ("Copying out" lists them). Between two computers' shared places: "Between two computers". | Keep copies it to the workspace's folder |
| Delete | to Trash | asked once ("Delete Testing.pptx for everyone? Everyone in Sport Programs can open it."), then to the computer's own bin, with Undo; "Delete it in Teams." Open on the web only where the place has no bin to reach | — |

More refusals: a LifeOS document moved out ("A LifeOS document lives in
LifeOS. Export a copy instead."), a LifeOS delete ("LifeOS cannot put a
document back yet. Delete it in LifeOS."), a Google file moved across ("A
Google file lives in Google Drive. Export a copy instead."), a file over 48
MB from another computer ("This file is over 48 MB, too big to copy from
MacBook."), a computer out of reach ("MacBook is out of reach." Retry), a
file a thread is writing in ("A thread is writing in this file. Try when it
is done."), a place in the Windows VM ("Files in the Windows VM cannot be
changed from here yet. Open it there."), a lens ("Trash only shows files.
Change one where it lives."), and the 33rd open file ("32 files are open.
Close one to open another.").

A place's `can` lists the verbs its adapter carries out. The workspace's
folder (`FOLDER_CAN`) carries out `make`, `upload`, `rename`, `move`, `copy`,
`edit`, `trash`, `restore` and `purge`. A library on this host's disk
(`LIBRARY_CAN`) carries out `make`, `upload`, `rename`, `move`, `copy`, `edit`
and `trash` (the computer's own bin, "A delete in a library"); an upload there
is his press (a key must approve, `admitWrite`), never over a file
(files/upload.ts), and New offers Upload Files… and From a Template… there
(work-templates.md "From a Template… in Files"); a computer reached through
another host is offered no upload. TempCode's own endings are never shown as
words (`shownName`, model.ts; a rename field keeps the ending, `hiddenEnding`). A library in the
Windows VM carries out what its helper says it has (`vmCanOf`, "The Windows
VM's verbs" below): `make`, `rename`, `move`, `edit`, and `trash` where the
helper has `files.recycle`; a helper
built before F8 lists nothing, so its places' `can` is empty and every change
there is refused "Files in the Windows VM cannot be changed from here yet.
Open it there." A Google Drive (`DRIVE_CAN`) carries out `make`, `rename`,
`move`, `trash` and `restore` (Drive's own bin); a copy and an upload there
are refused in the grammar's sentence ("Nothing can be copied in <account>
from here."). The
Trash lens's own `can` is `restore` and `purge`.

## The screen

`src/renderer/src/work/files/`; the look is docs/DESIGN.md "The Files
place". The view's chunk is `work-files-view`, lazy, and nothing of it is in
the first paint.

- `model.ts` holds the window's own rules, tested alone (`model.test.ts`):
  one sidebar from every host's places (`sidebarOf`: a place two computers
  hold is one row, read from the workspace's own host first while it
  answers; a team with several channels is one row whose page lists its
  channels from what was already read, no host asked), where a file opens
  (`openWay`), the one line said when Teams files are missing (`teamsNote`,
  the Teams view's own table) or a place is not simply there (`placeNote`),
  and what a host a release behind still answers. A failed read's words
  decide its press: a folder gone (`folderGone`) or one he may not read
  (`readRefused`: "may not", "not allowed", "permission denied") offers the
  folder above it, else Back, and a refusal with neither offers nothing;
  only a read that did not answer offers Retry. The sidebar's tree
  (`SideFolders`) draws one bone row while a row's folders are read, "No
  folders" for none, and "Did not load" with Retry (none under a refusal).
- `store.ts` reads the hosts (`useReach`: what was painted of the workspace
  first, then its own host beside its settings, then each desktop it may
  use, each painting as it answers, 4 s before one is said not to answer;
  "What the window keeps"), keeps the tabs as the host says them (`useTabs`: the list
  again on each `work.files` push that names a new revision), lists folders
  a page at a time (`useListing`: more as the list nears its end, again from
  the top when the host says a name changed or answers `stale`; a later page
  that fails keeps the rows above it and its cursor, `lostPage`, and the
  list's line says "The rest did not load" with a Retry that asks that page
  again, keeping the line and the failure with that Retry spinning until the
  page lands (`retryRest`), in Move to… too; a search keeps what it left out, `incomplete` for `more` and
  `asleep`, said over its results or under "Nothing found" with Retry,
  `searchGap`; his Retry keeps what the page said, a failure and its words or
  a search's gap, with that Retry spinning until the answer replaces it
  (`retrying`; `retry()` settles when the answer lands), while any other read
  of a page with no rows draws the list's bones (its column heads and rows,
  or the grid's tiles, from `files/samples.ts`; docs/agents/loading-bones.md),
  never "This folder is empty"; `foldersOnly` asks for folders alone, as Move to… does), and keeps
  what only this window knows in `localStorage` `work.files.view.v1`, under
  a window id kept in `sessionStorage`: the tab shown, the sidebar's fold,
  each page's order and row size. A window with nothing kept starts from
  what the last window wrote.
- `FilesView.tsx` is the frame and the sidebar; `TabRow.tsx` the tabs;
  `Page.tsx` a page's bar, its list (`VirtualRows` past 80 rows), its
  selection, its menus and its states; `Shapes.tsx` Grid and Columns;
  `Looks.tsx` Gallery, Beside and the details pane; `Preview.tsx` a file
  drawn read only and `QuickLook.tsx` the layer that shows it, over
  `previews.ts` (the pictures asked of a host); `rowParts.tsx` what every
  shape shares for a row (a press, a name typed in place, the one state, a
  drag); `acts.ts` the verbs, each asked of the file's own host;
  `MoveDialog.tsx`; `GoTo.tsx` and `Home.tsx`; `FileTabView.tsx` a file's
  header over the kind's own `CanvasPane`, its second file (`SideFile.tsx`)
  and its docked chat (`Dock.tsx`, `dockThread.ts`); `KindGlyph.tsx` a
  kind's glyph in its tint (a sheet's is the XLS page, `Xls01Icon` as `Table` in work/icons.tsx, the pair of the
  document's DOC page, wherever Work shows a sheet; Insert's table is `TableInsert`); `chords.ts` and `bindings.ts` the keys.
- Names that share a start are cut in their middle (decision 13 of the files
  pass): `tabEnds` (canvas/tabShrink.ts) finds, for each open tab, the word
  where its name parts from its nearest neighbour's, and `MiddleCut`
  (canvas/TabName.tsx) draws the start cut and the end kept, read whole. The
  same rule cuts the sidebar's places and projects (`SidebarView`), and a
  search's Where keeps its last folder (`whereKeep`, `WhereWords` in
  rowParts.tsx). The end never shrinks (an ellipsis shows at any part of a
  pixel lost); it takes the room it needs but 1.5em, and the trail's folder
  likewise takes the bar but the least its steps above keep
  (`--trail-above`, Page.tsx `Trail`). The trail is the shared `Breadcrumb`
  (components/ui/breadcrumb.tsx), a `nav` named Folder holding an ordered
  list whose last step is `aria-current`, drawn at the bar's 13px with 14px
  chevrons; Move to…'s and Save As's walk wears the same part at 12px.
- Narrow places give way whole (the Work polish's round two). The sidebar laid over the list under 640px of view
  floats (`shadow-overlay`) and closes as a layer does, on Escape and on a press elsewhere in the view
  (`usePeekClose`, files/sidebarPeek.ts; Escape from inside it gives the toggle the focus). An open place's fold
  chevron is quiet, never a pressed square. The selected tab keeps its close's room; another spends that room on
  its name, and its close lies over the name's end on hover, on the tab's own fill (`CLOSE_OVER`, TabRow.tsx), so
  nothing moves under the pointer. A row's name has its 20px line (`NAME_LINE`, rowParts.tsx) with a state's glyph
  beside it (`RowMark`); a state in words stands under it on its edge, 16px (`StateLine`, `stateWords`), in the list
  and in Home (DESIGN.md "Grounded text"), in a 44px row (`TWO_LINE_ROW`, `ROW_TWO_LINE_PX` for the virtual list's
  estimate) with its glyph and columns on the name's line; under 360px it is one 36px line again. A compact row's words are the name's tooltip (`RowName`'s `tip`) and are
  read out; under 360px of list or Home they go from sight whole. Last change by folds under 640px of list, so a 1,024px window keeps names whole; Where, in a search, a
  lens or Trash, is the list's second fact there and stays to 480px of list, 128px wide under 640px, since two results of one name differ only by it (`data-files-where`). Home's "where" is one
  160px column, folded under 640px of Home as By is. A file's header keeps the name and its line 16rem where the line has presses: past
  that the presses, ⋯ and Ask take a second row at the end (`data-files-head-presses`), so neither is cut to a stub.
  The name, where a press renames it, takes 24px over its 20px line; it cuts in its own span, so the heading clips
  no part of the press.
  A kind's Offline names the computer that is not answering ("The box is not answering. Changes wait here",
  with no count: the text kind counts keys, not changes;
  `offlineNamed` in fileText.ts); a download says "Downloading… 2.1 of 8.4 MB" in the header as in the row.
  The header's name row is the trail to the file: `Trail` (Page.tsx) with `file`, the folders from `fileTrail`
  (model.ts: the place, a team's name over a library, each folder down to the file's, from the place's root and
  the file's path, no host asked), the name its last step (`data-trail-step="file"`, `nav` named File). A step that
  cannot stand whole folds, whole, into the ⋯ at the trail's start (`data-trail-step="folded"`, a menu of the folded
  steps, each a press to its folder), from the top: `trailFold` (Page.tsx) reads the widths off an unseen copy of the
  trail beside it. Only the last step (the folder, or the file's name) is ever cut. A step's press is FilesView's `onShowFolder`: a tab showing the folder comes
  forward (the opener first), else the opener goes there by `goTo`, else a new tab. With a trail the save line
  names no folder. Where no trail is known the folder the line names ("Saved 1:52 PM in Events", or "In Events"
  with no save line) is one press, `FolderLink` in SaveLine.tsx, 24px to hit over its 16px line; gone to the line's
  hidden second line in a narrow header it leaves the tab order (`hidden`), and the line is the stop, its tooltip
  saying it all. A copy's line sets the window's own computer
  mid-line ("Saving to this Mac…", `copyHostOf` through `nameInLine`). ⋯ is tidied (`tidy()`), so no divider
  leads it. Quick Look's cut name says the whole of itself on hover.
- An empty place gets its first tab from `tabOpen {first: true}`: the host
  makes it only while there is none, so two windows that open the place
  together make one tab between them.

**Opening a file** (`open.ts` `openEntry`):

| The file | Opens |
|---|---|
| on the workspace's host, a kind a canvas shows | in a tab (`work.files.open`); the kind's chunk starts loading at the click, beside the open (`preloadKind`, files/open.ts); a cloud-only file is fetched first, its row saying "Downloading…". A library's Office file whose form an editor of ours edits in place (`registerFileMaker`'s `forms`: an .xlsx in the sheet editor, a .pptx in the deck editor) opens as the file it is and saves where it lies by version (`saveFile`); no Office app is started. Any other Office file there is seated on its app (`microsoft`), which the window then starts (`openFileTab`'s `seated`), before the tab is drawn |
| on another computer of his, or in the Windows VM | in a tab, as a copy the host makes in the pane's own folder (`openCopy`), where Copy Teams files is on. A copy whose kind edits its bytes (the sheet's .xlsx and .xlsm, the deck's .pptx, the `file` kind's text: `copySavesBack`) saves back to the file where it lies, by version ("A copy saves back"); its header says where the file stands ("On MacBook", "Saving to MacBook…", "Saved to MacBook 1:52 PM"). A copy whose edits go nowhere (a .doc, .rtf or .odt; a workbook or deck read with no version) says "Edits stay in this tab, not on MacBook", with Save As… for a document, and is kept while it holds edits ("A copy that saves nowhere"). Any other copy's header says "A copy from MacBook. Changes stay here", with Open on MacBook. The copy goes when its tab closes, unless changes in it have not reached the file yet: those are kept and sent, and only his Discard drops them |
| the same, with Copy Teams files off | refused in one toast, "Teams files open on MacBook for this workspace.", whose press Open copies here turns the switch on and opens it, and whose other press opens it on that computer |
| a kind no canvas shows, in a library | in its own app on its computer (`work.office.filesOpen`) |

Open in its app (a library row's menu, a tab's More, its facts page, the copy's
Open on MacBook and the toast's other press) is drawn only where the window can open
the file there itself (`appOpens` in model.ts, `opensInApp` in open.ts): its
computer is one the window links to directly, never one reached through the
box (a PC only the box links to: `work.files.across` carries no open), and is
a Mac or a Windows PC, or the Windows VM. A Linux machine's own library has no
app to open it in. A computer whose platform the window does not know yet keeps
the verb, and its host's refusal stands. If default Open needs an app the
window cannot reach, it names the computer to open the file on. For a recording
it says "Play … on …".
| a kind no editor shows (a text or code file, a sound, a zip, anything else) | in a tab, as the `file` kind: text in an editor that saves as he types (Find and Replace on ⌘F and ⌥⌘F; a text replaced from the host, a Reload, opens at his scroll and caret, `textPlace.ts`), a sound with Play, a zip as the list of what it holds, the rest as its facts with Download |
| a PDF, picture, video or deck on this computer a thread already holds | in a tab: the tab and the thread share its marks and its state, kept by the file ("Marks kept by the file"; a deck's by `deckKey`, docs/agents/work-slides.md "Kept by the deck, not the item") |
| a copy of another computer's file that a thread already holds | in a tab of its own, as any copy: the thread's copy is a file of its own, with marks of its own; the tab's marks are the original's ("Marks kept by the file") |
| a Google deck a thread already holds | in that thread, folded (`held`): a Google deck is no file of this disk, so its state is kept by item. The only open the host answers with `held` |
| a Drive file that is no Google file (a picked PDF or workbook) | in a tab, as the `file` kind's facts (`googleSeatOf {facts: true}`), with Open in Drive alone: its bytes are not read here, and the google pillar keeps no row of it |
| anything, where the workspace's host keeps no tabs | a library's file in its own app where it lies (`work.office.filesOpen`; the old wire lists no other place, and the line over the list says to update the host): no thread is made for it |

**A folder's shapes** (`PAGE_SHAPES` in model.ts; the window keeps each
folder's own, `PageLook`). List; Grid (tiles at 96, 144 or 208px); Columns
(a column a folder from the place's top down, asked of the host a folder
each); Gallery (one large read-only preview over a strip of the folder,
the strip mounting only the cells near what it shows); Beside (the list in
two-line rows, the name alone on the first, under it the state or who and
the day, `dayWords`; the selected file at its right). View options is one menu:
rows, tile size, the order (name, when changed, size, kind: the host
sorts), headings by kind, date or place (`groupEntries`, the list alone
draws them, and the arrows walk the rows in the grouped order), and Show
Details (the selected file's picture and facts in a pane beside a list or
a grid, `DetailsPane`, empty while nothing is selected). Columns' last
column draws the rows the page has, so Search's field filters it and the
arrows walk only what it leaves, scrolling the row they reach into view;
the folder held on the way down turns `foreground` 5% while the keys are
in the columns (`group-focus-within/columns`). Gallery's strip fills and
announces the selection (`aria-selected`), the preview following the
cursor. Beside reads the file it shows from the list by its key, so a file
that changes under the same key is shown as it is now; its list is 280px
down to 200px as the page narrows (`besideShape`), and under 520px the list
and the file take turns: a press on a file (or →) shows it over the whole
body under a 32px line led by Back. Walking any shape with the arrow keys
asks a host for pictures and a text file's first lines and nothing else: it
opens nothing, mounts no editor and writes nothing
(`FilesLooks.dom.test.tsx` holds each walk to that).

**Pictures in the window** (`previews.ts`). A grid tile asks for its
thumbnail once it is within a screen of what the grid shows (`useNear`: one
IntersectionObserver a scroller, its root the grid, `rootMargin` a screen;
the glyph holds the tile's place meanwhile, and a picture already kept shows
at once), so a folder asks only for what is near the screen; a strip cell
and the details pane ask when drawn. A picture fills its box and is fitted
inside it (`object-contain`), never cut. Tiles asking together go in one
`work.files.thumbs` call (40 names at most, after
40 ms), at 192, 288 or 416px for a small, medium or large tile. Nothing is
asked for a folder, a file kept in the cloud, a file in the Windows VM, a
sound, an archive or a host on the old wire (`mayPicture`). What comes
back is kept while the window is open (600 pictures at most, the oldest
out first, in memory only); a host that did not answer is asked again the
next time the tile is drawn. A page of a preview is asked at one of four
widths (640, 1,024, 1,600, 2,048: `pageWidth`), a step up from what the
pane needs, so a small resize asks nothing new; an older answer never
replaces a newer one. The ask goes to the file's own host, the copy of the
place the row was listed from.

**Quick Look** (`QuickLook.tsx`, `Preview.tsx`): Space on the row the
arrows rest on. The layer is drawn over the page and takes no focus: the
list under it keeps the keyboard, so the arrows walk and the layer follows.
Space, Escape or a press outside closes it; Open opens the file as the
list would. Tab stays on the layer's own controls, an arrow on one of them
walks the list as from the list, and closing it gives the list its focus
back. Its head is the file header's recipe: the name 14/20 semibold over
where it is kept 12/16 muted, both on one left edge. `FilePreviewPane` draws the file read only: its pages
down the pane (the first two at once, two more as he nears the end, or at
once where the pages drawn already end in sight, 20 at most), a picture
fitted, a text file's first lines, a video's frame with Play under it, a
sound's Play, a zip's listing (`work.files.archive`), an HTML file's live page (in Quick Look
alone: "An HTML file is its live page"), else its facts in one
comma sentence (`factsLine`) and the host's one sentence. **A text file's
first lines** (`useTextHead`): a text file, and a file of no known kind the
`file` kind would try as text (`triedAsText`), is read as that kind reads it,
`work.files.read` on its own host, its first 32 KB (`TEXT_HEAD`) cut back to
a whole character, UTF-8 with no NUL, shown in the mono face on a page of
its own; bytes that are no text show its facts. It is read under a picture's
rules (`mayReadText`): never a file kept in the cloud before his press, one
in the Windows VM, or of a host on the old wire. Quick Look, Gallery, Beside
and the details pane show it; a tile and the strip keep the host's sketch.
Play reads the file's bytes into the window (`work.files.read`, by the
version the first part named, 200 MB at most) and hands them to the
system's own player; nothing is read before the press. A file kept in the
cloud shows its facts and Download and Look (`work.files.fetch` on its own
host): nothing downloads without that press. Gallery, Beside, the last
column and the details pane draw through the same pane and the same store.

**The Beside seat.** In Beside the right half is a preview that follows
the arrows after 120 ms. A click or Tab into it opens the file there as
itself, editable: `work.files.open {beside: <window id>}` on the
workspace's host, which keeps one seat a window as a row of
`work_files_tabs` of kind `seat` (id `seat:<window>`, `besideSeatId`). The
seat is no tab: it is in no list, holds no position, and `tabMove` and
`tabSet` refuse it. Opening another file in it re-points it and the file
it showed goes with its item. Never twice: a file a tab holds is answered
as that tab's item (and no seat is kept), two windows on one file share one
item until the last seat lets go, and `openFile` for a seated file gives it
its tab with the item the seat has. `tabClose {tabId: "seat:<window>"}`
lets the seat go (the window does it when the folder leaves Beside, only
if it ever took the seat). A workspace keeps eight seats at most, the
oldest out first; a file that goes to Trash leaves its seat; and no seat
outlives a start of the host (`check`). A file on another computer or in
the Windows VM is refused there: "A file on another computer opens in a
tab of its own."

**Two files in one tab** (`SideFile.tsx`). Open to the Side, in the menu
of a row whose file lies on a disk (`ref.at === "file"`: a LifeOS document
or a Drive file opens in a tab of its own, so it is not offered), puts the
file at the side of the file tab he was last in; a
file tab's own menu has the same row, which moves that tab's file to the
side of the one shown; and a file tab dragged down onto the right half of
the file shown goes to the side of the tab he was in before he pressed it.
On the host it is `work.files.open {side: <tabId>}`: the tab's row keeps
`side: {itemId, key, name}` in its page, and `FileTab.side` says it. Never
twice: a file a tab of its own holds moves there with its item (that tab's
row goes, the item stays), one at another tab's side or in a Beside seat
moves too, a tab's own file is not put beside itself, and opening a file
that is at a tab's side answers that tab. The side's name, where saving
stands and its close ride in its kind's bar (`KindBar`'s `lead` and `end`,
through `CanvasPane`'s `barLead` and `barEnd`), one 32px row level with the
bar of the file beside it, and its body under it; `tabClose {tabId, side: true}` closes it alone, and closing the
tab closes both. The side follows a rename, lets go of a file that went to
Trash or whose item was closed another way, is kept through the boot
check, and a remote key is told of no side it could not name. Each half
keeps at least 320px (`sideWidth`); where the body has no room for two the
side lies over the tab's own file; Escape closes the side or History lying
over it, and the file takes the focus back (files/escapeOver.ts). A file on
another computer is refused at the side as in the seat. A document's History
takes the same seat while it is open (work-history.md "The canvas").

**Drag out.** Rows that are all files lying on this computer (the window's
own machine, never the Windows VM; a file others can open only where the
workspace lives on this computer too, which is Download's own rule) go
with the system's drag instead of the window's: the row's `dragstart` is
given up and `dragFilesOut` (preload) asks main, which checks each path is
an absolute path to a regular file (`src/main/dragOut.ts`: no folder, no
link, a hundred at most, one bad path refuses the whole drag) and calls
`webContents.startDrag`. A drop on the desktop copies the files there. A
drop back in the Files place is still a move or a copy of those rows: the
window keeps what is being dragged (`dragging()`), and every drop target
reads a drag of `Files` as those rows while it is set, never as an upload.
The window hears no end when the drop lands outside it, so the rows are let
go (`whenDragEnds`, rowParts.tsx) on a drop or `dragend` here, the pointer
seen with no button held, or the window's `blur`: a file of the desktop's
is dragged in only after a press there, which takes the focus, so what
comes in then uploads. A drag that leaves the window and comes back still
held is the same rows, and a drop then still moves them. Rows that cannot go out (a folder among them, a file kept in the cloud,
another computer's) keep the window's own drag.

Download in a file tab's More menu follows one rule (`downloadOf`, work/files/acts.ts): a tab that holds a copy
(a file of another computer or the VM, open here) downloads that copy, asked of the workspace's host by its item
(`work.files.read { itemId }`, the host's `readCopy`), since the original's bytes go to no window but its own
computer's; a file of the workspace's own host is read where it lies; a shared library's file with no copy here is
offered no Download from another computer's window. Facts' Download reads by the item the same way.

### Export as

Under Download in a row's menu (right-press and ⋯) and in a file tab's More stands Export as: a submenu of the
formats Files makes of the file with no tab open, then Export…, the file's tab on Preview (`actsFor`'s `exportRows`
and `exports`, `exportAsRow`, work/files/model.ts; `fileMenuEnd`, FileTabView.tsx). The formats are the one table's,
`src/shared/work/exportFormats.ts` (`EXPORT_FORMATS`), which each kind's Preview reads for its own names too
(DOC_FORMATS, `sheetFormats`, DECK_FORMATS); `rowExports` names the ones made from a row, less the file's own format,
which is Download:

| The file | Export as offers |
| --- | --- |
| a `.tcdoc`, a LifeOS document | Word, PDF, Markdown, OpenDocument, Rich Text |
| a Word file (.docx) | PDF, OpenDocument, Rich Text |
| a `.tcsheet`, a LifeOS sheet, Excel, a .csv | Excel, PDF, OpenDocument, Excel 97-2003, CSV, TSV, Web page |
| a deck (.pptx, .ppt, .pps, .ppsx, .odp, .key) | PowerPoint, PDF, Pictures, Video, OpenDocument |

A document's Web page is drawn by the open editor, and a Word file's Markdown and Web page need its import: those,
and every format of an old Word file (.doc), an .odt, an .rtf, an .xls, an .ods and a .tsv, are under Export… alone.
A CSV or TSV of a workbook is its first sheet; Preview picks another.

Picking a format asks the host, `work.files.export { workspaceId, ref, format, offset, length, made? }`
(files/exportFile.ts): the first call makes the file by the makers Preview and a mail's attach use (a document by
`exportDoc` and, for PDF, `documentFile`; a Word file through LibreOffice, `toPdf` and `ctx.convert`; a sheet by
`exportPreview`; a deck by `deckOut`, each given a stand-in item that is never stored) and answers its first part and
`made`; each later call names `made` and reads on, as `work.files.read` does, and the last part lets it go (ten minutes
at most). The window saves it part by part where a download goes (`exportAll`, acts.ts), its row saying
"Exporting… 2.1 of 8.4 MB", and one toast says it came ("Exported Budget.pdf", Show). Several rows made in the same
formats are each exported in turn, under one toast; a selection of mixed kinds is offered no Export as.

The host gives the made file where it would give the file itself, and where Open would take the file in as a copy.
A file of this host's disk is fenced as a read of it is (`bytesFence`, as Download): the workspace's folder to any key
that may read, a library others open to the window of its own computer alone, nothing to a thread or another host. A
file Open takes in as a copy, one in the Windows VM or a library another computer holds, is taken in by Open's own copy
step (`exportCopy` in files/handle.ts, then `copyIn`): the same checks and the same words where it is refused (the
workspace's copy switch off, the VM not set up, the other computer away), and the file is made of that copy. A file a
tab already holds a copy of is made from that copy, with his edits in it (a Word file's from its kept document), and
the copy stays as it was; any other copy is taken into a folder no copy record holds and that folder goes once the
file is made, so nothing is left that an Open would not have left. A LifeOS row is held to the workspace's sector
(`openLifeos`). The window offers it on the same rules: `exportRowsHere` for this host's places and LifeOS, and
`copiedOnOpen` (with the copy switch on and tabs kept, as `openWay` asks) for the VM's and another computer's, whose
request goes to the workspace's host. A tab's copy offers it from its More. It is `read` and `screen` (FILES_CAPS,
FILES_RELAY) and a part method (wire.ts `PART_METHODS`). The remote fence holds its `ref` to the key's roots as every
source-carrying verb's, and lists it where Open is: in `GUEST_METHODS` for the VM's paths and `ELSEWHERE_METHODS` for
another host's, since it reads neither path here. Where no format is made from here (a library of this host from
another computer's window, a lens or a search) the row offers Export… alone, and where Open takes no copy (the switch
off) none.

Export… adds no host method: a row's Export… opens the file as Open does (`exportEntry`, work/files/open.ts), then
asks that tab's editor for `export` (`askWithin`, work/formats/command.ts), which opens Preview on the format he last
used once its file is in (work-editors.md "Print… and Export…"); the ask is held up to two minutes for a file still
opening, and goes to the tab's own file (`inFileTab`, by `data-files-main`), never a file at its side. A tab's
Export… asks its own editor at once; a file in Office for the web has none. A file a thread already holds opens in
that thread, and nothing more is asked there.

A row's Download (its menu, and the bulk bar for many) takes the same route, `work.files.read` of the file where it
lies, and adds no method and no path a remote key may name. It is offered only where the host serves those bytes to
this window (`placeDownloads`, work/files/model.ts, the renderer's copy of `bytesFence` in files/handle.ts): the
workspace's folder and the libraries, never a lens, LifeOS, Drive or a computer reached through another host; a place
others open (a library, a folder kept in OneDrive) and the VM only in the window of the computer that holds it; and
only where the window's key may read (`work.files.read` is a read method, so a read-only key downloads too). A folder
has no bytes, so none is offered with one selected, nor a file the VM keeps in the cloud. Each file goes in turn,
its row saying "Downloading… 2.1 of 8.4 MB". Each part goes straight to the disk as it comes, never whole in the
window: main begins the file in Downloads with the first part under a short name of its own ("TempCode download <id>.download", `wx`: a long name that fits Downloads would not fit
with ".download" after it), adds each part whole (a disk that takes only some of a write is given the rest, and one
that takes nothing fails the part, so a cut file is never said Downloaded),
and on the last names it under its own safe, free name (a link, never over a file that took the name meanwhile;
on a disk with no links the name taken empty first (`wx`), then the whole part renamed onto it, so the name never holds a
part-copied file, and a name taken meanwhile takes the next number;
a name and its number fit the disk's 255 UTF-8 bytes, a long stem cut to make room and the extension kept,
`safeFileName`, `freeName` in shared/fileName.ts) and answers its path; a name the disk still refuses fails the
download and takes its part away; a part that did not come, or the window closed or reloaded mid-file, takes the unfinished file away,
and a part-written file never wears the real name (`partWriter`, src/main/downloads.ts;
`files:download-begin`, `-part`, `-end`; a browser at /ui keeps the parts and hands them over as its own download).
No save panel is shown. Only main's answer is said: one toast says what came ("Downloaded Budget.xlsx", "Downloaded 3
files", with Show), and what did not, file by file (`downloadAll`). A tab's Download says it in the same toast. Quick Look is a
row of the menu after Open, with Space at its end; that press plays its entrance (`pressed`), Space never does.
fence.test.ts holds the route by caller: a read-only key reads the workspace's folder; no remote key and no thread
reads a library's bytes.

**Ask: a chat docked beside the file** (`Dock.tsx`, `dockThread.ts`). The
owner's rule: a file opens chat only when he asks for it; by default it is
the file alone, and a chat is kept only once he sends in it. So opening a
file makes no thread, and neither does Ask. Ask (the header's button, a
toggle) docks a chat at the tab's right; Ask again, or the dock's close
control, takes it away.

- **Which thread**: the one this tab's dock showed before this run, while
  it is a live thread; else the newest unarchived thread of the workspace
  that holds the file (`heldBy` over `work.files.threads`); else a
  **draft**. The dock draws its composer in its first commit and asks no
  host first (`dockThreadNow`: the thread it showed before, else the draft,
  planned while drawing and put in the store by `enterDock` in the same
  commit). The subject's `find` runs behind it, once a subject a run
  (`findThread`: at most `FOUND_KEPT` subjects, a failed ask asked again, an
  answer he has archived since ignored), so a tab shown again asks nothing;
  the thread it names takes the draft's place only while the draft holds no
  words, files or rows (`draftIsEmpty`), in place, with no fade, the caret
  kept in the composer. A thread whose rows are still coming draws them as
  the transcript's skeleton over its live composer, as a tab's pane does. App fills `workDockPort` (lib/workSwitch.ts): `draft(workspace,
  id?)` answers a Session seeded as New thread seeds one, in the Work
  workspace, placed in no tab and never the workspace's New thread draft;
  the dock
  puts it in the session store's open set, and tells the store every chat
  it shows while it shows it (`sessionStore.showApart`, work/dock/dockThread.ts
  `enterDock`/`leaveDock`): a dock is no pane and no tab, and the store then
  holds that chat as a mounted pane's. The idle sweep (stores/subscriptions.ts)
  leaves it in the open set, since a send into a chat that is not open went
  nowhere (he typed, sent, the words vanished and no thread was made); and
  the unload of transcripts no pane shows leaves its rows loaded and a
  reconnect replays its gap. Before that (W-51) a turn that settled in the
  dock went back to loading bones three seconds after the next pane change
  and stayed there; closed, the dock's chat is recently shown, as a pane
  that left. `useSessionById` asks again for a transcript the store let go
  while it is still drawn, a draft that became a thread too (its `loaded`
  was never set; the load's answer counts). A send into
  a chat the store holds opens it again whatever swept it
  (`sessionStore.openForSend`, App's `onSubmit`), and a send nothing took
  leaves his words in the field with "Not sent" under them
  (`Composer`'s `onSubmit` answering false). A draft has no meta, so no rail
  lists it, and nothing is on any host. Its composer starts with one chip,
  the file (a `file` chip, the file's own source as its ref: "Agents"),
  put on each time the dock shows the draft (`enterDock`), the first Ask of
  a tab included, which he may take off: the dock follows the draft's chips
  (`heedChips` on `chipPort`), and a chip he took off is not put back; the composer draws no draft row (folder, host, branch, type,
  Master thread, name: `draftRow: false`), since the dock decides them.
- **The first send, in one request**: to a host whose hello lists
  `create.steps` (capabilities.ts `HOST_FEATURES`), the dock's step rides
  the create as data (`DockSubject.fold`, `afterCreate.set(id, run, {fold})`,
  commands.ts `createDraft`): `session.create` carries the message
  (`firstMessage`, `attachments`), the file to open (`items`, `copy: true`
  for a file of another computer) and this Mac's bridge (`bridge`), and the
  host runs them in the order below, each as the request the window would
  have sent, under the key's capability and the path fence
  (src/main/server/createSteps.ts, index.ts `runStep`), then stores the
  message. Such a create boots its harness at that send, never before the
  steps: the bridge step reboots a harness still starting, and a first send
  that joined that boot died with it (J12; sessions.ts `create`'s `eager`). A file that did not open comes back in `itemsFailed` and says so
  as below. The host does not subscribe the window to the thread it made, so
  the store's `adopt` follows the draft itself: the draft reads as loaded,
  his unechoed message its one row, and it resumes from the first row
  (`replayGap`) with no loading state, the message held until its echo
  claims it. Without that the dock sat on "Sending" and showed only "Worked
  for" (commands.test.ts, a local and a remote link). `createDraft` tells
  `adopt` the send was folded (`folded`), since the host may push the new
  thread before its reply (a mail chat's adopt step does): the pushed meta
  must not make the draft read as a thread already followed (J36). Before, the first message waited on four or five requests in a
  row. An older host, a draft with fast set, or a draft whose step cannot
  ride the create, goes the old way: the composer's normal way (App's
  `onSubmit`, `commands.send`). In it, in this order: `session.create` (it names no file:
  `about` carries a LifeOS row alone, `createAbout` in work/canvas/chips.ts,
  since a library file's path is another computer's and the host's fence
  refuses one in a create; the chip's line leads the message), then the step the dock
  set with `afterCreate.set(draftId, …)` (lib/tcserver/commands.ts, run once
  inside `ensureCreated`, after the create and the Mac bridge), which, while
  the file's chip was still on the composer when he sent, opens the file as
  the new thread's own canvas item (`work.canvas.open` with the
  tab item's kind, source and title; for a copy of a file on another
  computer, `work.office.filesCopy {sessionId, source}` first, since the
  tab's copy goes with the tab), then `session.send`. So the first turn
  already holds the file. A failed step says so in a toast and the message
  still goes. The thread's canvas is not folded: in the dock the thread is
  drawn without its canvas seat (`ThreadView seat={false}`), and opened in
  its own tab it shows the file beside the chat as any Work thread does.
- **The tab moved to another file** (`rebindDock`, work/dock/dockThread.ts): Keep Both on a copy tab points the tab
  and its item at the copy it made, under the same ids. The dock makes its subject again from the tab's name and
  `copyOf`, and an unsent draft follows it: his words and other chips stay, the file's chip becomes the new file's
  where it sat (left off if he took it off), and the first send's step opens the new file. A lookup for the old
  file's thread still out is let go, and the new file's is asked (Dock.tsx keys the lookup by the lead chip too, and
  rebinds before it asks), so the old file's chat never takes the draft's place.
- **Closed with nothing sent** (`leaveDock`): the draft leaves the open
  set and its step is cleared; nothing was made on the host, no item, no
  rail row. Its id is kept for the tab this run, so opening the dock again
  shows the same draft with what he typed (the composer keeps a draft's
  words by id) and its chips. A draft whose send is under way is left to it.
- **Over a quit and a launch** the draft and his words come back: each
  dock's draft has a record of its own in `docket.projectDrafts` under
  `dockDraftKey(subject.key)` (lib/projectDrafts.ts), made when the draft
  is, and the composer writes his words to it as he types (Composer.tsx
  `saveProjectDraft`). The next launch's dock finds the record and rebuilds
  the draft with its id (`sessionFromDraft`), so the composer finds its
  words; a record whose id has since become a thread gives way to a new
  draft. The record is never the workspace's New thread draft, and that one
  never takes the dock's words: a window restored with the dock's draft in
  its open set leaves it out of the workspace's draft (`dropUnsentDrafts`,
  lib/workspaceSnapshot.ts). Dock records are capped apart from projects'
  (64 each), and one with nothing typed is never written to disk. The first
  send clears it as it clears a project's draft.
- **After a send** the thread is an ordinary thread in the rail; the dock
  keeps showing it by its title, with Open in its own tab (`workOpenPort`).
- **A selection's Ask** (and a kind's own Ask) opens the dock and puts the
  selection's chip in the docked composer, once the thread is known. The
  dock's `chip` takes one chip or a list.
- **Rows dragged onto the dock**: a drag of Files' own rows (`ROWS_MIME`,
  the rows `dragging()` holds) shows the document surface's wash 12px inside
  the dock, "Drop to add to the message", and a drop puts a `file` chip each
  in the composer (`addRowChips`, over `chipsOf` with the place the rows
  came from). Eight chips at most in all: past that none is added and one
  toast says "A message can hold 8 files at most."; folders are left out,
  and folders alone say "Only files go in a message, not folders." A
  desktop's files are the composer's own (attach).
- **The window's**: which file tabs have the dock open and its width live
  in `work.files.view.v1` beside the rest of the window's look (`useDock`,
  `useDockWidth` in store.ts); a tab that goes, closed here or in another
  window, takes its dock with it (`dropDocks` on every tab list).
- **Its shapes** (model.ts): 360px to start, 360 to 720, never leaving the
  file under 440px (`clampDock`, `dockMost`); a tab body under 800px gets
  the dock over the whole body instead, with its close control at its head
  (`dockShape`); while the shown tab's dock is open the sidebar folds itself
  wherever its 200px (`SIDEBAR_WIDTH`) would put the dock over the file, a
  view under 1000px, and comes back when it closes (`sidebarFolds`,
  decision 12: Files folds its own sidebar first; the workspace column is
  the threads planner's, handed over in SEAMS).
- No key opens it yet: ⌘L is the selection bar's Ask, and taking it in the
  Files map would need a new app command and an App case.
- The dock's parts that know nothing of files live in `work/dock/` (the shell, the sash, the sizes, the draft and thread
  choice behind `DockSubject`); Files' `Dock.tsx` and `dockThread.ts` are a file tab as one subject of it, and Mail's
  chat is another (work-mail.md "The chat beside the mail").
- The old wire (a workspace whose host keeps no tabs) opens a file in its
  app where it lies (`openWay` answers `app`, `openEntry` calls
  `openInApp`, work/files/model.ts and open.ts); no thread is made.

**Keys.** The view's root carries `data-files-view` and fills `filesPort`
(`lib/filesKeys.ts`) while it is mounted, giving it its keys (`FILES_KEYS`
in `chords.ts`: the reader of its chords and the menu rows they answer).
While focus is inside it, the app's resolver (`createKeyResolver`, guard 7)
sends the mod key with T (a new tab), with W (close the tab; the last
becomes the workspace's folder; with the focus in the file at a tab's side
it closes that file alone, as its × does: chords.ts `closeOf`; after any
close the focus lands on what is left, the tab's own file, else the chat
over it, else the tab shown, `landFocus`), with Shift and T (the tab last closed),
with [ and ] (Back and Forward in the tab), with P (Go to) and F (Search),
with Shift and N (a new folder in the folder shown, named in place as New's
are: the page answers through `PageCommands`, Page.tsx; the app's New Window
everywhere else, and its menu row does the same while focus is in Files),
and Ctrl+Tab and Ctrl+Shift+Tab (the next and previous tab) to Files, as
one app command, `files_command`, that carries the Files command
(`close-tab`); the menu's rows for the same commands go the same way
(`filesOverlay`). In
a folder the arrows walk, Return opens, Space is Quick Look, F2 renames,
⌘⌫ moves the selection to Trash as in Finder (in Trash it deletes for good,
asked first; on a PC the Delete key alone, as in Explorer), a bare ⌫ moves
nothing (decision 2 of the files pass), the mod key with A selects all and with Up goes to the
parent folder, `/` is Search, Escape lets go of the selection. A key pressed in
the Beside seat, or one an editor took (`defaultPrevented`: a deck's Delete), is
the file's: the folder hears none of these (Page.tsx `onKeyDown`). Settings →
Shortcuts lists them under "Files (Work)". Only the port is in the first
paint: the rule for whose focus it is, the chords, the menu map and the key table
(`bindings.ts`, which lists itself when the view or the Keybindings page
loads, `addKeybindingGroup`) ride lazy chunks.

**A host a release behind** answers `work.files.places` as an unknown
method. The window then reads it through `work.office.filesLibraries` and
builds the same places (`placesFromOld`), lists its folders whole through
`work.office.filesList` and orders them itself. Where that host is the
workspace's own, the tabs are this window's alone and one line says
"Update the box to keep tabs here"; where it is a desktop, "Update MacBook
to open its files in tabs". The adapter is kept for two releases. Only a
host that answered through the old wire is taken for one (`Reach.tabs`,
store.ts): a host that has not said its places yet, or missed the 4 s
deadline, is still asked for its tabs and a file there opens in a tab,
and tabs the window kept alone give way to the host's when they come.
Before 2026-11-23 a window whose other computer answered first kept its
own tabs for good and opened every file in a new thread. Until 2026-11-24 a
file of a workspace whose host is a release behind opened in a new thread's
canvas, so a thread stood before he sent anything; it now opens in its own
app where it lies (`openWay` answers `app`).

## One door for every change

`files/policy.ts`, landed before any verb. `locate(ctx, by, workspaceId, ref,
method)` resolves a file or folder against the caller's own workspace, by its
real path: it must lie in that workspace's folder or in a library of this
host (a link out, or `..`, leaves both); a file in the Windows VM must lie in
a library OneDrive syncs there. `admitWrite(by, change)` then holds each
caller to its row. The grammar's own refusal comes first for every caller.

| Caller | His own place | A place others can open |
|---|---|---|
| this host's window | yes | yes, after the window's own question (`asked`) |
| a remote key (a phone, a far window) | with `operate` | only with `approve`, and asked the same question |
| a thread (`model`) | at once, through the `files_*` tools alone, with a Result and Undo (the module's start turns `setThreadsMayWrite` on; before it, "A thread cannot change files through Files yet.") | always a `file.act` row, never a write of its own: a rename, a move inside one library and a new folder go at once with no card in a thread he asked ("Agents", "With no card"); every other waits for his press |
| another host of his (`peer`) | only with where the change began (`origin`): a window's press there, still asked its question, or a held act's id and the digest of exactly this change (`changeDigest`) | the same |

`sharedOf(ctx, source)` answers whether others can open what a source names,
for this pillar and for every other Work tool that writes a file by path: a
file in a Teams or OneDrive library (this host's or its VM's), a Microsoft
file by its address, a Google file, a file on another host, a file whose
spelling says others reach it (`sharedKey`, policy.ts, the rule Office's
`fileShared` also asks: a network share, a mounted volume, `/Volumes/…`,
`/mnt/…`, `/media/…`, `/net/…`, a Windows drive other than C:, a folder named
OneDrive anywhere), and a file in any cloud folder of this computer that is no
listed library (the host cannot tell). Each is judged by the path's real
spelling, and a path not made yet by its nearest folder that is, so a new
file through a link into a library is the library's. The app's own data
folder is looked at last: a copy there is his own unless it saves back to a
shared file (`isSavingCopy`), and a data folder kept in a synced place is that
place's. A file anywhere else on this disk is his own. The sheets view, the
importer and the Teams copies ask it; a pane owner has no scope row to ask.

**A workspace kept in a shared place.** The workspace's own folder is the
place `folder` whatever disk it lies on, and its descriptor says
`shared: false`, which is what his window's questions read. The door reads one
more fact: `admitChange` (handle.ts) asks `locatedShared` (policy.ts) of both
ends of the change by their real paths, and passes it as `othersOpen`. A
workspace kept in OneDrive or on a network share, or a library he added that
lies inside the workspace's folder, is then held for a thread (`file.act`) and
refused to a key without `approve`, at an upload's begin and again at its
commit (Save to TempCode included), exactly as a library is. His own window
runs at once, asked nothing new, and so does his press on the held act.

Every caller but his window here is told the same answer (round 2): the folder
place says `shared: true` to a key, another host and a thread where `sharedOf`
says so of the workspace's folder, and its rows (`list`, `stat`) are marked
shared, so the phone shows their facts alone. His window keeps the place it
always had. Bytes follow the library's rule (`SHARED_BYTES`, `bytesRefusal` in
policy.ts): `work.files.read` and every `work.pdf.*` method on such a file are
refused to any caller but his window. Save to TempCode sends `own: true` with
`work.files.upload`: a folder others can open is then refused at begin and at
commit (`OWN_ONLY`), whoever presses; a Files upload without it is held to the
door's rule (`approve`). A Recent or Starred row carries its home and its
sharing as its folder's listing would (`homeOf` in handle.ts: `where` from
`locate` and `whereOf`, `shared` from its place or `locatedShared`; a Google
file's Drive, always shared), so the phone opens a Drive or VM file from a
lens as it would from its place.

**What the door does not catch.** The shell and general computer use are
outside it, as they are outside the hold. The Work preamble's line on files
in shared places (`filesPreamble`, "Agents") is a rule, not a fence.

## Writing safely

`files/write.ts`, proven against races in `write.test.ts`. New, rename,
move and copy go through it (`files/verbs.ts`), and so do Trash, Put back
and Upload.

- A name is one path component on every computer a place may be on
  (`checkName`, over `nameProblem`).
- Both ends of a move or copy are admitted by their real path (`admitPath`),
  and every descendant of a folder (`admitTree`). A link is never followed
  and never copied.
- Nothing is ever replaced. A file is made with exclusive create; a rename or
  move lands by hard link then unlink, or a checked exclusive copy where the
  volume has no hard links; a folder is moved onto a folder made exclusively
  for it, held open so its inode is never given to another, and looked at
  again just before the rename: a folder another writer put in its place is
  never replaced, and what one put inside it is left there (the rename is
  refused, `ENOTEMPTY`). On Windows, where a folder cannot be renamed onto
  one, the reserved folder is kept and the move is a checked copy into it
  (as across volumes, 2 GB at most), the source removed only after. A move
  that went with no card is none of these: it is the disk's one rename that
  never replaces, or nothing ("Agents" below). A taken
  name answers "A file named "x" is already there."
- Across volumes a move is a copy, synced to disk and read back (size, and
  sha256 for a file of 64 MB or less), then the source removed; a folder over
  2 GB is refused. A copy that fails its check is removed and the source left
  as it was. The source goes only while it is still what was copied: a file
  by its inode, size and change time, a folder by the same of every file in
  it and no file added. A late write to a copied file, or a file added since,
  keeps the source whole, removes the copy and refuses the move ("x was
  written while it moved, so it stays where it is."). A move by hard link
  unlinks the old name only while it is still that inode: a file saved over
  it between the link and the unlink is kept, and the move refused
  (`writeSeams.beforeRemove` is the tests' hook there).
- A folder swapped for a link between the check and the write is caught: the
  real parent is resolved again just before and just after each write, and
  what landed outside is taken back.
- `withFileLocks(keys, fn)`: saves and verbs on one file run one at a time
  (by `refKey`, in this process); `fileLocked` is what "A thread is writing
  in this file" reads.
- `runOp(db, { id, workspaceId, verb, refs }, fn)` is the journal behind
  operation ids (`work_files_ops`): the same id again answers what the first
  did and does nothing twice; a failed run is kept and answers its sentence
  again. Rows left running by a dead process are marked failed at the
  module's start (`settleOps`), and rows past a week go (`pruneOps`).

Still open, and said here plainly: Node has no `openat`, so a folder swapped
and swapped back between a write and its check can go unseen; Node has no
`renameat2`, so between the last look at a folder's reserved target and its
rename there is a window of one system call; Windows has no `O_NOFOLLOW`, so a
source link is caught only by the walk's `lstat` before the copy.

## New, rename, move and copy

`files/verbs.ts`, for the workspace's folder and a library on this host's
own disk. Each passes the door (`admitChange`, handle.ts), runs under its
operation id (`runOp`: the same id again answers what the first did, read
before the file is looked up, since a rename leaves the old name gone),
holds the file's lock by its key at both ends, and writes through
`write.ts` with the workspace's folder and the library as its only roots.
It answers `FileDone`: the things as they are now, built as a listing
builds its rows, and `refused`, one row with its sentence for each thing
that could not be done; the rest is done. Each folder that changed is
dropped from what `DiskLister` kept and pushed as `work.files {at}` to
whoever could name it.

**New** (`make`, the rules in `files/make.ts`). The thing is made at once
in the folder; a lens means the workspace's folder. The form follows the
place:

| Made in | Document | Sheet | Deck | Text File | Folder |
|---|---|---|---|---|---|
| The workspace's folder | `.tcdoc` | `.tcsheet` | `.pptx` | `.md` | a folder |
| A Teams library, OneDrive | `.docx`, or `.tcdoc` asked | `.xlsx`, or `.tcsheet` asked | `.pptx` | `.txt` | a folder |
| Google Drive | Google Doc | Google Sheet | Google Slides | not offered | a Drive folder |

A plain Document or Sheet in a library is Word's or Excel's, so the team can
open it. Docket's own is his pick: New lists Word Document, Docket Document,
Excel Sheet, Docket Sheet (`makeRows`, shared/work/files.ts; the names alone
tell them apart), the Go To bar takes "new docket doc called …", and the
request carries `form: 'tcdoc' | 'tcsheet'` (`formAsked`, make.ts; every door:
verbs.ts, `files_make`, the held card). Only a library on a computer's own disk
takes our form (`ownIn`, a place's `own`): the Windows VM's opens a copy made
here, which would save nowhere, and Google Drive and LifeOS keep their own
types. There the host says so in one sentence ("A .tcdoc file cannot be made in
Esports Staff. Make it in your workspace's folder."). A library's `.tcdoc` or
`.tcsheet` opens as the document or sheet it is, on the file where it lies,
saves there, refuses to write over another file OneDrive synced to its path,
and follows a rename and a move (libraryOwn.test.ts). Others open it, so an
agent's edit waits as a suggestion and a make there is held as any other
change to a shared place. A guest link refuses it as a file others open
(`sharedOf`): share it from Teams. A co-author's change synced in while it is
open is never written over ("A Docket file that changed there" below).

New offers only what opens ready to edit there (`offersIn`): the
workspace's folder every kind; a library a folder and a text file always, a
sheet where a maker writes `.xlsx` or this host has Excel (a Mac with
`/Applications/Microsoft Excel.app`), a document or a deck only once a
maker writes `.docx` or `.pptx`; a library in the Windows VM the same, less
this host's Excel (it stands behind no file there), and nothing where its
helper makes nothing. Asked for
another, the host says so in one sentence ("A document cannot be made in
Esports Staff yet. Make it in Word, or in your workspace's folder.").

The name is his (its form's extension added when it is missing) or the
kind's ("Untitled document"), made free against the folder's names read
case-blind ("Untitled document 2"). The bytes come from, in order: a
template (`from`, any file he may read of a form the kind opens there, in a
library the Office form or, for our own template, ours: a `.docx` starts only a
Word file there and a `.tcdoc` only a `.tcdoc` (`templateExts`); one
from another place is a copy of it, so Teams files stay in Teams and one
into a shared place is asked first; the made file keeps the template's
extension), the kind's registered maker (`registerFileMaker`: it writes in
a private folder under `<userData>/work-files/staging/`, which goes once
the file is put in place), or Files' own blank. A text file starts empty.

The blanks are `resources/work-files/blank/blank.{docx,xlsx,pptx,tcdoc,tcsheet}`,
written once by `bun scripts/gen-work-files-blanks.ts` and checked in: the
Office files are the least each format needs (the deck by pptxgenjs, one
blank wide slide), the `.tcdoc` is an empty document as the documents
service stores one, the `.tcsheet` an empty sheet as the sheets pillar
makes one (its title is "Untitled sheet" whatever the file is named). They
ship as the app's own files (asar is off, nothing excludes them) and are
found from `appRoot()`, in a dev tree and the packaged app alike.

**Rename** keeps the folder, takes his whole new name (`checkName`), and
never lands on anything: a taken name is "A file named "x" is already
there."; a change of case alone is a rename. A place's top is not renamed
or moved, and a file a save holds is refused ("A thread is writing in this
file. Try when it is done.").

**Move** inside one place is one rename per thing into the folder; a taken
name is that thing's refused row, and the rest still move. The window's
toast says what went with Undo (`carryTo`'s `back`), which moves the
answered entries back to the one folder they were in through the same
`move`, bound to each as the move left it: the request's origin is
`{from: 'window', things}`, each thing's key and version (`size:changed:`, a
folder's size 0; acts.ts `boundBack`), and the host checks each under its
lock just before it moves it, as a held act's (`boundThing`, `boundGuest`,
`boundDrive`). A file put at the new name since, a folder filled since (its
change time moved) or one of the same name made in its place is refused,
"x changed since, so it was left as it is.", and stays. A move whose answer
names no change time for a thing offers no Undo. Rows of a lens, which live
in many folders, and a copy offer none. Across places,
the workspace's folder into a library or one channel's library into
another's, it is a copy, checked whole, what hangs on the file carried to the
copy (an open `.tcdoc` or `.tcsheet` tab with it), then the source to Trash
through `trashAfterMove` (`setTrashHook`, Trash's build), or a library's to
its computer's own bin (`trashInLibrary`). Our own document or sheet keeps its
form. A Trash
that fails carries everything back and takes the copy away. A move out of a
library into the workspace's folder is refused by the grammar ("Files of General are copied out, never moved: copy it instead.").

**Copy** never means to replace: a taken name gets the next free one
("notes 2.txt"). Into a library it is asked first; out of one it is
refused.

**Not between computers yet.** The things' own host carries them on its
own disk (`copyNoReplace`), so a move or a copy into a folder of another
computer cannot work. The window does not offer one: Move to… and Copy
to… leave Move Here and Copy Here off in such a folder with "Copy between
computers is not available yet." (or Move), and a drag onto it is not
taken (model.ts `carryRefusal`: the grammar first, then `place.env`). A
press that fails anyway says why on the dialog's own line
(`workErrorWords`), and the dialog stays on that folder.

**The dialog's walk** (MoveDialog.tsx). It opens in the folder the things are
in with Move Here greyed and no note ("already here" is no refusal of the
place's). New Folder stands at the trail's end, 8px from it, where the place makes folders
(on a row of its own where the box cannot hold 8rem of trail beside it)
and the grammar lets it (`makeIn`, as New → Folder); the folder made is the
one he then stands in. Its places are the sidebar's (`placeItems`: the
workspace's folder, then each library under its team, with `placeIcon`'s
glyphs), under Recent: the three folders he last moved or copied to
(`recentFolders("move")`, the window's localStorage per workspace; Save As
keeps its own under "saveAs"), each read again against the places listed now,
so a place gone is left out and one still listed carries today's state.

**What a rename or a move carries** (`files/moved.ts` `fileMoved`). The
file moves on disk first; then one savepoint carries, for the file or each
file under a moved folder:

- every pillar's `registerFileMoved` hook, once per file;
- the documents pillar's rows by a `.tcdoc`'s path (`fileDocName`):
  `work_docs_threads` and `work_docs_mode`, read here by name and skipped
  when the table is not there;
- the `source` of every canvas item that names the file or lies under a
  moved folder (`{at:'file'}` and a Microsoft file by its path, whose shown
  name follows), with its title when it was the file's name, and its `rev`;
- the `source` of a media version (`work_media_versions`) and of a
  meeting's recording (`work_meetings`): rows kept by item, but those
  pillars play the file from that path;
- the `file_key` of the PDF's and the media pillar's rows (their own
  hooks, `moveFileKeys`), so a tab and a thread on the renamed file still
  share them;
- his marks (`work_files_marks`, by key: a star and a recent follow), and
  the tabs (`work_files_tabs`: a file tab's key and name, a page tab that
  stands in a moved folder), under a new revision;
- what a copy of the file hangs on (`moveCopies`): a copy tab's `copyOf`
  and name, the copy's record (`work_files_copies`), a Word file's record
  (`work_files_word`), a Save As link's file (`work_files_links`) and the
  body last read of it (`work_files_bodies`), by host and path, a guest path
  in the VM among them; and a moved `.tcdoc`'s Word file and links (`doc`),
  so a renamed kept document still saves to its Word file and still counts
  as shared (docs/target.ts `keptForWord`). Before, a copy tab renamed from
  its own header sent his next edit to the old path and kept it beside the
  renamed file as "(mine)" (.temp-code/plans/landed/F-files-nine.md, 1).

His window sends what an open tab on the file holds before it asks for the
rename or the move (acts.ts `unsavedIn`, the delete's own send), and the
open text's session follows its item's new `source` (fileSession.ts
`follow`): his next words go to the new path by the version he read, which
a rename keeps. A save the old path answered "moved or deleted" in between
is sent again to the new path. A folder's word that something changed, or a
move, that comes while a read of the whole file is out (the first open, a
Reload) is noted, and that read reads again before its text and its save
line go in (`FileSession.noted`), so the line never says Saved for a file
the folder has since replaced; his edits made meanwhile stay, and the line
says the file changed. One that comes while a save waits for its answer
is noted too, and the save looks at the file again before it ends: the
line says Saving until that look is back (looked at again while notices
keep coming during it, three looks at most, `SAVE_LOOKS`), then Saved when
the file holds his write, else that the file changed; a look that fails,
or a save whose looks ran out, says no Saved time (`unconfirmed`), and its
line's timer is disarmed; a later write still meets the host's version
check. A look that finds another writer's newer file ends the save there:
the reload runs on its own, and the line names no save until it has put
the file as it is in place.
Before, a read whose answer crossed in parts was
installed as Saved after the folder's push for a newer file had already
passed it. Before, a plain file renamed from its open
tab kept only the words from before the rename, and closing asked to lose
the rest.

A file of another host (his Mac's OneDrive, from a box workspace) moves on
that host, whose own `fileMoved` knows nothing of the copy the workspace's
host keeps. So his window, once a rename or a move it asked of that host
lands, tells the workspace's host where each thing went
(`work.files.copiesMoved`, acts.ts `copiesFollow`), whether or not a tab
here shows the file: a closed tab's waiting copy, a Word file's record and a
Save As link follow as an open tab's copy does. A follow whose answer did not
come is asked again (after 1 s and 4 s). A rename or move whose open tab's
words did not go into the file is refused in the window before it is asked
("What x holds has not gone into the file yet, so it stays where it is."):
the editor could not hand them to the new name. The host re-points that workspace's records of the copy
(`farMoved`), his own act only (his window or a key that may approve),
never for a file of its own and never across two hosts. A move's things are
paired with where they went by a name one thing alone holds, never one the
move refused (`movedPairs`); a record already at the new path is never
dropped for the one that moved, which stays, with its tab, where it was. A
send on its way when the file moves is sent again to the new path, never
answered as gone (`sendOnce`). Nothing is read or
written on a disk there, and a record pointed at the wrong file still
writes only over the version it read.

A follow that never landed is made good by the file's own host. Each rename
or move there is kept in its journal (`work_files_moves`: old path, new path,
when, in that host's clock; 90 days; `fileMoved`). A copy sent to a path
moved after the version it was made of (`writeBack`; `base`, the version a
Word file's save first read, when it sends a later one) is that moved file's
(moved.ts `movedAway`, followed through later moves): nothing is written at
the old path, even over a file of the same bytes and time put there since,
and the answer is `{conflict: {gone, movedTo}}` when the same door admits the
new path. The workspace's host re-points every record of the file
(`deliver`, `farMoved`) and sends again to the new path (a copy by
`sendOnce`, a link by `putOver`). A file made at the old path after the move
has a later change time, so a copy of it is its own. A Word file's save that
finds nothing at all at the old path still waits as gone: it reads the file
before it sends, and that read is told of no move. The fence lets a remote key name the
other host's paths in this verb alone (`ELSEWHERE_METHODS`).

A fault anywhere rolls the savepoint back and the file is moved back. Once
it lands, each owner's canvas list is said again (`ctx.canvas.announce`)
and the tabs' revision is pushed. A rename made outside TempCode carries
none of this. What the documents and sheets builds keep by path beyond the
two tables above (a document's history journal, a sheet's suggestions,
mode and charts by `file:<path>`) is theirs to carry through
`registerFileMoved`.

**Callers.** His window and a remote key (with `approve` where others can
open the place) change files now; another host of his only with where the
change began; a thread changes files through the `files_*` tools alone
("Agents"): the wire refuses its change outright (`THREADS_BY_TOOLS`).
## Trash

`files/trash.ts`. Trash keeps the bytes of the workspace's own folder; a
library's delete goes to the computer's own bin and Trash keeps only its row
("A delete in a library", below).

The window's Trash hears its own push: each change pushes `work.files` with
`at` Trash's place key (`changed`), and the listing's `pushKey` names Trash by
that key, so a delete from another window, a thread or Undo shows at once
(journey J15). Put Back and Delete for Good read Trash again once the host
answers, so the row leaves at once. Trash is a list alone (no view switch;
View options keeps its rows, order and grouping); its columns are Name, Was in
and Deleted (the row's `changed` is `deleted_at`). Empty, with a Teams or
OneDrive library listed, it says where a library's delete went ("Files deleted
in Teams or OneDrive are in their own recycle bin.", `LIBRARY_BINS`).

- **A delete** (`trash`) is journalled in `work_files_trash`. For each file
  or folder, under its lock: the row is written first, `moving`, holding the
  file's ref, its name, the place and the folder it lay in (`was_at`); then
  the bytes move to `<userData>/work-files/trash/<workspaceId>/<id>/<name>`
  (folders made 0700), outside the folder so no listing and no thread's walk
  finds them; then the row is `held`. The move is `moveNoReplace` with a
  fence of the workspace's folder and the Trash folder: a rename on one disk,
  else a copy synced and read back, then the source removed; a folder over
  2 GB across disks is refused in its sentence. A file a thread is writing
  in is refused ("A thread is writing in this file. Try when it is done.").
  A Files tab on the file, or on anything in the folder, closes once the row
  is `held`, its item with it, and Go to forgets the name then; a move that
  fails leaves the tab, its item and the name. His window sends what such a tab still holds before it
  asks (acts.ts `trash`, `unsavedIn` through canvas/flush.ts, the close's
  bounded wait), so Trash and Put Back keep his last words; a tab whose
  words failed or ran late asks first ("Changes to Notes.txt are not
  saved." Delete Anyway), and Cancel deletes nothing. The answer's `trashed` holds the row ids: Undo is a
  `restore` of them. The same `op` again answers the same and moves nothing.
- **The Trash lens** (`list {at: {at:'place', id:'trash'}}`) lists the
  workspace's `held` rows, newest first, 500 at most: `key: 'trash:<id>'`,
  `ref` and `folder` null, `changed` the time of the delete, `where` the
  place and the folders it was in. A remote key can see and put back only
  the rows it could name. The host checks a VM row against the same
  OneDrive mounts as its delete, a disk row against the disk fence, and a
  Drive row by whether the key can reach the workspace's folder.
  `places` gives Trash after Starred to the workspace's own callers.
- **Put back** (`restore`) claims each row by `UPDATE … SET state =
  'restoring' WHERE id = ? AND workspace_id = ? AND state = 'held'`: only
  the caller whose UPDATE changed the row goes on. Another workspace's row,
  one not held, or one a key could not name is that id's `refused` entry,
  "That is not in Trash any more." The bytes go back to the folder they were
  in, or to the folder's top when that folder is gone, under a name nobody
  has there ("notes (restored).txt", then "notes (restored) 2.txt"); each
  entry's `where` says where it went. Then the row and its Trash folder go.
  A move that fails returns the row to `held`. A key that may operate puts
  back his own files; a row of a library (it is in that computer's bin), one
  whose folder others can open by its real path, or a Drive file Drive says
  is shared (asked then; no answer counts as shared) needs his window or a
  key that may approve, as its delete did (`pressesFor`): a batch with one
  such row is refused whole, "Others can open this file: …", and nothing moves.
  The selection is admitted whole before any of it runs (`admitRestore`,
  ahead of the LifeOS branch, which puts its own rows back first): a LifeOS
  row LifeOS says others can open counts too (`lifeosTrashShared`), and a
  `lifeos:` id in the batch is no way past the check.
- **Empty Trash** (`purge`, `approve`, never relayed) claims rows `held` →
  `purging` the same way, removes their bytes, then the rows; with no `ids`,
  every held row of the workspace. A restore and a purge racing for one row
  never both win and never both lose.
- **Who sees the presses.** Put Back, Delete for Good and Empty Trash are
  offered only where this window's key may call `restore` and `purge` on the
  Trash's host (`linkMay`, docs/agents/work.md "The switch"; `actsFor`'s
  `restore` and `purge`). Files' Allow note says "Changed from a computer
  that manages <host>" in its press's place for a key that may not write the
  workspace's settings, and "Open copies here" is not offered to one that
  may not turn the copy on.
- **The boot check** (`settleTrash`, at the module's start) puts right what
  a dead process left: a `moving` row whose bytes are in Trash becomes
  `held`; one whose bytes are still in place is dropped with whatever part
  reached Trash; a folder copied to another disk whose source was half
  removed is held and what is left of the source stays, so nothing is lost.
  A `restoring` row is dropped when its bytes left Trash, else held again. A
  `purging` row is purged.
- **30 days.** Rows held longer go, bytes and all, at the start and once a
  day (`purgeOld`, on the journal's daily timer).
- A deleted workspace's rows go with its other rows, and its Trash folder
  with them.
- `trashAfterMove(ctx, workspace, path, op)` is the last step of a move
  across places: the checked copy's source, a file of the workspace's
  folder, goes to Trash under an id of its own within `op`, and its row id
  is answered. A source in a library goes to its computer's own bin
  (`trashInLibrary` with `locked`, the move holding the file's lock), or,
  on a drive with no bin, is deleted for good: his question or the held
  card said so (`noBinWords`). A move's copy is checked whole first: every
  file's size and sha256, read back from the copy itself, whatever its size
  (`copyNoReplace {whole}`; a plain copy hashes files of 64 MB or less). The
  read-back is from the copy, not its kept version, which skips the hash on
  a network drive and made every checked copy onto one fail. A copy that
  does not match is removed and the source stays ("The copy of X did not
  match it, so the copy was removed and X stayed where it was."); a source
  that will not go takes the copy away again. Either way nothing changed.

## A delete in a library

A file or folder in a Teams or OneDrive library goes to the bin of the
computer that holds it, never deleted for good; OneDrive then takes the delete
to the library's own recycle bin. Pressed in the row's menu, with ⌘⌫ (on a
PC the Delete key), or from the bar for many.

- **Asked once.** Others can open the place, so his window asks first, in the
  house confirm with Cancel focused: "Delete Testing.pptx for everyone?" (or
  "Delete 3 items for everyone?") over the place's audience sentence by the
  team's own name ("Everyone in Sport Programs can open it.", `deleteAsk`).
  Where a copy of it open in a tab holds changes that have not reached it
  (its tab's `back` is `sending`, `changed`, `away` or `refused`), the line
  adds "Changes in its open copy that have not reached it are lost." The
  host refuses the change without `asked` ("Others can open that place: the
  window asks before this change."), a remote key without `approve` ("…this
  key may not change it."), and a thread's from the wire
  (`THREADS_BY_TOOLS`).
- **The bins** (`SystemBin`; files/bin.ts and trash.ts `systemBin`):
  - **A Mac:** the Trash through `NSFileManager.trashItemAtURL`, the call the
    Finder's own Move to Trash makes, from AppleScriptObjC by `osascript`
    (`MAC_TRASH`; JXA's out-parameters crash osascript after the move on
    macOS 27.2). It fails, and leaves the thing, where the volume has no
    Trash, rather than delete it ("Plan.docx could not go to the Trash, so
    it was left where it is: …"), and answers where the thing now lies (the
    Trash may rename it, "Plan.docx 19-03-51-628.docx"). A bin whose answer
    fails after the thing has left still keeps its row, with no way back by
    path.
  - **The Windows VM:** the helper's `files.recycle`
    ([work-teams-files.md](work-teams-files.md)), whose sink cancels a
    delete Windows would make for good (too big for the bin, a drive with
    none, the bin turned off) and says where the thing lies in the bin.
  - **A PC host:** the same helper verbs, through its own tc-office
    (`desktopHelper`, office/index.ts).
  - **A cloud's folder (the VM, a PC).** In a folder OneDrive syncs, Windows
    deletes and names no Recycle Bin entry: the cloud keeps the thing in its
    own recycle bin online. The helper looks: gone, it answers `gone` (where it
    went: the Teams site's or OneDrive's bin online under a cloud's sync root,
    else deleted with no bin on that computer; work-teams-files.md); still
    there, nothing went. The bin's `put` answers `{ gone }` (`BinGone`,
    bin.ts), `trashInLibrary` and `vmRecycle` keep no row for it, since
    nothing here can put it back (no Undo, no Put back, nothing in Trash), and
    the delete's answer lists it in `FileDone.gone` with where it went
    (`goneWords`, trash.ts: "It is in the Teams site's recycle bin online.").
    A Mac's Trash call never answers this way: it moves the thing or refuses.
  - Linux has no library; `gio trash` stands for it, with no way back by
    path.
- **The row.** `trashInLibrary` (disk) and `vmRecycle` (VM), under the
  file's lock: a file a thread is writing in is refused; the place's own top
  is refused ("A place itself cannot be deleted."); a
  `work_files_trash` row is written `moving` with `provider: 'onedrive'`,
  the bin is asked, and the row is held with where the bin said it lies
  (`bin` in its ref JSON). Only once the bin has taken the thing does a
  Files tab on it, or on anything in the folder, close (by its library key
  and by the plain key a copy's tab holds). A copy's tab closes through the
  copies' own `copyDeleted`: his window sends `writes`, each open copy's
  writes his question showed by the key of its file (acts.ts `writesIn`,
  read after what the tabs held went in), and the unsent changes go only
  where the copy has none or no more writes than that. A copy written after
  his press (while the bin was slow), or one with unsent changes the
  question never showed (no `writes`: an older window, a thread), is kept
  and sent as a closed tab's is; its file gone, it waits as gone with its
  bytes. A bin that refuses leaves no row, the file, and every tab on it
  with what its copy had not sent; its refusal is that file's line in
  `refused`. No bytes are kept here.
- **Absent, away, unknown.** Only the disk's own word that the thing is gone
  (ENOENT or ENOTDIR with the place's top still there, trash.ts
  `presenceOf`) says a bin that failed moved it. A top that cannot be
  reached (a mapped drive whose network went) is `away`, any other failed
  look `unknown`: no row stands, no tab closes, no name is forgotten, and
  the refusal carries `unknown: true` ("J: stopped answering mid-delete.
  Look in its folder once it is back."), which his window titles "Delete
  not confirmed", never "Nothing was deleted" nor Deleted with Undo. A
  delete for good on a drive with no bin removes only the thing he was
  asked about: one that took its name since (another inode) is left.
- **Undo and Put back** (`restore`): a row with `bin` goes back from there
  to the path it had, never over anything ("Plan (restored).docx" beside one
  of its name). A Mac uses an exclusive rename for files and folders
  (`renamex_np` with `RENAME_EXCL`). If sync takes a candidate name during
  Put Back, the host tries the next name. When the volume refuses the move,
  the item stays in the Trash. The VM and a PC ask the helper's
  `files.restore`, which moves the bin's `$R` item only when the bin's
  own `$I` record names that same path, then drops
  the record, as Explorer's Restore does. Gone from the bin: "That is not in
  the Trash any more." or "…Recycle Bin any more."; its folder gone: "The
  folder it was in is gone. Put it back from the Trash."; a helper built
  before `files.restore`: "Put it back from the Recycle Bin in the Windows
  VM."; a row with no `bin`: "Put it back from the recycle bin."
- **Another host's workspace.** His window asks the file's own host, even
  for a workspace another host keeps (a Mac's OneDrive from a box
  workspace): that host keeps the row (`binRows` in handle.ts gives such a
  workspace a stand-in that holds library rows alone), Undo asks it again,
  and the window closes the workspace's own tabs on the file afterwards
  (`work.files.tabClose` with `discard`, acts.ts `tabsOn`). Such a row is in
  that host's Trash, not the workspace's.
- **A thread** deletes there only through `files_trash`, held as a
  `file.act` (verb `trash`) that runs on his press alone ("Agents").

## Between two computers

A thread's copy of a file from a shared place on one of his computers into a shared place on another (his PC's R:
into the Teams folder his Mac or the box's Windows VM syncs, and every other direction): files/carry.ts, the
owner's word of 2026-12-02 that the rest be finished. A copy, and a move: the same copy, then the original's delete.

- **Asked.** `files_copy` with `to.host`, or a destination place found on another computer when the files' own has
  none of that name (tools.ts `intoNamed`). The grammar (`refusal`) allows a copy between two computers' shared
  places for a file of `CARRY_MAX` (1 GB) or less and for a folder (below), and says the rest before anything is held:
  a bigger file ("… is over 1 GB, too big to copy between computers. Copy it on Purdue PC into a folder OneDrive syncs
  there."), a move out of a place that takes no delete. 1 GB because the press carries it at his VPN's measured rate
  (about 0.45 MB/s from his R:, F-pc-drive-speed), about 40 minutes; the press may run `CARRY_MS` (90 minutes).
- **Held** as one `file.act` with the files' host in `host` and the folder's in `request.to.host`, so the digest
  binds both ends; each end's sentence says its computer ("from R: Esports on Purdue PC to RecWell, Sport Programs
  on MacBook"). The hold looks at each thing on its host and the name in the folder on the folder's host.
- **Pressed** on the workspace's host: the things on their host and the folder on its own, each as held (stale
  otherwise: a file changed, a name taken there). Then `carryAcross` reads each file from its host a piece of 4 MB
  at a time (`work.files.carryRead`) and hands each piece on to the folder's host as it comes (`work.files.carryPut`),
  making the sha256 as they pass: the workspace's host writes no byte of the file to its disk. The folder's host
  stages the pieces in `<userData>/work-files/carry/` (never in the library, which would sync a half file), checks
  the whole against the sha256 sent with the last piece, then lands it under exactly the name the card showed
  (carry.ts `land`): copied beside it under a name of its own (`~$tc-carry-<16 hex>.tmp`, Office's temporary
  shape), read back whole (`copyNoReplace {whole}`), then given its name in one step, never over anything (a hard
  link, else on a disk without them a rename once the name is seen free). A `.landing` note beside the staging names
  that temporary file until it is done, so a computer that stops part-way leaves no half file under the real name,
  and its next start removes the temporary one (`pruneCarry`). In the Windows VM the helper does the same
  (`files.carry`, `files.land`, work-teams-files.md). Both ends refuse a call without the act's own digest, a thread
  and a key without his press; the first piece holds the file to its key and version (`boundThing`, `boundGuest`),
  the folder to its key (`boundInto`).
- **What the row says.** A file that changed while read, a link that drops, a computer that stops: that file's
  row, nothing of it in the folder, what was staged let go (`carryDrop`), "MacBook is not reachable now. Nothing
  changed; press again." A stop during the last piece is looked at on the folder's host (`seenAfter`): there is
  Sent, not there is not sent. What a computer staged when it stopped goes at its next start (`pruneCarry`), and
  any left six hours goes at the next copy.
- **A move** (`files_move` with `to.host`) is the copy, then, for each file only once its copy landed and was checked
  on the folder's computer, the original's delete on its own computer (`work.files.carryTake`, bound to the act's
  digest and the file's held version): a library's to that computer's own bin, a drive with no bin's for good (the
  card said so: "R: has no bin: once the copy is checked, Roster.xlsx is deleted from R: for good."), a file of the
  workspace's own folder to Trash. A copy that did not land deletes nothing. An original that will not go (its bin
  refused, its computer gone after the copy) stays, its copy stays too, and the row is Sent with both said: "Copied,
  but the original stayed on Purdue PC: Roster.xlsx (…). Delete it there, or ask the thread again." (tools.ts
  `movedAcross`), never "nothing changed". Taking a landed copy back across a link would be the riskier act.
- **His own window** (Move to…, Copy to…, a drag): a folder on another computer is offered where the grammar lets the
  things go (`carryRefusal`, model.ts: a place others can open). After his window's question (the no-bin sentence in it for a
  move out of R:), the press goes to the workspace's host as `work.files.carry` (acts.ts `carryBetween`), which runs
  the same checks and carry as a held act's press (tools.ts `carryFromWindow`: his press alone, `asked`, each end on its
  computer, the grammar between their places, the name free there), its looks as his window, not a thread. Each file's
  pieces are pushed as `opening` progress keyed by its row (`openingTag`), and the row reads "Moving… 4.0 of 9.0 MB";
  the toast says Moved, or Copied with why where an original stayed.
- **Each look alone.** A held act's checks stat each ref by itself (`statEach`): `work.files.stat` of several on a
  network drive answers null for each without looking, which read as gone.
- **How far.** A held copy's Outbox row counts its bytes, a folder's its files ("38 of 212"), work-outbox.md "How far
  a press has got".

### A folder between two computers

The owner's word of 2026-12-02: his job is moving R: folders. One held act carries a folder whole, file by file, each
file exactly as one file above.

- **Asked.** `files_copy` or `files_move` of one folder (a folder goes by itself: "Between two computers a folder goes
  by itself: …"). The folder is walked on its own computer (`work.files.carryTree`: disk `readdir`, links skipped; the
  VM's `files.list`), at most `CARRY_FILES_MAX` (2,000) files and folders. `treeRefusal` (src/shared/work/files.ts)
  says before anything is held a tree with too many, one file over 1 GB by its name ("Rosters/Day 1.mp4 is 2.0 GB;
  between two computers a file of 1.0 GB at most is moved, so nothing of Rosters was held. Move that file on its own
  computer first."), or over `CARRY_TOTAL_MAX` (2 GB) in all. The card says the tree (`treeWords`): "Copy Rosters
  (212 files, 1.4 GB in all; the largest, Day 1.mp4, 900 MB) from …". The held thing carries the tree, each file's
  path inside, size and version, so the digest binds it.
- **Stale: refuses whole.** The press walks the folder again; a file added, gone or changed since the hold is stale
  and nothing goes: "Rosters is not as it was when this was held (added since: Late.txt; changed since:
  Spring/Captains.docx), so nothing was done." The safer of the two: a press never carries a tree he did not see.
  What an earlier press of the same act carried is that press's and not a change.
- **Pressed** (tools.ts `carryFolderPressed`, carry.ts `carryFolder`): the folder and every folder inside made on the
  destination's computer first (`work.files.carryDirs`: the top made only where its name is free, the rest in order of
  depth; empty folders too), then each file as one file above, its pieces under `${op}:f<n>`, read by its path inside
  the held folder (`rel` and `expect` on `carryRead`, `carryPut`, `carryTake`: each end checks the folder's key and the
  file's version, and builds the path from checked parts, never `..`). Each landed file is written to
  `work_files_carried` (act and digest, path inside, landed or taken) on the workspace's host.
- **A move**: each file's original goes (`carryTake` with `rel`) only once its own copy landed and was checked; when
  every file has gone, `work.files.carryPrune` removes the folders inside, deepest first, and then the folder itself,
  each only if empty. An original that will not go stays, and the row says so as for a file.
- **A cut part-way.** What landed stays landed and checked; nothing half-written stands under a real name (`land`
  above). The row is not sent and says how many: "38 of 212 files of Rosters were copied into Esports
  Staff, Events, each checked there; 174 files did not go: Purdue PC is not reachable now. Press again to carry the
  rest; what went stays." A computer that stops ends the rest at once, with the same words. A file whose last piece
  went and whose answer was lost with its computer is journaled `landing` and said so ("Day 1.mp4 may have landed
  as it stopped; the next press looks.").
- **A second press** carries only what the journal does not hold: a landed file is not written again (a move's
  landed file only has its original taken), the top folder is not asked to be free again (`resume`), and a `landing`
  file is carried again with `again`: a file at its name whose bytes are exactly these (sha256, read there) is that
  copy, any other refuses as a taken name. Each press has
  its own operation id (`pressOp`).
- **His own window**: Move to… or Copy to… of one folder runs the same walk, bounds and carry (`carryFromWindow`), the
  row counting bytes as for a file; "Copied Rosters: 212 files." A cut there says what did not go; his next press
  starts fresh, and a name taken by the first try's top folder is said so.

## The Windows VM's verbs

`files/vmVerbs.ts` (F8), for a library OneDrive syncs in the box's Windows VM.
The wire is the same `make`, `rename`, `move`, `trash` and an editor's `read`
and `write`; each passes `locate` (the guest path held to a mount by name,
`vmLibraryOf`) and the door (`admitWrite`) exactly as the same verb on this
host's disk, runs under its operation id (`runOp`) and the file's lock by its
key, and answers `FileDone` built from what the guest answered, so nothing is
listed again to answer. The guest's helper does the change
([work-teams-files.md](work-teams-files.md) "The Windows VM": its change
verbs and their journal) and holds both ends to OneDrive's mounts again.

- **What `can` says.** `guest.status` answers the helper's change verbs
  (`verbs`), kept with the rest of what the VM was last read as (`vm:status`,
  `vmVerbs`); `placesIn(library, state, verbs)` gives a VM place
  `vmCanOf(verbs)`: `make` with `files.mkdir` and `files.write`, `rename`,
  `move`, `edit` with `files.write`, `trash` with `files.recycle`, and
  nothing at all without `files.outcome`; Put back asks for `files.restore`
  when it runs. An older
  helper answers no `verbs`: nothing is offered, nothing is asked of it.
- **New**: a folder (`files.mkdir`), a text file (`files.write {dir, name}`
  with no bytes), an Office file only where `offersIn` offers it (a maker's
  blank written here and sent as the new file's bytes). The free name is read
  from the folder's listing, case-blind. A template is refused ("A file in
  the Windows VM is made blank. …").
- **Rename and move** keep to one place: a move to another place, VM or not,
  is the grammar's "Files in the Windows VM cannot go to another place yet. Open it there."; a copy there is "Nothing can
  be copied in General from here.". Each thing of a move is one
  `files.move`, a taken name its own refused row. What hangs on the file
  (items, star, recent, tab) follows it (`fileMoved` with `guest`, by the
  path's prefix: no hook or document row is kept by a file there). A held
  act's press checks each thing first as the guest's helper finds it
  (`boundGuest`: its key and `files.stat`'s `size:modified:`), and a move
  its folder's key; another file there now is stale, and the guest is asked
  nothing.
- **Edit**: `work.files.read` of a VM file, for his own window only, answers
  its bytes and the version the helper reads (`size:mtime:sha256`, as
  `versionWord`); a file kept in the cloud is never read ("Download it
  first"). `work.files.write` sends `files.write {path, data, expect}`: a
  stale version is the save's conflict, a gone file `{ gone: true }`, his
  copy beside it "Name (mine).ext" through `files.write {dir, name}`.
- **Delete** (`trash`): asked first ("A delete in a library"), then
  `files.recycle`, the Windows Recycle Bin, never a delete for good; a
  `work_files_trash` row with `provider: 'onedrive'`, no bytes here and the
  bin's path, listed in Trash under its place's name and folders; Put back
  and Undo are `files.restore` (`vmRestore`). The host writes the helper's
  operation id in the row before asking the bin. A pending row with that
  id survives a restart.
- **A lost answer.** Each thing is asked under the guest operation id
  `tc-files:<op>:<n>` (`guestOp`). An answer lost on the way back is asked
  once more with the same id, which the guest's journal answers without doing
  it twice. If both replies fail, the change throws `OpLost` and `runOp`
  lets the caller try the same `op` again. A delete keeps its pending Trash
  row and helper id even if the window tries again with a fresh `op`.
  The next Trash listing checks `files.outcome` without waking the VM.
  A confirmed delete holds the row for Undo and closes the tabs; one
  confirmed only by that later look keeps the copies (sent, then kept as
  gone), since he may have typed in them after his answer was lost. A
  confirmed refusal drops the row. While the outcome is unknown, the
  row stays pending and the tabs and copies stay open.
- **Who.** His window; a remote key with `approve` (every VM place is one
  others can open), and the listener passes the guest path for `make`,
  `rename`, `move` and `trash` (`GUEST_METHODS`); a thread is refused until
  F5, then held; another host of his only with its `origin`. An editor's
  `read` and `write` there are his own window's alone.
- **Pushes.** A changed folder in the VM is pushed as `work.files {at}` with
  no `path` (a guest path is no path of this disk; any key that may read
  names the VM's libraries by the guest-path rule), and its kept listing is
  dropped (`forgetVmList`).

Not yet: a template, a copy, an upload, a move across places in the VM, and
an Office file where no maker writes its form.

## Google Drive

`files/places/drive.ts` (the place and its listing), `files/driveVerbs.ts`
(the verbs and their door), over `google/drive.ts` (the Drive calls, through
the google pillar's own `drive.file` tokens; work-google.md "Drive in
Files"). This is the narrow form of the plan's question 1: TempCode may see
only the Drive files it made or he picked, and no wider Google scope is ever
asked for.

- **One place per Google account of the workspace**: the accounts LifeOS
  holds (`calendarOps:accounts`) that allowed Drive files and that LifeOS
  files under the workspace's sector. An account with no sector belongs to no
  workspace. The place's id is `drive:<account>`, its kind `drive`, its name
  the account, `shared: false` (the place itself is his own), `makes`
  Document, Sheet, Deck and Folder, and its top `{ at: 'drive', account,
  folderId: 'root' }`. The accounts are read at most once a minute
  (`driveAccounts`); `places` waits 1.5 s at most for a first read. With no
  such account, or LifeOS signed out or away, the place is absent, never a
  fault. `locate` checks every Drive folder and Google file against the
  accounts as last read (`accountsHeld`, refused "That Google account is not
  one of this workspace's."), and the handler reads them before it locates
  one.
- **What it lists**: only what `drive.file` lets TempCode see, the files
  LifeOS's Google client made and the ones he picked. The top is My Drive's
  top and every item whose folder TempCode cannot see, so a file he picked
  from a folder of his shows there. A folder lists its children out of the
  bin. Drive is read a thousand at a time, 10,000 at most (`more` past
  that), kept 5 s, put in the host's order here (folders first) and cut into
  pages of 500 by the disk's own keyset cursor (`cutPage`); a folder that
  changed between pages answers `stale`. A Google type's kind is read from
  its type (a Doc named "Plan v1.2" has no extension). Anything else (a
  picked .xlsx or .pdf) is listed as `other`: no editor here reads it, so no
  row draws it as a kind an editor shows. It opens in a tab as its facts, with
  Open in Drive. `by` is Drive's last modifier. The trail is the place, then the
  folders above (eight at most) that TempCode can see. `stat` asks Drive
  again; what it may not see, or what is in the bin, is null.
- **Who else can open a thing** (`othersCan`, `itemShared`): Drive says it
  was shared, it lies in a shared drive, someone else owns it, or Drive's
  facts do not say; and anything in a folder others can open, or in a folder
  TempCode cannot read the facts of (the host cannot tell). My Drive's own
  top is his: its id, which `drive.file` cannot read, is learned from what
  is listed under `root` (`topIdOf`). A move or New
  into such a folder counts as a change others will see.
- **Add from Drive** is the pillar's Picker, `work.google.pick {account}`
  (capability `local`: the machine's own window; work-google.md "Picking a
  file"). What he picks joins what the client may see, and the pick drops
  what was kept of that account's listings, so the place shows it at once.
- **The verbs**, each one Drive call after the one door (`admitDrive`: each
  thing's sharing read from Drive now, then `admitWrite`):

| Verb | Drive's call |
|---|---|
| New | `files.create {name, mimeType, parents}`: an empty Google Doc, Sheet, Slides deck or folder, "Untitled document" then "Untitled document 2" against the names TempCode sees there. A text file and a template are refused |
| Rename | `files.update {name}`. The id stays, so a tab, a star and a recent follow with nothing to carry |
| Move | `files.update ?addParents=…&removeParents=…`, one call, within one account's Drive. Out of it, or into it, is the grammar's "A Google file lives in Google Drive. Export a copy instead." |
| Delete | `files.update {trashed: true}`: Drive's own bin, which keeps it 30 days. A Trash row with `provider: 'drive'` and no bytes here; his window asks first when others can open it ("Delete for everyone?"). A tab on it closes only once Drive answered: a refusal or a lost answer leaves the tab, the name and no row |
| Put back | `files.update {trashed: false}`: back in the folder it was in |
| Copy, upload, edit | not offered |

  Each runs under its operation id with the thing's lock by its key, and
  pushes `work.files {at}` for each folder that changed and the place's top
  (`driveChanged`). A rename and a move keep what each thing was before (its
  name and folders, `before`) in the journal's row, for an Undo. Empty Trash
  drops the row only: nothing here deletes a Drive file for good, Drive
  empties its own bin. A tab on a file that goes to the bin closes. A row a
  dead process left `moving` is dropped at boot (the file is in its folder
  or in Drive's bin); one left `restoring` is held again (a second Put back
  does no harm).
- **Who.** His window: every verb, a shared thing's delete after its
  question. A remote key: only one that may name the workspace's own folder
  (`ctx.reaches`), and `approve` for a change to a shared thing. A thread:
  through the `files_*` tools, naming a thing by its path of names in the
  place (`Events/Brief`), each step found by name (`driveRefIn`; two things
  of one name are refused, since Drive lets names repeat). Its change to an
  unshared thing runs at once with a Result and an Undo (a rename back, a
  move back to the folder it came from or, for a folder TempCode cannot see,
  to the place's top, a made thing to the bin, a delete put back); to a
  shared thing, or into a shared folder, it is a held `file.act`, which runs
  on his press as his window's change once the press finds each thing's key
  and version (`size:changed:`) as they were; a delete there is held too,
  and his press sends it to Drive's own bin alone.
  Another host of his: never ("Another host reaches only this host's
  libraries.").
- **A Google file in a tab.** `work.files.open {ref: {at: 'google', …}}`
  seats the google kind's item on the Files pane (a Doc as `document`, a
  Sheet as `sheet`, a deck as `slides`), with no thread and never twice;
  `work.google.open {sessionId: filesPaneOf(workspaceId), account, fileId}`
  goes the same way and answers its item and tab. The google pillar keeps its
  row and polls the file's version while it is open (`googleSeated`). A deck
  a thread already shows opens in that thread. Anything else Drive holds is
  listed as `other` and opens as the `file` kind's facts (`googleSeatOf` with
  `facts`, no row polled), whose one press is Open in Drive
  (`drive.google.com/file/d/<id>/view`). A thread's `files_open` opens a
  Google file beside the thread, and says "Scan.pdf opens in Google Drive: it
  is not a Doc, a Sheet or a Slides deck." of anything else.

Not yet: Drive in search and Go to (a Drive listing does not feed the names
table), a copy, an upload, and a tab's title after a rename (its key
follows; the title shows the old name until the tab opens again).

## Upload

`files/upload.ts`, over the host's chunked uploads (`attachmentUploads.ts`).

- `upload {workspaceId, at, name, size, sha256, op}` locates the folder for
  the caller and passes the door (verb `upload`: into a place others can
  open a key needs `approve`), checks the name (`checkName`), and begins an
  upload with a target of its own (`AttachmentUploads.beginInto`), held to
  the host's attachment limit. It answers `{ uploadId }`; the same `op`
  again answers the same id, and `landed: true` once a commit on it made the
  file (`amendOp` keeps that on the op's row, across a restart; the path it
  goes to is written there first, `landing`, and a row with a landing and
  no `landed` is settled by the file's sha256 when the op is asked again), so a commit
  whose answer was lost is never saved twice. A commit sent again to a host
  that has not restarted answers its first answer (`AttachmentUploads`
  keeps them a day). His window uses both before it calls an upload failed
  (acts.ts `uploadTo`, `landedAfter`): a commit with no answer is sent
  again, then the op asked again with the same `op`; only when neither says
  it landed is it said as not uploaded, so a dropped answer is one file and
  no second upload. An upload the host no longer knows ("unknown upload": it
  started again before the commit, or the id expired) is sent once more
  from the start under a new op.
- His window says nothing of an upload that went under its own name; one the host saved under a free name (its own
  was taken) is said once at the end, from the commit's `entry` ("Uploaded as Budget 2.xlsx", or "Uploaded 3 under
  new names" with the first). Files dragged over a folder from the desktop draw the canvas's wash with "Drop to upload
  to Events", or, over a place that takes none, its refusal's sentence and no drop (Page.tsx `dropWords`). A copy, a
  move across places and Put Back end in a toast with Show, which goes to the folder in this tab (`ActsOf.show`); a
  move inside one place keeps Undo.
- The caller sends the bytes as `attachment.chunk` and `attachment.commit`
  (or `attachment.abort`) on that id, from the same socket: an upload
  belongs to its owner, this host's window or the key that began it
  (`Caller.keyId`), and any other answers "unknown upload".
- The bytes are staged under `<userData>/work-files/staging/<uploadId>/`,
  never in the place. An abort, an upload idle ten minutes, a failed check
  and the host's close each remove that folder.
- At commit the size and sha256 are checked as for every upload; then the
  door is passed again for the same caller, the folder located again and
  the name checked again, and the file is made with `makeFile` under a free
  name ("Name 2.ext"), never over anything. It is copied and checked under a
  hidden name beside it, then linked to its own name (`copyAside`: a link
  refuses a taken name), so a stop mid-copy leaves no part of a file under
  the name; a disk with no hard links copies straight to it. A folder swapped for a link
  since the begin, or in the moment of the write, is refused and nothing
  lands outside. The folder's listing is dropped and pushed, and the commit
  answers the attachment with the made row as `entry`.
- A thread is refused (the wire takes no thread's change); another host of his has no
  origin to give, so it is refused too. A library on this host's disk
  takes uploads (`LIBRARY_CAN`); a library in the Windows VM and a computer
  reached through another host take none. The window asks no question
  before an upload (`questionFor` has no row for it).

## Reading a file on another computer

The owner's ruling of 2026-12-04: reading is not copying, and needs no setting. A thread may open and read any file in a
place it can list, on any of his computers, as his own window can.

- `files_open` of a file on another computer (tools.ts `openFar`) stats it there, refuses one over `BYTES_MAX` (48 MB)
  before reading a byte ("Day 1.mp4 is 120 MB; a thread reads a file of 48 MB at most from another computer, so
  nothing was opened. Ask the owner to open it on Purdue PC."), then makes a working copy in the thread's own item
  folder through `copyIn(…, forRead)`: that computer's own `work.office.filesRead`, a piece at a time, which a host
  lets another of his ask at its bridge policy **Read** (`peerCaps`, `servePeerWork`; the carry's own `carryRead` stays
  `operate`). No switch of his decides it, not the workspace's Copy Teams files either. The copy is a snapshot: it
  never saves back and goes with its item, as a thread's copies always did. It opens in its file's kind
  (`teamsCanvasOf(…, copy)`), for the kind's read tools (`sheet_read`, the document and PDF tools, the pictures).
- At Off the far computer refuses every call: `files_places` says why in `failed`, and nothing is read.
- No new request verb: a thread's tools reach the far host over the host link (`ctx.peer`), never with a key, so the
  path fence's `ELSEWHERE_METHODS` needed nothing new; his window's own open of another computer's file was already
  `work.files.open` there.
- Not done: how far a slow read has got, on the tool's line. No tool call has a progress line yet in any harness; the
  48 MB bound keeps a read off his VPN to about two minutes.

## Copying out

His switch on each place others can open, **Threads may copy files out**: whether a thread may make a lasting copy of a
file there in a place only he holds, the workspace's own folder. **On by default for every place** (the owner's word
of 2026-12-04, "things should just work and default allow things"): the folders he adds, and the Teams and OneDrive
libraries Docket finds. Not offered for the Windows VM's libraries (a copy out of the guest is not built).

- **Kept** on the computer that holds the place, apart from his list of folders: `copyOff` in `work_office_files`, the
  folders he turned off by path (library.ts `copyOffOf`, `setCopyOut`), so a switch never adds or lists a folder.
  `librariesOf` sets `TeamsLibrary.copyOut`, `placesIn` carries it to `FilePlace.copyOut`.
- **Set** by `work.office.filesCopyOut {folder, on}` alone: `admin` (his own windows' keys: a Mac's admin key sets a
  PC's), never a thread, another host (`peerCaps` never holds admin) or a read or operate key; only a folder that
  computer lists. It pushes `work.office.files`, so every window and thread reads the place again.
- **The grammar** (`refusal`, `copiesOut`): a copy from a shared place (not Drive, not the VM) into the workspace's
  folder follows the switch; off, "Copying out of R: Division Docs is off. The owner can turn it on in Settings → Work
  → Files → R: Division Docs."; a move never ("Files of R: Division Docs are copied out, never moved: copy it
  instead."). From another computer the copy's bound is `COPY_ACROSS_MAX` (48 MB). Into LifeOS, Drive or the VM is
  refused, each in its own words (below).
- **A thread's copy out** runs at once, as a change in his own place does, with its Result and Undo (`admitWrite`
  counts it as no change others see). From another computer it is `copyFromFar` (farCopy.ts): the bytes come through
  that computer's `filesRead` at Read, and each file is made under a free name in the folder, one `runOp`, so
  `files_undo` puts the copies in Trash. A folder from another computer is refused: copy its files.
- **His window's copy out** asks first ("Keep a copy in Purdue Esports? It will not follow changes in Esports
  Staff."), then goes as `work.files.copy` on this computer or `work.files.carry` from another one
  (`carryFromWindow`, which runs `copyFromFar`).
- **Where he sets it:** Settings → Work → Files, each folder's row opens its dialog, where the switch sits beside where
  its Office files open and its web link; Add a folder shows it, on. A row says "Threads may not copy files out" only
  when off. Another computer's folders open to the switch alone where this window's key there may set it. Search
  finds "Threads may copy files out" (map `files.copyOut`) and each folder by name (`folderNames`). In Files, a right
  click on a shared place offers **Folder settings…**, which lands on its row (`folderRowOfPlace`, the reveal's
  `data-setting-row`).

**Whose rule it is.** "R: Division Docs files stay in R: Division Docs." was Docket's own rule, not Purdue's, and it
stays by lane H1's ruling: a copy waits for his press, and a move is free only inside one place. Only its words
changed: each case now says why, in `staysWhy` (files.ts), with Open it here:

| Case | It says |
|---|---|
| A move into the workspace's folder, switch off | "Files of R: Division Docs are copied out, never moved, and copying out of it is off. The owner can turn it on in Settings → Work → Files → R: Division Docs." |
| Out of the Windows VM's places | "Files in the Windows VM cannot go to another place yet. Open it there." |
| Into the Windows VM's places | "Files cannot go into the Windows VM yet. Open it here instead." |
| Into LifeOS | "Only a LifeOS document lives in LifeOS. Make one there instead." |
| Into Google Drive | "Files cannot go into Google Drive from here yet. Add it in Google Drive." |
| Into or out of a place others can open that is no library (a workspace's folder kept in OneDrive, as a far caller sees it) | "Purdue Esports is not a Teams or OneDrive library or a network drive, so files of R: Division Docs cannot go there." |

## Agents

`files/tools.ts`, F5's agents' side. The owner's ruling (2026-11-23): an
agent's change to a file anyone else can open is kept on his host and shown
only to him; nothing of it reaches the shared file, its sync folder, a
co-authoring session or a guest's page until he presses, and then it is
written as an ordinary edit.

**The tools.** A Work thread of a workspace names a file by its place (an
id, or a name, as `files_places` answers) and its path inside that place in
words (`Events/Poster.png`), never by a host path; `..` and `.` are refused
before anything is looked at. A Work Chat has no places ("A Work Chat has no
files place."), and a thread of another workspace reaches only its own.

| Tool | Does |
|---|---|
| `files_places` | the places on this host and on each desktop the workspace may use (`mayUseDesktop`, over `ctx.peer`), each with who else can open it (`audienceOf(place, true)`) and what this thread may do there (`may`: list, read, copy out, each "yes" or "no:" and why, `mayIn`): a thread never guesses at a setting |
| `files_list {place, path?, cursor?}` | one folder, 500 a page, each row by its path in the place, its `changed` in his zone with the zone said ("Dec 2, 5:09 PM Central", `whenIn` over `hisZone`), never a UTC stamp a thread reads as his wall clock; `files_search` and the `teams_*` tools say times the same way |
| `files_search {query, place?, path?}` | names holding every word of the query, 50 at most: this host's places through its own search; a place on another computer or in the VM, or one folder of a place (`path`), walked folder by folder (`searchByName`), 300 folders and 20 s at most (`searchWalk.ms`). Each folder's look races the time left, so one slow look on a VPN drive never holds it past the bound, and a stop of the call ends it the same way. It answers what it found with how far it got (`stopped`, `walkedWords`): "Searched 41 folders in 20 s and stopped. Narrow it to a folder with `path`." (his R: walk had run four minutes with no answer) |
| `files_open {place, path}` or `{name}` | opens the file beside the thread in its canvas, as `canvas_open` does, in the kind `openAs` picks; by name it searches first and lists the matches when there are several. A file on another computer opens as a copy ("Reading a file on another computer") |
| `files_make {place, path?, kind, name?}` | New, in the place's form |
| `files_move {place, paths, to?, name?}` | a move into a folder, or a rename of one thing (`name`, no `to`) |
| `files_copy {place, paths, to}` | a copy, the next free name where one is taken; `to.host` names a folder on another of his computers ("Between two computers"); out of a place others can open into the workspace's folder by his switch ("Copying out") |
| `files_trash {place, paths}` | to Trash in the workspace's folder; in a place others can open, held for his press, which sends them to that computer's own bin. One call for the things of one folder is one card that names each |
| `files_undo {op}` | the inverse of a change this thread's own tool ran in his own place (`work_files_ops.session_id`); another thread's op is refused as unknown. (`acts` is his Undo's own word for a batch that ran with no card: a thread's call with it is refused) |

**A file named to another tool** (files/named.ts, 2026-12-22). `doc_read`
and its kin, `sheet_read` and its kin, `pdf_extract` and `canvas_open` take
a file by path. Before this, `doc_read` with the bare name `files_list` had
answered gave an empty document, and `doc_write` then wrote it into
Docket's own program folder, which the next update takes away.

- **A full path** is taken as it is once a file is there (`pathNamed`).
- **Anything else is a name**, looked up in the job's places on this
  computer's disk: with a folder in it (`Events/Plan.tcdoc`) one look in
  each place, without one a walk of each place's names as the disk is now
  (`walkNames`, never a kept search). Each match passes
  `locate`, so a link out, another job and `..` give none. Exactly one is
  opened. None, or several, is a refusal that names `files_list` and
  `files_open` and lists the matches by place and path. One match is
  refused too when another may be unseen: the search stopped early, or this
  computer stands in for the job and its home holds the name or is away.
  The Windows VM and his other computers are not looked in, so `doc_read`
  and `sheet_read` say first which file a name was ("This is Plan.tcdoc in
  Unify on this computer.").
- **Nothing is read as empty**: a `.tcdoc` or `.tcsheet` with no file is an
  error for a thread, whether named by path or by an item
  (`NO_DOCUMENT_AT`, docs/target.ts), and a document source with no full
  path is one for every caller (`NOT_A_FULL_PATH`).
- **Where a thread writes** (`refuseOutside`, by the real path): never in
  Docket's program folder, however it is named. By a path it names itself,
  never in another job's folder nor among what Docket keeps in its data
  folder (a thread of its own job's attachments and canvas items aside),
  unless that file is open as a document, sheet or deck beside a thread of
  its job or in the job's Files. (A Work Chat, in no job, reaches every job's.) `canvas_open` holds a document, sheet or deck
  to the same rule, so an item is no way round it. His other files on the
  disk are as before, and so is reading.

Each change asks the one door first (`admitChange`, over `admitWrite`), so
the grammar's own refusal ("Copying out of R: Esports is off. …") comes before
anything else. Then:

- **In his own place** it runs at once, as the thread, through the same
  verbs as his window (`makeVerb`, `renameVerb`, `moveVerb`, `copyVerb`,
  `trashFiles`), under an operation id `tool:<uuid>`. It adds a Result
  (`ctx.results.add`, kind `file.<verb>`) whose Undo is `files_undo {op}`,
  and its answer names that Undo. The inverse reads the change from the
  journal (`work_files_ops`): a move goes back to the folder each thing came
  from (the move keeps where each thing that moved came from in its journal
  row, `MoveDone.moved`, never on the wire, so two of one name from two
  folders go back each to its own; a row from before that, by its name, only
  where one thing of that name moved), a rename back, a made file or a copy to
  Trash, a file put in Trash back. Each thing the change left must still be
  that thing: its key, its size and change time, and its seal, written on the
  op's row as the change lands (`work_files_ops.seal`, tools.ts `sealOf`: a
  file's inode, size and time; a folder's inode and the same of everything
  in it, at most 10,000 things). A file or folder of the same name put in its
  place, or a file added to or changed in a folder the thread made or moved,
  is refused, "notes.txt changed since, so it was left as it is.", and left
  as it is. A change made before seals were kept, or a folder too big to
  seal, is not undone by the thread: "What this change left in x cannot be
  checked, so the owner changes it back himself." In a Drive, a moved thing
  must still lie in the folder it went to, and there alone (a coauthor's
  move since leaves it where he put it), checked from Drive at the Undo. An inverse stops where others can open what it would change now (the
  place became a library, or a Drive folder was shared, since the change): the
  door answers `hold` for a New, Copy, Rename or Move, and for a delete's Put
  back the rows are asked as Put back asks them (`restoresShared`, which
  judges the folder Put back will really use, `putBackDir`: the old folder
  while it is a real folder inside the workspace's, else the workspace's
  top), and the
  answer is "Others can open it now, so the owner changes it back himself.";
  nothing is held for it. Only a tool's own operation ids are undone.
- **In a place others can open, with no card** (his decision of
  2026-12-06, work-outbox.md "Only what leaves him"). A change that makes no
  new content, deletes nothing and keeps a thing where the same people open
  it (`fileActStays`, src/shared/work/leaves.ts) goes at once when he asked
  the thread for the job (`ctx.threads.asked`): a rename, a new folder, and a
  move of things others can already open to another folder of the same
  place. The payload says so with `oneAudience` (`hold`: a team's channel or
  a network drive, both ends the one place): there a move is one rename of
  the thing itself, where into any other place it is a copy and a delete of
  the original (`moveAcross`, verbs.ts). The place is the one each thing truly
  lies in (`liesIn`: the innermost place that holds its path, as the writer
  finds it), not the one the thread named it through. The host that writes
  holds the same line itself: a row that runs with no card, and his Undo of
  one, carry `origin.inPlace`, and under it `moveNoReplace` (write.ts
  `moveInPlace`) makes the disk's own one rename that never replaces, of a
  file or a folder, or refuses (`IN_PLACE_ONLY`): there is no moment with two
  names, and a taken name, an empty folder included, is refused by the call
  itself, never looked at first (exclusiveRename.ts: `renameat2` with
  `RENAME_NOREPLACE` by perl's `syscall` on Linux, `renamex_np` with
  `RENAME_EXCL` by osascript's JavaScript bridge on macOS, `MoveFileExW` with
  no flags by a C# helper csc compiles once on Windows, as procTree.ts's job
  helper is). It never falls back to a copy and a removal (another volume, a
  disk or system without the call, a folder something holds open), and
  `moveVerb` refuses a move into another place. `bun
  scripts/proof-exclusive-rename.ts <folder>` proves the call in a real sync
  folder. Such a refusal
  changes nothing and the row then waits in his Outbox as any held change
  (`PRESS_AFTER_ALL`, outbox/kinds.ts): the thread is answered "Held as item
  N", and his press there runs it afresh without the bound (a run that moved
  nothing is never answered from its old journal). Where some things went
  and others could not, what went is said and journaled, and the rest is
  held as an item of its own that names only them (`result.ref.needPress`,
  `hold`'s `mustPress`). That item waits for his own press on it whatever
  would let another go, the job's "Approve everything automatically"
  included, turned on then or later (`waits` on `ctx.held.create`, kept on
  the row as `pressOnly`, work-outbox.md), as does a change the disk
  refused in place; and a rest that cannot be held
  either (a name taken since) is said, never dropped. An Undo that meets the same puts back what it can,
  holds the rest for his press and reads "Partly undone". In the Windows
  VM a move is the guest's `MoveFileExW` with no copy allowed, inside one
  mount, so it is always the thing itself. For such a change the same `file.act` row is made,
  claimed by `asked` and run through the press's own path, so each thing is
  still found by its key and version on the file's own host and the name it
  lands under is the name it said. The call waits for the end and answers
  what it did ("Moved: Plan.docx.") and that it ran with no card. One that
  did not go answers why and that nothing waits on him; one that may have
  gone answers that it waits in his Outbox. Each batch is one Result with
  one Undo (`batchOf`, work-outbox.md "Results").
  **A known limit, kept by decision.** A file moved between folders of one
  channel takes its new folder's permissions. SharePoint can give a folder
  inside a channel permissions of its own, and the sync folder on the host
  says nothing of them, so the host cannot tell such a move from any other;
  he asked for a tidy inside his own libraries with no card. The Result says
  it once, where something moved ("…; each moved thing takes its new
  folder's permissions", `MOVED_TAKES`), and Undo moves it back.
  **Older builds.** A rename or a move with no card goes to another
  computer of his with its origin as `from: 'inPlace'` (`wireOrigin`,
  contract-work-files.ts), and his Undo's way back as `from: 'record'`. The
  receiving host reads every wire shape (`inPlace`, `proven`, `record`) as
  the `act` it stands for before anything is admitted or run (`readOrigin`,
  at the top of `filesHandle`), so a `record` Undo always binds the checked
  writer there and never falls through to the by-name path (Sol R8-S1). A build from
  before it refuses that shape ("the arguments do not fit work.files.move")
  and changes nothing, so the act waits for his press (`OLDER_IN_PLACE`,
  with `PRESS_AFTER_ALL`), never moved there by a copy and a removal; his
  press then goes as a plain `act`, which that build runs.
  The Undo is his alone:
  it reads what each act left from its row (`result.ref.left`: each thing's
  key, name and version, and its identity on its disk with the folder it
  left's, `id` and `from`, which the writer reads as it renames or moves:
  `FileDone.ids`; `dev:ino` on this host's disks, verbs.ts `idOf`; in the
  Windows VM the volume's serial and file id the guest's helper reads on a
  handle (`fileId`, FILE_ID_INFO; vmVerbs.ts `guestIdOf`), which a rename or
  a move keeps and nothing else carries over; a creation time is no identity,
  since NTFS gives a thing made again at a name the old one's (proven in the
  rig), so a receipt holding one (`vm:`) is left as it is) and moves or renames
  it back through this same door, the way back bound to that thing and that
  folder by identity (the origin's `things[].id` and `intoId`, checked at
  each thing's own write, under its lock, by `boundThing` and `boundInto`,
  and proved after the rename by `provedAt`). The decisive check is the
  writer's own (exclusiveRename.ts `renameBound`, Sol R6-S2): the process
  that renames checks the thing's and the return folder's identity, and a
  file's version from the change (`size:changed:`, as the listing says it;
  Sol R7-S1), and renames at once, never replacing. On Linux it holds both folders as
  directory handles, reads the return folder's identity on its handle and
  the thing's through the source folder's (/proc/self/fd), and calls
  renameat2 relative to those handles; POSIX renames no thing by its own
  handle, so what is left is the instant between the thing's check and the
  rename inside that one process. On Windows the helper checks both on
  handles (the return folder held with no delete sharing) and renames
  through the thing's own handle. On macOS it reads both by path in the same
  process just before renamex_np. A change of capitals alone (the old name
  names the same file, on a disk that reads names case-blind) goes through
  the same bound writer, never a rename by name (Sol R7-S2): on Windows
  through the thing's handle; on macOS checked by path and renamed only onto
  that very file, done only when the folder then lists the new spelling; on
  Linux refused (`CASE_UNSAFE`, his Undo kept). A writer that cannot bind
  (`cannot`) keeps the thing where it is (`UNCHECKABLE`) and his Undo. Each
  receipt's identity, folder and file version come from the write itself
  (`FileDone.ids`, a look under the thing's lock just before the rename; a
  listing after it is for display alone: Sol R7-S4), and on a host disk the
  renaming process itself holds the forward change to what was sampled
  (verbs.ts `forwardBind` into `renameBound`): a file written in the moment
  between the sample and the rename is refused with nothing moved
  (`WRITTEN_WHILE`), as one written an instant earlier already was
  (`boundThing`), so a receipt's version is always the moved file's own and
  his Undo never reads an unchanged file as "changed since" (Sol R8-S4). A
  computer that cannot make the bound rename — a change of capitals alone
  on a case-blind mount this disk cannot make safely included (Sol R9-S6) —
  keeps the forward change for his press (`IN_PLACE_ONLY`: the card waits,
  and auto-approve holds it). An Undo acts only on what it
  can prove at the write and never repairs by path. A held rest of an Undo keeps each thing's own
  identity. NOTHING READS THE FILE TO JUDGE A WRITE (the round-9 rule, Sol
  R9-S1): once the renaming process answers ok, no realpath, identity read
  or listing after it can turn that into a refusal — those reads only place
  the thing. One the looks after cannot read, find as the one bound, or
  list (taken elsewhere by sync in the instant after) keeps its receipt
  from the write (its row from a look just before its rename, `rowOfStats`,
  and its identity; `FileDone.unlisted`): the Result says it "could not be
  found where it went", a batch it joins says "not found where it went: …",
  and his Undo's way back that meets it is still recorded back, with "went
  back, but where it lies now could not be read." on the row
  (`UNDO_UNREAD`, the `unchecked` note). Each identity the writer reads is kept even where
  the other fails (`FileDone.ids`' `from` is optional). It deletes nothing (a folder the
  batch made is left and said), a thing that is no longer the one the change
  left is left as it is ("B.txt changed since, so it was left as it is."), a
  folder put at that path since, or one made again under the old folder's
  name, is not the one ("Archive is not as it was when this was held, so
  nothing was done."): that refusal stands only where an identity was read
  and now differs, or where the change kept one the writer cannot read now
  (a VM helper from before `created`: "Archive could not be checked as the
  one that moved, so nothing was done.", `UNCHECKABLE`; the row keeps its
  Undo). A receipt that holds no identity for the thing (a change made
  before identities were kept, or through such a helper), or for a move none
  for the folder it left, is never acted on by name: the thing is left as it
  is, the row says "Archive could not be checked as the one the change
  moved, so it was left as it is.", and keeps its Undo (`UNDO_UNPROVED`;
  a Drive's key is its own id). Only a thing read and found otherwise is
  proven changed; one a read did not find (a VM call dropped, a peer away,
  taken elsewhere) is "could not be found where the change left it", and a
  read that fails keeps the Undo for its whole act. A writer's refusal it
  could not prove (`NOT_ITS_*`, `UNCHECKABLE`) stays a refusal through the
  Outbox, and an Undo's inverse counts as done only on the writer's answer,
  never on what the paths show after (`seenAfter`). A retry drops what the
  row recorded as back before it checks anything, so a thing a teammate
  moved again since is not taken twice. A thread's own call for it is
  refused.
  Not free, and held as below: a delete; a copy, wherever it lands (a new
  file that takes the rights of its new folder); a move off a drive with no
  bin or to another computer (it deletes the originals); a new file; a move
  into another place (another channel of the same team, R: into a team, his
  own file into a shared place) or between folders of a OneDrive or a Google
  Drive, where each folder has its own sharing; a move out of a place others can
  open into one only he can (a Teams library refuses it first: "copied out,
  never moved"); every change of a routine's run or of a thread he did not
  ask.
- **In a place others can open, held**: nothing is written. It is held as a
  `file.act` (below), and the answer is `heldChange`'s: "Held as item N: a
  change to a file others can open. It waits for the owner's press. The file
  has not changed. Nothing in the place changed. …". A delete there is held too ("Delete
  Plan.docx from Esports Staff, General. Everyone in Esports Staff can open
  it."); his press sends it to the computer's own bin and answers "Deleted:
  Plan.docx."
- **In another computer’s libraries** every change goes through `file.act`.
  The bridge serves libraries only. A stand-in can also reach its own
  [job folder](#the-job-folder-on-its-home) through a separate check.

The wire takes no thread's change: `work.files.make`, `rename`, `move`,
`copy`, `trash`, `upload`, `write`, `restore` and `purge` answer a `model`
caller "A thread changes files with the files_* tools." (`THREADS_BY_TOOLS`,
after the fence's own sentence), and `read` says the same as its `locked`.
So every run has its Result and every shared change its hold. The module's
start turns `setThreadsMayWrite` on.

**The held act, `file.act`** (`fileActKind`; payload `FileActSchema` in
contract-work-files.ts; pillar `files`). Verbs `make`, `rename`, `move`,
`copy`, `trash`.

- **One sentence the host writes** (`fileActWords`) carries every fact, so a
  phone or an older window that draws only the summary still shows them
  before a press: "Move Spring budget.xlsx to Esports Staff, Events.
  Everyone in Esports Staff can open it.", "Rename Plan.docx to Plan
  v2.docx in Esports Staff, General. …", "Make Agenda.txt in …". The verb
  word is Make, Rename, Move or Copy.
- **The payload binds** the workspace, the file's own host, the operation
  id (`act:<uuid>`), the request exactly as the verb will be sent and its
  digest (`changeDigest`: the workspace, the verb, the refs, where they go,
  the name and, for New, the kind; an act held before the workspace and kind
  were bound goes stale on its press), each thing's key and version (`size:changed:`,
  from its place's listing: no byte of a shared file is read for it; for
  `make`, the folder) and whether others could open it (`shared`, as its
  place said), where they are now and where they go in words, the
  destination folder's key and its `shared`, and the audience.
- **The press** (`execute`): the item's workspace must be the payload's,
  and the thread must still be in it (a history import or a thread moved
  to another workspace leaves the act stale); the digest must match the
  request. Then on the file's own host, as the thread (its fence again),
  each thing is listed again: gone, or not the same key, is stale ("… is no
  longer where it was"); another version is stale ("… changed since this
  was held"); a destination folder gone or not the same key is stale ("The
  folder … is gone or moved"); a thing or destination whose `shared` is not
  what it was is stale ("Who can open … changed since this was held": a
  folder keeps its key while its sharing changes, and the sentence he read
  named who can open it). An act held before `shared` was bound skips that
  check. A Drive folder it goes to that was renamed since (it keeps its id)
  is stale, and so is a copy or move whose name is taken in the folder it
  goes to (a copy would take the next free name, not the one shown); a thread
  is told the same when it asks, and a change of files from more than one
  folder is refused then, since the card names one folder. A press makes
  exactly the names it showed (round 2): the verb, told the change began as a
  held act (`origin.from: 'act'`), refuses a taken name at the write, read
  case-blind as the write reads it (`exactIn`, verbs.ts; in a Drive
  `driveMake`, in the Windows VM `vmMake`, round 3), where it would have
  taken the next free one, so a named New and a Copy land under their names
  or are stale or not sent; a Drive destination is bound to the folders above
  it (`into.parents`), so one Drive moved under another folder, its id, name
  and sharing alike, is stale. The press's origin carries the things the card
  named (their keys and versions) and the folder it goes to (round 3), and the
  disk verbs check them under each thing's own lock as they act (`boundThing`,
  `boundInto` in verbs.ts), so a file replaced, or a link that comes to name
  another file, between the press's check and the write is not copied, moved or
  renamed; such a press, and a Copy whose name is taken, is stale, as a New's
  is. The VM's verbs ask the guest for each thing's size and change time just
  before it changes (`boundGuest`): a Rename's thing, every thing of a Move
  before any moves and each again under its own lock just before its own move,
  so one replaced while the ones before it moved is refused alone. The guest's
  move takes a path, so the version goes with it (`expect` on `files.move` and
  `files.rename`, for a helper that checks it inside its own operation; today's
  ignores it) and the helper's answer is proved by it (vmVerbs.ts `VmBound`,
  `provedOrBack`): a thing moved or renamed that was not that version, put at
  its name in the moment between the stat and the change, is moved back where
  it was and refused, so the press never moves another file. His Undo's way
  back is checked by each file's whole record where it is written: the helper
  (`files.record` among its verbs) takes `expectId`, `intoId` and `expect`,
  opens the thing, checks its identity and version on that handle and the
  folder on the handle it holds with no delete sharing, and renames through
  the checked handle (TcOffice.cs `MoveProven`; a folder it can hold only
  shared refuses for now). Every rename goes so, a change of capitals alone
  included, and each try after Windows refuses for a moment opens and checks
  the thing again: there is no rename by path (Sol R7-S2). Every folder hold, of the
  mount, the source and the destination, asks only to list and read
  attributes: nothing is made or renamed through it, so Windows judges a
  change's rights at the change, and a move out of a folder that denies
  making goes (a refused move into one says "may not add to"); a mismatch refuses that thing
  with nothing written, and it answers `fromId`, the folder the thing left as
  its held handle says, for the receipt. A way back goes to no helper without
  `files.record` (a helper that says only `files.proven` came before the
  version and the capitals: `UNCHECKABLE`, his Undo kept), and to another
  host as origin `from: 'record'`, which a writer that knows only `proven`
  refuses before the write (his Undo kept with its reason, never a card). A read the writer needs that does not answer
  is `GUEST_UNREAD`, a refusal for now; only the helper's own not-found proves
  a thing gone, and the helper says `not-found` only for Windows' file- and
  path-not-found errors (any other failed look, access denied among them, is
  `failed`). The helper holds a way back to the receipt's version too
  (`expect`, read on the thing's handle, `VersionOn`). A rename or a move
  answers the moved thing's own receipt from its handle (`ReceiptOf`), its
  size and time as the write left them, never a listing's (a co-worker's save
  just after is no part of it: Sol R7-S4); a listing of its new name that
  finds nothing, or another thing, makes it `unlisted` (`Answered`). A write
  whose handle gave no receipt answers `unproved`: kept with no identity, so
  his Undo never holds to it nor moves it by name. A later thing of a
  move whose answer was lost after one that went is said unknown
  (`FileDone.refused` `unknown`), and what went keeps its receipt; such a
  file's own operation id, place and writer stay on the act's result
  (`ref.open`, Sol R10-S1, keyed by the file's index in the act's `things`
  with its name inside — ONE NAME PER FILE, Opus R11-S1), the row says it
  "may or may not have moved", and his Undo settles it by that writer's
  journal (work-outbox.md "Results") before any way back is built. The host also reads the identities just before each guest
  move (`boundGuest`, `boundGuestInto`), and one that differs, or that the
  helper cannot say, is refused with nothing asked of the guest. After the
  write, the record helper's answer is the outcome: it checked the
  identities and the version on the handles it wrote through, so no later
  read (a stat of the folder, a listing) turns its done into a refusal; a
  read after it only says where the file is (Sol R8-S2, the round-8 rule).
  A held act's version-only bound, for a helper that does not check
  `expect` itself, is still proved on the answer, and a thing that was not
  that version is moved back and refused (`provedOrBack`). The folder a thing left is read just
  before its own move, under its lock, so a folder sync puts at that path
  after it is never recorded as the one it left (`vmMove`, `vmRename`). A Drive's verbs read each thing from Drive just before the
  call that changes it and hold it to the card's key, version and sharing
  (`boundDrive`, driveVerbs.ts; `origin.things[].shared`): an edit, a move or
  a share since the press's check is refused. The version word a card binds
  holds Drive's revision counter as well as the size and time (a Drive row's
  `revision`, tools.ts `versionOfEntry`), so a change that keeps the size and
  time is still seen, and the folders a thing's sharing hangs on are read from
  Drive at the write, not from the few seconds' keep (`itemShared {fresh}`). A
  held Drive move also reads the folder it goes to before each thing moves and
  holds it to the card's audience (`boundTo`, `origin.intoShared`): one shared
  after the first thing moved takes none of the rest. Drive's call takes no
  version, so the folder is read again once Drive has moved the thing: shared
  in the seconds between the read and the call, the thing is moved back where
  it was and the press is stale, so it never lands with a new audience (it lay
  there for those seconds). A Drive thing cannot be replaced under its id; an
  edit in those seconds goes with it, to the audience the card named. Stale
  does nothing. First of all, on this host, the act's own operation id is
  looked up (`replayed`; for a delete its journal row, `trashReceipt`, since a
  delete's things are in Trash, not where they were): a press whose answer was
  lost, pressed again, answers what it did from that receipt rather than
  calling the old path gone. On
  another host that receipt is the far host's own and no wire asks for it
  yet, so such a press there goes stale and says nothing was done, though it
  was (for the owner: a receipt-first call). Then the window's own
  verb runs: here through `filesHandle` as his window, with `asked`; on
  another host through `ctx.peer` with the thread's scope, where the peer's
  door runs it only for `origin: { from: 'act', id, digest }` whose digest
  is exactly this change's (`PEER_WRONG_ACT` otherwise). Under the act's
  own operation id, so a retry does nothing twice. A file a held `make`
  made is marked as the thread's.
- **From one shared place into another** (the owner's ruling as the master
  thread gave it, 2026-12-02): a move or copy between two places others can
  open on one computer (a network drive, a Teams or OneDrive library) is held
  with both ends in its sentence: "Move Roster.xlsx from R: Esports to
  RecWell, Sport Programs. Everyone in RecWell can open it. Everyone with
  access to R: Esports can open it where it is now. R: has no bin: once the
  copy is checked, Roster.xlsx is deleted from R: for good." (`fromAudience`
  and `noBin` on the payload). The press runs the window's move on the files'
  own computer (copy, whole check, the source to its bin or for good).
- **A folder's rename** (the master thread's ruling, 2026-12-02) holds the
  folder's key, name, kind (`things[].folder`; an act held before it reads a
  folder from a version of size 0) and who can open it, not its size or
  changed time, which move with what is inside it (a delete in it a moment
  before made two renames stale). The press sends it `unversioned` with the
  version as it is now (a host before this checks that), and `boundThing`,
  `boundGuest` and `boundDrive` hold its key alone; no `expect` goes to the
  VM's helper for it. A folder's move or delete, and every file, stay bound
  to their version.
- **Each press its own id** (`pressOp`): the act's `op` for its first press,
  `op#2`, `op#3`… after (the Outbox's `attempt` on `ActCtx`). Both journals
  (here `runOp`, in the guest `Journalled`) keep a failure under its id and
  answer it again, so one id would make a press after a refusal answer the
  old refusal. On this host the receipts of the earlier presses are looked up
  first, and one that is done answers.
- **What the row says.** THE RECORD EXISTS FROM THE WRITE'S OP ID (Sol
  R12-S1), and A WRITER'S REFUSAL IS AN ANSWER, NOT A LOSS (Opus R13-S1): a
  card-less move or rename whose call throws is never judged from the paths.
  An answer that was LOST (`OpLost`, the VM unreachable, a far host out of
  reach) leaves every thing an unresolved forward record under the op id the
  writer was sent — the act reaches Results saying it may or may not have
  gone, and his Undo settles each record by that writer's journal (a journal
  that holds no row for a thing, while rows are kept, says it never began; an
  act whose every record settles `not` completes its row in plain words). An
  error the writer ANSWERED with (a sharing violation, EPERM, a Drive
  refusal, "a thread is writing") is the act's refusal, said with its
  reason, and no row is made. The split holds across a peer (Sol R14-S1): a
  far writer's unknown outcome crosses the Work reply as its own member
  (`WorkCallResult.work.lost`, re-thrown as the loss on the caller, and only
  to a caller that asked for it — `takesLost`, Sol R16-O2; an older caller
  gets the error it always got), never a sentence; a peer from before it
  sends the VM carrier's fixed sentences, which the catch reads as a loss
  (`LOST_WORDS`). Across a peer, an answer is lost only after the change was
  sent (Sol R16-O5, R16-S1, R17-S1): a peer call that went out and lost its
  answer on either route — its deadline (`PeerAnswerLost`) or its socket
  closing with the call out (`PeerCallDropped`, still a `PeerOfflineError`
  for its other readers; `answerLost`, kept through `HostLinks`); a pre-write
  unreachable — a mapped share's away words, a peer with no link — sent
  nothing and refuses. The VM is the exception (R2-S9): its carrier does not yet tell "could not send"
  from "sent, no answer": a guest helper that cannot be opened on both
  attempts (`VmUnreachable` before the verb left) still reads as a loss
  (`guestChange`'s `OpLost`), so such a change may say it may or may not have
  gone though it never left, and a far host marks a bare `VmUnreachable` as
  `lost` on a read too (E R17-O3, left for later; the file is never at risk).
  And the writer's answer is
  the outcome for Drive and LifeOS too (Sol R14-S2): the receipt stands on
  Google's own PATCH reply with the sharing read before the write, and on
  LifeOS's reply — a read that fails after the write is a display gap, never
  the journal's verdict. One check after the write decides: a Drive move reads
  its destination's sharing again once Google took it (driveVerbs.ts
  `boundTo`), and a folder shared since the card, or a read that fails, moves
  the thing back and refuses the press. A move back that fails too is only
  logged: the thing can sit in the new folder while the reply says refused
  (E R17-O4, older than this batch).
  For every other verb a call that throws is followed by a look at the bound
  things on the file's own host before the row is marked (`seenAfter`):
  every thing where it was and nothing at its new name or folder is not sent
  (`ActNotSent`, words ending "Nothing changed." or "Nothing changed; press
  again.", `notSent`); the change there to see (old gone, new there) is Sent
  ("Renamed: Budget & Contracts."); anything else, or a look that fails, may
  have gone. A delete whose refusals all say nothing changed is not sent; one
  whose disk did not say (`refused[].unknown`) may have gone. A delete that
  went with no bin entry is Sent with where it went: "Deleted: Plan.docx. It
  is in the Teams site's recycle bin online."
- **No edit** (it is not in `EDITABLE_KINDS`), **no grant** (no matcher),
  **no earned offer** (`earnedOf` has no case), and Away presses nothing: no
  verdict releases a held act. What lets one go with no card is the act's own
  facts and a thread he asked ("With no card" above), never a setting.
- **The Outbox view** (`src/renderer/src/work/files/act.ts`, chunk
  `work-files-act`, `FileActView.tsx`): under the sentence, which heads the
  detail, each file with its kind's glyph, where it is now, and where it
  goes or the name it takes. The phone draws it by its summary and the
  document glyph.

**Made-by marks.** A file made through `files_make`, or by his press on a
thread's held make, is marked in `work_files_marks` (`MarkStore.madeBy`:
the thread's title from `sessions`, the time, `seen_at` cleared): its row
leads with the thread's name under Last change by (`FileEntry.madeBy`) and
its name is bold until he opens it (`fresh`, cleared by `seen`). The lens
`made` (`PLACE.made`, "Made by threads") is listed for his window and keys
beside Trash, never to a thread, and `list` answers its rows from the marks
(`MarkStore.made`, newest first). A file a thread writes with the shell is
not marked. Other pillars that put a new file in a place (`slides_new
{save}`) do not mark it yet.

**The older doors**, each tool that writes a file by path:

| Door | Before | Now |
|---|---|---|
| `slides_new {save}` | on this branch, wrote the deck wherever `save` named | closed on master by the slides build (cda8e33f5): a place `sharedOf` calls shared is refused in words and the deck is made in the thread; tested there ("an agent never puts a new deck in such a place") |
| a sheet's export to a path (`work.sheets.export`) | a library's workbook gets its `.csv` beside it; a sheet read from a `.csv` writes back over it | closed by the sheets build: a shared sheet's export lands in his workspace's own folder, never beside the file; a shared `.csv` he edits here saves back through `saveFile` by version (sheets/index.ts `writeSheetOut`) |
| a PDF's export (`pdf_export`) | writes the copy under the item's own folder in app data | closed by design: never beside the file |
| the importer, a thread's `canvas_open` of a Word file | wrote the `.tcdoc` beside the file | closed in F0: a shared file's document goes under `<userData>/work-files/imports/`; `formats/importPlace.test.ts`, and `files/doors.test.ts` for a thread |
| Google's revise-copy (`google_slides_revise`) | Drive's copy landed in the deck's own folders, seen by everyone they are shared with | closed on master by the private-suggestions build: a held `google.edit`, nothing sent to Google before his press |
| the generic `fs.*Path` verbs for a remote key | passed wherever the listener's roots let them (a Work workspace kept in a OneDrive folder) | `fsPathRefusal` (policy.ts), asked by the listener after its fence for every `fs.*` method from a remote key: `fs.writeText`, `createPath`, `renamePath`, `deletePath`, `copyPath` and `movePath` naming, by its real spelling (a link is followed, a path not made yet is judged by its nearest folder), a path in a listed library, in the cloud folder or in a copy that saves back (`placeShared`), or a path inside a Work workspace's folder that `sharedOf` calls shared, are refused: "That is in a place others can open (Teams, OneDrive): change it in Files, where the change is asked first." A code project on a mounted disk or a Windows drive other than C:, which reads as shared only by its spelling, is the code side's and passes (round 2: round 1 had refused it). |


`files/doors.test.ts` tries every agent route into a shared folder (the
tools, the wire, the importer) and finds each held or refused with the team's
folder as it was, and holds the `fs.*` refusal verb by verb.

**The `file` chip and `@` a file.** `file` is a chip kind (`CHIP_KINDS`,
noun "file", the File glyph, the `@` list's group Files). A chip holds the
file's name, its source as its ref (what `canvas_open` takes) and, where
known, `where`: its place's id and name, its path inside the place in words
(what `files_open` takes) and `shared` when others can open it
(`fileChipOf`, src/shared/work/files.ts). The message carries it as
"About this file: Plan.docx ({"at":"file",…})", the source as JSON with its
brackets written `\u0028` and `\u0029` so a name with brackets still reads
back as one chip, and under it "> In General (place box~…) at
Budgets/Plan.docx. Others can open it." (`chipRefWords`, `chipUnder` in
src/shared/work/canvas.ts). A file chip quotes no word from inside its
file, whatever it holds: the thread reads it with its tools when asked. A
sent file chip opens the file in a Files tab of the thread's workspace
(`openerOf`, `openInFiles`).

The composer's `@` asks the module's mention source (`fileMentions`,
files/mention.ts): `namesAnswer` for the typed words, so his open tabs and
recents lead, then the names table, never a walk and never the VM; five
files at most, each a `file` chip with its place as the row's fact. Only a
Work workspace's own thread is offered its files (a Work Chat and a code
thread none); `work.canvas.mentions` passes its caller to every source
(`MentionSource.search`'s `by`), and every row is checked for it, so a
remote key hears only of files it could name itself. A caller the router
did not name, and another host of his, hear of none. Work search keeps its
own `file` source, so this one is not bridged there.

While the workspace host's LifeOS is down or on its way, Home's Waiting on you
and a search of every place leave LifeOS's rows out: one line over Home and
over the search's results says the state by the rule (`HostLine`,
`useHostLive`; on its way, "LifeOS is still connecting on the box" with no
press), and both read again once the host says connected. The Search tab
hands the page the host it asks (`lifeosHost`), and only for a job with a
sector whose filter lets LifeOS's rows in (`searchReadsLifeos`,
lifeosPlace.ts). Home claims no "Nothing here yet" meanwhile, and greys a
Starred or Recent row only LifeOS opens (a LifeOS row, a mail's file); with
nothing else to show while LifeOS connects, Home and the search draw their
bones. The Recent, Starred and Made by threads pages do as Home does: one
`HostLine` over the list while any row there needs the session, those rows
greyed in every shape and shut (no open, no Open, Share… or Open in its app
in their menu; Star stays), the files on disk live, each row live again on
return (`sessionHeld` in Page.tsx, `readsSession` in lifeosPlace.ts).

A LifeOS row or a mail's file found by Home, Go to, a search, Recent or
Starred opens from its own place (`sessionCopyOf`: LifeOS, or From mail), and
Show in Its Folder goes to its project's folder, else the top of LifeOS, or to
From mail (`sessionFolderOf`). The host homes his marks' LifeOS rows as a
search's results are homed: in LifeOS, under the project the catalog files them
in (`withLifeosHomes` in places/lifeos.ts, the kept catalog waited for as
Home's waiting rows are; with LifeOS down, in LifeOS with no project). A folder whose read failed with nothing listed offers no
New. Every Retry in the place spins on itself alone until its answer: a
place's Retry until each host has said its places again (`reachAnswered`),
Go to's "Couldn't load names" and a linked file's Retry (its menu stays open)
in place; the LifeOS place's Retry and Wake it never spin for a read the page
asked by itself.

**Waiting on you and the amber count** (files/waiting.ts). A pillar that
keeps an agent's suggestions by file registers `registerFileWaiting`
(hooks.ts): `count(sources)` for the rows on screen, `files(host, most)` for
Home. Sheets registers at start (sheets/waiting.ts): an opened .xlsx or
.xlsm keeps its suggestions in `work_sheets_suggestions` under
`file:<path>`, so a count is one indexed query of the open ones (pending,
conflict, orphaned). A `list` answer (and Home's Starred and Recent) gives
each file of this host among its first 100 rows that shows no other state
`state: { is: 'suggestions', count }`, the row's amber count. No byte of a
file is read for it.

A LifeOS document's or sheet's count is LifeOS's own, from its catalog (F4,
"LifeOS, From mail and Projects"). Not counted: a `.tcdoc`'s suggestions
live in the Work service's live document and a `.tcsheet`'s inside the
file, so neither can be counted without reading it; a workbook open in
Excel or Google keeps its own.

`home`'s `waiting`, 12 rows at most: first each file a held `file.act` of
the workspace names while it waits for his press (`held`, `live` or
`failed`), newest first, as the file is now where this host can still
stat it (its place in `where`, and no "last saved by", which would read
the file), else as the act named it; a held make is a row of the name it
will take, with no ref. Each carries `held: { id, verb }` (`FileEntry`):
pressing the row opens that Outbox item. His window hears of every held
act; a key only of an act on this host whose every ref, the folder a make
goes in and the folder a move or copy goes to, it could name now (the
door's `locate`), so it never hears a proposed name, folder or item id of a
place beyond its reach. Then this host's files of the
workspace with suggestions waiting, each with its count, then LifeOS's rows
and mail's files not kept ("LifeOS, From mail and Projects"), a row once.
A key hears only of files it could name.

**The preamble.** A workspace thread's first message carries one line from
the module (`filesPreamble`, `WorkModule.preamble`): change the workspace's
files with the `files_*` tools; where others can open them a rename or a
new folder runs at once when he asked for the job, and so does a move to
another folder of the same channel or network drive; a delete, a new file, a
copy and a move into another place are held for his press; do not reach
such a file another way.
A Work Chat gets none. It is a rule, not a fence: the shell is outside it.
## Previews

`files/preview.ts`. `work.files.preview {ref, page?, width}` answers one page
of a file as a PNG, `{ png, pages, width, height }` (`png` is base64);
`work.files.thumbs {refs, size}` answers a small picture of each file,
base64 PNG or null, in the order asked. Both are made on the file's own
host. Where there is no picture, `preview` answers `{ none }`, one sentence
for the tile (`NO_PREVIEW`), and `thumbs` null.

**Who gets one.** The file is located for the caller (`locate`) before a
render and again before the answer: a file that moved out of reach while it
was drawn answers "It is out of reach." and is kept nowhere; one whose
version or sharing changed while it was drawn answers "It changed while it
was drawn." and is kept nowhere either (a file that became shared leaves
nothing on disk).

| The file | His window | A remote key, the phone | Another host (`peer`) | A thread |
|---|---|---|---|---|
| in the workspace's folder | yes | yes, where the listener's fence lets it name the file | no | never |
| in a shared library on this host | yes, in memory | "A shared file is previewed only on its own computer." | the same | never |
| kept in the cloud (`bytesHere` false) | "It is kept in the cloud.", not one byte read | the same | | |
| on another computer | "It is on another computer.": ask that computer | | | |
| in the Windows VM | "It is in the Windows VM." | | | |

A file counts as shared when it lies in a library or `sharedOf` says others
can open it. A thread gets nothing from `preview` or `thumbs`, its own
workspace's files included ("Threads get no previews.").

**Where a picture comes from.** A kind's registered previewer
(`registerFilePreviewer`) is asked first; it may answer a PNG or
`{ png, pages }`. Then Files' sources, cheapest first (`PREVIEW_SOURCES`):

1. a picture scaled: a PNG or JPEG by Electron's decoder in this process,
   any other by ffmpeg (`image→scaled.png`);
2. an Office or OpenDocument file's own small picture from its zip
   (`docProps/thumbnail.jpeg`, `Thumbnails/thumbnail.png`);
3. the system's thumbnailer on a Mac (`qlmanage -t`), never for a shared
   file: its service may keep a thumbnail of its own on disk;
4. a PDF's page, by the pdf pillar's pypdfium2 (`pdf→png`; `pdf→extract`
   counts its pages for a preview);
5. an Office or OpenDocument file through LibreOffice to PDF, then its page;
6. a video's frame a second in (its first where it is shorter), by ffmpeg
   (`video→frame.png`);
7. a text file's head, a `.tcdoc`'s first lines (its `preview.md`) and a
   `.tcsheet`'s first cells (its last snapshot), drawn here as grey word bars
   on a page (`files/sketch.ts`, no tool, no font), until the editor builds
   register their true page renders.

`thumbs` takes the first that draws. `preview` asks the sources that draw
any page first (1, 4, 5, 6, 7), and a file's own small picture or the Mac's
thumbnailer only for page 1 when none of those could: Quick Look should not
show a 256-pixel thumbnail at 1,200. An archive and a sound have no picture.

**Sizes.** A thumbnail is `size` wide (192, 288 or 416, `THUMB_SIZES`): a
page at that width, a picture or a frame within a square of that side. A
preview is `width` wide (64 to 2,048) for a page, within a square of that
side for a picture or a frame, never enlarged; a drawn page is 1,024 wide
at most. 20 pages at most (`pages` says no more than 20); a page past the
end answers "It has no page N."; a picture over 2 MB answers "Its preview is
too large."

**Conversions stay here.** Every job goes to this host's runner with `here:
true` (and `shared: true` for a shared file), so it is never forwarded to
another host. A host without the tool answers a plain tile: "This computer
has no tool to draw it." The two ffmpeg jobs are Files' own converters
(`PREVIEW_CONVERTERS`, the module's `convert`), each a separate process.

**Two at a time.** Renders run two at a time per host (`RenderQueue`). Each
caller (his window, one key, one host) has 40 asks waiting at most; a 41st
drops that caller's oldest waiting ask, which answers "Too many previews are
waiting." (null in `thumbs`), and never another caller's. An ask whose
request is cancelled leaves the queue. Two asks for one picture share one
render. A listing never waits on a picture: `list` and `stat` draw none.

**What is kept.**

- His own places: on disk under `<userData>/work-files/previews/`, one file a
  picture named by the sha256 of the file's key, its version (size, change
  time, inode), the size asked and whether a previewer is registered, so a
  changed file, or a kind that registers its own previewer, draws again. An
  Office file's PDF is kept there too, so its next page is one draw. A use
  sets the file's time; the prune drops what was not used in 30 days, then
  the least used until 2 GB at most, at the module's start, once a day, and
  when a write passes the cap (`prunePreviews`).
- A shared library: in memory only, 256 MB at most, least used first out,
  and never for a remote key, the phone, another host or a thread. A
  library he turns off takes its pictures with it at the next ask
  (`dropLibraryPreviews`).
- Every render has a scratch folder under `<userData>/work-files/preview-scratch/`,
  removed when the render ends; a dead process's are removed at the module's
  start.

## An HTML file is its live page

An `.html`, `.htm` or `.xhtml` file opens as the page it is, whole and usable:
its styles, scripts, modules, pictures and fonts load, its forms and links
work, and what it stores is there when it opens again while Docket runs.
`surfaces/LivePage.tsx` draws it in the editor's pane (`FileEditor.tsx`), in a
Files tab and a file at the side (`FileKind.tsx`), and in Quick Look. Preview
and Source is Markdown's switch and its remembered choice (`useMarkdownMode`).
A list, a tile, a column and a file beside a list show its first lines and run
nothing. A browser window (`/ui`) and the phone show its source.

- **What he sees.** Nothing runs before the page is first on screen; then it
  lives as a browser's tab does, through a look at Source and back. His unsaved
  text is drawn in the file's place. It draws again when the file changes, by a
  reload, which keeps the scroll place. A change to a file beside it needs
  Reload.
- **The guest.** `src/main/htmlPage.ts` fences a `<webview>` through the one gate
  every guest passes (`officeLive.ts attachLiveFence`). It lies in the window's own
  stacking order, so menus and dialogs stand over it: never draw a page in a
  `WebContentsView`. Its address is `docket-page://<id>/<path>`, a real origin, so
  storage, module scripts and `fetch` of a sibling work. The id is random, names
  one view, and answers nothing once the view closes. The rules are
  `htmlPageRules.ts`, tested alone.
- **Its files.** `fs.page {path, cwd?}` and `work.files.page {workspaceId, ref,
  itemId?}` admit the file as any read of it is admitted, on the computer it lies
  on, and answer a token. `fs.pagePart {token, at, offset, length}` reads by that
  token (`server/pageFiles.ts`): the project the page is in, else its own folder (a
  job's folder is no project, so a page saved there cannot read the job's other files);
  links resolved first; never a dotfile, a key, a sign-in, the app's data, a denied
  folder or a file still in a cloud. `/assets/x.js` is looked for from the root,
  then from each folder over the page. A file of another computer is read over the
  window's own lane, since main has no link to a computer behind the box. A Files
  tab's copy asks the computer its file lies on first; with that one away the page
  is the copy alone.
- **The web** passes the in-app browser's fence (`browser/fence.ts`, `socks.ts`): the
  public web, never this computer, his networks or Docket. The page can read the
  files above and reach the web, so a script in it could send them out. **A job with
  its own rules (`ONE_KIND_WITHHELD`) therefore has no web**: its pages run on a second
  session with a dead proxy and a policy of its own, and a link out asks him first,
  with the address. The rule covers the job's folder, its projects and, on a computer
  that holds the job, every place others can open.
- **His press.** A link out opens in his browser, one for each press; with no press
  nothing opens and no `alert` or `confirm` shows (`prompt` never does: Electron has
  none). The clipboard may be written just after a press. Every other permission, a
  download, a new window and full screen are refused.

## An archive's listing

`work.files.archive {workspaceId, ref}` (needs `read`) answers `{ entries:
{ name, size, dir }[], more }`: a `.zip`'s entries as its central directory
names them, 2,000 at most (`ARCHIVE_ENTRIES_MAX`), `more` when it holds more.
`files/zipdir.ts` reads the end record (ZIP64's too) and the directory alone:
nothing is extracted and no entry's bytes are read, so a zip whose entry data
is damaged still lists. Another archive type answers `{ entries: [], more:
false }` and is not opened. It reaches as `read` does (`bytesFence`): a file of
the workspace's folder for every caller that may read, his threads among
them; a shared library's for his own window alone; the VM's never. A zip kept
in the cloud is refused ("This file is kept in the cloud. Download it
first.") and not read.

A library copy open in a tab may lie outside every listed place. When the
row lookup gives no facts, the tab asks for the copy by item ID through
`work.files.read`. For a ZIP copy it reads the end record and directory
in ranges tied to one version (`archiveCopy.ts`), with the same entry limit.
The existing open-item read checks who can see the copy.

## The wire

`work.files.*`, in `src/shared/contract-work-files.ts`: a schema, a
capability and a relay row for every method. Verbs are one word, so
`ctx.peer` carries them. `relay: screen` means carried to a far host only
while its screen is unlocked.

| Method | Needs | Relay | Today |
|---|---|---|---|
| `places {workspaceId}` | read | yes | this host's places and their state, `rev` (the tabs' revision) and `sources` (what stands between each source of Teams files and him). Never waits on a VM |
| `list {workspaceId, at, cursor?, sort?, foldersOnly?, wake?}` | read | yes | one folder or lens, 500 entries and 512 KB a page at most; a folder that changed between pages answers `stale`. The first page carries `place` and `trail`. A VM folder: `wake` is his press; a sleeping VM answers at once with the rows kept (`asOf`) or none, and `sleeping` (work-teams-files.md "A folder in the VM") |
| `stat {workspaceId, refs}` | read | yes | the rows again with who last saved an Office file, 100 at most; null for one gone or out of reach |
| `across {workspaceId, host, method, params}` | read | yes | `places`, `list` or `stat` of a desktop the window has no link to, and on his press `trash`, `restore`, `rename` or `move` there, asked of the workspace's host, which asks that desktop over `ctx.peer` ("A desktop the window cannot reach") |
| `threads {workspaceId, ref}` | read | yes | the workspace's threads whose open items show the file |
| `fetch {workspaceId, ref}` | read | screen | downloads a cloud-only file on its own host |
| `tabs`, `open {ref, name?, as?, opener?, key?}`, `tabOpen {page, after?, first?}`, `tabClose`, `tabMove`, `tabSet` | read; operate | yes | the tabs and their items (below). `open` of a file on another host of his, or in the VM, makes its copy here |
| `star {ref, name, on}`, `seen {ref, name}` | operate | yes | his marks |
| `copyBack {tabId}`, `copyReload {tabId, writes?}`, `copyKeep {tabId}` | operate, and his own edit (`approve` for a key) | screen | a copy that saves back: send it if it differs (`CopyBack`), read the file into it again, keep his beside the file ("A copy saves back"). `tabClose {tabId, discard}` drops a copy's changes not yet sent, `approve` for a key |
| `writeBackPiece {upload, index, data}` | operate; another host of his only | screen | one piece (at most 4 MiB) of the bytes the next `writeBack` names by `pieces`, kept for that write (files/pieces.ts) |
| `writeBack {ref, data, pieces?, version, copy?, into?, op?, origin}` | operate; another host of his only | screen | run where the file lies: `saveFile` by version, or with `copy` beside it under the keep-both name, or with `into` a new file in `ref`'s folder under a free name (`WrittenBack`); `op` with `copy` or `into` is the press's id, run through `runOp` so the same press again answers the file it made |
| `saveAs {source, at, name?, format, link?, place?, computer?, exists?, op}` | operate, and `approve` where others can open the folder | screen | a document saved in a format as a new file in the folder, or over the one of that name on his Replace, linked unless `link` is false ("Save As…"): `SavedAs` |
| `links {source}`, `linkAct {id, act}` | read; operate and his own edit there | screen | the files a document is linked to (`DocLink[]`); Unlink, Retry, Replace or Keep Both on one |
| `saveAsWord {source, at, name?, op}` | operate, as `saveAs` | screen | an older window's Save as Word to…: `saveAs` with Word, Keep Both and no link (`SavedAsWord {name, ref}`) |
| `make {at, kind, name?, from?}`, `rename {ref, name}`, `move {refs, to}`, `copy {refs, to}` | operate, and `approve` where others can open the place | screen | `FileDone`: the things as they are now, and a `refused` row with its sentence for each one that could not be done ("New, rename, move and copy") |
| `trash {refs, op, writes?}` | operate, and `approve` where others can open the place | screen | each ref through the door first (one refused refuses all), then to Trash ("Trash"); `writes`: each open copy's writes his question showed ("A delete in a library"); answers `FileDone` with `trashed`, the row ids Undo passes to `restore`, and `unknown` on a refusal whose outcome its disk did not say |
| `restore {ids, op}`, `purge {ids?}` | operate, and `approve` where others can open what comes back; approve | screen; never | the workspace's own rows ("Trash"): `FileDone` with what came back and where; `{ purged }` |
| `upload {at, name, size, sha256, op}` | operate, and `approve` where others can open the place | screen | `{ uploadId }`; the bytes then go as `attachment.chunk` and `attachment.commit` ("Upload") |
| `home {workspaceId}` | read | yes | Waiting on you (held file acts, closed copies whose changes their file did not take (`unsent`, to his press alone), and this host's files with suggestions waiting: "Agents"; then LifeOS rows with suggestions waiting and mail's files not kept, and a key without `approve` gets no mail's), Starred and Recent, 12 each. Not a thread's or a peer's |
| `names {workspaceId, text}` | read | yes | Go to's list, 20 rows at most, from the database alone ("Search and Go to") |
| `search {workspaceId, query, filter?, cursor?}` | read | yes | a page of 100 results, newest first, each with `where`; `more` where a source stopped early, `asleep` for the places of a sleeping VM, `byName` for the places matched by name alone |
| `searches`, `saveSearch {id?, name, query, filter?}`, `dropSearch {id}` | read; operate | yes | saved searches, the Docs view's saved views (`work_docs_views`). Not a thread's or a peer's |
| `project {ref, projectId, on}` | operate, and `approve` where others can open the file | screen | Add to a project… and Take out of this project: `{ projects: { id, name }[] }`, the file's projects after the change ("LifeOS, From mail and Projects") |
| `read {ref, offset, length, version?, itemId?}` | read | screen | bytes of a file whose bytes are here, by version |
| `preview {ref, page?, width}`, `thumbs {refs, size}` | read | screen | a PNG made on the file's own host, or a plain tile ("Previews") |
| `page {ref, itemId?}` | read | screen | an HTML file's token for its live page, never a thread's ("An HTML file is its live page") |
| `archive {ref}` | read | yes | a zip's entries from its directory ("An archive's listing") |
| any of the above with a Drive folder (`{at: 'drive'}`), a Google file (`{at: 'google'}`) or a Drive place's id | | | the same answers, from Drive ("Google Drive"); `copy`, `upload`, `write`, `read`, `preview`, `thumbs` and `archive` refuse it in a sentence |
| push `work.files {workspaceId, at?, tabs?, places?}` | | | a folder a tab shows changed (`at`: its key; sent with `{ path }`, so a key that could not name the folder never hears of it), or the tabs changed (`tabs`: their new revision; a client asks for the list again) |

Every change takes an operation id (`op`), and may carry `asked` and
`origin` (the door's table).


## LifeOS, From mail and Projects

`files/places/lifeos.ts` (F4), over the LifeOS functions listed in
[work-lifeos.md](work-lifeos.md) "What Files asks of LifeOS". Nothing here
keeps a byte of a document: rows come from LifeOS through the host's own
session, kept 30 seconds (`keptRead`; the catalog is the docs pillar's
reader, `lifeosCatalog`, which `doc_find` reads too), and every change is a LifeOS mutation that passes
the one door first.

**The places.** A workspace linked to a sector gets, after its own places:

| Place | Id | Kind | Holds |
|---|---|---|---|
| LifeOS | `lifeos` | `lifeos` | the sector's active projects as folders (`{ at: 'project', id }`), then the documents and sheets in no active project (a row of a finished project is at the top, with its `project`) |
| a project | `project:<id>` | `project` (a lens) | the projects the Projects column lists (backlog, active, paused), oldest first by its own `projectOrder`; it lists the project's LifeOS rows and the files linked to it (`projectItems`, read with `projects:page`) |
| From mail | `mail` | `mail` (a lens) | the files of the sector's mail of the last 30 days he has not kept, newest first; `count` is how many |

`places` answers from what was kept and waits 1.5 s at most for a first read;
a read behind it that changes the answer is pushed as `work.files {places:
true}`. With no LifeOS session on the host the LifeOS place and From mail are
listed with `{ state: 'signed-out', detail: 'LifeOS is not signed in on this
host.', lifeos }` (`lifeos` is the session's state by name, for the window to
word; a host a release behind sends `signed-out` alone), New offers nothing
there (`makes: []`), and no project lens; Files itself stays up. The window
greys them, and a page of the LifeOS place, From mail or a project says the
state in the body's place by the host's live status (`useLifeosPlace`,
work/files/lifeosPlace.ts, drawn by `DownEmpty`), the computer named, with
the rule's one press (docs/DESIGN.md "Loading and empty states"): Retry for
silence alone, Sign in or Show the code where this window may pair the host,
else who can; a session on its way is a wait with no press. No New and no
other line is drawn over it. When that host's status says connected the
folder is listed again, with the list's bones until it lands (`useLiveDown`'s
`again`), never the old cause and no New; the window asks the host for its places again on
the `work.lifeos` push that moves its LifeOS places' state (`lifeosMoved`,
store.ts). A thread and another host of his are
given none of them; a remote key without `approve` gets no From mail.

**A row.** A LifeOS document or sheet is `ref: { at: 'lifeos', table, id }`,
keyed `lifeos:<table>:<id>`, named by its title, with `changed` (its last
edit), `shared` (LifeOS says so, or a live guest link shows it),
`state: { is: 'suggestions', count }` where the catalog counts suggestions
waiting, and `project`. A row of the workspace's folder or a library that a
project links carries `project` too (`withProjects`, from the links kept for
the sector; a folder's list never waits for them, and a first read lands as one
push of the folder: "What the window keeps"). A mail's file is the Mail view's `{ at: 'mail', threadId,
messageId, partId, name, contentType?, size? }`, keyed `mail:<message>:<part>`,
with `by` its sender and `where.trail` the mail's subject.

**The door for a LifeOS ref** (`locateLifeos`, policy.ts, then
`lifeosRow`). A thread names only its own workspace; another host of his
reaches nothing of LifeOS; the workspace must live here and have a sector;
a remote key reads From mail and opens a mail's file only with `approve`, as
reading his mail needs. Then every caller's id is read from LifeOS and held to
the workspace's sector ("That is not in this workspace's part of LifeOS.";
one LifeOS no longer has: "That is not in LifeOS any more."). `locate` keeps
its paths; a LifeOS ref never reaches it.

**What a hand may do** (the LifeOS place's `can`: `make`, `rename`, `move`,
`edit`, and `trash` and `restore` once `catalog:trash` answers):

| Verb | Does |
|---|---|
| New | a LifeOS document (`docs:create`) or sheet (the sheets service's `create` into LifeOS), at the top or in a project; a folder is refused "A project is made in Projects.", a deck or a text file "LifeOS holds documents and sheets. Make anything else in your workspace's folder." |
| Rename | `docs:rename`, `sheets:rename`: the title, whole |
| Move | between projects, or to the top (`docs:setProject`, `sheets:setProject`); out of LifeOS the grammar's "A LifeOS document lives in LifeOS. Export a copy instead."; a file of a disk into LifeOS "Only a LifeOS document lives in LifeOS. Make one there instead." |
| Delete | into LifeOS's own trash (`docs:remove`, `sheets:remove`), and the row's live guest links end here at once (`guestRuntime(ctx).revoke`); before LifeOS's trash is live, "LifeOS cannot put a document back yet. Delete it in LifeOS." A selection with other rows passes their door first (`admitTrash`): one refused refuses the whole delete, and no LifeOS row goes; one the other rows' own run refuses after the LifeOS rows went (a Drive file gone since its door) still says what went, with its Trash rows for Undo, beside each other row's refusal. A mixed Put back does the same, naming a row by its name only where Trash would list it to that caller (of this workspace, a path it could name), else by its id |
| Put back | the Trash lens lists LifeOS's trash (`catalog:trash`) beside the folder's, keyed `trash:lifeos:<table>:<id>`; `restore` sends each id to its own place, and a LifeOS id only when it is in this sector's trash; a row LifeOS says others can open needs his press, as its delete does. The whole selection is admitted first ("Trash"). Empty Trash empties the folder's rows; LifeOS's go after its 30 days |

Each passes `admitWrite` with the row's `shared`: a row with a live guest
link counts as shared, so a key needs `approve`, his window asks "Delete for
everyone?" before a delete, and a thread's change would be held (the wire
takes no thread's change; the `files_*` tools name files by path, so a
thread changes LifeOS rows with LifeOS's own tools). Each runs under its
operation id (`runOp`).

**Opening.** A LifeOS document or sheet opens in a Files tab in its kind
with its own `{ at: 'lifeos' }` source; a mail's file as the Mail view's
`{ at: 'mail' }` item, in the kinds a mail's file opens in beside a mail
(PDF, sheet, media, slides, a document read only, meeting); anything else
"This file has no viewer here. Keep it first, then open it."

**Keep** is `copy {refs: [a mail's file], to: a folder of the workspace}`:
the door is asked as a copy from From mail into the folder (the grammar's
one copy out of mail); the part is fetched as an item of the Files pane
(the mail pillar's fetcher holds it to the workspace's sector), copied under
a free name with `makeFile`, and marked kept (`work_files_kept`), so From
mail, its count and Waiting on you leave it out. A copy into a library is
refused. Save to workspace in the Mail view keeps no such mark.

**Projects** (`work.files.project {ref, projectId, on}`, `operate`; through
the door as an edit of the file's place). A LifeOS row moves into the
project, or out of it to LifeOS's top; any other file is linked
(`projectItems:add`, titled by its name) or its link taken away
(`projectItems:bySource`, then `projectItems:remove`); a mail's file is
refused "A mail's file is read only. Keep it first." The project must be
one of the sector's. A file Files renames or moves on a disk takes its
links with it: the module's start registers a `registerFileMoved` hook that
calls `projectItems:repoint` after the move lands, only for a file a project
links (`repointLinks`).

**Home** (`home`): `waiting` is the held file acts and this host's files
with suggestions waiting ("Agents"), then the LifeOS rows with suggestions
waiting, newest first, then the mail files not kept, 12 in all. The window
shows each file once, in the first of its lists it belongs to (`homeLists`): one
file goes by more than one key (a library's file starred by its library and opened by
a computer's path), so a row is the same file by its key, where it lies (`refKey`) or
its place and folders by name. A file tab's ⋯ reads Star or Remove Star from the
host's Starred lens (`useListing` on it, which follows each star), his own press
standing until the lens says so once the host took it (a refused star changes nothing but its toast); its end is `fileMenuEnd` (FileTabView.tsx). The
header's folder line goes back to the tab that shows that folder, the opener first
(`tabShowing`), else opens one beside it. A mail's file is saved with Save to
Workspace ("Saved Quote.pdf to Dummy Esports").

**Search**: "Search and Go to" above.

Not yet: the window's screens for these (the renderer's build), a thread's
`files_*` tools in LifeOS, the phone's contract rows for
`work.files.project`, and suggestions counted on a file of a disk.

## Search and Go to

`files/search.ts`, `files/names.ts`, and the shared rules in
`src/shared/work/fileSearch.ts` (`matchesName`, `rankName`, `parseGoTo`,
`searchOfView`, `viewOfSearch`).

**The names table** (`work_files_names`) holds every file and folder this
host listed or found for a workspace: its key, where it is (`ref`, the same
`{ file } | { folder }` a mark holds), its name, its place's id, its kind,
when it changed. No byte of a file. It is written after an answer is sent
(`setImmediate`, one prepared statement, one savepoint a page): every page a
`list` answers (not a lens), and every search's results.

A row leaves when:
- its file is gone, or its library is no longer listed (turned off, removed,
  signed out), as found by any Go to or search that meets it (`checkRow`);
- a `places` answer to his window no longer lists its place
  (`forgetGonePlaces`, one DISTINCT query after the answer). A thread's or a
  key's answer lists fewer places and never drops a row;
- a verb renames, moves or deletes it: `renameName` and `dropName` (the rows
  under a folder go, and come back when it is listed), for the verbs to call;
- the workspace is deleted.

Escape from Go to's or Search's field gives the focus back to what opened it,
else to the bar's press of the same name (`closedBack`, files/GoTo.tsx); a
press elsewhere that closes the field leaves the focus where it landed.

**Go to** (`names {text}`) answers 20 rows at once from the database, never a
walk and never a call to the Windows VM: the open tabs and recents that hold
every word first (not for a thread: they are his own), then names from the
table, ranked by `rankName` (a word that starts the name, then one that
starts a word in it, then one inside a word; then the newest). No words: the
recents alone. Every row is checked for the caller before it is answered: a
file of this host is located for the caller (`locate`; what throws is
dropped), and its library must still be listed. `parseGoTo` reads "new sheet
called travel" (also doc, document, deck, slides, note, text file, folder;
"called" and "named" optional) for the window's "New sheet called …" row.
Return in the window takes a row of the names for the words in the field:
while an older answer is still drawn, it waits for the newer one. A row draws
where the file lives as a search's Where does (`WhereWords`): the folder it
lies in is kept and the place gives way first, and the whole of it gives way,
down to 10em, before the name does.

**The list in a narrow window** (Page.tsx). A busy row's words take By's
room too from 480px of list, so "Opening… 8.0 of 20 MB" reads whole. The
selection bar keeps its verbs beside the count from 30rem of list; narrower,
they are one Actions menu with the same rows, between the count and Clear. The
note over the list ("Searched by name only: …") says the whole of a cut part on
hover. A cut place keeps the space before its "›" ("Dummy Es… › Events").

**A search** (`search {query, filter?, cursor?, seen?, replaces?}`) looks
for every word of the query in a name, case-blind, in five sources at once
(the four below and LifeOS), each with its own deadline (20 s) and its own
stop, each giving the event loop a turn as it goes:

| Source | What it reads | Caps |
|---|---|---|
| the names table | rows of the workspace, each checked as Go to checks it | 2,000 rows |
| the workspace's folder | names, streamed folder by folder (`opendir`); hidden names and links left out as a listing leaves them, a link never followed | 20,000 folders, 2,000 hits, 10 s |
| the libraries on this disk | the office pillar's walk (`searchLibraries`), names only | its own: 20,000 folders, 1,000 names, 15 s, the newest 200 |
| the libraries in the Windows VM | the guest's own walk (`vmSearch`) | its own, the same |

A hit is one row whichever source found it (by its key; a walk's facts win
over the table's). Results come newest change first, 100 a page; the cursor
is the last row's change and key. A search is kept 30 s per caller, query
and filter (eight at most, the least used first), so the next page runs
nothing again; a cursor of another search answers `stale`. `more` says a
source stopped before its end.

- **In parts** (M13 of the performance pass). A search is one live run on the
  host (`start`, search.ts): the names this host holds answer first, and each
  place merges in as it answers, under its own deadline, so a slow or stopped
  place never holds the rows already found. A caller that sends `seen` takes
  it in parts: asked with 0 it answers once the names are in, with the places
  that answer within 300 ms (`CAPS.firstMs`), naming the rest in `pending` with
  `parts` (how many answered); asked again with those `parts` it answers once
  another place has. A caller that sends none (a thread, the phone, a window a
  release behind) has the whole search in one answer, as before; a later page
  is cut from the whole search.
- **Stopped for real.** A place's deadline stops its walk (the folder walk and
  the library walk between folders, the VM's ask at its door), not only the
  wait for it. `replaces` names the words of the search the same tab ran
  before: that run stops at once; a run no one waits on any more stops too.
  A desktop's own search (`work.office.filesSearch {replaces}`) stops the walk
  the same caller replaces.
- **No author read.** A search reads names, sizes and times: who last saved a
  file (read from inside it) is read only where the filter asks who
  (`searchLibraries {who}`); a desktop's search never reads it.
- **The names table** is fed once a search ends, as its first page always fed
  it: names only, no new feed.

**Words inside a file** are read only where it is cheap and his own: a
`.md`, `.markdown`, `.txt` or `.csv` of 512 KB or less in the workspace's
folder whose bytes are on this disk, the newest 200, each text kept by path
and change time. Never a file in a library, never a file kept in the cloud,
never one over the cap (`search.test.ts` watches every read). A `.tcdoc`'s
text is not searched here: it is read through the Work service, which only
`doc_find` asks (`docs/find.ts`).

**The Windows VM** is searched while it is awake. A window's search never
wakes it (his window, a remote key, another host of his): the answer says
`more` and names the VM's places in `asleep`, for the window's line and its
Wake press. A thread its workspace lets use the VM wakes it and waits (H6,
2026-12-06), its row saying "Waking the Windows VM"; a wake that fails leaves
the places in `asleep` as before.

**By name only.** A library has no index of the words inside its files here:
the walk on this disk (`searchLibraries`) and the guest's in the VM
(`vmSearch`) match names alone. Each such source names the places it searched
in `byName` (`SourceAnswer`, the answer's optional `FilesListing.byName`), and
the window says so in the search's line (`searchGap`): "Searched by name only:
Events and General", muted with nothing to press, under "Nothing found", or over
results only as the second line of a place left out (asleep, unsearched, not fully
searched): over hits alone it changes nothing he sees (`searchGap(listing, hits)`). His desktops' own walks (`work.office.filesSearch`) match
names alone too: each desktop that answered adds its libraries (`DeskSearch.libraries`,
the sidebar's), joined with the host's (`namedOnly`, store.ts). Only the
workspace folder's small text files are read for words: a `.tcdoc`'s or a
`.tcsheet`'s are never read by this search (docs/find.ts keeps its reader to
itself), so where the folder holds one its name did not match, the folder's
answer names "TempCode documents and sheets" in `byName` (`OWN_BY_NAME`,
`Walked.sealed`).

**His desktops' folders** are theirs to walk: a host cannot walk another
computer's folders. So on a search of every place (his Return, or a saved
search opened) the window asks, itself, each desktop the workspace may use
that it holds a direct link to (`desktopsFor`, work/shell/desktops.ts, shared
with Work search), with the search Files already has there
(`work.office.filesSearch`: names alone, its own caps; a deadline of 20 s).
Never as he types, and never on a later page, a part or a push that lists the
page again (one ask a search, `deskAsks`; only Retry asks again). The host's
rows are drawn first; a desktop's, and each later part of the host's, join
below the rows shown (`mergeBelow`), so nothing on screen moves and nothing
fades, while the page's line names the places still searched ("Searching
LifeOS and the Windows VM", the spinner, nothing to press; `searchingNote`).
New words in a tab name the ones before (`searchReplaces`), sent as
`replaces` to the host and to each desktop. They land (`searchDesks` in files/store.ts, `deskRows` and
`mergeFound` in files/model.ts): each keyed as its library keys it, so a file
both sides found is one row, saying where it lies, held to the filter, and
opening from its place as any file of that computer does. A desktop joins
only a filter its rows can answer (no place, project, who or review:
`desksJoin`). A desktop the workspace may use that the window has no link to
(a PC only the box reaches), or whose link is down or did not answer, is
named in the page's one note: "Folders on Purdue laptop were not searched"
(`searchGap`), with Retry only where asking again could help. No new reach:
the window lists those folders by the same link. The words inside a file on
another computer are never searched. When results arrive, the scope note
takes the place of the LifeOS sign-in line if the search skipped a computer.

**The filter**: `kinds` (entry kinds), `places` (place ids; a library's id
takes all its channels), `within` (changed in a span before now: `day`,
`week`, `month`, `quarter`, `year`, the Docs view's spans, kept as the word
so a saved search stays current), `after` and `before` (fixed change times),
`shared` (true: only what others can open; false: only his own), `who`
(`agent`: a thread made it, or LifeOS says an agent last changed it; `me`:
who last saved it is his Work name, or LifeOS says he did; else a name in
who last saved it; a row that cannot say is left out; who saved an Office
file is read only when `who` is asked, and only from a file whose bytes are
here, and a LifeOS row says it only then too, as his Work name, or "You",
"An agent", "A guest": `LIFEOS_BY`). `review`: suggestions wait in it
(LifeOS's rows say so); `project`: it is in that project (a LifeOS row's
own, or a file of a disk linked to it). No words with a filter is a search
too ("every PDF changed this week").

**The bar** under a page of results (`SearchFilters`, Home.tsx): Kind, When
it changed (Any time, Past day, Past 7 days, Past 30 days, Past 3 months,
Past year; an older saved search's fixed times read as their dates), Others
can open, and More: Place, Project and Changed by as submenus, Needs review,
and Clear. More offers the places the search's host answers for and the
sector's projects (`filterChoices`), and any part a saved search holds that
is no longer listed, so every part set can be seen and cleared (`moreRows`,
`pickMore`).

**The fence** is the list's. His window: every place of the workspace on
this host. A thread: its own workspace's folder and libraries, the VM only
where its workspace turns it on; a thread of another workspace, none. Another
host of his: the libraries alone, no names table. A remote key: only what it
could name; its rows are cut by the real path on every page (`ctx.reaches`),
so a library hit outside its roots never leaves the host.

**LifeOS** is the fifth source (`lifeosSource`): the catalog's titles that
hold every word and the documents whose words do (`catalog:search`), for his
window and his keys, never a thread or another host. Its rows are read from
LifeOS each time and never fed to the names table, so Go to lists a LifeOS
row only from his recents and tabs.

**A later place** (Google Drive) is one function more: a
`PlaceSource` (`(scope) => Promise<{ hits, more?, asleep?, byName? }>`, each hit a
`FileEntry` with its place's id) added to `SOURCES` in `files/search.ts`. It
honours `scope.signal`, holds to its own deadline, reads only names (and
text where the place has an index), and checks its rows for `scope.rowsBy`.
LifeOS then answers `review` and `project`.

**The window keeps a search page's filter** by its tab and the search it
shows (`searchFilterKey`), so another search in the tab starts with no
filter and a saved search with its own saved one.

**Saved searches** are the Docs view's saved views: the same rows of
`work_docs_views`, read and written through the docs pillar's own store
(`listViews`, `saveView`, `dropView`), so a window a release behind that
still has the Docs view and Files never disagree. One pure mapping turns one shape into the other:

| Files | Docs view | Where they differ |
|---|---|---|
| `query` | `query` | |
| `kinds` (entry kinds) | `kinds` (canvas kinds) | a deck is `slides`, a picture or video `media`, sound `meeting`; a form and a dashboard are no file kind; a folder, text, an archive are no Docs kind |
| `places` | `where` | `lifeos` and `folder` are the same; a library is Docs' `microsoft`; Google's and a thread's are no Files place |
| `project` | `projects` | one project both ways; more is Docs' alone |
| `who` | `by` | `me` is `owner`, `agent` is `agent`; a name is Files' alone |
| `within`, `after`, `before`, `shared`, `review` | the same | Docs reads `shared: false` as no filter |
| | `held`, `group`, `sort`, `layout` | Docs' alone |

What Docs cannot say exactly is kept beside its spec in the same row
(`files: { kinds, places, who }`); Docs' own wire drops that key when Docs
saves the view again. A search carries its view's whole spec (`docs`), and
saving it from Files changes only what the search changed, so a Docs view's
grouping, order, layout and its own filters are never lost.

A view saved before F6 opens as a search that finds the same rows, part by
part (`search.test.ts` holds each mapped part to the Docs view's own
`passes`). **What a saved view says that Files does not**, kept in its row
and read by no search:

| Docs | Why it is left |
|---|---|
| `held` (a held act names it) | the Outbox lists each held act by what it names; no file row carries a count of them |
| more than one project, or No project | Files' `project` is one project; the LifeOS place lists projects as folders and the rows in none at its top |
| `where` Google, Microsoft, Thread | Google is no place yet; a library is a place by its own id, which a Docs view never named; what a thread made is Made by threads |
| `by` a guest | LifeOS says a guest changed it with no name to match; such a row says "A guest" when Who is asked |
| kinds form and dashboard | no file: each opens from its thread |
| group by project, sort by date created, the table layout | Files groups by kind, date and place, sorts by name, change, size and kind, and lays out as a list, grid, columns, gallery or beside |

## Opening a file from another screen

A screen with a file to show calls `openInFiles(workspace, target)`
(`work/files/openFrom.ts`): the file opens in a Files tab of the workspace
on its host (`work.files.open`; a file open already is shown in its tab),
or a new tab stands on a page (`{ page }`), then the Files place shows. A
refusal is thrown in the host's words for the caller's one toast; the
screen he is on stays. `openDocInFiles(workspaceId, doc)` is the same for a
LifeOS document from a screen that holds only the workspace's id (a
meeting's page, a person's page), with its toast. A Work search hit of a
LifeOS document is `{ to: 'file' }`, through the same door.

A way in that still names the Docs view (`{ view: 'docs', doc? }`: a window
from a release behind, a search hit or a notice a host a release behind
sent, a kept Recent) is taken by the view frame (work/shell/WorkViewPage.tsx)
and opened as `filesOfDocs` says: the document in a tab, or with none named
the LifeOS place (`LIFEOS_PAGE`). A refusal still shows Files, with the toast.

## Open beside a chat

A file is a file, not a chat (above), but he may send one to a chat of the
job without leaving Files: Open beside a chat… on a file's row (model.ts
`actsFor`, the `beside` act, offered for one file, a Microsoft form and a
mail's file, never a folder or a choice of many) opens a picker of the job's
live chats, the one that holds the file first (`work.files.threads`, as Ask's
dock finds it), and Return opens the file in that chat's pane by
`work.files.toThread`. The host seats it as `work.files.open` would seat a
tab, in the thread's pane instead and with no tab made: a form by its own
source, a LifeOS document by LifeOS, a Drive file by Google, a file of
another computer or of the VM as the thread's own copy (`copyIn`), a file
others can open where it lies, under its hold rules. The fence lists it
with `work.files.open` (remote/fence.ts `GUEST_METHODS`, `ELSEWHERE_METHODS`).
The whole account, with the picker that does the same from the chat's side,
is work-canvas.md "Open beside chat".

## A desktop the window cannot reach

His Mac's window (and any window) has no link to a PC that links only to the
box. `useReach` (work/files/store.ts) asks such a desktop of a box workspace
through the workspace's host: each id in `mayUseDesktop` the window has no
link to goes through `filesLink` (work/files/farLink.ts), which sends
`places`, `list`, `stat`, and on his press `trash`, `restore`, `rename` and
`move`, as `work.files.across`, and refuses anything else.
The box (files/across.ts) asks the desktop over `ctx.peer` as the workspace's
Files pane, so `ctx.peer`'s own gate holds: the workspace may use that
desktop, and the desktop is linked now. The desktop answers under its bridge
policy for the box and the peer rule (its libraries alone); its own
always-ask rules stand. The box refuses a thread, another host, itself, and a
desktop whose device binding is not live (`setLiveBinding`, filled in server
index.ts by devices/binding.ts `mayRoute`: a given computer stopped or removed
answers "That computer's link to this host is stopped or removed."). Places come back with `trash`, `rename` and `move`
alone of the changes, named as the box names that desktop (`name`).

- **Joined, never kept.** `places`, `list` and `stat` through the box asked while the same one (per workspace, host,
  method and params) is in flight join it: one peer call for both. Nothing is kept once it answers (2026-11-25, sol
  review S1: a kept answer skipped that desktop's own bridge policy and Files fence for 5 s), so every later ask
  meets that desktop's gates again. The window never draws such a folder from its keep: each showing asks again
  (store.ts `useListing`, "What the window keeps"). Work on,
  the binding being live and the workspace's "May use this computer" run on every ask before it joins one; a
  workspace no longer allowed is asked through and refused as before. A change sent to that desktop, and Work off,
  drop the asks in flight, so no ask after them joins an answer from before them.

- **Delete, Rename and Move there** (2026-11-24, the owner: "Trying to delete a file says its on another host ask that
  host, shouldn't happen"). On his press alone (his window, or a key that may approve; a thread never, `pressesFor`), the
  box sends each to the desktop with `origin: {from: 'window'}`, so that desktop's door asks it as his
  (`admitWrite`, the same question "Delete X for everyone?" first). A delete goes to that desktop's own bin (a Mac's
  Trash, a PC's Recycle Bin through tc-office) and its Trash row is kept there; the toast's Undo, and Put back, go
  the same road (`restore`, admitted there for his window's press, `fromHisWindow`). A move stays inside that desktop;
  to another computer it is a copy, then a delete. A rename or a move re-points the workspace's copies of the file
  (`copiesMoved`). A desktop not reachable says so in one line and nothing is changed. That desktop's Trash rows are
  not in the box workspace's Trash list.
- **Asked of the box by name** (a file tab's header or a merged row whose window copy lies on the box): a
  `work.files.trash`, `rename` or `move` whose refs all name one other host is sent there the same way
  (files/across.ts `trashElsewhere`, `changeElsewhere`), never refused with "That file is on another host"; its Trash
  ids come back as `far:<host>:<id>`, so a Put back asked of the box goes to that host (`restoreElsewhere`); once that
  bin took a file, the box's copy tabs of it close (`closeFarTabs`), the unsent words they held let go only after the
  bin answered and only as far as his confirm showed them (`writes`, `copyDeleted`). Files of two computers in one delete are refused: "Delete the files of one
  computer at a time."
- **A drive with no bin** (a mapped drive `R:` or a `\\server\share`, `noBinDrive` in shared/work/files.ts): its place
  says `bin: false`; the window always asks, "Delete Roster.xlsx for good?" over "Deleted from R: at once; it cannot be
  put back.", and sends `forGood`. That host still asks its bin first; only where the bin will not take it, and only
  with `forGood`, it deletes for good and keeps no row (trash.ts `trashInLibrary`). Without `forGood` (an older window,
  a thread's held delete) it refuses: "R: has no bin: a delete there cannot be put back, so it is asked as one."

Opening a file there is the copy a Mac-held file gets
from a box workspace (`work.files.open`, `copyIn`), which reads it through
the bridge: the PC's Access for the box must be **Read** or more. A row's
and a file tab's Copy to… and New stay listed and
greyed, as the place refuses them; their tooltip names the road, not the
place's general sentence: "Purdue PC is reached through the box. Change
its files on Purdue PC itself." (`farWhy`, model.ts; `far` on `actsFor`,
set by FilesView.tsx `farOf` where the window has no link of its own). A desktop
asleep, off its VPN or with TempCode closed answers nothing, and its places
read as not reachable with one line. No push crosses: the desktop's places
are asked again with the workspace's own.

A thread on the box reaches the same folders with its own tools: `files_*`
(files/tools.ts `hostsOf`) list them over `ctx.peer`, `teams_read` (office
pillar, by the library's id from `teams_libraries`) reads a file's text, and
a change in a folder there is held as `file.act`. All of it needs the PC's
Access for the box at **Read** alone: with it Off, the PC refuses ("this
host's bridge is off for that host"). Opening a file in its app there
(`teams_open` on that host) is a press the PC asks for, as any action beyond
a read. A desktop asleep, off its VPN or with TempCode closed reads in a
window as "<name> did not answer" with Retry: the box says "<name> is not
reachable now." (the typed away, `NotReachable`), naming it as it last saw it.
The box tells when a desktop that dialed it registers again or goes
(`HostRead.onReach`, peer.ts): copies that wait for it are sent at once
(`retryWaiting`), and each Work workspace that may use it is pushed
`places` (across.ts `reachChanged`), which the window's far link passes on
(farLink.ts), so its places and a folder of it left open on screen are asked
again with no press. A desktop that stops answering keeps the places it last
said in the sidebar, each `unreachable` (store.ts `useReach`), so a folder of
it left open stays its folder and is never "not here any more". A folder that
then does not answer keeps its rows under
the line, with when they were read ("This is the list from 1:40 PM."), and a
copy's line names that desktop by its last read or the name the box gave it
(FilesView.tsx `copyHostOf`), never "another computer" while it is known. The
journey's desk runs on the box itself, so it registers as the box's machine
name. The phone lists a desktop's places the same way, through the
workspace's host, and reads them only.

Proven 2026-11-24 in the Windows rig (.temp-code/plans/landed/pc-setup/files-across/):
a stand-in Mac window listed and opened `J:\Esports` on the rig PC through a
stand-in box; a box thread's `files_places`, `files_list` and `teams_read`
reached it and its `files_move` was held.

## What the window keeps

The window paints what it holds first and asks behind it (work/files/store.ts; the rules in work/files/keep.ts and
shell/actions.ts; M3 of the performance pass).

- **Reach.** Each workspace's places as last painted (24 workspaces, by link and workspace) are drawn in the first
  render of a return, and every host is asked again behind them; each answer takes its host's place as it lands, so
  the folder's copy does not change under a page. A cold open asks the workspace's own host's `places` at once, beside
  `work.workspace.get`, and paints once the settings say whether the Windows VM is the workspace's: two round trips in
  a row, not three.
- **Settings.** `work.workspace.get` is kept per workspace and joined while out (`SETTINGS_KEEP_MS`, 5 minutes), and
  dropped when this window sets them or the host's link comes back; Settings and Allow read them fresh, as they write
  from what they read.
- **Home** is kept per link and workspace, read once on open and again only on a `work.files` push with `marks` (the
  host sends one when a star, a recent or a thread's made-by mark changes, files/marks.ts) or a reconnect; pushes
  while a read is out make one more read.
- **Listings.** `LISTING_KEEP_MOST` (24) at most, each gone `LISTING_KEEP_MS` (10 minutes) after it was last shown or
  its last reader left, never one on screen; no empty listener set is kept. A place its host answers without (a
  library no longer synced, the VM switched off for the workspace) takes its listings with it at once (as its page
  leaves the screen, if it is on it); Work off on a host drops that host's listings, reach and Home. A kept listing
  is names, sizes, times and marks; the host fences every ask again, and no permission is read from a mark.
- **Back.** A folder shown again within `LISTING_FRESH_MS` (5 s, the host's own freshness) of its first page, with no
  push naming it since, is drawn as kept and asks the host nothing; the window hears each host's pushes once for the
  keep, so a change named while no one shows the folder makes its next showing ask once. A folder of a desktop the
  window reaches only through the workspace's host (`work.files.across`) is never drawn as kept: nothing of it is
  pushed, so each showing asks. Back's own `tabSet` stays
  (the host keeps where each tab stands), and while it is out its own tabs push asks for nothing; a newer revision is
  asked once after its answer.
- **Draws.** A read of a page already drawn (a push, a showing past 5 s) never puts it back to loading and keeps
  every row object whose row did not change (with who saved it), and each row is a memo `FileRow` taking `on: boolean`:
  a push that changed one file draws one row, and a press that moves the selection draws two.
- **Project marks** come behind the first rows: `list` draws them from what is kept of LifeOS's links and asks
  behind its answer, and once that read lands with marks the rows lacked the folder is pushed once and drawn again.
  Search keeps its 1.5 s wait for them.

## A tab

The open tabs belong to the workspace and are kept on its host
(`work_files_tabs`, `files/tabs.ts`), so they are there after a restart, in
a second window and on every client. One ordered list holds page tabs (a
folder or a lens) and file tabs.

- It changes by one verb a change, each one transaction under a
  workspace-wide revision (`work_files_revs`), said once as a push.
- A file tab is a canvas item owned by the workspace's Files pane,
  `filespane_<workspaceId>` (`filesPaneOf`, beside the Mail view's
  `mailPaneOf`). Opening a file makes no thread. The item is opened and
  closed inside the tab's own transaction (`CanvasStore.inside` holds the
  canvas's pushes until it lands), so the two can never disagree; at the
  module's start `check` drops a tab whose item is gone and an item whose
  tab is gone.
- A pane item is **deleted** when its tab closes, with what every kind kept
  for it (`WorkModule.itemsRemoved`, below). Nothing is left behind for
  every file he ever opened.
- A file opens in a tab of its own beside the tab it came from (`opener`),
  and never twice: opening it again answers its tab (`tabOf`, by the file's
  key).
- 32 file seats at most (`CANVAS_OPEN_MAX`); the 33rd is refused in one
  sentence and nothing is written.
- The last tab closed becomes the workspace's folder.
- An item that takes another's place (`CanvasStore.replace`: a Word file
  opened as a document becomes the `.tcdoc` made of it) is followed by its
  tab (`TabStore.follow`); the tab's key stays the file he opened.
- **One file, one writer of its marks.** A Google deck's review state is
  kept by item (it is no file of this disk), so a Google deck a thread
  already holds is not given a second seat: `open` answers
  `held: { sessionId, itemId }` and the window shows that thread's item. A
  deck on a disk keeps its state by the file (`deckKey`), and a PDF's marks
  and a picture's or video's notes are kept by the file (below), so those
  open in a tab while a thread holds them, and the two share one set. A copy
  of another computer's file (`openCopy`) is a file of its own: it opens in a
  tab of its own, and its marks are the original's (below).
- **Marks kept by the file** (canvas/fileKey.ts). The pdf and media
  pillars add `file_key` to each of their tables: the item's workspace and
  its file's `refKey`. Two items of one workspace on one file read and write
  one set of rows, kept under one of them (`keptOf`); an item with no file
  (a thread's own file, a mail's part, a Frame.io stack) or no workspace
  keeps its rows by its own id as before. Every read still comes through an
  item the caller may open (`fenceItem`), and the key holds the workspace,
  so an item of another workspace on the same file finds none of them.
  Closing one item passes its rows to another item on the file; when the
  last one closes they stay, by the file's key, and the next item that
  opens the file takes them (`dropKept`, from `itemsRemoved` and
  `sessionsRemoved`; `keptOf` hands them over): a highlight, a note or a
  filled field is the file's, and closing a PDF's only tab once took them
  away. Rows kept by item alone (no file, no workspace) go with their item.
  A Files tab's copy of another computer's file (his Mac's Teams library,
  a PC's, the Windows VM's) is made anew at each open, so its marks are kept
  by the ORIGINAL it is a copy of: the tab's `copyOf`, which Files hands the
  canvas through one seam (`setStandsFor` in fileKey.ts, filled by
  files/tabs.ts `copyOriginal`, so the canvas never imports Files). The next
  copy of the same original finds them; a copy of another original finds
  none. Rows an open copy wrote before this keep their key (`keptOf` answers
  an item's own rows first). A rename of the original on its own computer is
  not followed. A thread's own copy (`work.office.filesCopy`) has no tab and
  no record of its original here, so it is still a file of its own, and its
  marks end with it. A thread that moves to another host takes a copy of
  what it shares, with new ids, and the rows stay here for the tab
  (`fileKeyedMoveModule`). Each start fills the key for rows an older build
  wrote; where two items already kept rows for one file, the newest keeps
  the file's and the other keeps its own. The column is only added: an older
  build reads and writes the tables as before. Both canvases already listen
  by item, so each change is pushed once per item on the file.
- The host picks the canvas kind by the file's name; `as` overrules it (Open
  as a document). A library's Office file opens with its app behind it
  (`teamsCanvasOf`). A file no canvas shows answers "x opens in its own
  app." A file on another host of his, or in the Windows VM, is no file of
  this disk: `open` copies it into the pane's own folder (`openCopy`, over
  the office pillar's `copyIn`, which asks the far host through `ctx.peer`
  with the pane as its caller) and its tab carries `copyOf: { host, path,
  vm? }`.

Which tab is selected, and each page's order and row size, are each
window's own ("The screen").

## A copy saves back

`files/copies.ts`, the owner's order of 2026-11-23: a file from any place opens in the real editor and saves
properly. A Files tab's copy of a file on another computer of his, or in this host's Windows VM, sends what he
changed to the file where it lies, through that file's own door and by the version the copy was read at, never
over a file that changed there.

- **Which copies.** Those whose kind edits the copy's own bytes and says when it saved (`copySavesBack` in
  src/shared/work/files.ts): the sheet on an .xlsx or .xlsm, the deck on a .pptx, the `file` kind's text. A
  document edits a `.tcdoc` made of the file, not the file (a Word file's is kept in the hidden Word store and saved
  back by his press alone: "A Word file from another computer" below), and a .csv opens as a sheet of our own: those
  copies, and a PDF's, a picture's or a recording's, keep "A copy from MacBook. Changes stay here".
- **A file a pillar says opens only to read** is copied to read, and never saves back: a pillar registers its word
  with `registerReadOnlyFile` (files/hooks.ts), and `readOnlyOf` (files/readOnly.ts) asks it for the file where it
  lies, or for a tab's copy by the file it is a copy of (the tab's `copyOf`). `copySeat` asks before the copy is
  made: such a copy gets no record, so nothing is ever sent from it. Today one word is registered: a Microsoft form's
  answers workbook (msforms/workbook.ts `isFormsWorkbook`), which Forms alone writes; the sheet editor shows it read
  only and the sheet and office tools refuse it (docs/agents/work-sheets.md "Packages").
- **The record** (`work_files_copies`, tables.ts): made by `openCopy` from what `copyIn` read in one look: the
  file's host and path (a guest path in the VM), its version, the sha256 of its bytes (`sent`), the copy's path
  here and its folder, how sending stands, and `closed`. Another host answers `office.filesRead {as: 'bytes'}`
  with the version beside the bytes (`readWhole` in save.ts: a stat, the read, a stat, the hash of exactly those
  bytes); a host a release behind answers none, so its copies keep their old line. A copy out of the VM is read in
  4 MB pieces with the helper's version asked with the first piece and the last (`vmVersioned`, office/files/handle.ts;
  the helper hashes the whole file for a version), each piece said as the drive's are ("Opening… 3.0 of 20 MB"); a
  last version that differs is read once more, then refused. The helper may answer the last version from the hash it
  kept for the first piece (a minute, while the size and change time hold), so the bytes are held to it too: the
  version's size and SHA-256 must be those of the bytes staged, else the copy is read once more, then refused (sol
  review S3; `sameBytes`).
- **One pass** (M8 of the performance pass). Each piece, from another host or the VM, is written into a staging file of
  the copy's folder as it lands (`Staging`: made new, never through a link, hashed on the way in) and the copy takes
  its place in one rename once every piece is in and its version held; a link where the copy would land is refused. A
  copy that fails, is refused, meets a file that changed or is cancelled leaves nothing, and a copy already there stays
  until the new one is whole. The record's `sent` is the hash made on the way in, and the body hash (`bodyOfAsync`,
  body.ts) is made from the bytes in hand with the package inflated in a worker: the copy is never read back. A file's copy is made, or read again for a reseat, one at a time
  (`oneCopyAtATime`, handle.ts: `copyIn` writes one path a file), and an open that waited looks for the tab first:
  two windows opening the file at once get one tab, and the second never reads the file over an edit the first took.
  The tab is found by where the file lies as well as by its key, so a library row and a file chip, which name one file
  by two keys, open one tab on one copy. A key another tab holds for another file (a merged library row whose host
  changed, the Mac's file and then the VM's) is never taken over: the file opens under its own address in a tab of its
  own, and the first tab's copy keeps saving to its own file. Where its own address is another file's key too, it
  takes one no tab, side or seat holds (`freeKey`, a count added); and a library row of this host whose key a copy's
  tab holds opens this host's file under its own path, never that tab.
- **One send** (`sendBack`): reads the copy as it lies and sends it only when its hash differs from `sent`. One send
  a copy is in flight; one asked while it runs runs once after it, reading the copy then, so the newest bytes go
  once. Another host: the peer verb `work.files.writeBack {ref, data, version, origin: {from: 'window'}}`, admitted
  there as his own save of that library file (`admitChange` as `edit`, a peer only with its origin, a file of a
  library of that host, never its VM), then `saveFile` by the version. The VM: `vmSave`, the guest's versioned
  `files.write {path, data, expect}`. Landed, `version` and `sent` move and `saved_at` is set. A copy over 4 MiB goes
  to another host in pieces (perf M9, files/pieces.ts): `work.files.writeBackPiece {upload, index, data}` two at
  once, then `writeBack {pieces: {upload, count, sha256}}` with no `data`; that host keeps a write's pieces in memory
  for that write alone (from the workspace's own host, one workspace, at most four writes, two minutes), joins and
  checks them, and admits and writes exactly as before. A host a release behind gets the whole file as before. Save as
  Word to another computer sends the same way.
- **The receipt is of the bytes sent.** `saveFile` answers the version of the bytes it wrote, read off the staged
  file before its rename (size, time, sha256), never a look after the rename, which a sync's own write coming right
  after would have answered as ours, so the next send would have gone over it. And it takes a file whose time alone
  moved, its size and sha256 the same, as the version named (`sameWord`): a sync's touch is no change. A send whose
  answer was lost after it landed is known as landed on the next try: met as a conflict, the file is read and holds
  the very bytes being sent, so the copy is held at that version, never said to have changed there (`deliver`;
  Word's saves go through the same door).
- **A lost answer, in every writer** (audit A4). `saveFile` itself answers a file that already holds the bytes being
  saved with its version and writes nothing: the same save, sent again. A save may also name `tried`, the sha256 of the
  caller's earlier saves on that version whose answer never came; a file holding one of them holds his own words and is
  written over by the version it has now. Any other bytes there are still a conflict. The text editor keeps the digest
  of each unanswered send until an answer comes and names them in the next (`work.files.write`'s `tried`,
  fileSession.ts). A Word file's record keeps its last unanswered export's sha256 (`tried_sha`), and the next press
  takes that export found there as its own write, never "changed there". A linked file keeps its last unanswered
  write's sha256 the same way (`work_files_links.tried_sha`, saveAs.ts `ownWriteThere`): found there, the next write
  goes over it by the version it holds. Each is cleared by the answer that confirms a write.
- **Saved means the file holds his write.** The record counts each time an editor replaced the copy's bytes
  (`writes`, bumped by `copySaved` as `saveFile` or `fileWritten` tells of the copy) and keeps the last of those the
  file is known to hold (`held`): a send landed after it was read, or a look found the copy's bytes the file's own
  (then `saved_at` is that look's time, not an older send's). Reload and Keep Both set `held` to `writes`. The tab
  carries both (`CopyBack.writes`, `held`), and the window says Saved only when `held` is `writes` and the write came
  after his edit began saving: the tab notes `writes` as the kind goes to saving and hands it to its ask (`CopyAsk.base`,
  fileText.ts `copyLine`); a write the file does not hold yet reads "Saving to MacBook…", and a save of his that wrote
  nothing into the copy reads "On MacBook", never Saved. Of the tab's word and the ask's answer the line reads the one
  that knows more (`newestBack`). An older host sends neither count, and its line is as it was. (2026-11-23,
  `.temp-code/plans/landed/F-workbook-not-saved.md`.)
- **Three things ask for a send, and all meet there.** `saveFile` replacing a recorded copy's path (`onFileSaved`
  in save.ts, which the module's start hears): the sheet's saves, and the `file` kind's text, whose
  `work.files.write` of a copy goes through the door to the copy. An editor that writes its file its own way and
  says so (`fileWritten` in save.ts): the deck's `replaceKeeping`, after every hand edit, undo, accept and restore,
  so a deck's edit is sent by the host itself with no ask of the window. And his window: when a copy's kind goes
  from saving to saved, or says a newer save time (`copyBackDue`), the tab asks `work.files.copyBack {workspaceId,
  tabId}`. The window's ask is his own edit of that file: his window, or a key that may approve (`admitOwner` over
  `admitWrite`); a key without approve is refused "Others can open that place: this key may not change it.", a read
  key by its capability, a thread by `THREADS_BY_TOOLS`. The same key that may approve reads a text copy's words
  (`readCopy`): his Mac's window on the box edits a library's text file as his window there does.
- **The states**, on the tab (`FileTab.back`, `CopyBack`; every change bumps the tabs' revision, so each window
  asks the list again): `ok` (`at`: when the host last found the file holds these bytes, by a send or by a look;
  the tab says Saved only for the newest write, as above), `sending`, `changed` (the file changed there: nothing
  is sent over it until he chooses), `gone`, `away` (its computer, or the drive its file lies on, did not answer: the
  changes wait here), `refused` (`detail`, its sentence). One classifier tells them apart (copies.ts `unreachable`):
  a PC that answers "J: is not reachable now." (its mapped drive away, the VPN down) is away, since that sentence is
  the type `NotReachable` (files/policy.ts) as it crosses the host link; the fence, a bridge policy or a place not
  his is refused, and nothing is sent again on its own. The same rule holds for a link's autosave (`waiting` against
  `refused`, saveAs.ts) and a Word file's. An `away` copy is sent again when its computer answers: another host once its link is
  up, the VM once it is awake (looked at every 30 s while any copy waits; a send never wakes the VM from there), and
  on his next save. A send a dead process left under way waits as `away` (`settleCopies`).
- **Reload** (`work.files.copyReload {tabId, writes?}`): the file read again into the copy's place, a new record, and
  the kind drawn again from the copy. It drops only what the question he answered named: `writes` is the copy's
  writes that question showed (`CopyBack.writes`; absent, those at the press). The file is read first; then, under
  the copy's lock (the `refKey` of the copy every editor's save takes) and once the deck's work on it has ended, the
  copy must still be at those writes, or Reload is refused "This copy was edited since you chose Reload, so nothing
  was dropped." and the copy keeps what it holds. The bytes go into a staging file beside the copy and take its place
  in one rename (`replaceWhole`): a reader sees the old copy or the new one, never part. Before, it truncated the copy
  in place, unlocked. **Keep Both** (`work.files.copyKeep`): his copy saved beside the file on its own computer
  under the keep-both name ("Roster (mine).xlsx", through `saveCopyReceipt` there, or `files.write {dir, name}` in the
  VM), its version the make's own receipt, never a look at the path after (a colleague's save just after is a change
  made there), and the tab re-pointed to that file (`TabStore.repoint`): its name, its key and `copyOf`. The press is kept on the
  record before it goes (`keep_press`: an op id, the hash of the bytes and the writes they held): pressed again after
  its answer was lost, the same op goes (`writeBack {copy, op}`, run through that host's `runOp` journal; the guest's
  own journal in the VM), and the file the first made is answered, never a second. A refusal clears the press; the
  record then holds the bytes that press sent, and anything written since is sent to the new file after it.
- **Each live copy has its own file.** Keep Both leaves the kept tab's copy where it lies (its editor's source stays),
  so a copy of the original opened again, or of a new file that took a moved file's name, is made in a folder no
  other live record holds (`copyFolderFor`: `copyFolderOf` with a count, `copyFolderTaken` in copyKept.ts). Before,
  it was read into the kept tab's copy, over his bytes, and closing either tab could take the other's folder. Records
  an older build left on one copy are each given their own at start (`ownCopyFolders`): the newest keeps it, each other
  gets a copy of those bytes in a folder of its own and its tab a new item; one whose bytes are not its file's is
  marked `changed`, so nothing is sent from it and Reload brings its file back.
- **A copy that saves nowhere** (copyStays.ts, `work_files_stays`). A Files tab's copy whose kind edits it but whose
  edits have no way back: a .doc, .rtf or .odt (and a .docx read with no version) opens as the document an import makes
  beside it; a workbook or deck whose computer named no version (a build behind) is edited in the copy. Before, its tab
  said its changes stay here, yet its close took the copy's folder, his edits with it. Now the record holds the copy's
  size and change time as made, and the document made of it with its time (`stayFollowed`, on the canvas's replace);
  `stayEdited` reads them (a document nobody recorded counts as edited). An item that goes, by any way, is judged once
  the document's last words are stored (`staysLeft`, `/internal/docs/stored`; a service that does not answer keeps it):
  with edits the copy is kept (`closed`), with none it goes. The office pillar's drop leaves a recorded folder
  (`copyKeptIn`), and Copy Teams files off keeps an edited one (`dropCopyRecords`). Opened again, a kept copy shows as
  he left it, the document itself, never read over (`reopenStay`); one with no edits is copied afresh. His Discard
  (`tabClose {discard}`, his press alone, `pressesFor`) drops it at once (`stayDiscarded`). The tab carries
  `stays: {edited}`; its line reads "Edits stay in this tab, not on MacBook" with Save As… for a document
  (`staysLine`, fileText.ts), and its close asks Keep or Discard when edited (`closeCopyTab`), reading the host's tabs
  afresh after the close's send, so a document's last words count. No version is made up: it never becomes a copy
  that saves back. A text file's copy with no version stays read only (`readCopy`, `COPY_LOCKED`) and has no record;
  a .csv's sheet is not of these.
- **The shared-place rule holds on a copy.** A recorded copy, and what lies beside it in its folder, is as shared as
  its file (`sharedOf`, over `isSavingCopy` in copyKept.ts): the sheet's agent only suggests on it, the deck's
  too (it already read every copy as shared), a key without approve cannot edit it, a preview of it is kept in
  memory only. Files' own routes never let a thread change it: the `files_*` tools name a place, and a copy is in
  none; the wire refuses a thread's `write`, `copyBack`, `copyReload`, `copyKeep`; a thread copies only into its own
  folder. His press on a held suggestion writes the copy as his edit, and the window's ask sends it. What a thread
  writes through the sheet's tool where his own words asked it (`because: 'asked'` with his quote) is the sheet's
  own rule for a shared file, and goes back as his save would.
- **Closing the tab.** What the tab's kind still holds is sent first: the close awaits the kind's own send
  (`flushItem`, src/renderer/src/work/canvas/flush.ts, 8 s at most), a deck's open box with his words in it, a text
  file's words waiting for their save, a document's last frames and its store on the host (work-docs.md "The socket"), a sheet's edits waiting out their gather time (`SheetSync.flushed`: sent,
  and the close goes on once the host answered; before it, a cell typed and the tab closed by × at once was sent after
  the item had gone, and lost). A cell still open in the grid's editor at the close is not committed. The file at a
  tab's side leaves by the same door before `tabClose {side}` (FilesView.tsx `closeSideOf`; before, it skipped the
  send), and before the tab itself closes, since its side goes with it. A send that failed, or was still on its way at 8 s, never closes the tab in silence: the house confirm asks
  (`askCloseUnsent`, canvas/closeDoor.ts, the shape of a live file's "Notes.docx is still saving"): "Changes to
  notes.txt are not saved." or "Deck.pptx is still saving", with Close Anyway; Cancel keeps the tab and what it holds.
  A text file's send counts as failed while his words are still in the window after it (refused, or the file changed
  under them; FileKind.tsx). A kind's refusal (`CloseRefused`) keeps the tab with its reason, as before, and asks
  nothing. The thread's pane closes by the same door (`closeThroughDoor`) and asks alike. The copy's ask below reads
  the tab as the host says it after the send (`tabsNow`), never as it was at the press: a send that turned `ok` into
  `away` asks. A copy whose changes have not reached its file then asks once
  (`closeCopyTab`, copyClose.ts): "Changes to Roster.xlsx have not reached MacBook." with Keep trying and Discard
  while its computer does not answer, Keep Both and Discard over a file that changed there, Discard alone where it
  was refused. Keep trying closes the tab and keeps the copy and its record (`closed`) until the changes land, then
  lets both go; Discard (`tabClose {discard: true}`) drops them at once, and only from his window or a key that may
  approve (`pressesFor`), as Reload: another key's Discard is refused and the tab stays. A closed tab's copy is looked at 3 s after
  the close, and never before an editor's work on it under way has ended (`workingOn` and `workDone` in save.ts: the
  deck's queue for its file), so his last edit, sent as the tab closed, lands in the copy and is sent; opened again
  before it goes, the tab shows the kept copy and nothing is read over it.
- **Quitting, or closing the window.** Quit (the window asked first and every other window, `persistLiveWorkspace`)
  and a window's close (`persistAndCloseWindow`) both pass through `persistQuitState` (lib/appLifecycle.ts), which
  sends every item's held edits at once (`flushAll`, lib/canvasFlushPort.ts: the registry is first-paint code, so
  Work stays out of the entry chunk; canvas/flush.ts re-exports it) beside the layout's snapshot, for 1.5 s at most
  (`QUIT_FLUSH_MS`: main gives each window but the first 2 s, `PERSIST_TIMEOUT_MS` in src/main/windows.ts; the first
  and a window's own close have no cap of main's). Past it the app quits and the window goes anyway; the items whose
  send failed or was late are named in the console (`[quit]`). A text file's words are kept on this computer as a
  draft ("Drafts survive a crash" below) and offered when the file opens again, and so are a sheet's cells (150 ms)
  the host has not answered, a deck's open box (2 s) and a document's updates the service has not applied. Each is
  dropped once its host has it. A send that reached the host is safe: a copy's changes are kept and sent from there
  ("Nothing he changed is dropped in silence"). A window that hides because a thread is busy keeps its tabs and sends
  nothing yet. Before, quit and window close sent the chat drafts alone, and every such edit was lost.
- **Drafts survive a crash** (decision 14 of plan cBclQIRDtvVS, audit A3). Each text edit the host has not
  acknowledged is journaled as he types into a store this computer's main process writes (src/main/drafts.ts
  `DraftStore`, types in src/shared/work/drafts.ts): one JSON file a draft under `<userData>/drafts`, a folder per
  workspace, holder (the host the window asked) and file (its canvas source, `draftFileOf`), a file per base (the
  version the edit was made on). Writes are fire-and-forget IPC (`drafts:put`, `drafts:drop`, `drafts:release`;
  `drafts:list` answered) that main takes only from the app's own windows (`isAppWindow`, src/main/windows.ts), never
  a guest page or a webview; no wire method reads it, so no thread, remote key or other host can, and it never sits
  in a folder OneDrive or Teams syncs. A browser (`/ui`) has no store (`drafts: undefined`, lib/nativeWeb.ts).
  `FileSession` (work/files/fileSession.ts) puts the newest text as he types, for a text of any size: at once after a
  quiet spell, then at most once every 250 ms (`JOURNAL_MS`), its last edit kept and written before a save or a close
  (the editor hands each edit over unread, `TextReader`, so a key never copies the text whole; a kill inside a span
  keeps the key before it), moves it to the new base when a save
  is answered with text still waiting, and drops it once the host has it, on Reload and on Keep Both. A draft a live
  window is editing is claimed by it and offered nowhere; main lets it go when its editor goes unsent (`release`), or
  the window reloads, crashes or closes; a fresh start claims nothing. On the next open the file is read, then its
  unclaimed drafts are asked: one the file already holds (its save landed, the answer did not) is dropped; the
  newest other is offered in the save line, foreground, with the editor read only until he answers: "Edits from
  2:14 PM were not saved" with Restore (the draft in the editor, sent by its base through `work.files.write` as any
  save, so the door's version, fence and hold checks are the live edit's) and Discard; over a base the file no longer
  is, "Edits from 2:14 PM were not saved. The file changed since" with Keep Both (written beside the file under its
  keep-both name, `copy: true`, never over the newer file; in a Files tab's copy of another computer's file the
  draft's own bytes go beside the file there through its holder's keep-both make, `deliver`, and the tab stays on the
  file) and Discard. A Keep Both nowhere would make gives way to Copy Text (his clipboard), the draft kept until he
  lets it go. The other kinds journal through one helper,
  `DraftJournal` (work/canvas/drafts.ts: the newest body under its base, the older base's dropped, all dropped once
  answered): a sheet, a deck's open box and a document (below; work-sheets.md "The canvas", work-slides.md
  `edit/session.ts`, work-docs.md "The socket"). Edits the host refused for good, a sheet's batch a conflict over a
  file that moved on dropped, are set aside apart (`setAside`: under their own base, released at once), so nothing
  kept after drops them and the next open offers them to copy.
- **A deck's draft** (`DraftBody` kind `deck`): the open box's model (its words, runs and the looks they carry), the
  slide and shape it is on (its base, `slide:shape:<session>`: each session its own slot, as for notes) and that
  shape's words as the box opened on them, kept while the box holds words the host has not written and dropped once
  written. As the deck opens: over a shape that still holds those words, Restore sends one `runs` edit with them as
  its check, as the box's commit does; over one that changed, "The slide changed since" with Copy Words and Discard,
  nothing sent. No box opens while the offer stands, nor while the first look for kept drafts is still out, so no new
  words are written before he has answered what was kept. A box on a table's cell keeps its `cell` too, and Restore
  sends to that cell.
- **A deck's notes** (`DraftBody` kind `notes`): a slide's speaker notes he typed and the notes they were typed over
  (`was`), kept from his first key under `notes:<slide>:<session>` by a second journal of the file
  (`DraftJournal.twin`), so a crash in the 2 s pause loses nothing, and dropped once the host has them (refused, they
  stay). Each session keeps its own slot, so his new words never go over a draft kept from before. As the deck opens
  every kept draft is offered in turn, the box's first, the next once he answers the one shown (`offerNext`): Restore
  sends one `notes` edit with `was` as its check; notes changed since read "The slide changed since", with Copy Words
  and Discard. Each offer names its place, "Words on slide 3 from 2:30 PM were not saved" or "Notes on slide 5 …"
  ("Edits …" once its slide is gone), and the line is drawn again for each (the draft's `key` in its key), so Copy
  Words copies the offer shown. Restore hands its send back to the line, which holds its presses until it answers;
  Discard waits for it too, and only that draft's own answer moves the offers on.
- **A document's draft** (`DraftBody` kind `document`): the sync updates its socket sent that the service has not
  answered applied (`asUpdate` frames, base64, in host.ts's relay socket), under a base of the open's own so an earlier
  draft is never written over while he edits; all of it dropped once every update is applied. As the document opens
  the newest unclaimed draft is offered (`useDocDrafts` in DocumentCanvas.tsx) with Restore and Discard: Restore sends
  its updates up the open socket as his edits go (the host's door judges them as any) and hands them to the editor's
  provider, so Yjs merges them with what the document holds now; what changed since is kept beside them, never
  written over. With no socket ready yet, Restore says so and the draft stays. Restore first judges the draft by
  what the service holds (`draftFits` in host.ts: the state vector of the service's own SyncStep1, grown by each
  update it sends down): a draft whose structs hang from text the document no longer has, or that takes out words it
  no longer has (it was made again since: a Word file imported again, a whole-text write, a History restore), which
  Yjs would hold unseen as pending structs or a pending delete set, is not sent; so a draft that only deleted is
  judged by its deletions too. Its record stays, and the line says "Edits from 2:30 PM were not saved. The document changed since"
  with Copy Edits (`draftWords`: the words it typed, on the clipboard) and Discard.
- **A sheet's draft** (`DraftBody` kind `sheet`): the mutations the host has not answered, the batch on its way and
  the queue after it, under the file's revision, and on a shared .csv its cache too (`3@<gen>`: a co-author's change
  makes a new cache that starts again at a revision the draft may share) (`SheetSync.note`, after each push into the
  queue, each send's end and each drop). As the book is read the newest unclaimed draft is offered in the same line
  with the grid read only: at the revision (and cache) it was made on, Restore sends it through `work.sheets.edit` by
  that revision and that cache's `gen`, as a live edit, and lays it on the grid as anyone's op is laid; at another
  revision or cache, a shared .csv's draft that named none, or a host that refuses the cache as Restore lands,
  "The file changed since" with Copy Edits (each
  cell as "Budget!A1", a tab, what he put; the draft stays) and Discard. Nothing is laid over a newer workbook. An open
  cell, and the formula bar's words where the pinned work-kit has `SheetHandle.commitEditing` (Pin A, work-kit branch
  `pin-a-formula-commit`, needs a signed release), are ended into the queue before a close, a quit or a reload.
- **An editor that goes keeps its words sendable.** A text file's body that unmounts (another tab chosen, or its tab
  closed from another window, handle.ts `tabClose`) with words the host has not taken keeps its session (`kept` in
  work/files/FileKind.tsx): its send stays registered for a close and quit (`canvasFlushPort`) and it sends again
  when the link opens, until the words land; drawn again, the body takes the session back with its words. A close
  whose send failed asks as before, but where the kind keeps a draft (`registerFlush(…, { keeps })`) it says "They
  are kept on this computer and offered when you open it again." in place of "They will be lost.
- **Nothing he changed is dropped in silence** (.temp-code/plans/landed/F-edits-lost.md). Only his Discard, his
  Reload after its confirm, and a delete of the file after its confirm drop changes that have not reached the file.
  - A text tab checks the version through its item's own read (`FileSession.check`). A failed read leaves the last
    state in place. A confirmed removal holds the save and offers Keep Both when edits wait. A file changed elsewhere
    with nothing waiting here is read again. A key he types while
    that read is out keeps his words on the version they were made on, and the line says the file changed, with
    Reload and Keep Both (`edits`, a count `load` compares across its read). Keys typed while Keep Both is out are
    not in the copy it made: the editor and the journal keep them, nothing is read over them, and the line still
    offers Reload and Keep Both (`keepMine` lets go only the text it sent). A failed send is said ("The box is not
    answering. Changes wait here", the frame naming the computer; "Not saved. …"; Retry) until a send is answered: his next key never turns the line back to
    Saved (`failure`, kept on the session as a sheet keeps `sendError`); a send out a while says Saving….
  - A copy's item that goes by any way (its tab's close, the pane's own Close, a stray the start's check drops) is
    kept with its record and sent (`copiesLeft`, from the module's `itemsRemoved`); the office pillar's drop of a
    closed item's folder leaves any folder a record names (`copyKeptIn`), so the order the pillars hear in never
    matters. The copy goes with its record only once nothing waits in it: the file holds the copy's latest write and
    the copy's bytes are the ones last sent (`letGoIfHeld`, then `letGo`). A write that lands while a send is on its
    way keeps the copy, and its own send runs next, even after the tab closed. The last look and the let-go hold the
    copy's lock, so an editor's save under way lands first and is seen. Only a copy that is not there (ENOENT) is let
    go unread: one that cannot be read (EIO, no access) keeps its record and folder and is looked at again.
  - Opened again, a copy whose bytes are not what its file holds is shown as it is, never read over (`copyWaits`).
  - At start an open copy holding bytes its file does not (the host stopped before it was sent) is sent once its
    computer answers (`settleCopies`, `retryWaiting`).
  - Turning Copy Teams files off drops every copy with nothing waiting; a copy whose changes have not reached their
    file stays with its record and is sent and let go as any other (`dropCopyRecords` answers the folders kept,
    `dropCopies` leaves them). Each copy is judged under its writer lock (`withFileLocks` on its own key, the lock
    every save of it takes) once its editor's work has ended (`workDone`), from its row as it is then: a write under
    way as the switch went off lands first and keeps it. Waiting includes a write counted and not yet held there
    (`held < writes`), and a copy that is there and cannot be read (any failure but ENOENT): a failed read is never
    clean. Edits still only in the window, not yet written to the copy, are not seen from here.
  - Home's Waiting on you lists a closed tab's copy whose changes its file refused, or that changed or went there
    (`unsentCopies`, files/waiting.ts; the row's `unsent`, "Not saved"), to a caller that presses for him alone
    (`pressesFor`). Its press opens the file as any row does, which opens the kept copy again (`copyWaits`) with its
    own line and presses: Retry over a refusal, Reload and Keep Both over a change, Keep Both over one gone; each is
    the copy tab's own (`work.files.copyBack` and the rest), bound to his press and the tab's file.
- **The header never reads as saved before the file holds it.** While his window's own ask is unanswered the line
  says "Saving to MacBook…"; an ask the host refused says "Not saved to MacBook." and the reason, with Retry
  (`copyLine`'s `CopyAsk`). What the host says of the file (not answering, changed there, refused) wins over it.

## Save As…

`files/saveAs.ts`, the owner's asks of 2026-11-24 ("I still want a clear button to say save this doc as X file at this
location including teams", then "the doc and the export of that doc wherever it is are linked and saves to the doc
update the exported version properly"). Any document he has open (a `.tcdoc`, the document kept for a library Word
file, a LifeOS document, a Google Doc) is saved as Word, PDF, OpenDocument, Rich Text or Markdown into a folder he
picks, and stays linked to that file: each later edit is written to it.

- **Where he finds it.** A ghost "Save As…" in the document's own bar (`Bar` in work/docs/DocumentCanvas.tsx, drawn
  by `DocSaveControls`, work/files/DocLinks.tsx): beside a thread, and in a Files tab under the tab's 48px header,
  which draws none of its own (never twice). Also File → Save As… (⇧⌘S; the menu row keeps the old id `save_word`,
  answered through `useWorkCommands`), the document's More beside a thread, and the ⋯ of a Files tab. Each asks
  `openSaveAs(itemId)` (work/files/saveAsPort.ts); the document's body draws the sheet for the item asked. Save as Word
  to… is gone: one way to do one thing, and Move to…'s dialog has no `word` verb. `SaveAs.preview.tsx` draws the
  live sheet (`SaveAsFolder`: a .doc's folder, its drops line, the first page's bone, the footer's line;
  `SaveAsPlaces`: the places, a team over its channels).
- **The sheet** (`SaveAsDialog`, work/files/SaveAs.tsx; its look is docs/DESIGN.md "Save As…"): Name (the stem; the
  extension is the format's), Format (a menu of `SAVE_AS_FORMATS`, src/shared/work/saveAs.ts, Word first, the one he
  saved in last chosen), one muted line of what the format drops, counted from the editor as Preview counts it
  (`docDrops`, told by the open document through `tellDrops`), and Where: the Move to… dialog's folder walk (`Places`
  and `Folders` of MoveDialog.tsx) with the three folders he saved to last first under Recent (kept in the window's
  localStorage per workspace), opening in the folder of the document's own file where a Files tab knows it (the tab
  tells `tellOrigin`, saveAsPort.ts: a library Word file's folder, a copy's original's folder), else in the last one,
  and New Folder at the trail's end where Files' New offers folders and the window links to that computer.
  The sheet names the computer for folders reached through another host. A new folder is named in place, then
  walked into. The format starts as that file's own where
  the host writes it (`formatForFile`, src/shared/work/saveAs.ts); a `.doc` starts as Word with "A .doc is saved as
  .docx" first on the drops line. At the right the document's first page as the host draws its Word file (`work.files.preview` on the
  document, LibreOffice), small; none for Markdown and none under 620px. The footer: Just a copy (unticked: linked),
  what Save does ("Saves Plan.docx in General, kept up to date", or "Saves a copy of …") on up to two lines within
  the buttons' height, Cancel and Save. Return in Name saves only as Save would: never with no name.
  A LifeOS or Google document is exported once, never linked (`savesLinked`, src/shared/work/saveAs.ts, which the host's
  `linkableDoc` uses too): its sheet has no Just a copy, its line says "Saves a copy of …", and it sends `link: false`.
- **The formats are the host's own.** Word, OpenDocument, Rich Text and Markdown are the exporter's (`EXPORT_FORMATS`
  in formats/exporter.ts; saveAs.test.ts holds the list equal); PDF is the document's Word file drawn by the host's
  converter (`fileDocumentPdf`, the picture Preview shows for Word), so a linked PDF can be made again with no window
  open. Export…'s PDF is still TempCode's own print of the pages; Save As…'s is LibreOffice's. The Web page is the
  window's own and is not offered.
- **The host** (`work.files.saveAs {workspaceId, source, at, name?, format, link?, place?, computer?, exists?, op}`,
  asked of the workspace's own host). The same rules as before for whose document it is ("That document is not open in
  this workspace.") and for the door: a folder of this host as New there (`admitChange` as `make`, so a key needs
  `approve` where others can open it), a folder of another host of his as his own edit there (`admitOwner`), a thread
  refused at the wire (`CHANGES`) and here, a read key by its capability. The workspace's folder (`{at: 'place', id:
  'folder'}`) is its path on this host. The file is then made from the live text:
  - a file of that name already there is never written over unasked: the answer is `{exists: {name}}` and nothing is
    written; the window asks "Replace Plan.docx in General?" with Replace and Keep Both (Keep Both holds the focus).
    Keep Both (`exists: 'keep'`) makes it under a free name read case-blind ("Plan 2.docx"); Replace (`exists:
    'replace'`) names the version the question answered (`exists.version`) and writes over that version alone, by it.
    A newer file there (a colleague saved while he read the question), or a Replace that names none, answers `exists`
    again with the newer version, and the window asks "Plan.docx changed in General just now. Replace it?".
    Whether it is there: this host's disk by its version, the VM's folder listed case-blind as Windows reads it, another
    computer by `files.stat` there;
  - made as before: `makeBytes` here and in this host's VM (`vmMake`), that host's `writeBack` with `into` on another
    computer, under the operation id (`runOp`: the same press again makes nothing, and links nothing, twice). The
    file made is its own receipt: a look at it just after that misses (a sync folder's fresh file, J23 B1's "… is not
    there any more.") answers the file from its path and name (`madeEntry`, verbs.ts), never "The file was not made.".
    Another computer makes it under the same id (`writeBack`'s optional `op`, journaled there as `writeBack.into`), so
    a press whose answer was lost on the way back (`unreachable`: kept as `OpLost`, no failed row) is sent again by
    the window under that id and answered with the file that host made, never a silent "Plan 2.docx"; a press the
    journal knows skips the question whether the name is taken. The window keeps one press's id while its words
    stay the same and its answer never came (Save again after a dropped link or a host that did not answer:
    SaveAs.tsx `answerUncertain`), and mints a new one once it saved, a host refused it (the journal keeps that
    refusal under the old id, so his Save after he clears its cause is a new press), or he changed anything.
  The answer is `SavedAs`: `{saved: {name, ref, linked}}`. `work.files.saveAsWord` stays on the wire for an older
  window, as Save As… with Word, Keep Both and no link.
- **The link** (`work_files_links`, tables.ts): one row a file, by the document's `.tcdoc` path: the format, where the
  file lies (host, path, VM or not), the name and the folder's name the header says, the version it was last written
  at, its bytes' sha, the document's live revision written to it (`saved_rev`) and how it stands (`ok`, `waiting`,
  `changed`, `gone`, `refused`). Only a `.tcdoc` of this host links (its live revision is the Work service's); a LifeOS
  or Google document saves as a copy. A document may have several links, but one a file: Save As to a file the
  document is already linked to takes that link (by host and path, case-blind in the VM), never a second writer.
  The version a new link starts from is the make's own receipt (write.ts `makeFileReceipt`; in the VM the helper's
  look at the file it made with these bytes' hash; another computer's `writeBack` with `into` answers its own), never
  a look at the path after: a colleague's save just after the make is a change made there, not a version to write
  over. With no receipt the link starts from none, and its first write waits for his press.
- **One at a time a link** (audit A5; saveAs.ts `onRow`). A link's presses and its writes take turns: Keep Both,
  Replace, Retry and Unlink wait for a write of it under way, and a write that waited reads the row as it is then, so
  an older write never lands its receipt on a row Keep Both moved to another file, and Unlink answers only once a send
  that may have landed has; nothing is written after it. Keep Both reads the document's revision before its export,
  so words typed while it runs are written next, never marked saved.
- **Each later edit reaches the file.** The Work service posts the document's revision to main, which compares it
  with the one last written. Once the revision has held still for 3 s (`wordTiming.pause`), the
  host exports the format again and writes it over the file by the version last written: this host's disk and VM
  through the door as `edit` (`writeBytes`, handle.ts, the editor save's own path), another computer through its
  `writeBack` (`deliver`, copies.ts). The receipt records the revision captured before the export. An edit during the export stays dirty and
  gets its own save. The same notice handles edits from a phone with no desktop tab open. A PDF is written whole.
- **An agent only suggests on a linked document** (docs/target.ts `othersOpen`, `linkedOut`): the link writes each
  edit to a file others can open with no press of his, so an agent's own write waits as a suggestion and the link
  carries none of it before his accept, as for a Word file's kept document. A renamed linked `.tcdoc` keeps its links
  (files/moved.ts `moveCopies`).
- **The hold's race** (audit C1; docs/target.ts `reserveLink`, `privateWrite`, `settlePrivateWrites`). A link, and
  Just a copy into a folder others open (`sharedOf`: a library, the cloud folder, another computer), counts its
  document shared from his press until the file is made, before anything is exported: an agent's write or format
  whose verdict is read after the press only suggests, so the copy never carries words he did not see. A copy into
  his own folder reserves nothing. One whose verdict was read while the document was still
  private registered in that same turn (docs/tools.ts `resolve`), and every Save As of a `.tcdoc` here, linked or a
  copy, waits for it (20 s at most; one that does not answer counts as landed). If it wrote straight in, the press
  stops with "An agent changed this document just now. Look it over, then save again." and nothing is made or linked;
  his next press saves what he then sees. His own typing is never waited for.
- **A change made there stops it.** A version that moved there (a colleague's save in Teams) answers a conflict: the
  link is `changed` and nothing more is written until his press. A file gone there is `gone`, never made again on its
  own. A place that does not answer (`unreachable`: the computer asleep, the VPN down) keeps the document as it is,
  is `waiting`, and is tried again every 30 s (`linkTiming.retry`); any other refusal is `refused` with its sentence.
- **His presses** (`work.files.linkAct {workspaceId, id, act}`): `unlink` stops it and leaves the file as it is;
  `retry` writes now; `replace` writes over the change the link showed him (`DocLink.version`, the version a conflict
  found there, `seen_version`) and no later one: a newer change, or a Replace naming none, leaves the link `changed`
  at the newer version for him to see; `keep` makes
  the document again beside it under a free name and links that file instead. A thread is refused; a key needs his
  own edit there (`admitOwner`: `approve`). `work.files.links {workspaceId, source}` answers the links as `DocLink`s,
  oldest first, read again by the window on every `work.files` push with `tabs` (`tabs.touch` on each change).
- **The header** (`DocSaveControls`): the first link as one quiet menu button, the format's glyph and where it stands
  ("Saved to General 9:12 PM", "Saving to General…", "Not saved to General yet", "Changed in General", "Moved or
  deleted in General", "Not saved to General"), with "+1" for the others; it takes the foreground only
  when a link needs him. It holds the calm rule (canvas/calm.ts) as the document's own line beside it does: "Saving
  to General…" only once a write has been out 600 ms (`SEND_SHOWN_MS`, with a push then) or his words waited past
  Word's 3 s pause with nothing written; inside that, the last Saved line stays (saveAs.ts `viewOf`). A link in a
  Teams or OneDrive library says Saved to it only once OneDrive has the bytes (`DocLink.upload`, read from the upload
  record `makeIn`, `putOver` and `deliver` keep, uploads.ts): "Saved, uploading to General…", "Not uploaded to
  General yet" (a minute on; it takes the foreground), "Saved. OneDrive uploads it to General" (the VM's older
  helper cannot say), then "Saved to General 9:12 PM". Its uploading stage is said once it has lasted 600 ms, as a
  copy's line holds it; until then the button keeps what it said last (DocLinks.tsx, `useStage`, `useLast`). Its menu holds, for each link: Keep Both and Replace for a Word file changed there, Save Again
  for another format changed or gone (`replace`, `keep`), Retry for one waiting or refused, then Open, Show in Files
  and Unlink. A copy made once (Just a copy) is said in one toast with Show; a linked one by the header alone.
- **The fence.** `saveAs` is in `GUEST_METHODS` and `ELSEWHERE_METHODS`, as `saveAsWord` was.

Not yet: a folder of Google Drive or a LifeOS project (refused in a sentence: their adapters make no bytes in a folder
that a link could write again by version), a VM library on another host, and Save As… for sheets and decks (the sheet and its contract are the document's; each kind would hand its
own formats and exporter).

## A Word file from another computer

`files/word.ts`, the owner's ruling of 2026-11-23: his edits to a Word file are never thrown away, and nothing writes
over a colleague's Word file but his own press.

- **Opened**, a .docx of a library on another host of his, or in this host's Windows VM, is a copy as any other
  (`openCopy`), recorded with the version it was read at (`work_files_word`, `recordWord`). The document kind makes a
  `.tcdoc` of it; Files names the workspace's hidden Word store as where that goes (`registerImportPlace` in hooks.ts,
  which the importer asks first: `wordImportPlace`), and the record names the document once the item takes its place
  (`wordFollowed`, on `onReplaced`). The tab keeps the Word file's key.
- **The hidden Word store** (wordStore.ts, the plan's decision 3). The document and the Word file as it was before
  TempCode's first write over it live under this host's data, `<userData>/work-files/word/<workspace id's sha1>/`
  (0700), never in his folder and never in a folder that syncs: his folder gains no file when he opens and types in a
  Word file of Teams (journey J73). Each counts shared to the hold by its record (docs/target.ts `keptForWord`) and,
  record or none, by where it lies (`madeFromShared`). A remote key reaches each kept document by its path, file by
  file, as it reached it in his folder (server/index.ts `remoteRoots`, `wordStoreDocs`); nothing else in the store,
  and the Mac bridge's roots leave the store out.
- **What an older build left in his folder** moves at each start (`settleWordStore`, after every pillar's start so
  their move hooks run): the document and the "before" copy are copied into the store with their change times, and
  `fileMoved` points the record, the canvas items, the comments and mode, the tabs and every pillar's rows at the
  copy; an agent's private branches go with it (`privateBranchDir`); a star or recent of the old `.tcdoc` goes. A
  document whose edits still wait in the service's journal waits for a later start. The old files stay
  (`work_files_word_moved`) until a later start reads the records back naming the copies; then each goes only while its
  bytes are still the ones copied. One changed since, or one whose record is gone, is his and stays.
- **Opened again**, the Word file shows the same document (`keptDoc`): nothing is read over it from the file.
- **Its tab keeps the file's name.** The import names the document by its stem ("Plan", formats/importer.ts); the
  tab of a copy keeps "Plan.docx" and the Word glyph once the document takes the copy's place (`followedName`,
  files/tabs.ts `follow`), as a reopen and Live name it. A file of his own made a document, or a deck's copy to
  edit, takes the new item's title.
- **His edits stay in the document.** The tab's `word` (`WordBack`) says how the Word file stands, and the header
  says it plainly: "The Word file in Teams has not changed" ("OneDrive" for his own) before an edit, "Changes wait here"
  for edits before the first save, "Changes since 9:12 PM are not in
  the Word file", "Saved to MacBook as Word 9:12 PM": a save names the computer that holds the file, as a copy's
  line does, and reads as in Teams only once OneDrive there says it has it (`wordLine`, then `cloudLine`). Before,
  it said "Saved to Teams" while only that computer had the file (W-18).
- **Save to Teams** (`work.files.wordSave`, the header's one press while the Word file lacks his edits; "Save to
  OneDrive" for his own; decision 4): nothing asks while he types. His first press on a file with no choice kept
  asks once, "Save Plan.docx to Teams as you work?", with Save automatically and Ask me each time
  (`work.files.wordAuto`), and either answer saves it now; after Ask me each time each press asks "Replace Plan.docx
  in Teams?" with Replace and Keep Both. Each question names only what this file loses (`lossesLine`, renderer
  files/wordSave.ts): what the import that made the document did not keep (its warnings, kept in the window by the
  document's file, formats/importOnce.ts `importLosses`) and Preview's count for Word (`dropsOf`), none when it has
  none, and the list of what this editor never keeps (`WORD_LOSSES`) where this window did not import it. Settings →
  Files, On this Mac, "Word files save to Teams" holds the default for a file with no choice (work/files/wordDefault.ts: Ask the
  first time, the default; As I work; When I press Save), which a tab sets on the file's record when it is not to
  ask. Save As… on such a document never offers the file's own path: its name starts as "Plan copy" (SaveAs.tsx
  `offeredStem`). The file as it is
  there now is read first (`freshBytes`): unchanged since it was read, by its version or, when only the version moved
  (a sync's touch, a copy an older build left with no version on record), by its bytes' sha256 against the bytes it
  was read with (`sha`, or the copy beside the document: `knownSha`), or by what it says against the file as this host
  last read or wrote it (`saysBase`, "A Word file that changed there" below), it is written over by that version. Changed
  there, the header's line says when and holds what he can do ("A Word file that changed there"): no second question
  opens, on his press as on an autosave. Replace on his press writes over it (`replace`). Before the first write over a file its bytes
  are kept once as "Plan (before TempCode saved it).docx" in the hidden Word store (`keepOriginal`, the record's
  `original`), unless the holder proves the file is still TempCode's own bytes: the sha256 its version word carries
  (`size:mtime:sha256`, the door's and the VM helper's alike) for the very version it names is the export TempCode's
  last save wrote, one whose answer was lost (`tried_sha`), or the blank New made there (`ourBytes`). A holder that names no digest, or a file anyone (SharePoint's
  rewrite included) changed since, gets its backup. A file gone there offers Keep Both alone. His own edit: his window, or a key that may approve; a
  thread and a read key are refused, as for a copy.
- **Saving by itself** (the owner's order of 2026-11-23). The record keeps his choice for the file (`auto`: not asked,
  save by itself, ask each time). The host saves each Word file he chose, or one born here (its bytes still exactly
  our blank, `bornHere`: New → Document), once its document's live revision has held still for 3 s (`wordTiming.pause`). The revision is the Work service's own
  (`/internal/docs/rev`, a hash of the document's Yjs snapshot: its state vector and delete set, so a deletion alone moves it), never the `.tcdoc` file's time: the file is written
  only now and then while the words he types live in the service, and the export reads the live text, so a save
  writes what is on screen. The header's `since` is the same rule (`editsSince`: the live revision against the one
  last written, `saved_rev`, or the one it was made at, `base_rev`), so Saved is said only of the revision on
  screen. The save is the same as his press, by version, never over a change made
  there. A save asks the file for its version first, with one byte of it (`freshVersion`, copies.ts), and pulls it
  whole only when it must: its version moved (its bytes tell SharePoint's touch from an edit), its host is a build
  behind, or its original is still owed its copy in the store (the first save over a file not proven TempCode's own). Save As asks a far target the
  same way, never pulling it. Such a change stops autosave for that file (`stopped`, said on the tab's `word`) until he
  answers it from the line. The Work service posts the file's live revision to main. Main queues one save per document and keeps
  a newer edit pending through any export already under way. One sweep every 30 s checks for missed notices
  and retries linked files whose place was away. It also drops Word records for documents gone from both disk
  and Files' Trash. An autosave the holder refuses (not a computer or drive that did not answer) is said on the
  tab's `word.refused` until a save lands, "MacBook refused the save." and its reason, never Saving; one that met an
  away computer or drive is tried on each look and said on the tab's `word.away` (since when) until a save lands:
  "MacBook is not answering. Changes wait here", as a copy says it, never Saving for hours. The header says "Saving to MacBook…" while his newest words are not in the file, then what OneDrive did with them
  ("Saved, uploading to Teams…", "In Teams 9:12 PM": "Saved is not uploaded" below), and "This file changed in Teams 9:12 PM" with See Changes, Use Theirs, Replace and Keep Both when stopped. The
  choice is asked on his first Save to Teams, never as he types (above); the file's menu changes it after.
  Only his document's live text is written: a thread's change to it waits as a suggestion, and a thread or a read
  key can neither save nor set the choice.
- **New → Document in a library** makes Files' own blank Word file (resources/work-files/blank/blank.docx) in every
  library place that carries `make` (a Mac's, the VM's, a PC's): named in place, it opens as the Word-backed document
  and saves by itself with no notice, since it holds only what the editor makes (`offersIn`). In the workspace's own
  folder New → Document still makes a `.tcdoc`; in a library New → Docket Document makes one there ("New" above).
- **A document he only looked at** goes with its tab: only one never saved, with its file's time unchanged, that the
  host saw at the live revision it was made at, and whose live revision is still that one when asked at the close, is
  deleted with its record (`wordsLeft`). The close first asks the service to store what any window sent it
  (`/internal/docs/stored`), so the final edit counts. If the service cannot confirm the revision, the host keeps the document. Anything else is kept, in the Word store, for the Word file's next
  open: one he typed into (his words live in the Work service before the `.tcdoc` file is written), one the host
  never looked at, and one any other open item shows (a thread's pane too). The close of a remote key, a pane's
  removal and a thread's own close are judged the same way.
- **Save as Word's revision and Replace.** The document's live revision is read before the export, so an edit made
  while the export runs is never marked saved. Replace is bound to the version he saw: each conflict answers the
  file's opaque version there (`WordSaved` `conflict.version`), the dialog's Replace sends it back (`version`), and the
  host writes over that version alone, by it, in its final conditional write (`deliver`). A change made there after he
  read it, even in the same millisecond, is said again, never written over; a Replace that names none (a window a
  release behind, which sends only `seen`) is asked again. A stopped autosave keeps the version it met
  (`stopped_version`, the tab's `word.stoppedVersion`), which the header's Replace names; a newer change moves the line
  to it.

## A Word file that changed there

The owner's report of 2026-12-17: a save stopped on "This file changed in Teams" and he could neither see the change
nor take it in. The line now holds every way on (`wordActions`, FileTabView.tsx; `wordTheirs`, files/word.ts).

- **The line and its presses.** "This file changed in Teams 9:12 PM", then See Changes, Use Theirs, Replace, Keep
  Both. A header 840px wide or more draws all four, one from 480px draws two, a narrower one draws one, and the rest
  are rows of the ⋯ menu (`drawnAt`, `tuckedRows`, SaveLine.tsx). Use Theirs, Replace and Keep Both each say on hover
  what the press does to his words and to theirs (`changedHints`, wordSave.ts). A save that meets a change, his press
  or the way to Live included, opens no dialog of its own: the line says it. A file gone there still offers Keep Both
  alone.
- **The file as he opened it.** The host keeps the Word file's bytes beside the document, `<doc>.base.docx` in the
  hidden Word store, whenever it reads or writes the file: at the import (`wordFollowed`), after each save and after
  Use Theirs (`keepBase`). It is the base both compares read against. A document made before this has none until
  its next save.
- **See Changes** (`work.files.wordTheirs {act: 'see'}`; WordChanges.tsx) reads the file as it is there, imports it,
  and draws Work's compare (`CompareDoc`) of his document against his document with their changes made in it. With a
  base, only what they changed since it shows, so his own edits never read as their deletions; with none, their file
  is shown whole and the dialog says "Your own edits since you opened it show as changes too". It writes nothing.
- **How theirs is worked out** (files/theirs.ts, on the Work service by `/internal/word/theirs`, theirsRoutes.ts).
  Two reads of one file share no block id, so blocks pair by what they say (`saidBy`, `matched`). Each run of base
  blocks they changed replaces his where he still has that run as it was; where he changed it too, theirs goes after
  his and nothing of his goes (`withTheirs`). The blocks they left alone keep his ids (`underMine`).
- **Review Each Change** (`act: 'suggest'`, the dialog's one press). A version of his document is cut, then their
  changes become a pending branch of suggestions over it, which History's Review Changes opens beside the file. He
  accepts or rejects each. The record keeps the version he is reviewing and the branch (`reviewed_version`,
  `review_branch`; the tab's `word.reviewing`), and the line reads "Reviewing the changes from Teams" with Save to
  Teams and Review Changes. Save to Teams (`wordSave {reviewed: true}`) is refused while a suggestion waits
  ("Accept or reject each change first.") and then writes over the version he reviewed, by that version, with no
  second question.
- **Use Theirs** (`act: 'use'`) asks once, cuts a version of his document named "Before using the Word file's
  version" (the ruling of 2026-11-23: his edits are never thrown away), then makes the document say what the file
  says. The record stands as a file just read at that version and autosave goes on.
- **A newer change is said again.** Use Theirs and Review Each Change name the version he saw; one that moved
  answers `moved`, takes nothing in, and the line and the dialog show the newer time. A save after review that meets
  a newer change stops again, ends the review, and the next take-in rejects the old branch whole first (`drop`).
- **The hold.** Every act is the owner's press (`admitOwner`): a thread and a read key are refused, as for a save.
  `see` writes nothing anywhere; `use` and `suggest` write only his document; only Save to Teams and Replace write
  the Word file.
- **Live.** Where the file's place supports the live editor, the header's own switch to Office stays beside the
  line (work-office-live.md); it is not a fifth press.
- **A file written again there is not a change** (`saysSame`, `saysBase`). His stop of 2026-12-17: an autosave
  uploaded 8,315 bytes, SharePoint wrote the upload again as 16,736 bytes within the second, and the next autosave
  read its own file as a colleague's change. Where the version and the bytes moved and the document part's hash
  (`sameBody`) moved too, the file is imported and set against the import of the base. The same blocks, the same
  sidecar, and under `word/` the same pictures and other parts that are not XML, the same text in every XML part and
  the same count of tracked changes (`looseParts`, body.ts: a header, a comment, a footnote, a pending insertion)
  mean no one edited it, and the save goes on. Parts that say nothing (web settings, a list of people, a thumbnail) may
  come and go. Only against a base whose sha256 is the one on record. Its limit: a change to a style or a setting
  alone reads as the same. His file's rewritten bytes were gone before they could be read, so the rule is proved on
  a rewrite made in a test, not on SharePoint's own.
- **Not read from their file:** a tracked change left pending reads as not made; their page set-up and styles are
  not brought in, only their blocks.

Not yet: the same for a sheet or a deck of a library, and a merge inside one paragraph both changed (theirs lands
after his, whole).

## A Docket file that changed there

A library's `.tcdoc` or `.tcsheet` is one file two people may have open: a co-author, or his own other computer, saves
it and OneDrive brings the file in while it is open here. A save never writes over that. It reads the file as it lies
first, as a Word file's save does (`saveRow`), and judges it against what this host last wrote and all it read there.

- **A `.tcdoc`** (`boundToFile`, docs/fileBound.ts) compares the file's Yjs state (`state.yjs`), never its bytes: the
  same document with more edits (it holds all this host last wrote) is merged into the live one, and the store that
  follows writes both people's words. So is one that lacks some of our saves but holds all this host read there and
  adds to it (`judge`): two saves at once, where OneDrive kept the other computer's file and put ours beside it as a
  conflict copy, "Run of show-MacBook.tcdoc", whose words are still live here; or a sync running behind several of our
  saves. The window says it once: "Merged changes made to this file elsewhere" (`MERGED_WORDS`, work/docs/host.ts;
  `merged` on `/internal/docs/stored`). Anything else stops the store and writes nothing: an older version put back, a
  document made again under the same id. The line reads "Not saved. This file changed elsewhere." with Retry and
  **Replace** ("Your version goes over theirs"): his press (`work.docs.overrule`, operate) lets one store go over the
  file as it is, and only while it is the same document. What it goes over is lost (their restore, and any edits they
  made on it); only a file that grew from ours since the stop is still merged instead. A stop is kept on disk
  (`doc-stops` in the service's folder), so closing the tab or a restart, which replays work-kit's journal, stops the
  same way until his press (a file gone or another at its path drops it). A file it cannot read for now (partway
  through a sync) is tried again in 5 s. Another document's id at the path, or no file, stays refused with no Replace
  ("New, rename, move and copy" above).
- **A `.tcsheet`** (`TcsheetBackend.caughtUp`, sheets/host/backends.ts) takes a file with the same id and the same ops
  up to ours and more after (`grewFrom`, by `markOf`): the host replays the new ops, and an append at the old revision
  is stale, so the window catches up and sends again. A file whose ops parted from ours, or another workbook, stops the
  append ("changed on disk since this sheet was opened: open it again"), and nothing is written over it.
- **When it is taken in.** At the next store, not when the file lands: nothing watches the folder. A document he does
  not touch again keeps the change on disk and shows it when it next opens, or with his next edit.
- **Conflict copies.** OneDrive's copy ("name-Computer.tcdoc") is left as it is, listed as any file: Files has no
  notion of a conflict copy, and the merge already holds its words.
- **Left for later.** A `.tcdoc`'s stop offers Retry and Replace, not yet Word's See Changes, Use Theirs and Keep Both;
  a `.tcsheet`'s stop offers no press: the sheet opens again on theirs; a crash with edits in the journal and no stop yet is
  judged on restart against the file as it is then, not as it was; a file that stays unreadable is tried again every
  5 s with no stop.
- Proof: docs/fileBound.test.ts (merge, a raced save, a sync behind two saves, a deletion, an older version,
  another document, Replace on a file that grew, a stop through a reopen and a restart, a file mid-sync, `judge`),
  docs/private.test.ts "a document whose file changed elsewhere" (the service end to end, `merged` and `over`),
  files/libraryOwn.test.ts (two of his computers on one document and on one sheet), sheets/host/backends.test.ts
  (proposals kept with a sheet taken in), work/docs/docs.test.ts (Replace
  and the merged line).

## Saved is not uploaded

A save of ours into a folder OneDrive syncs (every place in the Windows VM, a Teams or OneDrive library on a Mac)
puts the bytes on that computer; the file others open in Teams or on the web changes only once OneDrive uploads
them, seconds later or, with OneDrive paused, signed out or its computer asleep, not at all. On 1.0.370 the header
said "Saved to Teams" at the first and the owner read it as a lie. One piece now tells the true stage for decks,
workbooks, text and Word alike (files/uploads.ts):

- **Where it is followed.** Every write through `deliver` (copies.ts: a copy's send, a Word file's save, Keep Both's
  file beside) and every Save As… write into the VM's library or another computer's folder (saveAs.ts `makeIn` and
  `putOver`: the file it makes, his Replace, a link's later writes) records the file on the workspace's host
  (`uploadWrote`), looked at every 2 s until OneDrive has it
  (`lookAll`), for at most 30 minutes. Each other host is asked once a sweep for all its owed files
  (`work.files.uploaded {refs}`, each file through that host's door alone), every host at once, each under its own
  deadline (`uploadTiming.ask`, 10 s), so one that does not answer holds up no other; a host a build behind is asked
  file by file. A save of this host's own library on its own disk has no record, so its line is the kind's own Saved.
- **In Teams only for our bytes** (plan-cBclQIRDtvVS decision 18). A send that leaves for the file drops what OneDrive
  did with the last bytes at once (`uploadPending`, from `deliver` and Save As's VM write): the tab tells no cloud while
  it is out, nor after a refusal or a conflict, until its own write is followed. An answer settles only the record it
  was asked of: one about an earlier write or from before a send now under way is dropped (a newer write is a new
  record). The window holds the same rule (fileText.ts `cloudOfBack`): a send's answer newer than the tab's back is
  said as the computer's receipt alone, never with the tab's older cloud. A Mac's File Provider keys are of the path
  (and lag a write by about 0.6 s, hence the 2 s wait), so each ask of another host carries the version our write
  left there (`work.files.uploaded {ours}`, the write's receipt kept on the record): the holder reads the file's
  version before and after the flag and answers `matched` only where both are ours, and the box counts the flag only
  with that proof, so a colleague's version synced down over ours is never told as In Teams; an answer with no proof
  (the file changed, a host a build behind) keeps the computer's own line. The VM helper's `synced` is a second
  `FindFirstFileW` beside the one its size and change time come from, with no hash, so a VM library's In Teams
  still comes from the path as it lies. The
  helper change that would bind it, waiting for a VM YES: `files.stat` reads the placeholder state from the same
  find data as its size and change time (thread compatibility mode set before that one `FindFirstFileW`) and answers
  them together; the box then says In Teams only when `synced` comes with the size and change time of the version its
  own write got, and keeps uploading otherwise (SharePoint's rewrite, body.ts, changes both and needs its own rule).
  Out of this slice too: the VM's write receipt is still `VersionOf` read after ReplaceFile, not the staged bytes
  (save-truth-audit.md A2's rare pair), and a linked file's line says "Saved to <folder>" (shared/work/saveAs.ts
  `linkWords`) where only its computer holds the bytes.
- **Seeded.** A tab whose save went before the host started is looked at again when its
  tabs are read (`seedUpload`). The tab carries what is known as `cloud` (`CloudBack`): `uploading`, `uploaded`,
  `late` with `why`, or `unknown`.
- **The Windows VM.** The helper's `files.stat` answers `synced`: the cloud filter's own reading of the file's
  listing entry (`CfGetPlaceholderStateFromFindData`, placeholder and in-sync bits, 0x9), so no file is opened and
  nothing downloads (TcOffice.cs `Guest.Synced`; `vmSynced`). The helper has no manifest, so Windows shows it OneDrive's
  placeholders disguised as plain files; it reads with them shown to its thread for that one look
  (`RtlSetThreadPlaceholderCompatibilityMode`) and puts the thread back. 1.0.372's helper read them disguised and said
  `sync: pending` of every file, so after a minute every save read "Not uploaded to Teams yet": the box believes only
  `synced`, and any older helper's answer is `unknown` ("Saved to the Windows VM. OneDrive uploads it"). OneDrive
  clears the in-sync bit when the file changes and sets it once its upload is done: the green tick Explorer shows. A
  file OneDrive has not taken in at all is no placeholder and reads not synced too. A sleeping VM is never woken to be
  asked; while a write of ours is still owed, the keeper does not put the VM to sleep (`KeeperDeps.owed`,
  `uploadsOwed`).
- **A Mac.** `work.files.uploaded {ref}`, asked of the file's own host by the workspace's host 2 s after its write
  (a Mac says the old version is uploaded for about 0.6 s after a write), whichever timer runs the sweep: a second
  save made while the first is still followed is left out of every sweep until its own 2 s are up (`lookAll`). The
  File Provider item's
  `NSURLUbiquitousItemIsUploadedKey` and `IsUploadingKey`, read by JXA through osascript with no prompt
  (`MAC_UPLOAD_STATE`, about 60 ms a read). A file in no library there answers `outside` and nothing is told; a
  computer that cannot read them (a PC, an older build) answers null, and its tab keeps the computer's own line
  ("Saved to <computer> 9:12 PM"), asked no more.
- **Late.** Not uploaded a minute after the write: in the VM, asleep, OneDrive not running, or signed out (the
  guest's stored status), else maybe paused, each with what he can do.
- **The line** (renderer files/fileText.ts `cloudLine`): applied to any saved line of a copy that saves back or a
  Word file's document, words in docs/DESIGN.md "The Files place".

- **SharePoint's own rewrite.** An Office file OneDrive uploads into a Teams library comes back about half a second
  later written again by SharePoint: its columns as `customXml/*`, `docProps/custom.xml` and `core.xml`, a `[trash]/`
  of its own, and the relationships and `[Content_Types].xml` naming them; its document part byte for byte the same
  (a .docx of 12,524 bytes came back as 21,001). By version or by its bytes' hash that read as a change made there:
  on 1.0.370 a Word file's autosave stopped on its own upload ("This file changed in Teams"), and a deck's or a
  workbook's copy in a Teams library would have stopped at its next send. Each file's body (files/body.ts `bodyOf`)
  is kept at open and after each write (`work_files_bodies`); a file found changed with the same body is written over
  by its new version (`deliver`, Word's own check in `saveRow`). The body leaves out only what SharePoint was seen to
  write: `customXml/`, `docProps/custom.xml` and `[trash]/` whole; in every `.rels` part only the relationships
  pointing at those, in `[Content_Types].xml` only their overrides (and a default for an extension no part has); in
  `core.xml` only a save's bookkeeping (`dcterms:modified`, `cp:lastModifiedBy`, `cp:revision`). Each of those parts
  is read as its entries, sorted, so the same facts written another way are the same body. Anything else that
  differs, a link's target, a title, `app.xml`, a content type, is someone's edit and stops the save as a conflict
  (before, every relationship part and all of `docProps/` were left out, so a colleague's new link target was
  written over). My OneDrive and a file that is no package are not rewritten.
- **Measured** on 2026-11-24 with dummies: OneDrive in the VM marked a new or changed file in sync 1.3 to 1.8 s after
  the write (eight writes: .docx and .txt, My OneDrive and Team RecWell); on his Mac 0.8 to 2.9 s. Late is a minute.
  A file Word holds open in the VM is never uploaded (an earlier proof's dummy sat unsynced for hours): late, maybe
  paused.

## What a pane owner changes for every kind

A pane owner is no session: `ctx.scopeOf(owner)` is null, and whoever acts
on its items is his own window.

- `CanvasStore.forWorkspace` leaves pane owners out in its query, before its
  limit, so a row of open tabs never pushes a thread's item out of
  `doc_find` or `threadsHolding`; a tab is never listed as a thread.
- `WorkModule.itemsRemoved(items, ctx)`: items were deleted outright (a
  Files tab closed, or a deleted workspace's panes went). Each pillar that
  keeps rows or files by item drops them: pdf, media, meetings, forms,
  dashboards, slides, frameio, and the office pillar's copies.
- Sheets ask `sharedOf` for a pane's item, and `createSheet` takes a pane
  owner's workspace for its sector.
- The importer takes a pane owner and swaps items through
  `ctx.canvas.replace`.
- A Teams file copied for a tab lands under
  `attachments/teams-files/filespane_<workspaceId>/`. It goes when its tab
  closes, when Copy Teams files is turned off and when the workspace goes,
  except while it holds changes its file has not taken, or edits that save
  nowhere: then it stays until they land or he discards them ("A copy saves
  back").
- A remote key sees no name of a tab's file it could not list: the item's
  path, name and title are cut (`fencedItem`), and `tabs` leaves the tab out.

## What sits where, and what is backed up (the Purdue rule)

University data may not be copied into an AI tool that is not cleared for
it. So:

- Tabs, marks and Trash rows on the workspace's host hold the
  **names and places** of files, Teams files among them, as
  `work_canvas_items` and the transcript already do. They ride the nightly
  backup with the database.
- **Trash holds bytes of the workspace's own folder only**, under
  `<userData>/work-files/trash/`, his own data, in the data folder the
  Mac's backup takes. A delete in a library holds no bytes here.
- **Previews of his own places are kept, and never backed up.** Pictures of
  files in the workspace's folder (and an Office file's PDF made for them)
  live under `<userData>/work-files/previews/`, 30 days and 2 GB at most;
  each render's scratch under `<userData>/work-files/preview-scratch/`. Both
  are left out of the Mac's backup (`scripts/mac/backup.sh`) and the box's
  (`/etc/restic/excludes`, written by `scripts/box/70-backups.sh` and added
  to an existing box by `75-backup-maintenance.sh`).
- **A picture of a Teams file lives in memory only**, on the computer that
  holds the file, only once that computer has its bytes, and only for his
  window there: never on disk, never to the phone, another host or a thread.
  Its conversion runs on that computer, in a scratch folder removed when the
  render ends, and is never forwarded. Turning a library off drops its
  pictures.
- **Files keeps a Teams file's bytes only where he opens or types it:** a
  tab's copy (above), the hidden Word store (`<userData>/work-files/word/`: a
  Teams Word file's document and its copy from before TempCode's first save,
  "A Word file from another computer"), the drafts of words the host has not
  taken (`<userData>/drafts`), and an import's document (below). It keeps no
  picture of one. A
  list, a stat, a star and a recent never read a byte of a file its place
  keeps in the cloud (`reads.test.ts` watches every way this process opens a
  file). The names table holds the names and places of what was listed or
  found, as the marks do. A search reads the words of no file in a library
  and of no file kept in the cloud (`search.test.ts`).
- **An import never writes beside a shared file.** A Word, OpenDocument,
  RTF, markdown or text file that lies in a place others can open becomes
  its `.tcdoc` under `<userData>/work-files/imports/<hash>/`, or in the
  hidden Word store for a Files tab's Word file (`files/imports.ts`), never
  in the library, where OneDrive would sync it
  to the team. This holds for every opener, a thread's `canvas_open`
  included. That folder holds a copy of the file's words on this host; it is
  the same copy the import made beside the file before, now kept out of the
  library.
- A copy he allowed (Copy Teams files, on by default for a new workspace)
  lives under `attachments/teams-files/` and is deleted with its thread or
  its tab; a Files tab's copy whose changes have not reached its file stays
  until they have, or he discards them, or turns Copy Teams files off. The
  record of where its file lies holds names and versions, never bytes.

Tests of any Purdue path use dummy files. No build thread contacts a Purdue
system.

## Each place, behind one adapter

- **The workspace's folder** (`places/folder.ts`) and **a library on this
  disk** (`places/teams.ts`) are listed through `DiskLister`
  (`places/disk.ts`): a folder is read as a stream of names (`opendir`),
  kept 5 s, and cut into pages by a keyset cursor (the last row's sort key
  and name, bound to the folder, the order and the folder's version). Sorted
  by name or kind, only the page's rows are looked at closer (`lstat`);
  by time or size, every row is, in batches of 64. Hidden names, Office's
  lock files and every link are left out. A `.tcdoc` is one file, one row.
- A folder a tab shows is watched (`fs.watch`, 64 at most, dropped after 10
  idle minutes); a change drops what was kept and is pushed once per burst.
  Where a disk gives no watch, the window lists again when it comes back.
- **Teams and OneDrive** read the office pillar's own finding
  (`librariesOf`), kept for one burst of calls (2 s,
  `places/libraries.ts`), since a page, each row's fence and a `stat` all
  ask within a moment. A folder he added on a network drive keeps its
  letter, and one on a drive that is gone shows as `unreachable` without a
  call on it (work-teams-files.md "A network drive"). Who last saved an Office file left the list for
  `stat`, which reads it only from a file whose bytes are already here. The
  window asks it (store.ts `fillWho`) only of rows that lie on the host it
  asks (`ref.host` is the place's `env`): a lens lists other computers'
  files too, and their paths were once sent to that host, whose fence
  refused each in silence ("work.files.stat is outside app-managed roots").
- **A Google Drive** (`places/drive.ts`): read from Drive, kept 5 s, cut
  into pages here ("Google Drive").
- **The Windows VM**: `places` answers from what was kept and reads behind
  the answer; its state is `asleep` with the time it was read. A folder
  there is listed whole by the guest's helper and cut into pages here
  (`vmPage`); a sleeping VM answers a window at once and wakes for his
  press, and a thread's list wakes it and waits for the rows
  (work-teams-files.md "A folder in the VM").

## The fence, by caller

| Caller | Reaches |
|---|---|
| this host's window | every place of the workspace on this host; for a workspace that lives on another host, this host's libraries |
| a thread (`model`) | its own workspace's places (a Work Chat none); the VM only where its workspace turns it on; never the tabs, the marks, `open`, or a picture from `preview` or `thumbs`; a change only through the `files_*` tools |
| another host of his (`peer`) | the libraries alone, under this host's bridge policy; no tab, no mark, no Google Drive; a change only with its origin, a copy sent back (`writeBack`) among them, which needs the policy's read+run |
| his window or a key, through this host (`work.files.across`) | the listing of a desktop the workspace may use, run there as this host's peer, for a live binding only; never a thread's or a peer's |
| a remote key | what the listener's fence lets it name ([remote-access.md](remote-access.md#the-work-fence-by-the-host-a-source-names)), checked again by the real path (`ctx.reaches`): the workspace's folder, the VM's libraries by the guest-path rule, and another host's file only in the verbs that send it there or keep it as words. A Mac's own libraries stay out of a key's reach. A Google Drive of the workspace only for a key that may name the workspace's folder |

The listener's rule for a guest path (`GUEST_METHODS`) and for another host's
path (`ELSEWHERE_METHODS`), verb by verb, is
[remote-access.md](remote-access.md#the-work-fence-by-the-host-a-source-names).
Never an editor's `read` or `write`, a `copy` or an `upload`. The handler then
holds a guest path to a mount OneDrive names, and a change to the door.

An answer to a remote key is cut to what it could name: a tab that stands
on, or holds, a file of this host out of its reach is left out; so is such a
mark. A tab that stands on another host's folder is kept whole: only its
address is held here, and that host fences it when it is listed.

## The seam with the editor builds

`.temp-code/plans/editors/FILES-SEAM.md` is the agreement. What a kind's own
pillar calls, all landed:

- `shell.saved({ state, at?, where?, pending?, detail?, actions? })` from
  its `Body` (work-canvas.md): kept in `feeds.saved` and drawn as the
  file's save line in a Files tab's header, a side file and the Beside
  seat.
- When the line says Saving… is one rule for every kind, in `canvas/calm.ts`
  (`savingNow`, the owner's decision 5): Saved <time> names the last save the
  host answered, and stays while his edits wait inside the editor's own pause
  (`PAUSE_MS`: text 700 ms, a deck's box 2 s, a document's store 2 s, Word 3 s;
  a sheet's 150 ms `EDIT_WAIT`); Saving… once a send has been out
  `SEND_SHOWN_MS` (600 ms), or edits waited past their pause with nothing sent.
  A failure is the kind's to say at once, before it asks the rule. Each kind
  keeps the facts (the text session's `editedAt`/`sentAt`, the sheet sync's
  `editedAt`/`sentAt`, the deck's `unsavedOf`, the document's `DocSaves`) and
  a window reads them with `useSaving` (canvas/useCalm.ts), which draws again
  when the answer changes by time alone. A stage the frame says itself (a
  copy's "Saving to MacBook…", OneDrive's "Saved, uploading to Teams…") shows
  only once it has lasted 600 ms (`useStage`, `useSince`); until then the
  line keeps the save last confirmed (`useLast`), or the computer's own
  receipt under an upload. A Word file's line counts Word's pause from his
  last edit, which the document tells on its line (`SavedLine.edited`, in
  half-second steps), and on a first open with nothing typed says "The Word
  file in Teams has not changed". Close, quit and ⌘S send what waits at once
  (canvas/flush.ts): the pause holds nothing back from them. On a Word file
  that saves by itself ⌘S then asks the host for the save its pause would make
  (`work.files.wordSave {auto: true}`, store.ts `saveWordNow`), which takes its
  turn with the host's own autosave (word.ts `saving`) from the press, before it
  reads the revision, so the two never run at once, and writes nothing when the
  Word file already has that revision: saved since, or never typed in (a file
  TempCode never saved keeps its own bytes); one whose save is his press says it waits.
- A copy of another computer's file asks nothing more of a kind: its
  `shell.saved` going from saving to saved is what makes the tab send the copy
  back ("A copy saves back"), and a save through `saveFile` sends it at once.
  The frame draws the copy's line from it; the kind's own saving and saved say
  nothing of the far file and are not shown for a copy.
- `registerFileMaker`, `registerFilePreviewer`, `registerFileMoved`,
  `registerFileWaiting` (`files/hooks.ts`): four registries of their own, which no module's
  start touches, so a registration made before or after the files module
  starts is kept.
- `registerSeatChooser` (`files/hooks.ts`): one pillar's word on how a file opens, asked once at the start of
  `open` before any copy is made; null leaves it to Files. The office pillar's live module answers it for a shared
  Office file remembered as Live (work-teams-files.md "Live Office addresses and memory"). `reseat` in handle.ts
  opens a tab's file again as `open` would, in the same tab, for Live → Edit here.
- `registerFolderExtras` (`files/hooks.ts`): rows a pillar adds to a library folder as `list` reads it
  (handle.ts, placed by `placeExtras` in files/extras.ts). Each `FolderExtra` is an `entry` of its own kind and
  source and the file it goes `before`: on the page that holds that file, just before it, and that file takes the
  extra's `answersTo`. One that names no file of the folder (none yet, or moved away: `existsSync` on a disk, the
  last listing in the VM, `vmHas`) goes at the head of the folder's files on the first page; a list of folders alone
  (`foldersOnly`) takes none. msforms registers one (msforms/folder.ts `formsInFolder`): each Microsoft form made in
  that folder, of the listing workspace and its sector, is a row of the `form` entry kind ("Microsoft form", the
  ListChecks glyph, muted, as archive and other are; the phone's `checklist`) whose `ref` is its `msform` source, just
  before its answers workbook. The workbook's row says "Answers to <form>" where who changed it goes (`answersWords`)
  and its menu holds Open the Form (`open-form`, `formEntryOf`). A form's row only opens: no rename, move, copy,
  delete or drag, since it is no file (model.ts `actsFor`, rowParts.ts `dragProps`). Tests: files/extras.test.ts,
  msforms/folder.test.ts (a listing past `LIST_PAGE_MAX`), renderer files/formRows.test.ts.

One change was made in the slides build's folder beyond the three the seam
names: `slides/index.ts` and its store take `itemsRemoved`, so a deck's rows
go with its tab.

## Performance

`bun run script:bench-files` (scripts/bench-files.ts) makes a dummy library
(one folder of 5,000 files and 20,000 across 400 folders, every tenth one
sparse so it reads as cloud-only), and measures the real wire through the
module: the median of five runs, on two pinned cores. On the box, a local
disk, 2026-11-23:

| What | Budget | Measured |
|---|---|---|
| `places`, from what was kept, the VM asleep and its helper down | 50 ms | 0.2 ms |
| the first page of a 5,000-entry folder, cold | 400 ms | 15.5 ms |
| the same, warm | 150 ms | 0.8 ms |
| a page after it | 50 ms | 0.5 ms |
| the first page by time, cold (every row is looked at) | | 27 ms |
| a look at 100 rows again (`stat`) | | 11 ms |
| a folder of 400 folders, cold | | 2.5 ms |
| a search by name over the 25,000 files, cold (the names table empty) | 2 s | 62.5 ms |
| the same, the names table warm | 2 s | 74.9 ms |
| a page after it, from the kept search | 50 ms | 0.1 ms |
| Go to with 25,000 names in the table | 50 ms | 14.3 ms |

The search rows ran on 2026-11-23 too, on the box, after the list's page had
started feeding the names table (a page after it measured 1.1 ms then). The
search's 400 hits each pass the library walk's closer look; the VM is asleep,
so a window's search leaves it out.

Not measured yet: a real OneDrive folder on the Mac (a cold File Provider
folder is expected to be slower), a Mac's library listed from a window
through the box's link (budget 1 s), a search over a real OneDrive folder,
and a scroll through 5,000 rows in the window (F1a).

### A mapped drive

A folder on a mapped or network drive (his `R:` over the campus VPN) is a round trip over the link for every
look, and each sync look holds the whole host. On 1.0.375, in the rig with a 40 ms, 8 Mbit/s link to the
share, listing a folder of 300 entries did not answer in 30 s and opening a 5 MB Word file was not usable in
10 minutes. What a Files call on such a drive does now:

- **One look at a path.** Files' fence and a library's door resolve a path with `hostReal`
  (remote/fence.ts): on Windows one call of Windows' own realpath, however deep the path, and the share a
  drive letter maps kept 30 s (`SHARE_FRESH_MS`); a library's own folder is resolved once in 30 s
  (`rootReal`, office/files/library.ts). The JavaScript realpath looked at every folder of the path, three
  times a call. Within one request (a window's, or another host's call served here) each path is resolved once
  (`inRequest`, requestMemo.ts): a look at a page of rows no longer resolves the workspace's folder and the
  libraries' folder again for every row. Nothing is kept past the request: each request starts a memo of its
  own, even one served from a callback another request started (his link to the box, opened inside a request,
  ran every call the box sent over it in that request's memo, and a Save As's new file, looked for before it was
  made, was then refused as not in a Teams folder: J23). On Windows a list or a look at rows
  first resolves the paths it names off the event loop (`primeReals`, policy.ts: `hostRealAsync`, remote/fence.ts,
  Windows' own realpath on libuv's threads, the same spelling by the same rules), so the door's own checks of them
  read the request's answer and call nothing on the loop; a path the request does not name (a library's root, kept
  30 s by `rootReal`) is resolved as before.
- **A folder read once.** On Windows a folder on such a drive is read by a small C# helper
  (places/winDir.ts, compiled once with the csc.exe Windows carries, as procTree's job helper is) that
  answers every row's size, time and attributes from the one directory read; Node's own read keeps the
  names and drops the rest, so each row was one more look. No helper (csc missing, the exe refused):
  the rows are looked at as before.
- **No rows looked at one by one.** `work.files.stat` of several rows on such a drive answers null for each
  without touching it: who last saved an Office file was a zip read per file, synchronous, for 100 files
  after each page. One file (its own tab) is still looked at.
- **No process per call.** OneDrive's folders are read from the registry once, then behind the answer
  each minute (`readWindowsOneDrive`); `reg.exe` ran synchronously every two seconds of Files calls.
- **A file hashed once.** A file's version is its sha256 only off such a drive, and the hash is kept while
  its size and times stand (`versionOf`, write.ts): a file read in 4 MB pieces was hashed whole for each.

- **A file opened from another computer crosses once, a piece at a time.** The workspace's host (the box,
  for his laptop's R:) asks for the file in 4 MB pieces after a first one of 256 KB, two at once (`farBytes`, office/files/handle.ts;
  `work.office.filesRead` with `offset` and `length`, `readPiece` in save.ts), each naming the version it
  was read at: a file that changed while it was read is read once more, then refused. The computer keeps one
  handle on the file for all of a copy's pieces, closed 5 s after the last (a share may read the whole file
  again on each fresh open: the rig's moved 19 MB to read 4 MB of a deck so). After each piece it
  pushes how far it has got (`FilesPush.opening`, by a tag of the row's key, `openingTag`: never the path),
  and the row that was pressed reads "Opening… 3.0 of 20 MB". The name keeps first claim on the row: the
  progress gives way first, its words cut at the By column's width and gone from sight under 360px of list
  (still read out), the spinner staying, the whole of it in a tip. Every state a row says in words beside its
  name takes the same part (`RowWords`, files/rowParts.tsx): "3 suggestions", "Sam Ortiz is in it", and on
  Home the opening progress and a held change's "Move waits for you" give way before the name, whole, never a
  stub (`NAME_LINE`), and whole in a tip. Opening is one of his acts that mark rows (files/busy.ts: a map by row key, so two at once keep their own
  words; `ActsOf.busy` and `OpenFrom.busy`): a rename says "Renaming…" and draws the name he typed until the
  answer, without TempCode's own ending as every row's name (`shownName`), a move "Moving…", a copy "Copying…", a delete "Deleting…", a download "Downloading… 2.1 of 8.4 MB"
  where the file's size is known. A rename, a move or a delete that went keeps its rows' words `SETTLE_MS`
  (2 s) after the answer, while the host's push has the folder read again (acts.ts `marking`); a refusal or a
  copy lets them go at once. Each act lets go of only its own marks (`rowMarks`: a mark carries the act that
  made it), so a rename's late let-go never takes away a download started on the same row since. Beside draws the word under the name with its spinner; Grid in the tile. A computer a build behind answers the whole
  file at once, as before. The bound is the link's own rate: 5 MB at 8 Mbit/s is about 5 s, 20 MB about
  21 s. A mapped drive's file is never read whole ahead of that read (no cloud there: `fetchFile` skips
  it), and a mapped drive's rows always count as here, so the window never downloads one first.
- **Which way a folder is read, said.** Without the folder reader (Windows refused to make it, or a
  harness run turned it off with `TEMP_CODE_DIR_HELPER=0`), a folder on a mapped drive is one `readdir`
  with types and its rows looked at by a pool of 32 (`stateRows`), and Settings → Files says under each
  such folder, on its own line under the path, "Read row by row, which is slower: Windows did not let
  TempCode make its folder reader."
  `doctor.get` carries `folderReader` (`one read`, `row by row` with why, `not started`).

What is kept, and where: listings in the host's memory a few seconds (`DiskLister`) and in the window's
memory while it runs; resolved paths 30 s; nothing of a file's content past the open copy.

## Tests

- `src/shared/work/files.test.ts`: the kind table, keys, names, order and
  groups, every row of the verbs table and every refusal sentence.
- `files/policy.test.ts`: where a ref lies for each caller, what is shared,
  each cell of the door's table.
- `files/fence.test.ts`: the fence by caller with raw requests through the
  module: a key naming another workspace's folder, a cut answer, a cursor
  from another caller, the guest-path rule verb by verb, and the door in
  front of every verb.
- `files/wire.test.ts`: places, list, stat, the tabs and their items, the
  boot check, marks, threads, fetch, a deleted workspace.
- `files/reads.test.ts`: no read of a cloud-only file.
- `files/names.test.ts`: the names table fed by a list after its answer, Go
  to's order, a library that leaves, a rename and a drop, each caller's fence.
- `files/search.test.ts`: names in the folder and a library merged once with
  `where`, each filter, pages by cursor, words inside his small files and no
  read of a library's, a cloud-only or a big file, the caps, a cancelled
  walk, each caller's fence, a sleeping VM left asleep, Home, saved searches
  and a Docs view through them, and a view saved before F6 finding the same
  rows as the search it becomes, part by part (`within` among them).
- `src/shared/work/fileSearch.test.ts`: matching and ranking names, Go to's
  words, the mapping between a saved search and a Docs view both ways.
- `files/places/disk.test.ts`, `places/teams.test.ts`: the listing and the
  places, the Windows VM through a stand-in helper.
- `files/copies.test.ts`: a copy that saves back, between two hosts joined by
  a stand-in of the link that runs the far host's own handlers: the record
  read in one look, a save through the door sent by version, the window's
  ask for a kind that renames, one send in flight with the newest bytes,
  the `file` kind's text, a file that changed there (Keep Both, Reload), a
  gone file, no answer then the link back, the next save, a refusal in its
  words, a thread, a read key and a key without approve sending nothing, the
  far host's door for `writeBack`, a closed tab kept and sent, Discard, Copy
  Teams files turned off. `files/copiesVm.test.ts`: the same through the
  VM's stand-in guest. `work/files/copyLine.test.ts` (window): the line's
  words per state, when a tab asks for a send, the close confirm's three
  answers; `fileKind.dom.test.tsx` draws them in the header.
- `scripts/e2e-files-open-remote.ts` saves a copy's change back to mac's
  dummy library, then the conflict, Keep Both, Reload, a read key and a
  thread; `scripts/proof-files-vm.ts` runs Files' own code against the rig's
  helper for the VM's copy (`bun scripts/proof-bun.ts`).
- `files/write.test.ts`: names, the fence, nothing replaced, a swapped
  folder, a second writer, locks, the journal.
- `files/verbs.test.ts`: New, rename, move and copy in the folder and a
  library, for each caller and each refusal's sentence, free names, forms,
  templates, a maker, a retry, a bulk move, the move into a library through
  a stand-in Trash; `files/make.test.ts`: what New offers and makes, the
  blank files; `files/moved.test.ts`: what a rename carries, table by
  table, and a fault that leaves the database and the disk as they were.
- `files/trash.test.ts`: a delete of a file and a folder, the Trash lens,
  Put back (where it was, a "(restored)" name, the folder's top), one op
  twice, a remote key, another workspace's rows, a restore racing a purge
  fifty times, each half-done row the boot check meets, the 30-day purge, an
  open tab closed first, a deleted workspace, `trashAfterMove`; and a
  library's delete through a stand-in bin (`setSystemBin`): asked first, a
  file and a folder to the bin with Trash's rows, Undo where it was and
  beside a new one as "(restored)", a bin that refuses, a bin that cannot
  put back, the place's top, a tab closed, a workspace another host keeps.
- `files/drive.test.ts`: a Google Drive against the fake Google: one place
  per account of the workspace and none without one, who may list it, the
  top and a folder with each entry's sharing, Drive's pages and ours, `stat`,
  another workspace's account refused, each verb's Drive call, a key without
  `approve`, Drive's bin with Put back and Empty Trash, a thread's change run
  with its Undo or held and pressed, a held act gone stale, a Google file in
  a Files tab through `work.google.open` and `work.files.open`, and Add from
  Drive.
- `files/vmVerbs.test.ts`: the Windows VM through a stand-in helper: what
  its verbs give `can` (an older helper nothing), each verb's call and
  `FileDone`, a free name, a stale and a gone save, a move to another place,
  a lost answer asked again (once, and twice with the same `op`), the boot
  check's VM row, the door's cells, a guest path outside the mounts never
  reaching the helper, and the listener's fence verb by verb.
- `files/upload.test.ts`: a free name, staging until the commit, a wrong hash
  or size, a folder swapped for a link before and during the commit, a
  library by key with and without `approve`, a thread, abort and expiry; the
  seam itself in `attachmentUploads.test.ts`.
- `files/hooks.test.ts`, `files/module.test.ts`: the registries and the
  mount, the tools, the act and the preamble mounted, and the start that
  lets threads write.
- `files/places/lifeos.test.ts`: against a LifeOS in memory: the places and
  their states (down, the trash not live, by caller), the top and a project
  listed and paged, a folder row's project, a guest link as shared, each
  caller's row of the door, New, rename, a move between projects and out, a
  delete refused before the trash is live and done after, the Trash lens and
  Put back by place, a guest link ended, opening, From mail with `approve`,
  Keep, the two project verbs and a link that follows a rename, search with
  `where`, `review`, `project`, `who` and `within`, `doc_find` finding the
  same rows as a search for the same words, and Home's Waiting on you.
- `files/tools.test.ts`: the tools by place and caller (his own place with
  Undo and a stale Undo refused; a shared place held, every verb; a delete
  there refused; a Work Chat and another workspace refused), the held act on
  the real hold (its sentence and bindings, his press once, the made-by mark
  of a held make, a press gone stale four ways, no edit, no grant, no earned
  offer, Away), and a held act carried to the file's own host with the
  origin that host needs, which refuses any other digest or none;
  `files/doors.test.ts`: the older doors (above).
- `src/renderer/src/work/files/FileActView.dom.test.tsx`: the Outbox view.
  mount.
- `files/preview.test.ts`: each source in its order with the cheaper one
  winning, a registered previewer first, the disk cache (a hit, a changed
  file, the prune by age and size, a hit counted as a use), a shared library
  in memory only and dropped when the library is turned off, no read of a
  cloud-only file (every open watched), nothing for a thread, a remote key, the
  phone or another host on a shared library, no forwarded job and a host
  without LibreOffice, two renders at a time, the 40-ask bound and a cancel,
  the second look at a file moved during its render, the ffmpeg converters,
  the drawn pages; the archive listing over a zip whose data is garbage, its
  cap, another archive type, a cloud-only zip and the reach rules.
- `files/preview.proof.test.ts`: the same through the real tools (LibreOffice,
  pypdfium2, ffmpeg) and the real job runner, where `TC_PREVIEW_TOOLS` names a
  toolchain folder; run it through `.temp-code/bin/heavy`.
- `src/renderer/src/work/files/model.test.ts`: the sidebar, a team's page,
  where a file opens, a host a release behind, every note, the search bar's
  When words and its More (`filterChoices`, `moreRows`, `pickMore`).
- `src/renderer/src/work/files/sideRow.test.ts`: Open to the Side on a row
  only for a file on a disk.
- `src/renderer/src/work/files/previews.test.ts`: which files a picture or a
  text file's first lines is asked for, the sizes asked, and a head cut back
  to a whole character (`wholeChars`).
- `src/renderer/src/work/files/FilesLooks.dom.test.tsx`: the shapes, Quick
  Look and their walks; after the council's first round: a tile asking only
  near the screen, a fitted picture, Columns' filtered and revealed last
  column and its held folder, Gallery's selection, Beside's live entry, its
  narrow turns and empty half, a text file's first lines (and none read of a
  cloud file), pages drawn on with no scroll, Quick Look's Tab, arrows and
  focus, and its place cut at a word.
- `src/renderer/src/work/files/dockChip.dom.test.tsx`: the file's chip on
  the docked draft from the first Ask, put back when lost, kept off once he
  took it off, and the first send opening the file only with the chip on.
- `src/renderer/src/work/files/openFrom.test.ts`: a file or a page opened
  from another screen, a refusal, and every way into the Docs view
  (`filesOfDocs`, `openDocInFiles`); `work/shell/WorkViewPage.dom.test.tsx`
  takes a kept `view: 'docs'` to Files.
- `src/renderer/src/work/files/actsBusy.test.ts`: a rename, a move, a copy, a delete and a download each mark
  their rows with their verb (a rename with the name he typed) and let them go; `FilesList.dom.test.tsx` "rows
  his acts are changing": two rows busy at once, each its own words.
- `src/renderer/src/work/files/FilesView.dom.test.tsx`: the window against
  stand-in hosts: the first tab, a folder in the same tab with its trail and
  Back, the arrows and Return, sorting, a file in a tab of its own and never
  twice, a close in another window, the app's tab chords, the sidebar's
  fold, each state, and a host that answers only the old wire.
- `lib/filesKeys.test.ts`, `lib/appCommands.test.ts`: the chords and the
  guard; `lib/kindTint.test.ts`: the tints.
- `scripts/e2e-work-files.ts`: the live proof on the box (below).
- `canvas/filesPane.test.ts`: the pane owner in the canvas store.
- `scripts/e2e-work-files.ts`: the wire live, on one headless instance of the
  built tree (`bunx electron-vite build`, then `env -u ELECTRON_RUN_AS_NODE
  NODE_ENV=production bun scripts/e2e-work-files.ts`; about 5 s on the box):
  places, a 5,000-file folder paged both ways with its cloud-only rows, four
  kinds opened in tabs with no thread, a second connection told of a closed
  tab, the tabs and Recent after a restart, a read+operate key fenced by the
  listener and refused a rename, and the old `work.office.filesLibraries`.

## The phone

F9 (docs/IOS-DESIGN.md "Files", docs/agents/ios-client.md "The Files
place"): the iPhone app's Files place over this wire, through the generated
contract (`SUBSET` rows in scripts/gen-swift-contract.ts, the outputs in
src/shared/wireSchemas.ts). A Files row on a Work workspace's screen opens
Recent, Starred, the places and From mail as the host lists them; a place,
folder or lens is a native list a page at a time; Star, Rename and Delete
(with Put back as Undo) are offered where `refusal` lets the place do them
and the key may ask (operate; approve where others can open the place), and
a refusal shows the host's sentence. New makes a document, sheet or folder
in the folder shown; Upload sends a photo or a picked file through
`work.files.upload` and `attachment.chunk`/`commit`.

A file opens by its kind: a LifeOS document or sheet, a PDF, deck, picture
or video is seated in the workspace's Files pane (`work.files.open`; a
thread that already shows it gives its own item) and drawn by the phone's
view of that kind; everything else, and everything for a key without
operate, opens in Quick Look: the host's preview pages, else the file's
facts, and Open the original for a workspace-folder file of 50 MB or less,
read through `work.files.read` by version into a temp file that goes with
the preview. A shared library's file shows facts only ("On MacBook"):
`read` gives a library's bytes to his own window alone. A shared library's
`.docx`, `.xlsx`, `.xlsm` or `.pptx` (`FilesRules.officeApp`) asks the host
once for its web address (`work.office.live.address`); with one, Open in Word
(Excel, PowerPoint) sits under the facts and opens `ms-word:ofe|u|<address>`
(`ms-excel:`, `ms-powerpoint:`, the address without `?web=1`,
`FilesRules.officeLinks`), or the address in Safari, as Word for the web,
where no Office app takes it (`canOpenURL` against the three schemes in
`LSApplicationQueriesSchemes`, or the open fails). No address, no button. A seated file opens
on the phone-files build's reader page (docs/agents/work-phone-files.md "From
Files"), where Ask finds the thread that holds it or starts one. A document
or sheet kept as a file in a place of his own is seated too: the hosted
editor takes a `.tcdoc` or a `.tcsheet`, and where the host will not open it
there (a Word or Excel file) Quick Look stands in its place, read only
("Edit on your computer").

Files is a place of the phone's Work tab for every job at once (the job
filter narrows it), each folder a route that a relaunch keeps. Move… and
Copy… (a sheet of the job's places and folders, or a file row dropped on a
folder row), Delete and Put Back (the Trash lens) go through the grammar's
`refusal` with `to` and ask `questionFor`'s question before a change others
will see, sending his yes as `asked` (and `forGood` on a drive with no bin);
whatever the host still refuses shows in its words. Go To asks `names`;
search asks each job's host and merges as they answer; saved searches are
read and run, never made. Where the host draws pictures a folder shows as
icons (`thumbs`). A desktop the workspace may use is listed through the
workspace's host (`work.files.across`, `places` and `list`): read there, a
file opened as the host's copy with its progress (`opening`), and changed
on that desktop, not from the phone. Each folder's first page of names is
kept on the phone for the cold paint. A file row's menu has Add to
Thread… (the job's open Work threads; the row's `fileChipOf` chip waits in
that thread's box, nothing sent), and a file row dragged onto a Work
thread's box is the same chip. Not on the phone yet: Empty Trash, tabs, the
columns view, making a saved search.

## Unproven

Each of these is built and tested against stand-ins, and waits on something
no build thread may or can do.

- **His real OneDrive and Teams libraries.** Everything ran against dummy
  folders on the box. What OneDrive does with a rename, a move or a new file
  made through its synced folder on his account is proven only on dummy
  folders. A delete there is proven to reach the computer's own bin and
  come back from it (.temp-code/plans/landed/F-delete-in-libraries.md); the
  library's online recycle bin is unseen (no agent signs in to SharePoint on
  the web).
- **A copy saving back on two real computers.** Unit tests join two hosts
  with a stand-in link and stand in for the VM's helper; the e2e and the rig
  proof are written for him to run. No real Mac and no real OneDrive has run
  it: what OneDrive makes of a replaced file in a synced library (a second
  version, a conflict copy of its own), a File Provider folder's change time
  after the write, a far window's sheet saving a copy, and the deck's save
  reaching the window's ask are not seen yet.
- **A real Google Drive.** It ran only against the fake Google
  (google/fake.ts). Not seen on a real Drive: that Drive marks a file shared
  when it lies in a shared folder (the host reads the folder's sharing too,
  where it can see the folder), that `drive.file` lets a move take a file
  out of a folder TempCode cannot see, and that a Google file drawn from a
  Files pane's item behaves as one in a thread does.
- **LifeOS's trash on his rows.** The soft delete, restore, `mail:attachments`
  and the project-link functions are live on his backend and answer; none
  was run on a row of his. Tests cover them.
- **The phone (F9).** Run on the Mac's simulator (iPhone 17 Pro, iOS 27.0,
  2026-11-23, light and dark): the Files row, Recent, Starred and Places, a
  folder's list, a PDF seated with no Ask and its file tab on the host, the
  original in Quick Look with its temp file gone after Done, New folder, New
  document and Upload on the host's disk, a read-only key with no +, Star,
  Rename or Delete, a failed list with the host's sentence and Try Again,
  and the Files home and a folder through the test server's loopback relay;
  the client's 1,633 tests pass there. Search's row and the Files row were
  both named `FileRow` and the app did not compile until Search's became
  `SearchFileRow` (b31609081). Not run: a real phone, and the real relay
  service.
- **On a Mac.** Run there (2026-11-23, an isolated copy with dummy files):
  a row opens in a tab with the rail's thread count unchanged, Ask docks a
  draft and the host still has no thread, Grid draws the PDF's `qlmanage`
  thumbnail and the scaled PNG, Space shows the picture, a kind's bar is
  drawn on its first open, a slow drag of a row to the Desktop copies the
  file (the same bytes, the row still there) and a row dragged onto a
  folder moves it with no second copy. The system's drag tells the window
  of no end when the drop lands in Finder: the rows stay the rows being
  dragged until a drop in the window, the pointer seen with no button
  held, the window's blur or a drag from outside it (`whenDragEnds`,
  rowParts.tsx; the last two proven in jsdom only). Not run there: a real OneDrive
  library, and a PC.
- **In the window, live.** The screens are proven by DOM tests against
  stand-in hosts and by preview pages in both themes; the host by the
  instance proofs (`scripts/e2e-work-files.ts`,
  `scripts/e2e-files-open-remote.ts`), and the agents' side by
  `scripts/e2e-work-files-thread.ts`, which drives a Work thread's
  `files_*` tools through its bridge in a real instance (a change at once
  in his folder with its Undo, a rename in a dummy Teams library held, his
  press, an act gone stale). No model turn runs in it, as in every Work
  proof.
- **Office and the blank files.** Each blank `.docx`, `.xlsx` and `.pptx`
  is a whole zip whose parts parse; none has been opened in Office.
- **The VM's helper on his desktop.** The rig proved the verbs over SSH on
  a dummy mount; the helper has not run them as the `serve` door on his
  signed-in desktop.

## Resources in a batch

When a thread under a master names no place, `doc_create`, `sheet_create` and `slides_new` use the master’s [Resources](resources.md) folder. Files keeps the maker’s mark. An explicit project or save path still wins.
