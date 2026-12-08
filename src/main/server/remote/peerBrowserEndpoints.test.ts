import { expect, it, vi } from 'vitest'
import { PeerBrowserEndpoints } from './peerBrowserEndpoints'

const first = {
  listenerPorts: [8191],
  lanAddresses: ['192.168.40.9'],
  remoteRoutes: ['https://peer.example']
}
const next = { ...first, listenerPorts: [8192] }

it('keeps each peer’s last set, saved once per change, across a restart', () => {
  const rows = new Map<string, string>()
  const store = {
    getSetting: (key: string) => rows.get(key) ?? null,
    setSetting: vi.fn((key: string, value: string | null) => {
      if (value !== null) rows.set(key, value)
    })
  }
  const endpoints = new PeerBrowserEndpoints(store)
  expect(endpoints.snapshot(['peer'], [])).toEqual({ linkedEndpoints: [] })
  endpoints.receive('outbound', 'peer', first)
  endpoints.receive('outbound', 'peer', first)
  expect(store.setSetting).toHaveBeenCalledTimes(1)
  expect(endpoints.snapshot(['peer'], [])).toEqual({ linkedEndpoints: [first] })
  endpoints.receive('outbound', 'peer', next)
  expect(new PeerBrowserEndpoints(store).snapshot(['peer'], [])).toEqual({ linkedEndpoints: [next] })
})

it('takes a saved host’s endpoints only from the dialed link', () => {
  const endpoints = new PeerBrowserEndpoints({ getSetting: () => null, setSetting: () => {} })
  endpoints.receive('inbound', 'peer', first)
  expect(endpoints.snapshot([], ['peer'])).toEqual({ linkedEndpoints: [first] })
  expect(endpoints.snapshot(['peer'], ['peer'])).toEqual({ linkedEndpoints: [] })
  expect(endpoints.snapshot([], [])).toEqual({ linkedEndpoints: [] })
})
