import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { stripEstimate } from './kinds'
import { Model, type Stats } from './model'
import { phaseKey } from './work'
import { learn, batchLooks, batchShots, outlookAllDone, percentMiss, percentRows, replay, START_POINT, statedPercent, summarize, summarizeBatches, type ReplayShot, type Trace } from './replay'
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
    // Runs of five minutes or more that came to a clean end (every step done): 364, of which 161 ran an hour or more.
    expect(quarter.runs).toBeGreaterThan(350)
    expect(longQuarter.runs).toBeGreaterThan(150)
  })

  it('holds every run, each counted alike, at each mark', () => {
    // Measured on 2026-12-07: 41.2% (18 min), 20.4% (8 min) and 21.9% (10 min) of the run.
    expect(quarter.medianShare).toBeLessThan(0.46)
    expect(half.medianShare).toBeLessThan(0.24)
    expect(three.medianShare).toBeLessThan(0.29)
    expect(quarter.medianMinutes).toBeLessThan(20)
    expect(half.medianMinutes).toBeLessThan(10)
    expect(three.medianMinutes).toBeLessThan(15)
  })

  it('holds the long runs, an hour or more, to their own floor at each mark', () => {
    // Measured: 47.3% (57 min), 20.2% (23 min) and 11.6% (16 min). A quarter of the way into a long run the time is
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
    // Measured: every run 91%, 96%, 86%; long runs 91%, 99%, 93% (the whole history, where the two widths were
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
    // Measured: the middle miss 69% of the run (31 min), the range holding the truth 67% of the time; before the
    // start table (work.ts `startLength`), 84% and 44%. Runs of an hour or more: 78% and 39%, from 91% and 10%.
    expect(start.medianShare).toBeLessThan(0.75)
    expect(start.inRange).toBeGreaterThan(0.6)
    const [longStart] = summarize(starts.filter((s) => s.total >= 3_600_000), [START_POINT])
    expect(longStart.medianShare).toBeLessThan(0.84)
    expect(longStart.inRange).toBeGreaterThan(0.33)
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
    // The same look asked when every thread is done, what an end step would start from: never before the last row,
    // since one of four may run long, and inside a range of its own.
    const done = batchShots(traces, walls, outlookAllDone).find((b) => b.at === 30 * 60_000)!
    expect(done.truth).toBe(at30.truth)
    expect(done.said).toBeGreaterThanOrEqual(at30.said)
    expect(done.low).toBeLessThan(done.said)
    expect(done.high).toBeGreaterThan(done.said)
    // Another way to reckon the finish is scored by the same looks.
    expect(batchShots(traces, walls, (_children, now) => ({ at: now + 170 * 60_000, low: now, high: now + 600 * 60_000 })).find((b) => b.at === 30 * 60_000)).toMatchObject({ said: 170 * 60_000, truth: 170 * 60_000 })
  })

  it('reads a thread own minutes at the words that asked for them, from when the host noted them', () => {
    const estimated = (start: number, end: number): Trace['events'] => [
      [start * 60_000, { type: 'user-text', chars: 900 }],
      [start * 60_000, { type: 'status', status: 'running' }],
      [(start + 1) * 60_000, { type: 'tool-call', callId: `c${start}`, name: 'TaskCreate', input: { subject: 'build (10m)' } }],
      [(start + 1) * 60_000, { type: 'tool-result', callId: `c${start}`, output: '#1' }],
      [(end - 1) * 60_000, { type: 'tool-call', callId: `u${start}`, name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } }],
      [end * 60_000, { type: 'status', status: 'idle' }]
    ]
    // A chat retyped to a build at minute 100: its run before was asked with the first words, the run after with the second.
    const trace: Trace = { model: 'claude-opus-5-5', provider: 'claude', type: 'implementation', createdAt: 0, reviews: [], words: 2, wordsAt: 100 * 60_000, events: [...estimated(0, 30), ...estimated(120, 140)] }
    const model = new Model()
    replay([trace], model)
    expect(model.get('ownLevel/w1/opus/claude')!.n).toBe(1)
    expect(Math.exp(model.get('ownLevel/w1/opus/claude')!.mean)).toBeCloseTo(3, 0)
    expect(Math.exp(model.get('ownLevel/w2/opus/claude')!.mean)).toBeCloseTo(2, 5)
  })

  it('judges the percent the reverse way: when it said about N, where the run truly was', () => {
    // An answer is a percent: the work behind it over that and what it said was left.
    const shot = (truePct: number, saidLeft: number): ReplayShot => ({ point: truePct / 100, total: 100 * 60_000, truth: (100 - truePct) * 60_000, said: saidLeft * 60_000, low: 0, high: 0, listed: true, features: [], asks: false })
    expect(statedPercent(shot(50, 50))).toBe(50)
    expect(statedPercent(shot(25, 25))).toBe(50)
    // Three looks that said about 50: truly at 25, 50 and 60 of the run.
    const looks = [shot(25, 25), shot(50, 50), shot(60, 62), shot(90, 10)]
    const [fifty, ninety] = percentRows(looks, [50, 90])
    expect(fifty).toMatchObject({ said: 50, looks: 3, truth: 50, low: 25, high: 60 })
    expect(ninety).toMatchObject({ looks: 1, truth: 90 })
    expect(percentMiss(looks)).toBeCloseTo(0, 5)
    // A correction is scored by the same looks.
    expect(percentMiss(looks, (pct) => pct - 10)).toBeCloseTo(10, 0)
    // Over the fixture, with a task list: said and true agree in the middle at a quarter, half and three quarters, to ten points.
    const grid: ReplayShot[] = []
    replay(fixture.traces, new Model(fixture.before.stats, false), { blend: fixture.before.blend, percent: true, onThread: (_i, _s, _b, _st, pointed) => void grid.push(...(pointed ?? [])) })
    const listed = percentRows(grid.filter((s) => s.listed), [25, 50, 75])
    for (const row of listed) expect(Math.abs(row.truth - row.said)).toBeLessThanOrEqual(15)
    expect(percentMiss(grid.filter((s) => s.listed))).toBeLessThan(18)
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

describe('subagents in the replay', () => {
  /** Threads of twenty minutes, one an hour, and subagents of ten minutes between them. */
  const threads: Trace[] = Array.from({ length: 30 }, (_, i) => ({ id: `t${i}`, model: 'claude-opus-5-5', provider: 'claude', type: 'implementation', createdAt: i * 3_600_000, reviews: [], events: run(i * 60, i * 60 + 20) }))
  const subs: Trace[] = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, model: 'claude-opus-5-5', provider: 'claude', type: null, parentId: `t${i}`, agentType: 'explorer', createdAt: i * 3_600_000 + 60_000, reviews: [], events: run(i * 60 + 2, i * 60 + 12) }))

  it('scores every thread the same with subagents played among them', () => {
    const alone = new Model()
    const without = replay(threads, alone)
    const model = new Model()
    const together = replay(threads, model, { subs })
    expect(JSON.stringify(together.shots)).toBe(JSON.stringify(without.shots))
    expect(JSON.stringify(together.starts)).toBe(JSON.stringify(without.starts))
    // What the subagents taught is in trees of their own, beside a table that is otherwise the same.
    const taught = Object.entries(model.dump())
    expect(JSON.stringify(taught.filter(([key]) => !key.startsWith('sub-')))).toBe(JSON.stringify(Object.entries(alone.dump())))
    expect(model.get('sub-run/agent-explorer/opus/t1/default/opus-5-5')!.n).toBe(30)
  })

  it('scores Persistent turns without fitting either blend to their answers', () => {
    const persistent = { provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'persistent' }
    const model = new Model()
    model.add('run', 20 * 60_000)
    const before = JSON.stringify(model.dump())
    const got = replay([{ ...threads[1], ...persistent }], model, { subs: [{ ...subs[1], ...persistent }], refit: 1, subFit: true })
    expect(got.shots.length).toBeGreaterThan(0)
    expect(got.rows).toEqual([])
    expect(got.subRows).toEqual([])
    expect(JSON.stringify(model.dump())).toBe(before)
  })

  it('scores a subagent from the subagents before it, by its role', () => {
    const scored: ReplayShot[] = []
    replay(threads, new Model(), { subs, onSub: (i, shots) => void (i >= 10 && scored.push(...shots)) })
    const [quarter, half, three] = summarize(scored)
    expect(quarter.runs).toBe(20)
    // Ten minutes every time: by the tenth, the answer is within a minute or two of the truth at each mark.
    for (const row of [quarter, half, three]) expect(row.medianMinutes).toBeLessThan(2.5)
  })
})

it('learns time to finish only from past completed phases and keeps Persistent out of replay training', () => {
  const model = new Model()
  const fact = {
    fact: 'run' as const, first: true, clean: true, took: 900000, at: 1000000, startedAt: 100000, wall: 900000,
    turned: true, words: 1, tasks: 2, brief: 100, steers: 0, rounds: 1, heldLandings: 0,
    milestones: [{ kind: 'review' as const, round: 1, worked: 600000, capped: true, resumed: true }]
  }
  const ctx = { family: 'gpt', type: 'implementation' }
  learn(model, fact, { ...ctx, tier: 'persistent/gpt-6.3-astra' })
  expect(model.dump()).toEqual({})
  learn(model, { ...fact, turned: false }, ctx)
  expect(model.get('remaining-review-1')).toBeUndefined()
  learn(model, fact, ctx)
  expect(model.read('remaining-review-1/capped/resumed/gpt')?.median).toBeCloseTo(300000)
})

describe('a land phase from a call that let go', () => {
  it('learns none: the queue wait it left out would teach landings take seconds; a call that waited teaches its own', () => {
    const who = { type: 'implementation', family: 'opus', batch: true }
    const run = (letGo: boolean) => ({ fact: 'run' as const, first: true, words: 10, startedAt: 0, took: 40 * 60_000, wall: 40 * 60_000, at: 0, turned: true, tasks: 3, brief: 0, steers: 0, rounds: 0, heldLandings: 0, clean: true, landAt: 40 * 60_000 - 2_000, ...(letGo ? { letGo: true as const } : {}) })
    const key = phaseKey('land', { ...who, first: true, capped: false })
    const freed = new Model()
    learn(freed, run(true), who)
    expect(freed.get(key)).toBeUndefined()
    // Its other parts still teach: it did land, and its work ran up to the call.
    expect(freed.get(phaseKey('landed', { ...who, first: true, capped: false }))?.n).toBe(1)
    const waited = new Model()
    learn(waited, run(false), who)
    expect(waited.get(key)?.n).toBe(1)
  })
})
