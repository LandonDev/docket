# Launch: the rail paints from the launch mirror

- The desktop no longer waits for every host's `session.list` before the
  rail is whole. The main process keeps a launch mirror in the app database
  (src/main/server/launchMirror.ts: `launch_mirror_hosts`,
  `launch_mirror_sessions`): per host (`local` and every saved environment)
  the session SUMMARIES the renderer last saw (a SessionMeta minus
  `activity`/`activityKind`), the workspace and project lists, and the list
  cursor. Summaries only, never transcript rows; capped at
  `MIRROR_MAX_SESSIONS` (2,000) per host, live threads first, then newest, and archived threads
  older than 30 days leave the mirror (the host still has them).
- Boot (src/renderer/src/main.tsx → lib/tcserver/launchMirror.ts): the
  first statement of the index chunk asks for the mirror once
  (`askLaunchMirror`, preload `launch-mirror:read`, an `ipcRenderer.invoke`;
  never a synchronous IPC; the /ui page has none). The window exists before
  the server does (docs/agents/launch-code-caches.md "Boot order"), so while
  the server boots main answers the ask from its own read
  (src/main/bootMirror.ts: a read-only connection opened and closed before
  the server opens the database, which also says whether Work is on here);
  once the server is up it answers from the server's connection, the same
  hosts (`LaunchMirror.snapshot`: the saved ones and the far computers riding
  them). No read deletes: the hosts no longer saved are forgotten once a run,
  as the server comes up (best effort, `forgetUnsavedHosts`). With no mirror to read (a first launch), or a WAL
  file whose -wal or -shm is gone (a clean close: a read-only open would
  make them, `walSidecarsMissing`), the ask waits for the server; the file
  is never opened immutable. A server that does not start rejects the ask,
  like every call waiting for it, and the app quits with code 1. When the answer lands,
  `hydrateFromLaunchMirror` registers the saved hosts in the registry (relayed
  computers start paused while their carrier box is not yet open and unpause
  immediately once it opens unless the box's last word said down) so the
  rail has their sections, and seeds the session and workspace stores; only
  then is environment zero added (`initServerLink`) and the first render's
  workspace read started, so the order is the one the synchronous read had.
  The port ask (`server-port`) is one invoke that main answers once the
  server is up; the renderer asks once (native.ts `getServerPort`, shared).
  The saved layout's read (`workspace.getSnapshot`) waits for that answer
  before its 15 s socket deadline starts, and a read that failed holds the
  slot's saves for the launch, so a slow boot never writes a default layout
  over his tabs (lib/workspaceSnapshotRead.test.ts). A key route whose ticket mint
  needs the local link waits for it (`registry.primaryOpen`) instead of
  failing its first attempt into a backoff. Then the sockets open and each
  host reconciles: `session.changes { afterSeq, generation }` (contract.ts;
  capability read) answers the metas that changed and the ids that left
  since the cursor from the server's in-memory change log
  (src/main/server/listChanges.ts: one slot per id, a 5,000-entry window,
  a generation per server run), or `reset`, on which the store lists whole
  as before. A changed row is updated in place, a gone one dropped, an
  untouched one is the same object (nothing re-enters: the rail has no
  enter animation, and reconcile is a high-frequency event). Threads go on
  moving while the pages of a whole list are read: one that starts working
  jumps ahead of the page cursor, onto no page. So a push outranks the list
  it overtook (store.ts `readList`, `hear`): a thread named since the read
  began is not dropped, overwritten or brought back by it. When a second
  resync starts before the first ends, only the newer one drops threads, and
  the head becomes the cursor only once its list is whole
  (store.listWalk.test.ts). The boot prune
  of the seen map (`stores/subscriptions.ts`) waits `BOOT_SETTLE_MS` (2 s)
  for the lists and then takes the mirror's rows for a host that has not
  answered; its rows show under that host's existing offline tint. A saved
  host with neither a list nor a mirror still holds the prune. The main
  process logs each read as `[boot] launch-mirror read <ms> hosts=<n>
  bytes=<b>` (` from=boot` while the server boots; the boot read itself is
  the `boot-mirror <ms>` mark), and the renderer measures the ask to the
  hydrate as `tc:launch-mirror` (performance marks around it).
- The open in two phases (lib/tcserver/openPhase.ts): what the first paint
  needs is asked the moment a host's socket opens (the session changes, the
  workspaces and projects, accounts, the Work switch, the model catalog, the
  shown thread and its focus, and on the local host the saved hosts); the
  rest waits for `afterOpen`: the inbox, dev servers, port forwards, host
  jobs, computer sessions and history, thread resources, a saved host's Away
  state (the primary host's is read at once: its switch acts on it) and the
  providers' doctor run in an idle slot (at most `IDLE_TIMEOUT_MS`, 1 s)
  once the shell has painted from the primary host (`markUsable` at
  `tc:ready`) or `RELEASE_AFTER_MS` (3 s) after the first such task,
  whichever is first, so a saved host that never answers holds nothing;
  then after the first load of every thread on the page has drawn its rows
  (`holdSecondPhase` from store.ts `startLoad`, `whenDrawn` in
  lib/perfMarks.ts; at most `RELEASE_AFTER_MS`) and one more idle slot, so the
  inbox and the doctor never share the socket with the rows the window waits
  for; a
  hidden window runs them at once; one at a time per priority lane on a remote
  host (`high` for `hosts.facts` and `remote.ticket` so a slow `doctor.get`
  never delays them); a replacement socket starts a fresh chain so closed-socket
  tasks never delay it; and only on the transport that queued them, with no
  close since (a route swapped with no close between asks once). One
  `doctor.get` answers both the
  connect report and which CLIs are installed (`probeDoctor` shares the
  ask). lib/tcserver/openPhase.test.ts counts a host's asks on open by
  phase for the stores main.tsx connects and the parts App starts, with no
  thread shown: 7 before usable (at most 15), none twice, 6 after.
- The writer (`installLaunchMirrorWriter`) follows `onMetaChange` and the
  workspace catalog, filters out archived threads older than 30 days and caps
  each host at `MIRROR_MAX_SESSIONS` (2,000, live first then newest) before
  diffing each LISTED host's rows against what it last wrote (object identity),
  and sends the difference over `launch-mirror:write` (JSON-stringified before
  crossing Electron's contextBridge for `full` writes and batches of 32+ rows
  across upserts, workspaces, projects, and removals so structured-cloning never
  stalls the renderer) after a 750 ms quiet period or when the
  page hides, landed in batches of 200 rows on the host;
  the first write per host is `full`. A host still painted from the mirror
  is never written (it would be rewritten from itself). The cursor saved
  with the host is the `session.changes` head the next boot resumes from.
- Seam: `TEMP_CODE_PEER_DELAY_MS=<ms>` (src/main/server/peerDelay.ts) holds
  every request a REMOTE principal makes on that host before handling it;
  local sockets never wait. Proof: `bun run script:e2e-launch-mirror`
  (scripts/e2e-launch-mirror.ts): a headless slow box and a windowed
  desktop under xvfb, paired; a cold start with the host saved and no
  mirror, then one with the mirror after the box renamed, archived, deleted
  and added a thread while the desktop was down. Measured tc:ready → the
  rail's first full paint (`tc:rail-complete`, marked once every host has
  listed or was painted from the mirror), peer delay 3 s, 12 threads:
  before 6,026 ms, after 11 ms (docs/box.md "The launch
  mirror against a slow box").

## The launch snapshot

- `<userData>/launch-snapshot.json` (src/main/launchSnapshot.ts, the shape
  and its checks in src/shared/launchSnapshot.ts) holds what the first
  frame needs: whether Work is on, each window slot's saved
  layout, the threads on screen (`LAUNCH_THREADS`, 2) with their newest
  `LAUNCH_THREAD_ROWS` (60) rows, their meta and `moreBefore`, and, after a
  quit, the mirror. It is
  versioned by the record (`v`) and the app's version: another build's file
  is not read, and the boot falls back to the mirror's boot read.
- The writer runs with the server (serverMain.ts), each write to a temp
  file renamed over it. A routine one (`touch`) lands 250 ms after a
  window's layout save (`launch-snapshot:touch`) and at most
  `ROWS_WAIT_MS` (10 s) after a mirror write, which comes about once a second
  while threads work. It carries no mirror and is not written when the file
  would hold what it holds: only a launch after a crash reads it, and that
  one's first load brings the newer rows. Each layout goes in as its saved
  text (`Store.workspaceLayout`), checked once a run; a broken one is left out
  alone. The last one (`finish`, at quit and on a
  signal) carries the mirror too, and a later touch writes nothing. The
  threads stay under 2 MB, shedding rows, then whole threads
  (a `launch-snapshot` line in stalls.log says what went, at most once an hour).
  A layout is never shed: a window without one paints nothing until the
  server is up. Its own cap is `WORKSPACE_SNAPSHOT_MAX_BYTES` (16 MB, some
  26,000 tabs), where the host refuses the save and keeps the last layout
  that fitted; the window then writes `[renderer] layout-not-saved` once an
  hour and at quit;
  the mirror is never trimmed to fit (its own cap is 2,000 a host: a host
  that resumes from its cursor never sends a trimmed thread again). Only
  this host's threads go in; a remote thread waits for its host as before.
- Where the first frame's list comes from. After a quit, the file: a clean
  close leaves the database no `-wal`, so the boot read answers nothing.
  After a crash or a kill, the file has none and the database's boot read
  answers, at least as fresh, since each mirror write lands there first.
  The server waits for the first paint only with a layout and a list from
  one of the two (`paintsBeforeServer`): with no list the paint itself
  waits for the server, so it starts at once.
- The shell reads it before any window; a window asks once
  (`readLaunchSnapshot`, answered null once the server is up). main.tsx
  paints the mirror, then `hydrateFromLaunchSnapshot`
  (lib/tcserver/launchSnapshotHydrate.ts): `sessionStore.paintFromLaunch`
  puts the rows in the fold, and the window's layout answers
  `loadWorkspaceSnapshot` without a socket. A layout read that way is no
  failed read, so the slot's saves stay open
  (workspaceSnapshotRead.test.ts). The thread's first load then asks only
  for rows after the last painted one; with `moreBefore` the head folds in
  behind them (store.launch.test.ts). The checkout restore runs behind the
  paint.
- Before the first render main.tsx waits, at most 600 ms, for the lazy
  chunks the shown pane draws with (`launchPaneNeeds`, `launchPanesReady`
  in launchSnapshotHydrate.ts): the thread views for a master or any typed
  thread (never a plain chat), the Work canvas for a Work thread, and the
  markdown body when there are rows. The first paint then shows the pane
  whole, never its skeleton swapped a frame later. Main's first-paint
  wait (`FIRST_PAINT_WAIT_MS`, src/main/index.ts) is 1,200 ms when a
  snapshot exists, so that wait fits inside it.
