import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { BatchStep } from '@shared/contract-batch'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { commandHead, Etas, marksOf, type EtasDeps } from './host'

const MIN = 60_000
/** Monday 2026-12-07, 3:00 PM Central. */
const T0 = Date.UTC(2026, 11, 7, 21, 0)

interface Rig {
  etas: Etas
  db: DatabaseSync
  clock: { now: number }
  metas: Map<string, SessionMeta>
  facts: { masterId: string; entry: Record<string, unknown> }[]
  whispers: { masterId: string; line: string }[]
  steps: Map<string, BatchStep[]>
  gate: Map<string, number>
  stored: Map<string, EventRow[]>
  meta(id: string, over?: Partial<SessionMeta>): SessionMeta
  row(sessionId: string, minute: number, event: Record<string, unknown>): void
  set(id: string, over: Partial<SessionMeta>): void
}

function rig(over: Partial<EtasDeps> = {}, db = new DatabaseSync(':memory:')): Rig {
  const clock = { now: T0 }
  const metas = new Map<string, SessionMeta>()
  const listeners: ((row: EventRow) => void)[] = []
  const metaListeners: ((meta: SessionMeta) => void)[] = []
  const facts: Rig['facts'] = []
  const whispers: Rig['whispers'] = []
  const steps = new Map<string, BatchStep[]>()
  const gate = new Map<string, number>()
  const stored = new Map<string, EventRow[]>()
  const seqs = new Map<string, number>()
  const etas = new Etas({
    db,
    meta: (id) => metas.get(id) ?? null,
    children: (masterId) => [...metas.values()].filter((m) => m.masterId === masterId && !m.parentId),
    readRows: async (id) => stored.get(id) ?? [],
    onEvent: (l) => {
      listeners.push(l)
      return () => undefined
    },
    onMeta: (l) => {
      metaListeners.push(l)
      return () => undefined
    },
    gateAhead: (id) => gate.get(id) ?? null,
    afterMet: (meta) => !meta.after || metas.get(meta.after)?.status === 'done',
    steps: (masterId) => steps.get(masterId) ?? [],
    openMasters: () => [...metas.values()].filter((m) => m.isMaster).map((m) => m.id),
    fact: (masterId, entry) => void facts.push({ masterId, entry }),
    whisper: (masterId, line) => void whispers.push({ masterId, line }),
    zone: () => 'America/Chicago',
    now: () => clock.now,
    ...over
  })
  etas.attach()
  const meta = (id: string, o: Partial<SessionMeta> = {}): SessionMeta => {
    const m = { id, parentId: null, title: id, status: 'running', threadType: 'implementation', model: 'claude-opus-5-5', provider: 'claude', archived: false, createdAt: T0, ...o } as unknown as SessionMeta
    metas.set(id, m)
    return m
  }
  return {
    etas,
    db,
    clock,
    metas,
    facts,
    whispers,
    steps,
    gate,
    stored,
    meta,
    set(id, o) {
      const m = { ...metas.get(id)!, ...o } as SessionMeta
      metas.set(id, m)
      for (const l of metaListeners) l(m)
    },
    row(sessionId, minute, event) {
      const seq = (seqs.get(sessionId) ?? 0) + 1
      seqs.set(sessionId, seq)
      const ts = T0 + minute * MIN
      if (ts > clock.now) clock.now = ts
      const row = { sessionId, seq, ts, event: event as AgentEvent }
      stored.set(sessionId, [...(stored.get(sessionId) ?? []), row])
      for (const l of listeners) l(row)
    }
  }
}

/** A thread that wrote a list of three tasks in its first minute and began the first. */
function started(r: Rig, id: string, over: Partial<SessionMeta> = {}): SessionMeta {
  const meta = r.meta(id, over)
  r.row(id, 0, { type: 'user-text', text: 'x'.repeat(1_200) })
  r.row(id, 0, { type: 'status', status: 'running' })
  for (const [i, subject] of ['Build the estimator', 'Prove it against history', 'Land with merge_branch'].entries()) {
    r.row(id, 1, { type: 'tool-call', callId: `c${i}`, name: 'TaskCreate', input: { subject } })
    r.row(id, 1, { type: 'tool-result', callId: `c${i}`, output: `Task #${i + 1} created` })
  }
  r.row(id, 1, { type: 'tool-call', callId: 'u0', name: 'TaskUpdate', input: { taskId: '1', status: 'in_progress' } })
  return meta
}
const minutes = (r: Rig, at: number | undefined): number => Math.round(((at ?? NaN) - r.clock.now) / MIN)
let renames = 0
/** The thread renames its open tasks, each ending with its minutes: how it gives or changes its estimates. */
function estimate(r: Rig, id: string, mins: number[], minute = Math.round((r.clock.now - T0) / MIN)): void {
  const names = ['Build the estimator', 'Prove it against history', 'Land with merge_branch']
  const offset = names.length - mins.length
  mins.forEach((m, i) => r.row(id, minute, { type: 'tool-call', callId: `e${renames++}`, name: 'TaskUpdate', input: { taskId: String(offset + i + 1), subject: `${names[offset + i]} (${m}m)` } }))
}

describe('a thread own estimates', () => {
  it('times each step from the minutes its name ends with, and the row shows them', () => {
    const r = rig()
    const meta = started(r, 'a')
    estimate(r, 'a', [40, 20, 10])
    const eta = r.etas.eta(meta)!
    expect(eta.steps!.map((s) => [s.name, s.status, s.minutes])).toEqual([
      ['Build the estimator', 'in_progress', 40],
      ['Prove it against history', 'pending', 20],
      ['Land with merge_branch', 'pending', 10]
    ])
    expect(eta.step?.name).toBe('Build the estimator')
    expect(eta.basis.from).toBe('estimates')
    // The steps end in order and the last at the result.
    const ats = eta.steps!.map((s) => s.at!)
    expect(ats[0]).toBeLessThan(ats[1])
    expect(ats[2]).toBeLessThanOrEqual(eta.at)
    expect(eta.at).toBeGreaterThan(r.clock.now)
  })

  it('learns how the estimate ran when the step ends, and keeps the sample across a restart', () => {
    const r = rig()
    started(r, 'a')
    estimate(r, 'a', [10, 10, 10])
    r.row('a', 31, { type: 'tool-call', callId: 'u1', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } })
    // Ten minutes said one minute in; it ran thirty more.
    expect(r.etas.model.get('ratio/build/opus')?.n).toBe(1)
    expect(Math.exp(r.etas.model.get('ratio/build/opus')!.mean)).toBeCloseTo(3, 1)
    const again = rig({}, r.db)
    expect(again.etas.model.get('ratio/build/opus')?.n).toBeCloseTo(1, 1)
  })

  it('reads the estimates back from the thread rows after a restart', async () => {
    const r = rig()
    const meta = started(r, 'a')
    estimate(r, 'a', [40, 20, 10])
    const again = rig({ readRows: async (id) => r.stored.get(id) ?? [] })
    again.metas.set('a', meta)
    again.clock.now = r.clock.now
    expect(again.etas.eta(meta)).toBeNull()
    await again.etas.ensure('a')
    expect(again.etas.eta(meta)!.steps!.map((s) => s.minutes)).toEqual([40, 20, 10])
  })

  it('tells a thread the time the board shows when it posts a status, and when its sentence names another', () => {
    const r = rig()
    const meta = started(r, 'a')
    estimate(r, 'a', [40, 20, 10])
    const eta = r.etas.eta(meta)!
    expect(r.etas.statusNote(meta, 'The estimator is built; proving it next.')).toMatch(/^ The board shows your result about \d{1,2}:\d{2} [AP]M Central\.$/)
    // It is 3:01 PM Central: 1:00 PM is hours before the board's time and outside its range.
    expect(eta.low).toBeGreaterThan(T0)
    expect(r.etas.statusNote(meta, 'All done by 1:00 PM.')).toMatch(/^ But it names 1:00 PM, and the board shows your result about .+ Central: post it again with the board's time, or say why yours differs\.$/)
    // No time for it: nothing is added.
    expect(r.etas.statusNote({ ...meta, status: 'idle' } as SessionMeta, 'Done.')).toBe('')
    expect(r.etas.statusNote({ ...meta, parentId: 'p' } as SessionMeta, 'Done.')).toBe('')
  })

  it('tells a master its batch finish when it posts', () => {
    const r = rig()
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    expect(r.etas.statusNote(r.metas.get('m')!, 'Half the threads are in.')).toBe('')
    r.etas.batch('m')
    expect(r.etas.statusNote(r.metas.get('m')!, 'Half the threads are in.')).toMatch(/^ The board shows the batch done about .+ Central\.$/)
  })
})

describe('a thread time on the host', () => {
  it('gives a thread that named no minutes a time from threads like it, and none to one at rest', () => {
    const r = rig()
    const meta = started(r, 'a')
    const eta = r.etas.eta(meta)!
    expect(eta.basis.from).toBe('history')
    expect(eta.at).toBeGreaterThan(r.clock.now)
    r.row('a', 5, { type: 'status', status: 'idle' })
    expect(r.etas.eta({ ...meta, status: 'idle' } as SessionMeta)).toBeNull()
  })

  it('counts the gate queue behind it', () => {
    const r = rig()
    const meta = started(r, 'a')
    r.etas.gateRan(9 * MIN)
    r.etas.gateRan(11 * MIN)
    r.etas.gateRan(10 * MIN)
    expect(r.etas.gateEach()).toBe(10 * MIN)
    r.gate.set('a', 2)
    expect(r.etas.eta(meta)!.basis.waits).toEqual([{ kind: 'gate-queue', ms: 20 * MIN, ahead: 2 }])
  })

  it('starts a thread stopped on a limit at the reset, and has no time once the host resumes it no more', () => {
    const r = rig()
    const meta = started(r, 'a')
    r.row('a', 5, { type: 'status', status: 'idle' })
    const failure = { kind: 'rate_limited', summary: 'out', limit: { resetsAt: r.clock.now + 90 * MIN }, resume: { made: 0, state: 'owed' } }
    const stopped = { ...meta, status: 'idle', failure } as unknown as SessionMeta
    const eta = r.etas.eta(stopped)!
    expect(eta.basis.waits?.[0]).toMatchObject({ kind: 'limit', until: r.clock.now + 90 * MIN })
    expect(minutes(r, eta.at)).toBeGreaterThan(90)
    expect(r.etas.eta({ ...stopped, failure: { ...failure, resume: { made: 3, state: 'spent' } } } as unknown as SessionMeta)).toBeNull()
  })

  it('says late when the time shown passes with no result, and never shows a time in the past', () => {
    const r = rig()
    const meta = started(r, 'a')
    estimate(r, 'a', [5, 5, 5])
    const first = r.etas.eta(meta)!
    r.clock.now = first.at + 25 * MIN
    const late = r.etas.eta(meta)!
    expect(late.late).toBe(25 * MIN)
    expect(late.at).toBeGreaterThan(r.clock.now)
    expect(r.etas.metaEta('a')).toMatchObject({ late: 25 * MIN, step: 'Build the estimator' })
  })

  it('stops the worked clock at a pause that no row carried, and starts it at the resume', () => {
    const r = rig()
    started(r, 'a')
    r.clock.now = T0 + 5 * MIN
    r.set('a', { status: 'paused' })
    // An hour paused, then on again: the registry writes these statuses itself, outside the feed of rows.
    r.clock.now = T0 + 65 * MIN
    r.set('a', { status: 'running' })
    r.clock.now = T0 + 70 * MIN
    expect(r.etas.workedOf('a')).toBe(10 * MIN)
  })

  it('installs no track from a read that failed, and reads again at the next ask', async () => {
    let fail = true
    const r = rig()
    const meta = started(r, 'a')
    const again = rig({
      readRows: async (id) => {
        if (fail) throw new Error('reader down')
        return r.stored.get(id) ?? []
      }
    })
    again.metas.set('a', meta)
    again.clock.now = r.clock.now
    await again.etas.ensure('a')
    expect(again.etas.workedOf('a')).toBeNull()
    fail = false
    await again.etas.ensure('a')
    expect(again.etas.eta(meta)!.steps).toHaveLength(3)
  })

  it('learns from a row that landed while its thread was being read, once', async () => {
    let release!: () => void
    const gate = new Promise<void>((ok) => (release = ok))
    let gated = false
    const r: Rig = rig({
      readRows: async (id) => {
        if (gated) await gate
        return r.stored.get(id) ?? []
      }
    })
    started(r, 'a')
    // The host forgets the thread (a restart would), then reads it again while a step ends.
    r.etas.forget(['a'])
    gated = true
    const reading = r.etas.ensure('a')
    const before = r.etas.model.get('step/build/opus')?.n ?? 0
    // The row is in what the read returns and in the live feed: it is folded once, and it teaches.
    r.row('a', 9, { type: 'tool-call', callId: 'u1', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } })
    expect(r.etas.model.get('step/build/opus')?.n ?? 0).toBe(before)
    release()
    await reading
    expect(r.etas.model.get('step/build/opus')!.n).toBe(before + 1)
    expect(r.etas.eta(r.metas.get('a')!)!.steps).toHaveLength(2)
  })

  it('takes a pause that came while its rows were being read, at the time the pause gives', async () => {
    let release!: () => void
    const gate = new Promise<void>((ok) => (release = ok))
    let gated = false
    const r: Rig = rig({
      readRows: async (id) => {
        if (gated) await gate
        return r.stored.get(id) ?? []
      }
    })
    started(r, 'a')
    r.etas.forget(['a'])
    gated = true
    const reading = r.etas.ensure('a')
    r.clock.now = T0 + 5 * MIN
    r.set('a', { status: 'paused', pausedAt: T0 + 5 * MIN } as Partial<SessionMeta>)
    release()
    await reading
    // An hour paused, then on again.
    r.clock.now = T0 + 65 * MIN
    r.set('a', { status: 'running' })
    r.clock.now = T0 + 70 * MIN
    expect(r.etas.workedOf('a')).toBe(10 * MIN)
  })

  it('learns from the very row that first made it read the thread', async () => {
    const r = rig()
    started(r, 'a')
    r.etas.forget(['a'])
    const before = r.etas.model.get('step/build/opus')?.n ?? 0
    r.row('a', 9, { type: 'tool-call', callId: 'u1', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } })
    await r.etas.ensure('a')
    expect(r.etas.model.get('step/build/opus')!.n).toBe(before + 1)
  })

  it('keeps what is left of its own check once the check runs', () => {
    const r = rig({ gateRunning: (id) => (id === 'a' ? 2 * MIN : null) })
    const meta = started(r, 'a')
    r.etas.gateRan(10 * MIN)
    const eta = r.etas.eta(meta)!
    expect(eta.at).toBeGreaterThanOrEqual(r.clock.now + 8 * MIN)
  })

  it('never throws into the registry: a failure inside is swallowed and the next row still folds', () => {
    const r = rig()
    started(r, 'a')
    r.db.exec('DROP TABLE eta_samples')
    const warn = console.warn
    console.warn = () => undefined
    try {
      expect(() => r.row('a', 9, { type: 'tool-call', callId: 'u1', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } })).not.toThrow()
      r.db.exec('DROP TABLE eta_planned')
      r.meta('m', { isMaster: true } as Partial<SessionMeta>)
      expect(() => r.etas.tick()).not.toThrow()
    } finally {
      console.warn = warn
    }
    expect(r.etas.eta(r.metas.get('a')!)!.steps).toHaveLength(2)
  })

  it('drops the track of an archived thread', () => {
    const r = rig()
    started(r, 'a')
    r.set('a', { archived: true })
    expect(r.etas.workedOf('a')).toBeNull()
  })

  it('has nothing for a subagent or an archived thread', () => {
    const r = rig()
    const meta = started(r, 'a')
    expect(r.etas.eta({ ...meta, parentId: 'p' } as SessionMeta)).toBeNull()
    expect(r.etas.thread({ ...meta, archived: true } as SessionMeta)).toBeNull()
  })
})

describe('a batch on the host', () => {
  const batch = (r: Rig): void => {
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    started(r, 'a', { masterId: 'm', title: 'The status feed' } as Partial<SessionMeta>)
    started(r, 'b', { masterId: 'm', title: 'The estimates' } as Partial<SessionMeta>)
  }

  it('gives the board each thread time and the batch finish, later than either thread middle', () => {
    const r = rig()
    batch(r)
    r.steps.set('m', [{ id: 'gate', name: 'Gate', kind: 'gate', status: 'pending', detail: '', at: null, log: [] }])
    const board = r.etas.board('m')
    expect([...board.threads.keys()].sort()).toEqual(['a', 'b'])
    const last = Math.max(board.threads.get('a')!.at, board.threads.get('b')!.at)
    expect(board.batch.finish!.at).toBeGreaterThan(last)
    expect(board.batch.coming.map((c) => [c.kind, c.title])).toEqual([['step', 'Gate']])
    expect(board.batch.coming[0].startAt).toBeGreaterThanOrEqual(last)
  })

  it('times a queued thread from when its sibling is due', () => {
    const r = rig()
    batch(r)
    const queued = r.meta('c', { masterId: 'm', status: 'queued', after: 'a', title: 'The phone' } as Partial<SessionMeta>)
    const eta = r.etas.eta(queued)!
    expect(eta.startAt).toBe(r.etas.eta(r.metas.get('a')!)!.at)
    expect(eta.at).toBeGreaterThan(eta.startAt!)
    expect(eta.basis.waits?.[0].kind).toBe('sibling')
  })

  it('has no finish while a thread out has no time', () => {
    const r = rig()
    batch(r)
    r.meta('stuck', { masterId: 'm', status: 'error' } as Partial<SessionMeta>)
    expect(r.etas.batch('m').finish).toBeUndefined()
  })

  it('has no finish while a step has failed and others wait behind it', () => {
    const r = rig()
    batch(r)
    const step = (id: string, status: BatchStep['status']): BatchStep => ({ id, name: id, kind: id as BatchStep['kind'], status, detail: '', at: null, log: [] })
    r.steps.set('m', [step('gate', 'pending'), step('release', 'pending')])
    expect(r.etas.batch('m').finish).toBeDefined()
    r.steps.set('m', [step('gate', 'failed'), step('release', 'pending')])
    expect(r.etas.batch('m').finish).toBeUndefined()
  })

  it('leaves the land step to the threads: one that runs from the first landing does not stand in for them', () => {
    const r = rig()
    batch(r)
    const last = Math.max(r.etas.eta(r.metas.get('a')!)!.at, r.etas.eta(r.metas.get('b')!)!.at)
    r.steps.set('m', [{ id: 'land', name: 'Land', kind: 'land', status: 'running', startedAt: r.clock.now, detail: '', at: null, log: [] }])
    const b = r.etas.batch('m')
    expect(b.coming).toEqual([])
    expect(b.finish!.at).toBeGreaterThanOrEqual(last)
  })

  it('counts the batch threads on other hosts: with a time from their host, and holding the finish open without one', async () => {
    let times: Record<string, never> | Record<string, { at: number; low: number; high: number; asOf: number; basis: { from: 'history'; samples: number } }> = {}
    const far = [{ id: 'mac:x', title: 'The iOS proof', status: 'running' }]
    const r = rig({ farKnown: () => far, farTimes: async () => ({ times, answered: ['mac'] }) })
    batch(r)
    // Known at the first look, before its host has answered: no finish, never one that leaves it out.
    expect(r.etas.batch('m').finish).toBeUndefined()
    const at = r.clock.now + 600 * MIN
    times = { 'mac:x': { at, low: at - 60 * MIN, high: at + 120 * MIN, asOf: r.clock.now, basis: { from: 'history', samples: 3 } } }
    r.etas.tick()
    await Promise.resolve()
    await Promise.resolve()
    expect(r.etas.batch('m').finish!.at).toBeGreaterThanOrEqual(at)
    // It stopped: the batch's end waits on it, and the time its host gave while it worked says nothing now.
    far[0].status = 'stopped'
    expect(r.etas.batch('m').finish).toBeUndefined()
    far[0].status = 'idle'
    expect(r.etas.batch('m').finish).toBeDefined()
  })

  it('starts a thread waiting for a slot when the host has one, and gives it no time when the host is full of threads it cannot time', () => {
    const full = rig({ slots: () => ({ cap: 2, running: 2 }) })
    full.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    const q = full.meta('q', { masterId: 'm', status: 'queued', title: 'Waiting' } as Partial<SessionMeta>)
    expect(full.etas.eta(q)).toBeNull()
    expect(full.etas.batch('m').finish).toBeUndefined()
    const free = rig({ slots: () => ({ cap: 2, running: 1 }) })
    free.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    const q2 = free.meta('q', { masterId: 'm', status: 'queued', title: 'Waiting' } as Partial<SessionMeta>)
    expect(free.etas.eta(q2)!.startAt).toBe(free.clock.now)
  })

  it('counts the landing pass of a batch that lands all at once, once every thread has its result', () => {
    const r = rig()
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    r.meta('a', { masterId: 'm', status: 'done' } as Partial<SessionMeta>)
    r.steps.set('m', [
      { id: 'land', name: 'Land', kind: 'land', status: 'running', startedAt: r.clock.now - 180 * MIN, detail: '', at: null, log: [] },
      { id: 'gate', name: 'Gate', kind: 'gate', status: 'pending', detail: '', at: null, log: [] }
    ])
    const b = r.etas.batch('m')
    expect(b.coming.map((c) => c.stepKind)).toEqual(['land', 'gate'])
    // The pass is timed from now, when it was first seen, not from the first branch held three hours ago.
    expect(b.coming[0].startAt).toBe(r.clock.now)
    expect(b.finish!.at).toBeGreaterThan(r.clock.now + 12 * MIN)
  })

  it('starts a batch step that waits its turn on the gate queue after the runs ahead', () => {
    const r = rig({ stepQueue: (label) => (label === 'Gate m' ? { ahead: 2 } : null) })
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    r.meta('a', { masterId: 'm', status: 'done' } as Partial<SessionMeta>)
    r.etas.gateRan(10 * MIN)
    r.steps.set('m', [{ id: 'gate', name: 'Gate', kind: 'gate', status: 'running', startedAt: r.clock.now - 30 * MIN, detail: '', at: null, log: [] }])
    const gate = r.etas.batch('m').coming[0]
    expect(gate.eta!.basis.waits).toEqual([{ kind: 'gate-queue', ms: 20 * MIN }])
    expect(gate.eta!.at).toBe(r.clock.now + 32 * MIN)
  })

  it('keeps the finish of a batch whose master has named threads and started none', () => {
    const r = rig({ openMasters: () => [] })
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'idle' } as Partial<SessionMeta>)
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'The first thread', minutes: 60 }] })
    expect(r.etas.finishShown('m')).not.toBeNull()
    r.etas.tick()
    expect(r.etas.finishShown('m')).not.toBeNull()
  })

  it('lets a thread on another host take one planned entry, once', () => {
    const far: { id: string; title: string; status: string }[] = []
    const r = rig({ farKnown: () => far, farTimes: async () => ({ times: {}, answered: ['mac'] }) })
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Review ETAs host' }, { title: 'Review ETAs' }] })
    far.push({ id: 'mac:x', title: 'Review ETAs host', status: 'running' })
    r.etas.tick()
    r.etas.tick()
    // It took the entry with its own words; the next look does not take the other, which its title also holds.
    expect(r.etas.plannedOf('m').map((p) => p.title)).toEqual(['Review ETAs'])
    // The master sends its whole list again: the one a thread took is not planned twice, the other stays.
    expect(r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Review ETAs host' }, { title: 'Review ETAs' }] })).toMatch(/^noted: 1 planned thread \(1 already started\)/)
    expect(r.etas.plannedOf('m').map((p) => p.title)).toEqual(['Review ETAs'])
  })

  it('leaves a planned entry planned, and the thread unbound, when the list cannot be written', () => {
    const r = rig()
    batch(r)
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'The phone board', minutes: 90 }] })
    r.db.exec('DROP TABLE eta_planned')
    const warn = console.warn
    console.warn = () => undefined
    try {
      r.meta('p', { masterId: 'm', status: 'queued', title: 'The phone board' } as Partial<SessionMeta>)
      r.set('p', {})
    } finally {
      console.warn = warn
    }
    expect(r.etas.plannedOf('m').map((p) => p.title)).toEqual(['The phone board'])
  })

  describe('plan_threads', () => {
    it('is the master alone', () => {
      const r = rig()
      batch(r)
      expect(r.etas.planThreads(r.metas.get('a')!, { threads: [] })).toBe('refused: only a master names the threads it will start.')
      expect(r.etas.planThreads(r.metas.get('m')!, { threads: [{ minutes: 5 }] })).toBe('refused: every planned thread needs a title.')
      expect(r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'x', minutes: -2 }] })).toMatch(/^refused: "x": minutes/)
    })

    it('puts what the master will start on the board as what is coming, each with a time, and the finish counts it', () => {
      const r = rig()
      batch(r)
      const before = r.etas.batch('m').finish!.at
      const answer = r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'The phone board', type: 'implementation', minutes: 240, after: ['The estimates'] }] })
      expect(answer.split('\n')[0]).toMatch(/^noted: 1 planned thread\. The batch is expected done about .+ Central: every thread by about .+ [AP]M\.$/)
      expect(answer.split('\n')[1]).toMatch(/^- The phone board: starts about .+, done about .+$/)
      const coming = r.etas.batch('m').coming
      expect(coming).toHaveLength(1)
      expect(coming[0]).toMatchObject({ kind: 'planned', title: 'The phone board', threadType: 'implementation', after: ['The estimates'] })
      expect(coming[0].startAt).toBe(r.etas.eta(r.metas.get('b')!)!.at)
      expect(r.etas.batch('m').finish!.at).toBeGreaterThan(before)
      expect(r.etas.plannedOf('m')).toHaveLength(1)
    })

    it('drops an entry when a thread with its title starts, so nothing shows twice, and keeps the list across a restart', () => {
      const r = rig()
      batch(r)
      r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'The phone board', minutes: 90 }, { title: 'Docs sweep', minutes: 30 }] })
      expect(rig({}, r.db).etas.plannedOf('m').map((p) => p.title)).toEqual(['The phone board', 'Docs sweep'])
      r.meta('p', { masterId: 'm', status: 'queued', title: 'DP P2 The phone board' } as Partial<SessionMeta>)
      r.set('p', {})
      expect(r.etas.plannedOf('m').map((p) => p.title)).toEqual(['Docs sweep'])
      expect(rig({}, r.db).etas.plannedOf('m').map((p) => p.title)).toEqual(['Docs sweep'])
    })

    it('takes the entry with the same words over one that merely holds them, and none where two could be meant', () => {
      const r = rig()
      batch(r)
      r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Rebuild API' }, { title: 'Build API' }, { title: 'Phone board' }, { title: 'Phone board, part two' }] })
      r.meta('x', { masterId: 'm', status: 'queued', title: 'Build API' } as Partial<SessionMeta>)
      r.set('x', {})
      expect(r.etas.plannedOf('m').map((p) => p.title)).toEqual(['Rebuild API', 'Phone board', 'Phone board, part two'])
      r.meta('y', { masterId: 'm', status: 'queued', title: 'DP Phone board, part two, again' } as Partial<SessionMeta>)
      r.set('y', {})
      expect(r.etas.plannedOf('m')).toHaveLength(3)
    })

    it('says which name an entry waits for matches nothing, and gives it no time', () => {
      const r = rig()
      batch(r)
      const answer = r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'The phone board', minutes: 60, after: ['A thread nobody named'] }] })
      expect(answer).toContain('The batch has no finish time yet: "The phone board" has no time.')
      expect(answer).toContain('- The phone board: no time yet: it waits for "A thread nobody named", which names no thread of this batch and no planned one')
    })

    it("keeps a master's minutes as it gave them, and says what the finish is made of so the answer adds up", () => {
      const r = rig()
      batch(r)
      r.steps.set('m', [{ id: 'gate', name: 'Gate', kind: 'gate', status: 'pending', detail: '', at: null, log: [] }])
      // The master's own case: a chain, each far longer than threads of its type usually run.
      const answer = r.etas.planThreads(r.metas.get('m')!, {
        threads: [
          { title: 'P2 the phone half', minutes: 300, after: ['The status feed', 'The estimates'] },
          { title: 'R1 first review pass', minutes: 600, after: ['P2 the phone half'] },
          { title: 'R2 second review pass', minutes: 1440, after: ['R1 first review pass'] },
          { title: 'Z1 docs sweep', minutes: 120, after: ['R2 second review pass'] }
        ]
      })
      const coming = r.etas.batch('m').coming
      const of = (title: string) => coming.find((c) => c.title.startsWith(title))!
      for (const [title, mins] of [['P2', 300], ['R1', 600], ['R2', 1440], ['Z1', 120]] as const) expect(Math.round((of(title).eta!.at - of(title).startAt!) / MIN)).toBe(mins)
      expect(of('R1').startAt).toBe(of('P2').eta!.at)
      // The threads are all done when the last of the chain is, then the gate: 12 minutes.
      const finish = r.etas.batch('m').finish!
      expect(of('Gate').startAt).toBe(of('Z1').eta!.at)
      expect(finish.at - of('Z1').eta!.at).toBe(12 * MIN)
      expect(answer.split('\n')[0]).toMatch(/^noted: 4 planned threads\. The batch is expected done about .+ Central: every thread by about .+, then Gate \(12 min\)\.$/)
      // A thread that starts under one of them keeps the master's minutes until it has a list of its own.
      const p2 = r.meta('p2', { masterId: 'm', status: 'queued', after: 'a', title: 'P2 the phone half' } as Partial<SessionMeta>)
      r.set('p2', {})
      const eta = r.etas.eta(p2)!
      expect(Math.round((eta.at - eta.startAt!) / MIN)).toBe(300)
    })

    it("corrects a master's minutes by how such minutes have run here, once three have been judged, and by nothing else", () => {
      const r = rig()
      batch(r)
      // Steps' own ratios say nothing of a master's minutes.
      const sample = (key: string, value: number): void => (r.etas as unknown as { sample(key: string, value: number): void }).sample(key, value)
      for (let i = 0; i < 30; i++) sample('ratio/build/opus', 0.1)
      const length = (etas = r.etas): number => { etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Later', type: 'implementation', minutes: 100 }] }); const c = etas.batch('m').coming[0]; return Math.round((c.eta!.at - c.startAt!) / MIN) }
      expect(length()).toBe(100)
      sample('planRatio/implementation', 2)
      sample('planRatio/implementation', 2)
      expect(length()).toBe(100)
      sample('planRatio/implementation', 2)
      expect(length()).toBe(200)
      // After a restart three months on, the three still count as judged though together they weigh under one: the correction stands.
      r.clock.now += 90 * 24 * 3_600_000
      const later = rig({ now: () => r.clock.now, children: () => [...r.metas.values()].filter((m) => m.masterId === 'm') }, r.db)
      expect(length(later.etas)).toBe(200)
      // Samples kept under the first key, in the step ratios' tree, are read under their own.
      const old = new DatabaseSync(':memory:')
      old.exec(`CREATE TABLE eta_samples (at INTEGER NOT NULL, key TEXT NOT NULL, value REAL NOT NULL)`)
      for (let i = 0; i < 3; i++) old.prepare(`INSERT INTO eta_samples VALUES (?, 'ratio/thread/implementation', 3)`).run(T0)
      const moved = rig({}, old)
      expect(moved.etas.model.get('planRatio/implementation')?.n).toBeCloseTo(3, 1)
      expect(moved.etas.model.get('ratio/thread/implementation')).toBeUndefined()
    })

    it('never holds a finish before the time its own threads are all done', async () => {
      const at = (min: number) => ({ at: T0 + min * MIN, low: T0 + min * MIN - 30 * MIN, high: T0 + min * MIN + 60 * MIN, asOf: T0, basis: { from: 'history' as const, samples: 3 } })
      let times: Record<string, ReturnType<typeof at>> = { 'mac:x': at(600) }
      const r = rig({ farKnown: () => [{ id: 'mac:x', title: 'The iOS proof', status: 'running' }], farTimes: async () => ({ times, answered: ['mac'] }) })
      r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
      const tick = async (): Promise<void> => { r.etas.tick(); await Promise.resolve(); await Promise.resolve() }
      await tick()
      const first = r.etas.batch('m').finish!.at
      // Its host moves it twenty minutes out: inside what a shown finish is held over, yet the batch cannot be done before it.
      times = { 'mac:x': at(620) }
      await tick()
      const next = r.etas.batch('m').finish!.at
      expect(next).toBeGreaterThan(first)
      expect(next).toBeGreaterThanOrEqual(T0 + 620 * MIN)
    })

    it('says which of its steps runs and which is left once its threads are done', () => {
      const r = rig({ stepQueue: () => ({ running: 60_000 }) })
      r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
      r.meta('a', { masterId: 'm', status: 'done' } as Partial<SessionMeta>)
      r.steps.set('m', [
        { id: 'gate', name: 'Gate', kind: 'gate', status: 'running', startedAt: r.clock.now - MIN, detail: '', at: null, log: [] },
        { id: 'publish', name: 'Publish', kind: 'publish', status: 'pending', detail: '', at: null, log: [] }
      ])
      expect(r.etas.linesFor('m').at(-1)).toMatch(/: its threads are done; running: Gate; left: Publish\. Likely /)
    })

    it('never says a finish before its own parts when the master changes a plan: the time and its breakdown are one look', () => {
      const r = rig()
      batch(r)
      r.steps.set('m', [{ id: 'gate', name: 'Gate', kind: 'gate', status: 'pending', detail: '', at: null, log: [] }])
      const m = r.metas.get('m')!
      r.etas.planThreads(m, { threads: [{ title: 'Later', minutes: 300, after: ['The estimates'] }] })
      // Twenty minutes more: within what a shown finish is held over, and the breakdown must still add up.
      const answer = r.etas.planThreads(m, { threads: [{ title: 'Later', minutes: 320, after: ['The estimates'] }] })
      const b = r.etas.batch('m')
      const gate = b.coming.find((c) => c.kind === 'step')!
      expect(b.finish!.at).toBeGreaterThanOrEqual(gate.eta!.at)
      expect(answer.split('\n')[0]).toMatch(/then Gate \(12 min\)\.$/)
    })

    it('skips an entry whose thread already runs, and an empty list clears it', () => {
      const r = rig()
      batch(r)
      expect(r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'The estimates' }, { title: 'Docs sweep' }] })).toMatch(/^noted: 1 planned thread \(1 already started\)/)
      r.etas.planThreads(r.metas.get('m')!, { threads: [] })
      expect(r.etas.plannedOf('m')).toEqual([])
    })
  })

  it('tells the master of a time that moved by a quarter of what was left: a timeline fact and one line, never a wake', () => {
    const r = rig()
    batch(r)
    estimate(r, 'a', [20, 10, 10])
    r.etas.tick()
    expect(r.facts).toEqual([])
    expect(r.whispers).toEqual([])
    // The thread now says there are four hours in the step it is on.
    r.clock.now += MIN
    estimate(r, 'a', [240, 10, 10])
    r.etas.tick()
    const fact = r.facts.find((f) => f.entry.sessionId === 'a')!
    // The entry's text is the cause alone, with no clock time in it: the reader says the time in its own zone.
    expect(fact).toMatchObject({ masterId: 'm', entry: { sessionId: 'a', title: 'The status feed', why: 'estimate', text: 'it gave a new estimate' } })
    expect(fact.entry.eta as number).toBeGreaterThan(fact.entry.was as number)
    expect(r.whispers).toHaveLength(1)
    expect(r.whispers[0].masterId).toBe('m')
    expect(r.whispers[0].line).toMatch(/^<eta-moved>\nThe status feed: now about .+: it gave a new estimate \(was .+\)\n/)
    // Looked at again with nothing changed: nothing more is said.
    r.etas.tick()
    expect(r.whispers).toHaveLength(1)
  })

  it('starts a planned thread when the threads it waits for are at rest, their lists finished or not', () => {
    const r = rig()
    batch(r)
    r.steps.set('m', [{ id: 'gate', name: 'Gate', kind: 'gate', status: 'pending', detail: '', at: null, log: [] }])
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'P2 the phone half', minutes: 300, after: ['The status feed', 'The estimates'] }] })
    const p2 = () => r.etas.batch('m').coming.find((c) => c.title === 'P2 the phone half')!
    const before = p2().startAt!
    expect(before).toBeGreaterThan(r.clock.now)
    // Both end their turns: one merged and stopped with tasks still open in its list (a thread between slices), the other with every task done.
    for (const [i, id] of ['a', 'b'].entries()) {
      if (i) for (const task of ['1', '2', '3']) r.row(id, 20, { type: 'tool-call', callId: `d${task}`, name: 'TaskUpdate', input: { taskId: task, status: 'completed' } })
      r.row(id, 20, { type: 'status', status: 'idle' })
      r.set(id, { status: 'idle' })
    }
    // What it waited for is done: it can start now, and the batch's finish is its end and the step after it.
    expect(p2().startAt).toBe(r.clock.now)
    expect(minutes(r, p2().eta!.at)).toBe(300)
    const b = r.etas.batch('m')
    expect(b.coming.find((c) => c.kind === 'step')!.startAt).toBe(p2().eta!.at)
    expect(b.finish!.at).toBeGreaterThan(p2().eta!.at)
    expect(r.etas.board('m').threads.get('a')).toBeNull()
    // A message takes one up again: it has a time again, and the planned thread waits for it.
    r.row('a', 30, { type: 'user-text', text: 'One more slice.' })
    r.row('a', 30, { type: 'status', status: 'running' })
    r.set('a', { status: 'running' })
    expect(p2().startAt).toBeGreaterThan(r.clock.now)
  })

  it('gives the steps no time, and says who has none, while a thread it cannot time holds a planned one', () => {
    const r = rig()
    batch(r)
    r.steps.set('m', [
      { id: 'gate', name: 'Gate', kind: 'gate', status: 'pending', detail: '', at: null, log: [] },
      { id: 'release', name: 'Release', kind: 'release', status: 'pending', detail: '', at: null, log: [] }
    ])
    r.etas.gateRan(10 * MIN)
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'P2 the phone half', minutes: 300, after: ['The status feed', 'The estimates'] }] })
    // One stops on an error: it has no time, so what waits for it has no start.
    r.row('b', 20, { type: 'status', status: 'idle' })
    r.set('b', { status: 'idle', failure: { kind: 'error', message: 'The turn failed' } } as unknown as Partial<SessionMeta>)
    const b = r.etas.batch('m')
    expect(b.finish).toBeUndefined()
    expect(b.coming.map((c) => [c.title, c.eta?.at])).toEqual([['P2 the phone half', undefined], ['Gate', undefined], ['Release', undefined]])
    const lines = r.etas.linesFor('m')
    expect(lines.slice(1)).toEqual(['- not started: P2 the phone half', '- then Gate', '- then Release', 'The batch has no finish time yet: "The estimates", "P2 the phone half" have no time.'])
  })

  it('reads a landing that was archived as done, for a planned thread that waits for it by title, and only where the name means one', () => {
    const archived = [{ id: 'w', title: 'W1 the running commands' }]
    const r = rig({ archived: (masterId) => (masterId === 'm' ? archived : []) })
    batch(r)
    const plan = (after: string[]) => {
      r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'P2 the phone half', minutes: 300, after }] })
      return r.etas.batch('m').coming.find((c) => c.title === 'P2 the phone half')!
    }
    expect(plan(['The status feed', 'W1 the running commands']).startAt).toBe(r.etas.board('m').threads.get('a')!.at)
    expect(r.etas.batch('m').finish).toBeDefined()
    // A name that fits nothing, archived or not, still has no time.
    expect(plan(['A thread never named']).eta).toBeUndefined()
    expect(r.etas.batch('m').finish).toBeUndefined()
    // A thread still on the board wins its name over an archived landing of the same words: the plan waits for it.
    archived.push({ id: 'old', title: 'The status feed' })
    expect(plan(['The status feed']).startAt).toBe(r.etas.board('m').threads.get('a')!.at)
    // Two archived landings under the same words could each be meant: neither is taken.
    archived.push({ id: 'w2', title: 'w1 the running commands' })
    expect(plan(['W1 the running commands']).eta).toBeUndefined()
    // A name two live threads could each be meant by stays unresolved: no landing answers in their place.
    archived.length = 0
    archived.push({ id: 'old', title: 'The' })
    archived.push({ id: 'feed', title: 'Status' })
    r.set('a', { title: 'Search API UI' })
    r.set('b', { title: 'Search API backend' })
    archived.push({ id: 'api', title: 'Search API' })
    expect(plan(['Search API']).eta).toBeUndefined()
    // Two plans may each name one landing in their own words.
    archived.push({ id: 'done', title: 'DP K1 The key map' })
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'One', minutes: 10, after: ['The key map'] }, { title: 'Two', minutes: 10, after: ['K1 the key map'] }] })
    expect(r.etas.batch('m').coming.filter((c) => c.kind === 'planned').map((c) => c.startAt)).toEqual([r.clock.now, r.clock.now])
  })

  it('does not take a thread at rest for done where the batch would not: before its first message, cut off mid-turn, or with a subagent at work', () => {
    // The batch engine's own word (a turn completed, no landing in flight): a thread idle without one holds what waits for it.
    const notDone = new Set<string>()
    const r = rig({ done: (meta) => meta.status === 'done' || (meta.status === 'idle' && !meta.failure && !notDone.has(meta.id)) })
    batch(r)
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'P2 the phone half', minutes: 300, after: ['The status feed', 'The estimates'] }] })
    const p2 = () => r.etas.batch('m').coming.find((c) => c.title === 'P2 the phone half')!
    notDone.add('a')
    for (const id of ['a', 'b']) {
      r.row(id, 20, { type: 'status', status: 'idle' })
      r.set(id, { status: 'idle' })
    }
    expect(p2().eta).toBeUndefined()
    expect(r.etas.batch('m').finish).toBeUndefined()
    expect(r.etas.linesFor('m').at(-1)).toBe('The batch has no finish time yet: "The status feed", "P2 the phone half" have no time.')
    notDone.delete('a')
    expect(p2().startAt).toBe(r.clock.now)
    // With no word from the engine (this rig's default), a thread idle over a subagent still at work is watching it.
    const plain = rig()
    batch(plain)
    plain.etas.planThreads(plain.metas.get('m')!, { threads: [{ title: 'P2 the phone half', minutes: 300, after: ['The status feed'] }] })
    plain.row('a', 20, { type: 'status', status: 'idle' })
    plain.set('a', { status: 'idle', background: { agents: [{ id: 's1' }] } } as unknown as Partial<SessionMeta>)
    expect(plain.etas.batch('m').coming.find((c) => c.kind === 'planned')!.eta).toBeUndefined()
  })

  it('holds a planned thread and the finish for a thread on a host out of reach, whatever it last said', () => {
    const far = [{ id: 'mac:x', title: 'Mac proof', status: 'idle' } as { id: string; title: string; status: string; down?: boolean }]
    const r = rig({ farKnown: () => far, farTimes: async () => ({ times: {}, answered: ['mac'] }) })
    batch(r)
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'P2 the phone half', minutes: 300, after: ['Mac proof'] }] })
    const p2 = () => r.etas.batch('m').coming.find((c) => c.title === 'P2 the phone half')!
    // In reach and idle: done, the plan may start.
    expect(p2().startAt).toBe(r.clock.now)
    expect(r.etas.batch('m').finish).toBeDefined()
    // Its host drops: last heard idle is no word on where it stands.
    far[0].down = true
    expect(p2().eta).toBeUndefined()
    expect(r.etas.batch('m').finish).toBeUndefined()
    expect(r.etas.linesFor('m').at(-1)).toBe('The batch has no finish time yet: "Mac proof", "P2 the phone half" have no time.')
  })

  it('reads a prototype by its own state, never by what lets the batch end over it', () => {
    // The engine ends a batch over a prototype that waits on his pick; a thread named to wait for it has not got what it waits for.
    const r = rig({ done: () => true })
    batch(r)
    r.meta('proto', { masterId: 'm', title: 'Watch face looks', threadType: 'prototype', status: 'waiting' } as Partial<SessionMeta>)
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Build the face', minutes: 60, after: ['Watch face looks'] }] })
    const plan = () => r.etas.batch('m').coming.find((c) => c.kind === 'planned')!
    expect(plan().eta).toBeUndefined()
    // At rest after its turn: its looks are shown, and the plan may start.
    r.set('proto', { status: 'idle' })
    expect(plan().startAt).toBe(r.clock.now)
    // One that has never run is idle too, and has shown nothing: the engine says it has not started.
    const fresh = rig({ done: (meta) => meta.id !== 'proto' })
    batch(fresh)
    fresh.meta('proto', { masterId: 'm', title: 'Watch face looks', threadType: 'prototype', status: 'idle' } as Partial<SessionMeta>)
    fresh.etas.planThreads(fresh.metas.get('m')!, { threads: [{ title: 'Build the face', minutes: 60, after: ['Watch face looks'] }] })
    expect(fresh.etas.batch('m').coming.find((c) => c.kind === 'planned')!.eta).toBeUndefined()
  })

  it('does not stop the end for a check after a landing that failed: it is a report', () => {
    const r = rig({ eachLanding: () => ['smoke'] })
    batch(r)
    r.etas.gateRan(10 * MIN)
    r.steps.set('m', [
      { id: 'smoke', name: 'Smoke', kind: 'shell', status: 'failed', detail: '', at: null, log: [] },
      { id: 'gate', name: 'Gate', kind: 'gate', status: 'pending', detail: '', at: null, log: [] }
    ])
    const b = r.etas.batch('m')
    expect(b.coming.map((c) => [c.title, !!c.eta])).toEqual([['Gate', true]])
    expect(b.finish).toBeDefined()
  })

  it('keeps a far thread away after its host comes back until that host has answered a read begun since', async () => {
    const far = [{ id: 'mac:x', title: 'Mac proof', status: 'running', down: true } as { id: string; title: string; status: string; down?: boolean }]
    let answer: Record<string, unknown> = {}
    let failing = false
    const r = rig({ farKnown: () => far, farTimes: async () => ({ times: { ...answer } as never, answered: failing ? [] : ['mac'] }) })
    batch(r)
    const eta = { at: r.clock.now + 50 * MIN, low: r.clock.now + 40 * MIN, high: r.clock.now + 90 * MIN, asOf: r.clock.now, basis: { from: 'history', samples: 5 } }
    answer = { 'mac:x': eta }
    r.etas.tick()
    await Promise.resolve()
    await Promise.resolve()
    // Its host is out of reach: no time, and no finish.
    expect(r.etas.batch('m').finish).toBeUndefined()
    // The link is back, but nothing has been read over it yet: what was kept is from before the drop.
    delete far[0].down
    expect(r.etas.batch('m').finish).toBeUndefined()
    // A read its host does not answer says nothing: it stays away.
    failing = true
    r.etas.tick()
    await Promise.resolve()
    await Promise.resolve()
    expect(r.etas.batch('m').finish).toBeUndefined()
    // A look reads its host, and the answer is word from after the drop.
    failing = false
    r.etas.tick()
    await Promise.resolve()
    await Promise.resolve()
    expect(r.etas.batch('m').finish).toBeDefined()
    // The same holds for one last heard idle: it is not done until its host has answered.
    far[0] = { id: 'mac:x', title: 'Mac proof', status: 'idle', down: true }
    answer = {}
    expect(r.etas.batch('m').finish).toBeUndefined()
    delete far[0].down
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'After the proof', minutes: 30, after: ['Mac proof'] }] })
    expect(r.etas.batch('m').coming.find((c) => c.kind === 'planned')!.eta).toBeUndefined()
    r.etas.tick()
    await Promise.resolve()
    await Promise.resolve()
    expect(r.etas.batch('m').coming.find((c) => c.kind === 'planned')!.startAt).toBe(r.clock.now)
    // It started again while the link was down: back in reach, this host's record still says idle, yet its host
    // gives it a time. The two are at odds, so it stays away until the record says it works.
    far[0] = { id: 'mac:x', title: 'Mac proof', status: 'idle', down: true }
    expect(r.etas.batch('m').coming.find((c) => c.kind === 'planned')!.eta).toBeUndefined()
    delete far[0].down
    answer = { 'mac:x': eta }
    r.etas.tick()
    await Promise.resolve()
    await Promise.resolve()
    expect(r.etas.batch('m').coming.find((c) => c.kind === 'planned')!.eta).toBeUndefined()
    far[0].status = 'running'
    r.etas.tick()
    await Promise.resolve()
    await Promise.resolve()
    expect(r.etas.batch('m').coming.find((c) => c.kind === 'planned')!.startAt).toBe(eta.at)
  })

  describe('why a batch has no finish (the design council, round 6)', () => {
    const master = (r: Rig): void => void r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    /** The board's answer from a look made now (an answer within a second of the last look reads that look). */
    const board = (r: Rig) => (r.etas.batch('m'), r.etas.board('m'))
    const gateStep = (): BatchStep => ({ id: 'gate', name: 'Gate', kind: 'gate', status: 'pending', detail: '', at: null, log: [] })

    it('says what holds the finish open, by name: the thread at the root of it, a failed step, and nothing with nothing left', () => {
      const r = rig({ slots: () => ({ cap: 4, running: 0 }) })
      master(r)
      // One thread waits on him (no time), one waits to start after it, one works with a time of its own.
      r.meta('ipad', { masterId: 'm', status: 'waiting', title: 'iPad layout' } as Partial<SessionMeta>)
      r.meta('q', { masterId: 'm', status: 'queued', after: 'ipad', title: 'Conflict screen' } as Partial<SessionMeta>)
      started(r, 'a', { masterId: 'm', title: 'Search offline' } as Partial<SessionMeta>)
      estimate(r, 'a', [40, 15, 5])
      const held = board(r).batch
      expect(held.finish).toBeUndefined()
      // The root alone is named: what waits behind it has no time for the same reason.
      expect(held.heldBy).toEqual({ title: 'iPad layout', more: 0, why: 'no-time' })
      // A second thread out with no time is counted.
      r.meta('b', { masterId: 'm', status: 'paused', title: 'Sync status bar' } as Partial<SessionMeta>)
      expect(board(r).batch.heldBy).toEqual({ title: 'iPad layout', more: 1, why: 'no-time' })
      // With every thread timed again, a finish stands and no reason is said.
      r.set('ipad', { status: 'done' })
      r.set('b', { status: 'done' })
      const timed = board(r).batch
      expect(timed.finish).toBeDefined()
      expect(timed.heldBy).toBeUndefined()
      // A failed end step holds it by its own name.
      r.steps.set('m', [{ ...gateStep(), status: 'failed' }, { id: 'release', name: 'Release', kind: 'release', status: 'pending', detail: '', at: null, log: [] }])
      const stuck = board(r).batch
      expect(stuck.finish).toBeUndefined()
      expect(stuck.heldBy).toEqual({ title: 'Gate', more: 0, why: 'failed' })
    })

    it('names the missing prerequisite of a plan, once, where the planned threads have their own minutes', () => {
      const r = rig()
      master(r)
      // iPad layout waits for a Foundation that is no thread here; Sync status waits for iPad layout.
      r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'iPad layout', minutes: 60, after: ['Foundation'] }, { title: 'Sync status', minutes: 30, after: ['iPad layout'] }] })
      const b = board(r).batch
      expect(b.finish).toBeUndefined()
      expect(b.heldBy).toEqual({ title: 'Foundation', more: 0, why: 'missing' })
      // Two names nothing answers to are two causes; the same name written twice is one.
      const plan = (threads: { title: string; minutes: number; after?: string[] }[]) => {
        r.etas.planThreads(r.metas.get('m')!, { threads })
        return board(r).batch.heldBy
      }
      expect(plan([{ title: 'iPad layout', minutes: 60, after: ['Foundation', 'Fixtures'] }])).toEqual({ title: 'Foundation', more: 1, why: 'missing' })
      expect(plan([{ title: 'iPad layout', minutes: 60, after: ['Foundation'] }, { title: 'Phone layout', minutes: 60, after: ['foundation'] }])).toEqual({ title: 'Foundation', more: 0, why: 'missing' })
    })

    it('says no reason where the cause has no sure name: a name two threads could be meant by, plans that wait on each other', () => {
      const r = rig()
      master(r)
      r.meta('fi', { masterId: 'm', status: 'done', title: 'Foundation for iPad' } as Partial<SessionMeta>)
      r.meta('fa', { masterId: 'm', status: 'done', title: 'Foundation for Android' } as Partial<SessionMeta>)
      r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'iPad layout', minutes: 60, after: ['Foundation'] }] })
      const two = board(r).batch
      expect(two.finish).toBeUndefined()
      expect(two.heldBy).toBeUndefined()
      r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'iPad layout', minutes: 60, after: ['Sync status'] }, { title: 'Sync status', minutes: 30, after: ['iPad layout'] }] })
      const ring = board(r).batch
      expect(ring.finish).toBeUndefined()
      expect(ring.heldBy).toBeUndefined()
    })

    it('calls no name missing that two archived landings of the batch could each be meant by', () => {
      const r = rig({ archived: () => [{ id: 'a1', title: 'Foundation' }, { id: 'a2', title: 'foundation' }] })
      master(r)
      r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'iPad layout', minutes: 60, after: ['Foundation'] }] })
      const b = board(r).batch
      expect(b.finish).toBeUndefined()
      expect(b.heldBy).toBeUndefined()
    })

    it('counts a thread waiting behind another with no start as no second cause', () => {
      // One slot, held by work outside the batch that has no time: Foundation waits for it, iPad layout for Foundation.
      const r = rig({ slots: () => ({ cap: 1, running: 1 }) })
      master(r)
      r.meta('f', { masterId: 'm', status: 'queued', title: 'Foundation', createdAt: T0 + 1 } as Partial<SessionMeta>)
      r.meta('i', { masterId: 'm', status: 'queued', after: 'f', title: 'iPad layout', createdAt: T0 + 2 } as Partial<SessionMeta>)
      expect(board(r).batch.heldBy).toEqual({ title: 'Foundation', more: 0, why: 'no-time' })
    })
  })
  it("tells a board that read a batch's times of its close, though no push ever reached it", () => {
    const open = ['m']
    const r = rig({ openMasters: () => open })
    batch(r)
    const sent: unknown[] = []
    r.etas.onBatch((masterId, eta) => void (masterId === 'm' && sent.push(eta)))
    // The board's answer carried the times; the batch closes before a look has pushed any.
    expect(r.etas.batchEta('m').finish).toBeDefined()
    open.length = 0
    r.etas.tick()
    expect(sent).toEqual([{ coming: [] }])
  })

  it("tells a board when its batch closes: no finish and nothing coming, once", () => {
    const open = ['m']
    const r = rig({ openMasters: () => open })
    batch(r)
    const sent: unknown[] = []
    r.etas.onBatch((masterId, eta) => void (masterId === 'm' && sent.push(eta)))
    r.etas.tick()
    expect(sent).toHaveLength(1)
    open.length = 0
    r.etas.tick()
    r.etas.tick()
    expect(sent.slice(1)).toEqual([{ coming: [] }])
  })

  it("tells whoever follows a batch's finish when the time itself is another or goes, and nothing while it holds", () => {
    const r = rig()
    batch(r)
    const told: (number | null)[] = []
    r.etas.onFinish((masterId, eta) => void (masterId === 'm' && told.push(eta?.at ?? null)))
    r.etas.tick()
    expect(told).toEqual([r.etas.finishShown('m')!.at])
    // Looked at again with the time as it is said unchanged: nothing is said.
    r.etas.tick()
    r.etas.tick()
    expect(told).toHaveLength(1)
    // A thread gives estimates that move the finish: said once, with the new time.
    estimate(r, 'a', [400, 200, 100])
    r.etas.tick()
    expect(told).toHaveLength(2)
    expect(told[1]).toBe(r.etas.finishShown('m')!.at)
    expect(told[1]).not.toBe(told[0])
    // Both threads done: the batch has no finish, and its followers hear so once.
    for (const id of ['a', 'b']) r.set(id, { status: 'done' })
    r.etas.tick()
    r.etas.tick()
    expect(told).toEqual([told[0], told[1], null])
  })

  it('gives a master its batch times in a few lines for a report', () => {
    const r = rig()
    batch(r)
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Docs sweep', minutes: 30 }] })
    const lines = r.etas.linesFor('m')
    expect(lines).toHaveLength(4)
    expect(lines[0]).toMatch(/^- The (status feed|estimates): on "Build the estimator", done about .+ [AP]M$/)
    expect(lines[2]).toMatch(/^- not started: Docs sweep: done about /)
    expect(lines[3]).toMatch(/^The batch is expected done about .+ Central: every thread by about .+\. Likely .+; the board shows this time\.$/)
    expect(r.etas.lineFor(r.metas.get('a')!)).toMatch(/^about .+ Central$/)
  })

  it('judges, when a run ends, the answers it gave nearest a quarter, half and three quarters of the run, each alike', () => {
    const r = rig()
    const meta = started(r, 'a')
    const n = (tree: string): number => ['a', 'b', 'c'].reduce((sum, k) => sum + (r.etas.model.get(`${tree}/list/${k}`)?.n ?? 0), 0)
    const before = n('calib')
    // Looked at every five minutes of a run that ends at two hours.
    for (let minute = 5; minute < 120; minute += 5) {
      r.clock.now = T0 + minute * MIN
      r.etas.eta(meta)
    }
    for (const id of ['1', '2', '3']) r.row('a', 119, { type: 'tool-call', callId: `d${id}`, name: 'TaskUpdate', input: { taskId: id, status: 'completed' } })
    r.row('a', 120, { type: 'status', status: 'idle' })
    // Three answers judged, one a mark, and each says which side of it the truth fell on.
    expect(n('calib') - before).toBe(3)
    const kept = r.db.prepare(`SELECT key FROM eta_samples WHERE key LIKE 'calib%' ORDER BY rowid`).all() as { key: string }[]
    expect(kept.filter((k) => k.key.startsWith('calib/'))).toHaveLength(3)
    expect(kept.filter((k) => /^calib(Up|Down)\/list\/[abc]\/w(0|15|60)$/.test(k.key))).toHaveLength(3)
    // Kept across a restart.
    const again = rig({}, r.db)
    expect(['a', 'b', 'c'].reduce((sum, k) => sum + (again.etas.model.get(`calib/list/${k}`)?.n ?? 0), 0) - before).toBeCloseTo(3, 0)
  })

  it('judges three answers of a six-minute run read every half minute, and none of a run under five minutes', () => {
    const n = (r: Rig): number => ['a', 'b', 'c'].reduce((sum, k) => sum + (r.etas.model.get(`calib/list/${k}`)?.n ?? 0), 0)
    const play = (minutes: number): number => {
      const r = rig()
      const meta = started(r, 'a')
      const before = n(r)
      for (let s = 90; s < minutes * 60; s += 30) {
        r.clock.now = T0 + s * 1_000
        r.etas.eta(meta)
      }
      for (const id of ['1', '2', '3']) r.row('a', minutes - 0.1, { type: 'tool-call', callId: `d${id}`, name: 'TaskUpdate', input: { taskId: id, status: 'completed' } })
      r.row('a', minutes, { type: 'status', status: 'idle' })
      return n(r) - before
    }
    expect(play(6)).toBe(3)
    // Eight minutes: the read at exactly two minutes is kept.
    expect(play(8)).toBe(3)
    expect(play(4)).toBe(0)
  })

  it('picks the answer nearest each mark, once, and none where no answer lies near', () => {
    const shots = [2, 10, 29, 31, 62, 88].map((m) => ({ worked: m * MIN }))
    expect(marksOf(shots, 120 * MIN).map((s) => s.worked / MIN)).toEqual([29, 62, 88])
    // A run looked at once, early: nothing near half or three quarters, and one answer is never judged twice.
    expect(marksOf([{ worked: 10 * MIN }], 40 * MIN).map((s) => s.worked / MIN)).toEqual([10])
    expect(marksOf([{ worked: 10 * MIN }], 300 * MIN)).toEqual([])
    expect(marksOf([], 60 * MIN)).toEqual([])
  })

  it('says so in a time whose review has no round limit', () => {
    const r = rig()
    const meta = r.meta('a')
    r.row('a', 0, { type: 'user-text', text: 'Build it, then council until both give 9, no limit.' })
    r.row('a', 0, { type: 'status', status: 'running' })
    r.row('a', 1, { type: 'tool-call', callId: 'c0', name: 'TaskCreate', input: { subject: 'Build it' } })
    r.row('a', 1, { type: 'tool-result', callId: 'c0', output: 'Task #1 created' })
    const open = r.etas.eta(meta)!
    expect(open.basis.noLimit).toBeGreaterThan(30 * MIN)
    expect(r.etas.eta(started(r, 'b'))!.basis.noLimit).toBeUndefined()
    // A later message sets a limit again: the far end comes back in at once, though the time is held.
    r.row('a', 2, { type: 'user-text', text: 'Change of plan: stop after 2 rounds.' })
    const capped = r.etas.eta(meta)!
    expect(capped.basis.noLimit).toBeUndefined()
    expect(open.high - capped.high).toBeGreaterThan(30 * MIN)
  })

  it('judges a run by the answers given in it alone: one left by a run that was given up is dropped', () => {
    const r = rig()
    const meta = started(r, 'a')
    const n = (): number => ['a', 'b', 'c'].reduce((sum, k) => sum + (r.etas.model.get(`calib/list/${k}`)?.n ?? 0), 0)
    const before = n()
    r.clock.now = T0 + 90 * MIN
    r.etas.eta(meta)
    // The run is given up with its list open; a new message starts a fresh list and a fresh run.
    r.row('a', 95, { type: 'status', status: 'idle' })
    r.row('a', 200, { type: 'user-text', text: 'x'.repeat(50), newPass: true })
    r.row('a', 200, { type: 'status', status: 'running' })
    r.row('a', 201, { type: 'tool-call', callId: 'n1', name: 'TaskCreate', input: { subject: 'Fix one thing' } })
    r.row('a', 201, { type: 'tool-result', callId: 'n1', output: 'Task #1 created' })
    r.clock.now = T0 + 203 * MIN
    r.etas.eta(meta)
    r.row('a', 210, { type: 'tool-call', callId: 'n2', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } })
    r.row('a', 211, { type: 'status', status: 'idle' })
    // One answer judged, the new run's (three minutes into its eleven): nothing of the ninety-minute one.
    expect(n() - before).toBe(1)
  })

  it('learns how long a batch step takes from one it saw end', () => {
    const r = rig()
    batch(r)
    const gate = (status: BatchStep['status'], more: Partial<BatchStep> = {}): BatchStep => ({ id: 'gate', name: 'Gate', kind: 'gate', status, detail: '', at: null, log: [], ...more })
    const usual = (): number => Math.exp(r.etas.model.get('bstep/gate')!.mean) / MIN
    expect(usual()).toBeCloseTo(12, 5)
    r.steps.set('m', [gate('running', { startedAt: r.clock.now })])
    r.etas.tick()
    r.steps.set('m', [gate('passed', { startedAt: r.clock.now, endedAt: r.clock.now + 4 * MIN })])
    r.etas.tick()
    expect(r.etas.model.get('bstep/gate')!.n).toBe(2)
    expect(usual()).toBeLessThan(12)
  })
})

describe('a thing of a known kind', () => {
  it('says how long a batch step, a check and a landing have been taking', () => {
    const r = rig()
    expect(r.etas.usual('step/gate')).toMatchObject({ median: 12 * MIN, samples: 1 })
    expect(r.etas.usual('gate')).toBeNull()
    r.etas.gateRan(8 * MIN)
    expect(r.etas.usual('gate')).toMatchObject({ median: 8 * MIN, samples: 1 })
    expect(r.etas.usual('landing')!.samples).toBeGreaterThan(0)
    expect(r.etas.usual('nonsense')).toBeNull()
    expect(r.etas.usual('ratio/build/opus')).toBeNull()
  })

  it('learns a command by its first words once it has ended three times', () => {
    const r = rig()
    r.meta('a')
    for (let i = 0; i < 3; i++) {
      expect(r.etas.usual('command/bun run typecheck')).toBeNull()
      r.row('a', i * 10, { type: 'tool-call', callId: `b${i}`, name: 'Bash', input: { command: 'cd /x && NODE_ENV=test bun run typecheck 2>&1 | tail -5' } })
      r.row('a', i * 10 + 6, { type: 'tool-result', callId: `b${i}`, output: 'ok' })
    }
    expect(r.etas.usual('command/bun run typecheck')).toMatchObject({ median: 6 * MIN, samples: 3 })
    // A command sent to the background answers at once and teaches nothing.
    r.row('a', 40, { type: 'tool-call', callId: 'bg', name: 'Bash', input: { command: 'bun run build', run_in_background: true } })
    r.row('a', 50, { type: 'tool-result', callId: 'bg', output: 'started' })
    expect(r.etas.model.get('command/bun run build')).toBeUndefined()
  })

  it('reads a command first words past its folder, variables, flags and paths', () => {
    expect(commandHead('cd /srv/x && NODE_ENV=test bunx vitest run src/a.test.ts')).toBe('vitest run')
    expect(commandHead('bun run typecheck 2>&1 | tail -20')).toBe('bun run typecheck')
    expect(commandHead('export PATH=/x:$PATH; nice -n 15 bun scripts/eta-history.ts --limit 3')).toBe('bun')
    expect(commandHead('git fetch origin -q')).toBe('git fetch origin')
    expect(commandHead('   ')).toBeNull()
  })
})
