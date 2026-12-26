/**
 * The release gate: `bun run gate [--tier commit|publish|all] [--since <ref>]
 * [--full] [--only a,b] [--skip a,b] [--after-release <ref>] [--reuse] [--computer] [--verbose]`.
 *
 * One implementation for both callers. The post-commit train
 * (scripts/release.ts) runs the `commit` tier, plus the `publish` tier when
 * the commits since the last release touch a path that tier guards
 * (TIER_PATHS below), so a contract change still cannot land stale Swift.
 * scripts/release-publish.sh runs the `publish` tier once the feed serves
 * the release (`--after-release`), or beside the build under `--gated`.
 *
 * STEPS is the one list both tiers read; a sibling change adds a row there
 * (the bundle-size check after `build`, say) and nothing else. Steps in one
 * lane run in array order, one at a time; different lanes run at once, with
 * one status line while they do and a per-step time table when they finish.
 * On the first failure nothing more starts, the running steps are stopped,
 * and the failed step's log tail is printed. A step with an outer limit
 * names it as `capMs`: past it the gate kills the step and fails it. A step
 * marked `onlyAtPublish` runs only when its tier was asked for, never when
 * changed paths alone pulled the tier into a commit's gate (the computer
 * bench's model threads). A step marked `screen` (the computer proofs: TC
 * Probe, a scratch Chrome, the bench's desktop apps) drives windows on the
 * person's screen, so it runs only when asked for: `--computer`, or an `--only`
 * that names it (askedSkips). When the computer code changed since the last
 * release, a publish's proofs mark them due (computer-due.json, beside
 * rows-green.json) and say so in one line (publishDue); the Mac runs them at
 * night (src/main/server/nightProofs.ts), and that run settles the record. A step marked `whenAsked` (vitest) runs only under
 * `--full` or an `--only` that names it: the whole suite is the building
 * thread's job before it lands, not every landing's; the `guards` row runs
 * the tests that hold a repo rule (GUARD_TESTS) in its own lane instead.
 *
 * `--after-release <ref>` is the publish tier as release-publish.sh runs it
 * once the feed serves the release: only the rows whose `paths` changed
 * since the row last passed (rows-green.json) or since <ref> (rowSkips), a
 * failed row run once more alone after the rest (no row stops another), and
 * the result as `phase` and `proof` lines (proofLines). A run that builds holds the proofs beside the
 * build until it is done (buildBarrier: <git-dir>/temp-code-gate/build.done,
 * named to every step as TEMP_CODE_SOAK_BUILD_DONE). Every step's output lands in
 * <git-dir>/temp-code-gate/logs/<step>.log; the last run's times in
 * <git-dir>/temp-code-gate/last-run.json.
 *
 * Caches. vitest keeps its cache in node_modules/.vite/vitest and SwiftPM
 * its build under each package's .build; the gate never cleans either.
 * typecheck is skipped when no .ts, .tsx, .json or generated Swift file
 * changed since the last green run (the tree hash of that set is stored in
 * <git-dir>/temp-code-gate/typecheck); `--full` runs it regardless.
 *
 * A green run on a checkout that is exactly one commit leaves a record of the
 * rows it passed (scripts/lib/gateRecord.ts). `--reuse` leaves out the rows
 * this checkout's own record holds for the same commit and runs the rest: a
 * batch's release, on the commit its gate just passed. `--full` reuses none.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { readMacScreen, readyMacScreen, SCREEN_SKIP_NOTE, type MacScreen } from './lib/macScreen'
import { flakesInLog } from './lib/legRerun'
import { FAILED_TESTS_HEAD } from '../src/shared/gate'
import { COMPUTER_DUE_FILE, dueLine, markDue, parseDue, SCREEN_ROWS, settleDue, type ComputerDue, type RowVerdict } from '../src/shared/computerProofsDue'
import { gateStateDir } from './lib/gateDir'
import { dropRecord, exactCommit, readRecord, recordRefusal, writeRecord } from './lib/gateRecord'

export type Tier = 'commit' | 'publish'

export interface Step {
  /** The name in the status line, the log file and `--only`/`--skip`. */
  name: string
  tier: Tier
  cmd: string
  args: string[]
  /** Steps in one lane run in array order, one at a time; lanes run at once. */
  lane: string
  /** Extra environment for the child. */
  env?: Record<string, string>
  /** The step writes vitest's JSON report beside its log, and the report
   *  decides when the step's exit and its output disagree (judgeReport). */
  json?: boolean
  /** The test files a `json` row must have run. Green, it passes only when its report shows each of them with a test
   *  passed (unrunFiles): a rule file vitest never found, or one whose every test was skipped, held no rule. */
  files?: readonly string[]
  /** What the step guards, for the report and the docs. */
  why: string
  /** True for the one step the tree hash may skip (see typecheckHash). */
  hashSkip?: boolean
  /** Runs only on macOS (Xcode's Swift, the simulator, the hub's installed
   *  tree): skipped elsewhere with a note, since release:publish runs the
   *  publish tier on the Mac before anything ships. */
  mac?: boolean
  /** Needs an unlocked, awake Mac; skipped when the screen cannot be read or used. It drives windows on his screen,
   *  so it runs only when asked for (`--computer`, or an `--only` that names it; askedSkips). */
  screen?: boolean
  /** The step's hard cap from its start: past it the gate kills its process
   *  group (SIGTERM, SIGKILL 5 s later) and fails it "passed its cap". */
  capMs?: number
  /** Runs only when its tier was asked for (`--tier publish|all`), never when
   *  changed paths alone pulled the tier in (atPublishSkips). */
  onlyAtPublish?: boolean
  /** Runs only under `--full` or an `--only` that names it, never in a plain
   *  tier run (whenAskedSkips): the whole vitest suite is the building
   *  thread's job before it lands, not every landing's. */
  whenAsked?: boolean
  /** A publish row's ground: the paths whose change since the row last
   *  passed makes it run after a release (rowSkips). Every publish row has
   *  them; EVERY_ROW_PATHS are added to each. A commit row with paths runs
   *  only when one changed since `--since` (commitPathSkips). */
  paths?: readonly string[]
}

/**
 * The gate, in one array. `commit` runs in the post-commit hook on every
 * commit on master; `publish` runs before signing in release-publish.sh and
 * on a commit whose paths hit TIER_PATHS. A proof that boots an instance
 * belongs in `publish`.
 */
/** A soak's outer limit: the 10 minutes it may wait for the build, its 90 s, and teardown. */
export const SOAK_CAP_MS = 12 * 60_000

/**
 * Lanes that start only once another lane has finished, by lane name. The computer rows drive TC Probe and a
 * scratch Chrome on the person's screen, and the renderer soaks open windowed instances that come forward and
 * quit: sharing the screen, v1.0.340 and v1.0.341's publishes failed e2e-tc-computer on a soak window over the
 * probe (2026-11-11), so the computer lane waits for the build lane, where the four soaks run.
 */
export const LANE_AFTER: Readonly<Record<string, string>> = { computer: 'build' }

/** The 10 minutes a proof may wait for the build (scripts/lib/gateBuild.ts). */
export const BUILD_WAIT_MS = 10 * 60_000

/** A proof row's cap: the build wait plus three times its measured time, rounded up to the minute. */
export const proofCap = (measuredMs: number): number => BUILD_WAIT_MS + Math.ceil((3 * measuredMs) / 60_000) * 60_000

/** The store proofs' measured `--gate` times: the slower host's worst of three, to the second (the sweep of 2026-11-09; docs/release-gate.md "The store and computer proofs"). */
export const STORE_MEASURED_MS = {
  'e2e-addons': 23_000,
  'e2e-addon-grants': 135_000,
  'e2e-skills-store': 15_000,
  'e2e-skills-drivers': 30_000
} as const
export const STORE_CAP_MS = Object.fromEntries(Object.entries(STORE_MEASURED_MS).map(([k, v]) => [k, proofCap(v)])) as Record<keyof typeof STORE_MEASURED_MS, number>

/** The Mac's TC Probe proofs' measured `--gate` times: the worst of three, to the second (the sweep of 2026-11-09; docs/release-gate.md "The store and computer proofs"). */
export const COMPUTER_MEASURED_MS = {
  'e2e-tc-computer': 20_000,
  'e2e-computer-bridge': 29_000,
  'e2e-computer-preview': 24_000
} as const
export const COMPUTER_CAP_MS = Object.fromEntries(Object.entries(COMPUTER_MEASURED_MS).map(([k, v]) => [k, proofCap(v)])) as Record<keyof typeof COMPUTER_MEASURED_MS, number>

/** Paths that change what every publish row runs on: the dependencies, the build config, the gate itself. */
export const EVERY_ROW_PATHS = ['bun.lock', 'electron.vite.config.ts', 'scripts/gate.ts'] as const

/** The runners package.json starts the proofs through: bundled for node, or under bun with the Electron stub. */
const RUNNERS = ['scripts/bundle-server.ts', 'scripts/lib/bundle-node-script.ts', 'scripts/proof-bun.ts', 'scripts/lib/proofBun.ts']
/** The libraries every proof that waits for the build reads (gateBuild reads the soak judge's stamp). */
// A proof that presses as an isolated copy's owner says its key (src/main/ownerKey.ts): every row that launches one runs these.
const OWNER_LIBS = ['scripts/lib/ownerKey.ts', 'scripts/lib/asOwner.ts']
const BUILD_WAIT_LIBS = ['scripts/lib/gateBuild.ts', 'scripts/lib/soak*.ts', 'scripts/perf/budgets.ts', 'scripts/perf/lib/probe.ts', ...OWNER_LIBS]
const SOAK_PATHS = [
  'src/renderer/**',
  'src/preload/**',
  'src/shared/**',
  'scripts/measure-renderer-soak.ts',
  'scripts/perf/lib/themes.ts',
  'scripts/lib/seedScheme.ts',
  'scripts/perf/rows/navTrace.ts',
  'scripts/profile-summary.ts',
  'scripts/lib/packagedApp.ts',
  'scripts/lib/heightReport.ts',
  'scripts/lib/revealReport.ts',
  'scripts/lib/slowLink.ts',
  ...BUILD_WAIT_LIBS
]
const STORE_LIBS = [...BUILD_WAIT_LIBS, 'scripts/lib/appToken.ts', 'scripts/lib/procScan.ts', 'scripts/lib/proofCleanup.ts', 'scripts/lib/proofElectron.ts', 'scripts/lib/proofEnv.ts', 'scripts/lib/proofPort.ts', 'scripts/lib/endGroup.ts', 'scripts/lib/gateCli.ts', 'scripts/lib/fake*.ts']
const ADDON_PATHS = [
  'src/main/server/addons/**',
  'src/main/server/addonStore.ts',
  'src/main/server/storeRpc.ts',
  'src/shared/addons.ts',
  'src/shared/addonGrant*.ts',
  'src/main/addonHost*.ts',
  'scripts/app-mcp-bridge.mjs',
  'scripts/e2e-addon*.ts',
  'scripts/lib/grantRotation.ts',
  ...STORE_LIBS
]
const SKILL_PATHS = [
  'src/main/server/skills/**',
  'src/main/server/skillStore.ts',
  'src/main/server/skillFiles.ts',
  'src/main/server/storeRpc.ts',
  'src/main/server/museConfigDirs.ts',
  'src/shared/skills.ts',
  'scripts/app-mcp-bridge.mjs',
  'scripts/e2e-skills-*.ts',
  'scripts/lib/skillsDrivers*.ts',
  'scripts/lib/configDirSpike.ts',
  'scripts/lib/spikeFakes.ts',
  'scripts/lib/proofBun.ts',
  ...STORE_LIBS
]
const CONTRACT_PATHS = ['src/shared/wireSchemas.ts', 'src/shared/contract*.ts', 'scripts/gen-swift-contract.ts']
const IOS_PATHS = ['ios/**', 'scripts/ios-*', 'scripts/lib/ios*', 'src/main/server/remote/**', ...CONTRACT_PATHS, ...RUNNERS]
const COMPUTER_WIRE_PATHS = ['native/tc-computer/**', 'src/shared/computer/**', 'scripts/gen-swift-computer.ts']
const COMPUTER_PATHS = [
  ...COMPUTER_WIRE_PATHS,
  'src/main/server/computer/**',
  'src/shared/contract-*computer.ts',
  'scripts/e2e-computer*.ts',
  'scripts/e2e-tc-computer.ts',
  'scripts/lib/computer*.ts',
  'scripts/lib/bench*.ts',
  'scripts/lib/field*.ts',
  'scripts/lib/chore*.ts',
  'scripts/lib/proof*.ts',
  'scripts/lib/tc*.ts',
  'scripts/lib/previewProbeApp.ts',
  'scripts/lib/chromiumForTests.ts',
  'scripts/lib/devInstance.ts',
  'scripts/lib/fewerLeg.ts',
  'scripts/lib/gateDir.ts',
  'scripts/lib/guardWord.ts',
  'scripts/lib/legRerun.ts',
  'scripts/lib/macScreen.ts',
  'scripts/lib/procScan.ts',
  'scripts/lib/repoRoot.ts',
  'scripts/lib/settleFront.ts',
  'scripts/lib/webProofFixtures.ts',
  'scripts/lib/windowCover.ts',
  'scripts/lib/appToken.ts',
  ...RUNNERS,
  ...BUILD_WAIT_LIBS
]
const BRIDGE_PATHS = [...COMPUTER_PATHS, 'src/main/server/remote/**', 'src/main/server/mac*.ts']

/** The tests that hold a repo rule rather than a behaviour: the renderer's
 *  guards, the dark theme and the token contrast, the CLAUDE.md budget, the
 *  work-kit pin, the docs' citations, the shown name, the static import graphs, the gate's own rows, the generated Swift and Rust contracts. Cheap, and the plain commit tier runs
 *  no other test, so the `guards` row runs these beside the build. A new
 *  `src/renderer/src/lib/*Guard.test.ts`, `*Fence.test.ts` or `scripts/*guard*.test.ts` must
 *  join the list (gate.test.ts). */
export const GUARD_TESTS = [
  'src/main/server/eta/jobGuard.test.ts',
  // A tool's words always reach the model, whichever part of an answer its harness shows.
  'src/main/server/toolAnswerGuard.test.ts',
  'src/renderer/src/lib/accessGuard.test.ts',
  'src/renderer/src/lib/bonesGuard.test.ts',
  'src/renderer/src/lib/busyLabelGuard.test.ts',
  'src/renderer/src/lib/clockGuard.test.ts',
  'src/renderer/src/lib/colourGuard.test.ts',
  'src/renderer/src/lib/depthGuard.test.ts',
  'src/renderer/src/lib/dialogShapeGuard.test.ts',
  'src/renderer/src/lib/disclosureGuard.test.ts',
  'src/renderer/src/lib/docketAsksGuard.test.ts',
  'src/renderer/src/lib/factsGuard.test.ts',
  'src/renderer/src/lib/focusGuard.test.ts',
  // A `:has()` on a box that holds a page restyles it at every streamed word.
  'src/renderer/src/lib/hasGuard.test.ts',
  'src/renderer/src/lib/hostWordsGuard.test.ts',
  // A thread is a thread: no string he reads names a kind of one (his words of 2026-12-22).
  'src/renderer/src/lib/kindWordsGuard.test.ts',
  'src/renderer/src/lib/keysGuard.test.ts',
  'src/renderer/src/lib/lazyMenuGuard.test.ts',
  'src/renderer/src/lib/motionGuard.test.ts',
  'src/renderer/src/lib/pageLineGuard.test.ts',
  'src/renderer/src/lib/popupLayerGuard.test.ts',
  'src/renderer/src/lib/redButtonGuard.test.ts',
  'src/renderer/src/lib/revealGuard.test.ts',
  'src/renderer/src/lib/scrollerGuard.test.ts',
  'src/renderer/src/lib/settingsMapGuard.dom.test.tsx',
  'src/renderer/src/lib/spaceGuard.test.ts',
  'src/renderer/src/lib/stateLinesGuard.test.ts',
  // An archived thread is in no list a window holds: what names one by its id asks for it, or says why it need not.
  'src/renderer/src/lib/threadReadsGuard.test.ts',
  'src/renderer/src/lib/typeScaleGuard.test.ts',
  'src/renderer/src/lib/usageResetGuard.test.ts',
  'src/renderer/src/lib/workAsksGuard.test.ts',
  'src/renderer/src/lib/workControlsGuard.test.ts',
  'src/renderer/src/work/sheets/fullOffer.dom.test.tsx',
  'src/renderer/src/lib/tokenContrast.test.ts',
  'src/renderer/src/lib/darkHeld.test.ts',
  'src/renderer/src/lib/scrollbarRule.test.ts',
  // The One Docket fence: Classic imports nothing of the other layout (his rule of 2026-12-17).
  'src/renderer/src/lib/oneDocketFence.test.ts',
  'src/main/server/work/pillarReach.test.ts',
  // The host's fence on what scope.ts and preamble.ts load (only pure helpers that cannot stop the host).
  'src/main/server/work/scope.test.ts',
  // The walls a new contract method must be named at (round eight: the fence, ownCaps and Work fence files were red
  // on a published release, since the publish tier skips the unit tests). A path or attachment param with no row of
  // the path fence, an admin row no table names for his own computers, a manage row that names a program
  // (manage.test.ts, green then, holds that rule), a tool that moves the Work fence.
  'src/main/server/remote/fence.test.ts',
  'src/shared/ownCaps.test.ts',
  'src/shared/manage.test.ts',
  'src/main/server/work/fence.test.ts',
  'src/shared/appName.test.ts',
  'scripts/claudeMdBudget.test.ts',
  'scripts/workKitPin.test.ts',
  'scripts/docsGuard.test.ts',
  'scripts/caseClash.test.ts',
  'scripts/swiftSwitches.test.ts',
  'scripts/ios-debug-guard.test.ts',
  'scripts/ios-literal-guard.test.ts',
  'scripts/ios-look-guard.test.ts',
  'scripts/tc-computer-guard.test.ts',
  'scripts/perf/perf.test.ts',
  'scripts/compilerRatchet.test.ts',
  'scripts/entryGraph.test.ts',
  'scripts/mainEntryGraph.test.ts',
  'scripts/viewGraphs.test.ts',
  'scripts/gate.test.ts',
  'scripts/gen-swift-contract.test.ts',
  'scripts/gen-rust-computer.test.ts'
] as const

export const STEPS: Step[] = [
  {
    name: 'typecheck',
    tier: 'commit',
    cmd: 'bun',
    args: ['run', 'typecheck'],
    lane: 'tsc',
    why: 'tsc for node and web, and the Swift contract check',
    hashSkip: true
  },
  {
    name: 'vitest',
    tier: 'commit',
    cmd: 'bunx',
    args: ['vitest', 'run'],
    lane: 'vitest',
    env: { NODE_ENV: 'test' },
    json: true,
    whenAsked: true,
    why: 'the unit tests (src/**/*.test.ts, scripts/**/*.test.ts); vitest.config.ts bounds the pool, and the JSON report decides when the reporter dies'
  },
  {
    name: 'guards',
    tier: 'commit',
    cmd: 'bunx',
    args: ['vitest', 'run', ...GUARD_TESTS],
    lane: 'guards',
    // A turn between tests: slow ones in a row kept a worker from hearing the runner (scripts/lib/testTurns.ts).
    env: { NODE_ENV: 'test', TEMP_CODE_TEST_TURNS: '1' },
    json: true,
    files: GUARD_TESTS,
    why: 'the tests that hold a repo rule (GUARD_TESTS), beside the build and, alone (`bun run guards`), beside a batch thread\'s typecheck at its landing; the whole suite is vitest, when asked'
  },
  {
    name: 'build',
    tier: 'commit',
    cmd: 'bunx',
    args: ['electron-vite', 'build'],
    lane: 'build',
    why: 'the real electron-vite build into out/'
  },
  {
    name: 'bundle-size',
    tier: 'commit',
    cmd: 'bun',
    args: ['scripts/check-bundle-size.ts'],
    lane: 'build',
    why: "the renderer's index chunk against its budget, after the build (scripts/check-bundle-size.ts)"
  },
  {
    name: 'boot-built',
    tier: 'commit',
    cmd: 'bun',
    args: ['scripts/boot-built-probe.ts'],
    lane: 'build',
    capMs: 3 * 60_000,
    why: "the built app booted headless on a scratch home, then one read of every Work pillar, as a deploy's trial asks (scripts/boot-built-probe.ts): an import cycle only the bundle's order trips is invisible to vitest"
  },
  {
    name: 'computer-win',
    tier: 'commit',
    cmd: 'sh',
    args: ['scripts/computer-win-test.sh'],
    lane: 'cargo',
    capMs: 10 * 60_000,
    why: 'the Windows computer-use service (native/tc-computer-win): cargo test of its wire, door, steps and video wire on the box; runs only when its paths changed since --since (commitPathSkips)',
    // Its tests read the shared wire fixtures too (tests/fixtures.rs).
    paths: ['native/tc-computer-win/**', 'src/main/server/computer/fixtures/wire/**', 'scripts/computer-win-test.sh']
  },
  {
    name: 'sheet-typing',
    tier: 'commit',
    cmd: 'bun',
    args: ['scripts/sheet-typing-guard.ts'],
    lane: 'sheet-typing',
    capMs: 3 * 60_000,
    why: "the pinned work-kit's sheet grid typed into with real keys in headless Chromium: a letter and Return, over a value, a number, a formula, F2, a double-click, a click away, Tab, a paste (scripts/sheet-typing-guard.ts, about 11 s). From 1.0.402 to 1.0.420 typing put nothing in any cell and no unit test could see it"
  },
  {
    name: 'renderer-soak',
    tier: 'publish',
    cmd: 'bun',
    args: ['scripts/measure-renderer-soak.ts', '--gate'],
    capMs: SOAK_CAP_MS,
    // After the commit tier's build and bundle-size when both tiers run, so
    // it never reads an out/ that is being written.
    lane: 'build',
    why: "the production renderer under the synthetic host's load for 50 s, the master's board beside a streaming child: heap and RSS after GC, long tasks and CPU against fixed bounds (scripts/measure-renderer-soak.ts --gate, boots an instance, 90 s at most)",
    mac: true,
    paths: SOAK_PATHS
  },
  {
    name: 'renderer-soak-chat',
    tier: 'publish',
    cmd: 'bun',
    args: ['scripts/measure-renderer-soak.ts', '--gate', '--scene', 'chat'],
    capMs: SOAK_CAP_MS,
    // The same lane, after the board scene: one instance at a time.
    lane: 'build',
    why: "the same 50 s on one plain chat streaming, with its own CPU bound (scripts/measure-renderer-soak.ts --gate --scene chat, 90 s at most)",
    mac: true,
    paths: SOAK_PATHS
  },
  {
    name: 'renderer-soak-typing',
    tier: 'publish',
    cmd: 'bun',
    args: ['scripts/measure-renderer-soak.ts', '--gate', '--scene', 'typing'],
    capMs: SOAK_CAP_MS,
    // The same lane, after the chat scene: one instance at a time.
    lane: 'build',
    why: "the master's composer typed into beside its board under the board's load, the master's churn and a 3,000-edit flood every 10 s: keystroke to frame p95 within 16 ms idle and 33 ms busy, no long task over 100 ms while typing, every character in order (scripts/measure-renderer-soak.ts --gate --scene typing, 90 s at most)",
    mac: true,
    paths: SOAK_PATHS
  },
  {
    name: 'renderer-soak-scroll',
    tier: 'publish',
    cmd: 'bun',
    args: ['scripts/measure-renderer-soak.ts', '--gate', '--scene', 'scroll'],
    capMs: SOAK_CAP_MS,
    // The same lane, after the typing scene: one instance at a time.
    lane: 'build',
    why: "the master's transcript, its board, the rail and the workspace column each turned by the wheel at 60 Hz for 4 s and flung under the board's load: every one moves and no long task runs while it does; the frame rate and the longest frame are reported against the target until a run on the Mac sizes them (scripts/measure-renderer-soak.ts --gate --scene scroll, 90 s at most)",
    mac: true,
    paths: SOAK_PATHS
  },
  {
    name: 'renderer-soak-reconnect',
    tier: 'publish',
    cmd: 'bun',
    args: ['scripts/measure-renderer-soak.ts', '--gate', '--scene', 'reconnect', '--still'],
    capMs: SOAK_CAP_MS,
    // The same lane, after the scroll scene: one instance at a time.
    lane: 'build',
    why: "six long transcripts of another host, their socket cut for 6 s and the window reloaded: the catch-up makes no long task over 100 ms, never holds 2 MiB unsent on the socket, opens one socket a window and folds every row once, in order (scripts/measure-renderer-soak.ts --gate --scene reconnect --still, about 2 min)",
    mac: true,
    paths: SOAK_PATHS
  },
  {
    name: 'renderer-soak-idle',
    tier: 'publish',
    cmd: 'bun',
    args: ['scripts/measure-renderer-soak.ts', '--gate', '--scene', 'idle'],
    capMs: SOAK_CAP_MS,
    // The same lane, after the reconnect scene: one instance at a time.
    lane: 'build',
    why: "a settled chat on screen while 40 threads run behind it, focused, behind a second window and hidden (D17, D20): no more running animations than working rows on screen, a meta flush within 2 ms at p95, one meta push of a thread no screen shows rendering 3 components at most, 5 main frames a second at most focused with the load held and no animation running on an element out of the page, both reported until a Mac run reads them under (IDLE_NAV_JUDGED); the renderer's CPU a phase is reported against D17's 5, 3 and 1 % until a run on the Mac sizes the gate's (scripts/measure-renderer-soak.ts --gate --scene idle, 3 min at most)",
    mac: true,
    paths: SOAK_PATHS
  },
  {
    name: 'renderer-soak-nav',
    tier: 'publish',
    cmd: 'bun',
    args: ['scripts/measure-renderer-soak.ts', '--gate', '--scene', 'nav'],
    capMs: SOAK_CAP_MS,
    lane: 'build',
    why: 'records navigation in the production renderer against D21–D32 on the synthetic host. All checks are reporting only in M0',
    mac: true,
    paths: [...SOAK_PATHS, 'scripts/soak-host.ts']
  },
  {
    name: 'renderer-soak-long',
    tier: 'publish',
    cmd: 'bun',
    args: ['scripts/measure-renderer-soak.ts', '--gate', '--scene', 'long'],
    capMs: SOAK_CAP_MS,
    // The same lane, after the idle scene: one instance at a time.
    lane: 'build',
    why: "a 30,000-row agent thread opened beside 40 running threads, then streamed into (D04, D05, D11): rows readable within 1.2 s, no task over 100 ms in the 15 s after, none over 50 ms while it streams, and a jump to an old row that lands within 10 s (before perf2 M1 it never did); 4 ms of main thread a frame at p95 and the jump's 2 s are reported until a run on the Mac sizes them (scripts/measure-renderer-soak.ts --gate --scene long, 2 min 30 s at most)",
    mac: true,
    paths: SOAK_PATHS
  },
  {
    name: 'e2e-remote-fence',
    tier: 'publish',
    cmd: 'bun',
    args: ['run', 'script:e2e-remote-fence'],
    lane: 'e2e-remote-fence',
    why: "the remote fence, pairing, webhook and hello rules, and his paired window's Work verbs, against a real server (boots an instance)",
    paths: ['src/main/server/remote/**', 'scripts/e2e-remote-fence.ts', 'scripts/lib/scratchHome.ts', 'scripts/lib/proofEnv.ts', 'scripts/lib/workSourceAsks.ts', 'scripts/lib/pairedWindow.ts', 'src/shared/work/asks.ts', ...OWNER_LIBS, ...CONTRACT_PATHS, ...RUNNERS]
  },
  // The store proofs, each in a lane of its own: two headless instances at most, each waiting for the build
  // (build.done). They share nothing: a scratch root, HOME, userData and vault each (mkdtemp), their own fake
  // servers, ports no other proof tries (scripts/lib/proofPort.ts), and process scans that ask for their own root.
  {
    name: 'e2e-addons',
    tier: 'publish',
    cmd: 'bun',
    args: ['run', 'script:e2e-addons', '--', '--gate'],
    lane: 'e2e-addons',
    capMs: STORE_CAP_MS['e2e-addons'],
    why: 'the add-on host, grants, exposure and the codex bridge against fake MCP servers on two paired headless instances; the real-Claude leg skipped (scripts/e2e-addons.ts --gate)',
    paths: ADDON_PATHS
  },
  {
    name: 'e2e-addon-grants',
    tier: 'publish',
    cmd: 'bun',
    args: ['run', 'script:e2e-addon-grants', '--', '--gate'],
    lane: 'e2e-addon-grants',
    capMs: STORE_CAP_MS['e2e-addon-grants'],
    why: 'add-on grants signed in on the "mac", handed to and refreshed on the "box", against a fake OAuth server on two paired headless instances (scripts/e2e-addon-grants.ts --gate)',
    paths: ADDON_PATHS
  },
  {
    name: 'e2e-skills-store',
    tier: 'publish',
    cmd: 'bun',
    args: ['run', 'script:e2e-skills-store', '--', '--gate'],
    lane: 'e2e-skills-store',
    capMs: STORE_CAP_MS['e2e-skills-store'],
    why: 'the skills store on two paired headless instances: the import, the seed, the views and their path text, a rewrite under a reader, the card, the slash menu, a removal, a restart (scripts/e2e-skills-store.ts --gate)',
    paths: SKILL_PATHS
  },
  {
    name: 'e2e-skills-drivers',
    tier: 'publish',
    cmd: 'bun',
    args: ['run', 'script:e2e-skills-drivers', '--', '--gate'],
    lane: 'e2e-skills-drivers',
    capMs: STORE_CAP_MS['e2e-skills-drivers'],
    why: "the real Claude, Codex and Muse CLIs of one headless instance against the config-dir spike's fake providers: each reads the store's skill and never a home one, a rewrite reaches the next turn (scripts/e2e-skills-drivers.ts --gate)",
    paths: [...SKILL_PATHS, 'src/main/server/drivers/**']
  },
  {
    name: 'hub',
    tier: 'publish',
    cmd: 'bun',
    args: ['run', 'hub:test'],
    lane: 'hub',
    why: 'the Cloudflare hub worker tests (infra/hub)',
    mac: true,
    paths: ['infra/hub/**']
  },
  {
    name: 'ios',
    tier: 'publish',
    cmd: 'bun',
    args: ['run', 'ios:test'],
    lane: 'swift',
    why: 'the iOS contract package (swift build + test)',
    mac: true,
    paths: IOS_PATHS
  },
  {
    name: 'ios-client',
    tier: 'publish',
    cmd: 'bun',
    args: ['run', 'ios:test:client'],
    lane: 'swift',
    why: 'the iOS client package against a live test server (boots an instance)',
    mac: true,
    paths: IOS_PATHS
  },
  {
    name: 'computer-swift',
    tier: 'publish',
    cmd: 'bun',
    args: ['run', 'computer:test'],
    lane: 'swift',
    why: 'the tc-computer Swift package: the generated wire types against the fixtures (swift build + test)',
    mac: true,
    paths: [...COMPUTER_WIRE_PATHS, 'scripts/computer-test.sh']
  },
  // The Mac's TC Probe proofs, before the bench in its lane, so a cheap
  // failure stops the gate before the models run. Each waits for the build
  // and for any older computer proof (scripts/lib/proofOrder.ts).
  {
    name: 'e2e-tc-computer',
    tier: 'publish',
    cmd: 'bun',
    args: ['run', 'script:e2e-tc-computer', '--', '--gate'],
    lane: 'computer',
    capMs: COMPUTER_CAP_MS['e2e-tc-computer'],
    why: 'the shipped tc-computer on TC Probe alone, ungated: launch in the background, list, find, Ping at the ax tier, the forced-miss service, a screenshot, a cancelled wait, a crash and restart (scripts/e2e-tc-computer.ts --gate)',
    mac: true,
    screen: true,
    paths: COMPUTER_PATHS
  },
  {
    name: 'e2e-computer-bridge',
    tier: 'publish',
    cmd: 'bun',
    args: ['run', 'script:e2e-computer-bridge', '--', '--gate'],
    lane: 'computer',
    capMs: COMPUTER_CAP_MS['e2e-computer-bridge'],
    why: "a box thread's computer calls through the Mac bridge with both halves on the Mac (--pair local: the box half a second headless instance seamed linux), on TC Probe, no model (scripts/e2e-computer-bridge.ts --gate)",
    mac: true,
    screen: true,
    paths: BRIDGE_PATHS
  },
  {
    name: 'e2e-computer-preview',
    tier: 'publish',
    cmd: 'bun',
    args: ['run', 'script:e2e-computer-preview', '--', '--gate'],
    lane: 'computer',
    capMs: COMPUTER_CAP_MS['e2e-computer-preview'],
    why: "the live preview's stream, acks and click marks against TC Probe, no model; the Escape tap's leg skipped, since it takes the person's Escape (scripts/e2e-computer-preview.ts --gate)",
    mac: true,
    screen: true,
    paths: COMPUTER_PATHS
  },
  {
    name: 'computer-bench',
    tier: 'publish',
    cmd: 'bun',
    args: ['run', 'script:e2e-computer-bench', '--', '--gate'],
    // Its own lane: real model threads for minutes, beside the build, the soaks and the Swift lanes.
    lane: 'computer',
    capMs: 15 * 60_000,
    onlyAtPublish: true,
    why: 'real desktop tasks (TextEdit, Chrome, a dev window, System Settings, a save dialog) through the computer tools and tc-computer on three models side by side, in the background tiers: each end state, median tool calls, and median host time per task and per action step against the baseline in the gate dir (scripts/e2e-computer-bench.ts --gate, about 6 min, 15 min at most)',
    mac: true,
    screen: true,
    paths: COMPUTER_PATHS
  }
]

/** The steps a host off macOS skips, with the note the report carries. */
export function macOnlySkips(steps: readonly Step[], platform: NodeJS.Platform = process.platform): Map<string, string> {
  const out = new Map<string, string>()
  if (platform === 'darwin') return out
  for (const s of steps) if (s.mac) out.set(s.name, 'needs the Mac; release:publish runs it there')
  return out
}

/** Read once for the selected publish screen rows, before any lane starts. */
export function screenOnlySkips(
  steps: readonly Step[],
  read: () => MacScreen | null,
  platform: NodeJS.Platform = process.platform
): Map<string, string> {
  const rows = steps.filter((s) => s.tier === 'publish' && s.screen)
  if (platform !== 'darwin' || rows.length === 0) return new Map()
  try {
    // a passwordless screen saver is dismissed first; a lock, or a dark display the setting may not wake, skips
    const screen = readyMacScreen(read)
    if (screen && !screen.locked && !screen.asleep && !screen.saver) return new Map()
  } catch { /* An unreadable screen cannot run the proof. */ }
  return new Map(rows.map((s) => [s.name, SCREEN_SKIP_NOTE]))
}

/** The `onlyAtPublish` steps of a tier that changed paths alone pulled in, with the note the report carries. */
export function atPublishSkips(steps: readonly Step[], pulled: ReadonlySet<Tier>): Map<string, string> {
  const out = new Map<string, string>()
  for (const s of steps) if (s.onlyAtPublish && pulled.has(s.tier)) out.set(s.name, 'runs at publish')
  return out
}

/** The commit rows with paths of their own that a commit's changes leave out: none changed since `since`. A run
 *  with no `--since` (by hand) runs them. */
export function commitPathSkips(steps: readonly Step[], since: string | undefined, changed: readonly string[] | null): Map<string, string> {
  const out = new Map<string, string>()
  if (!since || !changed) return out
  for (const s of steps) if (s.tier === 'commit' && s.paths && !rowTouched(s, changed)) out.set(s.name, `no change to its paths since ${since.slice(0, 9)}`)
  return out
}

/** `15m`, `90s`: a cap as the report says it. */
/** Whether a changed path falls in a publish row's ground (its paths and EVERY_ROW_PATHS). */
export function rowTouched(step: Step, changed: readonly string[]): boolean {
  const patterns = [...EVERY_ROW_PATHS, ...(step.paths ?? ['**'])]
  return changed.some((path) => patterns.some((p) => matchPath(p, path)))
}

/** Where a row's changes are counted from: the commit it last passed at while HEAD still holds it, else the last release. */
export function rowBase(lastPass: string | undefined, release: string, holds: (sha: string) => boolean): string {
  return lastPass && holds(lastPass) ? lastPass : release
}

/**
 * The publish rows a release leaves out, with the note the report carries:
 * a row runs when a path of its own changed since its base (rowBase), so a
 * row that went red, or was skipped for the screen, runs again at the next
 * release until it passes. No release to count from runs every row.
 */
export function rowSkips(
  steps: readonly Step[],
  release: string,
  lastPass: Readonly<Record<string, string>>,
  holds: (sha: string) => boolean,
  changedSince: (ref: string) => readonly string[] | null
): Map<string, string> {
  const out = new Map<string, string>()
  if (!release) return out
  for (const s of steps) {
    if (s.tier !== 'publish') continue
    const base = rowBase(lastPass[s.name], release, holds)
    const changed = changedSince(base)
    // a ref git cannot read counts as every path changed
    if (changed && !rowTouched(s, changed)) out.set(s.name, `no change to its paths since ${base === release ? release : `its last pass at ${base.slice(0, 9)}`}`)
  }
  return out
}

/** Each publish row's last pass, by row: the HEAD it passed at (<gate-dir>/rows-green.json). */
export function readRowsGreen(dir: string): Record<string, string> {
  try {
    return JSON.parse(readFileSync(join(dir, 'rows-green.json'), 'utf8')) as Record<string, string>
  } catch {
    return {}
  }
}

export function storeRowsGreen(dir: string, head: string, results: readonly StepResult[], steps: readonly Step[]): void {
  const passed = results.filter((r) => r.outcome === 'passed' && steps.find((s) => s.name === r.name)?.tier === 'publish')
  if (passed.length === 0) return
  const green = readRowsGreen(dir)
  for (const r of passed) green[r.name] = head
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'rows-green.json'), JSON.stringify(green, null, 2) + '\n')
}

/**
 * The lines the proofs after a release add to the publish's output, read by
 * src/shared/releasePhases.ts: one per row that needs a word (red, passed on
 * its second try, skipped for the host or the screen), or the one line that
 * says no row ran.
 */
export function proofLines(report: Report, logDir: string, release: string, pathSkipped: ReadonlySet<string>, due: string | null = null): string[] {
  // A screen row left for asking needs no word of its own: the due line says it when its code changed.
  const quiet = (r: StepResult): boolean => pathSkipped.has(r.name) || (r.outcome === 'skipped' && r.note === ASK_COMPUTER)
  const ran = report.results.filter((r) => r.outcome !== 'skipped')
  if (ran.length === 0 && report.results.every(quiet)) {
    // The computer rows' code changed, so a row's paths did: the due line says that alone.
    return [due ?? `proof – no row's paths changed since ${release || 'the last release'}`]
  }
  const lines: string[] = []
  for (const r of report.results) {
    if (r.outcome === 'failed' || r.outcome === 'stopped') lines.push(`proof ✗ ${r.name} ${r.note ?? `exit ${r.exitCode ?? 'by signal'}`}, log ${join(logDir, `${r.name}.log`)}`)
    else if (r.outcome === 'passed' && r.note?.startsWith(SECOND_TRY_PASSED)) lines.push(`proof ✓ ${r.name} ${r.note}`)
    else if (r.outcome === 'skipped' && !quiet(r)) lines.push(`proof – ${r.name} ${r.note ?? 'skipped'}`)
  }
  if (due) lines.push(due)
  return lines
}

export const fmtCap = (ms: number): string => (ms % 60_000 === 0 ? `${ms / 60_000}m` : ms % 1000 === 0 ? `${ms / 1000}s` : `${ms}ms`)

/**
 * Which paths pull a tier into a commit's gate. A commit that touches one of
 * these runs that tier in the hook as well; everything else runs `commit`
 * only and leaves the rest to publish.
 */
export const TIER_PATHS: { pattern: string; tier: Tier; why: string }[] = [
  { pattern: 'src/main/server/eta/**', tier: 'commit', why: 'the whole-job replay in the guards row' },
  { pattern: 'scripts/lib/soakNav.ts', tier: 'publish', why: 'the renderer navigation proof' },
  { pattern: 'ios/**', tier: 'publish', why: 'the Swift packages and the app' },
  { pattern: 'scripts/gen-swift-contract.ts', tier: 'publish', why: 'the Swift contract generator' },
  { pattern: 'src/shared/wireSchemas.ts', tier: 'publish', why: 'the zod the Swift contract is generated from' },
  { pattern: 'src/shared/contract*.ts', tier: 'publish', why: 'the wire contract the phone and the fence read' },
  { pattern: 'src/main/server/remote/**', tier: 'publish', why: 'the remote listener, fence and pairing' },
  { pattern: 'infra/hub/**', tier: 'publish', why: 'the hub worker' },
  { pattern: 'scripts/e2e-remote-fence.ts', tier: 'publish', why: 'the fence proof itself' },
  { pattern: 'scripts/ios-*', tier: 'publish', why: 'the iOS test runners' },
  { pattern: 'native/tc-computer/**', tier: 'publish', why: 'the computer-use service package' },
  { pattern: 'src/shared/computer/**', tier: 'publish', why: 'the zod the computer wire types are generated from' },
  { pattern: 'scripts/gen-swift-computer.ts', tier: 'publish', why: 'the computer wire generator' },
  { pattern: 'scripts/computer-test.sh', tier: 'publish', why: 'the computer package runner' },
  { pattern: 'src/main/server/addons/**', tier: 'publish', why: 'the add-on host, its grants and tools' },
  { pattern: 'src/main/server/skills/**', tier: 'publish', why: 'the skills materializer, pointers, roots and tools' },
  { pattern: 'src/main/server/computer/**', tier: 'publish', why: 'the computer host: sessions, tools, preview' },
  { pattern: 'src/main/server/addonStore.ts', tier: 'publish', why: 'the add-on table' },
  { pattern: 'src/main/server/skillStore.ts', tier: 'publish', why: 'the skill tables' },
  { pattern: 'src/main/server/skillFiles.ts', tier: 'publish', why: 'the skill folder reader and writer' },
  { pattern: 'src/main/server/storeRpc.ts', tier: 'publish', why: 'the add-on and skill RPCs' },
  { pattern: 'src/main/server/museConfigDirs.ts', tier: 'publish', why: "Muse's config dir per account and scope" },
  { pattern: 'src/shared/addons.ts', tier: 'publish', why: 'the add-on rules' },
  { pattern: 'src/shared/skills.ts', tier: 'publish', why: 'the skill rules' },
  { pattern: 'src/shared/addonGrant*.ts', tier: 'publish', why: 'the grant blob and its words' },
  { pattern: 'src/main/addonHostProcess.ts', tier: 'publish', why: "the add-on host's utility process" },
  { pattern: 'src/main/addonHostSpawn.ts', tier: 'publish', why: 'the add-on host fork' },
  { pattern: 'scripts/app-mcp-bridge.mjs', tier: 'publish', why: 'the codex and Muse app-tools bridge' },
  { pattern: 'scripts/e2e-addon*.ts', tier: 'publish', why: 'the add-on proofs' },
  { pattern: 'scripts/e2e-skills-*.ts', tier: 'publish', why: 'the skills proofs' },
  { pattern: 'scripts/e2e-computer*.ts', tier: 'publish', why: 'the computer proofs' },
  { pattern: 'scripts/e2e-tc-computer.ts', tier: 'publish', why: 'the tc-computer proof' },
  { pattern: 'scripts/lib/gateBuild.ts', tier: 'publish', why: "the proofs' build wait" },
  { pattern: 'scripts/lib/tcComputerBuild.ts', tier: 'publish', why: 'the tc-computer build' },
  { pattern: 'scripts/lib/proofOrder.ts', tier: 'publish', why: 'one computer proof at a time' }
]

/** The files whose change makes typecheck run again (see typecheckHash). */
export const TYPECHECK_INPUTS = [
  '*.ts',
  '*.tsx',
  '*.json',
  'ios/TempCodeContract/Sources/TempCodeContract/Generated/*',
  'native/tc-computer/Sources/ComputerProtocol/Generated/*',
  'native/tc-computer/Sources/Input/Generated/*',
  'native/tc-computer/Sources/AXText/Generated/*'
]

// ---------------------------------------------------------------- selection

/** A small glob: `**` any depth, `*` within one segment, `?` one char. */
export function globToRegExp(pattern: string): RegExp {
  let re = ''
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        i++
        if (pattern[i + 1] === '/') {
          i++
          re += '(?:.*/)?'
        } else re += '.*'
      } else re += '[^/]*'
    } else if (c === '?') re += '[^/]'
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`)
}

export function matchPath(pattern: string, path: string): boolean {
  return globToRegExp(pattern).test(path)
}

/** The tiers the changed paths pull in, with the rule that pulled each. */
export function tiersForPaths(
  paths: readonly string[],
  rules: readonly { pattern: string; tier: Tier }[] = TIER_PATHS
): Map<Tier, string[]> {
  const out = new Map<Tier, string[]>()
  for (const path of paths) {
    const rule = rules.find((r) => matchPath(r.pattern, path))
    if (!rule) continue
    const hits = out.get(rule.tier) ?? []
    hits.push(path)
    out.set(rule.tier, hits)
  }
  return out
}

export interface Selection {
  tiers: Set<Tier>
  only?: string[]
  skip?: string[]
}

/** The steps a run performs, in array order. Unknown names in only/skip throw. */
export function selectSteps(selection: Selection, steps: readonly Step[] = STEPS): Step[] {
  const names = new Set(steps.map((s) => s.name))
  for (const n of [...(selection.only ?? []), ...(selection.skip ?? [])]) {
    if (!names.has(n)) throw new Error(`no gate step named ${n} (steps: ${[...names].join(', ')})`)
  }
  return steps.filter(
    (s) =>
      selection.tiers.has(s.tier) &&
      (!selection.only || selection.only.includes(s.name)) &&
      !(selection.skip ?? []).includes(s.name)
  )
}

export function parseTier(value: string | undefined): Set<Tier> {
  switch (value ?? 'commit') {
    case 'commit':
      return new Set(['commit'])
    case 'publish':
      return new Set(['publish'])
    case 'all':
      return new Set(['commit', 'publish'])
    default:
      throw new Error(`--tier must be commit, publish or all (got ${value})`)
  }
}

// ---------------------------------------------------------------- git state

// The post-commit hook exports GIT_AUTHOR_*, GIT_INDEX_FILE and friends.
// Leaked into the gate they make every git command in a test act as the
// hook's own commit (gitops.test.ts saw the wrong author), so children
// get a plain environment.
// A build-in-parts variable left in the shell (scripts/lib/buildParts.ts) would make the gate's build partial: it goes too.
const PARTIAL_BUILD = new Set(['TEMP_CODE_BUILD_PARTS', 'TEMP_CODE_BUILD_SOURCES'])
export function plainEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !k.startsWith('GIT_') && !PARTIAL_BUILD.has(k)) out[k] = v
  return out
}

function git(repo: string, args: string[]): string {
  // The full index alone exceeds Node's default 1 MiB output limit.
  return execFileSync('git', args, {
    cwd: repo, encoding: 'utf8', env: plainEnv(), stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 256 * 1024 * 1024
  })
}

/** The per-worktree state dir: <git-dir>/temp-code-gate, or the folder a release tree's run was given
 *  (scripts/lib/gateDir.ts: the release checkout's own, which outlives the tree). */
export function gateDir(repo: string): string {
  return gateStateDir(repo, process.env, (r) => git(r, ['rev-parse', '--git-dir']).trim())
}

function headOf(repo: string): string | undefined {
  try {
    return execFileSync('git', ['rev-parse', '--verify', '-q', 'HEAD'], { cwd: repo, encoding: 'utf8', env: plainEnv(), stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined
  } catch {
    return undefined
  }
}

function isAncestor(repo: string, sha: string): boolean {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', sha, 'HEAD'], { cwd: repo, env: plainEnv(), stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/** changedPathsSince, once per ref, and null for a ref git cannot read. */
function changedSinceOrNull(repo: string): (ref: string) => string[] | null {
  const seen = new Map<string, string[] | null>()
  return (ref) => {
    if (!seen.has(ref)) {
      try {
        seen.set(ref, changedPathsSince(repo, ref))
      } catch {
        seen.set(ref, null)
      }
    }
    return seen.get(ref)!
  }
}

/** Paths changed between `since` and the working tree (the commits and any uncommitted edits). */
export function changedPathsSince(repo: string, since: string): string[] {
  const lines = git(repo, ['diff', '--name-only', since]).split('\n')
  const untracked = git(repo, ['ls-files', '--others', '--exclude-standard']).split('\n')
  return [...new Set([...lines, ...untracked].map((l) => l.trim()).filter(Boolean))].sort()
}

/**
 * A hash of every typecheck input as it is in the working tree: the index's
 * blob ids for the clean files, the file's own hash for a modified one, and
 * the path for a deleted one. Equal hashes mean tsc would say the same thing.
 */
export function typecheckHash(repo: string, inputs: readonly string[] = TYPECHECK_INPUTS): string {
  const globs = inputs.map((p) => (p.includes('/') ? p : `**/${p}`))
  const matches = (path: string): boolean => globs.some((g) => matchPath(g, path))
  const indexed = new Map<string, string>()
  for (const line of git(repo, ['ls-files', '-s']).split('\n')) {
    if (!line) continue
    // "<mode> <sha> <stage>\t<path>"
    const tab = line.indexOf('\t')
    const path = line.slice(tab + 1)
    if (matches(path)) indexed.set(path, line.slice(0, tab).split(' ')[1])
  }
  const status = git(repo, ['status', '--porcelain', '--untracked-files=all']).split('\n')
  for (const line of status) {
    if (!line) continue
    const path = line.slice(3).split(' -> ').pop()!
    if (!matches(path)) continue
    const abs = join(repo, path)
    indexed.set(path, existsSync(abs) ? git(repo, ['hash-object', '--', path]).trim() : 'deleted')
  }
  const h = createHash('sha256')
  for (const path of [...indexed.keys()].sort()) h.update(`${indexed.get(path)} ${path}\n`)
  return h.digest('hex')
}

export function readStoredHash(dir: string): string | undefined {
  const file = join(dir, 'typecheck')
  return existsSync(file) ? readFileSync(file, 'utf8').trim() || undefined : undefined
}

export function storeHash(dir: string, hash: string): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'typecheck'), hash + '\n')
}

/** Skip only when not forced and the tree's hash equals the last green run's. */
export function shouldSkipTypecheck(opts: { full: boolean; hash: string; stored: string | undefined }): boolean {
  return !opts.full && opts.stored !== undefined && opts.stored === opts.hash
}

/** The skip note of a screen row nobody asked for. */
export const ASK_COMPUTER = 'not run, ask with --computer'

/** The `screen` steps a run leaves out: they open TC Probe, a scratch Chrome or the bench's apps on his screen, so
 *  every one of them unless `--computer`, or an `--only` that names it. Changed paths, a publish's proofs and the
 *  tier alone never run them. */
export function askedSkips(steps: readonly Step[], opts: { computer?: boolean; only?: string[] }): Map<string, string> {
  const out = new Map<string, string>()
  for (const s of steps) if (s.screen && !opts.computer && !opts.only?.includes(s.name)) out.set(s.name, ASK_COMPUTER)
  return out
}

/** The computer-use code itself: a change here since the last publish makes the computer proofs due. */
export const COMPUTER_CODE = ['native/tc-computer/**', 'src/main/server/computer/**', 'src/shared/computer/**'] as const

/** The changed computer code as the due line names it: one path, or "<path> and 3 more"; null when none of it changed,
 *  or for a ref git cannot read. */
export function computerChange(changed: readonly string[] | null): string | null {
  const hits = (changed ?? []).filter((path) => COMPUTER_CODE.some((p) => matchPath(p, path)))
  if (!hits.length) return null
  return hits.length === 1 ? hits[0] : `${hits[0]} and ${hits.length - 1} more`
}

/** The publish's line when the feed could not be read before the release was promoted: a change to the computer code is not known. */
export const DUE_UNKNOWN_LINE = 'proof – computer-proofs not run, and the published baseline is unknown (the feed could not be read before the release), so a change to the computer code is not known; ask with --computer'

/** The computer proofs left for the night (src/shared/computerProofsDue.ts), beside rows-green.json. */
export function readDue(dir: string): ComputerDue | null {
  try {
    return parseDue(readFileSync(join(dir, COMPUTER_DUE_FILE), 'utf8'))
  } catch {
    return null
  }
}

export function writeDue(dir: string, due: ComputerDue | null): ComputerDue | null {
  const file = join(dir, COMPUTER_DUE_FILE)
  if (!due) rmSync(file, { force: true })
  else {
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, JSON.stringify(due, null, 2) + '\n')
  }
  return due
}

/**
 * How each screen row came out of a run that asked for them, for settleDue: a row untouched since its last pass
 * counts as passed; a red or stopped one as red, with its log; a skip for the screen, or a lane stopped, as left.
 */
export function screenVerdicts(results: readonly StepResult[], pathSkipped: ReadonlySet<string>, logDir: string): RowVerdict[] {
  return results
    .filter((r) => (SCREEN_ROWS as readonly string[]).includes(r.name))
    .map((r) =>
      r.outcome === 'passed' || pathSkipped.has(r.name)
        ? { name: r.name, verdict: 'passed' }
        : r.outcome === 'failed' || r.outcome === 'stopped'
          ? { name: r.name, verdict: 'red', log: join(logDir, `${r.name}.log`) }
          : { name: r.name, verdict: 'left' }
    )
}

/** The `whenAsked` steps a run leaves out: all of them, unless `--full` or an `--only` names one. */
export function whenAskedSkips(steps: readonly Step[], opts: { full: boolean; only?: string[] }): Map<string, string> {
  const out = new Map<string, string>()
  for (const s of steps) if (s.whenAsked && !opts.full && !opts.only?.includes(s.name)) out.set(s.name, `the building thread runs it before it lands (--full or --only ${s.name} to run it here)`)
  return out
}

// ---------------------------------------------------------------- the runner

export type Outcome = 'passed' | 'failed' | 'stopped' | 'not run' | 'skipped'

export interface StepResult {
  name: string
  outcome: Outcome
  ms: number
  exitCode?: number | null
  /** The last lines of the step's output, kept for the failure report. */
  tail?: string
  note?: string
  /** A passed step's flakes, by name: the steps its own rerun passed after a first failure (scripts/lib/legRerun.ts) */
  flakes?: string[]
}

export interface Report {
  ok: boolean
  ms: number
  results: StepResult[]
}

export interface RunnerEvents {
  onStart?: (step: Step) => void
  onFinish?: (result: StepResult) => void
  /** A failed row about to run its second try, alone (`retry`). */
  onRetry?: (step: Step, first: StepResult) => void
}

export type RunOne = (step: Step, signal: AbortSignal) => Promise<{ exitCode: number | null; tail: string }>

export const SECOND_TRY_PASSED = 'passed on the second try'
export const SECOND_TRY_FAILED = 'failed twice'

/**
 * Runs the steps lane by lane: each lane in array order, all lanes at once.
 * The first failure stops the gate: nothing more starts, the running steps
 * are aborted and reported as `stopped`, the rest as `not run`. With
 * `retry` (the proofs after a release) a failure stops nothing: every
 * other row runs, then each failed row runs once more, alone and one at a
 * time, and is reported by its second try ("passed on the second try" or
 * "failed twice").
 */
export async function runSteps(
  steps: readonly Step[],
  runOne: RunOne,
  events: RunnerEvents = {},
  skipped: Map<string, string> = new Map(),
  opts: { retry?: boolean } = {}
): Promise<Report> {
  const t0 = Date.now()
  const results = new Map<string, StepResult>()
  const controller = new AbortController()
  let failed = false
  const retries: Step[] = []
  const lanes = new Map<string, Step[]>()
  for (const step of steps) {
    if (skipped.has(step.name)) {
      const r: StepResult = { name: step.name, outcome: 'skipped', ms: 0, note: skipped.get(step.name) }
      results.set(step.name, r)
      events.onFinish?.(r)
      continue
    }
    lanes.set(step.lane, [...(lanes.get(step.lane) ?? []), step])
  }
  const runStep = async (step: Step): Promise<StepResult> => {
    events.onStart?.(step)
    const start = Date.now()
    // The cap aborts the step alone, through the same kill a failure uses.
    const cap = step.capMs ? new AbortController() : null
    const capTimer = cap ? setTimeout(() => cap.abort(), step.capMs) : undefined
    const signal = cap ? AbortSignal.any([controller.signal, cap.signal]) : controller.signal
    try {
      const { exitCode, tail } = await runOne(step, signal)
      const ms = Date.now() - start
      if (cap?.signal.aborted) return { name: step.name, outcome: 'failed', ms, exitCode, tail, note: `passed its ${fmtCap(step.capMs!)} cap` }
      if (exitCode === 0) {
        const flakes = flakesInLog(tail)
        return { name: step.name, outcome: 'passed', ms, ...(flakes.length ? { flakes, note: `${flakes.length} flake${flakes.length === 1 ? '' : 's'}` } : {}) }
      }
      if (controller.signal.aborted && failed) return { name: step.name, outcome: 'stopped', ms, exitCode, tail }
      return { name: step.name, outcome: 'failed', ms, exitCode, tail }
    } catch (err) {
      return {
        name: step.name,
        outcome: controller.signal.aborted && failed ? 'stopped' : 'failed',
        ms: Date.now() - start,
        exitCode: null,
        tail: err instanceof Error ? err.message : String(err),
        ...(cap?.signal.aborted ? { note: `passed its ${fmtCap(step.capMs!)} cap` } : {})
      }
    } finally {
      clearTimeout(capTimer)
    }
  }
  const done = new Map<string, Promise<void>>()
  const runLane = async (queue: Step[]): Promise<void> => {
    const after = LANE_AFTER[queue[0].lane]
    if (after && after !== queue[0].lane) await done.get(after)
    for (const step of queue) {
      if (failed) {
        results.set(step.name, { name: step.name, outcome: 'not run', ms: 0 })
        continue
      }
      const result = await runStep(step)
      if (result.outcome === 'failed' && opts.retry) {
        retries.push(step)
        results.set(step.name, result)
        continue
      }
      if (result.outcome === 'failed' && !failed) {
        failed = true
        controller.abort()
      }
      results.set(step.name, result)
      events.onFinish?.(result)
    }
  }
  // every lane's promise is known before any waits on another's
  let release!: () => void
  const ready = new Promise<void>((r) => (release = r))
  for (const [lane, queue] of lanes) done.set(lane, ready.then(() => runLane(queue)))
  release()
  await Promise.all(done.values())
  // The second tries, in the order the steps are listed, one at a time.
  for (const step of steps.filter((s) => retries.includes(s))) {
    const first = results.get(step.name)!
    events.onRetry?.(step, first)
    const second = await runStep(step)
    const result: StepResult =
      second.outcome === 'passed'
        ? { ...second, ms: first.ms + second.ms, note: [SECOND_TRY_PASSED, second.note].filter(Boolean).join(', ') }
        : { ...second, ms: first.ms + second.ms, note: [SECOND_TRY_FAILED, second.note].filter(Boolean).join(', ') }
    if (result.outcome === 'failed') failed = true
    results.set(step.name, result)
    events.onFinish?.(result)
  }
  const ordered = steps.map((s) => results.get(s.name)!).filter(Boolean)
  return { ok: !failed, ms: Date.now() - t0, results: ordered }
}

/** The command line a step runs: a `json` step adds vitest's JSON reporter beside the default one. */
export function stepArgs(step: Step, logDir: string): { args: string[]; jsonFile: string | null } {
  if (!step.json) return { args: step.args, jsonFile: null }
  const jsonFile = join(logDir, `${step.name}.json`)
  return { args: [...step.args, '--reporter=default', '--reporter=json', `--outputFile=${jsonFile}`], jsonFile }
}

/** What the gate reads of vitest's JSON report. */
export interface JsonReport {
  success?: boolean
  numTotalTests?: number
  numPassedTests?: number
  numFailedTests?: number
  numFailedTestSuites?: number
  testResults?: { name?: string; status?: string; message?: string; assertionResults?: { fullName?: string; status?: string; failureMessages?: string[] }[] }[]
}

/** How many of them a tail names: with the lines after them, inside the 20 a landing's HELD answer quotes. */
const FAILED_TESTS_MAX = 6

const relTo = (repo: string, name: string): string => (name.startsWith(`${repo}/`) ? name.slice(repo.length + 1) : name)

/**
 * A red row's failed tests from vitest's report, each by its file and its name with the first line of what it
 * threw, for the end of the row's tail: vitest's own output puts them above a diff and a code frame, which push the
 * name out of the lines a landing quotes (merge_branch's HELD answer; src/shared/gate.ts `failedTestsOf` reads them
 * back). A file that failed with no test (it would not load) is named by its own message. None when the report
 * holds no failure.
 */
export function failedTests(report: JsonReport | null, repo: string): string[] {
  const out: string[] = []
  let more = 0
  for (const f of report?.testResults ?? []) {
    const file = relTo(repo, f.name ?? '')
    const failed = (f.assertionResults ?? []).filter((a) => a.status === 'failed')
    const rows = failed.length
      ? failed.map((a) => ({ name: `${file} > ${a.fullName ?? ''}`, why: a.failureMessages?.[0] }))
      : f.status === 'failed'
        ? [{ name: file, why: f.message }]
        : []
    for (const row of rows) {
      if (out.length >= FAILED_TESTS_MAX * 2) {
        more++
        continue
      }
      out.push(`FAIL ${row.name}`)
      const why = (row.why ?? '').split('\n').find((l) => l.trim())?.trim()
      out.push(`  ${why ? (why.length > 300 ? `${why.slice(0, 299)}…` : why) : 'no message'}`)
    }
  }
  if (more) out.push(`and ${more} more`)
  return out.length ? [FAILED_TESTS_HEAD, ...out] : []
}

/**
 * The files of a row that names them (`files`) which its report does not show run: absent from it, or with no test
 * passed (every one skipped). Null when there is no report to read.
 */
export function unrunFiles(files: readonly string[], report: JsonReport | null, repo: string): string[] | null {
  if (!report?.testResults) return null
  const ran = new Set(
    report.testResults.filter((f) => (f.assertionResults ?? []).some((a) => a.status === 'passed')).map((f) => relTo(repo, f.name ?? ''))
  )
  return files.filter((f) => !ran.has(f))
}

/**
 * A row that names its files, green: red when its report does not show every one of them run, and by name. A
 * guard that could not run never passes for the rules it holds; a report that cannot be read proves nothing ran.
 */
export function judgeFiles(step: Pick<Step, 'name' | 'files'>, judged: { exitCode: number | null; tail: string }, report: JsonReport | null, repo: string): { exitCode: number | null; tail: string } {
  if (!step.files?.length) return judged
  // Red already: the files that ran no test at all (none passed, none failed) are named beside its failures, so a
  // missing rule file is never hidden by another's.
  if (judged.exitCode !== 0) {
    const ran = new Set((report?.testResults ?? []).filter((f) => (f.assertionResults ?? []).some((a) => a.status === 'passed' || a.status === 'failed')).map((f) => relTo(repo, f.name ?? '')))
    const unrun = report?.testResults ? step.files.filter((f) => !ran.has(f)) : null
    return unrun?.length ? { ...judged, tail: `${judged.tail}\nError: also, ${unrun.length} of its ${step.files.length} files ran no test: ${unrun.slice(0, 6).join(', ')}${unrun.length > 6 ? `, and ${unrun.length - 6} more` : ''}.` } : judged
  }
  const unrun = unrunFiles(step.files, report, repo)
  const note =
    unrun === null
      ? `Error: ${step.name} exited green but its report could not be read, so none of its ${step.files.length} files is known to have run: no pass`
      : unrun.length
        ? `Error: ${step.name} exited green, but ${unrun.length} of its ${step.files.length} files ran no test: ${unrun.slice(0, 6).join(', ')}${unrun.length > 6 ? `, and ${unrun.length - 6} more` : ''}. A rule file that did not run holds nothing: no pass`
        : null
  return note ? { exitCode: 1, tail: judged.tail.trim() ? `${judged.tail}\n${note}` : note } : judged
}

export function readJsonReport(file: string | null): JsonReport | null {
  if (!file) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as JsonReport
  } catch {
    return null
  }
}

/**
 * A step with a JSON report (vitest): the report decides when the reporter
 * died before its summary and the exit and the output disagree. An output
 * that ends in vitest's own summary stands as it is: the JSON report's
 * `success` counts failed tests alone, never an unhandled error, so a run
 * that printed "Errors 1 error" keeps its exit 1. On the box (2026-10-27) `vitest run` exited
 * 1 with nothing printed while the same files passed under another reporter
 * or pool: a report saying every test passed makes the step pass and the
 * tail say so; a report with failures names them when the output did not;
 * no report and no output names the one cause that leaves both empty, the
 * workers never started (the host's pids cap). A green exit is itself.
 */
/** Vitest's own summary line: the reporter lived to the end. */
export const VITEST_SUMMARY = /\bTest Files\b/

export function judgeReport(
  exitCode: number | null,
  tail: string,
  report: JsonReport | null,
  printedSummary: boolean = VITEST_SUMMARY.test(tail)
): { exitCode: number | null; tail: string } {
  if (exitCode === 0) return { exitCode, tail }
  // The reporter lived to print its summary (seen anywhere in the output,
  // not only the kept tail): the exit is vitest's own word (failed tests,
  // or an unhandled error the JSON report does not count).
  if (printedSummary) return { exitCode, tail }
  if (report?.success === true) {
    const n = report.numPassedTests ?? report.numTotalTests ?? 0
    const note = `vitest exited ${exitCode ?? 'by signal'} after the tests ran; its JSON report says all ${n} passed, so the step passes`
    return { exitCode: 0, tail: tail.trim() ? `${tail}\n${note}` : note }
  }
  if (report?.success === false) {
    if (tail.trim()) return { exitCode, tail }
    const failed = (report.testResults ?? []).flatMap((f) =>
      (f.assertionResults ?? []).filter((a) => a.status === 'failed').map((a) => `FAIL ${f.name ?? ''} > ${a.fullName ?? ''}`)
    )
    return { exitCode, tail: [`vitest printed nothing; its JSON report lists ${report.numFailedTests ?? failed.length} failed`, ...failed.slice(0, 20)].join('\n') }
  }
  if (!tail.trim()) return { exitCode: exitCode ?? 1, tail: 'vitest printed nothing and wrote no report: its workers never started (the host at its pids cap, or the pool could not spawn)' }
  return { exitCode, tail }
}

/**
 * A vitest row whose only faults are timeouts runs once more: vitest's own
 * worker RPC timing out, or a test or a hook past its limit. Under load (the
 * box at 30 to 45, 2026-11-30) a fork busy past the RPC's 60 s timer left
 * `[vitest-worker]: Timeout calling "onTaskUpdate"` unanswered: every test
 * passed, the one unhandled error failed the row and the release. A test
 * that takes a second alone can pass its 20 s limit the same way, and since
 * the guards row holds every batch thread's landing (docs/agents/
 * review-before-merge.md "Guards at every landing"), a slow box must not hold
 * them all. 'rerun' only when the report holds tests and accounts for every
 * failure it counts, each failed test failed on its time alone ("Test timed
 * out in 20000ms"), each file that failed without a failed test of its own
 * on a hook's time, and every unhandled error vitest caught is an RPC timeout.
 * A failed assertion, a file that would not load, a timeout carrying a real
 * error (`onUnhandledError with "…"`), a source error or any other unhandled
 * error (the DOM teardown's "window is not defined") fails. The second run's
 * word stands, whatever it is.
 */
const CAUGHT = /Vitest caught (\d+) unhandled errors? during the test run/
const RPC_TIMEOUT = /^\w*Error: \[vitest-worker\]: Timeout calling "(\w+)"\s*$/gm
const TIME_LIMIT = /^(?:\w*Error: )?(?:Test|Hook) timed out in \d+ms\b/

export function rerunVerdict(exitCode: number | null, output: string, report: JsonReport | null): 'fail' | 'rerun' {
  if (exitCode === 0 || !report || !report.numTotalTests || report.numFailedTests === undefined) return 'fail'
  if (/not related to your test files/.test(output)) return 'fail'
  const files = report.testResults ?? []
  const failed = files.flatMap((f) => (f.assertionResults ?? []).filter((a) => a.status === 'failed'))
  const bare = files.filter((f) => f.status === 'failed' && !(f.assertionResults ?? []).some((a) => a.status === 'failed'))
  // Every failure the report counts is one it shows.
  if (failed.length !== report.numFailedTests) return 'fail'
  if (files.filter((f) => f.status === 'failed').length !== (report.numFailedTestSuites ?? 0)) return 'fail'
  const onTime = (m: string | undefined): boolean => !!m && TIME_LIMIT.test(m.trim())
  if (!failed.every((a) => a.failureMessages?.length && a.failureMessages.every(onTime))) return 'fail'
  if (!bare.every((f) => onTime(f.message))) return 'fail'
  const caught = Number(CAUGHT.exec(output)?.[1] ?? 0)
  const timeouts = [...output.matchAll(RPC_TIMEOUT)].filter((m) => m[1] !== 'onUnhandledError')
  if (timeouts.length !== caught) return 'fail'
  return failed.length + bare.length + caught > 0 ? 'rerun' : 'fail'
}

/** Every step's process group still running, so a signal to the gate reaches
 *  what it started (release-publish's exit trap after a failed build). */
const liveGroups = new Set<number>()
/** Does the process group still hold a process (its leader may be gone)? */
function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Ends the step groups: each is told `sig`, given `waitMs` to go, and what
 * is left of any is killed (a step whose leader ended on the signal while
 * a worker of its ignored it). Groups started meanwhile are killed too:
 * the set is read again at the end.
 */
export async function endGroups(groups: Set<number>, sig: NodeJS.Signals, waitMs = 3000): Promise<void> {
  const tell = (how: NodeJS.Signals): void => {
    for (const pid of groups) {
      try {
        process.kill(-pid, how)
      } catch {
        /* already gone */
      }
    }
  }
  tell(sig)
  const began = Date.now()
  while ([...groups].some(groupAlive) && Date.now() - began < waitMs) await new Promise((r) => setTimeout(r, 50))
  tell('SIGKILL')
}

/**
 * The build barrier. When a run selects the `build` step, the proofs beside
 * it must not read `out/` until the build and its size check are done: a
 * stamp in out/bundle-map.json is no barrier, since a retry at the same HEAD
 * finds last run's valid stamp while the build rewrites `out/`. So the run
 * removes `<gate-dir>/build.done` at its start, touches it once `after`
 * passes (bundle-size, else the build), and names it to every step as
 * TEMP_CODE_SOAK_BUILD_DONE (scripts/lib/gateBuild.ts waits on it). A run
 * without the build keeps the caller's variable, else the stamp check.
 */
export function buildBarrier(steps: readonly Step[], dir: string): { file: string; after: string } | null {
  if (!steps.some((s) => s.name === 'build')) return null
  return { file: join(dir, 'build.done'), after: steps.some((s) => s.name === 'bundle-size') ? 'bundle-size' : 'build' }
}

function realOf(dir: string): string {
  try {
    return realpathSync(dir)
  } catch {
    return dir
  }
}

/** Spawns one step, streams its output to a log file (and stdout when verbose), keeps the tail. */
export function spawnStep(opts: { repo: string; logDir: string; verbose: boolean; tailLines?: number; env?: Record<string, string> }): RunOne {
  const tailLines = opts.tailLines ?? 60
  // vitest names a file by its real path: the repo's, to tell a file's own path from it.
  const realRepo = realOf(opts.repo)
  // A vitest row whose only fault is vitest's own RPC timeout runs once more (rerunVerdict); the second run's word stands.
  return async (step, signal) => {
    const first = await once(step, signal, false)
    if (first.exitCode === 0 || !first.jsonFile || signal.aborted) return first.result
    if (rerunVerdict(first.exitCode, readFileSync(first.logFile, 'utf8'), readJsonReport(first.jsonFile)) === 'fail') return first.result
    const line = `${step.name}: its only faults were timeouts (vitest's worker RPC, or a test or a hook past its limit), so the row runs once more`
    console.log(line)
    const second = await once(step, signal, true)
    return { exitCode: second.result.exitCode, tail: `${line}\n${second.result.tail}` }
  }

  function once(step: Step, signal: AbortSignal, again: boolean): Promise<{ result: { exitCode: number | null; tail: string }; exitCode: number | null; logFile: string; jsonFile: string | null }> {
    return new Promise((resolvePromise) => {
      mkdirSync(opts.logDir, { recursive: true })
      const logFile = join(opts.logDir, `${step.name}.log`)
      const { args, jsonFile } = stepArgs(step, opts.logDir)
      if (jsonFile) rmSync(jsonFile, { force: true })
      // The rerun appends, so the log keeps the first run's error.
      ;(again ? appendFileSync : writeFileSync)(logFile, `${again ? '\n--- run again ---\n' : ''}$ ${step.cmd} ${args.join(' ')}\n`)
      // Its own process group, so stopping a step stops what it spawned
      // (bun run → npm → tsc) and not just the first process.
      const child = spawn(step.cmd, args, {
        cwd: opts.repo,
        env: { ...plainEnv(), ...opts.env, ...step.env, FORCE_COLOR: '0', NO_COLOR: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32'
      })
      if (child.pid && process.platform !== 'win32') liveGroups.add(child.pid)
      const kill = (sig: NodeJS.Signals): void => {
        try {
          if (child.pid && process.platform !== 'win32') process.kill(-child.pid, sig)
          else child.kill(sig)
        } catch {
          /* already gone */
        }
      }
      const lines: string[] = []
      let partial = ''
      let printedSummary = false
      const onData = (chunk: Buffer): void => {
        const text = chunk.toString()
        appendFileSync(logFile, text)
        if (opts.verbose) for (const l of text.split('\n').filter(Boolean)) process.stdout.write(`[${step.name}] ${l}\n`)
        partial += text
        const parts = partial.split('\n')
        partial = parts.pop() ?? ''
        // The summary is read off whole lines: a chunk boundary may fall inside it.
        if (jsonFile && !printedSummary) printedSummary = parts.some((l) => VITEST_SUMMARY.test(l))
        lines.push(...parts)
        if (lines.length > tailLines) lines.splice(0, lines.length - tailLines)
      }
      child.stdout.on('data', onData)
      child.stderr.on('data', onData)
      const onAbort = (): void => {
        kill('SIGTERM')
        setTimeout(() => kill('SIGKILL'), 5000).unref()
      }
      signal.addEventListener('abort', onAbort, { once: true })
      child.on('error', (err) => {
        signal.removeEventListener('abort', onAbort)
        resolvePromise({ result: { exitCode: null, tail: `${err.message}\n(log: ${logFile})` }, exitCode: null, logFile, jsonFile })
      })
      child.on('close', (code, sig) => {
        // A group whose leader has gone may still hold what it started: it stays on the list until none is left.
        if (child.pid && !groupAlive(child.pid)) liveGroups.delete(child.pid)
        signal.removeEventListener('abort', onAbort)
        if (partial) lines.push(partial)
        const tailText = lines.slice(-tailLines).join('\n')
        const report = readJsonReport(jsonFile)
        const read = judgeReport(code ?? (sig ? 1 : null), tailText, report, printedSummary || VITEST_SUMMARY.test(tailText))
        const named = read.exitCode === 0 ? [] : failedTests(report, realRepo)
        const judged = judgeFiles(step, named.length ? { ...read, tail: [read.tail, ...named].join('\n') } : read, report, realRepo)
        resolvePromise({ result: { exitCode: judged.exitCode, tail: `${judged.tail}\n(full log: ${logFile})` }, exitCode: judged.exitCode, logFile, jsonFile })
      })
    })
  }
}

// ---------------------------------------------------------------- reporting

export function fmtMs(ms: number): string {
  return ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 1000)}s`
}

const MARK: Record<Outcome, string> = { passed: '✓', failed: '✗', stopped: '■', 'not run': '·', skipped: '–' }

/** The per-step table and, on failure, the failed step's log tail. */
export function formatReport(report: Report): string {
  const width = Math.max(...report.results.map((r) => r.name.length), 4)
  const lines = report.results.map((r) => {
    const time = r.outcome === 'not run' || r.outcome === 'skipped' ? '' : fmtMs(r.ms).padStart(6)
    const note = r.note ? `  ${r.note}` : r.exitCode != null && r.outcome !== 'passed' ? `  exit ${r.exitCode}` : ''
    return [`  ${MARK[r.outcome]} ${r.name.padEnd(width)} ${time.padStart(6)}  ${r.outcome}${note}`, ...(r.flakes ?? []).map((f) => `      flake: ${f}`)].join('\n')
  })
  const failed = report.results.filter((r) => r.outcome === 'failed')
  for (const r of failed) {
    if (r.tail) lines.push('', `--- ${r.name} (last lines) ---`, r.tail, `--- end ${r.name} ---`)
  }
  lines.push('', `${report.ok ? 'gate passed' : `gate failed: ${failed.map((r) => r.name).join(', ')}`} in ${fmtMs(report.ms)}`)
  return lines.join('\n')
}

// ---------------------------------------------------------------- the CLI

export interface GateOptions {
  repo: string
  tiers: Set<Tier>
  since?: string
  full: boolean
  only?: string[]
  skip?: string[]
  verbose: boolean
  /** The proofs after a release (release-publish.sh): the publish rows whose
   *  paths changed since this ref ('' runs them all), a failed row retried
   *  once alone, nothing stopped, and the proofs phase's lines. */
  afterRelease?: string
  /** `--computer`: run the screen rows (the computer proofs) that a run otherwise leaves for asking (askedSkips). */
  computer?: boolean
  /** `--reuse`: leave out the rows this checkout's record says passed on this very commit (scripts/lib/gateRecord.ts). */
  reuse?: boolean
  /** The step list; STEPS unless a test names its own. */
  steps?: readonly Step[]
  /** Host and screen seams for runner tests. */
  platform?: NodeJS.Platform
  readScreen?: () => MacScreen | null
}

export function parseArgs(argv: string[]): Omit<GateOptions, 'repo'> {
  const opts: Omit<GateOptions, 'repo'> = { tiers: parseTier(undefined), full: false, verbose: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const value = (): string => {
      const v = argv[++i]
      if (v === undefined) throw new Error(`${a} needs a value`)
      return v
    }
    if (a === '--tier') opts.tiers = parseTier(value())
    else if (a.startsWith('--tier=')) opts.tiers = parseTier(a.slice(7))
    else if (a === '--since') opts.since = value()
    else if (a.startsWith('--since=')) opts.since = a.slice(8)
    else if (a === '--full') opts.full = true
    else if (a === '--verbose' || a === '-v') opts.verbose = true
    else if (a === '--after-release') opts.afterRelease = value()
    else if (a.startsWith('--after-release=')) opts.afterRelease = a.slice(16)
    else if (a === '--computer') opts.computer = true
    else if (a === '--reuse') opts.reuse = true
    else if (a === '--only') opts.only = value().split(',').filter(Boolean)
    else if (a === '--skip') opts.skip = value().split(',').filter(Boolean)
    else if (a === '--help' || a === '-h') {
      console.log(
        'usage: bun run gate [--tier commit|publish|all] [--since <ref>] [--after-release <ref>] [--full] [--only a,b] [--skip a,b] [--reuse] [--computer] [--verbose]'
      )
      process.exit(0)
    } else throw new Error(`unknown argument ${a}`)
  }
  return opts
}

/** The skip note of a row the record holds. */
export const PASSED_BEFORE = 'passed on this commit already (--reuse)'

const stamp = (): string => new Date().toTimeString().slice(0, 8)

/** A phase line's time, as release-publish.sh's `fmt` writes it: 71s, 4m12s. */
export function fmtPhase(ms: number): string {
  const s = Math.round(ms / 1000)
  return s >= 60 ? `${Math.floor(s / 60)}m${s % 60}s` : `${s}s`
}

/** The proofs phase's closing line: – when no row ran, ✗ when one is red. */
export function proofsPhaseLine(report: Report): string {
  const ran = report.results.some((r) => r.outcome !== 'skipped')
  return ran ? `phase ${report.ok ? '✓' : '✗'} proofs ${fmtPhase(report.ms)}` : 'phase – proofs skipped'
}

/**
 * The publish's due line: a change to the computer code since `release` marks the screen rows due on this release
 * (computer-due.json, for the Mac's night run); one already due, from an older release, still says so. Null when
 * nothing is due.
 */
function publishDue(dir: string, repo: string, head: string | undefined, release: string): string | null {
  if (!release) return DUE_UNKNOWN_LINE
  const what = computerChange(changedSinceOrNull(repo)(release))
  let version = ''
  try {
    version = (JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as { version?: string }).version ?? ''
  } catch { /* no version: the record stays as it was */ }
  const now = Date.now()
  const due = what && head && version ? writeDue(dir, markDue(readDue(dir), { version, head, release, what, at: now })) : readDue(dir)
  return due ? dueLine(due, now) : null
}

export async function gate(opts: GateOptions): Promise<Report> {
  const tiers = new Set(opts.tiers)
  const pulled = new Set<Tier>()
  const changed = opts.since ? changedPathsSince(opts.repo, opts.since) : null
  if (changed) {
    for (const [tier, hits] of tiersForPaths(changed)) {
      if (tiers.has(tier)) continue
      tiers.add(tier)
      pulled.add(tier)
      console.log(`${stamp()} + ${tier} tier: ${hits.length === 1 ? hits[0] : `${hits[0]} and ${hits.length - 1} more`} changed since ${opts.since}`)
    }
  }
  const after = opts.afterRelease !== undefined
  if (after) console.log('phase › proofs')
  const steps = selectSteps({ tiers, only: opts.only, skip: opts.skip }, opts.steps)
  const dir = gateDir(opts.repo)
  const head = headOf(opts.repo)
  // The record of an earlier green run here, when asked for and still of this commit; then it goes, and a green end writes it anew.
  const began = exactCommit(opts.repo)
  const refused = !opts.reuse ? null : opts.full ? '--full runs every row' : head ? recordRefusal(opts.repo, dir, head) : 'no commit'
  if (refused) console.log(`${stamp()} nothing reused: ${refused}`)
  const held = opts.reuse && !refused ? readRecord(dir)!.rows : []
  dropRecord(dir)
  // A build taken from the record is done: the proofs read its stamp, and wait for no done file.
  const barrier = buildBarrier(steps.filter((s) => !held.includes(s.name)), dir)
  if (barrier) rmSync(barrier.file, { force: true })
  const pathSkipped = after ? rowSkips(steps, opts.afterRelease!, readRowsGreen(dir), (sha) => isAncestor(opts.repo, sha), changedSinceOrNull(opts.repo)) : new Map<string, string>()
  // a row left out for its paths says so, whatever else would skip it
  const skipped = new Map([...macOnlySkips(steps, opts.platform), ...atPublishSkips(steps, pulled), ...whenAskedSkips(steps, opts), ...askedSkips(steps, opts), ...commitPathSkips(steps, opts.since, changed), ...pathSkipped])
  for (const [name, note] of screenOnlySkips(
    steps.filter((s) => !skipped.has(s.name)),
    opts.readScreen ?? (() => readMacScreen(join(dir, 'logs'))),
    opts.platform
  )) skipped.set(name, note)
  let hash: string | undefined
  const hashStep = steps.find((s) => s.hashSkip)
  if (hashStep) {
    hash = typecheckHash(opts.repo)
    if (shouldSkipTypecheck({ full: opts.full, hash, stored: readStoredHash(dir) })) {
      skipped.set(hashStep.name, 'no .ts/.tsx/.json change since the last green run (--full to force)')
    }
  }
  for (const s of steps) if (held.includes(s.name) && !skipped.has(s.name)) skipped.set(s.name, PASSED_BEFORE)
  console.log(`${stamp()} gate: ${[...tiers].join('+')} tier${tiers.size > 1 ? 's' : ''}, ${steps.length} step${steps.length === 1 ? '' : 's'}: ${steps.map((s) => s.name).join(', ')}`)
  if (after && pathSkipped.size) console.log(`${stamp()} ${steps.length - pathSkipped.size} of ${steps.length} rows touched since ${opts.afterRelease}; untouched: ${[...pathSkipped.keys()].join(', ')}`)
  const tty = Boolean(process.stdout.isTTY) && !opts.verbose
  const running = new Map<string, number>()
  let ticker: NodeJS.Timeout | undefined
  const clear = (): void => {
    if (tty) process.stdout.write('\x1b[2K\r')
  }
  const draw = (): void => {
    if (!tty || running.size === 0) return
    const now = Date.now()
    clear()
    process.stdout.write(`› running: ${[...running].map(([n, t]) => `${n} ${fmtMs(now - t)}`).join(' · ')}`)
  }
  if (tty) ticker = setInterval(draw, 1000)
  const report = await runSteps(
    steps,
    spawnStep({ repo: opts.repo, logDir: join(dir, 'logs'), verbose: opts.verbose, ...(barrier ? { env: { TEMP_CODE_SOAK_BUILD_DONE: barrier.file } } : {}) }),
    {
      onStart: (step) => {
        running.set(step.name, Date.now())
        if (!tty) console.log(`${stamp()} › ${step.name}`)
        draw()
      },
      onFinish: (r) => {
        if (barrier && r.name === barrier.after && r.outcome === 'passed') {
          mkdirSync(dir, { recursive: true })
          writeFileSync(barrier.file, `${new Date().toISOString()}\n`)
        }
        running.delete(r.name)
        clear()
        const time = r.outcome === 'not run' || r.outcome === 'skipped' ? '' : ` ${fmtMs(r.ms)}`
        console.log(`${stamp()} ${MARK[r.outcome]} ${r.name}${time} ${r.outcome}${r.note ? `: ${r.note}` : ''}`)
        for (const f of r.flakes ?? []) console.log(`  flake: ${f}`)
        draw()
      },
      onRetry: (step, first) => {
        // the first try's log stays beside the second's
        const log = join(dir, 'logs', `${step.name}.log`)
        if (existsSync(log)) renameSync(log, join(dir, 'logs', `${step.name}.first.log`))
        console.log(`${stamp()} ↻ ${step.name} ${first.note ?? 'failed'}: running it once more, alone`)
      }
    },
    skipped,
    { retry: after }
  )
  if (ticker) clearInterval(ticker)
  clear()
  console.log(formatReport(report))
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'last-run.json'),
    JSON.stringify({ at: new Date().toISOString(), tiers: [...tiers], ok: report.ok, ms: report.ms, steps: report.results.map(({ tail: _t, ...r }) => r) }, null, 2) + '\n'
  )
  if (head) storeRowsGreen(dir, head, report.results, steps)
  // A run that asked for the screen rows (the Mac's night run, or a master's --computer) settles what was due.
  const asked = steps.some((s) => s.screen) && askedSkips(steps, opts).size === 0
  const before = readDue(dir)
  if (asked && before) writeDue(dir, settleDue(before, screenVerdicts(report.results, new Set(pathSkipped.keys()), join(dir, 'logs')), Date.now()))
  if (after) {
    // Due only where a screen row was left for asking: `--computer`, or an `--only` naming them all, ran them.
    const left = [...askedSkips(steps, opts).keys()].some((name) => report.results.find((r) => r.name === name)?.note === ASK_COMPUTER)
    const due = left ? publishDue(dir, opts.repo, head, opts.afterRelease!) : null
    for (const line of proofLines(report, join(dir, 'logs'), opts.afterRelease!, new Set(pathSkipped.keys()), due)) console.log(line)
    console.log(proofsPhaseLine(report))
  }
  if (report.ok && hash && hashStep && (report.results.find((r) => r.name === hashStep.name)?.outcome === 'passed')) {
    storeHash(dir, hash)
  }
  if (report.ok) {
    const none = writeRecord(opts.repo, dir, began, [...held, ...report.results.filter((r) => r.outcome === 'passed').map((r) => r.name)])
    if (none) console.log(`${stamp()} no record left for a release: ${none}`)
  }
  return report
}

if (import.meta.main) {
  const repo = resolve(import.meta.dir, '..')
  let opts: Omit<GateOptions, 'repo'>
  try {
    opts = parseArgs(process.argv.slice(2))
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(2)
  }
  // The gate does not leave before its steps have: a caller that stopped it reuses the checkout next (the app's
  // landing, gateRun.ts, which waits 5 s for this). Once told to stop, only the stop exits the process.
  let stopping = false
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    process.on(sig, () => {
      if (stopping) return
      stopping = true
      void endGroups(liveGroups, sig).then(() => process.exit(sig === 'SIGINT' ? 130 : 143))
    })
  }
  // On every way out, what a step left running is ended first: a red step stops its siblings, and a worker of
  // one that ignored the signal would run on in the checkout after the gate has answered.
  const leave = (code: number): void => {
    if (stopping) return
    stopping = true
    void endGroups(liveGroups, 'SIGTERM').then(() => process.exit(code))
  }
  gate({ repo, ...opts }).then(
    (report) => leave(report.ok ? 0 : 1),
    (err) => {
      console.error(err instanceof Error ? err.message : String(err))
      leave(2)
    }
  )
}
