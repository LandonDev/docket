# Navigation: the doors, the one picture, parking, kept places and the budgets

How Docket moves from place to place, and what keeps each move fast and soft. Built by plan-WKqleZ88hQFM
(".temp-code/plan-WKqleZ88hQFM.md"); its measurements are `.temp-code/plans/nav/BASELINE.md` and the record of
what landed is `.temp-code/plans/landed/NAV-smooth.md`.

## The doors and the one picture

A place is a workspace, the Chats, the Work Chats, a Work view or a top page (Today, Projects, Review). A door that
moves the window to a place of the other kind (code ↔ Work) calls `changePlace(kind, run)` (lib/placeScheme.ts; its body is lib/placeChange.ts, a chunk asked for as placeScheme loads, so the first paint does not carry it; before it lands the writes are made at once): the
rail's workspace rows (`onSelectProject`, also `workEnterPort`), the Chats and Work Chats rows, and a thread opened in
the other kind's place (`onSelectHistorySession`, which notices, search, Back and Forward go through). Where the
place's theme differs, the window's last picture is taken first and the door's whole commit lands inside the view
transition's callback with the theme's class, so one dissolve (`--dur-dissolve`, 240 ms on `ease`) carries the old
place in its theme into the new place in its own. Everything else is at once. A page entering a job hands its own
view to the port (`workEnterPort.get()(path, after)`), which lands it in the entry's commit; Review's ways into a job
call `changePlace` themselves. Not yet wrapped, so they still dissolve the theme alone after the place has changed, as
every door did before: Work search's open (work/search/open.ts), a thread started from Work in a code workspace
(`workStartPort`, which must answer its draft's id at once), `revealPort`, and a subagent's pane. The rules (quick changes, a press
during the dissolve, the kept hover, failure) are in [appearance.md](appearance.md) "One picture: `changePlace`".

In One Docket a workspace tab is a door too. Its press reopens the pane last shown in that workspace
(oneDocket/navigation/lastPlace.ts): a thread through `onSelectHistorySession`, a file tab through `restorePlace`,
else the rail's row. Each takes the same `changePlace`, so the motion is the one dissolve.
[one-docket.md](one-docket.md) "A tab reopens on the pane left in it" has the rules.

- `settleColours()` finishes the colour transitions a flip starts; no rule holds transitions off.
- Monaco and the terminal read no style on a flip (both palettes kept per theme).
- `lib/pressThrough.ts`: a press during a dissolve ends it, and a rail row (`[data-nav]`) under it takes it.

## Parking

A tab behind the shown one, the tab under a Work view and the board under a page are parked: kept mounted under
`content-visibility: hidden` and marked `data-parked`, with no `inert` or `aria-hidden` (each inherits, and restyled
the whole tab as it parked and came back). Focus inside what was just parked lets go in the same commit
(`leaveParked`, one layout effect in App). Readers ask `closest(PARKED)` (lib/parked.ts).

## The first frame never waits

A thread whose meta the rail holds opens in the press's own task (`heldSession`, App.tsx) and loads its rows under the
pane's bones; a landing that had to ask drops the answer if he went elsewhere. Every warm-up waits in one preload queue
(lib/lazyChunk.tsx): one import at a time, in an idle slot, none within `PRESS_QUIET_MS` of a press. A Suspense
boundary whose code is in hand mounts in one pass (`settled` thenables); a cold one goes through Suspense and its
hold, which keeps a picker a menu opens from taking focus before the menu gives it back (J31).

## The press and the warm

- Rows with no rival gesture act on a primary, unmodified mouse press (`actOnPress` on `RailRow`, lib/pressAct.ts):
  a Work view's row, Today, Projects, Review, the Chats rows. The click of the same gesture is ignored.
- Workspace rows keep the release (they drag); their rest of 150 ms, focus and press warm the place
  (lib/placeIntent.ts, off the first paint): the landing thread's rows, a job's saved view chunk and LifeOS session.
- Header strip chips (`ThreadHeaderStrip`) and thread rows (`WorkspaceSessions`, `WorkColumnRows`) prefetch on
  primary `pointerdown` (`sessionPrefetch.press`, raising `pressOnScreen` and bypassing `MAX_IN_FLIGHT`),
  keyboard focus, and 80 ms hover (`HOVER_MS = 80`, lib/hoverPrefetch.ts). Once the active pane has drawn and the
  window is idle, `warmNeighborTails` warms up to 2 adjacent strip chips into `TranscriptTailCache` without
  subscribing or raising `KEEP_RECENT`.
- The idle warm, once a launch (lib/idleWarm.ts): Settings' chunk and the last Work job not on screen.
- Today, Review and Projects read ahead on their row's intent (`warm` in each place's module).

## Kept rows and asks

Tasks and Agenda paint the kept answer of their last read with the region busy until the live one lands
(work/shell/lifeos.ts's kept cache). Identical asks in flight are sent once and remembered no longer than the answer
(lib/joinAsk.ts): a push, reconnect, date change or retry still asks.

## Kept places

A Work view whose `WorkViewDef.kept` is set stays mounted when he leaves it, hidden inside React's `<Activity>` (DOM
and state kept, effects stopped), so a return draws what he left in its first frame. lib/keptPlaces.ts holds the
list: the shown frame and two more, dropped after 15 minutes hidden, with its workspace removed or relinked, Work
off on its host, or its host's key or capabilities changed. While one is kept, App keeps `WorkViewSurface` mounted
with no view shown (`useKeptFrames`). No view opts in yet, and the column is not kept: work-perf.md "Kept places"
says why.

## The tail

A scroll made to restore a place sets no `data-scrolling` (lib/scrollActivity.ts), and a seen thread's code blocks draw
from the kept highlight (the render cache, by text, language and theme).

## The budgets and their rows

D21 to D32 in scripts/perf/budgets.ts, each naming its stamp (accepted, commit, first frame, usable, settled): the
`nav-place-*`, `nav-heavy` and `rest-*` rows on the pair (`bun run perf`, docs/agents/docket-perf.md), and the
publish soak's `renderer-soak-nav` scene (`scripts/measure-renderer-soak.ts --gate --scene nav`, scripts/lib/soakNav.ts).
His own window writes a `place-switch` line to the stall log on each change of kind (lib/placeSwitchStamp.ts);
`bun scripts/perf/stall-report.ts` on that log reads his real numbers.
