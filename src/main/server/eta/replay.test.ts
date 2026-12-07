import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { stripEstimate } from './kinds'
import { Model, type Stats } from './model'
import { batchLooks, batchShots, replay, START_POINT, summarize, summarizeBatches, type Trace } from './replay'
import type { Blend } from './work'

/**
 * The measure, held to a floor (docs/agents/etas.md "How far off it is"):
 * the newest 300 finished threads of the box's database on 2026-12-07
 * (read again that evening with when each thread's work last showed life,
 * track.ts `strideOf`, and the effort each ran at),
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
    // Runs of five minutes or more that came to a clean end (every step done): 376, of which 166 ran an hour or more.
    expect(quarter.runs).toBeGreaterThan(350)
    expect(longQuarter.runs).toBeGreaterThan(150)
  })

  it('holds every run, each counted alike, at each mark', () => {
    // Measured on 2026-12-07: 41.7% (18 min), 20.5% (8 min) and 22.9% (11 min) of the run.
    expect(quarter.medianShare).toBeLessThan(0.46)
    expect(half.medianShare).toBeLessThan(0.24)
    expect(three.medianShare).toBeLessThan(0.29)
    expect(quarter.medianMinutes).toBeLessThan(20)
    expect(half.medianMinutes).toBeLessThan(10)
    expect(three.medianMinutes).toBeLessThan(15)
  })

  it('holds the long runs, an hour or more, to their own floor at each mark', () => {
    // Measured: 47.0% (56 min), 19.8% (23 min) and 11.5% (16 min). A quarter of the way into a long run the time is
    // early by most of an hour: nothing a thread shows by then tells a long run from a short one near its end, and a
    // fit that leans late for it (tried, and undone) reads 65% at three quarters of every run.
    expect(longQuarter.medianShare).toBeLessThan(0.51)
    expect(longHalf.medianShare).toBeLessThan(0.23)
    expect(longThree.medianShare).toBeLessThan(0.16)
    expect(longQuarter.medianMinutes).toBeLessThan(60)
    expect(longHalf.medianMinutes).toBeLessThan(25)
    expect(longThree.medianMinutes).toBeLessThan(21)
  })

  it('gives a range that holds the truth 8 times in 10 in each of the six cells, and no wider than it has been', () => {
    // Measured: every run 91%, 96%, 86%; long runs 90%, 99%, 92% (the whole history, where the two widths were
    // set: 88%, 97%, 84% and 81%, 97%, 94%). Its middle width: the far end 14 times the near end.
    for (const row of [quarter, half, three, longQuarter, longHalf, longThree]) expect(row.inRange).toBeGreaterThanOrEqual(0.8)
    // Long runs: 15 times at each mark.
    for (const row of [quarter, half, three]) expect(row.widthFactor).toBeLessThan(16)
    for (const row of [longQuarter, longHalf, longThree]) expect(row.widthFactor).toBeLessThan(17)
  })

  it('scores the start apart, the answer before a run has worked, and judges none of it into the range', () => {
    const { starts } = replay(fixture.traces, new Model(fixture.before.stats, false), { blend: fixture.before.blend })
    const [start] = summarize(starts, [START_POINT])
    // One for each scored run, said at the run's first moment.
    expect(start.runs).toBe(quarter.runs)
    expect(starts.every((s) => s.point === 0 && s.truth === s.total)).toBe(true)
    expect(shots.some((s) => s.point === START_POINT)).toBe(false)
    // Measured: the middle miss 84% of the run (41 min), the range holding the truth 44% of the time. Slice B's to move.
    expect(start.medianShare).toBeLessThan(0.9)
  })

  it('says how often a run had ended by the time said', () => {
    // Measured: 15% a quarter in, 43% half way, 90% at three quarters: the time sits in the middle, early at the start.
    expect(quarter.held).toBeLessThan(half.held)
    expect(half.held).toBeLessThan(three.held)
    expect(quarter.held).toBeCloseTo(shots.filter((s) => s.point === 0.25 && s.truth <= s.said).length / quarter.runs, 9)
  })

  it('fits the blend again as threads end, and never on a thread still out', () => {
    const some = fixture.traces.slice(0, 150)
    const { rows, blend } = replay(some, new Model(fixture.before.stats, false), { blend: null, refit: 50 })
    expect(blend?.listed.length).toBeGreaterThan(0)
    expect(rows.length).toBeGreaterThan(300)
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

  it('sets a past batch finish beside the moment its last thread at work ended', () => {
    const child = (id: string, start: number, end: number, more: Partial<Trace> = {}): Trace => ({ id, masterId: 'm', model: 'claude-opus-5-5', type: 'implementation', createdAt: start * 60_000, reviews: [], events: run(start, end), ...more })
    // Three threads of one master at work together from 9:00, done at 60, 90 and 200 minutes; a fourth queued behind the second runs 40 more.
    const traces = [child('a', 0, 60), child('b', 0, 90), child('c', 0, 200), { ...child('d', 0, 0, { after: 'b' }), events: run(90, 130) }]
    const looks = batchLooks(traces)
    // Every half hour of the batch, each thread at the moments of its own life.
    expect(looks.get('a')).toEqual([30 * 60_000])
    expect(looks.get('c')).toEqual([30, 60, 90, 120, 150, 180].map((m) => m * 60_000))
    const model = new Model(fixture.before.stats, false)
    const { walls } = replay(traces, model, { blend: fixture.before.blend, walls: looks })
    const got = batchShots(traces, walls)
    const at30 = got.find((b) => b.at === 30 * 60_000)!
    // At 9:30 all three work and the fourth waits for the second: the truth is the last end, 200 minutes in.
    expect(at30.threads).toBe(4)
    expect(at30.truth).toBe(170 * 60_000)
    expect(at30.said).toBeGreaterThan(0)
    expect(at30.low).toBeLessThanOrEqual(at30.said)
    expect(at30.high).toBeGreaterThanOrEqual(at30.said)
    // One queued behind them with no length known leaves no finish to score: the look is skipped, not scored without it.
    const blind = walls.map((w) => ('total' in w ? { ...w, whole: null } : w))
    expect(batchShots(traces, blind).some((b) => b.at === 30 * 60_000)).toBe(false)
    // A look with one thread at work is no look at a batch.
    expect(got.some((b) => b.at >= 130 * 60_000)).toBe(false)
    const row = summarizeBatches(got)
    expect(row.looks).toBe(got.length)
    expect(row.held).toBe(got.filter((b) => b.truth <= b.said).length / got.length)
    // Another way to reckon the finish is scored by the same looks (the batch's finish by simulation is).
    expect(batchShots(traces, walls, (_children, now) => ({ at: now + 170 * 60_000, low: now, high: now + 600 * 60_000 })).find((b) => b.at === 30 * 60_000)).toMatchObject({ said: 170 * 60_000, truth: 170 * 60_000 })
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
