import type { SisterExchange } from '@shared/contract-sister'
import { describe, expect, it } from 'vitest'
import { dayLabel, dayShown, daysOf, isOpen, NO_FOLDS, opening, pageNow } from './living'

const now = new Date(2026, 11, 19, 15, 0).getTime()
const ex = (id: number, askedAt: number, state: SisterExchange['state'] = 'done') =>
  ({ id, question: `q${id}`, askedAt, answer: 'a', state, firstWordAt: null, endedAt: null, model: null, sources: [], unknown: null, reading: null, error: null }) as SisterExchange

describe('the living page by day', () => {
  it('groups by his day, oldest first, with Today and Yesterday by name', () => {
    const days = daysOf([ex(1, now - 3 * 86_400_000), ex(2, now - 86_400_000), ex(3, now - 60_000), ex(4, now)], now)
    expect(days.map((d) => [d.label === 'Today' || d.label === 'Yesterday' ? d.label : 'earlier', d.exchanges.length, d.today])).toEqual([
      ['earlier', 1, false],
      ['Yesterday', 1, false],
      ['Today', 2, true]
    ])
    expect(dayLabel(now - 3 * 86_400_000, now)).not.toBe('Today')
  })
  it('opens the newest three by rule, his choice over it, and one still being written always', () => {
    expect([0, 1, 2, 3].map((rank) => isOpen(ex(1, now), rank, NO_FOLDS))).toEqual([true, true, true, false])
    expect(isOpen(ex(1, now, 'answering'), 9, NO_FOLDS)).toBe(true)
    const folds = opening(NO_FOLDS, ex(7, now), 'day')
    expect(isOpen(ex(7, now), 9, folds)).toBe(true)
    expect(folds.days.has('day')).toBe(true)
    expect(isOpen(ex(8, now), 0, { ...NO_FOLDS, folded: new Set([8]) })).toBe(false)
  })
})

describe('a window left open past midnight', () => {
  it('reads the days against his newest question, so it is Today and drawn', () => {
    const opened = new Date(2026, 11, 19, 23, 50).getTime()
    const after = new Date(2026, 11, 20, 0, 10).getTime()
    const exchanges = [ex(1, opened - 60_000), ex(2, after)]
    const days = daysOf(exchanges, pageNow(exchanges, opened))
    expect(days.at(-1)).toMatchObject({ today: true, label: 'Today' })
    expect(days.at(-1)!.exchanges.map((e) => e.id)).toEqual([2])
    expect(dayShown(days.at(-1)!, NO_FOLDS)).toBe(true)
  })
  it('never folds a day she is answering in', () => {
    const days = daysOf([ex(1, now - 86_400_000, 'answering')], now)
    expect(days[0]!.today).toBe(false)
    expect(dayShown(days[0]!, NO_FOLDS)).toBe(true)
  })
})
