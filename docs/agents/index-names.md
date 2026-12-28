# Each subject's names

What the index (CLAUDE.md) used to say under each subject, kept whole: the files, functions, flags and rules by
name. CLAUDE.md is loaded into every Claude thread's first request, so it holds one short entry a subject
(docs/agents/prompt-overhead.md, "The index"); this file is read when a task touches the subject, and costs a
thread nothing until then. Grep it for a file or a function to find the subject that owns it.

A new subject gets one short entry in CLAUDE.md, its long account in `docs/agents/<slug>.md`, and its names here.
The links are written as code so the index stays the one place that links each file.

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
- Kill your dev instance when done.
- Updater end to end: `bun run script:e2e-updater`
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
  (scripts/release-publish.sh) ships HEAD's 1.0.N to the feed, from a clean tree the app makes for the run
  (src/main/server/releaseTree.ts `ReleaseTrees`; scripts/lib/release-install.sh `install_publish_extras`,
  release-shipit.sh `installed_apps`; macPublish.ts `canSign`, `SigningWatch`); release.ts's line says what a release
  takes to reach him, quick or Publish, and the box's Update (scripts/lib/releaseReach.ts); both are
  buttons in Settings (a computer's Update…, Publish), pressed by him. A batch's release takes its gate's record and
  `out/` (scripts/lib/gateRecord.ts, `gate.ts --reuse`, `release.ts --green-from`, `code-pack.ts --from`). The build runs
  main, preload and the renderer in turn, each in a process with an 8 GB
  heap (scripts/lib/buildHeap.ts `buildHold`, `runInTurn`, from
  electron.vite.config.ts), and keeps the React
  Compiler's work on each file between builds (scripts/lib/compilerCache.ts,
  `TEMP_CODE_COMPILER_CACHE=0` for none). The app's node_modules is
  `dependencies` alone, the packages out/main and out/preload load;
  everything else is a devDependency compiled into out/
  (scripts/shippedDeps.test.ts). No AI attribution trailers in commits.
  What's New uses `release.json` or the feed. On a slow network a batch's publish sends the zip as its changed blocks
  (scripts/release-relay.ts, src/main/server/publishRelay.ts `PublishRelay`, `readRelayAsk`, `TEMP_CODE_RELAY`).
  docs/agents/releases.md (`docs/agents/releases.md`)
- **Code-only updates** — a green commit's `out/` in the owner's Mac app in minutes, no signed
  bundle: release.ts packs it after the tag and the push (scripts/code-pack.ts, the base stamp
  `out/code-base.json`), the box offers it over the peer link (server/codeOffer.ts), the Mac takes it
  from the configured host over TLS, checks and stages it under `<userData>/code/`
  (server/codeUpdates.ts) and warms its compile cache (codeWarm.ts); it runs after his Restart alone, on one trial boot.js judges,
  else the bundle's code (src/main/codeChoice.ts; boot.ts shares no module with index.ts). Paths go
  through `appRoot()`, never `app.getAppPath()` or `__dirname`, and every `app.relaunch` names its arguments
  (codePaths.test.ts). Another base needs a full release.
  docs/agents/code-only-updates.md (`docs/agents/code-only-updates.md`)
- **A new thread's access and model** — his New threads set on every start path, one rule a side:
  `newThreadPermission` (src/shared/defaults.ts), `newThreadAccess` and `withNewThreadModel`
  (lib/session.ts); the guard lib/accessGuard.test.ts. Full access allows what Away allows
  (`decideAsk`, shared/away.ts). docs/agents/new-thread-access.md (`docs/agents/new-thread-access.md`)
- **Workspace links** — `links_propose` suggests. Only he links or sets Keep threads to this job
  (`keepThreads`, fleet/keptJobs.ts; the read rule `readAnswer`, `readRefusal`, `readsNow`, work/scope.ts).
  A Work master's `linkedTask` keeps one child per operation. `linkFrom` fences it through landing.
  Mail stays held (work/links/, pillar 66).
  docs/agents/workspace-links.md (`docs/agents/workspace-links.md`)
- **Project preambles** — the house rules as markdown on the project row
  (`projects.preamble`), added to a thread's first message on every start
  path by `decidePreamble` (src/main/server/projectPreamble.ts).
  docs/agents/project-preambles.md (`docs/agents/project-preambles.md`)
- **Name and icon** — Docket everywhere, TempCode recognised
  (src/shared/appName.ts); `bun run icons`. docs/agents/name-and-icon.md (`docs/agents/name-and-icon.md`)
- **Docket's data names** — folders and databases renamed at boot, a link at each
  old name (src/main/dataMove.ts). docs/agents/docket-data-move.md (`docs/agents/docket-data-move.md`)
- **Settings** — one home per setting. `lib/settings/map.ts` names rows for search, reveal and map tests. Sync is the
  Computers place's Sync view (surfaces/computers/SyncView.tsx), not a page.
  `useSaved` gives feedback; `parts/hostRpc.ts` asks the named computer. Another computer's page and
  the VM's open in the Computers place (`inComputersPlace`, surfaces/computers/ComputerDetail.tsx).
  The two-instance proof: `bun run journeys --only J-computers`. docs/agents/settings.md (`docs/agents/settings.md`)
- **UI standard** — docs/DESIGN.md wins every conflict; Kobra on Base UI under
  src/renderer/src/components/ui, mapped in components/README.md; guards in
  src/renderer/src/lib; a time he reads is `clockTime`/`clockWords`, 12-hour from an instant (lib/clockGuard.test.ts). Typecheck, run touched tests; `ui:preview` for parts (sweep:
  `script:preview-smoke`), `script:docket-walk` for windows. No prettier on the renderer. docs/agents/ui-standard.md (`docs/agents/ui-standard.md`)
- **Appearance** — light or dark per workspace (`lib/workspaceScheme.ts`, `changeScheme`,
  `lib/placeScheme.ts`), first paint (`appearance:scheme`, windowFrame.ts, boot.js). Themes,
  models and layout sync via `remote/preferenceSync.ts`, newest per field, never waiting for the box.
  A given or managed computer follows them and writes none.
  Only his computers get layout (`shared/workspaceLayout.ts`, `oneDocket/features/layout`).
  A paired computer may read its cache for 30 days after confirmation.
  `lib/tokenContrast.test.ts` holds token pairs to the contrast contract;
  `lib/colourGuard.test.ts` refuses `dark:`, `.theme-light`, black or white
  by name, text as an opacity. **Dark is held** (`lib/darkHeld.test.ts`,
  frozen): a look light changes is a token with a value per theme
  (index.css "Held in dark"). docs/agents/appearance.md (`docs/agents/appearance.md`);
  phone: appearance-phone.md (`docs/agents/appearance-phone.md`)
  Dark held: lib/darkHeld.test.ts.
- **Loading bones** — every skeleton is Skullet's, from a sample: `Region`,
  `Loaded`, `Bones` (components/bones.tsx); `lib/bonesGuard.test.ts` fails a
  bone by hand. docs/agents/loading-bones.md (`docs/agents/loading-bones.md`)
- **Launch and bundle split** — boot.js migrates preferences before paint;
  serverMain.ts loads after it. Compile caches, `tempcode-app://`, lazy
  chunks (`defineChunk`), markdown's own chunk, a minified ASCII renderer, `bun run check:bundle`;
  launch facts (server/launchFacts.ts, written by server/saveFile.ts).
  docs/agents/launch-code-caches.md (`docs/agents/launch-code-caches.md`)
- **Launch mirror** — the rail paints from session summaries in the app
  database (src/main/server/launchMirror.ts), frame one from
  `launch-snapshot.json`. docs/agents/launch-mirror.md (`docs/agents/launch-mirror.md`)
- **Provider traffic** — every Claude and Codex child uses the loopback
  gateway (gateway.ts, gatewayCore.ts, a utility process). A sync push
  adding a profile rebuilds routing and the gateway before the reply.
  It covers routing by headroom, usage resets, threads resuming (limitResume.ts), the limits strip (limitStrip.ts), Meta keys, failure kinds (failureKind.ts),
  compaction (compaction.ts), wait words, warm harnesses, agent apps' versions, updates,
  own updaters off (src/shared/agentApps.ts, `updatePlan`), launches held during an install
  (installGate.ts), afar (heldUpdate.ts), each thread's starting version (`sessions.app_version`), GPT-6.3 Astra,
  persistent mode, 6.2 (defaults unchanged), the request trace, codex's
  metadata wait, a server's refused sign-in (refusedSignIns.ts `takeRefused`, `countRefusals`, `signInRefused`, `signInTaken`,
  setting `threads.refusedSignIns`). docs/agents/provider-traffic.md (`docs/agents/provider-traffic.md`)
- **The app bridge** — scripts/app-mcp-bridge.mjs, the app tools of Codex, Muse and Antigravity, served in
  process over loopback HTTP (appMcpHttp.ts, `httpRefusal`; the child is Codex's and Muse's fallback,
  `TEMP_CODE_APP_TOOLS_STDIO=1`) with `ask_user_question` (`TEMP_CODE_ASK`); every `app.*` call carries the thread's own `appToken`, checked by
  `bridgeCallRefusal` (apptools.ts); undeclared arguments refused.
  On an Antigravity thread a long call answers before agy's limit and its outcome reports (callHold.ts: `callHoldMs`,
  `heldBridge`, `lateToolAnswer`; scripts/agy-live/slow-call.mjs).
  docs/agents/app-bridge.md (`docs/agents/app-bridge.md`)
- **Pages** — `html_render` and `html_preview` take `parts`, `html` or `path` (`pageSource`,
  src/main/server/htmlRender.ts); `page_guide` (`app.pageGuide`). The kit is src/shared/pageKit/: `schema.ts`
  (`readParts`, `PartError`, `PAGE_FORMAT`, `KIT`), `render.ts` (`renderParts`, `renderKitDocument`,
  `KIT_PAGE_POLICY`), `kit.css.ts` (`k-` classes), `inline.ts`, `chart.ts`, `guide.ts` (`PARTS_GUIDE`,
  `FREE_PAGE_GUIDE`), `base.css.ts` (the `tc-house` layer, `data-kit="off"`), `lint.ts` (`LINT_SCRIPT`,
  `pageFindings`), `cost.ts` (`fieldReport`, `calls.jsonl`), `runtime.ts` (`KIT_SCRIPT`, `KIT_SCRIPT_HASH`: sort,
  filter, tabs, the compare line, `tc/copy`, `tc/open-picture`, read by `readHtmlRenderCopyRequest` and
  `readHtmlRenderPictureRequest`, answered in HtmlRenderFrame.tsx). Tokens: `htmlRenderTheme`,
  `HTML_RENDER_COLUMN_WIDTH` 768. A fenced thread's file and pictures: `pagePathReach`, `fencedPageReach`.
  Proofs: scripts/lib/pageShots.ts, scripts/page-shots.ts, scripts/page-cost.ts.
  docs/agents/pages.md (`docs/agents/pages.md`)
- **Prompt overhead** — what a fresh thread's first request carries, measured
  per model by `bun run script:measure-first-request`; prompt byte budgets
  (src/shared/promptBudget.ts) and the thrash guard (`context_thrash`).
  docs/agents/prompt-overhead.md (`docs/agents/prompt-overhead.md`)
  Measured by `script:measure-real-first-request`; budgets in src/shared/promptBudget.ts.
- **Muse Code** — provider `muse`, one `muse serve` per thread over the Muse
  Session Protocol (src/main/server/drivers/muse.ts), config dirs per account
  and skills scope. docs/agents/muse-code.md (`docs/agents/muse-code.md`)
- **Antigravity** — provider `antigravity`: Google's own `agy acp` per thread over ACP; agy holds the
  Google token, which Docket never reads, syncs or logs. Hidden until `agy` is installed and signed in on
  the host (`antigravityOffered`, src/shared/antigravity.ts; `offeredProviders`); aliax-core's `antigravity`
  rows hold no secret (`NoSecretError`). The driver (drivers/antigravity.ts, harness/antigravityEngine.ts) skips
  the gateway; fixtures per agy version, played by harness/antigravityFakeAcp.mjs. Sign-in is agy's own
  `--login` (server/antigravitySignIn.ts). A thread holds its Google account; failover (`limits.agySwitch`)
  never moves a pin (`chooseAccount`). Work threads run fenced (antigravityWork.ts). Its checklist counts as
  `update_plan` (`planItems`); a host line is a steer (`whisper`); a background command holds `watching`.
  agy's `invoke_subagent` and `ask_question` are refused (`agyHooksJson`): it asks through the bridge's
  `ask_user_question`; subagent frames add no rows (`isSubagentCall`); a mid-stream 400 goes on in a fresh
  session (`AGY_FRESH_SESSION`); answers cut at 40 KB (`capToolResult`).
  docs/agents/antigravity.md (`docs/agents/antigravity.md`)
- **Linux workers** — `isWorker`, `isHomeBox`, `readWorker` (src/main/worker.ts), `TEMP_CODE_WORKER`, the marker
  `<dataDir>/worker`, `build.worker`; `WORKER_JOIN` and `WORKER_READS` (localCaller.ts), `WORKER_JOB_READS` (work/links/reach.ts), `workerBridge`
  (remote/linkDefaults.ts), `ownCaller` (devices/hostRules.ts; `hisOwn` in server/index.ts); the kit `scripts/worker/` (`apply.sh`,
  `setup.sh`, `hardware-check.sh`, `docket-join.mjs`, `worker-clean.py`) on `scripts/box/lib.sh`; proofs
  `scripts/e2e-workers.ts`, `scripts/e2e-worker-moves.ts`, `scripts/lib/workerRig.ts`. Moves: `loadFolder`,
  `askedFolder` (src/main/server/moveFolder.ts), `moveForLoad`, `byTool: 'load'`; held back: `hosts.held`,
  `HoldRows.tsx`, `lib/holdBack.ts`, `lib/moveOff.ts`; why it is there: `placedNotice`. docs/agents/linux-workers.md (`docs/agents/linux-workers.md`)
- **The giver** — `give`, `device` (devices/), setup's checklist (shared/setupRun.ts); from nothing: `scripts/install/`,
  `--setup-link`, `docket://setup` (setup/launchLink.ts), over SSH (setup/overSsh.ts); tools,
  gh sign-in (server/hostTools.ts). docs/agents/pc-setup.md (`docs/agents/pc-setup.md`)
- **Several computers** — the window reaches Macs and PCs through the box
  (`lib/farHosts.ts`, `mayOpenLane`). Code copies share `linkId`. Jobs share a sector.
  The box syncs `workspaceLayout` with the giver and verified own computers.
  `peer.register` reports the hardware stamp (`src/main/hardwareId.ts`,
  `peers.hardware.<envId>`). Only `peers.identity.enforce` (off) checks
  `BOUND_PEER_METHODS` against the link (`remote/peerBound.ts`, `tc-local identity.*`).
  On a copied Mac run `scripts/mac/start-fresh.sh` before launch. Keep the copy aside
  or quit (`freshMove.ts`). Replacement needs Allow (`copyChoice.ts`).
  `pickHost` in `server/placement.ts` ranks his computers by `needs`, order and free slots.
  `mac` prefers the attached Mac. `any` includes this host. `work` needs Work and LifeOS.
  See `placed`, `list_hosts` and `computer/chooseMac.ts`.
  The box relays starts (`thread.forward`, `remote/threadForward.ts`, `shared/forwarding.ts`),
  commands under the target’s policy (`bridge.forward`, `remote/bridgeForward.ts`)
  and moves (`session.move`, `move_thread`, `shared/moving.ts`). Both ends check `mayAct`.
  The box keeps `hosts.order` and `hosts.releaseMac` (rulesSync kind `hosts`,
  `remote/hostComputers.ts`). `host.name.set` sets `host.name`, else use the computer name
  or hostname (`src/main/hostLabel.ts`). Fold by stamp (`pastIdentities`).
  Macs share preambles (except managed), memory nudges, harness config
  (`harnessSync.ts`, newest file wins, giver’s Take, `peerHomes.ts`) and `release.announce`.
  Backups use `mac-<short id>` (`shortEnvId`).
  `devices.kind` sets giver, own, given or managed on the box. See `ownComputer` in
  `src/shared/hostOrderRules.ts` and `mayAct` in `src/shared/computerKind.ts`.
  The binding grants `own` while it holds,
  subject to `src/shared/ownCaps.ts` and `ownFenceRefusal` (pc-setup.md). Never store `own` on a key row.
  `devices/managedFence.ts` restricts both ends. No far starts, accounts or copies.
  Work grants use sectors. `devices/rekey.ts` needs his press. Macs and PCs cap threads
  per caller. `keeper.set` covers login and crashes (`src/main/keeper.ts`, use a test label).
  Use `hostState` and `hostWords` (`src/shared/hostState.ts`, `useHostState`, phone `HostState`,
  `lib/hostWordsGuard.test.ts`). Host facts carry `SyncStatus`. The box answers `sync.status`
  and `sync.now` nudges the keepers (`src/shared/syncStatus.ts`, `remote/syncBook.ts`).
  See `host.readiness`, `src/shared/readiness.ts` and `scripts/mac/first-setup.sh`.
  Screens uses `lib/screenMachines.ts`. Threads see allowed hosts and branch claims (`fleet/`).
  See `shared/manage.ts`, Open on, Copy to (`copyThere.ts`), Remove (`farewell.ts`)
  and `revokeWithMade`. Several computers (`docs/agents/several-computers.md`)
- **Remote access** — the listener behind the tunnel, keys, capabilities,
  pairing, `/ui`; the path fence (`fenceCaller`), never on his desktop's
  Work verbs. docs/agents/remote-access.md (`docs/agents/remote-access.md`)
- **The Linux agent host (the box)** — headless mode, `box-update`, deploy
  drift, harness and memory sync, his own MCP servers started per workspace (userServers.ts), the Mac bridge, dev servers, process guard,
  threads across hosts, the relay, devices, restart resume, backups, a batch thread's work in progress as `refs/docket/wip/<thread>` (remote/wipRefs.ts); children
  start below the server through `spawnLowered` (childPriority.ts) and, in a delegated unit, in the `jobs` cgroup beside the host's `server` (`setupCgroupSplit`, `JOIN_JOBS`, `jobsMemory`, `placeLowered`, `cleanCommand`, `spawnClean`, `jobsCommand`; each exec broker call placed by brokerPlace.ts `placedCall` (`SERVER_READS`: ps, ss, lsof; every git in jobs); the limit the page shows: `jobsOf` in load/look.ts; scripts/box/40-fences.sh, 85-temp-code.sh, prove-host-share.ts); what a
  window asks on connect and focus waits on no child or queue (heldAnswer.ts); file trees cost a watch per folder, under a
  ceiling (treewatch.ts, `watches` in doctor.get); a loop stopped 5 s gets its stack in stalls.log, 120 s a
  restart (loopWatch.ts `watchdogFor`), its other threads by name (threadName.ts `nameThread`); a by-name `find` over the disk answers from a plocate index (findIndex.ts `findPrelude`,
  `findEnv`, scripts/find-index.sh, scripts/find-index.mjs, scripts/box/86-file-index.sh, `DOCKET_FILE_INDEX`).
  docs/agents/linux-agent-host.md (`docs/agents/linux-agent-host.md`) Box proof (`scripts/one-docket-proof/README.md`)
- **The Windows build** — an NSIS installer and a zip for x64, unsigned, per user with no admin
  (`%LOCALAPPDATA%\Programs\Docket`, an old install `TempCode`; data in `%LOCALAPPDATA%\Docket`); the app is one `app.asar`,
  what the OS starts beside it (`asarUnpack`, `unpacked()` in server/appRoot.ts); every Windows build passes `--config build/electron-builder.win.yml` and stages the win32 Claude CLI first
  (scripts/win-stage.ts); the box builds them beside a batch's publish (`WindowsHalf.ahead`, `leaveWindows`), a publish on the Mac itself beside its own app (`windows_begin`, `TEMP_CODE_WIN_BESIDE`), added once its release is live, never failing it (scripts/release-publish-win.sh `--ahead`, `--no-win`), one pass alone by `windows-claim.json` on the release
  (scripts/lib/releaseClaim.ts, `release-upload.ts take|hold|put|drop`); the frame (src/main/windowFrame.ts), the
  updater's Windows path (no install on quit; an unpressed one silent), one key map (`modKey`,
  `keyHint` in src/renderer/src/lib/keys.ts), the skills links as junctions on win32
  (src/main/server/skills/links.ts); `bun scripts/e2e-updater.ts --win` proves it in the rig.
  docs/agents/windows-build.md (`docs/agents/windows-build.md`)
- **The Windows host core** — command strings in Git Bash (else cmd.exe) through one `ShellSpec`
  (loginShell.ts), PATH and PATHEXT, a Job Object per harness and job through a csc-compiled helper
  (`adoptTree`, `killTree` in src/main/server/procTree.ts), junctions and copies kept in step for
  the config dirs (skills/links.ts `syncCopy`), the fence's Windows rules, ConPTY terminals; a
  Windows PC as a Mac-bridge host of the box (`hostPath`, `WINDOWS_ALWAYS_ASK`, `shellCall`).
  docs/agents/windows-host.md (`docs/agents/windows-host.md`)
- **The Windows rig** — one Windows 11 evaluation image on the box for the
  Windows port, run by `agents` under QEMU/KVM, files under /srv/agents/win-vm;
  `up.sh`, `ssh.sh`, `scp.sh`, `run-in-session.sh` (a program on the logged-on
  desktop), `shot.sh`, `down.sh` in scripts/win-vm/. Two machines on it: the rig
  (proofs) and `--instance standing` (Work's, a lasting disk, SSH 22230); their
  code is src/main/server/work/winvm/machine/.
  docs/agents/windows-vm.md (`docs/agents/windows-vm.md`)
- **The Windows VM's keeper** — the `standing` rig instance as Work threads' computer: the `winvm`
  pillar's states, `work.winvm.*`, setup, wake, hibernate when idle and at a stop of the box's service,
  restore points taken asleep; live resize on his press (`display.set`, §29.9); the `windows_*` tools on a
  third `ComputerService` via the guest's door (work/winvm/vm.ts), one thread at a time; the Office helper's
  door (winvm/helperDoor.ts); QEMU's window (winvm/window.ts) and `vm:windows` video (winvm/picture.ts);
  `windows_put`/`windows_get` (files.ts), clipboard (clipboard.ts), Take over (drive.ts), `e2e-winvm-work.ts`.
  docs/agents/work-winvm.md (`docs/agents/work-winvm.md`)
- **Live Office in a Files tab** — a shared .docx/.xlsx/.pptx opens in TempCode's editor or live in Office for
  the web, per file (`work_office_live`), in a fenced `<webview>` (src/main/officeLive.ts: tickets, a session per
  tenant, no loopback; the server's `originAllowed`); guests in one layer (work/office/live/layer.ts); the address
  by `liveAddress`/`cloudKey` (office/live/); `work.office.live.*`; `MenuState.live`.
  docs/agents/work-office-live.md (`docs/agents/work-office-live.md`)
- **Work return** — a Work workspace reopens on its view, thread and places: one record per window
  (lib/workReturn.ts reads, work/shell/returnRecord.ts writes, ReturnHost.tsx moves). docs/agents/work-return.md (`docs/agents/work-return.md`)
- **Search across hosts** — lib/crossHostSearch.ts, FTS5 per host (turnIndex.ts).
  lib/search/ holds shared search helpers. Work keeps its own picker.
  docs/agents/search-across-hosts.md (`docs/agents/search-across-hosts.md`)
- **One project across hosts** — linked projects by `linkId`, settings homed on
  the box, one rail, host glyphs, no manual import (remote/projectLinks.ts, lib/linkedRail.ts); a far start with no checkout
  clones the repo first, `project.cloneAll` for Clone all (server/projectLinks.ts); checkouts, his pick (checkouts.ts).
  docs/agents/one-project-across-hosts.md (`docs/agents/one-project-across-hosts.md`)
- **Chats outside every workspace** — a thread with no project or workspace is
  the home's, whatever its cwd. docs/agents/chats-outside-workspaces.md (`docs/agents/chats-outside-workspaces.md`)
- **Resources** — what was made on purpose for him: `resources.made.list`
  (src/shared/contract-resources-made.ts, host feature `resources.made`) lists the rows `madeFor` counts (store.ts:
  filed by a thread or the sister, a real file, or kept with Keep; host.ts `carryKept`), the scope's threads from
  src/main/server/resources/today.ts (`scopeThreads`; a page's title from its `html_render` result, pageTitles.ts); One Docket's list by day or as previews (oneDocket/features/resources/: `useMade`, `merge`,
  `houseKey`, `bodyOf`, `openMade`), the tab's page from Pages (the frame's `resources` slot, place.ts), a
  master page face (ResourcesFace.tsx, `bindSideFace`); there the thread menu's clean-up row is "Clean up…"
  (`nameCleanUp`, lib/threadMenu.ts). `docs/agents/resources.md`
- **Finding resources** — `resource_words` (store.ts `put`, `find`), server/work/resources/words.ts (`termsOf`, `ftsQuery`), the `resources.made` search source (server/work/resources/search.ts `resourceSearch`, kind `made`), the tab's find (host.ts `inside`, store.ts `find`). `docs/agents/resources.md` "Find"
- **Picture sets** — `.tcpics` (src/shared/contract-resources-pictures.ts, server/work/resources/pictures.ts: `changeSet`, `addLooks`, `pictureReader`), `resources.pictures.get/edit/new`, the `resources-pictures` push, `bytesUrl`/`serveFileAsset` (server/media.ts), the `pictures_edit` tool, the viewer (oneDocket/features/resources/pictures/: `PictureSet`, `NewPictureSet`). `docs/agents/resources.md` "Picture sets"
- **Thread notes** — `notes.md` per thread, `update_notes`, `post_status` (a status
  posted in plain words as a thing happens), the reminders, host
  lines that never start a turn (src/main/server/threadNotes.ts,
  notesPrompts.ts). docs/agents/thread-notes.md (`docs/agents/thread-notes.md`)
- ETAs (`docs/agents/etas.md`), jobs (`docs/agents/etas-jobs.md`), briefs (`docs/agents/etas-briefs.md`), forecast (`docs/agents/etas-forecast.md`) — src/main/server/eta/; between.ts decides which builds still await review. observations.ts keeps the samples and stamps a long run's end in steps (`eta_ends`, `owed`). See scripts/eta-report.ts.
- Away (`docs/agents/away-from-computer.md`) by host and workspace. The desktop shows
  decisions inline. A provider without `note_decision` keeps its report.
- **Add-ons** — MCP servers every harness reaches through `app`, one copy
  on the box, grants in aliax-core; any thread sets one up (src/main/server/addons/).
  docs/agents/add-ons.md (`docs/agents/add-ons.md`)
- **Skills** — one store, materialized per host and provider
  (src/main/server/skills/), shared by a job and its repos as their memory is (src/main/server/work/shelf.ts); Codex and Muse get a pointer to a skill named in a
  message, never its body (slash.ts). docs/agents/skills.md (`docs/agents/skills.md`)
- **Computer use** — the `tc-computer` Swift service (on Windows the Rust `tc-computer.exe`: UI Automation, posted messages and SendInput, PrintWindow capture; native/tc-computer-win, §29; the rig proofs `e2e-computer-win.ts` and `TC_WIN_RIG=1` winRig.hold.test.ts), the `computer_*` tools,
  confirmations, the session tier and the Mac bridge gate (src/main/server/computer/,
  docs/computer-protocol.md §17.8, §18; bridge timing, held calls and proof wrapper ordering);
  the journal of each call's steps and pictures (computer/history.ts, §17.9, kept 90 days) behind the
  right panel's Computer section. Work holds edits in desktop Office and on listed
  co-authoring hosts (`coauthorRead`, src/shared/computer/outward.ts), with a fresh
  browser read and no grant. A slow app is asked once more with a longer wait (`slowAt`, `axTimeoutMs`), and a lost
  element, window or name is found again (§31). No browser page is refused (§25.12). Capture (`docs/agents/capture.md`): src/main/aim (`AimEngine`, `AimSession`, `DraftStore`, `AimPanel`, `KeyHold`), src/shared/aim.ts (`markOf`, `neverCaptured`, `factsFile`), `proposeTargets`, the sheet's page oneDocket/features/capture (`aim.html`), `expandAppshots`; the engine §32.
  A one-time code is his on a card, a box thread's on the Mac, never in a record (`code: true`, §17.6); `wait`
  takes `until` (§7.1); under `brief` a step that cannot work in the background takes the front for a moment
  (frontFall.ts, §26.17). The screen proofs run at night under Away, never in a publish (release-gate.md);
  the chore bench is `script:e2e-computer-chores` (§21.8). docs/agents/computer-use.md (`docs/agents/computer-use.md`)
- **Servers** — his external machines over SSH and SFTP, not Computers. The contract (src/shared/contract-servers.ts
  `ServersRequestSchemas`, `SERVERS_ANSWERS`, `SERVERS_CAPS`, `SERVERS_HIS_PRESS`, `SERVERS_SECRET_METHODS`,
  `SERVERS_NOT_CARRIED`, `SERVERS_FAR`); src/shared/servers/: rules.ts (`judge`, `accessOf`, `needsHisPress`,
  `setupRefusal`, `afterMove`), wire.ts (`encodeFrame`, `newOutput`, `PieceReader`, `SERVER_STREAM_PATH`), service.ts
  (`SERVICE_PROTOCOL`, `agree`, `ServersService`), words.ts (`ServersError`, `serversErrorOf`), state.ts
  (`applyServers`), fake.ts (`FakeServers`, `sampleServers`). The service: src/main/serversServiceProcess.ts (scripts/lib/serversServiceBuild.ts `bundleServersService`),
  src/main/servers/engine/ (`ServersEngine`, `Connections`, `Runs`, `Store`, `runService`), tests over `engineRig`
  (scripts/lib/serversEngineRig.ts), the doctor's line `serversDoctor`, the box's stage scripts/box/86-docket-servers.sh and
  `docket-servers-update`; src/main/servers/ (door.ts `openDoor`,
  parts.ts `PARTS`, `ServiceCtx`, `ServerConnection`; keys/: `openSecretStore`, `boxProtection`,
  `safeStorageProtection`, `loginSteps`, `trySignIn`, `addKey`, `dropKey`, `swap`, `inTurn`; pairs/: `lendTo`, `LentAgent`, `Links`, `Straight`). The host: src/main/server/servers/ (host.ts `ServersHost`, `handleServers`,
  link.ts `ServiceLink`, launch.ts `serviceRuntime`, place.ts `servicePlace`, join.ts `whereOf`, `agentView`, asks.ts `outcomeLine`, files.ts
  `pipeFile`, threads.ts `serversBarred`, `judgeFile`; servers/peer.ts `FarArgsSchema`, `peer.servers`, `servers.far`; src/main/serversBoot.ts),
  (client.ts `connectService`, streams.ts `ServerStreams`, tools.ts `followServerTools`, `serversCameTo`, `callServerTool`, toolShapes.ts `SERVER_TOOL_NAMES`, `SERVERS_GUIDE`, toolCalls.ts `ServerToolCalls`; the bridge's `TEMP_CODE_SERVERS`; scripts/servers-agents/).
  Files: src/main/servers/files/ (`Far`, `Sftp`, `Listings`, `Queue`, `Copy`, `ServerSide`, `ComputerSide`, `HostAsks`, `guard`, `readTar`, `writeTar`, `Pace`, `widen`), src/main/server/servers/folders.ts, pipes.ts, `partOf`, `FileAskSchema`, src/shared/servers/text.ts (`textOf`, `bytesOf`), scripts/measure-servers-files.ts.
  OpenSSH: src/main/servers/openssh/ (`opensshSignIn`, `muxClient`, `eachClient`, `askpass`, `keySocket`, `OpensshNeeds`, `sshHome`, `namedHome`, `lentSocket`, `madeHome`, `DOCKET_SSH_HOME`, `DOCKET_SK_DUMMY`), `servers.signIn.answer`, `SignInCard.tsx`, scripts/e2e-servers-openssh.ts; import: sshConfig.ts `readSshConfig`, importing.ts `importHosts`.
  Terminals: src/main/servers/terminals/ (`Terminals`, `KeptScreen`, `pack`, `Cut`, `Viewer`), src/main/server/servers/streams.ts (`ServerStreams`,
  `joinStreams`), src/shared/servers/turns.ts (`Turns`, `OutputLine`), src/renderer/src/lib/serverStream.ts (`TerminalStream`), serverTerminals.ts,
  surfaces/servers/ServerTerminal.tsx (`ServerTerminal`, `TerminalVerb`), serverXterm.ts, cursorBlink.ts (`blinkByTimer`), surfaces/FindField.tsx; `bun scripts/e2e-servers-terminal.ts`. The straight way: `homeDown`, `isAt`, `Peers.onLinkGone`.
  Speed: scripts/e2e-servers-speed.ts, scripts/servers-speed/side.ts, scripts/perf/servers.ts (`SERVERS_BUDGETS`, `judge`); `tripShown`, `askAtOnce`, `JOIN_MS`.
  Beside a thread: src/shared/servers/used.ts (`useOf`, `usedAfter`, `SessionMeta.servers`, `session.server`), src/renderer/src/lib/ (threadServers.ts `SERVER_DRAG`, serverBeside.ts `openServerNamed`,
  serverNames.ts, serverSteps.ts `serverStep`, serverStepAt.ts, serverRuns.ts `RunReader`, `onlyForward`), surfaces/servers/ (`ThreadSeat`, `ServerBody`, `ServerTools`, `RunsConsole`, `quoteOf`), surfaces/ServerLinks.tsx, serverLinksChunk.ts; `bun scripts/e2e-servers-threads.ts`.
  Web apps: src/shared/servers/web.ts (`webSite`, `webAddress`, `webOpened`, `knownPort`), src/main/servers/web/ (`Webs`, `readPorts`, `probe`, `duplexOver`), src/main/server/servers/web.ts (`WebDoors`),
  browser/session.ts `siteRefusal`, lookLive.ts `lookWebAt`, `ForwardedPort.web`, surfaces/servers/webs.ts (`openWeb`, `useWebOpen`), scripts/lib/webAppRig.ts (`startWebApp`); `bun scripts/e2e-servers-web.ts`.
  Screens: lib/servers.ts (`servers`, `useServers`, `homeOf`), lib/serversPort.ts (`serversPort`), lib/serverWindows.ts, shell.ts `openServers`;
  src/renderer/src/surfaces/servers/ (`ServersPlace`, tabs.ts `page`, layout.ts, rows.ts, entries.ts `readEntries`, adding.ts, menus.ts, Seat.tsx, parts.ts `SERVERS_PARTS` `isBuilt`, canvas.ts, canvas kind `terminal`). Tests:
  scripts/lib/testSshd.ts (`startTestSshd`, `delayProxy`), agentTap.ts (`agentTap`); ssh2's native parts stay off by package.json `trustedDependencies`.
  (`docs/agents/servers.md`)
- **Live video** — the computer an agent drives as H.264 video on screen-relay's NSL1 wire
  (src/shared/video/nsl1.ts): `video.open`, `.close`, `.paste`, `.copy`, `.size` (shared/video/guestSize.ts), a ticket per stream, the
  `/video/<stream>` socket and `VideoRelay` (src/main/server/video/), who may watch (`mayWatch`, then the watch rule by kind,
  shared/video/watchRule.ts, asked by every source and again on the watched machine; an `own` window sees the giver only once he
  turns it on there, `devices.setWatch`, judged on a giver with `watch.own`), the sign there with Stop (`video.watchers`,
  chrome/WatchedLine.tsx, the menu bar); the
  box's browser headed on a private display at 2560×1600, scale 2, under our own window manager, one `relay-engine` per
  viewer (src/main/server/browser/box/); the Mac's windows from tc-computer (`capture.video.*`
  on descriptor 3: Capture/VideoCapture.swift, ComputerService/Video.swift, the flow in
  ComputerServiceKit/FlowControl.swift); a PC's from tc-computer.exe on a named pipe: Windows.Graphics.Capture and
  Media Foundation's H.264 encoder, native/tc-computer-win/src/video, §30); a Mac's or PC's whole screen, `screen:<envId>`, watched or
  driven (screenVideo.ts, screenWheel.ts, lib/screens.ts; the phone's, Face ID first); the desktop's worker viewer
  (lib/video), Screens, a list beside one stage, only it streaming (ComputersView.tsx, computers/ScreenList.tsx); the phone's viewer (ios/TempCodeClient Video/, `LivePicture`). docs/agents/live-video.md (`docs/agents/live-video.md`)
- **Load** — each computer's CPU and memory, Docket's part: `load.get`, server/load/, drawn by surfaces/computers/; who holds the process slots, in the log: `slotWatch`, `slotHolders` (load/slots.ts); host facts (`apps`: versions) sent when moved, `hosts.facts`, `hosts` push (shared/hostFacts.ts, server/hostFacts.ts, remote/hostsTable.ts). docs/agents/host-load.md (`docs/agents/host-load.md`) Tight by one table: `PRESSURE`, `pressureOf`, `hasRoom`, the `pressure` facts part (shared/hostPressure.ts); placement by load: `placeBatchStart` (apptools.ts), `placeBalanced` (crossHostAgents.ts), `defaultOrder`, `hosts.balance`, `TEMP_CODE_TEST_PRESSURE_FILE`; the mover: `LoadMover`, `movesFor` (loadMover.ts), `Batches.moveForLoad`, `balanceEligible`, `markMovable`. Which has the most room: `fullness` (hostPressure.ts), `roomiest`, `weightOf`, `openNow` (shared/hostRoom.ts); his own starts: `leastFull` (lib/startBalance.ts); held back: `hosts.held`.
- **What is running** — `running.get` (shared/running.ts, `RunningReport`), the book (server/running/: `groupsOf` in things.ts, `thingsOf` and `RunningBook` in book.ts, `linuxMarks` and `TEMP_CODE_OWNER` in marks.ts; the user's services: `serviceReader`, `stopService`, `managerEnv` in services.ts), the words (shared/runningWords.ts `detailWords`, `endedWords`), the scrub (shared/commandScrub.ts `shownCommand`), why it ended (shared/endWords.ts `endReason`), the proof (scripts/running-proof.ts). docs/agents/what-is-running.md (`docs/agents/what-is-running.md`)
- **Keep awake** — the Mac's display held awake while threads work (server/keepAwake.ts); a passwordless screen saver is not a lock (shared/screenState.ts). docs/box.md (`docs/box.md`) "Keep awake"
- **Background work and watching** — what a thread runs, in one line
  (`busyWith`, runWords.ts); a steer backgrounds the command
  (steerMove.ts); a foreground wait ends when its background task does
  (waitEnd.ts `readWait`, `endsWait`, `WaitEnds`; `DriverHandle.endWait`, `endedWaitResult`, `taskTail`); his Stop with a steer waiting answers it once, a press is
  one press, `/compact` queues as the command (the composer's Compact / Queue compact / Compact queued, first in the queue,
  run at the turn's end, a watch's too), ⌥⏎ compacts then sends
  (stopSteer.ts; box.md "Stop with a steer waiting"); a long foreground `sleep` is refused (drivers/longSleep.ts `longSleepHook`);
  work holds an idle harness (`holdsHarness`, claude.ts `liveWork`, `workUnder`, `WORK_HOLD_MS`).
  docs/agents/background-work-and-watching.md (`docs/agents/background-work-and-watching.md`)
- **Review before merge** — `merge_branch`: review, then typecheck and the repo's `guards` in the app's checkout of the commit (`treeAt`), steer, `cancel`, a ref-bound fast-forward; a line per repo (`lineOf`), a landing's place kept over a restart. A conflict at the call (`conflictsNow`, `tryRebase`); a landing in line frees its call (`inLine`); waiting landings share one check (`landStack`, `GateQueue.take`, `Rider`, `STACK_MAX`); the expected times count a stack as one check (eta/host.ts `gateAheadMs`) and learn no land phase from a call that let go (track.ts `Run.letGo`). The box keeps global Reviews. docs/agents/review-before-merge.md (`docs/agents/review-before-merge.md`)
- **Reviews: his kinds** — src/shared/reviewBook.ts (`ReviewBook`, `SEED_BOOK`, `recipeFor`, `forEngine`, `bookProblem`), src/main/server/reviews/recipes.ts (`recipePressRefusal`, `staleRefusal`, `bookForEngine`), `reviewRecipes.get`/`.set`, rulesSync's `recipes` kind, `MasterRules.ownReviewOf`, `reviews.skip`, surfaces/settings/reviews/ (`ReviewKinds`, `RecipeDialog`). docs/agents/reviews.md (`docs/agents/reviews.md`)
- **Model tests** — blind runs of his tasks by several models (src/main/server/modelTests/, contract-modelTests.ts, `tests.*`). An attempt is a thread marked in `trial_sessions` (`isTrial`, `startWith({ trial })`): a thread like any he starts by default, and fenced only when its test has "Fence attempts" on (`TestTask.fenced`, `isFenced`, `attemptFenced`, `fenceProblem`, `FENCE_PROVIDERS`). A fenced one is walled twice in bubblewrap (wall.ts `trialLaunch`, `trialShellPrefix`, `checkWall`, `storeRecordOf`, `storeRefusal`, `bindsTooMuch`; `findBwrap`, `wallRefusal`) and fenced in the app's tools (fence.ts `trialEnv`, `TRIAL_BRIDGE_METHODS`). Placement is place.ts `placeAttempt`; another computer runs one through `thread.trial` (`Runner.guestStart`, `guestGet`, `TrialArgsSchema`); `makeScratch`, `sealForCapture`, `didOf`, `Runner`, `nextMove`, the scheduler's `trialHold`, `sealLetters`. docs/agents/model-tests.md (`docs/agents/model-tests.md`) What an attempt made: made.ts (`keepMade`, `recoverMade`, `bringHome`, `MADE_CAPS`), drawn.ts (`drawPage`, `MADE_POLICY`, `scrubCode`), `tests.judge.file`, `setDraftKeeper`; Page.tsx, Files.tsx, Large.tsx in oneDocket/features/modelTests.
- **Reviews read from what is recorded** — server/reviews/fromRounds.ts (`counted`, `seatsOf`, `fromRounds`), list.ts (`joinRounds`, `viewOf`, `reviewView`, `watchReviews`), `reviews.view` (shared/contract-reviewView.ts, feature `reviews.view`), every sentence in shared/reviewWords.ts (`reviewLine`, `reviewStands`, `seatUnder`, `seatSpoken`, `roundKind`); One Docket through lib/threads/reviewPort.ts (`useLiveReview`, `useHasReview`), oneDocket/features/reviews/ (store.ts `keptReviews`, ReviewSection.tsx), the panel's `review` section. docs/agents/reviews.md (`docs/agents/reviews.md`)
- **The Reviews page and reviews over time** — `reviews.history` (server/reviews/history.ts `reviewHistory`, shared/contract-reviewHistory.ts, feature `reviews.history`); the sums in shared/reviewHistory.ts (`atCap`, `splitReviews`, `scoreTrail`, `periodSums`, `byKind`, `byReviewer`, `byBuilder`, `roundsWords`); the forecast's kept rounds (server/reviews/toRounds.ts `recordKept`, eta/rounds.ts `kept`, `closeKept`, `review_id`, `engineReviewing`); oneDocket/features/reviews/ (ReviewsPage.tsx, ReviewsView.tsx, OverTime.tsx, workspaceReviews.ts `keptRows`, door.ts), Pages' `reviews` row. docs/agents/reviews.md (`docs/agents/reviews.md`)
- **The desktop transcript** — a viewport window (AgentTranscript.tsx), a
  master's report fold, streaming reveal, worker markdown and file links, remote
  tail cache (`tailCache.ts`), a far jump's window (`openWindow`, LaterPager).
  docs/agents/desktop-transcript.md (`docs/agents/desktop-transcript.md`)
- **A file link's press** — lib/links/ (`findLinked`, `lookedWords`, `carryFile`, `carryFolder`, `openLinked`, `revealLinked`, `lookAtFolder`), `parseLinkHref` (lib/paths.ts), shared/linkOpens.ts (`OPENS`, `wayOf`, `systemOpens`, `folderOpens`, `computerSlug`, `FOLDER_MOST`), src/main/linkCopies.ts, server/fsCarry.ts (`fs.readPart`, `fs.tree`), chrome/FolderLook.tsx. docs/agents/several-computers.md (`docs/agents/several-computers.md`)
- **Send to thread** — a message into another thread; Report to Docket.
  docs/agents/send-to-thread.md (`docs/agents/send-to-thread.md`)
- **The interactive lane** — `session.focus`, request lanes and the push
  coalescer (src/main/server/lane.ts, focus.ts).
  docs/agents/interactive-lane.md (`docs/agents/interactive-lane.md`)
- **The renderer over time** — React 19.3.1, the renderer soak and its gate
  rows, the rules that keep a push re-rendering only what it changed. A window that stops answering:
  src/main/windowWatch.ts (`WindowPulse`, `SelfReload`), src/main/windowRescue.ts (`reloadWindow`, `watchWindow`,
  `noteOwnerQuit`, `onWindowLeaving`), src/shared/windowWatch.ts (`PAGE_PROBE`), stalls.ts `recordWindowLine`,
  `keepComposerDraft`, `TEMP_CODE_RESCUE_ANSWER`.
  docs/agents/renderer-over-time.md (`docs/agents/renderer-over-time.md`)
- **The shape that scales** — profiling, checkpoints, the running cap (the cgroup's room), the
  stats worker; a thread's cost: no inherited fds (`spawnLowered`), quiet watches parked (`WATCH_PARK_MS`); what a read
  of a thread costs: `registry.rowOf`, `Batches.reasonOf` and `stored`, `runFence` (work/resources/runFacts.ts),
  `PLACES_HOLD_MS` (runWatch.ts), the coalescer's `unsent` and `SENT_METAS` (wire.ts); the proof
  scripts/proof-box-reach.ts. Archived threads by name: `sessionStore.want`, `named`, `namedBy`, `useNamed`,
  `useWanted`, `metasNamed`, `useSessionMetasNamed`, `listedMetaOf`, `LIST_IDS_MAX`, `HOST_FEATURES` `list.ids`,
  threadReadsGuard.test.ts, `unasked-names`. docs/agents/shape-that-scales.md (`docs/agents/shape-that-scales.md`)
- **The iOS contract** — `bun run gen:swift` makes `ios/TempCodeContract` from zod; never edit Generated/.
  docs/agents/ios-contract.md (`docs/agents/ios-contract.md`)
- iOS (`docs/agents/ios-client.md`) — ios/TempCodeClient, ios/TempCode, docs/IOS-DESIGN.md,
  ThreadMenu, ThreadMove, MoveThreadSheet, MovedLine, MasterBoard, NeedsList, NeedsYouView, NoticeKeep, UsageSum, AwaySheet, Design/, `gen:ios-tokens`, `gen:ios-icons`, look guard, Work, Computers,
  `tempcode://` handoff links and simulator checks.
- **The iPad** — the desk from 1,000 pt (`DeskSides`, Sources/Desk/), `TC_PAD` proofs. docs/agents/ipad-layout.md (`docs/agents/ipad-layout.md`)
- Read marks (`docs/agents/read-and-unread.md`) — The host owns the mark. iOS calls
  `session.markRead` with observed `updatedAt` as `at` and any `unreadVersion`.
  `session.markUnread` bumps it. Review later uses `reviewPins.list` and `reviewPins.set`.
- **Files and the editors on the phone** — a file's page (`FileReaderPage`, `Route.file`, `ReaderVerbs`), a deck's notes and
  filmstrip, its place kept (`ReaderPlaces`), renders in memory alone (`ReaderCache`), native Comments and Review Changes
  (`WorkComments`, `WorkReview`, `ReaderFrame`), Page Preview with Print (`PagePreviewSource`), the hosted editor on a `.tcdoc`
  or `.tcsheet` kept as a file (`work.guests.ticket {at: 'item'}`, `opensOf`), a file from Files there, Ask finding or starting its
  thread (`FileAsk`), Save to TempCode (`TempCodeShare`, `ShareInbox`, `ShareUploader`), the clicker's screen. docs/agents/work-phone-files.md (`docs/agents/work-phone-files.md`)
- **Native chat source research** — lessons for the phone from chat apps. docs/agents/native-chat-source-research.md (`docs/agents/native-chat-source-research.md`)
- **The menu bar** — src/shared/menuTree.ts is the menu as data.
  docs/agents/menu-bar.md (`docs/agents/menu-bar.md`)
- **Masters in the Mac's menu bar** — src/main/tray.ts, mastersWatch.ts. docs/agents/menu-bar-masters.md (`docs/agents/menu-bar-masters.md`)
- **Fleet switches** — Pause, Resume, Stop, Archive done (`session.batch`, lib/threadBatch.ts).
  Archive by type or batch. Git checks branch tips. Fleet actions (`docs/agents/fleet-switches.md`)
- **Plans and the auto-start** — `plan_complete` and the build it starts. The box keeps global Plans. docs/agents/plans-auto-start.md (`docs/agents/plans-auto-start.md`)
- **One build per plan, the project plan** — the `project-plan` thread type
  (docs/PROJECT-PLAN.md). docs/agents/plans-project-plan.md (`docs/agents/plans-project-plan.md`)
- **Prototype threads** — show looks, never land: `pin_look`, rounds, notes, Build this; a workspace's design system (shared/designSystem.ts) in
  their first message; live looks in a fenced frame (main/lookLive.ts); the Prototypes page. docs/agents/prototype-threads.md (`docs/agents/prototype-threads.md`)
- **Master threads** — batch, queue, cap, rules, steps (`batch_gate`, `deploy_watch`), board
  (active planners, `boardOrders.ts`, selection), status, timeline, Needs you
  (`needEnds.ts`, local checks in `needCheck.ts`, wake reminders), Also send to,
  Masters (shared/mastersPage.ts), orchestration retired, Master drafts (chrome/DraftType.tsx),
  still the pin; a chat pins itself at its first `app_start_thread` (`selfPin`); a master edits until
  a batch thread is live (`masterEditRefusal`); a sub-master lands only; `restart_elsewhere` (startAgain.ts); "New master from this…" carries rules,
  steps, notes and folder (masterSuccessor.ts); the end waits for a far host; boot holds every batch until its look (`holdForBoot`), a guard held by nothing is let go (`freeStuck`); a publish and a deploy side by side (`bothSteps`, `sideBySide`, `publishCut`, `phase.pair`, `batch.publishBesideDeploy`, `runningStep`, scripts/bench-batch-end.ts); `<batch-context>` (batchContext.ts). docs/agents/master-threads.md (`docs/agents/master-threads.md`)
- **The master's playbook** — the core (`playbookCore`, src/shared/playbook/core.ts) is `MASTER_MECHANICS` and
  `masterMechanicsFor` (orchestration.ts), read before the subagent block on Claude; the chapters (`CHAPTERS`,
  `chaptersFor`, src/shared/playbook/chapters.ts and chapters/*.ts); the tool (`playbookAnswer`, `PLAYBOOK_TOOL_NAME`,
  src/shared/playbook/tool.ts; `playbookFor`, orchestration.ts; `PLAYBOOK_SHAPE`, apptools.ts; the bridge's
  `MASTER_TOOLS`, `app.playbook`); a batch report's chapter (`pointer`, `withPointer`, batch.ts); budgets
  `playbook.core`, `playbook.chapter`, `claude.appTools.master`, `firstMessage.codex.master`; the measure
  `scripts/measure-first-request.ts --master`. (`docs/agents/master-playbook.md`)
  Playbook ways, ledger, suggestions (`docs/agents/master-playbook.md`). The page calls
  `playbook.suggestions.list`, `playbook.suggestions.accept` and `playbook.suggestions.dismiss`.
- **Ship steps** — `work.projects.setSteps` (service.ts, `shipListProblem`), `OWNER_PRESSES`; `shipOf` (filing.ts),
  `registry.workspaceShip`, batch.ts `ship`, `bindShip`, `shipStepsProblem`, `otherShips`, `otherProjects`, `projectGate`,
  `shipView`, `row.shipSteps` (`ship:<project>:<step>`), `row.landedIn`, `row.priorSteps`, `stepOutput`
  (`STEP_OUTPUT_MAX`); `shipFolder.ts`; batchShip.test.ts. docs/agents/master-threads.md (`docs/agents/master-threads.md`)
- **Work editors** — what the document, sheet and deck kinds share: who hears a key (`data-editor-keys`,
  `MenuState.editing`), File → Print… and Export… as one `work:command` event a kind's Body answers
  (`useWorkCommands`), the Preview contract (`work/formats/preview.ts`, `previewProblems`), Print (`printOut.ts`), a file's
  fonts (`work/formats/fonts.ts`: Office names drawn with work-kit's free twins), and the conversion
  runner's `+renderer` formats, `ready`, his press and the shared-file rule.
  docs/agents/work-editors.md (`docs/agents/work-editors.md`)
- **Saved Excel details** — `src/shared/work/excelView/index.ts` serves the grid and `sheet_read`.
  A blank cell can hold a checked box. `excelRead.ts` also reports chart and picture anchors. Keep saved objects out of the edit log.
- **Work: money** — receipts to a ledger by job (pillar 60): `Money/Ledger.tcsheet` in the workspace's
  folder, read by header name; rules and sums in `src/shared/work/money.ts`;
  every way in waits in `work_money_inbox` for his accept; RapidOCR reads a receipt, never a model; no act kind,
  threads write nothing. docs/agents/work-money.md (`docs/agents/work-money.md`)
- **Microsoft Forms in Work** — pillar 65 `msforms`: real Forms made, opened, collected and read; only the box
  browser's carrier drives Forms (`CARRIER_ONLY_HOSTS`),
  `msform.make`, `.publish` and `.move` are held, answers live in memory only, Purdue's withhold.
  docs/agents/work-msforms.md (`docs/agents/work-msforms.md`)
- **Speed** — budgets D, H, G, L, P and Work’s B, `bun run perf`, soak, stamps, caches, sync hashes,
  `saveIndexRefresh`, rate pushes, board, /ui compression, database writes, `historyReadGate.ts`, reader pool.
  docket-perf.md (`docs/agents/docket-perf.md`), work-perf.md (`docs/agents/work-perf.md`), navigation.md (`docs/agents/navigation.md`)
- One Docket (`docs/agents/one-docket.md`) — Classic by default. Switch in Settings, restart.
  One tab per job with repos or standalone repo. Tabs count threads at work (`workingByTab`).
  Lists start on Active (activity/membership.ts). Overview is Running and Needs you alone.
  Up to four live panels with composers; none moves a read mark. Space peeks, Enter opens.
  Only his window's press clears a Needs you (`needClear.ts`). Order, visibility, colour, mascot, stars, places and folds sync by key. 524 pilot (`docs/agents/one-docket-pilot.md`).
  The status line, the window's foot on every route: features/footer/StatusLine.tsx (`sampled`, `LINE_SAMPLE_MS`),
  line.ts (`lineMaster`, `masterProgress`, `firstNeed`), Usage.tsx (`LineUsage`), Away.tsx (`LineAway`), AllChats.tsx
  and door.ts (`useAllChatsMounted`); usage from UsageBars.tsx (`UsageLine`, `ProviderUsage`),
  usageWords.ts (`usageRows`, `foldRows`) and src/shared/usageSum.ts (`sumUsage`, `joinAccounts`); one dataset with Overview (`sharedDataset`, `masterNeeds`, overview/model.ts).
  Asks (`docs/agents/asks-list.md`): the list of what he asked for as events (`src/shared/askList.ts` `foldAsks`, `askTimeline`),
  the host's book and tool (`src/main/server/askList.ts` `AskBook`, `noteAsks`, `pressAsk`, `askLanded`, `askReleased`, `askPointed`; `note_asks`,
  `askList.get`, `.set`, `.press`), its sync (`remote/askListSync.ts`), the page (`oneDocket/features/asks/`).
  A workspace read by project: oneDocket/features/projects/ (store.ts `useProjects`, `listed`, `readProjects`; filing.ts `filer`, `bandOf`, `homeRepo`, `startOf`, `applied`; begin.ts `beginInProject`; side.ts `projectSide`; Review.tsx, ReviewProjects.tsx, ReviewSheet.tsx, ReviewDialogs.tsx, reviewRules.ts).
- **work-kit** — the private package shared with LifeOS, pinned as a devDependency at
  `git+https://www.github.com/LandonDev/work-kit.git#<sha>` (bun cannot fetch a private
  `github:` spec), kept out of the app by electron-builder; scripts/workKitPin.test.ts.
  docs/agents/work-kit.md (`docs/agents/work-kit.md`)
  Excel checkboxes (`docs/agents/excel-controls.md`).
- **Work** (guide (`docs/agents/work.md`)) — the box records one home per sector (`work/home/`).
  Stand-ins ask home for files, rules, settings and links. Their held acts need his press. Desktop pairing enables Work (`work.set`).
  Only the local owner can fold a copy (`work.home.fold`). Its folder stays. Its own add-ons stop applying.
  Check `workspaces.kind` and `sessions.scope`. `WORK_MODULES` and `WorkCtx` share
  `withWorkTools` and `app.workTools`. Each pillar owns its folder and reaches the frame
  through `WorkCtx` (`work/pillarReach.test.ts`). The composer uses `mentions` within
  `mentionReachOf` (work-canvas.md). Find `WORK_VIEWS` in the classic column or Pages.
  Work and project threads keep their birth fence on Claude Code, Codex, Muse and
  Antigravity. In a linked repo, `scope: 'work'` and `fromJob` request one job’s tools.
  `repo_open` reads or writes linked repos. `merge_branch {repo}` checks each.
  Project moves need `threads.projectMove`, his own computers and a live home link.
  Only he may move a protected thread. The batch tool checks every row at the source.
  Plain masters cannot adopt protected threads. Protected members skip the
  batch mirror and `restart_elsewhere`. Update the box before relayed moves.
  Restore skips hooks and filters. The Outbox checks each arriving act by kind.
  Each held project act needs his press. The rule follows children and messages
  on every computer (work-scope.md (`docs/agents/work-scope.md`)).
  Use `ctx.held.create` for sends, posts, shares, bookings, submissions and edits to
  files others can open (`office.edit`, `google.edit`). The Outbox checks `mustBePerson`,
  `decide`, Send later, narrow grants (`outbox/earned.ts`) and job approval (`setAuto`).
  Threads ask via `outbox_request`. Count `needsHim` once. Away releases nothing.
  The Outbox guide covers shell and unnamed control limits.
  See work-service.md (`docs/agents/work-service.md`) and
  work-proofs.md (`docs/agents/work-proofs.md`) for service and end-to-end checks.
  `THIRD-PARTY-NOTICES.md` lists what ships and which tools run separately. Each pillar's account:
  outbox (`docs/agents/work-outbox.md`), canvas (`docs/agents/work-canvas.md`) (the pane beside a thread), subagent files (`docs/agents/work-subagent-file.md`), LifeOS and sector bindings (`docs/agents/work-lifeos.md`), routines (`docs/agents/work-routines.md`), rules (`docs/agents/work-rules.md`), mail (`docs/agents/work-mail.md`), messages (`docs/agents/work-messages.md`) (Slack, Discord, iMessage, Teams), tasks (`docs/agents/work-tasks.md`), plays (`docs/agents/work-plays.md`) (a job's repeated work), agenda (`docs/agents/work-agenda.md`), meet (`docs/agents/work-meet.md`) (polls and booking pages), people (`docs/agents/work-people.md`), docs (`docs/agents/work-docs.md`), history (`docs/agents/work-history.md`), formats (`docs/agents/work-formats.md`), sheets (`docs/agents/work-sheets.md`), office (`docs/agents/work-office.md`) (Office tools and renderer), Teams files (`docs/agents/work-teams-files.md`) (OneDrive and SharePoint), google (`docs/agents/work-google.md`), guests (`docs/agents/work-guests.md`), pdf (`docs/agents/work-pdf.md`), slides (`docs/agents/work-slides.md`) (decks: edit and present), media (`docs/agents/work-media.md`), frameio (`docs/agents/work-frameio.md`), meetings (`docs/agents/work-meetings.md`), prep (`docs/agents/work-prep.md`) (a meeting's page), forms (`docs/agents/work-forms.md`), dashboards (`docs/agents/work-dashboards.md`), browser (`docs/agents/work-browser.md`), projects (`docs/agents/work-projects.md`), tracker (`docs/agents/work-tracker.md`) (the Projects place), Connections (`docs/agents/work-connections.md`) (sign-ins and helpers, per computer), capture (`docs/agents/work-capture.md`) (quick add from anywhere), files (`docs/agents/work-files.md`) (the Files place), search (`docs/agents/work-search.md`) (one search, ⌘⇧K), clashes (`docs/agents/work-clashes.md`) (events across jobs collide), templates (`docs/agents/work-templates.md`), digest (`docs/agents/work-digest.md`) (how Work tells him), review (`docs/agents/work-review.md`) (the weekly review), today (`docs/agents/work-today.md`) (one page, every job)

## The sister
`sessions.sister_of` (db.ts `sisterOf`, `sisterFor`, `sistersOf`); src/shared/sister.ts (`SISTER_TOOLS`,
`SISTER_TOOLS_ON_USE` for S3, `sisterToolRefusal`, `sisterMethodRefusal`, `sisterProviderRefusal`, `SISTER_REFUSED`,
`withSources`, `sourcesOf`); src/shared/contract-sister.ts (`sister.get`, `.open`, `.model`, `.stop`, `.startOver`,
`.restore`, `.seen`, `.compact`, `.context`, the `sister` push, `sister.meter`, `SisterMeter`, `SisterCompaction`); src/main/server/sister/ (`Sisters`, `sisterClaudeOptions`, `sisterHook`, `sisterServer`,
`batchNow`, `HeadStarts`, `headStartBlock`, `SISTER_HEAD_START_MAX`, `farRead`, `strongWords`, `foldExchanges`, `sisterPickRefusal`, `onRuns`, `onMeter`, `meter`, `compact`, `compactRefusalWords`); the registry's `onSisterMeta`, `onSisterEvent`, `listRaw({ sisters })`, `sisterLead`,
`sisterReady`; the window's `LinksOutContext` and oneDocket/features/sister/ (`sisterFace`, `sisterMarkdown`,
`tellMaster`, `SisterOptions`, `compactHer`, `Compactions`, `sisterContextCache`). Proof: `scripts/proof-sister.ts`.


## The run plan
The account is `docs/agents/run-plan.md`; the card, `docs/agents/master-threads.md` "The run plan card". Shared:
src/shared/runPlan.ts (`RunPlan`, `RunFact`, `viewOf`, `waitLineOf`, `asksHim`, `stuckOn`, `ownWords`, `joinedViews`,
`roundAt`, `tiesOf`, `startsItself`), contract-runplan.ts. Host: src/main/server/runPlan/ (index.ts `RunPlans.touch`;
runner.ts `joined`, `tie`, `stuck`; tool.ts `proposePlan`, `startPlan`, `NO_WORD`; word.ts `hisWordAfter`; store.ts),
server/index.ts `localRunFact`, `farRunFact`, `runPlansMoved`. Window: surfaces/threads/master/rowState.ts
(`rowStateOf`), useMasterModel.ts `rowPlace`, rowBody.ts `judgedStatus`, master/runPlan/ (`planView`, `PLAN_GRID`,
`PlanFold`, `PlanLine`, `PlanBody`, `BriefDialog`, `movedBy`, `useKnownPlan`), lib/threads/planFold.ts (`planOpen`).

## The master page (One Docket)
The account is `docs/agents/one-docket.md` "The master page" and `docs/agents/master-threads.md` (`batch.log`).
Host: src/main/server/batchLog.ts (`BatchLog`, `logStep`, `logRow`, `plainWords`, `saidText`, `LOG_ROWS_SQL`,
`LOG_FILL_PREFIX` `batchLogFill:<id>`), the `batch_log` table (db.ts `addLogFact`, `logFacts`, `closeLogAsk`,
`dropLogFact`), src/shared/contract-log.ts (`batch.log`, `LogEntrySchema`, `logOnly`, `LOG_SAID_CHARS`). Window:
lib/threads/masterFacesPort.ts (`masterFacesPort`, `TO_THE_MASTER`), oneDocket/features/master/ (faces.tsx
`bindMasterPage`, `bindSideFace`, `bindRunPlan`, `useBoundFaces`; MasterPage.tsx; faceMemory.ts `faceOf`, `useBesidePick`, itemBeside.ts `useItemBeside`,
`keepFace`), surfaces/threads/MasterView.tsx (`BoardFoot`), master/accountModel.ts (`logOf`, `gapAtRest`),
master/AccountRows.tsx (`MasterSaid`), master/useTimeline.ts (`lacksLog`, `FILL_AGAIN_MS`), ChatOpts `hearer`,
SplitShell `chatToggle={false}`.
- **In-app browser** — src/main/server/browser/ (desktop engine, box/ pipe, tools.ts, hooks.ts), One Docket's oneDocket/features/browser/. (`docs/agents/browser.md`)
- **A thread's folder** (docs/agents/releases.md, "A thread's folder: packages, typecheck seeds, the build in parts") — `bun run ready`
  (scripts/ready.ts: node_modules by bun.lock, `--own`, `--copy <package>`; scripts/lib/readyDeps.ts `planDeps`,
  `linkTree`, `unshare`), the typecheck's compiler (`typescript-native`, 5.x where it is not installed:
  scripts/lib/tscSeed.ts `compilerOf`), its seeds (`leavesSeed`, `warmCheckout`,
  `TEMP_CODE_TSC_SEED` from the landing's step: gateRun.ts `seed`), the compiler check's store
  (scripts/lib/compilerOutcomes.ts `openOutcomes`, `compilerStamp`), `bun run build:changed` (scripts/build-changed.ts,
  scripts/lib/buildParts.ts: `partKey`, `PART_BLIND`, `packageReads`, `PACKAGE_PARTS`, `FOLDER_BOUND`, `storeKey`,
  `moduleName`, `takeLock`); `TEMP_CODE_BUILD_PARTS` holds only while build:changed runs (`partsAsked`), and the
  gate, release and deploy clear it.

## One kind of thread

- `work_settings.oneKind` (src/shared/work/scope.ts), read by `oneKindOn` and `oneKindFor`
  (src/shared/work/oneKind.ts: absent is on), set by `work.workspace.set` on the job's home, his press alone
  (`mustPressOneKind`, work/oneKind.ts); One Docket's switches `JobSwitches.tsx`, map row `job.oneKind`
  (`PROJECT_ONE_KIND`).
- `session_one_kind` (db.ts `markOneKind`, `isOneKind`, `oneKindInstructions`, `oneKindTextDue`,
  `setOneKindInstructions`, `unstampedFenced`); sessions.ts `kindJobOf`, `oneKindJob`, `backfillOneKind`,
  `stampFromBefore`, `arrived`, `kindChanged`, `kindTextDue`; `registry.oneKindAt` (work/ctx.ts, `kindHeard`,
  `ONE_KIND_ASK_MS`); `ScopeFacts.oneKind`; `setOneKindSource`, `oneKindOf`, `oneKindInstructionsOf`;
  `ONE_KIND_WITHHELD` (src/shared/work/oneKind.ts), `ONE_KIND_WITHHELD_WORDS`, `fencesServers`, `ownRulesAtStart` (openServers.ts), `underOwnRules` (work/scope.ts).
- scope.ts `scopeAtBirth` (a start of the kind into a linked repo is a project thread), `batchMayHold`, `fencedJobOf`.
- drivers/claude.ts `withRepoInstructions`; work/oneKind.ts `repoInstructionsAt`, `formatRepoInstructions`,
  `sealRepoText`, `REPO_INSTRUCTION_FILES`, `REPO_INSTRUCTION_MAX`; budget `oneKind.standing`.
- sessions.ts `kindLive`, `kindLiveNow`, `registry.oneKindNow`; db.ts `oneKindJobOf`; settings.ts `setOneKind`;
  preamble.ts `linkPreambleHead` `fromThread`.
- A thread's own worktree (`docs/agents/one-docket.md`): oneDocket/features/project/worktree.ts (`worktreePicks`,
  `makeWorktree`, `worktreesOf`, `opens`, `autoName`, `worktreeFailure`, `workInFolder`, `workInWorktree`, `workInNew`),
  WorktreeControl.tsx (`WorktreeSeat`, `NewWorktreeDialog`), bindWorktreeSeat.tsx (`bindWorktreeSeat`), PlaceControl.tsx, places.ts (`placesOf`, `findPlaces`), placePick.ts, start.ts `runsOn`, `prepare`;
  lib/draftPlacePort.ts; chrome/BranchFields.tsx; Composer.tsx `DraftRow`; contract-relay.ts `project.create`;
  git.ts `addProjectWorktree`.
- The new shape in view (`docs/agents/one-docket.md`): oneDocket/features/project/oneKind.ts (`readOneKind`,
  `putOneKind`, `useOneKind`), door.ts (`oneDoor`, `startThread`, `projectOf`, `flippedJob`, `startable`),
  ProjectSheet.tsx; Sidebar.tsx `starter`, `StartHere` (a heading's +), `shapeRows` (`one:new`, `one:settings`); projects/store.ts `setSteps`;
  surfaces/threads/master/StepList.tsx; WorkspacePolicy `projectName`, `subscribePlace`; WorkCrumb `project`.
- drivers/claude.ts `withRepoInstructions`; work/oneKind.ts `repoInstructions`, `REPO_INSTRUCTION_FILES`,
  `REPO_INSTRUCTION_MAX`; budget `oneKind.standing`.
- A plain thread on a second computer (workspace-links.md): work/home/plainHere.ts `mountPlainHere`; sessions.ts
  `plainJobHere`, `askPlainHome`, `plainJobsAtSpawn`, `plainBlockOf`; work/scope.ts `farJobRowsOf`, `repoLifeosOf`;
  addons/scope.ts `withJobKeys`, `addonScopeOf`, `REPO_SCOPE`; work/links/rule.ts `jobLaterWords`; projectLinks.ts `jobHome`
- A folder of repos (workspace-links.md): src/main/server/plainFolder.ts `sharedConfig`, `configState`, `repoFolder`, `noBranchWords`,
  `folderHead`; sessions.ts `plainFolderOf`, `watchConfig`; drivers/claude.ts `folderConfigHook`; drivers/codex.ts `askedHere`;
  oneDocket/features/pages/FolderRepos.tsx
- A job that comes late to a thread a job's thread started (workspace-links.md): work/home/lateJob.ts `mountLateJobs`; sessions.ts
  `keepLateJob`, `giveLateJob`, `lateJobOf`; db.ts `setLinkFrom`
- A job's LifeOS on a computer with no key of its own (work-lifeos.md): work/lifeos/far.ts `FarLifeos`, `serveLifeos`, `waitingAtHome`;
  work/files/jobLink.ts `JOB_LIFEOS`, `LifeosAway`; addons/addonHost.ts `setCarrier`, `carries`, `carriedTools`;
  work/lifeos/keys.ts `carry`, `ENROLLED_CARRIED`; work/outbox/ctx.ts `farLifeos`; work/outbox/catch.ts `stampOrigin`
- A plain thread has its job's things (workspace-links.md): work/scope.ts `plainJobNow`, `jobOf`, `mentionReachOf`;
  work/ctx.ts `tools.of`, `moduleTools`, `firstNotice`; work/modules.ts `PLAIN_WITHHELD_MODULES`, `PLAIN_KEPT_TOOLS`,
  `plainModules`; work/scope.ts `pressOnlyLine`, `repoTextUp`; work/outbox/ctx.ts `needsProjectPress`; work/preamble.ts
  `plainJobStandingRule`, `plainJobHead`; drivers/claude.ts `withPlainJobRule`; drivers/codex.ts `hisDeveloperInstructions`; work/oneKind.ts `plainJobNameOf`;
  sessions.ts `plainRearm`, `plainTold`, `plainNameOf`, `carriedJobId`, `workPreambleOf`; work/canvas/ctx.ts `repoJob`.
- A plain thread carries its job (workspace-links.md): `session_job` (db.ts `markJobs`, `jobOfSession`,
  `plainThreads`); work/scope.ts `plainJobOf`,
  `repoJobOf`, `plainRepoOf`, `jobRowsOfRepo`, `standingJobsOf`, `recordStands`, `plainJobsOf`, `EVERY_JOB`, `asJob`,
  `carriesAnyJob`, `ScopeFacts.carried`, `ScopeFacts.given`; work/links/several.ts; work/ctx.ts `severalMount`, `inJob`;
  sessions.ts `recordPlainJob`, `plainJobFor`, `plainJobNow`, `carriedJobId`, `backfillPlainJobs`; work/oneKind.ts
  `PLAIN_AFTER_LINK_MS`; work/ctx.ts `recordPlain`; the kit's `PLAIN_ROW`, `PLAIN_COUNTS`
  (scripts/one-docket-proof/drive.mjs).
