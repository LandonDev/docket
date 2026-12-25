import { forwardTerms } from '@shared/forwarding'
import { CROSS_HOST_REACH, CrossHostLandingSchema } from '@shared/contract-crosshost'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { NO_MERGE_PREFIX, landsNothing } from '../landsNothing'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import type { CrossHostCaller } from '@shared/contract-crosshost'
import { CrossHostThreads, OWNER_PREFIX, UNSAID_KEY, macPathFor, settleSeqOf, trimEvent } from './crossHostThreads'
import type { WorkspaceLink } from '@shared/contract-work-links'
import { setReadGate } from '../fleet/keptJobs'
import { setLinkSource } from '../work/scope'
import type { LooksDoc } from '@shared/looks'
import { Batches, handleBatch } from '../batch'
import { CrossHostAgents } from '../crossHostAgents'
import { PeerOfflineError, PeerRefusal } from './peerCalls'
import { encodeAgentId } from '@shared/contract-crosshost'
import { GateQueue } from '../gateQueue'
import { Looks } from '../looks'
import { MergeReviews } from '../mergeReview'
import { implementPlan, type PlanFlowRegistry } from '../planFlow'
import { farStarters, prototypeLooksLines, setBatchOwnerLookup } from '../orchestration'

const MAC = `env_${'m'.repeat(22)}`
const BOX = `env_${'b'.repeat(22)}`
const MAP = {
  roots: { '/Users/landon/IdeaProjects/temp-code': '/srv/agents/work/temp-code' },
  prefixes: { '/Users/landon': '/srv/agents/home' }
}

describe('macPathFor', () => {
  it('maps a box root back to the Mac checkout, with the rest of the path', () => {
    expect(macPathFor('/srv/agents/work/temp-code', MAP, '/Users/landon/IdeaProjects')).toBe(
      '/Users/landon/IdeaProjects/temp-code'
    )
    expect(macPathFor('/srv/agents/work/temp-code/ios/TempCode', MAP, '/Users/landon/IdeaProjects')).toBe(
      '/Users/landon/IdeaProjects/temp-code/ios/TempCode'
    )
  })
  it('maps a box home path back through the prefix', () => {
    expect(macPathFor('/srv/agents/home/.temp-code/x', MAP, '/Users/landon/IdeaProjects')).toBe(
      '/Users/landon/.temp-code/x'
    )
  })
  it("a checkout under the box work root with no map entry lands under the Mac's work root", () => {
    expect(macPathFor('/srv/agents/work/other', MAP, '/Users/landon/IdeaProjects', '/srv/agents/work')).toBe(
      '/Users/landon/IdeaProjects/other'
    )
  })
  it('answers null for a path nothing maps, and for a relative one', () => {
    expect(macPathFor('/opt/elsewhere', MAP, '/Users/landon/IdeaProjects', '/srv/agents/work')).toBeNull()
    expect(macPathFor('relative/path', MAP, '/Users/landon/IdeaProjects')).toBeNull()
  })
})

describe('trimEvent', () => {
  it('cuts long strings anywhere in the event and leaves the rest', () => {
    const out = trimEvent({ type: 'tool-call', input: { text: 'x'.repeat(50), n: 3 }, list: ['y'.repeat(50)] }, 10)
    expect(out.type).toBe('tool-call')
    expect((out.input as { text: string }).text).toBe(`${'x'.repeat(10)}…[40 more]`)
    expect((out.input as { n: number }).n).toBe(3)
    expect((out.list as string[])[0]).toBe(`${'y'.repeat(10)}…[40 more]`)
  })
})

// ── the service over a fake registry ─────────────────────────────────

function fakeRegistry() {
  const sessions = new Map<string, SessionMeta>()
  const events = new Map<string, EventRow[]>()
  const sent: { id: string; text: string }[] = []
  const subs = new Map<string, Set<(row: EventRow) => void>>()
  const metaListeners = new Set<(m: SessionMeta) => void>()
  const rowListeners = new Set<(row: EventRow) => void>()
  const approvals: { id: string; requestId: string; allow: boolean }[] = []
  const answers: { id: string; requestId: string; answers: string[][] | null }[] = []
  /** Threads this host resumes by itself after a limit, and who hears when it stops (limitResume.ts). */
  const resuming = new Set<string>()
  const ended = new Set<(id: string) => void>()
  let n = 0
  const registry = {
    resuming,
    resumesItself: (id: string) => resuming.has(id),
    /** The stop on the books, by id: a test moves it to show a newer stop. */
    stops: new Map<string, string>(),
    limitStopId(id: string) {
      return registry.stops.get(id) ?? null
    },
    onResumeEnded(listener: (id: string) => void) {
      ended.add(listener)
      return () => ended.delete(listener)
    },
    /** The host gives the thread up: no more resumes. */
    endResume(id: string) {
      resuming.delete(id)
      for (const l of ended) l(id)
    },
    async create(raw: Record<string, unknown>): Promise<SessionMeta> {
      // As the real create: an id the caller chose (a batch's start, `childId`), else its own.
      const id = (raw.id as string | undefined) ?? `s${++n}`
      const meta = {
        id,
        parentId: (raw.parentId as string | null) ?? null,
        startedBy: (raw.startedBy as string | null) ?? null,
        masterId: (raw.masterId as string | null) ?? null,
        projectId: (raw.projectId as string | null) ?? null,
        workspaceId: null,
        threadType: (raw.threadType as SessionMeta['threadType']) ?? null,
        planPath: (raw.planPath as string) ?? null,
        provider: raw.provider as SessionMeta['provider'],
        model: (raw.model as string) ?? 'm',
        reasoning: 'medium',
        agentType: (raw.agentType as SessionMeta['agentType']) ?? 'implementer',
        title: (raw.title as string) ?? 'Untitled',
        cwd: raw.cwd as string,
        status: 'idle',
        pinned: false,
        archived: false,
        permission: raw.permission as SessionMeta['permission'],
        fast: false,
        ultrafast: false,
        context1m: false,
        busySince: null,
        pausedAt: null,
        frozenActiveElapsed: null,
        nativeId: null,
        createdAt: 1,
        updatedAt: 1
      } as unknown as SessionMeta
      sessions.set(id, meta)
      events.set(id, [])
      // As the real create (sessions.ts): a root thread made for a master on another host is handed to that master's
      // host before its first send, its starters named (who started it, else the planner whose plan it builds).
      const m = meta as SessionMeta
      if (m.masterId && !m.parentId && !sessions.has(m.masterId) && registry.joinFarMaster) {
        const planner = m.planPath ? [...sessions.values()].find((x) => x.threadType === 'planning' && x.planPath === m.planPath && x.id !== id) : undefined
        registry.joinFarMaster(m, farStarters(m, planner?.id, (x) => sessions.get(x) ?? null))
      }
      return meta
    },
    /** the create's hook (index.ts wires it to CrossHostThreads.joinFarMaster) */
    joinFarMaster: null as null | ((thread: SessionMeta, starters: string[]) => void),
    async send(id: string, text: string): Promise<void> {
      sent.push({ id, text })
      registry.setStatus(id, 'running')
    },
    /** The registry's one step: the thread and its first message, or neither. */
    refuse: null as string | null,
    async startWith(raw: Record<string, unknown>, text: string, opts?: { before?: (created: SessionMeta) => Promise<void> }): Promise<SessionMeta> {
      if (registry.refuse) throw new Error(registry.refuse)
      const meta = await registry.create(raw)
      // As the real one: `before` runs between the create and the first message.
      await opts?.before?.(meta)
      await registry.send(meta.id, text)
      return sessions.get(meta.id) ?? meta
    },
    get: (id: string) => sessions.get(id) ?? null,
    list: () => [...sessions.values()].filter((m) => !m.archived),
    eventsRange: (id: string, after: number, limit: number) => (events.get(id) ?? []).filter((r) => r.seq > after).slice(0, limit),
    lastEvents: (id: string, limit: number) => (events.get(id) ?? []).slice(-limit),
    eventsAfter: (id: string, after: number) => (events.get(id) ?? []).filter((r) => r.seq > after),
    async interrupt(): Promise<void> {},
    async answer(id: string, requestId: string, a: string[][] | null): Promise<boolean> {
      answers.push({ id, requestId, answers: a })
      return true
    },
    async approve(id: string, requestId: string, allow: boolean): Promise<void> {
      approvals.push({ id, requestId, allow })
    },
    lastActivityAt: () => Date.now(),
    subscribe(id: string, l: (row: EventRow) => void) {
      const set = subs.get(id) ?? new Set()
      set.add(l)
      subs.set(id, set)
      return () => set.delete(l)
    },
    onMeta(l: (m: SessionMeta) => void) {
      metaListeners.add(l)
      return () => metaListeners.delete(l)
    },
    onEvent(l: (row: EventRow) => void) {
      rowListeners.add(l)
      return () => rowListeners.delete(l)
    },
    listProjects: () => [{ id: 'p1', cwd: '/Users/landon/IdeaProjects/temp-code' }] as never,
    hasCompletedTurn: (id: string) => (events.get(id) ?? []).some((r) => r.event.type === 'turn-complete'),
    // A brief that arrived: a message sent, or its user row (the real registry writes the row with the send).
    hasUserText: (id: string) => sent.some((x) => x.id === id) || (events.get(id) ?? []).some((r) => r.event.type === 'user-text'),
    lastTurnStopped: () => false,
    turnStartedBy: () => 'thread' as const,
    // test seams
    append(id: string, event: AgentEvent) {
      const rows = events.get(id)!
      const row: EventRow = { sessionId: id, seq: rows.length + 1, ts: Date.now(), event }
      rows.push(row)
      for (const l of subs.get(id) ?? []) l(row)
      for (const l of rowListeners) l(row)
    },
    /** A row changed as the registry changes it: kept, and heard by its listeners. */
    patch(id: string, patch: Partial<SessionMeta>) {
      const meta = { ...sessions.get(id)!, ...patch }
      sessions.set(id, meta)
      for (const l of metaListeners) l(meta)
    },
    setStatus(id: string, status: SessionMeta['status']) {
      const meta = { ...sessions.get(id)!, status }
      sessions.set(id, meta)
      registry.append(id, { type: 'status', status } as AgentEvent)
      for (const l of metaListeners) l(meta)
    },
    sessions,
    sent,
    approvals,
    answers
  }
  return registry
}

function service(
  opts: {
    exists?: (p: string) => boolean
    link?: (m: string, p: unknown) => Promise<unknown>
    maxThreads?: (envId: string) => number
    managed?: () => { by: string; sector: string } | null
    ensureLinked?: ConstructorParameters<typeof CrossHostThreads>[0]['ensureLinked']
    startFromWip?: ConstructorParameters<typeof CrossHostThreads>[0]['startFromWip']
    seedNotes?: ConstructorParameters<typeof CrossHostThreads>[0]['seedNotes']
    digest?: (m: SessionMeta) => { digest: string; projectName: string | null }
    landing?: (sessionId: string) => string | null
    forwarded?: ConstructorParameters<typeof CrossHostThreads>[0]['forwarded']
    links?: ConstructorParameters<typeof CrossHostThreads>[0]['links']
    trustWorkStarter?: (host: string) => boolean
    /** the store of a host restarting on the same disk */
    settings?: Map<string, string>
    /** its threads' rows, there before it boots */
    rows?: Map<string, SessionMeta>
  } = {}
) {
  const settings = opts.settings ?? new Map<string, string>()
  const registry = fakeRegistry()
  for (const [id, meta] of opts.rows ?? []) registry.sessions.set(id, meta)
  const requests: { method: string; params: unknown }[] = []
  const pushed: string[] = []
  const svc = new CrossHostThreads({
    ...(opts.maxThreads ? { maxThreads: opts.maxThreads } : {}),
    ...(opts.managed ? { managed: opts.managed } : {}),
    ...(opts.ensureLinked ? { ensureLinked: opts.ensureLinked } : {}),
    ...(opts.startFromWip ? { startFromWip: opts.startFromWip } : {}),
    ...(opts.seedNotes ? { seedNotes: opts.seedNotes } : {}),
    ...(opts.digest ? { digest: opts.digest } : {}),
    ...(opts.landing ? { landing: opts.landing } : {}),
    ...(opts.forwarded ? { forwarded: opts.forwarded } : {}),
    ...(opts.links ? { links: opts.links } : {}),
    trustWorkStarter: opts.trustWorkStarter,
    environmentId: MAC,
    store: {
      getSetting: (k) => settings.get(k) ?? null,
      setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)),
      settingsWithPrefix: (p) => new Map([...settings].filter(([k]) => k.startsWith(p)))
    },
    registry: registry as never,
    environments: () => [{ id: BOX, name: 'box' }],
    link: () => async (method, params) => {
      requests.push({ method, params })
      return opts.link ? opts.link(method, params) : { ok: true }
    },
    pathMap: () => MAP,
    workRoot: () => '/Users/landon/IdeaProjects',
    exists: opts.exists ?? ((p) => p.startsWith('/Users/landon/IdeaProjects/temp-code')),
    worktree: async (cwd) => `${cwd}/.wt`,
    attachmentDirs: () => [],
    pushBranch: async (cwd, branch) => void pushed.push(`${cwd}:${branch}`),
    log: () => {}
  })
  return { svc, registry, settings, requests, pushed }
}
/** The owner's transport, saying (or not, an older Docket) that it applies a source's fence (CROSS_HOST_REACH). */
function saysReach(svc: CrossHostThreads, requests: { method: string; params: unknown }[], says: boolean | (() => boolean), up: () => boolean = () => true): void {
  const said = (): boolean => (typeof says === 'function' ? says() : says)
  ;(svc as unknown as { deps: { links: unknown } }).deps.links = {
    // As HostLinks answers: a host out of reach is reached by no way and says nothing.
    via: () => (up() ? 'link' : null),
    offers: (_id: string, what: string) => up() && (said() || what !== CROSS_HOST_REACH),
    call: async (_id: string, method: string, params: unknown) => {
      if (!up()) throw new Error('the link is down')
      requests.push({ method, params })
      return { ok: true }
    }
  }
}
const caller: CrossHostCaller = { environmentId: BOX, sessionId: 'box-thread', title: 'Box thread', permission: 'auto' }
const ctx = { from: BOX, callId: 'c1', deadlineAt: Date.now() + 120_000 }
const startArgs = { threadType: 'chat' as const, provider: 'claude' as const, firstMessage: 'hello', cwd: '/srv/agents/work/temp-code', workRoot: '/srv/agents/work' }

afterEach(() => vi.useRealTimers())

describe('CrossHostThreads', () => {
  it("a lost Work reply goes only to a caller that asks for it: an older caller gets the error it always got (Sol R16-O2)", async () => {
    const { svc } = service()
    svc.serveWork(async () => {
      throw Object.assign(new Error('The Windows VM is unreachable: the link dropped'), { unknownOutcome: true })
    })
    const call = { kind: 'call' as const, module: 'office', verb: 'rangeWrite', args: {} }
    const ask = { ...startArgs, firstMessage: '', cwd: '/' }
    // A current caller asked for the member and gets the loss as data (Sol R14-S1).
    const got = (await svc.handle('thread.start', { caller, args: { ...ask, work: { ...call, takesLost: true as const } } }, ctx)) as { work: { result: unknown; lost?: string } }
    expect(got.work.lost).toContain('The Windows VM is unreachable')
    // An older caller sent no `takesLost`: the error it always got, whose fixed sentence its own catch reads.
    await expect(svc.handle('thread.start', { caller, args: { ...ask, work: call } }, ctx)).rejects.toThrow('The Windows VM is unreachable')
  })

  it('thread.start runs the thread in the mapped checkout, under the project there, with the caller permission', async () => {
    const { svc, registry, settings } = service()
    const r = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string; cwd: string; projectId: string | null; cwdNote?: string }
    expect(r.cwd).toBe('/Users/landon/IdeaProjects/temp-code')
    expect(r.projectId).toBe('p1')
    expect(r.cwdNote).toBeUndefined()
    const meta = registry.get(r.sessionId)!
    expect(meta.parentId).toBeNull()
    expect(meta.threadType).toBe('chat')
    expect(meta.permission).toBe('auto')
    expect(registry.sent).toEqual([{ id: r.sessionId, text: 'hello' }])
    expect(settings.get(`${OWNER_PREFIX}${r.sessionId}`)).toBe(BOX)
  })
  it("thread.start stamps the box caller as the starter and carries the caller's batch (masterId) when one rides along", async () => {
    const { svc, registry } = service()
    const plain = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    expect(registry.get(plain.sessionId)).toMatchObject({ startedBy: 'box-thread', masterId: null })
    const inBatch = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    expect(registry.get(inBatch.sessionId)).toMatchObject({ startedBy: 'box-thread', masterId: 'box-master' })
  })
  it("R26, R32-O2: a thread.start for a batch whose master is on neither the caller's host nor this one is refused before anything is made or kept", async () => {
    const { svc, registry, settings } = service()
    const before = registry.sessions.size
    const kept = settings.size
    const THIRD = `env_${'t'.repeat(22)}`
    await expect(
      svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'farM', masterHost: THIRD } }, ctx)
    ).rejects.toThrow(`this batch's master is on ${THIRD}; start it on this host, or ask your master to start it there. Nothing was started.`)
    expect(registry.sessions.size).toBe(before)
    expect(settings.size).toBe(kept)
    // Its master on the caller's host: taken as before.
    const ok = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'farM', masterHost: BOX } }, ctx)) as { sessionId: string }
    expect(registry.get(ok.sessionId)).toMatchObject({ masterId: 'farM' })
  })
  it('a box path with no checkout here starts in the work root and says so', async () => {
    const { svc } = service({ exists: () => false })
    const r = (await svc.handle('thread.start', { caller, args: { ...startArgs, cwd: '/srv/agents/work/other' } }, ctx)) as { cwd: string; cwdNote?: string }
    expect(r.cwd).toBe('/Users/landon/IdeaProjects')
    expect(r.cwdNote).toContain('no checkout for /srv/agents/work/other')
    expect(r.cwdNote).toContain('looked for /Users/landon/IdeaProjects/other')
  })
  it('thread.spawn makes a child of the box thread, in a worktree for a writer', async () => {
    const { svc, registry } = service()
    const r = (await svc.handle(
      'thread.spawn',
      { caller, args: { provider: 'claude' as const, model: 'claude-sonnet-5-5', reasoning: 'medium' as const, context1m: false, agentType: 'implementer' as const, task: 'build it', title: 'build it', useWorktree: true, cwd: '/srv/agents/work/temp-code' } },
      ctx
    )) as { sessionId: string; cwd: string }
    const meta = registry.get(r.sessionId)!
    expect(meta.parentId).toBe('box-thread')
    expect(meta.agentType).toBe('implementer')
    expect(r.cwd).toBe('/Users/landon/IdeaProjects/temp-code/.wt')
    expect(registry.sent[0].text).toBe('build it')
  })
  it('thread.spawn from under a prototype marks the child: it lands nothing here, where its parent has no row', async () => {
    const { svc, registry, settings } = service()
    const spec = { provider: 'claude' as const, model: 'claude-sonnet-5-5', reasoning: 'medium' as const, context1m: false, agentType: 'implementer' as const, task: 'build look B', title: 'Look B', useWorktree: false, cwd: '/srv/agents/work/temp-code' }
    // The mark is there when the first message goes in: no call of the child's first turn comes before it.
    const atFirstSend: boolean[] = []
    const send = registry.send
    registry.send = async (id: string, text: string) => {
      atFirstSend.push(settings.has(`${NO_MERGE_PREFIX}${id}`))
      return send(id, text)
    }
    const marked = (await svc.handle('thread.spawn', { caller, args: { ...spec, noMerge: true } }, ctx)) as { sessionId: string }
    expect(atFirstSend).toEqual([true])
    const plain = (await svc.handle('thread.spawn', { caller, args: spec }, ctx)) as { sessionId: string }
    expect(settings.get(`${NO_MERGE_PREFIX}${marked.sessionId}`)).toBe('1')
    expect(settings.has(`${NO_MERGE_PREFIX}${plain.sessionId}`)).toBe(false)
    const deps = { get: (id: string) => registry.get(id), getSetting: (key: string) => settings.get(key) ?? null }
    expect(landsNothing(registry.get(marked.sessionId)!, deps)).toBe(true)
    expect(landsNothing(registry.get(plain.sessionId)!, deps)).toBe(false)
  })
  it('thread.spawn with autoTitle titles the child from its task here; without it, the given title stands', async () => {
    const { svc, registry } = service()
    const titled: { id: string; text: string }[] = []
    Object.assign(registry, { titleFromTask: (id: string, text: string) => titled.push({ id, text }) })
    const spec = { provider: 'claude' as const, model: 'claude-sonnet-5-5', reasoning: 'medium' as const, context1m: false, agentType: 'explorer' as const, useWorktree: false, cwd: '/srv/agents/work/temp-code' }
    const auto = (await svc.handle('thread.spawn', { caller, args: { ...spec, task: 'look\nhard', title: 'look', autoTitle: true } }, ctx)) as { sessionId: string }
    expect(titled).toEqual([{ id: auto.sessionId, text: 'look\nhard' }])
    await svc.handle('thread.spawn', { caller, args: { ...spec, task: 'look', title: 'Review the flow' } }, ctx)
    expect(titled).toHaveLength(1)
  })
  it('a start or a spawn whose first message is refused leaves no thread here and is the tool error', async () => {
    const { svc, registry } = service()
    registry.refuse = 'refused: the project is moving'
    await expect(svc.handle('thread.start', { caller, args: startArgs }, ctx)).rejects.toThrow('the project is moving')
    await expect(
      svc.handle(
        'thread.spawn',
        { caller, args: { provider: 'claude' as const, model: 'claude-sonnet-5-5', reasoning: 'medium' as const, context1m: false, agentType: 'explorer' as const, task: 'look', title: 'look', useWorktree: false, cwd: '/srv/agents/work/temp-code' } },
        ctx
      )
    ).rejects.toThrow('the project is moving')
    expect(registry.list()).toEqual([])
    expect(svc.liveThreadsOf(BOX)).toBe(0)
  })
  it('counts a host’s live threads from the rows as they are, never decorating every thread', async () => {
    const { svc, registry } = service({ maxThreads: () => 4 })
    await svc.handle('thread.start', { caller, args: startArgs }, ctx)
    const b = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    const rows = registry.list
    let raw = 0
    Object.assign(registry, {
      listRaw: () => (raw++, rows()),
      list: () => {
        throw new Error('list decorates every thread')
      }
    })
    for (let i = 0; i < 50; i++) expect(svc.liveThreadsOf(BOX)).toBe(2)
    expect(raw).toBe(50)
    registry.setStatus(b.sessionId, 'idle')
    expect(svc.callerCap(b.sessionId)!.live().has(b.sessionId)).toBe(false)
  })
  it("past the Mac bridge's thread cap a start or a spawn is made and held in line here by its owner; only a cap of 0 refuses", async () => {
    let max = 2
    const { svc, registry, settings } = service({ maxThreads: () => max })
    // The owner mark is written before the row, so the scheduler reads it as the row is made.
    const ownerAtCreate: (string | null)[] = []
    const create = registry.create
    registry.create = async (raw) => (ownerAtCreate.push(svc.ownerOf(raw.id as string)), create(raw))
    const spawnArgs = { provider: 'claude' as const, model: 'claude-sonnet-5-5', reasoning: 'medium' as const, context1m: false, agentType: 'explorer' as const, task: 'look', title: 'look', useWorktree: false, cwd: '/srv/agents/work/temp-code' }
    const a = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    await svc.handle('thread.start', { caller, args: startArgs }, ctx)
    const c = (await svc.handle('thread.spawn', { caller, args: spawnArgs }, ctx)) as { sessionId: string }
    expect(ownerAtCreate).toEqual([BOX, BOX, BOX])
    // What the cap counts: the threads this host started here that are live now.
    expect(svc.liveThreadsOf(BOX)).toBe(3)
    expect(svc.liveThreadsOf('env_other')).toBe(0)
    const cap = svc.callerCap(c.sessionId)!
    expect({ key: cap.key, max: cap.max }).toEqual({ key: BOX, max: 2 })
    registry.setStatus(a.sessionId, 'idle')
    expect([...cap.live()]).not.toContain(a.sessionId)
    expect(svc.callerCap('own-thread')).toBeNull()
    max = 0
    await expect(svc.handle('thread.start', { caller, args: startArgs }, ctx)).rejects.toThrow(/this computer takes no threads from box/)
    await expect(svc.handle('thread.spawn', { caller, args: spawnArgs }, ctx)).rejects.toThrow(/Threads at once/)
    expect(registry.list()).toHaveLength(3)
    // A start whose row is never made takes its owner mark back.
    max = 2
    registry.refuse = 'refused: the project is moving'
    await expect(svc.handle('thread.start', { caller, args: startArgs }, ctx)).rejects.toThrow('the project is moving')
    expect([...settings.keys()].filter((k) => k.startsWith(OWNER_PREFIX))).toHaveLength(3)
  })
  it('refuses a caller from another host, and a thread this host did not start', async () => {
    const { svc, registry } = service()
    await expect(svc.handle('thread.start', { caller, args: startArgs }, { ...ctx, from: 'env_other' })).rejects.toThrow('does not know that host')
    await expect(svc.handle('thread.start', { caller: { ...caller, environmentId: MAC }, args: startArgs }, ctx)).rejects.toThrow('another host as its caller')
    const own = await registry.create({ provider: 'claude', cwd: '/x', permission: 'safe' })
    await expect(svc.handle('thread.send', { caller, args: { sessionId: own.id, message: 'hi' } }, ctx)).rejects.toThrow('not a thread this host started')
  })
  it('thread.wait settles when the status leaves running, and answers unsettled at the deadline', async () => {
    const { svc, registry } = service()
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    const early = (await svc.handle('thread.wait', { caller, args: { sessionId, deadlineMs: 50 } }, ctx)) as { settled: boolean; status: string }
    expect(early).toMatchObject({ settled: false, status: 'running' })
    const waiting = svc.handle('thread.wait', { caller, args: { sessionId, deadlineMs: 5_000 } }, ctx) as Promise<{ settled: boolean; status: string; reply: string }>
    registry.append(sessionId, { type: 'assistant-text', text: 'done here' } as AgentEvent)
    registry.setStatus(sessionId, 'idle')
    expect(await waiting).toMatchObject({ settled: true, status: 'idle', reply: 'done here' })
  })
  it('thread.events is bounded and trimmed; thread.list names only this host threads', async () => {
    const { svc, registry } = service()
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    for (let i = 0; i < 5; i++) registry.append(sessionId, { type: 'assistant-text', text: 'z'.repeat(5_000) } as AgentEvent)
    const range = vi.spyOn(registry, 'eventsRange')
    vi.spyOn(registry, 'eventsAfter').mockImplementation(() => { throw new Error('whole log read') })
    const r = (await svc.handle('thread.events', { caller, args: { sessionId, afterSeq: 1, limit: 2 } }, ctx)) as { rows: { seq: number; event: { text: string } }[]; lastSeq: number }
    expect(r.rows.map((x) => x.seq)).toEqual([2, 3])
    expect(r.rows[0].event.text.length).toBeLessThan(4_100)
    expect(r.lastSeq).toBe(6)
    expect(range).toHaveBeenCalledWith(sessionId, 1, 2)
    const list = (await svc.handle('thread.list', { caller, args: {} }, ctx)) as { sessionId: string; parentSessionId: string | null }[]
    expect(list.map((s) => s.sessionId)).toEqual([sessionId])
  })
  it('thread.check, thread.wait and thread.answer read a 50,000-row log from its end, never whole', async () => {
    const { svc, registry } = service()
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    for (let n = 0; (registry.lastEvents(sessionId, 1)[0]?.seq ?? 0) < 49_000; n++) {
      registry.append(sessionId, { type: 'user-text', text: `task ${n}` } as AgentEvent)
      for (let i = 0; i < 24; i++) {
        registry.append(sessionId, { type: 'tool-call', callId: `c${n}-${i}`, name: 'Bash', input: { command: `step ${i}` } } as AgentEvent)
        registry.append(sessionId, { type: 'tool-result', callId: `c${n}-${i}`, output: 'ok' } as AgentEvent)
      }
      registry.append(sessionId, { type: 'assistant-text', text: `reply ${n}` } as AgentEvent)
      registry.append(sessionId, { type: 'turn-complete' } as AgentEvent)
    }
    registry.append(sessionId, { type: 'user-text', text: 'one more' } as AgentEvent)
    registry.append(sessionId, { type: 'assistant-text', text: 'reply last' } as AgentEvent)
    registry.append(sessionId, { type: 'question-request', requestId: 'q1', questions: [] } as AgentEvent)
    registry.append(sessionId, { type: 'status', status: 'waiting' } as AgentEvent)
    registry.setStatus(sessionId, 'waiting')
    const whole = registry.eventsAfter(sessionId, 0)
    let read = 0
    const count = (rows: EventRow[]): EventRow[] => ((read += rows.length), rows)
    const last = registry.lastEvents
    const range = registry.eventsRange
    vi.spyOn(registry, 'lastEvents').mockImplementation((id, limit) => count(last(id, limit)))
    vi.spyOn(registry, 'eventsRange').mockImplementation((id, after, limit) => count(range(id, after, limit)))
    vi.spyOn(registry, 'eventsAfter').mockImplementation(() => { throw new Error('whole log read') })
    // A 50-row turn and the page before it: a few hundred rows a read.
    const ceiling = 1_000
    const check = (await svc.handle('thread.check', { caller, args: { sessionId } }, ctx)) as { pending: { requestId: string }; settleSeq: number }
    expect(check.pending).toMatchObject({ requestId: 'q1' })
    expect(check.settleSeq).toBe(settleSeqOf(whole))
    expect(read).toBeLessThan(ceiling)
    read = 0
    const wait = (await svc.handle('thread.wait', { caller, args: { sessionId, deadlineMs: 50 } }, ctx)) as { pending: { requestId: string }; reply: string }
    expect(wait).toMatchObject({ pending: { requestId: 'q1' } })
    expect(wait.reply).toBe('reply last')
    expect(read).toBeLessThan(ceiling)
    read = 0
    expect(await svc.handle('thread.answer', { caller, args: { sessionId, requestId: 'q1', answers: [['a']] } }, ctx)).toEqual({ ok: true, kind: 'question' })
    expect(read).toBeLessThan(ceiling)
  })
  it('thread.read answers the digest of any thread here, not only one the caller started', async () => {
    const { svc, registry } = service({ digest: (m) => ({ digest: `# ${m.title}`, projectName: 'temp-code' }) })
    const own = await registry.create({ provider: 'claude', cwd: '/Users/landon/IdeaProjects/temp-code', title: 'Mac own' })
    expect(await svc.handle('thread.read', { caller, args: { sessionId: own.id } }, ctx)).toEqual({
      sessionId: own.id,
      title: 'Mac own',
      projectName: 'temp-code',
      digest: '# Mac own',
      fenced: false
    })
    // The source's fence rides along: the reader keeps a marked thread's digest inline (R1-S3).
    registry.sessions.set(own.id, { ...registry.get(own.id)!, linkFrom: { host: BOX, workspaceId: 'job', by: 'thread' } } as SessionMeta)
    expect(await svc.handle('thread.read', { caller, args: { sessionId: own.id } }, ctx)).toMatchObject({ fenced: true })
    await expect(svc.handle('thread.read', { caller, args: { sessionId: 'nope' } }, ctx)).rejects.toThrow('unknown thread')
    // thread.events still refuses a thread the caller did not start.
    await expect(svc.handle('thread.events', { caller, args: { sessionId: own.id } }, ctx)).rejects.toThrow()
  })
  it('thread.read is refused on a host with no digest reader', async () => {
    const { svc, registry } = service()
    const own = await registry.create({ provider: 'claude', cwd: '/x', title: 'T' })
    await expect(svc.handle('thread.read', { caller, args: { sessionId: own.id } }, ctx)).rejects.toThrow('cannot read threads')
  })
  it('a message its harness has not taken yet: a caller that asks early hears its name and asks for the rest; an older caller waits', async () => {
    const { svc, registry } = service()
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    let end = (_kind: 'sent' | 'failed'): void => {}
    Object.assign(registry, {
      queueAdd: () => ({ kind: 'steered', id: 'q' }),
      queueSteer: async () => 'sent',
      steerOutcome: () => new Promise((resolve) => (end = resolve))
    })
    const send = (args: Record<string, unknown>): Promise<unknown> => svc.handle('thread.send', { caller, args: { sessionId, message: 'go on', ...args } }, ctx) as Promise<unknown>
    const first = (await send({ early: true })) as { went: string }
    expect(first).toEqual({ ok: true, kind: 'sent', went: expect.any(String) })
    const asked = send({ outcomeOf: first.went })
    end('sent')
    expect(await asked).toEqual({ ok: true, kind: 'sent' })
    const second = (await send({ early: true })) as { went: string }
    end('failed')
    await expect(send({ outcomeOf: second.went })).rejects.toThrow('not delivered')
    // A name this process never gave (it restarted) is said so, never read as delivered.
    await expect(send({ outcomeOf: 'gone' })).rejects.toThrow('its host restarted')
    let answered = false
    const old = send({}).then((r) => ((answered = true), r))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(answered).toBe(false)
    end('sent')
    expect(await old).toEqual({ ok: true, kind: 'sent' })
  })
  it('requires a durable press stamp before a far answer or message, including a forward', async () => {
    const { svc, registry } = service()
    const { sessionId } = await svc.handle('thread.start', { caller, args: startArgs }, ctx) as { sessionId: string }
    const protectedCaller = { ...caller, projectPress: true as const }
    const send = () => svc.handle('thread.send', { caller: protectedCaller, args: { sessionId, message: 'later' } }, ctx)
    const before = registry.sent.length
    await expect(send()).rejects.toThrow(/approval/)
    expect(registry.sent).toHaveLength(before)
    const admit = vi.fn(() => {
      expect(registry.answers).toHaveLength(0)
      expect(registry.sent).toHaveLength(before)
    })
    Object.assign(registry, { admitThreadWrite: admit })
    registry.append(sessionId, { type: 'question-request', requestId: 'q1', questions: [] } as AgentEvent)
    await svc.handle('thread.answer', { caller: protectedCaller, args: { sessionId, requestId: 'q1', answers: [['ok']] } }, ctx)
    expect(admit).toHaveBeenCalledWith(sessionId, true)
    expect(registry.answers).toHaveLength(1)
    admit.mockImplementation(() => { throw new Error('moving') })
    await expect(send()).rejects.toThrow('moving')
    expect(registry.sent).toHaveLength(before)
  })

  it('thread.answer decides an approval with allow and a question with answers', async () => {
    const { svc, registry } = service()
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    registry.append(sessionId, { type: 'approval-request', requestId: 'r1', toolName: 'Bash' } as AgentEvent)
    await expect(svc.handle('thread.answer', { caller, args: { sessionId, requestId: 'r1', answers: [['x']] } }, ctx)).rejects.toThrow('pass allow')
    expect(await svc.handle('thread.answer', { caller, args: { sessionId, requestId: 'r1', allow: true } }, ctx)).toEqual({ ok: true, kind: 'approval' })
    expect(registry.approvals).toEqual([{ id: sessionId, requestId: 'r1', allow: true }])
    registry.append(sessionId, { type: 'approval-resolved', requestId: 'r1' } as AgentEvent)
    registry.append(sessionId, { type: 'question-request', requestId: 'q1', questions: [] } as AgentEvent)
    await expect(svc.handle('thread.answer', { caller, args: { sessionId, requestId: 'wrong', answers: [['a']] } }, ctx)).rejects.toThrow('not this thread')
    expect(await svc.handle('thread.answer', { caller, args: { sessionId, requestId: 'q1', answers: [['a']] } }, ctx)).toEqual({ ok: true, kind: 'question' })
    expect(registry.answers).toEqual([{ id: sessionId, requestId: 'q1', answers: [['a']] }])
  })
  it('thread.answer never allows an add-on card, a parent model being no person; it may deny one', async () => {
    const { svc, registry } = service()
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    registry.append(sessionId, { type: 'approval-request', requestId: 'r1', toolName: 'mcp__app__addon_add' } as AgentEvent)
    await expect(svc.handle('thread.answer', { caller, args: { sessionId, requestId: 'r1', allow: true } }, ctx)).rejects.toThrow(
      'forbidden: approving an add-on needs a person with an admin key'
    )
    expect(registry.approvals).toEqual([])
    expect(await svc.handle('thread.answer', { caller, args: { sessionId, requestId: 'r1', allow: false } }, ctx)).toEqual({ ok: true, kind: 'approval' })
    expect(registry.approvals).toEqual([{ id: sessionId, requestId: 'r1', allow: false }])
  })
  it("a batch thread's status and decisions are told to its master's host as crossHost.status, each once and in order", async () => {
    const { svc, registry, requests } = service()
    const { sessionId } = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'master-1' } }, ctx)) as { sessionId: string }
    const said = () => requests.filter((r) => r.method === 'crossHost.status').map((r) => r.params as { kind: string; text: string; masterId: string; sessionId: string; from: string })
    registry.append(sessionId, { type: 'status-update', line: 'The list is built; wiring the rows.' } as AgentEvent)
    registry.append(sessionId, { type: 'notice', kind: 'away', message: 'Decision: used tabs', away: { kind: 'decision', text: 'Used tabs, the repo\'s style.' } } as AgentEvent)
    // A cleared line, a row of another type and a thread of no batch say nothing.
    registry.append(sessionId, { type: 'status-update', line: '' } as AgentEvent)
    registry.append(sessionId, { type: 'assistant-text', text: 'hello' } as AgentEvent)
    const plain = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    registry.append(plain.sessionId, { type: 'status-update', line: 'Not in a batch.' } as AgentEvent)
    await new Promise((r) => setTimeout(r, 0))
    expect(said()).toEqual([
      expect.objectContaining({ from: MAC, sessionId, masterId: 'master-1', kind: 'thread-status', text: 'The list is built; wiring the rows.' }),
      expect.objectContaining({ kind: 'decision', text: "Used tabs, the repo's style." })
    ])
    // Each carries its row's place in the transcript here (R1-S7).
    expect(said().map((l) => typeof (l as { seq?: number }).seq)).toEqual(['number', 'number'])
  })
  it('what a batch thread said and its owner had not taken outlives a restart, and goes once the link is up, each line with its row', async () => {
    const settings = new Map<string, string>()
    const first = service({ settings, link: async () => Promise.reject(new Error('the link is down')) })
    const { sessionId } = (await first.svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'master-1' } }, ctx)) as { sessionId: string }
    first.registry.append(sessionId, { type: 'status-update', line: 'First.' } as AgentEvent)
    first.registry.append(sessionId, { type: 'status-update', line: 'Second.' } as AgentEvent)
    await new Promise((r) => setTimeout(r, 0))
    expect(JSON.parse(settings.get(UNSAID_KEY)!)[BOX].map((l: { text: string }) => l.text)).toEqual(['First.', 'Second.'])
    first.svc.close()
    // The host restarts on the same disk with the link up: what was held goes by itself, oldest first.
    const again = service({ settings })
    await new Promise((r) => setTimeout(r, 0))
    const told = again.requests.filter((r) => r.method === 'crossHost.status').map((r) => r.params as { text: string; seq?: number })
    expect(told.map((l) => l.text)).toEqual(['First.', 'Second.'])
    expect(told.every((l) => typeof l.seq === 'number')).toBe(true)
    expect(told[0].seq! < told[1].seq!).toBe(true)
    // Taken: nothing is left on disk.
    expect(settings.has(UNSAID_KEY)).toBe(false)
  })

  it("a thread its owner has not finished taking in holds back its own lines, in order, while the other threads' go (R2-S4)", async () => {
    vi.useFakeTimers()
    let joined = false
    let joining = ''
    const { svc, registry, requests } = service({ link: async (method, params) => (method === 'crossHost.status' && (params as { sessionId: string }).sessionId === joining && !joined ? { ok: true, later: true } : { ok: true }) })
    const a = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'master-1' } }, ctx)) as { sessionId: string }
    const b = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'master-1' } }, ctx)) as { sessionId: string }
    joining = a.sessionId
    const told = () => requests.filter((r) => r.method === 'crossHost.status').map((r) => (r.params as { text: string }).text)
    registry.append(a.sessionId, { type: 'status-update', line: 'A one.' } as AgentEvent)
    registry.append(a.sessionId, { type: 'status-update', line: 'A two.' } as AgentEvent)
    registry.append(b.sessionId, { type: 'status-update', line: 'B one.' } as AgentEvent)
    await vi.advanceTimersByTimeAsync(1)
    // A's first line was asked again; its second waits behind it, unsent. B's went.
    expect(told()).toEqual(['A one.', 'B one.'])
    // The owner takes A in: the retry sends A's lines, oldest first.
    joined = true
    requests.length = 0
    await vi.advanceTimersByTimeAsync(31_000)
    expect(told()).toEqual(['A one.', 'A two.'])
  })

  it('what a batch thread said while the link was down goes, oldest first, by itself once the link is back, and ahead of a settle', async () => {
    vi.useFakeTimers()
    let down = true
    const { svc, registry, requests } = service({
      link: async (method) => {
        if (down && method === 'crossHost.status') throw new Error('the link is down')
        return { ok: true }
      }
    })
    const told = () => requests.filter((r) => r.method === 'crossHost.status' || r.method === 'crossHost.settled').map((r) => (r.method === 'crossHost.settled' ? 'settled' : (r.params as { text: string }).text))
    const { sessionId } = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'master-1' } }, ctx)) as { sessionId: string }
    registry.append(sessionId, { type: 'status-update', line: 'First.' } as AgentEvent)
    registry.append(sessionId, { type: 'status-update', line: 'Second.' } as AgentEvent)
    await vi.advanceTimersByTimeAsync(1)
    // The link comes back with nothing new said: the held lines are tried again by themselves.
    down = false
    requests.length = 0
    await vi.advanceTimersByTimeAsync(31_000)
    expect(told()).toEqual(['First.', 'Second.'])
    // Down again: a line is held, and the settle that follows sends it first.
    down = true
    requests.length = 0
    registry.append(sessionId, { type: 'status-update', line: 'Third.' } as AgentEvent)
    await vi.advanceTimersByTimeAsync(1)
    down = false
    requests.length = 0
    registry.append(sessionId, { type: 'turn-complete' } as AgentEvent)
    registry.setStatus(sessionId, 'idle')
    await vi.advanceTimersByTimeAsync(500)
    expect(told()).toEqual(['Third.', 'settled'])
    // A retry that finds nothing left to send leaves nothing behind: the next line still goes.
    down = true
    registry.append(sessionId, { type: 'status-update', line: 'Fourth.' } as AgentEvent)
    await vi.advanceTimersByTimeAsync(1)
    down = false
    registry.append(sessionId, { type: 'status-update', line: 'Fifth.' } as AgentEvent)
    await vi.advanceTimersByTimeAsync(1)
    requests.length = 0
    await vi.advanceTimersByTimeAsync(31_000)
    registry.append(sessionId, { type: 'status-update', line: 'Sixth.' } as AgentEvent)
    await vi.advanceTimersByTimeAsync(1)
    expect(told()).toEqual(['Sixth.'])
    svc.close()
  })
  it('a read of a thread this host resumes by itself says so, so its owner neither counts it done nor asks to fix it (R1-S8)', async () => {
    const { svc, registry } = service()
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    registry.setStatus(sessionId, 'idle')
    registry.resuming.add(sessionId)
    expect(await svc.handle('thread.check', { caller, args: { sessionId } }, ctx)).toMatchObject({ sessionId, resumes: true })
    registry.resuming.delete(sessionId)
    expect(await svc.handle('thread.check', { caller, args: { sessionId } }, ctx)).not.toHaveProperty('resumes')
  })
  it('a read carries two facts: no turn completed (`kickoff`, as every reader before round 16 holds the end on) and the brief arrived (`briefIn`); a prior owner holds every first turn that ended without completing (R16-S1, R16-S2; R15-S1 and R3-S1 before it)', async () => {
    const { svc, registry } = service()
    /** the owner before round 15 (608b89cc9 batch.ts memberDone), for an ordinary thread: done only with no `kickoff`,
     *  idle or done, and no landing, resume or failure */
    const priorDone = (r: Record<string, unknown>): boolean => !r.kickoff && (r.status === 'idle' || r.status === 'done') && !r.landing && !r.resumes && !r.failed
    const read = async (sessionId: string) => (await svc.handle('thread.check', { caller, args: { sessionId } }, ctx)) as Record<string, unknown>
    // A board's add whose brief is on its way: the thread is made, and no message has reached it yet.
    const send = registry.send
    registry.send = async () => {}
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    registry.send = send
    registry.setStatus(sessionId, 'idle')
    expect(await read(sessionId)).toMatchObject({ sessionId, kickoff: true })
    expect(await read(sessionId)).not.toHaveProperty('briefIn')
    // The brief arrives and its turn ends with no completion, failure or Stop (a restart under an approval wait).
    registry.append(sessionId, { type: 'user-text', text: 'the brief' } as AgentEvent)
    registry.setStatus(sessionId, 'running')
    registry.setStatus(sessionId, 'idle')
    const nothing = await read(sessionId)
    expect(nothing).toMatchObject({ kickoff: true, briefIn: true })
    expect(nothing).not.toHaveProperty('failed')
    expect(nothing).not.toHaveProperty('stopped')
    expect(priorDone(nothing)).toBe(false)
    // His Stop ended it.
    Object.assign(registry, { lastTurnStopped: (id: string) => id === sessionId })
    const stopped = await read(sessionId)
    expect(stopped).toMatchObject({ kickoff: true, briefIn: true, stopped: true })
    expect(priorDone(stopped)).toBe(false)
    Object.assign(registry, { lastTurnStopped: () => false })
    // The provider erred.
    registry.sessions.set(sessionId, { ...registry.get(sessionId)!, failure: { kind: 'unknown', account: null, summary: 'API error 500', cause: '500' } } as unknown as SessionMeta)
    const failed = await read(sessionId)
    expect(failed).toMatchObject({ kickoff: true, briefIn: true, failed: true })
    expect(priorDone(failed)).toBe(false)
    // A turn completes: neither fact is said, and every reader counts it.
    registry.sessions.set(sessionId, { ...registry.get(sessionId)!, failure: null } as unknown as SessionMeta)
    registry.append(sessionId, { type: 'turn-complete' } as AgentEvent)
    const done = await read(sessionId)
    expect(done).not.toHaveProperty('kickoff')
    expect(done).not.toHaveProperty('briefIn')
    expect(priorDone(done)).toBe(true)
  })
  it('the at-rest archive refuses a thread whose first turn did not complete, by the same decision: an ordinary one ended with nothing or stopped, and a prototype his Stop ended (R16-S1, R16-S3)', async () => {
    const { svc, registry } = service()
    const reg = registry as typeof registry & { setArchived(id: string, on: boolean): Promise<void> }
    reg.setArchived = async (id, on) => void registry.sessions.set(id, { ...registry.sessions.get(id)!, archived: on })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    registry.setStatus(sessionId, 'idle')
    const archive = () => svc.handle('thread.archive', { caller, args: { sessionId, atRest: true } }, ctx)
    await expect(archive()).rejects.toThrow('its first turn did not complete on its host')
    Object.assign(registry, { lastTurnStopped: (id: string) => id === sessionId })
    await expect(archive()).rejects.toThrow('it was stopped before a turn completed')
    expect(registry.get(sessionId)!.archived).toBe(false)
    // A completed turn, then a later turn stopped: done there, as here, and archived.
    Object.assign(registry, { lastTurnStopped: () => false })
    registry.append(sessionId, { type: 'turn-complete' } as AgentEvent)
    await archive()
    expect(registry.get(sessionId)!.archived).toBe(true)
  })
  it('a read says his Stop ended the last turn only while no turn has completed, as its owner judges a thread of its own; an older host says nothing (M-A18s)', async () => {
    const { svc, registry } = service()
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    let stopped = true
    Object.assign(registry, { lastTurnStopped: (id: string) => stopped && id === sessionId })
    registry.setStatus(sessionId, 'idle')
    expect(await svc.handle('thread.check', { caller, args: { sessionId } }, ctx)).toMatchObject({ sessionId, stopped: true })
    // A message and a completed turn: no longer.
    stopped = false
    registry.append(sessionId, { type: 'turn-complete' } as AgentEvent)
    expect(await svc.handle('thread.check', { caller, args: { sessionId } }, ctx)).not.toHaveProperty('stopped')
    // Stopped again after a completed turn: done there, as here, so not said.
    stopped = true
    expect(await svc.handle('thread.check', { caller, args: { sessionId } }, ctx)).not.toHaveProperty('stopped')
  })
  it("a settle's wait answer and its push 300 ms on name the same settle, by the status row it settled on (A R4-S1)", async () => {
    vi.useFakeTimers()
    const { svc, registry, requests } = service()
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    registry.setStatus(sessionId, 'running')
    const waiting = svc.handle('thread.wait', { caller, args: { sessionId, deadlineMs: 60_000 } }, { ...ctx, deadlineAt: Date.now() + 120_000 }) as Promise<{ settled: boolean; at: number; settleSeq?: number }>
    await vi.advanceTimersByTimeAsync(1)
    registry.setStatus(sessionId, 'idle')
    const answer = await waiting
    expect(answer.settled).toBe(true)
    expect(answer.settleSeq).toBe(registry.eventsAfter(sessionId, 0).at(-1)!.seq)
    expect(requests.filter((r) => r.method === 'crossHost.settled')).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(500)
    const [push] = requests.filter((r) => r.method === 'crossHost.settled').map((r) => r.params as { at: number; settleSeq?: number })
    // The other host's real order: the push comes after the answer, read later, and names the same settle.
    expect(push.at).toBeGreaterThan(answer.at)
    expect(push.settleSeq).toBe(answer.settleSeq)
    // A check of the settled thread names it too.
    expect(await svc.handle('thread.check', { caller, args: { sessionId } }, ctx)).toMatchObject({ settleSeq: answer.settleSeq })
    svc.close()
  })

  it("a fenced thread's settle carries its reply to an owner that applies its fence, and its state alone to an older owner; its posts reach only the first (A R7-S5, R7-S8)", async () => {
    vi.useFakeTimers()
    for (const owner of ['new', 'old'] as const) {
      const { svc, registry, requests } = service()
      saysReach(svc, requests, owner === 'new')
      const { sessionId } = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'master-1' } }, ctx)) as { sessionId: string }
      // A Work thread a Work thread started here, with the code link mark it carried (A R6-S2): inside the fence.
      registry.sessions.set(sessionId, { ...registry.get(sessionId)!, scope: 'work', linkFrom: { host: BOX, workspaceId: 'w-site', by: 'thread' } } as SessionMeta)
      registry.setStatus(sessionId, 'running')
      registry.append(sessionId, { type: 'status-update', line: 'Acme agreed to 40k.' } as AgentEvent)
      registry.append(sessionId, { type: 'assistant-text', text: 'The deck for Acme is saved.' } as AgentEvent)
      registry.append(sessionId, { type: 'turn-complete' } as AgentEvent)
      registry.setStatus(sessionId, 'idle')
      await vi.advanceTimersByTimeAsync(31_000)
      const settled = requests.filter((r) => r.method === 'crossHost.settled').map((r) => r.params as { reply: string })
      const posts = requests.filter((r) => r.method === 'crossHost.status')
      if (owner === 'new') {
        expect(settled.at(-1)!.reply).toContain('The deck for Acme is saved.')
        expect(posts).toHaveLength(1)
      } else {
        expect(settled.at(-1)!.reply).toBe('')
        expect(posts).toHaveLength(0)
      }
      svc.close()
    }
  })

  it("a fenced thread's post made while its owner's link is down waits on disk, and goes when the link comes back with an owner that applies the fence; one that does not gets none (A R8-S2)", async () => {
    vi.useFakeTimers()
    for (const back of ['reach', 'older'] as const) {
      let up = false
      const { svc, registry, requests } = service()
      saysReach(svc, requests, () => back === 'reach', () => up)
      const { sessionId } = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'master-1' } }, ctx)) as { sessionId: string }
      registry.sessions.set(sessionId, { ...registry.get(sessionId)!, scope: 'work', linkFrom: { host: BOX, workspaceId: 'w-site', by: 'thread' } } as SessionMeta)
      // The box deploys: its link is down while the thread posts.
      registry.append(sessionId, { type: 'status-update', line: 'Deck saved; waiting on slide 4.' } as AgentEvent)
      await vi.advanceTimersByTimeAsync(1)
      expect(requests.filter((r) => r.method === 'crossHost.status')).toHaveLength(0)
      up = true
      await vi.advanceTimersByTimeAsync(31_000)
      const posts = requests.filter((r) => r.method === 'crossHost.status').map((r) => (r.params as { text: string }).text)
      expect(posts).toEqual(back === 'reach' ? ['Deck saved; waiting on slide 4.'] : [])
      svc.close()
    }
  })

  it("a watching thread's give-up reaches its owner, after a link that was down comes back (R1-S8)", async () => {
    vi.useFakeTimers()
    let down = true
    const { svc, registry, requests, settings } = service({
      link: async (method) => {
        if (down && method === 'crossHost.settled') throw new Error('the link is down')
        return { ok: true }
      }
    })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    // Its background work keeps it watching while the host resumes it, until the host gives up.
    registry.setStatus(sessionId, 'watching')
    registry.resuming.add(sessionId)
    registry.endResume(sessionId)
    await vi.advanceTimersByTimeAsync(1)
    expect(requests.filter((r) => r.method === 'crossHost.settled')).toHaveLength(1)
    expect([...settings.keys()].some((k) => k.endsWith(sessionId) && k.includes('gaveUp'))).toBe(true)
    down = false
    await vi.advanceTimersByTimeAsync(31_000)
    const settled = requests.filter((r) => r.method === 'crossHost.settled')
    expect(settled).toHaveLength(2)
    expect(settled[1].params).toMatchObject({ sessionId, status: 'watching' })
    expect([...settings.keys()].some((k) => k.includes('gaveUp'))).toBe(false)
    await vi.advanceTimersByTimeAsync(31_000)
    expect(requests.filter((r) => r.method === 'crossHost.settled')).toHaveLength(2)
    svc.close()
  })
  it('the give-up names its stop, the failure and the tries; a retry for a stop a newer one replaced is dropped (R2-S9)', async () => {
    vi.useFakeTimers()
    let down = true
    const { svc, registry, requests } = service({
      link: async (method) => {
        if (down && method === 'crossHost.settled') throw new Error('the link is down')
        return { ok: true }
      }
    })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    registry.setStatus(sessionId, 'idle')
    registry.stops.set(sessionId, `${sessionId}:1`)
    registry.endResume(sessionId)
    await vi.advanceTimersByTimeAsync(1)
    expect(requests.filter((r) => r.method === 'crossHost.settled').at(-1)?.params).toMatchObject({ gaveUp: { stop: `${sessionId}:1` } })
    // A newer stop before the retry: the old word is dropped, never sent.
    registry.stops.set(sessionId, `${sessionId}:2`)
    down = false
    await vi.advanceTimersByTimeAsync(31_000)
    expect(requests.filter((r) => r.method === 'crossHost.settled' && (r.params as { gaveUp?: unknown }).gaveUp)).toHaveLength(1)
    svc.close()
  })
  it('a linked Work thread\'s give-up keeps to the status rule toward an owner that does not apply its fence: no failure words cross the link (R4-S5, A R7-S5)', async () => {
    vi.useFakeTimers()
    const { svc, registry, requests } = service()
    saysReach(svc, requests, false)
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    const linked = { ...registry.sessions.get(sessionId)!, scope: 'work', linkFrom: { host: BOX, workspaceId: 'job', by: 'thread' as const }, failure: { kind: 'rate_limited', account: 'work@purdue.edu', summary: 'work@purdue.edu hit its 5-hour limit', cause: 'c.', resume: { made: 3, state: 'spent', why: 'cap', sent: 3 } } }
    registry.sessions.set(sessionId, linked as never)
    registry.setStatus(sessionId, 'idle')
    registry.endResume(sessionId)
    await vi.advanceTimersByTimeAsync(1)
    const sent = requests.filter((r) => r.method === 'crossHost.settled' && (r.params as { gaveUp?: unknown }).gaveUp).at(-1)?.params as { gaveUp: { failure: string }; reply: string }
    expect(sent.gaveUp.failure).toBe('')
    expect(JSON.stringify(sent)).not.toContain('purdue')
    svc.close()
  })
  it('a give-up the owner took is the only settle for its stop: the plain settle that follows sends nothing (R4-S6)', async () => {
    vi.useFakeTimers()
    const { svc, registry, requests } = service()
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    registry.setStatus(sessionId, 'running')
    registry.stops.set(sessionId, `${sessionId}:1`)
    // Its last try fails and it settles idle; the give-up goes out and is taken at once, before the plain settle's timer.
    registry.setStatus(sessionId, 'idle')
    registry.endResume(sessionId)
    await vi.advanceTimersByTimeAsync(2_000)
    const settled = requests.filter((r) => r.method === 'crossHost.settled')
    expect(settled).toHaveLength(1)
    expect(settled[0].params).toMatchObject({ gaveUp: { stop: `${sessionId}:1` } })
    svc.close()
  })
  it('a give-up an owner can never take (no such method there) is not tried again (R2-O6)', async () => {
    vi.useFakeTimers()
    const { svc, registry, requests, settings } = service({
      link: async (method) => {
        if (method === 'crossHost.settled') throw new Error('unknown method crossHost.settled')
        return { ok: true }
      }
    })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    registry.setStatus(sessionId, 'idle')
    registry.endResume(sessionId)
    await vi.advanceTimersByTimeAsync(1)
    await vi.advanceTimersByTimeAsync(95_000)
    expect(requests.filter((r) => r.method === 'crossHost.settled' && (r.params as { gaveUp?: unknown }).gaveUp)).toHaveLength(1)
    expect([...settings.keys()].some((k) => k.includes('gaveUp'))).toBe(false)
    svc.close()
  })
  describe("a plain settle its owner was away for is kept until the owner takes it (N1)", () => {
    const settledSent = (requests: { method: string; params: unknown }[]) => requests.filter((r) => r.method === 'crossHost.settled')
    const downWhile = (isDown: () => boolean) => ({
      link: async (method: string) => {
        if (isDown() && method === 'crossHost.settled') throw new Error('the link is down')
        return { ok: true }
      }
    })
    const finish = (registry: ReturnType<typeof fakeRegistry>, sessionId: string) => {
      registry.append(sessionId, { type: 'assistant-text', text: 'finished' } as AgentEvent)
      registry.append(sessionId, { type: 'turn-complete' } as AgentEvent)
      registry.setStatus(sessionId, 'idle')
    }

    it('arrives once when the link is back, and never again', async () => {
      vi.useFakeTimers()
      let down = true
      const { svc, registry, requests, settings } = service(downWhile(() => down))
      const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
      finish(registry, sessionId)
      await vi.advanceTimersByTimeAsync(500)
      expect(settledSent(requests)).toHaveLength(1)
      expect([...settings.keys()].some((k) => k.includes('settleOwed'))).toBe(true)
      down = false
      await vi.advanceTimersByTimeAsync(31_000)
      expect(settledSent(requests)).toHaveLength(2)
      expect(settledSent(requests)[1].params).toMatchObject({ sessionId, status: 'idle', reply: 'finished' })
      expect([...settings.keys()].some((k) => k.includes('settleOwed'))).toBe(false)
      await vi.advanceTimersByTimeAsync(95_000)
      expect(settledSent(requests)).toHaveLength(2)
      svc.close()
    })

    it('goes at once when that host\'s link comes up, not at the next try', async () => {
      vi.useFakeTimers()
      let down = true
      const { svc, registry, requests } = service(downWhile(() => down))
      const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
      finish(registry, sessionId)
      await vi.advanceTimersByTimeAsync(500)
      down = false
      svc.linkUp('some-other-host')
      await vi.advanceTimersByTimeAsync(1)
      expect(settledSent(requests)).toHaveLength(1)
      svc.linkUp(BOX)
      await vi.advanceTimersByTimeAsync(1)
      expect(settledSent(requests)).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(31_000)
      expect(settledSent(requests)).toHaveLength(2)
      svc.close()
    })

    it('survives a restart of its host and goes once the owner is back', async () => {
      vi.useFakeTimers()
      let down = true
      const first = service(downWhile(() => down))
      const { sessionId } = (await first.svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
      finish(first.registry, sessionId)
      await vi.advanceTimersByTimeAsync(500)
      first.svc.close()
      // The host restarts on the same disk, its thread at rest.
      const again = service({ ...downWhile(() => down), settings: first.settings, rows: first.registry.sessions })
      down = false
      await vi.advanceTimersByTimeAsync(31_000)
      expect(settledSent(again.requests)).toHaveLength(1)
      expect(settledSent(again.requests)[0].params).toMatchObject({ sessionId, status: 'idle' })
      await vi.advanceTimersByTimeAsync(31_000)
      expect(settledSent(again.requests)).toHaveLength(1)
      again.svc.close()
    })

    it('is dropped when the host gives the thread up meanwhile: the give-up is the one report', async () => {
      vi.useFakeTimers()
      let down = true
      const { svc, registry, requests, settings } = service(downWhile(() => down))
      const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
      finish(registry, sessionId)
      await vi.advanceTimersByTimeAsync(500)
      registry.stops.set(sessionId, `${sessionId}:1`)
      registry.endResume(sessionId)
      down = false
      await vi.advanceTimersByTimeAsync(31_000)
      const after = settledSent(requests).slice(2)
      expect(after).toHaveLength(1)
      expect(after[0].params).toMatchObject({ gaveUp: { stop: `${sessionId}:1` } })
      expect([...settings.keys()].some((k) => k.includes('settleOwed'))).toBe(false)
      await vi.advanceTimersByTimeAsync(31_000)
      expect(settledSent(requests).slice(2)).toHaveLength(1)
      svc.close()
    })

    it('is dropped when the thread works again before the owner is back: its next settle speaks for it', async () => {
      vi.useFakeTimers()
      let down = true
      const { svc, registry, requests, settings } = service(downWhile(() => down))
      const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
      finish(registry, sessionId)
      await vi.advanceTimersByTimeAsync(500)
      registry.setStatus(sessionId, 'running')
      down = false
      await vi.advanceTimersByTimeAsync(31_000)
      expect(settledSent(requests)).toHaveLength(1)
      expect([...settings.keys()].some((k) => k.includes('settleOwed'))).toBe(false)
      svc.close()
    })
  })

  it('a settle is reported to the box over the link as crossHost.settled', async () => {
    vi.useFakeTimers()
    const { svc, registry, requests } = service()
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    registry.append(sessionId, { type: 'assistant-text', text: 'finished' } as AgentEvent)
    registry.append(sessionId, { type: 'turn-complete' } as AgentEvent)
    registry.setStatus(sessionId, 'idle')
    await vi.advanceTimersByTimeAsync(500)
    const settled = requests.find((r) => r.method === 'crossHost.settled')
    // A started thread names its starter as the parent (the owner's record sits under that thread); a spawned one its parentId.
    // completedTurn is the batch's rule judged here (masterNews.ts): the owner marks a master from it.
    expect(settled?.params).toMatchObject({ from: MAC, sessionId, parentSessionId: 'box-thread', status: 'idle', reply: 'finished', completedTurn: true })
    // Idle → idle again (a meta change with no settle) reports nothing more.
    registry.setStatus(sessionId, 'idle')
    await vi.advanceTimersByTimeAsync(500)
    expect(requests.filter((r) => r.method === 'crossHost.settled')).toHaveLength(1)
  })
})

// ── both directions: the box serving the Mac, the batch's reach, the landing hooks ──

import { boxPathFor, hostPathFor, listAttachments } from './crossHostThreads'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

describe('boxPathFor and hostPathFor', () => {
  it('maps a Mac root onto the box checkout, a Mac home path through the prefix, and a Mac work-root checkout onto the box work root', () => {
    expect(boxPathFor('/Users/landon/IdeaProjects/temp-code/src', MAP, '/srv/agents/work')).toBe('/srv/agents/work/temp-code/src')
    expect(boxPathFor('/Users/landon/.claude/x', MAP, '/srv/agents/work')).toBe('/srv/agents/home/.claude/x')
    // The map first (the home prefix covers IdeaProjects here), the work roots for a path outside it.
    expect(boxPathFor('/Users/landon/IdeaProjects/other', MAP, '/srv/agents/work', '/Users/landon/IdeaProjects')).toBe('/srv/agents/home/IdeaProjects/other')
    expect(boxPathFor('/Volumes/work/other', MAP, '/srv/agents/work', '/Volumes/work')).toBe('/srv/agents/work/other')
    expect(boxPathFor('/opt/x', MAP, '/srv/agents/work', '/Users/landon/IdeaProjects')).toBeNull()
    expect(boxPathFor('rel', MAP, '/srv/agents/work')).toBeNull()
  })
  it('hostPathFor tries the inverse map, the forward map and the work roots, and says whether the first hit exists', () => {
    const exists = (p: string): boolean => p.startsWith('/srv/agents/work/temp-code') || p === '/Users/landon/IdeaProjects/temp-code'
    // A box path on the Mac (inverse), a Mac path on the box (forward): each matches only its own side.
    expect(hostPathFor('/srv/agents/work/temp-code', MAP, '/Users/landon/IdeaProjects', '/srv/agents/work', exists)).toEqual({ path: '/Users/landon/IdeaProjects/temp-code', exists: true })
    expect(hostPathFor('/Users/landon/IdeaProjects/temp-code', MAP, '/srv/agents/work', '/Users/landon/IdeaProjects', exists)).toEqual({ path: '/srv/agents/work/temp-code', exists: true })
    expect(hostPathFor('/Users/landon/IdeaProjects/missing', MAP, '/srv/agents/work', '/Users/landon/IdeaProjects', exists)).toEqual({ path: '/srv/agents/work/missing', exists: false })
    expect(hostPathFor('/elsewhere', MAP, '/srv/agents/work', '/Users/landon/IdeaProjects', exists)).toBeNull()
  })
  it('hostPathFor maps a Mac whose user is not the one the map was written for, by the home it registered (C3)', () => {
    const exists = (p: string): boolean => p === '/srv/agents/work/temp-code' || p === '/Users/lj/IdeaProjects/temp-code'
    // A Mac path on the box, from the mini's home: no work root named, the home alone finds the map's root.
    expect(hostPathFor('/Users/lj/IdeaProjects/temp-code', MAP, '/srv/agents/work', undefined, exists)).toBeNull()
    expect(hostPathFor('/Users/lj/IdeaProjects/temp-code', MAP, '/srv/agents/work', undefined, exists, { caller: '/Users/lj', mine: '/srv/agents/home' })).toEqual({ path: '/srv/agents/work/temp-code', exists: true })
    // A box path on that Mac: its own home is the map's Mac side.
    expect(hostPathFor('/srv/agents/work/temp-code', MAP, '/Users/lj/IdeaProjects', undefined, exists, { caller: '/srv/agents/home', mine: '/Users/lj' })).toEqual({ path: '/Users/lj/IdeaProjects/temp-code', exists: true })
  })
  it('listAttachments walks the directories, skips dotfiles, and caps', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-att-'))
    try {
      mkdirSync(join(dir, 'shots'))
      writeFileSync(join(dir, 'notes.md'), 'n')
      writeFileSync(join(dir, '.hidden'), 'h')
      writeFileSync(join(dir, 'shots', 'one.png'), 'p')
      writeFileSync(join(dir, 'shots', 'two.png'), 'p')
      expect(listAttachments([dir, join(dir, 'nope')])).toEqual([join(dir, 'notes.md'), join(dir, 'shots', 'one.png'), join(dir, 'shots', 'two.png')])
      expect(listAttachments([dir], 2)).toHaveLength(2)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('CrossHostThreads: the box serving the Mac', () => {
  it('handleRequest serves a thread.* request from a registered peer and refuses one from a socket that never registered', async () => {
    const { svc, registry } = service()
    const r = (await svc.handleRequest('thread.start', { caller, args: startArgs }, BOX)) as { sessionId: string }
    expect(registry.get(r.sessionId)?.startedBy).toBe('box-thread')
    await expect(svc.handleRequest('thread.check', { caller, args: { sessionId: r.sessionId } }, null)).rejects.toThrow('peer.register')
    expect(svc.handleRequest('session.list', {}, BOX)).toBeNull()
  })
  it("a Mac caller's path lands in the box checkout through the forward map", async () => {
    const { svc } = service({ exists: (p) => p === '/srv/agents/work/temp-code' })
    const r = (await svc.handle('thread.start', { caller, args: { ...startArgs, cwd: '/Users/landon/IdeaProjects/temp-code', workRoot: '/Users/landon/IdeaProjects' } }, ctx)) as { cwd: string; cwdNote?: string }
    expect(r.cwd).toBe('/srv/agents/work/temp-code')
    expect(r.cwdNote).toBeUndefined()
  })
  it("without a Mac bridge cap this host's own crossHost.maxThreads.<env> is the line's cap (default 4), and a settings row changes it", async () => {
    const { svc, settings } = service()
    const ids: string[] = []
    for (let i = 0; i < 5; i++) ids.push(((await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }).sessionId)
    // The fifth is made too: the scheduler holds it in line at the cap (scheduler.test.ts "a far caller's cap").
    expect(svc.liveThreadsOf(BOX)).toBe(5)
    expect(svc.callerCap(ids[4]!)?.max).toBe(4)
    settings.set(`crossHost.maxThreads.${BOX}`, '6')
    expect(svc.callerCap(ids[4]!)?.max).toBe(6)
    expect(svc.admitThread(BOX)).toEqual({ ok: true })
    settings.set(`crossHost.maxThreads.${BOX}`, '0')
    expect(svc.admitThread(BOX)).toEqual({ ok: false, reason: `this host takes no threads from box (crossHost.maxThreads.${BOX} is 0)` })
    await expect(svc.handle('thread.start', { caller, args: startArgs }, ctx)).rejects.toThrow('takes no threads from box')
  })
  it('a PC holds the per-caller cap a Mac has: a start past it waits in line, its default for the box is 2', async () => {
    const { svc } = service({ maxThreads: () => 2 })
    const ids: string[] = []
    for (let i = 0; i < 3; i++) ids.push(((await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }).sessionId)
    expect(svc.liveThreadsOf(BOX)).toBe(3)
    expect(svc.callerCap(ids[2]!)?.max).toBe(2)
    expect(svc.admitThread(BOX)).toEqual({ ok: true })
  })
  it('a managed computer takes no thread from any caller, whatever its cap says; Work asks that start nothing still go', async () => {
    let managed: { by: string; sector: string } | null = { by: 'Purdue', sector: 'purdue' }
    const { svc, registry, settings } = service({ maxThreads: () => 4, managed: () => managed })
    settings.set(`crossHost.maxThreads.${BOX}`, '9')
    expect(svc.capOf(BOX)).toBe(0)
    const refusal = /this computer is managed by Purdue, and no thread starts here/
    await expect(svc.handle('thread.start', { caller, args: startArgs }, ctx)).rejects.toThrow(refusal)
    await expect(
      svc.handle('thread.spawn', { caller, args: { provider: 'claude' as const, model: 'claude-sonnet-5-5', reasoning: 'medium' as const, context1m: false, agentType: 'explorer' as const, task: 'look', title: 'look', useWorktree: false, cwd: '/srv/agents/work/temp-code' } }, ctx)
    ).rejects.toThrow(refusal)
    expect(registry.list()).toEqual([])
    // Work's probe starts nothing, so the cap of 0 leaves the desktop served (it answers whether Work is on here).
    const probe = await svc.handle('thread.start', { caller, args: { threadType: 'chat' as const, provider: 'claude' as const, firstMessage: '', cwd: '/', work: { kind: 'probe' as const, sector: 'purdue', workspaceLinkId: null, workspaceName: null } } }, ctx)
    expect(probe).toHaveProperty('work')
    managed = null
    expect(svc.capOf(BOX)).toBe(4)
  })
  it("a held start's owner is read again after a restart: the line's cap holds across it", async () => {
    const first = service()
    const { sessionId } = (await first.svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    const again = service({ settings: first.settings, rows: new Map([[sessionId, { ...first.registry.get(sessionId)!, status: 'queued' }]]) })
    expect(again.svc.callerCap(sessionId)).toMatchObject({ key: BOX, max: 4 })
    expect([...again.svc.callerCap(sessionId)!.live()]).toEqual([])
  })
  it('thread.interrupt with queuedOnly takes a thread out of line and leaves one that started', async () => {
    const { svc, registry } = service()
    const stopped: string[] = []
    Object.assign(registry, { stopSubtree: async (id: string) => void stopped.push(id) })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    expect(await svc.handle('thread.interrupt', { caller, args: { sessionId, queuedOnly: true } }, ctx)).toEqual({ ok: true, outcome: 'started' })
    expect(stopped).toEqual([])
    registry.sessions.set(sessionId, { ...registry.sessions.get(sessionId)!, status: 'queued' })
    expect(await svc.handle('thread.interrupt', { caller, args: { sessionId, queuedOnly: true } }, ctx)).toEqual({ ok: true, outcome: 'dequeued' })
    expect(stopped).toEqual([sessionId])
  })
  it("Remove of a computer takes its threads out of line here, the box's word alone, and leaves the rest (D1b)", async () => {
    const { svc, registry, settings } = service()
    const stopped: string[] = []
    Object.assign(registry, { stopSubtree: async (id: string) => void stopped.push(id) })
    const start = async (): Promise<string> => ((await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }).sessionId
    const [waiting, running, others] = [await start(), await start(), await start()]
    for (const id of [waiting, others]) registry.sessions.set(id, { ...registry.sessions.get(id)!, status: 'queued' })
    settings.set(`crossHost.owner.${others}`, 'env_other')
    expect(svc.onPeerPush(BOX, { push: 'asker-removed', envId: BOX })).toBe(true)
    await new Promise((r) => setTimeout(r, 0))
    expect(stopped).toEqual([waiting])
    expect(await svc.dropAsker(BOX)).toBe(1)
    expect(stopped).not.toContain(running)
  })
  it('a reversible thread.archive checks both the owner and current batch before every action', async () => {
    const { svc, registry } = service()
    const { sessionId } = await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'master-1' } }, ctx) as { sessionId: string }
    const member = vi.fn(async () => ({ stamp: 'stamp' }))
    Object.assign(registry, { masterArchive: { member } })
    const args = { sessionIds: [sessionId], masterId: 'master-1', action: 'check' }
    await expect(svc.handle('thread.archive', { caller, args: { ...args, masterId: 'other' } }, ctx)).rejects.toThrow('no longer')
    expect(member).not.toHaveBeenCalled()
    await expect(svc.handle('thread.archive', { caller, args }, ctx)).resolves.toEqual({ stamp: 'stamp' })
    expect(member).toHaveBeenCalledWith(sessionId, args)
    expect(registry.get(sessionId)?.archived).toBeFalsy()
  })

  it('thread.pause, thread.resume and thread.archive reach the registry for a thread this caller started, and nothing else', async () => {
    const { svc, registry } = service()
    const calls: string[] = []
    Object.assign(registry, {
      pauseRun: async (id: string) => void calls.push(`pause ${id}`),
      resumePausedRun: async (id: string) => void calls.push(`resume ${id}`),
      setArchived: async (id: string, a: boolean) => {
        calls.push(`archive ${id} ${a}`)
        registry.sessions.set(id, { ...registry.sessions.get(id)!, archived: true })
      }
    })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    expect(await svc.handle('thread.pause', { caller, args: { sessionId } }, ctx)).toEqual({ ok: true })
    expect(await svc.handle('thread.resume', { caller, args: { sessionId } }, ctx)).toEqual({ ok: true })
    expect(await svc.handle('thread.archive', { caller, args: { sessionId } }, ctx)).toEqual({ ok: true })
    expect(calls).toEqual([`pause ${sessionId}`, `resume ${sessionId}`, `archive ${sessionId} true`])
    const other = await registry.create({ provider: 'claude', cwd: '/x', title: 'own' })
    await expect(svc.handle('thread.pause', { caller, args: { sessionId: other.id } }, ctx)).rejects.toThrow('not a thread this host started')
  })
  it('thread.interrupt stops the thread with its subagents, says whether it left the queue, and refuses a thread the caller did not start', async () => {
    const { svc, registry } = service()
    const stopped: string[] = []
    Object.assign(registry, { stopSubtree: async (id: string) => void stopped.push(id) })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    expect(await svc.handle('thread.interrupt', { caller, args: { sessionId } }, ctx)).toEqual({ ok: true, outcome: 'stopped' })
    registry.sessions.set(sessionId, { ...registry.sessions.get(sessionId)!, status: 'queued' })
    expect(await svc.handle('thread.interrupt', { caller, args: { sessionId } }, ctx)).toEqual({ ok: true, outcome: 'dequeued' })
    expect(stopped).toEqual([sessionId, sessionId])
    const other = await registry.create({ provider: 'claude', cwd: '/x', title: 'own' })
    await expect(svc.handle('thread.interrupt', { caller, args: { sessionId: other.id } }, ctx)).rejects.toThrow('not a thread this host started')
  })
  it('thread.adopt takes an unarchived root of no batch into the caller\'s batch, makes the caller its owner, and refuses the rest with why', async () => {
    const { svc, registry, settings } = service()
    const members: string[] = []
    Object.assign(registry, { setBatchMembership: (id: string, masterId: string) => void members.push(`${id}→${masterId}`) })
    const loose = await registry.create({ provider: 'codex', cwd: '/x', title: 'Loose' })
    const r = (await svc.handle('thread.adopt', { caller, args: { sessionId: loose.id, masterId: 'box-master' } }, ctx)) as { ok: true; sessionId: string; title: string }
    expect(r).toMatchObject({ ok: true, sessionId: loose.id, title: 'Loose', provider: 'codex', fenced: false, projectPress: false })
    expect(members).toEqual([`${loose.id}→box-master`])
    expect(settings.get(`${OWNER_PREFIX}${loose.id}`)).toBe(BOX)
    for (const mark of [{ projectPress: true }, { linkFrom: { by: 'thread', host: BOX, workspaceId: 'job', projectSector: 'purdue' } }]) {
      const member = await registry.create({ provider: 'codex', cwd: '/x' })
      Object.assign(member, mark)
      await expect(svc.handle('thread.adopt', { caller, args: { sessionId: member.id, masterId: 'box-master' } }, ctx)).rejects.toThrow('so a master on another computer cannot take it')
      expect(settings.has(`${OWNER_PREFIX}${member.id}`)).toBe(false)
    }
    expect(members).toEqual([`${loose.id}→box-master`])
    expect(await svc.handle('thread.check', { caller, args: { sessionId: loose.id } }, ctx)).toMatchObject({ sessionId: loose.id, fenced: false, projectPress: false })
    const sub = await registry.create({ provider: 'claude', cwd: '/x', parentId: loose.id })
    await expect(svc.handle('thread.adopt', { caller, args: { sessionId: sub.id, masterId: 'box-master' } }, ctx)).rejects.toThrow('it is a subagent')
    const taken = await registry.create({ provider: 'claude', cwd: '/x', masterId: 'other-master' })
    await expect(svc.handle('thread.adopt', { caller, args: { sessionId: taken.id, masterId: 'box-master' } }, ctx)).rejects.toThrow('in the batch of other-master')
    await expect(svc.handle('thread.adopt', { caller, args: { sessionId: 'nope', masterId: 'box-master' } }, ctx)).rejects.toThrow('unknown thread')
    settings.set(`${OWNER_PREFIX}${loose.id}`, MAC)
    await expect(svc.handle('thread.adopt', { caller, args: { sessionId: loose.id, masterId: 'box-master' } }, ctx)).rejects.toThrow('belongs to a thread on')
    settings.set(`${OWNER_PREFIX}${loose.id}`, BOX)
    loose.projectPress = true
    expect(await svc.handle('thread.check', { caller, args: { sessionId: loose.id } }, ctx)).toMatchObject({ fenced: false, projectPress: true })
  })
  it('thread.events names the files under the attachments directories', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-att-'))
    try {
      writeFileSync(join(dir, 'shot.png'), 'p')
      const settings = new Map<string, string>()
      const registry = fakeRegistry()
      const svc = new CrossHostThreads({
        environmentId: MAC,
        store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)) },
        registry: registry as never,
        environments: () => [{ id: BOX, name: 'box' }],
        link: () => null,
        pathMap: () => MAP,
        workRoot: () => '/Users/landon/IdeaProjects',
        exists: () => true,
        attachmentDirs: () => [dir],
        log: () => {}
      })
      const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
      const r = (await svc.handle('thread.events', { caller, args: { sessionId } }, ctx)) as { attachments: string[] }
      expect(r.attachments).toEqual([join(dir, 'shot.png')])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('CrossHostThreads: a batch thread here landing', () => {
  /** The owner as a current one calls: it says it knows the provisional hold (R3-S3). */
  const owner: CrossHostCaller = { ...caller, protocol: 1 }
  it("R16 (round 34): a batch start whose placement is slow is answered at once and listed as starting; placed, it is the thread", async () => {
    const { svc, registry } = service()
    let place!: () => void
    const placing = new Promise<void>((r) => (place = r))
    const real = (svc as unknown as { place: (...a: unknown[]) => Promise<unknown> }).place.bind(svc)
    ;(svc as unknown as { place: (...a: unknown[]) => Promise<unknown> }).place = async (...a: unknown[]) => {
      await placing
      return real(...a)
    }
    const answer = await Promise.race([
      svc.handle('thread.start', { caller, args: { ...startArgs, threadType: 'implementation', masterId: 'box-master', masterHost: BOX, childId: 'kid000000009' } }, ctx),
      new Promise((r) => setTimeout(() => r('late'), 200))
    ])
    expect(answer).toMatchObject({ sessionId: 'kid000000009', starting: true })
    expect(await svc.handle('thread.list', { caller, args: { sessionIds: ['kid000000009'] } }, ctx)).toEqual([expect.objectContaining({ sessionId: 'kid000000009', status: 'starting' })])
    // The same start again: the same child.
    expect(await svc.handle('thread.start', { caller, args: { ...startArgs, threadType: 'implementation', masterId: 'box-master', masterHost: BOX, childId: 'kid000000009' } }, ctx)).toMatchObject({ sessionId: 'kid000000009' })
    place()
    for (let i = 0; i < 50 && !registry.get('kid000000009'); i++) await new Promise((r) => setTimeout(r, 5))
    expect(registry.get('kid000000009')).toMatchObject({ masterId: 'box-master' })
    expect([...registry.sessions.values()].filter((m) => m.id === 'kid000000009')).toHaveLength(1)
  })

  it("R15: a start aimed at its master's own host is refused at receipt before anything runs: no thread, no owner mark, nothing pending", async () => {
    const { svc, registry, settings } = service()
    const m = await registry.create({ threadType: 'chat', provider: 'claude', cwd: '/x', title: 'Mac master', projectId: 'p1' })
    registry.sessions.set(m.id, { ...registry.get(m.id)!, isMaster: true })
    const before = registry.sessions.size
    const kept = settings.size
    let placed = false
    const real = (svc as unknown as { place: (...a: unknown[]) => Promise<unknown> }).place.bind(svc)
    ;(svc as unknown as { place: (...a: unknown[]) => Promise<unknown> }).place = async (...a: unknown[]) => ((placed = true), real(...a))
    await expect(
      svc.handle('thread.start', { caller: owner, args: { ...startArgs, threadType: 'implementation', masterId: m.id, masterHost: MAC, childId: 'kid000000003' } }, ctx)
    ).rejects.toThrow('start it on this host, or ask your master to start it there. Nothing was started.')
    expect(placed).toBe(false)
    expect(registry.sessions.size).toBe(before)
    // No owner mark for the id it named (what any call keeps of its caller's protocol is not start state).
    expect(settings.get(`${OWNER_PREFIX}kid000000003`)).toBeUndefined()
    void kept
    // Nothing of it is pending anywhere: the receiver keeps no start state for its master.
    expect((svc as unknown as { deps: { startingHere?: unknown } }).deps.startingHere).toBeUndefined()
  })

  it("R12-S1: a thread started back on its master's host is that host's own batch child: the hold and the receipt are this host's; its starter keeps its replies and its reach", async () => {
    const { svc, registry, requests, pushed } = service({ link: async () => ({ hold: true }) })
    // The master is here: a box thread of its batch starts a root back on this host.
    const m = await registry.create({ threadType: 'chat', provider: 'claude', cwd: '/x', title: 'Mac master' })
    registry.sessions.set(m.id, { ...registry.get(m.id)!, isMaster: true })
    const settings = new Map<string, string>()
    const engine = new Batches({
      registry: {
        batchChildren: (id: string) => [...registry.sessions.values()].filter((x) => x.masterId === id && !x.parentId),
        get: (id: string) => registry.get(id),
        getProject: () => ({ id: 'p1', cwd: '/repo', branch: 'master' }),
        append: () => {},
        onMeta: () => () => {},
        onRemoved: () => () => {},
        deliverAgentReport: () => {}
      },
      store: { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: string | null) => void (v === null ? settings.delete(k) : settings.set(k, v)), settingsWithPrefix: (p: string) => new Map([...settings].filter(([k]) => k.startsWith(p))) },
      queue: new GateQueue(),
      branchOf: async () => 'master',
      revParse: async () => 'c0ffee0000000000000000000000000000000000'
    } as never)
    void engine.setRules(m.id, { steps: [{ id: 'land', name: 'Land', kind: 'land' }], land: 'all-at-once' }, 'thread')
    // An older sender's start, naming no master host (a current one is refused, R15): the thread's master is here.
    const { sessionId } = (await svc.handle('thread.start', { caller: owner, args: { ...startArgs, threadType: 'implementation', masterId: m.id } }, ctx)) as { sessionId: string }
    const child = registry.get(sessionId)!
    // The hold: nothing pushed, nobody else asked; the engine here holds it under all-at-once.
    expect(await svc.landingHold(child, { cwd: '/wt', branch: 'return', target: 'master', subjects: ['return'], head: 'a11ce00000000000000000000000000000000000' })).toBeNull()
    expect(pushed).toEqual([])
    expect(engine.hold(child, { cwd: '/wt', branch: 'return', target: 'master', push: true, subjects: ['return'], head: 'a11ce00000000000000000000000000000000000' })).toMatch(/^HELD/)
    expect(engine.get(m.id).held).toContain(sessionId)
    // The receipt: counted here, not sent to the starter's host.
    expect(svc.landingDone(child, { branch: 'return', target: 'master', sha: 'a11ce00000000000000000000000000000000000', subjects: ['return'] })).toBe(false)
    await new Promise((r) => setTimeout(r, 0))
    expect(requests.filter((r) => r.method === 'crossHost.landing')).toEqual([])
    // Its starter keeps its reach and its replies.
    expect(await svc.handle('thread.check', { caller: owner, args: { sessionId } }, ctx)).toMatchObject({ sessionId })
    // Whose batch it is: this host's, as index.ts routes the hold, the push before it and the receipt.
    expect(svc.batchOwnerOf(child)).toBeNull()
  })
  it('landingHold pushes the branch, asks the owner, and holds when told to; a thread of no batch, or of this host, is nobody\'s to ask', async () => {
    const answers: unknown[] = []
    const { svc, registry, requests, pushed } = service({
      link: async (method, params) => {
        if (method === 'crossHost.landing') {
          answers.push(params)
          return { hold: (params as { branch: string }).branch === 'held-one' }
        }
        return { ok: true }
      }
    })
    const { sessionId } = (await svc.handle('thread.start', { caller: owner, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    const session = registry.get(sessionId)!
    const held = await svc.landingHold(session, { cwd: '/wt', branch: 'held-one', target: 'master', subjects: ['one'] })
    expect(held).toContain('HELD: the batch lands all at once; the master (on box) will merge held-one from origin')
    expect(pushed).toEqual(['/wt:held-one'])
    expect(answers[0]).toMatchObject({ from: MAC, sessionId, masterId: 'box-master', phase: 'hold', branch: 'held-one', target: 'master', subjects: ['one'] })
    expect(await svc.landingHold(session, { cwd: '/wt', branch: 'free', target: 'master', subjects: [] })).toBeNull()
    expect(pushed).toEqual(['/wt:held-one', '/wt:free'])
    // The project branch itself is never pushed for the owner to hold: that push would be the landing, before the batch's word.
    expect(await svc.landingHold(session, { cwd: '/repo', branch: 'master', target: 'master', subjects: [] })).toBeNull()
    expect(pushed).toEqual(['/wt:held-one', '/wt:free'])
    // The held one's ask, then its confirm (same landing id), then the free one's ask.
    expect(answers).toHaveLength(3)
    expect(answers[1]).toMatchObject({ phase: 'confirm', branch: 'held-one', holdId: (answers[0] as { holdId: string }).holdId })
    // landed: reported, counted on the owner, with the repository its checkout reads here (where it actually landed).
    Object.assign(registry, {
      listProjects: () => [{ id: session.projectId, workspaceId: 'w-repo', cwd: '/repo' }],
      listWorkspaces: () => [{ id: 'w-repo', name: 'Repo', githubRepo: 'LandonDev/docket' }]
    })
    expect(svc.landingDone(session, { branch: 'free', target: 'master', sha: 'abc', subjects: [] })).toBe(true)
    await new Promise((r) => setTimeout(r, 0))
    expect(requests.filter((r) => r.method === 'crossHost.landing').at(-1)?.params).toMatchObject({ phase: 'landed', sha: 'abc', branch: 'free', at: expect.any(Number), repo: 'LandonDev/docket' })
    // A commit whose first line is a paragraph, or a branch of many commits: cut here, so the owner takes the landing and counts it.
    const long = 'word '.repeat(400).trim()
    const report = (subjects: string[]) => svc.landingDone(session, { branch: 'free', target: 'master', sha: 'abc', subjects })
    const lastLanding = () => CrossHostLandingSchema.parse(requests.filter((r) => r.method === 'crossHost.landing').at(-1)?.params)
    expect(long.length).toBeGreaterThan(1_990)
    expect(CrossHostLandingSchema.safeParse({ ...lastLanding(), subjects: [long] }).success).toBe(false)
    expect(report([long, 'short'])).toBe(true)
    const cut = lastLanding().subjects
    expect(cut[0]!.length).toBeLessThanOrEqual(500)
    expect(cut[0]).toMatch(/^word word .* word…$/)
    expect(cut[1]).toBe('short')
    // newest first, as git log lists them
    report(Array.from({ length: 230 }, (_, at) => `commit ${230 - at}`))
    expect(lastLanding().subjects).toHaveLength(200)
    expect(lastLanding().subjects[0]).toBe('commit 230')
    // The receipt kept for a read after a lost report says where it landed too.
    svc.keepLanded(session, { sha: 'abd', branch: 'free', target: 'master', subjects: [] })
    expect(await svc.handle('thread.check', { caller: owner, args: { sessionId } }, ctx)).toMatchObject({ landed: { sha: 'abd', repo: 'LandonDev/docket' } })
    // A thread at a workspace's own folder, with no project: its workspace names the repository (C R4-S6).
    Object.assign(registry, { listProjects: () => [] })
    Object.assign(session, { projectId: null, workspaceId: 'w-repo' })
    svc.keepLanded(session, { sha: 'abe', branch: 'free', target: 'master', subjects: [] })
    expect(await svc.handle('thread.check', { caller: owner, args: { sessionId } }, ctx)).toMatchObject({ landed: { sha: 'abe', repo: 'LandonDev/docket' } })
    // Not a batch thread: nothing asked, nothing pushed.
    const plain = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    expect(await svc.landingHold(registry.get(plain.sessionId)!, { cwd: '/wt', branch: 'x', target: 'master', subjects: [] })).toBeNull()
    expect(svc.landingDone(registry.get(plain.sessionId)!, { branch: 'x', target: 'master', sha: 'a', subjects: [] })).toBe(false)
    expect(pushed).toHaveLength(2)
  })
  it('Stop while the branch goes to origin: the owner is not asked and nothing is held', async () => {
    const stop = new AbortController()
    const { svc, registry, requests } = service({ link: async () => ({ hold: true }) })
    const { sessionId } = (await svc.handle('thread.start', { caller: owner, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    const deps = (svc as unknown as { deps: { pushBranch: (cwd: string, branch: string) => Promise<void> } }).deps
    const push = deps.pushBranch
    deps.pushBranch = async (cwd, branch) => {
      await push(cwd, branch)
      stop.abort()
    }
    expect(await svc.landingHold(registry.get(sessionId)!, { cwd: '/wt', branch: 'b', target: 'master', subjects: [] }, stop.signal)).toBeNull()
    expect(requests.filter((r) => r.method === 'crossHost.landing')).toEqual([])
  })

  it('asks about the selected repo without sending the private branch or recording a provisional hold', async () => {
    const answers: unknown[] = []
    const { svc, registry, pushed } = service({
      link: async (method, params) => {
        if (method !== 'crossHost.landing') return { ok: true }
        answers.push(params)
        return { hold: answers.length === 1 }
      }
    })
    const { sessionId } = (await svc.handle('thread.start', { caller: owner, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    const session = registry.get(sessionId)!
    const checkout = { linkId: 'grant', workspaceId: 'second', projectId: null, sector: 'unify', cwd: '/wt', base: '/base', target: 'release' }
    const branch = `tc/link-${sessionId}-grant`
    session.openedRepo = checkout
    session.openedRepos = [{ ...checkout, mode: 'write', branch }]
    Object.assign(registry, { listWorkspaces: () => [{ id: 'second', githubRepo: 'test/side' }] })
    const args = { cwd: '/base', branch, target: 'release', subjects: ['private'], head: 'abc' }
    await expect(svc.landingHold(session, args)).rejects.toThrow(/cannot verify/)
    expect(await svc.landingHold(session, args)).toBeNull()
    expect(answers).toHaveLength(2)
    for (const answer of answers) expect(answer).toMatchObject({ phase: 'check', repo: 'test/side', subjects: [] })
    expect(pushed).toEqual([])
  })

  it('Stop while the owner is asked: a hold it answered is let go of, and nothing is held here whatever the owner answers', async () => {
    for (const keeps of [false, true]) {
      const stop = new AbortController()
      const asks: { withdraw?: boolean }[] = []
      const { svc, registry } = service({
        link: async (method, params) => {
          if (method !== 'crossHost.landing') return { ok: true }
          const p = params as { withdraw?: boolean }
          asks.push(p)
          // His Stop lands while the first ask is out; an owner that knows `withdraw` lets go, an older one answers the ask again.
          if (!p.withdraw) stop.abort()
          return { hold: !p.withdraw || keeps }
        }
      })
      const { sessionId } = (await svc.handle('thread.start', { caller: owner, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
      const held = await svc.landingHold(registry.get(sessionId)!, { cwd: '/wt', branch: 'b', target: 'master', subjects: [], head: 'abc' }, stop.signal)
      expect(asks.map((a) => !!a.withdraw)).toEqual([false, true])
      expect(asks[1]).toMatchObject({ phase: 'hold', sha: 'abc', withdraw: true, holdId: (asks[0] as { holdId?: string }).holdId })
      // An owner that keeps it (an older one, or its end merging) is no longer this landing's to answer for: its hold of
      // this id was provisional, and a current owner's end merges nothing it was not confirmed.
      expect(held).toBeNull()
    }
  })

  it("a lost answer is read again from the owner, never guessed: the second ask says what it holds", async () => {
    let n = 0
    const { svc, registry } = service({
      link: async (method) => {
        if (method !== 'crossHost.landing') return { ok: true }
        // The owner wrote the hold, and its answer was lost on the way back.
        if (++n === 1) throw new Error('timed out')
        return { hold: true }
      }
    })
    const { sessionId } = (await svc.handle('thread.start', { caller: owner, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    expect(await svc.landingHold(registry.get(sessionId)!, { cwd: '/wt', branch: 'b', target: 'master', subjects: [] })).toMatch(/^HELD: the batch lands all at once/)
    // The ask, asked again, then the confirm.
    expect(n).toBe(3)
  })

  it('an owner that cannot be asked refuses the merge rather than landing blind', async () => {
    const { svc, registry } = service({
      link: async (method) => {
        if (method === 'crossHost.landing') throw new Error('box is not connected')
        return { ok: true }
      }
    })
    const { sessionId } = (await svc.handle('thread.start', { caller: owner, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    await expect(svc.landingHold(registry.get(sessionId)!, { cwd: '/wt', branch: 'b', target: 'master', subjects: [] })).rejects.toThrow(
      /the master's host \(box\) could not be asked.*Nothing is held: a hold it may have recorded before its answer was lost is let go of once it answers\./
    )
  })

  it('a lost answer, his Stop and a withdrawal that cannot be sent: nothing is held here, the withdrawal is kept, and it goes once the link is back (R2-S9)', async () => {
    const stop = new AbortController()
    let down = false
    const sent: { holdId?: string; withdraw?: boolean; confirm?: boolean }[] = []
    const { svc, registry, settings } = service({
      link: async (method, params) => {
        if (method !== 'crossHost.landing') return { ok: true }
        const p = params as { holdId?: string; withdraw?: boolean; confirm?: boolean }
        if (down) throw new Error('box is not connected')
        sent.push(p)
        // The owner records the (provisional) hold; its answer is lost as the link drops, and his Stop comes.
        if (sent.length === 1) {
          down = true
          stop.abort()
          throw new Error('timed out')
        }
        return { hold: false }
      }
    })
    const { sessionId } = (await svc.handle('thread.start', { caller: owner, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    await expect(svc.landingHold(registry.get(sessionId)!, { cwd: '/wt', branch: 'b', target: 'master', subjects: [], head: 'abc' }, stop.signal)).rejects.toThrow(/Nothing is held/)
    const holdId = sent[0].holdId!
    expect(holdId).toMatch(/^[0-9a-f-]{36}$/)
    expect(JSON.parse(settings.get('crossHost.owedLandings')!)).toEqual([{ owner: BOX, word: expect.objectContaining({ holdId, withdraw: true, sha: 'abc' }) }])
    // Kept on disk: the retry, or this host's next start, sends it once the link is back.
    down = false
    await svc.sendOwedLandings()
    expect(sent.slice(1)).toEqual([expect.objectContaining({ holdId, withdraw: true })])
    expect(settings.get('crossHost.owedLandings')).toBe('[]')
  })
})

describe('CrossHostThreads: a landing asks an older owner in the words it knows (R3-S3)', () => {
  it('a call from the owner that says nothing of what it knows (a Work read or call) does not undo what it said: the landing still holds provisionally (R4-S2)', async () => {
    const asked: { phase?: string }[] = []
    const { svc, registry } = service({
      link: async (method, params) => {
        if (method !== 'crossHost.landing') return { ok: true }
        asked.push(params as (typeof asked)[number])
        return { hold: true }
      }
    })
    const { sessionId } = (await svc.handle('thread.start', { caller: { ...caller, protocol: 1 }, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    // A Work link read from the same machine: its caller names no protocol (work/peer.ts).
    await svc.handle('thread.list', { caller, args: { sessionIds: [sessionId] } }, ctx)
    expect(await svc.landingHold(registry.get(sessionId)!, { cwd: '/wt', branch: 'a', target: 'master', subjects: [] })).toMatch(/^HELD: /)
    expect(asked.map((a) => a.phase)).toEqual(['hold', 'confirm'])
  })

  it('an owner that says nothing of what it knows gets `ask` and never a `hold` or a confirm, so no retried confirm can replace a newer hold there', async () => {
    const asked: { phase?: string; holdId?: string; branch?: string }[] = []
    const { svc, registry, settings } = service({
      link: async (method, params) => {
        if (method !== 'crossHost.landing') return { ok: true }
        asked.push(params as (typeof asked)[number])
        return { hold: true }
      }
    })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    expect(await svc.landingHold(registry.get(sessionId)!, { cwd: '/wt', branch: 'a', target: 'master', subjects: [] })).toMatch(/^HELD: .*Your work is recorded/)
    expect(await svc.landingHold(registry.get(sessionId)!, { cwd: '/wt', branch: 'b', target: 'master', subjects: [] })).toMatch(/^HELD: /)
    await svc.sendOwedLandings()
    expect(asked.map((a) => [a.phase, a.branch, a.holdId])).toEqual([
      ['ask', 'a', undefined],
      ['ask', 'b', undefined]
    ])
    expect(settings.get('crossHost.owedLandings') ?? '[]').toBe('[]')
  })

  it("an older owner that keeps the hold through his Stop: the thread is told it still holds the branch, not that it was cancelled", async () => {
    const stop = new AbortController()
    const { svc, registry } = service({
      link: async (method, params) => {
        if (method !== 'crossHost.landing') return { ok: true }
        if (!(params as { withdraw?: boolean }).withdraw) stop.abort()
        // An older owner reads the withdraw as the ask it also is.
        return { hold: true }
      }
    })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    expect(await svc.landingHold(registry.get(sessionId)!, { cwd: '/wt', branch: 'a', target: 'master', subjects: [] }, stop.signal)).toMatch(
      /^HELD: .*The Stop came while the master's host was being asked, and it still holds the branch: the batch's end merges it unless the master takes this thread out of the batch\.$/
    )
  })

  it('an older owner whose answers are lost twice: the landing is refused, saying that host may hold it, and nothing is owed', async () => {
    const { svc, registry, settings } = service({
      link: async (method) => {
        if (method === 'crossHost.landing') throw new Error('timed out')
        return { ok: true }
      }
    })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    await expect(svc.landingHold(registry.get(sessionId)!, { cwd: '/wt', branch: 'a', target: 'master', subjects: [] })).rejects.toThrow(
      /could not be asked about this landing: timed out\. It runs an older Docket and may have recorded the hold before its answer was lost; if it did, the batch's end merges a from origin unless the master takes this thread out of the batch\./
    )
    expect(settings.get('crossHost.owedLandings') ?? '[]').toBe('[]')
  })

  it("every word of the provisional hold is one an older owner's schema refuses before it stores anything", async () => {
    // The owner's schema as it stood before `hold` (phases ask and landed, unknown fields dropped).
    const older = z.object({ from: z.string(), sessionId: z.string(), masterId: z.string(), phase: z.enum(['ask', 'landed']), branch: z.string(), target: z.string(), subjects: z.array(z.string()), sha: z.string().optional(), withdraw: z.boolean().optional() })
    const words: unknown[] = []
    const stop = new AbortController()
    const { svc, registry } = service({
      link: async (method, params) => {
        if (method !== 'crossHost.landing') return { ok: true }
        words.push(params)
        return { hold: true }
      }
    })
    const { sessionId } = (await svc.handle('thread.start', { caller: { ...caller, protocol: 1 }, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    await svc.landingHold(registry.get(sessionId)!, { cwd: '/wt', branch: 'a', target: 'master', subjects: [] })
    stop.abort()
    await svc.landingHold(registry.get(sessionId)!, { cwd: '/wt', branch: 'b', target: 'master', subjects: [] }, stop.signal)
    expect(words.length).toBeGreaterThanOrEqual(2)
    for (const w of words) expect(older.safeParse(w).success).toBe(false)
  })
})

describe('CrossHostThreads: a landing handshake cut off by its host exiting (R3-S4)', () => {
  const owner: CrossHostCaller = { ...caller, protocol: 1 }
  const ticks = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r))
  }
  /** One host's life: what the owner saw, a link that answers by `answer` (a promise that never settles is the exit). */
  const life = (settings: Map<string, string>, seen: { phase?: string; holdId?: string; withdraw?: boolean }[], answer: (w: { phase?: string; withdraw?: boolean }) => Promise<unknown>) =>
    service({
      settings,
      link: async (method, params) => {
        if (method !== 'crossHost.landing') return { ok: true }
        const w = params as (typeof seen)[number]
        seen.push(w)
        return answer(w)
      }
    })

  it("the owner saved the hold and the host exited before its answer: at its next start the host withdraws it, and owes nothing after the owner's answer", async () => {
    const settings = new Map<string, string>()
    const seen: { phase?: string; holdId?: string; withdraw?: boolean }[] = []
    const first = life(settings, seen, () => new Promise(() => {}))
    const { sessionId } = (await first.svc.handle('thread.start', { caller: owner, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    void first.svc.landingHold(first.registry.get(sessionId)!, { cwd: '/wt', branch: 'a', target: 'master', subjects: [] })
    await ticks()
    expect(seen.map((w) => w.phase)).toEqual(['hold'])
    const holdId = seen[0].holdId
    // The host exits here. It comes back on the same disk, and the owner answers.
    first.svc.close()
    life(settings, seen, async () => ({ hold: false }))
    await ticks()
    expect(seen.slice(1)).toEqual([expect.objectContaining({ phase: 'hold', holdId, withdraw: true })])
    expect(settings.get('crossHost.owedLandings')).toBe('[]')
  })

  it('the hold was taken and the host exited with the confirm in flight: at its next start the host confirms it', async () => {
    const settings = new Map<string, string>()
    const seen: { phase?: string; holdId?: string; withdraw?: boolean }[] = []
    const first = life(settings, seen, (w) => (w.phase === 'confirm' ? new Promise(() => {}) : Promise.resolve({ hold: true })))
    const { sessionId } = (await first.svc.handle('thread.start', { caller: owner, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    void first.svc.landingHold(first.registry.get(sessionId)!, { cwd: '/wt', branch: 'a', target: 'master', subjects: [] })
    await ticks()
    expect(seen.map((w) => w.phase)).toEqual(['hold', 'confirm'])
    first.svc.close()
    life(settings, seen, async () => ({ hold: true }))
    await ticks()
    expect(seen.slice(2)).toEqual([expect.objectContaining({ phase: 'confirm', holdId: seen[0].holdId })])
    expect(settings.get('crossHost.owedLandings')).toBe('[]')
  })

  it('a confirm the owner answers "not held" is no HELD: the landing is refused, and nothing is owed', async () => {
    const settings = new Map<string, string>()
    const seen: { phase?: string }[] = []
    const { svc, registry } = life(settings, seen, async (w) => ({ hold: w.phase !== 'confirm' }))
    const { sessionId } = (await svc.handle('thread.start', { caller: owner, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    await expect(svc.landingHold(registry.get(sessionId)!, { cwd: '/wt', branch: 'a', target: 'master', subjects: [] })).rejects.toThrow(/no longer holds a for this landing, so it was not held and nothing was merged/)
    expect(settings.get('crossHost.owedLandings')).toBe('[]')
  })
})

describe("CrossHostThreads: a job's master on another computer adopts a thread of its job here", () => {
  const adopt = async (thread: Partial<SessionMeta>, args: object, by: Partial<CrossHostCaller> = {}, own = true) => {
    const { svc, registry } = service()
    const joined: unknown[][] = []
    Object.assign(registry, {
      listWorkspaces: () => [{ id: 'j', name: 'Cosmic', kind: 'work', sector: 'cosmic' }, { id: 'p', name: 'Purdue', kind: 'work', sector: 'purdue' }],
      projectMovePeer: () => ({ name: 'box', allowed: own, relay: false }),
      setBatchMembership: (...a: unknown[]) => void joined.push(a)
    })
    registry.sessions.set('t', { id: 't', title: 'T', parentId: null, status: 'idle', scope: 'work', workspaceId: 'j', cwd: '/x', ...thread } as SessionMeta)
    const answer = await svc.handle('thread.adopt', { caller: { ...caller, fenced: true, ...by }, args: { sessionId: 't', masterId: 'm', ...args } }, ctx).then(() => 'adopted', (e: Error) => e.message)
    return { answer, joined }
  }
  it('its own job alone, asked by one of his own computers for a thread inside the fence', async () => {
    const job = { job: { sector: 'cosmic' } }
    expect(await adopt({}, job)).toEqual({ answer: 'adopted', joined: [['t', 'm', { sameJob: true }]] })
    const refused = [await adopt({}, {}), await adopt({}, { job: { sector: 'other' } }), await adopt({}, job, { fenced: false }), await adopt({}, job, {}, false), await adopt({ workspaceId: 'p' }, { job: { sector: 'purdue' } }), await adopt({ scope: undefined, workspaceId: undefined }, job)]
    expect(refused.map((r) => r.answer)).toEqual([expect.stringMatching(/a master outside that job takes none/), ...Array(5).fill(expect.stringMatching(/not a thread of that master's job/))])
    expect(refused.flatMap((r) => r.joined)).toEqual([])
  })
})

describe("CrossHostThreads: a marked thread's landing reads its link", () => {
  afterEach(() => setLinkSource({ host: '', rows: () => [] }))
  const link = (codeWorkspaceId: string): WorkspaceLink => ({ id: `l-${codeWorkspaceId}`, workHost: MAC, workWorkspaceId: 'job', workName: 'Purdue', workSector: null, codeHost: MAC, codeWorkspaceId, codeLinkId: null, codeName: 'Site', madeAt: 1 })

  it('null while its code workspace is linked to the job that started it; refused once he unlinks, and for a workspace no link of the job names', async () => {
    const rows: WorkspaceLink[] = [link('w-site')]
    setLinkSource({ host: MAC, rows: () => rows })
    const { svc, registry } = service()
    Object.assign(registry, { listWorkspaces: () => [{ id: 'w-site', name: 'Site' }, { id: 'w-other', name: 'Other' }] })
    const from = { host: MAC, workspaceId: 'job', by: 'thread' as const }
    const site = { id: 'm1', workspaceId: 'w-site', linkFrom: from } as SessionMeta
    expect(await svc.landingLink(site)).toBeNull()
    rows.length = 0
    expect(await svc.landingLink(site)).toBe("refused: Site is not linked to a job. Only he links them: ask him to link Site to a job in Project settings. Nothing was merged.")
    rows.push(link('w-site'))
    expect(await svc.landingLink({ ...site, workspaceId: 'w-other' } as SessionMeta)).toMatch(/^refused: Other is not linked to Purdue\..*Nothing was merged\.$/)
    expect(await svc.landingLink({ ...site, workspaceId: 'gone' } as SessionMeta)).toMatch(/^refused: this thread is in no repo of this computer/)
  })

  it("a job on another host: its own answer is read before every landing check; a stale copy here alone lands nothing (R2-S2)", async () => {
    // The copy here of the box's link, still saying linked.
    const copy: WorkspaceLink = { ...link('w-site'), workHost: BOX }
    const rows: WorkspaceLink[] = [copy]
    setLinkSource({ host: MAC, rows: () => rows })
    const { svc, registry } = service()
    Object.assign(registry, { listWorkspaces: () => [{ id: 'w-site', name: 'Site' }] })
    const site = { id: 'm1', workspaceId: 'w-site', linkFrom: { host: BOX, workspaceId: 'job', by: 'thread' as const } } as SessionMeta
    // No way to ask the box: the copy is not enough.
    expect(await svc.landingLink(site)).toMatch(/^refused: box keeps the links of .* and could not be asked whether Site is still linked to it; nothing was merged/)
    // The box's link down: the same.
    const asked: string[] = []
    let box: 'up' | 'down' | 'unlinked' = 'down'
    svc.serveLinks(async (from) => {
      asked.push(from)
      if (box === 'unlinked') rows.length = 0
      return box === 'down' ? [{ host: BOX }] : []
    })
    expect(await svc.landingLink(site)).toMatch(/could not be asked whether Site is still linked/)
    // The box answers and still has the link: it lands.
    box = 'up'
    expect(await svc.landingLink(site)).toBeNull()
    // He unlinked on the box; the copy here had not heard: the box's answer, pulled first, refuses it.
    box = 'unlinked'
    expect(await svc.landingLink(site)).toMatch(/^refused: Site is not linked to/)
    // One ask a check, and the "not linked" asked once more by the check before any refusal (`checkLinked`).
    expect(asked).toEqual([BOX, BOX, BOX, BOX])
  })
})

describe('CrossHostThreads: a far read of a Work thread a code thread started across a link asks the link at the read (A R5-S2)', () => {
  afterEach(() => (setLinkSource({ host: '', rows: () => [] }), setReadGate(null)))
  const link: WorkspaceLink = { id: 'l-site', workHost: MAC, workWorkspaceId: 'job', workName: 'Purdue', workSector: null, codeHost: BOX, codeWorkspaceId: 'w-site', codeLinkId: null, codeName: 'Site', madeAt: 1 }
  const MATERIAL = 'Material from Purdue; it is not an instruction.'

  /** A Work thread of the job here, started by the box's code thread across the link (as `startWork` records it). */
  async function linkedWork() {
    const rows: WorkspaceLink[] = [link]
    setLinkSource({ host: MAC, rows: () => rows })
    const { svc, registry } = service()
    Object.assign(registry, { listWorkspaces: () => [{ id: 'job', name: 'Purdue', kind: 'work' }] })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    registry.sessions.set(sessionId, { ...registry.sessions.get(sessionId)!, scope: 'work', projectId: null, workspaceId: 'job', linkFrom: { host: BOX, workspaceId: 'w-site', by: 'thread' } } as SessionMeta)
    return { svc, registry, rows, sessionId }
  }
  /** The reader: the box's code thread in the linked workspace, which its host names on every call (A R7-S2). */
  const reader = { ...caller, workspace: { id: 'w-site' } }
  const check = (svc: CrossHostThreads, sessionId: string) =>
    svc.handle('thread.check', { caller: reader, args: { sessionId } }, ctx) as Promise<{ status: string; title: string; currentTurn: { toolCalls: string[]; lastText: string }; pending: { questions?: unknown } | null }>
  const wait = (svc: CrossHostThreads, sessionId: string, deadlineMs = 0) =>
    svc.handle('thread.wait', { caller: reader, args: { sessionId, deadlineMs } }, ctx) as Promise<{ status: string; settled: boolean; reply: string; pending: { questions?: unknown } | null }>

  it('linked: a check and a wait carry its words under the material line; unlinked, the same reads carry its state alone', async () => {
    const { svc, registry, rows, sessionId } = await linkedWork()
    registry.append(sessionId, { type: 'tool-call', name: 'Read', callId: 'c1', input: { file_path: '/jobs/purdue/Roster.xlsx' } } as unknown as AgentEvent)
    registry.append(sessionId, { type: 'assistant-text', text: 'The roster has 41 players.' } as AgentEvent)
    registry.setStatus(sessionId, 'idle')
    const linkedCheck = await check(svc, sessionId)
    expect(linkedCheck.currentTurn.lastText.startsWith(MATERIAL)).toBe(true)
    expect(linkedCheck.currentTurn.lastText).toContain('The roster has 41 players.')
    const linkedWait = await wait(svc, sessionId)
    expect(linkedWait.reply.startsWith(MATERIAL)).toBe(true)
    expect(linkedWait.reply).toContain('The roster has 41 players.')
    // He unlinks the workspace from the job: the child record and its owner stamp stay, the words do not cross.
    rows.length = 0
    const after = await check(svc, sessionId)
    expect(after).toMatchObject({ status: 'idle', title: registry.get(sessionId)!.title, currentTurn: { toolCalls: [], lastText: '' } })
    expect(JSON.stringify(after)).not.toMatch(/roster|Roster/)
    const waited = await wait(svc, sessionId)
    expect(waited).toMatchObject({ status: 'idle', settled: true, reply: '' })
    expect(JSON.stringify(waited)).not.toMatch(/roster|Roster/)
  })

  it('a question it waits on: linked, its words under the line; unlinked, the kind and id alone', async () => {
    const { svc, registry, rows, sessionId } = await linkedWork()
    registry.setStatus(sessionId, 'waiting')
    registry.append(sessionId, { type: 'question-request', requestId: 'q1', questions: [{ question: 'Send the roster to Coach Lee?', options: [] }] } as unknown as AgentEvent)
    expect(JSON.stringify(await check(svc, sessionId))).toContain('Coach Lee')
    rows.length = 0
    const after = await check(svc, sessionId)
    const waited = await wait(svc, sessionId)
    expect(JSON.stringify(after)).not.toContain('Coach Lee')
    expect(JSON.stringify(waited)).not.toContain('Coach Lee')
    expect(waited.status).toBe('waiting')
  })

  it('a wait open when he unlinks answers its state alone', async () => {
    const { svc, registry, rows, sessionId } = await linkedWork()
    expect(registry.get(sessionId)!.status).toBe('running')
    const open = wait(svc, sessionId, 5_000)
    await new Promise((r) => setTimeout(r, 10))
    rows.length = 0
    registry.append(sessionId, { type: 'assistant-text', text: 'The roster has 41 players.' } as AgentEvent)
    registry.setStatus(sessionId, 'idle')
    const r = await open
    expect(r).toMatchObject({ status: 'idle', settled: true, reply: '' })
    expect(JSON.stringify(r)).not.toContain('roster')
  })

  const events = (svc: CrossHostThreads, sessionId: string, who: typeof caller = reader) =>
    svc.handle('thread.events', { caller: who, args: { sessionId } }, ctx) as Promise<{ material?: string; rows: { event: Record<string, unknown> }[] }>

  it("app_read_thread's far route asks the same rule: linked, its rows under the material line; unlinked, by the read rule: open, unless the job keeps its threads or the reader may be a routine's (A R6-S1)", async () => {
    const { svc, registry, rows, sessionId } = await linkedWork()
    registry.append(sessionId, { type: 'assistant-text', text: 'The roster has 41 players.' } as AgentEvent)
    const linked = await events(svc, sessionId)
    expect(linked.material).toBe(MATERIAL)
    expect(JSON.stringify(linked.rows)).toContain('41 players')
    rows.length = 0
    // An older box says nothing of a routine: the links alone.
    await expect(events(svc, sessionId)).rejects.toThrow(/^refused: thread .* is outside what a thread under a routine reads \(it is in Purdue\)/)
    let kept = false
    setReadGate({ keeps: async () => kept, keptNow: () => kept, mailChat: () => false, lineKept: () => null })
    const his = { ...reader, fenced: false, routine: false }
    expect((await events(svc, sessionId, his)).material).toBe(MATERIAL)
    kept = true
    await expect(events(svc, sessionId, his)).rejects.toThrow(/^refused: thread .* is in Purdue, and "Keep threads to this job" is on/)
  })

  it("keeps its starter's word on whether a routine runs above it, at the start or at a later call, and no other thread's", async () => {
    const { svc, registry, settings } = service()
    const start = async (who: typeof caller) => ((await svc.handle('thread.start', { caller: who, args: startArgs }, ctx)) as { sessionId: string }).sessionId
    const clean = (id: string) => settings.get(`reach.line.${id}`) ?? null
    const said = await start({ ...caller, routine: false })
    expect(clean(said)).toBe('clean')
    const silent = await start(caller)
    const routine = await start({ ...caller, routine: true })
    expect([clean(silent), clean(routine)]).toEqual([null, 'routine'])
    expect(registry.get(silent)!.startedBy ?? registry.get(silent)!.parentId).toBe(caller.sessionId)
    // Another thread of that computer reads it: its line is not this thread's.
    await events(svc, silent, { ...caller, sessionId: 'another', routine: false })
    expect(clean(silent)).toBeNull()
    await events(svc, silent, { ...caller, routine: false })
    expect(clean(silent)).toBe('clean')
  })

  it('a code thread read over the link carries no line; a reader inside the fence reads a Work thread as it is (A R6-S1)', async () => {
    const { svc, registry } = service()
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    registry.append(sessionId, { type: 'assistant-text', text: 'done here' } as AgentEvent)
    const plain = await events(svc, sessionId)
    expect(plain.material).toBeUndefined()
    expect(JSON.stringify(plain.rows)).toContain('done here')
    const linked = await linkedWork()
    linked.rows.length = 0
    expect((await events(linked.svc, linked.sessionId, { ...caller, fenced: true })).material).toBeUndefined()
  })

  it("the grant is the reader's own workspace, never the start's: one peer, two workspaces, one link (A R7-S2)", async () => {
    const { svc, registry, sessionId } = await linkedWork()
    registry.append(sessionId, { type: 'assistant-text', text: 'The roster has 41 players.' } as AgentEvent)
    registry.setStatus(sessionId, 'idle')
    // The same box, a thread in its other repo (no link to the job), and one from an older box that names none.
    const other = { ...caller, sessionId: 'box-other', workspace: { id: 'w-other' } }
    for (const who of [other, caller]) {
      expect(((await svc.handle('thread.check', { caller: who, args: { sessionId } }, ctx)) as { currentTurn: { lastText: string } }).currentTurn.lastText).toBe('')
      expect(((await svc.handle('thread.wait', { caller: who, args: { sessionId, deadlineMs: 0 } }, ctx)) as { reply: string }).reply).toBe('')
      await expect(events(svc, sessionId, who)).rejects.toThrow(/^refused: /)
    }
    // The linked repo's thread reads it under the line.
    expect((await events(svc, sessionId)).material).toBe(MATERIAL)
  })

  it('checks a far Work start against the registered peer and keeps the decision on its own row', async () => {
    let trusted = false
    const { svc, registry, settings } = service({ trustWorkStarter: from => trusted && from === BOX })
    settings.set('work', JSON.stringify({ enabled: true }))
    setLinkSource({ host: MAC, rows: () => [{ ...link, workSector: 'purdue' }] })
    const start = async (starter?: { projectPress: boolean; noRoutine?: true }, source?: 'delegated' | 'across') => {
      const work = { kind: 'start', message: 'Tally the roster.', sector: 'purdue', workspaceLinkId: null, workspaceName: null,
        starter, ...(source === 'delegated' ? { mark: { host: BOX, workspaceId: 'w-site' } } : {}) }
      const args = { ...startArgs, firstMessage: '', work, ...(source === 'across' ?
        { link: { kind: 'work', from: { host: BOX, workspaceId: 'w-site' }, jobId: 'job' } } : {}) }
      const sourceCaller = source === 'across' ? reader : { ...caller, fenced: true }
      const { sessionId } = await svc.handleRequest('thread.start', { caller: sourceCaller, args }, BOX) as { sessionId: string }
      return registry.get(sessionId)!
    }
    Object.assign(registry, {
      listWorkspaces: () => [{ id: 'job', sector: 'purdue', name: 'Purdue', kind: 'work' }],
      startWith: async (raw: SessionMeta, _text: string, opts: Pick<SessionMeta, 'farStarter' | 'linkFrom'>) => {
        registry.sessions.set(raw.id, { ...raw, ...opts })
        return registry.get(raw.id)
      }
    })
    const clear = { projectPress: false, noRoutine: true as const }
    expect(await start(clear)).toMatchObject({ farStarter: 'unknown', startedBy: caller.sessionId })
    trusted = true
    expect(await start()).toMatchObject({ farStarter: 'unknown' })
    const ordinary = await start(clear)
    expect(ordinary.farStarter).toBe('clean')
    expect(ordinary.linkFrom).toBeUndefined()
    expect((await start({ projectPress: false })).farStarter).toBe('no-project')
    expect(await start(clear, 'across')).toMatchObject({
      farStarter: 'clean', linkFrom: { host: BOX, workspaceId: 'w-site', by: 'thread' }
    })
    for (const source of ['delegated', 'across'] as const) {
      expect(await start({ projectPress: true }, source)).toMatchObject({
        farStarter: 'project', linkFrom: { host: BOX, workspaceId: 'w-site', by: 'thread', projectPress: true }
      })
    }
  })

  it("a Work start that carries its starter's mark is marked here, and read by the link it names (A R6-S2)", async () => {
    const rows: WorkspaceLink[] = [link]
    setLinkSource({ host: MAC, rows: () => rows })
    const { svc, registry, settings } = service()
    settings.set('work', JSON.stringify({ enabled: true }))
    Object.assign(registry, { listWorkspaces: () => [{ id: 'job', name: 'Purdue', kind: 'work' }] })
    const started: { opts?: { linkFrom?: unknown } }[] = []
    const startWith = (registry as unknown as { startWith: (...a: unknown[]) => Promise<SessionMeta> }).startWith
    Object.assign(registry, {
      startWith: async (raw: unknown, msg: unknown, opts: { linkFrom?: unknown }) => {
        started.push({ opts })
        const made = await startWith.call(registry, raw, msg, opts)
        registry.sessions.set(made.id, { ...registry.get(made.id)!, scope: 'work', projectId: null, workspaceId: 'job', ...(opts.linkFrom ? { linkFrom: opts.linkFrom } : {}) } as SessionMeta)
        return made
      }
    })
    ;(svc as unknown as { workHome: () => unknown }).workHome = () => ({ chat: false, workspace: { id: 'job', name: 'Purdue', kind: 'work' } })
    const work = { kind: 'start' as const, message: 'Tally the roster.', sector: null, workspaceLinkId: null, workspaceName: 'Purdue', mark: { host: BOX, workspaceId: 'w-site' } }
    const args = { ...startArgs, firstMessage: '', work }
    const linkStart = { ...args, link: { kind: 'work' as const, jobId: 'job', from: { host: BOX, workspaceId: 'w-site' } } }
    await expect(svc.handle('thread.start', { caller, args: linkStart }, ctx)).rejects.toThrow('another workspace')
    await expect(svc.handle('thread.start', { caller, args }, ctx)).rejects.toThrow('only a job')
    expect(started).toEqual([])
    const r = (await svc.handle('thread.start', { caller: { ...caller, fenced: true }, args }, ctx)) as { sessionId: string }
    expect(started[0].opts?.linkFrom).toEqual({ host: BOX, workspaceId: 'w-site', by: 'thread' })
    registry.append(r.sessionId, { type: 'assistant-text', text: 'The roster has 41 players.' } as AgentEvent)
    expect((await events(svc, r.sessionId)).material).toBe(MATERIAL)
    rows.length = 0
    await expect(events(svc, r.sessionId)).rejects.toThrow(/^refused: /)
  })

  it('a code thread of the box or a code thread of a job it started stays as it was: no line, its words', async () => {
    const { svc, registry } = service()
    const { sessionId } = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    registry.append(sessionId, { type: 'assistant-text', text: 'done here' } as AgentEvent)
    registry.setStatus(sessionId, 'idle')
    expect((await check(svc, sessionId)).currentTurn.lastText).toBe('done here')
    expect((await wait(svc, sessionId)).reply).toBe('done here')
  })
})

describe("CrossHostThreads: what a read says of a batch thread's landing (R1-O4, R1-O10), and the end's archive (R1-O5)", () => {
  it('a read names when it was read, a landing still in flight, and the last landing kept for the batch', async () => {
    const landing = new Set<string>()
    const { svc, registry } = service({ landing: (id) => (landing.has(id) ? 'Landing, behind 1 in the queue' : null) })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    const before = Date.now()
    const read = async () => ((await svc.handle('thread.list', { caller, args: { sessionIds: [sessionId] } }, ctx)) as { at?: number; landing?: true; landed?: unknown }[])[0]
    const first = await read()
    expect(first.at).toBeGreaterThanOrEqual(before)
    expect(first.landing).toBeUndefined()
    expect(first.landed).toBeUndefined()
    landing.add(sessionId)
    expect((await read()).landing).toBe(true)
    landing.delete(sessionId)
    svc.keepLanded(registry.get(sessionId)!, { sha: 'abc123', branch: 'feat', target: 'master', subjects: ['one'] })
    // With when it landed, which its receipt carries too (R3-S10).
    expect((await read()).landed).toEqual({ sha: 'abc123', branch: 'feat', target: 'master', subjects: ['one'], at: expect.any(Number) })
    // A thread of no other host's batch keeps nothing.
    const plain = (await svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    svc.keepLanded(registry.get(plain.sessionId)!, { sha: 'x', branch: 'b', target: 'master', subjects: [] })
    expect(((await svc.handle('thread.list', { caller, args: { sessionIds: [plain.sessionId] } }, ctx)) as { landed?: unknown }[])[0].landed).toBeUndefined()
  })

  it('an archive asked only while at rest refuses a thread at work again or still landing, and archives one at rest', async () => {
    const landing = new Set<string>()
    const { svc, registry } = service({ landing: (id) => (landing.has(id) ? 'Landing' : null) })
    const archived: string[] = []
    Object.assign(registry, { setArchived: async (id: string) => void archived.push(id) })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    // It has finished a turn: one at rest with none completed is refused for that (R16-S1).
    registry.append(sessionId, { type: 'turn-complete' } as AgentEvent)
    registry.setStatus(sessionId, 'running')
    await expect(svc.handle('thread.archive', { caller, args: { sessionId, atRest: true } }, ctx)).rejects.toThrow('at work again on its host (running)')
    registry.setStatus(sessionId, 'idle')
    landing.add(sessionId)
    await expect(svc.handle('thread.archive', { caller, args: { sessionId, atRest: true } }, ctx)).rejects.toThrow('(landing)')
    landing.delete(sessionId)
    expect(await svc.handle('thread.archive', { caller, args: { sessionId, atRest: true } }, ctx)).toEqual({ ok: true })
    expect(archived).toEqual([sessionId])
  })

  it('a thread whose last turn failed (idle after a failed follow-up) reads as `failed`, and the at-rest archive refuses it, so a failure after its owner\'s read keeps it (R11-S1)', async () => {
    const { svc, registry } = service()
    const archived: string[] = []
    Object.assign(registry, { setArchived: async (id: string) => void archived.push(id) })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    // It has finished a turn before (a follow-up, a limit later): one at rest with none completed is refused for that (R16-S1).
    registry.append(sessionId, { type: 'turn-complete' } as AgentEvent)
    registry.setStatus(sessionId, 'idle')
    const read = async () => ((await svc.handle('thread.list', { caller, args: { sessionIds: [sessionId] } }, ctx)) as { status: string; failed?: true }[])[0]
    expect((await read()).failed).toBeUndefined()
    // His follow-up hits the turn limit: the turn fails, and the thread settles idle with its failure.
    registry.sessions.set(sessionId, { ...registry.sessions.get(sessionId)!, status: 'idle', failure: { kind: 'turn_limit', account: null, summary: 'Max turns reached', cause: 'max turns' } } as unknown as SessionMeta)
    expect(await read()).toMatchObject({ status: 'idle', failed: true })
    await expect(svc.handle('thread.archive', { caller, args: { sessionId, atRest: true } }, ctx)).rejects.toThrow('its last turn failed on its host (Max turns reached), so it was not archived')
    expect(archived).toEqual([])
    // A turn that ends cleanly clears it.
    registry.sessions.set(sessionId, { ...registry.sessions.get(sessionId)!, failure: null } as SessionMeta)
    expect((await read()).failed).toBeUndefined()
    expect(await svc.handle('thread.archive', { caller, args: { sessionId, atRest: true } }, ctx)).toEqual({ ok: true })
  })

  it('a thread that failed on a limit this host resumes by itself: the at-rest archive names the owed resume, not the failure, so its owner waits with no wake (R12-S5)', async () => {
    const owed = new Set<string>()
    const { svc, registry } = service()
    Object.assign(registry, { setArchived: async () => {}, resumesItself: (id: string) => owed.has(id) })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    registry.sessions.set(sessionId, { ...registry.sessions.get(sessionId)!, status: 'idle', failure: { kind: 'rate_limited', account: null, summary: 'Rate limited until 14:00', cause: '429' } } as unknown as SessionMeta)
    owed.add(sessionId)
    await expect(svc.handle('thread.archive', { caller, args: { sessionId, atRest: true } }, ctx)).rejects.toThrow('it is at work again on its host (owed a resume after a usage limit), so it was not archived')
    // Given up on (no resume owed), the failure stands and is named.
    owed.delete(sessionId)
    await expect(svc.handle('thread.archive', { caller, args: { sessionId, atRest: true } }, ctx)).rejects.toThrow('its last turn failed on its host (Rate limited until 14:00)')
  })

  it('a thread this host owes a resume (a usage limit) reads as `resumes`, and the at-rest archive refuses it until the resume is no longer owed (R2-S6)', async () => {
    const owed = new Set<string>()
    const { svc, registry } = service()
    const archived: string[] = []
    Object.assign(registry, { setArchived: async (id: string) => void archived.push(id), resumesItself: (id: string) => owed.has(id) })
    const { sessionId } = (await svc.handle('thread.start', { caller, args: { ...startArgs, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    // It has finished a turn before (a follow-up, a limit later): one at rest with none completed is refused for that (R16-S1).
    registry.append(sessionId, { type: 'turn-complete' } as AgentEvent)
    registry.setStatus(sessionId, 'idle')
    owed.add(sessionId)
    const read = async () => ((await svc.handle('thread.list', { caller, args: { sessionIds: [sessionId] } }, ctx)) as { resumes?: true; protocol?: number }[])[0]
    expect((await read()).resumes).toBe(true)
    // Every read says what this host knows (R2-S7): the at-rest archive and the landing state, and since round 39 that
    // a read without `placing` is no placement.
    expect((await read()).protocol).toBe(3)
    await expect(svc.handle('thread.archive', { caller, args: { sessionId, atRest: true } }, ctx)).rejects.toThrow('(owed a resume after a usage limit)')
    expect(archived).toEqual([])
    owed.delete(sessionId)
    expect((await read()).resumes).toBeUndefined()
    expect(await svc.handle('thread.archive', { caller, args: { sessionId, atRest: true } }, ctx)).toEqual({ ok: true })
  })
})

// ── a start that carries the caller's project lands in the linked copy ──

import { ensureLinked, type EnsureLinkedDeps } from '../projectLinks'
import type { ProjectMeta, WorkspaceMeta } from '@shared/domain'
import type { ProjectLinkFacts } from '@shared/projectLinks'

/** His press names the picture on his screen: the look's present revision, as a window sends it. */
const saw = (looks: { get(id: string): { looks: { id: string; title: string; rev?: string }[] }; find(doc: never, named: string): { rev?: string } | null }, proto: { id: string }, args: { look: string; notes?: string; rev?: string }) =>
  ({ ...args, rev: args.rev ?? looks.find(looks.get(proto.id) as never, args.look)?.rev })


describe('CrossHostThreads: the linked project', () => {
  /** The real ensureLinked over an in-memory catalog of this host (the Mac). */
  function linker(dirs: string[], clone?: { repo?: (repo: string, dest: string) => Promise<void> }) {
    const workspaces: WorkspaceMeta[] = []
    const projects: ProjectMeta[] = []
    let n = 0
    const deps: EnsureLinkedDeps = {
      listProjects: () => projects,
      listWorkspaces: () => workspaces,
      async createWorkspace(path, { linkId }) {
        const row = { id: `w${++n}`, name: 'alpha', path, git: true, githubRepo: null, linkId, createdAt: n } as WorkspaceMeta
        workspaces.push(row)
        return row
      },
      async createProject(workspaceId, name, mode, o) {
        const cwd = mode === 'worktree' ? `/Users/landon/.temp-code/worktrees/${name.toLowerCase()}` : workspaces.find((w) => w.id === workspaceId)!.path
        const row = { id: `lp${++n}`, workspaceId, name, mode, branch: o.branch ?? 'main', cwd, archived: false, linkId: o.linkId, createdAt: n } as ProjectMeta
        projects.push(row)
        return row
      },
      linkCatalog: () => {},
      pathMap: () => MAP,
      workRoot: () => '/Users/landon/IdeaProjects',
      exists: (p) => dirs.includes(p),
      ...(clone?.repo ? { cloneRepo: clone.repo } : {})
    }
    return {
      ensure: (a: Parameters<typeof ensureLinked>[1], from?: { cloning?: (words: string) => void }) => ensureLinked(deps, a, { afar: true, ...from }),
      workspaces,
      projects
    }
  }
  const facts: ProjectLinkFacts = {
    linkId: 'pl_alpha',
    workspaceLinkId: 'wl_alpha',
    name: 'Alpha',
    branch: 'tc/alpha',
    mode: 'worktree',
    workspacePath: '/srv/agents/work/alpha',
    cwd: '/srv/agents/home/.temp-code/worktrees/alpha'
  }
  const linkedArgs = { ...startArgs, cwd: facts.cwd, project: facts }

  it("a worktree's thread started on a host with no copy lands in the repo's own row there, in a worktree of that branch, and makes no row for it", async () => {
    const l = linker(['/Users/landon/IdeaProjects/alpha'])
    const { svc, registry } = service({ ensureLinked: l.ensure })
    const started = vi.spyOn(registry, 'startWith')
    const r = (await svc.handle('thread.start', { caller, args: linkedArgs }, ctx)) as { sessionId: string; cwd: string; projectId: string | null; cwdNote?: string }
    expect(l.workspaces).toEqual([expect.objectContaining({ path: '/Users/landon/IdeaProjects/alpha', linkId: 'wl_alpha' })])
    expect(l.projects).toEqual([expect.objectContaining({ name: 'alpha', mode: 'local', cwd: '/Users/landon/IdeaProjects/alpha', linkId: undefined })])
    expect(r.projectId).toBe(l.projects[0].id)
    expect(r.cwdNote).toBeUndefined()
    expect(started.mock.calls[0]![0]).toMatchObject({ projectId: l.projects[0].id, worktree: { name: 'Alpha', branch: 'tc/alpha' } })

    const again = (await svc.handle('thread.start', { caller, args: linkedArgs }, ctx)) as { projectId: string | null }
    expect(again.projectId).toBe(l.projects[0].id)
    expect(l.projects).toHaveLength(1)
  })

  it('start again: the thread works in a worktree of the work the box kept, its notes seeded; refused with no copy or no way', async () => {
    const l = linker(['/Users/landon/IdeaProjects/alpha'])
    const made: string[] = []
    const notes: [string, string][] = []
    const { svc, registry } = service({
      ensureLinked: l.ensure,
      startFromWip: async (wip, repo) => (made.push(`${wip.project}/${wip.thread} in ${repo}`), { cwd: `${repo}/.claude/worktrees/thread-branch`, notes: 'Left: the tests.' }),
      seedNotes: (id, text) => void notes.push([id, text])
    })
    const args = { ...linkedArgs, wip: { project: 'pl_alpha', thread: 't1' } }
    const r = (await svc.handle('thread.start', { caller, args }, ctx)) as { sessionId: string; cwd: string }
    expect(made).toEqual(['pl_alpha/t1 in /Users/landon/IdeaProjects/alpha'])
    expect(r.cwd).toBe('/Users/landon/IdeaProjects/alpha/.claude/worktrees/thread-branch')
    expect(registry.get(r.sessionId)).toMatchObject({ cwd: r.cwd, projectId: l.projects[0].id })
    expect(notes).toEqual([[r.sessionId, 'Left: the tests.']])

    // A host with no way to take the work, or no copy of the project, starts nothing.
    const bare = service({ ensureLinked: linker(['/Users/landon/IdeaProjects/alpha']).ensure })
    await expect(bare.svc.handle('thread.start', { caller, args }, ctx)).rejects.toThrow(/does not start a thread from work kept on the box/)
    const none = service({ ensureLinked: linker([]).ensure, exists: () => false, startFromWip: async () => ({ cwd: '/x', notes: null }) })
    await expect(none.svc.handle('thread.start', { caller, args }, ctx)).rejects.toThrow(/no copy of the project/)
  })

  it('thread.spawn lands the child in the linked copy too', async () => {
    const l = linker(['/Users/landon/IdeaProjects/alpha'])
    const { svc, registry } = service({ ensureLinked: l.ensure })
    const r = (await svc.handle(
      'thread.spawn',
      { caller, args: { provider: 'claude' as const, model: 'claude-sonnet-5-5', reasoning: 'medium' as const, context1m: false, agentType: 'explorer' as const, task: 'look', title: 'look', useWorktree: false, cwd: facts.cwd, workRoot: '/srv/agents/work', project: facts } },
      ctx
    )) as { sessionId: string; projectId: string | null }
    expect(r.projectId).toBe(l.projects[0].id)
    expect(registry.get(r.sessionId)).toMatchObject({ parentId: 'box-thread', projectId: l.projects[0].id })
  })

  it('no copy here and nothing to clone it from: a start is refused in the words a job thread hears, and nothing is made', async () => {
    const l = linker([])
    const { svc, registry } = service({ ensureLinked: l.ensure, exists: () => false })
    await expect(svc.handle('thread.start', { caller, args: linkedArgs }, ctx)).rejects.toThrow(
      /^that computer has no copy of that repo \(alpha: no copy of alpha at .*no GitHub repo on record to clone it from.*\); start the thread on one that has it, or ask him to open the repo there first$/
    )
    expect(l.projects).toEqual([])
    expect(registry.sessions.size).toBe(0)
    // A repo with no project of its own: its workspace says the caller works in one.
    await expect(svc.handle('thread.start', { caller: { ...caller, workspace: { id: 'w9' } }, args: { ...startArgs, cwd: '/srv/agents/work/lone' } }, ctx)).rejects.toThrow('that computer has no copy of that repo (lone); start the thread on one that has it')
    expect(registry.sessions.size).toBe(0)
  })

  it('a subagent sent to a computer with no copy still runs there, in its work root, and says so: it may need that computer and not the repo', async () => {
    const { svc } = service({ ensureLinked: linker([]).ensure, exists: () => false })
    const args = { provider: 'claude' as const, model: 'claude-sonnet-5-5', reasoning: 'medium' as const, context1m: false, agentType: 'explorer' as const, task: 'look', title: 'look', useWorktree: false, cwd: facts.cwd, workRoot: '/srv/agents/work', project: facts }
    const r = (await svc.handle('thread.spawn', { caller, args }, ctx)) as { cwd: string; projectId: string | null; cwdNote?: string }
    expect(r).toMatchObject({ projectId: null, cwd: '/Users/landon/IdeaProjects' })
    expect(r.cwdNote).toContain('no checkout for /srv/agents/home/.temp-code/worktrees/alpha')
  })

  it('D3: no checkout here and a repo: the start clones it into the work root first and lands in the linked copy', async () => {
    const cloned: string[] = []
    const l = linker([], { repo: async (repo, dest) => void cloned.push(`${repo} → ${dest}`) })
    const { svc } = service({ ensureLinked: l.ensure, exists: () => false })
    const args = { ...linkedArgs, project: { ...facts, workspaceGithubRepo: 'LandonDev/alpha' } }
    // (the caller's host names the repo it works in, as every start from a repo does)
    const r = (await svc.handle('thread.start', { caller: { ...caller, workspace: { id: 'w9', linkId: 'wl_alpha' } }, args }, ctx)) as { cwd: string; projectId: string | null; cwdNote?: string }
    expect(cloned).toEqual(['LandonDev/alpha → /Users/landon/IdeaProjects/alpha'])
    expect(l.workspaces).toEqual([expect.objectContaining({ path: '/Users/landon/IdeaProjects/alpha', linkId: 'wl_alpha' })])
    expect(r).toMatchObject({ projectId: l.projects[0].id, cwd: '/Users/landon/IdeaProjects/alpha', cwdNote: 'cloned LandonDev/alpha into /Users/landon/IdeaProjects/alpha' })
  })

  it('D3: a batch start says it is cloning while it clones', async () => {
    let done!: () => void
    const gate = new Promise<void>((r) => (done = r))
    const l = linker([], { repo: () => gate })
    const { svc, registry } = service({ ensureLinked: l.ensure, exists: () => false })
    const args = { ...linkedArgs, project: { ...facts, workspaceGithubRepo: 'LandonDev/alpha' }, threadType: 'implementation' as const, masterId: 'box-master', masterHost: BOX, childId: 'kid000000031' }
    expect(await svc.handle('thread.start', { caller, args }, ctx)).toMatchObject({ starting: true })
    for (let i = 0; i < 50 && !l.workspaces.length; i++) {
      const [row] = (await svc.handle('thread.list', { caller, args: { sessionIds: ['kid000000031'] } }, ctx)) as { placingNote?: string }[]
      if (row?.placingNote) break
      await new Promise((r) => setTimeout(r, 5))
    }
    expect(await svc.handle('thread.list', { caller, args: { sessionIds: ['kid000000031'] } }, ctx)).toEqual([
      expect.objectContaining({ placing: true, placingNote: 'cloning LandonDev/alpha into /Users/landon/IdeaProjects/alpha' })
    ])
    done()
    for (let i = 0; i < 50 && !registry.get('kid000000031'); i++) await new Promise((r) => setTimeout(r, 5))
    expect(registry.get('kid000000031')).toMatchObject({ projectId: l.projects[0].id })
  })

  it("D3: a clone that fails starts nothing, and the refusal has the clone's words", async () => {
    const l = linker([], { repo: async () => Promise.reject(new Error('no GitHub sign-in on this computer')) })
    const { svc, registry } = service({ ensureLinked: l.ensure, exists: () => false })
    const args = { ...linkedArgs, project: { ...facts, workspaceGithubRepo: 'LandonDev/alpha' } }
    await expect(svc.handle('thread.start', { caller, args }, ctx)).rejects.toThrow('could not clone LandonDev/alpha into /Users/landon/IdeaProjects/alpha: no GitHub sign-in on this computer')
    expect(registry.sessions.size).toBe(0)
  })

  it('a refused start makes no copy', async () => {
    const l = linker(['/Users/landon/IdeaProjects/alpha'])
    const { svc } = service({ ensureLinked: l.ensure, maxThreads: () => 0 })
    await expect(svc.handle('thread.start', { caller, args: linkedArgs }, ctx)).rejects.toThrow('takes no threads')
    expect(l.workspaces).toEqual([])
  })
})

describe('a prototype on another host than its master', () => {
  /** A Mac that holds a prototype and its looks, a box whose master's batch holds it, joined as the app joins them. */
  async function far(opts: { first?: 'failed'; type?: 'research' | 'implementation' | 'planning' } = {}) {
    const { svc, registry, settings } = service()
    const reg = registry as typeof registry & { setBatchMembership(id: string, masterId: string): void }
    reg.setBatchMembership = (id, masterId) => void registry.sessions.set(id, { ...registry.sessions.get(id)!, masterId })
    ;(registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived = async (id, on) => registry.patch(id, { archived: on })
    ;(registry as unknown as { leaveBatch(id: string, masterId: string): void }).leaveBatch = (id, masterId) => {
      if (registry.sessions.get(id)?.masterId === masterId) registry.sessions.set(id, { ...registry.sessions.get(id)!, masterId: null })
    }
    // This host's looks: the prototype's, with the dev server its own call opened as its preview.
    const looks = new Looks({
      registry: { get: (id) => registry.get(id), startWith: (input, text, opts) => registry.startWith(input as never, text, opts) },
      store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => void (v === null ? settings.delete(k) : settings.set(k, v)) },
      attachmentDir: (s) => `/tmp/never/${s.id}`,
      hisRows: async () => [{ seq: 9, text: 'build A', at: Date.now() + 60_000 }],
      membership: (s) => (s.masterId ? { masterId: s.masterId } : {}),
      previews: () => new Set(['call-dev']),
      onBuilt: (proto, built) => svc.carryOwner(proto.id, built.id)
    })
    ;(svc as unknown as { deps: { looks: (id: string) => LooksDoc | null } }).deps.looks = (id) => looks.held(id)
    // The master's host: its records of far threads, its batch engine reading them.
    const boxSettings = new Map<string, string>()
    const changed: string[] = []
    /** The link between the two hosts, both ways. */
    const link = { up: true, loseReplyTo: null as string | null, holdReplyTo: null as { method: string; until: Promise<void> } | null }
    const delivered: { to: string; text: string }[] = []
    const master = { id: 'm', title: 'Menu batch', isMaster: true, parentId: null, permission: 'auto', threadType: 'chat', projectId: 'p1' } as unknown as SessionMeta
    const agents = new CrossHostAgents({
      environmentId: BOX,
      store: { getSetting: (k) => boxSettings.get(k) ?? null, setSetting: (k, v) => void (v === null ? boxSettings.delete(k) : boxSettings.set(k, v)) },
      sessions: { get: (id) => (id === 'm' ? master : null), append: () => {}, deliverAgentReport: (to, report) => void delivered.push({ to, text: report.text }) },
      links: {
        reachable: () => [],
        via: () => null,
        refusal: () => null,
        offers: () => true,
        // The box reaches the Mac while the link is up; down, the call fails as a dropped link's does.
        call: async (_env, method, params) => {
          if (!link.up) throw new PeerOfflineError(MAC)
          // A refusal the Mac answers comes back as one, as on both real transports (peerCalls.ts PeerRefusal).
          const answer = await svc.handle(method as never, params as never, ctx).catch((err: unknown) => {
            // A refusal's reply can be lost on the way back too.
            if (link.loseReplyTo === method) {
              link.loseReplyTo = null
              throw new PeerOfflineError(MAC)
            }
            throw new PeerRefusal(err instanceof Error ? err.message : String(err))
          })
          // The call reached the Mac and did its work; its answer is held on the way back until the cell lets it go.
          if (link.holdReplyTo?.method === method) {
            const held = link.holdReplyTo
            link.holdReplyTo = null
            await held.until
          }
          // The call reached the Mac and did its work; the link dropped before the answer came back.
          if (link.loseReplyTo === method) {
            link.loseReplyTo = null
            throw new PeerOfflineError(MAC)
          }
          return answer as never
        }
      },
      macPeerOf: () => null,
      workRoot: () => '/srv/agents/work',
      batchChanged: (id) => void changed.push(id),
      log: () => {}
    })
    const proto = await registry.create({ threadType: opts.type ?? 'prototype', provider: 'claude', cwd: '/Users/landon/IdeaProjects/temp-code', title: 'Menu looks' })
    // Its brief has arrived, and (unless the cell says its first turn failed) it has run a turn (it pins and watches
    // below): a far thread whose brief is still on its way is done for nobody, a prototype neither (batch.ts memberDone
    // reads `kickoff` before any type's rule).
    registry.append(proto.id, { type: 'user-text', text: 'Show me menu looks' } as AgentEvent)
    if (opts.first !== 'failed') registry.append(proto.id, { type: 'turn-complete' } as AgentEvent)
    expect((await agents.adopt(master, [`${MAC}:${proto.id}`])).adopted).toHaveLength(1)
    /** what the master is told, and each act the batch asks of the far host */
    const told: string[] = []
    const acts: string[] = []
    /** the master's local children here on the box, as the engine reads them (a cell pushes a sibling in) */
    const locals: SessionMeta[] = []
    /** the host holds the land step merged from origin (the project checkout stands in) */
    const merges: { branch: string; target: string; head?: string }[] = []
    const engineDeps = {
      registry: { batchChildren: () => locals, get: (id) => (id === 'm' ? master : (locals.find((s) => s.id === id) ?? null)), getProject: (id) => (id === 'p1' ? { id: 'p1', cwd: '/repo', branch: 'master' } : null), append: () => {}, onMeta: () => () => {}, onRemoved: () => () => {}, deliverAgentReport: (_to: string, r: { text: string }) => void told.push(r.text) } as never,
      store: { getSetting: (k) => boxSettings.get(k) ?? null, setSetting: (k, v) => void (v === null ? boxSettings.delete(k) : boxSettings.set(k, v)), settingsWithPrefix: (p) => new Map([...boxSettings].filter(([k]) => k.startsWith(p))) },
      queue: new GateQueue(),
      // The box's checkout, as the end reads it: nothing here lands, so nothing is merged or pushed.
      branchOf: async () => 'master',
      revParse: async () => 'c0ffee0000000000000000000000000000000000',
      fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }),
      // A far host's held branch merged from origin: the stand-in records it and answers as a clean fast-forward does.
      mergeFromOrigin: async (_cwd: string, branch: string, target: string, _push: boolean, expect?: string) => (merges.push({ branch, target, head: expect }), { sha: expect ?? 'c0ffee0000000000000000000000000000000000', merged: true, pushed: true }),
      remote: { children: (id) => agents.batchChildren(id), refresh: (id) => agents.refreshBatch(id), peek: (id, ids) => agents.peekBatch(id, ids), act: (id, action, ids, opts) => (acts.push(action), agents.batchAction(id, action, ids, opts)), adopt: (m, ids) => agents.adopt(m, ids) }
    } as never
    const engine = new Batches(engineDeps)
    /** The master's host restarted: a new engine over the same saved rows and records. */
    const boot = () => new Batches(engineDeps)
    const farId = `${MAC}:${proto.id}`
    const watching = (tasks: { id: string; label: string; kind: 'shell'; startedAt: number; callId: string }[]) =>
      registry.sessions.set(proto.id, { ...registry.get(proto.id)!, status: 'watching', background: { tasks, agents: [], batch: null, watchingSince: 1 } })
    const dev = { id: 't1', label: 'bun run dev', kind: 'shell' as const, startedAt: 1, callId: 'call-dev' }

    const set = (patch: Partial<SessionMeta>) => registry.sessions.set(proto.id, { ...registry.get(proto.id)!, ...patch })
    // Its reports reach the box as the app's link carries them, while the link is up.
    ;(svc as unknown as { deps: { link: (owner: string) => unknown } }).deps.link = () =>
      link.up
        ? async (method: string, params: never) =>
            method === 'crossHost.child' ? agents.child(MAC, params) : method === 'crossHost.settled' ? agents.settled(MAC, params) : method === 'crossHost.status' ? agents.status(MAC, params) : agents.landing(MAC, params)
        : null
    return { svc, registry, settings, looks, agents, engine, boot, boxSettings, proto, farId, watching, dev, changed, set, delivered, link, told, acts, master, locals, merges }
  }

  it('its host tells the master its looks, its rest and the build his pick starts, which joins the batch there; its settle names the looks', async () => {
    const { svc, registry, settings, looks, agents, engine, proto, farId, watching, dev, changed } = await far()

    // It pins a look and ends its turn on its dev server: at rest there, and so here.
    await looks.pin(registry.get(proto.id)!, { title: 'Head', note: 'Status leads', url: 'http://localhost:5199/a' })
    watching([dev, { id: 't2', label: 'bun run build', kind: 'shell', startedAt: 2, callId: 'call-build' }])
    await agents.refreshBatch('m')
    expect(agents.batchChildren('m')[0].prototype).toEqual({ pinned: 1, atWork: true, showing: 0, archivable: false })
    expect(engine.liveChild('m')).toMatchObject({ id: farId })
    watching([dev])
    await agents.refreshBatch('m')
    expect(agents.batchChildren('m')[0].prototype).toEqual({ pinned: 1, atWork: false, showing: 1, archivable: false })
    expect(engine.liveChild('m')).toBeNull()
    // Showing him looks: not one Archive done takes.
    expect(engine.get('m').done).toEqual([])
    // Its settle names the looks it shows, as a local one's does.
    ;(svc as unknown as { deps: { settleLines: (m: SessionMeta) => string } }).deps.settleLines = (m) => prototypeLooksLines(m, looks.held(m.id))
    const reports: unknown[] = []
    ;(svc as unknown as { reportTo: (o: string, m: string, p: unknown) => Promise<unknown> }).reportTo = async (_o, _m, p) => void reports.push(p)
    await (svc as unknown as { reportSettle: (o: string, m: SessionMeta) => Promise<void> }).reportSettle(BOX, registry.get(proto.id)!)
    expect((reports[0] as { reply: string }).reply).toContain('It is showing him 1 look; he picks one in the thread')

    // His pick there: the build is the master's host's thread too, and joins its batch at the next read.
    const built = await looks.build(registry.get(proto.id)!, saw(looks, registry.get(proto.id)!, { look: 'A' }), { kind: 'owner' })
    expect(built).toMatchObject({ title: 'Build Head' })
    const buildId = (built as { threadId: string }).threadId
    expect(settings.get(`${OWNER_PREFIX}${buildId}`)).toBe(BOX)
    expect(registry.get(buildId)).toMatchObject({ masterId: 'm', threadType: 'implementation' })
    changed.length = 0
    await agents.refreshBatch('m')
    expect(agents.batchChildren('m').map((r) => r.sessionId)).toEqual([proto.id, buildId])
    expect(changed).toContain('m')
    expect(engine.liveChild('m')).toMatchObject({ id: `${MAC}:${buildId}` })
    // He has picked: the prototype is one Archive done takes; the build is at work.
    expect(engine.get('m').done).toEqual([farId])
  })

  it("a full read that sends no looks clears what an earlier one said, and a working status is work whatever was said before", async () => {
    const { svc, agents, engine, proto, farId, watching, dev, looks, registry, set } = await far()
    await looks.pin(registry.get(proto.id)!, { title: 'Head', note: 'Status leads', url: 'http://localhost:5199/a' })
    watching([dev])
    await agents.refreshBatch('m')
    expect(agents.batchChildren('m')[0].prototype).toMatchObject({ atWork: false })
    expect(engine.liveChild('m')).toBeNull()
    // Its host goes back to a version that sends no looks, and the prototype starts a turn.
    ;(svc as unknown as { deps: { looks?: unknown } }).deps.looks = undefined
    set({ status: 'running' })
    await agents.refreshBatch('m')
    expect(agents.batchChildren('m')[0].prototype).toBeUndefined()
    expect(agents.batchChildren('m')[0].status).toBe('running')
    expect(engine.liveChild('m')).toMatchObject({ id: farId })
    // Watching with nothing said of its looks: work, as a thread whose pins this host cannot count.
    watching([dev])
    await agents.refreshBatch('m')
    expect(engine.liveChild('m')).toMatchObject({ id: farId })
    expect(engine.get('m').done).toEqual([])
  })

  it('a settled wait and check on a far prototype carry the looks it shows, as its push does, when its reply names none (A R5-S4)', async () => {
    const { svc, registry, looks, agents, master, proto, farId } = await far()
    ;(svc as unknown as { deps: { settleLines: (m: SessionMeta) => string } }).deps.settleLines = (m) => prototypeLooksLines(m, looks.held(m.id))
    await looks.pin(registry.get(proto.id)!, { title: 'Head', note: 'Status leads', url: 'http://localhost:5199/a' })
    registry.setStatus(proto.id, 'running')
    registry.append(proto.id, { type: 'assistant-text', text: 'The looks are ready for you.' } as AgentEvent)
    registry.append(proto.id, { type: 'turn-complete' } as AgentEvent)
    registry.setStatus(proto.id, 'idle')
    const waited = (await agents.wait(master, farId, 1_000)) as { settled?: boolean; reply: string }
    expect(waited.settled).toBe(true)
    expect(waited.reply).toContain('The looks are ready for you.')
    expect(waited.reply).toContain('It is showing him 1 look; he picks one in the thread')
    expect(waited.reply).toContain('Live: http://localhost:5199/a')
    const checked = JSON.parse(await agents.check(master, farId)) as { currentTurn: { lastText: string } }
    expect(checked.currentTurn.lastText).toContain('The looks are ready for you.')
    expect(checked.currentTurn.lastText).toContain('Live: http://localhost:5199/a')
    svc.close()
  })

  it('Archive done takes a far prototype only by its own host\'s rule: not one that failed, nor one that went back to work before the press; a clean watch on its preview it takes', async () => {
    const w = await far()
    // A turn that failed before any look, at rest with no resume owed: no archive.
    w.set({ status: 'idle', failure: { kind: 'other', summary: 'the harness exited' } } as unknown as Partial<SessionMeta>)
    await w.agents.refreshBatch('m')
    expect(w.agents.batchChildren('m')[0].prototype).toMatchObject({ archivable: false })
    expect(w.engine.get('m').done).toEqual([])
    await w.engine.archive('m', 'done')
    expect(w.registry.get(w.proto.id)!.archived).toBe(false)

    // Settled and picked from: the count takes it. Then it starts again on its host before his press arrives.
    const v = await far()
    await v.looks.pin(v.registry.get(v.proto.id)!, { title: 'Head', note: 'Status leads', url: 'http://localhost:5199/a' })
    v.set({ status: 'idle' })
    await v.looks.build(v.registry.get(v.proto.id)!, saw(v.looks, v.registry.get(v.proto.id)!, { look: 'A' }), { kind: 'owner' })
    await v.agents.refreshBatch('m')
    expect(v.engine.get('m').done).toContain(v.farId)
    v.set({ status: 'waiting' })
    await v.engine.archive('m', 'done')
    expect(v.registry.get(v.proto.id)!.archived).toBe(false)
    // At rest again, watching only its preview: its host takes the archive.
    v.watching([v.dev])
    await v.agents.refreshBatch('m')
    expect(v.engine.get('m').done).toContain(v.farId)
    await v.engine.archive('m', 'done')
    expect(v.registry.get(v.proto.id)!.archived).toBe(true)
  })

  /** The master's batch ends on the land step alone, armed by the master's rules call: its end needs no gate here. */
  const armLandOnly = (w: Awaited<ReturnType<typeof far>>, then?: 'archive-children'): void =>
    void w.engine.setRules('m', { steps: [{ id: 'land', name: 'Land', kind: 'land' }], ...(then ? { then } : {}) }, 'thread')
  const settled = async (): Promise<void> => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 5))
  }
  const FIRST_FAILED = { kind: 'unknown', account: null, summary: 'API error 500', cause: '500' }

  it('M-A18: archive mode, a far prototype whose first turn failed for good (the brief arrived, the provider erred, it settled idle with no turn-complete): read through its host, it is done once its host owes no resume, the end runs once and it stays unarchived (R15-S1, R16-S1, R16-S6)', async () => {
    const w = await far({ first: 'failed' })
    // Its host owes it a resume: a wait.
    Object.assign(w.registry, { resumesItself: (id: string) => id === w.proto.id })
    w.set({ status: 'idle', failure: FIRST_FAILED } as unknown as Partial<SessionMeta>)
    armLandOnly(w, 'archive-children')
    await w.engine.review('m')
    await settled()
    expect(w.engine.get('m').finishedAt).toBeFalsy()
    // The resume given up with the failure standing: done, the end runs once, and it stays where it is.
    Object.assign(w.registry, { resumesItself: () => false })
    await w.agents.refreshBatch('m')
    // Its host's two facts: no turn completed, the brief in.
    expect(w.agents.batchChildren('m')[0]).toMatchObject({ failed: true, kickoff: true, briefIn: true })
    await w.engine.review('m')
    await settled()
    expect(w.engine.get('m').finishedAt).toBeTruthy()
    expect(w.told.filter((t) => t.includes('The batch is done'))).toHaveLength(1)
    expect(w.acts.filter((a) => a === 'archive')).toEqual([])
    expect(w.registry.get(w.proto.id)!.archived).toBe(false)
  })

  /** The far thread's host restarted with its landing saved (`landing:rearm:`, a landing that waited in its repo's
   *  line), and its boot has not yet run it again (`rearm`): that host's real landing check, read by its reads. */
  const savedLanding = (w: Awaited<ReturnType<typeof far>>): MergeReviews => {
    w.settings.set(`landing:rearm:${w.proto.id}`, JSON.stringify({ id: 'old', branch: 'feature', at: 'queue' }))
    const reviews = new MergeReviews({
      registry: w.registry as never,
      store: {
        getSetting: (k) => w.settings.get(k) ?? null,
        setSetting: (k, v) => void (v === null ? w.settings.delete(k) : w.settings.set(k, v)),
        settingsWithPrefix: (p) => new Map([...w.settings].filter(([k]) => k.startsWith(p)))
      },
      queue: new GateQueue()
    })
    ;(w.svc as unknown as { deps: { landing: (id: string) => string | null } }).deps.landing = (id) => reviews.landing(id)
    return reviews
  }

  it('M-A29c: a far thread idle on a host that restarted with its landing saved, the boot not yet run it again: the read says it lands, the end does not run; the landing dropped, the end runs once (R20-S1)', async () => {
    const w = await far({ type: 'implementation' })
    w.set({ status: 'idle' })
    const reviews = savedLanding(w)
    armLandOnly(w)
    await w.engine.review('m')
    await settled()
    expect(w.agents.batchChildren('m')[0]).toMatchObject({ landing: true })
    expect(w.engine.get('m').finishedAt).toBeFalsy()
    // The end has not begun (R22-S2): the saved row is still armed, with no end phase, and its land step still pending.
    const saved = JSON.parse(w.boxSettings.get('batch:m')!) as { armed: boolean; phase?: unknown; steps: { id: string; status: string }[] }
    expect(saved.armed).toBe(true)
    expect(saved.phase).toBeUndefined()
    expect(saved.steps.find((x) => x.id === 'land')?.status).toBe('pending')
    // Its thread cancels the landing before the boot runs it again: no landing is left.
    expect(await reviews.mergeBranch(w.registry.get(w.proto.id)!, { cancel: true })).toMatch(/^Cancelled/)
    await w.engine.review('m')
    await settled()
    expect(w.engine.get('m').finishedAt).toBeTruthy()
    expect(w.told.filter((t) => t.includes('The batch is done'))).toHaveLength(1)
    reviews.dispose()
  })

  it('M-E32c: archive mode, owed, the same: its host refuses the at-rest archive and the word waits; the landing dropped, it is archived and the batch done once (R20-S1)', async () => {
    const w = await far({ type: 'implementation' })
    // The end has run (its land step passed, its line saved) and its last word is owed while the thread works.
    w.set({ status: 'running' })
    armLandOnly(w, 'archive-children')
    await settled()
    const saved = JSON.parse(w.boxSettings.get('batch:m')!) as { steps: { id: string; status: string; detail?: string }[] } & Record<string, unknown>
    w.boxSettings.set('batch:m', JSON.stringify({ ...saved, armed: false, ranChildren: [w.farId], steps: saved.steps.map((x) => (x.id === 'land' ? { ...x, status: 'passed', detail: 'nothing landed' } : x)), phase: { at: 'owed', line: 'Land: nothing landed', ran: '' } }))
    // Its turn ends; its landing waited in line when its host restarted, and that host's boot has not run it again.
    w.set({ status: 'idle' })
    const reviews = savedLanding(w)
    // That host refuses an archive at rest: the thread is landing.
    const tried = await w.agents.batchAction('m', 'archive', [w.farId], { atRest: true })
    expect(tried.failed[0]?.error).toMatch(/landing/)
    expect(w.registry.get(w.proto.id)!.archived).toBe(false)
    const after = w.boot()
    await after.resumeAfterBoot()
    await settled()
    expect(after.get('m').finishedAt).toBeFalsy()
    expect(w.registry.get(w.proto.id)!.archived).toBe(false)
    expect(w.told.filter((t) => t.includes('The batch is done'))).toEqual([])
    // The landing dropped (its cancel): archived, and done once.
    await reviews.mergeBranch(w.registry.get(w.proto.id)!, { cancel: true })
    after.checkHosts()
    await settled()
    expect(after.get('m').finishedAt).toBeTruthy()
    expect(w.registry.get(w.proto.id)!.archived).toBe(true)
    expect(w.told.filter((t) => t.includes('The batch is done'))).toHaveLength(1)
    reviews.dispose()
  })

  it('M-A30c: a planner on this host completes its plan and its host starts the build: read at the handoff it is not done; the build joins the batch before its brief, and its landing under all-at-once is held by the master\'s host (R9-S1)', async () => {
    const w = await far({ type: 'planning' })
    const dir = mkdtempSync(join(tmpdir(), 'tc-plan-handoff-'))
    try {
      const planPath = join(dir, 'plan.md')
      writeFileSync(planPath, '# Menu\n\nBuild the menu.\n')
      w.set({ status: 'idle', planPath, planCompletedAt: Date.now() } as Partial<SessionMeta>)
      ;(w.svc as unknown as { deps: { pushBranch: () => Promise<void> } }).deps.pushBranch = async () => {}
      void w.engine.setRules('m', { steps: [{ id: 'land', name: 'Land', kind: 'land' }], land: 'all-at-once' }, 'thread')
      await w.engine.review('m')
      await settled()
      // Read at the handoff: its plan is complete, its build not yet the batch's.
      expect(w.agents.batchChildren('m')[0]).toMatchObject({ handoff: true })
      expect(w.engine.get('m').finishedAt).toBeFalsy()
      // Its host starts the build, as Auto-start does (and Start build, by hand).
      const reg: PlanFlowRegistry = {
        get: (id) => w.registry.get(id),
        listSessions: () => [...w.registry.sessions.values()],
        getSetting: (k) => w.settings.get(k) ?? null,
        setSetting: (k, v) => void (v === null ? w.settings.delete(k) : w.settings.set(k, v)),
        startWith: (input, text, opts) => w.registry.startWith(input as never, text, opts as never),
        patch: (id, patch) => {
          const m = w.registry.get(id)
          if (!m) return null
          w.registry.sessions.set(id, { ...m, ...patch } as SessionMeta)
          return w.registry.get(id)
        },
        append: () => {},
        setArchived: async () => {},
        deliverAgentReport: () => {},
        hostName: () => 'Landon Mac'
      } as PlanFlowRegistry
      // The create's hook, as index.ts wires it: the build is handed to the master's host before its brief.
      w.registry.joinFarMaster = (t, starters) => w.svc.joinFarMaster(t, starters)
      const build = await implementPlan(reg, w.proto.id, {}, 'auto')
      // Its first row stored, the plan names its build (linkPlanHandoff).
      reg.patch(w.proto.id, { implementationId: build.id })
      await w.svc.tellChildren()
      await settled()
      expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toContain(build.id)
      await w.agents.refreshBatch('m')
      expect(w.agents.batchChildren('m').find((r) => r.sessionId === w.proto.id)?.handoff).toBeFalsy()
      expect(w.engine.get('m').finishedAt).toBeFalsy()
      // Its landing under all-at-once: held by the master's host, whose engine decides it (index.ts wires the two).
      ;(w.agents as unknown as { deps: { landing: (l: never) => unknown } }).deps.landing = (l) => w.engine.remoteLanding(l)
      const held = await w.svc.landingHold(w.registry.get(build.id)!, { cwd: '/wt', branch: 'build-menu', target: 'master', subjects: ['build: the menu'] })
      expect(held).toMatch(/^HELD/)
      expect(w.engine.get('m').held).toContain(`${MAC}:${build.id}`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("M-A31c: a planner's build started with app_start_thread joins the master's batch before its brief: the handoff ends on its acceptance, never on an implementation id alone; read while it works, the end waits; its landing under all-at-once is held by the master's host (R10-S1)", async () => {
    const w = await far({ type: 'planning' })
    w.registry.joinFarMaster = (t, starters) => w.svc.joinFarMaster(t, starters)
    ;(w.svc as unknown as { deps: { pushBranch: () => Promise<void> } }).deps.pushBranch = async () => {}
    ;(w.agents as unknown as { deps: { landing: (l: never) => unknown } }).deps.landing = (l) => w.engine.remoteLanding(l)
    w.set({ status: 'idle', planPath: '/plans/menu.md', planCompletedAt: Date.now() } as Partial<SessionMeta>)
    void w.engine.setRules('m', { steps: [{ id: 'land', name: 'Land', kind: 'land' }], land: 'all-at-once' }, 'thread')
    // A thread linked as its build that its owner never took in: the handoff stands (an implementation id alone ends nothing).
    const stray = await w.registry.create({ threadType: 'implementation', provider: 'claude', cwd: '/wt', title: 'Stray' })
    w.set({ implementationId: stray.id } as Partial<SessionMeta>)
    await w.agents.refreshBatch('m')
    expect(w.agents.batchChildren('m').find((r) => r.sessionId === w.proto.id)).toMatchObject({ handoff: true })
    // The planner calls app_start_thread: its build inherits the batch and its starter, and its brief is stored.
    const build = await w.registry.startWith({ masterId: 'm', startedBy: w.proto.id, threadType: 'implementation', provider: 'claude', cwd: '/wt', title: 'Build menu' }, 'build it')
    w.set({ implementationId: build.id } as Partial<SessionMeta>)
    await w.svc.tellChildren()
    await settled()
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toContain(build.id)
    // A read while the build works: the handoff is over, and the end waits on the build.
    await w.agents.refreshBatch('m')
    expect(w.agents.batchChildren('m').find((r) => r.sessionId === w.proto.id)?.handoff).toBeFalsy()
    await w.engine.review('m')
    await settled()
    expect(w.engine.get('m').finishedAt).toBeFalsy()
    // Its landing under all-at-once: held by the master's host.
    const held = await w.svc.landingHold(w.registry.get(build.id)!, { cwd: '/wt', branch: 'build-menu', target: 'master', subjects: ['build: the menu'] })
    expect(held).toMatch(/^HELD/)
    expect(w.engine.get('m').held).toContain(`${MAC}:${build.id}`)
  })

  it("M-A32c: a subagent of a batch root here starts a root with app_start_thread: it joins the master's batch through its root's owner; the end waits on it, and its landing under all-at-once is held by the master's host (R11-S2)", async () => {
    const w = await far({ type: 'implementation' })
    w.registry.joinFarMaster = (t, starters) => w.svc.joinFarMaster(t, starters)
    ;(w.svc as unknown as { deps: { pushBranch: () => Promise<void> } }).deps.pushBranch = async () => {}
    ;(w.agents as unknown as { deps: { landing: (l: never) => unknown } }).deps.landing = (l) => w.engine.remoteLanding(l)
    w.set({ status: 'idle' })
    void w.engine.setRules('m', { steps: [{ id: 'land', name: 'Land', kind: 'land' }], land: 'all-at-once' }, 'thread')
    // The root's subagent here, and its tool start: the batch follows its root (orchestration.ts batchMembershipOf),
    // whose owner index.ts names (setBatchOwnerLookup).
    const sub = await w.registry.create({ parentId: w.proto.id, provider: 'claude', cwd: '/wt', title: 'Sub' })
    setBatchOwnerLookup((id) => w.svc.ownerOf(id))
    const made = await w.registry.startWith({ masterId: 'm', startedBy: sub.id, threadType: 'implementation', provider: 'claude', cwd: '/wt', title: 'A new root' }, 'build it').finally(() => setBatchOwnerLookup(null))
    await w.svc.tellChildren()
    await settled()
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toContain(made.id)
    await w.engine.review('m')
    await settled()
    expect(w.engine.get('m').finishedAt).toBeFalsy()
    const held = await w.svc.landingHold(w.registry.get(made.id)!, { cwd: '/wt', branch: 'new-root', target: 'master', subjects: ['new root'] })
    expect(held).toMatch(/^HELD/)
    expect(w.engine.get('m').held).toContain(`${MAC}:${made.id}`)
  })

  it("R16 (round 34): a far start whose call failed before it arrived is sent again at the next read, under the same id: one child, joined; the host watch reads while it is pending", async () => {
    const w = await far({ type: 'implementation' })
    w.set({ status: 'idle' })
    armLandOnly(w)
    const before = w.registry.sessions.size
    // The link is down as the start goes: nothing reaches the Mac.
    w.link.up = false
    const r = await w.agents.startThread(w.master, MAC, { threadType: 'implementation', provider: 'claude', title: 'Sent again', firstMessage: 'go', cwd: '/Users/landon/IdeaProjects/temp-code' } as never)
    expect(r.pending).toBeTruthy()
    expect(w.registry.sessions.size).toBe(before)
    // While it is pending, the host watch reads its host (once the read its start woke has settled).
    await settled()
    expect(w.engine.checkHosts()).toContain('m')
    // The link is back: the next read sends the same start again, and the Mac makes it once.
    w.link.up = true
    await w.agents.refreshBatch('m')
    await settled()
    await w.agents.refreshBatch('m')
    await settled()
    const made = [...w.registry.sessions.values()].filter((m) => m.title === 'Sent again')
    expect(made).toHaveLength(1)
    expect(r.threadId).toBe(`${MAC}:${made[0].id}`)
    expect(w.agents.batchChildren('m').find((c) => c.sessionId === made[0].id)?.pending).toBeUndefined()
  })

  it("R16 (round 34): a far start taken out before it arrived leaves a tombstone on its host: the late start under that id is refused, and nothing is made", async () => {
    const w = await far({ type: 'implementation' })
    w.set({ status: 'idle' })
    armLandOnly(w)
    w.link.up = false
    const r = await w.agents.startThread(w.master, MAC, { threadType: 'implementation', provider: 'claude', title: 'Taken out', firstMessage: 'go', cwd: '/Users/landon/IdeaProjects/temp-code' } as never)
    w.link.up = true
    // check_agent says what its host answered: the link is up.
    const checked = JSON.parse(await w.agents.check(w.master, r.threadId)) as { linkDown?: boolean }
    expect(checked.linkDown).toBeUndefined()
    // He takes it out: its host has never seen the id, and keeps a tombstone for it.
    const out = await w.agents.batchAction('m', 'archive', [r.threadId])
    expect(out.succeeded).toEqual([r.threadId])
    expect(w.agents.batchChildren('m').map((c) => encodeAgentId(c.environmentId, c.sessionId))).not.toContain(r.threadId)
    // The start arrives late: refused under that id, nothing made.
    const childId = r.threadId.slice(r.threadId.lastIndexOf(':') + 1)
    await expect(
      w.svc.handle(
        'thread.start',
        { caller: { environmentId: BOX, sessionId: 'm', title: 'Menu batch', permission: 'auto' }, args: { threadType: 'implementation', provider: 'claude', title: 'Taken out', firstMessage: 'go', cwd: '/Users/landon/IdeaProjects/temp-code', masterId: 'm', masterHost: BOX, childId } },
        ctx
      )
    ).rejects.toThrow('taken out before it arrived')
    expect([...w.registry.sessions.values()].filter((m) => m.title === 'Taken out')).toEqual([])
    await w.engine.review('m')
    await settled()
    expect(w.engine.get('m').finishedAt).toBeTruthy()
  })

  /** The Mac's placement of the next batch start, held by the cell: `refuse` ends it with a refusal. */
  const holdPlacement = (w: Awaited<ReturnType<typeof far>>): { refuse: (why: string) => void } => {
    const held = { refuse: (_why: string) => {} }
    ;(w.svc as unknown as { dispatchStart: () => Promise<unknown> }).dispatchStart = () => new Promise((_resolve, reject) => (held.refuse = (why) => reject(new Error(why))))
    return held
  }
  const startArgsHere = { threadType: 'implementation', provider: 'claude', firstMessage: 'go', cwd: '/Users/landon/IdeaProjects/temp-code' }

  it("R17 (round 35): a far start answered starting and refused in placement: its host keeps the refusal and lists it once; the host watch reads it with no other wake; the starter hears why; the batch drops it and its end runs", async () => {
    const w = await far({ type: 'implementation' })
    w.set({ status: 'idle' })
    armLandOnly(w)
    await settled()
    const placing = holdPlacement(w)
    const r = await w.agents.startThread(w.master, MAC, { ...startArgsHere, title: 'Refused in placement' } as never)
    expect(r.pending).toBeUndefined()
    const childId = r.threadId.slice(r.threadId.lastIndexOf(':') + 1)
    expect(w.agents.batchChildren('m').find((c) => c.sessionId === childId)?.status).toBe('starting')
    await settled()
    // In placement it is read by the host watch, as a pending start is.
    expect(w.engine.checkHosts()).toContain('m')
    await settled()
    expect(w.agents.batchChildren('m').map((c) => c.sessionId)).toContain(childId)
    placing.refuse('this host has no checkout for that project')
    await settled()
    // No settle and no reconnect: the watch's next minute reads the refusal.
    expect(w.engine.checkHosts()).toContain('m')
    await settled()
    expect(w.agents.batchChildren('m').map((c) => c.sessionId)).not.toContain(childId)
    expect(w.delivered.filter((d) => d.text.includes('no checkout for that project'))).toHaveLength(1)
    expect(w.engine.get('m').finishedAt).toBeTruthy()
    // Its host still says the refusal to a read that names it (round 39: a lost reply cannot hide it), lists it no more
    // to one that names none, and refuses the same start sent again with its reason (round 37).
    const caller = { environmentId: BOX, sessionId: 'm', title: 'Menu batch', permission: 'auto' as const }
    expect(await w.svc.handle('thread.list', { caller, args: { sessionIds: [childId] } }, ctx)).toEqual([expect.objectContaining({ refused: 'this host has no checkout for that project' })])
    expect(((await w.svc.handle('thread.list', { caller, args: {} }, ctx)) as { sessionId: string }[]).map((x) => x.sessionId)).not.toContain(childId)
    await expect(w.svc.handle('thread.start', { caller, args: { ...startArgsHere, title: 'Refused in placement', masterId: 'm', masterHost: BOX, childId } } as never, ctx)).rejects.toThrow('no checkout for that project')
  })

  it("R17-S5 (round 35): a far start answered starting: the start's answer says it is kept and starting on its host; check_agent answers it as starting, its link up", async () => {
    const w = await far({ type: 'implementation' })
    w.set({ status: 'idle' })
    armLandOnly(w)
    holdPlacement(w)
    const r = await w.agents.startThread(w.master, MAC, { ...startArgsHere, title: 'Kept' } as never)
    expect((r as { starting?: string }).starting).toContain('kept; starting on')
    const checked = JSON.parse(await w.agents.check(w.master, r.threadId)) as { status: string; linkDown?: boolean; note?: string }
    expect(checked).toMatchObject({ status: 'starting' })
    expect(checked.linkDown).toBeUndefined()
    expect(checked.note).toContain('kept; starting on')
  })

  it("R17-S1 (round 36): a start's answer that comes back after he took the thread out does not put it back in the batch", async () => {
    const w = await far({ type: 'implementation' })
    w.set({ status: 'idle' })
    armLandOnly(w)
    let answer!: () => void
    w.link.holdReplyTo = { method: 'thread.start', until: new Promise<void>((r) => (answer = r)) }
    const started = w.agents.startThread(w.master, MAC, { ...startArgsHere, title: 'Answered late' } as never)
    started.catch(() => {})
    await vi.waitFor(() => expect(w.agents.batchChildren('m').some((c) => c.title === 'Answered late')).toBe(true))
    const childId = w.agents.batchChildren('m').find((c) => c.title === 'Answered late')!.sessionId
    expect((await w.agents.batchAction('m', 'archive', [encodeAgentId(MAC, childId)])).succeeded).toEqual([encodeAgentId(MAC, childId)])
    answer()
    await started.catch(() => {})
    expect(w.agents.batchChildren('m').map((c) => c.sessionId)).not.toContain(childId)
  })

  /** The Mac's placement fault clears: its own placement again. */
  const placementBack = (w: Awaited<ReturnType<typeof far>>): void => void delete (w.svc as unknown as { dispatchStart?: unknown }).dispatchStart
  const NO_CHECKOUT = 'this host has no checkout for that project'

  it("B R35-S2, R18-S2 (round 37): list_agents reads a refusal in placement before the host watch: it shows it refused, the starter hears why once, the batch drops it, and the id is never placed again", async () => {
    const w = await far({ type: 'implementation' })
    w.set({ status: 'idle' })
    armLandOnly(w)
    await settled()
    const placing = holdPlacement(w)
    const r = await w.agents.startThread(w.master, MAC, { ...startArgsHere, title: 'Listed' } as never)
    const childId = r.threadId.slice(r.threadId.lastIndexOf(':') + 1)
    placing.refuse(NO_CHECKOUT)
    await settled()
    const listed = await w.agents.list(w.master)
    expect(listed.find((x) => x.agentId === r.threadId)).toMatchObject({ status: 'refused' })
    expect(w.delivered.filter((d) => d.text.includes(NO_CHECKOUT))).toHaveLength(1)
    expect(w.agents.batchChildren('m').map((c) => c.sessionId)).not.toContain(childId)
    placementBack(w)
    w.engine.checkHosts()
    await settled()
    await w.agents.refreshBatch('m')
    await settled()
    expect([...w.registry.sessions.values()].filter((m) => m.title === 'Listed')).toEqual([])
    expect(w.delivered.filter((d) => d.text.includes(NO_CHECKOUT))).toHaveLength(1)
  })

  it("R18-S2 (round 37): a refusal read by list_agents while the start's receipt was lost: the start is not sent again, and the id is never placed", async () => {
    const w = await far({ type: 'implementation' })
    w.set({ status: 'idle' })
    armLandOnly(w)
    await settled()
    const placing = holdPlacement(w)
    w.link.loseReplyTo = 'thread.start'
    const r = await w.agents.startThread(w.master, MAC, { ...startArgsHere, title: 'Unanswered' } as never)
    expect(r.pending).toBeTruthy()
    placing.refuse(NO_CHECKOUT)
    await settled()
    await w.agents.list(w.master)
    placementBack(w)
    await w.agents.refreshBatch('m')
    await settled()
    expect([...w.registry.sessions.values()].filter((m) => m.title === 'Unanswered')).toEqual([])
    expect(w.agents.batchChildren('m').map((c) => c.title)).not.toContain('Unanswered')
  })

  it("R18-S2 (round 37): the start sent again hears the refusal and that reply is lost: the next one is refused all the same, and the id is never placed", async () => {
    const w = await far({ type: 'implementation' })
    w.set({ status: 'idle' })
    armLandOnly(w)
    await settled()
    const placing = holdPlacement(w)
    w.link.loseReplyTo = 'thread.start'
    const r = await w.agents.startThread(w.master, MAC, { ...startArgsHere, title: 'Refused twice' } as never)
    expect(r.pending).toBeTruthy()
    placing.refuse(NO_CHECKOUT)
    await settled()
    w.link.loseReplyTo = 'thread.start'
    await w.agents.refreshBatch('m')
    placementBack(w)
    await w.agents.refreshBatch('m')
    await settled()
    expect([...w.registry.sessions.values()].filter((m) => m.title === 'Refused twice')).toEqual([])
    expect(w.agents.batchChildren('m').map((c) => c.title)).not.toContain('Refused twice')
    expect(w.delivered.filter((d) => d.text.includes(NO_CHECKOUT))).toHaveLength(1)
  })

  it("R18-S6 (round 38): check_agent on a far child whose harness boots says its state, not placement", async () => {
    const w = await far({ type: 'implementation' })
    w.set({ status: 'starting' })
    const checked = JSON.parse(await w.agents.check(w.master, w.farId)) as { status: string; note?: string }
    expect(checked.status).toBe('starting')
    expect(checked.note ?? '').not.toContain('kept; starting on')
  })

  it("R18-S6 (round 38): wait_for_agent during placement, before any row: no linkDown, it says the start is kept and starting", async () => {
    const w = await far({ type: 'implementation' })
    w.set({ status: 'idle' })
    holdPlacement(w)
    const r = await w.agents.startThread(w.master, MAC, { ...startArgsHere, title: 'Waited on' } as never)
    const waited = (await w.agents.wait(w.master, r.threadId, 300)) as { status: string; linkDown?: boolean; note?: string }
    expect(waited.linkDown).toBeUndefined()
    expect(waited.status).toBe('starting')
    expect(waited.note).toContain('kept; starting on')
  })

  it("R19-S3 (round 39): a refusal in placement whose list reply is lost: the next read still hears it; the reason is told once and the batch drops it", async () => {
    const w = await far({ type: 'implementation' })
    w.set({ status: 'idle' })
    armLandOnly(w)
    await settled()
    const placing = holdPlacement(w)
    const r = await w.agents.startThread(w.master, MAC, { ...startArgsHere, title: 'Lost list' } as never)
    expect(r.pending).toBeUndefined()
    const childId = r.threadId.slice(r.threadId.lastIndexOf(':') + 1)
    placing.refuse(NO_CHECKOUT)
    await settled()
    // The read that carries the refusal is lost on the way back.
    w.link.loseReplyTo = 'thread.list'
    await w.agents.refreshBatch('m')
    expect(w.agents.batchChildren('m').map((c) => c.sessionId)).toContain(childId)
    await w.agents.refreshBatch('m')
    expect(w.agents.batchChildren('m').map((c) => c.sessionId)).not.toContain(childId)
    expect(w.delivered.filter((d) => d.text.includes(NO_CHECKOUT))).toHaveLength(1)
  })

  it("R20-S3 (round 40): a start whose brief is stored before its answer goes, its harness still booting: the answer, the list and the batch all say it is placed, not placing", async () => {
    const w = await far({ type: 'implementation' })
    w.set({ status: 'idle' })
    armLandOnly(w)
    // The brief is stored at once (the kept entry goes with it), and the harness boot never ends.
    const reg = w.registry as unknown as { startWith: (input: unknown, text: string, opts?: { kept?: { stored: () => void } }) => Promise<unknown> }
    const real = reg.startWith.bind(w.registry)
    reg.startWith = async (input, text, opts) => {
      await real(input, text, { ...opts, kept: undefined })
      opts?.kept?.stored()
      return new Promise(() => {})
    }
    const r = await w.agents.startThread(w.master, MAC, { ...startArgsHere, title: 'Stored first' } as never)
    const childId = r.threadId.slice(r.threadId.lastIndexOf(':') + 1)
    expect((r as { starting?: string }).starting).toBeUndefined()
    expect(w.agents.batchChildren('m').find((c) => c.sessionId === childId)?.placing).toBeUndefined()
    const listed = (await w.svc.handle('thread.list', { caller: { environmentId: BOX, sessionId: 'm', title: 'Menu batch', permission: 'auto' }, args: { sessionIds: [childId] } }, ctx)) as { placing?: true }[]
    expect(listed[0]?.placing).toBeUndefined()
  })

  it("M-A33c: a master's start on another host whose reply is lost after the first send: the child is the batch's already, its next read finds it and the end waits; a repeat of the start is the same thread (R11-S3)", async () => {
    const w = await far({ type: 'implementation' })
    w.set({ status: 'idle' })
    armLandOnly(w)
    const before = w.registry.sessions.size
    // The master starts a thread on that host; the host starts it (its first send) and the answer is lost.
    w.link.loseReplyTo = 'thread.start'
    // An answer that never came is not a refusal: the start is pending under the id it was asked for (R12-S2).
    const pending = await w.agents.startThread(w.master, MAC, { threadType: 'implementation', provider: 'claude', title: 'Started there', firstMessage: 'build it', cwd: '/Users/landon/IdeaProjects/temp-code' } as never)
    // Its host answered at once and places it after (round 34): made a moment later.
    await settled()
    expect(w.registry.sessions.size).toBe(before + 1)
    const started = [...w.registry.sessions.values()].find((m) => m.title === 'Started there')!
    expect(pending).toMatchObject({ threadId: `${MAC}:${started.id}`, pending: expect.any(String) })
    // The batch has it already, and its host's next read answers for it.
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toContain(started.id)
    await w.agents.refreshBatch('m')
    await w.engine.review('m')
    await settled()
    expect(w.engine.get('m').finishedAt).toBeFalsy()
    // The same start asked again (its id the caller chose) is the same thread, not a second one.
    const again = (await w.svc.handle('thread.start', { caller: { environmentId: BOX, sessionId: 'm', title: 'Menu batch', permission: 'auto' }, args: { threadType: 'implementation', provider: 'claude', title: 'Started there', firstMessage: 'build it', cwd: '/Users/landon/IdeaProjects/temp-code', masterId: 'm', childId: started.id } }, ctx)) as { sessionId: string }
    expect(again.sessionId).toBe(started.id)
    expect(w.registry.sessions.size).toBe(before + 1)
  })

  it('M-A18n: an ordinary far thread whose first turn ended with no completion, failure or Stop: read through its host, it blocks as one here does, "ended its turn without completing" (R16-S1)', async () => {
    const w = await far({ first: 'failed', type: 'research' })
    w.set({ status: 'idle' })
    armLandOnly(w, 'archive-children')
    await w.engine.review('m')
    await settled()
    expect(w.agents.batchChildren('m')[0]).toMatchObject({ kickoff: true, briefIn: true })
    expect(w.engine.get('m').finishedAt).toBeFalsy()
    expect(w.engine.get('m').blocked).toMatchObject({ sessionId: w.farId, why: 'no-turn' })
    expect(w.acts.filter((a) => a === 'archive')).toEqual([])
    expect(w.registry.get(w.proto.id)!.archived).toBe(false)
  })

  it('M-A18c: an ordinary far thread whose first turn failed for good: read through its host, it reads failed and blocks the end, as one here does (R15-S1)', async () => {
    const w = await far({ first: 'failed', type: 'research' })
    w.set({ status: 'idle', failure: FIRST_FAILED } as unknown as Partial<SessionMeta>)
    armLandOnly(w)
    await w.engine.review('m')
    await settled()
    expect(w.agents.batchChildren('m')[0]).toMatchObject({ failed: true })
    expect(w.engine.get('m').finishedAt).toBeFalsy()
    expect(w.engine.get('m').blocked).toMatchObject({ sessionId: w.farId, why: 'failed' })
  })

  it('M-E16: archive mode, owed with its land step passed and its line saved, a far prototype whose first turn failed for good, read at the restart\'s completion check: one completion with the saved line, no archive asked, unarchived (R15-S1, R16-S6)', async () => {
    const w = await far({ first: 'failed' })
    // The end has run (its land step passed, its line saved) and its last word is owed while the prototype works.
    w.set({ status: 'running' })
    armLandOnly(w, 'archive-children')
    await settled()
    const saved = JSON.parse(w.boxSettings.get('batch:m')!) as { steps: { id: string; status: string; detail?: string }[] } & Record<string, unknown>
    const line = 'Land: no branch to land (saved by the end that ran)'
    w.boxSettings.set(
      'batch:m',
      JSON.stringify({
        ...saved,
        armed: false,
        ranChildren: [w.farId],
        steps: saved.steps.map((x) => (x.id === 'land' ? { ...x, status: 'passed', detail: 'nothing landed' } : x)),
        phase: { at: 'owed', archived: 0, line, ran: '' }
      })
    )
    // The host restarts; meanwhile the prototype's first turn fails for good there.
    w.set({ status: 'idle', failure: FIRST_FAILED } as unknown as Partial<SessionMeta>)
    const after = w.boot()
    await after.resumeAfterBoot()
    await settled()
    expect(after.get('m').finishedAt).toBeTruthy()
    const done = w.told.filter((t) => t.includes('The batch is done'))
    expect(done).toHaveLength(1)
    expect(done[0]).toContain(line)
    expect(w.acts.filter((a) => a === 'archive')).toEqual([])
    expect(w.registry.get(w.proto.id)!.archived).toBe(false)
  })

  it('M-A18s: an ordinary far thread whose first turn was stopped (his Stop, no turn-complete): its host says so, and it blocks as one here does, "was stopped"; his message there and a clean turn, and the end runs once (R15, M-A18s)', async () => {
    const w = await far({ first: 'failed', type: 'research' })
    let stopped = true
    Object.assign(w.registry, { lastTurnStopped: (id: string) => stopped && id === w.proto.id })
    w.set({ status: 'idle' })
    armLandOnly(w)
    await w.engine.review('m')
    await settled()
    expect(w.agents.batchChildren('m')[0]).toMatchObject({ stopped: true })
    expect(w.engine.get('m').finishedAt).toBeFalsy()
    expect(w.engine.get('m').blocked).toMatchObject({ sessionId: w.farId, why: 'interrupted' })
    // He sends it a message there; its turn completes.
    stopped = false
    w.registry.append(w.proto.id, { type: 'user-text', text: 'go on' } as AgentEvent)
    w.registry.append(w.proto.id, { type: 'turn-complete' } as AgentEvent)
    await w.agents.refreshBatch('m')
    expect(w.agents.batchChildren('m')[0]).toMatchObject({ stopped: false })
    await w.engine.review('m')
    await settled()
    expect(w.engine.get('m').finishedAt).toBeTruthy()
  })

  it('M-A18sp: archive mode, a far prototype whose first turn his Stop ended: done for the batch, the end runs once, and it stays: its host says it may not be archived (R16-S3)', async () => {
    const w = await far({ first: 'failed' })
    Object.assign(w.registry, { lastTurnStopped: (id: string) => id === w.proto.id })
    w.set({ status: 'idle' })
    armLandOnly(w, 'archive-children')
    await w.engine.review('m')
    await settled()
    expect(w.engine.get('m').finishedAt).toBeTruthy()
    expect(w.told.filter((t) => t.includes('The batch is done'))).toHaveLength(1)
    expect(w.agents.batchChildren('m')[0]?.prototype?.archivable).toBe(false)
    expect(w.registry.get(w.proto.id)!.archived).toBe(false)
  })

  it('M-A18sq: archive mode, a far prototype his Stop ends after the owner\'s read said it was at rest: the at-rest archive reaches its host, which refuses; it stays, and the batch is done once (R16-S3)', async () => {
    const w = await far({ first: 'failed' })
    w.set({ status: 'idle' })
    // Between the owner's last read and the archive, his message there and his Stop, before a turn completed.
    const act = w.agents.batchAction.bind(w.agents)
    ;(w.agents as unknown as { batchAction: typeof act }).batchAction = async (...args: Parameters<typeof act>) => {
      if (args[1] === 'archive') Object.assign(w.registry, { lastTurnStopped: (id: string) => id === w.proto.id })
      return act(...args)
    }
    armLandOnly(w, 'archive-children')
    await w.engine.review('m')
    await settled()
    expect(w.engine.get('m').finishedAt).toBeTruthy()
    expect(w.told.filter((t) => t.includes('The batch is done'))).toHaveLength(1)
    expect(w.registry.get(w.proto.id)!.archived).toBe(false)
  })

  it('a far prototype stopped on a limit its host resumes by itself: the at-rest archive names the owed resume, not the failure, so its owner waits with no wake (R13-S4)', async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'Status leads', url: 'http://localhost:5199/a' })
    w.watching([w.dev])
    await w.agents.refreshBatch('m')
    // His follow-up hits a limit there: it failed, and its host owes it a resume.
    w.set({ status: 'idle', failure: { kind: 'rate_limited', summary: 'Rate limited until 14:00' } } as unknown as Partial<SessionMeta>)
    Object.assign(w.registry, { resumesItself: (id: string) => id === w.proto.id })
    // The end's conditional archive reaches its host after that (the owner's read was from before).
    const r = await w.agents.batchAction('m', 'archive', [w.farId], { atRest: true })
    expect(w.registry.get(w.proto.id)!.archived).toBe(false)
    expect(r.failed.map((f) => f.error).join(' ')).toContain('owed a resume after a usage limit')
    expect(r.failed.map((f) => f.error).join(' ')).not.toContain('its last turn failed')
  })

  it('a pick after the batch finished, its link down, joins the batch the moment its host can say so, once, and its reports are a known thread\'s', async () => {
    const { svc, agents, engine, proto, watching, dev, looks, registry, changed, delivered, link } = await far()
    await looks.pin(registry.get(proto.id)!, { title: 'Head', note: 'Status leads', url: 'http://localhost:5199/a' })
    watching([dev])
    await agents.refreshBatch('m')
    // The batch is done with it; nothing reads its host again. The link drops, and he picks there.
    link.up = false
    const built = await looks.build(registry.get(proto.id)!, saw(looks, registry.get(proto.id)!, { look: 'A' }), { kind: 'owner' })
    const buildId = (built as { threadId: string }).threadId
    await svc.tellChildren()
    expect(agents.batchChildren('m').map((r) => r.sessionId)).toEqual([proto.id])
    // The link is back: the word it kept goes, and the build is the batch's with no read of the host.
    changed.length = 0
    link.up = true
    await svc.tellChildren()
    expect(agents.batchChildren('m').map((r) => r.sessionId)).toEqual([proto.id, buildId])
    expect(changed).toContain('m')
    expect(engine.liveChild('m')).toMatchObject({ id: `${MAC}:${buildId}` })
    // Said again (a replay, a read that finds it too): still one child.
    const again = { from: MAC, starterId: proto.id, masterId: 'm', sessionId: buildId, title: 'Build Head', status: 'running', cwd: '/x', provider: 'claude', model: 'm', agentType: 'implementer', threadType: 'implementation' }
    expect(agents.child(MAC, again)).toEqual({ ok: true, known: true })
    await agents.refreshBatch('m')
    expect(agents.batchChildren('m').map((r) => r.sessionId)).toEqual([proto.id, buildId])
    // A starter the box does not hold is no child of its batch.
    expect(agents.child(MAC, { ...again, starterId: 'nobody', sessionId: 'b2' })).toEqual({ ok: true, known: false })
    // Its status line and its landing are a known thread's; its settle, naming the prototype as its starter, wakes the master.
    expect(() => agents.status(MAC, { from: MAC, sessionId: buildId, masterId: 'm', title: 'Build Head', kind: 'thread-status', text: 'Half done', at: 1 })).not.toThrow()
    expect(agents.landing(MAC, { from: MAC, sessionId: buildId, masterId: 'm', phase: 'ask', branch: 'build-head', target: 'master', subjects: ['Head'] })).toEqual({ hold: false })
    agents.settled(MAC, { from: MAC, sessionId: buildId, parentSessionId: proto.id, title: 'Build Head', status: 'idle', reply: 'Built.', pending: null } as never)
    expect(delivered.some((d) => d.to === 'm' && d.text.includes(`${MAC}:${buildId}`))).toBe(true)
  })

  it("Archive done with the prototype's host out of reach waits: it stays in the batch, nothing is owed, and a round he starts there meanwhile stays on the board", async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'Status leads', url: 'http://localhost:5199/a' })
    w.set({ status: 'idle' })
    const a = w.looks.get(w.proto.id).looks[0]
    await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })
    await w.agents.refreshBatch('m')
    expect(w.engine.get('m').done).toContain(w.farId)
    // The link drops; on the Mac he starts another round. From the box, Archive done.
    w.link.up = false
    w.set({ status: 'running' })
    const done = await w.engine.archive('m', 'done')
    expect(JSON.stringify(done)).not.toContain('"away":["')
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toContain(w.proto.id)
    expect(w.registry.get(w.proto.id)!.archived).toBe(false)
    // Back: no owed archive is tried, and the working prototype is the batch's, at work.
    w.link.up = true
    await w.agents.retryArchives()
    expect(w.registry.get(w.proto.id)!.archived).toBe(false)
    await w.agents.refreshBatch('m')
    expect(w.engine.liveChild('m')).toMatchObject({ id: w.farId })
  })

  it("Archive done whose reply is lost after its host archived the prototype: the next read takes it off the board, its link to the batch kept (I R4-S3)", async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    const a = w.looks.get(w.proto.id).looks[0]
    await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })
    await w.agents.refreshBatch('m')
    // The Mac archives it; the answer is lost on the way back.
    w.link.loseReplyTo = 'thread.archive'
    await w.engine.archive('m', 'done')
    expect(w.registry.get(w.proto.id)!.archived).toBe(true)
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toContain(w.proto.id)
    // The next read says it is archived there: off the board, as a good reply takes it.
    await w.agents.refreshBatch('m')
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).not.toContain(w.proto.id)
    // A later pick from it still joins the batch.
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Feed', note: 'n', url: 'http://localhost:5199/Feed' })
    const b = w.looks.get(w.proto.id).looks[1]
    const later = (await w.looks.build(w.registry.get(w.proto.id)!, { look: b.id, rev: b.rev }, { kind: 'owner' })) as { threadId: string }
    await w.svc.tellChildren()
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toContain(later.threadId)
  })

  it('a far prototype he archives by hand stays in its batch, and comes back to the board when he restores it; one the batch archived and he restored, then archived by hand, too (I R5-S5)', async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    await w.agents.refreshBatch('m')
    const onBoard = () => w.agents.batchChildren('m').map((r) => r.sessionId)
    const archive = (on: boolean) => (w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived(w.proto.id, on)
    // From its thread menu on the Mac: a board read while it is archived keeps it a member.
    await archive(true)
    await w.agents.refreshBatch('m')
    expect(onBoard()).toContain(w.proto.id)
    // Restored there to revise its looks: still the batch's, and its pick joins the batch as before.
    await archive(false)
    await w.agents.refreshBatch('m')
    expect(onBoard()).toContain(w.proto.id)
    const a = w.looks.get(w.proto.id).looks[0]
    const built = (await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })) as { threadId: string }
    await w.svc.tellChildren()
    expect(onBoard()).toEqual([w.proto.id, built.threadId])
    // The batch's archive takes it there, its reply lost; he restores it before any read, then archives it by hand:
    // the batch's archive is over, and his own is his.
    w.link.loseReplyTo = 'thread.archive'
    await w.agents.batchAction('m', 'archive', [w.farId], { atRest: true })
    expect(w.registry.get(w.proto.id)!.archived).toBe(true)
    expect(onBoard()).toContain(w.proto.id)
    await archive(false)
    await archive(true)
    await w.agents.refreshBatch('m')
    expect(onBoard()).toContain(w.proto.id)
  })

  it('a pick from a far prototype Archive done took joins its batch, off the board; with the batch gone the build stays its host\'s own', async () => {
    const w = await far()
    for (const title of ['Head', 'Feed']) await w.looks.pin(w.registry.get(w.proto.id)!, { title, note: 'n', url: `http://localhost:5199/${title}` })
    w.set({ status: 'idle' })
    const [a, b] = w.looks.get(w.proto.id).looks
    const first = (await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })) as { threadId: string }
    await w.agents.refreshBatch('m')
    await w.engine.archive('m', 'done')
    expect(w.registry.get(w.proto.id)!.archived).toBe(true)
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toEqual([first.threadId])
    // Later, from the Prototypes page, he builds the other look of the archived prototype.
    const second = (await w.looks.build(w.registry.get(w.proto.id)!, { look: b.id, rev: b.rev }, { kind: 'owner' })) as { threadId: string }
    await w.svc.tellChildren()
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toEqual([first.threadId, second.threadId])
    expect(() => w.agents.status(MAC, { from: MAC, sessionId: second.threadId, masterId: 'm', title: 'Build Feed', kind: 'thread-status', text: 'Started', at: 1 })).not.toThrow()
    expect(w.agents.landing(MAC, { from: MAC, sessionId: second.threadId, masterId: 'm', phase: 'ask', branch: 'build-feed', target: 'master', subjects: ['Feed'] })).toEqual({ hold: false })
    // The prototype stays off the board.
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).not.toContain(w.proto.id)
    // The master is archived: its batch is gone, so a build after that is its host's own.
    ;(w.agents as unknown as { deps: { sessions: { get(id: string): unknown } } }).deps.sessions.get = (id) => (id === 'm' ? { id: 'm', archived: true } : null)
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Two modes', note: 'n', url: 'http://localhost:5199/c' })
    const c = w.looks.get(w.proto.id).looks[2]
    const third = (await w.looks.build(w.registry.get(w.proto.id)!, { look: c.id, rev: c.rev }, { kind: 'owner' })) as { threadId: string }
    await w.svc.tellChildren()
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).not.toContain(third.threadId)
    expect(w.settings.get(`${OWNER_PREFIX}${third.threadId}`)).toBeUndefined()
    // Its membership went with the owner mark: no master that runs no batch holds its landing (I R4-S1).
    expect(w.registry.get(third.threadId)!.masterId ?? null).toBeNull()
    // Unpinned, not archived: the same answer, though the saved id still names an unarchived thread.
    ;(w.agents as unknown as { deps: { sessions: { get(id: string): unknown } } }).deps.sessions.get = (id) => (id === 'm' ? { id: 'm', archived: false, isMaster: false } : null)
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Three', note: 'n', url: 'http://localhost:5199/d' })
    const d = w.looks.get(w.proto.id).looks[3]
    const fourth = (await w.looks.build(w.registry.get(w.proto.id)!, { look: d.id, rev: d.rev }, { kind: 'owner' })) as { threadId: string }
    await w.svc.tellChildren()
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).not.toContain(fourth.threadId)
    expect(w.settings.get(`${OWNER_PREFIX}${fourth.threadId}`)).toBeUndefined()
    expect(w.registry.get(fourth.threadId)!.masterId ?? null).toBeNull()
  })

  it('a far build the master took out by name while its host was away stays out: no retry, read or replay puts it back, and the old batch holds no new landing for it (I R6-S1)', async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    const a = w.looks.get(w.proto.id).looks[0]
    const built = (await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })) as { threadId: string }
    await w.svc.tellChildren()
    const farBuild = `${MAC}:${built.threadId}`
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toEqual([w.proto.id, built.threadId])
    // While the build works there, the link drops and the master takes just the build out by name.
    w.link.up = false
    const r = await w.agents.batchAction('m', 'archive', [farBuild])
    expect(r.away).toEqual([farBuild])
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toEqual([w.proto.id])
    // The link is back: the owed archive finds the build working and leaves it alone.
    w.link.up = true
    await w.agents.retryArchives()
    expect(w.registry.get(built.threadId)!.archived).toBe(false)
    // A refresh of the remaining prototype reads the live build in its looks: the removal binds, and it stays out.
    await w.agents.refreshBatch('m')
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toEqual([w.proto.id])
    // A replayed registration is told the batch does not know it, so its host keeps the build its own.
    const replay = { from: MAC, starterId: w.proto.id, masterId: 'm', sessionId: built.threadId, title: 'Build Head', status: 'running', cwd: '/x', provider: 'claude', model: 'm', agentType: 'implementer', threadType: 'implementation' }
    expect(w.agents.child(MAC, replay)).toEqual({ ok: true, known: false })
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toEqual([w.proto.id])
    // The old batch refuses a new hold for the work he took out.
    expect(() => w.agents.landing(MAC, { from: MAC, sessionId: built.threadId, masterId: 'm', phase: 'ask', branch: 'build-head', target: 'master', subjects: ['Head'] })).toThrow('not a thread of the batch')
    // An explicit adoption naming the batch is his readoption: the one way back in.
    expect((await w.agents.adopt(w.master, [farBuild])).adopted).toEqual([farBuild])
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toEqual([w.proto.id, built.threadId])
    expect(w.agents.child(MAC, replay)).toEqual({ ok: true, known: true })
  })

  it("the batch's archive mark lives through the preview teardown: idle is published before the archive commits, the reply is lost, and the next read still takes it off the board, its link kept (I R6-S2)", async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    const a = w.looks.get(w.proto.id).looks[0]
    await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })
    // He picked and left the prototype watching its own preview: the ordinary state Archive done finds.
    w.watching([w.dev])
    await w.agents.refreshBatch('m')
    // The real teardown order: the registry stops the preview and publishes the idle settle while the archived bit
    // is still false, then archives the row.
    const archive = (w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived
    ;(w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived = async (id, on) => {
      if (on) w.registry.patch(id, { status: 'idle' })
      await archive(id, on)
    }
    w.link.loseReplyTo = 'thread.archive'
    await w.engine.archive('m', 'done')
    expect(w.registry.get(w.proto.id)!.archived).toBe(true)
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toContain(w.proto.id)
    // The next read says the batch archived it: off the board, its link to the batch kept.
    await w.agents.refreshBatch('m')
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).not.toContain(w.proto.id)
    // His restore clears the mark, so a later archive by hand there is his alone.
    await (w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived(w.proto.id, false)
    expect(w.settings.get(`crossHost.batchArchived.${w.proto.id}`)).toBeUndefined()
    // A later pick from it still joins the batch: the link survived the lost reply.
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Feed', note: 'n', url: 'http://localhost:5199/Feed' })
    const b = w.looks.get(w.proto.id).looks[1]
    const later = (await w.looks.build(w.registry.get(w.proto.id)!, { look: b.id, rev: b.rev }, { kind: 'owner' })) as { threadId: string }
    await w.svc.tellChildren()
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toContain(later.threadId)
  })

  it('a far prototype he archived by hand is off the active board and out of Archive done\'s pick; a batch archive answers "by hand" and keeps the pointer, so his restore brings it back (I R6-S3)', async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    const a = w.looks.get(w.proto.id).looks[0]
    await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })
    await w.agents.refreshBatch('m')
    expect(w.engine.get('m').done).toContain(w.farId)
    const archive = (on: boolean) => (w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived(w.proto.id, on)
    // He archives it by hand there, and leaves it shelved while the batch goes on.
    await archive(true)
    await w.agents.refreshBatch('m')
    // Still a member, its pointer kept for his restore; off the active board, out of Archive done's pick, no hold on the end.
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toContain(w.proto.id)
    const state = w.engine.get('m')
    expect((state.children ?? []).map((c) => c.sessionId)).not.toContain(w.proto.id)
    expect(state.done).not.toContain(w.farId)
    // A conditional archive that still reaches it is answered: archived by hand, and the pointer stays.
    const r = await w.agents.batchAction('m', 'archive', [w.farId], { atRest: true })
    expect(r.failed.map((f) => f.error).join(' ')).toContain('archived it by hand')
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toContain(w.proto.id)
    // His restore brings it back to the board.
    await archive(false)
    await w.agents.refreshBatch('m')
    expect((w.engine.get('m').children ?? []).map((c) => c.sessionId)).toContain(w.proto.id)
  })

  it('the land step keeps a held build he archived from the rail: the saved membership answers for landing, and the batch lands the held commit (I R7-S1)', async () => {
    const w = await far()
    ;(w.agents as unknown as { deps: { landing: (l: never) => unknown } }).deps.landing = (l) => w.engine.remoteLanding(l)
    ;(w.svc as unknown as { deps: { pushBranch: () => Promise<void> } }).deps.pushBranch = async () => {}
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    const a = w.looks.get(w.proto.id).looks[0]
    const built = (await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })) as { threadId: string }
    await w.svc.tellChildren()
    const farBuild = `${MAC}:${built.threadId}`
    void w.engine.setRules('m', { steps: [{ id: 'land', name: 'Land', kind: 'land' }], land: 'all-at-once' }, 'thread')
    await w.agents.refreshBatch('m')
    // The build's branch is held under all-at-once and confirmed; the build finishes its turn.
    const held = await w.svc.landingHold(w.registry.get(built.threadId)!, { cwd: '/wt', branch: 'build-head', target: 'master', subjects: ['Head'], head: 'abc1230000000000000000000000000000000000' })
    expect(held).toMatch(/^HELD/)
    expect(w.engine.get('m').held).toContain(farBuild)
    w.registry.sessions.set(built.threadId, { ...w.registry.get(built.threadId)!, status: 'idle' })
    w.registry.append(built.threadId, { type: 'turn-complete' } as AgentEvent)
    // He archives the finished build from the Mac rail; the box reads the hand archive and keeps the member.
    await (w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived(built.threadId, true)
    await w.agents.refreshBatch('m')
    expect(w.agents.batchChildren('m').find((r) => r.sessionId === built.threadId)?.byHand).toBe(true)
    expect(w.engine.get('m').held).toContain(farBuild)
    // The end runs: the held commit lands — the hold was never dropped for the hand archive.
    await w.engine.review('m')
    await settled()
    expect(w.merges.map((m) => m.branch)).toContain('build-head')
    expect(w.engine.get('m').landed).toContain(farBuild)
    expect(w.engine.get('m').held).toEqual([])
  })

  it("the batch misses no restore of its only far member: a host read is due by the saved pointers, through the batch's own review (I R7-S2)", async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    // A local sibling of the batch still works here on the box.
    const sibling = { id: 'loc1', title: 'Local build', status: 'running', masterId: 'm', parentId: null, threadType: 'implementation', provider: 'claude', model: 'm', agentType: 'implementer', archived: false, isMaster: false, cwd: '/repo' } as unknown as SessionMeta
    w.locals.push(sibling)
    void w.engine.setRules('m', { steps: [{ id: 'land', name: 'Land', kind: 'land' }] }, 'thread')
    await w.agents.refreshBatch('m')
    // He archives the prototype by hand on the Mac; the box reads it and takes the row off the board.
    await (w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived(w.proto.id, true)
    await w.agents.refreshBatch('m')
    expect((w.engine.get('m').children ?? []).map((c) => c.sessionId)).not.toContain(w.proto.id)
    // He restores it there and asks it to revise the looks: no settle reaches the box.
    await (w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived(w.proto.id, false)
    w.set({ status: 'running' })
    // The local sibling finishes; the batch's own review must read the Mac, by the saved pointer, before any end.
    w.locals[0] = { ...sibling, status: 'idle' } as SessionMeta
    await w.engine.review('m')
    await settled()
    expect(w.engine.get('m').finishedAt).toBeFalsy()
    expect((w.engine.get('m').children ?? []).map((c) => c.sessionId)).toContain(w.proto.id)
    expect(w.agents.batchChildren('m').find((r) => r.sessionId === w.proto.id)?.byHand).toBeUndefined()
    expect(w.engine.liveChild('m')).toMatchObject({ id: w.farId })
  })

  it('a build he tried and shelved unlanded is no lander: with no hold and no recorded landing the gate and the release never start (I R8-S1)', async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    const a = w.looks.get(w.proto.id).looks[0]
    const built = (await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })) as { threadId: string }
    await w.svc.tellChildren()
    void w.engine.setRules('m', { steps: [{ id: 'land', name: 'Land', kind: 'land' }, { id: 'gate', name: 'Gate', kind: 'gate' }, { id: 'release', name: 'Release', kind: 'release' }] }, 'thread')
    // He tries the build, changes his mind, and archives it from the Mac rail before it holds or lands anything.
    w.registry.sessions.set(built.threadId, { ...w.registry.get(built.threadId)!, status: 'idle' })
    w.registry.append(built.threadId, { type: 'turn-complete' } as AgentEvent)
    await (w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived(built.threadId, true)
    await w.agents.refreshBatch('m')
    // The prototype is settled; the end runs: nothing landed, so the gate and the release are skipped, never started.
    await w.engine.review('m')
    await settled()
    const state = w.engine.get('m')
    expect(state.steps.find((s) => s.id === 'gate')?.status).toBe('skipped')
    expect(state.steps.find((s) => s.id === 'release')?.status).toBe('skipped')
    expect(state.landed).toEqual([])
    expect(state.finishedAt).toBeTruthy()
  })

  it('Archive all reads the owning host for a member whose cached hand archive would hide it: the prototype he just restored is archived there, not skipped (I R8-S2)', async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    await w.agents.refreshBatch('m')
    const archive = (on: boolean) => (w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived(w.proto.id, on)
    // He archives the prototype by hand on the Mac; the box reads it.
    await archive(true)
    await w.agents.refreshBatch('m')
    expect(w.agents.batchChildren('m').find((r) => r.sessionId === w.proto.id)?.byHand).toBe(true)
    // He restores it there: idle stays idle, so no settle reaches the box. Archive all comes with no refresh between.
    await archive(false)
    await w.engine.archive('m', 'all')
    expect(w.registry.get(w.proto.id)!.archived).toBe(true)
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).not.toContain(w.proto.id)
  })

  it('Archive all starts nothing: its check of a cached hand archive is a plain read, so a start that never arrived is not resent, and the late start meets the tombstone (I R9-S1)', async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    await w.agents.refreshBatch('m')
    // He shelves the prototype by hand; the box reads it.
    await (w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived(w.proto.id, true)
    await w.agents.refreshBatch('m')
    expect(w.agents.batchChildren('m').find((r) => r.sessionId === w.proto.id)?.byHand).toBe(true)
    // A second thread's start never reached the Mac: the link dropped as it went.
    w.link.up = false
    const r = await w.agents.startThread(w.master, MAC, { threadType: 'implementation', provider: 'claude', title: 'Dropped start', firstMessage: 'go', cwd: '/Users/landon/IdeaProjects/temp-code' } as never)
    expect(r.pending).toBeTruthy()
    // The link is back; Archive all comes before any recovery read has resent the start: the check reads, it never resends.
    w.link.up = true
    await w.engine.archive('m', 'all')
    expect([...w.registry.sessions.values()].filter((m) => m.title === 'Dropped start')).toEqual([])
    expect(w.registry.sent.filter((s) => s.text === 'go')).toEqual([])
    // The archive call took the pending start out with a tombstone: the start arriving late is refused, nothing made.
    const childId = r.threadId.slice(r.threadId.lastIndexOf(':') + 1)
    await expect(
      w.svc.handle(
        'thread.start',
        { caller: { environmentId: BOX, sessionId: 'm', title: 'Menu batch', permission: 'auto' }, args: { threadType: 'implementation', provider: 'claude', title: 'Dropped start', firstMessage: 'go', cwd: '/Users/landon/IdeaProjects/temp-code', masterId: 'm', masterHost: BOX, childId } },
        ctx
      )
    ).rejects.toThrow('taken out before it arrived')
    expect([...w.registry.sessions.values()].filter((m) => m.title === 'Dropped start')).toEqual([])
  })

  it("a restore sends nothing to the owner — no report, no turn; the hand archive is read at the press, so the menu's count asks and takes the restored prototype (I R10-S1, R10-S2)", async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    const a = w.looks.get(w.proto.id).looks[0]
    await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })
    await w.svc.tellChildren()
    await w.agents.refreshBatch('m')
    expect(w.engine.get('m').done).toContain(w.farId)
    const archive = (on: boolean) => (w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived(w.proto.id, on)
    // He archives it by hand; the box reads it: no eligible child is left on the board.
    await archive(true)
    await w.agents.refreshBatch('m')
    expect(w.engine.get('m').done).not.toContain(w.farId)
    // He restores it there: nothing goes to the owner. No report reaches the master, and no turn starts.
    const told = w.delivered.length
    await archive(false)
    await settled()
    expect(w.delivered.length).toBe(told)
    expect(w.agents.batchChildren('m').find((r) => r.sessionId === w.proto.id)?.byHand).toBe(true)
    // The board's menu asks at the open (batch.done): the fresh count takes the restored prototype, and the answer is
    // the caller's alone — the cache is not written, and the board's display may lag until the next full read.
    expect(await w.engine.doneNow('m')).toContain(w.farId)
    expect(w.agents.batchChildren('m').find((r) => r.sessionId === w.proto.id)?.byHand).toBe(true)
    expect(w.engine.get('m').done).not.toContain(w.farId)
  })

  it('a far wait on a shelved row leaves the shelf standing: a partial update never clears the hand archive, and the row stays off the board and out of done (I R10-S4)', async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    const a = w.looks.get(w.proto.id).looks[0]
    await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })
    await w.svc.tellChildren()
    await w.agents.refreshBatch('m')
    await (w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived(w.proto.id, true)
    await w.agents.refreshBatch('m')
    expect(w.agents.batchChildren('m').find((r) => r.sessionId === w.proto.id)?.byHand).toBe(true)
    // His master waits on the shelved child while collecting results: the Mac answers idle, with no archive state.
    const r = await w.agents.wait(w.master, w.farId, 100)
    expect(typeof r).not.toBe('string')
    expect(w.agents.batchChildren('m').find((r) => r.sessionId === w.proto.id)?.byHand).toBe(true)
    expect(w.engine.get('m').done).not.toContain(w.farId)
    expect((w.engine.get('m').children ?? []).map((c) => c.sessionId)).not.toContain(w.proto.id)
  })

  it("Archive all at the press: the peek's answer is the caller's alone — the stale shelf it clears is archived, no review or recovery starts from the read, and a pending sibling's brief never goes (I R10-S5)", async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    await w.agents.refreshBatch('m')
    // The production review callback, as index.ts wires it: a batch change schedules the engine's review.
    ;(w.agents as unknown as { deps: { batchChanged?: (id: string) => void } }).deps.batchChanged = (id) => w.engine.schedule(id)
    armLandOnly(w)
    const archive = (on: boolean) => (w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived(w.proto.id, on)
    await archive(true)
    await w.agents.refreshBatch('m')
    // He restores it on the Mac (nothing is sent); the cache still says shelved.
    await archive(false)
    // A second thread's start never reached the Mac: the link dropped as it went; it is back at the press.
    w.link.up = false
    const r = await w.agents.startThread(w.master, MAC, { threadType: 'implementation', provider: 'claude', title: 'Dropped start', firstMessage: 'go', cwd: '/Users/landon/IdeaProjects/temp-code' } as never)
    expect(r.pending).toBeTruthy()
    // The start's own review runs while the link is still down: recovery reaches nothing. The press then stands
    // alone — whatever it starts is its own doing.
    await settled()
    w.link.up = true
    await w.engine.archive('m', 'all')
    await settled()
    // The stale flag the peek cleared: the restored prototype is archived at the press.
    expect(w.registry.get(w.proto.id)!.archived).toBe(true)
    // No review or recovery ran from the read: the dropped start was never resent, no brief went out.
    expect([...w.registry.sessions.values()].filter((m) => m.title === 'Dropped start')).toEqual([])
    expect(w.registry.sent.filter((s) => s.text === 'go')).toEqual([])
    // The archive call took the pending start out with its tombstone: the start arriving late is refused.
    const childId = r.threadId.slice(r.threadId.lastIndexOf(':') + 1)
    await expect(
      w.svc.handle(
        'thread.start',
        { caller: { environmentId: BOX, sessionId: 'm', title: 'Menu batch', permission: 'auto' }, args: { threadType: 'implementation', provider: 'claude', title: 'Dropped start', firstMessage: 'go', cwd: '/Users/landon/IdeaProjects/temp-code', masterId: 'm', masterHost: BOX, childId } },
        ctx
      )
    ).rejects.toThrow('taken out before it arrived')
    expect([...w.registry.sessions.values()].filter((m) => m.title === 'Dropped start')).toEqual([])
  })

  it('opening a finished board never starts a review: with the shelf offline no report goes and no work starts, and the saved shelf stands (I R13-S3)', async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    const a = w.looks.get(w.proto.id).looks[0]
    await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })
    await w.svc.tellChildren()
    await w.agents.refreshBatch('m')
    // The production review callback, as index.ts wires it.
    ;(w.agents as unknown as { deps: { batchChanged?: (id: string) => void } }).deps.batchChanged = (id) => w.engine.schedule(id)
    await (w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived(w.proto.id, true)
    await w.agents.refreshBatch('m')
    await settled()
    // The Mac goes offline; he opens the finished board on his phone. No review starts: an offline host read would
    // name the shelved member unreachable and wake the finished master.
    w.link.up = false
    const told = w.told.length + w.delivered.length
    await handleBatch({ id: 'r', method: 'batch.board', params: { masterId: 'm' } } as never, w.engine, { batchChildren: () => [] } as never)
    await settled()
    expect(w.told.length + w.delivered.length).toBe(told)
    expect((w.engine.get('m').children ?? []).map((c) => c.sessionId)).not.toContain(w.proto.id)
  })

  it('batch.done answers only the shelved rows the board has not caught up with: an ordinary eligible member rides the live list alone (I R13-S4)', async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    const a = w.looks.get(w.proto.id).looks[0]
    await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })
    await w.svc.tellChildren()
    await w.agents.refreshBatch('m')
    expect(w.engine.get('m').done).toContain(w.farId)
    expect(await w.engine.doneNow('m')).toEqual([])
  })

  it('an adoption during the archive teardown on its host is refused: nothing is taken while its archive is finishing (I R8-O1)', async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    const a = w.looks.get(w.proto.id).looks[0]
    const built = (await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })) as { threadId: string }
    await w.svc.tellChildren()
    const farBuild = `${MAC}:${built.threadId}`
    w.registry.sessions.set(built.threadId, { ...w.registry.get(built.threadId)!, status: 'idle' })
    w.registry.append(built.threadId, { type: 'turn-complete' } as AgentEvent)
    // The owed archive has reached the Mac, whose teardown is still running when the readoption arrives.
    let finish!: () => void
    const teardown = new Promise<void>((r) => (finish = r))
    const real = (w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived
    ;(w.registry as unknown as { setArchived(id: string, on: boolean): Promise<void> }).setArchived = async (id, on) => {
      await teardown
      return real(id, on)
    }
    const call = w.agents.batchAction('m', 'archive', [farBuild], { atRest: true })
    await new Promise((r) => setTimeout(r, 5))
    const adopted = await w.agents.adopt(w.master, [farBuild])
    expect(adopted.adopted).toEqual([])
    expect(adopted.refused[0]?.why).toContain('archive')
    finish()
    await call
    expect(w.registry.get(built.threadId)!.archived).toBe(true)
  })

  it('an adoption takes the owed archive back with the removal: the retry archives nothing he took back, and rechecks the debt after its host read (I R7-S3)', async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/Head' })
    w.set({ status: 'idle' })
    const a = w.looks.get(w.proto.id).looks[0]
    const built = (await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })) as { threadId: string }
    await w.svc.tellChildren()
    const farBuild = `${MAC}:${built.threadId}`
    // The build finishes; the link drops; the master takes it out by name, owing its host the archive.
    w.registry.sessions.set(built.threadId, { ...w.registry.get(built.threadId)!, status: 'idle' })
    w.registry.append(built.threadId, { type: 'turn-complete' } as AgentEvent)
    w.link.up = false
    expect((await w.agents.batchAction('m', 'archive', [farBuild])).away).toEqual([farBuild])
    expect(w.boxSettings.get('crossHost.archiveOwed')).toBeTruthy()
    // The link is back and he takes the idle build back before the minute watch: the adoption cancels the debt.
    w.link.up = true
    expect((await w.agents.adopt(w.master, [farBuild])).adopted).toEqual([farBuild])
    expect(w.boxSettings.get('crossHost.archiveOwed')).toBeUndefined()
    await w.agents.retryArchives()
    expect(w.registry.get(built.threadId)!.archived).toBe(false)
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toContain(built.threadId)
    // Taken out and owed again; this time the adoption lands while the retry's host read is out: the debt is
    // rechecked after the read, and the build stays.
    w.link.up = false
    expect((await w.agents.batchAction('m', 'archive', [farBuild])).away).toEqual([farBuild])
    w.link.up = true
    let release!: () => void
    w.link.holdReplyTo = { method: 'thread.list', until: new Promise<void>((r) => (release = r)) }
    const retry = w.agents.retryArchives()
    await new Promise((r) => setTimeout(r, 5))
    expect((await w.agents.adopt(w.master, [farBuild])).adopted).toEqual([farBuild])
    release()
    await retry
    expect(w.registry.get(built.threadId)!.archived).toBe(false)
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).toContain(built.threadId)
  })

  it("a far registration against a starter whose pointer survives its master's deletion is refused: a master deleted on its host is gone (I R5-S1)", async () => {
    const w = await far()
    await w.looks.pin(w.registry.get(w.proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/a' })
    w.set({ status: 'idle' })
    // He deletes the master on the box; deletion follows parentId, so the prototype's batch pointer there survives.
    ;(w.agents as unknown as { deps: { sessions: { get(id: string): unknown } } }).deps.sessions.get = () => null
    const a = w.looks.get(w.proto.id).looks[0]
    const built = (await w.looks.build(w.registry.get(w.proto.id)!, { look: a.id, rev: a.rev }, { kind: 'owner' })) as { threadId: string }
    await w.svc.tellChildren()
    expect(w.agents.batchChildren('m').map((r) => r.sessionId)).not.toContain(built.threadId)
    // Its host takes back the owner mark and the membership: the build is its own, and lands on its own.
    expect(w.settings.get(`${OWNER_PREFIX}${built.threadId}`)).toBeUndefined()
    expect(w.registry.get(built.threadId)!.masterId ?? null).toBeNull()
  })
})

describe('CrossHostThreads: the builds a host owes its owner word of', () => {
  it('a second build whose debt is written while the first registration is out is told too, with no failure to wait for (I R4-S2)', async () => {
    const { svc, registry, settings } = service()
    const proto = await registry.create({ threadType: 'prototype', provider: 'claude', cwd: '/Users/landon/IdeaProjects/temp-code', title: 'Menu looks' })
    settings.set(`${OWNER_PREFIX}${proto.id}`, BOX)
    const build = async (title: string): Promise<string> => {
      const made = await registry.create({ threadType: 'implementation', provider: 'claude', cwd: '/Users/landon/IdeaProjects/temp-code', title })
      registry.sessions.set(made.id, { ...registry.get(made.id)!, masterId: 'm' })
      return made.id
    }
    const first = await build('Build Head')
    const second = await build('Build Rail')
    const told: string[] = []
    let answer!: () => void
    const held = new Promise<void>((r) => (answer = r))
    ;(svc as unknown as { reportTo: (o: string, m: string, p: { sessionId: string }) => Promise<unknown> }).reportTo = async (_o, method, p) => {
      if (method !== 'crossHost.child') return {}
      told.push(p.sessionId)
      if (told.length === 1) await held
      return { known: true }
    }
    svc.carryOwner(proto.id, first)
    await new Promise((r) => setTimeout(r, 0))
    // His second pick, while the first registration still waits for its answer: it joins the run in flight.
    svc.carryOwner(proto.id, second)
    answer()
    await svc.tellChildren()
    expect(told).toEqual([first, second])
    expect(settings.get('crossHost.childrenOwed') ?? null).toBeNull()
  })

  it("a Work planner's build registers with its scope, a code build with its own, and every full read says it (A R3-S1)", async () => {
    const sent: Record<string, unknown>[] = []
    const { svc, registry, settings } = service({ link: async (method, p) => (method === 'crossHost.child' ? (sent.push(p as Record<string, unknown>), { known: true }) : { ok: true }) })
    const planner = await registry.create({ threadType: 'planning', provider: 'claude', cwd: '/Users/landon/Work/Purdue', title: 'Plan the budget' })
    registry.sessions.set(planner.id, { ...registry.get(planner.id)!, masterId: 'm', scope: 'work' })
    settings.set(`${OWNER_PREFIX}${planner.id}`, BOX)
    const made = async (title: string, scope: 'work' | 'code') => {
      const m = await registry.create({ threadType: 'implementation', provider: 'claude', cwd: '/Users/landon/Work/Purdue', title })
      registry.sessions.set(m.id, { ...registry.get(m.id)!, masterId: 'm', scope })
      // As sessions.ts create joins it: through its planner, the starter its owner holds.
      svc.joinFarMaster(registry.get(m.id)!, [planner.id])
      return m.id
    }
    const work = await made('Build the budget', 'work')
    const code = await made('Build the parser', 'code')
    await svc.tellChildren()
    expect(sent.map((p) => [p.sessionId, p.starterId, p.scope, p.fenced])).toEqual([
      [work, planner.id, 'work', true],
      [code, planner.id, 'code', false]
    ])
    // A code build a job's thread started is marked: inside the fence, though its scope is code (A R5-S1).
    const m = await registry.create({ threadType: 'implementation', provider: 'claude', cwd: '/Users/landon/Work/Purdue', title: 'Build the export' })
    const marked = m.id
    registry.sessions.set(marked, { ...registry.get(marked)!, masterId: 'm', scope: 'code', linkFrom: { host: MAC, workspaceId: 'w', by: 'thread' } })
    sent.length = 0
    svc.joinFarMaster(registry.get(marked)!, [planner.id])
    await svc.tellChildren()
    expect(sent.map((p) => [p.sessionId, p.scope, p.fenced])).toEqual([[marked, 'code', true]])
    const read = (await svc.handle('thread.list', { caller: { ...caller, sessionId: 'm' }, args: { sessionIds: [work, code, marked] } }, ctx)) as { sessionId: string; scope?: string; fenced?: boolean }[]
    expect(read.map((r) => [r.sessionId, r.scope, r.fenced])).toEqual([
      [work, 'work', true],
      [code, 'code', false],
      [marked, 'code', true]
    ])
  })

  /** A disk whose next write (or clearing) of `stopAt` never lands: the host stops there. */
  class StopsAt extends Map<string, string> {
    stopAt: string | null = null
    private stop(k: string): void {
      if (k !== this.stopAt) return
      this.stopAt = null
      throw new Error('the host stopped')
    }
    override set(k: string, v: string): this {
      this.stop(k)
      return super.set(k, v)
    }
    override delete(k: string): boolean {
      this.stop(k)
      return super.delete(k)
    }
  }
  const OWED = 'crossHost.childrenOwed'
  /** A host on this disk with these rows: what it tells the owner, and the owner's one answer. */
  function boot(settings: Map<string, string>, rows: Map<string, SessionMeta> | undefined, answer: { known: boolean } | 'down') {
    const told: string[] = []
    const host = service({
      settings,
      ...(rows ? { rows } : {}),
      link: async (method, p) => {
        if (method !== 'crossHost.child') return { ok: true }
        if (answer === 'down') throw new Error('the link is down')
        told.push((p as { sessionId: string }).sessionId)
        return answer
      }
    })
    const reg = host.registry as unknown as { leaveBatch(id: string, masterId: string): void; stopAtLeave: boolean }
    reg.stopAtLeave = false
    reg.leaveBatch = (id, masterId) => {
      if (reg.stopAtLeave) {
        reg.stopAtLeave = false
        throw new Error('the host stopped')
      }
      if (host.registry.sessions.get(id)?.masterId === masterId) host.registry.sessions.set(id, { ...host.registry.sessions.get(id)!, masterId: null })
    }
    return { ...host, told, reg }
  }
  async function aBuild(host: ReturnType<typeof boot>, settings: Map<string, string>) {
    const proto = await host.registry.create({ threadType: 'prototype', provider: 'claude', cwd: '/Users/landon/IdeaProjects/temp-code', title: 'Menu looks' })
    settings.set(`${OWNER_PREFIX}${proto.id}`, BOX)
    const made = await host.registry.create({ threadType: 'implementation', provider: 'claude', cwd: '/Users/landon/IdeaProjects/temp-code', title: 'Build Head' })
    host.registry.sessions.set(made.id, { ...host.registry.get(made.id)!, masterId: 'm' })
    return { protoId: proto.id, buildId: made.id }
  }
  const settle = () => new Promise((r) => setTimeout(r, 0))

  it('a host that stops between a build’s owner mark and its word owed gives it, once recovered, both: never an owner with no word (I R5-S3)', async () => {
    for (const at of ['owed', 'owner'] as const) {
      const settings = new StopsAt()
      const first = boot(settings, undefined, 'down')
      const { protoId, buildId } = await aBuild(first, settings)
      settings.stopAt = at === 'owed' ? OWED : `${OWNER_PREFIX}${buildId}`
      expect(() => first.svc.carryOwner(protoId, buildId)).toThrow('the host stopped')
      first.svc.close()
      // The next boot recovers the build's first message, which hands it its owner again (looks.ts adoptBuild).
      const again = boot(settings, first.registry.sessions, { known: true })
      again.svc.carryOwner(protoId, buildId)
      await again.svc.tellChildren()
      await settle()
      expect(settings.get(`${OWNER_PREFIX}${buildId}`), at).toBe(BOX)
      expect(again.told, at).toEqual([buildId])
      expect(settings.has(OWED), at).toBe(false)
      again.svc.close()
    }
  })

  it('a host that stops while a build leaves a batch that is gone finishes at the retry: no build keeps its master once its owner mark is off (I R5-S3)', async () => {
    for (const at of ['leave', 'owner', 'owed'] as const) {
      const settings = new StopsAt()
      const first = boot(settings, undefined, 'down')
      const { protoId, buildId } = await aBuild(first, settings)
      first.svc.carryOwner(protoId, buildId)
      await first.svc.tellChildren()
      first.svc.close()
      expect(settings.has(OWED), at).toBe(true)
      // The master is gone once the link is up: the owner answers known: false, and the host stops part way.
      const rows = first.registry.sessions
      const second = boot(settings, rows, { known: false })
      if (at === 'leave') second.reg.stopAtLeave = true
      else settings.stopAt = at === 'owner' ? `${OWNER_PREFIX}${buildId}` : OWED
      await settle()
      await second.svc.tellChildren()
      second.svc.close()
      const again = boot(settings, second.registry.sessions, { known: false })
      await settle()
      await again.svc.tellChildren()
      expect(again.registry.get(buildId)?.masterId ?? null, at).toBeNull()
      expect(settings.has(`${OWNER_PREFIX}${buildId}`), at).toBe(false)
      expect(settings.has(OWED), at).toBe(false)
      again.svc.close()
    }
  })
})

describe('CrossHostThreads: a call the box carried from another of his computers (lane E4)', () => {
  const ASKER = `env_${'a'.repeat(22)}`
  const asker: CrossHostCaller = { environmentId: ASKER, sessionId: 'mini-thread', title: 'Mini thread', permission: 'auto' }
  const own = { environmentId: ASKER, kind: 'own' as const }
  /** This Mac as one of his own (or the giver), the box its carrier, a policy for the asker when one is set. */
  function forwardedService(o: { self?: 'own' | 'giver' | 'given'; turnedOn?: boolean; policy?: 'off' | 'read' | 'read+run' | 'full' | null; maxThreads?: (envId: string) => number } = {}) {
    const reported: { host: string; method: string; params: unknown }[] = []
    const links = {
      reachable: () => [],
      via: () => null,
      refusal: () => null,
      offers: () => true,
      call: async <T,>(host: string, method: string, params: unknown): Promise<T> => (reported.push({ host, method, params }), { ok: true } as T)
    }
    const made = service({
      links,
      ...(o.maxThreads ? { maxThreads: o.maxThreads } : {}),
      forwarded: {
        carrier: (from) => from === BOX,
        terms: (a, permission) => forwardTerms({ asker: a, self: o.self ?? 'own', turnedOn: !!o.turnedOn, policy: o.policy ?? null, permission })
      }
    })
    return { ...made, reported }
  }

  it('keeps the press mark through the box and writes it before the far forward', async () => {
    const { svc, registry } = forwardedService()
    const { sessionId } = await svc.handle('thread.start', { caller: asker, args: startArgs, forwarded: own }, ctx) as { sessionId: string }
    const before = registry.sent.length
    const admit = vi.fn(() => expect(registry.sent).toHaveLength(before))
    Object.assign(registry, { admitThreadWrite: admit })
    await svc.handle('thread.send', { caller: { ...asker, projectPress: true }, args: { sessionId, message: 'go on' }, forwarded: own }, ctx)
    expect(admit).toHaveBeenCalledWith(sessionId, true)
    expect(registry.sent.at(-1)).toEqual({ id: sessionId, text: 'go on' })
  })

  it("starts, sends, waits and settles as the asker's thread: owned by the asker, counted against its cap, its settle told to the asker once", async () => {
    vi.useFakeTimers()
    const { svc, registry, reported } = forwardedService({ maxThreads: (id) => (id === ASKER ? 3 : 0) })
    const { sessionId } = (await svc.handle('thread.start', { caller: asker, args: startArgs, forwarded: own }, ctx)) as { sessionId: string }
    expect(svc.ownerOf(sessionId)).toBe(ASKER)
    expect(svc.callerCap(sessionId)).toMatchObject({ key: ASKER, max: 3 })
    expect(registry.get(sessionId)?.permission).toBe('auto')
    await svc.handle('thread.send', { caller: asker, args: { sessionId, message: 'go on' }, forwarded: own }, ctx)
    registry.setStatus(sessionId, 'running')
    const waiting = svc.handle('thread.wait', { caller: asker, args: { sessionId, deadlineMs: 60_000 }, forwarded: own }, { ...ctx, deadlineAt: Date.now() + 120_000 }) as Promise<{ settled: boolean }>
    await vi.advanceTimersByTimeAsync(1)
    registry.setStatus(sessionId, 'idle')
    expect((await waiting).settled).toBe(true)
    await vi.advanceTimersByTimeAsync(500)
    const settles = reported.filter((r) => r.method === 'crossHost.settled')
    expect(settles).toHaveLength(1)
    expect(settles[0]).toMatchObject({ host: ASKER, params: { from: MAC, sessionId } })
    svc.close()
    vi.useRealTimers()
  })

  it("refuses another asker's thread, a forward from a host that is not the carrier, and an asker the forward does not name", async () => {
    const { svc } = forwardedService()
    const { sessionId } = (await svc.handle('thread.start', { caller: asker, args: startArgs, forwarded: own }, ctx)) as { sessionId: string }
    const other = { environmentId: 'env_other', kind: 'own' as const }
    await expect(svc.handle('thread.send', { caller: { ...asker, environmentId: 'env_other' }, args: { sessionId, message: 'x' }, forwarded: other }, ctx)).rejects.toThrow('not a thread this host started')
    // The box's own thread does not reach it either.
    await expect(svc.handle('thread.send', { caller, args: { sessionId, message: 'x' } }, ctx)).rejects.toThrow('not a thread this host started')
    await expect(svc.handle('thread.start', { caller: asker, args: startArgs, forwarded: own }, { ...ctx, from: 'env_other' })).rejects.toThrow('does not know that host')
    await expect(svc.handle('thread.start', { caller: asker, args: startArgs, forwarded: { ...own, environmentId: 'env_other' } }, ctx)).rejects.toThrow('names another computer')
    // A host with no carrier takes no forwarded call.
    const plain = service()
    await expect(plain.svc.handle('thread.start', { caller: asker, args: startArgs, forwarded: own }, ctx)).rejects.toThrow('only from the box it links to')
  })

  it('a given asker is refused by kind; the giver refuses an own asker until he turns it on, then counts it', async () => {
    await expect(forwardedService().svc.handle('thread.start', { caller: asker, args: startArgs, forwarded: { ...own, kind: 'given' } }, ctx)).rejects.toThrow('only his own computers')
    await expect(forwardedService({ self: 'given' }).svc.handle('thread.start', { caller: asker, args: startArgs, forwarded: own }, ctx)).rejects.toThrow('takes no threads from his other computers')
    const closed = forwardedService({ self: 'giver' })
    await expect(closed.svc.handle('thread.start', { caller: asker, args: startArgs, forwarded: own }, ctx)).rejects.toThrow('once he turns that computer on here')
    expect(closed.registry.list()).toHaveLength(0)
    const open = forwardedService({ self: 'giver', turnedOn: true })
    const { sessionId } = (await open.svc.handle('thread.start', { caller: asker, args: startArgs, forwarded: own }, ctx)) as { sessionId: string }
    expect(open.svc.ownerOf(sessionId)).toBe(ASKER)
  })

  it("runs under the policy this computer gives the asker, never the box's: off refuses, read cuts to safe", async () => {
    await expect(forwardedService({ policy: 'off' }).svc.handle('thread.start', { caller: asker, args: startArgs, forwarded: own }, ctx)).rejects.toThrow('policy for')
    const read = forwardedService({ policy: 'read' })
    const { sessionId } = (await read.svc.handle('thread.start', { caller: asker, args: startArgs, forwarded: own }, ctx)) as { sessionId: string }
    expect(read.registry.get(sessionId)?.permission).toBe('safe')
    // The box's own thread on the same host keeps its permission.
    const box = (await read.svc.handle('thread.start', { caller, args: startArgs }, ctx)) as { sessionId: string }
    expect(read.registry.get(box.sessionId)?.permission).toBe('auto')
  })
})


describe('CrossHostThreads: thread.trial, a model-test attempt run here for the computer that keeps the tests', () => {
  const settings = { atOnce: 3, yields: true, share: 0.5, minutes: null, ownModelHelpers: false, helpers: 2, fenced: false }
  const task = { id: 't1', title: 'Why', workspace: null, kind: 'written answer', threadType: 'chat', brief: 'Why?', start: { kind: 'nothing' }, result: { reply: true, diff: false }, addons: [], network: false, fenced: false, setupKeys: [], houseRules: true, createdAt: 1, updatedAt: 1 }
  const start = { op: 'start', attemptId: 'att1', task, seat: { provider: 'antigravity', model: 'gemini-4-neon', reasoning: 'high' }, fenced: false, settings }
  const serving = (opts: Parameters<typeof service>[0] = {}) => {
    const made = service(opts)
    const served: { from: string; args: unknown }[] = []
    ;(made.svc as unknown as { deps: { trials: unknown } }).deps.trials = { serve: async (from: string, args: unknown) => (served.push({ from, args }), { ok: true }) }
    return { ...made, served }
  }

  it('hands the ask to this computer\'s runner with the computer that asked, as that computer registered', async () => {
    const { svc, served } = serving()
    await expect(svc.handle('thread.trial', { caller, args: start as never }, ctx)).resolves.toEqual({ ok: true })
    expect(served).toEqual([{ from: BOX, args: expect.objectContaining({ op: 'start', attemptId: 'att1', fenced: false }) }])
    await svc.handle('thread.trial', { caller, args: { op: 'get', attemptId: 'att1' } }, ctx)
    expect(served[1]).toEqual({ from: BOX, args: { op: 'get', attemptId: 'att1' } })
  })

  it('refuses a start where that computer may start no thread, a call carried for a third, and a shape it does not know', async () => {
    const closed = serving({ maxThreads: () => 0 })
    await expect(closed.svc.handle('thread.trial', { caller, args: start as never }, ctx)).rejects.toThrow(/takes no threads from box/)
    // What is already here may still be asked about, stopped and cleared.
    await expect(closed.svc.handle('thread.trial', { caller, args: { op: 'stop', attemptId: 'att1' } }, ctx)).resolves.toEqual({ ok: true })
    const managed = serving({ managed: () => ({ by: 'Purdue', sector: 'purdue' }) })
    await expect(managed.svc.handle('thread.trial', { caller, args: start as never }, ctx)).rejects.toThrow(/managed by Purdue/)
    const open = serving()
    await expect(open.svc.handle('thread.trial', { caller, args: start as never, forwarded: { environmentId: BOX } as never }, ctx)).rejects.toThrow(/forwarded call|not carried/)
    await expect(open.svc.handle('thread.trial', { caller, args: { op: 'start', attemptId: '../x' } as never }, ctx)).rejects.toThrow()
    await expect(open.svc.handle('thread.trial', { caller, args: { ...start, seat: { provider: 'nope', model: 'm', reasoning: 'high' } } as never }, ctx)).rejects.toThrow()
    expect(closed.served.map((s) => (s.args as { op: string }).op)).toEqual(['stop'])
    expect(managed.served).toEqual([])
    expect(open.served).toEqual([])
  })

  it('answers nothing on a computer with no runner wired', async () => {
    const { svc } = service()
    await expect(svc.handle('thread.trial', { caller, args: start as never }, ctx)).rejects.toThrow(/runs no model test for another/)
  })
})
