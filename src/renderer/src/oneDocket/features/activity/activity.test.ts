import { rowStateOf } from '../../../surfaces/threads/master/rowState'
import { boardLayout, type LayoutFacts } from '../../../surfaces/threads/master/useMasterModel'
import { describe, expect, it } from 'vitest'
import type { HeldMaster } from '@shared/mastersRules'
import { briefOfMeta, foldMasterPush, type MastersByHost } from '@shared/mastersMenu'
import type { SessionMeta } from '../../../lib/tcserver/types'
import {
  elapsedAt,
  lineNeedOf,
  ownNeedOf,
  projectActivity,
  selectActivity,
  threadKey,
  type ActivityInput,
  type ThreadRef,
  type ActivitySnapshot
} from './activity'
import { activityRoots, section } from '../sidebar/scope'

const now = 1_000_000
const host = {
  environmentId: 'local',
  host: 'mac',
  state: 'online',
  name: 'Desktop',
  asOf: now
} as const
const ref = (sessionId: string): ThreadRef => ({ host: 'mac', sessionId })
const meta = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({
    id,
    title: id,
    environmentId: 'local',
    status: 'running',
    busySince: now - 100,
    provider: 'codex',
    model: 'astra',
    reasoning: 'high',
    threadType: 'implementation',
    updatedAt: now,
    readAt: 2,
    ...extra
  }) as SessionMeta
const snapshot = (metas: SessionMeta[], extra: Partial<ActivityInput> = {}): ActivitySnapshot => {
  const input: ActivityInput = {
    hosts: [host],
    metas,
    projects: [],
    briefs: new Map(),
    summaries: new Map(),
    digests: new Map(),
    ...extra
  }
  return { version: 1 as const, revision: 1, hosts: input.hosts, rows: projectActivity(input, now) }
}

describe('activity rows', () => {
  it("makes a sign-in waiting on his card the thread's need, with its words, and lets it go when the ask ends", () => {
    const settled = new WeakMap()
    const idle = meta('t', { status: 'idle', busySince: undefined })
    const input: ActivityInput = { hosts: [host], metas: [idle], projects: [], briefs: new Map(), summaries: new Map(), digests: new Map() }
    const quiet = projectActivity(input, now, settled)[0]!
    expect(quiet.needsYou).toBe(false)
    // even a settled row, kept from before, takes the ask
    const asked = projectActivity({ ...input, signIns: new Set(['t']) }, now, settled)[0]!
    expect(asked).toMatchObject({ needsYou: true, actionPending: true, askNeed: 'Sign-in waits' })
    const after = projectActivity({ ...input, signIns: new Set() }, now, settled)[0]!
    expect(after.needsYou).toBe(false)
    expect(after.askNeed).toBeUndefined()
  })

  it("makes an act on a server that waits for his press its thread's need, which only his answer ends", () => {
    const settled = new WeakMap()
    const run = (serverAsks?: true) =>
      projectActivity({ hosts: [host], metas: [meta('t', { status: 'idle', busySince: undefined, serverAsks, agentAsks: serverAsks })], projects: [], briefs: new Map(), summaries: new Map(), digests: new Map() }, now, settled)[0]!
    expect(run(true)).toMatchObject({ needsYou: true, actionPending: true, askNeed: 'Asks to use a server', serverAsks: true, clear: [{ ref: ref('t'), kept: 'server' }] })
    const after = run()
    expect(after.needsYou).toBe(false)
    expect(after.askNeed).toBeUndefined()
  })

  it("uses each thread's identity on one computer and leaves missing task counts unknown", () => {
    const { rows } = snapshot([
      meta('a'),
      meta('b', {
        provider: 'claude',
        model: 'opus',
        threadType: 'planning',
        reasoning: 'medium',
        tasks: { done: 2, total: 7, current: 'Check the data' },
        statusDetail: 'Reading the report'
      })
    ])
    expect(rows[0]).toMatchObject({
      ref: ref('a'),
      model: 'astra',
      provider: 'codex',
      reasoning: 'high',
      threadType: 'implementation',
      total: null,
      done: null,
      forecast: null,
      estimatedPercent: null,
      activeSince: now - 100,
      activeElapsed: null
    })
    expect(elapsedAt(rows[0], now)).toBe(100)
    expect(rows[1]).toMatchObject({
      ref: ref('b'),
      model: 'opus',
      provider: 'claude',
      reasoning: 'medium',
      threadType: 'planning',
      total: 7,
      done: 2,
      currentTask: 'Check the data',
      latestStep: 'Reading the report',
      estimatedPercent: null
    })
  })

  it('keeps measured completion separate from a finishing forecast, caps it and expires it', () => {
    const time = {
      at: now + 1000,
      low: now,
      high: now + 2000,
      asOf: now,
      finishing: true,
      progress: { worked: 700, total: 1000, rate: 1 }
    }
    const s = snapshot([meta('a', { tasks: { done: 4, total: 4 } })], {
      summaries: new Map([
        [
          threadKey(ref('a')),
          {
            sessionId: 'a',
            phase: 'finishing',
            run: now - 100,
            time,
            latestStep: 'Checking the result'
          }
        ]
      ])
    })
    expect(s.rows[0]).toMatchObject({
      phase: 'finishing',
      done: 4,
      total: 4,
      estimatedPercent: 70,
      latestStep: 'Checking the result'
    })
    const later = selectActivity(s, {}, now + 500)[0]
    expect(later).toMatchObject({ estimatedPercent: 99, activeSince: now - 100 })
    expect(elapsedAt(later, now + 500)).toBe(600)
    expect(selectActivity(s, {}, now + 300_000)[0]).toMatchObject({
      estimatedPercent: null,
      forecast: null
    })
  })

  describe('threads at work', () => {
    const atWork = (m: SessionMeta, extra: Partial<ActivityInput> = {}) => snapshot([m], extra).rows[0].atWork

    it('counts a thread starting, running or watching, and one at rest over a landing or live subagents', () => {
      for (const status of ['starting', 'running', 'watching'] as const) expect(atWork(meta('t', { status }))).toBe(1)
      expect(atWork(meta('t', { status: 'idle', treeHasLiveWork: true }))).toBe(1)
      expect(atWork(meta('t', { status: 'done', landing: true } as Partial<SessionMeta>))).toBe(1)
    })

    it('counts none queued, done, failed, stopped, paused, at rest or waiting on him, and never a subagent', () => {
      for (const status of ['queued', 'done', 'error', 'stopped', 'paused', 'idle', 'waiting'] as const)
        expect(atWork(meta('t', { status }))).toBe(0)
      const rows = snapshot([meta('t'), meta('agent', { parentId: 't' })]).rows
      expect(rows.map((r) => r.atWork)).toEqual([1, 0])
    })

    it('adds a master only for its own turn, and its far batch from the brief, each thread once', () => {
      const far = (id: string, status: string) => ({ host: 'box', id, status, title: id })
      const brief = {
        id: 'm',
        needs: [],
        threads: [far('a', 'running'), far('a', 'running'), far('q', 'queued'), far('w', 'watching'), far('d', 'done'), far('e', 'error'), far('p', 'paused'), far('h', 'waiting'), far('here', 'running')]
      } as unknown as HeldMaster
      const briefs = new Map([[threadKey(ref('m')), brief]])
      const rows = (status: SessionMeta['status']) =>
        snapshot([meta('m', { isMaster: true, status }), meta('here', { masterId: 'm' })], { briefs }).rows
      // Resting: the two far threads working, never the queued one. The one with a row here counts on its own row.
      expect(rows('idle').map((r) => r.atWork)).toEqual([2, 1])
      expect(rows('watching')[0].atWork).toBe(2)
      expect(rows('running')[0].atWork).toBe(3)
    })

    it('counts a far sub-master by its own turn and its batch a level down', () => {
      const far = (id: string, status: string) => ({ host: 'box', id, status, title: id })
      const top = { id: 'm', needs: [], threads: [far('sub', 'watching'), far('a', 'running')] } as unknown as HeldMaster
      const sub = { id: 'sub', parent: 'm', needs: [], threads: [far('x', 'running'), far('y', 'starting'), far('z', 'done')] } as unknown as HeldMaster
      const briefs = new Map([
        [threadKey(ref('m')), top],
        [threadKey({ host: 'box', sessionId: 'sub' }), sub]
      ])
      expect(atWork(meta('m', { isMaster: true, status: 'idle' }), { briefs })).toBe(3)
      top.threads[0].status = 'running'
      expect(atWork(meta('m', { isMaster: true, status: 'idle' }), { briefs })).toBe(4)
    })
  })

  it('keeps a remote job under its master once, then resolves its native project and descendants', () => {
    const master = meta('m', { isMaster: true, scope: 'work', workspaceId: 'job' })
    const pointer = { host: 'box', id: 'b', status: 'waiting', title: 'Build' }
    const brief = {
      id: 'm',
      status: 'running',
      needs: [],
      threads: [pointer, pointer],
      line: 'Checking results'
    } as HeldMaster
    const extra = {
      briefs: new Map([[threadKey(ref('m')), brief]]),
      hosts: [host, { ...host, host: 'box', environmentId: 'box' }]
    }
    const before = snapshot([master], extra)
    expect(before.rows).toHaveLength(1)
    expect(before.rows[0].pendingChildren).toHaveLength(1)
    const linkFrom = { host: 'mac', workspaceId: 'job', by: 'thread' } as const
    const child = meta('b', {
      environmentId: 'box',
      projectId: 'p',
      masterId: 'm',
      startedBy: 'm',
      linkFrom,
      status: 'waiting'
    })
    const sub = meta('c', { environmentId: 'box', parentId: 'b', threadType: null })
    const s = snapshot([master, child, sub, meta('hidden', { archived: true })], {
      ...extra,
      projects: [
        { id: 'p', environmentId: 'local', workspaceId: 'other' },
        { id: 'p', environmentId: 'box', workspaceId: 'repo' }
      ] as ActivityInput['projects']
    })
    expect(s.rows[0]).toMatchObject({ pendingChildren: [], needsYou: true, latestStep: brief.line })
    expect(s.rows[1]).toMatchObject({
      master: ref('m'),
      starter: ref('m'),
      housed: true,
      readAt: 2,
      needsYou: true,
      linkFrom
    })
    expect(s.rows[2]).toMatchObject({
      master: ref('m'),
      parent: { host: 'box', sessionId: 'b' },
      housed: true
    })
    expect(selectActivity(s, { rootsOnly: true }, now).map((r) => r.title)).toEqual(['m'])
    expect(selectActivity(s, { workspace: linkFrom }, now)).toHaveLength(3)
    expect(
      selectActivity(s, { project: { host: 'box', workspaceId: 'repo', projectId: 'p' } }, now)
    ).toHaveLength(2)
    expect(selectActivity(s, { host: 'mac' }, now)).toHaveLength(1)
  })

  it("carries the host's unreported fact onto a batch thread's row, and adds none of its own", () => {
    const { rows } = snapshot([
      meta('m', { isMaster: true, status: 'idle' }),
      meta('told', { masterId: 'm', status: 'idle' }),
      meta('untold', { masterId: 'm', status: 'idle', unreported: true })
    ])
    const of = (id: string) => rows.find((r) => r.ref.sessionId === id)
    expect(of('untold')).toMatchObject({ housed: true, unreported: true })
    expect(of('told')).toMatchObject({ housed: true })
    expect(of('told')?.unreported).toBeUndefined()
    expect(of('m')?.unreported).toBeUndefined()
  })

  it('keeps a running row the same row as time passes, so its time alone moves', () => {
    const s = snapshot([meta('a')])
    const [first] = selectActivity(s, {}, now)
    const [later] = selectActivity(s, {}, now + 5000)
    expect(later).toBe(first)
    expect([elapsedAt(first, now), elapsedAt(first, now + 5000)]).toEqual([100, 5100])
    // A clock ahead of the host's start never reads below zero.
    expect(elapsedAt(first, now - 1000)).toBe(0)
  })

  it('freezes clocks and distinguishes a known wait from a stalled item', () => {
    const s = snapshot(
      [
        meta('a', { status: 'paused', frozenActiveElapsed: 30, treeFrozenActiveElapsed: 50 }),
        meta('b', { status: 'watching', busyWith: { line: 'Running tests', quietSince: now - 5 } }),
        meta('c', { status: 'watching', busyWith: { line: 'Sleeping', until: now + 600_000 } }),
        meta('d', { status: 'queued', after: 'b' })
      ],
      { hosts: [{ ...host, state: 'offline' }] }
    )
    const rows = selectActivity(s, {}, now + 5000)
    expect(rows[0].activeElapsed).toBe(50)
    expect(rows[1]).toMatchObject({ activeElapsed: 100, stalled: true })
    expect(rows[2].stalled).toBe(false)
    expect(rows[3].wait).toEqual({ kind: 'sibling', sessionId: 'b' })
  })
})

it('retains unresolved source IDs without promoting an orphaned subagent to a global root', () => {
  const s = snapshot([
    meta('agent', {
      parentId: 'gone',
      projectId: 'unloaded',
      startedBy: 'unknown',
      threadType: null
    })
  ])
  expect(s.rows[0]).toMatchObject({
    parentId: 'gone',
    parent: null,
    projectId: 'unloaded',
    project: null,
    starter: null,
    startedBy: 'unknown'
  })
  expect(selectActivity(s, { rootsOnly: true }, now)).toEqual([])
})

it('attributes a subagent question to its root and keeps the paused clock when only the pause stamp exists', () => {
  const s = snapshot([
    meta('root', { status: 'paused', pausedAt: now - 20 }),
    meta('sub', { parentId: 'root', status: 'waiting' })
  ])
  expect(selectActivity(s, { rootsOnly: true, needsYou: true }, now + 500)).toMatchObject([
    { title: 'root', activeElapsed: 80 }
  ])
})

it("says what a thread's agents wait on him for, by parent alone, and leaves a thread's own wait to itself", () => {
  const { rows } = snapshot([
    meta('root'),
    meta('kid', { parentId: 'root' }),
    meta('asker', { parentId: 'kid', status: 'waiting', statusDetail: 'awaiting answer' }),
    meta('master', { isMaster: true }),
    meta('member', { masterId: 'master', status: 'waiting', statusDetail: 'awaiting approval' }),
    meta('own', { status: 'waiting', statusDetail: 'awaiting approval' }),
    meta('under', { parentId: 'own', status: 'waiting' })
  ])
  const said = Object.fromEntries(rows.map((r) => [r.title, r.askNeed]))
  expect(said).toEqual({
    root: 'An agent has a question',
    kid: 'An agent has a question',
    asker: undefined,
    master: undefined,
    member: undefined,
    own: undefined,
    under: undefined
  })
  expect(rows.find((r) => r.title === 'root')).toMatchObject({ needsYou: true, actionPending: true })
  const two = snapshot([
    meta('root'),
    meta('a', { parentId: 'root', status: 'waiting', statusDetail: 'awaiting approval' }),
    meta('b', { parentId: 'root', status: 'waiting' })
  ])
  expect(two.rows[0].askNeed).toBe('2 agents are waiting')
  expect(snapshot([meta('root'), meta('a', { parentId: 'root' })]).rows[0].askNeed).toBeUndefined()
})

it('retains the host approval detail when the list has no live request', () => {
  const { rows } = snapshot([meta('request', { status: 'waiting', statusDetail: 'Approve Bash' })])
  expect(rows[0].latestStep).toBe('Approve Bash')
})

it('reads the project label only from the matching computer', () => {
  const { rows } = snapshot([meta('session', { projectId: 'project' })], {
    projects: [
      { id: 'project', environmentId: 'far', name: 'Other', workspaceId: 'other' },
      { id: 'project', environmentId: 'local', name: 'Site', workspaceId: 'site' }
    ] as ActivityInput['projects']
  })
  expect(rows[0]).toMatchObject({ projectName: 'Site', workspace: { host: 'mac', workspaceId: 'site' } })
})

it('says when a thread is filed under a LifeOS project, and a settled row follows the project', () => {
  const settled = new WeakMap<SessionMeta, ActivityRow>()
  const session = meta('session', { projectId: 'project', status: 'done' })
  const read = (lifeosProjectId?: string) => {
    const projects = [{ id: 'project', environmentId: 'local', name: 'Autumn list', workspaceId: 'job', lifeosProjectId }]
    const input = { hosts: [host], metas: [session], projects, briefs: new Map(), summaries: new Map(), digests: new Map() }
    const [row] = projectActivity(input as unknown as ActivityInput, now, settled)
    settled.set(session, row)
    return row
  }
  expect(read().lifeosProject).toBeUndefined()
  expect(read('lifeos-1')).toMatchObject({ projectName: 'Autumn list', lifeosProject: true })
  expect(read().lifeosProject).toBeUndefined()
})

it('drops a stopped child when its batch lands it or finishes, keeping a new question', () => {
  const master = meta('m', { isMaster: true })
  const child = meta('c', { status: 'stopped', masterId: 'm' })
  const needs = (patch: Partial<HeldMaster>, row = child) => snapshot([master, row], {
    briefs: new Map([[threadKey(ref('m')), { needs: [], threads: [], ...patch } as HeldMaster]])
  }).rows[1].needsYou
  expect(needs({})).toBe(true)
  expect(needs({ landedAt: { c: now } })).toBe(false)
  expect(needs({ landedAt: { c: now } }, { ...child, updatedAt: now + 1 })).toBe(true)
  expect(needs({ landed: { titles: [], count: 0, at: now } })).toBe(false)
  expect(needs({ landedAt: { c: now } }, { ...child, status: 'waiting' })).toBe(true)
})

it.each([
  ['a failure, open', { status: 'error' }, {}, true, 'Failed'],
  ['a failure its landing ended', { status: 'error' }, { landed: ['c'], landedAt: { c: now } }, false, 'Landed'],
  ['a failure after its landing', { status: 'error', updatedAt: now + 1 }, { landed: ['c'], landedAt: { c: now } }, true, 'Failed'],
  ['a stop its landing ended', { status: 'stopped' }, { landed: ['c'], landedAt: { c: now } }, false, 'Landed'],
  ['a stop the batch finished past', { status: 'stopped' }, { finishedAt: now }, false, 'Not landed'],
  ['a turn left to continue that its landing ended', { status: 'idle', treeCanContinue: true }, { landed: ['c'], landedAt: { c: now } }, false, 'Landed']
] as [string, Partial<SessionMeta>, LayoutFacts, boolean, string][])('%s: the board, the run plan and the row here agree', (_name, patch, facts, needs, word) => {
  const child = meta('c', { masterId: 'm', threadType: 'implementation', ...patch })
  const board = boardLayout('m', [child], () => child, [], [], undefined, () => true, () => false, facts).rows[0].group
  expect(board).toBe(needs ? 'needs' : 'landed')
  expect(rowStateOf(child, undefined, facts)).toMatchObject({ group: board, word })
  const brief = { needs: [], threads: [], landedAt: facts.landedAt, ...(facts.finishedAt ? { landed: { titles: [], count: 0, at: facts.finishedAt } } : {}) } as unknown as HeldMaster
  expect(snapshot([meta('m', { isMaster: true }), child], { briefs: new Map([[threadKey(ref('m')), brief]]) }).rows[1].needsYou).toBe(needs)
})

it('drops the pending action with a resolved blocker but keeps a later failure', () => {
  const master = meta('m', { isMaster: true })
  const blocked = { id: 'c', title: 'Test', why: 'errored' }
  const brief = { needs: [], threads: [], blocked, landedAt: { c: now } } as unknown as HeldMaster
  const row = (updatedAt: number) => snapshot([master, meta('c', { masterId: 'm', status: 'error', updatedAt })], {
    briefs: new Map([[threadKey(ref('m')), brief]])
  }).rows[1]
  expect(row(now - 1)).toMatchObject({ needsYou: false, actionPending: false })
  expect(row(now + 1)).toMatchObject({ needsYou: true, actionPending: true })
})

describe('a master at rest over a batch at work reads running', () => {
  const master = (status: SessionMeta['status']) => meta('m', { isMaster: true, status, busySince: undefined })
  // The brief as the main process folds it from the session pushes: the one source of a batch at work.
  const folded = (metas: SessionMeta[]) => {
    const hosts: MastersByHost = new Map([['mac', new Map([['m', briefOfMeta(metas[0])]])]])
    for (const session of metas.slice(1)) foldMasterPush(hosts, 'mac', { push: 'session', session }, 0)
    return new Map([[threadKey(ref('m')), hosts.get('mac')!.get('m')!]])
  }
  const shown = (metas: SessionMeta[], briefs = folded(metas)) =>
    snapshot(metas, { briefs }).rows.find((r) => r.ref.sessionId === 'm')!.status
  const kid = (status: SessionMeta['status'], extra: Partial<SessionMeta> = {}) => meta('c', { masterId: 'm', status, ...extra })

  it.each([
    ['starting', 'running'],
    ['running', 'running'],
    ['watching', 'running'],
    ['queued', 'running'],
    ['waiting', 'watching'],
    ['error', 'watching'],
    ['paused', 'watching'],
    ['idle', 'watching'],
    ['done', 'watching']
  ] as const)('watching over a %s thread of its own host reads %s', (status, word) => {
    expect(shown([master('watching'), kid(status)])).toBe(word)
  })

  it('an archived thread is not its batch, and the master falls back when the last one finishes', () => {
    expect(shown([master('watching'), kid('running', { archived: true })])).toBe('watching')
    expect(shown([master('idle'), kid('running')])).toBe('running')
    expect(shown([master('idle'), kid('idle')])).toBe('idle')
  })

  it('an idle thread over live subagents or its own landing is still at work', () => {
    expect(shown([master('watching'), kid('idle', { treeHasLiveWork: true })])).toBe('running')
    expect(shown([master('watching'), kid('done', { landing: true })])).toBe('running')
  })

  it('reads the brief for threads on other hosts, and a sub-master’s live threads at depth two', () => {
    const brief = (id: string, threads: HeldMaster['threads'], parent?: string) => ({ id, parent, needs: [], threads }) as unknown as HeldMaster
    const far = new Map([[threadKey(ref('m')), brief('m', [{ id: 'f', title: 'Far', status: 'running', host: 'pc' }])]])
    expect(shown([master('watching')], far)).toBe('running')
    const deep = new Map([
      [threadKey(ref('m')), brief('m', [])],
      [threadKey(ref('s1')), brief('s1', [], 'm')],
      [threadKey(ref('s2')), brief('s2', [{ id: 'g', title: 'Leaf', status: 'queued', host: 'box' }], 's1')]
    ])
    expect(shown([master('watching')], deep)).toBe('running')
    deep.set(threadKey(ref('s2')), brief('s2', [], 's1'))
    expect(shown([master('watching')], deep)).toBe('watching')
  })

  it('the side column files it under Running with only a queued thread left', () => {
    const metas = [master('watching'), kid('queued')]
    const roots = activityRoots(undefined, snapshot(metas, { briefs: folded(metas) }), undefined, {}, 0)
    expect(section(roots.get(JSON.stringify(['mac', 'm']))!)).toBe('Running')
  })

  it('its own turn says itself', () => {
    expect(shown([master('waiting'), kid('running')])).toBe('waiting')
    expect(shown([master('paused'), kid('running')])).toBe('paused')
  })
})

describe("a thread's own need, on its row and on its open line", () => {
  const at = now - 5
  const kinds: [string, Partial<SessionMeta>, ReturnType<typeof lineNeedOf>][] = [
    ['a question', { status: 'waiting' }, 'asks'],
    ['a failed turn', { status: 'error' }, 'failed'],
    ['a stop', { status: 'stopped' }, 'stopped'],
    ['a question he cleared', { status: 'waiting', clearedNeed: { at, own: 'waiting' } }, null],
    ['a failure he cleared', { status: 'error', clearedNeed: { at, own: 'error' } }, null],
    ['a stop he cleared', { status: 'stopped', clearedNeed: { at, own: 'stopped' } }, null],
    ['a failure after a cleared question', { status: 'error', clearedNeed: { at, own: 'waiting' } }, 'failed'],
    ['a stop on a usage limit', { status: 'error', failure: { kind: 'rate_limited' } as SessionMeta['failure'] }, null],
    ['a turn at work', { status: 'running' }, null],
    ['a thread at rest', { status: 'idle', busySince: undefined }, null],
    ['a queued thread', { status: 'queued', busySince: undefined }, null]
  ]

  it.each(kinds)('says %s the same in both places', (_name, extra, line) => {
    const m = meta('t', extra)
    const row = snapshot([m]).rows[0]!
    expect(lineNeedOf(m)).toBe(line)
    expect(row.needsYou).toBe(line !== null)
    // The row's Clear names the status the line names.
    expect(row.clear).toEqual(line ? [{ ref: ref('t'), own: m.status }] : undefined)
  })

  it('gives the line the record alone: what only a batch or a digest knows stays the row\'s', () => {
    const idle = meta('t', { status: 'idle', busySince: undefined })
    expect(ownNeedOf(idle, { blocked: true })).toBe(true)
    expect(ownNeedOf(idle, { showing: true })).toBe(true)
    expect(lineNeedOf(idle)).toBeNull()
    const failed = meta('t', { status: 'error' })
    expect(ownNeedOf(failed, { resolved: true })).toBe(false)
    expect(ownNeedOf(failed, { wait: 'limit' })).toBe(false)
    expect(lineNeedOf(failed)).toBe('failed')
  })
})

describe('a need he cleared by hand', () => {
  const at = now - 5
  const rowOf = (s: ActivitySnapshot, id: string) => s.rows.find((r) => r.ref.sessionId === id)!
  const sectionOf = (s: ActivitySnapshot, id: string) => section(activityRoots(undefined, s, undefined, {}, 0).get(JSON.stringify(['mac', id]))!)

  it('leaves the row waiting, quiet and without a clear target, and a new status shows the need again', () => {
    const asking = snapshot([meta('t', { status: 'waiting' })])
    const open = rowOf(asking, 't')
    expect(sectionOf(asking, 't')).toBe('Needs you')
    expect(open).toMatchObject({ needsYou: true, clear: [{ ref: ref('t'), own: 'waiting' }] })
    expect(open.needCleared).toBeUndefined()
    const quiet = snapshot([meta('t', { status: 'waiting', clearedNeed: { at, own: 'waiting' } })])
    const cleared = rowOf(quiet, 't')
    expect(cleared).toMatchObject({ status: 'waiting', needsYou: false, needCleared: true, actionPending: false })
    expect(cleared.clear).toBeUndefined()
    expect(sectionOf(quiet, 't')).toBe('Waiting')
    // The host drops `own` when the status moves; a record left for another status hides nothing.
    const failed = rowOf(snapshot([meta('t', { status: 'error', clearedNeed: { at, own: 'waiting' } })]), 't')
    expect(failed).toMatchObject({ needsYou: true, clear: [{ ref: ref('t'), own: 'error' }] })
    expect(failed.needCleared).toBeUndefined()
  })

  it('clears a failure and a stop the same way, and they read under Waiting', () => {
    for (const status of ['error', 'stopped'] as const) {
      const s = snapshot([meta('t', { status, clearedNeed: { at, own: status } })])
      expect(rowOf(s, 't')).toMatchObject({ status, needsYou: false, needCleared: true })
      expect(sectionOf(s, 't')).toBe('Waiting')
    }
  })

  it("names an asking agent as its parent's clear target, and a cleared agent asks nothing above it", () => {
    const asking = snapshot([meta('root'), meta('kid', { parentId: 'root' }), meta('asker', { parentId: 'kid', status: 'waiting' })])
    expect(rowOf(asking, 'root')).toMatchObject({ needsYou: true, clear: [{ ref: ref('asker'), own: 'waiting' }] })
    expect(rowOf(asking, 'kid').clear).toEqual([{ ref: ref('asker'), own: 'waiting' }])
    const cleared = snapshot([
      meta('root'),
      meta('kid', { parentId: 'root' }),
      meta('asker', { parentId: 'kid', status: 'waiting', clearedNeed: { at, own: 'waiting' } })
    ])
    expect(cleared.rows.map((r) => [r.title, r.needsYou, r.askNeed, r.clear])).toEqual([
      ['root', false, undefined, undefined],
      ['kid', false, undefined, undefined],
      ['asker', false, undefined, undefined]
    ])
    expect(rowOf(cleared, 'asker').needCleared).toBe(true)
    // One of two cleared: the other still asks.
    const one = snapshot([
      meta('root'),
      meta('a', { parentId: 'root', status: 'waiting', clearedNeed: { at, own: 'waiting' } }),
      meta('b', { parentId: 'root', status: 'waiting' })
    ])
    expect(rowOf(one, 'root')).toMatchObject({ needsYou: true, askNeed: 'An agent is waiting', clear: [{ ref: ref('b'), own: 'waiting' }] })
  })

  it('carries the sends he cleared to the row that wrote them', () => {
    const row = rowOf(snapshot([meta('t', { status: 'idle', clearedNeed: { at, sends: ['host:h1'] } })]), 't')
    expect(row.clearedSends).toEqual(['host:h1'])
    expect(row.needCleared).toBeUndefined()
  })

  describe('on a master', () => {
    const briefs = (metas: SessionMeta[]) => {
      const hosts: MastersByHost = new Map([['mac', new Map([['m', briefOfMeta(metas[0])]])]])
      for (const session of metas.slice(1)) foldMasterPush(hosts, 'mac', { push: 'session', session }, 0)
      return new Map([[threadKey(ref('m')), hosts.get('mac')!.get('m')!]])
    }
    const master = (extra: Partial<SessionMeta> = {}) => meta('m', { isMaster: true, status: 'watching', busySince: undefined, ...extra })
    const shown = (metas: SessionMeta[]) => rowOf(snapshot(metas, { briefs: briefs(metas) }), 'm')

    it("counts a batch thread's question until he clears it on that thread", () => {
      const asks = shown([master(), meta('c', { masterId: 'm', status: 'waiting' })])
      expect(asks).toMatchObject({ needsYou: true, clear: [{ ref: ref('c'), own: 'waiting' }] })
      const cleared = shown([master(), meta('c', { masterId: 'm', status: 'waiting', clearedNeed: { at, own: 'waiting' } })])
      expect(cleared).toMatchObject({ needsYou: false, clearedOfMaster: { ask: false, threads: ['c'] } })
      expect(cleared.clear).toBeUndefined()
    })

    it('keeps the need while another batch thread still asks', () => {
      const row = shown([
        master(),
        meta('c', { masterId: 'm', status: 'waiting', clearedNeed: { at, own: 'waiting' } }),
        meta('d', { masterId: 'm', status: 'waiting' })
      ])
      expect(row).toMatchObject({ needsYou: true, clear: [{ ref: ref('d'), own: 'waiting' }], clearedOfMaster: { threads: ['c'] } })
    })

    it('clears its own question', () => {
      const own = shown([master({ status: 'waiting', clearedNeed: { at, own: 'waiting' } })])
      expect(own).toMatchObject({ needsYou: false, needCleared: true, clearedOfMaster: { ask: true } })
    })

    it('clears its own failed turn with the same record, until its status moves', () => {
      const failure = { summary: 'The harness died', at: now - 9 } as SessionMeta['failure']
      const failed = shown([master({ status: 'error', failure })])
      expect(failed).toMatchObject({ needsYou: true, clear: [{ ref: ref('m'), own: 'error' }] })
      const cleared = shown([master({ status: 'error', failure, clearedNeed: { at, own: 'error' } })])
      expect(cleared).toMatchObject({ needsYou: false, needCleared: true, clearedOfMaster: { failure: true } })
      expect(cleared.clear).toBeUndefined()
      // A record of another status is none: the host drops `own` when the status moves, and a stale one clears nothing.
      const stale = shown([master({ status: 'error', failure, clearedNeed: { at, own: 'waiting' } })])
      expect(stale.needsYou).toBe(true)
    })

    it('keeps a batch thread that asks after he cleared the failed turn', () => {
      const failure = { summary: 'The harness died', at: now - 9 } as SessionMeta['failure']
      const row = shown([master({ status: 'error', failure, clearedNeed: { at, own: 'error' } }), meta('c', { masterId: 'm', status: 'waiting' })])
      expect(row).toMatchObject({ needsYou: true, clear: [{ ref: ref('c'), own: 'waiting' }] })
    })
  })

  describe('settled cache', () => {
    it('reuses settled batch child and subagent rows across ticks and invalidates when blocked or parent changes', () => {
      const settled = new WeakMap()
      const m = meta('m', { isMaster: true, status: 'watching', busySince: undefined })
      const child = meta('c', { masterId: 'm', status: 'done', busySince: now - 5_000, frozenActiveElapsed: 4_000 })
      const sub = meta('s', { parentId: 'c', status: 'idle', busySince: undefined })
      const live = meta('live', { status: 'running', busySince: now - 50 })
      const base: ActivityInput = {
        hosts: [host],
        metas: [m, child, sub, live],
        projects: [],
        briefs: new Map(),
        summaries: new Map(),
        digests: new Map()
      }
      const first = projectActivity(base, now, settled)
      const second = projectActivity(
        { ...base, metas: [m, child, sub, meta('live', { status: 'running', busySince: now - 50, updatedAt: now + 500 })] },
        now + 500,
        settled
      )
      expect(second[1]).toBe(first[1])
      expect(second[2]).toBe(first[2])
      expect(second[1]!.master).toEqual(ref('m'))
      expect(second[2]!.parent).toEqual(ref('c'))
      expect(second[2]!.master).toEqual(ref('m'))

      // Marking the batch child as blocking the master invalidates its cached row.
      const blockedBrief: HeldMaster = {
        ...briefOfMeta(m),
        blocked: { id: 'c', host: 'mac', why: 'needs review', since: now + 1000 }
      }
      const blocked = projectActivity(
        { ...base, briefs: new Map([[threadKey(ref('m')), blockedBrief]]) },
        now + 1000,
        settled
      )
      expect(blocked[1]).not.toBe(first[1])
      expect(blocked[1]!.needsYou).toBe(true)
      expect(blocked[2]).toBe(first[2])

      // Removing the parent invalidates the subagent's cached row (its parent/master relation changed).
      const orphaned = projectActivity({ ...base, metas: [m, sub] }, now + 1500, settled)
      expect(orphaned[1]).not.toBe(first[2])
      expect(orphaned[1]!.parent).toBeNull()
    })
  })
})
