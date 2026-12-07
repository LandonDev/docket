import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { stripEstimate } from './kinds'
import { Model, type Stats } from './model'
import { momentOf, replay, summarize, type Trace } from './replay'
import type { Blend } from './work'

/**
 * The measure, held to a floor (docs/agents/etas.md "How far off it is"):
 * the newest 300 finished threads of the box's database on 2026-12-07,
 * with no text left in them (fixture.ts), played against the model and the
 * blend as they stood before the first of them. scripts/eta-replay.ts
 * --write makes the fixture and prints the same table.
 */
const fixture = JSON.parse(gunzipSync(readFileSync(join(__dirname, 'replay.fixture.json.gz'))).toString()) as {
  before: { stats: Stats; blend: Blend | null }
  traces: Trace[]
}

/** A run of one task from `start` to `end`, in minutes. */
const run = (start: number, end: number): Trace['events'] => [
  [start * 60_000, { type: 'user-text', chars: 900 }],
  [start * 60_000, { type: 'status', status: 'running' }],
  [(start + 1) * 60_000, { type: 'tool-call', callId: `c${start}`, name: 'TaskCreate', input: { subject: 'build' } }],
  [(start + 1) * 60_000, { type: 'tool-result', callId: `c${start}`, output: '#1' }],
  [(end - 1) * 60_000, { type: 'tool-call', callId: `u${start}`, name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } }],
  [end * 60_000, { type: 'status', status: 'idle' }]
]

describe('the replay', () => {
  const { shots } = replay(fixture.traces, new Model(fixture.before.stats, false), { blend: fixture.before.blend })
  const [quarter, half, three] = summarize(shots)
  const long = shots.filter((s) => s.total >= 3_600_000)
  const [longQuarter, longHalf, longThree] = summarize(long)

  it('plays enough runs to mean something', () => {
    expect(fixture.traces).toHaveLength(300)
    // Runs of five minutes or more that came to a clean end (every step done): 413, of which 175 ran an hour or more.
    expect(quarter.runs).toBeGreaterThan(350)
    expect(longQuarter.runs).toBeGreaterThan(150)
  })

  it('is right in the middle over the three marks, each run counted by its length', () => {
    // Measured on 2026-12-07: said/true 1.15, off by a factor of 1.80 in the middle, 33 minutes. The first fit, which
    // counted every run's marks alike, said 0.60 of the truth so counted: early most of the time.
    const moment = momentOf(shots)
    expect(moment.bias).toBeGreaterThan(0.8)
    expect(moment.bias).toBeLessThan(1.45)
    expect(moment.factor).toBeLessThan(2.05)
    expect(moment.medianMinutes).toBeLessThan(40)
  })

  it('holds the long runs, an hour or more, to their own floor at each mark', () => {
    // Measured: 29.1% (34 min), 17.0% (20 min) and 41.9% (52 min) of the run. The first fit read 51%, 24% and 11% on
    // the whole history: it was early by hours a quarter of the way in and close near the end; this one is closer
    // through the first half and late near the end. Nothing visible at an equal state tells the two apart.
    expect(longQuarter.medianShare).toBeLessThan(0.34)
    expect(longHalf.medianShare).toBeLessThan(0.21)
    expect(longThree.medianShare).toBeLessThan(0.47)
    expect(longQuarter.medianMinutes).toBeLessThan(40)
    expect(longHalf.medianMinutes).toBeLessThan(24)
    expect(longThree.medianMinutes).toBeLessThan(58)
    const moment = momentOf(long)
    expect(moment.bias).toBeGreaterThan(0.75)
    expect(moment.bias).toBeLessThan(1.3)
  })

  it('holds every run, each counted alike, at each mark', () => {
    // Measured: 26.2% (11 min), 34.2% (16 min) and 68.8% (32 min). A short run near its end reads late: the cost of
    // being right at the moment he looks, where long runs are most of what is running.
    expect(quarter.medianShare).toBeLessThan(0.31)
    expect(half.medianShare).toBeLessThan(0.39)
    expect(three.medianShare).toBeLessThan(0.74)
    expect(quarter.medianMinutes).toBeLessThan(13)
    expect(half.medianMinutes).toBeLessThan(19)
    expect(three.medianMinutes).toBeLessThan(36)
  })

  it('gives a range that holds the truth 8 times in 10 at every mark, runs counted alike and by their length', () => {
    // Measured: alike 97%, 98%, 91%; by length 92%, 100%, 97%; long runs 96%, 100%, 99% and 90%, 100%, 100%.
    for (const row of [quarter, half, three, longQuarter, longHalf, longThree]) {
      expect(row.inRange).toBeGreaterThanOrEqual(0.8)
      expect(row.inRangeByLength).toBeGreaterThanOrEqual(0.8)
    }
  })

  it('fits the blend again as threads end, on rows that each count for their run length, and never on a thread still out', () => {
    const some = fixture.traces.slice(0, 150)
    const { rows, blend } = replay(some, new Model(fixture.before.stats, false), { blend: null, refit: 50 })
    expect(blend?.listed.length).toBeGreaterThan(0)
    expect(rows.length).toBeGreaterThan(300)
    expect(rows.some((r) => (r.weight ?? 1) > 4)).toBe(true)
    expect(rows.some((r) => (r.weight ?? 1) < 1)).toBe(true)
    // A thread teaches only once it has ended: one that began before another and ended after it is unknown to it.
    const long: Trace = { model: 'claude-opus-5-5', type: 'implementation', createdAt: 0, reviews: [], events: run(0, 240) }
    const short: Trace = { model: 'claude-opus-5-5', type: 'implementation', createdAt: 10 * 60_000, reviews: [], events: run(10, 30) }
    const seen: number[] = []
    const model = new Model()
    replay([long, short], model, { onThread: (_i, shots) => void (shots.length || seen.push(model.get('runAll/implementation/opus')?.n ?? 0)) })
    // Asked before and after each of the two threads is played: the long one, still out, has taught nothing.
    expect(seen).toEqual([0, 0, 0, 0])
    expect(model.get('runAll/implementation/opus')?.n).toBe(2)
  })

  it('holds nothing of a thread words: a task is its kind, a call its number', () => {
    const names = new Set<string>()
    for (const trace of fixture.traces) {
      for (const [, e] of trace.events) {
        const input = (e.input ?? {}) as { subject?: string; todos?: { content?: string }[]; plan?: { content?: string }[] }
        if (input.subject) names.add(stripEstimate(input.subject))
        for (const item of input.todos ?? input.plan ?? []) if (item.content) names.add(stripEstimate(item.content))
        if (e.type === 'user-text') expect(Object.keys(e).sort()).toEqual(expect.arrayContaining(['chars', 'type']))
        expect((e as { text?: unknown }).text).toBeUndefined()
      }
    }
    expect([...names].sort()).toEqual(['build', 'docs', 'land', 'proof', 'read', 'review'])
  })
})
