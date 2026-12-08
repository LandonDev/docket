import type { Model } from './model'

/**
 * How long the operations a thread waits on have taken on this box, read
 * from runs that already happened (.temp-code/reports/eta/operations.md,
 * `operations/estimator-table.tsv`, 2026-10-21 to 2026-12-07): what the
 * estimator starts from before this host has timed a kind itself (docs/
 * agents/etas.md "Commands"). Each row counts for a few samples, so the
 * host's own runs soon outweigh it: the tree grows, and with it most of
 * these.
 */

const MIN = 60_000

/** A command's key (commands.ts `commandKey`): its run in seconds at the 10th, 50th and 90th percentile; a row with no spread measured has the middle alone. */
const COMMANDS: Record<string, [p10: number, p50: number, p90: number] | [p50: number]> = {
  'typecheck/changed': [60, 153, 300],
  'typecheck/unchanged': [5, 13, 164],
  typecheck_node: [102, 168, 240],
  typecheck_web: [35, 43, 65],
  'vitest/1/explicit': [1.6, 3.8, 11.3],
  'vitest/2-3/explicit': [1.5, 5, 17.8],
  'vitest/4-10/explicit': [2.1, 7.5, 28.7],
  'vitest/1/pattern': [2.6, 7, 41],
  'vitest/2-3/pattern': [3.1, 10.7, 43.3],
  'vitest/4-10/pattern': [6.1, 19.1, 85.8],
  'vitest/11+/pattern': [10.8, 51, 173],
  // Two readings: 7.4 min in the middle over five weeks, 20 min in the newest seven runs. The file count's rule (0.3 s a
  // test file, 2,700 files) sits between them, and is taken.
  'vitest/whole': [443, 810, 1700],
  'gate/guards': [15, 39, 55],
  'gate/commit': [47, 174, 300],
  'gate/publish': [50, 318, 450],
  build: [162, 198, 252],
  ui_preview: [2, 3, 7],
  journeys: [10, 42, 180],
  docket_walk: [12, 67, 400],
  e2e: [7, 45, 270],
  'e2e/remote-fence': [4.8],
  'e2e/meet': [108],
  'e2e/computer-win': [100],
  'e2e/updater': [136, 354, 923],
  'e2e/box-vm-edit': [284],
  'e2e/files-copy-edit': [222],
  'e2e/addon-grants': [218],
  'e2e/work-search': [48, 291, 1766],
  gen_swift: [2, 2, 3],
  bun_install: [1.1, 1.8, 5.4],
  git_worktree_add: [0.2, 1.2, 2.4],
  git_commit: [0.4, 1.9, 4.9],
  swift: [2.9, 6.8, 57]
}

/** How many samples a row of the table counts for. */
const OPERATION_WEIGHT = 6
/** The spread taken for a row that has none of its own (ln units): a run is within three times its middle either way, 8 times in 10. */
const OPERATION_SD = 0.85
const Z90 = 1.2816

/** Put the table into a model, under `cmd/<key>`, where the model knows nothing of a key yet. */
export function seedOperations(model: Model): void {
  for (const [key, row] of Object.entries(COMMANDS)) {
    if (model.get(`cmd/${key}`)) continue
    const [low, middle, high] = row.length === 3 ? row : [0, row[0], 0]
    const sd = row.length === 3 ? Math.max(Math.log(high / Math.max(low, 0.1)) / (2 * Z90), 0.2) : OPERATION_SD
    // Two samples a spread apart on either side of the middle: the key's middle and spread, and each parent's share of them.
    model.add(`cmd/${key}`, middle * 1_000 * Math.exp(sd), OPERATION_WEIGHT / 2)
    model.add(`cmd/${key}`, middle * 1_000 * Math.exp(-sd), OPERATION_WEIGHT / 2)
  }
}

/**
 * How long a batch step takes before this host has run one, counted as one
 * sample (operations.md §5.11, from the box's own runs: a batch's gate
 * 3.5 min in the middle, its release 7.9, a signed publish 6.9 on the Mac
 * and 3 more for the Windows leg, a deploy from a release 1.9).
 */
export const STEP_DEFAULT_MS: Record<string, number> = { gate: 4 * MIN, release: 8 * MIN, publish: 12 * MIN, deploy: 2 * MIN, shell: 5 * MIN, land: 4 * MIN }

/**
 * How a kind of run stretches with the box's load: `1 + slope × (load − 8)` past a 1-minute load of 8, flat below
 * (.temp-code/reports/eta/hardware-and-load.md §2, checked against its measured bands: every kind 1.30 at load
 * 20, 1.50 at 28, 1.70 at 36; a build 1.40 at 28). A typecheck is one thread a project, so it slows most; a proof
 * (an e2e script, a journey, a preview shot) waits on fixed timeouts and windows and does not stretch; git and an
 * install do not either.
 */
const LOAD_SLOPE: Record<string, number> = {
  typecheck: 0.05,
  typecheck_node: 0.05,
  typecheck_web: 0.05,
  tsc_other: 0.05,
  // A batch thread's landing: its check is a typecheck.
  land: 0.05,
  vitest: 0.03,
  bun_test: 0.03,
  gate: 0.025,
  release: 0.025,
  // A landing outside a batch: the commit tier of the gate.
  solo: 0.025,
  build: 0.02
}
const LOAD_FLAT = 8

/** What a run of `kind` (a command key's first part, a gate queue run's kind) is stretched by at a 1-minute load of `load`; 1 for a kind that does not stretch, and for a load not known. */
export function loadStretch(kind: string, load: number): number {
  const [head, rest] = kind.split('/')
  // A chain of commands stretches as the slowest-moving of them does.
  const slope = head === 'chain' ? Math.max(0, ...(rest ?? '').split('+').map((k) => LOAD_SLOPE[k] ?? 0)) : (LOAD_SLOPE[head] ?? 0)
  return load > LOAD_FLAT && slope ? 1 + slope * (load - LOAD_FLAT) : 1
}

const DAY = 24 * 3_600_000
/** The keys whose lengths grow with the tree: the whole typecheck rose fourfold in five weeks, the build threefold, the guards twofold (operations.md §5.5). */
const GROWS = /^(cmd\/(typecheck|tsc_other|build|gate|vitest\/whole|chain)\b|gate(\/|$)|landing$|bstep\/(gate|release)$)/

/** After how long a kept sample counts for half: a week for what grows with the tree, a month for the rest. */
export const halfLifeOf = (key: string): number => (GROWS.test(key) ? 7 * DAY : 30 * DAY)
