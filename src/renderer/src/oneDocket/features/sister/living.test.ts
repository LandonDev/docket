import type { SisterExchange } from '@shared/contract-sister'
import { describe, expect, it } from 'vitest'
import { dayLabel, dayShown, daysOf, isOpen, NO_FOLDS, openRule, opening, pageNow } from './living'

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
    const page = [1, 2, 3, 4].map((id) => ex(id, now - (5 - id) * 60_000))
    const rule = openRule(page, now)
    expect(page.map((e) => isOpen(e, rule, NO_FOLDS))).toEqual([false, true, true, true])
    expect(isOpen(ex(1, now, 'answering'), rule, NO_FOLDS)).toBe(true)
    const folds = opening(NO_FOLDS, ex(1, now), 'day')
    expect(isOpen(ex(1, now), rule, folds)).toBe(true)
    expect(folds.days.has('day')).toBe(true)
    expect(isOpen(ex(4, now), rule, { ...NO_FOLDS, folded: new Set([4]) })).toBe(false)
  })
  it('reads the rule when the page is drawn: an answer that comes after stands open, and none folds by itself', () => {
    const page = [1, 2, 3].map((id) => ex(id, now - (5 - id) * 60_000))
    const rule = openRule(page, now)
    const grown = [...page, ex(4, now), ex(5, now)]
    expect(grown.map((e) => isOpen(e, rule, NO_FOLDS))).toEqual([true, true, true, true, true])
    // Drawn again, the rule is read again.
    expect(grown.map((e) => isOpen(e, openRule(grown, now), NO_FOLDS))).toEqual([false, false, true, true, true])
    // An earlier day's answers are behind their day's row, never open by rule.
    expect(isOpen(ex(1, now - 86_400_000), openRule([ex(1, now - 86_400_000)], now), NO_FOLDS)).toBe(false)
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
