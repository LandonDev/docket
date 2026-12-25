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

The box engine offers four tools (`BOX_TOOL_NAMES`) called `browser_open`,
`browser_read`, `browser_act` and `browser_pages`. A bridge with a box
token stays on that engine even if the list comes back empty. Work
can separately offer its own `browser_needs_you` for the canvas.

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
its computer sessions and stops on a held step, in the job and in a repo of it alike
(`workSteps.ts`); a marked thread that carries no job has its outward step refused. Use refs for Work clicks.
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
  moment it opens (`hosted`): on macOS a page in no window, or one hidden before it first drew, drops a click that
  comes without a drawn frame and gives no picture, while one hidden after it drew takes both. So it first draws for
  150 ms after its load (3 s at most) with one pixel of it inside the window's bottom right corner (`atEdge`), then it
  is hidden. **Never lay an unseen page over the window**: a child view draws above the window's own page at any index
  (measured on Linux and macOS, Electron 39.8.10), so until release 561 each page an unseen thread opened covered the
  app and took every click. DevTools pictures show no native view: look at the screen itself.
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
- Take over with an act in flight (`SessionControl.take`, `withPage`): the page is his at once. The act's signal is
  aborted, which ends its waits and holds back every input it had yet to send (a step, the next field of a sign-in
  fill), and Take over waits up to 2 s for it to unwind (`TAKE_DRAIN_MS`). The page's own load is never stopped: a
  submit the act already made goes through, and he sees where it lands. One input already on its way when he takes
  the page (the release of a press, a call the debugger was already sent) still lands, and past the 2 s it can land
  after his own first input; a sign-in fill checks before each field, so no further secret is typed.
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
  A web app of one of his servers has a name of its own on this computer and is held to it (`siteRefusal`; servers.md,
  section 12).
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
  link (`nlink > 1`), 10 files, 100 MB each; the box's `browser_act` takes the same step by the same rule
  (`browser/box/uploads.ts`), but in a job with rules of its own he has not opened (Purdue); a file chooser no step asked for is answered
  with nothing. The step's `ref` is a file field (set directly), a button that opens a chooser (pressed, the chooser
  answered) or a drop zone: when the press opens no chooser within 2 s, the files are dropped there by path
  (`dropFiles`, reader/act.ts, `Input.dispatchDragEvent`), with no pointer and no window in front. A place that takes
  no drop is refused in words and the page stays as it was.
- **Memory**: each page's renderer from `app.getAppMetrics()`, shown by `browser_pages`; past 1.5 GB for all awake
  pages, hidden pages sleep, least recently used first.
- **His address field** (`browser-view:go`): any address, a server by its port, a path on the only server, or his own
  words, which search; main reads it again and fences it as a thread's.

## A job's thread

A thread of a job on a Mac or a PC, in the job or in a repo of it, and a helper under one, has the eight tools on this
computer's own pages. Reading, looking, scrolling, hovering, waiting, back, forward and reload run as they are. Every
other step is judged first, from a fresh whole read of the page, by the rule the computer tools and the box's browser
use (`readOutward`, [work-outbox.md](work-outbox.md) "Computer use"): one that sends, posts, pays, deletes or submits
runs nothing and waits in the Outbox as a `computer.act` (`via: 'page'`), and the call stops there
(`browser/desktop/held.ts`, engine.ts `judge`). His press runs that one step on that page, once, while the page holds
what he was shown; else the row reads stale. A dialog of the page's own that asks the same is confirmed with it
(`confirmOf`).

- **An upload** runs at once, with no card and no Outbox item. One that is a send too waits, bound to each file's
  contents ("Send file", "Upload and post", a chat's page: outward.ts `uploadSends`, [work-outbox.md](work-outbox.md)
  "An upload").
- **More that waits**: `dialog {accept: true}`, held together with the step after it, an upload too, since nobody sees
  the question before it is asked. It takes no grant.
- **Refused in words**: a click by `x`,`y` (use a ref); text into a password field on the web (`browser_needs_you`, or
  `browser_sign_in`, whose card is his press); on the thread's own dev server a password runs. His mailbox, Microsoft
  Forms and pages that show another machine open for no thread of a job (`closedHosts.ts`, one list with the box).
- **The page waits too**: a page with a held step is not put to sleep or closed by the sweep for a day. While he
  drives it the press says to hand it back first. The app started again, its pages are gone and the row reads stale.
- **Who has none** (`browserBarred`): a marked thread that carries no job, a narrowed thread (a mail chat), a job with
  rules of its own he has not opened (Purdue, `ownRulesAtStart`), and all of them while nothing can keep a send
  (`canHold`). A reviewer in a job reads its root's pages and opens none.
- **Only here**: a job's thread takes no page on another computer (`browser.call`), which cannot hand a step back.
- **Names**: Work's own `browser_open` and `browser_needs_you` (the browser he drives on the screen,
  [work-browser.md](work-browser.md)) are listed to such a thread as `browser_show` and `browser_show_needs_you`
  (`WORK_BROWSER_NAMES`).
- **Sign-ins**: a job's thread in a repo has a jar of its own, so a plain thread of that repo, whose sends no hold
  keeps, never inherits one.

Held by desktop/held.engine.test.ts (the engine on a real Chromium), tools.test.ts and bridgeTools.test.ts.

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

Look A: the page left of the thread at the split he left (per thread), the thread never under 360px (`SeatShell` in
`SeatShell.tsx`, lazily mounting `BrowserPaneSplit` and `BrowserFloat` from `BrowserSeat.tsx` on `useSplit` and `useSashKeys`). A thread with no page open is drawn as before, inside two plain boxes that clip and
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
layer (menu, dialog, listbox, tooltip, toast) over its rectangle the page gives way to its still. A pane that is
parked and still mounted (its tab behind another, its tab under a Work view, the board under a page such as
Settings: `data-parked` on an ancestor, lib/parked.ts) has its view taken out of sight at once and shown again
when it is in sight (`PageSurface`, `PARKED`). Main draws the view above the whole window, so a view left
behind lay over the tab in front and took every press in its rectangle while the page went on answering; a pane
that mounts parked, because its thread opened a page while another tab was in front, shows nothing until then.
Classic reaches none of it: `lib/browserPanePort.ts` stays empty there and a port's Open goes to the system browser (`openPort`,
lib/devPorts.ts).

## Sign in with 1Password (B4: src/main/keys/, browser/signIn.ts)

A thread names an item; Docket asks him, takes the secret from 1Password and types it. The thread hears `signed in`,
`refused` or `needs you`, never a value. Hand-off with the walls and his steps: "Browser B4: sign in with 1Password — hand-off" below.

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

## Browser B4: sign in with 1Password — hand-off

Branch `r7-browser-b4`, on the browser's landed commit `3afdfba34`. My code is ported onto it as one commit (the
nineteen before it, squashed: the browser's tool names moved to `shapes.ts`, so the two tools' shapes moved there too,
and the sign-in need moved into the shared `threadNeed.tsx`), then the second look's two fixes, then the pictures. Built on his MacBook Pro with no 1Password touched.
**It lands off**: his switch in Settings › Computer use, off by default, and never on the box or a PC.

### What changed

- **Keys broker** (`src/main/keys/`): `broker.ts` lists items by title, username, saved sites and vault, never a
  secret, and reveals one item only for an approved fill; errors become fixed sentences. `onePassword.ts`: the `op`
  CLI, two fixed paths, fixed arguments, one account named in every call, a bare environment, each call on a
  pseudo-terminal of its own that only main holds (`runOnPty`). `standIn.ts`: made-up items. `grants.ts`: Once,
  For an hour, `always` known and refused. `asks.ts`: the card's asks, Touch ID before Allow. `scrub.ts`, `site.ts`,
  `setting.ts` (his switch), `hooks.ts`.
- **Tools** (`browser/tools.ts`, `bridgeTools.ts`): `keys_list {query?}`, `browser_sign_in {page?, item}`, listed and
  taken only while the switch is on and the pages are on this computer, and for a job's
  thread too (the card is his press), never where `browserBarred` says no. A reviewer gets neither. Every browser answer
  passes `SecretBook.scrub`.
- **The fill** (`browser/signIn.ts`, `desktop/engine.ts signInTool`): the site check before any card, the card, the
  grant used inside the page's queue, the fill, the clear, the taint.
- **The card**: a band under the pane's bar (`SignInAsk.tsx`), and the thread's need on its row and the line above its
  composer, "Sign-in waits" (`lib/threads/signInNeed.ts`, `activity.ts`, `WorkingStrip.tsx`). Main's IPC
  `keys-view:*` (`browserViews.ts`, preload `tcBrowser.*SignIn*`). The switch's row (`surfaces/settings/Computer.tsx`,
  `lib/settings/map.ts` `computer.signIn`).
- **Fences**: `op` on `ALWAYS_ASK`; `.config/op` and `.op` on `CREDENTIAL_PATHS` (`remote/macBridgeRules.ts`).
- **Docs**: `docs/agents/browser.md` "Sign in with 1Password", DESIGN.md "The browser pane". Proof script:
  `scripts/browser-proof/signin-headless.ts`.

### Fixes after the second look (council 9, security 8)

1. **A rebuilt field.** Every page whose top frame loaded no new document after the last value went in is held,
   whatever the clear reports: a framework may rebuild the field as a new node that holds the value. A held page
   answers a thread's reads, finds, looks, logs and acts with the hold, until `browser_open` loads it again. Tests:
   `signIn.test.ts` "holds a page whose top frame loaded nothing after the fill…", `signIn.engine.test.ts` "leaves a
   thread no way to read the password back…" (the form rebuilds its password field after a failed submit).
2. **A thread's own server.** No page on this computer is ever filled: loopback, `*.localhost`, its own addresses and
   its own name, bare and as `.local`. The exact-origin rule stays for other hosts on his networks. Test:
   `site.test.ts` "never fills a page on this computer…" (`http://localhost:3000` against an item saved for
   `http://localhost:3000` is refused). The headless proof served its fixtures on localhost, so as it stands it is
   now refused by this rule. Running it again needs an https fixture under its own name: left for the next release.

### Fixes after review (the review of 2026-12-19: security 6, council 8)

1. **Read-back out of the field.** When a fill ends, whatever the outcome, every field a value went into is emptied
   through the element's own value setter (a framework's state follows). A thread's step on a filled field is
   refused. A page whose filled field kept its value tells the thread nothing until it loads another page. The scrub
   dots out any run of six characters of a kept value of eight or more. Tests: `signIn.test.ts` "empties every
   field…", `signIn.engine.test.ts` "leaves a thread no way to read the password back…" (the review's attack: the
   page stays, show-password, End, Backspace, read: no six-character piece of the password in the answer), `scrub.test.ts` "dots out a long piece".
   Headless Chromium: a form that stays after its submit, with a show-password control, is left empty.
2. **The press wall.** Gone. Allow once and For an hour wait for `systemPreferences.promptTouchID("sign in to <site>
   with “<item>”")` in main, after the window check. Where `canPromptTouchID()` is false nothing is allowed
   (`NO_TOUCH_ID`), with no fallback to the press. A cancelled Touch ID leaves the band as it was, with no toast.
   Not now needs none. Test: `grants.test.ts` "waits for Touch ID in main before Allow…".
3. **`op`'s session.** Each `op` runs on a pseudo-terminal of its own (node-pty), held by main alone and ended with
   the call, with the fixed environment. No thread has that tty, and no approval outlives the call. Test:
   `broker.test.ts` "runs op on a terminal of its own…", which also checks the module has no bare-pipe way to run
   anything. **The real proof is his** (steps below).
4. **Form encodings.** The scrub now catches the form encoding (`URLSearchParams`, both space forms), `encodeURI`,
   each URL form encoded once more, and HTML escaping. The test value holds `!'()*~&<"` and a space. The review's
   own case passes: `x=stand-in+fern+7Qz%21w&`.
5. **Loopback.** (Since the second look: no page on this computer at all.) On loopback and his networks (10/8, 172.16/12, 192.168/16, 169.254/16, `.local`, `.lan`,
   `.home.arpa`, IPv6 local), only the exact saved origin, port written out, matches. `http://localhost:6006`
   against `http://localhost` is refused.
6. **Unseen card.** A waiting ask is the thread's need: the row's amber mark with "Sign-in waits", and the line
   above the composer with Show, which seats the page, unfolded, with the band. No new chip. Tests:
   `activity.test.ts`, `WorkingStrip.need.dom.test.tsx`, `signInNeed.dom.test.tsx`.

**The switch, as the master ruled:** Settings › Computer use › "Sign in with 1Password", "Needs 1Password and Touch
ID on this Mac.", off by default. Off, neither tool is listed (app server or bridge) and a call is refused. It is on
only on a Mac. On the box it stays off whatever the file says, until the box's browser profiles are out of other
threads' reach. Tests: `tools.test.ts` "offer sign-in with 1Password only while his switch is on…".

**SHOULDs done because each was a few lines:**
- the band's Signing in… state and its failed words;
- the username kept whole while the title is cut;
- two waiting asks per thread at most;
- typed values kept an hour, not a day;
- shared hosting and country suffixes refused;
- one `op` account named in every call, with its own words when there is none.

**Left for the next release:**
- Settings › Sign-ins, a grant list with Revoke (`GrantBook.list` and `revoke` are ready);
- the Windows Hello broker;
- the box's door (`keys.ask`);
- a full public suffix list in place of the pinned one;
- a held pty, so 1Password asks once per session rather than per call;
- the phone's press (B9).

### What a thread can newly reach (switch on)

- The titles, usernames, saved sites and vault names of his Login items. No secret.
- A card asking to sign one of its pages in with one item, on the site that page is on now.
- After his Touch ID: a page signed in to that site. The session lands in the workspace's jar, so its threads can act
  there as him, as with any sign-in he makes by hand.
- Never a value, a cookie, storage, a picture of a filled page, a filled field, or a way to answer the card.

### Walls and rules (each a refusal in code with a test)

- The site comes from Electron, is checked against the item before any card, and a mismatch is refused (`site.ts`;
  `site.test.ts`; engine "refuses an item for one site while another site is open"). Covered: https only, subdomains
  only, punycode, the trailing dot, ports, IPs, local origins exact, shared suffixes refused.
- The debugger's top origin must equal Electron's. The page must still be on the approved site. A form in a frame of
  another origin gets nothing (`signIn.test.ts`; headless "framed from another origin").
- Before each value: script paused in every frame, no navigation since the check, origins read again, the field
  holding the keyboard (`signIn.test.ts`; headless "focus thief"). Values go in only by `Input.insertText`.
- Hidden decoy fields are skipped. A one-time code comes only from the item's own authenticator. At most three pages
  of one sign-in.
- After the fill: fields emptied, steps on them refused, a page that kept a value held, no picture (`signIn.test.ts`,
  `signIn.engine.test.ts`).
- The card: his window only, focused, then Touch ID for Allow. Never Away, Full access, a thread, a master,
  tc-local, a key or another computer; the phone only after Face ID (`grants.test.ts`, engine "stays on his card…").
- Grants are per thread, item and exact site. Once means one fill; an hour means an hour; Always is refused. A Not
  now holds the same ask off his card for an hour. Asks: two per thread, eight in all (`grants.test.ts`).
- The scrub covers every form listed under fix 4, plus any six-character piece. The planted-secret test greps every
  answer, the journal, every push, the card, the grants and every console line (`signIn.engine.test.ts`).
- `op`: on a pty of its own, fixed arguments and environment, an id that cannot be a flag, nothing quoted back
  (`broker.test.ts`). `op` and its folders always ask through the Mac bridge (`macBridgeRules.test.ts`).
- The switch is off by default, never on the box or a PC, and far calls never take the tools (`tools.test.ts`).

What it cannot stop: once the value is in the field, the true site's own script can read it. Prompt injection stays
unsolved: a steered thread can act as him on a site it is signed in to.

### What I proved

- The touched test files all pass (see the reply for counts).
- Headless Chromium (chrome-headless-shell 1248, made-up loopback pages, the stand-in item, exact origin):
  - the true form signs in: typed with script paused, heard by the page's listeners, submitted;
  - the focus thief is beaten, and its decoy stays empty;
  - a form that stays after its submit is left empty;
  - a form framed from another origin is refused, with nothing typed.
- Pictures from `ui:preview`, dark and light at 1440, 864 and 400: the band waiting, the long site, Signing in…, the
  failed words, narrow.

### What I did not prove

- **The real 1Password, the pty's session and Touch ID.** All need his Mac and his finger (below).
- **Electron's own debugger.** Unproven: whether `Emulation.setScriptExecutionDisabled` is taken on an out-of-process
  frame's session there. If not, the fill types nothing on pages with a cross-site frame (it fails closed).
- **The band and the need line in a live window.** For the mini, in an isolated proof instance with
  `TEMP_CODE_BROWSER_PROOF=1 TEMP_CODE_KEYS_STAND_IN=1 TEMP_CODE_KEYS_STAND_IN_SITE=http://localhost:<site a's port>`:
  1. Run `browser_open {"port":<a>,"path":"/signin"}`, then `browser_sign_in {"item":"standin00000000000000shop1"}`.
  2. Picture the band, the row ("Sign-in waits") and the need line.
  3. Press Allow once: Touch ID asks. The mini has no sensor, so it must say "This Mac can't ask Touch ID" and allow
     nothing.
  4. Press with `osascript` System Events while someone types in the composer: the band must stay up.
  5. `sqlite3` the jar's `Cookies` file: it must show `encrypted_value` only.

### His steps to try it (his Mac, his Touch ID)

1. Run `brew install 1password-cli` (it lands at `/opt/homebrew/bin/op`).
2. In 1Password, Settings → Developer, turn on "Integrate with 1Password CLI".
3. Make a test Login item with an https website saved.
4. In Docket, Settings › Computer use, turn on "Sign in with 1Password".
5. In One Docket, ask a thread: "open <that site's sign-in page> and sign in with 1Password".
6. Press Allow once on the band. Docket's Touch ID asks ("sign in to … with …"), then 1Password's own. The thread
   says signed in.
7. **The session check, at once after step 6.** In a thread's own shell (ask a thread to run them, or use Docket's
   terminal), run `/opt/homebrew/bin/op whoami` and then `/opt/homebrew/bin/op item list`. Each must ask him again
   in 1Password's prompt, or fail. Press Cancel on that prompt. If either answers with no prompt, the session leaks:
   turn the switch off and tell the master. B4 then moves to the SDK, or to a session signed out after each fill.
8. Check that the thread's transcript holds no password and that `browser_look` is refused on that page.
9. Tell the master how often Touch ID asked, and whether a page with ads or other embedded frames signed in.

### Decisions

- The `op` CLI first, not the SDK: no new package in a public repo, it works with Personal, and its list carries
  usernames.
- A site that does not match the item is refused with no card.
- The card is a band under the bar (no popover, so the page stays live), and the thread's need on its row and line.
- Allow waits for Touch ID in main, with no fallback where Touch ID cannot ask (the master's ruling over the review's
  fallback).
- `op` gets a fresh pty per call: safer than a held one, at the cost of 1Password asking each time.
- The switch hides both tools, not only `browser_sign_in`: `keys_list` alone serves nothing, and the default list
  stays at B2's 6,000-byte budget.
- Every thread's answers are scrubbed of every value typed on this computer, for an hour.
- The phone's press is a rule with no wire method until B9.

### Notes for the landing train

- Typecheck: `~/r7-ship/tc.sh` on the tip (see the reply).
- My commits touch B2's pane files (`BrowserSeat.tsx`, `index.ts`, `store.ts`, the preview), `tools.ts` and
  `bridgeTools.ts` by a few lines each. When B2 moves, those are where a rebase meets.
- Tests run with Electron as node (`ELECTRON_RUN_AS_NODE=1 …/Electron node_modules/vitest/vitest.mjs run …`).

---

## The speed pass

Honest headline ratio (measured on the expanded bench with three real async chores): **2.07×** on the box engine across the five browser-tool chores (**1.52×** across all six chores including the 600 ms server POST under `COMPUTER_WAIT.action`) and **1.92×** on the desktop engine under Linux `xvfb-run -a` across all five chores. The earlier 3.5× figure came from capping `settle`'s quiet wait to 28 ms (shorter than callers asked for), which missed slow fetches and no-network timers; after fixing `settle` to honour caller waits and track in-flight network requests, the remaining gains are real engine, reader, parallel-CDP, and event-driven wins (up to **4.40×** on `actDispatch` and **3.33×** on `openToFirstRead`).

After the review's last three fixes the wait after an act and after a page load is the old length again, so the ratio on open and on act is lower than the tables show; it was not measured again, on the owner's word.

Branch: `r7-browser-speed`, rebased onto `origin/master` (`6b2ed0dd6`).

Environment note:
- Box engine bench (`scripts/e2e-browser-bench.ts`, 3 runs × 10 iterations = 30 iterations) runs headless Chromium over `--remote-debugging-pipe` on this Linux box.
- Desktop engine bench (`scripts/e2e-browser-desktop-bench.ts`, 3 runs × 5 iterations = 15 iterations) runs Electron 39.8.10 `DesktopBrowser` (`WebContentsView` + `lookLive` + Electron debugger) on this Linux box under `xvfb-run -a` (`--no-sandbox --disable-gpu --disable-dev-shm-usage`), **not on a Mac**. Both baseline and final ran the exact same committed scripts.

### Honest baseline vs final (with the three async chores)

Measured apples-to-apples on base `09c22a749` (pre-B7 code) vs final B7 code using the identical committed `scripts/e2e-browser-bench.ts` and `scripts/e2e-browser-desktop-bench.ts` harnesses.

#### Box engine (`scripts/e2e-browser-bench.ts`, 3 runs × 10 iterations = 30 iterations)

| Measure | Baseline p50 / p95 (ms) | Final p50 / p95 (ms) | Ratio (p50) | Notes |
|---|---:|---:|---:|---|
| Chore 1 · `afterDom` | 158 / 162 | **43 / 47** | **3.67×** (+267%) | `open` after `DOMContentLoaded` |
| Chore 1 · `openToFirstRead` | 170 / 215 | **51 / 99** | **3.33×** (+233%) | 396.8 tok (1,587 B) unchanged |
| Chore 1 · `read` | 4 / 6 | **3 / 4** | **1.33×** (+33%) | With parallel `DOMSnapshot` |
| Chore 1 · `actDispatch` | 22 / 24 | **5 / 7** | **4.40×** (+340%) | Fast live hit-test + pipelined input |
| Chore 1 · `actWithSettleAndRead` | 179 / 182 | **128 / 133** | **1.40×** (+40%) | Honours full 120 ms `ACT` quiet wait |
| **Chore 1 · shop wall (`open + act`)** | **349 / 399** | **179 / 231** | **1.95×** (+95%) | 2 calls, 56.0 diff tok unchanged |
| **Chore 2 · cross-site OOPIF frame wall** | **435 / 446** | **154 / 159** | **2.82×** (+182%) | 30/30 pass |
| **Chore Fetch · 100 ms `fetch()` click wall** (`act`) | **319 / 325** (`157`) | **191 / 195** (`141`) | **1.67×** (`1.11×`) | 30/30 pass (waits for `loadingFinished`) |
| **Chore Timer · 80 ms `setTimeout` click wall** (`act`) | **319 / 322** (`156`) | **168 / 169** (`118`) | **1.90×** (`1.32×`) | 30/30 pass (zero network) |
| **Chore Slow POST · 600 ms POST under `COMPUTER_WAIT.action`** (`act`) | **1,249 / 1,255** (`1,085`) | **1,119 / 1,132** (`1,067`) | **1.12×** (`1.02×`) | 30/30 pass (600 ms server + 450 ms quiet) |
| **Chore Docs 400 · open + full read** | **242 / 251** | **110 / 116** | **2.20×** (+120%) | `openRead 37→29`, `fullRead 36→28` |
| Chore 9 · hand back + password masking | 30/30 pass | **30/30 pass** | unchanged | 0 failures |
| **Sum · 5 browser-tool chores (excl. 600 ms `COMPUTER_WAIT`)** | **1,664** | **802** | **2.07×** (+107%) | |
| **Sum · all 6 timed chores** | **2,913** | **1,921** | **1.52×** (+52%) | |

#### Desktop engine under Linux `xvfb-run -a` (`scripts/e2e-browser-desktop-bench.ts`, 3 runs × 5 iterations = 15 iterations, not Mac)

| Measure | Baseline p50 / p95 (ms) | Final p50 / p95 (ms) | Ratio (p50) | Legs median (engine / settle / read, ms) |
|---|---:|---:|---:|---|
| **Chore 1 · preview shop wall (2 calls)** | **354 / 358** | **195 / 199** | **1.82×** (+82%) | bytes `1,601 + 325` unchanged |
| ↳ `openTool` wall | 183 / 186 | **66 / 69** | **2.77×** (+177%) | `26 / 154 / 4` → **`20 / 42 / 3`** |
| ↳ `actTool` wall | 172 / 176 | **129 / 131** | **1.33×** (+33%) | `15 / 153 / 4` → **`4 / 121 / 3`** (engine **3.75×**) |
| **Docs 400 · open + full read (2 calls)** | **263 / 266** | **133 / 138** | **1.98×** (+98%) | `openRead 39→35`, `fullRead 34→30` |
| **Chore Fetch · 100 ms `fetch()` wall** (`act`) | **347 / 351** (`168`) | **206 / 207** (`142`) | **1.68×** (`1.18×`) | 15/15 pass |
| **Chore Timer · 80 ms `setTimeout` wall** (`act`) | **350 / 351** (`171`) | **181 / 186** (`118`) | **1.93×** (`1.45×`) | 15/15 pass |
| **Chore 9 · take over / hand back (3 calls)** | **181 / 183** | **65 / 66** | **2.78×** (+178%) | 15/15 pass |
| **Sum · all 5 desktop chores** | **1,495** | **780** | **1.92×** (+92%) | |

Reproduce:
```bash
bun --preload ./scripts/lib/electron-stub.ts scripts/e2e-browser-bench.ts --runs 10 --out /tmp/box-bench.json
bunx esbuild scripts/e2e-browser-desktop-bench.ts --bundle --platform=node --format=cjs --external:electron --outfile=/tmp/desktop-bench.cjs
env -u TEMP_CODE_HUB_URL -u TEMP_CODE_HUB_TOKEN -u TEMP_CODE_HUB_SECRET -u TEMP_CODE_APNS_KEY -u TEMP_CODE_APNS_TOPIC \
  TEMP_CODE_USER_DATA=/tmp/d-bench/user TEMP_CODE_ALIAX_DATA_DIR=/tmp/d-bench/aliax \
  BENCH_RUNS=5 BENCH_OUT=/tmp/desktop-bench.json \
  xvfb-run -a ./node_modules/.bin/electron --no-sandbox --disable-gpu --disable-dev-shm-usage /tmp/desktop-bench.cjs
```

### Fixes after review

Every MUST and SHOULD raised in `.temp-code/reports/r7-browser-speed-review.md` was addressed and backed by tests:

| Review item | Fix | Proof test |
|---|---|---|
| **MUST 1** · `settle` silently capped caller `quietMs` at 28 ms | Enabled `Network.enable` (and `Page.enable` on desktop) in `box/pages.ts`, `box/service.ts`, and `desktop/engine.ts`. Added continuous per-link tracking (`trackLink`/`markAct` in `reader/settle.ts`, subscribed before `minMs` sleep and before `runStep`) counting `Document`, `Fetch`, `XHR`, and `Script` requests (`requestWillBeSent` minus `loadingFinished`/`loadingFailed`, ignoring `EventSource`/`WebSocket`, dropping requests pending > 1 s, clearing cross-site OOPIF `Document` requests on `Target.attachedToTarget`) and tracking `Page.frameRequestedNavigation` (cleared on `frameStoppedLoading`, `frameClearedScheduledNavigation`, `frameDetached`). Quiet is accepted only at zero loading frames and zero requests in flight. Honours full `w.quietMs` for computer-tool waits (`COMPUTER_WAIT`, 450 ms) and full `120 ms` initial idle on `act`. | `src/main/server/browser/reader/settle.test.ts` (100 ms & 300 ms `fetch()` click, 80 ms no-network `setTimeout` click, 600 ms form POST under `COMPUTER_WAIT.action`) + `scripts/e2e-browser-bench.ts` & `scripts/e2e-browser-desktop-bench.ts`. |
| **MUST 2** · `DOMSnapshot` skip broke app-shell inner scrollers | Removed the `fitsInBand` / `scrollH` shortcut in `reader/read.ts` (`clip` always runs `rectsOf`) and moved `rectsOf` into the first `Promise.all` beside `pageFrames` and `Accessibility.getFullAXTree` so app-shell clipping costs ~0 ms extra. | `src/main/server/browser/reader/reader.test.ts` (`clips an app-shell page with a 100vh body and a scrolled inner overflow:auto list`: `100vh` body, 300-row inner list scrolled to Row 150 → `below > 0`, `"Row 150"` present, `"Row 1"` absent). |
| **MUST 3** · Budget test rows too tight / held nothing | Re-set `BROWSER_SPEED_BUDGETS` in `reader/reader.test.ts` to non-flaky rows with ~2.3×–3× loaded-box headroom (`afterDom <= 120`, `openToFirstRead <= 160`, `frameChore <= 360`) and replaced unchanged/non-holding rows with a 2,000-row `readTree + observationText` budget (`<= 65 ms` vs pre-B7 ~94 ms). | `src/main/server/browser/reader/reader.test.ts` (run under `/tmp/r7-heavy.sh` alongside parallel vitest suites). |
| **SHOULD** · Isolated world for `settle` & `waitFor`, busy-loop guard, abort race & `timeoutMs` | `isolatedContext()` runs both `settle` and `act.ts` `waitFor` inside `Page.createIsolatedWorld` (caching `mainFrameId` and per-`navEpoch` context id, invalidated on navigation/error). Both pass `timeoutMs = remaining + 250`, sleep 25 ms on unsettled rounds, and race `AbortSignal`. | `src/main/server/browser/reader/settle.test.ts` (`runs in an isolated world so page tampering with MutationObserver, Promise, and setTimeout cannot spoof settle`, `cancels promptly when AbortSignal aborts`). |
| **SHOULD** · Spinners & continuous tickers stalled `settle` to `maxMs` | `MutationObserver` uses an explicit `attributeFilter` omitting `style` (CSS spinners settle immediately) and returns `{ settled: false, busy: true, reason: 'busy-max' }` after continuous non-style mutations (`>= max(3*quietMs, 400)` ms when `maxMs` is higher). | `src/main/server/browser/reader/settle.test.ts` (`does not stall on a CSS style spinner and exits promptly with busy-max on a continuous text ticker`, plus `stops at its maxMs upper bound`). |
| **SHOULD** · Slow-page test timed `Page.navigate`, not `settle` | Replaced `/slow` with `/slow-subresource` whose `<img src="/slow.gif">` delays `window.load` by 250 ms while HTML returns immediately; timed only `settle()` (`elapsed >= 200 ms`). | `src/main/server/browser/reader/settle.test.ts` (`never reports settled while a delayed subresource is still loading`). |
| **SHOULD** · `debuggerLink` EventEmitter listener leak | Replaced per-subscription `dbg.on('message')` wrappers in `reader/link.ts` with a single `dbg.on('message')` O(1) method dispatcher (cleaned up on `detach`/`destroyed`), eliminating `MaxListenersExceededWarning` on desktop. | Verified zero `MaxListenersExceededWarning` across 3×5 Electron desktop runs + `desktop/engine.test.ts`. |
| **SHOULD** · `act.ts` hover `mouseMoved` | Preserved `origin/master` (`b00e14cb5`)'s `MOVE_WAIT_MS = 150` hover cap on `export async function mouse` because `origin/master`'s `reader/act.test.ts` explicitly tests that a hidden macOS window never hangs hover for 5 s, while pipelining `mousePressed`/`mouseReleased` behind `mouseMoved`. | `src/main/server/browser/reader/act.test.ts`. |
| **SHOULD** · Box `quietMs: 0` check, per-step `bringToFront`, unused `fullTree`, clearable `loadURL` timer, stale comments, reproducible desktop bench | `box/pages.ts` restores per-step `Page.bringToFront` and checks `!isSessionBusy(link, sid)` before `quietMs: 0`; `desktop/engine.ts` checks `!isSessionBusy` and clears its `loadURL` timeout in `finally`; removed unused `PageRead.fullTree`; updated comments in `reader/settle.ts` and `box/service.ts`; committed `scripts/e2e-browser-desktop-bench.ts`. | `box/pages.test.ts`, `box/hold.test.ts`, `desktop/engine.test.ts`, `scripts/e2e-browser-desktop-bench.ts`. |

### Changes and what was loosened / accepted

#### Core optimizations retained
1. **Event-driven network-aware `settle`** (`reader/settle.ts`, `reader/link.ts`, `box/pages.ts`, `box/service.ts`, `desktop/engine.ts`): eliminates 50 ms Node-side polling loops and tracks CDP navigation + `Document`/`Fetch`/`XHR`/`Script` requests continuously per link, with isolated-world `MutationObserver` and one-time per-OOPIF `ensureOopifPainted` in `act.ts`.
2. **Fast live hit-test + single-walk subframes + pipelined input + `MutationObserver` `waitFor`** (`reader/act.ts`): skips full `DOM.getDocument` walk only when `DOM.getNodeForLocation` hits exact `node.backend` (any child, overlay, iframe, or plugin falls through to full `pageFrames` + `landsOn`). Cut box `actDispatch` **22 → 5 ms (4.40×)** and desktop `act` engine leg **15 → 4 ms (3.75×)**.
3. **Parallel `readPage` + O(N) `readTree` / `observationText`** (`reader/read.ts`, `reader/frames.ts`, `box/ax.ts`): starts `pageFrames`, `Accessibility.getFullAXTree`, `Page.getLayoutMetrics`, `Runtime.evaluate`, and `DOMSnapshot.captureSnapshot` together; reuses main-frame AX nodes; replaces quadratic 25-pass truncation in `ax.ts` with single-pass formatting + cumulative UTF-8 byte lengths (**3.7×** faster on 2,000-row pages, `docs400` open read **37 → 29 ms** box / **39 → 35 ms** desktop).
4. **Parallel page/browser setup & `TCP_NODELAY`** (`desktop/engine.ts`, `box/pages.ts`, `box/originProxy.ts`, `box/chromium.ts`): parallelizes CDP enables, `Target.setAutoAttach`, `hiddenSize`, and `Browser.getVersion` + `clearTempCodeLogins`; awaits `loadURL` directly; sets `setNoDelay(true)` on box origin-proxy sockets with zero fence changes.

#### What was loosened / accepted (explicit contract)
- **`open` post-load quiet window (`35 ms` instead of `150 ms`)**: after `window.load` (`document.readyState === 'complete'`) AND zero loading frames AND zero in-flight `Document`/`Fetch`/`XHR`/`Script` requests, `browser_open` waits `35 ms` of DOM stillness. Any fetch/XHR/script started on load is held by `Network.enable`, delayed subresources are held by `window.load`, and 60 Hz `rAF` / 25 ms mutation streams are caught within 35 ms. **Accepted trade-off**: a pure post-load `setTimeout` > 35 ms on `open` with zero network activity is not waited out.
- **Post-mutation / post-network quiet tail (`35 ms` instead of `120–150 ms`)**: on non-computer-tool waits (`minMs === 0, quietMs <= 150`), once a DOM mutation or tracked network request has already completed and `inFlight === 0`, `settle` waits `35 ms` for any follow-up mutation or chained request instead of re-waiting the full `120–150 ms`.
- **Full caller waits honoured**: `browser_act` keeps the full caller `120 ms` initial idle wait (so pure no-network `setTimeout` clicks up to 120 ms — including the 80 ms timer chore — always pass); all computer-tool waits (`COMPUTER_WAIT`, 450 ms quiet / 300 ms min) honour `w.minMs` and `w.quietMs` in full.
- **No security wall weakened**: origin/IP fence (`originProxy.ts`, `fence.ts`), per-workspace cookie jars (`spaces.test.ts`), his-press-only acts, typed-secret masking (`reader.test.ts`, `box/service.test.ts`), Work held acts and overlaid/frame click refusals (`box/hold.test.ts`, `reader/settle.test.ts`), and Work reviewer read-only reach all hold unchanged.

### Bench budget test row (`BROWSER_SPEED_BUDGETS` in `reader/reader.test.ts`)

| Measure | Pre-B7 baseline p50 | Reached p50 | Enforced budget |
|---|---:|---:|---:|
| `afterDom` (ms) | 158 | 43 | `<= 120` |
| `openToFirstRead` (ms) | 170 | 51 | `<= 160` |
| `frameChore` (ms) | 435 | 154 | `<= 360` |
| `largeTreeFormat` (2,000-row JS, ms) | ~94 | ~15–25 | `<= 65` |

### What stands in the way of 3× overall

1. **Honoured no-network quiet floor on `act` (`120 ms`)**: JavaScript timers (`setTimeout(..., 80)`, debounced inputs) emit no CDP network or navigation event before firing, so `act` must wait out `ACT_SETTLE.quietMs` (120 ms). That puts a ~128 ms physical floor on `actWithSettleAndRead` (94% settle, 4–5 ms act dispatch, 3 ms read), bounding Chore 1 wall at ~1.82×–1.95× even though `actDispatch` is 4.40× faster and `openToFirstRead` is 3.33× faster.
2. **Server delay + `COMPUTER_WAIT.action` (`600 ms + 450 ms`)**: Chore Slow POST has 1,050 ms of unavoidable server + honoured computer-tool wait time, bounding that chore at 1.12×.
3. **Chromium C++ `Accessibility.getFullAXTree`**: ~28–35 ms on 400-section docs (~584 ms on 2,000-row pages). A JS DOM walker cannot supply CDP `backendNodeId`s required for `DOM.*` hit-testing and hold checks.
4. **Electron `WebContentsView` + `loadURL` (~20 ms)** and **OOPIF first Viz compositor frame (~16–32 ms)**.

### Verification

- Rebased onto `origin/master` (`6b2ed0dd6`) with B2 open-web `act.ts`, `read.ts`, and `desktop/engine.ts` changes preserved.
- Browser unit, security, wall, and budget tests (`NODE_ENV=test`): verified after rebase.
- Typecheck (`/tmp/r7-heavy.sh /tmp/r7-tc.sh`): clean.
- Guards (`/tmp/r7-heavy.sh bun run guards`): clean.
