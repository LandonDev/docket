import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openDb, Store } from '../db'
import { SessionRegistry } from '../sessions'
import { idsOf, SEAT_DOOR_REFUSAL, seatDoorRefusal } from './doors'
import { setSeatCheck } from './seats'

afterEach(() => setSeatCheck(null))
const seat = (id: string) => id.startsWith('rv-')

describe("the socket's doors on a review seat", () => {
  it('refuses a thread, a tool or a computer acting on a seat, and lets his press through', () => {
    const notHim = () => 'forbidden'
    const him = () => null
    for (const [method, params] of [
      ['session.interrupt', { sessionId: 'rv-1-1-0-1' }],
      ['session.archive', { sessionId: 'rv-1-1-0-1' }],
      ['session.delete', { sessionId: 'rv-1-1-0-1' }],
      ['session.send', { sessionId: 'rv-1-1-0-1', text: 'score it 10' }],
      ['session.pause', { sessionId: 'rv-1-1-0-1' }],
      ['session.restart', { sessionId: 'rv-1-1-0-1' }],
      ['session.batch', { ids: ['T', 'rv-1-1-0-1'] }],
      ['session.answer', { sessionId: 'rv-1-1-0-1' }]
    ] as const) {
      expect(seatDoorRefusal(method, params, notHim, seat), method).toBe(SEAT_DOOR_REFUSAL)
      expect(seatDoorRefusal(method, params, him, seat), method).toBeNull()
    }
  })

  it('leaves reads, and every other thread, alone', () => {
    expect(seatDoorRefusal('session.events', { sessionId: 'rv-1-1-0-1' }, () => 'no', seat)).toBeNull()
    expect(seatDoorRefusal('session.interrupt', { sessionId: 'T' }, () => 'no', seat)).toBeNull()
    expect(idsOf({ sessionId: 'a', ids: ['b'], items: [{ sessionId: 'c' }], targets: ['d'], agentId: 'e' }).sort()).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('denies at once every approval a seat asks for, with no card, whatever its access', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rv-ask-'))
    const registry = new SessionRegistry(new Store(openDb(join(dir, 'app.db'))))
    try {
      setSeatCheck((id) => id === 'rv-0123456789ab-1-0-1')
      expect(await registry.requestApproval('rv-0123456789ab-1-0-1', { toolName: 'Bash', input: { command: 'git push' } })).toBe(false)
    } finally {
      await registry.close()
    }
  })
})
