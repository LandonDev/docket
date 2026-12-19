/**
 * An update that lets running work finish (docs/agents/linux-agent-host.md
 * "The drain before a restart"). What both ends share: the settings, which
 * tool calls are waits, the fact a draining computer says of itself and the
 * one line a window draws from it.
 */

/** How long running turns get to reach a stopping point, in seconds. 0: no drain, the update restarts at once. */
export const DRAIN_WINDOW_SETTING = 'update.drain.windowSeconds'
/** How long a gate, a release, a landing or a publish may hold the restart, in minutes. */
export const DRAIN_CEILING_SETTING = 'update.drain.ceilingMinutes'
/**
 * Five minutes. Measured on the box's own record, 10 days to 2026-12-19 (151,667 tool calls, 4,842 turns, 732
 * sampled instants): a tool call takes a median 0.3 s, 17 s at the 95th percentile, 129 s at the 99th, and 0.27% run
 * past five minutes. A window of 3 minutes lets 74% of updates cut nothing, 5 minutes 84%, 10 minutes 90%; the mean
 * wait is 83 s, 108 s and 146 s. Past five minutes each minute buys little, and every thread on the computer waits.
 */
export const DRAIN_WINDOW_DEFAULT_S = 300
/** Twenty minutes: a gate passes in 3.6 min (15.5 at the 90th percentile), a release in 8.1 (12.6), a publish in 7.1 (16.2). */
export const DRAIN_CEILING_DEFAULT_MIN = 20
/** A drained computer that sees no restart this long after it said go takes its work up again. */
export const DRAIN_RELEASE_MS = 120_000

const seconds = (raw: string | null | undefined, fallback: number, max: number): number => {
  const n = raw === null || raw === undefined || raw.trim() === '' ? Number.NaN : Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : fallback
}

/** How long box-update waits for the host's go at most (`BOX_DRAIN_MAX_SECONDS`, box-update-lib.sh): 25 minutes. */
export const UPDATER_LIMIT_S = 1500
/** The time the host keeps between its ceiling and the updater's limit: its go, and the ask read, land before it. */
export const UPDATER_MARGIN_S = 60
/** The most the window and the ceiling may be: under the updater's limit, so the host's words never promise past it. */
export const DRAIN_MAX_WINDOW_S = 20 * 60
export const DRAIN_MAX_CEILING_MIN = (UPDATER_LIMIT_S - UPDATER_MARGIN_S) / 60

/** The window and the ceiling as milliseconds, from the settings' text, each kept under the updater's limit
 *  (`DRAIN_MAX_*`). The ceiling is never under the window. */
export function drainTimes(get: (key: string) => string | null | undefined): { windowMs: number; ceilingMs: number } {
  const windowMs = seconds(get(DRAIN_WINDOW_SETTING), DRAIN_WINDOW_DEFAULT_S, DRAIN_MAX_WINDOW_S) * 1000
  const ceilingMs = seconds(get(DRAIN_CEILING_SETTING), DRAIN_CEILING_DEFAULT_MIN, DRAIN_MAX_CEILING_MIN) * 60_000
  return { windowMs, ceilingMs: Math.max(windowMs, ceilingMs) }
}

/** The times kept under the limit an updater named in its ask (seconds; null: none named), less the margin. */
export function underLimit(times: { windowMs: number; ceilingMs: number }, limitS: number | null): { windowMs: number; ceilingMs: number } {
  if (limitS === null || !Number.isFinite(limitS) || limitS <= 0) return times
  const capMs = Math.max(0, limitS - UPDATER_MARGIN_S) * 1000
  return { windowMs: Math.min(times.windowMs, capMs), ceilingMs: Math.min(times.ceilingMs, capMs) }
}

/**
 * A call that only waits (on an agent, on him, on a deploy, on a command's output): nothing of it is lost when its
 * harness is put down, so a thread inside one stands at a stopping point. Read by the name's last part, so an app
 * tool reads the same under each harness's prefix (`mcp__app__wait_for_agent`, `app.wait_for_agent`).
 */
const WAITS = new Set(['wait_for_agent', 'check_agent', 'list_agents', 'ask_user_question', 'AskUserQuestion', 'deploy_watch', 'TaskOutput', 'BashOutput', 'ScheduleWakeup'])
export function isWaitCall(name: string): boolean {
  return WAITS.has(name.split(/__|\./).at(-1) ?? name)
}

/** A step that must not be cut, as the drain counts it. */
export type DrainHoldKind = 'gate' | 'release' | 'landing' | 'publish' | 'step'
export interface DrainHold {
  kind: DrainHoldKind
  /** Whose it is, for the log: a batch's master or a thread, by title. */
  of?: string
}

/** What a draining computer says of itself (the `drain` of its docket fact, shared/hostFacts.ts). */
export interface DrainFact {
  /** `ready`: every thread stands at a stopping point (or its time is up), and the restart comes next. */
  phase: 'draining' | 'ready'
  /** What it updates to, as the asker named it ("v1.0.541", "master"); absent when not said. */
  target?: string
  /** Threads still on their way to a stopping point. */
  threads: number
  /** Threads' background commands still running, waited for within the same window. */
  jobs: number
  /** The steps holding the restart, by kind. */
  holds: DrainHoldKind[]
  /** Whole minutes until the wait ends at the latest, rounded up: the window's end, or the ceiling's while a step
   *  holds the restart. The computer says it again as it falls, so a reader needs no clock. */
  minutes: number
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

const HOLD_WORDS: Record<DrainHoldKind, [string, string]> = {
  gate: ['a gate', 'gates'],
  release: ['a release', 'releases'],
  landing: ['a landing', 'landings'],
  publish: ['a publish', 'publishes'],
  step: ['a step', 'steps']
}

/** "a landing", "2 landings and a gate": the held steps by kind, in the order they came. */
function holdWords(holds: readonly DrainHoldKind[]): string {
  const by = new Map<DrainHoldKind, number>()
  for (const kind of holds) by.set(kind, (by.get(kind) ?? 0) + 1)
  const parts = [...by].map(([kind, n]) => (n === 1 ? HOLD_WORDS[kind][0] : `${n} ${HOLD_WORDS[kind][1]}`))
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '')
}

/** Minutes left of a wait that ends at `until`, rounded up, never under one. */
export function minutesLeft(until: number, now: number): number {
  return Math.max(1, Math.ceil((until - now) / 60_000))
}

/**
 * The one line: "Updating after 3 threads reach a stopping point, within 2 minutes". `name`: the computer, said only
 * for one other than the window's own ("Updating the box after…"). The time is the latest the wait can end, which
 * the computer knows; it gives no estimate it cannot keep.
 */
export function drainLine(fact: DrainFact, name?: string): string {
  const who = name ? `Updating ${name}` : 'Updating'
  if (fact.phase === 'ready') return `${who} now`
  const waits: string[] = []
  if (fact.threads > 0) waits.push(`${count(fact.threads, 'thread reaches', 'threads reach')} a stopping point`)
  if (fact.holds.length) waits.push(`${holdWords(fact.holds)} ${fact.holds.length === 1 ? 'ends' : 'end'}`)
  if (fact.jobs > 0 && !waits.length) waits.push(`${count(fact.jobs, 'background command ends', 'background commands end')}`)
  if (!waits.length) return `${who} now`
  return `${who} after ${waits.join(' and ')}, within ${fact.minutes <= 1 ? 'a minute' : `${fact.minutes} minutes`}`
}

/** The line where a row is narrow (the side column): who and the latest end, "Updating the box in 2 min"; the
 *  whole sentence (`drainLine`) is its tooltip. */
export function drainShort(fact: DrainFact, name?: string): string {
  const who = name ? `Updating ${name}` : 'Updating'
  if (fact.phase === 'ready' || (!fact.threads && !fact.holds.length && !fact.jobs)) return `${who} now`
  return `${who} in ${fact.minutes} min`
}

/** What a queued thread's row says while the computer drains. */
export const DRAIN_QUEUED_DETAIL = 'Starting after the update'

/** A thread the drain parked, as the next boot reads it: the background commands that ended with its harness. */
export interface ParkedRecord {
  /** When the drain began. */
  at: number
  threads: Record<string, string[]>
}
export const DRAIN_PARKED_SETTING = 'update.drain.parked'

export function readParked(raw: string | null | undefined): ParkedRecord | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<ParkedRecord>
    if (typeof v.at !== 'number' || !v.threads || typeof v.threads !== 'object') return null
    const threads: Record<string, string[]> = {}
    for (const [id, jobs] of Object.entries(v.threads)) threads[id] = Array.isArray(jobs) ? jobs.filter((j): j is string => typeof j === 'string') : []
    return { at: v.at, threads }
  } catch {
    return null
  }
}

/**
 * The one host line a parked thread reads when it goes on. Inside the tag every restart nudge uses, so whatever
 * reads that tag reads this one.
 */
export function parkedNudge(jobs: readonly string[], when: string | null, calledOff = false): string {
  const at = when ? ` at ${when}` : ''
  const named = jobs.slice(0, 3).map((l) => `"${l.length > 120 ? `${l.slice(0, 119)}…` : l}"`)
  const more = jobs.length - named.length
  const lost = jobs.length
    ? ` Your background ${jobs.length === 1 ? 'command' : 'commands'} ${named.join(', ')}${more > 0 ? ` and ${more} more` : ''} ended with your harness: start again what you still need.`
    : ''
  const what = calledOff ? 'An update of Docket on this computer was called off' : `Docket updated on this computer${at}`
  return `<host-restarted>\n${what}. Your turn was parked for it between two steps, so no command of yours was cut: go on from where you stood.${lost} Do not restart completed work. If the work was already complete, say so in one short line.\n</host-restarted>`
}

/**
 * The drain as a part of a computer's host facts (`facts.drain`), one of the parts a later lane adds
 * (shared/hostFacts.ts `catchall`): stamped, and said as `none` when no drain runs, so a reader that kept an older
 * "updating" lets it go (a part is only ever replaced by a newer one, hostFactsMerge.ts).
 */
export type DrainPart = { at: number } & ({ phase: 'none' } | DrainFact)

export function drainPart(fact: DrainFact | null, at: number): DrainPart {
  return fact ? { at, ...fact } : { at, phase: 'none' }
}

const HOLD_KINDS = new Set<string>(['gate', 'release', 'landing', 'publish', 'step'])

/** The drain a computer's facts say runs there now, or null: read by hand, since any host may send any shape. */
export function drainOf(facts: Record<string, unknown> | null | undefined): DrainFact | null {
  const part = facts?.drain as Partial<DrainFact> | undefined
  if (!part || typeof part !== 'object') return null
  if (part.phase !== 'draining' && part.phase !== 'ready') return null
  const whole = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)
  return {
    phase: part.phase,
    ...(typeof part.target === 'string' && part.target ? { target: part.target } : {}),
    threads: whole(part.threads),
    jobs: whole(part.jobs),
    holds: Array.isArray(part.holds) ? part.holds.filter((k): k is DrainHoldKind => typeof k === 'string' && HOLD_KINDS.has(k)) : [],
    minutes: Math.max(1, whole(part.minutes))
  }
}
