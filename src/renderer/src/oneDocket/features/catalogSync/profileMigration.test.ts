import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { openDb, Store } from '../../../../../main/server/db'
import { CatalogStore } from '../../../../../main/server/oneDocket/catalog/store'
import {
  addLink,
  allLinks,
  dropLink,
  ensureLinksRows
} from '../../../../../main/server/work/links/store'
import { keySectorsOf, linked } from '../../../../../main/server/work/links/rule'
import { flush } from '../../../lib/connection/testing'
import { projectCatalog } from '../catalog/catalog'
import { resolveTarget } from '../catalog/resolve'
import { importCatalog, syncClient } from './client'

const box = 'env_' + 'b'.repeat(22)
const mac = 'env_' + 'm'.repeat(22)
const code = { host: mac, workspaceId: 'checkout', linkId: 'wl_shared' }
const job = (workspaceId: string) => ({ host: box, workspaceId })

// Build a native profile first. Close its WAL before copying it for the first catalog run.
function seed(path: string) {
  const db = openDb(path)
  try {
    db.exec(`
      INSERT INTO workspaces(id,name,path,created_at,kind,sector,git,link_id) VALUES
        ('a','Job','/a',1,'work','first',0,NULL), ('b','Job','/b',2,'work','second',0,NULL),
        ('repo','Code','/repo',3,'code',NULL,1,'wl_shared'), ('other','Code','/other',4,'code',NULL,1,NULL);
      INSERT INTO projects(id,workspace_id,name,mode,branch,cwd,created_at,link_id,start_on,account_pins)
        VALUES ('p','repo','Same','worktree','feature','/tree',1,'pl_shared','mac','{"codex":"pinned-account"}');
      INSERT INTO settings VALUES ('native-default','unchanged');
      INSERT INTO sessions(id,provider,model,reasoning,agent_type,title,cwd,status,created_at,updated_at,
                           read_at,unread_version,scope,workspace_id,project_id,pinned) VALUES
        ('thread','codex','gpt-5','high','implementer','Same','/tree','idle',1,10,5,3,'code','repo','p',1),
        ('loose','codex','gpt-5','high','implementer','Same','/a','idle',1,20,0,1,'work','a',NULL,0);
      INSERT INTO events VALUES ('thread',1,9,'{"type":"assistant-text","text":"saved","delta":false}');
    `)
    ensureLinksRows(db)
    for (const [id, sector] of [
      ['a', 'first'],
      ['b', 'second']
    ]) {
      addLink(db, {
        workHost: box,
        workWorkspaceId: id,
        workName: 'Job',
        workSector: sector,
        codeHost: box,
        codeWorkspaceId: 'repo',
        codeName: 'Code',
        codeLinkId: 'wl_shared'
      })
    }
  } finally {
    db.close()
  }
}

it('reopens a copied profile without changing native rows, adopting a revoked grant or replaying stale edits', () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-profile-'))
  const original = join(root, 'before.db')
  const copy = join(root, 'trial.db')
  seed(original)
  copyFileSync(original, copy)
  let db = openDb(copy)
  const nativeRows = () =>
    ['sessions', 'events', 'settings', 'workspaces', 'projects'].map((table) =>
      db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()
    )
  function open() {
    const store = new Store(db)
    const workspaces = store.listWorkspaces()
    const projects = store.listProjects()
    const catalog = new CatalogStore(db, box, () => ({
      here: box,
      hosts: new Set([mac]),
      workspaces,
      projects
    }))
    const hosts = [box, mac].map((host) => ({
      host,
      environmentId: host,
      name: host,
      state: 'online' as const,
      asOf: 1
    }))
    const input = {
      hosts,
      links: allLinks(db),
      lifeosProjects: [],
      workspaces: [
        ...workspaces.map((w) => ({ ...w, environmentId: box })),
        {
          ...workspaces.find((w) => w.id === 'repo')!,
          environmentId: mac,
          id: code.workspaceId,
          path: '/mac'
        }
      ],
      projects: [
        { ...projects[0], environmentId: box },
        { ...projects[0], environmentId: mac, workspaceId: code.workspaceId, cwd: '/mac/tree' }
      ]
    }
    return { catalog, input }
  }
  try {
    const originalRows = nativeRows()
    const grants = allLinks(db)
    expect(grants).toHaveLength(2)
    const { catalog, input } = open()
    const native = projectCatalog(input)
    expect(native.repos).toHaveLength(2)
    expect(native.projects).toHaveLength(1)
    expect(native.projects[0].copies).toHaveLength(2)
    expect(native.workspaces.filter((w) => w.job).map((w) => w.repoKeys)).toEqual([
      [['repo', 'wl_shared']],
      [['repo', 'wl_shared']]
    ])
    const setup = { change: importCatalog(native), baseRevision: 0, operationId: 'setup' }
    expect(JSON.stringify(setup)).not.toMatch(/pinned-account|\/tree|workSector/)
    expect(catalog.apply(setup)).toEqual({ ok: true, revision: 1 })
    const imported = catalog.get()
    expect(nativeRows()).toEqual(originalRows)
    expect(allLinks(db)).toEqual(grants)
    db.close()

    // The answer was lost. A fresh process must return the old IDs and receipt.
    db = openDb(copy)
    const { catalog: reopened } = open()
    expect(reopened.apply(setup)).toEqual({ ok: true, revision: 1 })
    expect(reopened.get()).toEqual(imported)
    const key = imported.workspaces[0].key
    const edit = { type: 'workspace.update', key, patch: { label: 'Box', archived: true } } as const
    expect(reopened.apply({ change: edit, baseRevision: 1, operationId: 'box' })).toEqual({
      ok: true,
      revision: 2
    })
    const order = imported.workspaces.map((w) => w.key).reverse()
    expect(
      reopened.apply({
        change: { type: 'workspace.order', keys: order },
        baseRevision: 2,
        operationId: 'order'
      })
    ).toEqual({ ok: true, revision: 3 })

    // Native-only interval. Revoke A from the Mac address of the same repo.
    expect(
      dropLink(db, {
        workHost: box,
        workWorkspaceId: 'a',
        codeHost: mac,
        codeWorkspaceId: code.workspaceId,
        codeLinkId: code.linkId
      })
    ).toBe(true)
    expect(projectCatalog(open().input).revision).toBeNull()
    expect(nativeRows()).toEqual(originalRows)
    db.close()

    db = openDb(copy)
    const { catalog: active, input: current } = open()
    expect(
      active.apply({
        change: { ...edit, patch: { label: 'Stale Mac' } },
        baseRevision: 1,
        operationId: 'mac'
      })
    ).toEqual({ ok: false, reason: 'conflict' })
    expect(active.apply(setup)).toEqual({ ok: true, revision: 1 })
    const shared = active.get()
    expect(shared.revision).toBe(3)
    expect(shared.workspaces.map((w) => w.key)).toEqual(order)
    expect(shared.workspaces.at(-1)).toMatchObject({ key, label: 'Box', archived: true })
    const after = projectCatalog({ ...current, shared })
    expect(after.revision).toBe(3)
    expect(after.links).toHaveLength(1)
    expect(linked(allLinks(db), job('a'), code)).toBe(false)
    expect(linked(allLinks(db), job('b'), code)).toBe(true)
    expect(
      keySectorsOf({ id: code.workspaceId, linkId: code.linkId, work: false }, allLinks(db), mac)
    ).toEqual(['second'])
    const ref = { host: mac, workspaceId: code.workspaceId, projectId: 'p' }
    expect(resolveTarget(after, ref)).toEqual({ ...ref, status: 'ready', environmentId: mac })
    expect(resolveTarget(after, { ...ref, host: box }).status).toBe('missing')
    expect(resolveTarget(after, { ...ref, host: box, workspaceId: 'repo' })).toMatchObject({
      status: 'ready',
      host: box
    })
    expect(nativeRows()).toEqual(originalRows)
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
})

it('drops an edit and its late reply across accounts and stops traffic on rollback', async () => {
  const client = syncClient()
  const late = Promise.withResolvers<unknown>()
  const empty = { version: 1, revision: 0, workspaces: [], projects: [], aliases: [] }
  const before = {
    ...empty,
    revision: 1,
    workspaces: [{ key: ['workspace', 'x'], label: 'Private' }]
  }
  const first = vi
    .fn()
    .mockResolvedValueOnce(before)
    .mockReturnValueOnce(late.promise)
    .mockResolvedValue(null)
  const second = vi.fn().mockResolvedValue(empty)
  const lane = (identity: string, request: typeof first) => ({
    identity,
    session: {},
    link: { connected: true, request, onPush: () => () => {} }
  })
  client.select(lane('old', first))
  await flush()
  expect(client.getSnapshot()).toEqual(before)
  const change = { type: 'workspace.create', label: 'Pending' } as const
  const edit = client.apply(change, 1, 'pending')
  expect(client.getStatus().pending?.operationId).toBe('pending')
  client.select(lane('new', second))
  expect(client.getSnapshot()).toBeNull()
  expect(client.getStatus().pending).toBeNull()
  late.resolve({ ok: true, revision: 2, key: ['workspace', 'late'] })
  expect(await edit).toEqual({ ok: false, reason: 'offline' })
  expect(client.getSnapshot()).toEqual(empty)
  client.dispose()
  await client.refresh()
  expect(await client.apply(change, 0, 'old')).toEqual({ ok: false, reason: 'offline' })
  expect(second.mock.calls.map(([method, params]) => [method, params])).toEqual([
    ['workspaceCatalog.get', { watch: true }],
    ['workspaceCatalog.get', { watch: false }]
  ])
})
