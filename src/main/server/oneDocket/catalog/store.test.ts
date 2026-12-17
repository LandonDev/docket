import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  CatalogOperationSchema,
  type CatalogChange,
  type CatalogOperation
} from '@shared/contract-oneDocket'
import { METHOD_CAPABILITY, type Principal } from '@shared/capabilities'
import { RELAY_NOT_CARRIED } from '@shared/contract-relay'
import { CatalogStore, requireOwner } from './store'

const box = 'env_' + 'b'.repeat(22)
const mac = 'env_' + 'm'.repeat(22)
const job = ['job', box, 'job'] as ['job', string, string]
const repo = ['repoLocal', box, 'r'] as ['repoLocal', string, string]
const setup: CatalogChange = {
  type: 'import',
  workspaces: [
    { source: job, label: 'Job', repoKeys: [repo] },
    { source: repo, label: 'Code', repoKeys: [repo] }
  ],
  projects: [
    { source: ['projectLocal', box, 'p'], label: 'Project', repoKeys: [repo], parent: repo }
  ]
}
const sources = () => ({
  here: box,
  hosts: new Set([mac]),
  workspaces: [{ id: 'job', kind: 'work' as const }, { id: 'r' }],
  projects: [{ id: 'p', workspaceId: 'r' }]
})
let db: DatabaseSync
let store: CatalogStore
beforeEach(() => {
  db = new DatabaseSync(':memory:')
  store = new CatalogStore(db, box, sources)
})
afterEach(() => db.close())
const op = (
  change: CatalogChange,
  baseRevision = 0,
  operationId = 'op' + baseRevision
): CatalogOperation => ({ change, baseRevision, operationId })
describe('workspace catalog transactions', () => {
  it('does not migrate on read, replays setup across restart, scopes the layout and receipts to one box', () => {
    expect(store.get().revision).toBe(0)
    expect(db.prepare('SELECT name FROM sqlite_master').all()).toEqual([])
    const answer = store.apply(op(setup))
    expect(answer).toEqual({ ok: true, revision: 1 })
    const before = store.get()
    const reopened = new CatalogStore(db, box, sources)
    expect(reopened.apply(op(setup))).toEqual(answer)
    expect(reopened.apply(op(setup, 1))).toEqual({ ok: false, reason: 'invalid' })
    expect(reopened.get()).toEqual(before)
    expect(new CatalogStore(db, mac, sources).get().revision).toBe(0)
    expect(before.aliases).toHaveLength(3)
  })
  it('rolls back a failed receipt insert, publishes only after commit and preserves unknown versions', () => {
    store.apply(op(setup))
    const created = op({ type: 'workspace.create', label: 'Second' }, 1)
    const calls: number[] = []
    store.subscribe(() => calls.push(store.get().revision))
    db.exec(
      "CREATE TRIGGER fail BEFORE INSERT ON workspace_catalog_ops BEGIN SELECT RAISE(ABORT,'full'); END"
    )
    expect(() => store.apply(created)).toThrow('full')
    expect(calls).toEqual([])
    expect(store.get().revision).toBe(1)
    db.exec('DROP TRIGGER fail')
    const answer = store.apply(created)
    expect(answer).toMatchObject({ ok: true, revision: 2 })
    expect(store.apply(created)).toEqual(answer)
    expect(calls).toEqual([2])
    expect(store.apply({ ...created, change: { type: 'workspace.create', label: 'Bad' } })).toEqual(
      { ok: false, reason: 'reused' }
    )
    expect(store.get().workspaces).toHaveLength(3)
    db.prepare('UPDATE workspace_catalog SET layout=?').run('{"version":2}')
    expect(() => store.apply(op({ type: 'workspace.create', label: 'overwrite' }, 2))).toThrow(
      'Unsupported'
    )
    expect(db.prepare('SELECT layout FROM workspace_catalog').get()?.layout).toBe('{"version":2}')
  })
  it('enforces parentage, source uniqueness, repo membership and valid permutations', () => {
    store.apply(op(setup))
    const before = store.get()
    const [a, b] = before.workspaces.map((w) => w.key)
    const key = before.projects[0].key
    const invalid: CatalogChange[] = [
      { type: 'project.update', key, patch: { workspaceKey: a } },
      { type: 'workspace.create', source: repo, label: 'Duplicate' },
      { type: 'workspace.create', source: ['job', box, 'r'], label: 'Wrong kind' },
      {
        type: 'workspace.create',
        source: ['repoLocal', 'env_' + 'x'.repeat(22), 'w'],
        label: 'Unknown host'
      },
      { type: 'workspace.order', keys: [a, a] },
      { type: 'workspace.update', key: b, patch: { repoKeys: [] } },
      { type: 'project.update', key, patch: { repoKeys: [['repo', 'wl_unknown']] } },
      { type: 'project.create', workspaceKey: ['workspace', 'missing'], label: 'Orphan' }
    ]
    for (const change of invalid)
      expect(store.apply(op(change, 1))).toEqual({ ok: false, reason: 'invalid' })
    expect(store.get()).toEqual(before)
    expect(store.apply(op({ type: 'workspace.order', keys: [b, a] }, 1)).ok).toBe(true)
    expect(
      store.apply(
        op({ type: 'project.create', workspaceKey: a, label: 'Shared', repoKeys: [repo] }, 2)
      ).ok
    ).toBe(true)
    expect(
      store.apply(op({ type: 'workspace.update', key: a, patch: { repoKeys: [] } }, 3)).ok
    ).toBe(false)
    const group = store.get().projects[1].key
    expect(
      store.apply(
        op(
          {
            type: 'project.update',
            key: group,
            patch: { repoKeys: [], label: 'New', defaultHost: mac }
          },
          3
        )
      ).ok
    ).toBe(true)
    expect(store.apply(op({ type: 'project.order', keys: [group, key] }, 4)).ok).toBe(true)
    expect(
      store.apply(
        op(
          {
            type: 'workspace.update',
            key: a,
            patch: {
              repoKeys: [],
              archived: true,
              favorites: ['files'],
              pinnedPages: ['agenda'],
              defaultPage: 'files'
            }
          },
          5
        )
      ).ok
    ).toBe(true)
    expect(store.get()).toMatchObject({
      revision: 6,
      workspaces: [
        { key: b },
        {
          key: a,
          archived: true,
          repoKeys: [],
          favorites: ['files'],
          pinnedPages: ['agenda'],
          defaultPage: 'files'
        }
      ],
      projects: [{ label: 'New', defaultHost: mac }, { key }]
    })
  })
  it('rejects paths, account data, provisional IDs, repeated pins and unbounded lists on the wire', () => {
    const change = { type: 'workspace.create', label: 'Team' }
    for (const bad of [
      { ...change, path: '/tmp' },
      { ...change, ownerId: 'other' },
      { ...change, source: ['job', 'local', 'id'] },
      { ...change, source: ['repo', 'bad'] },
      {
        type: 'workspace.update',
        key: ['workspace', 'w'],
        patch: { favorites: ['files', 'files'] }
      },
      { type: 'workspace.order', keys: Array(5001).fill(['workspace', 'w']) }
    ]) {
      expect(CatalogOperationSchema.safeParse({ ...op(setup), change: bad }).success).toBe(false)
    }
  })
  it('requires the direct owner even with admin on a peer, relay or model key', () => {
    const admin = {
      kind: 'remote',
      audience: 'client',
      name: 'Mac',
      keyId: 'k',
      caps: ['admin']
    } satisfies Principal
    expect(() => requireOwner(true, admin, false)).not.toThrow()
    expect(() => requireOwner(false, admin, false)).toThrow()
    expect(() => requireOwner(true, admin, true)).toThrow()
    for (const by of [
      { ...admin, audience: 'mcp' },
      { ...admin, caps: ['read'] },
      { ...admin, via: mac },
      { ...admin, caps: ['admin', 'device'] },
      { kind: 'local', thread: 't' }
    ] satisfies Principal[]) {
      expect(() => requireOwner(true, by, false)).toThrow()
    }
    for (const method of ['workspaceCatalog.get', 'workspaceCatalog.apply'] as const) {
      expect(METHOD_CAPABILITY[method]).toBe('admin')
      expect(RELAY_NOT_CARRIED).toContain(method)
    }
  })
})
