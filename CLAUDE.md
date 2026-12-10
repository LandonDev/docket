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
- An isolated instance reads the installed app's Aliax vault (its accounts)
  unless `TEMP_CODE_ALIAX_DATA_DIR` names one of its own: set it for a fresh
  profile that needs no account. On the shared vault it never removes an
  add-on's grant (`borrowsVault`, addons/addonGrants.ts).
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
  (scripts/release-publish.sh) ships HEAD's 1.0.N to the feed; release.ts's line says what a release
  takes to reach him, quick or Publish, and the box's Update (scripts/lib/releaseReach.ts); both are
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
- **Workspace links** — a job joined to code workspaces by his press (work/links/, pillar 66); `linkFrom` marks a
  code thread a job started: fenced (`fencedSession`), yet it lands and sits in a Work master's batch.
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
  src/renderer/src/lib; a time he reads is `clockTime`/`clockWords`, 12-hour from an instant (lib/clockGuard.test.ts). Typecheck, run touched tests; `ui:preview` for parts (sweep:
  `script:preview-smoke`), `script:docket-walk` for windows. No prettier on the renderer. [docs/agents/ui-standard.md](docs/agents/ui-standard.md)
- **Appearance** — a theme for Code, one for Work (lib/appearance.ts); a
  window wears its place's (`placeKind`, `changeScheme`, lib/placeScheme.ts),
  opens in it (`appearance:scheme`, windowFrame.ts, boot.js). Themes and the composer's models are one record on
  every computer, newest wins per field, never waiting for the box (shared/appearanceSync.ts, remote/appearanceSync.ts,
  lib/appearanceSync.ts); a given or managed computer follows and writes none.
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
  gateway (gateway.ts, gatewayCore.ts, a utility process). A sync push
  adding a profile rebuilds routing and the gateway before the reply.
  The guide covers routing by
  headroom, usage resets, threads resuming by themselves (limitResume.ts), the limits strip (limitStrip.ts), Meta keys, failure kinds (failureKind.ts),
  compaction (compaction.ts), wait words, warm harnesses, the agent apps' versions, updates and
  own updaters off (src/shared/agentApps.ts, `updatePlan`), launches held while one installs
  (installGate.ts), the version each thread started on (`sessions.app_version`), GPT-6.2 Sol and Astra
  (defaults unchanged), the request shape trace and the codex
  model-metadata wait. [docs/agents/provider-traffic.md](docs/agents/provider-traffic.md)
- **The app bridge** — scripts/app-mcp-bridge.mjs, the app tools of Codex, Muse and Antigravity, served in
  process over loopback HTTP (appMcpHttp.ts, `httpRefusal`; the child is Codex's and Muse's fallback,
  `TEMP_CODE_APP_TOOLS_STDIO=1`) with `ask_user_question` (`TEMP_CODE_ASK`); every `app.*` call carries the thread's own `appToken`, checked by
  `bridgeCallRefusal` (apptools.ts); undeclared arguments refused.
  [docs/agents/app-bridge.md](docs/agents/app-bridge.md)
- **Prompt overhead** — what a fresh thread's first request carries, measured
  per model by `bun run script:measure-first-request`; prompt byte budgets
  (src/shared/promptBudget.ts) and the thrash guard (`context_thrash`).
  [docs/agents/prompt-overhead.md](docs/agents/prompt-overhead.md)
- **Muse Code** — provider `muse`, one `muse serve` per thread over the Muse
  Session Protocol (src/main/server/drivers/muse.ts), config dirs per account
  and skills scope. [docs/agents/muse-code.md](docs/agents/muse-code.md)
- **Antigravity** — provider `antigravity`: Google's unmodified `agy acp` per thread over ACP; agy holds the
  Google token and Docket never reads, syncs or logs it. Hidden until `agy` is installed and signed in on
  that host (`antigravityOffered`, src/shared/antigravity.ts; `offeredProviders`, catalog.ts); aliax-core's
  `antigravity` rows are host-local metadata with no secret (`<slot>@<host>`, `NoSecretError` refusals).
  The driver (drivers/antigravity.ts, harness/antigravityEngine.ts) takes no gateway lane; fixtures per
  pinned agy version under drivers/fixtures/antigravity, played by harness/antigravityFakeAcp.mjs.
  Sign-in is agy's own `--login`, its link out and his code to its stdin alone (server/antigravitySignIn.ts,
  `antigravity.signIn.*`, aliax/views/GoogleSignInDialog.tsx).
  A thread holds its Google account: his pick moves it (`session.reroute {account}`), failover is a switch on
  by default (`limits.agySwitch`), never off a pin (`hold` in `chooseAccount`).
  Work threads run fenced: own config dir and empty root per start, built-ins off by name, watched
  (antigravityWork.ts; offline proof fence-antigravity.proof.test.ts). agy's checklist (ACP `plan`,
  `update_steps`) lands as `update_plan` calls the todo fold counts (antigravityProtocol.ts `planItems`,
  toAgentEvent.ts), so the board's tally, percent and ETA steps move as on every provider. A host line goes
  into an open prompt alone as a steer (`whisper`); a command agy runs in the background holds the thread in
  `watching`, since agy keeps its prompt open until the command ends. agy's own
  `invoke_subagent` and `ask_question` are refused by Docket's `hooks.json` in every profile (`agyHooksJson`); it asks
  through the bridge's `ask_user_question`, a real card by the registry's `askQuestions`, 150 s a call under agy's 3-minute MCP cut; a subagent's
  `<uuid>:call_…` frames make no rows (`isSubagentCall`). Google's mid-stream 400 goes on once in a fresh session from the
  thread's history (`refused`, `AGY_FRESH_SESSION`); app tool answers are cut at 40 KB for agy (`capToolResult`).
  [docs/agents/antigravity.md](docs/agents/antigravity.md)
- **The giver** — `give`, `device` (devices/). [docs/agents/pc-setup.md](docs/agents/pc-setup.md)
- **Several computers** — the box, his Macs and PCs as hosts. The hardware stamp (src/main/hardwareId.ts, `peer.register`,
  `peers.hardware.<envId>`): reported; refused only behind the box setting `peers.identity.enforce`, off as landed, with the
  calls made as a computer on a link not registered as it (`BOUND_PEER_METHODS`, remote/peerBound.ts: a new peer method adds a
  line; `tc-local identity.check`, `.enforce`, `.clear`). A copied Mac is never opened: `scripts/mac/start-fresh.sh` first. A copy asks before its data opens: made its own
  (everything copied set aside at boot, freshMove.ts) or Quit; a replace ask only his Allow moves (copyChoice.ts).
  `mac` names the thread's own Mac, else the Mac placement picks, never a PC; placement (`pickHost`,
  server/placement.ts) takes his own computers by `needs` (`mac`, `windows`, `linux` by platform), his order and a free slot, `any` this host too, never a given or managed one, and
  says why (`placed`; `list_hosts`; a box thread's computer call with no Mac, computer/chooseMac.ts); a thread on one of his computers starts threads on another through the box (`thread.forward`, remote/threadForward.ts, shared/forwarding.ts); his order of computers and the Mac releases run on are `hosts.order`, `hosts.releaseMac`,
  kept on the box (rulesSync kind `hosts`; remote/hostComputers.ts; "his own" is `ownComputer`). One name per computer, kept on it: `host.name`, else the Computer Name, else the hostname
  (src/main/hostLabel.ts, `host.name.set`); rows fold by stamp, never by name (`pastIdentities`). Between Macs the box relays a workspace preamble (none to a managed computer), memory nudges, harness
  config newest file wins (harnessSync.ts, the giver's Take; a home each, peerHomes.ts) and a Mac's publish (`release.announce`); backups carry `mac-<short id>` (`shortEnvId`). A computer's kind (giver, own, given,
  managed) is on the box's binding, set only by `devices.kind` (give); `mayAct` answers who may act on whom
  (src/shared/computerKind.ts). `own` is admin less a deny list (src/shared/ownCaps.ts names every admin row; never on a key
  row, held while the binding says so), and the giver's fence (`ownFenceRefusal`) waits for his switch (pc-setup.md). A Mac keeps Docket open at login and after a crash through a login agent and a marker
  (src/main/keeper.ts, `keeper.set`; never under the real app's label from a test). A computer's state is one fold and one
  wording (`hostState`, `hostWords`, src/shared/hostState.ts; `useHostState`, lib/hostState.ts; the phone's `HostState`; the guard lib/hostWordsGuard.test.ts, ios/ too).
  One status a sync kind: each leg's `SyncStatus` rides the `sync` host-facts part, the box answers `sync.status`,
  `sync.now` nudges the keepers (src/shared/syncStatus.ts, remote/syncBook.ts). Ready for work: `host.readiness`, rows as data per
  platform (src/shared/readiness.ts), drawn by computers/Ready.tsx; `scripts/mac/first-setup.sh` the `sudo` part of a Mac's first setup. [docs/agents/several-computers.md](docs/agents/several-computers.md)
- **Remote access** — the listener behind the tunnel, keys, capabilities,
  pairing, `/ui`; the path fence (`fenceCaller`), never on his desktop's
  Work verbs. [docs/agents/remote-access.md](docs/agents/remote-access.md)
- **The Linux agent host (the box)** — headless mode, `box-update`, deploy
  drift, harness and memory sync, his own MCP servers started per workspace (userServers.ts), the Mac bridge, dev servers, process guard,
  threads across hosts, the relay, devices, his own computers' dev servers through the box (portSource.ts), restart resume, backups, a batch thread's work in progress as `refs/docket/wip/<thread>` in a mirror per project (remote/wipRefs.ts, box.md "Work in progress on the box"); children
  start below the server through `spawnLowered` (childPriority.ts); what a
  window asks on connect and focus waits on no child or queue (heldAnswer.ts,
  box.md "Answers under load"); file trees cost a watch per folder, under a
  ceiling (treewatch.ts, `watches` in doctor.get); a loop stopped 5 s gets its stack in stalls.log, 120 s a
  restart (loopWatch.ts `watchdogFor`, box.md "A loop that never comes back").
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
  thread at a time; drags §29.4.3; a door for the Office helper as tcuser (`tc-office.exe`, built in the guest,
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
  the box, one rail, host glyphs (remote/projectLinks.ts, lib/linkedRail.ts); a far start with no checkout
  clones the repo first, `project.cloneAll` for Clone all (server/projectLinks.ts); checkouts in facts, his pick (checkouts.ts).
  [docs/agents/one-project-across-hosts.md](docs/agents/one-project-across-hosts.md)
- **Chats outside every workspace** — a thread with no project or workspace is
  the home's, whatever its cwd. [docs/agents/chats-outside-workspaces.md](docs/agents/chats-outside-workspaces.md)
- **Thread notes** — `notes.md` per thread, `update_notes`, `post_status` (a status
  posted in plain words as a thing happens), the reminders, host
  lines that never start a turn (src/main/server/threadNotes.ts,
  notesPrompts.ts). [docs/agents/thread-notes.md](docs/agents/thread-notes.md)
- **Expected times** — a thread's steps timed, a batch's finish, what is coming, commands by kind (src/main/server/eta/); the measure
  `bun scripts/eta-replay.ts` judges every change, `bun scripts/eta-report.ts` says how good the times are. [docs/agents/etas.md](docs/agents/etas.md)
- **Away from computer** — a Code and a Work switch per host, each thread by
  its kind's: questions take the recommended option, approvals allowed (away.ts); a master hears the night order at once, or at its running turn's end.
  A question card never expires and his message answers it ("Questions").
  [docs/agents/away-from-computer.md](docs/agents/away-from-computer.md)
- **Add-ons** — MCP servers every harness reaches through `app`, one copy
  on the box, grants in aliax-core; any thread sets one up (src/main/server/addons/).
  [docs/agents/add-ons.md](docs/agents/add-ons.md)
- **Skills** — one store, materialized per host and provider
  (src/main/server/skills/); Codex and Muse get a pointer to a skill named in a
  message, never its body (slash.ts). [docs/agents/skills.md](docs/agents/skills.md)
- **Computer use** — the `tc-computer` Swift service (on Windows the Rust `tc-computer.exe`: UI Automation, posted messages and SendInput, PrintWindow capture; native/tc-computer-win, §29; the rig proofs `e2e-computer-win.ts` and `TC_WIN_RIG=1` winRig.hold.test.ts), the `computer_*` tools,
  confirmations, the session tier and the Mac bridge gate (src/main/server/computer/,
  docs/computer-protocol.md §17.8, §18; bridge timing, held calls and proof wrapper ordering);
  the journal of each call's steps and pictures (computer/history.ts, §17.9, kept 90 days) behind the
  right panel's Computer section. Work holds edits in desktop Office and on listed
  co-authoring hosts (`coauthorRead`, src/shared/computer/outward.ts), with a fresh
  browser read and no grant. A slow app is asked once more with a longer wait (`slowAt`, `axTimeoutMs`), and a lost
  element, window or name is found again (§31). No browser page is refused (the check came out 2026-12-08, §25.12).
  A one-time code is his on a card, a box thread's on the Mac, never in a record (`code: true`, §17.6); `wait`
  takes `until` (§7.1); under `brief` a step that cannot work in the background takes the front for a moment
  (frontFall.ts, §26.17). The screen proofs run at night under Away, never in a publish (release-gate.md);
  the chore bench is `script:e2e-computer-chores` (§21.8). [docs/agents/computer-use.md](docs/agents/computer-use.md)
- **Live video** — the computer an agent drives as H.264 video on screen-relay's NSL1 wire
  (src/shared/video/nsl1.ts): `video.open`, `.close`, `.paste`, `.copy`, `.size` (shared/video/guestSize.ts), a ticket per stream, the
  `/video/<stream>` socket and `VideoRelay` (src/main/server/video/), who may watch (`mayWatch`, then the watch rule by kind,
  shared/video/watchRule.ts, asked by every source and again on the watched machine), the sign there with Stop (`video.watchers`,
  chrome/WatchedLine.tsx, the menu bar); the
  box's browser headed on a private display at twice the page's pixels (2560×1600, scale 2) under our own window manager, one `relay-engine` per
  viewer (src/main/server/work/browser/box/); the Mac's windows from tc-computer (`capture.video.*`
  on descriptor 3: Capture/VideoCapture.swift, ComputerService/Video.swift, the flow in
  ComputerServiceKit/FlowControl.swift); a PC's from tc-computer.exe on a named pipe: Windows.Graphics.Capture and
  Media Foundation's H.264 encoder, native/tc-computer-win/src/video and src/platform/video.rs, §30 "The Windows service"); the desktop's worker viewer
  (lib/video: guest size, raw input, local hardware cursor, ping and draw times), the Computers place's
  Screens (surfaces/ComputersView.tsx, in ComputersPlace.tsx beside Overview); the phone's viewer (ios/TempCodeClient Video/, `LivePicture`). [docs/agents/live-video.md](docs/agents/live-video.md)
- **Load** — each computer's CPU and memory, Docket's part: `load.get`, server/load/; host facts, stamped parts sent with presence only when moved, `hosts.facts` and the `hosts` push (shared/hostFacts.ts, server/hostFacts.ts, remote/hostsTable.ts). [docs/agents/host-load.md](docs/agents/host-load.md)
- **Keep awake** — the Mac's display held awake while threads work (server/keepAwake.ts); a passwordless screen saver is not a lock (shared/screenState.ts). [docs/box.md](docs/box.md) "Keep awake"
- **Background work and watching** — what a thread runs, in one line
  (`busyWith`, runWords.ts); a steer backgrounds the command
  (steerMove.ts); his Stop with a steer waiting answers it once, a press is
  one press, `/compact` queues as the command (the composer's Compact / Queue compact / Compact queued, first in the queue,
  run at the turn's end, a watch's too), ⌥⏎ compacts then sends
  (stopSteer.ts; docs/box.md "Stop with a steer waiting, and /compact").
  [docs/agents/background-work-and-watching.md](docs/agents/background-work-and-watching.md)
- **Review before merge** — `merge_branch`: review and gate in the app's own checkouts of the commit (`treeAt`), steer, `cancel`, a ref-bound fast-forward; the gate queue keeps a line per repo (`lineOf`) and a waiting landing's place across a restart. The box keeps global Reviews. [docs/agents/review-before-merge.md](docs/agents/review-before-merge.md)
- **The desktop transcript** — a viewport window (AgentTranscript.tsx), a
  master's report fold, the streaming reveal, markdown in a worker.
  [docs/agents/desktop-transcript.md](docs/agents/desktop-transcript.md)
- **Send to thread** — a message into another thread; Report to Docket.
  [docs/agents/send-to-thread.md](docs/agents/send-to-thread.md)
- **The interactive lane** — `session.focus`, request lanes and the push
  coalescer (src/main/server/lane.ts, focus.ts).
  [docs/agents/interactive-lane.md](docs/agents/interactive-lane.md)
- **The renderer over time** — React 19.3.1, the renderer soak and its gate
  rows, the rules that keep a push re-rendering only what it changed.
  [docs/agents/renderer-over-time.md](docs/agents/renderer-over-time.md)
- **The shape that scales** — profiling, checkpoints, the running cap (the cgroup's room) and the
  stats worker; a thread's cost: no inherited fds (`spawnLowered`), quiet watches parked (`WATCH_PARK_MS`). [docs/agents/shape-that-scales.md](docs/agents/shape-that-scales.md)
- **The iOS contract** — `bun run gen:swift` makes `ios/TempCodeContract` from zod; never edit Generated/.
  [docs/agents/ios-contract.md](docs/agents/ios-contract.md)
- **The iOS client** — ios/TempCodeClient, ios/TempCode, docs/IOS-DESIGN.md, the master's board (`MasterBoard`, `batch.board`), the look (the kit in Design/,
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
- **Native chat source research** — lessons for the phone from chat apps. [docs/agents/native-chat-source-research.md](docs/agents/native-chat-source-research.md)
- **The menu bar** — src/shared/menuTree.ts is the menu as data.
  [docs/agents/menu-bar.md](docs/agents/menu-bar.md)
- **Masters in the Mac's menu bar** — src/main/tray.ts, mastersWatch.ts. [docs/agents/menu-bar-masters.md](docs/agents/menu-bar-masters.md)
- **The fleet switches** — Pause, Resume, Stop and Archive done over a scope
  (`session.batch`, lib/threadBatch.ts). [docs/agents/fleet-switches.md](docs/agents/fleet-switches.md)
- **Plans and the auto-start** — `plan_complete` and the build it starts. The box keeps global Plans. [docs/agents/plans-auto-start.md](docs/agents/plans-auto-start.md)
- **One build per plan, the project plan** — the `project-plan` thread type
  (docs/PROJECT-PLAN.md). [docs/agents/plans-project-plan.md](docs/agents/plans-project-plan.md)
- **Prototype threads** — show looks, never land: `pin_look`, rounds, notes, Build this; a workspace's design system (shared/designSystem.ts) in
  their first message; live looks in a fenced frame (main/lookLive.ts); the Prototypes page. [docs/agents/prototype-threads.md](docs/agents/prototype-threads.md)
- **Master threads** — a master's batch, queue, cap, standing rules,
  steps (`batch_gate`, `deploy_watch` report later), board (its orders, `boardOrders.ts`; row selection), status, timeline,
  Also send to; the Masters page (shared/mastersPage.ts); orchestration retired; Master a type in a draft (chrome/DraftType.tsx),
  still the pin; a code chat pins itself at its first `app_start_thread` (`selfPin`); a master edits until
  a batch thread is live (`masterEditRefusal`); a sub-master lands only; "New master from this…" carries rules,
  steps, notes and folder (masterSuccessor.ts); the end waits for a far host out of reach. [docs/agents/master-threads.md](docs/agents/master-threads.md)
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
  `msform.make`, `.publish` and `.move` are held, answers live in memory only, Purdue's withhold.
  [docs/agents/work-msforms.md](docs/agents/work-msforms.md)
- **Speed** — the budgets (D, H, G, L, P, Work's B), `bun run perf` (scripts/perf),
  the soak's scenes, stamps, a cache's rules; the host's background work (sync hash caches, rate pushes,
  `saveIndexRefresh`, the board's answers, /ui compression) and database (pieces flushed together, agent tools'
  bounded history reads in historyReadGate.ts, remote pages without replaced pieces, the reader pool). [docs/agents/docket-perf.md](docs/agents/docket-perf.md),
  [work-perf.md](docs/agents/work-perf.md); [navigation.md](docs/agents/navigation.md)
- **work-kit** — the private package shared with LifeOS, pinned as a devDependency at
  `git+https://www.github.com/LandonDev/work-kit.git#<sha>` (bun cannot fetch a private
  `github:` spec), kept out of the app by electron-builder; scripts/workKitPin.test.ts.
  [docs/agents/work-kit.md](docs/agents/work-kit.md)
- **Work** — a job as a workspace (one per sector per host), behind one switch
  per host, on once his desktop pairs (`work.set`); code branches on the row
  (`workspaces.kind`, `sessions.scope`), never on the switch. The frame: `WORK_MODULES`, `WorkCtx`, one tool mount
  (`withWorkTools`, `app.workTools`); the composer's `@` for Work's things, a
  pillar's `mentions` within `mentionReachOf` (work-canvas.md "Mentions"); a pillar fills its own folder, edits no
  shared file and reaches the frame only through `WorkCtx`
  (`work/pillarReach.test.ts`); the screens are the rail's Work heading, Work
  Chats, the column's views (`WORK_VIEWS`), the canvas pane and Settings → Work
  ([docs/agents/work.md](docs/agents/work.md)). Scope and the fence: a Work
  thread is stamped once at create, follows its parent or starter on any host,
  is a chat, research, plan or build (`WORK_THREAD_TYPES`), and loads no MCP server but the app's own on Claude Code, Codex, Muse and Antigravity
  ([work-scope.md](docs/agents/work-scope.md)). The hold: every act that sends,
  posts, shares, books or submits is a held kind made through
  `ctx.held.create`, as is an agent's change to a file others can open
  (`office.edit`, `google.edit`), and runs only on his press (`mustBePerson`; one `decide` for many,
  Send later), a narrow grant (outbox/earned.ts) or a per-job "Approve everything automatically" (`setAuto`); a thread asks on a card (`outbox_request`); one count, `needsHim`; Away releases none; what it cannot catch (the
  shell, an unnamed control) is in the outbox's account. The
  Work service is
  [work-service.md](docs/agents/work-service.md); whole jobs proven end to end,
  and what is still unproven, are [work-proofs.md](docs/agents/work-proofs.md);
  what we ship from others, and the tools run as separate processes, is
  `THIRD-PARTY-NOTICES.md`. Each pillar's account:
  [outbox](docs/agents/work-outbox.md), [canvas](docs/agents/work-canvas.md) (the pane beside a thread), [subagent files](docs/agents/work-subagent-file.md), [lifeos](docs/agents/work-lifeos.md), [routines](docs/agents/work-routines.md), [rules](docs/agents/work-rules.md), [mail](docs/agents/work-mail.md), [messages](docs/agents/work-messages.md) (Slack, Discord, iMessage, Teams), [tasks](docs/agents/work-tasks.md), [plays](docs/agents/work-plays.md) (a job's repeated work), [agenda](docs/agents/work-agenda.md), [meet](docs/agents/work-meet.md) (polls and booking pages), [people](docs/agents/work-people.md), [docs](docs/agents/work-docs.md), [history](docs/agents/work-history.md), [formats](docs/agents/work-formats.md), [sheets](docs/agents/work-sheets.md), [office](docs/agents/work-office.md) (Office tools and renderer), [Teams files](docs/agents/work-teams-files.md) (OneDrive and SharePoint), [google](docs/agents/work-google.md), [guests](docs/agents/work-guests.md), [pdf](docs/agents/work-pdf.md), [slides](docs/agents/work-slides.md) (decks: edit and present), [media](docs/agents/work-media.md), [frameio](docs/agents/work-frameio.md), [meetings](docs/agents/work-meetings.md), [prep](docs/agents/work-prep.md) (a meeting's page), [forms](docs/agents/work-forms.md), [dashboards](docs/agents/work-dashboards.md), [browser](docs/agents/work-browser.md), [projects](docs/agents/work-projects.md), [tracker](docs/agents/work-tracker.md) (the Projects place), [Connections](docs/agents/work-connections.md) (sign-ins and helpers, per computer), [capture](docs/agents/work-capture.md) (quick add from anywhere), [files](docs/agents/work-files.md) (the Files place), [search](docs/agents/work-search.md) (one search, ⌘⇧K), [clashes](docs/agents/work-clashes.md) (events across jobs collide), [templates](docs/agents/work-templates.md), [digest](docs/agents/work-digest.md) (how Work tells him), [review](docs/agents/work-review.md) (the weekly review), [today](docs/agents/work-today.md) (one page, every job)
