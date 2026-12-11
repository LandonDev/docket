import { describe, expect, it } from 'vitest'
import { PERSISTENT_BUDGET_MS, PERSISTENT_REFRESH_MS } from '@shared/catalog'
import type { ThreadEta } from '@shared/contract-eta'
import { basisWords, PERSISTENT_BASIS } from '@shared/etaWords'
import { persistentEta } from './persistent'

const MIN = 60_000
const HOUR = 60 * MIN
const T0 = 1_800_000_000_000

const eta = (inMs: number, over: Partial<ThreadEta> = {}): ThreadEta => ({
  at: T0 + inMs,
  low: T0 + inMs / 2,
  high: T0 + inMs * 2,
  asOf: T0,
  basis: { from: 'history', samples: 40 },
  ...over
})

describe("a persistent turn's time", () => {
  it('the budget is a day, renewed every twelve hours', () => {
    expect(PERSISTENT_BUDGET_MS).toBe(24 * HOUR)
    expect(PERSISTENT_REFRESH_MS).toBe(12 * HOUR)
  })

  it('with no minutes of its own it is the end of its day, never the minutes of other runs', () => {
    const out = persistentEta(eta(20 * MIN), { now: T0, turnAt: T0, own: false })
    expect(out.at).toBe(T0 + 24 * HOUR)
    expect(out.high).toBe(T0 + 24 * HOUR)
    expect(out.low).toBe(T0 + 10 * MIN)
    expect(out.basis.budget).toBe(true)
    expect(basisWords(out.basis, T0)).toBe(PERSISTENT_BASIS)
  })

  it('its own minutes stand inside the day: the finish is the sooner of the two', () => {
    const own = eta(3 * HOUR, { basis: { from: 'estimates', samples: 4, ratio: 1.2 } })
    const out = persistentEta(own, { now: T0, turnAt: T0, own: true })
    expect(out.at).toBe(T0 + 3 * HOUR)
    expect(out.basis.budget).toBeUndefined()
    // The far end of its range never passes the day.
    expect(persistentEta(eta(20 * HOUR, { basis: { from: 'estimates', samples: 4 } }), { now: T0, turnAt: T0, own: true }).high).toBe(T0 + 24 * HOUR)
    // Minutes that run past the day are cut to it, each step with them.
    const long = eta(40 * HOUR, { basis: { from: 'estimates', samples: 4 }, step: { name: 'Build', at: T0 + 30 * HOUR }, steps: [{ name: 'Build', status: 'in_progress', at: T0 + 30 * HOUR }, { name: 'Read', status: 'pending', at: T0 + 2 * HOUR }, { name: 'Wait', status: 'pending' }] })
    const cut = persistentEta(long, { now: T0, turnAt: T0, own: true })
    expect(cut.at).toBe(T0 + 24 * HOUR)
    expect(cut.basis.budget).toBe(true)
    expect(cut.step).toEqual({ name: 'Build', at: T0 + 24 * HOUR })
    expect(cut.steps!.map((s) => s.at)).toEqual([T0 + 24 * HOUR, T0 + 2 * HOUR, undefined])
  })

  it('the day counts from the turn, not from now: ten hours in, fourteen are left', () => {
    const now = T0 + 10 * HOUR
    const out = persistentEta({ ...eta(0), at: now + 20 * MIN, low: now, high: now + HOUR, asOf: now }, { now, turnAt: T0, own: false })
    expect(out.at - now).toBe(14 * HOUR)
  })

  it('a turn past its day is left as worked out: Codex ends no turn at its deadline', () => {
    const now = T0 + 25 * HOUR
    const read = { ...eta(0), at: now + 20 * MIN, low: now, high: now + HOUR, asOf: now }
    expect(persistentEta(read, { now, turnAt: T0, own: false })).toBe(read)
  })
})
