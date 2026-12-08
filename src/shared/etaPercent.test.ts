import { describe, expect, it } from 'vitest'
import { EtaProgressSchema } from './contract-eta'
import { PERCENT_CASES, PERCENT_MOST, percentOf, percentWords } from './etaPercent'

describe('the percent every reader says', () => {
  it.each(PERCENT_CASES.map(([progress, asOf, now, percent]) => ({ progress, asOf, now, percent })))('$progress at $now is $percent', ({ progress, asOf, now, percent }) => {
    expect(EtaProgressSchema.safeParse(progress).success).toBe(true)
    expect(percentOf(progress, asOf, now)).toBe(percent)
  })

  it('is a whole number from 0 to 99 whatever it is given, and never falls as the clock runs', () => {
    let seed = 7
    const next = (n: number): number => ((seed = (seed * 48271) % 2147483647), seed % n)
    for (let i = 0; i < 2_000; i++) {
      const progress = { worked: next(10_000_000), total: next(10_000_000), rate: next(4), ...(next(3) === 0 ? { floor: next(120) } : {}) }
      const asOf = next(1_000_000)
      let last = -1
      for (const later of [0, 1_000, 60_000, 3_600_000]) {
        const pct = percentOf(progress, asOf, asOf + later)
        expect(Number.isInteger(pct) && pct >= 0 && pct <= PERCENT_MOST).toBe(true)
        expect(pct).toBeGreaterThanOrEqual(last)
        last = pct
      }
    }
  })

  it('is written as the number and a percent sign', () => {
    expect(percentWords({ worked: 2_220_000, total: 3_600_000, rate: 0 }, 0, 0)).toBe('61%')
  })
})
