import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'

let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
beforeEach(() => {
  db = openDb(':memory:')
  store = new Store(db)
  registry = new SessionRegistry(store)
})
afterEach(async () => {
  await registry.close()
  db.close()
})

// The start the scheduler owes lives on its record (`owed_starts`, the table in
// .temp-code/plans/docket-philosophy/r1/D-fallback-matrix.md). A queued row from before records were kept gets its
// record once, at boot, from its last user row: one row lookup, never the whole log, with its first-message stamp.
it('a queued row with no record gets its record at boot from the last-user-row lookup, with its first-message stamp', async () => {
  const session = await registry.create({ cwd: '/tmp', provider: 'claude' })
  store.appendEvent(session.id, { type: 'user-text', text: 'first' })
  store.appendEvent(session.id, { type: 'assistant-text', text: 'reply', delta: false })
  store.updateSession(session.id, { status: 'queued' })
  const lookup = vi.spyOn(store, 'lastUserRow')
  // The host comes back: its boot gives the row its record.
  await registry.close()
  registry = new SessionRegistry(store)
  expect(store.owedStart(session.id)).toMatchObject({ kind: 'brief', input: { text: 'first', opts: { echoed: { first: true } } }, state: 'waiting' })
  const send = vi.spyOn(registry, 'send').mockResolvedValue('sent')
  vi.spyOn(store, 'eventsAfter').mockImplementation(() => { throw new Error('whole log read') })
  expect(await registry.startQueued(session.id)).toBe(true)
  expect(send).toHaveBeenLastCalledWith(session.id, 'first', expect.objectContaining({ echoed: { first: true }, ts: expect.any(Number) }))
  vi.mocked(store.eventsAfter).mockRestore()
  // A later message, queued again before records were kept: its own row, not the first.
  store.appendEvent(session.id, { type: 'user-text', text: 'latest', attachments: [{ path: '/tmp/a.png', name: 'a.png', kind: 'image' }] })
  store.appendEvent(session.id, { type: 'assistant-text', text: '"user-text"', delta: false })
  store.updateSession(session.id, { status: 'queued' })
  await registry.close()
  registry = new SessionRegistry(store)
  const again = vi.spyOn(registry, 'send').mockResolvedValue('sent')
  expect(await registry.startQueued(session.id)).toBe(true)
  expect(again).toHaveBeenLastCalledWith(session.id, 'latest', expect.objectContaining({ attachments: [{ path: '/tmp/a.png', name: 'a.png', kind: 'image' }], echoed: { first: false }, ts: expect.any(Number) }))
  expect(lookup).toHaveBeenCalledTimes(2)
})

it('a row boot itself puts to queued is looked at too, and an archived one is not', async () => {
  const [picked, archived] = [await registry.create({ cwd: '/tmp', provider: 'claude' }), await registry.create({ cwd: '/tmp', provider: 'claude' })]
  for (const { id } of [picked, archived]) store.appendEvent(id, { type: 'user-text', text: 'first' })
  // The host stopped with this start picked and its row still idle: boot queues the row again.
  store.putOwedStart(picked.id, { kind: 'brief', input: { text: 'first', opts: {} }, state: 'picked' })
  store.updateSession(archived.id, { status: 'queued', archived: true })
  await registry.close()
  // Its record goes the moment its row is queued, so only the look over the queued rows can bring it back.
  const update = store.updateSession.bind(store)
  vi.spyOn(store, 'updateSession').mockImplementation((id, patch) => {
    const row = update(id, patch)
    if (id === picked.id && patch.status === 'queued') store.putOwedStart(id, null)
    return row
  })
  registry = new SessionRegistry(store)
  expect(store.getSession(picked.id)?.status).toBe('queued')
  expect(store.owedStart(picked.id)).toMatchObject({ kind: 'brief', input: { text: 'first' }, state: 'waiting' })
  expect(store.owedStart(archived.id)).toBeNull()
})

it('a queued session without a user row returns to idle', async () => {
  const session = await registry.create({ cwd: '/tmp', provider: 'claude' })
  store.updateSession(session.id, { status: 'queued' })
  const send = vi.spyOn(registry, 'send').mockResolvedValue('sent')
  expect(await registry.startQueued(session.id)).toBe(false)
  expect(store.getSession(session.id)?.status).toBe('idle')
  expect(send).not.toHaveBeenCalled()
})
