# Masters in the Mac's menu bar

Lane D5 of the Docket Philosophy batch
(.temp-code/plans/docket-philosophy/COMMON.md). He asked, in October, how to
see "after quitting tempcode the status and that everything is working". The
phone has Live Activities; the Mac had nothing while Docket's window was
closed. Now a menu bar item lists his live masters on every host this Mac is
linked to.

## What he sees

- **The glyph** is Docket's slabs as a template image, so it follows the
  menu bar's colour. It changes only when a master needs him: the same slabs
  with a dot on the top right corner. No number, ever. It is drawn in code
  (src/main/trayGlyph.ts, a rhombus and two bands on an 18 pt square,
  rasterised at one and two pixels a point), so a code-only update carries
  it; a picture in the bundle's resources would need a signed release.
- **The menu** is built as he opens it, so an age is true without a timer.
  Top to bottom (`trayMenu`, src/shared/mastersMenu.ts):
  1. the masters that need him, each its title with what he must do under it;
  2. a rule, then the other masters at work, each its title with its own
     status line and that line's age under it, "Landing the last three
     lanes, then the gate (4 min ago)";
  3. a rule, one greyed line per host whose link is down that holds rows,
     in its one state's sentence ("The box is offline", "Mac mini no longer
     lets this computer in"; `awaySaid` in mastersWatch.ts over
     src/shared/hostState.ts, from the peer link's `refused` and
     `downSince`; its rows stay as last heard), then "Capture" where this
     computer has it (a press aims as the double ⌘ does, no window opened;
     `beginAim`, docs/agents/capture.md) and "Open Docket".
  With none: "No masters at work". No counts, no headings, no host names on
  a row. Each group is sorted by title, so a row keeps its place between
  looks. A title is cut at 60 characters, at a word (`fitLine`). The line
  under a title is the item's `sublabel` (macOS 14.4 and later; older
  systems show the title alone). macOS wraps it at about 50 characters (a
  294 pt menu on macOS 27), so it is held to 96, two lines at most, and an
  age's words are tied together so "(6 min ago)" wraps whole.
- **A press on a row** opens that master in one of the app's own windows:
  the one he had in front last, shown and restored if it was hidden or
  minimized, else the saved windows, opened (`openWindow` in tray.ts;
  never a helper's window such as the full editor, which a Dock click's
  `activateWindows` would count). Main sends `tray:open` with the session
  id and its host's id to that window once it said it listens
  (`tray:ready`, sent when App subscribes through `window.api.tray.onOpen`);
  a press made with no window waits for the new window to say so. App
  opens it with the handler a click on a row uses
  (`onSelectHistorySession`). A window the press itself opened may not
  have its host's list yet, and the launch mirror holds no row for a master
  pinned while the window was closed: then `openFromTray`
  (lib/trayOpen.ts) puts a provisional entry on that host first, so the
  tab stands and the host's list fills it when it lands; a host the window
  has not heard of yet is named by its own id, which is the name it joins
  under. The press also tells the watch he has seen that master's failure
  (`MastersWatch.ack`; the Masters page's Run again acks the failed step
  alone, `only: 'step'`).

## Which masters, and what a row says

The rules are pure, in src/shared/mastersMenu.ts, under test beside it.
The ones the Masters page reads too (`masterLive`, `needsOf`, `stateWords`,
`nextExpiry`, the held brief's types) are src/shared/mastersRules.ts, a
file a window's first paint can load; mastersMenu.ts gives them out under
the same names. The page's own rule is src/shared/mastersPage.ts
(docs/agents/master-threads.md "The Masters page").

- A master is **listed** while it needs him, or is at work (`masterLive`):
  its own turn is on or paused (`starting`, `running`, `waiting`,
  `watching`, `paused`), or a thread of its batch is still out
  (`threadOut`: a turn on, `queued` or `paused`, on any host; the rule
  sessions.ts `backgroundOf` counts a local batch by), or a step of its
  batch's end runs (`MasterBrief.runningStep`, from the first answer and
  every `batch` push): a master whose harness died while the tests run is
  listed as at work, its line the step ("Tests running", `restWords`).
- A master **needs him** (`needsHim`, the first of `needsOf`, which the
  Masters page lists whole), in this order of what the row says:
  1. a needs-you item it raised (`needs_you`, M1): the item's title, the
     oldest open one; an expired item is dropped at once;
  2. its own question or approval (status `waiting`): "Needs you";
  3. a batch thread that waits on him: "<its title> needs you";
  4. a failed step, the newest: "<step> failed", the step said as the
     board says it (src/shared/stepWord.ts: the stored "Gate" is "Tests");
  5. its own failed turn: the failure's summary. A stop with no verdict is
     no failure (Stopped is a muted state, and most often his own press):
     such a master says "Stopped" while its batch has threads out, and
     calls nobody.
  The first three stand until answered. A failed step and a failed turn
  stand until he has seen them (`HeldMaster.seen`): he read the master as
  it stands while it held them (its read mark, `readAt`, moved forward and
  left nothing unread; a late mark for an older look sees nothing), or
  pressed its row in this menu. One he has seen does not call him again when other news
  makes the master unread (its own update resets the mark, read-and-unread.md); the same step failing again later is a new failure. A
  master first met already read is taken as seen, so a batch he left dead
  never holds the glyph; a read mark that moved while the link was down
  counts at the next answer. A failed turn is told from the next by its
  summary alone (a meta carries no time for it): a retry that fails in the
  same words while no push of the retry was heard reads as the one he saw. What he has seen is this app's memory, kept while
  it runs. A usage cap (`rate_limited`, `quota`) is said on the row and
  never calls him: it clears on its own.
- A row that needs nothing says a failure's summary if one shows, else the
  master's status line (the first line of its notes' State, M1) with its
  age (`ageWords`: "just now", "38 min ago", "1 hr 10 min ago", "3 days
  ago"), else the
  status vocabulary's word (docs/DESIGN.md: Working, Watching, Paused,
  Queued), else "Waiting on its batch". A master at work whose host can
  say when its batch will be done leads its status with it, on this Mac's
  clock: "Done about 9:40 AM. Landing the last three lanes (4 min ago)",
  and with no status says the finish alone. A finish that has slipped
  says by how much, as the board's head does ("Done about 10:30 AM, 45
  min later than planned"), and one whose moment has passed with no new
  one is not said (`finishOf` in mastersRules.ts, `finishWords`,
  etaWords.ts `etaLive`; never on a row that says a need or a failure).

## Where the masters come from: pushes, never a poll

`MastersWatch` (src/main/server/mastersWatch.ts) holds a `MasterBrief`
(contract-batch.ts) per unarchived master per host: its title, status,
status line and its time, open needs-you items, newest failed step, failed
turn, read mark, and the threads of its batch still out, each with its
state and its host. For the Masters page it also holds the master a
sub-master sits under (`parent`, from its meta), the thread that blocks its
batch's end (`blocked`, the engine's own word with the thread's title;
`blockedOf`) and what its batch landed
(`landed`: the count of every landing, the two newest titles of the threads
the host can still name, when the engine finished; `landedOf`, from
`Batches.peek` in the answer and the `batch` push after), all additive: an
older host sends none of them. The menu bar item reads none of the three. The count is the batch's own record
(`BatchState.landedCount`, additive), since a state's `landed` leaves out a
thread the host no longer names: the first answer and a later push say the
same number. `eta` is the batch's finish as its host shows it
(contract-eta.ts): in the answer as it stood then, and kept current by the
`master-eta` push, which a host sends to every socket when the time as it
is said moves, comes or goes (docs/agents/etas.md "Kept current").

- **One ask per link.** When a saved host's link comes up, and for this
  host at the start, it asks once: this host's answer from `mastersBrief`
  (src/main/server/mastersBrief.ts), another host's with `batch.masters`
  on the main process's own peer link (remote/peers.ts; not relayed, not
  in the phone's contract). The answer (`MasterBriefs`) is the host's
  masters and `out`: its own threads still out of batches whose master
  lives on another host. A host says it offers the read with `masters` in
  its hello's features (`HOST_FEATURES`); one that does not is left out,
  with no retry. An ask that finds the link down is no answer: the host's
  rows stay as last heard.
- **An answer is the host's whole word.** Its masters replace what was
  held of them (what he has seen, and other hosts' word of their threads,
  carried over: `adoptBrief`), and `out` is taken as what stands now
  (`reconcileThreads`): each thread named is out as it says, and any other
  thread of that host a master elsewhere holds is not out, whatever was
  heard before. So a thread that ended, or asked, while its host's link
  was down is right again at the link's return. The watch keeps each
  host's `out` (mastersWatch.ts `outs`, moved by that host's own `session`
  pushes through `foldOut`) and lays it over the briefs of any host that
  answers after it while its link is up, so the order two hosts answer in
  at a start never hides a question or brings back one he answered (R1-S3).
- **The read changes nothing on the host.** Every part of it is a plain
  read: the threads undecorated (`registry.listRaw`; decorating a watching
  master, which a batch thread may itself be, loads its batch into the
  engine, and the stall watch tells the master of every batch the engine
  holds), the batch's steps and needs through `Batches.peek` (the held or
  stored row, not loaded), the far threads from this host's record, and
  the line through `BoardDigests.lineOf` (no batch movement). So being
  asked starts no turn. One timer and one push can follow, for a pending
  read: a line the reader worker cannot give now is none in that answer,
  the digests read it again every `STATUS_RETRY_MS` (5 s) until it lands,
  and then push it as `master-line` (`onLineRead`) to this host's own
  watch and to every socket that asked `batch.masters` (a peer's menu bar,
  a Masters page). The socket is marked as the ask comes, so a line that
  lands while the answer is still on its way is folded over it.
- **Then only pushes the link already carries** (`foldMasterPush`):
  `session` and `sessions` move a master's title, status, failure and read
  mark, drop an archived or unpinned one, and move a batch thread's state
  on its master, whichever host holds the master; `notes` moves the status
  line and its time; `master-line` sets a line its host could read only
  late, and its time; `batch` moves the needs-you items, the failed step
  and the threads; `session-removed` drops rows. This host's own listeners
  (`registry.onMeta`, `registry.notes.onChange`, `batchRuns.onChange`,
  `etas.onFinish`, `registry.onRemoved`, `boardDigests.onLineRead`) are
  folded as the same pushes.
- **A step's output never crosses the link.** A socket registered as a
  computer (`peer.register`) hears no `batch` push before it asks
  `batch.masters`, and then one only when the state moved beside its
  steps' `log`, `logCount`, `progress` and `detail` and its threads'
  `seenAt` (`withoutOutput`, boardWatch.ts); those are left off what it is
  sent. They are taken off by name, so a new field of the state reaches the
  reader; one that moves with every line belongs on that list. An ask starts
  the comparison over, so a computer that asks again after a `resync` hears
  the next change whatever it was sent before. A phone, a window and a
  relayed lane hear every change whole (batchPushes.server.test.ts).
- **A thread's own host is believed over its master's.** A master's host
  holds only a record of a thread on another host, refreshed now and then.
  Once the thread's own host has said its state (`HeldThread.direct`), that
  stands over the record (`mergeThreads`) in every later `batch` push and
  every later answer from the master's host, out or not, for as long as
  the record still lists the thread; its removal on its own host is kept
  the same way.
- **A host is asked again** only when it says so itself: a `session` push
  names a master this side holds no brief of (a thread pinned as a
  master), or a `resync` says the host shed pushes this socket was too
  slow for (wire.ts `SocketBudget`); what it pushed before the `resync` is
  dropped from any answer still on its way. Once for the burst.
- **An answer is folded over only itself.** Pushes that arrive while an
  answer is on its way are folded again over it: the asked host's own
  over what it just said, and another host's word of a thread over the
  asked host's fresh rows alone. An older answer never rewinds another
  host's rows.
- **A sub-master is both.** A root thread pinned as a master that also
  sits in a batch moves its own row and its place in its parent's batch
  with one push (`foldMeta`).
- **A host that leaves the saved list** takes its rows at once, and its
  word of threads in other hosts' batches (`Peers.onRemoved`,
  `hostsMoved`); one whose link is only down keeps them as last heard.
- **No timer** but one to the soonest needs-you expiry, which changes the
  glyph with no push. The glyph is looked at again 250 ms after a change,
  once per burst. No harness is started by any of it.
- **Off** (the setting, a platform with no item) the menu bar item lets go
  of the watch. It runs while anyone holds it (`hold`, `drop`): the item,
  and the windows, whose Masters page and rail mark read the same briefs
  (mastersFeed.ts). With no holder it holds nothing and drops every push
  at its first line. Turned on while a window already holds the watch, the
  item reads the glyph from what is held at once: no push need come first.

**What it costs idle** (the fold, measured 2026-12-06, bun on the box, 58
masters held, 60 threads out each; the whole app on a Mac is under Proof):
1.3 µs for a push about a thread of no master, 25 µs for a batch thread's
or a master's; the glyph check is 0.3 ms, at most four times a second. With
no pushes it does nothing: no request, no timer, no wake. The link itself is
the app's own and was there before (docs/agents/linux-agent-host.md).

## Known gaps

Left open at the review's cap (council, 2026-12-06: Opus 9, Sol 7), both
rare and both righted by the next push:

- **A late read mark on a paused master.** A step that fails while the
  master is paused does not move the master's `updatedAt`; a read mark for
  the look before the failure, arriving late, equals it and counts as
  seeing the failure.

## The setting

Settings › General › Menu bar › "Show masters in the menu bar"
(`general.menuBar` in lib/settings/map.ts, drawn by `MenuBarSection` in
surfaces/settings/General.tsx; on a Mac's desktop window alone). It is this
app's own on this Mac: the window asks main over `tray:get` and `tray:set`,
and main keeps it in the host's settings table under `tray.masters` ('0'
off, on by default). Off destroys the item and stops the watch at once; on
makes both again.

## Windows

Not built. Electron's Tray runs there, but a template image is the Mac's
alone, so Windows needs its own glyphs for a light and a dark taskbar, a
click that opens the menu (a left click opens nothing by default) and a
proof in the rig. `traySupported` is the one gate.

## Proof

Unit: src/shared/mastersMenu.test.ts (the needs-him rule, a failure he
has seen, order, words, the fold, a thread's own host over its master's
record, the menu), src/main/server/mastersWatch.test.ts (one ask per link,
no ask for a push it can fold, a push that lands during an ask, an older
answer and a newer one, `resync`, a link down, a host removed, a press,
off), batchNeeds.test.ts (`peek` loads nothing and reads no thread),
src/main/trayGlyph.test.ts, lib/trayOpen.test.ts, General.dom.test.tsx.

A real server: `bun run script:e2e-tray-masters` seeds two masters
(scripts/lib/trayMastersSeed.ts), starts the server on them and checks the
rows through every kind of change; a second socket asks `batch.masters`
once and then only folds what the server pushes it, as a peer link does,
and must end with the same rows.

A real menu bar, on the owner's Mac (macOS 27.2, 2026-12-06, an isolated
dev instance seeded by `bun run script:seed-tray-masters -- --user-data
<a folder under /tmp> --reset`, driven through Accessibility): the glyph
lit and unlit beside the other menu bar icons; the menu with both rows,
their lines and the rules; a press on a row with the window closed (a new
window, the master open, about 1 s), open (0.56 s) and minimized
(restored, 1.1 s); Open Docket with no window; the setting off and on.
With the window closed the main process idled at 0.66% CPU with the item
on and 0.72% with it off (a minute each, no host linked): no cost that
shows. A dev build answers `debug:tray` (the menu as data, whether the
glyph is lit, where the item sits) and `debug:tray-open`.
