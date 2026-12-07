import type { Eta } from '@shared/contract-eta'
import { hold } from './estimate'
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
  const waits = (eta: Eta | undefined): string => (eta ? (eta.basis.waits ?? []).map((w) => w.kind).join('+') || 'free' : 'none')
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
