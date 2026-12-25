import { jobLinkReaders } from './links/rows'
import { encodeAgentId } from '@shared/contract-crosshost'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { Capability } from '@shared/capabilities'
import { CrossHostSettledSchema, START_ONCE, ThreadSpawnArgsSchema, ThreadStartArgsSchema, workAskArgs, type CrossHostCallParams, type CrossHostPeerMethod } from '@shared/contract-crosshost'
import type { MacBridgePolicy } from '@shared/contract-macbridge'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { ClientRequestSchema } from '@shared/contract'
import { DEFAULT_THREAD_DEFAULTS } from '@shared/defaults'
import { filesPaneOf, handled, mailPaneOf, NOT_HANDLED, WORK_SETTING_KEY, type WorkScope } from '@shared/work'
import { appLinkedWorkspaces, appStartThread, appToolsMcp, hasLinks, linkedWorkspacesNow, setAppCrossHost, setAppToolsRegistry } from '../apptools'
import { CrossHostAgents } from '../crossHostAgents'
import { openDb, Store } from '../db'
import type { DriverCtx, DriverHandle } from '../drivers/types'
import { cancelMirrors } from '../mirror'
import { farWorkHomeOf, orchSpawnAgent, scopeFactsOf, setBatchOwnerLookup, setCrossHostAgents, setOrchestrationRegistry } from '../orchestration'
import { lifeosSeamsFor } from './lifeos/ctx'
import { memoryDeviceToken } from './lifeos/deviceToken'
import { FakeOutboxLifeos } from './outbox/rig'
import { outbox } from './outbox'
import { outboxHostOf } from './outbox/ctx'
import { PeerRefusal, type LinkRequest } from '../remote/peerCalls'
import { CrossHostThreads, STARTING_KEY } from '../remote/crossHostThreads'
import type { HostTransport } from '../remote/hostLinks'
import { SessionRegistry } from '../sessions'
import { startWork, type Work } from './ctx'
import { loadWorkModules, WORK_MODULES, type ToolCtx, type WorkModule } from './modules'
import { moveRefusal, peerCaps, servePeerWork, hostReadOf } from './peer'
import { WORK_PREAMBLE_HEADING } from './preamble'
import { checkLinked, LINK_WAIT, reachConfirmed, setLinkSource, WORK_OFF, workspaceOfSession } from './scope'
import { addLink, allLinks, dropLink, ensureLinksRows } from './links/store'
import { codeHostsOf, links, pullLinks, setLink, tellCodeHost } from './links'
import { LOST_JOB, unaskedWords } from './links/rule'
import { OpLost } from './files/write'
import { loadClaudeSdk } from '../claudeSdk'

// The in-process servers build from the SDK a Claude start loads (claudeSdk.ts).
beforeAll(() => loadClaudeSdk())

/**
 * Work across two hosts, each a real registry on its own database, joined by
 * a link that carries the thread.* calls as the app's does. A Work thread on
 * the box starts a thread on the Mac and it is a Work thread there, or the
 * start is refused: by a Mac with Work off, with no workspace for the job,
 * and by a Mac from before Work. A Work tool reaches the same module on the
 * Mac through `ctx.peer`, under the workspace's setting and the Mac's bridge
 * policy. A move is refused unless the other host says it keeps the thread.
 */

const sent = new Map<string, string[]>()
vi.mock('../drivers', () => {
  const fake = (id: string) => ({
    id,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => ({
      confirmsSteers: true,
      send: async (text: string) => {
        sent.set(ctx.session.id, [...(sent.get(ctx.session.id) ?? []), text])
        ctx.emit({ type: 'status', status: 'running' })
      },
      interrupt: () => {},
      alive: () => true,
      dispose: async () => {}
    })
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex') } }
})

const BOX = `env_${'b'.repeat(22)}`
const MAC = `env_${'m'.repeat(22)}`

interface Host {
  id: string
  dir: string
  db: ReturnType<typeof openDb>
  store: Store
  registry: SessionRegistry
  threads: CrossHostThreads
  work: Work
  /** This host's bridge policy for a caller. */
  policy: MacBridgePolicy
  /** How this host answers thread.start: its own handler, or a build from before Work. */
  old: boolean
  /** This host's cross-host service over a registry (a restart makes a new one, `reboot`). */
  threadsOver: (registry: SessionRegistry, store?: Store) => CrossHostThreads
}
const hosts = new Map<string, Host>()
let root: string

/** The schema a build from before Work reads thread.start with: a message is required, and `work` is a key it does not know. */
const OldThreadStartArgs = z.object({ threadType: z.string(), provider: z.string(), firstMessage: z.string().min(1).max(200_000), cwd: z.string(), title: z.string().optional(), model: z.string().optional(), reasoning: z.string().optional() })

/** The schema a build from before Work reads thread.spawn with: a task is required, and `work` is a key it does not know. */
const OldThreadSpawnArgs = z.object({ provider: z.string(), model: z.string(), task: z.string().min(1).max(200_000), cwd: z.string(), title: z.string() })

/** The next answer of a call `when` picks is lost on the way back, as `err` says (a dropped link, a deadline). */
const lose: { when: ((method: string, params: CrossHostCallParams) => boolean) | null; err: () => Error } = { when: null, err: () => new Error('lost') }
/** The next call `when` picks is lost before it reaches the far host (the link drops as it goes). */
const dropBefore: { when: ((method: string, params: CrossHostCallParams) => boolean) | null } = { when: null }
/** The next call `when` picks waits before it reaches the far host, until `until` settles (`held` says it is waiting). */
const holdCall: { when: ((method: string, params: CrossHostCallParams) => boolean) | null; until: Promise<void> | null; held: boolean } = { when: null, until: null, held: false }

const linkFrom = (from: string): HostTransport => ({
  reachable: () => [...hosts.keys()].filter((id) => id !== from).map((id) => ({ id, via: 'registered' as const })),
  via: (id) => (hosts.has(id) && id !== from ? 'registered' : null),
  refusal: (id) => (hosts.has(id) && id !== from ? null : `host offline: ${id} has no live link to this host`),
  // A build from before idempotent starts does not offer them.
  offers: (id, what) => hosts.has(id) && id !== from && (what !== START_ONCE || !hosts.get(id)!.old),
  async call<T>(id: string, method: string, params: unknown): Promise<T> {
    const far = hosts.get(id)!
    // over the wire: what arrives is what JSON carried
    const wire = JSON.parse(JSON.stringify(params)) as CrossHostCallParams
    if (dropBefore.when?.(method, wire)) {
      dropBefore.when = null
      throw new Error('the link dropped before the call reached the host')
    }
    // A build from before tombstones archives only a thread it has: another id is refused (its `own`).
    if (far.old && method === 'thread.archive' && !far.registry.get((wire.args as { sessionId: string }).sessionId))
      throw new PeerRefusal(`unknown session: ${(wire.args as { sessionId: string }).sessionId}`)
    if (holdCall.when?.(method, wire)) {
      holdCall.when = null
      holdCall.held = true
      await holdCall.until
    }
    if (far.old && method === 'thread.spawn') {
      const args = OldThreadSpawnArgs.parse(wire.args)
      const child = await far.registry.startWith({ provider: 'claude', cwd: far.dir, parentId: wire.caller.sessionId }, args.task)
      return { sessionId: child.id, title: child.title, cwd: child.cwd, projectId: null } as T
    }
    if (far.old && method === 'thread.start') {
      // A bad argument is a reply from the old host, not a lost reply.
      const parsed = OldThreadStartArgs.safeParse(wire.args)
      if (!parsed.success) throw new PeerRefusal(parsed.error.message)
      const args = parsed.data
      const thread = await far.registry.startWith({ threadType: 'chat', provider: 'claude', cwd: far.dir, workspaceId: null, startedBy: wire.caller.sessionId }, args.firstMessage)
      if (lose.when?.(method, wire)) {
        lose.when = null
        throw lose.err()
      }
      return { sessionId: thread.id, title: thread.title, cwd: thread.cwd, projectId: null } as T
    }
    // A refusal the far host answers comes back as one, as on both real transports (peerCalls.ts PeerRefusal).
    const answer = (await far.threads.handle(method as CrossHostPeerMethod, wire, { from, deadlineAt: Date.now() + 60_000 }).catch((err: unknown) => {
      throw new PeerRefusal(err instanceof Error ? err.message : String(err))
    })) as T
    if (lose.when?.(method, wire)) {
      lose.when = null
      throw lose.err()
    }
    return answer
  }
})

function makeHost(id: string, modules: WorkModule[], opts: { work?: boolean; old?: boolean; report?: LinkRequest; deliver?: boolean; trusted?: boolean } = {}): Host {
  const dir = join(root, id === BOX ? 'box' : 'mac')
  mkdirSync(dir, { recursive: true })
  const db = openDb(join(dir, 'app.db'))
  const store = new Store(db)
  store.setSetting('workspace.root', dir)
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: opts.work !== false }))
  const registry = new SessionRegistry(store)
  const threadsOver = (registry: SessionRegistry, over: Store = store): CrossHostThreads =>
    new CrossHostThreads({
      environmentId: id,
      store: over,
      registry,
      environments: () => [...hosts.keys()].filter((e) => e !== id).map((e) => ({ id: e, name: e === BOX ? 'The box' : 'The Mac' })),
      selfName: () => (id === BOX ? 'The box' : 'The Mac'),
      link: () => opts.report ?? null,
      ...(opts.trusted ? { trustWorkStarter: (from: string) => from === BOX } : {}),
      // Exercise the current host's offers even when a test drops a report reply.
      ...(opts.report ? { links: {
        ...linkFrom(id),
        call: <T>(_host: string, method: string, params: unknown) => opts.report!(method, params) as Promise<T>
      } } : {}),
      attachmentDirs: () => [],
      pathMap: () => ({ roots: {}, prefixes: {} }),
      workRoot: () => dir,
      log: () => {}
    })
  const threads = threadsOver(registry)
  const host: Host = { id, dir, db, store, registry, threads, threadsOver, work: null as never, policy: 'read+run', old: opts.old === true }
  const agents = new CrossHostAgents({ environmentId: id, store, sessions: opts.deliver ? registry : { get: (sid) => registry.get(sid), repoProjectOf: (s) => registry.repoProjectOf(s), append: () => {}, deliverAgentReport: () => {} }, links: linkFrom(id), macPeerOf: () => null, workRoot: () => dir, workHomeOf: (s) => farWorkHomeOf(scopeFactsOf(registry), s),
    workspaceOf: s => {
      const row = workspaceOfSession(scopeFactsOf(registry), s)
      return row ? { id: row.id, linkId: row.linkId ?? null } : null
    }, log: () => {} })
  host.work = startWork(
    {
      db,
      store,
      registry,
      environmentId: id,
      dataDir: dir,
      crossHostThreads: threads,
      crossHostAgents: agents,
      macBridge: { policyOf: () => host.policy } as never,
      // the Work part builds its own transport from these two; here every other host has registered
      peerCalls: {
        onRegister: () => () => {},
        onDrop: () => () => {},
        online: (env: string) => hosts.has(env) && env !== id,
        registeredIds: () => [...hosts.keys()].filter((e) => e !== id),
        info: (env: string) => (hosts.has(env) && env !== id ? { name: `registered ${env}` } : null),
        call: (env: string, method: string, params: unknown) => linkFrom(id).call(env, method, params, 60_000)
      } as never,
      log: () => {}
    },
    modules
  )
  ;(host as Host & { agents: CrossHostAgents }).agents = agents
  hosts.set(id, host)
  return host
}
const agentsOf = (host: Host): CrossHostAgents => (host as Host & { agents: CrossHostAgents }).agents
/** The thread a batch start made on a host: its host answers at once and places it after (round 34), so it is waited for. */
const madeOn = async (host: Host, startedBy: string): Promise<SessionMeta> => {
  await vi.waitFor(() => expect(host.registry.list().some((x) => x.startedBy === startedBy)).toBe(true))
  return host.registry.list().find((x) => x.startedBy === startedBy)!
}
/** The host stops and starts again on its own database: a new registry, booted as the app boots it, and a new
 *  cross-host service over it that places the starts it kept (index.ts calls `resumeStarts` once the host is up). */
const reboot = async (host: Host, before?: (registry: SessionRegistry) => void, closed = false): Promise<void> => {
  if (!closed) {
    host.threads.close()
    await host.registry.close()
  }
  host.registry = new SessionRegistry(host.store)
  before?.(host.registry)
  host.registry.resetStaleStatuses()
  host.threads = host.threadsOver(host.registry, host.store)
  host.threads.resumeStarts()
  // The scheduler holds every start until the boot resume is done, then runs a pass (index.ts `holdUntil`).
  host.registry.scheduler.holdUntil(Promise.resolve())
}
/** The first messages a thread's log holds. */
const briefsOf = (host: Host, id: string): number => host.registry.eventsAfter(id, 0).filter((r) => r.event.type === 'user-text').length
/** A box master in a code project, and a current Mac its batch starts on. */
const batchOnMac = async () => {
  const box = makeHost(BOX, [])
  const mac = makeHost(MAC, [])
  actAs(box)
  const { id: projectId } = await box.registry.createProject((await box.registry.createWorkspace(box.dir)).id, 'main', 'local')
  const master = await box.registry.startWith({ threadType: 'chat', projectId, master: true }, 'run the batch')
  const startOnMac = async (title: string, firstMessage: string): Promise<{ threadId: string; childId: string; pending?: string }> => {
    const r = await appStartThread(box.registry, box.registry.get(master.id)!, { threadType: 'implementation', provider: 'claude', title, firstMessage, environmentId: MAC })
    if (typeof r === 'string') throw new Error(r)
    return { threadId: r.threadId, childId: r.threadId.slice(r.threadId.lastIndexOf(':') + 1), ...(r.pending ? { pending: r.pending } : {}) }
  }
  return { box, mac, master, agents: agentsOf(box), startOnMac }
}
/** The Mac's placement of the next start waits until the cell lets it go. */
const holdPlacement = (host: Host): (() => void) => {
  let go!: () => void
  const placing = new Promise<void>((r) => (go = r))
  const it = host.threads as unknown as { place: (...a: unknown[]) => Promise<unknown> }
  const real = it.place.bind(host.threads)
  it.place = async (...a: unknown[]) => {
    await placing
    return real(...a)
  }
  return go
}
/** The kept starts a host holds on disk. */
const keptStarts = (host: Host): string | null => host.store.getSetting(STARTING_KEY)
const settleHosts = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 10))
}
const workWorkspace = async (host: Host, name: string, sector: string | null = name): Promise<string> => {
  const path = join(host.dir, 'Work', name)
  mkdirSync(path, { recursive: true })
  return (await host.registry.createWorkspace(path, name, { kind: 'work', sector })).id
}
/** The app's tools on the box: apptools and orchestration read these module-level handles. */
const actAs = (host: Host): void => {
  setOrchestrationRegistry(host.registry)
  setAppCrossHost(agentsOf(host))
  setCrossHostAgents(agentsOf(host))
}

/** A pillar on both hosts: a method the far host answers, and a tool that reaches it through ctx.peer. */
const seen: { host: string; method: string; by: unknown; params: unknown }[] = []
const office: WorkModule = {
  id: 'office',
  ensure() {},
  async handle(req, ctx, by) {
    const method = req.method as string
    if (method === 'work.office.elsewhere') return NOT_HANDLED
    seen.push({ host: ctx.host, method, by, params: (req as { params?: unknown }).params })
    // The far writer's unknown outcome, as a lost VM reply leaves it there (Sol R14-S1).
    if ((req as { params?: { range?: string } }).params?.range === 'lost') throw new OpLost('The Windows VM is unreachable: the link dropped. Try again: the same change is asked of it once.')
    return handled({ wrote: (req as { params?: { range?: string } }).params?.range ?? null, on: ctx.host })
  },
  tools: (_scope: WorkScope) => [
    {
      name: 'office_range_write',
      description: 'Write a range through Excel on the Mac',
      input: z.object({ range: z.string(), verb: z.string().optional() }),
      readOnly: false,
      run: async (args, ctx: ToolCtx) => {
        const a = args as { range: string; verb?: string }
        const answer = await ctx.peer(MAC).call('office', a.verb ?? 'rangeWrite', { range: a.range })
        return { content: [{ type: 'text', text: JSON.stringify(answer) }] }
      }
    }
  ]
}
/** The far host's reading of a peer call's method: this test's pillar has no contract rows, so it brings its own. */
const CAPS: Record<string, Capability | 'local'> = { 'work.office.rangeWrite': 'operate', 'work.office.rangeRead': 'read', 'work.office.send': 'approve', 'work.office.signIn': 'local', 'work.office.elsewhere': 'read' }
const serveOn = (host: Host): void =>
  host.threads.serveWork((from, call) => servePeerWork({ ctx: host.work.ctx, modules: [office], policyOf: () => host.policy, capabilityOf: (m) => CAPS[m], parse: (method, params) => ({ id: 'peer', method, params }) as never }, from, call))

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-work-hosts-'))
  sent.clear()
  seen.length = 0
})
afterEach(async () => {
  lose.when = null
  dropBefore.when = null
  holdCall.when = null
  holdCall.held = false
  setAppCrossHost(null)
  setCrossHostAgents(null)
  cancelMirrors()
  for (const host of hosts.values()) {
    host.work.close()
    host.threads.close()
    await host.registry.close()
    host.db.close()
  }
  hosts.clear()
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
})

describe('a Work thread starts a thread on another host', () => {
  const start = (box: Host, caller: SessionMeta, over: Record<string, unknown> = {}) =>
    appStartThread(box.registry, box.registry.get(caller.id)!, { threadType: 'chat', provider: 'claude', firstMessage: 'draft the reply to Dana', environmentId: MAC, ...over } as never)

  it('it is a Work thread there, of that host\'s own workspace for the job, with the Work preamble', async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [])
    actAs(box)
    const purdueBox = await workWorkspace(box, 'purdue')
    const purdueMac = await workWorkspace(mac, 'Purdue on the Mac', 'purdue')
    await workWorkspace(mac, 'cosmic')
    const caller = await box.registry.startWith({ threadType: 'chat', workspaceId: purdueBox }, 'go')
    const started = (await start(box, caller)) as { threadId: string; host: string }
    expect(started.host).toBe(MAC)
    const far = await madeOn(mac, caller.id)
    expect(started.threadId).toBe(`${MAC}:${far.id}`)
    expect(far).toMatchObject({ scope: 'work', workspaceId: purdueMac, threadType: 'chat', projectId: null })
    await vi.waitFor(() => expect(sent.get(far.id)?.[0]).toContain(WORK_PREAMBLE_HEADING))
    expect(sent.get(far.id)?.[0]).toContain("Another of the owner's threads started this one")
    expect(sent.get(far.id)?.[0]).toContain('draft the reply to Dana')
    expect(sent.get(far.id)?.[0]).toContain('This workspace is Purdue on the Mac (purdue).')
    // a project the box names does not move it out of the job
    const { id: projectId } = await box.registry.createProject(purdueBox, 'esports', 'local')
    await start(box, caller, { projectId })
    expect(mac.registry.list().filter((s) => s.startedBy === caller.id).every((s) => s.scope === 'work' && s.workspaceId === purdueMac)).toBe(true)
  })

  it('a Work Chat starts a Work Chat there', async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [])
    actAs(box)
    const caller = await box.registry.startWith({ scope: 'work', threadType: 'chat', workspaceId: null }, 'go')
    await start(box, caller)
    expect(mac.registry.list()[0]).toMatchObject({ scope: 'work', workspaceId: null, startedBy: caller.id })
  })

  it('refused, with nothing started, by a host with Work off and with no workspace for the job', async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [])
    actAs(box)
    const purdueBox = await workWorkspace(box, 'purdue')
    const caller = await box.registry.startWith({ threadType: 'chat', workspaceId: purdueBox }, 'go')
    expect(await start(box, caller)).toMatch(/^refused: that host did not take the thread as a thread of this job \(this computer has no workspace for purdue\)/)
    await workWorkspace(mac, 'purdue')
    mac.store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: false }))
    expect(await start(box, caller)).toMatch(new RegExp(`\\(${WORK_OFF}\\)`))
    expect(mac.registry.list()).toEqual([])
  })

  it('an existing far Work child keeps its grant until a message from the parent after repo_open', async ({ onTestFinished }) => {
    onTestFinished(() => { lifeosSeamsFor.current = null })
    lifeosSeamsFor.current = { tokens: memoryDeviceToken() }
    const lifeos = new FakeOutboxLifeos()
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [outbox], { work: false, trusted: true })
    mac.work.ctx.lifeos = {
      connected: () => true, owner: () => lifeos, jwt: async () => 'fixture',
      subscribe: (fn, args, on) => {
        const watcher = { fn, args: (args ?? {}) as Record<string, unknown>, on: on as (value: unknown) => void }
        lifeos.watchers.push(watcher)
        return () => { lifeos.watchers.splice(lifeos.watchers.indexOf(watcher), 1) }
      }
    }
    mac.work.settings.set({ enabled: true })
    lifeos.fire()
    actAs(box)
    const job = await workWorkspace(box, 'purdue')
    const workspaceId = await workWorkspace(mac, 'purdue')
    const me = await box.registry.startWith({ threadType: 'chat', workspaceId: job }, 'go')
    const { threadId } = await start(box, me) as { threadId: string }
    const child = await madeOn(mac, me.id)
    expect(child.farStarter).toBe('clean')
    const host = outboxHostOf(mac.work.ctx)!.outbox
    const draft = () => {
      const id = lifeos.draft({ host: MAC, threadId: child.id, workspaceId })
      lifeos.fire()
      return id
    }
    const first = draft()
    await vi.waitFor(() => expect(host.list().items).toContainEqual(expect.objectContaining({ ref: expect.objectContaining({ id: first }) })))
    await host.grant({ at: 'lifeos', table: 'outbox', id: first }, { recipients: ['dana@purdue.edu'] })
    const released = draft()
    const sentIds = () => lifeos.mutations().filter(c => c.fn === 'compose:send').map(c => c.args.id)
    await vi.waitFor(() => expect(sentIds()).toEqual([released]))
    box.store.openJobRepo(me.id, { linkId: 'live', workspaceId: 'code', projectId: null, sector: 'purdue', target: 'main', base: '/base', cwd: '/private' })
    expect(mac.store.getSession(child.id)?.projectPress).toBeUndefined()
    expect(await agentsOf(box).send(me, threadId, 'please follow up')).toMatch(/^(sent|queued)/)
    expect(mac.store.getSession(child.id)?.projectPress).toBe(true)
    const held = draft()
    await vi.waitFor(() => expect(host.list().items).toContainEqual(expect.objectContaining({
      ref: expect.objectContaining({ id: held }), state: 'held', pressOnly: true
    })))
    expect(sentIds()).toEqual([released])
  })

  it('a host from before Work refuses it: the message is not where that build looks, so it starts no code thread', async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [], { old: true })
    actAs(box)
    const purdueBox = await workWorkspace(box, 'purdue')
    const caller = await box.registry.startWith({ threadType: 'chat', workspaceId: purdueBox }, 'go')
    expect(await start(box, caller)).toMatch(/^refused: that host did not take the thread as a thread of this job/)
    expect(mac.registry.list()).toEqual([])
    // the same old host takes a code thread's start as it always did
    const { id: projectId } = await box.registry.createProject((await box.registry.createWorkspace(box.dir)).id, 'main', 'local')
    const code = await box.registry.startWith({ threadType: 'chat', projectId }, 'go')
    expect(await start(box, code)).toMatchObject({ host: MAC })
    expect(mac.registry.list()).toHaveLength(1)
    expect(mac.registry.list()[0].scope).toBeUndefined()
  })

  it('an unnamed Work spawn at home never waits for a placement or a LifeOS fact', async () => {
    const box = makeHost(BOX, [])
    actAs(box)
    const place = vi.spyOn(agentsOf(box), 'placeJob').mockRejectedValue(new Error('reconnecting'))
    const workspaceId = await workWorkspace(box, 'purdue')
    const caller = await box.registry.startWith({ threadType: 'chat', workspaceId }, 'go')
    const args = { task: 'tally', model: 'claude-opus-5-5', provider: 'claude' as const }
    await orchSpawnAgent(box.registry.get(caller.id)!, args)
    expect(place).not.toHaveBeenCalled()
    expect(box.registry.list().find(s => s.parentId === caller.id)).toMatchObject({ workspaceId, scope: 'work' })
    expect(await orchSpawnAgent(box.registry.get(caller.id)!, { ...args, needs: ['work'] })).toContain('reconnecting')
  })

  it("spawn_agent with a host makes the child a Work thread of that host's own workspace for the job, its parent the caller", async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [])
    const macPurdue = await workWorkspace(mac, 'Purdue RecWell', 'purdue')
    actAs(box)
    const caller = await box.registry.startWith({ threadType: 'chat', workspaceId: await workWorkspace(box, 'purdue') }, 'go')
    const handle = vi.spyOn(mac.threads, 'handle')
    const answer = JSON.parse(await orchSpawnAgent(box.registry.get(caller.id)!, { task: 'tally the budget on the mac', model: 'claude-opus-5-5', provider: 'claude', agentType: 'implementer', environmentId: MAC }))
    expect(answer).toMatchObject({ host: MAC })
    const [, wire, ctx] = handle.mock.calls.find(([method]) => method === 'thread.spawn')!
    await expect(mac.threads.handle('thread.spawn', { ...wire, caller: { ...wire.caller, fenced: false } }, ctx)).rejects.toThrow('only a job')
    expect(mac.registry.list()).toHaveLength(1)
    const [child] = mac.registry.list()
    expect(child).toMatchObject({ scope: 'work', workspaceId: macPurdue, parentId: caller.id, projectId: null, cwd: join(mac.dir, 'Work', 'Purdue RecWell') })
    // its first message opens with the Work preamble a child gets: the task is the owner's work passed on
    await vi.waitFor(() => expect(sent.get(child.id)?.[0]).toBeDefined())
    expect(sent.get(child.id)?.[0]).toContain(WORK_PREAMBLE_HEADING)
    expect(sent.get(child.id)?.[0]).toContain("Another of the owner's threads started this one")
    expect(sent.get(child.id)?.[0]).toContain('This workspace is Purdue RecWell (purdue).')
    expect(sent.get(child.id)?.[0]).toContain('tally the budget on the mac')
  })

  it("a Work spawn is refused by a host with no workspace for the job, with Work off, or from before Work, and nothing starts there", async () => {
    for (const kind of ['no workspace', 'work off', 'old'] as const) {
      const box = makeHost(BOX, [])
      const mac = makeHost(MAC, [], { old: kind === 'old' })
      // with Work off the workspace is there and still nothing starts; the others have none or cannot say
      if (kind === 'work off') {
        await workWorkspace(mac, 'purdue')
        mac.store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: false }))
      }
      actAs(box)
      const caller = await box.registry.startWith({ threadType: 'chat', workspaceId: await workWorkspace(box, 'purdue') }, 'go')
      expect(await orchSpawnAgent(box.registry.get(caller.id)!, { task: 'on the mac', model: 'claude-opus-5-5', provider: 'claude', environmentId: MAC })).toMatch(/^refused: /)
      expect(mac.registry.list()).toEqual([])
      for (const host of hosts.values()) {
        host.work.close()
        host.threads.close()
        await host.registry.close()
        host.db.close()
      }
      hosts.clear()
    }
  })

  it('a Work thread starts there only as a Work start and adopts nothing from there, whoever reaches the calls', async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [])
    actAs(box)
    const caller = await box.registry.startWith({ threadType: 'chat', workspaceId: await workWorkspace(box, 'purdue') }, 'go')
    await expect(agentsOf(box).startThread(box.registry.get(caller.id)!, MAC, { threadType: 'chat', provider: 'claude', firstMessage: 'as a code thread', cwd: '/' })).rejects.toThrow(/on another computer only in that job/)
    expect((await agentsOf(box).adopt(box.registry.get(caller.id)!, [`${MAC}:abc`])).adopted).toEqual([])
    expect(mac.registry.list()).toEqual([])
  })

  it('a Work thread on a host joins no batch of another host', async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [])
    const work = await mac.registry.create({ threadType: 'chat', workspaceId: await workWorkspace(mac, 'purdue') })
    const caller = { environmentId: BOX, sessionId: 'box-master', title: 'Master', permission: 'auto' as const }
    await expect(mac.threads.handle('thread.adopt', { caller, args: { sessionId: work.id, masterId: 'box-master' } }, { from: BOX, deadlineAt: Date.now() + 1000 })).rejects.toThrow(/it is a job's thread, and a master outside that job takes none/)
    expect(mac.registry.get(work.id)?.masterId ?? null).toBeNull()
    void box
  })
})

function initRepo(codeDir: string): void {
  mkdirSync(codeDir, { recursive: true })
  // a git checkout: a marked thread in its project gets a worktree of it
  const git = (...args: string[]) => execFileSync('git', ['-C', codeDir, '-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { stdio: 'ignore' })
  git('init', '-q', '-b', 'master')
  writeFileSync(join(codeDir, 'README'), 'site\n')
  git('add', '.')
  git('commit', '-q', '-m', 'first')
}

describe('threads across a workspace link, on two hosts', () => {
  /** A job on the box linked to a code workspace on the Mac: the box's row and the Mac's copy. Both hosts read one source here, the rows of both. */
  async function linkedPair() {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [])
    actAs(box)
    const job = await workWorkspace(box, 'purdue')
    const codeDir = join(mac.dir, 'site')
    initRepo(codeDir)
    const code = await mac.registry.createWorkspace(codeDir, 'Site')
    const project = await mac.registry.createProject(code.id, 'main', 'local')
    const row = { workHost: BOX, workWorkspaceId: job, workName: 'purdue', workSector: 'purdue', codeHost: MAC, codeWorkspaceId: code.id, codeLinkId: null, codeName: 'Site' }
    for (const h of [box, mac]) ensureLinksRows(h.db)
    addLink(box.db, row)
    setLinkSource({ host: BOX, rows: () => [...allLinks(box.db), ...allLinks(mac.db)] })
    return { box, mac, job, code, project, row }
  }
  const realHome = process.env.HOME
  beforeEach(() => void (process.env.HOME = root))
  afterEach(() => {
    process.env.HOME = realHome
    setLinkSource({ host: '', rows: () => [] })
  })

  /** The box and the Mac each with a copy of the job's repo, one link id; a thread of the job in the box's copy. */
  async function repoPair(over: { sector?: boolean } = {}) {
    const { box, mac, job, code, project, row } = await linkedPair()
    const dir = join(box.dir, 'site')
    initRepo(dir)
    const here = await box.registry.createWorkspace(dir, 'Site')
    const hereProject = await box.registry.createProject(here.id, 'main', 'local')
    dropLink(box.db, row)
    for (const [h, w, p] of [[box, here, hereProject], [mac, code, project]] as const) {
      h.store.setWorkspaceLink(w.id, 'wl_site')
      h.store.setProjectLink(p.id, 'pl_site')
    }
    addLink(box.db, { ...row, codeHost: BOX, codeWorkspaceId: here.id, codeLinkId: 'wl_site' })
    // the link facts a start sends of its project (index.ts `projectLink`)
    ;(agentsOf(box) as unknown as { deps: { projectLink: (id: string) => unknown } }).deps.projectLink = () =>
      ({ linkId: 'pl_site', workspaceLinkId: 'wl_site', name: 'main', branch: null, mode: 'local', workspacePath: dir, cwd: dir })
    const linkFrom = { host: BOX, workspaceId: job, by: 'thread' as const, ...(over.sector === false ? {} : { projectSector: 'purdue' }) }
    const thread = await box.registry.startWith({ threadType: 'implementation', projectId: hereProject.id }, 'mind the repo', { linkFrom })
    const start = (args: Record<string, unknown> = {}) =>
      appStartThread(box.registry, box.registry.get(thread.id)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'fetch the pictures', environmentId: MAC, ...args } as never)
    return { box, mac, job, code, project, here, hereProject, thread, linkFrom, start }
  }

  it("a thread in a job's repo starts one, and spawns a helper, in the Mac's copy of that repo: marked, in a worktree of its own, whichever kind it is", async () => {
    for (const sector of [true, false]) {
      const { box, mac, job, code, project, thread, start } = await repoPair({ sector })
      const started = (await start()) as { host: string }
      if (typeof started === 'string') throw new Error(started)
      expect(started.host).toBe(MAC)
      const far = await madeOn(mac, thread.id)
      expect(far).toMatchObject({ projectId: project.id, linkFrom: { host: BOX, workspaceId: job, by: 'thread' } })
      expect(far.cwd).not.toBe(code.path)
      await vi.waitFor(() => expect(sent.get(far.id)?.[0]).toContain('fetch the pictures'))
      const [helper] = await agentsOf(box).spawn(box.registry.get(thread.id)!, MAC, [
        { provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', context1m: false, agentType: 'implementer', task: 'look at the screen', title: 'Look', useWorktree: true, preamble: true } as never
      ])
      const child = mac.registry.list().find((s) => s.parentId === thread.id)!
      expect(helper!.agentId).toBe(encodeAgentId(MAC, child.id))
      expect(child).toMatchObject({ projectId: project.id, linkFrom: { host: BOX, workspaceId: job, by: 'thread' } })
      expect(child.cwd).not.toBe(code.path)
      expect(child.cwd).not.toBe(far.cwd)
      expect(agentsOf(box).children(thread.id).map((c) => c.fenced)).toEqual([true, true])
      for (const h of [box, mac]) { h.threads.close(); await h.registry.close(); hosts.delete(h.id); await rm(h.dir, { recursive: true, force: true }) }
    }
  }, 60_000)

  it('the far host asks the home of the job about both repos, and takes nobody else as the starter', async () => {
    const { box, mac, code, here, thread, linkFrom, start } = await repoPair()
    const count = mac.registry.list().length
    const caller = { environmentId: BOX, sessionId: thread.id, title: 't', permission: 'auto' as const, fenced: true, workspace: { id: here.id, linkId: 'wl_site' } }
    const link = { kind: 'code' as const, message: 'go', from: { host: BOX, workspaceId: linkFrom.workspaceId }, workspaceId: code.id, codeLinkId: 'wl_site', starter: { host: BOX, workspaceId: here.id, linkId: 'wl_site' } }
    const ask = (over: { caller?: object; link?: object } = {}, method: 'thread.start' | 'thread.spawn' = 'thread.start') =>
      mac.threads.handle(method, {
        caller: { ...caller, ...over.caller },
        args: method === 'thread.start'
          ? { threadType: 'chat', provider: 'claude', firstMessage: '', cwd: '/', link: { ...link, ...over.link } }
          : { provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', context1m: false, agentType: 'explorer', task: '', title: 'x', useWorktree: false, cwd: '/', link: { ...link, ...over.link } }
      } as never, { from: BOX, deadlineAt: Date.now() + 60_000 })
    for (const method of ['thread.start', 'thread.spawn'] as const) {
      await expect(ask({ caller: { fenced: false } }, method)).rejects.toThrow('names another repo as its own')
      await expect(ask({ caller: { workspace: { id: 'elsewhere' } } }, method)).rejects.toThrow('names another repo as its own')
      // the starter's repo is not one the job's home links, though the target's is
      const stray = { host: BOX, workspaceId: 'stray', linkId: 'wl_stray' }
      await expect(ask({ caller: { workspace: { id: 'stray', linkId: 'wl_stray' } }, link: { starter: stray } }, method)).rejects.toThrow(LOST_JOB)
      // a repo no copy of which is here
      await expect(ask({ link: { workspaceId: 'nope', codeLinkId: 'wl_nope' } }, method)).rejects.toThrow(/^The Mac has no copy of that repo/)
    }
    // by its folder's name where the caller sent the project, never by an id of the caller's
    const project = { linkId: 'pl_x', workspaceLinkId: 'wl_nope', name: 'Alpha', branch: null, mode: 'local', workspacePath: '/srv/client', cwd: '/srv/client' }
    await expect(mac.threads.handle('thread.start', { caller, args: { threadType: 'chat', provider: 'claude', firstMessage: '', cwd: '/', project, link: { ...link, workspaceId: 'nope', codeLinkId: 'wl_nope' } } } as never, { from: BOX, deadlineAt: Date.now() + 60_000 }))
      .rejects.toThrow('no copy of that repo (client)')
    await expect(ask({ link: { starter: undefined } }, 'thread.spawn')).rejects.toThrow(/names no repo/)
    // a link id named beside a repo that is not linked is not that repo's: the caller's own stamp decides
    await expect(ask({ caller: { workspace: { id: 'stray', linkId: null } }, link: { starter: { host: BOX, workspaceId: 'stray', linkId: 'wl_site' } } })).rejects.toThrow(/cannot be confirmed here/)
    // He unlinks at the job's home. This rig reads the Mac's old copy of the link as well, so the first start gets past
    // the near side and the Mac's own ask of the home refuses it; the next is refused here.
    for (const l of allLinks(box.db)) dropLink(box.db, l)
    expect(await start()).toMatch(/is not linked to the calling job/)
    expect(await start()).toBe(LOST_JOB)
    await expect(ask()).rejects.toThrow(/is not linked to the calling job/)
    expect(mac.registry.list()).toHaveLength(count)
    // a build from before linked spawns reads an empty task and refuses it
    expect(OldThreadSpawnArgs.safeParse({ provider: 'claude', model: 'm', task: '', cwd: '/', title: 'x', link }).success).toBe(false)
  })

  it("a plain start into another repo of the job takes the Mac's access for that repo, and one the box carried never more than the Mac's terms", async () => {
    const { box, mac, code, here } = await repoPair()
    mac.registry.setThreadDefaults(code.id, { ...DEFAULT_THREAD_DEFAULTS, permission: 'auto' })
    const ask = (over: object, args: object) => mac.threads.handle('thread.start', {
      caller: { environmentId: BOX, sessionId: 'plain', title: 't', permission: 'edits', ...over },
      args: { threadType: 'chat', provider: 'claude', firstMessage: 'go', cwd: here.path, workRoot: box.dir, ...args }
    } as never, { from: BOX, deadlineAt: Date.now() + 60_000 }) as Promise<{ sessionId: string }>
    const access = async (over: object, args: object) => mac.registry.get((await ask(over, args)).sessionId)!.permission
    expect(await access({}, {})).toBe('edits')
    expect(await access({}, { placeAccess: true })).toBe('auto')
    expect(await access({ carried: true }, { placeAccess: true })).toBe('edits')
  })

  it('a start the box carried and this computer kept over a restart is asked of the home by the link that carried it', async () => {
    const { mac, code, here, thread } = await repoPair()
    const asked = vi.fn(async () => null)
    mac.threads.serveStandIns(vi.fn(), asked)
    const starter = { host: BOX, workspaceId: here.id, linkId: 'wl_site' }
    mac.store.setSetting(STARTING_KEY, JSON.stringify({ kept1: {
      at: Date.now(), from: 'env_carrier',
      caller: { environmentId: BOX, sessionId: thread.id, title: 't', permission: 'edits', fenced: true, workspace: { id: here.id, linkId: 'wl_site' } },
      args: { threadType: 'chat', provider: 'claude', firstMessage: '', cwd: '/', childId: 'kept1', link: { kind: 'code', message: 'go', from: { host: BOX, workspaceId: 'job' }, workspaceId: code.id, codeLinkId: 'wl_site', starter, standIn: { sector: 'purdue' } } }
    } }))
    mac.threads.resumeStarts()
    await vi.waitFor(() => expect(asked).toHaveBeenCalledWith({ sector: 'purdue' }, 'env_carrier', expect.objectContaining({ workspaceId: code.id }), undefined))
  })

  it('a far start whose job did not come says so to its starter: in the answer, and once more to nobody', async () => {
    const { box, mac, code, thread, start } = await repoPair()
    const told = vi.fn()
    ;(agentsOf(box) as unknown as { deps: { sessions: { whisper: unknown } } }).deps.sessions.whisper = told
    mac.registry.projectSites = { birth: async () => { throw new Error('LifeOS is not connected\n on this computer yet.') }, confirm: async () => undefined } as never
    const words = "this thread has the repo's tools but not the job's yet: The Mac could not answer for the job just now (LifeOS is not connected on this computer yet.). They come at a later turn, once it can."
    expect(await start()).toMatchObject({ host: MAC, job: words })
    expect((await madeOn(mac, thread.id)).linkFrom).not.toHaveProperty('projectSector')
    const [helper] = await agentsOf(box).spawn(box.registry.get(thread.id)!, MAC, [
      { provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', context1m: false, agentType: 'implementer', task: 'look', title: 'Look', useWorktree: true, preamble: true } as never
    ])
    expect(helper).toMatchObject({ job: words })
    // Both keep what they wait for, whichever of the two made them.
    expect(mac.registry.lateJobIds().map((id) => mac.registry.lateJobOf(id))).toEqual([
      { sector: 'purdue', why: 'LifeOS is not connected on this computer yet.' }, { sector: 'purdue', why: 'LifeOS is not connected on this computer yet.' }
    ])
    // a computer that can run the job says nothing
    const standIn = await workWorkspace(mac, 'purdue')
    mac.registry.projectSites = { birth: async () => ({ code, from: { host: MAC, workspaceId: standIn }, links: [{ ...allLinks(box.db)[0]!, workHost: MAC, workWorkspaceId: standIn }] }), confirm: async () => undefined } as never
    mac.registry.checkStandIn = async () => {}
    expect(await start()).not.toHaveProperty('job')
    expect(told).not.toHaveBeenCalled()
  }, 30_000)

  it("a plain thread's start and helper there ask that computer for the repo's job, and say so while its home cannot be asked", async () => {
    const { box, mac, code, project, hereProject } = await repoPair()
    ;(mac.threads as unknown as { place: () => Promise<unknown> }).place = async () => ({ cwd: code.path, projectId: project.id })
    const mine = await box.registry.startWith({ threadType: 'implementation', projectId: hereProject.id }, 'mind the repo')
    ;(agentsOf(box) as unknown as { deps: { projectLink: (id: string) => unknown } }).deps.projectLink = (id) => box.registry.projectLinkFacts(id)
    const asked = vi.fn(async () => ({ job: 'Purdue', why: 'Cannot reach this job on the box.' }) as { job: string; why: string } | null)
    mac.registry.plainJobHere = asked
    const start = () => appStartThread(box.registry, box.registry.get(mine.id)!, { threadType: 'chat', provider: 'claude', title: 'Look', firstMessage: 'look', environmentId: MAC })
    const words = "this repo is linked to Purdue, but the job's tools do not work in this thread yet: The Mac could not ask the computer that keeps the job (Cannot reach this job on the box.). They come at a later turn, once it can."
    expect(await start()).toMatchObject({ host: MAC, job: words })
    // a withheld job's home is named to nobody: the ask says only that the start came from elsewhere
    expect(asked).toHaveBeenCalledWith(code.id, { jobHome: null })
    const [helper] = await agentsOf(box).spawn(box.registry.get(mine.id)!, MAC, [
      { provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', context1m: false, agentType: 'implementer', task: 'look', title: 'Look', useWorktree: false, preamble: true } as never
    ])
    expect(helper).toMatchObject({ job: words })
    // a thread he started in the repo itself, in no project, sends the repo's own, so that computer finds its copy
    const loose = await box.registry.startWith({ threadType: 'implementation', workspaceId: hereProject.workspaceId }, 'mind the repo')
    const sentProject = vi.fn((id: string) => box.registry.projectLinkFacts(id))
    ;(agentsOf(box) as unknown as { deps: { projectLink: unknown } }).deps.projectLink = sentProject
    await appStartThread(box.registry, box.registry.get(loose.id)!, { threadType: 'chat', provider: 'claude', title: 'Look', firstMessage: 'look', environmentId: MAC })
    expect(sentProject).toHaveBeenCalledWith(hereProject.id)
    // and so does a helper of it
    sentProject.mockClear()
    await agentsOf(box).spawn(box.registry.get(loose.id)!, MAC, [
      { provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', context1m: false, agentType: 'implementer', task: 'look', title: 'Look', useWorktree: false, preamble: true } as never
    ])
    expect(sentProject).toHaveBeenCalledWith(hereProject.id)
    // a batch's start may be answered before it is placed: its master hears it once, in the answer or with that thread's next state
    const told = vi.fn()
    ;(agentsOf(box) as unknown as { deps: { sessions: { whisper: unknown } } }).deps.sessions.whisper = told
    const master = await box.registry.startWith({ threadType: 'chat', projectId: hereProject.id, master: true }, 'run the batch')
    const got = await appStartThread(box.registry, box.registry.get(master.id)!, { threadType: 'implementation', provider: 'claude', title: 'Fix it', firstMessage: 'fix it', environmentId: MAC }) as { job?: string }
    await madeOn(mac, master.id)
    const heard = () => [...(got.job ? [got.job] : []), ...told.mock.calls.map((c) => c[1] as string)]
    await vi.waitFor(async () => { await agentsOf(box).refreshBatch(master.id); expect(heard()).toEqual([expect.stringContaining('this repo is linked to Purdue')]) })
    await agentsOf(box).refreshBatch(master.id)
    expect(heard()).toHaveLength(1)
    asked.mockResolvedValue(null)
    expect(await start()).not.toHaveProperty('job')
  }, 30_000)

  it("a master's far start is answered before it is placed, so that its job did not come is told once it is", async () => {
    const { box, mac, hereProject, linkFrom } = await repoPair()
    const master = await box.registry.startWith({ threadType: 'chat', projectId: hereProject.id, master: true }, 'run the batch', { linkFrom })
    const told = vi.fn()
    ;(agentsOf(box) as unknown as { deps: { sessions: { whisper: unknown } } }).deps.sessions.whisper = told
    let answer!: () => void
    mac.registry.projectSites = { birth: () => new Promise((_, no) => { answer = () => no(new Error('Cannot reach this job')) }), confirm: async () => undefined } as never
    const got = await appStartThread(box.registry, box.registry.get(master.id)!, { threadType: 'implementation', provider: 'claude', title: 'Fix the form', firstMessage: 'fix it', environmentId: MAC })
    if (typeof got === 'string') throw new Error(got)
    expect(got.starting).toBeTruthy()
    expect(got).not.toHaveProperty('job')
    const read = () => agentsOf(box).refreshBatch(master.id)
    await read()
    expect(told).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(answer).toBeTruthy())
    answer()
    await madeOn(mac, master.id)
    await vi.waitFor(async () => { await read(); expect(told).toHaveBeenCalledTimes(1) })
    expect(told).toHaveBeenCalledWith(master.id, expect.stringMatching(/^"Fix the form" \(.+\): this thread has the repo's tools but not the job's yet: The Mac could not answer for the job just now \(Cannot reach this job\)/))
    await read()
    expect(told).toHaveBeenCalledTimes(1)
  }, 30_000)

  it("a far start carries its job to a Mac that can run it, which holds a stand-in of it; and starts a thread in the job there", async () => {
    const { box, mac, job, code, here, thread, start } = await repoPair()
    const standIn = await workWorkspace(mac, 'purdue')
    mac.db.prepare('UPDATE workspaces SET home=? WHERE id=?').run(BOX, standIn)
    const homeRow = allLinks(box.db)[0]!
    const rows = () => [{ ...homeRow, workHost: MAC, workWorkspaceId: standIn }]
    const birth = vi.fn(async () => ({ code, from: { host: MAC, workspaceId: standIn }, links: rows() }))
    mac.registry.projectSites = { birth, confirm: async () => undefined } as never
    mac.registry.checkStandIn = async () => {}
    const got = await start()
    if (typeof got === 'string') throw new Error(got)
    const far = await madeOn(mac, thread.id)
    expect(birth).toHaveBeenCalledWith({ host: BOX, workspaceId: job }, code.id)
    expect(far.linkFrom).toMatchObject({ host: MAC, workspaceId: standIn, by: 'thread', projectSector: 'purdue' })
    // The job itself on the Mac: no row of the job's id there, so its stand-in by the sector, the repo's link asked first.
    let live = true
    let overlay = false
    mac.registry.withJobLinks = async (_row, run) => { overlay = true; try { return await run() } finally { overlay = false } }
    setLinkSource({ host: BOX, rows: () => (overlay && live ? rows() : allLinks(box.db)) })
    const ensure = vi.fn(async () => mac.registry.listWorkspaces().find((w) => w.id === standIn)!)
    let homeLinks = true
    mac.threads.serveStandIns(ensure, async () => (homeLinks ? { host: BOX, workspaceId: job } : null))
    // His access for the job on the Mac is Supervised, the starter's is full: the place decides, as it does at home.
    box.store.updateSession(thread.id, { permission: 'auto' })
    mac.registry.setThreadDefaults(standIn, { ...DEFAULT_THREAD_DEFAULTS, permission: 'safe' })
    const inJob = await start({ workspaceId: job, threadType: 'chat' })
    if (typeof inJob === 'string') throw new Error(inJob)
    await vi.waitFor(() => expect(mac.registry.list().some((s) => s.scope === 'work' && s.startedBy === thread.id)).toBe(true))
    const work = mac.registry.list().find((s) => s.scope === 'work' && s.startedBy === thread.id)!
    expect(work).toMatchObject({ workspaceId: standIn, permission: 'safe', linkFrom: { host: BOX, workspaceId: here.id, by: 'thread', projectPress: true } })
    // On the Mac that thread finds its job, though the stand-in keeps no links, and the id its home gives the job is its job.
    actAs(mac)
    const copies = allLinks(box.db)
    setLinkSource({ host: MAC, rows: () => (overlay && live ? [...copies, ...rows()] : copies) })
    const there = () => mac.registry.get(far.id)!
    expect(appLinkedWorkspaces(mac.registry, there())).toEqual([])
    expect(hasLinks(mac.registry, there())).toBe(true)
    expect((await linkedWorkspacesNow(mac.registry, there())).map((r) => r.workspaceId)).toContain(standIn)
    for (const named of [standIn, job]) {
      const back = await appStartThread(mac.registry, there(), { threadType: 'chat', provider: 'claude', firstMessage: 'go on', workspaceId: named })
      if (typeof back === 'string') throw new Error(back)
      expect(mac.registry.get(back.threadId)).toMatchObject({ scope: 'work', workspaceId: standIn, startedBy: far.id })
      // so does a thread in the job itself, where it stays at home
      const beside = await appStartThread(mac.registry, mac.registry.get(work.id)!, { threadType: 'chat', provider: 'claude', firstMessage: 'go on', workspaceId: named })
      if (typeof beside === 'string') throw new Error(beside)
      expect(mac.registry.get(beside.threadId)).toMatchObject({ scope: 'work', workspaceId: standIn, startedBy: work.id })
    }
    // another job's id is still another job
    expect(await appStartThread(mac.registry, there(), { threadType: 'chat', provider: 'claude', firstMessage: 'go on', workspaceId: await workWorkspace(mac, 'cosmic') })).toMatch(/^refused: cosmic is another job\./)
    actAs(box)
    setLinkSource({ host: BOX, rows: () => (overlay && live ? rows() : allLinks(box.db)) })
    live = false
    expect(await start({ workspaceId: job, threadType: 'chat' })).toMatch(/is not linked to purdue/)
    // the home says so first: no stand-in is made for a repo it does not link
    homeLinks = false
    ensure.mockClear()
    expect(await start({ workspaceId: job, threadType: 'chat' })).toMatch(/is not linked to purdue/)
    expect(ensure).not.toHaveBeenCalled()
  }, 60_000)

  async function taskPair() {
    const pair = await linkedPair()
    const { box, job, code, project } = pair
    const master = await box.registry.startWith({ threadType: 'chat', workspaceId: job, master: true }, 'Keep this transcript private')
    const query = vi.fn(async () => ({ task: { sector: 'purdue', notes: 'private task notes' } }))
    box.work.ctx.lifeos.owner = () => ({ query }) as never
    const args = {
      threadType: 'implementation', provider: 'claude', firstMessage: 'Fix the form', environmentId: MAC,
      workspaceId: code.id, projectId: project.id, linkedTask: { oneDocket: true, operationId: 'form-1', taskId: 't1' }
    } as const
    const start = (over: Partial<Parameters<typeof appStartThread>[2]> = {}) =>
      appStartThread(box.registry, master, { ...args, ...over })
    return { ...pair, master, start, args, query }
  }

  it('Unify keeps one Mac child, one grant, one report and an unsent reply across both host restarts', async ({ onTestFinished }) => {
    onTestFinished(() => { lifeosSeamsFor.current = null })
    lifeosSeamsFor.current = { tokens: memoryDeviceToken() }
    const lifeos = new FakeOutboxLifeos()
    const query = lifeos.query
    lifeos.query = async <T>(fn: string, args?: Record<string, unknown>): Promise<T> =>
      fn === 'tasks:get' && args?.id === 'form' ? { task: { sector: 'unify' } } as T : query<T>(fn, args)
    const bootBox = () => {
      const box = makeHost(BOX, [links, outbox], { work: false, deliver: true })
      box.work.ctx.lifeos = {
        connected: () => true, owner: () => lifeos, jwt: async () => 'fixture',
        subscribe: (fn, args, on) => {
          const watcher = { fn, args: (args ?? {}) as Record<string, unknown>, on: on as (value: unknown) => void }
          lifeos.watchers.push(watcher)
          return () => { lifeos.watchers.splice(lifeos.watchers.indexOf(watcher), 1) }
        }
      }
      box.work.settings.set({ enabled: true })
      lifeos.fire()
      actAs(box)
      return box
    }
    let box = bootBox()
    // Lose the acknowledgement after the owner has accepted the actual settle.
    // The Mac must recover its owed report from disk, with the same source sequence.
    const report = vi.fn(async (method: string, params?: unknown) => {
      if (method !== 'crossHost.settled') throw new Error(method)
      const answer = agentsOf(box).settled(MAC, CrossHostSettledSchema.parse(params))
      if (report.mock.calls.length === 1) throw new Error('lost acknowledgement')
      return answer
    })
    let mac = makeHost(MAC, [links], { report })
    const useBoxRows = () => setLinkSource({ host: BOX, rows: () => allLinks(box.db) })
    useBoxRows()
    const job = await workWorkspace(box, 'Unify', 'unify')
    const repo = join(mac.dir, 'unify')
    initRepo(repo)
    const code = await mac.registry.createWorkspace(repo, 'Unify')
    const project = await mac.registry.createProject(code.id, 'main', 'local')
    await setLink(box.work.ctx, { workWorkspaceId: job, code: { host: MAC, workspaceId: code.id, name: code.name }, linked: true },
      { kind: 'local', caps: ['read', 'operate', 'approve', 'admin'] })
    const grants = allLinks(box.db)
    expect(grants).toHaveLength(1)
    await vi.waitFor(() => expect(allLinks(mac.db)).toEqual(grants))
    const master = await box.registry.startWith({ threadType: 'chat', workspaceId: job, master: true }, 'Check the Unify form')
    const start = () => appStartThread(box.registry, box.registry.get(master.id)!, {
      provider: 'claude', threadType: 'implementation', firstMessage: 'Fix the form', environmentId: MAC,
      workspaceId: code.id, projectId: project.id, linkedTask: { oneDocket: true, taskId: 'form', operationId: 'unify-1' }
    })
    const delivery = vi.spyOn(box.registry, 'deliverAgentReport')
    lose.when = (method, wire) => method === 'thread.start' && !!(wire.args as { link?: unknown }).link
    const pending = await start()
    expect(pending).toMatchObject({ state: 'pending', master: { host: BOX, sessionId: master.id } })
    const child = await madeOn(mac, master.id)
    const ref = { host: MAC, sessionId: child.id }
    expect(pending).toMatchObject({ child: ref })
    const identity = { id: child.id, masterId: master.id, startedBy: master.id, projectId: project.id,
      linkFrom: { host: BOX, workspaceId: job, by: 'thread' } }
    expect(child).toMatchObject(identity)
    expect(mac.registry.getProject(child.projectId!)?.workspaceId).toBe(code.id)
    await vi.waitFor(() => expect(sent.get(child.id)).toHaveLength(1))
    expect(await start()).toMatchObject({ child: ref, state: 'running' })
    mac.registry.append(child.id, { type: 'assistant-text', text: 'Fixed the Unify form.' } as AgentEvent)
    mac.registry.append(child.id, { type: 'turn-complete' } as AgentEvent)
    mac.registry.append(child.id, { type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(delivery).toHaveBeenCalledTimes(1), { timeout: 3000 })
    const [to, result] = delivery.mock.calls[0]!
    expect(to).toBe(master.id)
    expect(result.text).toContain('Work task form (operation unify-1)')
    expect(result.text).toContain('Fixed the Unify form.')
    expect(result.settleSeq).toEqual(expect.any(Number))
    const receipt = await start()
    if (typeof receipt === 'string' || !receipt.result) throw new Error('Missing linked task result')
    expect(receipt.result).toEqual({ sourceSeq: result.settleSeq, material: 'Fixed the Unify form.' })
    const draft = lifeos.draft({ host: BOX, threadId: master.id, workspaceId: job, sector: 'unify',
      to: ['reply@example.test'], subject: 'Unify', text: receipt.result.material })
    lifeos.fire()
    const checkDraft = () => {
      const host = outboxHostOf(box.work.ctx)!
      expect(host.outbox.list().items).toMatchObject([{ ref: { id: draft }, state: 'held', sessionId: master.id,
        workspaceId: job, payload: { message: { text: 'Fixed the Unify form.' } } }])
      expect(host.store.grants({ all: true })).toEqual([])
      expect(lifeos.mutations()).toEqual([])
    }
    await vi.waitFor(checkDraft)
    for (const host of [mac, box]) {
      host.work.close()
      host.threads.close()
      await host.registry.close()
      host.db.close()
      hosts.delete(host.id)
    }
    box = bootBox()
    const replay = vi.spyOn(box.registry, 'deliverAgentReport')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      mac = makeHost(MAC, [links], { report })
      useBoxRows()
      await vi.advanceTimersByTimeAsync(30_000)
    } finally {
      vi.useRealTimers()
    }
    expect(report).toHaveBeenCalledTimes(2)
    expect(report.mock.calls[1]![1]).toMatchObject({ sessionId: child.id, settleSeq: result.settleSeq })
    expect(replay).not.toHaveBeenCalled()
    expect(await start()).toMatchObject({ child: ref, state: 'settled', result: { sourceSeq: result.settleSeq, material: 'Fixed the Unify form.' } })
    expect(box.registry.list()).toMatchObject([{ id: master.id, workspaceId: job, isMaster: true }])
    expect(mac.registry.list()).toMatchObject([identity])
    expect(mac.registry.getProject(child.projectId!)?.workspaceId).toBe(code.id)
    expect(agentsOf(box).batchChildren(master.id)).toHaveLength(1)
    expect(briefsOf(mac, child.id)).toBe(1)
    expect(sent.get(child.id)).toHaveLength(1)
    expect(allLinks(box.db)).toEqual(grants)
    expect(allLinks(mac.db)).toEqual(grants)
    await vi.waitFor(checkDraft)
  })

  it('asks the home for a stand-in task grant at start, then for every linked read', async () => {
    const { job, master, box, mac, row, code, start } = await taskPair()
    const grant = allLinks(box.db)[0]!
    dropLink(box.db, row)
    box.db.prepare('UPDATE workspaces SET home=? WHERE id=?').run('env_home', job)
    let live = true
    let held = false
    jobLinkReaders.set(box.db, () => held && live ? [grant] : [])
    box.registry.withJobLinks = async (_job, run) => {
      const outer = held
      held = true
      try { return await run() } finally { held = outer }
    }
    agentsOf(box).setStandInJob(() => ({ sector: 'purdue' }), () => undefined)
    const confirm = vi.fn(async (_job: unknown, from: string, target: { workspaceId: string }, id?: string) =>
      live && from === BOX && target.workspaceId === code.id && (!id || id === grant.id)
        ? { host: 'env_home', workspaceId: 'original' } : null)
    mac.threads.serveStandIns(vi.fn(), confirm)
    const result = await start()
    expect(result).toMatchObject({ taskId: 't1', child: { host: MAC } })
    const child = await madeOn(mac, master.id)
    expect(child.linkFrom).toMatchObject({ host: 'env_home', workspaceId: 'original' })
    expect(confirm).toHaveBeenCalledWith({ sector: 'purdue' }, BOX, expect.objectContaining({ workspaceId: code.id }), grant.id)
    await vi.waitFor(() => expect(sent.get(child.id)).toHaveLength(1))
    mac.registry.append(child.id, { type: 'assistant-text', text: 'Home confirmed' } as AgentEvent)
    mac.registry.append(child.id, { type: 'turn-complete' } as AgentEvent)
    mac.registry.append(child.id, { type: 'status', status: 'idle' })
    await expect(start()).resolves.toMatchObject({ state: 'settled', result: { material: 'Home confirmed' } })
    const read = () => agentsOf(box).events(master, encodeAgentId(MAC, child.id))
    expect(JSON.stringify(await read())).toContain('Home confirmed')
    live = false
    expect(JSON.stringify(await read())).not.toContain('Home confirmed')
    expect(await start()).toMatch(/refused/)
    expect(allLinks(box.db)).toEqual([])
  })

  it('links one task child, reads before replay after a lost answer, and returns the source result to the master once', async () => {
    const { box, mac, job, master, start, args, query } = await taskPair()
    const made = vi.spyOn(mac.registry, 'startWith')
    const handle = vi.spyOn(mac.threads, 'handle')
    const linked = vi.spyOn(mac.work.ctx.links, 'link').mockResolvedValue()
    lose.when = (m, p) => m === 'thread.start' && !!(p.args as { link?: unknown }).link
    const pending = await start()
    if (typeof pending === 'string') throw new Error(pending)
    expect(pending).toMatchObject({ operationId: 'form-1', taskId: 't1', state: 'pending', master: { host: BOX, sessionId: master.id } })
    const child = await madeOn(mac, master.id)
    expect(pending.child).toEqual({ host: MAC, sessionId: child.id })
    expect(child).toMatchObject({ masterId: master.id, linkFrom: { host: BOX, workspaceId: job, by: 'thread' }, projectId: args.projectId })
    expect(linked).toHaveBeenCalledWith(expect.objectContaining({ kind: 'task', ref: { at: 'lifeos', table: 'tasks', id: 't1' } }), child.id, expect.any(String))
    const wire = handle.mock.calls.find(([m]) => m === 'thread.start')![1]
    expect(ThreadStartArgsSchema.parse(wire.args).link?.kind).toBe('task')
    expect(ClientRequestSchema.parse({ id: 'req', method: 'app.startThread', params: { sessionId: master.id, ...args } })).toMatchObject({ params: args })
    expect(JSON.stringify(wire)).not.toMatch(/private|workRoot|\/tmp\//)
    expect(query).toHaveBeenCalledWith('tasks:get', { id: 't1' })
    await agentsOf(box).refreshBatch(master.id)
    await vi.waitFor(() => expect(sent.get(child.id)).toHaveLength(1))
    expect(await start()).toMatchObject({ child: pending.child, state: 'running' })
    expect(handle.mock.calls.filter(([m]) => m === 'thread.start')).toHaveLength(1)
    expect(made).toHaveBeenCalledTimes(1)
    mac.registry.append(child.id, { type: 'assistant-text', text: 'Fixed' } as AgentEvent)
    mac.registry.append(child.id, { type: 'turn-complete' } as AgentEvent)
    mac.registry.append(child.id, { type: 'status', status: 'idle' })
    expect(await start()).toMatchObject({ state: 'settled', child: pending.child, result: { material: 'Fixed', sourceSeq: expect.any(Number) } })
    await expect(mac.threads.handle('thread.start', { ...wire, args: { ...wire.args, title: 'changed' } } as never,
      { from: BOX, deadlineAt: Date.now() + 10_000 })).rejects.toThrow(/different request/)
    expect(await start({ firstMessage: 'different' })).toMatch(/different request/)
    expect(await start({ linkedTask: { ...args.linkedTask, taskId: 'other' } })).toMatch(/different request/)
    expect(await start({ title: 'other' })).toMatch(/different request/)
    const messages: string[] = []
    const report = { from: MAC, sessionId: child.id, parentSessionId: master.id, status: 'idle', title: 'Form', reply: 'Fixed', pending: null, settleSeq: 31 }
    const receiver = () => new CrossHostAgents({
      environmentId: BOX, store: box.store, links: linkFrom(BOX), macPeerOf: () => null, workRoot: () => box.dir,
      sessions: { get: (id) => box.registry.get(id), append: () => {}, deliverAgentReport: (id, r) => {
        expect(id).toBe(master.id)
        messages.push(r.text)
      } }
    })
    receiver().settled(MAC, report)
    receiver().settled(MAC, report)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('Work task t1')
    expect(messages[0]).toContain('material from another thread')
    expect(messages[0]).toContain('Fixed')
    receiver().settled(MAC, { ...report, settleSeq: 32 })
    expect(messages).toHaveLength(2)
    dropLink(box.db, { workHost: BOX, workWorkspaceId: job, codeHost: MAC, codeWorkspaceId: args.workspaceId, codeLinkId: null })
    receiver().settled(MAC, { ...report, settleSeq: 33 })
    expect(messages[2]).not.toMatch(/Form|Fixed/)
    expect(await start()).toMatch(/refused/)
  })

  it('retries a dropped task start only under its original ID, even after the master reconnects', async () => {
    const { box, mac, master, start } = await taskPair()
    dropBefore.when = (m) => m === 'thread.start'
    const pending = await start()
    expect(pending).toMatchObject({ state: 'pending' })
    mac.old = true
    await agentsOf(box).refreshBatch(master.id)
    expect(mac.registry.list()).toHaveLength(0)
    mac.old = false
    const again = new CrossHostAgents({ environmentId: BOX, store: box.store, sessions: box.registry, links: linkFrom(BOX), macPeerOf: () => null, workRoot: () => box.dir })
    setAppCrossHost(again)
    await Promise.all([start(), again.refreshBatch(master.id)])
    const child = await madeOn(mac, master.id)
    expect(pending).toMatchObject({ child: { host: MAC, sessionId: child.id } })
    await vi.waitFor(() => expect(sent.get(child.id)).toHaveLength(1))
    expect(again.batchChildren(master.id)).toHaveLength(1)
    expect(await start()).toMatchObject({ state: 'running', child: { sessionId: child.id } })
  })

  it('recovers one task brief when its destination restarts before the link service', async () => {
    const { box, mac, master, start } = await taskPair()
    mac.threads.serveLinks(null)
    const first = await start()
    expect(first).toMatchObject({ state: 'starting' })
    expect(mac.registry.list()).toHaveLength(0)
    expect(mac.store.getSetting(STARTING_KEY)).toContain('Fix the form')
    await reboot(mac)
    expect(mac.registry.list()).toHaveLength(0)
    mac.threads.serveLinks(async () => [])
    await agentsOf(box).refreshBatch(master.id)
    const child = await madeOn(mac, master.id)
    await vi.waitFor(() => expect(sent.get(child.id)).toHaveLength(1))
    expect(await start()).toMatchObject({ child: { sessionId: child.id }, state: 'running' })
    expect(mac.registry.list()).toHaveLength(1)
    expect(mac.store.getSetting(STARTING_KEY)).toBeNull()
  })

  it('never replays a dropped task through a link removed and made again', async () => {
    const { box, mac, master, row, start } = await taskPair()
    dropBefore.when = (m) => m === 'thread.start'
    expect(await start()).toMatchObject({ state: 'pending' })
    dropLink(box.db, row)
    addLink(box.db, row)
    await agentsOf(box).refreshBatch(master.id)
    expect(agentsOf(box).batchChildren(master.id)).toHaveLength(0)
    expect(await start()).toMatch(/different request/)
    expect(mac.registry.list()).toHaveLength(0)
  })

  it('the destination confirms the grant after dispatch and withholds details of other projects', async () => {
    const { box, mac, row, start, master } = await taskPair()
    const wrong = await start({ projectId: 'wrong' })
    if (typeof wrong === 'string') throw new Error(wrong)
    await vi.waitFor(async () => {
      await agentsOf(box).refreshBatch(master.id)
      expect(await start({ projectId: 'wrong' })).toMatchObject({ state: 'refused' })
    })
    expect(JSON.stringify(await start({ projectId: 'wrong' }))).not.toMatch(/Site|main/)
    let release!: () => void
    holdCall.when = (method) => method === 'thread.start'
    holdCall.until = new Promise<void>((r) => { release = r })
    const inFlight = start({ linkedTask: { oneDocket: true, taskId: 't1', operationId: 'op2' } })
    await vi.waitFor(() => expect(holdCall.held).toBe(true))
    dropLink(box.db, row)
    addLink(box.db, row)
    release()
    await inFlight
    await vi.waitFor(async () => {
      await agentsOf(box).refreshBatch(master.id)
      expect(agentsOf(box).batchChildren(master.id)).toHaveLength(0)
    })
    expect(mac.registry.list()).toHaveLength(0)
  })

  it('a Work master on the Mac can choose the box by its native id', async () => {
    const mac = makeHost(MAC, [links])
    const box = makeHost(BOX, [links])
    actAs(mac)
    const job = await workWorkspace(mac, 'unify')
    const dir = join(box.dir, 'repo')
    initRepo(dir)
    const code = await box.registry.createWorkspace(dir, 'Repo')
    addLink(mac.db, { workHost: MAC, workWorkspaceId: job, workName: 'unify', workSector: 'unify', codeHost: BOX, codeWorkspaceId: code.id, codeLinkId: null, codeName: 'Repo' })
    setLinkSource({ host: MAC, rows: () => allLinks(box.db) })
    const master = await mac.registry.startWith({ threadType: 'chat', workspaceId: job, master: true }, 'go')
    mac.work.ctx.lifeos.owner = () => ({ query: async () => ({ task: { sector: 'unify' } }) }) as never
    const start = await appStartThread(mac.registry, master, {
      threadType: 'chat', provider: 'claude', firstMessage: 'Review the form', environmentId: BOX, workspaceId: code.id,
      linkedTask: { oneDocket: true, taskId: 'task', operationId: 'from-mac' }
    })
    expect(start).toMatchObject({ master: { host: MAC }, child: { host: BOX } })
    expect(await madeOn(box, master.id)).toMatchObject({ linkFrom: { host: MAC, workspaceId: job, by: 'thread' }, masterId: master.id })
  })

  it('blocks a task from another sector, an unlinked target, old hosts and paths that could carry extra material', async () => {
    const { box, mac, master, args, start, query } = await taskPair()
    expect(await start({ workspaceId: 'unknown' })).toMatch(/refused/)
    expect(await start({ workspaceId: undefined })).toMatch(/refused/)
    expect(await start({ after: 'not-local' })).toMatch(/refused/)
    expect(await start({ seedThreadIds: [master.id] })).toMatch(/refused/)
    expect(await start({ planPath: 'plan.md' })).toMatch(/refused/)
    expect(await start({ firstMessage: 'read /Users/test/file' })).toMatch(/refused/)
    expect(await start({ firstMessage: 'secret=abc' })).toMatch(/refused/)
    expect(await start({ title: 'From @.temp-code/refs/doc' })).toMatch(/refused/)
    expect(await start({ firstMessage: 'Open /custom/private/file' })).toMatch(/refused/)
    expect(await start({ firstMessage: 'x'.repeat(200_001) })).toMatch(/refused/)
    expect(query).not.toHaveBeenCalled()
    query.mockResolvedValueOnce({ task: { sector: 'life', notes: '' } })
    expect(await start()).toMatch(/unavailable/)
    mac.old = true
    expect(await start()).toMatchObject({ state: 'refused', reason: expect.stringContaining('does not support') })
    hosts.delete(MAC)
    try {
      expect(await start({ linkedTask: { ...args.linkedTask, operationId: 'offline' } })).toMatchObject({ state: 'refused', reason: expect.stringContaining('offline') })
    } finally {
      hosts.set(MAC, mac)
    }
    expect(mac.registry.list()).toHaveLength(0)
    expect(agentsOf(box).batchChildren(master.id)).toHaveLength(0)
  })

  it('a Work thread on the box starts a marked code thread in a linked workspace on the Mac, its message inside `link`', async () => {
    const { box, mac, job, code, project } = await linkedPair()
    const caller = await box.registry.startWith({ threadType: 'chat', workspaceId: job }, 'go')
    const started = (await appStartThread(box.registry, box.registry.get(caller.id)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'fix the form', environmentId: MAC, workspaceId: code.id, projectId: project.id })) as { host: string }
    expect(started.host).toBe(MAC)
    const far = mac.registry.list().find((s) => s.startedBy === caller.id)!
    expect(far).toMatchObject({ projectId: project.id, threadType: 'implementation', linkFrom: { host: BOX, workspaceId: job, by: 'thread' } })
    expect(far.scope).toBeUndefined()
    expect(sent.get(far.id)?.[0]).toContain('fix the form')
  })

  it("a Work master on the box holds the code thread it starts on the Mac: the batch id rides, the Mac takes it under a master it does not hold, and the box indexes it", async () => {
    const { box, mac, job, code, project } = await linkedPair()
    const master = await box.registry.startWith({ threadType: 'chat', workspaceId: job, master: true }, 'run the batch')
    const started = (await appStartThread(box.registry, box.registry.get(master.id)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'fix the form', environmentId: MAC, workspaceId: code.id, projectId: project.id })) as { host: string; threadId: string }
    expect(started.host).toBe(MAC)
    const far = await madeOn(mac, master.id)
    expect(far).toMatchObject({ masterId: master.id, projectId: project.id, linkFrom: { host: BOX, workspaceId: job, by: 'thread' } })
    // It keeps the code tools there: it lands on the Mac through its own merge_branch.
    setAppToolsRegistry(mac.registry)
    expect(Object.keys((appToolsMcp(far) as unknown as { instance: { _registeredTools: Record<string, unknown> } }).instance._registeredTools)).toContain('merge_branch')
    expect(agentsOf(box).batchChildren(master.id)).toEqual([expect.objectContaining({ environmentId: MAC, sessionId: far.id, masterId: master.id, linkCode: true })])
    // Its landing there is counted on the box (batch.test.ts "a code thread on another host lands there and is counted here").
    expect(agentsOf(box).landing(MAC, { from: MAC, sessionId: far.id, masterId: master.id, phase: 'ask', branch: 'tc/link-x', target: 'master', subjects: [] })).toEqual({ hold: false })
  })

  it("R12-S2, R13-S2: a Work master's linked start whose answer is lost is the batch's under the id it chose, owned there before its first send; the tool says it may have started, and a read keeps it", async () => {
    const { box, mac, job, code, project } = await linkedPair()
    const master = await box.registry.startWith({ threadType: 'chat', workspaceId: job, master: true }, 'run the batch')
    // The Mac's owner mark for the id, as each start reaches its first send.
    const marks: (string | null)[] = []
    const startWith = mac.registry.startWith.bind(mac.registry)
    mac.registry.startWith = ((input: { id?: string }, text: string, opts?: unknown) => {
      marks.push(input.id ? mac.threads.ownerOf(input.id) : null)
      return startWith(input as never, text, opts as never)
    }) as typeof mac.registry.startWith
    const brief = { threadType: 'implementation' as const, provider: 'claude' as const, firstMessage: 'fix the form', environmentId: MAC, workspaceId: code.id, projectId: project.id }
    // The start itself (a Work probe rides thread.start too): the one that names its id.
    lose.when = (method, params) => method === 'thread.start' && !!(params.args as { childId?: string }).childId
    lose.err = () => new Error(`thread.start on The Mac timed out`)
    const first = (await appStartThread(box.registry, box.registry.get(master.id)!, brief)) as { threadId: string; pending?: string }
    const far = await madeOn(mac, master.id)
    expect(first.threadId).toBe(`${MAC}:${far.id}`)
    expect(marks).toEqual([BOX])
    expect(agentsOf(box).batchChildren(master.id).map((c) => c.sessionId)).toEqual([far.id])
    // The caller is told to check it, never to send the same brief again.
    expect(first.pending).toContain('it may have started: check it before starting again')
    // A read of the Mac lists it: it stays the batch's.
    await agentsOf(box).refreshBatch(master.id)
    expect(agentsOf(box).batchChildren(master.id).map((c) => c.sessionId)).toEqual([far.id])
  })

  it("R13-S4, R15: a Mac code thread in a box Work master's batch starts a Work thread back on the box: refused before anything runs, in the master's job and in another job alike (a far batch thread starts only on its own host)", async () => {
    const { box, mac, job, code, project, row } = await linkedPair()
    const other = await workWorkspace(box, 'cosmic')
    addLink(box.db, { ...row, workWorkspaceId: other, workName: 'cosmic', workSector: 'cosmic' })
    const master = await box.registry.startWith({ threadType: 'chat', workspaceId: job, master: true }, 'run the batch')
    await appStartThread(box.registry, box.registry.get(master.id)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'fix the form', environmentId: MAC, workspaceId: code.id, projectId: project.id })
    const far = await madeOn(mac, master.id)
    expect(far.masterId).toBe(master.id)
    // The Mac's thread starts back on the box: its batch rides, the master's host named by its owner (index.ts sets the lookup).
    // One process holds both hosts: the link rule's own host is the Mac's while the Mac acts.
    actAs(mac)
    setLinkSource({ host: MAC, rows: () => [...allLinks(box.db), ...allLinks(mac.db)] })
    setBatchOwnerLookup((id) => mac.threads.ownerOf(id))
    try {
      const before = box.registry.list().length
      const wrong = await appStartThread(mac.registry, mac.registry.get(far.id)!, { threadType: 'research', provider: 'claude', firstMessage: 'check it', environmentId: BOX, workspaceId: other })
      expect(wrong).toBe('refused: cosmic is another job. A thread of purdue starts threads in purdue and in the repos linked to it.')
      const right = await appStartThread(mac.registry, mac.registry.get(far.id)!, { threadType: 'research', provider: 'claude', firstMessage: 'check it', environmentId: BOX, workspaceId: job })
      expect(right).toBe('refused: start it on this host, or ask your master to start it there. Nothing was started.')
      expect(box.registry.list()).toHaveLength(before)
    } finally {
      setBatchOwnerLookup(null)
      setLinkSource({ host: BOX, rows: () => [...allLinks(box.db), ...allLinks(mac.db)] })
      actAs(box)
    }
  })

  it("a batch thread on another computer than its master starts threads of the job there, in the job and across its repos, and they join its batch; the job's home is not asked to run them", async () => {
    const { box, mac, job, code, project } = await linkedPair()
    const standIn = await workWorkspace(mac, 'purdue')
    mac.db.prepare('UPDATE workspaces SET home=? WHERE id=?').run(BOX, standIn)
    mac.registry.checkStandIn = async () => {}
    const master = await box.registry.startWith({ threadType: 'chat', workspaceId: job, master: true }, 'run the batch')
    mac.threads.serveStandIns(async () => mac.registry.listWorkspaces().find((w) => w.id === standIn)!, async () => null)
    await appStartThread(box.registry, box.registry.get(master.id)!, { threadType: 'chat', provider: 'claude', firstMessage: 'mind the job', environmentId: MAC })
    const inJob = await madeOn(mac, master.id)
    expect(inJob).toMatchObject({ scope: 'work', workspaceId: standIn, masterId: master.id })
    await appStartThread(box.registry, box.registry.get(master.id)!, { threadType: 'chat', provider: 'claude', firstMessage: 'fix the form', environmentId: MAC, workspaceId: code.id, projectId: project.id })
    await vi.waitFor(() => expect(mac.registry.list().some((s) => s.projectId === project.id)).toBe(true))
    const inRepo = mac.registry.list().find((s) => s.projectId === project.id)!
    actAs(mac)
    const link = { ...allLinks(box.db)[0]! }
    // The Mac keeps no links of its stand-in: they are there only inside the home's answer (work/home/calls.ts).
    let answering = false
    let live = true
    const asked = vi.fn()
    mac.registry.withJobLinks = async (_row, run) => { asked(); const outer = answering; answering = true; try { return await run() } finally { answering = outer } }
    setLinkSource({ host: MAC, rows: () => [link, ...(answering && live ? [{ ...link, workHost: MAC, workWorkspaceId: standIn }] : [])] })
    mac.registry.projectSites = { birth: async () => ({ code, from: { host: MAC, workspaceId: standIn }, links: [{ ...link, workHost: MAC, workWorkspaceId: standIn }] }), confirm: async () => undefined } as never
    setBatchOwnerLookup((id) => mac.threads.ownerOf(id))
    // as the app wires it (index.ts): a start here is told to the host that holds its master, and marked as that host's
    mac.registry.joinFarMaster = (thread, starters) => mac.threads.joinFarMaster(thread, starters)
    const placed = vi.spyOn(agentsOf(mac), 'placeJob').mockResolvedValue(BOX)
    try {
      const start = async (from: SessionMeta, over: object = {}) => {
        const got = await appStartThread(mac.registry, mac.registry.get(from.id)!, { threadType: 'chat', provider: 'claude', firstMessage: 'go on', ...over })
        if (typeof got === 'string') throw new Error(got)
        return mac.registry.get(got.threadId)!
      }
      expect(await start(inJob)).toMatchObject({ scope: 'work', workspaceId: standIn, masterId: master.id })
      const older = await start(inJob, { workspaceId: code.id, projectId: project.id })
      expect(older).toMatchObject({ projectId: project.id, masterId: master.id, linkFrom: { host: MAC, workspaceId: standIn, by: 'thread' } })
      expect(older.linkFrom?.projectSector).toBeUndefined()
      // that thread in its own repo, named or not, and its helper: the home is asked, and its yes is enough
      asked.mockClear()
      for (const over of [{}, { workspaceId: code.id }]) expect(await start(older, over)).toMatchObject({ masterId: master.id, linkFrom: older.linkFrom })
      expect(asked).toHaveBeenCalledTimes(2)
      const spawn = async (from: SessionMeta) => mac.registry.get((JSON.parse(await orchSpawnAgent(mac.registry.get(from.id)!, { task: 'look', provider: 'claude', model: 'claude-opus-5-5', agentType: 'explorer' })) as { agentId: string }).agentId)!
      expect(await spawn(older)).toMatchObject({ parentId: older.id, linkFrom: older.linkFrom })
      // a helper starts for its root: what it starts in the job joins the root's batch
      const helper = await mac.registry.startWith({ parentId: inJob.id, provider: 'claude', title: 'helper' }, 'look')
      expect(helper).toMatchObject({ scope: 'work', masterId: null })
      expect(await start(helper)).toMatchObject({ scope: 'work', workspaceId: standIn, masterId: master.id })
      for (const id of [standIn, job]) expect(await start(inRepo, { workspaceId: id })).toMatchObject({ scope: 'work', workspaceId: standIn, masterId: master.id })
      expect(placed).not.toHaveBeenCalled()
      // he unlinks at the home: its answer ends them, in words that name the link
      live = false
      await expect(start(older)).rejects.toThrow(/is not linked to purdue\. Only he links them/)
      expect(await orchSpawnAgent(mac.registry.get(older.id)!, { task: 'look', provider: 'claude', model: 'claude-opus-5-5', agentType: 'explorer' }).catch((e: Error) => e.message)).toMatch(/is not linked to purdue/)
      // elsewhere it still asks its master, in those words alone
      expect(await appStartThread(mac.registry, mac.registry.get(inJob.id)!, { threadType: 'chat', provider: 'claude', firstMessage: 'go on', environmentId: BOX })).toBe('refused: start it on this host, or ask your master to start it there. Nothing was started.')
    } finally {
      setBatchOwnerLookup(null)
      actAs(box)
    }
  }, 30_000)

  it("R14-S6: the Claude tool's answer to a batch start whose answer was lost keeps the pending words and claims no thread", async () => {
    const { box, job, code, project } = await linkedPair()
    const master = await box.registry.startWith({ threadType: 'chat', workspaceId: job, master: true }, 'run the batch')
    setAppToolsRegistry(box.registry)
    lose.when = (method, params) => method === 'thread.start' && !!(params.args as { childId?: string }).childId
    lose.err = () => new Error('thread.start on The Mac timed out')
    const tools = (appToolsMcp(box.registry.get(master.id)!) as unknown as { instance: { _registeredTools: Record<string, { handler: (a: unknown, x: unknown) => Promise<{ content: { text: string }[] }> }> } }).instance._registeredTools
    const out = await tools.app_start_thread.handler({ threadType: 'implementation', provider: 'claude', firstMessage: 'fix the form', environmentId: MAC, workspaceId: code.id, projectId: project.id }, {})
    const said = out.content[0].text
    expect(said).toContain('it may have started: check it before starting again')
    expect(said).not.toContain('thread created and working')
  })

  it("R17-S2 (round 35): a batch start to a host that does not say it takes idempotent starts goes once: its answer lost, it stays pending and is never sent again; check_agent says so", async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [], { old: true })
    actAs(box)
    const { id: projectId } = await box.registry.createProject((await box.registry.createWorkspace(box.dir)).id, 'main', 'local')
    const master = await box.registry.startWith({ threadType: 'chat', projectId, master: true }, 'run the batch')
    lose.when = (method) => method === 'thread.start'
    lose.err = () => new Error('thread.start on The Mac timed out')
    const r = await appStartThread(box.registry, box.registry.get(master.id)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'build it', environmentId: MAC })
    expect(typeof r === 'string' ? r : r.pending).toContain('it may have started')
    expect(mac.registry.list()).toHaveLength(1)
    // Reads of that host send nothing again: the older host would start a second thread under an id of its own.
    const agents = (box as Host & { agents: CrossHostAgents }).agents
    await agents.refreshBatch(master.id)
    await agents.refreshBatch(master.id)
    expect(mac.registry.list()).toHaveLength(1)
    expect(agents.batchChildren(master.id)).toEqual([expect.objectContaining({ pending: true })])
    const threadId = (r as { threadId: string }).threadId
    const checked = JSON.parse(await agents.check(box.registry.get(master.id)!, threadId)) as { note?: string }
    expect(checked.note).toContain('is not sent again')
  })

  it("R17-S5 (round 35): the Claude tool's answer to a batch start its host keeps and is still placing says it is kept and starting there, never that it works", async () => {
    const { box, mac, job, code, project } = await linkedPair()
    const master = await box.registry.startWith({ threadType: 'chat', workspaceId: job, master: true }, 'run the batch')
    setAppToolsRegistry(box.registry)
    // The Mac's placement waits.
    ;(mac.threads as unknown as { dispatchStart: () => Promise<unknown> }).dispatchStart = () => new Promise(() => {})
    const tools = (appToolsMcp(box.registry.get(master.id)!) as unknown as { instance: { _registeredTools: Record<string, { handler: (a: unknown, x: unknown) => Promise<{ content: { text: string }[] }> }> } }).instance._registeredTools
    const out = await tools.app_start_thread.handler({ threadType: 'implementation', provider: 'claude', firstMessage: 'fix the form', environmentId: MAC, workspaceId: code.id, projectId: project.id }, {})
    const said = out.content[0].text
    expect(said).toContain('kept; starting on')
    expect(said).not.toMatch(/thread created|it may have started/)
  })

  it("R17-S1 (round 36): a far start he takes out while its host places it: the archive is acknowledged, and once placement ends no brief is sent there", async () => {
    const { mac, master, agents, startOnMac } = await batchOnMac()
    const place = holdPlacement(mac)
    const { threadId, childId } = await startOnMac('Taken out', 'build it')
    expect((await agents.batchAction(master.id, 'archive', [threadId])).succeeded).toEqual([threadId])
    place()
    await vi.waitFor(() => expect(keptStarts(mac)).toBeNull())
    await settleHosts()
    expect(sent.get(childId)).toBeUndefined()
    expect(mac.registry.get(childId) ? briefsOf(mac, childId) : 0).toBe(0)
    expect(agents.batchChildren(master.id)).toEqual([])
  })

  it("R17-S1 (round 36): the same, the Mac restarting with the start kept and its tombstone written: the boot places nothing and sends no brief", async () => {
    const { mac, master, agents, startOnMac } = await batchOnMac()
    holdPlacement(mac)
    const { threadId, childId } = await startOnMac('Taken out', 'build it')
    expect((await agents.batchAction(master.id, 'archive', [threadId])).succeeded).toEqual([threadId])
    expect(keptStarts(mac)).toContain(childId)
    await reboot(mac)
    await settleHosts()
    expect(sent.get(childId)).toBeUndefined()
    expect(mac.registry.get(childId) ? briefsOf(mac, childId) : 0).toBe(0)
    expect(keptStarts(mac)).toBeNull()
  })

  it("R17-S3 (round 36): the Mac stops after the child's row and before its first message is stored: the boot keeps the row and stores the brief once, under the same id, and the batch keeps it", async () => {
    const { mac, master, agents, startOnMac } = await batchOnMac()
    const send = mac.registry.send.bind(mac.registry)
    mac.registry.send = ((id: string, text: string, o?: never) => (text === 'build it' ? new Promise(() => {}) : send(id, text, o))) as typeof mac.registry.send
    const { childId } = await startOnMac('Cut', 'build it')
    await vi.waitFor(() => expect(mac.registry.get(childId)).toBeTruthy())
    expect(briefsOf(mac, childId)).toBe(0)
    await reboot(mac)
    await vi.waitFor(() => expect(mac.registry.get(childId) ? briefsOf(mac, childId) : 0).toBe(1))
    await settleHosts()
    expect(briefsOf(mac, childId)).toBe(1)
    expect(sent.get(childId)?.filter((t) => t.includes('build it'))).toHaveLength(1)
    await agents.refreshBatch(master.id)
    expect(agents.batchChildren(master.id).map((r) => r.sessionId)).toContain(childId)
  })

  it("R17-S3 (round 36): the Mac stops after the first message is stored and before its kept start is cleared: the boot sends nothing again (a guard)", async () => {
    const { mac, startOnMac } = await batchOnMac()
    const place = holdPlacement(mac)
    const { childId } = await startOnMac('Stored', 'build it')
    const kept = keptStarts(mac)
    place()
    await vi.waitFor(() => expect(mac.registry.get(childId) ? briefsOf(mac, childId) : 0).toBe(1))
    await vi.waitFor(() => expect(keptStarts(mac)).toBeNull())
    mac.store.setSetting(STARTING_KEY, kept)
    await reboot(mac)
    await settleHosts()
    expect(briefsOf(mac, childId)).toBe(1)
    expect(keptStarts(mac)).toBeNull()
  })

  it("R17-S4 (round 36): an edit to the master's rules between a lost answer and the same start sent again stands on the far host; the start sent again makes no second brief", async () => {
    const { box, mac, master, agents, startOnMac } = await batchOnMac()
    ;(agents as unknown as { deps: { rulesOf: (id: string) => unknown } }).deps.rulesOf = (id) => box.registry.masterRules.effectiveOf(id)
    const setLines = (lines: string[]): void =>
      box.registry.masterRules.change(master.id, () => void box.store.updateSession(master.id, { threadRules: { standing: { lines } } } as never))
    setLines(['Rule one.'])
    await startOnMac('A', 'build A')
    await madeOn(mac, master.id)
    lose.when = (method, params) => method === 'thread.start' && (params.args as { title?: string }).title === 'B'
    lose.err = () => new Error('thread.start on The Mac timed out')
    const b = await startOnMac('B', 'build B')
    expect(b.pending).toBeTruthy()
    // The edit reaches the Mac before the start is sent again.
    setLines(['Rule two.'])
    await agents.syncRules(master.id)
    expect(mac.registry.masterRules.effectiveOf(master.id).lines).toContain('Rule two.')
    await agents.refreshBatch(master.id)
    await settleHosts()
    expect(mac.registry.masterRules.effectiveOf(master.id).lines).toContain('Rule two.')
    expect(mac.registry.masterRules.effectiveOf(master.id).lines).not.toContain('Rule one.')
    expect(briefsOf(mac, b.childId)).toBe(1)
  })

  /** A box master's start to an older Mac whose answer is lost on the way back: one thread there, under its own id. */
  const lostOnOlderMac = async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [], { old: true })
    actAs(box)
    const { id: projectId } = await box.registry.createProject((await box.registry.createWorkspace(box.dir)).id, 'main', 'local')
    const master = await box.registry.startWith({ threadType: 'chat', projectId, master: true }, 'run the batch')
    lose.when = (method) => method === 'thread.start'
    lose.err = () => new Error('thread.start on The Mac timed out')
    const r = await appStartThread(box.registry, box.registry.get(master.id)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'build it', environmentId: MAC })
    if (typeof r === 'string') throw new Error(r)
    expect(r.pending).toContain('it may have started')
    expect(mac.registry.list()).toHaveLength(1)
    return { box, mac, master, agents: agentsOf(box), threadId: r.threadId }
  }

  it("R18-S1 (round 37): a start to an older host whose answer was lost is taken out: the removal is here alone and says what happened there is unknown; the batch lets it go; one thread there", async () => {
    const { mac, master, agents, threadId } = await lostOnOlderMac()
    const out = (await agents.batchAction(master.id, 'archive', [threadId])) as { unknown?: string[] }
    expect(out.unknown).toEqual([threadId])
    expect(agents.batchChildren(master.id)).toEqual([])
    expect(mac.registry.list()).toHaveLength(1)
  })

  it("R18-S1 (round 37): the older host upgrades after the lost answer and says it takes starts once: the start is still not sent again; taken out, the removal is here alone; one thread there", async () => {
    const { mac, master, agents, threadId } = await lostOnOlderMac()
    mac.old = false
    await agents.refreshBatch(master.id)
    await agents.refreshBatch(master.id)
    await settleHosts()
    expect(mac.registry.list()).toHaveLength(1)
    expect(agents.batchChildren(master.id)).toEqual([expect.objectContaining({ pending: true })])
    const out = (await agents.batchAction(master.id, 'archive', [threadId])) as { unknown?: string[] }
    expect(out.unknown).toEqual([threadId])
    expect(agents.batchChildren(master.id)).toEqual([])
    expect(mac.registry.list()).toHaveLength(1)
  })

  it("R18-S4 (round 37): a kept start with its row is taken out, and the boot's delete of the row is cut before it writes: the next boot still removes the row, and no brief goes", async () => {
    const { mac, master, agents, startOnMac } = await batchOnMac()
    const send = mac.registry.send.bind(mac.registry)
    mac.registry.send = ((id: string, text: string, o?: never) => (text === 'build it' ? new Promise(() => {}) : send(id, text, o))) as typeof mac.registry.send
    const { threadId, childId } = await startOnMac('Cut twice', 'build it')
    await vi.waitFor(() => expect(mac.registry.get(childId)).toBeTruthy())
    expect((await agents.batchAction(master.id, 'archive', [threadId])).succeeded).toEqual([threadId])
    await reboot(mac, (registry) => void (registry.delete = (() => new Promise(() => {})) as typeof registry.delete))
    await settleHosts()
    await reboot(mac)
    await vi.waitFor(() => expect(mac.registry.get(childId)).toBeFalsy())
    expect(sent.get(childId)).toBeUndefined()
  })

  /** The box master's standing lines, its host's rules wired into its cross-host starts and edits. */
  const withRules = (box: Host, master: SessionMeta, agents: CrossHostAgents) => {
    ;(agents as unknown as { deps: { rulesOf: (id: string) => unknown } }).deps.rulesOf = (id) => box.registry.masterRules.effectiveOf(id)
    return (lines: string[]): void =>
      box.registry.masterRules.change(master.id, () => void box.store.updateSession(master.id, { threadRules: { standing: { lines } } } as never))
  }
  /** A thread's first message as its driver got it. */
  const firstSent = (id: string): string => sent.get(id)?.[0] ?? ''

  it("R18-S3 (round 38): the first kept child on a host, a rule edit arriving while it is placed: its first brief carries the newer rule", async () => {
    const { box, mac, master, agents, startOnMac } = await batchOnMac()
    const setLines = withRules(box, master, agents)
    setLines(['Rule one.'])
    const place = holdPlacement(mac)
    const { childId } = await startOnMac('A', 'build A')
    setLines(['Rule two.'])
    await agents.syncRules(master.id)
    place()
    await vi.waitFor(() => expect(firstSent(childId)).toContain('build A'))
    expect(firstSent(childId)).toContain('Rule two.')
    expect(firstSent(childId)).not.toContain('Rule one.')
  })

  it("R18-S3 (round 38): an adoption held while a newer rule edit reaches the host: the adoption does not roll the host's rules back", async () => {
    const { box, mac, master, agents, startOnMac } = await batchOnMac()
    const setLines = withRules(box, master, agents)
    setLines(['Rule one.'])
    await startOnMac('A', 'build A')
    await madeOn(mac, master.id)
    const one = await mac.registry.startWith({ threadType: 'implementation', provider: 'claude', cwd: mac.dir }, 'root one')
    const two = await mac.registry.startWith({ threadType: 'implementation', provider: 'claude', cwd: mac.dir }, 'root two')
    let go!: () => void
    holdCall.until = new Promise<void>((r) => (go = r))
    holdCall.when = (method) => method === 'thread.adopt'
    const adopting = agents.adopt(box.registry.get(master.id)!, [`${MAC}:${one.id}`, `${MAC}:${two.id}`])
    await vi.waitFor(() => expect(holdCall.held).toBe(true))
    setLines(['Rule two.'])
    await agents.syncRules(master.id)
    expect(mac.registry.masterRules.effectiveOf(master.id).lines).toContain('Rule two.')
    go()
    await adopting
    expect(mac.registry.masterRules.effectiveOf(master.id).lines).toContain('Rule two.')
    expect(mac.registry.masterRules.effectiveOf(master.id).lines).not.toContain('Rule one.')
  })

  it("R18-S5 (round 38): the Mac stops with a kept start's brief stored and not yet handed to its driver: the boot hands it over once, with one row", async () => {
    const { mac, startOnMac } = await batchOnMac()
    // The first send waits until the row is made; then the harness never comes up, so the brief is stored and no
    // driver has it.
    let go!: () => void
    const made = new Promise<void>((r) => (go = r))
    const send = mac.registry.send.bind(mac.registry)
    mac.registry.send = ((id: string, text: string, o?: never) => (text === 'build it' ? made.then(() => send(id, text, o)) : send(id, text, o))) as typeof mac.registry.send
    const { childId } = await startOnMac('Stored', 'build it')
    await vi.waitFor(() => expect(mac.registry.get(childId)).toBeTruthy())
    ;(mac.registry as unknown as { handleFor: () => Promise<never> }).handleFor = () => new Promise(() => {})
    go()
    await vi.waitFor(() => expect(mac.registry.get(childId) ? briefsOf(mac, childId) : 0).toBe(1))
    await vi.waitFor(() => expect(keptStarts(mac)).toBeNull())
    expect(sent.get(childId)).toBeUndefined()
    await reboot(mac)
    await vi.waitFor(() => expect(sent.get(childId)?.length ?? 0).toBe(1))
    await settleHosts()
    expect(sent.get(childId)).toHaveLength(1)
    expect(firstSent(childId)).toContain('build it')
    expect(briefsOf(mac, childId)).toBe(1)
  })

  it("R18-S5 (round 38): the Mac stops after a kept start's brief was handed to its driver: the boot hands nothing again (a guard)", async () => {
    const { mac, startOnMac } = await batchOnMac()
    const { childId } = await startOnMac('Handed', 'build it')
    await vi.waitFor(() => expect(sent.get(childId)?.length ?? 0).toBe(1))
    await reboot(mac)
    await settleHosts()
    expect(sent.get(childId)).toHaveLength(1)
    expect(briefsOf(mac, childId)).toBe(1)
  })

  it("R18-S6 (round 38): while a kept start's row exists and its brief does not, list_agents, check_agent and the batch's read say it is starting, as placement", async () => {
    const { box, mac, master, agents, startOnMac } = await batchOnMac()
    const send = mac.registry.send.bind(mac.registry)
    mac.registry.send = ((id: string, text: string, o?: never) => (text === 'build it' ? new Promise(() => {}) : send(id, text, o))) as typeof mac.registry.send
    const { threadId, childId } = await startOnMac('Placed', 'build it')
    await vi.waitFor(() => expect(mac.registry.get(childId)).toBeTruthy())
    const m = box.registry.get(master.id)!
    const listed = await agents.list(m)
    expect(listed.find((x) => x.agentId === threadId)).toMatchObject({ status: 'starting' })
    const checked = JSON.parse(await agents.check(m, threadId)) as { status: string; note?: string }
    expect(checked).toMatchObject({ status: 'starting' })
    expect(checked.note).toContain('kept; starting on')
    await agents.refreshBatch(master.id)
    expect(agents.batchChildren(master.id).find((r) => r.sessionId === childId)?.status).toBe('starting')
  })

  it("R19-S1 (round 39): a host that rolls back after taking a start, its answer lost: the start is not sent again to the older build; one thread there", async () => {
    const { mac, master, agents, startOnMac } = await batchOnMac()
    lose.when = (method) => method === 'thread.start'
    lose.err = () => new Error('thread.start on The Mac timed out')
    const r = await startOnMac('Rolled back', 'build it')
    expect(r.pending).toBeTruthy()
    await madeOn(mac, master.id)
    // The Mac goes back to a build from before idempotent starts.
    mac.old = true
    await agents.refreshBatch(master.id)
    await agents.refreshBatch(master.id)
    await settleHosts()
    expect(mac.registry.list().filter((t) => t.startedBy === master.id)).toHaveLength(1)
  })

  it("R19-S1 (round 39): a pending start saved before round 37 (no record of what its first send reached), its host since upgraded: not sent again; taken out here alone, unknown; one thread there", async () => {
    const { mac, master, agents, threadId } = await lostOnOlderMac()
    // The record as a build before round 37 saved it: what its host offered is not on it.
    const kept = agents as unknown as { children(id: string): Record<string, unknown>[]; saveChildren(id: string, list: Record<string, unknown>[]): void }
    kept.saveChildren(master.id, kept.children(master.id).map(({ startOnce: _s, ...r }) => r))
    mac.old = false
    await agents.refreshBatch(master.id)
    await agents.refreshBatch(master.id)
    await settleHosts()
    expect(mac.registry.list()).toHaveLength(1)
    const out = (await agents.batchAction(master.id, 'archive', [threadId])) as { unknown?: string[] }
    expect(out.unknown).toEqual([threadId])
    expect(mac.registry.list()).toHaveLength(1)
  })

  it("R19-S2 (round 39): the Mac stops at the commit of a kept start's first row: the disk holds the brief and its owed record together, and the boot hands it over once", async () => {
    const { mac, startOnMac } = await batchOnMac()
    let go!: () => void
    const made = new Promise<void>((r) => (go = r))
    const send = mac.registry.send.bind(mac.registry)
    mac.registry.send = ((id: string, text: string, o?: never) => (text === 'build it' ? made.then(() => send(id, text, o)) : send(id, text, o))) as typeof mac.registry.send
    const { childId } = await startOnMac('Cut at commit', 'build it')
    await vi.waitFor(() => expect(mac.registry.get(childId)).toBeTruthy())
    ;(mac.registry as unknown as { handleFor: () => Promise<never> }).handleFor = () => new Promise(() => {})
    // The disk as the event write that holds the brief commits: a copy, taken before anything after that commit runs.
    const dbPath = join(mac.dir, 'app.db')
    const cutPath = join(mac.dir, 'cut.db')
    let cut = false
    let reading = false
    const flush = mac.store.flushEvents.bind(mac.store) as (...a: unknown[]) => void
    ;(mac.store as unknown as { flushEvents: (...a: unknown[]) => void }).flushEvents = (...a: unknown[]) => {
      flush(...a)
      if (cut || reading) return
      // hasUserText flushes too: read once, not again from inside the read.
      reading = true
      const has = mac.store.hasUserText(childId)
      reading = false
      if (!has) return
      cut = true
      for (const ext of ['', '-wal']) if (existsSync(dbPath + ext)) copyFileSync(dbPath + ext, cutPath + ext)
    }
    go()
    await vi.waitFor(() => expect(cut).toBe(true))
    // The host stops there: what it did after the commit never reached the disk.
    mac.threads.close()
    await mac.registry.close()
    mac.db.close()
    for (const ext of ['', '-wal', '-shm']) rmSync(dbPath + ext, { force: true })
    for (const ext of ['', '-wal']) if (existsSync(cutPath + ext)) copyFileSync(cutPath + ext, dbPath + ext)
    mac.db = openDb(dbPath)
    mac.store = new Store(mac.db)
    await reboot(mac, undefined, true)
    await vi.waitFor(() => expect(sent.get(childId)?.length ?? 0).toBe(1))
    await settleHosts()
    expect(sent.get(childId)).toHaveLength(1)
    expect(briefsOf(mac, childId)).toBe(1)
  })

  it("R20-S1 (round 40): a start lost before a current host kept it, the host then rolled back: never sent again, check_agent says so, and archive_threads takes it out here alone, unknown; no thread there", async () => {
    const { box, mac, master, agents, startOnMac } = await batchOnMac()
    dropBefore.when = (method) => method === 'thread.start'
    const r = await startOnMac('Never kept', 'build it')
    expect(r.pending).toBeTruthy()
    // The Mac comes back on a build from before idempotent starts and tombstones.
    mac.old = true
    await agents.refreshBatch(master.id)
    await agents.refreshBatch(master.id)
    await settleHosts()
    expect(mac.registry.list().filter((t) => t.startedBy === master.id)).toEqual([])
    const checked = JSON.parse(await agents.check(box.registry.get(master.id)!, r.threadId)) as { note?: string }
    expect(checked.note).toContain('is not sent again')
    const out = (await agents.batchAction(master.id, 'archive', [r.threadId])) as { unknown?: string[]; failed: unknown[] }
    expect(out.unknown).toEqual([r.threadId])
    expect(agents.batchChildren(master.id)).toEqual([])
    expect(mac.registry.list().filter((t) => t.startedBy === master.id)).toEqual([])
  })

  it("R20-S2 (round 40): the write that holds a kept start's first row fails and rolls back: no driver gets the brief, and the start is refused honestly, its reason kept for its owner", async () => {
    const { mac, startOnMac } = await batchOnMac()
    // The owed record's write fails inside the first row's transaction.
    ;(mac.store as unknown as { putOwedStart: () => void }).putOwedStart = () => {
      throw new Error('disk I/O error')
    }
    // Refused honestly: at once, as the start's answer, or later on its kept record for its owner's next read.
    const said = await startOnMac('Failed write', 'build it').then(
      (r) => ({ childId: r.childId, refusal: null as string | null }),
      (err: unknown) => ({ childId: null, refusal: err instanceof Error ? err.message : String(err) })
    )
    await settleHosts()
    if (said.childId) {
      expect(sent.get(said.childId)).toBeUndefined()
      expect(mac.registry.get(said.childId) ? briefsOf(mac, said.childId) : 0).toBe(0)
      expect(keptStarts(mac)).toContain('refused')
    } else expect(said.refusal).toContain('could not be stored')
    // No thread there has the brief, and no driver got it.
    for (const t of mac.registry.list()) {
      expect(briefsOf(mac, t.id)).toBe(0)
      expect(sent.get(t.id)).toBeUndefined()
    }
  })

  it("R15-S6: the Claude tool's answer to a lost start asked as an orchestration thread, under a recipe this host cannot fill, says what was asked, never what started", async () => {
    const { box, job, code, project } = await linkedPair()
    const master = await box.registry.startWith({ threadType: 'chat', workspaceId: job, master: true }, 'run the batch')
    // The master's recipe names a model no host here serves: the start goes as called, its note says so.
    box.registry.masterRules.change(master.id, () =>
      box.store.updateSession(master.id, { threadRules: { standing: { recipe: { implementer: { provider: 'claude', model: 'claude-nowhere-9' } } } } } as never)
    )
    setAppToolsRegistry(box.registry)
    lose.when = (method, params) => method === 'thread.start' && !!(params.args as { childId?: string }).childId
    lose.err = () => new Error('thread.start on The Mac timed out')
    const tools = (appToolsMcp(box.registry.get(master.id)!) as unknown as { instance: { _registeredTools: Record<string, { handler: (a: unknown, x: unknown) => Promise<{ content: { text: string }[] }> }> } }).instance._registeredTools
    const out = await tools.app_start_thread.handler({ threadType: 'orchestration', provider: 'claude', firstMessage: 'fix the form', environmentId: MAC, workspaceId: code.id, projectId: project.id }, {})
    const said = out.content[0].text
    expect(said).toContain('it may have started: check it before starting again')
    expect(said).toContain('recipe')
    expect(said).not.toMatch(/this started|started as called|thread created/)
  })

  it("R14-S4: a subagent the box spawned on the Mac starts a root with app_start_thread: its parent's batch cannot be read here, so it is refused, naming where it can start", async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [])
    await workWorkspace(mac, 'Purdue RecWell', 'purdue')
    actAs(box)
    const master = await box.registry.startWith({ threadType: 'chat', workspaceId: await workWorkspace(box, 'purdue'), master: true }, 'run the batch')
    const answer = JSON.parse(await orchSpawnAgent(box.registry.get(master.id)!, { task: 'tally the budget on the mac', model: 'claude-opus-5-5', provider: 'claude', agentType: 'implementer', environmentId: MAC })) as { host: string }
    expect(answer).toMatchObject({ host: MAC })
    const [sub] = mac.registry.list()
    actAs(mac)
    setBatchOwnerLookup((id) => mac.threads.ownerOf(id))
    try {
      const before = mac.registry.list().length
      const said = await appStartThread(mac.registry, mac.registry.get(sub.id)!, { threadType: 'research', provider: 'claude', firstMessage: 'look into it' })
      expect(said).toMatch(/^refused: this thread's parent runs on .*; start the thread from its parent there\. Nothing was started\.$/)
      expect(mac.registry.list()).toHaveLength(before)
    } finally {
      setBatchOwnerLookup(null)
      actAs(box)
    }
  })

  it("R14-S5: a Mac code master's linked Work thread on the box starts a code thread back on the Mac: refused before its first send, naming the master", async () => {
    const { box, mac, job, code, project } = await linkedPair()
    // The master on the Mac, its Work thread on the box across the link.
    actAs(mac)
    setLinkSource({ host: MAC, rows: () => [...allLinks(box.db), ...allLinks(mac.db)] })
    const macMaster = await mac.registry.startWith({ threadType: 'chat', projectId: project.id, master: true }, 'run the batch', { linkFrom: { host: BOX, workspaceId: job, by: 'thread' } })
    const work = (await appStartThread(mac.registry, mac.registry.get(macMaster.id)!, { threadType: 'research', provider: 'claude', firstMessage: 'check the job', environmentId: BOX, workspaceId: job })) as { threadId: string }
    const workThread = box.registry.list().find((x) => work.threadId.endsWith(`:${x.id}`))!
    expect(workThread).toMatchObject({ masterId: macMaster.id, scope: 'work' })
    actAs(box)
    setLinkSource({ host: BOX, rows: () => [...allLinks(box.db), ...allLinks(mac.db)] })
    setBatchOwnerLookup((id) => box.threads.ownerOf(id))
    try {
      const before = mac.registry.list().length
      const said = await appStartThread(box.registry, box.registry.get(workThread.id)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'fix the form', environmentId: MAC, workspaceId: code.id, projectId: project.id })
      expect(said).toMatch(/^refused: .*master.*Nothing was started\.$/)
      expect(mac.registry.list()).toHaveLength(before)
    } finally {
      setBatchOwnerLookup(null)
    }
  })

  it("a batch id that names a thread of the Mac's own is dropped: no other host files a marked thread under a master of his here", async () => {
    const { mac, job, code, project } = await linkedPair()
    const his = await mac.registry.startWith({ threadType: 'chat', projectId: project.id, master: true }, 'his own master')
    const started = (await mac.threads.handle(
      'thread.start',
      {
        caller: { environmentId: BOX, sessionId: 'box-thread', title: 'A job thread', permission: 'auto' },
        args: { threadType: 'implementation', provider: 'claude', firstMessage: '', cwd: '/x', projectId: null, masterId: his.id, link: { kind: 'code', message: 'fix the form', from: { host: BOX, workspaceId: job, linkId: null }, workspaceId: code.id, projectId: project.id } }
      } as never,
      { from: BOX, deadlineAt: Date.now() + 60_000 }
    )) as { sessionId: string }
    const far = mac.registry.get(started.sessionId)!
    expect(far.linkFrom).toMatchObject({ host: BOX, by: 'thread' })
    expect(far.masterId ?? null).toBeNull()
    expect(mac.registry.batchChildren(his.id)).toEqual([])
  })

  it("a project id of the box's copy is answered with the Mac's own projects, so the next start is right", async () => {
    const { box, mac, job, code, project } = await linkedPair()
    // A project's name may hold a word that reads like a fault: the far host's own refusal comes back whole, as it said it.
    const second = await mac.registry.createProject(code.id, 'Offline mode', 'local')
    const caller = await box.registry.startWith({ threadType: 'chat', workspaceId: job }, 'go')
    const answer = await appStartThread(box.registry, box.registry.get(caller.id)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'x', environmentId: MAC, workspaceId: code.id, projectId: 'box-project' })
    expect(answer).toBe(`refused: project "box-project" is not a project of Site on this host. Its projects here: Site (${project.id}), Offline mode (${second.id}).`)
    expect(mac.registry.list()).toEqual([])
  })

  it("a start already on its way when he unlinks on the box is refused on the Mac, whose copy still has the link (Sol R3-S2)", async () => {
    const { box, mac, job, code, project, row } = await linkedPair()
    // The Mac's copy of the box's row, and the box's own unlink whose tell the Mac missed.
    addLink(mac.db, row)
    const { workName: _n, workSector: _s, codeName: _c, ...pair } = row
    dropLink(box.db, pair)
    expect(allLinks(mac.db)).toHaveLength(1)
    const start = mac.threads.handle(
      'thread.start',
      {
        caller: { environmentId: BOX, sessionId: 'box-thread', title: 'A job thread', permission: 'auto' },
        args: { threadType: 'implementation', provider: 'claude', firstMessage: '', cwd: '/x', projectId: null, link: { kind: 'code', message: 'fix the form', from: { host: BOX, workspaceId: job, linkId: null }, workspaceId: code.id, projectId: project.id } }
      } as never,
      { from: BOX, deadlineAt: Date.now() + 60_000 }
    )
    await expect(start).rejects.toThrow(/^refused: Site is not linked to/)
    expect(mac.registry.list()).toEqual([])
  })

  it('the Mac refuses a start into a code workspace the job is not linked to, and nothing starts there', async () => {
    const { box, mac, job } = await linkedPair()
    const otherDir = join(mac.dir, 'other')
    mkdirSync(otherDir, { recursive: true })
    const other = await mac.registry.createWorkspace(otherDir, 'Other')
    const caller = await box.registry.startWith({ threadType: 'chat', workspaceId: job }, 'go')
    const answer = await appStartThread(box.registry, box.registry.get(caller.id)!, { threadType: 'chat', provider: 'claude', firstMessage: 'x', environmentId: MAC, workspaceId: other.id })
    expect(answer).toMatch(/^refused: Other is not linked to the calling job/)
    expect(mac.registry.list()).toEqual([])
  })

  it('a linked code thread can start Work at the job home only while the link stands', async () => {
    const { box, mac, job, code, row } = await linkedPair()
    actAs(mac)
    setLinkSource({ host: MAC, rows: () => [...allLinks(box.db), ...allLinks(mac.db)] })
    const caller = await mac.registry.startWith({ threadType: 'chat', workspaceId: code.id }, 'go')
    const start = (thread: SessionMeta) => appStartThread(mac.registry, thread, {
      threadType: 'research', provider: 'claude', firstMessage: 'what does the job say', environmentId: BOX, workspaceId: job })
    expect(await start(mac.registry.get(caller.id)!)).toMatchObject({ host: BOX })
    expect(box.registry.list().find(s => s.startedBy === caller.id)).toMatchObject({
      scope: 'work', workspaceId: job, linkFrom: { host: MAC, workspaceId: code.id, by: 'thread' }
    })
    const marked = await mac.registry.startWith({ threadType: 'chat', workspaceId: code.id }, 'go',
      { linkFrom: { host: BOX, workspaceId: job, by: 'thread' } })
    await start(mac.registry.get(marked.id)!)
    const far = box.registry.list().find(s => s.startedBy === marked.id)
    expect(far).toMatchObject({ scope: 'work', workspaceId: job, linkFrom: { host: MAC, workspaceId: code.id, by: 'thread' } })
    dropLink(box.db, row)
    expect(await start(mac.registry.get(marked.id)!)).toMatch(/is not linked to purdue/)
    expect(await start(mac.registry.get(caller.id)!)).toMatch(/is not linked to purdue/)
    expect(box.registry.list()).toHaveLength(2)
  })
})

describe('the link rows across two hosts, whatever the bridge policy', () => {
  /** A pillar on the job's host with one tool on the link read list. */
  const docs: WorkModule = {
    id: 'docs',
    ensure() {},
    tools: () => [{ name: 'doc_read', description: 'read a document', input: z.object({}), readOnly: true, run: async (_args, ctx: ToolCtx) => ({ content: [{ type: 'text', text: `read in ${ctx.scope.workspaceId}` }] }) }]
  }
  afterEach(() => setLinkSource({ host: '', rows: () => [] }))

  it("a link he makes on the job's host reaches the code host's copy at once, and a linked read answers, with the bridge off both ways", async () => {
    const box = makeHost(BOX, [links, docs])
    const mac = makeHost(MAC, [links])
    // The bridge lends a desktop; it has no say over a link he made.
    box.policy = 'off'
    mac.policy = 'off'
    const job = await workWorkspace(box, 'purdue')
    const codeDir = join(mac.dir, 'site')
    mkdirSync(codeDir, { recursive: true })
    const code = await mac.registry.createWorkspace(codeDir, 'Site')
    const him = { kind: 'local' as const, caps: ['read', 'operate', 'approve', 'admin'] }
    await setLink(box.work.ctx, { workWorkspaceId: job, code: { host: MAC, workspaceId: code.id, name: 'Site' }, linked: true }, him)
    // No pull was asked and no period passed: the job's host told the code host.
    await vi.waitFor(() => expect(allLinks(mac.db).map((l) => l.codeWorkspaceId)).toEqual([code.id]), { timeout: 2_000, interval: 20 })
    // A pull he asks for answers too, with nothing out of reach.
    expect(await pullLinks(mac.work.ctx, BOX)).toEqual([])
    // A linked code thread's read of the job, answered by the link alone.
    const read = await hostReadOf(mac.work.ctx)!.link!<{ content: { text: string }[] }>(BOX, { op: 'call', call: { tool: 'doc_read', args: {}, job, code: { workspaceId: code.id }, sessionId: 's1' } })
    expect(read.content[0]!.text).toBe(`read in ${job}`)
    // A workspace the job is not linked to reads nothing.
    await expect(hostReadOf(mac.work.ctx)!.link!(BOX, { op: 'call', call: { tool: 'doc_read', args: {}, job, code: { workspaceId: 'other' }, sessionId: 's1' } })).rejects.toThrow(/is not linked/)
    // Unlinked, the copy goes at once as well.
    await setLink(box.work.ctx, { workWorkspaceId: job, code: { host: MAC, workspaceId: code.id }, linked: false }, him)
    await vi.waitFor(() => expect(allLinks(mac.db)).toEqual([]), { timeout: 2_000, interval: 20 })
  })
})

describe('the link copy keeps up with the job host', () => {
  const realHome = process.env.HOME
  beforeEach(() => void (process.env.HOME = root))
  afterEach(() => void (process.env.HOME = realHome))
  afterEach(() => setLinkSource({ host: '', rows: () => [] }))

  async function pair() {
    const box = makeHost(BOX, [links])
    const mac = makeHost(MAC, [links])
    actAs(box)
    const job = await workWorkspace(box, 'unify')
    const codeDir = join(mac.dir, 'baseheroui')
    initRepo(codeDir)
    const code = await mac.registry.createWorkspace(codeDir, 'baseheroui')
    // The row on the job's host alone, as a lost tell or a host just back left it: the Mac holds no copy.
    addLink(box.db, { workHost: BOX, workWorkspaceId: job, workName: 'unify', workSector: 'unify', codeHost: MAC, codeWorkspaceId: code.id, codeLinkId: null, codeName: 'baseheroui' })
    expect(allLinks(mac.db)).toEqual([])
    // One process holds both hosts: the box starts (its id), the Mac checks (its own copy), as each does on its machine.
    setLinkSource({ host: BOX, rows: () => allLinks(mac.db) })
    return { box, mac, job, code }
  }

  it('a start across a link pulls the job host once before it refuses, and goes on when the link is there', async () => {
    const { box, mac, job, code } = await pair()
    const caller = await box.registry.startWith({ threadType: 'chat', workspaceId: job }, 'go')
    const started = await appStartThread(box.registry, box.registry.get(caller.id)!, { threadType: 'chat', provider: 'claude', firstMessage: 'fix the form', environmentId: MAC, workspaceId: code.id })
    expect(started).toMatchObject({ host: MAC })
    expect(allLinks(mac.db).map((l) => l.codeWorkspaceId)).toEqual([code.id])
  })

  it("a job host's tell puts back a copy the code host lost", async () => {
    const { box, mac, code } = await pair()
    expect(codeHostsOf(box.work.ctx)).toEqual([MAC])
    tellCodeHost(box.work.ctx, MAC)
    await vi.waitFor(() => expect(allLinks(mac.db).map((l) => l.codeWorkspaceId)).toEqual([code.id]), { timeout: 2_000, interval: 20 })
  })
})

describe("a marked thread's grant read from a copy is confirmed with the job's host (A R9-S2)", () => {
  const row = { id: 'r', workHost: 'box', workWorkspaceId: 'job', workName: 'Unify', workSector: null, codeHost: 'mac', codeWorkspaceId: 'code', codeLinkId: null, codeName: 'baseheroui', madeAt: 1 }
  // This host (the Mac) holds a copy of the job's link; the job lives on the box.
  const factsWith = (rows: typeof row[]) => ({ workspaces: () => [{ id: 'code', name: 'baseheroui', kind: 'code' as const }], project: () => null, session: () => null, host: 'mac', links: () => rows }) as never
  const master = { id: 'master', scope: 'code', workspaceId: 'code', projectId: null } as unknown as SessionMeta
  const build = { id: 'build', scope: 'code', workspaceId: 'code', projectId: null, linkFrom: { host: 'box', workspaceId: 'job', by: 'thread' } } as unknown as SessionMeta

  it('the owner unlinked it while this host kept a copy: state; the owner still links it: words under the line; the owner cannot be asked: state', async () => {
    const rows = [row]
    const facts = factsWith(rows)
    // He unlinked on the box: its answer carries no row, and the copy here goes with the pull.
    expect(await reachConfirmed(facts, { session: master }, build, async () => (rows.splice(0), []))).toBe('state')
    rows.push(row)
    expect(await reachConfirmed(facts, { session: master }, build, async () => [])).toEqual({ job: 'Unify' })
    expect(await reachConfirmed(facts, { session: master }, build, async () => { throw new Error('host offline') })).toBe('state')
  })
})

describe('the one check before a not-linked refusal', () => {
  const row = { id: 'r', workHost: 'box', workWorkspaceId: 'job', workName: 'Unify', workSector: null, codeHost: 'mac', codeWorkspaceId: 'code', codeLinkId: null, codeName: 'baseheroui', madeAt: 1 }
  const sides = [{ host: 'box', workspaceId: 'job' }, { host: 'mac', workspaceId: 'code' }] as const
  const factsWith = (rows: typeof row[]) => ({ workspaces: () => [], project: () => null, session: () => null, host: 'mac', links: () => rows })

  it('pulls the job host when its copy lacks the row: linked once the pull brings it, the job host\'s word when it does not, and "could not be asked" when the pull fails or is late', async () => {
    const rows: typeof row[] = []
    const facts = factsWith(rows)
    expect(await checkLinked(facts, sides[0], sides[1], 'box', async () => (rows.push(row), []))).toBe('linked')
    rows.length = 0
    expect(await checkLinked(facts, sides[0], sides[1], 'box', async () => [])).toBe('not-linked')
    const quick = { pullMs: 30, pauseMs: 5 }
    expect(await checkLinked(facts, sides[0], sides[1], 'box', async () => [{ host: 'box' }], quick)).toBe('unasked')
    expect(await checkLinked(facts, sides[0], sides[1], 'box', async () => { throw new Error('host offline') }, quick)).toBe('unasked')
    expect(await checkLinked(facts, sides[0], sides[1], 'box', () => new Promise(() => {}), quick)).toBe('unasked')
    // This host's own rows: no pull, its word stands.
    expect(await checkLinked({ ...facts, host: 'box' }, sides[0], sides[1], 'box', async () => { throw new Error('never asked') })).toBe('not-linked')
    expect(unaskedWords('baseheroui', 'Unify', 'The box')).toBe('refused: The box keeps the links of Unify and could not be asked whether baseheroui is linked to it; nothing was started. Retry in a moment.')
    expect(unaskedWords('baseheroui', 'Unify', 'The box')).not.toMatch(/he links them/)
  })

  it('waits for a link that has not arrived: a job host that cannot be asked is asked again, three times in all, and its own "not linked" ends the wait at once', async () => {
    const rows: typeof row[] = []
    const facts = factsWith(rows)
    const quick = { pullMs: 30, pauseMs: 5 }
    // Out of reach twice, then it answers with the row: the start goes on, and he never typed "Try again".
    let asks = 0
    const third = async () => {
      if (++asks < 3) throw new Error('host offline')
      rows.push(row)
      return []
    }
    expect(await checkLinked(facts, sides[0], sides[1], 'box', third, quick)).toBe('linked')
    expect(asks).toBe(3)
    // The tell lands during the pause: the rows are read again before the next ask, so there is none.
    rows.length = 0
    asks = 0
    const told = async () => {
      asks++
      setTimeout(() => rows.push(row), 1)
      return [{ host: 'box' }]
    }
    expect(await checkLinked(facts, sides[0], sides[1], 'box', told, { pullMs: 30, pauseMs: 25 })).toBe('linked')
    expect(asks).toBe(1)
    // Never reachable: three asks, then the refusal that names the host.
    rows.length = 0
    asks = 0
    expect(await checkLinked(facts, sides[0], sides[1], 'box', async () => { asks++; throw new Error('host offline') }, quick)).toBe('unasked')
    expect(asks).toBe(LINK_WAIT.tries)
    // The job host answered and holds no such row: its word, with no second ask.
    asks = 0
    expect(await checkLinked(facts, sides[0], sides[1], 'box', async () => (asks++, []), quick)).toBe('not-linked')
    expect(asks).toBe(1)
    // The whole wait stays inside one tool call.
    expect(LINK_WAIT.tries * LINK_WAIT.pullMs + (LINK_WAIT.tries - 1) * LINK_WAIT.pauseMs).toBeLessThanOrEqual(10_000)
  })

  it("a host this one dialed coming back is heard, as one that dialed it is", async () => {
    let up: ((id: string) => void) | null = null
    const host = makeHost(MAC, [links])
    const deps = { peers: { onLinkUp: (fn: (id: string) => void) => ((up = fn), () => {}), get: () => undefined, all: () => [] } }
    const work = startWork({ db: host.db, store: host.store, registry: host.registry, environmentId: 'env_x', dataDir: host.dir, log: () => {}, ...deps } as never, [])
    const heard: string[] = []
    hostReadOf(work.ctx)!.onReach!((id) => heard.push(id))
    up!('box')
    expect(heard).toEqual(['box'])
    work.close()
  })
})

describe('the wire', () => {
  it('a Work ask leaves firstMessage empty, and a start with no message and no Work ask is refused', () => {
    expect(ThreadStartArgsSchema.safeParse(workAskArgs({ kind: 'probe', sector: 'purdue', workspaceLinkId: null, workspaceName: 'purdue' })).success).toBe(true)
    expect(ThreadStartArgsSchema.safeParse({ ...workAskArgs({ kind: 'probe', sector: null, workspaceLinkId: null, workspaceName: null }), firstMessage: 'hello' }).success).toBe(false)
    expect(ThreadStartArgsSchema.safeParse({ threadType: 'chat', provider: 'claude', firstMessage: '', cwd: '/' }).success).toBe(false)
    expect(ThreadStartArgsSchema.safeParse({ threadType: 'chat', provider: 'claude', firstMessage: 'hello', cwd: '/' }).success).toBe(true)
    // what a build from before Work makes of the same args
    expect(OldThreadStartArgs.safeParse(workAskArgs({ kind: 'probe', sector: 'purdue', workspaceLinkId: null, workspaceName: 'purdue' })).success).toBe(false)
  })

  it('a Work spawn leaves task empty, and a spawn with no task and no Work home is refused, here and by a build from before Work', () => {
    const base = { provider: 'claude', model: 'm', reasoning: 'medium', context1m: false, agentType: 'explorer', title: 't', useWorktree: false, cwd: '/' }
    const work = { sector: 'purdue', workspaceLinkId: null, workspaceName: 'Purdue', task: 'tally' }
    expect(ThreadSpawnArgsSchema.safeParse({ ...base, task: '', work }).success).toBe(true)
    expect(ThreadSpawnArgsSchema.safeParse({ ...base, task: 'tally', work }).success).toBe(false)
    expect(ThreadSpawnArgsSchema.safeParse({ ...base, task: '' }).success).toBe(false)
    expect(ThreadSpawnArgsSchema.safeParse({ ...base, task: 'tally' }).success).toBe(true)
    expect(OldThreadSpawnArgs.safeParse({ ...base, task: '', work }).success).toBe(false)
  })
})

describe('ctx.peer: a Work tool on one host calls the same module on another', () => {
  const setUp = async (): Promise<{ box: Host; mac: Host; thread: SessionMeta; workspaceId: string }> => {
    const box = makeHost(BOX, [office])
    const mac = makeHost(MAC, [office])
    serveOn(mac)
    const workspaceId = await workWorkspace(box, 'purdue')
    const thread = await box.registry.create({ threadType: 'chat', workspaceId })
    return { box, mac, thread, workspaceId }
  }
  const call = (box: Host, thread: SessionMeta, args: Record<string, unknown>) => box.work.tools.call(box.registry.get(thread.id)!, 'office_range_write', args, new AbortController().signal)

  it('runs there when the workspace may use that host, as a remote caller with what the bridge policy allows', async () => {
    const { box, mac, thread, workspaceId } = await setUp()
    box.work.ctx.settings.set(workspaceId, { mayUseDesktop: [MAC] })
    const result = await call(box, thread, { range: 'A1:B2' })
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({ wrote: 'A1:B2', on: MAC })
    expect(seen).toEqual([{ host: MAC, method: 'work.office.rangeWrite', by: { kind: 'remote', caps: ['read', 'operate'], peer: BOX }, params: { range: 'A1:B2' } }])
    void mac
  })

  it("a far writer's unknown outcome crosses the Work reply as itself, never a sentence (Sol R14-S1)", async () => {
    const { box, mac, thread, workspaceId } = await setUp()
    box.work.ctx.settings.set(workspaceId, { mayUseDesktop: [MAC] })
    // The far host's write lost its VM reply: the caller gets the loss as its own kind, so its catch keeps the
    // forward record under the op id it sent, never "Nothing changed; press again".
    const err = await call(box, thread, { range: 'lost' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(OpLost)
    expect(String((err as Error).message)).toContain('The Windows VM is unreachable')
    void mac
  })

  it('is refused when the workspace\'s mayUseDesktop lacks that host, and nothing reaches it', async () => {
    const { box, thread, workspaceId } = await setUp()
    // His limit, set to no computer at all: nothing stored is no limit.
    box.work.ctx.settings.set(workspaceId, { mayUseDesktop: [] })
    await expect(call(box, thread, { range: 'A1' })).rejects.toThrow(/may not use that host's desktop \(its Work settings name no host\)/)
    box.work.ctx.settings.set(workspaceId, { mayUseDesktop: ['env_some_other_host'] })
    await expect(call(box, thread, { range: 'A1' })).rejects.toThrow(/may not use that host's desktop/)
    expect(seen).toEqual([])
    // a Work Chat has no workspace to be given one
    const chat = await box.registry.create({ scope: 'work', threadType: 'chat', workspaceId: null })
    await expect(call(box, chat, { range: 'A1' })).rejects.toThrow(/in no job, so it may use no other computer's desktop/)
  })

  it("a host's own read (the digest's count across hosts) needs no thread and no workspace, lists the hosts it can reach, and is held to the far host's bridge policy as a read", async () => {
    const { box, mac } = await setUp()
    const far = hostReadOf(box.work.ctx)!
    expect(far.hosts()).toEqual([MAC])
    // A host that dialed this one (a PC with no saved link here) is named by the name it registered with.
    expect(far.name?.(MAC)).toBe(`registered ${MAC}`)
    expect(await far.read(MAC, 'office', 'rangeRead', { range: 'A1' })).toMatchObject({ on: MAC })
    expect(seen).toEqual([{ host: MAC, method: 'work.office.rangeRead', by: { kind: 'remote', caps: ['read', 'operate'], peer: BOX }, params: { range: 'A1' } }])
    // only what the policy allows: read alone still answers a read, off refuses it
    mac.policy = 'read'
    expect(await far.read(MAC, 'office', 'rangeRead', { range: 'A1' })).toMatchObject({ on: MAC })
    mac.policy = 'off'
    await expect(far.read(MAC, 'office', 'rangeRead', { range: 'A1' })).rejects.toThrow(/bridge is off for that host/)
  })

  it('is refused by the far host\'s bridge policy, and never carries the press', async () => {
    const { box, mac, thread, workspaceId } = await setUp()
    box.work.ctx.settings.set(workspaceId, { mayUseDesktop: [MAC] })
    mac.policy = 'off'
    await expect(call(box, thread, { range: 'A1' })).rejects.toThrow(/bridge is off for that host/)
    mac.policy = 'read'
    await expect(call(box, thread, { range: 'A1' })).rejects.toThrow(/policy for that host is "read", and work.office.rangeWrite needs operate/)
    expect(JSON.parse(((await call(box, thread, { range: 'A1', verb: 'rangeRead' })).content[0] as { text: string }).text)).toMatchObject({ on: MAC })
    mac.policy = 'full'
    await expect(call(box, thread, { range: 'A1', verb: 'send' })).rejects.toThrow(/needs approve, which no call from another host carries/)
    await expect(call(box, thread, { range: 'A1', verb: 'signIn' })).rejects.toThrow(/needs local/)
    await expect(call(box, thread, { range: 'A1', verb: 'nothing' })).rejects.toThrow(/unknown Work method: work.office.nothing/)
    await expect(call(box, thread, { range: 'A1', verb: 'elsewhere' })).rejects.toThrow(/not built: work.office.elsewhere/)
    expect(seen.map((s) => s.method)).toEqual(['work.office.rangeRead'])
    expect(peerCaps('full')).not.toContain('approve')
  })

  it('is refused by a far host with Work off, by one from before Work, and when called off a tool\'s ctx', async () => {
    const { box, mac, thread, workspaceId } = await setUp()
    box.work.ctx.settings.set(workspaceId, { mayUseDesktop: [MAC] })
    mac.store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: false }))
    await expect(call(box, thread, { range: 'A1' })).rejects.toThrow(WORK_OFF)
    mac.old = true
    await expect(call(box, thread, { range: 'A1' })).rejects.toThrow()
    expect(mac.registry.list()).toEqual([])
    // the context alone names no thread, so no workspace: refused before anything is sent
    await expect(box.work.ctx.peer(MAC).call('office', 'rangeWrite', {})).rejects.toThrow(/called on a tool's own ctx/)
    const detached = box.work.ctx.peer
    await expect(detached(MAC).call('office', 'rangeWrite', {})).rejects.toThrow(/called on a tool's own ctx/)
    expect(seen).toEqual([])
  })

  it("takes a workspace's Files pane in a thread's place: his window's press, under the same two gates, and no other owner", async () => {
    const { box, workspaceId } = await setUp()
    const pane = { scope: { sessionId: filesPaneOf(workspaceId), workspaceId } }
    const asPane = (scope: { sessionId: string; workspaceId: string | null }) => box.work.ctx.peer.call({ scope }, MAC).call('office', 'rangeRead', { range: 'A1' })
    // The workspace's own say first, as for a thread.
    box.work.ctx.settings.set(workspaceId, { mayUseDesktop: [] })
    await expect(asPane(pane.scope)).rejects.toThrow(/may not use that host's desktop/)
    box.work.ctx.settings.set(workspaceId, { mayUseDesktop: [MAC] })
    expect(await asPane(pane.scope)).toMatchObject({ on: MAC })
    expect(seen.at(-1)).toMatchObject({ host: MAC, method: 'work.office.rangeRead', by: { kind: 'remote', peer: BOX } })
    // A pane that names another workspace than its own, a pane of no Work workspace here, and a Mail pane are no caller.
    await expect(asPane({ sessionId: filesPaneOf(workspaceId), workspaceId: 'another' })).rejects.toThrow(/carries no job/)
    await expect(asPane({ sessionId: filesPaneOf('nope'), workspaceId: 'nope' })).rejects.toThrow(/carries no job/)
    await expect(asPane({ sessionId: mailPaneOf(workspaceId), workspaceId })).rejects.toThrow(/carries no job/)
  })

  it('the real module list answers a method no pillar has built as not built', async () => {
    await loadWorkModules()
    const box = makeHost(BOX, WORK_MODULES)
    const mac = makeHost(MAC, WORK_MODULES)
    await expect(servePeerWork({ ctx: mac.work.ctx, modules: WORK_MODULES, policyOf: () => 'full' }, BOX, { kind: 'call', module: 'office', verb: 'rangeWrite', args: {} })).rejects.toThrow(/unknown Work method: work.office.rangeWrite/)
    await expect(servePeerWork({ ctx: mac.work.ctx, modules: WORK_MODULES, policyOf: () => 'full' }, BOX, { kind: 'call', module: 'nope', verb: 'x', args: {} })).rejects.toThrow(/unknown Work method/)
    void box
  })
})

describe('a move: would the other host keep the thread a Work thread', () => {
  it('a host that knows Work says so for its workspace of the job, and says why not', async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [])
    const purdueBox = await workWorkspace(box, 'purdue')
    const thread = await box.registry.create({ threadType: 'chat', workspaceId: purdueBox })
    const gate = box.registry.workMove!
    expect(await gate.refusal(MAC, box.registry.get(thread.id)!)).toMatch(/this computer has no workspace for purdue/)
    await workWorkspace(mac, 'purdue')
    expect(await gate.refusal(MAC, box.registry.get(thread.id)!)).toBeNull()
    // The sector wins even when a different job holds the old path.
    mac.db.prepare(`UPDATE workspaces SET sector = 'cosmic', name = 'cosmic' WHERE kind = 'work'`).run()
    mkdirSync(join(mac.dir, 'Work', 'purdue-elsewhere'), { recursive: true })
    await mac.registry.createWorkspace(join(mac.dir, 'Work', 'purdue-elsewhere'), 'purdue elsewhere', { kind: 'work', sector: 'purdue' })
    expect(await gate.refusal(MAC, box.registry.get(thread.id)!)).toBeNull()
    // and with no folder there at all for it to land in
    mac.db.prepare(`DELETE FROM workspaces WHERE name = 'cosmic'`).run()
    expect(await gate.refusal(MAC, box.registry.get(thread.id)!)).toBeNull()
    mac.db.prepare(`UPDATE workspaces SET path = ? WHERE name = 'purdue elsewhere'`).run(join(mac.dir, 'Work', 'purdue'))
    expect(await gate.refusal(MAC, box.registry.get(thread.id)!)).toBeNull()
    mac.store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: false }))
    expect(await gate.refusal(MAC, box.registry.get(thread.id)!)).toBe(`Work is off on ${MAC}.`)
    expect(mac.registry.list()).toEqual([])
  })

  it('a host from before Work cannot answer, and that is the refusal', async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [], { old: true })
    const thread = await box.registry.create({ threadType: 'chat', workspaceId: await workWorkspace(box, 'purdue') })
    expect(await box.registry.workMove!.refusal(MAC, box.registry.get(thread.id)!)).toMatch(/does not answer for Work .* The thread would lose its job there\./)
    expect(mac.registry.list()).toEqual([])
    // an answer that is not Work's is one too (a build that answered thread.start some other way)
    expect(await moveRefusal(async () => ({ sessionId: 's1' }) as never, { sector: 'purdue', workspaceLinkId: null, workspaceName: 'purdue', workspacePath: null }, 'The Mac')).toMatch(/runs an older build/)
  })

  it('requires a current project answer from the named computer on a protected move only', async () => {
    const home = { sector: 'purdue', workspaceLinkId: null, workspaceName: 'purdue', workspacePath: null }
    const old = async () => ({ work: { enabled: true, home: true } })
    expect(await moveRefusal(old, home, 'The Mac')).toBeNull()
    expect(await moveRefusal(old, home, 'The Mac', true)).toContain('Update Docket on The Mac')
    expect(await moveRefusal(async () => ({ work: { enabled: true, home: true, projectMove: 1 } }), home, 'The Mac', true)).toBeNull()
  })

  it('a host out of reach is a refusal, and the freeze the registry made is lifted in the database', async () => {
    const box = makeHost(BOX, [])
    const thread = await box.registry.create({ threadType: 'chat', workspaceId: await workWorkspace(box, 'purdue') })
    await vi.waitFor(() => expect(box.registry.moveBlocker(thread.id)).toBeNull())
    const freeze = (ids: string[]): void => void box.db.prepare(`UPDATE sessions SET moving_to = ?, move_id = 'm1' WHERE id = ?`).run(MAC, ids[0])
    await expect(box.registry.freezeForMove(thread.id, freeze)).rejects.toThrow(/this thread stays here: .*host offline/)
    expect((box.db.prepare(`SELECT moving_to FROM sessions WHERE id = ?`).get(thread.id) as { moving_to: string | null }).moving_to).toBeNull()
    await box.registry.send(thread.id, 'still here')
  })
})
