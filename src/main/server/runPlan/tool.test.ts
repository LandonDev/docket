import { describe, expect, it } from 'vitest'
import { openDb } from '../db'
import { PlanThreadsArgsSchema, type PlanThreadsArgs } from '@shared/contract-runplan'
import { PLAN_GO_MS, type PlanThread, type RunFact } from '@shared/runPlan'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { RunPlans, RunPlanStore, isRunPlanCall } from './index'
import { readBriefFile } from './tool'

function service(files: Record<string, string> = {}) {
  const clock = { t: 1_000 }
  const started: string[] = []
  const told: string[] = []
  const sessions = new Map<string, RunFact>()
  const refuse = new Map<string, string>()
  const store = new RunPlanStore(openDb(':memory:'), () => ++clock.t)
  const plans = new RunPlans(store, {
    now: () => ++clock.t,
    pickOf: (_m, th) => th.pick ?? { model: 'fable', reasoning: 'high' },
    runFact: (_m, run) => sessions.get(run.sessionId),
    ended: () => false,
    masterHere: () => true,
    names: () => true,
    startedAs: () => null,
    start: async (_m, th: PlanThread, _brief, sessionId) => {
      started.push(th.title)
      sessions.set(sessionId, { at: 'running' })
      return { sessionId, host: 'here' }
    },
    tell: (_m, line) => told.push(line),
    check: (_c, th) => refuse.get(th.title) ?? null,
    readFile: (path, root) => (path.startsWith(root + '/') ? (files[path] ?? null) : null)
  })
  plans.runner.open()
  return { plans, store, started, told, refuse, sessions, clock }
}

const master = { id: 'm', isMaster: true, cwd: '/work' }
const call = (args: unknown): PlanThreadsArgs => PlanThreadsArgsSchema.parse(args)
const settle = () => new Promise((r) => setTimeout(r, 5))

describe('plan_threads, the run plan form', () => {
  it('keeps today\'s form apart: titles alone are the ETA\'s list, not a run plan', () => {
    expect(isRunPlanCall(call({ threads: [{ title: 'A', type: 'planning', minutes: 30, after: ['B'] }] }))).toBe(false)
    expect(isRunPlanCall(call({ threads: [{ title: 'A', brief: 'do A' }] }))).toBe(true)
    expect(isRunPlanCall(call({ changes: [{ op: 'drop', id: 'a' }] }))).toBe(true)
    expect(isRunPlanCall(call({ threads: [] }))).toBe(false)
  })

  it('refuses a thread that is not a master', () => {
    const { plans } = service()
    expect(plans.propose({ ...master, isMaster: false }, call({ threads: [{ title: 'A', brief: 'x' }] }))).toBe('refused: only a master keeps a run plan.')
  })

  it('takes a whole plan with rounds, briefs by text or file, and waits named by title; starts nothing; says to end the turn', async () => {
    const { plans, store, started } = service({ '/work/briefs/b.md': 'brief of B from a file' })
    const said = plans.propose(
      master,
      call({
        rounds: [{ name: 'Looks' }, { name: 'Builds', begins: 'press' }],
        threads: [
          { title: 'Look at A', threadType: 'prototype', brief: 'draw A' },
          { title: 'Build B', round: 'r2', briefPath: 'briefs/b.md', model: 'gpt-6.3-astra', reasoning: 'high', computer: 'mac', after: ['Look at A'] }
        ],
        note: 'looks first'
      })
    )
    expect(said).toMatch(/^noted: run plan rev 1, 2 threads in 2 rounds\./)
    expect(said).toMatch(/- look-at-a: "Look at A" prototype, round 1\n- build-b: "Build B" implementation, round 2, gpt-6.3-astra high, on mac, after look-at-a\nIt waits for his Start\. End your turn/)
    const plan = store.get('m')!
    expect(plan.rounds.map((r) => [r.id, r.name, r.begins])).toEqual([['r1', 'Looks', 'rest'], ['r2', 'Builds', 'press']])
    expect(plan.threads[1]).toMatchObject({ round: 'r2', pick: { model: 'gpt-6.3-astra', reasoning: 'high' }, computer: 'mac', after: ['look-at-a'], by: 'master' })
    expect(store.brief('m', 'build-b')!.text).toBe('brief of B from a file')
    expect(plan.note).toBe('looks first')
    await settle()
    expect(started).toEqual([])
  })

  it('refuses what a start would refuse, at the proposal, and keeps nothing of the call', () => {
    const { plans, store, refuse } = service()
    refuse.set('B', 'refused: no provider serves model "nope".')
    expect(plans.propose(master, call({ threads: [{ title: 'A', brief: 'a' }, { title: 'B', brief: 'b', model: 'nope' }] }))).toBe('refused: "B": no provider serves model "nope".')
    expect(store.get('m')).toBeNull()
  })

  it('refuses a thread with no brief, a wait that names nothing, a brief file it cannot read, and a loop', () => {
    const { plans } = service()
    expect(plans.propose(master, call({ threads: [{ title: 'A', brief: 'a' }, { title: 'B', id: 'b' }] }))).toMatch(/"B": every thread of a run plan needs a brief/)
    expect(plans.propose(master, call({ threads: [{ title: 'A', brief: 'a', after: ['Ghost'] }] }))).toMatch(/waits for "Ghost", which names no thread/)
    expect(plans.propose(master, call({ threads: [{ title: 'A', briefPath: '/nowhere.md' }] }))).toMatch(/cannot be read/)
    expect(plans.propose(master, call({ threads: [{ title: 'A', brief: 'a', after: ['B'] }, { title: 'B', brief: 'b', after: ['A'] }] }))).toMatch(/loop/)
  })

  it('rewrites what has not started when given the whole plan again, keeping ids by title, and leaves started threads be', async () => {
    const { plans, store } = service()
    plans.propose(master, call({ threads: [{ title: 'A', brief: 'a' }, { title: 'B', brief: 'b' }] }))
    plans.start('m', store.get('m')!.rev, { items: ['a'] }, 'window')
    await settle()
    plans.propose(master, call({ basedOn: store.get('m')!.rev, threads: [{ title: 'C', brief: 'c' }, { title: 'B', minutes: 20 }] }))
    const plan = store.get('m')!
    expect(plan.threads.map((t) => [t.id, t.runs.length, t.minutes])).toEqual([['a', 1, undefined], ['c', 0, undefined], ['b', 0, 20]])
    // Named again with other words, a started thread keeps its title and the brief it started on.
    expect(plans.propose(master, call({ threads: [{ title: 'A', brief: 'a new brief', minutes: 9 }, { title: 'B' }, { title: 'C' }] }))).toMatch(/^noted/)
    expect(store.brief('m', 'a')!.text).toBe('a')
    expect(store.get('m')!.threads.find((t) => t.id === 'a')!.minutes).toBeUndefined()
  })

  it('takes changes by id: add, set, move, drop, and rounds', () => {
    const { plans, store } = service()
    plans.propose(master, call({ threads: [{ title: 'A', brief: 'a' }, { title: 'B', brief: 'b' }] }))
    const said = plans.propose(
      master,
      call({
        changes: [
          { op: 'addRound', id: 'later', name: 'Later', begins: 'press' },
          { op: 'add', thread: { title: 'C', brief: 'c', round: 'later', after: ['A'] } },
          { op: 'set', id: 'b', thread: { computer: 'any', brief: 'b, again' } },
          { op: 'move', id: 'a', round: 'later' },
          { op: 'drop', id: 'b' }
        ]
      })
    )
    expect(said).toMatch(/^noted: run plan rev 2/)
    const plan = store.get('m')!
    expect(plan.threads.map((t) => [t.id, t.round, t.after])).toEqual([['c', 'later', ['a']], ['a', 'later', undefined]])
    expect(store.brief('m', 'b')).toBeNull()
    expect(plans.propose(master, call({ changes: [{ op: 'drop', id: 'ghost' }] }))).toMatch(/^refused: "ghost" names no thread/)
  })

  it('refuses a master that has not read his change, and names what he changed', () => {
    const { plans, store } = service()
    plans.propose(master, call({ threads: [{ title: 'A', brief: 'a' }] }))
    store.write('m', { by: 'him', via: 'window', op: 'Renamed "A" to "Mine"', edit: true }, (p) => ({ ...p, threads: p.threads.map((t) => ({ ...t, title: 'Mine' })) }))
    const said = plans.propose(master, call({ changes: [{ op: 'set', id: 'a', thread: { minutes: 5 } }] }))
    expect(said).toBe('refused: he changed the plan after rev 1; it is at rev 2. Read his changes, then call again with basedOn: 2.\n- rev 2: Renamed "A" to "Mine"')
    expect(plans.propose(master, call({ basedOn: 2, changes: [{ op: 'set', id: 'a', thread: { minutes: 5 } }] }))).toMatch(/^noted: run plan rev 3/)
  })

  it('lets nothing the master sends approve, release or set a go', async () => {
    const { plans, store, started } = service()
    // Keys that are not in the tool's shape are stripped before the tool sees them.
    const parsed = call({ threads: [{ title: 'A', brief: 'a', approved: { hash: 'x', at: 1, by: 'him' } }], go: { at: 1, via: 'window' }, hisRev: 9 } as never)
    plans.propose(master, parsed)
    const plan = store.get('m')!
    expect(plan.go).toBeUndefined()
    expect(plan.threads[0].approved).toBeUndefined()
    expect(plan.hisRev).toBeUndefined()
    await settle()
    expect(started).toEqual([])
  })
})

describe('a brief file', () => {
  it('is read only inside the master\'s own folder, links resolved', () => {
    const root = mkdtempSync(join(tmpdir(), 'rp-brief-'))
    const outside = mkdtempSync(join(tmpdir(), 'rp-out-'))
    mkdirSync(join(root, 'briefs'))
    writeFileSync(join(root, 'briefs', 'a.md'), 'brief A')
    writeFileSync(join(outside, 'secret.txt'), 'not yours')
    symlinkSync(join(outside, 'secret.txt'), join(root, 'briefs', 'link.md'))
    symlinkSync(outside, join(root, 'away'))
    expect(readBriefFile(join(root, 'briefs', 'a.md'), root)).toBe('brief A')
    expect(readBriefFile(join(outside, 'secret.txt'), root)).toBeNull()
    expect(readBriefFile(join(root, 'briefs', 'link.md'), root)).toBeNull()
    expect(readBriefFile(join(root, 'away', 'secret.txt'), root)).toBeNull()
    expect(readBriefFile(join(root, '..', basename(outside), 'secret.txt'), root)).toBeNull()
    expect(readBriefFile(join(root, 'briefs'), root)).toBeNull()
    expect(readBriefFile(join(root, 'nothing.md'), root)).toBeNull()
  })

  it('outside his folder is refused at the proposal', () => {
    const { plans } = service({ '/elsewhere/b.md': 'x' })
    expect(plans.propose(master, call({ threads: [{ title: 'A', briefPath: '/elsewhere/b.md' }] }))).toMatch(/cannot be read, or is outside your folder \(\/work\)/)
  })
})

describe('the go he sends with his message (his answer 10)', () => {
  it('kept before a plan, approves and spends itself on the master\'s next proposal, and the host starts it', async () => {
    const { plans, store, started, told } = service()
    expect(plans.go('m', 'window')).toEqual([])
    expect(store.get('m')!.go).toMatchObject({ via: 'window' })
    const said = plans.propose(master, call({ threads: [{ title: 'A', brief: 'a' }, { title: 'B', brief: 'b' }] }))
    expect(said).toMatch(/He said go with his message: the host starts them now/)
    expect(store.get('m')!.go).toBeUndefined()
    await settle()
    expect(started).toEqual(['A', 'B'])
    expect(told[0]).toMatch(/^<plan-started>/)
    expect(store.get('m')!.threads[0].approved).toMatchObject({ by: 'him', via: 'go:window' })
    expect(store.changes('m').map((c) => [c.by, c.via])).toContainEqual(['him', 'go:window'])
    // Spent: the next addition waits for a press.
    plans.propose(master, call({ changes: [{ op: 'add', thread: { title: 'C', brief: 'c' } }] }))
    await settle()
    expect(started).toEqual(['A', 'B'])
  })

  it('with a plan waiting, starts it now as Start all', async () => {
    const { plans, store, started } = service()
    plans.propose(master, call({ threads: [{ title: 'A', brief: 'a' }] }))
    expect(plans.go('m', 'key:k1')).toEqual(['a'])
    await settle()
    expect(started).toEqual(['A'])
    expect(store.get('m')!.go).toBeUndefined()
  })

  it('lapses after an hour: a later proposal waits for his Start, and the log says why', async () => {
    const { plans, store, started, clock } = service()
    plans.go('m', 'window')
    clock.t += PLAN_GO_MS + 1
    const said = plans.propose(master, call({ threads: [{ title: 'A', brief: 'a' }] }))
    expect(said).toMatch(/It waits for his Start/)
    await settle()
    expect(started).toEqual([])
    expect(store.get('m')!.go).toBeUndefined()
    expect(store.changes('m').map((c) => c.op)).toContain('The go he sent lapsed: this proposal waits for his Start')
  })

  it('names the plan he saw: a plan that moved since is refused and nothing starts', async () => {
    const { plans, store, started } = service()
    plans.propose(master, call({ threads: [{ title: 'A', brief: 'a' }] }))
    const seen = store.get('m')!.rev
    plans.propose(master, call({ changes: [{ op: 'add', thread: { title: 'B', brief: 'b' } }] }))
    expect(() => plans.go('m', 'window', seen)).toThrow(/^moved:/)
    await settle()
    expect(started).toEqual([])
    expect(plans.go('m', 'window', store.get('m')!.rev)).toEqual(['a', 'b'])
  })

  it('is taken back by his next message without it', async () => {
    const { plans, store, started } = service()
    plans.go('m', 'window')
    plans.heardHim('m', 'window')
    expect(store.get('m')!.go).toBeUndefined()
    plans.propose(master, call({ threads: [{ title: 'A', brief: 'a' }] }))
    await settle()
    expect(started).toEqual([])
  })
})

describe('the window\'s reads and presses', () => {
  it('reads the plan with its view and the log after a rev, and a brief', () => {
    const { plans } = service()
    expect(plans.get('m')).toEqual({ plan: null, view: null, changes: [] })
    plans.propose(master, call({ threads: [{ title: 'A', brief: 'the brief' }] }))
    const got = plans.get('m')
    expect(got.view).toMatchObject({ state: 'proposed', toApprove: 1, threads: [{ id: 'a', state: 'proposed', pick: { model: 'fable', reasoning: 'high' }, ownPick: false }] })
    expect(got.changes).toHaveLength(1)
    expect(plans.get('m', 1).changes).toEqual([])
    expect(plans.brief('m', 'a')).toMatchObject({ text: 'the brief', by: 'master' })
  })

  it('pushes each change with its state and the presses owed', () => {
    const { plans } = service()
    const heard: unknown[] = []
    plans.onPush((p) => heard.push(p))
    plans.propose(master, call({ threads: [{ title: 'A', brief: 'a' }] }))
    expect(heard).toEqual([{ push: 'run-plan', masterId: 'm', rev: 1, state: 'proposed', toApprove: 1 }])
  })
})
