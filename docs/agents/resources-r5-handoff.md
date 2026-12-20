# R5 hand-off: boards (`.tcboard`) in Resources

Branch `r7-resources-r5`, on origin/master, which holds R2.

## What is built

- **The file.** A `.tcboard` is a zip of `board.json` (boxes, arrows, notes, `rev`) and `ops.jsonl` (who did
  what). `src/shared/board.ts` holds the shape, the ops (`add`, `note`, `connect`, `move`, `size`, `rename`,
  `remove`), `applyOps`, `undoOps`, the strict `readBoard` and `boardText` (the board as words).
  `src/main/server/work/resources/boards.ts` reads and writes it under the resource's file lock.
- **Both edit at once.** Last writer wins per field, so his drag and a thread's rename of one box both land.
  A thread's Undo reverts only its own ops; his also takes back what a thread did to his items.
- **His window's calls.** `resources.board.open`, `.edit`, `.undo`, `.versions`, `.restore`, `.make`, all
  through `boardCall` (`boardCalls.ts`); a `board-changed` push to every window that opened a board.
- **Versions.** Docket keeps the last good bytes and up to 30 versions per board in its own data
  (`<dataDir>/resource-boards/<short id>/`). A thread's save keeps the board before it; More, "Restore an
  earlier version…" puts one back, keeping the current board first.
- **The thread tool.** `board_edit`, deferred, through `app.resource`. With no board and a title it makes one
  in the thread's house. A stale `rev` brings the whole board back as words.
- **The window.** A thread's board opens beside its thread (look E): the board on the left, never leaving
  the thread under 360 px, one 40 px header and a 32 px bar with worded tools. Under 840 px the board is
  alone and the toggle shows the thread. His own board takes the pane. It lives in One Docket only (`oneDocket/features/resources/board/`); Classic imports nothing
  from it. It is an xyflow canvas in its own lazy chunk, with Skullet bones while it loads. It has tools for
  select, box, arrow and note, zoom, Undo and close, plus a New board button on the Resources page.
  - A box he opens takes its name and line; a note takes its text.
  - A thread's change shows its name above the item for 6 s.
  - A refused edit puts the item back and says why in a toast.
- **Docs.** "Boards" in `docs/agents/resources.md`; this file.

## The walls, and where each is tested

| Wall | Test |
| --- | --- |
| A lying zip (zip64, 4 billion entries; 64 MB that says 100 bytes) answers at once, read-only, never saved over | `boards.test.ts` "a file that lies about its zip…" |
| The directory is checked on the server loop without inflating; inflate and parse run in the worker | the same; `zipRead.ts` |
| A torn save opens from the kept good copy, which is written back | `boards.test.ts` "a torn save opens from the kept good copy…" |
| A `board.json` that does not parse refuses edits, and its bytes stay | `boards.test.ts` "a file that lies about its zip…" |
| A thread removes his box and its arrows: his Undo, or a restore, brings all three back | `board.test.ts`; `boards.test.ts` "each side's Undo…", "keeps the board before a thread's save…" |
| His newest change stays undoable after 600 thread edits; a box a thread made stays once he joined or renamed it | `board.test.ts` |
| A file swapped in at the board's path before the write is never written (off Linux) | `boards.test.ts` "a file swapped in…" |
| A swapped Resources folder is never written through (Linux) | `boards.test.ts`, `it.runIf` Linux |
| Only his window may make a board call: not a bare local socket, a thread's, a host with no desktop, a link, an MCP key or a pending key | `boards.test.ts` "only his window may make a board call" |
| A thread never signs as him: its name is quoted (`Thread "The owner"`), a writer the log cannot vouch for reads "Someone" | `boards.test.ts` "a thread named like him…"; `board.test.ts` |
| Words stay on one line, without invisible characters (emoji ZWJ kept) | `board.test.ts` |
| Ids like `__proto__` are refused; the window keeps marks in a `Map` | `board.test.ts` |
| A stored `rev` is held to a safe integer | `board.test.ts` |
| A thread reaches only its own house | `boards.test.ts` "keeps a board to its house…" |
| A board past 1 MB of JSON refuses edits; the log keeps its newest 1 MB; a file over 4 MB opens read-only | `boards.test.ts` "bounds a board…" |
| A thread's edits count against its day (`resource_daily`) | `boards.test.ts` "bounds a board…" |
| xyflow stays out of One Docket's root and the Resources entry | `board/firstPaint.test.ts` |
| `board_edit` is deferred and measured | `promptBudget.test.ts` (`board.tool`) |

## Contract changes

- `contract-board.ts` (new): the six requests, `BoardVersion`, `readOnly` on the answer, and `BoardPush`.
  `contract.ts` joins them in.
- `capabilities.ts`: the six are `approve`. `contract-relay.ts`: the six are `link`.
- `contract-resources-made.ts`: `board` in `MADE_KINDS`, `BoardEditInput`, and the `board_edit` call.
- `apptools.ts` and `scripts/app-mcp-bridge.mjs`: `board_edit` (`app.resource`). `promptBudget.ts`:
  `board.tool`, 2,971 bytes, deferred.
- Database: none. A thread's edits use R2's `resource_daily`. Versions are files in Docket's data.
- **New dependency: `@xyflow/react` 13.1.0** (a devDependency, like the rest of the renderer). It gives
  pan, zoom, select, drag, resize and hit-testing that work the same under mouse, trackpad and touch. Writing
  that ourselves would be a large, fragile piece of code. It loads only when a board opens, in its own chunk.
  Arrows, boxes and notes are our own code. Because `bun.lock` changed, the next release needs a full signed
  publish, not a code-only update.

## Decisions

- Requests are `resources.board.*`, not `work.board.*`, because `isWorkMethod` sends every `work.*` to Work.
- Last writer wins per field, and each side has its own Undo. There is no lock and no "someone is editing".
- No share action. A board lives in his job folder like other resources. A share, when it comes, goes
  through `ctx.held.create` and his press.
- All four calls are `approve` and his window only. A peer or a phone key is refused.
- Arrows are our own SVG paths, not xyflow edges' handles. When two boxes share a band, the arrow runs
  straight across it; otherwise it runs from centre toward centre, border to border.
- A board opens fitted with 48 px padding (xyflow 13 reads a number as pixels) and a 60% zoom floor, so a
  phone-width window shows the middle at a size you can read.
- The save follows R2: an in-place write off Linux, no rename, and heavy work bounded by the sizes above.
- Pictures are made from the board's own code in headless Chromium, not `ui:preview`. jsdom cannot measure,
  so xyflow draws no arrows there.

- No Text tool: the board has no text item (boxes, arrows and notes only), so a Text tool would draw nothing
  the file can hold.
- No R2 frame for a board beside its thread existed, so the board builds its own: the cover takes the
  pane's left part and pads `app-shell` so the thread stays live on the right.
- Versions and the good copy live in Docket's data, not beside the board, so no thread can write them.
- A board is packed on the server loop: its input is a board we hold to 1 MB ourselves. Only reading a file,
  whose bytes anyone may have written, goes to the worker.
- A thread's Undo is refused once he has changed one of its items since; his Undo reaches a thread's
  changes to his items.

## Left for the next release

Cut from round 2 to make the release; not started:
- Security 1: making a board costs a thread a few hundred bytes of its day. Charge a fixed floor and cap
  boards per house.
- Security 7: a stale `rev` sends the whole board as words. Cap it near 64 KB and point to `resource_read`.

Done in passing by the window helper before the cut, tested but not asked for in this round: security 9
(`firstPaint.test.ts` starts from `OneApp.tsx`), 10 (one read in flight) and council 11 to 18 (`OpenFailed`,
two-line names, rename in place, the arrow's guide line, the kit's zoom button, a 75% floor when narrow, no
mark on a thread's own note, the mark's fade). The second look may hold them to the same bar or ask that
they wait.

## Not proven

- The Linux write and its swap test did not run here; this Mac takes the off-Linux path, and Windows takes
  that same path.
- `board-changed` is not in `RemotePushSchema`. A board open in a window on another host's link may not hear
  a push there. On his own host it does.
- The live window was not driven: the beside layout on his data, the fit percentages, the thread usable at
  360 px. The pictures use stubbed requests and made-up content.

## Pictures

- `.handoff-pictures/board-beside.dark.1440.png` and `board-beside.light.1440.png`: the board beside its
  thread, with the thread's mark over the box it is changing.
- `.handoff-pictures/board.dark.390.png`: the board alone in a phone-width window.

The board is the real component in headless Chromium with stubbed requests and made-up content ("Garden
shed rebuild"). The thread on the right is a stand-in the harness draws, and the harness turns transitions
off so the shot does not catch a fade.
