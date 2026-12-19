import { describe, expect, it } from 'vitest'
import type { HostItem } from '../../../work/outbox/store'
import type { ActivityRow, ActivitySnapshot } from './activity'
import { withHeldSends } from './heldSends'

/** A row's waiting Outbox sends: what raises its Needs you, and the words that say which need it is. */

const row = (sessionId: string, parent?: string): ActivityRow =>
  ({ ref: { host: 'box', sessionId }, parent: parent ? { host: 'box', sessionId: parent } : null, environmentId: 'box', title: sessionId, status: 'idle', updatedAt: 1, pendingChildren: [] }) as unknown as ActivityRow
const snapshot = (...rows: ActivityRow[]): ActivitySnapshot => ({ version: 1, revision: 1, hosts: [], rows })
const item = (over: Partial<HostItem>): HostItem => ({ sessionId: 'chat', kind: 'mail.send', state: 'held', environmentId: 'box', dismissedAt: null, ...over }) as HostItem
const marked = (waiting: HostItem[], ...rows: ActivityRow[]) => withHeldSends(snapshot(...rows), undefined, waiting)

describe('withHeldSends', () => {
  it('names what a plain thread holds for his press, counted by kind', () => {
    const { activity, held } = marked([item({}), item({})], row('chat'), row('other'))
    expect(activity.rows[0]).toMatchObject({ needsYou: true, actionPending: true, heldNeed: '2 mails to send' })
    expect(activity.rows[1]).toEqual(row('other'))
    expect(held.get('box:chat') ?? [...held.values()][0]).toBe(2)
  })

  it('says items when the kinds differ, and a failed send before anything held', () => {
    expect(marked([item({}), item({ kind: 'file.act' })], row('chat')).activity.rows[0]!.heldNeed).toBe('2 items to approve')
    expect(marked([item({}), item({ state: 'failed' })], row('chat')).activity.rows[0]!.heldNeed).toBe("Couldn't send")
  })

  it('leaves a row alone once nothing of its own waits on him: scheduled, sending, or out of date and dismissed', () => {
    const quiet = [item({ scheduledFor: 5 }), item({ state: 'sending' as HostItem['state'] }), item({ state: 'stale', dismissedAt: 3 })]
    const { activity, held } = marked(quiet, row('chat'))
    expect(activity.rows[0]).toEqual(row('chat'))
    expect(held.size).toBe(0)
  })

  it('keeps an out-of-date item he has not dismissed, and the last one sent ends the need', () => {
    expect(marked([item({ state: 'stale' })], row('chat')).activity.rows[0]).toMatchObject({ needsYou: true, heldNeed: '1 mail to send' })
    expect(marked([], row('chat')).activity.rows[0]!.needsYou).toBeUndefined()
  })

  it("counts an agent's send for every thread above it, so the row he opens says it", () => {
    const waiting = [item({ sessionId: 'kid' }), item({ sessionId: 'grandkid', kind: 'file.act' }), item({})]
    const { activity, held } = marked(waiting, row('chat'), row('kid', 'chat'), row('grandkid', 'kid'), row('other'))
    const [root, kid, grandkid, other] = activity.rows
    expect(root).toMatchObject({ needsYou: true, actionPending: true, heldNeed: '3 items to approve' })
    expect(kid).toMatchObject({ needsYou: true, heldNeed: '2 items to approve' })
    expect(grandkid).toMatchObject({ needsYou: true, heldNeed: '1 file change to approve' })
    expect(other).toEqual(row('other'))
    expect(['chat', 'kid', 'grandkid', 'other'].map((id) => held.get(JSON.stringify(['box', id])))).toEqual([3, 2, 1, undefined])
  })

  it("says only the agent's send on a thread that holds none of its own, and survives a loop of parents", () => {
    const { activity } = marked([item({ sessionId: 'kid' })], row('chat'), row('kid', 'chat'))
    expect(activity.rows[0]).toMatchObject({ needsYou: true, heldNeed: '1 mail to send' })
    const loop = marked([item({ sessionId: 'a' })], row('a', 'b'), row('b', 'a'))
    expect(loop.activity.rows.map((r) => r.heldNeed)).toEqual(['1 mail to send', '1 mail to send'])
    expect([...loop.held.values()]).toEqual([1, 1])
  })

  it("leaves a thread on another computer alone, though the session id is its own: the line there shows only its own computer's Outbox", () => {
    const mac = { ...row('chat'), ref: { host: 'mac', sessionId: 'chat' }, environmentId: 'mac' } as ActivityRow
    const far = marked([item({})], mac)
    expect(far.activity.rows[0]).toEqual(mac)
    expect([...far.held]).toEqual([[JSON.stringify(['box', 'chat']), 1]])
    const both = marked([item({})], mac, row('chat'))
    expect(both.activity.rows.map((r) => r.heldNeed)).toEqual([undefined, '1 mail to send'])
  })

  it("reads an item's computer through the window's name for it", () => {
    const identity = { wireHost: (id: string) => (id === 'env-box' ? 'box' : id) } as unknown as Parameters<typeof withHeldSends>[1]
    const { activity } = withHeldSends(snapshot(row('chat')), identity, [item({ environmentId: 'env-box' })])
    expect(activity.rows[0]).toMatchObject({ needsYou: true, heldNeed: '1 mail to send' })
  })
})
