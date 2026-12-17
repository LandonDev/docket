import { afterEach, beforeEach, expect, it } from 'vitest'
import { LOCAL_PRINCIPAL, type Principal } from '@shared/capabilities'
import { ClientRequestSchema } from '@shared/contract'
import type { HostKind } from '@shared/computerKind'
import { openDb, Store } from '../../db'
import { WorkHomes, type HomeRoute } from './index'

const remote: Extract<Principal, { kind: 'remote' }> = { kind: 'remote', keyId: 'key', audience: 'client', name: 'mac', caps: ['admin'] }
const job = { sector: 'purdue' }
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
    name: () => 'Mini'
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
  await expect(box.beforeCreate(job.sector, undefined, remote)).rejects.toThrow('only your own')
  expect((await box.list(LOCAL_PRINCIPAL)).homes).toEqual([])
})

it.each(['giver', 'own'] as const)('checks the %s socket again on each claim', async caller => {
  kind = caller
  expect(() => box.receive(job, remote)).toThrow()
  expect(() => box.receive(job, remote, 'other')).toThrow()
  expect(box.receive(job, remote, 'mini')).toEqual({ ok: true, row: { ...job, home: 'mini', name: 'Mini' } })
  kind = 'given'
  expect(() => box.receive({ sector: 'ref' }, remote, 'mini')).toThrow()
  expect((await box.list(remote)).homes).toHaveLength(1)
})

it('refuses threads, MCP, phones and relays, including attempts through create', async () => {
  const thread = { kind: 'local', thread: 't' } as const
  expect(() => box.receive(job, thread)).toThrow()
  await expect(box.list(thread)).rejects.toThrow()
  await expect(box.beforeCreate(job.sector, undefined, { kind: 'local', caps: [], fromThread: true })).rejects.toThrow()
  for (const by of [{ ...remote, client: 'phone' as const }, { ...remote, audience: 'mcp' as const }, { ...remote, via: 'relay' }]) {
    expect(() => box.receive(job, by, 'mini')).toThrow()
    await expect(box.list(by)).rejects.toThrow()
    await expect(box.beforeCreate(job.sector, undefined, by)).rejects.toThrow()
  }
})

it('will not claim locally when the box is missing, or forward another caller’s request', async () => {
  const desktop = mount('mini', { box: false })
  const local = { kind: 'local' as const, caps: [] }
  await expect(desktop.beforeCreate(job.sector, undefined, local)).rejects.toThrow('offline')
  await expect(desktop.beforeCreate(job.sector, undefined, remote)).rejects.toThrow('only your own')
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
