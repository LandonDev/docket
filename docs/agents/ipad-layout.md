# The iPad's layout: the desk

From a window 1,000 pt wide the iOS app on an iPad is the desk: the list,
the thread and a panel, the tabs in the sidebar's foot, pages at a reading
width, the desktop's keys and a hover fill. docs/IOS-DESIGN.md "iPad" is the
design account (the frames, the columns, the panel, beside, Work, the sizes,
the keys, the proof, what to walk by hand); this file is where things are and
what must not break. The plan is `.temp-code/plan-aSbQ0mARGdXm.md`; the
spike that settled five of its questions on iPadOS 27 is
`.temp-code/findings/ipad-ui/plan/spike.md`.

## Where things are

**The rules**, pure and tested in the client package
(ios/TempCodeClient/Sources/TempCodeClient/, tests beside them in
Tests/TempCodeClientTests/):

- `Shell/DeskFrame.swift`: `ShellFrame` (stack, split, desk), the `Desk`
  lengths (1,000, 320, 320, 480, 800, 420, 900), `DeskSides`, `TabChrome`,
  `PageMeasure`. scripts/lib/pad_check.py mirrors this file line for line and
  scripts/ios-pad-check.test.ts holds the two equal.
- `Shell/DeskShell.swift`: `DeskSidebar` (what the split is told, which write
  is kept, when a width settles), `PageMeasureInsets`, `FootTabs`,
  `DeskColumns`, `DeskSides.reveal`, `DeskWidth`, `PanelButtonWords`, and
  `ProbeRules` (the probe's room between the sides and chrome clearance).
- `Shell/DeskColumnGround.swift`: a pushed page's ground by the stack that
  drew it.
- `Shell/DeskKeys.swift`: the key table (`DeskKeys.rows`, one row a line:
  scripts/ios-keys-parity.test.ts reads it from the source), `Flags`,
  `precedence`, `enabled`, `commandEnabled`, `returnAct`, `menus`, `back`,
  `stripTarget`, `DeskKeyFacts`, `ListMove`.
- `Rendering/PanelSections.swift` (which sections, the default, `drawn`, the
  dot, `PanelToggle`, `PanelMemory`), `Rendering/PanelRules.swift`
  (`PanelBar`, `PanelCue`, `PanelOffers`, `PanelVisits`, `PanelFleet`,
  `PanelSlide`, `PagerSettle`, `PanelRoot`, `PanelChangesRead`,
  `TranscriptMeasure`, `PathBreaks`), `Rendering/ThreadChanges.swift` and its fold adapter
  `ThreadChanges+Fold.swift`.
- `Rendering/BesideRules.swift`: where an edit row's diff goes, the pane's
  columns and place, the wait, the board's one line; the pushed diff's panel
  (`pushedDiffOffersPanel`, `pushedFiles`, `chosenFile`); the launch hook's
  target, item and clock (`isLaunchTarget`, `pickItem`, `HookClock`).
- `Work/Reader/ReaderCompanionRule.swift`: the companion's place, More's
  verbs, the page's cap, a paper's cap in a thread's Item pane (`paneCap`),
  `reader.ready` (`paintReady`), `Claim`. `Work/Items/PictureZoom.swift`,
  `Support/KeptModels.swift` (`KeptModels`, `ReadRevision`).
- `Support/ThisDevice.swift`: the device's words.
- Rules that took one more argument, defaulting to the old answer:
  `ShellPaths.wide(…, frame:, beside:)` (Shell/ShellSelection.swift),
  `ThreadPose.twoPaneLine`, `besideColumns`, `besideFits`,
  `ThreadFrame.segments(…, frame:)`, `ReaderHalves.companion`,
  `SidebarButtonPlace.shows(…, frame:)` and `.pageColumn` (a page pushed in
  the desk keeps the button before Back), `SidebarColumn.of(…, desk:)`.

**The views**, every new one in ios/TempCode/Sources/Desk/:

| File | What it holds |
| --- | --- |
| DeskDevice.swift | `DeskDevice.pad` (the one read of the idiom, once a launch) and the two modifiers that branch on it, `padOnly` and `offPad` |
| DeskEnvironment.swift | `\.shellFrame`, `\.tabChrome`, `\.pageMeasure`, `DeskState` over `DeskSides` |
| DeskToggleGlyph.swift | `DeskToggleGlyph` (the one toggle glyph of the panel's head, the Panel button and a reader's Panel button), `deskRowSelected`, `PanelMetrics` |
| SidebarTabBar.swift | the tab foot, `TabFoot.enabled`, `sidebarFoot` |
| TabBarHidden.swift | the one tab-bar policy: `tabBarChrome(hidden:)` on a screen, `tabRootChrome()` on a tab's content |
| PageMeasureModifier.swift | `.pageMeasure(_:in:)` over `PageMeasureInsets.Holder` |
| ThreadPanel.swift | `ThreadPanel`, its head, `PanelButton`, `PanelBeside` and `PanelRow`, `PanelGlyph` (the head's glyphs, one table), `PanelGround` (`Surface.sidebar`); the column sets `\.columnGround` to `.sidebar` for the kit's rows |
| PanelStore.swift | `PanelStore.shared`, a `PanelSlot` a thread, `PanelWatch` (the leaf that gathers the facts), `PanelHomeReader` |
| PanelAgents.swift, PanelChanges.swift, PanelNotes.swift, PanelResults.swift | the four sections; `.agentDetailDestinations()`; `ResultsModel` |
| DiffBeside.swift | the pane beside the chat, `BesideState`, `BesideLedger`, `BesideWatch`, `\.diffOpener`, `\.boardCardLine`; a pushed diff's own panel on Changes |
| ReaderCompanion.swift | the reader's companion column, `CompanionButton`, `CompanionLayout` |
| DeskCommands.swift | the scene's menus, `DeskKeyBoard`, `DeskKeyFlags.current`, the composer's Return and its ⌘Return key command (`composerSendKey`), the lists' key commands (`DeskListKeys`), `HardwareKeyboard` |
| ListKeys.swift | `.listKeys`: a list's rows for the window's ↑ ↓ Return, its mark (`ListMark`, a `RowMark` a row) |
| ListMarks.swift | the row of the list beside the detail that the detail belongs to |
| RowHover.swift | `deskRow`, `deskCardRow` (a row's states for its one fill), `deskHelp` |

**The hooks** in existing files. Each is a few lines, because the files
belong to the phone and the desk must not change them for it:

- `TempCodeApp.swift`: `ThisDevice.set` at launch and `.commands { DeskCommands() }`.
- `Shell/RootView.swift`: makes `DeskState`, works out the frame and the tab
  chrome, publishes them, puts `tabRootChrome()` on the four tabs, hosts the
  keys (`DeskKeysHost`), tells each navigator which thread is wide
  (`BesideLedger`); DEBUG `FramedRoot` and the pad's proof hooks.
- `Shell/ShellNavigator.swift`: `frame`, `desk`, `beside`; `sidebarVisible`
  through `DeskSidebar.shows`; `pressSidebar(byKey:)`; the width settle; a
  pick sends a guest back; `stepAsideForPane()` (a fresh diff beside the chat
  asks the list to step away for that open alone) and `stepInForKey()` (a key
  that lands in the list brings it in over a wide route, as his press there
  would); neither writes his saved toggle.
- `Shell/ShellSplit.swift`: the write rule, the sidebar column's desk width,
  the sidebar button's place, the foot on every sidebar page, the agent
  route at the detail stack's root, the sidebar notes, each pushed page's
  ground and column marker (`deskColumnGround`, `\.shellPageColumn`), and a
  detail page's own Back after the sidebar button with the swipe back kept
  (`SidebarButtonPlace.drawsBack`, `DeskSwipeBack`: its edge pan waits for the
  stack's own pop to fail, `shouldRequireFailureOf`, and leaves the content
  pop alone). The sidebar's foot is one, pinned over the column's stack
  (`sidebarFootPinned`), so a push slides the rows and never the tabs. A
  root that leaves the detail column stays drawn for `ShellNavigator.listSettle`
  while the column slides, never a blank one (`leaving`).
- `Shell/InboxScreen.swift` (on an iPad one adaptive split at every width,
  `padSplit`, its list in a `NavigationStack` of its own with the foot, its
  empty detail on the page's ground), `Shell/InboxView.swift` (its keys and hover),
  `Shell/InboxItemView.swift` (its measure), `Shell/FleetSwitches.swift` (the toast over the detail column),
  `Shell/SearchView.swift` (⌘K's focus), `Shell/ThreadStrip.swift` (its
  chips for the keys).
- `Design/Glass.swift` (`tcBottomBar` capped by `MeasuredBar`),
  `Design/SheetShape.swift` (`measureBoundary()`, and a sheet holds the keys),
  `Design/Pressable.swift` (`DeskPress`, the row's one fill, on the iPad
  alone),
  `Design/Tokens.swift` (`Surface.hover`), `Design/Lists.swift`
  (`MeasuredHeaderInset`: a section header steps in by the measure's extra).
- `Thread/Master/**`: the master's board has no desk branch. A master has two segments, Board and Chat
  (`ThreadFrame.swift`). In the desk, where two panes fit, the Board is the hero column beside the chat; where they
  do not, Board and Chat are pages of the pager. Either way the board is the phone's own view at the column's
  width: one list of the head, Needs you, Updates (the master's account, with the thread lines and his messages on
  its heading's presses), then Working, Waiting and Landed. There is no Timeline page or switch; Updates is inside
  the board. A wider column only lets more rows keep their lines whole and shows the model's name beside its mark.
  The board's own account is docs/agents/ios-client.md ("The board's updates, times and busy words"). A needs-you row's Reply and a notice's row choose a segment through the thread
  screen, which in two panes shows both. Proven with `TC_PAD=13l TC_PROOF_SET=master`.
- `Thread/ThreadScreen.swift`: `PanelBeside` round the thread, the pane
  beside the chat, the Panel button, `cue`, `openEdit(seq:)`, the pager's
  settle; `Thread/TranscriptView.swift` (the rows' measure),
  `Thread/NotesSheet.swift`, `Thread/SubagentListScreen.swift`,
  `Work/ResultsSheet.swift` and `Thread/DiffScreen.swift` (their content
  lifted out: `NotesContent`, `AgentsList`, `ResultsList`, `DiffContent` over
  `DiffLoad`), `Thread/AgentDetailScreen.swift` (its root's panel),
  `Thread/FleetStyles.swift` (`AgentRowLink`, `FleetGather(narrow:)`),
  `Thread/TranscriptRows.swift` and `Thread/ImplementationBoardView.swift`
  (the one action for an edit row, the board's one line),
  `Thread/Composer.swift` (`composerReturn`), `Desk/DeskCommands.swift` (`composerReturnKeys`, now unused), `Thread/Frame/ThreadToolbar.swift`
  (More's Results as a cue).
- Work's readers (`Work/Reader/FileReaderPage.swift`, `ReaderSpread.swift`,
  `ReaderFrame.swift`, `CommentSheets.swift`, `Work/Items/PdfItemView.swift`,
  `MediaItemView.swift`, `ItemKindViews.swift`), the Item pane
  (`Work/Items/ItemPage.swift`: Ask in the pane's row, the paper's cap,
  `item.ready`; `PdfItemView.swift`, `HostedItemView.swift`), Files
  (`Work/Files/FilesScreen.swift`: each job's read in its own task, again at
  its host's link-up) and every measured screen (`.pageMeasure` on
  Settings, Hosts, Work's pages, a conversation).
- `Shell/LayoutProbe.swift` (`DeskColumnsProbe`: the band and each
  column's bar and first content) and `Thread/TestHooks.swift` (the launch
  hooks below), DEBUG only.
- The project: `TARGETED_DEVICE_FAMILY: "1,2"` on every target,
  `UISupportedInterfaceOrientations~ipad` with all four, the two usage
  descriptions saying "this device" (ios/TempCode/project.yml, held by
  scripts/ios-project.test.ts); `bun run ios:device:ipad`
  (scripts/ios-device.sh, scripts/lib/pick-device.py, held by
  scripts/ios-device-pick.test.ts).

## What must not break

- **Nothing changes outside the desk.** Every rule starts at 1,000 pt, so the
  phone and the Duo (951 pt open) never meet one, and every new argument
  defaults to the old answer. Before a change to the shell, the thread
  screen or a reader lands, its base and its head are shot in the same hour
  and held equal by scripts/lib/proof_compare.py (stable report fields and
  named stills).
- **The desk stands on an iPad alone.** `DeskDevice.pad` gates every
  wrapper, key, pointer fill and pane (`padOnly`, and `offPad` for what master
  does on a phone): a phone and the Duo take master's own paths and make no
  desk state at all (RootView makes no `DeskState` or `DeskKeyBoard` there).
  On an iPad each wrapper stays mounted at every size, so crossing 1,000 pt
  or compact never changes a view's identity (the draft, the focus, the
  reader's row, a hosted web view). Never branch a view on `frame.isDesk`
  where the branch holds state; pass the frame as a value.
- **No body reads more than its slice.** The panel's store is not observed;
  each thread has a `PanelSlot` and a view reads its own. Facts come from
  leaves (`PanelWatch`, `PanelHomeReader`, `BesideWatch`), never from the
  thread screen's body or the transcript's parent. Changes is read on
  `PanelChangesRead`'s key, never per streamed row. The key board is read by
  the menus' views alone. The two perf gates (`panel-keys`,
  `panel-load-only`, scripts/lib/ios_perf_check.py) count
  `PerfCounters.panelBody` and `panelSectionBody`; a new section counts the
  body that owns its reads.
- **One model, and only in the desk.** A section and its sheet share one
  editor or one read in the desk (`PanelNotesKeeper`, `ResultsModel.shared`
  keyed by client object, `CommentDraft`); off the desk each sheet makes its
  own as it always did.
- **His press is the only writer.** In the desk nothing but his sidebar
  press writes the sidebar toggle, and nothing but his Panel press writes
  `desk.panel.shown`. A cue reveals (`DeskSides.reveal`), never toggles.
- **A key never animates**, and a command that yields to a holder is
  disabled, never left to SwiftUI's order (`DeskKeys.commandEnabled`).
- **Words go through `ThisDevice`.** scripts/ios-device-words.test.ts fails on
  a string literal that names the phone outside Support/ThisDevice.swift. A
  test reads the iPad's words under `ThisDevice.$forced`, never by setting
  the kind.
- The probe's new notes are written on an iPad only, and inside `#if DEBUG`
  (scripts/ios-debug-guard.test.ts).

## Launch hooks

The pad set's hooks, read by Thread/TestHooks.swift in DEBUG builds; the
proof forwards each as `SIMCTL_CHILD_<name>` (scripts/ios-sim-proof.sh
`launch_app`), and each acts on an iPad alone:

- `TC_TEST_PANEL=agents|results|changes|notes|shut`: the thread's panel opens
  on that section at launch, or shut. On a reader,
  `TC_TEST_PANEL=comments|notes|frameNotes|meeting` turns the window's toggle
  on for that companion once a launch (Desk/ReaderCompanion.swift).
- `TC_TEST_BESIDE=diff|file`: the thread's first edit opens beside the chat
  through the one action (a push where the window has no room), or its item
  stands beside the chat. Only the screen the launch opened acts, and it
  waits up to 30 s of shown time for the thread's edits or item, trying again
  as its rows fill in (a relaunch opens from the cache with the tail alone),
  then notes `none` (`BesideRules.isLaunchTarget`, `HookClock`).
- `TC_TEST_WINDOW=<w>x<h>`: the root framed at that size inside the window,
  for the arithmetic at 1,000 and 1,120; its shots are named `framed-…` and
  prove no real window.
- `TC_TEST_SIDEBAR=guest` (the proof's `TC_SIDEBAR=guest`): the list called
  as a guest over the standing panel.
- `TC_TEST_COMMANDS=1`: the proof's live presses arrive as one word (`panel`,
  `sidebar`) in `Documents/pad-command`, which the app reads and removes
  (`pad_press` in scripts/ios-sim-proof.sh). The proof sets it under
  `TC_PAD`.
- `TC_TEST_HARDWARE_KEYBOARD=1` or `0`: the app takes a hardware keyboard as
  attached or as absent (`HardwareKeyboard.attached`); a simulator counts the
  Mac's own as its own.
- `TC_TEST_DESK_FLAGS=returnSends,settingsKey` (either or both): the launch
  runs under the key flags a test proves.
- `TC_TEST_KEYLOG=<path>`: each Return the composer's field hears is a line
  in that file, outside the app's container, which the proof removes.
- `TC_TEST_MARKED=<text>`: marked text set on the composer's field through
  `UITextInput.setMarkedText`, to prove Return leaves it alone.

The last four are the `keys` set's (below): ios/TempCode/UITests/KeysTests.swift
sets them on its own launches.

The test server's side: `TC_TEST_PAD_SEEDS=1` (the pad set's own seeds,
scripts/lib/ios-pad-seeds.ts), `POST /pad {"inbox":"healthy|faults"}`
(`TC_PAD_INBOX` in a row), and the hosted editor's pages on a loopback
origin (`padHosted` in ios-pad-seeds.ts), so a document kept as a file draws
beside its comments: it builds them once into the run's folder, or takes
`TC_HOSTED_DIR`; `TC_HOSTED_REBUILD=1` builds them anew.

## The pad axis on the Mac

SwiftUI compiles only on the Mac. One iPad simulator for this work, on the
iOS 27.0 runtime (27.1 has no iPad device type), by udid, runs one after
another: no lease and no queue behind the phone's build (the owner's word,
2026-11-28), and never a pile of simulators. `scripts/ios-pad-check.sh` is
the preflight (the Xcode, the 27.0 runtime, the three device types, the
three simulators, `hinge`, `xcodegen`; `--create` makes the simulators,
`--udid 13|11|mini` prints one). A run:

```bash
xcrun simctl erase <udid>
env DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer TC_PAD=13l TC_SIM_UDID=<udid> \
  TC_PROOF_DIR=/tmp/<folder>/pad TC_PROOF_DERIVED_DATA=/tmp/<folder>/DerivedData \
  TC_PROOF_PRESS_GATE=off TC_PROOF_HEADLESS=1 TC_PROOF_SET=pad bun scripts/ios-sim-proof-local.ts
```

`TC_PAD` works with any set (`shell`, `threads`, `work`, `settings`); under
it every report is held by `pad_check.py <size> shots/<size>`. Each
`xcodebuild` runs `TC_PROOF_JOBS` jobs (6 unless said). `hinge -d
<udid> orient` turns an iPad with no window; a SpringBoard restart puts it
back to portrait, so the proof turns it after each boot. Long runs go
through the shell tool's background mode. Split View, Slide Over and a
windowed scene need the Simulator's window, so a child with computer tools
shoots them under the idle rule (two minutes with no input); nothing
headless makes a real window.

**Reshoots and waits.** `TC_PAD_ROWS="<row> <row> …"` shoots only the named
rows of `PAD_SET` (and `cycle-turn`, `cycle-panel`) and judges only them. The
proof refuses an unknown name, or a selection with nothing to shoot at the
size, before the first launch. A row that waits on a note of the app (a
`TC_TEST_BESIDE` row waits for a terminal `beside`, `diff file pushed none`;
a row's `TC_PAD_WAIT=<note>:<value>`, as files-document's `reader.ready:1`)
makes two attempts. Each one stops the old process, clears the report and
resets the panel preferences. A wait that never comes fails the row and keeps
its last shot. A launch that fails, a screenshot that fails and a report that
cannot be copied each fail the row. Each attempt confirms the old process gone
and its report removed before it launches. The proof makes no wait for a layout
the size cannot hold. Under 1,000 pt (11-inch and mini upright) the shell is a
split with no desk: the set leaves out the `beside-*` rows and both cycles and
drops the panel, reader and pane parts of the other rows' expectations, and
prints one line saying so. A pushed diff row waits for the pushed page's own
notes (`pushed.diff`, `pushed.panel`), and the PDF file rows for `item.ready`.
pad_check.py decides which `beside` value the size wants (`besideFits`).
`TC_PAD_MAIL` (`legacy`, the default, or `hosted`) is its `--mail`: until the
hosted form lands in the pin, the checker holds the two Mail fixture rows to
work-kit's own Mail.

**The keys set.** `TC_PROOF_SET=keys` under `TC_PAD` runs
ios/TempCode/UITests/KeysTests.swift through `xcodebuild test` with no window:
one launch a part (`TC_KEYS_PART=shell,back,panel,lists,return,phone`, all
when unset), each key a line in `keys/keys.log` with a shot beside it. On
Xcode 27.1 `xcodebuild test` can stay up after its suite ends; the set stops
it by its own pid 20 s after the suite's last line. Turn `returnSends` on in
`DeskKeys.Flags` only once its `return` part passes.

## The notes contract

scripts/lib/pad_check.py's header is the contract (`python3 -I
scripts/lib/pad_check.py --explain`): each note's name, values and the view
that writes it. A note added to the probe goes there first, then into the
checker and scripts/ios-pad-check.test.ts. On an iPad a note belongs to the
view that writes it and goes when that view leaves, so no screen's notes ride
into the next report: `PadOwnedNotes` (Shell/LayoutProbe.swift) under
`.padNotes(_:)` for a view's set of notes and `.padRowFoot(_:)` for a row of
chrome under the detail's bar (`strip.bottom`, `segments.bottom`, counted
into `chrome.bottom`). A phone's notes are written as they always were. `measure.kind`, not `measure`:
the probe already writes `measure` as a number, and duo_pose_check.py reads
it so.

## Adding a section to the panel

1. A case of `PanelSection` in the desktop's order (surfaces/RightPanel.tsx
   `SECTIONS`), its title and the desktop's glyph name; the fact it needs in
   `PanelFacts` and one line in `PanelSections`' content; tests in
   PanelSectionsTests. `PanelMemory` drops a saved row it cannot read, so an
   older build is safe.
2. Its glyph in `PanelGlyph` and its case in `ThreadPanel`'s switch.
3. Its view in Sources/Desk/Panel<Name>.swift: the content of the sheet or
   screen that exists, lifted out with its lifecycle, sharing one model with
   it in the desk alone; its body bumps `PerfCounters.panelSectionBody`.
4. `PanelWatch` gathers its fact from a narrow projection, never a thread's
   rows.
5. A `TC_TEST_PANEL` word, a row in scripts/lib/ios-pad-set.sh's `PAD_SET`
   with `section=<name>`, its seed in scripts/lib/ios-pad-seeds.ts, and its
   line in docs/IOS-DESIGN.md "The panel".

## Adding a screen to a measure

Put `.pageMeasure(.page)` (or `.chat`, `.document`, `.mail`) on the screen's
own outermost view, inside its screen-level sheets, never on a wrapper round
a route, and name what it scrolls in: `in: .list` (the default) or
`in: .scrollView`. The detail runs under the sidebar, whose width is its
leading safe inset, and on iPadOS 27.0 a `List` takes the larger of that
inset and its margin while a `ScrollView` adds them, so the kit counts the
inset in for a list alone (`PageMeasureInsets.side`). `tcBottomBar` caps
itself; another dock caps with `PageMeasureInsets.barCap`. Then a row in IOS-DESIGN.md's measure
table and, for a screen the pad set shoots, `measure=page` on its row.

## Not built

Each left out for a reason the plan gives:

- Several Docket windows at once: one router and one navigation memory serve
  the app.
- A split inside Settings: it reads at a measure.
- The panel's Activity, Computer, Files, Build and Debug sections: the phone
  has no such views.
- An agent's detail beside the chat: a second live transcript; it takes the
  thread's column and keeps the panel.
- Forward and Find in a transcript.
- Popovers for form sheets, row actions shown on hover, a sash to drag a
  column's width, the Computers picture in the detail, an Inbox item beside
  its diff, landing on a thread no one picked.
- Any change to what a screen says or does, and any release.

Built but not on: Return to send (`DeskKeys.Flags.returnSends`, off until
the keys set's `return` part proves it; ⌘Return sends meanwhile; ⌘, for
Settings is on by default, `settingsKey`). Not done: the strip in the bar
(its shelf overflows the bar), the list over the thread (docked instead),
and Pencil beyond what the system gives.

## Not proven

- Mail's hosted form is built and not landed. Mail on the iPad still draws
  work-kit's own split view under Docket's bar: a second bar and a second
  sidebar button in the detail. The form (`\.lifeHosted`: one bar, the list
  and the thread side by side) is one commit on work-kit's main ed074c5 with
  a compile fix after it, on the local branch
  `ipad-hosted-mail-final-compiled` (5b5a460, not pushed, in
  /srv/agents/work/work-kit-ipad-hosted); Docket's side is the patch
  `.temp-code/ipad-ui/reports/hosted-mail-docket-final.patch` and the pin's
  five files (`.temp-code/ipad-ui/reports/pin-move.md`). Shot once on the
  13-inch simulator (`TC_PAD_MAIL=hosted`): landscape held; upright the
  pushed thread's bar lost Archive, Ask and the stepper and had no sidebar
  button, its page was black in dark, and in landscape dark the Work
  sidebar showed the system's toggle. Those are what is left before the pin
  can move.
- Keys: Escape with a sheet up, the lists' arrows and Return, ⌘Return, the
  menu bar; the pointer's hover.
- The 11-inch and mini sizes, real Split View and Slide Over.
- Speed under the pad (`perf` with `TC_PAD`).
- The Duo's set after this build.
- The Computers list and a computer's page with plan two's J2 sections (Updates, Sync, Load; Update All… and Sync
  All in the bar's secondary actions): the same views at `.page` measure, not yet shot on the desk.
- A real iPad.
