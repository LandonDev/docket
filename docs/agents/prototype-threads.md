# Prototype threads

A prototype thread shows the person several looks of one thing so he can
pick one. It ends differently from every other thread: it shows, it does
not land. He used chats for this (75 root threads named mock, prototype,
variant or concept, 48 of them chats, most started by masters); the type
gives that work its own rules, its own view and a state a master's board
can read.

## The type

- `prototype` is a `ThreadTypeSchema` value (src/shared/domain.ts). A Work
  thread may be one and start one (`WORK_THREAD_TYPES`, work/scope.ts): a
  job has no repo, so its looks are pages and pictures in its folder, and
  its pick starts a Work build (work-scope.md "Types").
- It is offered wherever a type is: `app_start_thread` on Claude and on
  the bridge (scripts/app-mcp-bridge.mjs, whose enum the test holds to the
  schema), the remote `start_session`, the draft row's switch beside Chat
  and Master (`DRAFT_CHOICES`, surfaces/threads/threadTypes.ts), the board's
  Add thread, the thread menu's Type. Its glyph is `GalleryHorizontal`, its
  word "Prototype", its tint `type-prototype` (docs/DESIGN.md "Type
  tints").
- The phone names it (glyph, word, hint, tint; `gen:swift`,
  `gen:ios-tokens`) and frames it with Looks and Chat (docs/IOS-DESIGN.md
  "Prototype: the looks are the hero", docs/agents/ios-client.md "A
  prototype's looks").

## What the thread is told

`threadPreamble` (src/main/server/threads.ts), in its first message. Its
head says nothing from the thread lands, and that the house rules on
landing, tests and docs are for the build, not for looks (a project's
preamble reaches a prototype too, and would have it test and document
looks that never land):

1. **The design system first.** `designSystemNote(session, designSystem)`
   says it. Where the workspace names one (below, "The design system"), it
   is `designSystemWords`: the library, its docs (the first two) and
   add-on, the preview command, and the sizes and themes each look must
   hold at. Where it names none, where to find it: the repo's own docs (a
   docs/DESIGN.md, a components README, a tokens file) and any add-on that
   serves the component library (Kobra, HeroUI). Every look is built from
   the library's components and tokens; a look that hand-rolls a component
   the library has is wrong.
2. **Several looks, real code by default**, on one scratch branch in its
   own git worktree, never in the project's checkout. Mock pictures only
   when the brief asks for mocks or the repo cannot run the thing.
3. **Live first, a picture second.** Where the repo has a dev server or a
   preview command, the thread runs it from the worktree, gives each look
   an address and leaves the server running when it stops (from another
   computer Open live is held once the server is gone); it takes a picture
   of each look as well.
   A dev server a thread opens is already a `port` row that reaches his
   Mac (docs/agents/linux-agent-host.md "Dev servers"). Where the repo has
   none, pictures alone: a screenshot file, or the page itself as
   `pin_look`'s `html` (`html_preview` shows a page and writes no file).
4. **Pin each look** with `pin_look`, in rounds that stay. The tool's own
   words carry its fields; the message does not repeat them.
5. **Stop and say** how the looks differ and which it would pick. It
   never merges, pushes or opens a PR. On his word ("build B") it calls
   `build_look`; it does not build the pick itself, and the host refuses
   the call until he has written in the thread (below, "Pick, then
   build").
6. **No review unasked.** `/sol-loop` and `/council` run only when the
   brief or the master's rules ask for one.

On Claude the system prompt's line is `prototypeSpawnPrompt`
(orchestration.ts): the thread builds the looks itself and may spawn one
implementer per look with `useWorktree: false`, each given the scratch
worktree's path and files of its own there (a default spawn would cut each
a worktree of the project's checkout, off the scratch branch); the thread
alone commits. Both texts are budgeted (`claude.prototype`,
`firstMessage.codex.prototype`, src/shared/promptBudget.ts).

`merge_branch` refuses a prototype thread, and any subagent under one, in
one line (`PROTOTYPE_NO_MERGE`, src/shared/review.ts) before any landing
starts. The rule is `landsNothing` (src/main/server/landsNothing.ts): a
prototype, a subagent under one, and a subagent another host spawned from
under one. That last child's parent has no row on its host, so the spawn
says it (`thread.spawn`'s `noMerge`, crossHostAgents.ts), the receiving
host keeps a mark by the child's id (`nomerge:<id>`,
remote/crossHostThreads.ts), and a spawn from that child to a third host
carries the word on.

## The design system

A workspace's design system is one setting on its row
(`workspaces.design_system`, JSON; `WorkspaceMeta.designSystem`;
src/shared/designSystem.ts): the library's name, the docs paths that
describe it (six at most), the add-on that serves it, the preview command,
and the sizes and themes a look is shown at (a desktop and a phone, light
and dark, when it names none). He set it by hand in brief after brief;
this keeps it.

- **Written** with `workspace.setDesignSystem` (admin), null to clear.
  `cleanDesignSystem` trims it and refuses in words what it cannot keep (no
  name, a path with `..`, a size out of range). A linked code workspace's
  is written on its settings home first and followed from there, as its
  name is (docs/agents/one-project-across-hosts.md); a Work workspace's
  stays on its host.
- **Filled** with `workspace.detectDesignSystem` (read, writes nothing):
  `repoFacts` (src/main/server/designSystemDetect.ts) reads package.json
  and components.json (512 KiB each), which design docs and lockfiles
  exist, and one search for a `components/README.md` up to five folders
  down (no link, dot-folder, node_modules or build output), never past a
  link out of the folder; `detectDesignSystem` reads the library from the
  packages (a registry named in components.json over its base: "Kobra on
  Base UI"), the preview script by the lockfile's runner, and the add-on
  where this host serves one by that name. This repo reads as Kobra on
  Base UI, docs/DESIGN.md and src/renderer/src/components/README.md, the
  kobra add-on, `bun run ui:preview`.
- **Read** by a prototype's first message (above) and by a code
  implementation thread's: one line, `designSystemPointer`, after its
  opening (sessions.ts passes the thread's workspace's setting to
  `threadPreamble`; a subagent's preamble stays null). With none set, both
  messages are the same bytes as before. The budgets hold with this repo's
  setting and with one at every cap (promptBudget.test.ts): the pointer
  line is 320 bytes at most (`DS_POINTER_MAX`), and a setting too long for
  it gives way from its end, the second path, then the preview command,
  then the add-on; the library's name and its first path always stand.

## Looks

A look is a title (60 characters at most), one line on what sets it apart
(140), a picture, a live address, or both, and the scratch branch its code
is on (`LookSchema`, src/shared/looks.ts). It shows beside the thread's
chat (the view, below).

- **`pin_look`** (`Looks.pin`, src/main/server/looks.ts) is listed to a
  prototype root thread alone: on Claude by `isPrototype` in `appToolsMcp`,
  on the bridge by `TEMP_CODE_PROTOTYPE` (`PROTOTYPE_TOOLS`), fixed at
  spawn (a retype reboots the harness). A chat or a subagent that calls it
  is refused with what to do instead.
- The picture must be an absolute path to a png, jpg, webp or gif of at
  most 10 MiB, and its first bytes must be that kind of picture's
  (`isPicture`): the app keeps the file where a window may read it, so a
  name or a link alone does not pass. It must be the thread's own file
  (`ownFile`), judged where its links lead and by what the host recorded:
  in either folder its attachments sit in (`attachmentDirsOf`), in a
  worktree its ledger recorded it making (`ownWorktrees`, the `worktree`
  rows; a branch the pin names is no authority), or in its folder, though
  never in another thread's attachments nor in any checkout nested there
  (a `.git` on the way up, listed or not). Anything else is refused with
  where to save it, so a pin never copies what another thread or
  workspace kept. The file is opened once through taskLog.ts's
  `openChecked` (judged, opened without following a last link, and judged
  again where the open file really is), read bounded from that open file,
  and the bytes checked are the bytes kept. The copy is
  `<the thread's attachment folder>/looks/<id>-<rev>.<ext>` (the folder
  must be the thread's own and no link elsewhere), so the look outlives
  its scratch worktree and goes when the thread's attachments do, with a
  small copy beside it (`<id>-<rev>.thumb.png`, 480px on its longest edge,
  Electron's `nativeImage`; `electronScale`). Each pin writes names of its
  own: a replaced picture never shares a path with the one before it (a
  window keeps pictures by path), and the one before it stays on disk
  until the thread's attachments go, so a build that picked the look a
  moment earlier still reads the picture it named. It keeps the picture's
  size (`width`, `height`) where it could read it. A host that cannot
  scale shows the picture itself as the small one.
- **A page in place of a file.** `html` is the look as one self-contained
  HTML document (512,000 characters at most), for a thread with no dev
  server and no way to save a screenshot: the host draws it 1280px wide in
  `html_preview`'s window (`drawPage`, wired in index.ts) and keeps that
  PNG as the look's picture, checked and stored as a file's bytes are, and
  the page itself beside it (`page`, `<id>-<rev>.html`), which the build
  reads. A page taller than a capture holds (`LOOK_PAGE_MAX_HEIGHT`,
  4,000px) keeps its own height (`pageHeight`): the tool's answer, the
  build's brief and the stage ("Cut at 4,000px of 6,212px"; after "…, so
  this is its picture" where a live page did not load) say how much of it
  the picture shows.
  `picture` and `html` together are refused; a host with no window to draw
  in says to pass a file.
- **Rounds.** `round` is the round a look belongs to: the newest when
  left out, and the next number starts a round ("round 2 mocks": `round:
  2` on each of its looks, which starts it once). Earlier rounds stay; a
  number past the next is refused. A look pinned again under its title in
  the same round replaces the first and keeps its place and its id, with a
  revision of its own (`rev`): a pick names the revision he saw. A round holds 12
  looks, a thread 20 rounds. A look's letter is its place in its round (A,
  B, …): how he and the thread name it.
- Pins of one thread run one at a time (a harness may call the tool
  several times at once), each on the row the one before it wrote. A pin
  or a build that outlives its thread writes no row back.
- The branch holds for the looks that follow until the thread names
  another.
- The looks of a thread are one settings row, `looks:<sessionId>`
  (`looksRowKey`; `ThreadLooks`: the looks in the order pinned, and his
  picks in the order made, one a revision of a look). No table and no event type: the
  phone cannot decode an unknown event. The row goes when the thread is
  deleted.
- **His notes on a look.** `looks.note` (operate) keeps a note of his on a
  look, or on a point of it (`point`: fractions across and down, and what a
  live page says is there; the size and theme he had), in the row's
  `notes`, at once. A point is bound to the picture it was placed on
  (`rev`, the look's revision then): once the look is pinned again under
  its title it is no pin on the new picture (`pinsFor`, `pointHere`), and
  his message and a build's brief say it was "on the picture before it
  was pinned again" (`notePointWords`), and its muted line on the stage
  says "Earlier picture" (`noteFacts`). A point placed and not yet written
  on keeps its revision too: pinned again while he types, its pin goes from
  the new picture, his words stay, and the line over the field says
  "Earlier picture". The host keeps a point only with the revision it was
  placed on: one sent with none (an older window) is words alone, as is a
  point kept before points had a revision. `looks.notes.send` sends every unsent note as ONE
  message of his, each look named (`notesMessage`), on the thread's
  record or not at all (`deliverOnRecord`, forward.ts): the next turn of a
  thread at rest, a steer into an open turn. The host's queue lives in
  memory alone, so nothing of his notes is left in it: a paused thread is
  refused ("Resume it, then send the notes"), a steer the host could only
  queue is taken back out and refused ("send them again in a moment"),
  and an archived thread is refused, never brought back. The receipt is
  the thread's own log: the notes are stamped `sentAt` only when a row of
  his with those words, written after the send began, is read back from
  the store (`hisRowsOf`, `LooksDeps.hisRows`; the read lands what was
  waiting first). So a send that fails after its row is written counts as
  sent, and a second press never writes the words twice; one that answers
  well with no row does not; and a restart never leaves notes marked sent
  that no thread holds. The exact notes a send carries are held from its
  first line until it ends (`reserved`): Remove on one of them is refused
  until then, so a note he took back never goes. (The row and the stamp are two writes: a host that
  dies between them leaves the notes unsent with their message on the log,
  and a second press sends them again.) Two sends at once send once. `looks.note.remove` takes back an unsent
  note; a sent one stays. All three are his alone (`writtenByOwner`: his
  window, or a key of his own; never another key, never a thread). A thread keeps
  200 notes; at the cap the oldest sent one makes room, and with none sent
  a note is refused.
- **The Prototypes place** reads `looks.list` (read): the looks of every
  root prototype of a project on this host that has pinned one, archived
  ones included.
- **A thread with looks does not move to another host** (`moveBlocker`,
  sessions.ts): the row and the pictures are this host's and no move
  carries them. The thread menu's move rows are held with why ("its looks
  stay on the computer that pinned them", `threadBlocker` in
  lib/threadMove.ts, read by ThreadHostChip.tsx), and the host refuses it
  besides.
- Windows read them with `looks.get` (read) and follow the `looks` push,
  which every client gets; the renderer's copy is lib/looks.ts
  (`useLooks`), read again each time a view of the thread mounts and, for
  the threads on screen, when their host's link comes back. A picture is
  read with `attachment.read` through the lightbox's cache
  (`imageDataFor`, `useLookImage`): the small copy first, the picture
  itself in its place, and never the other way round; a read that failed
  while the host was away (the picture's own under a drawn small copy
  included) is made again when its link opens, and what came but is no
  picture reads as gone.

## Its state

`showingCount(thread, looks)` (src/shared/looks.ts) is the rule: the
newest round's count while the thread has stopped working and he has
picked none of that round. `showingWords(n)` says it: "Showing you 4
looks".

Stopped working is `looksAtWork` false: the thread is not queued, starting
or running, and it is not watching, with one exception. A thread told to
leave its dev server running ends its turn `watching` that task for good,
so a watch counts as work before any look is pinned, while a subagent of
the thread is still out (`background.agents`), and while it waits on any
background task that is not a shell task (a monitor, a workflow, a cron).
With looks pinned and only its preview left, it shows its looks, and its
batch does not wait on it. On the host its preview is the dev servers its
own shell calls opened, by an identity the host verified: the `callId` of
its live `port` rows whose call is sure (`callSure`, `call_sure`: the
call's own output named the port, or the listener writes the call's own
output file), never a call the poll or the sweep filed by a guess
(`previewCallsOf`, `Looks.held`, `LooksDoc.previews`). So a build or a
capture still running after its turn is work, and so is any task after a
restart that left no row naming it. A row filed under a guess takes the
call its proof names when that proof comes for the same listener (the
launcher printing the address after the poll found it). The batch, the board's
digest and the settle report read it so. A window holds no ledger and
reads every shell task as the preview (the rail's dot, the thread's own
state line).

The rail, a project's card and the Dock's count hold no looks, so they
read `watchesPreview` (the same rule without the pin): a root prototype
watching no more than shell tasks is settled there. Its row says no
"Watching", and its unread dot shows, which is his sign the looks are
ready (`unreadCanShow`, lib/threadStripModel.ts; `rowState`,
lib/sidebarRows.ts; lib/projectCardModel.ts; `groupOf`,
lib/threadGroups.ts).

- **The board digest** carries `looks` on a prototype's row
  (`BoardDigest.looks`, contract-batch.ts; boardDigest.ts): the newest
  round's count, up to four of its looks as small pictures, `showing`, and
  the title of the look he picked last once he has picked. A look pinned
  or picked pushes the row.
- **The master's board** (surfaces/threads/master/) files a row whose
  `looks.showing` is true under Needs you (`boardGroupOf`'s `showing`,
  boardModel.ts; the layout hears the flag move through the digests'
  facts, useMasterModel.ts), says "Pick a look" on its line in amber, with
  how many more are in the thread when the strip leaves some out ("Pick a
  look, 3 more in the thread"; `pickWords`, `boardLine`, rowBody.ts), and
  draws `LookStrip`
  (surfaces/threads/prototype/LookStrip.tsx) under the line
  (MasterRow.tsx). Once he has picked, the row sits under Landed and says
  "Picked <look>", its preview still running or not (`groupOf` reads
  `watchesPreview`).
- **Its settle report** to its master or starter names each look it is
  showing with its picture's path and live address (`prototypeLooksLines`,
  orchestration.ts), on a turn that ended idle and on one that ended
  watching its server, so a master asked to "send the pictures here" has
  them without opening the thread. It says he picks one in the thread: a
  board row has no press for a look.

## In a batch

A prototype never lands, so it is never one of the land step's threads
(`canLand`, batch.ts) and the gate and release never wait for a branch of
its own. Beyond that (`done`, `blockOf`, `archivable`):

- It holds the batch open only while it works (`looksAtWork`, above).
  One on another host is judged by its own host's word: that host's
  answer about it (`thread.list`, `CrossHostThreadState.prototype`,
  crossHostThreads.ts `prototypeOf`) carries its pins, whether it still
  works by that host's rule, how many looks it shows him, and the builds
  his picks started there; the master's host keeps them on its record
  (`RemoteChildRecord.prototype`). A full read that sends none (an older
  host) clears them, and a working status is work whatever was said
  before: only a watch asks its host's facts.
  Once it has stopped, whatever the reason (showing looks, watching the
  preview it left running, a question, failed, stopped, paused), the
  batch's end runs without it. A resume its host owes it (a usage limit or
  a cut turn that host brings back by itself: `resumesItself` here, the
  read's `resumes` there) is a wait, not a stop: the end waits until that
  host gives it up, and a failure left standing then is its own business.
- One no message has reached yet has not started: a thread is idle
  between its create and its first send, and the end does not run in that
  gap (`hasUserText`; the row and the `starting` status land together).
  One on another host the same, by its host's word (`kickoff` with no
  `briefIn`: no turn completed and no message arrived): a first turn that
  ran and ended without completing there (`briefIn`) has started, and is
  judged as above.
- It never blocks the end, cut mid-turn included: no "the batch cannot
  finish" for a prototype.
- Watching only its preview, it is no live thread of the batch
  (`liveChild`): the master's editing tools come back while the server
  runs.
- Archive done, its count and `then: archive-children` take a prototype
  only once it settled cleanly (idle, done or watching, with no failure)
  and shows no looks he has not picked from: one asking him a question,
  paused, failed or showing looks stays (`archivable`), and so does one his
  Stop ended before a turn completed: done for the batch, it is work he may
  pick up. A far one is taken only on its host's word
  (`FarPrototype.archivable`, by `prototypeRest`: the same rule, and no
  landing or resume owed), and
  stays where its host says nothing; Archive done's archive reaches its
  host with `atRest`, which applies that rule again when it arrives, so one
  that went back to work, paused or asked something since stays. With its
  host out of reach nothing is judged: it stays in the batch and no
  archive is owed. Archive all takes it.
- A batch of one prototype ends when the prototype stops ("nothing
  landed"), and opens again when his pick starts the build. A build his
  pick starts on the prototype's host when its master is on another is
  that owner's too (`carryOwner`, through `LooksDeps.onBuilt`): its host
  tells the master's host at once (`crossHost.child`), keeps that word
  (`crossHost.childrenOwed`) across a link drop and a restart and sends it
  again until it is answered, and the master's host records the build once
  beside the prototype in its batch (crossHostAgents.ts `child`,
  `recordBuild`; a read's `joinBuilds` the same), keeping its holder
  (`crossHost.holder`) so a settle naming the prototype reaches it. Its
  status lines and its landing are a known thread's from then on. The
  word owed is written before the owner mark, so a host that stops between
  the two leaves a build with no owner, which the recovery of its first
  message hands its owner again (`adoptBuild`), word and all. A far
  prototype Archive done took keeps its link to the batch, off the board
  (`crossHost.archivedStarter`; an archive whose reply was lost is read
  as taken at the next read, which says `archivedByBatch`), so a build he starts from it later (the
  Prototypes page) joins the batch the same way while its master is there.
  A recorded removal binds: a thread the master took out of the batch
  (`crossHost.left`) is put back by no implicit path — `recordBuild` (and
  so a read's `joinBuilds`) refuses a left id before it writes a member or
  a holder, and a replayed `crossHost.child` answers `known: false`, so
  its host keeps the build its own and the old batch holds no new landing
  for it. Only an explicit start or adoption naming the batch takes the
  removal back (`record`, `readopt`).
  Only the batch's own archive is read so: the far host marks a thread its
  owner's `thread.archive` archived (`crossHost.batchArchived`). The mark
  lives through the archive's own teardown — the registry stops the
  preview and publishes the idle settle while the archived bit is still
  false (`archiving` holds it) — and is marked committed once the archive
  lands; only his restore of a committed archive clears it (`onMeta`), so
  a lost reply is still read as the batch's archive at the next read. A
  far prototype he archives by hand says so in the read
  (`archivedByHand`): it stays a member and its pointer is kept (`byHand`
  on the record). THE SAVED MEMBERSHIP IS THE BATCH'S ONE ANSWER for
  landing, holds and which hosts to read: batch.ts `members` lists a
  `byHand` row too, so a held branch of a build he archived from the rail
  still lands at the end, and a batch whose only far member is shelved
  still reads its host at the end's checks and sees his restore. The flag
  decides only what the board shows (`get`), what Archive done picks
  (`archivable`, `archiveAll`) and whether the member's work holds or
  blocks the end (`memberDone`, `atWork`, `blockNow`), and whether a
  build with no hold and no recorded landing still counts as work to land
  (`landers`): one he tried and shelved unlanded is no lander by its type
  alone, so the gate and the release never run for it on the project's
  bare head; one with a hold or a recorded landing still counts and
  lands. A HAND ARCHIVE IS READ AT THE PRESS, NEVER TRUSTED FROM THE
  CACHE FOR AN ACT. A restore sends nothing to the owner (a settle is a
  model report, and one here woke the master): the owner's `byHand` cache
  changes only on a full read that carries archive state, never on a
  partial update (a wait's or settle's answer says nothing of the
  archive), and the board's display may lag a restore until the next full
  read — no act depends on that lag, and opening a board never starts a
  review (round 13 withdrew the board-read trigger: a finished board with
  its shelf offline sends no report and starts no work). CLEANUP NEVER
  DESTROYS WORK: removing a thread's worktree, on every route — Archive
  done, the fleet's cleanup, a Resources press — first asks
  `git status --porcelain` (threadResourcesRemove.ts), and a worktree
  with uncommitted changes is kept, as a branch with unique commits is;
  an archive that reached one thread too many then costs nothing he
  cannot restore. A BATCH ARCHIVE NEVER DELETES ANYTHING (round 15): the
  clean-up checkbox is gone from Archive done and Archive all on the
  desktop and the phone, round 14's `cleanup.guarded` hello feature with
  it, and the host ignores an older client's cleanup flag on
  `batch.archive` and `session.batch` both — a second thread settling
  between his count and the request, or a far thread's resources the
  request could never reach, cost nothing. A thread's worktrees,
  simulators and dev instances are removed only from its Resources, by
  name (`resources.remove` with ids; the thread's own archive-with-
  resources confirm, which lists each row, is that same door). Worktree
  removal itself is git's ordinary removal, never `--force`
  (threadResourcesRemove.ts): a tree with any ignored file that is not
  disposable build output (an ignored DIRECTORY named in
  `DISPOSABLE_IGNORED`: node_modules, .vite, out, dist, .turbo, .next,
  .cache; a regular file named `out` is somebody's file) is kept with its
  note — an ignored `.env.local` is the only copy of its setting. The read
  passes `--untracked-files=normal` so a host's `status.showUntrackedFiles`
  cannot hide them, and the box's relay drops an older client's cleanup
  flags before a batch archive reaches a Mac (`withoutCleanup`). Git's own refusal
  of a fresh edit is the same kept note. A kept worktree is a refusal
  with its note (round 14): the row stays live with "kept: it has
  changes", its pending request clears, and Resources shows the note and
  retries on his press once the work is saved
  (`ThreadResources.removeOne`). Archive
  done sends no id list (round 13 withdrew round 12's `sessionIds`: an
  older hop would silently drop it); the host's own at-press eligibility
  decides. It is the batch's whole-list act, so it lives in Batch actions
  alone — round 14 took it off the desktop selection bar and right-click
  menu (`SELECTION_ACTIONS`), round 15 off the phone's board selection
  (`SelectFoot.actions`): a press over a selection must never archive an
  eligible row outside it — and a thread
  no longer at rest stays, said as left. THE COUNT IS THE LIVE ELIGIBILITY LIST: the pushed `done`
  list governs ordinary rows, and the press-time read (`batch.done`,
  `doneNow`) answers only the shelved rows the board has not caught up
  with — `useFreshDone` keeps nothing the live list knew at the ask, and
  the phone's sheet merges the same way — so a stale answer never puts
  back an id the live list dropped (the phone's `doneRows(listed:)` on
  `BatchState.done`: an explicit empty list keeps Archive done
  disabled). The acts ask instead: Archive done's
  eligibility, when the board's menu opens (`batch.done`, `doneNow`,
  `useFreshDone`), and Archive all, at the press (`archiveAll`), each
  read the shelved rows with a side-effect-free peek (`peekBatch`): one
  plain `thread.list` of those rows, answered to the caller alone — no
  record update, no review, no recovery, and nothing pending resent,
  since cleanup must not start the thread he is clearing; a pending start
  is the archive call's to take out, with its tombstone. A row the peek
  says he restored is counted and archived by its fresh state
  (`archivableNow`); one still archived, or on a host out of reach, keeps
  its pointer and is left alone. A batch archive
  that still reaches a hand-archived row answers that he archived it by
  hand and leaves the pointer, so his restore brings it back to the
  board, as a local one does. An adoption that takes a removed thread
  back cancels the archive owed from its removal in two windows: one not
  yet sent is dropped with the removal (`record`), and one whose host
  read is still out is rechecked after that read (`retryArchives`). Once
  the archive call has reached its host, that host refuses adoption while
  the archive's own teardown runs (`archiving`, thread.adopt), so nothing
  is adopted out from under an archive that then lands; after it lands,
  adoption answers "it is archived", and his restore brings it back. With the batch gone (its master archived, deleted, or
  no longer a master) the answer is `known: false` and the far host takes
  the build out of the batch (`leaveBatch`), then takes back its owner
  mark, then drops the word owed: a host that stops between any two keeps
  the word, and the same answer at the retry finishes the rest. A build
  made where the master is held joins no gone batch to begin with
  (`batchMembershipOf`, `batchGone`): a master with no row here is gone,
  and an inherited master id is kept only where this host holds that
  master live, or the starter has a recorded owner on another host that
  answers for it. A gone batch holds no landing (`liveRow`).

## Pick, then build

"Build this" on a look (`looks.build`, operate) and the thread's own
`build_look` both run `Looks.build`:

- It starts an implementation thread in the prototype's project, titled
  "Build <look>", in the prototype's batch when it has one
  (`batchMembershipOf`), started by the prototype. It runs on the
  implementer row of the recipe its master holds, where the master names
  one this host serves (docs/agents/master-threads.md "The master's
  standing rules"), else on the prototype's own model, effort and context
  window (`buildRunOf`).
- **Access.** His press starts a new thread of his: no access is named, so
  the host gives his New threads set's (a paired key without approve is
  held to its ceiling). The thread's own call starts an agent's child: the
  prototype's access and no more (docs/agents/new-thread-access.md).
- **Its first message** (`buildBrief`) names the look, its letter and
  round, what sets it apart, the scratch branch ("a prototype and never
  merges: read it, take what is right from it", and "beside the other
  looks: take this one's alone" where other looks share the branch), the
  picture's path and the live address, then his notes on that look, sent
  or not ("His notes on this look:", one `>` line each with where it
  points), then what he wrote in the prototype
  thread after its first message, oldest first (`hisNotesOf`: his own rows
  only, picked in the store's query before its limit and read from the
  thread's end, the newest 12, so neither a long thread nor a long run of
  reports hides his latest word), then what he said with the pick. The prototype thread and the look's picture ride
  along as attachments.
- The pick is kept on the row (`picks`: the look, its revision, the build
  thread and who started it, `by`: him or the thread; one a revision),
  written on the build's first durable row (startWith's `before`), before
  its message goes. The build's id is chosen first and kept with its first
  message and attachments (`lookBuild:<id>`) before its row exists, until
  that message is on its log: a host that exits after the row, before or
  after the pick, leaves what the next press or boot (`finishBuild`)
  needs to store the original brief once, and a press finds a build of
  that picture still owed its message (`owedBuild`) and finishes it, never
  starting another. Before either first send, the same step
  (`adoptBuild`) makes the build its look's pick, replacing one of an
  archived or gone build, and hands a far owner's build its owner. A start
  that made no row owes nothing. A look already picked answers its own build while that
  thread is not archived, whatever he has picked since; two presses at
  once on one look start one build, and a press on another look while a
  build starts is refused until it has started; so is one on another
  picture of the same look (the build in flight is matched by id and
  revision).
- **The pick is of the picture he saw.** His press sends the revision on
  his screen (`looks.build`'s `rev`), on the desktop and the phone (its
  confirm holds the picture he pressed on); one pinned over since is
  refused, and so is a press that names none. The phone sends nothing when
  the push swapped the picture while its confirm was up, says the look was
  pinned again (`LookRules.changed`), and reads the looks again after any
  answer. A look pinned again is a
  picture he has not picked: `pickOf` matches the revision exactly, and a
  build of it is a pick of its own beside the earlier one, which stays
  named. A row from before revisions gives each look a lasting one
  (`legacy-<at>`) and its picks their look's (`withRevisions`).
- **A second look he picks is a second build.** The first build runs on,
  its look keeps its edge and Open build, and no press on either starts a
  duplicate. A look whose build was archived may be built again; that
  replaces its own pick.
- **The press is his** (`pressRefusal`): `looks.build` from a thread on
  the local socket (a shell's tc-local) is refused. A thread picks through
  its own `build_look`, which answers for the calling thread alone, and
  only on his own word submitted after the look as it stands was pinned
  (`spokeSince`): the host keeps, per prototype, when he last wrote in it
  or answered its card himself, once it was taken (`Looks.heard`,
  `looksHeard:<id>`): a row of his as it lands on the log, at the time he
  submitted it (a queued message's row carries its queue time,
  `submittedAt`), and an answer its card settled (`session.answer`). So a
  message he queued before the pin, one he took back, and an answer a card
  declined are no pick. A forward (Send now on a queued forward that
  answers a card included: it stays a forward), the notes message the
  host writes from his notes, a dismissed card and a master's or thread's
  message grant nothing, and the host keeps when, never what.
  Before that it is refused, in words that say to show the looks and wait,
  so a thread never builds its own recommendation. The build's brief says
  who started it.
- **The master is told** which look was picked and by whom ("he picked",
  or "the prototype thread started the build … after a message of his"),
  by a `<subagent-report>` to the prototype's master, else to whoever
  started it. It never says the other looks lost: a second pick's report
  names the earlier builds that still stand and who started each ("he
  picked …", "the thread started … on his word"), "until he says
  otherwise".

## The view

`PrototypeView` (surfaces/threads/PrototypeView.tsx; docs/LAYOUT.md
"Prototype — the looks") on the board | chat recipe, with its parts under
surfaces/threads/prototype/:

- `RoundsGrid`: the looks as tiles, round by round, the newest open and
  the earlier ones folded under their own line. The thread's board and the
  Prototypes place both draw it.
- `LookParts`: a look's frame, its caption, Build this and Open live, the
  same wherever a look is drawn.
- `LookStage`: one look at full size, or two to four side by side
  (`COMPARE_MAX`), with the size and theme switches, the strip, ← and →.
  In Compare a look's caption keeps to its frame's width as drawn, never
  under 192px (`CompareLook`), so a portrait look's Build this sits over
  its picture. In a header under 30rem the Compare toggle is its glyph.
- Build this, or Open build while the build of the picture he picked is
  there and not archived; a build archived or deleted leaves Build this,
  which starts a fresh one (`BuildPress`; the phone's `LookRules.press`
  the same).
- `LiveFrame`: a look's own page in a fenced frame (below).
- `LookNotes`: his notes on a look, the field, the pins, and `NotesPress`
  (the same behind one glyph where there is no room).
- The pure rules: `prototypeBoard.ts` (the state line, compare),
  `stageModel.ts` (the board's mode, a step, the address a theme asks for,
  a look's and a round's facts, which pins a frame draws), `placeModel.ts`
  (the Prototypes place's rows).

The sizes and themes are the workspace's design system's
(`lookSizesOf`, `lookThemesOf`: a desktop and a phone, light and dark,
where it names none), read from the window's own workspace list.
`ui:preview` pages with fixture looks are PrototypeView.preview.tsx
(`PrototypeShowing`, `PrototypeCompare`, `PrototypeRounds`,
`PrototypeBuilding`, `PrototypeNarrow`, `BoardRowLooks`, `PrototypeStage`,
`PrototypeStagePhone`, `PrototypeStageOff`, `PrototypeCompareLive`,
`PrototypeStageInView`, `PrototypesPlace`); a stand-in host
(`setLiveHost`) draws a look's "page" there, since a static page holds no
guest.

A look's live address opens in the browser where it runs here
(`lookOpenUrl`, lib/looks.ts) only while its host holds a live `port` row
at that number filed under the look's own thread, the endpoint the fence
grants: as written on the thread's own host, and from another through the
forward this Mac holds now (lib/portForwards.ts: the host connected and
forwarding, the forward bound), never the number a row last heard. The
press is held ("Not reachable from here") while none stands: the server
stopped, the number is another thread's, the link dropped, or this
computer does not forward it; the web window holds it always. A public
address opens as written. A loopback one is asked of main at the address
this computer opens (a forward's number here), live at its own thread's
endpoint as a ticket reads it (`look-live:reachable`, `lookReachable`):
where it is not the press opens nothing and holds a moment, then is his
to try again.

## Live looks

On the stage a look with an address is the page itself, running, in a
`<webview>` guest (`LiveFrame`). The page is code a thread wrote minutes
ago, so the guest is fenced as a live Office file's is
(docs/agents/work-office-live.md "The fence"), and tighter: it reaches
its own dev server and nothing else. The fence is src/main/lookLive.ts,
on the one gate every window's guests pass (`attachLiveFence`,
officeLive.ts):

- **A ticket.** The window's own top frame asks `look-live:ticket` with
  the address, the theme's scheme and the look's thread (`window.tcLook`,
  the preload); a frame inside the window can hold none. A ticket is good
  once, for 10 s, for that exact address and session, and is answered only
  once its session is held to its origin (below).
- **Only its own thread's dev server, and only its listener.** The address
  must be http(s) on this computer's loopback with no sign-in in it
  (`lookAddress`), at an endpoint `lookPorts` holds for the look's thread
  (src/main/server/lookPorts.ts, set by the server at boot). An endpoint
  is one of two things. A live `port` row of this host filed under that
  thread, **whose own process is the one listening on the port now**: the
  row alone vouches for nothing, so the host's listeners are read (`ss`,
  `lsof`, the scan threadPorts.ts shares) at each ticket, and a port where
  any other process answers on that loopback address is no endpoint
  (`rowHost`; a server's own workers under its process share its socket).
  Or a port this Mac forwards for that thread from another host
  (`MacPortForwards.held`): the app's own socket on 127.0.0.1, the forward
  for as long as it is bound. `lookPortsOf` leaves the app's own listeners
  out by number (its local server, its gateway, its remote listener),
  whatever a row says, and the dev renderer's port is refused by name,
  since the local server trusts that origin. Another thread's server on
  the same number gets no ticket. Any other address keeps Open live in
  the browser. So the frame reaches a box thread's look through the Mac's
  forward of its port, as the browser does.
- **A literal address.** The frame goes to the address the listener
  answers on, `127.0.0.1` or `[::1]`, whatever name the look's address
  used (`grantFor` rewrites it): `localhost` could resolve to another
  listener on the same number, and would ask the resolver.
- **The grant is the listener's, not the number's.** Each endpoint comes
  with the row or forward and the process that vouch for it
  (`LookPort.key`, `row-<id>-<pid>` or `fwd-<id>-<port>`), and a session
  is one of those at one address (`look-live-<port>-<key>-<v4|v6>`,
  `lookPartition`), in memory alone. A server that later takes the number
  is another process: another session, with none of the first one's
  cookies or workers. While a guest lives the endpoints are read again
  every two seconds (`LOOK_REVOKE_MS`, `sweepGrants`; the listeners with
  them where a guest runs at a row of this host); once its listener is
  gone, restarted as another process, or joined on the number by a
  stranger, the guest is closed and its session cut off as a withdrawal
  does (`cutOff`: requests refused, the dead proxy, connections closed,
  then its storage cleared, one promise for the whole cut), so a worker
  that outlives the guest
  reaches nothing, and the view falls back to the picture with Try again.
  Every session a grant made is followed this way from the grant on,
  guest or not: one no guest has used for a whole sweep is cut off too (a
  ticket asked again makes it anew). A session has one cut in flight at a
  time (`cutting`, `cutOf`): a cut stays pending until every step, the
  storage clear included, has confirmed; a sweep that passes while one is
  pending joins it, and only a cut that settled with a failure is begun
  again. One in flight past `LOOK_CUT_STALL_MS` has stalled (an Electron
  call that never answers) and counts as failed: the next sweep or
  release begins a fresh cut, and the old one, settling at last, is
  ignored. A forward's release joins that same cut and begins the retry
  where it failed, before the number goes; a release that times out
  answers no and leaves the cut tracked, so the next release joins it
  instead of starting another. A LIVE LOOK'S SESSION IS NEVER REUSED ONCE
  A CUT BEGINS: a ticket for an endpoint whose partition a cut has
  touched (`cutEver`) is issued on a fresh one (`freshPartition`,
  `-g<n>`), granted at once — no reopen waits on an old cut, so the idle
  sweep has nothing of his to evict, and a stalled cut's late work (an
  Electron call answering after the stall bound) only ever reaches its
  own old session, never the reopened look. The old partition stays
  tracked in `cutting` until its cut finishes, for the forward's
  withdrawal. A
  ticket whose endpoint went before the attach is no ticket. A scan that
  fails leaves no row standing.
- **A forward's number is never let go under a look.** The Mac's end of
  a forward is the app's own socket, and once it closes anything on the
  Mac may take the number. So before `MacPortForwards` closes a forward's
  listener (the host stopped offering the port, the link dropped, the
  switch went off) it marks the forward as leaving: it is out of `held`,
  so no new ticket names it, it takes no new connection, and its streams
  end. Then it awaits `deps.release` (`withdrawLookEndpoint` in
  lookPorts.ts, `withdrawLook` in lookLive.ts), which answers whether
  every look session at that forward is CONFIRMED cut off: its requests
  refused and its guests closed at once, then its proxy set to the dead
  proxy with no way through, the config reloaded, its open connections
  closed and its storage cleared (which ends a service worker), each
  awaited. Only on a yes is the listener closed. A step that fails, or
  does not come back in three seconds (`LOOK_WITHDRAW_MS`), is a no: the
  Mac keeps the number bound, answering nothing (`reserved`), so nothing
  else on the Mac can take it, and asks again every five seconds
  (`RESERVE_RETRY_MS`) until it is a yes or the app closes. The same
  forward offered again meanwhile takes another number.
- **Two layers hold the guest to its origin.** The session's proxy sends
  everything to a proxy that does not exist (`LOOK_DEAD_PROXY`, a name
  under `.invalid`) but for that one address and port, with Chromium's own
  loopback bypass taken away (`<-loopback>`, `lookProxy`): this covers
  what no request hook sees, a shared or service worker's WebSocket,
  WebTransport and WebRTC's TCP among them. Over it, every request the
  hook does see is cancelled unless it is that origin's
  (`lookRequestAllowed`; `data:`, `blob:` and `about:` pass). So a look
  loads nothing from the web: a font or script from a CDN does not arrive,
  which is a look's own fault to fix. Another name for this computer
  (`localhost` for a look at `127.0.0.1`) is another origin and is
  refused too.
- **The resolver hears nothing from a look.** Its own address is a
  literal. A request for any name goes to the dead proxy, a SOCKS5 proxy,
  which is asked for the name itself, so only the proxy's own `.invalid`
  name is ever looked up. The one way a page has to ask the resolver past
  the proxy is `<link rel="dns-prefetch">`, and that is off for every page
  of the app: src/main/index.ts sets Chromium's `blink-settings` switch to
  `LOOK_BLINK_SETTINGS` (`dnsPrefetchingEnabled=false`). It is a hint for
  speed, nothing of the app's own needs it, and a page cannot turn a
  Blink setting back on. The real-window proof reads Chromium's net log
  for the resolver's own events: before the switch a `dns-prefetch` link
  in the page, in a frame of its own document, in a frame it wrote and in
  a page the parser read was each looked up; an anchor (with
  `x-dns-prefetch-control: on`), a preconnect, a fetch, an image and a
  WebSocket never were.
- **Nothing else opens from it.** No permission, no download, no new
  window, no guest of its own, and its frame never leaves its origin
  (`lookNavigationAllowed`).
- **No file of his reaches a look.** The guest's debugger is held for as
  long as it lives (`holdGuest`) and takes every file chooser before it
  opens (`Page.setInterceptFileChooserDialog`): that is the browser's own
  gate, so it holds for an input in a frame or a closed shadow tree, where
  no script of ours sees the press. None is answered; main logs each one.
  A guest whose debugger cannot be held, or is taken from it, is closed.
  The page's own picker calls (`showOpenFilePicker` and its kin) do not
  exist in a look (`LOOK_OFF_FEATURES`, Blink's `FileSystemAccessLocal`
  off for the guest), and the preload refuses them by name besides
  (`refuseFilePickers`), stops a press on a file input it can see, and
  refuses a dropped file, in every frame of the page.
- **At attach** every preload the page named goes, and the guest is
  sandboxed and isolated with no Node (`hardenLookAttach`). The session's
  one preload (src/preload/lookLive.ts, rules in src/shared/lookPage.ts)
  runs in every frame (`nodeIntegrationInSubFrames`, which with a sandbox
  and no Node means only that) and exposes nothing to the page: in the
  top frame it tells the view how far a scroller has gone (`look:scroll`),
  moves the page when a look beside it scrolls (`look:scroll-to`), and
  says what stands at a point he pressed (`look:what`: the tag, its label
  or first words).
- **The theme** is the page's `prefers-color-scheme`, set by the
  debugger's own emulation on the guest, so no code runs in the page to
  switch it. Main sets the one the ticket asked for at attach, and the
  view sets it again by the guest's own id once it is ready
  (`look-live:scheme`, the window's own guest alone). A theme that names
  a `query` ("theme=dark") is asked for in the address too
  (`themedAddress`), which loads the page again.
- **The size** is the frame: the page is laid out at the size's own
  pixels and scaled to its place, never larger than itself.

When the ticket is refused, the load fails or does not finish in 20 s
(`LIVE_LOAD_MS`), or the guest is closed, the look is its picture and one
line says why ("Its page didn't load", "Not running live here"), with
Try again. The web window has no guest and shows pictures.

What the fence does not hold:

- A renderer that is itself broken into (a Chromium bug) is past every
  rule here that the renderer keeps, as in any window.
- **Another listener on the thread's own host, at the same number.** The
  grant is checked against the listener when the ticket is asked and every
  two seconds after; between two reads a connection is checked by address
  and port alone. If the server stops and another process takes the number
  inside that time, the open frame can reach it until the next read closes
  it. And a look viewed on the Mac through a forward runs at the Mac's own
  socket, which is certain and is never let go under it, but the far end is the host dialing its own
  loopback by the row's number (remote/portForward.ts; docs/box.md "Dev
  servers on the box") until the row ends. In both cases what the page
  could reach is a loopback port on the computer its own thread runs on,
  where that thread's shell already reaches every loopback port: the page
  gains nothing its author lacks. What the fence keeps from a look is the
  computer he views it on and the app itself (the local server, the
  gateway, the bridge, his files, the web, the resolver), and those hold.
  Closing it would take a relay in main that checks the listener on every
  connection, and the same check at a forward's far end.

## The Prototypes place

`PrototypesView` (surfaces/PrototypesView.tsx; docs/LAYOUT.md
"Prototypes"), a page for one project (`shell.prototypesView`, its own
lazy chunk), opened from a prototype's header and from its thread menu on
any surface (Prototypes, `threadMenuRows`), and from the title bar's ⋯
menu on any code thread of the project (`ThreadMenu`'s `onPrototypes`). The threads are the
window's own (the session store: root prototypes of the project, and of
its copies linked across hosts); their looks are one `looks.list` a host
that holds a copy, kept in the same store a thread's view reads
(`loadProjectLooks`, `looksHeld`, `useLooksVersion`), so the `looks` push
keeps the page current. `placeRows` lists the threads that have pinned a
look, the one with the newest look first; archived prototypes are asked
of each computer (`session.list {archived, projectId}`), since the
window's own list holds none. A press on a look opens its
thread with that look on the stage (`requestLookStage`: the thread's view
takes it as it mounts, or at once when it is already drawn behind the page;
a request no view took within ten seconds is dropped). Build this, Open build and the notes work there as in the thread, each
thread's own Send notes at the end of its title line; the line over the
list says what new looks are built from, and its Edit… opens the
workspace's design-system dialog in place.

## Tests

- src/main/server/looks.test.ts: the pin (a file, a page, a cut page, the
  thread's own files), rounds, the refusals, the state's words, the watch
  rule, the digest, Build this and a second pick, a pick of a revision, one
  build for one pick, build_look only after his word, his notes in the
  thread and on a look (kept, sent once, stamped, removed, held while
  sent, in the brief), the words of a note, `looks.list`, the settle
  report's lines.
- remote/crossHostThreads.test.ts ("a prototype on another host than its
  master"): a far pin read on the master's host, at rest and at work, its
  settle's looks, and his pick's far build joining the batch.
- src/shared/designSystem.test.ts, src/main/server/designSystemDetect.test.ts,
  remote/workspaceDesignSystem.pair.test.ts: the setting's rules and words,
  the fill from a folder, and the setting across the pair.
- src/main/lookForwardTeardown.test.ts: a forward closing under a live
  look, with the real forward and listener: the cut-off confirmed,
  stalled and refused, the link dropping, the app closing.
  remote/portForward.test.ts: the release awaited before the listener
  closes, a number kept while it is not confirmed, and a list the host
  sends again during the wait bound once the teardown is done.
- src/main/server/looks.registry.test.ts: the whole path on a real
  registry, store and batch, a turn that ends watching its dev server,
  and the refused move.
- src/main/server/batchPrototype.test.ts: the batch's rules, Archive done
  leaving a prototype that asks, is paused or failed, and a build beside
  the preview.
- src/main/server/boardLooks.test.ts: the row's digest and its pushes.
- mergeReview.test.ts, threads.test.ts, app-bridge.test.ts,
  promptBudget.test.ts: the refusal, the first message, the two tools on
  the bridge, the budgets.
- PrototypeView.dom.test.tsx, prototype/prototypeBoard.test.ts,
  prototype/stageModel.test.ts, lib/looks.test.ts, lib/looks.dom.test.tsx:
  the view (the grid and its folded rounds, the stage, the live frame's
  ticket, switches and fallback, compare's shared scroll, notes, points
  and Send notes), its rules, the live address, a picture's reads.
- PrototypesView.dom.test.tsx, prototype/placeModel.test.ts: the
  Prototypes place and its rows.
- src/main/lookLive.test.ts, src/shared/lookPage.test.ts,
  src/main/server/lookPorts.test.ts: the fence (the address, the ticket,
  what a look may reach, the attach, the theme switch), the page's scroll
  and point rules, the ports a look may run at.
- chrome/DesignSystemDialog.dom.test.tsx, lib/settingsMapGuard.dom.test.tsx:
  the setting's dialog and its row.
- master/MasterRow.looks.dom.test.tsx, master/boardModel.test.ts,
  master/rowBody.test.ts, master/useMasterModel.test.ts: the row on the
  master's board.
- lib/sidebarRows.test.ts, lib/projectCardModel.test.ts: the rail's dot
  and word for a prototype watching its preview. lib/threadMove.test.ts:
  the held move.

## What is left

- **Unproven in a real window:** a forward closing under a live look on
  the Mac. The real-window proof runs on one host with no forward, and a
  second proof (a Mac instance paired to a host that forwards a thread's
  port, a look open at it, the forward then closed) was more than the
  half hour a Mac child was given. What stands in its place is
  src/main/lookForwardTeardown.test.ts: the real `MacPortForwards` with
  its real listener on 127.0.0.1, the real endpoint source and the real
  fence, with only Electron's session and guest as stand-ins; it makes
  the session's cut-off stall and fail, and checks with real sockets that
  the number can be taken by no other program until a try is confirmed.
  Not covered by it: that Electron's `setProxy`, `closeAllConnections`
  and `clearStorageData` do cut a real session off when they say so.
- A first message names a design system's first two docs paths alone
  (`DS_DOCS_SAID`); the setting's caps are held so that one at every cap
  still fits both first-message budgets (promptBudget.test.ts).
- A live look loads nothing from outside its own port: a look that pulls
  a font or a script from the web draws without it in the frame, and whole
  in the browser.
- A live frame's page is scaled, never scrolled by the frame: a page
  taller than the size scrolls inside itself. Pins sit at a fraction of
  the frame, so a pin made on a scrolled page marks where it was on
  screen, and its words (`what`) say what stood there.
- Compare has no notes on a point: a note there is on the look. The
  stage's size and theme are the window's for the thread's view, not kept
  across a relaunch.
- The Prototypes place lists a host's threads only while that host's link
  is up, and has no rail row and no key.
- The phone shows the looks, the stage, compare, his notes, Build this,
  the Prototypes page and the board row (docs/IOS-DESIGN.md "Prototype: the
  looks are the hero"), and no live look: an address is a loopback address
  on its host, reachable only through the desktop's fence. It adds notes on
  a look, never on a point, and edits no design system.
- Looks that move with their thread: the row and the pictures in the
  move's manifest. Until then a thread with looks stays on its host.
- A window reads every shell task a prototype watches as its preview (it
  holds no ledger): the rail's dot and the thread's own state line can say
  looks are ready while a build it left running still works; the batch,
  the board and the master read the host's rule.
- In a pane too narrow for the board and the chat, nothing on the header
  says looks have arrived while the chat lies over them. The conversation
  toggle is a toggle of the chat (its pressed state is the chat shown), so
  a "Show looks" label on it would say the opposite of its state; it needs
  SplitShell to say when the chat lies over the board, and a word of its
  own.
- A pin's picture from a folder the app made for a thread outside its own
  (a screenshot tool's temp folder) is refused: the thread saves it in its
  worktree or folder first.
- No reader for a row saved with `pick`, the shape before `picks`: the
  type had not shipped, so no such row exists.
- A prototype on another host than its master. The board reads its looks
  from its own host (`useFarDigests` asks that host for `batch.board`, whose
  digest carries them), and the batch, Archive done, its settle report and
  his pick's build follow its host's word (above, "In a batch").
