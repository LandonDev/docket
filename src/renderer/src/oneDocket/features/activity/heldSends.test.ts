import { describe, expect, it } from 'vitest'
import type { HostItem } from '../../../work/outbox/store'
import type { ActivityRow, ActivitySnapshot } from './activity'
import { withHeldSends } from './heldSends'

/** A row's waiting Outbox sends: what raises its Needs you, and the words that say which need it is. */

const row = (sessionId: string): ActivityRow =>
  ({ ref: { host: 'box', sessionId }, environmentId: 'box', title: sessionId, status: 'idle', updatedAt: 1, pendingChildren: [] }) as unknown as ActivityRow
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
})
