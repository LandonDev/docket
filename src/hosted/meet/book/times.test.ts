import { describe, expect, it } from 'vitest'
import { addDays, daysOf, newIdem, nextOpen, weekOf, weekStart } from './times'

const at = (iso: string) => Date.parse(iso)

describe('the open times by the visitor’s day', () => {
  it('groups starts by the visitor’s own day, soonest first, each once', () => {
    // 11 PM and 11:30 PM in Chicago on Dec 14 are Dec 15 in New York; the 9 AM is Dec 15 in both.
    const slots = [at('2026-12-15T15:00:00Z'), at('2026-12-15T05:00:00Z'), at('2026-12-15T05:30:00Z'), at('2026-12-15T05:00:00Z')]
    expect(daysOf(slots, 'America/Chicago').map((d) => [d.date, d.slots.length])).toEqual([
      ['2026-12-14', 2],
      ['2026-12-15', 1]
    ])
    expect(daysOf(slots, 'America/New_York').map((d) => [d.date, d.slots.length])).toEqual([['2026-12-15', 3]])
  })

  it('finds the next open day from any day', () => {
    const days = daysOf([at('2026-12-17T15:00:00Z'), at('2027-01-04T15:00:00Z')], 'America/Chicago')
    expect(nextOpen(days, '2026-12-15')?.date).toBe('2026-12-17')
    expect(nextOpen(days, '2026-12-18')?.date).toBe('2027-01-04')
    expect(nextOpen(days, '2027-01-05')).toBeNull()
  })
})

describe('the week strip', () => {
  it('starts the week on the visitor’s first weekday', () => {
    expect(weekStart('2026-12-17', 0)).toBe('2026-12-13')
    expect(weekStart('2026-12-17', 1)).toBe('2026-12-14')
    expect(weekStart('2026-12-13', 1)).toBe('2026-12-07')
    expect(weekOf('2026-12-27')).toEqual(['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })
})

describe('a confirm’s key', () => {
  it('is 22 url-safe characters, as the service takes (16 to 64)', () => {
    const idem = newIdem()
    expect(idem).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(newIdem((n) => new Uint8Array(n).fill(255))).toBe('_'.repeat(22))
    expect(newIdem()).not.toBe(idem)
  })
})
