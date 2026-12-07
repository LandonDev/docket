import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ClientRequestSchema } from '@shared/contract'
import { openDb, Store } from './db'
import { QUEUE_LEFT_BEHIND } from './sessionBatch'
import { SessionRegistry } from './sessions'

// A Stop he confirmed as "remove from the queue" (`session.batch`'s `unqueue`) must never stop a turn: a thread
// can still read `queued` after its start is claimed, and a plain Stop on it interrupts the launch.

let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
beforeEach(() => {
  db = openDb(':memory:')
  store = new Store(db)
  registry = new SessionRegistry(store)
  // No test here boots a harness: a start the host makes on its own sends nothing.
  vi.spyOn(registry, 'send').mockResolvedValue()
})
afterEach(async () => {
  vi.useRealTimers()
  await registry.close()
  db.close()
})

async function queued(): Promise<string> {
  const session = await registry.create({ cwd: '/tmp', provider: 'claude' })
  store.appendEvent(session.id, { type: 'user-text', text: 'first' })
  store.updateSession(session.id, { status: 'queued' })
  return session.id
}

it('takes a thread that still waits out of the queue', async () => {
  const id = await queued()
  const result = await registry.batch('unqueue', [id])
  expect(result).toEqual({ attempted: [id], succeeded: [id], failed: [] })
  expect(store.getSession(id)?.archived).toBe(true)
})

it('skips a thread reported queued whose start is already claimed, and says so', async () => {
  const id = await queued()
  // The start is in flight: the send has not come back, and the row still reads queued.
  let sent!: () => void
  const send = vi.mocked(registry.send).mockClear().mockImplementation(() => new Promise<void>((resolve) => { sent = resolve }))
  const interrupt = vi.spyOn(registry, 'interrupt')
  const starting = registry.startQueued(id)
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  expect(store.getSession(id)?.status).toBe('queued')

  const result = await registry.batch('unqueue', [id])
  expect(result).toEqual({ attempted: [id], succeeded: [], failed: [{ sessionId: id, error: QUEUE_LEFT_BEHIND }] })
  // Left as it is: not archived, and nothing interrupts the turn it is becoming, now or on a timer.
  expect(store.getSession(id)?.archived).toBe(false)
  await new Promise((resolve) => setTimeout(resolve, 120))
  expect(interrupt).not.toHaveBeenCalled()

  sent()
  expect(await starting).toBe(true)
})

it('skips a thread that has started since the confirm counted it in the queue', async () => {
  const id = await queued()
  store.updateSession(id, { status: 'running' })
  const interrupt = vi.spyOn(registry, 'interrupt')
  const result = await registry.batch('unqueue', [id])
  expect(result.failed).toEqual([{ sessionId: id, error: QUEUE_LEFT_BEHIND }])
  expect(interrupt).not.toHaveBeenCalled()
  expect(store.getSession(id)?.status).toBe('running')
})

it('leaves an ordinary Stop as it was: a claimed start is interrupted as the boot it is becoming', async () => {
  const id = await queued()
  let sent!: () => void
  const send = vi.mocked(registry.send).mockClear().mockImplementation(() => new Promise<void>((resolve) => { sent = resolve }))
  const starting = registry.startQueued(id)
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  const interrupt = vi.spyOn(registry, 'interrupt')
  const result = await registry.batch('stop', [id])
  expect(result.succeeded).toEqual([id])
  // Stop's own rule: one call now, and one more scheduled for the launch.
  await vi.waitFor(() => expect(interrupt.mock.calls.length).toBeGreaterThanOrEqual(2))
  sent()
  await starting
})

it('is refused by a host from before it, where a field on Stop would have been dropped and the turn stopped', () => {
  const request = (action: string) => ({ id: 'r1', method: 'session.batch', params: { action, ids: ['a'] } })
  expect(ClientRequestSchema.safeParse(request('unqueue')).success).toBe(true)
  // What such a host knew: its enum had no `unqueue`, so the whole request fails and nothing is stopped.
  const before = z.object({ action: z.enum(['pause', 'resume', 'stop', 'archive', 'continueLimit', 'continueAsFallback']), ids: z.array(z.string()) })
  expect(before.safeParse(request('unqueue').params).success).toBe(false)
})
