import { z } from 'zod'
import { kindWords, type BoundKind } from './computerKind'
import type { SetupStepRow } from './contract-devices'
import type { Readiness, ReadyCheck, ReadyRow } from './readiness'
import { syncKindWords, type SyncStatus } from './syncStatus'

/**
 * One setup record, one checklist on both computers (plan two, "One-stop setup"; docs/agents/pc-setup.md "One
 * checklist"). The computer being set up folds what it knows into rows: its link steps (devices/setup/useLink.ts),
 * the kind the giver's manifest gave it, the first round of each sync leg it runs, and its own Ready for work read
 * (readiness.ts). It writes them to the box as `setup.run.<envId>` (devices/setup/run.ts), and the giver's page of
 * that computer draws the same rows, so the checklist stands while the computer is away.
 *
 * A row is waiting, working, done, failed (with its reason), `needs` him at that computer (a grant macOS asks for
 * there; its line says where to click), or skipped (a fact that is neither). The run is done when every row is done
 * or skipped; it ends on Ready for work.
 */

/** The steps in the order the checklist draws them. The link steps lead; `sync:<kind>` rows sit where `sync` is. */
export const RUN_STEPS = ['link', 'allow', 'kind', 'accounts', 'lifeos', 'work', 'folders', 'sync', 'tools', 'ghAuth', 'grants', 'checkouts', 'keeper', 'ready'] as const
export type RunStepBase = (typeof RUN_STEPS)[number]
/** A synced kind's first round is a row of its own: `sync:memory`. */
export type RunStep = Exclude<RunStepBase, 'sync'> | `sync:${string}`

export const RUN_STATES = ['waiting', 'working', 'done', 'failed', 'needs', 'skipped'] as const
export type RunState = (typeof RUN_STATES)[number]

export const RunRowSchema = z.object({
  step: z.string().min(1).max(48),
  state: z.enum(RUN_STATES),
  /** The row's own words where its title says too little: the kind, the tools missing, where to click. */
  line: z.string().max(300).optional(),
  /** A failed row's reason. */
  reason: z.string().max(500).optional(),
  /**
   * The readiness checks behind this row whose fix is a press from afar (Install, Sign in, Clone all, Turn on): their
   * names alone, never a fix's params, which may be long (Clone all's projects). The window reads each fix from that
   * computer's `host.readiness` when it draws the press. Absent in a record from before the presses: the row has none.
   */
  fixes: z.array(z.string().min(1).max(32)).max(8).optional()
})
export type RunRow = Omit<z.infer<typeof RunRowSchema>, 'step'> & { step: RunStep }

export const SetupRunSchema = z.object({
  /** The computer being set up. */
  envId: z.string().min(1).max(64),
  /** Its name, as it says it. */
  name: z.string().min(1).max(120),
  /** The giver's name, from the link. */
  giver: z.string().min(1).max(120),
  startedAt: z.number(),
  /** The computer's clock at its last write. */
  at: z.number(),
  rows: z.array(RunRowSchema).max(40),
  /** Left by him on either side: the checklist stops showing until picked up. */
  leftAt: z.number().nullable().optional()
})
export type SetupRun = Omit<z.infer<typeof SetupRunSchema>, 'rows'> & { rows: RunRow[] }

const baseOf = (step: RunStep): RunStepBase => (step.startsWith('sync:') ? 'sync' : (step as RunStepBase))
const order = (step: RunStep): number => RUN_STEPS.indexOf(baseOf(step))

/** What the computer knows past its link steps, each null while it does not know yet. */
export interface RunFacts {
  /** The kind the giver's newest manifest gave it. */
  kind: BoundKind | null
  /** This computer's own sync records (`host` is its own id); kinds off are not its to run. */
  sync: readonly SyncStatus[] | null
  readiness: Readiness | null
}

/** A synced kind's first round: done once a round went through, failed on a refusal, a failure or a conflict. */
function syncRow(kind: string, records: readonly SyncStatus[]): RunRow | null {
  const on = records.filter((r) => r.state !== 'off')
  if (on.length === 0) return null
  const step: RunStep = `sync:${kind}`
  const bad = on.find((r) => r.state === 'failed' || r.state === 'not-allowed' || r.state === 'conflict')
  if (bad) return { step, state: 'failed', reason: bad.detail ?? (bad.state === 'conflict' ? 'Some items differ on both sides.' : 'The last round did not go through.') }
  if (on.every((r) => r.at !== null)) return { step, state: 'done' }
  if (on.some((r) => r.state === 'syncing')) return { step, state: 'working' }
  return { step, state: on.every((r) => r.state === 'offline') ? 'waiting' : 'working' }
}

const READY_STATE: Record<ReadyRow['state'], RunState> = { ready: 'done', needs: 'needs', none: 'skipped', unknown: 'waiting' }

/** Several readiness rows as one: the worst of them, the line of the first that needs him, the checks a press fixes. */
function foldReady(step: RunStep, rows: readonly ReadyRow[]): RunRow | null {
  if (rows.length === 0) return null
  const states = rows.map((r) => READY_STATE[r.state])
  const worst = (['needs', 'waiting', 'done', 'skipped'] as const).find((s) => states.includes(s)) ?? 'skipped'
  const first = rows.find((r) => READY_STATE[r.state] === worst)
  if (worst === 'done' || worst === 'skipped') return { step, state: worst }
  const needs = rows.filter((r) => r.state === 'needs')
  const missing = needs.map((r) => r.title)
  const fixes = needs.filter((r) => r.fix).map((r) => r.check)
  const line = step === 'tools' && missing.length ? `Missing: ${missing.join(', ')}` : first?.line
  return { step, state: worst, ...(line !== undefined ? { line } : {}), ...(fixes.length ? { fixes } : {}) }
}

const TOOLS: readonly ReadyCheck[] = ['bun', 'node', 'git', 'gh']
const GRANTS: readonly ReadyCheck[] = ['accessibility', 'screenRecording']
/** The readiness rows the checklist names on their own; the rest stand behind Ready for work. */
const OWN_ONLY: readonly ReadyCheck[] = [...TOOLS, 'ghAuth', 'checkouts']
const NAMED: Partial<Record<RunStep, readonly ReadyCheck[]>> = { tools: TOOLS, ghAuth: ['ghAuth'], grants: GRANTS, checkouts: ['checkouts'], keeper: ['keeper'] }

/**
 * The checklist, in order: the link steps as the computer keeps them, then its kind, each synced kind's first round,
 * and Ready for work's rows. A row it cannot judge yet waits; Ready for work is done when no readiness row needs him.
 */
export function runRows(steps: readonly SetupStepRow[], facts: RunFacts): RunRow[] {
  const rows: RunRow[] = steps.map((s) => ({ step: s.step, state: s.state, ...(s.reason ? { reason: s.reason } : {}) }))
  const allowed = steps.some((s) => s.step === 'allow' && s.state === 'done')
  rows.push(facts.kind ? { step: 'kind', state: 'done', line: kindWords(facts.kind) } : { step: 'kind', state: allowed ? 'working' : 'waiting' })
  if (facts.sync) {
    const kinds = [...new Set(facts.sync.map((r) => r.kind))]
    for (const kind of kinds) {
      const row = syncRow(
        kind,
        facts.sync.filter((r) => r.kind === kind)
      )
      if (row) rows.push(row)
    }
  }
  // Tools, the GitHub sign-in and checkouts are the giver's and his own computers' (a given or managed one gets none).
  const theirs = facts.kind === 'given' || facts.kind === 'managed'
  const ready = facts.readiness?.rows.filter((r) => !(theirs && OWN_ONLY.includes(r.check))) ?? null
  for (const [step, checks] of Object.entries(NAMED) as [RunStep, readonly ReadyCheck[]][]) {
    const row = ready ? foldReady(step, ready.filter((r) => checks.includes(r.check))) : null
    if (row) rows.push(row)
  }
  if (!ready) rows.push({ step: 'ready', state: 'waiting' })
  else {
    // Only the checks no row above names: a missing tool or grant is said once, on its own row.
    const named = new Set(Object.values(NAMED).flat())
    const needs = ready.filter((r) => r.state === 'needs' && !named.has(r.check)).length
    const before = rows.some((r) => r.state !== 'done' && r.state !== 'skipped')
    rows.push(needs ? { step: 'ready', state: 'needs', line: needs === 1 ? '1 check needs you' : `${needs} checks need you` } : { step: 'ready', state: before ? 'waiting' : 'done' })
  }
  return rows.sort((a, b) => order(a.step) - order(b.step))
}

const finished = (r: Pick<RunRow, 'state'>): boolean => r.state === 'done' || r.state === 'skipped'

/** Every row done or skipped. */
export const runDone = (rows: readonly Pick<RunRow, 'state'>[]): boolean => rows.length > 0 && rows.every(finished)

/** How far along: the rows done (skipped ones count) of all. */
export const runCount = (rows: readonly Pick<RunRow, 'state'>[]): { done: number; total: number } => ({ done: rows.filter(finished).length, total: rows.length })

/** Overview's line for a computer being set up: "Setting up, 7 of 12". Null when there is no run to show. */
export function runLine(run: Pick<SetupRun, 'rows' | 'leftAt'> | null | undefined): string | null {
  if (!run || run.leftAt || runDone(run.rows)) return null
  const { done, total } = runCount(run.rows)
  return `Setting up, ${done} of ${total}`
}

/** A row's title, the same on both computers. */
export function runTitle(step: RunStep, giver: string): string {
  if (step.startsWith('sync:')) return syncKindWords(step.slice('sync:'.length))
  switch (step as Exclude<RunStep, `sync:${string}`>) {
    case 'link':
      return 'Link to the box'
    case 'allow':
      return `Allow on ${giver}`
    case 'kind':
      return 'Kind'
    case 'accounts':
      return 'Accounts'
    case 'lifeos':
      return 'LifeOS'
    case 'work':
      return 'Work signed in to LifeOS'
    case 'folders':
      return 'Folders in Files'
    case 'tools':
      return 'Tools'
    case 'ghAuth':
      return 'GitHub sign-in'
    case 'grants':
      return 'Accessibility and Screen Recording'
    case 'checkouts':
      return 'Checkouts'
    case 'keeper':
      return 'Kept running'
    case 'ready':
      return 'Ready for work'
  }
}

/** The record as the box keeps it, read back: a row that does not read (a later lane's state) is dropped alone. */
export function readRun(raw: unknown): SetupRun | null {
  const rows = Array.isArray((raw as { rows?: unknown } | null)?.rows) ? ((raw as { rows: unknown[] }).rows) : []
  const run = SetupRunSchema.safeParse({ ...(raw as object), rows: rows.filter((r) => RunRowSchema.safeParse(r).success) })
  return run.success ? (run.data as SetupRun) : null
}
