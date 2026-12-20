# Resources R4: picture sets — hand-off

Branch `r7-resources-r4`, on `origin/r7-resources-r2` at 46b4e85a4. Rebase onto origin/master once R2 lands.
The long account is docs/agents/resources.md "Picture sets".

## What is built

- **The file.** `.tcpics` format 2 (set.json, pictures by hash, preview.md). It still reads R2's format 1.
  The ops are add, remove, order, caption, layout, note, answer and done, applied as one write. Contract:
  src/shared/contract-resources-pictures.ts. Code: src/main/server/work/resources/pictures.ts.
- **The window's requests.** `resources.pictures.get` (`watch` sends `resources-pictures` pushes),
  `resources.pictures.edit` and `resources.pictures.new`. They carry the owner check of `resources.made.change`.
- **The thread tool.** `pictures_edit` is deferred, has its own promptBudget key (`pictures.tool`) and is in
  the app bridge. `resource_read` on a set gives its outline.
- **The viewer**, in One Docket (oneDocket/features/resources/pictures/). `PictureSet` shows one picture at
  a time, side by side, or all in a row. It has captions, numbered notes on a spot, answers and Done, and
  Add picture. `NewPictureSet` is a modal opened from Resources. Looks and filed proof pictures open as sets.
- **Writes.** Every set write goes through R2's `file()` under a `pictures:<id>` lock. New looks join a
  looks set through `addLooks`, which keeps his edits.

## The walls and where each is tested

| Wall | Test |
| --- | --- |
| Pictures reach the window only as `tempcode-asset://` tokens; no path in any answer | pictures.test.ts "makes his set, serves its pictures only by token and re-fences them at every fetch" (a swapped link gets 404), "stops serving a set’s pictures once it is in Trash" |
| A thread adds by path only, in its own house; links and other folders refused | "keeps a thread to its own house and paths, and checks sizes before it reads a byte" |
| Sizes checked before any read (20 MB a picture, 100 MB a call and a set), daily allowance charged | same test (`streamBytes` never called, no `resource_daily` row); "holds a set to 100 MB…"; the Linux edit test checks the charge |
| Writes bound to the held folder; off Linux a replace is refused and the file stays | "refuses to replace a set off Linux…" (off Linux only); R2's own `file()` tests |
| Proof pictures only into a private set of the thread that made it; no search words | "takes a proof picture only into a private set…" (Linux) |
| Only his window calls the requests | "takes the window’s requests by id only, and asks approve to change a set"; index.ts `needClearRefusal` |
| Database: only new tables and defaulted columns | this slice adds none |
| Viewer behaviour | pictures.dom.test.tsx (11), actions.dom.test.tsx |

Runs: on the Mac, resources 50 passed and 4 skipped; dom 16 passed. On the box (Linux), resources
53 passed and 1 skipped; media and promptBudget 26 passed.

## Decisions

- Set writes use R2's `file()` under their own `pictures:<id>` lock. `file()` takes `resource:<id>`, which
  is not reentrant.
- A set holds at most 100 MB, counted before packing. A thread's added bytes are charged before any read;
  his own sets are exempt (`sourceBytes: 0`).
- The data-URI `readPictures` archive job is gone. `open` on a set answers `{ set }`.
- Off Linux, a set edit is refused, by R2's rule; there is no Mac write path around it.
- A set has no send, post or share, so this slice needs no `ctx.held.create`.
- New looks are added to a looks set and never replace his edits. R2's test "replaces an existing set…"
  now reads "adds to an existing looks set in its original house and keeps what is in it".

## Contract changes

- `ResourcesPicturesRequestSchemas` joins `ClientRequestSchema`, and `PicturesPush` joins the push union
  (one added line each in contract.ts, capabilities.ts and contract-relay.ts).
- `ResourceCall` gains `pictures_edit`. `ResourceView` for a set is `{ set }`, not `{ pictures }`.
- media.ts gains `bytesUrl` and `serveFileAsset`; assets.ts serves the `file` host through it.
- archiveJobs.ts and resourceWorker.ts lose the `readPictures` job.

## Not proven

- No live window proof on his data. On the box, please picture: Resources → a looks set → One, Side by
  side, All; a press on a spot, a note, then Add note; Add picture; New picture set in the Resources menu.
- Off Linux, every set edit is refused, so on a Mac-homed job a set is read-only.
- The journal records an edit under the set's maker, not the editor. `file()` marks the set as made again
  on each edit.
- Thread edits land in a job folder others may open, the same way R2's `resource_file` writes do.

typecheck and guards: left to landing
