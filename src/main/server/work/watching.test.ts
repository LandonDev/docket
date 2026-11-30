import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkingPush } from '@shared/contract-work-working'
import type { SessionMeta } from '@shared/events'
import type { CanvasItem, CanvasSource } from '@shared/work/canvas'
import type { Caller } from './modules'
import { TOUCH_GAP_MS, WatchHub } from './watching'
import { WorkingKeeper } from './working'

const row = (id: string, parentId: string | null): SessionMeta => ({ id, parentId, scope: 'work' }) as SessionMeta
const sheet: CanvasSource = { at: 'lifeos', table: 'sheets', id: 'S1' }
const open: CanvasSource = { at: 'file', host: 'box', path: '/srv/work/Open.xlsx' }
const secret: CanvasSource = { at: 'file', host: 'box', path: '/private/Pay.xlsx' }
const local: Caller = { kind: 'local', caps: [] }
const remote: Caller = { kind: 'remote', caps: ['read'], keyId: 'k', audience: 'client' }

let now = 0
let keeper: WorkingKeeper
let hub: WatchHub
const pane: CanvasItem[] = []
const sessions = new Map([row('root', null), row('a', 'root'), row('b', 'root'), row('other', null), row('c', 'other')].map((r) => [r.id, r]))

beforeEach(() => {
  vi.useFakeTimers()
  now = 1_000
  pane.length = 0
  const stored = new Map<string, string | null>()
  keeper = new WorkingKeeper({
    session: (id) => sessions.get(id) ?? null,
    stored: (id) => stored.get(id) ?? null,
    store: (id, json) => void stored.set(id, json),
    version: () => 0,
    paneOf: (id) => (sessions.get(id)?.parentId ? paneRoot(id) : id),
    children: (id) => [...sessions.values()].filter((r) => r.parentId === id).map((r) => r.id),
    paneItems: () => pane,
    publish: () => {},
    enabled: () => true,
    now: () => now
  })
  hub = new WatchHub(keeper, { host: 'box', reaches: (by, path) => by.kind !== 'remote' || !path.startsWith('/private'), now: () => now })
  keeper.onTouch((t) => hub.touch(t))
})
afterEach(() => {
  hub.clear()
  vi.useRealTimers()
})
const paneRoot = (id: string): string => {
  let at = id
  while (sessions.get(at)?.parentId) at = sessions.get(at)!.parentId!
  return at
}
const socket = () => {
  const heard: WorkingPush[] = []
  const abort = new AbortController()
  return { heard, abort, send: (p: { push: string }) => void heard.push(p as WorkingPush), signal: abort.signal }
}

describe('the watch wire', () => {
  it('sends nothing to a socket that did not ask, nor for another pane', () => {
    const s = socket()
    keeper.touch('a', { kind: 'sheet', source: sheet, effect: 'write' })
    expect(s.heard).toEqual([])
    hub.set(s, local, 'other', true)
    keeper.touch('a', { kind: 'sheet', source: sheet, effect: 'write' })
    expect(s.heard).toEqual([])
  })

  it("sends each touch of the pane's subagents to its watchers, with a seq that rises", () => {
    const s = socket()
    hub.set(s, local, 'root', true)
    keeper.touch('a', { kind: 'sheet', source: sheet, effect: 'write' })
    keeper.touch('b', { kind: 'document', source: open, effect: 'read' }, { block: 2 })
    expect(s.heard.map((p) => [p.by, p.effect, p.where ?? null])).toEqual([
      ['a', 'write', null],
      ['b', 'read', { block: 2 }]
    ])
    // Seeded from the clock: a host that restarted never sends below what a window holds.
    expect(s.heard[1].seq).toBe(s.heard[0].seq + 1)
    expect(s.heard[0].seq).toBeGreaterThan(Date.now() - 60_000)
    expect(s.heard[0]).toMatchObject({ push: 'work.touch', pane: 'root', at: 1_000 })
  })

  it('answers the names of things with no item, and cuts what the fence does not admit', () => {
    keeper.touch('a', { kind: 'sheet', source: open, effect: 'write' })
    keeper.touch('b', { kind: 'sheet', source: secret, effect: 'write', title: 'Payroll' })
    keeper.touch('b', { kind: 'sheet', source: sheet, effect: 'write' })
    pane.push({ id: 'i-lifeos', kind: 'sheet', source: sheet } as CanvasItem)
    const mine = hub.set(socket(), local, 'root', true)
    expect(mine.map((n) => [n.by, n.title]).sort()).toEqual([
      ['a', 'Open.xlsx'],
      ['b', 'Payroll']
    ])
    const theirs = hub.set(socket(), remote, 'root', true)
    expect(theirs.map((n) => n.title)).toEqual(['Open.xlsx'])
  })

  it("never sends a remote socket a touch whose source its fence does not admit", () => {
    const s = socket()
    hub.set(s, remote, 'root', true)
    keeper.touch('a', { kind: 'sheet', source: secret, effect: 'write' })
    keeper.touch('a', { kind: 'sheet', source: open, effect: 'write' })
    expect(s.heard.map((p) => p.ref)).toHaveLength(1)
  })

  it('fences a read the record does not keep by its own source: a remote socket never hears one out of its reach', () => {
    const s = socket()
    hub.set(s, remote, 'root', true)
    keeper.touch('a', { kind: 'sheet', source: open, effect: 'write' })
    keeper.touch('a', { kind: 'sheet', source: secret, effect: 'read' })
    expect(keeper.thing('a', s.heard[0].ref)).not.toBeNull()
    expect(s.heard).toHaveLength(1)
    expect(s.heard[0].effect).toBe('write')
  })

  it('sends a burst at most four times a second for one item and agent, the last one always', () => {
    const s = socket()
    hub.set(s, local, 'root', true)
    for (let i = 0; i < 10; i++) keeper.touch('a', { kind: 'document', source: open, effect: 'write' }, { block: i })
    expect(s.heard.map((p) => p.where?.block)).toEqual([0])
    now += TOUCH_GAP_MS
    vi.advanceTimersByTime(TOUCH_GAP_MS)
    expect(s.heard.map((p) => p.where?.block)).toEqual([0, 9])
    vi.advanceTimersByTime(TOUCH_GAP_MS * 4)
    expect(s.heard).toHaveLength(2)
  })

  it('keeps two agents on one file apart in a burst', () => {
    const s = socket()
    hub.set(s, local, 'root', true)
    keeper.touch('a', { kind: 'sheet', source: sheet, effect: 'write' })
    keeper.touch('b', { kind: 'sheet', source: sheet, effect: 'write' })
    expect(s.heard.map((p) => p.by)).toEqual(['a', 'b'])
  })

  it('ends with its socket, on off, and when Work turns off; a reconnect asks again', () => {
    const s = socket()
    hub.set(s, local, 'root', true)
    s.abort.abort()
    expect(hub.watching('root')).toBe(0)
    keeper.touch('a', { kind: 'sheet', source: sheet, effect: 'write' })
    expect(s.heard).toEqual([])
    const again = socket()
    hub.set(again, local, 'root', true)
    hub.set(again, local, 'root', true)
    expect(hub.watching('root')).toBe(1)
    hub.set(again, local, 'root', false)
    expect(hub.watching('root')).toBe(0)
    hub.set(again, local, 'root', true)
    hub.clear()
    keeper.touch('a', { kind: 'sheet', source: sheet, effect: 'write' })
    expect(again.heard).toEqual([])
  })
})

describe('the watch queue', () => {
  it('keeps a queued write and its place apart from a later read or open of the same file, one push a gap', () => {
    const s = socket()
    hub.set(s, local, 'root', true)
    keeper.touch('a', { kind: 'document', source: open, effect: 'write' }, { block: 1 })
    keeper.touch('a', { kind: 'document', source: open, effect: 'write' }, { block: 4 })
    keeper.touch('a', { kind: 'document', source: open, effect: 'read' })
    keeper.touch('a', { kind: 'document', source: open, effect: 'open' })
    expect(s.heard).toHaveLength(1)
    now += TOUCH_GAP_MS
    vi.advanceTimersByTime(TOUCH_GAP_MS)
    expect(s.heard).toHaveLength(2)
    now += TOUCH_GAP_MS
    vi.advanceTimersByTime(TOUCH_GAP_MS)
    expect(s.heard.map((p) => [p.effect, p.where?.block ?? null])).toEqual([
      ['write', 1],
      ['write', 4],
      ['open', null]
    ])
  })

  it('holds a mixed burst of reads and writes to four a second for one item and agent, the last always sent', () => {
    const s = socket()
    hub.set(s, local, 'root', true)
    for (let i = 0; i < 40; i++) {
      keeper.touch('a', { kind: 'document', source: open, effect: i % 2 ? 'read' : 'write' }, { block: i })
      now += 25
      vi.advanceTimersByTime(25)
    }
    expect(s.heard.length).toBeLessThanOrEqual(5)
    now += TOUCH_GAP_MS * 2
    vi.advanceTimersByTime(TOUCH_GAP_MS * 2)
    const sentAt = s.heard.map((p) => p.seq)
    expect(new Set(sentAt).size).toBe(sentAt.length)
    expect(s.heard.at(-1)?.effect).toBe('read')
    expect(s.heard.some((p) => p.effect === 'write' && p.where?.block === 38)).toBe(true)
  })
})

describe('a ref gaining its item', () => {
  it('keeps its send clock across the seating, so one gap still holds one push of that file and author', () => {
    const s = socket()
    hub.set(s, local, 'root', true)
    keeper.touch('a', { kind: 'sheet', source: open, effect: 'write' })
    pane.push({ id: 'i-open', kind: 'sheet', source: open } as CanvasItem)
    keeper.touch('a', { kind: 'sheet', source: open, effect: 'write' }, { block: 2 })
    expect(s.heard.map((p) => p.item ?? null)).toEqual([null])
    now += TOUCH_GAP_MS
    vi.advanceTimersByTime(TOUCH_GAP_MS)
    expect(s.heard.map((p) => p.item ?? null)).toEqual([null, 'i-open'])
  })

  it('keeps a write still waiting under the ref, with its place, when the item appears (the window maps a ref to its item)', () => {
    const s = socket()
    hub.set(s, local, 'root', true)
    keeper.touch('a', { kind: 'sheet', source: open, effect: 'write' })
    keeper.touch('a', { kind: 'sheet', source: open, effect: 'write' }, { block: 7 })
    pane.push({ id: 'i-open', kind: 'sheet', source: open } as CanvasItem)
    keeper.touch('a', { kind: 'sheet', source: open, effect: 'read' })
    now += TOUCH_GAP_MS
    vi.advanceTimersByTime(TOUCH_GAP_MS * 3)
    now += TOUCH_GAP_MS * 3
    vi.advanceTimersByTime(TOUCH_GAP_MS * 3)
    expect(s.heard.slice(1).map((p) => [p.effect, p.item ?? null, p.where?.block ?? null])).toEqual([
      ['write', null, 7],
      ['read', 'i-open', null]
    ])
  })
})

describe('a tab closing under a burst', () => {
  it('keeps one clock and one order: a write after the close takes the queued write’s place, with no closed item named', () => {
    const s = socket()
    hub.set(s, local, 'root', true)
    pane.push({ id: 'i-open', kind: 'document', source: open } as CanvasItem)
    keeper.touch('a', { kind: 'document', source: open, effect: 'write' }, { block: 1 })
    now += 50
    keeper.touch('a', { kind: 'document', source: open, effect: 'write' }, { block: 2 })
    pane.length = 0
    now += 50
    keeper.touch('a', { kind: 'document', source: open, effect: 'write' }, { block: 3 })
    expect(s.heard.map((p) => p.where?.block)).toEqual([1])
    now += TOUCH_GAP_MS
    vi.advanceTimersByTime(TOUCH_GAP_MS)
    expect(s.heard.map((p) => [p.where?.block, p.item ?? null])).toEqual([
      [1, 'i-open'],
      [3, null]
    ])
  })
})
