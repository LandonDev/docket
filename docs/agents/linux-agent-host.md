# The Linux agent host: headless mode on the box

This is the home box. A Linux server that only runs its threads is a worker: [linux-workers.md](linux-workers.md).

- `TEMP_CODE_HEADLESS=1` (src/main/headless.ts) runs the main process with no
  window, menu, dock or updater; the server, gateway, fixed-port listener and
  html preview's hidden window run as usual. A Linux process with no display
  is headless on its own; `TEMP_CODE_HEADLESS=0` asks for a window there (a
  proof's desktop under xvfb-run, as scripts/e2e-launch-mirror.ts does; an
  agent shell on the box inherits the service's `=1`). The last window
  closing quits only after the first user window has opened
  (`quitsOnAllClosed`): the origin migration's hidden helper closes before
  openSavedWindows runs, and on Linux that once quit the app at boot. In that mode the local socket's port is published
  in `<userData>/server.json` and `scripts/box/tc-local.mjs` speaks to it. It reads and operates; a press of his
  (an `approve` pairing, a setting) needs the operator's door, `sudo touch /etc/temp-code.operator`, which closes itself
  15 minutes after, then `sudo rm` it (remote-access.md "The local socket: only his window presses").
- The box (`ssh box`, docs/box.md) runs temp-code from
  `/srv/agents/temp-code-builds/current`
  as `temp-code.service` (agents user, agents.slice, Xvfb, a private D-Bus),
  data in `/srv/agents/temp-code-data`, env in `/etc/temp-code.env`. Once
  scripts/box/docket-move.sh has run, the real folders are `docket-builds`,
  `docket-data` and `home/.docket`, each with a link at its old name that
  every path above still goes through ([docket-data-move.md](docket-data-move.md)); the
  tunnel maps `docket.landonhale.com` (and the old `tempcode.landonhale.com`) to its 7677. Deploy a ref with
  `ssh box 'box-update master'` (clone + build → trial → snapshot → commit,
  with rollback on failure) or `ssh box 'box-update v1.0.N'` (the release's
  prebuilt `temp-code-out-1.0.N.tar.gz`, verified against its sha256, and
  no build but the Windows VM's `tc-computer.exe`, built from the commit's
  own crate as master builds it); on both, node_modules are hardlinked from the current build when
  bun.lock is unchanged and installed otherwise (`BOX_UPDATE_FRESH_MODULES=1`
  forces the install); the build's `build-manifest.json` and the deploy log
  say which path ran (scripts/box/box-update-lib.sh, docs/box.md "Build
  once"); stage 85 installs the launcher and its library without
  restarting. A batch's deploy of master is bound to the commit its release
  pushed (`master@<sha>`, docs/box.md "Deploy from the app"): the box takes
  one only while its installed runner, box-update and library enforce it,
  so that check runs only once stages 85 and 87 are reapplied (`bash
  scripts/box/apply.sh --from 85 --through 87`, as root). Until then a
  batch's deploy goes unbound, as before, and the batch passes it only if
  the log shows the released commit went live, naming that command. A
  deploy never installs them. The trial's probe also turns Work on in its scratch home and
  reads every pillar (scripts/box/probe-work.mjs): a pillar that did not load
  fails the deploy, named with its error, before the switch, and so does a
  build whose Windows VM keeper has no `tc-computer.exe` (`blocked` in
  `work.winvm.state`); the commit tier's
  `boot-built` row asks the same of the built app with no box. Proof from the
  Mac is `bun scripts/e2e-box-remote.ts`.
- Live video of the box's browser needs the `screen-relay` tool installed
  once into the box's data, as the `agents` user and with no root:
  `bun scripts/work-tools/install.ts --data /srv/agents/temp-code-data --only screen-relay`.
  The browser then runs headed on a private X display of its own, apart
  from the service's Xvfb, with one `relay-engine` process for each viewer
  ([live-video.md](live-video.md) "The box"). Without the tool the browser
  stays headless and the picture is the JPEG one. `work.browser.video`
  (admin) turns it off.
- Deploy drift: every host's hello (and `/api/hello` for a known caller)
  carries `build` (release.json `n`, `1.0.N`, the commit, the platform;
  src/main/buildInfo.ts: the box's `.git/HEAD`, a published Mac build's
  `tempcodeBuild.sha` from release-publish.sh's extraMetadata). The Mac's
  main process reads master's release.json raw from GitHub every 10 minutes
  and on window focus after 15 idle minutes (src/main/deployDrift.ts; a
  failure keeps the last value; `deploy.master` RPC + `deploy-master` push,
  local only; headless hosts never fetch). `useDeployDrift(environmentId)`
  in the renderer's lib/deployDrift.ts gives `{behind, deployedVersion,
  masterVersion}`, and its first reader starts the listener
  (`useDeployMaster`); the Computers place's Overview says "2 releases
  behind" in the box's sentence; nothing when current or unknown. Settings says the same in
  words on Updates' row for each computer and on the computer's own page
  beside Update…. docs/box.md "Knowing the box
  is behind". Every "ask the login shell" call goes
  through src/main/server/loginShell.ts (`$SHELL`, else zsh on macOS, bash
  elsewhere): never hardcode /bin/zsh. `-lc` skips .zshrc and .bashrc,
  so a job that runs a tool by name there (the publish scripts, a batch
  shell step, a dev server, a project build) wraps its command in
  `withToolPath`, which puts `~/.bun/bin`, `/opt/homebrew/bin` and
  `/usr/local/bin` (macOS) or `~/.bun/bin` and `~/.local/bin` (elsewhere)
  first when the PATH lacks them; a publish once died `command not found:
  bun` without it.
- RulesSync keeps one copy of orchestration rules, thread defaults, global
  Plans and global Reviews on the box. Only rules and defaults also share
  workspace overrides. A box without the corresponding Plans or Reviews
  hello feature leaves that setting local. See [One copy on the box](../box.md#orchestration-rules-and-thread-defaults-one-copy-on-the-box).
- Harness config (commands, agents, `~/.claude/hooks`, settings.json,
  plugins, Codex prompts, config and `~/.codex/hooks.json`, Muse settings and
  hooks, two keys of ~/.claude.json) is kept the same on the giver and his
  `own` computers through the box, newest file wins: each sends its set to
  the box and pulls what another wrote; the box keeps who wrote each file,
  each file as sent and the loser of a clash, and nudges the others
  (`src/main/server/remote/harnessSync.ts`, `harness.*` RPCs, admin; paths
  translated from the writer's home, remote/peerHomes.ts, so Codex's
  `[hooks.state."<home>/.codex/hooks.json:…"]` trust rows name the box's
  copy). Skills are the skills store's, not harness sync's: the four skill
  rules retired (`RETIRED_ROOTS`), the sender walks them no more, the
  receiver forgets what it landed under them at start and at each manifest
  (the files stay on disk) and counts an older sender's skill entries in one
  line. A dir that is a symlink lands as a copied tree, and a Mach-O file
  never crosses. The Sync row's tooltip names only the sets still carried
  (`HARNESS_SET_LABELS`, src/shared/harnessSets.ts). The set with its labels
  (`HARNESS_SET` in `harnessSet.ts`), the exclusions and the status line
  (each set with its file count) are in docs/box.md "Harness config: newest
  file wins, through the box". Proof: `bun run script:e2e-harness-sync`.
- His own stdio MCP servers (`mcpServers` of ~/.claude.json, `[mcp_servers.*]`
  of ~/.codex/config.toml, both synced from the Mac) start per workspace:
  a rule per server on each computer, none on a headless host until he
  turns one on, every one on a Mac or PC as before, and never one whose
  program file the computer lacks (`src/shared/userServers.ts`,
  `src/main/server/userServers.ts`; `deniedMcpServers` for Claude,
  `mcp_servers.<name>.enabled = false` in a Codex thread's config). Each
  thread that loads one runs its own copy: 408 MB and six processes a
  Claude thread on 2026-12-08. docs/box.md "His own MCP servers: which
  threads start one".
- Mobbin MCP (`mobbin`, `https://api.mobbin.com/mcp`) is set up globally
  for Claude Code and Codex on the Mac and box. Harness sync carries the
  server entries; each CLI on each host keeps its own OAuth grant, outside
  provider account sync. All four loaded Mobbin's eight tools on
  2026-10-24. Sign-in and SSH callback steps: docs/box.md "Mobbin MCP:
  Claude Code and Codex on both hosts". New sessions load the server;
  existing sessions may need an MCP reconnect.
- Memory goes both ways (`src/main/server/remote/{memorySet,memoryMerge,
  memorySync}.ts`, `memory.*` RPCs, admin): Claude Code's per-project memory
  (`.claude/projects/<encoded cwd>/memory/`, the encoded dir translated
  through the path map), plans and `~/.claude/CLAUDE.md`, Codex's
  `~/.codex/memories/` and `AGENTS.md`; never transcripts, secrets or
  `.git`. The host holding the link drives (`memory.exchange` →
  `memory.files`), the other decides: newer mtime wins, a content digest
  makes a no-op free, both-changed keeps the loser beside the winner as
  `<name>.conflict-<host>-<time>.md` on both hosts, a project `MEMORY.md`
  is unioned, deletions travel as 30-day tombstones. Runs on link-up,
  every 5 minutes, after a thread goes idle on either host (the box nudges
  over the Mac's link) and from Sync now. The Computers place's
  Sync view has a row per computer with a cell per kind and Sync now,
  and a Memory cell in conflict opens its conflict copies. docs/box.md "Memory: synced both ways"; proof is
  the memory step of `bun run script:e2e-harness-sync`.
- Attachments on a remote thread: a file from another host (or a big paste)
  is uploaded to the thread's host before the turn names it
  (`attachment.begin/chunk/commit`, src/shared/contract-attachments.ts) into
  `attachmentDir(session)` (src/main/server/attachmentDir.ts: project cwd's
  `.temp-code/attachments/<sid>/`, else the workspace's, else
  `<userData>/attachments/<sid>/`); the fence checks turn attachment paths.
  docs/box.md "Attachments on a remote thread". Proof:
  `bun run script:e2e-attachments`.
- One thread moves Mac ↔ box from the thread menu's "Move to <host>…" rows (the ⋯ menu and the chip's right-click): the Mac's
  own `session.move` (local) pushes over `session.import.*` or pulls over
  `session.export.*` (admin, on the peer link) in hash-chained parts; the
  receiver lands it remapped and hidden, the source keeps a tombstone only
  on the echoed digest, and a link-up settles a half-done move
  (`src/main/server/{sessionMove,remote/sessionMover}.ts`,
  `src/shared/contract-session-move.ts`). The branch travels with it
  (`src/main/server/sessionMoveBranch.ts`): before any part, the source
  pushes the thread's branch to origin (else bundles the commits the
  receiver lacks over the link) and sends its uncommitted changes as a
  patch; the receiver checks the branch out at the same commit in the
  project (source on it directly, project clean on its default branch) or
  in `<project>/.claude/worktrees/<branch>`, reuses a checkout that has it,
  applies the patch with `git apply --3way` and keeps one that fails at
  `<cwd>/.temp-code/moved-changes.patch` with a row on the thread; the
  source keeps everything. The confirm says what travels
  (`session.move.preview`). Checkpoints stay on the source. docs/box.md
  "Moving a thread between hosts"; proof `bun run script:e2e-session-move`.
- Opening a box file on the Mac: the diff panel's rows, a transcript path's
  menu and the file tree's menu (`⌥⏎`) say "Open on the Mac" for a path on
  another host and "Open in <editor>" locally. `src/main/editorLaunch.ts`
  launches IDEA (`--line N path`), VS Code (`-g path:N`) or Xcode
  (`xed -l N path`) per the `editor.command` setting (Settings → Editor →
  Open files in; Auto = first installed; Swift under `ios/` prefers Xcode when it
  is chosen or IDEA is absent). A remote path is translated through the
  harness sync's path map inverted (`src/shared/openOnMac.ts`, box
  `/srv/agents/work/<X>` ↔ Mac `~/IdeaProjects/<X>`), both hosts hash the
  file (`fs.digest`), and only an identical Mac copy opens in the editor;
  otherwise the host's version opens in the app read-only with "This Mac's
  copy is different, on branch X" / "No copy on this Mac" and "Open the Mac copy anyway"
  (lib/openInEditor.ts, surfaces/FileNoteBar.tsx). Web mode and a headless
  host hide the items (`editor.config()` is null). docs/box.md "Opening a
  box file on the Mac".
- A path a box thread's transcript names opens FROM THE BOX. The host of a
  path is never read off the path alone: `hostForPath` (src/renderer/src/
  lib/pathHost.ts; `hostOfPath(path, threadHost)` in lib/tcserver/projects.ts)
  takes a catalog root as the answer, else the host of the thread that
  named the path (`useTranscriptHost` in the transcript's chips, markdown
  links, edit rows and right-click menu → `OpenFileOptions.environmentId`
  → `FilePaneTab.environmentId`, read by MediaGate, FileEditor, Monaco and
  the mtime watcher), else this machine. `fs.media` stamps its host on every
  URL (`&host=<id>`, media.ts `setMediaHost`) and the Mac's asset handler
  streams another host's token over the admin peer link with `media.read`
  (2 MiB ranges, ids only; src/main/assets.ts `serveRemoteMedia`). A file
  missing on the host reads "No such file on <host>." docs/box.md "A box
  thread's files and images open from the box"; proof
  `bun run script:e2e-remote-media`.
- The Mac bridge: a box thread whose `macBridge.thread.<id>` setting names
  the Mac reads, lists and fetches Mac files and runs Mac commands
  (`mac_*` tools) over a reverse RPC on the Mac's peer link
  (`remote/peerCalls.ts`: `peer.register`, `peer.call` push, `peer.reply`,
  `peer.chunk`). Small replies reuse the JSON encoded for the chunk size
  check. The Mac decides everything in `remote/macBridge.ts`: a
  per-host policy (Read and run for a host the Mac first links with his own
  admin key, remote/linkDefaults.ts `openLinkDefaults`; else off; an off he
  sets is stored as 'off', so a re-link keeps it), shared folders, and a Mac-local prompt
  for any other path and every command (`macBridge.decide` is local-only;
  a key sees what runs through `macBridge.activity`, read, and stops a
  running or held call through `macBridge.stop`, operate; the prompts and
  every setting stay the Mac's).
  Codex calls carry a per-thread token (`macTools.ts`). A thread in full
  access on its box (permission `auto`) is never prompted: the box sends its
  permission with every call and the Mac treats every call the policy admits
  as remembered. A card (above the thread's composer, a sonner toast for a
  thread off screen) is only ever a decision: a call that runs is a row of
  the thread's Activity section and of Running now in that computer's
  "What <computer> may do on this Mac" sheet, each with Stop, never a card. The cards are capped
  (`queueOf` in the renderer's lib/macBridge.ts): one waiting card per host
  with "and N more". The server still marks a call admitted without a prompt
  `quiet` while its `macBridge.showRunning.<envId>` is off
  (`runPresentation`); the desktop no longer reads or sets it. The load guard
  (`remote/macLoadGuard.ts`) sits between the decision and the spawn of
  every command, job and computer session the bridge admits, never a read,
  listing, fetch or write: `macBridge.maxRunning.<envId>` (default 4) caps
  a host's concurrent commands, jobs and live computer sessions together,
  `macBridge.maxComputer.<envId>` (default 2) caps its computer sessions
  alone (a command behind a session that cap holds still starts when it
  fits), and the load watch, off unless he sets `macBridge.loadLimit` by
  hand (off by default since 2026-11-29: a hold failed every short call),
  holds every new one while the one-minute load is over it until it is
  back under 0.75 × the limit. A held call is `status: 'held'` with its `held` standing
  (reason, position, load, limit), a row with Stop in the host's running
  list and the thread's Mac approvals dialog ("Waiting for the Mac to be
  free, 3rd in line"; the load figure is on Load and in the Mac's log), never a card, and waits only within the call's
  own deadline. `macBridge.maxThreads.<envId>` (0 takes none; a cap, default 2, only
  where a computer is given) is read for the threads a host starts here: `MacBridge.admitThread(envId)`
  (also `macBridge.admitThread`, local) is asked by crossHostThreads.ts
  before every `thread.start` and `thread.spawn`. A
  computer's "What <computer> may do on this Mac" sheet (opened from Settings → Sharing, one row per linked computer;
  surfaces/settings/computers/MaySheet.tsx) holds its policy, its apps switch, its caps with the live counts,
  its forwarded dev sites, the folders it reads without asking, its running and held calls with Stop and what is
  allowed until Docket quits; Sharing's Advanced has the load with its limit. docs/box.md "The Mac bridge: what a box thread may touch on the
  Mac"; proof `bun run script:e2e-mac-bridge`. Computer use is one more
  class of call, per host (`macBridge.computer.<envId>`, on with that first
  link, else off):
  "Computer use: the Mac's apps from any thread" below and docs/box.md
  "Computer use from a box thread". A Windows PC is a bridge host the same way
  (milestone 41): its rules, paths and shells are in docs/agents/windows-host.md, "A Windows host
  linked to the box".
- The Windows VM: the box's server keeps the rig's `standing` instance as a Windows machine for Work
  threads (src/main/server/work/winvm/, `work.winvm.*`): set up, woken at a call, hibernated when idle
  and at a stop of the service (QEMU starts with the stop signals blocked; a watcher beside it hibernates
  the guest inside the 30 s stop). Its 8 GB are charged to temp-code.service while it is awake.
  docs/agents/work-winvm.md; docs/box.md "The Windows VM: a standing machine the server keeps".
- Thread resources: what a thread created (git worktrees, simulators, dev
  instances), on its own host or on the Mac through the bridge, is on the
  host's `thread_resources` table (src/main/server/threadResources.ts; the
  parsers in threadResourcesParse.ts record nothing a command did not
  demonstrably create: git's `Preparing worktree` line, simctl's UDID,
  `TEMP_CODE_USER_DATA`), filed under the top-level thread with the id of the
  host the resource lives on. The thread menu's "Resources…" is a removal
  form (a checkbox per row, Remove N; not drawn when the thread has nothing
  but dev servers, which Activity and the dev servers pane hold). All archives
  keep resources. Only the Resources form calls `resources.remove`.
  Removal runs on
  the owning host through the bridge's runner as the thread
  (threadResourcesRemove.ts: `git worktree remove --force`, `git branch -D`
  only with nothing ahead of the upstream, else the branch stays and the row
  says so; `simctl shutdown` + `delete`), an offline Mac leaves the row
  waiting until it re-registers. RPCs `resources.list/listAll/remove` take
  ids only. docs/box.md "Thread resources"; the e2e-mac-bridge proof covers
  a bridged worktree's record and removal.
- A dropped peer link tries again after 250 ms, then after 1 s if the
  first try fails, with up to 250 ms of jitter on each. The usual capped
  backoff follows if the link stays down. Each dial gets a fresh ticket
  and checks the host's hello. Registration goes out before background
  sync starts. A cut rejects pending calls, including held sends.
- Link-up shares one `workspace.list` read between project linking,
  project settings, rules and store sync. A workspace change invalidates
  the snapshot, and a new socket starts with a fresh one. Rules sync reads
  four settings at once and applies and seeds them in order.
- Dev servers on the box reach the Mac's browser over the Mac's peer link.
  A dev server a thread opens is a `port` row on the ledger (pid, the call
  that opened it, and `what`, the listening process in plain words from
  `listenerWords` in src/shared/devServerWords.ts, "Bun server" for `bun
  src/server.ts`, which the Dev servers pane titles it by; src/main/server/threadPorts.ts): the server's own
  "Local: http://localhost:5173" line with a listener behind it that the
  call could have started (under the harness, or begun since the call did), a listener
  new under the harness tree (`ss`/`lsof` + `ps`) while a shell call runs,
  or the host-wide sweep (portSweep.ts: 3 s after a shell call settles and
  every 15 s while a harness runs, only listeners not yet decided) that
  credits a background shell's server, reparented to init, by ancestry, the
  `~t=` scope or CLAUDE_PID in its environment, the output file a call
  named, or the thread folder holding its cwd, and skips databases,
  infrastructure, proxies, MCP servers, Antigravity's `agy acp`, test runs, the gate's workers and
  the repository's own proofs (`scripts/e2e-*`, `scripts/.out/*.mjs`, the
  electron-stub preload)
  (src/shared/devServerRules.ts, which threadPorts.ts and the renderer apply
  too) and ports bound before a thread worked there
  (`bun scripts/port-sweep-dry-run.ts` prints its verdicts live); a sweep
  every 10 s, armed at boot, ends a row once nothing has listened or its
  process has been gone for 20 s (the same server back on the port, by the
  harness, its command line, cwd or systemd unit, is followed), one live row per port on a host, and removal
  SIGTERMs then SIGKILLs the pid. The box sends its live ports (the ledger's and the Dev
  Server button's runs) to every registered Mac (`push: 'ports'`,
  remote/portForward.ts); the Mac binds 127.0.0.1 on the same number, else
  the next free one above (its own dev instance keeps 5173), answers
  `ports.bound`, and carries each connection as `ports.open/data/close`
  frames (remote/macPorts.ts, portStreams.ts: in order, paused while the
  link holds 1 MiB or 32 frames are unanswered); the box dials its loopback
  only. "Dev server forwarding" per host in its Mac bridge settings dialog
  (`ports.forward.<envId>`, on by default). The thread hears where its dev server is: "Forwarded to
  http://localhost:5174 on the Mac (5173 is taken there)" with a Mac, "The
  dev server (bun run dev) is listening on http://localhost:5173" without
  one (`devServerLine`, portTail.ts), in the shell call's result (claude's
  PostToolUse hook; a backgrounded call's listener is looked for through
  the hook's wait, `POLL_MS`) or whispered as a `<dev-server>` line once
  the row lands (a row the grace-period poll or the host-wide sweep records
  reaches the tail through `recorded(ids)`); the call's transcript row ends with "Open on the
  Mac :5174", and the Activity section and the dev servers pane have Open
  and Stop. The bottom dock's
  Dev servers tab starts one (its starter, surfaces/DevStarter.tsx):
  the host detects targets, only what a person would pick
  (devTargets.ts: the root's dev script with the lockfile's runner, then
  each workspace app by name, one script each; Expo and Xcode/XcodeGen apps
  Mac-only; each with `what`, a few words from src/shared/devServerWords.ts)
  and runs one in its own process group (devRuns.ts, `devServer.*`,
  `dev-run` pushes, `devServer.runs` for every running run) on this Mac or
  the box's copy of the project, for the thread on screen
  (`devServer.start { sessionId }`, `DevRun.sessionId`). One dev server per
  thread: Run for a thread that has one says "This thread already runs a
  dev server." over Replace and Start another (`runChoice`; Replace stops the first), the
  host holds the rule too (`devServer.start` for a thread with a live run
  or `port` row answers `{ replace: true, existing }` unless the request
  says `another` or `replace`, which stops the old ones first), and a
  thread's shell opening a second hears the same from the host's dev-server
  line (portTail.ts `oneServerLine`; a port the shared rules say is not a
  dev server, such as the gate's workers, is never announced). What runs
  lives in that ONE tab of the bottom dock (surfaces/DevServersPane.tsx on
  chrome/DockFrame.tsx; rules `liveServers` and `serverGroups` in
  lib/devServers.ts, state lib/devPane.ts): every server live on a
  connected host now (a running run, or a ledger `port` row still listening
  that passes the shared rules; a port a run holds is listed once), under
  the thread it belongs to, in plain words ("Vite dev server") with its
  address (the row's Open control, or "Open on the Mac :5174" for a server
  on another host) and the word Stop (chrome/DevServerRow.tsx), its
  console the server's log alone under its command (a ledger row's label, else the background task that shares its call); a row leaves the moment its host
  drops it. The dock
  is bottom only and has one bar (chrome/DockBar.tsx: the project's
  terminals and the Dev servers tab as line tabs, New terminal, Hide dock); the
  tab shows only when a host can serve the project, a server runs or the
  pane is open. Closed by default and never opened on its own (the Dev
  server row of every thread menu toggles it, lib/threadMenu.ts with
  `useThreadDevServer` in chrome/useThreadMenu.tsx; the bar's tab and a Run
  open it);
  while open it takes the terminals' place at the dock's height.
  Dev server consoles are never terminal tabs; old saved `devLog` tabs are
  dropped on load. docs/box.md "Dev servers on the box"; proof `bun run script:e2e-port-forward` (seam
  `session.proofShellCall`, `TEMP_CODE_E2E_STATUS=1`). The subdomain proxy
  for the phone is not built yet.
- Tool processes are guarded (src/main/server/processGuard.ts; docs/box.md
  "Tool processes: a mark per call, an orphan sweep, a memory cap"): a
  claude thread in full access runs every Bash call with `TEMP_CODE_THREAD`
  and `TEMP_CODE_CALL` exported into its shell (the driver's PreToolUse
  hook, `wrapBashCommand`; the approval card and the Activity row show the
  command as written, through `unwrapBashCommand` in src/shared/bashMarks.ts
  with the two marks),
  and the host SIGTERMs then SIGKILLs what still carries the call's mark
  when the call ends (never a harness, a ledger pid or a backgrounded
  call); the wrapped command also renices its own shell to 10 and idle
  I/O (`NICE_PRELUDE`), so
  tool builds never starve the server; every harness, MCP server, job, dev
  server, VM, resident tool, box browser and terminal starts under
  `nice -n 10` and `ionice` too (src/main/server/childPriority.ts; docs/box.md
  "Child priority"), and once root has applied stages 40 and 85 and the unit
  has restarted, in a `jobs` cgroup of their own with the memory throttle
  and cap on it, the host in `server` beside it with a floor and no throttle; every git
  the host runs, hooks and all, is in `jobs` too
  (docs/box.md "The host keeps its share": until then nothing changes); every 10 s an orphan sweep (one read of /proc on Linux, one `ps`
  through the exec broker elsewhere, shared with a call end inside 2 s)
  kills a process of this user with no
  parent left that carries a thread's mark (`TEMP_CODE_THREAD`, `~t=`,
  CLAUDE_PID) 60 s after it was orphaned, one log line each, but only
  this instance's: the claude harness's environment and every wrapped
  call carry `TEMP_CODE_INSTANCE` (`guardInstanceOf`: a hash of the
  userData dir and a nonce in the `guard.instanceNonce` setting), a
  process marked by another instance is left alone, and one with no
  instance mark is swept only by the instance on the prod data dir
  (`isProdData`: Electron's default userData by either name, or the box's
  /srv/agents/temp-code-data, by name or real path), so a dev instance never touches the
  installed app's processes; and a call
  whose processes pass `tools.memoryCapMb` (8 GiB) is killed with its tool
  result saying so. A codex app-server carries `TEMP_CODE_THREAD` alone.
- A whole-disk `find` by name answers from an index of file names, once root has run stage 86
  (scripts/box/86-file-index.sh). `scripts/find-index.sh` wraps `find` in a Claude or Codex thread's shell
  (src/main/server/findIndex.ts); `scripts/find-index.mjs` asks plocate, then runs the real find's tests on what it
  gave. No match is always answered by a real walk. docs/box.md "Finding a file by name".
- Pause and Stop reach the Mac
  (`src/main/server/macPause.ts`, every mac.* call passes its gate): a
  thread pausing (subagents with it, by the parentId chain) has its calls
  out on the Mac cancelled with the tool result "cancelled: the thread was
  paused" and one `mac.cancel` per thread, which the Mac answers as its Stop
  button would (deny a waiting card, kill a running command, end the jobs);
  while paused, commands, jobs and writes are held on the box in order and
  sent on Continue, or refused with "refused: the thread is paused" once the
  caller's timeoutMs would have passed; reads go through marked `paused` and
  only where they need no prompt. The Mac lists held calls (`mac.held`) as
  `paused` rows without Stop, the box pushes `macBridge.held` so the paused
  strip says "and N Mac jobs with it". docs/box.md "The Mac
  bridge: what a box thread may touch on the Mac"; proof
  `bun run script:e2e-mac-bridge` (its pause step uses the proof seam
  `session.markStatus`, `TEMP_CODE_E2E_STATUS=1` on an isolated instance).
- Threads across hosts, both ways: `app_start_thread` and `spawn_agent`
  take `environmentId` (`mac` for the thread's Mac or the only host
  registered here, `box` for the only host linked from here, or a host id),
  and the thread runs on that host as one of its ordinary threads; its id
  comes back as `<envId>:<sessionId>` and every supervision tool routes by
  it, `list_agents` with `host`, `app_read_thread` with the files it left
  there (`src/main/server/crossHostAgents.ts` asking, `remote/
  crossHostThreads.ts` serving, both built on every host; `src/shared/
  contract-crosshost.ts`). One transport abstraction (`remote/hostLinks.ts`):
  a host registered here with the `threads` offer is called by `peer.call`
  (the box → the Mac), a host linked from here by the same `thread.*`
  methods as admin requests on its listener (the Mac → the box; the caller
  is the socket's registration); the reports back (`crossHost.settled`,
  `crossHost.landing`) take the same road the other way. Path translation
  runs the map in both directions (`hostPathFor`). Between his own computers a start
  counts against the running cap of the computer it runs on alone; a given one's cap is
  several-computers.md "Threads from another computer". A dropped link answers `linkDown` with the last state, never
  a hang. docs/box.md "Threads across hosts"; proof
  `bun run script:e2e-cross-host-threads`.
- The relay: a phone or bot paired with the box reaches the Mac's threads
  through the box. `/ws?ticket=…&host=<envId>` is a second socket under the
  Mac's id: the box answers the hello (the Mac's `environmentId`, `via` the
  box, `presence` the Mac's row), runs its own gate, refuses a method outside
  `RELAY_METHODS` and answers the key's `remote.push.*` itself, and forwards
  the rest over the Mac's link as `relay.frame`; the Mac serves the lane with
  its own `attach()` on a `RelaySocket` and sends its frames back as
  `relay.frames` (src/shared/contract-relay.ts; box side remote/relay.ts,
  Mac side remote/relayServe.ts). The Mac reports its screen and power
  (src/main/presence.ts: powerMonitor, and on `lock-screen`, at boot and
  every 30 s while covered the facts behind it, classified by
  src/shared/screenState.ts: a passwordless screen saver is `unlocked` with
  `saver: true`, never a lock) in `peer.register`,
  on every change and every minute (`peer.presence`); the box keeps the rows
  (`relay.hosts`), lists them in the hello (`hosts`) and `/api/hello`, and
  pushes `presence` on a change. A state that forbids a call answers one line
  (`relayRefusal`): `unavailable: the Mac is locked` (the screen method
  only), `… asleep`, `… unreachable since HH:MM`; a drop mid-request is
  `linkDown: …` and closes the lane 4010, and so is every hand-off the box
  could not finish (the 30-second frame deadline, its service closing): the
  frame may have run, so the phone checks. A request still queued for a lane's
  open never left the box: `unavailable: …`, a plain refusal that frees his
  press, before the close, whether the open failed (4010) or the Mac speaks
  another contract (4012, R1-S10); an unregistered host is 503 at the
  upgrade. `/mcp` takes `host` and `env_…:id` sessions (docs/remote-mcp.md
  "Hosts"). A Mac with no delivery of its own sends its notices as
  `relay.notice`. Seams: `TEMP_CODE_PRESENCE`, `presence.set` under
  `TEMP_CODE_E2E_PRESENCE=1`, the iOS test server's four relayed hosts
  (remote/relayLoopback.ts, `POST /presence`). docs/box.md "The relay";
  proof `bun run script:e2e-mac-relay`.
- Keep awake: the Mac holds its display awake (Electron's
  `prevent-display-sleep`) while a thread on it or on the box is live, on AC
  power, under `power.keepAwake` (`while-working`, the default, or `never`;
  Settings → General, Keep this Mac awake). The box says whether it has
  live work with a `live-work` push down the Mac's link, on a change and
  every minute; the Mac trusts it 150 s or until the link drops
  (src/main/server/keepAwake.ts). docs/box.md "Keep awake".
- Devices on the Mac: Settings → Threads (on this Mac), its Simulators and phones
  section, lists this Mac's simulators and iPhones with their state words, the
  booted ones' CPU, the thread that holds each (the `thread_resources`
  ledger by UDID, "—" without it), the Xcode in use and the load; Shutdown,
  Delete (confirm names the holder) and Open in Xcode act locally. The
  Mac's main process gathers only while a viewer is open (`host.devices.
  watch`, a push every 30 s, `unwatch` or the socket closing stops it); a
  box's /ui and the phone read the same methods, forwarded to the Mac as
  `host.*` peer calls under the `devices` offer (`src/main/server/devices/`,
  `src/shared/contract-hostdevices.ts`, `surfaces/settings/hosts/Devices.tsx`).
  docs/box.md "Devices on the Mac".
- The drain before a restart (src/main/server/updateDrain.ts,
  src/shared/updateDrain.ts): box-update asks the running host to let its
  work reach a stopping point before it restarts it
  (`drain_before_restart` in scripts/box/box-update-lib.sh, run just before
  `systemctl restart`, never before a rollback's). The ask is the file
  `drain` in the deploy trigger's folder (its target, then the data folder
  of the service it restarts, so no other Docket on the machine answers);
  the host answers `drain.ack`, says its line in `drain.state` (copied into
  the deploy log as `DRAIN: …`) and writes `drain.done` when the restart
  may come. Meanwhile it starts no new turn (a send that would open one
  waits queued, "Starting after the update", its words kept on disk; a
  message into a parked thread waits in that thread's queue, on disk like
  every queue, and goes after the turn its resume brings back), and parks each running turn at its
  stopping point: the end of the tool call
  in flight (`OpenCalls`), at once for a thread inside a wait
  (`isWaitCall`: wait_for_agent and the like), or at the window's end for a
  thread whose model is writing. Parking puts the harness down with the row
  left running and its ledger row kept (`parkForUpdate`; the record of who
  was parked is the setting `update.drain.parked`), so the boot brings it
  back with `parkedNudge`'s one line: parked between two steps, nothing cut,
  and the background commands that ended with it named. A thread's own
  background commands get the same window, then end with the harness
  (`waitedFor`: not a monitor, a cron or one older than the ceiling). A gate,
  a release, a command step, a landing or a publish on this host
  (`Batches.heldSteps`, `MergeReviews.inFlight`, the Publisher) holds the
  restart until it ends, up to the ceiling, and the update then says which
  it cuts. While a step holds it with the ceiling more than a window away,
  no thread is parked: they work on, and get their window once the step
  ends (never past the ceiling), so a long gate never idles the whole box.
  While publishes alone hold it, new turns start as ever (`publishOnly`): a
  batch's deploy asks beside its own publish at every release
  ([master-threads.md](master-threads.md), "side by side"), and a publish
  needs no thread to stop for it. It holds to the end of its step, the Windows
  files built on this host included (`Batches.heldSteps`). The door shuts when the last publish ends, or a window
  before the ceiling, and does not open again in that drain. A publish that
  only waits for its Mac holds nothing: it waits on after the restart. The
  window is `update.drain.windowSeconds` (default 300; 0 turns
  the drain off) and the ceiling `update.drain.ceilingMinutes` (default 20),
  sized from the box's record of 10 days to 2026-12-19: a tool call takes a
  median 0.3 s and 129 s at the 99th percentile, and a 5-minute window lets
  84% of updates cut nothing. Both are his, on the box's page in the
  Computers place, under "Threads on the box" ("Let threads finish before an
  update", "Wait for a gate or a release before an update";
  `drain.settings`, `drain.settings.set`, drawn only where the computer
  drains). Each is kept under box-update's own wait: the window at most 20
  minutes, the ceiling at most 24 (`DRAIN_MAX_*`), and the ask's third line
  names the updater's limit, under which the host keeps both less a minute
  (`underLimit`), so the line never promises past the restart. His skips:
  a deploy asked with `host.deploy {now: true}` (`tc-local host.deploy
  '{"ref":"master","now":true}'`) writes `now` beside the request, which
  deploy-runner.sh turns into `BOX_DRAIN=0`; and the drain's row in his
  window has Restart now (`host.drainNow`, `UpdateDrain.goNow`), which says
  go at once: a thread between two calls is parked, and what is still in a
  command or a held step is cut, and the update's log says so.
  box-update never fails for it: no answer in 10 s (an app older than the
  drain), the process that answered gone (a crash, or the service stopped:
  the new build is already what comes up), no word in 25 minutes, or the
  ask taken away, and it restarts, saying which. The state lives in the process:
  a crash boots open, and a host that said go and saw no restart in 2
  minutes, or whose ask was taken away, opens again and resumes what it
  parked ("the update was called off"). A box whose installed box-update is
  older than the ask (`updaterDrains`, read from the file) drains from the
  deploy log instead: at `TRIAL:`, a minute or two before the restart, with
  no hold on it, released if the deploy ends with no restart
  (`LogDrain`). Until 2026-12-24 no ask was ever answered: box-update runs
  under umask 077, so root's ask was mode 600, the host saw the file and could
  not open it, and every update restarted the box after ten seconds ("the
  running host did not answer in 10s"). The host now takes an ask it may not
  read as the box's own update, which is the one update root makes here
  (`DrainDoor.poll`), so the hold works with the box-update installed today;
  the script in the repo writes the ask at 644, which takes effect once stage 85
  is applied as root. The ask is written once, never chmodded, in a folder the
  app's user may write: any process of that user (every thread's shell) can
  write `drain.ack` or `drain.done` and so skip the drain or stretch it to
  box-update's 25 minutes. That is bounded and accepted. The drain runs
  after the pre-update snapshot and the switch of `current`, with the backup
  lock held: the snapshot misses what the threads write during the drain
  (at most the ceiling), and the daily backup waits that long. Moving the
  ask before the snapshot would keep the host closed through the build's
  trial, which is longer. One Docket's notices bar says each draining computer's line
  ("Updating the box in 2 min", the whole sentence its tooltip;
  oneDocket/features/doors/DrainNotice.tsx, from the `drain` part of its
  host facts), and a batch's deploy step says it on the board (in Classic's
  board too: it is the step's own words, not a screen). Proof:
  `env -u ELECTRON_RUN_AS_NODE NODE_ENV=production bun --preload
  scripts/lib/electron-stub.ts scripts/prove-update-drain.ts` (ten scripted
  threads, the real updater function, before and after).
- A deploy step of a batch (batch.ts `deploy`) passes at once with no
  request and no restart when the box already runs it (`boxRuns`: its own
  version for a tag, the commit its last green deploy built for a bound
  branch); joins the deploy running when it is the same (the same tag, or
  master bound to the same commit: DeployTrigger answers with that run's id,
  and the step follows that id), which is what each of the 12 "a deploy is
  in progress" failures of 2026-12-06 to 19 was; and waits up to 30
  minutes for another master's deploy to end before asking for its own.
- A restart mid-turn: `resume_after_boot` is a live ledger (a row per
  thread on every running status in `SessionRegistry.append`, cleared when
  the turn settles), and the signal handlers and `before-quit` stamp the
  shutdown time on it (`recordForResume`) when they get to run (under the
  box's `dbus-run-session` Chromium often aborts on the D-Bus disconnect
  first); after the servers and gateway are up
  `BootResumer` (src/main/server/resumeAfterBoot.ts) boots each one on its
  transcript with a "The host restarted during your turn at <time>; continue
  where you left off." nudge, four at a time, children first, paused ones
  left paused, and pushes one `boot-resume` (count, boot time) that the rail
  says once per boot as a sonner toast, "N threads resumed after restart"
  (`useBootResumeToasts`, chrome/bootResumeToasts.ts). A running row
  with no live harness for 20 s flips to the `stopped` status (liveness sweep
  `sweepLiveness`, `DriverHandle.alive`); the held row above the composer says
  "Stopped  the harness is gone" with Resume, and `session.resume` on it calls
  `registry.resumeStopped`, the one resume path for a dead harness. A
  harness that dies with no turn open is settled at once by the driver's
  word (`DriverCtx.harnessGone` → `registry.settleGoneHarness`, the one
  rule the sweep is the fallback for): a thread watching its own
  background work idles with its tasks gone, a master kept watching by its
  batch reads stopped with Resume, an idle row only loses the dead handle;
  no error row either way, since the "died mid-turn" words are true only
  for a turn that was running, which keeps the error path. The clock: a
  turn that starts from a watching, error or stopped row counts from its
  own start (`append` stamps `busySince` fresh; a retry that queues after a
  failure from its queueing), a stopped watcher freezes nothing, and only a
  turn that died mid-stream carries its elapsed through Resume
  (`resumeStopped` anchors `busySince` once, before the boot, and appends
  `starting` then `running`, both keeping it); the transcript's closing
  line of a turn resumed from its failure or Stop row states the resumed
  stretch, and one resumed from the host's `stopped` row (the harness gone
  under it) carries its span on, so the line and the strip agree
  (`resumeTurnClock`, the block's `stoppedTs`). The boot reset idles only waiting and watching rows now.
  A thread in a repo that carries a job asks the job's home before its harness
  boots (`projectSites.confirm`), and the home needs LifeOS, which connects
  seconds after the resume runs. So every start of such a thread first asks one
  question, `registry.jobWait` (work/home/jobWait.ts, `StandIns.waits`): while
  LifeOS or the link to the box is not up, a resume and a message alike stay
  `queued` ("Waiting for LifeOS") with their record kept, and the scheduler
  looks again every 2 s and starts them. A real sign-out (`signed-out`,
  `pairing`, `refused`) holds the same way with "Sign in to LifeOS on this
  computer to run this job."; a removed link or another account's job still
  fails. A home that does not answer as the harness boots puts the resume back
  in line for 30 s, twice as long after each miss, up to 5 min. A Continue
  waits in the same line, the host's own resume of a cut turn spends no try
  meanwhile, reports that would wake an idle one stay parked until the home can be
  asked, and a look at an idle thread writes nothing on it. An ask with no thread to queue yet (a birth, a start into a
  linked repo, a tool call) waits up to 45 s, once per outage (`StandIns.up`).
  New code that needs a job's home throws `JobNotReady`, never a plain error.
  Until 2026-12-22 these threads ended in an error instead;
  `reviveBootFailures` puts the ones whose log ends in exactly those rows back
  before the boot resume, says so on the thread and tells its parent or master.
  A thread that was watching its own commands when the host went down
  joins the boot resume too (`resetStaleStatuses` reads the labels of its
  newest `background-tasks` row, keeps them in `lostWatches` and writes
  its ledger row): its nudge names what it waited on and says that work
  died with the restart and nothing of it will wake it
  (`lostWatchNudge`; a turn the app started). One whose watch listed
  nothing of its own (its subagents kept it) is left idle, since they
  come back and report by themselves. Before, such a thread sat idle
  until its master or he noticed: a median of 7.8 minutes on the box
  (p90 52) over the 48 restarts of 2026-11-29 to 12-07. A turn cut
  mid-stream is told the same of its commands in one sentence of its own
  nudge.
  docs/box.md "Surviving a restart"; proof `bun scripts/e2e-survive-restart.ts`.
- Backups: restic to R2 bucket `tempcode-backups`, repo `box` from
  `box-backup.timer` (SQLite snapshotted with VACUUM INTO, never the live
  files) and repo `mac` from the launchd agent `dev.landon.tempcode.backup`
  (scripts/mac/backup.sh). The copy before each update keeps the archive as
  last night's file and the threads changed since (sqlite-snapshot.sh);
  `box-sqlite-restore` puts them together, and a new table in the archive must
  be named there (docs/box.md "The copy before an update"). Secrets are Keychain items `tempcode-restic` and
  `tempcode-r2-backups`, never files in this repo. docs/box.md "Backups".
- Ready for work on the box's page (several-computers.md "Ready for work", the `box` rows of
  src/shared/readiness.ts): the service and its restart rule, cloudflared, free disk, the slice's memory and tasks
  against its limits, the newest backup's manifest, the deploy trigger, the shared tools, then the Windows VM as a
  group under it (work-winvm.md "Ready for work"). All read as agents, none under sudo.
