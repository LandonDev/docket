# R5 hand-off: boards (`.tcboard`) in Resources

Branch `r7-resources-r5`, on `origin/r7-resources-r2` (46b4e85a4). Rebase onto origin/master once R2 lands.

## What is built

- **The file.** A `.tcboard` is a zip of `board.json` (boxes, arrows, notes, `rev`) and `ops.jsonl` (who did
  what). `src/shared/board.ts` holds the shape, the ops (`add`, `note`, `connect`, `move`, `size`, `rename`,
  `remove`), `applyOps`, `undoOps`, the strict `readBoard` and `boardText` (the board as words).
  `src/main/server/work/resources/boards.ts` reads and writes it under the resource's file lock.
- **Both edit at once.** Last writer wins per field, so his drag and a thread's rename of one box both land.
  Each side's Undo reverts only its own ops and leaves a field someone else has changed since.
- **His window's calls.** `resources.board.open`, `.edit`, `.undo`, `.make`; a `board-changed` push to
  every window that opened a board.
- **The thread tool.** `board_edit`, deferred, through `app.resource`. With no board and a title it makes one
  in the thread's house. A stale `rev` brings the whole board back as words.
- **The window.** It lives in One Docket only (`oneDocket/features/resources/board/`); Classic imports nothing
  from it. It is an xyflow canvas in its own lazy chunk, with Skullet bones while it loads. It has tools for
  select, box, arrow and note, zoom, Undo and close, plus a New board button on the Resources page.
  - A box he opens takes its name and line; a note takes its text.
  - A thread's change shows its name above the item for 6 s.
  - A refused edit puts the item back and says why in a toast.
- **Docs.** "Boards" in `docs/agents/resources.md`; this file.

## The walls, and where each is tested

| Wall | Test |
| --- | --- |
| A thread reaches only its own house; another's board is refused | `boards.test.ts` "keeps a board to its house and its words as text" |
| Words are text, never markup (host and window) | `board.test.ts` "keeps words as text, never markup"; the same `boards.test.ts` case |
| Only his window may call `resources.board.*` (`approve`; `needClearRefusal` in `server/index.ts`) | `capabilities.test.ts` for the tier; the refusal reuses Clear's `needClearRefusal`, with no test of its own |
| A stored board is read strictly (ids, numbers in range, caps) | `board.test.ts` "reads a stored board strictly" |
| Ops per call, items and the log are capped | `board.test.ts` "caps ops per call and the log" |
| Save under R2's walls: the open dir handle on Linux; off Linux an in-place write after an inode check, never a rename | `boards.test.ts` (each write on this Mac takes the off-Linux path) |
| Sizes before bytes: a file or an unpacked entry over 4 MB is refused before it is read | `boards.test.ts` "bounds a board…" |
| A board past 1 MB of JSON refuses edits; the log keeps its newest 1 MB | `boards.test.ts` "bounds a board…" |
| A thread's edits count against its day (`resource_daily`) | `boards.test.ts` "bounds a board…" |
| Both sides at once lose nothing; each Undo is its own | `board.test.ts` (merge, undo); `boards.test.ts` "his edits and a thread's at once…", "each side's Undo…" |
| xyflow stays out of the renderer entry | `board/firstPaint.test.ts` |
| `board_edit` is deferred and measured | `promptBudget.test.ts` (`board.tool`) |

## Contract changes

- `contract-board.ts` (new): the four requests and `BoardPush`. `contract.ts` joins them in.
- `capabilities.ts`: the four are `approve`. `contract-relay.ts`: the four are `link`.
- `contract-resources-made.ts`: `board` in `MADE_KINDS`, `BoardEditInput`, and the `board_edit` call.
- `apptools.ts` and `scripts/app-mcp-bridge.mjs`: `board_edit` (`app.resource`). `promptBudget.ts`:
  `board.tool`, 2,971 bytes, deferred.
- Database: none. A thread's edits use R2's `resource_daily`.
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

## Not proven

- The Linux open-handle write was not run here. This Mac takes the off-Linux path; the box's test run will
  take the other.
- The race where the file is swapped between `fenced` and the open is guarded by the inode check but has no
  test.
- `board-changed` is not in `RemotePushSchema`. A board open in a window on another host's link may not hear
  a push there. On his own host it does.
- The live window was not driven. The pictures use stubbed requests and made-up content.
- typecheck and guards: left to landing

## Pictures

`.handoff-pictures/board.{dark,light}.{1440,390}.png`, made-up content ("Garden shed rebuild").
