# Work: the live browser, portals and Teams

Milestone 37 of the Work plan. The browser canvas shows computer use on the
owner's Mac at full size beside a Work thread: he watches, takes over and
hands back; a submit waits on its final screen for his press; the page's
values sit under it beside where each came from; and a Teams reply is held
until he presses Post. [work.md](work.md) says how a pillar registers;
[work-outbox.md](work-outbox.md) is the hold this builds on.

## What is whose

- **The picture** is computer use's own live stream, the one the right
  panel's Computer section draws (`useComputerSection`, `useLiveStream`,
  `computer.preview.*`; [computer-use.md](computer-use.md) "What the person
  sees"). A Mac's own windows are drawn by that Mac's desktop alone. The box's
  browser answers `computer.preview.start` from a client key with `approve`
  (`mayWatch`, [live-video.md](live-video.md)), so a desktop linked to the box
  draws it; the box's own local socket is refused. Elsewhere the canvas shows
  the held page's picture (`work.outbox.get`) or one line.
- **A submit** is the computer hold's live item (`computer.act`, milestone
  10): the host reads the click on "Submit" as outward, whatever the model
  flagged, and keeps it with the window's picture and the fields' text. This
  pillar adds no hold and no flag of its own. The canvas finds the newest
  waiting `computer.act` of the pane's tree held in a browser
  (`BROWSER_BUNDLES`; a Send kept in Mail stays the Outbox's) and presses it with
  `work.outbox.send`; the press runs it once, only if the window still holds
  what he was shown. `portal.submit` stays in `ACT_KINDS` unregistered: the
  box's browser (milestone 38) did not need it, since its submits are
  `computer.act` items held the same way (below).
- **Who drives, a page's need, the sources**: this pillar's one table,
  `work_browser_drive`, one row per pane thread (src/main/server/work/browser/drive.ts).
  The rows are about a screen on this host, so they do not ride a thread to
  another host.
- **`teams.post`**: this pillar's act kind (browser/teams.ts).

## The wire (src/shared/contract-work-browser.ts)

| Method | Cap | Answers |
|---|---|---|
| `work.browser.state {sessionId}` | read | `BrowserState`: `driver` (`agent` or `owner`), `needs`, `site`, `sources`, `since` |
| `work.browser.drive {sessionId, driver}` | operate | `computer.drive` on `browser:<sessionId>` under its old name, answering `BrowserState`; a `model` caller is refused (`NOT_A_PERSON`). Taking over or handing back clears `needs`. Handing back (owner → agent) wakes, once, with `HANDED_BACK` through `ctx.threads.resume`, the thread of the tree that last used a browser tool (a subagent, say), else the pane thread. Only a Work thread (`NOT_WORK`). |

Take over and Hand back are `computer.drive {computer: 'browser:<pane>', driver}` (src/main/server/computer/drive.ts, cap `operate`), answering `{driver}`. The wheel's store is this pillar's, so its `start` registers the `browser` hook (`browserWheel`), as it registers `configureOwnerDrives`. The host reads which sessions drive the page (every row whose thread's pane is it, on this host, the box's browser or a bridged Mac), changes the wheel, waits until the box's picture has its new driver (`boxDriveChanged` resolves then), and only then stops those sessions. A session already marked his is left alone; Hand back stops nothing. The phone, which sent no stop before, now gets the stop through the old name.

Push: `{ push: 'work.browser', state }` on every change.

## The tools

Work keeps its canvas item on the root thread. On the box, the shared
`browser_open` also loads the page and returns its first read. It accepts
the existing Work arguments below. See [browser.md](browser.md).

- `browser_open {url, name, title}`: opens one `browser` item in the pane
  (source `{at: 'browser', host, sessionId: pane}`; a second call shows the
  same item), records the site (its address without query or fragment, so a
  sign-in link's code reaches no client), clears `needs`, and keeps the sources only
  while the agent stays on the same site (host). While he drives it answers `OWNER_DRIVES`.
- On a Mac or a PC where the thread has the app's own browser pane
  ([browser.md](browser.md) "A job's thread"), these two are listed as
  `browser_show` and `browser_show_needs_you`.
- `browser_needs_you {needs}`: a sign in, a password, a second factor, a
  captcha. The bar turns amber with his words and Take over. The agent never
  types a password: in a Work thread text into a password field asks a card
  that cannot be approved ahead, and under Away it is denied
  (`CONFIRM_KIND_INFO.password`, `awayVerdict`; tested in browser.test.ts).
- `browser_sources {values: [{field, source}]}`: where each value came
  from, by the field's label; a field named again takes the newer source.
- `teams_reply {chat, text}`: holds a `teams.post`. Refused (`TEAMS_UNAVAILABLE`)
  on a host with no Teams carrier, before anything is held: the box, and
  any host without computer use (below).

## Teams

`teams.post` (payload `{chat, text}`, verb Post) takes no grant: every reply
waits for its own press. On the press `execute` calls the carrier set with
`configureTeamsCarrier`; the carrier posts by computer use and answers a
picture of the posted message, which is kept at
`<dataDir>/work-browser/teams/<row id>.<ext>` (`postedPicturePath`). The
result's `ref` is `{ chat, picture: { mimeType, width, height } }`: the path
follows from the row and never leaves the host, a read key's list included.
Nothing serves the bytes to Sent yet. A
carrier that posted nothing throws `ActStale` (the item reads stale); any
other throw reads failed, "may or may not have gone". A host that lost its
carrier between the hold and the press reads stale.

**The carrier** (browser/teamsPost.ts) is set at boot by index.ts beside
the host's computer sessions, through a dynamic import (`wireTeamsCarrier`),
so a host with computer use (a Mac) posts and a host without it (the box)
refuses `teams_reply` before anything is held. On the press it runs on the
reply's thread's computer session, every acting step a `pressed` call (no
card, no second hold, and only if the window still holds what the step was
read against): bring Microsoft Teams forward; read it; click the one chat
named exactly as the reply says, counting a row and the text inside it as
one (none, or more than one: stale, nothing posted); read again; that chat
must be the one open, by a heading of its exact name or the window's title
(another chat still open: failed, nothing typed, a press may send it again);
the one message box, which must be empty (a draft of his: stale); type the reply
into it, a line break as Shift-Return (at most 9 lines), and Return; read
once more with a picture. A box that still holds the reply after the Return
reads failed. Proven on the fake computer service dressed as Teams
(teamsPost.test.ts), end to end from `teams_reply` through the press; not
against a live Teams.

## The canvas (src/renderer/src/work/browser)

The approved page is `.temp-code/prototypes/work-workspaces-2/browser.html`,
"Watch, and take over"; docs/DESIGN.md "Live browser" is the rule.

- **The tab row**: the page's title alone. Where it runs (`shell.detail`: the
  Mac a box thread drives, else the thread's host by name) is the title's
  tooltip, under the name, and part of what a reader hears, never a smaller
  word after the title (DESIGN.md "Grounded text").
- **The bar** (`barFaceOf` in portal.ts decides it): the site's host with a
  lock glyph, never a field; then one of: "The agent is driving" and Take
  over (secondary); the page's need in amber and Take over (primary); "You
  are driving" in foreground and Hand back (secondary); a held submit's
  Take over and Discard (ghost) and the one primary named for the act
  ("Submit in Concur"), never counting down; after it, "Submitted 2:14 PM".
  A held submit's bar gives way whole, never to a stub (`heldFit`, measured
  by `useHeldFit`): first the site's host, then "in <site>" from the
  primary, which reads its verb alone; its tip then holds the whole words
  and the host.
  Take over is one call (`computer.drive`): the host sets him as driver,
  then stops every live computer session of the tree, drawable here or not. Pressed in this
  window, the live picture takes the keyboard once his keys reach the page (`takeDriveFocus`). While he drives at a
  held submit the ghost beside the primary is Hand back, and his driving
  outranks the line after a press, so Hand back is never out of reach.
  While he drives, every computer call from the pane's tree (the thread and
  its subagents, on any turn: his own message, a decided act waking the
  thread) is refused with `OWNER_DRIVES` before it reaches the service, until
  he hands back. The gate is `configureOwnerDrives` in computer/run.ts, set
  by this module's `start`, and asked by `runComputerTool` here and by the
  box's `ComputerBridge` before a call goes to the Mac; the hold's own press
  is his and runs, and a gate that throws refuses nothing (F3).
- **The body**: the live window in its own shape, as wide as the body and
  no wider than the picture's own pixels, a skeleton until the first
  frame. It is video where the host has it (`video.open`, through
  `useLiveStream`; [live-video.md](live-video.md)) and the 4 fps picture
  otherwise, and only while the window is visible: a hidden or minimized
  window closes the stream, as the Computers page does, and opens it once
  when shown again (`BrowserCanvas.dom.test.tsx`). A click on it opens the full view; at a held submit the values under it
  (label, value, source; the values are the host's read of the page's
  fields from the held row's `mark`, password fields never in it, and only
  the source is the agent's word). With nothing held and no picture this
  window may draw, the body is one muted line: on a window that draws no
  computer pictures (a Linux window, the browser /ui: `drawsSessions` in
  lib/computerSessions.ts) while the thread drives a computer, "Shown on
  <machine> only", the Computers page's words (docs/DESIGN.md); with no
  session at all, "The agent is not driving the browser now". A first read
  that fails is the body's centred "Couldn't open this page" with the reason
  and Retry (`OpenFailed`), never a red line over an empty pane.
- `bun run ui:preview src/renderer/src/work/browser/BrowserCanvas.preview.tsx#BrowserPreview --width 864`
  draws the six moments in both themes.

## The box's browser (milestone 38)

A real Chromium on the box, so a box thread can drive a website with no Mac
awake. The code is `src/main/server/browser/box/`; the protocol's
§28 is its wire.

- **One Chromium per workspace** (`spaces.ts`, `chromium.ts`). Up to three run at
  once. Forms and Outlook have a fourth, private slot. Each runs sandboxed
  with its own profile, proxy and, when video runs, private display. The host
  speaks DevTools through inherited pipes. Chromium opens no debugging port.
  The browser starts on first use and stops after five idle minutes, or 90 s when Outlook's busy report
  started it and nothing else used it (`touchBriefly`, work-office.md).
  The idle row can last ten minutes while a page stays live. The host also
  stops a browser whose process tree exceeds 2 GB (every 15 s the tree is
  found from its own threads' children lists and each member's
  `smaps_rollup` is read, two asynchronous reads at a time, `treePids` and
  `treeRssMb`; never a pass over every process on the box, which held the
  server's loop 1.2 s each time). Turning Work off stops the carrier. It is not stopped for idleness while a held
  step waits on one of its pages (for a day at most), or while a page asks
  for him or he drives (two hours at most), or while a viewer of its video
  is connected (two hours at most, `VIEWER_USE_MS`; a hidden window has no
  viewer). A new start waits for the last
  browser to exit. The binary: `TEMP_CODE_BOX_CHROMIUM`, else `chromium` or
  `google-chrome` on PATH, else the newest Playwright download under
  `~/.cache/ms-playwright` (the box has `chromium-1248`).
- **The Linux service** (`service.ts`, `ax.ts`, `cdp.ts`): tc-computer's
  wire, answered for this browser over DevTools, run in the host's process
  behind a stdio pair (`inProcessSpawn`). One app, "Chromium"
  (`org.chromium.Chromium`), whose windows are its pages.
- **The tools** in `pages.ts` open, read, act on and list the root thread's pages.
  Work sends input through `workSteps.ts`. Each step uses a fresh computer
  observation of the same window and must pass the existing hold. A held
  step stops the rest. Opening a page, including a GET that reuses a
  page, does not wait for a press. A site can change state on a GET.
  Work reviewers get no Work or browser token. Through their own app
  connection they can only list and read pages their root already has
  open. Work checks the root's access on each call. Both layouts get
  tools where the host offers them. Classic adds no pane. Work keeps
  its canvas. A box code page has no Watch or Take over yet.
  The older `box_browser_open`, `box_browser_observe`, `box_browser_act` and
  `box_browser_batch` stay on until B8. Setting `browser.legacyBoxTools` to
  `false` hides them and refuses calls from cached lists. These four tools
  run on computer sessions of the box's own (`wireBoxBrowser`, made by
  index.ts on a Linux host whose computer use is not local). Work threads
  get them only where the box has a Chromium. They refuse to act while he
  drives (`BOX_OWNER_DRIVES`, as the Mac's computer use refuses with
  `OWNER_DRIVES`, above).
- **What the service refuses**, so a step runs only as the hold read it
  (§28.4): a click on a control something else covers, a click into a
  frame not read yet or a plugin, a step by menu
  path, typing into something that takes no focus (never a click in its
  place), keys from the address bar into the page, and every page of his
  mailbox (`AGENT_CLOSED_HOSTS`: the imported sign-in serves every tab, and
  Outlook on the web acts on bare keys no hold reads). Take over blocks that pane. The older tools also refuse
  input while he drives any pane.
- **Covered, by the page's own hit test** (`landsOn`): DevTools' hit test at
  the click point, in the target's frame, answers as `elementFromPoint` does.
  A layer with `pointer-events: none` is clicked through, a node in a
  user-agent shadow tree belongs to its control, and a pseudo-element belongs
  to its element. The click lands when the node hit is the target, is inside
  it, or holds it: Forms lays a question's card over its own title input, and
  the card is what is hit. A control laid over the centre from beside the
  target (the test site's `/tricks` Send over Cancel) is still refused, and
  so are frames the read has not reached and plugins. This ended the trial's
  false "covers" refusals (`/cards` in testSite.ts stands in for them). The
  point is the window's (the box model, the click and the frame offsets all
  are), and DevTools' hit test reads the page's, so each frame's own scroll
  (`Page.getLayoutMetrics`) is added before it asks. Without it, a page whose
  document had scrolled tested the point that far above the target, and a
  small control read as covered by its neighbour (2026-11-29: Forms' builder
  scrolls its document 33 px, and "Text" in its picker of types was refused
  on every short form; `/scrolled` in testSite.ts stands in for it).
- **Windows by id**: a page's window id is fixed for the life of its page,
  whatever its title becomes (a Forms builder's title follows the form's
  name). Every answer names it (an observation's and a picture's `window`,
  a launch's `window`, `apps.list`), and a call takes it as `window: {id}`,
  or as `#<id>` in the tools' `window` words when no window has that title.
  A call that names no window stays on its session's own page by id.
- **Forms is the carrier's alone** (`CARRIER_ONLY_HOSTS`: the Forms hosts of
  src/shared/work/msforms.ts and their subdomains; work-msforms.md). A session
  the host did not mark with `carrierSession()` is refused an open or an
  address-bar navigation there before the request leaves ("refused: Microsoft
  Forms pages are reached only through the msform tools; nothing was
  opened."). It is refused a read, an act, a picture or a stream of a page
  that is on one now, and a batch's later step once an earlier step took the
  page there. It is never shown such a window: `apps.list` leaves it out, an
  observation's other windows leave it out, a title never matches it, and its
  id is refused. A link the page follows itself does reach the host (as with
  Outlook's hosts); the step after it is refused. A Forms frame inside another
  site's page is not fenced.
- **The carrier's session**: `carrierSession()` (service.ts) mints a service
  session id and marks it; only host code calls it, and a thread's session
  id is its own thread id, which no model chooses. `carrierComputer()`
  (index.ts) is what the msforms carrier uses: `run(tool, args, signal?)`
  runs `computer_apps`, `computer_observe`, `computer_act` or
  `computer_batch` through the box's computer sessions with no card (a call
  that would need one is refused), and refuses while he drives;
  `window()` is the window its last read was of, by id; `end()` closes the
  session and drops the mark. Its session is listed in no row and is no
  pane's page. Tests swap in their own host list with
  `setCarrierOnlyHostsForTest`. A carrier session takes no picture of any
  page: the service refuses a screenshot or stream on it and never takes a
  thin read's automatic one. Its `fetch` (`carrierFetch`) asks only the
  page's own origin and follows no redirect. Its `close` of the browser's
  last page empties that page instead, since a headed Chromium quits with its
  last window.
- **A browser started again** has a new pid. On the first connection to it
  the service sends `apps/changed`, so the host's sessions drop the pid they
  cached by name; without it every call after a restart found no
  "Chromium" (msforms P2).
- **A browser that stops answering is started again once** (H6,
  `boxBrowserTools`, restart.test.ts): when a call fails because Chromium may
  be hung or no app matches "Chromium", the tool stops the browser, and the
  row reads "Starting the box browser again". A read that names no page
  (`box_browser_open` with no launch or open, `box_browser_observe` with no
  window and no element) runs again in the new browser and answers, opening
  with `RESTARTED_READ` (the old pages are gone). Anything
  else is never repeated, since a timeout can come after input ran and the
  old window and element numbers are gone: the thread hears `RESTARTED` (the
  browser was closed and starts again with its next call, with none of its
  pages; open the page again and read it before acting). A stale index after
  the service restarted is no browser failure and is told as it is. It does
  not restart while he drives, while a page asks for him (a `needs` row of
  `browser_needs_you` under two hours old: he may be about to sign in there),
  while he watches the browser's video, while a held step or the carrier
  waits on a page, or within two minutes of the last restart on this host
  (`RESTART_GAP_MS`); then the thread hears the first error.
- **The hold** is run.ts's, unchanged: the host reads a Work thread's step
  on the screen (`readOutward`, with `org.chromium.Chromium` in
  `BROWSER_BUNDLES` so a mail or chat page's Return counts), keeps it as a
  live `computer.act` item, and carries it out on these sessions at his
  press. The canvas finds it as it finds a Mac browser's.
- **The canvas** opens for a box thread (`browser_open` is host-neutral)
  and draws the page live while the thread uses it: Chromium's screencast
  through the host's preview relay, built over the box's sessions by
  index.ts; the box's rows reach the desktop in the `computer` push, and
  Take over stops them (§28.5). A held submit shows its picture in the
  Outbox. A headed browser answers `video.open` for the pane's page, and
  the canvas asks for that first: the page then plays as video, up to 120
  frames a second, and falls back to the screencast when there is none.
- **Frames** are read in place (§28.3): a portal that draws its form in a
  frame, of its own origin or another's, is read, filled, clicked and held
  like any page (`hold.test.ts`).

## TempCode pages

Headed and headless Chromium send web traffic through a SOCKS5 proxy.
It checks the destination, every DNS answer and the connected address.
It closes open connections when a route becomes private. It blocks the
local server, gateway and scoped gateways, app tools, private networks,
tunnels and linked Docket routes. It blocks every port on every interface
of this box, including its public IPv4 and IPv6 addresses. It reads the
interfaces at startup and on each connection. A preview has its own proxy and temporary
context for one verified loopback listener. Docket addresses stay blocked.
The local proxies accept any local client. A future shell network fence
must cover these sockets too.
The tools check the page again before input and reads. At startup the
browser clears old Docket session cookies. Imports and exports omit them.

The listener serves the owner UI and its browser socket on known Host
names. These include loopback, LAN IPs, the host's name and its `.local`
name, and the configured or learned tunnel. A DNS alias alone does not
add a Host. The box proxy applies to Chromium started by TempCode.

## Logins

Only the carrier takes login imports. A fenced project thread has its own
profile for that repo and source job, separate from plain code threads.

- **Carrier cookies from his Mac** (`logins.ts`, `exportLogins.ts`): he runs
  `bun src/main/server/browser/box/exportLogins.ts > logins.json` on the
  Mac (`--sites a.com,b.com`; by default the hosts Outlook on the web needs,
  `OUTLOOK_SITES`). It reads Chrome's cookie store and asks his Keychain for
  "Chrome Safe Storage"; each value is decrypted and checked against its
  host's hash. He copies the file into
  `<userData>/work-browser/box/import/` on the box; the next use of the
  browser takes it in (`Storage.setCookies`) and deletes it, and a file that
  does not parse is deleted too.
- **When a site needs him**: the thread calls `browser_needs_you` and ends
  its turn. He presses Take over on the canvas's bar (or on the page's
  Computers tile, or in its full view) and signs in in the picture itself:
  the browser shows its own toolbar with the page's address, the picture
  takes his pointer and keys ([live-video.md](live-video.md) "Driving"),
  and ⌘V pastes his clipboard's text. Nothing offers to keep his password
  and none is kept (the headed profile). Then he presses Hand back, and the
  thread goes on from the page his sign-in opened. This needs the
  `screen-relay` tool installed on the box and `work.browser.video` on;
  without them the browser is headless: Take over keeps the page listed
  with its 4 fps picture and Hand back, but the picture takes no input,
  so signing in there needs live video.

His Outlook sign-in lives in two places in the profile: Entra's session
(`ESTSAUTHPERSISTENT` on `login.microsoftonline.com`, which Settings →
Connections reads, browser/health.ts) and Outlook's own on
`outlook.cloud.microsoft`, where Microsoft serves Outlook now
(`outlook.office.com` keeps only a client id). The export takes both
(`OUTLOOK_SITES`).

**Open risk before B4.** The browser tools separate profiles, but all
thread shells and browsers run as the same Linux user. Mode 0700 does
not stop a shell from reading or changing another workspace's profile.
Chromium's basic password store leaves cookies readable to that user.
A shell can also plant a carrier import or use the display's X cookie
to send input past a hold. Before adding sign-ins, put each workspace
profile and display credentials, plus the carrier and its import folder,
under paths that every thread's filesystem fence hides. If a harness
cannot enforce that fence, run the browsers under a separate Unix user.

## Not built here

- A computer call already running when he takes over finishes; the stop
  ends the turn's session after it, and the gate below refuses the next one.
- The Mac locked: the canvas shows no "As it was at" line for a locked Mac.
- `teams.post`'s own Outbox view: it uses the generic one (`act.ts`,
  `chunk: null`); Sent draws no picture of the post.

## Proofs

- src/main/server/work/browser/browser.test.ts: the item and the site,
  take over and hand back (the thread woken once), a model refused, a
  page's need, sources, removal, the password rule; a Teams reply refused
  with no carrier, held until the press, posted once (a double press from
  two clients), kept under Away, its picture kept, no grant, stale and
  failed.
- src/renderer/src/work/browser/portal.test.ts and BrowserCanvas.dom.test.tsx:
  the fields from the mark, the sources joined, the held item chosen from
  the tree, every bar face, the press sent once.
- src/main/server/work/browser/teamsPost.test.ts: the carrier on the real
  computer host over the fake service dressed as Teams: one chat posts with
  Return and a picture, nothing held again; no chat, two chats, a draft in
  the box and a reply with no thread post nothing; held, pressed twice,
  posted once, picture stored.
- Not run: anything on the Mac (it was locked and its owner asleep); the
  live Teams post; a live portal submit.
- `browser/reader/pipeLink.test.ts` checks the pipe. In `browser/box/`,
  `chromium.test.ts` checks Linux listening sockets, `spaces.test.ts` checks
  profiles, contexts and the proxy, and `pages.test.ts` exercises the bridge,
  masks a password and presses a held submit twice for one POST.
- src/main/server/browser/box/: `service.test.ts` is the Linux
  service's wire conformance test (every method against the real Chromium
  on a local test site, each frame through the wire's zod, each observation
  through the grammar's parser); `hold.test.ts` drives that site through the
  host's computer sessions (a Work thread's submit and a Return beside Send
  held, the press submits once, a code thread's click runs); `outbox.test.ts`
  holds the submit in the real Outbox, through Away, and presses it with
  `work.outbox.send`; `logins.test.ts` decrypts Chrome's values and imports
  into the profile; `chromium.test.ts` the launcher, the idle stop and the
  cap.
