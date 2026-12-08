import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { Capability } from '@shared/capabilities'
import { ThreadSpawnArgsSchema, ThreadStartArgsSchema, workAskArgs, type CrossHostCallParams, type CrossHostPeerMethod } from '@shared/contract-crosshost'
import type { MacBridgePolicy } from '@shared/contract-macbridge'
import type { SessionMeta } from '@shared/events'
import { filesPaneOf, handled, mailPaneOf, NOT_HANDLED, WORK_SETTING_KEY, type WorkScope } from '@shared/work'
import { appStartThread, appToolsMcp, setAppCrossHost, setAppToolsRegistry } from '../apptools'
import { CrossHostAgents } from '../crossHostAgents'
import { openDb, Store } from '../db'
import type { DriverCtx, DriverHandle } from '../drivers/types'
import { cancelMirrors } from '../mirror'
import { farWorkHomeOf, orchSpawnAgent, scopeFactsOf, setCrossHostAgents, setOrchestrationRegistry } from '../orchestration'
import { CrossHostThreads } from '../remote/crossHostThreads'
import type { HostTransport } from '../remote/hostLinks'
import { SessionRegistry } from '../sessions'
import { startWork, type Work } from './ctx'
import { loadWorkModules, WORK_MODULES, type ToolCtx, type WorkModule } from './modules'
import { moveRefusal, peerCaps, servePeerWork, hostReadOf } from './peer'
import { WORK_PREAMBLE_HEADING } from './preamble'
import { checkLinked, LINK_WAIT, setLinkSource, WORK_OFF } from './scope'
import { addLink, allLinks, dropLink, ensureLinksRows } from './links/store'
import { codeHostsOf, links, pullLinks, setLink, tellCodeHost } from './links'
import { unaskedWords } from './links/rule'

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
}
const hosts = new Map<string, Host>()
let root: string

/** The schema a build from before Work reads thread.start with: a message is required, and `work` is a key it does not know. */
const OldThreadStartArgs = z.object({ threadType: z.string(), provider: z.string(), firstMessage: z.string().min(1).max(200_000), cwd: z.string(), title: z.string().optional(), model: z.string().optional(), reasoning: z.string().optional() })

/** The schema a build from before Work reads thread.spawn with: a task is required, and `work` is a key it does not know. */
const OldThreadSpawnArgs = z.object({ provider: z.string(), model: z.string(), task: z.string().min(1).max(200_000), cwd: z.string(), title: z.string() })

const linkFrom = (from: string): HostTransport => ({
  reachable: () => [...hosts.keys()].filter((id) => id !== from).map((id) => ({ id, via: 'registered' as const })),
  via: (id) => (hosts.has(id) && id !== from ? 'registered' : null),
  refusal: (id) => (hosts.has(id) && id !== from ? null : `host offline: ${id} has no live link to this host`),
  async call<T>(id: string, method: string, params: unknown): Promise<T> {
    const far = hosts.get(id)!
    // over the wire: what arrives is what JSON carried
    const wire = JSON.parse(JSON.stringify(params)) as CrossHostCallParams
    if (far.old && method === 'thread.spawn') {
      const args = OldThreadSpawnArgs.parse(wire.args)
      const child = await far.registry.startWith({ provider: 'claude', cwd: far.dir, parentId: wire.caller.sessionId }, args.task)
      return { sessionId: child.id, title: child.title, cwd: child.cwd, projectId: null } as T
    }
    if (far.old && method === 'thread.start') {
      const args = OldThreadStartArgs.parse(wire.args)
      const thread = await far.registry.startWith({ threadType: 'chat', provider: 'claude', cwd: far.dir, workspaceId: null, startedBy: wire.caller.sessionId }, args.firstMessage)
      return { sessionId: thread.id, title: thread.title, cwd: thread.cwd, projectId: null } as T
    }
    return (await far.threads.handle(method as CrossHostPeerMethod, wire, { from, deadlineAt: Date.now() + 60_000 })) as T
  }
})

function makeHost(id: string, modules: WorkModule[], opts: { work?: boolean; old?: boolean } = {}): Host {
  const dir = join(root, id === BOX ? 'box' : 'mac')
  mkdirSync(dir, { recursive: true })
  const db = openDb(join(dir, 'app.db'))
  const store = new Store(db)
  store.setSetting('workspace.root', dir)
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: opts.work !== false }))
  const registry = new SessionRegistry(store)
  const threads = new CrossHostThreads({
    environmentId: id,
    store,
    registry,
    environments: () => [...hosts.keys()].filter((e) => e !== id).map((e) => ({ id: e, name: e === BOX ? 'The box' : 'The Mac' })),
    link: () => null,
    pathMap: () => ({ roots: {}, prefixes: {} }),
    workRoot: () => dir,
    log: () => {}
  })
  const host: Host = { id, dir, db, store, registry, threads, work: null as never, policy: 'read+run', old: opts.old === true }
  const agents = new CrossHostAgents({ environmentId: id, store, sessions: { get: (sid) => registry.get(sid), append: () => {}, deliverAgentReport: () => {} }, links: linkFrom(id), macPeerOf: () => null, workRoot: () => dir, workHomeOf: (s) => farWorkHomeOf(scopeFactsOf(registry), s), log: () => {} })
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
  rmSync(root, { recursive: true, force: true })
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
    const far = mac.registry.list().find((s) => s.startedBy === caller.id)!
    expect(started.threadId).toBe(`${MAC}:${far.id}`)
    expect(far).toMatchObject({ scope: 'work', workspaceId: purdueMac, threadType: 'chat', projectId: null })
    expect(sent.get(far.id)?.[0]).toContain(WORK_PREAMBLE_HEADING)
    expect(sent.get(far.id)?.[0]).toContain("Another of the owner's Work threads started this one")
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

  it('refused, with nothing started, by a host with Work off, with no workspace for the job, and for a project plan', async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [])
    actAs(box)
    const purdueBox = await workWorkspace(box, 'purdue')
    const caller = await box.registry.startWith({ threadType: 'chat', workspaceId: purdueBox }, 'go')
    expect(await start(box, caller)).toMatch(/^refused: that host did not take the thread as a Work thread \(this host has no Work workspace for purdue\)/)
    expect(await start(box, caller, { threadType: 'project-plan' })).toMatch(/^refused: a Work thread is a chat, a research, a planning or an implementation thread/)
    await workWorkspace(mac, 'purdue')
    mac.store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: false }))
    expect(await start(box, caller)).toMatch(new RegExp(`\\(${WORK_OFF}\\)`))
    expect(mac.registry.list()).toEqual([])
  })

  it('a host from before Work refuses it: the message is not where that build looks, so it starts no code thread', async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [], { old: true })
    actAs(box)
    const purdueBox = await workWorkspace(box, 'purdue')
    const caller = await box.registry.startWith({ threadType: 'chat', workspaceId: purdueBox }, 'go')
    expect(await start(box, caller)).toMatch(/^refused: that host did not take the thread as a Work thread/)
    expect(mac.registry.list()).toEqual([])
    // the same old host takes a code thread's start as it always did
    const { id: projectId } = await box.registry.createProject((await box.registry.createWorkspace(box.dir)).id, 'main', 'local')
    const code = await box.registry.startWith({ threadType: 'chat', projectId }, 'go')
    expect(await start(box, code)).toMatchObject({ host: MAC })
    expect(mac.registry.list()).toHaveLength(1)
    expect(mac.registry.list()[0].scope).toBeUndefined()
  })

  it("spawn_agent with a host makes the child a Work thread of that host's own workspace for the job, its parent the caller", async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [])
    const macPurdue = await workWorkspace(mac, 'Purdue RecWell', 'purdue')
    actAs(box)
    const caller = await box.registry.startWith({ threadType: 'chat', workspaceId: await workWorkspace(box, 'purdue') }, 'go')
    const answer = JSON.parse(await orchSpawnAgent(box.registry.get(caller.id)!, { task: 'tally the budget on the mac', model: 'claude-opus-5-5', provider: 'claude', agentType: 'implementer', environmentId: MAC }))
    expect(answer).toMatchObject({ host: MAC })
    const [child] = mac.registry.list()
    expect(child).toMatchObject({ scope: 'work', workspaceId: macPurdue, parentId: caller.id, projectId: null, cwd: join(mac.dir, 'Work', 'Purdue RecWell') })
    // its first message opens with the Work preamble a child gets: the task is the owner's work passed on
    await vi.waitFor(() => expect(sent.get(child.id)?.[0]).toBeDefined())
    expect(sent.get(child.id)?.[0]).toContain(WORK_PREAMBLE_HEADING)
    expect(sent.get(child.id)?.[0]).toContain("Another of the owner's Work threads started this one")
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
    await expect(agentsOf(box).startThread(box.registry.get(caller.id)!, MAC, { threadType: 'chat', provider: 'claude', firstMessage: 'as a code thread', cwd: '/' })).rejects.toThrow(/only as a Work thread/)
    expect((await agentsOf(box).adopt(box.registry.get(caller.id)!, [`${MAC}:abc`])).adopted).toEqual([])
    expect(mac.registry.list()).toEqual([])
  })

  it('a Work thread on a host joins no batch of another host', async () => {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [])
    const work = await mac.registry.create({ threadType: 'chat', workspaceId: await workWorkspace(mac, 'purdue') })
    const caller = { environmentId: BOX, sessionId: 'box-master', title: 'Master', permission: 'auto' as const }
    await expect(mac.threads.handle('thread.adopt', { caller, args: { sessionId: work.id, masterId: 'box-master' } }, { from: BOX, deadlineAt: Date.now() + 1000 })).rejects.toThrow(/it is a Work thread/)
    expect(mac.registry.get(work.id)?.masterId ?? null).toBeNull()
    void box
  })
})

describe('threads across a workspace link, on two hosts', () => {
  /** A job on the box linked to a code workspace on the Mac: the box's row and the Mac's copy. Both hosts read one source here, the rows of both. */
  async function linkedPair() {
    const box = makeHost(BOX, [])
    const mac = makeHost(MAC, [])
    actAs(box)
    const job = await workWorkspace(box, 'purdue')
    const codeDir = join(mac.dir, 'site')
    mkdirSync(codeDir, { recursive: true })
    // a git checkout: a marked thread in its project gets a worktree of it
    const git = (...args: string[]) => execFileSync('git', ['-C', codeDir, '-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { stdio: 'ignore' })
    git('init', '-q', '-b', 'master')
    writeFileSync(join(codeDir, 'README'), 'site\n')
    git('add', '.')
    git('commit', '-q', '-m', 'first')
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
    const far = mac.registry.list().find((s) => s.startedBy === master.id)!
    expect(far).toMatchObject({ masterId: master.id, projectId: project.id, linkFrom: { host: BOX, workspaceId: job, by: 'thread' } })
    // It keeps the code tools there: it lands on the Mac through its own merge_branch.
    setAppToolsRegistry(mac.registry)
    expect(Object.keys((appToolsMcp(far) as unknown as { instance: { _registeredTools: Record<string, unknown> } }).instance._registeredTools)).toContain('merge_branch')
    expect(agentsOf(box).batchChildren(master.id)).toEqual([expect.objectContaining({ environmentId: MAC, sessionId: far.id, masterId: master.id, linkCode: true })])
    // Its landing there is counted on the box (batch.test.ts "a code thread on another host lands there and is counted here").
    expect(agentsOf(box).landing(MAC, { from: MAC, sessionId: far.id, masterId: master.id, phase: 'ask', branch: 'tc/link-x', target: 'master', subjects: [] })).toEqual({ hold: false })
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
    expect(answer).toBe(`refused: project "box-project" is not a project of Site on this host. Its projects here: main (${project.id}), Offline mode (${second.id}).`)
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

  it('a code thread on the Mac starts a Work thread in the linked job on the box, stamped with where it came from; an unlinked one is refused', async () => {
    const { box, mac, job, code } = await linkedPair()
    actAs(mac)
    setLinkSource({ host: MAC, rows: () => [...allLinks(box.db), ...allLinks(mac.db)] })
    const caller = await mac.registry.startWith({ threadType: 'chat', workspaceId: code.id }, 'go')
    await appStartThread(mac.registry, mac.registry.get(caller.id)!, { threadType: 'research', provider: 'claude', firstMessage: 'what does the job say', environmentId: BOX, workspaceId: job })
    const far = box.registry.list().find((s) => s.startedBy === caller.id)!
    expect(far).toMatchObject({ scope: 'work', workspaceId: job, linkFrom: { host: MAC, workspaceId: code.id, by: 'thread' } })
    const lone = await mac.registry.createWorkspace(join(mac.dir), 'Lone')
    const loner = await mac.registry.startWith({ threadType: 'chat', workspaceId: lone.id }, 'go')
    expect(await appStartThread(mac.registry, mac.registry.get(loner.id)!, { threadType: 'chat', provider: 'claude', firstMessage: 'x', environmentId: BOX, workspaceId: job })).toMatch(/is not linked to purdue/)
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
  afterEach(() => setLinkSource({ host: '', rows: () => [] }))

  async function pair() {
    const box = makeHost(BOX, [links])
    const mac = makeHost(MAC, [links])
    actAs(box)
    const job = await workWorkspace(box, 'unify')
    const codeDir = join(mac.dir, 'baseheroui')
    mkdirSync(codeDir, { recursive: true })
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

  it('is refused when the workspace\'s mayUseDesktop lacks that host, and nothing reaches it', async () => {
    const { box, thread, workspaceId } = await setUp()
    await expect(call(box, thread, { range: 'A1' })).rejects.toThrow(/may not use that host's desktop \(its Work settings name no host\)/)
    box.work.ctx.settings.set(workspaceId, { mayUseDesktop: ['env_some_other_host'] })
    await expect(call(box, thread, { range: 'A1' })).rejects.toThrow(/may not use that host's desktop/)
    expect(seen).toEqual([])
    // a Work Chat has no workspace to be given one
    const chat = await box.registry.create({ scope: 'work', threadType: 'chat', workspaceId: null })
    await expect(call(box, chat, { range: 'A1' })).rejects.toThrow(/a Work Chat may use no other host's desktop/)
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
    await expect(asPane(pane.scope)).rejects.toThrow(/may not use that host's desktop/)
    box.work.ctx.settings.set(workspaceId, { mayUseDesktop: [MAC] })
    expect(await asPane(pane.scope)).toMatchObject({ on: MAC })
    expect(seen.at(-1)).toMatchObject({ host: MAC, method: 'work.office.rangeRead', by: { kind: 'remote', peer: BOX } })
    // A pane that names another workspace than its own, a pane of no Work workspace here, and a Mail pane are no caller.
    await expect(asPane({ sessionId: filesPaneOf(workspaceId), workspaceId: 'another' })).rejects.toThrow(/is not a Work thread/)
    await expect(asPane({ sessionId: filesPaneOf('nope'), workspaceId: 'nope' })).rejects.toThrow(/is not a Work thread/)
    await expect(asPane({ sessionId: mailPaneOf(workspaceId), workspaceId })).rejects.toThrow(/is not a Work thread/)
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
    expect(await gate.refusal(MAC, box.registry.get(thread.id)!)).toMatch(/this host has no Work workspace for purdue/)
    await workWorkspace(mac, 'purdue')
    expect(await gate.refusal(MAC, box.registry.get(thread.id)!)).toBeNull()
    // the job's workspace is there, but the thread's own folder, mapped onto that host, belongs to another job's:
    // the move's import lands by folder, so the thread would read the other job's add-ons
    mac.db.prepare(`UPDATE workspaces SET sector = 'cosmic', name = 'cosmic' WHERE kind = 'work'`).run()
    mkdirSync(join(mac.dir, 'Work', 'purdue-elsewhere'), { recursive: true })
    await mac.registry.createWorkspace(join(mac.dir, 'Work', 'purdue-elsewhere'), 'purdue elsewhere', { kind: 'work', sector: 'purdue' })
    expect(await gate.refusal(MAC, box.registry.get(thread.id)!)).toMatch(/the thread's folder lands in cosmic on this host, which is not the workspace for purdue \(purdue elsewhere\)/)
    // and with no folder there at all for it to land in
    mac.db.prepare(`DELETE FROM workspaces WHERE name = 'cosmic'`).run()
    expect(await gate.refusal(MAC, box.registry.get(thread.id)!)).toMatch(/has no folder for purdue elsewhere where the thread's own would land/)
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
    expect(await box.registry.workMove!.refusal(MAC, box.registry.get(thread.id)!)).toMatch(/does not answer for Work .* It would take the thread as a code thread\./)
    expect(mac.registry.list()).toEqual([])
    // an answer that is not Work's is one too (a build that answered thread.start some other way)
    expect(await moveRefusal(async () => ({ sessionId: 's1' }) as never, { sector: 'purdue', workspaceLinkId: null, workspaceName: 'purdue', workspacePath: null }, 'The Mac')).toMatch(/runs a build from before Work/)
  })

  it('a host out of reach is a refusal, and the freeze the registry made is lifted in the database', async () => {
    const box = makeHost(BOX, [])
    const thread = await box.registry.create({ threadType: 'chat', workspaceId: await workWorkspace(box, 'purdue') })
    await new Promise((r) => setTimeout(r, 0))
    const freeze = (ids: string[]): void => void box.db.prepare(`UPDATE sessions SET moving_to = ?, move_id = 'm1' WHERE id = ?`).run(MAC, ids[0])
    await expect(box.registry.freezeForMove(thread.id, freeze)).rejects.toThrow(/this Work thread stays here: .*host offline/)
    expect((box.db.prepare(`SELECT moving_to FROM sessions WHERE id = ?`).get(thread.id) as { moving_to: string | null }).moving_to).toBeNull()
    await box.registry.send(thread.id, 'still here')
  })
})
