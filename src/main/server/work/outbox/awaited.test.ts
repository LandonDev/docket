import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { OutboxItem } from '@shared/contract-work-outbox'
import type { SessionMeta } from '@shared/events'
import { openDb } from '../../db'
import { outboxWaits } from './awaited'
import { cast, makeRig, type Rig } from './rig'

/** Which threads the automatic archive leaves for what the Outbox holds of theirs (cold.ts `sweepArchive`). */

let rig: Rig
beforeEach(async () => {
  rig = await makeRig()
  cast(rig)
})
afterEach(async () => {
  await rig.close()
})

const waits = (id = 't-work') => outboxWaits(rig.work.ctx.db, rig.work.ctx)(rig.sessions.get(id)!)
let n = 0
const hold = () => rig.host.store.insert({ workspaceId: 'ws-purdue', sessionId: 't-work', sector: 'purdue', kind: 'teams.post', origin: 'test', why: 'pillar', summary: 'Post', verb: 'Post', account: null, payload: {}, state: 'held', runKey: `k${++n}`, routineRunId: null } as never)
const listed = async (): Promise<void> => {
  rig.lifeos.fire()
  await new Promise((r) => setTimeout(r, 20))
}

describe('a thread with something in the Outbox', () => {
  it('is left while an item waits, goes on its way or is timed, and let go once it was sent, dropped or went out of date', async () => {
    await listed()
    expect(waits()).toBe(false)
    const { store } = rig.host
    const sent = hold()
    expect(waits()).toBe(true)
    expect(waits('t-code')).toBe(false)
    store.claim(sent.id, 'owner')
    expect(waits()).toBe(true)
    store.settle(sent.id, 'sent')
    expect(waits()).toBe(false)

    const dropped = hold()
    store.discard(dropped.id, 'owner')
    expect(waits()).toBe(false)

    const old = hold()
    store.stale(old.id, 'It moved on.')
    expect(waits()).toBe(false)

    const timed = hold()
    store.schedule(timed.id, 'owner', Date.now() + 3_600_000)
    expect(waits()).toBe(true)
    store.claimScheduled(timed.id, store.get(timed.id)!.scheduleGen)
    store.settle(timed.id, 'sent')
    expect(waits()).toBe(false)
  })

  it('is left while a send of it failed: he can press it again, or drop it', async () => {
    await listed()
    const { store } = rig.host
    const row = hold()
    store.claim(row.id, 'owner')
    store.settle(row.id, 'failed', { error: 'no network' })
    expect(waits()).toBe(true)
    await rig.rpc('work.outbox.discard', { ref: { at: 'host', id: row.id } })
    expect(waits()).toBe(false)
  })

  it('is left while a request of its own is open, whoever made the items', async () => {
    await listed()
    const row = rig.host.store.insert({ workspaceId: 'ws-purdue', sessionId: 't-two', sector: 'purdue', kind: 'teams.post', origin: 'test', why: 'pillar', summary: 'Post', verb: 'Post', account: null, payload: {}, state: 'held', runKey: 'two', routineRunId: null } as never)
    rig.thread('t-two', { scope: 'work', workspaceId: 'ws-purdue' } as Partial<SessionMeta>)
    const r = await rig.work.tools.call(rig.sessions.get('t-work')!, 'outbox_request', { items: [{ ref: `#${row.n}`, do: 'send' }] }, new AbortController().signal)
    expect(waits()).toBe(true)
    await rig.rpc('work.outbox.decline', { request: (r.structuredContent as { outboxRequest: { id: string } }).outboxRequest.id })
    expect(waits()).toBe(false)
    expect(waits('t-two')).toBe(true)
  })

  it("is left for a draft LifeOS holds; every thread of a job is until LifeOS has said what it holds, and none where it is signed out", async () => {
    await listed()
    rig.lifeos.draft()
    await listed()
    expect((await rig.rpc<{ items: OutboxItem[] }>('work.outbox.list')).items).toHaveLength(1)
    expect(waits()).toBe(true)
    const { lifeos } = rig.host.outbox
    rig.host.outbox.lifeos = { ...lifeos!, items: () => [], loaded: () => false }
    rig.work.ctx.lifeos.state = () => 'unreachable'
    expect([waits(), waits('t-code')]).toEqual([true, false])
    rig.work.ctx.lifeos.state = () => 'signed-out'
    expect(waits()).toBe(false)
  })

  it('reads a host whose Work never ran as holding nothing', () => {
    const db = openDb(':memory:')
    expect(outboxWaits(db, null)(rig.sessions.get('t-work')!)).toBe(false)
    db.close()
  })
})
