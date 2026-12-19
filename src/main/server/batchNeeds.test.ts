import { describe, expect, it } from 'vitest'
import { NEEDS_YOU_OPEN_MAX, type NeedsYou } from '@shared/contract-batch'
import type { SessionMeta } from '@shared/events'
import { Batches, PLAN_NEED_ID } from './batch'

const meta = (id: string, patch: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, parentId: null, archived: false, createdAt: 1, status: 'idle', title: `T ${id}`, projectId: 'p1', threadType: 'implementation', ...patch }) as SessionMeta

function world() {
  let now = 1_000_000
  const settings = new Map<string, string>()
  const sessions = new Map<string, SessionMeta>([
    ['m', meta('m', { isMaster: true, status: 'watching' })],
    ['c', meta('c', { masterId: 'm' })]
  ])
  const told: { masterId: string; item: NeedsYou }[] = []
  const b = new Batches({
    registry: {
      batchChildren: (masterId) => [...sessions.values()].filter((s) => s.masterId === masterId),
      get: (id) => sessions.get(id) ?? null,
      getProject: () => ({ id: 'p1', cwd: '/tmp' }) as never,
      append: () => {}
    },
    store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => void (v === null ? settings.delete(k) : settings.set(k, v)) },
    needsYou: (masterId, item) => told.push({ masterId, item }),
    now: () => now
  })
  return { b, sessions, told, settings, tick: (ms: number) => (now += ms), master: () => sessions.get('m')! }
}

describe('needs_you', () => {
  it('raises an item onto the batch state with one notice, and clears it by id', () => {
    const w = world()
    const answer = w.b.needsYouTool(w.master(), { title: '  Type the code 4821\non the sign-in page ', detail: 'Microsoft, his phone' })
    const id = w.b.get('m').needs![0].id
    expect(answer).toContain(`raised ${id}`)
    expect(w.b.get('m').needs).toEqual([{ id, title: 'Type the code 4821 on the sign-in page', detail: 'Microsoft, his phone', at: 1_000_000 }])
    expect(w.told).toEqual([{ masterId: 'm', item: w.b.get('m').needs![0] }])
    expect(w.b.needsYouTool(w.master(), {})).toBe(`${id}: Type the code 4821 on the sign-in page`)
    expect(w.b.needsYouTool(w.master(), { clear: id })).toBe(`cleared ${id}`)
    expect(w.b.get('m').needs).toEqual([])
    expect(w.b.needsYouTool(w.master(), { clear: id })).toBe(`no open item ${id}`)
  })

  it('shows the host\'s one need for a run plan: not one of the master\'s five, not the master\'s to clear, ended by the host', () => {
    const w = world()
    for (let i = 0; i < NEEDS_YOU_OPEN_MAX - 1; i++) w.b.needsYouTool(w.master(), { title: `Press ${i}` })
    w.b.planNeed('m', { title: 'Look at the run plan: a thread could not start', detail: 'no provider serves model "gone"' })
    expect(w.b.get('m').needs!.find((n) => n.id === PLAN_NEED_ID)).toMatchObject({ title: 'Look at the run plan: a thread could not start', detail: 'no provider serves model "gone"' })
    expect(w.told.filter((t) => t.item.id === PLAN_NEED_ID)).toHaveLength(1)
    // The master still has its fifth, and cannot hide the host's.
    expect(w.b.needsYouTool(w.master(), { title: 'A fifth of its own' })).toMatch(/^raised/)
    expect(w.b.needsYouTool(w.master(), { clear: PLAN_NEED_ID })).toMatch(/^refused: that item is the host's/)
    // A count that moves redraws the item and rings nothing; the same words change nothing.
    w.b.planNeed('m', { title: 'Look at the run plan: 2 threads could not start', detail: 'x' })
    w.b.planNeed('m', { title: 'Look at the run plan: 2 threads could not start', detail: 'x' })
    expect(w.b.get('m').needs!.filter((n) => n.id === PLAN_NEED_ID).map((n) => n.title)).toEqual(['Look at the run plan: 2 threads could not start'])
    expect(w.told.filter((t) => t.item.id === PLAN_NEED_ID)).toHaveLength(1)
    w.b.planNeed('m', null)
    expect(w.b.get('m').needs!.some((n) => n.id === PLAN_NEED_ID)).toBe(false)
    // A thread that is no master gets none.
    w.b.planNeed('c', { title: 'x' })
    expect(w.b.get('c').needs ?? []).toEqual([])
  })

  it('holds five open at most, and an expired item leaves on its own', () => {
    const w = world()
    w.b.needsYouTool(w.master(), { title: 'Code', expiresInMinutes: 1 })
    for (let i = 1; i < NEEDS_YOU_OPEN_MAX; i++) {
      w.tick(1)
      w.b.needsYouTool(w.master(), { title: `Press ${i}` })
    }
    w.tick(1)
    expect(w.b.needsYouTool(w.master(), { title: 'One more' })).toMatch(/^refused: 5 items are open/)
    expect(w.told).toHaveLength(NEEDS_YOU_OPEN_MAX)
    w.tick(60_000)
    expect(w.b.get('m').needs!.map((n) => n.title)).toEqual(['Press 1', 'Press 2', 'Press 3', 'Press 4'])
    expect(w.b.needsYouTool(w.master(), { title: 'One more' })).toMatch(/^raised/)
  })

  it('survives a restart in the batch row, and is refused for a thread that is no master', () => {
    const w = world()
    w.b.needsYouTool(w.master(), { title: 'Press Publish' })
    const again = new Batches({
      registry: { batchChildren: () => [], get: (id) => w.sessions.get(id) ?? null, getProject: () => null, append: () => {} },
      store: { getSetting: (k) => w.settings.get(k) ?? null, setSetting: () => {} }
    })
    expect(again.get('m').needs!.map((n) => n.title)).toEqual(['Press Publish'])
    expect(w.b.needsYouTool(w.sessions.get('c')!, { title: 'x' })).toMatch(/^refused: needs_you is for a master thread/)
  })

  it('batch.clearNeed: he clears an item himself, and an id that is not open changes nothing', () => {
    const w = world()
    w.b.needsYouTool(w.master(), { title: 'Press Publish' })
    w.tick(1)
    w.b.needsYouTool(w.master(), { title: 'Type the code' })
    const [first, second] = w.b.get('m').needs!
    expect(w.b.clearNeed('m', first.id).needs).toEqual([second])
    expect(w.b.clearNeed('m', 'nope').needs).toEqual([second])
    expect(w.b.needsYouTool(w.master(), {})).toBe(`${second.id}: Type the code`)
  })

  it('refuses a title over 60 or a detail over 80, with the limit, and never cuts one', () => {
    const w = world()
    expect(w.b.needsYouTool(w.master(), { title: 'x'.repeat(61) })).toBe('refused: the title is 61 characters; at most 60, starting with what he must do')
    expect(w.b.needsYouTool(w.master(), { title: 'Press Publish', detail: 'y'.repeat(81) })).toBe('refused: the detail is 81 characters; at most 80')
    expect(w.b.get('m').needs).toEqual([])
    expect(w.b.needsYouTool(w.master(), { title: 'x'.repeat(60), detail: 'y'.repeat(80) })).toMatch(/^raised/)
  })
})

describe('peek', () => {
  it('reads a stored batch without loading it into the engine: the stall watch has nothing more to look at', () => {
    const w = world()
    w.b.needsYouTool(w.master(), { title: 'Press Publish' })
    // a fresh engine on the same store, as after a restart: the row is on disk and not yet held
    const told: string[] = []
    const reads: string[] = []
    const again = new Batches({
      registry: {
        // reading a batch's threads decorates them, and decorating a watching master loads its batch: peek reads none
        batchChildren: () => (reads.push('batchChildren'), [...w.sessions.values()].filter((s) => s.masterId === 'm')),
        get: (id) => (reads.push('get'), w.sessions.get(id) ?? null),
        getProject: () => null,
        append: () => {},
        lastActivityAt: () => 1,
        deliver: (_id: string, text: string) => void told.push(text)
      } as never,
      store: { getSetting: (k) => w.settings.get(k) ?? null, setSetting: () => {} },
      now: () => 10 * 3_600_000
    })
    const held = (): number => (again as unknown as { rows: Map<string, unknown> }).rows.size
    const peeked = again.peek('m')
    expect(peeked.needs!.map((n) => n.title)).toEqual(['Press Publish'])
    expect(peeked.steps.length).toBeGreaterThan(0)
    // what landed and when the batch finished ride along, as stored
    expect(peeked).toMatchObject({ landed: [], landedCount: 0, finishedAt: null, blocked: null })
    expect(held()).toBe(0)
    expect(reads).toEqual([])
    expect(again.checkStalls()).toEqual([])
    // the ordinary read is what loads it
    again.get('m')
    expect(held()).toBe(1)
  })
})

it('names open items and ages at each wake without losing timeline news', () => {
  const w = world()
  w.b.needsYouTool(w.master(), { title: 'Publish' })
  w.tick(180_000)
  let heard = false
  const first = w.b.needNews('m', { text: 'News', heard: () => { heard = true } })!
  expect(first.text).toMatch(/News\nNeeds you: check each.*Publish.*3m/)
  first.heard()
  expect(heard).toBe(true)
  expect(w.b.needNews('m')?.text).toContain('Publish')
  w.b.clearNeed('m', w.b.get('m').needs![0].id)
  expect(w.b.needNews('m')).toBeNull()
})

it('drops the failure blocker on both reads when its child landed, and allows new needs after finish', () => {
  const w = world()
  w.b.needsYouTool(w.master(), { title: 'Old' })
  const row = JSON.parse(w.settings.get('batch:m')!)
  row.landed = ['c']
  row.landedAt = { c: 1_000_000 }
  row.blockedAt = 999_999
  row.blocked = { sessionId: 'c', why: 'failed' }
  row.finishedAt = 1_000_001
  w.settings.set('batch:m', JSON.stringify(row))
  const again = new Batches({
    registry: { batchChildren: () => [w.sessions.get('c')!], get: (id) => w.sessions.get(id) ?? null, getProject: () => null, append: () => {} },
    store: { getSetting: (k) => w.settings.get(k) ?? null, setSetting: () => {} },
    now: () => 1_000_002
  })
  expect(again.peek('m')).toMatchObject({ blocked: null, needs: [], landedAt: { c: 1_000_000 } })
  row.blockedAt = 1_000_002
  w.settings.set('batch:m', JSON.stringify(row))
  expect(again.peek('m').blocked).toEqual(row.blocked)
  row.blockedAt = 999_999
  w.settings.set('batch:m', JSON.stringify(row))
  expect(again.get('m')).toMatchObject({ blocked: null, needs: [] })
  expect(again.needsYouTool(w.master(), { title: 'New' })).toMatch(/^raised/)
  expect(again.peek('m').needs?.map((n) => n.title)).toEqual(['New'])
})
