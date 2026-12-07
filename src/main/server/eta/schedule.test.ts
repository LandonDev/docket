import { describe, expect, it } from 'vitest'
import type { Coming, Eta } from '@shared/contract-eta'
import { planShape, stands, type Plan } from './schedule'

const MIN = 60_000
const T0 = Date.UTC(2026, 11, 7, 15, 0)
const eta = (minutes: number, waits: NonNullable<Eta['basis']['waits']> = []): Eta => ({ at: T0 + minutes * MIN, low: T0 + (minutes - 5) * MIN, high: T0 + (minutes + 20) * MIN, asOf: T0, basis: { from: 'history', samples: 9, ...(waits.length ? { waits } : {}) } })
const planned = (id: string, start: number, end: number): Coming => ({ kind: 'planned', id, title: id, startAt: T0 + start * MIN, eta: eta(end, start > 0 ? [{ kind: 'sibling', ms: start * MIN }] : []) })
const step = (id: string, start: number, end: number): Coming => ({ kind: 'step', id, title: id, stepKind: 'gate', startAt: T0 + start * MIN, eta: eta(end, [{ kind: 'steps', ms: start * MIN }]) })
const plan = (coming: Coming[], finish?: number, queued: Plan['queued'] = {}): Plan => ({ queued, coming, ...(finish !== undefined ? { finish: eta(finish) } : {}) })
const waiter = (start: number, end: number, kind: 'slot' | 'sibling' = 'slot'): Plan['queued'][string] => ({ startAt: T0 + start * MIN, eta: eta(end), wait: { kind, ms: start * MIN } })

describe("a plan's shape", () => {
  it('is the things it lists, which are timed and what each waits on', () => {
    const one = plan([planned('p', 0, 60), step('gate', 60, 72)], 72)
    expect(planShape(one)).toBe(planShape(plan([planned('p', 0, 61), step('gate', 61, 73)], 73)))
    // Another thing, a thing no longer timed, a finish gone: another plan.
    expect(planShape(plan([planned('p', 0, 60)], 60))).not.toBe(planShape(one))
    expect(planShape(plan([{ kind: 'planned', id: 'p', title: 'p' }, step('gate', 60, 72)]))).not.toBe(planShape(one))
    expect(planShape(plan([planned('p', 0, 60), step('gate', 60, 72)]))).not.toBe(planShape(one))
  })

  it('changes when a wait begins or ends: a thing is counted from when it could start, never from before', () => {
    // The plan waited for a thread and now can start.
    expect(planShape(plan([planned('p', 30, 90)], 90))).not.toBe(planShape(plan([planned('p', 0, 60)], 60)))
    // A thread not yet started: free, waiting for a slot, waiting for its sibling.
    const q = (w: Plan['queued'][string]) => planShape(plan([], 60, { q: w }))
    expect(q(waiter(0, 60))).toBe(q(waiter(0, 61)))
    expect(q(waiter(0, 60))).not.toBe(q(waiter(10, 70)))
    expect(q(waiter(10, 70, 'slot'))).not.toBe(q(waiter(10, 70, 'sibling')))
  })
})

describe('whether a plan still stands', () => {
  const fresh = (on: number): Plan => plan([planned('p', on, 60 + on), step('gate', 60 + on, 72 + on)], 72 + on, { q: waiter(on, 40 + on) })
  const kept = fresh(0)

  it('stands while every time is ahead and close to the fresh one', () => {
    expect(stands(kept, fresh(1), T0 + MIN)).toBe(true)
    expect(stands(kept, fresh(3), T0 + 3 * MIN)).toBe(true)
  })

  it('falls when one time is off by enough to matter: the plan moves whole', () => {
    // Ten minutes on, the thread forty minutes long is off by more than a tenth of what it has left.
    expect(stands(kept, fresh(10), T0 + 10 * MIN)).toBe(false)
  })

  it('falls when it times other things than the fresh look, or one of its times has passed', () => {
    expect(stands(plan(kept.coming, 72), fresh(1), T0 + MIN)).toBe(false)
    expect(stands(kept, plan(kept.coming, undefined, kept.queued), T0 + MIN)).toBe(false)
    expect(stands(kept, fresh(1), T0 + 41 * MIN)).toBe(false)
    // The very same times, one of them gone by: it stands no more, however close.
    expect(stands(kept, kept, T0 + 39 * MIN)).toBe(true)
    expect(stands(kept, kept, T0 + 40 * MIN)).toBe(false)
  })

  it('takes what a planned thread is said to wait for as part of the plan, done or not', () => {
    const free: Coming = { kind: 'planned', id: 'p', title: 'p', startAt: T0, eta: eta(60) }
    expect(planShape(plan([{ ...free, after: ['Build API'] }], 60))).not.toBe(planShape(plan([free], 60)))
  })
})
