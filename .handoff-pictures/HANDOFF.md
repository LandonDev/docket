# Resources R4: picture sets — hand-off

**On a Mac or a PC a picture set can be read and made, not edited yet.** Off Linux `changeSet` (edits and
`addLooks`) refuses before it opens the set, `editable` is false and the window offers no edit. New picture set
works everywhere. The next release's first job is the review's two fixes for the in-place write: record the
set's device and inode at every Docket write and check them on the open handle; write back on error, with a
pending row and start-up recovery. The verdict is in ~/r7-ship/reports/r7-resources-r4-review.md
("## Second look"); the in-place work is kept on the branch `r7-resources-r4-inplace`.

**Zoom is left for the next release.** The review's C-2 asked for it only through the media pillar's
`Picture.tsx` as it is. That is more than wiring: it needs a `MediaActions`, has no place for the pins,
its region layer takes every press, and it brings in Work's mail code. A picture opens at its fitted size.

Branch `r7-resources-r4`, on origin/master 87033fde6.
The long account is docs/agents/resources.md "Picture sets".

## What is built

- **The file.** `.tcpics` format 2 (set.json, pictures by hash, preview.md). It still reads R2's format 1.
  The ops are add, remove, order, caption, layout, note, answer and done, applied as one write. Contract:
  src/shared/contract-resources-pictures.ts. Code: resources/pictures.ts, and resources/setFile.ts for the
  zip reading and packing the worker shares.
- **Reading.** A set is never read whole. The central directory is checked before anything inflates;
  `set.json` is parsed in the resource worker (`readSet`) under its time and heap limits; a picture fetch
  reads one entry, checks its hash, and is cached by the file's identity. Thumbs and pictures load lazily.
- **Who wrote it.** `resource_set_sums` holds the hash of the last `set.json` the host wrote. Where the file
  differs, authors are the set's maker or `someone`, never `you`.
- **Writes.** Every set write goes through R2's `file()` under a `pictures:<id>` lock. On Linux it goes
  through the held folder; off Linux edits are refused (above). A set that does not parse is never saved over.
  Packing runs in the worker (`packSet`). New looks join a looks set through `addLooks`, which keeps his edits.
- **The window's requests.** `resources.pictures.get` (`watch` sends `resources-pictures` pushes),
  `resources.pictures.edit` and `resources.pictures.new`. They carry the owner check of `resources.made.change`.
- **The thread tool.** `pictures_edit` is deferred, has its own promptBudget key (`pictures.tool`) and is in
  the app bridge. `resource_read` on a set gives its outline, read through the worker.
- **The viewer**, in One Docket (oneDocket/features/resources/pictures/). One picture at a time, side by
  side, or all in a row; the layout is kept in the window and never written. Captions, numbered notes on a
  spot, answers and Done, Add picture. Where `editable` is false, every edit is hidden. Loading draws bones;
  a picture that fails shows "This picture is gone.". `NewPictureSet` is a modal opened from Resources.

## The walls and where each is tested

All in pictures.test.ts unless named.

| Wall | Test |
| --- | --- |
| Pictures reach the window only as `tempcode-asset://` tokens; no path in any answer | "makes his set, serves its pictures only by token and re-fences them at every fetch"; "stops serving a set’s pictures once it is in Trash" |
| One picture per fetch, never the whole set | "reads one picture per fetch and never the whole set, cached by the file it came from" (20 pictures, `readBytes` never called, chunked reads, Trash then 404) |
| A bad set cannot hold the main loop or its memory | "refuses a set whose set.json inflates past what it declares, or past any sane ratio, without holding the loop" (`resource_read`, `host.pictures`, the picture reader; each refuses in under 1 s) |
| Authors only as the host can vouch | "names no one the host cannot vouch for…" (a forged `you` through the watcher; his set rewritten by hand) |
| Off Linux: read and made, every edit refused before the set is opened; `editable` false | "reads and makes a set off Linux but refuses every edit before the set is opened, and offers none" (the set moved aside, both the window and the tool refused, bytes unchanged); pictures.dom.test.tsx for `editable: false` |
| Edits on Linux through the held folder | "saves his and a thread’s edits…"; R2's own `file()` tests |
| A thread adds by path only, in its own house; links and other folders refused | "keeps a thread to its own house and paths, and checks sizes before it reads a byte" |
| Sizes checked before any read (20 MB a picture, 100 MB a call and a set), daily allowance charged | same test; "holds a set to 100 MB, counted before it is packed"; "saves his and a thread’s edits…" checks the charge |
| Proof pictures only into a private set; no search words | "takes a proof picture only into a private set of the thread that made it" (Linux) |
| Only his window calls the requests | "takes the window’s requests by id only, and asks approve to change a set"; index.ts `needClearRefusal` |
| Database: only new tables and defaulted columns | one new table, `resource_set_sums` |
| Viewer behaviour, `editable`, loading and failed states | pictures.dom.test.tsx, actions.dom.test.tsx |

Runs, on the Mac: the resources server and window tests, 102 passed, 5 skipped (Linux-only edit tests).

## Decisions

- Set writes use R2's `file()` under their own `pictures:<id>` lock. `file()` takes `resource:<id>`, which
  is not reentrant.
- Off Linux a set is read-only (`sets.editable` in pictures.ts, the switch tests turn). file.ts is as on master:
  the in-place write is gone from this branch; only sets used it.
- `editable` is the fence plus write access to the file. A set out of reach or read-only shows no edits.
- fflate (^0.8.4) reads and writes the zip. Packing stores pictures without deflating them; they are
  already compressed.
- A set the watcher cannot read is listed with no words, not as private: a private row in a public folder
  fails the fence and would not be listed at all.
- A set holds at most 100 MB, counted before packing. A thread's added bytes are charged before any read;
  his own sets are exempt (`sourceBytes: 0`).
- A set has no send, post or share, so this slice needs no `ctx.held.create`.
- New looks are added to a looks set and never replace his edits.

## Contract changes

No names changed. Added:

- `PictureSetView.editable: boolean`. A note's or answer's `by` may be `someone`.
- `ResourcesPicturesRequestSchemas` joins `ClientRequestSchema`, and `PicturesPush` joins the push union
  (one added line each in contract.ts, capabilities.ts and contract-relay.ts).
- `ResourceCall` gains `pictures_edit`. `ResourceView` for a set is `{ set }`, not `{ pictures }`.
- media.ts gains `bytesUrl` and `serveFileAsset`; assets.ts serves the `file` host through it.
- archiveJobs.ts and resourceWorker.ts trade the `readPictures` job for `readSet` and `packSet`.

## Not proven

- No live window proof on his data. On the box, please picture: Resources → a looks set → One, Side by
  side, All; a press on a spot, a note, then Add note; Add picture; New picture set in the Resources menu.
- The journal records an edit under the set's maker, not the editor (security SHOULD 1).
- Thread edits land in a job folder others may open, the same way R2's `resource_file` writes do.

## Left for the next release

Zoom (above), and every SHOULD of the review, none started.

Security
1. A thread can remove or recaption his pictures and notes, and the journal keeps one undo per path under the
   maker. Refuse a thread's `remove` and `caption` of his items; journal under the editor.
2. Any thread of the project can edit another's private proof set. Require the same maker or root thread.
3. An edit with no `add` charges the editing thread nothing. Charge the packed size, or limit edits a minute.
4. The preview's first picture goes to `nativeImage` without its hash checked. Check it.
5. No pixel limit. Refuse over 16,384 a side, over 50 MP, or no readable size.
6. EXIF and GPS are kept. Strip them before hashing.
7. `serveBytes` sends no `nosniff` and no `Content-Security-Policy: sandbox`; `media.read` from a far
   computer takes any type.
8. The window draws any `src` a host sends. Draw only `tempcode-asset://file/` URLs.
9. `addLooks` brings back a removed look if it was the newest.

Council
1. The label sits under the picture in One and above it elsewhere. Put it above in every layout.
2. All on a phone draws pictures 420 px tall, past the edge. Size by the pane.
3. Deleting a note is one press with no way back. Ask, or offer Undo.
4. The hidden Reply, Done and Delete row still takes space. Take it out of the flow.
5. Pins and notes are not linked; a pin cannot be pressed. Link them both ways.
6. Left and right arrows should step through pictures.
7. The layout toggle shows on an empty set. Hide it.
8. The "+" in the Resources head should be a menu before boards come; chosen pictures should show as
   small previews with a remove button.
9. Pins use `bg-primary`; look E uses the accent.

Pictures not taken: the picture menu and Caption dialog, a Done note beside an open one, a set of 20 or
more pictures, cannot open, and the read-only set.

typecheck: `~/r7-ship/tc.sh` on the final tip; guards left to landing.
