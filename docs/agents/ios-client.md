# The iOS client: ios/TempCodeClient and ios/TempCode

- The iPhone and Duo use the same host catalog. `CatalogChoice` and
  `PlanBuild` read labels and effort levels from `catalog.get`. The host
  enables Opus 5.6 by default and offers Sonnet 5.6 when enabled. Each
  supports a million tokens. A new draft follows the host's default.
  `ModelName.short` formats cached IDs before the catalog arrives.
  Model IDs are strings, so these additions need no Swift schema change.
- docs/IOS-DESIGN.md fixes the phone's design: information architecture
  (Home in two levels shaped like the desktop's sidebar, a project as its shell in the detail; Inbox; Search), the thread
  screen per type (board, plan, fleet, sources as the hero with the chat as
  a second segment), tokens, exact motion values and the performance rules.
  iOS threads build to it and do not re-decide what it states.
- The phone's numbers are written once: the transcript's type and lengths
  are the client package's `TranscriptScale` and `TranscriptLengths`
  (Design/TranscriptScale.swift; the desktop's ladder on iOS text styles,
  prose 15/22, lines 13/20, details 12/16), drawn through Tokens.swift's
  `.transcriptType(_:)`, `TranscriptType` and `TranscriptMetrics`; the
  Live Activity target links `TempCodeClient` too, since it compiles the
  shared Tokens.swift. The desktop in-out curve is asymmetric; its Swift
  test checks its Bézier midpoint rather than assuming symmetry. The
  motion numbers are `MotionValues` (Design/MotionValues.swift, the
  desktop's durations, curves, springs, holds and loops exactly), which
  Design/Motion.swift turns into animations. Two vitest guards run on the
  box: scripts/ios-motion-parity.test.ts fails when a `MotionValues` line
  differs from index.css, lib/ease.ts or the holds, and
  scripts/ios-literal-guard.test.ts counts every literal duration, curve,
  font size or row height under ios/TempCode/Sources/{Thread,Shell,Design}
  outside Tokens.swift and Motion.swift against a per-file allow-list that
  only shrinks (`IOS_LITERAL_GUARD_PRINT=1` prints the tally).
- The phone's colours are the desktop's tokens, written once too:
  `bun run gen:ios-tokens` (scripts/gen-ios-tokens.ts) reads both theme
  blocks of src/renderer/src/index.css with the renderer's own colour maths
  (lib/colourMath.ts: var() followed through each theme, `color-mix` toward
  transparent, oklch and hsl to sRGB) and writes
  ios/TempCode/Sources/Design/TokenValues.swift (one `TokenValue`, dark and
  light, per token, by its index.css name) and the app's two colour assets:
  `AccentColor` as `primary` (the system's tint: alerts, menus, work-kit's
  `Color.ink`) and `LaunchGround` as `background` (`UILaunchScreen.UIColorName`
  in project.yml and the tracked Info.plist). scripts/ios-token-parity.test.ts
  fails when any of the three differs from what the generator would write.
  Tokens.swift gives the values the phone's names (`Surface`, `Ink`, `Edge`,
  `Tint`, `TypeTint`, `KindTint`, `SectorTint`, `Wash`, `Bone`) as dynamic
  colours that take `input` for a hairline and muted for faint ink under
  Increase Contrast (`TokenColor`, `TokenValue` in the client package's
  Design/TokenColor.swift). `Tint.quiet` is muted ink and the `*Text` tints are the status
  tokens. TokenValues.swift is compiled into the app, the Live Activity and
  the share extension (scripts/ios-project.test.ts).
- The phone's glyphs are the desktop's, written once too: `bun run
  gen:ios-icons` (scripts/gen-ios-icons.ts) reads the name map in
  scripts/lib/ios-icons.ts (`IOS_ICONS`: each SF Symbol name the app drew to
  a `@hugeicons/core-free-icons` drawing, the desktop's own choice first;
  `IOS_ICON_EXTRAS`: our own names, `tc.*`, and shapes drawn on the same 24
  grid where the package has none) and writes a template SVG an icon into
  ios/TempCode/Sources/Icons.xcassets (a 24 grid, literal black paint, the
  1.5 stroke, vector kept) and the `Icon` enum into Design/Icon.swift, its
  raw value the old symbol name; `--sheet <file.html>` also writes a contact
  sheet of each name beside its drawing, and `--check` writes nothing and
  fails on a difference, as scripts/ios-icons.test.ts does (it also holds
  that every name has a drawing and a Swift case of its own). A symbol
  name the map lacks is added there and generated, never drawn with
  `systemName:`; `IOS_SYSTEM_SYMBOLS` lists the few iOS draws itself (the
  keyboard's dismiss key), each with its reason. The catalog is in the app,
  the Live Activity and the share extension.
- Each root sets the look once (Design/RootLook.swift `rootLook()`): RootView,
  outermost so every sheet takes it, and the share extension's hosting
  controller. A presentation starts its own styles (the look gallery's
  cover showed the system's spinner until it set the root look again), so
  what presents a sheet or a cover sets `rootLook()` inside it too. It sets
  the three inks as SwiftUI's primary, secondary and tertiary styles, with
  symbols kept monochrome (three styles would turn them to palette
  rendering, which the system's tab bar and bar buttons draw dark in dark),
  the `primary` tint, the system's switch on `Tint.switchOn` (primary in
  light, muted ink in dark, where a white thumb must show), and `SpinnerStyle`: the desktop's
  spinner (a 72 % arc, one turn in 0.9 s, in the tint, turned by Core
  Animation on the media clock so every spinner is in phase) for every
  indeterminate `ProgressView`, at the system's box for its `.controlSize`,
  read by VoiceOver as the system's indicator; a determinate one keeps the
  system's bar. `Caret.accent()` (the app's init, the share's `viewDidLoad`)
  gives every text field and text view the accent caret and selection. An
  agent's HTML page takes the same tokens as the desktop's
  useHtmlRenderTheme.ts (`HtmlRenderTheme.phone`), and a scheme change
  reaches a loaded page as a message, never a reload.
- `TC_TEST_ROUTE=look` opens the DEBUG look gallery (Design/LookGallery.swift)
  over everything, with no host, one page a shot by `TC_TEST_SEGMENT`:
  `system` (the default: the system's controls under the neutral tint, a tab
  bar and bar buttons, the spinner at each size), `buttons` (every
  `tcButton` kind at rest, held, disabled and busy), `rows` (headings, bare
  and ruled rows, the chosen row on the sidebar's ground, `PageRow`, groups,
  a field), `marks` (the status table, type and role glyphs, glyph sizes),
  `waits` (bones, empty states, a toast) and `icons`, `icons-2`.
  `TC_PROOF_SET=look` in scripts/ios-sim-proof.sh shoots each page in both
  themes and all but the icons at the largest text size, unpaired. The kit
  draws a held state through views of their own (`PressFeedback`,
  `TCButtonBody(pressed:)`) so the gallery can show it still. The system
  writes white on a prominent fill; on the near-white primary that
  vanishes, so the kit's primary writes `Tint.primaryInk` (`tcButton`).
- The kit (Design/, the build "The phone wears the desktop's look") is what
  every screen draws with: `Glyph` and `Icon`, `tcTitle` (the title in the
  title recipe as an item at the bar's leading edge, the bar's own title
  drawn clear by `BarTitle.apply()` from `Caret.accent()`; `tcTitle(_:menu:)`
  makes the whole title a menu's label with a muted chevron, in place of
  `toolbarTitleMenu`; `tcTitle(_:leading: true)` keeps a sheet's title
  leading when its middle holds a control), `tcList` (its sections
  `Layout.sectionGap` apart, so every list opens at one height), `tcRow`
  (`.plain`, `.ruled`, `.selected`, `.full`), `tcFooter`, `SectionNote`,
  `tcGround`, `tcGroup`,
  `SectionHeader`, `GroupHeader`, `PageRow`, `tcField(focused:invalid:)`,
  `tcSwipe(_:)` (the neutral fill, or `.destructive`), `tcButton`,
  `TCButtonRow`, `tcChosen`, `tcToast`, `TCSegmented` (`.content` or
  `.floating`), `Bones`, `EmptyState`, `ThreadRow(row:quiet:)` and the status
  table (`StatusMark` in the client package, drawn by `StatusDot`).
  `\.columnGround` says which ground a column wears: `ShellSplit` sets the
  sidebar column's to `.sidebar` in a split pose and `.page` otherwise,
  `tcSheet` sets `.popover` inside every sheet along with the root look.
  In a sheet (`\.columnGround == .popover`) both forms centre the title
  between Cancel and the verb. `TitleBar.leading` (Design/Lists.swift,
  true) is the one switch back to the bar's own inline title.
  `TabBarLook.apply()` (Design/Controls.swift, also from `Caret.accent()`)
  sets the tab bar's chosen ink to `foreground`; the glass tab bar draws
  its own chosen pill and ignores an indicator image, so `indicator` is
  off. The root's three inks are `InkStyle`s (Design/RootLook.swift), each
  at half strength where its control is disabled, so a bar's Save, a text
  button and a menu row dim as the system's would. The standard each piece
  draws is docs/IOS-DESIGN.md "Visual system". The kit keeps no shim; three
  thread files keep an old call shape of their own marked `// shim: goes at
  the Hold` (Thread/ToolChip.swift, TranscriptRows.swift, AgentSteps.swift).

- scripts/ios-look-guard.test.ts holds the look: no system colour, SF
  Symbol (but `IOS_SYSTEM_SYMBOLS`), grouped list, large title,
  `ContentUnavailableView` but the search form, glass or a `Material`
  outside Design/, bordered button, redaction or `Shimmer(` in any Swift
  file of the app, the share extension or the Live Activity. A comment, and
  a line that carries `// shim: goes at the Hold`, are not read.
  scripts/lib/ios-look-pending.ts names what it skips: `PENDING`, the
  folders and files of a piece not yet brought over (empty now: every
  screen is held); and `EXCEPTIONS`, the places that keep a pattern on
  purpose, each with its reason: the look gallery's System page, which draws
  the system's bordered buttons and names the accent colour to compare them
  with the kit's (Design/LookGallery.swift), the bones' own redaction
  (Design/Bones.swift), Control Center's SF Symbols
  (Activity/CaptureControls.swift) and the DEBUG activity gallery's
  stand-in for the lock screen's material (Push/ActivityGallery.swift). The
  guard fails on a pending path that no longer exists. UITests/LookTests.swift opens its menu and alert and keeps a
  screenshot of each (`xcodebuild test-without-building
  -only-testing:TempCodeUITests/LookTests`, under the lease; `xcrun
  xcresulttool export attachments` takes the PNGs out).
- `ios/TempCodeClient` (Swift 6 package on the contract package) is the
  phone's connection runtime: `TempCodeSocket` mirrors the desktop supervisor
  (ticket, hello checked against the paired id and contract, jittered backoff
  to 5 min reset after 30 s up, probes on foreground/online/retry, a 10 s
  background grace), `Subscriptions` opens and resumes a thread with one
  `session.events {subscribe: true}` from `afterSeq` (with `afterTs`) and
  honours `reset` ("A thread's open is one ask" below), `SessionCache` is the sqlite3 mirror a cold launch paints from,
  `EnvironmentClient` is what SwiftUI observes; it reconciles its session
  list with `session.changes` from the cursor the cache kept and lists
  whole on `reset`, with no cursor or on an older host (the return flow:
  docs/IOS-DESIGN.md "Background"). A thread's transcript always opens at its
  bottom, a cold launch's restored thread too, and the app coming back finds
  the reader where they were (`TranscriptLanding` in the client package, `LaunchRestore` in
  Shell/Navigation.swift); only a route that names a row (a search hit, a
  notification) lands on it. Its README has the state
  table and the L3/L4 extension points. `ios/TempCode` is the read-only
  SwiftUI app, generated by `xcodegen` from `project.yml`. Home is the
  desktop's sidebar in two pushed levels (docs/IOS-DESIGN.md "Information
  architecture"): Home lists the workspaces (linked copies as one row) with
  the rail's one status mark (paused, needs you, working with the running
  thread's title, unread) and a Chats row; `Route.workspace(key:)`
  (Shell/WorkspaceScreen.swift) is the middle sidebar: each project as the
  desktop's project card (Shell/ProjectCardView.swift on the package's
  `ProjectCards.card`, Shell/ProjectCard.swift, a port of sidebarRows.ts
  `cardLines`/`masterBlock`/`cardCounts` and projectCardModel.ts: the name,
  the branch line and the mode, then needs you and failed roots as lines
  (never counted), master blocks with `lead`, working and watching, paused,
  unread (never the thread on screen, `EnvironmentClient.visibleThread`, nor
  a housed one, but a master holding an unseen `unreported` batch thread
  reads unseen itself, `ThreadGroups.group`), a page of 32 then "N more", and "N dormant", "N archived"
  or "No threads"; a pin earns no line; on the group fill, `Surface.group`
  and `CardMetrics` in Tokens.swift; a needs-you or failed detail drawn as
  plain words, `InlineMarkdown.plain`; a line opens its thread in its shell,
  elsewhere the shell on its landing, a long press or the ellipsis the
  project's menu), then the stray chats 16 pt under the cards.
  `Route.project(key:thread:seq:)` (Shell/ProjectShell.swift) is a project's
  place in the DETAIL column, the desktop's project home: the strip, then
  the thread its chip selects (`ThreadScreen`) or the project's draft (an
  empty body and Shell/DraftComposer.swift: the A10 box as `ComposerBox`,
  the A11 row with the draft's own mode, and the draft row with the type,
  "Name this thread" (80 characters, `ProjectDraft.title`, sent as
  `session.create { title }`) and Master for a chat (operate); over the box
  Shell/DraftWhere.swift, where it files and the computer it runs on
  (`DraftPlaces`, `DraftSeat`, `DraftDestination` in Client/DraftPlaces.swift,
  pure; the calls in Client/DraftHost.swift). A repo's draft in a job sends
  `scope: work` with `fromJob`, which asks approve of the key; a pick in the
  same shell sets `ProjectDraft.filed`, one in another moves the draft to
  that shell's key (`ProjectDrafts.move`). `NewThreadPresenter.start(tab:place:)`
  starts one from a page's heading; the client's
  `ProjectDraftStore`, one draft per link key or `loose:<workspace>`, 64
  keys for 30 days in UserDefaults `project.drafts.v1` written after 500 ms
  of quiet (`flush` when the draft leaves the screen or the app the
  foreground), photos in memory, Chats and Work Chats one each under their own
  keys, sent with `workspaceId: null` to the computer `ChatSeat` answers; the first send waits for the host's
  catalog (`DraftSend.canSend`; a host switch reloads it, `CatalogLoad`) and
  is `session.create { firstMessage }`, or create, upload, send and
  `session.archive` on a failed send, `sendDraft`, carrying the model and
  effort the picker shows (the draft's saved pick only seeds it); the
  catalog load keys on the host and its link (`CatalogLoad.Trigger`), so a
  draft opened while its host was down asks again when it comes up, its row
  reading "Waiting for <host>" meanwhile, and an ask the host answers with
  an error is asked once more after 2 s, then reads "Couldn't load models"
  with Retry, on the draft and the thread composer alike (`CatalogLoad.failed`;
  the seam `TEMP_CODE_FAIL_ANSWERS=method:count` on an isolated instance,
  src/main/server/answerSeams.ts); while it runs the button
  spins and the strip draws its chip (`DraftSending`, live until the meta
  lands); the box empties at the click (`ProjectDraftStore.take`: what was
  sent rides the chip, what is typed meanwhile is the next draft) and only a
  failed create gives the sent text, name and photos back (`restore`); it
  opens the thread in the shell; every New thread focuses the draft through
  one call, `NewThreadPresenter.start(in:type:)`, a scope's key in); `key` is the strip scope's
  key (a project's `ProjectPairs.key`, `loose:…` for a workspace's loose
  chats), `thread` the chip id `<env>:<sid>`. `ShellPaths.place` puts every
  root of a project or of a workspace's loose chats in its shell, a
  subagent pushed over its root's, a chat outside every workspace in Chats'
  (Work Chats') own, `chats` and `work-chats`;
  `ShellPaths.land` (a card's tap, `ShellNavigator.openProject`) picks
  `ProjectLanding`'s active thread, else the last one on screen there
  (`ShellLandingStore`, `shell.landing.v1`, per scope key), else the draft,
  and moves nothing while that shell is open; `ShellPaths.identity` keeps
  the shell one screen across its threads. The rules are the package's `HomeSections` (`home`, `workspace`,
  `project`, `RailStatus`, `isActive`; ThreadGroups.swift
  `masters`/`batchHome`), pure over `HomeHostInput` values (ProjectCardTests
  holds the card); the app's `HomeRows` adapts the clients,
  Shell/ShellRows.swift holds the shared rows and `NewThreadPresenter` (New
  thread focuses the place's draft), and `HomeSlots`
  (Shell/HomeSlots.swift) is where sibling features plug in (host notes,
  host and project menus, project settings, the plan chip and the menu's
  Project Plan row, the host's trailing mark). On the iPhone Duo (plan 1) Home and Search are each one
  `NavigationSplitView` on a `ShellNavigator` (Shell/ShellSplit.swift,
  ShellNavigator.swift: the sidebar's routes, the detail's root and stack,
  `open(route)` placing a route by `ShellPaths.column(of:)` and a thread in
  its shell by `ShellPaths.place`; a notification tap opens Home's shell, a
  search hit the same shell in Search's detail; a thread opened bare before
  its host listed it moves into its shell when the list lands, or when a
  later push names it or the host's workspaces or projects push lands (a
  walk cut short settles nothing; the shell reads the client's stamps,
  `completeLists`, `catalogStamp` and `watchPlacing`, never its sessions;
  `ShellPaths.relisted`, `awaitsListing`), the pose is the
  client package's `ShellPose` published as `\.shellPose` (read it, never
  `horizontalSizeClass`, for a shell decision), the thread strip
  (Shell/ThreadStrip.swift over the package's `ThreadStrip` and
  `StripChip.look`, `StripMetrics` in Tokens.swift) sits at the project
  shell's top in every pose (a 40 pt live row, the status mark in the chip's
  one glyph slot, a selected chip keeping its slot until another is
  selected, New Thread after it, leading the row in words when no chip is
  live; regular width adds the 32 pt shelf,
  compact width the Recent menu with Archived Threads at its foot), and the place is remembered under
  `navigation.memory.v3` (`NavigationSnapshot`; a v2 snapshot gives back its
  tab alone, `NavigationSnapshot.restore`; the Inbox's path has its own
  key); docs/IOS-DESIGN.md "Information architecture" and "iPhone Duo".
- The thread screens (L4) live in `ios/TempCode/Sources/Thread/`; the entry
  the shell routes to is `ThreadScreen(client:sessionId:targetSeq:)`, one
  screen for every type and for a subagent's detail. Its frame (the header
  with the status subtitle and the inline rename, the segmented control
  whose pill is bound to the pager, the agents button and the menu, the
  gone line) is `Sources/Thread/Frame/`, drawing the client package's
  `Rendering/ThreadFrame.swift` (`ThreadKind`, `ThreadSegment`,
  `ThreadPhase`, `SegmentRules`, `ThreadHeaderLine`, `ThreadMenuItem`: pure,
  tested in ThreadFrameTests). In a project's shell (`shellTitle:` from
  `ProjectShell`) the bar's title is the project's name and the subtitle
  goes (`ThreadHeaderLine.subtitle(inShell:)`), the account chip stands
  alone under the name and is the
  menu's "Account…" (the same AccountMenu sheet), and the trailing group is
  the plan chip, the one button for the thread's things and the menu; a subagent's screen
  and a bare chat keep the thread's own header. The thread's things are
  `Thread/ThreadThingsSheet.swift` (phone and Duo; the iPad has its panel): what runs with
  a Stop, then agents, changes with Undo and Keep, the review, results, notes and
  resources, over the client's `Client/ThreadThingsClient.swift` (`running.get`,
  `running.stop`, `reviews.view`, `checkpoint.*`, `session.compact`; each answers nil
  from a host before it) and the pure `ThreadThings`, `RunningWords` and
  `ReviewStory` (ThreadThingsTests; the last two port src/shared/runningWords.ts and
  reviewWords.ts, so a change there is made here). `ThreadNeedLine` says what the
  thread's agents wait for over the composer, `ThreadBoxes` keeps each thread's
  unsent box (`ThreadDrafts` on disk). `TC_TEST_SHEET=things|changes|review|results|notes`
  opens the sheet or its page. The screen's pose on the iPhone Duo (the pager or two
  panes by its own size class and width, the columns from the fold's
  division band, the 768 pt measure, the transcript's reflow) is
  `Rendering/ThreadPose.swift` (`ThreadPose`, `TwoPaneColumns`: the chat
  keeps 360, the hero yields first, a board fits its widest task within
  320–672 and half; `ReadingMeasure`: the transcript at 768, a document at
  640, `cap(for:)` by segment, the composer on the column's edges, and a
  slot that takes room on its own solid band, `ComposerSlot.backing`;
  `TranscriptReflow`; tested in ThreadPoseTests and ComposerSlotTests; the
  sidebar's 260 pt is `SidebarColumn` in Shell/ShellPose.swift, tested in
  ShellPoseTests), and the
  27.1 reads (`Duo.divisionBand`, `\.tcVerticalBar`, `BarRegionProbe`) are
  `Design/Duo.swift` behind a runtime `#available` (docs/IOS-DESIGN.md "The thread
  screen on the iPhone Duo"). The models they read
  are the client package's `Rendering/`: `ThreadFold` (the desktop's fold
  with round, todo and pass stamps and the `BoardState` of todos.ts; a
  `notice` row keeps its whole payload on `SystemLine.notice`, an error
  row the host's verdict on `SystemLine.failure`, a user row its
  `preamble`), the
  `Board`, `ResearchBoard`, `Fleet`, `PlanDoc` and `Inbox` selectors (the
  Inbox's sort, status words, seen marks and the patch split by file), the
  `MarkdownCache` that parses rows off the main actor (ahead of their
  mount for the transcript's window, `prefetch` inside one `prefetchPass`
  that asks only for a reply new to the range or changed, `PrefetchLedger`;
  a row whose parse has not
  landed keeps its height undrawn, never plain text first) and a streaming
  row's changed block only, on it (`streamingDocument`, the last block's
  open inline spans closed first by `MarkdownClose`, the desktop's remend),
  `TranscriptRows`
  (entries → the list's rows, the desktop's transcriptRows.ts: an item,
  a group of everything between two paragraphs (`ActivityGroup`: a lone
  step is its own row under the same key; `GroupFold` opens the working
  group at two steps, shows its newest five, folds at least 0.6 s after
  the work moves on and only with the reader at the bottom, and a
  person's hand decides from then on, kept by group key in `GroupHands`
  outside the row), a turn's end row, its working line then its closing
  line, one per turn (a message landing mid-turn, `joins`, is a bubble
  inside it); stable ids, never two rows on one key; settled turns reuse
  their rows from `RowKeyMemory`; `RowGap.above` the desktop's ROW_GAP),
  `ToolPhrase` (the
  desktop's toolPhrase.ts), `GroupPhrase` (groupPhrase.ts, over
  `GroupStep` tool and host steps: heard from, the batch, tasks finished,
  gate, review, pass, hand-off, batch merge, away), `ActionRow` (the
  desktop's actionModel.ts: verb, object, counts, what a row opens) and
  `Rendering/AgentSteps.swift` (`AgentTitle` = agentTitle.ts, `WaitSteps` =
  agentSteps.ts, `FoldedStep` = isFoldedStep, stepRows and spawnedNames,
  `AgentsCue` = agentsCue), all tested; the fold stamps each `agent-spawned`
  child on its `spawn_agent` call (`ToolItem.spawned`, a row of its own only
  with no call of the turn to stand on), marks the batch's own report
  (`SystemLine.batch`), stops a compaction its turn left open
  (`CompactionItem.stoppedTs`) and draws no row for `background-tasks`; `threads[id].fold`
  stays current incrementally. The transcript's two seams for sibling
  threads: `StreamingAssistantRow` (`Thread/StreamingRow.swift`, the
  streaming reveal) and `MediaImage` (a picture by its path, read as
  "Files anywhere" says). The implementation board is
  `Thread/ImplementationBoardView.swift` with `BoardStyles.swift` and
  `BoardOutcomes.swift` (gate and review rows from `RoundData.outcomes`,
  the words from `BoardSections.swift`'s `GateLine` and `ReviewLine`);
  docs/IOS-DESIGN.md "Implementation: the board is the hero" is its spec.
  An agent's `html_render` page is its own transcript row
  (`Thread/HtmlRenderView.swift`: `HtmlRenderRow`, a touchless WKWebView
  sized by the client package's `Rendering/HtmlRender.swift`
  `frameHeight`, themed from the phone's colours; a tap pushes
  `HtmlRenderScreen` with Share and links in Safari), read by
  `EnvironmentClient.page` ("Files anywhere") and kept by `HtmlPages`; the test server seeds
  one in "Why is the build slow?" and `TC_PROOF_SET=page` shoots it.
  The diff screen's model and parsers are the client package's
  `Rendering/DiffDocument.swift` (`DiffDocument.from(edits:)`,
  `from(patch:file:)`, `DiffLayout`) with their suite, and `DiffRoute`,
  `LinesDiffRoute` and `PatchDiffRoute` are the three ways into
  `DiffScreen`. The plan or report file is read with
  `file.read` (in the subset since L4), polled 1.5 s running / 8 s idle
  while the screen shows; the plan page parses it with the client package's
  `PlanDocument` (nested and task lists, tables, frontmatter, sections) and
  paints from `PlanPages`' disk cache before the first read answers. A
  project-plan thread renders through `ProjectPlanView` (the client
  package's `ProjectPlan` parser, milestone rows that tick over
  `projectPlan.tick`, the options card after `status: complete`, the Home
  chip in `ProjectPlanChip.swift` through the `projectTrailing` Home slot). The
  fleet surfaces are `Thread/FleetStyles.swift` (the agent row and its
  pieces, `FleetSections`, `FleetGather` over every paired host,
  `AgentDetailRoute`), `SubagentListScreen(client:rootSessionId:)` and
  `AgentDetailScreen(client:agentId:parentCwd:hostName:)`
  (docs/IOS-DESIGN.md "Orchestration"). A Work subagent's page draws one row
  under `AgentIdentity` for the file it is on: `AgentFile.item`
  (Work/Items/AgentFile.swift, AgentFileTests) takes the newest thing of
  `SessionMeta.working` and answers its item only while the root's pane, read
  on the root's host (`PanelHome.root`), holds it open; the row is
  `FilesRowLabel` with the kind's glyph, and a tap is a `Route.file` link on
  the stack the page is in, so Back returns to the agent. No item, a stale id
  or a closed tab: no row. DEBUG launch hooks (`TC_TEST_SEGMENT`,
  `TC_TEST_OPEN=chip|group|diff|page|agent|agents|rename|agent-detail|report|source|item|item-diff|account`,
  `TC_TEST_SCROLL=1`, the Search tab's `TC_TEST_SEARCH=<query>` and
  `TC_TEST_SEARCH_SCOPE=files`, and L5's
  `TC_TEST_ACTION=send:<text>|steer:<text>|stop|approve|deny|answer:<label>|start-build|
  rename:<title>|pin|archive|new-chat` and `TC_TEST_SHEET=start|new`) exist
  for the proof only; an action runs once, on the screen the launch route
  opened, through the same calls the buttons make. The test server's
  `TC_TEST_FLEET=large` seeds a twelve-agent fleet in all four groups.
- Streaming (27, rewritten by the desktop-pass A4): `Rendering/SmoothText.swift`
  is the desktop's jitter buffer in Swift as of 0b82ddad (`Pacer`, the rate
  window, the 250 ms seeded lead, the catch-up, `revealCut`'s whole-word
  steps every 100 ms with the desktop's later holds: an open fence's code
  line until its newline, then `revealLineHold` 0.6 s, and a table row of
  bare pipes; `SmoothTextReveal` on a timer `RevealClock`, no
  display link; UTF-16 positions; born-live rows through the client
  package's `BornRows`, claimed by TranscriptView on appearance, a reply
  that lands in one step kept on the streaming render until its fade by
  `StreamRowRule`), and the
  thread screen names its thread with
  `session.focus { sessionId, shown }` (`FocusSignal`, in the phone's
  subset); the fold gives a partial-born tool item a
  provisional id and the final row's seq, folds `live-edits` into the
  running edit tool by path (`ToolItem.live`, `ThreadFold.liveEdits`), and
  `EnvironmentClient.append` applies a batch in place;
  `Thread/StreamingRow.swift` holds the streaming assistant row; the phrase fade (A5) is the client package's
  `Rendering/StreamReveal.swift` (`StreamRevealLedger`: a ledger per block
  by its first 32 characters without their marks, the settled prefix and
  at most four steps younger than `revealFade` as runs, a block whose
  marks alone were rewritten keeping what it showed (`shownEnd`), a
  reparsed block fading whole, none before arming or under reduced motion;
  `RevealDrain`, the turns still revealing, which the closing line waits
  on, each row reporting under its turn's opener, a steer's reply too,
  `TranscriptRows.turnKeys`) drawn by
  `Thread/StreamFade.swift` (`StreamFadeRenderer`, a `TextRenderer` under a
  `TimelineView` that runs only while a run is young, over a `Text`
  interpolated from the runs; prose blocks only, never code or tables); a
  row stays on the streaming render until its drain and last fade are
  done, then swaps to the settled parse, which equals
  `streamingDocument(settled: true)` (MarkdownSettleTests); the scenario
  runner's reveal, fade and drain checks live in
  `Rendering/TranscriptScenarioReveal.swift`, its hold, morph and
  closing-line checks in `Rendering/TranscriptScenarioLine.swift`;
  `FollowRule.atBottom`
  decides the reader's place (only their own scroll or a deliberate scroll
  to a row leaves the bottom; growth under them pins), nothing pins while
  their finger is down or the list decelerates (`FollowRule.write(readerMoving:)`),
  pins coalesce to one per main-queue turn (`PinQueue`) and scroll only
  when the list's own layout pass did not keep the end
  (`FollowRule.bottomOffset`), a page joining above holds the reader's row
  by what it moved on screen (`WindowJoin`, `GrowthChain`, `ScrollSpeed`),
  an opening shows once the list rests (`LandingCover`), a tap that
  resizes its row in place (a group's line, a step's body, a gate log, Show
  more) glides on the layout spring through `TranscriptFollow.resize`
  (`FollowRule.Event.handResize`: a reader at the bottom followed on the same
  spring, one up left still; UIKit runs it, `ListGlide`, since a `List`
  animates no cell from a SwiftUI transaction; no pin while `HandGlide` runs;
  proof `TC_PROOF_SET=glide`, scripts/lib/group_glide_check.py), the closing line
  believes the drain for `TurnLineTracker.drainBound` past the turn's end
  and no longer, and TranscriptView's DEBUG `TranscriptTrace`
  notes every scroll write and every offset drop that stays two frames
  (`write`, `jumpUp` in layout-events.json), which the transcript set
  fails on; the test server's `POST /scenario` gives each play its own ids
  (`uniqueScenarioIds`); `Thread/ActionGroup.swift` a group and its
  steps, one tree for a lone row and a table (`ActionLine.swift` the step
  grid; a thought is no row: only a group opened by hand shows one, as
  "Thought"; while the turn is open a streaming thought is no step and a
  call the working line tells is a step with no row, `TranscriptRows.rows`;
  a running step is the still dot, and a step whose turn is over draws
  settled; `Thread/AgentSteps.swift` draws the host's steps in a run, a
  wait's agents and a batch spawn's children as `AgentStepLine` and
  `SpawnChildLine` with a still `StepStateMark`, every transcript notice
  on the one `NoticeLine`, and the compaction as one `CompactionLine`;
  the toolbar's `AgentsButton` draws the `AgentsCue`); a
  turn's end row is one row from Send to the
  close, `TurnLineRow` (`Thread/WorkingLine.swift`, over the client
  package's `TurnLineInput` and `TurnLineModel` in `Rendering/TurnLine.swift`
  and `LinePhase`, read from one scan of the turn, `TurnTell`, and made
  once for a build of the turn, `LinePhaseMemo`): the working line (`WorkingMark`, the words in
  `WorkingText`'s shimmer, each phase held 300 ms and changed through
  `Design/MorphText.swift`; a lone running computer call says the host's
  words, "Waiting for another thread's turn on the Mac" while held), folded while a card waits or the thread is
  paused, Stopped after a Stop, and "Worked for …" once `RevealDrain`
  says the turn's rows are done revealing, then the busy line (the host's `busyWith.line`) under
  the last turn while the thread watches; a turn's end ends every text
  still streaming (`ThreadFold.closeUserTurns`); the header's subtitle
  says no phase. The test server's
  `POST /stream` plays a bursty turn with a growing Edit and live edits.
- Settings (thread 5): `ios/TempCode/Sources/Shell/{SettingsView,HostsView,
  AddEnvironmentSheet,SettingsStyles}.swift` are the SwiftUI alone; every
  word they say (`HostState`, `ConnectionWord`, `HostFix`, `HostBuildLine`,
  `HostPushWord`, the `Capability` titles) and `forgetHost` (which sends
  `remote.push.unregister` on the host before removing the key) live in the
  client package's `Shell/HostPresentation.swift` with their tests; the
  `settings` proof set shoots them with `TC_TEST_OPEN=usage|usage-accounts|away|away-history|appearance|new-threads|models`
  (a page of Settings, `SettingsProofPage`) or `TC_TEST_OPEN=host` (pushed through
  the stack's path) and `TC_TEST_SHEET=pair|pair-error`.
- iPhone Duo (plan 4, the toolchain and the proof): every iOS script picks
  its Xcode through scripts/ios-xcode.sh (`bun run ios:xcode`: DEVELOPER_DIR
  passes through, else TC_XCODE, else the highest-versioned
  /Applications/Xcode*.app with a tie to the non-beta, refused below
  TC_XCODE_MIN, 27.1 for the app and 0 for the packages; never `sort -V` on
  file names, which chose the 27.0 beta over the 27.1 release). `bun run
  ios:duo:check` (scripts/ios-duo-check.sh; `-- --create` makes the
  simulator, `-- --device` wants the phone) names what a Duo pass needs;
  scripts/ios-duo-pose.sh `<udid> <pose>|lit|state` poses the "TempCode Duo"
  simulator over `hinge` (brew artemnovichkov/tap/hinge) and reads the lit
  panel from `devicectl device info displays`. The poses are `folded|fp`,
  `folded-landscape|fl`, `unfolded|ul`, `unfolded-portrait|up`, `half-open|ho`,
  `tabletop|tt` (`DuoPose` in the client package is the table; half-open and
  tabletop are told from the open windows by the hinge alone). `TC_DUO_POSE=<pose>` is an
  axis on every proof set (the Duo by default, the lit panel captured, shots
  in `shots/<pose>/`, each shot's layout report in `layout/<pose>/` checked
  against the pose's row by `pose_check`; `fold <pose>` with the app running;
  `duo_shot` is `shot` under the axis; `TC_DUO_POSE=none` runs the Work parts m1 to m5, which start folded, on
  the ordinary iPhone); `TC_PROOF_SET=duo` (paired with the
  acting key) is every pose's seed shots, the thread matrix of
  docs/IOS-DESIGN.md "The thread screen on the iPhone Duo" in
  `duo_shots_shell|thread|sheets` (one seeded thread per type in unfolded,
  unfolded-portrait and half-open, the sidebar shown and hidden
  (`TC_TEST_SIDEBAR`), light and dark, the keyboard up, accessibility-large;
  each shot's `pose-<sessionId>.json` copied beside its report as
  `<name>.pose.json`) and the fold cycle (`duo_fold_cycle`: a streaming
  implementation thread with a draft and an undecided approval, run at the
  bottom and 700 pt up, four shots and a .mov each). `pose_check` is
  scripts/lib/duo_pose_check.py: the pose's row, the dock's rule, and per
  thread shot the sidebar (its state as asked; beside the thread 260-320 pt,
  iOS 27.1 holding it at 320, half open up to the fold; the column from its
  edge, half open past the fold's band, to the window less its safe area), the mode and columns `ThreadPose`
  gives that column (a board beside the sidebar is the pager, by the
  person's choice: no UIKit workaround), the measure (768, or the column
  less 32), the composer on the column's edges and the dock's band
  (scripts/lib/duo_band.py: the dock its parts' height, the band and the bar
  no taller); scripts/lib/
  duo_fold_check.py holds the fold run to the route, the draft
  (`notes.draftChars`), one hSize, window and sidebar change per step,
  `revealedUnits` never decreasing, the reader's end or `topRow` kept, no
  row made twice and the dock band at every stop; `duo_unfold_idle` unfolds
  each type at rest live; scripts/ios-duo-checks.test.ts tests both. The app writes
  `Documents/layout-report.json` and `layout-events.json` (500 events, merged by the fold run's scripts/lib/duo_fold_sampler.py) from
  `LayoutProbe` (ios/TempCode/Sources/Shell/LayoutProbe.swift, DEBUG, on
  RootView's root; `LayoutProbe.note(key, value)` from any view, inside `#if DEBUG` (scripts/ios-debug-guard.test.ts refuses a DEBUG-only type outside one; every proof set compiles Release first); the shell notes `sidebar`, `sidebar.width` and `split.width`, the thread screen `columns`, `measure` and `body.frame`, the dock `composer.frame`, `slot.frame`, `dock.backing` and `draftChars`;
  `LayoutProbe.route` from RootView and ThreadScreen). project.yml allows a
  phone portrait and both landscapes and an iPad all four, and names the
  iPhone and iPad family (`TARGETED_DEVICE_FAMILY: "1,2"`) on every target
  (scripts/ios-project.test.ts pins both); 27.1
  symbols live in the app target under a runtime `#available` only. `bun run
  ios:device:duo` is the Ad Hoc build on the Duo (TC_DEVICE_MODEL=iPhone19,4;
  scripts/lib/pick-device.py picks connected over paired, never a simulator).
  docs/IOS-DESIGN.md "iPhone Duo" has the pose table and the on-device list.
- iPhone Duo (plan 3): every sheet is shaped by the client package's
  `SheetRules.shape(kind, in: window)` (`Shell/DuoLayout.swift`: form,
  editor, picker, field, confirm, document) through `tcSheet(kind)`
  (`Design/SheetShape.swift`, which also publishes `\.windowClasses` from
  RootView's outermost modifier); `ToastMeasure` caps the fleet toast at 440 pt;
  `highVisibility()` and `horizontalOnly()` (`Design/BarItems.swift`) are the
  bar items' 27.x rules. Hooks for the `duo` set:
  `TC_TEST_SHEET=rename|notes|project-settings|preamble|milestone` (rename on
  the first thread row on screen, so launch with `TC_TEST_ROUTE=archived`).
  docs/IOS-DESIGN.md "iPhone Duo".
- Host names: every host calls itself by its one name (`host.name`, else
  macOS's Computer Name, else its hostname without the network's domain;
  `hostLabel()`, src/main/hostLabel.ts; the rule src/shared/hostNames.ts,
  the phone's `HostNames` in the client package) in both hellos (the socket's
  carries `name` and the hardware stamp), peer.register, notices and the hub,
  and a rename arrives as a `host-name` push; the phone labels
  each client by it (short unless two would read the same; a Settings →
  Computers rename is `customName` and wins), its pairing sheet asks no name and
  names the key for the phone; the box drops a relay row superseded by the
  same machine under a new id or down 14 days (`HostRelay.prune`), the phone
  a past identity on arrival (`HostNames.pastIdentities`), both by the
  hardware stamp alone, never by name (a row with no stamp never folds).
  docs/box.md "The relay"; several-computers.md "One name per computer".
- Relayed hosts (thread 29, the phone side of the box's relay): a host the
  box relays is a client of its own in `ClientRegistry` on the box's
  `/ws?host=<id>` lane with the box's key (`PairedEnvironment.via`,
  `isRelayed`, `keyOwner`, `socketURL`); `Client/RelayedHosts.swift` is the
  store (`RelayedHosts`, `relayed.json` beside `environments.json`, fed by
  the carrier's hello `hosts`, the `presence` push and a lane's hello
  `presence`), `RelayState` (the one word, read from link/screen/power in
  the wire's order), `RelayWords` (every sentence: the row line, the
  subline, the strip line for locked, the held and reconnecting lines) and
  `RelayRefusal` (`unavailable: …` / `linkDown: …` parsed to one line); the
  registry syncs the union of stored and relayed environments and seeds
  each relayed client's `presence` before its socket starts; the socket's
  `setHostReachable` holds a lane the box says is down (no attempt, no
  Retry) and tries at once when it is back; `relayBlock` folds into
  `operateBlock`/`approveBlock` (asleep and unreachable block, locked keeps
  Send). Views: `Shell/Hosts/PresenceLine.swift` (`PresenceLine`,
  `HostSubline`, `RelayStripLine`) and `RelayedHostRow.swift` (the row under
  its carrier in Settings → Computers, the detail with no key, Pair Again or
  Forget); hooks: HostsView (the relayed rows, the relayed detail, the
  Forget copy), `HomeSlots.hostSubline` + HomeView's host header + RootView,
  WorkingStrip's idle arm, StatusLine's words and Retry rule,
  `PushRegistrar.sync`'s guard. Tests: RelayWordsTests, RelayedHostsTests,
  the socket's `setHostReachable` cases, and `LiveRelayTests` in
  LiveServerTests.swift (enabled by `TC_TEST_RELAY_HOSTS`, which
  scripts/ios-client-test.ts passes from thread 28's `relayHosts` seed).
  docs/IOS-DESIGN.md "Hosts through the box".
- Host activity (thread 21): the host detail's Activity slot is
  `ios/TempCode/Sources/Shell/Hosts/` (`HostActivitySections`: Build with
  the `+N` drift mark, Deploy Master and the log sheet; the Mac bridge's
  calls on a box's detail with Stop; Devices per Mac), every loop in
  one `ActivityPollers`; the drift mark also fills Home's `hostTrailing`
  slot. The stores are the client package's `Client/HostExtras.swift`
  (`HostExtras` on `EnvironmentClient.extras`, and `MasterReleaseWatcher`,
  which reads master's release.json from GitHub itself) and the words
  `Client/HostExtrasText.swift`, ported from the desktop's, with their
  suites. The wire it reads: `host.devices*`, `host.simulator.*`,
  `host.device.openXcode`, `host.deployStatus`/`deploy`/`log` (admin),
  and `macBridge.activity`/`stop` (the harness and memory Sync section went in J2, for the box's
  one record a kind, below), with the `host.devices` and `host-log`
  pushes in the subset. The fleet (J2; `run(.fleet)`) asks `hosts.facts` at
  open, after a reconnect and every 5 minutes, takes the `hosts` pushes
  between, and the last loop to end sends `hosts.unwatch`; a read or push
  that changes nothing leaves `fleet` unwritten (HostExtrasTests). The test server seeds a saved host "box", two Mac
  bridge calls for it (`MacBridge.seed`, behind `TEMP_CODE_E2E_SEED`), a
  finished deploy (`TEMP_CODE_DEPLOY_DIR`) and an admin key
  (`adminPairing`), beside thread 26's fake devices;
  `TC_PROOF_SET=host-extras` shoots it (`TC_TEST_SHEET=deploy-log` opens
  the log).
- Steering (L5): `ios/TempCode/Sources/Thread/Composer.swift` (the
  desktop's composer box on every segment, drawn as one Liquid Glass shape
  at radius 12 floating over the transcript on
  the transcript's column edges: `+` at the left (28 pt, 44 pt hit; Add photos, Take photo and Add files as a menu;
  it and the button grow with the type up to 44 pt, `ComposerHeight.control`), the
  field in the prose type, the one button at the right, a 28 pt circle on
  prominent glass; 46 pt empty, 22 pt more a line up to six lines (160 pt),
  then it scrolls; a keystroke snaps the height, a paste of more than one
  line eases it over `base`. The button is the desktop's `SendButton` on the
  client package's `ComposerRules` and `ComposerIntent`: Send; steer (the
  corner glyph) mid-turn with text or a photo, `queue.add { steer: true }`
  as the desktop's composer (`steer` in Actions: the host's `steered`
  answer, its user row's `steerId` and the `steer` rows put Sent, then
  Received, under the bubble; a photo's queued answer goes in through
  `queue.steer`); Pause (`session.pause`) mid-turn with
  the box empty; a paused thread's text queues; a long press mid-turn with
  text shows the queue glyph until release and queues for the next turn
  (`queue.add`); a watching master's button is Send; the glyphs trade on the
  icon swap; `ComposerHeight` holds the box's numbers. Glass goes through
  `Design/Glass.swift` alone; `ComposerRow.swift`, the row under the
  box (24 pt, 4 pt under it, always there: the model and its effort as one
  menu, catalog then Effort, the pick riding the next send; a thread
  keeps its own model when the catalog lacks it (a newer host's model on
  an older phone: the chip reads the id by `ModelName`, an effort pick
  sends the level alone; `ComposerModel.settle`), and an effort word this
  build does not know reads as the word capitalised (`effortWord`).
  Persistent is a known effort from 2026-12-11 (`Reasoning.persistent`,
  read "Persistent" by `Reasoning.label` and `.title`): the Effort menu
  lists the levels of the host's own row in the host's order, so it is last
  on GPT-6.3 Astra and absent elsewhere, with no mark of its own; the
  plan's free ladder (`PlanBuild.allLevels`) leaves it out, as the
  desktop's does; a time that is the end of a persistent turn's day says
  so in its detail (`EtaWords.persistentBasis`, `EtaBasis.budget`); on a
  thread whose model row lists `speedTiers`, then Speed (Standard, Fast,
  Ultrafast as the desktop's lib/speed.ts reads them, `speedChoices`) over
  `session.tune`, shown at once and put back on a refusal; the context
  meter, a 14 pt ring and the percent from `SessionMeta.context`, amber from
  85 %, a spinner while compacting; the permission mode over
  `session.permission`, read-only without approve; giving way under 400,
  368, 320 and 144 pt, never wrapping; the client package's `ComposerRow`
  and `PermissionWords`, `setPermission` and `tune` in Actions); the radius ladder and `ComposerMetrics`
  through `Design/Tokens.swift`, and no view joins facts with " · ":
  docs/IOS-DESIGN.md "The composer, the slot…", "Liquid Glass" and "Text
  hierarchy")
  with `ComposerStyles.swift` (the catalog choice, the menus, the chip, the
  card button) and `ComposerAttachments.swift` (`ComposerUpload`: photos from the system
  picker, a photo just taken, and any file from Files (a sound goes with
  its audio mime, which the host stamps `audio`; the chip a waveform
  over the file's name, the sent row's glyph a waveform), four per turn, uploaded through `attachment.begin/chunk/commit`
  as they are picked, a chip with a bar each); `WorkingStrip.swift` (the
  slot above the box, the desktop's `composerSlotOf` as the client
  package's `ComposerSlot`, which was `WorkingPhase`: while a turn works or
  waits the turn's elapsed from the click (`ThreadState.sentAt`, stamped by
  a send into a thread with no turn open and never stepped back by the
  host's `busySince`; `sending` holds the slot and the button busy from the
  click until the host's status moves, never ended by the echo alone, and
  the click is ignored once its turn closed, `ThreadState.observe`,
  `sendEcho`, `sentTurn`) and Stop, "Stopping…" while it is out; Paused with
  Stop and Continue and a master's batch line, Stopped with Resume, Queued
  with its reason and Start now, worded by `StripWords`; nothing for
  watching, failed, idle or done, and no flavour words; 28 pt kept at
  regular width (its ideal height, never what the bottom bar offers: an
  empty reserved slot once took the column after an unfold), at compact width it rises in on the layout spring and
  leaves inert on a `fast` fade); `CardActions.swift` (Allow,
  Deny and Answer under the live cards in `TranscriptRows.swift`: the
  decision shows on the tap as Allowed or Denied and goes once, a refusal
  puts the buttons back with its line, the client's `CardDecision`,
  `ThreadState.deciding` and `refusals`; the question card in the desktop's
  proportions, option rows of 28 pt; `FailureCard.swift` on the desktop's
  recipe, radius 8, 12 in, at most three actions, Retry last; a computer
  step held for the Mac, the request's `choices: run-skip` (only an older
  host sends it since 2026-12-11; the code stays for it), reads Run now
  and Skip, "Waiting for the Mac to be free", then Ran now, Skipped or
  Skipped automatically, and a computer tool's card is its title alone:
  the client package's `CardDecision` and `ApprovalShape.titleOnly`, every
  word keyed by `choices`, `approve(…, choices:)` wording the refusal); the person's
  turn is the desktop's bubble (`UserTurnRow`: trailing, the chrome fill at
  radius 12, 12 × 8, at most 85 % of the column, `UserTurnLayout`; a sent
  bubble rises 16 pt over `Motion.rise` once, other born rows fade over
  `fast`, `BornMotion` in TranscriptView.swift; the steer word morphs,
  `MorphText`, the working line's morph, its time in `TimeFormat.clock`, the
  desktop's `clockTime`, and the runner's `.steer` check holds it forward);
  `Shell/ThreadSheets.swift` (Start a build from a plan, the New thread
  sheet for a prefilled brief, both over the host's `catalog.get`;
  Rename); `Design/ThreadRowActions.swift` (swipe to pin and archive,
  context menu with rename). All of it sits on the client package's
  `Client/Actions.swift` (the gate on the key and the socket, pending
  turns, optimistic decisions, `ThreadDraft`, `TurnModel`, `start` as
  `session.start`, `pause`, `queue` as `queue.add`), `Client/Attachments.swift` (`upload`) and
  `Client/Steering.swift`; the README there has the rules. A read key
  hides nothing: the field and the cards carry the reason instead. `Client/PlanFlow.swift`
  is the plan page's state (`PlanFlowState`) and `implementPlan` over
  `plan.implement`; `Client/ProjectSettings.swift` the preamble, review and
  plan drafts the project settings sheet (`Shell/ProjectSettingsSheet.swift`)
  saves over `project.setPreamble`, `review.set` and `plans.set`, admin
  only, with the reason on a lesser key. The test server's `create` stub
  passes the host's options through and its `send` stub calls `onStored`,
  so a started build's plan link (`plan.implement`, any start with a first
  message) lands where the host puts it: in `startWith` once the first row
  is stored, not in the test server's `create`. DEBUG
  hooks: `TC_TEST_ACTION=start-now|resume|pause|queue:<text>` beside the L4 ones.
  A master opens on its Board (`ios/TempCode/Sources/Thread/Master/**`:
  MasterView, BoardHead, BoardRows, BoardTimelineView and StepConsole, the
  Rules, add, adopt and archive sheets, MasterPinButton for an operate key)
  over the client package's `Rendering/Batch.swift` (`MasterBoard`,
  `BatchSteps`, `RulesEdit`, `BoardActions`), `Client/ThreadBatch.swift` (the fleet switches' rule)
  and `Client/Batches.swift` (each master's `BatchState`); the SUBSET carries
  the batch types, the pushes and `batch.get`, `batch.board`,
  `batch.timeline`, `batch.clearNeed`,
  `batch.setRules`, `batch.stopStep`, `batch.adopt`, `batch.archive`,
  `session.setMaster` and `session.batch` (docs/IOS-DESIGN.md "Master: the
  batch is the hero"). DEBUG hooks `TC_TEST_OPEN=rules|add-thread|adopt|
  archive-done|thread-lines|seen-updates` and `TC_TEST_ACTION=stop-step|set-master`; the test server
  seeds the batch under `ios-master` with a streaming shell step, a status,
  one needs-you item and a night of timeline facts.
  **The master's board** (lane M7 of the Docket Philosophy batch,
  2026-12-07; the desktop's is docs/LAYOUT.md "Master", the wire
  docs/master-threads.md "The status, the timeline and what waits on
  him"). The rules are pure and ported from the desktop's master/
  boardModel.ts, rowBody.ts and timelineModel.ts, so the two boards sort
  one batch the same way:
  `Rendering/BoardModel.swift` (an extension of `MasterBoard`: `Group`
  needs, working, waiting, landed; `wait` and `group`; `place`, a row with
  its digest, its cause and when it settled; `limitRows`, `stepRows`,
  `openNeeds`; `waitingFold` and `landedFold`; `sections`, the list with
  its folds; `line`, a row's words by its group, with `named` the row's host
  where another linked host draws the same glyph (`namedHost`, by `HostKind`), said after
  the run fact (`BoardLine.place`, `withHost`) as master-threads.md says; `tally`, `verb`, `clock`,
  `landedWhen`; the head's `isStale`, `updatedWords` and `ageWords`;
  `needRow`; `stepFailure` and
  `stepFailureLine` (no "Failed" before words that say it);
  `boardAgents`, a row's subagents that wait on him and the ones at work),
  `Rendering/BoardTimeline.swift` (`Pages`, `withHead`, `withOlder`,
  `wantsMore`, `wantsReach`, `reaches`, `accountLines`; `dayLabel`,
  `failureWords`, `gatePlace`) and `Rendering/BoardHeld.swift` (`BoardHeld`:
  the status, a digest a child, the batch's `eta` and the seen mark;
  `BatchDelta.fold`, the desktop's `foldBatchPush`). `Client/Boards.swift` reads `batch.board`
  (`loadBoard`, and `far:` for a paired host that holds rows but not the
  master) and lands the `batch-delta`, `board` and `board-status` pushes,
  coalesced as the `batch` push is; a delta past the log held asks
  `batch.get`, once however many follow. The answer's `children` stand in
  for a child this phone's session list does not hold (`MasterBoard.metas`).
  An answer and a push that cross on the wire are applied as they reach the
  main actor, not in receive order (the wire carries no revision): the next
  push or the next read, 45 s at most, settles it. A socket whose thread on screen is the master has always
  been sent `batch-delta` in place of `batch` (boardWatch.ts): the phone
  now reads it. `Client/BoardTimelineReader.swift` pages `batch.timeline`.
  `Push/PushTarget.swift` reads `tc.need` and the notice's words;
  `NavigationRouter.pendingNeed` keeps it until the master's board has read
  its batch for that tap (never from what it held before), then `MasterView`
  asks the thread screen for the Board segment (`onShow`) and marks the
  row. A named item that is gone still opens the board; a
  notice with no id is a board's only when its words are an open item's
  title, so a master's own question stays the chat's. What the phone leaves
  out, by his rule ("keep the master view short"): the model beside a
  title that does not fit, a row's working subagents with no time (one that waits on
  him is listed, and one at work whose host has a time for it), a task list under a row, the foot. Words the phone
  sends the master as his own message: `MasterBoard.askStatus` (Ask for a
  status in the batch's ⋯, there while the status is out of date) and
  `runAgainWords` (a failed step), through `queue.add`.
  Tests: BoardModelTests, BoardTimelineTests, BoardClientTests (in
  BatchClientTests.swift) and PushTargetTests; the pure three run on the
  box in a scratch package (memory note "Box pure Swift tests"). Proof:
  `TC_PROOF_SET=master` (scripts/ios-sim-proof.sh: the board, a tapped
  needs-you notice, light and dark, and the accessibility size); under
  `TC_PAD` the same set draws the desk's.
  **The board's updates, times and busy words** (lane P2 of the same
  batch, 2026-12-07; .temp-code/plans/docket-philosophy/p2-notes.md; the
  design is docs/IOS-DESIGN.md "Master: the batch is the hero"). The board
  is one list (the Timeline page is gone): the head, Needs you, Updates,
  then Working, Waiting and Finished. Every rule is a twin of a desktop file,
  named in its header, with that file's test cases ported so the two
  cannot drift:
  `Rendering/BoardAccount.swift` (master/accountModel.ts: `items`, `timeWords` (a line's age under an hour, its
  clock time after), the
  Updates section's rows from `batch.timeline`; `said`, a thread line;
  `linesWant`, `updateTimes`, `newestUpdate`, `unseenCount`, the rule's and
  the folds' words, `stepWord`: the stored "Gate" is "Tests"),
  `Rendering/FeedSeen.swift` (master/feedSeen.ts: `FeedSeen.unseen` and
  `newer(than:)`, `SeenVisit`, the visit that holds the split still and
  tells the host what was before him; a visit that begins on the mark held
  from before takes the host's newer marks until the board's read answers
  in that visit (`read`, from `BoardFeed.boardRead`), then holds; and
  `SeenDwell`, which rows are
  readable and since when), `Rendering/EtaWords.swift`
  (src/shared/etaWords.ts: `dueClock`, `about`, `etaLive`, `laterWords`,
  `lateFact`, `noFinishParts`, `rangeWords`, `basisWords`, `etaMoveWords` (with `causeWords` and `causeSaid`, the cause the host named);
  times are formatted by hand from calendar components in the phone's
  zone, so no locale or ICU version changes a word),
  `Rendering/RunWords.swift` (src/shared/runWords.ts: `lead(of:)`,
  `lineFact`, `quietWords`, `lifeWords`, `endedWords`, `olderWatchLine`,
  `lineAge`), `Rendering/BoardTimes.swift` (boardModel.ts `comingRows`,
  rowBody.ts `rowDue`, `rowStage` and `rowFact`: `comingRows`, `due` (a range while the digest's `job.weak`),
  `openJob` (at rest with `job.between`: Working, as lib/threadGroups.ts), `RowFacts.stage`, `fact`,
  `headFinish`, `finish`, `stripEstimate`) and `Rendering/TaskTail.swift`
  (a command's output tail). `MasterBoard.sections` takes the account,
  the batch's `eta`, the settled steps and whether a host is out of reach,
  and gives `Section.times` ("Done by") and the `.coming` and `.account`
  items; `MasterBoard.line` says `digest.state`, else `busyWith.line`, with
  `own` (rowBody.ts `ownStatusLine`: the line is the status the thread posted, by where its words came from) for
  the new-line ink (`newLine`, `lookedAt`) and for when the status was posted, which stands first on the line
  (`statusWhen`, the twin of rowBody.ts `statusWhen`; on a Working row alone). `MasterBoard.fact` answers a
  `RowFact`: the amber fact and a slip stand apart from the line, a count (`run`) is one sentence with it.
  Working sorts by finish on its "Done by" and by percent on its "Done" (`WorkingSort`, five values as boardModel.ts,
  `next(_:)`, `sortValue`, `workingOrder(valueOf:)`; the choice and the held order are `BoardFeed.sort`, `held`,
  `settle`). The bar's band is `MasterBoard.DoneBand` in the `done-*` tokens (`Tint.doneLow`…), a task's time
  `MasterBoard.taskDues` (the twin of rowBody.ts `taskDues`, with `minutesIn`). An Updates entry carries the row a tap goes to
  (`BoardAccount.Item.update` and `.said` `seq`); a tapped update is seen (`SeenVisit.see`), and a row that is
  never a transcript row lands on the words before it (`ThreadFold.entryID(atOrBefore:)`, in
  `EnvironmentClient.reveal`).
  `Client/Boards.swift` keeps `BoardHeld.eta`, `seen` (`take(seen:)`, the
  newer of two answers) and `past`, lands `board-eta` and `board-seen`,
  and adds `markSeen` (`batch.seen`), `taskLog` (`session.taskLog`) and
  `threadEta` (`eta.get`); `Client/BoardTimelineReader.swift` is the
  desktop's `TimelineStore` (`refresh(_:masterId:headAt:)` reaches back to
  the mark, `older`, `drawFrom`, `reaches`, `confirmedThrough`).
  `Thread/Master/BoardFeed.swift` holds one master's reader, visit, folds
  and dwell for the app's run (`BoardFeeds.of`) and is the only thing
  that moves the mark: `attend` at a visit's start and end, `readable`
  from `SeenWatch` (AccountRows.swift), `headReadable` from the head,
  `allow` as his key may or may not operate, his touches from
  `Shell/TouchClock.swift` (a recognizer on the window that notes every
  event and takes none), `markSeen`. `ThreadPose.pageAtRest` says the
  board is the page at rest. The wire: `batch.seen` and
  `session.taskLog` joined the phone's methods (scripts/gen-swift-contract.ts)
  and the relay's table (src/shared/contract-relay.ts), `board-eta`,
  `board-seen`, `master-eta` and `master-line` its pushes, and `BatchBoardSchema` its
  `eta`, `seen` and `past` (src/shared/wireSchemas.ts). Elsewhere:
  `Thread/ThreadFinishLine.swift` ("Done about 3:40 PM, 62%" under a working
  thread's last turn, a subagent's too, the percent `EtaPercent.of` where the host sends `progress`), `Thread/TaskOutputSheet.swift` (a busy line's
  output), the Masters page's finish (`MastersPage.finish`),
  `PushTarget.board` and `mastersToTell`, and the Live Activity's line
  for a master, which is the master's own status (the host's
  `masterCardLine`, src/main/server/remote/push.ts). Tests:
  BoardAccountTests, FeedSeenTests, EtaWordsTests, RunWordsTests,
  TaskTailTests and the changed BoardModelTests, MasterBoardTests,
  BoardTimelineTests, BatchClientTests, FleetTests, LinePhaseTests,
  ThreadRowModelTests, StatusWordsTests, MastersPageTests and
  PushTargetTests; the pure ones run on the box in a scratch package.
  Motion: `Rendering/BoardLive.swift` is the gate (when a change that just arrived may move; the desktop's
  boardMotion.ts `liveChange`), held by `BoardFeed` and asked through the environment (`boardMotion`) at the
  moment a change is drawn, never handed down as a value; `liveFade`, `ArrivalWash` and the list's
  `.transaction(value:)` in MasterView draw it. The test server's `POST /night-live` posts a status or moves a
  finish while the board is open. `MasterView` reads `feed.crossings` with `let _ =` (a bare `_ =` statement in a
  view builder does not compile; the box's parse check passes it, a Mac build does not), so SwiftUI observes the end
  of a crossing and draws the row in its new section.
  Menus: the board's two menus (the batch's and Updates', which holds "Show my messages") are `MenuPress`
  (MasterStyles.swift), a `UIButton` whose presenter says when its menu shows and has gone, so the visit rests
  while one is open (`BoardFeed.menu`); the box cannot compile it, so a change there needs a Mac build. A thread
  row's SwiftUI menu tells the same through its preview's appearing and going (`threadRowActions(onMenu:)`,
  `RowMenu`), which only the board asks for. Remove from queue reports its refusal
  on the board so the alert stays when the thread starts and moves to Working.
  Grounded text (docs/DESIGN.md; IOS-DESIGN.md "The rows, grounded"): a board row is two columns of stacked
  facts (`LiveRowLabel`, `DenseRowLabel` in BoardRows.swift), `MasterBoard.facts` says each fact for its own
  place, and `Rendering/EtaPercent.swift` is the percent's twin of src/shared/etaPercent.ts, held to its cases
  (EtaPercentTests); re-port it when that file's `PERCENT_CASES` change.
  A subagent's time (docs/agents/etas.md "Subagents"; the wire's `BoardDigest.agents`, by session id):
  `MasterBoard.agentTime` (BoardTimes.swift) is the twin of rowBody.ts `agentTime`, its percent by `EtaPercent`
  on the row's clock and its finish by `MasterBoard.due`, nil once its moment passed; `MasterBoard.agentLines`
  keeps a row's waiting subagents, then each at work with a live time, `agentLineCap` in all, and none timed where
  the row draws no time of its own. `AgentTimeLine` (BoardRows.swift) draws one: the still working mark
  (`StepStateMark`), the title, the percent in `MasterLayout.agentPercentColumn`, `RowBar` at
  `agentBarWidth` in `DoneBand`, the finish in `agentDueColumn`; one VoiceOver element. Tests: BoardModelTests
  (`boardAgents`, `agentTime`, `agentLines`). The test server seeds "Read the split view code" and "Review the rotation fix",
  two running subagents of "iPad layout" at 62% and 18%, with a stand-in `agentTimes`; the board set shoots
  `night-agent-<mode>` (the explorer's own screen; the `thread` launch route opens a subagent named by its title
  where no root takes it) and `night-agents-a11y` (`TC_TEST_OPEN=board-agents`: that row at the list's top).
  Summarize: `Rendering/BoardSummary.swift` (`SummaryHold`, the twin of useTimeline.ts `took`: what each answer
  about a summary means, pure and run on the box) under `BoardTimelineReader.summarize`; the archive is
  `BoardAccount.archivedBy` in `items`. No model runs under the test server, so it plays the master:
  `POST /night-summary { mode: answer | silent | refuse }` says how "Ship the offline mode" answers the press
  (a summary posted after four seconds, a wait cut to a minute with none, a paused master). A summary stays in
  that master's log: start the server anew for a board that has none.
  Proof: `TC_PROOF_SET=board` (the test server's `ios-night` "Ship the
  offline mode", a batch left eight hours ago, and `ios-night-held`, one
  with no finish), on the phone and under `TC_PAD`, light, dark and the
  accessibility size. When src/shared/etaWords.ts or its test changes,
  port the change to EtaWords.swift and EtaWordsTests.swift in the same
  commit.
  **The rest of the phone** (lane P1 of the same batch, 2026-12-07;
  .temp-code/plans/docket-philosophy/p1-notes.md), each a pure rule in the
  client package with its test and a view over it:
  the pickers, `Rendering/ThreadChoices.swift` (the desktop's
  threadTypes.ts: `startable`, the draft's `first` and `others`, `Pick`, a
  type with its pin, `addTypes(work:)`), read by the draft row's one type
  menu (Shell/DraftComposer.swift: Chat, Master, Prototype, then the
  others; Master is a chat born pinned, `ProjectDraft.master`) and the add
  sheet (Shell/ThreadSheets.swift `ThreadTypeRow(type:)`, Thread/Master/AddThreadSheet.swift). No picker
  offers Orchestration: the plan's Start builds an implementation thread,
  and a milestone's second start is `ThreadDraft.MilestoneKind.build`
  ("Build milestone N", `ProjectPlan.buildBrief`, no `planPath`). An old
  orchestration thread still opens on its Fleet.
  The limits strip, `Rendering/LimitResume.swift` and `LimitStrip.swift`
  (src/shared/limitResume.ts and limitStrip.ts word for word, with their
  tests: `stops`, `lines`, `pressLabel`, `limitOnlyRoots`, `resetClock`,
  the desktop's lib/resetClock.ts): `MasterBoard.limitRows(_:time:clock:now:)`
  maps a batch's limit-held rows to `LimitRow`s in the strip's words with
  the rows each press moves (`targets`, `presses`) and `quiet` for a limit
  its host clears by itself, which `sections` files under Waiting; a
  thread whose host stamped no limit keeps the old row by its model
  (`modelLimitRows`). `Shell/LimitStripRows.swift` draws one row for both
  places (`LimitRowLabel`), Home's strip over every paired computer
  (`HomeLimitStrip`, keyed `<host>` + `<id>` so two computers never share a
  thread) and the press (`LimitPresses.run`: one `session.batch` a host,
  `continueLimit` or `continueAsFallback`, the outcome as the fleet's
  toast). A press names and moves only the threads whose computer takes it
  from this phone (`LimitRow.presses(able:)`, `HomeLimitStrip.reach`), and
  is drawn off when none can. The GPT-6.3 Astra rules are ported too
  (src/shared/codexBuckets.ts as `Client/CodexBuckets.swift`): a limit stop
  whose reset is at most eight days out waits to that reset and twelve
  hours past it (`LimitResume.staleAt`), "then" is said only when the
  window resets before the resume's `until`, and a model's own bucket
  reads "GPT-6.3 Astra week" (`limitName`, `CodexBuckets.limitModelName`).
  The board's orders and selection, `Rendering/BoardOrders.swift` (the
  desktop's master/boardOrders.ts words: `inReview`, `endReviewWords`,
  `endReviewsBody`; `Selection`, `ticks`, `tickable`, `reviewing`, and
  `scope(of:rows:masterId:)`, the fleet switches'
  `BatchScope.threads(ids:masterId:)` in Client/ThreadBatch.swift, whose
  Archive done takes the batch's `BatchState.done` as `client.batchSelection`
  reads it each time, `ThreadBatch.done`; ticks come from the rows the list
  draws, `tickable(sections)`, so a folded thread is never selected):
  a row's menu gains End review and land and a held thread's limit press
  (`RowActions`), and Select threads (the board's ⋯) ticks rows through
  the `\.boardTick` environment value and pins `SelectFoot`, whose Actions
  menu runs `FleetSwitches.shared.request` over the scope or tells the
  master to end the ticked reviews. A switch over a selection asks
  `batch.board` at the press and acts on that answer's threads alone
  (`EnvironmentClient.batch(_:scope:cleanup:shown:)`), and on none the
  confirm did not count (`BatchShown`); a Stop sends the threads the
  confirm counted in the queue as `unqueue`, an order of its own that the
  host obeys only while each still waits and an older host refuses, and
  `stop` for the rest (docs/agents/fleet-switches.md). Run again and End review and land
  send a message through `client.order` and keep one receipt for each ask.
  The question card, `Rendering/Questions.swift` (src/shared/questions.ts:
  `isRecommended`, `plainLabel`, `recommended`, `allRecommended`,
  `recommendedAnswers`, `taking`): `QuestionActions` offers Take all
  recommended on a set, and `QuestionItem.via` (the resolved row's `via`,
  kept by the fold) turns a card his message answered into one line
  (`answeredByMessage`). The phone's composer has no Ask switch and sends
  no `ask`.
  DEBUG hooks: `TC_TEST_OPEN=select`,
  `TC_TEST_ACTION=draft-type:<chat|master|prototype|planning|…>`. The test
  server seeds a second master, `ios-orders` "Run the billing batch" (two
  threads in a review, two stopped on Fable with Opus free, one on a Sol
  window with room again, behind a stub over `registry.limits` so the
  host's 30 s restamp changes nothing), and `ios-questions`. Proof:
  `TC_PROOF_SET=orders`. The pure four (ThreadChoices, LimitResume,
  LimitStrip, Questions) run on the box in a scratch package.
  **The Masters page** (lane P1, 2026-12-07; the desktop's is
  docs/agents/master-threads.md "The Masters page", the look
  docs/IOS-DESIGN.md "Masters"). Every master on every host in one short
  list. The wire: `batch.masters` (read) is in the phone's `SUBSET` with
  `MasterBrief` and `MasterBriefs`; every host the phone holds a socket to
  is asked, one reached through a relay on its own lane like any other
  (RelayedHostsTests), and a host older than the read refuses it and is
  simply not listed. Each host's `out` (its threads in other hosts'
  batches) is kept from its last answer and laid over those masters'
  threads before the rows (`MastersPage.reconciled`, mastersMenu.ts
  `reconcileThreads`), so a child that settled or began to wait while its
  host was away is put right when that host answers. The rules:
  `Rendering/MastersPage.swift` is src/shared/mastersRules.ts and
  mastersPage.ts word for word (`HeldMaster` is the brief and the
  failures seen on this phone; `masterLive`, `unread`, `needsOf`,
  `anyNeeds`, `stateWords`, `blockedWords`, `finishedUnseen`,
  `FINISHED_STAYS_MS` as `finishedStaysMs`, `landedLine` with fitLine.ts
  as `fitLine`, the tiers and `pageRows` with sub-masters under their
  master), plus `loading` (bones while no row is known and a host in
  reach, or on its first connection, has not answered). Ages are the
  board's `MasterBoard.ageWords`; a host whose link is down says its one state's sentence ("The box is offline").
  `working` counts by `threadAtWork` and `masterRunning`, `cleared` is his
  Clear, read from each thread's own computer (`ClientRegistry.cleared`),
  and `eta` is drawn. The feed: `Client/Masters.swift`.
  Each `EnvironmentClient` keeps `masters` (`MastersHeard`: the briefs as
  last heard, `answered`, the seen failures) for the app's run, a host
  out of reach too; it asks `batch.masters` when its socket opens (off
  the open handler: Home's mark reads it), when the page shows and every
  45 s while it does (`showMasters`, `mastersRenewMs`), and once a second
  after the first of a burst of `sessions`, `batch`, `batch-delta`,
  `notes`, `session-removed`, `master-eta` or `master-line` pushes while it shows (`mastersHeard`,
  `mastersSettleMs`). Re-asking is the rule, not the desktop's
  `foldMasterPush`: a socket that asked for a board stops hearing the
  whole `batch` push for the masters it does not watch. A refusal counts
  as an answer with nothing in it; a dropped link keeps what was heard.
  `sawMaster` (his press on a master) sees its failed step and turn;
  `runStepAgain` sends `MasterBoard.runAgainWords` through the same order receipt
  the board reads. When the host takes the order, the step’s line leaves until it
  fails again. If the reply never comes, the press opens the master to check.
  `ClientRegistry.mastersByHost`, `showMasters` and `refreshMasters`
  (pull to refresh) span the hosts. The page: `Shell/MastersScreen.swift`
  at `Route.masters` (the detail column, `.pageMeasure(.page)`), from
  Home's `MastersEntryRow`. A press on a master or an asking batch thread
  pushes `Route.thread` onto the detail's stack over the page, so Back
  returns to it; a master opens on its Board by the master's own segment
  rule. Run again shows where the key may operate and the host is in
  reach; elsewhere the step's line opens the master. Tests:
  MastersPageTests (the desktop's mastersPage.test.ts, case for case),
  MastersClientTests (the asks, the refusal, last heard, Run again), and
  a live test that a phone's read key is answered. Proof:
  `TC_PROOF_SET=masters` on its own seeds (`TC_TEST_MASTERS_SEEDS=1`, set
  by ios-sim-proof-local.ts with `TC_TEST_NO_RELAY=1`, since the test
  server's relayed hosts are itself under other ids and would list every
  master again): a master asking with an item, a waiting thread and a
  failed gate; one at work; one blocked; one finished with landings; a
  sub-master asking under its master; the second host's master, kept as
  last heard after `/second/stop`. `TC_TEST_ACTION=masters-bones` and
  `masters-empty` hold the bones and the empty page for their shots.
  A prototype's row is below ("A prototype's looks").
- **A master's page beside the desktop's** (batch r23; the look
  docs/IOS-DESIGN.md "Master: the batch is the hero"). The host is
  unchanged: `runPlan.get`, `sister.get`, `session.clearNeed` and the
  `run-plan` pushes joined `SUBSET` with lean shapes of the phone's own
  (`RunPlanPhoneSchema`, `SisterPhoneSchema`, src/shared/wireSchemas.ts); a
  host that refuses one shows no row for it. Client:
  `Client/MasterPages.swift` (`pages(of:)`, one a master, read while the
  board or the page shows), `Rendering/RunPlanPage.swift`,
  `SisterAnswer.swift`, `MasterLiveLine.swift`, `NeedCleared.swift`. App:
  `Thread/Master/MasterPages.swift` (`BatchRows.read` is the one read of a
  batch's rows, the board's and the plan's). Tests: MasterParityTests,
  BatchClientTests, and BoardSpeedTests, which hold a board of 200 threads
  on a host of 2,000 to one changed row a push. Proof: the `board` set
  seeds a plan, a sister and a batch of 200 (`TC_TEST_PLAN_SEEDS=1`);
  `TC_TEST_OPEN=run-plan` and `sister` open the pages.
- **A prototype's looks** (lane P1; docs/IOS-DESIGN.md "Prototype: the
  looks are the hero"; the desktop's account docs/agents/prototype-threads.md).
  Wire: the `looks` push is in `RemotePushSchema` (`LooksPushSchema`,
  src/shared/wireSchemas.ts) and `attachment.read` in `SUBSET`, beside the
  generated `ThreadLooks`, `Look`, `LookPick`, `LookNote`, `looks.*` and
  `BoardDigest.looks`. Client: `Client/LooksState.swift` keeps
  `EnvironmentClient.looks` per thread (`loadLooks` on each view that shows
  and for every held thread when the socket opens, `applyLooks` for the
  push, `loadProjectLooks` for the Prototypes page, and the operate calls
  `buildLook`, `noteLook`, `removeLookNote`, `sendLookNotes`, refused before
  the wire for a key that cannot operate); `Client/LookPictures.swift`
  (`client.lookPictures`) reads a picture with `attachment.read`, one read a
  path however many ask, keeps the bytes in memory by path (a pin never
  reuses one), and asks again a read that failed only once the socket
  reopens. Rules: `Rendering/Looks.swift` (`LookRules`: `roundsOf`,
  `lookLetter`, `letterOf`, `looksAtWork`, `showingCount`, `showingWords`,
  `stateLine`, `roundFacts`, `notesOn`, `unsentNotes`, `pointWords`,
  `sendNotesWords`, `press`, `gridColumns`, `compareCount`, `compareStart`,
  `pictureStep`, `dataURLBytes`, `placeRows`, `watchesPreview`), the
  desktop's words and cases (LooksTests); `ThreadKind.prototype` with
  `[.looks, .chat]`, Looks once `ThreadPhase.hasLooks`; the board files a
  digest's `looks.showing` under Needs you (`MasterBoard.group`'s
  `showing`, toned as a question is) and says "Picked <look>" under Finished,
  and a root prototype watching only shell tasks is settled there
  (`preview`). Views: ios/TempCode/Sources/Thread/Prototype/ (`LooksPage`,
  `LookTile` with `LookCaption`, `NoteCount`, `LookPress`; `LookStage`,
  `LookNotes`, `LookNotesSheet`, `LookPicture` with `LookImages`, the
  decoded pictures by path; `LookStrip`, the board row's; `PrototypesPage`
  on `Route.prototypes`, from a prototype's ⋯ menu and the project strip's
  menu). Tests: LooksTests, LooksClientTests, BoardPrototypeTests (in
  BoardModelTests.swift), ThreadFrameTests. Proof: `TC_PROOF_SET=looks`
  (the page, the stage, notes, the Build confirm, the Prototypes page and
  the board row, light and dark; compare under `TC_PAD`), on the test
  server's `ios-prototype` (two rounds of 3 and 4 looks, PNGs of three
  shapes written under its attachment folder, notes sent, unsent and one
  pointing, one pick), `ios-prototype-two` (picked) and
  `ios-master-prototype` in the `ios-master` batch; DEBUG hooks
  `TC_TEST_OPEN=look|compare|notes|build|prototypes`. No live look on the
  phone: a look's address is a loopback address on its host.
  The host's own rows
  (`Thread/NoticeRows.swift`: review and gate cards, batch, account-gone and
  plan-handoff lines; `FailureCard.swift`; `PreambleRow.swift`) draw from the
  typed payloads the fold keeps on `SystemLine.notice`/`.failure` and
  `UserTurn.preamble`; the client package ports the desktop's
  `failureActions` as `FailureActions` (`Rendering/Notices.swift`, with
  `GateText` and `ReviewText`; the phone's reach is Route automatically,
  Continue on another model through the composer's model menu, and Retry,
  label-sized and wrapping as the desktop's flex-wrap, `Design/FlowLayout.swift`
  over `FlowRows`, the first solid) and speaks `session.continue` (with the
  picked model for Continue on another model),
  `session.reroute` and `review.override` (`Client/NoticeActions.swift`).
  The fleet switches, the Resources sheet and the archive prompt (thread
  iOS 20) sit on the client package's `Client/ThreadBatch.swift`,
  `StatusWords.swift` and `Resources.swift` (`ResourceLedger` on the
  `resources` push, loaded whole at every open) through
  `Shell/FleetSwitches.swift` and `Thread/ResourcesSheet.swift`.
- Accounts on the phone (iOS 24): a routed thread's header ends with
  the account chip (`AccountChipButton` in `AccountMenu.swift`, which hands
  the tap up; in a project's shell, which has no subtitle, the menu's
  "Account…") and its menu sheet (`AccountMenu.swift`), which hangs off
  `ThreadHeader` outside the fitted subtitle, so the line fitting again
  never closes it. A held (Antigravity) thread's rows take a pick only
  between turns (`AccountPick`): while it works they are plain and the menu
  reads "Pick once this turn ends". `accounts.list` once on open, then
  the `accounts` push into `EnvironmentClient.accounts` (`HostAccounts`);
  This thread reads the route and offers `session.reroute` (operate),
  Project and Workspace pin over `project.setAccounts` /
  `workspace.setAccounts` (admin; a lesser key sees "This key can't change
  pins"); the pure rules (`AccountScope`, `HeadroomLook`, `AccountMenuModel`)
  are the client package's `Client/Accounts.swift`. The provider is
  `PickedProvider(provider:model:catalog:accounts:)`: Claude, Codex and Meta by
  `RoutedProvider`, else the harness when the snapshot's `providers` record
  lists it (Muse, Antigravity; never Cursor), its logins filtered to the
  thread's host by `AccountProfile.host` (`accounts(in:host:)`), Project and
  Workspace only when `pinnable`; a catalog row with `vendor:
  meta` under either harness spends the host's Meta keys (`providers.meta`,
  absent on an older host and read as none; pins carry `meta`; a key's row,
  `AccountProfile.kind == .key`, draws no bar while it has room and says
  "pay as you go"); the failure card's `FailureActions` takes the same
  provider (`key_invalid` and a keyless Meta thread are Retry alone). A failed thread's row and Home's cue read the
  host's `failure.summary` (`Shell/FailureCue.swift`). The test server
  seeds two Claude accounts, one Meta key and a Meta thread (`ios-meta`,
  Muse Wonder on the claude harness), an Antigravity thread (`ios-antigravity`,
  "On Antigravity") with one login here and one on the second host, and
  answers `POST /accounts/headroom`; `TC_PROOF_SET=features` shoots each menu.
- Push (L6): the phone registers its APNs token with every paired host
  (`remote.push.register`/`unregister`/`status`/`activity`, capability read:
  the key's own row); the host keeps one row per key (`remote_push`,
  `src/main/server/remote/push.ts`) and forwards it to the hub as an `apns`
  subscription, which the hub delivers with token auth (infra/hub/src/apns.ts;
  the .p8, key id and team id are Worker secrets, never files). A notice
  carries `environmentId` and `seq`, so a tap opens the thread on the card
  through the same `Route.thread` a search hit takes; delivery while that
  thread is on screen shows nothing. The Live Activity (`ios/TempCode/Activity`,
  the TempCodeActivity extension; `Sources/Push/ActivityCoordinator.swift`)
  starts when the person sends a turn or watches a running thread, hands its
  push token to the host, and the host's `ActivityFeed` pushes the strip's
  phase on every transition and ends it (the final state stays two minutes)
  when the thread goes idle, waiting, errored or stopped. A queued thread is
  not live: the feed skips it whole and the phone never starts an activity
  for it (a turn sent into one starts the activity when the host boots it).
  One activity per host: a second thread followed on that host joins it
  (the phone registers the same token for each thread it covers), the host
  sees one token on several threads and pushes a group state
  (`activityGroupState`: `threads` rows needs-you first, settled rows leave
  after a minute, six rows and 3.5 KB at most, `more` for the rest; the top
  level names the lead thread for older builds), the card lists the threads
  and the island counts them (docs/IOS-DESIGN.md "Several threads"; fixture
  `activity-group.json`). The group ends when nothing it covers works or is
  paused, and only then do its token rows go. The system ends an activity
  on its own at the 8 h cap: the coordinator watches each activity's
  `activityStateUpdates`, and a system end while a thread it covers still
  works or is paused starts a new one from the same state and attributes,
  its token registered again; with nothing live the host's entry goes. A
  swipe away stays gone until the person's next turn on one of its threads.
  The rule is `ActivityRenewal.next` in the client package (tests in
  ActivityRenewalTests.swift).
  Settings has one row: the Notifications switch with its state beside it.
  What the phone shows: the Live Activity's content state is the desktop's
  running row (`HubActivityState` in src/main/server/hub.ts: `phase`
  working | paused | waiting | finished | failed | stopped, `since`, `ts`,
  `seq`, `title`, `task`, `done`, `total`, `unit` tasks | threads (absent
  means tasks), `reason`; `activityState` in remote/push.ts builds it from
  the meta and the hub's `ActivityState` is the same shape; the phone's is
  `ThreadActivityContent` in ios/TempCode/Activity/Shared/ThreadActivityText.swift,
  pure Swift the client package's tests compile through a symlink) and the
  clock ticks on the device from `since`. A watching master's state counts
  its batch: `done`/`total` are the children done of total with `unit:
  'threads'` and `task` the engine's running step, else "Waiting on N
  threads" (index.ts's `batch` hook; `batches().onChange` pokes the feed).
  `ActivityFeed` pushes every change of phase, tally, title, unit or reason
  at once (priority 10) and coalesces task-line-only changes to one
  priority-5 push per 20 s per thread (`ACTIVITY_COALESCE_MS`); a waiting
  end holds 2.5 s for the notifier's needs-you line (`ActivityFeed.needsYou`,
  wired from `notifier.onNotice`). The lock screen card
  (ios/TempCode/Activity/Shared/ThreadActivityViews.swift, shared with the
  app's DEBUG gallery): tinted type glyph, title, live timer; under it the
  status mark with the task alone while working (the spinner already says
  working), the word plus the task or reason while paused or waiting, the
  word alone once finished, failed or stopped (Done, Failed, Stopped), in a
  row that never changes height; a tally bar with `3/7` for either unit. The
  Dynamic Island: the glyph compact leading (the final state's mark once
  settled), the tally or the clock compact trailing (bounded, it shrinks
  past an hour instead of clipping), the status dot minimal (a still square
  for stopped), the card's rows expanded; every presentation deep-links to
  the thread. No `.animation` modifier in the widget: WidgetKit drives the
  updates. Notifications: the notifier's `Notice` carries `kind` (approval,
  question, plan, waiting, finished, failed, stuck, batch, stopped),
  `subtitle` (the project's name, else the workspace's), an approval's
  `requestId` (with `choices: 'run-skip'` for a computer step held for
  the Mac) and `hostName`. One voice (the header of remote/notifier.ts):
  the title is the thread's title (an untitled thread takes its project's
  name and no subtitle), the body one line, a status word or a verb first, a
  colon before its detail, commas after, no dashes, dots or raw tool names:
  an approval is the action as a question (`approvalLine`: "Run bun test?",
  "Read types.ts?", "Use linear?"; the subagent that asked is not named),
  "Tabs or spaces?" (the first question), "Plan ready to approve", "Needs
  you", "Done in 12m" or "Done in 12m, 2 tasks left", "Ready to build",
  "Batch done: 3 landed, gate passed in 4m 12s", "Batch stopped: gate
  failed at vitest", "Failed: <the host's failure summary, else the first
  line>", "Stopped unexpectedly", "No output for 12m"; the hub's host
  notices are titled by the host's name, "Not heard from in 3m" and "Back
  online". A queued thread decides nothing, and the host stays quiet when
  the person needs nothing: a thread whose `masterId` names a live master
  sends no Done (the master's batch notice covers it, and the master's
  idle after it is not a second Done), a plan whose build started sends
  nothing, and a root a desktop window names to its person right now
  (`FocusSet.isNamed`, unwidened) is stamped `onScreen`, which the hub and
  local APNs skip (on this host, and on the box for a relayed notice) while
  key webhooks and the Live Activity reason still take it. The alert
  (remote/apnsPayload.ts, identical in infra/hub/src/delivery.ts) has the
  subtitle, `thread-id` and `summary-arg` per thread, `relevance-score`
  (needs_you 1, failed 0.8, stuck 0.6, finished 0.4), sound only for
  needs_you and failed, time-sensitive only for needs_you, `category`
  `tc.approval` (Approve, which asks for the unlock, and Deny; `PushDelegate`
  decides through `session.approve` after bringing the socket up, and a
  refusal answers one local notice saying why), `tc.run-skip` (a computer
  step held for the Mac: the notice's `choices: 'run-skip'`, carried from
  the approval by the notifier, the hub body, the box's APNs and the relay;
  Run now and Skip under the same two actions, a refusal "Not run: …"; the
  phone's table is the client package's `PushCategories`), `tc.server-ask` (a
  thread's act on one of his servers, its wait's id in `tc.serverAsk`: Deny
  alone, through `servers.waits.decide`; Allow is on the card; servers.md section 14) or `tc.thread`
  (the notification service extension turns that one into `tc.question`, an
  answer in his words by `NoticeActs`, or `tc.held`, whose Send opens the app
  at the act: `NoticeCategory`, so no host need change),
  `mutable-content: 1` and `tc.host` (the host's name): the
  TempCodeNotificationService extension (ios/TempCode/NotificationService)
  appends it to the subtitle only when the phone pairs with two or more
  hosts, read from the App Group `group.dev.landon.tempcode` directory the
  app publishes (`HostDirectory.swift`; both entitlements carry the group).
  Parity is proved by shared fixtures: infra/hub/test/fixtures/apns/*.json,
  one `{ input, payload }` per notification kind and activity phase, read by
  both remote/apnsPayload.test.ts and the hub's test; each `payload` is what
  `xcrun simctl push` takes. In the foreground a notice for a thread whose
  Live Activity is live shows in the list only, unless it needs you; in the
  background an alert and the activity's end for one settle both show: the
  alert is the record, the activity leaves after two minutes. A notice goes
  once its thing is met (`NoticeKeep` in the client package is the rule,
  `Push/NoticeSweep.swift` asks it); no host sends a push that withdraws one,
  so on a sleeping phone it stays until the app is next in front. DEBUG hooks
  for the proof: `TC_TEST_ACTIVITY=<phase>[,notasks][,threads]` starts a
  host-shaped activity with no host (`threads`: a master's batch tally);
  `TC_TEST_ACTIVITY_GALLERY=1|<phase>` opens the gallery of every state's
  card and island over the app, `TC_TEST_ACTIVITY_THREADS=1` as a master
  (the simulator has no lock screen or island a script can drive on a Mac
  without a device window). Device build:
  `bun run ios:device` (scripts/ios-device.sh) builds with the Xcode
  scripts/ios-xcode.sh picks through DEVELOPER_DIR, automatic signing and
  `-allowProvisioningUpdates` with the team id from `TEMP_CODE_APPLE_TEAM`
  or the gitignored `ios/TempCode/Local.xcconfig` (`DEVELOPMENT_TEAM = …`),
  and installs on the connected or paired iPhone with `xcrun devicectl`;
  `bun run ios:device:ipad` (`TC_DEVICE_TYPE=iPad`) installs on a connected
  iPad instead, and scripts/lib/pick-device.py never picks an iPad unasked;
  the simulator build stays ad hoc. DEBUG hook: `TC_TEST_ROUTE=notification`
  with `TC_TEST_NOTIFICATION="title part|seq"` feeds the delegate a
  hub-shaped payload; the proof's `push` set (in `all`) checks the landing.
  `TC_TEST_ROUTE=payload` with `TC_TEST_PAYLOAD=<json>` hands the delegate a
  whole payload (`aps` and `tc`) as a tap would; the `digest` set uses it
  for Work's notices (docs/agents/work-digest.md "The phone").
  Delivery in practice: Cloudflare's fetch speaks HTTP/1.1 to origins and
  Apple refuses it, so the box sends itself (`src/main/server/remote/apns.ts`,
  node http2, the same payloads as the hub's) when `TEMP_CODE_APNS_KEY_PATH`,
  `_KEY_ID` and `_TEAM_ID` name the key (on the box: `/etc/temp-code/apns/`,
  root:agents 640, env in `/etc/temp-code.secrets.env`); with the key the
  host relays every registration locally, takes its devices back from the hub
  at boot and posts notices and Live Activity states over http2. The owner's
  APNs keys are Production-only, so the phone runs the Ad Hoc build
  (`TC_DEVICE_METHOD=ad-hoc bun run ios:device`: archive, export with
  automatic signing, install; `aps-environment` production, no DEBUG hooks,
  the pairing from an earlier Debug install carries over in the keychain).
- Two hosts on the phone: `ProjectPairs` folds one checkout on both hosts
  into one Home row by its `linkId` alone (every host's threads by recency;
  the `HostGlyph` on each thread and agent row with two or more hosts; the
  settings sheet saves on `ProjectLinks.settingsHome`), `HostChip` names a
  thread's host in the header's subtitle with the five-tone `HostDot` (no
  move: `session.move` is Mac-local), a `session-moved` push leaves a
  `MovedThread` record the open screen shows as "Moved to <host>",
  `CrossHost` places a `<env>:<sid>` child or an `agent-spawned` row's host,
  `PathHost` picks the host of a path or an `fs.media` URL's `&host=` and
  words a missing file "No such file on <host>."; the test server's
  `TC_IOS_SECOND_HOST=1` child is the same project on a second host with the
  cross-host child, exported as `TC_TEST_SECOND_*`. docs/IOS-DESIGN.md
  "Two hosts".
- A2/A4 verification on the Mac: pending-turn fixtures use `addPending`
  so each send takes its own key; the reveal test clock runs an already-due
  wake before its 10 ms samples, so a 100 ms step does not read as 90 ms.
  The DEBUG transcript report's `topRow` is `TranscriptRowID.key`, not the
  persisted seq. `docs/IOS-PHONE-A2-A4-VERIFY.md` records the checks and proof.
- Tests: `bun run ios:test` (contract) and `bun run ios:test:client` (the
  package, pure suites plus a live suite against scripts/ios-client-test-server.ts,
  a real server with a read key that lives only in the test process
  environment); both run in the release gate. Both scripts bundle the server
  for plain node through scripts/lib/bundle-node-script.ts: electron through
  scripts/electron-shim.mjs, work-kit and @muse-code/sdk inlined (TypeScript
  source), a `?modulePath` import as its source path. The work set
  (`TC_PROOF_SET=work`) starts it with `TC_TEST_ADDONS=1` and
  `TC_TEST_NO_RELAY=1` (no relayed fake hosts: each is this server under
  another id and would list the same Outbox again). The test server seeds one
  thread per type with realistic rows and a 2,000-row chat. The video set
  (`TC_PROOF_SET=video`, headless) runs it with Work on (workEnv) and seeds a
  Work thread "Arena check-in" with a browser item; `POST /video { thread }`
  then plays the box engine's recorded stream for it at about 120 frames a
  second (scripts/lib/videoLoopFeed.ts, each pass a new generation) and lists
  it among the computers driven (`server.computer.rpc.setBox`); `GET /video`
  says how many frames went and were acked, and how much of his input and
  how many pastes reached it. The seeded page is `browser:<thread>`, and the
  server answers `computer.drive` for it (`configureComputerDrive`): the rows
  say he drives, and `video.open` with `drive` answers a drive stream.
  `POST /video/driver` hands it back. The set pairs with the acting key
  (`video.open` needs approve, `computer.drive` operate), shoots the browser
  item playing, full screen (`TC_TEST_OPEN=live-full`), Home, the Computers
  list (`TC_TEST_ROUTE=computers`), the list's full screen watching, and
  driving (`TC_TEST_OPEN=live-drive`: Take Over, then a tap in the middle and
  "Hi" typed), light and dark, and judges from the probe's `videoFrames`,
  `videoPhase`, `videoDriving` and `computerTiles` and the server's `inputs`
  (into $OUT/video-report.txt). A computer's whole screen on the phone (lane
  S3: a tile a Mac or PC in the Computers list, Watch, Take over after Face
  ID, Keys; docs/agents/live-video.md "The phone") is not in the set yet: the
  test server serves no screen, and a relayed fake host's tile waits for
  Watch, so the set's checks are unchanged. Its rules are held by
  `ScreenMachinesTests` and `KeyMayTests`, the box's by
  src/main/server/video/screenWheel.test.ts. Simulator proof:
  `bun scripts/ios-sim-proof-local.ts` (every set compiles the Release configuration first and stops on a break, then every segment of every type, a chip
  opened, the diff, the agent detail, light and dark, then the scroll run
  whose frame report lands in /tmp/tc-ios-proof/scroll-report.json;
  `TC_PROOF_SET=transcript` plays the no-jerk timeline through the test
  server's `POST /scenario` in four recorded runs (light, dark, reduce
  motion, scrolled up) and fails when a row on screen made its state twice,
  LayoutProbe's `rowInits` by row key over `RowInitLedger`, or the
  scrolled-up offset moved; `TC_PROOF_SET=stream` writes
  `stream-report.json` from FrameRecorder's `stream` driver while `POST
  /stream` plays pinned at the bottom; `TC_PROOF_SET=glide` (with
  `TC_DUO_POSE=folded`; folded and unfolded, `TC_GLIDE_POSES`) taps a tool
  group of the seeded "Where does the gateway pick an account?" open and
  shut three times at the bottom and 700 pt up, recorded, and
  scripts/lib/group_glide_check.py judges what was drawn (each cell's
  presentation frame, `TC_TEST_GROUP_GLIDE`): heights and rows in steps,
  one way, the rows above still for a reader up and the rows under still
  at the bottom, the group never over the row under it (the tap's glide is
  `ListGlide`, docs/IOS-DESIGN.md "Groups"); the test server starts no
  provider CLI (see "No CLI under the test server" below); the 2026-11-05 baseline
  and why the transcript stays a `List` are in docs/IOS-DESIGN.md
  "Performance"), or
  `TC_PROOF_SET=box TC_TEST_THREADS="a|b" scripts/ios-sim-proof.sh` with
  `TC_TEST_PAIR_LINK` from `tc-local remote.pairings.create` on the box; it
  drives the simulator with `simctl` because XCUITest cannot run while the
  Command Line Tools are the selected developer directory. `TC_PROOF_SET=perf`
  is the performance proof (docs/IOS-DESIGN.md "Performance", "The perf
  proof"): nine headless launches of the Measure build, each run by the app
  itself (`TC_TEST_PERF=<run>`, `Sources/Perf/PerfRun.swift`) against the
  test server's perf fixtures (`TC_TEST_PERF_SEEDS=1`,
  scripts/lib/ios-perf-seeds.ts, `POST /load`), each writing
  `Documents/perf/<run>.json`; scripts/lib/ios_perf_check.py judges the
  pass against scripts/lib/ios_perf_gates.json (scripts/ios-perf-check.test.ts
  feeds it canned reports). It opens no window and needs no idle Mac; it is
  a hand run (docs/release-gate.md). `TC_PAD=13l|13p|11l|11p|minil|minip` is
  the iPad's axis on every set, as `TC_DUO_POSE` is the Duo's ("Docket Pad
  13", "11" or "mini" on iOS 27.0, from `scripts/ios-pad-check.sh --create`),
  `TC_PROOF_SET=pad` the desk's own shots and live cycles, held by
  scripts/lib/pad_check.py (`TC_PAD_ROWS` reshoots chosen rows), and
  `TC_PROOF_SET=keys` hardware keys through
  ios/TempCode/UITests/KeysTests.swift (docs/agents/ipad-layout.md). The `features` set
  shoots the screens the 2026-10-22 batch added (the master's board and
  rules, the project plan, notices, failures, the account menu, resources,
  queued and stopped roots, the gate row, Home's fleet confirm). The `actions` set
  (in `all`) re-pairs with the test server's acting key and performs every
  steering action, then reads back what landed from the control panel;
  `bun scripts/ios-sim-proof-box-actions.ts` is the live pass against the
  box: two pairings minted over `tc-local`, two claude-haiku-5-5 threads in
  /srv/agents/work/l5-phone-scratch, one real turn sent and answered, one
  approval decided on the card, then everything archived and revoked. Never
  put a pairing link or a key in a file or a log; the scripts scrub their
  output.
- **One run at a time on a simulator, and a set in one theme.**
  `scripts/ios-sim-lease.sh <who> -- <command>` runs a build's proofs one
  after another on its own simulator. The lease is keyed by the simulator
  (`TC_SIM_LEASE_KEY`, else the run's `TC_SIM_UDID`), so two builds on two
  devices never wait for each other; keep to one simulator a build. It takes
  the lease (the directory `/tmp/docket-sim.<key>.lease`, an `owner` file
  inside naming the holder),
  runs the command in a group of its own, and frees the lease when the
  command or a signal ends it, shutting down the `TC_SIM_UDID` it was given
  (`--erase` wipes that device first; `--wait N` bounds the wait, exit 75;
  `--status` names the holder). A stale lease is taken over only when its
  owner's pid and the command's group are both gone
  (scripts/ios-sim-lease.test.ts). `TC_PROOF_FORCE_APPEARANCE=light|dark`
  makes any set shoot whole in one theme: each shot's file says so
  (`home.forced-dark.png`) and `$OUT/appearance.txt` records it
  (scripts/ios-proof-appearance.test.ts).

## Phone links and read marks

The iOS app registers the existing `tempcode` scheme in `project.yml`. A Live Activity still uses
`tempcode://thread/<host>/<session>?seq=<n>` or `tempcode://home`. For a handoff use native IDs.

- `tempcode://workspace/<host>/<workspace>` opens the workspace in its native list. Linked copies share the usual group.
- `tempcode://task/<host>/<workspace>/<task>` opens Tasks in that Work job. Today passes the same IDs.
  The job must still have Work on and the same sector. Its own LifeKit store reads `tasks:get` and opens the
  existing sheet only for a matching ID and sector. The usual key and sign-in checks apply.
  Relaunch restores the job's Tasks list without reopening the sheet. A handoff waits while a LifeKit sheet covers the window.
- `tempcode://result/<host>/<session>/<seq>` opens a saved result. The paired or relayed host must advertise
  `reviewPins` and still list the exact event as available. The transcript uses its search landing. Opening
  the link leaves the pin alone. Hosts without this feature still open ordinary thread links.

`Shell/ContinuityLink.swift` takes no draft, path, account or permission. The app waits for the named
host's fresh list. A new navigation cancels a pending handoff. A missing target never falls back to a
name match. Use `xcodegen generate` in `ios/TempCode` before a simulator run.

Only the foreground thread on screen can advance the [host read mark](read-and-unread.md).
The phone waits for the rows, keeps the observed time and unread revision together and checks the live
key again on reconnect. Locking the phone flushes only marks that the reader already earned in the foreground.
A preview, a late callback after Back or a background refresh cannot advance the mark.
`ReadMarksTests`, `EnvironmentClientTests`, `ContinuityLinkTests` and `TodayModelTests` exercise these paths.

## No CLI under the test server

scripts/ios-client-test-server.ts starts no `claude`, `codex`, `muse` or other provider CLI, in every set and in
`ios:test:client`. Until 2026-11-29 only the perf, work, video, digest, work-perf, pad and keys sets set
`TC_TEST_NO_HARNESS`; every other set booted a real harness behind each seeded thread (77 `claude` and 19 `codex`
in 100 s on the box, 55 `claude` under one server on the Mac), and even the flagged sets ran the catalog probes
(`codex app-server`, `muse serve`, grok, pi, omp, opencode) on both hosts. Each such child loads every MCP server
of the machine's ~/.claude.json or ~/.codex/config.toml, and the server's gateway, holding no saved account, gives
it the machine's own login (aliax-core's `claudeCredential` and `codexCredential` fall back to the Keychain and
~/.codex/auth.json). scripts/lib/noHarness.ts, the server's first import, sets three locks while
`TC_TEST_NO_HARNESS` is 1, the default:
- a fence on node:child_process (scripts/lib/cliFence.ts): a provider CLI's start runs a stand-in that exits 127
  and logs `[no-harness] refused …`. A bare `--version` or `--help` still runs (Settings' installed rows). Bun's
  builtins do not take the patch, so the fence holds under node alone, which is what the proofs run;
- `TEMP_CODE_WARM_HARNESS=0` and `TEMP_CODE_NO_PROVIDER_CLI=1`, which skips the catalog probes and codex's tier
  probe (`providerCliOff`, src/main/server/drivers/catalogProbe.ts);
- an idle handle behind every built-in driver (`idleDrivers`).
Seeded rows keep the states the seeds give them; no proof shoots a model picker, so the empty probed lists show
nowhere. `TC_TEST_NO_HARNESS=0` brings real CLIs back. scripts/lib/cliFence.test.ts holds the fence in a node
child and the server's first import; catalogProbe.test.ts holds the seam. The soak host (scripts/lib/soakHost.ts)
sets `TEMP_CODE_NO_PROVIDER_CLI` too. scripts/capture-swift-fixtures.ts still boots real harnesses for its few
threads (a run by hand on the box).

## Work on the phone (milestone 46)

- **One `WorkHost` per host** (TempCodeClient Work/Shell/WorkHost.swift,
  `client.work`): the switch (`work.get` at each open, the `work` push),
  the Outbox's waiting items and count (`work.outbox.list`, then the
  `work.outbox` push merges the changed item), LifeOS's state
  (`work.lifeos.status`, the `work.lifeos` push) and Away (`away.get`, the
  `away` push). Every press goes to the host and lands back as the item it
  answered: `send` passes `rev` = the item's `updatedAt`, `edit` sends the
  whole payload, `discard`, `results(since:)`, `undo`, `setAway`,
  `setWork`, `grants`, `ungrant`, `rules`, `setRule`. A host with Work off,
  or from before Work, is `isOn == false` and shows nothing of Work.
- **Home and the Work tab** (Shell/HomeSections.swift, Shell/WorkTab.swift): a
  host's Work rows never mix with code. `HomeHostInput.workOn` (the switch)
  splits each host in two: `entries` are the code half, all Home draws (Chats
  leaves out Work threads, the code workspaces leave out `kind: work`), and
  `home.work` is Work's: Work Chats (`workChatsKey`), then each Work
  workspace. With every host's switch off `home.work` is empty and the bar
  has no Work tab (WorkHomeTests, WorkTabTests). The Work tab is the fourth
  `AppTab` (`work`, after Home), a `ShellSplit` on its own `ShellNavigator`;
  its root is `WorkListView` over `WorkList.sections`: the places this build
  draws (`WorkPlace.shipped`), the jobs under a "Jobs" header, each led by its
  sector's dot (`SectorDot`, `Tint.sector`), Work Chats, then the Digest and
  Computers while something is driven. A place is `Route.place(WorkPlace,
  job:)` in the sidebar column (`WorkPlaceList` draws it); the routes
  `.outbox`, `.digest` and `.computers` are only what an old save names
  (`Route.current`). Which tab a route from outside opens in is
  `ShellPaths.tab(of:isWork:)` over `ShellPaths.isWork(_:hosts:)`; RootView's
  `show(_:)` selects it, `enterWork()` applies the day's first place
  (`WorkTab.opensFirstPlace`, the stamp `work.tab.day` in defaults; on a
  return from the background only, never over `WorkTab.holdsDraft`: a
  project's draft or an open thread's unsent box, `UnsentThreads`) and
  `moveWork()` moves an old save's Work screens once the cached lists are
  read (`NavigationSnapshot.movingWork`, `hasWorkTab`). docs/IOS-DESIGN.md
  "Information architecture" has the rules in words. The proof's launch
  routes for Work (`work`, `outbox`, `digest`, `work-view`, …) open in the
  Work tab and wait for the host's switch; `TC_WORK_ONLY=m0` shoots the tab.
- **The Outbox** (TempCode Sources/Work): `OutboxModel` (client package)
  is the desktop's model.ts in Swift: `payloadView` (a payload object has no
  key order once decoded, so From, To, Cc, Bcc, Subject lead), `applyEdits`
  (a text beside an `html` rewrites it), `parseAddresses`, `bands`, the
  route's `key`/`ref`, Away's words. Routes `.place(.outbox)` (sidebar),
  `.outboxItem(environmentId:ref:)` and `.workSettings` (detail).
- **Outbox 2 on the phone** (M6): `OutboxModel.needsHim` is the shared
  count (held, live, failed, out of date until put away); `waits(state)` is
  the list's rule by state (held, live, sending, failed, scheduled) and
  `listed` the item's (those, an out-of-date one not put away, a mail Mail
  timed); `waitingSections` the order (Work/Outbox/OutboxWaiting.swift with
  `rowSide`, `aheadTime`, `notes`, `laterChoices`, `requestOf` and
  `RequestSheetModel`, all tested in OutboxWaitingTests: a tick is a
  receipt id, `reconcile` drops one no pressable row carries any more,
  `merged` keeps a row opened through `request.view` only at the revision
  it was opened, `freeze` takes the press at Send; `RequestPressWait` holds
  each frozen press its five seconds with no early send and keeps the
  answer by request id, RequestPressWaitTests); `WorkHost`
  keeps `requests` (open ones, for a key KeyMay lets list them,
  `.outboxRequests`) and presses `discard(reason:)`
  (with `rev`, as Send, Cancel Send and Send Now),
  `later`, `cancelSend`, `sendNow`, `undoSend`, `askAgain`, `request`,
  `viewRow`, `answer`, `decline`, every one `via: .phone`. The app's
  Work/OutboxRequestSheet.swift holds `OutboxRequestCenter` (RootView's
  `OutboxRequestSheetHost`), the sheet and the transcript's
  `OutboxRequestInline` (ActionGroup.swift). Row detail pages update the
  sheet's open-row count through a binding. The sheet shows send status
  over the detail page and clears it when the list returns.
  Work/OutboxDiscard.swift shows Discard's alert with a reason
  (`outboxDiscardPrompt`), which then calls
  `OutboxPresses.discard(_:reason:)`. Every press is drawn by its own
  KeyMay row: Send, Edit and Discard by `.outboxSend`, Send Later by
  `.outboxDecide`, the timed bar by `.outboxSendNow` and `.outboxCancelSend`,
  the out-of-date bar by `.outboxDiscard` and `.outboxAskAgain`, the grant
  by `.outboxGrant`, the request sheet by `.outboxDecide` and
  `.outboxRequestGet`. The list's ids for the Duo pick (`placeTop`,
  `placePick`, `OutboxPick`) are the sections' held items in draw order.
  `PushTarget.request` opens the sheet over the Outbox (`.place(.outbox)`).
- **Send waits five seconds on the phone** (`SendWait` in the client
  package, `OutboxPresses` its adapter): the host hears nothing until the
  wait ends, so the capsule's Undo is a true undo. Send Later and Send Now
  ride the same wait (`HeldPress.Act`: `.send`, `.later(at:)`,
  `.sendNow`); a request's Send waits its own five seconds in
  `RequestPresses`. A second Send waits its
  own turn: its five seconds start once the first has gone or been undone,
  never two in flight and never one sent early. When the wait ends the
  phone checks the link, the key (KeyMay `.outboxSend`) and the item's
  `updatedAt` again, and a failed check sends nothing and says why in the
  capsule. The desktop sends on the press (landed/M14.md); the phone
  follows phone-outbox.html.
- **Before the wait: the link, then the owner's check** (M1b). With no
  link the press is refused at once and says "<host> is offline" in
  its own line (the list's capsule, the detail's state line, the inline
  line under a transcript's act); nothing is asked or written. Then
  `PressGates` (app, Work/PressGates.swift) asks Touch ID, Face ID or the
  passcode through `LAContext` `.deviceOwnerAuthentication`, once per
  attempt (Send in every form, Discard after its prompt, Cancel Send, a
  request's Send, Edit's Save), by `PressGate`'s rule (client package): the press is bound to
  the host, the key (its id and capabilities), the act, the item's ref and
  its `updatedAt`; a pass covers 60 seconds in this foreground and ends on
  background, on the phone locking
  (`protectedDataWillBecomeUnavailableNotification`), on the scene leaving
  `.active` (except while the system's own sheet is up) and on a key change,
  host by host, so a press on many hosts after one member was paired again
  reuses no pass (`PressGate.keys(after:known:)`).
  A cancel or a failure says "Nothing was sent." With the check on and no
  passcode set, every outward press says "Set a passcode on this iPhone to
  send from here." The switch is Settings → Work's "Require Face ID to
  Send" (the phone's sensor word), per phone (`work.press.gate` in
  defaults, absent means on); turning it off asks the check once. A proof
  sets it with `TC_PROOF_PRESS_GATE=off|on` (scripts/ios-sim-proof.sh writes
  the key after every install; the simulator has no Face ID enrolled, so with
  the check on a Send waits at the passcode sheet).
- **Never twice, never silently** (`PressLedger`, client package
  Work/Outbox/PressLedger.swift, over `PendingPresses`): `WorkHost.send`,
  `discard` and `edit` write the press to `work-presses.json` under
  Application Support (one file per phone, every host; in memory off the
  phone) before the request leaves, and throw `notConnected` at once with no
  link (`WorkHost.linked`, the client's status). The host's answer, done or
  refused in its words, clears it. A lost socket after it left, or 15
  seconds with no answer, leaves it Checking (`PressLedger.Unknown`, no
  toast): the row's meta line and the detail's state line say "Checking…"
  and offer no second Send or Discard. On the host's next link
  (`WorkHost.connected`, also after a relaunch, when every kept press
  starts Checking) each press with no request left on a socket is read back
  with `work.outbox.get` by its ref (`PressTruth.outbox`): done clears it;
  still waiting as he saw it clears it; "Changed", "No longer waits" and
  "May have gone" stay until his next press (the last keeps the item's own
  Check Sent first and Send Again). `again` is the press site's
  (`HeldPress`: his own Send Again on one item whose outcome the host
  calls unknown), never WorkHost's.
- **A grant is made when the wait ends** (`HeldPress`, `SendWait`'s
  payload): "Send and stop holding" puts the grant's matcher and label on
  the waiting press; at dispatch, after the link, key and revision checks,
  `work.outbox.grant` is asked and then `work.outbox.send`. Undo inside the
  five seconds takes back both; a refused grant sends nothing and says the
  host's words. A press from a group or a request carries no grant and no
  `again`.
- **A held notice opens its item**: the host's notice carries `tc.held`
  (apnsPayload.ts, carried through `relay.notice`), `PushTarget.held` reads
  it, `NavigationRouter.open` routes to `.outboxItem` over the Outbox in the Work tab
  (`ShellNavigator.open(_:over:)`: the Outbox lands first, so Send returns to
  the list and its Undo). Its category stays `tc.thread` (Open alone):
  nothing sends from the lock screen. Only a host that posts to Apple
  itself carries `tc.held`; through the hub (`hub.notify`, infra/hub) the
  notice carries `held` too (hub.notify, infra/hub's validation and
  delivery) once the hub runs that deploy; an older hub drops the field and
  the tap opens the thread.
- **The rest of Work on the phone**: `OutboxModel.grantFor` (the
  desktop's) and `WorkHost.grant` make a grant from a held item's Send
  menu; `OutboxModel.heldOf` reads the host's "Held as item N: …" answer
  off a tool row (Thread/ActionGroup.swift hangs `HeldInline` under it);
  `WorkHost.results(sessionId:)` and `resultsRev` (the `work.outbox.result`
  push) feed a thread's Results sheet; `createWorkspace`
  backs the band's +. Work Chats' New Thread is the draft every list has
  (`ThreadDraft.outside`). `workspace.create` relays on
  the link.
- **House rules and guest links** (milestones 39 and 31's wire): the
  `work.rules` and `work.guests` pushes are in `RemotePushSchema`;
  `WorkHost.rules/addRule/editRule/removeRule/orderRules/decide` back
  Work/HouseRulesScreen.swift (route `.houseRules`), `rulesRev[workspaceId]`
  reads it again; `guestLinks/rekey/revoke` and `guestsRev` back Settings →
  Work's Guest links (only the host serving LifeOS's documents answers).
  The `EditOp` enum's `=`, `-`, `+` are `kept`, `removed`, `added` in Swift
  (gen-swift-contract.ts `CASE_NAMES`).
- **Away's end**: `WorkHost` sets `awayEnd` when it sees Away go off live,
  or at an open when the host's stretch ended after the last one reviewed
  on this phone (`work.away.reviewed.<env>` in defaults; a first open
  reviews nothing older); Away coming back on drops an end not yet
  reviewed. Home shows one note with Review. A local notification goes
  only when the end arrives on a live socket while the app is not in
  front (a suspended app hears no push; on return the note is the notice).
  Away is per host, kept in step by the hosts' own peer leg, so
  `away.get`/`away.set` never cross a relay: a relayed Mac's end and its
  decisions are not read, though the review lists every Work host's writes
  since the stretch began. `WorkHost` keeps each host's switch in defaults
  (`work.on.<env>`), so the cached paint has the Work tab and a host that
  does not answer `work.get` keeps its Work rows.
- **Send waits in the app**: the app going to the background (not a mere
  inactive moment), or the link to the press's host dropping, cancels
  every press still waiting and puts each item back in the list; the
  capsule says "Not sent: TempCode left the screen" (or "lost the link to
  <host>") until it has been on screen for a toast's time.
- **The proof**: `TC_PROOF_SET=work bun scripts/ios-sim-proof-local.ts`
  seeds Work through scripts/lib/ios-work-seeds.ts (the test server runs
  its add-ons in process with `TC_TEST_ADDONS=1`, and `POST /work-held`
  writes held acts as the hold does), shoots the screens and reads back on
  the host what the phone's presses did (`work-report.txt`).
  Milestone 47's part (w21 on; `TC_WORK_ONLY=m47` alone): `seedWorkItems`
  opens one item of each kind in a third Purdue thread, "Spring LAN
  check-in", through `work.canvas.open` (a PDF, a video and a picture made
  with ffmpeg, the browser, a meeting from a WebVTT transcript, a form, a
  dashboard, a `.tcdoc`'s history), writes the rows `form_create` and
  `dashboard_create` would make (`/work-held`'s `forms` and `dashboards`),
  and holds a browser submit for the thread. The work set's server is an
  isolated instance (`TEMP_CODE_USER_DATA` and `TEMP_CODE_WORK_ROOT` under
  the proof folder): without them its Work workspaces land in `~/work` and
  its Work service would take the installed app's port. Its files go in
  the Purdue workspace's folder, the only place the path fence lets a key
  name. The media pillar runs the host's installed conversion tools, so
  `/work-held`'s `tools` links this machine's ffmpeg into the server's
  `work-tools`; the clip runs eleven minutes and the picture is 41
  megapixels because the phone plays only HLS and tiles, which the host
  cuts past ten minutes and 40 megapixels (media/plan.ts): a shorter clip
  or a smaller picture stays on Preparing on the phone. Mail on LifeKit's
  fixture day shows every sector (its fixture pager never ends, and a
  narrowed list asked for pages forever), and a mail thread opens only
  because the shown LifeOS screen's objects also ride on the shell's split
  (`lifeHostEnvironment`): LifeKitUI's `SplitScreen` nests a
  `NavigationStack` whose destination SwiftUI hoists out of `lifeChrome`.
  Milestone 49 added what M47 could not seed. The work set's server runs the
  Work service in its own process (`TC_TEST_WORK_SERVICE=1`, set by
  scripts/ios-sim-proof-local.ts for the work set; the seam
  `serviceSeamsFor`), so history gets a second version (the thread's write
  through the service's `/internal/docs/write`, `/work-held`'s `docWrites`)
  and the form is published from the Outbox and answered three times at its
  link. A deck (w46, its review row with two waiting edits written by
  `/work-held`'s `slidesOps`) needs LibreOffice.app and a venv with
  python-pptx named by `TC_PROOF_PPTX_VENV`, linked in as the host's tools
  (`/work-held`'s `tools`); without them the seeds say NOT RUN. Still not
  seeded: a guest link and the hosted editor (only a LifeOS item is
  hosted, and the hosted pages are not built for node). The app's hooks:
  the `work-workspace` and `work-view` routes, `TC_TEST_WORK_VIEW`,
  `TC_TEST_LIFE_FIXTURES` (LifeKit's fixture day), `TC_TEST_ITEM` (the
  Item segment's item by kind or title), `TC_TEST_OPEN=mail-thread`,
  `TC_TEST_SHEET=start-thread-mail|start-thread-task`,
  `TC_TEST_ACTION=start-thread` and `media-comment:<words>`,
  `TC_TEST_OPEN=browser-held` and `compare`.
- The Duo engine for Work (M0d of "All of Work on the iPhone"; docs/IOS-DESIGN.md
  "Work in every pose"): Work/Shell/WorkPlaceScreen.swift is a place's list frame
  (`WorkPlaceScreen`: title, job filter, search, the states, refresh,
  `PerfCounter.workPlaceBody`) and its three modifiers, which a list may take alone:
  `placePick` (the open Duo's pick by `ShellSelection.decide`, from `.onChange` of the
  rows and the pose), `placeTop` (the top row in `ShellNavigator.tops` by route
  identity, written when a scroll settles, `ScrollPosition` by row id) and
  `placeSelected` (`Surface.groupSelected` in a split). The Outbox takes all three
  (`OutboxPick`: a row's id is its entry's). `TabletopHalves` (client package) is the
  table's two halves. Probes (DEBUG): `work.route` (RootView), `work.picked`,
  `work.top`, `work.sheet` (every `tcSheet`), `web.instance` and `web.loads`
  (HostedItemView), and Outbox rows in `row-inits.json` as `work:<id>`
  (`rowInitProbe(work:)`). `TC_PROOF_SET=work TC_WORK_ONLY=fold` is the Work fold
  cycle (`duo_work_fold_cycle`, paired with the acting key, the Duo from folded;
  `TC_WORK_FOLDS` narrows it), held by scripts/lib/duo_work_fold_check.py (tested in
  scripts/ios-duo-checks.test.ts); its Outbox rows are `seedFoldHeld`
  (scripts/lib/ios-work-seeds.ts) and `TC_TEST_PLACE_TOP` scrolls a place's list to a
  row index once it lands. `TC_WORK_ONLY=m2|m3|m4|m5` are the proof steps M2d, M3d,
  M4c and M5c (`work_m2` to `work_m5`, the Duo from folded, each part back in its
  starting pose). A Work place opens with `TC_TEST_ROUTE=place` (`TC_TEST_WORK_VIEW`
  names it, `TC_TEST_JOB` narrows it to a job by name, `TC_TEST_OPEN=chat:|person:|prep:<sector>:<id>`
  opens a conversation, a person or, on the fixture day, a meeting `before` or `after` it); `WorkPlaceScreen` writes `Documents/place-<place>.json`
  once its list answers (`TestHooks.recordPlaceLoaded`), `place_shot` waits on it and
  scripts/lib/work_place_check.py holds the count. Seeds: `seedM2`, `seedFilesM3`,
  `seedSearchM4`, `seedM5` (scripts/lib/ios-work-seeds.ts).
- Tasks, Agenda and Away by kind (M1c of "All of Work on the iPhone"). Tasks and Agenda
  are places of the Work tab (`WorkPlace.shipped`), drawn by Work/Life/LifePlaceScreen.swift
  as LifeKitUI's own screen in the detail. It wears the page's colours through `LifeLook.docket` (an overdue date in `Tint.destructive`, the kit's faint ink `Ink.muted`; docs/agents/work-kit.md).
  Mail, Tasks and Agenda take the wide detail (`ShellPaths.lifePlaces`). The client package's `LifeReach` (Work/Life/LifeReach.swift,
  LifeReachTests) decides where they read: the whole LifeOS session (`work.lifeos.jwt {}`)
  signed by the Work home when the phone knows it, else the first open host that holds a
  job and whose key may sign; a host whose whole-session call fails goes in `refused` and
  the places read per job, each on its own host's token, with no All Jobs; with no host
  that can sign, one line says why (`PlaceUnreachable`). While no computer is linked the places stay on the reach they last
  had (`last`; the session needs its host for the token alone), and a session is asked for only on a live link
  (`.preparing(host)`: again when the link comes). `WorkLifeHost.every(client)` is the one every-job host
  per signing host: one `LifeClient`, a `LifeStore` and `LifeScene` kept per filter pick
  (`narrow(to:)`), the store it leaves paused (`setAuthenticated(false)`); Start Thread, Ask and Nudge on an item go to
  the computer that holds its sector's job (`LifeReach.seats`: the signing host first, then an open one; a sector
  LifeOS does not name is the signer's alone, since another host's same key is another job), by that computer's
  own client (`WorkLifeHost.seat`). The sheet lists the item's threads from LifeOS's `workLinks:byEntity`
  (`ItemThreads.rows`: a deleted thread, and one on a computer not paired here, is left out). `.lifeSheets(host)` puts
  the kit's sheet, New Thread and the thread it opens on any screen that has a `WorkLifeHost`; with two up, the
  last one shows them (`WorkLifeHost.presents`). The filter is
  `WorkPlaceScreen`'s `JobFilter` (`all: false` per job). A job's own page shows its sector
  alone (`LifeReach.sectors(ofJob:)`); a workspace with no sector shows no sector's rows.
  Baseline w22, w27 and w29 saw other sectors' rows because the fixture store showed every
  sector (LifeKit's fixture mail list never ends a page); the fixture book now ends
  `mail:list` at its first page and the store shows the sectors on screen. Away
  (`AwaySheet`, Work/Shell/AwaySpaces.swift, AwaySpacesTests): one state over every
  computer, read from `all` and `spaces`, a workspace known by its key on each; `away.set`
  carries `{enabled}` for all or `{space}` for one, and goes to every computer in reach
  that takes it. A stretch runs while any record is on. The review
  sheet's footer says Away never sends a held item. Agenda shows no clash or leave-by mark
  of the host's yet: LifeKitUI has no slot for one (the M1c report names the slot).
- **Today** (plan "All of Work on the iPhone", M1a; docs/IOS-DESIGN.md "Today"): the store is
  the client package's `TodayStore` (Work/Today/TodayReads.swift), one per app
  (`TodayFeed.store`, app Work/Today/TodayFeed.swift). `TodayFeed` hands it each host whole
  (`TodayHostInput`: the Outbox's items less what a Send holds back, the digest's rows, the
  catalog, the push counters, the link) under Observation, and LifeOS's lists from
  `TodayLife` while Today is on screen: one session through `LifeReach.reach` and
  `WorkLifeHost.every`, a sector it lacks (`auth:caller`) through that job's
  `WorkLifeHost.of`; tasks and events are the stores' own kept lists, mail waits, the cover
  and people are Today's own queries, held only while it shows. The store reads each host
  (`TodayHostReads`, `WorkHost+Today.swift`: messages, money, prep, review, clashes; the
  digest's ledger once) when its link goes live, again when its counter moves, and at
  midnight; never before the first frame. Responses has no source yet: `MsFormPhoneRow`
  carries no unseen count. Rows from the disk (`WorkCacheStore`, Work/Cache, one SQLite file
  under complete protection, out of backups, through `OrderedWriter`; the rules in
  `WorkCacheBook`) paint the first frame, open read only (`isFresh`) and are kept by
  `keepRows` when the fresh page agrees. A kept row has no verbs and no live line ("Now", "in 25
  min"), and is kept under the host its press opens on (`WorkCache.hostOf`); each host's rows carry
  the local day they were kept on, and a launch on another day paints no meeting, due or Also row
  from the disk (`WorkCache.todayShown`). A store whose folder or files cannot be put under
  complete protection and out of backups does not open: the rows live in memory for that launch
  (`TodayDiskCache.opened`, `OutboxDiskCache.opened`, `protect:`). A key the host refused
  (`TodayHostInput.revoked`), a removed host, Work off and a key paired again purge that host:
  its rows and answers go from memory and disk, a read of it still out answers into nothing
  (a per-host epoch), and nothing of it is written again; `TodayFeed` drops its Outbox rows
  (`OutboxKeeping.kept`) on the same changes. Sign-out on the phone is a host's removal. A refused
  key is a latch (`WorkHost.refused`, `opened`): it holds until a link truly opens, so the status
  line's Retry lifts nothing, and on the refusal the host's Outbox items and requests, the Digest's
  ledger and kept days, Files' places and listings (`FilesHost.revoked`) and every kept row of the
  host on disk go; a Digest, Outbox or Files read or merge still out answers into nothing. The four
  caches (Today, the Outbox, the Digest, the folders) share one connection (`WorkCacheStore.shared`),
  so one lock serializes each write's `WorkCacheFence` check and commit with every purge, and a drop
  is one statement. Every loss goes through `WorkCacheStore.purge`: a refused key and a removed host
  (with each host relayed through it) close the fence, Work off and a key paired again (`WorkHost`
  init) move it; a write queued before carries an old `stamp` and is refused. A carrier that refuses
  the key refuses every host relayed through it too (`WorkHost.carrierRefused`, set by the
  registry), whether or not their lanes try. Work off also drops Files' listings and kept folders,
  and a list read out when it went off lands nowhere (`cleared`). A host's LifeOS signing out, heard
  by its Get at a link or its push (`heardLifeos`), drops the LifeOS rows its sessions gave from
  every host's Today keys (`.lifeosSignedOut`): each meetings, due and waiting row carries the host
  that supplied it (`TodayRow.suppliedBy`), the drop rewrites each kept Today value without that
  host's rows (and without older rows that name no supplier); the same supplier drop runs when the
  host's key is refused, the host is removed, its Work goes off, or its key is really replaced (a
  key of another generation was kept; a launch naming the same generation keeps everything), on
  disk, in the book and in Today's memory with the LifeOS input it gave (`WorkCacheDrop.supplier`) and moves each rewritten host's fence
  and the store's own Today epoch (`todayStamp`, under the same lock), so a Today write queued before
  it is refused whichever host's key it names; the disk drop runs before Today's hook, whose fresh
  writes then pass. A drop the file refuses (SQLite turning a read or write away, as under complete
  protection while locked) is kept in `WorkCachePurges` and runs again before the next write or
  purge and at the next open; a retry never moves the Today epoch again, so the fresh write that ran it lands. Today forgets what a signed-out session gave from memory (`forgetSignedOut`) and writes every host
  again. The same sign-out ends that host's open LifeOS sessions at once, whether or not Today shows
  (`WorkHost.heardLifeosSignOut`, set by `TodayFeed`: `WorkLifeHost.signedOut` resets each store's
  queries and forgets the token, and a session counter drops a sign-in or token still out), and
  `TodayStore.lifeosSignedOut` takes that host's narrowed sectors (`TodayLifeInput.narrowed`), or
  every LifeOS row when it held the whole session. A mail thread open over a signed-out session keeps
  the last store and scene its screen was given (`LifeHostEnvironment`) until it closes. A relayed lane's generation is the later of when it was learned and when its carrier's key was
  paired, so Pair Again on the carrier moves every lane through it too; a live key change, direct
  or relayed, drops the host's kept rows and the rows its sessions supplied under every other key at
  once (`.capabilityLost`, the fence left open), and a lane its carrier drops from the relay list
  ends its LifeOS sessions like any other loss of access, and first, at once, has its kept rows and
  the Today rows it supplied under every other host's key purged (`.hostRemoved`, its fence closed),
  whether or not Today's feed has started this launch; Forget takes the same path, so each host's
  access ends once. A token asked for by a session that has
  since ended is dropped, never cached (`LifeTokenSource.forget`, `end`). Pair Again on a host paired directly stores a new generation when the key's id or caps changed
  (`PairedEnvironment.replacing`; the same key pasted again keeps the old one) and rebuilds the live
  client on it (`ClientRegistry.runSync`, `sameKey`), so no control reads the old caps; the new
  client's Work host then purges the old generation's rows, those its session supplied under other
  hosts' keys among them. Any loss of a host's access (its key refused, Work off, the host removed,
  its key replaced) ends every LifeOS session made through it at once, an open job's view among
  them (`WorkHost.accessLost`, `WorkLifeHost.accessLost`), and a session is only ever handed to the
  client object that made it. A session the host refused keeps the state it refused with (`WorkLifeHost.refusedState`):
  Today says it as the desktop's `downOf` does, a LifeOS still connecting as a wait, and makes the
  session again once the host says its LifeOS connected. A purge made while the file would not open (a locked launch)
  is kept in the defaults (`WorkCachePurges`) and run when the file next opens, before any write. A refused host is said
  in its own words at Today's foot ("Box refused this iPhone’s key", `Block.refused`), never
  "offline", and the page is never All Clear or "No Jobs Yet" over it. A Work host that has not
  linked on this launch answers Held and Also with "Not connected", so the page settles and names
  it at the foot. A host's kept rows of each host-read section (Held, Also, Messages, Owed,
  Responses) stay on the page, read only, with their times said again, until that host's own part
  of the section answers without error, whether it sleeps, connects or failed; the part is the row's own
  job for a job's read (one job's failure never brings back a row another job let go), and a host
  with no job known yet (a cold launch before the catalog) has not answered. Once it has, those
  kept rows are done with and a later failed read never brings them back, and a kept chat a fresh
  row gives, or one he read to, makes no second row. Today writes each linked host source by
  source: what answered fresh, what has not the kept rows on the page, so one list that always
  fails stops nothing being written. A return from the background counts as a first try
  (`TodayFeed.open`: no failed attempt yet), and LifeOS's sections keep what they had while no
  host has linked again. Each ask of a job read is numbered, and fails at six seconds with the
  desktop's "It did not answer in time" (`TodayStore.deadline`), its late answer dropped; Retry on
  a host's line lists its Outbox and digest again too (`todayRelist`). One tell told by two hosts
  is one Also row (`DigestModel.mergeRows`). A review read that failed counts as none. A host's
  failed line is Work's own words (`WorkErrorWords`, the desktop's `workErrorWords`; "did not
  answer" only for the deadline), the empty line never stands beside a failure, and a down session
  is said in its state with its computer, Retry only for silence. Each job's read follows the desktop's `snapshot()` (`JobReads.answer`:
  a value read again on a push is not loading, an offline job is away, stale only when every
  job out has a value); prep gives marks alone. A thread's open request is one Held row
  ("Asked in" its thread) that opens its sheet, and the items it lists are not listed again. A
  LifeOS failure's Retry asks LifeKit again through `TodayStore.retryLife` (`TodayLife.retry`).
  A host whose LifeOS says it is connecting is one line with a spinner (`.connecting`, a lost
  read's `waits`). A Mark read that went through is kept (`markedRead`), so an older copy from
  a host behind never comes back. The clock is said on appear and on each return to the
  foreground, then each minute; the feed moves it on any change of its inputs once the minute
  moved. Verbs drawn: the tick,
  Tomorrow, Nudge and Mark read (LifeKit's `chats:markRead`); Dismiss, Prepare and Resolve are not
  (no LifeKit write for mail waits, no composer or clash screen here). Undo shows a task again
  only once LifeOS took it back ("Couldn’t undo" else). Tests: TodayStoreTests, TodayModelTests,
  TodayParityTests, WorkCacheRuleTests, WorkCacheBookTests, WorkCacheStoreTests (the Mac),
  WorkTabTests.
- **Messages** (M2b; docs/agents/work-messages.md "The phone"). `.messages` is in
  `WorkPlace.shipped`; the list is `MessagesScreen` (sidebar), a conversation `Route.chat`
  (`ChatScreen`, detail, over the list: `ShellPaths.list(under:)`). Reads are LifeKit's live
  `chats:list`, `chats:get` and `chats:messages` on the LifeOS session (`MessagesReads`, held
  while on screen by `holdingChats`), the read mark and `chats:requestFiles` through
  `LifeStore.mutate`. The pure rules are the client package's `Work/Messages`: `ChatModels`
  (LifeOS's shapes, a new source decodes as `.other`), `MessagesRules` (the port of
  src/shared/work/messages.ts and the view's row rules, held to the desktop by
  Fixtures/messages/rules.json, written by scripts/ios-messages-fixture.test.ts), `ReplyWay`,
  `ReplyLine`, `ChatThreadDraft`, `ChatFiles`, `ChatPress` (the ledger's ref
  `chat:<workspace>:<chat>`, the attempt key, the pane `msgpane_<workspace>`) and `ReplyDesk`
  (his words per conversation, in `MessagesDesks`). Send is `MessagesPresses` (app): the
  link, `PressGates`, `SendWait`'s five seconds, then `WorkHost.sendReply` through
  `PressLedger.run(.chatReply, attempt:)`. `PendingPress.Kind.chatReply.readsBack` is true: a
  lost answer is read back by `WorkHost.checkChatPresses` (`work.messages.attempt`), and the
  Outbox's read-back leaves it alone (`readsItem`). Today's chat rows open the conversation
  and draw Mark read. Tests: MessagesRulesTests, ReplyDeskTests, MessagesPressTests,
  PressRulesTests, ShellPathsTests, DigestModelTests, TodayModelTests.
- **People, a meeting's page and a clash (M2c).** Three routes in the detail: `Route.person`
  (Work/People/PersonScreen.swift, over People's list, `PeopleScreen` in the sidebar),
  `Route.prep` (Work/Prep/PrepScreen.swift) and `Route.clash` (Work/Clash/ClashScreen.swift;
  `ClashOpen` draws it as a sheet on a phone through `ClashCenter` and `clashSheet()`, the
  detail on the open Duo). `.people` joins `WorkPlace.shipped`. People has no `work.people.*`:
  the directory and a person's page are LifeOS's `people:directory` and `people:page` through
  LifeKit on the place's session (`PeopleReads`, held while on screen), joined with
  `work.guests.list` and `work.msforms.byPerson` (`WorkHost.formsAnswered`). Write presents
  LifeKitUI's composer (`LifeSheet.compose(.new(to:))`, its send held as every send); New Thread
  is `WorkLifeHost.startThread(about:sector:)` with the person chip. The meeting's page reads
  `work.prep.page` (a phone view, `PrepPagePhone`) on the job's host and again on its
  `work.prep` push; Prepare and Follow Up start their threads (`work.prep.brief`, `followUp`,
  operate); his notes go through `PrepNotesDesk` (500 ms of quiet, at once on leaving, `base`
  and the host's `conflict`); ticked tasks are filed by `work.prep.decide` (`PrepTicks`). Today's
  meeting rows and prep marks (`TodayTarget.event`, `.prep`) and the digest's `{view: 'prep'}`
  open the page; LifeKitUI's Agenda cannot (its `LifeLink` has no event). The clash reads
  `work.clashes.list` over a fortnight and finds the clash by id or by an event of it
  (`ClashRules.find`); the drive is the clash's own or `work.clashes.miles`; This Is Fine is
  `work.clashes.waive` with Undo; Decline and Propose New Time are `work.clashes.answer` through
  `PressGates` and `PressLedger.run(.clashAnswer)`, read back by the clash list
  (`PressTruth.clash`). Today's Resolve and a clash's tell or notice (its key `clash:<id>`,
  `DigestModel.route(_:environmentId:key:)`) open it. Pure rules: `ClashRules`, `ClashPress`,
  `PrepRules`, `PrepTicks`, `PrepNotesDesk`, `PeopleRules`. Tests: ClashRulesTests,
  PrepRulesTests, PeopleRulesTests, ShellPathsTests, DigestModelTests, PushTargetTests,
  TodayModelTests, KeyMayTests.
- **Mail as a place (M2a).** `.mail` is in `WorkPlace.shipped`: `LifePlaceScreen(view: .mail)`, LifeKitUI's
  `MailScreen` for every job on the whole LifeOS session with the job filter, as Tasks and Agenda are (wide: its
  two pages on the open Duo). Mail's bar has one more item, the hourglass, which shows LifeKitUI's
  `MailWaitingScreen` in the place (`WorkLifeHost.waitingOn`, kept through a fold): Nudge is `work.mail.nudge` and
  opens the thread that drafts it (`nudgesWaits` is KeyMay's `.mailNudge`); Dismiss and its Undo are LifeOS's
  `mailWaits:dismiss` and `putBack`, which `LifeWriteFence` passes. Ask in an open mail
  (`asks(about:)`: `.mailChatAdopt`, the sector not in `MailRules.withheld`, a job of it on some computer: `MailRules.asks`) opens the
  chat `work.mail.chat.find` names, else `StartThreadSheet` as Ask, whose Send makes a mail chat with
  `session.create {mailAdopt}`; it opens in the detail, since a LifeOS mail thread is no canvas item the chat could
  sit beside. A mail he timed in Mail (the Outbox lists it on its way with `scheduledFor`,
  `MailRules.timedInMail`) has Cancel Send, Reschedule (the Send later times, Pick a Time…) and Send Now in its
  Outbox bar, through `work.mail.cancel`, `reschedule` and `sendNow`; Send Now is gated, waits its five seconds
  (`HeldPress.Act.mailNow`) and is recorded as `.mailSendNow`. A mail's file (the canvas's `mail` arm, a chat's
  too) is fetched onto its host before its kind reads it (`FetchFirst`, `WorkCanvas.fetch`, the
  `work.canvas.fetch` push's share in the reader's loading shape), and More offers Save to Workspace
  (`ReaderVerb.keep`, `work.canvas.keep`). LifeKitUI's own mail reader has no host slot for a file (a tap reads
  LifeOS's bytes into Quick Look), so a mail's file reaches the phone's reader only as an item of a thread's
  pane or a chat's file. Agenda's events carry the host's marks (`mark(of:)`): `work.clashes.list` over a
  fortnight, each clash in the desktop's `clashLines` words and the list's leave times (`MailRules.marks`), read
  again on the `work.clashes` push. A task's source reply stays hidden: no host method holds one. Pure rules:
  `MailRules`; tests: MailRulesTests, LifeWriteFenceTests, DigestModelTests.
- **Review and Money (M5a).** `.review` is in `WorkPlace.shipped` (the Work list's foot, before the Digest):
  `ReviewScreen` (Work/Review) on `WorkPlaceScreen`, over `ReviewFeed.store`, the client package's `ReviewStore`.
  The store asks every linked host with Work on whose key may (`work.review.week`, approve) for its part of the
  week, and Money's sums (`work.money.sums`) beside it; the parts are merged by `WeekReview.merge`, the Swift port
  of src/shared/work/review.ts held to it by `src/renderer/src/work/review/phoneFixtures.test.ts`, which writes
  `Fixtures/review/*.json` that `WeekReviewParityTests` replays (`UPDATE_FIXTURES=1` writes them). The zone weeks
  are cut in is the Work home's (`work.review.list`, which also lists the kept weeks for the bar's week menu). A
  press on a slipped row goes where `ReviewDesk.settleHost` says (a nudge to a host with a workspace of the job,
  else the row's host); a held item's Open and a meeting's Follow up open the Outbox item and the meeting's page
  instead (`ReviewDesk.press`). A settled row leaves until a read no longer lists it open (`stillAway`); the
  capsule's Undo is `work.review.undo`. `work.review.seen` goes once a week a run when the week draws. Today's
  review row and a review tell (`DigestModel.reviewWeek`) set the week they name before Review opens. A job's
  Money is a row on the job's page after Projects (`Route.workView(view: "money")`, `"money"` in
  `DigestModel.phoneViews`, so Today's Owed rows and a waiting receipt's tell open it): `MoneyScreen` over one
  `work.money.read` (the phone's view, `MoneyReadPhoneSchema`), read again on the `work.money` push; To Confirm's
  Accept sheet and Discard with Undo, Owed's Paid, the month's or year's figures and newest rows. Pure rules:
  `MoneyPage`, `ReviewDesk`; tests: MoneyPageTests, ReviewStoreTests, WeekReviewParityTests, DigestModelTests,
  PushTargetTests, TodayModelTests, WorkTabTests, KeyMayTests.
- **A Work page's read from one computer** is `.readsHost(client, rev:holds:)` (app Work/WorkRows.swift) over
  `HostReads.turn` (client Work/Shell): at once on an open link, after four seconds on one still coming, again when it
  opens or `rev` moves, and never over rows it holds while the link is down. A plain `.task(id: rev)` read fails at
  launch and stays failed: use this for a new page.
- **A job's small places (M5b).** The job's page gains **Plays** before Routines (`Route.workView(view: "plays")`,
  `"plays"` in `DigestModel.phoneViews`): `PlaysScreen` (app Work/Places) lists the job's plays (`work.routines.plays`,
  read again on the `work.routines.plays` push, `WorkHost.playsRev`), proposals left out; a play that takes a line
  of text, a date or nothing opens the run sheet, whose Run starts it (`work.routines.playStart`, operate) and opens
  the thread; a play about a thing reads "Takes a mail" and opens nothing (`PlayRun`). **Routines** unfold each
  routine's last five runs (`work.routines.runs`; a run that started a thread opens it) and offer Run Now as the
  leading swipe and the context menu (`work.routines.runNow`, operate; `RoutineRuns`). **Files' New** lists the job's
  templates under "From a Template" where the place makes files (`work.templates.list`); one pushes its fields, and
  Make writes it into the folder he is in (`work.templates.make` with `into`, the phone's day for Date,
  `TemplateFill`); `work.templates.fields` is the Save dialog's and is not on the phone. A **dashboard**'s pull reads
  every figure again (`work.dashboards.refresh`, operate); a block whose sheet has a place on the phone opens it
  (`DashSource`: a LifeOS sheet in the hosted editor, a Microsoft form's answers; a sheet kept as a file opens
  nothing; the block's `from` is `DashFromPhone`). **Forms** is `FormsScreen`: TempCode's forms (`work.forms.list`),
  then Microsoft's, Close (operate) on one that takes answers, Reopen on a closed one only for a key with approve
  (KeyMay `.formsReopen`, `.msformsReopen`: `work.forms.close?open=true`, the host's `mustBePerson(by, 'approve')`),
  after `PressGates`; a Microsoft form that collected opens its answers (`Route.msformAnswers`,
  `MsFormAnswersScreen`: `work.msforms.get`, `responses`, then `seen` when any were new; Open in Forms in the bar's
  menu). A **project's** LifeOS document or sheet opens through `work.guests.ticket` as an item's does
  (`WorkLifeHost.offers(document:)`, `open(document:)`, `LifeDocItem`: an item with no thread, `Route.file`).
  **Connections** is a place of the Work list's foot, shown while a row does not work or a known end is within 14
  days (`ConnectionsFeed` reads each linked host's `work.health` and `work.lapses` at most every five minutes;
  `Connections.sections` is the desktop's `sectionsOf` without the LifeOS state words); every fix a host names works
  in a computer's own window, so a row that does not work offers "Open on <computer>" (`work.reveal`, Settings →
  Connections there). **Computers** shows while something is driven or a host keeps the Windows VM: the VM's row says
  how it stands and offers Wake or Sleep (`work.winvm.state`, `wake`, `sleep`, operate; the `work.winvm` push sets
  `WorkHost.winvm`; `WinvmWords`), and the live picture's foot has Copy beside Paste while he drives (`video.copy`,
  approve, onto the phone's clipboard; `LiveVideo.copy`). **Settings → Work** lists each host's jobs; one pushes its
  settings to read (`work.workspace.get`: model, reasoning, Write in My Voice, the Windows VM, the computers) with
  "Open on <computer>" (`work.reveal {settings: 'work'}`). Pure rules: Work/Places/SmallPlaces.swift; tests:
  SmallPlacesTests, KeyMayTests, ShellPathsTests, DigestModelTests, PushTargetTests, LiveVideoTests (the Mac).

## A Work thread's items and LifeOS's screens (milestone 47)

- **`WorkCanvas`** (Work/Items/WorkCanvas.swift, `client.work.canvas`): a
  Work thread's open items in tab order (`work.canvas.list` when the thread
  screen opens, then the `work.canvas` push; `opened` selects the item an
  open just showed), `routinesRev` per workspace (the `work.routines`
  push), and each kind's reads and presses. `ItemBody.of(item)` says what
  the phone draws: a LifeOS document or sheet in the hosted editor
  (`work.guests.ticket`, its `url` in a WKWebView), the phone's own view
  for a PDF, slides, media, meeting, browser, form, dashboard, history and
  a held mail, and a sentence for a file document or sheet (those open on
  the computer that has them). `ChunkedRead` reads a PDF or a deck's render
  in frames of one `rev`, two at a time (`pinned`), its first page shown
  before (`FirstPicture`, `ReaderOpens`; work-phone-files.md "The first page
  before the whole file"); `MediaPick` plays the fMP4 HLS proxy (its
  segments fetched and written to one file) or draws a picture from its
  tiles (`TileGrid`). The host cuts HLS only past ten minutes and tiles
  only past 40 megapixels, so with a key that has admin the phone also
  asks for the original where iOS decodes it (`h264`, `hevc`) and reads
  the proxy, the original or a picture by its media token (`media.read`,
  2 MB ranges, `MediaWriter`, an actor, decoding and writing a `.part` file
  off the main thread then moving it into place); without admin such a file says it opens on the computer. The
  frame arithmetic is mediaFrames.ts's.
- **The Item segment** (ThreadFrame.swift `segments(for:hasItems:)`): a
  Work thread that is its transcript alone and has an open item is Item
  and Chat; a thread with a hero of its own keeps it. The bar shows the
  item's name (`ItemLabel.short`); several items switch from the glyph
  beside More, whose menu also moves the shown item up or down the
  thread's order (`work.canvas.reorder`, operate; `CanvasOrder.moved`).
- **LifeOS's screens** (app Work/Life): one `WorkLifeHost` per Work
  workspace holds a `LifeClient` and a `LifeStore` narrowed to the
  workspace's sector, signed in with the JWT its host signs
  (`LifeTokenSource`: `work.lifeos.jwt {sector}`, kept until five minutes
  before it ends, asked again on a refusal). It is the screens'
  `LifeActions`: `holdsSends` (the draft LifeOS saved, read back with
  `compose:get`, goes to `work.mail.send` with what it says as `seen`,
  and only while it still has the subject and recipients the composer
  pressed on, `HeldSendCheck`: work-kit's `LifeHeldSend` carries no words,
  so a change to the body alone between the save and the press is not
  caught yet),
  `startsThreads` (a sheet with the item as its chip; `startThread` sends
  `session.create` with `about` and the chip's line above his words,
  `ChipWords`, the desktop's `chipLine`). The screens keep LifeOS's own
  type ladder. `TC_TEST_LIFE_FIXTURES=1` runs them on LifeKit's fixture
  day (debug builds).
- **Ask** from an item opens a sheet with the selection (or the PDF's
  page) as its chip and sends to the thread (`WorkHost.ask`), then shows
  Chat. The thread's own composer holds its own chips ("A thread with its
  things" below).
- **Routes**: `.workView(environmentId:workspaceId:view:)` (`mail`,
  `tasks`, `agenda`, `projects`, `routines`), in the detail column.

## A Work workspace's projects (the projects plan, milestone 8)

- **The Projects row** is `LifeViewScreen.Kind.projects`
  (Work/Life/LifeViewScreen.swift): `WorkViewRows` draws every kind, so it
  sits with Mail, Tasks and Agenda above the cards and pushes
  `.workView(view: "projects")`. Its body is LifeKitUI's
  `ProjectsList(sector:)` with `.projectDestinations()`, inside the
  workspace's `WorkLifeHost` chrome, so a project (`ProjectScreen`) pushes
  in the shell's own stack and a task opens LifeOS's sheet through the
  host's sheet. The data is LifeOS's (`projects:counts`, `projects:page`,
  `comments:list`) over the workspace's narrowed JWT; nothing new crosses
  TempCode's wire, so the contract did not move.
- **The host's members.** `WorkLifeHost` keeps `showsProjects` false (the
  Projects row is its place, so Tasks' menu does not offer it).
  `offers(document:)` is true for a project's LifeOS document or sheet
  (M5b) when the key may ask a ticket: `open(document:)` opens it in the
  hosted editor through `work.guests.ticket`, as an item's document does
  (`LifeDocItem`, `Route.file`); a note stays a plain row.
- **A Work project's card** (`ProjectCardView`, `showsBranch` false from
  `WorkspaceScreen` when the workspace's kind is `work`) draws no branch
  line.
- **A Work project's settings** (`ProjectSettingsSheet`, `isWork` from the
  workspace's kind): `ProjectSettingsModel.loadWork()` reads nothing of
  review or plans, so `review.set` and `plans.set` (which the server
  refuses for a Work project) are never offered or sent; the sheet holds
  the project's Rules row and a Done button (no Cancel: nothing waits for
  a Save). The rules editor it pushes (`PreambleEditor`, `isWork`) offers
  Work examples in its placeholder and leaves `{{worktree}}` out of its
  variables, as the desktop's rules dialog does for a Work project.
  The desktop's sheet also has Sharing (a project's guest links,
  milestone 7); the phone's has none yet.
- **The pin.** The phone's project screens come with TempCode's one
  work-kit pin, master's: package.json, bun.lock, ios/TempCode/project.yml
  and the Xcode project name the same commit (scripts/workKitPin.test.ts
  holds the first three equal). Every work-kit commit with `f4caf23` in its
  history holds the projects Swift (v35, v37 and on), so this milestone
  moved no pin.

## Microsoft forms (the msforms build, 2026-11-24)

- **The Forms row** in a Work workspace's head (`WorkViewRows`, after
  Routines, the `checklist` glyph) pushes `.workView(view: "forms")`, which
  `WorkViewScreen` draws as `FormsScreen` (Work/Places/FormsScreen.swift, M5b:
  TempCode's own forms first, then these):
  the job's Microsoft forms from `work.msforms.list`
  (`client.work.canvas.msforms`), newest change first as the host keeps
  them, one row a form, its title and how it stands as the stamp
  (`MsForms.stamp`: "Draft", "3 responses", "Closed, 3 responses"). Pull
  to read again; "No Forms" when there are none; the read's error with Try
  Again.
- **A tap opens its answers** in the app once it has collected (M5b,
  `MsFormAnswersScreen`; "A job's small places" above), a draft in Safari
  (`MsForms.url`, TempCodeClient Work/Items/MsForms.swift): the response
  link while it collects, else the builder made from the form's id as the
  desktop's `builderOf` makes it; an id outside Forms' alphabet opens
  nothing. Close and Reopen are the only changes the phone makes to a form;
  making and editing one is the desktop's, where the hold applies.
- **The wire**: `work.msforms.list` answers each form's whole view; the
  contract (`MsFormsListPhoneSchema`, `MsFormPhoneRow` in wireSchemas.ts,
  in scripts/gen-swift-contract.ts's SUBSET) names the six fields the phone
  reads (`formId`, `tenant`, `title`, `state`, `count`, `link`), and the
  decoder leaves the rest.
- **Files**: a form a library folder lists (the `form` entry kind,
  docs/agents/work-files.md "The seam with the editor builds") reads
  "Microsoft form" with the `checklist` glyph (`FilesWords`, `FilesGlyph`).
- Proven on the box: `MsForms.url` and `stamp` built with the generated
  contract under Swift 6.4.2 and run against a whole view decoded as
  `MsFormPhoneRow`; WorkItemsTests holds the same cases for the Mac.
  `MsFormsScreen` is not yet run in the simulator, and the checked-in Xcode
  project is xcodegen's from before it (the box has no xcodegen; the Mac's
  build generates it from `project.yml`'s `Sources`).

## Capture (capture from anywhere, 2026-11-20; one sheet, All of Work on the iPhone M4b)

- **One sheet**, `CaptureSheet` (Work/Capture/CaptureSheet.swift), "Capture": the note's field (typed, or said
  with the hold control at the sheet's foot: `OnDeviceSpeech`, `requiresOnDeviceRecognition`; no on-device
  model is a refusal, never a server), a sector (Unsorted or one of six, the host's last by default), Start
  Thread, then Scan Receipt, Add Photos and Add Files. Save files the words through `work.capture.file` (as
  the voice note always has) and queues each photo or file for the top of the chosen job's own folder through
  Save to TempCode's queue (`ShareInbox.add`, then `ShareBridge.drain`: its own item, its own `op`, sent
  once; a refusal shows at the head of that job's Files as every queued file's does). Scan Receipt closes the
  sheet and opens the document camera (`CaptureDesk.scanReceipt`, then `ReceiptFlow.press`). `VoiceNote` and
  `Dictation` (client package Work/Capture) hold the draft, the host, the key and the hold's states;
  `CaptureRules` is what one Save does (`plan`) and the job a file goes to (`job`: the one he picked, else the
  note's sector's, else the last used); `WorkHost.captureState()` and `capture(...)` are the wire.
- **The ways in.** The `plus` in the Work list's bar and Today's (`CaptureButton`, drawn where some host's key
  may file a note, take a receipt or upload), and two App Shortcuts, "Capture" and "Voice Note"
  (`CaptureIntent`, `VoiceNoteIntent` in Activity/Shared/CaptureIntents.swift, compiled into the app and the
  widget extension; `TempCodeShortcuts` in the app), offered to the Action button, Spotlight and Siri, and as
  two controls in the widget extension (`CaptureControl`, `VoiceNoteControl` in Activity/CaptureControls.swift)
  for Control Center and the Lock Screen. Every way in calls `CaptureDesk.shared.open(_:)` and nothing else:
  "Capture" opens with the field focused, "Voice Note" with the keyboard down; an intent files nothing, sends
  nothing and starts no thread. `CaptureSheetHost` presents the sheet from RootView over every tab; a thread
  his Save started opens in the Work tab. The proofs' `TC_TEST_SHEET=capture`, `voice-note` and `receipt`
  open it there. The account is docs/agents/work-capture.md "The phone".

## A thread with its things (All of Work on the iPhone M4a)

- **`@` in a Work thread's composer.** The box ends on `@words`
  (`MentionTrigger`: the last token opens with `@`) and the field's
  `ComposerDraft` assigns `mention` only when those words change, so
  outside the field only the list's own view (`MentionPanel`,
  Thread/ComposerMentions.swift) runs for a key typed after the `@`. The
  list asks `work.canvas.mentions {sessionId, text}` (approve, `screen`:
  KeyMay's `canvasMentions`; a key that may not, or a code thread, gets no
  list) through `MentionAsk`: the first ask at once, the rest 120 ms after
  the last key, the ask keyed on the words so a new key cancels the one
  before; the last answer stays, cut to the rows whose names still hold
  every word, until the next lands. Rows: the kind's glyph, the name, the
  hit's fact and time (`MentionWords.detail`, the desktop's `whenWords`);
  Loading… before the first answer, No Matches, and one quiet line for
  kinds the host could not search (`MentionWords.failed`: LifeOS's state on
  that host, else "Couldn't search everything"). A hit carries no job, so a
  Work Chat's rows do not name theirs. A tap puts the chip in the box and
  takes the `@words` out (`ComposerDraft.takeMention`, a named write).
- **Chips.** Each thread has its own `ChipBox` (`ComposerChips.shared`, by
  host and thread; eight at most, the same thing once), drawn over the box
  (`ComposerChipRow`, each with Remove). A chip alone sends. The send
  writes the chips' lines above his words (`ChipWords.message`, now word
  for word the desktop's `chipLine`: the nouns, a file's and a form's
  source as JSON with its brackets escaped, a file's place and path and
  never its words, `quote` before `excerpt`); a refused send gives both
  back (`ChipBox.restore`). The sent bubble draws them back from the text
  (`SentChips.of`, the desktop's `sentChipsOf`) as `SentChipRow` over his
  words; Copy still copies the message whole.
- **Drop and Add to Thread.** A Work thread's box is a `.dropDestination`
  for `ChipDrag` (any JSON with a `chip`): a Files row's `FileDrag` carries
  its chip (`FileChips.of`, files.ts `fileChipOf`), an Outbox row its held
  act (`RowChips.held`, the host's own held acts only) and a People row its
  person (`RowChips.person`). Files' row menu has Add to Thread…
  (`AddToThreadSheet`: the job's open Work threads, pinned then newest,
  `AddToThread.threads`); a pick adds the chip to that thread's box and
  opens the thread with it waiting. Nothing sends. LifeKitUI's Mail, Tasks
  and Agenda rows are work-kit's and are not draggable yet.
- **The file beside the chat.** A Work thread with an item is a wide route
  on the open Duo (`ShellPaths.wide`, `hasItem` read without observing the
  canvas); the thread screen calls `ShellNavigator.itemsMoved()` when its
  first item opens or its last closes, so the split asks again (items land
  after the route opens). The fold cycle's thread step types a draft and
  puts a chip in the box (`TC_TEST_CHIP`); `work.chips` is the box's count.

## Search's Work scope (All of Work on the iPhone M4b)

- The Search tab gains a third scope, **Work**, beside Threads and Files, offered while a host with Work on
  lets this key ask `work.search.query` (`KeyMay.searchQuery`, `.searchOpened`: approve on `screen`). With it
  the scopes show as the field opens, so Recent (the hosts' newest openings, titles and ids only) stands
  before he types.
- `WorkSearchModel` (client package Work/Search) is the port of the window's `model.ts`: generations, what is
  out, the two speeds, the rows in their order (kinds in `SEARCH_ORDER`, a thing once, rows standing keep
  their place, Recent one list across hosts), the quiet lines, the highlight. `scripts/ios-work-search-fixture.test.ts`
  runs the window's model over scripted cases into Fixtures/search/model.json and `WorkSearchModelTests`
  replays them, so the two cannot drift unseen. `WorkSearchRun` is `controller.ts`: each host's instant tier
  on every change of his words, each pending source 120 ms after his last key and from two characters, six
  seconds an ask, a new keystroke cancelling all that is out. `WorkSearchHosts` asks every connected host
  with Work on, the box first as the Work home (the desktop's `workHome` fallback), the others with `own`.
- A hit opens where the phone has its place (`WorkSearchTarget.of`): a person's page, a conversation, an
  event's meeting page, the job's Tasks or Mail, a thread at its row, a held item, a file seated in its job's
  Files pane (`WorkHost.openFound`, `work.files.open` with the hit's ref) and then the reader. Money, routines,
  projects and any kind with no phone place are shown and are not buttons. A tap tells the hit's host
  (`work.search.opened`, never waited on). A result opens in the Search tab's own columns, not the Work tab.
  "All mail for …" holds the search to one kind; the bar's filled filter widens it again. Return in the field
  takes the first row.

## The Files place (the files pillar's F9, 2026-11-23)

- **`FilesHost`** (client package Work/Files/FilesHost.swift, `client.work.files`,
  one per host, built by `WorkHost` over `SocketFilesWire`): each Work
  workspace's places (`work.files.places`), each folder or lens shown by
  `FilesHost.slot(workspace, folder)` as a `WorkRead<Listing>` a page at a
  time (`list`, `more`; every page says `wake`, true only for his press: a
  screen's first open of a folder, his pull and Retry (`press: true` from
  FolderScreen and FilesChange). Back to a folder already listed live, a
  change's refresh, a push, a next page and the list again after a next page
  went stale all say `wake: false`, so none of them wakes a sleeping VM (sol
  review S9); a `stale` page lists again from the top with the first ask's
  `wake`, a failed
  refresh keeps a shown list; a next page that fails keeps the rows and the
  cursor and says why in `Listing.moreFailed`, and `askingMore` holds the
  folders whose next page is out, the foot's spinner alone), the uploads under way per folder, and every
  press: `open` (`work.files.open`, or the thread its `held` names through
  `work.canvas.list`), `seen`, `star`, `rename`, `make`, `trash` (answers the
  Trash rows) and `restore`, `upload` (`work.files.upload`, then
  `attachment.chunk` in order and `commit`; `abort` on a failure, whose row
  keeps the reason), `original` (Open the original), `search` and `preview`.
  Each change carries an operation id (`FilesRules.op`) and a `FileDone`
  with a `refused` row throws the host's sentence as it is (`ActionError`).
  The `work.files` push reads again a shown folder whose key (`FilesRules.key`,
  the host's `refKey`) it names, and the places on `places`. It talks to the
  socket through `FilesWire`, one request, so its tests run on a stand-in
  (`StubFilesWire` in FilesTests.swift).
- **`FilesRules`** (Work/Files/FilesRules.swift) is the grammar the screens
  read, held to src/shared/work/files.ts: the Files screen's bands
  (`sections`: Recent and Starred, the places with one row per `key`, From
  mail), `refusal` word for word for a change inside one place, `offers`
  (the place does it and the key may ask: operate, and approve where others
  can open it), a row's `fact`, Quick Look's `factDetail` (size and time as
  prose after the kind), `sentence` (a failure's words without the wire's
  code word), `opening` (`.item` seats it, `.quickLook`
  with `Original`: `allowed`, `readOnly`, `tooBig`, `facts(host:)`),
  Open in Word's `officeApp` (a shared library's `.docx`, `.xlsx`, `.xlsm` or
  `.pptx`) and `officeLinks` (`ms-word:ofe%7Cu%7C<address>` without `?web=1`,
  and the address for Safari), the search field's `filter`, `nameProblem` and `untitled`.
- **`OriginalFiles`**: Open the original reads a workspace-folder file of
  50 MB or less through `work.files.read` in 4 MB frames, the first frame's
  version asked on every later one (a file that changes midway fails), into
  `<tmp>/files-originals/<uuid>/<name>` through a `.part` file; the folder
  goes when the preview closes or the screen does, on a cancel or failure,
  and at the next launch (`sweepAtLaunch`, once a process, from `WorkHost`).
  `UploadSource` (FilesUpload.swift) is picked bytes or a picked file (its
  digest read through once, its bytes a range at a time; the app copies a
  picked file first and removes the copy when the upload ends).
- **The app** (ios/TempCode/Sources/Work/Files/): Files is a place of the
  Work tab for every job (`FilesPlaceScreen`, `WorkPlace.files`); a job's
  page's Files row opens it narrowed (`.place(.files, job:)`), and
  `FilesScreen` is that narrowing for `.workView(view: "files")`.
  `FolderScreen` is a place, folder or lens as `Route.folder` in the
  sidebar column (Codable: a relaunch keeps it, with `through` for a
  computer the job's host reaches); a file opens as `Route.filesFile` in
  the detail; `FileRow` and `FilesRowLabel` the row; `FilesNewSheet` New and
  Upload; `FilesParts.swift` Delete's undo capsule (the Outbox's
  `UndoCapsule`, now shared). **`FilesOpen.page(client:route:)` is the one
  place a file is opened**: its `.item` line draws `FileItemScreen`, which
  seats the file and shows the phone-files build's `FileReaderPage`
  (docs/agents/work-phone-files.md "From Files"; `ItemBodyView`,
  `PdfItemView`, `SlidesItemView` and `HostedItemView` take an optional Ask
  and draw none without it), its `.quickLook` line `FileQuickLookScreen` (the
  preview pager, the facts, Open the original into `.quickLookPreview`, AVKit
  for sound and video, Open in Word from `FilesHost.officeAddress`; also what stands in a file-kept document's place where
  the hosted editor will not open it). `ItemBody` reads the `file` canvas kind as "This file opens
  in Files." (a thread's canvas seats none before F5).
- **Every job, moves and the grid (M3a, 2026-11-24)**: `FilesRoot`
  (client package Work/Files/FilesRules.swift) lays out a band a job
  (`jobs`, `unique`, `shown` by the filter, `band`: lenses, places, far
  computers, From Mail, Trash). `FilesHost` gains `move` and `copy` (with
  `asked`), `trash {asked, forGood}`, `names` (Go To), `searches` and a saved
  search run, `loadThumbs` (forty a call, once a run, by `thumbKey`),
  `loadFar` and `list(through:)` (a computer the workspace may use, asked
  through its host by `work.files.across`, its answer read as that method's),
  and `opening` (a copy's progress from the `work.files` push, by
  `FilesRules.openingTag`, the host's tag). `FilesRules.refusal` takes `to`
  (the grammar's across-place sentences), `question`, `audience`,
  `deleteAsk` and `noBinDrive` port `questionFor`, `audienceOf`, `deleteAsk`
  and `noBinDrive`. `FilesFound` merges a search across jobs (the local
  filter at once, each host's rows as they land, an older query's answer
  dropped, a failed job named). `FolderKept` keeps each folder's first page
  (`WorkCache.FolderPage` with `rows`, no file ref) for the cold paint, in the
  store Today and the Outbox share (`FolderDiskCache`). The app's
  `FilesDesk` (FilesChange.swift) runs Move, Copy, Delete and Put Back with
  the question and Undo; `FileDrag` drags a file row onto a folder row;
  `FilesGoTo` is Go To; `FilesGrid` the icons. A change on a computer
  reached through the host is that computer's (not offered here).
  `home` is not read (Recent and Starred are lenses the places list
  carries). A lens or place the host does not list is not drawn.
- **The proof's hooks** (DEBUG, Work/Files/FilesProof.swift):
  `TC_TEST_ROUTE=work-view TC_TEST_WORK_VIEW=files` opens the first Work
  workspace's Files; `TC_TEST_FILES="<place>/<folder>/…/<file>"` walks it
  by names (a place's name first, "From Mail" for the mail lens), pushing
  each folder and opening a last file; `TC_TEST_ACTION=files-folder:<name>`,
  `files-document:<name>` or `files-upload` (a 600 × 400 PNG the app draws,
  "Proof picture.png") acts once on the folder the walk ends in, and
  `files-original` presses Open the original on the Quick Look screen it
  ends on; `files-office` presses Open in Word there once it shows.
- **Checked on the box**: the contract package builds and its tests pass
  on Linux (Swift 6.4.2); FilesTests runs there in a scratch package of
  FilesRules, OriginalFiles, FilesHost and WorkRead with stand-ins for
  `ActionError` and `AttachmentUpload` (the rest of the client needs SQLite,
  Security and `URLSessionWebSocketTask`); the app's files are parse-checked
  only. On the Mac `bun run ios:test:client` passes (1,633 tests,
  2026-11-23) and the Files steps ran on the simulator in both themes
  (docs/agents/work-files.md "Unproven").

## Files anywhere (2026-12-26)

A thread's pages, pictures, clips, PDFs and files open whichever computer the thread runs on.

- **One rule.** Every read goes over that computer's own `EnvironmentClient`. For a computer behind the box that is its
  relayed lane. The box's `/asset/…` address serves the box's own files and pages alone: asking it for another
  computer's was why far pages and pictures never drew. `HostFiles.swift` (client package Client/) holds the reads:
  `filePart` (`attachment.readRange`, else `fs.media` with `media.read` for a picture outside that fence), `file` (512 KB
  parts, three at once, so a streaming reply on the same socket is not held), `page` (`/asset/page` on the paired
  computer, `page.read` on a lane), `livePage` and `livePageFile` (`fs.page`, `fs.pagePart`), `folder` (`fs.list` in a
  project, else `fs.projectFiles` read one level deep).
- **Which Docket answers.** `attachment.readRange`, `fs.media`, `fs.page` and `resources.made.*` cross a lane from
  1.0.572; `page.read` from 1.0.574 at both ends. An older one refuses, and `HostFileProblem.needsNewest` says "GamingPC
  needs the newest Docket to show this". `HostFileProblem` is the one place a failed read becomes words: away (asleep,
  offline, trying, locked), older, missing, outside the fence, a folder, too large. A view that failed with
  `waitsForLink` reads again when a computer comes back, with no tap.
- **A tap on a link.** `LinkTarget` (Rendering/LinkTarget.swift) reads an address as the desktop does (`parseLinkHref`,
  `threadMentions`): web, mail or phone, a thread, a file with its line, or nothing. `AttributedString.linkFiles`
  makes a link of inline code only when it can hardly be anything but a file (`src/app.ts:12` yes, `console.log` and
  `origin/master` no). `View.opensLinks(client:sessionId:)` sets what each opens for a whole screen, so a reply, a plan
  and a note need no code of their own; a file's own words use `opensLinks(client:cwd:)`.
- **The viewer** (ios/TempCode/Sources/HostFiles/). `AppCover` presents over whatever is in front (a sheet over a sheet),
  since a link sits on any of them. `HostFileScreen` asks the thread's own computer, then the computer the address
  names, then the others that are up (`HostPath.askOrder`); when the thread's own is away the search stops there, since
  the same path elsewhere is another file. Then by `FileKind`: Quick Look for pictures, PDFs, Office files and sound; a
  clip through `RecordingLoader` by range; `CodeReader` for text up to 2 MB, at its line; `MarkdownPage` for `.md`;
  `LivePageView` for HTML; a folder's rows. A name that does not say is read by its first bytes.
- **The live page's fence.** The web view holds no key and no store. Its own scheme (`docket-page:`) asks `fs.pagePart`
  with the page's token, and the host judges every address. Where the host's answer says `web: false` a content rule
  list refuses every other address before the first byte loads.
- **Resources** (`Client/MadeResources.swift`, `HostFiles/MadeThings.swift`). `MadeAsk.thread` asks a thread's project
  (else workspace) and keeps the rows of the thread and its subagents; a master is asked as `{master}` on its computer and
  every computer holding a thread of its batch; `MadeAsk.job` asks each copy of the job. `MadeList` merges newest first
  down to the newest edge a list with a page left has read. `MadeOpener` opens a row by what its computer answers.
  Boards are not drawn on the phone and say so.
- **Files from the phone.** `ComposerUpload` takes a photo, a shot (`CameraPicker`) or any file, in parts of 512 KB at most
  (`Client/Attachments.swift`), its digest worked out off the main actor.
- **The proof.** `TC_PROOF_SET=files-anywhere` on `bun scripts/ios-sim-proof-local.ts`: the seeds are
  scripts/lib/ios-files-seeds.ts (one file of every kind), the taps `UITests/FilesAnywhereTests.swift`.
  `TC_COMPUTER="Studio Mac"` opens a shot's route on that computer, `TC_LINK=<address>` follows a link.

## Files and the editors on the phone (2026-11-23)

- **One open file** is `FileReaderPage` (`Route.file`), the page any screen
  pushes for a canvas item; the thread's Item segment shows the same kind's
  view. More's rows are `ReaderVerbs.of` for both; `ReaderFrame` adds the
  review row and the sheets (Comments, Review Changes, Comment) around the
  kind's view, and `ReaderFile` holds the file's `WorkComments` and
  `WorkReview`.
- **The client's Work/Reader**: `ReaderPlaces` (the place he stopped, the
  last 200 files), `ReaderCache` (three renders and their first pictures in
  memory by `rev`, 64 MB at most, nothing on disk), `ReaderOpens` (one read a
  file and `rev`), `FirstPicture`, `HostCan` (a method an older host does not know), `DeckPager`
  (a deck's pages, notes and the slide's share of the height),
  `HostedTickets` (the hosted editor's ticket asked early, used once),
  `PagePreviewSource` (print pages read at one `rev`), `ReviewGroup`.
- **A document or sheet kept as a file** goes to the hosted view
  (`ItemBody.of`, by its item); its host opens it or refuses in words the
  phone shows (`HostedFailure`).
- **From Files** a seated file opens on that page; Ask there finds the
  thread that holds the file or starts one with it (`FileAsk`,
  `WorkHost.ask(workspaceId:item:chip:text:session:)`).
- **M3b, the reader**: a PDF's highlights, notes and fields over
  `work.pdf.mark`, `unmark`, `setField`, `review` (`PdfLayer.swift`,
  `PdfLayerModel`, `PdfLayerDraw`); a meeting's recording played by range
  (`work.meetings.recording`, `MeetingPlayer`) and its tasks decided
  (`work.meetings.decide`, `MeetingActions`); history's Restore
  (`work.history.restore`, `HistoryRestore`); Ask landing on Chat
  (`WorkCanvas.landOnChat`, `AskLanding`, `ThreadScreenModel.land`); two
  pages and the table for a document with comments, a deck with notes and a
  video (`ReaderHalves`, `ReaderSpread`, `ReaderBeside`). Tests:
  `ReaderLayerTests`.
- **M3c, the editor's frame, Share and the clicker**: the hosted page opens
  with `chrome=none` (`HostedBridge.framed`) and talks over one bridge, the
  `tcFrame` handler (`HostedFrame`: `drawn`, `state`, `found` in; format,
  find, undo and redo out; only from the ticket's origin in the main frame);
  the web view fades in on `drawn`, the format row (`HostedFormatRow`) shows
  while he types, More's Undo, Redo and Find ask the page
  (`ReaderCommands.frame`, `ReaderFacts.finds/undo/redo`), Find is the
  system's find bar over a `UIFindSession` the page answers. Share is
  `ShareLinkSheet` over `work.guests.forItem`, `create` (with an attempt key,
  `PendingPress.Kind.guestLink` now reads back by `work.guests.attempt`),
  `setRole`, `rekey`, `revoke` (`ShareSource`, `ShareRules`,
  `WorkHost+Guests.swift`). The clicker runs on `work.slides.show.state`,
  `press` and the `work.slides.show` push (`WorkHost.shows`, `showsRev`,
  `ShowLink`, `HostClicker`), reached from the Work list's "Showing on" row
  and a showing deck's More (`ReaderVerb.clicker`). Tests:
  `EditorFrameTests`, scripts/ios-share-fixture.test.ts.
- **Save to TempCode** is the share extension `TempCodeShare`
  (ios/TempCode/ShareExtension/, the sheet in Sources/Work/Share/): one queue
  in the App Group (`ShareInbox`), one uploader (`ShareUploader`), the places
  and keys the app leaves it (`ShareTargets`, `ShareKeys`, `ShareBridge`), and
  what a host refused at the head of that workspace's Files screen
  (`ShareRefused`).
- The account is docs/agents/work-phone-files.md; the look is
  docs/IOS-DESIGN.md "A file on the phone", "Save to TempCode" and "The
  clicker".

## The data path's two contracts (the performance pass, 2026-11)

What a push and a key may re-run is written down in docs/IOS-DESIGN.md
"Performance" ("What a push and a key may re-run"), and the client
package's tests hold it: `ObservationIsolationTests`, `PushIngressTests`,
`TranscriptModelTests`, `ComposerDraftTests`. `TranscriptModelTests` plays a
thread a step at a time and holds the model's rows to a whole build after
each, the open turn's builds from a seam among them (`seamBuilds`,
`TranscriptRows.Seam`, `TurnTell`, `TurnStamp`: "Rows built where the thread
changed"). Before changing the client's
state, a list reader or the composer, read that section. The rules a change
most easily breaks:

- **A thread is a `ThreadModel`, never a value in an observed dictionary.**
  Inside the package a thread is written in place through
  `EnvironmentClient.write(_:_:)` and read with nothing tracked through
  `peek(_:)`. A view takes `client.thread(id)` and then the one projection
  it draws (`content`, `dock`, `flags`, `overlays`, `frame`).
  `client.threads[id]` and `ThreadModel.state` answer the whole value and
  run their reader at every write to the thread: only a view that is the
  thread's own page reads them (a board, the fleet, the sources), and only
  while it is in view (`HeroGate`). `ThreadScreen.body` reads `frame` and
  `flags`, and of the session `SessionFacts` alone; a fact it needs is
  added to `FrameFacts`, kept without walking the thread, or to
  `SessionFacts` (Rendering/ThreadFrame.swift), never read off the meta. A view that draws rows never holds a `ThreadState`.
- **Sessions: pick the reader.** `client.session(id)` tracks that session
  alone. `listedSessions` is the list screens' copy, up to 200 ms old while
  a list shows (a thread that comes or goes lands at once; every other
  change lands quietly, so a list never animates mid-scroll) and 250 ms
  while none does. `currentSession(_:)` and `currentSessions` are the store as
  it is now with nothing tracked: code that acts (a send, the badge, a
  launch route, `markSeen`) reads these, never the trailing list. There is
  no `sessions` property, so a new reader has to choose.
- **A new write to `ThreadFold.items` goes through `set(_:_:)`** (a key
  through `rekeyEcho`, growth through `append`), which records it in
  `FoldChanges`. A write that skips it leaves a stale row on screen;
  scripts/ios-fold-writes.test.ts holds the source to one site of each.
- **A new push kind joins `PushIngress`**, or empties it first, or is
  listed as free of order in `EnvironmentClient.apply`. One that bypasses
  the queue can overtake queued rows.
- **Cache writes go through `CacheWriter`** in the order the client applied
  them; a read that must see them awaits `cacheWrites.drained()`.
- **Nothing below `ThreadScreen` in the dock holds a `SessionMeta`.** The
  dock draws a `ComposerChrome`; an action reads `client.currentSession`
  when it runs. A field the dock needs is added to the chrome.
- **Only the field reads `ComposerDraft.text`.** Everything else reads
  `hasContent`.
- **No `TimelineView`, no `KeyframeAnimator`.** Either one, while it is
  on screen, runs SwiftUI's display link on the main thread every frame. A
  clock is a `Tick` (Design/LiveText.swift); a loop is a Core Animation
  layer (`Motion.repeating`, Thread/WorkingLine.swift); a short fade steps
  its own clock from a task that ends (Thread/StreamFade.swift).
- **A view's body counts itself** where the perf set gates it
  (`let _ = PerfCounters.bump(...)`); a new view on the push or key path
  that should stay still gets a counter and a gate.

## The data path, the cache and the socket (the iOS speed pass, 2026-12)

- **Observed dictionaries are written only when the value changes.** A
  `_modify` write of nil notifies every reader even when nothing was there, so
  `NotesState`, `LooksState`, `Boards` and the store's maps go through guarded
  helpers; bookkeeping no view reads is `@ObservationIgnored`.
- **The session store keeps a children index** (`childrenByParent`), so
  `descendants`, `isUnder` and a board's agents walk only their own subtree. A
  projection says which ids it `touches`; a put, move or remove refreshes only
  the projections that touch it, and a projection whose reader is gone is
  pruned at the next refresh. `agentsShown` hears a parent's answer turn, not a
  child's status line.
- **Closed threads.** A thread closed is kept for a reopen in an LRU of 8
  (`closedHeld`); older ones are let go with their projections. A memory
  warning (`AppModel.followMemoryWarnings`) lets go of every closed thread
  (`purgeClosedThreads`); an open one is kept. A thread let go is kept by weak
  reference (`letGo`): a screen under a pushed one has closed its thread
  (`onDisappear`) yet still holds the model, so it reads on and its reopen
  takes the same model back, older pages and all, its send click caught up to
  the newest meta; a model no screen holds is freed. A board's status lands at once, never behind the list's 250 ms
  trail.
- **Keyed cache drains.** `CacheWriter.write(touching:)` tags a write with the
  session it touches, or with `nil` for one that may touch any (the launch's
  thread cap); `drained(for:)` waits only for writes to that session and the
  `nil` ones, so one thread's history page never waits behind another's. A
  plain `write {}` touches no session and is never waited for by a key.
- **A board's history** folds what the cache holds before it asks the host,
  and writes each page it gets back to the cache while the thread holds at most
  1,000 rows. A drop mid-load goes on from the page it reached
  (`HistoryProgress`); a reconnect whose resume fails leaves the thread
  loading, never empty and live.
- **The cache's launch.** The database opens on first use, off the paint. The
  launch reads the list, its cursor, the read marks and the icons in one hop
  (`SessionCache.launch`). The cap of 200 threads a host kept on disk
  (`trimThreads`) runs behind the paint through `cacheWrites`, tagged `nil`,
  so a thread opened at launch reads the cache after it. A file is moved
  aside only on `SQLITE_CORRUPT` or `SQLITE_NOTADB`: one iOS keeps shut until
  the first unlock, or one busy or full, stays where it is. Keychain keys are
  read once a process (`KeyMemo`, cleared on set and remove; a miss is not
  kept).
- **Pushes in the background.** A notification's decide wakes the client that
  owns the thread and the carrier it rides (`via`), polls every 50 ms, and sets
  the client back to background when the app is not active.
- **The socket.** An answer's result is decoded once, into the method's output
  type, off the `Transport` actor. `statuses` never repeats a status. When the
  app comes back inside the 10 s grace, or the network returns, the probe runs
  as before, and after 175 ms of silence (`probeHedgeMs`) a new socket opens
  beside it: whichever answers first wins, and a probe that reaches its 5 s
  deadline hands over to the socket already opening; a probe's late answer
  never touches a newer probe (`probeTurn`). `statuses` is the truth: a stale
  replace shows `reconnecting` at once, since readers wait on its `open` for
  the next socket. Keeping a quick replace from flashing "Reconnecting…" is
  the status line's to do, not the socket's.
- **Tests.** `DataPathTests` (the index, scoped refresh, pruning, the LRU, the
  purge, guarded writes, keyed drains), `SessionCacheLaunchTests`,
  `SocketHedgeTests`, `EnvironmentClientTests` (a board's history from the
  cache, resume after a drop, a failed resume), `BatchClientTests` (status at
  once), `LiveVideoTests` (a frame that lands after its play ended reaches
  neither the layer nor the count). The cache, socket, video and drain suites
  also run on the box in scratch packages; the rest need the Mac.

## A thread's open is one ask (the perf sweep's M13, 2026-11-26)

- **One ask.** A thread not yet subscribed on the current socket opens and
  resumes with `session.events {subscribe: true}`: the host subscribes the
  socket, then reads, so a row appended after the subscription is pushed and
  one before it is in the page, and it answers `subscribed: true`
  (`Subscriptions.resume`, Client/Subscriptions.swift, the desktop's
  lib/connection/subscriptions.ts). There is no hello flag for it, as on the
  desktop: the answer is the test. A host that predates the flag answers
  without it, and the phone then asks `session.subscribe` and folds the gap
  after its cursor (three asks, as before this pass). A thread already live
  on the socket (a `resync`, a retry) reads with no `subscribe`.
- **What the ask names.** `afterSeq` and `afterTs`, the time of the last
  persisted row folded (`ThreadState.cursorTs`): a host that gave that seq to
  another row in a crash answers `reset`, and the fold starts over. `tail`
  for a thread with nothing held. `shown: true` for the thread on screen
  (`visibleThread`), which a host that has the field serves on its
  interactive lane; it changes a lane, never a right.
- **Each reply and message once.** A streamed block's pieces and the whole
  row that ends it meet by message, kind and block number; a whole row that
  names no block still streaming ends the oldest one that is (`ThreadFold.place`).
  Claude's CLI sends every block as a message of its own, so hosts up to
  1.0.574 gave each whole row number 0, and a reply after a thought stood
  twice; the driver now gives it its stream's number (`openProse`). A sent
  message meets its echo only in a row past the newest one held when it left
  (`PendingTurn.after`), so the same words sent twice are two messages. A send
  or a steer whose answer the link lost stands as sending until the thread's
  next page says whether the host has it, 20 s at most (`landed`).
- **The link-up.** On a new socket the thread on screen asks first, before
  the focus, the read marks, the shell's lists and the other kept threads
  (EnvironmentClient `handle(.opened)`); `resumeAll` joins that ask and
  resumes the rest four at a time.
- **Holds.** Pushes that land while the ask is out are held and folded after
  the page, each seq once and in order, a row the page already holds
  dropped; a `reset` throws the fold away first, unless the reader is up in
  the thread: then its rows join under the ones held, and `mend` fetches the
  hole between (`readerPlace`). An answer from a socket
  that has since dropped folds nothing. A failed ask that subscribes (its
  answer lost, or its owner gone while it was out) is followed by
  `session.unsubscribe` when the socket is up, unless a newer resume owns
  the thread; nothing asks again on its own (the owner or the next session
  does), and a retry the owner makes the moment an ask fails is an ask of
  its own, never the failed one joined (the ask leaves `inFlight` as it ends). The host's refusal of an id it does not show (`unknown session`,
  wire.ts) marks the thread gone; any other refusal of the read leaves it
  loading for the next page. The key's capability is the host's to check
  on every ask, as before.
- **Tests.** `SubscriptionsTests` (a stand-in wire that counts asks: the one
  ask, `afterTs` and `shown`, the older host's three, a reset with a
  duplicate push, a lane drop mid-ask, a lost answer and a refusal, an owner
  that leaves, the thread on screen first) runs on the box in a scratch
  package as well as on the Mac; `EnvironmentClientTests` "the open of a kept
  thread is one transcript ask" and "the thread on screen resumes ahead of
  the other open ones" hold the client over a fake socket (Mac only).

## Outward presses on the phone

Every later milestone adds its rows here before its screen ships.

Each row is a control on the phone that can send, post, share, publish,
answer or reopen; its keyboard shortcut or accessibility action counts as
the control. The host checks the capability at its door
(`capabilityRefusal`, src/shared/capabilities.ts); the person check is the
literal word a pillar asks past the door (the Outbox's `mustBePerson`,
src/main/server/work/outbox/person.ts; the rules pillar; mail's
`mustApprove`), where `admin` does not stand in. The phone draws a press
only where KeyMay (client package Work/Shell/KeyMay.swift, asked as
`client.work.may(.method)`) says the host would allow it, so a key that may
only read sees none of these. KeyMay is held to the host by
scripts/ios-keymay-fixture.test.ts, which writes
Tests/TempCodeClientTests/Fixtures/keymay.json from the host's own rules for
read, operate, approve, admin, combined, device, pending and revoked keys;
KeyMayTests holds the Swift table to that file. A row marked **Gated**
asks the owner's check (`PressGates`, Touch ID, Face ID or the passcode)
once per attempt before it goes or starts its wait, after the link (no
link: "<host> is offline" at once); a key that may not press sees no
press and so no check. A file in a place others
can open, or a mail's file, also takes the word approve (files/policy.ts):
the host's `can` list per place says so and `FilesRules.offers` reads it.
App files are under ios/TempCode/Sources.

The rules every press below keeps (fix round 2):

- **Frozen, then checked twice.** A press freezes its host, the key it goes
  out under (`PressGates.key`: the key's id and words, and the foreground it
  was pressed in, `|f<n>`, which leaving the screen moves on) and what it
  sends before the owner's check. When the system answers, `PressGates.allow`
  looks the host's client up again: another host, or another key on it
  (even one with the same capability), voids the pass and sends nothing
  (`PressGate.holds`). Each wait checks the key once more when its seconds
  end (`SendWait.Check.key`, `SendWait.why`): a key that differs only in its
  foreground is "TempCode left the screen", so a group's next host, or the
  send after a grant, never goes after a background and return. Share waits until the host
  that serves the item's links answered before it offers Create.
- **The ledger's answer is the host's.** `PressLedger.reached` counts the
  host's words and a refusal the phone made before anything left (an
  encode failure is `ActionError`, never `TransportError.decoding`). The
  box's `linkDown` for a relayed Mac (every hand-off the box could not
  finish says `linkDown:`, relay.ts `forward`: a 30-second deadline, its
  service closing, no presence row), a host's `outcome unknown:` (Mail's
  send whose LifeOS answer was lost, mail/index.ts `OUTCOME_UNKNOWN`), a
  lost socket and a yes the phone cannot read (`.decoding`) are not
  answers: the press stays Checking, keeps its attempt key, and is read
  back. The host's "It may have gone" is `.mayHaveGone`, late or not.
- **A late answer reaches its screen.** An answer after the fifteen
  seconds, and every read-back, goes to its kind's hearer
  (`PressLedger.listen`: a reply's desk by its attempt key, a Create
  link's sheet by its item, a request's sheet by its id); a late refusal
  says the host's words on the item, and a press on many says each item's
  own outcome (`runMany`'s `outcome`, `DecisionResult.states`). A pushed
  item settles a lost press on it at once (`PressLedger.heard`, a mail Send
  of a thread's draft too), and a press settled twice is heard once.
- **Each part that has not left is asked again.** A press on many goes host
  by host, and a send waits for its grant's answer: before each part's
  request (the grant's too) the app must be in front, the host linked and
  its key the one he pressed under (`SendWait.mayStart`,
  `HeldPress.dispatch(ready:)`; grouped Discard freezes its keys as Send
  does); a part that may not start is said beside those that went, never
  sent. The record asks the same once more where the request leaves
  (`PressLedger.mayLeave`, set at the root, with the key each press carries
  and the method the key must still press), and the socket asks it again as
  its send queue releases the frame, after any write the frame waited
  behind (`Transport.release`, a task-local the record sets; a grant and a
  link's role go through `PressLedger.guarded`): a press it stops never left,
  its record goes and its site puts the thing back with the line. Every
  press carries the key the owner's check passed (Mail Send, Try Again,
  Create, Replace, Discard, Edit, a clash's answer, a form's Reopen and Undo
  of a Result too; Reopen and Undo, outside the record, through `guarded`). A grant whose answer was lost says
  so (`HeldPress.GrantLost`); a send that did not start after a grant was
  made says the grant stands.
- **One reading of each item's answer.** A group's on-time answer and its
  late one read an item the host could not confirm (`outcomeUnknown`) as
  "May have gone", never "not sent" (`DecisionResult.state`,
  `GroupOutcome`), and so does a request's row, its head and the note to its
  thread (the host keeps `unknown` on the row's result), and the item's own
  page ("May have gone. … Check Sent first.", never "Not sent"). A request
  answered `running` is Checking on the press's own answer too
  (`PressLedger.NotYetKnown`); its end, from a push or a fresh read, settles
  the press even while its first request is still parked
  (`WorkHost.requestEnded`, `settle(final:)`), and a running answer after an
  end changes nothing. A refused key closes the request sheet and drops a
  read or a receipt started under it (`keyEpoch`). Mail's Send, Send Now and
  a hold send it could not confirm, and Messages' Try Again, answer
  `outcome unknown:` when LifeOS may have taken them (server/work/outcome.ts).
  A lost Try Again settles from the conversation's own read, asked once it
  went Checking and awaited (`retryNow`, then the seed: LifeKit drops an
  equal value, so a change is never waited for), by its outbox id, a reply
  the page no longer holds reading May have gone (`RetryReadBack.truths`);
  a reply lost across a relaunch says so on its conversation
  (`MessagesDesks.readBack(…, host:, ref:)`). An attempt key carries when it
  was made (`PendingPress.newAttempt`, `phone-<ms>-<uuid>`): one older than
  the host keeps answers reads back as unknown and a repeat of it is refused
  (server/work/attemptAge.ts), never "never heard" or sent anew.
- **Undo is on screen for the whole wait.** An item's own page wears the
  Outbox's capsule when the Duo's sidebar is hidden or shows another place
  than the Outbox (`SendUndoPlace`); a thread's held line says a cancelled
  Send itself (`OutboxPresses.notice(for:)`); from
  anywhere else the Outbox's list comes up for a press counting, queued or
  on its way. If he then leaves for another tab or page while it counts, the
  tab he is on shows the same capsule at its root (`outboxUndoFallback`, on
  Home's, Work's, Search's and Needs You's), drawn only while neither the
  list nor an item's page shows it (`OutboxPresses.surfaces`); a
  group's refusal is said there too. A press on many's result is kept until a
  capsule in front, with no countdown over it, has shown it for a toast's
  time; a countdown hides it without spending it, and a later result waits
  behind it (`OutboxNotices`). Each cancel of the wait (the app left, a link
  or key lost, a host not paired) is taken into the same queue at once with
  its own id and the items it names, so two links lost together leave two
  lines, said in turn, and a thread's held line reads its item's own
  (`OutboxPresses.collect`) while the capsule is not saying that same line.
  A new press of an item drops its unseen lines (`OutboxNotices.forget`), so
  a cancel's "Not sent" never shows after the Send that followed it. A Mail
  or Messages countdown whose own page is off screen (Back, another tab), and
  a request's whose sheet he closed, has its Undo at the tab's foot too, one
  capsule per countdown, each Undo bound to its own press and true only if
  that press still waited (`ElsewhereUndo.all`, `SendWait.countingOffScreen`,
  `RequestPressWait.offScreen`; Mail's page, a person's page and a request
  sheet count themselves, as a conversation does); a request sheet that covers
  the tab draws the same capsules over itself (`outboxUndoOverSheet`), so Send
  on one request, Close, then opening another never hides the first's Undo.
  A request's outcome that
  lands with its sheet closed is the toast (`RequestPressWait.toldOff`). VoiceOver hears each line once as its clock
  starts, a sum, a refusal or a cancel, as it hears the countdown
  (`OutboxPresses.speak`). A host whose answer was lost counts as "N
  checking" in the sum. At accessibility sizes the capsule's line wraps and
  Undo sits under it.
- **A locked launch keeps the file.** `work-presses.json` holds ids, refs
  and times, under protection until the first unlock. A file that is there
  and will not read is never taken for none: no press leaves and nothing is
  written over it until it reads (`PendingPresses.read`,
  `PressLedger.readIfUnread`, `unreadLine`).

| Control (view) | Host method | Capability | Person check | A repeat |
|---|---|---|---|---|
| Send, list swipe and context menu (Work/OutboxScreen.swift) | `work.outbox.send {ref, rev, again?}` after the phone's five-second wait (`SendWait`, Work/OutboxPresses.swift) | approve | approve | **Gated.** `rev` is the shown `updatedAt` (`CHANGED_SINCE`); `store.claim` runs one press; `again` only on his Send Again of one `outcomeUnknown` item (`HeldPress`); the wait holds one press per item and sends one at a time; `PressLedger` keeps the press until the host answers, so a second Send waits for its read-back (Checking…) |
| Send, the detail's bar (Work/OutboxItemScreen.swift) | the same | approve | approve | **Gated.** The same |
| Send in a transcript (Work/HeldInline.swift) | the same | approve | approve | **Gated.** The same |
| Send and stop holding, the Send button's menu (Work/OutboxItemScreen.swift) | `work.outbox.grant {from, matcher, label}` at the wait's end, then Send (`HeldPress.dispatch`) | admin | admin, then approve for the Send | **Gated** (one check for both). The grant rides the waiting press, so Undo takes back both; a refused grant sends nothing; never from a group or a request |
| Discard (OutboxScreen, OutboxItemScreen, HeldInline) | `work.outbox.discard {ref}` | approve | approve | **Gated**, after its confirm. A decided item cannot change (`PRESSABLE`); `PressLedger` keeps the press until the host answers |
| Send N, the summary of the ticked rows (Work/OutboxSelect.swift `OutboxSummary`, a sheet from the list's Send N… or the open Duo's detail) | `work.outbox.decide {items: [{ref, do: 'send', rev}], via: 'phone', many: true}`, one per host, after the phone's five-second wait as one press (`OutboxPress.group`, `GroupPress`) | approve | approve | **Gated** (one check for the group, bound to every item's ref and revision). Each item's `rev` is what he saw; never `again` and never a grant, even for a group of one; the wait holds the group as one press beside single Sends; `PressLedger.runMany` writes every item before the call and reads each back by its ref if the answer is lost; the host answers each item, and one that did not go keeps its reason in its row |
| Discard N, the same summary | `work.outbox.decide {items: [{ref, do: 'discard', rev, reason?}], via: 'phone', many: true}`, one per host, at once | approve | approve | **Gated**, after its confirm with "Why, for the thread". The same `rev`, ledger and per-item results |
| Edit's Save (Work/OutboxItemScreen.swift) | `work.outbox.edit {ref, payload, rev}` | approve | approve | **Gated.** `rev` is the `updatedAt` the Edit sheet showed; the host refuses an edit over a newer one (`CHANGED_SINCE`, under the item's lock) and a decided item; `PressLedger` keeps the press until the host answers (a read-back that finds the item moved counts the edit done) |
| Undo a Result (Work/ResultsSheet.swift; Work/AwayReview.swift) | `work.outbox.undo {id}` | approve | approve | **Gated.** The key is frozen before the owner's check, and `WorkHost.undo` runs through `PressLedger.guarded`, so it is asked before the request and again as the socket releases the frame. The host undoes once; the row reads Undone |
| Grant Remove (Work/WorkSettingsScreen.swift) | `work.outbox.ungrant {id}` | admin | admin | removing a removed grant changes nothing |
| An add-on tool's rule (Work/WorkSettingsScreen.swift) | `work.outbox.setRules` | admin | admin | sets a value |
| A held mail's Send, LifeKitUI's composer (Work/Life/WorkLifeHost.swift `hold`) | `work.mail.send {id, seen, sendAt?, sendZone?}` after the phone's five-second wait (`MailPresses`, Work/Life/MailPresses.swift) | approve | approve | **Gated** (the refusal is the composer's own error line, `HeldSendRefusal.gate`). The composer closes on the press and Mail's capsule says "Sending" with Undo for the five seconds, put up for each press as its own countdown starts (a second draft waits behind the first and gets its Undo when its turn comes; the first's is shown again over the second composer's words); Undo sends nothing and opens the draft again; the background, a lost link or a key that may no longer send cancels the wait and says why in the capsule and in the sticky toast the Outbox uses (`FleetToastCenter`, which waits for his tap; each tab, Home, Work and Search, hosts it over its whole split, every pushed route included, so a lock in the five seconds on a person's page, opened from Work or from Search, still shows it on return; a refused send too); a Send that was Checking is heard when its late answer or read-back comes (`presses.listen(.mailSend)`, `WorkHost.mailHeard`, `MailRules.heardLate`): "Sent", or "Scheduled" for a timed one, and a not-sent or may-have-gone line also as the sticky toast; every outcome goes to Mail's capsule only while that capsule is on screen (`LifeViewScreen` counts its scene, `MailPresses.footShown`; `MailRules.outcomePlaces`), else a success is the plain toast that clears itself ("Scheduled" from a person's page, "LifeOS has your mail" after a relaunch); a person's page, which draws no Mail capsule, shows the wait with Undo in TempCode's own `UndoCapsule` (`MailPresses.counting(on:)`); an Undo that comes too late (a shake or ⌘Z) says what became of it: "Already sent", "Already on its way", "It was not sent" or "Checking whether it went" (`SendWait.lateUndo`); the draft stays in LifeOS whatever happens. A second Send of a draft that waits says "Already sending". `seen` must match what LifeOS holds; `HeldSendCheck` re-reads an older composer's draft. `PressLedger.run(.mailSend)` keeps the press under the draft (`PendingPress.mailRef`); a lost answer says "Checking whether it went" and the composer closes on it (LifeKitUI says "Not sent" for anything `hold` throws, so `hold` answers words for Checking and Already Sent, and throws only a refusal); a press still out says the same before any owner's check. Each lost one is read back by the draft's status in LifeOS (`checkMailPresses`, `PressTruth.mail`) on every link and as soon as a LifeOS session opens: a draft still a draft is free to send, one on its way says "This mail already went". A key without approve is told so before any owner's check. LifeKitUI's Retry on a failed mail (`compose:retry`) is fenced (`LifeWriteFence`): on the phone it sends nothing and LifeKitUI says its own "Couldn't send"; a failed mail is not sent again from the phone (its row opens no composer, and the host sends only a draft), only from LifeOS on the computer. Outside TempCode's own screens, routed to the host: keep |
| A reply to a task's Slack or Messages source, LifeKitUI's `TaskReply` (Send, Retry, Undo) | none: no host method holds a task's reply (`work.messages.send` names a conversation, a task's reply names only its message) | none | none | Not drawn: work-kit's `repliesToSources` defaults to `!holdsSends`, so the field is hidden in TempCode; `LifeWriteFence` still refuses `replies:send` and `replies:retry` behind it |
| Send Now on a mail he timed in Mail, the Outbox item's bar (Work/OutboxItemScreen.swift `mailTimedBar`) | `work.mail.sendNow {id, sendAt}` after the phone's five-second wait (`HeldPress.Act.mailNow`, Work/OutboxPresses.swift) | approve | approve | **Gated.** `sendAt` is the time he saw: the host refuses a mail moved since (`TIME_CHANGED`; the hold's under the item's lock, LifeOS's own by a read just before its write). `PressLedger.run(.mailSendNow)` keeps the press under the item's ref with that time; a lost answer reads back by the Outbox's item (`MailRules.sendNowTruth`: gone or timed earlier is done, the same time still waits). It goes after LifeOS's undo time |
| Reschedule and Cancel Send on a mail he timed in Mail (the same bar) | `work.mail.reschedule {id, sendAt, sendZone}`, `work.mail.cancel {id}`, at once | approve | approve | Not outward: each moves or takes back his own mail; Cancel says "already on its way" when LifeOS answers `back: false`. LifeKitUI's Scheduled mailbox keeps its own Cancel (`compose:cancel` to LifeOS) and has no Send Now or Reschedule |
| Nudge and Dismiss, Waiting On (LifeKitUI's `MailWaitingScreen` in Mail's place; Work/Life/WorkLifeHost.swift `nudge`) | `work.mail.nudge {workspaceId, threadId}`; Dismiss and its Undo are LifeOS's `mailWaits:dismiss` and `mailWaits:putBack` through `LifeWriteFence` | operate; LifeOS's token | operate | Nudge starts a thread that only drafts and opens it; Dismiss tells no one |
| Ask on an open mail (LifeKitUI's `ThreadView` bar; `WorkLifeHost.ask`) | `work.mail.chat.find`, then the chat there is, else `session.create {…, mailAdopt}` on his first send (`StartThreadSheet` as Ask) | read; operate | operate (adopt refuses a thread's call) | none: each first send makes one chat; Find opens the one there is |
| Save to Workspace, More on a mail's file (Work/Items/ItemPage.swift; Work/Reader/FileReaderPage.swift) | `work.canvas.keep {itemId}` | operate | none | each press makes a numbered copy ("Budget (1).xlsx"); nothing leaves his computer |
| Create a link in Share (Work/Items/GuestLinkSheet.swift `ShareLinkSheet`, from More's Share…) | `work.guests.create {…, attempt}` | approve | none | **Gated** (the refusal in the sheet's footer; a host refusal in the form's place). Offered once the serving host answered; the host, its key and the draft are frozen before the check. One attempt key per item in `GuestAttempts`, kept through a lost answer, a busy refusal, the sheet opened again and a relaunch (the press record's), until the host answered, a read-back found nothing made, or his New Link; while a lost one is read back by `work.guests.attempt` the form waits ("Checking whether the link was made."), and one found made shows without its address |
| A link's role in Share (`ShareLinkSheet`'s row menu) | `work.guests.setRole` | approve | none | **Gated.** Setting the role it has sends nothing |
| Replace Address… in Share (`ShareLinkSheet`'s row menu, asked first) | `work.guests.rekey {linkId, attempt}` | approve | none | **Gated.** `WorkHost.replaceAddress`: one attempt key a link (`GuestAttempts`, the record's `.guestRekey`), so a repeat after a lost answer replaces nothing again and answers `again`; read back by `work.guests.attempt`; while Checking no second Replace; a fresh key only for his next press once the last one's end is known |
| Revoke in Share (`ShareLinkSheet`'s row menu, asked first) | `work.guests.revoke` | operate | none | revoking a revoked link changes nothing |
| The clicker's presses (Work/Clicker/HostClicker.swift over `ShowLink`) | `work.slides.show.press {showId, act, rev}` | operate | operate on the key itself (clicker.ts `refuse`) | not outward: it steps his own show on his own screen; a press made on an old `rev` is dropped by the host (`moved`) |
| New Address (Work/WorkSettingsScreen.swift) | `work.guests.rekey {linkId, attempt}` | approve | none | **Gated.** The same as Replace Address…; a spinner in the link's menu place while it is out. The address sheet holds one answer for its life (its link, attempt and address); Done acknowledges that attempt alone (`GuestAttempts.shown(attempt:)`), and another address that came meanwhile opens next in its own sheet. The address is kept in memory by its attempt key as it lands (`GuestAttempts.unseen`, never on disk) and shown by whichever screen is open on it, so Back during the press, or an answer after the fifteen seconds, loses nothing; one press per link while one is out (`mayReplace`) |
| Revoke a guest link (Work/WorkSettingsScreen.swift, asked first) | `work.guests.revoke` | operate | none | revoking a revoked link changes nothing |
| Upload into a folder (Work/Files/FilesNewSheet.swift) | `work.files.upload`, `attachment.chunk`, `attachment.commit` | operate; approve for a place others can open | the place's `can` | `op`, fresh per call |
| Make, rename, delete, put back, star (Work/Files/FilesNewSheet.swift, FolderScreen.swift, FilesChange.swift) | `work.files.make`, `rename`, `trash {asked?, forGood?}`, `restore`, `star` | operate; approve where others can open | the place's `can`; a delete others will see, or on a drive with no bin, asks the desktop's question first and sends his yes (`asked`, `forGood`; the host refuses it without). Put Back and Delete's Undo ask operate on the key itself (`admitRestore`): an admin-only key is offered neither, nor a Delete (`FilesHost.caps.operate` is KeyMay's `.filesRestore`) | a fresh `op` each |
| Move… and Copy…, and a file dropped on a folder row (Work/Files/FilesChange.swift `FilesDesk`, FolderScreen.swift) | `work.files.move`, `copy {refs, to, op, asked?}` | operate on `screen`; approve where the source or the folder it goes to is one others can open | the grammar's `refusal` with `to`; into a place others can open, the question `questionFor` words, then `asked` (the host's `admitWrite` refuses a shared change without it) | a fresh `op` each |
| Save to TempCode (the share extension; Work/Share/ShareSheetView.swift) | `attachment.settings`, `work.files.upload {own: true}`, `attachment.chunk`, `attachment.commit` | operate | none | `op` is `<item>-<attempt>` until the host answers; a re-begin after a lost commit answers `landed` |
| Capture's Save, the words (Work/Capture/CaptureSheet.swift) | `work.capture.file {key, …}` | operate | none | `key`, the same across retries. Not outward: his own quick add; Start Thread starts one only on this press |
| Capture's Save, photos and files (the same) | `attachment.settings`, `work.files.upload {own: true}`, `attachment.chunk`, `attachment.commit`, through Save to TempCode's queue | operate | the job's own folder only (the top of it) | the queue's `<item>-<attempt>` `op` |
| The "Capture" and "Voice Note" App Shortcuts and controls (Activity/Shared/CaptureIntents.swift) | none | none | none | They open the sheet and send nothing |
| Receipt's Save (Work/Money/ReceiptSheet.swift) | `work.money.receive` per part | operate | none | the receipt's `key`, made at scan time |
| Comment, reply, resolve, reopen (Work/Reader/CommentSheets.swift) | `work.docs.thread {source, change}` | operate | none | none; the button holds while one is on its way |
| Accept or reject a change (Work/Reader/ReviewSheet.swift) | `work.history.decide` or `work.sheets.review` | operate | none | `editedAt`; one decision at a time |
| Highlight, a highlight's note, Remove Highlight (Work/Items/PdfItemView.swift, Work/Reader/PdfLayerSheets.swift) | `work.pdf.mark`, `work.pdf.unmark` | operate | none | none; one press at a time (`PdfLayerModel`). A row on the host: the file is never written and nothing leaves |
| A PDF field's value, an agent's value's Accept or Reject, the row's Accept All and Reject All (the same) | `work.pdf.setField`, `work.pdf.review {keys}` | operate | none | the keys shown, never `all`; a row on the host until his export |
| A meeting's task Add or Drop, Add N Tasks (Work/Items/ItemKindViews.swift `MeetingPage`) | `work.meetings.decide {itemId, actionIds, decision}` | approve | none | files each in LifeOS for the job, sends to no one: not gated, as `work.prep.decide`; a filed task is not filed again |
| Restore a version, its Undo (Work/Items/ItemKindViews.swift `CompareView`) | `work.history.restore {source, versionId}` | operate | none | not outward: his own document is written at once (Undo restores the version cut before); one others can open gets a branch of suggestions that waits for his Accept in Review Changes (the row above) |
| Accept or reject a deck's change (Work/Items/PdfItemView.swift) | `work.slides.review {…, rev}` | operate | none | `rev` |
| A media frame note (Work/Items/MediaItemView.swift) | `work.media.note` | operate | none | none |
| House rules: add, save, order, remove, a proposal's Add Rule (Work/HouseRulesScreen.swift; Work/Items/ItemKindViews.swift) | `work.rules.add`, `edit`, `order`, `remove`, `decide` | approve | approve | none |
| Write in My Voice (Work/HouseRulesScreen.swift) | `work.workspace.set` | admin | none | sets a value |
| Routine Pause or Resume (Work/Items/RoutinesScreen.swift) | `work.routines.pause` | operate | none | sets a value |
| Digest time and levels (Work/WorkSettingsScreen.swift) | `work.digest.set` on every host | admin | none | sets a value |
| The Work switch (Work/WorkSettingsScreen.swift) | `work.set` | admin | none | sets a value |
| Away on or off, for all or one workspace (Shell/AwaySettings.swift `AwayPresses`) | `away.set` | approve; never on a relayed lane | none | sets a value |
| A clash's Decline, its sheet's Decline (Work/Clash/ClashScreen.swift `ClashAnswerSheet`) | `work.clashes.answer {eventId, way: 'decline', comment?}`, at once | approve | approve (the handler's own check, a thread refused) | **Gated.** `PressLedger.run(.clashAnswer)` keeps the press under `clash:<id>`; a lost answer says "The host did not confirm the send. Check the calendar before trying again." and holds Send; the next link reads the clash list: gone is done, still listed may have gone |
| A clash's Propose New Time, its sheet's Send (the same) | `work.clashes.answer {eventId, way: 'propose', start, end, seen, comment?}`, at once | approve | approve | **Gated.** The same; `seen` is the pair as the sheet showed it, and the host refuses a time once either event moved |
| This Is Fine on a clash (the same) | `work.clashes.waive {id, on, seen}` | operate | none | tells no one; Undo sends `on: false` |
| Prepare, Follow Up on a meeting's page (Work/Prep/PrepScreen.swift) | `work.prep.brief`, `work.prep.followUp` | operate | none (a thread's call refused) | each starts a Work thread that only drafts; a second press while one works answers the same thread |
| Add N Tasks on a meeting's page (the same) | `work.prep.decide {taskIds, decision: 'accept'}` | approve | none | files in LifeOS, sends to no one; each task's key `prep:<page>:<task>` files it once |
| Approve or Deny, Run now or Skip (Thread/CardActions.swift; Thread/AgentDetailScreen.swift) | `session.approve` | approve | none | the host's `requestId` answers once; `deciding` holds a second tap |
| The same from a notice (Push/PushDelegate.swift; `tc.approval`, `tc.run-skip`) | `session.approve` | approve | none | as above; Approve and Run now ask the passcode (`.authenticationRequired`), Deny and Skip do not. A held act's notice (`tc.held`) has no Send |
| Allow, Allow for this thread or Deny a thread's act on a server on its card, and Deny from its notice (Servers/ServerWaitCard.swift; Push/PushDelegate.swift, `tc.server-ask`) | `servers.waits.decide {id, answer}` to Servers' home | approve; never on a relayed lane | approve | the wait answers once; a second answer says it is gone |
| A password or passphrase a thread asked for, typed on its card (Servers/ServerWaitCard.swift) | `servers.secret.set {of, secret, keep}` | approve; never on a relayed lane | approve | sets a value; the phone keeps none of it |
| A terminal on a server: New Terminal, what he types, Take Over, Hand Back, End (Servers/TerminalPage.swift) | `servers.terminal.open`, `attach`, `drive`, `close`; keys on the stream's own socket | approve; never on a relayed lane | approve | the service takes keys from the one who drives alone; what he typed while the link was down goes when it is back, up to 5 s old |
| A sign-in that waits: what he types, or Cancel (Servers/ServerSignInCard.swift) | `servers.signIn.answer {ask}` | approve; never on a relayed lane | approve | the question's own id: one answered elsewhere, or out of time, is no error |
| A server: Try Again, Disconnect, Trust the New Key, its password (Servers/ServerPage.swift) | `servers.test`, `disconnect`, `hostKey.accept {fingerprint}`, `secret.set` | approve; never on a relayed lane | approve | the fingerprint he saw: another change in between is refused |
| A server's files: Save, New Folder, Rename, Delete, an upload (Servers/ServerFilesScreen.swift) | `servers.files.write {base}`, `files.change` | approve; never on a relayed lane | approve | the version he opened; an upload has `base: null`, so it never writes over a file |
| A copy: Pause, Go On, Retry, Stop, its answer, Clear (the same) | `servers.transfers.act` | approve; never on a relayed lane | approve | the copy's own state |
| A question's answer (Thread/CardActions.swift) | `session.answer` | operate | none | the request answers once |
| A thread's permission (Thread/ComposerRow.swift) | `session.permission` | approve | none | sets a value |
| A thread's speed, the model menu's Speed (Thread/ComposerRow.swift) | `session.tune {sessionId, fast?, ultrafast?}` | operate | none | sets a value |
| Ask about an item or a file (Work/Items/ItemPage.swift; Work/Reader/FileReaderPage.swift) | `session.send`, or `work.canvas.open` and `session.create` | operate | none | none |
| An `@` pick, a dropped row, Add to Thread… (Thread/ComposerMentions.swift; Work/Files/AddToThreadSheet.swift) | none: the chip waits in the box; it goes only as words of his next Send (`session.send`) | `@` asks approve (`work.canvas.mentions`); Add to Thread is offered with `session.send` | none | none; the same chip is held once |
| Move Up, Move Down in the item switcher (Work/Items/ItemPage.swift) | `work.canvas.reorder {sessionId, order}` | operate | none | sets an order: not outward |
| New Work workspace, new Work chat (Work/WorkCreateSheets.swift) | `workspace.create`, `session.create` | operate | none | none |
| Live computer: Take Over, Hand Back (Work/Items/LivePicture.swift) | `computer.drive` | operate; never on a relayed lane | none | sets a value |
| Live computer: Stop (Work/Items/LivePicture.swift) | `computer.stop` | operate | none | none |
| Live computer: Paste, the button and ⌘V (Work/Items/LivePicture.swift) | `video.paste` | approve; never on a relayed lane | none | none |
| The browser item's Take Over (Work/Items/ItemKindViews.swift) | `work.browser.drive` | operate | none | sets a value |
| Send, a conversation's composer (Work/Messages/ChatScreen.swift, `MessagesPresses`) | `work.messages.send {workspaceId, chatId, text, attempt}` after the phone's five-second wait (`SendWait`) | approve | approve | **Gated.** A fresh `attempt` a press, which the host answers once for a day (`work.messages.attempt` reads it back without sending); `PressLedger` keeps the press under the ref `chat:<workspace>:<chat>`, so a second Send there waits for its read-back (Checking…). A reply put back (the background, a lost link or key) or refused goes back into its field, and, when that conversation is not on screen (ChatScreen's task counts it), is also the sticky toast, named ("Not sent to Dana Lee: …", `MessagesRules.offLine`); so is a reply read back late as not sent (`MessagesDesks.heardLate`, `MessagesRules.lateLine`; "Reply not sent: …" once a relaunch has lost the name) |
| Undo, under his reply while LifeOS holds it (Work/Messages/ChatScreen.swift) | `work.messages.undo {workspaceId, chatId, id}` | approve | approve | takes back nothing twice: LifeOS answers the words once, a second Undo is refused |
| Retry, under his failed reply (Work/Messages/ChatScreen.swift) | `work.messages.retry {workspaceId, chatId, id}` | approve | approve | **Gated.** LifeOS retries a failed row only. `PressLedger.run(.chatRetry)` under LifeOS's outbox row (`ChatPress.retryRef`): while it is out or its answer was lost the row says Sending… or Checking… and offers no Retry, until LifeOS's own row, read once the host is linked again, says what became of it (`settleRetry`, `PressTruth.retry`: still failed is never taken) |
| Copy a thread's copy-only draft (Work/Messages/ChatScreen.swift) | `work.messages.dropDraft {workspaceId, id}` after the copy | operate | operate | dropping a dropped draft changes nothing; nothing is sent |
| A held chat draft's Open (Work/Messages/ChatScreen.swift) | none: opens its Outbox item, whose Send is the Outbox's row above | none | none | the Outbox's |
| A slipped row's Done, Next week, Drop, Stop waiting, None needed in Review, the swipes, context menu and accessibility actions (Work/Review/ReviewScreen.swift) | `work.review.settle {row, how, tz, sector?}` on the host `ReviewDesk.settleHost` names | approve | none (a thread's call refused) | the thing's own write and nothing else (a task done or moved, a wait put off or dismissed, a mark): not gated, nothing leaves; the row leaves and Undo is `work.review.undo {token}`, good once for half an hour |
| A slipped held item's Discard in Review (the same) | `work.review.settle {row: {kind: 'held'}, how: 'drop'}`, which calls the Outbox's discard on the item's host | approve | none past the door | not gated, as the desktop's; never a send. Open on a held row is the Outbox item, whose Send is the Outbox's row above |
| A slipped mail's Nudge in Review (the same) | `work.review.settle {row: {kind: 'mail'}, how: 'now'}` on a host with a workspace of the job | approve | none past the door | starts a thread that only drafts (held as every draft) and opens it; the host starts it only while the wait is the row's own |
| Accept and Discard on To Confirm, a job's Money (Work/Money/MoneyScreen.swift) | `work.money.accept {id, fields}`; `work.money.drop {id}`, Undo `{id, undo: true}` | operate | none (a thread's call refused) | his own ledger: nothing leaves. The host files a receipt once (a repeat answers what was filed, or refuses other figures); a discard after a filing answers `dropped: false` ("… was already filed") |
| Paid on an open row, a job's Money (the same) | `work.money.paid {workspaceId, at: {ref, row, sig}}` | operate | none (a thread's call refused) | the row as the phone last read it: a row that changed answers `changed` and nothing is written ("The ledger changed. Showing it as it is now."); a row with money both ways has no Paid (it is settled in the sheet) |
| Close and Reopen on one of our forms, Forms' swipe, context menu and accessibility actions (Work/Places/FormsScreen.swift) | `work.forms.close {itemId, open}` | operate | Reopen: approve on the key (`mustBePerson`, M5b); Close: none (a thread refused) | **Reopen is gated**: it shares the public link again. Setting the state it has changes nothing |
| Close and Reopen on a Microsoft form, Forms' list and the answers' menu (the same; `MsFormAnswersScreen`) | `work.msforms.close {workspaceId, formId, open}` | operate | Reopen: approve on the key (M5b); Close: none (a thread refused) | **Reopen is gated**: Forms takes answers again. A closed form's Collect is the held publish, on the desktop |
| Answers seen, opening a Microsoft form's answers (the same) | `work.msforms.seen` | operate | none | marks what was new as seen and the tell done; nothing leaves |
| Run on a play (Work/Places/PlaysScreen.swift) | `work.routines.playStart {id, inputs}` | operate | none (a thread refused) | starts a Work thread that only drafts and opens it; each press starts one |
| Run Now on a routine (Work/Items/RoutinesScreen.swift) | `work.routines.runNow {id}` | operate | none (a thread refused) | the run already running answers; a routine's sends are held as every thread's |
| Make from a template, Files' New (Work/Files/FilesNewSheet.swift) | `work.templates.make {workspaceId, template, into, fields, today}` | operate | none | each press makes a new file in the folder (a numbered name); nothing leaves |
| A dashboard's pull to refresh (Work/Items/ItemKindViews.swift) | `work.dashboards.refresh {itemId}` | operate | none (a thread refused) | reads the sheets again; writes nothing |
| Wake and Sleep on the Windows VM, Computers (Work/ComputersScreen.swift) | `work.winvm.wake`, `work.winvm.sleep` | operate | Sleep: a thread refused | sets the machine's state; a second press while it moves is not drawn |
| Copy in the live picture, while he drives (Work/Items/LivePicture.swift) | `video.copy {stream}` | approve; never on a relayed lane | none | reads the far clipboard onto his own; nothing leaves |
| Open on <computer>, Connections and a job's settings (Work/Places/ConnectionsScreen.swift, JobSettingsView.swift) | `work.reveal {target: {settings}}` | approve, on `screen` | none | the host's window goes to the page; it presses nothing there. Not drawn while the box says a relayed Mac is locked: KeyMay's live lane is `.relayedLocked` then (`KeyMay.Lane.of`, `WorkHost.relayLocked`) |
| Done on a task (Today's tick, Work/Today/TodayScreen.swift) | `work.tasks.done {workspaceId, taskId}` | approve | none. The host checks the task's sector against the workspace | no attempt key |
| Send N on a thread's request (Work/OutboxRequestSheet.swift) | `work.outbox.decide {request, receipts}` after the phone's five-second wait (`RequestPressWait`) | approve | approve on a client key | **Gated.** The ticked receipts, the host and the key are frozen; the background or a lost link cancels the wait and says so, and at its end the link and the key are checked again (`RequestPresses.check`). `PressLedger.run(.outboxDecide)` under `request:<id>`: a lost answer is Checking, never "Not sent", and the request is read back on the next link and on its push (answered is his press, its rows' results shown, once the host no longer says `running`: claimed with items still going is still Checking; open is not sent). After a relaunch the record's own press keeps the sheet Checking and refuses a second Send before the owner's check; Checking is said in the label's ink, and VoiceOver hears "Checking". The host claims the request once |
| Send Later, and Send Now on a send the hold timed (Work/OutboxItemScreen.swift) | `work.outbox.decide {items: [{do: 'later'}]}`, `work.outbox.sendNow {ref, rev}`, after the five-second wait | approve | approve | **Gated.** `PressLedger.run(.outboxLater)` and `(.outboxSendNow)` under the item's ref: Send Later reads back scheduled as done; Send Now reads back by the time he saw (`PressTruth.sendNow`: still that time is not sent, sent or on its way is done) |
| Not Now on a request (Work/OutboxRequestSheet.swift) | `work.outbox.decline {request}` | approve | approve on a client key | a decided request keeps its state |

## Send to thread on the phone (lane P1, 2026-12)

The desktop's Send to thread…, Report to Docket…, Also send to and New master from this…
(docs/agents/send-to-thread.md, docs/agents/master-threads.md), and Work's screen use and batch Undo, on the iPhone
and the iPad.

- **The rules** are the client package's Rendering/Forward.swift, ported from src/shared/forward.ts and
  src/renderer/src/lib/forward.ts with their cases (ForwardTests): `ForwardText.parse` and `Forwarded.plain`
  (`parseForward`, `forwardedPlain`), `ForwardTargets.order` and `.rows` (masters first, newest first, then the
  rest, never the message's own thread, an archived one or a subagent; any host; forty threads past the masters;
  `ThreadRef` is a thread by host and id), `.reportTarget` and `.keeping` (`reportTo` on the global defaults),
  `.place` ("temp-code, on the box"), `ForwardSend.params` (a row on the same host goes by its `seq`; another
  host's, a whole reply or a row the phone cannot name goes with `text`, `title`, `wrote` and `work`; a host whose
  hello lacks `forward` is refused with "Couldn't send. Its computer needs an update first."), `.sentWords` and
  `.failureWords` (`forwardedWords`, `steerFailureWords`).
- **The wire.** `session.forward` was already in the subset; `defaults.get` and `defaults.set` (with
  `ThreadDefaults`) joined it for `reportTo`. `EnvironmentClient.forward`, `.globalDefaults` and
  `.setGlobalDefaults` (Client/Actions.swift).
- **Who wrote a row.** `UserTurn.wroteBy` is the row's `by` (`ForwardSource.wrote`: the owner, or a key that may
  approve, is `.person`); only `.person` reads as a forward. The phone's own pending turn is `.person`.
  `TurnEnd.answerSeq` is the closing line's last reply row, which a whole reply sends with its words.
- **The menu.** `ForwardMenuItems` after Copy on `UserTurnRow`, the settled `StreamingAssistantRow` (the one
  message, by its row) and `TurnLineRow` (the whole reply, once its turn is closed). The transcript names its
  thread through `\.transcriptThread`. The flag glyph is new (scripts/lib/ios-icons.ts `flag`, Flag02Icon, the
  desktop's).
- **The sheet** (Thread/ForwardSheet.swift) is presented once from the root (`ForwardSheetHost` beside the fleet
  switches' host), opened through `ForwardCenter.shared.open`. The order is taken when it opens. Report to Docket
  reads `defaults.get` from the first host that answers; a first pick is written with `defaults.set`, laid on that
  host's set as it stands, on the first host paired directly whose key allows admin; with no such key it is kept for
  that report alone. Send asks the receiving thread's host; its yes closes the sheet and says where it went in
  `FleetToastCenter`'s line; a refusal leaves the sheet as it was, his line in it, with the reason in that line; a
  key that may not act there gets the block's own words. A send whose answer never came (`TransportError
  .mayHaveReached`: the socket closed or the call was cancelled while it waited, a yes the phone could not read, or
  the box's relay failing it as `linkDown` after it passed it on to the Mac; never the relay's preflight
  `unavailable` or the host's own words; the board's orders and Summarize take the same check)
  throws `Unconfirmed`: `session.forward` takes no key that makes a repeat safe, so the sheet stays, says
  "Couldn't confirm the send to <thread>. Open it to check." (`ForwardSend.unconfirmedWords`), and its one press is
  Open, never Send again. The press is kept with its target, title and words (`ForwardPress`), so while it is out
  the target and line hold and the warning and Open are of the thread it went to.
- **The board's orders** (Run again, End review and land, Ask for a status, on the board and the Masters page: every
  press that words the master) go through `EnvironmentClient.order(_:text:asked:)`. The host refuses a
  `queue.add` marked `order` while the master waits on a question. The refusal (`ORDER_WAITS_ON_QUESTION` in
  src/shared/batchWords.ts and `OrderReceipts.waitsOnQuestion` in Swift) opens the master after OK. From the board, OK
  brings chat forward. A queued order cannot answer a question that opens later. An order its master cannot start now
  (a paused master, a start still owed, a recovery the host will make by itself) is refused in what holds it (`ORDER_HELD_PAUSED`,
  `ORDER_HELD_UNSTARTED`, `ORDER_HELD_RECOVERY`),
  shown as any refusal is; a failed or stopped master takes it as a new turn.
  An order goes only to a host whose hello names `queue.order` (capabilities.ts HOST_FEATURES; `OrderGate` in
  Swift, `takesOrders` in batchWords.ts for the desktop's `commands.queueOrder`). A host older than the mark drops it
  unread and could take the words as a card's answer: nothing is sent, and the answer is `OrderGate.needsUpdate`
  (`ORDER_NEEDS_UPDATE`), which opens the master as the question refusal does. Through the box's relay the far host
  swallows its own hello and the carrier composes the lane's (relay.ts `attachRelayed`): it carries the features the
  far host published with its presence (`MacPresence.features`, in `peer.register` and each `peer.presence`, kept on
  the row as `HostPresence.features`), and none for an older host, which then reads as old.
  The client holds one receipt per master and ask (`.step(name)`, `.status`, and `.review` held per thread: an
  order to end A and B holds A and B each, so a row's menu and any selection with either read it, and one leaving
  review lets only its own go). Masters and the board read the same receipt across view changes and lost links. A
  refusal frees the press and returns the host's words. A taken receipt frees the press after a minute if the ask
  still stands. A receipt that says Not confirmed keeps the press from sending again until the ask ends
  (`settleOrders`: the step leaves failed, the thread leaves review, the status is fresh; a screen settles an ask only
  when it knows that ask's whole set, so Masters, whose brief names only the newest failed step, settles step receipts
  only when none stands failed, `OrderReceipts.mastersSteps`) or a board read identifies
  the order (`confirmOrders`: by the id the client made at the press and sent as `queue.add`'s `orderId`, which the
  host writes on the user row and the account's entry carries as `TimelineEntry.orderId`; never by its words, which
  the entry clips to one line and another order may repeat), which settles it as taken in the client for both
  screens. From a host that carries no id it stays not confirmed. A board still waiting for a batch or child digests keeps the receipts those reads will settle.
- **The bubble.** `ForwardedQuote` (TranscriptRows.swift) draws the source line and the quote; Copy takes
  `Forwarded.plain`; the thread's name is words (the phone opens no thread from it).
- **Also send to.** Rendering/AlsoSend.swift (`otherMasters` by name, `way` for each copy as the thread stands
  now, `names`, `sentWords`, the one `toast`, the steer's failure words; AlsoSendTests), Thread/AlsoSendViews.swift
  (`AlsoSendMenu`, `AlsoLine`, `AlsoSendRun`) and the composer's `alsoTo`: on a master `ComposerBox`'s `+` is a
  menu (Add photos, Also send to). The menu and the line read the registry themselves, so a push on any host never
  re-runs the composer's body. Copies go once his own send has gone (a refusal of it gives the picks back);
  photos with picks refuse the send with `AlsoSend.noFiles`.
- **New master from this…** Rendering/MasterSuccessor.swift (when the row shows, what starts ticked, the
  old-master words, the title rule, the `session.create { master, successor, firstMessage }` params; the desktop's
  NewMasterDialog cases in MasterSuccessorTests), `EnvironmentClient.successorPlan` and `.createSuccessor`
  (Actions.swift), the sheet Thread/Master/NewMasterSheet.swift, the row in Frame/ThreadToolbar.swift under the
  pin. The new thread opens as a notification tap does (`router.pending`), never pushed over the old master. The
  desktop's dialog has no first-message field (its first line goes into a draft); the phone's sheet takes it.
- **Work: screen use and the batch Undo.** Work/Shell/ScreenUse.swift says what one open sends and to which host
  (docs/agents/work.md "Screen use"); WorkListView.swift and RootView.swift send it. Work/Outbox/ResultRules.swift
  reads a Result's word ("Undone", "Partly undone" where the summary holds ". Not undone: ", "Not undone" where `ref.went` is false) and `WorkHost.undo`
  sends `shown`; a `BATCH_GREW` refusal stands in red under its row in ResultsSheet.swift, Desk/PanelResults.swift
  and AwayReview.swift until he presses that row again. Away's listed Results follow the host (Sol R12-S3): when a
  host's `resultsRev` changes or its link returns, AwayReview reads its listed rows again by id
  (`WorkHost.results(ids:)`, `OutboxModel.refreshed`), so an Undo run on the desktop takes the phone's button with
  it; the batch-count guard still sends what is drawn now.
- **The proof.** `TC_PROOF_SET=send` (scripts/ios-sim-proof.sh `send_set`, paired with the admin key): the
  reply's menu (`TC_TEST_OPEN=message-menu`, `TestHooks.presentMessageMenu`, which opens the tallest message's
  context menu through UIKit's own presenter, DEBUG only), the picker (`send-picker`), step 2 with a line
  (`send-line`), the forwarded bubble (thread "Rerun the late hours") and a master's box with two picks
  (`also-line`), the New master sheet (`new-master` on "Ship the stats pipeline"), and "Venue for the spring
  LAN"'s Results with the batch row (`TC_SHEET=results`; the send set runs the work set's server and base seeds,
  scripts/ios-sim-proof-local.ts `sendSet`), light and dark, on the phone and with `TC_PAD=13l` on the iPad. The
  seeds are the test server's `ios-send-*` block in its own project, `rollups`, `ios-master`'s rules and steps,
  and the work seed's batch Result `m46-r3`.

## The Work perf proof

`TC_PROOF_SET=work-perf bun scripts/ios-sim-proof-local.ts` is the Work
performance proof (docs/IOS-DESIGN.md "The Work perf proof"): the perf set's
Measure build, headless, its own runs (`TC_WORK_PERF_RUNS`, default
`launch-today rest-today list-idle list-busy editor`), each launch run by the app itself (`TC_TEST_WORK_PERF`,
`TC_TEST_WORK_PERF_SPLIT`, `Sources/Perf/LaunchFrames.swift`) and added as a
split to `Documents/work-perf/<run>.json`. scripts/lib/ios_work_perf_check.py
judges it against scripts/lib/ios_work_perf_gates.json
(scripts/ios-work-perf-check.test.ts feeds it canned reports). The client
package holds the pure parts under `Support/`: `Signposts` (subsystem
`dev.landon.tempcode`, categories `launch`, `list`, `file`, `press`, `thread`, `nav`; names in `Signposts.Name`),
`LaunchMarks` and `LaunchClock` (this launch's marks from the kernel's process
start), `SocketRequests` (the socket's requests, counted in DEBUG and Measure
builds only), `LaunchRowLedger`, `WorkPerfReport` and `WorkPerfWait` (what a
measured launch waits for: every host that can list, a relayed one only while
its carrier says it answers, and Today's fresh page on a launch onto Today; its
note names what never came). In a work-perf run the layout probe stands down,
as in a perf run. It is a hand run (docs/release-gate.md).

The list runs and Settings → Diagnostics' Run List Check share
`WorkListCheck` (Sources/Perf/WorkListCheck.swift): the client package holds
its fixture rows (`WorkListRow.fixture`), the row ledger
(`ListCheckLedger`), the report (`WorkListReport`, the `list` field of a
`WorkPerfReport`) and the checker's words (`WorkListCheckRules`); the app's
own scrolls are `PerfCounters.offsetWrites`, counted where `PlaceTop`
brings a list back to its kept row. Every run also carries the app's
footprint (`WorkPerfMemory`); the editor run's document is seeded by
scripts/lib/ios-work-perf-seeds.ts and its WebKit processes sampled by the
script (`work_perf_webkit`). The guards beside it: scripts/ios-body-reads.test.ts
(a Work view's body and view helpers reach a model only through `PURE_READS`,
each checked in its source, bookkeeping `@ObservationIgnored`),
scripts/ios-tick-ledger.test.ts (every unbounded loop in a Work view is a
clock IOS-DESIGN "Clocks" names, registered in `TickLedger`, which records in
every build), scripts/ios-work-access.test.ts (Reduce Motion, Reduce
Transparency, Increase Contrast and the keys), and the literal guard, which
counts Work's views too.

No socket starts before the first frame, in every build: `AppModel` holds
`LaunchClock.sockets` (a `FirstFrameGate`) at launch, `EnvironmentClient.start`
paints from the cache and then starts its socket only once the gate opens, and
the gate opens at the first frame's mark (or after `FirstFrameGate.cap`, three
seconds, when no frame comes, as in a background launch). The caller is not
held: `registry.sync()` and `ready` come as before.

## Work screens off the main thread (the iOS speed batch, 2026-12-10)

The audit's Work findings (data-cache-work.md C, D, E): what a Work screen
does now so a push, a scroll or an open costs the main thread little.

- **One formatter per form.** `WorkFormatters` (client Work/) keeps a
  `DateFormatter` per template, pattern, locale and zone behind a lock, and
  `iso` reads ISO times; Today, the Outbox, the digest, the review, Prep and
  Receipts use it in place of a formatter per row or per comparison.
- **A write only when the value moved.** Observation notifies on every
  `dict[k] = v`, equal or not, so WorkHost, WorkCanvas (`set`), FilesHost
  (`land`) and the desks guard each write; bookkeeping is
  `@ObservationIgnored`. An item seated in no thread asks no canvas list
  (`WorkCanvas.lists`).
- **Today** coalesces a burst of pushes into one rebuild (`together`,
  `rebuildSoon`); `TodayLife.recode` keeps the last 64 recoded lists.
- **The Outbox** keeps each row's words (`RowWordsMemo`), compiles
  `HtmlWords`' patterns once and derives an item's page off main
  (`ItemDerived`). `WorkCacheStore.purge(later:)` moves the fence at once
  and drops the rows off main.
- **Messages**: a desk's typed text is `@ObservationIgnored`, a message row
  is Equatable, a press waits behind one in flight
  (`PressGates.passUnlessBusy`), and a derived list is kept until its input
  changes (`KeptValue`, `ShownWords`).
- **Files**: each tile and row watches only its own box (`FileBox`,
  `thumbBox`, `openingBox`); `RecentKeys` caps the kept thumbnails and
  openings at 400 and the folders at 24, never one on screen (`showing`). A
  `work.files` push lists again only a folder on screen. Quick Look loads the
  pages within 2 of the one shown. Thumbnails, scans, receipts and picked
  files are read, packed and drawn off main.
- **Media**: a read's base64 is decoded off main (`ChunkedRead.decoded`)
  and written by `MediaWriter`; HLS segments come two at a time, a
  picture's tiles four at a time and are composited off main. Opening an
  item warms the hosted web view at once (`HostedWebPool.warm(now:)`); one
  warm runs at a time, a waiting delayed one cancelled, and `take()` warms no
  spare behind the open editor, so one document is one web process.
- **The reader** opens a PDF off main (`PdfOffMain.open`, claimed on main),
  draws thumbnails in an actor (`PdfThumbnails`) and plans a page's layers
  once (`PdfLayerPlan`); a frame reuses its `ReaderFile`.

Left open: a changed LifeOS list is still recoded on main, the Work cache
still opens on main, a video is still copied whole before it plays, and the
reader still parses on main when it paints from memory.

## The shell's speed (the nav and shell pass, 2026-12)

- **RootView reads no navigation state.** Each watch is a leaf modifier in Shell/RootWatchers.swift:
  `NavigationMemoryWriter` (saves `NavigationMemory.saveDelay` after the last move, at once when the app leaves
  the front), `VisibilityReporter`, `ListedWatcher`, `ShareOpenWatcher`. A push re-runs the leaf that cares,
  never the root or the tabs behind it.
- **The split takes values, not closures.** `RouteDestination` draws every route; `HomeSlots` is built once
  (`HomeSlotsBox`), so the split, Home, a workspace and a project shell compare equal across a root pass.
- **Home and a workspace answer once per input.** `LastAnswer` (TempCodeClient Shell/HomeSections.swift) keeps
  the last rail (`HomeRows.home`) and workspace screen; Swift's array `==` on an unchanged session list is a
  pointer check. The grouping is one pass over the sessions (`WorkspaceIndex`, `HostRoots`).
- **The thread strip follows its own scope.** `ThreadStrip.inputs(of:)` narrows each host to the scope's
  threads, the thread on screen and the one being sent; `KeptScope` skips the recompute while they are
  equal and runs at most every `KeptScope.settle`. Each chip row scrolls on its own width.
- **Back from a page lands on the page under it.** iOS 27.0 writes the collapsed split's `.sidebar` as any page of the
  detail pops, before the stack is written (seen in a log, 2026-12-25), the same word it writes for Back from the root. `ShellNavigator.listShows` closes the detail at
  once only when no page lay over the root (`ShellPose.isRootBack`); else it waits out the pop and asks which pages are on
  screen (`detailPages`, counted by `SidebarButtonItem`, so every page of the detail must wear it).
- **Lists tell the router after the slide.** `ListOnScreen` waits `ShellNavigator.listSettle` before it marks
  a list on screen, without motion, so a swipe back starts with no catch-up publish under his finger.
- **Launch.** `RenderWarmup` loads three system font weights and one template glyph on a background queue
  from `TempCodeApp.init`. Home paints the cached rows before `model.ready` whenever a client exists
  (`registry.prepare`).
- Save to TempCode's targets file is read and written on one utility queue (`ShareBridge.files`), and an
  unchanged open workspace writes nothing.

## A computer's one state (plan two, lane H2, 2026-12-10)

The phone and the iPad say a computer's state as the desktop does (docs/DESIGN.md "A computer's state"):
`HostState` (TempCodeClient/Shell/HostState.swift) folds this phone's link (`EnvironmentStatus`) with the box's
presence of a relayed host, and `words(now:time:)` gives the word, the sentence, a detail with its time and the
dot's tone. `EnvironmentClient.hostState` is a client's. `ConnectionWord` and `ConnectionSentence` are thin readers
of it; `ConnectionFact` is gone (`HostState.fact`, `ConnectionRetry.offered`). Every dot is `HostDot(state:)`
(Hosts/HostDot.swift); `HomeHostDot` and `ConnectionDot` are gone. A row's name reads muted by `isQuiet`. Search
skips a host that cannot take work and its foot says the state's word (`SearchHostFoot.State.away`); Work's lines
name hosts away in one sentence (`ComputersState.awayWords`); the board's wait on a link says the host's sentence
(`MasterBoard.causeWords` `hostSaid`). `RelayRefusal` says a gone link as "The Mac is offline", whatever time the
box's wire carries. Tests: HostStateTests.swift, and the presentation, relay, search and press tests that read it;
`lib/hostWordsGuard.test.ts` refuses the retired wordings in every Swift source of ios/ (tests left out).

## The phone's and iPad's Computers (plan two, lane J2, 2026-12-10)

The desktop's Computers place in the phone's shape (docs/IOS-DESIGN.md "The fleet on the phone"): no table, the same
four things. The list says each computer's sentence and "Update ready"; its bar's secondary actions are Update All…
and Sync All where the box's key may manage it; a computer's page gains Updates, Sync and Load after its Activity, a
relayed computer's page too. The iPad's desk shows the same list and pages in its columns; nothing of it is the
iPad's alone.

- Reads: the box answers for the fleet (`fleetSource` in Shell/Hosts/FleetSections.swift, the paired host that is
  not a Mac). `HostExtras.run(.fleet)` asks `hosts.facts`, `sync.status` and `fleet.wants` together every 15 s while
  the list is on screen, and the socket then hears `hosts` and `hosts-order` (`HostExtras.applyPush`; before J2 the
  client dropped them). A page reads its computer's agent apps with `doctor.get {updates: true}` once a minute
  (`run(.apps)`), over the relay for a computer reached through the box.
- Acts: `syncNow(host:)` (`sync.now`, none for Sync all), `runUpdate` (`fleet.update.run`) and `cancelUpdate`
  (`fleet.update.cancel`), all admin (`HostExtrasAccess.sync`, `.update`), refused before the wire otherwise.
- Words (TempCodeClient/Client/FleetWords.swift, each a port of the desktop's): `ComputerSentence` (Overview's
  `overviewFacts` less "This Mac", which no phone is), `UpdateWords` (lib/updatesView.ts), `UpdatePlan.make`
  (shared/fleetWant.ts `planUpdate` with the phone as the caller), `SyncRecordWords` (lib/syncView.ts).
- The contract: `hosts.facts` (`HostEntry`, now also the `hosts` push's), `sync.status` and `sync.now`
  (`SyncAnswer`, `SyncComputer`, `SyncRecord`), `fleet.wants`, `fleet.update.run` and `fleet.update.cancel`
  (`FleetWantsAnswer`, `FleetWantView`, `FleetHold`: the want without who asked), `doctor.get` (`DoctorApps`,
  `DoctorApp`: the agent apps alone), zod in wireSchemas.ts.
- Gone: the per-peer harness and memory Sync section (Shell/Hosts/SyncLines.swift, `SyncWords`, the `.sync` poll),
  since the box's records say the same per computer; a relayed row's "through <carrier>" (its page's Through row says
  it).
- Tests: FleetWordsTests.swift (the sentence, the update lines, the plan, the sync lines), HostExtrasTests.swift (the
  fleet poll and pushes, Sync all and Sync now, Update, the apps poll, a read key refused), HostExtrasTextTests.swift.
- Not yet proven in the simulator: the sections draw against the test server, whose lone host has no fleet; the
  night's proof set is to come.
