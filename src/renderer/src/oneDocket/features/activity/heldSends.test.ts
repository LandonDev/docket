import { describe, expect, it } from 'vitest'
import type { HostItem } from '../../../work/outbox/store'
import type { ActivityRow, ActivitySnapshot } from './activity'
import { sendId, withHeldSends, type Lineage } from './heldSends'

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

/** An archived writer has no row: the window knows only the threads above it and what he cleared on it. */
const lineage = (above: Record<string, string[]>, cleared: Record<string, string[]> = {}): Lineage => ({
  above: (id) => above[id] ?? [],
  cleared: (id) => cleared[id]
})
const box = (id: string) => JSON.stringify(['box', id])

describe('withHeldSends for a writer with no row', () => {
  it('says an archived agent\'s send on the nearest thread above it that has a row, and on that thread\'s parents', () => {
    const sent = item({ sessionId: 'gone' })
    const rows = [row('chat'), row('kid', 'chat'), row('other')]
    const { activity, held } = withHeldSends(snapshot(...rows), undefined, [sent], lineage({ gone: ['kid', 'chat'] }))
    expect(activity.rows.map((r) => r.heldNeed)).toEqual(['1 mail to send', '1 mail to send', undefined])
    expect(activity.rows[1]).toMatchObject({ needsYou: true, actionPending: true })
    expect(['chat', 'kid', 'gone', 'other'].map((id) => held.get(box(id)))).toEqual([1, 1, undefined, undefined])
  })

  it('passes over a thread above it that has no row either', () => {
    const { activity } = withHeldSends(snapshot(row('chat'), row('other')), undefined, [item({ sessionId: 'gone' })], lineage({ gone: ['mid', 'chat'] }))
    expect(activity.rows.map((r) => r.heldNeed)).toEqual(['1 mail to send', undefined])
  })

  it('writes its clear on the writer\'s own record, never on the row that says it', () => {
    const [mine, theirs] = [item({}), item({ sessionId: 'gone' })]
    const { activity } = withHeldSends(snapshot(row('chat')), undefined, [mine, theirs], lineage({ gone: ['chat'] }))
    expect(activity.rows[0]!.heldNeed).toBe('2 mails to send')
    expect(activity.rows[0]!.clear).toEqual([
      { ref: { host: 'box', sessionId: 'chat' }, sends: [sendId(mine)] },
      { ref: { host: 'box', sessionId: 'gone' }, sends: [sendId(theirs)] }
    ])
  })

  it('leaves out a send he cleared on the archived writer, and shows its next one', () => {
    const [old, next] = [item({ sessionId: 'gone' }), item({ sessionId: 'gone' })]
    const known = lineage({ gone: ['chat'] }, { gone: [sendId(old)] })
    const quiet = withHeldSends(snapshot(row('chat')), undefined, [old], known)
    expect(quiet.activity.rows[0]).toEqual(row('chat'))
    expect(quiet.held.size).toBe(0)
    const { activity } = withHeldSends(snapshot(row('chat')), undefined, [old, next], known)
    expect(activity.rows[0]).toMatchObject({ heldNeed: '1 mail to send', clear: [{ ref: { host: 'box', sessionId: 'gone' }, sends: [sendId(next)] }] })
  })

  it('reads a listed writer\'s cleared sends from its row alone', () => {
    const sent = item({})
    const { activity } = withHeldSends(snapshot(row('chat')), undefined, [sent], lineage({}, { chat: [sendId(sent)] }))
    expect(activity.rows[0]!.heldNeed).toBe('1 mail to send')
  })

  it('marks no row for a writer with no listed thread above it: its send stays in the Outbox alone', () => {
    const rows = [row('chat'), row('other')]
    const { activity, held } = withHeldSends(snapshot(...rows), undefined, [item({ sessionId: 'gone' })], lineage({ gone: ['left'] }))
    expect(activity.rows).toEqual(rows)
    expect(rows.map((r) => held.get(box(r.ref.sessionId)))).toEqual([undefined, undefined])
  })

  it('short-circuits empty waiting lists and memoizes repeated calls with the default lineage', () => {
    const snap = snapshot(row('chat'), row('other'))
    const empty = withHeldSends(snap, undefined, [])
    expect(empty.activity).toBe(snap)
    expect(empty.held.size).toBe(0)

    const waiting = [item({ sessionId: 'chat' })]
    const first = withHeldSends(snap, undefined, waiting)
    const second = withHeldSends(snap, undefined, waiting)
    expect(second).toBe(first)
    expect(first.activity.rows[0]!.heldNeed).toBe('1 mail to send')

    // Non-actionable waiting items also return the original snapshot untouched.
    const silent = [item({ sessionId: 'chat', state: 'sent' })]
    const quiet = withHeldSends(snap, undefined, silent)
    expect(quiet.activity).toBe(snap)
    expect(quiet.held.size).toBe(0)
  })

  it('indexes ancestors even when other hosts hold duplicate sessionIds or a sector misses', () => {
    const dupA = { ...row('dup'), ref: { host: 'mac-a', sessionId: 'dup' } }
    const dupB = { ...row('dup'), ref: { host: 'mac-b', sessionId: 'dup' } }
    const ancestor = row('chat')
    const sent = item({ environmentId: 'box', sessionId: 'dup' })
    const { activity, held } = withHeldSends(
      snapshot(dupA, dupB, ancestor),
      undefined,
      [sent],
      lineage({ dup: ['chat'] })
    )
    expect(activity.rows[2]!.heldNeed).toBe('1 mail to send')
    expect(held.get(box('chat'))).toBe(1)

    // Sector mismatch: active row has no sector match, waiting item names sector 'alpha' -> resolves ancestor.
    const sectorSent = item({ environmentId: 'box', sessionId: 'dup', sector: 'alpha' })
    const sectorRes = withHeldSends(
      snapshot(dupA, ancestor),
      undefined,
      [sectorSent],
      lineage({ dup: ['chat'] })
    )
    expect(sectorRes.activity.rows[1]!.heldNeed).toBe('1 mail to send')
    expect(sectorRes.held.get(box('chat'))).toBe(1)
  })
})
