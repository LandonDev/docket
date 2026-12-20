# Asks: one list of what he asked for

He gives notes in bursts, typed into a master thread. Thirty days of his
messages held 70 that said "asked before, still not done", and 18 of 52 UI
notes re-asked or reversed something one or two releases old. Asks is the
list that answers "did you hear me, and where is it": one line an ask, in
his words, with the workspace and project, the thread that has it, where it
stands, the picture that proves it and the release it shipped in. A note he
repeats joins its line. One Docket only.

His rule over all of it: "I don't want to impose a ton of limits on threads
and structured what exactly they have to do". So the host keeps the list,
a thread may write to it and never has to, and nothing waits on a thread
that writes nothing.

## The record: events, never rows

`src/shared/askList.ts`. The host keeps events and nothing else. An event
is written once and never changed:

| Kind | Who writes it | What it says |
| --- | --- | --- |
| `said` | a thread, capture's door | He said it: `words` (one line), `said` (his exact words), the thread that heard it, the place, a picture he pointed at. The first makes the ask; each later one is a repeat. |
| `state` | a thread, the host, his window | Where it stands: `heard`, `building`, `review`, `landed`, `shipped`, `dropped`, with the thread that has it, a `release`, a `why`, a review `score`, a proof picture. A thread says only heard, building, review and dropped. |
| `wrong` | his window | Still wrong. |
| `note` | his window | What he typed after pressing Still wrong: the words of that press. |
| `words` | his window | He reworded the line. |
| `joined` | his window | He merged this ask into another. |
| `removed` | his window | He deleted it. |

`foldAsks(events)` makes the list: the host, the window and the tests all
fold the same way, and it reads the same whatever order the events came in.
The rules it holds:

- An ask begins when he says it. A move that arrives before its ask waits.
- **What a thread cannot say.** `landed` and `shipped` count only from the
  host or from him: a thread's event that says either is read as nothing,
  so a crafted event cannot bury an ask. A thread's event moves no ask
  that has shipped. A thread's `dropped` is a proposal (`ask.proposal`,
  with its reason): the ask stays where it stood, leads Not out yet, and
  only his Drop makes it dropped. His Keep, or his saying it again, clears
  the proposal.
- A repeat counts on its line (`times`) and keeps his words each time
  (`steps`). Said again after it shipped or was dropped, it is open again
  with whoever heard it, and `release` still names what it came back from.
- Still wrong counts once more. A shipped, landed or dropped ask goes back
  to the thread that built it (`building`), or to `heard` when no thread
  has it. An ask still being worked on keeps its state.
- A merged ask's events read as the other's. The oldest merge of an ask
  stands, and a merge that would close a loop is no merge, so two computers
  that merged two ways agree.
- A deleted ask merges nothing and is no ask to merge into. Deleted on one
  computer and merged on another, the deletion stands and the other ask is
  its own line, whichever a computer heard first. Deleting a line deletes
  every ask merged into it.
- **One keeping rule**, `keptAskEvents`, read by `foldAsks` and by every
  host's `take`. It reads the events alone and no clock ("now" is the
  newest event), so every computer keeps the same ones: of a deleted ask
  only its deletion, and a deletion for good (it counts toward neither the
  cap nor the year); nothing of a line a year quiet; past 20,000 events,
  whole lines go, the closed ones (shipped, dropped) longest quiet first,
  never the newest line. A host takes no event the rule would drop, so
  what was trimmed never comes back from a computer that was away.
- A host takes no event dated more than a day ahead of its own clock, and
  logs it once per computer it came from (`[asks] refused … dated N hours
  ahead`), so a wrong clock can be found.

`landed` is the one state the look did not draw: merged, in no release
yet. It says why a finished ask is not on his screen.

An ask's place is its workspace's key (`src/shared/workspaceKey.ts`, the
key every computer agrees on) and its project (the project's `linkId`
where it has one). A thread outside every workspace records under Chats.

## The host

`src/main/server/askList.ts`. `AskBook` is one table, `ask_events`, in the
app database, read into memory once. `take` adds the events it lacks and
tells its listeners only those. A new event of this host's own writing
takes a time after every event it holds of the same ask, so two written in
one millisecond, or after a computer whose clock runs ahead, still fold in
order.

Four ways in:

- **`note_asks`**, a tool of every thread (`noteAsks`). `asks` records what
  his message asks for; the same words in the same workspace join their
  line, or `id` names the line. `moves` says where an ask stands. With
  neither it lists the workspace's asks and their ids. One bad item is
  said and skipped; the rest stand. A thread reaches only the asks of its
  own workspace: any other id is "no ask X here". `landed` and `shipped`
  are refused in words ("the app marks landed and shipped itself"), a
  shipped ask is not moved ("only the person reopens it"), and `dropped`
  answers that he confirms it. One thread writes 240 events an hour at
  most, and threads together 16,000 of the book's 20,000
  (`threadRefusal`), so his presses and the host's own word always have
  room. A picture must be a png, jpg, webp or
  gif among the thread's own files (`keepAskPicture`, one checked open as a
  look's picture is read) and is kept in the thread's attachment folder
  under `asks/`. A batch thread that moves an ask has it; a master takes
  only an ask nobody has.
- **His window** (`pressAsk`, `askList.press`): Still wrong, the words
  after it, reword, merge, delete, and Drop or Keep on a thread's
  proposal. A press that could not be written throws, and his window says
  so.
- **The host itself**: `askLanded` when `merge_branch` lands a thread's
  branch (mergeReview.ts `onLanded`), for every open ask that thread has;
  `askReleased` when a batch's release names its version (batch.ts
  `released`), for the landed asks of the threads that batch landed. A
  thread that recorded nothing has no asks and nothing is written.
- **Capture's door** (`askPointed`): his words and a picture of what he
  pointed at, already kept in a thread's attachment folder on this host. It
  writes a `said` event by him with a `pointed` picture and joins the line
  it repeats. Nothing calls it yet: capture's build (branch
  `r7-capture-aim`) is to.

The tool's schema is loose on purpose (two lists of objects, checked by
`readNoteAsks`) so its bytes stay small. It is for the threads that take
his notes: a master and a chat that may pin itself, on every provider. The
bridge lists it with the batch's tools (`BATCH_TOOLS`), so no other Codex,
Muse or Antigravity thread carries it. A Claude master or pin-able chat
carries it whole; any other Claude thread carries its name alone and finds
it by tool search. `src/shared/promptBudget.ts`: `claude.appTools` went up
512 bytes for it (measured 22,563); no bridge budget moved. A thread a
pillar narrowed (a mail chat) has neither the tool nor the call.

## Who may call what

| Method | Capability | And |
| --- | --- | --- |
| `askList.get` | `admin` | His own window on this computer: a local socket must carry the window's mark (`askWindowRefusal`), so a thread's shell or a bare socket reads nothing. Or one of his own computers by the layout's fence (`mayReadLayout`). `watch: true` follows changes; the `askList` push carries only the new events. |
| `askList.set` | `admin` | A registered link of one of his own computers, the same fence. Never a window or a phone. |
| `askList.press` | `local` | His own window on a computer with his desktop, by the window's mark. Every key is refused, his phone's and a full key's too, and so is a thread's socket, a bare socket and a computer's link. |
| `app.noteAsks` | `local` | The calling thread's own bridge token (`bridgeCallRefusal`). |

None of the three `askList` methods crosses a relayed lane
(`RELAY_NOT_CARRIED`). The phone neither reads nor presses: its Asks
screen is a plan of its own.

## One list on every computer

`src/main/server/remote/askListSync.ts`, on `PreferenceSync` beside
appearance and workspace layout. On link-up each side gives the other all
it holds; each change after goes out as the new events alone, to every
link but the one it came from. No computer is the list's home, so a thread
on a Mac records with the box out of reach and the two agree at the next
link-up. It rides the `shared` sync option and the layout's access: a
given or managed computer holds no list.

## The page

`src/renderer/src/oneDocket/features/asks/`. Pages lists **Asks** first in
its Docket group (the frame's Pages menu too). The page covers the pane as
Away history does and leaves it mounted. Escape, Back and any press in the
top row give the pane back.

- `store.ts` asks only the host the window is a window of, watches, and
  folds. An ask a push did not touch keeps its object (`keepAsks`), so its
  row is not drawn again.
- `AsksPage.tsx` is the timeline by release: **Not out yet** (heard,
  building, in review, landed, what he said last first), then each release
  newest first with what shipped in it and how many came back, then
  **Dropped**. The head holds the workspace picker (the workspace in front
  first, All workspaces in the picker), and at its end **Said more than
  once** (a filter) and the search.
- `Rows.tsx` and `asks.css` put every row and heading on one set of
  columns: the mark or picture, his words, Project (Workspace across all,
  with its mark), Thread, Asked, and the end (Since, a release's day, Still
  wrong). The list is a container: the thread gives way first as it
  narrows, then the place, then a row is two lines, Still wrong on the
  second. A release's day is on its heading, not again in the jump list.
  The bones are the list's own heading and rows.
- Still wrong stands at rest on each workspace's newest release and shows
  under the pointer or the keyboard on older ones. One press writes the
  event, opens the ask and sends its thread his message (`tellThread`,
  `stillWrongWords`); the field that follows takes what is wrong.
- `Detail.tsx` is the ask opened beside the list (a page with a return
  line under 760px): his words, where it stands, the proof, the thread
  with its own state, a score a thread gave ("9 of 10, by its thread":
  nothing of the app's review stands behind it), and every time he said
  it with what happened between. A thread's proposal to drop it stands
  under its state: "<thread> says drop it" in the attention tone, its
  reason on its own line, then **Drop** and **Keep**. A row says it as
  "<thread> says drop it:" with the reason after the colon.
- A row is read once. Its open control's name is its facts in order
  (`askName`): his words, where it stands, "in <release>" when shipped,
  how often when more than once. The words, mark and count it shows are
  hidden from a screen reader.
- `EditDialog.tsx`: reword, **Same as** another ask of the workspace
  (merge), **Delete…** with one more press.

Pictures are read over the link of the host that keeps them, as a look's
are (`LookPicture`). A window that may not press (the web app) draws no
Still wrong and no edit.

## Proving it

```bash
bun scripts/ui-preview.ts src/renderer/src/oneDocket/features/asks/Asks.preview.tsx#AsksList \
  --fresh --shot --shot-widths 1440,390
```

One export a scene: `AsksList`, `AsksAll`, `AsksOpen`, `AsksWrong`,
`AsksEdit`, `AsksBurst`, `AsksProposed`, `AsksEmpty`, `AsksLoading`,
`AsksOffline`;
`AsksPreview` holds them all on one page. Tests: `src/shared/askList.test.ts`
(the fold), `src/main/server/askList.test.ts` (the book, the tool, the
presses, the host's hooks, the picture check), `askList.server.test.ts`
(who may call each method, over sockets), `remote/askListSync.test.ts`
(three computers), and the page's `store.test.ts` and `Asks.dom.test.tsx`.

## Hand-off and reviews

What the build handed off to its master's review, and what each review round fixed. Kept here so the
index links one file for the subject.

Branch `r7-asks-list`: the code in one commit, the pictures in the last one, rebased onto origin/master `b66e21d27`. Built on the
owner's Mac mini. Not landed: it waits for the master's review and council.
The long account is [asks-list.md](asks-list.md).

### What changed

One list of what he asked for, kept by the host, shown in One Docket.

- **Contract** (`src/shared/askList.ts`, `contract-askList.ts`): the list is
  events that are written once and never changed (`said`, `state`, `wrong`,
  `note`, `words`, `joined`, `removed`). `foldAsks` makes the list from them
  and reads the same whatever order they arrive in. `askTimeline` is the
  page's order.
- **Host** (`src/main/server/askList.ts`): `AskBook` (one table,
  `ask_events`), the `note_asks` tool, his presses, the landing and release
  hooks, the picture check, capture's door.
- **Sync** (`remote/askListSync.ts`): every one of his computers merges the
  others' events over the existing peer link. No computer is the home.
- **Page** (`src/renderer/src/oneDocket/features/asks/`): look C, the
  timeline by release, with look A's Project column. Pages lists Asks first
  under Docket.
- **Docs**: `docs/agents/asks-list.md` (this hand-off is its last section), a section in `one-docket.md` and
  `docs/DESIGN.md`, the names in `index-names.md`, and two lines in the One
  Docket entry of `CLAUDE.md`. The brief said to add no bytes there, since
  it stood at its 40,000 limit. Master has since cut it to an 18,000-byte
  index; it is 16,470 with these 140 bytes.

Classic imports nothing from the page. The phone's contract is unchanged:
`bun run gen:swift` wrote no tracked change.

### The contract

States: `heard`, `building`, `review`, `landed`, `shipped`, `dropped`.
`landed` is new against the look: merged, in no release yet.

An ask holds: `words` (his, short), `place` (the workspace key every
computer agrees on, its name, the project), `thread`, `state`, `release`
(shipped in, or came back from), `why`, `times`, `since`, `score`,
`picture` (the newest proof, else what he pointed at), and `steps`: each
time he said it with his exact words, and each Shipped, Still wrong and
Dropped between.

The tool, for a master and a chat that may pin itself, on every provider
(see "Fixes after review"):

```
note_asks { asks?:  [{ words, said?, id?, picture? }],
            moves?: [{ id, state, why?, score?, thread?, picture? }] }
```

`asks` records, and the same words in the same workspace join their line.
`moves` says where an ask of the caller's workspace stands: heard,
building, review, or dropped (a proposal he confirms). With neither it
lists the workspace's asks and their ids. No thread has to call it.

What the host fills by itself: the thread and place of a recorded ask;
`landed` when `merge_branch` lands the branch of the thread that has it;
`shipped` with the version when the batch's release step names one.

### Who may call each new method

| Method | Capability | Who |
| --- | --- | --- |
| `askList.get` | `admin` | His own window on this computer, by the window's mark (`askWindowRefusal`); one of his own computers (the layout's fence, `mayReadLayout`). A thread's socket and a bare socket are refused. `watch` follows; the `askList` push carries only new events. |
| `askList.set` | `admin` | A registered peer link of one of his own computers. Never a window, a phone or a plain full key. |
| `askList.press` | `local` | His own window on a computer with his desktop: Still wrong, the words after it, reword, merge, delete, Drop and Keep. Every key is refused, his phone's and a full key's included, and so is a thread's socket, a bare socket and a computer's link. |
| `app.noteAsks` | `local` | The calling thread's own bridge token. A narrowed thread (a mail chat) has neither the tool nor the call. |

None of the three `askList` methods crosses a relayed lane. `askList.set`
rides the `shared` sync option. `askList` is a new host feature in hello.

### The door for capture

`askPointed(book, { words, said?, picture, thread?, place? })` in
`src/main/server/askList.ts`. It writes a `said` event by him with a
`pointed` picture and joins the line it repeats. The picture is an
`AskPicture`: `{ kind, host, picture, thumb?, width?, height? }`, a file
already kept in a thread's attachment folder on that host, which the page
reads with `attachment.read` as it reads a look's. Nothing calls the door
yet. Capture's build (`r7-capture-aim`) is to call it from the host.

### What I proved

- 14 tests of the fold (`src/shared/askList.test.ts`): a repeat joins, a
  shipped ask reopens, Still wrong goes back to its thread, merges and
  loops, deletion, any arrival order.
- 11 tests of the host (`askList.test.ts`): the tool records, joins, moves
  and lists; the presses; landing and release; the pointed door; a picture
  outside the thread's files, through a link, or that is no picture is
  refused; events last a restart.
- Over real sockets (`askList.server.test.ts`): a window watching gets only
  the new events; a press is refused to a bare local socket, a thread's
  socket and a read key, and taken from his window and his phone's key; a
  full key that is no computer of his can neither read nor merge.
- Three computers (`remote/askListSync.test.ts`): each records apart, all
  three agree after link-up, a press on one reaches the others as one
  event and is not sent back; sync off sends and takes nothing.
- The page (`store.test.ts`, `Asks.dom.test.tsx`): opens from the door,
  lists by release, gives the pane and focus back on Escape; Still wrong
  writes the press, sends the thread his message and opens the field;
  reword and delete go through the dialog; a push keeps the object of an
  ask it did not touch.
- The bridge's copy of the tool equals the shared text
  (`app-bridge.test.ts`), and the prompt budgets hold with it.
- Before the master's order to stop wide runs, both typechecks, all 32
  guard tests, the One Docket fence and the compiler ratchet passed once.
  Since then: the search field hidden on an empty list, docs, and a rebase
  onto `c6eed1780`, after which the ten test files this branch touches
  passed again (131 tests). **Typecheck and guards on the rebased tree:
  left to landing.**
- Pictures, from `bun scripts/ui-preview.ts`, under
  `docs/agents/asks-list-pictures/`: nine scenes at 1440 and 390, dark and
  light, named `<scene>-<theme>-<width>.png` (list, all, open, wrong, edit,
  burst, proposed, empty, loading, offline).

### What I did not prove

- **No live run.** An isolated dev instance on this Mac died in Vite's
  dependency step on work-kit's editor (`./pages` read as `pages.css`),
  before any code of this branch loaded. So the slot registered through
  `import.meta.glob`, the cover over the real pane and a real window's
  press are proved by tests alone.
- **Not on his real data.** The proof kit is on the box. The pictures are
  fixtures with made-up names.
- **A real landing and a real release.** `askLanded` and `askReleased` are
  tested as functions; their two call sites (index.ts `onLanded`, batch.ts
  after a release names its version) were read, not run end to end.
- **A real picture.** The page reads one through `LookPicture`; the
  pictures in the previews are drawn stand-ins.
- `src/main/server/work/harnesses.test.ts` fails one test on this Mac with
  and without this branch (a spawned bridge lists one tool fewer than the
  imported one). Not mine; I did not chase it.

### Decisions made while he was away

1. Events merged by union, not edited rows: no home host, and a Mac
   records with the box out of reach.
2. A sixth state, Landed, set by the host: it says why a finished ask is
   not on his screen yet.
3. The code says `askList` and `note_asks`: `ask` already means a thread's
   question card and the Mac bridge's permission asks. The page is Asks.
4. Asks is its own slot opened from Pages, as Away history is, not a
   route: the pane under it keeps its drafts and scroll.
5. Still wrong sends his message to the ask's thread from his window at
   the press. A thread out of reach is said in a toast; the ask is still
   reopened.
6. Still wrong stands at rest only on each workspace's newest release, and
   shows on hover or focus on older ones.
7. The look's "Fix…" fold under his message in a master's thread is not
   built: it would edit the shared transcript, which is not One Docket's.
   Reword, merge and delete live in the page's dialog.
8. `note_asks` is small. (Changed after review: see fix 7.)
9. The phone has no Asks screen. (Changed after review: its key no longer
   presses, fix 5.)
10. The workspace picker shows only when more than one workspace has asks,
    and opens on the workspace in front.
11. No live run on an isolated instance, after this Mac's dev server
    failed in work-kit: not this branch's fault, and not mine to fix here.
12. Two lines added to `CLAUDE.md` after master cut it to an 18,000-byte
    index: the reason for "add no bytes" (the old 40,000 limit) was gone.

### For the reviewer

- The first heading names the columns; the names are hidden from a screen
  reader, and each row reads its facts in order.
- `askReleased` ships only asks already `landed` by a thread the batch
  landed. An ask a thread moved straight to `review` and never landed
  through `merge_branch` stays where the thread left it.
- (Answered by the review: no key presses until the phone's plan.)

### Fixes after review

The Opus review scored the host 6 and the screens 8, and named eight
MUSTs. All eight are fixed. Rebased onto origin/master, where the window's
mark (`ownWindow`) already is, so no rebase onto `r7-only-your-window` was
needed. That build adds `ownerKey` for an isolated copy's owner; this
branch reaches the mark through `needClearRefusal`, so it takes that
build's rule as it lands, with no edit here.

The branch is now one commit: five commits each conflicted with master's
new reviews build in the same lines, so I squashed them on their base and
rebased once, onto `4def09734`. The push was forced (with lease).

Touched tests only, as ordered: 12 files, 170 tests, all pass on the
rebased tree. **Typecheck and guards: left to landing.** I did not
typecheck the fixes.

1. **A thread cannot forge "shipped".** `noteAsks` refuses `landed` and
   `shipped` from a thread ("the app marks landed and shipped itself") and
   will not move a shipped ask ("only the person reopens it"). `foldOne`
   takes those two states only from `by: 'host'` or `by: 'him'`, and
   ignores any thread event on a shipped ask, so a crafted event counts
   for nothing. A thread's `dropped` is a proposal (`ask.proposal`): the
   ask keeps its state, leads Not out yet, and only his **Drop** makes it
   so. **Keep**, or saying it again, clears it. `release` is gone from a
   thread's move.
2. **Moves and joins stay in the caller's workspace.** Ids resolve only
   among asks whose place key is the caller's; any other is "no ask X
   here".
3. **The cap never drops his presses.** One thread writes 240 events an
   hour at most and threads together 16,000 of 20,000 (`threadRefusal`).
   `take` never refuses for room: past the cap the closed lines (shipped,
   dropped) longest quiet go, never the newest. `pressAsk` throws "That
   could not be saved on this computer. Nothing changed." when nothing was
   written, and his window says it. Proved on a full book of 20,000.
4. **Delete against merge agrees.** A deleted ask merges nothing and is no
   ask to merge into (`askRoots`); `foldOne` ends a line only on that
   line's own deletion; deleting a line deletes every ask merged into it.
   `keptAskEvents` is the one keeping rule, inside `foldAsks`, and reads
   the events alone and no clock, so every computer keeps the same ones;
   `take` refuses any event it would drop, and no event dated more than a
   day ahead. Proved with three computers that delete and merge apart.
5. **A press only from his window.** `askWindowRefusal`: a local principal
   that carries the window's mark, on a computer with his desktop. Every
   remote key is refused. `askList.press` is now a `local` method. Proved
   over sockets: a bare socket, a thread's socket, a wrong word, a read
   key, his phone's key and a full key are all refused.
6. **A read only from his window.** `askList.get` on a local socket needs
   the same mark; a remote caller still passes the layout reader's rule.
   Proved over sockets for a thread's socket and a bare one.
7. **`note_asks` is for masters and chats that may pin.** It moved into
   the bridge's `BATCH_TOOLS`. No bridge budget differs from master's:
   the plain two no longer hold the tool, and the master's two fit with
   it as master's caps now stand (37,557 of 37,888 and 46,251 of 46,592,
   after master's own reviews tools). `claude.appTools` is 23,040, from
   the measured 22,563: a Claude thread that is no master carries the
   tool's name alone (`claude.appTools.loaded` is unchanged at 4,419).
8. **A row's name says its facts in order** (`askName`): his words, the
   state, "in <release>" when shipped, the count when said more than once.
   The words, mark and count the row shows are `aria-hidden`.

New on the page for fix 1: a proposed row's second line ("A thread says
drop it" and the reason), and Drop and Keep in the opened ask. Pictures:
`proposed-*` in `docs/agents/asks-list-pictures/`; all 40 were shot again.

Decisions made in this round:

13. A thread's drop is a proposal he answers with Drop or Keep in the
    opened ask, rather than a thread being refused `dropped` outright: a
    thread that knows he reversed himself can still say so.
14. The keeping rule reads no clock ("now" is the newest event), so two
    computers with different clocks still keep the same events. An event
    dated over a day ahead is not taken, so one bad clock cannot age the
    list.
15. Past the cap whole lines go, closed ones first. The newest line never
    goes, even alone over the cap.
16. Deleting a line deletes every ask merged into it.
17. A Claude thread that is no master keeps `note_asks` by name (tool
    search), as the review's budget note allows; on the bridge only
    masters and pin-able chats list it. A build thread on Codex, Muse or
    Antigravity therefore cannot move its own ask: its master does, or
    the host does at landing.
18. No bridge budget is raised, though the review allowed the master's
    two: the measured lists fit master's caps, with about 330 bytes to
    spare on each.

### Fixes after the second look

The second look scored 9 and 9: it may land. Its three small fixes and
the five small screen SHOULDs of the first look are done. Rebased onto
origin/master `0ede5ae89` (trains 1 and 2); master's `CLAUDE.md` taken,
with the Asks lines kept, since its test asks that every docs/agents file
be linked once. Touched tests only, with `/opt/homebrew/bin/node`: 12
files, 172 tests, all pass. **Typecheck and guards: left to landing.**

1. **The proposal's words.** It names the thread and puts a colon before
   the reason on a row ("Catalog polish says drop it: On Dec 17 you…");
   in the opened ask the reason has its own line under it
   (`proposalWords`). "A thread" stands in where the thread has no name.
2. **Deletions are kept for good.** In `keptAskEvents` a deletion counts
   toward neither the cap nor the year and is never trimmed, so no
   computer that was away can bring a deleted ask back. Tested on a full
   book of 20,000 and past the year.
3. **A day-ahead event is logged.** `take` names where the events came
   from (the link's computer, from the sync and from `askList.set`) and
   logs `[asks] refused N events from <computer> dated H hours ahead of
   this computer's clock; one of the two clocks is wrong`, once per
   source per run. Tested.

The first look's screen SHOULDs, done:

4. Still wrong keeps its press under 520px, at the end of a row's second
   line.
5. A release's day is said once: on its heading, no longer again in the
   jump list.
6. "Asked again 5" beside the page's name is now **Said more than once**,
   a filter beside the search at the head's end, with no count.
7. The bones are the loaded list's shape: its heading on the same columns,
   then four sample rows.
8. A thread's score reads "Score: 9 of 10, by its thread", no longer
   "Review", since nothing of the app's review stands behind it.

Also: a shipped row is no longer given the clock, so a minute's tick
draws none of them again. No test counts that yet.

Bridge budgets, measured on the rebased tree (master's lists grew):
`bridge.tools.master` 37,421 of 37,888 and `.master.macAndAddons` 46,115
of 46,592, with `note_asks` in them; the plain lists 29,923 and 38,617 do
not hold it. `claude.appTools` 22,470 of 23,040. No budget changed in this
round.

Left, as SHOULDs for later:

- A computer whose clock runs ahead (by less than a day) can still order
  its events after a later Still wrong made elsewhere.
- Every link-up sends the whole list both ways; a digest first would send
  only what the other lacks.
- An ask whose thread is not in a batch is landed by `merge_branch`, but
  nothing ships it: only a batch's release names a version.
- No test counts redraws on a push.
- The jump list is not in the bones, so it appears when the list loads.

Pictures: all 40 shot again (the head, the proposal's words, the score
and the bones changed), in the last commit alone.

### Fixes for the train

The train left the branch out: `app-bridge.test.ts` called the test's own
`listedTools` type with ten arguments where it takes nine. The call now
passes nine. Rebased onto origin/master `b66e21d27`, where two things
master landed since needed the branch to follow them:

- The local door (`localCaller.ts`) now answers a socket that is not his
  window before the list's own check does, so `askList.server.test.ts`
  expects its words (`notHisWords('askList.get')`, `…('askList.press')`)
  from a bare socket and a thread's socket.
- Master's lists grew, so the three master budgets go up 1 KiB each for
  `note_asks`: `claude.appTools.master` 38,912 (measured 38,620),
  `bridge.tools.master` 38,912 (38,364), `bridge.tools.master.macAndAddons`
  47,616 (47,058). The others hold: `claude.appTools` 22,470 of 23,040,
  `bridge.tools` 29,923 of 31,232, `bridge.tools.macAndAddons` 38,617 of
  39,936.

- Master's `CLAUDE.md` grew to within 44 bytes of its 18,000, too few for
  two links. The hand-off left `asks-list-handoff.md` to become this
  section, and the index links `asks-list.md` alone, after the 524 pilot.

One typecheck on the final tip (`bun run typecheck`, under the two-at-a-time
lock): clean. The touched tests pass again: 12 files, 172 tests.
