# R6 of Resources: Find (hand-off)

Branch `r7-resources-r6-solo`, on R2's train (origin/r7-resources-r2-train 84ae031f4) with no picture-set
edits (R4) under it. Branch `r7-resources-r6` holds the same find on R2 and R4. The owner's word of 19 December cut R6 to Find: Share
waits on branch `r7-resources-r6-share` for the next release.

## What is built

- **Words at every filing road.** A page, a look, a tool's file, a picture set and a filed plan or report put
  their words in `resource_words` as they are filed or changed (`Store.put(r, words)`). A private set and a
  resource in Trash keep none.
- **The search source.** `resources.made` (server/work/resources/search.ts, kind `made`, instant): title and
  words through `Store.find`, best first, with the words around the hit. ⌘⇧K, the Work picker and `work_search`
  read it. The group is "Resources" (shared/work/search.ts) and its glyph is the library's.
- **The tab's find.** `resources.made.list`'s `text` now holds a row by its words too (host.ts `inside`,
  today.ts `pageOf`): a filed row from `resource_words`, a plan or report kept in place read from its first
  256 KB, 200 files a search at most.

## Picture sets (R4): the seam

Nothing here reads R4's code; the `pictures_edit` tool was left out of `ResourceCall`. On R2 a set filed whole
puts its captions and notes into `resource_words` (`packPictures`). When R4 lands, an edited set's words come from
R4's `packSet` (labels, captions, notes and answers) through the same `file()` road, so its captions and notes
join the index with no change here.

## The walls, and where each is tested

All in `src/main/server/work/resources/resources.test.ts`, `describe('find (R6)')`:

| Wall | Test |
| --- | --- |
| Every filing road writes the words | "files the words of a tool file, a page and a picture set…" |
| A hit stands in its own job and sector; a fenced thread sees only what its sector may read | "answers resources.made in its own job and sector only" |
| A private set and a trashed resource are never found | "never finds a private set or a trashed resource" |
| A plan in place is read with a cap, never whole | "reads a plan kept in place by its words at list time" |
| A search carries no FTS operator | `ftsQuery` quotes every term (words.ts); covered by the same tests' queries |

## Decisions

- The search fence is the frame's own: each hit carries `workspaceId` (its job) and its sector, and `runSearch`
  checks both. The source adds no fence of its own.
- A plan or report kept in place is not indexed; it is read at list time, capped, so nothing is copied out of a
  thread's folder.
- The search group sits last in `SEARCH_ORDER`: what threads made follows his own things.

## Contract changes

- `src/shared/work/search.ts`: a new kind `made` in `SEARCH_ORDER`, `SEARCH_LABELS` and `SEARCH_NOUNS`.
- `src/shared/contract-resources-made.ts`: `MADE_TEXT_MAX` for the find's text. No new table or column beyond
  `resource_words` (R2's). No new thread tool.

## Not proven

- No live window: the find was tested on the host in vitest, and the picker in `ui:preview` pictures on made-up
  rows (`.handoff-pictures/`, the last commit, dropped by the train).
- A word inside a page found from ⌘⇧K in a running app is not shown.

## Share (next release)

`r7-resources-r6-share` (e86b9199b) holds the unfinished guest links: a kit page or picture set shared on
Files' guest links, view only, drawn by the host (`resources/share.ts`), a thread's ask held for his press
(`waits: true`), and the guest page (`src/hosted/guest/ResourcePage.tsx`). It has no tests and no review. It
stands on picture sets, which are still in a security round.

## Typecheck

`~/r7-ship/tc.sh` on the tip: see the reply's "typecheck:" line.
