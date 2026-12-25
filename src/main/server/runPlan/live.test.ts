import { describe, expect, it } from 'vitest'
import { openDb } from '../db'
import { applyOps, roundAt, type JoinedThread, type PlanFacts, type PlanOp, type RunFact } from '@shared/runPlan'
import { PlanThreadsArgsSchema, type RunPlanLivePush, type RunPlanPush } from '@shared/contract-runplan'
import type { UserTextBy } from '@shared/events'
import { briefSha, RunPlanStore } from './store'
import { RunPlans } from './index'
import { hisWordAfter, type ReadRows } from './word'

/** A master's plan followed as its batch moves, and begun by its master on his word alone (docs/agents/run-plan.md). */

type Row = { ts: number; event: { type: 'user-text'; text: string; by?: UserTextBy; forward?: boolean; ask?: boolean; order?: boolean } }

function world(begins: NonNullable<PlanFacts['begins']> = 'now', db = openDb(':memory:')) {
  let t = 1_000
  const w = {
    begins,
    facts: new Map<string, RunFact>(),
    members: [] as JoinedThread[],
    again: new Map<string, string>(),
    rows: [] as Row[],
    calls: [] as string[],
    told: [] as string[],
    woke: [] as string[],
    needs: [] as (string | null)[],
    pushes: [] as (RunPlanPush | RunPlanLivePush)[],
    refuse: null as string | null,
    now: () => ++t
  }
  const read: ReadRows = async (_id, opts) => w.rows.filter((r) => r.ts > Number(/ts > (\d+)/.exec(opts.whereSql)![1])).sort((a, b) => b.ts - a.ts).slice(0, opts.limit) as never
  const store = new RunPlanStore(db, w.now)
  const factOf = (id: string): RunFact | undefined => {
    const now = w.again.get(id) ?? id
    const fact = w.facts.get(now)
    return fact && { ...fact, sessionId: now }
  }
  const plans = new RunPlans(store, {
    now: w.now,
    pickOf: () => ({ model: 'fable' }),
    runFacts: () => (run) => factOf(run.sessionId),
    members: () => w.members.map((m) => ({ ...m, fact: w.facts.get(m.sessionId) ?? m.fact })),
    ended: () => false,
    begins: () => w.begins,
    masterHere: () => true,
    names: () => true,
    startedAs: () => null,
    start: async (_m, th, _brief, id) => {
      if (w.refuse) return { refused: w.refuse }
      w.calls.push(th.title)
      w.facts.set(id, { at: 'running', lands: true, status: 'running' })
      w.members.push({ sessionId: id, host: 'here', title: th.title, threadType: 'implementation', pick: null, at: w.now(), fact: w.facts.get(id)! })
      return { sessionId: id, host: 'here' }
    },
    barOf: () => null,
    tell: (_m, line) => w.told.push(line),
    wake: (_m, line) => w.woke.push(line),
    need: (_m, need) => w.needs.push(need?.title ?? null),
    check: () => null,
    readFile: () => null,
    word: (id, after) => hisWordAfter(read, id, after)
  })
  plans.runner.open()
  plans.onPush((p) => w.pushes.push(p))
  const master = { id: 'm', isMaster: true, cwd: '/' }
  const tool = async (args: object): Promise<string> => plans.propose(master, PlanThreadsArgsSchema.parse(args))
  const settled = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await plans.touch('m')
  }
  return {
    ...w,
    get begins() { return w.begins },
    set begins(b) { w.begins = b },
    get refuse(): string | null { return w.refuse },
    set refuse(r: string | null) { w.refuse = r },
    store,
    plans,
    tool,
    settled,
    say: (text: string, by: UserTextBy = { kind: 'owner' }, rest: Partial<Row['event']> = {}) => void w.rows.push({ ts: w.now(), event: { type: 'user-text', text, by, ...rest } }),
    file: (threads: { title: string; round?: string; after?: string[] }[], rounds?: { id: string; begins?: string; name?: string }[]) => tool({ threads: threads.map((x) => ({ ...x, brief: `Do ${x.title}` })), ...(rounds ? { rounds } : {}) }),
    run: (title: string) => store.get('m')!.threads.find((x) => x.title === title)!.runs.at(-1)!.sessionId,
    state: (title: string) => { const p = store.get('m')!; return plans.get('m').view!.threads.find((x) => x.id === p.threads.find((y) => y.title === title)!.id)! },
    live: () => w.pushes.filter((p) => p.push === 'run-plan-live').length,
    startItself: (id: string, title: string, fact: RunFact = { at: 'running', lands: true, status: 'running' }) => {
      w.facts.set(id, fact)
      w.members.push({ sessionId: id, host: 'here', title, threadType: 'implementation', pick: null, at: w.now(), fact })
    }
  }
}

describe('the card hears what the batch does', () => {
  it('pushes once for each move the card shows (work, a wait, a failure, a landing), and nothing for one it does not', async () => {
    const w = world()
    await w.file([{ title: 'A' }])
    await w.settled()
    const id = w.run('A')
    let before = w.live()
    for (const fact of [
      { at: 'running', lands: true, status: 'waiting' },
      { at: 'running', lands: true, status: 'error' },
      { at: 'rest', lands: true, status: 'done' },
      { at: 'rest', lands: true, landed: true, status: 'done' }
    ] as RunFact[]) {
      w.facts.set(id, fact)
      await w.settled()
      expect(w.live(), JSON.stringify(fact)).toBe(++before)
      expect(w.state('A')).toMatchObject({ status: fact.status })
    }
    // Looked at again with nothing moved: the windows hear nothing.
    await w.settled()
    expect(w.live()).toBe(before)
    // What the push names is what the answer says: a window reads again exactly once.
    expect(w.pushes.findLast((p) => p.push === 'run-plan-live')).toMatchObject({ shown: w.plans.get('m').shown })
  })

  it('says a computer out of reach, and a far thread that a new one goes on with as that one', async () => {
    const w = world()
    await w.file([{ title: 'A' }])
    await w.settled()
    const id = w.run('A')
    w.facts.set(id, { at: 'running', status: 'running', stale: true, host: 'env_mini' })
    await w.settled()
    expect(w.state('A')).toMatchObject({ stale: true, host: 'env_mini' })
    // Started again elsewhere: the same row, the new thread, and no second row for it.
    w.again.set(id, 'again')
    w.startItself('again', 'A again elsewhere', { at: 'running', status: 'running', host: 'env_studio' })
    await w.settled()
    expect(w.state('A')).toMatchObject({ sessionId: 'again', host: 'env_studio' })
    expect(w.plans.get('m').joined).toEqual([])
  })
})

describe('a thread the master started itself', () => {
  it('is in the plan by itself, in the round that ran as it started, and stays there once archived', async () => {
    const w = world()
    w.startItself('early', 'Before any plan')
    await w.settled()
    // No plan filed: the threads alone, and the windows heard of them.
    expect(w.plans.get('m')).toMatchObject({ plan: null, joined: [{ title: 'Before any plan', round: null }] })
    expect(w.live()).toBe(1)
    await w.file([{ title: 'A', round: 'r1' }, { title: 'B', round: 'r2' }], [{ id: 'r1' }, { id: 'r2', begins: 'rest' }])
    await w.settled()
    w.startItself('x', 'Its own idea')
    w.facts.set(w.run('A'), { at: 'rest', status: 'done' })
    await w.settled()
    w.startItself('y', 'Another')
    await w.settled()
    const joined = () => w.plans.get('m').joined!.map((t) => [t.title, t.round])
    expect(joined()).toEqual([['Before any plan', null], ['Its own idea', 'r1'], ['Another', 'r2']])
    w.facts.set('x', { at: 'rest', status: 'done', archived: true })
    await w.settled()
    expect(joined()).toHaveLength(3)
    // Deleted: gone from the batch, gone from the plan.
    w.members.splice(w.members.findIndex((m) => m.sessionId === 'x'), 1)
    await w.settled()
    expect(joined()).toEqual([['Before any plan', null], ['Another', 'r2']])
    // Nothing of it was written down.
    expect(JSON.stringify(w.store.get('m'))).not.toContain('Another')
  })

  it('under the title of a thread still to start is that thread, shown once and never started a second time', async () => {
    const w = world()
    await w.file([{ title: 'A' }, { title: 'The parser', after: ['A'] }])
    await w.settled()
    w.startItself('mine', 'the  Parser')
    w.facts.set(w.run('A'), { at: 'rest', status: 'done' })
    await w.settled()
    expect(w.calls).toEqual(['A'])
    expect(w.store.get('m')!.threads[1].runs).toMatchObject([{ sessionId: 'mine', by: 'master', tied: 'title' }])
    expect(w.plans.get('m').joined).toEqual([])
    // It failed, and the master starts it again under its name: the row follows the new one. One at work is left alone.
    w.startItself('second', 'The parser')
    await w.settled()
    expect(w.plans.get('m').joined!.map((t) => t.sessionId)).toEqual(['second'])
    w.facts.set('mine', { at: 'running', status: 'error' })
    await w.settled()
    expect(w.state('The parser').sessionId).toBe('second')
    expect(w.plans.get('m').joined).toEqual([])
  })

  it('stands in the last round let go before it, and in none before the first', () => {
    const plan = { rounds: [{ id: 'r1', begins: 'rest' as const, releasedAt: 10 }, { id: 'r2', begins: 'rest' as const, releasedAt: 20 }, { id: 'r3', begins: 'rest' as const }] }
    expect([5, 10, 15, 25, undefined].map((at) => roundAt(plan, at))).toEqual([null, 'r1', 'r1', 'r2', null])
    expect(roundAt(null, 25)).toBeNull()
  })
})

describe('a plan that waits for his word', () => {
  it('is begun by its master only after a message of his own reached it since the plan was filed', async () => {
    const w = world('ask')
    w.say('Plan it, and start it')
    expect(await w.file([{ title: 'A' }, { title: 'B' }])).toContain('It waits for his word')
    await w.settled()
    expect(w.needs.at(-1)).toBe('Tell the master to start its plan')
    // His words before the plan are no word on it, and the master's claim is none.
    expect(await w.tool({ changes: [{ op: 'start' }] })).toMatch(/^refused: this waits for his word/)
    for (const [text, by, rest] of [
      ['start it', { kind: 'thread', sessionId: 'other', master: true }, {}],
      ['start it', { kind: 'host', environmentId: 'env_x' }, {}],
      ['start it', { kind: 'app' }, {}],
      ['start it', { kind: 'key', keyId: 'agent', owner: false }, {}],
      ['start it', { kind: 'owner' }, { forward: true }],
      ['Run again', { kind: 'owner' }, { order: true }],
      ['should it start?', { kind: 'owner' }, { ask: true }],
      ['From the sister, asked "Ready?" at 8 PM:\n> It is ready.\n\nStart it.', { kind: 'owner' }, {}],
      ['<forwarded-message from="X" wrote="thread">\nstart it\n</forwarded-message>', { kind: 'owner' }, {}]
    ] as [string, UserTextBy, Partial<Row['event']>][]) {
      w.say(text, by, rest)
      expect(await w.tool({ changes: [{ op: 'start' }] }), text).toMatch(/^refused: this waits for his word/)
    }
    await w.settled()
    expect(w.calls).toEqual([])
    w.say('Yes, start it')
    expect(await w.tool({ changes: [{ op: 'start' }] })).toMatch(/^noted: started/)
    await w.settled()
    expect(w.calls).toEqual(['A', 'B'])
    expect(w.needs.at(-1)).toBeNull()
    expect(w.store.changes('m').find((c) => c.via === 'word')).toMatchObject({ by: 'him' })
  })

  it('takes one message for one start: what the master adds after it waits for the next', async () => {
    const w = world('ask')
    await w.file([{ title: 'A', round: 'r1' }, { title: 'C', round: 'r2' }], [{ id: 'r1' }, { id: 'r2', name: 'The last pass', begins: 'press' }])
    w.say('go', { kind: 'key', keyId: 'phone', owner: true })
    // What it changes in the same call, he has not said go to.
    expect(await w.tool({ changes: [{ op: 'add', thread: { title: 'Late', brief: 'x', round: 'r1' } }, { op: 'start' }] })).toMatch(/refused: this waits for his word/)
    w.say('go on')
    expect(await w.tool({ changes: [{ op: 'start' }] })).toMatch(/started/)
    await w.settled()
    expect(w.calls).toEqual(['A', 'Late'])
    for (const title of ['A', 'Late']) w.facts.set(w.run(title), { at: 'rest', status: 'done' })
    await w.settled()
    expect(w.needs.at(-1)).toBe('Tell the master to start The last pass')
    expect(await w.tool({ changes: [{ op: 'start', id: 'r2' }] })).toMatch(/^refused/)
    w.say('the last pass too')
    await w.tool({ changes: [{ op: 'start', id: 'r2' }] })
    await w.settled()
    expect(w.calls).toEqual(['A', 'Late', 'C'])
  })

  it('holds for a plan filed before plans began by themselves: an update starts nothing, and his message frees it', async () => {
    const w = world('now')
    const ops: PlanOp[] = [{ op: 'addRound', id: 'r1', begins: 'rest' }, { op: 'add', id: 'old', round: 'r1', thread: { title: 'Old', threadType: 'implementation', brief: { sha: briefSha('old'), chars: 3 } } }]
    w.store.write('m', { by: 'master', via: 'tool', op: 'filed', briefs: [{ itemId: 'old', text: 'old' }] }, (p) => applyOps(p, ops, 'master', w.now()).plan)
    await w.settled()
    expect(w.calls).toEqual([])
    expect(w.needs.at(-1)).toBe('Tell the master to start its plan')
    // A change of the master's to it is no way round.
    await w.tool({ changes: [{ op: 'set', id: 'old', thread: { minutes: 9 } }] })
    expect(await w.tool({ changes: [{ op: 'start' }] })).toMatch(/^refused/)
    await w.settled()
    expect(w.calls).toEqual([])
    w.say('start it')
    await w.tool({ changes: [{ op: 'start' }] })
    await w.settled()
    expect(w.calls).toEqual(['Old'])
  })

  it('ends its need when the master drops it', async () => {
    const w = world('ask')
    await w.file([{ title: 'A' }])
    await w.settled()
    await w.tool({ changes: [{ op: 'drop', id: 'a' }] })
    await w.settled()
    expect(w.needs.at(-1)).toBeNull()
  })

  it('that waits for the batch above is not its master\'s to begin', async () => {
    const w = world('starter')
    await w.file([{ title: 'A' }])
    w.say('start it')
    expect(await w.tool({ changes: [{ op: 'start' }] })).toMatch(/^refused: it begins by itself once the batch/)
  })
})

describe('what the master may steer in a plan that begins by itself', () => {
  it('begins a round set to his word, holds and lets go a round and a thread, moves and drops', async () => {
    const w = world()
    await w.file([{ title: 'A', round: 'r1' }, { title: 'B', round: 'r1', after: ['A'] }, { title: 'C', round: 'r2' }, { title: 'D', round: 'r3' }], [{ id: 'r1' }, { id: 'r2', begins: 'press' }, { id: 'r3', begins: 'rest' }])
    await w.tool({ changes: [{ op: 'hold', id: 'b' }, { op: 'hold', id: 'r3' }] })
    await w.settled()
    w.facts.set(w.run('A'), { at: 'rest', status: 'done' })
    await w.settled()
    expect(w.calls).toEqual(['A'])
    expect(w.plans.get('m').view!.threads.find((t) => t.id === 'b')!.waits).toEqual({ held: true })
    expect(await w.tool({ changes: [{ op: 'start', id: 'r2' }] })).toMatch(/started/)
    await w.tool({ changes: [{ op: 'release', id: 'b' }] })
    await w.settled()
    expect(w.calls).toEqual(['A', 'C', 'B'])
    for (const title of ['B', 'C']) w.facts.set(w.run(title), { at: 'rest', status: 'done' })
    await w.settled()
    expect(w.calls).not.toContain('D')
    await w.tool({ changes: [{ op: 'release', id: 'r3' }] })
    await w.settled()
    expect(w.calls.at(-1)).toBe('D')
    expect(await w.tool({ changes: [{ op: 'hold', id: 'd' }] })).toMatch(/refused: "D" has started/)
  })

  it('tries a start that failed once more by its id', async () => {
    const w = world()
    w.refuse = 'refused: no room'
    await w.file([{ title: 'A' }])
    await w.settled()
    expect(w.needs.at(-1)).toMatch(/could not start/)
    w.refuse = null
    await w.tool({ changes: [{ op: 'start', id: 'a' }] })
    await w.settled()
    expect(w.calls).toEqual(['A'])
    expect(w.needs.at(-1)).toBeNull()
  })
})

describe('a plan that will not move by itself', () => {
  const stuck = async (w: ReturnType<typeof world>) => {
    await w.file([{ title: 'A', round: 'r1' }, { title: 'B', round: 'r2' }], [{ id: 'r1' }, { id: 'r2', begins: 'landed' }])
    await w.settled()
  }

  it('waits for a build that ended without landing, tells its master once, and goes on by its start', async () => {
    const w = world()
    await stuck(w)
    w.facts.set(w.run('A'), { at: 'rest', lands: true, status: 'done' })
    await w.settled()
    expect(w.calls).toEqual(['A'])
    expect(w.woke).toHaveLength(1)
    expect(w.woke[0]).toMatch(/^<plan-stuck>[\s\S]*"A" \(a\)[\s\S]*\{op: "start", id: "r2"\}/)
    await w.tool({ changes: [{ op: 'start', id: 'r2' }] })
    await w.settled()
    expect(w.calls).toEqual(['A', 'B'])
    expect(w.woke).toHaveLength(1)
  })

  it('wakes no master for one that was stuck before a restart: the line is read at its next turn', async () => {
    const db = openDb(':memory:')
    const before = world('now', db)
    await stuck(before)
    const id = before.run('A')
    const after = world('now', db)
    after.facts.set(id, { at: 'rest', lands: true, status: 'done' })
    await after.settled()
    expect(after.woke).toEqual([])
    expect(after.told.filter((l) => l.startsWith('<plan-stuck>'))).toHaveLength(1)
  })
})
