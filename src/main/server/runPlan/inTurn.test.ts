import { afterEach, describe, expect, it, vi } from 'vitest'
import { openDb } from '../db'
import type { PlanRound, PlanThread, RunFact, RunPlan } from '@shared/runPlan'
import { briefSha, RunPlanStore } from './store'
import { RunPlans } from './index'

/** The host's look at every plan (`RunPlans.touchAll`, each 20 s): one plan in each turn of the loop, and never another start than with all in one. */

/** Numbers that come out the same for the same seed. */
function dice(seed: number): (n: number) => number {
  let s = seed
  return (n) => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0
    return ((s ^ (s >>> 13)) >>> 0) % n
  }
}

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
const turns = async (n: number): Promise<void> => {
  for (let i = 0; i < n; i++) await turn()
}

/** Several masters' plans on one made-up host, whose slots (`room`) all of them share: a thread past them waits in its queue. */
function world(plans: Record<string, { rounds: PlanRound[]; threads: PlanThread[]; atOnce?: number }>, room = 1_000, startTakes: (title: string) => number = () => 0) {
  const w = {
    clock: 1_000,
    facts: new Map<string, RunFact & { title: string }>(),
    queue: [] as string[],
    /** each start asked for, in order: [master, title] */
    calls: [] as [string, string][],
    most: 0,
    looks: [] as string[],
    log: [] as string[],
    here: (_m: string): boolean => true
  }
  const running = (): number => [...w.facts.values()].filter((f) => f.at === 'running').length
  const seat = (): void => {
    while (w.queue.length && running() < room) w.facts.get(w.queue.shift()!)!.at = 'running'
    w.most = Math.max(w.most, running())
  }
  const store = new RunPlanStore(openDb(':memory:'), () => w.clock)
  const all = new RunPlans(store, {
    now: () => w.clock,
    pickOf: () => ({ model: 'fable' }),
    runFacts: () => (run) => w.facts.get(run.sessionId),
    ended: () => false,
    begins: () => 'now',
    masterHere: (m) => {
      w.looks.push(m)
      return w.here(m)
    },
    names: () => true,
    startedAs: () => null,
    start: async (m, t, _brief, id) => {
      w.calls.push([m, t.title])
      // Its place is taken as it is asked for, before anything is waited on: the next plan's look sees it.
      w.facts.set(id, { at: 'queued', lands: true, title: t.title })
      w.queue.push(id)
      seat()
      await turns(startTakes(t.title))
      return { sessionId: id, host: 'here' }
    },
    barOf: () => null,
    tell: () => {},
    wake: () => {},
    need: () => {},
    log: (line) => void w.log.push(line),
    check: () => null,
    readFile: () => null,
    word: async () => null
  })
  for (const [m, p] of Object.entries(plans)) store.write(m, { by: 'master', via: 'tool', op: 'filed', briefs: p.threads.map((t) => ({ itemId: t.id, text: t.title })) }, (e) => ({ ...e, ...p, itself: true }))
  all.runner.open()
  return Object.assign(w, {
    all,
    store,
    seat,
    /** a plan as it stands, sessions by their thread's title: their ids are drawn at random */
    said: (m: string) => JSON.stringify(store.get(m)!.threads.map((t) => [t.title, t.runs.length, !!t.held, !!t.starting, t.runs.map((r) => w.facts.get(r.sessionId)?.at)])) + JSON.stringify(store.get(m)!.rounds.map((r) => !!r.releasedAt))
  })
}

const thread = (id: string, round: string, more: Partial<PlanThread> = {}): PlanThread => ({
  id, round, title: id, threadType: 'implementation', brief: { sha: briefSha(id), chars: id.length, by: 'master' }, by: 'master', at: 1, runs: [], ...more
})

/** A plan of 1 to 3 rounds and up to 9 threads, with waits, holds, drops and a bound of its own. */
function madeUp(roll: (n: number) => number, m: string): { rounds: PlanRound[]; threads: PlanThread[]; atOnce?: number } {
  const rounds = Array.from({ length: 1 + roll(3) }, (_, i): PlanRound => ({ id: `${m}r${i}`, begins: i && roll(6) === 0 ? 'press' : roll(2) ? 'rest' : 'landed' }))
  const threads = Array.from({ length: roll(10) }, (_, i) => {
    const at = roll(rounds.length)
    return { at, t: thread(`${m}t${i}`, rounds[at].id, { ...(roll(9) === 0 ? { holdAt: 1 } : {}), ...(roll(9) === 0 ? { dropped: { by: 'master' as const, at: 1 } } : {}), ...(roll(2) ? { afterWhen: 'landed' as const } : {}) }) }
  })
  const made = threads.map(({ at, t }, i) => {
    const before = threads.slice(0, i).filter((x) => x.at <= at)
    return before.length && roll(3) === 0 ? { ...t, after: [before[roll(before.length)].t.id] } : t
  })
  return { rounds, threads: made, ...(roll(3) === 0 ? { atOnce: 1 + roll(3) } : {}) }
}

/** One seed's plans, followed for a while: a look at all of them, then some threads end, land or fail, and again. */
async function follow(seed: number, look: (all: RunPlans) => Promise<unknown>, room: number, startTakes: number, steps = 12) {
  const roll = dice(seed)
  const plans = Object.fromEntries(Array.from({ length: 2 + roll(6) }, (_, i) => [`m${i}`, madeUp(roll, `m${i}`)]))
  const w = world(plans, room, () => startTakes)
  for (let step = 0; step < steps; step++) {
    w.clock += 20_000
    await look(w.all)
    await turns(startTakes * 12 + 60)
    // By title, so both ways see the same threads end whatever order they began in.
    for (const f of [...w.facts.values()].filter((x) => x.at !== 'rest').sort((a, b) => (a.title < b.title ? -1 : 1))) {
      const no = seed * 1_000 + Number(f.title.replace(/\D/g, ''))
      if (f.at !== 'running' || dice(no + step * 37)(4) === 0) continue
      f.at = 'rest'
      // Whether it lands is the thread's own, whenever it ran.
      f.landed = dice(no)(4) !== 0
    }
    w.seat()
  }
  return { w, masters: Object.keys(plans) }
}

const together = async (all: RunPlans): Promise<unknown> => Promise.all(all.store.masters().map((id) => all.touch(id)))
const inTurn = (all: RunPlans): Promise<void> => all.touchAll()

afterEach(() => vi.restoreAllMocks())

describe('a look at every plan', () => {
  const of = (r: Awaited<ReturnType<typeof follow>>, m: string): string[] => r.w.calls.filter(([x]) => x === m).map(([, t]) => t)

  it.each([
    ['a start takes longer than the round, slots are short', 20, (seed: number) => 1 + (seed % 5)],
    ['a start comes back at once, slots are free', 0, () => 1_000]
  ] as const)('starts the same threads as all in one turn, in the same order, and leaves the same plans: %s', async (_name, startTakes, room) => {
    let started = 0
    for (let seed = 1; seed <= 20; seed++) {
      const old = await follow(seed, together, room(seed), startTakes)
      const now = await follow(seed, inTurn, room(seed), startTakes)
      for (const m of old.masters) {
        expect(of(now, m), `seed ${seed}, ${m}`).toEqual(of(old, m))
        expect(now.w.said(m), `seed ${seed}, ${m}`).toBe(old.w.said(m))
      }
      if (startTakes) expect(now.w.calls, `seed ${seed}`).toEqual(old.w.calls)
      started += now.w.calls.length
    }
    expect(started).toBeGreaterThan(130)
  }, 60_000)

  // Here the last free slot may go to another plan than with all in one turn: it goes to whoever asked first, as ever.
  it('with short slots and starts that come back at once: the same threads in the end, none twice, never past the slots', async () => {
    for (let seed = 1; seed <= 20; seed++) {
      const room = 1 + (seed % 5)
      const old = await follow(seed, together, room, 0, 60)
      const now = await follow(seed, inTurn, room, 0, 60)
      const titles = (r: typeof old): string[] => r.w.calls.map(([, t]) => t).sort()
      expect(titles(now), `seed ${seed}`).toEqual(titles(old))
      expect(new Set(titles(now)).size).toBe(now.w.calls.length)
      expect(now.w.most).toBeLessThanOrEqual(room)
    }
  }, 60_000)

  it('takes one plan a turn of the loop', async () => {
    const w = world(Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`m${i}`, { rounds: [{ id: 'r', begins: 'rest' as const }], threads: [] }])))
    const round = w.all.touchAll()
    const seen: number[] = []
    for (let i = 0; i < 8; i++) {
      await Promise.resolve()
      seen.push(w.looks.length)
      await turn()
    }
    await round
    expect(w.looks).toEqual(['m0', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'])
    expect(seen.every((n, i) => n <= i + 1)).toBe(true)
  })

  it('never goes over itself: asked for while a round goes, it is that round, and every plan still has its look', async () => {
    const w = world({ a: { rounds: [], threads: [] }, b: { rounds: [], threads: [] }, c: { rounds: [], threads: [] } })
    const first = w.all.touchAll()
    await turn()
    const second = w.all.touchAll()
    expect(second).toBe(first)
    await second
    expect(w.looks).toEqual(['a', 'b', 'c'])
    await w.all.touchAll()
    expect(w.looks).toEqual(['a', 'b', 'c', 'a', 'b', 'c'])
  })

  it('goes on past a start that never comes back and past a plan that fails', async () => {
    const one = (id: string): { rounds: PlanRound[]; threads: PlanThread[] } => ({ rounds: [{ id: 'r', begins: 'rest' }], threads: [thread(id, 'r')] })
    const w = world({ a: one('H'), b: one('F'), c: one('G') }, 10, (t) => (t === 'H' ? 1_000_000 : 0))
    const get = w.store.get.bind(w.store)
    vi.spyOn(w.store, 'get').mockImplementation((m): RunPlan | null => {
      if (m === 'b') throw new Error('the database is locked')
      return get(m)
    })
    await w.all.touchAll()
    await turn()
    expect(w.calls).toEqual([['a', 'H'], ['c', 'G']])
    // The hung start holds its own plan alone: the next round looks at the others again.
    w.looks.length = 0
    await w.all.touchAll()
    expect(w.looks).toEqual(['b', 'c'])
  })

  it('says in the log why a plan fails its look or its card: once until the plan changes, another failure comes, or it succeeds', async () => {
    const w = world({ m: { rounds: [{ id: 'r', begins: 'rest' }], threads: [thread('A', 'r')] }, other: { rounds: [], threads: [] } })
    w.all.onPush(() => {})
    const round = async (): Promise<void> => {
      await w.all.touchAll()
      await turn()
    }
    let why: string | null = 'the database\n is locked'
    w.here = (m) => {
      if (m === 'm' && why) throw new Error(why)
      return true
    }
    const locked = '[run-plan] the look at the plan of master m failed: the database is locked'
    await round()
    await round()
    expect(w.log).toEqual([locked])
    // The plan changed: said again, once.
    w.store.write('m', { by: 'master', via: 'tool', op: 'noted' }, (p) => ({ ...p, note: 'changed' }))
    await round()
    await round()
    expect(w.log).toEqual([locked, locked])
    why = 'no such table'
    await round()
    expect(w.log).toHaveLength(3)
    // It succeeds and starts its thread; the same failure after it is news again.
    why = null
    await round()
    expect(w.calls).toEqual([['m', 'A']])
    why = 'no such table'
    await round()
    expect(w.log).toHaveLength(4)
    // The card fails by itself, the look goes on: said too, and a closing host says nothing.
    why = null
    await round()
    const view = vi.spyOn(w.all.runner, 'view').mockImplementation(() => { throw new Error('no view') })
    await round()
    await round()
    expect(w.log.slice(4)).toEqual(["[run-plan] the plan's card of master m failed: no view", "[run-plan] the plan's card of master other failed: no view"])
    view.mockImplementation(() => { throw new Error('closed') })
    const last = w.all.touchAll()
    w.all.close()
    await last
    await turn()
    expect(w.log).toHaveLength(6)
  })

  it('reads each plan in its own turn: one changed meanwhile as it now is, one deleted not at all, one whose master was archived starts nothing', async () => {
    const one = (id: string): { rounds: PlanRound[]; threads: PlanThread[] } => ({ rounds: [{ id: 'r', begins: 'rest' }], threads: [thread(id, 'r')] })
    const w = world({ first: one('A'), changed: one('B'), deleted: one('C'), archived: one('D') })
    const pushed: string[] = []
    w.all.onPush((p) => pushed.push(p.masterId))
    const round = w.all.touchAll()
    w.store.write('changed', { by: 'master', via: 'tool', op: 'dropped B' }, (p) => ({ ...p, threads: p.threads.map((t) => ({ ...t, dropped: { by: 'master', at: 1 } })) }))
    w.all.forget('deleted')
    w.here = (m) => m !== 'archived'
    pushed.length = 0
    await round
    await turn()
    expect(w.calls).toEqual([['first', 'A']])
    expect(w.looks).not.toContain('deleted')
    expect(pushed).not.toContain('deleted')
  })

  it('ends before its next plan once the host closes, and begins no more', async () => {
    const w = world({ a: { rounds: [], threads: [] }, b: { rounds: [], threads: [] } })
    const round = w.all.touchAll()
    w.all.close()
    await round
    await w.all.touchAll()
    expect(w.looks).toEqual(['a'])
  })
})
