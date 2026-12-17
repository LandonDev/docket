import { expect, it } from 'vitest'
import { PROJECT_THREAD_FEATURE } from '@shared/moveFeature'
import { trustedWorkStarter } from './workStarter'

it('only trusts a registered giver or bound own key with the project feature', () => {
  const peer = { registrantOf: () => 'k', online: (id: string, offer?: string) => id === 'mac' && offer === PROJECT_THREAD_FEATURE }
  const bound = (key: string) => key === 'k'
  const no = () => false
  expect(trustedWorkStarter('mac', peer, 'giver', no, null, no)).toBe(true)
  expect(trustedWorkStarter('mac', peer, 'own', bound, null, no)).toBe(true)
  expect(trustedWorkStarter('mac', peer, 'own', no, null, no)).toBe(false)
  for (const kind of ['given', 'managed', 'admin', null] as const)
    expect(trustedWorkStarter('mac', peer, kind, bound, null, no)).toBe(false)
  expect(trustedWorkStarter('mac', { ...peer, online: no }, 'own', bound, null, no)).toBe(false)
  expect(trustedWorkStarter('mac', { ...peer, registrantOf: () => undefined }, 'giver', no, null, no)).toBe(false)
})

it('accepts the pinned box over its live link only with the feature and no ambiguous second route', () => {
  const calls = { registrantOf: () => undefined, online: () => false }
  const link = { connected: true, features: [PROJECT_THREAD_FEATURE] }
  const trust = (box = true, route = link) => trustedWorkStarter('box', calls, null, () => false, route, () => box)
  expect(trust()).toBe(true)
  expect(trust(false)).toBe(false)
  expect(trust(true, { ...link, connected: false })).toBe(false)
  expect(trust(true, { ...link, features: [] })).toBe(false)
  expect(trustedWorkStarter('box', { ...calls, registrantOf: () => 'k' }, 'given', () => false, link, () => true)).toBe(false)
})
