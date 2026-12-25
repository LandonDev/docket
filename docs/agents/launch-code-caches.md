# Launch-time code caches: boot.js, the compile cache, the app scheme

- `package.json` `main` is `out/main/boot.js` (src/main/boot.ts), a second
  main entry that in a packaged app enables Node's compile cache at
  `$TMPDIR/temp-code/compile-cache` (macOS purges it after three idle days),
  picks the code this launch runs (src/main/codeChoice.ts: the bundle's
  `out/`, or a code-only update staged under `<userData>/code/<commit>/`
  that passes every check, [code-only-updates.md](code-only-updates.md))
  and then requires that tree's `main/index.js` through the cache, which
  keys a file by its path and content, so a staged index.js gets its own
  entry. boot.ts shares no module with index.ts: the app reads what was
  picked from `globalThis.__tempcodeCode` (src/main/codeBoot.ts). The
  choice costs one small JSON read when nothing is staged, and the hash of
  the entry files (4.5 MB) when a tree is. index.ts flushes the
  cache 10 s after boot and in `before-quit`, because Electron's quit never
  reaches Node's exit-time write. `TEMP_CODE_COMPILE_CACHE` points an
  isolated copy elsewhere. The first `[boot]` line of a launch reads
  `index <ms> start=<epoch> compile-cache=on|off`; dev runs say `off`.
- The box's service runs `electron .` unpackaged, so the cache goes on there
  too (`compileCacheWanted`, src/main/compileCache.ts: packaged, a named
  directory, or headless with NODE_ENV=production and no dev server; a plain
  dev run is none of these). scripts/box/85-temp-code.sh names
  `/srv/agents/temp-code-data/compile-cache`. Every deploy is a new build
  folder, so its entries add up: 60 s after the flush, index.ts drops files
  untouched for 14 days and the folders left empty (compileCachePrune.ts).
- out/main and out/preload are minified by esbuild with `keepNames` and
  `charset: 'ascii'` (`MAIN_ESBUILD`, `MAIN_BUILD` in electron.vite.config.ts).
  V8 keeps a script's source one byte a character only while every character
  is Latin-1, so one `…` left the whole index.js two bytes a character.
  esbuild leaves a regex literal as written (`/✗ (\S+)/`), so
  scripts/lib/asciiOutput.ts escapes what is left after the minifier, as
  `\uXXXX`. 2026-12-10: index.js 6.6 MB with 1,507 such lines before, 3.8 MB
  with none after. Names
  stay for stacks and `err.name`; the source maps sit beside the bundle, never
  ship and are never turned on at run time. A function sent as text
  (`fn.toString()` into a worker, server/work/winvm/shotWorker.ts) holds no
  inner named function, since keepNames wraps one in a `__name` the far side
  lacks.
- A staged code-only update's main bundle is compiled into this cache before
  his Restart (src/main/server/codeWarm.ts, called by codeUpdates.ts once the
  tree is staged): a utility process at nice 19 compiles each `out/main` file
  through Node's own loader with a `require` that throws at its first call, so
  no module body runs, and flushes. The packaged app's runAsNode fuse is off;
  a utility process shares the main process's V8 and flags, so the main
  process accepts its entries. Best effort, one log line.
- Nothing slow runs in a launch's first second for what a window asks first
  (src/main/server/launchFacts.ts, `<userData>/launch-facts/`, nothing
  secret): `accounts.list` answers the last launch's accounts picture
  (`AccountsService.answer`) while the build behind it, held 1.5 s, reads the
  Keychain and usage and pushes the real one; routing's `list()` never reads
  the kept picture. `doctor.get` answers the kept rows and runs each CLI's
  `--version` 8 s after launch; `javaDoctor` answers the kept JDKs until its
  search ends. The computer's name (hostLabel.ts) is the kept one until
  scutil answers after the launch settles; the lock read (presence.ts) waits
  1.5 s and the keeper's install (keeper.ts) waits for the launch to settle,
  his press running at once. A host with nothing kept waits as before.
  Facts are written off the loop, the accounts picture at most once a minute,
  and at quit.
  2026-12-10 on the Mac bench: accounts.list 1.8 to 2.2 s, doctor.get 575 to
  640 ms, before.
- What starts a CLI waits for `listening` (server/index.ts `startProbes`: the
  Doctor's warm-up, agy's sign-in read, the catalogs, codex's tiers and
  version), and electron-updater loads with the first check, 5 s after boot
  (src/main/update.ts `autoUpdater()`); scripts/mainEntryGraph.test.ts
  `NEVER_AT_BOOT` keeps it out of index.ts's static graph. So does the Claude
  Agent SDK: every value of it comes through src/main/server/claudeSdk.ts,
  elsewhere `import type` alone. `tool` is a copy (claudeSdk.test.ts holds it
  to the SDK's own), so tool lists build with nothing loaded; a Claude start,
  a title or a completion awaits `loadClaudeSdk()` before it builds a server
  or a query. On Linux the SDK, given no path to the CLI, reads the process
  report at each query, and the report holds the main loop until every worker
  thread has answered: the host names the bundled glibc CLI
  (drivers/binaries.ts `bundledClaudeExe`), so no query asks. For a computer
  where it can't, the load sets `process.report.excludeNetwork`: without it the
  report also looks up the name of every open socket.
  The MCP SDK waits too: addons/oauthFlow.ts imports
  downstream.ts at a sign-in, and addonWire.ts keeps its own `redact` and
  `errorResult`. node-pty stays at boot (src/main/pty.ts).
- The packaged renderer loads from `tempcode-app://renderer/index.html`
  (src/main/appScheme.ts), a privileged scheme with `codeCache: true`, so
  Chromium keeps a V8 code cache for the index chunk and every lazy chunk
  under `assets/`; `file://` never gets one. The handler reads each file
  with `readFile` (a `net.fetch` of the file URL cost 95 to 225 ms for
  index.html on a Mac at launch), fills index.html's policy once per boot,
  and marks what is under `assets/` immutable; the types come from
  src/main/mime.ts, shared with `/ui`. Both schemes register in one
  `registerSchemes()` call (assets.ts). First boot on the new origin copies
  the `file://` localStorage over once (src/main/originMigration.ts, marker
  `<userData>/localstorage-migrated`).
- The renderer's `public/boot.js` copies old preference keys to `docket.`
  and `docket:` before the splash reads the theme or the modules load.
  The packaged window, dev server and hosted `/ui` run this script on
  their own origins. Existing Docket values win. The old keys stay for
  older builds. Once `docket.preferencesMigrated` records the copy, later
  loads leave resets and consumed notices alone.
- Monaco file and review panes use `surfaces/FileHeader.tsx` for the folder
  and review stepper. A Monaco review tab opens on its first change, and
  the header's Revert change and Stage change act on the change the caret
  is in (Stage only for a review against HEAD, built on the index; editorGit
  reached through `import()`, line helpers in surfaces/monaco/diffActions.ts).
  CodeMirror mounts `surfaces/HunkBar.tsx` for Stage and Revert with shared
  buttons and tooltips. `lib/colourGuard.test.ts`
  checks literal renderer colours against the token layer and counted
  palette exceptions; the counts only shrink.
- One Docket binds its ports when `oneDocket/root/OneApp.tsx` loads.
  `defineChunk` loads Running, Review, the browser pane, the worktree picker,
  the master page and the run plan card on first use. Browser IPC listeners
  bind at once. The draft keeps its branch picker while the worktree control
  loads. Each review read loads its schema alongside the first host request.
  First-paint controls use `lib/linkMayCore.ts`. Its test checks each method
  against the host for every set of capabilities, including device keys.
  `scripts/entryGraph.test.ts` follows static imports from OneApp as well
  as the renderer entry.
- The renderer is split (docs/bundle-split.md): the index chunk carries
  only the first paint (rail, transcript, composer, thread header; 4,035.1
  kB on 2026-12-10, once the markdown renderer left it, under the 4 MiB
  budget)
  and every other surface is a
  lazy chunk behind
  `defineChunk` (src/renderer/src/lib/lazyChunk.tsx), listed in
  `src/renderer/src/surfaces/chunks.ts`: Settings, the Aliax pages
  (recharts), the edit row's diff body, the CodeMirror
  editor with its find keys and git helpers, the terminal (xterm), the
  non-chat thread views (board, plan, research, fleet), the HTML render
  frame, the media viewer, the lightbox, the release notes with the
  changelog parser, the action-opened dialogs (`dialogsChunk` over
  chrome/dialogs.ts, each mounted only while open, the thread menu's
  Resources, Archive, Mac bridge, Rename and Goal, its Recent and Archived lists
  (`ThreadListPopover`), the plan chip's options and the branch picker's
  switch confirm among them), the failure card's account list (`accountsChunk`),
  the transcript's message list rows under their chevron (`messageListChunk`),
  a workspace's threads beside the rail (`workspaceThreadsChunk`), the
  file and symbol pickers (`pickersChunk`, mounted while open), a
  thread's per-run options (`threadTuneChunk`: the New thread chooser's
  tune view, warmed as it opens, and the thread menu's Options… dialog,
  with components/page.tsx under them; the skeleton reads a page's frame
  from components/pageLayout.ts), the
  composer's slash and @ menu (`commandMenuChunk`, mounted from a
  composer's first `/` or `@` on), a box
  thread's waiting Mac bridge card (`macBridgeChunk`), the return from Away
  (`awayReturnChunk`: chrome/AwayReturn.tsx, mounted at boot, loaded after
  the first paint), a review's notice
  (`reviewChunk`, ReviewCard and GateCard behind a 28px skeleton line, warmed with the
  first thread's chunks) and the
  rail's virtualizer (`virtualChunk`; the rail lists its cards plainly until it
  lands, chrome/railRows.tsx). A mount
  point calls `chunk.surface(name, <SurfaceSkeleton kind=… />)`, which
  sits in a `ChunkBoundary` (a failed import or a render throw holds the
  skeleton with "Couldn't load" and Retry; the rail and the other panes
  stay). A surface with no fallback says so in one row where it stands,
  the fail line with the button, where 1.0.524 put a block that could cover
  the window: a question card, the queue or a dialog he must act on never
  fails in silence. Silence is asked for, by the third argument
  (`chunk.surface(name, null, chunk.quiet)`, which is `quietFailed`), and
  only by hosts that draw nothing when healthy: `AwayReturn`, `SetupHost`,
  `WorkRailHost`, `ClashHost`, `DigestHost` and `AwayReturnWork`. Failed,
  those leave a hidden `data-chunk-failed` mark alone. Every catch names its surfaces on the error's
  stalls.log line (`chunk=<chunk>.<surface>`, comma-joined when one error
  failed several) and drops the lazy and the chunk's promise, so Retry or
  the host's next mount calls the loader again. That mends a file that was
  not fetched. A module that threw while it was evaluated stays failed for
  the life of the window, as does every chunk that imports it, and the
  import hands back the same error each time; no new address for one file
  mends it, and a new address for the whole graph would run React and the
  registry twice. So `defineChunk` knows a spent import by its error coming
  back, and the button on one reloads the window: at the first press's catch, at
  once on a later press or on a chunk that shares the failed module. Known
  spent, the button says Reload, on every failed view of that module at
  once; until then it says Retry. The
  boundary reloads nothing without his press; the one reload a chunk file's
  first failure takes on its own is lib/preloadReload.ts's
  (lib/lazyChunk.dom.test.tsx "an import the window keeps failed", "a surface
  with no fallback"). lazyChunk.tsx imports nothing that defines a chunk
  (the tooltip does), so it draws the fail line itself. A surface whose
  module `defineChunk` holds already mounts in one pass (a settled
  thenable); one it does not hold yet goes through Suspense, and React
  holds its reveal some 300 ms. That hold stays: a surface that drew its
  own fallback and mounted as its import answered took focus inside the
  press that opened it, before a closing menu handed focus back to its
  trigger (J31's Open beside chat…, lib/lazyChunk.dom.test.tsx "a cold
  surface"). The warms put the first opens' chunks in hand instead
  (Settings at idle, Today, Review and Projects on their row's intent). A
  Work view's frame draws its view's bones itself until the chunk lands
  (work/shell/WorkViewPage.tsx). A trigger
  spreads `chunk.intent` (hover or focus warms the chunk, so a click on a
  warm machine never shows the skeleton); the first thread on screen warms
  the diff and thread-view chunks in an idle slot (`preloadWhenIdle`).
  Every warm-up (`preloadWhenIdle`, a job's views by `preloadInTurn`) waits
  its turn in one queue: one import at a time, in an idle slot, and none
  started within `PRESS_QUIET_MS` (1 s) of a press, so 55 chunks no longer
  land on the first press after a launch. A press's own open never queues: it
  calls `load()`. The idle warm (lib/idleWarm.ts, from main.tsx once a launch,
  3 s after the first paint) puts Settings' chunk in the queue and warms the
  most recent Work job not on screen as a rested hover on its row would
  (`warmPlace`, lib/placeIntent.ts: its view's chunk, its LifeOS session, its
  landing thread's rows), so a first visit after a launch reads as a seen one.
  The skeleton is drawn in bones, and Skullet rides a chunk of its own
  (`bonesEngine`, 81 kB, asked for as components/bones.tsx loads, never in
  the entry's static closure): [loading-bones.md](loading-bones.md).
  A module in a lazy chunk must never be imported statically from the main
  chunk (the right panel's Changes section and AppShell.tsx's editor find keys reach the
  editor chunk through `import()` and `surfaces/editorFind.ts`); the
  transcript's highlighter loads each grammar's chunk on first use
  (lib/highlightLanguages.ts). `electron-vite build` writes the chunk map to
  `out/bundle-map.json` (`bun run bundle:map` prints it); the sound engine
  (cuelume) is its own chunk, asked for at the first idle moment after launch
  (lib/sounds.ts `initSounds`), and micromark's table of character names
  rides the parse worker's file alone (lib/decodeNamed.ts); remark-gfm is
  aliased to its reading half (lib/remarkGfmRead.ts: the window never
  writes markdown, and the writer was 37 kB of the entry); rehype-raw is
  aliased to lib/rehypeRawLazy.ts, so parse5, hast-util-raw and `entities`
  ride the parse worker's file and a 297 kB chunk the window asks for at
  the first streaming block that holds HTML
  ([desktop-transcript.md](desktop-transcript.md); 2026-12-10: on the commit
  it was cut from, the entry chunk went from 4,229.6 kB to 3,937.3 kB by
  vite's count, and with that day's other perf tracks in `check:bundle`
  read the closure at 4,578.9 kB of 5,136.0; its
  `NEVER_IN_ENTRY` names hast-util-raw, parse5's parser and entities'
  decoder); the markdown renderer itself (streamdown, unified, micromark, the
  mdast and hast trees, chips, mermaid, links and code) is
  surfaces/AgentMarkdownBody.tsx, asked for as the window opens
  (surfaces/markdownBody.ts); surfaces/AgentMarkdown.tsx paints a settled
  message of plain paragraphs (`plainParagraphs`) at once in streamdown's own
  markup, with no worker, and holds the rest invisible until the body has
  loaded and the parse is ready (AgentMarkdown.plain.test.tsx holds the two
  byte for byte; `MARKDOWN_NEVER_IN_ENTRY` in check-bundle-size.ts keeps
  them out; 2026-12-10: 4,607 kB to 4,035 kB); every renderer and worker
  chunk is ASCII (asciiOutput in the renderer's `plugins` and
  `worker.plugins`), and `check:bundle` fails a chunk that is not. The
  renderer is minified by esbuild with `charset: 'ascii'` and no names kept
  (`RENDERER_ESBUILD`, `RENDERER_BUILD` in electron.vite.config.ts;
  2026-12-10: the entry closure 4,046 kB to 1,912 kB, the assets 104.7 MB to
  70.7 MB; names would add 144 kB, and no renderer code reads one). The
  minifier renames `jsx`, so the bundleMap plugin reads each chunk's string
  tags (scripts/lib/badJsxTags.ts) in a `renderChunk` that runs first and
  writes them to out/bundle-map.json as `badTags`; `check:bundle` takes the
  map's and scans the built file only for a chunk the map has none for (a
  worker's); the checkpoint
  strip on the composer's top edge is `sessionReviewChunk` (it draws nothing
  until its host has answered which files changed, so it lands with that
  answer; with lib/checkpoint.ts it was about 9 kB of the entry), and
  `talkChunk` (surfaces/talk.ts) holds what an unread steer waits for under
  its bubble and a master's Also send to, the first paint keeping the
  steer's one word and the report fold's rule
  (2026-12-06: the entry stood at 5,134.0 kB of 5,136.0 before M5, whose
  first-paint parts are about 7 kB by a per-module minify; no build was
  run in the lane, so the batch's gate holds the measured number); a code
  draft's type switch and its options (chrome/DraftType.tsx) are
  `draftTypeChunk`, warmed at idle with the first thread (2026-12-06: with
  them in, the entry measured 5,139.0 kB; out, 5,132.6 kB). A draft opened
  before the warm-up draws its row a beat before the switch; a first-paint
  element animates through `motion` from motion/lite.tsx (`m` with
  `domAnimation` under the window's one `LazyMotion`, `MotionRoot` in
  main.tsx, else its own), never motion/react's, whose
  layout projection and drag no element of ours uses, and `motion/react` is
  aliased to `framer-motion` (electron.vite.config.ts), because its local
  rebinding of `motion` kept work-kit's lazy combobox's copy in the entry
  (2026-12-07: 5,149.5 kB with them, 5,062.2 kB without); a lazy surface's
  fallback, and any wait the first paint draws, is light markup that imports
  nothing of the lazy screen (the chat cards' waits, surfaces/transcript/cardWaits.tsx,
  take their frame from the leaf surfaces/cardShapes.ts, never through QuestionCard,
  which brought the question card's 24 kB into the entry; the rail's row bones are
  one drawing, chrome/railBones.tsx), and a file of static drawings is
  `"use no memo"`, since the React Compiler's cache code around a drawing that never
  changes is bytes for nothing (SurfaceSkeleton, cardWaits, railBones: 4.1 kB;
  2026-12-09: 5,158.7 kB before, 5,131.6 kB after); the Mac bridge's held row
  takes its type and words from shared/macBridgeHeld.ts, which has no zod, so
  the wire contract (contract-macbridge.ts with hostFacts.ts and
  contract-macjobs.ts) stays out of the first paint (2026-12-10: 5,140.4 kB
  with it, 5,120.7 kB without); zod and sonner stay out whole
  (`PACKAGES_NEVER_IN_ENTRY`, matched by package): a first-paint module takes
  a wire value from a zod-free leaf the contract re-exports (shared/awayKinds.ts,
  hostOrderRules.ts, linkHomes.ts, lookWork.ts, threadDefaults.ts,
  appshotDefaults.ts, attachmentSizes.ts, portUrl.ts) and only types from the
  contract, and toasts through `loadToast` (components/ui/toaster.tsx); a
  number glide (a sash, a dropped row, a count) runs on motion/tween.ts,
  motion's value animation, not `animate`, whose sequences and element
  subjects it never uses (2026-12-10, all three: 5,120.7 kB before, 4,860.3 kB
  after); a lazy chunk that fails to load
  (its file gone under an open `/ui` page after a deploy) reloads the window
  once for that chunk, then lets a second failure reach the error boundary
  (`vite:preloadError`, lib/preloadReload.ts, marked in sessionStorage); and
  `scripts/check-bundle-size.ts` (`bun run check:bundle`, in `bun run
  build` and the release gate) fails when the index chunk's static closure
  passes 2,112 kB (`BUDGET_BYTES`) or holds one of the lazy modules (the Base UI primitives
  stay out of the entry: the tooltip defers its primitive to a trigger's first hover or focus (its provider, a context and a delay group, is drawn from the first paint), the menus and
  popovers ride menuChunk (a first-paint surface that draws a menu or a
  popover by its parts imports them from components/ui/lazy-menus.tsx: a cold
  trigger of the same element until the chunk lands, no content), the branch
  picker's list, the model picker's rows and the context meter's breakdown with them
  (chrome/BranchRows.tsx, ModelRows.tsx, ContextBreakdown.tsx: a popover's body is drawn only while it
  is open, by when the chunk is in), the Accounts page's bones with its own chunk (the window's fallback,
  surfaces/SurfaceSkeleton.tsx, draws its rows alone), the chrome glyphs no first-paint surface draws (a module
  each under chrome/icons/, made with a pure `wrap` call behind the same `chrome/icons` barrel, so each rides
  the chunk that draws it; chrome/icons.test.ts holds their shape), the key check's whole table (a first-paint
  control asks lib/linkMayCore.ts, a leaf with the methods Docket's controls ask about, held equal to the
  host's rule by its test; `src/shared/capabilities.ts` carries every Work schema and is in NEVER_IN_ENTRY),
  every select rides
  selectChunk: the composer's
  permission, thread type and model setting pickers and every ChoiceSelect
  (asking for the chunk as it mounts) draw a cold trigger of the same
  classes, size and width until it lands, components/lazy-select.tsx; and since 2026-12-07 the dialog too: the confirm, its last first-paint holder, keeps only its queue there (chrome/confirmQueue.ts) and mounts its dialog from `dialogsChunk` once a request waits (chrome/ConfirmGate.tsx), which took the entry from 5,126.2 kB to 4,971.6). It also fails when anything of Work is in the entry (`WORK_NEVER_IN_ENTRY`: `src/renderer/src/work/`, `src/shared/work/`, `src/shared/contract-work*`, `work-kit`; docs/agents/work.md "The first paint"), and `scripts/entryGraph.test.ts` holds both lists on the source with no build (scripts/entry-graph.ts walks the entry's static imports that survive the build and names the chain to a module that broke the rule). It also fails when a chunk renders a string tag that is no HTML, SVG or custom element: the React Compiler inlines a lowercase component alias into the JSX tag (`jsx("current")`, an empty element), which only the built bundle shows. A chunk that is pdf.js's build alone is passed over (`VENDOR_STRING_TAGS`): its SVG factory calls its own `createElement("svg:rect")`, which is no JSX; a chunk with any of our code in it is still read.
  `/ui` serves the chunks
  as immutable module scripts behind the cookie (remote/ui.ts).
- Boot order (src/main/desktopBoot.ts `bootDesktop`, run from index.ts): the
  window first, the server after its first frame ("The boot shell" below). Ahead of any window, each ended: the
  dev guard (a dev build without TEMP_CODE_USER_DATA exits) and the
  single-instance lock, the privileged schemes, ready, every IPC handler a
  window may call (`window-secret` answers at once, one-docket.md; one that needs the server waits for it: `server-port`,
  the editor, the capture key, the accounts pages' `aliax:*`, the mirror's
  writes, the appshot listener; a Dock click, the Dock menu's and the
  menu's New Window wait in `windowsGate`, windowGate.ts, until the next
  two end), `migrateLocalStorage`, `registerOfficeLive`, and the launch
  snapshot's read, else the mirror's read-only boot read (src/main/bootMirror.ts,
  [launch-mirror.md](launch-mirror.md)). Then `openSavedWindows`, and
  `startServer` once the first frame is painted. A `startServer` that rejects settles everything
  waiting for the server with its error and quits with code 1 (before, a
  failed start left a process with no window). Work's code (work/load.ts `loadWork`) loads at once
  only while Work is on for this host (the boot read says); else it waits
  for the first window up (`ready-to-show`, or the window gone), its
  `workAfter`, so its compile never holds the first paint, and it mounts
  after `listening`, so no socket waits for it: what asks Work sooner waits
  for `workUp` (server/index.ts), and a mount that fails rejects it. With Work off
  nothing of Work's mount or pillars is in main's static graph
  (scripts/mainEntryGraph.test.ts names the few helpers that are). The boot
  waits for the fixed port's listener, not for its browser endpoints'
  publish, which waits for linked hosts to take them (remote/restarts.ts). The
  `[boot]` marks: boot-mirror (the read's ms) and window-create before
  server-start; then db-open, store, registry, services-a to -c,
  work-loaded, work-started, listening, remote-ready, server-ready,
  server-returned, and ready-to-show beside them. On the scrubbed copy
  (Nov 26, 3 launches, load about 14.5): `tc:ready` after spawn 5.0 to 6.5 s
  before, 3.5 to 4.2 s after; server-ready 3.4 to 4.2 s before, 2.05 to
  2.75 s after; window-create about 700 ms, ready-to-show 1.6 to 2.3 s. The
  order is held by src/main/desktopBoot.test.ts; boot.ts's module set is
  untouched.
- Proof: `bun run script:e2e-launch-timing` (scripts/e2e-launch-timing.ts)
  packs an isolated copy under /private/tmp/tc-launch-timing and launches it
  four times with Chromium's startup trace on; the report shows the `index`
  mark, `tc:ready`, and the index bundle's `consumedCacheSize`. On the box,
  `bun scripts/launch-timing-linux.ts --tree <checkout>` runs a built tree
  under xvfb-run with a window and reads `tc:ready` over CDP (it pre-sets
  the migration marker: on Linux with a display the migration's hidden
  window closing is window-all-closed, and the app quits before the first
  real window opens). `--copy <dir>` boots it on a scrubbed copy of real
  data (D01): the copy passes perf:host's `confirmedCopy` first, the launch
  gets a stripped environment (scratch HOME, no remote port, a dead
  provider, an empty WINVM_DIR), the copy's paths are moved aside and put
  back, each launch also times the rail whole (`tc:rail-complete`), and only
  counts, times and the `[boot]` marks' labels are printed.

## The boot shell

- src/main/index.ts is the shell: the guards, the schemes, `whenReady`, the
  protocols, the boot IPC handlers (src/shared/bootChannels.ts), the launch
  snapshot's read (under 2 ms, [launch-mirror.md](launch-mirror.md) "The
  launch snapshot"), the copy check and `openSavedWindows`. Its static graph
  is about 80 files; scripts/mainEntryGraph.test.ts `NEVER_IN_SHELL` keeps
  the server, the database, the vault, node-pty and the updater out of it.
- The server's half is src/main/serverMain.ts, loaded by `import()`: at once
  on a headless host, or with no saved layout or no thread list to paint
  (`paintsBeforeServer`), else once the renderer sends
  `launch:first-paint` (main.tsx, one rAF after its first
  render) or 1,200 ms after the window is up (`FIRST_PAINT_WAIT_MS`). A quit
  before it loads never starts it (`leaving`).
- The preload holds every IPC call and send but the boot channels until
  serverMain registers its handlers (`boot:handlers`, src/preload/ipc.ts;
  scripts/bootChannels.test.ts holds the list to what the shell handles).
- The hardware stamp never runs ioreg or reg.exe before the window: a stamp
  kept in userData, keyed by the machine's hardware MAC addresses
  (`cachedHardware`, hardwareId.ts), answers at once and is read afresh once
  the server is up; with no match the read runs as before.
- Measured on the box (`bun scripts/launch-timing-linux.ts`, 2026-12-10):
  out/main/index.js went from 3,824,710 to 136,727 bytes. A warm launch is
  ready 599 ms after spawn, down from 1,902 (median of four), with the rail
  whole at 681, down from 1,973. The first launch on a fresh profile barely
  moves (2,380 to 2,339), since it has no snapshot and no code cache yet.
