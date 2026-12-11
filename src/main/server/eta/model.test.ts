import { describe, expect, it } from 'vitest'
import { leftOf, Model, phi, phiInv, SEED_WEIGHT, SubModel, subKey } from './model'

const MIN = 60_000

describe('the model', () => {
  it('reads a key as the middle of its samples', () => {
    const m = new Model()
    for (const v of [2, 4, 8, 4, 4]) m.add('step/build/opus', v * MIN)
    const r = m.read('step/build/opus')!
    expect(r.median / MIN).toBeCloseTo(4, 1)
    expect(r.n).toBe(5)
  })

  it('pulls a key with few samples toward its parent, and lets it go as its own come in', () => {
    const m = new Model()
    for (let i = 0; i < 200; i++) m.add('step/review/opus', 10 * MIN)
    // A new model's first review ran 40 minutes: read as mostly what reviews have run.
    m.add('step/review/fable', 40 * MIN)
    const one = m.read('step/review/fable')!.median / MIN
    expect(one).toBeGreaterThan(10)
    expect(one).toBeLessThan(14)
    for (let i = 0; i < 60; i++) m.add('step/review/fable', 40 * MIN)
    expect(m.read('step/review/fable')!.median / MIN).toBeGreaterThan(33)
  })

  it('reads a key never sampled from its parent, and nothing from nothing', () => {
    const m = new Model()
    expect(m.read('step/build/opus')).toBeNull()
    m.add('step/build/opus', 6 * MIN)
    expect(m.read('step/build/gpt')!.median / MIN).toBeCloseTo(6, 5)
    expect(m.read('step/build/gpt')!.n).toBe(0)
    expect(m.read('ratio/build/gpt')).toBeNull()
  })

  it('counts a seed key for SEED_WEIGHT samples at most, so this host soon outweighs it', () => {
    const seeded = new Model({ 'bstep/gate': { n: 5_000, mean: Math.log(10 * MIN), m2: 100 } })
    expect(seeded.get('bstep/gate')!.n).toBe(SEED_WEIGHT)
    for (let i = 0; i < 120; i++) seeded.add('bstep/gate', 20 * MIN)
    expect(seeded.read('bstep/gate')!.median / MIN).toBeGreaterThan(16)
  })

  it('ignores a sample that is not a positive number', () => {
    const m = new Model()
    m.add('landing', 0)
    m.add('landing', NaN)
    m.add('landing', -5)
    expect(m.read('landing')).toBeNull()
  })

  it('dumps what it holds, to be read back', () => {
    const m = new Model()
    m.add('step/build/opus', 3 * MIN)
    m.add('step/build/opus', 5 * MIN)
    const again = new Model(m.dump())
    expect(again.read('step/build/opus')!.median).toBeCloseTo(m.read('step/build/opus')!.median, -2)
  })
})

describe('the log-normal', () => {
  it('has a cumulative distribution and its inverse that agree', () => {
    for (const p of [0.01, 0.1, 0.25, 0.5, 0.75, 0.9, 0.99]) expect(phi(phiInv(p))).toBeCloseTo(p, 5)
    expect(phi(0)).toBeCloseTo(0.5, 6)
  })

  it('leaves the whole length before anything has passed', () => {
    expect(leftOf(10 * MIN, 0.8, 0)).toBeCloseTo(10 * MIN, 0)
  })

  it('leaves less as time passes, and never nothing', () => {
    const at = (elapsed: number): number => leftOf(10 * MIN, 0.8, elapsed * MIN) / MIN
    expect(at(2)).toBeLessThan(10)
    expect(at(2)).toBeGreaterThan(at(6))
    for (const e of [10, 20, 60, 600, 6_000]) expect(at(e)).toBeGreaterThan(0)
  })

  it('expects a step that has outrun its usual length to run on, the longer the further it is over', () => {
    const at = (elapsed: number): number => leftOf(10 * MIN, 0.8, elapsed * MIN) / MIN
    expect(at(60)).toBeGreaterThan(at(20))
    expect(at(240)).toBeGreaterThan(at(60))
  })

  it('gives the low and high ends either side of the middle', () => {
    expect(leftOf(10 * MIN, 0.8, 5 * MIN, 0.1)).toBeLessThan(leftOf(10 * MIN, 0.8, 5 * MIN, 0.5))
    expect(leftOf(10 * MIN, 0.8, 5 * MIN, 0.9)).toBeGreaterThan(leftOf(10 * MIN, 0.8, 5 * MIN, 0.5))
  })
})

describe('the table as a subagent reads it', () => {
  it('teaches trees of its own: nothing a subagent adds is a sample of a thread key', () => {
    const base = new Model()
    for (let i = 0; i < 20; i++) base.add('step/build/opus', 30 * MIN)
    const before = JSON.stringify(base.get('step/build/opus'))
    const sub = new SubModel(base)
    sub.add('step/build/opus', 4 * MIN)
    expect(JSON.stringify(base.get('step/build/opus'))).toBe(before)
    expect(base.get(subKey('step/build/opus'))!.n).toBe(1)
    expect(base.get('sub-step')!.n).toBe(1)
  })

  it('reads from what threads have run until subagents have run, then from the subagents', () => {
    const base = new Model()
    for (let i = 0; i < 200; i++) base.add('step/build/opus', 30 * MIN)
    const sub = new SubModel(base)
    // No subagent yet: the threads' reading, behind which no sample of a subagent stands.
    expect(sub.read('step/build/opus')!.median / MIN).toBeCloseTo(30, 1)
    expect(sub.read('step/build/opus')!.n).toBe(0)
    sub.add('step/build/opus', 4 * MIN)
    const one = sub.read('step/build/opus')!.median / MIN
    expect(one).toBeLessThan(30)
    expect(one).toBeGreaterThan(20)
    for (let i = 0; i < 80; i++) sub.add('step/build/opus', 4 * MIN)
    expect(sub.read('step/build/opus')!.median / MIN).toBeLessThan(5)
    // A key no thread has is the subagents' alone.
    sub.add('run/agent-explorer/opus/t1', 6 * MIN)
    expect(sub.read('run/agent-explorer/opus/t1')!.median / MIN).toBeCloseTo(6, 1)
  })

  it('counts only what subagents were judged by: a thread lean is no lean of a subagent', () => {
    const base = new Model()
    for (let i = 0; i < 50; i++) base.add('calib/list/a', 1.4)
    const sub = new SubModel(base)
    expect(sub.get('calib/list/a')).toBeUndefined()
    sub.add('calib/list/a', 0.8)
    expect(sub.get('calib/list/a')!.n).toBe(1)
  })
})
