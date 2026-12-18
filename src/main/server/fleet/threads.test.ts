import { describe, expect, it } from 'vitest'
import { FLEET_LIST_MAX, type CrossHostCaller, type FleetAnswer, type FleetArgs, type FleetReadArgs, type FleetReader } from '@shared/contract-crosshost'
import type { WorkspaceMeta, ProjectMeta } from '@shared/domain'
import type { SessionMeta } from '@shared/events'
import type { ScopeFacts } from '../work/scope'
import type { HostKind } from '@shared/computerKind'
import { EveryThread, KEPT_ON_THE_BOX, setEveryThread } from './everyThread'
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

const codeReader: FleetReader = { host: 'env_mac', kind: 'own', scope: 'code', fenced: false }
const purdueReader: FleetReader = { host: 'env_mac', kind: 'own', scope: 'work', fenced: true, sector: 'purdue' }
const caller = (fenced = false): CrossHostCaller => ({ environmentId: 'env_mac', sessionId: 'asker', title: 'asker', permission: 'auto', fenced })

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
  it('gives a code reader every plain code thread and no Work thread of a job its workspace is not linked to', async () => {
    expect(await fleetSees(facts, codeReader, CODE, null)).toBe('words')
    expect(await fleetSees(facts, codeReader, PURDUE, null)).toBeNull()
  })

  it("gives a Work reader its own job's Work threads alone, and no code thread", async () => {
    expect(await fleetSees(facts, purdueReader, PURDUE, null)).toBe('words')
    expect(await fleetSees(facts, purdueReader, HYPIXEL, null)).toBeNull()
    expect(await fleetSees(facts, purdueReader, CODE, null)).toBeNull()
    expect(await fleetSees(facts, { ...purdueReader, sector: null }, PURDUE, null)).toBeNull()
  })

  it('gives a marked code reader nothing across the fleet', async () => {
    const marked: FleetReader = { ...codeReader, fenced: true }
    expect(await fleetSees(facts, marked, CODE, null)).toBeNull()
    expect(await fleetSees(facts, marked, PURDUE, null)).toBeNull()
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
  it('lists its own threads in the fence and asks only his other own and giver computers, naming one offline', async () => {
    const { fleet: f, calls } = fleet({ peers: () => PEERS })
    const a = (await f.serve(caller(), { op: 'list', linkId: null }, 'env_mac')) as Extract<FleetAnswer, { op: 'list' }>
    const ids = a.rows.map((r) => r.threadId)
    expect(ids).toContain('env_box:code1')
    expect(ids).toContain('env_box:code2')
    expect(ids).toContain('env_mini:t')
    // No Work thread, no subagent; the asker's own computer, the given, the managed and the old key never asked.
    expect(ids.some((id) => id.includes('work-') || id.endsWith(':sub'))).toBe(false)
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

  it('judges threads only until a list is full, and keeps the fence on every one it lists', async () => {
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
    expect(judged).toBeLessThan(160)
    // A Work reader still sees its own job alone.
    const work = (await f.serve(caller(), { op: 'list', linkId: null, reader: { scope: 'work', sector: 'purdue' } }, 'env_mac')) as Extract<FleetAnswer, { op: 'list' }>
    expect(work.rows).toHaveLength(FLEET_LIST_MAX)
    expect(work.rows.every((r) => r.threadId.includes(':w'))).toBe(true)
  })

  it("asks a job's host once whether its link stands, however many of its threads are listed", async () => {
    const link = { id: 'r', workHost: 'env_job', workWorkspaceId: 'job', workName: 'Unify', workSector: null, codeHost: 'env_box', codeWorkspaceId: 'code', codeLinkId: 'wl_code', codeName: 'code', madeAt: 1 }
    const linked: ScopeFacts = { ...facts, links: () => [link] } as ScopeFacts
    const builds = ['b1', 'b2', 'b3'].map((id) => thread(id, { workspaceId: 'code', linkFrom: { host: 'env_job', workspaceId: 'job', by: 'thread' } } as Partial<SessionMeta>))
    let asked = 0
    const { fleet: f } = fleet({ peers: () => [PEERS[0]], facts: () => linked, sessions: () => builds, pull: () => async () => (asked++, []) })
    const a = (await f.serve({ ...caller(), workspace: { id: 'code', linkId: 'wl_code' } }, { op: 'list', linkId: null }, 'env_mac')) as Extract<FleetAnswer, { op: 'list' }>
    expect(a.rows.map((r) => r.threadId)).toEqual(['env_box:b3', 'env_box:b2', 'env_box:b1'])
    expect(a.rows.every((r) => r.job?.includes('Unify'))).toBe(true)
    expect(asked).toBe(1)
  })

  it("takes a Work reader's fence from its word too, and gives it its own job alone", async () => {
    const { fleet: f } = fleet({ peers: () => [PEERS[0]] })
    const a = (await f.serve(caller(false), { op: 'list', linkId: null, reader: { scope: 'work', sector: 'purdue' } }, 'env_mac')) as Extract<FleetAnswer, { op: 'list' }>
    expect(a.rows.map((r) => r.threadId)).toEqual(['env_box:work-purdue'])
  })

  it('searches only the threads the reader sees', async () => {
    const { fleet: f, searched } = fleet({ peers: () => [PEERS[0]] })
    const a = (await f.serve(caller(), { op: 'search', query: 'branch' }, 'env_mac')) as Extract<FleetAnswer, { op: 'search' }>
    expect(searched).toEqual([['code2', 'code1']])
    expect(a.hits.map((h) => h.threadId).sort()).toEqual(['env_box:code1', 'env_box:code2'])
  })

  it("refuses a code reader a Work thread's read in the words an unknown thread gets", async () => {
    const { fleet: f } = fleet({ peers: () => [PEERS[0]] })
    const unseen = f.serve(caller(), { op: 'read', host: 'env_box', sessionId: 'work-purdue' }, 'env_mac')
    await expect(unseen).rejects.toThrow('refused: no thread "work-purdue" this thread may read on The box')
    await expect(f.serve(caller(), { op: 'read', host: 'env_box', sessionId: 'nope' }, 'env_mac')).rejects.toThrow('refused: no thread "nope" this thread may read on The box')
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
    expect(a.rows.map((r) => r.threadId).sort()).toEqual(['env_box:code1', 'env_box:code2'])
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
    expect(calls).toEqual([['env_box', { op: 'search', query: 'x', reader: { scope: 'work', sector: null } }]])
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

describe('thread.fleet everyThread: a computer asks the box', () => {
  const kinds: Record<string, HostKind> = { env_mac: 'own', env_pc: 'managed' }
  const every = (isBox: boolean) =>
    new EveryThread({ environmentId: 'env_box', settings: { getSetting: () => JSON.stringify([{ host: 'env_mac', workspaceId: 'code', linkId: 'wl_code' }]), setSetting: () => {} }, isBox: () => isBox, kindOf: (h) => kinds[h] ?? null, box: () => null, ask: async () => false })
  const ask: FleetArgs = { op: 'everyThread', host: 'env_mac', workspace: { id: 'code', linkId: 'wl_code' }, lineKept: true }

  it('the box answers only his own computers, and grants a reader on a given or managed computer nothing', async () => {
    setEveryThread(every(true))
    try {
      const { fleet: box } = fleet({ peers: () => PEERS })
      expect(await box.serve(caller(), ask, 'env_mac')).toEqual({ op: 'everyThread', on: true })
      // A reader the Mac names on a managed computer, though its workspace is on the list, reads nothing through it.
      expect(await box.serve(caller(), { ...ask, host: 'env_pc' }, 'env_mac')).toEqual({ op: 'everyThread', on: false })
      // A call naming another host as its caller, or from a managed computer, is refused.
      await expect(box.serve(caller(), ask, 'env_mini')).rejects.toThrow(/another computer as its caller/)
      await expect(box.serve({ ...caller(), environmentId: 'env_pc' }, ask, 'env_pc')).rejects.toThrow(/only his own computers/)
    } finally {
      setEveryThread(null)
    }
  })

  it('answers no to a computer that does not say it walks the line (an older build), even for a listed workspace', async () => {
    setEveryThread(every(true))
    try {
      const { lineKept: _, ...old } = ask as Extract<FleetArgs, { op: 'everyThread' }>
      expect(await fleet({ peers: () => PEERS }).fleet.serve(caller(), old, 'env_mac')).toEqual({ op: 'everyThread', on: false })
    } finally {
      setEveryThread(null)
    }
  })

  it('a computer that is not the box answers no such ask', async () => {
    setEveryThread(every(false))
    try {
      await expect(fleet({ selfTarget: () => 'own' }).fleet.serve(caller(), ask, 'env_box')).rejects.toThrow(KEPT_ON_THE_BOX)
    } finally {
      setEveryThread(null)
    }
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

describe('Read every Work thread across his computers', () => {
  const kinds: Record<string, HostKind> = { env_mac: 'own', env_mini: 'own', env_pc: 'managed', env_lent: 'given' }
  const list = [{ host: 'env_mac', workspaceId: 'code', linkId: 'wl_code' }]
  const onBox = (sides: unknown[] = list) =>
    new EveryThread({ environmentId: 'env_box', settings: { getSetting: () => JSON.stringify(sides), setSetting: () => {} }, isBox: () => true, kindOf: (h) => kinds[h] ?? null, box: () => null, ask: async () => false })
  const docket: FleetReader = { ...codeReader, workspace: { id: 'code', linkId: 'wl_code' }, routine: false, ownLine: true }
  const under = async (sides: unknown[] | undefined, body: () => Promise<void>) => {
    setEveryThread(onBox(sides))
    try {
      await body()
    } finally {
      setEveryThread(null)
    }
  }

  it("gives his own computer's reader of a listed workspace every job's threads under its job's line, and no other workspace any", () =>
    under(undefined, async () => {
      expect(await fleetSees(facts, docket, HYPIXEL, null)).toEqual({ job: 'hypixel' })
      expect(await fleetSees(facts, docket, PURDUE, null)).toEqual({ job: 'purdue' })
      expect(await fleetSees(facts, { ...docket, workspace: { id: 'site', linkId: 'wl_site' } }, HYPIXEL, null)).toBeNull()
      expect(await fleetSees(facts, { ...docket, workspace: undefined }, HYPIXEL, null)).toBeNull()
    }))

  it('holds off once he turns it off on the box', () =>
    under([], async () => {
      expect(await fleetSees(facts, docket, HYPIXEL, null)).toBeNull()
    }))

  it('grants a reader on a given or managed computer nothing, whatever workspace it names', () =>
    under(undefined, async () => {
      for (const host of ['env_pc', 'env_lent', 'env_stranger']) expect(await fleetSees(facts, { ...docket, host }, HYPIXEL, null)).toBeNull()
    }))

  it('carries nothing to a marked reader or a Work reader', () =>
    under(undefined, async () => {
      expect(await fleetSees(facts, { ...docket, fenced: true }, HYPIXEL, null)).toBeNull()
      expect(await fleetSees(facts, { ...docket, scope: 'work', fenced: true, sector: 'purdue' }, HYPIXEL, null)).toBeNull()
    }))

  it('withholds Purdue from a far reader a routine may have started: one that says so, or an older host that says nothing', () =>
    under(undefined, async () => {
      const { routine: _r, ...silent } = docket
      for (const reader of [{ ...docket, routine: true }, silent]) {
        expect(await fleetSees(facts, reader, PURDUE, null)).toBeNull()
        expect(await fleetSees(facts, reader, HYPIXEL, null)).toEqual({ job: 'hypixel' })
      }
    }))

  it("grants nothing to a far reader another workspace's thread started, or whose host does not say", () =>
    under(undefined, async () => {
      const { ownLine: _o, ...older } = docket
      for (const reader of [{ ...docket, ownLine: false }, older]) expect(await fleetSees(facts, reader, HYPIXEL, null)).toBeNull()
    }))

  it("the box passes the asking thread's workspace and routine mark on to the reader it fans out", async () => {
    const { fleet: f, calls } = fleet({ peers: () => PEERS })
    const asker = { ...caller(), workspace: { id: 'code', linkId: 'wl_code' }, routine: false, ownLine: true }
    await f.serve(asker, { op: 'list', linkId: null, reader: { scope: 'code', sector: null } }, 'env_mac')
    expect(calls.map(([, a]) => a.reader).every((r) => r?.routine === false && r.ownLine === true && r.workspace?.linkId === 'wl_code')).toBe(true)
    calls.length = 0
    await f.serve({ ...asker, routine: undefined }, { op: 'list', linkId: null, reader: { scope: 'code', sector: null } }, 'env_mac')
    expect(calls.every(([, a]) => a.reader?.routine === undefined)).toBe(true)
    // A workspace from a host that left the fence unsaid names no workspace onward, so no grant can come of it.
    calls.length = 0
    await f.serve({ ...asker, fenced: undefined }, { op: 'list', linkId: null, reader: { scope: 'code', sector: null } }, 'env_mac')
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every(([, a]) => a.reader?.workspace === undefined)).toBe(true)
  })

  it("a thread stamps its routine mark from its own start: his own thread is clean, one with a lost starter is a routine's", async () => {
    const LOST = thread('lost', { projectId: 'p1', startedBy: 'a-thread-long-gone' } as Partial<SessionMeta>)
    const stamped: (boolean | undefined)[] = []
    const g = fleet({ environmentId: 'env_mac', box: () => 'env_box', session: (id) => [...ALL, LOST].find((s) => s.id === id) ?? null, call: async <T,>(_e: string, c: CrossHostCaller) => (stamped.push(c.routine), { op: 'list', rows: [], missed: [] }) as T })
    await g.fleet.ask(CODE, { op: 'list', linkId: null })
    await g.fleet.ask(LOST, { op: 'list', linkId: null })
    expect(stamped).toEqual([false, true])
  })
})
