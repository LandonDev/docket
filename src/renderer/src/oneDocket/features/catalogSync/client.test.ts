import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vitest'
import { CatalogStore } from '../../../../../main/server/oneDocket/catalog/store'
import type { CatalogOperation } from '@shared/contract-oneDocket'
import type { ServerPush } from '@shared/contract'
import { projectCatalog } from '../catalog/catalog'
import { applyShared } from '../catalog/shared'
import { resolveTarget } from '../catalog/resolve'
import { flush } from '../../../lib/connection/testing'
import { importCatalog, syncClient } from './client'

const box = 'env_' + 'b'.repeat(22)
const mac = 'env_' + 'm'.repeat(22)
const clients: ReturnType<typeof syncClient>[] = []
const dbs: DatabaseSync[] = []
afterEach(() => {
  for (const client of clients.splice(0)) client.dispose()
  for (const db of dbs.splice(0)) db.close()
})
const rows = [
  { id: 'team', kind: 'work' as const },
  { id: 'other', kind: 'work' as const },
  { id: 'repo', linkId: 'wl_code' }
]
function setup() {
  const db = new DatabaseSync(':memory:')
  dbs.push(db)
  return new CatalogStore(db, box, () => ({
    here: box,
    hosts: new Set([mac]),
    workspaces: rows,
    projects: []
  }))
}
function attach(store: CatalogStore, client = syncClient()) {
  const controls = { loseReply: false, writes: 0 }
  const link = {
    connected: true,
    onPush: (listen: (push: ServerPush) => void) =>
      store.subscribe((revision) => listen({ push: 'workspaceCatalog.changed', revision })),
    async request<T>(method: string, params?: unknown): Promise<T> {
      if (method === 'workspaceCatalog.get') return store.get() as T
      controls.writes++
      const answer = store.apply(params as CatalogOperation)
      if (controls.loseReply) throw Error('lost reply')
      return answer as T
    }
  }
  clients.push(client)
  client.select({ identity: box, session: {}, link })
  return { client, controls }
}
it('converges after conflict, lost acknowledgement, archive and an offline edit without replaying on reconnect', async () => {
  const store = setup()
  const { client: a, controls } = attach(store)
  const { client: b } = attach(store)
  await flush()
  const create: CatalogOperation['change'] = {
    type: 'import',
    workspaces: [{ source: ['job', box, 'team'], label: 'Team', repoKeys: [] }],
    projects: []
  }
  controls.loseReply = true
  expect(await a.apply(create, 0, 'add')).toEqual({ ok: false, reason: 'offline' })
  expect(a.getStatus().pending?.operationId).toBe('add')
  controls.loseReply = false
  const result = await a.apply(create, 0, 'add')
  expect(result).toMatchObject({ ok: true, revision: 1 })
  expect(a.getSnapshot()?.workspaces).toHaveLength(1)
  expect(b.getSnapshot()).toEqual(a.getSnapshot())
  const key = b.getSnapshot()!.workspaces[0].key
  const rename = { type: 'workspace.update', key, patch: { label: 'Mine' } } as const
  await a.apply(
    { type: 'workspace.update', key, patch: { favorites: ['files'], label: 'New' } },
    1,
    'rename'
  )
  expect(await b.apply(rename, 1, 'stale')).toEqual({ ok: false, reason: 'conflict' })
  expect(b.getStatus()).toMatchObject({ pending: { change: rename }, error: 'conflict' })
  expect(b.getSnapshot()).toEqual(a.getSnapshot())
  b.select({ identity: box, state: 'offline' })
  const before = b.getStatus().asOf
  await a.apply({ type: 'workspace.update', key, patch: { archived: true } }, 2, 'archive')
  expect(await b.apply(rename, 2, 'offline')).toEqual({ ok: false, reason: 'offline' })
  expect(b.getSnapshot()!.revision).toBe(2)
  expect(b.getStatus().asOf).toBe(before)
  const again = attach(store, b)
  await flush()
  expect(again.controls.writes).toBe(0)
  expect(b.getStatus().pending?.operationId).toBe('offline')
  expect(b.getSnapshot()).toEqual(a.getSnapshot())
  expect(b.getSnapshot()!.workspaces[0]).toMatchObject({
    archived: true,
    label: 'New',
    favorites: ['files']
  })
  expect(await b.apply(rename, 2, 'offline')).toEqual({ ok: false, reason: 'conflict' })
  b.select({ state: 'denied' })
  expect(b.getSnapshot()).toBeNull()
  expect(b.getStatus().pending).toBeNull()
})
it('imports the native projection once, keeps two jobs separate, and preserves paths and owner revocations', () => {
  const path = mkdtempSync(join(tmpdir(), 'catalog-native-'))
  try {
    writeFileSync(join(path, 'untouched'), 'workspace')
    const ino = statSync(path).ino
    const store = setup()
    const workspaces = rows.map((w) => ({
      ...w,
      path,
      name: w.id,
      git: false,
      createdAt: 1,
      environmentId: box
    }))
    const links = rows.slice(0, 2).map((w) => ({
      id: w.id,
      workHost: box,
      workWorkspaceId: w.id,
      workName: w.id,
      workSector: null,
      codeHost: box,
      codeWorkspaceId: 'repo',
      codeName: 'Code',
      codeLinkId: 'wl_code',
      madeAt: 1
    }))
    const input = {
      workspaces,
      projects: [],
      links,
      lifeosProjects: [],
      hosts: [{ host: box, environmentId: box, name: 'Box', state: 'online' as const, asOf: 1 }]
    }
    const native = projectCatalog(input)
    expect(applyShared(native, store.get())).toBe(native)
    const change = importCatalog(native)
    expect(JSON.stringify(change)).not.toContain(path)
    expect(JSON.stringify(change)).not.toContain('workHost')
    const op = { change, baseRevision: 0, operationId: 'setup' }
    expect(store.apply(op)).toEqual({ ok: true, revision: 1 })
    const layout = store.get()
    expect(store.apply(op)).toEqual({ ok: true, revision: 1 })
    expect(store.get()).toEqual(layout)
    const synced = applyShared(projectCatalog({ ...input, links: [] }), layout)
    expect(synced.revision).toBe(1)
    expect(synced.links).toEqual([])
    expect(synced.workspaces).toHaveLength(3)
    expect(synced.workspaces.slice(0, 2).map((w) => w.repoKeys)).toEqual([
      [['repo', 'wl_code']],
      [['repo', 'wl_code']]
    ])
    expect(synced.repos).toHaveLength(1)
    expect(resolveTarget(synced, ['repo', 'wl_code'])).toMatchObject({
      status: 'ready',
      workspaceId: 'repo'
    })
    expect(synced.repos[0].copies[0].path).toBe(path)
    expect(projectCatalog(input)).toEqual(native)
    expect(statSync(path).ino).toBe(ino)
    expect(readdirSync(path)).toEqual(['untouched'])
    expect(() => importCatalog(synced)).toThrow()
  } finally {
    rmSync(path, { recursive: true, force: true })
  }
})
it('rejects malformed reads and ignores late answers from a different key', async () => {
  const client = syncClient()
  const late = Promise.withResolvers<unknown>()
  const session = {}
  const link = {
    connected: true,
    onPush: () => () => {},
    request: vi.fn().mockReturnValueOnce(late.promise).mockResolvedValue({ version: 2 })
  }
  client.select({ identity: 'before', session, link })
  client.select({ identity: 'after', session: {}, link })
  await flush()
  late.resolve(setup().get())
  await flush()
  expect(client.getSnapshot()).toBeNull()
  expect(client.getStatus().state).toBe('unsupported')
  expect(await client.apply({ type: 'workspace.create', label: 'No' }, 0, 'id')).toEqual({
    ok: false,
    reason: 'unsupported'
  })
  client.dispose()
})

it('does not claim a save from an unrelated or incomplete acknowledgement', async () => {
  const client = syncClient()
  const link = {
    connected: true,
    onPush: () => () => {},
    request: vi
      .fn()
      .mockResolvedValueOnce(setup().get())
      .mockResolvedValue({ ok: true, revision: 7 })
  }
  client.select({ identity: box, session: {}, link })
  await flush()
  expect(await client.apply({ type: 'workspace.create', label: 'Team' }, 0, 'one')).toEqual({
    ok: false,
    reason: 'unsupported'
  })
  expect(client.getSnapshot()).toBeNull()
  client.dispose()
})

it('keeps LifeOS data and denied or provisional workspaces out of setup', () => {
  const workspace = {
    id: 'j',
    environmentId: box,
    kind: 'work' as const,
    name: 'Job',
    sector: 'job',
    createdAt: 1,
    path: '/job',
    git: false
  }
  const host = { host: box, environmentId: box, state: 'online' as const, asOf: 1, name: 'Box' }
  const input = {
    workspaces: [workspace],
    hosts: [host],
    links: [],
    projects: [],
    lifeosProjects: [
      {
        host: box,
        workspaceId: 'j',
        ownerId: 'private',
        sector: 'job',
        id: 'secret-id',
        name: 'Private'
      }
    ]
  }
  expect(importCatalog(projectCatalog(input))).toMatchObject({ projects: [] })
  for (const flag of [{ denied: true }, { provisional: true }])
    expect(() =>
      importCatalog(projectCatalog({ ...input, hosts: [{ ...host, ...flag }] }))
    ).toThrow()
})
