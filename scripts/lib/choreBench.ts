/**
 * The chore bench's own judgement (scripts/e2e-computer-chores.ts; docs/computer-protocol.md §21.8): when
 * it may start, what one run did to the person's screen, and the one result its three ways make — our
 * tools from a Mac thread, our tools from a box thread over the bridge, Codex's own cua_repl from a Codex
 * thread on the Mac — as one JSON file and one short markdown table.
 */
import { AwayStateSchema, awayKindSeen, awayRecordsOf } from '../../src/shared/away'
import type { BenchReport, BenchRun } from './computerBench'

// ── may it start ────────────────────────────────────────────────────────

/** The Mac's state the bench reads before it starts, and again between its ways. */
export interface ChorePreflight {
  /** whether the installed app has Away on for every Code workspace (repos and Chats); null when it could not be read */
  awayCode: boolean | null
  /** seconds since the Mac's last input (HIDIdleTime) */
  idleSeconds: number
  locked: boolean
  asleep: boolean
}

/** The idle gate: no input for two minutes before the bench drives the screen (the proofs' rule). */
export const CHORE_IDLE_S = 120

/** Null to start, else the line the bench refuses with. */
export function choreRefusal(p: ChorePreflight): string | null {
  if (p.awayCode === null) return "refused: the Mac's Away switch could not be read (is Docket installed and run once?)"
  if (!p.awayCode) return "refused: Away from computer is off for Code on this Mac; turn it on before the bench drives the screen"
  if (p.locked || p.asleep) return `refused: the Mac is ${p.locked ? 'locked' : 'asleep'}; the bench needs a drawn, unlocked screen`
  if (p.idleSeconds < CHORE_IDLE_S) return `refused: the Mac had input ${Math.round(p.idleSeconds)} s ago; the idle gate wants ${CHORE_IDLE_S} s with none`
  return null
}

/** Away for every Code workspace, from the settings row the installed app keeps (`away`, src/main/server/away.ts): one workspace's own switch is not enough for the bench. Null when unreadable. */
export function awayCodeOf(raw: string | null | undefined): boolean | null {
  if (!raw) return false
  try {
    const parsed = AwayStateSchema.safeParse(JSON.parse(raw))
    return parsed.success ? awayKindSeen(awayRecordsOf(parsed.data), 'code').on : null
  } catch {
    return null
  }
}

/** Seconds since the last input from `ioreg -c IOHIDSystem -d 4` (HIDIdleTime, in nanoseconds); null when absent. */
export function hidIdleSeconds(ioreg: string): number | null {
  const m = /"HIDIdleTime"\s*=\s*(\d+)/.exec(ioreg)
  return m ? Number(m[1]) / 1e9 : null
}

// ── what a run did to the screen ────────────────────────────────────────

export interface ScreenSample {
  /** the front app's pid */
  front: number
  x: number
  y: number
}

/**
 * Counts, from samples every 250 ms, each time the front went to another app than the person's (the front
 * at the run's start), and each time the pointer moved: a stretch of samples in motion is one move.
 * With the person away, every count is the run's.
 */
export class ScreenTally {
  frontTakes = 0
  pointerMoves = 0
  samples = 0
  private person: number | null = null
  private front: number | null = null
  private at: { x: number; y: number } | null = null
  private moving = false

  sample(s: ScreenSample): void {
    this.samples++
    if (this.person === null) this.person = s.front
    if (this.front !== null && s.front !== this.front && s.front !== this.person) this.frontTakes++
    this.front = s.front
    const moved = this.at !== null && Math.hypot(s.x - this.at.x, s.y - this.at.y) > 1
    if (moved && !this.moving) this.pointerMoves++
    this.moving = moved
    this.at = { x: s.x, y: s.y }
  }

  result(): NonNullable<BenchRun['screen']> {
    return { frontTakes: this.frontTakes, pointerMoves: this.pointerMoves, samples: this.samples }
  }
}

// ── the one result ──────────────────────────────────────────────────────

export type ChoreWay = 'mac' | 'box' | 'codex'
export const CHORE_WAYS: readonly ChoreWay[] = ['mac', 'box', 'codex']
export const WAY_NAMES: Readonly<Record<ChoreWay, string>> = {
  mac: 'Docket, Mac thread',
  box: 'Docket, box thread',
  codex: "Codex's own"
}

/** The way a saved bench report ran. */
export const wayOf = (r: BenchReport): ChoreWay => (r.mode === 'reference' ? 'codex' : r.hostKind === 'box' ? 'box' : 'mac')

export interface ChoreCell {
  task: string
  way: ChoreWay
  model: string
  outcome: BenchRun['outcome'] | 'missing'
  reason?: string
  calls: number
  seconds: number
  /** the time the host held its calls ("Waiting for another thread's turn on the Mac"), inside `seconds` */
  heldSeconds: number
  frontTakes: number | null
  pointerMoves: number | null
}

export interface ChoreTotals {
  way: ChoreWay
  model: string
  passed: number
  runs: number
  calls: number
  seconds: number
  frontTakes: number
  pointerMoves: number
}

export interface ChoreResult {
  version: 1
  set: 'chores'
  startedAt: number
  endedAt: number
  commit: string
  tasks: string[]
  /** a way that never ran, with why */
  missing: { way: ChoreWay; reason: string }[]
  cells: ChoreCell[]
  totals: ChoreTotals[]
}

const secs = (ms: number): number => Math.round(ms / 100) / 10

/**
 * The three ways' reports as one result: a cell per task, way and model (a hole is `missing`, never left
 * out), and totals per way and model. Only `set: 'chores'` reports are taken.
 */
export function mergeChores(
  reports: readonly BenchReport[],
  opts: { tasks: readonly string[]; missing?: { way: ChoreWay; reason: string }[]; now?: number }
): ChoreResult {
  for (const r of reports) if (r.set !== 'chores') throw new Error(`a report without set: 'chores' (mode ${r.mode}) is no chore report`)
  const cells: ChoreCell[] = []
  const lanes: { way: ChoreWay; model: string }[] = []
  for (const r of reports) {
    const way = wayOf(r)
    for (const m of r.models.filter((x) => !x.skipped)) lanes.push({ way, model: m.model })
    for (const run of r.runs) {
      cells.push({
        task: run.task,
        way,
        model: run.model,
        outcome: run.outcome,
        ...(run.reason ? { reason: run.reason } : {}),
        calls: run.calls.length,
        seconds: secs(run.wallMs),
        heldSeconds: secs(run.heldMs ?? 0),
        frontTakes: run.screen?.frontTakes ?? null,
        pointerMoves: run.screen?.pointerMoves ?? null
      })
    }
  }
  for (const lane of lanes)
    for (const task of opts.tasks)
      if (!cells.some((c) => c.task === task && c.way === lane.way && c.model === lane.model))
        cells.push({ task, way: lane.way, model: lane.model, outcome: 'missing', reason: 'no run in the report', calls: 0, seconds: 0, heldSeconds: 0, frontTakes: null, pointerMoves: null })
  const totals = lanes.map((lane): ChoreTotals => {
    const mine = cells.filter((c) => c.way === lane.way && c.model === lane.model && c.outcome !== 'skipped' && c.outcome !== 'missing')
    return {
      ...lane,
      passed: mine.filter((c) => c.outcome === 'passed').length,
      runs: mine.length,
      calls: mine.reduce((a, c) => a + c.calls, 0),
      seconds: Math.round(mine.reduce((a, c) => a + c.seconds, 0)),
      frontTakes: mine.reduce((a, c) => a + (c.frontTakes ?? 0), 0),
      pointerMoves: mine.reduce((a, c) => a + (c.pointerMoves ?? 0), 0)
    }
  })
  const starts = reports.map((r) => r.startedAt)
  return {
    version: 1,
    set: 'chores',
    startedAt: starts.length ? Math.min(...starts) : (opts.now ?? Date.now()),
    endedAt: Math.max(opts.now ?? 0, ...reports.map((r) => r.endedAt)),
    commit: reports[0]?.commit ?? '',
    tasks: [...opts.tasks],
    missing: opts.missing ?? [],
    cells,
    totals
  }
}

const cellText = (c: ChoreCell | undefined): string => {
  if (!c || c.outcome === 'missing') return 'not run'
  if (c.outcome === 'skipped') return 'skipped'
  const screen = c.frontTakes === null ? '' : ` · front ${c.frontTakes} · pointer ${c.pointerMoves}`
  return `${c.outcome === 'passed' ? 'pass' : 'FAIL'} · ${c.calls} calls · ${c.seconds} s${screen}`
}

/** The result as one table: a row per task, a column per way (and model, when a way ran more than one), totals last. */
export function renderChores(result: ChoreResult): string {
  const columns = result.totals.map((t) => ({ way: t.way, model: t.model }))
  const multi = new Set(columns.map((c) => c.way)).size < columns.length
  const name = (c: { way: ChoreWay; model: string }): string => (multi ? `${WAY_NAMES[c.way]} (${c.model})` : WAY_NAMES[c.way])
  const out = [
    `# Chore bench, ${new Date(result.startedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC, commit ${result.commit.slice(0, 8)}`,
    '',
    `Each cell: the outcome read from the disk, computer calls, seconds, times the front went to another app, times the pointer moved. Models: ${[...new Set(columns.map((c) => c.model))].join(', ')}.`,
    '',
    `| task | ${columns.map(name).join(' | ')} |`,
    `|---|${columns.map(() => '---').join('|')}|`
  ]
  for (const task of result.tasks)
    out.push(`| ${task} | ${columns.map((col) => cellText(result.cells.find((c) => c.task === task && c.way === col.way && c.model === col.model))).join(' | ')} |`)
  out.push(
    `| **all** | ${result.totals.map((t) => `**${t.passed}/${t.runs}** · ${t.calls} calls · ${t.seconds} s · front ${t.frontTakes} · pointer ${t.pointerMoves}`).join(' | ')} |`
  )
  const fails = result.cells.filter((c) => c.outcome === 'failed' || c.outcome === 'skipped')
  if (fails.length) out.push('', ...fails.map((c) => `- ${c.task}, ${name(c)}: ${c.outcome === 'skipped' ? 'skipped' : 'failed'}, ${c.reason ?? 'no reason given'}`))
  if (result.missing.length) out.push('', ...result.missing.map((m) => `- ${WAY_NAMES[m.way]} did not run: ${m.reason}`))
  return out.join('\n') + '\n'
}
