# The desktop transcript: a viewport window, markdown in a worker

- Renderer retention rules live in docs/RENDERER_RETENTION.md. An unfinished
  history head keeps every persisted row and only the newest partial input
  per tool call, in that call's first replay slot. The shared attachment
  cache is a 64 MiB LRU (two bytes per data URL character); failed reads
  retry. Host-job text keeps the last 512 Ki code units plus one truncation
  line, using the host's shared cap. Dev-run logs leave with their runs or
  host. Resource and Mac approval installers attach each existing link
  once through `onLink`'s replay. `perfMark` keeps at most 200 `tc:` marks,
  clearing the oldest name as a group; listeners still hear every mark.
- `src/renderer/src/surfaces/AgentTranscript.tsx` mounts only the rows that
  meet the viewport plus a screen of overscan each way. The thread is a flat
  list of rows (`transcriptRows.ts`: one per turn item, one closing row per
  turn, a `more` row for the remote profile's "Load earlier messages"), laid
  out by `lib/transcriptWindow.ts` (`RowLayout`: estimates until a
  ResizeObserver measures, offsets as prefix sums, the window range, the
  reader's anchor row, `anchorShift`). Newly mounted rows with laid-out width
  are also measured synchronously in a `useLayoutEffect` before paint so the
  first frame lands at exact offsets rather than painting estimates; while
  following (`mode === "follow" && pinBottom`), `applyMeasurements` pins
  `scrollTop` to `scrollHeight` in the same layout/ResizeObserver pass before
  paint (eliminating the one-frame jump when rows resize inside the viewport).
  Otherwise a measurement writes the container
  height and the offsets below it to the DOM and moves the scroll offset by
  the growth above the anchor row; the tail row growing while streaming
  touches its own box and the container height only. A reader who scrolled
  up is never moved by the thread: only coming down to the very end, End,
  the jump control or a send of their own follows again, and the runway counts
  only where it is on screen (docs/TRANSCRIPT.md "Anchoring";
  AgentTranscript.window.test.tsx "scrolled up while the thread works"; the
  real-wheel proof is `measure-renderer-soak.ts --scene scenarios
  --scrolled-up`). Scroll memory is the
  anchor row (`TranscriptScrollMemory.anchor`). Returning to a tab or
  restoring a workspace column's offset leaves `data-scrolling` and
  `data-scroll-quiet` alone. The message list
  (surfaces/TranscriptOutline.tsx: the person's messages down the left
  side, a zero-height sticky child of the scroller placed by
  `outlinePlacement`; folded beside the column it gives the width back, the
  column centred again and glided there on a transform, surfaces/columnGlide.ts)
  and search hits jump by block id through
  `scrollToRow`, which lands exactly once the row is measured (a keyboard
  jump with `instant`, no glide). Never put `content-visibility` or size containment on a row:
  the window measures natural heights.
- The window costs what moved (perf Track 5, 2026-12-10). It is a range of
  indexes, so it moves with its rows in the render that changes the list
  (`carryWindow`, lib/transcriptWindow.ts): a page of history landing above
  shifts it by the page's rows and mounts none of them (before, a jump to an
  old search hit mounted every paged row for one commit, a 948 ms task on
  the 30,000-row thread); rows appended to a window that reached the end
  grow it; an empty window stays empty. A reader's scroll mounts at most
  `MOUNT_STEP` (4) rows a commit while the rows on screen are all mounted
  (`stepWindow`), a frame finishing the step when the scroll events stop;
  a viewport the window does not cover (a jump, a scrollbar drag) takes its
  rows at once. `RowLayout.setRows` takes the rows themselves and knows an
  unchanged one by identity, so a delta walks the settled rows without
  reading a key or a height. The scroll handler reads the scroller's offset
  and heights once, before its writes, and `--transcript-viewport` is
  written after every read. Measured heights outlive the pane: at unmount
  the transcript keeps them by thread and pane width (`keepRowHeights`,
  lib/transcriptScrollMemory.ts: `KEEP_HEIGHTS` 6 threads, as the store's
  `KEEP_RECENT`; a thread the store unloaded loses its own), and a thread
  shown again at that width seeds its layout from them before a row mounts
  (`RowLayout.seed`), so its first frame lays out as its last did.
  transcriptWindow.test.ts, transcriptScrollMemory.test.ts and
  AgentTranscript.window.test.tsx hold each.
- The work a thread costs grows with its rows, never their square.
  Folding (lib/tcserver/fold.ts): a live push goes through `foldEvent`, which
  copies the blocks array once, as an immutable update must; a page of rows
  goes through `foldPage` (or `FoldBuilder`, a row at a time with `state()`
  between slices), which copies it once for the page, writes in place after
  that, and finds a call's block, a keyed text, the pending sends and the
  open blocks by index rather than by walking the thread. Both run one
  switch over a draft (`Draft`), so a page folds to exactly the state its
  rows give one by one (fold.page.test.ts holds that over random page cuts,
  and that 40,000 agent rows visit about 8 blocks a row, `foldProbe`).
  `foldAll` is `foldPage`. "Load earlier" refolds the kept rows behind the
  older pages through one builder (`foldOlder`): exact, since the board's
  rounds and todos (`Block.round`, `Block.todo`) count from the first row,
  and each page costs its rows once. The store (lib/tcserver/store.ts) folds
  through the builder everywhere a page lands: a resume page (`foldSliced`,
  one builder a slice, built again after each yield from what the entry
  holds then), "Load earlier" (`loadOlder`) and the local profile's head
  (`fetchHead`); store.remote.test.ts counts a 1,000-row gap into 4,000
  blocks at 13,000 block visits (9,000,000 row by row). Rows (surfaces/transcriptActivity.ts,
  transcriptRows.ts): `extendTurns` splits the turns again only from the
  first block that changed, a live turn made from the last one regroups its
  items from that block (`turnItems`, `turnUser`; a block's part in the
  grouping is kept by block), an item keeps its row key, shape and height,
  `working` is read once from the end, and `RowLayout.setRows` keeps its
  index and offsets above the first row that moved. A delta into a
  20,000-block live turn reads at most twice its own blocks;
  transcriptRows.tail.test.ts keeps the old path as its oracle and checks
  the seeded 30,000-row thread's rows against it delta by delta.
- On One Docket's master page the master's transcript is the pane's Transcript face beside the board, mounted only while
  that face is in front (docs/agents/one-docket.md "The master page").
- A master thread draws no message list at its left (docs/LAYOUT.md "Chat"): its board's timeline lists his
  messages, and a jump to one from outside the transcript is `requestTranscriptJump(sessionId, seq)`
  (lib/transcriptJump.ts), the call a search hit makes.
- A master's thread reports fold at the row level (docs/agents/master-threads.md
  "A master's chat folds its threads' reports"): `flattenTurns` takes
  `reports: { open(key) }` for a master's transcript alone, finds each turn's
  stretch with `reportFoldOf` (over the turn's items, each item's report
  count kept by item, so a delta reads no block again) and writes one
  `fold` row, the rows it stands for after it only while a hand has it
  open. A closed fold's blocks map to its row in `rowOfBlock`; a jump that
  meets the line opens the fold and stays pending, so the rows made again
  land it on the row itself (AgentTranscript.tsx's jump effect). A settled turn's kept rows carry how their fold
  stood (`foldStamp`) and are made again when it opens, closes, or folding
  is no longer asked. The open state is `editOpenState`'s, by
  `<thread>:<first folded row>:reports`; the transcript holds a counter a
  toggle moves, so the rows are flattened again. transcriptRows.fold.test.ts
  and AgentTranscript.reports.dom.test.tsx hold it.
- Older rows of a remote thread page in on their own: once the reader is
  up the thread (not following its end) and the viewport's top comes within
  two screens of the first loaded row (`OLDER_WITHIN_SCREENS`) — or for at
  most one bounded `loadOlder` run per open while following when the initial
  tail fits inside two viewports so "Load earlier" would otherwise sit on
  screen with no scrollbar — the transcript asks `sessionStore.loadOlder`
  through `OlderPager` (lib/transcriptWindow.ts), from its scroll handler
  and after rows land. One ask at a time; a run that moved nothing (a failed
  ask) latches until a press moves it or the host's socket reconnects
  (`sessionStore.onEnvironmentReconnected` clears `OlderPager`/`LaterPager`
  and `head.failed`/`hole.failed` and asks again automatically, or on reveal
  if the tab was parked). "Load earlier messages" stays the press and the
  keyboard's way, through the same call. Remote `loadOlder`, `loadLater`,
  and `openWindow` asks carry `shown: true` when on screen (interactive lane)
  and hedge past `COLD_OPEN_DEADLINE_MS` (8 s) while connected, aborting the
  losing ask via `AbortController` so it never times out or retries in the
  background. `loadOlder` is a run
  of host pages, one in flight, each cut by the host at HISTORY_PAGE_ROWS
  and HISTORY_PAGE_BYTES (no client limit above them), folded once at the
  run's end: a run gathers at least the rows already loaded, and goes on to
  the first row when the run after it would reach it anyway
  (`olderRunDone`). So the climb folds at most twice the log's rows: the
  top of 30,000 agent rows from a 300-row tail is six refolds, 48,600 rows,
  not one refold a page (store.remote.test.ts "climbing to the top", also
  never two older asks in flight and no task folding more than a slice).
  The reader's anchor row keeps its place on screen as rows land above it
  (transcriptWindow.test.ts).
- A search hit older than the loaded rows (`window.__docket.open(id, {seq})`
  and every search open go through `requestTranscriptJump`) pages the
  history in until its row is in: the transcript's jump effect finds no
  block for the seq and calls `pageTowardJump` (lib/transcriptJump.ts).
  A hit within 2,000 rows of the loaded tail is one run of
  `loadOlder(id, seq)`, folded once, at most JUMP_PAGES (128) pages. A hit
  farther off on a remote thread opens a window (store.ts `openWindow`):
  one ask for 300 rows ending 150 past the hit, folded alone and sealed,
  laid before one gap block (role `gap`) and the tail's blocks as they
  were. The gap is its own turn, drawn as a "Load later messages" row
  that `LaterPager` (lib/transcriptWindow.ts) presses as the reader
  scrolls within two screens of it; `loadLater` fills it forward, and the
  page that closes it refolds the whole thread. Live pushes go to the
  tail, the resume cursor stays the tail's, a reset resume drops the
  window, and a second far hit replaces it. When the row lands the
  effect scrolls to its block; a run that ends short of it (the bound, a
  failed ask) drops the request and leaves the thread as it is, Load
  earlier still working. A hit at row 500 of 30,000 is one ask
  (store.remote.test.ts "a hit at row 500 of 30,000 opens a window").
- A tab moved to a new window carries the tail alone: the window that takes
  it loads each transferred thread as a restore does (`loadSession` in
  lib/appLifecycle.ts `loadBootWorkspace`), one transcript ask a remote
  thread, its older rows left on the host for the reader's scroll; it no
  longer pages the whole kept log in before it paints (`getSession`,
  `ensureComplete`). appLifecycle.transfer.test.ts holds one ask.
- The streaming reveal (surfaces/smoothText.ts) holds a lead behind the live
  end (seeded 100 ms, 250 ms for another host's thread, grown by an
  underrun, decaying back), never runs slower than the stream, shows every
  character within 1.5 s of arriving, drains at the stream's end instead of
  snapping, and reveals a row born live (`RowBornContext`) from its first
  word (docs/TRANSCRIPT.md "The stream reveals a phrase at a time"). Inside
  an open fence a code line shows once its newline arrives (held
  `REVEAL.lineHoldMs`, then by words) and fades in as its own element
  (CodeBlock draws a `<span class="line">` per line, `splitColoured`; the
  row's reveal reaches it through `StreamRevealContext`, `lineTimes`); a
  list item, table row, heading, quote line or fence born mid-stream rises
  4px as it fades (`.stream-rise`); and a box that grows while it is read
  glides to its height (lib/heightGlide.ts `useHeightGlide`: the open tool
  table on the layout spring, a streaming code block's body on
  `--dur-base`), rows landing together staggered `--stagger-step` apart.
  The glide starts from the height its ResizeObserver last reported (at
  mount, for growth its key does not name, and frame by frame through a
  glide, so a retarget starts from the height on screen) and reads layout
  once, for the height it ends at; the styles a transition starts from are
  made current by `commitStyle`, a computed-style read no layout feeds, in
  place of `void el.offsetHeight` (heightGlide.observed.dom.test.ts).
  `watchMotion` in the no-jerk runner and the soak's `--height-report`
  hold it.
- File links pass through the shared parser as inert fragments (`parseLinkHref`: `~/…`, `file://…`, `C:\…`, a bare name, each with its `:line`); rehype-harden still drops every other odd address and keeps its words. Only a press looks for the file ([several-computers.md](several-computers.md) "A link in a thread opens where he sits").
- Settled markdown parses in `lib/markdown.worker.ts` (streamdown's own
  block split and plugin chain, shared through `lib/markdownPipeline.ts`);
  the answer fills the hast cache under each block's text and the row
  mounts the cached tree with no parse on the main thread
  (`lib/markdownParse.ts`, `useMarkdownReady`). `main.tsx` boots the worker
  while idle after first paint (`warmParseWorker`) and hooks
  `sessionStore.onTailWarm` (`prewarmMarkdownTexts`) to pre-parse up to 12
  newest non-plain settled assistant/plan blocks (8 on neighbor cache warms)
  as soon as a tail lands, so rows mount parsed trees on Frame 1 instead of
  holding an invisible `<pre>`. Streaming rows keep the
  incremental main-thread path. With no `Worker` (tests, node), or one that
  fails, throws or never gives a first answer (8 s), every text is ready at
  once and the main thread parses as before; once the worker has answered,
  a request past 1.5 s parses that row alone on the main thread (the
  worker keeps serving the rest), a row that unmounts cancels its request,
  and the ready set is a 4,000-digest LRU tied to the hast cache. The renderer aliases
  `decode-named-character-reference` to our own `lib/decodeNamed.ts`: the
  window decodes `&amp;` through the document, and the parse worker, which
  has none, hands in the package's table of names (30 kB, in the worker's
  file alone, no longer in the first paint); keep that alias when touching
  the vite config, and hand the table in from any new worker that parses
  markdown (it throws without one). `remark-gfm` is aliased to
  `lib/remarkGfmRead.ts`, its reading half alone (remarkGfmRead.test.ts
  holds the trees equal to the package's). Its bare-link and table readers
  were half the cost of reading plain prose, so each parse leaves out the
  one its text cannot hold: bare links need `@`, `&`, `www` or `http` in the
  text (`MAY_AUTOLINK`), a table needs a delimiter line (`MAY_TABLE`).
- `rehype-raw` is aliased to `lib/rehypeRawLazy.ts`. The package parsed
  every block's tree again through parse5; ours does so only for a block
  whose tree holds a `raw` node, and the trees are drawn alike
  (rehypeRawLazy.test.ts: equal markup over 51 texts and every third prefix
  of each). The worker hands the parser in at boot (`provideRaw`), so a
  settled row's HTML is parsed there in full. The window has no parse5 in
  its first paint: the first streaming block that holds HTML asks for it as
  a chunk (`loadRaw`). Until that lands the block draws with its tags
  dropped by the sanitize step, the file is marked `rawPending` so
  `restoreHast` keeps no such tree, and the row remounts its Streamdown once
  by key when the parser arrives (AgentMarkdown.tsx `onRawLoaded`; text
  already shown does not fade again, AgentMarkdown.raw.dom.test.tsx). Keep
  that alias when touching the vite config, and call `provideRaw` from any
  new worker that parses markdown, or its HTML never draws.
- A streaming row splits only what is new: `createBlockSplitter`
  (lib/markdownPipeline.ts), given to Streamdown as
  `parseMarkdownIntoBlocksFn`, keeps the blocks before its last cut and
  splits the text after it. A cut is made only after a true blank line that
  follows a closed block, and only where a second split of the remainder
  agrees; a footnote, a carriage return, a link definition given twice or a
  text that is not the last one grown takes the whole split
  (markdownPipeline.test.ts holds it equal to streamdown's own split at
  every character of every kind of block and over random documents).
- A settled code fence keeps its Shiki HTML by text, language and Shiki
  theme. A returning tab can draw the cached highlight on its first render.
  The neutral Shiki theme uses CSS variables for both app palettes. Settled
  markdown trees and Shiki HTML share the renderer's 48 MiB LRU. The cache
  counts two bytes per character of the highlight key and HTML. A streaming
  fence keeps its current result locally and saves the final highlight when
  it settles.
- A streaming code fence costs what it gained, not its length. The worker goes
  on from the last whole line it coloured (`lib/grownHighlight.ts`, a run a
  fence by `key`), one ask is out at a time and the newest text goes next
  (`lib/streamedHighlight.ts`), the open fence's tree is made without the
  parser (`lib/openFence.ts`, the streaming rows' plugin list alone), and
  CodeBlock draws its lines in memoised runs of 64. A wrong colour cannot
  stay: the block that settles is coloured whole once more, and that answer is
  the one shown and kept; a closed fence is read by the parser itself. A worker
  that throws costs its ask alone, one that dies is replaced (`highlight.ts`
  `lost`, three in a row at most), and the fence starts from its top. Before, each step coloured,
  parsed and drew the fence whole, and asks every 150 ms piled up in the one
  worker every block shares. The tests count: CodeBlock.work.dom.test.tsx,
  AgentMarkdown.openFence.test.tsx, and grownHighlight.test.ts and
  openFence.test.ts hold the lines and the tree equal at every character.
- Opening a box thread is round trips (about 200 ms each from the Mac),
  not bytes: over a remote link a cold open is ONE request,
  `session.events { tail: COLD_OPEN_TAIL_ROWS (60), subscribe: true }`,
  answered `subscribed: true` in one un-parted frame under 128 KiB (with
  `queue.list` deferred until after `session.events` lands so nothing shares
  the first RTT; an older host omits `subscribed` and the client subscribes
  and folds the gap). On the host, `db.ts` `eventPageQueries` grows its
  tail-scan stretch geometrically (4x per pass, capped at `TAIL_SCAN`) so
  heavily streamed 60-block tails avoid over-reading 5,760 rows on the second
  pass. Local cold opens also fetch 60 blocks first and defer `fetchHead`
  until after `whenDrawn` + 2 rAF + idle (`scheduleHeadFetch`, bypassing the
  delay in `ensureComplete` and non-DOM tests).
  Previously seen remote tails live in a bounded renderer cache
  (`lib/tcserver/tailCache.ts`, `TranscriptTailCache`: 64 threads, 180 rows /
  160 KiB per entry, 4 MiB RAM / 8 MiB IndexedDB `docket-tail-cache`, 14-day
  TTL, hydrated after `markUsable()`). A cold open of a cached remote thread
  paints synchronously from the cache and reconciles immediately via
  `session.events { afterSeq, afterTs, subscribe: true }` (server `reset: true`
  replaces stale entries). Clicking starts fetching on primary `pointerdown`
  (`sessionPrefetch.press` -> `pressOnScreen`, plus keyboard focus and 80 ms
  hover on `ThreadHeaderStrip`, `WorkspaceSessions` and `WorkColumnRows`);
  once the active pane draws and is idle, `warmNeighborTails` warms up to 2
  adjacent strip chips into `TranscriptTailCache` without subscribing or
  changing `KEEP_RECENT` (so `soakDay` D18 stays untouched).
  That cold-open ask — and any first load reconciling a cached tail — has a
  deadline matched to its size, COLD_OPEN_DEADLINE_MS (8 s,
  lib/connection/subscriptions.ts): past it a second ask goes at once
  without `subscribe`, the first kept, and whichever answers first is
  folded, the other dropped (`firstOfTwo`); a winning page that does not
  say `subscribed` subscribes after it and folds the gap, and
  `session.subscribe` is one subscription a socket and thread, so each
  push comes once. Relayed `linkDown:` read failures retry on `SAFE_READS`,
  first loads, and resync holds (`isRetryableReadError`), and relayed `hello`
  omits `answer.parts` as hygiene so windows do not send `#parts` control
  lines that `HostRelay.onMessage` discards. A subthread opened in a master's
  `ChildPane` before its meta is listed creates a provisional entry
  (`provisional` + `resolveProvisional`, rendering `SessionGone` if the host
  has no such thread) and `useSessionById` triggers `ensureLoaded` as soon as
  meta arrives. Before (M0, 2026-11-26): an answer lost on a live link
  painted at 31.3 s (the link's 30 s deadline, then the store's retry).
  Every ask of the subscription set for a thread on screen (the store's
  `onScreen`: the focused pane's, a view's, a press's) says `shown: true`,
  and the host serves it on its interactive lane
  (docs/agents/interactive-lane.md).
  The store keeps the last `KEEP_RECENT` (6) transcripts whose panes left
  loaded and subscribed, so a switch back sends nothing (a chat a Work dock
  shows counts as a mounted pane, `sessionStore.showApart`); what stays is
  walked from the panes through two indexes (a thread's children, a
  master's threads), never over every thread, and the same panes named
  again leave the 3 s unload on its way; the markdown
  worker parses one commit's texts newest first. docs/TRANSCRIPT.md
  "Opening a thread on another host" has the numbers. The local profile's
  `session.events` reads on the reader worker in 4 MiB pages
  (`registry.eventsAsync`), so the renderer's head walk ends on an empty
  page or at the tail's first row, never on a page shorter than it asked for.
- A reconnect to another host (its deploy, an app update, a blip, a wake)
  catches up in turns, never all at once (lib/tcserver/catchUp.ts
  `CatchUpLane`, one per remote host): each transcript resumes from the last
  seq it folded (`afterSeq`; the host answers the gap, or a fresh 1 MiB tail
  past RESUME_ROWS or RESUME_BYTES, and also when the row at `afterSeq` is
  gone or, where the reader names its time in `afterTs`, is another row: a
  host that died between a row's push and its write gave that seq again,
  wire.ts `eventsPageReads`; every resume the window asks names it, the
  `ts` of the last row it folded, kept beside `lastSeq` in the store, and
  the `reset` page replaces the transcript); the thread the focused pane shows
  (`FocusSignal.shown`, `sessionStore.followShown`), and every thread a
  mounted view draws in front of him at any depth (`useSessionById`
  counts it on screen while mounted, `sessionStore.drawOnScreen`: a
  master's child, a subagent inside a child or a thread, the chat docked
  beside a file or a mail; a fleet row that only quotes a waiting agent's
  question passes `drawn: false` and waits its turn; focus,
  `session.focus` and the read mark stay the pane's), and a thread he
  presses to open, from the click until its pane mounts
  (`sessionStore.pressOnScreen` in App's onSelectHistorySession; it ends
  when the focused pane shows it, at his next press, or PRESS_HOLD_MS 5 s
  after a dropped open), go at once, jump
  the queue when what is on screen changes, and are the lane's first pick when a window
  opening names one a microtask after asking (the pick waits a few
  microtasks); no other starts while its fetch is out
  (so its page never queues behind another on the socket); the panes on
  the page, then the kept ones, go one at a time, each followed by a pause
  that holds background work to BACKGROUND_SHARE (half) of the link's
  rate as its own fetches measured it (those of RATE_SAMPLE_BYTES, 64 KiB,
  or more; CATCH_UP_BYTES_PER_SEC, 2 MiB/s, until one has), and at least
  one macrotask: a fast LAN is no longer held to 2 MiB/s, and a slow link
  keeps half of itself for the shown thread. A resync replays only the
  kept set's transcripts: a loaded one outside it is dropped, a running
  one too (the threads only in the rail's Working list were each fetched
  again after every cut), unless a send of his is pending. A page folds
  in slices of FOLD_SLICE_MS (8 ms) with the window given back between
  them; pushes stay held until the last slice, and past a read that
  failed: they may be rows after ones it never brought, so the next replay
  runs through that hold (`resyncHold`) and folds them after its page. A cold load at launch takes
  the same lane. No wait there is unbounded: background work waits for the
  shown thread's fetches at most FRONT_WAIT_MS (2 s) and on one fetch at
  most TURN_WAIT_MS (10 s); a transcript asked for again while it waits
  keeps its one place; Retry on a load still waiting its turn starts it
  (`retryLoad` → `promote`). Before (2026-11-24): a child opened in a
  master's view sat behind the master's fetches with "Waiting for the box"
  and a Retry that did nothing; a subagent opened inside that child, or
  inside any thread, and the docked chat still did until the rule moved to
  `useSessionById` (sessionById.dom.test.tsx). The supervisor's probe fails on 5 s of silence, not on a
  late answer: while frames still arrive it waits, up to PROBE_LIMIT_MS
  (30 s). Before (2026-11-23, 9:46 PM): six `session.events` at once, 8+ MiB
  unsent on the box's socket, long tasks of 1.2 to 2.6 s, and a probe
  behind the queue closing the socket so the next one asked for all six
  again; .temp-code/plans/landed/F-reconnect-catchup.md has the numbers.
- The scroll engine's frame loop rests once its glide, runway and follow
  spring have settled, running thread or not; new rows, the content
  growing, a resize and the reader's input start it again
  (docs/TRANSCRIPT.md "The follow loop rests when it has settled"). The
  editor's navigation past the end of a file waits at most 120 frames
  (surfaces/navigationRetry.ts).
- Measure with `bun run script:measure-transcript-seed` once, then
  `TEMP_CODE_PROFILE=1 electron-vite build` and
  `bun scripts/measure-transcript.ts --label <name>` (an isolated instance
  under /tmp/tc-transcript-measure on its own display; never the user's
  data). docs/TRANSCRIPT.md has the rules, the budget and the before/after
  table.
- In the field, each pane's first rows are timed from the press that opened
  the thread (lib/firstPaint.ts, the stamps in lib/openStamps.ts): an
  hourly `first-paint-hist` line counts every open, and an open past 500 ms
  writes `first-paint … why= queued= fetch= fold= text=` to stalls.log
  (the words in docs/box.md).

## Opening a thread the rail knows

A thread whose meta the store holds (the rail lists it) opens in the press's
own task: `heldSession` (App.tsx) puts it in the open set and the door gives it
its tab at once, and the pane loads its rows under its own bones
(`PaneTree`, `ensureLoaded(id, "pane")`), the bones keeping their 150 ms hold.
Only a thread no host has named yet waits for its meta (`openableSession`,
300 ms before a provisional shell). A workspace's landing (`openLanding`)
drops a host's late answer when he has gone to another place meanwhile.
- A message has a menu (surfaces/transcript/MessageMenu.tsx): a right-click on his bubble or a thread's reply
  offers Copy message, Send to thread… and Report to Docket…, its body mounted with the first right-click
  (`lazyMount`: a transcript holds hundreds of messages). A streamed reply's block takes the `seq` of its final
  row (lib/tcserver/fold.ts), as one read from the log has it: a message is named by its row.
  [send-to-thread.md](send-to-thread.md)
- Its interaction parts are used outside it: a master's sister page (oneDocket/features/sister) draws no transcript
  of rows, and takes `MessageMenu` (with no source, so Copy message alone), `CopyTurnButton`, `useTranscriptSelection`
  with `TranscriptSelectionMenu`, `SelectSessionContext` and `AgentMarkdown` as they are. A change to how a message
  copies, what its menu offers or how a selection is quoted changes her page with it.
  [sister.md](sister.md) "Select, copy and the menu"
