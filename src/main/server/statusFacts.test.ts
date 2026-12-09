import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BatchState } from '@shared/contract-batch'
import type { SessionMeta } from '@shared/events'
import { openDb, Store } from './db'
import type { EventReader } from './dbWorkers'
import { BOARD_TAIL_ROWS, hostBoardDigests, STATUS_RETRY_MS, type BoardPush } from './boardDigest'
import { mastersBrief } from './mastersBrief'
import { MastersWatch } from './mastersWatch'

/** The stale-status watch's facts (db.ts status_facts): kept as rows are written, filled for old threads on the
 *  reader worker alone (G R2-S1 = A R3-S3). */

/** A reader worker that answers from the same database, or is down. */
function fakeReader(db: ReturnType<typeof openDb>, up: () => boolean): EventReader {
  return {
    get available() {
      return up()
    },
    query: async (sql: string, params: unknown[]) => db.prepare(sql).all(...(params as never[]))
  } as unknown as EventReader
}

describe('status facts', () => {
  it("are kept as a thread's rows are written: its newest post and its own newest state, whole from its first row", () => {
    const store = new Store(openDb(':memory:'))
    store.appendEvent('t', { type: 'status', status: 'running' })
    const post = store.appendEvent('t', { type: 'status-update', line: 'Building the parser.' })
    // A subagent's state inside the thread's log is not the thread's.
    store.appendEvent('t', { type: 'status', status: 'idle', parentCallId: 'call-1' } as never)
    store.flushEvents()
    expect(store.statusFacts('t')).toMatchObject({ post: { line: 'Building the parser.', at: post.ts }, state: { status: 'running' }, whole: true })
    const idle = store.appendEvent('t', { type: 'status', status: 'idle' })
    store.flushEvents()
    expect(store.statusFacts('t')?.state).toEqual({ status: 'idle', at: idle.ts })
  })

  it('a post and a state still waiting for their flush are read at once, the summary mark and the times with them', () => {
    const store = new Store(openDb(':memory:'))
    // A new thread: its first row pending, nothing kept yet.
    const state = store.appendEvent('t', { type: 'status', status: 'running' })
    expect(store.statusFacts('t')).toEqual({ post: null, state: { status: 'running', at: state.ts }, whole: true })
    store.flushEvents()
    // Kept, then a summary posted this tick.
    const post = store.appendEvent('t', { type: 'status-update', line: 'Both built; the gate runs.', summary: { through: 1, count: 1 } })
    expect(store.statusFacts('t')).toEqual({ post: { line: 'Both built; the gate runs.', at: post.ts, summary: true }, state: { status: 'running', at: state.ts }, whole: true })
    store.flushEvents()
    expect(store.statusFacts('t')?.post).toEqual({ line: 'Both built; the gate runs.', at: post.ts, summary: true })
    // An old log with nothing kept is still not known while a later row waits.
    const db = openDb(':memory:')
    db.prepare(`INSERT INTO events (session_id, seq, ts, payload) VALUES ('old', 1, 1, ?)`).run(JSON.stringify({ type: 'status-update', line: 'Old.' }))
    const old = new Store(db)
    old.appendEvent('old', { type: 'status-update', line: 'New.' })
    expect(old.statusFacts('old')).toBeNull()
  })

  it('an old thread is filled from its stored rows on the reader alone: down, it answers false and keeps nothing', async () => {
    const db = openDb(':memory:')
    let up = false
    const store = new Store(db, { reader: fakeReader(db, () => up) })
    const post = store.appendEvent('old', { type: 'status-update', line: 'Two building.' })
    const state = store.appendEvent('old', { type: 'status', status: 'watching' })
    store.flushEvents()
    // Written before the facts were kept.
    db.prepare(`DELETE FROM status_facts`).run()
    expect(await store.backfillStatusFacts('old')).toBe(false)
    expect(store.statusFacts('old')).toBeNull()
    up = true
    expect(await store.backfillStatusFacts('old')).toBe(true)
    expect(store.statusFacts('old')).toEqual({ post: { line: 'Two building.', at: post.ts }, state: { status: 'watching', at: state.ts }, whole: true })
  })

  it('a fill never sets a fact older than one written since', async () => {
    const db = openDb(':memory:')
    const store = new Store(db, { reader: fakeReader(db, () => true) })
    store.appendEvent('t', { type: 'status-update', line: 'First.' })
    store.flushEvents()
    db.prepare(`DELETE FROM status_facts`).run()
    const later = store.appendEvent('t', { type: 'status-update', line: 'Second.' })
    store.flushEvents()
    expect(store.statusFacts('t')?.whole).toBe(false)
    db.prepare(`UPDATE status_facts SET post_at = post_at + 1000`).run()
    expect(await store.backfillStatusFacts('t')).toBe(true)
    expect(store.statusFacts('t')).toMatchObject({ post: { line: 'Second.', at: later.ts + 1000 }, whole: true })
  })

  it('a thread that never posted is known as none only once its rows were read', async () => {
    const db = openDb(':memory:')
    const store = new Store(db, { reader: fakeReader(db, () => true) })
    store.appendEvent('quiet', { type: 'user-text', text: 'hi' } as never)
    store.flushEvents()
    db.prepare(`DELETE FROM status_facts`).run()
    expect(store.statusFacts('quiet')).toBeNull()
    expect(await store.backfillStatusFacts('quiet')).toBe(true)
    expect(store.statusFacts('quiet')).toEqual({ post: null, state: null, whole: true })
  })

  it('a write they never saw (an older app on the same file) leaves them not whole until filled again (G R3-O1)', async () => {
    const db = openDb(':memory:')
    const store = new Store(db, { reader: fakeReader(db, () => true) })
    store.appendEvent('m', { type: 'status-update', line: 'First.' })
    store.flushEvents()
    expect(store.statusFacts('m')?.whole).toBe(true)
    // The older app posts: its row, and no fact.
    db.prepare(`INSERT INTO events (session_id, seq, ts, payload) VALUES ('m', 2, ?, ?)`).run(Date.now() + 60_000, JSON.stringify({ type: 'status-update', line: 'Second, from the older app.' }))
    const again = new Store(db, { reader: fakeReader(db, () => true) })
    // Back on this app, an ordinary row flushes before anything reads them (G R4-S1): the gap stays a gap.
    again.appendEvent('m', { type: 'status', status: 'running' })
    again.flushEvents()
    expect(again.statusFacts('m')?.whole).toBe(false)
    expect(await again.backfillStatusFacts('m')).toBe(true)
    expect(again.statusFacts('m')).toMatchObject({ post: { line: 'Second, from the older app.' }, whole: true })
  })

  it("a fault while keeping them costs his rows nothing: the rows land, and the facts are not whole until filled (G R3-O2)", async () => {
    const db = openDb(':memory:')
    const store = new Store(db, { reader: fakeReader(db, () => true) })
    store.appendEvent('t', { type: 'status-update', line: 'First.' })
    store.flushEvents()
    db.exec(`CREATE TRIGGER no_facts BEFORE UPDATE ON status_facts BEGIN SELECT RAISE(ABORT, 'no facts'); END`)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    store.appendEvent('t', { type: 'status-update', line: 'Second.' })
    expect(store.flushEvents()).toBe(true)
    errors.mockRestore()
    db.exec(`DROP TRIGGER no_facts`)
    // One ordinary flush after the fault (G R4-S1): the facts it missed still need a fill.
    store.appendEvent('t', { type: 'status', status: 'idle' })
    store.flushEvents()
    expect(store.eventsRange('t', 0, -1).map((r) => (r.event as { line?: string }).line)).toEqual(['First.', 'Second.', undefined])
    expect(store.statusFacts('t')).toMatchObject({ post: { line: 'First.' }, whole: false })
    expect(await store.backfillStatusFacts('t')).toBe(true)
    expect(store.statusFacts('t')).toMatchObject({ post: { line: 'Second.' }, whole: true })
  })

  /** A reader that reads at once and answers only when let go: flushes made meanwhile land after what it read. */
  const heldReader = (db: ReturnType<typeof openDb>) => {
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    const reader = {
      available: true,
      query: async (sql: string, params: unknown[]) => {
        const rows = db.prepare(sql).all(...(params as never[]))
        await held
        return rows
      }
    } as unknown as EventReader
    return { reader, release }
  }
  /** A log the facts lag behind (an older app's row): whole once filled. */
  const laggingLog = (db: ReturnType<typeof openDb>) => {
    const first = new Store(db, { reader: fakeReader(db, () => true) })
    first.appendEvent('m', { type: 'status-update', line: 'First.' })
    first.flushEvents()
    db.prepare(`INSERT INTO events (session_id, seq, ts, payload) VALUES ('m', 2, ?, ?)`).run(Date.now() + 60_000, JSON.stringify({ type: 'status-update', line: 'Second, from the older app.' }))
  }

  it('a fill covers the rows flushed while it read when they join its last row and kept their facts (G R5-O1)', async () => {
    const db = openDb(':memory:')
    laggingLog(db)
    const { reader, release } = heldReader(db)
    const store = new Store(db, { reader })
    const fill = store.backfillStatusFacts('m')
    // The thread streams while the worker reads: a post and an ordinary row, each flushed, the cover still behind.
    store.appendEvent('m', { type: 'status-update', line: 'Third.' })
    store.flushEvents()
    store.appendEvent('m', { type: 'assistant-text', text: 'More.' } as never)
    store.flushEvents()
    release()
    expect(await fill).toBe(true)
    expect(store.statusFacts('m')).toMatchObject({ post: { line: 'Third.' }, whole: true })
  })

  it('a fill stops its cover at the rows it read when a flush while it read lost their facts (G R5-O1)', async () => {
    const db = openDb(':memory:')
    laggingLog(db)
    const { reader, release } = heldReader(db)
    const store = new Store(db, { reader })
    const fill = store.backfillStatusFacts('m')
    db.exec(`CREATE TRIGGER no_facts BEFORE UPDATE ON status_facts BEGIN SELECT RAISE(ABORT, 'no facts'); END`)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    store.appendEvent('m', { type: 'status-update', line: 'Third.' })
    store.flushEvents()
    errors.mockRestore()
    db.exec(`DROP TRIGGER no_facts`)
    release()
    expect(await fill).toBe(true)
    expect(store.statusFacts('m')).toMatchObject({ post: { line: 'Second, from the older app.' }, whole: false })
    expect(await store.backfillStatusFacts('m')).toBe(true)
    expect(store.statusFacts('m')).toMatchObject({ post: { line: 'Third.' }, whole: true })
  })

  it("a timer's fill merges facts alone: old statuses that share a time are given apart only on the board's read (G R4-O2)", async () => {
    const db = openDb(':memory:')
    const store = new Store(db, { reader: fakeReader(db, () => true) })
    const insert = db.prepare(`INSERT INTO events (session_id, seq, ts, payload) VALUES ('old', ?, 500, ?)`)
    insert.run(1, JSON.stringify({ type: 'status-update', line: 'One.' }))
    insert.run(2, JSON.stringify({ type: 'status-update', line: 'Two.' }))
    const times = () => (db.prepare(`SELECT ts FROM events WHERE session_id = 'old' ORDER BY seq`).all() as { ts: number }[]).map((r) => r.ts)
    expect(await store.backfillStatusFacts('old')).toBe(true)
    expect(times()).toEqual([500, 500])
    db.prepare(`DELETE FROM status_facts`).run()
    expect(await store.backfillStatusFacts('old', { repair: true })).toBe(true)
    expect(times()).toEqual([500, 501])
    expect(store.statusFacts('old')?.post).toMatchObject({ line: 'Two.', at: 501 })
  })

  it("the board's head and the menu bar's line read the facts, never the transcript (G R3-O3)", async () => {
    const db = openDb(':memory:')
    let up = false
    const store = new Store(db, { reader: fakeReader(db, () => up) })
    store.appendEvent('m', { type: 'status-update', line: 'Two building.' })
    store.flushEvents()
    db.prepare(`DELETE FROM status_facts`).run()
    const rows = vi.spyOn(store, 'readRows')
    const settle = vi.spyOn(store, 'settleStatusTimes')
    const digests = hostBoardDigests({ batchChildren: () => [], get: () => null, masterOf: () => null } as never, store, () => false)
    // The reader is down: no line now, none kept, and nothing read on the writer.
    expect(await digests.lineOf('m')).toBeNull()
    up = true
    expect(await digests.lineOf('m')).toMatchObject({ line: 'Two building.' })
    expect(rows).not.toHaveBeenCalled()
    expect(settle).not.toHaveBeenCalled()
  })
})

/** A read made while the reader is down stays pending, and is made again once it is back (G R4-S2). */
describe('a status read the reader could not make', () => {
  const metaOf = (id: string, patch: Partial<SessionMeta> = {}): SessionMeta =>
    ({ id, parentId: null, archived: false, createdAt: 1, status: 'idle', title: `T ${id}`, threadType: 'implementation', ...patch }) as SessionMeta
  const registryOf = (sessions: SessionMeta[]) =>
    ({
      batchChildren: (id: string) => sessions.filter((s) => s.masterId === id),
      get: (id: string) => sessions.find((s) => s.id === id) ?? null,
      masterOf: (id: string) => sessions.find((s) => s.id === id)?.masterId ?? null,
      todoListOf: () => null,
      onEvent: () => () => {},
      onMeta: () => () => {},
      notes: { onChange: () => () => {} },
      scheduler: { afterState: () => ({ met: true }) }
    }) as never
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 30; i++) await Promise.resolve()
  }
  afterEach(() => vi.useRealTimers())

  it("the menu bar's brief gets the master's line once the reader is back, with no new post", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const db = openDb(':memory:')
    let up = false
    const store = new Store(db, { reader: fakeReader(db, () => up) })
    store.appendEvent('m', { type: 'status-update', line: 'Two building.' })
    store.flushEvents()
    db.prepare(`DELETE FROM status_facts`).run()
    const master = metaOf('m', { isMaster: true, status: 'watching' })
    const digests = hostBoardDigests(registryOf([master]), store, () => false)
    // As index.ts wires the menu bar's watch over this host's own briefs.
    const watch = new MastersWatch({
      localId: 'here',
      hosts: () => [{ id: 'here', name: 'This Mac', up: true }],
      ask: () =>
        mastersBrief({ hostId: 'here', listRaw: () => [master], failure: () => null, batch: () => ({ steps: [], needs: [] }), farThreads: () => [], line: (id) => digests.lineOf(id) }),
      onLocal: (listener) => digests.onLineRead((read) => listener({ push: 'master-line', ...read }))
    })
    watch.start()
    await settle()
    expect(watch.state().masters.map((m) => m.brief.line)).toEqual([null])
    up = true
    await vi.advanceTimersByTimeAsync(STATUS_RETRY_MS)
    await settle()
    expect(watch.state().masters.map((m) => m.brief.line)).toEqual(['Two building.'])
    watch.stop()
  })

  for (const inFlight of [false, true]) {
    it(`a peer that asked for this host's briefs gets the master's line and its time once the reader is back, with no new post or ask (G R5-S1${inFlight ? ', its answer still on its way' : ''})`, async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const db = openDb(':memory:')
      let up = false
      const store = new Store(db, { reader: fakeReader(db, () => up) })
      const post = store.appendEvent('m', { type: 'status-update', line: 'Two building.' })
      store.flushEvents()
      db.prepare(`DELETE FROM status_facts`).run()
      const master = metaOf('m', { isMaster: true, status: 'watching' })
      const box = hostBoardDigests(registryOf([master]), store, () => false)
      // The box's socket for the Mac, as index.ts wires it: marked as the ask comes, then told each line read late.
      let asked = false
      let mac: MastersWatch | null = null
      box.onLineRead((read) => {
        if (asked) mac?.onPeerPush('box', { push: 'master-line', ...read } as { push: string })
      })
      let asks = 0
      let deliver = (): void => {}
      mac = new MastersWatch({
        localId: 'mac',
        hosts: () => [
          { id: 'mac', name: 'This Mac', up: true },
          { id: 'box', name: 'The box', up: true }
        ],
        ask: async (hostId) => {
          if (hostId === 'mac') return { masters: [], out: [] }
          asks++
          asked = true
          const answer = await mastersBrief({ hostId: 'box', listRaw: () => [master], failure: () => null, batch: () => ({ steps: [], needs: [] }), farThreads: () => [], line: (id) => box.lineOf(id) })
          if (inFlight) await new Promise<void>((resolve) => (deliver = resolve))
          return answer
        },
        onLocal: () => () => {}
      })
      mac.start()
      await settle()
      if (!inFlight) expect(mac.state().masters.map((m) => m.brief.line)).toEqual([null])
      up = true
      await vi.advanceTimersByTimeAsync(STATUS_RETRY_MS)
      await settle()
      // The answer the box made while its reader was down, blank, lands after the push.
      deliver()
      await settle()
      expect(mac.state().masters.map((m) => [m.hostId, m.brief.line, m.brief.lineAt])).toEqual([['box', 'Two building.', post.ts]])
      expect(mac.snapshot().rows[0]?.says).toContain('Two building.')
      expect(asks).toBe(1)
      mac.stop()
    })
  }

  it("a watched master's child whose post is older than its tail gets its said-at once the reader is back", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const db = openDb(':memory:')
    let up = false
    const store = new Store(db, { reader: fakeReader(db, () => up) })
    const post = store.appendEvent('c', { type: 'status-update', line: 'Building the parser.' })
    for (let i = 0; i <= BOARD_TAIL_ROWS; i++) store.appendEvent('c', { type: 'assistant-text', text: `Step ${i}.` } as never)
    store.flushEvents()
    store.setSessionNotes('c', '## State\n\nBuilding the parser.\n', post.ts + 1)
    db.prepare(`DELETE FROM status_facts`).run()
    const digests = hostBoardDigests(registryOf([metaOf('m', { isMaster: true, status: 'watching' }), metaOf('c', { masterId: 'm' })]), store, () => true)
    digests.attach()
    const pushes: BoardPush[] = []
    digests.onPush((p) => pushes.push(p))
    await digests.board('m', () => ({ masterId: 'm', steps: [], landed: [], pending: [], held: [], blocked: null, finishedAt: null }) as unknown as BatchState)
    await settle()
    digests.flush()
    // The tail is in and shown; when it said its line is not known yet.
    expect(pushes.at(-1)?.digest).toMatchObject({ state: 'Building the parser.', last: `Step ${BOARD_TAIL_ROWS}.` })
    expect(pushes.at(-1)?.digest.stateAt).toBeUndefined()
    up = true
    await vi.advanceTimersByTimeAsync(STATUS_RETRY_MS)
    await settle()
    digests.flush()
    expect(pushes.at(-1)).toMatchObject({ sessionId: 'c', digest: { state: 'Building the parser.', stateAt: post.ts } })
  })
})
