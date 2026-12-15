import { describe, expect, it } from 'vitest'
import { Model } from './model'
import type { TrackStep } from './track'
import { phaseEstimate, remainingKey, calibKey, calibrate, fitBlend, landingKey, levelKey, NO_LIMIT_ROUNDS, ownLevel, phaseKey, phasesLeft, RANGE_DOWN_Z, RANGE_UP_Z, ratioKey, RESTATE_SD, restateKey, restateLevel, runKey, shareOf, shareSample, START_MS, startKey, startLength, stepKey, tailOf, workLeft, type BlendRow, type WorkFacts } from './work'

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

describe('the start', () => {
  /** Runs of five minutes or more: builds started in a batch about 50 min, follow-ups about 12. */
  function begun(): Model {
    const m = taught()
    for (let i = 0; i < 40; i++) {
      m.add('start/implementation/batch/first', (40 + (i % 21)) * MIN)
      m.add('start/implementation/batch/later', (10 + (i % 5)) * MIN)
      m.add('start/master/solo/first', (4 + (i % 3)) * MIN)
    }
    return m
  }

  it('keys a run by its thread type, whether it is in a batch and whether it is the first', () => {
    expect(startKey({ type: 'implementation', batch: true, first: true })).toBe('start/implementation/batch/first')
    expect(startKey({ type: 'chat', batch: false, first: false })).toBe('start/chat/solo/later')
    // A level not known ends the path: every run of the type, or of the type in a batch.
    expect(startKey({ type: 'chat' })).toBe('start/chat')
    expect(startKey({ type: 'chat', batch: true })).toBe('start/chat/batch')
    // A master's runs are read apart from a chat's.
    expect(startKey({ type: 'chat', master: true, batch: false, first: true })).toBe('start/master/solo/first')
    // A run whose messages name a round limit is a level of its own; one that names none stays with its class.
    expect(startKey({ type: 'implementation', batch: true, first: true, capped: true })).toBe('start/implementation/batch/first/capped')
    expect(startKey({ type: 'implementation', batch: true, first: true, capped: false })).toBe('start/implementation/batch/first')
  })

  it('answers before a run has worked from runs of five minutes or more like it, not from every run', () => {
    const m = begun()
    const who = { batch: true, first: true }
    // Every run of the type with this brief runs 75 min in the middle of `taught`; first builds in a batch, 50.
    const w = workLeft(facts([], 0, who), m)!
    expect(w.start).toBe(true)
    expect(w.left / MIN).toBeGreaterThan(40)
    expect(w.left / MIN).toBeLessThan(55)
    // Its range is the class's own spread, floored: it holds the time said.
    expect(w.low).toBeLessThan(w.left * 0.45)
    expect(w.high).toBeGreaterThan(w.left * 2.2)
    // A follow-up run is another class.
    expect(workLeft(facts([], 0, { batch: true, first: false }), m)!.left / MIN).toBeLessThan(20)
    expect(startLength({ type: 'implementation', ...who }, m)).toMatchObject({ sd: 0.8 })
  })

  it('gives way to the running answer once the run has worked a minute, or has a list', () => {
    const m = begun()
    const who = { batch: true, first: true }
    expect(workLeft(facts([], START_MS - 1, who), m)!.start).toBe(true)
    expect(workLeft(facts([], START_MS, who), m)!.start).toBeUndefined()
    expect(workLeft(facts([step('Build a', 'pending')], 0, who), m)!.start).toBeUndefined()
  })

  it('counts a review with no round limit at the start as after it: two usual rounds in the time, four long ones on the far end', () => {
    const m = begun()
    for (let i = 0; i < 20; i++) m.add('review-round', 20 * MIN)
    const who = { batch: true, first: true }
    const plain = workLeft(facts([], 0, who), m)!
    const open = workLeft(facts([], 0, { ...who, noLimit: true }), m)!
    expect(open.start).toBe(true)
    expect(open.more).toBe(NO_LIMIT_ROUNDS * 20 * MIN)
    expect(open.left).toBe(plain.left + open.more!)
    expect(open.raw).toBe(plain.raw)
    expect(open.allowance).toBeGreaterThan(4 * 20 * MIN)
  })

  it('is not read with too few runs like it: the running answer stands', () => {
    const m = taught()
    for (let i = 0; i < 4; i++) m.add('start/planning/batch/first', 30 * MIN)
    expect(startLength({ type: 'planning', batch: true, first: true }, m)).toBeNull()
    expect(workLeft(facts([], 0, { batch: true, first: true }), m)!.start).toBeUndefined()
  })
})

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

    it('rests on them once most open steps have one, set right by its model level: the trials value until runs are judged here', () => {
      const steps = [step('Build a', 'pending', est(20)), step('Build b', 'pending', est(30))]
      const w = workLeft(facts(steps, 0), taught())!
      expect(w.from).toBe('estimates')
      // Under the first words an Opus thread said 3.4 times the truth; under the words of 2026-12-07, 1.6 times.
      expect(w.ratio).toBeCloseTo(0.29, 5)
      expect(workLeft(facts(steps, 0, { words: 2 }), taught())!.ratio).toBeCloseTo(0.61, 5)
      // GPT under the new words says too little; a family never tried starts from the middle of those that were.
      expect(workLeft(facts(steps, 0, { family: 'gpt', words: 2 }), taught())!.ratio).toBeCloseTo(1.42, 5)
      expect(ownLevel({ family: 'muse', words: 2 }, new Model()).ratio).toBeCloseTo(Math.cbrt(0.61 * 1.42 * 0.5), 5)
      expect(levelKey({ family: 'opus', harness: 'claude', words: 2 })).toBe('ownLevel/w2/opus/claude')
    })

    it('learns the level from runs judged on this host: five settle it, and it is pulled toward the trials value, never toward 1', () => {
      const m = taught()
      const who = { harness: 'claude', words: 2 }
      const steps = [step('Build a', 'pending', est(20)), step('Build b', 'pending', est(20))]
      const before = workLeft(facts(steps, 0, who), m)!
      // One run that took as long as it said: a quarter of the way from 0.61 to 1.
      m.add(levelKey({ family: 'opus', ...who }), 1)
      expect(ownLevel({ family: 'opus', ...who }, m)).toMatchObject({ judged: 1 })
      expect(ownLevel({ family: 'opus', ...who }, m).ratio).toBeCloseTo(Math.exp((3 * Math.log(0.61)) / 4), 5)
      // Twenty runs at double: nearly that, and the answer moves with it.
      for (let i = 0; i < 20; i++) m.add(levelKey({ family: 'opus', ...who }), 2)
      const after = workLeft(facts(steps, 0, who), m)!
      expect(after.ratio!).toBeGreaterThan(1.6)
      expect(after.left).toBeGreaterThan(before.left * 1.5)
      expect(after.samples).toBe(21)
      // Another harness on the same model reads the family's runs on any harness until it has its own.
      expect(ownLevel({ family: 'opus', harness: 'cursor', words: 2 }, m).ratio).toBeCloseTo(after.ratio!, 5)
      // The first words' level is its own: these runs say nothing of it.
      expect(ownLevel({ family: 'opus', harness: 'claude', words: 1 }, m).ratio).toBeCloseTo(0.29, 5)
    })

    it('believes them more once five runs of the model have been judged', () => {
      const few = taught()
      const many = taught()
      for (let i = 0; i < 6; i++) many.add(levelKey({ family: 'opus' }), 0.29)
      // The thread says seven hours (two after its level) for a step whose kind usually runs ten minutes.
      const steps = [step('Build the big one', 'pending', est(420))]
      const a = workLeft(facts(steps, 0), few)!.left
      const b = workLeft(facts(steps, 0), many)!.left
      expect(b).toBeGreaterThan(a)
    })

    it('keeps the range at history own spread in a bucket too thin to have sides', () => {
      // No calibration at all: the range is drawn at the history reading's spread, with minutes or without.
      const m = taught()
      const bare = workLeft(facts([step('Build a', 'pending'), step('Build b', 'pending')], 0), m)!
      const own = workLeft(facts([step('Build a', 'pending', est(40)), step('Build b', 'pending', est(40))], 0), m)!
      expect(Math.log(own.high / own.left)).toBeCloseTo(Math.log(bare.high / bare.left), 5)
      expect(Math.log(own.left / own.low)).toBeCloseTo(Math.log(bare.left / bare.low), 5)
    })

    it('never narrows the range for them: the doubt is history own until runs show otherwise', () => {
      const m = taught()
      // The bucket's misses: a lean of none, a far side of 1.2 spreads and a near side of 0.9.
      for (let i = 0; i < 40; i++) {
        m.add('calib/list/a', 1)
        m.add('calibUp/list/a/w0', Math.exp(1.2 * Math.sqrt(2 / Math.PI)))
        m.add('calibDown/list/a/w0', Math.exp(0.9 * Math.sqrt(2 / Math.PI)))
      }
      for (let i = 0; i < 6; i++) m.add(levelKey({ family: 'opus' }), 0.29)
      const w = workLeft(facts([step('Build a', 'pending', est(40)), step('Build b', 'pending', est(40))], 0), m)!
      // With minutes of its own the weighed spread is under 0.8; the range is drawn at the bucket's sides all the same.
      expect(Math.log(w.high / w.left)).toBeCloseTo(RANGE_UP_Z * 1.2, 1)
      expect(Math.log(w.left / w.low)).toBeCloseTo(RANGE_DOWN_Z * 0.9, 1)
    })

    it('corrects the rest by how this thread own estimates have run so far', () => {
      const done = (took: number): TrackStep => step('Build a', 'completed', { took, began: 0, ...est(10) })
      const rest = [step('Build b', 'pending', est(10)), step('Build c', 'pending', est(10))]
      const onTime = workLeft(facts([done(10 * MIN), done(10 * MIN), ...rest], 20 * MIN), taught())!
      const slow = workLeft(facts([done(30 * MIN), done(30 * MIN), ...rest], 60 * MIN), taught())!
      expect(slow.ratio!).toBeGreaterThan(onTime.ratio! * 1.5)
    })

    it('takes what has passed off the step in progress, from when the estimate was said', () => {
      // Its minutes read as said (a level of 1, judged many times), so thirty minutes is thirty.
      const m = taught()
      for (let i = 0; i < 300; i++) m.add(levelKey({ family: 'opus' }), 1)
      const at = (worked: number) => workLeft(facts([step('Build a', 'in_progress', { began: 0, ...est(30, 5 * MIN) })], worked), m)!.steps[0].until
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

    it('is drawn from the spread of the misses, each side by its own count of spreads', () => {
      const m = taught()
      for (let i = 0; i < 60; i++) m.add(calibKey(f), i % 2 ? 2 : 0.5)
      const w = workLeft(f, m)!
      const sd = Math.log(2) * Math.sqrt(60 / 59)
      expect(Math.log(w.high / w.left)).toBeCloseTo(RANGE_UP_Z * sd, 2)
      expect(Math.log(w.left / w.low)).toBeCloseTo(RANGE_DOWN_Z * sd, 2)
    })

    it('takes each side from how far the truth has fallen on that side', () => {
      const m = taught()
      const add = (key: string, value: number): void => m.add(key, value)
      // The reading has been right in the middle, but when the truth ran over it ran far over.
      for (let i = 0; i < 40; i++) {
        calibrate(add, calibKey(f), { raw: 10 * MIN, left: 10 * MIN, worked: 4 * MIN }, 60 * MIN)
        calibrate(add, calibKey(f), { raw: 10 * MIN, left: 10 * MIN, worked: 4 * MIN }, 8 * MIN)
        calibrate(add, calibKey(f), { raw: 10 * MIN, left: 10 * MIN, worked: 4 * MIN }, 12.5 * MIN)
      }
      const w = workLeft(f, m)!
      expect(Math.log(w.high / w.left)).toBeGreaterThan(2 * Math.log(w.left / w.low) * (RANGE_UP_Z / RANGE_DOWN_Z))
    })

    it('keeps each side by how long the thread has worked, and reads every band together where its own has too few', () => {
      const m = taught()
      const add = (key: string, value: number): void => m.add(key, value)
      const key = calibKey(f)
      // Threads a few minutes in have missed by little; threads over an hour in, at the same share of their list, by a lot.
      for (let i = 0; i < 40; i++) {
        calibrate(add, key, { raw: 10 * MIN, left: 10 * MIN, worked: 4 * MIN }, 12 * MIN)
        calibrate(add, key, { raw: 10 * MIN, left: 10 * MIN, worked: 90 * MIN }, 80 * MIN)
      }
      const far = (worked: number): number => { const w = workLeft({ ...f, worked }, m)!; return Math.log(w.high / w.left) }
      expect(far(90 * MIN)).toBeGreaterThan(far(4 * MIN) * 3)
      // No thread of this bucket was ever judged between fifteen minutes and an hour in: every band together stands in.
      expect(far(30 * MIN)).toBeGreaterThan(far(4 * MIN))
      expect(far(30 * MIN)).toBeLessThan(far(90 * MIN))
      expect(m.get('calibUp/list/a/w0')?.n).toBe(40)
      expect(m.get('calibUp/list/a/w60')?.n).toBe(40)
      expect(m.get('calibUp/list/a')?.n).toBe(80)
      // The lean is the bucket's alone: the side keys are a tree of their own.
      expect(m.get(key)?.n).toBe(80)
    })

    it('keeps what a no-limit review adds out of the lean a bucket learns, so it is never counted twice', () => {
      const m = taught()
      const add = (key: string, value: number): void => m.add(key, value)
      // Thirty exact answers: a reading of forty minutes, forty more added for the review, and eighty it was.
      for (let i = 0; i < 30; i++) calibrate(add, 'calib/list/a', { raw: 40 * MIN, left: 80 * MIN, worked: 4 * MIN, more: 40 * MIN }, 80 * MIN)
      expect(m.get('calib/list/a')!.mean).toBeCloseTo(0, 5)
      // The range is judged around the time as it was shown: exact answers fall on it.
      expect(m.get('calibUp/list/a/w0')!.mean).toBeCloseTo(0, 5)
      // A truth shorter than the addition alone leaves nothing to judge the reading by: the lean is not moved, the range still is.
      for (let i = 0; i < 20; i++) calibrate(add, 'calib/list/a', { raw: 40 * MIN, left: 80 * MIN, worked: 4 * MIN, more: 40 * MIN }, 30 * MIN)
      expect(m.get('calib/list/a')!.n).toBe(30)
      expect(m.get('calibDown/list/a/w0')!.n).toBe(20)
    })

    it('counts a review with no round limit in the time, and says how far the far end is to be widened for it', () => {
      const m = taught()
      for (let i = 0; i < 30; i++) m.add('review-round', (18 + (i % 5)) * MIN)
      const plain = workLeft(f, m)!
      const open = workLeft({ ...f, noLimit: true }, m)!
      // The time takes two usual rounds more (twenty minutes each here); the near end stays, the far end moves with the time.
      expect(open.left - plain.left).toBeCloseTo(NO_LIMIT_ROUNDS * 20 * MIN, -5)
      expect(open.more).toBe(open.left - plain.left)
      expect(open.raw).toBe(plain.raw)
      expect(open.low).toBe(plain.low)
      expect(open.high - plain.high).toBe(open.left - plain.left)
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
    // Under the family: read at the effort, kept at the effort and the version.
    const who = { type: 'implementation', family: 'opus', tier: 'high/opus-5-5', brief: 900 }
    expect(runKey(who, 8)).toBe('run/implementation/opus/t7/high')
    expect(runKey(who, 8, true)).toBe('run/implementation/opus/t7/high/opus-5-5')
    expect(runKey(who, 0, true)).toBe('runAll/implementation/opus/b1/high/opus-5-5')
    expect(stepKey('build', who)).toBe('step/build/opus/high')
    expect(ratioKey('review', who, true)).toBe('ratio/review/opus/high/opus-5-5')
  })

  it('reads a length at its effort, pulled toward the family while the effort has few runs of its own', () => {
    const m = taught()
    const who = { tier: 'max/opus-5-5' }
    const family = workLeft(facts([], 0), m)!.left
    // Nothing known of the effort: the family's reading.
    expect(workLeft(facts([], 0, who), m)!.left).toBeCloseTo(family, 0)
    // Its own runs, three times as long: the reading moves toward them, and reads them alone once there are many.
    for (let i = 0; i < 4; i++) m.add('runAll/implementation/opus/b1/max/opus-5-5', 240 * MIN)
    const few = workLeft(facts([], 0, who), m)!.left
    expect(few).toBeGreaterThan(family * 1.2)
    expect(few).toBeLessThan(240 * MIN)
    // Another effort of the same model is moved by them only through the family's own share.
    expect(workLeft(facts([], 0, { tier: 'low/opus-5-5' }), m)!.left).toBeLessThan(few)
    for (let i = 0; i < 200; i++) m.add('runAll/implementation/opus/b1/max/opus-5-5', 240 * MIN)
    expect(workLeft(facts([], 0, who), m)!.left / MIN).toBeGreaterThan(200)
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

  it('fits nothing from too few rows', () => {
    expect(fitBlend([{ listed: true, features: [1, 0, 1, 1, 0, 0, 0, 0, 0, 0], truth: MIN }])).toBeNull()
  })
})

describe('review and landing as parts of a run', () => {
  const who = { type: 'implementation', family: 'opus', batch: true, first: true, capped: false }
  /** Builds started in a batch: 20 min of work, then for three in four a review of 30 min, then for two in three a landing of 5. */
  function parts(): Model {
    const m = taught()
    for (let i = 0; i < 60; i++) {
      m.add(phaseKey('work', who), (18 + (i % 5)) * MIN)
      m.add(phaseKey('reviewed', who), shareSample(i % 4 !== 0))
      m.add(phaseKey('landed', who), shareSample(i % 3 !== 0))
      m.add(phaseKey('review', who), (26 + (i % 9)) * MIN)
      m.add(phaseKey('rounds', who), 1 + (i % 3))
      m.add(phaseKey('land', who), (4 + (i % 3)) * MIN)
      m.add('start/implementation/batch/first', (40 + (i % 21)) * MIN)
    }
    return m
  }
  const batch = { batch: true, first: true, capped: false }

  it('keys a part by the thread, the run and the round limit, and a landing by the quarter of the day', () => {
    expect(phaseKey('review', who)).toBe('phase-review/implementation/batch/first/free/opus')
    expect(phaseKey('work', { type: 'chat', family: 'fable', master: true, first: false, capped: true })).toBe('phase-work/master/solo/later/capped/fable')
    expect(landingKey(Date.UTC(2026, 11, 8, 5, 30))).toBe('landing/u0')
    expect(landingKey(Date.UTC(2026, 11, 8, 19, 0))).toBe('landing/u18')
  })

  it('keeps a share as a length is kept, and reads it back', () => {
    const m = parts()
    expect(shareOf(m, phaseKey('reviewed', who))).toBeCloseTo(0.75, 1)
    expect(shareOf(m, phaseKey('landed', who))).toBeCloseTo(0.67, 1)
    // A key never seen says none.
    expect(shareOf(new Model(), 'phase-reviewed/x')).toBe(0)
  })

  it('never lets a length, a share and a count of rounds lean on one another: each part is a tree of its own', () => {
    // One run of thirty minutes with no review and no landing: nothing says runs like it are reviewed or land.
    const m = new Model()
    m.add(phaseKey('work', who), 30 * MIN)
    m.add(phaseKey('reviewed', who), shareSample(false))
    m.add(phaseKey('landed', who), shareSample(false))
    expect(shareOf(m, phaseKey('reviewed', who))).toBe(0)
    expect(m.read(phaseKey('review', who))).toBeNull()
    expect(m.read(phaseKey('rounds', who))).toBeNull()
    expect(phasesLeft(facts([], 0, batch), m)).toMatchObject({ review: 0, land: 0 })
    expect(workLeft(facts([], 0, batch), m)?.tail).toBeUndefined()
    // And a thread in its review with no review ever seen for runs like it still says so, with one round.
    m.add('start/implementation/batch/first', 40 * MIN)
    expect(tailOf(facts([], 20 * MIN, { ...batch, phase: { review: MIN, rounds: 0 } }), m, 30 * MIN)).toBeNull()
  })

  it('reads what is left by the parts: the work, then a review and a landing by how often runs like it have one', () => {
    const m = parts()
    const p = phasesLeft(facts([], 0, batch), m)!
    expect(p.work / MIN).toBeGreaterThan(15)
    // Three in four have a review of about 30 min: about 23 counted; two in three a landing of 5.
    expect(p.review / MIN).toBeGreaterThan(18)
    expect(p.review / MIN).toBeLessThan(30)
    expect(p.land / MIN).toBeLessThan(4)
    // Once its review has begun the work is over, and what is left of the review is read from how long it has run.
    const inReview = phasesLeft(facts([], 30 * MIN, { ...batch, phase: { review: 10 * MIN, rounds: 1 } }), m)!
    expect(inReview.work).toBe(0)
    expect(inReview.review / MIN).toBeGreaterThan(10)
    // Once it has called to land, only the landing is left, a refused call too (the part runs from the first call
    // to the run's end); the host's word that it lands counts the landing whole.
    expect(phasesLeft(facts([], 50 * MIN, { ...batch, phase: { review: 30 * MIN, land: MIN, tried: MIN, rounds: 1 } }), m)).toMatchObject({ work: 0, review: 0 })
    expect(phasesLeft(facts([], 50 * MIN, { ...batch, phase: { review: 30 * MIN, tried: 8 * MIN, rounds: 1 } }), m)).toMatchObject({ work: 0, review: 0 })
    expect(phasesLeft(facts([], 0, { ...batch, lands: true }), m)!.land).toBeGreaterThan(p.land * 1.3)
    expect(phasesLeft(facts([], 0, { ...batch, lands: false }), m)!.land).toBe(0)
    expect(phasesLeft(facts([], 0, { type: 'research' }), new Model())).toBeNull()
  })

  it('counts a review and a landing after the list before a thread has one, as parts of the time said', () => {
    const m = parts()
    const w = workLeft(facts([], 0, batch), m)!
    expect(w.start).toBe(true)
    // The time is the start table's, as it was: the parts are inside it.
    expect(w.left).toBe(workLeft(facts([], 0, { batch: true, first: true }), m)!.left)
    expect(w.tail?.review).toMatchObject({ rounds: 2, on: false })
    expect(w.tail!.review!.until).toBeLessThan(w.left)
    expect(w.tail!.review!.until).toBeGreaterThan(w.left * 0.5)
    expect(w.tail?.land).toMatchObject({ until: w.left, on: false, from: w.tail!.review!.until })
  })

  it('counts no review for a thread whose list names none, and none the list names itself', () => {
    const m = parts()
    const list = [step('Build the store', 'in_progress', { began: 0 }), step('Build the view', 'pending')]
    expect(workLeft(facts(list, 5 * MIN, batch), m)!.tail).toBeUndefined()
    // The host says it lands: the landing is counted after the list, and the listed steps end that much sooner.
    const lands = workLeft(facts(list, 5 * MIN, { ...batch, lands: true }), m)!
    const plain = workLeft(facts(list, 5 * MIN, batch), m)!
    expect(lands.left).toBe(plain.left)
    expect(lands.tail).toEqual({ land: { from: expect.any(Number), until: lands.left, on: false } })
    expect(lands.steps[1].until).toBeLessThan(plain.steps[1].until)
    expect(lands.steps[1].until).toBeLessThanOrEqual(lands.tail!.land!.from + 1)
    // A list that names its review and its landing carries them itself.
    const own = [step('Build the store', 'in_progress', { began: 0 }), step('Review', 'pending'), { ...step('Land', 'pending'), kind: 'land' as const }]
    expect(workLeft(facts(own, 5 * MIN, { ...batch, lands: true }), m)!.tail).toBeUndefined()
  })

  it('says a thread is in its review or its landing, and never squeezes the list for a part that has begun', () => {
    const m = parts()
    const list = [step('Build the store', 'in_progress', { began: 0 }), step('Build the view', 'pending')]
    const plain = workLeft(facts(list, 25 * MIN, batch), m)!
    const reviewing = workLeft(facts(list, 25 * MIN, { ...batch, phase: { review: 4 * MIN, rounds: 3 } }), m)!
    expect(reviewing.tail?.review).toMatchObject({ on: true, rounds: 3 })
    expect(reviewing.steps).toEqual(plain.steps)
    const landing = workLeft(facts(list, 40 * MIN, { ...batch, landing: true, phase: { review: 19 * MIN, land: 0, tried: 0, rounds: 1 } }), m)!
    expect(landing.tail).toEqual({ land: { from: 0, until: landing.left, on: true } })
    // A call that was refused: no call is out, the thread works toward the next, and no review is said to be under way.
    const refused = workLeft(facts(list, 50 * MIN, { ...batch, lands: true, phase: { review: 29 * MIN, tried: 10 * MIN, rounds: 1 } }), m)!
    expect(refused.tail).toEqual({ land: { from: 0, until: refused.left, on: false } })
    // The share the counted parts take, never all of it while the work is not over.
    expect(tailOf(facts([], 0, batch), m, 100 * MIN)!.share).toBeLessThanOrEqual(0.9)
    expect(tailOf(facts([], 0, { type: 'research' }), new Model(), 100 * MIN)).toBeNull()
  })

  it('leaves the listed steps where they were when a review has no round limit: what that adds is no part of them', () => {
    const m = taught()
    const list = [step('Build the store', 'in_progress', { began: 0 }), step('Build the view', 'pending')]
    const capped = workLeft(facts(list, 5 * MIN), m)!
    const open = workLeft(facts(list, 5 * MIN, { noLimit: true }), m)!
    expect(open.left).toBeGreaterThan(capped.left)
    expect(open.steps).toEqual(capped.steps)
  })
})

describe('minutes a thread said again', () => {
  const who = { harness: 'claude', words: 3 }
  const list = (re: boolean): TrackStep[] => [step('Build the store', 'in_progress', { began: 0, est: { minutes: 180, worked: 10 * MIN, at: 0, ...(re ? { re: true as const } : {}) } }), step('Build the view', 'pending', { est: { minutes: 10, worked: 0, at: 0 } })]

  it('count for more than a first guess: the thread is inside the step, and history knows only its kind', () => {
    const m = taught()
    const first = workLeft(facts(list(false), 10 * MIN, who), m)!
    const again = workLeft(facts(list(true), 10 * MIN, who), m)!
    // The same minutes, said again part way in, move the answer further toward the thread's word.
    expect(again.left).toBeGreaterThan(first.left * 1.2)
    // Read at the level of its first minutes until restatements have been judged (0.61 for Opus under these words).
    expect(restateLevel({ family: 'opus', ...who }, m)).toEqual({ ratio: expect.closeTo(0.61, 5), sd: RESTATE_SD, judged: 0 })
    expect(restateKey({ family: 'opus', ...who })).toBe('restate/w3/opus/claude')
    // A restatement judged is no sample of the first minutes' level.
    m.add(restateKey({ family: 'opus', ...who }), 3)
    expect(m.get(levelKey({ family: 'opus', ...who }))).toBeUndefined()
  })

  it('are read at the level restatements have run at once the host has judged some, and as sure as those were', () => {
    const m = taught()
    // Ten restatements, each of which took just what it said was left.
    for (let i = 0; i < 10; i++) m.add(restateKey({ family: 'opus', ...who }), 1 + (i % 2 ? 0.05 : -0.05))
    const level = restateLevel({ family: 'opus', ...who }, m)
    expect(level.judged).toBe(10)
    // Pulled toward the first minutes' level by three samples' worth: nearer 1 than 0.61.
    expect(level.ratio).toBeGreaterThan(0.85)
    expect(level.ratio).toBeLessThan(1)
    // As sure as they were, a third at the least.
    expect(level.sd).toBeCloseTo(0.33, 2)
    const judged = workLeft(facts(list(true), 10 * MIN, who), m)!
    const unjudged = workLeft(facts(list(true), 10 * MIN, who), taught())!
    expect(judged.left).toBeGreaterThan(unjudged.left * 1.2)
    // Another harness's runs of the model are read where this one has none.
    expect(restateLevel({ family: 'opus', harness: 'cursor', words: 3 }, m).judged).toBe(10)
  })

  it('judges a finished restatement against how restatements run, not against a first guess', () => {
    const m = taught()
    // Restatements here take about twice what they say.
    for (let i = 0; i < 12; i++) m.add(restateKey({ family: 'opus', ...who }), 2 + (i % 2 ? 0.1 : -0.1))
    const open = step('Build the view', 'in_progress', { began: 40 * MIN, est: { minutes: 10, worked: 40 * MIN, at: 0, re: true } })
    // One finished restatement that took twice what it said: just what restatements do. The thread is not running long.
    const asExpected = [step('Build the store', 'completed', { began: 0, took: 40 * MIN, est: { minutes: 20, worked: 0, at: 0, re: true } }), open]
    const none = [open]
    const a = workLeft(facts(asExpected, 40 * MIN, who), m)!
    const b = workLeft(facts(none, 40 * MIN, who), m)!
    expect(a.ratio! / b.ratio!).toBeGreaterThan(0.9)
    expect(a.ratio! / b.ratio!).toBeLessThan(1.1)
  })
})

describe('remaining time learned at a restart or review', () => {
  it('borrows only for comparable work, and lets the estimate stand near the end', () => {
    const m = new Model()
    const milestone = { kind: 'review', round: 2, worked: 15 * MIN, capped: true, resumed: false } as const
    const f = facts([step('Review', 'in_progress')], 16 * MIN, { first: true, milestone })
    const left = 15 * MIN
    for (let i = 0; i < 3; i++) m.add(remainingKey(milestone, f.family), 45 * MIN)
    expect(phaseEstimate(f, m, left)).toBe(left)
    m.add(remainingKey(milestone, f.family), 45 * MIN)
    expect(phaseEstimate(f, m, left)).toBeGreaterThan(left)
    for (const change of [{ sub: true }, { tier: 'persistent/gpt' }, { first: false }, { steps: [] }, { landing: true }, { noLimit: true }, { worked: 60 * MIN }, { milestone: undefined }]) {
      expect(phaseEstimate({ ...f, ...change }, m, left)).toBe(left)
    }
    expect(phaseEstimate(f, m, 2 * MIN)).toBe(2 * MIN)
    m.add(phaseKey('review', f), 60 * MIN, 10)
    const resume = { ...milestone, kind: 'resume', round: 0 } as const
    expect(phaseEstimate({ ...f, milestone: resume }, m, left)).toBeGreaterThan(left)
    expect(phaseEstimate({ ...f, milestone: { ...milestone, round: 1 } }, m, left)).toBe(left)
  })
})
