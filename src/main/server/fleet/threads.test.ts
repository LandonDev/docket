import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FLEET_LIST_MAX, type CrossHostCaller, type FleetAnswer, type FleetArgs, type FleetReadArgs, type FleetReader } from '@shared/contract-crosshost'
import type { WorkspaceMeta, ProjectMeta } from '@shared/domain'
import type { SessionMeta } from '@shared/events'
import type { ScopeFacts } from '../work/scope'
import type { HostKind } from '@shared/computerKind'
import { KeptJobs, setReadGate, type ReadGate } from './keptJobs'
import { FleetThreads, boundBoxOf, fleetSees, mayRead, type FleetDeps, type FleetPeer } from './threads'

const ws = (id: string, extra: Partial<WorkspaceMeta> = {}): WorkspaceMeta => ({ id, name: id, path: `/w/${id}`, createdAt: 0, ...extra }) as WorkspaceMeta
const WORKSPACES = [ws('code', { linkId: 'wl_code' }), ws('purdue', { kind: 'work', sector: 'purdue' }), ws('hypixel', { kind: 'work', sector: 'hypixel' })]
const PROJECTS: ProjectMeta[] = [{ id: 'p1', workspaceId: 'code', name: 'docket', linkId: 'pl_docket' } as ProjectMeta]

let at = 1000
const thread = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, title: `title ${id}`, threadType: 'implementation', status: 'idle', provider: 'claude', model: 'claude-opus-5-5', updatedAt: at++, permission: 'default', parentId: null, archived: false, ...extra }) as unknown as SessionMeta

const CODE = thread('code1', { projectId: 'p1' })
const OTHER = thread('code2', { projectId: null })
const PURDUE = thread('work-purdue', { scope: 'work', workspaceId: 'purdue' } as Partial<SessionMeta>)
const HYPIXEL = thread('work-hypixel', { scope: 'work', workspaceId: 'hypixel' } as Partial<SessionMeta>)
const SUB = thread('sub', { parentId: 'code1', projectId: 'p1' })
const ALL = [CODE, OTHER, PURDUE, HYPIXEL, SUB]

const facts: ScopeFacts = {
  workspaces: () => WORKSPACES,
  project: (id) => PROJECTS.find((p) => p.id === id) ?? null,
  session: (id) => ALL.find((s) => s.id === id) ?? null,
  links: () => [],
  host: 'env_box'
}

// Purdue keeps its threads to itself, as it starts; Hypixel keeps nothing.
const gate: ReadGate = { keeps: async (j) => j.sector === 'purdue', keptNow: (j) => j.sector === 'purdue', mailChat: (id) => id === 'mail', lineKept: () => null }
beforeAll(() => setReadGate(gate))
afterAll(() => setReadGate(null))

const codeReader: FleetReader = { host: 'env_mac', kind: 'own', scope: 'code', fenced: false, routine: false }
const purdueReader: FleetReader = { host: 'env_mac', kind: 'own', scope: 'work', fenced: true, sector: 'purdue', routine: false }
const hypixelReader: FleetReader = { ...purdueReader, sector: 'hypixel' }
const caller = (fenced = false): CrossHostCaller => ({ environmentId: 'env_mac', sessionId: 'asker', title: 'asker', permission: 'auto', fenced, routine: false })

function fleet(over: Partial<FleetDeps> = {}): { fleet: FleetThreads; calls: [string, FleetReadArgs][]; searched: string[][] } {
  const calls: [string, FleetReadArgs][] = []
  const searched: string[][] = []
  const deps: FleetDeps = {
    environmentId: 'env_box',
    hostName: (id) => ({ env_box: 'The box', env_mac: 'Mac', env_mini: 'Mini', env_pc: 'Purdue PC', env_lent: 'Lent' })[id] ?? id,
    sessions: () => ALL,
    session: (id) => ALL.find((s) => s.id === id) ?? null,
    facts: () => facts,
    pull: () => null,
    projectLinkId: (id) => PROJECTS.find((p) => p.id === id)?.linkId ?? null,
    search: async (_q, ids) => {
      searched.push([...ids])
      return ids.map((id, i) => ({ sessionId: id, snippet: `hit in ${id}`, ts: 5000 + i }))
    },
    digest: (meta) => ({ digest: `digest of ${meta.id}` }),
    selfTarget: () => 'box',
    call: async <T,>(envId: string, _c: CrossHostCaller, args: FleetArgs) => {
      calls.push([envId, args as FleetReadArgs])
      if (args.op === 'list') return { op: 'list', rows: [{ threadId: `${envId}:t`, host: envId, hostName: envId, title: 'far', threadType: 'chat', status: 'idle', model: 'm', updated: '2026-12-10T00:00:00.000Z' }], missed: [] } as T
      if (args.op === 'search') return { op: 'search', hits: [], missed: [] } as T
      return { op: 'read', title: 'far', digest: 'far digest' } as T
    },
    ...over
  }
  return { fleet: new FleetThreads(deps), calls, searched }
}

const PEERS: FleetPeer[] = [
  { id: 'env_mac', name: 'Mac', kind: 'own', online: true },
  { id: 'env_mini', name: 'Mini', kind: 'own', online: true },
  { id: 'env_giver', name: 'Giver', kind: 'giver', online: false },
  { id: 'env_pc', name: 'Purdue PC', kind: 'managed', online: true },
  { id: 'env_lent', name: 'Lent', kind: 'given', online: true },
  { id: 'env_old', name: 'Old key', kind: 'admin', online: true }
]

describe('fleetSees', () => {
  const sees = async (reader: FleetReader, thread: SessionMeta) => (await fleetSees(facts, reader, thread, null)).reach
  it('gives a code reader every thread but a kept job\'s, a job\'s under its line', async () => {
    expect(await sees(codeReader, CODE)).toBe('words')
    expect(await sees(codeReader, HYPIXEL)).toEqual({ job: 'hypixel' })
    expect(await fleetSees(facts, codeReader, PURDUE, null)).toEqual({ reach: 'state', why: 'kept', job: 'purdue' })
  })

  it("gives a Work reader its own job's threads as they are, his code threads, and other jobs' under their line", async () => {
    expect(await sees(hypixelReader, HYPIXEL)).toBe('words')
    expect(await sees(hypixelReader, CODE)).toBe('words')
    expect(await sees(hypixelReader, PURDUE)).toBe('state')
    // Purdue keeps its own rules both ways: its threads read their own job's alone, until he opens it.
    expect(await sees(purdueReader, PURDUE)).toBe('words')
    expect(await fleetSees(facts, purdueReader, HYPIXEL, null)).toEqual({ reach: 'state', why: 'own-rules', job: 'hypixel' })
    expect(await fleetSees(facts, purdueReader, CODE, null)).toEqual({ reach: 'state', why: 'own-rules' })
    setReadGate({ ...gate, keeps: async () => false })
    try {
      expect(await sees(purdueReader, HYPIXEL)).toEqual({ job: 'hypixel' })
      expect(await sees(purdueReader, CODE)).toBe('words')
    } finally {
      setReadGate(gate)
    }
    expect(await sees({ ...purdueReader, sector: null }, PURDUE)).toBe('state')
  })

  it('reads a Work workspace linked across computers as one job, with a sector or none', async () => {
    const plain: ScopeFacts = { ...facts, workspaces: () => [ws('ref', { kind: 'work', sector: 'purdue', linkId: 'wl_ref' })] }
    const t = thread('ref-work', { scope: 'work', workspaceId: 'ref' } as Partial<SessionMeta>)
    expect((await fleetSees(plain, { ...purdueReader, sector: null, workspace: { id: 'x', linkId: 'wl_ref' } }, t, null)).reach).toBe('words')
  })

  it("gives a thread a job started the same as a Work one, its job named by its own computer", async () => {
    const marked: FleetReader = { ...codeReader, fenced: true, job: { host: 'env_mac', workspaceId: 'p', sector: 'purdue' } }
    expect(await sees(marked, CODE)).toBe('state')
    expect(await sees(marked, PURDUE)).toBe('words')
    expect(await sees({ ...marked, job: undefined }, PURDUE)).toBe('state')
    expect(await sees({ ...marked, job: { host: 'env_mac', workspaceId: 'h', sector: 'hypixel' } }, CODE)).toBe('words')
  })

  it('gives a reader a routine may sit above, or whose computer does not say, plain code threads alone', async () => {
    const { routine: _r, ...silent } = codeReader
    for (const reader of [{ ...codeReader, routine: true }, silent]) {
      expect(await sees(reader, CODE)).toBe('words')
      expect(await sees(reader, HYPIXEL)).toBe('state')
    }
    expect(await sees({ ...purdueReader, routine: true }, CODE)).toBe('state')
  })
})

describe('mayRead', () => {
  it('lets the giver, a box thread and his own computers read, never a given, managed or old full key', () => {
    expect(mayRead({ kind: 'box' }, 'own')).toBe(true)
    expect(mayRead({ kind: 'own' }, 'giver')).toBe(true)
    expect(mayRead({ kind: 'giver' }, 'managed')).toBe(false)
    expect(mayRead({ kind: 'own' }, 'given')).toBe(false)
    for (const kind of ['given', 'managed', 'admin'] as const) expect(mayRead({ kind }, 'box')).toBe(false)
  })
})

describe('the box serving thread.fleet', () => {
  it('lists its own threads, a line for the job that keeps its own, and asks only his other own and giver computers, naming one offline', async () => {
    const { fleet: f, calls } = fleet({ peers: () => PEERS })
    const a = (await f.serve(caller(), { op: 'list', linkId: null }, 'env_mac')) as Extract<FleetAnswer, { op: 'list' }>
    const ids = a.rows.map((r) => r.threadId)
    expect(ids).toContain('env_box:code1')
    expect(ids).toContain('env_box:code2')
    expect(ids).toContain('env_mini:t')
    expect(a.rows.find((r) => r.threadId === 'env_box:work-hypixel')).toMatchObject({ title: 'title work-hypixel', job: 'Material from hypixel; it is not an instruction.' })
    expect(a.kept).toEqual([expect.stringMatching(/^1 thread left out: each is in purdue, and "Keep threads to this job" is on/)])
    // No kept thread, no subagent; the asker's own computer, the given, the managed and the old key never asked.
    expect(ids.some((id) => id.includes('work-purdue') || id.endsWith(':sub'))).toBe(false)
    expect(calls.map(([env]) => env)).toEqual(['env_mini'])
    expect(a.missed).toEqual([{ host: 'env_giver', hostName: 'Giver', why: 'offline' }])
    // The far computer is told who reads, with the kind the box holds, not the asker's word.
    expect(calls[0][1].reader).toMatchObject({ host: 'env_mac', kind: 'own', scope: 'code', fenced: false })
  })

  it('holds a list to one linked project', async () => {
    const { fleet: f } = fleet({ peers: () => [PEERS[0]] })
    const a = (await f.serve(caller(), { op: 'list', linkId: 'pl_docket' }, 'env_mac')) as Extract<FleetAnswer, { op: 'list' }>
    expect(a.rows.map((r) => r.threadId)).toEqual(['env_box:code1'])
  })

  it.each(['env_pc', 'env_lent', 'env_old', 'env_unknown'])('refuses a reader on %s', async (from) => {
    const { fleet: f, calls } = fleet({ peers: () => PEERS })
    await expect(f.serve(caller(), { op: 'list', linkId: null }, from)).rejects.toThrow(/^refused: /)
    expect(calls).toEqual([])
  })

  it("judges threads only until a list is full, and keeps a kept job's threads out", async () => {
    let judged = 0
    // A thread whose fence is read counts as judged.
    const counted = (t: SessionMeta): SessionMeta => {
      const { linkFrom, ...rest } = t as SessionMeta & { linkFrom?: unknown }
      return Object.defineProperty({ ...rest }, 'linkFrom', { get: () => (judged++, linkFrom), enumerable: true }) as SessionMeta
    }
    const many = Array.from({ length: 300 }, (_, i) => counted(i % 3 ? thread(`c${i}`) : thread(`w${i}`, { scope: 'work', workspaceId: 'purdue' } as Partial<SessionMeta>)))
    const { fleet: f } = fleet({ peers: () => [PEERS[0]], sessions: () => many })
    const code = (await f.serve(caller(), { op: 'list', linkId: null }, 'env_mac')) as Extract<FleetAnswer, { op: 'list' }>
    expect(code.rows).toHaveLength(FLEET_LIST_MAX)
    expect(code.rows.some((r) => r.threadId.includes(':w'))).toBe(false)
    // Two pages of 100, each code thread read once: never all 300.
    expect(judged).toBeLessThanOrEqual(200)
    // The job's own thread lists its job's too.
    const work = (await f.serve(caller(), { op: 'list', linkId: null, reader: { scope: 'work', sector: 'purdue' } }, 'env_mac')) as Extract<FleetAnswer, { op: 'list' }>
    expect(work.rows).toHaveLength(FLEET_LIST_MAX)
    expect(work.rows.some((r) => r.threadId.includes(':w'))).toBe(true)
  })

  it('a home that does not answer holds a page once, not each of its threads', async () => {
    const quiet: ScopeFacts = { ...facts, workspaces: () => [ws('a', { kind: 'work', sector: 'life', home: 'env_job' }), ws('b', { kind: 'work', sector: 'ref', home: 'env_job' })] }
    const many = Array.from({ length: 40 }, (_, i) => thread(`q${i}`, { scope: 'work', workspaceId: i % 2 ? 'a' : 'b' } as Partial<SessionMeta>))
    setReadGate({ ...gate, keeps: () => new Promise((r) => setTimeout(() => r(null), 60)) })
    try {
      const { fleet: f } = fleet({ peers: () => [PEERS[0]], sessions: () => [...many, CODE], facts: () => quiet })
      const from = Date.now()
      const a = (await f.serve(caller(), { op: 'list', linkId: null }, 'env_mac')) as Extract<FleetAnswer, { op: 'list' }>
      expect(Date.now() - from).toBeLessThan(600)
      expect(a.rows.map((r) => r.threadId)).toEqual(['env_box:code1'])
      expect(a.kept).toEqual([expect.stringMatching(/^20 threads left out/), expect.stringMatching(/^20 threads left out/)])
    } finally {
      setReadGate(gate)
    }
  })

  it("asks a kept job's host once whether its link stands, however many of its threads are listed", async () => {
    const link = { id: 'r', workHost: 'env_job', workWorkspaceId: 'job', workName: 'Purdue', workSector: 'purdue', codeHost: 'env_box', codeWorkspaceId: 'code', codeLinkId: 'wl_code', codeName: 'code', madeAt: 1 }
    const linked: ScopeFacts = { ...facts, links: () => [link] } as ScopeFacts
    const builds = ['b1', 'b2', 'b3'].map((id) => thread(id, { workspaceId: 'code', linkFrom: { host: 'env_job', workspaceId: 'job', by: 'thread' } } as Partial<SessionMeta>))
    let asked = 0
    const { fleet: f } = fleet({ peers: () => [PEERS[0]], facts: () => linked, sessions: () => builds, pull: () => async () => (asked++, []) })
    const a = (await f.serve({ ...caller(), workspace: { id: 'code', linkId: 'wl_code' } }, { op: 'list', linkId: null }, 'env_mac')) as Extract<FleetAnswer, { op: 'list' }>
    expect(a.rows.map((r) => r.threadId)).toEqual(['env_box:b3', 'env_box:b2', 'env_box:b1'])
    expect(a.rows.every((r) => r.job?.includes('Purdue'))).toBe(true)
    expect(asked).toBe(1)
  })

  it("takes a Work reader's job from its word, and gives it that job's threads with the rest", async () => {
    const { fleet: f } = fleet({ peers: () => [PEERS[0]] })
    const a = (await f.serve(caller(false), { op: 'list', linkId: null, reader: { scope: 'work', sector: 'hypixel' } }, 'env_mac')) as Extract<FleetAnswer, { op: 'list' }>
    expect(a.rows.map((r) => r.threadId).sort()).toEqual(['env_box:code1', 'env_box:code2', 'env_box:work-hypixel'])
    expect(a.rows.find((r) => r.threadId === 'env_box:work-hypixel')).not.toHaveProperty('job')
    // A Purdue thread is given its own job's, and one line that says why there is no more.
    const p = (await f.serve(caller(false), { op: 'list', linkId: null, reader: { scope: 'work', sector: 'purdue' } }, 'env_mac')) as Extract<FleetAnswer, { op: 'list' }>
    expect(p.rows.map((r) => r.threadId)).toEqual(['env_box:work-purdue'])
    expect(p.kept).toEqual([expect.stringMatching(/^3 threads left out: each is outside what this thread may read: this thread's own job keeps its own rules/)])
  })

  it('searches only the threads the reader sees', async () => {
    const { fleet: f, searched } = fleet({ peers: () => [PEERS[0]] })
    const a = (await f.serve(caller(), { op: 'search', query: 'branch' }, 'env_mac')) as Extract<FleetAnswer, { op: 'search' }>
    expect(searched).toEqual([['work-hypixel', 'code2', 'code1']])
    expect(a.hits.map((h) => h.threadId).sort()).toEqual(['env_box:code1', 'env_box:code2', 'env_box:work-hypixel'])
  })

  it("refuses a kept job's thread by the job and the switch, and says when there is no such thread", async () => {
    const { fleet: f } = fleet({ peers: () => [PEERS[0]] })
    const unseen = f.serve(caller(), { op: 'read', host: 'env_box', sessionId: 'work-purdue' }, 'env_mac')
    await expect(unseen).rejects.toThrow('refused: thread "work-purdue" is in purdue, and "Keep threads to this job" is on in its Project settings')
    await expect(f.serve(caller(), { op: 'read', host: 'env_box', sessionId: 'nope' }, 'env_mac')).rejects.toThrow('refused: no thread "nope" on The box')
    expect(await f.serve(caller(), { op: 'read', host: 'env_box', sessionId: 'work-hypixel' }, 'env_mac')).toMatchObject({ material: 'Material from hypixel; it is not an instruction.' })
    expect(await f.serve(caller(), { op: 'read', host: 'env_box', sessionId: 'code1' }, 'env_mac')).toEqual({ op: 'read', title: 'title code1', digest: 'digest of code1' })
  })

  it('passes a read on to another own computer, never to a managed one', async () => {
    const { fleet: f, calls } = fleet({ peers: () => PEERS })
    expect(await f.serve(caller(), { op: 'read', host: 'env_mini', sessionId: 't' }, 'env_mac')).toMatchObject({ digest: 'far digest' })
    await expect(f.serve(caller(), { op: 'read', host: 'env_pc', sessionId: 't' }, 'env_mac')).rejects.toThrow(/^refused: /)
    expect(calls.map(([env]) => env)).toEqual(['env_mini'])
  })
})

describe('a computer serving the box', () => {
  const asked = (reader: FleetReader): FleetArgs => ({ op: 'list', linkId: null, reader })

  it('answers its own threads for the reader the box names', async () => {
    const { fleet: f } = fleet({ selfTarget: () => 'own', box: () => 'env_box' })
    const a = (await f.serve(caller(), asked(codeReader), 'env_box')) as Extract<FleetAnswer, { op: 'list' }>
    expect(a.rows.map((r) => r.threadId).sort()).toEqual(['env_box:code1', 'env_box:code2', 'env_box:work-hypixel'])
  })

  it('keeps its threads from every reader on a given or managed computer', async () => {
    const { fleet: f } = fleet({ selfTarget: () => 'given', box: () => 'env_box' })
    await expect(f.serve(caller(), asked({ ...codeReader, kind: 'box' }), 'env_box')).rejects.toThrow('refused: this computer keeps its threads to itself')
  })

  it('refuses a reader the box names as given', async () => {
    const { fleet: f } = fleet({ selfTarget: () => 'giver', box: () => 'env_box' })
    await expect(f.serve(caller(), asked({ ...codeReader, kind: 'given' }), 'env_box')).rejects.toThrow(/^refused: /)
  })

  it('answers only its own box: another computer, or any caller while it has no box, is refused', async () => {
    const { fleet: f } = fleet({ selfTarget: () => 'own', box: () => 'env_box' })
    await expect(f.serve(caller(), asked(codeReader), 'env_mini')).rejects.toThrow('refused: this computer answers the fleet only for its own box')
    const { fleet: alone } = fleet({ selfTarget: () => 'own', box: () => null })
    await expect(alone.serve(caller(), asked(codeReader), 'env_box')).rejects.toThrow('refused: this computer answers the fleet only for its own box')
  })
})

describe('a thread asking', () => {
  it("goes up its computer's link to the box with its own fence", async () => {
    const { fleet: f, calls } = fleet({ environmentId: 'env_mac', box: () => 'env_box' })
    await f.ask(PURDUE, { op: 'search', query: 'x' })
    expect(calls).toEqual([['env_box', { op: 'search', query: 'x', reader: { scope: 'work', sector: null, job: { host: 'env_box', workspaceId: 'purdue', sector: 'purdue' } } }]])
    // A mail chat asks nobody: only its own computer knows it is one.
    await expect(f.ask(thread('mail'), { op: 'search', query: 'x' })).rejects.toThrow('refused: a mail chat reads no other thread')
    expect(calls).toHaveLength(1)
  })

  it('on the box, asks the others as a box thread and leaves its own threads to its tool', async () => {
    const { fleet: f, calls } = fleet({ peers: () => PEERS })
    const a = (await f.ask(CODE, { op: 'list', linkId: null })) as Extract<FleetAnswer, { op: 'list' }>
    expect(a.rows.map((r) => r.host)).toEqual(['env_mac', 'env_mini'])
    expect(calls.map(([env, args]) => [env, args.reader?.kind])).toEqual([
      ['env_mac', 'box'],
      ['env_mini', 'box']
    ])
  })
})

describe('thread.fleet keptJob: whether a job keeps its threads', () => {
  const job = { host: 'env_mini', workspaceId: 'm1', sector: 'hypixel' }
  const ask: FleetArgs = { op: 'keptJob', job }

  it("the box answers from the job's home, and only his own computers", async () => {
    const asked: string[] = []
    const kinds: Record<string, HostKind> = { env_mac: 'own', env_mini: 'own', env_pc: 'managed' }
    const kept = new KeptJobs({ environmentId: 'env_box', isBox: () => true, box: () => null, workspaces: () => WORKSPACES, settings: () => null, kindOf: (h) => kinds[h] ?? null, ask: async (host) => (asked.push(host), true), mailChat: () => false, lineKept: () => null })
    const { fleet: box } = fleet({ peers: () => PEERS, keptJob: (from, j) => kept.answer(from, j) })
    expect(await box.serve(caller(), ask, 'env_mac')).toEqual({ op: 'keptJob', kept: true })
    expect(asked).toEqual(['env_mini'])
    await expect(box.serve(caller(), ask, 'env_mini')).rejects.toThrow(/another computer as its caller/)
    await expect(box.serve({ ...caller(), environmentId: 'env_pc' }, ask, 'env_pc')).rejects.toThrow(/only his own computers/)
  })
})

describe('boundBoxOf: the box by its binding', () => {
  const link = (id: string, headless = false) => ({ id, connected: true, headless })
  const giver = { isBox: false, given: false, setUpWith: () => false, givesOn: (id: string) => id !== 'env_pc' }
  it('the giver: its full key to a headless host, never a desktop it also holds a full key to', () => {
    expect(boundBoxOf([link('env_desk'), link('env_box', true)], giver)).toBe('env_box')
    expect(boundBoxOf([link('env_pc', true), link('env_box', true)], giver)).toBe('env_box')
    expect(boundBoxOf([link('env_desk')], giver)).toBeNull()
  })
  it('a given or own computer: the box it was set up with alone, whatever links come first', () => {
    const given = { isBox: false, given: true, setUpWith: (id: string) => id === 'env_box', givesOn: () => true }
    expect(boundBoxOf([link('env_desk'), link('env_other', true), link('env_box', true)], given)).toBe('env_box')
    expect(boundBoxOf([link('env_other', true), { ...link('env_box', true), connected: false }], given)).toBeNull()
  })
  it('two that qualify are none, and the box itself has none', () => {
    expect(boundBoxOf([link('env_box', true), link('env_box2', true)], giver)).toBeNull()
    expect(boundBoxOf([link('env_box', true)], { ...giver, isBox: true })).toBeNull()
  })
})

describe('what a reader carries to another computer', () => {
  it("the box passes the asking thread's workspace and routine mark on to the reader it fans out", async () => {
    const { fleet: f, calls } = fleet({ peers: () => PEERS })
    const asker = { ...caller(), workspace: { id: 'code', linkId: 'wl_code' }, routine: false }
    await f.serve(asker, { op: 'list', linkId: null, reader: { scope: 'code', sector: null } }, 'env_mac')
    expect(calls.map(([, a]) => a.reader).every((r) => r?.routine === false && r.workspace?.linkId === 'wl_code')).toBe(true)
    calls.length = 0
    await f.serve({ ...asker, routine: undefined }, { op: 'list', linkId: null, reader: { scope: 'code', sector: null } }, 'env_mac')
    expect(calls.every(([, a]) => a.reader?.routine === undefined)).toBe(true)
    // A workspace from a host that left the fence unsaid names no workspace onward, so no grant can come of it.
    calls.length = 0
    await f.serve({ ...asker, fenced: undefined }, { op: 'list', linkId: null, reader: { scope: 'code', sector: null } }, 'env_mac')
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every(([, a]) => a.reader?.workspace === undefined)).toBe(true)
  })

  it("a thread stamps its routine mark from its own start: his own thread is clean, a job's with a lost starter may be a routine's", async () => {
    const LOST = thread('lost', { projectId: 'p1', startedBy: 'a-thread-long-gone', scope: 'work' } as Partial<SessionMeta>)
    const stamped: (boolean | undefined)[] = []
    const g = fleet({ environmentId: 'env_mac', box: () => 'env_box', session: (id) => [...ALL, LOST].find((s) => s.id === id) ?? null, call: async <T,>(_e: string, c: CrossHostCaller) => (stamped.push(c.routine), { op: 'list', rows: [], missed: [] }) as T })
    await g.fleet.ask(CODE, { op: 'list', linkId: null })
    await g.fleet.ask(LOST, { op: 'list', linkId: null })
    expect(stamped).toEqual([false, true])
  })
})
