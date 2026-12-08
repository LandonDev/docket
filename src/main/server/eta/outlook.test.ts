import { describe, expect, it } from 'vitest'
import { spreadOf } from './estimate'
import { allDone, FINISH_HIGH, FINISH_LOW, matchTitle, outlook, sameTitle, type Length, type OutlookChild } from './outlook'

const MIN = 60_000
const NOW = Date.UTC(2026, 11, 7, 21, 0)
const len = (minutes: number, sd = 0.5, n = 30): Length => ({ median: minutes * MIN, sd, n })
/** A working thread due in `minutes`, its range a factor of 1.6 either side. */
const working = (id: string, minutes: number, over: Partial<OutlookChild> = {}): OutlookChild => ({
  id,
  title: id,
  createdAt: 0,
  done: false,
  eta: { at: NOW + minutes * MIN, low: NOW + (minutes / 1.6) * MIN, high: NOW + minutes * 1.6 * MIN },
  ...over
})
const minutes = (at: number | undefined): number => Math.round(((at ?? NaN) - NOW) / MIN)

describe('allDone', () => {
  it('is one thread own middle for one thread', () => {
    expect(allDone([{ start: 0, median: 60 * MIN, sd: 0.5 }], 0.5) / MIN).toBeCloseTo(60, 0)
    expect(allDone([], 0.5)).toBe(0)
  })

  it('is later than any one of many alike: one of thirty runs long', () => {
    const thirty = Array.from({ length: 30 }, () => ({ start: 0, median: 60 * MIN, sd: 0.5 }))
    const all = allDone(thirty, 0.5) / MIN
    expect(all).toBeGreaterThan(120)
    expect(all).toBeLessThan(260)
    expect(allDone(thirty, 0.9)).toBeGreaterThan(allDone(thirty, 0.5))
    expect(allDone(thirty, 0.1)).toBeLessThan(allDone(thirty, 0.5))
  })

  it('is set by the slowest, however many quick ones are out', () => {
    const outs = [{ start: 0, median: 240 * MIN, sd: 0.3 }, ...Array.from({ length: 10 }, () => ({ start: 0, median: 5 * MIN, sd: 0.3 }))]
    expect(allDone(outs, 0.5) / MIN).toBeCloseTo(240, -1)
  })
})

describe('a batch outlook', () => {
  it('finishes at its slowest thread with nothing else out', () => {
    const o = outlook({ now: NOW, children: [working('a', 30), working('b', 90), { id: 'c', title: 'c', createdAt: 0, done: true }], planned: [], steps: [] })
    expect(minutes(o.finish?.at)).toBeGreaterThanOrEqual(90)
    expect(minutes(o.finish?.at)).toBeLessThan(120)
    expect(o.coming).toEqual([])
    expect(o.held).toEqual([])
  })

  it('starts a thread queued behind its sibling when the sibling is due, and counts its own length', () => {
    const o = outlook({
      now: NOW,
      children: [working('a', 40), { id: 'b', title: 'b', createdAt: 1, done: false, queued: { after: 'a', whole: len(50) } }],
      planned: [],
      steps: []
    })
    expect(minutes(o.queued.b.startAt)).toBe(40)
    expect(minutes(o.queued.b.eta.at)).toBe(90)
    expect(o.queued.b.wait).toEqual({ kind: 'sibling', ms: 40 * MIN })
    expect(minutes(o.finish?.at)).toBeGreaterThanOrEqual(90)
  })

  it('follows a chain of waiters, each behind the one before', () => {
    const o = outlook({
      now: NOW,
      children: [
        { id: 'c', title: 'c', createdAt: 1, done: false, queued: { after: 'b', whole: len(20) } },
        { id: 'b', title: 'b', createdAt: 2, done: false, queued: { after: 'a', whole: len(30) } },
        working('a', 10)
      ],
      planned: [],
      steps: []
    })
    expect(minutes(o.queued.b.startAt)).toBe(10)
    expect(minutes(o.queued.c.startAt)).toBe(40)
    expect(minutes(o.queued.c.eta.at)).toBe(60)
  })

  it('keeps a chain rows and finish at the sum of their middles, and carries what a chain adds on the far end', () => {
    // Five runs of 40 minutes in the middle, a spread of 1, each behind the one before: 200 by the middles, and 284
    // in the middle of what five such runs truly take (two: 97, not 80).
    const chain = (n: number) =>
      outlook({
        now: NOW,
        children: [
          { id: 't0', title: 't0', createdAt: 0, done: false, eta: { at: NOW + 40 * MIN, low: NOW + (40 / Math.exp(1.2816)) * MIN, high: NOW + 40 * Math.exp(1.2816) * MIN } },
          ...Array.from({ length: n - 1 }, (_, i) => ({ id: `t${i + 1}`, title: `t${i + 1}`, createdAt: i + 1, done: false, queued: { after: `t${i}`, whole: len(40, 1) } }))
        ],
        planned: [],
        steps: []
      })
    const five = chain(5)
    // The rows say their own lengths, and the head the last row: nothing shown moves.
    expect(minutes(five.queued.t4.eta.at)).toBe(200)
    expect(minutes(five.finish!.at)).toBe(200)
    // The far end is the 97th point of the chain as its lengths add: well past what the sum of the middles, spread
    // as one length, would give (its middle 284, its spread about 0.54: about 790 minutes).
    expect(minutes(five.finish!.high)).toBeGreaterThan(700)
    expect(minutes(five.finish!.high)).toBeLessThan(900)
    const two = chain(2)
    expect(minutes(two.finish!.at)).toBe(80)
    // One thread alone is as it was, its far end its own distribution's; each one behind it moves the far end out
    // by more than its middle.
    const one = chain(1)
    expect(minutes(two.finish!.high) - minutes(one.finish!.high)).toBeGreaterThan(40)
    expect(minutes(five.finish!.high) - minutes(two.finish!.high)).toBeGreaterThan(120)
  })

  it('carries on the far end only what a waiter start truly waited on: a slot that opens later owes its sibling nothing', () => {
    // b waits for a, due in 10 minutes, and for a slot: the one slot here is held by another batch's thread until minute 600.
    const far = (spread: number) =>
      outlook({
        now: NOW,
        children: [
          { id: 'a', title: 'a', createdAt: 0, done: false, far: true, eta: { at: NOW + 10 * MIN, low: NOW + (10 / spread) * MIN, high: NOW + 10 * spread * MIN } },
          { id: 'b', title: 'b', createdAt: 1, done: false, queued: { after: 'a', whole: len(60, 0.5) } }
        ],
        planned: [],
        steps: [],
        slots: { free: 0, others: [NOW + 600 * MIN] }
      })
    const narrow = far(1.5)
    expect(minutes(narrow.queued.b.startAt)).toBe(600)
    // However unsure the sibling's ten minutes are, the far end is the slot's time and b's own length.
    expect(far(6).finish!.high).toBe(narrow.finish!.high)
  })

  it('draws the range of every thread done at the points that held the truth 8 times in 10 on past batches', () => {
    expect([FINISH_LOW, FINISH_HIGH]).toEqual([0.05, 0.97])
    // One thread and a gate of ten minutes behind it: the range's ends are the 5th and the 97th point of the
    // thread's own length (1.645 and 1.881 spreads either side of its middle), and the gate after.
    const thread = working('a', 60)
    const { median, sd } = spreadOf(thread.eta!, NOW)
    const o = outlook({ now: NOW, children: [thread], planned: [], steps: [{ id: 'gate', name: 'Gate', kind: 'gate', usual: len(10, 0.2) }] })
    const step = (o.finish!.at - NOW) / MIN - 60
    expect((o.finish!.high - NOW) / MIN - step).toBeGreaterThan((median * Math.exp(1.881 * sd)) / MIN - 1)
    expect((o.finish!.low - NOW) / MIN - step).toBeLessThan((median * Math.exp(-1.645 * sd)) / MIN + 1)
    // Wider than the product rule's own 8 in 10, which held the truth 69% of the time.
    expect(o.finish!.high - NOW).toBeGreaterThan(allDone([{ start: 0, median, sd }], 0.9) + step * MIN)
  })

  it('starts the threads waiting for a slot as the working ones finish, oldest first', () => {
    const o = outlook({
      now: NOW,
      children: [
        working('a', 20),
        working('b', 50),
        { id: 'late', title: 'late', createdAt: 9, done: false, queued: { after: null, whole: len(30) } },
        { id: 'early', title: 'early', createdAt: 5, done: false, queued: { after: null, whole: len(30) } }
      ],
      planned: [],
      steps: []
    })
    expect(minutes(o.queued.early.startAt)).toBe(20)
    expect(minutes(o.queued.late.startAt)).toBe(50)
    expect(o.queued.early.wait.kind).toBe('slot')
  })

  it('gives each slot that frees to one waiter, and a waiter that starts holds its slot until it is due', () => {
    const waiter = (id: string, createdAt: number): OutlookChild => ({ id, title: id, createdAt, done: false, queued: { after: null, whole: len(30) } })
    const o = outlook({ now: NOW, children: [working('a', 20), waiter('w1', 1), waiter('w2', 2), waiter('w3', 3)], planned: [], steps: [] })
    // One slot: each waiter runs after the one before it.
    expect([o.queued.w1, o.queued.w2, o.queued.w3].map((q) => minutes(q.startAt))).toEqual([20, 50, 80])
  })

  it('gives two threads waiting on one sibling its slot once: the second waits for the next slot', () => {
    const o = outlook({
      now: NOW,
      children: [
        working('a', 40),
        working('other', 100),
        { id: 'b', title: 'b', createdAt: 1, done: false, queued: { after: 'a', whole: len(50) } },
        { id: 'c', title: 'c', createdAt: 2, done: false, queued: { after: 'a', whole: len(50) } }
      ],
      planned: [],
      steps: []
    })
    expect(minutes(o.queued.b.startAt)).toBe(40)
    expect(o.queued.b.wait.kind).toBe('sibling')
    // b took the slot a left; c is ready at 40 too and starts when b is due, the next slot to free.
    expect(minutes(o.queued.c.startAt)).toBe(90)
    expect(o.queued.c.wait.kind).toBe('slot')
  })

  it('takes no slot from a thread on another host', () => {
    const o = outlook({
      now: NOW,
      children: [working('mac:x', 10, { far: true }), working('a', 60), { id: 'w', title: 'w', createdAt: 1, done: false, queued: { after: null, whole: len(30) } }],
      planned: [],
      steps: []
    })
    expect(minutes(o.queued.w.startAt)).toBe(60)
  })

  it('starts a step that waits its turn in the gate queue after its wait, never as if it ran', () => {
    const steps = [
      { id: 'gate', name: 'Gate', kind: 'gate', startedAt: NOW - 20 * MIN, wait: 16 * MIN, usual: len(12, 0.3, 9) },
      { id: 'release', name: 'Release', kind: 'release', usual: len(6, 0.3, 9) }
    ]
    const o = outlook({ now: NOW, children: [], planned: [], steps })
    expect(minutes(o.coming[0].eta?.at)).toBe(28)
    expect(o.coming[0].eta?.basis.waits).toEqual([{ kind: 'gate-queue', ms: 16 * MIN }])
    expect(minutes(o.coming[1].startAt)).toBe(28)
    expect(minutes(o.finish?.at)).toBe(34)
  })

  it('counts a thread and the waiter that takes its slot as one path: the finish is the waiter own time', () => {
    const o = outlook({ now: NOW, children: [working('a', 60), { id: 'w', title: 'w', createdAt: 1, done: false, queued: { after: null, whole: len(10) } }], planned: [], steps: [] })
    expect(minutes(o.queued.w.eta.at)).toBe(70)
    expect(minutes(o.finish?.at)).toBe(70)
    expect(o.threadsAt).toBe(o.finish?.at)
  })

  it('keeps a waiter behind its sibling even when a later slot sets its start', () => {
    // One slot, held by `other` until 80; `w` waits for its sibling `a` (due at 60) and starts when the slot frees.
    const kids = [working('a', 60, { far: true }), working('other', 80), { id: 'w', title: 'w', createdAt: 1, done: false, queued: { after: 'a', whole: len(10) } }]
    const start = (after: string[]): number => minutes(outlook({ now: NOW, children: kids, planned: [{ id: 'p', title: 'p', after, whole: len(30) }], steps: [] }).coming[0].startAt)
    // Waiting for the waiter is waiting for its sibling too: naming both changes nothing.
    expect(start(['w', 'a'])).toBe(start(['w']))
    expect(start(['w'])).toBe(90)
  })

  it('counts a thing waited for once, however often it is named, and not beside the one that follows it', () => {
    const start = (after: string[]): number => minutes(outlook({ now: NOW, children: [working('a', 60)], planned: [{ id: 'b', title: 'b', after: ['a'], whole: len(30) }, { id: 'p', title: 'p', after, whole: len(30) }], steps: [] }).coming.find((c) => c.id === 'p')!.startAt)
    expect(outlook({ now: NOW, children: [working('a', 60)], planned: [{ id: 'p', title: 'p', after: ['a', 'a'], whole: len(30) }], steps: [] }).coming[0].startAt).toBe(NOW + 60 * MIN)
    // b follows a: waiting for both is waiting for b.
    expect(start(['a', 'b'])).toBe(start(['b']))
    expect(start(['b'])).toBe(90)
  })

  it('counts the host: a slot free now starts a waiter now, another batch thread frees one when it is due, and with neither there is no time', () => {
    const waiter = (id: string, createdAt: number): OutlookChild => ({ id, title: id, createdAt, done: false, queued: { after: null, whole: len(30) } })
    const kids = [waiter('w1', 1), waiter('w2', 2)]
    const free = outlook({ now: NOW, children: kids, planned: [], steps: [], slots: { free: 1, others: [NOW + 45 * MIN] } })
    expect(minutes(free.queued.w1.startAt)).toBe(0)
    expect(minutes(free.queued.w2.startAt)).toBe(30)
    const full = outlook({ now: NOW, children: kids, planned: [], steps: [], slots: { free: 0, others: [NOW + 45 * MIN] } })
    expect(minutes(full.queued.w1.startAt)).toBe(45)
    expect(minutes(full.queued.w2.startAt)).toBe(75)
    // The host is full of threads nothing is known of: no start, so no finish.
    const blind = outlook({ now: NOW, children: kids, planned: [], steps: [], slots: { free: 0, others: [] } })
    expect(blind.queued).toEqual({})
    expect(blind.held).toEqual(['w1', 'w2'])
    expect(blind.finish).toBeUndefined()
  })

  it('gives no time to a planned thread that waits on a name nothing matches, nor to what waits on it, and no finish', () => {
    const o = outlook({
      now: NOW,
      children: [working('The status feed', 60)],
      planned: [
        { id: 'p1', title: 'The phone board', after: ['A thread never named'], minutes: 90, whole: len(90) },
        { id: 'p2', title: 'Docs sweep', after: ['The phone board'], whole: len(20) },
        { id: 'p3', title: 'Standalone', whole: len(15) }
      ],
      steps: []
    })
    const by = new Map(o.coming.map((c) => [c.id, c]))
    expect(by.get('p1')?.eta).toBeUndefined()
    expect(by.get('p2')?.eta).toBeUndefined()
    expect(minutes(by.get('p3')?.eta?.at)).toBe(15)
    expect(o.finish).toBeUndefined()
  })

  it('gives no time to planned threads that wait on each other', () => {
    const o = outlook({
      now: NOW,
      children: [working('a', 10)],
      planned: [
        { id: 'p1', title: 'First of two', after: ['Second of two'], whole: len(10) },
        { id: 'p2', title: 'Second of two', after: ['First of two'], whole: len(10) }
      ],
      steps: []
    })
    expect(o.coming.map((c) => [c.id, c.eta])).toEqual([['p1', undefined], ['p2', undefined]])
    expect(o.finish).toBeUndefined()
  })

  it('waits on a planned thread whose own wait is a thread with no time by showing neither a time', () => {
    const o = outlook({
      now: NOW,
      children: [{ id: 'x', title: 'The stuck one', createdAt: 0, done: false, eta: null }],
      planned: [{ id: 'p1', title: 'After it', after: ['The stuck one'], whole: len(10) }],
      steps: []
    })
    expect(o.coming[0].eta).toBeUndefined()
    expect(o.finish).toBeUndefined()
  })

  it('lists what the master will start, each after what it waits for, by title', () => {
    const o = outlook({
      now: NOW,
      children: [working('DP S1 Status feed', 60)],
      planned: [
        { id: 'p2', title: 'The phone board', threadType: 'implementation', after: ['S1 status feed', 'The estimates'], minutes: 90, whole: len(90) },
        { id: 'p1', title: 'The estimates', minutes: 45, whole: len(45) }
      ],
      steps: []
    })
    const [first, second] = o.coming
    expect([first.kind, first.title, minutes(first.startAt), minutes(first.eta?.at)]).toEqual(['planned', 'The estimates', 0, 45])
    // It waits for two things, due at 45 and 60: it starts when both are done, later than the later one's own time.
    expect(second.title).toBe('The phone board')
    expect(minutes(second.startAt)).toBeGreaterThan(60)
    expect(minutes(second.startAt)).toBeLessThan(90)
    expect(minutes(second.eta?.at) - minutes(second.startAt)).toBe(90)
    expect(o.coming[1].after).toEqual(['S1 status feed', 'The estimates'])
    expect(o.coming[1].eta?.basis.from).toBe('estimates')
    expect(minutes(o.finish?.at)).toBeGreaterThanOrEqual(minutes(second.eta?.at))
  })

  it('adds a chain of planned threads up: the finish is the end of the last, not a guess at which of them runs long', () => {
    // The master's own case: four in a chain behind the threads now out, 300, 600, 1,440 and 120 minutes.
    const chain = [
      { id: 'p2', title: 'P2', after: ['S1', 'T1'], minutes: 300, whole: len(300, 0.6, 0) },
      { id: 'r1', title: 'R1', after: ['P2'], minutes: 600, whole: len(600, 0.6, 0) },
      { id: 'r2', title: 'R2', after: ['R1'], minutes: 1440, whole: len(1440, 0.6, 0) },
      { id: 'z1', title: 'Z1', after: ['R2'], minutes: 120, whole: len(120, 0.6, 0) }
    ]
    const o = outlook({ now: NOW, children: [working('S1', 150), working('T1', 60)], planned: chain, steps: [] })
    const by = new Map(o.coming.map((c) => [c.id, c]))
    // Each runs its own minutes from when the one before it ends.
    for (const [id, mins] of [['p2', 300], ['r1', 600], ['r2', 1440], ['z1', 120]] as const) expect(minutes(by.get(id)!.eta!.at) - minutes(by.get(id)!.startAt)).toBe(mins)
    expect(minutes(by.get('r1')!.startAt)).toBe(minutes(by.get('p2')!.eta!.at))
    expect(minutes(by.get('z1')!.startAt)).toBe(minutes(by.get('r2')!.eta!.at))
    // The batch is done when the chain's last thread is: the parts of the answer add up.
    expect(minutes(o.finish?.at)).toBe(minutes(by.get('z1')!.eta!.at))
    // And the doubt of the whole chain is in the range, not just the last link's.
    expect(minutes(o.finish?.high) - minutes(o.finish?.at)).toBeGreaterThan(300)
  })

  it('runs the batch steps after the last thread, one after another, each with a time', () => {
    const o = outlook({
      now: NOW,
      children: [working('a', 60)],
      planned: [],
      steps: [
        { id: 'gate', name: 'Gate', kind: 'gate', usual: len(12, 0.3, 9) },
        { id: 'release', name: 'Release', kind: 'release', usual: len(6, 0.3, 9) }
      ]
    })
    const [gate, release] = o.coming
    expect(gate).toMatchObject({ kind: 'step', id: 'gate', title: 'Gate', stepKind: 'gate' })
    expect(minutes(gate.startAt)).toBe(60)
    expect(minutes(gate.eta?.at)).toBe(72)
    expect(minutes(release.startAt)).toBe(72)
    expect(minutes(release.eta?.at)).toBe(78)
    expect(gate.eta?.basis).toMatchObject({ from: 'measured', samples: 9 })
    expect(minutes(o.finish?.at)).toBe(78)
    expect(o.finish!.low).toBeLessThan(o.finish!.at)
    expect(o.finish!.high).toBeGreaterThan(o.finish!.at)
  })

  it('takes what has passed off a step that runs', () => {
    const o = outlook({ now: NOW, children: [], planned: [], steps: [{ id: 'gate', name: 'Gate', kind: 'gate', startedAt: NOW - 5 * MIN, usual: len(12, 0.3, 9) }] })
    expect(minutes(o.finish?.at)).toBeGreaterThan(4)
    expect(minutes(o.finish?.at)).toBeLessThan(12)
    expect(o.finish?.basis.from).toBe('measured')
  })

  it('keeps the threads still out in the finish while a step already runs', () => {
    // The batch lands all at once: its land step runs from the first branch held, with threads hours from done.
    const o = outlook({ now: NOW, children: [working('a', 180)], planned: [], steps: [{ id: 'gate', name: 'Gate', kind: 'gate', startedAt: NOW - MIN, usual: len(12, 0.3, 9) }, { id: 'release', name: 'Release', kind: 'release', usual: len(6, 0.3, 9) }] })
    expect(minutes(o.finish?.at)).toBeGreaterThanOrEqual(186)
    expect(minutes(o.coming[1].startAt)).toBe(180)
  })

  it('has no finish while a step has failed and stops the rest', () => {
    const o = outlook({ now: NOW, children: [], planned: [], steps: [{ id: 'release', name: 'Release', kind: 'release', usual: len(6, 0.3, 9) }], stuck: true })
    expect(o.finish).toBeUndefined()
    expect(o.coming).toHaveLength(1)
  })

  it('reads a thread spread without what a no-limit review widened its far end by', () => {
    const plain = outlook({ now: NOW, children: [working('a', 30), working('b', 50)], planned: [], steps: [] })
    const b = working('b', 50)
    const padded = outlook({ now: NOW, children: [working('a', 30), { ...b, eta: { ...b.eta!, high: b.eta!.high + 120 * MIN, basis: { noLimit: 120 * MIN } } }], planned: [], steps: [] })
    expect(padded.finish).toEqual(plain.finish)
  })

  it('has no finish while a thread still out has no time, and names it', () => {
    const o = outlook({ now: NOW, children: [working('a', 30), { id: 'stuck', title: 'stuck', createdAt: 0, done: false, eta: null }], planned: [], steps: [] })
    expect(o.finish).toBeUndefined()
    expect(o.held).toEqual(['stuck'])
  })

  it('gives a step still to start no time while a thread out has none or a planned one has no start', () => {
    const gate = { id: 'gate', name: 'Gate', kind: 'gate', usual: len(12) }
    const release = { id: 'release', name: 'Release', kind: 'release', usual: len(5) }
    const stuck: OutlookChild = { id: 'stuck', title: 'stuck', createdAt: 0, done: false, eta: null }
    const held = outlook({ now: NOW, children: [working('a', 30), stuck], planned: [], steps: [gate, release] })
    expect(held.coming.map((c) => [c.title, c.eta?.at])).toEqual([['Gate', undefined], ['Release', undefined]])
    expect(held.finish).toBeUndefined()
    // The field's case: the threads that run are due in half an hour, and a chain of planned ones has no start.
    const lost = outlook({ now: NOW, children: [working('a', 30)], planned: [{ id: 'p', title: 'Later', after: ['A thread never named'], minutes: 2_400, whole: len(2_400) }], steps: [gate, release] })
    expect(lost.coming.map((c) => [c.title, c.eta?.at])).toEqual([['Later', undefined], ['Gate', undefined], ['Release', undefined]])
    expect(lost.finish).toBeUndefined()
    // A step that already runs is timed by its own run, whatever is still out; the one after it is not.
    const running = outlook({ now: NOW, children: [working('a', 30), stuck], planned: [], steps: [{ ...gate, startedAt: NOW - 4 * MIN }, release] })
    expect(running.coming[0].eta).toBeDefined()
    expect(running.coming[1].eta).toBeUndefined()
    expect(running.finish).toBeUndefined()
  })

  it('gives the steps behind a failed one no time, and times a step that runs by its own run whatever else is known', () => {
    const gate = { id: 'gate', name: 'Gate', kind: 'gate', usual: len(12) }
    const release = { id: 'release', name: 'Release', kind: 'release', usual: len(5) }
    // The gate failed and is no row of the outlook: what comes after it waits for it to be run again.
    const stuck = outlook({ now: NOW, children: [working('a', 30)], planned: [], steps: [release], stuck: true })
    expect(stuck.coming.map((c) => [c.title, c.eta?.at])).toEqual([['Release', undefined]])
    expect(stuck.finish).toBeUndefined()
    // A check after each landing that runs now, behind an end step with no time (a thread out has none): it
    // keeps its own time, the end step has none, and a check that is not running is not listed. It is listed
    // ahead of the end step whatever the batch's own order: it runs now.
    const smoke = { id: 'smoke', name: 'Smoke', kind: 'shell', usual: len(4), each: true }
    const held: OutlookChild = { id: 'stuck', title: 'stuck', createdAt: 0, done: false, eta: null }
    const each = outlook({ now: NOW, children: [working('a', 30), held], planned: [], steps: [gate, { ...smoke, startedAt: NOW - MIN }] })
    expect(each.coming.map((c) => [c.title, !!c.eta])).toEqual([['Smoke', true], ['Gate', false]])
    expect(each.running).toEqual(['smoke'])
    const idle = outlook({ now: NOW, children: [working('a', 30)], planned: [], steps: [smoke, gate] })
    expect(idle.coming.map((c) => c.title)).toEqual(['Gate'])
    // No part of the end: the finish is the threads' and the gate's, with or without the check running.
    expect(outlook({ now: NOW, children: [working('a', 30)], planned: [], steps: [{ ...smoke, startedAt: NOW - MIN }, gate] }).finish!.at).toBe(idle.finish!.at)
    // A batch whose only step is such a check has a finish from its threads alone.
    expect(outlook({ now: NOW, children: [working('a', 30)], planned: [], steps: [smoke] }).finish!.basis.from).toBe('history')
  })

  it('holds the end steps for a check that still runs after a landing: the end starts when the check is done', () => {
    const gate = { id: 'gate', name: 'Gate', kind: 'gate', usual: len(5, 0.2) }
    const check = { id: 'smoke', name: 'Smoke', kind: 'shell', usual: len(30, 0.2), each: true, startedAt: NOW - MIN }
    const done: OutlookChild = { id: 'a', title: 'a', createdAt: 0, done: true }
    const o = outlook({ now: NOW, children: [done], planned: [], steps: [gate, check] })
    const of = (id: string) => o.coming.find((c) => c.id === id)!
    // The check has about 29 minutes left; the gate starts when it ends and takes five more.
    expect(minutes(of('smoke').eta!.at)).toBeGreaterThanOrEqual(28)
    expect(of('gate').startAt).toBe(of('smoke').eta!.at)
    expect(minutes(o.finish!.at)).toBe(minutes(of('smoke').eta!.at) + 5)
    // The checks of a landing run in order: one still to run behind the one that runs is counted whole.
    const second = { id: 'shots', name: 'Screenshots', kind: 'shell', usual: len(20, 0.2), each: true }
    const two = outlook({ now: NOW, children: [done], planned: [], steps: [gate, { ...check, usual: len(3, 0.2) }, second] })
    const gate2 = two.coming.find((c) => c.id === 'gate')!
    expect(minutes(gate2.startAt)).toBeGreaterThanOrEqual(21)
    expect(minutes(two.finish!.at)).toBe(minutes(gate2.startAt) + 5)
    // With no landing in flight a check not running holds nothing.
    expect(minutes(outlook({ now: NOW, children: [done], planned: [], steps: [gate, second] }).finish!.at)).toBe(5)
    // A check that runs with no usual length known: the end has no time.
    const blind = outlook({ now: NOW, children: [done], planned: [], steps: [gate, { ...check, usual: null }] })
    expect(blind.coming.find((c) => c.id === 'gate')!.eta).toBeUndefined()
    expect(blind.finish).toBeUndefined()
  })

  it('starts a thread that waits for one outside the batch when that one is due, and gives it no time when that one has none', () => {
    const q: OutlookChild = { id: 'q', title: 'After it', createdAt: 1, done: false, queued: { after: 'x', whole: len(20) } }
    const slots = { free: 1, others: [] }
    // The outside thread has a time: the waiter starts then; the outside thread is no part of the batch's finish.
    const timed = outlook({ now: NOW, children: [q, working('x', 40, { outside: true })], planned: [], steps: [], slots })
    expect(minutes(timed.queued.q.startAt)).toBe(40)
    expect(minutes(timed.finish!.at)).toBe(60)
    // It has none (it waits on him): the waiter is held, and so is the finish; the outside thread itself is not named as held.
    const untimed = outlook({ now: NOW, children: [q, { id: 'x', title: 'x', createdAt: 0, done: false, eta: null, outside: true }], planned: [], steps: [], slots })
    expect(untimed.queued.q).toBeUndefined()
    expect(untimed.held).toEqual(['q'])
    expect(untimed.finish).toBeUndefined()
    // The scheduler says it still waits, and the outlook was given no such thread at all: no start is known.
    const missing = outlook({ now: NOW, children: [q], planned: [], steps: [], slots })
    expect(missing.queued.q).toBeUndefined()
    expect(missing.finish).toBeUndefined()
  })

  it('takes a slot only from a thread that holds one', () => {
    const q: OutlookChild = { id: 'q', title: 'Waits for a slot', createdAt: 1, done: false, queued: { after: null, whole: len(20) } }
    const slots = { free: 0, others: [] }
    // Stopped on a limit, due in two hours: it has a time and holds no harness, so its end frees nothing.
    const none = outlook({ now: NOW, children: [working('s', 120, { holds: false }), q], planned: [], steps: [], slots })
    expect(none.queued.q).toBeUndefined()
    expect(none.finish).toBeUndefined()
    const held = outlook({ now: NOW, children: [working('s', 120, { holds: true }), q], planned: [], steps: [], slots })
    expect(minutes(held.queued.q.startAt)).toBe(120)
  })

  it('counts the checks the engine says are still to start, whatever their rows say, and no other', () => {
    const release = { id: 'release', name: 'Release', kind: 'release', usual: len(6, 0.2) }
    const a = { id: 'a', name: 'A', kind: 'shell', usual: len(5, 0.2), each: true, startedAt: NOW }
    const done: OutlookChild = { id: 'd', title: 'd', createdAt: 0, done: true }
    const at = (checksLeft?: { usual: Length | null }[]) => minutes(outlook({ now: NOW, children: [done], planned: [], steps: [a, release], ...(checksLeft ? { checksLeft } : {}) }).coming.find((c) => c.id === 'release')!.eta?.at)
    // B is no row of the outlook (it says Passed from the landing before): the engine names it.
    expect(at([{ usual: len(5, 0.2) }])).toBe(16)
    expect(at([])).toBe(11)
    expect(at([{ usual: len(5, 0.2) }, { usual: len(5, 0.2) }, { usual: len(5, 0.2) }])).toBe(26)
    // One with no usual length: the end has no time.
    expect(at([{ usual: null }])).toBeNaN()
    // With the engine's word, a pending check listed behind the running one is not counted a second time.
    const b = { id: 'b', name: 'B', kind: 'shell', usual: len(5, 0.2), each: true }
    expect(minutes(outlook({ now: NOW, children: [done], planned: [], steps: [a, b, release], checksLeft: [{ usual: len(5, 0.2) }] }).finish!.at)).toBe(16)
  })

  it('says the finish from the latest row when no end step follows, keeping the doubt in its range', () => {
    const o = outlook({ now: NOW, children: [working('a', 30), working('b', 45), working('c', 40)], planned: [{ id: 'p', title: 'Later', after: ['a'], whole: len(10) }], steps: [] })
    expect(minutes(o.finish!.at)).toBe(45)
    expect(minutes(o.threadsAt)).toBe(45)
    expect(minutes(o.finish!.high)).toBeGreaterThan(45)
    // A planned thread that ends last is the last row.
    const p = outlook({ now: NOW, children: [working('a', 30)], planned: [{ id: 'p', title: 'Later', after: ['a'], whole: len(60) }], steps: [] })
    expect(minutes(p.finish!.at)).toBe(90)
  })

  it('lets a landing looked up for one name answer that name alone', () => {
    const live = working('Search API Interface', 30)
    const landing: OutlookChild = { id: 'old', title: 'Search API', createdAt: 0, done: true, only: 'DP Old Search API' }
    const o = outlook({
      now: NOW,
      children: [live, landing],
      planned: [
        { id: 'p1', title: 'Client', after: ['Search API'], whole: len(20) },
        { id: 'p2', title: 'Notes', after: ['DP Old Search API'], whole: len(20) }
      ],
      steps: []
    })
    const by = new Map(o.coming.map((c) => [c.id, c]))
    // "Search API" still means the live thread that holds those words: the plan waits for it.
    expect(minutes(by.get('p1')!.startAt)).toBe(30)
    // The name the landing was found for is answered by it, and that plan may start now.
    expect(minutes(by.get('p2')!.startAt)).toBe(0)
  })

  it('has no finish with a step nothing is known of, a planned thread of no length, or nothing out at all', () => {
    expect(outlook({ now: NOW, children: [working('a', 30)], planned: [], steps: [{ id: 's', name: 'Smoke', kind: 'shell', usual: null }] }).finish).toBeUndefined()
    expect(outlook({ now: NOW, children: [working('a', 30)], planned: [{ id: 'p', title: 'Later', whole: null }], steps: [] }).finish).toBeUndefined()
    expect(outlook({ now: NOW, children: [{ id: 'a', title: 'a', createdAt: 0, done: true }], planned: [], steps: [] }).finish).toBeUndefined()
  })

  it('starts a planned thread when a slot is free for it, never while the host is full (Sol, the read of round 7)', () => {
    // Cap one. A holds the slot until 9:30. The master will start a ten-minute thread that waits for nothing.
    const plan = { id: 'p', title: 'B', minutes: 10, whole: len(10) }
    const full = outlook({ now: NOW, children: [working('a', 30, { holds: true })], planned: [plan], steps: [], slots: { free: 0, others: [] } })
    const b = full.coming.find((c) => c.id === 'p')!
    expect(b.startAt).toBe(NOW + 30 * MIN)
    expect(b.eta!.at).toBe(NOW + 40 * MIN)
    expect(b.eta!.basis.waits).toEqual([{ kind: 'slot', ms: 30 * MIN }])
    expect(full.finish!.at).toBe(NOW + 40 * MIN)
    // With a slot free it starts now; two of them on one free slot go one after the other.
    const free = outlook({ now: NOW, children: [working('a', 30, { holds: true })], planned: [plan, { ...plan, id: 'q', title: 'C' }], steps: [], slots: { free: 1, others: [] } })
    expect(free.coming.map((c) => [c.title, c.eta!.at - NOW])).toEqual([['B', 10 * MIN], ['C', 20 * MIN]])
    // One that waits for A takes the slot A frees, at the moment A is done.
    const after = outlook({ now: NOW, children: [working('a', 30, { holds: true })], planned: [{ ...plan, after: ['a'] }], steps: [], slots: { free: 0, others: [] } })
    expect(after.coming[0].startAt).toBe(NOW + 30 * MIN)
    expect(after.coming[0].eta!.basis.waits).toEqual([{ kind: 'sibling', ms: 30 * MIN }])
    // The scheduler admits nothing: no slot in sight, and no start.
    const blind = outlook({ now: NOW, children: [working('a', 30, { holds: true })], planned: [plan], steps: [], slots: { free: 1, others: [], closed: true } })
    expect(blind.coming[0].eta).toBeUndefined()
    expect(blind.finish).toBeUndefined()
    // Nor with the one slot held by a thread that has no time.
    const held: OutlookChild = { id: 'h', title: 'h', createdAt: 0, done: false, eta: null, holds: true }
    expect(outlook({ now: NOW, children: [held], planned: [plan], steps: [], slots: { free: 0, others: [] } }).coming[0].eta).toBeUndefined()
    // A host that says nothing of its slots puts no wait on it, as before.
    const unsaid = outlook({ now: NOW, children: [working('a', 30)], planned: [plan], steps: [] })
    expect(unsaid.coming[0].startAt).toBe(NOW)
  })

  it('places planned threads in the order they are ready, never the order they were named (Sol, the second read)', () => {
    // One free slot at 9:00. Later (20 min) waits for a thread on another host due 9:30; Ready (10 min) waits
    // for nothing; Follow (5 min) waits for Ready. Ready and Follow fit before Later needs the slot.
    const far: OutlookChild = { ...working('mac', 30), far: true }
    const o = outlook({
      now: NOW,
      children: [far],
      planned: [
        { id: 'l', title: 'Later', minutes: 20, whole: len(20), after: ['mac'] },
        { id: 'r', title: 'Ready', minutes: 10, whole: len(10) },
        { id: 'f', title: 'Follow', minutes: 5, whole: len(5), after: ['Ready'] }
      ],
      steps: [],
      slots: { free: 1, others: [] }
    })
    expect(o.coming.map((c) => [c.title, (c.startAt! - NOW) / MIN, (c.eta!.at - NOW) / MIN])).toEqual([['Ready', 0, 10], ['Follow', 10, 15], ['Later', 30, 50]])
    expect(o.finish!.at).toBe(NOW + 50 * MIN)
    // A ready one with no length known still takes the slot, and when it frees it is not known: the next has no start.
    const blank = outlook({ now: NOW, children: [], planned: [{ id: 'x', title: 'No length', whole: null }, { id: 'y', title: 'Ten', minutes: 10, whole: len(10) }], steps: [], slots: { free: 1, others: [] } })
    expect(blank.coming.map((c) => [c.title, !!c.eta])).toEqual([['No length', false], ['Ten', false]])
  })

  it('runs a planned thread in the stretch a slot stands free before the thread that has it starts (Sol, the third read)', () => {
    // 3:01, cap two. A holds one slot until 3:30. Two older threads of another batch both wait for A: neither
    // starts before 3:30, so the free slot is free until then, and ten minutes of work ready now runs in it.
    const waiter = (id: string): OutlookChild => ({ id, title: id, createdAt: 0, done: false, outside: true, queued: { after: 'a', whole: len(19) } })
    const o = outlook({
      now: NOW,
      children: [working('a', 30, { holds: true }), waiter('w1'), waiter('w2')],
      planned: [{ id: 'b', title: 'B', minutes: 10, whole: len(10) }],
      steps: [],
      slots: { free: 1, others: [] },
      line: ['w1', 'w2']
    })
    expect(o.coming.map((c) => [c.title, c.startAt! - NOW, c.eta!.at - NOW])).toEqual([['B', 0, 10 * MIN]])
    expect(o.finish!.at).toBe(NOW + 30 * MIN)
    // Work too long for the stretch waits for a slot of its own, behind them.
    const long = outlook({
      now: NOW,
      children: [working('a', 30, { holds: true }), waiter('w1'), waiter('w2')],
      planned: [{ id: 'b', title: 'B', minutes: 45, whole: len(45) }],
      steps: [],
      slots: { free: 1, others: [] },
      line: ['w1', 'w2']
    })
    expect(long.coming[0].startAt).toBe(NOW + 49 * MIN)
  })

  it('starts a planned thread at the earliest moment a slot or a free stretch allows (the council, round 8)', () => {
    // 9:00. One slot is free now and another opens at 9:20, when A is due. A thread of another batch is ready
    // at 10:00 (it waits for a thread due then), so the slot A frees stands free from 9:20 to 10:00. Ten minutes
    // of work ready now takes the free slot and is done 9:10; it does not wait for the stretch at 9:20.
    const o = outlook({
      now: NOW,
      children: [
        working('a', 20, { holds: true }),
        { id: 'far', title: 'far', createdAt: 0, done: false, outside: true, eta: working('far', 60).eta },
        { id: 'w', title: 'w', createdAt: 0, done: false, outside: true, queued: { after: 'far', whole: len(30) } }
      ],
      planned: [{ id: 'b', title: 'B', minutes: 10, whole: len(10) }, { id: 'c', title: 'C', minutes: 10, whole: len(10), after: ['a'] }],
      steps: [],
      slots: { free: 1, others: [] },
      line: ['w']
    })
    expect(o.coming.map((c) => [c.title, c.startAt! - NOW, c.eta!.at - NOW])).toEqual([
      ['B', 0, 10 * MIN],
      // C is ready when A is, at 9:20: it runs in the stretch the other batch's thread leaves free until 10:00.
      ['C', 20 * MIN, 30 * MIN]
    ])
  })

  it('ranks planned threads by when all they wait for is done, not by the first of it (Sol, the third read)', () => {
    // One free slot. Both (20 min) waits for two Mac threads due 3:30, so it is ready a little after; Earlier
    // (2 min) waits for one due 3:32. Earlier runs first, and Both is not held behind a slot it took too soon.
    const mac = (id: string, minutes: number): OutlookChild => ({ ...working(id, minutes), far: true })
    const o = outlook({
      now: NOW,
      children: [mac('m1', 30), mac('m2', 30), mac('m3', 32)],
      planned: [
        { id: 'both', title: 'Both', minutes: 20, whole: len(20), after: ['m1', 'm2'] },
        { id: 'early', title: 'Earlier', minutes: 2, whole: len(2), after: ['m3'] }
      ],
      steps: [],
      slots: { free: 1, others: [] }
    })
    const [first, second] = o.coming
    expect([first.title, first.startAt! - NOW, first.eta!.at - NOW]).toEqual(['Earlier', 32 * MIN, 34 * MIN])
    expect(second.title).toBe('Both')
    // Both starts when both of its threads are probably done (later than 3:30, since one may run long), and
    // never waits for Earlier's twenty minutes behind it.
    expect(second.startAt! - NOW).toBeGreaterThanOrEqual(34 * MIN)
    expect(second.startAt! - NOW).toBeLessThan(45 * MIN)
    expect(o.finish!.at).toBe(second.eta!.at)
  })

  it('keeps a check a landing owes in the list when that landing has no time: no time for it, and no finish (Sol, the second read)', () => {
    const tests = { id: 'tests', name: 'Tests', kind: 'shell', usual: len(12) }
    const paused: OutlookChild = { id: 'a', title: 'Sync engine', createdAt: 0, done: false, eta: null, lands: true }
    const o = outlook({ now: NOW, children: [paused], planned: [], steps: [], landingChecks: [tests] })
    expect(o.coming).toEqual([{ kind: 'step', id: 'landing:tests', title: 'Tests', stepKind: 'shell', landing: { after: 'Sync engine' } }])
    expect(o.finish).toBeUndefined()
    expect(o.held).toEqual(['a'])
    // With two landings to come and one of them untimed, which is last is not known: the row names none.
    const two = outlook({ now: NOW, children: [paused, working('b', 30, { lands: true })], planned: [], steps: [], landingChecks: [tests] })
    expect(two.coming).toEqual([{ kind: 'step', id: 'landing:tests', title: 'Tests', stepKind: 'shell', landing: {} }])
  })

  it('never gives a finish in the past', () => {
    const o = outlook({ now: NOW, children: [working('a', 0.01)], planned: [], steps: [] })
    expect(o.finish!.at).toBeGreaterThan(NOW)
  })
})

describe('sameTitle', () => {
  it('matches the same words whatever the case and marks, and one title holding the other', () => {
    expect(sameTitle('DP T1 ETAs for threads and batches', 'dp t1: ETAs for threads and batches')).toBe(true)
    expect(sameTitle('ETAs for threads', 'DP T1 ETAs for threads and batches')).toBe(true)
    expect(sameTitle('The phone', 'The estimates')).toBe(false)
    expect(sameTitle('T1', 'DP T1 ETAs')).toBe(false)
    expect(sameTitle('', 'x')).toBe(false)
    // Whole words only: a title inside another word is another thread.
    expect(sameTitle('Build API', 'Rebuild API')).toBe(false)
    expect(sameTitle('Build API', 'DP Build API now')).toBe(true)
  })

  it('names the one entry a title means: the same words first, else the only one that holds it', () => {
    expect(matchTitle(['Rebuild API', 'Build API'], 'Build API')).toBe(1)
    expect(matchTitle(['The phone board', 'Docs sweep'], 'DP P2 The phone board')).toBe(0)
    // Two entries could be meant: neither is taken.
    expect(matchTitle(['The phone board', 'The phone board, part two'], 'DP The phone board, part two, rerun')).toBe(-1)
    expect(matchTitle(['Docs sweep'], 'Something else')).toBe(-1)
  })
})
