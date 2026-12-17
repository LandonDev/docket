import { afterEach, expect, it, vi } from 'vitest'
import type { EnvLink } from '../../../lib/connection/link'
import { registry } from '../../../lib/connection/registry'
import { loadFeatures, type Features } from '../../ports/features'
import entry from './entry'

const ref = { host: 'mac', sessionId: 'a', seq: 7 }
const pin = { ref, ts: 123, available: true }
const empty = { revision: 0, pins: [] }
const saved = { revision: 1, pins: [pin] }
const tick = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

function client(environmentId = 'local', host = 'mac') {
  const hello = { environmentId: host, features: ['reviewPins'], caps: ['read', 'operate'] }
  const opens = new Set<() => void>()
  const closes = new Set<() => void>()
  const pushes = new Set<(push: unknown) => void>()
  const request = vi.fn().mockResolvedValue(empty)
  const link = {
    environmentId,
    connected: true,
    transport: { hello },
    request,
    onOpen(fn: () => void) {
      opens.add(fn)
      return () => opens.delete(fn)
    },
    onClose(fn: () => void) {
      closes.add(fn)
      return () => closes.delete(fn)
    },
    onPush(fn: (push: unknown) => void) {
      pushes.add(fn)
      return () => pushes.delete(fn)
    }
  }
  return {
    link: link as unknown as EnvLink,
    request,
    hello,
    pushes,
    open() {
      link.connected = true
      for (const f of opens) f()
    },
    close() {
      link.connected = false
      for (const f of closes) f()
    },
    push(value: unknown = { push: 'review-pins-changed' }) {
      for (const f of pushes) f(value)
    }
  }
}

function attach(...clients: ReturnType<typeof client>[]) {
  vi.spyOn(registry, 'onLink').mockImplementation((listener) => {
    for (const c of clients) listener(c.link, 'added')
    return () => {}
  })
}
afterEach(() => {
  vi.restoreAllMocks()
})

it('connects through the enabled frame and releases every watch on switch-off', async () => {
  const c = client()
  attach(c)
  let ports: Features | undefined
  const stop = loadFeatures(
    { '../features/results/entry.ts': async () => ({ default: entry }) },
    (next) => {
      ports = next
    }
  )
  expect(c.request).not.toHaveBeenCalled()
  await tick()
  const store = ports!.results!
  expect(store.getSnapshot()).toBe(store.getSnapshot())
  expect(store.getSnapshot()).toMatchObject({
    hosts: [{ host: 'mac', revision: 0, writable: true }]
  })
  c.request.mockResolvedValueOnce({ state: 'applied', revision: 1 }).mockResolvedValue(saved)
  expect(await store.set(ref, true, 0, 'save')).toBe('applied')
  expect(c.request).toHaveBeenCalledWith(
    'reviewPins.set',
    { ref, saved: true, expectedRevision: 0, operationId: 'save' },
    { retry: false }
  )
  expect(store.getSnapshot()).toMatchObject({ pins: [pin], changes: [] })
  expect(c.request.mock.calls.map((a) => a[0])).toEqual([
    'reviewPins.list',
    'reviewPins.set',
    'reviewPins.list'
  ])
  stop()
  c.open()
  expect(c.pushes.size).toBe(0)
  expect(c.request).toHaveBeenCalledTimes(4)
  expect(c.request).toHaveBeenLastCalledWith('reviewPins.list', { watch: false }, { retry: false })
})

it('keeps the last confirmed pins offline, reconciles a lost reply and discards the old socket’s reads', async () => {
  const c = client()
  attach(c)
  c.request.mockResolvedValue(saved)
  const store = entry.connect()
  await tick()
  let late!: (v: unknown) => void
  c.request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        late = resolve
      })
  )
  c.push()
  c.close()
  expect(await store.set(ref, false, 1, 'remove')).toBe('offline')
  expect(store.getSnapshot()).toMatchObject({ pins: [pin], changes: [{ state: 'offline' }] })
  c.request.mockResolvedValue({ ...empty, revision: 2 })
  c.open()
  await tick()
  late(saved)
  await tick()
  expect(store.getSnapshot()).toMatchObject({ pins: [], changes: [], hosts: [{ revision: 2 }] })
  let reject!: () => void
  c.request.mockImplementationOnce(
    () =>
      new Promise((_, no) => {
        reject = no
      })
  )
  const pending = store.set(ref, true, 2, 'again')
  expect(store.getSnapshot().changes[0].state).toBe('pending')
  c.close()
  reject()
  expect(await pending).toBe('unsaved')
  expect(store.getSnapshot().changes[0].state).toBe('unsaved')
  c.request.mockResolvedValue({ ...saved, revision: 3 })
  c.open()
  await tick()
  expect(store.getSnapshot()).toMatchObject({ pins: [pin], changes: [] })
  expect(c.request.mock.calls.filter((a) => a[0] === 'reviewPins.set')).toHaveLength(1)
  store.dispose()
})

it('refetches on conflicts and invalidations without writing over the other device', async () => {
  const c = client()
  attach(c)
  const store = entry.connect()
  await tick()
  const other = { ...pin, ref: { ...ref, seq: 6 } }
  c.request
    .mockResolvedValueOnce({ state: 'conflict', revision: 1 })
    .mockResolvedValue({ revision: 1, pins: [other] })
  expect(await store.set(ref, true, 0, 'first')).toBe('conflict')
  expect(store.getSnapshot()).toMatchObject({ changes: [{ state: 'conflict' }], pins: [other] })
  c.request
    .mockResolvedValueOnce({ state: 'applied', revision: 2 })
    .mockResolvedValue({ revision: 2, pins: [pin, other] })
  expect(await store.set(ref, true, 1, 'retry')).toBe('applied')
  expect(store.getSnapshot().pins).toEqual([pin, other])
  c.request.mockResolvedValue({ revision: 3, pins: [other] })
  c.push()
  await tick()
  expect(store.getSnapshot().pins).toEqual([other])
  c.push({ push: 'session-moved', sessionIds: ['a'], to: 'box' })
  expect(store.getSnapshot().pins).toEqual([])
  store.dispose()
})

it('checks the exact host, capability and shape and forgets pins when access is lost', async () => {
  const c = client()
  c.request.mockResolvedValue(saved)
  c.hello.caps = ['read']
  const legacy = client('box', 'box')
  legacy.hello.features = []
  const wrong = client('other', 'unverified')
  attach(c, legacy, wrong)
  const store = entry.connect()
  await tick()
  expect(await store.set(ref, false, 1, 'read-only')).toBe('denied')
  expect(await store.set({ ...ref, host: 'box' }, true, 0, 'old')).toBe('unsupported')
  expect(await store.set({ ...ref, seq: -1 }, true, 1, 'preview')).toBe('unavailable')
  expect(legacy.request).not.toHaveBeenCalled()
  expect(wrong.request).not.toHaveBeenCalled()
  expect(c.request).toHaveBeenCalledTimes(1)
  c.request.mockResolvedValue({ revision: 3, pins: [{ ...pin, ref: { ...ref, host: 'wrong' } }] })
  c.push()
  await tick()
  expect(store.getSnapshot()).toMatchObject({ pins: [pin] })
  expect(store.getSnapshot().hosts[0].state).toBe('stale')
  c.request.mockRejectedValue(new Error('forbidden'))
  await store.refresh('mac')
  expect(store.getSnapshot().pins).toEqual([])
  store.dispose()
})

it('never restores a removed result from a delayed list and coalesces invalidations', async () => {
  const c = client()
  let finish!: (answer: unknown) => void
  c.request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  attach(c)
  const store = entry.connect()
  const visible: number[] = []
  store.subscribe(() => visible.push(store.getSnapshot().pins.length))
  c.push()
  c.push()
  c.push({ push: 'session-removed', sessionIds: ['a'] })
  finish(saved)
  await tick()
  expect(c.request).toHaveBeenCalledTimes(2)
  expect(visible).not.toContain(1)
  store.dispose()
})

it('reconciles missed invalidations after the host reports dropped pushes', async () => {
  const c = client()
  attach(c)
  const store = entry.connect()
  await tick()
  c.request.mockResolvedValue(saved)
  c.push({ push: 'resync' })
  await tick()
  expect(store.getSnapshot().pins).toEqual([pin])
  expect(c.request.mock.calls.map((call) => call[0])).toEqual([
    'reviewPins.list',
    'reviewPins.list'
  ])
  store.dispose()
})
