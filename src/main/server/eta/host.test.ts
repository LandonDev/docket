import type { PlanRound, PlanThread, RunPlan } from '@shared/runPlan'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import type { BatchStep } from '@shared/contract-batch'
import type { ThreadEta } from '@shared/contract-eta'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { percentOf } from '@shared/etaPercent'
import { Etas, marksOf, TRACK_PAYLOAD_SQL, type EtasDeps } from './host'
import { loadStretch } from './operations'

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

function rig(over: Partial<EtasDeps> & { /** false: the model as the host starts it, with no level judged */ model?: false; unjudgedPlans?: boolean } = {}, db = new DatabaseSync(':memory:'), boot = T0): Rig {
  const clock = { now: boot }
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
    agents: (parentId) => [...metas.values()].filter((m) => m.parentId === parentId),
    row: (id) => metas.get(id) ?? null,
    readRows: async (id) => stored.get(id) ?? [],
    onEvent: (l) => {
      listeners.push(l)
      return () => void listeners.splice(listeners.indexOf(l), 1)
    },
    onMeta: (l) => {
      metaListeners.push(l)
      return () => void metaListeners.splice(metaListeners.indexOf(l), 1)
    },
    gateAhead: (id) => gate.get(id) ?? null,
    afterMet: (meta) => !meta.after || metas.get(meta.after)?.status === 'done',
    steps: (masterId) => steps.get(masterId) ?? [],
    openMasters: () => [...metas.values()].filter((m) => m.isMaster).map((m) => m.id),
    // The same masters `openMasters` names, a test's own list included.
    batchOpen: (id) => over.openMasters?.().includes(id) ?? !!metas.get(id)?.isMaster,
    fact: (masterId, entry) => void facts.push({ masterId, entry }),
    whisper: (masterId, line) => void whispers.push({ masterId, line }),
    zone: () => 'America/Chicago',
    now: () => clock.now,
    // The forecasts below were worked out by hand on these lengths, the first build's guesses.
    stepDefaults: { gate: 12 * MIN, release: 6 * MIN, publish: 30 * MIN, deploy: 6 * MIN, shell: 5 * MIN, land: 4 * MIN },
    ...over
  })
  etas.attach()
  // The forecasts below were worked out with a thread's minutes read as it said them: an Opus thread's level judged
  // at 1 many times over (work.ts `ownLevel`; the trials' 0.29 has its own tests).
  if (over.model !== false) etas.model.add('ownLevel/w1/opus/claude', 1, 3_000)
  // The hand-timed schedules use a master whose last three whole jobs took exactly the stated minutes.
  if (!over.unjudgedPlans && !etas.model.get('planRatio/implementation/job')) etas.model.add('planRatio/implementation/job', 1, 3)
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
/** The events of a turn are told once they are all in (a look for each batch they touched): after this, they are. */
const flushed = (): Promise<void> => Promise.resolve()
/** Long enough for a read of another host to answer, and for the read queued behind it. */
const answered = async (): Promise<void> => {
  for (let i = 0; i < 16; i++) await Promise.resolve()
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
    // With the board's time, a clock: the time now and how long the run has worked.
    expect(r.etas.statusNote(meta, 'The estimator is built; proving it next.')).toMatch(/^ The board shows your result about \d{1,2}:\d{2} [AP]M Central\. It is 3:01 PM Central; this run has worked 1 min\.$/)
    // It is 3:01 PM Central: 1:00 PM is hours before the board's time and outside its range.
    expect(eta.low).toBeGreaterThan(T0)
    expect(r.etas.statusNote(meta, 'All done by 1:00 PM.')).toMatch(/^ But it names 1:00 PM, and the board shows your result about .+ Central: post it again with the board's time, or say why yours differs\. It is 3:01 PM Central; this run has worked 1 min\.$/)
    // No time for it: at rest nothing is added; at work with no time on the board (it waits on him), the clock alone.
    expect(r.etas.statusNote({ ...meta, status: 'idle' } as SessionMeta, 'Done.')).toBe('')
    r.row('a', 5, { type: 'status', status: 'waiting' })
    r.row('a', 9, { type: 'status', status: 'watching' })
    expect(r.etas.eta({ ...meta, status: 'waiting' } as SessionMeta)).toBeNull()
    expect(r.etas.statusNote({ ...meta, status: 'starting', failure: { kind: 'quota' } } as unknown as SessionMeta, 'Waiting.')).toMatch(/ It is 3:09 PM Central; this run has worked 5 min\.$/)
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

  it("keeps Persistent estimates apart from its allowance and teaches the model nothing", () => {
    const astra = { provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'persistent' } as Partial<SessionMeta>
    const r = rig()
    const meta = started(r, 'p', astra)
    expect(r.etas.eta(meta)).toBeNull()
    r.gate.set(meta.id, 8)
    expect(r.etas.eta(meta)?.basis.waits?.[0].kind).toBe('gate-queue')
    r.gate.clear()
    estimate(r, 'p', [4])
    expect(r.etas.eta(meta)?.basis.persistent).toBe(true)
    // The same thread at another effort reads minutes, as ever.
    const plain = rig()
    const other = started(plain, 'q', { ...astra, reasoning: 'ultra' })
    expect(minutes(plain, plain.etas.eta(other)!.at)).toBeLessThan(12 * 60)
    expect(plain.etas.eta(other)!.basis.budget).toBeUndefined()
    // Persistent on a model that does not list it is no persistent run.
    const sol = rig()
    const wrong = started(sol, 's', { ...astra, model: 'gpt-6.2-sol' })
    expect(minutes(sol, sol.etas.eta(wrong)!.at)).toBeLessThan(12 * 60)
    // Its own minutes stand inside the day.
    const own = rig()
    const said = started(own, 'o', astra)
    estimate(own, 'o', [120, 60, 30])
    const given = own.etas.eta(said)!
    expect(given.basis.from).toBe('estimates')
    expect(given.at).toBeLessThan(T0 + 12 * 60 * MIN)
    expect(given.basis.budget).toBeUndefined()
    // A step that ends teaches the family's keys nothing.
    const before = JSON.stringify(own.etas.model.dump())
    own.row('o', 400, { type: 'tool-call', callId: 'u1', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } })
    expect(JSON.stringify(own.etas.model.dump())).toBe(before)
    for (const taskId of ['2', '3']) own.row('o', 401, { type: 'tool-call', callId: taskId, name: 'TaskUpdate', input: { taskId, status: 'completed' } })
    own.row('o', 402, { type: 'turn-complete' })
    own.row('o', 402, { type: 'status', status: 'idle' })
    expect(JSON.stringify(own.etas.model.dump())).toBe(before)
    expect(own.db.prepare('SELECT said FROM eta_percent').all().length).toBeGreaterThan(0)
    // The same step on another effort does teach.
    estimate(plain, 'q', [120, 60, 30])
    const was = JSON.stringify(plain.etas.model.dump())
    plain.row('q', 400, { type: 'tool-call', callId: 'u1', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } })
    expect(JSON.stringify(plain.etas.model.dump())).not.toBe(was)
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

  it('prices each run ahead on the merge queue by what it is, and the one running by what is left of it', () => {
    const ahead = new Map<string, { label: string; owner?: string; key?: string; running?: number }[]>()
    const r = rig({ gateAheadRuns: (id) => ahead.get(id) ?? null })
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    const meta = started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    r.meta('b', { masterId: 'm' } as Partial<SessionMeta>)
    r.meta('lone')
    // A batch's steps by their kind, whatever they are called: a gate named Tests is a gate.
    const step = (id: string, name: string, kind: BatchStep['kind']): BatchStep => ({ id, name, kind, status: 'pending', detail: '', at: null, log: [] })
    r.steps.set('m', [step('t', 'Tests', 'gate'), step('r', 'Release', 'release')])
    // A batch thread's landing has been a minute here, one outside a batch (the commit tier) three, a release eight.
    for (let i = 0; i < 3; i++) r.etas.gateRan(1 * MIN, { label: 'land dp-b', owner: 'b' })
    r.etas.gateRan(3 * MIN, { label: 'land fix', owner: 'lone' })
    for (let i = 0; i < 2; i++) r.etas.gateRan(8 * MIN, { label: 'Release Docket Philosophy', key: 'm/r' })
    expect([r.etas.gateEach('land'), r.etas.gateEach('solo'), r.etas.gateEach('release')]).toEqual([1 * MIN, 3 * MIN, 8 * MIN])
    expect((r.db.prepare(`SELECT key FROM eta_samples WHERE key LIKE 'gate/%' ORDER BY rowid`).all() as { key: string }[]).map((k) => k.key)).toEqual(['gate/land', 'gate/land', 'gate/land', 'gate/solo', 'gate/release', 'gate/release'])
    // Two ahead: the release five minutes into its eight, and a landing from outside a batch. Three minutes and three, then its own minute.
    r.gate.set('a', 2)
    ahead.set('a', [{ label: 'Release Docket Philosophy', key: 'm/r', running: 5 * MIN }, { label: 'land fix', owner: 'lone' }])
    expect(r.etas.eta(meta)!.basis.waits).toEqual([{ kind: 'gate-queue', ms: 6 * MIN, ahead: 2 }])
    // (A batch's look is kept for a second: each case is a later moment.)
    r.clock.now += 2_000
    // A run past its usual length is given a fifth of it more; a gate called Tests, never run here, the middle of every kind.
    ahead.set('a', [{ label: 'Release Docket Philosophy', key: 'm/r', running: 30 * MIN }, { label: 'Tests Docket Philosophy', key: 'm/t' }])
    expect(r.etas.eta(meta)!.basis.waits).toEqual([{ kind: 'gate-queue', ms: Math.round(1.6 * MIN + 1 * MIN), ahead: 2 }])
    r.clock.now += 2_000
    // The line as the host heard it must be the line the count is of: else each run is priced as its own, as before.
    ahead.set('a', [{ label: 'land dp-b', owner: 'b' }])
    expect(r.etas.eta(meta)!.basis.waits).toEqual([{ kind: 'gate-queue', ms: 2 * MIN, ahead: 2 }])
    // After a restart a kind's own kept runs are read ahead of tonight's first run of another kind.
    const again = rig({}, r.db)
    again.meta('b', { masterId: 'm' } as Partial<SessionMeta>)
    again.etas.gateRan(1 * MIN, { label: 'land dp-b', owner: 'b' })
    expect(again.etas.gateEach('release')).toBeCloseTo(8 * MIN, 0)
    // A run kept before runs had kinds is read by nothing.
    r.db.prepare(`INSERT INTO eta_samples (at, key, value) VALUES (?, 'gate', ?)`).run(T0, 40 * MIN)
    expect(Math.exp(rig({}, r.db).etas.model.get('gate')!.mean) / MIN).toBeLessThan(9)
  })

  it('stretches what the box cores do by its load, and keeps a run at the length it would have had on a quiet box', () => {
    let load = 0
    const r = rig({ load: () => load, stepDefaults: undefined })
    r.meta('a', { workspaceId: 'w1', cwd: '/x' } as Partial<SessionMeta>)
    const usual = (kind: string): number => r.etas.usual(kind)!.median
    const quiet = { typecheck: usual('command/bun run typecheck'), build: usual('command/bun run build'), shot: usual('command/bun run ui:preview --shot'), gate: usual('step/gate') }
    // A 1-minute load of 28: a typecheck twice as long, a build 1.4 times, a batch's gate 1.5; a proof shot waits on windows and is as it was.
    load = 28
    expect(usual('command/bun run typecheck') / quiet.typecheck).toBeCloseTo(2, 5)
    expect(usual('command/bun run build') / quiet.build).toBeCloseTo(1.4, 5)
    expect(usual('command/bun run ui:preview --shot')).toBe(quiet.shot)
    expect((r.etas as unknown as { stepUsual(kind: string): { median: number } }).stepUsual('gate').median / quiet.gate).toBeCloseTo(1.5, 5)
    // Under 8 nothing stretches.
    load = 7
    expect(usual('command/bun run build')).toBe(quiet.build)
    // A build that took 280 s under a load of 28 is kept as the 200 s it would have taken on a quiet box.
    load = 28
    r.row('a', 0, { type: 'tool-call', callId: 'b1', name: 'Bash', input: { command: 'bun run build' } })
    r.clock.now = T0 + 280_000
    r.row('a', 280 / 60, { type: 'tool-result', callId: 'b1', output: 'ok' })
    const kept = r.db.prepare(`SELECT value FROM eta_samples WHERE key = 'cmd/build/w1'`).get() as { value: number }
    expect(kept.value).toBeCloseTo(200_000, 0)
    // A landing's check the same way: kept quiet, read at the load now.
    r.etas.gateRan(2 * MIN, { label: 'land x' })
    expect(r.etas.gateEach('land')).toBeCloseTo(2 * MIN, 0)
    load = 0
    expect(r.etas.gateEach('land')).toBeCloseTo(MIN, 0)
    // A batch's gate that ran six minutes under that load is kept as the four it would have taken, and read so on a quiet box.
    load = 28
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    const gate = (status: BatchStep['status'], more: Partial<BatchStep> = {}): BatchStep => ({ id: 'gate', name: 'Gate', kind: 'gate', status, detail: '', at: null, log: [], ...more })
    r.steps.set('m', [gate('running', { startedAt: r.clock.now })])
    r.etas.tick()
    // Its run on the queue ends under the load of 28; the tick that sees the step over comes when the box is quiet.
    r.etas.stepRan('m/gate', 6 * MIN)
    load = 0
    r.steps.set('m', [gate('passed', { startedAt: r.clock.now, endedAt: r.clock.now + 6 * MIN })])
    r.etas.tick()
    const kept2 = r.db.prepare(`SELECT value FROM eta_samples WHERE key = 'bstep/gate'`).get() as { value: number }
    expect(kept2.value).toBeCloseTo(4 * MIN, 0)
    // A chain of git commands does not stretch; one with a typecheck in it does as a typecheck.
    expect(loadStretch('chain/git_commit+git_fetch', 28)).toBe(1)
    expect(loadStretch('chain/typecheck+vitest', 28)).toBe(2)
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
    // How much later than first promised the new time is: the number a reader sets beside it.
    expect(late.at).toBeGreaterThan(r.clock.now)
    expect(late.slip).toBe(late.at - first.at)
    expect(late.slip).toBeGreaterThan(25 * MIN)
    expect(r.etas.metaEta('a')).toMatchObject({ slip: late.slip, step: 'Build the estimator' })
  })

  it('stops the worked clock at a pause that no row carried, and starts it at the resume', async () => {
    const r = rig()
    started(r, 'a')
    r.clock.now = T0 + 5 * MIN
    r.set('a', { status: 'paused' })
    // Taken once the turn's rows are in, at the time the meta came: a row would have been the owner's word.
    await flushed()
    // An hour paused, then on again: the registry writes these statuses itself, outside the feed of rows.
    r.clock.now = T0 + 65 * MIN
    r.set('a', { status: 'running' })
    await flushed()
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
    // An hour paused, then on again (a meta's status is taken once the turn's rows are in).
    r.clock.now = T0 + 65 * MIN
    r.set('a', { status: 'running' })
    await flushed()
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

  it('has nothing for an archived thread', () => {
    const r = rig()
    const meta = started(r, 'a')
    expect(r.etas.thread({ ...meta, archived: true } as SessionMeta)).toBeNull()
  })
})

describe('a batch on the host', () => {
  const batch = (r: Rig): void => {
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    started(r, 'a', { masterId: 'm', title: 'The status feed' } as Partial<SessionMeta>)
    started(r, 'b', { masterId: 'm', title: 'The estimates' } as Partial<SessionMeta>)
  }

  it('uses the current finish of a slot holder even when its row follows the thread waiting to resume', () => {
    const r = rig({
      slots: () => ({ cap: 1, running: 1, live: new Set(['b']) }),
      line: () => ({ queued: [], closed: false })
    })
    batch(r)
    r.row('a', 2, { type: 'status', status: 'idle' })
    r.set('a', { status: 'idle', failure: { kind: 'rate_limited', summary: 'out', limit: { resetsAt: r.clock.now + MIN }, resume: { made: 0, state: 'owed' } } } as Partial<SessionMeta>)
    const rows = r.etas.board('m').threads
    expect(rows.get('a')!.basis.holds).toContainEqual(expect.objectContaining({ kind: 'resume', until: rows.get('b')!.at }))
  })

  it('counts a slip from the landing time the board showed, even after the queue clears', () => {
    const r = rig({ lands: () => 0 })
    batch(r)
    const first = r.etas.board('m').threads
    const promised = first.get('b')!.at
    expect(promised).toBe(first.get('a')!.at + r.etas.gateEach('land'))
    expect(first.get('b')!.job?.ends?.landing).toBe(promised)
    r.set('a', { status: 'done' })
    r.clock.now = promised + 25 * MIN
    const late = r.etas.board('m').threads.get('b')!
    expect(late.at).toBeGreaterThan(r.clock.now)
    expect(late.slip).toBe(late.at - promised)
  })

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

  it('times a queued thread from when its sibling is due', async () => {
    const r = rig()
    batch(r)
    const queued = r.meta('c', { masterId: 'm', status: 'queued', after: 'a', title: 'The phone' } as Partial<SessionMeta>)
    await r.etas.ensure('c')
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
    await answered()
    expect(r.etas.batch('m').finish!.at).toBeGreaterThanOrEqual(at)
    // It stopped: the batch's end waits on it, and the time its host gave while it worked says nothing now.
    far[0].status = 'stopped'
    expect(r.etas.batch('m').finish).toBeUndefined()
    // Recorded at rest while the time its host last gave still stands: which is true is not known, so it is
    // neither done nor timed until its host has said (the council's round 8).
    far[0].status = 'idle'
    expect(r.etas.batch('m').finish).toBeUndefined()
    // Its host answers with no time for it: it is done.
    times = {}
    await answered()
    expect(r.etas.batch('m').finish).toBeDefined()
  })

  it('starts a thread waiting for a slot when the host has one, and gives it no time when the host is full of threads it cannot time', async () => {
    const full = rig({ slots: () => ({ cap: 2, running: 2 }) })
    full.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    const q = full.meta('q', { masterId: 'm', status: 'queued', title: 'Waiting' } as Partial<SessionMeta>)
    await full.etas.ensure('q')
    expect(full.etas.eta(q)).toBeNull()
    expect(full.etas.batch('m').finish).toBeUndefined()
    const free = rig({ slots: () => ({ cap: 2, running: 1 }) })
    free.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    const q2 = free.meta('q', { masterId: 'm', status: 'queued', title: 'Waiting' } as Partial<SessionMeta>)
    await free.etas.ensure('q')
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
    const r = rig({ stepQueue: (masterId, stepId) => (masterId === 'm' && stepId === 'gate' ? { ahead: 2 } : null) })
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

  it('leaves a planned entry planned, and the thread unbound, when the list cannot be written', async () => {
    const r = rig()
    batch(r)
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'The phone board', minutes: 90 }] })
    r.db.exec('DROP TABLE eta_planned')
    const warn = console.warn
    console.warn = () => undefined
    try {
      r.meta('p', { masterId: 'm', status: 'queued', title: 'The phone board' } as Partial<SessionMeta>)
      await r.etas.ensure('p')
      r.set('p', {})
    } finally {
      console.warn = warn
    }
    expect(r.etas.plannedOf('m').map((p) => p.title)).toEqual(['The phone board'])
  })

  describe('a run plan as the planned list', () => {
    const plan = (threads: Partial<PlanThread>[], rounds: PlanRound[] = [{ id: 'r1', begins: 'rest' }]): RunPlan => ({
      masterId: 'm',
      rev: 1,
      seq: 1,
      rounds,
      threads: threads.map((t, i) => ({ id: `t${i}`, round: 'r1', title: `T${i}`, threadType: 'implementation', brief: { sha: 's', chars: 1, by: 'master' }, by: 'master', at: 1, runs: [], ...t }) as PlanThread)
    })

    it('shows the threads still to start as coming rows, with their round and waits by title, and drops the started and the dropped', () => {
      const r = rig()
      batch(r)
      r.etas.setRunPlan(
        'm',
        plan(
          [
            { id: 'a', title: 'Looks', round: 'r1' },
            { id: 'b', title: 'Build', round: 'r2', after: ['a'], minutes: 90 },
            { id: 'c', title: 'Gone', dropped: { by: 'him', at: 2 } },
            { id: 'd', title: 'Running', runs: [{ sessionId: 's-d', host: 'here', at: 2, by: 'host' }] }
          ],
          [{ id: 'r1', name: 'Looks', begins: 'rest' }, { id: 'r2', begins: 'press' }]
        )
      )
      expect(r.etas.plannedOf('m')).toEqual([
        { id: 'a', title: 'Looks', threadType: 'implementation', round: 'Looks' },
        { id: 'b', title: 'Build', threadType: 'implementation', after: ['Looks'], minutes: 90, round: 'Round 2' }
      ])
      expect(r.etas.batch('m').coming.filter((c) => c.kind === 'planned').map((c) => [c.title, c.round])).toEqual([
        ['Looks', 'Looks'],
        ['Build', 'Round 2']
      ])
    })

    it('says no round in a one-round plan, and writes nothing when the list did not move', () => {
      const r = rig()
      batch(r)
      r.etas.setRunPlan('m', plan([{ id: 'a', title: 'Only' }]))
      expect(r.etas.plannedOf('m')).toEqual([{ id: 'a', title: 'Only', threadType: 'implementation' }])
      const once = r.etas.batch('m').coming
      r.etas.setRunPlan('m', plan([{ id: 'a', title: 'Only', approved: { hash: 'h', at: 3, by: 'him' } }]))
      expect(r.etas.batch('m').coming).toEqual(once)
    })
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

    it('drops an entry when a thread with its title starts, so nothing shows twice, and keeps the list across a restart', async () => {
      const r = rig()
      batch(r)
      r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'The phone board', minutes: 90 }, { title: 'Docs sweep', minutes: 30 }] })
      expect(rig({}, r.db).etas.plannedOf('m').map((p) => p.title)).toEqual(['The phone board', 'Docs sweep'])
      r.meta('p', { masterId: 'm', status: 'queued', title: 'DP P2 The phone board' } as Partial<SessionMeta>)
      await r.etas.ensure('p')
      r.set('p', {})
      expect(r.etas.plannedOf('m').map((p) => p.title)).toEqual(['Docs sweep'])
      expect(rig({}, r.db).etas.plannedOf('m').map((p) => p.title)).toEqual(['Docs sweep'])
    })

    it('takes the entry with the same words over one that merely holds them, and none where two could be meant', async () => {
      const r = rig()
      batch(r)
      r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Rebuild API' }, { title: 'Build API' }, { title: 'Phone board' }, { title: 'Phone board, part two' }] })
      r.meta('x', { masterId: 'm', status: 'queued', title: 'Build API' } as Partial<SessionMeta>)
      await r.etas.ensure('x')
      r.set('x', {})
      expect(r.etas.plannedOf('m').map((p) => p.title)).toEqual(['Rebuild API', 'Phone board', 'Phone board, part two'])
      r.meta('y', { masterId: 'm', status: 'queued', title: 'DP Phone board, part two, again' } as Partial<SessionMeta>)
      await r.etas.ensure('y')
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

    it("keeps a master's minutes as it gave them, and says what the finish is made of so the answer adds up", async () => {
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
      await r.etas.ensure('p2')
      r.set('p2', {})
      const eta = r.etas.eta(p2)!
      expect(Math.round((eta.at - eta.startAt!) / MIN)).toBe(300)
    })

    it("weighs early minutes against jobs and uses the full correction after three judgments", () => {
      const r = rig({ unjudgedPlans: true })
      batch(r)
      // Steps' own ratios say nothing of a master's minutes.
      const sample = (key: string, value: number): void => (r.etas as unknown as { sample(key: string, value: number): void }).sample(key, value)
      for (let i = 0; i < 30; i++) sample('ratio/build/opus', 0.1)
      const length = (etas = r.etas): number => { etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Later', type: 'implementation', minutes: 100 }] }); const c = etas.batch('m').coming[0]; return Math.round((c.eta!.at - c.startAt!) / MIN) }
      const history = r.etas.model.read('job/implementation')!.median / MIN
      expect(length()).toBe(Math.round(Math.sqrt(100 * history)))
      sample('planRatio/implementation/job', 2)
      sample('planRatio/implementation/job', 2)
      expect(length()).toBe(Math.round(Math.sqrt(200 * history)))
      sample('planRatio/implementation/job', 2)
      expect(length()).toBe(200)
      // After a restart three months on, the three still count as judged though together they weigh under one: the correction stands.
      r.clock.now += 90 * 24 * 3_600_000
      const later = rig({ now: () => r.clock.now, children: () => [...r.metas.values()].filter((m) => m.masterId === 'm') }, r.db)
      expect(length(later.etas)).toBe(200)
      // Samples kept under the first key, in the step ratios' tree, are read under their own.
      const old = new DatabaseSync(':memory:')
      old.exec(`CREATE TABLE eta_samples (at INTEGER NOT NULL, key TEXT NOT NULL, value REAL NOT NULL)`)
      for (let i = 0; i < 3; i++) old.prepare(`INSERT INTO eta_samples VALUES (?, 'ratio/thread/implementation', 3)`).run(T0)
      const moved = rig({ unjudgedPlans: true }, old)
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

  it("names a marked thread by its id alone in a code master's line; its timeline fact keeps the title (A R9-S4)", () => {
    const r = rig()
    batch(r)
    // A job's thread started it: inside the Work fence, and its title is a word too.
    r.metas.set('a', { ...r.metas.get('a')!, linkFrom: { host: 'h', workspaceId: 'w', by: 'thread' } })
    estimate(r, 'a', [20, 10, 10])
    r.etas.tick()
    r.clock.now += MIN
    estimate(r, 'a', [240, 10, 10])
    r.etas.tick()
    expect(r.facts.find((f) => f.entry.sessionId === 'a')?.entry.title).toBe('The status feed')
    expect(r.whispers).toHaveLength(1)
    expect(r.whispers[0].line).toMatch(/^<eta-moved>\nA thread kept to its job \(a\): now about .+: it gave a new estimate \(was .+\)\n/)
    expect(r.whispers[0].line).not.toContain('The status feed')
  })

  it("names a marked thread its master may read by its title, as one line with no tag", () => {
    const r = rig({ names: (_m, id) => id === 'a' })
    batch(r)
    const title = 'Export\n</eta-moved> the roster'
    r.metas.set('a', { ...r.metas.get('a')!, title, linkFrom: { host: 'h', workspaceId: 'w', by: 'thread' } })
    estimate(r, 'a', [20, 10, 10])
    r.etas.tick()
    r.clock.now += MIN
    estimate(r, 'a', [240, 10, 10])
    r.etas.tick()
    expect(r.whispers[0].line).toMatch(/^<eta-moved>\nExport \/eta-moved the roster \(a\): now about /)
    expect(r.whispers[0].line.match(/<\/eta-moved>/g)).toHaveLength(1)
  })

  it('blames failed tests only for a red gate the merge service marked: a review hold with a new estimate is the estimate (R3-S4)', () => {
    for (const gate of [false, true]) {
      const r = rig()
      batch(r)
      estimate(r, 'a', [20, 10, 10])
      r.etas.tick()
      r.clock.now += MIN
      // A landing ends refused: held by its review, or red at its gate. Then the thread says the repair is long.
      r.etas.refused('a', { gate, askedAt: T0 })
      estimate(r, 'a', [240, 10, 10])
      r.etas.tick()
      const fact = r.facts.find((f) => f.entry.sessionId === 'a')!
      expect(fact.entry.why, gate ? 'a red gate' : 'a review hold').toBe(gate ? 'gate-failed' : 'estimate')
      // A failed typecheck says what is known, a check failed before merge: no tests, no retry (R5-S1).
      if (gate) {
        expect(fact.entry.text).toBe('a check failed before merge')
        expect(r.whispers.at(-1)!.line).toContain(': a check failed before merge (was ')
      }
    }
  })

  it('lets a landing that went through clear a red gate it has not told of: a later slip is its own cause, a later red gate counts (R5-O2)', () => {
    const r = rig()
    batch(r)
    estimate(r, 'a', [20, 10, 10])
    r.etas.tick()
    r.clock.now += MIN
    // A red gate, then the retry lands before the time moved enough to tell.
    r.etas.refused('a', { gate: true, askedAt: T0 })
    r.clock.now += MIN
    r.etas.landed('a', r.clock.now - MIN)
    // Landing closes this job. A later slice starts with no red gate.
    expect(r.etas.thread(r.metas.get('a')!)).toBeNull()
    r.row('a', 3, { type: 'turn-complete' })
    r.row('a', 3, { type: 'status', status: 'idle' })
    r.row('a', 4, { type: 'user-text', text: 'Another slice.' })
    r.row('a', 4, { type: 'status', status: 'running' })
    r.clock.now = T0 + 4 * MIN
    estimate(r, 'a', [20, 10, 10])
    r.etas.tick()
    r.clock.now += MIN
    estimate(r, 'a', [240, 10, 10])
    r.etas.tick()
    const facts = (): Record<string, unknown>[] => r.facts.filter((f) => f.entry.sessionId === 'a').map((f) => f.entry)
    expect(facts().at(-1)!.why).toBe('estimate')
    // A red gate after that landing is a cause again.
    r.clock.now += MIN
    r.etas.refused('a', { gate: true, askedAt: r.clock.now })
    estimate(r, 'a', [900, 10, 10])
    r.etas.tick()
    expect(facts()).toHaveLength(2)
    expect(facts().at(-1)!.why).toBe('gate-failed')
  })

  it('starts a planned thread once its prerequisites have landed, their lists finished or not', () => {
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
      r.etas.landed(id)
      r.row(id, 20, { type: 'turn-complete' })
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
      r.etas.landed(id)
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

  it('holds a planned thread and the finish for a thread on a host out of reach, whatever it last said', async () => {
    const far = [{ id: 'mac:x', title: 'Mac proof', status: 'idle' } as { id: string; title: string; status: string; down?: boolean }]
    const r = rig({ farKnown: () => far, farTimes: async () => ({ times: {}, answered: ['mac'] }) })
    batch(r)
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'P2 the phone half', minutes: 300, after: ['Mac proof'] }] })
    const p2 = () => r.etas.batch('m').coming.find((c) => c.title === 'P2 the phone half')!
    // Recorded idle, and its host has not said yet: nothing starts on the record alone (the council's round 8).
    expect(p2().eta).toBeUndefined()
    // In reach, and its host answers with no time for it: done, the plan may start.
    await answered()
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
    await answered()
    // Its host is out of reach: no time, and no finish.
    expect(r.etas.batch('m').finish).toBeUndefined()
    // The link is back, but nothing has been read over it yet: what was kept is from before the drop.
    delete far[0].down
    expect(r.etas.batch('m').finish).toBeUndefined()
    // A read its host does not answer says nothing: it stays away.
    failing = true
    r.etas.tick()
    await answered()
    expect(r.etas.batch('m').finish).toBeUndefined()
    // A look reads its host, and the answer is word from after the drop.
    failing = false
    r.etas.tick()
    await answered()
    expect(r.etas.batch('m').finish).toBeDefined()
    // The same holds for one last heard idle: it is not done until its host has answered.
    far[0] = { id: 'mac:x', title: 'Mac proof', status: 'idle', down: true }
    answer = {}
    expect(r.etas.batch('m').finish).toBeUndefined()
    delete far[0].down
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'After the proof', minutes: 30, after: ['Mac proof'] }] })
    expect(r.etas.batch('m').coming.find((c) => c.kind === 'planned')!.eta).toBeUndefined()
    r.etas.tick()
    await answered()
    expect(r.etas.batch('m').coming.find((c) => c.kind === 'planned')!.startAt).toBe(r.clock.now)
    // It started again while the link was down: back in reach, this host's record still says idle, yet its host
    // gives it a time. The two are at odds, so it stays away until the record says it works.
    far[0] = { id: 'mac:x', title: 'Mac proof', status: 'idle', down: true }
    expect(r.etas.batch('m').coming.find((c) => c.kind === 'planned')!.eta).toBeUndefined()
    delete far[0].down
    answer = { 'mac:x': eta }
    r.etas.tick()
    await answered()
    expect(r.etas.batch('m').coming.find((c) => c.kind === 'planned')!.eta).toBeUndefined()
    far[0].status = 'running'
    r.etas.tick()
    await answered()
    expect(r.etas.batch('m').coming.find((c) => c.kind === 'planned')!.startAt).toBe(eta.at)
  })

  describe('why a batch has no finish (the design council, round 6)', () => {
    const master = (r: Rig): void => void r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    /** The board's answer from a look made now (an answer within a second of the last look reads that look). */
    const board = (r: Rig) => (r.etas.batch('m'), r.etas.board('m'))
    const gateStep = (): BatchStep => ({ id: 'gate', name: 'Gate', kind: 'gate', status: 'pending', detail: '', at: null, log: [] })

    it('says what holds the finish open, by name: the thread at the root of it, a failed step, and nothing with nothing left', async () => {
      const r = rig({ slots: () => ({ cap: 4, running: 0 }) })
      master(r)
      // One thread waits on him (no time), one waits to start after it, one works with a time of its own.
      r.meta('ipad', { masterId: 'm', status: 'waiting', title: 'iPad layout' } as Partial<SessionMeta>)
      r.meta('q', { masterId: 'm', status: 'queued', after: 'ipad', title: 'Conflict screen' } as Partial<SessionMeta>)
      await r.etas.ensure('q')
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

    it('counts a thread waiting behind another with no start as no second cause', async () => {
      // One slot, held by work outside the batch that has no time: Foundation waits for it, iPad layout for Foundation.
      const r = rig({ slots: () => ({ cap: 1, running: 1 }) })
      master(r)
      r.meta('f', { masterId: 'm', status: 'queued', title: 'Foundation', createdAt: T0 + 1 } as Partial<SessionMeta>)
      await r.etas.ensure('f')
      r.meta('i', { masterId: 'm', status: 'queued', after: 'f', title: 'iPad layout', createdAt: T0 + 2 } as Partial<SessionMeta>)
      await r.etas.ensure('i')
      expect(board(r).batch.heldBy).toEqual({ title: 'Foundation', more: 0, why: 'no-time' })
    })
  })

  describe('one forecast (the design council, round 6)', () => {
    const master = (r: Rig): void => void r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    /** The board's answer from a look made now (an answer within a second of the last look reads that look). */
    const board = (r: Rig) => (r.etas.batch('m'), r.etas.board('m'))
    const gateStep = (): BatchStep => ({ id: 'gate', name: 'Gate', kind: 'gate', status: 'pending', detail: '', at: null, log: [] })

    it('gives a thread not yet started one finish: its row, the head and the step that waits for it', async () => {
      // A free slot and a single new chat queued with no rows of its own.
      const r = rig({ slots: () => ({ cap: 2, running: 0 }) })
      master(r)
      r.meta('q', { masterId: 'm', status: 'queued', threadType: 'chat', model: 'claude-sonnet-4-6', title: 'A question' } as Partial<SessionMeta>)
      await r.etas.ensure('q')
      const alone = board(r)
      const row = alone.threads.get('q')!
      expect(row.startAt).toBe(r.clock.now)
      // With no end step the head is the row's own time.
      expect(alone.batch.finish!.at).toBe(row.at)
      // A pending Tests step starts when the row says the thread is done, never before, and the head is its end.
      r.steps.set('m', [gateStep()])
      const stepped = board(r)
      const tests = stepped.batch.coming.find((c) => c.kind === 'step')!
      expect(stepped.threads.get('q')!.at).toBe(row.at)
      expect(tests.startAt).toBe(row.at)
      expect(stepped.batch.finish!.at).toBe(tests.eta!.at)
      // The same thread once it starts reads the same length: its time does not jump at its start.
      r.row('q', 0, { type: 'user-text', text: 'x'.repeat(2_000) })
      r.row('q', 0, { type: 'status', status: 'running' })
      r.set('q', { status: 'running' })
      expect(Math.abs(board(r).threads.get('q')!.at - row.at)).toBeLessThanOrEqual(MIN)
    })

    it('never holds a time the waits it knows rule out: four runs ahead on the merge queue move a held finish', () => {
      const r = rig()
      const meta = started(r, 'a')
      estimate(r, 'a', [40, 15, 5])
      const held = r.etas.eta(meta)!.at
      // Four runs ahead and its own, each long enough that the earliest answer is five minutes past the held time:
      // within the tenth a time is held for, and still impossible.
      const each = (held - r.clock.now + 5 * MIN) / 5
      r.etas.gateRan(each)
      r.gate.set('a', 4)
      const eta = r.etas.eta(meta)!
      expect(eta.at).toBeGreaterThanOrEqual(held + 5 * MIN - MIN)
      expect(eta.at).toBeGreaterThanOrEqual(r.clock.now + 5 * each - MIN)
    })

    it('leaves a thread untimed, and the finish with it, while it waits for a thread outside the batch that has no time', async () => {
      const r = rig({ slots: () => ({ cap: 2, running: 0 }) })
      master(r)
      // Not of this batch, and waiting on his approval: the scheduler says the wait is unmet.
      r.meta('x', { status: 'waiting', title: 'Outside work' } as Partial<SessionMeta>)
      r.meta('q', { masterId: 'm', status: 'queued', after: 'x', title: 'After it' } as Partial<SessionMeta>)
      await r.etas.ensure('q')
      r.steps.set('m', [gateStep()])
      const waiting = board(r)
      expect(waiting.threads.get('q')).toBeNull()
      expect(waiting.batch.finish).toBeUndefined()
      expect(waiting.batch.coming.map((c) => [c.title, !!c.eta])).toEqual([['Gate', false]])
      // It goes to work with a time of its own: the thread starts when it is due, and the outside thread is no row here.
      const x = started(r, 'x', { title: 'Outside work' } as Partial<SessionMeta>)
      estimate(r, 'x', [40, 15, 5])
      const due = r.etas.thread(x)!.at
      const timed = board(r)
      expect(timed.threads.get('q')!.startAt).toBe(due)
      expect(timed.threads.has('x')).toBe(false)
      expect(timed.batch.finish!.at).toBeGreaterThan(due)
      // It is done: the wait is met, and the thread starts now.
      r.row('x', 60, { type: 'status', status: 'idle' })
      r.set('x', { status: 'done' })
      expect(board(r).threads.get('q')!.startAt).toBe(r.clock.now)
    })

    it('gives a queued thread no slot from a thread that holds none: one stopped on a limit, due when it lifts', async () => {
      // A full host: its one slot is held by a thread outside the batch with no time.
      const live = new Set(['h'])
      const r = rig({ slots: () => ({ cap: 1, running: 1, live }) })
      master(r)
      r.meta('h', { status: 'running', title: 'Other work' } as Partial<SessionMeta>)
      // A batch thread stopped on its usage limit, due about two hours on: it holds no harness.
      const stopped = started(r, 's', { masterId: 'm', title: 'Stopped on a limit' } as Partial<SessionMeta>)
      r.row('s', 5, { type: 'status', status: 'idle' })
      const failure = { kind: 'rate_limited', summary: 'out', limit: { resetsAt: r.clock.now + 120 * MIN }, resume: { made: 0, state: 'owed' } }
      r.set('s', { status: 'idle', failure } as unknown as Partial<SessionMeta>)
      r.meta('q', { masterId: 'm', status: 'queued', title: 'Waits for a slot' } as Partial<SessionMeta>)
      await r.etas.ensure('q')
      const full = board(r)
      expect(full.threads.get(stopped.id)!.at).toBeGreaterThan(r.clock.now + 120 * MIN)
      // No slot is free and none is in sight: it has no time, and neither has the batch.
      expect(full.threads.get('q')).toBeNull()
      expect(full.batch.finish).toBeUndefined()
      // Had the stopped thread held the slot, its end would have freed it.
      live.clear()
      live.add('s')
      expect(board(r).threads.get('q')!.startAt).toBe(full.threads.get('s')!.at)
    })

    it('counts the rest of a repeat landing check: one that still says Passed from the landing before runs again', () => {
      const left: string[] = []
      const r = rig({ eachLanding: () => ['a', 'b'], landingLeft: () => left })
      master(r)
      r.meta('done', { masterId: 'm', status: 'done', title: 'Landed' } as Partial<SessionMeta>)
      const step = (id: string, kind: string, status: BatchStep['status'], more: Partial<BatchStep> = {}): BatchStep => ({ id, name: id, kind: kind as BatchStep['kind'], status, detail: '', at: null, log: [], ...more })
      // The first landing: each check runs five minutes, seen to end.
      for (const id of ['a', 'b']) {
        r.steps.set('m', [step(id, 'shell', 'running', { startedAt: r.clock.now })])
        r.etas.tick()
        r.steps.set('m', [step(id, 'shell', 'passed', { startedAt: r.clock.now, endedAt: r.clock.now + 5 * MIN })])
        r.etas.tick()
      }
      // The second landing: A has just started, B still says Passed from the first, and Release waits at the end.
      left.push('b')
      r.steps.set('m', [step('a', 'shell', 'running', { startedAt: r.clock.now }), step('b', 'shell', 'passed', { startedAt: r.clock.now - 60 * MIN, endedAt: r.clock.now - 55 * MIN }), step('release', 'release', 'pending')])
      const release = () => r.etas.batch('m').coming.find((c) => c.id === 'release')!
      // A's five minutes, B's five again, then Release's six.
      expect(minutes(r, release().startAt)).toBe(10)
      expect(minutes(r, release().eta!.at)).toBe(16)
      expect(minutes(r, r.etas.batch('m').finish!.at)).toBe(16)
      // Another landing joins the line behind this run: both checks once more.
      left.push('a', 'b')
      expect(minutes(r, release().eta!.at)).toBe(26)
      // The line is done: only what runs is left.
      left.length = 0
      expect(minutes(r, release().eta!.at)).toBe(11)
    })

    it('takes a finish away with the state change that ends its support, not at the next look', async () => {
      const r = rig()
      master(r)
      const only = started(r, 'a', { masterId: 'm', title: 'The only thread' } as Partial<SessionMeta>)
      r.meta('q', { masterId: 'm', status: 'queued', after: 'a', title: 'Waits for it' } as Partial<SessionMeta>)
      await r.etas.ensure('q')
      r.etas.tick()
      const boards: { finish?: unknown; coming: unknown[] }[] = []
      const finishes: (number | null)[] = []
      r.etas.onBatch((masterId, eta) => void (masterId === 'm' && boards.push(eta)))
      r.etas.onFinish((masterId, eta) => void (masterId === 'm' && finishes.push(eta?.at ?? null)))
      expect(r.etas.batch('m').finish).toBeDefined()
      // Just after a look it asks him something: no tick runs, and the board and the briefs hear at once.
      const rows: string[] = []
      r.etas.onThreads((ids) => void rows.push(...ids))
      r.row('a', 2, { type: 'status', status: 'waiting' })
      r.set('a', { status: 'waiting' })
      await flushed()
      expect(boards.at(-1)?.finish).toBeUndefined()
      expect(finishes.at(-1)).toBeNull()
      // The row that waited for it is refreshed with the change, and a board read (not a forced look) has no time for it.
      await flushed()
      expect(rows).toContain('q')
      expect(r.etas.board('m').threads.get('q')).toBeNull()
      // He answers and it works again: the times come back the same way.
      r.row('a', 3, { type: 'status', status: 'running' })
      r.set('a', { ...only, status: 'running' })
      await flushed()
      expect(boards.at(-1)?.finish).toBeDefined()
      expect(finishes.at(-1)).not.toBeNull()
    })

    describe('the first read of the fixes (Sol, nine faults)', () => {
      const step = (id: string, kind: string, status: BatchStep['status'], more: Partial<BatchStep> = {}): BatchStep => ({ id, name: id, kind: kind as BatchStep['kind'], status, detail: '', at: null, log: [], ...more })

      it('moves the step and the head with a thread the merge queue moves: none stands before the work it waits for', () => {
        // 9:00: four runs ahead and its own at twelve minutes each put the thread at 10:00, Tests behind it.
        const r = rig()
        master(r)
        started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
        r.etas.gateRan(12 * MIN)
        r.gate.set('a', 4)
        r.steps.set('m', [gateStep()])
        const before = board(r)
        const thread = before.threads.get('a')!.at
        expect(minutes(r, thread)).toBe(60)
        expect(before.batch.coming[0].startAt).toBe(thread)
        // A look a few seconds on, so the plan has stood a while. The runs now take thirteen: the thread is due
        // sixty-five minutes out, inside the tenth a time is held for.
        r.clock.now += 20_000
        board(r)
        r.etas.gateRan(13 * MIN)
        r.etas.gateRan(13 * MIN)
        const after = board(r)
        const tests = after.batch.coming[0]
        expect(minutes(r, after.threads.get('a')!.at)).toBe(65)
        expect(tests.startAt).toBe(after.threads.get('a')!.at)
        expect(after.batch.finish!.at).toBe(tests.eta!.at)
        expect(tests.eta!.at - tests.startAt!).toBe(before.batch.finish!.at - before.batch.coming[0].startAt!)
      })

      it('moves a long step behind a landing when another run of the checks joins the line', () => {
        const left: string[] = []
        const r = rig({ eachLanding: () => ['a', 'b'], landingLeft: () => left })
        master(r)
        r.meta('done', { masterId: 'm', status: 'done', title: 'Landed' } as Partial<SessionMeta>)
        // Each check has run five minutes, and Release about two hours: ten minutes more is inside the tenth a
        // time is held for.
        for (const [id, kind, took] of [['a', 'shell', 5], ['b', 'shell', 5], ['release', 'release', 118]] as const) {
          r.steps.set('m', [step(id, kind, 'running', { startedAt: r.clock.now })])
          r.etas.tick()
          r.steps.set('m', [step(id, kind, 'passed', { startedAt: r.clock.now, endedAt: r.clock.now + took * MIN })])
          r.etas.tick()
        }
        left.push('b')
        r.steps.set('m', [step('a', 'shell', 'running', { startedAt: r.clock.now }), step('b', 'shell', 'passed', { startedAt: r.clock.now - 60 * MIN, endedAt: r.clock.now - 55 * MIN }), step('release', 'release', 'pending')])
        const release = () => r.etas.batch('m').coming.find((c) => c.id === 'release')!
        const first = release()
        expect(minutes(r, first.startAt)).toBe(10)
        // A look a few seconds on, so the plan has stood a while when the second run joins.
        r.clock.now += 20_000
        release()
        left.push('a', 'b')
        const second = release()
        expect(second.startAt! - first.startAt!).toBe(10 * MIN)
        expect(second.eta!.at - first.eta!.at).toBe(10 * MIN)
        expect(r.etas.batch('m').finish!.at).toBe(second.eta!.at)
      })

      it('starts the ready thread in the free slot while an older one waits for a thread outside the batch', async () => {
        // Cap two, one slot free: the older waits for an outside thread, the younger is ready.
        const live = new Set(['x'])
        const r = rig({ slots: () => ({ cap: 2, running: live.size, live }) })
        master(r)
        const x = started(r, 'x', { title: 'Outside work' } as Partial<SessionMeta>)
        estimate(r, 'x', [40, 15, 5])
        r.meta('old', { masterId: 'm', status: 'queued', after: 'x', title: 'Waits for it', createdAt: T0 + 1 } as Partial<SessionMeta>)
        await r.etas.ensure('old')
        r.meta('young', { masterId: 'm', status: 'queued', title: 'Ready', createdAt: T0 + 2 } as Partial<SessionMeta>)
        await r.etas.ensure('young')
        const b = board(r)
        expect(b.threads.get('young')!.startAt).toBe(r.clock.now)
        expect(b.threads.get('old')!.startAt).toBe(r.etas.thread(x)!.at)
      })

      it('admits no thread while the host is over its cap: the first slot freed opens nothing', async () => {
        // The cap came down to one with two harnesses up: one of this batch with a time, one that has none.
        const live = new Set(['a', 'u'])
        let cap = 1
        const r = rig({ slots: () => ({ cap, running: live.size, live }) })
        master(r)
        started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
        estimate(r, 'a', [40, 15, 5])
        r.meta('u', { status: 'waiting', title: 'Waits on him' } as Partial<SessionMeta>)
        r.meta('q', { masterId: 'm', status: 'queued', title: 'Waits for a slot' } as Partial<SessionMeta>)
        await r.etas.ensure('q')
        const over = board(r)
        expect(over.threads.get('q')).toBeNull()
        expect(over.batch.finish).toBeUndefined()
        // At its cap of two, the first slot freed is the thread's.
        cap = 2
        const at = board(r)
        expect(at.threads.get('q')!.startAt).toBe(at.threads.get('a')!.at)
      })

      it('counts no slot from a thread outside the batch once it stops for him, and says so with the change', async () => {
        // Cap one: an outside thread holds the only harness and is due; the child starts when it is.
        const live = new Set(['x'])
        const r = rig({ slots: () => ({ cap: 1, running: live.size, live }) })
        master(r)
        const x = started(r, 'x', { title: 'Outside work' } as Partial<SessionMeta>)
        estimate(r, 'x', [40, 15, 5])
        r.meta('q', { masterId: 'm', status: 'queued', title: 'Waits for a slot' } as Partial<SessionMeta>)
        await r.etas.ensure('q')
        const due = r.etas.thread(x)!.at
        r.etas.tick()
        expect(board(r).threads.get('q')!.startAt).toBe(due)
        const finishes: (number | null)[] = []
        r.etas.onFinish((masterId, eta) => void (masterId === 'm' && finishes.push(eta?.at ?? null)))
        // It asks him something, its harness still up: the slot is held and when it frees is not known.
        r.row('x', 2, { type: 'status', status: 'waiting' })
        r.set('x', { status: 'waiting' })
        await flushed()
        expect(finishes.at(-1)).toBeNull()
        const stopped = board(r)
        expect(stopped.threads.get('q')).toBeNull()
        expect(stopped.batch.finish).toBeUndefined()
      })

      it('never lets a thread outside the batch answer to a planned name', async () => {
        const live = new Set(['x'])
        const r = rig({ slots: () => ({ cap: 3, running: live.size, live }) })
        master(r)
        const x = started(r, 'x', { title: 'Search API' } as Partial<SessionMeta>)
        estimate(r, 'x', [3, 2, 1])
        r.meta('q', { masterId: 'm', status: 'queued', after: 'x', title: 'Waits for the outside one' } as Partial<SessionMeta>)
        await r.etas.ensure('q')
        r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Search API', minutes: 120 }, { title: 'Client', minutes: 5, after: ['Search API'] }] })
        const b = board(r)
        const plan = b.batch.coming.find((c) => c.title === 'Search API')!
        const client = b.batch.coming.find((c) => c.title === 'Client')!
        expect(r.etas.thread(x)!.at).toBeLessThan(plan.eta!.at - 60 * MIN)
        // Client starts when the batch's own Search API is done, two hours on, not when the outside thread is.
        expect(client.startAt).toBe(plan.eta!.at)
        expect(b.batch.finish!.at).toBe(client.eta!.at)
      })

      it('takes a finish away when a stopped thread will not be taken up again, its state and failure unchanged', async () => {
        const r = rig()
        master(r)
        started(r, 's', { masterId: 'm', title: 'Stopped on a limit' } as Partial<SessionMeta>)
        r.row('s', 5, { type: 'status', status: 'idle' })
        const failure = (state: string) => ({ kind: 'rate_limited', summary: 'out', limit: { resetsAt: r.clock.now + 120 * MIN }, resume: { made: 0, state } })
        r.set('s', { status: 'idle', failure: failure('owed') } as unknown as Partial<SessionMeta>)
        r.etas.tick()
        const finishes: (number | null)[] = []
        r.etas.onFinish((masterId, eta) => void (masterId === 'm' && finishes.push(eta?.at ?? null)))
        expect(r.etas.batch('m').finish!.at).toBeGreaterThan(r.clock.now + 120 * MIN)
        // The host's one retry is spent: it waits on him now, with the same status and the same kind of failure.
        r.set('s', { status: 'idle', failure: failure('spent') } as unknown as Partial<SessionMeta>)
        await flushed()
        expect(finishes.at(-1)).toBeNull()
        expect(r.etas.board('m').batch.finish).toBeUndefined()
      })

      it('keeps the head on the latest row when the latest thread is done, and gives none while a check with no row is still to start', () => {
        const left: string[] = []
        const r = rig({ eachLanding: () => ['a', 'b'], landingLeft: () => left })
        master(r)
        started(r, 'long', { masterId: 'm' } as Partial<SessionMeta>)
        estimate(r, 'long', [40, 15, 5])
        started(r, 'short', { masterId: 'm' } as Partial<SessionMeta>)
        estimate(r, 'short', [20, 10, 5])
        const two = board(r)
        expect(two.batch.finish!.at).toBe(Math.max(two.threads.get('long')!.at, two.threads.get('short')!.at))
        expect(two.threads.get('long')!.at).toBeGreaterThan(two.threads.get('short')!.at)
        // The later one is done: the head is the row left, at once.
        r.etas.landed('long')
        r.row('long', 3, { type: 'status', status: 'done' })
        r.set('long', { status: 'done' })
        const one = r.etas.board('m')
        expect(one.batch.finish!.at).toBe(one.threads.get('short')!.at)
        // A check runs after that landing, five minutes as before, past the row left: its row is the last.
        for (const id of ['a', 'b']) {
          r.steps.set('m', [step(id, 'shell', 'running', { startedAt: r.clock.now })])
          r.etas.tick()
          r.steps.set('m', [step(id, 'shell', 'passed', { startedAt: r.clock.now, endedAt: r.clock.now + 5 * MIN })])
          r.etas.tick()
        }
        r.etas.landed('short')
        r.row('short', 4, { type: 'status', status: 'done' })
        r.set('short', { status: 'done' })
        r.steps.set('m', [step('a', 'shell', 'running', { startedAt: r.clock.now }), step('b', 'shell', 'passed', { startedAt: r.clock.now - 60 * MIN, endedAt: r.clock.now - 55 * MIN })])
        const running = board(r).batch
        expect(running.finish!.at).toBe(running.coming.find((c) => c.id === 'a')!.eta!.at)
        // B is still to start behind it: it is a row of its own, after A's, and the head is its time.
        left.push('b')
        const both = board(r).batch
        const b = both.coming.find((c) => c.id === 'landing:b')!
        expect(b.landing).toEqual({})
        expect(b.startAt).toBe(both.coming.find((c) => c.id === 'a')!.eta!.at)
        expect(b.eta!.at).toBe(b.startAt! + 5 * MIN)
        expect(both.finish!.at).toBe(b.eta!.at)
      })

      describe('the second read (Sol, eight more)', () => {
        it('starts a planned thread when the short one before it says it is done, never before, and counts a plan stated again from then', () => {
          const r = rig()
          master(r)
          const plan = (threads: { title: string; minutes: number; after?: string[] }[]) => r.etas.planThreads(r.metas.get('m')!, { threads })
          plan([{ title: 'Build API', minutes: 1 }, { title: 'Ship client', minutes: 30, after: ['Build API'] }])
          board(r)
          // A minute on, neither has started: the first cannot be said done before 9:02, and the second starts then.
          r.clock.now = T0 + MIN
          const b = board(r).batch
          const [build, ship] = [b.coming.find((c) => c.title === 'Build API')!, b.coming.find((c) => c.title === 'Ship client')!]
          expect(build.eta!.at).toBe(T0 + 2 * MIN)
          expect(ship.startAt).toBe(build.eta!.at)
          expect(ship.eta!.at).toBe(T0 + 32 * MIN)
          expect(b.finish!.at).toBe(ship.eta!.at)
          // A free hour-long plan, then a prerequisite named two minutes on, done or not: counted from the edit.
          plan([{ title: 'Ship client', minutes: 60 }])
          expect(board(r).batch.coming[0].eta!.at).toBe(T0 + 61 * MIN)
          r.clock.now = T0 + 3 * MIN
          r.meta('api', { masterId: 'm', status: 'done', title: 'Build API' } as Partial<SessionMeta>)
          plan([{ title: 'Ship client', minutes: 60, after: ['Build API'] }])
          expect(board(r).batch.coming[0].eta!.at).toBe(T0 + 63 * MIN)
        })

        it('gives the one free slot to the oldest ready thread, its rows read or not', async () => {
          const r = rig({ slots: () => ({ cap: 1, running: 0 }) })
          master(r)
          // The older one's rows are still unread; the younger one's are read.
          r.meta('old', { masterId: 'm', status: 'queued', title: 'Older', createdAt: T0 + 1 } as Partial<SessionMeta>)
          r.meta('young', { masterId: 'm', status: 'queued', title: 'Younger', createdAt: T0 + 2 } as Partial<SessionMeta>)
          await r.etas.ensure('young')
          const unread = board(r)
          // The slot is the older one's: the younger has no start until the older has a time.
          expect(unread.threads.get('old')).toBeNull()
          expect(unread.threads.get('young')).toBeNull()
          await r.etas.ensure('old')
          await Promise.resolve()
          const read = r.etas.board('m')
          expect(read.threads.get('old')!.startAt).toBe(r.clock.now)
          expect(read.threads.get('young')!.startAt).toBe(read.threads.get('old')!.at)
        })

        it('starts the younger thread in the only slot when what the older waits for holds none here', async () => {
          const live = new Set<string>()
          const r = rig({ slots: () => ({ cap: 1, running: live.size, live }) })
          master(r)
          const x = started(r, 'x', { title: 'Outside work' } as Partial<SessionMeta>)
          estimate(r, 'x', [40, 15, 5])
          r.meta('old', { masterId: 'm', status: 'queued', after: 'x', title: 'Waits for it', createdAt: T0 + 1 } as Partial<SessionMeta>)
          await r.etas.ensure('old')
          r.meta('young', { masterId: 'm', status: 'queued', title: 'Ready', createdAt: T0 + 2 } as Partial<SessionMeta>)
          await r.etas.ensure('young')
          const b = board(r)
          expect(b.threads.get('young')!.startAt).toBe(r.clock.now)
          // The older takes the slot when both the outside thread is due and the younger has freed it.
          expect(b.threads.get('old')!.startAt).toBe(Math.max(r.etas.thread(x)!.at, b.threads.get('young')!.at))
        })

        it('charges a start the scheduler has reserved to the slot it already holds', async () => {
          // Two slots: the oldest waiter's start is reserved (it is among the live, still marked queued).
          const live = new Set(['old'])
          const r = rig({ slots: () => ({ cap: 2, running: live.size, live }) })
          master(r)
          r.meta('old', { masterId: 'm', status: 'queued', title: 'Older', createdAt: T0 + 1 } as Partial<SessionMeta>)
          await r.etas.ensure('old')
          r.meta('young', { masterId: 'm', status: 'queued', title: 'Younger', createdAt: T0 + 2 } as Partial<SessionMeta>)
          await r.etas.ensure('young')
          const b = board(r)
          expect(b.threads.get('old')!.startAt).toBe(r.clock.now)
          expect(b.threads.get('young')!.startAt).toBe(r.clock.now)
        })

        it('finds the batch own archived landing under a name an outside thread also has', async () => {
          const live = new Set(['x'])
          const r = rig({ slots: () => ({ cap: 3, running: live.size, live }), archived: () => [{ id: 'gone', title: 'Search API' }] })
          master(r)
          started(r, 'x', { title: 'Search API' } as Partial<SessionMeta>)
          estimate(r, 'x', [40, 15, 5])
          r.meta('q', { masterId: 'm', status: 'queued', after: 'x', title: 'Waits for the outside one' } as Partial<SessionMeta>)
          await r.etas.ensure('q')
          r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Ship client', minutes: 60, after: ['Search API'] }] })
          const client = board(r).batch.coming.find((c) => c.title === 'Ship client')!
          // The landing it waits for is the batch's own, and is done: it can start now.
          expect(client.startAt).toBe(r.clock.now)
          expect(client.eta!.at).toBe(r.clock.now + 60 * MIN)
        })

        it('looks again when a thread another waits for is archived: the wait is met', async () => {
          const live = new Set(['x'])
          const metas = { of: null as Map<string, SessionMeta> | null }
          const r = rig({ slots: () => ({ cap: 2, running: live.size, live }), afterMet: (meta) => !meta.after || !!metas.of?.get(meta.after)?.archived || metas.of?.get(meta.after)?.status === 'done' })
          metas.of = r.metas
          master(r)
          const x = started(r, 'x', { title: 'Outside work' } as Partial<SessionMeta>)
          estimate(r, 'x', [40, 15, 5])
          r.set('x', { status: 'running' })
          r.meta('q', { masterId: 'm', status: 'queued', after: 'x', title: 'After it' } as Partial<SessionMeta>)
          await r.etas.ensure('q')
          r.etas.tick()
          expect(r.etas.board('m').threads.get('q')!.startAt).toBe(r.etas.thread(x)!.at)
          // It is archived: nothing is left to wait for, and the board says so without a tick.
          live.delete('x')
          r.set('x', { archived: true })
          expect(r.etas.board('m').threads.get('q')!.startAt).toBe(r.clock.now)
        })

        it('gives a resume the master gave minutes for what its own tasks have left, queued and started alike', async () => {
          const r = rig({ slots: () => ({ cap: 2, running: 0 }) })
          master(r)
          r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Build API', minutes: 60 }] })
          started(r, 'a', { masterId: 'm', title: 'Build API' } as Partial<SessionMeta>)
          r.set('a', { status: 'running' })
          estimate(r, 'a', [200, 180, 160])
          r.row('a', 2, { type: 'status', status: 'stopped' })
          r.clock.now = T0 + 10 * MIN
          r.set('a', { status: 'queued' })
          const waiting = board(r).threads.get('a')!
          // Far past the master's hour: its own list says how long.
          expect(minutes(r, waiting.at)).toBeGreaterThan(90)
          r.row('a', 10, { type: 'status', status: 'running' })
          r.set('a', { status: 'running' })
          expect(Math.abs(board(r).threads.get('a')!.at - waiting.at)).toBeLessThanOrEqual(2 * MIN)
        })

        it('tells an open board when the merge queue or the checks left move, without a tick', async () => {
          const left: string[] = []
          const r = rig({ eachLanding: () => ['a', 'b'], landingLeft: () => left })
          master(r)
          started(r, 't', { masterId: 'm' } as Partial<SessionMeta>)
          r.etas.gateRan(12 * MIN)
          r.gate.set('t', 4)
          r.steps.set('m', [gateStep()])
          r.etas.tick()
          const pushed: { finish?: { at: number }; coming: { startAt?: number }[] }[] = []
          r.etas.onBatch((masterId, eta) => void (masterId === 'm' && pushed.push(eta)))
          const before = r.etas.board('m').batch
          // The runs take a minute longer: the queue's change is told, and the board hears the new plan at once.
          r.etas.gateRan(13 * MIN)
          r.etas.gateRan(13 * MIN)
          r.etas.waitsChanged()
          await flushed()
          expect(pushed.at(-1)!.coming[0].startAt).toBe(before.coming[0].startAt! + 5 * MIN)
          expect(pushed.at(-1)!.finish!.at).toBe(before.finish!.at + 5 * MIN)
        })

        it('tells an open board when another run of the checks joins the line of a landing', async () => {
          const left: string[] = []
          const r = rig({ eachLanding: () => ['a', 'b'], landingLeft: () => left })
          master(r)
          r.meta('done', { masterId: 'm', status: 'done', title: 'Landed' } as Partial<SessionMeta>)
          const step = (id: string, kind: string, status: BatchStep['status'], more: Partial<BatchStep> = {}): BatchStep => ({ id, name: id, kind: kind as BatchStep['kind'], status, detail: '', at: null, log: [], ...more })
          for (const [id, kind, took] of [['a', 'shell', 5], ['b', 'shell', 5], ['release', 'release', 6]] as const) {
            r.steps.set('m', [step(id, kind, 'running', { startedAt: r.clock.now })])
            r.etas.tick()
            r.steps.set('m', [step(id, kind, 'passed', { startedAt: r.clock.now, endedAt: r.clock.now + took * MIN })])
            r.etas.tick()
          }
          left.push('b')
          r.steps.set('m', [step('a', 'shell', 'running', { startedAt: r.clock.now }), step('b', 'shell', 'passed', { startedAt: r.clock.now - 60 * MIN, endedAt: r.clock.now - 55 * MIN }), step('release', 'release', 'pending')])
          r.etas.tick()
          const pushed: { finish?: { at: number }; coming: { id: string; startAt?: number }[] }[] = []
          r.etas.onBatch((masterId, eta) => void (masterId === 'm' && pushed.push(eta)))
          const before = r.etas.board('m').batch.coming.find((c) => c.id === 'release')!.startAt!
          // The engine tells of the line's move; this batch alone is looked at, and its board hears the new start.
          left.push('a', 'b')
          r.etas.waitsChanged('m')
          await flushed()
          expect(pushed.at(-1)!.coming.find((c) => c.id === 'release')!.startAt).toBe(before + 10 * MIN)
          expect(pushed.at(-1)!.finish!.at).toBe(before + 16 * MIN)
        })

        it('sends one read to the other hosts at a time: a late answer never follows a newer one', async () => {
          const answers: ((value: { times: Record<string, never>; answered: string[] }) => void)[] = []
          const r = rig({ farKnown: () => [{ id: 'mac:x', title: 'The iOS proof', status: 'running' }], farTimes: () => new Promise((resolve) => void answers.push(resolve)) })
          master(r)
          r.etas.tick()
          r.etas.tick()
          // The first read is still out: no second one left.
          expect(answers).toHaveLength(1)
          answers[0]({ times: {}, answered: ['mac'] })
          await Promise.resolve()
          await Promise.resolve()
          await Promise.resolve()
          r.etas.tick()
          expect(answers).toHaveLength(2)
        })

        it('gives a closed batch no finish back from its stored steps or from a kept answer', () => {
          const open = ['m']
          const r = rig({ openMasters: () => open })
          master(r)
          r.meta('done', { masterId: 'm', status: 'done', title: 'Landed' } as Partial<SessionMeta>)
          const step = (status: BatchStep['status'], more: Partial<BatchStep> = {}): BatchStep => ({ id: 'release', name: 'Release', kind: 'release', status, detail: '', at: null, log: [], ...more })
          r.steps.set('m', [step('pending')])
          r.etas.tick()
          expect(r.etas.batch('m').finish).toBeDefined()
          // The engine closes it; its stored list still holds the step.
          open.length = 0
          r.etas.tick()
          expect(r.etas.board('m').batch.finish).toBeUndefined()
          expect(r.etas.batch('m')).toEqual({ coming: [] })
        })
      })

      describe('the third read (Sol, six more)', () => {
        it('looks again when a thread of the batch is archived, heard of before or not', async () => {
          const r = rig()
          master(r)
          // Stopped since before the host started: no change of its state was ever pushed here.
          r.meta('old', { masterId: 'm', status: 'stopped', title: 'Stopped long ago' } as Partial<SessionMeta>)
          started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
          estimate(r, 'a', [40, 15, 5])
          r.etas.tick()
          expect(r.etas.board('m').batch.finish).toBeUndefined()
          const finishes: (number | null)[] = []
          r.etas.onFinish((masterId, eta) => void (masterId === 'm' && finishes.push(eta?.at ?? null)))
          r.set('old', { archived: true })
          await flushed()
          expect(finishes.at(-1)).toBe(r.etas.board('m').threads.get('a')!.at)
          expect(r.etas.board('m').batch.finish).toBeDefined()
          // Told once: the same archived thread pushed again looks at nothing.
          const told = finishes.length
          r.set('old', { archived: true, title: 'Renamed' })
          await flushed()
          expect(finishes).toHaveLength(told)
        })

        it('finds the archived landing a plan waits for when the plan own title holds its name', () => {
          const r = rig({ archived: () => [{ id: 'gone', title: 'Search API' }] })
          master(r)
          r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Search API client', minutes: 60, after: ['Search API'] }] })
          const client = board(r).batch.coming[0]
          expect(client.startAt).toBe(r.clock.now)
          expect(client.eta!.at).toBe(r.clock.now + 60 * MIN)
        })

        it('gives the next slot to an older thread of another batch that waits for it, in the scheduler order', async () => {
          // Cap one: the only holder is of this batch and due; an older thread of another batch is ready too.
          const live = new Set(['h'])
          const line: SessionMeta[] = []
          const r = rig({ slots: () => ({ cap: 1, running: live.size, live }), line: () => ({ queued: line, closed: false }) })
          master(r)
          started(r, 'h', { masterId: 'm' } as Partial<SessionMeta>)
          estimate(r, 'h', [20, 5, 2])
          line.push(r.meta('theirs', { masterId: 'other', status: 'queued', title: 'Another batch', createdAt: T0 + 1 } as Partial<SessionMeta>))
          await r.etas.ensure('theirs')
          line.push(r.meta('mine', { masterId: 'm', status: 'queued', title: 'Mine', createdAt: T0 + 2 } as Partial<SessionMeta>))
          await r.etas.ensure('mine')
          const b = board(r)
          const freed = b.threads.get('h')!.at
          // The slot the holder frees is the older thread's: mine waits for the one that thread frees in turn.
          expect(b.threads.get('mine')!.startAt).toBeGreaterThan(freed + 5 * MIN)
          expect(b.threads.has('theirs')).toBe(false)
          // With no one ahead it is mine.
          line.shift()
          expect(board(r).threads.get('mine')!.startAt).toBe(freed)
        })

        it('pays a cap that came down with the slot a reserved start frees', async () => {
          // Cap one, two held: a start the scheduler reserved, and a thread that waits on him with no time.
          const live = new Set(['res', 'u'])
          const r = rig({ slots: () => ({ cap: 1, running: live.size, live }) })
          master(r)
          r.meta('u', { status: 'waiting', title: 'Waits on him' } as Partial<SessionMeta>)
          r.meta('res', { masterId: 'm', status: 'queued', title: 'Reserved', createdAt: T0 + 1 } as Partial<SessionMeta>)
          await r.etas.ensure('res')
          r.meta('w', { masterId: 'm', status: 'queued', title: 'Waits for a slot', createdAt: T0 + 2 } as Partial<SessionMeta>)
          await r.etas.ensure('w')
          const b = board(r)
          expect(b.threads.get('res')!.startAt).toBe(r.clock.now)
          // The slot the reserved one frees brings the host down to its cap: it opens nothing for the next thread.
          expect(b.threads.get('w')).toBeNull()
          expect(b.batch.finish).toBeUndefined()
        })
      })

      describe('round 7 (the design council)', () => {
        const step = (id: string, kind: string, status: BatchStep['status'], more: Partial<BatchStep> = {}): BatchStep => ({ id, name: id, kind: kind as BatchStep['kind'], status, detail: '', at: null, log: [], ...more })
        /** A step of this kind seen to run this long, so the host knows how long it takes. */
        const learn = (r: Rig, id: string, kind: string, took: number): void => {
          r.steps.set('m', [step(id, kind, 'running', { startedAt: r.clock.now })])
          r.etas.tick()
          r.steps.set('m', [step(id, kind, 'passed', { startedAt: r.clock.now, endedAt: r.clock.now + took * MIN })])
          r.etas.tick()
          r.steps.set('m', [])
        }

        it('never revives a time another host gave once its moment has passed, and tells what that host says next as it arrives', async () => {
          type Answer = { times: Record<string, { at: number; low: number; high: number; asOf: number; basis: { from: 'history'; samples: number } }>; answered: string[] }
          const asks: ((a: Answer) => void)[] = []
          const r = rig({ farKnown: () => [{ id: 'mac:x', title: 'The iOS proof', status: 'running' }], farTimes: () => new Promise<Answer>((resolve) => void asks.push(resolve)) })
          master(r)
          const said = (at: number): Answer => ({ times: { 'mac:x': { at, low: at - MIN, high: at + 5 * MIN, asOf: r.clock.now, basis: { from: 'history', samples: 3 } } }, answered: ['mac'] })
          const reply = async (a: Answer): Promise<void> => {
            asks.shift()!(a)
            for (let i = 0; i < 4; i++) await Promise.resolve()
          }
          r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Write it up', minutes: 20, after: ['The iOS proof'] }] })
          const pushed: { finish?: { at: number } }[] = []
          r.etas.onBatch((masterId, eta) => void (masterId === 'm' && pushed.push(eta)))
          // 9:00: the Mac says its thread is due 9:10. The reply is told as it arrives, with no tick.
          r.etas.tick()
          await reply(said(T0 + 10 * MIN))
          expect(pushed.at(-1)!.finish!.at).toBe(T0 + 30 * MIN)
          // 9:13: the link is up and an ask is out, but that time has passed. It is no time: no finish a minute
          // out, and nothing behind it timed from it.
          r.clock.now = T0 + 13 * MIN
          const stale = board(r).batch
          expect(stale.finish).toBeUndefined()
          expect(stale.coming[0].eta).toBeUndefined()
          expect(asks).toHaveLength(1)
          // The Mac answers 9:25: the board hears the new plan then.
          await reply(said(T0 + 25 * MIN))
          expect(pushed.at(-1)!.finish!.at).toBe(T0 + 45 * MIN)
          // And an answer that gives no time takes the finish away as it arrives.
          r.etas.tick()
          await reply({ times: {}, answered: ['mac'] })
          expect(pushed.at(-1)!.finish).toBeUndefined()
        })

        it('counts a waiter of another batch behind the thread it waits for: the slot that thread frees is its, not a younger thread of this batch', async () => {
          // Cap one. An outside holder is due; an older outside waiter depends on it; a younger child here is ready.
          const live = new Set(['h'])
          const line: SessionMeta[] = []
          let closed = false
          const r = rig({ slots: () => ({ cap: 1, running: live.size, live }), line: () => ({ queued: line, closed }) })
          master(r)
          const h = started(r, 'h', { title: 'Holds the slot' } as Partial<SessionMeta>)
          estimate(r, 'h', [4, 1, 1])
          line.push(r.meta('theirs', { masterId: 'other', status: 'queued', after: 'h', title: 'Waits for the holder', createdAt: T0 + 1 } as Partial<SessionMeta>))
          await r.etas.ensure('theirs')
          line.push(r.meta('mine', { masterId: 'm', status: 'queued', title: 'Ready', createdAt: T0 + 2 } as Partial<SessionMeta>))
          await r.etas.ensure('mine')
          const freed = r.etas.thread(h)!.at
          const b = board(r)
          // The slot the holder frees goes to the older waiter, which is ready just then; mine starts when that one is done.
          expect(b.threads.get('mine')!.startAt).toBeGreaterThan(freed + 5 * MIN)
          expect([...b.threads.keys()]).toEqual(['mine'])
          // With no one ahead it is mine.
          line.shift()
          expect(board(r).threads.get('mine')!.startAt).toBe(freed)
          // The scheduler's own order decides a tie of age, whatever order the threads are listed in.
          const twin = r.meta('twin', { masterId: 'm', status: 'queued', title: 'Same age', createdAt: T0 + 2 } as Partial<SessionMeta>)
          await r.etas.ensure('twin')
          line.unshift(twin)
          const tie = board(r).threads
          expect(tie.get('twin')!.startAt).toBe(freed)
          expect(tie.get('mine')!.startAt).toBe(tie.get('twin')!.at)
          // While the scheduler admits no one (memory is short), a free slot is no start: no time, and no finish.
          live.clear()
          closed = true
          const shut = board(r)
          expect(shut.threads.get('mine')).toBeNull()
          expect(shut.batch.finish).toBeUndefined()
          closed = false
          expect(board(r).threads.get('twin')!.startAt).toBe(r.clock.now)
        })

        it('asks the gate queue for its own run of a step: two batches with one title each queueing Tests are not one', () => {
          const r = rig({ stepQueue: (masterId, stepId) => (stepId !== 'gate' ? null : masterId === 'm' ? { running: 0 } : { ahead: 1 }) })
          for (const id of ['m', 'n']) {
            r.meta(id, { isMaster: true, threadType: 'chat', status: 'watching', title: 'Batch' } as Partial<SessionMeta>)
            r.meta(`${id}-done`, { masterId: id, status: 'done', title: 'Landed' } as Partial<SessionMeta>)
            r.steps.set(id, [{ ...gateStep(), status: 'running', startedAt: r.clock.now }])
          }
          const [first, second] = [r.etas.batch('m'), r.etas.batch('n')]
          // The one that runs is due a run from now; the one behind it, a run later.
          expect(first.coming[0].startAt).toBe(r.clock.now)
          expect(second.coming[0].startAt).toBeGreaterThan(r.clock.now)
          expect(second.finish!.at - first.finish!.at).toBe(second.coming[0].startAt! - r.clock.now)
        })

        it('counts the checks a landing still owes: a row after the last thread to merge, and the batch done after it', async () => {
          const left: string[] = []
          const landed = new Set<string>()
          const r = rig({ eachLanding: () => ['tests'], landingLeft: () => left, lands: (_m, t) => (landed.has(t.id) ? 1 : 0) })
          master(r)
          learn(r, 'tests', 'shell', 12)
          // No end step. The rules run Tests after each landing; it has run before and says Passed.
          r.steps.set('m', [step('tests', 'shell', 'passed', { startedAt: r.clock.now - 60 * MIN, endedAt: r.clock.now - 48 * MIN })])
          started(r, 'a', { masterId: 'm', title: 'Conflict screen' } as Partial<SessionMeta>)
          estimate(r, 'a', [20, 5, 5])
          const one = board(r)
          const merges = one.threads.get('a')!.at
          const owed = one.batch.coming.find((c) => c.id === 'landing:tests')!
          expect(owed).toMatchObject({ kind: 'step', title: 'tests', landing: { after: 'Conflict screen' }, startAt: merges })
          // How long the check takes here, by its own runs.
          const run = owed.eta!.at - merges
          expect(run).toBeGreaterThanOrEqual(5 * MIN)
          // The batch is not done when its last thread merges: a run of the check later, as the last row says.
          expect(one.batch.finish!.at).toBe(merges + run)
          // A second thread due ten minutes sooner: its run and the last one go one at a time.
          started(r, 'b', { masterId: 'm', title: 'Offline banner' } as Partial<SessionMeta>)
          estimate(r, 'b', [12, 4, 4])
          const two = board(r)
          const [first, last] = [two.threads.get('b')!.at, two.threads.get('a')!.at]
          expect(first).toBeLessThan(last)
          expect(first + run).toBeGreaterThan(last)
          const row = two.batch.coming.find((c) => c.id === 'landing:tests')!
          expect(row.landing).toEqual({ after: 'Conflict screen' })
          expect(row.startAt).toBe(first + run)
          // The head is that row's own time: two runs after the first landing, to the minute a time is said to.
          expect(two.batch.finish!.at).toBe(row.eta!.at)
          expect(Math.abs(row.eta!.at - (first + 2 * run))).toBeLessThanOrEqual(MIN)
          // The thread that has landed owes none: its run is on the engine's line, and the finish is where it was.
          landed.add('b')
          r.etas.landed('b')
          left.push('tests')
          r.row('b', 3, { type: 'status', status: 'done' })
          r.set('b', { status: 'done' })
          const after = board(r).batch
          expect(after.finish!.at).toBeGreaterThanOrEqual(last + run)
          expect(after.coming.filter((c) => c.id === 'landing:tests')).toHaveLength(1)
        })

        it('has no finish, and says why, while a check a landing owes has no known length', () => {
          const r = rig({ eachLanding: () => ['smoke'], lands: () => 0 })
          master(r)
          // A kind of step this host has never seen run.
          r.steps.set('m', [step('smoke', 'proof', 'pending')])
          started(r, 'a', { masterId: 'm', title: 'Conflict screen' } as Partial<SessionMeta>)
          estimate(r, 'a', [20, 5, 5])
          const b = board(r).batch
          expect(b.finish).toBeUndefined()
          expect(b.coming.find((c) => c.id === 'landing:smoke')).toMatchObject({ title: 'smoke', landing: { after: 'Conflict screen' } })
          expect(b.coming.find((c) => c.id === 'landing:smoke')!.eta).toBeUndefined()
          expect(b.heldBy).toEqual({ title: 'smoke', more: 0, why: 'no-time' })
          // A batch that holds its branches for the end owes no check after a landing.
          const held = rig({ eachLanding: () => ['smoke'], lands: () => null })
          master(held)
          held.steps.set('m', [step('smoke', 'proof', 'pending')])
          started(held, 'a', { masterId: 'm' } as Partial<SessionMeta>)
          estimate(held, 'a', [20, 5, 5])
          expect(board(held).batch.finish!.at).toBe(board(held).threads.get('a')!.at)
        })

        it('counts a day of work that has not begun as a day: planned at 9:00 and unstarted at 11:00, it is not done at 9:00 next day', () => {
          const r = rig()
          master(r)
          r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'The long one', minutes: 1440 }, { title: 'Write it up', minutes: 30, after: ['The long one'] }] })
          const DAY = 1440 * MIN
          const at = () => {
            const b = board(r).batch
            return { long: b.coming[0].eta!.at, next: b.coming[1].startAt!, finish: b.finish!.at }
          }
          expect(at().long).toBe(T0 + DAY)
          // Looked at every half minute for two hours, as the host does.
          for (let t = T0 + 30_000; t <= T0 + 120 * MIN; t += 30_000) {
            r.clock.now = t
            const said = at()
            // Never more than five minutes short of its whole length, and what waits for it moves with it.
            expect(said.long).toBeGreaterThanOrEqual(t + DAY - 5 * MIN - 30_000)
            expect(said.next).toBe(said.long)
            expect(said.finish).toBe(said.long + 30 * MIN)
          }
          expect(at().long).toBeGreaterThanOrEqual(T0 + 120 * MIN + DAY - 5 * MIN)
        })

        it('tells one forecast as one: the rows that moved leave with the batch own times, once for a burst of events', async () => {
          const r = rig()
          master(r)
          const only = started(r, 'a', { masterId: 'm', title: 'The only thread' } as Partial<SessionMeta>)
          r.meta('q', { masterId: 'm', status: 'queued', after: 'a', title: 'Waits for it' } as Partial<SessionMeta>)
          await r.etas.ensure('q')
          r.steps.set('m', [gateStep()])
          r.etas.tick()
          await flushed()
          const sent: string[] = []
          r.etas.onThreads((ids, together) => void sent.push(`rows ${together ? 'together' : 'later'} ${[...ids].sort().join(',')}`))
          r.etas.onBatch((masterId, eta) => void (masterId === 'm' && sent.push(`batch ${eta.finish ? 'timed' : 'untimed'}`)))
          const looks = vi.spyOn(r.etas as unknown as { outlookOf(id: string): unknown }, 'outlookOf')
          // A burst in one turn: it asks him something, the queue moves twice, a step's times move.
          r.row('a', 2, { type: 'status', status: 'waiting' })
          r.set('a', { status: 'waiting' })
          r.etas.waitsChanged()
          r.etas.waitsChanged('m')
          r.etas.waitsChanged()
          // Nothing is told inside the turn, and a read in it is of a fresh look, never the kept one.
          expect(sent.filter((line) => line.startsWith('batch') || line.includes('together'))).toEqual([])
          expect(r.etas.board('m').batch.finish).toBeUndefined()
          looks.mockClear()
          await flushed()
          // One look for the batch, however many events, and its rows and its own times in the same breath, the rows first.
          expect(looks).toHaveBeenCalledTimes(1)
          expect(sent.filter((line) => line.startsWith('batch') || line.includes('together'))).toEqual(['rows together a,q', 'batch untimed'])
          void only
        })

        describe('the read of these fixes (Sol, six faults)', () => {
          type Answer = { times: Record<string, { at: number; low: number; high: number; asOf: number; basis: { from: 'history'; samples: number } }>; answered: string[] }

          it('takes no time from a reply that was out when its host dropped: only a read begun since answers for it', async () => {
            const far: { id: string; title: string; status: string; down?: boolean }[] = [{ id: 'mac:x', title: 'The iOS proof', status: 'running' }]
            const asks: ((a: Answer) => void)[] = []
            const r = rig({ farKnown: () => far, farTimes: () => new Promise<Answer>((resolve) => void asks.push(resolve)) })
            master(r)
            const said = (at: number): Answer => ({ times: { 'mac:x': { at, low: at - MIN, high: at + 5 * MIN, asOf: r.clock.now, basis: { from: 'history', samples: 3 } } }, answered: ['mac'] })
            const reply = async (a: Answer): Promise<void> => {
              asks.shift()!(a)
              for (let i = 0; i < 4; i++) await Promise.resolve()
            }
            // A read leaves. While it is out the Mac drops and comes back (the read still waits on another host).
            r.etas.tick()
            far[0].down = true
            r.etas.waitsChanged('m')
            await flushed()
            delete far[0].down
            r.etas.waitsChanged('m')
            await flushed()
            // Its answer holds what the Mac said before the drop: 9:20. It is not taken.
            await reply(said(T0 + 20 * MIN))
            expect(board(r).batch.finish).toBeUndefined()
            expect(board(r).batch.heldBy).toMatchObject({ title: 'The iOS proof' })
            // The next read began after the Mac came back: its answer stands.
            r.etas.tick()
            await reply(said(T0 + 25 * MIN))
            expect(board(r).batch.finish!.at).toBe(T0 + 25 * MIN)
          })

          it('owes the checks again for a thread that landed and is sent back, and not for the rest of the turn it landed in (Sol, three reads)', () => {
            // The engine says a thread has landed; the turn it landed in is noted as it lands, by when that turn began.
            const landedAt = new Map<string, number>()
            const r = rig({ eachLanding: () => ['tests'], landingLeft: () => [], lands: (_m, t) => landedAt.get(t.id) ?? 0 })
            master(r)
            learn(r, 'tests', 'shell', 12)
            r.steps.set('m', [step('tests', 'shell', 'passed', { startedAt: r.clock.now - 60 * MIN, endedAt: r.clock.now - 48 * MIN })])
            started(r, 'a', { masterId: 'm', title: 'Conflict screen' } as Partial<SessionMeta>)
            estimate(r, 'a', [20, 5, 5])
            const at = (minute: number): void => void (r.clock.now = T0 + minute * MIN)
            const lands = (): void => {
              landedAt.set('a', r.clock.now)
              r.etas.landed('a')
            }
            const owed = () => board(r).batch.coming.find((c) => c.id === 'landing:tests')
            expect(owed()).toBeDefined()
            // 9:01: it lands. Its report, a question to him in it and his answer are the same turn: nothing more is owed.
            at(1)
            lands()
            expect(owed()).toBeUndefined()
            r.row('a', 2, { type: 'status', status: 'waiting' })
            r.set('a', { status: 'waiting' })
            at(2)
            expect(owed()).toBeUndefined()
            r.row('a', 2, { type: 'status', status: 'running' })
            r.set('a', { status: 'running' })
            expect(owed()).toBeUndefined()
            // 9:03: the turn ends and it goes on watching a command it left running: still that landing's turn.
            r.row('a', 3, { type: 'turn-complete' })
            r.row('a', 3, { type: 'status', status: 'watching' })
            r.set('a', { status: 'watching' })
            at(3)
            expect(owed()).toBeUndefined()
            r.row('a', 4, { type: 'status', status: 'done' })
            r.set('a', { status: 'done' })
            at(4)
            expect(owed()).toBeUndefined()
            // 9:09: he sends it back for one more slice. Its second merge is to come, and Tests runs after it.
            r.row('a', 9, { type: 'user-text', text: 'One more slice.' })
            r.row('a', 9, { type: 'status', status: 'running' })
            r.set('a', { status: 'running' })
            at(9)
            const again = board(r)
            const row = again.batch.coming.find((c) => c.id === 'landing:tests')!
            expect(row).toMatchObject({ landing: { after: 'Conflict screen' }, startAt: again.threads.get('a')!.at })
            expect(again.batch.finish!.at).toBe(row.eta!.at)
            expect(again.batch.finish!.at).toBeGreaterThan(again.threads.get('a')!.at)
            // 9:12: it lands again, and its turn ends in the same millisecond (the council's round 8): that run is
            // the engine's, none is owed, and the next turn owes one all the same.
            at(12)
            lands()
            r.row('a', 12, { type: 'turn-complete' })
            r.row('a', 12, { type: 'status', status: 'done' })
            expect(owed()).toBeUndefined()
            r.row('a', 14, { type: 'user-text', text: 'And one more.' })
            r.row('a', 14, { type: 'status', status: 'running' })
            r.set('a', { status: 'running' })
            at(15)
            expect(owed()).toMatchObject({ landing: { after: 'Conflict screen' } })
          })

          it('keeps the turn a thread landed in across a restart, and says it does not know where that was never kept (the council, round 8)', async () => {
            const r = rig({ eachLanding: () => ['tests'], landingLeft: () => [], lands: () => T0 + 2 * MIN })
            master(r)
            learn(r, 'tests', 'shell', 12)
            const checks = [step('tests', 'shell', 'passed', { startedAt: r.clock.now - 60 * MIN, endedAt: r.clock.now - 48 * MIN })]
            r.steps.set('m', checks)
            started(r, 'a', { masterId: 'm', title: 'Conflict screen' } as Partial<SessionMeta>)
            estimate(r, 'a', [20, 5, 5])
            r.clock.now = T0 + 2 * MIN
            r.etas.landed('a')
            r.row('a', 3, { type: 'turn-complete' })
            r.row('a', 3, { type: 'status', status: 'done' })
            r.row('a', 9, { type: 'user-text', text: 'One more slice.' })
            r.row('a', 9, { type: 'status', status: 'running' })
            r.set('a', { status: 'running' })
            // A host that starts again over the same database and rows: it reads which turn the landing was in.
            const again = new Etas({
              db: r.db,
              meta: (id) => r.metas.get(id) ?? null,
              children: (masterId) => [...r.metas.values()].filter((m) => m.masterId === masterId && !m.parentId),
              readRows: async (id) => r.stored.get(id) ?? [],
              onEvent: () => () => undefined,
              onMeta: () => () => undefined,
              steps: () => checks,
              eachLanding: () => ['tests'],
              landingLeft: () => [],
              lands: () => T0 + 2 * MIN,
              openMasters: () => ['m'],
              batchOpen: (id) => id === 'm',
              now: () => r.clock.now
            })
            await again.ensure('a')
            r.clock.now = T0 + 10 * MIN
            const restarted = again.batch('m')
            expect(restarted.coming.find((c) => c.id === 'landing:tests')).toMatchObject({ landing: { after: 'Conflict screen' } })
            expect(restarted.finish!.at).toBe(restarted.coming.find((c) => c.id === 'landing:tests')!.eta!.at)
            again.dispose()
            // A landing from before the turn was kept (the engine says it landed; nothing was noted): whether the
            // checks are owed again is not known. They are listed with no time, and the batch has no finish.
            started(r, 'old', { masterId: 'm', title: 'Sync status bar' } as Partial<SessionMeta>)
            estimate(r, 'old', [20, 5, 5])
            const unsure = board(r).batch
            expect(unsure.coming.find((c) => c.id === 'landing:tests')).toEqual({ kind: 'step', id: 'landing:tests', title: 'tests', stepKind: 'shell', landing: {} })
            expect(unsure.finish).toBeUndefined()
            expect(unsure.heldBy).toEqual({ title: 'tests', more: 0, why: 'no-time' })
          })

          it('times a thread the master will start by the slot it must wait for, with no thread of the batch waiting (Sol, the second read)', () => {
            // Cap one, and A holds it. Nothing of this batch is queued; the master plans ten minutes for B.
            const r = rig({ slots: () => ({ cap: 1, running: 1, live: new Set(['a']) }) })
            master(r)
            started(r, 'a', { masterId: 'm', title: 'A' } as Partial<SessionMeta>)
            estimate(r, 'a', [20, 5, 5])
            r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'B', minutes: 10 }] })
            const look = board(r)
            const frees = look.threads.get('a')!.at
            const b = look.batch.coming.find((c) => c.title === 'B')!
            expect(b.startAt).toBe(frees)
            expect(b.eta!.at).toBe(frees + 10 * MIN)
            expect(look.batch.finish!.at).toBe(frees + 10 * MIN)
          })

          it('tells a row with the head though someone read the board in between (Sol, the second read)', async () => {
            const r = rig()
            master(r)
            started(r, 'a', { masterId: 'm', title: 'The only thread' } as Partial<SessionMeta>)
            estimate(r, 'a', [20, 10, 5])
            r.etas.tick()
            await flushed()
            const sent: string[] = []
            r.etas.onThreads((ids, together) => void sent.push(`rows ${together ? 'together' : 'later'} ${[...ids].join(',')}`))
            r.etas.onBatch((masterId) => void (masterId === 'm' && sent.push('batch')))
            // Its time moves; a second reader opens the board, which makes a look of its own; then the half-minute look.
            estimate(r, 'a', [80, 60, 15])
            r.etas.batch('m')
            r.etas.tick()
            expect(sent.slice(0, 2)).toEqual(['rows together a', 'batch'])
          })

          it('says a check that runs now as running, with its own time, never as what comes then (Sol, the second read)', () => {
            const r = rig({ eachLanding: () => ['tests'], landingLeft: () => [], lands: () => null })
            master(r)
            learn(r, 'tests', 'shell', 12)
            started(r, 'a', { masterId: 'm', title: 'The only thread' } as Partial<SessionMeta>)
            estimate(r, 'a', [8, 1, 1])
            r.steps.set('m', [step('tests', 'shell', 'running', { startedAt: r.clock.now })])
            const lines = r.etas.linesFor('m').join('\n')
            expect(lines).toMatch(/- running: tests: done about /)
            expect(lines).not.toMatch(/then tests/)
            expect(lines).toMatch(/tests is running, done about /)
          })

          it('tells the rows a half-minute look moved with the head, not half a second after it', async () => {
            const r = rig()
            master(r)
            started(r, 'a', { masterId: 'm', title: 'The only thread' } as Partial<SessionMeta>)
            estimate(r, 'a', [20, 10, 5])
            r.etas.tick()
            await flushed()
            const sent: string[] = []
            r.etas.onThreads((ids, together) => void sent.push(`rows ${together ? 'together' : 'later'} ${[...ids].join(',')}`))
            r.etas.onBatch((masterId, eta) => void (masterId === 'm' && sent.push(`batch ${String(eta.finish?.at)}`)))
            // Its time moves just before the look, and the look is the first to see it.
            estimate(r, 'a', [80, 60, 15])
            r.etas.tick()
            const row = r.etas.eta(r.metas.get('a')!)!.at
            expect(sent.slice(0, 2)).toEqual(['rows together a', `batch ${String(row)}`])
          })

          it('learns a step by how long it ran, never by how long it waited its turn', () => {
            const queue = new Map<string, { running: number } | { ahead: number }>()
            const r = rig({ stepQueue: (_m, id) => queue.get(id) ?? null })
            master(r)
            /** How long a shell step is taken to run now, by a pending one's own row. */
            const usual = (): number => {
              r.steps.set('m', [step('probe', 'shell', 'pending')])
              const at = board(r).batch.coming.find((c) => c.id === 'probe')!
              const took = at.eta!.at - at.startAt!
              r.steps.set('m', [])
              return took
            }
            const before = usual()
            expect(before).toBe(5 * MIN)
            // A shell step begins at 9:00 behind four runs, starts its own at 9:20 and is over at 9:25: the queue
            // says it ran five minutes, as it ends and before the step is marked over.
            const began = r.clock.now
            queue.set('ship', { ahead: 4 })
            r.steps.set('m', [step('ship', 'shell', 'running', { startedAt: began })])
            r.etas.tick()
            r.clock.now = began + 25 * MIN
            queue.delete('ship')
            r.etas.stepRan('m/ship', 5 * MIN)
            r.steps.set('m', [step('ship', 'shell', 'passed', { startedAt: began, endedAt: began + 25 * MIN })])
            r.etas.tick()
            r.steps.set('m', [])
            // Five minutes was learned: twenty-five would have made the next one read eleven.
            expect(usual()).toBe(5 * MIN)
            // A step that ran on no queue is learned by its own start and end, as before.
            const again = r.clock.now
            r.steps.set('m', [step('long', 'shell', 'running', { startedAt: again })])
            r.etas.tick()
            r.clock.now = again + 40 * MIN
            r.steps.set('m', [step('long', 'shell', 'passed', { startedAt: again, endedAt: again + 40 * MIN })])
            r.etas.tick()
            r.steps.set('m', [])
            expect(usual()).toBeGreaterThan(7 * MIN)
          })
        })

        describe('round 8 (the design council): a finish rests only on work the forecast can see whole', () => {
          type Said = { at: number; low: number; high: number; asOf: number; basis: { from: 'history'; samples: number } }
          const said = (r: Rig, minutes: number): Said => ({ at: T0 + minutes * MIN, low: T0 + (minutes - 5) * MIN, high: T0 + (minutes + 20) * MIN, asOf: r.clock.now, basis: { from: 'history', samples: 3 } })
          const settle = async (): Promise<void> => {
            for (let i = 0; i < 10; i++) await Promise.resolve()
          }

          it('28: takes a far thread state and its time from one reply: sent back to work on the Mac, it is not done by an older record', async () => {
            // 9:00. The record says "Remote proof" is idle from its last turn. He sent it back to work on the Mac,
            // whose reply says it runs and is due 10:00. A ten-minute plan waits for it.
            const far = [{ id: 'mac:x', title: 'Remote proof', status: 'idle' }]
            let answer: { times: Record<string, Said>; answered: string[]; states?: Record<string, { status: string }> } = { times: {}, answered: ['mac'], states: { 'mac:x': { status: 'idle' } } }
            const r = rig({ farKnown: () => far, farTimes: async () => answer })
            master(r)
            r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Release notes', minutes: 10, after: ['Remote proof'] }] })
            r.etas.tick()
            await settle()
            // Both agree it is at rest: the plan can start now.
            expect(board(r).batch.coming[0]).toMatchObject({ startAt: T0, eta: { at: T0 + 10 * MIN } })
            answer = { times: { 'mac:x': said(r, 60) }, answered: ['mac'], states: { 'mac:x': { status: 'running' } } }
            r.etas.tick()
            await settle()
            const now = board(r).batch
            expect(now.coming[0]).toMatchObject({ startAt: T0 + 60 * MIN, eta: { at: T0 + 70 * MIN } })
            expect(now.finish!.at).toBe(T0 + 70 * MIN)
            // A host that sends no state with its time (an older build): a time for a thread recorded at rest is
            // unresolved. Nothing starts on the record's word, and nothing is timed from the reply's.
            answer = { times: { 'mac:x': said(r, 60) }, answered: ['mac'] }
            r.etas.tick()
            await settle()
            const open = board(r).batch
            expect(open.coming[0].eta).toBeUndefined()
            expect(open.finish).toBeUndefined()
            expect(open.heldBy).toMatchObject({ title: 'Remote proof', why: 'no-time' })
          })

          it('28: takes no state from a reply older than the record: the record moves, and its host is asked again at once', async () => {
            const far = [{ id: 'mac:x', title: 'Remote proof', status: 'running' }]
            const asks: ((a: { times: Record<string, Said>; answered: string[]; states: Record<string, { status: string }> }) => void)[] = []
            const r = rig({ farKnown: () => far, farTimes: () => new Promise((resolve) => void asks.push(resolve)) })
            master(r)
            r.etas.tick()
            asks.shift()!({ times: { 'mac:x': said(r, 30) }, answered: ['mac'], states: { 'mac:x': { status: 'running' } } })
            await settle()
            expect(board(r).batch.finish!.at).toBe(T0 + 30 * MIN)
            // The record says it is done. The reply in hand, from before, says it runs until 9:30: not set in order.
            far[0].status = 'done'
            expect(board(r).batch.finish).toBeUndefined()
            expect(asks).toHaveLength(1)
            // Its host answers the read that left since: done, no time. Nothing is left to do.
            asks.shift()!({ times: {}, answered: ['mac'], states: { 'mac:x': { status: 'done' } } })
            await settle()
            expect(board(r).batch.heldBy).toBeUndefined()
            expect(board(r).threads.size).toBe(0)
          })

          it('29: a sub-master is done when its batch is: its row and the head above never stand before its own board', async () => {
            // 9:00. One running sub-master whose own turn has five minutes left; its child is due 9:20.
            const r = rig({ subOpen: (m) => m.id === 's' })
            master(r)
            started(r, 's', { masterId: 'm', isMaster: true, title: 'The phone half' } as Partial<SessionMeta>)
            estimate(r, 's', [3, 1, 1])
            started(r, 'c', { masterId: 's', title: 'Offline banner' } as Partial<SessionMeta>)
            estimate(r, 'c', [15, 3, 2])
            const below = (r.etas.batch('s'), r.etas.board('s'))
            const child = below.threads.get('c')!.at
            expect(below.batch.finish!.at).toBe(child)
            const above = board(r)
            expect(above.threads.get('s')!.at).toBe(child)
            expect(above.batch.finish!.at).toBe(child)
            // The sub-master's own turn was shorter than that.
            expect(r.etas.eta(r.metas.get('c')!)!.at).toBe(child)
            // The child's time moves: the board above hears with the sub-master's own, with no look of its own.
            const pushed: { finish?: { at: number } }[] = []
            r.etas.onBatch((masterId, eta) => void (masterId === 'm' && pushed.push(eta)))
            estimate(r, 'c', [90, 30, 20])
            r.etas.waitsChanged('s')
            await settle()
            const later = r.etas.board('s').batch.finish!.at
            expect(later).toBeGreaterThan(child + 30 * MIN)
            expect(pushed.at(-1)!.finish!.at).toBe(later)
            // Its batch has no finish (the child waits on him): the sub-master has no time above, and the head says who.
            r.row('c', 2, { type: 'status', status: 'waiting' })
            r.set('c', { status: 'waiting' })
            const held = board(r)
            expect(held.threads.get('s')).toBeNull()
            expect(held.batch.finish).toBeUndefined()
            expect(held.batch.heldBy).toMatchObject({ title: 'The phone half', why: 'no-time' })
          })

          it('30: the merge of a batch that lands all at once comes after its threads and before its end steps', () => {
            // 9:00. One branch is held; the last child is due 9:20. The merge pass takes four minutes, Tests twelve.
            // The engine holds one branch for the end (null: a batch that lands as its threads finish).
            let owed: number | null = 1
            const r = rig({ mergeOwed: () => owed })
            master(r)
            started(r, 'a', { masterId: 'm', title: 'The last child' } as Partial<SessionMeta>)
            estimate(r, 'a', [15, 3, 2])
            r.steps.set('m', [step('land', 'land', 'running', { startedAt: r.clock.now - 40 * MIN }), step('tests', 'gate', 'pending')])
            const look = board(r)
            const due = look.threads.get('a')!.at
            const [merge, tests] = look.batch.coming
            expect(merge).toMatchObject({ kind: 'step', id: 'land', stepKind: 'land', startAt: due, eta: { at: due + 4 * MIN } })
            expect(tests).toMatchObject({ id: 'tests', startAt: due + 4 * MIN, eta: { at: due + 16 * MIN } })
            expect(look.batch.finish!.at).toBe(due + 16 * MIN)
            // With none held yet the pass is owed all the same: the last child works toward a branch it will hold.
            owed = 0
            expect(board(r).batch.coming.map((c) => c.id)).toEqual(['land', 'tests'])
            // A batch that lands as its threads finish has no pass: Tests follows the threads.
            owed = null
            const plain = board(r).batch
            expect(plain.coming.map((c) => c.id)).toEqual(['tests'])
            expect(plain.finish!.at).toBe(due + 12 * MIN)
          })

          it('31: a thread on another host that landed and runs a second pass owes the checks again, by its own host word', async () => {
            // The Mac child has landed (this host's batch says when); it runs again and is due 9:30. Phone tests, five minutes, after each landing.
            const far = [{ id: 'mac:x', title: 'Mac child', status: 'running', landed: T0 - 30 * MIN }]
            let state: { status: string; turn?: number; landed?: number } = { status: 'running', turn: 3, landed: 2 }
            const r = rig({ farKnown: () => far, farTimes: async () => ({ times: { 'mac:x': said(r, 30) }, answered: ['mac'], states: { 'mac:x': state } }), eachLanding: () => ['phone'], landingLeft: () => [] })
            master(r)
            learn(r, 'phone', 'shell', 5)
            r.steps.set('m', [step('phone', 'shell', 'passed', { startedAt: T0 - 60 * MIN, endedAt: T0 - 55 * MIN })])
            r.etas.tick()
            await settle()
            const second = board(r).batch
            const row = second.coming.find((c) => c.id === 'landing:phone')!
            expect(row).toMatchObject({ landing: { after: 'Mac child' }, startAt: T0 + 30 * MIN })
            expect(second.finish!.at).toBe(row.eta!.at)
            expect(second.finish!.at).toBeGreaterThan(T0 + 30 * MIN)
            // Still in the turn it landed in (its report): none is owed.
            state = { status: 'running', turn: 2, landed: 2 }
            r.etas.tick()
            await settle()
            expect(board(r).batch.coming).toEqual([])
            expect(board(r).batch.finish!.at).toBe(T0 + 30 * MIN)
            // Its host does not say which turn it landed in (an older build, or a landing from before it kept one):
            // not known. The check is listed with no time, and there is no finish.
            state = { status: 'running', turn: 3 }
            r.etas.tick()
            await settle()
            const unsure = board(r).batch
            expect(unsure.coming).toEqual([{ kind: 'step', id: 'landing:phone', title: 'phone', stepKind: 'shell', landing: { after: 'Mac child' } }])
            expect(unsure.finish).toBeUndefined()
            expect(unsure.heldBy).toEqual({ title: 'phone', more: 0, why: 'no-time' })
          })

          describe('the read of these fixes (Sol, four faults)', () => {
            it('28: starts nothing on the record alone: with the answer still out, with a host that does not answer, and with a time gone by from a host that sends no state', async () => {
              // The record says idle; the Mac is working toward 10:00. The first look is made while the ask is out.
              const far = [{ id: 'mac:x', title: 'Remote proof', status: 'idle' }]
              const asks: ((a: { times: Record<string, Said>; answered: string[]; states?: Record<string, { status: string }> }) => void)[] = []
              const r = rig({ farKnown: () => far, farTimes: () => new Promise((resolve) => void asks.push(resolve)) })
              master(r)
              r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Release notes', minutes: 10, after: ['Remote proof'] }] })
              const pending = board(r).batch
              expect(pending.coming[0].eta).toBeUndefined()
              expect(pending.finish).toBeUndefined()
              expect(pending.heldBy).toMatchObject({ title: 'Remote proof', why: 'no-time' })
              // Its host does not answer this read (a timeout on a link that still says connected): nothing changes.
              asks.shift()!({ times: {}, answered: [] })
              await settle()
              expect(board(r).batch.finish).toBeUndefined()
              // An older host answers with a time and no state: at odds with the record. It stays unresolved, and
              // still does once that time has gone by: its host never said the work ended.
              r.etas.tick()
              asks.shift()!({ times: { 'mac:x': said(r, 4) }, answered: ['mac'] })
              await settle()
              expect(board(r).batch.finish).toBeUndefined()
              r.clock.now = T0 + 6 * MIN
              const gone = board(r).batch
              expect(gone.coming[0].eta).toBeUndefined()
              expect(gone.heldBy).toMatchObject({ title: 'Remote proof' })
            })

            it('28: gives a thread no time from an answer older than its record: recorded running again, the time its host gave before is not its time', async () => {
              const far = [{ id: 'mac:x', title: 'Remote proof', status: 'running' }]
              const asks: ((a: { times: Record<string, Said>; answered: string[]; states: Record<string, { status: string }> }) => void)[] = []
              const r = rig({ farKnown: () => far, farTimes: () => new Promise((resolve) => void asks.push(resolve)) })
              master(r)
              r.etas.tick()
              asks.shift()!({ times: { 'mac:x': said(r, 30) }, answered: ['mac'], states: { 'mac:x': { status: 'running' } } })
              await settle()
              expect(board(r).batch.finish!.at).toBe(T0 + 30 * MIN)
              // It stops, then runs again: the record moves twice. The 9:30 its host gave before is from another run.
              far[0].status = 'idle'
              board(r)
              far[0].status = 'running'
              expect(board(r).batch.finish).toBeUndefined()
              // Its host answers the read that left since.
              while (asks.length) asks.shift()!({ times: { 'mac:x': said(r, 50) }, answered: ['mac'], states: { 'mac:x': { status: 'running' } } })
              await settle()
              while (asks.length) asks.shift()!({ times: { 'mac:x': said(r, 50) }, answered: ['mac'], states: { 'mac:x': { status: 'running' } } })
              await settle()
              expect(board(r).batch.finish!.at).toBe(T0 + 50 * MIN)
            })

            it('29: a sub-master stopped on a question to him has no time, whatever its batch says; one that has only named its threads is timed by that plan', async () => {
              const r = rig({ subOpen: (m) => m.id === 's' })
              master(r)
              started(r, 's', { masterId: 'm', isMaster: true, title: 'The phone half' } as Partial<SessionMeta>)
              estimate(r, 's', [3, 1, 1])
              started(r, 'c', { masterId: 's', title: 'Offline banner' } as Partial<SessionMeta>)
              estimate(r, 'c', [15, 3, 2])
              expect(board(r).batch.finish).toBeDefined()
              // It asks him something mid-turn. Its child is still due 9:20, but its own turn is work the engine waits for.
              r.row('s', 1, { type: 'status', status: 'waiting' })
              r.set('s', { status: 'waiting' })
              const asked = board(r)
              expect(asked.threads.get('s')).toBeNull()
              expect(asked.batch.finish).toBeUndefined()
              expect(asked.batch.heldBy).toMatchObject({ title: 'The phone half', why: 'no-time' })
              // Another sub-master has started nothing: its own board has a twenty-minute thread it will start.
              const q = rig()
              master(q)
              started(q, 's', { masterId: 'm', isMaster: true, title: 'The phone half' } as Partial<SessionMeta>)
              estimate(q, 's', [1, 1, 1])
              q.etas.planThreads(q.metas.get('s')!, { threads: [{ title: 'Offline banner', minutes: 20 }] })
              const below = (q.etas.batch('s'), q.etas.board('s')).batch.finish!.at
              expect(below).toBeGreaterThanOrEqual(T0 + 20 * MIN)
              expect(board(q).threads.get('s')!.at).toBe(below)
              expect(board(q).batch.finish!.at).toBe(below)
            })

            it('29: says no slip on a sub-master row that shows its batch finish: the number would be counted from a plan the row never showed', () => {
              const r = rig({ subOpen: (m) => m.id === 's' })
              master(r)
              started(r, 's', { masterId: 'm', isMaster: true, title: 'The phone half' } as Partial<SessionMeta>)
              estimate(r, 's', [3, 1, 1])
              started(r, 'c', { masterId: 's', title: 'Offline banner' } as Partial<SessionMeta>)
              estimate(r, 'c', [10, 3, 2])
              board(r)
              // The child runs past its promise and is re-read far later: its own row says how late.
              r.clock.now = T0 + 40 * MIN
              estimate(r, 'c', [60, 20, 10])
              const below = (r.etas.batch('s'), r.etas.board('s'))
              expect(below.threads.get('c')!.slip).toBeGreaterThan(0)
              const row = board(r).threads.get('s')!
              expect(row.at).toBeGreaterThanOrEqual(below.batch.finish!.at)
              expect(row.slip).toBeUndefined()
            })

            it('30: counts the merge for work still to be held (a far thread its record calls idle, a thread only named) and lands before Tests whatever the rules list first', async () => {
              // Nothing is held yet. A Mac child that works toward a branch is recorded idle; its host says it runs until 10:00.
              const far = [{ id: 'mac:x', title: 'Mac child', status: 'idle', lander: true }]
              const r = rig({ mergeOwed: () => 0, farKnown: () => far, farTimes: async () => ({ times: { 'mac:x': said(r, 60) }, answered: ['mac'], states: { 'mac:x': { status: 'running' } } }) })
              master(r)
              // The rules list Tests ahead of Land.
              r.steps.set('m', [step('tests', 'gate', 'pending'), step('land', 'land', 'pending')])
              r.etas.tick()
              await settle()
              const look = board(r).batch
              expect(look.coming.map((c) => [c.id, c.startAt! - T0, c.eta!.at - T0])).toEqual([
                ['land', 60 * MIN, 64 * MIN],
                ['tests', 64 * MIN, 76 * MIN]
              ])
              expect(look.finish!.at).toBe(T0 + 76 * MIN)
              // A thread the master has only named, twenty minutes of implementation: its branch is merged too.
              const q = rig({ mergeOwed: () => 0 })
              master(q)
              q.steps.set('m', [step('land', 'land', 'pending'), step('tests', 'gate', 'pending')])
              q.etas.planThreads(q.metas.get('m')!, { threads: [{ title: 'Sync engine', minutes: 20 }] })
              const named = board(q).batch
              expect(named.coming.map((c) => c.id)).toEqual([expect.any(String), 'land', 'tests'])
              expect(named.finish!.at).toBe(T0 + 36 * MIN)
            })

            it('31: a landing is the turn its merge was asked for in, though it answers after the next turn began', () => {
              const landedAt = new Map<string, number>()
              const r = rig({ eachLanding: () => ['phone'], landingLeft: () => [], lands: (_m, t) => landedAt.get(t.id) ?? 0 })
              master(r)
              learn(r, 'phone', 'shell', 5)
              r.steps.set('m', [step('phone', 'shell', 'passed', { startedAt: T0 - 60 * MIN, endedAt: T0 - 55 * MIN })])
              started(r, 'a', { masterId: 'm', title: 'Sync engine' } as Partial<SessionMeta>)
              estimate(r, 'a', [20, 5, 5])
              // Turn 0 asks for its merge; the turn ends while the merge is still checked, and he sends it back.
              r.row('a', 5, { type: 'tool-call', callId: 'mb', name: 'mcp__app__merge_branch', input: {} })
              r.row('a', 6, { type: 'turn-complete' })
              r.row('a', 6, { type: 'status', status: 'idle' })
              r.row('a', 8, { type: 'user-text', text: 'One more slice.' })
              r.row('a', 8, { type: 'status', status: 'running' })
              r.set('a', { status: 'running' })
              // The merge answers now, in turn 1. It is turn 0's landing: turn 1 owes its own.
              r.clock.now = T0 + 9 * MIN
              landedAt.set('a', r.clock.now)
              r.etas.landed('a', T0 + 5 * MIN)
              const look = board(r)
              const row = look.batch.coming.find((c) => c.id === 'landing:phone')!
              expect(row).toMatchObject({ landing: { after: 'Sync engine' } })
              expect(look.batch.finish!.at).toBe(row.eta!.at)
              expect(look.batch.finish!.at).toBeGreaterThan(look.threads.get('a')!.at)
            })

            it('33: a row sent outside a forecast being told leaves under the next forecast number when the head moved with it, and the head follows', async () => {
              const r = rig()
              master(r)
              started(r, 'a', { masterId: 'm', title: 'The only thread' } as Partial<SessionMeta>)
              estimate(r, 'a', [20, 10, 5])
              r.etas.batchEta('m')
              r.etas.tick()
              await settle()
              const sent: string[] = []
              r.etas.onBatch((masterId, _eta, rev) => void (masterId === 'm' && sent.push(`head ${String(rev)}`)))
              // Its time moves, and a flush of the digests (another batch's, or a timer) reads its row before any look tells it.
              estimate(r, 'a', [80, 60, 15])
              r.clock.now += 2_000
              r.etas.withForecast('m', (rev) => void sent.push(`rows ${String(rev)}`))
              expect(sent).toHaveLength(2)
              expect(sent[0]).toMatch(/^rows \d+$/)
              expect(sent[1]).toBe(`head ${sent[0].slice(5)}`)
              // With the head as the boards have it, rows leave with no number.
              sent.length = 0
              r.etas.withForecast('m', (rev) => void sent.push(`rows ${String(rev)}`))
              expect(sent).toEqual(['rows undefined'])
            })
          })

          describe('the second read of these fixes (Sol, four faults)', () => {
            it('28: a reply that says where another thread stands and nothing of this one does not make it done: Release notes waits', async () => {
              // The record says Remote proof is idle. The Mac answers for its other child alone.
              const far = [
                { id: 'mac:x', title: 'Remote proof', status: 'idle' },
                { id: 'mac:y', title: 'Other child', status: 'running' }
              ]
              const r = rig({ farKnown: () => far, farTimes: async () => ({ times: { 'mac:y': said(r, 2) }, answered: ['mac'], states: { 'mac:y': { status: 'running' } } }) })
              master(r)
              r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Release notes', minutes: 10, after: ['Remote proof'] }] })
              board(r)
              await settle()
              r.etas.tick()
              await settle()
              const look = board(r).batch
              expect(look.coming.find((c) => c.title === 'Release notes')!.eta).toBeUndefined()
              expect(look.finish).toBeUndefined()
              expect(look.heldBy).toMatchObject({ title: 'Remote proof', why: 'no-time' })
            })

            it('28: a host in reach that lets two reads go by says nothing that still stands', async () => {
              const far = [{ id: 'mac:x', title: 'Remote proof', status: 'idle' }]
              let answers = true
              const r = rig({ farKnown: () => far, farTimes: async () => (answers ? { times: {}, answered: ['mac'], states: { 'mac:x': { status: 'idle' } } } : { times: {}, answered: [] }) })
              master(r)
              r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Release notes', minutes: 10, after: ['Remote proof'] }] })
              board(r)
              await settle()
              expect(board(r).batch.finish!.at).toBe(T0 + 10 * MIN)
              answers = false
              for (let i = 0; i < 2; i++) {
                r.clock.now += 30_000
                r.etas.tick()
                await settle()
              }
              const look = board(r).batch
              expect(look.finish).toBeUndefined()
              expect(look.heldBy).toMatchObject({ title: 'Remote proof' })
            })

            it('29: a sub-master at rest that has named a thread and started none is not done: the head above covers its plan', () => {
              const r = rig()
              master(r)
              started(r, 's', { masterId: 'm', isMaster: true, title: 'The phone half' } as Partial<SessionMeta>)
              started(r, 'b', { masterId: 'm', title: 'Other child' } as Partial<SessionMeta>)
              estimate(r, 'b', [1, 0.5, 0.5])
              r.etas.planThreads(r.metas.get('s')!, { threads: [{ title: 'Offline banner', minutes: 20 }] })
              // Its turn ends with nothing launched; the other child keeps the batch above open.
              r.row('s', 1, { type: 'turn-complete' })
              r.row('s', 1, { type: 'status', status: 'idle' })
              r.set('s', { status: 'idle' })
              const below = (r.etas.batch('s'), r.etas.board('s')).batch.finish!.at
              expect(below).toBeGreaterThanOrEqual(T0 + 20 * MIN)
              const above = board(r)
              expect(above.threads.get('s')!.at).toBe(below)
              expect(above.batch.finish!.at).toBe(below)
            })

            it('29: a sub-master whose turn is over (watching its batch) shows its batch finish, not what such a turn has taken', () => {
              const r = rig({ subOpen: (m) => m.id === 's' })
              master(r)
              const s = r.meta('s', { masterId: 'm', isMaster: true, title: 'The phone half' } as Partial<SessionMeta>)
              r.row('s', 0, { type: 'user-text', text: 'x'.repeat(1_200) })
              r.row('s', 0, { type: 'status', status: 'running' })
              started(r, 'c', { masterId: 's', title: 'Offline banner' } as Partial<SessionMeta>)
              estimate(r, 'c', [15, 3, 2])
              r.row('s', 1, { type: 'turn-complete' })
              r.row('s', 1, { type: 'status', status: 'watching' })
              r.set(s.id, { status: 'watching' })
              const below = (r.etas.batch('s'), r.etas.board('s')).batch.finish!.at
              expect(board(r).threads.get('s')!.at).toBe(below)
              expect(board(r).batch.finish!.at).toBe(below)
            })

            it('31: a landing is the turn it was asked for in, though a later turn asked again and was refused before it answered', () => {
              const landedAt = new Map<string, number>()
              const r = rig({ eachLanding: () => ['phone'], landingLeft: () => [], lands: (_m, t) => landedAt.get(t.id) ?? 0 })
              master(r)
              learn(r, 'phone', 'shell', 5)
              r.steps.set('m', [step('phone', 'shell', 'passed', { startedAt: T0 - 60 * MIN, endedAt: T0 - 55 * MIN })])
              started(r, 'a', { masterId: 'm', title: 'Sync engine' } as Partial<SessionMeta>)
              estimate(r, 'a', [20, 5, 5])
              r.row('a', 5, { type: 'tool-call', callId: 'mb', name: 'mcp__app__merge_branch', input: {} })
              r.row('a', 6, { type: 'turn-complete' })
              r.row('a', 6, { type: 'status', status: 'idle' })
              r.row('a', 8, { type: 'user-text', text: 'One more slice.' })
              r.row('a', 8, { type: 'status', status: 'running' })
              r.set('a', { status: 'running' })
              // Turn 1 asks to merge another branch and is refused: a landing is already under way.
              r.row('a', 8.5, { type: 'tool-call', callId: 'mb2', name: 'mcp__app__merge_branch', input: {} })
              r.row('a', 8.5, { type: 'tool-result', callId: 'mb2', output: 'This is the landing already under way; no second one was started.' })
              // The first answers now. It was asked for at 9:05, in turn 0: turn 1 owes its own.
              r.clock.now = T0 + 9 * MIN
              landedAt.set('a', r.clock.now)
              r.etas.landed('a', T0 + 5 * MIN)
              const look = board(r)
              const row = look.batch.coming.find((c) => c.id === 'landing:phone')!
              expect(row).toMatchObject({ landing: { after: 'Sync engine' } })
              expect(look.batch.finish!.at).toBe(row.eta!.at)
              expect(look.batch.finish!.at).toBeGreaterThan(look.threads.get('a')!.at)
            })

            it('31: a landing noted before its thread rows could be read is named once they are', async () => {
              const landedAt = new Map<string, number>()
              let fail = true
              const r = rig({ eachLanding: () => ['phone'], landingLeft: () => [], lands: (_m, t) => landedAt.get(t.id) ?? 0 })
              master(r)
              learn(r, 'phone', 'shell', 5)
              r.steps.set('m', [step('phone', 'shell', 'passed', { startedAt: T0 - 60 * MIN, endedAt: T0 - 55 * MIN })])
              started(r, 'a', { masterId: 'm', title: 'Sync engine' } as Partial<SessionMeta>)
              estimate(r, 'a', [20, 5, 5])
              // A host that has just started: the thread's rows are on disk, and the first read of them fails.
              const cold = new Etas({ ...(r.etas as unknown as { deps: EtasDeps }).deps, readRows: async (id) => (fail ? Promise.reject(new Error('busy')) : (r.stored.get(id) ?? [])), failed: () => undefined } as EtasDeps)
              landedAt.set('a', r.clock.now)
              cold.landed('a', T0 + 1 * MIN)
              await settle()
              fail = false
              await cold.ensure('a')
              // It landed in the turn it is in: it owes nothing more, and the batch has a finish.
              const look = (cold.batch('m'), cold.board('m'))
              expect(look.batch.coming.find((c) => c.id === 'landing:phone')).toBeUndefined()
              expect(look.batch.finish).toBeDefined()
              cold.dispose()
            })

            it('28 (the third read): a thread its host answered for and then leaves out of a reply is no longer done by the older answer', async () => {
              const far = [
                { id: 'mac:x', title: 'Remote proof', status: 'idle' },
                { id: 'mac:y', title: 'Other child', status: 'running' }
              ]
              let both = true
              const r = rig({
                farKnown: () => far,
                farTimes: async () => ({ times: { 'mac:y': said(r, 2) }, answered: ['mac'], states: { ...(both ? { 'mac:x': { status: 'idle' } } : {}), 'mac:y': { status: 'running' } } })
              })
              master(r)
              r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Release notes', minutes: 10, after: ['Remote proof'] }] })
              board(r)
              await settle()
              expect(board(r).batch.coming.find((c) => c.title === 'Release notes')!.eta).toBeDefined()
              both = false
              for (let i = 0; i < 4; i++) {
                r.clock.now += 30_000
                r.etas.tick()
                await settle()
                const look = board(r).batch
                expect(look.coming.find((c) => c.title === 'Release notes')!.eta).toBeUndefined()
                expect(look.heldBy).toMatchObject({ title: 'Remote proof' })
              }
            })

            it('29 (the third read): a sub-master whose turn is over keeps the wait its own landing is in, and tells another host it still watches', () => {
              const r = rig({ subOpen: (m) => m.id === 's' })
              master(r)
              started(r, 's', { masterId: 'm', isMaster: true, title: 'The phone half' } as Partial<SessionMeta>)
              started(r, 'c', { masterId: 's', title: 'Offline banner' } as Partial<SessionMeta>)
              estimate(r, 'c', [1, 0.5, 0.5])
              // Its own landing waits behind forty runs; its turn has ended and it watches.
              r.gate.set('s', 40)
              r.row('s', 1, { type: 'tool-call', callId: 'mb', name: 'mcp__app__merge_branch', input: {} })
              r.row('s', 1, { type: 'status', status: 'watching' })
              r.set('s', { status: 'watching' })
              const below = (r.etas.batch('s'), r.etas.board('s')).batch.finish!.at
              const own = r.etas.thread(r.metas.get('s')!)!.at
              expect(own).toBeGreaterThan(below)
              expect(board(r).threads.get('s')!.at).toBe(own)
              expect(board(r).batch.finish!.at).toBeGreaterThanOrEqual(own)
              // At rest with a thread named and none started, it says `watching` to the host that runs the batch above.
              const q = rig()
              master(q)
              started(q, 's', { masterId: 'm', isMaster: true, title: 'The phone half' } as Partial<SessionMeta>)
              q.etas.planThreads(q.metas.get('s')!, { threads: [{ title: 'Offline banner', minutes: 20 }] })
              q.row('s', 1, { type: 'turn-complete' })
              q.row('s', 1, { type: 'status', status: 'idle' })
              q.set('s', { status: 'idle' })
              expect(q.etas.states('m').s.status).toBe('watching')
              expect(board(q).threads.get('s')!.at).toBeGreaterThanOrEqual(T0 + 20 * MIN)
            })

            it('33: a row that only waits for the one being sent leaves under the same forecast number, ahead of the head', async () => {
              const r = rig()
              master(r)
              started(r, 'a', { masterId: 'm', title: 'The first' } as Partial<SessionMeta>)
              estimate(r, 'a', [20, 10, 5])
              r.meta('b', { masterId: 'm', status: 'queued', after: 'a', title: 'The second' } as Partial<SessionMeta>)
              r.etas.batchEta('m')
              r.etas.tick()
              await settle()
              const before = board(r).threads.get('b')!.at
              const sent: string[] = []
              r.etas.onBatch((masterId, _eta, rev) => void (masterId === 'm' && sent.push(`head ${String(rev)}`)))
              estimate(r, 'a', [80, 60, 15])
              r.clock.now += 2_000
              // Only the first is dirty for the digests; the second's time moved with it.
              r.etas.withForecast('m', (rev, also) => void sent.push(`rows ${String(rev)} ${[...(also ?? [])].sort().join(',')}`))
              expect(board(r).threads.get('b')!.at).toBeGreaterThan(before)
              expect(sent[0]).toMatch(/^rows \d+ a,b$/)
              expect(sent[1]).toBe(`head ${sent[0].split(' ')[1]}`)
            })
          })

          it('33: numbers a forecast: the rows that left with it and its head carry one number, for a reader to draw them together', async () => {
            const r = rig()
            master(r)
            started(r, 'a', { masterId: 'm', title: 'The only thread' } as Partial<SessionMeta>)
            estimate(r, 'a', [20, 10, 5])
            r.etas.tick()
            await settle()
            const sent: string[] = []
            r.etas.onThreads((ids, together, forecast) => void sent.push(`rows ${[...ids].join(',')} ${together ? `rev ${String(forecast?.rev)}` : 'later'}`))
            r.etas.onBatch((masterId, _eta, rev) => void (masterId === 'm' && sent.push(`head rev ${String(rev)}`)))
            estimate(r, 'a', [80, 60, 15])
            r.etas.waitsChanged('m')
            await settle()
            const [rows, head] = sent
            expect(rows).toMatch(/^rows a rev \d+$/)
            expect(head).toBe(`head ${rows.slice('rows a '.length)}`)
            // A row that moves with no change to the batch's own times leaves with no number: no head follows it.
            sent.length = 0
            r.row('a', 3, { type: 'tool-call', callId: 'u9', name: 'TaskUpdate', input: { taskId: '1', subject: 'Build the estimator (79m)' } })
            r.etas.waitsChanged('m')
            await settle()
            for (const line of sent) if (line.startsWith('rows')) expect(line.endsWith('rev undefined') || /rev \d+$/.test(line)).toBe(true)
            const heads = sent.filter((line) => line.startsWith('head')).length
            const numbered = sent.filter((line) => /^rows .* rev \d+$/.test(line)).length
            expect(numbered).toBeLessThanOrEqual(heads)
          })

          it('31: says where each thread of a batch stands for the host that runs the batch, with the turn it landed in', async () => {
            const r = rig()
            started(r, 'a', { masterId: 'far-master', title: 'Mac child' } as Partial<SessionMeta>)
            r.clock.now = T0 + 2 * MIN
            r.etas.landed('a')
            r.row('a', 3, { type: 'turn-complete' })
            r.row('a', 3, { type: 'status', status: 'idle' })
            r.set('a', { status: 'idle' })
            expect(r.etas.states('far-master')).toEqual({ a: { status: 'idle', turn: 0, landed: 0 } })
            r.row('a', 9, { type: 'user-text', text: 'One more slice.' })
            r.row('a', 9, { type: 'status', status: 'running' })
            r.set('a', { status: 'running' })
            expect(r.etas.states('far-master')).toEqual({ a: { status: 'running', turn: 1, landed: 0 } })
          })
        })

        it('looks at a batch within half a second of a row that moves one of its threads: the head never stands over a newer row', async () => {
          vi.useFakeTimers()
          try {
            const r = rig()
            master(r)
            started(r, 'a', { masterId: 'm', title: 'The only thread' } as Partial<SessionMeta>)
            estimate(r, 'a', [20, 10, 5])
            r.etas.tick()
            await flushed()
            const before = board(r)
            expect(before.batch.finish!.at).toBe(before.threads.get('a')!.at)
            const pushed: { finish?: { at: number } }[] = []
            r.etas.onBatch((masterId, eta) => void (masterId === 'm' && pushed.push(eta)))
            // It says its tasks will take far longer. No tick, no event: the row alone.
            estimate(r, 'a', [80, 60, 15])
            await vi.advanceTimersByTimeAsync(500)
            const row = r.etas.eta(r.metas.get('a')!)!.at
            expect(row).toBeGreaterThan(before.batch.finish!.at + 20 * MIN)
            expect(pushed.at(-1)!.finish!.at).toBe(row)
          } finally {
            vi.useRealTimers()
          }
        })
      })

      it('holds a sole plan with nothing behind it: 10:00 at 9:00, at 9:01 and at 9:03', () => {
        const r = rig()
        master(r)
        r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'A sole plan', minutes: 60 }] })
        const at = () => {
          const b = board(r).batch
          return [b.coming[0].eta!.at, b.finish!.at]
        }
        expect(at()).toEqual([T0 + 60 * MIN, T0 + 60 * MIN])
        for (const on of [1, 3]) {
          r.clock.now = T0 + on * MIN
          expect(at()).toEqual([T0 + 60 * MIN, T0 + 60 * MIN])
        }
        // Ten minutes on the delay matters: the row and the head move together.
        r.clock.now = T0 + 10 * MIN
        expect(at()).toEqual([T0 + 70 * MIN, T0 + 70 * MIN])
      })

      it('gives a thread queued to go on what its tasks have left, so its time does not jump when it starts', async () => {
        const r = rig({ slots: () => ({ cap: 2, running: 0 }) })
        master(r)
        started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
        estimate(r, 'a', [200, 180, 160])
        const working = minutes(r, board(r).threads.get('a')!.at)
        // A new thread of its kind, for the difference: far shorter than what these tasks have left.
        r.meta('new', { masterId: 'm', status: 'queued', title: 'A new one' } as Partial<SessionMeta>)
        await r.etas.ensure('new')
        const fresh = board(r).threads.get('new')!
        expect(working).toBeGreaterThan(2 * minutes(r, fresh.at - (fresh.startAt! - r.clock.now)))
        r.metas.delete('new')
        // It is stopped, and its resume is queued at ten past with a slot free.
        r.row('a', 2, { type: 'status', status: 'stopped' })
        r.clock.now = T0 + 10 * MIN
        r.set('a', { status: 'queued' })
        const waiting = board(r).threads.get('a')!
        expect(waiting.startAt).toBe(r.clock.now)
        expect(Math.abs(minutes(r, waiting.at) - working)).toBeLessThanOrEqual(15)
        r.row('a', 10, { type: 'status', status: 'running' })
        r.set('a', { status: 'running' })
        expect(Math.abs(board(r).threads.get('a')!.at - waiting.at)).toBeLessThanOrEqual(2 * MIN)
        // One whose rows are not read yet has no time, and its batch is looked at again once they are.
        const again = rig({ slots: () => ({ cap: 2, running: 0 }), readRows: async (id) => r.stored.get(id) ?? [] })
        master(again)
        again.clock.now = r.clock.now
        again.meta('a', { masterId: 'm', status: 'queued' } as Partial<SessionMeta>)
        expect(board(again).threads.get('a')).toBeNull()
        await again.etas.ensure('a')
        await Promise.resolve()
        expect(again.etas.board('m').threads.get('a')).not.toBeNull()
      })

      it('keeps no answer past the first moment it names', () => {
        const r = rig()
        master(r)
        started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
        estimate(r, 'a', [20, 10, 5])
        const inner = r.etas as unknown as { looks: Map<string, { until: number }>; outlookOf(id: string): unknown }
        const made = vi.spyOn(inner, 'outlookOf')
        const first = board(r)
        // An answer is good until the first time it names, the row's here.
        expect(inner.looks.get('m')!.until).toBe(first.threads.get('a')!.at)
        made.mockClear()
        // Inside the second an answer is kept for, and before that time: the kept one is read.
        r.clock.now += 200
        r.etas.board('m')
        expect(made).not.toHaveBeenCalled()
        // Were that time a tenth of a second off (a held time can be), the answer is not read past it.
        inner.looks.get('m')!.until = r.clock.now + 100
        r.clock.now += 200
        r.etas.board('m')
        expect(made).toHaveBeenCalledTimes(1)
      })
    })

    it('holds an idle plan as one: a thread nothing holds does not move a minute with every look, and moves whole when it matters', () => {
      const r = rig()
      master(r)
      r.steps.set('m', [gateStep()])
      r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'A sole plan', minutes: 60 }] })
      const at = () => {
        const b = r.etas.batch('m')
        return { plan: b.coming[0].eta!.at, start: b.coming[0].startAt!, tests: b.coming[1].startAt!, finish: b.finish!.at }
      }
      const first = at()
      expect(first.plan).toBe(r.clock.now + 60 * MIN)
      // One and three minutes on: the plan, the step behind it and the head all stand.
      for (const minutesOn of [1, 3]) {
        r.clock.now = T0 + minutesOn * MIN
        expect(at()).toEqual({ ...first, start: r.clock.now })
      }
      // Ten minutes on the delay matters: everything moves together, the step still starting when the plan ends.
      r.clock.now = T0 + 10 * MIN
      const moved = at()
      expect(moved.plan).toBe(r.clock.now + 60 * MIN)
      expect(moved.tests).toBe(moved.plan)
      expect(moved.finish - moved.plan).toBe(first.finish - first.plan)
    })

    it('never shows a quiet thread sooner than it did: its time may only move later while what it runs prints nothing', () => {
      const r = rig()
      const meta = started(r, 'a')
      estimate(r, 'a', [60, 30, 10])
      const before = r.etas.eta(meta)!.at
      // It says less is left, and what it runs has gone quiet.
      const quiet = { ...meta, busyWith: { line: 'Running the upload test', since: r.clock.now, item: 't1', quietSince: r.clock.now } } as unknown as SessionMeta
      estimate(r, 'a', [20, 10, 5])
      expect(r.etas.eta(quiet)!.at).toBe(before)
      // The same estimate from a thread that still prints is taken.
      expect(r.etas.eta(meta)!.at).toBeLessThan(before)
    })

    it('says the head from its latest row when no end step follows, and from the last step when one does', () => {
      const r = rig()
      batch(r)
      const rows = board(r)
      const last = Math.max(rows.threads.get('a')!.at, rows.threads.get('b')!.at)
      expect(rows.batch.finish!.at).toBe(last)
      // The far end of the range keeps the doubt that one of several runs long.
      expect(rows.batch.finish!.high).toBeGreaterThan(last)
      r.steps.set('m', [gateStep()])
      const stepped = board(r).batch
      expect(stepped.finish!.at).toBe(stepped.coming.at(-1)!.eta!.at)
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

  it("tells whoever follows a batch's finish when the time itself is another or goes, and nothing while it holds", async () => {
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
    // Each is told as it happens, with the state change: one done leaves the other's time, both done none.
    for (const id of ['a', 'b']) r.set(id, { status: 'done' })
    await flushed()
    expect(told.at(-1)).toBeNull()
    const said = told.length
    r.etas.tick()
    r.etas.tick()
    expect(told).toHaveLength(said)
  })

  it('gives a master its batch times in a few lines for a report', () => {
    const r = rig()
    batch(r)
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Docs sweep', minutes: 30 }] })
    const lines = r.etas.linesFor('m')
    expect(lines).toHaveLength(4)
    // Each thread's line ends with how far through its run it is, and the batch's with how far through its work.
    expect(lines[0]).toMatch(/^- The (status feed|estimates): on "Build the estimator", done about .+ [AP]M, \d{1,2}% through$/)
    expect(lines[2]).toMatch(/^- not started: Docs sweep: done about /)
    expect(lines[3]).toMatch(/^The batch is expected done about .+ Central: every thread by about .+\. Likely .+; the board shows this time\. The batch is \d{1,2}% through its expected work\.$/)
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
    const r = rig({ stepDefaults: undefined })
    batch(r)
    const gate = (status: BatchStep['status'], more: Partial<BatchStep> = {}): BatchStep => ({ id: 'gate', name: 'Gate', kind: 'gate', status, detail: '', at: null, log: [], ...more })
    const usual = (): number => Math.exp(r.etas.model.get('bstep/gate')!.mean) / MIN
    // Before any run here: what a batch's gate took on the box (operations.ts STEP_DEFAULT_MS).
    expect(usual()).toBeCloseTo(4, 5)
    r.steps.set('m', [gate('running', { startedAt: r.clock.now })])
    r.etas.tick()
    r.steps.set('m', [gate('passed', { startedAt: r.clock.now, endedAt: r.clock.now + 2 * MIN })])
    r.etas.tick()
    expect(r.etas.model.get('bstep/gate')!.n).toBe(2)
    expect(usual()).toBeLessThan(4)
  })
})

describe('the start, and a thread own minutes on the host', () => {
  /** A Sol build on Codex given the words of 2026-12-07, with three tasks at ten minutes each, that then runs to a clean end. */
  const ran = (r: Rig, id: string, minutes: number, asked = true): void => {
    const meta = r.meta(id, { model: 'gpt-6.2-sol', provider: 'codex', reasoning: 'high', masterId: 'm' } as Partial<SessionMeta>)
    // As a send goes: the user's row is stored, then the instructions are built, which asks the host for its line.
    r.row(id, 0, { type: 'user-text', text: 'Build it.' })
    if (asked) r.etas.jobBrief(meta)
    r.row(id, 0, { type: 'status', status: 'running' })
    r.row(id, 1, { type: 'tool-call', callId: `${id}p`, name: 'update_plan', input: { plan: ['Build a (10m)', 'Build b (10m)', 'Land (10m)'].map((step) => ({ step, status: 'pending' })) } })
    r.row(id, minutes - 1, { type: 'tool-call', callId: `${id}q`, name: 'update_plan', input: { plan: ['Build a (10m)', 'Build b (10m)', 'Land (10m)'].map((step) => ({ step, status: 'completed' })) } })
    r.row(id, minutes, { type: 'turn-complete' })
    r.row(id, minutes, { type: 'status', status: 'idle' })
  }

  it('learns a model level from a run that gave its minutes, under the words that asked for them, and a start class from a run of five minutes or more', async () => {
    const r = rig()
    ran(r, 'a', 60)
    // Thirty minutes said, sixty worked: twice, kept for GPT on Codex under the words that asked (the third), and across a restart.
    const level = r.etas.model.get('ownLevel/w4/gpt/codex')!
    expect(level.n).toBe(1)
    expect(Math.exp(level.mean)).toBeCloseTo(2, 5)
    expect(r.etas.model.get('ownLevel/w1/gpt/codex')).toBeUndefined()
    const again = rig({}, r.db)
    expect(again.etas.model.get('ownLevel/w4/gpt/codex')!.n).toBeCloseTo(1, 1)
    // Which words asked a thread is kept too: read back, its track knows before any row is folded.
    expect((r.db.prepare(`SELECT words FROM eta_words WHERE session_id = 'a'`).get() as { words: number }).words).toBe(4)
    again.stored.set('a', r.stored.get('a')!)
    again.meta('a', { model: 'gpt-6.2-sol', provider: 'codex', masterId: 'm', status: 'idle' } as Partial<SessionMeta>)
    await again.etas.ensure('a')
    expect((again.etas as unknown as { tracks: Map<string, { words: number }> }).tracks.get('a')!.words).toBe(4)
    // A thread nothing was noted for was asked with the first words.
    ran(r, 'old', 60, false)
    expect(r.etas.model.get('ownLevel/w1/gpt/codex')!.n).toBe(1)
    // Each run that ended is one row of the record the report reads: what it was, its minutes, the level they were read at.
    const kept = r.db.prepare(`SELECT session_id, worked, type, family, tier, harness, batch, first, clean, tasks, said, words, level FROM eta_runs ORDER BY id`).all() as Record<string, unknown>[]
    expect(kept[0]).toEqual({ session_id: 'a', worked: 60 * MIN, type: 'implementation', family: 'gpt', tier: 'high/gpt-6.2-sol', harness: 'codex', batch: 1, first: 1, clean: 1, tasks: 3, said: 30 * MIN, words: 4, level: 0.71 })
    expect(kept[1]).toMatchObject({ session_id: 'old', words: 1 })
    // A run that came to rest with a step open and was taken up again is one row, written over at its later end.
    const meta = r.meta('re', { model: 'gpt-6.2-sol', provider: 'codex', masterId: 'm' } as Partial<SessionMeta>)
    r.row('re', 0, { type: 'user-text', text: 'Build it.' })
    r.etas.jobBrief(meta)
    r.row('re', 0, { type: 'status', status: 'running' })
    r.row('re', 1, { type: 'tool-call', callId: 'rep', name: 'update_plan', input: { plan: [{ step: 'Build a (10m)', status: 'in_progress' }] } })
    r.row('re', 10, { type: 'status', status: 'idle' })
    r.row('re', 20, { type: 'user-text', text: 'go on' })
    r.row('re', 20, { type: 'status', status: 'running' })
    r.row('re', 30, { type: 'tool-call', callId: 'req', name: 'update_plan', input: { plan: [{ step: 'Build a (10m)', status: 'completed' }] } })
    r.row('re', 31, { type: 'status', status: 'idle' })
    expect(r.db.prepare(`SELECT clean, worked FROM eta_runs WHERE session_id = 're'`).all()).toEqual([{ clean: 1, worked: 21 * MIN }])
    // A file that somehow holds a run twice still starts the host: the later row stays.
    r.db.exec(`DROP INDEX eta_runs_run; INSERT INTO eta_runs (session_id, ended_at, started_at, worked, type, family, batch, first, clean, tasks, words, steers, rounds) SELECT session_id, ended_at + 1, started_at, worked, type, family, batch, first, clean, tasks, words, steers, rounds FROM eta_runs WHERE session_id = 're'`)
    rig({}, r.db)
    expect((r.db.prepare(`SELECT count(*) AS n FROM eta_runs WHERE session_id = 're'`).get() as { n: number }).n).toBe(1)
    // The host's read gives the report over 7 and 30 days, from what it kept.
    const [week, month] = r.etas.report()
    expect([week.days, month.days]).toEqual([7, 30])
    expect(week.own.find((o) => o.harness === 'codex' && o.words === 4)).toMatchObject({ family: 'gpt', builds: 1, gave: 1, ratio: 2, within: 1, corrected: 0 })
    // And each start of the host is one row of the restart ledger.
    expect((r.db.prepare(`SELECT count(*) AS n FROM eta_boots`).get() as { n: number }).n).toBe(3)
    // The run is a first run of a batch thread of an hour: the start table has it. One of three minutes is in neither.
    const starts = (): number => (r.db.prepare(`SELECT count(*) AS n FROM eta_samples WHERE key = 'start/implementation/batch/first'`).get() as { n: number }).n
    expect(starts()).toBe(3)
    ran(r, 'b', 3)
    expect(starts()).toBe(3)
  })

  it('gives a thread waiting to start, the same thread once started, and one the master will start the same class of length', async () => {
    const r = rig({ landable: () => false, slots: () => ({ cap: 4, running: 0 }) })
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    // Give this non-landing build the same measured job and first-turn length.
    for (const key of ['start/implementation/batch/first', 'job/implementation/opus/default/opus-5-5']) r.etas.model.add(key, 90 * MIN, 3000)
    r.meta('q', { masterId: 'm', status: 'queued', title: 'Sync engine' } as Partial<SessionMeta>)
    await r.etas.ensure('q')
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Conflict screen' }] })
    const look = (r.etas.batch('m'), r.etas.board('m'))
    const waiting = look.threads.get('q')!.at
    const planned = look.batch.coming.find((c) => c.kind === 'planned')!.eta!.at
    expect((waiting - r.clock.now) / MIN).toBeGreaterThan(60)
    expect(Math.abs(planned - waiting)).toBeLessThanOrEqual(MIN)
    // It starts: its first minute reads the start table too, so its time does not jump.
    r.row('q', 0, { type: 'user-text', text: 'x'.repeat(300) })
    r.row('q', 0, { type: 'status', status: 'running' })
    r.set('q', { status: 'running' })
    expect(Math.abs((r.etas.batch('m'), r.etas.board('m')).threads.get('q')!.at - waiting)).toBeLessThanOrEqual(MIN)
  })

  it('fills the brief a build first message follows its ask for minutes with, each clause from five finished samples on', () => {
    const r = rig()
    const build = r.meta('a', { masterId: 'm', model: 'claude-opus-5-5' } as Partial<SessionMeta>)
    const first = (meta: SessionMeta): string => r.etas.jobBrief(meta).split('\n')[0]
    // The seed holds batch builds, review rounds and landings by the hundred: the stages are said, as past ranges.
    const line = first(build)
    expect(line).toMatch(/^Keeping your expected time true is part of this job\. Jobs like it on your model: \d+ min of work \(\d+ to \d+ for 8 in 10\)/)
    const [, middle, low, high] = /(\d+) min of work \((\d+) to (\d+)/.exec(line)!.map(Number)
    expect(low).toBeLessThan(middle)
    expect(high).toBeGreaterThan(middle)
    expect(r.etas.jobBrief(build).split('\n')[1]).toContain('If a review was asked for, list its rounds before it: "Review round 1 (10m)"')
    expect(Buffer.byteLength(r.etas.jobBrief(build))).toBeLessThanOrEqual(680)
    // The job seed supplies read and fix samples from completed rounds.
    const fix = r.etas.model.read('job-fix/own/r1/implementation/opus')!
    expect(fix.n).toBeGreaterThanOrEqual(5)
    expect(line).toContain(`, its fixes ${Math.max(1, Math.round(fix.median / MIN))},`)
    // Its model's level: said once five of its builds are judged under these words.
    expect(line).not.toContain('builds said')
    for (let i = 0; i < 5; i++) r.etas.model.add('ownLevel/w4/opus/claude', 0.5)
    expect(first(build)).toContain("Your model's builds said 60 min and took ")
    // The landings waiting now are a count, and other runs at the queue are not landings.
    const queued = rig({ gateLine: () => [{ label: 'land' }, { label: 'land' }, { label: 'gate' }] })
    expect(queued.etas.jobBrief(queued.meta('a', { masterId: 'm' } as Partial<SessionMeta>)).split('\n')[0]).toContain(' 2 landings wait ahead.')
    // A thread outside a batch lists the landing alone and is told of no round.
    const solo = r.etas.jobBrief(r.meta('s', {} as Partial<SessionMeta>))
    expect(solo.split('\n')[1]).toBe('After your build tasks, list the landing as a task with its minutes, as in "Land (4m)".')
    expect(solo).not.toMatch(/review/i)
    // So is one whose batch rule allows no review, once the host is given the rule.
    const ruled = rig({ reviewRule: () => ({ rounds: 0 }) } as never)
    expect(ruled.etas.jobBrief(ruled.meta('a', { masterId: 'm' } as Partial<SessionMeta>)).split('\n')[1]).toContain('list the landing as a task')
    // A kind of thread nothing is known of gets the words with no number.
    const odd = r.meta('o', { threadType: 'prototype', model: 'odd-1' } as Partial<SessionMeta>)
    expect(first(odd)).not.toContain('of work')
  })

  it('answers plan_threads with what such threads have taken here and what a review round costs, so a master minutes are not round guesses', () => {
    const r = rig({ slots: () => ({ cap: 4, running: 0 }) })
    const m = r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    const answer = r.etas.planThreads(m, { threads: [{ title: 'Sync engine', minutes: 300 }, { title: 'A look', type: 'research' }] })
    expect(answer).toMatch(/\nFor your minutes: research threads in a batch here have worked .+ in the middle \(.+ to .+ for 8 in 10\)\./)
    expect(answer).toMatch(/\nWhere he asked for a review, a round \(the read and its fixes\) is about .+; a review runs 2 to 3 rounds in the middle, 6 at the long end\. Give each thread the whole job's minutes, landing and any review he asked for in them\. Call again the moment a thread is added, sent back or dropped, and say why in your status\.$/)
    // An empty plan is given nothing to set minutes beside.
    expect(r.etas.planThreads(m, { threads: [] })).not.toContain('For your minutes')
    // How its own minutes have run is said once three are judged, whether or not the type has a class to name.
    for (let i = 0; i < 3; i++) (r.etas as unknown as { sample(key: string, value: number): void }).sample('planRatio/prototype', 0.5)
    expect(r.etas.planThreads(m, { threads: [{ title: 'A look', type: 'prototype', minutes: 60 }] })).toContain('\nFor your minutes: prototype threads here have taken 0.5 times the minutes their master gave.')
  })

  it('answers plan_threads with whole jobs by model once five have finished, keeps the plan as a row, and asks for it again when a thread is added or sent back', () => {
    const r = rig({ slots: () => ({ cap: 4, running: 0 }) })
    const m = r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    for (let i = 0; i < 5; i++) {
      r.etas.model.add('job/implementation/opus', 44 * MIN)
      r.etas.model.add('job-rounds/implementation/opus', 2)
    }
    // Four finished on another model are too few to speak of.
    for (let i = 0; i < 4; i++) r.etas.model.add('job/implementation/gpt', 20 * MIN)
    const answer = r.etas.planThreads(m, { threads: [{ title: 'Sync engine', minutes: 300 }, { title: 'Importer', minutes: 90 }] })
    expect(answer).toMatch(/\nAn implementation job on Opus took \d+ min from start to landing in the middle \(\d+ to \d+\), with \d+ returns\.\n/)
    expect(answer).not.toContain('on GPT')
    // The whole job stands in place of the start class.
    expect(answer).not.toContain('implementation threads in a batch here have worked')
    const rows = r.db.prepare(`SELECT session_id, kind, build_min, tasks, family FROM eta_plans`).all()
    expect(rows).toEqual([{ session_id: 'm', kind: 'master', build_min: 390, tasks: 2, family: 'opus' }])
    // A report with the batch as it stood says nothing more.
    const again = 'Call again the moment a thread is added, sent back or dropped, and say why in your status.'
    started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    estimate(r, 'a', [10, 30, 10], 1)
    expect(r.etas.linesFor('m').at(-1)).toBe(again)
    expect(r.etas.linesFor('m')).not.toContain(again)
    // Sent back by its master: the next report asks for the plan again, once.
    r.row('a', 40, { type: 'status', status: 'idle' })
    r.row('a', 45, { type: 'user-text', text: 'Two findings.', by: { kind: 'thread', sessionId: 'm', master: true } })
    r.row('a', 45, { type: 'status', status: 'running' })
    expect(r.etas.linesFor('m').at(-1)).toBe(again)
    expect(r.etas.linesFor('m')).not.toContain(again)
  })
})

describe('the percent done', () => {
  const master = (r: Rig): void => void r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
  const board = (r: Rig) => (r.etas.batch('m'), r.etas.board('m'))

  it('is the work behind a thread over the whole its time implies, on the worked clock: 99 at the instant of its time, never 100', () => {
    const r = rig()
    const meta = started(r, 'a')
    estimate(r, 'a', [40, 20, 10])
    const eta = r.etas.eta(meta)!
    // A minute worked, and the time left to the finish shown: the two are one story.
    expect(eta.progress).toEqual({ worked: 1 * MIN - (r.clock.now - eta.asOf), total: 1 * MIN + (eta.at - r.clock.now), rate: 1 })
    const whole = eta.progress!.total
    expect(percentOf(eta.progress!, eta.asOf, r.clock.now)).toBe(Math.floor((100 * MIN) / whole))
    // Half the whole behind it reads 50, each point on the way its own; at the finish shown, 99.
    expect(percentOf(eta.progress!, eta.asOf, eta.at - whole / 2)).toBe(50)
    expect(percentOf(eta.progress!, eta.asOf, eta.at - whole * 0.37)).toBe(63)
    expect(percentOf(eta.progress!, eta.asOf, eta.at)).toBe(99)
    // The clock runs and the time is held: what is sent does not change, so no push is owed for a point.
    r.clock.now += 30_000
    const later = r.etas.eta(meta)!
    expect(later.at).toBe(eta.at)
    expect(later.progress).toEqual(eta.progress)
  })

  it('is not said for a thread at work with no task list: its time is, its percent would be 20 points off', () => {
    const r = rig()
    const meta = r.meta('a')
    r.row('a', 0, { type: 'user-text', text: 'x'.repeat(1_200) })
    r.row('a', 0, { type: 'status', status: 'running' })
    r.clock.now = T0 + 10 * MIN
    const eta = r.etas.eta(meta)!
    expect(eta.at).toBeGreaterThan(r.clock.now)
    expect(eta.progress).toBeUndefined()
  })

  it('stands still for a thread stopped on a limit: its clock does not run', () => {
    const r = rig()
    const meta = started(r, 'a')
    estimate(r, 'a', [40, 20, 10])
    r.row('a', 21, { type: 'status', status: 'idle' })
    const failure = { kind: 'rate_limited', summary: 'out', limit: { resetsAt: r.clock.now + 90 * MIN }, resume: { made: 0, state: 'owed' } }
    const eta = r.etas.eta({ ...meta, status: 'idle', failure } as unknown as SessionMeta)!
    expect(eta.progress).toMatchObject({ worked: 21 * MIN, rate: 0 })
    const now = percentOf(eta.progress!, eta.asOf, r.clock.now)
    expect(now).toBeGreaterThan(10)
    expect(percentOf(eta.progress!, eta.asOf, r.clock.now + 80 * MIN)).toBe(now)
  })

  it('falls only with a move of the time worth telling, and holds where it stood until the work catches up', () => {
    const r = rig()
    const meta = started(r, 'a')
    estimate(r, 'a', [20, 10, 10])
    r.clock.now = T0 + 30 * MIN
    const before = r.etas.eta(meta)!
    const stood = percentOf(before.progress!, before.asOf, r.clock.now)
    expect(stood).toBeGreaterThan(40)
    // The time creeps out by five minutes: under a quarter of what was left and under ten minutes. It holds.
    estimate(r, 'a', [25, 10, 10])
    const crept = r.etas.eta(meta)!
    expect(crept.at).toBeGreaterThan(before.at)
    expect(crept.at - before.at).toBeLessThan(10 * MIN)
    expect(crept.progress!.floor).toBe(stood)
    expect(r.db.prepare('SELECT shown, floor FROM eta_observations ORDER BY id DESC LIMIT 1').get()).toEqual({ shown: stood, floor: stood })
    expect(percentOf(crept.progress!, crept.asOf, r.clock.now)).toBe(stood)
    // The work catches up: it rises past where it was held.
    expect(percentOf(crept.progress!, crept.asOf, crept.at - MIN)).toBeGreaterThan(stood)
    // The time moves by two hours, a move the timeline would tell: the percent falls to the truth.
    estimate(r, 'a', [140, 10, 10])
    const moved = r.etas.eta(meta)!
    expect(moved.at - crept.at).toBeGreaterThan(30 * MIN)
    expect(moved.progress!.floor).toBeUndefined()
    expect(percentOf(moved.progress!, moved.asOf, r.clock.now)).toBeLessThan(stood - 10)
  })

  it('falls on the move that writes its Update and on no other: a restatement lifts it, a slip short of a told move leaves it held (R1-S4)', () => {
    const r = rig()
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    const meta = started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    estimate(r, 'a', [30, 20, 10], 1)
    const at = (): number => Math.round((r.etas.eta(meta)!.at - T0) / MIN)
    const pct = (): number => {
      const e = r.etas.eta(meta)!
      return percentOf(e.progress!, e.asOf, r.clock.now)
    }
    const rename = (minute: number, left: number): void => {
      r.row('a', minute, { type: 'tool-call', callId: `l${minute}`, name: 'TaskUpdate', input: { taskId: '1', subject: `Build the estimator (${left}m left)` } })
      r.clock.now += 2_000
    }
    const updates = (): number => r.facts.filter((f) => f.entry.sessionId === 'a').length
    r.clock.now = T0 + 2 * MIN
    r.etas.tick()
    rename(10, 20)
    r.etas.tick()
    // Told: its plan as of minute 10 (a move from the first time said, so a line in the timeline).
    const plan = at()
    const told = updates()
    // A restatement brings it earlier, short of a move worth telling (ten minutes here): the percent rises.
    rename(11, 6)
    const early = at()
    expect(plan - early).toBeGreaterThanOrEqual(4)
    expect(plan - early).toBeLessThan(10)
    const risen = pct()
    // A failed test moves it ten minutes or more past where it rose, and less than ten past the plan told: no Update,
    // so no fall.
    rename(11.5, 32)
    expect(at() - early).toBeGreaterThanOrEqual(10)
    expect(at() - plan).toBeLessThan(10)
    expect(pct()).toBeGreaterThanOrEqual(risen)
    r.etas.tick()
    expect(updates()).toBe(told)
    // Out past the plan by a move the timeline tells: held until the line is written (R2-O3), then it falls.
    rename(12, 45)
    expect(at() - plan).toBeGreaterThanOrEqual(10)
    expect(pct()).toBeGreaterThanOrEqual(risen)
    r.etas.tick()
    expect(updates()).toBe(told + 1)
    r.clock.now += 2_000
    expect(pct()).toBeLessThan(risen)
  })

  it('never falls below what a reader has counted on to since the last look, for a time that crept', () => {
    const r = rig()
    const meta = started(r, 'a')
    estimate(r, 'a', [20, 10, 10])
    r.clock.now = T0 + 20 * MIN
    const before = r.etas.eta(meta)!
    // Six minutes with no look: the reader's percent has counted on by itself.
    r.clock.now += 6 * MIN
    const counted = percentOf(before.progress!, before.asOf, r.clock.now)
    expect(counted).toBeGreaterThan(percentOf(before.progress!, before.asOf, r.clock.now - 6 * MIN))
    // Its first task has run past the twenty minutes it gave: what is left of it is read again, a little longer.
    const crept = r.etas.eta(meta)!
    expect(crept.at).toBeGreaterThan(before.at)
    expect(crept.at - before.at).toBeLessThan(10 * MIN)
    expect(percentOf({ ...crept.progress!, floor: undefined }, crept.asOf, r.clock.now)).toBeLessThan(counted)
    expect(percentOf(crept.progress!, crept.asOf, r.clock.now)).toBe(counted)
    // Looked at again at once, and a minute on: still no lower, and the hold is the same one.
    expect(percentOf(r.etas.eta(meta)!.progress!, crept.asOf, r.clock.now)).toBe(counted)
    r.clock.now += MIN
    const next = r.etas.eta(meta)!
    expect(percentOf(next.progress!, next.asOf, r.clock.now)).toBeGreaterThanOrEqual(counted)
  })

  it('reads the work behind a thread right after its clock stood still under a held time', () => {
    const r = rig()
    const meta = started(r, 'a')
    estimate(r, 'a', [40, 20, 10])
    const before = r.etas.eta(meta)!
    // It waits on him for eight minutes with nobody looking, then works on: two minutes worked in all, not ten.
    r.row('a', 2, { type: 'status', status: 'waiting' })
    r.row('a', 10, { type: 'status', status: 'running' })
    const after = r.etas.eta(meta)!
    const whole = after.progress!.total
    expect(percentOf(after.progress!, after.asOf, r.clock.now)).toBe(Math.floor((100 * 2 * MIN) / whole))
    expect(after.asOf).toBeGreaterThanOrEqual(before.asOf)
  })

  it('counts a landed thread that was archived, a thread at the end of its expected work with no clock, and sends a batch the same while nothing moves', async () => {
    const archived: { id: string; title: string }[] = []
    const r = rig({ archived: () => archived })
    master(r)
    started(r, 'a', { masterId: 'm', title: 'Sync engine' } as Partial<SessionMeta>)
    estimate(r, 'a', [30, 20, 10])
    r.clock.now = T0 + 20 * MIN
    const one = board(r).batch
    // A thread that landed an hour's work and was archived since: behind the batch, and in its whole.
    r.db.prepare(`INSERT INTO eta_runs (session_id, ended_at, started_at, worked, type, family, batch, first, clean, tasks, words, steers, rounds) VALUES ('gone', ?, ?, ?, 'implementation', 'opus', 1, 1, 1, 3, 2, 0, 0)`).run(T0, T0 - 60 * MIN, 60 * MIN)
    archived.push({ id: 'gone', title: 'Foundation' })
    r.clock.now += 2_000
    const two = board(r).batch
    expect(two.progress!.total).toBe(one.progress!.total + 60 * MIN)
    expect(percentOf(two.progress!, two.finish!.asOf, r.clock.now)).toBeGreaterThan(percentOf(one.progress!, one.finish!.asOf, r.clock.now))
    // Looked at again a few seconds on with nothing moved: what is sent is the same, so no push is owed.
    r.clock.now += 5_000
    expect(board(r).batch.progress).toEqual(two.progress)
  })

  it('counts the pass now on alone: a thread and an archived landing at rest since the batch was last all done add nothing', async () => {
    const archived: { id: string; title: string; at?: number }[] = []
    let floor: number | null = T0 - 30 * MIN
    const r = rig({ archived: () => archived, passFloor: (masterId) => (masterId === 'm' ? floor : null) })
    master(r)
    const run = (id: string, ended: number): void =>
      void r.db
        .prepare(`INSERT INTO eta_runs (session_id, ended_at, started_at, worked, type, family, batch, first, clean, tasks, words, steers, rounds) VALUES (?, ?, ?, ?, 'implementation', 'opus', 1, 1, 1, 3, 2, 0, 0)`)
        .run(id, ended, ended - 60 * MIN, 60 * MIN)
    // Yesterday's pass: one thread still on the board at rest, one landed and archived, an hour's work each.
    r.meta('old', { masterId: 'm', status: 'done', title: 'Foundation', createdAt: T0 - 3 * 60 * MIN, updatedAt: T0 - 60 * MIN } as Partial<SessionMeta>)
    run('old', T0 - 60 * MIN)
    run('gone', T0 - 90 * MIN)
    archived.push({ id: 'gone', title: 'Schema', at: T0 - 90 * MIN })
    // Tonight's: one at work.
    started(r, 'a', { masterId: 'm', title: 'Sync engine' } as Partial<SessionMeta>)
    estimate(r, 'a', [30, 20, 10])
    r.clock.now = T0 + 20 * MIN
    const alone = board(r)
    expect(alone.batch.progress!.total).toBe(alone.threads.get('a')!.progress!.total)
    // One of tonight's comes to rest, and one lands and is archived: each is behind the batch and in its whole.
    r.meta('b', { masterId: 'm', status: 'done', title: 'Conflict screen', createdAt: T0, updatedAt: T0 + 10 * MIN } as Partial<SessionMeta>)
    run('b', T0 + 10 * MIN)
    run('new', T0 + 15 * MIN)
    archived.push({ id: 'new', title: 'Read marks', at: T0 + 15 * MIN })
    r.clock.now += 2_000
    const pass = board(r).batch.progress!
    expect(pass.total).toBe(alone.batch.progress!.total + 120 * MIN)
    // A host with no word of when the batch was last all done counts back from the earliest thread at work: the same.
    floor = null
    r.clock.now += 2_000
    expect(board(r).batch.progress!.total).toBe(pass.total)
    // A batch that never rested, by its own word: yesterday's threads are this pass's, as they were before.
    floor = T0 - 4 * 60 * MIN
    r.clock.now += 2_000
    expect(board(r).batch.progress!.total).toBe(pass.total + 120 * MIN)
  })

  it('is 0 for a thread not started, and a batch is its threads and what is coming, each by its expected work', async () => {
    const r = rig({ slots: () => ({ cap: 1, running: 1 }) })
    master(r)
    started(r, 'a', { masterId: 'm', title: 'Sync engine' } as Partial<SessionMeta>)
    estimate(r, 'a', [30, 20, 10])
    r.meta('q', { masterId: 'm', status: 'queued', title: 'Conflict screen' } as Partial<SessionMeta>)
    await r.etas.ensure('q')
    r.clock.now = T0 + 30 * MIN
    const look = board(r)
    const a = look.threads.get('a')!
    const q = look.threads.get('q')!
    expect(q.progress).toEqual({ worked: 0, total: q.at - q.startAt!, rate: 0 })
    expect(percentOf(q.progress!, q.asOf, r.clock.now)).toBe(0)
    // The batch: the thirty minutes behind the one at work, over its whole and the whole of the one waiting.
    const finish = look.batch.finish!
    const batch = look.batch.progress!
    expect(batch.total).toBe(a.progress!.total + q.progress!.total)
    expect(batch.rate).toBe(1)
    const pct = percentOf(batch, finish.asOf, r.clock.now)
    expect(pct).toBe(Math.floor((100 * 30 * MIN) / batch.total))
    // Between its threads' least and most, and it counts on with the one clock that runs.
    expect(pct).toBeGreaterThan(0)
    expect(pct).toBeLessThan(percentOf(a.progress!, a.asOf, r.clock.now))
    expect(percentOf(batch, finish.asOf, r.clock.now + 10 * MIN)).toBe(Math.floor((100 * 40 * MIN) / batch.total))
    // A thread the master will start is work to come: the batch is less far through.
    r.clock.now += 2_000
    r.etas.planThreads(r.metas.get('m')!, { threads: [{ title: 'Docs sweep', minutes: 600 }] })
    const planned = board(r).batch
    expect(planned.progress!.total).toBeGreaterThan(batch.total + 500 * MIN)
    expect(percentOf(planned.progress!, planned.finish!.asOf, r.clock.now)).toBeLessThan(pct)
  })

  it('keeps what a batch percent held across a moment with no finish, and drops it when the batch closes', async () => {
    const r = rig()
    master(r)
    started(r, 'a', { masterId: 'm', title: 'Sync engine' } as Partial<SessionMeta>)
    estimate(r, 'a', [30, 20, 10])
    r.clock.now = T0 + 20 * MIN
    const before = board(r).batch
    const stood = percentOf(before.progress!, before.finish!.asOf, r.clock.now)
    const held = (): Map<string, unknown> => (r.etas as unknown as { percents: Map<string, unknown> }).percents
    expect(held().has('batch:m')).toBe(true)
    // It asks him a question and goes on within the minute: no finish for a moment, then the same batch.
    r.clock.now += 2_000
    r.row('a', 20.1, { type: 'status', status: 'waiting' })
    r.set('a', { status: 'waiting' })
    expect(board(r).batch.progress).toBeUndefined()
    expect(held().has('batch:m')).toBe(true)
    r.clock.now += 2_000
    r.row('a', 20.2, { type: 'status', status: 'running' })
    r.set('a', { status: 'running' })
    const after = board(r).batch
    expect(percentOf(after.progress!, after.finish!.asOf, r.clock.now)).toBeGreaterThanOrEqual(stood)
    // The master is a master no more (its batch closed): the next half-minute look drops what the percent held.
    r.set('m', { isMaster: false })
    r.etas.tick()
    expect((r.etas as unknown as { batchRun: Map<string, number> }).batchRun.get('m')).toBe(1)
    // An archived thread keeps nothing either.
    r.set('a', { archived: true })
    expect(held().has('a')).toBe(false)
  })

  it('has no batch percent with no finish, and counts a thread with its result whole', async () => {
    const r = rig()
    master(r)
    started(r, 'a', { masterId: 'm', title: 'Sync engine' } as Partial<SessionMeta>)
    estimate(r, 'a', [30, 20, 10])
    started(r, 'b', { masterId: 'm', title: 'Conflict screen' } as Partial<SessionMeta>)
    estimate(r, 'b', [30, 20, 10])
    r.clock.now = T0 + 20 * MIN
    const both = board(r).batch
    expect(both.progress).toMatchObject({ rate: 2 })
    // One waits on him: it has no time, the batch no finish, and no percent is guessed.
    r.clock.now += 2_000
    r.row('b', 21, { type: 'status', status: 'waiting' })
    r.set('b', { status: 'waiting' })
    const held = board(r).batch
    expect(held.finish).toBeUndefined()
    expect(held.progress).toBeUndefined()
  })
})

describe('a thing of a known kind', () => {
  it('says how long a batch step, a check and a landing have been taking', () => {
    const r = rig({ stepDefaults: undefined })
    // Before any run here, what such a step took on the box: a batch's gate 4 min, its release 8, a publish with its Windows leg 12, a deploy 2.
    expect(['gate', 'release', 'publish', 'deploy'].map((kind) => r.etas.usual(`step/${kind}`)!.median / MIN)).toEqual([4, 8, 12, 2])
    expect(r.etas.usual('step/gate')).toMatchObject({ median: 4 * MIN, samples: 1 })
    expect(r.etas.usual('gate')).toBeNull()
    r.etas.gateRan(8 * MIN)
    expect(r.etas.usual('gate')).toMatchObject({ median: 8 * MIN, samples: 1 })
    expect(r.etas.usual('landing')!.samples).toBeGreaterThan(0)
    expect(r.etas.usual('nonsense')).toBeNull()
    expect(r.etas.usual('ratio/build/opus')).toBeNull()
  })

  it('times a command by what it is, whatever is wrapped around it', () => {
    const r = rig()
    r.meta('a', { workspaceId: 'w1', cwd: '/x' } as Partial<SessionMeta>)
    const n = (): number => r.etas.model.get('cmd/typecheck/changed/w1')?.n ?? 0
    // An absolute bun path, Codex's shell wrapper and the heavy queue each stopped the old first-words key.
    const forms = ['cd /x && NODE_ENV=test bun run typecheck 2>&1 | tail -5', '/srv/agents/home/.bun/bin/bun run typecheck', '.temp-code/bin/heavy --tc bun run typecheck']
    for (const [i, command] of forms.entries()) {
      r.row('a', i * 10, { type: 'tool-call', callId: `e${i}`, name: 'Edit', input: { file_path: '/x/src/a.ts' } })
      r.row('a', i * 10, { type: 'tool-call', callId: `b${i}`, name: i === 1 ? 'shell' : 'Bash', input: { command } })
      r.row('a', i * 10 + 3, { type: 'tool-result', callId: `b${i}`, output: 'ok' })
    }
    expect(n()).toBe(3)
    // Asked for by a command's own words: the slow pile, the seed's six samples and these three.
    expect(r.etas.usual('command/bun run typecheck')).toMatchObject({ samples: 9 })
    expect(r.etas.usual('command/ls -la')).toBeNull()
    expect(r.etas.usual('command/sleep 30')).toBeNull()
  })

  it('keeps a whole typecheck in two piles: the tree changed since the checkout last ran one, or it did not', () => {
    const r = rig()
    r.meta('a', { workspaceId: 'w1', cwd: '/x' } as Partial<SessionMeta>)
    const pile = (name: string): number => r.etas.model.get(`cmd/typecheck/${name}/w1`)?.n ?? 0
    const typecheck = (minute: number, id: string): void => {
      r.row('a', minute, { type: 'tool-call', callId: id, name: 'Bash', input: { command: 'bun run typecheck' } })
      r.row('a', minute + 1, { type: 'tool-result', callId: id, output: 'ok' })
    }
    // The first in a checkout is the slow kind: nothing is known of its tree.
    typecheck(0, 't1')
    expect([pile('changed'), pile('unchanged')]).toEqual([1, 0])
    // Again with no edit between: the fast kind.
    typecheck(2, 't2')
    expect([pile('changed'), pile('unchanged')]).toEqual([1, 1])
    // An edit under the checkout, by any thread: slow again. An edit elsewhere changes nothing here.
    r.row('a', 4, { type: 'tool-call', callId: 'e1', name: 'Write', input: { file_path: '/y/b.ts' } })
    typecheck(5, 't3')
    expect(pile('unchanged')).toBe(2)
    r.row('a', 7, { type: 'tool-call', callId: 'e2', name: 'Edit', input: { file_path: '/x/src/b.ts' } })
    typecheck(8, 't4')
    expect([pile('changed'), pile('unchanged')]).toEqual([2, 2])
    // A rebase moves the tree under it, once it has run.
    r.row('a', 10, { type: 'tool-call', callId: 'g1', name: 'Bash', input: { command: 'git fetch origin -q && git rebase origin/master' } })
    r.row('a', 10.1, { type: 'tool-result', callId: 'g1', output: 'ok' })
    typecheck(11, 't5')
    expect(pile('changed')).toBe(3)
  })

  it('times a command in the background to the row that says its task ended, and one moved there the same way', () => {
    const r = rig()
    r.meta('a', { workspaceId: 'w1', cwd: '/x' } as Partial<SessionMeta>)
    const n = (): number => r.etas.model.get('cmd/build/w1')?.n ?? 0
    r.row('a', 0, { type: 'tool-call', callId: 'bg', name: 'Bash', input: { command: 'bun run build', run_in_background: true } })
    r.row('a', 0.05, { type: 'tool-result', callId: 'bg', output: 'Command running in background with ID: bq7. Output is being written to: /tmp/x' })
    // The call's own answer is no run.
    expect(n()).toBe(0)
    r.row('a', 4, { type: 'background-task', taskId: 'bq7', description: 'build', status: 'completed' })
    expect(n()).toBe(1)
    expect(Math.exp(r.etas.model.get('cmd/build/w1')!.mean)).toBeCloseTo(4 * MIN, 3)
    // One the harness moved to the background at its timeout.
    r.row('a', 10, { type: 'tool-call', callId: 'fg', name: 'Bash', input: { command: 'bun run build' } })
    r.row('a', 12, { type: 'tool-result', callId: 'fg', output: 'Command was moved to the background (ID: bq8) after a steer' })
    expect(n()).toBe(1)
    r.row('a', 15, { type: 'background-task', taskId: 'bq8', description: 'build', status: 'completed' })
    expect(n()).toBe(2)
    // Claude's other receipt, with no colon: a handoff, not the run's end.
    r.row('a', 16, { type: 'tool-call', callId: 'fg2', name: 'Bash', input: { command: 'bun run build' } })
    r.row('a', 17, { type: 'tool-result', callId: 'fg2', output: 'Command was manually backgrounded by user with ID bq8b' })
    expect(n()).toBe(2)
    r.row('a', 19, { type: 'background-task', taskId: 'bq8b', description: 'build', status: 'completed' })
    expect(n()).toBe(3)
    // One a host restart ended did not run its length.
    r.row('a', 20, { type: 'tool-call', callId: 'bg3', name: 'Bash', input: { command: 'bun run build', run_in_background: true } })
    r.row('a', 20.05, { type: 'tool-result', callId: 'bg3', output: 'Command running in background with ID: bq9.' })
    r.row('a', 21, { type: 'background-task', taskId: 'bq9', description: 'build', status: 'stopped' })
    expect(n()).toBe(3)
  })

  it('starts from the box own table of operations, and keeps commands apart from what a thread time rests on', () => {
    const db = new DatabaseSync(':memory:')
    const r = rig({}, db)
    // Before any run here: a build about 3.3 min, a whole typecheck after edits about 2.5.
    expect(r.etas.usual('command/bun run build')!.median / MIN).toBeCloseTo(3.3, 1)
    expect(r.etas.usual('command/bunx vitest run src/a.test.ts')!.median).toBe(3_800)
    r.meta('a', { workspaceId: 'w1', cwd: '/x' } as Partial<SessionMeta>)
    // Commands by the hundred, then the prune: the newest 300 of a key stay, and a step's sample is not pushed out.
    r.etas.gateRan(8 * MIN)
    for (let i = 0; i < 320; i++) {
      r.row('a', i, { type: 'tool-call', callId: `v${i}`, name: 'Bash', input: { command: 'bunx vitest run src/a.test.ts' } })
      r.row('a', i + 0.1, { type: 'tool-result', callId: `v${i}`, output: 'ok' })
    }
    db.exec(`INSERT INTO eta_samples (at, key, value) VALUES (1, 'command/bun run typecheck', 5000)`)
    r.etas.prune()
    const count = (like: string): number => (db.prepare(`SELECT count(*) AS n FROM eta_samples WHERE key LIKE ?`).get(like) as { n: number }).n
    expect(count('cmd/vitest/1/explicit/w1')).toBe(300)
    expect(count('gate/%')).toBe(1)
    // Read back at boot the same way, before any prune: the newest 300 of a busy key, and a quiet key's one run beside them.
    for (let i = 0; i < 40; i++) db.prepare(`INSERT INTO eta_samples (at, key, value) VALUES (?, 'cmd/vitest/1/explicit/w1', 6000)`).run(T0 + 400 * MIN + i)
    db.prepare(`INSERT INTO eta_samples (at, key, value) VALUES (?, 'cmd/build/w1', 200000)`).run(T0 - 60 * MIN)
    const again = rig({}, db)
    expect(again.etas.model.get('cmd/vitest/1/explicit/w1')!.n).toBeGreaterThan(295)
    expect(again.etas.model.get('cmd/vitest/1/explicit/w1')!.n).toBeLessThanOrEqual(300)
    expect(again.etas.model.get('cmd/build/w1')!.n).toBeCloseTo(1, 1)
    // What was kept by a command's first words is read by nothing, and goes.
    expect(count('command/%')).toBe(0)
  })

  it('forgets a length that grows with the tree in a week, and the rest in a month', () => {
    const db = new DatabaseSync(':memory:')
    rig({}, db)
    const week = 7 * 24 * 60 * MIN
    db.exec(`DELETE FROM eta_samples`)
    for (const key of ['cmd/typecheck/changed/w1', 'cmd/git_commit/w1']) db.prepare(`INSERT INTO eta_samples (at, key, value) VALUES (?, ?, ?)`).run(T0 - week, key, 60_000)
    const again = rig({}, db)
    // The seed's six samples stand under each; the kept one counts for half after a week where the tree moves it.
    expect(again.etas.model.get('cmd/typecheck/changed/w1')!.n).toBeCloseTo(0.5, 2)
    expect(again.etas.model.get('cmd/git_commit/w1')!.n).toBeCloseTo(Math.pow(0.5, 7 / 30), 2)
  })

  it('stops a thread worked clock where its work stopped: a subagent rows are its sign of life', () => {
    const r = rig()
    started(r, 'a')
    // Two hours with nothing but a subagent's rows, then silence, and four hours later a status sets it right.
    r.meta('kid', { parentId: 'a' } as Partial<SessionMeta>)
    r.row('kid', 119, { type: 'tool-call', callId: 'k1', name: 'Bash', input: { command: 'ls' } })
    r.row('a', 360, { type: 'status', status: 'idle' })
    // Half an hour past the last sign of life, not six hours.
    expect(r.etas.workedOf('a')).toBe((119 + 30) * MIN)
  })

  it('reads a stored status with when the work last showed life before it', () => {
    expect(TRACK_PAYLOAD_SQL).toContain(`'$.prev', (SELECT p.ts FROM {events} p WHERE p.session_id = events.session_id AND p.seq < events.seq`)
    const db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE events (session_id TEXT NOT NULL, seq INTEGER NOT NULL, ts INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (session_id, seq))`)
    const put = (seq: number, ts: number, payload: unknown): void => void db.prepare(`INSERT INTO events VALUES ('a', ?, ?, ?)`).run(seq, ts, JSON.stringify(payload))
    put(1, 100, { type: 'user-text', text: 'go' })
    put(2, 200, { type: 'tool-result', callId: 'c', output: 'x' })
    put(3, 300, { type: 'notice', text: 'a notice is no work' })
    put(4, 900, { type: 'status', status: 'idle' })
    const rows = db.prepare(`SELECT ${TRACK_PAYLOAD_SQL.replaceAll('{events}', 'events')} AS payload FROM events WHERE session_id = 'a' ORDER BY seq`).all() as { payload: string }[]
    expect(JSON.parse(rows[0].payload)).toEqual({ type: 'user-text', newPass: null, chars: 2, directReview: 0, asks: 0, noLimit: 0, capped: 0 })
    expect(JSON.parse(rows[3].payload)).toMatchObject({ type: 'status', status: 'idle', prev: 200 })
  })
})

describe("the history of a thread's times (what was said beside what came true)", () => {
  // These histories close at rest. Builds that must land have their own tests in host.job.test.ts.
  const turnRig = (over: Partial<EtasDeps> = {}) => rig({ landable: () => false, ...over })
  const batch = (r: Rig): void => {
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    started(r, 'a', { masterId: 'm', title: 'The status feed' } as Partial<SessionMeta>)
  }
  /** Its turn ends with its tasks done: the thread comes to rest. */
  const rests = (r: Rig, id: string, minute: number, turned = true): void => {
    if (turned) r.row(id, minute, { type: 'turn-complete' })
    r.row(id, minute, { type: 'status', status: 'idle' })
    r.set(id, { status: 'idle' })
  }
  /** A second host object on the same database: the host after a restart. */
  const restarted = (r: Rig): Etas => {
    r.etas.dispose()
    const again = new Etas({ ...(r.etas as unknown as { deps: EtasDeps }).deps })
    again.attach()
    // As the rig has it: a thread's minutes read as said.
    again.model.add('ownLevel/w1/opus/claude', 1, 3_000)
    return again
  }

  it('keeps the time first said, each told move with its cause and the step it was on, and the end of the run', () => {
    const r = turnRig()
    batch(r)
    estimate(r, 'a', [20, 10, 10])
    expect(r.etas.past(r.metas.get('a')!)).toBeNull()
    r.etas.tick()
    const said = r.clock.now
    // The thread now says there are four hours in the step it is on: a told move, as the timeline has it.
    r.clock.now += MIN
    estimate(r, 'a', [240, 10, 10])
    r.etas.tick()
    const fact = r.facts.find((f) => f.entry.sessionId === 'a')!
    // A creep of a few minutes is no move: not told, not kept.
    r.clock.now += MIN
    estimate(r, 'a', [243, 10, 10])
    r.etas.tick()
    expect(r.facts.filter((f) => f.entry.sessionId === 'a')).toHaveLength(1)
    rests(r, 'a', 30)
    const past = r.etas.past(r.metas.get('a')!)!
    expect(past.kept).toBe(true)
    expect(past.first).toMatchObject({ at: said, on: 'Build the estimator' })
    expect(past.first!.eta).toBe(fact.entry.was)
    expect(past.moves).toEqual([{ at: said + MIN, was: fact.entry.was, eta: fact.entry.eta, why: 'estimate', on: 'Build the estimator', percent: expect.any(Number) }])
    // Each time is kept with the percent done it was said with: a few points in when first said, and fewer once four hours were left.
    expect(past.first!.percent).toBeGreaterThan(0)
    expect(past.moves[0].percent!).toBeLessThan(past.first!.percent!)
    // The moment counted is when it came to rest after its turn, the one its row's clock says.
    expect(past.finish).toBe(T0 + 30 * MIN)
  })

  it('is there after a restart: the plan is read back, so a move across it is a move and never a second first time', async () => {
    const r = turnRig()
    batch(r)
    estimate(r, 'a', [20, 10, 10])
    r.etas.tick()
    const first = r.clock.now
    const again = restarted(r)
    await again.ensure('a')
    r.clock.now += MIN
    estimate(r, 'a', [240, 10, 10])
    again.tick()
    // The move is told on the timeline too, though the host that said the first time is gone.
    expect(r.facts.filter((f) => f.entry.sessionId === 'a')).toHaveLength(1)
    rests(r, 'a', 40)
    const after = restarted({ ...r, etas: again })
    const past = after.past(r.metas.get('a')!)!
    expect(past.first!.at).toBe(first)
    expect(past.moves).toHaveLength(1)
    expect(past.moves[0].was).toBe(past.first!.eta)
    expect(past.finish).toBe(T0 + 40 * MIN)
    after.dispose()
  })

  it("keeps a thread's times on the host that runs it when its master is another host's, and tells no one here", () => {
    // No master of this host has the thread: its batch is run from elsewhere, which asks for its time over the link.
    const r = turnRig({ openMasters: () => [] })
    started(r, 'x', { masterId: 'far-master', title: 'Remote proof' } as Partial<SessionMeta>)
    estimate(r, 'x', [20, 10, 10])
    r.etas.board('far-master')
    r.etas.tick()
    r.clock.now += MIN
    estimate(r, 'x', [240, 10, 10])
    r.etas.tick()
    expect(r.facts).toEqual([])
    expect(r.whispers).toEqual([])
    rests(r, 'x', 50)
    const past = r.etas.past(r.metas.get('x')!)!
    expect(past.first).toBeDefined()
    expect(past.moves.map((m) => m.why)).toEqual(['estimate'])
    expect(past.finish).toBe(T0 + 50 * MIN)
  })

  it('says what is true of a thread that ended before any time was kept: when it came to rest, and that nothing was kept', async () => {
    const r = turnRig()
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    const old = started(r, 'old', { masterId: 'm', title: 'From before' } as Partial<SessionMeta>)
    rests(r, 'old', 12)
    // Its rows are on disk; the table has nothing for it (a host from before the history was kept).
    r.db.exec(`DELETE FROM eta_history`)
    const cold = restarted(r)
    expect(cold.past(old)).toBeNull()
    r.set('old', { status: 'idle' })
    expect(cold.past(r.metas.get('old')!)).toEqual({ kept: false, moves: [] })
    expect(await cold.pastOf(r.metas.get('old')!)).toEqual({ kept: false, moves: [], finish: T0 + 12 * MIN })
    cold.dispose()
  })

  it('marks a thread that never had a time as kept with none said, once', () => {
    const r = turnRig()
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    r.meta('q', { masterId: 'm', title: 'A quick answer' } as Partial<SessionMeta>)
    r.row('q', 0, { type: 'user-text', text: 'hi' })
    r.row('q', 0, { type: 'status', status: 'running' })
    rests(r, 'q', 0.2)
    expect(r.etas.past(r.metas.get('q')!)).toEqual({ kept: true, moves: [] })
    // Another short turn adds nothing.
    r.row('q', 1, { type: 'user-text', text: 'and this' })
    r.row('q', 1, { type: 'status', status: 'running' })
    rests(r, 'q', 1.2)
    expect((r.db.prepare(`SELECT COUNT(*) AS n FROM eta_history WHERE session_id = 'q'`).get() as { n: number }).n).toBe(1)
  })

  it('ends no run on a stop mid-turn, and keeps a finished run standing through a later turn that said no time', () => {
    const r = turnRig()
    batch(r)
    estimate(r, 'a', [20, 10, 10])
    r.etas.tick()
    // He stops it: at rest, the turn not ended. Its run is open; nothing is said of how it went.
    rests(r, 'a', 5, false)
    expect(r.etas.past(r.metas.get('a')!)).toEqual({ kept: true, moves: [] })
    // Taken up again, it ends its turn at 9:30.
    r.row('a', 6, { type: 'user-text', text: 'continue' })
    r.row('a', 6, { type: 'status', status: 'running' })
    r.set('a', { status: 'running' })
    rests(r, 'a', 30)
    expect(r.etas.past(r.metas.get('a')!)!.finish).toBe(T0 + 30 * MIN)
    // A short follow-up with no time said: the account of the work that had one still stands.
    r.row('a', 40, { type: 'user-text', text: 'thanks' })
    r.row('a', 40, { type: 'status', status: 'running' })
    r.set('a', { status: 'running' })
    expect(r.etas.past(r.metas.get('a')!)).toBeNull()
    rests(r, 'a', 40.5)
    const past = r.etas.past(r.metas.get('a')!)!
    expect(past.first).toBeDefined()
    expect(past.finish).toBe(T0 + 30 * MIN)
  })

  it('carries the newest four moves and counts the rest', () => {
    const r = turnRig()
    batch(r)
    estimate(r, 'a', [20, 10, 10])
    r.etas.tick()
    for (const mins of [240, 20, 300, 30, 400, 40]) {
      r.clock.now += MIN
      estimate(r, 'a', [mins, 10, 10])
      r.etas.tick()
    }
    rests(r, 'a', 60)
    const past = r.etas.past(r.metas.get('a')!)!
    expect(past.moves).toHaveLength(4)
    expect(past.more).toBe(2)
    expect(past.moves.every((m, i) => i === 0 || m.was === past.moves[i - 1].eta)).toBe(true)
  })

  describe('the read of the history (Sol, five faults)', () => {
    it('opens with the time a board first read, though that was before any tick: a change before the tick is a move from it', () => {
      const r = turnRig()
      batch(r)
      estimate(r, 'a', [20, 10, 10])
      // The board reads its row before the half-minute tick has looked at the batch.
      const read = r.etas.board('m').threads.get('a')!.at
      const said = r.clock.now
      r.clock.now += MIN
      estimate(r, 'a', [240, 10, 10])
      r.etas.tick()
      rests(r, 'a', 30)
      const past = r.etas.past(r.metas.get('a')!)!
      expect(past.first).toMatchObject({ at: said, eta: read })
      expect(past.moves.map((m) => [m.was, m.why])).toEqual([[read, 'estimate']])
    })

    it('ends no run on a turn that failed, though it completed: the run goes on, and its first time said stands', () => {
      const r = turnRig()
      batch(r)
      estimate(r, 'a', [20, 10, 10])
      r.etas.tick()
      const first = r.etas.board('m').threads.get('a')!.at
      // The harness reports the failed turn complete, then idle.
      r.set('a', { status: 'idle', failure: { kind: 'error', summary: 'The model refused' } } as unknown as Partial<SessionMeta>)
      r.row('a', 5, { type: 'turn-complete' })
      r.row('a', 5, { type: 'status', status: 'idle' })
      expect(r.etas.past(r.metas.get('a')!)).toEqual({ kept: true, moves: [] })
      // Taken up again, it finishes at 9:30: one run, from the time first said.
      r.set('a', { status: 'running', failure: null } as unknown as Partial<SessionMeta>)
      r.row('a', 6, { type: 'user-text', text: 'continue' })
      r.row('a', 6, { type: 'status', status: 'running' })
      rests(r, 'a', 30)
      const past = r.etas.past(r.metas.get('a')!)!
      expect(past.first!.eta).toBe(first)
      expect(past.finish).toBe(T0 + 30 * MIN)
    })

    it('ends no run for a master of its own that is stopped while its batch is open', () => {
      const r = turnRig({ subOpen: (m) => m.id === 's' })
      r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
      started(r, 's', { masterId: 'm', isMaster: true, title: 'The phone half' } as Partial<SessionMeta>)
      started(r, 'c', { masterId: 's', title: 'Offline banner' } as Partial<SessionMeta>)
      estimate(r, 'c', [15, 3, 2])
      estimate(r, 's', [5, 1, 1])
      r.etas.tick()
      r.row('s', 2, { type: 'turn-complete' })
      r.row('s', 2, { type: 'status', status: 'watching' })
      r.set('s', { status: 'watching' })
      // He stops it: its harness is idle, its child still runs.
      r.row('s', 3, { type: 'status', status: 'idle' })
      r.set('s', { status: 'idle' })
      expect(r.etas.past(r.metas.get('s')!)).toEqual({ kept: true, moves: [] })
    })

    it('finds the end of a run the host was down for: its rows say when it came to rest', async () => {
      const r = turnRig()
      batch(r)
      estimate(r, 'a', [20, 10, 10])
      r.etas.tick()
      // The host goes down after the thread's last rows are saved and before its history is.
      r.etas.dispose()
      r.row('a', 25, { type: 'turn-complete' })
      r.row('a', 25, { type: 'status', status: 'idle' })
      r.metas.set('a', { ...r.metas.get('a')!, status: 'idle' } as SessionMeta)
      const again = new Etas({ ...(r.etas as unknown as { deps: EtasDeps }).deps })
      again.attach()
      // The row's digest asks: nothing yet, and the rows are read.
      expect(again.past(r.metas.get('a')!)).toEqual({ kept: true, moves: [] })
      await again.ensure('a')
      const past = again.past(r.metas.get('a')!)!
      expect(past.first).toBeDefined()
      expect(past.finish).toBe(T0 + 25 * MIN)
      again.dispose()
    })

    it('puts down a row the table would not take at the next chance, so a restart tells the master no move twice', async () => {
      const r = turnRig()
      batch(r)
      estimate(r, 'a', [20, 10, 10])
      r.etas.tick()
      r.db.exec(`CREATE TRIGGER no_moves BEFORE INSERT ON eta_history WHEN NEW.kind = 'move' BEGIN SELECT RAISE(ABORT, 'busy'); END`)
      r.clock.now += MIN
      estimate(r, 'a', [240, 10, 10])
      r.etas.tick()
      expect(r.facts.filter((f) => f.entry.sessionId === 'a')).toHaveLength(1)
      expect((r.db.prepare(`SELECT COUNT(*) AS n FROM eta_history WHERE kind = 'move'`).get() as { n: number }).n).toBe(0)
      // The table takes rows again: the move goes down at the next tick, and nothing more is told.
      r.db.exec(`DROP TRIGGER no_moves`)
      r.clock.now += 30_000
      r.etas.tick()
      expect((r.db.prepare(`SELECT COUNT(*) AS n FROM eta_history WHERE kind = 'move'`).get() as { n: number }).n).toBe(1)
      const again = restarted(r)
      await again.ensure('a')
      r.clock.now += 30_000
      again.tick()
      expect(r.facts.filter((f) => f.entry.sessionId === 'a')).toHaveLength(1)
      again.dispose()
    })

    it('keeps every turn of a job through a third start', () => {
      const r = turnRig()
      batch(r)
      for (const [i, minute] of [10, 30, 50].entries()) {
        if (i) {
          r.row('a', minute - 9, { type: 'user-text', text: 'x'.repeat(1_200) })
          r.row('a', minute - 9, { type: 'status', status: 'running' })
          r.set('a', { status: 'running' })
        }
        estimate(r, 'a', [20, 10, 10], minute - 8)
        r.etas.tick()
        if (i < 2) rests(r, 'a', minute)
      }
      const kinds = (r.db.prepare(`SELECT kind FROM eta_history WHERE session_id = 'a' ORDER BY id`).all() as { kind: string }[]).map((row) => row.kind)
      expect(kinds).toEqual(['first', 'finish', 'first', 'finish', 'first'])
    })
  })

  describe('the narrow read of those fixes (Sol)', () => {
    it("opens a thread's history with a time given of it, never one worked out for another row", () => {
      const r = turnRig()
      batch(r)
      started(r, 'b', { masterId: 'm', title: 'The estimates' } as Partial<SessionMeta>)
      estimate(r, 'a', [20, 10, 10])
      estimate(r, 'b', [20, 10, 10])
      // The other row's digest is asked for alone: the look works out both, and says one.
      r.etas.eta(r.metas.get('b')!)
      const rows = (): string[] => (r.db.prepare(`SELECT session_id FROM eta_history ORDER BY id`).all() as { session_id: string }[]).map((row) => row.session_id)
      expect(rows()).toEqual(['b'])
      r.clock.now += MIN
      estimate(r, 'a', [240, 10, 10])
      const given = r.etas.eta(r.metas.get('a')!)!.at
      r.etas.tick()
      rests(r, 'a', 30)
      const past = r.etas.past(r.metas.get('a')!)!
      expect(past.first!.eta).toBe(given)
      expect(past.moves).toEqual([])
      expect(r.facts.filter((f) => f.entry.sessionId === 'a')).toEqual([])
    })

    it('ends no run for a master of its own at rest with a thread named and none started: its plan is its time still', () => {
      const r = turnRig()
      r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
      started(r, 's', { masterId: 'm', isMaster: true, title: 'The phone half' } as Partial<SessionMeta>)
      estimate(r, 's', [5, 1, 1])
      r.etas.planThreads(r.metas.get('s')!, { threads: [{ title: 'Offline banner', minutes: 180 }] })
      r.etas.tick()
      rests(r, 's', 10)
      r.clock.now += 500
      r.etas.board('m')
      const kinds = (r.db.prepare(`SELECT kind FROM eta_history WHERE session_id = 's' ORDER BY id`).all() as { kind: string }[]).map((row) => row.kind)
      expect(kinds.filter((k) => k === 'first')).toHaveLength(1)
      expect(kinds).not.toContain('finish')
    })

    it("gives an open run no end from before its last time said: that end is another run's, or its rows were not read whole", async () => {
      const r = turnRig()
      batch(r)
      estimate(r, 'a', [5, 2, 2])
      r.etas.tick()
      rests(r, 'a', 10)
      // Sent back: a time is said at 9:20, and he stops it mid-turn at 9:24.
      r.row('a', 19, { type: 'user-text', text: 'x'.repeat(1_200) })
      r.row('a', 19, { type: 'status', status: 'running' })
      r.set('a', { status: 'running' })
      estimate(r, 'a', [30, 10, 10], 20)
      r.etas.tick()
      r.row('a', 24, { type: 'status', status: 'idle' })
      r.set('a', { status: 'idle' })
      // The host starts again and reads only the thread's oldest rows, which end at the first run's rest.
      const kept = r.stored.get('a')!.filter((row) => row.ts <= T0 + 10 * MIN)
      r.etas.dispose()
      const again = new Etas({ ...(r.etas as unknown as { deps: EtasDeps }).deps, readRows: async () => kept })
      again.attach()
      await again.ensure('a')
      expect(again.past(r.metas.get('a')!)).toEqual({ kept: true, moves: [] })
      expect((r.db.prepare(`SELECT COUNT(*) AS n FROM eta_history WHERE kind = 'finish'`).get() as { n: number }).n).toBe(1)
      again.dispose()
    })

    it('answers a thread own view with the end its rows hold, at the first ask after a restart', async () => {
      const r = turnRig()
      batch(r)
      estimate(r, 'a', [20, 10, 10])
      r.etas.tick()
      r.etas.dispose()
      r.row('a', 25, { type: 'turn-complete' })
      r.row('a', 25, { type: 'status', status: 'idle' })
      r.metas.set('a', { ...r.metas.get('a')!, status: 'idle' } as SessionMeta)
      const again = new Etas({ ...(r.etas as unknown as { deps: EtasDeps }).deps })
      again.attach()
      expect((await again.pastOf(r.metas.get('a')!))!.finish).toBe(T0 + 25 * MIN)
      again.dispose()
    })

    it('never says nothing was kept of a thread whose rows are only owed, and reads no table for it meanwhile', () => {
      const r = turnRig()
      batch(r)
      r.db.exec(`CREATE TRIGGER no_rows BEFORE INSERT ON eta_history BEGIN SELECT RAISE(ABORT, 'busy'); END`)
      estimate(r, 'a', [20, 10, 10])
      r.etas.tick()
      rests(r, 'a', 30)
      expect(r.etas.past(r.metas.get('a')!)).toEqual({ kept: true, moves: [] })
      r.db.exec(`DROP TRIGGER no_rows`)
      r.etas.tick()
      const past = r.etas.past(r.metas.get('a')!)!
      expect(past.first).toBeDefined()
      expect(past.finish).toBe(T0 + 30 * MIN)
    })

    it('says no end for a master of its own that was stopped with its batch open and never timed', async () => {
      const r = turnRig({ subOpen: (m) => m.id === 's' })
      r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
      r.meta('s', { masterId: 'm', isMaster: true, title: 'The phone half' } as Partial<SessionMeta>)
      r.row('s', 0, { type: 'user-text', text: 'go' })
      r.row('s', 0, { type: 'status', status: 'running' })
      r.row('s', 2, { type: 'turn-complete' })
      r.row('s', 2, { type: 'status', status: 'watching' })
      r.row('s', 6, { type: 'status', status: 'idle' })
      r.set('s', { status: 'idle' })
      expect(await r.etas.pastOf(r.metas.get('s')!)).toEqual({ kept: false, moves: [] })
    })
  })

  it('forgets a removed thread', () => {
    const r = turnRig()
    batch(r)
    estimate(r, 'a', [20, 10, 10])
    r.etas.tick()
    rests(r, 'a', 30)
    r.etas.forget(['a'])
    expect((r.db.prepare(`SELECT COUNT(*) AS n FROM eta_history`).get() as { n: number }).n).toBe(0)
  })
})

describe('the line at the merge queue, for a landing still to come', () => {
  /** A landing of `took` minutes that went through at minute `at`, as mergeReview reports it. */
  const landed = (r: Rig, id: string, at: number, took: number): void => {
    r.clock.now = Math.max(r.clock.now, T0 + at * MIN)
    r.etas.landed(id, T0 + (at - took) * MIN)
  }
  const queueWait = (eta: ThreadEta | null) => eta?.basis.waits?.find((w) => w.kind === 'gate-queue')
  const batch = (r: Rig): void => void r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
  /** Each landing's check has taken twenty minutes tonight. */
  const slowChecks = (r: Rig): void => {
    for (let i = 0; i < 5; i++) r.etas.gateRan(20 * MIN, { label: 'land', owner: 'a' })
  }

  it('counts what the newest landings took over the usual, for a batch thread that has yet to call to land', () => {
    const line: { label: string; owner?: string }[] = []
    const r = rig({ gateLine: () => line })
    batch(r)
    const meta = started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    estimate(r, 'a', [90, 30])
    const plain = r.etas.eta(meta)!
    expect(queueWait(plain)).toBeUndefined()
    // Two landings of forty minutes say nothing yet: three make a reading.
    landed(r, 'x', 42, 40)
    landed(r, 'y', 42, 40)
    r.clock.now += 2_000
    expect(queueWait(r.etas.eta(meta))).toBeUndefined()
    landed(r, 'z', 42, 40)
    r.clock.now += 2_000
    const waited = r.etas.eta(meta)!
    const wait = queueWait(waited)!
    // Forty minutes, less what a landing usually takes here (a minute or so): a wait of its own on top of the work.
    expect(wait.ms).toBeGreaterThan(35 * MIN)
    expect(wait.ms).toBeLessThanOrEqual(40 * MIN)
    expect(wait.ahead).toBe(0)
    expect(waited.at).toBeGreaterThan(plain.at + 30 * MIN)
    // An hour and a half on the three are too old to be a reading.
    r.clock.now = T0 + 42 * MIN + 91 * MIN
    expect(queueWait(r.etas.eta(meta))).toBeUndefined()
  })

  it('knows a landing from the landing itself, whatever its call answered: a reviewed merge is a landing', () => {
    // The answer of a merge that was reviewed first begins with the review's line: read from rows alone it once
    // counted as a refusal, and three such landings left the line unread.
    const r = rig({ gateLine: () => [] })
    batch(r)
    const meta = started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    estimate(r, 'a', [90, 30])
    for (const id of ['x', 'y', 'z']) {
      r.meta(id, { masterId: 'm' } as Partial<SessionMeta>)
      r.row(id, 2, { type: 'user-text', text: 'Build it.' })
      r.row(id, 2, { type: 'status', status: 'running' })
      r.row(id, 2, { type: 'tool-call', callId: `${id}-m`, name: 'mcp__app__merge_branch', input: {} })
      r.row(id, 42, { type: 'tool-result', callId: `${id}-m`, output: 'Reviewed by GPT-6.2 Sol: no blocking findings (1 minor). master is at 1286be6c51, pushed to origin.' })
      r.etas.landed(id, T0 + 2 * MIN)
    }
    // The rows teach the usual landing all the same: a reviewed success is a landing there too.
    expect((r.db.prepare(`SELECT count(*) AS n FROM eta_samples WHERE key LIKE 'landing/u%'`).get() as { n: number }).n).toBe(3)
    r.clock.now += 2_000
    expect(queueWait(r.etas.eta(meta))!.ms).toBeGreaterThan(30 * MIN)
    // And a restart on a slow night does not forget the night: the newest are read back from what was kept.
    const again = rig({ gateLine: () => [], now: () => r.clock.now }, r.db)
    expect((again.etas as unknown as { landings: Map<string, unknown[]> }).landings.get('')).toHaveLength(3)
  })

  it('reads the newest landings of the thread own repo alone, before and after a restart (R1-S3)', () => {
    // A multi-repo night: three Sky landings of forty minutes, and Docket's queue clear.
    const repos = new Map<string, string>([['x', 'sky'], ['y', 'sky'], ['z', 'sky'], ['s', 'sky'], ['a', 'docket']])
    const deps = { gateLine: () => [], repoOf: (id: string) => repos.get(id) ?? null }
    const r = rig(deps)
    batch(r)
    const docket = started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    estimate(r, 'a', [90, 30])
    const sky = started(r, 's', { masterId: 'm' } as Partial<SessionMeta>)
    estimate(r, 's', [90, 30])
    for (const id of ['x', 'y', 'z']) landed(r, id, 42, 40)
    r.clock.now += 2_000
    expect(queueWait(r.etas.eta(docket))).toBeUndefined()
    expect(queueWait(r.etas.eta(sky))!.ms).toBeGreaterThan(30 * MIN)
    // After a restart the night is read back by its repo: Sky's still, Docket's clear.
    const again = rig({ ...deps, now: () => r.clock.now }, r.db)
    const kept = (again.etas as unknown as { landings: Map<string, unknown[]> }).landings
    expect(kept.get('sky')).toHaveLength(3)
    expect(kept.get('docket')).toBeUndefined()
    // Samples kept with no repo (a landing's call to answer) seed no line: a restart with only those reads none.
    r.db.prepare(`INSERT INTO eta_samples (at, key, value) VALUES (?, 'landing/u18', ?)`).run(r.clock.now, 40 * MIN)
    r.db.prepare(`DELETE FROM eta_line`).run()
    expect((rig({ ...deps, now: () => r.clock.now }, r.db).etas as unknown as { landings: Map<string, unknown[]> }).landings.size).toBe(0)
  })

  it('teaches a landing length from the landing itself, never from a joined call that waited a part of it (R2-O1)', () => {
    const r = rig({ gateLine: () => [] })
    batch(r)
    started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    // It calls to land at 5; a message lets the call go at 7; it calls again at 10 and the joined call answers at 15.
    r.row('a', 5, { type: 'tool-call', callId: 'mb1', name: 'mcp__app__merge_branch', input: {} })
    r.row('a', 7, { type: 'tool-result', callId: 'mb1', output: 'NOT LANDED YET. The landing of feature into master is still running: running typecheck.' })
    r.row('a', 10, { type: 'tool-call', callId: 'mb2', name: 'mcp__app__merge_branch', input: {} })
    r.row('a', 15, { type: 'tool-result', callId: 'mb2', output: 'Merged feature into master. master is at 1286be6c51. This is the landing already under way (begun 10m ago); no second one was started.' })
    r.etas.landed('a', T0 + 5 * MIN)
    // One sample, the landing's own ten minutes from its first call: never the joined call's five.
    expect(r.db.prepare(`SELECT value FROM eta_samples WHERE key LIKE 'landing/u%'`).all()).toEqual([{ value: 10 * MIN }])
  })

  it('counts the runs standing on the queue now, less what will have run by the time the thread gets there, and then its own check', () => {
    const line: { label: string; owner?: string; key?: string }[] = []
    const r = rig({ gateLine: () => line })
    batch(r)
    slowChecks(r)
    const meta = started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    estimate(r, 'a', [10])
    const plain = r.etas.eta(meta)!
    for (let i = 0; i < 6; i++) line.push({ label: 'land', owner: 'a' })
    r.clock.now += 2_000
    const waited = r.etas.eta(meta)!
    // Six landings stand ahead, waiting one after another: the first whose turn comes takes the rest, and they share
    // one check of twenty minutes (mergeReview.ts `landStack`). The thread is some minutes from its call, so most of
    // it still stands then, and its own check of twenty follows: a call's whole length, less the usual minute.
    const wait = queueWait(waited)!
    expect(wait.ahead).toBe(6)
    expect(wait.ms).toBeGreaterThan(20 * MIN)
    expect(wait.ms).toBeLessThan(31 * MIN)
    expect(waited.at).toBeGreaterThan(plain.at + 20 * MIN)
    // Nine share two checks: a stack holds eight at most.
    for (let i = 0; i < 3; i++) line.push({ label: 'land', owner: 'a' })
    r.clock.now += 2_000
    const nine = queueWait(r.etas.eta(meta))!
    expect(nine.ms).toBeGreaterThan(wait.ms + 15 * MIN)
    expect(nine.ms).toBeLessThan(wait.ms + 21 * MIN)
    line.splice(6)
    // A batch's gate between them ends a row: the landings either side of it are two checks, and the gate a third.
    line.splice(3, 0, { label: 'gate Batch', key: 'm/gate' })
    r.clock.now += 2_000
    expect(queueWait(r.etas.eta(meta))!.ms).toBeGreaterThan(wait.ms + 35 * MIN)
    line.splice(3, 1)
    // A queue that will have run out by the time it gets there is no wait at all.
    line.splice(0, 6)
    r.clock.now += 2_000
    expect(queueWait(r.etas.eta(meta))).toBeUndefined()
    // Its own landing on the queue: the queue's floor counts that one, and the line is not counted twice.
    for (let i = 0; i < 6; i++) line.push({ label: 'land', owner: 'a' })
    r.row('a', 2, { type: 'tool-call', callId: 'own', name: 'mcp__app__merge_branch', input: {} })
    r.gate.set('a', 2)
    r.clock.now += 2_000
    expect(r.etas.eta(meta)!.basis.waits).toEqual([{ kind: 'gate-queue', ms: 40 * MIN, ahead: 2 }])
  })

  it('reads when the thread will call from its own list where the list names the landing: a queue still ahead then is counted', () => {
    // Ten minutes of work, then "Land with merge_branch" of forty by its own word: the call is ten minutes off, not
    // fifty, so a thirty-minute queue is still twenty minutes deep when it gets there.
    const line: { label: string; owner?: string; key?: string }[] = []
    const r = rig({ gateLine: () => line })
    batch(r)
    for (let i = 0; i < 5; i++) r.etas.gateRan(10 * MIN, { label: 'land', owner: 'a' })
    const meta = started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    estimate(r, 'a', [5, 5, 40])
    const plain = r.etas.eta(meta)!
    // Three runs that share no check (batches' gates, ten minutes each here): thirty minutes of queue.
    line.push({ label: 'gate One', key: 'm1/gate' }, { label: 'gate Two', key: 'm2/gate' }, { label: 'gate Three', key: 'm3/gate' })
    r.clock.now += 2_000
    const eta = r.etas.eta(meta)!
    const wait = queueWait(eta)!
    expect(wait.ahead).toBe(3)
    // Thirty minutes ahead less about ten of work, and its own check of ten: near thirty, never the nothing that
    // counting from the result gave.
    expect(wait.ms).toBeGreaterThan(20 * MIN)
    expect(wait.ms).toBeLessThan(36 * MIN)
    // The listed landing itself ends that much later, never before its own queue lets it (R1-S6); the tasks before it
    // are where they were.
    const due = (e: ThreadEta, name: string): number => e.steps!.find((s) => s.name === name)!.at!
    expect(due(eta, 'Land with merge_branch')).toBeGreaterThanOrEqual(due(plain, 'Land with merge_branch') + wait.ms - 2 * MIN)
    expect(due(eta, 'Build the estimator')).toBe(due(plain, 'Build the estimator'))
    expect(due(eta, 'Prove it against history')).toBe(due(plain, 'Prove it against history'))
  })

  it('holds the listed landing, and the tasks after it, behind its own queue once it has joined it (R3-S3)', () => {
    const r = rig({ gateLine: () => [] })
    batch(r)
    for (let i = 0; i < 5; i++) r.etas.gateRan(10 * MIN, { label: 'land', owner: 'a' })
    const meta = started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    r.row('a', 1, { type: 'tool-call', callId: 'c3', name: 'TaskCreate', input: { subject: 'Verify the deployed commit (5m)' } })
    r.row('a', 1, { type: 'tool-result', callId: 'c3', output: 'Task #4 created' })
    estimate(r, 'a', [5, 5, 5])
    // Its work done, it calls to land and stands behind three checks of ten minutes, its own to follow.
    for (const id of ['1', '2']) r.row('a', 10, { type: 'tool-call', callId: `d${id}`, name: 'TaskUpdate', input: { taskId: id, status: 'completed' } })
    r.row('a', 10, { type: 'tool-call', callId: 'n3', name: 'TaskUpdate', input: { taskId: '3', status: 'in_progress' } })
    r.row('a', 10, { type: 'tool-call', callId: 'mb', name: 'mcp__app__merge_branch', input: {} })
    r.gate.set('a', 3)
    r.clock.now += 2_000
    const eta = r.etas.eta(meta)!
    const due = (name: string): number => eta.steps!.find((s) => s.name === name)!.at!
    // Its own check cannot run before the three ahead: the landing is due no sooner than forty minutes on.
    expect(due('Land with merge_branch')).toBeGreaterThanOrEqual(r.clock.now + 39 * MIN)
    expect(due('Verify the deployed commit')).toBeGreaterThanOrEqual(due('Land with merge_branch'))
    expect(eta.at).toBeGreaterThanOrEqual(due('Verify the deployed commit'))
  })

  it('never names in its words a wait the time shown leaves out: a small line under a held time is in neither', () => {
    const r = rig({ gateLine: () => [] })
    batch(r)
    const meta = started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    estimate(r, 'a', [200, 30])
    const plain = r.etas.eta(meta)!
    // Three landings of five minutes: four over the usual, under a tenth of what is left. The time holds.
    for (const id of ['x', 'y', 'z']) landed(r, id, 1, 5)
    r.clock.now += 2_000
    const held = r.etas.eta(meta)!
    expect(held.at).toBe(plain.at)
    expect(queueWait(held)).toBeUndefined()
    expect(held.high).toBe(plain.high)
    // Then five of an hour each, so the middle of the newest is an hour: a move worth showing. The wait is in the time and in its words together.
    for (const id of ['x', 'y', 'z', 'v', 'w']) landed(r, id, 2, 60)
    r.clock.now += 2_000
    const moved = r.etas.eta(meta)!
    expect(moved.at).toBeGreaterThan(plain.at + 30 * MIN)
    expect(queueWait(moved)!.ms).toBeGreaterThan(30 * MIN)
    // And when the line is gone by less than a move worth showing, the words keep the wait the time still holds.
    r.clock.now = T0 + 95 * MIN
    const after = r.etas.eta(meta)!
    if (after.at === moved.at) expect(queueWait(after)).toEqual(queueWait(moved))
    else expect(queueWait(after)).toBeUndefined()
  })

  it('counts no line for a thread that will not land', () => {
    const line = Array.from({ length: 6 }, () => ({ label: 'land', owner: 'a' }))
    const r = rig({ gateLine: () => line, landable: () => false })
    batch(r)
    slowChecks(r)
    const meta = started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    estimate(r, 'a', [10])
    expect(queueWait(r.etas.eta(meta))).toBeUndefined()
    // A thread outside a batch whose own list names a landing still to do is in for the line all the same.
    const solo = started(r, 's')
    estimate(r, 's', [10])
    expect(queueWait(r.etas.eta(solo))).toMatchObject({ ahead: 6 })
  })
})

describe('minutes kept true on the host', () => {
  const asks = (r: Rig) => r.db.prepare(`SELECT session_id, why, family, harness, words, answered_at IS NOT NULL AS answered FROM eta_asks ORDER BY id`).all() as Record<string, unknown>[]
  const restates = (r: Rig) => r.db.prepare(`SELECT session_id, asked, before_eta, after_eta FROM eta_restates ORDER BY id`).all() as { session_id: string; asked: number; before_eta: number | null; after_eta: number | null }[]
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 4; i++) await Promise.resolve()
  }
  /** A build this host asked for its minutes, its first task done at minute 12 and its second in hand. */
  function build(r: Rig, id: string, over: Partial<SessionMeta> = {}): SessionMeta {
    const meta = started(r, id, over)
    r.etas.jobBrief(meta)
    estimate(r, id, [10, 30, 10], 1)
    r.row(id, 12, { type: 'tool-call', callId: `${id}d`, name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } })
    r.row(id, 12, { type: 'tool-call', callId: `${id}n`, name: 'TaskUpdate', input: { taskId: '2', status: 'in_progress' } })
    return meta
  }

  it('asks a build that has gone quiet on its minutes, by a line into its turn, once, and notes the restatement that answers it', async () => {
    const said: { id: string; line: string }[] = []
    const r = rig({ ask: async (id, line) => (said.push({ id, line }), true) })
    build(r, 'a')
    r.clock.now = T0 + 13 * MIN
    r.etas.tick()
    await flush()
    expect(said).toHaveLength(1)
    expect(said[0]).toMatchObject({ id: 'a' })
    expect(said[0].line).toContain('<estimate-check>\nYour first step is done')
    expect(asks(r)).toEqual([{ session_id: 'a', why: 'first', family: 'opus', harness: 'claude', words: 4, answered: 0 }])
    // The next looks ask nothing more: it was asked a minute ago.
    r.clock.now += MIN
    r.etas.tick()
    await flush()
    expect(said).toHaveLength(1)
    // It says what is left of the step in hand: a restatement, kept with the time shown before and after, and the ask is answered.
    r.row('a', 16, { type: 'tool-call', callId: 'r1', name: 'TaskUpdate', input: { taskId: '2', subject: 'Prove it against history (90m left)' } })
    const kept = restates(r)
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({ session_id: 'a', asked: 1 })
    // When the host reckoned the work would end, just before and just after: ninety minutes said moves it out.
    expect(kept[0].before_eta!).toBeGreaterThan(T0 + 16 * MIN)
    expect(kept[0].after_eta!).toBeGreaterThan(kept[0].before_eta! + 15 * MIN)
    expect(asks(r)[0].answered).toBe(1)
    // A second restatement an hour on answers no ask: it is the thread's own.
    r.row('a', 80, { type: 'tool-call', callId: 'r2', name: 'TaskUpdate', input: { taskId: '2', subject: 'Prove it against history (20m left)' } })
    expect(restates(r).map((x) => x.asked)).toEqual([1, 0])
    // The report reads the record.
    expect(r.etas.report()[0].restate).toEqual([{ family: 'opus', harness: 'claude', asked: 1, answered: 1, builds: 0, restated: 0, judged: 0, before: null, after: null }])
  })

  it('counts no ask its harness did not take, and tries again at the next look', async () => {
    let takes = false
    const tried: string[] = []
    const r = rig({ ask: async (id) => (tried.push(id), takes) })
    build(r, 'a')
    r.clock.now = T0 + 13 * MIN
    r.etas.tick()
    await flush()
    expect(tried).toEqual(['a'])
    expect(asks(r)).toEqual([])
    takes = true
    r.clock.now += 30_000
    r.etas.tick()
    await flush()
    expect(tried).toEqual(['a', 'a'])
    expect(asks(r)).toHaveLength(1)
  })

  it('counts an ask from its hand-over to the model: one out a thread until then, the record and the cooldown from that moment (R1-S2)', async () => {
    const reads: ((read: boolean) => void)[] = []
    const r = rig({ ask: () => new Promise<boolean>((resolve) => void reads.push(resolve)) })
    build(r, 'a')
    r.clock.now = T0 + 13 * MIN
    r.etas.tick()
    await flush()
    expect(reads).toHaveLength(1)
    // Waiting for the turn's next tool result: nothing is counted yet, and no second ask leaves meanwhile.
    expect(asks(r)).toEqual([])
    r.clock.now = T0 + 40 * MIN
    r.etas.tick()
    await flush()
    expect(reads).toHaveLength(1)
    // Handed over at minute 41: the record and the cooldown run from then, not from when it left.
    r.clock.now = T0 + 41 * MIN
    reads[0](true)
    await flush()
    expect(r.db.prepare(`SELECT at FROM eta_asks`).all()).toEqual([{ at: T0 + 41 * MIN }])
    expect((r.etas as unknown as { askedOf: Map<string, { at: number }> }).askedOf.get('a')?.at).toBe(T0 + 41 * MIN)
  })

  it('counts nothing of an ask its turn ended without reading, and may ask again at the next look (R1-S2)', async () => {
    const reads: ((read: boolean) => void)[] = []
    const r = rig({ ask: () => new Promise<boolean>((resolve) => void reads.push(resolve)) })
    build(r, 'a')
    r.clock.now = T0 + 13 * MIN
    r.etas.tick()
    await flush()
    // A long tool wait, then his Stop: the turn ended before the line was read, so the thread was not asked.
    r.clock.now = T0 + 40 * MIN
    reads[0](false)
    await flush()
    expect(asks(r)).toEqual([])
    expect((r.etas as unknown as { askedOf: Map<string, unknown> }).askedOf.has('a')).toBe(false)
    // At work again, the next look may ask with no twenty-minute wait for an ask it never read.
    r.clock.now += 30_000
    r.etas.tick()
    await flush()
    expect(reads).toHaveLength(2)
  })

  it('asks nothing while its landing runs though a steer let the call go, nor after it lands; a refusal the merge service reports is asked about (R1-S1)', async () => {
    const said: string[] = []
    let live = false
    const r = rig({ ask: async (_id, line) => (said.push(line), true), landingLive: () => live })
    build(r, 'a')
    r.clock.now = T0 + 13 * MIN
    r.etas.tick()
    await flush()
    expect(said).toHaveLength(1)
    r.row('a', 15, { type: 'tool-call', callId: 'r1', name: 'TaskUpdate', input: { taskId: '2', subject: 'Prove it against history (90m left)' } })
    // It calls to land; he asks a question, and the call lets go while the landing runs on.
    r.row('a', 20, { type: 'tool-call', callId: 'mb1', name: 'mcp__app__merge_branch', input: {} })
    live = true
    r.row('a', 21, { type: 'tool-result', callId: 'mb1', output: 'NOT LANDED YET. The landing of feature into master is still running: running typecheck, 1m so far.' })
    r.clock.now = T0 + 45 * MIN
    r.etas.tick()
    await flush()
    expect(said).toHaveLength(1)
    // The landing goes through; a call that joined it answers the outcome. Nothing was refused.
    r.clock.now = T0 + 46 * MIN
    live = false
    r.etas.landed('a', T0 + 20 * MIN)
    r.row('a', 46, { type: 'tool-call', callId: 'mb2', name: 'mcp__app__merge_branch', input: {} })
    r.row('a', 46, { type: 'tool-result', callId: 'mb2', output: 'Merged feature into master. master is at 1286be6c51. This is the landing already under way (begun 26m ago); no second one was started.' })
    r.clock.now = T0 + 47 * MIN
    r.etas.tick()
    await flush()
    expect(said).toHaveLength(1)
    // A later landing the merge service says ended refused is work it did not count: asked about, once.
    r.clock.now = T0 + 70 * MIN
    r.etas.refused('a')
    r.etas.tick()
    await flush()
    expect(said).toHaveLength(2)
    expect(said[1]).toContain('Your landing was refused.')
    r.clock.now = T0 + 95 * MIN
    r.etas.tick()
    await flush()
    expect(said).toHaveLength(2)
  })

  it('charges no ask to a run that began after it was sent, or to a thread that is gone', async () => {
    let settle: ((taken: boolean) => void) | null = null
    const r = rig({ ask: () => new Promise<boolean>((resolve) => void (settle = resolve)) })
    build(r, 'a')
    r.clock.now = T0 + 13 * MIN
    r.etas.tick()
    // Before its harness answers, the run ends and another begins.
    for (const id of ['2', '3']) r.row('a', 14, { type: 'tool-call', callId: `d${id}`, name: 'TaskUpdate', input: { taskId: id, status: 'completed' } })
    r.row('a', 14, { type: 'turn-complete' })
    r.row('a', 14, { type: 'status', status: 'idle' })
    r.row('a', 15, { type: 'user-text', text: 'And one more thing.' })
    r.row('a', 15, { type: 'status', status: 'running' })
    settle!(true)
    await flush()
    expect(asks(r)).toEqual([])
    // And one whose thread was removed meanwhile leaves nothing behind.
    build(r, 'b')
    r.clock.now = T0 + 40 * MIN
    r.etas.tick()
    r.etas.forget(['b'])
    settle!(true)
    await flush()
    expect(asks(r)).toEqual([])
    expect((r.etas as unknown as { askedOf: Map<string, unknown> }).askedOf.has('b')).toBe(false)
  })

  it('asks in a later turn whose rows hold an old call to land with no answer: the call ended with its turn (R3-S2)', async () => {
    const r = rig()
    const meta = started(r, 'a')
    r.etas.jobBrief(meta)
    estimate(r, 'a', [5, 5, 5], 1)
    for (const id of ['1', '2', '3']) r.row('a', 8, { type: 'tool-call', callId: `d${id}`, name: 'TaskUpdate', input: { taskId: id, status: id === '3' ? 'in_progress' : 'completed' } })
    // A red gate with a long log: its answer is past the stored rows' cut, so a read after a restart keeps the call alone.
    const kept = [...r.stored.get('a')!]
    const tail: Record<string, unknown>[] = [
      { type: 'tool-call', callId: 'mb', name: 'mcp__app__merge_branch', input: {} },
      { type: 'tool-call', callId: 'e3', name: 'TaskUpdate', input: { taskId: '3', status: 'completed' } },
      { type: 'turn-complete' },
      { type: 'status', status: 'idle' },
      // The next turn: a fix, with a list that carries no minutes.
      { type: 'user-text', text: 'Fix the typecheck.' },
      { type: 'status', status: 'running' },
      { type: 'tool-call', callId: 'f1', name: 'TaskCreate', input: { subject: 'Fix the typecheck' } },
      { type: 'tool-result', callId: 'f1', output: 'Task #4 created' }
    ]
    tail.forEach((event, i) => kept.push({ sessionId: 'a', seq: kept.length + 1, ts: T0 + (i < 4 ? 9 : 20) * MIN, event: event as AgentEvent }))
    const tried: string[] = []
    const again = rig({ ask: async (id) => (tried.push(id), true), now: () => T0 + 27 * MIN }, r.db)
    again.stored.set('a', kept)
    const live = again.meta('a')
    again.etas.jobBrief(live)
    await again.etas.ensure('a')
    // No landing is in flight: the merge service says none, and the rows' old call ended with its turn.
    again.etas.tick()
    for (let i = 0; i < 4; i++) await Promise.resolve()
    expect(tried).toEqual(['a'])
  })

  it('charges a refusal to the run its landing was asked in, never to a later one (R3-O1)', async () => {
    const said: string[] = []
    const r = rig({ ask: async (_id, line) => (said.push(line), true) })
    build(r, 'a')
    r.clock.now = T0 + 13 * MIN
    r.etas.tick()
    await flush()
    // Its list done, its turn ends; a fresh task begins a new run while the old landing still runs detached.
    for (const id of ['2', '3']) r.row('a', 14, { type: 'tool-call', callId: `d${id}`, name: 'TaskUpdate', input: { taskId: id, status: 'completed' } })
    r.row('a', 14, { type: 'turn-complete' })
    r.row('a', 14, { type: 'status', status: 'idle' })
    r.row('a', 15, { type: 'user-text', text: 'One more thing.' })
    r.row('a', 15, { type: 'status', status: 'running' })
    r.row('a', 15, { type: 'tool-call', callId: 'n1', name: 'TaskCreate', input: { subject: 'One more thing (20m)' } })
    r.row('a', 15, { type: 'tool-result', callId: 'n1', output: 'Task #4 created' })
    // The old landing, asked at minute 12, ends refused at 40.
    r.clock.now = T0 + 40 * MIN
    r.etas.refused('a', { askedAt: T0 + 12 * MIN })
    r.etas.tick()
    await flush()
    expect(said.filter((l) => l.includes('Your landing was refused'))).toEqual([])
  })

  it('credits an ask for missing minutes with the first minutes the thread gives, and judges them as no restatement (R3-O2)', async () => {
    const r = rig({ ask: async () => true })
    const meta = started(r, 'a')
    r.etas.jobBrief(meta)
    r.clock.now = T0 + 6 * MIN
    r.etas.tick()
    await flush()
    expect(asks(r)).toEqual([expect.objectContaining({ why: 'none', answered: 0 })])
    estimate(r, 'a', [20, 10, 10], 7)
    expect(asks(r)).toEqual([expect.objectContaining({ why: 'none', answered: 1 })])
    expect(restates(r)).toEqual([])
  })

  const plans = (r: Rig, id: string) => r.db.prepare(`SELECT kind, build_min, land_min, tasks, why, asked FROM eta_plans WHERE session_id = ? ORDER BY id`).all(id) as Record<string, unknown>[]

  it('asks once when findings come back from its master, and keeps the plan it then says with the reason in its status and the ask it answers', async () => {
    const said: string[] = []
    let post: { line: string; at: number } | null = null
    const r = rig({ ask: async (_id, line) => (said.push(line), true), latestPost: () => post })
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    const meta = started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    r.etas.jobBrief(meta)
    for (const [i, subject] of ['Build the estimator (10m)', 'Prove it against history (30m)', 'Land with merge_branch (10m)'].entries()) r.row('a', 1 + (i + 1) / 10, { type: 'tool-call', callId: `f${i}`, name: 'TaskUpdate', input: { taskId: String(i + 1), subject } })
    r.row('a', 12, { type: 'tool-call', callId: 'ad', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } })
    r.row('a', 12, { type: 'tool-call', callId: 'an', name: 'TaskUpdate', input: { taskId: '2', status: 'in_progress' } })
    // Its first list with minutes is one plan row, though it gave them a task at a time.
    expect(plans(r, 'a')).toEqual([{ kind: 'first', build_min: 40, land_min: 10, tasks: 3, why: null, asked: null }])
    // Its first message was no return: nothing came back yet.
    r.clock.now = T0 + 13 * MIN
    r.etas.tick()
    await flush()
    expect(asks(r).map((a) => a.why)).toEqual(['first'])
    // It reports and rests; its master sends it back.
    r.row('a', 40, { type: 'status', status: 'idle' })
    r.row('a', 45, { type: 'user-text', text: 'Two findings.', by: { kind: 'thread', sessionId: 'm', master: true } })
    r.row('a', 45, { type: 'status', status: 'running' })
    r.clock.now = T0 + 46 * MIN
    r.etas.tick()
    await flush()
    expect(said[1]).toContain('<estimate-check>\nReview findings came back. If what is left has changed, rename the tasks left with the minutes left now')
    expect(asks(r).map((a) => a.why)).toEqual(['first', 'findings'])
    // Once for the event: the next looks ask nothing of it.
    r.clock.now = T0 + 70 * MIN
    r.etas.tick()
    await flush()
    expect(asks(r).filter((a) => a.why === 'findings')).toHaveLength(1)
    // It says what is left and why: the plan is kept with the class of its reason and the ask's id.
    post = { line: 'Second fix proved harder than it looked', at: T0 + 71 * MIN }
    r.row('a', 72, { type: 'tool-call', callId: 'r1', name: 'TaskUpdate', input: { taskId: '2', subject: 'Prove it against history (25m left)' } })
    const kept = plans(r, 'a')
    expect(kept).toHaveLength(2)
    expect(kept[1]).toMatchObject({ kind: 'restate', why: 'harder', land_min: 10, tasks: 3 })
    // A status posted more than two minutes from a restatement is not its reason: a later one made unasked has none.
    r.row('a', 110, { type: 'tool-call', callId: 'r2', name: 'TaskUpdate', input: { taskId: '2', subject: 'Prove it against history (5m left)' } })
    expect(plans(r, 'a')[2]).toMatchObject({ kind: 'restate', why: null, asked: null })
  })

  it('gives an answered ask its own reason where the status names none, and its id', async () => {
    const r = rig({ ask: async () => true })
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    build(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    r.row('a', 40, { type: 'status', status: 'idle' })
    r.row('a', 45, { type: 'user-text', text: 'Two findings.', by: { kind: 'thread', sessionId: 'm', master: true } })
    r.row('a', 45, { type: 'status', status: 'running' })
    r.clock.now = T0 + 46 * MIN
    r.etas.tick()
    await flush()
    const ask = r.db.prepare(`SELECT id FROM eta_asks WHERE why = 'findings'`).get() as { id: number }
    r.row('a', 50, { type: 'tool-call', callId: 'r1', name: 'TaskUpdate', input: { taskId: '2', subject: 'Prove it against history (25m left)' } })
    expect(plans(r, 'a')[1]).toMatchObject({ kind: 'restate', why: 'findings', asked: ask.id })
  })

  it('asks when new instructions reach it mid-run and when it is back after half an hour stopped, never for a short word or a short stop', async () => {
    const said: string[] = []
    const r = rig({ ask: async (_id, line) => (said.push(line), true) })
    build(r, 'a')
    // A short word mid-run is no new scope.
    r.row('a', 20, { type: 'user-text', text: 'ok, go on' })
    r.clock.now = T0 + 21 * MIN
    r.etas.tick()
    await flush()
    expect(said.join()).not.toContain('New instructions')
    r.row('a', 44, { type: 'user-text', text: 'Also add '.padEnd(240, 'x') })
    r.clock.now = T0 + 45 * MIN
    r.etas.tick()
    await flush()
    expect(said.at(-1)).toContain('\nNew instructions arrived. ')
    // Stopped five minutes: nothing. Stopped forty: asked, with the minutes off.
    r.row('a', 70, { type: 'status', status: 'idle' })
    r.row('a', 75, { type: 'status', status: 'running' })
    r.clock.now = T0 + 76 * MIN
    r.etas.tick()
    await flush()
    expect(said.join()).not.toContain('You were stopped')
    r.row('a', 80, { type: 'status', status: 'idle' })
    r.row('a', 120, { type: 'status', status: 'running' })
    r.clock.now = T0 + 121 * MIN
    r.etas.tick()
    await flush()
    expect(said.at(-1)).toContain('\nYou were stopped for 40 min and are back. ')
    expect(asks(r).map((a) => a.why)).toContain('resumed')
  })

  it('asks a build whose list names nothing after the build for its stages, once, and never a thread asleep until a time it named', async () => {
    const said: { id: string; line: string }[] = []
    const r = rig({ ask: async (id, line) => (said.push({ id, line }), true) })
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    const bare = (id: string, over: Partial<SessionMeta>): void => {
      const meta = r.meta(id, over)
      r.row(id, 0, { type: 'user-text', text: 'x'.repeat(1_200) })
      r.row(id, 0, { type: 'status', status: 'running' })
      r.row(id, 1, { type: 'tool-call', callId: `${id}c`, name: 'TaskCreate', input: { subject: 'Build the estimator (60m)' } })
      r.row(id, 1, { type: 'tool-result', callId: `${id}c`, output: 'Task #1 created' })
      r.row(id, 1, { type: 'tool-call', callId: `${id}u`, name: 'TaskUpdate', input: { taskId: '1', status: 'in_progress' } })
      r.etas.jobBrief(meta)
    }
    bare('batch', { masterId: 'm' } as Partial<SessionMeta>)
    bare('solo', {})
    bare('asleep', { busyWith: { line: 'Waiting', since: T0, until: T0 + 90 * MIN } } as unknown as Partial<SessionMeta>)
    r.clock.now = T0 + 12 * MIN
    r.etas.tick()
    await flush()
    expect(said.map((s) => s.id).sort()).toEqual(['batch', 'solo'])
    expect(said.find((s) => s.id === 'batch')!.line).toContain('and a review\'s rounds only where one was asked for')
    expect(said.find((s) => s.id === 'solo')!.line).toContain('Your tasks do not name the landing.')
    r.clock.now = T0 + 40 * MIN
    r.etas.tick()
    await flush()
    expect(asks(r).filter((a) => a.why === 'stages')).toHaveLength(2)
  })

  it('asks only a root build at work that was asked for its minutes: never a master, a subagent, a thread at rest or one given no such words', async () => {
    const tried: string[] = []
    const r = rig({ ask: async (id) => (tried.push(id), true) })
    build(r, 'master', { isMaster: true } as Partial<SessionMeta>)
    build(r, 'child', { parentId: 'a' } as Partial<SessionMeta>)
    build(r, 'rest')
    r.set('rest', { status: 'idle' })
    // One whose first message carried no ask for minutes (a chat): nothing was noted for it.
    const chat = started(r, 'chat', { threadType: 'chat' } as Partial<SessionMeta>)
    estimate(r, 'chat', [10, 30, 10], 1)
    r.row('chat', 12, { type: 'tool-call', callId: 'cd', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } })
    expect(chat.id).toBe('chat')
    build(r, 'ok')
    r.clock.now = T0 + 13 * MIN
    r.etas.tick()
    await flush()
    expect(tried).toEqual(['ok'])
  })

  it('moves the time and the percent by what the thread says of the step in hand, at once, and holds the percent where the move is small', () => {
    const r = rig()
    const meta = build(r, 'a')
    r.clock.now = T0 + 20 * MIN
    const was = r.etas.eta(meta)!
    const pct = percentOf(was.progress!, was.asOf, r.clock.now)
    // It learns the step is far bigger: the time moves out, and the percent, which is the work behind over the whole, falls with it (a move worth telling).
    r.row('a', 20, { type: 'tool-call', callId: 'r1', name: 'TaskUpdate', input: { taskId: '2', subject: 'Prove it against history (3h left)' } })
    r.clock.now += 2_000
    const far = r.etas.eta(meta)!
    // Three hours said, read at its model's level (0.33: an hour) and weighed four fifths against what steps of the kind take: half an hour more.
    expect(far.at).toBeGreaterThan(was.at + 25 * MIN)
    expect(far.progress!.total).toBe(Math.round(20 * MIN + 2_000 + (far.at - r.clock.now)))
    expect(percentOf(far.progress!, far.asOf, r.clock.now)).toBeLessThan(pct)
    // A small correction a little later: the time may creep, and the percent never reads lower than it did.
    const held = percentOf(far.progress!, far.asOf, r.clock.now)
    r.row('a', 22, { type: 'tool-call', callId: 'r2', name: 'TaskUpdate', input: { taskId: '2', subject: 'Prove it against history (3h 10m left)' } })
    r.clock.now += 2_000
    const next = r.etas.eta(meta)!
    expect(percentOf(next.progress!, next.asOf, r.clock.now)).toBeGreaterThanOrEqual(held)
  })
})

describe('the percent scored on live threads', () => {
  const pairs = (r: Rig) => r.db.prepare(`SELECT session_id, said, truth FROM eta_percent ORDER BY id`).all() as { session_id: string; said: number; truth: number }[]

  it('sets each percent said along a run beside where the run truly was, once its length is known', () => {
    const r = rig()
    const meta = started(r, 'a')
    estimate(r, 'a', [30, 20, 10])
    // Looked at along the way, as a board looks: each answer is kept with the percent it said.
    const shown: number[] = []
    for (const minute of [2, 5, 10, 20, 30, 40]) {
      r.clock.now = T0 + minute * MIN
      const eta = r.etas.eta(meta)!
      shown.push(percentOf({ ...eta.progress!, floor: undefined }, eta.asOf, r.clock.now))
    }
    expect(pairs(r)).toEqual([])
    for (const [i, id] of ['1', '2', '3'].entries()) r.row('a', 45 + i, { type: 'tool-call', callId: `done${id}`, name: 'TaskUpdate', input: { taskId: id, status: 'completed' } })
    r.row('a', 50, { type: 'turn-complete' })
    r.row('a', 50, { type: 'status', status: 'idle' })
    const kept = pairs(r)
    // One pair a look: the truth is the work behind it over the fifty minutes the run took.
    expect(kept.map((p) => p.truth)).toEqual([4, 10, 20, 40, 60, 80])
    // And what is kept as said is the percent a reader was shown at that look, to the point.
    expect(kept.map((p) => p.said)).toEqual(shown)
    // The percent said rose along the run.
    expect(kept.map((p) => p.said)).toEqual([...kept.map((p) => p.said)].sort((a, b) => a - b))
    // And the report reads them.
    expect(r.etas.report()[0].percent).toMatchObject({ runs: 1, looks: 6 })
  })

  it('keeps the percent a reader saw close to the finish shown, never one worked out again from a time rounded up to a minute', () => {
    const r = rig()
    const meta = started(r, 'a')
    estimate(r, 'a', [3, 1, 1])
    const eta = r.etas.eta(meta)!
    // Ten seconds before the finish first shown: whatever the reader reads then is what is kept, to the point.
    r.clock.now = eta.at - 10_000
    const late = r.etas.eta(meta)!
    const shown = percentOf({ ...late.progress!, floor: undefined }, late.asOf, r.clock.now)
    const at = Math.round((r.clock.now - T0) / MIN)
    for (const id of ['1', '2', '3']) r.row('a', at + 3, { type: 'tool-call', callId: `done${id}`, name: 'TaskUpdate', input: { taskId: id, status: 'completed' } })
    r.row('a', at + 4, { type: 'turn-complete' })
    r.row('a', at + 4, { type: 'status', status: 'idle' })
    expect(pairs(r).at(-1)!.said).toBe(shown)
  })

  it('scores no run that did not truly end: a stop after the last task closed, or a turn that failed', () => {
    for (const end of ['stopped', 'failed'] as const) {
      const r = rig()
      const meta = started(r, 'a')
      estimate(r, 'a', [30, 20, 10])
      for (const minute of [2, 5]) {
        r.clock.now = T0 + minute * MIN
        r.etas.eta(meta)
      }
      for (const id of ['1', '2', '3']) r.row('a', 6, { type: 'tool-call', callId: `done${id}`, name: 'TaskUpdate', input: { taskId: id, status: 'completed' } })
      if (end === 'failed') {
        r.set('a', { failure: { kind: 'crash', message: 'x' } } as unknown as Partial<SessionMeta>)
        r.row('a', 7, { type: 'turn-complete' })
      }
      // Stopped before its turn finished, or finished with a failure: the list is done, the run is not.
      r.row('a', 7, { type: 'status', status: 'idle' })
      expect(pairs(r), end).toEqual([])
    }
  })

  it('scores no run the registry says he stopped, though its harness reported the turn complete (R1-S5)', () => {
    const r = rig()
    const meta = started(r, 'a')
    estimate(r, 'a', [30, 20, 10])
    for (const minute of [2, 5, 10]) {
      r.clock.now = T0 + minute * MIN
      r.etas.eta(meta)
    }
    for (const id of ['1', '2', '3']) r.row('a', 11, { type: 'tool-call', callId: `done${id}`, name: 'TaskUpdate', input: { taskId: id, status: 'completed' } })
    // Codex reports a stopped turn complete, then idle; the registry's verdict is a stop.
    r.row('a', 12, { type: 'turn-complete' })
    r.row('a', 12, { type: 'status', status: 'idle', stopped: true })
    expect(pairs(r)).toEqual([])
  })

  it('writes no finish for a stopped run whose track is rebuilt from its rows after a restart (R2-S1)', async () => {
    const r = rig()
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    const meta = started(r, 'a', { masterId: 'm', provider: 'codex', model: 'gpt-6.2-sol' } as Partial<SessionMeta>)
    estimate(r, 'a', [30, 20, 10])
    r.clock.now = T0 + 5 * MIN
    r.etas.board('m')
    expect(r.etas.past({ ...meta, status: 'idle' })).toMatchObject({ kept: true })
    // The host goes down; Codex's stopped turn is written meanwhile: complete, then the stamped settle.
    const rows = [...r.stored.get('a')!]
    const tail = [
      ...['1', '2', '3'].map((id) => ({ type: 'tool-call', callId: `done${id}`, name: 'TaskUpdate', input: { taskId: id, status: 'completed' } })),
      { type: 'turn-complete' },
      { type: 'status', status: 'idle', stopped: true }
    ]
    tail.forEach((event, i) => rows.push({ sessionId: 'a', seq: rows.length + 1, ts: T0 + (8 + i * 0.1) * MIN, event: event as AgentEvent }))
    // After the restart, a board reads the thread at rest: its track is rebuilt from those rows.
    const again = rig({ now: () => T0 + 20 * MIN }, r.db)
    again.stored.set('a', rows)
    again.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    const idle = again.meta('a', { masterId: 'm', status: 'idle', provider: 'codex', model: 'gpt-6.2-sol' } as Partial<SessionMeta>)
    const past = await again.etas.pastOf(idle)
    expect(past?.finish).toBeUndefined()
    expect((r.db.prepare(`SELECT count(*) AS n FROM eta_history WHERE session_id = 'a' AND kind = 'finish'`).get() as { n: number }).n).toBe(0)
  })

  it('scores nothing of a master own turn, which is said no percent', () => {
    const r = rig()
    const meta = started(r, 'a', { isMaster: true } as Partial<SessionMeta>)
    estimate(r, 'a', [30, 20, 10])
    for (const minute of [2, 5, 10]) {
      r.clock.now = T0 + minute * MIN
      r.etas.thread(meta)
    }
    for (const id of ['1', '2', '3']) r.row('a', 11, { type: 'tool-call', callId: `done${id}`, name: 'TaskUpdate', input: { taskId: id, status: 'completed' } })
    r.row('a', 12, { type: 'turn-complete' })
    r.row('a', 12, { type: 'status', status: 'idle' })
    expect(pairs(r)).toEqual([])
  })

  it('scores nothing for a thread that was said no percent: one with no task list', () => {
    const r = rig()
    const meta = r.meta('a')
    r.row('a', 0, { type: 'user-text', text: 'x'.repeat(1_200) })
    r.row('a', 0, { type: 'status', status: 'running' })
    for (const minute of [2, 5, 10]) {
      r.clock.now = T0 + minute * MIN
      r.etas.eta(meta)
    }
    r.row('a', 12, { type: 'turn-complete' })
    r.row('a', 12, { type: 'status', status: 'idle' })
    expect(pairs(r)).toEqual([])
  })
})

describe('subagents on the host', () => {
  /** A subagent of `parent`: the host finds it by the index's rows of its parent (the rig's `agents`). */
  const agent = (r: Rig, id: string, parent: string, over: Partial<SessionMeta> = {}): SessionMeta =>
    r.meta(id, { parentId: parent, threadType: undefined, agentType: 'implementer', ...over } as unknown as Partial<SessionMeta>)
  /** A subagent's turn ends and it comes to rest. */
  const rests = (r: Rig, id: string, minute: number): void => {
    r.row(id, minute, { type: 'turn-complete' })
    r.row(id, minute, { type: 'status', status: 'idle' })
    r.metas.set(id, { ...r.metas.get(id)!, status: 'idle' } as SessionMeta)
  }
  const samples = (r: Rig): string[] => (r.db.prepare(`SELECT key FROM eta_samples`).all() as { key: string }[]).map((k) => k.key)
  /** A subagent at work for `minute` minutes with no task list. */
  const bare = (r: Rig, id: string, parent: string, over: Partial<SessionMeta> = {}): SessionMeta => {
    const meta = agent(r, id, parent, over)
    r.row(id, 0, { type: 'user-text', text: 'x'.repeat(900) })
    r.row(id, 0, { type: 'status', status: 'running' })
    return meta
  }
  /** What subagents of a kind have run: enough for the host to stand behind a time. */
  const taught = (r: Rig, minutes: number, kind = 'agent-implementer'): void => {
    for (let i = 0; i < 40; i++) r.etas.model.add(`sub-runAll/${kind}/opus/b1/default/opus-5-5`, minutes * MIN)
  }

  it('times a subagent as a thread is timed: its tasks as steps with the minutes it gave, a finish and a percent', () => {
    const r = rig()
    started(r, 'a')
    const kid = agent(r, 'kid', 'a')
    started(r, 'kid', kid)
    estimate(r, 'kid', [20, 10, 5])
    const eta = r.etas.eta(r.metas.get('kid')!)!
    expect(eta.steps!.map((s) => [s.name, s.minutes])).toEqual([
      ['Build the estimator', 20],
      ['Prove it against history', 10],
      ['Land with merge_branch', 5]
    ])
    expect(eta.at).toBeGreaterThan(r.clock.now)
    expect(eta.progress).toBeDefined()
    // No review or landing is counted after its list, and it waits in no merge queue: its result is its report.
    expect(eta.after).toBeUndefined()
    expect(eta.basis.waits).toBeUndefined()
  })

  it('says a percent for a subagent with no task list, where a thread with none is said no percent', () => {
    const r = rig()
    taught(r, 12)
    const root = r.meta('a')
    r.row('a', 0, { type: 'user-text', text: 'x'.repeat(1_200) })
    r.row('a', 0, { type: 'status', status: 'running' })
    const kid = bare(r, 'kid', 'a')
    r.clock.now = T0 + 3 * MIN
    const eta = r.etas.eta(kid)!
    expect(eta.steps).toBeUndefined()
    expect(percentOf(eta.progress!, eta.asOf, r.clock.now)).toBeGreaterThan(0)
    expect(r.etas.thread(root)?.progress).toBeUndefined()
  })

  it('reads a subagent of each role from runs of that role', () => {
    const r = rig()
    taught(r, 4, 'agent-reviewer')
    taught(r, 30, 'agent-implementer')
    r.meta('a')
    const reviewer = bare(r, 'rev', 'a', { agentType: 'reviewer' } as Partial<SessionMeta>)
    const builder = bare(r, 'imp', 'a')
    r.clock.now = T0 + 2 * MIN
    const review = minutes(r, r.etas.eta(reviewer)!.at)
    expect(review).toBeLessThan(10)
    expect(minutes(r, r.etas.eta(builder)!.at)).toBeGreaterThan(review + 5)
  })

  it("keeps what a subagent teaches in trees of its own: no key a thread reads moves", () => {
    const r = rig()
    started(r, 'a')
    const kid = agent(r, 'kid', 'a')
    started(r, 'kid', kid)
    const before = JSON.stringify(Object.entries(r.etas.model.dump()).filter(([key]) => !key.startsWith('sub-')))
    for (const [i, id] of ['1', '2', '3'].entries()) r.row('kid', 4 + i * 3, { type: 'tool-call', callId: `done${id}`, name: 'TaskUpdate', input: { taskId: id, status: 'completed' } })
    r.row('kid', 12, { type: 'turn-complete' })
    r.row('kid', 12, { type: 'status', status: 'idle' })
    expect(JSON.stringify(Object.entries(r.etas.model.dump()).filter(([key]) => !key.startsWith('sub-')))).toBe(before)
    expect(r.etas.model.get('sub-step/build/opus/default/opus-5-5')?.n).toBe(1)
    expect(r.etas.model.get('sub-run/agent-implementer/opus/t1/default/opus-5-5')?.n).toBe(1)
    const kept = r.db.prepare(`SELECT key FROM eta_samples`).all() as { key: string }[]
    expect(kept.length).toBeGreaterThan(0)
    expect(kept.every((k) => k.key.startsWith('sub-'))).toBe(true)
    // Its run is kept by its role.
    expect(r.db.prepare(`SELECT type FROM eta_runs WHERE session_id = 'kid'`).all()).toEqual([{ type: 'agent-implementer' }])
  })

  it('scores a subagent percent apart from the threads the report is of', () => {
    const r = rig()
    taught(r, 12)
    r.meta('a')
    const kid = bare(r, 'kid', 'a')
    for (const minute of [2, 5, 10]) {
      r.clock.now = T0 + minute * MIN
      r.etas.eta(kid)
    }
    r.row('kid', 12, { type: 'turn-complete' })
    r.row('kid', 12, { type: 'status', status: 'idle' })
    const rows = r.db.prepare(`SELECT sub FROM eta_percent`).all() as { sub: number }[]
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.sub === 1)).toBe(true)
    const agents = r.etas.report()[0].accuracy?.find(x => x.scope === 'agents')
    expect(agents?.finishes).toBe(1)
    expect(agents?.marks.find(m => m.point === 50)).toMatchObject({ runs: 1, displayed: 1 })
    expect(r.etas.report()[0].percent?.looks ?? 0).toBe(0)
  })

  it('holds a thread at work to the subagent it has out: its result comes no sooner, and its time says so', () => {
    const r = rig()
    taught(r, 240)
    const meta = started(r, 'a')
    estimate(r, 'a', [5, 5, 5])
    const alone = r.etas.thread(r.metas.get('a')!)!
    const kid = bare(r, 'kid', 'a')
    r.clock.now = T0 + 2 * MIN
    const child = r.etas.eta(kid)!
    expect(child.at).toBeGreaterThan(alone.at)
    const eta = r.etas.thread(r.metas.get('a')!)!
    expect(eta.at).toBe(child.at)
    expect(eta.high).toBeGreaterThanOrEqual(child.high)
    expect(eta.basis.agents).toEqual({ count: 1, until: child.at })
    // Its percent is of the same time: the work behind it over that and the wait for the subagent.
    expect(percentOf(eta.progress!, eta.asOf, child.at)).toBe(99)
    expect(meta.id).toBe('a')
  })

  it('leaves a thread whose own work ends after its subagent as it was', () => {
    const r = rig()
    taught(r, 3, 'agent-explorer')
    started(r, 'a')
    estimate(r, 'a', [60, 30, 10])
    const alone = r.etas.thread(r.metas.get('a')!)!
    bare(r, 'kid', 'a', { agentType: 'explorer' } as Partial<SessionMeta>)
    const eta = r.etas.thread(r.metas.get('a')!)!
    expect(eta.at).toBe(alone.at)
    expect(eta.basis.agents).toBeUndefined()
  })

  it('gives a thread at rest behind its subagent the time that one is due, and its batch a finish', async () => {
    const r = rig({ landable: () => false })
    taught(r, 40)
    r.meta('m', { isMaster: true, status: 'watching' } as Partial<SessionMeta>)
    const meta = r.meta('a', { masterId: 'm' } as Partial<SessionMeta>)
    r.row('a', 0, { type: 'user-text', text: 'x'.repeat(1_200) })
    r.row('a', 0, { type: 'status', status: 'running' })
    const kid = bare(r, 'kid', 'a')
    // Its turn ends with the subagent still out: it sleeps until the report wakes it.
    r.row('a', 3, { type: 'turn-complete' })
    r.row('a', 3, { type: 'status', status: 'idle' })
    r.set('a', { status: 'idle' })
    await flushed()
    const child = r.etas.eta(kid)!
    const eta = r.etas.eta(r.metas.get('a')!)!
    expect(eta.at).toBe(child.at)
    expect(eta.low).toBeLessThanOrEqual(eta.at)
    expect(eta.basis.agents).toEqual({ count: 1, until: child.at })
    // Its run is over and the report will begin another: no percent is said of it, and its batch still has one.
    expect(eta.progress).toBeUndefined()
    const batch = r.etas.batch('m')
    expect(batch.finish?.at).toBe(child.at)
    expect(batch.progress).toBeDefined()
    // The subagent done, the thread at rest has its result: no time.
    rests(r, 'kid', 9)
    expect(r.etas.eta(r.metas.get('a')!)).toBeNull()
    expect(meta.masterId).toBe('m')
  })

  it('counts a subagent of a subagent into each thread above it', () => {
    const r = rig()
    taught(r, 240, 'agent-explorer')
    taught(r, 5)
    started(r, 'a')
    estimate(r, 'a', [5, 5, 5])
    bare(r, 'kid', 'a')
    const grandkid = bare(r, 'grandkid', 'kid', { agentType: 'explorer' } as Partial<SessionMeta>)
    r.clock.now = T0 + 2 * MIN
    const deep = r.etas.eta(grandkid)!
    expect(r.etas.eta(r.metas.get('kid')!)!.at).toBe(deep.at)
    expect(r.etas.thread(r.metas.get('a')!)!.at).toBe(deep.at)
  })

  it('looks again at every thread above a subagent whose rows moved its time', async () => {
    vi.useFakeTimers()
    try {
      const r = rig()
      started(r, 'a')
      const kid = agent(r, 'kid', 'a')
      const told: string[] = []
      r.etas.onThreads((ids) => void told.push(...ids))
      started(r, 'kid', kid)
      vi.advanceTimersByTime(600)
      expect(told).toContain('kid')
      expect(told).toContain('a')
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops an archived subagent track, and its parent is looked at again', () => {
    vi.useFakeTimers()
    try {
      const r = rig()
      started(r, 'a')
      const kid = agent(r, 'kid', 'a')
      started(r, 'kid', kid)
      r.set('kid', { status: 'running' })
      vi.advanceTimersByTime(600)
      const told: string[] = []
      r.etas.onThreads((ids) => void told.push(...ids))
      r.set('kid', { archived: true })
      vi.advanceTimersByTime(600)
      expect(r.etas.workedOf('kid')).toBeNull()
      expect(told).toContain('a')
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives a thread with no subagent the very time it had: the new path adds nothing', () => {
    const plain = rig()
    const withList = rig()
    for (const r of [plain, withList]) {
      started(r, 'a')
      estimate(r, 'a', [30, 20, 10])
    }
    // One whose meta lists no live subagent, one whose index has only a subagent long at rest.
    agent(withList, 'old', 'a', { status: 'idle' } as Partial<SessionMeta>)
    expect(JSON.stringify(withList.etas.thread(withList.metas.get('a')!))).toBe(JSON.stringify(plain.etas.thread(plain.metas.get('a')!)))
  })

  it('reads the live subagents off the thread meta where the host gives no rows of the index', () => {
    const r = rig({ agents: undefined })
    taught(r, 240)
    started(r, 'a')
    estimate(r, 'a', [5, 5, 5])
    const kid = bare(r, 'kid', 'a')
    r.clock.now = T0 + 2 * MIN
    expect(r.etas.thread(r.metas.get('a')!)!.basis.agents).toBeUndefined()
    r.metas.set('a', { ...r.metas.get('a')!, background: { tasks: [], agents: ['kid'], batch: null, watchingSince: null } } as SessionMeta)
    expect(r.etas.thread(r.metas.get('a')!)!.at).toBe(r.etas.eta(kid)!.at)
  })

  it("never judges a thread by an answer whose time was its subagent's: no key of its own learns the wait, and no percent of it is scored", () => {
    const r = rig()
    taught(r, 240)
    const root = r.meta('a')
    r.row('a', 0, { type: 'user-text', text: 'x'.repeat(1_200) })
    r.row('a', 0, { type: 'status', status: 'running' })
    const kid = bare(r, 'kid', 'a')
    // It works beside the subagent for six minutes: every answer it is given is the subagent's time.
    for (const minute of [1, 2, 3, 4, 5, 6]) {
      r.clock.now = T0 + minute * MIN
      expect(r.etas.thread(root)!.basis.agents).toBeDefined()
    }
    // Then its turn ends and it sleeps until the report: its run is eight minutes of work, not the subagent's hours.
    r.row('a', 8, { type: 'turn-complete' })
    r.row('a', 8, { type: 'status', status: 'idle' })
    expect(samples(r).filter((key) => key.startsWith('calib'))).toEqual([])
    expect(r.db.prepare(`SELECT count(*) AS n FROM eta_percent`).get()).toEqual({ n: 0 })
    expect(kid.id).toBe('kid')
  })

  it('holds a thread percent through its wait behind a subagent and goes on from there when the report wakes it', () => {
    const r = rig()
    taught(r, 40)
    started(r, 'a')
    estimate(r, 'a', [10, 10, 10])
    bare(r, 'kid', 'a')
    r.clock.now = T0 + 5 * MIN
    const working = r.etas.thread(r.metas.get('a')!)!
    const before = percentOf(working.progress!, working.asOf, r.clock.now)
    // Its turn ends with steps left open and the subagent still out: its clock stands still, and so does its percent.
    r.row('a', 6, { type: 'turn-complete' })
    r.row('a', 6, { type: 'status', status: 'idle' })
    r.metas.set('a', { ...r.metas.get('a')!, status: 'idle' } as SessionMeta)
    const said: number[] = []
    let held: { at: number; percent: number } | null = null
    for (const minute of [7, 8, 9, 12, 13, 20]) {
      r.clock.now = T0 + minute * MIN
      const eta = r.etas.thread(r.metas.get('a')!)!
      expect(eta.progress!.rate).toBe(0)
      const percent = percentOf(eta.progress!, eta.asOf, r.clock.now)
      // While its time holds, so does its percent: nothing counts on through the wait.
      if (held && held.at === eta.at) expect(percent).toBe(held.percent)
      held = { at: eta.at, percent }
      said.push(percent)
    }
    // Never counted on between looks (rate 0): it moves only when the time is worked out again. Coming to rest moved
    // the time itself (what its list has left now follows the subagent, where it ran beside it), so the percent
    // may stand lower than it did at work: a told move, as the slipping rule has it.
    expect(before).toBeGreaterThan(0)
    // The report wakes it: the same run goes on, and its percent is no less than it stood at.
    rests(r, 'kid', 21)
    r.row('a', 21, { type: 'user-text', text: 'The subagent is done.' })
    r.row('a', 21, { type: 'status', status: 'running' })
    r.metas.set('a', { ...r.metas.get('a')!, status: 'running' } as SessionMeta)
    r.clock.now = T0 + 22 * MIN
    const woken = r.etas.thread(r.metas.get('a')!)!
    expect(woken.basis.agents).toBeUndefined()
    expect(percentOf(woken.progress!, woken.asOf, r.clock.now)).toBeGreaterThanOrEqual(said[said.length - 1])
  })

  it('leaves a batch thread history open while a subagent of it still works: its result is not in', () => {
    const r = rig({ landable: () => false })
    taught(r, 40)
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    estimate(r, 'a', [5, 5, 5])
    r.etas.tick()
    bare(r, 'kid', 'a')
    for (const id of ['1', '2', '3']) r.row('a', 4, { type: 'tool-call', callId: `done${id}`, name: 'TaskUpdate', input: { taskId: id, status: 'completed' } })
    r.row('a', 5, { type: 'turn-complete' })
    r.row('a', 5, { type: 'status', status: 'idle' })
    r.set('a', { status: 'idle' })
    // At rest with the subagent out it has a time, and no finish is written of it.
    expect(r.etas.eta(r.metas.get('a')!)!.basis.agents).toBeDefined()
    expect(r.etas.past(r.metas.get('a')!)?.finish).toBeUndefined()
    // The subagent's own turn ends with a build still running behind it: it watches, and that is still work.
    r.set('kid', { status: 'running' })
    r.row('kid', 8, { type: 'turn-complete' })
    r.set('kid', { status: 'watching' })
    r.row('kid', 8, { type: 'status', status: 'watching' })
    expect(r.etas.past(r.metas.get('a')!)?.finish).toBeUndefined()
    // Its watch ends twenty minutes on. No report wakes the thread above, so nothing but this writes its finish:
    // its result was in when its last subagent left its work.
    r.clock.now = T0 + 28 * MIN
    r.set('kid', { status: 'idle' })
    r.row('kid', 28, { type: 'status', status: 'idle' })
    expect(r.etas.past(r.metas.get('a')!)?.finish).toBe(T0 + 28 * MIN)
    // One that stops for his approval sends a report too, and will go on: no finish is written for the thread above.
    const other = rig()
    taught(other, 40)
    other.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    started(other, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    other.etas.tick()
    bare(other, 'kid', 'a')
    other.set('kid', { status: 'running' })
    for (const id of ['1', '2', '3']) other.row('a', 4, { type: 'tool-call', callId: `done${id}`, name: 'TaskUpdate', input: { taskId: id, status: 'completed' } })
    other.row('a', 5, { type: 'turn-complete' })
    other.row('a', 5, { type: 'status', status: 'idle' })
    other.set('a', { status: 'idle' })
    other.etas.eta(other.metas.get('a')!)
    other.set('kid', { status: 'waiting' })
    expect(other.etas.past(other.metas.get('a')!)?.finish).toBeUndefined()
    expect(r.etas.eta(r.metas.get('a')!)).toBeNull()
  })

  it('writes the finish of a thread behind a subagent at the end of the run its report began', () => {
    const r = rig({ landable: () => false })
    taught(r, 40)
    r.meta('m', { isMaster: true, threadType: 'chat', status: 'watching' } as Partial<SessionMeta>)
    started(r, 'a', { masterId: 'm' } as Partial<SessionMeta>)
    estimate(r, 'a', [5, 5, 5])
    r.etas.tick()
    bare(r, 'kid', 'a')
    for (const id of ['1', '2', '3']) r.row('a', 4, { type: 'tool-call', callId: `done${id}`, name: 'TaskUpdate', input: { taskId: id, status: 'completed' } })
    r.row('a', 5, { type: 'turn-complete' })
    r.row('a', 5, { type: 'status', status: 'idle' })
    r.set('a', { status: 'idle' })
    r.etas.eta(r.metas.get('a')!)
    // The subagent's turn ends, as the registry tells it: its meta first, while the thread above is still at rest,
    // and only then the report that wakes that thread. Its end sends a report, so no finish is written for it here:
    // the thread's own next turn is the end of its run.
    r.set('kid', { status: 'running' })
    r.row('kid', 9, { type: 'turn-complete' })
    r.set('kid', { status: 'idle' })
    r.row('kid', 9, { type: 'status', status: 'idle' })
    expect(r.etas.past(r.metas.get('a')!)?.finish).toBeUndefined()
    r.row('a', 9, { type: 'user-text', text: 'The subagent reports.' })
    r.row('a', 9, { type: 'status', status: 'running' })
    r.set('a', { status: 'running' })
    expect(r.etas.past(r.metas.get('a')!)).toBeNull()
    r.row('a', 12, { type: 'turn-complete' })
    r.row('a', 12, { type: 'status', status: 'idle' })
    r.set('a', { status: 'idle' })
    expect(r.etas.past(r.metas.get('a')!)?.finish).toBe(T0 + 12 * MIN)
  })

  it('reads a subagent again from its rows when it goes on after being let go, and teaches nothing twice', async () => {
    const r = rig()
    started(r, 'a')
    const kid = agent(r, 'kid', 'a')
    started(r, 'kid', kid)
    r.row('kid', 3, { type: 'tool-call', callId: 'd1', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } })
    // It asks him something and waits half an hour: long at rest, it is let go.
    r.row('kid', 4, { type: 'status', status: 'waiting' })
    r.metas.set('kid', { ...r.metas.get('kid')!, status: 'waiting' } as SessionMeta)
    r.clock.now = T0 + 34 * MIN
    r.etas.tick()
    expect(r.etas.workedOf('kid')).toBeNull()
    const taughtBefore = samples(r).length
    // He answers: its next row finds no track, and its rows are read again.
    r.metas.set('kid', { ...r.metas.get('kid')!, status: 'running' } as SessionMeta)
    r.row('kid', 35, { type: 'status', status: 'running' })
    await r.etas.ensure('kid')
    expect(r.etas.workedOf('kid')).not.toBeNull()
    // The step it finished before was taught when it ended: the read teaches it no second time.
    expect(samples(r).length).toBe(taughtBefore)
    expect(r.etas.eta(r.metas.get('kid')!)!.steps).toHaveLength(2)
  })

  it('counts through a subagent at rest behind its own subagents: the thread at the top still has a time', async () => {
    const r = rig()
    taught(r, 40, 'agent-explorer')
    r.meta('m', { isMaster: true, status: 'watching' } as Partial<SessionMeta>)
    r.meta('a', { masterId: 'm' } as Partial<SessionMeta>)
    r.row('a', 0, { type: 'user-text', text: 'x'.repeat(1_200) })
    r.row('a', 0, { type: 'status', status: 'running' })
    bare(r, 'boss', 'a', { agentType: 'orchestrator' } as Partial<SessionMeta>)
    const deep = bare(r, 'scout', 'boss', { agentType: 'explorer' } as Partial<SessionMeta>)
    // The orchestrator ends its turn to wait for its explorer, and so does the thread above it.
    rests(r, 'boss', 2)
    r.row('a', 3, { type: 'turn-complete' })
    r.row('a', 3, { type: 'status', status: 'idle' })
    r.set('a', { status: 'idle' })
    await flushed()
    const scout = r.etas.eta(deep)!
    expect(r.etas.eta(r.metas.get('boss')!)!.at).toBe(scout.at)
    expect(r.etas.eta(r.metas.get('a')!)!.at).toBe(scout.at)
    expect(r.etas.batch('m').finish?.at).toBe(scout.at)
    // The board row's lines: the one at work has its time; the one at rest behind it draws no line and has none.
    expect(Object.keys(r.etas.agentTimes(r.metas.get('a')!)!)).toEqual(['scout'])
  })

  it('never says a time in the past for a thread behind a subagent due any second', () => {
    const r = rig()
    taught(r, 3)
    r.meta('a')
    r.row('a', 0, { type: 'user-text', text: 'x'.repeat(1_200) })
    r.row('a', 0, { type: 'status', status: 'running' })
    bare(r, 'kid', 'a')
    r.row('a', 1, { type: 'turn-complete' })
    r.row('a', 1, { type: 'status', status: 'idle' })
    r.metas.set('a', { ...r.metas.get('a')!, status: 'idle' } as SessionMeta)
    for (const second of [70, 100, 130, 170, 200, 290]) {
      r.clock.now = T0 + second * 1_000
      const eta = r.etas.thread(r.metas.get('a')!)
      if (eta) expect(eta.at).toBeGreaterThan(r.clock.now)
    }
  })

  it("keeps subagents' samples in a window of their own: however many, a thread key keeps its history across a prune and a restart", () => {
    const db = new DatabaseSync(':memory:')
    const r = rig({}, db)
    const add = db.prepare(`INSERT INTO eta_samples (at, key, value) VALUES (?, ?, ?)`)
    db.exec('BEGIN')
    for (let i = 0; i < 50; i++) add.run(T0 + i, 'step/build/opus/default/opus-5-5', 9 * MIN)
    // Far more of the subagents' than one window holds, every one newer than the thread's.
    for (let i = 0; i < 20_500; i++) add.run(T0 + 1_000 + i, 'sub-step/build/opus/default/opus-5-5', 2 * MIN)
    db.exec('COMMIT')
    r.etas.prune()
    expect(db.prepare(`SELECT count(*) AS n FROM eta_samples WHERE key NOT LIKE 'sub-%'`).get()).toEqual({ n: 50 })
    expect(db.prepare(`SELECT count(*) AS n FROM eta_samples WHERE key LIKE 'sub-%'`).get()).toEqual({ n: 20_000 })
    const before = r.etas.model.get('step/build/opus/default/opus-5-5')?.n ?? 0
    const again = rig({}, db)
    expect((again.etas.model.get('step/build/opus/default/opus-5-5')?.n ?? 0) - before).toBeGreaterThan(40)
  })

  it('lets go of a subagent long at rest, and keeps one at work or at rest behind its own', () => {
    const r = rig()
    started(r, 'a')
    const kid = agent(r, 'kid', 'a')
    started(r, 'kid', kid)
    const boss = agent(r, 'boss', 'a')
    started(r, 'boss', boss)
    bare(r, 'scout', 'boss')
    rests(r, 'kid', 4)
    rests(r, 'boss', 4)
    r.clock.now = T0 + 9 * MIN
    r.etas.tick()
    expect(r.etas.workedOf('kid')).not.toBeNull()
    r.clock.now = T0 + 20 * MIN
    r.etas.tick()
    expect(r.etas.workedOf('kid')).toBeNull()
    expect(r.etas.workedOf('boss')).not.toBeNull()
    expect(r.etas.workedOf('scout')).not.toBeNull()
  })
})

describe('the last open task', () => {
  function closing(over: Partial<SessionMeta> = {}) {
    const r = rig()
    const meta = r.meta('closing', over)
    r.row(meta.id, 0, { type: 'user-text', text: 'Build this' })
    r.row(meta.id, 0, { type: 'status', status: 'running' })
    const list = (at: number, status: string, minutes = 2) => r.row(meta.id, at, {
      type: 'tool-call', name: 'update_plan', callId: String(at), input: { plan: [{ step: `Document (${minutes}m)`, status }] }
    })
    list(9, 'in_progress')
    r.clock.now = T0 + 10 * MIN
    const prev = r.etas.eta(meta)!
    list(10, 'completed')
    return { r, meta, prev, list }
  }

  it('holds the forecast and progress through 29 seconds, then recomputes, without calling the turn done', () => {
    const { r, meta, prev, list } = closing()
    const pct = percentOf(prev.progress!, prev.asOf, r.clock.now)
    list(10 + 29 / 60, 'completed')
    const eta = r.etas.eta(meta)!
    expect(eta.finishing).toBe(true)
    expect(r.etas.summaries([meta.id]).rows[0]).toMatchObject({
      phase: 'finishing', time: { finishing: true, at: eta.at, progress: eta.progress }
    })
    expect(eta.steps).toBeUndefined()
    expect(eta.at).toBe(prev.at)
    expect(percentOf(eta.progress!, eta.asOf, r.clock.now)).toBeGreaterThanOrEqual(pct)
    expect(percentOf(eta.progress!, eta.asOf, r.clock.now)).toBeLessThan(100)
    r.clock.now = T0 + 10.5 * MIN
    expect(r.etas.eta(meta)!.at).toBeGreaterThan(prev.at)
    r.row(meta.id, 11, { type: 'turn-complete' })
    r.row(meta.id, 11, { type: 'status', status: 'idle' })
    r.set(meta.id, { status: 'idle' })
    expect(r.etas.eta(r.metas.get(meta.id)!)).toBeNull()
  })

  it('lets a real wait supersede finishing and lets new work change the result', () => {
    const { r, meta, prev, list } = closing()
    r.gate.set(meta.id, 12)
    const waiting = r.etas.eta(meta)!
    expect(waiting.at).toBeGreaterThan(prev.at)
    expect(waiting.basis.waits?.[0].kind).toBe('gate-queue')
    expect(waiting.finishing).toBeUndefined()
    r.gate.clear()
    list(10.1, 'in_progress', 90)
    const open = r.etas.eta(meta)!
    expect(open.finishing).toBeUndefined()
    expect(open.step?.name).toBe('Document')
    expect(open.at).toBeGreaterThan(prev.at)
  })

  it('keeps the last Persistent task forecast briefly and then drops the unsupported time', () => {
    const { r, meta, prev } = closing({ provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'persistent' })
    expect(r.etas.eta(meta)).toMatchObject({ finishing: true, at: prev.at })
    r.clock.now += 30_000
    expect(r.etas.eta(meta)).toBeNull()
  })

  it('replaces an expired finish so its parent still waits', () => {
    const { r, meta, prev, list } = closing({ parentId: 'parent' })
    list(11, 'in_progress')
    list(20, 'completed')
    expect(prev.at).toBeLessThan(r.clock.now)
    const eta = r.etas.eta(meta)!
    expect(eta.at).toBe(r.clock.now + 30_000)
    expect(eta.asOf).toBeLessThanOrEqual(eta.at)
    const parent = r.meta('parent', { status: 'idle' })
    r.row(parent.id, 0, { type: 'user-text', text: 'Check' })
    expect(r.etas.eta(parent)!.at).toBeGreaterThanOrEqual(eta.at)
  })

  it('carries the same time on the batch row and on a subagent', async () => {
    const { r, meta, prev } = closing({ masterId: 'master' })
    r.meta('master', { isMaster: true })
    await flushed()
    r.clock.now += 1000 // expire the board's one-second cache
    expect(r.etas.eta(meta)).toMatchObject({ finishing: true, at: prev.at })
    const sub = closing({ parentId: 'parent' })
    expect(sub.r.etas.eta(sub.meta)).toMatchObject({ finishing: true, at: sub.prev.at })
    const parent = sub.r.meta('parent')
    expect(sub.r.etas.agentTimes(parent)?.[sub.meta.id]?.finishing).toBe(true)
  })
})

it('uses the batch engine finish, never a missing forecast, to score a whole batch', () => {
  const r = rig()
  r.meta('master', { isMaster: true })
  started(r, 'build', { masterId: 'master' })
  const finish = r.etas.board('master').batch.finish!
  expect(finish).toBeDefined()
  expect(r.etas.report()[0].accuracy?.find(x => x.scope === 'batches')).toBeUndefined()
  r.clock.now = finish.at + 10 * MIN
  r.etas.batchFinished('master', r.clock.now)
  r.etas.batchFinished('master', r.clock.now + MIN)
  expect(r.etas.report()[0].accuracy?.find(x => x.scope === 'batches')).toMatchObject({
    finishes: 1, marks: [], first: { miss: 10, withinTen: 1, onTime: 0 }
  })
})

it('records gaps, waits and a new host start without mistaking missing percentages for zero', async () => {
  const r = rig()
  const a = started(r, 'a')
  r.etas.eta(a)
  r.row('a', 3, { type: 'status', status: 'paused' })
  r.etas.thread({ ...a, status: 'paused' })
  const again = rig({}, r.db, T0 + 40 * MIN)
  again.stored.set('a', r.stored.get('a')!)
  const resumed = again.meta('a')
  again.gate.set('a', 5)
  await again.etas.ensure('a')
  again.row('a', 41, { type: 'status', status: 'running' })
  again.etas.thread(resumed)
  const rows = r.db.prepare('SELECT boot, shown, context FROM eta_observations ORDER BY id').all() as { boot: number; shown: number | null; context: string }[]
  expect(new Set(rows.map(x => x.boot))).toEqual(new Set([T0, T0 + 40 * MIN]))
  expect(rows.some(x => JSON.parse(x.context).status === 'paused' && x.shown === null)).toBe(true)
  expect(JSON.parse(rows.at(-1)!.context)).toMatchObject({ waits: [{ kind: 'gate-queue' }], phase: { kind: 'resume' } })
})

describe('activity summaries', () => {
  it('reads each live ID once, skips missing and archived rows and returns no detail or history', () => {
    const readRows = vi.fn(async () => [])
    const r = rig({ readRows, latestPost: () => ({ line: 'Running tests', at: T0 }) })
    started(r, 'a', { busySince: T0 })
    estimate(r, 'a', [40, 20, 10])
    r.meta('old', { archived: true })
    r.meta('idle', { status: 'done' })
    const eta = vi.spyOn(r.etas, 'eta')
    const result = r.etas.summaries(['a', 'gone', 'a', 'old', 'idle'])
    expect(result.rows).toHaveLength(2)
    expect(result.rows[0]).toMatchObject({ sessionId: 'a', run: T0, latestStep: 'Running tests', phase: 'thread', time: { step: { name: 'Build the estimator' }, progress: { rate: 1 } } })
    expect(result.rows[0].time).not.toHaveProperty('steps')
    expect(result.rows[0].time).not.toHaveProperty('basis')
    expect(result.rows[1].time).toBeNull()
    expect(eta).toHaveBeenCalledTimes(2)
    expect(readRows).not.toHaveBeenCalled()
  })

  it('uses the indexed run anchor and skips posts from the last run', () => {
    const summaryMeta = vi.fn((id: string) => ({ id, busySince: T0, status: 'done' }) as SessionMeta)
    const r = rig({ summaryMeta, latestPost: () => ({ line: 'Last run', at: T0 - 1 }) })
    const result = r.etas.summaries(['x', 'x'])
    expect(summaryMeta).toHaveBeenCalledTimes(1)
    expect(result.rows[0].run).toBe(T0)
    expect(result.rows[0].latestStep).toBeUndefined()
  })

  it('pairs batch progress with its finish, then clears both when a child blocks the batch', () => {
    const r = rig()
    started(r, 'm', { isMaster: true })
    estimate(r, 'm', [5, 5, 5])
    started(r, 'a', { masterId: 'm' })
    estimate(r, 'a', [40, 20, 10])
    const batch = r.etas.batch('m')
    expect(batch.progress).toBeDefined()
    const board = vi.spyOn(r.etas, 'board')
    const result = r.etas.summaries(['m', 'a'])
    expect(result.rows[0]).toMatchObject({ phase: 'batch', time: { at: batch.finish!.at, progress: batch.progress } })
    expect(result.rows[1].time?.step?.name).toBe('Build the estimator')
    r.meta('wait', { masterId: 'm', status: 'waiting' })
    r.clock.now += MIN
    expect(r.etas.summaries(['m']).rows[0]).toMatchObject({ phase: 'held', time: null, heldBy: { title: 'wait' } })
    expect(board).not.toHaveBeenCalled()
  })
})
