import { describe, expect, it } from 'vitest'
import { agree, SERVICE_PROTOCOL, SERVICE_PROTOCOL_MIN, ServicePushSchema, ServiceRequestSchema } from './service'

describe("the service's private protocol", () => {
  it('settles the newest version both ends speak, or says who is too old', () => {
    expect(agree({ protocol: 3, protocolMin: 1 }, { protocol: 2, protocolMin: 2 })).toEqual({ protocol: 2 })
    expect(agree({ protocol: 3, protocolMin: 3 }, { protocol: 2, protocolMin: 1 })).toEqual({ tooOld: 'them' })
    expect(agree({ protocol: 1, protocolMin: 1 }, { protocol: 4, protocolMin: 2 })).toEqual({ tooOld: 'me' })
    expect(SERVICE_PROTOCOL_MIN).toBeLessThanOrEqual(SERVICE_PROTOCOL)
  })

  it('takes a call of the contract and no other', () => {
    const by = { who: 'agent', sessionId: 't' }
    expect(ServiceRequestSchema.safeParse({ id: 1, op: 'call', call: { method: 'servers.run', params: {}, by } }).success).toBe(true)
    expect(ServiceRequestSchema.safeParse({ id: 1, op: 'call', call: { method: 'app.server', params: {}, by } }).success).toBe(false)
    expect(ServiceRequestSchema.safeParse({ id: 1, op: 'call', call: { method: 'servers.run', params: {} } }).success).toBe(false)
  })

  it('reads a push with part of the state', () => {
    expect(ServicePushSchema.safeParse({ push: 'servers', rev: 4, change: { groups: [] } }).success).toBe(true)
    expect(ServicePushSchema.safeParse({ push: 'later', x: 1 }).success).toBe(false)
  })
})
