# Capture: S0 (measure) and S1 (the aim engine), hand-off

Branch `r7-capture-aim`, not landed. Built and proved on the owner's Mac mini (macOS 27.0, Apple M5 Pro, one display of 1920×1080 pt at 1x), 2026-12-19. The contract is docs/computer-protocol.md §32; the plan is `.temp-code/plans/r7-capture.md` on the box.

## S0: the numbers

From the key event's own time stamp to each point, on the engine's own code (`aim-measure`, never shipped). Three runs; the last, on the final engine, is shown. ms.

| What | Budget p95 | p50 | p95 | max | n |
|---|---|---|---|---|---|
| window outlined (chain) | 50 | 10.1 | 11.5 | 14.4 | 15 |
| element outlined (chain) | 120 | 19.9 | 21.9 | 25.2 | 15 |
| screen held still (chain) | 150 | 46.2 | 54.1 | 55.5 | 15 |
| window list read | 1–3 | 0.2 | 0.4 | 1.4 | 50 |
| panels shown with an outline | – | 0.7 | 1.0 | 1.3 | 20 |
| display shot, kept list | – | 15.3 | 25.8 | 25.8 | 10 |
| display shot, fresh list | – | 24.4 | 26.5 | 26.5 | 10 |

Earlier runs agree: window p95 8.6 to 10.1, element 16.9 to 21.3, freeze 38.8 to 60. Every budget holds with room.

The element hit test alone, in each app's own window, nine points, each with the panels shown and hidden (18 tests per app):

| App | p50 | p95 | max | walk by frames needed | same answer under the panel |
|---|---|---|---|---|---|
| Finder | 2.0 | 2.3 | 6.0 | 0/18 | 9/9 |
| Safari | 0.8 | 1.0 | 1.3 | 0/18 | 9/9 |
| ChatGPT (Electron, `com.openai.codex`) | 0.8 | 1.0 | 2.1 | 0/18 | 9/9 |
| a dev Electron app (first run only) | 0.4 | 0.8 | 0.8 | 0/18 | 8/9 |
| App Store | 0.9 | 1.2 | 4.5 | 0/18 | 9/9 |
| Terminal | 0.9 | 1.1 | 3.7 | 0/18 | 9/9 |
| Problem Reporter (native) | 0.9 | 1.4 | 7.4 | 0/18 | 9/9 |

- The panel does not change an app's hit test: 62 of 63 points gave the same element with it shown and hidden. The one miss was the dev Electron app, whose page was changing between the two tests.
- The walk by frames was never needed (0 of 126); the app's own hit test always landed in the target window.
- The chain's element time is mostly the window lookup and the outline, not the hit test.
- A bigger display: the main display is 3200×1800 pt. A shot of this display at output sizes 1920×1080, 3840×2160 and 6400×3600 took p95 16.4, 17.5 and 20.9 ms, so output size adds little. The capture of a real 2x display is not measured; the freeze has about 95 ms of room on this Mac.
- The tap: a listen-only tap placed after the aim tap saw none of the posted clicks, Shift, ⌘ or Esc (0 leaked); a scratch window under the click got no click; the click made a mark; Esc cancelled. The first run leaked one event, Esc's key up after the cancel; the tap now takes the up of every key whose down it took.
- Refused apps: both 1Password windows on screen were left out of the shot's filter (`everyOneWithAWindowExcluded: true`). A third 1Password process has no window and so is not in ScreenCaptureKit's list, which first forced a fresh list at every aim; the check now asks only for refused apps with a window on screen.
- Web facts: the dev Electron app gave its page URL at 9 of 9 points. Safari gave none: its window sat behind three others after 30 hours idle, so its page may not have been loaded. ChatGPT gave DOM classes within six ancestors at 9 of 9 points and no DOM id. No Chrome on this Mac.

## S1: what the engine does

`tc-computer aim [--out <dir>] [--no-watch] [--on-double aim|shot]`, one long-lived process:

- The double ⌘ watch, moved in from the helper with its rule unchanged (`DoubleCommand`), through the same global monitors (Accessibility alone).
- One hidden, click-through panel per display, made at start, rebuilt when displays change.
- A session event tap, on only while aiming. It takes clicks, drags, scrolls, Esc, Return, Enter, Shift and ⌘ outside the note sheet, and passes the sheet's clicks and every key while the sheet is open (`TapRule`).
- Hover: the window from the window list taken at the key press; the element by `PointHit` on a serial queue, newest point wins, 150 ms cap per message; Docket's own windows through `ask`/`answer`.
- Marks: click a thing, drag past 4 pt for an area, click a number to remove; blue while aiming, ink with a white ring once placed. A window that moved since the freeze turns a thing into an area (`Drift`).
- The freeze: every display shot in parallel, its own app and the refused apps left out; the panel shows the shot.
- `done`: the marked picture (window or displays, long edge 1,600 px, numbered outlines), clean crops of small marks (six at most), each mark with frame, fractions, `what`, `where`, role, name, app, bundle, window, URL, DOM id and classes when known. With no mark, the window alone and its text as today's appshot.
- One secure-field rule, `mayName` (AXText/Facts.swift). One refused list, `Refused`, held to `REFUSED_ACT_BUNDLES` by scripts/aimRefused.test.ts.

## S1: what it does not do yet

- Nothing in Electron reads it: no `src/main/aim`, no note sheet, no `src/shared/aim.ts`, no setting for the key or for `--on-double shot` (slice S2). The appshot helper is untouched and still runs.
- The settable key that needs no grant is Electron's (a global shortcut that sends `begin`); not built.
- No mark reaches a thread; no note text.
- Docket's own window is never hit tested; until S2 answers `ask`, its marks are window outlines.
- `where` gives no element path for Docket's windows and no names for a game or simulator screen.

## How it was proved

- Swift tests: `AimKitTests` (33: window pick, double ⌘, click or drag, the tap's rule, marks and renumbering, picture extent, size, fractions and crops, the `what` and `where` lines, `mayName`, drift, the refused list) and `AimWireTests` (5) in ComputerProtocolTests. The whole package: 1,224 tests pass. AimKit runs on the box through scripts/computer-text-test.sh (added there; not run on the box from this Mac).
- vitest: scripts/tc-computer-guard.test.ts (now over AimKit and Aim: no stdout writes but the shell's writer, no `dlsym`), scripts/aimRefused.test.ts, scripts/claudeMdBudget.test.ts.
- Live, `aim-measure --proof`, twice: a second process shows a window with a password field holding a random secret, a text field and a button. The engine marked the password field (`a password field`, no name), the button (`button "Book a mooring"`), and an area; the button's mark was removed by its number; Return sent. `done` gave a 460×268 window picture with two crops and the right fractions. A Return with no mark took the window whole, with its text. The secret was in no line and no text; the visible field and button were there. A shot with every app but the refused ones left out showed 1Password (mean difference 41 from an empty shot); with the engine's exclusion added it matched the empty shot (difference 0).
- `tc-computer aim` over its own stdin: `ready`, `begin` → `started`, `panel`, `end {send:false}` → `cancelled`, a bad line refused on stderr, end of file exits.

## Not proved

- A real double ⌘: the installed Docket's appshot helper listens for it on this Mac, so S0 started each aim with a marked F19 that the engine's own tap took. The global monitor's hop is not timed.
- That the tap works without Input Monitoring: this Mac has it granted, so its absence could not be tried. The tap is an active one, which needs only Accessibility, like the service's Escape tap.
- A full-screen app and a game: none here, and making one would switch Spaces under another thread's live window.
- The 3200×1800 pt display, a second display, Xcode, IntelliJ, Mail, TextEdit and Chrome: not on this Mac.
- Safari's URL, DOM id and classes (see S0).
- The ask/answer round trip with a real Docket.
- A refused app's prompt that appears between the key press and the shot (about 20 ms): the kept list would not name it. It is read afresh only when a refused window was already on screen.

## Choices made

- S0's harness drives the engine's own parts, so its numbers are also S1's proof.
- S0 never presses ⌘ (the installed helper would fire); a marked F19 starts each aim.
- Removing a mark renumbers the later ones (`unmark {n, moved}`); marks keep a stable id inside.
- `--on-double shot` keeps today's instant shot in the same engine.
- With the sheet open, every key and the sheet's clicks pass to it.
- The tap is on only while aiming; no tap, no aim (`refused {why: "accessibility"}`); other keys reach the engine as a key with no code.
- A second double ⌘ with marks sends them; Shift held outlines the window.
- The wire is hand-written in ComputerProtocol (AimWire.swift); `end {send}` closes an aim.
- The whole-window text reuses the helper's collector with one change: `mayName` skips a field by role and subrole (the helper checked the role alone; NSSecureTextField gave no value to either).
- Pictures go to `--out` (default `$TMPDIR/tc-aim`) as `aim-<pid>-<n>.jpg`; S2 decides where Docket keeps them.

## Files

native/tc-computer: Package.swift; Sources/AimKit/* (rules), Sources/Aim/* (Engine, Overlay, Tap, Shots, Picture, WindowText, AXRead, WindowList, Run), Sources/aim-measure/main.swift; ComputerProtocol/AimWire.swift; AXText/Facts.swift (`mayName`); Input/AXHit.swift (`PointHit`); AXReader/Windows.swift (`AXWindowNumber`); ComputerService/CommandLineTool.swift (`aim`); Tests/AimKitTests, Tests/ComputerProtocolTests/AimWireTests.swift; README.md. Also docs/computer-protocol.md §32, docs/agents/computer-use.md, CLAUDE.md, scripts/computer-text-test.sh, scripts/tc-computer-guard.test.ts, scripts/aimRefused.test.ts.

Run the harness again: `cd native/tc-computer && swift build --product aim-measure && .build/debug/aim-measure` (timings) or `--proof`, on a Mac idle two minutes; it stops when the person touches it.

## Fixes after review

The master's review scored the first push 7/10. All four MUSTs and the three SHOULDs are fixed on the same branch. Where this section and the text above differ, this section is right.

1. **Send no longer leaves the tap on.** `finish` ends the aim first: aiming off, tap off, panels hidden, before any wait. A freeze still under way gets 1 s (`AimEngine.freezeWait`), then `refused {why: "picture"}`. With no mark, the window is taken whole and needs no freeze. Every ScreenCaptureKit call now has a 1 s limit (`within`, `Shots.listLimit`, `shotLimit`). Proof: `sendEndsAimAtOnce: true` straight after `finish()`, then `done`.
2. **The tap has a fail-safe.** On the tap's thread an aim counts only while the main actor has beaten within 2 s (it beats every 0.5 s) and the aim is under 10 minutes old (`TapGuard`). Past either, the tap passes everything, turns off, and the engine writes `cancelled {why: "stalled"}`. Sleep, screens sleeping, another user's session, a lock and a display change cancel an aim (`AimStop`, each with its `why`). Tests: `TapGuardTests` (beat, age, not aiming, each of the five stops, its word, others ignored). Live: with the main actor silent for 2.8 s, a click posted at 2.3 s passed (2 events) and reached the window under it, the aim was cancelled as `stalled`, and the tap no longer counted it.
3. **Refused apps fail closed.** Before the shot every refused app with a window on screen must be among the excluded; otherwise the list is read afresh, and otherwise the aim ends with `refused {why: "refused-app"}`. A failed refresh never falls back to the kept list. After the shot the window list is read again. A refused window from a pid the shot did not exclude means a second shot with a fresh list; if it is still there, its frame is painted black. The rule is `ShotGuard` in AimKit; `ShotGuardTests` cover the missing pid, the late window and the black paint per display. Live: 0 freezes refused in 20, both 1Password windows excluded, and the pixel check still 41 shown against 0 with the engine.
4. **Typed values.** A whole-window take never reads the value of a single-line entry field: `AXTextField`, `AXSearchField`, `AXComboBox`, or anything whose role or subrole is `AXSecureTextField`. That covers forms and a revealed password. It keeps a text area's value (`AXTextArea`, a document's body), as today's appshot does. The rule is `mayReadValue` (AXText/Facts.swift) beside `mayName`, used for both reads in `WindowText`; `ValueRuleTests` cover it. Live: `textHasSingleLineFieldValue: false`, `textHasTextAreaBody: true`, `textHasSecret: false`.

SHOULDs:
- **Releases.** The up of a key, or of Shift or ⌘, is taken only when the tap took its press. A release whose press reached the app before the aim now reaches the app too, so no app thinks Shift or Return is still held. The check that keeps the tap on for a held key and the mark that turns it off later are now one step under the lock (`offUnlessHeld`), so a release on the tap's thread cannot slip between them.
- **`--on-double shot` is today's appshot.** It takes the front window: normal layer, at least 80 × 60, never Docket's own by pid or by the names Docket and TempCode (`WindowPick.front`, tested).
- **Picture permissions.** Pictures and crops are created 0600 (`O_CREAT | O_EXCL | O_NOFOLLOW`) in a folder set to 0700. Live: `file 600, folder 700`. Deleting them (once delivered; drafts after 7 days) is left to S2.

Also: `cancelled` now says why (`escape`, `end`, `stalled`, `sleep`, `session`, `lock`, `displays`). The first proof run after the fixes, started after 17 minutes idle, lost its first aim after two marks with no reason given. Reasons are now written, and the next three runs were clean, so I cannot say what ended it.

Numbers on the fixed engine (chain on ChatGPT, 15 runs): window outlined p95 10.9 ms, element 21.5 ms, freeze 50.7 ms, now with the check after the shot. Swift tests: 1,238 pass (AimKit 47, wire 5). Proof runs: three full passes of `--proof` and one of the timings.

The first push left docs/agents/capture-aim-handoff.md unlinked from CLAUDE.md, which scripts/claudeMdBudget.test.ts refuses; CLAUDE.md now links it from the Computer use entry, still under 40,000 bytes.

**The lost aim (second look).** The engine cancelled on any `didChangeScreenParameters` notice, and a display waking from sleep sends one with nothing changed; the bad run began after 17 minutes idle. Now a notice ends an aim (and rebuilds the panels) only when the set of displays really changed: one came or went, moved, resized or changed scale (`AimStop.displaysChanged`, compared by id, frame and scale before and after). A notice that changes nothing is ignored. `aDisplayNoticeThatChangesNothingIsNotAChange` covers a reordered wake, a display added or removed, moved, resized and rescaled. The repro (`aim-measure --wake`: `pmset displaysleepnow`, then `caffeinate -u` as an aim begins) did not reproduce it here: this Mac's display never slept (`CGDisplayIsAsleep` stayed 0, 0 notices), so the aim survived without the wake being tested. A wake with a sleeping display is not proved.
