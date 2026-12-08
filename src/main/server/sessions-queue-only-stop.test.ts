import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ClientRequestSchema } from '@shared/contract'
import { openDb, Store } from './db'
import { QUEUE_LEFT_BEHIND } from './sessionBatch'
import { SessionRegistry } from './sessions'

// A Stop he confirmed as "remove from the queue" (`session.batch`'s `unqueue`) must never stop a turn: a thread
// can still read `queued` after its start is claimed. A plain Stop on a claimed start waits for that start and acts on
// what it left (the owed-start record's table in .temp-code/plans/docket-philosophy/r1/D-fallback-matrix.md).

let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
beforeEach(() => {
  db = openDb(':memory:')
  store = new Store(db)
  registry = new SessionRegistry(store)
  // No test here boots a harness: a start the host makes on its own sends nothing.
  vi.spyOn(registry, 'send').mockResolvedValue('sent')
})
afterEach(async () => {
  vi.useRealTimers()
  await registry.close()
  db.close()
})

/** A thread waiting in the queue: its row queued and the start the scheduler owes it on its record (`owed_starts`). */
async function queued(): Promise<string> {
  const session = await registry.create({ cwd: '/tmp', provider: 'claude' })
  store.appendEvent(session.id, { type: 'user-text', text: 'first' })
  store.updateSession(session.id, { status: 'queued' })
  store.putOwedStart(session.id, { kind: 'brief', input: { text: 'first', opts: { echoed: { first: true } } }, state: 'waiting' })
  return session.id
}

it('takes a thread that still waits out of the queue', async () => {
  const id = await queued()
  const result = await registry.batch('unqueue', [id])
  expect(result).toEqual({ attempted: [id], succeeded: [id], failed: [] })
  expect(store.getSession(id)?.archived).toBe(true)
})

// The table's P/B × Remove from queue (cell O31g): refused while the start is in flight; the start goes on.
it('skips a thread reported queued whose start is already claimed, and says so', async () => {
  const id = await queued()
  // The start is in flight: the send has not come back, and the row still reads queued.
  let sent!: () => void
  const send = vi.mocked(registry.send).mockClear().mockImplementation(() => new Promise<'sent'>((resolve) => { sent = () => resolve('sent') }))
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

// The table's P/B × his Stop (cell O26f): the Stop is counted once and waits for that start, with no timer retry; the
// start stands down on his count, and its owner settles it: one stop row, the row at rest, the owed start gone.
it('a plain Stop on a claimed start waits for that start, then it ends as a stopped start: one stop row, at rest', async () => {
  const id = await queued()
  // The start is in flight; when it comes back, the driver stood it down (his Stop moved the count it reads).
  let back!: () => void
  const send = vi.mocked(registry.send).mockClear().mockImplementation(() => new Promise<'failed'>((resolve) => { back = () => resolve('failed') }))
  const starting = registry.startQueued(id)
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  const interrupt = vi.spyOn(registry, 'interrupt')
  let answered = false
  const stopping = registry.batch('stop', [id]).then((result) => {
    answered = true
    return result
  })
  await new Promise((resolve) => setTimeout(resolve, 120))
  // One call, waiting for the start: no retry on a timer, and no answer yet.
  expect([interrupt.mock.calls.length, answered]).toEqual([1, false])
  back()
  expect(await starting).toBe(false)
  expect((await stopping).succeeded).toEqual([id])
  const stops = registry.eventsAfter(id, 0).filter((r) => r.event.type === 'error' && r.event.stopped).length
  expect([interrupt.mock.calls.length, stops, store.getSession(id)?.status, store.owedStart(id)]).toEqual([1, 1, 'idle', null])
})

it('is refused by a host from before it, where a field on Stop would have been dropped and the turn stopped', () => {
  const request = (action: string) => ({ id: 'r1', method: 'session.batch', params: { action, ids: ['a'] } })
  expect(ClientRequestSchema.safeParse(request('unqueue')).success).toBe(true)
  // What such a host knew: its enum had no `unqueue`, so the whole request fails and nothing is stopped.
  const before = z.object({ action: z.enum(['pause', 'resume', 'stop', 'archive', 'continueLimit', 'continueAsFallback']), ids: z.array(z.string()) })
  expect(before.safeParse(request('unqueue').params).success).toBe(false)
})
