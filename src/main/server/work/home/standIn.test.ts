import { projects } from '../projects'
import { configureOpenServers } from '../../openServers'
import { claimLanding, dropLanding, MoveExport, MoveImports, setMovingTo, tombstone, type MoveHost } from '../../sessionMove'
import { prepareBranch } from '../../sessionMoveBranch'
import { snapshot } from '../../remote/wipRefs'
import { ensureMovedTable } from '../canvas/move'
import { ensureCanvasTables } from '../canvas/store'
import { officeActs } from '../office/held'
import { WORK_MODULES, type WorkModule } from '../modules'
import { HeldStore } from '../outbox/store'
import { execFileSync } from 'node:child_process'
import { loadClaudeSdk } from '../../claudeSdk'
import { appToolsMcp, NO_REPO_OPEN, withWorkTools, setAppWork, setAppToolsRegistry, workBridgeRefusal, workScopeEnv } from '../../apptools'
import { addLink, dropLink, replaceCopies } from '../links/store'
import { PROJECT_MATERIAL_RULE } from '../preamble'
import { SessionMetaSchema } from '@shared/wireSchemas'
import { AddonStore } from '../../addonStore'
import { AddonHost } from '../../addons/addonHost'
import { appAddonCall, appAddonFind } from '../../addons/tools'
import type { DriverCtx, DriverHandle } from '../../drivers/types'
import { rules } from '../rules'
import { addRule, editRule, listRules } from '../rules/store'
import { outbox } from '../outbox'
import { outboxHostOf } from '../outbox/ctx'
import { z } from 'zod'
import { UNUSED_MS } from './cleanup'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LOCAL_PRINCIPAL, type Principal } from '@shared/capabilities'
import type { HostKind } from '@shared/computerKind'
import type { StandInRequest } from '@shared/contract-work-home'
import { WORK_SETTING_KEY } from '@shared/work'
import type { SessionMeta } from '@shared/events'
import { fencedSession } from '@shared/work/ids'
import { projectPressUp, reachConfirmed, scopeFactsOf } from '../scope'
import { CrossHostAgents } from '../../crossHostAgents'
import { openDb, Store } from '../../db'
import { SessionRegistry } from '../../sessions'
import { startWork, type WorkDeps } from '../ctx'
import { lifeosHostOf } from '../lifeos/ctx'
import { linksHostOf, setLinkRunner, setLinksHost } from '../links/host'
import { linkCall, links, setLink } from '../links'
import { allLinks, scopeLinks } from '../links/rows'
import { mountStandInCalls } from './calls'
import type { HomeRoute } from './index'
import { standIns } from './standIn'

const disposed = vi.fn()
const sent = vi.fn()
const whisper = vi.fn(async (_text: string) => true)
vi.mock('../../drivers', () => {
  const driver = (id: string) => ({
    id,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => ({
      confirmsSteers: true,
      async send(text, _attachments, opts) {
        sent(text, opts?.retry)
        ctx.emit({ type: 'status', status: 'running' })
      },
      whisper,
      interrupt: () => {},
      alive: () => true,
      dispose: async () => { disposed(ctx.session.id) }
    })
  })
  return { BUILT_IN_DRIVERS: { claude: driver('claude'), codex: driver('codex') } }
})

const job = { sector: 'purdue' } as const
const by: Principal = { kind: 'remote', audience: 'client', name: 'Peer', caps: ['admin'], keyId: 'owned' }
let root: string
let kind: HostKind | null
function host(environmentId: string, route: HomeRoute) {
  const db = openDb(':memory:')
  const store = new Store(db)
  store.setSetting(WORK_SETTING_KEY, '{"enabled":true}')
  store.setSetting('workspace.root', join(root, environmentId))
  const registry = new SessionRegistry(store)
  const addons = new AddonStore(db)
  const deps: WorkDeps = { db, store, addons, registry, environmentId, dataDir: root, homeRoute: route, log: () => {} }
  const work = mountStandInCalls(startWork(deps, [links, outbox, rules, projects, {
    id: 'files', ensure() {}, tools: () => ['files_list', 'office_open'].map(name => ({
      name, description: 'Check local access', input: z.object({}), readOnly: true,
      async run(_, ctx) {
        const { windowsVm, mayUseDesktop } = ctx.settings.workspace(ctx.scope.workspaceId!)
        if (name === 'office_open' && !windowsVm) throw new Error('VM unavailable.')
        return { content: [{ type: 'text', text: JSON.stringify({ windowsVm, mayUseDesktop }) }] }
      }
    }))
  }]), deps)
  work.ctx.lifeos.connected = () => true
  return { db, store, addons, work, registry, route, deps, service: standIns(work.ctx) }
}
let box: ReturnType<typeof host>
let peer: typeof box
const ask = vi.fn(async (method: string, request: StandInRequest) => {
  if (method === 'work.home.list') return { homes: [{ ...job, home: 'box', name: 'Purdue' }], copies: [] }
  expect(method).toBe('work.standIn.ensure')
  return box.service.receive(request, by, 'peer')
})
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'stand-in-'))
  kind = 'own'
  box = host('box', { box: true, kind: (key, id) => key === 'owned' && id === 'peer' ? kind : null, ownHost: () => true })
  const link = { id: 'box', connected: true, env: { name: 'Home' }, request: ask as never }
  peer = host('peer', { box: false, link: () => link, ownHost: () => true, name: () => 'Home' })
  await box.work.createWorkspace({ ...job, name: 'Purdue' }, { kind: 'local', caps: ['admin'] })
  ask.mockClear()
  sent.mockClear()
  whisper.mockClear()
})
afterEach(async () => {
  for (const h of [peer, box]) {
    h.work.close()
    await h.registry.close()
    h.db.close()
  }
  rmSync(root, { force: true, recursive: true })
})

const textIn = (result: { content: readonly unknown[] }): string => (result.content[0] as { text: string }).text

it('requires a direct registered owner socket and checks it again after the reply', async () => {
  const req = { job, read: 'claim' as const }
  await expect(box.service.receive(req, LOCAL_PRINCIPAL, 'peer')).rejects.toThrow()
  await expect(box.service.receive(req, by, null)).rejects.toThrow()
  await expect(box.service.receive(req, by, 'other')).rejects.toThrow()
  const pending = peer.service.ensure(job, 'box')
  kind = 'managed'
  await expect(pending).rejects.toThrow()
  expect(peer.store.listWorkspaces()).toEqual([])
})
it('requires Work, the local sign-in, the box link and a matching owner', async () => {
  await expect(peer.service.ensure(job, 'unknown')).rejects.toThrow('own computers')
  peer.work.settings.set({ enabled: false })
  await expect(peer.service.ensure(job, 'box')).rejects.toThrow('Work is off')
  peer.work.settings.set({ enabled: true })
  peer.work.ctx.lifeos.connected = () => false
  await expect(peer.service.ensure(job, 'box')).rejects.toThrow('Sign in to LifeOS')
  peer.work.ctx.lifeos.connected = () => true
  await expect(peer.service.ensure({ sector: 's_' + '1'.repeat(24), sectorOwner: 'a'.repeat(64) }, 'box')).rejects.toThrow('another LifeOS')
  expect(ask).not.toHaveBeenCalled()
})
it('checks a custom sector against the signed-in owner before asking the box', async () => {
  vi.spyOn(lifeosHostOf(peer.work.ctx)!.directory, 'account').mockReturnValue({ issuer: 'test', ownerId: 'another' } as never)
  await expect(peer.service.ensure({ sector: 's_' + '1'.repeat(24), sectorOwner: 'a'.repeat(64) }, 'box')).rejects.toThrow('another LifeOS')
  expect(ask).not.toHaveBeenCalled()
  expect(peer.store.listWorkspaces()).toEqual([])
})
it('makes no row for a missing claim, wrong sector or a switch turned off in flight', async () => {
  await expect(peer.service.ensure({ sector: 'unify' }, 'box')).rejects.toThrow('could not confirm')
  ask.mockResolvedValueOnce({ claim: { sector: 'unify', name: 'Home', home: 'box' } })
  await expect(peer.service.ensure(job, 'box')).rejects.toThrow('could not confirm')
  const pending = peer.service.ensure(job, 'box')
  peer.work.settings.set({ enabled: false })
  await expect(pending).rejects.toThrow('Work is off')
  expect(peer.store.listWorkspaces()).toEqual([])
})
it('honors a denial from the recorded home and distinguishes an unreachable home', async () => {
  box.db.prepare('UPDATE work_job_homes SET home=?, name=? WHERE sector=?').run('desktop', 'Desk', job.sector)
  box.route.holds = async () => false
  await expect(peer.service.ensure(job, 'box')).rejects.toThrow('could not confirm this job on Desk')
  expect(peer.store.listWorkspaces()).toEqual([])
  box.route.holds = async () => { throw new Error('offline') }
  const row = await peer.service.ensure(job, 'box')
  expect(row.home).toBe('desktop')
  await expect(peer.service.read(row, 'links')).rejects.toThrow('Home')
  await expect(peer.service.read(row, 'settings')).rejects.toThrow('Home')
})

it('leaves a second copy alone', async () => {
  peer.store.insertWorkspace({ kind: 'work', ...job, name: 'Mine', git: false, createdAt: 1, id: 'mine', path: root })
  const before = peer.store.listWorkspaces()
  expect(await peer.service.ensure(job, 'box')).toEqual(before[0])
  expect(ask).not.toHaveBeenCalled()
  expect(peer.store.listWorkspaces()).toEqual(before)
})
it('makes one scratch row on concurrent requests and keeps no settings or links there', async () => {
  const [a, b] = await Promise.all([peer.service.ensure(job, 'box'), peer.service.ensure(job, 'box')])
  expect(a.id).toBe(b.id)
  expect(a).toMatchObject({ kind: 'work', sector: 'purdue', git: false, home: 'box' })
  expect(a.linkId).toBeUndefined()
  expect(existsSync(a.path)).toBe(true)
  expect(peer.store.listWorkspaces()).toHaveLength(1)
  const owner = box.store.listWorkspaces()[0]
  const get = async () => peer.work.handle({ id: 'r', method: 'work.workspace.get', params: { workspaceId: a.id } }, LOCAL_PRINCIPAL)
  box.work.settings.setWorkspace(owner.id, { windowsVm: true, mayUseDesktop: ['mac'] })
  expect(await get()).toMatchObject({ result: { windowsVm: true, mayUseDesktop: ['mac'] } })
  box.work.settings.setWorkspace(owner.id, { windowsVm: false, mayUseDesktop: [] })
  expect(await get()).toMatchObject({ result: { windowsVm: false, mayUseDesktop: [] } })
  expect(() => peer.work.settings.setWorkspace(a.id, { windowsVm: true })).toThrow('Home')
  expect(peer.store.getWorkspaceWorkSettings(a.id)).toBeNull()
  const code = { host: 'other', workspaceId: 'repo' }
  const him = { kind: 'local' as const, caps: ['admin' as const] }
  await expect(setLink(peer.work.ctx, { workWorkspaceId: a.id, code, linked: true }, him)).rejects.toThrow('box')
  const check = () => peer.registry.withJobLinks!(a, () => scopeLinks(peer.db))
  await setLink(box.work.ctx, { workWorkspaceId: owner.id, code, linked: true }, him)
  const read = () => reachConfirmed(scopeFactsOf(peer.registry), { host: code.host, workspace: { id: code.workspaceId } },
    { scope: 'work', workspaceId: a.id } as SessionMeta, null)
  expect(await read()).toEqual({ job: a.name })
  expect(await check()).toMatchObject([{ workWorkspaceId: a.id, workHost: 'peer', codeWorkspaceId: 'repo' }])
  expect(scopeLinks(peer.db)).toEqual([])
  expect(allLinks(peer.db)).toEqual([])
  expect(await peer.service.linkedJob(job, 'box', code)).toEqual({ host: 'box', workspaceId: owner.id })
  await setLink(box.work.ctx, { workWorkspaceId: owner.id, code, linked: false }, him)
  expect(await read()).toBe('state')
  expect(await check()).toEqual([])
  expect(await peer.service.linkedJob(job, 'box', code)).toBeNull()
  box.work.settings.set({ enabled: false })
  expect((await peer.service.ensure(job, 'box')).id).toBe(a.id)
  expect(await read()).toBe('state')
  await expect(get()).rejects.toThrow('Home')
  await expect(check()).rejects.toThrow('Home')
})

it('prefers the open home, then an open computer with Work, never a given computer', async () => {
  const row = (environmentId: string, kind: string, work = true) => ({ environmentId, kind, link: 'up', name: environmentId,
    facts: { has: { work }, threads: { free: 1 } } })
  const hosts = [row('given', 'given'), row('off', 'own', false), row('peer', 'own'), row('box', 'giver'), row('stranger', 'admin')]
  const agents = new CrossHostAgents({ environmentId: 'peer', hosts: () => ({ hosts, order: hosts.map(h => h.environmentId) }),
    links: { reachable: () => hosts.map(h => ({ id: h.environmentId })), via: () => 'link' } } as never)
  expect(await agents.placeJob('box')).toBe('box')
  hosts[3].facts.threads.free = 0
  expect(await agents.placeJob('box')).toBeUndefined()
  hosts[3].link = 'down'
  hosts[2].facts.has.work = false
  await expect(agents.placeJob('box')).rejects.toThrow('LifeOS')
})

it('reads the open home from the box when a desktop sees only itself', async () => {
  const row = (environmentId: string) => ({ environmentId, own: true, link: 'up', name: environmentId,
    facts: { has: { work: true }, threads: { free: 1 } } })
  const request = vi.fn().mockResolvedValueOnce({ hosts: [row('box')], order: ['peer', 'box'] })
    .mockRejectedValueOnce(new Error('offline'))
  const agents = new CrossHostAgents({ environmentId: 'peer', hosts: () => ({ hosts: [row('peer')], order: [] }),
    link: () => request, links: { reachable: () => [{ id: 'box' }] } } as never)
  agents.setStandInJob(() => undefined, () => 'box')
  expect(await agents.placeJob('box')).toBe('box')
  expect(request).toHaveBeenCalledWith('hosts.facts', {}, expect.anything())
  expect(await agents.placeJob('box')).toBeUndefined()
})

it('directs routine, rule and workspace add-on changes to the named home', async () => {
  const { RoutineStore, ensureRoutineTables } = await import('../routines/store')
  const { addRule, ensureRulesTables } = await import('../rules/store')
  const { FAKE_SPEC } = await import('../outbox/rig')
  const { id: workspaceId } = await peer.service.ensure(job, 'box')
  ensureRoutineTables(peer.db)
  ensureRulesTables(peer.db)
  const routine = new RoutineStore(peer.db)
  const saved = { workspaceId, kind: 'routine', name: 'Sweep', prompt: 'Check mail', ends: { kind: 'never' },
    trigger: { on: 'schedule', rrule: 'FREQ=DAILY', tz: 'UTC' }, nextAt: null, createdBy: 'owner' } as const
  expect(() => routine.create(saved, Date.now())).toThrow('Change this on Home')
  expect(() => routine.update('r', saved)).toThrow('Change this on Home')
  expect(() => addRule(peer.db, workspaceId, 'My rule')).toThrow('Change this on Home')
  const { addons } = peer
  expect(() => addons.set({ workspaceId, name: 'notes', spec: FAKE_SPEC }, { kind: 'person' })).toThrow('Change this on Home')
  expect(routine.list(workspaceId)).toEqual([])
  expect(addons.byName(workspaceId, 'notes')).toBeNull()
  const key = addons.installJobLifeos({ workspaceId, name: 'lifeos', spec: FAKE_SPEC })
  addons.setWorkMarks(key.id, { role: 'lifeos' })
  expect(() => addons.remove(key.id)).toThrow('Change this on Home')
  expect(() => addons.setWorkMarks(key.id, { forWork: true })).toThrow('Change this on Home')
  addons.removeJobLifeos(key.id)
  expect(addons.get(key.id)).toBeNull()
})

it('removes a stand-in only for the local window and reconciles its key', async () => {
  const row = await peer.service.ensure(job, 'box')
  const reconcile = vi.spyOn(lifeosHostOf(peer.work.ctx)!, 'reconcile')
  const remove = (principal: Principal) => peer.work.handle({
    id: 'remove', method: 'work.standIn.remove', params: { workspaceId: row.id }
  }, principal)
  await expect(remove(by)).rejects.toThrow('own window')
  await expect(remove({ kind: 'local', thread: 'thread' })).rejects.toThrow('own window')
  await expect(peer.registry.deleteWorkspace(row.id)).rejects.toThrow('own window')
  await expect(box.service.remove(box.store.listWorkspaces()[0].id, LOCAL_PRINCIPAL)).rejects.toThrow('not a stand-in')
  expect(existsSync(row.path)).toBe(true)
  await expect(remove(LOCAL_PRINCIPAL)).resolves.toMatchObject({ result: { removed: true } })
  expect(reconcile).toHaveBeenCalled()
  expect(peer.registry.listWorkspaces()).toEqual([])
  expect(existsSync(row.path)).toBe(false)
})

it('keeps a stand-in while the box is unavailable, retires it on release and preserves files', async () => {
  const row = await peer.service.ensure(job, 'box')
  writeFileSync(join(row.path, 'draft'), 'mine')
  ask.mockRejectedValueOnce(new Error('offline'))
  await peer.service.cleanup.sweep()
  expect(peer.registry.listWorkspaces()).toHaveLength(1)
  box.db.prepare('DELETE FROM work_job_homes WHERE sector=?').run(job.sector)
  await peer.service.cleanup.sweep()
  expect(peer.registry.listWorkspaces()).toEqual([])
  expect(existsSync(row.path)).toBe(false)
  expect(readFileSync(join(dirname(row.path), 'Recovered', basename(row.path) + '-' + row.id, 'draft'), 'utf8')).toBe('mine')
})

it('keeps a live thread and its draft after a home change and refuses new starts', async () => {
  const row = await peer.service.ensure(job, 'box')
  const thread = await peer.registry.create({ threadType: 'chat', workspaceId: row.id }, { eager: false })
  box.db.prepare('UPDATE work_job_homes SET home=?, name=? WHERE sector=?').run('desktop', 'Desk', job.sector)
  box.route.holds = async () => true
  const { store } = outboxHostOf(peer.work.ctx)!
  const held = store.insert({ workspaceId: row.id, sessionId: thread.id, sector: job.sector, kind: 'addon.call',
    summary: 'Draft', origin: 'test', why: 'rule', verb: 'Send', payload: {}, pressOnly: true })
  const removed = vi.fn()
  peer.registry.onWorkspaceDeleted(removed)
  await peer.service.cleanup.sweep()
  await expect(peer.service.ensure(job, 'box')).rejects.toThrow('home of this job changed')
  await expect(peer.registry.create({ threadType: 'chat', workspaceId: row.id }, { eager: false })).rejects.toThrow('home of this job changed')
  await expect(peer.service.remove(row.id, LOCAL_PRINCIPAL)).rejects.toThrow('open outbox')
  expect(removed).not.toHaveBeenCalled()
  expect(store.get(held.id)).toMatchObject({ state: 'held', workspaceId: row.id })
  expect(peer.registry.get(thread.id)?.workspaceId).toBe(row.id)
  expect(existsSync(row.path)).toBe(true)
  store.discard(held.id, 'owner')
  await peer.service.cleanup.sweep()
  expect(removed).not.toHaveBeenCalled()
  await peer.registry.delete(thread.id)
  const next = await peer.service.ensure(job, 'box')
  expect(next.home).toBe('desktop')
  expect(next.id).not.toBe(row.id)
  expect(removed).toHaveBeenCalledOnce()
  expect(existsSync(row.path)).toBe(false)
})

it('expires an unused stand-in only after thirty days without a thread', async () => {
  const row = await peer.service.ensure(job, 'box')
  await peer.service.cleanup.sweep(Date.now() + UNUSED_MS - 10000)
  expect(peer.registry.listWorkspaces()).toHaveLength(1)
  const thread = await peer.registry.create({ threadType: 'chat', workspaceId: row.id }, { eager: false })
  await peer.service.cleanup.sweep(Date.now() + UNUSED_MS + 1)
  expect(peer.registry.listWorkspaces()).toHaveLength(1)
  peer.db.prepare('UPDATE work_stand_in_use SET last_used=0').run()
  await peer.registry.delete(thread.id)
  await peer.service.cleanup.sweep()
  expect(peer.registry.listWorkspaces()).toHaveLength(1)
  await peer.service.cleanup.sweep(Date.now() + UNUSED_MS + 1)
  expect(peer.registry.listWorkspaces()).toEqual([])
})

it('tells the owner to update an older box', async () => {
  ask.mockRejectedValueOnce(new Error('unknown method: work.standIn.ensure'))
  await expect(peer.service.ensure(job, 'box')).rejects.toThrow('Update the box before running this job on another computer.')
  expect(peer.registry.listWorkspaces()).toEqual([])
})

it('keeps local tools available with closed defaults when the home stops answering', async () => {
  const row = await peer.service.ensure(job, 'box')
  const thread = await peer.registry.create({ threadType: 'chat', workspaceId: row.id }, { eager: false })
  box.work.settings.setWorkspace(box.registry.listWorkspaces()[0].id, { windowsVm: true, mayUseDesktop: ['mac'] })
  const call = (name: string) => peer.work.tools.call(thread, name, {}, new AbortController().signal)
  await expect(call('files_list')).resolves.toMatchObject({ content: [{ text: '{"windowsVm":true,"mayUseDesktop":["mac"]}' }] })
  box.work.settings.set({ enabled: false })
  await expect(call('files_list')).resolves.toMatchObject({ content: [{ text: '{"windowsVm":false,"mayUseDesktop":[]}' }] })
  await expect(call('office_open')).rejects.toThrow('Home')
  await expect(call('windows_open')).rejects.toThrow('Home')
  await expect(peer.service.read(row, 'settings')).rejects.toThrow('Home')
})

it('uses the name the box gave for a home missing from the local roster', async () => {
  peer.route.name = () => null
  box.db.prepare('UPDATE work_job_homes SET home=?, name=? WHERE sector=?').run('env_desk', 'Office Mac', job.sector)
  box.route.holds = async () => { throw new Error('offline') }
  const row = await peer.service.ensure(job, 'box')
  expect(() => peer.work.settings.setWorkspace(row.id, { windowsVm: true })).toThrow('Office Mac')
  await expect(peer.service.read(row, 'settings')).rejects.toThrow('Office Mac')
})

it('requires the exact task grant and confirms each incoming linked read at the home', async () => {
  const row = await peer.service.ensure(job, 'box')
  const owner = box.store.listWorkspaces()[0]!
  const code = { host: 'other', workspaceId: 'repo', linkId: 'wl_us6SyCKUcKhm' }
  const change = (linked: boolean) => setLink(box.work.ctx, { workWorkspaceId: owner.id, code, linked }, { kind: 'local', caps: ['admin'] })
  await change(true)
  const grant = allLinks(box.db)[0]!
  expect(await peer.service.linkedJob(job, 'box', code, grant.id)).toEqual({ host: 'box', workspaceId: owner.id })
  expect(await peer.service.linkedJob(job, 'box', code, 'wrong')).toBeNull()
  expect(await peer.service.linkedJob(job, 'box', { ...code, workspaceId: 'other' }, grant.id)).toBeNull()
  const run = vi.fn(async () => ({ content: [] }))
  setLinkRunner(peer.work.ctx, run)
  setLinksHost(peer.work.ctx, { ...linksHostOf(peer.work.ctx)!, worker: () => false })
  const read = (from: string) => linkCall(peer.work.ctx, {
    tool: 'doc_read', args: {}, job: row.id, code: { workspaceId: code.workspaceId }, sessionId: 's'
  }, { kind: 'remote', caps: ['read'], peer: from }, new AbortController().signal)
  await expect(read('other')).resolves.toMatchObject({ content: [] })
  await expect(read('wrong')).rejects.toThrow('not linked')
  await change(false)
  await expect(read('other')).rejects.toThrow('not linked')
  expect(run).toHaveBeenCalledTimes(1)
  expect(allLinks(peer.db)).toEqual([])
})

it.each(['held', 'scheduled', 'failed', 'sending', 'live', 'stale'])('keeps a threadless row while its %s outbox item is open', async state => {
  const row = await peer.service.ensure(job, 'box')
  const { store } = outboxHostOf(peer.work.ctx)!
  const held = store.insert({ workspaceId: row.id, sessionId: null, sector: job.sector, kind: 'mail.send',
    summary: 'Draft', origin: 'test', why: 'lifeos', verb: 'Send', payload: {}, runKey: 'lifeos:outbox:pending' })
  peer.db.prepare('UPDATE work_held_acts SET state=? WHERE id=?').run(state, held.id)
  box.db.prepare('DELETE FROM work_job_homes WHERE sector=?').run(job.sector)
  await peer.service.cleanup.sweep()
  await peer.service.cleanup.sweep(Date.now() + UNUSED_MS + 1)
  await expect(peer.service.ensure(job, 'box')).rejects.toThrow('home of this job changed')
  await expect(peer.service.remove(row.id, LOCAL_PRINCIPAL)).rejects.toThrow('open outbox')
  expect(peer.registry.listWorkspaces()[0]?.id).toBe(row.id)
  expect(store.get(held.id)?.state).toBe(state)
  expect(existsSync(row.path)).toBe(true)
})

it('allows an existing row offline until the box reports a home change', async () => {
  const row = await peer.service.ensure(job, 'box')
  const link = peer.route.link
  peer.route.link = () => null
  const start = () => peer.registry.create({ threadType: 'chat', workspaceId: row.id }, { eager: false })
  await expect(start()).resolves.toMatchObject({ workspaceId: row.id })
  peer.route.link = link
  box.db.prepare('DELETE FROM work_job_homes WHERE sector=?').run(job.sector)
  await peer.service.cleanup.sweep()
  peer.route.link = () => null
  await expect(start()).rejects.toThrow('home of this job changed')
})

it('delivers only the home’s active rules to the provider, never storing them in the stand-in or its retry', async () => {
  const row = await peer.service.ensure(job, 'box')
  const home = box.registry.listWorkspaces()[0]!
  const one = addRule(box.db, home.id, 'Use short greetings.')
  const two = addRule(box.db, home.id, 'Never use this disabled line.')
  editRule(box.db, two.id, { on: false })
  const thread = await peer.registry.startWith({ threadType: 'chat', provider: 'codex', workspaceId: row.id }, 'Draft a reply.')
  const [prompt, retry] = sent.mock.calls[0]!
  expect(prompt).toContain('Use short greetings.')
  expect(prompt.indexOf('Use short greetings.')).toBeLessThan(prompt.indexOf('## The task'))
  expect(prompt).not.toContain('disabled line')
  expect(JSON.stringify(retry)).not.toContain('short greetings')
  expect(JSON.stringify(peer.registry.eventsAfter(thread.id, 0))).not.toContain('short greetings')
  expect(listRules(peer.db, row.id)).toEqual([])
  editRule(box.db, one.id, { text: 'Start with the date.' })
  peer.registry.jobGuidance!.changed('unknown')
  expect(whisper).not.toHaveBeenCalled()
  peer.registry.jobGuidance!.changed('box')
  await vi.waitFor(() => expect(whisper.mock.calls[0]?.[0]).toContain('Start with the date.'))
  editRule(box.db, one.id, { on: false })
  peer.registry.jobGuidance!.changed('box')
  await vi.waitFor(() => expect(whisper.mock.calls[1]?.[0]).toContain('no active house rules'))
  expect(listRules(peer.db, row.id)).toEqual([])
  expect(JSON.stringify(peer.registry.eventsAfter(thread.id, 0))).not.toContain('Start with the date.')
})

it('starts with a named notice when rules are unavailable and reads them afresh on the next turn', async () => {
  const row = await peer.service.ensure(job, 'box')
  addRule(box.db, box.registry.listWorkspaces()[0]!.id, 'Include the deadline.')
  box.work.settings.set({ enabled: false })
  const thread = await peer.registry.startWith({ threadType: 'chat', provider: 'codex', workspaceId: row.id }, 'Prepare a note.')
  expect(sent.mock.calls[0]?.[0]).toContain('Could not read the house rules on Home. Draft only until the rules can be read.')
  expect(sent.mock.calls[0]?.[0]).not.toContain('Include the deadline.')
  peer.registry.append(thread.id, { type: 'status', status: 'idle' })
  box.work.settings.set({ enabled: true })
  await peer.registry.send(thread.id, 'Try again.')
  expect(sent.mock.calls[1]?.[0]).toContain('Include the deadline.')
  expect(sent.mock.calls[1]?.[0]).not.toContain('Could not read')
})

it('limits a slow rules read to three seconds and refreshes a running turn on the late reply', async () => {
  const row = await peer.service.ensure(job, 'box')
  const thread = await peer.registry.create({ threadType: 'chat', workspaceId: row.id }, { eager: false })
  peer.store.updateSession(thread.id, { status: 'running' })
  const live = vi.spyOn(peer.registry, 'whisperLive').mockResolvedValue(true)
  addRule(box.db, box.registry.listWorkspaces()[0]!.id, 'Proofread addresses.')
  let finish!: () => void
  const wait = new Promise<void>(resolve => { finish = resolve })
  ask.mockImplementationOnce(async (_, request) => {
    await wait
    return box.service.receive(request, by, 'peer')
  })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const received = vi.fn()
    const pending = peer.registry.jobGuidance!.prepare(thread.id, 'Draft a note.', false).then(received)
    await vi.advanceTimersByTimeAsync(2999)
    expect(received).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await pending
    expect(received).toHaveBeenCalledWith(expect.stringContaining('Draft only until the rules can be read.'))
    finish()
    await vi.advanceTimersByTimeAsync(1)
    expect(live).toHaveBeenCalledWith(thread.id, expect.stringContaining('Proofread addresses.'), true)
  } finally {
    vi.useRealTimers()
  }
})

it('checks active turns even without a desktop push and stops checking after they settle', async () => {
  const row = await peer.service.ensure(job, 'box')
  const thread = await peer.registry.create({ threadType: 'chat', workspaceId: row.id }, { eager: false })
  const live = vi.spyOn(peer.registry, 'whisperLive').mockResolvedValue(true)
  peer.store.updateSession(thread.id, { status: 'running' })
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {
    await peer.registry.jobGuidance!.prepare(thread.id, 'Read the plan.', false)
    addRule(box.db, box.registry.listWorkspaces()[0]!.id, 'Keep headings short.')
    await vi.advanceTimersByTimeAsync(15_000)
    expect(live).toHaveBeenCalledWith(thread.id, expect.stringContaining('Keep headings short.'), true)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(live).toHaveBeenCalledOnce()
    peer.store.updateSession(thread.id, { status: 'idle' })
    ask.mockClear()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(ask).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

const localGit = (cwd: string, ...args: string[]) => execFileSync('git', [
  '-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=owner@example.invalid', ...args
], { encoding: 'utf8' }).trim()

it.each([true, false])('starts a project through its home and confirms calls after birth (checkout here %s)', async present => {
  vi.stubEnv('HOME', root)
  try {
    const owner = box.store.listWorkspaces()[0]!
    const linkId = 'wl_us6SyCKUcKhm'
    const tree = join(root, 'code')
    mkdirSync(tree)
    localGit(tree, 'init', '-q', '-b', 'master')
    localGit(tree, 'commit', '--allow-empty', '-qm', 'first')
    const fetch = vi.fn(async () => (await peer.registry.createWorkspace(tree, 'Site', { linkId })).id)
    const local = present ? await fetch() : 'home-repo'
    fetch.mockClear()
    peer.deps.fetchJobRepo = fetch
    const request = { threadType: 'chat' as const, scope: 'work' as const,
      fromJob: { host: 'box', workspaceId: owner.id }, workspaceId: local }
    await expect(peer.registry.create(request, { eager: false })).rejects.toThrow(/confirm/)
    expect(peer.registry.listWorkspaces().some(w => w.kind === 'work')).toBe(false)
    const link = addLink(box.db, { workHost: 'box', workWorkspaceId: owner.id, workSector: job.sector,
      workName: owner.name, codeHost: 'box', codeWorkspaceId: 'home-repo', codeName: 'Site', codeLinkId: linkId })
    peer.route.ownHost = () => false
    await expect(peer.registry.create(request, { eager: false })).rejects.toThrow()
    peer.route.ownHost = () => true
    const thread = await peer.registry.create(request, { eager: false })
    const standIn = peer.registry.listWorkspaces().find(w => w.kind === 'work')!
    expect(standIn.home).toBe('box')
    // The thread's workspace_id belongs to the repo. The stamp keeps the stand-in alive.
    await peer.service.cleanup.sweep(Date.now() + UNUSED_MS + 1)
    expect(peer.registry.listWorkspaces().some(w => w.id === standIn.id)).toBe(true)
    expect(thread.linkFrom).toEqual({ host: 'peer', workspaceId: standIn.id, by: 'thread', projectSector: 'purdue' })
    expect(localGit(thread.cwd, 'branch', '--show-current')).toBe('tc/link-' + thread.id)
    expect(fetch).toHaveBeenCalledTimes(present ? 0 : 1)
    expect(peer.work.tools.of(thread)?.scope).toMatchObject({ workspaceId: standIn.id, sector: job.sector })
    const list = () => peer.work.tools.call(thread, 'files_list', {}, new AbortController().signal)
    await expect(list()).resolves.toHaveProperty('content')
    await peer.registry.projectSites!.confirm(thread)
    // The job's rules reach the thread in the repo, and its watch wakes it, while the job's home says the link stands.
    addRule(box.db, owner.id, 'Keep headings short.')
    const rules = () => peer.registry.jobGuidance!.prepare(thread.id, 'Go on.', false)
    expect(await rules()).toContain('Keep headings short.')
    const woke = vi.spyOn(peer.registry, 'deliverAgentReport').mockImplementation(() => undefined as never)
    await peer.work.ctx.threads.resume(thread.id, 'Your watch fired.')
    expect(woke).toHaveBeenCalledOnce()
    const lookup = vi.spyOn(peer.registry, 'rowOf').mockReturnValue(null)
    try { await expect(list()).rejects.toThrow(/verify this thread/) } finally { lookup.mockRestore() }
    const follow = await peer.registry.create({ workspaceId: standIn.id, startedBy: thread.id, threadType: 'chat' }, { eager: false })
    expect(follow.scope).toBe('work')
    expect(projectPressUp(key => peer.store.getSession(key), follow.id)).toBe(true)
    dropLink(box.db, link)
    await expect(list()).rejects.toThrow(/link/)
    await expect(peer.registry.projectSites!.confirm(thread)).rejects.toThrow(/link/)
    expect(await rules()).toBe('Go on.')
    await expect(peer.work.ctx.threads.resume(thread.id, 'New mail.')).rejects.toThrow(/link/)
    expect(woke).toHaveBeenCalledOnce()
    woke.mockRestore()
  } finally { vi.unstubAllEnvs() }
})

/** A repo with no copy on another computer: a checkout with no remote, and a workspace row with no link id. */
async function onlyOnPeer(name = 'Solo') {
  const tree = join(root, name)
  mkdirSync(tree)
  localGit(tree, 'init', '-q', '-b', 'master')
  localGit(tree, 'commit', '--allow-empty', '-qm', 'first')
  const code = await peer.registry.createWorkspace(tree, name)
  expect(code.linkId ?? null).toBeNull()
  return code
}
const linkTo = (h: ReturnType<typeof host>, home: string, row: { id: string; name: string; sector?: string | null }, code: { id: string; name: string }) =>
  addLink(h.db, { workHost: home, workWorkspaceId: row.id, workSector: row.sector ?? null, workName: row.name,
    codeHost: 'peer', codeWorkspaceId: code.id, codeName: code.name, codeLinkId: null })
/** What this rig gives a repo's thread of a job with no sector: the reads a link grants. */
const LINK_READS = ['outbox_list', 'files_list']
const toolNames = (t: SessionMeta) => peer.work.tools.of(t)?.tools.map(x => x.name) ?? []
const TYPES = ['chat', 'planning', 'implementation', 'research'] as const

it('a job with no sector starts its own threads and its repo threads on its own computer, with no LifeOS and no box', async () => {
  vi.stubEnv('HOME', root)
  try {
    const code = await onlyOnPeer()
    await peer.work.createWorkspace({ name: 'Harbor' }, { kind: 'local', caps: ['admin'] })
    const harbor = peer.store.listWorkspaces().find(w => w.kind === 'work')!
    expect(harbor.sector ?? null).toBeNull()
    peer.work.ctx.lifeos.connected = () => false
    ask.mockClear()
    const make = (extra: object) => peer.registry.create({ threadType: 'chat', scope: 'work', ...extra }, { eager: false })
    for (const threadType of TYPES) expect((await make({ workspaceId: harbor.id, threadType })).scope).toBe('work')
    expect(await make({ workspaceId: harbor.id, master: true })).toMatchObject({ scope: 'work', isMaster: true })

    const inRepo = { workspaceId: code.id, fromJob: { host: 'peer', workspaceId: harbor.id } }
    await expect(make(inRepo)).rejects.toThrow(/link/)
    const link = linkTo(peer, 'peer', harbor, code)
    const mark = { host: 'peer', workspaceId: harbor.id, by: 'thread' }
    const made: SessionMeta[] = []
    for (const threadType of TYPES) made.push(await make({ ...inRepo, threadType }))
    made.push(await make({ ...inRepo, master: true }))
    expect(made.at(-1)!.isMaster).toBe(true)
    for (const thread of made) {
      // The same fence as any job's thread in a repo, and nothing a sector would bring: no job tools, no LifeOS scope.
      expect(thread.linkFrom).toEqual(mark)
      expect(fencedSession(thread)).toBe(true)
      expect(localGit(thread.cwd, 'branch', '--show-current')).toBe('tc/link-' + thread.id)
      expect(toolNames(thread)).toEqual(LINK_READS)
    }
    expect(ask).not.toHaveBeenCalled()

    // The walls it still meets: his own computer, the Work switch, and his link.
    peer.route.ownHost = () => false
    await expect(make(inRepo)).rejects.toThrow(/own computers/)
    peer.route.ownHost = () => true
    peer.work.settings.set({ enabled: false })
    await expect(make(inRepo)).rejects.toThrow(/Work is off/)
    peer.work.settings.set({ enabled: true })
    dropLink(peer.db, link)
    await expect(make(inRepo)).rejects.toThrow(/link/)
  } finally { vi.unstubAllEnvs() }
})

it('a job with a sector is checked as before, and one with no sector that names another home is refused', async () => {
  const mine = await peer.service.ensure(job, 'box')
  peer.work.ctx.lifeos.connected = () => false
  expect(() => peer.service.checkLocal(mine)).toThrow(/LifeOS/)
  peer.work.ctx.lifeos.connected = () => true
  const bare = { ...mine, sector: null }
  expect(() => peer.service.checkLocal(bare)).toThrow(/another LifeOS account or sector/)
  await expect(peer.service.repoLinks(bare)).rejects.toThrow(/another LifeOS account or sector/)
})

it('a job with no sector starts nothing from another computer, and says so before it waits for LifeOS or the box', async () => {
  const code = await onlyOnPeer()
  await box.work.createWorkspace({ name: 'Harbor' }, { kind: 'local', caps: ['admin'] })
  const harbor = box.store.listWorkspaces().find(w => w.name === 'Harbor')!
  linkTo(peer, 'box', harbor, code)
  peer.work.ctx.lifeos.connected = () => false
  ask.mockClear()
  await expect(peer.registry.create({ threadType: 'chat', scope: 'work', workspaceId: code.id, fromJob: { host: 'box', workspaceId: harbor.id } }, { eager: false }))
    .rejects.toThrow('Harbor has no LifeOS sector, so its threads start only on the computer that keeps it.')
  expect(ask).not.toHaveBeenCalled()
  expect(peer.store.listWorkspaces().some(w => w.kind === 'work')).toBe(false)
})

it('runs a repo that only this computer has here, for a job the box keeps, and files it under the job it came from', async () => {
  vi.stubEnv('HOME', root)
  try {
    const code = await onlyOnPeer()
    const life = box.store.listWorkspaces().find(w => w.kind === 'work')!
    await peer.work.createWorkspace({ name: 'Harbor' }, { kind: 'local', caps: ['admin'] })
    const harbor = peer.store.listWorkspaces().find(w => w.kind === 'work')!
    linkTo(box, 'box', life, code)
    linkTo(peer, 'peer', harbor, code)
    const make = (host: string, id: string, extra: object = {}) => peer.registry.create(
      { threadType: 'chat', scope: 'work', workspaceId: code.id, fromJob: { host, workspaceId: id }, ...extra }, { eager: false })
    const far = await make('box', life.id, { master: true })
    const standIn = peer.store.listWorkspaces().find(w => w.kind === 'work' && w.home)!
    expect(far.linkFrom).toEqual({ host: 'peer', workspaceId: standIn.id, by: 'thread', projectSector: 'purdue' })
    expect(far).toMatchObject({ isMaster: true, workspaceId: code.id })
    // The same repo, started from the other job: that job's mark, and none of the first one's reach.
    const near = await make('peer', harbor.id)
    expect(near.linkFrom).toEqual({ host: 'peer', workspaceId: harbor.id, by: 'thread' })
    expect(toolNames(near)).toEqual(LINK_READS)
    // Its reads name its own job alone, though the repo is Life's too.
    const reads = peer.work.tools.of(near)!
    expect(reads.scope).toMatchObject({ workspaceId: harbor.id, sector: null })
    const files = (session: string) => peer.work.tools.call(peer.store.getSession(session)!, 'files_list', { job: life.id }, AbortSignal.timeout(5000))
    expect(await files(near.id)).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/no linked job/) }] })
    expect(toolNames(far).length).toBeGreaterThan(LINK_READS.length)
    // The repo itself is left as it was: no remote, no link id, no copy at the job's home.
    expect(localGit(code.path, 'remote')).toBe('')
    expect(peer.store.listWorkspaces().find(w => w.id === code.id)!.linkId ?? null).toBeNull()
    expect(box.store.listWorkspaces().some(w => w.kind !== 'work')).toBe(false)
  } finally { vi.unstubAllEnvs() }
})

async function linkedRepo() {
  const owner = box.store.listWorkspaces()[0]!
  const tree = join(root, 'site')
  mkdirSync(tree)
  localGit(tree, 'init', '-q', '-b', 'master')
  localGit(tree, 'commit', '--allow-empty', '-qm', 'first')
  const linkId = 'wl_us6SyCKUcKhm'
  const ws = await peer.registry.createWorkspace(tree, 'Site', { linkId })
  const jobRow = await peer.service.ensure(job, 'box')
  const thread = await peer.registry.create({ threadType: 'chat', workspaceId: jobRow.id }, { eager: false })
  const list = () => peer.work.tools.listing(thread).map(t => t.name)
  await peer.registry.prepareRepoTools!(thread.id)
  expect(list()).not.toContain('repo_open')
  const link = addLink(box.db, {
    workHost: 'box', workWorkspaceId: owner.id, workSector: job.sector, workName: owner.name,
    codeHost: 'box', codeWorkspaceId: 'site-at-home', codeName: 'Site', codeLinkId: linkId
  })
  await peer.registry.prepareRepoTools!(thread.id)
  expect(list()).toContain('repo_open')
  const call = (workspaceId = ws.id, projectId?: string) =>
    peer.work.tools.call(thread, 'repo_open', { workspaceId, projectId }, new AbortController().signal)
  return { owner, tree, ws, thread, call, link, list }
}

it('opens two live shelf entries, reads origin HEAD and promotes only the requested repo', async () => {
  vi.stubEnv('HOME', root)
  try {
    const { thread, call, tree, owner, ws } = await linkedRepo()
    const repo = join(root, 'repo')
    localGit(root, 'clone', '-q', tree, repo)
    const second = await peer.registry.createWorkspace(repo, 'Second', { linkId: 'wl_3456789abcd0' })
    const firstProject = await peer.registry.createProject(second.id, 'First', 'local')
    const home = await peer.registry.createProject(second.id, 'Newer', 'local')
    await peer.registry.create({ projectId: home.id, threadType: 'chat' }, { eager: false })
    const invoke = (mode: string, projectId?: string) => peer.work.tools.call(thread, 'repo_open',
      { workspaceId: second.id, mode, projectId }, new AbortController().signal)
    const other = addLink(box.db, { workHost: 'box', workWorkspaceId: 'elsewhere', workSector: 'cosmic',
      workName: 'Elsewhere', codeHost: 'box', codeWorkspaceId: 'second', codeName: 'Second', codeLinkId: second.linkId! })
    await expect(invoke('read')).rejects.toThrow(/not linked/)
    const grant = addLink(box.db, { ...other, workWorkspaceId: owner.id, workName: owner.name, workSector: job.sector })
    localGit(tree, 'commit', '--allow-empty', '-qm', 'new origin head')
    const branches = localGit(repo, 'branch', '--list')
    const [, read, again] = await Promise.all([call(), invoke('read'), invoke('read')])
    expect(again).toEqual(read)
    const first = peer.store.getSession(thread.id)!.openedRepo!
    const detached = peer.store.getSession(thread.id)!.openedRepos![1]
    expect(detached).toMatchObject({ mode: 'read', branch: null, workspaceId: second.id, projectId: home.id })
    expect(textIn(read)).toContain(`Read ${second.id} at ${detached.cwd}.`)
    expect(localGit(detached.cwd, 'rev-parse', 'HEAD')).toBe(localGit(tree, 'rev-parse', 'HEAD'))
    expect(localGit(detached.cwd, 'branch', '--show-current')).toBe('')
    expect(localGit(repo, 'branch', '--list')).toBe(branches)
    await expect(invoke('write', firstProject.id)).rejects.toThrow(/changed/)
    const write = await invoke('write')
    expect(textIn(write)).toContain(` on tc/link-${thread.id}-${grant.id}.`)
    const row = peer.store.getSession(thread.id)!
    expect(row.openedRepo).toEqual(first)
    expect(row.openedRepos?.map(r => r.workspaceId)).toEqual([ws.id, second.id])
    expect(localGit(detached.cwd, 'branch', '--show-current')).toBe('')
    await expect(peer.registry.projectSites!.departure(thread.id)).rejects.toThrow(/only one/)
    dropLink(box.db, grant)
    await expect(invoke('write')).rejects.toThrow(/not linked/)
    await expect(call()).resolves.toHaveProperty('content')
  } finally { vi.unstubAllEnvs() }
})

it('a repo-side thread can open a sibling only through the live link from its own job', async () => {
  vi.stubEnv('HOME', root)
  try {
    const { owner, tree, ws, link } = await linkedRepo()
    const other = join(root, 'other')
    localGit(root, 'clone', '-q', tree, other)
    const second = await peer.registry.createWorkspace(other, 'Other', { linkId: 'wl_3456789abcd0' })
    const project = await peer.registry.createProject(second.id, 'Other', 'local')
    addLink(box.db, { ...link, codeWorkspaceId: 'other', codeLinkId: second.linkId! })
    const session = await peer.registry.create({ threadType: 'chat', scope: 'work',
      fromJob: { host: 'box', workspaceId: owner.id }, workspaceId: ws.id }, { eager: false })
    await peer.registry.prepareRepoTools!(session.id)
    const run = (name: string, args: Record<string, unknown>) => peer.work.tools.call(session, name, args, new AbortController().signal)
    expect((await run('repo_list', {})).structuredContent).toMatchObject({ repos: expect.arrayContaining([expect.objectContaining({ workspaceId: second.id })]) })
    const opened = await run('repo_open', { workspaceId: second.id, projectId: project.id })
    const now = peer.store.getSession(session.id)!
    expect(now.openedRepo).toMatchObject({ projectId: project.id, workspaceId: second.id })
    // The harnesses show a model a result's structuredContent in place of its text: the brief must be all there is.
    expect(opened.structuredContent).toBeUndefined()
    await peer.registry.checkOpenedRepo!(now)
    dropLink(box.db, link)
    await expect(peer.registry.checkOpenedRepo!(now)).rejects.toThrow(/changed/)
  } finally { vi.unstubAllEnvs() }
})

it('an unmarked repo thread needs a unique source job and cannot cross into the other shelf', async () => {
  vi.stubEnv('HOME', root)
  try {
    const owner = box.store.listWorkspaces()[0]!
    const make = async (name: string) => {
      const path = join(root, name)
      mkdirSync(path)
      localGit(path, 'init', '-q', '-b', 'main')
      localGit(path, 'commit', '--allow-empty', '-qm', 'start')
      const ws = await box.registry.createWorkspace(path, name)
      const link = addLink(box.db, { workHost: 'box', workWorkspaceId: owner.id, workName: owner.name,
        workSector: job.sector, codeHost: 'box', codeWorkspaceId: ws.id, codeName: name, codeLinkId: null })
      return { ws, link }
    }
    const source = await make('source')
    const target = await make('target')
    const thread = await box.registry.create({ workspaceId: source.ws.id, threadType: 'chat', provider: 'codex' }, { eager: false })
    const list = () => box.work.tools.listing(thread).map(t => t.name)
    expect(list()).toContain('repo_open')
    const open = () => box.work.tools.call(thread, 'repo_open', { workspaceId: target.ws.id }, new AbortController().signal)
    const result = await open()
    expect(textIn(result)).toContain(`with repo "${target.ws.id}"`)
    const warning = 'Only Docket’s send tools wait for the owner’s approval. Sends through raw servers or the shell do not.'
    expect(box.work.tools.listing(thread).find(t => t.name === 'repo_open')?.description).toContain(warning)
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining(warning) })
    await box.registry.send(thread.id, 'Continue.')
    const prompt = sent.mock.calls[0]?.[0]
    expect(prompt).toContain(warning)
    expect(prompt).toContain(box.registry.rowOf(thread.id)!.openedRepo!.cwd)
    expect(prompt).toContain(`merge_branch with repo "${target.ws.id}"`)
    expect(prompt).toContain(PROJECT_MATERIAL_RULE)
    expect(box.registry.rowOf(thread.id)?.cwd).toBe(source.ws.path)
    const other = addLink(box.db, { ...source.link, workWorkspaceId: 'other', workSector: 'cosmic' })
    expect(list()).not.toContain('repo_open')
    const saved = box.registry.rowOf(thread.id)!
    await expect(box.registry.checkOpenedRepo!(saved)).rejects.toThrow(/changed/)
    dropLink(box.db, other)
    await box.registry.checkOpenedRepo!(saved)
    dropLink(box.db, source.link)
    await expect(box.registry.checkOpenedRepo!(saved)).rejects.toThrow(/changed/)
  } finally { vi.unstubAllEnvs() }
})

it('gives a thread that opened a repo its house rules, journal and past threads, and its helper the same checkout', async () => {
  vi.stubEnv('HOME', root)
  try {
    const { tree, ws, thread } = await linkedRepo()
    const { registry } = peer
    const project = await registry.createProject(ws.id, 'Site build', 'local')
    registry.setProjectPreamble(project.id, 'Run the gate on {{project}}.', true)
    const past = await registry.create({ projectId: project.id, threadType: 'chat', title: 'Old fix' }, { eager: false })
    const open = () => peer.work.tools.call(thread, 'repo_open', { workspaceId: ws.id }, new AbortController().signal)
    const said = async () => JSON.stringify((await open()).content)
    const text = (await said()).replaceAll('\\"', '"')
    expect(text).toContain('Run the gate on Site build.')
    expect(text).toContain('skip a step that makes one')
    // The repo's own row goes by the repo's name (docs/agents/one-docket.md "A repo is one project").
    expect(text).toContain('The repo you opened is project "Site" (branch master)')
    expect(text).toContain(past.title)
    expect(text).toContain(join(tree, '.temp-code', 'PROJECT.md'))
    // The repo's own instruction files, by path in the thread's checkout: never their text.
    expect(text).not.toContain('Before you work in this repo')
    writeFileSync(join(registry.rowOf(thread.id)!.openedRepos![0]!.cwd, 'CLAUDE.md'), 'The word is kestrel.')
    // A job with rules of its own is given nothing of a repo's tier.
    configureOpenServers({ jobOf: () => ({ id: 'job', sector: 'purdue' }), settings: () => ({}) } as never)
    expect(await said()).not.toContain('Before you work in this repo')
    configureOpenServers({ jobOf: () => ({ id: 'job', sector: 'cosmic' }), settings: () => ({}) } as never)
    const withFile = (await said()).replaceAll('\\"', '"')
    expect(withFile).toContain(`- ${join(registry.rowOf(thread.id)!.openedRepos![0]!.cwd, 'CLAUDE.md')}`)
    expect(withFile).not.toContain('kestrel')
    // A compaction may drop it: the same call reads it again, and every later message says so without the text.
    expect(await said()).toContain('Run the gate on Site build.')
    await registry.send(thread.id, 'Fix it.')
    const mine = String(sent.mock.calls.at(-1)?.[0])
    expect(mine).toContain('repo_open gives its house rules. They are the owner’s own: follow them there.')
    expect(mine).not.toContain('Run the gate on Site build.')
    const { cwd, branch } = registry.rowOf(thread.id)!.openedRepos![0]!
    const helper = await registry.create({ parentId: thread.id }, { eager: false })
    await registry.send(helper.id, 'Do part of it.')
    const first = String(sent.mock.calls.at(-1)?.[0])
    expect(first).toContain(`Use the private worktree at ${cwd} on ${branch}.`)
    expect(first).toContain('never call merge_branch')
    expect(registry.reposOpen(helper.id).map((r) => r.cwd)).toEqual([cwd])
    expect(first).toContain('Run the gate on Site build.')
    expect(first).toContain('rebases and lands it: skip those steps')
    expect(first).toContain(`- ${join(cwd, 'CLAUDE.md')}\n`)
    expect(first).not.toContain('checkout of your own')
    await registry.send(helper.id, 'Go on.')
    const second = String(sent.mock.calls.at(-1)?.[0])
    expect(second).toContain(cwd)
    expect(second).not.toContain('Run the gate on Site build.')
  } finally { configureOpenServers(null); vi.unstubAllEnvs() }
})

it('rejects a malformed grant from the home before making a worktree', async () => {
  const { call, tree, link, thread } = await linkedRepo()
  const before = localGit(tree, 'worktree', 'list', '--porcelain')
  box.db.prepare('UPDATE work_links_rows SET id = ? WHERE id = ?').run('invalid/grant', link.id)
  await expect(call()).rejects.toThrow(/changed/)
  expect(localGit(tree, 'worktree', 'list', '--porcelain')).toBe(before)
  expect(peer.store.getSession(thread.id)?.openedRepo).toBeUndefined()
})

it('keeps the first checkout for old readers and rolls back a second open during a move', async () => {
  const { thread } = await linkedRepo()
  const first = { linkId: 'a', sector: job.sector, workspaceId: 'one', projectId: null, target: 'main', base: '/a', cwd: '/read', mode: 'read' as const, branch: null }
  const second = { ...first, linkId: 'b', workspaceId: 'two', base: '/b', cwd: '/write', mode: 'write' as const, branch: 'tc/link-two' }
  const old = peer.store.openJobRepo(thread.id, first).openedRepo
  expect(old).not.toHaveProperty('mode')
  peer.db.prepare('UPDATE sessions SET moving_to = ? WHERE id = ?').run('pc', thread.id)
  expect(() => peer.store.openJobRepo(thread.id, second)).toThrow(/moved/)
  peer.db.prepare('UPDATE sessions SET moving_to = NULL WHERE id = ?').run(thread.id)
  expect(peer.store.getSession(thread.id)?.openedRepos).toEqual([first])
  peer.store.openJobRepo(thread.id, second)
  const read = peer.store.listSessions().find(s => s.id === thread.id)
  expect(read).toMatchObject({ openedRepo: old, openedRepos: [first, second] })
  const remote = SessionMetaSchema.parse(read)
  expect(remote.openedRepo).toEqual(old)
  expect(remote).not.toHaveProperty('openedRepos')
  const write = { ...first, mode: 'write' as const, branch: 'tc/link-one', cwd: '/new' }
  expect(peer.store.openJobRepo(thread.id, write)).toMatchObject({ openedRepo: { cwd: '/new' }, openedRepos: [write, second] })
  expect(() => peer.store.openJobRepo(thread.id, first)).toThrow(/changed/)
})

it('opens only the live job link, keeps its private tree and press rule through later turns and refuses to move it to an older peer', async () => {
  vi.stubEnv('HOME', root)
  try {
    const { tree, thread, ws, call, link } = await linkedRepo()
    const { registry, store } = peer
    const before = localGit(tree, 'rev-parse', 'HEAD')
    const child = await registry.create({ parentId: thread.id }, { eager: false })
    const get = (id: string) => store.getSession(id)
    expect(projectPressUp(get, child.id)).toBe(false)
    expect(workBridgeRefusal('app.mergeBranch', { sessionId: thread.id }, get)).toContain("Open one with repo_open first")
    await expect(call('other')).rejects.toThrow(/other is not linked/)
    await expect(call(ws.id, 'unknown')).rejects.toThrow(/not a project/)
    expect(get(thread.id)?.openedRepo).toBeUndefined()
    const result = await call('site-at-home')
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining(PROJECT_MATERIAL_RULE) })
    const updated = get(thread.id)!
    const repo = updated.openedRepo!
    expect(SessionMetaSchema.parse(updated).openedRepo).toEqual(repo)
    expect(updated).toMatchObject({ scope: 'work', cwd: thread.cwd })
    expect(repo.workspaceId).toBe(ws.id)
    expect(repo.cwd).not.toBe(tree)
    expect(localGit(repo.cwd, 'branch', '--show-current')).toBe(`tc/link-${thread.id}-${link.id}`)
    writeFileSync(join(repo.cwd, 'private.txt'), 'code')
    expect(localGit(tree, 'rev-parse', 'HEAD')).toBe(before)
    expect(localGit(tree, 'status', '--porcelain')).toBe('')
    expect(await call()).toEqual(result)
    expect(workScopeEnv(updated)).toMatchObject({ TEMP_CODE_SCOPE: 'work', TEMP_CODE_REPO_OPEN: '1' })
    expect(workBridgeRefusal('app.mergeBranch', { sessionId: thread.id }, get)).toBeNull()
    // A chat that may pin itself: the engine tells it that it is no master yet.
    expect(workBridgeRefusal('app.batchGate', { sessionId: thread.id }, get)).toBeNull()
    expect(get(child.id)).toMatchObject({ projectPress: true })
    const later = await registry.create({ parentId: thread.id }, { eager: false })
    const grandchild = await registry.create({ parentId: later.id }, { eager: false })
    expect(projectPressUp(get, thread.id)).toBe(true)
    for (const id of [child.id, later.id, grandchild.id]) {
      expect(get(id)?.openedRepo).toBeUndefined()
      expect(projectPressUp(key => key === id ? get(id) : null, id)).toBe(true)
      expect(workBridgeRefusal('app.mergeBranch', { sessionId: id }, get)).toBe(NO_REPO_OPEN)
    }
    const reviewer = await registry.create({ parentId: thread.id, agentType: 'reviewer' }, { cwd: tree, eager: false })
    expect(reviewer.cwd).toBe(tree)
    expect(peer.work.tools.of(reviewer)).toBeNull()
    expect(peer.work.ctx.scopeOf(reviewer.id)).toBeNull()
    expect(workBridgeRefusal('app.reportFindings', { sessionId: reviewer.id }, get)).toBeNull()
    registry.projectMovePeer = () => ({ name: 'Old PC', allowed: false, relay: false })
    await expect(registry.freezeForMove(thread.id, ids => setMovingTo(peer.db, ids, 'pc', 'move'))).rejects.toThrow(/Update Docket on Old PC/)
    await registry.checkOpenedRepo!(updated)
    dropLink(box.db, link)
    await expect(registry.checkOpenedRepo!(updated)).rejects.toThrow(/changed/)
    await expect(call()).rejects.toThrow(/not linked/)
    expect(get(thread.id)?.openedRepo).toEqual(repo)
  } finally { vi.unstubAllEnvs() }
})

it.each(['given', 'managed'] as const)('a cached repo_open on a %s computer has no authority', async binding => {
  const { thread, call } = await linkedRepo()
  kind = binding
  await expect(call()).rejects.toThrow(/own computers/)
  expect(peer.store.getSession(thread.id)?.openedRepo).toBeUndefined()
})

it('the Claude SDK adds only merge_branch to the live app server after a successful open', async () => {
  vi.stubEnv('HOME', root)
  await loadClaudeSdk()
  try {
    const { thread, ws } = await linkedRepo()
    setAppToolsRegistry(peer.registry)
    setAppWork(peer.work)
    const app = appToolsMcp(thread)
    const options = withWorkTools({ mcpServers: { app } }, thread)
    type Server = { instance: { _registeredTools: Record<string, { handler: (args: unknown, extra: unknown) => Promise<unknown> }> } }
    const tools = (app as unknown as Server).instance._registeredTools
    const work = (options.mcpServers!.work as unknown as Server).instance._registeredTools
    expect(tools.merge_branch).toBeUndefined()
    await expect(work.repo_open.handler({ workspaceId: 'outside' }, {})).resolves.toMatchObject({ isError: true })
    expect(tools.merge_branch).toBeUndefined()
    await expect(work.repo_open.handler({ workspaceId: ws.id }, {})).resolves.toMatchObject({ content: [{ text: expect.stringContaining('to land into master') }] })
    expect(tools.merge_branch).toBeDefined()
    expect(tools.restart_elsewhere).toBeUndefined()
    const resumed = appToolsMcp(peer.registry.get(thread.id)!) as unknown as Server
    expect(resumed.instance._registeredTools.merge_branch).toBeDefined()
  } finally {
    setAppWork(null)
    vi.unstubAllEnvs()
  }
})

it('checks the other job by name, fetches by the home’s link and keeps both checkouts', async () => {
  vi.stubEnv('HOME', root)
  try {
    const { owner, call, thread } = await linkedRepo()
    const other = await peer.registry.createWorkspace(mkdtempSync(join(root, 'other-')), 'Other')
    addLink(box.db, {
      workHost: 'box', workWorkspaceId: 'other-job', workSector: 'cosmic', workName: 'Other job',
      codeHost: 'peer', codeWorkspaceId: other.id, codeName: 'Other', codeLinkId: null
    })
    const fetchRepo = peer.deps.fetchJobRepo = vi.fn(async (_host: string, linkId: string) => {
      const path = mkdtempSync(join(root, 'copy-'))
      localGit(path, 'init', '-q', '-b', 'main')
      localGit(path, 'commit', '--allow-empty', '-qm', 'first')
      return (await peer.registry.createWorkspace(path, 'Copy', { linkId })).id
    })
    await expect(call(other.id)).rejects.toThrow(/Other is not linked to purdue/)
    expect(fetchRepo).not.toHaveBeenCalled()
    const link = addLink(box.db, {
      workHost: 'box', workWorkspaceId: owner.id, workSector: 'purdue', workName: owner.name,
      codeHost: 'box', codeWorkspaceId: 'remote', codeName: 'Copy', codeLinkId: 'wl_FzZZZCKUcKhm'
    })
    expect(textIn(await call('remote'))).toContain('to land into main')
    expect(fetchRepo).toHaveBeenCalledWith('box', link.codeLinkId)
    expect(peer.store.getSession(thread.id)?.openedRepo?.linkId).toBe(link.id)
    expect(textIn(await call())).toContain('to land into master')
    const row = peer.store.getSession(thread.id)!
    expect(row.openedRepo?.linkId).toBe(link.id)
    expect(row.openedRepos).toHaveLength(2)
    await expect(call(other.id)).rejects.toThrow(/not linked/)
  } finally { vi.unstubAllEnvs() }
})

it('a local home must still prove ownership and the exact sector to the box', async () => {
  const { owner, link } = await linkedRepo()
  const t = await box.registry.create({ threadType: 'chat', workspaceId: owner.id }, { eager: false })
  expect(box.work.tools.listing(t).map(x => x.name)).toContain('repo_open')
  expect(await box.service.repoLinks(owner)).toEqual([link])
  box.route.ownHost = () => false
  expect(box.work.tools.listing(t).map(x => x.name)).not.toContain('repo_open')
  await expect(box.service.repoLinks(owner)).rejects.toThrow(/own computers/)
  box.route.ownHost = () => true
  box.db.prepare('DELETE FROM work_job_homes WHERE sector = ?').run(job.sector)
  await expect(box.service.repoLinks(owner)).rejects.toThrow(/confirm/)
})

function secondCopy() {
  peer.store.insertWorkspace({ kind: 'work', ...job, name: 'Mine', git: false, createdAt: 1, id: 'mine', path: root })
  return { workspaceId: 'mine', home: 'box', sector: job.sector }
}

it('folds only the confirmed local copy, preserving its thread, folder, drafts and inactive controls', async () => {
  const target = secondCopy()
  const { workspaceId } = target
  const local = { kind: 'local' as const, caps: ['admin' as const] }
  const session = await peer.registry.create({ threadType: 'chat', workspaceId }, { eager: false })
  writeFileSync(join(root, 'keep'), 'local')
  box.work.settings.setWorkspace(box.registry.listWorkspaces()[0]!.id, { windowsVm: false })
  peer.work.settings.setWorkspace(workspaceId, { windowsVm: true })
  addRule(peer.db, workspaceId, 'Old local guidance')
  const { store } = outboxHostOf(peer.work.ctx)!
  store.setAuto(workspaceId, true, 'owner')
  const wait = store.insert({ workspaceId, sessionId: session.id, sector: job.sector, kind: 'teams.post', origin: 'app',
    why: 'pillar', summary: 'Wait', verb: 'Post', account: null, payload: {}, state: 'held' })
  const grant = store.addGrant({ workspaceId, kind: 'teams.post', matcher: {}, label: 'Old', madeFrom: { at: 'host', id: wait.id } })
  await setLink(peer.work.ctx, { workWorkspaceId: workspaceId, code: { host: 'far', workspaceId: 'old' }, linked: true }, local)
  expect(allLinks(peer.db)).toHaveLength(1)
  const push = vi.spyOn(peer.work.ctx, 'push')
  const fold = () => peer.work.handle({ id: 'f', method: 'work.home.fold', params: target }, LOCAL_PRINCIPAL)
  await expect(fold()).resolves.toMatchObject({ result: { folded: true } })
  expect(push).toHaveBeenCalledWith({ push: 'work.outbox.auto', workspaceId, on: false }, { need: 'read' })
  const row = peer.registry.listWorkspaces()[0]!
  expect(row).toMatchObject({ id: workspaceId, home: 'box', path: root, sector: job.sector })
  expect(readFileSync(join(root, 'keep'), 'utf8')).toBe('local')
  expect(peer.registry.get(session.id)?.workspaceId).toBe(workspaceId)
  expect(store.byRef({ at: 'host', id: wait.id })).toMatchObject({ state: 'held', pressOnly: true })
  expect(store.autoOn(workspaceId)).toBe(false)
  expect(store.autoList()).toEqual([])
  expect(await peer.service.read(row, 'settings')).toMatchObject({ settings: { windowsVm: false } })
  expect((await peer.service.read(row, 'rules')).rules).toEqual([])
  expect(allLinks(peer.db)).toEqual([])
  expect((await peer.service.read(row, 'links')).links).toEqual([])
  const previous = (p: Principal) => peer.work.handle({ id: 'p', method: 'work.home.previous', params: { workspaceId } }, p)
  expect(await previous(LOCAL_PRINCIPAL)).toMatchObject({ result: { settings: { windowsVm: true },
    rules: [{ text: 'Old local guidance' }], grants: [{ id: grant.id }] } })
  await expect(previous(by)).rejects.toThrow()
  await expect(fold()).rejects.toThrow()
})

it('refuses a thread, remote key, wrong target, wrong sector, stale claim and a binding lost during the read', async () => {
  const target = secondCopy()
  for (const caller of [by, { kind: 'local' as const, thread: 't' }]) await expect(peer.service.fold(target, caller)).rejects.toThrow()
  for (const patch of [{ sector: 'life' }, { workspaceId: 'other' }, { home: 'peer' }, { home: 'elsewhere' }] as const)
    await expect(peer.service.fold({ ...target, ...patch }, LOCAL_PRINCIPAL)).rejects.toThrow()
  const pending = peer.service.fold(target, LOCAL_PRINCIPAL)
  peer.route.ownHost = () => false
  await expect(pending).rejects.toThrow()
  expect(peer.registry.listWorkspaces()[0]!.home).toBeUndefined()
})

async function withAddons() {
  const target = secondCopy()
  const { FAKE_SPEC: spec } = await import('../outbox/rig')
  const { addons } = peer
  const add = (name: string, workspaceId: string | null) => addons.set({ name, workspaceId, spec }, { kind: 'person' })
  const old = add('notes', target.workspaceId)
  const key = add('lifeos', target.workspaceId)
  addons.setWorkMarks(key.id, { role: 'lifeos' })
  const allowed = add('notes', null)
  addons.setWorkMarks(allowed.id, { forWork: true })
  add('private', null)
  for (const [row, name] of [[old, 'local'], [allowed, 'shared']] as const) {
    addons.setTools(row.id, [{ name, exposed: 'notes__' + name, description: name, inputSchema: {} }])
    addons.setStatus(row.id, { state: 'ready', tools: 1, at: 1 })
  }
  return { target, old, key, allowed }
}

it('cuts off an old tool immediately and lists only managed LifeOS and global Work add-ons on the next turn', async () => {
  const { target, old, allowed } = await withAddons()
  const session = await peer.registry.startWith({ threadType: 'chat', provider: 'codex', workspaceId: target.workspaceId }, 'List notes.')
  const host = new AddonHost({ store: peer.addons, grants: { read: async () => null }, platform: () => 'linux', cwd: () => root })
  const tools = { store: peer.addons, sessions: peer.registry, host, rpc: { handle: vi.fn() },
    environmentId: 'peer', workspaceName: () => null }
  const current = () => peer.registry.get(session.id)!
  const find = () => JSON.parse(appAddonFind(tools, current(), {}))
  expect(find()).toContainEqual(expect.objectContaining({ tools: ['notes__local'] }))
  await peer.service.fold(target, LOCAL_PRINCIPAL)
  // A project thread and a code thread the folded job started read the same: the retired row of the job's own is not
  // listed there and does not shadow his live global server of the same name.
  const { visibleAddons } = await import('../../addons/scope')
  for (const scope of [`~linked:${target.workspaceId}`, `~linked:repo|${target.workspaceId}`]) {
    const listed = visibleAddons(peer.addons, scope).map((row) => row.id)
    expect(listed, scope).toContain(allowed.id)
    expect(listed, scope).not.toContain(old.id)
  }
  const stale = await host.call(old.id, 'local', {}, { sessionId: session.id, work: true })
  expect(stale).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('no longer applies') }] })
  peer.registry.append(session.id, { type: 'status', status: 'idle' })
  await vi.waitFor(() => expect(disposed).toHaveBeenCalledWith(session.id))
  await peer.registry.send(session.id, 'List notes again.')
  expect(find()).toEqual([expect.objectContaining({ addon: 'notes', tools: ['notes__shared'] }),
    expect.objectContaining({ addon: 'lifeos' })])
  expect(appAddonFind(tools, current(), { query: 'local' })).not.toContain('notes__local')
  expect(await appAddonCall(tools, current(), { tool: 'notes__local' })).toMatchObject({ isError: true })
})

it('checks the old tool again if the owner folds while its call waits for a decision', async () => {
  const { target, old } = await withAddons()
  const host = new AddonHost({ store: peer.addons, grants: { read: async () => null }, platform: () => 'linux', cwd: () => root })
  host.setGate({ peek: () => 'run', async decide() {
    await peer.service.fold(target, LOCAL_PRINCIPAL)
    return { run: true as const }
  } })
  expect(await host.call(old.id, 'local', {}, { work: true })).toMatchObject({
    isError: true, content: [{ text: expect.stringContaining('no longer applies') }]
  })
})

it('lists only names and IDs and lets only the local owner remove the folded workspace’s own add-on', async () => {
  const { target, old, key, allowed } = await withAddons()
  const { workspaceId } = target
  const remove = (p: Principal, addonId = old.id, id = workspaceId) => peer.work.handle({ id: 'r',
    method: 'work.home.removeAddon', params: { workspaceId: id, addonId } }, p)
  await expect(remove(LOCAL_PRINCIPAL)).rejects.toThrow()
  await peer.service.fold(target, LOCAL_PRINCIPAL)
  expect(peer.service.previous(workspaceId, LOCAL_PRINCIPAL).addons).toEqual([{ id: old.id, name: old.name }])
  await expect(remove(by)).rejects.toThrow()
  await expect(remove({ kind: 'local', thread: 't' })).rejects.toThrow()
  await expect(remove(LOCAL_PRINCIPAL, key.id)).rejects.toThrow()
  await expect(remove(LOCAL_PRINCIPAL, allowed.id)).rejects.toThrow()
  await expect(remove(LOCAL_PRINCIPAL, old.id, 'elsewhere')).rejects.toThrow()
  peer.route.ownHost = () => false
  await expect(remove(LOCAL_PRINCIPAL)).rejects.toThrow()
  peer.route.ownHost = () => true
  expect(() => peer.addons.remove(old.id)).toThrow('Change this on Home')
  await expect(remove(LOCAL_PRINCIPAL)).resolves.toMatchObject({ result: { removed: true } })
  expect(peer.addons.get(old.id)).toBeNull()
  expect(peer.addons.get(key.id)).toBeTruthy()
  expect(peer.addons.get(allowed.id)).toBeTruthy()
  expect(peer.service.previous(workspaceId, LOCAL_PRINCIPAL).addons).toEqual([])
})

it('refreshes provider tools at the turn boundary, keeping the folded thread', async () => {
  const target = secondCopy()
  const session = await peer.registry.startWith({ threadType: 'chat', provider: 'codex', workspaceId: target.workspaceId }, 'Draft a note.')
  await peer.service.fold(target, LOCAL_PRINCIPAL)
  expect(disposed).not.toHaveBeenCalledWith(session.id)
  peer.registry.append(session.id, { type: 'status', status: 'idle' })
  await vi.waitFor(() => expect(disposed).toHaveBeenCalledWith(session.id))
  expect(peer.registry.get(session.id)?.workspaceId).toBe(target.workspaceId)
})

it('never moves or retires the original folder, even if the home disappears', async () => {
  const target = secondCopy()
  await peer.service.fold(target, LOCAL_PRINCIPAL)
  box.db.exec('DELETE FROM work_job_homes')
  await peer.service.cleanup.sweep(Date.now() + UNUSED_MS)
  await expect(peer.service.remove(target.workspaceId, LOCAL_PRINCIPAL)).rejects.toThrow('original folder')
  expect(peer.registry.listWorkspaces()[0]?.path).toBe(root)
})

it.each(['scheduled', 'sending'])('blocks folding during a %s send and rolls back the whole change', async state => {
  const target = secondCopy()
  const { store } = outboxHostOf(peer.work.ctx)!
  const wait = store.insert({ workspaceId: target.workspaceId, sessionId: null, sector: job.sector, kind: 'teams.post', origin: 'app',
    why: 'pillar', summary: 'Wait', verb: 'Post', account: null, payload: {}, state: 'held' })
  peer.db.prepare('UPDATE work_held_acts SET state=? WHERE id=?').run(state, wait.id)
  await expect(peer.service.fold(target, LOCAL_PRINCIPAL)).rejects.toThrow('send')
  expect(peer.registry.listWorkspaces()[0]?.home).toBeUndefined()
  expect(store.get(wait.id)).toMatchObject({ state, pressOnly: false })
})

it('shows the local owner unsent files from a deleted thread and blocks idle and manual retirement', async () => {
  const row = await peer.service.ensure(job, 'box')
  peer.db.exec('CREATE TABLE work_job_open(workspace TEXT, disk TEXT, thread TEXT, dirty INTEGER)')
  peer.db.prepare('INSERT INTO work_job_open VALUES (?,?,?,1)').run(row.id, '/private/edit', 'gone')
  const list = (principal: Principal) => peer.work.handle({ method: 'work.home.list', id: 'read' }, principal)
  ask.mockResolvedValueOnce({ homes: [], copies: [] } as never)
  expect(await list(LOCAL_PRINCIPAL)).toMatchObject({ result: { localFiles: { unsaved: [{ workspaceId: row.id, disk: '/private/edit' }] } } })
  await expect(list(by)).rejects.toThrow()
  await expect(list({ kind: 'local', thread: 't' })).rejects.toThrow()
  await peer.service.cleanup.sweep(Date.now() + UNUSED_MS)
  await expect(peer.service.remove(row.id, LOCAL_PRINCIPAL)).rejects.toThrow('working files')
  expect(peer.registry.listWorkspaces()).toHaveLength(1)
  peer.db.exec('DELETE FROM work_job_open')
  await peer.service.remove(row.id, LOCAL_PRINCIPAL)
  expect(peer.registry.listWorkspaces()).toEqual([])
})

it('refuses a mismatched custom owner locally and checks the binding again after the reply', async () => {
  const { ensureBindings, saveBinding, ownerTag } = await import('../lifeos/bindings')
  const account = { issuer: 'test', ownerId: 'mine' }
  const sector = 's_' + '1'.repeat(24)
  const target = { workspaceId: 'mine', sector, home: 'box', sectorOwner: ownerTag(account) }
  peer.store.insertWorkspace({ id: 'mine', kind: 'work', sector, name: 'Mine', git: false, createdAt: 1, path: root })
  ensureBindings(peer.db)
  saveBinding(peer.db, 'mine', sector, account as never)
  vi.spyOn(lifeosHostOf(peer.work.ctx)!.directory, 'account').mockReturnValue(account as never)
  await expect(peer.service.fold({ ...target, sectorOwner: '2'.repeat(64) }, LOCAL_PRINCIPAL)).rejects.toThrow('another LifeOS')
  expect(ask).not.toHaveBeenCalled()
  ask.mockResolvedValueOnce({ claim: { ...target, name: 'Box' } })
  const fold = peer.service.fold(target, LOCAL_PRINCIPAL)
  saveBinding(peer.db, 'mine', sector, { ...account, ownerId: 'someone else' } as never)
  await expect(fold).rejects.toThrow('another LifeOS')
  expect(peer.registry.listWorkspaces()[0]?.home).toBeUndefined()
})

it('keeps the independent row while offline and rolls the press mark back if the fold fails', async () => {
  const target = secondCopy()
  const { store } = outboxHostOf(peer.work.ctx)!
  const item = store.insert({ workspaceId: target.workspaceId, sessionId: null, sector: job.sector, kind: 'mail.send',
    summary: 'Draft', origin: 'test', why: 'lifeos', verb: 'Send', payload: {}, runKey: 'lifeos:outbox:pending' })
  const link = peer.route.link!()!
  link.connected = false
  await expect(peer.service.fold(target, LOCAL_PRINCIPAL)).rejects.toThrow('offline')
  link.connected = true
  peer.db.exec("CREATE TRIGGER refuse_fold BEFORE INSERT ON work_folded_jobs BEGIN SELECT RAISE(ABORT, 'test failure'); END")
  await expect(peer.service.fold(target, LOCAL_PRINCIPAL)).rejects.toThrow('test failure')
  expect(peer.registry.listWorkspaces()[0]?.home).toBeUndefined()
  expect(store.get(item.id)).toMatchObject({ state: 'held', pressOnly: false })
})

function moveHost(h: typeof box): MoveHost {
  ensureCanvasTables(h.db)
  ensureMovedTable(h.db)
  const here = join(root, h.deps.environmentId)
  return {
    environmentId: h.deps.environmentId, db: h.db, dataDir: here, home: () => here,
    projectSites: () => h.registry.projectSites, projectMoves: () => true,
    workRoot: () => here, pathMap: () => ({ roots: {}, prefixes: {} }),
    claudeDir: () => join(here, '.claude'), codexDir: () => join(here, '.codex'),
    forget: ids => h.store.forgetSessions(ids)
  }
}

it.each([false, true])('moves a private branch and a waiting act to a fresh stand-in (repo_open %s)', async opened => {
  vi.stubEnv('HOME', root)
  const office: WorkModule = { id: 'office', ensure() {}, acts: officeActs({ carrier: () => null }) }
  WORK_MODULES.push(office)
  try {
    const owner = box.store.listWorkspaces()[0]!
    const linkId = 'wl_us6SyCKUcKhm'
    const base = join(root, 'base')
    mkdirSync(base)
    localGit(base, 'init', '-q', '-b', 'master')
    writeFileSync(join(base, 'old.txt'), 'old')
    localGit(base, 'add', '.')
    localGit(base, 'commit', '-qm', 'first')
    const local = await box.registry.createWorkspace(base, 'Local', { linkId })
    const copy = join(root, 'copy')
    localGit(root, 'clone', '-q', base, copy)
    const remote = await peer.registry.createWorkspace(copy, 'Copy', { linkId })
    const link = addLink(box.db, { workHost: 'box', workWorkspaceId: owner.id, workSector: job.sector,
      workName: owner.name, codeHost: 'box', codeWorkspaceId: local.id, codeName: 'Local', codeLinkId: linkId })
    const thread = await box.registry.create({ threadType: 'chat', scope: 'work', workspaceId: opened ? owner.id : local.id,
      ...(!opened ? { fromJob: { host: 'box', workspaceId: owner.id } } : {}) }, { eager: false })
    const id = thread.id
    if (opened) await box.work.tools.call(thread, 'repo_open', { workspaceId: local.id }, new AbortController().signal)
    const child = await box.registry.create({ parentId: id }, { eager: false })
    const held = new HeldStore(box.db)
    const item = held.insert({ workspaceId: owner.id, sessionId: id, sector: job.sector, kind: 'office.mail.send',
      summary: 'Wrong summary', origin: 'other', why: 'pillar', verb: 'Discard', account: 'owner@example.org',
      payload: { host: 'box', account: 'owner@example.org', to: ['reader@example.org'], subject: 'Test', html: 'only when approved' } })
    const src = moveHost(box)
    const dst = moveHost(peer)
    const { ticket, cwd } = await box.registry.projectSites!.departure(id)
    localGit(cwd, 'commit', '--allow-empty', '-qm', 'private')
    writeFileSync(join(cwd, 'old.txt'), 'changed')
    writeFileSync(join(cwd, 'new.txt'), 'untracked')
    const wip = (await snapshot(cwd))!
    const ref = 'refs/docket/wip/' + id
    localGit(cwd, 'update-ref', ref, wip.commit)
    const branch = (await prepareBranch(cwd, join(root, 'stage'), { project: { ticket, head: wip.head, commit: wip.commit } }))!
    setMovingTo(box.db, [id, child.id], 'peer', 'move')
    expect(() => held.claim(item.id, 'owner')).toThrow(/moving/)
    if (!opened) {
      setMovingTo(box.db, [id, child.id], null, null)
      box.db.prepare("UPDATE work_held_acts SET state='sending' WHERE id=?").run(item.id)
      setMovingTo(box.db, [id, child.id], 'peer', 'move')
      await expect(MoveExport.build(src, id, 'move', 'peer', branch)).rejects.toThrow(/pending send/)
      box.db.prepare("UPDATE work_held_acts SET state='held' WHERE id=?").run(item.id)
    }
    const exp = await MoveExport.build(src, id, 'move', 'peer', branch)
    const incoming = new MoveImports(dst)
    for (const denied of ['given', 'managed'] as const) {
      kind = denied
      await expect(incoming.begin(exp.manifest)).rejects.toThrow()
      expect(peer.store.getSession(id)).toBeNull()
    }
    kind = 'own'
    const waiting = new HeldStore(peer.db)
    if (opened) {
      const modules = exp.manifest.modules!
      const sent = modules['project-held'][0] as Record<string, unknown>
      for (const change of [{ kind: 'unknown' }, { kind: 'mail.send' }, { payload: '{}' }, { account: 'other@example.org' }]) {
        const altered = { ...exp.manifest, modules: { ...modules, 'project-held': [{ ...sent, ...change }] } }
        await expect(incoming.begin(altered)).rejects.toThrow()
        expect(waiting.get(item.id)).toBeNull()
        expect(peer.store.getSession(id)).toBeNull()
      }
      await incoming.begin(exp.manifest)
      expect(() => waiting.claim(item.id, 'owner')).toThrow(/moving/)
      await incoming.forget('move')
      dropLanding(dst, { moveId: 'move' })
      expect(waiting.get(item.id)).toBeNull()
      expect(held.get(item.id)?.state).toBe('held')
    }
    const answer = await incoming.begin(exp.manifest)
    expect(() => waiting.claim(item.id, 'owner')).toThrow(/moving/)
    const bundle = await branch.makeBundle(answer.branchPlan!.have)
    for (let c = 0; c < bundle!.chunks; c++) incoming.branchChunk(exp.branchFrame('bundle', c))
    await incoming.branchCommit('move', { transport: 'bundle', bundle, patch: null })
    for (let i = 0; i < exp.manifest.parts; i++) incoming.part(exp.part(i))
    incoming.commit('move', exp.digest())
    tombstone(src, exp.ids, 'peer')
    claimLanding(dst, { moveId: 'move' })
    expect(held.get(item.id)).toBeNull()
    const row = peer.store.getSession(id)!
    const standIn = peer.registry.listWorkspaces().find(w => w.kind === 'work')!
    expect(standIn.home).toBe('box')
    expect(waiting.get(item.id)).toMatchObject({ pressOnly: true, state: 'held', workspaceId: standIn.id, grantId: null,
      decidedBy: null, origin: 'app', verb: 'Send', account: 'owner@example.org', summary: 'Send to reader@example.org: Test' })
    const fresh = row.openedRepo?.cwd ?? row.cwd
    expect(fresh).not.toBe(copy)
    expect(localGit(copy, 'status', '--porcelain')).toBe('')
    expect(localGit(copy, 'rev-parse', ref)).toBe(wip.commit)
    expect(localGit(fresh, 'rev-parse', 'HEAD')).toBe(wip.head)
    expect(localGit(fresh, 'branch', '--show-current')).toBe(opened ? `tc/link-${id}-${ticket.grant}` : 'tc/link-' + id)
    if (opened) await peer.registry.checkOpenedRepo!(row)
    expect(readFileSync(join(fresh, 'old.txt'), 'utf8')).toBe('changed')
    expect(readFileSync(join(fresh, 'new.txt'), 'utf8')).toBe('untracked')
    if (opened) {
      expect(row.cwd).toBe(standIn.path)
      expect(row.openedRepo?.workspaceId).toBe(remote.id)
    } else {
      expect(row.linkFrom).toMatchObject({ projectSector: job.sector, workspaceId: standIn.id, host: 'peer' })
      expect(row.workspaceId).toBe(remote.id)
    }
    expect(projectPressUp(key => peer.store.getSession(key), child.id)).toBe(true)
    const confirm = () => opened ? peer.registry.checkOpenedRepo!(row) : peer.registry.projectSites!.confirm(row)
    await confirm()
    dropLink(box.db, link)
    await expect(confirm()).rejects.toThrow(/link|changed/)
  } finally {
    WORK_MODULES.splice(WORK_MODULES.indexOf(office), 1)
    vi.unstubAllEnvs()
  }
})

it('checks a matching server and its home rule anew on each stand-in call', async () => {
  const jobHere = await peer.service.ensure(job, 'box')
  const owner = box.registry.listWorkspaces()[0]!
  const { FAKE_SPEC: spec } = await import('../outbox/rig')
  const server = box.addons.set({ name: 'tracker', workspaceId: null, spec }, { kind: 'person' })
  peer.addons.put(server)
  const tool = { name: 'read', description: 'Read', inputSchema: {}, exposed: 'tracker__read', readOnly: true }
  for (const host of [box, peer]) host.addons.setTools(server.id, [tool])
  const local = { kind: 'local' as const, caps: ['admin'] }
  const settings = outboxHostOf(box.work.ctx)!.servers
  const client = outboxHostOf(peer.work.ctx)!.servers
  settings.change(owner.id, server.id, true, local)
  expect(await client.check(jobHere, server, 'read')).toEqual({ rule: 'runs', unset: true })
  expect(client.visible(jobHere, server)).toBe(true)
  await box.work.handle({ id: 'set', method: 'work.outbox.setRules', params: { addonId: server.id, rules: { read: 'off' } } }, LOCAL_PRINCIPAL)
  expect(await client.check(jobHere, server, 'read')).toEqual({ rule: 'off', unset: false })
  ask.mockRejectedValueOnce(new Error('home offline'))
  await expect(client.check(jobHere, server, 'read')).rejects.toThrow()
  expect(client.visible(jobHere, server)).toBe(false)
  peer.addons.setTools(server.id, [{ ...tool, description: 'Changed' }])
  await expect(client.check(jobHere, server, 'read')).rejects.toThrow()
  box.addons.setTools(server.id, [{ ...tool, description: 'Changed' }])
  expect(await client.check(jobHere, server, 'read')).toEqual({ rule: 'off', unset: false })
  for (const role of ['managed', 'given'] as const) {
    kind = role
    await expect(client.check(jobHere, server, 'read')).rejects.toThrow()
  }
  kind = 'own'
  expect(await client.check(jobHere, server, 'read')).toEqual({ rule: 'off', unset: false })
  settings.change(owner.id, server.id, false, local)
  await expect(client.check(jobHere, server, 'read')).rejects.toThrow()
  expect(client.visible(jobHere, server)).toBe(false)
  expect(() => client.change(jobHere.id, server.id, true, local)).toThrow()
})

it('reads the project list from the home and keeps both writes and copies off the stand-in', async () => {
  const row = await peer.service.ensure(job, 'box')
  const workspaceId = box.store.listWorkspaces()[0].id
  const params = { workspaceId, name: 'Autumn', requestId: 'f9942378-c8da-4074-86af-2d4e33f5d123' }
  await box.work.handle({ id: 'a', method: 'work.projects.create', params }, LOCAL_PRINCIPAL)
  const read = () => peer.work.handle({ id: 'b', method: 'work.projects.list', params: { workspaceId: row.id } }, LOCAL_PRINCIPAL)
  expect(await read()).toMatchObject({ result: { host: 'box', projects: [{ name: 'Autumn' }] } })
  await expect(peer.work.handle({ id: 'c', method: 'work.projects.create', params: { ...params, workspaceId: row.id } }, LOCAL_PRINCIPAL)).rejects.toThrow('home')
  expect(peer.db.prepare('SELECT * FROM workspace_projects').all()).toEqual([])
  kind = 'managed'
  await expect(read()).rejects.toThrow()
})

it('creates a real worktree offline, then files Work in that row through the checked job link', async () => {
  vi.stubEnv('HOME', root)
  try {
    const owner = box.store.listWorkspaces()[0]!
    const tree = join(root, 'garden')
    mkdirSync(tree)
    localGit(tree, 'init', '-q', '-b', 'main')
    localGit(tree, 'commit', '--allow-empty', '-qm', 'first')
    const linkId = 'wl_us6SyCKUcKhm'
    const repo = await box.registry.createWorkspace(tree, 'Garden', { linkId })
    const link = addLink(box.db, { workHost: 'box', workWorkspaceId: owner.id, workSector: job.sector,
      workName: owner.name, codeHost: 'box', codeWorkspaceId: repo.id, codeName: 'Garden', codeLinkId: linkId })
    const params = { workspaceId: owner.id, name: 'Autumn', requestId: 'f9942378-c8da-4074-86af-2d4e33f5d123',
      repo: { mode: 'worktree' as const, branch: 'autumn', homeLinkId: linkId } }
    box.work.ctx.lifeos.connected = () => false
    const result = await box.work.handle({ id: 'a', method: 'work.projects.create', params }, LOCAL_PRINCIPAL)
    expect(result).toMatchObject({ result: { projects: [{ name: 'Autumn', branch: 'autumn', pending: ['lifeos'] }] } })
    const row = box.registry.listProjects().find(p => p.workspaceId === repo.id)!
    expect(row.linkId).toMatch(/^pl_[\w-]{12}$/)
    expect(localGit(row.cwd, 'branch', '--show-current')).toBe('autumn')
    // Simulate a confirmed LifeOS write. The service tests cover the retry itself.
    box.work.ctx.lifeos.connected = () => true
    box.registry.fileCodeProject(row.id, 'lp')
    box.db.exec("INSERT INTO workspace_project_members(project_id,kind,ref) SELECT id,'lifeos','lp' FROM workspace_projects")
    const start = () => box.registry.create({ projectId: row.id, scope: 'work', threadType: 'chat' }, { eager: false })
    const thread = await start()
    expect(thread.linkFrom).toMatchObject({ workspaceId: owner.id, projectSector: job.sector, by: 'thread' })
    expect(thread.projectId).toBe(row.id)
    expect(thread.cwd).not.toBe(row.cwd)
    dropLink(box.db, link)
    await expect(start()).rejects.toThrow()
  } finally { vi.unstubAllEnvs() }
})

it('opens a mirror on a stand-in with only the home’s project rules, once and inside the byte cap', async () => {
  const row = await peer.service.ensure(job, 'box')
  const owner = box.store.listWorkspaces()[0]!
  const mirror = await peer.registry.createProject(row.id, 'Spring', 'local', { lifeosProjectId: 'spring' })
  const rules = '🌿'.repeat(512)
  const params = { workspaceId: owner.id, name: 'Spring', rules, requestId: 'fe139491-7aca-4346-80ee-46205c898f77' }
  await box.work.handle({ id: 'a', method: 'work.projects.create', params }, LOCAL_PRINCIPAL)
  box.db.exec("INSERT INTO workspace_project_members(project_id,kind,ref) SELECT id,'lifeos','spring' FROM workspace_projects")
  const thread = await peer.registry.startWith({ threadType: 'chat', provider: 'codex', projectId: mirror.id }, 'Draft a reply.')
  const prompt = sent.mock.calls[0]![0] as string
  expect(prompt.split(rules)).toHaveLength(2)
  expect(prompt.indexOf(rules)).toBeLessThan(prompt.indexOf('Draft a reply.'))
  expect(peer.store.firstUserPreamble(thread.id)?.text).toContain(rules)
  expect(peer.db.prepare('SELECT * FROM workspace_projects').all()).toEqual([])
})

it('reads rules on linked code and relayed Work starts and stops at unlink', async () => {
  vi.stubEnv('HOME', root)
  try {
    const owner = box.store.listWorkspaces()[0]!
    const linkId = 'wl_us6SyCKUcKhm'
    const repo = async (h: typeof box, path: string) => {
      const tree = join(root, path)
      mkdirSync(tree)
      localGit(tree, 'init', '-q', '-b', 'main')
      localGit(tree, 'commit', '--allow-empty', '-qm', 'first')
      return h.registry.createWorkspace(tree, 'Trees', { linkId })
    }
    const home = await repo(box, 'home-tree')
    const copy = await repo(peer, 'peer-tree')
    const link = addLink(box.db, { workHost: 'box', workWorkspaceId: owner.id, workSector: job.sector,
      workName: owner.name, codeHost: 'box', codeWorkspaceId: home.id, codeName: 'Trees', codeLinkId: linkId })
    replaceCopies(peer.db, 'peer', 'box', [link])
    const rules = 'Preserve the old growth.'
    const params = { workspaceId: owner.id, name: 'Autumn', rules, requestId: 'f9942378-c8da-4074-86af-2d4e33f5d123',
      repo: { mode: 'local' as const, homeLinkId: linkId } }
    await box.work.handle({ id: 'a', method: 'work.projects.create', params }, LOCAL_PRINCIPAL)
    const original = box.registry.listProjects().find(p => p.workspaceId === home.id)!
    const member = await peer.registry.createProject(copy.id, 'Local', 'local', { linkId: original.linkId! })
    const input = { threadType: 'chat' as const, provider: 'codex' as const, projectId: member.id }
    ask.mockClear()
    await peer.registry.startWith(input, 'First.')
    expect(ask.mock.calls).toEqual([['work.standIn.ensure', { job, read: 'projects' }, { timeoutMs: 400 }]])
    expect(sent.mock.calls.at(-1)?.[0]).toContain(rules)
    const relayed = await peer.registry.startWith({ ...input, scope: 'work', fromJob: { host: 'box', workspaceId: owner.id } }, 'Second.')
    expect(relayed.linkFrom?.projectSector).toBe(job.sector)
    expect(sent.mock.calls.at(-1)?.[0]).toContain(rules)
    dropLink(box.db, link)
    await peer.registry.startWith(input, 'Third.')
    expect(sent.mock.calls.at(-1)?.[0]).not.toContain(rules)
  } finally { vi.unstubAllEnvs() }
})

async function codeStart() {
  const tree = join(root, 'peer-repo')
  mkdirSync(tree)
  localGit(tree, 'init', '-q', '-b', 'main')
  localGit(tree, 'commit', '--allow-empty', '-qm', 'first')
  const repo = await peer.registry.createWorkspace(tree, 'Site', { linkId: 'wl_us6SyCKUcKhm' })
  const member = await peer.registry.createProject(repo.id, 'Local', 'local', { linkId: 'pl_us6SyCKUcKhm' })
  const thread = await peer.registry.create({ provider: 'codex', threadType: 'chat', projectId: member.id }, { eager: false })
  return { thread, repo }
}

it('stores the first send without a remote request or wait when the repo has no job link', async () => {
  const { thread } = await codeStart()
  const lookup = vi.fn(peer.registry.remoteProjectRules!)
  peer.registry.remoteProjectRules = lookup
  ask.mockClear()
  await peer.registry.send(thread.id, 'Start here.')
  expect(lookup).toHaveReturnedWith(undefined)
  expect(ask).not.toHaveBeenCalled()
  expect(peer.store.hasUserText(thread.id)).toBe(true)
  expect(sent.mock.calls[0]?.[0]).toContain('Start here.')
})

it('silently sends after 400 ms when the single linked home never replies', async () => {
  const { thread, repo } = await codeStart()
  const link = addLink(box.db, { workHost: 'box', workWorkspaceId: box.store.listWorkspaces()[0]!.id,
    workSector: job.sector, workName: 'Workshop', codeHost: 'peer', codeWorkspaceId: repo.id,
    codeName: repo.name, codeLinkId: repo.linkId! })
  replaceCopies(peer.db, 'peer', 'box', [link])
  ask.mockClear()
  ask.mockImplementationOnce(() => new Promise(() => {}))
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const sending = peer.registry.send(thread.id, 'Go ahead.')
    await vi.advanceTimersByTimeAsync(399)
    expect(ask.mock.calls).toEqual([['work.standIn.ensure', { job, read: 'projects' }, { timeoutMs: 400 }]])
    expect(peer.store.hasUserText(thread.id)).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    vi.useRealTimers()
    await sending
    expect(peer.store.hasUserText(thread.id)).toBe(true)
    expect(peer.store.firstUserPreamble(thread.id)).toBeNull()
    expect(sent.mock.calls[0]?.[0]).toContain('Go ahead.')
    expect(sent.mock.calls[0]?.[0]).not.toMatch(/could not read|cannot reach|timed out/i)
  } finally { vi.useRealTimers() }
})

it('does not guess which remote job owns an ordinary code start', async () => {
  const { thread, repo } = await codeStart()
  for (const host of ['box', 'other']) {
    addLink(peer.db, { workHost: host, workWorkspaceId: 'job', workSector: job.sector, workName: 'Workshop',
      codeHost: 'peer', codeWorkspaceId: repo.id, codeName: repo.name, codeLinkId: repo.linkId! })
  }
  ask.mockClear()
  await peer.registry.send(thread.id, 'Start.')
  expect(ask).not.toHaveBeenCalled()
})

it('a code thread a job on another computer started here reads that job\'s home for his servers: by its stand-in, else by this computer\'s copy of the link, and none once the repo is unlinked or the home does not answer', async () => {
  const { openServersFor, ownSendHeld } = await import('../../openServers')
  const { configureUserServers, UserServerRules } = await import('../../userServers')
  const { isFarJob } = await import('../scope')
  const config = join(root, '.claude.json')
  writeFileSync(config, JSON.stringify({ mcpServers: { docs: { type: 'http', url: 'https://docs.example/mcp' }, tracker: { type: 'http', url: 'https://tracker.example/mcp' } } }))
  configureUserServers(new UserServerRules({ claudeJson: () => config, codexToml: () => join(root, 'none.toml'), getSetting: () => null, setSetting: () => {}, headless: true, workspaces: () => [], workspaceOf: () => null }))
  try {
    const owner = box.store.listWorkspaces()[0]!
    peer.store.insertWorkspace({ id: 'repo', name: 'Repo', path: join(root, 'repo'), git: false, createdAt: 1 })
    // the home's link to the repo on this computer, and this computer's copy of it
    const link = addLink(box.db, { workHost: 'box', workWorkspaceId: owner.id, workName: owner.name, workSector: job.sector, codeHost: 'peer', codeWorkspaceId: 'repo', codeLinkId: null, codeName: 'Repo' })
    replaceCopies(peer.db, 'peer', 'box', [link])
    // the mark `startLinkedCode` writes: the job's computer and the job's id there
    const marked = { id: 'm1', cwd: root, scope: 'code', workspaceId: 'repo', projectId: null, linkFrom: { host: 'box', workspaceId: owner.id, by: 'thread' } } as unknown as SessionMeta
    const far = peer.registry.markedJob!(marked)!
    expect(isFarJob(far)).toBe(true)
    expect(far).toMatchObject({ home: 'box', sector: job.sector })
    // its add-on scope names its repo and that job, so the list, the gate and a tool's rule are that job's home's alone
    const { workspaceIdOf } = await import('../../addons/scope')
    expect(workspaceIdOf(peer.registry, marked)).toBe(`~linked:repo|far:box:${owner.id}`)
    const start = () => peer.registry.withMarkedJob!(marked, peer.registry.markedJob!(marked)!, () => openServersFor('claude', marked, []))
    const set = (patch: object) => box.store.setWorkspaceWorkSettings(owner.id, JSON.stringify({ mayUseDesktop: [], voice: false, windowsVm: true, fenceServers: false, ...patch }))
    // this job is Purdue: nothing stored at its home, its threads on this computer are handed none
    expect(await start()).toBeNull()
    set({})
    // he opened it there; the home's settings, read at the start: every server of his, less the one he switched off there
    expect(Object.keys((await start()) ?? {}).sort()).toEqual(['docs', 'tracker'])
    // outside a start the job reads as unanswered: nothing is handed on a guess
    expect(openServersFor('claude', marked, [])).toBeNull()
    set({ serversOff: ['own:tracker'], holdOwnSends: true })
    expect(Object.keys((await start()) ?? {})).toEqual(['docs'])
    // his hold, asked of the home at the call
    expect(await ownSendHeld(marked, 'send_message')).toBe(true)
    set({})
    expect(await ownSendHeld(marked, 'send_message')).toBe(false)
    set({ fenceServers: true })
    expect(await start()).toBeNull()
    set({})
    // a stand-in of the job here: the same thread is named by it, and reads the same home
    const row = await peer.service.ensure(job, 'box')
    expect(peer.registry.markedJob!(marked)).toMatchObject({ id: row.id, home: 'box' })
    expect(workspaceIdOf(peer.registry, marked)).toBe(`~linked:repo|${row.id}`)
    expect(Object.keys((await start()) ?? {}).sort()).toEqual(['docs', 'tracker'])
    // unlinked at the home: the mark outlives it, the home's answer does not
    expect(await peer.registry.confirmMarked!(marked, peer.registry.markedJob!(marked)!)).toBe(true)
    dropLink(box.db, link)
    expect(await peer.registry.confirmMarked!(marked, peer.registry.markedJob!(marked)!)).toBe(false)
    expect(await start()).toBeNull()
    // linked again, and the home stops answering: fenced, and a send held
    addLink(box.db, { workHost: 'box', workWorkspaceId: owner.id, workName: owner.name, workSector: job.sector, codeHost: 'peer', codeWorkspaceId: 'repo', codeLinkId: null, codeName: 'Repo' })
    expect(Object.keys((await start()) ?? {}).sort()).toEqual(['docs', 'tracker'])
    box.work.settings.set({ enabled: false })
    expect(await start()).toBeNull()
    expect(await ownSendHeld(marked, 'send_message')).toBe(true)
  } finally {
    configureUserServers(null)
  }
})

it('a stand-in has an add-on he signed in to, by the access copy or by a sign-in of its own, and not one with another key', async () => {
  const { visibleAddons } = await import('../../addons/scope')
  const owner = box.store.listWorkspaces()[0]!
  box.store.setWorkspaceWorkSettings(owner.id, JSON.stringify({ fenceServers: false }))
  const row = await peer.service.ensure(job, 'box')
  const here = peer.addons.set({ name: 'notes', workspaceId: null, spec: { transport: 'http', url: 'https://notes.example/mcp', headers: [], auth: 'oauth' } }, { kind: 'person' })
  box.addons.put(here)
  const servers = outboxHostOf(peer.work.ctx)!.servers
  const held = new Map<unknown, { fields: Record<string, string>; oauth?: { accessToken: string; refreshToken?: string } }>([[box, { fields: {}, oauth: { accessToken: 'a1', refreshToken: 'r1' } }], [peer, { fields: {}, oauth: { accessToken: 'a1' } }]])
  for (const host of [box, peer]) vi.spyOn(outboxHostOf(host.work.ctx)!.servers as unknown as { blob(id: string): unknown }, 'blob').mockImplementation(() => held.get(host))
  const listed = () => visibleAddons(peer.addons, row.id).map((r) => r.id)
  await servers.refresh(row)
  expect(listed()).toEqual([here.id])
  held.set(peer, { fields: {}, oauth: { accessToken: 'its own', refreshToken: 'r2' } })
  expect(listed()).toEqual([here.id])
  held.set(peer, { fields: { 'X-Key': 'other' } })
  expect(listed()).toEqual([])
})

it('a stand-in follows what he switched off at the home for an add-on marked for every job, and a silent home turns nothing back on', async () => {
  const { FAKE_SPEC: spec } = await import('../outbox/rig')
  const { visibleAddons } = await import('../../addons/scope')
  const owner = box.store.listWorkspaces()[0]!
  const row = await peer.service.ensure(job, 'box')
  // the same synced row on both computers; the mark for every job is each computer's own and does not sync
  const here = peer.addons.set({ name: 'notes', workspaceId: null, spec }, { kind: 'person' })
  box.addons.put(here)
  for (const h of [peer, box]) h.addons.setWorkMarks(here.id, { forWork: true })
  const servers = outboxHostOf(peer.work.ctx)!.servers
  const listed = () => visibleAddons(peer.addons, row.id).map((r) => r.id)
  await servers.refresh(row)
  expect(listed()).toEqual([here.id])
  // off for this workspace, at its home: the stand-in hides it from the next read on
  box.store.setWorkspaceWorkSettings(owner.id, JSON.stringify({ mayUseDesktop: [], voice: false, windowsVm: true, fenceServers: false, serversOff: [here.id] }))
  await servers.refresh(row)
  expect(listed()).toEqual([])
  // kept in this computer's settings, ids alone, so a restart while the home is silent turns nothing back on
  const { TOLD_OFF_SETTING, WorkspaceServers } = await import('../outbox/workspaceServers')
  expect(JSON.parse(peer.store.getSetting(TOLD_OFF_SETTING)!)).toEqual({ [row.id]: [here.id] })
  // the home stops answering: nothing he switched off comes back
  box.work.settings.set({ enabled: false })
  await servers.refresh(row)
  expect(listed()).toEqual([])
  // nor after a restart of this computer's app, which starts with nothing in memory
  const restarted = new WorkspaceServers(peer.work.ctx, peer.deps, outboxHostOf(peer.work.ctx)!.store, () => 'https://life.example/mcp')
  expect(restarted.off(peer.registry.listWorkspaces().find((w) => w.id === row.id)!, here)).toBe(true)
  // it answers again, and he switched it back on
  box.work.settings.set({ enabled: true })
  box.store.setWorkspaceWorkSettings(owner.id, JSON.stringify({ mayUseDesktop: [], voice: false, windowsVm: true, fenceServers: false }))
  await servers.refresh(row)
  expect(listed()).toEqual([here.id])
  expect(peer.store.getSetting(TOLD_OFF_SETTING)).toBeNull()
})
