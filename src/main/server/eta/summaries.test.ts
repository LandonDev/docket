import { it, expect } from 'vitest'
import { capabilityRefusal, HOST_FEATURES } from '@shared/capabilities'
import { ClientRequestSchema } from '@shared/contract'
import { RELAY_METHODS } from '@shared/contract-relay'

it('advertises a bounded, read-only activity request over a link', () => {
  const method = 'eta.summaries'
  const accepts = (sessionIds: unknown[]): boolean =>
    ClientRequestSchema.safeParse({ id: '1', method, params: { sessionIds } }).success
  expect(HOST_FEATURES).toContain(method)
  expect(RELAY_METHODS[method]).toBe('link')
  expect(capabilityRefusal(['pending'], { method })).toBeTruthy()
  expect(capabilityRefusal(['read'], { method })).toBeNull()
  expect(accepts(Array.from({ length: 100 }, (_, i) => String(i)))).toBe(true)
  for (const ids of [[], [''], [1], ['x'.repeat(257)], Array(101).fill('a')])
    expect(accepts(ids)).toBe(false)
})
