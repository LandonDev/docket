# The in-app browser

A browser inside Docket that every thread can use: it opens pages, reads them, clicks and types, and checks its own
work, while he sees the page beside the thread, takes it over and hands it back. Plan:
`.temp-code/plans/r7-browser.md` (slices B0–B9). This file says what is built. **B1, the preview pane**: a thread's
own dev servers beside it. **B2, the open web**: any site, in a sign-in jar per workspace, behind a fence; find, look,
logs, dialogs, popups, downloads and uploads; every harness; a box thread driving a page on his Mac. **B3, the box
engine**: on Linux the same tools open, read and drive pages in the box's own Chromium (Box pages, below). Capture (B5) is
not built yet. **B4, sign in with 1Password**, is built on the Mac's side, proven on a stand-in only, and lands off
behind his setting ("Sign in with 1Password" below); the box's side is a door.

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

- `desktop/engine.ts` `DesktopBrowser`: each page is a `WebContentsView` owned by main, in its workspace's sign-in jar
  behind the web fence ("The open web" below), its debugger held for its life (another debugger closes it). Never the
  default session. `devTools: false` on every page. Every page is parked out of sight in one of his windows from the
  moment it opens (`hosted`): on macOS a page in no window drops a click that comes without a drawn frame and gives no
  picture, while one hidden in a window takes both.
- Where pages open (`browser/refusal.ts`): nowhere headless (the box); not in an instance with a DevTools port or pipe,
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
- What a page can make main hold: password values first seen, 256 characters each, 16 KB together (`capSecrets`; a
  value once kept is never let go for a newer one, so decoy fields cannot push a real value out; what the thread typed
  into a password field is kept first); a title of 200 characters; 300 log lines of 300 characters; 12 notes. Every answer that carries a page's words starts them with the line `page content, untrusted:`.

## Desktop tools (browser/tools.ts)

Eight, on the `app` server, every thread type: `browser_open {url? | port?, path?, page?, fresh?}`,
`browser_read {page?, ref?, full?}`, `browser_find {page?, query}` (up to 20 lines of the whole page that hold the
words), `browser_act {page?, steps[1–20], wait?}` (click, double_click, right_click, hover, type, fill, press, scroll,
select, upload, dialog, wait, back, forward, reload), `browser_look {page?, ref?, save?}` (a JPEG at most 1,280 wide,
from the window's own capture), `browser_logs {page?, kinds?, since?}` (console, errors, requests: method, status,
origin and path, never a query, a header or a body; 2 KB), `browser_pages {close?}` (with each page's memory and saved files) and
`browser_needs_you {page?, needs}`. There is no tool that runs script in a page and none that reads its cookies or
storage. Deferred behind tool search unless the thread runs a dev server here or used the browser (`eagerBrowser`).
A reviewer gets the reads alone (no act, no needs-you, no close). A subagent reaches its root's pages. While he holds
a page every call on it answers "He is driving this page now…"; Hand back wakes the thread with one line
(`browserHooks.wake`, a report from `browser`). Budget row: `browser.tools` (all eight, 5,924 B of 6,000) in
src/shared/promptBudget.ts. The answer's timing (queue, engine, settle, read, bytes) goes to
`<userData>/browser/timings.jsonl`, never to the model.

## The open web (B2)

- **Jars** (`browser/session.ts` `jarPartition`): `persist:browser-<workspace>` per workspace on each computer, from the
  thread's workspace key (server/workspaceKeys.ts), shared by its threads and never another workspace's; a thread
  outside every workspace gets a jar of its own (`persist:browser-thread-<hash>`), shared with no other; `fresh: true` gives a session in memory for that thread alone,
  cleared with its last page. A thread's dev server runs in its workspace's jar too. Jars do not sync.
- **The fence** (`browser/fence.ts`), asked twice. The session's request hook asks by the address as the page wrote it
  (`requestRefusal`); a per-session SOCKS5 proxy on loopback (`browser/socks.ts`, `<-loopback>` takes Chromium's own
  bypass away) asks again with what the name resolved to (`routeOf`) and connects to exactly those addresses, never
  asking a resolver twice (no DNS rebinding), which covers what no hook sees (a worker's socket, WebRTC's TCP). The
  public internet over http(s) and WebSocket passes. Refused: every scheme but the web's (`file:`, `tempcode-app:`,
  `tempcode-asset:`, `chrome:`, `devtools:`, `javascript:`); this computer's loopback in every spelling (Docket's local
  server, gateway, app tools, DevTools ports, the dev renderer, another thread's server); his LAN, tailnet
  (100.64/10), link-local and the cloud metadata address, IPv4 inside IPv6 included; Docket's own pages by their public
  names (`isTempCodeOrigin`); any address inside a prefix of this computer's own interfaces, v4 and v6
  (`inOwnNetwork`, so a public /64 at home is his network too). The one way to this computer is the asking thread's own
  dev server, at the literal its listener answers on (`lookEndpointOf`, the live look's rule), read again every 2 s
  while such a page lives, and only for the page's own load or a frame already on that server's origin. The hook gives
  each such request a ticket (port and the asker's address, 30 s); the proxy reaches loopback only on a live ticket,
  at that address, and refuses a port two threads' tickets name at once. A failed lookup is kept by name, so the page
  says "No site at …". A site that asks for a client certificate gets none.
- **The page** (`pagePreferences`, `Jars.adopt`): sandboxed, isolated, no Node, no preload, no `<webview>`, no
  DevTools, no plugins, no native dialog (`disableDialogs`), no passkeys or file pickers of its own; every permission
  refused (the clipboard may be written while he drives); WebRTC only through the proxy; muted unless he holds it;
  navigation and redirects only to web addresses the fence allows; a page cannot hold its frame with a leave-site ask.
- **Popups** become a page of the same thread in the same jar, only when someone pressed for it (an agent's act in
  flight or just done, or his hand on the page); a page that opens windows by itself opens none, and the next answer
  says so. A page a step opened is the thread's page from then on, its first read in the act's answer.
- **Dialogs** draw no box and hold nothing: an alert is closed, a confirm or prompt cancelled, and the next answer says
  what was asked; while he holds the page he gets one toast of it too (`browser-view:notice`). A `dialog` step answers the next confirm or prompt of the same act, once (`ARM`, armed and taken off
  again through the debugger).
- **Downloads** (`browser/files.ts`, the engine's `download`): decided in the call that offers them, so no save box
  opens: to `<thread attachments>/downloads` under a safe name (no folder, no leading dot, no control character, 120
  characters, never over an earlier file), at most 200 MB, 50 files and 500 MB a thread (the folder itself counted),
  one a click or key press of the thread's, never opened; the answer names the file; his ⋯ menu shows it in its
  folder, and while he holds the page a toast says it landed (Show in folder) or why not. **Uploads** (`vetUpload`): an `upload` step's paths must be real files inside the
  thread's project or workspace folder, its attachments or its downloads, every link followed first, never a key or
  sign-in file (`.env`, `.envrc`, `.pem`, `Cookies`, `Login Data`, `*-wal`, `id_*_sk`, `.ssh/`, `.git/`…), never a hard
  link (`nlink > 1`), 10 files, 100 MB each; a file chooser no step asked for is answered
  with nothing.
- **Memory**: each page's renderer from `app.getAppMetrics()`, shown by `browser_pages`; past 1.5 GB for all awake
  pages, hidden pages sleep, least recently used first.
- **His address field** (`browser-view:go`): any address, a server by its port, a path on the only server, or his own
  words, which search; main reads it again and fences it as a thread's.

## Every harness

Codex, Muse and Antigravity threads get the same eight tools through the app bridge (browser/bridgeTools.ts). At spawn
`bridgeMcpConfig` sets `TEMP_CODE_BROWSER=1` when the thread's pages can open, here or on a linked computer
(`browserRouteOf`); the bridge then asks `app.browserTools` once for its list and sends each call as `app.browser
{tool, args}`. The host answers as the thread the `appToken` proves (`bridgeCallRefusal`), a subagent as its root
(`pageThread`), and calls the same `callBrowser`. An argument the tool does not declare (a `threadId`, a `sessionId`)
is refused on both sides, unsent. A reviewer is listed reads alone. Where the route is null nothing is listed. Both
methods are `local`: the phone's contract does not change.

The bridge has no tool search, and the full texts measured 6,631 bytes before they were cut, past the plan's 6,000. So browser_open keeps
its whole text and the others a line each (`BROWSER_BRIDGE_LINES`): 5,501 bytes with the far note, budget row
`bridge.browserTools` (6,000). Claude's listing of the eight, cut to fit the same ceiling, reads 5,924 (`browser.tools`). A `browser_look` picture is an MCP image where the harness takes pictures
(`TEMP_CODE_BROWSER_IMAGES`, set as `TEMP_CODE_COMPUTER_IMAGES` is); elsewhere the words alone, with a line that says
so (`BROWSER_NO_PICTURE`).

## A page on another computer

A thread on a computer where pages cannot open (the box) drives a page on a linked computer of his where they can, one
peer call `browser.call {thread, rootId, tool, args, reviewer}` per tool call (src/shared/contract-browsercall.ts).

- Where (browser/place.ts `BrowserPlacer`): this computer first; else the Mac its bridge names; else his Macs in
  placement's order; else a PC by `hosts.order`; each awake and offering `browser.pages`. Kept for the thread while
  that computer answers.
- The caller (browser/remote.ts `FarBrowser`): `mayAct(self, target, 'command')` with the target's switch left to the
  target; a reviewer's act and any upload refused before the link; one call per tool call, one at a time per root. The
  box asks as one of his own computers (`BOX_ACTS_AS`). Legs (queue, link, engine) go to `journal`, never to the model.
- The page's side (remote/browserCall.ts `BrowserCallServer`): `mayAct(caller, self, 'command', {turnedOn})` again; a
  call the box carried (`forwarded`, Mac to Mac through `BRIDGE_FORWARDED_METHODS`) only from the box, as the asker;
  the arguments checked again; uploads refused; then `callBrowser` under `farPageKey(callerEnv, rootId)`. A key always
  starts with the calling computer, so no computer's thread reaches another's pages, and no local thread's.
- Words cross unchanged: `ownerDrives`, every refusal, the untrusted mark. A download lands on the page's computer and
  the answer says which (`farDownloads`). Sign-ins are kept per workspace there too: the caller sends its root
  thread's workspace key (`workspace`, 200 characters at most) and the page's side names the jar by a hash of the
  caller computer and that key (`farJar`); no key, that computer's home jar. A far thread reaches no dev server there except
  through a forward already filed under it.
- Wired in index.ts: on the box (`isHeadless`) a `BrowserPlacer` and `FarBrowser` (`farBrowserHooks`), the Macs and PCs
  from `placeOrder` over the host table, each awake one offering `browser.pages` (`hostOffers` `pages`, sent again on
  the first pane bind through `browserHooks.opened` → `macBridge.offersChanged`). `browserTools` (Claude) and
  `browserRouteOf` (the bridge) take the far route when no page opens here. On every computer a `BrowserCallServer`
  takes `browser.call` pushes; the box asks as `BOX_ACTS_AS` only while the Mac bridge policy for it runs things (not
  `off` or `read`) and his computer-use switch for it is on (`macBridge.computer.<envId>`, which his first link with
  the box stores on, remote/linkDefaults.ts): a page here is this computer's network and sign-ins, as its screen is.
  A carried call waits for `fenceOpen` of its asker; every caller waits for its switch, whatever `mayAct` allows its
  kind. The engine's facts give a far key `farJar` and `farDownloads`. Legs go to
  `<data>/browser/far-timings.jsonl` on the box. A Mac's own threads do not reach another Mac's pages yet: only the
  box builds a `FarBrowser`, though the page side already takes a carried call.
- Not proven live: nothing here has run between two computers.

## The pane (One Docket, src/renderer/src/oneDocket/features/browser/)

Look A: the page left of the thread at the split he left (per thread), the thread never under 360px (`BrowserSeat`,
on `useSplit` and `useSashKeys`). A thread with no page open is drawn as before, inside two plain boxes that clip and
position nothing, and its box is the same element throughout, so opening a page never remounts the thread.
Bar 36px: Back (lit by the page's `canGoBack`), Reload (Stop while loading), the address (host in foreground, path
muted and decoded, a loopback host `localhost`, the open lock for a web page over plain http, the search glyph and his
words for a search from his words; pressed or Cmd+L, the kit's field combobox, AddressField.tsx in a chunk of its own,
holding the address all selected over this thread's servers, taking any address or words, and keeping his text with
the reason in one muted row when it does not open), the page count when there are several, ⋯ (Fold beside the
thread, New page, the files the page saved, Close page), and the one verb, Take over (the primary when the thread
asked him to take the page) or Hand back. What the thread asked of him is one line under the bar ("The thread
asks: …"). While he drives, a dialog the page raised and a download that landed or was refused are one toast each
(`browser-view:notice`). A 2px load line along the bar's foot. A page that did not load is the kit's empty state,
its words by why (`failureWords`), with Try again where it can help and Open in your browser on a refused page.
Folded, a still of the page in the thread's corner with its title, its verb and the grow press. In a row
under 680px the page takes the width and the bar gains Thread, which folds the page over the thread. Under any
layer (menu, dialog, listbox, tooltip, toast) over its rectangle the page gives way to its still. Classic reaches none
of it: `lib/browserPanePort.ts` stays empty there and a port's Open goes to the system browser (`openPort`,
lib/devPorts.ts).

## Sign in with 1Password (B4: src/main/keys/, browser/signIn.ts)

A thread names an item; Docket asks him, takes the secret from 1Password and types it. The thread hears `signed in`,
`refused` or `needs you`, never a value. Hand-off with the walls and his steps: docs/agents/browser-b4-handoff.md.

- **Off by default** (keys/setting.ts): his switch, Settings › Computer use › "Sign in with 1Password" ("Needs
  1Password and Touch ID on this Mac."), kept in `<userData>/browser/sign-in.json` and set only from his window.
  While it is off no thread is listed `keys_list` or `browser_sign_in`, through the app server or the bridge, and a
  call to either is refused. It is on only on a Mac: on a PC (no Windows Hello broker yet) and on the box it stays
  off whatever the file says, until the box's browser profiles are out of other threads' reach (its own user or an
  encrypted jar; Linux Chromium with no keyring keeps cookies in plain text), B3's pipe has replaced every DevTools
  port, and these walls hold there too. A far call (`browser.call`) never takes the two tools.
- **Tools:** `keys_list {query?}` (id, title, username, saved sites, vault: never a secret) and `browser_sign_in
  {page?, item}`. A reviewer gets neither. Any thread may ask for any item (his Personal plan has no vault per
  workspace); his card decides each use.
- **The broker** (keys/broker.ts) sits in main on the Mac: `OnePasswordCli`, the `op` CLI from two fixed paths, with
  fixed arguments, the first account `op account list` gives named in every call, a bare environment, and each call
  on a pseudo-terminal of its own that only main holds and that ends with the call (`runOnPty`), so no thread's
  shell shares the session 1Password binds to a terminal. `StandInKeys` (made-up items) when an unpackaged build on
  its own data sets `TEMP_CODE_KEYS_STAND_IN=1` (its switch starts on; `TEMP_CODE_KEYS_STAND_IN_SITE` adds a
  fixture's exact origin to the shop item). Errors become fixed sentences, never a CLI's text.
- **The site** (keys/site.ts) is the top frame's origin from Electron, checked against the item's saved sites before
  any card: https (http only on loopback), the saved host or a name under it, punycode compared, a trailing dot
  dropped, a saved port held. On loopback and his networks (10/8, 172.16/12, 192.168/16, `.local`, IPv6 local)
  only the exact saved origin with its port. A saved shared suffix (`github.io`, `vercel.app`, `co.uk`:
  `SHARED_SUFFIXES`) fills nothing. A mismatch is refused, with no card.
- **The card** (keys/asks.ts, `SignInAsk.tsx`): a band under the pane's bar, Allow once, For an hour, Not now; and
  the thread's need, where his needs already show: the row's amber mark and "Sign-in waits", and the line above its
  composer with Show (lib/threads/signInNeed.ts). Answered only over `keys-view:answer`, the IPC of a Docket
  window's own top frame while it is in front; Allow once and For an hour then wait for his Touch ID, asked in main
  (`systemPreferences.promptTouchID`, "sign in to <site> with <item>"), and where Touch ID cannot ask nothing is
  allowed (`NO_TOUCH_ID`). A cancelled Touch ID leaves the band as it was. `keyPressRefusal` names every other
  presser and refuses it: Away, Full access, a thread, a master, tc-local, a key, another computer. The book reads no
  Away switch and no permission mode. Two asks of one thread wait at most, eight in all; a Not now holds the same
  thread, item and site off his card for an hour; an ask already up is joined. Once allowed the band says Signing
  in… until the fill ends, then goes, or says for six seconds that it did not sign in. The call waits 60 s, then
  tells the thread to end its turn and wakes it when he answers.
- **Grants** (keys/grants.ts): memory only, per thread, item and exact site; `once` is used by one fill, `hour` ends
  after an hour; `always` is a known scope the book refuses until the card offers it.
- **The fill** (browser/signIn.ts): fields found by the debugger's DOM (visible ones only); a field's own frame must
  be on the item's site too; before each value every frame's script is paused (`Emulation.setScriptExecutionDisabled`),
  the field is focused, the navigation count, the origins and the field's focus are checked again, then
  `Input.insertText`. Up to three pages of one sign-in; the item's own one-time code only. When the fill ends, in any
  outcome, every field a value went into is emptied through its own value setter.
- **After:** a thread's step on a field Docket filled is refused; a page whose filled field kept its value answers
  the thread nothing until it loads another; no `browser_look` until another page loads. Every browser and keys
  answer passes `SecretBook.scrub` on top of the page's own mask: every value typed on this computer, kept an hour,
  raw, JSON, HTML-escaped, URL and form-encoded (once and twice), base64 at each offset, hex, and any run of six of
  its characters.
- `op` is on the Mac bridge's always-ask list and `~/.config/op`, `~/.op` are credential paths
  (remote/macBridgeRules.ts).

## The bench

`bun run script:e2e-browser-bench [--runs 10] [--out file]`: chores 1, 2 and 9 on a real Chromium through the shared
reader, with each leg against §9. The frame fixture uses a test browser without the preview proxy. On a Mac, the window
proof's kit (scripts/browser-proof/README.md) runs the real desktop engine in an isolated instance: a hostile page
against the fence, the open web, and chores 1 to 7 and 9 (`run.mjs`). B7's speed pass measures against both.

## Measured, and still unsure

- B0 on a Mac (`origin/r7-browser-b0`, docs/agents/browser-b0-numbers.md): freeze to still 16–17 ms at 1440×900; a view
  hidden in its window keeps painting and captures, one taken out of its window never answers; the pointer as a small
  view moved with `setBounds` never waits on the page; nothing hides a view from a DevTools port; the CDP tree takes
  452 ms on a huge page (an in-page walker 21 ms: the change to make if huge pages matter).
- Here, Electron 39.8.10 under Linux (`engineProof.ts` in the hand-off's evidence): a view in no window lays out at 1×1
  (so a page never shown is told 1280×800); the debugger's keys raise no `before-input-event` and do not move his
  keyboard; the debugger's pointer does raise `before-mouse-event`.
- On the Mac mini (B2, Electron 39.8.10): a page no window shows holds a lone mouse move until it next draws, five
  seconds, so a move is never waited on alone (`mouse` in reader/act.ts); a page in no window drops a click and the
  debugger's screenshot of a hidden page never comes, so pages are parked hidden in a window and pictures come from
  `capturePage` (31 ms). Electron prints its own security warning to a page's console in an unpacked build; the logs
  leave it out.
- Not run on a Mac: his chords forwarded from a page, ⌃⌥, Take over by a press, the pointer view, the freeze under a
  real menu, and whether the debugger's keys raise `before-input-event` or move his keyboard there. The code holds
  either way: an agent's key forwards nothing, his chords are refused, and an act gives the keyboard back.
