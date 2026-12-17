import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LOCAL_PRINCIPAL, type Principal } from '@shared/capabilities'
import { ClientRequestSchema } from '@shared/contract'
import type { HostKind } from '@shared/computerKind'
import { openDb, Store } from '../../db'
import type { Caller } from '../modules'
import { WorkHomes, type HomeRoute } from './index'

const remote: Extract<Principal, { kind: 'remote' }> = { kind: 'remote', keyId: 'key', audience: 'client', name: 'mac', caps: ['admin'] }
const job = { sector: 'purdue' }
const local = { kind: 'local' as const, caps: [] }
const create = (host: WorkHomes, by: Caller) => host.withClaim(job.sector, undefined, by, async () => true)
let db: ReturnType<typeof openDb>
let store: Store
let kind: HostKind | null
let box: WorkHomes
function mount(environmentId: string, homeRoute: HomeRoute) {
  return new WorkHomes({ db, registry: store, environmentId, homeRoute }, () => 'The box')
}
beforeEach(() => {
  db = openDb(':memory:')
  store = new Store(db)
  kind = 'own'
  box = mount('box', {
    box: true,
    kind: (key, peer) => key === 'key' && (!peer || peer === 'mini') ? kind : null,
    name: id => id === 'mini' ? 'Mini' : null,
    unbound: key => key === 'phone',
    managedSector: () => 'purdue'
  })
})
afterEach(() => db.close())

it('accepts only the sector and a custom sector’s owner, never a claimed computer', () => {
  const valid = (params: unknown) => ClientRequestSchema.safeParse({ id: '1', method: 'work.home.claim', params }).success
  expect(valid(job)).toBe(true)
  expect(valid({ ...job, home: 'other' })).toBe(false)
  const sector = 's_' + '1'.repeat(24)
  expect(valid({ sector })).toBe(false)
  expect(valid({ sector, sectorOwner: 'a'.repeat(64) })).toBe(true)
  expect(valid({ ...job, sectorOwner: 'a'.repeat(64) })).toBe(false)
})

it.each(['given', 'managed', 'admin', null] as const)('refuses %s at both doors even with admin caps', async caller => {
  kind = caller
  expect(() => box.receive(job, remote, 'mini')).toThrow('only your own')
  await expect(box.release({ ...job, home: 'mini' }, remote, 'mini')).rejects.toThrow('only your own')
  if (caller !== 'managed') await expect(box.list(remote)).rejects.toThrow('own computer')
  await expect(create(box, remote)).rejects.toThrow('only your own')
  expect((await box.list(LOCAL_PRINCIPAL)).homes).toEqual([])
})

it.each(['giver', 'own'] as const)('checks the %s socket again on each claim', async caller => {
  kind = caller
  expect(() => box.receive(job, remote)).toThrow()
  expect(() => box.receive(job, remote, 'other')).toThrow()
  expect(box.receive(job, remote, 'mini')).toEqual({ ok: true, row: { ...job, home: 'mini', name: 'Mini' } })
  kind = 'given'
  expect(() => box.receive({ sector: 'ref' }, remote, 'mini')).toThrow()
  await expect(box.list(remote)).rejects.toThrow('own computer')
})

it('refuses threads, MCP, unverified phones and unproved relays, including attempts through create', async () => {
  const thread = { kind: 'local', thread: 't' } as const
  expect(() => box.receive(job, thread)).toThrow()
  await expect(box.list(thread)).rejects.toThrow()
  await expect(create(box, { kind: 'local', caps: [], fromThread: true })).rejects.toThrow()
  for (const by of [{ ...remote, client: 'phone' as const }, { ...remote, audience: 'mcp' as const }, { ...remote, via: 'relay' }]) {
    expect(() => box.receive(job, by, 'mini')).toThrow()
    await expect(box.list(by)).rejects.toThrow()
    await expect(create(box, by)).rejects.toThrow()
  }
})

it('will not claim locally when the box is missing, or forward another caller’s request', async () => {
  const desktop = mount('mini', { box: false })
  await expect(create(desktop, local)).rejects.toThrow('offline')
  await expect(create(desktop, remote)).rejects.toThrow('only your own')
  expect(() => desktop.receive(job, LOCAL_PRINCIPAL)).toThrow()
  expect((await box.list(LOCAL_PRINCIPAL)).homes).toEqual([])
})

it('reports a local second copy through the window read without changing it', async () => {
  box.receive(job, LOCAL_PRINCIPAL)
  store.insertWorkspace({ ...job, id: 'earlier', name: 'Mine', path: '/earlier', git: false, createdAt: 1, kind: 'work' })
  const before = store.listWorkspaces()
  const desktop = mount('mini', {
    box: false,
    link: () => ({
      connected: true,
      env: { name: 'The box' },
      request: async <T>(method: string) => {
        expect(method).toBe('work.home.list')
        return await box.list(remote) as T
      }
    })
  })
  const { copies } = await desktop.list(LOCAL_PRINCIPAL)
  expect(copies).toEqual([{ ...job, computer: 'mini', workspaceId: 'earlier', home: 'box' }])
  expect(store.listWorkspaces()).toEqual(before)
})

it('restricts a managed read to that computer’s sector, including copy reports', async () => {
  for (const sector of ['ref', 'purdue']) {
    box.receive({ sector }, remote, 'mini')
    store.insertWorkspace({ id: sector, name: sector, path: '/' + sector, sector, git: false, createdAt: 1, kind: 'work' })
  }
  kind = 'managed'
  const { homes, copies } = await box.list(remote)
  expect(homes.map(row => row.sector)).toEqual(['purdue'])
  expect(copies.map(row => row.sector)).toEqual(['purdue'])
})

it('limits the phone exception to his direct built-in create on the box', async () => {
  const by = { ...remote, keyId: 'phone', client: 'phone' as const, ownerPress: true }
  await expect(create(box, by)).resolves.toBe(true)
  await expect(create(box, { ...by, via: 'relay' })).rejects.toThrow('only your own')
  await expect(create(box, { ...by, ownerPress: false })).rejects.toThrow('only your own')
  await expect(box.withClaim('s_' + '1'.repeat(24), undefined, by, async () => true)).rejects.toThrow('only your own')
  await expect(box.release({ ...job, home: 'box' }, by, 'mini')).rejects.toThrow()
})

it.each(['giver', 'own'] as const)('claims from a %s window on the mini, direct or through its box', async who => {
  kind = who
  let own = true
  const mini = mount('mini', {
    box: false, ownHost: () => own, kind: key => key === 'key' ? kind : null, unbound: key => key === 'desktop',
    link: () => ({
      connected: true, id: 'box', env: { name: 'Box' },
      request: async <T>(method: string) => {
        expect(method).toBe('work.home.claim')
        return box.receive(job, remote, 'mini') as T
      }
    })
  })
  const lane = { ...remote, via: 'box', ownerLane: true }
  await expect(create(mini, remote)).resolves.toBe(true)
  await expect(create(mini, lane)).resolves.toBe(true)
  const paired = { ...remote, client: 'desktop' as const, keyId: 'desktop', ownerPress: true }
  await expect(create(mini, paired)).resolves.toBe(true)
  await expect(create(mini, { ...paired, caps: ['operate'] })).rejects.toThrow('only your own')
  expect((await box.list(LOCAL_PRINCIPAL)).homes[0].home).toBe('mini')
  for (const by of [{ ...lane, ownerLane: false }, { ...lane, via: 'other' }, { ...remote, client: 'phone' as const, ownerPress: true }])
    await expect(create(mini, by)).rejects.toThrow('only your own')
  expect(mini.holdsForBox('other', job.sector)).toBeUndefined()
  own = false
  await expect(create(mini, lane)).rejects.toThrow('only your own')
  await expect(create(mini, local)).rejects.toThrow('only your own')
})

it('recognizes an older box’s method discriminator without hiding other rejections', async () => {
  const result = ClientRequestSchema.safeParse({ id: '1', method: 'work.home.unknown' })
  let error = 'bad request: ' + result.error?.message
  const mini = mount('mini', { box: false, link: () => ({
    connected: true, env: { name: 'Proof Box' }, request: async () => { throw new Error(error) }
  }) })
  await expect(create(mini, local)).rejects.toThrow('Update Proof Box before making a job.')
  error = 'bad request: invalid sector'
  await expect(create(mini, local)).rejects.toThrow(error)
})

it('requires the right home, owner and current claim for release', async () => {
  const first = { sector: 's_' + '1'.repeat(24), sectorOwner: 'a'.repeat(64) }
  box.receive(first, LOCAL_PRINCIPAL)
  const target = { ...first, home: 'box' }
  await expect(box.release({ ...target, home: 'mini' }, LOCAL_PRINCIPAL)).rejects.toThrow('changed')
  await expect(box.release({ ...target, sectorOwner: 'b'.repeat(64) }, LOCAL_PRINCIPAL)).rejects.toThrow('changed')
  await expect(box.release(target, { kind: 'local', thread: 't' })).rejects.toThrow('only your own')
  const stale = box.release(target, LOCAL_PRINCIPAL)
  box.receive(first, LOCAL_PRINCIPAL)
  await expect(stale).rejects.toThrow('changed')
  expect((await box.list(remote)).homes[0].status).toBe('missing')
  await expect(box.release(target, remote, 'mini')).rejects.toThrow('only your own')
  await expect(box.release(target, remote)).resolves.toEqual({ released: true })
})

it('keeps an offline claim, reports a removed computer and lets the owner release it', async () => {
  let removed = false
  const host = mount('box', {
    box: true, kind: () => 'own', lostGiver: (id, key) => removed && id === 'mini' && key === 'key',
    holds: async () => { throw new Error('no link') }
  })
  const target = { ...job, home: 'mini' }
  host.receive(job, remote, 'mini')
  expect((await host.list(remote)).homes[0].status).toBe('offline')
  await expect(host.release(target, LOCAL_PRINCIPAL)).rejects.toThrow('online')
  removed = true
  expect((await host.list(remote)).homes[0].status).toBe('removed')
  expect(await host.release(target, LOCAL_PRINCIPAL)).toEqual({ released: true })
})

it('protects a pending create and keeps the claim when the job was written before a later failure', async () => {
  await expect(box.withClaim(job.sector, undefined, local, async () => {
    await expect(box.release({ ...job, home: 'box' }, LOCAL_PRINCIPAL)).rejects.toThrow('still lives')
    store.insertWorkspace({ ...job, id: 'made', name: 'Mine', path: '/made', git: false, createdAt: 1, kind: 'work' })
    throw new Error('settings failed')
  })).rejects.toThrow('settings failed')
  expect((await box.list(LOCAL_PRINCIPAL)).homes).toEqual([{ ...job, name: 'The box', home: 'box' }])
})

it('checks the binding again after the home answers a list or release', async () => {
  const host = mount('box', {
    box: true, kind: () => kind,
    holds: async () => { kind = 'given'; return false }
  })
  host.receive(job, remote, 'mini')
  await expect(host.list(remote)).rejects.toThrow('own computer')
  kind = 'own'
  await expect(host.release({ ...job, home: 'mini' }, remote, 'mini')).rejects.toThrow('only your own')
  expect((await host.list(LOCAL_PRINCIPAL)).homes).toHaveLength(1)
})

it('limits a peer to its own home and allows a direct owner window to release another home', async () => {
  const host = mount('box', { box: true, kind: () => kind, holds: async () => false })
  const target = { ...job, home: 'mini' }
  host.receive(job, remote, 'mini')
  await expect(host.release(target, remote, 'other')).rejects.toThrow('only your own')
  await expect(host.release(target, remote, null)).rejects.toThrow('only your own')
  for (const by of [{ ...remote, via: 'relay' }, { ...remote, audience: 'mcp' as const }, { ...remote, client: 'phone' as const }])
    await expect(host.release(target, by)).rejects.toThrow('only your own')
  await expect(host.release(target, remote, 'mini')).resolves.toEqual({ released: true })
  host.receive(job, remote, 'mini')
  kind = 'given'
  await expect(host.release(target, remote)).rejects.toThrow('only your own')
  kind = 'giver'
  await expect(host.release(target, remote)).resolves.toEqual({ released: true })
})

it.each(['given', 'managed'] as const)('reports a former home now %s as removed and permits release', async computerKind => {
  let changed = false
  const host = mount('box', {
    box: true, kind: () => 'own',
    binding: () => ({ state: 'active', computerKind: changed ? computerKind : 'own' }),
    holds: async () => true
  })
  host.receive(job, remote, 'mini')
  expect((await host.list(LOCAL_PRINCIPAL)).homes[0].status).toBeUndefined()
  changed = true
  expect((await host.list(LOCAL_PRINCIPAL)).homes[0].status).toBe('removed')
  await expect(host.release({ ...job, home: 'mini' }, LOCAL_PRINCIPAL)).resolves.toEqual({ released: true })
})

it('shares each pending probe and keeps its answer for three seconds per sector', async () => {
  const holds = vi.fn(async () => true)
  const host = mount('box', { box: true, kind: () => 'own', holds })
  host.receive(job, remote, 'mini')
  host.receive({ sector: 'ref' }, remote, 'mini')
  vi.useFakeTimers()
  try {
    await Promise.all([host.list(remote), host.list(LOCAL_PRINCIPAL)])
    expect(holds).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(2999)
    await host.list(remote)
    expect(holds).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1)
    await host.list(remote)
    expect(holds).toHaveBeenCalledTimes(4)
    host.receive(job, remote, 'mini')
    await host.list(remote)
    expect(holds).toHaveBeenCalledTimes(5)
  } finally {
    vi.useRealTimers()
  }
})

it('never uses a cached missing answer for release', async () => {
  const holds = vi.fn(async () => true).mockResolvedValueOnce(false)
  const host = mount('box', { box: true, kind: () => 'own', holds })
  host.receive(job, remote, 'mini')
  expect((await host.list(remote)).homes[0].status).toBe('missing')
  await expect(host.release({ ...job, home: 'mini' }, LOCAL_PRINCIPAL)).rejects.toThrow('still lives')
  expect(holds).toHaveBeenCalledTimes(2)
  expect((await host.list(remote)).homes[0].status).toBeUndefined()
})
