import { replayJob, type JobForecast, type JobTrace } from './jobReplay'
import { batchShots, type Trace, type WallShot } from './replay'
import type { Eta, EtaCause, EtaMoveWhy, PlannedThread } from '@shared/contract-eta'
import { hold, whyMoved as threadMove, type Glance } from './estimate'
import type { Outlook } from './outlook'

/**
 * A batch's plan (docs/agents/etas.md "One forecast"): every time the
 * outlook works out from the threads' own, which are each thread not yet
 * started, each thing that is coming, and the finish. They are one
 * forecast, read off one look. What this file decides is how long that
 * look may go on being counted from where it stood (`OutlookInput.from`),
 * so a plan nothing holds does not move a minute with every look.
 */
export type Plan = Pick<Outlook, 'queued' | 'coming' | 'finish'>

/**
 * How long a plan may be counted from the moment it last moved. Work that has not begun runs its whole length from
 * when it starts: counted from an earlier moment it reads short by however long it has stood, which `stands`
 * bounds only by a tenth of what is left, and a tenth of a day is two hours. Past this the plan is counted from
 * now, and everything behind it moves with it.
 */
export const PLAN_HOLD_MAX_MS = 5 * 60_000

/** Every time a plan shows, by a key of its own. */
function timesOf(p: Plan): Map<string, number> {
  const out = new Map<string, number>()
  for (const [id, q] of Object.entries(p.queued)) out.set(`q:${id}`, q.eta.at)
  for (const c of p.coming) if (c.eta) out.set(`c:${c.kind}:${c.id}`, c.eta.at)
  if (p.finish) out.set('finish', p.finish.at)
  return out
}

/**
 * The things a plan lists, which of them are timed, and what each waits on (a sibling, a slot, the merge queue,
 * the steps before it, or nothing: it can start, or runs). Two looks of one shape say the same plan. A thing whose
 * wait ended or began is another plan: it is counted from then, never from before it could start.
 */
export function planShape(p: Plan): string {
  const waits = (eta: Eta | undefined): string =>
    eta ? (eta.basis.waits ?? []).map((w) => w.kind).join('+') || 'free' : 'none'
  return JSON.stringify([
    Object.entries(p.queued)
      .map(([id, q]) => `${id}:${q.wait.ms > 0 ? q.wait.kind : 'free'}`)
      .sort(),
    // What a planned thread is said to wait for is part of the plan, done or not: a new name is a new plan.
    p.coming.map((c) => `${c.kind}:${c.id}:${waits(c.eta)}:${(c.after ?? []).join('|')}`).sort(),
    !!p.finish
  ])
}

/**
 * Whether the plan as it stood may be shown in place of the fresh one.
 * `kept` is this same look counted from when the plan last moved: every
 * wait the host knows is in it as it is now (a thread's own time, a slot,
 * a queue, the checks left), and only what could start now and has not is
 * counted from that earlier moment. It stands while it times the same
 * things as the fresh look and each of its times is still ahead and close
 * to the fresh one (`hold`: two minutes, or a tenth of what is left).
 */
export function stands(kept: Plan, fresh: Plan, now: number): boolean {
  const before = timesOf(kept)
  const after = timesOf(fresh)
  if (before.size !== after.size) return false
  for (const [key, at] of after) {
    const was = before.get(key)
    if (was === undefined || was <= now || hold(was, at, now) !== was) return false
  }
  return true
}

/** A title may stay through several calls to plan_threads. Its id changes only on addition. */
export function addedThreads(
  before: readonly string[],
  next: readonly Pick<PlannedThread, 'id' | 'title'>[]
): EtaCause | undefined {
  const known = new Set(before)
  const added = next.filter((p) => !known.has(p.id))
  if (added.length)
    return {
      kind: 'threads-added',
      count: added.length,
      titles: added.slice(0, 3).map((p) => p.title)
    }
  return undefined
}

export interface ScheduleGlance extends Glance {
  planned?: string[]
  addition?: EtaCause
  wait?: string
}

/** A move can cross the reporting threshold several looks after the call.
 * Binding an entry to its thread in the meantime is not a new plan. */
export function notePlan(
  glance: ScheduleGlance,
  next: readonly Pick<PlannedThread, 'id' | 'title'>[]
) {
  const addition = addedThreads(glance.planned ?? [], next)
  if (addition) glance.addition = addition
  glance.planned = next.map((p) => p.id)
}

/** Keep the old reason on the wire. A batch has no step of its own to run early or late. */
export function whyMoved(
  before: ScheduleGlance | undefined,
  after: ScheduleGlance,
  later: boolean,
  cause?: EtaCause
): { why: EtaMoveWhy; text?: string; cause?: EtaCause } {
  if (after.planned) {
    if (cause) return { why: 'more-work', cause }
    return { why: after.late && !before?.late ? 'late' : 'other' }
  }
  const move = threadMove(before, after, later)
  if (move.why === 'gate-failed') return move
  if (cause?.kind === 'restated') return { why: 'estimate', cause }
  if (cause?.kind === 'round-failed') return { why: 'review-round', cause }
  if (cause?.kind === 'round-passed') return { why: 'less-work', cause }
  if (later && after.wait && (after.wait !== before?.wait || move.why === 'queue')) {
    return {
      why: after.wait === 'limit' ? 'limit' : 'queue',
      cause: { kind: 'wait', why: after.wait }
    }
  }
  return move
}

/** Set the batch replay's wall shots against acceptance, including the
 * gap after a turn. Forecasts see only their own state at the time of
 * each reading. A second job of the same thread starts a new series. */
export function jobBatchShots(
  traces: readonly JobTrace[],
  looks: ReadonlyMap<string, readonly number[]>,
  forecast: JobForecast
) {
  const walls: WallShot[] = []
  const children: Trace[] = []
  for (const trace of traces) {
    const j = trace.job
    const masterId = j.master_id
    if (
      !masterId ||
      !j.closed ||
      j.ended_at === null ||
      j.end === 'given-up' ||
      (j.scope !== 'lands' && j.scope !== 'batch')
    )
      continue
    const start = j.started_at
    const end = j.ended_at
    const times = looks.get(masterId)?.filter((at) => at >= start && at < end)
    if (!times?.length) continue
    const id = j.session_id
    const readings: { at: number; due: number | null }[] = []
    replayJob(trace, (state) => {
      const guess = forecast(state)
      readings.push({ at: state.at, due: guess ? state.at + guess.left : null })
      return guess
    })
    children.push({
      id,
      masterId,
      type: j.type,
      model: j.family,
      createdAt: start,
      events: [],
      reviews: []
    })
    for (const at of times) {
      const due = readings.findLast((r) => r.at <= at)?.due
      if (due == null) continue
      const left = Math.max(due - at, 0)
      walls.push({ id, at, left, low: left, high: left, truth: end - at })
    }
  }
  return batchShots(children, walls)
}
