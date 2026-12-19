import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { clipVisible, diffObservation, MORE_BELOW, type FullReason } from './diff'
import { formatObservation, parseObservation } from './observation'

interface Case {
  name: string
  prev: string | null
  next: string
  navigated?: boolean
  expect: { kind: 'full' | 'diff' | 'unchanged'; reason?: FullReason; text?: string }
}

// the same files DiffFixtureTests.swift holds Diff.swift to
const dir = resolve(__dirname, '../../main/server/computer/fixtures/diff')
const cases = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(resolve(dir, f), 'utf8')) as Case)

describe('§4.4: the diff answers as Diff.swift does', () => {
  it('has the table', () => expect(cases.length).toBeGreaterThanOrEqual(8))
  for (const c of cases)
    it(c.name, () => {
      const got = diffObservation(c.prev, c.next, { navigated: c.navigated })
      expect(got.kind).toBe(c.expect.kind)
      if (got.kind === 'full') {
        expect(got.reason).toBe(c.expect.reason)
        expect(got.text).toBe(c.next)
      } else {
        expect(got.text).toBe(c.expect.text)
        // a diff is a text of the grammar too
        expect(formatObservation(parseObservation(got.text))).toBe(got.text)
      }
    })

  it('the byte-cap case is under 60% and over 12,000 bytes', () => {
    const c = cases.find((x) => x.name === 'over-bytes')!
    const lines = c.next.split('\n').filter((l, i) => l !== c.prev!.split('\n')[i])
    const size = new TextEncoder().encode(lines.join('\n')).length
    expect(size).toBeGreaterThan(12_000)
    expect(size).toBeLessThan(0.6 * new TextEncoder().encode(c.next).length)
  })
})

describe('§4.3: the visible clip', () => {
  const text = [
    'app "Chrome" · window "Page" · 1280×800',
    '[1] window "Page"',
    '  [2] input "Address and search bar" = "https://example.com/"',
    '  [3] web area "Example"',
    '    [4] heading "Far above"',
    '    [5] list "Feed"',
    '      [6] link "On screen"',
    '      [7] link "Two screens down"',
    '      … 40 more below',
    '    [8] group "Footer"',
    '      [9] link "Ten screens down"',
    '      [10] link "Also far"',
    '    [11] link "Just above"'
  ].join('\n')
  const lines = parseObservation(text).lines
  const rects = new Map([
    [4, { y: -2000, h: 40 }],
    [5, { y: 0, h: 5000 }],
    [6, { y: 100, h: 20 }],
    [7, { y: 1700, h: 20 }],
    [8, { y: 11000, h: 900 }],
    [9, { y: 8100, h: 20 }],
    [10, { y: 8200, h: 20 }],
    [11, { y: -500, h: 20 }]
  ])
  const shown = (l: ReturnType<typeof clipVisible>['lines']): (number | string)[] =>
    l.map((x) => ('index' in x ? x.index : x.type))

  it('keeps one screen above and three below, lines with no rect and their summaries', () => {
    const got = clipVisible(lines, rects, { top: 0, height: 800 })
    expect(shown(got.lines)).toEqual([1, 2, 3, 5, 6, 7, 'more', 11])
    expect(got.below).toBe(3)
  })

  it('keeps the ancestors of a kept line so the depths hold', () => {
    const got = clipVisible(lines, rects, { top: 7600, height: 800 })
    expect(shown(got.lines)).toEqual([1, 2, 3, 8, 9, 10])
    expect(got.below).toBe(0)
    const kept = { ...parseObservation(text), lines: got.lines }
    expect(() => parseObservation(formatObservation(kept))).not.toThrow()
  })

  it('names the way to the rest', () => {
    expect(MORE_BELOW(3)).toBe('… 3 more below: browser_find or browser_read {full}')
  })
})
