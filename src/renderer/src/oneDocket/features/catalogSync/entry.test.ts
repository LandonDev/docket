import { afterEach, expect, it, vi } from 'vitest'
import { CONTRACT_VERSION, WORKSPACE_CATALOG_FEATURE } from '@shared/capabilities'
import { registry, IDLE_STATUS } from '../../../lib/connection'
import { FakeTransport, flush } from '../../../lib/connection/testing'
import type { Hello } from '../../../lib/connection/types'
import { loadFeatures, type Features } from '../../ports/features'
import { boxConnection, connect } from './entry'
import { catalogSyncOf } from './client'

const box = 'env_' + 'b'.repeat(22)
const hello: Hello = {
  environmentId: box,
  contract: CONTRACT_VERSION,
  caps: ['admin'],
  key: { id: 'key', name: 'me' },
  features: [WORKSPACE_CATALOG_FEATURE],
  build: { headless: true, platform: 'linux' } as Hello['build']
}
const empty = { version: 1, revision: 0, workspaces: [], projects: [], aliases: [] }
function setup(facts = hello) {
  const link = registry.add(
    { id: box, name: 'Box', routes: [], credentialRef: box, keyId: 'key' },
    { paused: true }
  )
  const transport = new FakeTransport('ws://test', 'remote')
  transport.answerHello(facts)
  link.setSession(transport.asTransport())
  vi.spyOn(registry, 'statusOf').mockImplementation(() => ({
    ...IDLE_STATUS,
    transport: link.connected ? 'open' : 'offline',
    lastHello: facts
  }))
  return { link, transport }
}
afterEach(() => {
  vi.restoreAllMocks()
  for (const env of registry.environments()) registry.remove(env.id)
})
it('connects through the real frame loader, invalidates only on a new revision and releases the watch', async () => {
  const { transport, link } = setup()
  let state: Features | undefined
  expect(transport.requests).toHaveLength(0)
  const off = loadFeatures(
    { '../features/catalogSync/entry.ts': () => import('./entry') },
    (next) => {
      state = next
    }
  )
  await vi.waitFor(() => expect(transport.requests).toHaveLength(1))
  const store = catalogSyncOf(state!.catalogSync)!
  expect(store.getStatus().state).toBe('loading')
  transport.requests[0].resolve(empty)
  await flush()
  expect(store.getStatus().state).toBe('ready')
  transport.deliver({ push: 'workspaceCatalog.changed', revision: 1 })
  transport.deliver({ push: 'workspaceCatalog.changed', revision: 1 })
  expect(transport.requests).toHaveLength(2)
  transport.requests[1].resolve({ ...empty, revision: 1 })
  await flush()
  link.setSession(null)
  expect(store.getStatus().state).toBe('offline')
  expect(store.getSnapshot()!.revision).toBe(1)
  const next = new FakeTransport('ws://test', 'remote')
  next.answerHello(hello)
  link.setSession(next.asTransport())
  expect(next.requests[0]).toMatchObject({
    method: 'workspaceCatalog.get',
    params: { watch: true }
  })
  next.requests[0].resolve({ ...empty, revision: 2 })
  await flush()
  expect(store.getSnapshot()!.revision).toBe(2)
  off()
  expect(next.requests[1]).toMatchObject({ params: { watch: false } })
  next.deliver({ push: 'workspaceCatalog.changed', revision: 3 })
  expect(next.requests).toHaveLength(2)
  expect(store.getSnapshot()).toBeNull()
})
it.each([
  [{ ...hello, features: [] }, 'unsupported'],
  [{ ...hello, contract: 0 }, 'unsupported'],
  [{ ...hello, build: undefined }, 'unsupported'],
  [{ ...hello, environmentId: 'local' }, 'unsupported'],
  [{ ...hello, key: { id: 'other', name: 'them' } }, 'denied'],
  [{ ...hello, caps: ['read'] }, 'denied']
] as [Hello, string][])('refuses an older or untrusted lane (%#)', (facts, state) => {
  const { transport } = setup(facts)
  expect(boxConnection()).toEqual({ state })
  expect(transport.requests).toHaveLength(0)
})

it('waits for the latest invalidation during a read and discards an old reply after a key change', async () => {
  const { link, transport } = setup()
  const client = connect()
  transport.deliver({ push: 'workspaceCatalog.changed', revision: 3 })
  transport.requests[0].resolve({ ...empty, revision: 2 })
  await flush()
  expect(client.getSnapshot()).toBeNull()
  expect(transport.requests).toHaveLength(2)
  const changed = new FakeTransport('ws://test', 'remote')
  changed.answerHello({ ...hello, key: { id: 'new-key', name: 'another' } })
  link.setSession(changed.asTransport())
  transport.requests[1].resolve({ ...empty, revision: 3 })
  await flush()
  expect(client.getStatus().state).toBe('denied')
  expect(client.getSnapshot()).toBeNull()
  client.dispose()
})

it.each(['device', 'own', 'pending'] as const)(
  'drops the layout without sending catalog traffic when the same key reconnects as %s',
  async (cap) => {
    const { link, transport } = setup()
    const client = connect()
    try {
      transport.requests[0].resolve({ ...empty, revision: 1 })
      await flush()
      expect(client.getSnapshot()?.revision).toBe(1)
      const restricted = new FakeTransport('ws://test', 'remote')
      restricted.answerHello({ ...hello, caps: ['admin', cap] })
      link.setSession(restricted.asTransport())
      expect(client.getStatus().state).toBe('denied')
      expect(client.getSnapshot()).toBeNull()
      await client.refresh()
      expect(restricted.requests).toHaveLength(0)
    } finally {
      client.dispose()
    }
  }
)
