import { describe, expect, it } from 'vitest'
import { keyPressRefusal, NO_TOUCH_ID, TOUCH_ID_CANCELLED, touchIdReason, type KeyPresser } from '@shared/keys'
import { AskBook } from './asks'
import { GrantBook, HOUR_MS } from './grants'

describe('grants', () => {
  it('serves Once for one fill, on that thread, item and site alone', () => {
    const g = new GrantBook(() => 0)
    g.give({ threadId: 't1', itemId: 'i1', site: 'https://a.example', scope: 'once' })
    expect(g.take('t2', 'i1', 'https://a.example')).toBeNull()
    expect(g.take('t1', 'i2', 'https://a.example')).toBeNull()
    expect(g.take('t1', 'i1', 'https://b.example')).toBeNull()
    expect(g.take('t1', 'i1', 'https://a.example')).not.toBeNull()
    expect(g.take('t1', 'i1', 'https://a.example')).toBeNull()
  })

  it('serves For an hour until the hour ends, and Revoke ends it sooner', () => {
    let t = 0
    const g = new GrantBook(() => t)
    const grant = g.give({ threadId: 't1', itemId: 'i1', site: 's', scope: 'hour' })
    expect(g.take('t1', 'i1', 's')).not.toBeNull()
    t = HOUR_MS - 1
    expect(g.take('t1', 'i1', 's')).not.toBeNull()
    t = HOUR_MS
    expect(g.take('t1', 'i1', 's')).toBeNull()
    t = 0
    const again = g.give({ threadId: 't1', itemId: 'i1', site: 's', scope: 'hour' })
    expect(grant.id).not.toBe(again.id)
    expect(g.revoke(again.id)).toBe(true)
    expect(g.take('t1', 'i1', 's')).toBeNull()
  })

  it('knows Always and refuses it until the card offers it', () => {
    expect(() => new GrantBook().give({ threadId: 't', itemId: 'i', site: 's', scope: 'always' })).toThrow(/Always is not offered/)
  })

  it('holds a Not now for the hour, so the same ask does not come back', () => {
    let t = 0
    const g = new GrantBook(() => t)
    g.decline('t1', 'i1', 's')
    expect(g.declinedRecently('t1', 'i1', 's')).toBe(true)
    expect(g.declinedRecently('t1', 'i1', 'other')).toBe(false)
    t = HOUR_MS
    expect(g.declinedRecently('t1', 'i1', 's')).toBe(false)
  })
})

describe('who presses the card', () => {
  const refused: KeyPresser[] = [
    { kind: 'away' },
    { kind: 'fullAccess' },
    { kind: 'thread' },
    { kind: 'master' },
    { kind: 'local' },
    { kind: 'key' },
    { kind: 'key', audience: 'mcp' },
    { kind: 'key', audience: 'client', client: 'desktop' },
    { kind: 'peer' },
    { kind: 'phone', faceId: false },
    { kind: 'window', focused: false, touchId: true },
    // a press with no Touch ID behind it: an accessibility press, a posted click, a script
    { kind: 'window', focused: true, touchId: false }
  ]

  it('is his focused window, or his phone after Face ID, and nothing else', () => {
    expect(keyPressRefusal({ kind: 'window', focused: true, touchId: true })).toBeNull()
    expect(keyPressRefusal({ kind: 'phone', faceId: true })).toBeNull()
    for (const by of refused) expect(keyPressRefusal(by), JSON.stringify(by)).toMatch(/^forbidden/)
    expect(keyPressRefusal({ kind: 'robot' } as unknown as KeyPresser)).toMatch(/^forbidden/)
  })

  it('leaves an ask waiting whoever else answers it', async () => {
    const asks = new AskBook()
    const raised = asks.raise({ threadId: 't1', threadTitle: 'T', pageId: 'p1', itemId: 'i1', itemTitle: 'I', username: 'u', site: 's' })
    if (typeof raised === 'string') throw new Error(raised)
    for (const by of refused) expect(asks.decide(raised.ask.id, 'once', by)).toMatch(/^forbidden/)
    expect(asks.pending()).toHaveLength(1)
    expect(asks.decide(raised.ask.id, 'hour', { kind: 'window', focused: true, touchId: true })).toBeNull()
    await expect(raised.done).resolves.toBe('hour')
    expect(asks.pending()).toHaveLength(0)
  })

  it('waits for Touch ID in main before Allow, takes Not now without it, and allows nothing where Touch ID cannot ask', async () => {
    const asks = new AskBook()
    const raised = asks.raise({ threadId: 't1', threadTitle: 'T', pageId: 'p1', itemId: 'i1', itemTitle: 'Fernhill Admin', username: 'u', site: 'https://admin.fernhill.example' })
    if (typeof raised === 'string') throw new Error(raised)
    const id = raised.ask.id
    let pass!: (ok: boolean) => void
    const reasons: string[] = []
    const touch = { available: () => true, prompt: (r: string) => (reasons.push(r), new Promise<boolean>((done) => (pass = done))) }
    const pending = asks.fromWindow(id, 'hour', true, touch)
    await Promise.resolve()
    // nothing is decided while Touch ID asks
    expect(asks.pending()).toHaveLength(1)
    expect(reasons).toEqual([touchIdReason('https://admin.fernhill.example', 'Fernhill Admin')])
    expect(reasons[0]).toBe('sign in to admin.fernhill.example with “Fernhill Admin”')
    pass(false)
    // cancelled: the ask stays up, and no words
    await expect(pending).resolves.toBe(TOUCH_ID_CANCELLED)
    expect(asks.pending()).toHaveLength(1)
    // no Touch ID on this Mac: no Allow at all, never a fallback to the press
    expect(await asks.fromWindow(id, 'once', true, { available: () => false, prompt: async () => true })).toBe(NO_TOUCH_ID)
    // the window not in front: refused before Touch ID is asked
    expect(await asks.fromWindow(id, 'once', false, { available: () => true, prompt: async () => true })).toMatch(/^forbidden/)
    expect(asks.pending()).toHaveLength(1)
    const yes = asks.fromWindow(id, 'once', true, touch)
    await Promise.resolve()
    pass(true)
    await expect(yes).resolves.toBeNull()
    await expect(raised.done).resolves.toBe('once')
    // the card says Signing in… until the fill ends, then how it went, then goes
    expect(asks.shown().find((x) => x.id === id)?.state).toBe('signing')
    asks.settle(id, "Couldn't sign in.")
    expect(asks.shown().find((x) => x.id === id)).toMatchObject({ state: 'failed', outcome: "Couldn't sign in." })
    asks.drop((x) => x.id === id)
    expect(asks.shown().find((x) => x.id === id)).toBeUndefined()
    // Not now asks no Touch ID
    const again = asks.raise({ ...raised.ask, itemId: 'i2' })
    if (typeof again === 'string') throw new Error(again)
    expect(await asks.fromWindow(again.ask.id, 'notNow', true, { available: () => false, prompt: async () => false })).toBeNull()
    await expect(again.done).resolves.toBe('notNow')
  })

  it('joins the same ask instead of raising it twice, holds at most eight, and ends asks whose page goes', async () => {
    const asks = new AskBook()
    const a = { threadId: 't1', threadTitle: 'T', pageId: 'p1', itemId: 'i1', itemTitle: 'I', username: 'u', site: 's' }
    const one = asks.raise(a)
    const two = asks.raise(a)
    if (typeof one === 'string' || typeof two === 'string') throw new Error('refused')
    expect(two.ask.id).toBe(one.ask.id)
    // two of one thread's asks at most, eight of all
    asks.raise({ ...a, itemId: 'x' })
    expect(asks.raise({ ...a, itemId: 'third' })).toMatch(/two of your sign-ins wait/)
    for (let i = 0; i < 6; i++) asks.raise({ ...a, threadId: `t${i + 2}`, itemId: `x${i}` })
    expect(asks.raise({ ...a, threadId: 'last', itemId: 'over' })).toMatch(/too many/)
    asks.drop((k) => k.pageId === 'p1')
    await expect(one.done).resolves.toBe('gone')
    expect(asks.pending()).toEqual([])
  })
})
