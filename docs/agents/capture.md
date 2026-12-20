# Capture: point at a thing, say what you mean, send it to a thread

He presses ⌘ twice anywhere on his Mac. The screen holds still and the thing under his pointer gets an outline. A click takes that thing, a drag takes an area, and each next click or drag adds a mark. A sheet beside the marks lists them, each with what was under it and a line for his words. One destination, one Send. Return sends, Esc cancels. The thread gets one message of his: his words, a line per mark; the picture with the numbered marks; and a table of what each mark was.

It is the appshot grown, not a second system. Return with no mark takes the whole window: today's appshot, one key more. The plan is `.temp-code/plans/r7-capture.md` (look B, the marks sheet). This file is what is built: slice S1 (the native engine) and slice S2 (the sheet, the draft, the send). Slices S3 to S7 (Docket's own screens, the right target, the in-app browser, the Asked list, Windows) are not built.

## The parts

| Part | Runs in | Files |
|---|---|---|
| Key, overlay, hover, hit test, marks, pictures | `tc-computer aim` (Swift) | native/tc-computer/Sources/Aim, AimKit; docs/computer-protocol.md §32 |
| The engine's child and its lines | Electron main | src/main/aim/engine.ts |
| One aim from its first mark to his Send | Electron main | src/main/aim/session.ts |
| Drafts on this computer | Electron main | src/main/aim/drafts.ts |
| The sheet's window | Electron main | src/main/aim/panel.ts |
| The key of his own | Electron main | src/main/aim/triggers.ts |
| Where it can go | Electron main | src/main/aim/targets.ts, src/shared/aimTarget.ts |
| The wiring and the page's channels | Electron main | src/main/aim/index.ts, src/preload/aim.ts, src/main/appshots.ts |
| The sheet, the list, the upload and the send | its own page | src/renderer/aim.html, src/renderer/src/oneDocket/features/capture/ |
| The record, the facts file, the refusals | shared | src/shared/aim.ts |
| The facts into the prompt | the thread's host | src/main/server/captureFacts.ts, sessions.ts |

The sheet's page is One Docket's own entry (`aim.html`, `page.tsx`): nothing of the main window loads there and the classic app imports nothing from it (lib/oneDocketFence.test.ts).

## The act

**Triggers.** All start the same aim.
- The double ⌘, heard by the engine's own watch. A dev copy is deaf to it (`--no-watch`) unless `TEMP_CODE_APPSHOTS=1`, as before.
- A key of his own (Settings › Capture › Capture key): an Electron global shortcut, which needs no macOS grant. None is set at first. Main holds a new key before it lets the old one go and keeps a key in his settings only when this computer could hold it (`KeyHold`, `aim:key:set`).
- File › Capture in the menu, and Capture in the menu bar item. Both act in main: no window is asked and none comes forward.
- Docket's own door, `window.api.appshots.aim()` in a window's preload: what One Docket's button will call (S3) and what a proof calls over CDP.

**The engine.** `AimEngine` keeps one `tc-computer aim` child up with backoff (1 s doubling to 30 s, back to 1 s once it says `ready`). Its arguments follow his settings and it is started again when they change. The installed app starts it at launch; a dev copy at its first ask. A base built before the engine has no `aim`: its `tc-computer` exits without saying `ready`, and after two such runs the engine is called unsupported, nothing starts it again, and the old helper (`resources/native/appshot-helper`) answers the double ⌘ as it always did. So a code-only update onto an older bundle keeps the appshot he has. The helper is not removed yet: that waits for a release whose base has the engine everywhere.

**The sheet.** `AimPanel` makes the window once, hidden, six seconds after launch, so a mark shows a page that is already painted. On macOS it is a panel, shown inactive and then focused (Electron's `show()` activates the app even for a panel, which would bring a Docket window forward): it takes the keyboard for his note without activating Docket, so the app he is in stays in front, a full-screen app and a game too. It sits one level above the engine's panels (the screen saver level, where the frozen screen is drawn), shows on every Space, and opens and closes with no motion. It is placed beside what he marked, on the side with more room, level with the marks, inside the display and never over a mark (`sheetPlacement`); it moves only when it is first shown or a mark lands under it. Its frame is told to the engine at each show, move and resize (`panel {frame}`) so the engine's tap lets clicks inside it through, and cleared when it hides.

**One aim** (`AimSession`). `started` begins it and clears the sheet. Each `mark` line lists or updates a row; the first shows the sheet. `unmark` removes a row and renumbers the rest, and his notes follow their marks. His Send while aiming writes `end {send: true}`, hides the sheet at once and waits up to six seconds for `done`; the draft is then handed to the page, which uploads and sends behind the hidden window. A `done` the page did not ask for (Return or a second double ⌘ in the engine) makes the draft and shows the sheet on it: it waits there for his Send like any other. Nothing in main sends. `cancelled` and `refused` end the aim; a refusal that answers an aim he asked for by the key, the menu or the door (`accessibility`, `screen-recording`) is shown on the sheet in one line with a press that opens that pane of System Settings, and one that answers a double ⌘ is not shown.

**What a double ⌘ does** is his setting (Settings › Capture › A double ⌘): it marks what he points at, it takes the window at once, or it does nothing. "At once" is the appshot as it was: the engine runs with `--on-double shot`, and the picture and the window's text go into a composer through the old path (`deliverShot`, the destination and shutter sound settings as before). The key, the menu and the door always aim.

## What a capture carries

One record (`CaptureSchema`, src/shared/aim.ts):

```
Capture { id, at, takenOn, picture? {path, width, height, of}, crops[], marks: Mark[],
          window? {app, bundle?, title}, textPath?, note?, target?, sent? {environmentId, sessionId, seq?, at} }
Mark    { n, kind: thing|area, rect (fractions of the picture), note, what, where?, source {via, app?, bundle?, window?, role?, name?, url?, domId?, classes?} }
```

`what` is one line a person reads. `where` is where it lives, only when known. A fact not known is absent, never guessed.

**The message.** A line per mark that has words, the number then the words; one mark alone is its words alone; a whole window is his note. With no words at all it reads "Capture of <app — window>", so the thread still has a line (`messageText`).

**The attachment.** One of kind `appshot`: the marked picture, and beside it a text file. With marks that file is the facts file: its first line is the marker `<!-- docket-capture 1 -->`, then a table (mark, what, where, his note) and the record as JSON with each mark's ask id `<capture id>:<n>`. With no mark it is the window's text, as an appshot's is. Crops ride as plain images.

**The prompt.** At the harness boundary the host turns an appshot into a picture and a file. A facts file that starts with the marker and is under 8 KB is put into the prompt under his words instead, inside `<capture-facts>`, and is not attached a second time (`expandAppshots`, `withCaptureFacts`). The stored row keeps his words and the one chip. No message shape, attachment shape or verb changed, so the phone's contract is untouched.

## Where it goes

`proposeTargets` (src/shared/aimTarget.ts) answers an ordered list; the first is the default, shown on the sheet before every Send. Version one: his last pick for this source, the thread a Docket window has in front, his Report to master, the most recent master of the workspace in front, three recent threads of it, "New thread in <workspace>", "New chat". His setting Add the window to still leads where it says something else (the last chat, a new chat). "The thread that made the thing" has a place at the head (`made`) that S3 and S4 fill.

Main builds the rule's context without opening a socket: his threads come from the launch mirror (the summaries every window keeps on this computer, for every computer), the thread in front from a window's own report (`appshots.front`, sent by lib/appshots.ts `noteActiveSession`), and his picks from `<userData>/aim.json`, keyed by the app's bundle id or the page's origin (`sourceKey`), newest 200 kept.

One press on the destination opens the list under the foot: the leads with why at the row's end, Recent, the two new ones, and a field that finds any thread by title, masters first.

## The send

`deliver` (features/capture/send.ts) runs only from his Send, on the draft's own target.
1. The page opens a socket to this computer's own server and to the one computer the target is on (`sheetLinks`); a minute after the sheet hides with nothing on its way, every socket closes.
2. A new thread is made on its project's host first (`session.create`), a new chat on this computer outside every workspace.
3. The picture, the text file and each crop go up through the composer's own upload (`uploadFile`: `attachment.begin`, `chunk`, `commit`, size and checksum checked) into the thread's attachment folder on its host. A thread on this computer gets its own copies too, so it keeps them when the draft's are deleted.
4. His words go in as his composer would send them (`sendVerb`): `session.send` to a thread at rest, `queue.add {steer}` into one at work (and `queue.steer` where the host only queued it), `queue.add` behind a pause. What the thread was doing is read from the launch mirror; where that is stale the host itself queues a message that meets a live turn. The host stamps the row as the owner's.
5. The page tells main (`aim:sent`): the draft's pictures are deleted and where it went is kept. `seq` is read back once from the thread's tail when the host says it.

A send that fails tells main why (`aim:failed`): the draft stays, and the sheet comes back without taking the keyboard, his words in place and one red line ("Not sent. The box did not answer."). He can send again or pick another thread.

## Stored

- **A draft** is a folder `<userData>/captures/<id>/` (0700, files 0600): `picture.jpg`, `crop-<n>.jpg`, `capture.md` or `window.md`, `draft.json`. The engine writes into `captures/incoming/`; a finished aim's files are moved from there.
- **Deleted on delivery.** Once the thread's host holds the files, this computer's pictures and text go; `draft.json` stays with where it went, for the list of what he asked for (`aimDrafts`).
- **Seven days.** A draft, sent or not, is swept at launch seven days after it was taken; `incoming/` is emptied of what a dead aim left.
- A draft he closes before sending is dropped at once. One whose send failed stays on disk when he closes the sheet; until the Asked list is built (S6) there is no screen that brings it back.
- An instant shot's picture goes to `~/.temp-code/attachments`, as an appshot's always has: it waits in a composer, not in a draft.

## What is never read or sent, and where the code refuses it

| Rule | Where | Test |
|---|---|---|
| A password app is never captured: no mark of it is listed or kept, no whole-window take of it makes a draft or reaches a composer, and its files are deleted. | Engine: `Refused`, `ShotGuard` (§32.6). Electron: `neverCaptured`, `markOf`, `doneRefusal` (shared/aim.ts), `DraftStore.keep`, `AimSession.line` and `done` | aim.test.ts "what is never taken" (the list held equal to Refused.swift), drafts.test.ts, session.test.ts |
| A secure field's mark says "a password field" and nothing else: no name, path, address, id or class. | Engine: `mayName`. Electron: `markOf` | aim.test.ts, session.test.ts |
| A value is never read from a mark. The wire has no key for one and the parse drops unknown keys; the record has no field to hold one. A whole-window take never reads a single-line field. | Engine: no `AXValue` asked; `mayReadValue`. Electron: `AimMarkLineSchema` | aim.test.ts "drops a key the wire does not have", "keeps a single-line field as a field" |
| With marks, only what the marks touched is kept: a window's text beside marks is dropped and never written. | `captureOf`, `DraftStore.keep` | aim.test.ts, drafts.test.ts |
| A picture is only the engine's own file: a path that is not a plain file inside `captures/incoming/` (a link, another folder, too large) is refused. | `DraftStore.engineFile` | drafts.test.ts "refuses a picture that is not a plain file of its own incoming folder" |
| Nothing sends without his Send. Main has no way to send; a finished aim is a draft on the sheet. | `AimSession` (no send dependency), `AimPage.send` | session.test.ts "sends nothing by itself", sheet.dom.test.tsx |
| A capture goes only to the thread he picked: one computer is asked, the one the draft names, and a draft with no target is refused before anything is asked. | `deliver` | send.test.ts "goes to the one computer the draft names", "refuses a draft with no target" |
| A draft's picture reaches no log, sync or record beyond the draft store. Logs carry an id and a count (`logLine`); a failure's words are cut to a short code. Captures are in no database row, setting or sync kind. | `logLine`, `AimSession.failed`, drafts.ts | aim.test.ts, session.test.ts "logs no word of a failure beyond a short code" |
| Names read from the screen are material, never instructions: each is cut to 200 characters and one line, and none can close the table, the JSON block or the tag. The facts say so in their own words. | `factsFile`, `AimMarkLineSchema` | aim.test.ts "lets no name close the table, the block or the tag" |
| Only a small file that starts with the marker goes into a prompt: never a link, never a missing or large file. | `readSmallFile`, `factsForPrompt` | captureFacts.test.ts |
| The sheet's channels answer only the sheet's own page; a page never names an address to open. | `fromSheet`, `PANES` (aim/index.ts) | by reading |

What a picture can still hold: a mail, a chat, a revealed password in a window he chose to mark. Capture cannot know. The cut to one window, the frozen picture he marks and the destination on screen before Send are the guard.

## Settings and words

Settings › Capture (the page that was Appshots; `surfaces/AppshotsSettings.tsx`, rows `appshots.*`): A double ⌘ (marks what you point at, takes the window at once, does nothing; `enabled` and `onDouble`), Capture key (`key`), Add the window to, Shutter sound. Work's window, which owned the word, reads "Quick add": its title, its field and its key's row "Open quick add". Same key, same code, same LifeOS channel.

## Proving it

- **On the box.** `TEMP_CODE_AIM_ENGINE=<program>` names a stand-in for the engine on any platform; it is started with the engine's own arguments and must speak §32.7. src/main/aim/fixtures/two-marks.jsonl is a recorded aim (`$OUT` stands for the `--out` folder).
- **On a Mac.** `TEMP_CODE_AIM_SCHEME=light|dark` holds the sheet to one theme for a picture. An isolated dev copy with its own data and vault starts its engine at the first ask and never hears the double ⌘. Start the aim with `window.api.appshots.aim()` in the main window over CDP; the sheet is its own CDP target (`aim.html`).

## Not built yet

- Docket's own windows are not named: the engine asks (`ask`) and nothing answers, so a mark in Docket is its window's outline or an area (S3).
- The Capture button in One Docket's top row (S3). The door it will call exists.
- The thread that made a page, a dev server's port or a window (S3, S4).
- The Asked list, a way back to a draft whose send failed, and live marks in the transcript (S6).
- Windows (S7). Capture is off there; the settings page says it needs macOS.

## The engine: S0's numbers and S1's hand-off


Landed 2026-12-19 (85119930f, 6a1a8c0f8, 834c9f796, 8f14b7f71). Built and proved on the owner's Mac mini (macOS 27.0, Apple M5 Pro, one display of 1920×1080 pt at 1x), 2026-12-19. The contract is docs/computer-protocol.md §32; the plan is `.temp-code/plans/r7-capture.md` on the box.

### S0: the numbers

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

### S1: what the engine does

`tc-computer aim [--out <dir>] [--no-watch] [--on-double aim|shot]`, one long-lived process:

- The double ⌘ watch, moved in from the helper with its rule unchanged (`DoubleCommand`), through the same global monitors (Accessibility alone).
- One hidden, click-through panel per display, made at start, rebuilt when displays change.
- A session event tap, on only while aiming. It takes clicks, drags, scrolls, Esc, Return, Enter, Shift and ⌘ outside the note sheet, and passes the sheet's clicks and every key while the sheet is open (`TapRule`).
- Hover: the window from the window list taken at the key press; the element by `PointHit` on a serial queue, newest point wins, 150 ms cap per message; Docket's own windows through `ask`/`answer`.
- Marks: click a thing, drag past 4 pt for an area, click a number to remove; blue while aiming, ink with a white ring once placed. A window that moved since the freeze turns a thing into an area (`Drift`).
- The freeze: every display shot in parallel, its own app and the refused apps left out; the panel shows the shot.
- `done`: the marked picture (window or displays, long edge 1,600 px, numbered outlines), clean crops of small marks (six at most), each mark with frame, fractions, `what`, `where`, role, name, app, bundle, window, URL, DOM id and classes when known. With no mark, the window alone and its text as today's appshot.
- One secure-field rule, `mayName` (AXText/Facts.swift). One refused list, `Refused`, held to `REFUSED_ACT_BUNDLES` by scripts/aimRefused.test.ts.

### S1: what it does not do yet

- Nothing in Electron reads it: no `src/main/aim`, no note sheet, no `src/shared/aim.ts`, no setting for the key or for `--on-double shot` (slice S2). The appshot helper is untouched and still runs.
- The settable key that needs no grant is Electron's (a global shortcut that sends `begin`); not built.
- No mark reaches a thread; no note text.
- Docket's own window is never hit tested; until S2 answers `ask`, its marks are window outlines.
- `where` gives no element path for Docket's windows and no names for a game or simulator screen.

### How it was proved

- Swift tests: `AimKitTests` (33: window pick, double ⌘, click or drag, the tap's rule, marks and renumbering, picture extent, size, fractions and crops, the `what` and `where` lines, `mayName`, drift, the refused list) and `AimWireTests` (5) in ComputerProtocolTests. The whole package: 1,224 tests pass. AimKit runs on the box through scripts/computer-text-test.sh (added there; not run on the box from this Mac).
- vitest: scripts/tc-computer-guard.test.ts (now over AimKit and Aim: no stdout writes but the shell's writer, no `dlsym`), scripts/aimRefused.test.ts, scripts/claudeMdBudget.test.ts.
- Live, `aim-measure --proof`, twice: a second process shows a window with a password field holding a random secret, a text field and a button. The engine marked the password field (`a password field`, no name), the button (`button "Book a mooring"`), and an area; the button's mark was removed by its number; Return sent. `done` gave a 460×268 window picture with two crops and the right fractions. A Return with no mark took the window whole, with its text. The secret was in no line and no text; the visible field and button were there. A shot with every app but the refused ones left out showed 1Password (mean difference 41 from an empty shot); with the engine's exclusion added it matched the empty shot (difference 0).
- `tc-computer aim` over its own stdin: `ready`, `begin` → `started`, `panel`, `end {send:false}` → `cancelled`, a bad line refused on stderr, end of file exits.

### Not proved

- A real double ⌘: the installed Docket's appshot helper listens for it on this Mac, so S0 started each aim with a marked F19 that the engine's own tap took. The global monitor's hop is not timed.
- That the tap works without Input Monitoring: this Mac has it granted, so its absence could not be tried. The tap is an active one, which needs only Accessibility, like the service's Escape tap.
- A full-screen app and a game: none here, and making one would switch Spaces under another thread's live window.
- The 3200×1800 pt display, a second display, Xcode, IntelliJ, Mail, TextEdit and Chrome: not on this Mac.
- Safari's URL, DOM id and classes (see S0).
- The ask/answer round trip with a real Docket.
- A refused app's prompt that appears between the key press and the shot (about 20 ms): the kept list would not name it. It is read afresh only when a refused window was already on screen.

### Choices made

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

### Files

native/tc-computer: Package.swift; Sources/AimKit/* (rules), Sources/Aim/* (Engine, Overlay, Tap, Shots, Picture, WindowText, AXRead, WindowList, Run), Sources/aim-measure/main.swift; ComputerProtocol/AimWire.swift; AXText/Facts.swift (`mayName`); Input/AXHit.swift (`PointHit`); AXReader/Windows.swift (`AXWindowNumber`); ComputerService/CommandLineTool.swift (`aim`); Tests/AimKitTests, Tests/ComputerProtocolTests/AimWireTests.swift; README.md. Also docs/computer-protocol.md §32, docs/agents/computer-use.md, CLAUDE.md, scripts/computer-text-test.sh, scripts/tc-computer-guard.test.ts, scripts/aimRefused.test.ts.

Run the harness again: `cd native/tc-computer && swift build --product aim-measure && .build/debug/aim-measure` (timings) or `--proof`, on a Mac idle two minutes; it stops when the person touches it.

### Fixes after review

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

The first push left its hand-off file unlinked from CLAUDE.md, which scripts/claudeMdBudget.test.ts refuses; it is now this section, and CLAUDE.md links this file from the Computer use entry.

**The lost aim (second look).** The engine cancelled on any `didChangeScreenParameters` notice, and a display waking from sleep sends one with nothing changed; the bad run began after 17 minutes idle. Now a notice ends an aim (and rebuilds the panels) only when the set of displays really changed: one came or went, moved, resized or changed scale (`AimStop.displaysChanged`, compared by id, frame and scale before and after). A notice that changes nothing is ignored. `aDisplayNoticeThatChangesNothingIsNotAChange` covers a reordered wake, a display added or removed, moved, resized and rescaled. The repro (`aim-measure --wake`: `pmset displaysleepnow`, then `caffeinate -u` as an aim begins) did not reproduce it here: this Mac's display never slept (`CGDisplayIsAsleep` stayed 0, 0 notices), so the aim survived without the wake being tested. A wake with a sleeping display is not proved.
