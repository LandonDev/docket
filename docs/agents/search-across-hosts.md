# Search across hosts: one query, every host, an FTS5 index per host

## One Docket

This describes the 1.0.524 pilot. The [current app](one-docket.md) always opens the classic layout.

With One Docket on, the frame’s Search button, the menu and ⌘K (Ctrl+K on Windows and Linux) open the same SearchView. ⌘⇧K keeps the Work picker. ⌘P opens files and ⌘O opens the folder picker on the active computer. A command that names another computer keeps it. ⌘J searches chats only while the footer has focus. Elsewhere it keeps the terminal binding. Editors keep their own shortcuts.

- `oneDocket/features/search` uses the frame’s catalog. Code results include repositories and named projects. A checkout can search a partner only when the catalog verifies their shared identity. Two folders with the same name or URL do not qualify. A broken link leaves the current Code folder searchable. File results keep the answering connection, absolute path, line and column. A jump moves only the matching tab, even when another computer has the same path open.
- `host:` limits the computers asked. `project:` narrows Code results and skips Work. Use `type:task` or `type:mail` with words, or pick Tasks or Mail in Filters. Files and Projects include matching Work records. Work uses its existing controller, access checks, Work switches and home selection within the permitted hosts. It asks network sources after two characters. See [Work search](work-search.md).
- Highlighting a match previews only the text already in the result. It never opens a pane or records a read. Enter or a click follows the original host and item. A transcript result keeps its event number. The frame also checks the host on links from Masters, Settings and the menu bar. A missing or ambiguous copy cannot redirect to a namesake.
- Turning One Docket off restores the earlier project pairing, filters and opening rules. The global field makes no Work queries in that layout.

## Native search and the earlier layout

- The search surface (src/renderer/src/surfaces/SearchView.tsx on
  src/renderer/src/lib/crossHostSearch.ts) asks every connected host the
  same query in parallel (every computer the window links to, his other
  computers through the box among them: several-computers.md "A window sees
  every computer") (threads by title and transcript, files by
  `search.project` in the host's copy of the paired project, notes by
  `notes.search`), streams each host's rows as it answers, ranks without
  looking at the host (match quality from the hosts' bm25 ranks plus
  recency), folds a file at the same relative path in both copies of a
  linked project (src/renderer/src/lib/projectPairs.ts: one `linkId`, else
  the linker's own rule of same GitHub repo, else same folder name, for rows
  it has not stamped yet) into one row on the newer copy (`search.project`
  matches carry `mtime`), folds each file's name and matching lines into
  one row (`foldFileHits`: the first line, `+N more` for the others; a name
  hit opens at its first line), folds a thread's message hits on one host
  into one row the same way (`foldMessageHits`: its best match, which opens
  there, `+N more`; a loaded thread gives one hit with its count, so a key
  cuts one snippet a thread, `searchSessionMessages`), draws a message or note snippet as prose
  (`plainSnippet`: no markdown marks; `snippetAround` cuts on a word's
  edge), searches a loaded thread's person's and model's words alone as the
  host's index does (`turnText`; tool rows and plans are not messages), leads a thread hit with its tinted type
  glyph (`ConversationHit.threadType`, chat when absent), marks each hit
  with the host glyph when more than one host is paired, and, with two or more hosts paired, says "box"
  then "1.2 s" in muted per host at the foot, no colon (`hostTimingWord`;
  "skipped" when offline, "failed" in red, the reason in its tooltip). Filters are typed in the box (`host:` and `type:` take a
  comma list, `project:` a name) or ticked in the field's filter menu
  (chrome/SearchFiltersMenu.tsx), which writes the same tokens
  (`setQueryToken`); no other chrome. Each host token first matches a whole
  name or id; `mac` on macOS names the local host alone. Substrings apply
  only when that token has no exact match. A command may open search with
  tokens already typed (`initialQuery`: `type:note`, `type:file`). A
  filter with no words lists its scope instead of searching (`browseHits`:
  the newest threads, this project's recent files, each online host's
  notes, the recent projects; no host search, spinner or foot). Enter
  opens where the hit lives, ⌘↩ in a new pane; nothing in the list
  animates.
- What it costs a key: the threads and loaded transcripts it ranks in
  memory are read when the query changes, not on every push, so a streamed
  frame rescans nothing and a meta push starts no host search. The hosts
  are asked 200 ms after the last key; a newer query aborts the older one's
  asks, and each host drops them with `request.cancel` (interactive-lane.md).
  The fan-out settles at the latest `HOST_DEADLINE_MS` (2 s) after it
  starts: a host still searching then holds no spinner or "No results", and
  its rows join the list when they come (its foot still reads "…" until
  then). This project's file names come from the kept list (lib/fileIndex.ts:
  four checkouts by host and cwd, asked again behind the paint when older
  than 30 s or named by the window's git-changed event, dropped when the
  link's key changes; names for ranking only, every open still goes through
  the host's checks); a partner host's list is kept a minute. Ranking lower-cases
  each path once a list and splits the query once a key (fuzzy.ts
  `loweredPaths`, `prepareQuery`); Go to File ranks past 5,000 paths on
  the deferred query (lib/rankQuery.ts); `@`'s substring rank stays on the key.
- `session.search` runs on an FTS5 index per host (src/main/server/
  turnIndex.ts): `events_fts` / `cold.events_fts` over turn text, rowid
  `(ordinal << 32) | seq` through `turn_index`, filled on every event
  flush for ready sessions, backfilled newest first in the background after
  boot (`Store.backfillTurnIndex`, kicked after the cold mover and hourly),
  carried by the hot/cold moves, dropped on delete and `forgetSessions`,
  with a scan of the not-yet-ready sessions unioned in meanwhile and the
  old scan as the whole answer when SQLite lacks FTS5. Whether any waits is
  asked of SQL until it says none, then again only after
  `TurnIndex.forget`, which every way back to waiting goes through. The
  threads' notes are read beside the rows, both on the reader worker (the
  writer when it is down). A plain search answers up to `limit` notes, then
  up to `limit` rows, so a client may get twice what it asked for; one held
  to `sessionIds` or over the archive shares one `limit`, notes first.
  `bun run script:bench-session-search` times it on a made-up store. Hits carry `rank`
  (bm25). On the box's database (426 MB hot, 3.9 GB cold) a query went from
  0.5 s / 5 s to 2-72 ms / 3-338 ms; the backfill took 15 s. Measure on a
  copy with `bun run script:measure-turn-index <copy>`; proof
  `bun run script:e2e-cross-host-search`. docs/box.md "Search across hosts".
- The phone runs the same fan-out, merge, fold and filters in
  `ios/TempCodeClient/Sources/TempCodeClient/Client/CrossHostSearch.swift`
  (pure, Swift Testing in CrossHostSearchTests.swift), emitting thread 4's
  row model (`SearchRows.swift`) as an `AsyncStream<SearchAnswer>` the
  Search tab iterates; `notes.search` is in the phone's subset for it.

## A thread's search

A thread searches with `app_list_threads {query}` (lane N2), titles first: its own computer's threads it may read through
their titles and this index (`searchEvents` held to those ids, one hit a thread), and his other computers' through the box's `thread.fleet`,
each judged on its own host by the one read rule. See several-computers.md "Threads see the fleet".
