import { afterEach, beforeEach, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'

/** `SessionMeta.servers` (docs/agents/servers.md "9. Terminals in threads"): what a thread's row says it used. */
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
const row = (id: string, parentId: string | null = null): SessionMeta =>
  ({ id, parentId, projectId: null, workspaceId: null, threadType: null, planPath: null, provider: 'claude', model: 'm', reasoning: 'medium', agentType: 'implementer', title: id, cwd: '/tmp', status: 'idle', pinned: false, archived: false, fast: false, ultrafast: false, context1m: false, busySince: null, pausedAt: null, frozenActiveElapsed: null, threadRules: null, permission: 'edits', nativeId: null, createdAt: 1, updatedAt: 1 }) as SessionMeta

beforeEach(() => {
  db = openDb(':memory:')
  store = new Store(db)
  store.insertSession(row('t1'))
  store.insertSession(row('child', 't1'))
  registry = new SessionRegistry(store)
})
afterEach(() => db.close())

it('keeps the servers a thread used on its row, and a subagent’s on its root’s too, with what each started', () => {
  expect(registry.get('t1')?.servers).toBeUndefined()
  expect(registry.serversUsed('t1', [{ id: 'web', made: ['run_1'] }])).toEqual(['web'])
  // the root has it already: its tab is not opened a second time
  expect(registry.serversUsed('child', [{ id: 'web', made: ['terminal_1'] }])).toEqual([])
  expect(registry.serversUsed('child', [{ id: 'db', made: [] }])).toEqual(['db'])
  expect(registry.get('t1')?.servers).toEqual([{ id: 'web', made: ['run_1'] }, { id: 'db', made: [] }])
  expect(registry.get('child')?.servers).toEqual([{ id: 'web', made: ['terminal_1'] }, { id: 'db', made: [] }])
})

it('still says so after a restart', () => {
  registry.serversUsed('t1', [{ id: 'web', made: ['run_1'] }])
  expect(new SessionRegistry(new Store(db)).get('t1')?.servers).toEqual([{ id: 'web', made: ['run_1'] }])
})
