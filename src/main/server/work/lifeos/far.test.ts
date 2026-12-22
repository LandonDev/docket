import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StandInRequest } from '@shared/contract-work-home'
import { WORK_SETTING_KEY } from '@shared/work'
import { AddonStore } from '../../addonStore'
import { AddonHost } from '../../addons/addonHost'
import type { AddonHostLink, AddonWireMessage, DownstreamTool } from '../../addons/addonWire'
import { visibleTools, workspaceIdOf } from '../../addons/scope'
import { wirePair } from '../../addons/testWire'
import { openDb, Store } from '../../db'
import { SessionRegistry } from '../../sessions'
import { startWork, type WorkPartDeps } from '../ctx'
import { jobFileLink, JOB_LIFEOS, TAKE_JOB_FILES } from '../files/jobLink'
import type { HomeRoute } from '../home'
import { mountStandInCalls } from '../home/calls'
import { standIns } from '../home/standIn'
import { links, pullLinks, serveLinkAsk } from '../links'
import { addLink, dropLink } from '../links/store'
import { outbox } from '../outbox'
import { outboxHostOf } from '../outbox/ctx'
import { hostReadOf, setHostRead } from '../peer'
import { lifeosHostOf, lifeosSeamsFor } from './ctx'
import { memoryDeviceToken } from './deviceToken'
import { FakeLifeos } from './fakeLifeos'
import { ENROLLED_CARRIED } from './keys'
import { lifeosHealth } from './health'
import { lifeos } from './index'

/*
 * A job's LifeOS on a computer that can make no key: two hosts, the box that keeps the job and holds its key and a
 * desktop signed in to LifeOS by a setup link, each with its own add-on host, over the real job link.
 */

vi.mock('../../drivers', () => ({ BUILT_IN_DRIVERS: {} }))

const MCP = 'https://lifeos-mcp.test/mcp'
const TOOLS: DownstreamTool[] = [
  { name: 'list_mail', description: 'Mail.', inputSchema: { type: 'object', properties: { limit: { type: 'number' } } }, readOnly: true, hints: { readOnly: true } },
  { name: 'draft_mail', description: 'A draft.', inputSchema: { type: 'object', properties: { subject: { type: 'string' }, origin: { type: 'object' } } } }
]
const peers = new Map<string, ReturnType<typeof jobFileLink>>()
let root: string
let kind: string
/** What the link does to a carried call: carries it, drops it before the box takes it, or loses the box's answer. */
let wire: 'up' | 'down' | 'lost'
let served: DownstreamTool[]

function makeHost(id: string, route: HomeRoute, enrolled: boolean) {
  const db = openDb(':memory:')
  const store = new Store(db)
  store.setSetting(WORK_SETTING_KEY, '{"enabled":true}')
  store.setSetting('workspace.root', join(root, id))
  const registry = new SessionRegistry(store)
  const addons = new AddonStore(db)
  const grants = new Map<string, Record<string, string>>()
  /** the calls that reached LifeOS's server from this computer, and the key each carried */
  const reached: { tool: string; args: Record<string, unknown>; key: string | undefined }[] = []
  const launched = new Set<string>()
  const spawnChild = (): AddonHostLink => {
    const [main, child] = wirePair<AddonWireMessage>()
    const run = (list: { id: string; specDigest: string }[]) => {
      launched.clear()
      for (const l of list) {
        launched.add(l.id)
        child.post({ t: 'event', event: { e: 'tools', addonId: l.id, specDigest: l.specDigest, tools: served } })
        child.post({ t: 'event', event: { e: 'status', addonId: l.id, status: grants.has(l.id) ? { state: 'ready', tools: served.length, at: 1 } : { state: 'needs-grant', tools: 0, at: 1 } } })
      }
    }
    let list: { id: string; specDigest: string }[] = []
    child.onMessage((m) => {
      if (m.t === 'start') (child.post({ t: 'ready', pid: 1 }), run((list = m.state.launches)))
      if (m.t === 'launches') run((list = m.launches))
      if (m.t === 'grants.drop') run(list)
      if (m.t === 'ask' && m.call.m === 'call') {
        reached.push({ tool: m.call.tool, args: m.call.arguments, key: grants.get(m.call.addonId)?.Authorization })
        child.post({ t: 'reply', id: m.id, ok: true, value: { content: [{ type: 'text', text: `${m.call.tool} from ${id}` }] } })
      }
    })
    return { wire: main, kill: () => {}, onExit: () => {} }
  }
  const addonHost = new AddonHost({ store: addons, spawnChild, grants: { read: async () => null }, platform: () => 'linux', baseEnv: async () => ({}), cwd: () => tmpdir() })
  const life = new FakeLifeos()
  life.enrolled = enrolled
  const tokens = memoryDeviceToken()
  tokens.write({ v: 1, token: life.device(), url: 'https://lifeos.test', at: 1 })
  lifeosSeamsFor.current = { transport: life, tokens, hasGrant: (row) => grants.has(row), address: { url: 'https://lifeos.test', mcpUrl: MCP }, hostName: id, session: { retryMs: [20], liveGraceMs: 60 } }
  const deps = {
    db, store, registry, environmentId: id, dataDir: root, homeRoute: route, addons, addonHost, log: vi.fn(),
    addonRpc: { handle: async (req: { method: string; params: { addon: never; id: string } }) => (req.method === 'addons.set' ? { addon: addons.set(req.params.addon, { kind: 'person' }) } : { removed: addons.remove(req.params.id) }) },
    addonGrants: { setFields: async (row: string, fields: Record<string, string>) => (grants.set(row, fields), addonHost.grantsChanged(row)), onAddonRemoved: (row: string) => grants.delete(row), onSecretChange: () => () => {}, view: () => null }
  } as unknown as WorkPartDeps
  deps.whileOn = () => {}
  const work = mountStandInCalls(startWork(deps, [lifeos, links, outbox]), deps)
  // The Outbox reads the address at each call, on both computers.
  lifeosSeamsFor.current = { address: { url: 'https://lifeos.test', mcpUrl: MCP } }
  const folders = jobFileLink(work.ctx, deps, async (host, verb, ticket) => {
    if (verb === JOB_LIFEOS && wire === 'down') throw new Error('That computer is not connected.')
    const answer = await peers.get(host)!.receive(id, verb, ticket)
    if (verb === JOB_LIFEOS && wire === 'lost') throw new Error('no answer in time')
    return answer
  })
  peers.set(id, folders)
  return { id, db, store, registry, addons, addonHost, grants, reached, launched, life, work, ctx: work.ctx, folders, deps }
}
type Host = ReturnType<typeof makeHost>
let box: Host, desk: Host
let job: string

async function repo(at: Host, name: string) {
  const path = join(root, `${at.id}-${name}`)
  mkdirSync(path, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-C', path, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args])
  git('init', '-q', '-b', 'master')
  git('commit', '-qm', 'first', '--allow-empty')
  const { id } = await at.registry.createWorkspace(path, name)
  at.store.setWorkspaceLink(id, `wl_${name}`)
  return id
}
const standIn = (sector = 'cosmic') => standIns(desk.ctx).ensure({ sector }, 'box')
const lifeosRow = (at: Host, workspaceId: string) => at.addons.byName(workspaceId, 'lifeos')!
const stateOf = (at: Host, workspaceId: string) => at.addons.status()[lifeosRow(at, workspaceId).id]?.state
/** A tool as a thread calls it: by what its scope lists, through the add-on host's gate. */
async function use(sessionId: string, tool: string, args: Record<string, unknown> = {}) {
  const session = desk.registry.get(sessionId)!
  const hit = visibleTools(desk.addons, workspaceIdOf(desk.registry, session)).find((t) => t.tool.name === tool)
  if (!hit) return { text: 'not listed', error: true }
  const r = await desk.addonHost.call(hit.row.id, tool, args, { sessionId, work: session.scope === 'work' })
  return { text: (r.content as { text?: string }[]).map((c) => c.text ?? '').join(' '), error: r.isError === true }
}
const workThread = async (sector?: string) => (await desk.registry.create({ threadType: 'chat', workspaceId: (await standIn(sector)).id }, { eager: false })).id

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'far-lifeos-'))
  vi.stubEnv('HOME', root)
  kind = 'own'
  wire = 'up'
  served = TOOLS
  box = makeHost('box', { box: true, ownHost: () => true, ownedPeer: (id) => id === 'desk' && kind === 'own', kind: () => 'own' }, false)
  const ask = async (method: string, req: StandInRequest) => {
    if (method === 'work.home.list') return ((await box.work.handle({ id: 'h', method, params: {} }, { kind: 'local' })) as { result: unknown }).result
    return standIns(box.ctx).receive(req, { kind: 'remote', audience: 'client', caps: ['admin'], keyId: 'owned', name: 'Desk' }, 'desk')
  }
  const line = { id: 'box', get connected() { return wire !== 'down' }, env: { name: 'The box' }, request: ask as never }
  desk = makeHost('desk', { box: false, ownHost: () => true, link: () => line, name: () => 'The box' }, true)
  const signal = new AbortController().signal
  setHostRead(desk.ctx, { ...hostReadOf(desk.ctx)!, hosts: () => ['box'], link: (async (_: string, op: { op: 'rows' }) => serveLinkAsk(box.ctx, 'desk', op, signal)) as never })
  for (const h of [box, desk]) {
    await h.addonHost.start()
    await vi.waitFor(() => expect(h.ctx.lifeos.connected()).toBe(true))
  }
  job = (await box.work.createWorkspace({ sector: 'cosmic', name: 'Cosmic' }, { kind: 'local', caps: ['admin'] })).id
  await lifeosHostOf(box.ctx)!.reconcile()
  await vi.waitFor(() => expect(stateOf(box, job)).toBe('ready'))
})
afterEach(async () => {
  for (const h of [desk, box]) {
    h.work.close()
    await h.addonHost.stop()
    await h.registry.close()
    h.db.close()
  }
  peers.clear()
  lifeosSeamsFor.current = null
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

describe("a job's LifeOS on a computer that can make no key", () => {
  it('is there from the first turn: the home lists the tools and answers the call under its own key, and no key comes here', async () => {
    const id = await workThread()
    const row = lifeosRow(desk, desk.registry.get(id)!.workspaceId!)
    expect(desk.addons.status()[row.id]).toMatchObject({ state: 'ready', tools: 2 })
    expect(desk.addons.tools(row.id)!.tools).toEqual(box.addons.tools(lifeosRow(box, job).id)!.tools)
    expect(await use(id, 'list_mail', { limit: 3 })).toEqual({ text: 'list_mail from box', error: false })
    expect(box.reached).toEqual([{ tool: 'list_mail', args: { limit: 3 }, key: expect.stringMatching(/^Bearer lob_/) }])
    // Nothing of the key is here, no client of LifeOS's server runs here, and LifeOS was asked for a key once.
    expect([desk.grants.size, desk.launched.has(row.id), desk.reached.length]).toEqual([0, false, 0])
    expect(desk.life.calls.filter((c) => c.fn === 'bots:mint')).toHaveLength(1)
  })

  it('holds a draft at the home, named with the computer it came from, and says where it waits', async () => {
    const id = await workThread()
    const said = await use(id, 'draft_mail', { subject: 'Hi', origin: { app: 'tempcode', threadId: 'another', host: 'desk' } })
    expect(said.text).toContain("It waits for the owner's press in the Outbox on ")
    expect(box.reached[0]!.args).toEqual({ subject: 'Hi', origin: { app: 'tempcode', threadId: `desk:${id}`, host: 'box', workspaceId: job } })
  })

  it("outbox_list there shows what waits for the thread at the home, names that computer, and never says nothing waits when it cannot tell", async () => {
    const id = await workThread()
    const other = await workThread()
    const list = async (sessionId: string, args = {}) => ((await desk.work.tools.call(desk.registry.get(sessionId)!, 'outbox_list', args, new AbortController().signal)).content[0] as { text: string }).text
    const held = outboxHostOf(box.ctx)!.outbox.lifeos as unknown as { took(what: 'mail', rows: unknown[]): Promise<void> }
    const mail = (key: string, threadId: string) => ({
      _id: key, _creationTime: 1, status: 'draft', sector: 'cosmic', origin: { app: 'tempcode', threadId, host: 'box', workspaceId: job },
      message: { kind: 'mail', accountId: 'a', to: [{ address: 'ana@cosmic.test' }], cc: [], bcc: [], subject: `Mail ${key}`, html: '', text: 'Hi' }
    })
    // LifeOS has not answered the home yet: what waits there is unknown, and said so in one line.
    ;(held as unknown as { first: { mail: boolean } }).first.mail = true
    expect(await list(id)).toMatch(/^\S.* keeps this job, and what waits there for this thread could not be read: LifeOS has not answered it yet\.$/)
    await held.took('mail', [])
    expect(await list(id)).toMatch(/^Nothing waits in the Outbox for this thread, here or on .+\.$/)
    await held.took('mail', [mail('m1', `desk:${id}`), mail('m2', `desk:${other}`), mail('m3', id)])
    const mine = await list(id)
    expect(mine.split('\n')).toEqual([
      expect.stringMatching(/^mail:m1 on \S.* · .*Mail m1.* · held · this thread$/),
      expect.stringMatching(/^The owner presses what waits on .+ in the Outbox there: outbox_request here cannot ask for it\.$/)
    ])
    const all = await list(id, { scope: 'workspace' })
    expect(all).toMatch(/mail:m2 on .* · another thread/)
    // A row of another computer is no row of this one: the card is refused in words, and nothing is asked.
    const ref = mine.split(' · ')[0]!
    expect(await desk.work.tools.call(desk.registry.get(id)!, 'outbox_request', { items: [{ ref, do: 'send' }] }, new AbortController().signal)).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('waits on another computer') }] })
    wire = 'down'
    const away = await list(id)
    expect(away).toMatch(/keeps this job, and what waits there for this thread could not be read: it did not answer\.$/)
    expect(away).not.toContain('Nothing waits')
  })

  it("serves the plain thread of a repo the home's own rows link to the job, and refuses it once he unlinks it there", async () => {
    const there = await repo(box, 'site')
    const here = await repo(desk, 'site')
    const pair = { workHost: 'box', workWorkspaceId: job, workName: 'Cosmic', workSector: 'cosmic', codeHost: 'box', codeWorkspaceId: there, codeLinkId: 'wl_site', codeName: 'site' }
    addLink(box.db, pair)
    await pullLinks(desk.ctx, 'box')
    await standIn()
    const id = (await desk.registry.create({ threadType: 'chat', workspaceId: here }, { eager: false })).id
    expect(await use(id, 'list_mail')).toEqual({ text: 'list_mail from box', error: false })
    // This computer's copy still says linked: the home's row decides.
    const list = async () => ((await desk.work.tools.call(desk.registry.get(id)!, 'outbox_list', {}, new AbortController().signal)).content[0] as { text: string }).text
    const held = outboxHostOf(box.ctx)!.outbox.lifeos as unknown as { took(what: 'mail', rows: unknown[]): Promise<void> }
    await held.took('mail', [])
    expect(await list()).toContain('Nothing waits in the Outbox for this thread, here or on ')
    dropLink(box.db, pair)
    expect(await use(id, 'list_mail')).toMatchObject({ error: true, text: expect.stringContaining('not linked to this job') })
    expect(box.reached).toHaveLength(1)
  })

  it('answers only his own computer, for a job that lives there, and a tool LifeOS lists', async () => {
    const id = await workThread()
    const row = lifeosRow(desk, desk.registry.get(id)!.workspaceId!)
    expect(await desk.addonHost.call(row.id, 'send_everything', {}, { sessionId: id, work: true })).toMatchObject({ isError: true })
    // A ticket the asking computer never gave out.
    await expect(box.folders.receive('desk', JOB_LIFEOS, 'made-up')).rejects.toThrow()
    await expect(desk.folders.receive('box', TAKE_JOB_FILES, 'made-up')).rejects.toThrow()
    kind = 'given'
    expect(await use(id, 'list_mail')).toMatchObject({ error: true })
    expect(box.reached).toEqual([])
  })

  it('refuses a reviewer, an archived thread, a thread of another job and a call with no thread', async () => {
    const id = await workThread()
    const row = lifeosRow(desk, desk.registry.get(id)!.workspaceId!)
    const call = async (sessionId: string | null) => (await desk.addonHost.call(row.id, 'list_mail', {}, { sessionId, work: true })).isError
    const other = await repo(desk, 'plain')
    const stray = (await desk.registry.create({ threadType: 'chat', workspaceId: other }, { eager: false })).id
    expect([await call(stray), await call(null)]).toEqual([true, true])
    await desk.registry.setArchived(id, true)
    expect(await call(id)).toBe(true)
    expect(box.reached).toEqual([])
  })

  it('says so in one line when the home is out of reach, keeps its tools listed, and works again when it is back', async () => {
    const id = await workThread()
    wire = 'down'
    const away = await use(id, 'list_mail')
    expect(away).toMatchObject({ error: true, text: expect.stringContaining('did not answer, so nothing was read or changed. Other work here can go on.') })
    expect(away.text).not.toContain('\n')
    wire = 'lost'
    expect((await use(id, 'draft_mail', { subject: 'x' })).text).toContain('it may have made the change: look before you try again')
    wire = 'up'
    expect(await use(id, 'list_mail')).toEqual({ text: 'list_mail from box', error: false })
  })

  it('gets its tools once the home answers, when it did not at the start', async () => {
    const { id } = await standIn()
    const row = lifeosRow(desk, id)
    desk.addons.setTools(row.id, [])
    desk.addons.setStatus(row.id, null)
    wire = 'lost'
    await lifeosHostOf(desk.ctx)!.reconcile()
    expect(desk.addons.status()[row.id]).toMatchObject({ state: 'failed', detail: expect.stringContaining('did not answer') })
    wire = 'up'
    await lifeosHostOf(desk.ctx)!.reconcile()
    expect(stateOf(desk, id)).toBe('ready')
  })

  it('uses its own key once he signs this computer in himself, and asks the home no more', async () => {
    const id = await workThread()
    const at = desk.registry.get(id)!.workspaceId!
    const was = lifeosRow(desk, at).id
    desk.life.enrolled = false
    const life = lifeosHostOf(desk.ctx)!
    await life.session.signOut()
    await life.session.setToken(desk.life.device())
    await vi.waitFor(async () => (await life.reconcile(), expect(desk.grants.size).toBeGreaterThan(0)))
    await vi.waitFor(() => expect(desk.launched.has(was)).toBe(true))
    expect(await use(id, 'list_mail')).toEqual({ text: 'list_mail from desk', error: false })
    expect(box.reached).toEqual([])
    // And back: a setup link's session takes the dead key's row away and the home answers again.
    desk.life.enrolled = true
    await life.session.signOut()
    for (const b of desk.life.bots) b.revokedAt = 1
    await life.session.setToken(desk.life.device())
    await vi.waitFor(async () => (await life.reconcile(), expect(lifeosRow(desk, at).id).not.toBe(was)))
    await life.reconcile()
    expect(await use(id, 'list_mail')).toEqual({ text: 'list_mail from box', error: false })
  })

  it("says in Connections what a job's threads have and the chats across jobs do not", async () => {
    await standIn()
    const life = lifeosHostOf(desk.ctx)!
    const states = life.status(false).keys.map((k) => [k.workspaceId === '~work', k.state])
    expect(states).toEqual(expect.arrayContaining([[true, 'enrolled'], [false, 'elsewhere']]))
    expect((await lifeosHealth.check(desk.ctx, new AbortController().signal)).find((r) => r.id === 'lifeos.keys:enrolled')?.line).toBe(ENROLLED_CARRIED)
  })
})
