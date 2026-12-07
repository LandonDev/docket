import { describe, expect, it } from 'vitest'
import { Model } from './model'
import type { TrackStep } from './track'
import { calibKey, calibrate, fitBlend, lookWeight, RANGE_DOWN_Z, RANGE_UP_Z, runKey, workLeft, type BlendRow, type WorkFacts } from './work'

const MIN = 60_000

/** A model that has seen builds run 10 minutes, reviews 30, and threads of nine tasks run two hours. */
function taught(): Model {
  const m = new Model()
  for (let i = 0; i < 60; i++) {
    m.add('step/build/opus', (8 + (i % 5)) * MIN)
    m.add('step/review/opus', (24 + (i % 13)) * MIN)
    m.add('run/implementation/opus/t7', (100 + (i % 41)) * MIN)
    m.add('runAll/implementation/opus/b1', (60 + (i % 31)) * MIN)
  }
  return m
}
const step = (name: string, status: TrackStep['status'], more: Partial<TrackStep> = {}): TrackStep => ({ name, kind: /review/i.test(name) ? 'review' : 'build', status, ...more })
const facts = (steps: TrackStep[], worked: number, more: Partial<WorkFacts> = {}): WorkFacts => ({ type: 'implementation', family: 'opus', worked, steps, brief: 900, steers: 0, landing: false, ...more })

describe('the work left', () => {
  it('has nothing to say with no step known and no thread like it', () => {
    expect(workLeft(facts([], 5 * MIN), new Model())).toBeNull()
    expect(workLeft(facts([step('Build', 'pending')], 0), new Model())).toBeNull()
  })

  it('reads a thread with no list from finished threads like it, given how long it has worked', () => {
    const fresh = workLeft(facts([], 0), taught())!
    expect(fresh.from).toBe('history')
    expect(fresh.left / MIN).toBeGreaterThan(50)
    expect(fresh.left / MIN).toBeLessThan(110)
    const far = workLeft(facts([], 70 * MIN), taught())!
    // Past the usual length it is still expected to run on, never done already.
    expect(far.left).toBeGreaterThan(MIN)
  })

  it('gives each open step a time in order, the last at the whole', () => {
    const w = workLeft(facts([step('Build a', 'completed', { took: 10 * MIN, began: 0 }), step('Build b', 'in_progress', { began: 10 * MIN }), step('Build c', 'pending'), step('Review', 'pending')], 12 * MIN), taught())!
    expect(w.steps.map((s) => s.index)).toEqual([1, 2, 3])
    expect(w.steps[0].until).toBeLessThan(w.steps[1].until)
    expect(w.steps[1].until).toBeLessThan(w.steps[2].until)
    expect(w.steps[2].until).toBeLessThanOrEqual(w.left)
    expect(w.low).toBeLessThan(w.left)
    expect(w.high).toBeGreaterThan(w.left)
  })

  it('reads less left as steps are done', () => {
    const open = [step('Build a', 'in_progress', { began: 0 }), step('Build b', 'pending'), step('Build c', 'pending'), step('Review', 'pending')]
    const early = workLeft(facts(open, 2 * MIN), taught())!
    const late = workLeft(facts([step('Build a', 'completed', { took: 10 * MIN, began: 0 }), step('Build b', 'completed', { took: 10 * MIN, began: 10 * MIN }), step('Build c', 'completed', { took: 9 * MIN, began: 20 * MIN }), step('Review', 'in_progress', { began: 29 * MIN })], 31 * MIN), taught())!
    expect(late.left).toBeLessThan(early.left)
  })

  it('scales the steps left by the thread own pace over the steps it has finished', () => {
    const list = (took: number): TrackStep[] => [
      step('Build a', 'completed', { took, began: 0 }),
      step('Build b', 'completed', { took, began: took }),
      step('Build c', 'completed', { took, began: 2 * took }),
      step('Build d', 'pending'),
      step('Build e', 'pending')
    ]
    // Only the steps reading: a model that knows what a build takes and nothing of whole threads.
    const steps = new Model()
    for (let i = 0; i < 60; i++) steps.add('step/build/opus', (8 + (i % 5)) * MIN)
    const quick = workLeft(facts(list(3 * MIN), 9 * MIN), steps)!
    const slow = workLeft(facts(list(40 * MIN), 120 * MIN), steps)!
    expect(slow.steps[0].until).toBeGreaterThan(quick.steps[0].until * 1.5)
  })

  describe('with the thread own minutes', () => {
    const est = (minutes: number, worked = 0) => ({ est: { minutes, worked, at: 0 } })

    it('rests on them once most open steps have one', () => {
      const w = workLeft(facts([step('Build a', 'pending', est(20)), step('Build b', 'pending', est(30))], 0), taught())!
      expect(w.from).toBe('estimates')
      expect(w.ratio).toBe(1)
    })

    it('corrects them by how estimates of that kind have run', () => {
      const m = taught()
      const before = workLeft(facts([step('Build a', 'pending', est(20)), step('Build b', 'pending', est(20))], 0), m)!
      // Estimates for builds on this model have run at double, tightly.
      for (let i = 0; i < 40; i++) m.add('ratio/build/opus', 2 + (i % 3) * 0.05)
      const after = workLeft(facts([step('Build a', 'pending', est(20)), step('Build b', 'pending', est(20))], 0), m)!
      expect(after.ratio).toBeCloseTo(2.05, 1)
      expect(after.left).toBeGreaterThan(before.left * 1.3)
      expect(after.samples).toBeGreaterThan(0)
    })

    it('believes them more as they prove close: a tight record outweighs the history of the kind', () => {
      const loose = taught()
      const tight = taught()
      for (let i = 0; i < 40; i++) tight.add('ratio/build/opus', 1 + (i % 3) * 0.02)
      // The thread says two hours for a step whose kind usually runs ten minutes.
      const steps = [step('Build the big one', 'pending', est(120))]
      const a = workLeft(facts(steps, 0), loose)!.left
      const b = workLeft(facts(steps, 0), tight)!.left
      expect(b).toBeGreaterThan(a)
      expect(b / MIN).toBeGreaterThan(80)
    })

    it('corrects the rest by how this thread own estimates have run so far', () => {
      const done = (took: number): TrackStep => step('Build a', 'completed', { took, began: 0, ...est(10) })
      const rest = [step('Build b', 'pending', est(10)), step('Build c', 'pending', est(10))]
      const onTime = workLeft(facts([done(10 * MIN), done(10 * MIN), ...rest], 20 * MIN), taught())!
      const slow = workLeft(facts([done(30 * MIN), done(30 * MIN), ...rest], 60 * MIN), taught())!
      expect(slow.ratio!).toBeGreaterThan(onTime.ratio! * 1.5)
    })

    it('takes what has passed off the step in progress, from when the estimate was said', () => {
      const at = (worked: number) => workLeft(facts([step('Build a', 'in_progress', { began: 0, ...est(30, 5 * MIN) })], worked), taught())!.steps[0].until
      expect(at(25 * MIN)).toBeLessThan(at(6 * MIN))
      // Half an hour was said at five minutes in; at two hours it is long over, and still not done.
      expect(at(120 * MIN)).toBeGreaterThan(0)
    })
  })

  it('bounds a review in progress by the rounds its status says are left', () => {
    const m = taught()
    for (let i = 0; i < 30; i++) m.add('review-round', (9 + (i % 3)) * MIN)
    // Reviews here have run long; this one is in its last round, ten minutes in.
    for (let i = 0; i < 60; i++) m.add('step/review/opus', 300 * MIN)
    const steps = [step('Review', 'in_progress', { began: 0 })]
    const free = workLeft(facts(steps, 50 * MIN), m)!
    const last = workLeft(facts(steps, 50 * MIN, { review: { round: 2, cap: 2, since: 10 * MIN } }), m)!
    const two = workLeft(facts(steps, 50 * MIN, { review: { round: 1, cap: 3, since: 10 * MIN } }), m)!
    expect(last.left).toBeLessThan(free.left)
    expect(two.left).toBeGreaterThan(last.left)
    expect(two.left).toBeLessThan(free.left)
  })

  it('is set right by how the same reading has missed before at this point of a thread', () => {
    const m = taught()
    const f = facts([step('Build a', 'in_progress', { began: 0 }), step('Build b', 'pending'), step('Build c', 'pending')], 4 * MIN)
    const before = workLeft(f, m)!
    // Readings at the start of a list have run at half the truth, every time.
    for (let i = 0; i < 60; i++) m.add(calibKey(f), 2)
    const after = workLeft(f, m)!
    expect(after.raw).toBeCloseTo(before.raw, 0)
    expect(after.left).toBeGreaterThan(before.left * 1.5)
  })

  describe('the range', () => {
    const f = facts([step('Build a', 'in_progress', { began: 0 }), step('Build b', 'pending'), step('Build c', 'pending')], 4 * MIN)

    it('is drawn wider on the near side than the far: any minute now stays inside', () => {
      const m = taught()
      for (let i = 0; i < 60; i++) m.add(calibKey(f), i % 2 ? 2 : 0.5)
      const w = workLeft(f, m)!
      const sd = Math.log(2) * Math.sqrt(60 / 59)
      expect(Math.log(w.high / w.left)).toBeCloseTo(RANGE_UP_Z * sd, 2)
      expect(Math.log(w.left / w.low)).toBeCloseTo(RANGE_DOWN_Z * sd, 2)
      expect(RANGE_DOWN_Z).toBeGreaterThan(RANGE_UP_Z)
    })

    it('takes each side from how far the truth has fallen on that side', () => {
      const m = taught()
      const add = (key: string, value: number, weight: number): void => m.add(key, value, weight)
      // The reading has been right in the middle, but when the truth ran over it ran far over.
      for (let i = 0; i < 40; i++) {
        calibrate(add, calibKey(f), { raw: 10 * MIN, left: 10 * MIN }, 60 * MIN, 1)
        calibrate(add, calibKey(f), { raw: 10 * MIN, left: 10 * MIN }, 8 * MIN, 1)
        calibrate(add, calibKey(f), { raw: 10 * MIN, left: 10 * MIN }, 12.5 * MIN, 1)
      }
      const w = workLeft(f, m)!
      expect(Math.log(w.high / w.left)).toBeGreaterThan(2 * Math.log(w.left / w.low) * (RANGE_UP_Z / RANGE_DOWN_Z))
    })

    it('counts an answer by the stretch of the run it stood for', () => {
      const m = taught()
      const add = (key: string, value: number, weight: number): void => m.add(key, value, weight)
      // One answer that stood for four hours of a long run, twenty that each stood for a minute of short ones.
      calibrate(add, 'calib/list/a', { raw: 10 * MIN, left: 10 * MIN }, 40 * MIN, lookWeight(240 * MIN))
      for (let i = 0; i < 20; i++) calibrate(add, 'calib/list/a', { raw: 10 * MIN, left: 10 * MIN }, 10 * MIN, lookWeight(MIN))
      // The long one outweighs them: the bucket leans late.
      expect(m.get('calib/list/a')!.mean).toBeGreaterThan(Math.log(4) * 0.8)
      expect(lookWeight(30 * MIN)).toBe(1)
      expect(lookWeight(100 * 3_600_000)).toBe(16)
      expect(lookWeight(-5)).toBe(0)
    })

    it('says how far the far end is to be widened for a review with no round limit, and leaves the range itself alone', () => {
      const m = taught()
      for (let i = 0; i < 30; i++) m.add('review-round', (18 + (i % 5)) * MIN)
      const plain = workLeft(f, m)!
      const open = workLeft({ ...f, noLimit: true }, m)!
      expect([open.left, open.low, open.high]).toEqual([plain.left, plain.low, plain.high])
      // Four long rounds: over an hour at twenty minutes a round.
      expect(open.allowance).toBeGreaterThan(80 * MIN)
      expect(plain.allowance).toBeUndefined()
      // Before any round has been timed: four half hours.
      expect(workLeft({ ...f, noLimit: true }, taught())!.allowance).toBe(120 * MIN)
    })
  })

  it('keys threads like it by list size, and one with no list yet by its brief', () => {
    expect(runKey({ type: 'implementation', family: 'opus', brief: 900 }, 8)).toBe('run/implementation/opus/t7')
    expect(runKey({ type: 'implementation', family: 'opus', brief: 900 }, 0)).toBe('runAll/implementation/opus/b1')
    expect(calibKey(facts([], 2 * MIN))).toBe('calib/none/early')
    expect(calibKey(facts([step('a', 'completed'), step('b', 'pending')], 0))).toBe('calib/list/b')
  })
})

describe('fitBlend', () => {
  it('finds the weights that put two readings together', () => {
    // Truth is the geometric middle of the two readings, twice over.
    const rows: BlendRow[] = []
    for (let i = 0; i < 400; i++) {
      const a = 1 + (i % 17) * 0.3
      const b = 0.5 + (i % 11) * 0.4
      const features = [1, 0, a, b, 0, 0, 0, 0, 0, 0]
      rows.push({ listed: true, features, truth: Math.exp(0.7 + 0.5 * a + 0.5 * b) * MIN })
      rows.push({ listed: false, features: [1, 0, 0, b, 0, 0, 0, 0, 0, 0], truth: Math.exp(0.2 + b) * MIN })
    }
    const blend = fitBlend(rows)!
    expect(blend.listed[2]).toBeCloseTo(0.5, 1)
    expect(blend.listed[3]).toBeCloseTo(0.5, 1)
    expect(blend.bare[3]).toBeCloseTo(1, 1)
    expect(blend.sd.listed).toBeLessThan(0.1)
  })

  it('weighs each row: the fit follows the rows that count for more', () => {
    // Two kinds of rows at the same reading: light ones whose truth is the reading, heavy ones whose truth is four times it.
    const rows: BlendRow[] = []
    for (let i = 0; i < 300; i++) {
      const a = 1 + (i % 9) * 0.3
      const features = [1, 0, a, a, 0, 0, 0, 0, 0, 0]
      rows.push({ listed: true, features, truth: Math.exp(a) * MIN, weight: 1 })
      rows.push({ listed: true, features, truth: 4 * Math.exp(a) * MIN, weight: 9 })
      rows.push({ listed: false, features: [1, 0, 0, a, 0, 0, 0, 0, 0, 0], truth: Math.exp(a) * MIN })
    }
    const blend = fitBlend(rows)!
    // The constant sits near ln 4 times nine tenths, not at half of it.
    expect(blend.listed[0]).toBeGreaterThan(Math.log(4) * 0.8)
    expect(blend.bare[0]).toBeCloseTo(0, 1)
  })

  it('fits nothing from too few rows', () => {
    expect(fitBlend([{ listed: true, features: [1, 0, 1, 1, 0, 0, 0, 0, 0, 0], truth: MIN }])).toBeNull()
  })
})
