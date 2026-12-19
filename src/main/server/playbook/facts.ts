/**
 * The learned facts (r7-playbook.md, Part three): pure functions over batch ledger rows (ledger.ts), no database and
 * no clock. Each fact is one sentence with its count and its window. Under FACT_MIN_CASES cases a fact is not made;
 * none says what a master should do. "Now" lines are the caller's, ready-made, and go first.
 */
import { pickLabel, type RolePick } from '@shared/standingRules'
import { BEFORE_HERE_CAP, BEFORE_HERE_MAX, FACT_DAYS, FACT_IDS, FACT_MIN_CASES, type Fact } from '@shared/playbook/facts'

const DAY = 86_400_000

export const LEDGER_ENDS = ['landed', 'held', 'given-up', 'stopped-by-him', 'report'] as const
export type LedgerEnd = (typeof LEDGER_ENDS)[number]
export type FirstLanding = 'clean' | 'held' | 'failed' | 'none'

/** One row of `batch_ledger`: one job of one batch thread, written when it ended. */
export interface LedgerRow {
  env_id: string
  session_id: string
  master_id: string
  /** `code:<linkId>` or `job:<sector>` (shared/workspaceKey.ts); null when the host could not name it */
  workspace_key: string | null
  type: string
  born_provider: string | null
  /** the thread's first model and effort; null on a thread made before the host kept them */
  born_model: string | null
  born_reasoning: string | null
  /** the ETA row's family and tier (`high/opus-5-5`): what stands for the model when born_model is null */
  family: string | null
  tier: string | null
  context_1m: number
  started_at: number
  ended_at: number
  end: LedgerEnd
  first_landing: FirstLanding
  review_rounds: number
  review_ms: number
  review_how: string | null
  had_plan: number
  had_look: number
  limit_stops: number
  /** after its last limit stop the thread ran again (1) or never did (0); null with no stop */
  ran_again: number | null
  restarted_elsewhere: number
  model_changed_to: string | null
}

/** What the host still knows of one master's batch: its end steps from `batch:<masterId>`, if that is still there. */
export interface MasterEnd {
  masterId: string
  /** the land rule and step kinds in order; null when the batch setting is gone */
  steps: string[] | null
  /** each step kind's runs from the batch timeline: passed and failed */
  runs: Record<string, { passed: number; failed: number }>
  /** the batch's threads on this computer */
  threads: number
  /** when its end steps last finished; null when they never did or the setting is gone */
  finishedAt: number | null
}

export interface FactsOpts {
  /** the clock, epoch ms */
  at: number
  /** the window, days (FACT_DAYS) */
  days?: number
  /** the caller's "Now" sentences: what is limited now, which computers are offline */
  now?: string[]
  /** the workspace's masters, as ledger.ts reads them */
  masters?: MasterEnd[]
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
const minutes = (ms: number): number => Math.max(1, Math.round(ms / 60_000))
const hours = (ms: number): string => {
  const h = ms / 3_600_000
  return h < 1 ? plural(minutes(ms), 'minute') : plural(Math.round(h * 10) / 10, 'hour')
}
/** "a, b and c" */
const list = (xs: string[]): string => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** The model a row was born on, as a person reads it ("Opus 5.5 High 1M"); from the ETA tier when born_model is null. */
export function modelLabel(row: Pick<LedgerRow, 'born_model' | 'born_reasoning' | 'born_provider' | 'context_1m' | 'tier' | 'family'>): string {
  const context1m = !!row.context_1m
  if (row.born_model) return pickLabel({ model: row.born_model, reasoning: (row.born_reasoning ?? undefined) as RolePick['reasoning'], context1m })
  const [effort, version] = (row.tier ?? '').split('/')
  if (!version || version === 'other') return cap(row.family ?? 'unknown')
  const reasoning = (effort && effort !== 'default' ? effort : undefined) as RolePick['reasoning']
  for (const model of [version, `claude-${version}`]) {
    const label = pickLabel({ model, reasoning, context1m })
    if (!label.startsWith(model)) return label
  }
  return pickLabel({ model: version, reasoning, context1m })
}

/** A thread's first job in the window: a thread worked again after a landing is still one thread. */
function firstJobs(rows: readonly LedgerRow[]): LedgerRow[] {
  const first = new Map<string, LedgerRow>()
  for (const r of rows) {
    const key = `${r.env_id}:${r.session_id}`
    const was = first.get(key)
    if (!was || r.started_at < was.started_at) first.set(key, r)
  }
  return [...first.values()]
}

const tried = (r: LedgerRow): boolean => r.first_landing !== 'none'
const clean = (rs: readonly LedgerRow[]): number => rs.filter((r) => r.first_landing === 'clean').length

function firstLanding(threads: LedgerRow[], days: number): Fact | null {
  const builds = threads.filter(tried)
  const groups: [string, LedgerRow[]][] = [
    ['With a look before them', builds.filter((r) => r.had_look)],
    ['With a plan and no look', builds.filter((r) => !r.had_look && r.had_plan)],
    ['With neither', builds.filter((r) => !r.had_look && !r.had_plan)]
  ]
  const shown = groups.filter(([, rs]) => rs.length >= FACT_MIN_CASES)
  if (!shown.length) return null
  const parts = shown.map(([name, rs]) => `${name}: ${clean(rs)} of ${rs.length} landed at their first try`)
  return { id: 'first-landing', text: `Builds that tried to land. ${parts.join('. ')}.`, cases: shown.reduce((n, [, rs]) => n + rs.length, 0), days }
}

function models(threads: LedgerRow[], days: number): Fact | null {
  const by = new Map<string, LedgerRow[]>()
  for (const r of threads) {
    const key = `${r.type === 'implementation' ? 'build' : r.type}\u0000${modelLabel(r)}`
    by.set(key, [...(by.get(key) ?? []), r])
  }
  const big = [...by.entries()].filter(([, rs]) => rs.length >= FACT_MIN_CASES).sort((a, b) => b[1].length - a[1].length)
  if (!big.length) return null
  const builds = big.filter(([k]) => k.startsWith('build\u0000')).slice(0, 3)
  const other = big.filter(([k]) => !k.startsWith('build\u0000')).slice(0, 3)
  const parts: string[] = []
  if (builds.length)
    parts.push(
      builds
        .map(([k, rs]) => {
          // A repo whose threads push a branch and never call merge_branch has no first landing to count.
          const triedN = rs.filter(tried).length
          return `${k.split('\u0000')[1]} built ${rs.length}${triedN ? ` (${triedN} tried to land, ${clean(rs)} at the first try)` : ''}`
        })
        .join('; ')
    )
  if (other.length) parts.push(`${cap(other.map(([k, rs]) => `${k.split('\u0000')[0]} on ${k.split('\u0000')[1]}: ${rs.length}`).join('; '))}`)
  const cases = [...builds, ...other].reduce((n, [, rs]) => n + rs.length, 0)
  return { id: 'models', text: `${parts.join('. ')}.`, cases, days }
}

const HOW: Record<string, string> = { council: 'councils', 'sol-loop': 'Sol loops', reviewer: 'reviewer threads', merge: 'merge reviews', order: 'orders' }

function reviews(rows: readonly LedgerRow[], days: number): Fact | null {
  const reviewed = rows.filter((r) => r.review_rounds > 0)
  if (reviewed.length < FACT_MIN_CASES) return null
  const rounds = reviewed.map((r) => r.review_rounds)
  const perRound = reviewed.filter((r) => r.review_ms > 0).map((r) => r.review_ms / r.review_rounds)
  const hows = new Map<string, number>()
  for (const r of reviewed) if (r.review_how) hows.set(r.review_how, (hows.get(r.review_how) ?? 0) + 1)
  const [topHow, topN] = [...hows.entries()].sort((a, b) => b[1] - a[1])[0] ?? []
  const time = perRound.length ? ` and ${plural(minutes(median(perRound)), 'minute')} a round` : ''
  const how = topHow ? ` ${topN} of the ${reviewed.length} were ${HOW[topHow] ?? topHow}.` : ''
  return {
    id: 'reviews',
    text: `${reviewed.length} reviewed jobs took a median ${plural(median(rounds), 'round')}${time}; the longest ran ${plural(Math.max(...rounds), 'round')}.${how}`,
    cases: reviewed.length,
    days
  }
}

const STEP_WORD: Record<string, string> = { 'as-they-finish': 'land as they finish', 'all-at-once': 'land all at once' }

function ends(masters: MasterEnd[], days: number): Fact | null {
  const known = masters.filter((m) => m.steps)
  if (known.length < FACT_MIN_CASES) return null
  const last = known.slice(0, 5)
  const shapes = new Map<string, number>()
  for (const m of last) {
    const shape = m.steps!.map((s) => STEP_WORD[s] ?? s).join(', ')
    shapes.set(shape, (shapes.get(shape) ?? 0) + 1)
  }
  const said = [...shapes.entries()].map(([shape, n]) => (shapes.size === 1 ? shape : `${shape} (${n})`)).join('; ')
  const runs = new Map<string, { passed: number; failed: number }>()
  for (const m of known)
    for (const [kind, r] of Object.entries(m.runs)) {
      const was = runs.get(kind) ?? { passed: 0, failed: 0 }
      runs.set(kind, { passed: was.passed + r.passed, failed: was.failed + r.failed })
    }
  const failed = [...runs.entries()]
    .filter(([, r]) => r.passed + r.failed >= FACT_MIN_CASES)
    .map(([kind, r]) => `${kind} failed ${r.failed} of ${r.passed + r.failed} runs`)
  return {
    id: 'ends',
    text: `The last ${plural(last.length, 'batch', 'batches')} ended: ${said}.${failed.length ? ` Across ${known.length} batches the ${list(failed)}.` : ''}`,
    cases: known.length,
    days
  }
}

function changes(threads: LedgerRow[], days: number): Fact | null {
  if (threads.length < FACT_MIN_CASES) return null
  const changed = threads.filter((r) => r.model_changed_to)
  const stopped = threads.filter((r) => r.end === 'stopped-by-him').length
  const moves = new Map<string, number>()
  for (const r of changed) {
    const move = `from ${modelLabel({ ...r, born_reasoning: null, tier: r.tier && `default/${r.tier.split('/')[1]}`, context_1m: 0 })} to ${modelLabel({ born_model: r.model_changed_to, born_reasoning: null, born_provider: null, context_1m: 0, tier: null, family: null })}`
    moves.set(move, (moves.get(move) ?? 0) + 1)
  }
  const [top, topN] = [...moves.entries()].sort((a, b) => b[1] - a[1])[0] ?? []
  const change = changed.length
    ? `He changed the model of ${changed.length} of ${threads.length} threads after their start${top ? `, ${topN} of them ${top}` : ''}`
    : `He changed the model of none of ${threads.length} threads after their start`
  return { id: 'changes', text: `${change}; he stopped ${stopped} himself.`, cases: threads.length, days }
}

function limits(threads: LedgerRow[], days: number): Fact | null {
  const hit = threads.filter((r) => r.limit_stops > 0)
  const stops = hit.reduce((n, r) => n + r.limit_stops, 0)
  if (stops < FACT_MIN_CASES) return null
  const batches = new Set(hit.map((r) => r.master_id)).size
  const never = hit.filter((r) => r.ran_again === 0).length
  return { id: 'limits', text: `Usage limits stopped threads ${stops} times in ${plural(batches, 'batch', 'batches')}; ${never} of those ${plural(hit.length, 'thread')} never ran again.`, cases: stops, days }
}

function time(rows: readonly LedgerRow[], masters: MasterEnd[], days: number): Fact | null {
  const spans: number[] = []
  const tails: number[] = []
  // Only a batch with end steps past its landings has a tail: one that only lands is finished by its last landing.
  const finished = new Map(masters.filter((m) => (m.steps?.length ?? 0) > 1).map((m) => [m.masterId, m.finishedAt]))
  for (const [masterId, rs] of groupBy(rows, (r) => r.master_id)) {
    const landed = rs.filter((r) => r.end === 'landed')
    if (!landed.length) continue
    const first = Math.min(...rs.map((r) => r.started_at))
    const last = Math.max(...landed.map((r) => r.ended_at))
    spans.push(last - first)
    const done = finished.get(masterId)
    if (done && done >= last) tails.push(done - last)
  }
  if (spans.length < FACT_MIN_CASES) return null
  const tail = tails.length >= FACT_MIN_CASES ? ` Last landing to the end steps' finish: a median ${hours(median(tails))} (${tails.length} batches).` : ''
  return { id: 'time', text: `First start to last landing: a median ${hours(median(spans))} (${spans.length} batches).${tail}`, cases: spans.length, days }
}

function size(masters: MasterEnd[], days: number): Fact | null {
  if (masters.length < FACT_MIN_CASES) return null
  const last = masters.slice(0, 5).map((m) => m.threads)
  return { id: 'size', text: `The last ${plural(last.length, 'batch', 'batches')} had ${list(last.map(String))} threads.`, cases: masters.length, days }
}

function groupBy<T>(xs: readonly T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const x of xs) out.set(key(x), [...(out.get(key(x)) ?? []), x])
  return out
}

/**
 * Every fact the rows hold, in FACT_IDS order with the caller's Now lines first: for a card or `playbook('before')`.
 * `rows` may be wider than the window; only those that ended inside it count. `masters` come newest first.
 */
export function factsFor(rows: readonly LedgerRow[], opts: FactsOpts): Fact[] {
  const days = opts.days ?? FACT_DAYS
  const since = opts.at - days * DAY
  const inWindow = rows.filter((r) => r.ended_at >= since && r.ended_at <= opts.at)
  const threads = firstJobs(inWindow)
  const masterIds = new Set(inWindow.map((r) => r.master_id))
  const masters = (opts.masters ?? []).filter((m) => masterIds.has(m.masterId))
  const made = [
    firstLanding(threads, days),
    models(threads, days),
    reviews(inWindow, days),
    ends(masters, days),
    changes(threads, days),
    limits(threads, days),
    time(inWindow, masters, days),
    size(masters, days)
  ].filter((f): f is Fact => !!f)
  const now: Fact[] = (opts.now ?? []).map((t) => t.trim()).filter(Boolean).map((text) => ({ id: 'now', text, cases: 0, days: 0 }))
  return [...now, ...made].sort((a, b) => FACT_IDS.indexOf(a.id) - FACT_IDS.indexOf(b.id))
}

const bytes = (s: string): number => Buffer.byteLength(s, 'utf8')

/**
 * The block a master's first message carries: at most BEFORE_HERE_MAX sentences, Now first, in at most `cap` bytes,
 * whole sentences dropped from the end. '' when no learned fact stands: Now lines alone, from a workspace with no past
 * batches, send nothing.
 */
export function beforeHere(facts: readonly Fact[], cap = BEFORE_HERE_CAP): string {
  if (!facts.some((f) => f.id !== 'now')) return ''
  const days = facts.find((f) => f.id !== 'now')!.days
  const open = '<before-here>'
  const head = `Counts from past batches in this workspace on this computer, last ${days} days. Facts to weigh, not orders.`
  const close = '</before-here>'
  const lines: string[] = []
  let size = bytes(`${open}\n${head}\n${close}`)
  for (const f of facts.slice(0, BEFORE_HERE_MAX)) {
    const more = bytes(f.text) + 1
    if (size + more > cap) break
    lines.push(f.text)
    size += more
  }
  if (!lines.some((l) => facts.some((f) => f.id !== 'now' && f.text === l))) return ''
  return [open, head, ...lines, close].join('\n')
}
