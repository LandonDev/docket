import { describe, expect, it } from 'vitest'
import { openDb } from '../db'
import { applyOps, type PlanOp, type PlanThread, type RunFact } from '@shared/runPlan'
import { briefSha, RunPlanStore } from './store'
import { RunPlanRunner, type RunnerDeps, type StartOutcome } from './runner'

interface World {
  store: RunPlanStore
  runner: RunPlanRunner
  /** each start the runner asked for, in order: [title, sessionId, computer] */
  calls: [string, string, string | undefined][]
  /** sessions by id: what the fake host knows */
  sessions: Map<string, RunFact & { host: string; briefed: boolean }>
  told: string[]
  /** what the next start of a title answers, in place of a start */
  answer: Map<string, StartOutcome | 'throw' | 'hang'>
  recipe: { model: string }
  ended: boolean
  deps: RunnerDeps
}

function world(db = openDb(':memory:')): World {
  let t = 1_000
  const w = { calls: [], sessions: new Map(), told: [], answer: new Map(), recipe: { model: 'fable' }, ended: false } as unknown as World
  w.store = new RunPlanStore(db, () => ++t)
  w.deps = {
    store: w.store,
    now: () => ++t,
    pickOf: (_m, th) => th.pick ?? w.recipe,
    runFact: (_m, run) => w.sessions.get(run.sessionId),
    ended: () => w.ended,
    masterHere: (m) => m === 'm',
    names: (th) => !th.workspaceId,
    startedAs: (_m, id) => {
      const s = w.sessions.get(id)
      return s && s.briefed ? { host: s.host } : null
    },
    start: async (_m, th: PlanThread, brief, sessionId) => {
      const a = w.answer.get(th.title)
      w.calls.push([th.title, sessionId, th.computer])
      if (a === 'throw') throw new Error('the database is locked')
      if (a === 'hang') return new Promise<StartOutcome>(() => {})
      if (a) return a
      expect(brief).toBe(`brief of ${th.title}`)
      const host = th.computer && th.computer !== 'here' ? th.computer : 'here'
      w.sessions.set(sessionId, { at: 'running', host, briefed: true })
      return { sessionId, host, pick: w.deps.pickOf('m', th)! }
    },
    tell: (_m, line) => w.told.push(line)
  }
  w.runner = new RunPlanRunner(w.deps)
  w.runner.open()
  return w
}

/** The master proposes: rounds, then threads `[title, round, extra]`. */
function propose(w: World, rounds: [string, 'landed' | 'rest' | 'press'][], threads: [string, string, Record<string, unknown>?][]): void {
  const ops: PlanOp[] = [
    ...rounds.map(([id, begins]): PlanOp => ({ op: 'addRound', id, begins })),
    ...threads.map(([title, round, extra]): PlanOp => ({ op: 'add', id: title, round, thread: { title, threadType: 'implementation', brief: { sha: briefSha(`brief of ${title}`), chars: 1 }, ...extra } }))
  ]
  w.store.write('m', { by: 'master', via: 'tool', op: 'proposed', briefs: threads.map(([title]) => ({ itemId: title, text: `brief of ${title}` })) }, (p) => applyOps(p, ops, 'master', 1).plan)
}

const rev = (w: World) => w.store.get('m')!.rev
const thread = (w: World, id: string) => w.store.get('m')!.threads.find((t) => t.id === id)!
const sessionOf = (w: World, id: string) => thread(w, id).runs[0]?.sessionId
const settle = (w: World, id: string, fact: Partial<RunFact>) => {
  const s = w.sessions.get(sessionOf(w, id))!
  w.sessions.set(sessionOf(w, id), { ...s, at: 'rest', ...fact })
}

describe('RunPlanRunner', () => {
  it('starts nothing the master proposed until he presses Start', async () => {
    const w = world()
    propose(w, [['r1', 'rest']], [['A', 'r1'], ['B', 'r1']])
    await w.runner.tick('m')
    expect(w.calls).toEqual([])
  })

  it('starts round 1 in the plan\'s order under ids it named first, on the plan\'s models and computers, and tells the master', async () => {
    const w = world()
    propose(w, [['r1', 'rest'], ['r2', 'rest']], [['B', 'r1', { computer: 'mac' }], ['A', 'r1', { pick: { model: 'opus', reasoning: 'high' } }], ['C', 'r2']])
    const { approved } = w.runner.start('m', rev(w), 'all', 'window')
    expect(approved).toEqual(['B', 'A', 'C'])
    await w.runner.tick('m')
    expect(w.calls.map(([t, , c]) => [t, c])).toEqual([['B', 'mac'], ['A', undefined]])
    expect(w.calls.map(([, id]) => id)).toEqual([sessionOf(w, 'B'), sessionOf(w, 'A')])
    expect(thread(w, 'A').runs[0]).toMatchObject({ host: 'here', by: 'host', pick: { model: 'opus', reasoning: 'high' } })
    expect(thread(w, 'B').runs[0]).toMatchObject({ host: 'mac', pick: { model: 'fable' } })
    expect(thread(w, 'A').starting).toBeUndefined()
    expect(w.told).toHaveLength(1)
    expect(w.told[0]).toMatch(/^<plan-started>[\s\S]*"B": \S+ on mac\n- "A": \S+\n<\/plan-started>$/)
    // The log says who did what, through what.
    expect(w.store.changes('m').map((c) => [c.by, c.via, c.op.replace(/as \S+$/, 'as …')])).toEqual([
      ['master', 'tool', 'proposed'],
      ['him', 'window', 'Start all'],
      ['host', 'runner', 'Starting "B"'],
      ['host', 'runner', 'Started "B" as …'],
      ['host', 'runner', 'Starting "A"'],
      ['host', 'runner', 'Started "A" as …']
    ])
  })

  it('lets round 2 go by its rule once round 1 is at rest, and a third on his press alone', async () => {
    const w = world()
    propose(w, [['r1', 'rest'], ['r2', 'rest'], ['r3', 'press']], [['A', 'r1'], ['B', 'r2'], ['C', 'r3']])
    w.runner.start('m', rev(w), 'all', 'window')
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A'])
    settle(w, 'A', {})
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B'])
    expect(w.store.get('m')!.rounds[1]).toMatchObject({ releasedBy: 'host' })
    settle(w, 'B', {})
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B'])
    w.runner.release('m', rev(w), 'r3', 'key:k1')
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B', 'C'])
  })

  it('under landed, waits for a build to land, not only to rest', async () => {
    const w = world()
    propose(w, [['r1', 'rest'], ['r2', 'landed']], [['A', 'r1'], ['B', 'r2']])
    w.runner.start('m', rev(w), 'all', 'window')
    await w.runner.tick('m')
    settle(w, 'A', { lands: true })
    await w.runner.tick('m')
    expect(w.calls).toHaveLength(1)
    settle(w, 'A', { lands: true, landed: true })
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B'])
  })

  it('starts a thread once every thread it waits for is met, across rounds and computers', async () => {
    const w = world()
    propose(w, [['r1', 'rest']], [['A', 'r1', { computer: 'mac' }], ['B', 'r1'], ['C', 'r1', { after: ['A', 'B'], computer: 'box' }]])
    w.runner.start('m', rev(w), 'all', 'window')
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B'])
    settle(w, 'B', {})
    await w.runner.tick('m')
    expect(w.calls).toHaveLength(2)
    settle(w, 'A', {})
    await w.runner.tick('m')
    expect(w.calls.map(([t, , c]) => [t, c])).toEqual([['A', 'mac'], ['B', undefined], ['C', 'box']])
  })

  it('never frees a wait on a far thread whose computer went quiet', async () => {
    const w = world()
    propose(w, [['r1', 'rest']], [['A', 'r1', { computer: 'mac' }], ['B', 'r1', { after: ['A'] }]])
    w.runner.start('m', rev(w), 'all', 'window')
    await w.runner.tick('m')
    w.sessions.delete(sessionOf(w, 'A'))
    await w.runner.tick('m')
    expect(w.calls).toHaveLength(1)
  })

  it('holds under atOnce and starts the next as a place frees', async () => {
    const w = world()
    propose(w, [['r1', 'rest']], [['A', 'r1'], ['B', 'r1'], ['C', 'r1']])
    w.store.write('m', { by: 'him', via: 'window', op: 'atOnce 2' }, (p) => ({ ...p, atOnce: 2 }))
    w.runner.start('m', rev(w), 'all', 'window')
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B'])
    settle(w, 'A', {})
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B', 'C'])
  })

  it('starts nothing the master changed after he approved it, until he presses again', async () => {
    const w = world()
    propose(w, [['r1', 'rest']], [['A', 'r1'], ['B', 'r1']])
    w.runner.start('m', rev(w), 'all', 'window')
    w.store.write('m', { by: 'master', via: 'tool', op: 'moved A' }, (p) => applyOps(p, [{ op: 'set', id: 'A', fields: { computer: 'mac' } }], 'master', 2).plan)
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['B'])
    w.runner.start('m', rev(w), { items: ['A'] }, 'window')
    await w.runner.tick('m')
    expect(w.calls.map(([t, , c]) => [t, c])).toEqual([['B', undefined], ['A', 'mac']])
  })

  it('starts nothing when the recipe moves a thread\'s model after his press', async () => {
    const w = world()
    propose(w, [['r1', 'rest']], [['A', 'r1']])
    w.runner.start('m', rev(w), 'all', 'window')
    w.recipe = { model: 'opus' }
    await w.runner.tick('m')
    expect(w.calls).toEqual([])
  })

  it('refuses a press on a plan that moved since the rev he saw, and starts nothing', async () => {
    const w = world()
    propose(w, [['r1', 'rest']], [['A', 'r1']])
    const seen = rev(w)
    w.store.write('m', { by: 'master', via: 'tool', op: 'renamed' }, (p) => applyOps(p, [{ op: 'set', id: 'A', fields: { minutes: 9 } }], 'master', 2).plan)
    expect(() => w.runner.start('m', seen, 'all', 'window')).toThrow(/^moved:/)
    await w.runner.tick('m')
    expect(w.calls).toEqual([])
  })

  it('holds a thread its start refuses, says why to the master, and tries it again only after his next press', async () => {
    const w = world()
    propose(w, [['r1', 'rest']], [['A', 'r1'], ['B', 'r1'], ['C', 'r1']])
    w.answer.set('A', { refused: 'refused: no provider serves model "gone".' })
    w.answer.set('B', 'throw')
    w.runner.start('m', rev(w), 'all', 'window')
    await w.runner.tick('m')
    expect(thread(w, 'A').held?.why).toBe('no provider serves model "gone".')
    expect(thread(w, 'B').held?.why).toBe('the database is locked')
    expect(w.told.find((l) => l.startsWith('<plan-held>'))).toMatch(/"A": no provider serves model "gone"\.\n- "B": the database is locked/)
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B', 'C'])
    w.answer.delete('A')
    w.runner.start('m', rev(w), { items: ['A'] }, 'window')
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B', 'C', 'A'])
  })

  it('does nothing for a master that is gone or archived, and nothing while held for the boot', async () => {
    const w = world()
    propose(w, [['r1', 'rest']], [['A', 'r1']])
    w.runner.start('m', rev(w), 'all', 'window')
    w.deps.masterHere = () => false
    await w.runner.tick('m')
    expect(w.calls).toEqual([])
  })

  it('folds looks asked for while one waits its turn into that one', async () => {
    const w = world()
    propose(w, [['r1', 'rest']], [['A', 'r1']])
    const first = w.runner.tick('m')
    expect(w.runner.tick('m')).toBe(first)
    await first
    // Once a look has begun, the next ask is a new look: it reads what moved since.
    expect(w.runner.tick('m')).not.toBe(first)
  })

  it('never runs two looks of one master at once, so a thread is never started twice by a race', async () => {
    const w = world()
    propose(w, [['r1', 'rest']], [['A', 'r1'], ['B', 'r1']])
    w.runner.start('m', rev(w), 'all', 'window')
    await Promise.all([w.runner.tick('m'), w.runner.tick('m'), w.runner.tick('m')])
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B'])
  })
})

describe('a start whose closing write failed', () => {
  it('is read from the session it left at the next look, never made again', async () => {
    const w = world()
    propose(w, [['r1', 'rest']], [['A', 'r1']])
    w.runner.start('m', rev(w), 'all', 'window')
    const write = w.store.write.bind(w.store)
    let failed = false
    w.store.write = (id, how, mutate) => {
      if (!failed && how.op.startsWith('Started "A"')) {
        failed = true
        throw new Error('disk full')
      }
      return write(id, how, mutate)
    }
    await w.runner.tick('m')
    expect(thread(w, 'A').starting).toBeDefined()
    expect(thread(w, 'A').runs).toEqual([])
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A'])
    expect(thread(w, 'A').starting).toBeUndefined()
    expect(thread(w, 'A').runs).toHaveLength(1)
    expect(w.store.changes('m').map((c) => c.op)).toContain('Settled a start that was left open')
  })
})

describe('one start per thread across a crash and a restart', () => {
  /** A host that dies inside a start: the mark is on disk, the start never answers. Then a new host on the same database. */
  async function crashInside(fate: 'never-made' | 'made-with-brief' | 'made-without-brief' | 'unnamed') {
    const db = openDb(':memory:')
    const before = world(db)
    propose(before, [['r1', 'rest']], [['A', 'r1', fate === 'unnamed' ? { workspaceId: 'w1' } : {}], ['B', 'r1']])
    before.answer.set('A', 'hang')
    before.runner.start('m', rev(before), 'all', 'window')
    void before.runner.tick('m')
    await new Promise((r) => setTimeout(r, 10))
    const cut = thread(before, 'A').starting!
    expect(cut).toBeDefined()
    expect(before.calls.map(([t]) => t)).toEqual(['A'])
    // The restart: a new runner on the same database, with what the host's own boot left of the session.
    const after = world(db)
    if (fate === 'made-with-brief') after.sessions.set(cut.sessionId, { at: 'running', host: 'here', briefed: true })
    if (fate === 'made-without-brief') after.sessions.set(cut.sessionId, { at: 'running', host: 'here', briefed: false })
    let go!: () => void
    after.runner.holdUntil(new Promise<void>((r) => (go = r)))
    await after.runner.tick('m')
    expect(after.calls).toEqual([])
    go()
    await new Promise((r) => setTimeout(r, 10))
    await after.runner.tick('m')
    return { after, cut }
  }

  it('a start cut before its session was made starts again, once, under a new id', async () => {
    const { after, cut } = await crashInside('never-made')
    expect(after.calls.map(([t]) => t)).toEqual(['A', 'B'])
    expect(sessionOf(after, 'A')).not.toBe(cut.sessionId)
    expect(thread(after, 'A').runs).toHaveLength(1)
  })

  it('a start cut after its session and brief were stored is that run, and is not started again', async () => {
    const { after, cut } = await crashInside('made-with-brief')
    expect(after.calls.map(([t]) => t)).toEqual(['B'])
    expect(thread(after, 'A').runs).toEqual([{ sessionId: cut.sessionId, host: 'here', at: cut.at, by: 'host' }])
    expect(after.store.changes('m').some((c) => c.via === 'boot')).toBe(true)
  })

  it('a session whose brief never reached disk (the host drops it at boot) is no run: the thread starts again under a new id', async () => {
    const { after, cut } = await crashInside('made-without-brief')
    expect(after.calls.map(([t]) => t)).toEqual(['A', 'B'])
    expect(sessionOf(after, 'A')).not.toBe(cut.sessionId)
  })

  it('a start whose id the path could not name is held for his look, never started twice', async () => {
    const { after } = await crashInside('unnamed')
    expect(after.calls.map(([t]) => t)).toEqual(['B'])
    expect(thread(after, 'A').held?.why).toMatch(/may have gone through/)
    expect(thread(after, 'A').runs).toEqual([])
  })
})
