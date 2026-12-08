import { describe, expect, it } from 'vitest'
import { CASES, checkCase, measure, readme, type Item, type Running, type Sample } from './boardMotionReport'

/** A frame of samples: items by key at a top, 32px tall, settled unless said. */
const item = (key: string, top: number, over: Partial<Item> = {}): Item => ({ key, top, height: 32, ty: top, opacity: 1, innerTy: 0, moving: false, ...over })
const sample = (t: number, items: Item[], animations: Running[] = [], mark: Sample['mark'] = null): Sample => ({ t, head: { top: 36, height: 96 }, words: null, mark, items, animations })
const running = (target: string, over: Partial<Running> = {}): Running => ({ kind: 'Animation', property: '', target, time: 0, duration: 120, iterations: 1, state: 'running', opacity: 0.5, ty: 0, box: null, ...over })

describe('measure', () => {
  it('tells a travel from a jump, and a moment at an estimated place from either', () => {
    const m = measure([
      sample(0, [item('a', 0), item('b', 40)]),
      sample(16, [item('a', 0), item('b', 60)]),
      sample(32, [item('a', 0), item('b', 52, { moving: true })]),
      sample(48, [item('a', 0), item('b', 68, { moving: true })]),
      sample(64, [item('a', 0), item('b', 72)]),
    ])
    expect(m.travels).toEqual([{ key: 'b', from: 40, to: 72, px: 32, startMs: 16, endMs: 64, frames: 2, stepped: 1, via: [60] }])
    expect(m.moved).toBe(true)
  })

  it('counts finite animations only: a spinner that turns while its thread works is no change', () => {
    const m = measure([sample(0, [], [running('item:r:a span[turning]', { iterations: Infinity })]), sample(16, [], [running('head span[status-words]')])])
    expect(m.animations.map((a) => a.target)).toEqual(['head span[status-words]'])
  })

  it('finds items drawn over each other while they show, not while hidden', () => {
    const m = measure([sample(0, [item('a', 0), item('new', 20, { opacity: 0 })]), sample(16, [item('a', 0), item('new', 20, { opacity: 0.5 })]), sample(32, [item('a', 0), item('new', 31, { opacity: 1 })])])
    expect(m.overlaps).toEqual([{ upper: 'a', lower: 'new', maxPx: 12, firstMs: 16, lastMs: 16, frames: 1 }])
  })

  it('reads the arrival mark’s hold and fade', () => {
    const marked = (t: number, opacity: number) => sample(t, [], [], { opacity, box: [0, 0, 864, 96] })
    const m = measure([sample(0, []), marked(10, 1), marked(1610, 1), marked(1910, 0.5), marked(2210, 0)])
    expect(m.mark).toMatchObject({ firstMs: 10, lastMs: 2210, holdUntilMs: 1610 })
  })
})

describe('checkCase', () => {
  it('passes a fade in place on its time, and says what travelled where nothing should', () => {
    const still = [sample(0, [item('a', 0)]), sample(16, [item('a', 0)], [running('item:a span[due] "8:20"', { duration: 120 })])]
    expect(checkCase('row-done-by', false, still).findings).toEqual([])
    const moved = [sample(0, [item('a', 0)]), sample(16, [item('a', 10, { moving: true })]), sample(32, [item('a', 20)])]
    expect(checkCase('own-press', false, moved).findings[0]).toContain('His own tap moves nothing, yet a glided 20px')
  })

  it('holds Reduce Motion to no movement: a rise or a glide is a finding', () => {
    const rose = [sample(0, []), sample(16, [], [running('head span[status-words]', { ty: 3, duration: 180 })])]
    expect(checkCase('new-update', true, rose).findings.some((f) => f.startsWith('Reduce Motion drops movement'))).toBe(true)
  })

  it('names a group change that jumped instead of travelling', () => {
    const jumped = [sample(0, [item('bar', 300)]), sample(16, [item('bar', 100)])]
    expect(checkCase('row-changes-group', false, jumped).findings).toContain('No row travelled: the rows jumped to their new places.')
  })
})

it('writes every case’s ruling and what did not match at the top', () => {
  const findings = checkCase('own-press', false, [sample(0, [item('a', 0)]), sample(16, [item('a', 10, { moving: true })]), sample(32, [item('a', 20)])])
  const text = readme({ 'own-press': { dark: findings } }, CASES)
  expect(text).toContain('## What does not match the ruling')
  expect(text.indexOf('**own-press** (dark): His own tap moves nothing')).toBeLessThan(text.indexOf('## own-press'))
  expect(text).toContain(CASES.find((c) => c.name === 'own-press')!.ruling)
})
