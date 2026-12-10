import { afterEach, describe, expect, it, vi } from 'vitest'
import { STATUS_STALE_MS, statusStale, type BatchState, type BatchStep, type MasterStatus } from '@shared/contract-batch'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { BoardDigests, STALE_BACKFILL_PER_TICK, type BoardStatusPush } from './boardDigest'
import type { StatusFacts } from './db'

const meta = (id: string, patch: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, parentId: null, archived: false, createdAt: 1, status: 'idle', title: `T ${id}`, projectId: 'p1', threadType: 'implementation', ...patch }) as SessionMeta

const MIN = 60_000

/** A master `m` with two children; rows, notes and the clock in hand. */
function world(opts: { lastStatus?: EventRow | null; tails?: Record<string, EventRow[]>; cold?: boolean } = {}) {
  let now = 100 * MIN
  const sessions = new Map<string, SessionMeta>([
    ['m', meta('m', { isMaster: true, status: 'watching' })],
    ['a', meta('a', { masterId: 'm', status: 'running', busySince: 90 * MIN })],
    ['b', meta('b', { masterId: 'm', status: 'idle', createdAt: 2 })]
  ])
  const notes = new Map<string, { text: string; at: number }>()
  const steps: BatchStep[] = []
  const rowListeners = new Set<(row: EventRow) => void>()
  const metaListeners = new Set<(m: SessionMeta) => void>()
  const noteListeners = new Set<(id: string, text: string) => void>()
  const lastStatusReads: string[] = []
  const tailReads: string[] = []
  // The store's status facts (db.ts status_facts), filled as rows are written; a cold world's are not whole until
  // filled from the stored rows, which only the reader worker does (down: nothing is filled or kept).
  const facts = new Map<string, StatusFacts>()
  const factOf = (id: string): StatusFacts => facts.get(id) ?? { post: null, state: null, whole: !opts.cold }
  if (opts.lastStatus?.event.type === 'status-update') facts.set('m', { ...factOf('m'), post: { line: opts.lastStatus.event.line, at: opts.lastStatus.ts } })
  for (const [id, rows] of Object.entries(opts.tails ?? {}))
    for (const row of rows) if (row.event.type === 'status') facts.set(id, { ...factOf(id), state: { status: row.event.status, at: row.ts } })
  const backfills: string[] = []
  let readerUp = true
  let readFails = false
  let watched = true
  let childLists = 0
  const digests = new BoardDigests({
    children: (masterId) => (childLists++, [...sessions.values()].filter((s) => s.masterId === masterId)),
    meta: (id) => sessions.get(id) ?? null,
    masterOf: (id) => sessions.get(id)?.masterId ?? null,
    todos: () => null,
    notesText: (id) => notes.get(id)?.text ?? null,
    notesAt: (id) => notes.get(id)?.at ?? null,
    readTail: async (id) => {
      tailReads.push(id)
      return opts.tails?.[id] ?? []
    },
    statusFacts: (id) => (facts.has(id) || !opts.cold ? factOf(id) : null),
    backfillStatusFacts: async (id) => {
      backfills.push(id)
      if (!readerUp) return false
      facts.set(id, { ...factOf(id), whole: true })
      return true
    },
    readLastStatus: async (id) => {
      lastStatusReads.push(id)
      if (readFails) throw new Error('the reader is down')
      const row = opts.lastStatus
      return row?.event.type === 'status-update' ? { line: row.event.line, at: row.ts } : null
    },
    steps: () => steps,
    watched: () => watched,
    now: () => now,
    onEvent: (l) => {
      rowListeners.add(l)
      return () => rowListeners.delete(l)
    },
    onNotes: (l) => {
      noteListeners.add(l)
      return () => noteListeners.delete(l)
    },
    onMeta: (l) => {
      metaListeners.add(l)
      return () => metaListeners.delete(l)
    }
  })
  digests.attach()
  const pushes: BoardStatusPush[] = []
  digests.onStatus((p) => pushes.push(p))
  let seq = 100
  const append = (sessionId: string, event: AgentEvent, ts = now): void => {
    if (event.type === 'status-update') facts.set(sessionId, { ...factOf(sessionId), post: { line: event.line, at: ts } })
    if (event.type === 'status') facts.set(sessionId, { ...factOf(sessionId), state: { status: event.status, at: ts } })
    for (const l of rowListeners) l({ sessionId, seq: ++seq, ts, event })
  }
  return {
    sessions,
    notes,
    steps,
    digests,
    pushes,
    lastStatusReads,
    tailReads,
    backfills,
    readerDown: (down: boolean) => (readerUp = !down),
    readFails: (fails: boolean) => (readFails = fails),
    append,
    writeNotes: (id: string, text: string) => {
      notes.set(id, { text, at: now })
      for (const l of noteListeners) l(id, text)
    },
    setMeta: (m: SessionMeta) => {
      for (const l of metaListeners) l(m)
    },
    tick: (ms: number) => (now += ms),
    get now() {
      return now
    },
    unwatch: () => (watched = false),
    get childLists() {
      return childLists
    }
  }
}

const state = { masterId: 'm', steps: [], landed: [], pending: [], held: [], blocked: null, finishedAt: null } as unknown as BatchState

afterEach(() => vi.useRealTimers())

describe('statusStale', () => {
  it('is stale only when the batch moved after the status and the status is older than the limit', () => {
    expect(statusStale(0, null, STATUS_STALE_MS + 1)).toBe(false)
    expect(statusStale(10, 5, STATUS_STALE_MS + 11)).toBe(false)
    expect(statusStale(10, 20, STATUS_STALE_MS + 10)).toBe(false)
    expect(statusStale(10, 20, STATUS_STALE_MS + 11)).toBe(true)
  })
})

describe("a master's status on its board", () => {
  it("heads the board with its newest status row, read once, and when the batch last moved", async () => {
    const w = world({ lastStatus: { sessionId: 'm', seq: 9, ts: 95 * MIN, event: { type: 'status-update', line: 'Two building, the gate next.' } } })
    const board = await w.digests.board('m', () => state)
    // The running child began at 90: the batch's last move before the status.
    expect(board.status).toEqual({ line: 'Two building, the gate next.', at: 95 * MIN, movedAt: 90 * MIN, stale: false } satisfies MasterStatus)
    await w.digests.board('m', () => state)
    // Read once each: the master's for the head, and each child's for when its row's line was said.
    expect([...w.lastStatusReads].sort()).toEqual(['a', 'b', 'm'])
  })

  it('lists the batch, each thread decorated, once a board once the head is read', async () => {
    const w = world({ lastStatus: { sessionId: 'm', seq: 9, ts: 95 * MIN, event: { type: 'status-update', line: 'Two building.' } } })
    await w.digests.board('m', () => state)
    // The first: once to start the threads' reads before the wait for the head, once for the answer.
    expect(w.childLists).toBe(2)
    const board = await w.digests.board('m', () => state)
    expect(w.childLists).toBe(3)
    expect(board.status).toMatchObject({ line: 'Two building.', movedAt: 90 * MIN })
  })

  it("a head read that cannot be made now (the reader down) keeps no \"none\": the next ask reads it (G R3-O3)", async () => {
    const w = world({ lastStatus: { sessionId: 'm', seq: 9, ts: 95 * MIN, event: { type: 'status-update', line: 'Two building.' } } })
    w.readFails(true)
    expect(await w.digests.status('m')).toBeNull()
    w.readFails(false)
    expect(await w.digests.status('m')).toMatchObject({ line: 'Two building.', at: 95 * MIN })
  })

  it('reads its notes line, timed by the notes, before it has a status row; null with neither', async () => {
    const w = world()
    expect(await w.digests.status('m')).toBeNull()
    w.writeNotes('m', '## State\n\nOpening the batch.\n')
    expect(await w.digests.status('m')).toMatchObject({ line: 'Opening the batch.', at: 100 * MIN })
  })

  it('goes stale once a child moved after it and it is over ten minutes old; a new status clears it', async () => {
    vi.useFakeTimers()
    const w = world({ lastStatus: { sessionId: 'm', seq: 9, ts: 100 * MIN, event: { type: 'status-update', line: 'First.' } } })
    await w.digests.board('m', () => state)
    w.tick(2 * MIN)
    w.append('b', { type: 'status', status: 'running' })
    expect(w.digests.statusNow('m')).toMatchObject({ movedAt: 102 * MIN, stale: false })
    w.tick(9 * MIN)
    expect(w.digests.statusNow('m')?.stale).toBe(true)
    w.append('m', { type: 'status-update', line: 'Second.' })
    expect(w.digests.statusNow('m')).toMatchObject({ line: 'Second.', at: 111 * MIN, stale: false })
  })

  it('a step that began or ended moves the batch', async () => {
    const w = world({ lastStatus: { sessionId: 'm', seq: 9, ts: 100 * MIN, event: { type: 'status-update', line: 'First.' } } })
    await w.digests.status('m')
    w.steps.push({ id: 'gate', name: 'Gate', kind: 'gate', status: 'running', detail: '', at: 104 * MIN, log: [] })
    expect(w.digests.statusNow('m', 111 * MIN)).toMatchObject({ movedAt: 104 * MIN, stale: true })
  })

  it('tells a stale master once per status, never one whose batch has not moved', async () => {
    const w = world({ lastStatus: { sessionId: 'm', seq: 9, ts: 100 * MIN, event: { type: 'status-update', line: 'First.' } } })
    w.tick(30 * MIN)
    expect(await w.digests.tellStale(['m'])).toEqual([])
    w.append('a', { type: 'status', status: 'idle' })
    expect(await w.digests.tellStale(['m'])).toEqual(['m'])
    w.tick(MIN)
    expect(await w.digests.tellStale(['m'])).toEqual([])
    w.append('m', { type: 'status-update', line: 'Second.' })
    w.tick(11 * MIN)
    w.append('b', { type: 'status', status: 'running' })
    expect(await w.digests.tellStale(['m'])).toEqual(['m'])
  })

  it('judges staleness from the status facts alone: no transcript or status row is read', async () => {
    const w = world({ lastStatus: { sessionId: 'm', seq: 9, ts: 100 * MIN, event: { type: 'status-update', line: 'First.' } } })
    // No board open: the watch alone looks at the batch.
    w.unwatch()
    w.tick(30 * MIN)
    w.append('a', { type: 'status', status: 'idle' })
    expect(await w.digests.tellStale(['m'])).toEqual(['m'])
    expect(w.tailReads).toEqual([])
    expect(w.lastStatusReads).toEqual([])
  })

  it('a cold open batch with the reader down: nothing is scanned, no miss is kept, and the next tick judges it', async () => {
    const w = world({ cold: true, lastStatus: { sessionId: 'm', seq: 9, ts: 100 * MIN, event: { type: 'status-update', line: 'First.' } }, tails: { a: [{ sessionId: 'a', seq: 4, ts: 120 * MIN, event: { type: 'status', status: 'idle' } }] } })
    w.sessions.set('a', meta('a', { masterId: 'm', status: 'idle' }))
    w.unwatch()
    w.tick(30 * MIN)
    w.readerDown(true)
    // The batch waits for a later tick: neither told nor taken for a master that never posted.
    expect(await w.digests.tellStale(['m'])).toEqual([])
    expect(await w.digests.postedAt('m')).toBeUndefined()
    expect(w.tailReads).toEqual([])
    expect(w.lastStatusReads).toEqual([])
    w.readerDown(false)
    expect(await w.digests.postedAt('m')).toBe(100 * MIN)
    expect(await w.digests.tellStale(['m'])).toEqual(['m'])
    expect(w.tailReads).toEqual([])
    expect(w.lastStatusReads).toEqual([])
  })

  it('fills at most a few threads a tick from their stored rows', async () => {
    const w = world({ cold: true })
    for (let i = 0; i < STALE_BACKFILL_PER_TICK + 4; i++) w.sessions.set(`c${i}`, meta(`c${i}`, { masterId: 'm' }))
    expect(await w.digests.tellStale(['m'])).toEqual([])
    expect(w.backfills).toHaveLength(STALE_BACKFILL_PER_TICK)
    await w.digests.tellStale(['m'])
    expect(new Set(w.backfills).size).toBe(STALE_BACKFILL_PER_TICK + 4 + 3)
  })

  it('pushes the status to its watchers when it moves, once per change', async () => {
    vi.useFakeTimers()
    const w = world()
    await w.digests.board('m', () => state)
    w.append('m', { type: 'status-update', line: 'Building.' })
    w.append('m', { type: 'status-update', line: 'Building, gate next.' })
    await vi.advanceTimersByTimeAsync(250)
    expect(w.pushes).toEqual([{ masterId: 'm', status: { line: 'Building, gate next.', at: 100 * MIN, movedAt: 90 * MIN, stale: false } }])
    w.append('m', { type: 'assistant-text', text: 'hi', delta: false, msgId: 'x', blockIndex: 0 } as AgentEvent)
    await vi.advanceTimersByTimeAsync(250)
    expect(w.pushes).toHaveLength(1)
  })
})

describe("a child's time in state", () => {
  it('is the time of the row that set its status, else busySince while it works', async () => {
    const w = world({
      tails: {
        b: [
          { sessionId: 'b', seq: 1, ts: 50 * MIN, event: { type: 'status', status: 'running' } },
          { sessionId: 'b', seq: 2, ts: 60 * MIN, event: { type: 'status', status: 'idle' } },
          { sessionId: 'b', seq: 3, ts: 61 * MIN, event: { type: 'status', status: 'idle' } }
        ]
      }
    })
    await w.digests.board('m', () => state)
    await new Promise((r) => setTimeout(r, 0))
    const board = await w.digests.board('m', () => state)
    expect(board.digests.b.since).toBe(60 * MIN)
    expect(board.digests.a.since).toBe(90 * MIN)
  })
})

describe('why a child only waits', () => {
  it('names the sibling or the slot while queued, a usage limit, and its place in the gate queue', async () => {
    const ahead = new Map<string, number>([['c', 2]])
    const sessions = new Map<string, SessionMeta>([
      ['s', meta('s', { masterId: 'm', status: 'running', title: 'Inbox' })],
      ['q1', meta('q1', { masterId: 'm', status: 'queued', after: 's' })],
      ['q2', meta('q2', { masterId: 'm', status: 'queued' })],
      ['l', meta('l', { masterId: 'm', status: 'idle', failure: { kind: 'rate_limited', account: null, summary: 'Limit', cause: '' } })],
      ['c', meta('c', { masterId: 'm', status: 'running' })]
    ])
    let first: string | null = null
    const d = new BoardDigests({
      children: () => [...sessions.values()],
      meta: (id) => sessions.get(id) ?? null,
      masterOf: (id) => sessions.get(id)?.masterId ?? null,
      todos: () => null,
      notesText: () => null,
      readTail: async () => [],
      gateAhead: (id) => ahead.get(id) ?? null,
      gateBehind: () => first,
      watched: () => true
    })
    const w = (id: string) => d.digest(sessions.get(id)!).wait
    expect(w('q1')).toEqual({ kind: 'sibling', sessionId: 's', title: 'Inbox' })
    expect(w('q2')).toEqual({ kind: 'slot' })
    expect(w('l')).toEqual({ kind: 'limit' })
    expect(w('c')).toEqual({ kind: 'gate-queue', ahead: 2 })
    // A batch's gate or its release at the head of the line is said; a landing there is not.
    first = 'release'
    expect(w('c')).toEqual({ kind: 'gate-queue', ahead: 2, behind: 'release' })
    first = 'land'
    expect(w('c')).toEqual({ kind: 'gate-queue', ahead: 2 })
    expect(w('s')).toBeUndefined()
  })
})

describe('expected times on the board', () => {
  it('a row carries its thread time, the answer the batch outlook, and neither when the host has none', async () => {
    const sessions = new Map<string, SessionMeta>([
      ['a', meta('a', { masterId: 'm', status: 'running' })],
      ['b', meta('b', { masterId: 'm', status: 'idle' })]
    ])
    const eta = { at: 9_000_000, low: 8_000_000, high: 9_900_000, asOf: 1_000, basis: { from: 'history' as const, samples: 12 }, step: { name: 'Build', at: 8_500_000 } }
    const batch = { finish: { at: 9_900_000, low: 9_000_000, high: 11_000_000, asOf: 1_000, basis: { from: 'history' as const, samples: 2 } }, coming: [{ kind: 'step' as const, id: 'gate', title: 'Gate' }] }
    const deps = {
      children: () => [...sessions.values()],
      meta: (id: string) => sessions.get(id) ?? null,
      masterOf: (id: string) => sessions.get(id)?.masterId ?? null,
      todos: () => null,
      notesText: () => null,
      readTail: async () => [],
      watched: () => true
    }
    const d = new BoardDigests({ ...deps, eta: (m) => (m.id === 'a' ? eta : null), batchEta: () => batch })
    expect(d.digest(sessions.get('a')!).eta).toEqual(eta)
    expect(d.digest(sessions.get('b')!).eta).toBeUndefined()
    const state = { masterId: 'm' } as never
    expect((await d.board('m', () => state)).eta).toEqual(batch)
    expect((await new BoardDigests(deps).board('m', () => state)).eta).toBeUndefined()
  })
})

describe('the board after review', () => {
  it('a cleared status heads the board with nothing', async () => {
    const w = world({ lastStatus: { sessionId: 'm', seq: 9, ts: 95 * MIN, event: { type: 'status-update', line: 'First.' } } })
    await w.digests.status('m')
    w.append('m', { type: 'status-update', line: '' })
    expect(w.digests.statusNow('m')).toBeNull()
  })

  it("a cold board's first tail read pushes the child's time in state and the master's movedAt", async () => {
    vi.useFakeTimers()
    const digestPushes: unknown[] = []
    const w = world({
      lastStatus: { sessionId: 'm', seq: 9, ts: 95 * MIN, event: { type: 'status-update', line: 'First.' } },
      tails: { b: [{ sessionId: 'b', seq: 1, ts: 97 * MIN, event: { type: 'status', status: 'idle' } }] }
    })
    w.digests.onPush((p) => digestPushes.push(p))
    await w.digests.board('m', () => state)
    await vi.advanceTimersByTimeAsync(250)
    expect(digestPushes).toContainEqual({ masterId: 'm', sessionId: 'b', digest: { since: 97 * MIN } })
    expect(w.pushes.at(-1)).toMatchObject({ status: { movedAt: 97 * MIN } })
  })

  it('a status no live row carried (a pause) still moves the time in state', async () => {
    const w = world({ tails: { b: [{ sessionId: 'b', seq: 1, ts: 97 * MIN, event: { type: 'status', status: 'idle' } }] } })
    await w.digests.board('m', () => state)
    await new Promise((r) => setTimeout(r, 0))
    w.tick(MIN)
    const paused = { ...w.sessions.get('b')!, status: 'paused' as const }
    w.sessions.set('b', paused)
    w.setMeta(paused)
    expect(w.digests.digest(paused).since).toBe(101 * MIN)
  })

  it('a queued child whose sibling is done waits for a slot', () => {
    const sessions = new Map<string, SessionMeta>([['q', meta('q', { masterId: 'm', status: 'queued', after: 's' })]])
    const d = new BoardDigests({
      children: () => [...sessions.values()],
      meta: (id) => sessions.get(id) ?? null,
      masterOf: () => 'm',
      todos: () => null,
      notesText: () => null,
      readTail: async () => [],
      afterMet: () => true,
      watched: () => true
    })
    expect(d.digest(sessions.get('q')!).wait).toEqual({ kind: 'slot' })
  })

  it('a long status from before the cap heads the board cut at a word', async () => {
    const w = world({ lastStatus: { sessionId: 'm', seq: 9, ts: 95 * MIN, event: { type: 'status-update', line: `Working ${'on many things '.repeat(20)}` } } })
    const status = await w.digests.status('m')
    expect(status!.line.length).toBeLessThanOrEqual(140)
    expect(status!.line.endsWith('…')).toBe(true)
  })

  it('a pause while the first read runs still gives the time in state', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const w = world({ tails: { b: [{ sessionId: 'b', seq: 1, ts: 97 * MIN, event: { type: 'status', status: 'idle' } }] } })
    const slow = w.digests as unknown as { deps: { readTail: (id: string) => Promise<EventRow[]> } }
    const read = slow.deps.readTail
    slow.deps.readTail = async (id) => {
      await gate
      return read(id)
    }
    const board = w.digests.board('m', () => state)
    w.tick(MIN)
    const paused = { ...w.sessions.get('b')!, status: 'paused' as const }
    w.sessions.set('b', paused)
    w.setMeta(paused)
    release()
    await board
    await new Promise((r) => setTimeout(r, 0))
    expect(w.digests.digest(paused).since).toBe(101 * MIN)
  })

  it('a paused child whose rows never said so reads its pause time, and moves the master', async () => {
    vi.useFakeTimers()
    const w = world({ lastStatus: { sessionId: 'm', seq: 9, ts: 95 * MIN, event: { type: 'status-update', line: 'First.' } } })
    await w.digests.board('m', () => state)
    await vi.advanceTimersByTimeAsync(250)
    const paused = { ...w.sessions.get('b')!, status: 'paused' as const, pausedAt: 99 * MIN }
    w.sessions.set('b', paused)
    w.setMeta(paused)
    expect(w.digests.digest(paused).since).toBe(99 * MIN)
    // ...and the master's head hears the move.
    await vi.advanceTimersByTimeAsync(250)
    expect(w.pushes.at(-1)?.status).toMatchObject({ movedAt: 99 * MIN })
  })
})
