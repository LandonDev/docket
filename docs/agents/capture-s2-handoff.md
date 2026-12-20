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
