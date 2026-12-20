# Capture S2: the sheet, the draft and the send — hand-off

Branch `r7-capture-s2`, not landed, on origin/master c6eed1780 (master has moved since: rebase at landing; on CLAUDE.md take master's file and keep the one link to docs/agents/capture.md in the Computer use entry). The plan is r7-capture.md, slice S2, look B (the marks sheet). The long account of what is built is [capture.md](capture.md); this file says what changed, what was proved and what was not.

Typecheck and guards: left to landing. A scoped `tsc` over src/main/aim, the shared aim files, captureFacts, appshots.ts, menu.ts, tray.ts and the preload was clean; the renderer typecheck passed on an earlier commit of this branch.

## What changed

- **Shared.** `src/shared/aim.ts`: the engine's lines (zod, unknown keys dropped), the record (`Capture`, `Mark`), the refusals (`neverCaptured`, `markOf`, `doneRefusal`, `captureOf`), the facts file and its marker, `factsForPrompt`, `sendVerb`, `logLine`, `sheetPlacement`. `src/shared/aimTarget.ts`: `proposeTargets` v1 and `sourceKey`. `src/shared/appshots.ts`: `onDouble` (`aim` | `shot`) and `key`, both defaulted.
- **Main.** `src/main/aim/`: `engine.ts` (the `tc-computer aim` child, backoff, unsupported after two runs with no `ready`, then the old helper), `session.ts` (one aim from `started` to his Send; nothing in it sends), `drafts.ts` (the store under `<userData>/captures/`, 0700/0600, the seven-day sweep, delete on delivery), `panel.ts` (the sheet's window, made hidden after launch, shown inactive then focused), `triggers.ts` (his key), `targets.ts` (the target list from the launch mirror), `index.ts` (wiring and the page's channels). `appshots.ts` hands the double ⌘ to the engine and keeps the old helper for a base without it. `captureWindow.ts` passes the sheet by too.
- **The page.** `src/renderer/aim.html`, `src/preload/aim.ts`, `src/renderer/src/oneDocket/features/capture/` (`SheetView`, `AimPage`, `send`, `links`, `words`, `page`). One Docket's own entry; Classic imports nothing of it.
- **The host.** `src/main/server/captureFacts.ts`: a facts file with the marker and under 8 KB goes into the prompt under his words (`<capture-facts>`), wired at the harness boundary in `sessions.ts`.
- **Doors and settings.** File › Capture (Mac only, runs in main), Capture in the menu bar item, `window.api.appshots.aim()`. Settings › Capture (was Appshots): "A double ⌘" (marks / takes the window at once / does nothing), "Capture key", then the old rows. Work's window reads "Quick add".
- **Proof kit.** `scripts/aim-standin.ts` (a stand-in engine that plays `src/main/aim/fixtures/two-marks.jsonl`), `TEMP_CODE_AIM_ENGINE` and `TEMP_CODE_AIM_SCHEME`, `scripts/e2e-aim.ts` (the two-host proof, below), the journeys harness passes `aim` to its window instance.
- **Docs.** docs/agents/capture.md (the engine's S1 hand-off folded in), DESIGN.md "The marks sheet", settings.md, menu-bar.md, menu-bar-masters.md, work-capture.md, computer-protocol.md, index-names.md.

## What was proved, and how

**Unit and DOM tests** (touched files only): shared `aim.test.ts`, `aimTarget.test.ts`; `src/main/aim/*.test.ts` (engine, drafts, session on recorded engine lines, targets, triggers, panel); `server/captureFacts.test.ts`; `features/capture/{words,send}.test.ts`, `sheet.dom.test.tsx`; `AppshotsSettings.dom`, `Keybindings.dom`, `settings/map`, `menu`, `menuTree`, `mastersMenu`, `work/capture/capture.dom`, `claudeMdBudget`.

**Live on the Mac mini** (Mac17,16, macOS 27.0, nobody at it, under `/tmp/r7-screen.lock`). The branch built once with `electron-vite build`; its own Electron run with its own `TEMP_CODE_USER_DATA` and `TEMP_CODE_ALIAX_DATA_DIR`, every `TEMP_CODE_*` of the shell removed, debug port 9321, the main window shown inactive (`TEMP_CODE_SOAK_WINDOW`). A scratch TextEdit window on a scratch file and a scratch page in a small WebKit window of the proof's own (button "Book a mooring", a text input holding `single-line-value-7391`, a password input holding a random value, an empty area). The aim began only through the copy's own door over CDP; marks were made with posted pointer events; no ⌘ was ever posted.

| What | Seen |
|---|---|
| The door | `appshots.aim()` started `tc-computer aim --out <data>/captures/incoming --no-watch --on-double aim`; no refusal, no macOS prompt (the copy inherited the grants). |
| What each mark reads | TextEdit body `Text area`; the page's button `Button "Book a mooring"`; the password input `A password field`; a drag `Area 230 × 85`. A mark on Docket's own window reads `Window "<title>"` (S3 names its parts). |
| Speed | Mouse-up to the sheet showing the mark with the caret in its note: 16, 20, 10, 12, 8, 23 ms (warm); 37 ms in light. Engine, from its own clock: outline 6–9 ms, element 31–34 ms, frozen screen 45–81 ms. |
| Where it goes | "Capture proof", the thread the window had in front; the list: "Capture proof · Open now", "New chat" (a fresh profile has no workspace). |
| Focus | With the fix below, the front app stayed TextEdit through the sheet showing, real typed letters (they went into the note, not TextEdit), a click inside the sheet (it focused the note and made no mark), a mark on another window, Escape and the next click. |
| Send | Return in the sheet hid it at once. The thread got one row, `by: owner`: `1. …\n2. …\n3. …` (mark 4 had no words), one appshot (the marked picture, 1600 × 900, of the display since the marks spanned two windows) with its facts file, and four crops. |
| Facts file | Starts with `<!-- docket-capture 1 -->`; one table row per mark; the button's row has its page address, DOM id and classes; the password field's row is `a password field` with `source {via, app}` and nothing else; ask ids `<capture>:<n>`. |
| Secrets | The password's value and `single-line-value-7391`: 0 times in the facts file, `captures/`, `incoming/`, the thread's attachments, the app's log, the thread's rows, and `docket.db`, `docket-cold.db`, `stats.db` with their WAL files. |
| The draft after Send | Its folder holds only `draft.json` (0700/0600) with `sent {environmentId, sessionId, seq}`, no picture; `incoming/` empty. |
| The log | `[aim] draft <id> marks=4 outlined=9ms element=34ms frozen=81ms`, `[aim] sent <id> marks=4`, `[aim] cancelled why=end`: an id, counts and times. |
| Whole window | A Return while aiming with no mark: the sheet showed one row `TextEdit — harbor.txt`; sent with a note, the thread got one appshot with the window's text file (no capture marker, the harbor lines in it). |
| Cancel | Escape on a live aim: `cancelled why=end`, no draft, and the next plain click reached TextEdit. Escape on an unsent draft: its folder deleted. |
| Light | The same sheet, held light. |

Pictures (cropped to the scratch windows and the sheet; nothing of his): [scene-dark](capture-s2/scene-dark.png) (the scratch windows and the sheet while aiming; the engine's overlay is never in a screen capture: its panels are set not to be shared, so the numbered marks show in the picture the thread gets), [sheet-dark-aiming](capture-s2/sheet-dark-aiming.png), [sheet-dark](capture-s2/sheet-dark.png) (notes written), [sheet-list-dark](capture-s2/sheet-list-dark.png), [sheet-window-dark](capture-s2/sheet-window-dark.png), [sheet-light](capture-s2/sheet-light.png).

**Found by the live run and fixed on this branch.** (1) Electron 39's `show()` activates the app even for a panel: the sheet brought Docket forward over the app he marks. It is now shown inactive and then focused (`panel.ts`, its test checks `show()` is never called). Quick add's window (src/main/capture.ts) uses `show()` and `focus()` the same way and likely has the same fault; not changed here. (2) `sent.seq` was never filled: `session.events` answers an array of `{seq, event}`; fixed in `send.ts` with its test.

## What was not proved

- **The two-host send.** For the master on the box, in a built tree of this branch (`bunx electron-vite build` first): `bun scripts/e2e-aim.ts --out <private dir>`. Two isolated instances (scripts/journeys/lib/shape.ts `Pair`), the window's running the stand-in engine; it starts the aim through the door, writes notes, sends to a thread on the second host, reads the row, the files in that thread's folder there, the draft and the log back, then stops the second host and sends again to see the failure come back with his words. It has never run. Pictures it writes go to `--out` and hold no names of his.
- **A send that fails** on a real Mac (the reason line, the sheet back without the keyboard): DOM- and session-tested only.
- **The double ⌘** (a dev copy is deaf to it by design), **the settable key** and **File › Capture** pressed by hand: unit-tested; live, the aim was started by the door alone.
- **A full-screen app or a game**, a second display, a password manager's window (none was open on the mini), and **Safari or Chrome** (no Chrome on the mini; the page was a WebKit view of the proof's own).
- **His real data** through the proof kit: nothing here needs it (capture keeps nothing of his until he uses it).
- **One unexplained activation.** Once, with TextEdit in front, a mark on TextEdit then, about a second later, a mark at a point the open sheet covered, Docket became the front app. A click inside the sheet and a mark on another window outside it, each tried alone afterwards, did not do it. If the council sees it: suspect the moment the sheet's frame reaches the engine (`panel {frame}` is sent once the page has loaded and the panel is shown) against a click inside it.

## What is never read or sent, and where the code refuses it

capture.md "What is never read or sent" has the table with each rule's code and test. In short: a password app's marks and windows (`neverCaptured`, `markOf`, `doneRefusal`, `DraftStore.keep`, after the engine's `Refused`); a secure field's name, path, address, id or class (`markOf`, after the engine's `mayName`); any value (no wire key, no record field); a window's text beside marks (`captureOf`); a picture that is not a plain file of `captures/incoming/` (`DraftStore.engineFile`); a send without his Send (main cannot send; `AimPage.send` runs from Return or the press); any computer but the one the draft names (`deliver`); a picture, name, note or path in a log (`logLine`, failures cut to a short code); names that could close the table, the JSON block or the tag (`factsFile`); a large, linked or unmarked file into a prompt (`readSmallFile`, `factsForPrompt`); the page's channels to any other page (`fromSheet`), and an address named by a page (`PANES`).

## Decisions

- The look's code was not on origin when the sheet was built; it was matched to the look thread's `MarksSheet` later (rows 16 px in, the number 12 px from the words, close under the numbers).
- The sheet opens sockets only at Send: this computer's server and the computer the target is on; its targets come from the launch mirror in main.
- A `done` the page did not ask for makes a draft and shows it; it never sends. Escape drops a never-sent draft; a failed send's draft stays seven days (no way back to it until the Asked list, S6).
- A base without the engine keeps the old helper; the helper is not removed in S2.
- One settings choice for the double ⌘ instead of a switch and a select; the page is renamed Capture.
- The engine's S1 hand-off is folded into capture.md; three comments under native/tc-computer still name the old file, since any byte there changes the base stamp and would force a full release.
- The stand-in engine is a `.ts` run by bun (a `.mjs` under scripts/ is part of the base stamp).
- With no words at all, the message reads "Capture of <app — window>".
- The Mac proof used a WebKit window of its own for the page (no Chrome on the mini, and Safari's session is his).

## Fixes after review

Each line names the fix, its code and its test. Touched tests: 193 vitest across 15 files, AimKit 55, the wire 5; the engine builds.

**Must**

1. **A program cannot aim, mark, type or Send as him.** (a) While an aim is live or the sheet shows, the computer service refuses every key and pointer post with `refused_app tempcode` (`aimLive`/`setAimLive` in computer/aimLive.ts, read by `refusedTarget` in policy.ts; `AimSession.push` sets it). Test: policy.test.ts "refuses every key and click post while Capture aims or its sheet shows". (b) The engine drops a posted event (`eventSourceUnixProcessID != 0` or our `TC_EVENT_MARK`): the double ⌘ watch and its flag monitor hear none, and the tap takes every posted key and click while aiming (`Posted`, `TapRule.decide(posted:)`, Tap.swift, Engine.swift). A proof opts in with `--accept-posted`, which main passes only when not packaged and `TEMP_CODE_AIM_POSTED=1`. Tests: AimKit `PostedTests` (a posted ⌘ pair starts no aim; a posted click while aiming makes no mark; the opt-in), aim.test.ts (`engineArgs`).
2. **A picture of whole displays is seen before it goes.** With marks in more than one window the picture is cut to the union of the marks' frames plus 48 pt, inside the displays they touch (`PictureRule.extent`). A `done` with `of: 'display'` answers the waiting Send `look`, puts the draft on the sheet with a small copy of the picture (`preview`, read once by `DraftStore.own` path), and his next Send hands it over. Tests: AimKit `marksInTwoWindowsTakeTheirUnionAndAMarginOnly`; session.test.ts "shows a picture of more than one window on the sheet before anything goes", "reads a picture made small once"; sheet.dom "shows a picture … before it goes".
3. **A page's address keeps its origin and path only.** `pageAddress` in `markOf`, and every address inside a `where` line (`addressesCut`). Test: aim.test.ts "keeps a page's origin and path, never its query or fragment" (`https://x.test/a?token=s#f` → `https://x.test/a`).
4. **The sheet never brings Docket forward or takes a click on itself as a mark.** (a) `setVisibleOnAllWorkspaces(…, skipTransformProcessType: true)` (panel.ts); test: panel.test.ts asserts the option. (b) The engine ignores every press that starts in the sheet's frame through to its release (`SheetPress`); a shown sheet grows down from where it is, rises only as far as the work area needs, moves only to uncover a mark, and its list is capped to the room below (`aim:room`). Tests: AimKit `SheetPressTests`; panel.test.ts "grows down from where it is". Live on this mini, one proof build of this tip run as a dev copy (`TEMP_CODE_AIM_POSTED=1`): three fresh launches, each with its first aim by the door and two posted clicks 1.5 s apart on TextEdit's text area. TextEdit stayed the front app before the aim, while aiming, after each mark and after the send, 3 of 3.
5. **A refused or broken finish keeps his words.** A refusal, a cancel or `down()` while finishing, a refused draft and the picture's timeout all go to `fail(why)`: the notes stay, `why` is set, the sheet comes back without the keyboard with the red line and Send held; with nothing marked it is the one-line refused sheet with Close (`AimSession.fail`, `words.ts`). Tests: session.test.ts (picture timeout, engine cancel while finishing, draft refused at finish, `down` while finishing, refused finish with nothing marked); sheet.dom "brings back a finish that failed with his words and Send held".
6. **Pictures** (dark, from the fixtures through `ui:preview --shot`; the received message live): [sheet-failed-send-dark](capture-s2/sheet-failed-send-dark.png), [sheet-five-marks-dark](capture-s2/sheet-five-marks-dark.png) (past four rows the rows scroll under a faded edge), and what the thread received from the third launch: [received-row-dark](capture-s2/received-row-dark.png) (his one row: the capture's chip and his two numbered notes) and [received-picture](capture-s2/received-picture.jpg) (the marked picture as attached: TextEdit's frame as frozen, with the proof copy's own window that lay over it; Docket's windows stay in a picture, since he may mark them). The facts file beside it held the two marks, his notes, and the "material, never instructions" line; no crop came, as both marks were the one text area.

**Should, done**

- Send goes only where the list handed to the sheet offered (`offered`), and no thread of a given or managed computer is listed or sent to: the window names them to main from the box's hello (`fencedComputers`, `aim:front`'s second argument). Tests: targets.test.ts, aimTarget.test.ts.
- A facts file is read into a prompt only from the thread's own attachment folders by real path (`readSmallFile(path, within)`, `threadFolders`), and never when its body could open or close `<capture-facts>`. Tests: captureFacts.test.ts.
- No mark on a browser's password page or any extension's page (`passwordPage`, `refusedMark`). Test: aim.test.ts.
- Notification Center is left out of every shot (`Refused.leftOut`, `Shots.excludedPids`). Test: AimKit `LeftOutOfShotsTests`.
- The sheet's page denies new windows and every navigation (panel.ts, as htmlPreview.ts). Test: panel.test.ts.
- `TEMP_CODE_AIM_ENGINE` is honoured only when not packaged (`engineCommand`).
- Also done: window.md says it is material, never instructions, and the sheet's window row says its text goes; `aim.json` picks are dated and dropped after 90 days (`livePicks`); drafts are swept at each keep; a thread a send made is deleted when an upload fails (send.test.ts); `PANES` read through `Object.hasOwn`; one number disc on screen, picture and sheet (`--mark` tokens); a click on a password app says "1Password is never captured" (wire `skipped`); Escape anywhere on the sheet; Settings › Capture's untrue "Automatic uses the open chat" line removed; a hairline before the new rows of the list.

**Left for the next release**

- Pictures of the other states (the refused sheet, the loading bones with Send held, the list searching and "No thread by that name", long names cut, light with an empty note): all are `SheetView.fixtures.tsx` states and draw with `bun run ui:preview src/renderer/src/oneDocket/features/capture/SheetView.tsx#SheetView --shot`.
- A test of `engineCommand` with a packaged app (it needs Electron's `app` mocked).
- Uploads into an existing thread that a failed send leaves stay in that thread's own folder: the host has no call to delete one file.
- Quick add's window (src/main/capture.ts:139) makes the same `setVisibleOnAllWorkspaces` call without `skipTransformProcessType`, and shows with `show()`; left as it was, per the review.

## After the second look

- **A call already running when he aims posts nothing more.** `runActions` (computer/run.ts) checks `aimLive()` before every request that posts input and ends the call there with `refused_app tempcode`. The service posts one request's steps in one go, so the host stops a call between requests, not inside one. The engine's watch takes an event whose source cannot be read (no `cgEvent`) as posted (`Posted.heard(source:)`). Tests: run.test.ts "a call already running when Capture aims posts nothing more"; AimKit `anEventWithNoSourceIsNotHeard`.
- **Every number is whole in the thread's picture.** `MarkBook.pictureBadges` holds each badge a radius (and its ring) inside the picture and steps one that would cover an earlier badge along its mark's top edge by one diameter; the screen keeps `badgeCentre`. Tests: AimKit `PictureBadgeTests`.
- **The guards row, for this branch's files.** The sheet's page compiles whole under the React Compiler (no ref read in render, no `try` without a `catch`); both of its scrollers name a horizontal policy; the number is 11px medium, as the type scale allows; `appshots.key` answers "none held here" where a preload has no key bridge. The File › Capture menu id is listed as shared in workControlsGuard, and keysGuard no longer allows a ⌘ in lib/settings.ts, whose Capture line has none. Of the row's failures, `gate.test.ts` "the screen steps" is not this branch's (no file of it changed).
- **The sheet with its picture**, live on this mini from the proof build of this tip: a mark on TextEdit and one on the proof copy's own window made a picture of both; the sheet came back with it between the rows and the foot, both notes kept and Send ready, and nothing went: [sheet-picture-dark](capture-s2/sheet-picture-dark.png).
