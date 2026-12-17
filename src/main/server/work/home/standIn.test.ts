import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LOCAL_PRINCIPAL, type Principal } from '@shared/capabilities'
import type { HostKind } from '@shared/computerKind'
import type { StandInRequest } from '@shared/contract-work-home'
import { WORK_SETTING_KEY } from '@shared/work'
import type { SessionMeta } from '@shared/events'
import { reachConfirmed, scopeFactsOf } from '../scope'
import { CrossHostAgents } from '../../crossHostAgents'
import { openDb, Store } from '../../db'
import { SessionRegistry } from '../../sessions'
import { startWork, type WorkDeps } from '../ctx'
import { lifeosHostOf } from '../lifeos/ctx'
import { links, setLink } from '../links'
import { allLinks, scopeLinks } from '../links/rows'
import { mountStandInCalls } from './calls'
import type { HomeRoute } from './index'
import { standIns } from './standIn'

const job = { sector: 'purdue' }
const by: Principal = { kind: 'remote', audience: 'client', name: 'Peer', caps: ['admin'], keyId: 'owned' }
let root: string
let kind: HostKind | null
function host(environmentId: string, route: HomeRoute) {
  const db = openDb(':memory:')
  const store = new Store(db)
  store.setSetting(WORK_SETTING_KEY, '{"enabled":true}')
  store.setSetting('workspace.root', join(root, environmentId))
  const registry = new SessionRegistry(store)
  const deps: WorkDeps = { db, store, registry, environmentId, dataDir: root, homeRoute: route, log: () => {} }
  const work = mountStandInCalls(startWork(deps, [links]), deps)
  work.ctx.lifeos.connected = () => true
  return { db, store, work, registry, route, service: standIns(work.ctx) }
}
let box: ReturnType<typeof host>
let peer: typeof box
const ask = vi.fn(async (method: string, request: StandInRequest) => {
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
})
afterEach(async () => {
  for (const h of [peer, box]) {
    h.work.close()
    await h.registry.close()
    h.db.close()
  }
  rmSync(root, { force: true, recursive: true })
})

it.each(['given', 'managed', 'admin', null] as const)('the box refuses a %s binding before making a row', async k => {
  kind = k
  await expect(peer.service.ensure(job, 'box')).rejects.toThrow('only your own')
  expect(peer.store.listWorkspaces()).toEqual([])
})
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
  expect(() => peer.work.settings.setWorkspace(a.id, { windowsVm: true })).toThrow('box')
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
