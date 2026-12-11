import { PERSISTENT_BUDGET_MS } from '@shared/catalog'
import type { ThreadEta } from '@shared/contract-eta'

/**
 * A persistent turn's time (docs/agents/etas.md "A persistent turn"). Codex
 * gives a turn sent at the `persistent` effort a day to work in
 * (catalog.ts PERSISTENT_BUDGET_MS), so its result is due no later than
 * the turn's start and a day. The thread's own minutes stand inside that
 * day. With none, the day's end is the time: lengths of other runs say
 * nothing of a turn that works until its goal is met, and a family's
 * minutes would read "in 20 min" for a day's work.
 *
 * A turn already past its day is left as it was worked out: Codex does not
 * end a turn at its deadline, and the host knows no later bound.
 */

const MIN = 60_000
const minute = (at: number): number => Math.round(at / MIN) * MIN

export function persistentEta(eta: ThreadEta, o: { now: number; /** when the turn began */ turnAt: number; /** the time rests on minutes the thread gave */ own: boolean }): ThreadEta {
  const end = minute(o.turnAt + PERSISTENT_BUDGET_MS)
  if (end <= o.now) return eta
  if (o.own && eta.at <= end) return eta.high > end ? { ...eta, high: end } : eta
  const within = (at: number | undefined): number | undefined => (at === undefined ? undefined : Math.min(at, end))
  return {
    ...eta,
    at: end,
    low: Math.min(eta.low, end),
    high: end,
    basis: { ...eta.basis, budget: true },
    ...(eta.step ? { step: { ...eta.step, ...(eta.step.at !== undefined ? { at: within(eta.step.at) } : {}) } } : {}),
    ...(eta.steps ? { steps: eta.steps.map((s) => (s.at === undefined ? s : { ...s, at: within(s.at) })) } : {})
  }
}
