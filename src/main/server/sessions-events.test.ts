import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EventsPage } from '@shared/wire'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventRow } from '@shared/events'
import { openDb, Store, TailWalk, tailStart } from './db'
import { SessionRegistry } from './sessions'
import { eventsPage, frameJson, serveResume, sessionEvents } from './wire'
import { EventReader } from './dbWorkers'
import { RESUME_ROWS } from '@shared/wireBudgets'

/**
 * The local profile's `session.events` reads on the reader worker
 * (`registry.eventsAsync`, F33): the same page the synchronous read answers,
 * with the byte cap the renderer's head walk tolerates.
 */
let root: string
let db: ReturnType<typeof openDb>
let store: Store
let reader: EventReader
let registry: SessionRegistry
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-events-'))
  db = openDb(join(root, 'test.db'))
  reader = new EventReader(join(root, 'test.db'))
  expect(await reader.ready).toBe(true)
  store = new Store(db, { reader })
  registry = new SessionRegistry(store)
})
afterEach(async () => {
  await registry.close()
  await reader.stop()
  db.close()
  await rm(root, { recursive: true, force: true })
})

it('eventsAsync answers the page events answers: whole, a tail, a slice from afterSeq, a limited slice', async () => {
  const s = await registry.create({ cwd: root })
  for (let i = 0; i < 12; i++) {
    registry.append(s.id, { type: 'user-text', text: `q${i}` })
    registry.append(s.id, { type: 'assistant-text', text: `a${i}`, delta: false })
  }
  const same = async (opts: { afterSeq?: number; beforeSeq?: number; tail?: number; limit?: number }): Promise<void> => {
    const sync = registry.events(s.id, opts)
    const async = await registry.eventsAsync(s.id, opts)
    expect(async.map((r) => r.seq)).toEqual(sync.map((r) => r.seq))
    expect(async.map((r) => r.event)).toEqual(sync.map((r) => r.event))
  }
  await same({})
  await same({ tail: 3 })
  await same({ afterSeq: 5 })
  await same({ afterSeq: 2, limit: 4 })
  await same({ afterSeq: 0, beforeSeq: 10, limit: 100 })
  expect((await registry.eventsAsync(s.id, {})).length).toBe(24)
})

it('reads each remote window through eventsAsync, with the synchronous page’s rows and flags', async () => {
  const { id: sessionId } = await registry.create({ cwd: root })
  // These projected results fit the wire page, but together cross the reader's raw byte cap.
  for (let i = 0; i < 80; i++) {
    registry.append(sessionId, { type: 'tool-result', callId: `tool-${i}`, output: 'x'.repeat(75_000), isError: false })
  }
  for (const window of [{ tail: 300 }, { afterSeq: 1 }, { beforeSeq: 78, tail: 300 }, { beforeSeq: 78, limit: 60 }]) {
    const params = { sessionId, ...window }
    const expected = eventsPage(store, params)
    expect(expected.rows.length).toBeGreaterThan(55)
    const sync = vi.spyOn(store, 'events')
    const range = vi.spyOn(store, 'eventsRange')
    const asyncRead = vi.spyOn(store, 'eventsAsync')
    const worker = vi.spyOn(reader, 'query')
    expect(await sessionEvents(registry, params, 'remote', vi.fn())).toEqual(expected)
    expect(sync).not.toHaveBeenCalled()
    expect(range).not.toHaveBeenCalled()
    expect(asyncRead).toHaveBeenCalledOnce()
    expect(worker.mock.calls.filter(([sql]) => sql.includes('WITH RECURSIVE page')).length).toBeGreaterThan(1)
    for (const spy of [sync, range, asyncRead, worker]) spy.mockRestore()
  }
})

it.each(['rows', 'bytes'])('a remote resume that exceeds the %s budget resets to the same tail', async (budget) => {
  const { id: sessionId } = await registry.create({ cwd: root })
  registry.append(sessionId, { type: 'user-text', text: 'before the break' })
  const count = budget === 'rows' ? RESUME_ROWS + 1 : 3
  for (let i = 0; i < count; i++) {
    registry.append(sessionId, { type: 'user-text', text: budget === 'rows' ? `row ${i}` : 'x'.repeat(600_000) })
  }
  const params = { sessionId, afterSeq: 1 }
  const expected = eventsPage(store, params)
  expect(expected.reset).toBe(true)
  const asyncRead = vi.spyOn(store, 'eventsAsync')
  const sync = vi.spyOn(store, 'events')
  expect(await sessionEvents(registry, params, 'remote', vi.fn())).toEqual(expected)
  expect(asyncRead).toHaveBeenCalledOnce()
  expect(sync).not.toHaveBeenCalled()
})

it('returns each row appended during a disconnect once and in sequence order on resume', async () => {
  const { id: sessionId } = await registry.create({ cwd: root })
  registry.append(sessionId, { type: 'user-text', text: 'before the break' })
  const first = await sessionEvents(registry, { sessionId, tail: 300 }, 'remote', vi.fn()) as EventsPage
  const afterSeq = first.rows.at(-1)!.seq
  for (let i = 0; i < RESUME_ROWS; i++) registry.append(sessionId, { type: 'user-text', text: `while offline ${i}` })

  const subscribe = vi.fn()
  const next = await sessionEvents(registry, { sessionId, afterSeq, subscribe: true }, 'remote', subscribe) as EventsPage
  expect(subscribe).toHaveBeenCalledOnce()
  expect(next).toMatchObject({ reset: false, moreBefore: false, moreAfter: false, subscribed: true })
  expect(next.rows.map((r) => r.seq)).toEqual(Array.from({ length: RESUME_ROWS }, (_, i) => afterSeq + i + 1))
  expect([...first.rows, ...next.rows]).toEqual(store.events(sessionId))
})

it('a resume checks the held row and reads what follows in the same reader query', async () => {
  const { id: sessionId } = await registry.create({ cwd: root })
  for (let i = 0; i < 20; i++) registry.append(sessionId, { type: 'user-text', text: `row ${i}` })
  const held = store.events(sessionId, { afterSeq: 9, limit: 1 })[0]!
  const worker = vi.spyOn(reader, 'query')
  const page = await sessionEvents(registry, { sessionId, afterSeq: 10, afterTs: held.ts }, 'remote', vi.fn()) as EventsPage
  expect(page).toEqual(eventsPage(store, { sessionId, afterSeq: 10, afterTs: held.ts }))
  expect(page.reset).toBe(false)
  expect(page.rows.map((r) => r.seq)).toEqual(Array.from({ length: 10 }, (_, i) => 11 + i))
  // The held row and the page come in the first query; the second finds the log's end.
  expect(worker).toHaveBeenCalledTimes(2)
  expect(worker.mock.calls[0][1][1]).toBe(10)
  const other = await sessionEvents(registry, { sessionId, afterSeq: 10, afterTs: held.ts + 5000 }, 'remote', vi.fn()) as EventsPage
  expect(other.reset).toBe(true)
  worker.mockRestore()
})

it('a tail walks back over a stretch sized to its budget, not the whole scan cap', async () => {
  const { id: sessionId } = await registry.create({ cwd: root })
  for (let i = 0; i < 3000; i++) registry.append(sessionId, { type: 'user-text', text: `row ${i}` })
  const worker = vi.spyOn(reader, 'query')
  const rows = await registry.eventsAsync(sessionId, { tail: 300 })
  expect(rows.map((r) => r.seq)).toEqual(store.events(sessionId, { tail: 300 }).map((r) => r.seq))
  expect(rows[0].seq).toBe(2701)
  const scans = worker.mock.calls.filter(([sql]) => sql.includes('json_extract'))
  expect(scans.map(([, params]) => params.at(-1))).toEqual([1200])
  worker.mockRestore()
})

it('a walk over stretches finds the start one scan of everything finds', () => {
  // A streamed message's pieces share one block: 40 blocks of 30 rows, newest first.
  const scan = Array.from({ length: 1200 }, (_, i) => {
    const seq = 1200 - i
    return { seq, type: 'assistant-text', callId: null, msgId: `m${Math.floor((seq - 1) / 30)}`, blockIndex: 0 }
  })
  for (const budget of [3, 10, 39]) {
    const walk = new TailWalk(budget)
    let start: number | undefined
    for (let at = 0; start === undefined && at < scan.length; at += budget * 4) start = walk.take(scan.slice(at, at + budget * 4))
    expect(start).toBe(tailStart(scan, budget))
  }
})

describe('session.events refuses an id this host does not show', () => {
  const ask = (sessionId: string, profile: 'local' | 'remote', subscribe = vi.fn()) =>
    sessionEvents(registry, { sessionId, afterSeq: 0, tail: 300, subscribe: true }, profile, subscribe)

  it('answers a known thread on both profiles, subscribing first', async () => {
    const s = await registry.create({ cwd: root })
    registry.append(s.id, { type: 'user-text', text: 'hi' })
    const subscribe = vi.fn()
    expect(((await ask(s.id, 'local', subscribe)) as EventRow[]).map((r) => r.event.type)).toContain('user-text')
    const page = (await ask(s.id, 'remote', subscribe)) as EventsPage
    expect(page.subscribed).toBe(true)
    expect(page.rows.length).toBeGreaterThan(0)
    expect(subscribe).toHaveBeenCalledTimes(2)
  })

  it('refuses an id it never had, on both profiles, without subscribing', async () => {
    const subscribe = vi.fn()
    await expect(ask('nope', 'local', subscribe)).rejects.toThrow('unknown session: nope')
    await expect(ask('nope', 'remote', subscribe)).rejects.toThrow('unknown session: nope')
    expect(subscribe).not.toHaveBeenCalled()
  })

  it('refuses a deleted thread, a move tombstone and a landing still hidden', async () => {
    const gone = await registry.create({ cwd: root })
    registry.append(gone.id, { type: 'user-text', text: 'x' })
    await registry.delete(gone.id)
    await expect(ask(gone.id, 'local')).rejects.toThrow(`unknown session: ${gone.id}`)

    const moved = await registry.create({ cwd: root })
    const landing = await registry.create({ cwd: root })
    for (const id of [moved.id, landing.id]) registry.append(id, { type: 'user-text', text: 'x' })
    db.prepare(`UPDATE sessions SET moved_to = 'env_box' WHERE id = ?`).run(moved.id)
    db.prepare(`UPDATE sessions SET moving_from = 'env_mac', move_id = 'm1' WHERE id = ?`).run(landing.id)
    store.forgetSessions([moved.id, landing.id])
    await expect(ask(moved.id, 'remote')).rejects.toThrow('unknown session')
    await expect(ask(landing.id, 'local')).rejects.toThrow('unknown session')
  })
})

describe('serveResume: the page a connect URL asked for, pushed after the hello', () => {
  type Sent = { kind: 'push'; push: unknown } | { kind: 'row'; seq: number } | { kind: 'subscribe' }
  const io = (opts: { refused?: string | null; open?: () => boolean; during?: () => void } = {}) => {
    const sent: Sent[] = []
    let holds = 0
    return {
      sent,
      holds: () => holds,
      io: {
        host: registry,
        refusal: async () => opts.refused ?? null,
        hold: (sessionId: string) => {
          holds++
          const rows: EventRow[] = []
          const off = registry.subscribe(sessionId, (row) => rows.push(row))
          opts.during?.()
          return () => {
            off()
            return rows
          }
        },
        open: opts.open ?? (() => true),
        send: (push: unknown) => sent.push({ kind: 'push', push }),
        emit: (row: EventRow) => sent.push({ kind: 'row', seq: row.seq }),
        subscribe: () => sent.push({ kind: 'subscribe' })
      }
    }
  }

  it('sends the page, then the rows appended during its read, then subscribes', async () => {
    const { id: sessionId } = await registry.create({ cwd: root })
    for (let i = 0; i < 4; i++) registry.append(sessionId, { type: 'user-text', text: `row ${i}` })
    const late = () => registry.append(sessionId, { type: 'user-text', text: 'during the read' })
    const { io: given, sent } = io({ during: late })
    await serveResume({ sessionId, afterSeq: 2 }, given)
    const first = sent[0] as { kind: 'push'; push: { push: string; page: EventsPage } }
    expect(first.push.push).toBe('resume')
    expect(first.push.page.subscribed).toBe(true)
    const pageSeqs = first.push.page.rows.map((r) => r.seq)
    expect(pageSeqs[0]).toBe(3)
    // The row appended during the read is in the page and not sent again; one appended after the read comes behind it.
    expect(pageSeqs).toEqual([3, 4, 5])
    expect(sent.filter((s) => s.kind === 'row')).toEqual([])
    expect(sent.at(-1)).toEqual({ kind: 'subscribe' })
  })

  it('a refusal or an unknown thread sends the refusal and subscribes to nothing', async () => {
    const { id: sessionId } = await registry.create({ cwd: root })
    const refused = io({ refused: 'no read' })
    await serveResume({ sessionId, afterSeq: 0 }, refused.io)
    expect(refused.sent).toEqual([{ kind: 'push', push: { push: 'resume', sessionId, refused: 'no read' } }])
    expect(refused.holds()).toBe(0)
    const unknown = io()
    await serveResume({ sessionId: 'nope', afterSeq: 1 }, unknown.io)
    expect(unknown.sent).toHaveLength(1)
    expect(unknown.sent[0]).toMatchObject({ kind: 'push', push: { push: 'resume', sessionId: 'nope' } })
    expect((unknown.sent[0] as { push: { refused?: string } }).push.refused).toBeTruthy()
  })

  it('a socket closed during the read gets nothing', async () => {
    const { id: sessionId } = await registry.create({ cwd: root })
    registry.append(sessionId, { type: 'user-text', text: 'row' })
    let open = true
    const closed = io({ open: () => open, during: () => (open = false) })
    await serveResume({ sessionId, afterSeq: 0 }, closed.io)
    expect(closed.sent).toEqual([])
  })

  it('frameJson writes the push as JSON.stringify would', async () => {
    const { id: sessionId } = await registry.create({ cwd: root })
    registry.append(sessionId, { type: 'user-text', text: 'row' })
    const page = (await sessionEvents(registry, { sessionId, afterSeq: 0, subscribe: true }, 'remote', vi.fn())) as EventsPage
    const push = { push: 'resume' as const, sessionId, page }
    expect(JSON.parse(frameJson(push))).toEqual(JSON.parse(JSON.stringify(push)))
    const bare = { push: 'resume' as const, sessionId, page: { rows: [] } as unknown as EventsPage }
    expect(JSON.parse(frameJson(bare))).toEqual({ push: 'resume', sessionId, page: { rows: [] } })
    expect(JSON.parse(frameJson({ push: 'resume', sessionId, refused: 'x' }))).toEqual({ push: 'resume', sessionId, refused: 'x' })
  })
})

it('serveResume sends a row appended after the read behind the page, before it subscribes', async () => {
  const { id: sessionId } = await registry.create({ cwd: root })
  for (let i = 0; i < 3; i++) registry.append(sessionId, { type: 'user-text', text: `row ${i}` })
  const sent: string[] = []
  let off: () => void = () => {}
  const rows: EventRow[] = []
  // The host appends a row once the read is done, before the page goes out.
  const host = {
    knows: (id: string) => registry.knows(id),
    eventsAsync: (async (id: string, opts: never) => {
      const page = await registry.eventsAsync(id, opts)
      registry.append(sessionId, { type: 'user-text', text: 'after the read' })
      return page
    }) as typeof registry.eventsAsync
  }
  await serveResume({ sessionId, afterSeq: 1 }, {
    host,
    refusal: async () => null,
    hold: (id) => {
      off = registry.subscribe(id, (row) => rows.push(row))
      return () => (off(), rows)
    },
    open: () => true,
    send: (push) => sent.push(`page ${(push as { page: EventsPage }).page.rows.map((r) => r.seq).join(',')}`),
    emit: (row) => sent.push(`row ${row.seq}`),
    subscribe: () => sent.push('subscribe')
  })
  expect(sent).toEqual(['page 2,3', 'row 4', 'subscribe'])
})
