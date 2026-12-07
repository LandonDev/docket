# Prototype threads

A prototype thread shows the person several looks of one thing so he can
pick one. It ends differently from every other thread: it shows, it does
not land. He used chats for this (75 root threads named mock, prototype,
variant or concept, 48 of them chats, most started by masters); the type
gives that work its own rules, its own view and a state a master's board
can read.

## The type

- `prototype` is a `ThreadTypeSchema` value (src/shared/domain.ts), a code
  type: Work's allow-list (`WORK_THREAD_TYPES`, work/scope.ts) leaves it
  out, so a Work thread can neither be one nor start one.
- It is offered wherever a type is: `app_start_thread` on Claude and on
  the bridge (scripts/app-mcp-bridge.mjs, whose enum the test holds to the
  schema), the remote `start_session`, the draft row's switch beside Chat
  and Master (`DRAFT_CHOICES`, surfaces/threads/threadTypes.ts), the board's
  Add thread, the thread menu's Type. Its glyph is `GalleryHorizontal`, its
  word "Prototype", its tint `type-prototype` (docs/DESIGN.md "Type
  tints").
- The phone names it (glyph, word, hint, tint; `gen:swift`,
  `gen:ios-tokens`) and frames it as a chat. Its looks on the phone are
  lane P1's.

## What the thread is told

`threadPreamble` (src/main/server/threads.ts), in its first message. Its
head says nothing from the thread lands, and that the house rules on
landing, tests and docs are for the build, not for looks (a project's
preamble reaches a prototype too, and would have it test and document
looks that never land):

1. **The design system first.** `designSystemNote(session)` says where to
   find it: today the repo's own docs (a docs/DESIGN.md, a components
   README, a tokens file) and any add-on that serves the component library
   (Kobra, HeroUI). It is the seam for the workspace's design-system
   setting (lane C4): once a workspace names its library, that function
   says that one. Every look is built from the library's components and
   tokens; a look that hand-rolls a component the library has is wrong.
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
   `build_look`; it does not build the pick itself.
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
  name or a link alone does not pass. The file is read once, bounded
  (`readCapped`), and the bytes checked are the bytes kept. The copy is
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
  PNG as the look's picture, checked and stored as a file's bytes are.
  `picture` and `html` together are refused; a host with no window to draw
  in says to pass a file.
- **Rounds.** `round` is the round a look belongs to: the newest when
  left out, and the next number starts a round ("round 2 mocks": `round:
  2` on each of its looks, which starts it once). Earlier rounds stay; a
  number past the next is refused. A look pinned again under its title in
  the same round replaces the first and keeps its place. A round holds 12
  looks, a thread 20 rounds. A look's letter is its place in its round (A,
  B, …): how he and the thread name it.
- Pins of one thread run one at a time (a harness may call the tool
  several times at once), each on the row the one before it wrote. A pin
  or a build that outlives its thread writes no row back.
- The branch holds for the looks that follow until the thread names
  another.
- The looks of a thread are one settings row, `looks:<sessionId>`
  (`looksRowKey`; `ThreadLooks`: the looks in the order pinned, and his
  picks in the order made, one a look). No table and no event type: the
  phone cannot decode an unknown event. The row goes when the thread is
  deleted.
- **A thread with looks does not move to another host** (`moveBlocker`,
  sessions.ts): the row and the pictures are this host's and no move
  carries them, so the move is refused in the confirm's red line.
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
With looks pinned and only shell tasks left, what it watches is its own
preview: it shows its looks, and its batch does not wait on it. The rule
cannot tell a dev server from a long shell build: a thread that pins a
look and then ends its turn on a build reads as showing until it wakes.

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
  facts, useMasterModel.ts), says `showingWords(looks.count)` on its line
  in amber (`boardLine`, rowBody.ts), and draws `LookStrip`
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
  Once it has stopped, whatever the reason (showing looks, watching the
  preview it left running, a question, failed, stopped, paused), the
  batch's end runs without it.
- One no message has reached yet has not started: a thread is idle
  between its create and its first send, and the end does not run in that
  gap (`hasUserText`; the row and the `starting` status land together).
- It never blocks the end, cut mid-turn included: no "the batch cannot
  finish" for a prototype.
- Watching only its preview, it is no live thread of the batch
  (`liveChild`): the master's editing tools come back while the server
  runs.
- Archive done and `then: archive-children` leave a prototype that is
  showing looks he has not picked from; Archive all takes it.
- A batch of one prototype ends when the prototype stops ("nothing
  landed"), and opens again when his pick starts the build.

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
  picture's path and the live address, then what he wrote in the prototype
  thread after its first message, oldest first (`hisNotesOf`: his own rows
  only, picked in the store's query before its limit and read from the
  thread's end, the newest 12, so neither a long thread nor a long run of
  reports hides his latest word), then what he said with the pick. The prototype thread and the look's picture ride
  along as attachments.
- The pick is kept on the row (`picks`: the look and the build thread,
  one a look). A look already picked answers its own build while that
  thread is not archived, whatever he has picked since; two presses at
  once on one look start one build, and a press on another look while a
  build starts is refused until it has started.
- **A second look he picks is a second build.** The first build runs on,
  its look keeps its edge and Open build, and no press on either starts a
  duplicate. A look whose build was archived may be built again; that
  replaces its own pick.
- **The press is his** (`pressRefusal`): `looks.build` from a thread on
  the local socket (a shell's tc-local) is refused. A thread picks through
  its own `build_look`, which answers for the calling thread alone.
- **The master is told** which look he picked, by a `<subagent-report>` to
  the prototype's master, else to whoever started it. It never says the
  other looks lost: a second pick's report names the earlier builds that
  still stand, "until he says otherwise".

## The view

`PrototypeView` (surfaces/threads/PrototypeView.tsx; docs/LAYOUT.md
"Prototype — the looks") on the board | chat recipe. It is the first place
looks are seen; lane C4 extends it (sizes, themes, notes on a look, the
place that lists every prototype). The pure rules are
surfaces/threads/prototype/prototypeBoard.ts; `ui:preview` pages with
fixture looks are PrototypeView.preview.tsx (`PrototypeShowing`,
`PrototypeCompare`, `PrototypeRounds`, `PrototypeBuilding`,
`PrototypeNarrow`, `BoardRowLooks`).

A look's live address opens in the browser where it runs here
(`lookOpenUrl`, lib/looks.ts): as written on the thread's own host, and
through this Mac's forward of that port from another, found by the host's
live `port` row. From another host the press is held ("Not reachable from
here") while no live row carries the port: the server stopped, or this
computer does not forward it; the web window holds it always. On the
thread's own host a loopback address always opens, server up or not: no
ledger there says a server stopped, and a held press over a working
address would be the worse mistake.

## Tests

- src/main/server/looks.test.ts: the pin (a file, a page), rounds, the
  refusals, the state's words, the watch rule, the digest, Build this and
  a second pick, his notes, the settle report's lines.
- src/main/server/looks.registry.test.ts: the whole path on a real
  registry, store and batch, a turn that ends watching its dev server,
  and the refused move.
- src/main/server/batchPrototype.test.ts: the batch's rules.
- src/main/server/boardLooks.test.ts: the row's digest and its pushes.
- mergeReview.test.ts, threads.test.ts, app-bridge.test.ts,
  promptBudget.test.ts: the refusal, the first message, the two tools on
  the bridge, the budgets.
- PrototypeView.dom.test.tsx, prototype/prototypeBoard.test.ts,
  lib/looks.test.ts, lib/looks.dom.test.tsx: the view, its rules, the
  live address, a picture's reads.
- master/MasterRow.looks.dom.test.tsx, master/boardModel.test.ts,
  master/rowBody.test.ts, master/useMasterModel.test.ts: the row on the
  master's board.
- lib/sidebarRows.test.ts, lib/projectCardModel.test.ts: the rail's dot
  and word for a prototype watching its preview.

## What is left

- The workspace's design-system setting, live looks at real sizes and
  themes, notes on a look, the Prototypes place (lane C4).
- The phone's looks (lane P1); `looks.get` and `looks.build` are relayed.
- Looks that move with their thread: the row and the pictures in the
  move's manifest. Until then a thread with looks stays on its host.
- Compare caps no caption at its frame's width: a portrait look's Build
  this sits at its column's end, away from a narrow picture.
- From the last review round, not fixed: a look pinned as `html` keeps its
  picture and not the page, so its build's brief says there is no code to
  start from; a page taller than the 4,000px a capture holds is cut with
  no word to the thread; Open build stays on a look whose build was
  archived or deleted, though the host would start it again on a press;
  Open live on the thread's own host opens a loopback address whose server
  may have stopped; a prototype on another host that watches its preview
  holds its master's batch, since that host's pins are not known here.
- No reader for a row saved with `pick`, the shape before `picks`: the
  type had not shipped, so no such row exists.
- A prototype on another host than its master. Its looks are that host's:
  the master's board carries no digest for it, Archive done leaves it, its
  settle report there lists no looks, and a build its pick starts is
  unseen by the master's host, as a far plan's build is
  (docs/agents/workspace-links.md "Left").
