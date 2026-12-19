import { expect, it } from 'vitest'
import {
  ends,
  jobCause,
  firstChance,
  forecastJob,
  learnJob,
  learnRound,
  learnSeries,
  nextChance,
  type JobRound,
  type JobInput
} from './job'
import { Model, phiInv } from './model'
import { JOB_RANGE_Z, phaseKey, tailOf, workLeft, type WorkFacts } from './work'

const min = 60000
const f: WorkFacts = {
  type: 'implementation',
  family: 'opus',
  batch: true,
  first: true,
  worked: 0,
  steps: [],
  brief: 0,
  landing: false,
  steers: 0
}
const w = { ...f, project: 'a' }
const i: JobInput = { now: 10 * min, project: 'a', cap: 2, asks: true, rounds: [], worked: 0 }
const r: JobRound = {
  by: 'own',
  began_at: 2 * min,
  ended_at: 8 * min,
  fixed_at: null,
  review_ms: 6 * min,
  fix_ms: null,
  low: 7,
  gap: 2,
  passed: 0
}
const model = () => {
  const m = new Model()
  for (let n = 0; n < 10; n++) {
    m.add(phaseKey('work', f), 20 * min)
    m.add('run', 100 * min)
    m.add('landing', 2 * min)
  }
  return m
}
it('reads the build alone, even at the start and with an explicit landing', () => {
  const m = model()
  const build = { ...f, buildOnly: true, lands: true }
  expect(workLeft(build, m)?.left).toBeCloseTo(20 * min)
  expect(tailOf(build, m, min)).toBeNull()
  const start = forecastJob(f, m, i)!
  expect(start.stage.now).toBe('build')
  expect(start.build).toBeCloseTo(20 * min)
  expect(start.left).toBeGreaterThan(start.build)
  expect(start.stage.weak).toBe(true)
  expect(start.high).toBeGreaterThan(start.left)
  expect(start.workLeft).toBe(start.left)
})
it('gives zero priority to a forbidden review, then the request, then closed siblings, then history', () => {
  const m = model()
  const b = { ...i, batch: { closed: 4, reviewed: 1, master: 0 } }
  expect(forecastJob(f, m, { ...b, cap: 0 })).toBeNull()
  expect(firstChance(m, w, b, false)).toBe(1)
  expect(firstChance(m, w, { ...b, asks: false }, true)).toBe(1)
  expect(firstChance(m, w, { ...b, asks: false }, false)).toBe(0.25)
  expect(firstChance(m, w, { ...i, asks: false }, false)).toBe(0.72)
})
it('learns review, fix, count, job and follow-up odds at the right boundaries', () => {
  const m = model()
  const add = m.add.bind(m)
  learnRound(add, w, r, 1, 'review')
  learnRound(add, w, { ...r, fix_ms: min }, 1, 'fix')
  expect(m.read('job-fix')?.median).toBeCloseTo(min)
  expect(m.read('job-review/own/r1/implementation/opus')?.n).toBe(1)
  learnSeries(add, w, [r, { ...r, gap: 0, passed: 1 }], 'all', false)
  learnJob(add, w, 10 * min, [r, r], true)
  expect(m.read('job-rounds')?.median).toBeCloseTo(2)
  expect(m.read('job')?.median).toBeCloseTo(10 * min)
  expect(nextChance(m, w, 'own', 1, r)).toBeGreaterThan(
    nextChance(m, w, 'own', 2, { ...r, gap: 0 })
  )
  expect(m.get('job-review')?.n).toBe(1)
})
it.each([
  [0, 0.65],
  [1, 0.9],
  [2, 0.86],
  [null, 0.81]
] as const)('uses the widest shortfall %s when the result arrives', (gap, p) => {
  expect(nextChance(model(), w, 'own', 1, { ...r, gap })).toBeCloseTo(p)
})
it('keeps fixes at the scored cap, stops a passed council and allows unscored bursts past the cap', () => {
  const m = model()
  const fail = { ...i, cap: 1, rounds: [r] }
  const pass = { ...fail, rounds: [{ ...r, gap: 0, passed: 1 }] }
  expect(forecastJob(f, m, fail, 'split')!.stage.now).toBe('fixes')
  expect(forecastJob(f, m, fail, 'split')!.left).toBeGreaterThan(
    forecastJob(f, m, pass, 'split')!.left
  )
  expect(forecastJob(f, m, pass, 'split')!.review).toBe(0)
  expect(forecastJob(f, m, fail, 'all')!.stage.rounds).toBeGreaterThan(1)
  expect(forecastJob(f, m, { ...fail, rounds: [r, r, r] })!.stage.rounds).toBeGreaterThanOrEqual(3)
})
it('keeps master time off the worked clock and conditions a live read on time spent', () => {
  const m = model()
  const wait = forecastJob(f, m, { ...i, betweenSince: min })!
  expect(wait.stage).toMatchObject({ now: 'review', by: 'master', between: true })
  expect(wait.build).toBe(0)
  expect(wait.wait).toBeGreaterThan(0)
  expect(wait.workLeft + wait.wait).toBeCloseTo(wait.left)
  expect(forecastJob(f, m, { ...i, betweenSince: 9 * min })!.left).not.toBe(wait.left)
})
it('uses staged minutes once and reports an active landing without another review', () => {
  const m = model()
  const steps: WorkFacts['steps'] = [
    { name: 'Build', kind: 'build', status: 'completed' },
    {
      name: 'Review',
      kind: 'review',
      status: 'in_progress',
      est: { minutes: 12, at: 0, worked: 0 }
    },
    { name: 'Land', kind: 'land', status: 'pending' }
  ]
  const read = forecastJob({ ...f, steps }, m, i)!
  expect(read.build).toBe(0)
  expect(read.tail).toEqual({})
  expect(read.steps[1].until).toBe(read.left)
  const land = forecastJob({ ...f, landing: true }, m, i)!
  expect(land.stage.now).toBe('landing')
  expect(land.review).toBe(0)
})

it('classifies only moves after the event and keeps a newer restatement’s reason', () => {
  expect(jobCause([r], 0)).toEqual({ kind: 'round-failed', round: 1, score: 7 })
  expect(jobCause([{ ...r, passed: 1, low: 9 }], 0)).toEqual({
    kind: 'round-passed',
    round: 1,
    score: 9
  })
  expect(jobCause([r], r.ended_at!)).toBeUndefined()
  expect(jobCause([r], 0, { kind: 'restate', why: 'scope', at: r.ended_at! + 1 })).toEqual({
    kind: 'restated',
    why: 'scope'
  })
})

it('leaves an unreviewed plan alone and uses two readings of the same self-reviewed finish', () => {
  const m = model()
  const plan = {
    ...f,
    steps: [{ name: 'Build', kind: 'build' as const, status: 'in_progress' as const }]
  }
  expect(forecastJob(plan, m, { ...i, asks: false })).toBeNull()
  const sum = forecastJob(plan, m, i)!
  const weighed = forecastJob(plan, m, { ...i, turnLeft: 10 * min })!
  expect(weighed.left).toBeLessThan(sum.left)
  expect(weighed.left).toBeGreaterThan(10 * min)
  expect(forecastJob(plan, m, { ...i, turnLeft: sum.left })!.left).toBeCloseTo(sum.left)
  const wait = { ...i, betweenSince: min }
  expect(forecastJob(plan, m, { ...wait, turnLeft: min })!.left).toBe(
    forecastJob(plan, m, wait)!.left
  )
})

it('moves from a failed round to landing on a pass and retains a range for closing checks', () => {
  const m = model()
  const failed = forecastJob(f, m, { ...i, cap: 1, rounds: [r] })!
  const passed = forecastJob(f, m, { ...i, cap: 1, rounds: [{ ...r, passed: 1, gap: 0, low: 9 }] })!
  expect(failed.stage.now).toBe('fixes')
  expect(failed.stage.cap).toBeUndefined()
  expect(passed.stage).toMatchObject({ now: 'landing', round: 1, rounds: 1, cap: 1 })
  expect(passed.workLeft).toBeLessThan(failed.workLeft)
  expect(passed.review).toBe(0)
  expect(passed.high).toBeGreaterThan(passed.left)
})

it('learns job work without the time the master spent reading', () => {
  const m = new Model()
  learnJob(m.add.bind(m), w, 10 * min, [{ ...r, by: 'master' }], true)
  expect(m.read('job/implementation/opus')?.median).toBeCloseTo(10 * min)
  expect(firstChance(m, w, { ...i, asks: false }, false)).toBeCloseTo(1)
})

it('uses the active fix list after a master returns, then times a new wait only when it begins', () => {
  const m = model()
  const plan: WorkFacts = {
    ...f,
    steps: [{ name: 'Fix findings', kind: 'build', status: 'in_progress' }]
  }
  const returned: JobInput = { ...i, rounds: [{ ...r, by: 'master' }], turnLeft: 8 * min }
  const fixes = forecastJob(plan, m, returned)!
  expect(fixes.stage).toMatchObject({ now: 'fixes', by: 'master', round: 1, rounds: 1 })
  expect(fixes.left).toBe(8 * min)
  expect(fixes.workLeft).toBeCloseTo(fixes.left)
  expect(fixes.wait).toBe(0)
  expect(fixes.high).toBeGreaterThan(fixes.left)
  const next = forecastJob(plan, m, { ...returned, betweenSince: 9 * min })!
  expect(next.stage).toMatchObject({ now: 'review', between: true, round: 2 })
  expect(next.wait).toBeGreaterThan(0)
  expect(forecastJob(plan, m, { ...returned, turnLeft: undefined })!.wait).toBeGreaterThan(0)
})

it('keeps remaining tasks after a self-review pass without adding another read', () => {
  const m = model()
  const pass = { ...i, rounds: [{ ...r, passed: 1, gap: 0, low: 9 }] }
  const plan: WorkFacts = {
    ...f,
    steps: [{ name: 'Finish the release notes', kind: 'build', status: 'in_progress' }]
  }
  const bare = forecastJob(plan, m, pass)!
  const active = forecastJob(plan, m, { ...pass, turnLeft: 30 * min })!
  expect(active.stage.now).toBe('landing')
  expect(active.review).toBe(0)
  expect(active.left).toBeGreaterThan(bare.left)
  expect(active.left).toBeLessThan(30 * min)
  const done: WorkFacts = { ...plan, steps: [{ ...plan.steps[0], status: 'completed' }] }
  expect(forecastJob(done, m, { ...pass, turnLeft: 30 * min })!.left).toBe(bare.left)
})

it('puts the range at the 10th and 90th points of past misses on each side, from the nearest level with ten', () => {
  const m = new Model()
  const key = 'calib/job/landing/a/own'
  // No misses: the lean's spread both ways.
  const none = ends(m, key, 60 * min)
  expect(none.high / (60 * min)).toBeCloseTo(Math.exp(JOB_RANGE_Z))
  expect(none.low / (60 * min)).toBeCloseTo(Math.exp(-JOB_RANGE_Z))
  // Six long and four short at the job level: the long side holds more of the finishes and spreads wider.
  for (let k = 0; k < 6; k++) m.add('calibUp/job/build-a/a/likely/w0', Math.exp(0.5))
  for (let k = 0; k < 4; k++) m.add('calibDown/job/build-a/a/likely/w0', Math.exp(0.2))
  const parent = ends(m, key, 60 * min)
  const up = 0.5 * Math.sqrt(Math.PI / 2) * phiInv(1 - 0.05 / 0.6)
  const down = 0.2 * Math.sqrt(Math.PI / 2) * phiInv(1 - 0.05 / 0.4)
  expect(Math.log(parent.high / (60 * min))).toBeCloseTo(up, 3)
  expect(Math.log(parent.low / (60 * min))).toBeCloseTo(-down, 3)
  // The bucket's own ten win over the parent's; a side with a tenth or less of them adds nothing.
  for (let k = 0; k < 10; k++) m.add('calibUp/job/landing/a/own/w15', Math.exp(0.3))
  const own = ends(m, key, 60 * min)
  expect(Math.log(own.high / (60 * min))).toBeCloseTo(0.3 * Math.sqrt(Math.PI / 2) * 1.6449, 3)
  expect(own.low).toBe(60 * min)
})

it('calls a forecast weak for thin evidence alone, however wide its range', () => {
  const m = model()
  const thin = forecastJob(f, m, i)!
  expect(thin.stage.weak).toBe(true)
  // Five or more of everything it reads: no longer thin, and a range wider than the time does not make it weak.
  const seen = new Set<string>()
  const [get, read] = [m.get.bind(m), m.read.bind(m)]
  m.get = (key) => (seen.add(key), get(key))
  m.read = (key) => (seen.add(key), read(key))
  // Twice: what it learns opens the master's rounds, read only then.
  for (const pass of [1, 2]) {
    seen.clear()
    forecastJob(f, m, i)
    for (const key of seen) if (!key.startsWith('calib') && !(get(key)?.n ?? 0)) for (let k = 0; k < 10 * pass; k++) m.add(key, 5 * min)
  }
  for (let k = 0; k < 20; k++) m.add('calibUp/job/build-a/a/likely/w0', Math.exp(3))
  const wide = forecastJob(f, m, i)!
  expect(wide.high - wide.low).toBeGreaterThan(wide.left)
  expect(wide.stage.weak).toBe(false)
})
