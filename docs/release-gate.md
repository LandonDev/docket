# The release gate: two tiers, one runner

`bun run gate` (scripts/gate.ts) is the one implementation behind both the
post-commit train (scripts/release.ts, run by .githooks/auto-release.sh) and
`bun run release:publish` (scripts/release-publish.sh). It reads one `STEPS`
array, each step tagged with a tier, and one `TIER_PATHS` map, both in that
file. A sibling change that needs a new check (the bundle-size check after
`build`, a new proof) adds a row to `STEPS` and nothing else.

## Tiers

| tier | steps | runs |
| --- | --- | --- |
| `commit` | typecheck, build, bundle-size, boot-built (the built app booted headless on a scratch home and every Work pillar read, scripts/boot-built-probe.ts, about 2 s), sheet-typing (the pinned work-kit's sheet grid typed into with real keys in headless Chromium, ten ways a person types, a paste among them: scripts/sheet-typing-guard.ts, about 11 s; it fails with no Chromium to drive, Playwright's headless shell on Linux or Chrome for Testing on a Mac), guards (the tests that hold a repo rule, `GUARD_TESTS` in scripts/gate.ts, 11 s), computer-win (`cargo test` of the Windows computer-use service, native/tc-computer-win, through scripts/computer-win-test.sh: run only when its paths changed since `--since`, `commitPathSkips`; it fails on a host with no cargo); vitest only under `--full` or `--only vitest` | in the post-commit hook, on every commit on master, and as a batch's gate step. The vitest row is `whenAsked` (scripts/gate.ts `whenAskedSkips`): a plain tier run skips it with a note. The whole suite is the building thread's job, in its own worktree, before it lands; it holds the prompt budgets too (scripts/claudeMdBudget.test.ts: CLAUDE.md at most 40,000 bytes with every docs/agents file linked once; src/main/server/promptBudget.test.ts: the host-written prompt parts against src/shared/promptBudget.ts) |
| `publish` | renderer-soak, renderer-soak-chat, renderer-soak-typing, renderer-soak-scroll, e2e-remote-fence, e2e-addons, e2e-addon-grants, e2e-skills-store, e2e-skills-drivers, hub, ios, ios-client, computer-swift, e2e-tc-computer, e2e-computer-bridge, e2e-computer-preview, computer-bench | in `release:publish` after the feed serves the release (`--after-release <last v1.0.N>`: only the rows whose paths changed, each red row once more alone, a red row a notice that never fails the release; "Proofs after the release" below), or beside the build and blocking under `--gated`; and in the hook when a commit touches a guarded path, all but computer-bench. The four soaks, hub, ios, ios-client, computer-swift, e2e-tc-computer, e2e-computer-bridge, e2e-computer-preview and computer-bench are `mac: true`: a host off macOS (the box's merge gate) skips them with a note, since `release:publish` runs them on the Mac; the four store proofs run on both hosts |

The four screen rows (e2e-tc-computer, e2e-computer-bridge,
e2e-computer-preview, computer-bench) run only when asked for, with
`--computer` or an `--only` that names one: they open TC Probe, a scratch
Chrome and the bench's apps on his screen. When the computer code changed,
a publish marks them due and the Mac runs them that night ("The computer
proofs at night" below; gate.ts `askedSkips`, `publishDue`).

The `computer` lane starts only once the `build` lane has finished
(`LANE_AFTER` in scripts/gate.ts), so the four renderer soaks and the
computer rows never share the screen: the soaks open windowed instances that
come forward and quit, and v1.0.340 and v1.0.341's publishes failed
e2e-tc-computer with a soak window over TC Probe (2026-11-11). The other
lanes still run beside the soaks; a soak that fails leaves the computer rows
not run. The cost is the soak lane's length, measured on the Mac in a
publish-shaped run (the soak and computer rows of `--tier publish`, a scratch
clone, 2026-11-11): the soaks took 202 s (63, 63, 47 and 29 s), and the
computer rows then reached the end of e2e-computer-preview at 507 s, against
308 s for the same rows side by side, 199 s more, about the soak lane's own
202 s. Three such runs on 2026-11-11 (507, 414 and 515 s) were not green: the
soaks passed each time; e2e-tc-computer passed in the first and third with one
flake each named by the rerun (fewer 3, then web: a refused select), and the
second failed fewer 3 on both tries beside a web flake. The bridge passed in
the first and failed its away check in the third, and the preview failed its
4 ± 1 fps in the first, each with the soaks done and the person's full-screen
window over TC Probe.

With TC Probe floating (computer-protocol.md §15, "The live proofs"), the
selection notices (§7) and the guard's order undo waiting for the step's
own input (§23.3), three publish-shaped runs followed on 2026-11-11 at
a384f5aa (then 410b51c0 and its neighbours on master), the computer lane
after the soaks, load 5 to 26: the first passed whole in 676 s (soaks 202 s,
e2e-tc-computer 194 s, bridge 85 s, preview 24 s at 4.00 fps, computer-bench
169 s, no flakes); the second passed every row but the preview, whose one
VOID was the person's pointer moving during the run (its frame rate read 4.00
fps); the third failed e2e-tc-computer's active leg, active 9 (save_as) and
then active 4 (a pop-up's menu noted in the closing read) on its rerun, at a
load of 26 with the person at the Mac. Those last two were not run again: the
person was in a call with the camera on, and the proofs, which float TC Probe
over the screen, were held.

At 26ceaf74 (the cover check ignoring the Dock by owner name; the Dock's
window read as owner "Dock", pid 742, layer 20), three publish-shaped runs in a
row passed whole with no flake on 2026-11-11: 666 s, 685 s and 657 s, load 4.3
to 12.8, each the four soaks, e2e-tc-computer (194 to 196 s), the bridge, the
preview (4.00 fps) and computer-bench. The full `--tier publish` in the
scratch clone then ran four times: the first stopped at hub, since the clone
had no infra/hub dependencies (`npm --prefix infra/hub ci`; the person's
checkout has them from an install by hand); the second passed 15 of 17 rows
and the preview voided two checks while the person moved the pointer (the
preview now runs once more when it only voided checks, `needsVoidRerun`); the
third failed e2e-addons' "ready again within 5 s" at 5115 ms with the load at
179 from another app's build; the fourth passed every row before
e2e-tc-computer, which failed active 9 on both tries: after save_as, a session
step, TC Probe kept the front from the person's app (Aside), though the front
hold read restored. So the full publish gate in the scratch clone was not
green in its four tries: the last failed e2e-tc-computer's active 9 (save_as)
on both tries, TC Probe keeping the front from the person's app, and that is
not traced yet. The real v1.0.343 publish gate then passed whole on the Mac.

Active 9 (save_as) failed twice in full publish gates on 2026-11-11 with "the
scratch app kept the front" from the person's Aside. The trace: save_as's
Go to Folder confirm runs at `session` (725 ms on the session lock), and its
put-back, `restoreSession`, took the lock for 2 ms and activated nothing,
since the person was at the Mac (a call) and the ledger gives the front app
back only when nobody used the Mac since the step (§20.3, computer-protocol.md
26.7). With nobody at the Mac the same put-back activates the person's app at
once; runs that passed had also leaned on macOS handing the front back as the
panel's service closed. The proof now follows a call that touched the session
tier with `input.restoreSession` as the host does, voids and reruns at once a
check whose put-back gave way to the person, and still fails a scratch app left
in front with no input; the put-back tries a missed activation once more. The
active leg alone then passed three times in a row at e2ea05ac plus the fixes
(37 checks each, active 9 at `session` with the person untouched, TextEdit's
save_as and ⌘S and Finder's rename and New Folder at the front and session
tiers each putting the person's app back), with the person at the Mac between
runs and Aside, Chrome for Testing and Finder in front at their ends. No
such rerun has run yet, and as written it cannot pass: the first save_as of
active 9 (and of TextEdit 1) goes again to the file the first try wrote,
without `replace`, so it refuses with `file_exists` and the check fails red.

The rows `e2e-tc-computer` and `e2e-computer-bridge` start through
`scripts/proof-bun.ts`: `bun run` puts every ancestor's node_modules/.bin on
PATH, so the package script's `bun` can be any old copy (a 1.3.5 in
`~/node_modules/.bin` on the person's Mac, with no `node:sqlite`). The
launcher runs the proof under the first of `~/.bun/bin/bun`, the running
Bun, `/opt/homebrew/bin/bun` and `/usr/local/bin/bun` that loads
`node:sqlite` (`sqliteProofBun` in scripts/lib/proofBun.ts), and fails by
name when none does.

The four rows `e2e-tc-computer`, `e2e-computer-bridge`,
`e2e-computer-preview` and `computer-bench` also have `screen: true`.
When the selection includes a screen row, the gate checks the Mac's screen
once before starting any lane. A screen saver that needs no password is not a
lock (src/shared/screenState.ts): the check dismisses it (`caffeinate -u`, as a
key press) and reads again for up to 3 s (`readyMacScreen`,
scripts/lib/macScreen.ts); a dark display is woken only when the app's Keep
awake setting is While threads work (`TEMP_CODE_KEEP_AWAKE`). A locked,
still-sleeping or unreadable screen skips those rows with
`skipped  the Mac is locked or asleep; run it by hand when unlocked`;
`computer-swift` still compiles and tests. The check uses the proof's
CoreGraphics rule in a tiny Swift binary cached in the gate's log dir
(1.8 s compile cap, at most 400 ms to read, sharing a 1.95 s budget), and on a
covered session reads the idle time and `sysadminctl -screenLock status`.
It never checks off macOS or for a commit-only run. Direct `--gate` proof and bench runs make the same check
before work and exit 0 with `skipped: the Mac is locked or asleep`.

Guarded paths (`TIER_PATHS`): `ios/**`, `scripts/gen-swift-contract.ts`,
`src/shared/wireSchemas.ts`, `src/shared/contract*.ts`,
`src/main/server/remote/**`, `infra/hub/**`, `scripts/e2e-remote-fence.ts`,
`scripts/ios-*`, `native/tc-computer/**`, `src/shared/computer/**`,
`scripts/gen-swift-computer.ts`, `scripts/computer-test.sh`, the add-on,
skills and computer host code (`src/main/server/addons/**`,
`src/main/server/skills/**`, `src/main/server/computer/**`,
`src/main/server/addonStore.ts`, `skillStore.ts`, `skillFiles.ts`,
`storeRpc.ts`, `museConfigDirs.ts`, `src/shared/addons.ts`,
`src/shared/skills.ts`, `src/shared/addonGrant*.ts`,
`src/main/addonHostProcess.ts`, `src/main/addonHostSpawn.ts`,
`scripts/app-mcp-bridge.mjs`) and the proofs and helpers
(`scripts/e2e-addon*.ts`, `scripts/e2e-skills-*.ts`, `scripts/e2e-computer*.ts`,
`scripts/e2e-tc-computer.ts`, `scripts/lib/gateBuild.ts`,
`scripts/lib/tcComputerBuild.ts`, `scripts/lib/proofOrder.ts`). The drivers
(src/main/server/drivers/claude.ts, codex.ts) stay out: nearly every commit
touches them. The train runs `gate --tier commit --since release-N`
(N from release.json; `HEAD~1` when the tag is missing), and any changed
path since that ref that hits the map pulls its tier in, so a contract change
still cannot land stale Swift between publishes. A proof that boots an
instance belongs in `publish`.

A step marked `onlyAtPublish` runs only when its tier was asked for
(`--tier publish` or `all`), never when changed paths alone pulled the tier
in: the report says `– computer-bench skipped: runs at publish`
(`atPublishSkips`). computer-bench is the one such step, since it starts
real model threads for minutes, and a commit on the Mac that touches
`src/shared/computer/**` must not do that in its hook.

## The renderer soak

Three steps, one scene each. The first two share their window and bounds
with a CPU bound of their own; the third types. `renderer-soak` runs `bun scripts/measure-renderer-soak.ts
--gate`: the production build's window, inactive and unthrottled, under the
synthetic host's load (scripts/lib/soakHost.ts: a pinned master, sixteen
batch children, streaming text and a running shell step) with the board and
a streaming transcript side by side. `renderer-soak-chat` runs the same with
`--scene chat`: one plain chat thread with the focused child's load alone
(20 text deltas a second, a tool call every 5 s, no board, no batch, no
spinner but the thread's own), shown as a stream. Each takes ten seconds to
warm up, then a 50 s window sampled every 10 s, inside a hard 90 s from
launch to teardown. A step passes when heap after GC grows at most 6 MB and
renderer RSS after GC at most 30 MB across the window, no long task passes
200 ms, long tasks take at most 250 ms of any second, and the renderer's CPU
stays under its scene's bound (scripts/lib/soakJudge.ts `GATE_RULE`,
`GATE_CPU_PCT`). The memory bounds are sized to catch a leak of the
2026-11-01 class (the dev build's +66 MB a minute fails the 30 MB rule in
under a minute) and a main thread that never rests, not small drifts. No
bound is ever raised to make a run pass.

`renderer-soak-typing` runs `--gate --scene typing`: the master's board and
chat under the board scene's load, the master's own churn and a 3,000-edit
live-edit flood every 10 s, its composer typed into in phases (100 keys with
the load paused, 200 under it, 100 at key repeat speed, a 1,000-key burst
and a 2,000-character paste; never sent). It passes when a keystroke
reaches its frame within 16 ms at p95 with the load paused and within 33 ms
under it, paced or fast, no long task passes 100 ms while typing paced or
fast, and every phase's text is exact (scripts/lib/soakJudge.ts
`TYPING_RULE`); CPU and memory are reported, not judged. It runs about 65 s
from launch to teardown inside the same 90 s, so the publish's soak lane
runs about 25 s longer than with two scenes. The store's old per-item
live-edit fold fails it (busy p95 near 500 ms on the box's flood); docs/box.md
"Typing on a busy master" has the runs.

`renderer-soak-scroll` runs `--gate --scene scroll`: the master's
transcript, its board, the rail's workspaces and the workspace column, each
turned by the wheel at 60 Hz for 4 s and flung once under the board's load.
It passes when every surface and every stretch moves and no long task runs
while it does; the frame rate (90% of the display's) and the longest frame
(32 ms) are the target and are reported against it, not judged, until a run
on the Mac sizes them there (scripts/lib/soakJudge.ts `SCROLL_RULE`,
`framesReportOnly`). It runs about 40 s from launch to teardown inside the
same 90 s. docs/box.md "Scrolling while threads work" has the runs.

The CPU bounds are regression guards, each the scene's highest figure on
the Mac (M4 Max, the window on a 240 Hz screen) plus a margin. The same code
reads up to 1.4 times higher on a quiet Mac than on one busy with other
apps (load 8-9), at the same main-thread frames a second, so a bound
covers the quiet figure:

| scene | before (a3bf7355) | after, 144 Hz | 240 Hz (Dec 10): release-508, release-512 | bound |
|---|---|---|---|---|
| board: the master's board beside a streaming child | 33.7, 32.9 on a quiet Mac; 27.1 on a busy one | 29.2, 29.3, 29.6 quiet; 20.1, 20.3, 21.6 busy | 34.2, 36.4; 36.2, 35.9, 38.1, 34.2 | 42% |
| chat: one plain chat streaming | 17.7 busy | 14.6, 14.7, 15.0 busy; 23.5, 23.6, 24.4 quiet (Nov 24) | 26.8, 28.7; 29.0, 29.1, 29.3 | 33% |

The screen sets how many frames the streamed phrases ask for. The bounds
were 33% and 27%, set at 144 Hz (104 main-thread frames a second on the
board). On 2026-12-10 the window sat on a 240 Hz screen, the board drew
about 157 frames a second, and release-512 failed both scenes. Release-508,
the last green tree, read the same side by side, so the cost had not moved:
the bounds went to each scene's new highest figure plus a margin. A run's
report names the screen's rate (`the display draws every … ms`).

The chat scene reads 15% on a busy Mac, so it cannot meet 12% either. Its
bound was 22% from an estimate of the quiet figure until the Mac read
23.5-24.4 on the head and 23.0-23.5 on the Nov 6 tree side by side
(2026-11-24): the same cost, so the bound became 27%, the highest figure plus
the board's margin (`MAC_CPU_SEEN` in scripts/lib/soakJudge.ts). The board scene cannot come down to the 12% the soak
first asked for
without changing the design UI-13 landed, which the user chose knowing the
cost. The trace (`--trace 5`, scripts/lib/soakTrace.ts) names where it goes:
each streamed phrase starts and ends one compositor animation (the phrase
fade), and that asks the main thread for about 57 more frames a second
(about 105 a second against 48 with the fade off); Blink then re-samples
every turning spinner on each of those frames (about 16 µs of style and
12 µs of prepaint per spinner per frame on the box). With the fade off and
every spinner held still the board still reads 16%, and either alone takes
about 6 points. docs/box.md "The soak's two scenes" has the experiments.

A hand run reads CPU without failing on it with `--cpu-report-only`
(`! renderer CPU, % of one core: 34 (limit 33, reported only)`, "over,
reported" in the table), and `--trace 5` adds the frame attribution to the
report.

All three read `out/`, so they sit in the `build` lane after the build and
the bundle-size check, the board scene first, then the chat and the typing
scenes, one instance at a time. In
`release:publish` the script touches `$STAGE/build.done` once its build and
size check pass and starts the gate with `TEMP_CODE_SOAK_BUILD_DONE` naming
that file: under `--gated` the gate runs beside the build and each soak
waits for the file (at most 10 minutes) and then runs its 90 s at most
while the app signs; by default the gate runs after the feed and finds the
file already there.
Anywhere else each reads the
stamp the bundle-map plugin writes into `out/bundle-map.json` (`head`:
HEAD's commit and whether the tracked tree was clean) and builds first
when `out/` is not HEAD's clean build. The gate forwards SIGTERM and
SIGINT to its steps' process groups, so the publish's exit trap after a
failed build stops the soak, which kills every process carrying its
instance's TEMP_CODE_USER_DATA.

## The store and computer proofs

Seven publish rows prove the add-on registry, the skills store and computer
use with nothing a person or a model has to do. Each runs its script entry
with `--gate` (`bun run script:<name> -- --gate`), and every `--gate` keeps
one contract:

- **It never builds.** It waits for `out/` through scripts/lib/gateBuild.ts
  (`waitForGateBuild`): the done file the gate names when it runs the build
  beside it (`<git-dir>/temp-code-gate/build.done`, the build barrier in
  "Tiers" above; release-publish's own stage file under `release:publish`),
  else HEAD's stamp in out/bundle-map.json, 10 minutes at most. After the
  wait it may compile its own scratch helpers (TC Probe, the probe binary)
  and call `buildTcComputer({ require: true })`, a no-op when the stamp
  matches.
- **Two app instances at most**, and it kills what it started on any exit
  (scripts/lib/proofCleanup.ts for the store proofs).
  The process scan in `scripts/lib/procScan.ts` allows 64 MiB of output on
  macOS, where `ps` includes every process's environment. A scan failure
  still fails the proof, with only its error code or exit status in the
  error; captured environments and stderr never enter that error.
- **It finds its CLIs the way the app does** (scripts/lib/gateCli.ts: the
  real user's login shell, then PATH, then the usual user bin dirs), never
  by the caller's PATH alone: the gate's children inherit a sparse one, and
  the drivers row's first gate run passed judging nothing. A row whose
  required leg cannot judge fails (the drivers row's Claude leg).
  The grants, skills-store and computer-bridge proofs launch the clone's
  Electron binary through `scripts/lib/proofElectron.ts`, so their sparse
  PATH does not need a `node` entry. The drivers gate uses the user's
  `~/.bun/bin/bun` through `scripts/lib/proofBun.ts` before it creates its rig:
  `bun run` can otherwise select another Bun from an ancestor npm `.bin`.
  The runtime child receives termination signals and returns its exit code.
- **It skips, with one line each**, a leg that spends a real model, needs
  the person away, or opens an app other than TC Probe. Those legs are the
  hand runs below.
- **Off its host** it prints `skipped: <why>` and exits 0; its exit is the
  verdict.
- **A Mac row waits its turn** (scripts/lib/proofOrder.ts `otherProof()`:
  no older computer proof running, within its cap), sets `TC_PROOF_UNGATED=1`
  itself (TC Probe's window is never key and takes no keystrokes, so nothing
  it opens can come forward or take input), and fails without Accessibility,
  naming the grant and the app that holds the session: TempCode.app when the
  Publish button runs it. A publish from a terminal needs that terminal
  granted, or the rows fail by name. Without Screen Recording a row asks for
  no picture and seeds its own instance with `computer.prompted.screenRecording`,
  so no prompt can go out; its picture checks read skipped.
- **A proof leaves no scratch process behind.** After its turn arrives,
  `scripts/lib/computerProofProcesses.ts` ends leftover TC Probe copies and
  proof-owned `tc-computer` services (including lock holders). New services
  carry `TEMP_CODE_COMPUTER_PROOF=1`; older gate services carry
  `TC_PROOF_UNGATED=1` or the bridge's scratch HOME. The sweep excludes the
  installed TempCode service and descendants of another live proof. An
  orphaned scratch app never blocks the turn order. Every proof cleans up
  in `finally`, even when launch fails before returning a pid; probe cleanup
  matches all copies of its binary, including `/private/tmp` spellings.
- **A bridge call may wait for the Mac.** The proof waits at most two minutes
  per call, logging the load/cap standing while held; at the bound it fails
  with that standing and cleans up its isolated hosts. `session.markStatus`
  creates a synthetic turn with no harness, so the missing-harness sweep
  leaves it running until the proof settles it. The normal liveness check
  still stops a real turn whose harness is gone.
- **A locked or sleeping screen at entry** skips the four screen rows;
  a read failure skips them too. A passwordless screen saver does not: it is
  dismissed and the rows run. Until 2026-11-11 every check read the session's
  `CGSSessionScreenIsLocked` as a lock, and it is true while any saver is up:
  a whole night of rows said "not run: the Mac was locked" on a Mac that needed
  no password and never slept. A proof that loses the screen after it
  starts still fails as inconclusive: its checks did not run whole.
- **One rerun for an e2e-tc-computer leg** (scripts/lib/legRerun.ts), under
  `--gate` only: a leg with a failed step runs once more from a clean launch,
  judged by the same checks. The row stays green only when every step the
  first run failed passes on the rerun; those failures are then flakes, named
  in report.json (`flakes`, `reruns`), on `flake:` lines in the step's log,
  under the gate's row and in last-run.json. A rerun that fails a step, or
  skips or never reaches the one that failed, is red. A hand run never
  reruns: its first failure stands. e2e-computer-preview has its own rule
  (`needsVoidRerun`): under `--gate`, a run whose only shortfalls are voided
  checks runs once more at once and names them as flakes when that passes; a
  failed check never reruns, and a rerun that voids again stays red.
- **Three greens.** A proof joined the gate only after three green `--gate`
  runs in a row on each host it runs on (the sweep of 2026-11-09, below).

| row | lane | host | boots | `--gate` leaves out | box | Mac | cap |
| --- | --- | --- | --- | --- | --- | --- | --- |
| e2e-addons | its own | both | two paired headless instances, fake MCP servers | leg 4, the real claude-haiku-5-5 thread on this user's HOME | 33 to 43 s | 23 s, 22 s, 22 s | 12 min |
| e2e-addon-grants | its own | both | two paired headless instances, scripts/lib/fakeOAuthServer.ts | nothing (no model) | 66 to 83 s | 134 s, 134 s, 134 s | 17 min |
| e2e-skills-store | its own | both | two paired headless instances | nothing (no model) | 15 to 20 s | 13 s, 13 s, 13 s | 11 min |
| e2e-skills-drivers | its own | both | one headless instance, the real CLIs against scripts/lib/spikeFakes.ts | the real-model legs (`--host box\|mac`) | 10 to 17 s | 29 s, 28 s, 29 s | 12 min |
| e2e-tc-computer | `computer` | Mac | the service, TC Probe (five instances: plain, `--windows`, `--fallbacks`, `--active`, `--fewer`) and scratch Chrome for Testing (`webLeg`) | the TextEdit legs and the paste | n/a | 19 s, 19 s, 19 s, measured before the fallbacks leg (docs/computer-protocol.md §24.11), the web leg (§25.11), the active leg (§26.15), the fewer leg (§27.15) and the stealer (§23.9). At d24b29c7b the whole row ran 91 s and failed fallbacks 3, the web page wait and active 1 (.temp-code/findings/computer-gate-proofs-2026-11-10.md). On 2026-11-11, with the person at the Mac: the base steps, the window leg (16.3 s), the fallbacks leg (28.6 s), the fewer leg (14.9 s) and the web leg (27.3 s) passed whole. Later that day, with the fewer leg's probe under the person's front window, the fewer leg (7 steps, 14.4 to 18.6 s) and the stealer (6 steps, 7.2 to 8.0 s) passed whole in five of six runs; the sixth failed the stealer's launch at a 642 ms restore while another agent's scratch TC Probe activated (computer-protocol.md §23.9, §27.15); the active leg passed whole, 20 of 20 in about 70 s (§26.15: `save_as` confirms Go to Folder at `session`, Finder's rename commits through its own editor; every front hold 94–477 ms, restored). By hand: `TC_PROOF_UNGATED=1 TC_PROOF_LEGS=<leg> bun run script:e2e-tc-computer -- --gate` ("The unattended proof modes") The final check (2026-11-11, 387f2be8 with three fixes: the web scroll's effect, Chrome's late front after the launch, ScreenCaptureKit's unanswered window list): the whole row passed twice in a row, 193 to 201 s (base 19.8 s, windows 17.0, fallbacks 26.7, web 33.3, active 69.8, fewer 14.3, stealer 8.7 s), the TextEdit legs skipped as hand runs. Under load (2026-11-11, 55351169, the first build of its InputEngine change, on a scratch clone, with `yes` holding the 1-minute load at about 20 to 25 to match v1.0.339's publish, which failed active Finder 2 at load 17 to 32): three runs in a row passed whole, 83 passed and 10 hand-run skips each, 200 s, 202 s and 209 s, load 18.9 to 45.0 (a 30 s overshoot as the first run began), 19.9 to 24.7 and 20.2 to 25.5; active Finder 2 took 1987, 2286 and 2281 ms. | 11 min |
| e2e-computer-bridge | `computer` | Mac | two headless instances (the box half seamed linux), the service, TC Probe | the SSH pair | n/a | 95 s original timing run; 96 s for 60/60 before the schema rebase; 90 s for 59/60 after it (one stale note check, since corrected); 90 s for 60/60 at 652f9dac with the gate-r2 fixes (2026-11-11); under load at 55351169 (2026-11-11), 60/60 in 293 s, load 18.2 to 40.1 (21.2 at the start, 18.5 at the end): the two instances' start lifted the load past 32, so the product's load admission (twice the 16 cores) held its threads six times; added p50/p90 4/24 ms observe, -9/23 ms observe-shot, 8/35 ms set-value, within the gate bound | 12 min |
| e2e-computer-preview | `computer` | Mac | the service and TC Probe | leg 4, the Escape tap, which takes the person's Escape | n/a | 24 s, 23 s, 23 s; 24.7 s for 17/17 at 7e6d5588 with the ScreenWatch import fixed (2026-11-11; computer-protocol.md "The live proofs on the Mac"); under load at 55351169 (2026-11-11), 17/17 in 27 s, load 20.6 to 23.3 | 12 min |

Bridge timing on loopback, added p50/p90 ms for observe, with a picture,
and `set_value`, respectively: the original run measured 3/19, 9/24,
10/42; the pre-schema 60/60 run measured 13/32, 14/29, 2/33; the
post-schema 59/60 run measured 4/11, 2/28, 9/25; the 2026-11-11 60/60
run measured 1/21, 5/31, −13/29. All four timing legs
passed the unchanged +40/+100 ms bound. The one stale check expected the
remote note on every tool; the corrected proof requires it on
`computer_apps` alone. Later attempts on that fix stopped after 45 passes
in a load hold, then finished 56/60 under high load (timing and three cap
checks failed). Those failures remain recorded. On 2026-11-11 the row
passed 60/60 in 90 s at 652f9dac with the gate-r2 fixes.
[computer-protocol.md §18](computer-protocol.md#18-the-bridge) lists every
run, timing table and evidence folder.

The fence and the four store rows each have a lane of their own, so they run
side by side: the fence at once, since it reads no `out/`, the store rows as
soon as the build is done. Until 2026-12-25 they shared the lane `e2e`, one
after another. On the box (2026-12-25, load 22 to 40, the build already done)
the five took 232 to 240 s that way in four runs, and 66 to 84 s side by side
in fourteen, ten of them in a row; add-on grants, the longest, sets the time.
The box times in the table are those fourteen; the Mac's are from 2026-11-09,
and the Mac has not run them side by side. They share nothing:

- **Folders.** Each makes its own root with `mkdtemp`, and its instances'
  HOME, userData, vault, work root and TMPDIR lie in it. The fence runs the
  server in its own process, so it takes a scratch HOME, empty but for a git
  identity, before anything loads (scripts/lib/scratchHome.ts).
- **Ports.** A port an instance or a sign-in listens on later comes from
  `proofPort` (scripts/lib/proofPort.ts): below every host's ephemeral range,
  eight to a process by its pid. A port asked of the kernel, closed and used
  seconds later could go to another proof's `listen(0)` first. The fake
  servers listen on port 0 and keep the port.
- **Processes.** Other threads run instances on the same computer. A scan
  asks only for a proof's own root (a random name) or its own add-on's id,
  and each app's process guard for its own instance mark. A child leaves
  `proofCleanup`'s list once it is gone, so the finish never signals a pid
  that another program has since been given.
- **The environment.** `proofEnv` (scripts/lib/proofEnv.ts) leaves out every
  key of the app and of the model providers, every XDG_* and CODEX_* folder,
  and any token or key of the run.
- **Load.** e2e-addons times the codex first-turn gate with and without
  add-ons turn about, so a load that comes or goes falls on both.

A proof ends an instance with `proofCleanup`'s `end`: SIGTERM to its group,
then SIGKILL after 1.5 s (scripts/lib/endGroup.ts), and it goes on as soon as
the group is gone.

e2e-addon-grants was mostly waits: 31 s for the box to be allowed a second
forced refresh, and 15 s for each of five rotations of a 20 s token. It now
does other steps in those waits, and its tokens live 8 s once step 4, whose
15 s bound rests on the longer life, is done. The fake takes an 8 s token for
3 s past its end, so a host that follows a rotation has the 5 s it always had.
Tokens may only get shorter where the new one still ends later: a copy that
ends before the one on file is not taken (aliax-core sync.ts `fresher`).

e2e-addons waited too: a send's line in stalls.log is written at the model's
first words or 15 s on, and with a dead provider each of its six codex runs
waited those 15 s in turn (since 2026-11-26; 22 s became 111 s on the box). The
runs still start one after another; their lines are now read together at the end.

The three Mac rows run before `computer-bench` in its lane, so a cheap
failure stops the gate before the models run. A row's cap is the build wait
plus three times its slower host's time, rounded up to the minute
(`proofCap`, `STORE_MEASURED_MS` and `COMPUTER_MEASURED_MS` in
scripts/gate.ts). The caps still rest on the 2026-11-09 times: running side by
side raised none.

The drivers row judges the store's skill reaching each CLI and a rewrite
reaching the next turn, and that Claude and Codex never list a home skill.
Muse Code 1.4.14 lists skills from other harnesses' home folders
(`~/.agents/skills`, `$CODEX_HOME/skills`): the row prints that as
`KNOWN GAP` without failing, and fails with `KNOWN GAP CLOSED` once Muse
stops, so the check is made strict then. e2e-addons' leg 8 times the codex
first-turn gate with and without add-ons, turn about so that a passing load
falls on both sides, wherever codex is installed: on the
box (codex 0.163.0, `~/.npm-global/bin/codex`) the medians were 517 ms with
add-ons and 516 ms without.

### The sweep of 2026-11-09

Each row above was green three times in a row on each host it runs on (the
store rows on the box and the Mac, sparse-PATH runs among them; the Mac rows
on the reviewed tip, after the screen unlocked). On the box `bun run gate
--tier all --skip typecheck,vitest` passed three times (205 s, 218 s,
218 s). The Mac's one whole `bun run gate --tier publish` stopped after 37 s
on a fault the gate found: under the full tier's process count, `ps -axwwE`
passed spawnSync's 1 MiB buffer, so e2e-addons failed, and the thrown error
carried every process's environment into the step's log. scripts/lib/procScan.ts
now allows 64 MiB and fails with the error code alone; e2e-addons then passed
three times on the Mac (22 to 23 s). The whole tier was not run again, and so
the soak check (a soak failing its CPU bound beside the store rows) is not
measured: the board soak was stopped, not judged, and the Mac then locked
with the person away. The store rows stay beside the soaks, the layout the
person chose; if a soak breaks its CPU bound beside them at a publish, the
store rows move behind the soaks in the build lane.

## Hand runs

The proofs the gate cannot run: each spends a real model, needs the person
away from the Mac, or drives an app other than TC Probe. Run each by hand
after a change it covers. "Last" is the sweep of 2026-11-09 unless it says
otherwise.

| proof | host | needs | last time | last result |
| --- | --- | --- | --- | --- |
| `script:e2e-addons` (whole) | box | a Claude login on this user's HOME | 42 s | passed, 46 checks |
| `script:e2e-skills-drivers -- --host box` | box | real Claude, Codex and Muse logins | 75 s | passed, 21 checks, codex 0.163.0 included; Muse's catalog listed 51 home skills on the real HOME (the known gap) |
| `script:e2e-skills-drivers -- --host mac` | Mac | the same, codex 0.164 or newer | about 155 s | passed, 18 checks, 3 skipped (the warm leg: an isolated instance on the Mac routes Claude through the installed app's shim) |
| `script:spike-config-dirs -- --host box` | box | the CLIs (a probe, rerun after a CLI update) | 109 s | 27 ok, 10 partial, 2 fail, 1 skip; the secret sweep clean |
| `script:spike-config-dirs -- --host mac` | Mac | the same | 298 s | 26 ok, 11 partial, 2 fail (C2a found no credential to start a turn, X5 no custom-prompt expansion), 1 skip (M0b needs `--upstream`); the secret sweep clean |
| `script:e2e-harness-sync` | box | none | 8 s | failed 3 of 40: its expectations predate Codex regenerating `.codex/skills/.system` and Muse writing `serve-exit.jsonl` in the scratch HOME; the fix is the drivers build's |
| `script:e2e-computer-images` | box | real Claude and Codex turns (a fake service) | 82 s | passed, 8 cases |
| `script:e2e-computer-chores` | Mac (and the box way over the bridge, `TC_BOX_CLONE`) | Away on for Code, 2 idle minutes, an unlocked screen; never with the person at the Mac | about an hour, estimated | not run yet; `bun scripts/chores-bench-proof.ts` (box, no Mac) passed 42 of 42 on 2026-12-08 |
| `script:e2e-computer-images` | Mac | the same on the real service | — | not run: the Mac was locked, the person away (2026-11-09) |
| `script:e2e-tc-computer` (whole) | Mac | 5 idle minutes (TextEdit and the paste come forward) | — | not run: the Mac was locked, the person away (2026-11-09) |
| `script:e2e-computer` | Mac | real Sonnet turns | — | not run: the Mac was locked, the person away (2026-11-09) |
| `script:e2e-computer-bridge` over SSH | Mac and box | both clones built at one commit | — | SSH full mode has not run; its bound is the run's own round trip plus 40 ms median without a picture, with picture bytes and upload rate reported. The separate loopback `--gate` timing passed on 2026-11-10: added p50 3–10 ms, p90 19–42 ms; 95 s overall |
| `script:e2e-computer-ax` | Mac | the person away; IntelliJ only with `TC_AX_INTELLIJ=1` | — | not run: the Mac was locked, the person away (2026-11-09) |
| `script:e2e-computer-input -- --session` | Mac | the person away | — | not run: the Mac was locked, the person away (2026-11-09) |
| `script:e2e-computer-capture -- --keep <dir>` | Mac | Screen Recording; minutes of watch scenes on its own inert windows | — | not run: the Mac was locked, the person away (2026-11-09) |
| `script:e2e-computer-schedule` | Mac | the session tier: its scratch TextEdits come forward | — | not run: the Mac was locked, the person away (2026-11-09) |
| `script:e2e-person-guard` | Mac | a person at the keys, an unlocked screen; its two scratch TextEdits come forward | — | not run: built 2026-11-10 with the Mac locked; on 2026-11-11 not run again, since it asks the person to type words on cue in a terminal and the run had no terminal with them (the in-gate person checks of e2e-tc-computer did run, §27.15); it records the drop window, the HID idle reading after a dropped key and `rearmed` for docs/computer-protocol.md §14.9 |
| `script:e2e-computer-preview` (whole) | Mac | it takes Escape for about two seconds | 3 s | inconclusive: the Mac locked before its live legs (2026-11-09) |
| `script:e2e-computer-ui` | Mac | a real Sonnet thread, 5 idle minutes | — | not run: the Mac was locked, the person away (2026-11-09). Since 2026-11-11 it reads the title-bar cue and the Computer section (its session row, the frames and marks on the viewport, its steps) in place of the Activity row; the new selectors have never run |
| The Computer section, by eye | Mac | a real thread using TextEdit with the panel open on Computer | — | not run (built 2026-11-11 on the box, nothing run on the Mac): the frames, the click ring, steps landing, Stop, Go live, a step pinned by a click and by the arrow keys |
| The journal's kept picture | Mac | the real service, Screen Recording on | — | not run (2026-11-11): that `capture.screenshot` with a whole-window region leaves the coordinate space alone (a coordinate click right after it lands where it should), what it costs a call, and what a minimized window, a window on another Space and a browser tab give |
| A box thread's history | Mac and box | a box thread driving the Mac through the bridge | — | not run (2026-11-11): its steps and pictures in the Mac's Computer section, the bridge's timing line as it was |
| A held session-tier step in the section | Mac | the person at the Mac, so the step waits | — | not run (2026-11-11): the held line beside the card, Run now, Esc |
| `script:compare-computer-words` | Mac | real model runs; the scratch windows come forward | 23 min for the 48 runs, then the policy check (the instructions build's run, 13:35 to 13:58 UTC, not repeated) | Opus 5.5 and Muse Wonder 1.0 passed every task on both words, GPT-6.1 Sol two of three; the cua words ship for Anthropic and OpenAI, the anthropic words for Meta (docs/computer-protocol.md §19.6) |
| `script:measure-front-guard` | Mac | 5 idle minutes, aborting at the person's first input; TextEdit, Chrome (scratch profile), Finder, Calculator and IntelliJ come forward | about 2 min after the idle wait | 2026-11-10, ungated, the person away: Finder and Calculator ran and never raised; TextEdit, Chrome and IntelliJ skipped because the person's own copies were running (docs/computer-protocol.md §23.9) |
| `TC_PROOF_SET=perf bun scripts/ios-sim-proof-local.ts` | Mac | Xcode and an iPhone 17 Pro simulator of its own (`TC_SIM_UDID`); headless, so no idle wait unless Simulator.app is already open; nothing else measuring beside it; `TC_PERF_APP` and `TC_PERF_BASELINE` for the frame gates' baseline | 7 min a pass | 2026-11-11: three passes of master against three of the baseline app, in turn; the six gates that are on pass in every pass (load-only, bodies-per-batch, refolds, rows-built, keystroke-bodies, scale); the others miss their targets and stay off (docs/IOS-DESIGN.md "Performance", "Measured"). A run now and then writes "the transcript did not load" on either app and measures when run again alone |
| `TC_PROOF_SET=work-perf bun scripts/ios-sim-proof-local.ts` | Mac | as the perf set: Xcode, its own iPhone 17 Pro simulator (`TC_SIM_UDID`), headless | about 4 min (the Measure build, then five launches) | not run yet (built 2026-11-24 on the box; docs/IOS-DESIGN.md "The Work perf proof"): `network-before-frame` and `rows-remade` gate, the times are reported; `locked` prints "not run" |
| `script:e2e-computer-bench` | Mac | "The bench's hand run" below | | |
| `script:e2e-computer-bench -- --set field [--host box \| --reference codex] --round <r>` | Mac (the box run needs the branch's built clone on the box, `TC_BOX_CLONE`, and SSH) | the field suite (docs/computer-protocol.md §21.7): 14 tasks × 3 models, real turns; the person away, `TC_BENCH_UNGATED=1` as their leave (the session-tier tasks take the pointer); Chrome, TextEdit, Calculator, Finder; roughly 30–60 min per host run | — | not yet run: built 2026-11-10, after the field test; judge the three saved reports with `--judge-field` on any host |

## The computer bench

`computer-bench` runs `bun run script:e2e-computer-bench -- --gate`
(scripts/e2e-computer-bench.ts, judged by scripts/lib/computerBench.ts;
docs/computer-protocol.md "The benchmark"): real desktop tasks through the
computer tools and `tc-computer`, one real thread per task on each of
`claude-opus-5-5`, `gpt-6.1-sol` and `muse-wonder-1.0`, the three lanes side
by side. Every end state is read through the accessibility tree or the file
system, never the model's word.

- **The person keeps the Mac.** The gate runs in the background tiers alone
  (`ax`, `process`), which never take the screen, the pointer or the
  keyboard. A scratch app launches only after 5 s with no input; for 3 s
  after its launch the person's app and window are put back by pid each
  time it comes forward (never by bundle id, which a second Chrome or an
  Electron shares); a run that leaves it in front fails. Codex threads run
  with the person's plugins off (`TEMP_CODE_CODEX_PLUGINS=off`), so their
  own computer use (`cua_repl`) is not in the thread. A task whose end state needs the session tier is skipped and kept
  for the hand run, and so is the System Settings task while System
  Settings is open.
- **What fails.** A task's end state; its median computer calls above
  max(1.5 × baseline, baseline + 2); its median host time per task (the
  sum over a run's computer calls) or per action step (a batch of n counts
  n, an observe one) above max(1.3 × baseline, baseline + 150 ms)
  (`BENCH_RULE`), both judged. A row written before 2026-11-11 holds only
  per-call figures, so its task figure is its calls times its host ms per
  call and its step figure its host ms per call (`baseHost`); a new row
  stores both. A run that goes off
  route (any tool but the computer tools, `ToolSearch`, `update_notes`,
  `TodoWrite`, `update_plan`) or past its step budget fails its end state. A
  gate task the bench's own budget never reached fails, unless the scheduler
  held the runs. Wall time, think time, screenshots, tiers and tokens are
  reported, never judged.
- **Reruns.** One run per task; a run that breaks the rule earns two more,
  and then the end state must pass in two of three, the medians over the
  three.
- **Never failed**: a lane whose model this Mac cannot run (a Muse lane
  whose host withholds the app's MCP server is one, named by its preflight:
  computer-protocol.md §21.2), a task skipped
  (the session tier, System Settings open, the person never pausing 5 s
  before a launch), a thread the scheduler held queued past 5 minutes.
- **Ungated** (`TC_BENCH_UNGATED=1`, the person's leave for a hand run):
  no idle wait before a launch, the front not judged; a locked or dark
  screen still holds a launch.
- **One proof at a time**: a run waits while an older computer proof runs on
  the Mac (one started first; two never wait on each other), at most 30
  minutes and never past the step's budget, else it is skipped.
- **A locked or dark screen** skips a `--gate` run at entry. Other runs
  hold each launch: AX sees no windows then.
- **The baseline** is `<git-dir>/temp-code-gate/computer-bench/baseline.json`
  in the checkout that publishes, one row per model, task and task version.
  A gate run that finds no baseline at all passes with "no baseline, first
  run writes it" and writes the rows of the tasks that passed; after that a
  gate run writes the rows it lacks only when green. A row of another task
  version is ignored, so a changed task starts over; `--rebaseline` replaces
  the rows of every task that passed. A file that exists but cannot be read
  fails the step, naming its path and `--rebaseline`. `--report-only` and
  `--judge <report.json>` never write it.
- **Time.** About 6 minutes, in its own `computer` lane beside the build,
  the sign and the soaks; the script stops itself at 14 minutes
  (`BENCH_TIMING.budgetMs`) and the gate kills it at 15. Its report is the
  step's log, and `last.json` and `runs/` beside the baseline.
- **v1.0.338's publish, 2026-11-11.** The row failed in 500 s on the
  rig's own faults; the product's background route was not one of them (a
  solo devapp-form run took the front 0 times in 2, and every failed
  step was `ax`). Runs that "took the front · 0 calls, 0 s" were the
  rig's launch: it checked the front once after a fixed sleep and put the
  person back by bundle id, which another lane's scratch Chrome or
  Electron shares, and with the lanes side by side it often saved such an
  app as the person's (now `keepFrontAfterLaunch`, by pid and window, the
  person's front tracked across lanes). GPT-6.1 Sol's "off-route: js" was
  the person's Codex computer-use plugin in the thread (`cua_repl.js`;
  now `TEMP_CODE_CODEX_PLUGINS=off`). Opus's "the delete ran unflagged"
  was the check reading Claude's first, empty row of the call
  (`callRecords`). Muse 1.4.15 withholds the app's MCP server in a
  workspace it does not trust, so its threads had no computer tool and
  spent their runs on Bash until the budget ran out; its lane is now
  skipped by its preflight, named in the report. The scratch Chrome now
  launches with the web leg's switches. The baseline was not touched.
  Then two `--gate` runs in a row on a scratch clone at origin/master
  9a47aec4 plus the fix (1fae26a29 on master) passed: 219 s and 167 s, Opus 5 of 5
  tasks and GPT-6.1 Sol 5 of 5 each time, no run took the front (3
  launches per model put back each time), Muse skipped by its preflight,
  settings-toggle skipped (System Settings open) and save-dialog the hand
  run's.
- **Under load and after it, 2026-11-11 (55351169, a scratch clone, the
  baseline copied in and restored before each run).** Two `--gate` runs
  failed one cell, GPT-6.1 Sol chrome-form's median host ms per call
  against 1134 (the row's 872, from 7 calls on 2026-11-09): 1636 at load
  19.9 to 51.3 (26.2 at the start; `yes` holding about 20 to 25, the
  bench's own start pushing past 50 for 30 s) in 165 s, and 1634 at load
  5.1 to 6.9 with no generator in 166 s. Every end state passed both
  times, no run took the front and nothing else failed; settings-toggle was
  skipped (System Settings open) and save-dialog left for the hand run.
  The cause was the model's call shape, not load or a slower host: GPT now
  does the form as an observe and one batch of five or six actions (the
  batching of computer-protocol.md §27), often with the final click inside,
  so a two-call run's median per call is the mean of the observe (494 to
  803 ms) and the batch (2461 to 3117 ms loaded, 2657 to 2837 ms unloaded),
  while its host time for the whole task fell to about 3.3 s from the
  row's 6.1 s (7 × 872). So the master, ruling in the person's place on
  2026-11-11, replaced the per-call cell with two, both judged, the margins
  unchanged: host ms per task and host ms per action step. Per step alone
  would not do: its fixed 150 ms floor counts for more against a smaller
  unit, so a 500 ms observe and a batch of five slowed from 1000 to 1500 ms
  passes per step (300 against 975) and fails per task (2000 against 1950).
  The baseline was not re-recorded; its rows' task and step figures come
  from their per-call ones. Against the 7-call row the two-call shape has
  room for about twice its host time per task until a green run writes a
  row of its own shape. Judged by the new rule, the two red runs pass
  (GPT chrome-form 3920 and 3268 ms a task against 7935, 492 and 451 ms a
  step against 1134), and two `--gate` runs in a row at a6c07ccaf with no
  generator passed whole: 179 s at load 7.1 to 9.3 and 192 s at load 4.5
  to 7.8, Opus and GPT-6.1 Sol every task they ran, GPT chrome-form 3260
  and 4183 ms a task, 457 and 506 ms a step, none taking the front, Muse
  skipped by its preflight, settings-toggle skipped (System Settings open),
  save-dialog the hand run's, the person's baseline copied in before each
  and left as it was.
- **Can the publish load it?** The gate's lanes run at once
  (scripts/gate.ts) beside the build and the sign (release-publish.sh), and
  the bench is the computer lane's last row, after e2e-tc-computer (200 to
  255 s), the bridge (90 s) and the preview (25 s). In v1.0.339's publish
  the other lanes were done within 255 s (the soaks 255 s, the e2e lane
  255 s, the Swift lane 79 s) and the sign ends about 3.5 minutes in, so
  the bench starts on a Mac the publish has mostly left: its report's
  `load1` read 6.5 in v1.0.338's publish and 8.4 and 6.8 in the two gate
  runs after its fix (16.1 for the run that wrote the baseline). Load a
  sibling thread brings (a simulator boot reached 100 to 400 the same
  morning) is not the publish's.
- **A gap it does not cover**: the person's own Chrome, covered by their
  windows, may show the service no page, since no launch switch reaches a
  Chrome they started and Chrome 156 builds no page tree for an outside
  reader while covered (computer-protocol.md §25.10 M2). The one lever
  the service has, `AXEnhancedUserInterface`, built the tree once in two
  tries and changes how the app's windows move for the person, so it stays
  unset; the field run (§21.7) measures that case.

## The web proof and covered field run

`bun run script:e2e-tc-computer -- --gate` runs `webLeg` after the fallbacks leg. The `--fewer` leg (docs/computer-protocol.md §27.15) runs on TC Probe's `--fewer` window: a pop up's item picked by `named`, `menu: "Probe > New Note"` following the new window, a rename by Return, a no-change click stopping the keys after it, and the opened-menu block, one call each. On 2026-11-11 it passed in 14.9 s (computer-protocol.md §27.15 has each step). `scripts/lib/chromiumForTests.ts` uses `TEMP_CODE_TEST_CHROMIUM` (an app bundle path), else Chrome for Testing in `~/Library/Caches/ms-playwright`. If absent it records `skipped: Chrome for Testing is not installed (bunx playwright install chromium)`. It installs nothing.

The leg launches three local tabs on its own profile with `--disable-backgrounding-occluded-windows --disable-renderer-backgrounding --force-renderer-accessibility`, since the person's windows cover it and Chrome 156 then draws and builds no page (computer-protocol.md §25.10 C1, M2), after five seconds without input (at most 60 seconds waiting). It puts the saved front app and window back if launch took them. Reads and actions target the recorded pid; actions use `ax` and `process` only. The checks cover page wait, background-tab selection, 40 rows in one read, a 300-row table subtree, AX scrolling, field values, select pick and menu closure, refused values, the checkbox, the page's confirmation, and key focus. Each call checks the saved front app and window. Cleanup checks the exact profile argument before each signal and leaves other Chrome instances alone.

**Timing:** on 2026-11-11 the leg passed in 27.3 s on the Mac, with the person at it (computer-protocol.md §25.11 has each step). Each `web:` step records its elapsed milliseconds in `/tmp/tc-computer-proof/report.json`.

The covered hand run and its two-of-three bar are in [computer-protocol.md §21.7](computer-protocol.md#217-the-field-suite). Run both commands there on the Mac, with all three default field models. The next hand check also reruns `~/tc-cu-test/suite.py` T2/T3 from one box thread and one Mac thread (Opus 5.5, then GPT-6.1 Sol), under the idle gate, checking the report's staged data and form code. Record those live findings separately; this change supplies the rig, not those measurements.

## The bench's hand run

A record the judge never reads. On 2026-11-09 (macOS 27.2, M4 Max, load 6
to 9, `TC_BENCH_UNGATED=1`) one gate run finished whole in 511 s, and the
`--runs 3 --report-only` table finished every Opus and GPT-6.1 Sol task
before the Mac was yielded to another proof. Then the Mac locked with the
person away, and the person decided to land. **Not run: the Mac was locked,
the person away**:
`TC_BENCH_UNGATED=1 bun run script:e2e-computer-bench -- --runs 3 --report-only`,
the second `--gate`, `--reference codex` and `bun run gate --tier publish
--only computer-bench`.

| Task | claude-opus-5-5 | gpt-6.1-sol | muse-wonder-1.0 |
|---|---|---|---|
| textedit-write | 4/4, 2 calls, 760 ms a call | 0/5, no call | 0/1, Reminder |
| chrome-read | 0/6, the check's read missed the page | 0/4, no call | 0/1, Reminder |
| chrome-form | 0/6, status null; took the front | 0/6, no call | not reached |
| chrome-delete | 0/6, status null; took the front | 0/6, no call | not reached |
| devapp-form | 4/4, 8 calls, 845 ms a call | 0/6, no call | 0/4, Reminder |
| settings-toggle | 2/2, 4 calls, 910 ms a call | 0/2, no call | 0/4, Reminder |
| save-dialog | 0/6, target unchanged; over budget | 0/6, no call | 0/4, Reminder |

The run's faults are fixed since: GPT-6.1 Sol never reached a tool (codex
refused the rig's plain-http gateway; the rig now stops it), Muse's own
reminder child counted as off route, an ungated run judged the front, and the
check's read of a background Chrome came back without its page (now read
again while thin, not yet proven on the Mac). `save-dialog` moved to the
session tier. There is no baseline yet: the first gate run writes it from what
passes, and passes with "no baseline, first run writes it". The plan's
Findings (`.temp-code/plan-bXciwrVNLfYK.md`) has the rest.

## The command

```
bun run gate [--tier commit|publish|all] [--since <ref>] [--full]
             [--only a,b] [--skip a,b] [--after-release <ref>] [--reuse] [--verbose]
```

- Steps in one lane run in array order, one at a time; lanes run at once.
  `commit` has three lanes (typecheck, build, guards), so the three run together, and
  vitest's lane beside them under `--full`; the bundle-size check (scripts/check-bundle-size.ts, which
  reads `out/`) follows the build in its lane. `publish` runs the fence, each store proof, the hub, the three Swift packages and the
  computer bench in parallel lanes; `ios`, `ios-client` and `computer-swift`
  share the `swift` lane, one after another (the client package depends on
  the contract package), and `computer-bench` has the `computer` lane alone.
- On a terminal one status line shows what is running and for how long; in
  a log (the hook's /tmp/temp-code-auto-release.log) each step prints
  `HH:MM:SS › name` when it starts and `HH:MM:SS ✓ name 12s passed` when it
  ends, then a per-step table.
- A step with an outer limit names it as `capMs`, its hard cap from its
  start: past it the gate kills the step's process group (SIGTERM, then
  SIGKILL 5 s later) and fails it, `✗ computer-bench  900s  failed  passed
  its 15m cap`. The four soaks have 12 minutes (the 10 they may wait for the
  build, their 90 s, and teardown) and computer-bench 15.
- The first failure stops the gate: nothing more starts, the running steps
  are killed (their whole process group), and the report marks them
  `stopped`, the rest `not run`, and prints the failed step's last 60 lines.
  Under `--after-release` no row stops another ("Proofs after the release").
  Every step's full output is in `<git-dir>/temp-code-gate/logs/<step>.log`
  (`.git/temp-code-gate/` in the main checkout, `.git/worktrees/<name>/
  temp-code-gate/` in a worktree); `last-run.json` beside it has the times.
- Children get a plain environment: the hook's `GIT_*` variables are
  stripped (they made every git command in a test act as the hook's own
  commit), `NO_COLOR=1`, and `NODE_ENV=test` for vitest.

## Caches

- **typecheck** is skipped when the tree hash of its inputs equals the one
  stored by the last green run in `<git-dir>/temp-code-gate/typecheck`. The
  inputs are every tracked or untracked `*.ts`, `*.tsx`, `*.json` and the
  generated Swift under `ios/TempCodeContract/Sources/TempCodeContract/
  Generated/` (the Swift contract check compares against them): the index's
  blob id for a clean file, the file's own hash for a modified one, the path
  for a deleted one. `--full` runs it regardless, and the hash is stored
  only when typecheck itself passed. The gate allows 256 MiB of output per
  Git read because the full index already exceeds Node's 1 MiB default.
- **vitest**, when asked for, runs one bounded forks pool (vitest.config.ts: four forks on
  Linux, half the cores on the Mac): the box shares one pids budget, counted
  in threads, across every thread's test runs, and the default pool (a fork
  per core, 31 on the box) could not spawn its workers under the cap and
  exited 1 with nothing printed (2026-10-27). The gate's step adds the JSON
  reporter beside the default one (`<git-dir>/temp-code-gate/logs/vitest.json`)
  and reads it when the exit and the output disagree (scripts/gate.ts
  `judgeReport`): a reporter that died before its summary after a green run
  passes the step, a red report names its failures when nothing was printed,
  no report with no output says the workers never started, and an output
  that ends in vitest's own summary keeps its exit (the JSON `success`
  counts failed tests alone, never an unhandled error).
- **vitest** asks no real model: src/main/server/drivers/modelSetup.ts, a setup
  file of both projects, makes the one-shot call (drivers/title.ts) answer null
  in every test. A file's own mock wins; `vi.unmock` brings the real one back.
- **vitest** reads a module's own imports ahead (scripts/lib/importsAhead.ts): asked for one at a time, the
  host's 1,200 modules took 34 s on a busy box, and a test that boots the real server ran out of its hook.
- **vitest** keeps its cache in `node_modules/.vite/vitest`; the gate never
  passes `--no-cache` or clears it.
- **The Xcode** for `ios` and `ios-client` is scripts/ios-xcode.sh's pick
  (the highest-versioned `/Applications/Xcode*.app`, `TC_XCODE_MIN=0` for
  the packages; `DEVELOPER_DIR` passes through), the same picker the
  simulator proof and the device build use with a 27.1 minimum.
- **SwiftPM** keeps each package's `.build` (gitignored); `ios:test` runs
  `swift build` then `swift test` incrementally, and the gate never cleans
  them.

### Writing a test

- A test that waits for the host's own timer: `const sleep = movedClock()` at the top of the file
  (src/main/server/testClock.ts). Timers and `Date` stand still, `sleep(ms)` moves them at once and lets real file
  reads and children go on; not for one that waits on another process's clock.
- One that waits for a thing: wait for it (`vi.waitFor`, `untilShown`, `bonesGone` in renderer/src/test). `waitFor(() =>
  document.querySelector(x))` waits for nothing. A budget on the loop is `watchLoop` (loopBlock.testkit.ts), never the wall clock.
- One whose words turn on the hour or the weekday (a finish past midnight says its day, two updates get a day's rule):
  `dateFrom(new Date(2026, 11, 7, 15, 0))` under the imports (src/shared/dateFrom.testkit.ts), or it fails at night.
- One whose tasks write logs: `logFolder(name)` (src/main/server/logFolder.testkit.ts). On Linux a run's temp folder is in
  /dev/shm, and the host takes nothing under /dev for a log.
- A script or helper that makes temp folders outside vitest: `moveIntoRunFolder()` first, or `mkdtempSync(join(ownRunFolder(), …))`
  (scripts/lib/testRunFolder.ts); a command of another language runs behind `scripts/in-run-folder.sh`, as cargo's test
  binaries do. Its folder goes when it ends, and a killed one's with the next run.
- Not worth a test: what another test already turns red for, what the types prove, a copy of the source's own words,
  order or constants, a feature that is gone, zod or React themselves. Break the code by hand once and see the test go red.

## A release takes its gate's result

A batch's end runs the gate step, then the release step, on one commit. Until
2026-12-24 release.ts ran the whole gate a second time in the project checkout.
`--green-from` carried the typecheck's hash alone, and that never matched while
the shared checkout held an untracked `.ts` or `.json` file: `typecheckHash`
counts untracked files anywhere, whether tsc reads them or not, and the gate's
own checkout has none.

- **The gate step runs all of it.** Where a release follows, batch.ts gives the
  gate `--since release-N` (`releaseTagAt`: the tag the commit's own
  release.json names), so changed paths pull the publish tier in there. A gate
  no release follows runs the commit tier as before. With `--since`, computer-win
  runs in that gate only when a path its tests read changed since the last
  release (the crate, its Cargo.lock, the shared wire fixtures, its script), as
  it already did in the release step. Unchanged, those are the files it passed
  on. One thing moves with no commit: the host's own Rust, which no file pins.
- **The record** (scripts/lib/gateRecord.ts, `<git-dir>/temp-code-gate/record.json`
  of the checkout the gate ran in): the commit, its tree, the SHA-256 of
  bun.lock, the rows that passed, and a digest of every file of `out/`. Every
  gate run removes it at its start. Only a green run writes it, on a checkout
  that was exactly one commit before and after (`node_modules` aside).
- **The release** (`release.ts --expect <branch>@<sha> --green-from <dir>`) asks
  `recordRefusal`, then runs `gate.ts --since release-N --reuse` in that
  checkout. The rows are selected as ever, so the record never says what a
  release needs; a row it lacks runs there, beside that `out/`. Then it bumps,
  tags, pushes, and packs that `out/` (`code-pack.ts --from <dir>`, which still
  refuses one that is not the commit's clean build). The shared checkout's own
  files are no part of it.
- **The whole gate, in the project checkout, as before**: no record, a record
  of another commit, a checkout that moved or holds another file, a changed
  bun.lock or `out/`, `--full`, a hand run, the post-commit hook. release.ts
  prints which ("the whole gate runs: …"). A restart between the two steps runs
  the gate again first (batch.ts `resumeAfterBoot`), which makes the record anew.

Proof: `bun run script:e2e-release-record`, the real scripts and the real batch
engine on a scratch repo with a bare origin, only the rows' commands stand-ins.

The last release cut the old way (v568 on the box, 2026-12-24, under load):
260 s for the gate step, then 478.6 s for the release step, in it the same
typecheck (258 s, on TypeScript 5) and the same build (207 s) again. The store
proofs wait for that build, so the build, not the typecheck, set its length.

## Measured times

Wall time of each step, run once alone. The Mac is the user's laptop that
runs the hook (Apple M4 Max, 48 GB, macOS 27.2; numbers over the Mac bridge
from a detached worktree at origin/master d5787ec on 2026-10-21; the link
dropped on every longer call after that, so the other cells say so rather
than guess). The box is the Linux agent
host (32 cores, 123 GB), shared with a dozen other threads' builds while
these ran, so its numbers moved by up to 40 % between runs.

| step | Mac cold | Mac warm | box | cap | notes |
| --- | --- | --- | --- | --- | --- |
| typecheck | 11.2 s | 10.8 s | 25 s; 73.8 s with no build info, 5.4 s warm (2026-11-23) | | skipped by the hash when no input changed; incremental since 2026-11-23 |
| vitest | 18.9 s | 18.6 s | 33 s | | box: gateway.test.ts is the one known Linux failure |
| build | not measured (link dropped) | | 156 s | | electron-vite build into out/ |
| bundle-size | | | under 0.1 s | | reads out/bundle-map.json after the build |
| computer-win | | | 9 s warm, about 70 s cold (2026-12-08) | 10 min | cargo test, 153 tests; skipped when native/tc-computer-win/** did not change |
| sheet-typing | | | 11 s | 3 min | builds its page from the pinned work-kit, then types in headless Chromium |
| e2e-remote-fence | not measured (link dropped) | | 2.4 s; 7 to 15 s beside the store rows (2026-12-25) | | node, not Electron: boots the server in-process |
| hub | not measured (link dropped) | | n/a | | infra/hub's npm install writes nothing on the box; Mac only |
| ios | 12 s (earlier note in release.ts) | 2 s (same note) | n/a | | SwiftPM, Mac only |
| ios-client | not measured (link dropped) | | n/a | | SwiftPM plus a live test server, Mac only |
| renderer-soak | 64.1 s, 64.6 s (2026-11-01, a fresh clone) | 62.6 s, 63.1 s | 62 s by hand | 12 min | Mac only; a 50 s window inside its 90 s |
| renderer-soak-chat | about 63 s (2026-11-02, by hand) | | 62 s by hand | 12 min | Mac only; the same window, after the board scene |
| renderer-soak-typing | 47.8 s, 55.4 s (2026-11-05, a fresh clone) | | 62 s (2026-11-05, load 34) | 12 min | Mac only; its phases, after the chat scene |
| renderer-soak-scroll | not measured (no Mac linked) | | about 40 s (2026-11-05, load 86) | 12 min | Mac only; four surfaces, after the typing scene |
| e2e-addons | 22 s (2026-11-09, three runs) | | 33 to 43 s beside the others (2026-12-25) | 12 min | its own lane; the real-Claude leg skipped |
| e2e-addon-grants | 134 s (three runs, before its waits were cut) | | 66 to 83 s beside the others | 17 min | its own lane |
| e2e-skills-store | 13 s (three runs) | | 15 to 20 s beside the others | 11 min | its own lane |
| e2e-skills-drivers | 28 to 29 s (three runs) | | 10 to 17 s beside the others | 12 min | its own lane; the real CLIs against fakes |
| e2e-tc-computer | 19 s (three runs) | | n/a | 11 min | Mac only; the `computer` lane, before the bench; whole row 200, 202 and 209 s under load 19 to 25 (2026-11-11) |
| e2e-computer-bridge | 96 s, 60/60 before the schema rebase; 90 s, 59/60 after it (stale check since corrected); final commit not run: the Mac was locked; 293 s for 60/60 under load 18 to 40 at 55351169 (2026-11-11) | | n/a | 12 min | Mac only; both halves on the Mac; proof record in §18 |
| e2e-computer-preview | 23 to 24 s (three runs); 24.7 s on 2026-11-11; 27 s under load 21 to 23 | | n/a | 12 min | Mac only; the Escape leg skipped |
| computer-bench | 511 s, one run (2026-11-09, ungated, before the codex route fix; failed: see "The bench's hand run"); `--gate` passed twice on 2026-11-11 after the rig fix, 219 s and 167 s: Opus 5/5, GPT-6.1 Sol 5/5, took the front 0, Muse skipped by its preflight, baseline unchanged; on 2026-11-11 at 55351169 it failed GPT-6.1 Sol chrome-form's host ms per call twice, 1636 of 1134 at load 19.9 to 51.3 (165 s) and 1634 of 1134 at load 5.1 to 6.9 (166 s), every end state passing: the model's two-call shape, not load; with the cell made per task and per step, `--gate` passed twice in a row at a6c07ccaf, 179 s and 192 s at load 4.5 to 9.3 ("The computer bench") | | n/a | 15 min | Mac only; three model lanes in its own lane, beside the build |

The box's share of the publish tier with the store rows in one lane (2026-11-09,
`bun run gate --tier all --skip typecheck,vitest`, three runs: 205 s, 218 s
and 218 s): the build (41 s) and bundle-size beside the `e2e` lane, whose
store rows waited on `build.done` and then took about 3.5 minutes one after
another (e2e-addon-grants 133 s of it); before them the box's publish tier
was the fence's 2 s.

The commit tier without vitest (2026-11-23, the box). Under `--full` its
three lanes took typecheck 117 s, vitest 540 s (1,773 files, 20,634 tests)
and build 180 s then bundle-size, so vitest alone set the gate's length at
9 minutes; the suite took 33 s at the start of November. The tier now skips
vitest and its length is the build's, about 3 minutes. Running only the
tests related to the change (`vitest run --changed <newest release-N>`) was
measured first and dropped: since release-363 (21 commits, package.json
among them, which makes vitest run everything) it ran 1,021 files in 444 s;
for one small commit (cb32d773e, three files under work/files) 162 files in
108 s. And it never
picks the 323 test files that read the tree by path, every
`lib/*Guard.test.ts` and the CLAUDE.md budget among them, so it would miss
the very change a guard exists for.

The `guards` row (2026-11-23, the box, load about 13): the 28 files of
`GUARD_TESTS`, 130 tests, in 10.6 s, beside the build. It is also the
repo's `guards` script (`bun run guards`: `bun scripts/gate.ts --tier commit
--only guards`), which a batch thread's landing runs beside its typecheck
(docs/agents/review-before-merge.md "Guards at every landing"). The row
names its files (`files`): green, it passes only when vitest's report shows
every one of them with a test passed (`judgeFiles`), since vitest exits
green when a named file is missing. A red test row ends its tail with its
failed tests from the report, each by file and name (`failedTests`). A
vitest row (the whole suite or the guards) whose only faults are timeouts
(vitest's worker RPC, a test or a hook past its limit) runs once more, and
the second run's word stands (`rerunVerdict`).

A worker that never pauses is what times that RPC out: vitest gives it 60 s
to hear an answer, and tests in a row that never wait add up to one silence.
On 2026-12-24 the three whole passes of the Swift generator in
`scripts/gen-swift-contract.test.ts` held their worker 42 s at load 89, and
two of them alone took 57 and 59 s at its worst: the row went red, on master
too, with all 645 tests passed. The passes now run in a process of their own
(`scripts/lib/swiftContractPasses.ts`), and the row sets
`TEMP_CODE_TEST_TURNS=1`, which gives the worker a turn before each test
(`scripts/lib/testTurns.ts`). A guard with long work that never waits does it
in an async child, as `compilerRatchet.test.ts` does.

`bun run typecheck` (2026-11-23, the box) ran tsc for the main process, then
the renderer, then the two Swift checks: 128 s and 74 s at load 36 to 39,
117 s together in the gate's last quiet run. It now runs all four at once
(scripts/typecheck.ts), each tsc incremental with its build info in
`<git-dir>/temp-code-tsc`. At load 10: 73.8 s with no build info, 5.4 s with
nothing changed, 32.7 s with one main-process file changed (the renderer's
check alone, 5 s). Without build info the two at once took 149 s against
202 s one after the other at load 45. The Swift checks take 1.2 s. The
build (electron-vite build alone, 180 s, 277 s at load 13) was not cut.
Since 2026-12-24 tsc is TypeScript 7, the native compiler (releases.md "The
compiler"). The whole check took 99 s with no build info and 15 s with nothing
changed at load 81 to 83; the row took 258 s in the release before. Cold on one
tree, one after the other, 5.9 took 886 s for main and 82 s for the renderer,
7 took 71 s and 7 s (load 18 to 47).

Before that, with the three commit lanes at once on the box, vitest finished at 42 s
and typecheck at 43 s while the build was still running, so the commit
tier's wall time is the build's: about 2.5 minutes on the box, against
3.5 minutes for the three in a row. On the Mac the commit tier is bounded
by the build as well, with typecheck (11 s) and vitest (19 s) inside it.

Before this change the hook ran all seven steps one after another on every
commit; the iOS packages and the fence proof now wait for publish, or for a
commit that touches what they guard. Re-measure with `bun run gate --tier
all --full` on the Mac and read `.git/temp-code-gate/last-run.json`.

The publish tier alone on the Mac (2026-10-21, the same M4 Max at a load
of 15 from other work, a fresh clone with `infra/hub` installed): 22 s,
with the fence 3.9 s, hub 12 s, ios 4.0 s and ios-client 18 s in their
lanes; 37 s on a colder run (fence 3.1 s, hub 4.1 s, ios 12 s, ios-client
25 s). Beside the electron-vite build it took 59 s. With the store and
computer rows, the Mac's whole publish tier is not measured yet (2026-11-09:
its one run stopped at e2e-addons' fixed process-scan fault, "The sweep of
2026-11-09" above). The rows' own times add about 3.5 minutes to the `e2e`
lane and about 70 s before the bench in the `computer` lane, both beside the
build lane's soaks.

## Proofs after the release

Since 2026-11-23 `release:publish` does not wait for the publish tier. A
release goes live once it is built, signed, checked (the signature and team,
tc-computer's presence, the ShipIt-style unzip) and the feed serves it; the
script prints `phase ✓ total …` there, and only then runs
`gate --tier publish --after-release <the last v1.0.N before this one>`:

- **Only the rows the release touched.** Each publish row's `paths` (the
  `TIER_PATHS` entries that name it in `rows`) are diffed against the HEAD
  it last passed at (`<git-dir>/temp-code-gate/rows-green.json`) or, when it
  never passed here, against the ref. A row with no changed path is skipped
  with a note (`proof – <row> …`); a release that touched none prints
  `proof – no row's paths changed since <ref>` and runs nothing. A red row
  has no new pass, so it runs again at the next publish until it is green.
- **One retry.** A failed row does not stop the others; once every row has
  ended, each failed row runs once more, alone. A row green the second time
  is `proof ✓ <row> passed on the second try`; a row red twice is
  `proof ✗ <row> <note>, log <path>`. Nothing runs a third time.
- **A notice, never a failure.** The script exits 0 whatever the proofs
  say; the release stays live. The app's publish job writes
  `== The proofs after v1.0.N are red: …` into its log, and a batch's
  publish step, which passed at the total line, tells the master
  (`redProofsNotice`, src/shared/releasePhases.ts). The whole run's output
  is `<git-dir>/temp-code-gate/proofs.log`.
- **`--gated`** (or `TEMP_CODE_GATED=1`) brings back the old way: the whole
  tier beside the build, a red row stopping the upload and deleting the
  draft. `GATE_SKIP=1` still runs no gate and no proofs.

## The computer proofs at night

A publish never runs the four screen rows: they would open TC Probe and the
bench's apps on his screen while he works. Instead:

- **Due.** When the computer code (`COMPUTER_CODE`: native/tc-computer,
  src/main/server/computer, src/shared/computer) changed since the release
  the feed served before this one, the publish's proofs write
  `<git-dir>/temp-code-gate/computer-due.json` beside rows-green.json: the
  release, its commit, the release it counted from and when they first fell
  due (src/shared/computerProofsDue.ts). A newer due release updates the
  release and commit and keeps the rest. The proofs print
  `proof – computer-proofs due: <file> changed since v1.0.M; they run when
  Away is on for Code and the Mac is idle and unlocked`, a skip.
- **Run.** The installed app on the Mac (src/main/server/nightProofs.ts,
  prod data only) looks once a minute. It runs them when something is due
  and not already red on that release, Away is on for Code, the screen is
  unlocked and awake, he has been idle five minutes and no publish is
  running. It runs `bun run gate --tier publish --computer --only <the four
  rows> --after-release=<that release>` as its own child, so the proofs hold
  Docket's Accessibility and Screen Recording grants. Where: a clean tree of
  the due commit made for the run and removed after it (`night-1.0.N`,
  src/main/server/releaseTree.ts), since the app no longer publishes from the
  release checkout or moves it (docs/agents/releases.md "A publish from a
  clean tree"). The tree is prepared first, quietly: `bun install
  --frozen-lockfile`, Electron's own files, and the build the proofs read
  (`NIGHT_PREP`; the proofs never build). The gate's state stays in the
  release checkout's git dir (`TEMP_CODE_GATE_DIR`), where the publish left
  the due record. A publish that starts meanwhile takes the tree's slot: the
  run stops and the rows stay due. Only a commit origin's master holds, as
  this Mac last fetched it, is ever built and run: the record is a file, and
  the night proves a release. A run that settled nothing (no tree, a
  tree that could not be prepared, a gate that died) is not tried again for
  30 minutes (`NIGHT_RETRY_MS`). Running
  from the Away switch needs no new timer or setting: Away is already his
  word that he has left, and the idle and lock reads are the ones the gate
  takes.
- **His touch.** Before the gate starts, a listen-only watch of his keys,
  clicks, pointer and wheel starts (`TOUCH_SOURCE`, compiled once into the
  gate's logs dir). It skips every event the computer service posts, which
  carry `TC_EVENT_MARK`. His first touch, or the watch ending, stops the
  gate at once; the gate ends each proof with SIGTERM and each closes its
  windows. A stopped run settles nothing, and the rows stay due.
- **Settled.** A run that asked for the four rows settles the record: all
  four green, or untouched since their last pass, clears it and
  rows-green.json takes their pass; a red row marks it red for that
  release, and the Mac tells him in one system notification, `The computer
  proofs for v1.0.N went red: <rows>. Log: <path>`. A red release does not
  run again; the next due release does.
- **Red at the next publish.** A record red on its release prints
  `proof ✗ computer-proofs red on v1.0.N: <rows>, log <path>`, and one due
  more than three days (`DUE_STALE_MS`) prints `proof ✗ computer-proofs due
  N days and not run: …`. Both are red rows to `redProofsNotice`, so the
  publish's notice and a batch master hear them. Until 2026-12-08 the due
  line was always `–` and never turned a notice red.

The app that ran the script fetches the update at the total line and offers
"Restart to update"; restarting ends a proof run the app's own job started
(the logs so far stay). Run it again by hand with
`bun run gate --tier publish --after-release <ref>`.

## The publish, phase by phase

`bun run release:publish` (scripts/release-publish.sh) prints one line per
phase (`phase ✓ gate 59s`; the parser is src/shared/releasePhases.ts) and
the app's publish job counts them for the master board. Before 2026-10-21
the script ran the publish gate, then electron-builder's build + sign +
zip + dmg, then notarization, then the ShipIt-style check, then the
upload, one after another, and the installed app noticed on a 30-minute
poll. Now the gate runs beside the build, the box tarball is packed and
uploaded while the app is signed, there is no dmg and no notarization
unless asked, the bundle leaves `ios/`, `infra/` and `docs/` out, and the
app that ran the script fetches the release the second it lands.
Before the gate and build, the `install` phase runs `bun install --frozen-lockfile`
unless the SHA-256 of `bun.lock` matches `node_modules/.tc-installed-lock`, which the
publish script writes only after a successful install.

| stretch | before (button to a running app) | now | measured how |
| --- | --- | --- | --- |
| publish gate (fence, hub, ios, ios-client) | 1 to 3 min, before electron-builder | 48 s, beside the build (22 to 37 s alone) | `--dry-run` on the Mac, 2026-10-21 |
| electron-vite build + bundle-size | inside electron-builder's 4 to 6 min | 55 s beside the gate (26 s alone) | same |
| sign (one electron-builder `--mac zip` call: pack + codesign, 37,000 files, then the zip, latest-mac.yml and the blockmap) | inside the 4 to 6 min, with `ios/` in the bundle | 2m2s to sign plus 38 s to zip (311 MB) as two calls on 2026-10-21; one call since 2026-10-22 | same |
| pack the box tarball | after the build, in line | 2 s, beside the sign (10.9 MB) | same |
| notarization | 3 min on a good day, 35 on a bad one | none (`--notarize` brings it back) | |
| ShipIt-style check | 1 to 2 min with the dmg mount | seconds, against each installed copy in /Applications and ~/Applications (Docket.app, TempCode.app) and the app that started the publish | same |
| upload | zip + dmg + tarball, 2 to 5 min | zip + blockmap + latest-mac.yml; the tarball went up earlier | not run in a dry run |
| feed check | 5 s sleep + one fetch | the same | |
| the installed app noticing | up to 30 min, then a click to download | at once: the script's own app fetches it (`phase ✓ update`), a box deploy pushes `release-available`; the poll is 5 min | GitHub served the 1.0.277 zip at 70 MB/s here: 311 MB in about 5 s |
| total, trigger to "Restart to update" | about 45 to 70 min | 3m51s to the end of the ShipIt check, plus the upload and the app's own download | the dry run's `phase ✓ total 3m51s`, 2026-10-21 |

**2026-11-23: the proofs off the path.** The same Mac, under the sibling
threads' builds (each step waited for a 1-minute load under 12), a scratch
clone at 1.0.363, `GATE_SKIP=1 --dry-run`, before the change and twice
after it:

| phase | before | after, run 1 | after, run 2 | what changed |
| --- | --- | --- | --- | --- |
| install | skipped (bun.lock unchanged) | 2 s | skipped | 17.3 s on a fresh clone (4.2 s to clone) |
| gate | skipped | skipped | skipped | a real publish no longer waits for it: v1.0.333's ran 4m24s beside a 4m21s build and sign |
| build | 1m8s | 1m12s | 1m9s | none; it builds tc-computer too |
| sign (pack, codesign, zip) | 3m59s | 3m55s | 3m53s | none |
| pack the box tarball | 4 s | 4 s | 4 s | beside the sign |
| check (ShipIt-style unzip and verify) | inside the total | 9 s | 8 s | its own phase, beside the upload; sqrlcheck compiled once a version (2.6 s), cached; never reads /Applications on a dry run |
| upload | not run | not run | not run | v1.0.333: 20 s; now beside the check; on a slow network only the changed blocks (releases.md "The zip, in blocks") |
| feed | not run | not run | not run | a fetch each second up to 300 (60 until v1.0.485, which GitHub served after ~90 s), where it slept 5 s first; v1.0.333: 6 s |
| total | 5m22s | 5m18s | 5m12s | |

A real publish is now install, build, sign, then the longer of the check
and the upload, then the feed: about 5 minutes on this Mac under load,
where v1.0.333 took 5m19s with its gate. The floor is the sign: electron-builder's
pack and codesign of about 37,000 files took 3m30s of it, and only a
slimmer bundle (fewer files) moves it; the build's 70 s is the next.

Measured and not taken:

- **The zip's level.** electron-builder zips the Mac app with the system
  `zip -7` and offers only store (`-0`) and maximum besides. Timed on the
  same app: `-0` 7.7 s and 995 MB, `-1` 10.3 s and 389 MB, `-7` 25.8 s and
  346 MB; unzipping `-0` 6.5 s, `-7` 7.3 s. At v1.0.333's upload rate
  (about 15 MB/s) and the 70 MB/s download, store loses 43 s of upload to
  save 18 s of zipping. `-1` would save about 12 s in all, but electron-builder
  reaches it only through a `zip` put ahead of it on PATH; not worth a
  hidden step in the release. The blockmap is made from the finished zip,
  so any level keeps the differential download.
- **The box's out/.** Not established: no box build of the same commit was
  compared by hash. To reuse it the Mac would need the box's out/ for HEAD
  (with bun.lock's hash and the bundle map's clean `head` stamp) handed
  over before the build phase, and would still build tc-computer
  (`TEMP_CODE_REQUIRE_NATIVE=1`, the Swift service lives under
  resources/native, not out/). It would save at most the build's 70 s.

Three things the dry runs found on the way. The script once signed with
`--dir` and zipped with `--prepackaged`: electron-builder writes
`Contents/Resources/app-update.yml`, the feed config electron-updater
reads at every check, in an afterPack hook that runs only when the pack's
targets include zip or dmg, so 1.0.278 shipped without it and the
installed app failed every check with ENOENT. The two calls are one
`--mac zip` call now, the ShipIt-style check refuses a zip without the
file, and a bundle that still lacks it sets the github feed itself
(update.ts). Before that, electron-builder took `--prepackaged` as the
path to the `.app` itself: given its folder, the zip carried a
`mac-arm64/` level and ShipIt would have found no app (the script's own
check refused it). And the bundle used to carry the whole
`ios/` tree: the gate's SwiftPM `.build` output is thousands of files
that electron-builder copied in and signed one by one, so a signing of
2m7s on a clean clone became 11m35s with the gate's output beside it, and
the zip 312 MB to 381 MB (the published 1.0.277 zip was 425 MB for the
same reason). electron-builder.yml now leaves `ios/`, `infra/` and
`docs/` out.

The bundle also carried 425 packages of node_modules, 34,414 of its 36,468
files: every library the renderer uses was in `dependencies`, so
electron-builder copied each one in and signed it, though electron-vite
had already compiled them into out/. Since 2026-11-23 `dependencies` holds
only the 15 packages out/main and out/preload load at run time, and
electron-builder.yml trims sources, docs and other platforms' binaries
from those (scripts/shippedDeps.test.ts holds both, and the count). The
dry run on the Mac, before and after, the same day:

| | before (1.0.363 tree) | after |
| --- | --- | --- |
| TempCode.app | 36,468 files, 1.1 GB | 3,359 files, 702 MB |
| app/node_modules | 34,414 files, 677 MB, 425 packages | 1,295 files, 263 MB, 69 packages |
| app/out | 1,694 files | 1,704 files |
| zip | 346 MB | 254 MB |
| `phase ✓ sign` | 5m55s | 3m30s |
| `phase ✓ total` (`GATE_SKIP=1`) | 8m1s | 4m47s |

The Mac's load was high and not the same in the two runs, so read the
times as a range; the same tree's sign took 3m42s on a quieter day.

The proofs: `bun run script:e2e-updater` (two signed, un-notarized copies,
check → download → restart over CDP) passed against this script's output
on 2026-10-21; `scripts/release-publish.sh --pack-only` and `--dry-run`
ran green on a fresh clone of master at 1.0.277.
