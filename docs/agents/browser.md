# The in-app browser

A browser inside Docket that every thread can use: it opens pages, reads them, clicks and types, and checks its own
work, while he sees the page beside the thread, takes it over and hands it back. Plan:
`.temp-code/plans/r7-browser.md` (slices B0–B9). This file says what is built. **B1, the preview pane**, is: a thread's
own dev servers, on a Mac or PC with Docket's window, driven by Claude threads. On Linux, B3 serves the same four
tools through the app bridge. B2 adds desktop web access. B4 covers sign-in.

## Box pages

The server picks the root thread and workspace from its own records.
`browser/box/spaces.ts` hashes the workspace's own key into
`<userData>/browser/box/<hash>/profile`. A linked job and a repo keep separate
cookies. Work-fenced project threads use a separate profile per repo and
source job. Up to three workspace browsers can run. Forms and Outlook
share a fourth slot and the old profile under `work-browser/box`. Closing the last page frees an unused slot. Otherwise the browser
uses a five-minute idle timer, subject to the holds in
[work-browser.md](work-browser.md). DevTools uses a private pipe.

`browser_open` takes a public HTTP(S) `url` or the root's dev `port` and `path`.
It returns a page id and first read. Pass `page` to reuse an id. A new page
with `fresh: true` uses a temporary context for this root until its last
page closes. Each preview uses a separate context for its verified listener.
`browser_pages` reads Chromium's current history index for `BrowserPage.canGoBack`.
The list says “Back available” when a previous page exists. It omits history URLs.
`browser_act` returns changes since the last read. Work checks input through
its computer sessions and stops on a held step. Use refs for Work clicks.
A Work reviewer can list and read its root's open pages through Work while
the root has access. A takeover invalidates old refs. Page text carries an untrusted label.
Read and action replies have byte limits of 24,000 and 12,000 respectively.

The tools follow the thread in both layouts. Classic adds no pane. A Work
page can appear on the existing canvas. A code page on the box runs unseen
and has no Watch or Take over yet. See [Work browser](work-browser.md#logins)
for the limits of profile isolation from shells on the box.

## Where it comes from

T3 Code's preview browser (MIT, `THIRD-PARTY-NOTICES.md`) is the base. Taken as code: `browser/control.ts` (its
`SessionControl`: the agent/owner lock, its queue and generation), `browser/mask.ts` (its `dottedPattern`: password
values dotted out of every answer). Taken as design: the tool texts (browser work only when asked; refs that die on
navigation; no picture unless asked), the agent's pointer, read first and act second. Not taken, and why: its reader
is Playwright's `ariaSnapshot` over `connectOverCDP` against a DevTools relay, which needs a DevTools endpoint a thread
could reach; ours reads over Electron's own debugger with the box browser's reader. Its pages are `<webview>`s that die
with the DOM and pile up hidden (its #15579, #16567); ours are views main owns that sleep and are dropped. It sends no
diff after an act; ours does.

## The engine (src/main/server/browser/)

- `desktop/engine.ts` `DesktopBrowser`: each page is a `WebContentsView` owned by main, in a live look's session fence
  (`lookViewGrant`, `adoptLookView` in src/main/lookLive.ts): only its own thread's dev server at the listener's literal
  loopback address, in memory, every permission and download refused, no popup, no navigation off that origin, its
  debugger held for its life (another debugger closes it), every file chooser taken and none answered, the sweep that
  closes it when its listener goes. Never the default session. `devTools: false` on every page.
- Where desktop pages open (`browser/refusal.ts`): not in an instance with a DevTools port or pipe,
  from the environment or the command line, unless a proof launches it with `TEMP_CODE_BROWSER_ON_DEBUG_PORT=1`; and
  **not until a One Docket window has bound its pane this launch** (`browser-view:bind`). The old layout never binds,
  so with One Docket off there is no page, no tool and nothing hidden running.
- `pageBook.ts`: every page by id with its thread, address, state and when it was used and seen. A page outlives the
  pane, a window reload and a renderer crash. Hidden and unused 10 minutes: it sleeps (its view goes, its address
  stays; the next read or show opens it again and says `Reloaded: the page was asleep`). Unused and unseen an hour: it
  closes, as it does when its thread is archived (`browserHooks.closeThread`). At most 8 awake, held as a page opens:
  the least recently used page no window shows sleeps first, and with all eight on screen the open is refused. A
  thread holds at most 16 pages. A shown page is never touched. A page's refs outlive a sleep, so a number is never
  given twice.
- `reader/`: the box browser's reader, shared with `browser/box/`: `link.ts` (`CdpLink`; the box's
  `Cdp` fits it as it is; `debuggerLink(webContents)` for a desktop page), `frames.ts` (`pageFrames`, `frameNodes`,
  `landsOn`), `settle.ts`, `keys.ts`; and new: `read.ts` (one read: frames, trees, layout and facts side by side, the
  visible clip from one `DOMSnapshot` call, password values dotted out), `act.ts` (the steps). The box service reads,
  hit-tests and settles through these; its tests are unchanged.
- Diffs: `src/shared/computer/diff.ts` ports the Mac reader's `Diff.swift` (§4.4), held to it by the shared fixtures in
  `src/main/server/computer/fixtures/diff/` (`DiffFixtureTests.swift` reads the same files). An act answers its step
  lines and the diff since the last read; full again on a navigation or past 60%.
- `browserViews.ts` (src/main): the window's IPC (`browser-view:*`, `src/shared/browserPane.ts`), every channel
  answered only to a window's own page's top frame (`browser/sender.ts`: never a frame inside it, a guest or an
  agent's page); the pushes back; the agent's pointer, a small transparent view on its own in-memory session laid over
  the page where it acted.
- Whose a key is (`browser/ownKeys.ts`). His Docket chords pressed in a page (⌘W, ⌃Tab, ⌘1–9, ⌘⇧K, ⌘,, ⌘L) are stopped
  there and played to the window; ⌃⌥ alone gives the keyboard back, onto Hand back. An agent's key is the page's alone: while an act
  runs the handler stops and plays nothing, and a `press` that carries the command key (⌘ on a Mac, Ctrl elsewhere, the
  Windows key anywhere), ⌃Tab or ⌃` is refused before it is sent (his menu, his clipboard). An act never moves his
  keyboard: if it drew the keyboard into the page, it goes back to where he was typing. Main reports the page's focus.
- Take over by his press: a pointer press the browser itself dispatched on a shown page (`before-mouse-event`), in the
  window that shows it while that window is his. Not an agent's click, not one trailing its act by under 300 ms, and
  not a page that only took focus.
- What a page can make main hold: the last 16 password values, 256 characters each (`capSecrets`); a title of 200
  characters. Every answer that carries a page's words starts them with the line `page content, untrusted:`.

## Desktop tools (browser/tools.ts)

`browser_open {port?, path?, page?}`, `browser_read {page?, ref?, full?}`, `browser_act {page?, steps[1–20], wait?}`,
`browser_pages {close?}` on the `app` server, Claude threads, every thread type. Deferred behind tool search unless
the thread runs a dev server here or used the browser (`eagerBrowser`). A reviewer gets no `browser_act` and cannot
close a page. Only http dev servers open (an https one is B2's). A subagent
reaches its root's pages. While he holds a page every call on it answers "He is driving this page now…"; Hand back
wakes the thread with one line (`browserHooks.wake`, a report from `browser`). Budget row: `browser.tools` in
src/shared/promptBudget.ts. The answer's timing (queue, engine, settle, read, bytes) goes to
`<userData>/browser/timings.jsonl`, never to the model.

## The pane (One Docket, src/renderer/src/oneDocket/features/browser/)

Look A: the page left of the thread at the split he left (per thread), the thread never under 360px (`BrowserSeat`,
on `useSplit` and `useSashKeys`). A thread with no page open is drawn as before, inside two plain boxes that clip and
position nothing, and its box is the same element throughout, so opening a page never remounts the thread.
Bar 36px: Back (lit by the page's `canGoBack`), Reload (Stop while loading), the address (host in foreground, path
muted, a loopback host `localhost`; pressed, the kit's field combobox, AddressField.tsx in a chunk of its own, holding
the address and listing this thread's servers, with one muted row for an address on none of them), the page count when there are several, ⋯ (Fold beside the thread, New page, Close page), and
the one verb, Take over or Hand back. A 2px load line along the bar's foot. A failed page is the kit's empty state with
Try again. Folded, a still of the page in the thread's corner with its title, its verb and the grow press. In a row
under 680px the page takes the width and the bar gains Thread, which folds the page over the thread. Under any
layer (menu, dialog, listbox, tooltip, toast) over its rectangle the page gives way to its still. Classic reaches none
of it: `lib/browserPanePort.ts` stays empty there and a port's Open goes to the system browser (`openPort`,
lib/devPorts.ts).

## The bench

`bun run script:e2e-browser-bench [--runs 10] [--out file]`: chores 1, 2 and 9 on a real Chromium through the shared
reader, with each leg against §9. The frame fixture uses a test browser without the preview proxy. B7's speed pass measures against it.

## Measured, and still unsure

- B0 on a Mac (`origin/r7-browser-b0`, docs/agents/browser-b0-numbers.md): freeze to still 16–17 ms at 1440×900; a view
  hidden in its window keeps painting and captures, one taken out of its window never answers; the pointer as a small
  view moved with `setBounds` never waits on the page; nothing hides a view from a DevTools port; the CDP tree takes
  452 ms on a huge page (an in-page walker 21 ms: the change to make if huge pages matter).
- Here, Electron 39.8.10 under Linux (`engineProof.ts` in the hand-off's evidence): a view in no window lays out at 1×1
  (so a page never shown is told 1280×800); the debugger's keys raise no `before-input-event` and do not move his
  keyboard; the debugger's pointer does raise `before-mouse-event`.
- Not run on a Mac: his chords forwarded from a page, ⌃⌥, Take over by a press, the pointer view, the freeze under a
  real menu, and whether the debugger's keys raise `before-input-event` or move his keyboard there. The code holds
  either way: an agent's key forwards nothing, his chords are refused, and an act gives the keyboard back.
