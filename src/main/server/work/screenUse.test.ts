import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_PRINCIPAL, type Principal } from '@shared/capabilities'
import type { ClientRequest } from '@shared/contract'
import { openDb, Store } from '../db'
import type { SessionRegistry } from '../sessions'
import { startWork, type Work } from './ctx'
import { loadWorkModules } from './modules'
import { deviceOf, ensureScreenUse, recordScreenUse, screenUseCounts } from './screenUse'

let dir: string
let db: ReturnType<typeof openDb>
let work: Work
beforeAll(async () => void (await loadWorkModules()))
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-screen-use-'))
  db = openDb(join(dir, 'test.db'))
  const registry = { get: () => null, onMeta: () => () => {}, listWorkspaces: () => [{ id: 'w1', kind: 'work' }] } as unknown as SessionRegistry
  work = startWork({ db, store: new Store(db), registry, environmentId: 'env_test', dataDir: dir, log: () => {} })
})
afterEach(() => {
  work.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const req = (method: string, params?: unknown): ClientRequest => ({ id: '1', method, params }) as ClientRequest
const remote = (more: Partial<Extract<Principal, { kind: 'remote' }>>): Principal => ({ kind: 'remote', keyId: 'k', name: 'n', audience: 'client', caps: ['read', 'operate'], ...more })
const rows = () => db.prepare('SELECT workspace_id, kind, what, device FROM work_screen_use ORDER BY id').all()

describe('screen use', () => {
  it('reads the device kind from the key, never from the asker', () => {
    expect(deviceOf(LOCAL_PRINCIPAL)).toBe('desktop')
    expect(deviceOf(remote({ client: 'desktop' }))).toBe('desktop')
    expect(deviceOf(remote({ client: 'phone' }))).toBe('phone')
    expect(deviceOf(remote({ sessionId: 's', client: 'phone' }))).toBe('web')
    expect(deviceOf(remote({}))).toBe('other')
  })

  it('keeps a row an open: which screen, its workspace, the device; nothing while Work is off', async () => {
    await expect(work.handle(req('work.use.opened', { workspaceId: 'w1', kind: 'view', what: 'mail' }), LOCAL_PRINCIPAL)).rejects.toThrow('Work is off')
    work.settings.set({ enabled: true })
    await work.handle(req('work.use.opened', { workspaceId: 'w1', kind: 'view', what: 'mail' }), LOCAL_PRINCIPAL)
    await work.handle(req('work.use.opened', { kind: 'place', what: 'today' }), remote({ client: 'phone' }))
    await work.handle(req('work.use.opened', { kind: 'digest', what: 'digest' }), remote({ client: 'desktop' }))
    await expect(work.handle(req('work.use.opened', { workspaceId: 'nope', kind: 'view', what: 'mail' }), LOCAL_PRINCIPAL)).rejects.toThrow('unknown workspace')
    expect(rows()).toEqual([
      { workspace_id: 'w1', kind: 'view', what: 'mail', device: 'desktop' },
      { workspace_id: null, kind: 'place', what: 'today', device: 'phone' },
      { workspace_id: null, kind: 'digest', what: 'digest', device: 'desktop' }
    ])
  })

  it('counts by screen and device, and by the week a screen was opened in', () => {
    ensureScreenUse(db)
    const at = (day: string) => Date.parse(`${day}T15:00:00Z`)
    // Sunday 11-29 is the week of Monday 11-23; Monday 11-30 starts the next.
    for (const [what, day, device] of [['mail', '2026-11-29', 'desktop'], ['mail', '2026-11-30', 'desktop'], ['mail', '2026-12-02', 'phone'], ['tasks', '2026-12-06', 'desktop']] as const) {
      recordScreenUse(db, { workspaceId: 'w1', kind: 'view', what, device, at: at(day) })
    }
    const counts = screenUseCounts(db)
    expect(counts.byScreen.map(({ kind, what, device, count }) => ({ kind, what, device, count }))).toEqual([
      { kind: 'view', what: 'mail', device: 'desktop', count: 2 },
      { kind: 'view', what: 'mail', device: 'phone', count: 1 },
      { kind: 'view', what: 'tasks', device: 'desktop', count: 1 }
    ])
    expect(counts.byWeek).toEqual([
      { week: '2026-11-30', kind: 'view', what: 'mail', count: 2 },
      { week: '2026-11-30', kind: 'view', what: 'tasks', count: 1 },
      { week: '2026-11-23', kind: 'view', what: 'mail', count: 1 }
    ])
    expect(screenUseCounts(db, at('2026-12-01')).byWeek).toEqual([
      { week: '2026-11-30', kind: 'view', what: 'mail', count: 1 },
      { week: '2026-11-30', kind: 'view', what: 'tasks', count: 1 }
    ])
  })

  it('answers the counts over the wire, Work on or off', async () => {
    recordScreenUse(db, { workspaceId: null, kind: 'digest', what: 'digest', device: 'desktop', at: 5 })
    const answer = await work.handle(req('work.use.counts'), LOCAL_PRINCIPAL)
    expect(answer).toMatchObject({ handled: true, result: { since: 0, byScreen: [{ kind: 'digest', what: 'digest', device: 'desktop', count: 1, last: 5 }] } })
  })
})
