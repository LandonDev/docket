import { describe, expect, it, vi } from 'vitest'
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
  /** lines that start a turn of the master */
  woke: string[]
  /** each need the host showed or ended (null) */
  needs: ({ title: string; detail?: string } | null)[]
  bar: { opus: number; sol: number; rounds: number }
  /** what the next start of a title answers, in place of a start */
  answer: Map<string, StartOutcome | 'throw' | 'hang'>
  recipe: { model: string }
  ended: boolean
  /** models out on every account now */
  outs: Set<string>
  /** the model a start was asked to use in place of the approved one */
  picks: Map<string, string>
  deps: RunnerDeps
}

function world(db = openDb(':memory:')): World {
  let t = 1_000
  const w = { calls: [], sessions: new Map(), told: [], woke: [], needs: [], bar: { opus: 9, sol: 0, rounds: 10 }, answer: new Map(), recipe: { model: 'fable' }, ended: false, outs: new Set(), picks: new Map() } as unknown as World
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
    start: async (_m, th: PlanThread, brief, sessionId, pick) => {
      const a = w.answer.get(th.title)
      if (pick) w.picks.set(th.title, pick.model)
      w.calls.push([th.title, sessionId, th.computer])
      if (a === 'throw') throw new Error('the database is locked')
      if (a === 'hang') return new Promise<StartOutcome>(() => {})
      if (a) return a
      expect(brief).toBe(`brief of ${th.title}`)
      const host = th.computer && th.computer !== 'here' ? th.computer : 'here'
      w.sessions.set(sessionId, { at: 'running', host, briefed: true })
      return { sessionId, host, pick: w.deps.pickOf('m', th)! }
    },
    barOf: () => w.bar,
    tell: (_m, line) => w.told.push(line),
    wake: (_m, line) => w.woke.push(line),
    need: (_m, need) => w.needs.push(need),
    out: (pick) => w.outs.has(pick.model)
  }
  w.runner = new RunPlanRunner(w.deps)
  w.store.digest = (plan) => w.runner.digest(plan)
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

describe('a plan that begins by itself (his words: "queue/start everything properly and automatically")', () => {
  /** Files a plan as `plan_threads` does where plans begin by themselves. */
  const file = (w: World, ...args: Parameters<typeof propose> extends [World, ...infer R] ? R : never): void => {
    propose(w, ...args)
    w.store.write('m', { by: 'master', via: 'tool', op: 'filed' }, (p) => ({ ...p, itself: true }))
  }

  it('starts its rounds in order with no press, by round, wait and cap, and asks him for nothing', async () => {
    const w = world()
    w.deps.begins = () => 'now'
    file(w, [['r1', 'rest'], ['r2', 'rest']], [['A', 'r1'], ['B', 'r1', { after: ['A'] }], ['C', 'r2']])
    for (const upTo of [['A'], ['A', 'B'], ['A', 'B', 'C']]) {
      await w.runner.tick('m')
      expect(w.calls.map(([t]) => t)).toEqual(upTo)
      settle(w, upTo.at(-1)!, {})
    }
    expect(w.needs.filter(Boolean)).toEqual([])
    expect(thread(w, 'A').approved).toMatchObject({ by: 'host', via: 'itself' })
  })

  it('a round on his word still waits for his word, and a start that failed is not tried again in a loop', async () => {
    const w = world()
    w.deps.begins = () => 'now'
    w.answer.set('A', { refused: 'refused: no room' })
    file(w, [['r1', 'rest'], ['r2', 'press']], [['A', 'r1'], ['B', 'r2']])
    await w.runner.tick('m')
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A'])
    expect(w.woke.at(-1)).toContain('it starts by itself once fixed')
    w.answer.delete('A')
    // The whole plan filed again says nothing of it.
    w.store.write('m', { by: 'master', via: 'tool', op: 'refiled' }, (p) => applyOps(p, [{ op: 'set', id: 'A', fields: {} }], 'master', 2).plan)
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A'])
    w.store.write('m', { by: 'master', via: 'tool', op: 'fixed', briefs: [{ itemId: 'A', text: 'brief of A' }] }, (p) => applyOps(p, [{ op: 'set', id: 'A', fields: {}, again: true }], 'master', 2).plan)
    await w.runner.tick('m')
    settle(w, 'A', {})
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'A'])
  })

  it('a thread he pressed Start on and its master changed since waits for his next press', async () => {
    const w = world()
    let how: 'now' | 'ask' = 'ask'
    w.deps.begins = () => how
    file(w, [['r1', 'rest']], [['A', 'r1'], ['B', 'r1', { after: ['A'] }]])
    w.runner.start('m', rev(w), 'all', 'window')
    how = 'now'
    w.store.write('m', { by: 'master', via: 'tool', op: 'changed' }, (p) => applyOps(p, [{ op: 'set', id: 'B', fields: { computer: 'env_mac' } }], 'master', 3).plan)
    await w.runner.tick('m')
    settle(w, 'A', {})
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A'])
    expect(thread(w, 'B')).toMatchObject({ approved: { by: 'him' } })
  })

  it('a plan that waited for another master\'s batch is looked at as that batch begins, not at the next poll', async () => {
    const w = world()
    w.deps.masterHere = () => true
    w.deps.begins = (id) => (id === 'm' || w.calls.length ? 'now' : 'starter')
    file(w, [['r1', 'rest']], [['A', 'r1']])
    w.store.write('sub', { by: 'master', via: 'tool', op: 'filed', briefs: [{ itemId: 'S', text: 'brief of S' }] }, (p) => ({ ...applyOps(p, [{ op: 'addRound', id: 'r1', begins: 'rest' }, { op: 'add', id: 'S', round: 'r1', thread: { title: 'S', threadType: 'implementation', brief: { sha: briefSha('brief of S'), chars: 1 } } }], 'master', 1).plan, itself: true }))
    await w.runner.tick('sub')
    expect(w.calls).toEqual([])
    await w.runner.tick('m')
    await vi.waitFor(() => expect(w.calls.map(([t]) => t)).toEqual(['A', 'S']))
  })

  it('waits for its starter\'s batch, then begins; with his limit on, or one filed before plans began by themselves, it waits for his Start', async () => {
    const w = world()
    let how: 'now' | 'starter' | 'ask' = 'starter'
    w.deps.begins = () => how
    file(w, [['r1', 'rest']], [['A', 'r1']])
    await w.runner.tick('m')
    how = 'ask'
    await w.runner.tick('m')
    expect(w.calls).toEqual([])
    // His limit asks him; the wait for the batch above does not.
    expect(w.needs.map((n) => n?.title ?? null)).toEqual([null, 'Tell the master to start its plan'])
    how = 'now'
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A'])
    const old = world()
    old.deps.begins = () => 'now'
    propose(old, [['r1', 'rest']], [['A', 'r1']])
    await old.runner.tick('m')
    expect(old.calls).toEqual([])
    expect(old.needs.at(-1)?.title).toBe('Tell the master to start its plan')
  })

  it('what the host let go stays the master\'s to move, change and drop until it begins; what he pressed Start on does not', async () => {
    const w = world()
    w.deps.begins = () => 'now'
    file(w, [['r1', 'rest'], ['r2', 'rest'], ['r3', 'rest']], [['A', 'r1'], ['B', 'r2'], ['C', 'r3']])
    await w.runner.tick('m')
    w.store.write('m', { by: 'master', via: 'tool', op: 'moved' }, (p) => applyOps(p, [{ op: 'move', id: 'B', round: 'r3' }, { op: 'drop', id: 'B' }, { op: 'setRound', id: 'r3', begins: 'landed' }], 'master', 3).plan)
    settle(w, 'A', {})
    for (let i = 0; i < 3; i++) await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'C'])
  })
})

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
    // The line starts a turn of the master (a whisper would wait for a turn nobody starts), and he sees one need.
    expect(w.told.some((l) => l.startsWith('<plan-held>'))).toBe(false)
    expect(w.woke).toHaveLength(1)
    expect(w.woke[0]).toMatch(/^<plan-held>[\s\S]*"A" \(A\): no provider serves model "gone"\.\n- "B" \(B\): the database is locked/)
    expect(w.needs.at(-1)).toEqual({ title: 'Look at the run plan: 2 threads could not start', detail: 'no provider serves model "gone".' })
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B', 'C'])
    w.answer.delete('A')
    w.runner.start('m', rev(w), { items: ['A'] }, 'window')
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B', 'C', 'A'])
    expect(w.needs.at(-1)).toEqual({ title: 'Look at the run plan: a thread could not start', detail: 'the database is locked' })
    // The master drops the other: nothing is held, and the need ends.
    w.store.write('m', { by: 'master', via: 'tool', op: 'dropped B' }, (p) => applyOps(p, [{ op: 'drop', id: 'B' }], 'master', 9).plan)
    await w.runner.tick('m')
    expect(w.needs.at(-1)).toBeNull()
    expect(w.woke).toHaveLength(1)
  })

  it('a round held by a held thread says so once: the next round waits, the master is woken and he sees the need', async () => {
    const w = world()
    propose(w, [['r1', 'rest'], ['r2', 'rest']], [['A', 'r1'], ['B', 'r2']])
    w.answer.set('A', { refused: 'refused: that computer is offline' })
    w.runner.start('m', rev(w), 'all', 'window')
    await w.runner.tick('m')
    await w.runner.tick('m')
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A'])
    expect(w.woke).toHaveLength(1)
    expect(w.needs).toEqual([{ title: 'Look at the run plan: a thread could not start', detail: 'that computer is offline' }])
    expect(w.runner.view(w.store.get('m')!)).toMatchObject({ held: 1, rounds: [{ id: 'r1', state: 'released' }, { id: 'r2', state: 'held', holding: ['A'] }] })
  })

  it('an addition he has not approved never holds the round after it', async () => {
    const w = world()
    propose(w, [['r1', 'rest'], ['r2', 'rest']], [['A', 'r1'], ['B', 'r2']])
    w.runner.start('m', rev(w), 'all', 'window')
    await w.runner.tick('m')
    // The master adds to the round that is running; he never presses on it.
    w.store.write('m', { by: 'master', via: 'tool', op: 'added Late', briefs: [{ itemId: 'Late', text: 'brief of Late' }] }, (p) =>
      applyOps(p, [{ op: 'add', id: 'Late', round: 'r1', thread: { title: 'Late', threadType: 'implementation', brief: { sha: briefSha('brief of Late'), chars: 1 } } }], 'master', 3).plan
    )
    settle(w, 'A', {})
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B'])
    expect(thread(w, 'Late').approved).toBeUndefined()
    // He sees one plain line of what waits; nothing the batch was running stops for it.
    expect(w.needs.filter(Boolean)).toEqual([{ title: 'Tell the master to start 1 added thread', detail: 'Late' }])
    // His Start on the addition alone starts it and ends the line.
    w.runner.start('m', rev(w), { items: ['Late'] }, 'window')
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B', 'Late'])
    expect(w.needs[w.needs.length - 1]).toBeNull()
  })

  it('passes a round that holds only what he has not seen, so the approved round after it starts by its rule', async () => {
    const w = world()
    // Round 2 was planned empty; the master fills it after his Start.
    propose(w, [['r1', 'rest'], ['r2', 'rest'], ['r3', 'rest']], [['A', 'r1'], ['C', 'r3']])
    w.runner.start('m', rev(w), 'all', 'window')
    await w.runner.tick('m')
    w.store.write('m', { by: 'master', via: 'tool', op: 'added Late', briefs: [{ itemId: 'Late', text: 'brief of Late' }] }, (p) =>
      applyOps(p, [{ op: 'add', id: 'Late', round: 'r2', thread: { title: 'Late', threadType: 'implementation', brief: { sha: briefSha('brief of Late'), chars: 1 } } }], 'master', 3).plan
    )
    settle(w, 'A', {})
    await w.runner.tick('m')
    // One look lets r2 go (nothing of his in it) and r3 after it, and starts C; Late waits for his press.
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'C'])
    expect(w.store.get('m')!.rounds.map((r) => r.releasedBy)).toEqual(['him', 'host', 'host'])
  })

  it('never passes a round whose approved thread the master dropped: the next round waits for his word', async () => {
    const w = world()
    propose(w, [['r1', 'rest'], ['r2', 'rest'], ['r3', 'rest']], [['A', 'r1'], ['B', 'r2'], ['C', 'r3']])
    w.runner.start('m', rev(w), 'all', 'window')
    await w.runner.tick('m')
    w.store.write('m', { by: 'master', via: 'tool', op: 'dropped B' }, (p) => applyOps(p, [{ op: 'drop', id: 'B' }], 'master', 3).plan)
    settle(w, 'A', {})
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A'])
    expect(w.needs[w.needs.length - 1]).toEqual({ title: 'Tell the master to start round 3' })
  })

  it('a round he held waits past its rule until he lets it go', async () => {
    const w = world()
    propose(w, [['r1', 'rest'], ['r2', 'rest']], [['A', 'r1'], ['B', 'r2']])
    w.runner.start('m', rev(w), 'all', 'window')
    await w.runner.tick('m')
    w.runner.hold('m', rev(w), 'r2', true, 'window')
    settle(w, 'A', {})
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A'])
    w.runner.release('m', rev(w), 'r2', 'window')
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B'])
  })

  it('moves the rev when the recipe moves under the plan, at its next look, and pushes', async () => {
    const w = world()
    const heard: number[] = []
    w.deps.changed = () => heard.push(rev(w))
    propose(w, [['r1', 'rest']], [['A', 'r1']])
    const read = rev(w)
    await w.runner.tick('m')
    expect(rev(w)).toBe(read)
    w.recipe = { model: 'astra' }
    let pushed = 0
    w.store.onChange(() => pushed++)
    await w.runner.tick('m')
    expect(rev(w)).toBe(read + 1)
    expect(pushed).toBe(1)
    expect(() => w.runner.start('m', read, 'all', 'window')).toThrow(/^moved:/)
    // A bar that moves does the same.
    w.bar = { opus: 0, sol: 0, rounds: 0 }
    expect(w.runner.sync('m')).toBe(true)
    expect(w.runner.sync('m')).toBe(false)
    expect(rev(w)).toBe(read + 2)
  })

  it('a recipe changed, then a quiet write of the host, then Start on the rev he read: refused, and nothing starts', async () => {
    const w = world()
    propose(w, [['r1', 'rest']], [['A', 'r1'], ['B', 'r1']])
    w.runner.start('m', rev(w), { items: ['A'] }, 'window')
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A'])
    const read = rev(w)
    w.recipe = { model: 'astra' }
    // The host's own bookkeeping, as a start or a round's release writes it: it must not take the new digest for its own.
    w.store.write('m', { by: 'host', via: 'runner', quiet: true, op: 'Some bookkeeping' }, (p) => ({ ...p }))
    expect(rev(w)).toBe(read + 1)
    expect(() => w.runner.start('m', read, { items: ['B'] }, 'window')).toThrow(/^moved:/)
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A'])
    expect(thread(w, 'B').approved).toBeUndefined()
    expect(w.store.changes('m').some((c) => c.by === 'host' && c.via === 'rules')).toBe(true)
    // On the rev he reads now, it starts, on the model he now sees.
    w.runner.start('m', rev(w), { items: ['B'] }, 'window')
    await w.runner.tick('m')
    expect(thread(w, 'B').runs[0].pick).toEqual({ model: 'astra' })
  })

  it('keeps the rev he read while the host starts threads and lets rounds go', async () => {
    const w = world()
    propose(w, [['r1', 'rest'], ['r2', 'rest']], [['A', 'r1'], ['B', 'r2']])
    w.runner.start('m', rev(w), 'all', 'window')
    const read = rev(w)
    await w.runner.tick('m')
    settle(w, 'A', {})
    await w.runner.tick('m')
    expect(w.calls.map(([t]) => t)).toEqual(['A', 'B'])
    expect(rev(w)).toBe(read)
    expect(w.store.changes('m').filter((c) => c.by === 'host').every((c) => c.rev === read)).toBe(true)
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
    expect(after.woke[0]).toMatch(/^<plan-held>[\s\S]*was cut and may have gone through[\s\S]*"A" \(A\)/)
    expect(after.needs.at(-1)).toMatchObject({ title: 'Look at the run plan: a thread could not start' })
  })
})
