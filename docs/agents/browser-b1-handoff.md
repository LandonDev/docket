# B1, the preview pane: hand-off

Build thread PBD4XX6G76Hz, 2026-12-19. Branch `the-browser-the-preview-pane` (worktree
`.claude/worktrees/the-browser-the-preview-pane`), cut from origin/master 9eec6b767. **Not landed.** It waits for the
master's Opus 5.5 High security review and the Opus-only UI council.

## What he gets

A thread's own dev server opens in a page beside the thread: one press on a port's Open in the transcript (One
Docket), or the thread's own `browser_open`. The thread reads the page, clicks and types, and each act answers what it
did and what changed since its last read. He sees the page live, takes it over and hands it back; the thread is woken
once. The pane folds to a float in the thread's corner and seats again with one press. Classic is unchanged.

## What came from T3 Code, and what did not (the master's order)

Source: github.com/pingdotgg/t3code at abedb259b (MIT), cloned to /tmp/t3src-b1. Its notice is in
`THIRD-PARTY-NOTICES.md` (written by `scripts/third-party-notices.ts`); each copied file says so in its head. No T3
name, mark or art ships.

| From T3 | Taken as | Where |
|---|---|---|
| `apps/server/src/preview/SessionControl.ts` | code. Effect's tagged error is a plain class; the merged human input is gone (he types into the live page himself; nothing relays his keys) | `src/main/server/browser/control.ts` |
| `dottedPattern` in `ServerBrowserPage.ts` | code. Playwright's quoting is gone (our lines quote as JSON does) | `browser/mask.ts` |
| `mcp/toolkits/preview/tools.ts` tool texts | design: "only when the request asks for browser work", refs that die on navigation, no picture unless asked | `browser/tools.ts`, `browser/words.ts` |
| `AgentBrowserCursor.tsx` | design: a pointer and a few words where the agent acted ("Pressed Apply") | `src/main/browserViews.ts` `Pointer` |
| `PickedElementPayload.ts` | not taken: capture is B5 | |

Not taken, and why. In each the plan's way is better than T3's:
- **Its reader** is Playwright's `ariaSnapshot` over `connectOverCDP` against `CdpRelay`, a DevTools endpoint. A thread
  could reach that endpoint (the brief forbids it), and it puts Playwright in the app. Ours reads over Electron's own
  `webContents.debugger` with the box browser's reader, now shared by both engines.
- **Its pages** are `<webview>`s: they die with the DOM and hidden ones pile up (its issues #15579, #16567). Ours are
  views main owns, which sleep and are dropped.
- **It sends no diff after an act.** Ours does (`diff.ts`, the Mac reader's rule).
- **Agent access is on for any site and uploads are unchecked** in T3. B1 opens only the thread's own dev servers.

## What changed (files)

Host, new under `src/main/server/browser/`: `control.ts`, `mask.ts`, `pageBook.ts`, `hooks.ts`, `refusal.ts`,
`words.ts`, `tools.ts`, `desktop/engine.ts`, `reader/{link,frames,settle,keys,read,act}.ts`, a test beside each.
Also: `src/main/browserViews.ts` (the window's IPC, the pushes, the pointer); `src/main/lookLive.ts` (`lookServersOf`,
`lookViewGrant`, `adoptLookView`, `setLookScheme`: the live look fence reused whole, none of its rules changed);
`src/main/index.ts` (register); `apptools.ts` (the tools); `server/index.ts` (the Hand back wake, pages closed on
archive); `work/browser/box/service.ts` (reads, hit-tests, settles and keys through the shared reader; behaviour
unchanged); `src/shared/computer/diff.ts`, `fixtures/diff/*.json`,
`native/tc-computer/Tests/AXTextTests/DiffFixtureTests.swift` (by an Opus 5.5 high subagent);
`src/shared/browserPane.ts` (IPC shapes); `src/shared/promptBudget.ts` (`browser.tools`).

Window: `src/preload/index.ts` and `index.d.ts` (`window.tcBrowser`); `lib/browserPanePort.ts`;
`surfaces/threads/ThreadView.tsx` (the port); `lib/devPorts.ts` (`openPort`); `surfaces/CallPortLink.tsx`;
`lib/nativeMenuState.ts` (`live` while a page has the keyboard); `assets/components.css` (`.t-load-line`);
`lib/motionGuard.test.ts` (its keyframes named); `oneDocket/features/browser/{store.ts,Bar.tsx,BrowserSeat.tsx,index.ts,
BrowserPane.preview.tsx,BrowserPane.preview.fixtures.tsx,browserPane.dom.test.tsx}`; `oneDocket/root/OneApp.tsx` (bind).

Docs: `docs/agents/browser.md` (new); `CLAUDE.md` (one entry); `docs/DESIGN.md` ("The browser pane", the one live
page whose address is a field); fixtures README. Bench: `scripts/e2e-browser-bench.ts`,
`bun run script:e2e-browser-bench`.

## Timings against §9

Two measurements, both kept under `/srv/agents/home/.one-docket-proof/r7-browser-b1-PBD4XX6G76Hz/`:
1. **The desktop engine itself in Electron 39.8.10 under Xvfb on the box**, over Electron's own debugger
   (`engineProof.ts`, `result.json`, `run.log`). Four runs; the box was at load 20 to 37.
2. **The bench** on the box's Chromium over the socket link, 10 runs (`bench.json`).

| Measure | Budget | Desktop engine (Electron) | Bench p50 / p95 |
|---|---|---|---|
| Calls to check one change | ≤ 2 | 2 (open with its read; act with its diff) | 2; 10 of 10 passed |
| First read, typical page | ≤ 1,500 tokens | 400 tokens (1,600 B) | 397 tokens |
| Answer after an act | ≤ 300 tokens | 75 tokens (298 B) | 56 tokens |
| Open to first read | ≤ 300 ms after DOMContentLoaded | 219 to 260 ms (engine 54–82, settle 155–162, read 10–16) | 177 / 205 |
| Act, engine side (dispatch) | p50 ≤ 50 ms | 35 to 66 ms for fill + click (two steps) | 22 / 29 |
| Act with settle and read | p50 ≤ 300, p95 ≤ 1,000 | p50 167 to 181 | 182 / 189 |
| Read, engine side | p50 ≤ 100 | p50 6 to 15 | 6 / 9 |
| Freeze to still | ≤ 50 ms | p50 16–17 (shown, 900×864); hidden in its window 16 | |
| Tool listing | ≤ 6,000 B for eleven | 3,452 B for B1's four (`browser.tools`, budget 4,096) | |

The settle wait (`quietMs` 120 to 150) is most of every open and act. B7's speed pass should start there. Memory per
page was not measured here (Electron reports none on Linux); B0 has the Mac's: 115 to 240 MB resident for a typical
page.

## What I proved

In a real Electron window, through Electron's debugger (the scratch proof above):
- A thread opens its own server and gets the first read in the same answer; a second thread is refused that server.
- Fill and click answer two step lines and a diff naming `Total $64.00`.
- A page no window shows still reads and acts.
- While he holds the page every call answers "He is driving this page now…". Hand back renews the refs and says so.
- A navigation renews the refs and says so. A page loaded again in place loads at its fenced address.
- The page's own `fetch` to example.com never landed: the fence held.
- A still of a shown page and of one hidden in its window, each in 16 ms.
- The pointer's words: "Filled Coupon", "Pressed Apply".

By tests (results in "Checks" below): the engine's rules with Electron stood in (who may open what, every call refused
while he holds a page, closing and reloading included, refs unique across a sleep, a page the fence closed opens again
on Try again, an archived thread's pages close); the lock; the mask; the page book; where pages open; the tools; the
shared reader on a real Chromium; the diff against 15 fixtures shared with Swift; the pane's parts.

Faults the proofs found, all fixed:
- A view in no window lays out at 1×1. A page never shown is now told it is 1280×800.
- Debugger calls sent before the first load waited 30 s. The load now goes first.
- A capture of a view taken out of its window never answers. Pages now hide in place in their window (B0 found the
  same on macOS), and a capture is bounded to 1 s.
- `fill` on a ref that names text failed. It now works on the element holding the text.
- A page that woke from sleep numbered its refs from 1 again, so a stale ref could name another element. A page's
  numbers now outlive a sleep or a failure.
- Try again did nothing once the fence had closed a page. It now opens the page anew.
- The thread could reload or close a page he held. Both are refused.

## What I did not prove

- **Nothing ran on his real data.** The proof kit copies his data into an isolated instance, but no thread there has a
  live dev server of its own, and the kit's window capture does not show a child view. The Electron proof is a scratch
  window with a stand-in for the thread's server list.
- **Nothing ran on a Mac.** Keys forwarded from a page, ⌃⌥, focus told by main, Take over by a click into the page,
  the pointer view and the freeze under a real menu were built and not driven by hand. B0's Mac numbers cover the
  capture and the pointer's cost, not these behaviours.
- **No real thread ran a chore.** The bench is engine-level. Real-thread runs belong to B7.
- **The pictures are of the pane's parts**, with a sample page drawn where main lays the live view (below).
- `DiffFixtureTests.swift` was never compiled: there is no Swift on the box.

## Pictures

From a real window on the Mac mini (an isolated One Docket instance of this branch, a seeded thread with no account,
the sample shop page of `.handoff-pictures/proof/shop.ts`), taken with `screencapture -l`, so the native view is in
them. In `.handoff-pictures/`, after the UI council's fixes (one build):
- `beside.dark.1440.png`, `beside.light.1440.png`: the page beside the thread; Back lit in dark (the page has
  history), dim in light (it has none).
- `address.dark.1440.png`, `address.light.1440.png`: the address field open, holding the page's address all selected,
  over "This thread's servers", the page frozen under it.
- `refused.dark.1440.png`, `refused.light.1440.png`: `example.com` and Return: "Only this thread's servers open here".
- `float.dark.1440.png`, `float.light.1440.png`: folded; the transcript keeps clear of the float.
- `pointer.dark.1440.png`, `pointer.light.1440.png`: the agent's pointer and its words, "Pressed Apply".

From the build before the council (the bar then said `127.0.0.1`, now `localhost`; nothing else here changed):
- `drives.dark.1440.png`: he drives; the ring on the pane, Hand back in the bar.
- `pages.dark.1440.png`: the page menu over the frozen page (two pages).
- `loading.dark.1440.png`: a slow load; Stop in place of Reload, the load line.
- `failed.dark.1440.png`: the server stopped; "Can't reach", Try again.
- `narrow.dark.800.png`, `narrow.light.800.png`: the narrow row (the window stops at 800 wide); the Thread button.

No picture of a crashed page; its DOM and engine tests prove the words.

## Checks

Typecheck and guards: left to landing (the owner's rule of 2026-12-19: the landing's own typecheck is the one check).

On the Mac mini, for the crash fix: only its touched tests, the engine's 11 and the pane's DOM tests 14, pass.

What did run, on the box:
- At 482b9e39d: both typechecks exit 0; every file of `GUARD_TESTS`, `oneDocketFence`, `compilerRatchet` (in the
  guards row), the prompt budgets and the touched tests: 895 pass. 3 fail and are not this slice's:
  `computerFixtures.test.ts` twice (no `capture.screen.start` fixture exists on origin/master either) and the box's
  `videoLive.test.ts` frame-rate floor under load.
- At 6768ce505 (the path gives way before the host, the ring while he drives, the leave chord onto Hand back): only
  its touched tests, directly: the pane's DOM tests 13 pass, the engine's tests 10 pass, and the focus, colour, space,
  `oneDocketFence`, `entryGraph` and lazy-menu guards pass. No typecheck on this commit.
- Security second look: 9 of 10, may land. Its note for B2: a page that adds 16 decoy password fields can push his
  real value out of the mask (`capSecrets` keeps the newest 16).

## Decisions (each recorded with note_decision)

1. The pane extends the incumbent kit and his picked look A; impeccable's interview was skipped (the master's rule:
   ask nothing).
2. B1's tools serve Claude threads only. Codex, Muse and Antigravity get them in B2, as the plan's task list has it:
   adding them now means new `app.*` requests in the wire contract, which the phone's generator reads.
3. `browser_open` takes a port (or none: the thread's only server) and a path. Server names wait for the Running
   list's book, which does not exist yet.
4. A page a thread opens seats the pane beside that thread in his window.
5. An instance with a DevTools port makes no pages unless launched with `TEMP_CODE_BROWSER_ON_DEBUG_PORT=1`. B0 found
   that nothing hides a view from the port. So `bun run dev:prod` has no browser by default, and there a port's Open
   stays the system browser's.
6. The IPC shapes live in `src/shared/browserPane.ts`, not a `contract-*.ts`: the phone's contract is untouched.
7. T3's `SessionControl` and `dottedPattern` were copied as code; its reader was not (above).
8. The seat is two plain boxes with the app's sash hooks (`useSplit`, `useSashKeys`), not `SplitShell`. `SplitShell`
   clips whatever it wraps, and a thread with no page must draw exactly as before.
9. Only http dev servers open. An https one waits for B2's certificate rule.
10. The engine was proven in a scratch Electron window, not on his data (why: above).
11. Two failing tests were left alone as not this slice's: `computerFixtures.test.ts` fails on origin/master too (no
    `capture.screen.start` fixture exists), and the box's live-video frame-rate floor missed with the box at load 22+.
12. Ten link texts in `CLAUDE.md` were shortened so the browser's entry fits the file's 40,000-byte budget, which the
    file was 1 byte under. No link target changed.

## Unsure, built to the plan's choice (and what B0 said)

- **Reads of a huge page.** B0: the CDP tree took 452 ms on Wikipedia; an in-page walker 21 ms. B1 reads the CDP tree:
  it is Chromium's own roles and names, and his dev servers are typical pages (6 to 15 ms here). The visible clip cuts
  what the thread is given, not what crosses the debugger. B0's walker is the change to make in B2 or B7 if huge pages
  matter.
- **Freeze.** B0: 16 to 17 ms at 1440×900 and 17 to 42 ms at 2880×1800 on a Mac. Met. Flicker was not judged by eye.
- **Pointer.** Built as B0 recommends: a small view (180×56) moved with `setBounds`, on its own in-memory session.
- **Debug port.** B0 confirmed every view is reachable on it. Handled by refusing pages there (decision 5).
- **Take over by a press.** Now his real pointer press alone (see "Fixes after review"). Not driven on a Mac.
- **The float's picture** is a still of the hidden view taken every 2 s. B0 and this proof agree a view hidden in its
  window captures, on macOS and Linux.
- **A hidden page's size.** Emulated at 1280×800 until a window first shows it; after that it keeps its window's size.

## For the security review

- The session fence is the live look's, reused whole (`lookViewGrant`, `adoptLookView` in `src/main/lookLive.ts`):
  only the thread's own `port` row or forward, at the listener's literal loopback address; the dead proxy and the
  request hook; in memory; every permission and download refused; popups denied; navigation held to the origin; the
  debugger held (another debugger closes the page); file choosers taken and none answered; the 2 s sweep that closes
  a page whose listener went. No default session.
- `devTools: false` on every page. No pages in an instance with a DevTools port, or on a headless host.
- Every `browser-view:*` channel answers only a window's own page's top frame: never a frame inside it, a guest or an
  agent's page (`browser/sender.ts`). Take over and Hand back are reachable only there.
- The plan's `session.test.ts` is the look fence's own tests instead, since the fence is the look's: `src/main/lookLive.test.ts`
  (45 tests: the address, the session, what a look may reach, the ticket, the attach, the sweep, and now "a browser page
  in the look's fence") and `src/main/lookForwardTeardown.test.ts`.
- The pointer view's session loads nothing but its own `data:` page; its words are set as text.
- A thread reaches only its own pages (a subagent its root's). A reviewer cannot act or close.
- Password values are dotted out of every answer (T3's mask) and never printed by the reader.
- The address field takes only a port among the thread's own servers and a path; main vouches for the port again.

## Fixes after review

The Opus 5.5 security review scored the branch 6 of 10 at f2ab30dad
(`.temp-code/reports/r7-browser-b1-security-review.md`). Every MUST and SHOULD is answered below, at 482b9e39d.

### MUST

1. **An agent's key never reaches Docket's own shortcuts.**
   - `desktop/engine.ts`: while an act runs, the page's key handler returns before it stops or forwards anything, and
     before the ⌃⌥ branch. Nothing is played to his window and the keyboard goes nowhere.
   - `browser/ownKeys.ts` `agentPressRefusal`, called from `reader/act.ts` before any key is dispatched: a `press` is
     refused with words when the window would be played it (⌘W, ⌘1–9, ⌘⇧K, ⌘,, ⌘L, ⌃Tab). I went further than asked:
     any chord with the command key (⌘ on a Mac, Ctrl elsewhere, the Windows key anywhere) and ⌃` are refused too.
     Those are his clipboard (⌘V would paste what he copied into a page the thread then reads) and every accelerator of
     the menu (`src/shared/menuTree.ts`: each one carries ⌘/Ctrl, bar ⌃`).
   - Tests: `engine.test.ts` "plays his Docket chord … and nothing of an agent's key" (the same ⌘W arriving while an
     act runs sends nothing to the window, stops nothing, moves no focus); `act.test.ts` (super+w, super+1,
     super+shift+k, ctrl+Tab, super+v each refused with nothing sent to the page); `ownKeys.test.ts`.
   - Run for real (Electron 39.8.10, Linux): the debugger's keys raised **no** `before-input-event` here, and his own
     chord was refused with words. A Mac may differ; the fix holds either way.
2. **With One Docket off the old app is untouched.**
   - A One Docket window says its pane is bound (`browser-view:bind`, from the window's own top frame, kept for the
     launch). `browserRefusal` answers "the browser lives in One Docket's window…" until then.
   - So under the old layout a thread gets no browser tool (`browserTools` returns none), `open` is refused from the
     tool and from the window alike, and no hidden view ever runs.
   - Tests: `refusal.test.ts` "not in the old layout: … a thread gets no browser tool"; `browserPane.dom.test.tsx`
     (binding the pane calls `bind` once, first).

### SHOULD

- **Page-controlled growth in main.** `mask.ts` `capSecrets`: the newest 16 values, 256 characters each; `read.ts`
  reads at most 16 password fields and 256 characters of each. A title is cut to 200 characters in the header, in
  `browser_pages` and in the pushes (`cutTitle`); a page's path in a header to 200. Tests in `mask.test.ts` and
  `engine.test.ts`. **One change from the review's words:** the values are kept across a navigation, not reset. A
  page that echoes a just-submitted password must still read dotted, and the cap already bounds the cost.
- **The page ceiling holds as a page opens.** `engine.ts` `attach`: with 8 views alive, the least recently used page
  no window shows sleeps before the new one is made; with all eight on screen the open is refused. Added: a thread
  holds at most 16 pages. Tests: `engine.test.ts` (nine opens never make nine views; the seventeenth is refused),
  `pageBook.test.ts`.
- **Take over by focus.** Gone. Take over is his pointer press: `before-mouse-event` `mouseDown` on a shown page,
  not during an act, not within 300 ms after one, and only in the window that shows the page while that window is
  focused. A page that takes focus takes nothing. Test: `engine.test.ts` "takes his pointer press as his…". Run for
  real: the debugger's own clicks do raise `before-mouse-event`, and none was taken as his.
- **Do the debugger's keys move his keyboard?** On Linux, no: the window's page held the keyboard before and after
  an agent's `press`. Not proven on a Mac. Either way an act now gives the keyboard back to where he was typing if
  the page drew it, unless he took the page meanwhile.
- **DevTools refusal.** `refusal.ts` also refuses when the command line carries `remote-debugging-port` or
  `remote-debugging-pipe` (`app.commandLine.hasSwitch`). Test in `refusal.test.ts`.
- **Untrusted mark.** Every answer that carries a page's words puts the fixed line `page content, untrusted:`
  before them: open, read, act (before the diff) and `browser_pages` (titles). Test in `engine.test.ts`.
- **Subagents.** No change needed: a subagent's port row is already filed under its root
  (`src/main/server/threadResources.ts` `record` → `ownerOf`), and the tools reach the root's pages, so a dev server a
  subagent started opens through the root's id.
- **Tests for the walls.** Added: `lookLive.test.ts` "a browser page in the look's fence" (granted only its own
  thread's server at the literal address on a session already held; refused another thread's server, the open web and
  the app's own pages; fenced as a guest is; not adopted on a session that is no look's, on another grant's, or when
  its debugger cannot be held; closed by the sweep); `sender.test.ts` (a subframe, an agent's page and a guest get no
  window); `engine.test.ts` (the `webPreferences`, key forwarding, the press); `ownKeys.test.ts`. `engine.test.ts` is
  committed (042003e38).
- **`nodeIntegrationInSubFrames`.** Commented in `engine.ts`: it exists only so the look session's own preload runs in
  every frame; sandboxed and isolated with no Node, it brings nothing a page can reach.

### Also fixed before the review saw it

At 06abbb6a4 to 042003e38 (my own pass): a page loaded again in place goes to its fenced literal address; a page's
refs outlive a sleep; Try again opens a page the fence closed; the thread cannot reload or close a page he holds; a
refused open leaves no trace.

### Still unproven

What the review could not check, before the Mac proof below: whether the debugger's keys raise `before-input-event`
on macOS (they do not); the pointer view; a box thread's forwarded port opened on the Mac (still not shown).

## The real-window proof on a Mac

Owed before the UI council, in an isolated One Docket instance on the Mac mini (not the MacBook: the owner's order).

What the Mac mini showed (built once with `electron-vite build`, Electron launched directly with
`--inspect=9342 .`, because `electron-vite preview` refuses `--inspect`; shop on 127.0.0.1:9391; all ports above 9300):
- The native view draws flush under the bar and against the sash, square at the thread's edge, in both themes and
  narrow. After a window resize and after a fold and unfold, the view sat in place in the next picture; any flash
  between frames was not filmed.
- A debugger key raises no `before-input-event` on macOS (as on Linux), and nothing reached his window. The page did
  not take the keyboard during an agent act; the instance was not the frontmost app, so this says nothing more about
  his keyboard.
- The agent's `super+w` was refused with words; the window stayed open.
- Read 5 ms. A fill and click: 190 ms in all (engine 31, settle 156, read 3); the diff named `Total $64.00`.
- Take over put the ring on; Hand back returned the page. The hand-back report woke the seeded thread, which has no
  account, so it showed its sign-in card: the expected wake.
- The servers list and the page menu draw over the frozen page.
- A slow load shows Stop and the load line.
- A stopped server: the fence closed the page within 2 s and showed "Can't reach"; Try again after the restart loaded.
- A crash (`forcefullyCrashRenderer()`): the page failed and its first press brought it back, but it said "Can't reach
  … The dev server stopped answering", which was false. Fixed here: a page carries `failedBy` (`server` or `page`),
  and a crashed page reads "This page stopped" with Open again. Tests: engine 11 pass, the pane's DOM tests 14 pass.
- Not shown: his own ⌘W, ⌘1, ⌘L and ⌃⌥ pressed in the page (that needs his real keyboard), the freeze under a
  tooltip, and a box thread's forwarded port.

What the MacBook showed before the stop:
- `bun install` and `electron-vite build` of the branch run here.
- `bun run dev` cannot serve this app on a Mac: Vite's dependency step dies in work-kit's editor (`./pages` resolves
  to `pages.css`). Electron stays up with an empty window. Use the built app: `electron-vite build`, then
  `electron-vite preview --skipBuild --inspect 9242`.
- An instance started detached from an agent shell is swept at the call's end by the installed app's process guard.
  Run it as a tracked background job (`.handoff-pictures/proof/run.sh` does).
- A fresh profile takes One Docket with `TEMP_CODE_ONE_DOCKET_PROOF=1`, its own `TEMP_CODE_USER_DATA`, and
  `localStorage["docket.oneDocket.enabled.v2"]="true"` set before a reload with `docket.layout.launch` removed.
- Threads with no account: seed the profile with `scripts/.out/seed-wire.mjs --user-data <dir> --reset` run under
  Electron-as-node (bun has no `node:sqlite`). It makes thread `wire-busy` in project `p1`.

## Fixes after the UI council (8 of 10)

MUST:
1. The address field is the kit's field combobox (`ComboboxField`, `ComboboxFieldInput`, `ComboboxFieldItem`), in
   AddressField.tsx on a chunk of its own (`browserAddress`), warmed when the bar mounts; a plain field of the same
   box stands in until it lands. ↑↓ move `aria-activedescendant`, so a reader follows the highlighted server.
2. The address button has no `aria-label`: its name is the host and path it shows.
3. Return on an address on none of the thread's servers shows one muted row: "Only this thread's servers open here".
4. Pictures of the agent's pointer and its words, dark and light (`pointer.*`).

SHOULD:
- `addressParts` names a loopback host `localhost` everywhere (bar, list, toast, "Can't reach").
- A press on the address opens the field holding the host and path, all selected; the servers list shows while the
  text is empty or still the page's address.
- **Contract change:** `BrowserPage` gains `canGoBack?: boolean` (src/shared/browserPane.ts), set by the desktop
  engine's `face()` from the page's history; Back is lit only with it. B3's box engine and B4 should fill it too (an
  absent field reads as false, so Back stays dim until they do). No `canGoForward`: the bar has no Forward.
- The float's room: in a row 960px wide or more the thread box takes 320px on its right while the page floats
  (`FLOAT_ROOM`, a container query); narrower, the float lies over the thread as before.
- A float with no still yet is a `Bone` (Skullet), not an empty box.
- The pointer's words fade out over 120ms before its view goes (`hide()` in the pointer page, `POINTER_FADE_MS`).
- Escape gives the keyboard back to the address button.

Checks: typecheck and guards: left to landing. Touched tests only: the pane's DOM tests 18 pass, the engine's 12.

