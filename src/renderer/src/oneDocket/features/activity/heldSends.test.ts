import { describe, expect, it } from 'vitest'
import type { HostItem } from '../../../work/outbox/store'
import type { ActivityRow, ActivitySnapshot } from './activity'
import { sendId, withHeldSends } from './heldSends'

/** A row's waiting Outbox sends: what raises its Needs you, and the words that say which need it is. */

const row = (sessionId: string, parent?: string): ActivityRow =>
  ({ ref: { host: 'box', sessionId }, parent: parent ? { host: 'box', sessionId: parent } : null, environmentId: 'box', title: sessionId, status: 'idle', updatedAt: 1, pendingChildren: [] }) as unknown as ActivityRow
const snapshot = (...rows: ActivityRow[]): ActivitySnapshot => ({ version: 1, revision: 1, hosts: [], rows })
let made = 0
const item = (over: Partial<HostItem>): HostItem =>
  ({ ref: { at: 'host', id: `h${++made}` }, sessionId: 'chat', kind: 'mail.send', state: 'held', environmentId: 'box', dismissedAt: null, ...over }) as HostItem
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

  it('names each send for Clear on the thread that wrote it, on every row that counts it', () => {
    const [mine, theirs] = [item({}), item({ sessionId: 'kid' })]
    const { activity } = marked([mine, theirs], row('chat'), row('kid', 'chat'))
    expect(activity.rows[0]!.clear).toEqual([
      { ref: { host: 'box', sessionId: 'chat' }, sends: [sendId(mine)] },
      { ref: { host: 'box', sessionId: 'kid' }, sends: [sendId(theirs)] }
    ])
    expect(activity.rows[1]!.clear).toEqual([{ ref: { host: 'box', sessionId: 'kid' }, sends: [sendId(theirs)] }])
  })

  it('leaves a send he cleared off its row and its count, and shows the next one', () => {
    const [old, next] = [item({}), item({})]
    const cleared = { ...row('chat'), clearedSends: [sendId(old)] }
    const quiet = marked([old], cleared)
    expect(quiet.activity.rows[0]).toEqual(cleared)
    expect(quiet.held.size).toBe(0)
    const { activity, held } = marked([old, next], cleared)
    expect(activity.rows[0]).toMatchObject({ needsYou: true, heldNeed: '1 mail to send', clear: [{ sends: [sendId(next)] }] })
    expect([...held.values()]).toEqual([1])
  })

  it("keeps a cleared agent's send off the threads above it", () => {
    const sent = item({ sessionId: 'kid' })
    const { activity, held } = marked([sent], row('chat'), { ...row('kid', 'chat'), clearedSends: [sendId(sent)] })
    expect(activity.rows.map((r) => r.needsYou)).toEqual([undefined, undefined])
    expect(held.size).toBe(0)
  })
})
