import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openDb, Store } from '../db'
import { SessionRegistry } from '../sessions'
import { METHOD_CAPABILITY } from '@shared/capabilities'
import { idsOf, SEAT_DOOR_REFUSAL, SEAT_GUARDED, seatDoorRefusal } from './doors'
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

  it('guards every method that may change a session, the queue and the notes among them, from the capability table', () => {
    for (const method of ['queue.add', 'queue.update', 'queue.steer', 'queue.compactNext', 'queue.remove', 'queue.reorder', 'session.notes.set', 'session.send', 'session.interrupt', 'session.archive', 'session.create'])
      expect(SEAT_GUARDED.has(method), method).toBe(true)
    // A method added later that is not a read is guarded the day it is added; a read never is.
    for (const [method, cap] of Object.entries(METHOD_CAPABILITY) as [string, string][]) {
      if (method.startsWith('app.') || method.startsWith('mac.')) continue
      expect(SEAT_GUARDED.has(method), method).toBe(cap !== 'read')
      if (cap !== 'read') expect(seatDoorRefusal(method, { sessionId: 'rv-1-1-0-1' }, () => 'not him', seat), method).toBe(SEAT_DOOR_REFUSAL)
    }
    expect(SEAT_GUARDED.has('session.events')).toBe(false)
    // A child made under a seat would wake it with its settle.
    expect(seatDoorRefusal('session.create', { parentId: 'rv-1-1-0-1' }, () => 'no', seat)).toBe(SEAT_DOOR_REFUSAL)
  })

  it('leaves reads, and every other thread, alone', () => {
    expect(seatDoorRefusal('session.events', { sessionId: 'rv-1-1-0-1' }, () => 'no', seat)).toBeNull()
    expect(seatDoorRefusal('session.interrupt', { sessionId: 'T' }, () => 'no', seat)).toBeNull()
    expect(idsOf({ sessionId: 'a', ids: ['b'], items: [{ sessionId: 'c' }], targets: ['d'], agentId: 'e', parentId: 'f', thread: 'g' }).sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
  })

  it('keeps a seat out of a pause of its thread\'s tree and of Pause all', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rv-pause-'))
    const registry = new SessionRegistry(new Store(openDb(join(dir, 'app.db'))))
    try {
      const thread = await registry.create({ provider: 'claude', model: 'claude-opus-5-5', agentType: 'implementer', permission: 'safe', title: 'T' }, { cwd: dir })
      const reviewer = await registry.create({ id: 'rv-0123456789ab-1-0-1', provider: 'claude', model: 'claude-opus-5-5', agentType: 'reviewer', permission: 'safe', title: 'R', parentId: thread.id }, { cwd: dir })
      setSeatCheck((id) => id === reviewer.id)
      await registry.pauseRun(thread.id)
      const paused = (registry as unknown as { pauses: Map<string, number> }).pauses
      expect(paused.get(thread.id)).toBe(1)
      expect(paused.get(reviewer.id) ?? 0).toBe(0)
    } finally {
      await registry.close()
    }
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
