# Live video

The owner watches the computer an agent drives as H.264 video, up to 120
frames a second, in place of the 4 fps JPEG picture. The plan is
`.temp-code/plan-WqCU4GKXKSM6.md`; this file says what is built.

**Built:** the wire, the contract, who may watch, the stream ticket, the
stream's own socket on both servers, the relay, the two settings; the box's
browser as a source, with his pointer and keys into the page he drives; a
Mac's window as a source (`tc-computer`, `capture.video.*`) and a PC's
(`tc-computer.exe`, the same calls; see "A Windows PC" below), the box's
Windows VM ("The Windows VM"), and the
publish leg that carries one to his other devices; the desktop's viewer,
which every place that shows a live picture now asks first; the Computers
page; and the phone's viewer ("The phone"). Every part of the plan is
built. What no proof has shown yet is listed under "What is unproven".

**What the owner must do before the box plays video:** run the tools
installer on the box and update it (see "The box", "The tools"). Until then
the box's browser is headless and nothing changes there.

## The wire

`src/shared/video/nsl1.ts` is screen-relay's NSL1 wire (Apache-2.0, ported
from version 0.1.2 with its notice): binary WebSocket messages with a 20-byte
header. One WebSocket message holds one protocol message.

| Type | Direction | What it carries |
|---|---|---|
| 1 frame | source to viewer | width, height, the capture time in microseconds, one H.264 Annex B access unit; the header's flag marks a keyframe |
| 2 ack | viewer to source | the frame's generation and sequence, and how long the frame waited inside the viewer |
| 3 input | viewer to source | one 16-byte record: a key, the pointer, a button, the wheel, release-all, or a character |
| 6 cursor | source to opted-in viewer | width, height, hot x and hot y as big-endian 16-bit integers, then straight RGBA |
| 7 ping | opted-in viewer to relay | a probe number in the sequence field, no payload |
| 8 pong | relay to opted-in viewer | the same probe number and four bytes of median capture-to-relay time in microseconds, all ones when unknown |

`screen-relay@0.1.2` is a devDependency used by one test,
`nsl1.parity.test.ts`, which encodes and decodes with both. A bump that
changes the wire fails there. The pin is the published 0.1.2: it has no
`take=1` and no clipboard, which arrived in the repository after it.

## The contract

`src/shared/contract-video.ts`. The host the asking socket is connected to
serves these.

- `video.open { threadId, maxEdge, take?, drive?, accepts? }` answers
  `{ ok: true, stream, ticket, width, height, fps }`, or
  `{ ok: false, reason }` with `off`, `no-tools`, `unsupported`, `busy`,
  `permission` or `refused`. `threadId` is the key `computer.preview.start`
  takes. `accepts` (`'cursor' | 'pong'`, `VIDEO_ACCEPTS`) names what the
  viewer reads beside frames; the relay keeps it on the stream's record
  (`StreamInfo.accepts`). The phone and older viewers name none and get
  frames alone. Desktop watch streams ask for `pong`. Drive streams also
  ask for `cursor`.
- `video.close { stream }` ends a stream the same socket opened.
- `video.paste { stream, text }` puts text into the page he drives. It needs
  a `drive` stream the same socket opened, while he is the driver.
- `video.copy { stream }` answers `{ text, truncated? }`, the far clipboard's
  text after his copy there, on the same terms. Only the Windows VM's source
  has it (its clipboard is not his; the box's browser's paste is the page's).
- `video.size { stream, mode: 'fit', width, height, scale, detail }` or
  `{ stream, mode: 'fixed', width, height, detail }` asks the guest for a new
  size; "The size ask" below.

All five need `approve` (`METHOD_CAPABILITY`).

The frames never ride the RPC socket. The viewer opens a socket of its own,
`/video/<stream>?ticket=…`, with the subprotocol `nsl1`. It closes with a code
that says why (`VIDEO_CLOSE`), and `VIDEO_CLOSE_SHOWS` says what a viewer shows
for each:

| Reason | Code | The viewer shows |
|---|---|---|
| `ended` | 4100 | "The preview stopped" |
| `moved` | 4101 | the 4 fps picture, no line, and never tries again |
| `busy` | 4102 | the 4 fps picture, no line |
| `held` | 4103 | the held act's kept picture |
| `revoked` | 4104 | "The preview stopped" |
| `error` | 4105 | "The preview stopped", with Retry |
| `permission` | 4106 | the Screen Recording line |
| `slow` | 4107 | opens again with a fresh ticket |
| `resized` | 4108 | opens again at once with a fresh ticket, the last frame kept |

A drop that names no reason (a cut link) is opened again too, up to
`VIDEO_RETRIES` (5) times, then the viewer falls back to the picture.
`resized` is the one that never counts toward them and waits for nothing
(`atOnce` in `VIDEO_CLOSE_SHOWS`): the guest took a new size, and its engines
start again at it. A viewer from before reads 4108 as a drop and opens again
too.

## Who may watch

Two checks, in this order. `mayWatch` (`src/shared/video/access.ts`) admits
the key:

- A remote caller needs `approve` on a `client` key. An `mcp` key and a key
  without `approve` never get a picture.
- The local socket has no key. On a desktop it is the person's own app and
  may watch. On a host with no desktop (the box) it is refused: any process
  of the `agents` user reaches that socket as admin, the app bridge and a
  code thread's shell among them.

Then the watch rule (`src/shared/video/watchRule.ts`, lane S1 of plan two)
says whom that viewer may watch, by the kinds of computer
(several-computers.md "Kinds of computer"). `video.open` names the viewer
(`VideoRpc.viewerOf`: the box's binding of the key's computer, else the
giver's key, else an old full key; a phone's key is the phone) and every
source asks the rule again of what it shows (`mayWatchWorkTile` for the
Windows VM and the box's browser; `mayAskToWatch` on the box and
`mayWatchShown` on the machine for a Mac's or a PC's window).

| Viewer ↓ / shown → | the giver | an `own` computer | a given one | a managed one | the VM, the box's browser |
|---|---|---|---|---|---|
| the giver's window | by its switch | by its switch | no | no | yes |
| his phone | by its switch, "and my phone" | by its switch, "and my phone" | no | no | yes |
| an `own` computer's window | only once he turned it on at the giver | by its switch | no | no | yes |
| a given computer's window | no | no | no | no | yes |
| a managed computer's window | no | no | no | no | only a tile a Work thread of its own sector holds |
| a thread's tool, the box's own socket, an `mcp` key | never | never | never | never | never |

- **Its switch** is the watched computer's `computer.video.remote`, read as
  three values (`watchSwitchOf`): `'0'` off, `'1'` my computers and my
  phone, unset my computers on a kind that may be watched
  (`KIND_RULES.watched`), else off. A window needs either on value; the
  phone needs the one with the phone.
- **An old full key** that is not the giver's counts as a given computer's
  when it watches. A Mac on such a key reads as `own` when it is watched
  (`shownKind`), so his own Macs stay watchable until he marks them.
- **Turned on at the giver**: "Watches this Mac's screen" on that `own`
  computer's page in the giver's window (`devices.setWatch`, local, off by
  default, closed again when the computer stops being `own`; giverDevices.ts
  `watchOpen`, beside the fence's `opened`). The giver judges the cell itself:
  the box sends the viewer's computer as `viewerEnv` in `video.publish` and
  `video.drive` (`VideoRpc.viewerOf` reads it from the key's binding,
  `envOf`), and the giver asks `mayWatchShown('own', 'giver', { turnedOn:
  watchOpen(viewerEnv), switch })` before it publishes a picture or takes a
  Take over (publisher.ts `judgeWatch`, `machineKind`: the giver is the Mac set
  up from none that set computers up). Its own watch switch still counts. The
  box asks only a giver whose presence lists `watch.own` (HOST_FEATURES,
  published.ts `turnedOn` and `mayAsk`; screenWheel.ts asks `mayAsk` before a
  Take over too), so an older giver is never asked, as before. A phone and a
  given window are judged as they were. An `own` window cannot know his switch
  before it asks, so Screens lists the giver there whenever the giver's lane
  names `watch.own` (lib/screenMachines.ts `giverJudges`), and a giver that has
  not turned it on answers `off`, which the stage says.
- **A Work tile is asked again** once its engine is in hand, so a VM that
  changed hands while one started never gives the old holder's viewer a frame.
- **A tile's sector** is the Work sector of the Work home of the thread that
  holds it (the VM's lease holder, the browser page's thread; its workspace
  or its project's, `workHomeOfSession`), read on the box (`sectorOf` in
  index.ts). A tile nobody holds, or one a code thread holds, is never a
  managed window's. The rule is asked again as the VM changes hands
  (`VmLease.onHolder`, `VmPicture.rowsChanged`) and at his Take over: a
  stream it no longer allows ends.
- **The box's binding wins** over what a key said of itself when it paired:
  a bound computer, or any `device` key, is never the phone. A phone key
  paired before keys said `client` reads as given: it keeps the VM and the
  box's browser, and pairs again for a Mac's windows.
- **A kind changed** (`devices.kind`) ends that computer's streams, so the
  next open asks the rule again.
- **Take over** (`computer.drive`, and `work.browser.drive` under its old
  name) is refused to a managed computer's key, whatever caps it holds
  (`driveRefusal`, video/managedKeys.ts): it would stop threads that may be
  another sector's. Its `video.open` never asks a source for a drive stream
  either, so it watches only, even a page he drives. His Take over ends a
  managed window's VM stream (the VM then has no holder) but not a box
  browser page's, whose thread still holds it: that window keeps watching
  its own sector's page.
- **No giver on file** names no giver viewer: until his Mac claims the giver
  when it links, his desktop's full key watches as a given computer's and
  sees no Mac's window.
- **Two cells narrow what was allowed before S1**: a given computer's window
  no longer watches a driven thread's window on a Mac whose switch is on,
  and a managed window sees only its own sector's tiles. The 4 fps JPEG
  picture (`previewRefusal`) and the VM's still (`stillRefusal`) name no
  holder, so a managed window has neither.
- **On the machine** the publish leg asks again (`VideoPublisher`, its
  `watch` dep): the box sends the viewer's kind and name (`viewer`,
  `viewerName` in `VideoPublishArgs`), and the machine asks the rule with its
  own switch, reading itself as a given computer or one of his own (it
  cannot tell the giver from another of his own; that cell is the box's). A
  box from before S1 sends only `owner`, which the machine reads as his
  window (else the phone) and asks the rule all the same;
  the new box still sends `owner` for a window and never for the phone, so a
  machine from before S1 reads the switch as it did.

## The sign

A Mac or a PC whose windows go elsewhere says so on itself, with Stop
(`video/watchers.ts`):

- `VideoPublisher` keeps one row a stream: who (`viewer`), its computer's or
  phone's name, since when (`VideoWatcher`, contract-video.ts).
- `video.watchers` (`local`) answers the rows and the socket then hears
  `video-watchers` at each change; `video.watchers.stop {id?}` (`local`) ends
  one stream or every one. Neither reaches a key, the phone or the relay.
- **Docket's window**: the rail foot's first row while anyone watches
  (`chrome/WatchedLine.tsx`, `railFootRows`' `watched`), "MacBook Pro is
  watching", names first so a narrow rail keeps who; its press is Stop, and
  it leaves with the last watcher. `lib/videoWatchers.ts` keeps the rows; a
  page at `/ui` reads none.
- **The menu bar** (src/main/tray.ts): while anyone watches, the item is
  there even with "masters in the menu bar" off, its glyph lit, its tooltip
  and first row "Being watched from MacBook Pro", then "Stop watching"
  (`trayMenu`'s `watchedFrom`). Settings still reads and sets the masters'
  setting alone, and with it off the menu lists no masters (`masters: false`).
- Stop ends the streams; it does not bar the viewer, who may open again as
  the rule allows. Turning the switch off is what keeps one out.
- A Mac's own window watching its own screen shows no sign: that is the
  person at it.

`computer.preview.*` moved from `local` to `approve` so the box's browser can
answer a key. `previewRefusal` (computer/preview.ts) keeps a person's own
windows on that machine's own socket: a Mac or a PC answers
`computer.preview.start` from any key with `local-only`, whatever the key
holds. A server takes `desktop` as an option; without it a host has a desktop
when it is a Mac or a PC that is not headless (`personsDesktop`,
src/main/headless.ts). A Linux host never has one, whatever its environment
says: the box's service runs under `xvfb-run`, so it has a display, and the
refusal of its local socket must not rest on one variable in a file.

## The size ask

Windows changes size only on his say: while he drives and his picture's room
changes, or when he picks a size. Never for a watcher, a thread or the phone:
a resize under an agent moves every window it was about to click.

`guestSizeFor(room, dpr, detail, caps)` (`src/shared/video/guestSize.ts`) is
the one rule for both ends:

- `sharp`: guest pixels = points × min(dpr, 2), Windows at that scale (200% on
  a Retina screen). `faster`: guest pixels = points, 100%, drawn doubled.
- Even numbers. Never under 1024×640 points: a smaller room grows in its
  shape. The shape held between 5:4 and 32:9: past it the long side is cut,
  and the picture keeps a matte.
- Never more pixels than the host's cap (`GUEST_CAPS`: 9,216,000 until M0's
  numbers set `work.winvm.maxPixels`), never wider than 4096 or taller than
  2400 (his Mac decodes H.264 in hardware to there). Over a cap the scale
  steps down 200, 175, 150, 125, 100, then the size, in its shape.
- His screens: the ASUS (3200×1800 points, dpr 2) gives 4000×2250 at 125%,
  the MacBook (1728×1117, dpr 2) 3456×2234 at 200%, the LG (3840×1620)
  3840×1620 at 100%.
- `sizeAskDue(asked, room, restedMs)`: a viewer asks only once the room has
  rested 400 ms and moved 16 points or more from its last ask, so a window
  dragged to a size is one ask, at its end.

`video.size` (`VideoRpc.size`, video/rpc.ts) takes `video.paste`'s gate (a
`drive` stream the same socket opened, while he drives) and two rules more,
since that gate does not tell his devices apart:

- A phone's key is refused (`forbidden: video.size is not a phone's`), by
  what paired the key (`Principal.client`, remote-access.md). A key from
  before says nothing, and passes; the phone never sends `video.size`.
- Of his streams only the one his last input came on may size
  (`VideoRelay.sentLastInput`): another answers `{ ok: false, reason:
  'elsewhere' }`, and its Fit shows Windows in its own shape on matte. Before
  any input since he took over, any of his drive streams may; a stream the
  same holder opened again after a `resized` close stands in for the one that
  closed.

A key without `approve` is refused before any of this, and `video.*` is not
on the app bridge, so no thread can call it. The answer is the mode the guest
took, `{ ok: true, width, height, scale }` (its pixels and Windows' scale in
percent), and its streams then close `resized`; or `unsupported` from a
source with no `size` of its own (`VideoSource.size`). Every source but the
Windows VM's answers `unsupported`; `VmPicture.size` takes sizes on
virtio-gpu and answers `unsupported` on std VGA ("The Windows VM" below).
`fixed` takes one of `VIDEO_FIXED_SIZES` (1280×800, 1920×1200, 2560×1600),
the guest's own pixels.

The desktop sends `video.size` only from a drive stream with a room from
the Computers stage, full screen or the pop-out. Fit sends the whole room
in CSS points and the window's device pixel ratio. Those are the inputs
to `guestSizeFor`, along with the host's cap. The stage uses its layout's
room, full screen uses the window, and the pop-out uses its own window
above the bar. The place can pass a `GuestSizeSetting`. It defaults to Fit
and Sharp. A fixed size goes out once when he takes over, then again if
he picks a different size or detail. The host's settings will supply the
choice in a later slice.

When two places show the same drive stream, the last place opened supplies
the room until he sends input from another. The stage yields its room
while full screen covers it.

The first Fit ask waits for a frame from the drive stream and for the
room to settle. A new ticket keeps the last ask, so a reopen by itself
sends nothing. `unsupported` ends sizing for that stream. `elsewhere`
leaves the picture on matte and waits for his next input here before
asking for the current room. Errors are quiet. On success the viewer
waits for the host's `resized` close.

## The ticket

`RemoteAuth.mintStreamTicket` and `consumeStreamTicket` (remote/auth.ts): 30
seconds, single use, for one stream and one scope (`watch`, `drive`, or
`publish` for a stream another host sends in), and it names who asked: a key,
or the desktop's own socket by its connection id. A ticket for another stream
is spent by the try. A key that was revoked, lost `approve` or is not a
client's by the time the ticket is used opens nothing. A desktop's own socket
has no key to check again; what holds its stream to it is that the stream
ends when that socket closes. The key itself never rides in a URL.

## The socket

`VideoSockets` (src/main/server/video/sockets.ts) upgrades
`/video/<stream>?ticket=…` on the local server (beside `/lsp/` and `/dap/`)
and on the fixed-port listener (ahead of its `/ws` check), so it rides the
tunnel that already carries `/ws`. Binary frames, no deflate.

| Refused with | When |
|---|---|
| 400 | the request does not offer `nsl1` |
| 401 | no ticket, or one that is unknown, spent, expired, another stream's, or a key's that may no longer watch; on the listener it counts as a failed attempt for that address |
| 403 | a key's ticket on the local server, or a desktop's on the listener |
| 404 | no such stream, or a socket has already joined it |
| 429 | the address is locked out by failed attempts |

A joined socket is pinged every 30 seconds, since a still page sends nothing
and a proxy would cut an idle socket.

## The relay

`VideoRelay` (src/main/server/video/relay.ts) joins one viewer's socket to
one feed. It is a pipe and never a fan-out: each viewer has its own stream and
its own encoder, so each bitrate follows its own link.

- Feed to viewer: frames and, if the viewer asked for them, cursor shapes.
  The std VGA VM keeps its pointer in the picture, so the relay skips X
  cursor shapes on that display. The relay answers pings itself and never
  passes them to a feed.
- Viewer to feed: acks, as they came, so the encoder sees the true link.
  Input passes only on a `drive` stream while he is the driver. The relay
  learns who drives from `setDriver`, not by a read on each record. When he
  hands back, each drive stream's feed lets go of every key and button he
  holds (`release`; the feed makes the message, since a source numbers its
  connections) and is a watch stream from then on. A drive stream nobody
  joined yet is ended. Taking over opens a new drive stream; a watch stream is
  never made one in place.
- A feed that throws ends its own stream with `error`.
- A socket holding more than 8 MiB unsent is closed with `slow`.
- A stream ends when its viewer drops, when the RPC socket that asked for it
  closes, when its key is revoked (`revoked`), or when its source ends it. No
  stream is opened for a socket that closed while the source was asked.
- A stream nobody joined is let go after 35 seconds.

A feed (`VideoFeed`, video/feed.ts) is one viewer's stream at its source.
`VideoRpc` (video/rpc.ts) asks each `VideoSource` in turn; the first that
knows the thread answers. `FakeFeed` is the feed the tests drive by hand.

## Delay and frame rate

The worker sends a ping once a second on the video socket. With the Windows
VM's local engine and the box browser's (both stamp each frame on the
kernel's monotonic clock, which the host's relay reads: the source opens
with `captureClock`), the relay takes the median of the last 120
capture-to-relay samples, starting over with a new encoder generation. For a feed without a known common clock, the pong carries no
capture delay. The worker measures the socket round trip and takes the median
of the last 120 arrival-to-draw samples from frames it drew. It also counts
drawn frames over the last reporting interval, including zero on a still
picture. These readings live on the stream handle. The bar's Delay adds the
known capture time, half the socket round trip, and the draw wait. The
popover also shows Frames, Picture and Link. A viewer that has yet to draw
or hear a pong has no delay number.

`LinkHealth` marks a link poor when the 95th centile of frame lateness
reaches 120 ms over three seconds, or two `slow` closes occur within a
minute. It keeps the slow-close history across reopens and clears after
five seconds clean. The VM delay bench records cursor shapes separately
from frames, along with the socket round trip and relay capture time.

## The box

The box's browser is the first source: `src/main/server/browser/box/`.
screen-relay's engine runs beside our server as its own unmodified process
and captures the X display the box's Chromium draws on.

### The tools

`scripts/work-tools/browser.json` names one tool, `screen-relay`, for
`linux-x64` only. The installer's `build` kind
([work-formats.md](work-formats.md)) unpacks 43 Ubuntu 24.04 packages, each
pinned by sha256 from snapshot.ubuntu.com, beside the published 0.1.2 npm
package (pinned by npm's integrity), and compiles `relay-engine` there with
the host's own `g++` and `make`. No root, nothing installed on the system.

```bash
bun scripts/work-tools/install.ts --data <userData> --only screen-relay
```

| What | Where under `<userData>/work-tools/screen-relay/0.1.2/` |
|---|---|
| the engine | `pkg/relay-engine`, with a library path that follows the folder |
| x264, libwebsockets, the X client libraries | `sys/usr/lib/x86_64-linux-gnu/` |
| the X.Org server and its dummy driver | `sys/usr/lib/xorg/` |
| xclip | `sys/usr/bin/xclip` |

x264 and xclip are GPL. They, the engine and the X server run only as
separate, unmodified processes; none is linked into our code or shipped in
the app (`THIRD-PARTY-NOTICES.md`). The X server also needs what the box
already has for Xvfb (`xkbcomp`, the keyboard data, pixman and the like). A
host without them fails the probe and stays headless.

`videoToolsAt` (`box/videoSetting.ts`) reads the installer's `state.json`.
The browser is headed only when the tools are there and `work.browser.video`
is not off; both are read each time the browser starts.

### The display (`display.ts`)

A rootless `Xorg` with the dummy driver: one mode, 2560×1600 at 120 Hz.
That is the page's 1280×800 at scale 2 (`DISPLAY_SCALE`), and the browser
draws at that scale (`--force-device-scale-factor=2`), so a page still lays
out at 1280×800 CSS pixels and is sharp on a 2× screen. Chromium reads the
refresh rate when it starts, so the display is 120 Hz for the browser's
whole life and lives exactly as long as the browser does.

- The driver refuses a pixel clock above 300 MHz unless told otherwise, and
  falls back to a mode of its own. 2560×1600 at 120 Hz is 504 MHz, so the
  config says `DacSpeed 1000`. The Xorg log in `display/Xorg.log` names
  the mode it took.
- `BoxXDisplay` takes any scale (`headedScale.test.ts` runs 2 and 1.5). The
  numbers behind 2 are in "The proofs".

- It picks its own free display number (`-displayfd`).
- It takes no TCP, and a client needs the cookie: a new one for every
  server, in `<userData>/work-browser/box/display/Xauthority`, mode 0600.
- The box's own server runs under a display of its own (`xvfb-run`).
  `displayEnv` hands the browser, the engine and xclip this display's pair
  and nothing of that one.
- A server left behind by a host that was killed is ended before the next
  starts (a pid file beside the config).
- A display that will not start is not an error: the browser starts
  headless and says so in the log.
- When the host process exits, the server is ended with it.

### The window manager and the stage (`xwm.ts`, `xclient.ts`, `stage.ts`)

The engine captures the whole display, and his keys reach it as real key
presses. So what is on top of the display is what he sees, and the window
that holds the keyboard is where he types. A browser left alone gives both
away: it raises a window that is clicked, even by an agent through DevTools,
and gives it the keyboard; it opens a new window over the others; it takes a
pixel off a window as large as the screen.

So the display has a window manager of ours, `BoxWindowManager`, started
before the browser. `xclient.ts` speaks the X protocol by hand for it. It is
the one client the display asks before a top-level window is mapped, moved,
sized or restacked (`SubstructureRedirect`), and it tells the browser that it
brings windows forward (`_NET_ACTIVE_WINDOW`), so the browser asks instead of
raising and focusing a window itself. A display that cannot be managed is
stopped and the browser starts headless.

Its rules:

- **A page's window is exactly the screen**, whatever size the browser asks
  for.
- **A black curtain covers the screen**, and every window comes onto the
  screen behind it. Nothing that is not named below is ever seen. When the
  watched page closes he sees the curtain, not the next page down.
- **In front of the curtain** are only the front window (the page he
  watches), the windows let above it (a popup that page opened) and their
  dialogs. Only they get the keyboard: the one that asked last.
- **Menus, tooltips and notices** are not asked about by the display, and
  nothing on them says which window they belong to. One goes behind the
  curtain as soon as it shows, and again if the browser raises it. The one
  exception: he drives and his input reached the display in the two seconds
  before (`HIS_MENU_MS`); then it is taken for his and stays.

`BoxStage` names the windows for it, over DevTools:

- **One window per page, full screen.** The frame is the page alone: no tab
  strip and no address bar, so no full address is in a watcher's frame. Every
  page the service or the Outlook carrier makes goes through `stage.open`.
- **Which window is which.** The browser does not say which X window is a
  page's. A new page is made at a place of its own far to the right
  (`wm.expect`), and the manager sees which window shows up there. A window
  that already exists (the browser's first, a popup) is asked through
  DevTools to move to such a place; the manager sees which window asks and
  leaves it where it is. A place is in the page's units, as DevTools places
  a window; on a display at scale 2 the window shows up at twice it, and the
  manager reads the pixel back as the place (`placeAt`: the nearest place,
  so the browser's rounding at 1.5 does not matter).
- **The watched page is the front window.** `video.open` makes it so
  (`stage.watch`). A window it opens is let above it: a sign-in popup is part
  of what he watches. The browser says who opened a window even when the
  page asked for `noopener`.
- **Every other window stays behind the curtain**: a new page, a window
  another page opens, a window with no opener, the Outlook carrier's.
- **Nothing else brings a page forward.** In headed mode the service does
  not call `Page.bringToFront`, and the manager refuses the browser's own
  asks. A covered window keeps painting
  (`--disable-backgrounding-occluded-windows`), and focus emulation keeps it
  acting focused for keys sent through DevTools.
- **While he drives**, the page's window leaves full screen, so the
  browser's own toolbar shows inside the picture (87 of the page's 800 lines), with
  the page's address. A window that page opens for him is left as the
  browser made it. The page returns to full screen when he hands back.
- **The picture ends** when the watched page closes, and when it, a tab of
  its window or a window it opened goes to an address `closedToAgents`
  names (`stage.onEnd`).

A Chrome for Testing build draws a bar in every window that says so, full
screen too. `--test-type=gpu` is the one switch found to leave it out (a bare
`--test-type` does not in Chromium 156), so only such a build gets it.

The browser's "To exit full screen, press and hold Esc" notice is one of the
notices that go behind the curtain: it is never in the picture.

### The agent sees the page in its own units

The display has twice the page's pixels; the agent never sees that.

- A screenshot (`capture.screenshot`, an observation's picture) divides
  `Page.captureScreenshot`'s clip scale by the display's, so the picture
  is 1280×800 at most (under `maxEdge`, 1568 by default), and its width
  and height say so.
- `initialize` answers one display of 1280×800 points at scale 2.
- The 4 fps picture answers the size its frames really have: the page's
  device pixels, cut down to `maxEdge`.

### The headed profile (`chromium.ts` `headedPrefs`)

Written into the profile before a headed start. A headless browser shows
none of this, so it is left as it was.

- No password is offered to be saved and none is filled, so one he types
  while he drives is never kept for the agent to submit. No address or card
  is saved or filled.
- Every permission a page can ask for is refused without a prompt
  (`HEADED_BLOCKED`).
- A file chooser is handed to DevTools and never drawn
  (`Page.setInterceptFileChooserDialog`).
- A download lands in `<userData>/work-browser/box/downloads` with no
  dialog. Headless, downloads go where they went before.
- No sign-in to the browser itself, no translate bubble, and no offer to
  restore pages after a kill.

### The engine (`engine.ts`, `engineFeed.ts`)

The published 0.1.2 engine takes one WebSocket client. So `BoxEngines` runs
one engine for each viewer, four at most. Each has its own encoder, whose
bitrate follows that viewer's own link, and the relay stays a pipe.

- An engine starts when a viewer needs one and none is free. It stops 60
  seconds after its viewer left; a viewer who comes in that time takes it
  warm. A still page costs an engine nothing: it captures by damage.
- Flags: `--backend x11 --bind 127.0.0.1 --port <free> --fps 120
  --bitrate-min 1M --bitrate-start 8M --bitrate-max 20M --token-file <file>
  --behind-tls-proxy --viewer-dir <folder>`. The token is 64 hex characters
  in a 0600 file under `<userData>/work-browser/box/engine/`, never on a
  command line.
- A watcher's feed is the engine's `/stream?view=1`, which owns no input. A
  driver's is the plain `/stream`, on an engine of its own. The token is
  offered as the `bearer.` subprotocol, never in the address.
- The engine drops a connection that sends it anything it does not expect.
  The feed passes only an ack of 20 or 24 bytes and an input of 36, each
  with the connection's own number.
- The engine's SPS carries the bitstream restriction with no frame
  reordered (`videoLive.test.ts` reads it with `spsReorder`). That matters:
  a hardware decoder holds its output for a stream that does not say so, a
  viewer that draws nothing acks nothing, and the stream dies. The Mac's
  encoder did not say it; its service rewrites the SPS (§30).
- The engine closes a stream after three seconds with no ack. The feed says
  `slow`, and the viewer opens another. An engine that exits says `error`.
  After a crash the next start waits, twice as long each time up to 30 s.

### `video.open` on the box (`video.ts`)

- **A stream belongs to a page, not to a session.** Take over stops the
  agent's computer session. The service says which page each session last
  used (`onPage`), and the box keeps it by thread and by pane, so a stream
  of that pane goes on after the session stopped.
- **The stream is the display's own pixels**: 2560×1600, whatever the
  viewer asks (the size its window manager reads off the display).
- **One page in video at a time.** A caller that asks with `take` gets the
  display; the page that lost it closes with `moved`. Without `take` the
  answer is `busy`. `busy` is also the answer when four engines have
  viewers. Opens are decided one at a time, and a page loses the display
  only once the taker has an engine in hand.
- **Refusals:** `off` when the setting is off, `no-tools` when the tools are
  not installed, `unsupported` when the display or the engine did not
  start, `refused` for a page at a closed address.
- **A held act ends the live picture** of its pane with `held`, since what
  he judges is the kept picture. A page he drives himself is still shown.
- **A viewer counts as use** of the browser for the idle stop, for two
  hours at most, as driving does.
- **A row is kept for a pane he drives** (`driver: 'owner'` on
  `ComputerSessionRow`), since its session is stopped. Stop does nothing on
  it; Hand back ends it.
- **Driving.** `computer.drive` tells the box (`boxDriveChanged`, which resolves once the relay has the new driver): the
  page's window shows the toolbar when it is the page on the display, and
  the relay passes his input on a `drive` stream. At hand back the feed lets
  go of every key he holds, the page returns to full screen, and his stream
  is a watch stream.
- **Paste** (`video.paste`). The text goes to xclip on its stdin and is put
  on the display's clipboard, then Ctrl+V is pressed, unless he handed back
  meanwhile. The clipboard is emptied 1.5 seconds later, and at once when he
  hands back, so nothing he pasted is there for an agent to paste again. At
  hand back an empty xclip also takes the clipboard from the browser and is
  ended a moment after, so what he copied in the page is gone too.

## The viewer

`src/renderer/src/lib/video/`, loaded as a chunk of its own when a stream is
first wanted; nothing of it is in the first paint.

- **A worker** (`video.worker.ts` on `StreamPlayer`, player.ts) owns each
  stream's socket and a WebCodecs `VideoDecoder`, and draws each frame on
  every canvas the window handed over (`transferControlToOffscreen`). The
  decoder callback draws a due frame right away. React work stays on the
  window's thread. The decoder is configured from the first keyframe's SPS
  (`h264Codec`), for low latency.
- **Pacing** (pacing.ts, ported from screen-relay's viewer with its notice):
  the hold covers the 95th percentile of recent arrival jitter. It caps at
  24 ms while driving and 100 ms while watching. Held drive frames get a
  timer for their deadline. Held watch frames check the worker's refresh
  clock. The presenter can pass over frames when the queue grows.
- **Acks.** Every frame is acked in the order it came, drawn or passed
  over, with how long it waited in the viewer. Closing a stream acks what
  still waits.
- **What breaks a stream**: a gap in the sequence, a generation that does
  not start with a keyframe numbered 1, bytes that are no frame, a decoder
  error, no first frame within five seconds, a decoder that says nothing
  for five seconds.
- **One stream per host and thread in a window** (`VideoStreams`,
  streams.ts). The browser canvas, the Computer section, a Computers tile
  and the full view each put a canvas on the same stream; the host runs
  one encoder. A stream closes 1.5 seconds after its last place has gone; a
  whole screen's at once (`lingerOf`: a place that asks again in the same task
  keeps it), so a pick away from a screen in Screens ends its capture and its
  sign on that computer without waiting, and three quick picks never hold
  three (scripts/perf/budgets.ts P06).
  A place asks for the long edge it shows the picture at: in the thread right
  panel by its measured width alone (less `inset`), and in places with a
  picture `room` (stage, pop-out, full window) by the fitted picture's own
  width or height once a frame is known, in the live device pixels of the
  window the picture is in (`pixelRatioOf` + `watchPixelRatio`, reading from
  the always-mounted `measure` element so pop-outs on a 2× display ask in
  their own pixels). On a resize it asks again 500 ms (`REGROW_QUIET_MS`)
  after it grows past 5% larger (`REGROW = 1.05`) or shrinks below six tenths
  (`nextEdge`). The stream takes the largest ask of its places: it is opened
  again make-before-break, larger, as soon as one grows past 5% (recognizing
  2 px even alignment in `heldDown`), and smaller once every place has stayed
  below six tenths for five seconds (`SHRINK_QUIET_MS`), so a pop-out left
  alone does not hold a 4K stream open. Either only when the edge is what
  held the picture down (a Mac's window; the box's page is 2560 wide whatever
  is asked).
- **A hidden window watches nothing.** The Computers page, the Computer
  section and the browser canvas (work/browser/BrowserCanvas.tsx) put their
  place only while the document is visible (`useDocumentVisible`): a hidden
  or minimized window closes the stream 1.5 seconds later, so the box's
  engine stops encoding, the worker stops decoding, and the box browser no
  longer counts the viewer as use. Shown again, the stream opens once, a
  skeleton until its first frame. A held submit's still is the hold's own
  picture, never a stream, hidden or not. The pop-out runs whatever the
  main window does.
- **The host's link comes back** (a box restart, his link to the box cut and
  mended): a stream that gave way to the picture or ended while it was down
  is asked for again at the link's open (`useComputerVideo`), as a place shown
  again is. On the Computers page a picture whose host's link has been down
  past its grace (`useHostHeld`, the rule the bar's held presses keep)
  asks for no stream at all and shows the waiting box, "Reconnecting to …", at
  the picture's own size (`pictureFrame`), never "The preview stopped" with
  Retry; a shorter drop keeps the picture and its stream as they were.
- **Nothing driven, said only when known** (`computersState` in
  ComputersView.tsx, the phone's `ComputersState`): while a connected computer
  has not answered its first `computer.sessions` read the page draws one bone
  in the stage's shape; with every computer away it says "Not connected to
  the box"; idle, "Nothing is being driven", its line naming any computer away
  ("Not connected to Studio.") in place of the usual one. A failed read counts
  as an answer with none in use (lib/computerSessions.ts), so the wait ends.
- **A closed stream** (`afterClose`, messages.ts). When drive frames arrive
  at least 250 ms behind the recent low offset between the capture and
  viewer clocks for 500 ms, the viewer drops the queue and reopens at once
  with a fresh ticket and keyframe. The last frame stays on the canvas.
  A `resized` close (4108) also opens at once with a fresh ticket and
  keeps that frame on the canvas. It leaves the retry count as it was.
  A drop that named no reason, `slow`, a decoder that failed or stalled: opened again with a
  fresh ticket after 0.5, 1, 2, 4 and 4 seconds, the last frame staying on
  the canvas, then the 4 fps picture. A frame drawn in between starts the
  count again. `moved`, `busy` and `held` give way to the picture at once
  and are never opened again by themselves; `ended`, `revoked`, `error` and
  `permission` read as the preview's own ends ("The preview stopped", with
  Retry for `error`; the Screen Recording line): on the Computers stage a
  plate over the last picture with Retry as its press (`stoppedPlate`,
  ComputersView.tsx), in full screen and the pop-out a line with Retry. A
  machine that cannot decode the stream asks for no video again in that
  window. A whole screen has no picture to give way to: its refusals keep
  their reason, and every way to the picture is "stopped" with Retry ("A
  whole screen", "No picture to give way to").
- **`useLiveStream`** (surfaces/threads/computer/Viewport.tsx) is video
  first (`useComputerVideo`, lib/computerVideo.ts) and the preview when
  video gives way: `video.open` refused or unknown to the host, no
  `VideoDecoder`, the retries spent, the display gone to another page. It
  speaks the preview's own states, so every place that shows a live
  picture shows video with nothing changed around it. The two have a
  canvas each, since one handed to the worker takes no other drawing. A
  place shown again asks for video again.
- **`take`.** The canvas, the Computer section and the full view are the
  thread on screen and ask with `take`. A Computers tile does not.
- **Sharp.** The canvas holds the stream's own pixels. Its box is as wide
  as its column and no wider than those pixels on this screen
  (`sharpWidth`). The Computers page's stage, full screen and the pop-out
  size it by one rule, `fitStage` (lib/stageLayout.ts), told what the
  picture is (`pictureKind`): a whole computer's screen (a `vm:` source)
  fills its room in its shape, with no cap, since it is the computer and
  full screen is that screen on his; a window's picture (a Mac's, a PC's,
  the box's page) is drawn as large as its room allows but never past two
  to one, so a small window stays small, and grown past the stream's own
  pixels it is drawn at a whole scale (1:1, 2:1) when that costs at most a
  fifth of the width (`SNAP_KEEPS`): a 1280×800 window in a room 1400 wide
  on a 1x screen is 1280 wide and sharp. Drawn at a whole number of screen
  pixels to each of the stream's, two or more (2:1, 3:1), the canvas is
  `image-rendering: pixelated` (`drawnPixelated`, `PIXELATED` in
  Viewport.tsx): each pixel doubled crisp, as a plain display shows it; at
  any other scale it stays smooth. The VM's 1280×800 in full screen is
  2880×1800 points on the ASUS (3200×1800, 4.5:1, smooth) and 1728×1080 on
  the MacBook (1728×1117, 2.7:1, smooth); a 1280×800 window's picture on
  either stops at 1280×800, 2:1 and pixelated
  (.temp-code/plans/vm-screen/proofs/M1/proof.md). A narrower column scales
  the picture down, whole.
- **Full screen** (surfaces/threads/computer/FullWindow.tsx, its own chunk;
  lib/fullWindow.ts; main's fullScreen.ts). It keeps the keyboard
  (`useFocusScope`): focus enters as it opens, Tab goes round its own
  controls (the away bar's too, which focus calls back), never to the app
  behind, and focus returns to its opener as it closes. The window itself goes full
  screen: the page asks `window:fullScreen { on }`, main answers whether it
  was full before and pushes `window:fullScreenChanged { on, popOut }`. On a
  Mac it is `setSimpleFullScreen`, as the slideshow's (present.ts): this
  Space, at once, no menu bar dropping in over the top edge; elsewhere
  `setFullScreen`. A window full before (his green button) is left full when
  full screen closes; a window that leaves full screen some other way closes
  it; a window that closes leaves full screen first. ⌃⌘F (F11 off a Mac) is
  caught in main's `before-input-event`, so a picture that holds the
  keyboard never takes it: in the main window it runs the page's
  `full_screen` command (View → Enter Full Screen, a `pageKey` row: Exit
  Full Screen while open, grey with nothing to fill), which leaves full
  screen or takes the computer the Computers page offers (its stage's live
  picture, `offerFullScreen`) into it; in the pop-out main toggles the
  pop-out's own full screen. The picture fills the display on `matte` with
  no inset; the computer's bar floats over the top edge's middle, hidden until
  the pointer rests there 250 ms or he presses ⌃⌥ (`useFloatingBar`). A press
  (the stage's picture, Full screen) grows the picture from where it was by
  `transform` over `--dur-slow` on `--ease-out` once the window fills the
  display (`growFrom`; reduced motion: a fade over `--dur-fast`); a key's
  entry has no motion.
- **Counts.** The worker says how many frames it drew and at what rate
  four times a second; they go to the box's `data-frames` and `data-fps`
  by hand, for the proofs. Nothing on screen shows them.
- **The click ring.** A `computer-click` push whose `preview` is the
  stream's id rings the picture as a preview's does. No source sends one
  for a video stream yet (the box's browser never did for its picture).

### The pop-out

The pop-out (surfaces/threads/computer/PopOut.tsx) is a child window the
main window opens with `window.open('about:blank', 'tc-popout')`; main's
open handler lets that one frame name through as a frameless, floating
panel with none of the main window's preload or slot argument
(src/main/popOut.ts), shown without taking focus, on every Space, closed
with its main window, its place and size kept in the window state file,
its shape held to the picture's by `popout:shape` (`setAspectRatio` with
the 36px bar as extra). The page portals into it and hands its canvas to
the main window's own video worker: one stream for every place, as
everywhere. Input, the pixel ratio and the tips are bound to the child's
own window (`attachInput` listens for `blur` on the picture's window;
`pixelRatioOf`; `TooltipContainerProvider`). Its picture is fitted to the
room above the bar by `fitStage` as the stage's is. ⌃⌘F takes it full
screen on its own display (main's `before-input-event` on the child; on a
Mac `setSimpleFullScreen`, elsewhere `setFullScreen` after
`setFullScreenable(true)`, since it is made with `fullscreenable: false`),
and the page draws it on `matte` while main says it is.

Proven on the Mac on an isolated dev instance (2026-11-20, A6,
scripts/popout-proof.ts, a worker drawing on `requestAnimationFrame` as
the video worker does): the pop-out drew 143 frames a second with the main
window minimized and 144 with a Finder window over the main window; it did
not take focus when it opened; the child has no preload and no slot. The
main window's own frame clock stopping does not stop the pop-out's: the
worker draws on the frame clock of the canvas it was handed. Not run: the
main window on another Space (that display has one desktop), and a picture
of the pop-out drawn above a covering window (the window list put Finder
ahead of it; no screenshot was taken).

## A window on a Mac or a PC

`src/main/server/computer/videoFeed.ts` (`ComputerVideo`, a `VideoSource`;
`ServiceVideoFeed`). The service side is docs/computer-protocol.md §30.

- **Which window.** `video.open` names a thread; the stream is of the
  window that thread's session last read (`previewTarget`), as the 4 fps
  preview's is.
- **For this machine's own desktop** the service is asked in `quality` mode
  at the window's own pixels (up to 3840 on the long edge). A viewer
  elsewhere is refused here: `off` while the switch is off, else
  `unsupported`, since a person's windows leave the machine only by the
  publish leg below.
- **Refusals.** `unsupported` when the service has no `video` feature or no
  bytes pipe (an older build, or a Windows service whose named pipe did not
  join), `permission` when Screen Recording is off.
- **Before the viewer joins.** The service sends as soon as it is asked,
  which is before the viewer's socket has joined and may be before its own
  answer has named the stream. Those frames are kept (the service sends no
  more than its window of them) and passed on when the socket joins, the
  keyframe first.
- **Following the session.** When the thread reads another window the feed
  stops the service's stream and starts one for the new window under the
  same socket. The service numbers generations within each of its streams;
  a viewer takes them in rising order only, so the feed numbers them itself
  and writes its own number into each frame and the service's back into
  each ack. An ack of a window the stream has left is dropped.
- **Ends.** `ended` when the window closes or the session is gone,
  `permission` when Screen Recording goes off, `error` when the service
  fails or is restarted (the viewer opens again). The feed hears its
  stream end from the first ask on, so a viewer that joins after the end
  (the service ends a stream nobody acks within three seconds) is told at
  once.
- **One run of the service.** A feed starts, acks and stops on the
  connection its stream was started on, and ends when that process exits.
  Each run numbers its streams from 1, so a word sent to a later run would
  land on another viewer's stream.
- **The click ring.** A `capture/click` whose `stream` is the video
  stream's number goes to the asking socket as `computer-click` under the
  viewer's own stream id.

## From his other devices

A Mac's or a PC's windows are watched from elsewhere only through the host
that machine dials, and only while the watch rule ("Who may watch") and
"Let my other devices watch" (`computer.video.remote`) at that machine
admit the viewer.

1. The viewer (the phone, another desktop) asks the box `video.open`.
2. The box asks the machine over the peer link: `video.publish { key,
   publish, ticket, maxEdge, viewer, viewerName }` (`src/shared/contract-videopublish.ts`). The
   ticket is a stream ticket of scope `publish`, single use, 30 seconds.
3. The machine asks the watch rule with its switch, checks that it has saved the asking host,
   opens its own window source in `budget` mode at 2560 at most for desktop viewers (1280 and
   8 Mbit/s for phones), and dials
   that host's `/video-publish/<publish>?ticket=…` (subprotocol `nsl1`). It
   sends frames up the socket and takes the viewer's acks down it
   (`video/publisher.ts`, `VideoPublisher`). It answers the box with the
   picture's size, or the refusal.
4. On the box the socket feeds a `PublishedFeed` (`video/published.ts`),
   which the relay treats as any feed. A machine that does not dial in
   within ten seconds leaves no stream waiting.

Which sessions the box asks a machine for:

- **A box thread that drives the Mac** (`VideoPublishing.open`): the
  machine is the thread's Mac (`macPeerOf`), the key
  `macComputerKey(box, thread)`. This source is asked after every other
  (`addSource(…, 'last')`), so a thread whose page the box shows itself is
  never asked of another host.
- **A phone relayed to the Mac** (`HostRelay`, `video` in its deps): the
  phone's socket is the box's, so `video.open` and `video.close` on a lane
  are answered by the box and never cross; the machine is the lane's host
  and the key the thread's own id. The stream's socket is the box's too.

What ends a published stream: the viewer's socket closing (the box closes
the publish socket, the machine stops its capture), the viewer's key being
revoked, the machine's own end (its close code carries the reason to the
viewer), and the switch turned off, which closes every stream the machine
is publishing at once (`closeAll`).

## A whole screen

A Mac's whole display or a PC's primary monitor, watched and driven from
another of his computers (plan t4GVIlDpPqu2 lane F1, the Mac; plan
CX-KHTVYn5-u "See any machine" and lane S2, the PC). One key a machine,
`screen:<envId>` (`src/shared/video/screen.ts`), never a thread: the plumbing
that started from a thread takes a machine's key for any platform, and the
host side is the same for both (`computer/screenVideo.ts`); only the service
under it differs (tc-computer on a Mac, tc-computer.exe on a PC).

- **On the phone** a tile a computer in the Computers list, and Take over
  after Face ID ("The phone", "A whole screen").
- **On his pick.** Screens lists every Mac and PC this window may ask to
  watch (`screenMachines`, lib/screenMachines.ts: a desktop, never this
  window's own computer, a lane its key may `video.open` on, and the watch
  rule's own `mayAskToWatch` by the box's binding, so never a given or managed
  one), one row each with no picture (surfaces/computers/ScreenList.tsx). A
  press on a row puts that screen on the stage and remembers it, per window,
  in `docket.computers.stage` (`pickRow`, `pickScreen`; the old asked list,
  `docket.computers.screens`, is read once and moved over). Overview's Show
  screen asks the same rule (`screenMachine`) and picks it there. Its tile is
  made in the window (`screenTile`; lib/computerTiles.ts `useComputers`, kept out of the first paint, makes one for every listed
  computer; no host lists a row for it), and only the stage mounts its
  picture, so only the staged screen asks for a stream. Its bar is the Mac's
  name, "Whole screen", Take over and Stop watching, which clears the pick:
  the stage says "Pick a computer" and the stream closes.
- **The way it goes.** The tile's entry is drawable (`screenTile` gives it
  `previewable`, `previewHost` the computer, `previewKey` its screen key), so
  `useComputerVideo` asks the box on the lane relayed to that Mac,
  `video.open { threadId: key, computer: key }`. Before 2026-12-17 the entry
  was not drawable and no screen tile ever sent the ask
  (`lib/computerVideo.screen.dom.test.tsx` failed until it was). The box asks the Mac by
  the publish leg (`video/screenWheel.ts` `open`, `VideoPublishing.from`), and
  the Mac's `ScreenVideo` (`computer/screenVideo.ts`) starts
  `capture.screen.start` on its service: the main display, the pointer drawn
  in (docs/computer-protocol.md §30 "A whole screen"). A screen is asked only
  of the machine it is, and only by the publish leg: a Mac never watches its
  own screen.
- **Who may.** S1's watch rule, as for a window: the box asks
  `mayAskToWatch` with the Mac's kind, the Mac asks `mayWatchShown` with its
  own switch. The sign on the Mac says "MacBook Pro is watching", and
  "MacBook Pro is driving" while his Take over holds (`VideoWatcher.screen`,
  `driving`). His Stop there ends every stream and the Take over with them.
- **Size & sharpness.** Desktop whole screens and published windows stream at
  the viewer's real device pixel size up to 2,560 on the long edge by default
  (`SCREEN_EDGE`, `VIDEO_LINK_EDGE`; the window asks by `screenAskEdge`, the
  box caps by `screenEdge`, the service honours it in `budget`), staying inside
  H.264 High Level 5.2 without a "Sharper" toggle. Local desktop windows stay
  up to 3,840 in `quality` mode (`VIDEO_MAX_EDGE`). Phone viewers keep their
  existing caps (`SCREEN_PHONE_EDGE` 1,920 for screens, `VIDEO_PHONE_LINK_EDGE`
  1,280 and `VIDEO_PHONE_BITRATE` 8 Mbit/s for windows). Mac and Windows
  services keep the 1 Mbit/s floor and 8 Mbit/s start in `budget` while raising
  ceilings for fast links (1/8/40 Mbit/s in `budget`, 32 Mbit/s in `quality`);
  box browser (`1/8/20`) and Windows VM (`1/8/20`, `1/12/40` past 2560×1600)
  engine tunes stay at baseline. Once motion stops for 150 ms (`sharpenAfterMs`),
  the Mac and Windows services refine stopped text with P-frames at up to 1.5×
  the flow's target bitrate (never forcing an IDR that would stall motion
  resume).
- **Take over.** `computer.drive { computer: 'screen:<envId>' }` on that lane
  is the box's (`RelayServer`'s `video` hook takes it): the box asks the Mac
  `video.drive` (`ScreenWheel`, with internal retries on transient peer drops
  never on policy refusals) and only once it says yes lets his input through
  (the relay's `setDriver` on the group `screen:<envId>`). The
  Mac judges it alone (`ScreenDrive`): the watch rule, then its lock, then
  whether he is using it now, the 120 s idle rule (`HERE_IDLE_MS`), unless he
  turned on "Allow Take over while I'm using it" there
  (`computer.screen.takeover`, `screenTakeover` in the computer settings).
  The window runs Take over through a predictable state machine
  (`lib/takeOver.ts`, `runTakeOver`): it cancels any pending auto-hand-back
  (`driveHold`), retries transient RPC/peer failures internally within a
  12-second budget (`TAKE_OVER_TIMEOUT_MS`), waits for host confirmation and
  the drive stream (`VideoStreams.waitForDrive`), and rolls back cleanly with
  one plain reason on failure — never silently reverting to Take over.
  A drive stream the host refuses ends the press only on a whole screen; any
  other computer gives way to its picture, which still takes his input. An
  entry no place will turn to drive (it lingers after its last place left, or
  only the thread's Computer section holds it, which watches) is not waited
  for. His Hand back while a press is still in flight ends that press with no
  words and no rollback of its own (`cancelTakeOver`).
  For every computer kind (whole screen, Windows VM, box browser), a refusal
  or failure is said where he looks: the bar puts it in its line's
  place, in foreground, until his next press, a Take over that holds, or two
  minutes (`setScreenRefused`, lib/screens.ts; `useTakeOverState`, lib/takeOver.ts; `screenDriveLine`,
  src/shared/video/screen.ts). The in-use refusal reads "In use. Try again
  after 2 idle minutes, or allow Take over in Settings there", an older
  computer's words too; any other is the computer's own sentence. No toast
  says it again; the pop-out, whose bar has no line, keeps the toast with the
  computer's whole sentence (`screenDriveRefusal`). The switch is local-only
  (`computer.settings.set`), so the words name where it is rather than offer
  a press. The list's row already says "In use" before the press (the `here`
  fact); the window cannot see the far switch, so Take over is never held
  ahead of the answer. Once it holds, a
  screen stream opened with `drive` takes input (`VideoPublishArgs.drive`,
  the answer's `drive`); his input goes viewer → box relay →
  `PublishedFeed.input` → the publish socket → `ServiceVideoFeed.input` → the
  bytes pipe, where the service posts it at the HID tap. On a Mac's screen ⌘
  is ⌘ (`drivenScreen` `mac`, `macKeyDown`): in the window ⌘C, ⌘X, ⌘A, ⌘Z
  and ⌘V cross as ⌘ chords, in full screen every chord but the Mac's own.
  ⌘V pastes the far Mac's own clipboard; his text is not carried.
- **Hand back.** Picking another row in Screens hands it back 1.5 s later
  (`HAND_BACK_AFTER_MS`): the stage alone holds his drive (`Stage`'s
  `useDriveHold`, surfaces/ComputersView.tsx), and a pick back within the
  moment keeps it. The box lets go first (every key and button he holds goes
  up), then tells the Mac. The Take over also ends with the switch turned
  off, his Stop on the Mac, and five seconds after the last screen stream
  goes (`SCREEN_DRIVE_GRACE_MS`), so a window that closed never leaves the Mac
  driven. Taking over cancels any stale grace timer from an earlier stream,
  and a screen stream still opening holds it as a live one does
  (`VideoPublisher` `screensOpening`). The viewer swaps its watch stream for a
  drive stream make-before-break (`VideoStreams.open` tags worker events with
  `openId`, keeps the old stream alive until the new `video.open` answers, and
  only closes the old stream after handing off to the new `openId`), so a
  closing watch stream's `ended` (4100) close never races and kills an
  in-flight drive open or silently drops Take over. `useComputerVideo` updates
  `drive`/`edge`/`take` in place (`StreamHandle.update`) without tearing down
  or re-transferring the canvas. A screen has no host row that says who drives it, so the window
  keeps it (`setScreenDriving`) and drops it when the Take over ends
  elsewhere: when the screen's stream ends (his Stop there closes it with
  `ended`), and when a stream asked with `drive` opens only to watch, which
  `video.open`'s answer says (`drive: false`, sent only to an ask with
  `drive`; lib/video/streams.ts `dropScreenDrive`). Then the bar's "You are
  driving" goes and Take over is back; after a drive ask that opened to watch
  the bar's line says "The Take over ended there" (`SCREEN_DRIVE_ENDED`). While it holds the Mac says he is not at it (`here` false), since
  the picture's input is his from elsewhere.
- **No picture to give way to.** A screen never runs the 4 fps preview
  (`useLiveStream` asks it for nothing on a screen key). A refused
  `video.open` keeps its reason (`StreamView` `face: 'refused'`, then
  `PreviewState` `{ status: 'ended', reason: 'refused', refused }`), and the
  stage's plate says it in `screenRefusedWords` (src/shared/video/screen.ts),
  with no Retry: `unsupported` "Mac mini can't show its screen", "Update
  Docket there"; `permission` "Screen Recording is off on Mac mini", "Turn it
  on for Docket in System Settings there"; `off` and `refused` "Mac mini
  doesn't let this computer watch its screen", "Change it on Mac mini, in
  Settings, Computer use". `unsupported` alone has a press, Open Updates (the
  Computers place's Updates view), since only a newer Docket there changes the
  answer. Full screen and the pop-out say "This screen can't
  be shown here" (`ENDED_WORDS.refused`). Where another stream would give way
  to the picture (the host does not know the call, no link, the retries
  spent, `moved`, `busy`, `held`) a screen's stopped, with Retry; a window
  that cannot decode video says "The preview stopped".
- **Locked.** A Mac or a PC at its lock screen (the box's presence says
  `locked`, from Electron's `lock-screen` on both) is one "Locked" plate, no
  stream asked and no Take over: nothing there unlocks from the picture.
- **Offline, asleep, signed out.** Read from the computer's one state
  (`useHostState`, src/shared/hostState.ts) before any ask: offline is
  "Offline", "Since 9:14 AM" where the time is known (or the state's sentence
  when this computer has no network or another machine answers); asleep is
  "Asleep"; a refused key is "Mac mini no longer lets this computer in". Each
  is a plate on the bare box (ComputersView.tsx `screenAwayPlate`), no stream
  asked, no press, and the bar offers no Take over (lib/screens.ts
  `screenCannotShow`). A link being tried again keeps the lost plate,
  "Reconnecting to Mac mini…", "Try 2 of 5", then "The picture stopped" with
  Retry.
- **Stopped there.** A screen's stream that ends for any reason but a refusal
  (his Stop on the sign, the capture gone) is "The picture stopped" with
  Retry, which asks again.
- **The threads give way.** As the Windows VM's Take over does, his takes the
  screen from the threads on that computer: `ScreenDrive` stops every
  computer session there when it holds, refuses each thread's computer call
  while it holds (`screenDrivenLine`, through run.ts `configureScreenDriven`
  beside the Work panes' gate), and at Hand back tells each thread it turned
  away that the screen is free (`screenFreeNotice`, an app notice).

### A PC's whole screen (lane S2)

- **The picture.** tc-computer.exe captures the primary monitor with
  Windows.Graphics.Capture (`CreateForMonitor`), the pointer drawn in and
  Windows' yellow border kept on: the border is the sign at the PC that its
  screen is being captured, beside S1's line in Docket's window. Windows
  sends no frame of a still desktop, so the first picture is the monitor
  through GDI (`grab_monitor`) until the capture's first frame comes.
- **Its cost.** Each frame is read into a buffer used again and made into
  NV12 in bands on up to four threads; a still window's repeats reuse the
  NV12 already made, and a frame after a rest with the same pixels as the
  last is dropped, as on a Mac (docs/computer-protocol.md §30, "The Windows
  service"). A stream's closing line counts `converted=`, the pictures made
  into NV12, beside `frames=`: in the rig's `--screen` run of 2026-12-10,
  after the change, `frames=22 … converted=11`, every check passed.
- **His input.** The input records go down the named bytes pipe as on a Mac.
  The service maps each key by its HID code to the PC keyboard's scan code
  (`pc_key`, src/video/screen.rs), so the PC's own layout reads it; text goes
  as UTF-16 units; the pointer is absolute over the virtual desktop. It posts
  with `SendInput` on a thread of its own, untagged, so the PC's person watch
  takes it for the person at the PC and a thread there gives way. A stream's
  end and release all let go of every key and button it holds, modifiers
  last.
- **His keys.** In the picture a PC's screen is driven as the VM is
  (`drivenScreen(key, 'win32')` is `pc`, `tileScreen` in lib/computers.ts):
  from a Mac ⌘ is Ctrl and in full screen ⌘ alone is the Windows key, and
  every Ctrl chord is the PC's. The paste differs: no host carries his text
  to a PC's screen, so ⌘V and Ctrl+V go as Ctrl+V and paste the PC's own
  clipboard.
- **The secure desktop.** A UAC prompt, Ctrl+Alt+Del and the lock screen are
  on Windows' secure desktop, which no capture reaches and no input types
  into. While it is up (the service asks every 250 ms, `secure_desktop`) the
  stream shows a plate: the last picture dimmed to a quarter with a padlock
  in the middle (`secure_plate`), given to each stream once, a stream that
  joins meanwhile included, and the capture's frames are dropped until it
  goes. The lock screen also turns the tile into the "Locked" plate above.
- **Proved** in the rig on 2026-12-10 by `bun scripts/e2e-computer-win.ts
  --screen` (Windows 11 at 1280×800, no GPU): the picture 1280×800, a click
  landing on its pixel in a form, b, Shift+B and é typed, the wheel, a
  stream's end letting go of a held Shift, the lock shown as the plate, and
  the capture "wgc of the screen … with the border" with the software
  encoder. The proof's own reads of the guest must not hold its event loop,
  or its acks stop and the streams end (`no ack for 3 s`).

## Driving

Two computers take his input: the box's browser and the Windows VM ("The
Windows VM" below). He presses Take over (`computer.drive {computer:
'browser:<pane>' | 'vm:windows', driver: 'owner'}`), on the desktop or on the
phone's full screen ("The phone" below), and from then on:

- **The stream.** A place that drives asks `video.open` with `drive`. The
  host gives a `drive` stream only while he is the driver; a watch stream
  is never turned into one, so the window's streams swap make-before-break to
  a new drive stream at each take over (streams.ts, `openId`-tagged worker
  messages). `driveComputer` bounds stopping an in-flight agent session
  (`DRIVE_STOP_WAIT_MS = 2 s`) after claiming the wheel synchronously and
  `ComputerRpc.flush()` pushes the new `driver: 'owner'` row immediately
  without waiting for the 250 ms push coalescer. `EngineFeed.close` waits
  for the engine's WebSocket to close (up to 150 ms) before releasing its
  single-client engine lease, and `VideoPublishing.from` retries transient
  peer publish failures once rather than reporting them as `unsupported`.
  The Computer section and a Computers tile show the page he drives and take
  no input; the browser canvas, the full view and the phone's full screen do.
- **The picture is his keyboard and pointer** (`useDrivingInput`,
  Viewport.tsx): its box takes focus on a click and wears the focus ring
  for as long as it holds the keyboard (`focus-ring-held`); a click outside
  lets go, and so does the window losing focus. Nothing is sent before a
  frame is on screen.
- **What is sent** (`VideoInput`, videoInput.ts, with screen-relay's key
  table and its notice): the pointer as shares of the picture, the three
  buttons, the wheel in whole notches, and keys by their place on the
  keyboard (HID usage codes), each with the buttons and modifiers held.
  Letting go sends one release-all.
- **Pointer motion.** The desktop listens for `pointerrawupdate` where
  supported and takes the latest coalesced sample. It sends the first move
  at once and leaves at least 4 ms between moves (250 per second). The most
  recent waiting position goes out when the next slot opens, even if the
  pointer stops. A button follows the move before it. Losing input focus
  clears pending input and releases what the far side may still hold.
  Browsers without raw updates use `pointermove`.
- **Pointer shape.** When the engine sends a hardware cursor shape, the
  desktop applies it as the picture's local CSS cursor. It scales the
  bitmap to whole device pixels and scales the hotspot with the picture.
  Until the first shape, and for a shape over 128 CSS pixels, the driver
  sees the local arrow. An empty or fully clear shape hides it. With std
  VGA, Windows still draws its pointer in the picture.
- **What watchers see.** A thread's Windows clicks send the same
  `computer-click` push as a Mac window. Each live watcher draws a ring
  at the click's point on the VM's desktop. While he drives, a watcher
  sees no pointer when Windows sends the hardware shape apart from the
  picture. This includes the phone.
- **A Mac's Command key** never crosses. ⌘C, ⌘X, ⌘A and ⌘Z go to the page
  as the Ctrl chords; every other ⌘ chord stays the app's. The Control key
  is Ctrl there. Full screen has its own map ("The keyboard in full
  screen" below); this one is the window's.
- **Paste** (⌘V, or Ctrl+V elsewhere) is his clipboard's text handed to
  `video.paste`, never typed and never the far clipboard's own.
- **Copy out of the VM**: a copy or cut chord sent to the Windows VM
  (Ctrl+C, Ctrl+X, or ⌘C, ⌘X on a Mac) is followed 300 ms later
  (`COPY_SETTLE_MS`) by `video.copy`, and its text goes on his clipboard.
  Only text comes back.
- **No stuck keys**: the box lets go of everything he holds when a drive
  stream ends under him (his link cut, the window closed), as well as at Hand
  back (`EngineFeed.close`); the viewer lets go on blur and focus loss.
- **Never sent**, one list per screen (`DrivenScreen` in videoInput.ts,
  `NeverSent` in box/engineFeed.ts). The box's browser: Ctrl+W, Ctrl+Q,
  Ctrl+N, Ctrl+T and Ctrl+Shift+I, which would close, quit or leave the
  browser every thread shares; swallowed in the viewer, and dropped again by
  the box whoever sends them (`EngineFeed` follows Ctrl, Shift and Alt from
  the records themselves). The Windows VM is his: every chord is the
  guest's, Ctrl+W included. The box drops only QEMU's own window's Ctrl+Alt
  keys there (Q, which quits QEMU and cuts the guest's power; F, G, M, U,
  0, minus, plus and 1 to 9, its full screen, grab, menu bar, zoom and
  consoles), and every `text` record: QEMU reads X's keycodes, and a
  character the engine types on a spare keycode lands as the wrong key, so
  a phone types into the VM with keys or a paste. A layout that makes
  characters with AltGr as Ctrl+Alt cannot type those few there.
- **The VM's keys menu.** While he drives the VM, the computer's bar (the
  page's header, full screen's, the pop-out's) has one quiet Keys button before Hand back, with
  the keys his own keyboard keeps for itself: Windows key, Ctrl+Alt+Del and
  Alt+Tab, pressed on his drive stream (`VideoStreams.press`, `VM_KEYS` in
  ComputerBar.tsx). Off a Mac the Windows key on his keyboard is never
  sent; the menu sends it.
- **The app leaves the page's keys alone.** While the picture holds the
  keyboard the app's own key listener passes every key by (`pageOwnsKey`,
  lib/appCommands.ts): Escape and the arrows do not close full screen or step
  the view, Ctrl+S and its like run no command, a double Shift opens nothing,
  and Escape closes no page under it (lib/pageEscape.ts). Only a Mac's ⌘
  chords stay the app's (in full screen they are the page's too), and
  ⌃⌘F, which main catches before the page
  (fullScreen.ts), so full screen can always be left.
- **The keyboard's way out** is Ctrl+Alt pressed with nothing else and let
  go (⌃⌥ on a Mac; off a Mac only the left Alt, since the right one is
  AltGr): Tab and Escape are the page's while the picture holds the
  keyboard, so without it only a click would leave. Both keys still reach
  the page. The keyboard goes to the nearest Hand back (`data-hand-back`:
  the canvas bar's, the full view's), or just leaves the picture when
  that button is busy. A toast says the chord once a launch, the first
  time a picture becomes his to drive, where Hand back does not already
  wear it (`useDrivingInput`'s `chordShown`: the Computers stage and the
  full screen say nothing); it takes no pointer (`LEAVE_TOAST_CLASS`), so
  it never stands over a control or stays open under a resting pointer.
  The box says the chord to a screen reader (`aria-description`).
- **The keyboard in full screen** (main's keyboardHold.ts, the page's
  lib/video/keyboardHold.ts). While the picture he drives in full screen
  has the focus, the page asks main to hold the keyboard
  (`window:keyboardHold`), and main says yes only while the window covers
  its display and has the focus. While main holds it the menu's shortcuts
  stand down (`setIgnoreMenuShortcuts(true)`), so the ⌘ chords reach the
  page, and the page uses the full-screen map (`VideoInput.fullScreen`,
  set only on main's yes): on a Mac ⌘ is Ctrl for every key (⌘S, ⌘F, ⌘T,
  ⌘W are Ctrl+S, Ctrl+F, Ctrl+T, Ctrl+W; Ctrl goes down at the first key
  and up with ⌘; a Mac's Chromium sends no key-up for a key pressed under
  ⌘, so the viewer lets each go itself: when the next key comes down under
  ⌘, else as ⌘ goes up, before Ctrl, which keeps a held one repeating
  there), ⌘ pressed alone and let go is the Windows key (none once any key,
  even one the picture does not take, a modifier or a button came between,
  and none for a ⌘ held as the focus went), ⌘V is still his paste and ⌘C still copies out of the VM,
  and ⌘Tab and ⌘Space stay the Mac's. ⌘Q is Alt+F4 only while main holds
  the keyboard: main keeps it from the page and the menu and tells the
  page (`window:heldKey closeWindow`), which sends Alt+F4 to the Windows
  VM and nothing to the box's browser. Whenever main does not hold it, ⌘Q
  is the menu's Quit. The box's browser keeps its never-sent list here
  too. The window's map is unchanged. While main holds it, every key goes
  to the picture before any other listener: lib/heldKeys.ts sits on window
  capture ahead of the app's own (main.tsx installs it before App) and
  stops each key it hands over, so no command, editor save or view key
  takes one, ⌘S among them.
- **The two ways out of full screen**, heard in main's
  `before-input-event` before the page and whatever the menu's state:
  ⌃⌥ pressed with nothing else and let go frees the keyboard (the picture
  goes to Hand back), and ⌃⌘F (F11 off a Mac) leaves full screen. Neither
  reaches the guest: of Ctrl and Alt the second is held back until another
  key comes (so Ctrl+Alt+Delete still goes), and main keeps the F. Main
  lets go, the menu's shortcuts come back and the page hears it
  (`window:heldKey freed`) on either way out, on a blur, a crashed renderer
  (`render-process-gone`), a reload or new page (`did-start-navigation` of
  the main frame, not a route change in it) and leaving full screen; the
  page lets go itself on a lost stream, Hand back and closing full
  screen. Each entry where he drives says both ways out for three seconds
  (`FullScreenHint`). The pop-out's full screen has no hold yet.
- **His drive lasts while something of his shows the computer**
  (lib/driveHold.ts): a Computers tile, full screen, the pop-out or a
  thread's browser canvas each hold it while mounted; when the last one
  goes, `computer.drive` hands it back 1.5 s later (`HAND_BACK_AFTER_MS`),
  keys let go first, so a place giving way to another keeps it.
- **A Keys menu pick** gives the keyboard back to the picture
  (`pictureNear`), so his next keys go to the VM.
- **Hand back** makes the stream a watch stream on the host, which lets go
  of every key he held; the picture is a picture again.
- **The VM's wheel** (work/winvm/drive.ts `vmWheel`, the `vm` kind's hook):
  a VM that is not awake is woken first, so Take over is one press; refused
  with no window (`pictureOnly`), not set up, or Work off. There the call
  answers at once and the picture is his when the wake ends, since a wake
  outlasts a caller's deadline. The app wakes it first too (`takeOver`,
  lib/computers.ts), for a host from before this, with the keeper's own
  bound on `work.winvm.wake` rather than a read's 30 s.
  Take over hands him the lease (every thread's `windows_*` call is refused
  with "He is driving the Windows VM", and the thread is woken when he hands
  back), holds the keeper awake, and marks his streams (`setDriving`); then
  computer/drive.ts stops every thread's session on the VM. Its row is his
  (`driver: 'owner'`, under `vm:windows`) in place of the threads', and the
  tile, full screen and the pop-out follow it by that name. His keys and
  pointer go engine → XTEST on the VM's display → QEMU's GTK window → the
  guest's PS/2 keyboard and USB tablet, so they work at the UAC prompt and
  the lock screen. Hand back puts the guest's clipboard back as it was at
  Take over (`saveClipboard` and `restoreClipboard`, set by the winvm
  pillar's start through `configureVmClipboard`); his paste goes in through
  `vmPaste` (`configureVmPaste`): his text on the guest's clipboard, then
  Ctrl+V. A sleep
  while he drives hands back by itself.
- **Take over keeps the picture.** The app makes one call,
  `computer.drive` (`takeOver`, lib/computers.ts; the full view and the
  canvas bar the same), and the host does the rest in order
  (computer/drive.ts): it reads which sessions drive the page, hands him
  the wheel, waits for the box's picture to have its new driver, and only
  then stops those sessions. The host lists a pane he drives (`ownerRows`,
  box/index.ts), and marks a session still live in it as his, so the page
  has a row at every moment; done the other way round it had none between
  the two steps, and every place that showed it dropped it. A watch stream
  is not ended by the drive change. Once the session is stopped the page's
  row is the pane's own thread's: the Computers page keeps it the same
  tile (`tileKey`), so its box and canvas stay, and a full view opened on
  the thread that drove it follows it (`findComputer`).
- **A headless box browser** (the tools not installed, or the setting off)
  has no video and takes no input from the picture. Take over still keeps
  the page listed with Hand back, and its 4 fps picture goes on: the
  preview is drawn from the window the stopped session last read, on a
  session of the box's service that only looks (`previews`, box/index.ts,
  `owner:<pane>`), closed at Hand back. 1.0.352 lost both: a pane he drove
  had a row only when the browser was headed, and the picture was the
  stopped session's. To drive from the picture, install the tools ("The
  box", "The tools").

`winvm/drive.live.test.ts` (`TC_WINVM_STANDING=1`, a fresh standing disk,
deleted after) proves the VM's: his click and typed keys land in a
maximized Notepad, Ctrl+N opens a tab and Ctrl+W closes it in the guest,
Ctrl+Alt+Q leaves QEMU running, and a Shift held at Hand back is let go
(his next "a" is a small one).

`videoLive.test.ts` "a sign-in, whole" proves the host's side on the box
with the real browser and engine: the agent stops at a sign-in page, he
takes over, clicks the fields and types through a drive stream, the form
posts, only the page is in front of the display's curtain (no offer to keep
the password) and the profile's store of sign-ins is empty, he hands back,
and the agent reads the page the sign-in opened. The renderer's side is
proven over fakes (`videoInput.test.ts`, `ViewportVideo.dom.test.tsx`
"driving the page from the picture"); the two meeting in a real window are
first seen on the owner's Mac.

## The Mac (`tc-computer`)

The computer service streams one window as H.264 on its bytes pipe,
descriptor 3 (docs/computer-protocol.md §30, "The Mac service"): one
ScreenCaptureKit capture per window, one VideoToolbox encoder per stream,
screen-relay's flow controller ported to Swift with every case of its test.

It streams the main display whole too (`capture.screen.start`, the feature
`screen`, §30 "A whole screen"): the same streams with the pointer drawn in,
and, for a stream started with `input`, the host's NSL1 input records posted
as his own events at the HID tap. A capture-only run on 2026-12-10 (the
owner's Mac, `budget`, `maxEdge` 1920, every frame acked at once) gave 191
frames of 1920×1080 in 3 s, the first a keyframe, and a clean stop.

Measured 2026-11-19 on the M4 Max (the 144 Hz display at 2×, load 5 to 7,
after more than an hour with no input) by `capture-proof` scene 20: an inert
borderless window of 1280×800 points that changes everywhere on every
refresh, 5 s per mode after a 1 s warm-up, a viewer on the same Mac that
acks each frame 2 ms after it is written.

| Mode | Picture | Encoded fps (capture) | Encode p50 / p95 | Bitrate |
|---|---|---|---|---|
| `quality` | 2560×1600 | 119.0 (153.6) | 8.6 / 14.5 ms | 65.0 Mbit/s |
| `budget`, starting at 8 Mbit/s | 1280×800 | 32.2 (153.4) | 4.2 / 5.6 ms | 7.9 Mbit/s |

Encode is the capture callback to the access unit's bytes. The capture runs
past the display's rate (about 153 a second on a 144 Hz display): a window
capture follows the window's own drawing. The first frame of each run was a
keyframe with its SPS and PPS, the sequences ran 1, 2, 3 … with no gap, and
every frame had the size the start answered. Stopped, the window sent its
last drawn frames, four repeats 150 ms later, and nothing in its last second
of rest.

The DataRateLimits trial (scene 21, the same window, 2560×1600, 8 s per run
after 2 s, the rate held fixed), two runs on 2026-11-19:

| Rate control | Encoded fps of captured | Bitrate | Encode p50 / p95 |
|---|---|---|---|
| `quality`: default, 20 Mbit/s | 119.1 of 161.0; 119.0 of 159.9 | 65.0; 65.1 Mbit/s | 8.8 / 13.4; 9.0 / 15.6 ms |
| `quality`: DataRateLimits 20 Mbit/s | 118.5 of 161.8; 112.1 of 160.0 | 37.6; 35.6 Mbit/s | 7.4 / 26.6; 25.2 / 42.0 ms |
| `budget`: low-latency, 8 Mbit/s | 15.0 of 162.0; 15.0 of 160.9 | 8.2; 8.2 Mbit/s | 9.1 / 10.2; 9.2 / 10.0 ms |
| `budget`: DataRateLimits, no low latency, 8 Mbit/s | 119.2 of 161.1; 110.2 of 160.5 | 30.6; 28.4 Mbit/s | 7.2 / 7.9; 30.8 / 41.7 ms |

DataRateLimits does not hold `quality` near 20 Mbit/s (1.8 to 1.9 times it;
one run dropped frames and its encode p95 reached 42 ms), and it does not
hold `budget` within 1.5 times 8 Mbit/s (3.5 to 3.8 times). A second trial on
2026-12-21 on an M5 Pro Mac mini through simulated throttled links (real
`FlowControl` + `FramePacer` + VideoToolbox, 3 s scroll + 1 s still P-frame
refinement at 1.5× flow rate) confirmed the same result:

| Link | Size & fps | `budgetDataRateLimits` | Actual Mbps | FPS | Delay p50 / p95 ms | +1s SSIM |
|---|---|---|---|---|---|---|
| 8M / 50 ms RTT | 1920×1200@120 | false (low-latency) | 7.56 | 55.0 | 378 / 489 | 0.9985 |
| 8M / 50 ms RTT | 1920×1200@120 | true (DataRateLimits) | 6.35 | 80.0 | 86 / 787 | 0.9977 |
| 8M / 50 ms RTT | 2560×1600@120 | false (low-latency) | 6.67 | 66.7 | 187 / 398 | 0.9765 |
| 8M / 50 ms RTT | 2560×1600@120 | true (DataRateLimits) | 8.14 | 36.3 | 1,385 / 1,717 | 0.9935 |
| 8M / 50 ms RTT | 3840×2160@60 | false (low-latency) | 7.82 | 24.3 | 391 / 573 | 0.9432 |
| 8M / 50 ms RTT | 3840×2160@60 | true (DataRateLimits) | 16.36 | 37.7 | 2,658 / 3,310 | 0.1042 |
| 5M / 60 ms RTT | 2560×1600@120 | false (low-latency) | 5.03 | 30.7 | 618 / 1,254 | 0.9837 |
| 5M / 60 ms RTT | 2560×1600@120 | true (DataRateLimits) | 9.02 | 55.0 | 2,671 / 3,193 | 0.1081 |

DataRateLimits overshoots constrained links up to 2× and piles up 1.4–4.9 s
of queue delay, whereas low-latency holds actual bitrate inside the link with
4–6× lower delay. So `quality` keeps the default rate control and `budget`
keeps low-latency rate control (`VideoTuning.qualityDataRateLimits` and
`budgetDataRateLimits` are false).

Like-for-like before vs after on an M5 Pro Mac mini (2026-12-21, committed
`capture-proof --sharp-bench --content both`, real VideoToolbox + `FlowControl`
with fast ramp + `StillWindow`, identical 3456×2234 Retina source, 4 s motion
+ 1 s rest, decoded output bilinearly upscaled to 3456×2234 for SSIM/Edge%):

Realistic desktop/IDE scroll (static chrome + scrolling center editor ~35% area):

| Link | Mode | Encoded | Out FPS | Actual / End Mbps | Delay p50/p95 ms | Jitter p95−p50 | Still | +0s SSIM / Edge% | +1s SSIM / Edge% |
|---|---|---|---:|---|---|---:|---:|---|---|
| Unlimited | Old screen (`1920/20M`) | 1920×1240 | 117.5 | 17.88 / 20.0 | 5.8 / 6.3 | 0.6 ms | 4 | 0.940 / 87.3% | 0.950 / 86.8% |
| Unlimited | New (`2560/40M+still`) | 2560×1654 | 108.5 | 29.61 / 40.0 | 8.7 / 9.5 | 0.9 ms | 4 | 0.972 / 91.1% | 0.976 / 91.1% |
| 100M / 50 ms | Old window (`1280/20M`) | 1280×826 | 117.2 | 17.71 / 20.0 | 30.8 / 34.7 | 3.1 ms | 4 | 0.849 / 42.8% | 0.850 / 42.7% |
| 100M / 50 ms | Old screen (`1920/20M`) | 1920×1240 | 116.2 | 17.84 / 20.0 | 33.1 / 33.9 | 1.4 ms | 4 | 0.939 / 87.2% | 0.950 / 86.8% |
| 100M / 50 ms | New (`2560/40M+still`) | 2560×1654 | 97.8 | 22.47 / 40.0 | 36.7 / 39.2 | 2.3 ms | 4 | 0.973 / 91.2% | 0.976 / 91.0% |
| 8M / 50 ms | Old window (`1280/20M`) | 1280×826 | 115.0 | 7.05 / 5.45 | 39.4 / 81.4 | 4.9 ms | 4 | 0.841 / 43.3% | 0.850 / 42.8% |
| 8M / 50 ms | Old screen (`1920/20M`) | 1920×1240 | 113.2 | 6.97 / 5.45 | 40.4 / 87.9 | 5.2 ms | 4 | 0.919 / 85.7% | 0.943 / 87.8% |
| 8M / 50 ms | New (`2560/40M+still`) | 2560×1654 | 91.8 | 6.80 / 7.22 | 44.2 / 83.3 | 5.6 ms | 4 | 0.956 / 89.5% | 0.968 / 92.2% |
| 5M / 60 ms | Old screen (`1920/20M`) | 1920×1240 | 61.5 | 3.50 / 2.53 | 110.1 / 346.7 | 27.7 ms | 2 | 0.915 / 83.1% | 0.931 / 87.7% |
| 5M / 60 ms | New (`2560/40M+still`) | 2560×1654 | 71.2 | 3.72 / 3.71 | 47.6 / 297.5 | 15.6 ms | 4 | 0.943 / 84.9% | 0.959 / 91.7% |

Worst-case whole-frame scroll (100% of screen scrolling dense 4-column code):

| Link | Mode | Encoded | Out FPS | Actual / End Mbps | Delay p50/p95 ms | Jitter p95−p50 | Still | +0s SSIM / Edge% | +1s SSIM / Edge% |
|---|---|---|---:|---|---|---:|---:|---|---|
| Unlimited | Old window (`1280/20M`) | 1280×826 | 119.0 | 17.90 / 20.0 | 4.2 / 8.1 | 2.7 ms | 4 | 0.645 / 44.7% | 0.659 / 44.2% |
| Unlimited | Old screen (`1920/20M`) | 1920×1240 | 113.2 | 17.87 / 20.0 | 6.3 / 7.0 | 5.9 ms | 4 | 0.815 / 86.8% | 0.866 / 89.0% |
| Unlimited | New (`2560/40M+still`) | 2560×1654 | 92.2 | 30.01 / 40.0 | 10.0 / 10.3 | 5.3 ms | 4 | 0.919 / 91.6% | 0.936 / 92.7% |
| 100M / 50 ms | Old screen (`1920/20M`) | 1920×1240 | 111.2 | 15.22 / 20.0 | 32.7 / 34.5 | 4.0 ms | 4 | 0.817 / 87.2% | 0.866 / 89.1% |
| 100M / 50 ms | New (`2560/40M+still`) | 2560×1654 | 90.2 | 21.02 / 36.9 | 37.1 / 39.3 | 7.8 ms | 4 | 0.918 / 91.6% | 0.936 / 92.7% |
| 8M / 50 ms | Old screen (`1920/20M`) | 1920×1240 | 109.2 | 7.10 / 5.45 | 44.3 / 102.7 | 9.6 ms | 4 | 0.739 / 81.1% | 0.815 / 90.3% |
| 8M / 50 ms | New (`2560/40M+still`) | 2560×1654 | 52.8 | 6.37 / 7.26 | 49.5 / 98.8 | 20.7 ms | 2 | 0.854 / 84.3% | 0.894 / 92.3% |
| 5M / 60 ms | Old screen (`1920/20M`) | 1920×1240 | 53.8 | 4.12 / 3.38 | 58.6 / 351.9 | 41.8 ms | 2 | 0.768 / 81.0% | 0.807 / 88.2% |
| 5M / 60 ms | New (`2560/40M+still`) | 2560×1654 | 24.0 | 4.03 / 2.32 | 212.8 / 520.0 | 152.4 ms | 1 | 0.323 / 88.5% | 0.856 / 88.6% |

On realistic desktop/IDE scroll, `2560/40M+still` holds 108.5 fps unlimited
(0.9 ms jitter), 97.8 fps at 100M, 91.8 fps at 8M (with lower p95 delay than
1920: 83.3 vs 87.9 ms), and 71.2 fps at 5M (beating 1920's 61.5 fps and
halving median delay), while lifting +1 s Retina SSIM/Edge% across every row
(0.850/42.7% → 0.976/91.1% vs old remote windows, 0.950/86.8% → 0.976/91.1%
vs old screens). On worst-case 100% whole-frame scrolling code, 2,560 holds
92.2 / 90.2 fps on unlimited / 100M (5.3 / 7.8 ms jitter), dropping to 52.8
fps at 8M (lower p95 delay than 1920) and 24.0 fps at 5M where VideoToolbox
low-latency drops frames to stay inside the link budget.

In `budget` the flow at first never raised the bitrate, though every ack came
at once: low-latency rate control drops frames of a busy window, and
screen-relay's flow takes a gap of more than three frame intervals between sent
frames as idle and starts its sample again. Even after `probeAtTheEdge` was
added, both the flow's own probe and `probeAtTheEdge` climbed only +10% once a
second — taking ~10 s to climb from 8 → 20 Mbit/s, leaving 4 s scrolling bursts
stuck near 9.5 Mbit/s. `FlowControl` (`FlowControl.swift` and `flow.rs`) now
implements timestamped encoder-drop demand (`encoderDropped(at:)`, wired on Mac
only from VideoToolbox's rate-control `.dropped` path via
`VideoOutput.dropped(rateControl: true)` while removing the duplicate
`probeAtTheEdge` in `Video.swift`; encode/scale failures and stale resize drops
pass `rateControl: false` and do not trigger demand, and Windows Media
Foundation does not drop frames via low-latency rate control so it does not
call `encoder_dropped`) while keeping the separate drop-free goodput sample for
congestion cuts, and uses a wire-clean fast ramp (+25%/250 ms when standing
network queue is 0, wire-only RTT queue ≤5 ms, 1 s wire RTT spread ≤10 ms, and
probe demand is ≥50% of `targetBitrate` or encoder-dropped). The wire-clean gate (queue ≤5 ms, 1 s spread ≤10 ms) guards fast probing before
congestion; once congestion has occurred, fast probing ONLY recovers back to
`provenBitrate` (highest clean carried rate before congestion, after 1
wire-clean slow probe, with a 1 s cooldown below half) and clamps strictly
there, while permanent thin links (`provenBitrate == 0`) and probing above
`provenBitrate` stay strictly on conservative +10%/s. Windows `flow.rs` shares the exact same fast ramp (its CBR
MFT encoder satisfies the ≥50% demand gate whenever frames flow, so an
uncongested local VM wire climbs to `MAX_BITRATE` in ~1 s; live Windows VM and
real relayed-link measurements are not yet run on this slice and belong to the
`r9-screens-smooth` work). Reproducible offscreen VideoToolbox bench (supports
`--legacy-ramp` for before/after):
`cd native/tc-computer && swift run -c release capture-proof --video-ramp`.

## A Windows PC (`tc-computer.exe`)

The Windows service streams one window the same way (docs/computer-protocol.md
§30, "The Windows service"): the host's named pipe dialed before
`initialize` is answered, one Windows.Graphics.Capture capture per window
(PrintWindow on a timer where that is refused), one Media Foundation H.264
encoder per stream (a hardware one when the PC has one, else Microsoft's
software encoder), and screen-relay's flow controller ported to Rust with
every case of its test. The host side was already the Mac's: `ComputerVideo`
asks any service that names `video`. Measured in the rig: "The proofs".
Not proven: a hardware encoder (the rig has no GPU) and a PC's own desktop
viewer on a real Windows host; the rig's proof reads the frames on the box.

## The Windows VM

The box's standing Windows machine (docs/agents/work-winvm.md) is a source
of its own: QEMU draws the guest's whole screen in its GTK window on a
private X display of the VM's, and screen-relay's engine captures that
display. So the picture is the whole screen (the taskbar, every window, the
UAC prompt and the lock screen), and nothing runs in the guest for it.

The guest's door can read the primary mode with `display.get` and change
it with `display.set` on viogpudo (§29.9). Windows' scale changes the size
at which the guest draws its UI. The guest's screen and the relay still
use physical pixels.

- **The device.** `run/machine.json` names it (work-winvm.md "The device,
  and live resize"): std VGA (`vga`, no file) at one size, or virtio-vga
  under Red Hat's viogpudo (`virtio`), whose size Windows changes while it
  runs. A disk moves to virtio only by his Turn on… in Settings (or a new
  disk's setup); Turn off… goes back to std VGA at 1280×800. The keeper's
  `WinvmState.display` says the device and size, his choice (Fit to window or
  1280×800, 1920×1200, 2560×1600; Sharp or Faster: `work.winvm.settings`) and
  `canResize` (virtio alone), which the Computers bar's Size and Detail read.
- **The tools.** `scripts/work-tools/winvm.json` names two tools. `virtio-win`
  is the display driver live resize copies into the guest (work-winvm.md).
  `qemu-window` is Ubuntu 24.04's own `qemu-system-gui`,
  `qemu-system-modules-opengl`, `libvte-2.91-0` and `libvte-2.91-common`,
  each pinned by sha256 from snapshot.ubuntu.com, for the box's QEMU
  8.2.2+ds-0ubuntu1.18; its one build step copies `ui-gtk.so` and
  `ui-opengl.so` into `mods/` (ui-gtk loads only beside ui-opengl, and a
  missing one fails silently). Its probe asks the box's QEMU to open a GTK
  window with no display: "gtk initialization failed" means the module
  loaded. The display and the engine are `screen-relay`'s. Install with
  `bun scripts/work-tools/install.ts --data <userData> --only qemu-window`.
  A QEMU upgrade by apt leaves the modules of the old build: QEMU refuses
  them, and the VM runs with no window until the manifest is moved to the
  new build.
- **The display** (`VmScreen`, work/winvm/window.ts): the box browser's
  `BoxXDisplay` at the guest's own size (screen.json; a new disk's at the
  setting below; on virtio-gpu whatever size the guest takes), 120 Hz, under
  `<userData>/winvm/picture/display/`, started before QEMU and started with
  the stop signals blocked, as QEMU is, since QEMU's window dies with its X
  server. It ends when QEMU exits, by the keeper or, after a stop of the
  box's service, by the stop watcher. QEMU gets `DISPLAY`, `XAUTHORITY`,
  `QEMU_MODULE_DIR` and `LD_LIBRARY_PATH` through `env` inside its command
  (`sg` is setuid and its loader would drop `LD_LIBRARY_PATH`). With no
  window manager the window maps at 0,0 at the guest's size, with no menu
  bar or tabs, and the USB tablet puts X's pointer and the guest's at the
  same pixel.
- **The source** (`VmPicture`, work/winvm/picture.ts) answers `video.open`
  whose `computer` is `vm:windows`, whatever `threadId` says: one engine for
  each viewer, three at most (`busy` past that), `no-tools` where a tool is
  missing, `unsupported` while it sleeps. While anyone watches, the keeper
  does not put it to sleep. When it sleeps its streams end with `ended`.
  Who may watch is `mayWatch`, as for the box's browser.
- **Its engines** (`vmEngineTune`, window.ts) run `--fps 60` (the guest
  never draws faster), starting at 8 Mbit/s and topping at 20 up to 2560×1600,
  12 and 40 above, and are pinned to CPUs 26 to 31 by `taskset` before
  `spawnLowered`'s nice 10 (`LowerOptions.cpus`, childPriority.ts): the VM's
  encoding takes six of the box's 32 CPUs at most, whatever is watched. The
  box's browser's engines (`BROWSER_TUNE`, 120 fps on any CPU) keep their
  1/8/20 Mbit/s tune.
- **Its size follows him** on virtio-gpu (`VmDisplay`, work/winvm/display.ts;
  work-winvm.md "The picture"): `video.size` from his drive stream sets the
  guest's mode through the door, the display follows by RandR
  (`BoxXDisplay.resize`, box/randr.ts: QueryExtension, CreateMode,
  AddOutputMode, SetScreenSize and SetCrtcConfig by hand in xclient.ts, no
  `xrandr`), the VM's streams end `resized` and every VM engine stops, the
  warm ones too, before a lease is given again. On std VGA `video.size`
  answers `unsupported`. The box's browser's display never resizes.
- **Its rows** (`joinRows`, work/winvm/host.ts): while threads drive it,
  the rows of their sessions on the VM's service (work/winvm/vm.ts), each
  `computer: 'vm:windows'`; while none does and it is awake, one idle row of
  its own, `threadId` the thread the lease still holds it for or
  `vm:windows`; every one `pictureOnly` while it has no window. The desktop
  asks for its picture by that name (`previewKey`), so the tile and its
  stream stay as the thread changes.
- **No window** (a tool missing, QEMU refusing the modules, a display that
  will not start): the machine runs with `-display none`, the page shows the
  4 fps picture from QMP's screenshots (`VmPreviews`, ids `vm-preview_N`,
  JPEG by Electron's encoder) and offers no Take over, and Settings →
  Connections' Windows VM group says which tool is missing ("Live picture").

**His input to its picture**, measured on the box 2026-11-22 by
`scripts/measure-vm-input-delay.ts` (a client key on the listener at
127.0.0.1:7677, Take over, a drive stream, 30 pointer moves 400 ms apart, no
button; load 1.0 to 1.6, the guest at 1280×800 in a 1920×1200 display): the
first frame after a move came at a median of **5.3 ms**, p95 9.6 ms (X's
own pointer, captured, encoded and relayed: the box's whole path), and the
frame where Windows draws its own cursor a steady ~151 ms after that,
median **157 ms**, p95 161 ms from the move. The box's path is not what
costs: the guest's redraw after a quiet moment is. Its cause (QEMU's display
refresh, the tablet's polling, Windows' cursor) is not settled; a run with
the pointer moving all the time would tell whether it is an idle back-off.
From the Mac the tunnel's one-way time adds to both.

Measured by `scripts/e2e-winvm-picture.ts` on a fresh standing disk (deleted
after; run it under `flock -o -n /srv/agents/win-vm/standing/.lock`), through the app's relay with a viewer that acks every frame, the
engine pinned to cores 24 to 27, QEMU at nice 10, sizes interleaved with a
cold boot each (A, B, A, B), 10 s a run:

| scene, 6 runs each | 1280×800 | 1920×1200 |
|---|---|---|
| a window dragged by QMP's pointer (~110 moves a second) | **54.4 fps** (53.1 to 55.5), 3.6 Mbit/s | **51.7 fps** (50.1 to 55.0), 3.5 Mbit/s |
| a maximized window redrawn every 10 ms | **58.7 fps** (57.2 to 59.5), 4.1 Mbit/s | **44.5 fps** (35.9 to 57.5), 3.0 Mbit/s |
| a still desktop, 5 s | 0 frames | 0 and 19 frames (Windows' own animation in one) |
| the engine / QEMU on the box (median, drag) | 0.30 / 0.91 cores | 0.54 / 2.44 cores |

Load average 11 to 20 on the 32-core box, measured 2026-11-20. Frame gaps sit
at 16.7 ms whenever the screen changes every frame: the guest presents at
about 60, so 120 is never reached (the spike's finding, still true). Windows
scales a 1920×1200 screen to 150%. The dragged window held 51.7, over the 45
that offers the larger size, so Settings offers it: on std VGA
`work.winvm.settings { screen: '1920x1200' }` is taken by a new Set up (the
display at that size, the same VGA told its EDID mode). The full-screen redraw at 1920×1200 spread
too wide to rule on (one boot 36 to 41, the other 48 to 58, at load 12 to
20); 1280×800 stays the default. Not proven: a wake from hibernate into the
other size (the measurement cold-boots each one).

## The phone

The iPhone plays a stream as the desktop's viewer does, natively
(docs/IOS-DESIGN.md "Work on the phone"):

- **The contract.** `video.open` (its answer flat on the wire to the phone,
  `VideoOpenWireSchema`: the desktop's union is tagged by a boolean, which the
  Swift generator cannot take), `video.close`, `video.paste`,
  `computer.sessions`, `computer.stop`, `computer.drive` and the `computer`
  push are in the phone's subset; `video.size` is not, and the phone pairs
  as `client: 'phone'`, so its key never sizes the VM. It names no `accepts`
  and gets frames alone. `resized` (4108) opens again at once and is not a
  try (`VideoRules.counts`). The push already reached a key's socket; it
  only joined `RemotePushSchema`. On a relayed lane `computer.sessions` and
  `computer.stop` go to the lane's host (`RELAY_METHODS`), so Stop reaches a
  Mac's row; `video.open`, `video.close` and `video.paste` are the box's to
  answer, and `computer.drive` names the box's own page or VM, or a whole
  screen whose Take over the box carries itself, so none of them crosses
  (`RELAY_NOT_CARRIED`).
- **Copy** (M5b): while he drives, the full screen's foot has Copy beside Paste: `video.copy {stream}`
  (approve, never on a relayed lane) brings the far clipboard's text to the phone's (`LiveVideo.copy`).
- **The stream** (`ios/TempCodeClient/Sources/TempCodeClient/Video/`):
  `NSL1.swift` reads frames and writes acks byte for byte as nsl1.ts;
  `AccessUnit.swift` turns an Annex B access unit into a `CMSampleBuffer` (the
  format from the keyframe's SPS and PPS, made again when they change);
  `VideoInput.swift` writes input records byte for byte as `encodeInput` and
  maps his touches and keys to them (`PhoneDriving`);
  `VideoRules.swift` holds the player's rules (a generation starts with
  keyframe 1, no gap, a layer that fails or a first frame that never comes
  ends it; each frame acked once it is enqueued, with its wait), `afterClose`
  and `streamUrl`; `LiveVideo.swift` runs one stream: `video.open`, the socket
  beside the RPC socket (a relayed host's is the carrier's, as its RPC is,
  `Connection/VideoStreamSocket.swift`), acks in order through one sender,
  and the retry rule. One `LiveVideo` serves a picture and its full screen:
  `want` opens it again only when the open it has cannot give what the full
  screen needs (`reopens`): a turn of the phone (the picture's new width),
  the display taken (`take`, after a `busy` refusal or a `moved`/`busy`
  close), a stream he drives (Take Over), or the pane's thread the page's
  row moved to. Hand Back opens nothing: the host made it a watch stream.
  His input goes down the stream's socket through the acks' one ordered
  sender, numbered with the last frame's generation.
- **Off the main actor** (the iOS speed pass, 2026-12). A `VideoPump` actor
  per socket owns `VideoPlayerCore`: it reads, parses, hands each sample to the
  layer and acks, and runs the stall check, so a busy main actor holds no frame
  and no ack. The main actor hears from it only when the generation or the
  picture's size changes. `frames` is a counter no view tracks; a view reads
  `hasFrames`, true from the first frame until the next `start` (a stopped
  stream keeps its still). `start(sink:)` takes a `VideoSampleSink & Sendable`:
  `DisplayLayerView` conforms `nonisolated` and enqueues on the renderer it took
  at init. The DEBUG probe's `videoFrames` reads the count four times a second
  through `LiveVideo.watchFrames(every:_:)`. Tests: `LiveVideoTests` "a view
  hears the first frame…", "frames are taken, shown and acked while the main
  actor is busy", "a frame probe hears the count…".
- **The screens.** `LivePicture` (an `AVSampleBufferDisplayLayer`) in the
  browser item above who drives and in each Computers tile; it plays while on
  screen and the app is active, waits for a tap on mobile data, and opens full
  screen on the same stream: its one layer moves into the full screen and back
  (`LiveLayer`). The full screen asks with `take` and has Take Over (where the
  computer takes input: the box's page, a `vm:` row), Hand Back and Stop
  (docs/IOS-DESIGN.md "Work on the phone"). A `busy` refusal says "Another
  page is on screen", and a tap on that picture opens the full screen, which
  takes the display.
- **Driving from the phone** (`PhoneDriving`, VideoInput.swift): a tap is a
  left click, a drag moves with the left button down, two fingers scroll in
  whole notches (24 pt a notch, fingers up scroll the page down), a long
  press is a right click, and a pinch zooms the picture on the phone alone.
  The keyboard button raises the system keyboard with nothing changed on the
  way (no autocorrection, capitals, smart quotes or dashes): what a US
  keyboard has goes as key records by its HID usage (`HID_KEYS`), Shift held
  for a capital or a shifted sign; any other character goes, a run at a time,
  to `video.paste`, the source's own typing. Paste sends his clipboard's text
  to `video.paste`. Closing the full screen or Hand Back sends release-all
  when a button is held. Home's Computers row and list follow `computerTiles`, ported as
  `ComputerTiles.swift` (a bridged session's twin dropped while the box it
  names is one of the phone's hosts).
- **A whole screen** (plan CX-KHTVYn5-u lane S3): the Computers list has a
  tile a Mac or a PC of his (`ScreenMachines.of`, Video/ScreenMachines.swift):
  one the box relays to the phone (the box asks it by the publish leg, so a
  computer the phone pairs with itself has none), its platform `darwin` or
  `win32`, never one the box's binding calls given or managed, not offline or
  asleep, for a key with `video.open`. The phone asks the screen's key on that
  computer's lane, `video.open { threadId: 'screen:<envId>', computer: the
  same }` (`LiveVideo`), at the picture's width up to 1,920
  (`ScreenMachines.edge`), and the box answers as for a
  desktop ("A whole screen"); S1's watch rule lets the phone in only where
  that computer's switch says "my computers and my phone". A screen plays only
  on his Watch, and on mobile data asks before it plays. A locked computer is
  the "Locked" plate and asks no stream.
- **Take over from the phone, after Face ID.** Full screen's Take Over asks
  the system for Face ID (or the passcode) each time, then sends
  `computer.drive { computer: 'screen:<envId>', driver: 'owner', faceId:
  true }` on the lane. The box carries it only with `faceId`: `ScreenWheel`
  refuses a phone's Take over without it (`SCREEN_FACE_ID`) before asking the
  computer, which judges it as for any viewer (its lock, the 120 s idle rule).
  Hand back needs none. A key may press it with operate
  (`KeyMay.drivesScreen`: the method's own row never crosses a lane, but the
  box carries a screen's). The phone keeps whether he drives itself (a screen
  has no session row), opens the stream again with `drive`, and hands back as
  the full screen closes.
- **Keys on a whole screen.** Characters a US keyboard has go as keys; any
  other goes as text records (NSL1 type 8, `InputRecord.text`), which a Mac's
  and a PC's service type as the character, never `video.paste`: no host
  carries his text to a screen (`PhoneDriving` `typesText`). Paste and Copy
  are not offered. Keys holds the chords the phone's keyboard has not
  (`ScreenKeys.mac`, `ScreenKeys.pc`), each sent as `PhoneDriving.chord`: every
  key down with the modifiers held so far in its mask, then up, the last
  first. A PC's list has no Ctrl+Alt+Del: the secure desktop takes no posted
  key.
- **The proof** (`TC_PROOF_SET=video`, docs/agents/ios-client.md): the test
  server plays the box engine's own 180 recorded frames
  (`scripts/fixtures/ios-test-server/box-stream.nsl1`, `LoopFeed`) for a
  seeded Work thread and lists it as driven. Run 2026-11-19 on an iPhone 17
  Pro simulator (iOS 27.0), light and dark: the browser item showed 1,452
  frames, then 1,753 three seconds later; full screen and the Computers
  list played; no stream closed; the server sent 10,530 frames and took
  10,523 acks. The rate is a simulator's. A9 added the list's full screen
  watching and driving to the set (`TC_TEST_OPEN=live-drive` takes over, taps
  the middle and types "Hi"); the test server's page answers `computer.drive`
  and counts the input that reaches its feed (`GET /video` `inputs`).

## Settings

`src/shared/video/settings.ts`.

- `work.browser.video`, on unless turned off: the box's browser runs headed
  on a private display so its picture is video. `work.browser.video { on? }`
  (admin) reads and sets it and says whether the tools are installed. It
  holds from the browser's next start.
- `computer.video.remote`: this Mac's or PC's windows may be watched from
  his other devices. Never set, it is on for a viewer on his own desktop's
  key alone (the box says so in the publish ask, `VideoPublishArgs.owner`,
  from `ownerReader`), never for a phone's or another lesser key, and off on
  a given computer (`videoRemoteOn`, src/shared/video/settings.ts;
  F-default-allow.md row 24); `'1'` is on for any viewer `mayWatch` admits,
  `'0'` off. It is `videoRemote` in the computer
  settings and is set through `computer.settings.set`, which is `local`: no
  key can turn it on. Settings → Computer use shows it as "Watch from my
  other devices". Off closes what is being published.
- `computer.screen.takeover`, off unless turned on: his Take over of this
  Mac's whole screen from another computer holds while he is using it here.
  `screenTakeover` in the computer settings, set only here; Settings →
  Computer use shows it as "Allow Take over while I'm using it", under the
  watch switch while that is on.

## The proofs

`bun run script:e2e-box-video` (scripts/e2e-box-video.ts) measures the box
through our relay and the stream's own socket: the real Chromium headed on
its display, the real engine, and a viewer that acks each frame as it
arrives. Scenes run five times each, turn about, pinned to cores of their
own; the medians are judged and the load average is printed beside them. It
needs the tools installed (`--data <userData>`) and touches nothing of the
box's live service.

Before its scenes it times the first frame, recorded and never judged:
`video.open` through the host's own `VideoRpc` and `BoxVideo`, as a client
key over the box's socket, to the keyframe at the viewer (which decodes
nothing: decode and draw are e2e-video-viewer's). Cold is the browser
starting for this open, its start and the page's load in the time; warm is
an engine the last viewer left warm; engine cold is the browser up and no
engine. After the cut scene it times how long an engine lives once its
viewer has gone. Both are in report.json (`firstFrames`,
`engineAfterViewerMs`).

Measured 2026-11-26 on the box (32 cores, no GPU), cores 24 to 31, scale 2
(2560×1600), load average 19.6 to 21.6 from other threads; one run, then the
same once more after the M12 changes:

| First frame, `video.open` to the keyframe at the viewer | Run 1 | Run 2 |
|---|---|---|
| Cold: the browser starts (up at 310 / 299 ms, the page loaded at 659 / 784 ms) | 738 ms | 951 ms |
| Warm: an engine left warm, median of 3 | 27 ms (23, 30, 27) | 32 ms (60, 16, 32) |
| Engine cold: the browser up, no engine, median of 3 | 55 ms (62, 55, 49) | 57 ms (57, 215, 54) |
| An engine after its viewer went | gone after 60.25 s | gone after 60.25 s |

The scroll scenes of those runs held 52.5 and 81.5 fps (medians, load 21 to
32): under the 100 fps rule, and below the 119.6 fps of Nov 20 at load 3 to
9. The cores the proof pins were shared with other threads' work; a run on a
quiet box is still owed.

Measured 2026-11-19 on the box (16 cores, no GPU), cores 24 to 31, load
average 11 to 15 from other threads. Medians of five runs of 15 s:

| Scene | Rule | Measured |
|---|---|---|
| A page of text scrolling every frame, 1280×800, loopback | 110 fps | 119.1 fps at 5.3 Mbit/s (runs 115.1, 119.7, 119.1, 117.9, 119.1) |
| The same: capture to relay | p95 under 15 ms | p50 1.8 ms, p95 6.9 ms (to the viewer 1.9 and 7.0) |
| The same: the engine's CPU | under 1.2 cores | 0.53 of a core |
| The same through 5 Mbit/s with 30 ms each way | 100 fps | 116.3 fps at 4.2 Mbit/s; to the viewer p50 41 ms, p95 76 ms |
| A link cut for 4 s | the stream closes | closed with `slow` (4107) after 180 frames |
| The next open after the cut | it plays | 181 frames in 1.5 s |

`--scale 2` (or 1.5) runs the display at that many pixels for each of the
page's. The rule to ship such a display: the scrolling page holds 100 fps
with the engine under 3 cores. Measured 2026-11-20 on the box (32 cores, no
GPU), cores 24 to 31, the three sizes taking turns (1, 2, 1.5) for five
rounds of one 15 s run each, load average 2.6 to 8.8 from other threads.
Medians:

| Display (scale) | Scroll fps (runs) | Engine | Bitrate | Capture to relay p50 / p95 | Thin link fps |
|---|---|---|---|---|---|
| 1280×800 (1) | 120.0 (120.1, 120.0, 119.5, 120.0, 119.8) | 0.47 cores | 4.4 Mbit/s | 1.1 / 1.7 ms | 120.7 |
| 2560×1600 (2) | 119.6 (119.7, 119.7, 119.6, 115.0, 119.3) | 1.63 cores | 12.4 Mbit/s | 5.0 / 7.2 ms | 118.9 |
| 1920×1200 (1.5) | 119.6 (120.0, 119.6, 119.9, 119.2, 118.7) | 1.13 cores | 16.6 Mbit/s | 3.3 / 5.9 ms | 119.7 |

Load average beside the scroll runs: 4.7, 4.0, 4.4, 4.5, 8.8 at scale 1;
4.2, 2.6, 3.8, 8.1, 6.1 at 2; 3.9, 4.5, 5.2, 6.5, 6.5 at 1.5. Each of the
15 runs also passed the cut and the reopen. Both larger sizes pass, so the
display ships at 2, the sharper. Its cost beside 1: the engine takes 3.5
times the CPU, and the browser takes about 0.08 of a core more while it
scrolls and about 120 MB more memory (1440 MB for the whole tree, under its
2048 MB cap). The thin link holds its 5 Mbit/s at every size: the engine's
rate control spends what the link has on the larger picture.

The capture time is the engine's, on the kernel's monotonic clock; the
script reads the same clock. The thin link is a proxy in the script between
the viewer and the relay, so the engine sees it only through the acks, as it
will through the tunnel.

The Windows service, `bun scripts/e2e-computer-win.ts --legs video`, in the
rig on 2026-11-19 (8 cores, no GPU, Windows 11 at 1280×800): a WinForms window
that draws a moving bar and a counter on a 10 ms timer, the box's own
`ComputerConnection` reading the records through a relay of the named pipe
over a second SSH tunnel (since replaced by the door's bytes connection,
docs/computer-protocol.md §29.1) and acking each one, 10 s per mode.

| Mode | Picture | Frames a second (the window drew) | Bitrate | Encode p50 / p95 | Capture | Encoder |
|---|---|---|---|---|---|---|
| `quality`, 20 Mbit/s asked | 962×632 | 34.6 (62.7) | 0.52 Mbit/s | 3.05 / 4.16 ms | Windows.Graphics.Capture on the Microsoft Basic Render Driver | software (Microsoft H264 Encoder MFT) |
| `budget`, from 8 Mbit/s | 962×632 | 35.8 (62.5) | 0.24 Mbit/s | 3.00 / 3.91 ms | the same | the same |

Checked in the same run: video named at `initialize` with the pipe joined;
one frame and no more before the first ack (the flow's window is one frame
until an ack comes back, then grows with the round trip); the first frame a
keyframe whose Annex B holds an SPS and a PPS; sequences 1, 2, 3 … with no
gap; every frame the size the start answered; nothing after a stop once the
frames in flight had landed; and `window-closed` when the window closed.
The capture is the limit: Windows.Graphics.Capture on the rig's Basic Render
Driver gave about 37 pictures a second of the 63 the window drew, none of
them dropped on the service's side; 120 a second was not seen.

Not proven: the stream through the real Cloudflare tunnel (it is first seen
after the owner installs the tools and updates the box), and the box's
browser stream through the desktop's viewer (the viewer below ran on a Mac
window's stream only).

### The desktop viewer's latency on Linux

Run `xvfb-run -a bun scripts/e2e-video-viewer.ts --latency <before-commit>`
through `heavy` on the box. The script alternates the two viewer versions
on an even loopback link and on one where the proxy delays every eighth
frame by 60–100 ms. It replays the recorded box stream in isolated Electron
(`scripts/fixtures/video/box-stream-2560.nsl1`, 180 frames of a calm page at
the box's shipped 2560×1600, recorded with `bun scripts/e2e-box-video.ts
--record <file> --frames 180 --scale 2`; until Nov 26 it replayed the phone's
1280×800 fixture, which stays at that size for the Swift tests)
and reports arrival-to-draw and pointer event-to-worker handoff times.
The report records timing without thresholds.

### The desktop's viewer, on the Mac

`bun run script:e2e-video-viewer` (scripts/e2e-video-viewer.ts): the
viewer's own worker (`video.worker.ts`, bundled with `bun build`) in an inert
Electron window of the checkout (an accessory app, never focusable, shown
without being made key), on a stream of TC Probe `--busy` from the real
tc-computer through the in-process host of §30 "Measured". The page hands
the worker a canvas and posts `surface`, `open` and `bind` as streams.ts
does; `count` and `closed` come back through its console; the viewer's
waits are read at the host from the acks. `TC_VIEWER_PROBE=1` puts a shim in
front of the worker that counts its frame clock, decoder and socket.

2026-11-19, M4 Max, the window on the 144 Hz display, load 5.6, a 2560×1664
`quality` stream (`avc1.640034`), 10 s after 2 s each:

| | Rule | Measured |
|---|---|---|
| Frames drawn a second | 110 | 117.0, pass |
| The same, the page's main thread burning 8 ms of every 16 (62.5 times a second) | holds | 117.4, pass |
| The viewer's wait, arrival to draw, p50 / p95 | | calm 2.2 / 5.8 ms; busy 2.1 / 4.3 ms |
| `closed` | never | never, pass |
| `VideoDecoder.isConfigSupported` | | yes; with `prefer-hardware` yes |

The first runs drew nothing: the worker took the keyframe and the decoder
gave no frame back, so no ack went and the service ended the stream after
three seconds. Chromium's hardware decoder held every frame of a 2560×1664
stream whose SPS says nothing of reordering (0 out of 6 until `flush()`, at
1280×832 and in software each came back at once); with the SPS rewritten
(§30 "The encoder") each came back at once. A viewer that joins more than
three seconds after `video.open` is ended the same way, with `error`: the
app's viewer opens its socket as soon as `video.open` answers.

### A whole screen, on the Mac

`bun run script:e2e-video-viewer -- --screen`: a Mac's whole screen through
the box to the viewer's worker, watch only. The box and the Mac are two
hosts in one process, as `screen.test.ts` has them, with the real
tc-computer in place of the fake service (scripts/lib/screenRig.ts): the
Mac's `ScreenVideo`, `ScreenDrive` and `VideoPublisher`, and the box's
`RemoteAuth` on a database of its own, relay, `VideoPublishing` and
`ScreenWheel`. A key named "MacBook Pro" asks `video.open { threadId: key,
computer: key, maxEdge: 1920 }`. The worker plays in the same Electron
window, never shown: a window on screen, even a see-through one, puts each
frame it draws back into the screen it captures, and the stream never rests
(69 frames a second with nothing moving). A stage window covers the main
display above every other window, square and 40 points past each edge, so
the screen moves only when the proof moves it: a bar a step each refresh,
then no frame asked at all. The run posts no input; the wheel refuses a Take
over. It keeps the idle gate, since the stage covers his screen.

2026-12-17, Mac17,11, the built-in display at 120 Hz (1800×1182 points),
load 4 to 6; runs 5 and 6, the same each time:

| | Rule | Run 5 | Run 6 |
|---|---|---|---|
| `video.open` to the worker's first draw | a first frame | 297 ms | 296 ms |
| The picture | long edge at most 1,920 | 1920×1260 | 1920×1260 |
| The box's stream, the Mac's sign | `watch`, group `screen:<envId>`; `screen: true`, not driving | yes | yes |
| Drawn while the stage moves, 10 s | 30 a second | 108.1 (the service sent 108.1) | 108.5 (sent 108.6) |
| Still, 10 s after 2 s to settle | 8 seconds with no frame | 8 of 10: 39 frames, a burst of 35 over 291 ms at 0.9 s and 4 at 1.4 s | 8 of 10: 38 frames, 34 over 288 ms at 0.9 s and 4 at 1.4 s |
| His Stop on the Mac | `closed` 4100 at the viewer | 3 ms later | 3 ms later |

Two findings. The service drops a picture with the same pixels as the last
only after a rest of 150 ms (`sharpenAfterMs`); samples that come closer
together are all sent, changed or not, so the still screen is silent only
because macOS sends no sample. And each still phase has one burst, about
2.9 s after the bar stops, on the same schedule each run; its source is not
found (the stage's own page after its motion ends is the first suspect; a
run without `will-change` on the bar was cut short when he came back).
Before the stage was squared, his windows showed past its rounded corners
and a strip at the right edge, and their motion kept it at 36 frames.
macOS's screen recording dot sits above every window and is in the picture.

## What is unproven

Each layer has its own proof above. These joints have none yet, and each
is first seen in the owner's own use:

- **The whole desktop app on a real stream.** The host and its sockets are
  proven with real servers, the Mac's service and host path on the Mac, the
  viewer's own worker in Electron, and the renderer's wiring over fakes. No
  run has had the installed app's Computer section, browser canvas or
  Computers page play a real stream.
- **The box's stream in the desktop's viewer.** The viewer's proof ran on a
  Mac window's stream; the box's ran against a script's viewer. The box
  engine's SPS is checked to carry what the Mac's decoder needed
  (`videoLive.test.ts`).
- **The box through the real tunnel.** The thin link in the box's proof is a
  proxy in the script.
- **Driving from a real window.** The host's side is proven on the box with
  the real browser and engine, the renderer's over fakes.
- **A Mac's window watched from another device.** The publish leg is proven
  between two hosts on one machine with a recorded stream, not from a real
  Mac through the real box to a real viewer.
- **The Mac's encode time.** The rule is a p95 under 12 ms at 2560×1664; it
  measured 9.0 ms in one quiet run and 12.38 ms in another.
- **Windows.** No hardware encoder (the rig has no GPU), no PrintWindow
  fallback (Windows.Graphics.Capture worked), no viewer on a real PC, and
  37 frames a second, the rig's capture limit, not 120.
- **The phone.** A simulator only: no real iPhone, no mobile data (the
  simulator has no metered link, so the tap to start was not shown), no
  Mac reached through the box. The failed re-read line in the browser item
  was built after the proof's shots and is covered by its model's test
  alone.
- **A Mac's whole screen driven for real.** Watching is proven on a real
  Mac: the real capture through the box's and the Mac's host code, in one
  process, to the viewer's own worker (`e2e-video-viewer.ts --screen`). The
  Take over leg is proven between two hosts with the fake service
  (`screen.test.ts`) and the Swift side by its tests. The desktop's tile is
  proven to ask for it (`computerVideo.screen.dom.test.tsx`, over a fake
  link). No input was posted on a real Mac, no screen has crossed the real
  box or a real link between two machines, and no window of the app has
  drawn one.
- **Screen Recording turned off while a stream plays.** A stream that
  starts with the grant off is refused with `permission`. Whether macOS
  stops a running capture with the code the service reads as `permission`
  was not tried; it may end with "The preview stopped" instead.
- **A live Take over press.** The press was not made in a real window on a
  Mac's screen, the Windows VM or the box's page. `scripts/e2e-screens-bench.ts`
  re-enacts it through the real relay, tickets and sockets, and for the box
  through a real Xorg display and engine with the pointer read back.
- **Sharp by default on physical displays and native capture.** Measured
  end-to-end on real Linux Xorg + Chromium + `relay-engine` + `VideoRelay`
  (`scripts/e2e-screens-bench.ts --sharp`, 2026-12-21, before `f3170d212` →
  after `r9-screens-sharp`, baseline `BROWSER_TUNE` 1/8/20 and `vmEngineTune`
  1/12/40 unchanged):

  | Scenario | Encoded (B → A) | Rest SSIM / Edge (B → A) | +1s SSIM / Edge (B → A) | FPS (B → A) | Delay p50/p95 ms (B → A) | Jitter p95 ms (B → A) |
  |---|---|---|---|---|---|---|
  | Box browser (loopback) | 2560×1600 | 0.865/77.4% → 0.860/76.7% | 0.881/81.9% → 0.887/82.8% | 119.7 → 120.0 | 3.3/4.8 → 3.2/3.9 | 9.5 → 9.0 |
  | Box browser (8M/50 ms) | 2560×1600 | 0.869/78.7% → 0.881/80.7% | 0.854/77.1% → 0.835/76.1% | 118.8 → 120.5 | 39.2/77.2 → 37.5/79.9 | 12.0 → 11.1 |
  | Box browser (5M/60 ms) | 2560×1600 | 0.869/78.5% → 0.879/80.6% | 0.774/63.2% → 0.780/65.0% | 117.1 → 116.1 | 42.7/114.7 → 42.7/111.5 | 12.2 → 12.2 |
  | Box browser (2M/80 ms) | 2560×1600 | 0.859/76.3% → 0.890/82.1% | 0.731/54.5% → 0.741/57.9% | 94.7 → 96.6 | 53.4/657.6 → 50.3/632.4 | 29.2 → 27.2 |

  `BROWSER_TUNE` (`1/8/20`), `vmEngineTune` (`1/8/20`, `1/12/40`), and VM
  `GUEST_CAPS` (`7,720,704`) are unchanged from baseline; the box-browser and
  VM rows match baseline within single-run variance (`119.7–120.4 fps` browser
  loopback/8M, `59.1–60.0 fps` VM loopback/8M, zero drops). Mac VideoToolbox
  (`2560/40M + 1.5× still`) is measured directly on an M5 Pro Mac mini in both
  realistic and worst-case tables above (committed `capture-proof --sharp-bench`).
  Still unproven on live hardware: live Mac Screen Recording capture of his
  active desktop (isolated builds lack the privacy grant), Windows native
  `tc-computer-win` hardware MFT encoding (no Windows GPU host; Rust logic is
  unit-tested), and a visual check on his physical ASUS 6K display.

## What this cannot stop

- A process of the `agents` user on the box that reads an engine's token
  file can reach that engine, as it can reach DevTools today.
- A desktop's own local socket has no key. Any process of that user on that
  machine can ask for what the desktop's own app can. That is the app's
  existing rule for the local socket, not a new one. The only source that
  takes input is the box's, and the box's local socket gets no stream.

- A held submit ends the pane's video and the canvas shows the kept
  picture, but the Computer section, the full view and a Computers tile can
  still show that page live (as the 4 fps picture, or as video opened
  later). No act runs from there; the primary still waits on the kept
  picture.
- Nothing caps how many streams one of his keys may open, beyond the box's
  four engines. Each costs a capture and an encoder on the machine that
  serves it.
- The refused apps are the host's short list (TempCode itself). A thread
  that read a password manager's window streams it, as the 4 fps preview
  shows it today.
- A menu or a notice of a page behind the curtain can be in one frame: the
  display shows it before the manager hears of it and puts it behind.
- While he drives, a menu another thread's agent opens within two seconds of
  his own input is taken for his and shows over his page. Nothing on the
  display says whose a menu is.
- A headless start after a headed one takes back the preferences the headed
  start wrote. What he changed in the browser's own settings while he drove
  stays.

## Tests

- The Mac's service, `sh scripts/computer-test.sh` on the Mac:
  `FlowControlTests` (every case of screen-relay's flow test),
  `VideoWireTests`, `VideoPipeTests` (a real socket pair), `FramePacerTests`
  and `StillWindowTests` in ComputerServiceKitTests; `AnnexBTests`,
  `VideoGeometryTests`, `SamePixelsTests` and `VideoEncoderTests` (the real
  VideoToolbox encoder on pictures made in the test) in CaptureTests;
  `VideoServiceTests` (the handlers over fakes and a socket pair) in
  ComputerServiceTests. The live proof is `bash
  scripts/mac/proof-computer-capture.sh --scenes 20,21`, which shows a
  window and so runs only after five minutes with no input.

- The Windows service, `cargo test` in `native/tc-computer-win` on the box:
  `flow.rs` (every case of screen-relay's flow test), `video/wire.rs`,
  `video/pacing.rs`, `video/annexb.rs`, `video/picture.rs`, and
  `tests/video.rs` (the handlers over a fake desktop and an in-memory pipe).
  The live proof is `bun scripts/e2e-computer-win.ts --legs video` in the
  rig.
- The phone, `swift test` in ios/TempCodeClient: `VideoTests` (the wire, the
  player's rules, the access units), `LiveVideoTests` (a stream over a
  scripted socket; `reopens`; input on a drive stream with the frame's
  generation, and `video.paste`), `VideoInputTests` (the input records byte
  for byte as `encodeInput`; a tap, a drag, two-finger scroll, a long press,
  the key records and the paste runs) and `ComputerTilesTests` (the tiles,
  which take over, by what name, and `find`)
- `src/shared/video/nsl1.parity.test.ts`, `src/shared/video/access.test.ts`
- `src/shared/video/guestSize.test.ts`: his three screens, Sharp and Faster,
  the floor, the shape, the cap's steps, the 400 ms and 16-point rule
- `src/main/server/remote/auth.test.ts` "stream tickets", and the key's
  client kind under "pairings"
- A whole screen: `src/main/server/video/screen.test.ts` (the box and the Mac
  in one process over real sockets and the fake service: the screen at 1,920
  and 2,560 at most, no input on a watch stream, Take over and Hand back with
  every key let go, the refusals while he is there, locked or the switch is
  off, the grace after the last stream, the judge's order);
  `src/renderer/src/lib/screens.test.ts`, `ScreenBar.dom.test.tsx`, the
  Locked plate and a refusal's words in `ComputersView.dom.test.tsx`; the
  tile's real `useLiveStream` asking `video.open` at 1,920 at most and a
  refusal kept, never the 4 fps picture, in
  `lib/computerVideo.screen.dom.test.tsx`; a screen's refusal and its
  stopped faces in `lib/video/streams.test.ts`; `screenRefusedWords` in
  `src/shared/video/screen.test.ts`; Show screen in
  `ComputerMenu.dom.test.tsx`, ⌘ on a Mac's screen in `videoInput.test.ts`;
  the Mac's `ScreenInputTests` and `ScreenServiceTests`;
  `scripts/lib/screenQuiet.test.ts`, the `--screen` proof's measure of a
  still screen (quiet seconds and bursts)
- `src/main/server/video/relay.test.ts`: the relay and the RPC, with fakes;
  the stream his last input came on, `accepts`, and `video.size`'s gate
- `src/main/server/video/video.server.test.ts`: two real servers, one with no
  desktop reached over keys and one with a desktop on its own socket; the
  upgrade's refusals, revoke, the preview's gate, and that no key sets
  `computer.video.remote`; a fake source that takes sizes: the ask, the
  `resized` close, the stream opened again at the new size, and the refusals
  (a watch stream, a second device's, a phone's key, a key without
  `approve`, `unsupported` from a source that cannot size)
- `src/main/server/computer/preview.test.ts`: a key never gets a person's
  windows; the box's browser goes to a key that may watch
- `scripts/work-tools/installer.test.ts`: the `build` kind, and the
  manifest's pins
- `src/main/server/computer/videoFeed.test.ts`: a window as video over the
  fake service (frames, acks, the window of eight, refusals, ends, a change
  of window, the click)
- `src/main/server/video/publish.test.ts`: the publish leg between two
  hosts in one process, with real sockets on both legs and the fake
  service as the encoder: frames arrive, acks reach the encoder, the switch
  off refuses and closes, a revoked key closes, the publish upgrade's
  refusals; `src/main/server/remote/relay.test.ts` "video.open … on the box"
- `src/renderer/src/lib/video/`: `pacing.test.ts`, `player.test.ts` (the
  stream's rules over a fake socket and decoder), `streams.test.ts` (the
  registry and the retry rule), `videoInput.test.ts` (raw motion, the cap,
  button order and fallback)
- `src/renderer/src/surfaces/threads/computer/ViewportVideo.dom.test.tsx`
  (live, ended, gave way, shown again), `FullWindow.dom.test.tsx` (its
  size, its caption's fade, its controls, Escape),
  `src/renderer/src/surfaces/ComputersView.dom.test.tsx`,
  `src/renderer/src/lib/computers.test.ts`
- `src/main/server/browser/box/`: `display.test.ts`, `chromium.test.ts`,
  `engine.test.ts` and `video.test.ts` with fakes
- The same folder, live where the tools are installed
  (`TEMP_CODE_TEST_VIDEO_TOOLS=<userData>`, else skipped): `headed.test.ts`
  (the window manager and the stage against the real Xorg, Chromium and
  engine at scale 1: the page alone at 1280×800, what stays behind the curtain, the
  keyboard, menus, the closed page), `headedService.test.ts` (the service's
  acts on covered pages), `videoLive.test.ts` (frames, input, paste, take
  and hand back through the relay), `headedScale.test.ts` (the display at
  scale 2 and 1.5: the dummy driver's mode, the page at 1280×800, the window
  manager finding the stage's windows, the agent's pictures in page units).
  `TC_BOX_HEADED=1` runs the box browser's older tests headed.

The live tests need the tools installed and skip without them. Point them at
an install with `TEMP_CODE_TEST_VIDEO_TOOLS=<userData>`:

- `headed.test.ts`: the real display, Chromium and engine. The viewport
  reads 1280×800, the engine's picture equals DevTools' own picture of the
  page, a new page lands under the watched one, the carrier stays off the
  screen, the toolbar shows while he drives, the preferences are read back
  from the running browser.
- `headedService.test.ts`: two threads through the box's own sessions; all
  one does to its page leaves the other's on top.
- `videoLive.test.ts`: the host's own wiring end to end. H.264 frames
  arrive, a still page falls silent, `take` and `moved`, the owner's row,
  his clicks, keys and paste land in the page, hand back.
- `TC_BOX_HEADED=1` runs the browser's existing tests headed too (the
  service, the hold, the outbox, the preview, the Outlook carrier).
