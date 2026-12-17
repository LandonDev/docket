import { DatabaseSync } from 'node:sqlite'
import { expect, it, vi } from 'vitest'
import type { Failure, SessionMeta } from '@shared/events'
import { EtaBasisSchema } from '@shared/contract-eta'
import { threadEta, type ThreadNow } from './estimate'
import { resetOf, slotFor, waitsFor, Waits } from './waits'

const m = 60_000
const input: ThreadNow = {
  status: 'idle',
  now: m,
  work: {
    left: 10 * m,
    raw: 10 * m,
    low: 6 * m,
    high: 15 * m,
    from: 'history',
    samples: 12,
    features: [],
    steps: []
  },
  steps: []
}
const thread = (id: string) => ({ id }) as SessionMeta
function database() {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE eta_boots(at INTEGER);
 INSERT INTO eta_boots VALUES(500),(1200);
 CREATE TABLE eta_observations(id INTEGER PRIMARY KEY,session_id TEXT,batch INTEGER,started_at INTEGER,ended_at INTEGER,boot INTEGER,at INTEGER,worked INTEGER,context TEXT);
 INSERT INTO eta_observations VALUES(1,'a',0,600,NULL,500,1000,400,'{"status":"running"}'),(2,'a',0,600,NULL,1200,1400,410,'{"status":"running"}')`)
  return db
}
it('uses the next available account and gives a spent retry no time', () => {
  const failure = { kind: 'quota', limit: { resetsAt: 9 * m } } as Failure
  expect(resetOf(failure, m, () => null)).toBe(9 * m)
  expect(resetOf(failure, m, () => 5 * m)).toBe(5 * m)
  expect(resetOf({ ...failure, limit: { room: true, resetsAt: null } }, m, () => 5 * m)).toBe(m)
  expect(resetOf({ ...failure, resume: { state: 'spent', made: 2 } }, m, () => 5 * m)).toBeNull()
  expect(
    threadEta({ ...input, waits: { limit: { until: m, room: true } } })?.basis.waits
  ).toBeUndefined()
  expect(threadEta({ ...input, waits: { limit: { until: null } } })).toBeNull()
})
it('projects only eligible predecessors onto known slots and counts only time after reset', () => {
  const line = { queued: ['held', 'b', 'a', 'c'].map(thread), closed: false }
  const slot = slotFor(
    'a',
    5 * m,
    m,
    { cap: 1, running: 1, live: new Set(['x']) },
    line,
    () => 3 * m,
    () => 4 * m,
    (q) => q.id !== 'held'
  )!
  expect(slot).toEqual({ until: 7 * m, ahead: 1 })
  const eta = threadEta({
    ...input,
    waits: { limit: { until: slot.until, reset: 5 * m, resume: slot } }
  })!
  expect(eta.at).toBe(17 * m)
  expect(eta.basis.waits).toEqual([{ kind: 'limit', ms: 4 * m, until: 5 * m }])
  expect(eta.basis.holds).toEqual([{ kind: 'resume', ms: 2 * m, ...slot }])
  expect(
    slotFor(
      'a',
      m,
      m,
      { cap: 1, running: 1 },
      line,
      () => undefined,
      () => m,
      () => true
    )
  ).toBeNull()
  expect(
    threadEta({
      ...input,
      status: 'queued',
      waits: { limit: { until: slot.until, reset: m, room: true, resume: slot } }
    })?.startAt
  ).toBe(7 * m)
})
it('counts only restarts during work and keeps old readers compatible', () => {
  const read = (due: number) =>
    threadEta({ ...input, status: 'running', waits: { restart: { due, ms: 2 * m } } })!
  expect(read(11 * m).at).toBe(11 * m)
  const eta = read(4 * m)
  expect(eta.at).toBe(13 * m)
  expect(EtaBasisSchema.parse(eta.basis).holds).toEqual([
    { kind: 'restart', ms: 2 * m, until: 6 * m }
  ])
  expect(EtaBasisSchema.parse(read(12 * m).basis).holds).toBeUndefined()
})
it('keeps the original reset over rereads and a boot and teaches each completed duration once', () => {
  const db = database()
  const store = waitsFor(db)
  store.see('a', 600, 1500, 'limit', 2000)
  store.see('a', 600, 1600, 'limit', 2100)
  const learn = vi.fn()
  const next = new Waits(db)
  next.connect(learn)
  next.see('a', 600, 2100, 'resume', 2400)
  next.see('a', 600, 2500, null)
  next.see('a', 600, 2600, null)
  next.record('a', 600, 'review', 2600, 3000)
  next.record('a', 600, 'review', 2600, 3000)
  expect(learn.mock.calls).toEqual([
    ['wait/limit', 600],
    ['wait/resume', 400],
    ['wait/review', 400]
  ])
  expect(db.prepare("SELECT until,ended_at FROM eta_waits WHERE kind='limit'").get()).toMatchObject(
    { until: 2000, ended_at: 2100 }
  )
  db.close()
})
it('records boot spans once and excludes new batch starts', () => {
  const db = database(),
    store = waitsFor(db)
  expect(store.restart()).toBe(400)
  store.resumedAt('a', 600, 1400)
  store.resumedAt('a', 600, 1500)
  const meta = { ...thread('a'), masterId: 'b', status: 'queued' as const }
  store.batch(meta, 1600)
  store.batch({ ...meta, id: 'new' }, 1650)
  store.batch({ ...meta, status: 'running' }, 1700)
  expect(db.prepare('SELECT kind,ended_at FROM eta_waits ORDER BY began_at').all()).toEqual([
    { kind: 'restart', ended_at: 1400 },
    { kind: 'resume', ended_at: 1700 }
  ])
  db.close()
})

it('keeps the host reset ahead of work and accounts for a local deploy once', async () => {
  const { Etas } = await import('./host')
  const db = new DatabaseSync(':memory:')
  const began = Date.UTC(2026, 11, 17, 19)
  let now = began + m
  const meta = {
    ...thread('a'),
    threadType: 'implementation' as const,
    provider: 'claude' as const,
    model: 'claude-opus-5-5',
    status: 'running' as const,
    createdAt: began
  }
  let send!: (row: import('@shared/events').EventRow) => void
  const deps = {
    db,
    now: () => now,
    meta: () => meta,
    children: () => [],
    opensAt: () => began + 90 * m,
    localDeploy: () => began,
    stepDefaults: { deploy: 2 * m },
    readRows: async () => [],
    onEvent: (fn: typeof send) => {
      send = fn
      return () => {}
    }
  }
  const host = new Etas(deps)
  host.attach()
  host.model.add('wait/restart', 4 * m, 100)
  const row = (seq: number, event: unknown) =>
    send({
      sessionId: 'a',
      seq,
      ts: seq <= 2 ? began : now,
      event
    } as import('@shared/events').EventRow)
  row(1, { type: 'user-text', text: 'Build an app' })
  row(2, { type: 'status', status: 'running' })
  row(3, {
    type: 'tool-call',
    name: 'TaskCreate',
    callId: 'c',
    input: { subject: 'Build it (20m)' }
  })
  row(4, { type: 'tool-result', callId: 'c', output: 'Task #1 created' })
  expect(host.eta(meta)?.basis.holds?.[0]).toMatchObject({ kind: 'restart', until: began + 6 * m })
  now += m
  row(5, { type: 'status', status: 'idle' })
  const stopped = {
    ...meta,
    status: 'idle' as const,
    failure: { kind: 'quota', summary: 'out', limit: { resetsAt: began + 120 * m } } as Failure
  }
  expect(host.eta(stopped)?.basis.waits?.[0]).toMatchObject({
    kind: 'limit',
    until: began + 90 * m
  })
  host.dispose()
  deps.db.close()
})
