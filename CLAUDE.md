# temp-code — instructions for AI sessions

This file is an index, loaded whole into every Claude thread's first request, and
it holds to 40,000 bytes (scripts/claudeMdBudget.test.ts; why:
docs/agents/prompt-overhead.md). A new subject's long account goes in
`docs/agents/<slug>.md`; this file gets one entry for it.

## One line: prod runs the newest published GitHub release
- `/Applications/Docket.app` (once TempCode.app) runs the newest `v1.0.N` release on
  github.com/LandonDev/docket (public). It updates itself through
  electron-updater: at launch, every 5 minutes, and when a window comes
  forward after 15 idle minutes it reads the feed's latest-mac.yml, offers
  the release, downloads only when asked, and restarts on request. A
  release it is TOLD about skips the wait: the Publish button's script
  exiting green inside the app, or the box's `release-available` push over
  the peer link after its deploy, makes it fetch that second and offer
  "Restart to update" (src/main/update.ts `selfUpdate`, the rules in
  updateTrigger.ts: a version it already runs or holds is ignored, and
  nothing installs without the restart click). Its data is
  `~/Library/Application Support/Docket/`.
- No signed release reaches users until `bun run release:publish` runs (see
  below). But every `release-N` the box cuts is offered to the owner's own
  Mac app as a code-only update, run after his restart ("Code-only updates"
  below): commit only finished, verified slices.
- `stable` is a pointer the updater no longer reads; it is moved onto
  master at each cutover (`git branch -f stable master`) and otherwise
  left alone.

## The user lives in the installed app — never touch it
Do not launch anything against the prod userData (that means never
`bun run dev` without TEMP_CODE_USER_DATA, and never `bun run dev:prod`
from an AI session), do not send messages into the user's threads, and
do not kill or restart the installed app.

## Testing: spawn an isolated dev instance
```bash
env -u ELECTRON_RUN_AS_NODE \
  TEMP_CODE_USER_DATA="$HOME/Library/Application Support/temp-code-dev" \
  TEMP_CODE_DEBUG_PORT=9224 bun run dev
```
- CDP on 9224. `window.__app` is the dev and profiling facade.
  `window.__docket` exposes the registry, store and opener in every build.
  In a fresh profile, add a folder with Add workspace….
- These are ENFORCED in code: a dev build without TEMP_CODE_USER_DATA
  exits immediately (it would open the installed app's database — a
  second SQLite writer there freezes the user's live threads), and each
  userData dir takes a single-instance lock. If several sessions test at
  once, each needs its OWN userData dir and debug port (temp-code-dev2 /
  9226, …).
- `env -u ELECTRON_RUN_AS_NODE` is required — the variable leaks into
  agent shells and breaks Electron.
- Renderer must be on port 5173; a different port means a stale dev
  server from another session is holding it. Kill it (`pkill -f
  electron-vite`) and relaunch — electron-vite never restarts the main
  process on its own, so main-process changes always need a relaunch.
  When another app's dev server holds 5173 (lifeos sits on `[::1]:5173`,
  and the window would load it in the renderer's place), set
  `TEMP_CODE_RENDERER_PORT=5177` (electron.vite.config.ts: that port,
  strict) and check `document.title` over CDP before trusting the window.
- Kill your dev instance when the pass is done.
- Updater end to end: `bun run script:e2e-updater` (scripts/e2e-updater.ts)
  builds two signed, un-notarized copies of the tree (1.0.N-1 and 1.0.N) with
  their own bundle id and product name, serves the newer one from a local
  feed, and drives the older copy under /private/tmp/tc-updater-e2e through
  check → download → restart over CDP (port 9230) until the bundle on disk
  is 1.0.N and the relaunched app answers. The hooks it uses:
  `TEMP_CODE_UPDATE_FEED=<url>` makes a packaged copy that also has
  `TEMP_CODE_USER_DATA` read a generic feed (latest-mac.yml + zip) at that
  URL, with its downloads under `~/Library/Caches/temp-code-harness-updater`;
  and a `tempcodeHarness` block in the bundled package.json (electron-builder
  extraMetadata) carries the same three TEMP_CODE_* keys into an app that
  Squirrel's ShipIt relaunches without our environment (src/main/harness.ts).
  Its Squirrel state lives in `~/Library/Caches/dev.landon.tempcode.e2e.ShipIt`.
  Nothing of this touches the installed app or its caches. `--win` is
  the Windows pass, run on the box against the rig (docs/agents/windows-build.md).

## The user dogfoods master on the prod data
`bun run dev:prod` runs master against the prod userData (CDP on 9220).
It is the user's command, not ours. The single-instance lock keeps it and
the installed app from running at once: quit one before opening the
other. Master only adds to the database (new tables, defaulted columns),
so the two apps can take turns on it. Layout lives in localStorage, which
differs by origin, so it does not carry across; unread is the host's mark
and does.

## The prod worktree is retired
~/IdeaProjects/temp-code-prod, the old updater's checkout, is read by
nothing. Never build into or swap the installed app yourself.

## Subjects: one entry each, the long account in docs/agents

Read the file a task touches before changing that subject.

- **Releases** — `bun run gate` (scripts/gate.ts: `commit` and `publish`
  tiers, `TIER_PATHS`); a post-commit hook tags `release-N` on every green
  master commit (`bun scripts/release.ts`); `bun run release:publish`
  (scripts/release-publish.sh) ships HEAD's 1.0.N to the feed; both are
  buttons in Settings (a computer's Update…, Publish), pressed by him. The build runs
  itself again with an 8 GB heap (scripts/lib/buildHeap.ts, from
  electron.vite.config.ts). The app's node_modules is
  `dependencies` alone, the packages out/main and out/preload load;
  everything else is a devDependency compiled into out/
  (scripts/shippedDeps.test.ts). No AI attribution trailers in commits.
  What's New uses `release.json` or the feed.
  [docs/agents/releases.md](docs/agents/releases.md)
- **Code-only updates** — a green commit's `out/` in the owner's Mac app in minutes, no signed
  bundle: release.ts packs it after the tag and the push (scripts/code-pack.ts, the base stamp
  `out/code-base.json`), the box offers it over the peer link (server/codeOffer.ts), the Mac takes it
  from the one host its setting names, over TLS, checks and stages it under `<userData>/code/`
  (server/codeUpdates.ts); it runs only after his Restart, on one trial that boot.js itself judges,
  else the bundle's code (src/main/codeChoice.ts; boot.ts shares no module with index.ts). Paths go
  through `appRoot()`, never `app.getAppPath()`, and every `app.relaunch` names its arguments
  (codePaths.test.ts). A base that differs needs a full release.
  [docs/agents/code-only-updates.md](docs/agents/code-only-updates.md)
- **A new thread's access and model** — his New threads set on every start path, one rule a side:
  `newThreadPermission` (src/shared/defaults.ts), `newThreadAccess` and `withNewThreadModel`
  (lib/session.ts); the guard lib/accessGuard.test.ts. Full access allows what Away allows
  (`decideAsk`, shared/away.ts). [docs/agents/new-thread-access.md](docs/agents/new-thread-access.md)
- **Workspace links** — a job joined to code workspaces by his press (work/links/, pillar 66); `linkFrom` stamps
  what came across, `fencedSession` fences a marked code thread, `withinFence` and `acrossLink` hold reach.
  [docs/agents/workspace-links.md](docs/agents/workspace-links.md)
- **Project preambles** — the house rules as markdown on the project row
  (`projects.preamble`), added to a thread's first message on every start
  path by `decidePreamble` (src/main/server/projectPreamble.ts).
  [docs/agents/project-preambles.md](docs/agents/project-preambles.md)
- **Name and icon** — Docket everywhere, TempCode recognised
  (src/shared/appName.ts); `bun run icons`. [docs/agents/name-and-icon.md](docs/agents/name-and-icon.md)
- **Docket's data names** — folders and databases renamed at boot, a link at each
  old name (src/main/dataMove.ts). [docs/agents/docket-data-move.md](docs/agents/docket-data-move.md)
- **Settings** — one home per setting. `lib/settings/map.ts` names rows for search, reveal and map tests.
  `useSaved` handles feedback and `parts/hostRpc.ts` sends requests to the named computer.
  Run the two-instance proof with `bun run journeys --only J-computers`. [docs/agents/settings.md](docs/agents/settings.md)
- **UI standard** — docs/DESIGN.md wins every conflict; Kobra on Base UI under
  src/renderer/src/components/ui, mapped in components/README.md; guards in
  src/renderer/src/lib. Typecheck, run touched tests; `ui:preview` for parts (sweep:
  `script:preview-smoke`), `script:docket-walk` for windows. No prettier on the renderer. [docs/agents/ui-standard.md](docs/agents/ui-standard.md)
- **Appearance** — two themes: Settings holds one for Code and one for Work
  (lib/appearance.ts), a window wears its place's (`placeKind`,
  `changeScheme` in lib/placeScheme.ts), the next launch opens in it
  (`appearance:scheme`, windowFrame.ts, boot.js).
  `lib/tokenContrast.test.ts` holds token pairs to the contrast contract;
  `lib/colourGuard.test.ts` refuses `dark:`, `.theme-light`, black or white
  by name, text as an opacity. **Dark is held** (`lib/darkHeld.test.ts`,
  frozen): a look light changes is a token with a value per theme
  (index.css "Held in dark"). [docs/agents/appearance.md](docs/agents/appearance.md);
  phone: [appearance-phone.md](docs/agents/appearance-phone.md)
- **Loading bones** — every skeleton is Skullet's, from a sample: `Region`,
  `Loaded`, `Bones` (components/bones.tsx); `lib/bonesGuard.test.ts` fails a
  bone by hand. [docs/agents/loading-bones.md](docs/agents/loading-bones.md)
- **Launch and bundle split** — boot.js migrates renderer preferences before
  paint. Compile caches, `tempcode-app://`, lazy chunks (`defineChunk`),
  and the index budget (`bun run check:bundle`).
  [docs/agents/launch-code-caches.md](docs/agents/launch-code-caches.md)
- **Launch mirror** — the rail paints from session summaries kept in the app
  database (src/main/server/launchMirror.ts) and reconciles with
  `session.changes`. [docs/agents/launch-mirror.md](docs/agents/launch-mirror.md)
- **Provider traffic** — every Claude and Codex child goes through the loopback
  gateway (gateway.ts, gatewayCore.ts, its own utility process). A sync push
  that adds a profile rebuilds routing and updates the gateway before the reply.
  The guide covers routing by
  headroom, usage-reset recovery across hosts, Meta keys, failure kinds (`failureKind.ts`, `FailureCard`), the
  turn's wait words, warm harnesses, GPT-6.2 Sol and Astra in the shared
  Codex catalog (defaults unchanged), the request shape trace and the codex
  model-metadata wait. [docs/agents/provider-traffic.md](docs/agents/provider-traffic.md)
- **The app bridge** — scripts/app-mcp-bridge.mjs, Codex's and Muse's app
  tools; every `app.*` call carries the thread's own `appToken`, checked by
  `bridgeCallRefusal` (apptools.ts); undeclared arguments refused.
  [docs/agents/app-bridge.md](docs/agents/app-bridge.md)
- **Prompt overhead** — what a fresh thread's first request carries, measured
  per model by `bun run script:measure-first-request`; prompt byte budgets
  (src/shared/promptBudget.ts) and the thrash guard (`context_thrash`).
  [docs/agents/prompt-overhead.md](docs/agents/prompt-overhead.md)
- **Muse Code** — provider `muse`, one `muse serve` per thread over the Muse
  Session Protocol (src/main/server/drivers/muse.ts), config dirs per account
  and skills scope. [docs/agents/muse-code.md](docs/agents/muse-code.md)
- **The giver** — `give`, `device` (devices/). [docs/agents/pc-setup.md](docs/agents/pc-setup.md)
- **Remote access** — the fixed-port listener behind the tunnel
  (src/main/server/remote/listener.ts), keys and capabilities, the path fence,
  pairing, `/ui`. [docs/agents/remote-access.md](docs/agents/remote-access.md)
- **The Linux agent host (the box)** — headless mode, `box-update`, deploy
  drift, harness and memory sync, the Mac bridge, dev servers, process guard,
  threads across hosts, the relay, devices, restart resume, backups; children
  start below the server through `spawnLowered` (childPriority.ts); what a
  window asks on connect and focus waits on no child or queue (heldAnswer.ts,
  box.md "Answers under load"); file trees cost a watch per folder, under a
  ceiling (treewatch.ts, `watches` in doctor.get).
  [docs/agents/linux-agent-host.md](docs/agents/linux-agent-host.md)
- **The Windows build** — an NSIS installer and a zip for x64, unsigned, per user with no admin
  (`%LOCALAPPDATA%\Programs\Docket`, an old install `TempCode`; data in `%LOCALAPPDATA%\Docket`); every Windows build
  passes `--config build/electron-builder.win.yml` and stages the win32 Claude CLI first
  (scripts/win-stage.ts); every `release:publish` adds them once the Mac's release is live, never failing it (scripts/release-publish-win.sh, `--no-win`); the frame (src/main/windowFrame.ts), the
  updater's Windows path (only "Restart to update" installs there), one key map (`modKey`,
  `keyHint` in src/renderer/src/lib/keys.ts), the skills links as junctions on win32
  (src/main/server/skills/links.ts); `bun scripts/e2e-updater.ts --win` proves it in the rig.
  [docs/agents/windows-build.md](docs/agents/windows-build.md)
- **The Windows host core** — command strings in Git Bash (else cmd.exe) through one `ShellSpec`
  (loginShell.ts), PATH and PATHEXT, a Job Object per harness and job through a csc-compiled helper
  (`adoptTree`, `killTree` in src/main/server/procTree.ts), junctions and copies kept in step for
  the config dirs (skills/links.ts `syncCopy`), the fence's Windows rules, ConPTY terminals; a
  Windows PC as a Mac-bridge host of the box (`hostPath`, `WINDOWS_ALWAYS_ASK`, `shellCall`).
  [docs/agents/windows-host.md](docs/agents/windows-host.md)
- **The Windows rig** — one Windows 11 evaluation image on the box for the
  Windows port, run by `agents` under QEMU/KVM, files under /srv/agents/win-vm;
  `up.sh`, `ssh.sh`, `scp.sh`, `run-in-session.sh` (a program on the logged-on
  desktop), `shot.sh`, `down.sh` in scripts/win-vm/. Two machines on it: the rig
  (proofs) and `--instance standing` (Work's, a lasting disk, SSH 22230); their
  code is src/main/server/work/winvm/machine/.
  [docs/agents/windows-vm.md](docs/agents/windows-vm.md)
- **The Windows VM's keeper** — the `standing` rig instance as Work threads' computer: the `winvm`
  pillar's states, `work.winvm.*`, setup with tcuser's policies, wake, hibernate when idle and at a stop of the
  box's service (stop signals blocked, a watcher), restore points taken asleep (disk, firmware, TPM, device);
  live resize on his press (virtio-gpu by `run/machine.json`, the door's `display.set`, §29.9);
  the `windows_*` tools on a third `ComputerService` via the guest's door (work/winvm/vm.ts), one
  thread at a time; a door for the Office helper as tcuser (`tc-office.exe`, built in the guest,
  winvm/helperDoor.ts), under `conhost --headless`; QEMU's GTK window on a display of its own (`qemu-window`, winvm/window.ts), its
  `vm:windows` video source and idle row (winvm/picture.ts), QMP's 4 fps picture else; `windows_put`/`windows_get` (files.ts) and his clipboard in and out
  (clipboard.ts, §29.8); Take over (drive.ts), thread click rings (vm.ts), Settings → Windows VM, `e2e-winvm-work.ts`.
  [docs/agents/work-winvm.md](docs/agents/work-winvm.md)
- **Live Office in a Files tab** — a shared .docx/.xlsx/.pptx opens in TempCode's editor or live in Office for
  the web, per file (`work_office_live`), in a fenced `<webview>` (src/main/officeLive.ts: tickets, a session per
  tenant, no loopback; the server's `originAllowed`); guests in one layer (work/office/live/layer.ts); the address
  by `liveAddress`/`cloudKey` (office/live/); `work.office.live.*`; `MenuState.live`.
  [docs/agents/work-office-live.md](docs/agents/work-office-live.md)
- **Work return** — a Work workspace reopens on its view, thread and places: one record per window
  (lib/workReturn.ts reads, work/shell/returnRecord.ts writes, ReturnHost.tsx moves). [docs/agents/work-return.md](docs/agents/work-return.md)
- **Search across hosts** — one query fanned out to every host
  (lib/crossHostSearch.ts), an FTS5 index per host (turnIndex.ts).
  [docs/agents/search-across-hosts.md](docs/agents/search-across-hosts.md)
- **One project across hosts** — linked projects by `linkId`, settings homed on
  the box, one rail, host glyphs (remote/projectLinks.ts, lib/linkedRail.ts).
  [docs/agents/one-project-across-hosts.md](docs/agents/one-project-across-hosts.md)
- **Chats outside every workspace** — a thread with no project or workspace is
  the home's, whatever its cwd. [docs/agents/chats-outside-workspaces.md](docs/agents/chats-outside-workspaces.md)
- **Thread notes** — `notes.md` per thread, `update_notes`, the reminders, host
  lines that never start a turn (src/main/server/threadNotes.ts,
  notesPrompts.ts). [docs/agents/thread-notes.md](docs/agents/thread-notes.md)
- **Away from computer** — a Code and a Work switch per host, each thread by
  its kind's: questions answered, approvals allowed (away.ts).
  [docs/agents/away-from-computer.md](docs/agents/away-from-computer.md)
- **Add-ons** — MCP servers every harness reaches through the `app` server,
  one copy on the box, grants in aliax-core (src/main/server/addons/).
  [docs/agents/add-ons.md](docs/agents/add-ons.md)
- **Skills** — one store, materialized per host and provider
  (src/main/server/skills/); Codex and Muse get a pointer to a skill named in a
  message, never its body (slash.ts). [docs/agents/skills.md](docs/agents/skills.md)
- **Computer use** — the `tc-computer` Swift service (on Windows the Rust `tc-computer.exe`: UI Automation, posted messages and SendInput, PrintWindow capture; native/tc-computer-win, §29; the rig proofs `e2e-computer-win.ts` and `TC_WIN_RIG=1` winRig.hold.test.ts), the `computer_*` tools,
  confirmations, the session tier and the Mac bridge gate (src/main/server/computer/,
  docs/computer-protocol.md §17.8, §18; bridge timing, held calls and proof wrapper ordering);
  the journal of each call's steps and pictures (computer/history.ts, §17.9) behind the
  right panel's Computer section. Work holds edits in desktop Office and on listed
  co-authoring hosts (`coauthorRead`, src/shared/computer/outward.ts), with a fresh
  browser read and no grant. [docs/agents/computer-use.md](docs/agents/computer-use.md)
- **Live video** — the computer an agent drives as H.264 video on screen-relay's NSL1 wire
  (src/shared/video/nsl1.ts): `video.open`, `.close`, `.paste`, `.copy`, `.size` (shared/video/guestSize.ts), a ticket per stream, the
  `/video/<stream>` socket and `VideoRelay` (src/main/server/video/), who may watch (`mayWatch`); the
  box's browser headed on a private display at twice the page's pixels (2560×1600, scale 2) under our own window manager, one `relay-engine` per
  viewer (src/main/server/work/browser/box/); the Mac's windows from tc-computer (`capture.video.*`
  on descriptor 3: Capture/VideoCapture.swift, ComputerService/Video.swift, the flow in
  ComputerServiceKit/FlowControl.swift); a PC's from tc-computer.exe on a named pipe: Windows.Graphics.Capture and
  Media Foundation's H.264 encoder, native/tc-computer-win/src/video and src/platform/video.rs, §30 "The Windows service"); the desktop's worker viewer
  (lib/video: guest size, raw input, local hardware cursor, ping and draw times), Computers page
  (surfaces/ComputersView.tsx); the phone's viewer (ios/TempCodeClient Video/, `LivePicture`). [docs/agents/live-video.md](docs/agents/live-video.md)
- **Keep awake** — the Mac's display held awake while threads work (server/keepAwake.ts); a passwordless screen saver is not a lock (shared/screenState.ts). [docs/box.md](docs/box.md) "Keep awake"
- **Background work and watching** — background tasks on the session row, the
  Watching state, the Activity section (src/shared/watch.ts, lib/activity.ts).
  [docs/agents/background-work-and-watching.md](docs/agents/background-work-and-watching.md)
- **Review before merge** — the `merge_branch` reviewer and gate. The box keeps global Reviews. [docs/agents/review-before-merge.md](docs/agents/review-before-merge.md)
- **The desktop transcript** — a viewport window (AgentTranscript.tsx,
  lib/transcriptWindow.ts), the streaming reveal, markdown in a worker.
  [docs/agents/desktop-transcript.md](docs/agents/desktop-transcript.md)
- **The interactive lane** — `session.focus`, request lanes and the push
  coalescer (src/main/server/lane.ts, focus.ts).
  [docs/agents/interactive-lane.md](docs/agents/interactive-lane.md)
- **The renderer over time** — React 19.3.1, the renderer soak and its gate
  rows, the rules that keep a push re-rendering only what it changed.
  [docs/agents/renderer-over-time.md](docs/agents/renderer-over-time.md)
- **The shape that scales** — profiling, checkpoints, the running cap and the
  stats worker. [docs/agents/shape-that-scales.md](docs/agents/shape-that-scales.md)
- **The iOS contract** — `bun run gen:swift` makes `ios/TempCodeContract` from zod; never edit Generated/.
  [docs/agents/ios-contract.md](docs/agents/ios-contract.md)
- **The iOS client** — ios/TempCodeClient, ios/TempCode, docs/IOS-DESIGN.md, the look (the kit in Design/,
  `gen:ios-tokens`, `gen:ios-icons`, the look guard), Work, sim proofs. [docs/agents/ios-client.md](docs/agents/ios-client.md)
- **The iPad** — the desk from 1,000 pt (`DeskSides`, Sources/Desk/), `TC_PAD` proofs. [docs/agents/ipad-layout.md](docs/agents/ipad-layout.md)
- **Read and unread** — the host owns a thread's read mark
  (`sessions.read_at`, `SessionMeta.readAt`; `session.markRead` and
  `session.markUnread`), laid over each client's map; masters, the dot, the Dock badge.
  [docs/agents/read-and-unread.md](docs/agents/read-and-unread.md)
- **Files and the editors on the phone** — a file's page (`FileReaderPage`, `Route.file`, `ReaderVerbs`), a deck's notes and
  filmstrip, its place kept (`ReaderPlaces`), renders in memory alone (`ReaderCache`), native Comments and Review Changes
  (`WorkComments`, `WorkReview`, `ReaderFrame`), Page Preview with Print (`PagePreviewSource`), the hosted editor on a `.tcdoc`
  or `.tcsheet` kept as a file (`work.guests.ticket {at: 'item'}`, `opensOf`), a file from Files there, Ask finding or starting its
  thread (`FileAsk`), Save to TempCode (`TempCodeShare`, `ShareInbox`, `ShareUploader`), the clicker's screen. [docs/agents/work-phone-files.md](docs/agents/work-phone-files.md)
- **Native chat source research** — what the phone can learn from native chat apps. [docs/agents/native-chat-source-research.md](docs/agents/native-chat-source-research.md)
- **The menu bar** — src/shared/menuTree.ts is the menu as data.
  [docs/agents/menu-bar.md](docs/agents/menu-bar.md)
- **The fleet switches** — Pause, Resume, Stop and Archive done over a scope
  (`session.batch`, lib/threadBatch.ts). [docs/agents/fleet-switches.md](docs/agents/fleet-switches.md)
- **Plans and the auto-start** — `plan_complete` and the build it starts. The box keeps global Plans. [docs/agents/plans-auto-start.md](docs/agents/plans-auto-start.md)
- **One build per plan, the project plan** — the `project-plan` thread type
  (docs/PROJECT-PLAN.md). [docs/agents/plans-project-plan.md](docs/agents/plans-project-plan.md)
- **Master threads** — a pinned master's batch of root threads, the queue and
  running cap, the batch's steps engine, the board (docs/master-threads.md,
  src/main/server/batch.ts). [docs/agents/master-threads.md](docs/agents/master-threads.md)
- **Work editors** — what the document, sheet and deck kinds share: who hears a key (`data-editor-keys`,
  `MenuState.editing`), File → Print… and Export… as one `work:command` event a kind's Body answers
  (`useWorkCommands`), the Preview contract (`work/formats/preview.ts`, `previewProblems`), Print (`printOut.ts`), a file's
  fonts (`work/formats/fonts.ts`: Office names drawn with work-kit's free twins), and the conversion
  runner's `+renderer` formats, `ready`, his press and the shared-file rule.
  [docs/agents/work-editors.md](docs/agents/work-editors.md)
- **Work: money** — receipts to a ledger by job (pillar 60): `Money/Ledger.tcsheet` in the workspace's
  folder, read by header name; rules and sums in `src/shared/work/money.ts`;
  every way in waits in `work_money_inbox` for his accept; RapidOCR reads a receipt, never a model; no act kind,
  threads write nothing. [docs/agents/work-money.md](docs/agents/work-money.md)
- **Microsoft Forms in Work** — pillar 65 `msforms`: real Forms made, opened, collected and read; only the box
  browser's carrier drives Forms (`CARRIER_ONLY_HOSTS`),
  `msform.make` and `msform.publish` are held, answers live in memory alone, Purdue's withhold.
  [docs/agents/work-msforms.md](docs/agents/work-msforms.md)
- **Speed** — the budgets (D, H, G, L, P and Work's B), `bun run perf` (scripts/perf),
  the soak's scenes, the stamps, a cache's rules. Navigation budgets D21–D32 use `nav-*` and `rest-*` on
  the pair and the reporting-only `renderer-soak-nav` publish row. [docs/agents/docket-perf.md](docs/agents/docket-perf.md),
  [work-perf.md](docs/agents/work-perf.md)
- **work-kit** — the private package shared with LifeOS, pinned as a devDependency at
  `git+https://www.github.com/LandonDev/work-kit.git#<sha>` (bun cannot fetch a private
  `github:` spec), kept out of the app by electron-builder; scripts/workKitPin.test.ts.
  [docs/agents/work-kit.md](docs/agents/work-kit.md)
- **Work** — a job as a workspace (one per sector per host), behind one switch
  per host, off by default (`work.get`, `work.set`); code branches on the row
  (`workspaces.kind`, `sessions.scope`), never on the switch. The frame: `WORK_MODULES`, `WorkCtx`, one tool mount
  (`withWorkTools`, `app.workTools`); the composer's `@` for Work's things, a
  pillar's `mentions` within `mentionReachOf` (work-canvas.md "Mentions"); a pillar fills its own folder, edits no
  shared file and reaches the frame only through `WorkCtx`
  (`work/pillarReach.test.ts`); the screens are the rail's Work heading, Work
  Chats, the column's views (`WORK_VIEWS`), the canvas pane and Settings → Work
  ([docs/agents/work.md](docs/agents/work.md)). Scope and the fence: a Work
  thread is stamped once at create, follows its parent or starter on any host,
  and loads no MCP server but the app's own on Claude Code, Codex and Muse
  ([work-scope.md](docs/agents/work-scope.md)). The hold: every act that sends,
  posts, shares, books or submits is a held kind made through
  `ctx.held.create`, as is an agent's change to a file others can open
  (`office.edit`, `google.edit`), and runs only on his press (`mustBePerson`; one `decide` for one item or many,
  Send later) or a narrow grant he made or took (outbox/earned.ts); a thread asks his press with `outbox_request`
  only on his own words; one count, `needsHim`; Away releases none; what it cannot catch (the
  shell, an unnamed control) is listed in the outbox's account below. The
  Work service is
  [work-service.md](docs/agents/work-service.md); whole jobs proven end to end,
  and what is still unproven, are [work-proofs.md](docs/agents/work-proofs.md);
  what we ship from others, and the tools run as separate processes, is
  `THIRD-PARTY-NOTICES.md`. Each pillar's account:
  [outbox](docs/agents/work-outbox.md), [canvas](docs/agents/work-canvas.md) (a dropped or opened file takes the kind `kindForFile` names, kept in the workspace's folder), [subagent files](docs/agents/work-subagent-file.md) (`ctx.working`), [lifeos](docs/agents/work-lifeos.md), [routines](docs/agents/work-routines.md) (a routine may run a pillar's host job, `WorkModule.jobs`, no thread), [rules](docs/agents/work-rules.md), [mail](docs/agents/work-mail.md) (work-kit's mail client on the host's LifeOS session: list, reader (its frames never touch the network), composer, settings; a held draft's Send waits out its undo time in the window; Send later in a named zone on his press alone, timed by LifeOS's backend (15-minute grace, `mail.missed` in the digest); an attachment opens in its canvas kind beside the mail, fetched by the host into the item's folder (`{at: 'mail'}`, `work.canvas.fetch`), the Mail view's pane `mailPaneOf`, a document read only until Keep as document, Save to workspace `work.canvas.keep`; the look is docs/DESIGN.md "The Mail view"; Waiting on: sent mail no one answered, kept by LifeOS (`mailWaits`, `mail.waiting`), a nudge thread on his press, an opt-in routine, an unsent nudge dropped on a reply, `mail_waiting`; the chat beside the mail: a thread `work.mail.chat.adopt` marks, narrowed by `WorkModule.callRefusal` and `harnessDenied` (mail/chat/, work/narrowing.ts), its cards through `mail_offer`), [messages](docs/agents/work-messages.md) (chat beside Mail, pillar 56: LifeOS holds his Slack, Discord, iMessage and Teams as conversations (`chats`, `chats:*`); screens in work/messages/ over one seam, `data.ts`; names and rules in `src/shared/work/messages.ts` (`CHAT_ROUTES`, `OWN_REPLY_HELD`, `AGENT_CHAT_SECTORS`, `staleOf`); his own reply goes on his press through the host, a thread's is the held kind `chat.reply` with no matcher, Copy where nothing can send; `messages_read`, `messages_draft_reply`; a chat's file rides `{at: 'mail', from: 'chat'}` on the pane `messagesPaneOf`), [tasks](docs/agents/work-tasks.md), [plays](docs/agents/work-plays.md) (a job's repeated work started with one press, in the routines pillar: `work_routines_plays`, the Plays view, Run a play… on a thing, Save as a play… on a thread; a routine may run one), [agenda](docs/agents/work-agenda.md), [people](docs/agents/work-people.md) (a page a person in the sector: the People view, `people:directory` and `people:page`, ways in from Mail and Agenda, read-only `person_page`), [docs](docs/agents/work-docs.md) (`doc_find`, Preview waits for edits and keeps partial counts), [history](docs/agents/work-history.md), [formats](docs/agents/work-formats.md), [sheets](docs/agents/work-sheets.md) (an .xls, .ods or .tsv opens as an Excel copy the host makes, `sheets/formatsIn.ts`; the file changes only by his press, `work.sheets.imported`; Preview and export drawn by LibreOffice on the file's host, `sheets/preview.ts`), [office](docs/agents/work-office.md) (Office as a renderer: `docx → pdf+word` and four more converters in `office/render.ts`, each offered by a carrier only once proven there, `RENDER_PROVEN`: the box's VM all five, the Mac and a PC none yet; the VM woken only by his press), [Teams files](docs/agents/work-teams-files.md) (a Mac's OneDrive folders, and OneDrive in the box's Windows VM read through the guest's helper, `office/vm/`: a library there is the box's with `vm: true`, `vmSignIn` walks his sign-in to his phone's number; Office tools go to the VM or the desktop by the file's key, `placesOf`) (a key may name another host's file only in the verbs `elsewherePath` lists: remote-access.md "The Work fence") (a mapped drive keeps its letter, `keepDrive`; gone, it reads not reachable, office/files/reach.ts) (a place two machines hold is one row; an empty Files view names its true cause with its press; a file opens in a Files tab with no thread, and Ask docks the thread that already holds it (`threadsHolding`); a new Work workspace starts with his desktops, the VM and the copy on), [google](docs/agents/work-google.md), [guests](docs/agents/work-guests.md), [pdf](docs/agents/work-pdf.md), [slides](docs/agents/work-slides.md) (a deck presented: the slideshow and the presenter's view, two windows the main window draws, `src/main/present.ts`, `work/slides/show/`; its builds the show's steps, each its own picture, with fades, pushes, video and sound, `slides/builds.ts`, `steps.ts`, `media.ts`; a phone as its clicker over `work.slides.show.*`, `slides/clicker.ts`, `/ui`; a deck kept by its file, each tab a seat with its own mode, `deckKey`; its picture kept slide by slide and drawn by one LibreOffice kept running, `slides/pictures.ts`, `resident.ts`; edited by hand, `work/slides/edit/`: a shape picked, moved, sized and turned on the stage, words typed in a box on the slide under work-kit's format row, the Format sheet with its Animate tab, slides in the strip and the Sorter; his own edits written at once, `work.slides.edit`, `slides/hand.ts`, by a deck tool kept running, `slides/deckResident.ts`, undone by packs of the parts each changed; every edit an agent's too through `slides_edit`, all but `copy` proven in real PowerPoint; Preview and export, `slides/out.ts`, `work/slides/preview/`, `presentPdf`; a .ppt, .odp, .key or Google deck read only until Make a copy to edit, `slides/formatsIn.ts`, `copyToEdit.ts`; In PowerPoint, PowerPoint's own slideshow of a deck, offered on his Mac alone, `office/present.ts` `PRESENT_PROVEN`), [media](docs/agents/work-media.md), [frameio](docs/agents/work-frameio.md), [meetings](docs/agents/work-meetings.md), [prep](docs/agents/work-prep.md) (a meeting's page, pillar 55: one page an event per workspace on its host, `work_prep_pages`; facts read from LifeOS with no model by one fenced gatherer, prep/gather.ts; `work.prep.*`, the push `work.prep`; a view with no column row, `WorkViewDef.inside`, opened by `openWorkView({view: 'prep', event})` from Agenda's Prepare and Follow up; a brief and a follow-up are Work threads the host starts on his press, writing through `prep_write` and `prep_follow_up`; suggested tasks filed on his tick, `work.prep.decide`; the follow-up mail is LifeOS's own held draft; Prepare ahead an opt-in routine, withheld for Purdue), [forms](docs/agents/work-forms.md), [dashboards](docs/agents/work-dashboards.md), [browser](docs/agents/work-browser.md), [projects](docs/agents/work-projects.md) (the project screens, mirrors, a project's settings), [tracker](docs/agents/work-tracker.md) (the Projects place); [Connections](docs/agents/work-connections.md) (Settings → Connections: every sign-in and helper per computer as working, broken or needs you with its fix; a pillar's optional `health` on its module, `work.health`, `work.lapses`, the read-only `work_connections` tool, a toast before a known end), [capture](docs/agents/work-capture.md) (pillar 53: the global key and its window, src/main/capture.ts and capture.html; a forwarded mail is LifeOS's own; the phone's voice note, transcribed there, `VoiceNote` and `OnDeviceSpeech`; quick adds from "Capture" or "Unsorted"), [files](docs/agents/work-files.md) (the Files place, pillar 54: the finder with tabs, `src/renderer/src/work/files/`; a Google Drive per account of the workspace, `drive.file` only (places/drive.ts, driveVerbs.ts, google/drive.ts); the grammar `src/shared/work/files.ts` with `kindOfEntry`, the one table of file types, `seatOf` (every file opens in a tab) and `threadCanvasOf`; `work.files.*`; tabs kept on the workspace's host, a file tab a canvas item of `filesPaneOf` with no thread, a second file at its side, a window's Beside seat; one door for every change, files/policy.ts `locate`, `admitWrite`, `sharedOf`: a thread's change in a place others can open is the held `file.act`, never run; files/write.ts never writes over anything, files/save.ts replaces bytes by version, or his own lost save; verbs.ts, moved.ts, trash.ts, upload.ts, saveAs.ts (Save As…, linked); the places behind one adapter each: the workspace's folder, Teams and OneDrive on a Mac, a PC or in the Windows VM (vmVerbs.ts), LifeOS with its projects and From mail (places/lifeos.ts), Google Drive (places/drive.ts); search, Go to and saved searches (search.ts, names.ts); previews made on the file's own host (preview.ts), PDF marks and media notes kept by the file; the `file` canvas kind and the save line from `shell.saved`; Ask docks a chat beside the file, a thread only once he sends; the `files_*` tools, the `file` chip and `@`; a file of another host opens as a copy, also from a remote key (`ELSEWHERE_METHODS`); the keys ride the view's chunk (`chords.ts`, `bindings.ts`), the first paint holds `lib/filesKeys.ts`'s port alone; the phone's Files page), [search](docs/agents/work-search.md) (one search for everything in Work, pillar 62: ⌘⇧K, `search_work`, a picker on `PickerDialog` opened through `lib/workSearchPort.ts` `openWorkSearch`; a pillar lists `search: [source]` on its module, `SearchSource` in work/search/source.ts, and one with `mentions` alone is found through them; the frame `runSearch` holds every source to the wait, the fence checked twice, the cap and one quiet line a cause; `work.search.query` in two speeds and `work.search.opened`, both `approve`; people, open tasks and events answered from memory, search/mirror.ts; Files asked through its own methods (search/ask.ts) and opened through `openInFiles`, a LifeOS document under Files, Messages and Money by their own sources; the read-only `work_search` tool over the thread's own reach; Recent kept as titles and ids in `work_search_recent`), [clashes](docs/agents/work-clashes.md) (two events at once or too far apart to drive between, across jobs; LifeOS finds them, the host tells and masks), [templates](docs/agents/work-templates.md) (templates per job, pillar 59: a template is a file, his own in the workspace folder's `Templates`, the host's for all jobs, our starters by sector under `resources/work-templates`; a field is `{{Client}}` in the file's text, `src/shared/work/templates.ts`; Word and Excel filled as zips on a scratch copy, a deck by the slides pillar's edit; `work.templates.*`, `template_list`, `template_make`, `template_save`; `makeFromTemplate` in templates/api.ts for other pillars), [digest](docs/agents/work-digest.md) (how Work tells him things, pillar 64: `ctx.tell` with `done`, `only` and `quiet`, a deadline `by` and never a volume, `WorkModule.tells`, src/shared/work/tell.ts; the rule `decide` in work/digest/rule.ts; the ledger `work_digest_*` and the day made once at his time in the last desktop's zone; `work.digest.*`; a notice with no thread through `Notifier.work`, the `work` field on `Notice`, the relay and `tc.work`; the gate for threads that started on their own (digest/gate.ts); sources for a pillar that hands a read (digest/sources/); the Outbox's tells (outbox/tells.ts, `ActKindDef.by`); the lazy `work-digest` chunk: two toasts, the Digest sheet, Settings → Digest, src/main/notice.ts; `digestOpensPort` and the digest's `TodaySource`; the phone's Digest (`DigestModel`, `DigestScreen`, `PushTarget`)), [review](docs/agents/work-review.md) (the weekly review, pillar 63: Review, a page above the workspaces under the rail's Work heading, `WORK_PLACE_ROWS` in lib/workPlaces.ts and `WORK_PLACES` in work/places, opened with `shell.openWorkPlace`; each host answers its own part of a week, `work.review.week`, and the window merges them by sector; the rules are one pure file, `src/shared/work/review.ts`: calendar time measured, desk time an estimate that always says "about", `hoursOf`, `mergeKept`; the events scan is bounded and paced (`review/gather/threads.ts`, `bun run script:bench-review` on a copy); a slipped row's three presses go through `work.review.settle`; made Fridays by a routine that runs a host job, `review.make`; the read-only `week_review` tool answers a thread its own job alone), [today](docs/agents/work-today.md) (one page for every job, built in the window: a page is a row in lib/workPlaces.ts and a place in work/places, `shell.openWorkPlace`; a `TodaySource` in `work/<slug>/today.ts` and one line in `TODAY_SOURCES` adds rows or marks; one LifeOS session for all sectors, `useEachWorkspace` for rows on hosts; a held row opens `HeldDetail` in a sheet, never a Send in a row)
