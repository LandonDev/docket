# Computer use: the Mac's apps (and a Windows PC's) from any thread

docs/computer-protocol.md is the contract and the long account, by
section; docs/box.md "Computer use: the Mac's apps from any thread" has
why and the measured headline.

**On the box** there is no tc-computer: a box thread's computer tools cross the Mac bridge. A call from a thread with no Mac chosen (its bridge turned off, its Mac gone) gets one: placement picks a Mac for screen work and the thread keeps it after one card, which full access answers at once; a Work thread never ([several-computers.md](several-computers.md) "Placement", computer/chooseMac.ts). A Work thread on the box also has the box's own Chromium through the `box_browser_*` tools, a Linux service that answers the same wire over DevTools ([computer-protocol.md](../computer-protocol.md) §28, [work-browser.md](work-browser.md) "The box's browser"); run.ts's hold applies to it unchanged.

**On Windows** the service is `tc-computer.exe`, Rust over UI Automation in native/tc-computer-win ([computer-protocol.md](../computer-protocol.md) §29): apps by exe name, reads in the same grammar, the `ax` tier through UI Automation patterns, the `process` and `front` tiers as posted window messages, the `session` tier by `SendInput` with the person watched by low-level hooks, capture by `PrintWindow` and WIC, the preview stream, paste under the clipboard lock, and `apps.launch`. `bun scripts/build-tc-computer-win.ts` cross-builds it on the box; `bun scripts/gen-rust-computer.ts` writes its wire types from the zod; `bun scripts/e2e-computer-win.ts` proves it in the rig and `TC_WIN_RIG=1` runs `computer/winRig.hold.test.ts`, the hold on a Windows host; the gate's `computer-win` commit row runs its cargo tests when the service changed (scripts/computer-win-test.sh). A `mouse_move` with the left button held travels in paced moves, so a drag made of steps drops where an app drags by its own pointer events (§29.4.3). The tool words, error lines and COMPUTER_MECHANICS say PC, taskbar and desktops where the tools act on a Windows PC (`hostWords`), and a Windows desktop draws its own sessions' live window.

The Windows service also answers `display.get` and `display.set` for the VM host
([computer-protocol.md](../computer-protocol.md) §29.9). The write requires viogpudo.
The service uses physical pixels for window geometry and input at every Windows scale.

- **The service.** `tc-computer`, a Swift binary in native/tc-computer,
  one process per app instance. scripts/lib/tcComputerBuild.ts builds it
  on macOS into resources/native/tc-computer beside a content stamp
  (`TEMP_CODE_SKIP_NATIVE=1` skips it; `TEMP_CODE_REQUIRE_NATIVE=1`, which
  release-publish.sh sets, makes a failure stop the publish, and the
  publish checks the signed copy with `codesign --verify --strict`).
  native/tc-computer/README.md lists the targets, the one private symbol
  and what the service refuses. A launch, an open and every `ax` or
  `process` step run under the front guard (docs/computer-protocol.md
  §23): an app that takes the front anyway is put back within 400 ms
  unless the person chose it, a third steal hides it, and every result
  says `raised`; a steal after the call answered is `apps/frontRestored`,
  said once in that thread's next result. Every restore of the person's
  front (the guard's, a `front` hold's, the session tier's) goes through
  `GiveFront` (Input/GiveFront.swift): `NSRunningApplication.activate`,
  and `AXFrontmost` only when that did not bring the app front within
  100 ms (both at once let the next background launch take the front).
  `AXFrontmost` alone answers success and does nothing
  for Finder with no window over the desktop, which failed the 1.0.358
  publish's tc-computer row three times (§14.5 "Giving the front back").
- **The contract.** The zod in src/shared/computer/ (protocol.ts,
  observation.ts, tools.ts) is the one source; `bun run gen:swift-computer`
  writes the Swift under each target's Generated/, and
  `check:swift-computer` runs inside `bun run typecheck`. Coordinates stay
  integers: proofs use scripts/lib/computerPoint.ts `intPoint` to round
  both axes after bounds or scale arithmetic, including capture corners.
  The host forwards validated actions and element IDs without deriving
  points from bounds or zoom. The parts:
  Capture (§6, §7: one window, never the desktop; screenshots, the preview
  stream, the pixel signal), Input (§14: the `ax`, `process` and `session`
  tiers, the paste under the clipboard lock; in the background a step first
  tries the AX route that does the same thing, §24: a shortcut's menu item,
  the element under a click, the caret, the scroll bar, an AX insert for a
  text paste; a menu item the background disables runs at `front`, and the
  host runs the routes an app ignored last), the AX reader (§15: pure
  `AXText`, tested on the box with `sh scripts/computer-text-test.sh`, and
  the Mac's walk), the service shell (§16: the router, the locks, the
  held-input ledger, the exit codes). `bun run computer:test` builds and
  tests the package on the Mac. The window's title-bar buttons are always in
  the tree, the capture badge never (docs/computer-protocol.md §22): closing
  and minimizing are clicks at `ax`; restoring is `perform raise`, at the
  session tier.
- **Web content** (docs/computer-protocol.md §25). A Chromium process is
  known by its bundle (`ChromiumBundle`), never by `AXManualAccessibility`,
  which Chrome refuses. `window` may name a browser tab, which a call selects
  over AX under the app's action slot (`TabSelect`; the person's own front
  window answers `tab_in_use`, which a read words and an act takes to the tier
  gate); the observation carries `page` (loaded, loading, not drawn: the
  header's ` · page not drawn`) and `selectedTab`; a web area reads one screen
  above and three below; a web pop up's `set_value` is `pick`, every web
  `set_value` is read back (`value_not_taken`); `key` and `hold_key` take
  `element`, and keys never go into the browser's own fields
  (`focus_moved`, with the host's `expectFocus` from the model's last read);
  a page scrolls by `scroll-into-view`. The gate's `webLeg` runs it on Chrome
  for Testing; field hand runs use plain Chrome with `--cover`. Chrome 156 cuts a
  page table's frame and its off-screen texts to the visible page, which the
  read-ahead and `scroll-into-view` look past, and names a select's items by
  AXValue (§25.5, §25.6).
- **Steps that need the app active** (docs/computer-protocol.md §26, plan
  .temp-code/plan-CAMMKRiJRhhu.md). The `front` tier sits between `process`
  and `session` (`TIER_ORDER`): one bounded hold brings the app forward,
  acts through AX or events posted to its pid, never the pointer or the HID
  tap, and gives the person's app and key window back (`FRONT` timings in
  protocol.ts, `step.front`); it serves Save, Move to Trash, New Folder, an
  inline rename's commit and the key-window retry. `save_as { path,
  replace? }` saves through the save panel, its folder confirmed in front,
  and proves the file. The commit check stats the file or folder behind the
  window around each acting step (`step.disk`): a step expected to reach the
  disk that changed only the screen reads `uncommitted`, "on screen only,
  not on disk", with the step that commits it, and counts as a miss; the
  observation's document line names the file, its write time and `edited`.
  A menu a call opened is closed at its end, else named (`menu left open:`).
  `initialize` carries `features` both ways, so an older peer never sees
  what it cannot parse (`HostFeatures`, `ComputerService.serves`, the
  bridge's `features: ['front']` and `rowForPeer`).
- **Fewer calls** (docs/computer-protocol.md §27). A step may name its
  target by its name (`named`) or a menu-bar item by its path (`menu: "File
  > Save…"`), resolved when it runs. A menu a step opens comes back in the
  result (`+ menu opened by step n`), and a window it opens moves the call
  there (`opened`). Text and keys with no target go to the live focus only
  when a step of the call aimed there or the step before moved it there,
  never into a password field (`focus_moved` `unplanned`, `secure`); keys
  after a step that changed nothing do not run (`stopped`). The host carries
  these facts across its segments as `prior` (src/shared/computer/batchStop.ts,
  the shared table fixtures/batch-stop.json). Every wait reports its first
  change and its gaps; `axAction` and `axStep` rows wait after ax steps
  (seam `TEMP_CODE_COMPUTER_WAIT_AX`, JSON rows, isolated instances only).
- **The failures that led in real use** (docs/computer-protocol.md §31, CU B6,
  2026-12-08). A request the app did not answer in time ran nothing, so the
  host marks the app slow (`slowAt` on its verdict), waits a second and asks
  once more, with `axTimeoutMs` (8 s on the app's own element) for a service
  that lists `ax-timeout`; a slow app's later calls carry it from the start
  (run.ts `slowly`, `appTimedOut`). An index the re-read lost is found by its
  role, name and place (AXText `Refind`); several alike fail with them listed.
  A page's own menu is never closed at a call's end. A ref that is part of a
  title the window answered to before still names it (`WindowAliases`), and a
  window the service cannot tell apart says so (`unidentified`). `named`
  matches a text's value after every name, and a miss lists close names
  (`NamedTarget.close`). A page field that does not take the focus is pressed
  once for it (`FocusPress`). A failed step keeps the tier it tried and every
  step its wait's length in the journal. Proven by unit tests (Swift on the
  box and the Mac, vitest over the fake's `Sleepy` and `Renamey`); none of it
  has run live yet.
- **Waiting for a thing** (docs/computer-protocol.md §7.1, CU B9, 2026-12-08).
  `wait` takes `until`: `change`, `title` (or a tab's address), `window` (a
  new one, followed), `shown` or `gone` (the words in `named`); it ends the
  moment that happens, or at `duration` with `still not there`, and sends
  nothing. The service looks every tick (`UntilRule`, Handlers/Until.swift,
  feature `wait-until`); the host sends it as `computer_act` alone, outside
  the reader gate under its held line, so a bridged Codex or Muse call
  answers held at 20 s while it waits, and reads the window after it through
  the gate (run.ts `waitFor`). A batch with it, and a service without the
  feature (the Windows service, the box's browser, the Mac's until its next
  signed release), refuse in words. Proven by unit tests (Swift on the box
  and the Mac, cargo, vitest over the fake's `FAKE_UNTIL_MS`); not live yet.
- **The host** (src/main/server/computer/, §17). On a Mac with a screen,
  one `ComputerService` (binary.ts; respawned with backoff, down five
  minutes after five crashes in two, shut down after ten idle minutes).
  `ComputerSessions` (sessions.ts) keeps one session per thread: its calls
  one at a time, the bound window, the element book, a live row from a
  turn's first call to its settle. The tier verdicts live in
  `computer.tiers.<bundleId>`, probed once per app. Stop on the Computer
  section's session row (`computer.stop`; the Activity row's where Activity
  still lists the session) ends computer use for the turn.
- **A drag into another app's window** (docs/computer-protocol.md §5.4,
  2026-12-23): `left_click_drag` with `to_app` and `to_window`, or the three
  steps with each window's own app, such as a file from Finder onto a web
  page. By the pointer alone, so `session`: a touch stops it, and a drag that
  stops drops nothing (Escape before the button goes up). It looks at both
  points before it presses and once more before it lets go, and names what
  covers one. In a job's thread the window it lands in decides: a page is
  an upload and runs, a chat is a send and is held (`dropRead`). Mac only (`drag-to`); macOS has no way to do it without the
  pointer. A page in Docket's own browser takes a file by path with `upload`
  ([browser.md](browser.md)), which is quieter: prefer it. Code:
  native/tc-computer Input/DragCrossing.swift, run.ts (`dragsAway`),
  run.dragTo.test.ts, DragCrossingTests.
- **A code on a card, and typed secrets** (§17.6, CU B8, 2026-12-08). A
  field asking for a one-time code is `computer_act` `type` with its
  `element`, `code: true` and no text: the host shows him a card naming the
  app, the site and the field with the window's picture
  (`registry.requestCode`, an approval row of tool `computer_code`;
  shared/computer/codeCard.ts), his code comes back by `computer.code` alone
  and is typed as a secret step (run.ts `askCodeCard`, computer/codeAsk.ts).
  No answer, row, record, picture or log holds it. The card lapses when the
  field goes (read every 3 s); Away and Full access never answer it, and
  his phone hears it as a `waiting` notice. Password fields stay his and are
  refused. `code: true` takes `element`, never `named` (its refusal says
  so). A step the field refused for focus runs once more in the call, the
  code held in memory, when the closing read still calls that field focused
  (§17.6). The service's focus check, `FocusMatch`, counts a page field that
  says it is focused while Safari answers no focused element (§31.5, read
  live 2026-12-17). A box thread on the Mac gets the card on the Mac (§17.6 "A box
  thread's code, on the Mac", CU B13): `ctx.askCode` from macComputer.ts, a
  bridge request with `code`, drawn by MacBridgeThreadCards and the bridge's
  toast with B8's dialog, the code back by `macBridge.code` (local) and
  typed there; nothing of it crosses to the box. The box sends a `code: true`
  call only to a Mac offering `computer-code`, else refuses in words. A
  `type`, `paste` or `set_value` may carry `secret: true`; a failed step or
  one into a password field holds its text back from its line and its error
  too (`holdsTextBack`), and the journal's start holds every text back
  until the step ran. Neither mark reaches the service (`wireAction`).
- **The journal** (computer/history.ts `ComputerHistory`, §17.9). The host
  that runs the service keeps what each call did, for its own threads and
  for a box thread's session alike (under `macComputerKey(box, thread)`):
  `<dataDir>/computer/history/<serviceSessionId(key)>/log.jsonl`, one JSON
  line a record (`start`, `end`, `picture`), with `steps/<n>.jpg` and
  `steps/<n>.txt`. `runComputerTool` writes `start` (the planned steps, an
  early refusal's too) and `end` in its `finally`; the words are made once,
  on the host (src/shared/computer/historyWords.ts, the tables in
  src/shared/statusWords.ts), before the call, from the book the model
  acted on: in the past for a step that ran, as what was asked ("Click
  Save") for one that failed, was stopped, was refused or never ran. No
  secret reaches a record: typed, pasted, set and selected text is quoted
  only for a field the step names by index that is no password field,
  not marked `secret`, with no input before it in the call (`mayQuoteText`),
  and only once the step ran; else its length,
  and such a text is taken out of every string of the call's records
  and of the read text the journal keeps, at one place (`held` in
  history.ts, by `scrubReadText`). What the model's answer says of a
  call and where the journal says it is one table (docs/computer-protocol.md
  §17.9 "The answer and the journal"), a host-level case per row
  (run.journal.test.ts). After each call that ended with a read, the thread's queue takes
  one picture of the window (`capturePicture`: one `capture.screenshot` by
  window id over the whole coordinate space, 960px, JPEG, 2 s at most), so
  the model never waits for it. No picture with Screen Recording off, the
  switch off (`computer.history.pictures`, Settings → Computer use "Keep
  pictures of the window"; off deletes the kept ones), a stopped or ended
  thread, or a moved epoch. A write that fails is logged once and dropped:
  the journal changes no answer. The newest 400 calls of a thread keep
  their picture and text; a log past 2,000 calls is written again with
  its newest when it is loaded; a history not written for 90 days goes at
  boot and daily; a Mac thread's goes when the thread is removed. `fsMedia` and
  the path fence refuse every path under the history root, so the one way
  to a picture the app serves is the `local` read (the fence also refuses
  a file named through a project id or a `cwd`, a copy that would carry
  the root out, and search reports nothing from it): `computer.history.read`,
  `computer.history.step` and the `computer-history` push to the sockets
  that read the key (computer/historyRpc.ts).
- **A picture in the transcript** (surfaces/transcript/ComputerShotRow.tsx
  `readShot`, the code dialog's too) is the shot the model asked for, landed
  in the thread's attachments on its host, read by `fs.media` from that host.
  The address `fs.media` mints is fetched by the window's main process over
  its own peer links (main/assets.ts `serveRemoteMedia`), which are only the
  hosts it saved, the box. A computer the window reaches through the box (a
  relayed lane, lib/farHosts.ts `via`: a thread on the Mac mini or a PC read
  on the 14-inch, or the giver's read on an own Mac) has no such link, so
  its picture's bytes come over the window's own lane by the token
  `fs.media` minted (`media.read`, a `read` row like `fs.media` itself,
  2 MB parts, at most 32 MB, the phone's path), held as an object URL, the
  newest 64 (lib/farMedia.ts; the lightbox reads one let go of by its path).
  A far host the window does link to keeps its address and falls back to
  the lane when it does not load. Nothing new crosses the fence: the token
  exists only for a path the host's `fs.media` admitted, and the host
  re-fences its real path on every read. While the host is offline, asleep
  or signed out its sentence (`hostWords`) stands in place of Retry, and the
  pictures are read again when it is back.
- **The app tools.** The four `computer_*` tools on every Mac thread,
  subagents too: deferred on Claude (computer/mcp.ts) unless the thread's own
  switch names a Mac with computer use on (one inherited from its starter does
  not count) or it has acted before (`computer.used.<threadId>`, over a bridge
  `macBridge.used.<threadId>`, §27.11), then loaded at spawn, through the bridge
  on codex and Muse behind a per-thread token. The bridge also lists
  `computer_result`: a Codex or Muse call held 20 s answers with an id and
  waits, running nothing unread, until `computer_result` reads or cancels it
  (computer/pending.ts, the lines and timings in
  src/shared/computer/heldCalls.ts; a box thread's call on the Mac through
  `mac.computerReader`); 60 s unread or the thread's next computer call
  cancels it. Seam `TEMP_CODE_COMPUTER_HELD_MS=<answer>,<wait>,<unread>`
  (isolated instances only); docs/computer-protocol.md §17.8. `offersComputerTools` and
  `computerMechanicsFor` (apptools.ts) decide who gets them and
  COMPUTER_MECHANICS (computer/prompts.ts); a cursor thread gets neither.
  The words come in two shapes by the model's maker
  (src/shared/computer/descriptions.ts, §19). `computer_apps` takes
  `open`: files, folders and web pages into the named app, never programs
  (http, https, file URLs and absolute paths, at most 8; the service
  refuses a missing or executable item and a refused app before anything
  opens); it asks a card in safe and edits and takes `confirm`.
- **Confirmations** (§19, src/shared/computer/policy.ts). In safe and
  edits every act that sends input asks one card naming the app, the
  window and each action; reads never ask. Away allows every card but a
  `pay` or `subscribe` act's (`confirm: { kind, what }`), which it denies;
  Full access allows the same cards unasked and asks him the money act
  (`decideAsk`, docs/agents/new-thread-access.md). An upload needs no flag,
  and a flag of kind `upload` asks nothing of its own in any thread
  (`askedFlag`): the act follows the thread's permission mode, and in a
  job's thread it is not held unless it is a send too
  ([work-outbox.md](work-outbox.md) "An upload"). Every call's app is pinned to a pid
  first (`TargetResolver`), and Docket itself and the system's password
  and Touch ID prompts are refused (`refused_app`); for a Work thread, so
  is a screen of another machine or a phone (iPhone Mirroring, Simulator,
  Screen Sharing, the listed remote desktops and viewers: `MIRROR_BUNDLES`,
  `MIRROR_EXES`, `MIRROR_WORDS`, Chrome Remote Desktop's page), which
  may show a Docket client whose presses are his. Service errors read
  through `errorLine` (src/shared/computer/errorWords.ts).
- **Docket's own pages.** No call is refused for the page a browser
  shows. The host never asks a service for a tab's address and sends it
  none to hold a step to, so even an old service checks nothing. A call
  that names a background tab selects it and goes on. An Electron app
  (Claude Desktop, LifeOS, Slack) is read and driven like any other app. A
  page on a Docket address is reached like any site, in a Work thread too.
  The check of 2026-11-24 (`2eb2595ca`) came out on 2026-12-08 at the
  owner's word: it had refused 17 to 23 real calls and sent threads to
  scripts of their own, which printed keys (`browserPages.test.ts`).
  Docket's own app window and the system's password prompts stay refused
  (`refused_app`), and the box browser keeps its own fence
  ([work-browser.md](work-browser.md) "TempCode pages"). Aside's tabs sit
  13 levels down, so the tab scan reads 24. Opened the normal way, Aside
  shows the service no page tree; launched with
  `--force-renderer-accessibility`, it reads and acts like Chrome. The
  listener requires a known Host for the owner UI and its browser socket,
  and the UI refuses to load in a frame.
- **The hold in a thread that carries a job** (docs/computer-protocol.md §19.3 "The hold
  in a Work thread", [work-outbox.md](work-outbox.md)), in the job or in one of its repos. The host classes
  each call from the screen, whatever the model flagged
  (src/shared/computer/outward.ts `readOutward`): a click on a control
  named Send and its kin, Return in a chat's message box, a send chord, an
  edit in a live co-authoring editor, or any flagged call is kept for the
  owner's press (`configureComputerHold` in run.ts) and none of it runs.
  Typing, paste, setting a field's value and editing keys are held in
  Google Docs, Sheets and Slides, SharePoint, OneDrive and the listed
  Office web hosts, as well as Word, Excel and PowerPoint on Mac and
  Windows. The host reads the browser's address again before an edit. The
  read before a step is made once more 300 ms later when it fails, a bound
  window gone falls back to the app's main window, and when both reads
  fail the refusal ends with the service's reason (run.ts `fresh`).
  Reads, caret clicks, selection, navigation keys, Copy and Find can run.
  No grant covers an edit or a console step (`grantable: false`). The
  Office tools check each file's sharing and hold changes to shared files.
  The model reads `Held as item N …`, and is told to hold every like act
  the job still has at once and ask for them on one card (`LIKE_ACTS`). The
  press runs the call through the thread's own queue (`ctx.rerun`,
  `ctx.pressed`) once a fresh read shows the window as he was shown it,
  else it is stale, and a stale computer act puts itself away and tells its
  thread to read and hold it again (`STALE_PUTS_ITSELF_AWAY`). A click and
  the one confirm dialog it opens are one act (`confirmOf`, run.ts
  `confirmOpened`). Three presses of the same control in the same window of
  one thread offer a grant on the card he pressed, for that thread alone,
  never for money (`EARN_AT_COMPUTER`, outbox/computerGrant.ts;
  [work-outbox.md](work-outbox.md) "A computer act"). A code thread is
  untouched.
- **A send prepared on a Mac from the box.** A box thread's act is judged on
  the Mac (`hold.work` on `mac.computer`; the box sends one only to a Mac
  that offers `computer-hold`). An outward one runs nothing there: the Mac
  answers `held` (`MacHeldAct`: the window, its picture, the mark, the
  targets) and the box writes it in the Outbox where the thread runs, its
  card ending "on <the Mac's name>" (`via: 'mac'`, bridge.ts `held`). His
  press goes back as `hold.pressed` (`ComputerBridge.press`) to that Mac,
  whatever Mac the thread uses now, and runs that one call through
  `ctx.pressed`, bound to the window's id; a Mac whose app started again
  since (`boot`) finds the window by its title, and a browser's then reads
  stale. No link, the Mac's bridge or computer use off, and a money act
  under Away read failed, not sent, and a plain press tries again. A link
  lost after the call left reads failed with its end unknown. No picture
  stays on the Mac. A Mac that does not offer `computer-keeps` answers
  `HELD_UNAVAILABLE` as before. Held by remote/macHold.test.ts.
- **Microsoft Forms is not a page to drive.** Only the msform tools reach
  Forms (docs/agents/work-msforms.md). In a Work thread, on a Mac or a PC
  (and in the Windows VM), every step that sends input to a browser takes a
  fresh read of the window first, and a step on a tab whose address is a
  Forms host (`FORMS_HOSTS`, outward.ts `formsPageHost`) is refused,
  nothing held and nothing run (`FORMS_STEP_REFUSED` in run.ts); so is an
  owner's press on a held call whose tab has since become a Forms page. A
  `computer_apps` open of a Forms address is refused before anything goes
  to the service (`FORMS_OPEN_REFUSED`). Both read "refused: … nothing was
  pressed / opened". A code thread is untouched. It needs the address bar
  in the read: a Forms page in a window that shows none (a page installed
  as an app, full screen with the bar hidden) is not caught. SharePoint and Excel for
  the web stay open; their Forms controls are held (`PAGE_OUTWARD`,
  [work-outbox.md](work-outbox.md) "Computer use").
- **The page.** Settings → Computer use (surfaces/settings/Computer.tsx;
  Mac desktop only, `macOnly` in lib/settings.ts): the helper's row with Try
  again only while it is down, Keep pictures of each step (off asks first), Let my other devices
  watch, who may use this Mac's apps (each linked computer opening Sharing),
  the two grants with Grant…, the apps it has learned (`verdictWords`) with
  Forget and Forget all…; `computer.settings.get/set`, `computer.verdicts.forget`,
  `computer.permissions`, `computer.service.retry`, all `local`
  (computer/settingsRpc.ts); the `computer-settings` push.
- **The session tier** (§20, computer/schedule.ts,
  src/shared/computer/scheduleRules.ts) takes the person's pointer and
  keyboard at once, whether or not he is at the Mac: no idle wait, no card of
  its own (since 2026-12-11; his words: "whenever computer use is run it should
  just run"). Locked or asleep refuses after one fresh read, and a
  passwordless screen saver is not a lock: each call dismisses it first
  (§20.7, src/shared/screenState.ts). One session call at a time per host
  (another thread's waits, "Waiting for another thread's turn on the Mac, 2nd
  in line"); his touch stops the step, and the person's app and pointer go
  back after every call that touched the session. A paste waits out the
  person's copy (`RECENT_COPY_MS`). main feeds it `PersonIdle`
  (src/main/personIdle.ts) for the spans alone. The `front` tier runs at
  once too (`freedom`, `SessionScheduler.frontAdmitted`); an old stored
  `computer.activeApp` is never read. A hold's span leaves the person's idle
  time like a session step's. A step that
  cannot work in the background takes the front rather than fail (§26.17,
  src/shared/computer/frontFall.ts, run.ts `frontTiers`, `mayFall`): a
  `needs_tier front` runs again with `front` kept whatever the class's
  learned verdict says (a `session` verdict used to drop it, so Aside's
  shortcuts failed blaming his setting); a short step that saw no change at
  `ax` or `process`, nothing after it run, runs once more at `front` alone;
  the service gives drags and page scrolls a `front` route (TierPlan.swift).
  The step line names the hold's length
  (`front 240 ms`) and the journal keeps `frontMs`.
  The service's hold (native/tc-computer Input/FrontTier.swift) waits for
  the person's keyboard to be quiet (a listen-only key monitor run while
  any computer session is open), takes the
  session lock, arms the person guard below for the hold (their keys,
  clicks and wheel dropped, Escape stopping the step and restoring at
  once; with no tap, their first key, click or wheel does the same) and
  gives their app and window back; a batch's consecutive `front` steps
  share one hold while it has time left, and a paste's pasteboard work
  stays outside it (docs/computer-protocol.md §26.2, §26.3, §26.16).
  From a session step's start until the restore after it, the person
  guard (an active session tap, `PersonTap.swift`) drops the person's keys,
  clicks and wheel and lets pointer moves through, so nothing they do lands
  in the raised window; a person who was typing when the step began gets
  their plain typing back in the field they were in, never a shortcut,
  Return or Escape (docs/computer-protocol.md §14.9).
- **Computers** (docs/DESIGN.md "Computers"): one page of every computer
  being driven now on every connected host, from a row in the rail, Go →
  Computers or ⌘⇧L (`surfaces/ComputersView.tsx`). `computerTiles`
  (`lib/computers.ts`) reads the rows `computerSessionsStore` already holds
  and joins each to its thread's title, where it runs, whether he drives it
  and which machine alone draws one this desktop may not; a session a box
  thread drives on this Mac is one tile, the box's. Each row names its
  computer (`computer`): `browser:<pane>` for a page of the
  box's browser, `vm:windows` for the Windows VM, else `window:<thread>`,
  a window on a person's own computer. A row lives from a thread's first
  computer call in a turn to that turn's end, with one exception: the box's
  page stays listed, `idle`, for ten minutes after its last act or his Hand
  back (`IDLE_ROW_MS`, browser/box/index.ts), its 4 fps picture drawn
  on the service session that only looks (`owner:<pane>`), closed when the
  ten minutes are out. Nothing drives an idle page: Stop does nothing on it,
  and the rail's mark (`computersMark`) and Activity leave it out. A Mac's
  or a PC's own window leaves when its turn ends. A Mac's or a PC's whole screen,
  asked for from Overview's Show screen, stays until he closes it
  ([live-video.md](live-video.md) "A whole screen"). One computer has the
  stage and the rest sit in a strip (`stageLayout`, `fitStage`, `stageOf`
  in lib/stageLayout.ts): the stage's picture asks with `take` and is where
  he drives, its caption holds `StageControls` (Take over where
  `canTakeOver`, Stop, Hand back), and a strip tile's picture asks without
  `take`. Every tile is one element in one grid, so a swap remakes no
  canvas. A click on a live picture opens the full window
  (`FullWindow`, `openFullWindow` in lib/fullWindow.ts); the stage's Pop
  out opens the floating pop-out (`PopOut`, lib/popOut.ts), and its Back
  to the page puts that computer on the stage (`requestStage`).
- **Video.** A live picture is video where its host answers `video.open`
  and the 4 fps preview where it does not; the places that show it did not
  change ([live-video.md](live-video.md) "The viewer").
- **What the person sees** (§8 "What the person sees"). On the Mac's
  desktop, the right panel's **Computer** section
  (src/renderer/src/surfaces/threads/computer/, one lazy chunk;
  lib/computerSection.ts, lib/computerHistory.ts, neither in the first paint; the title bar's cue is lib/computerCue.ts): a row per live session
  (the window in its app, Go live while a step is pinned, Stop), the
  viewport (the window live through computer/preview.ts at 4 fps, the
  RPCs `computer.preview.start/ack/stop`, which answer this desktop's own
  socket alone for a person's windows (`previewRefusal`; the box's browser
  also answers a key that may watch, [live-video.md](live-video.md)), with
  the click ring; or
  a past call's kept picture; or the text the model read), and the steps
  of the thread's tree newest first, read from the journal: the running
  call as one line, then each finished step in `computerPhrase`'s words.
  The open step says how it was done (the tier in `COMPUTER_TIER_WORDS`:
  in the background, to the app, in front, on the screen; what it acted
  on; how it went; the time) and what the model read, opening onto the
  text. With nothing chosen the section follows the live end; a click or
  an arrow key pins a step and stops the stream. The section is there
  while a session this desktop can draw is live or the thread has kept
  steps, and it stays after the turn as the thread's history. A title-bar
  cue (chrome/ComputerCue.tsx: "Using TextEdit", "Needs you", "Waiting for
  the Mac") opens the panel on it. A session this desktop cannot draw
  (the browser /ui, another Mac) stays one Activity row
  (src/renderer/src/lib/computerSessions.ts). Also: a picture the
  model asked for as its own transcript row
  (src/renderer/src/surfaces/transcript/ComputerShotRow.tsx); and, while
  the session tier holds the Mac, the banner "Docket is using your Mac"
  (computer/hold.ts `SessionHolds`, src/main/computerBanner.ts), with "Esc
  to stop" once `escape.watch` answered. Claude and Muse get a call's
  pictures as image parts, codex too (`codexComputerImages()` in
  drivers/codex.ts).
- **Box threads** drive the Mac's apps through the Mac bridge: the
  `mac.computer` call, run on the Mac by remote/macComputer.ts and queued
  per thread by computer/bridge.ts on the box, while the host's switch
  `macBridge.computer.<envId>` is on (on for a host this computer first links
  with his own admin key, remote/linkDefaults.ts; off otherwise), under
  `macBridge.maxComputer.<envId>` (2) live sessions. A call the Mac holds
  (`running.held` on its row) is the box thread's tool hold, so its status
  says the Mac's line ("Waiting for another thread's turn on the Mac, 3rd in line"; a count where the hold is a
  cap, "Waiting for the Mac, 2 of 2 computer sessions, 1st in line"; the load's figure only on Load and in the log).
  The bridge's path is one round trip a call, and its added cost is held on
  loopback by the gate's bridge row (over the real link it was last measured
  on 2026-11-10, §18): the Mac
  sends its legs with each answer (`timing`, src/shared/computer/
  bridgeTiming.ts), the box joins them with its own into one
  `[computer-bridge] thread=<id> timing total=… queue=… box=… transit=…
  mac=… run=…` line under `TEMP_CODE_COMPUTER_TRACE=1` (a Mac thread's call:
  `[computer] thread=<id> timing …`), and a call whose bridge part passes
  250 ms writes a `computer-bridge` line to stalls.log with the loop's lag.
  The bridge proof's timing leg (scripts/lib/computerBridgeTiming.ts
  `BRIDGE_TIMING_RULE`) judges ten interleaved pairs: box minus Mac at most
  40 ms median and 100 ms p90 on loopback, at most the run's round trip
  plus 40 ms over the network. A reply past 2 MiB sends its chunks two at a
  time. §18 "What the bridge costs" and docs/box.md "Computer use from a box
  thread".
- **Seams.** `TEMP_CODE_COMPUTER=0` (off; `=1` serves a headless Mac
  instance), `TEMP_CODE_COMPUTER_BIN` (the binary),
  `TEMP_CODE_COMPUTER_TRACE=1` (every frame and every call's timing line),
  `TEMP_CODE_COMPUTER_HISTORY=0` (the journal takes no picture; an instance
  started with `TEMP_CODE_E2E_STATUS=1` takes none either unless this is
  `1`, so the gate's Mac rows send the service no new request), `TEMP_CODE_COMPUTER_PIN`
  ("TextEdit=<pid>", isolated instances only), `TEMP_CODE_SKIP_NATIVE`,
  `TEMP_CODE_REQUIRE_NATIVE`, `TC_PROOF_UNGATED=1` (a Mac proof without its
  idle wait, for a run the person sits beside or one on TC Probe alone).
- **The proofs.** Every one needs an unlocked, awake screen, and only one
  runs on the Mac at a time (scripts/lib/proofOrder.ts: a proof waits for
  an older one, judged by its `bun run` wrapper). The publish gate's rows,
  run only when asked for (`bun run gate --tier publish --computer`, or
  `--only <row>`). A publish leaves them out; when the computer code
  changed, the Mac runs them at night, while Away is on for Code and the
  screen is unlocked, and his touch stops them (release-gate.md "The
  computer proofs at night"),
  unattended on TC Probe (scripts/mac/computer-probe-app.swift: its window
  is never key and takes no keystrokes): `computer-swift`, `bun run
  script:e2e-tc-computer -- --gate`, `bun run script:e2e-computer-bridge
  -- --gate` (both halves on the Mac, the box half seamed linux) and `bun
  run script:e2e-computer-preview -- --gate` (the Escape leg skipped), then
  `computer-bench`. Their shared rule (no picture and no prompt without
  Screen Recording, a named failure without Accessibility) is
  scripts/lib/computerProofGate.ts; scripts/lib/macScreen.ts skips their
  `--gate` runs at entry if the screen is locked, asleep or unreadable, after
  dismissing a passwordless screen saver (`readyMacScreen`), which the
  proofs' waiters do on every read too
  (docs/computer-protocol.md "The unattended proof modes"). The tc-computer
  and bridge rows start through scripts/proof-bun.ts, which picks a Bun with
  `node:sqlite` whatever `bun` an ancestor node_modules/.bin offers;
  `TC_PROOF_LEGS=<leg>` runs some of e2e-tc-computer's legs by hand. Last
  green of all four: 2026-11-23; the bridge and preview again on 1.0.457
  (2026-12-07). The night runs (CU B2) have not run yet: no release that
  carries them had reached the Mac by 2026-12-08. The cover check (scripts/lib/windowCover.ts `noCover`)
  ignores the Dock and NotificationCenter's desktop widget layer, a window
  the size of the display that failed the bridge and preview as "covered,
  100%" for 1.0.437 to 446 and again on 1.0.508 and 509, when macOS 27.2
  named its owner "Notification Center" (both names match now); its banners
  still cover. It also ignores the menu bar's display-wide window (MenuBarAgent, macOS 27.3, 2026-12-25). A cover is reported with its owner, size and layer. The web leg's browser draws and builds its page while covered
  (§25.11); a person's own covered Chrome may read as no page (§25.10 M2). Each proof's
  startup sweep (scripts/lib/computerProofProcesses.ts) ends leftover TC Probe
  copies and proof-owned services after taking its turn. Services carry
  `TEMP_CODE_COMPUTER_PROOF=1`; the sweep also recognises older gate services
  and the bridge's scratch HOME, and excludes installed TempCode and other
  live proofs. Orphaned scratch apps never count as proof runners. Cleanup
  in `finally` ends the probe by binary path even if launch never returned a
  pid, and closes each proof service. The bridge proof waits up to two minutes
  per call and logs the Mac's held standing. Its `session.markStatus` turns
  have no harness; the liveness sweep leaves them running until the proof
  settles them. Real turns keep their missing-harness check. The preview's
  scratch copy of TC Probe draws no highlight on Ping (scripts/lib/previewProbeApp.ts), so its second click
  changes no pixel and the no-frame check holds. The hand runs, each with what it needs:
  `script:e2e-tc-computer` whole (TextEdit and the paste: 5 idle minutes),
  `script:e2e-computer` (real Sonnet turns), `script:e2e-computer-bridge`
  over SSH (the real pair), `script:e2e-computer-ax` and
  `script:e2e-computer-input` (the person away), `script:e2e-computer-capture`
  (Screen Recording), `script:e2e-computer-schedule` (the session tier),
  `script:e2e-person-guard` (a person's real keys, clicks and Escape
  during a session step; a person at the keys),
  `script:e2e-computer-preview` whole (it takes Escape for two seconds),
  `script:e2e-computer-images` and `script:e2e-computer-ui` (real model
  turns), `script:compare-computer-words` (48 model runs, about 25 minutes)
  and `script:measure-front-guard` (scripts/mac/front-guard-measure.ts:
  the front guard against TextEdit, Chrome on a scratch profile, Finder,
  Calculator and IntelliJ, after 5 idle minutes, aborting at the person's
  first input; §23.9). The gate's tc-computer row also launches "TC Probe
  Steal", the probe built to activate itself, and checks the guard put the
  front back. docs/release-gate.md "Hand runs" has each one's host, needs
  and last time.
- **The bench** (§21). `bun run script:e2e-computer-bench` runs seven real
  desktop tasks on Opus 5.5, GPT-6.1 Sol and Muse Wonder 1.0 side by side
  in the background tiers, each end state read through the AX tree, the
  files or `defaults`; `BENCH_RULE` (scripts/lib/computerBench.ts) judges
  it against `<git-dir>/temp-code-gate/computer-bench/baseline.json`.
  Its codex threads run with the person's plugins off
  (`TEMP_CODE_CODEX_PLUGINS=off`), and a Muse lane whose host withholds the
  app's MCP server is skipped by its preflight (§21.2).
  docs/release-gate.md "The computer bench". `--set field` (§21.7, hand run
  only; scripts/lib/fieldTasks.ts) is the 2026-11-10 field test as 14 tasks
  on Opus, Sonnet and GPT-6.1 Sol, run three ways — `--host mac`, `--host
  box` (threads on an isolated box instance over the Mac bridge, both
  clocks recorded) and `--reference codex` — one run at a time, Away on
  (session holds inside the wall, their own column), one off-route rule
  for both sides and no step budgets — judged across saved reports by
  `--judge-field` (scripts/lib/fieldBar.ts: parity with Codex, medians at
  or under its, the box within 15% of the Mac, a hole in a report a named
  miss). With no Codex report it judges seconds and calls against
  `FIELD_TARGETS` (scripts/lib/fieldTargets.ts: one Codex run's times, not
  medians; never a full pass), and every
  report prints a waste table per model (scripts/lib/fieldWaste.ts).
- **The chore bench** (§21.8). `bun run script:e2e-computer-chores` runs
  eleven chores shaped like the ones that failed in real use (a form with a
  dropdown that re-renders and a copy button, in Chrome, in Aside on a
  scratch profile and in a background tab; an Electron app's in-page dialog;
  an editor that takes only a paste; the save panel; a Finder rename; a menu
  bar status item; a slider and a drag; a scratch address book in place of
  Contacts; a slow report) three ways: our tools from a Mac thread, from a
  box thread over the bridge, and Codex's `cua_repl`. Every outcome is read
  from the disk (scripts/lib/choreServer.ts, the scratch apps' state files).
  It refuses unless the installed app has Away on for every Code workspace and the Mac has
  been idle 2 minutes, counts front takes and pointer moves per run, and
  writes `chores.json` and `chores.md`. Run it on the Mac at night, never
  with him at it. `bun scripts/chores-bench-proof.ts` proves the harness on
  the box (box Chromium, the fake service). What only the first real run can
  show: whether TC Chores compiles and draws as written, whether the tools
  can reach Aside with no accessibility switch, a status item, the slider
  and the drag at all, whether the copy button and the paste reach the
  page in a background window, whether the 400 ms samples catch Codex's
  short front takes, and the box way's timing.
- **Fixtures.** src/main/server/computer/fixtures/ (its README): wire
  frames, observation texts and app trees recorded from scratch content
  only (scripts/mac/record-computer-fixtures.sh), held to their schemas
  and the privacy guard by computerFixtures.test.ts.

The bridge gate (`scripts/e2e-computer-bridge.ts --gate`) checks the Mac’s
short hostname and the remote note on `computer_apps` alone (§27.12),
uses a full TC Probe tree for held-click indices and rejects
missing indices or held ids. Every proof's scratch apps launch without the agent’s
process-guard marks (`guiLaunchEnvironment`): Launch Services gives them PID 1 as
parent and the caller's environment, and the proof owns their PID cleanup. A cancellation notice passes only when the
observation that follows it also succeeds. Proof ordering counts real
runners by executable/script operand, including Bun wrappers and preload
flags; generic wrappers, trailing arguments and inline shell text do not
claim a turn. Ancestry still crosses shell/helper processes to find an
actual `bun run` wrapper, including `bun run` → shell → `proof-bun.ts` →
script. Its age and pid decide the turn; a runner without an actual proof
ancestor uses its own age. Away allows the ordinary click and records an
allowed notice, but refuses a `pay`-flagged click before it runs. The
2026-11-10 timing leg added 3–10 ms at p50 and 19–42 ms at p90 on loopback
(§18); it passed while the old proof’s other checks failed.

Before the schema rebase, all 60 checks passed on the Mac in 96 s: added
p50/p90 13/32 ms observe, 14/29 ms with a picture, 2/33 ms `set_value`,
with the same bounds. The probe survived past the orphan grace and exited
in its own runner’s cleanup. Evidence lives under
`.temp-code/findings/computer-bridge-gate-fixed-2026-11-10/attempt2-4b6e6a4a7/`.

After the schema rebase, 59/60 checks passed in 90 s; the one stale check
expected the remote note on every tool and is now corrected. Added p50/p90
was 4/11 ms observe, 2/28 ms with a picture and 9/25 ms `set_value`.
Later high-load attempts remain failures. On 2026-11-11 the row passed
60/60 in 90 s at 652f9dac with the gate-r2 fixes, added p50/p90 1/21 ms
observe, 5/31 ms with a picture and −13/29 ms `set_value`; §18 has the
full record.

## Capture's aim

`tc-computer aim` is capture's native engine (docs/computer-protocol.md §32): the double ⌘, the panels, the event tap, hover, marks, the frozen pictures and the lines Electron reads. Its rules are `AimKit` (tested on the box by scripts/computer-text-test.sh), its live parts `Aim`; `aim-measure` is the live harness for the timings and the proofs (`--proof`), never shipped. Electron's side is src/main/aim (the sheet, the drafts, the send). The appshot helper stays for a base built before the engine. The whole account, with S0's numbers: [capture.md](capture.md).
