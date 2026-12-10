import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { handoffFromLog, logBackward, SessionRegistry } from './sessions'
import type { AgentEvent } from '../../shared/events'

/** The readers that once read a thread's whole log read it back from its end, only as far as they need. */
vi.mock('./drivers', () => ({ BUILT_IN_DRIVERS: {} }))

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-log-tail-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const noise = (id: string, n: number): void => {
  for (let i = 0; i < n; i++) store.appendEvent(id, { type: 'status', status: 'running' } as AgentEvent)
}
/** How many rows the readers pulled from the store. */
const counted = (): (() => number) => {
  let rows = 0
  const events = store.events.bind(store)
  vi.spyOn(store, 'events').mockImplementation((sid, opts) => {
    const out = events(sid, opts)
    rows += out.length
    return out
  })
  return () => rows
}

it('walks the whole log back in pages, newest first, each row once', async () => {
  const { id } = await registry.create({ cwd: root, provider: 'claude' })
  noise(id, 4_500)
  const seqs = [...logBackward(store, id)].reverse().flat().map((r) => r.seq)
  expect(seqs).toEqual(Array.from({ length: 4_500 }, (_, i) => i + 1))
})

it('hands off the whole dialogue of a short log, oldest first', async () => {
  const { id } = await registry.create({ cwd: root, provider: 'claude' })
  store.appendEvent(id, { type: 'user-text', text: 'first ask' })
  noise(id, 5_000)
  store.appendEvent(id, { type: 'assistant-text', text: 'the answer', delta: false })
  noise(id, 100)
  const handoff = handoffFromLog(store, id)
  expect(handoff).toContain('User: first ask\n\nAssistant: the answer')
  expect(handoff).not.toContain('trimmed')
})

it('stops reading once the tail holds more dialogue than the handoff keeps', async () => {
  const { id } = await registry.create({ cwd: root, provider: 'claude' })
  store.appendEvent(id, { type: 'user-text', text: 'long ago' })
  noise(id, 20_000)
  store.appendEvent(id, { type: 'user-text', text: 'now' })
  store.appendEvent(id, { type: 'assistant-text', text: 'x'.repeat(30_000), delta: false })
  const rows = counted()
  const handoff = handoffFromLog(store, id)
  expect(handoff).toContain('[earlier conversation trimmed]')
  expect(handoff).not.toContain('long ago')
  expect(rows()).toBeLessThanOrEqual(2_000)
})

it('settles a stale approval far back once, reading only the tail after it', async () => {
  const { id } = await registry.create({ cwd: root, provider: 'claude' })
  noise(id, 10_000)
  store.appendEvent(id, { type: 'approval-request', requestId: 'r1', toolName: 'Bash', input: {} })
  noise(id, 50)
  const rows = counted()
  await registry.approve(id, 'r1', false)
  expect(rows()).toBeLessThanOrEqual(2_000)
  await registry.approve(id, 'r1', false)
  const resolved = store.eventsAfter(id, 0).filter((r) => r.event.type === 'approval-resolved')
  expect(resolved).toHaveLength(1)
  // an id the log never asked settles nothing
  await registry.approve(id, 'nope', false)
  expect(store.eventsAfter(id, 0).filter((r) => r.event.type === 'approval-resolved')).toHaveLength(1)
})
