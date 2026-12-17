import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { capabilityRefusal, type Capability, type Principal } from '@shared/capabilities'
import type { CatalogChange } from '@shared/contract-oneDocket'
import { CatalogStore, requireOwner } from './store'

const box = 'env_' + 'b'.repeat(22)
const admin = {
  kind: 'remote',
  name: 'Mac',
  keyId: 'fixture',
  audience: 'client',
  caps: ['admin']
} satisfies Principal

it('keeps revision zero untouched until explicit setup, including on an empty box', () => {
  const db = new DatabaseSync(':memory:')
  try {
    const catalog = new CatalogStore(db, box, () => ({
      here: box,
      hosts: new Set(),
      workspaces: [],
      projects: []
    }))
    const changes: CatalogChange[] = [
      { type: 'workspace.create', label: 'Early' },
      { type: 'workspace.order', keys: [] },
      { type: 'project.order', keys: [] }
    ]
    for (const change of changes) {
      expect(catalog.apply({ change, operationId: 'early', baseRevision: 0 })).toEqual({
        ok: false,
        reason: 'invalid'
      })
    }
    expect(catalog.get().revision).toBe(0)
    expect(db.prepare('SELECT name FROM sqlite_master').all()).toEqual([])
    expect(
      catalog.apply({
        change: { type: 'import', workspaces: [], projects: [] },
        operationId: 'start',
        baseRevision: 0
      })
    ).toEqual({ ok: true, revision: 1 })
    expect(
      catalog.apply({ change: changes[0], operationId: 'after', baseRevision: 1 })
    ).toMatchObject({ ok: true, revision: 2 })
  } finally {
    db.close()
  }
})

it('rejects device and pending principals even alongside a legacy admin bit', () => {
  const restricted: Capability[][] = [
    ['device', 'admin'],
    ['own', 'device', 'admin'],
    ['own', 'admin'],
    ['pending', 'admin']
  ]
  for (const caps of restricted) {
    for (const method of ['workspaceCatalog.get', 'workspaceCatalog.apply'] as const) {
      expect(capabilityRefusal(caps, { method })).toMatch(/forbidden/)
    }
    expect(() => requireOwner(true, { ...admin, caps }, false)).toThrow(/forbidden/)
  }
  expect(() => requireOwner(true, { ...admin, provedEnv: box }, false)).toThrow(/forbidden/)
  expect(() => requireOwner(true, { ...admin, via: '' }, false)).toThrow(/forbidden/)
  expect(() => requireOwner(true, admin, false)).not.toThrow()
})
