import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { Batches, type BatchesDeps } from '../batch'
import { GateQueue } from '../gateQueue'
import type { Landed } from '../mergeReview'
import { Etas } from './host'

/**
 * The expected times against the batch engine's own account of what is owed
 * (the design council's round 8): a real `Batches` holds the rules, the
 * holds and the landings, and an `Etas` is wired to it as index.ts wires
 * the two. Each case sets the engine's state the way the app does (a hold,
 * a landing, a sub-master's open batch) and reads the board's answer: the
 * finish may rest only on work the engine says is owed and the forecast can
 * see whole.
 */

const MIN = 60_000
/** Monday 2026-12-07, 9:00 AM Central. */
const T0 = Date.UTC(2026, 11, 7, 15, 0)

const meta = (id: string, patch: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, parentId: null, archived: false, createdAt: T0, status: 'idle', title: id, projectId: 'p1', threadType: 'implementation', model: 'claude-opus-5-5', provider: 'claude', ...patch }) as SessionMeta

function world(threads: SessionMeta[]) {
  const sessions = new Map(threads.map((s) => [s.id, s]))
  const settings = new Map<string, string>()
  const clock = { now: T0 }
  const metaListeners = new Set<(s: SessionMeta) => void>()
  const rowListeners = new Set<(row: EventRow) => void>()
  const seqs = new Map<string, number>()
  const turned = new Set<string>()
  /** The batches whose threads were listed, in order. */
  const listed: string[] = []
  const registry: BatchesDeps['registry'] = {
    lastActivityAt: () => clock.now,
    batchChildren: (masterId) => (listed.push(masterId), [...sessions.values()].filter((s) => !s.archived && !s.parentId && s.masterId === masterId)),
    get: (id) => sessions.get(id) ?? null,
    getProject: () => ({ id: 'p1', workspaceId: 'w1', name: 'p', mode: 'local', branch: 'master', cwd: '/repo', archived: false, createdAt: 1 }),
    append: () => undefined,
    hasCompletedTurn: (id) => turned.has(id),
    setArchived: async () => undefined,
    deliverAgentReport: () => undefined,
    markUnread: () => undefined,
    onMeta: (l) => {
      metaListeners.add(l)
      return () => metaListeners.delete(l)
    },
    onRemoved: () => () => {},
    setBatchMembership: () => undefined,
    batch: async (_action, ids) => ({ attempted: [...ids], succeeded: [...ids], failed: [] })
  }
  const store = {
    getSetting: (k: string) => settings.get(k) ?? null,
    setSetting: (k: string, v: string | null) => void (v === null ? settings.delete(k) : settings.set(k, v)),
    settingsWithPrefix: (p: string) => new Map([...settings].filter(([k]) => k.startsWith(p)))
  }
  const queue = new GateQueue()
  // The end never runs here: every case reads the forecast while work is still out.
  const engine = new Batches({
    registry,
    store,
    runGate: async (o) => ({ ok: true, log: '', ms: 1, exitCode: 0, step: o.step }) as never,
    queue,
    branchOf: async () => 'master',
    revParse: async () => 'c0ffee0000000000000000000000000000000000',
    merge: async () => ({ sha: 'abcdef1234567890', merged: true, pushed: true }),
    now: () => clock.now,
    pushEveryMs: 250
  } as unknown as BatchesDeps)
  // As index.ts wires them.
  const etas = new Etas({
    db: new DatabaseSync(':memory:'),
    meta: (id) => sessions.get(id) ?? null,
    children: (masterId) => registry.batchChildren(masterId),
    readRows: async () => [],
    // The times below were worked out by hand on the first build's guess for a gate: twelve minutes.
    stepDefaults: { gate: 12 * 60_000, release: 6 * 60_000, publish: 30 * 60_000, deploy: 6 * 60_000, shell: 5 * 60_000, land: 4 * 60_000 },
    onEvent: (l) => {
      rowListeners.add(l)
      return () => rowListeners.delete(l)
    },
    onMeta: (l) => {
      metaListeners.add(l)
      return () => metaListeners.delete(l)
    },
    done: (m) => engine.threadDone(m),
    steps: (masterId) => [...engine.stepsOf(masterId)],
    eachLanding: (masterId) => engine.eachLanding(masterId),
    landingLeft: (masterId) => engine.landingLeft(masterId),
    lands: (masterId, thread) => engine.owesChecks(masterId, thread),
    openMasters: () => engine.openMasters(),
    batchOpen: (id) => engine.batchOpen(id),
    subOpen: (m) => engine.subBatchOpen(m),
    mergeOwed: (masterId) => engine.mergeOwed(masterId),
    now: () => clock.now
  })
  etas.attach()
  const row = (sessionId: string, minute: number, event: Record<string, unknown>): void => {
    const seq = (seqs.get(sessionId) ?? 0) + 1
    seqs.set(sessionId, seq)
    for (const l of rowListeners) l({ sessionId, seq, ts: T0 + minute * MIN, event: event as AgentEvent })
  }
  const set = (id: string, patch: Partial<SessionMeta>): void => {
    const s = { ...sessions.get(id)!, ...patch }
    sessions.set(id, s)
    for (const l of metaListeners) l(s)
  }
  /** A thread at work on one task it says takes `minutes`. */
  const work = (id: string, minutes: number, minute = 0): void => {
    row(id, minute, { type: 'user-text', text: 'x'.repeat(1_200) })
    row(id, minute, { type: 'status', status: 'running' })
    row(id, minute, { type: 'tool-call', callId: `c${id}${minute}`, name: 'TaskCreate', input: { subject: `Do the work (${minutes}m)` } })
    row(id, minute, { type: 'tool-result', callId: `c${id}${minute}`, output: 'Task #1 created' })
    row(id, minute, { type: 'tool-call', callId: `u${id}${minute}`, name: 'TaskUpdate', input: { taskId: '1', status: 'in_progress' } })
    set(id, { status: 'running' })
  }
  /** Its turn ends with its tasks done: it has its result. */
  const rest = (id: string, minute: number, status: 'idle' | 'watching' = 'idle'): void => {
    row(id, minute, { type: 'tool-call', callId: `d${id}${minute}`, name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } })
    row(id, minute, { type: 'turn-complete' })
    row(id, minute, { type: 'status', status })
    turned.add(id)
    set(id, { status })
  }
  const landing = (id: string): Landed => ({ session: sessions.get(id)!, branch: `br-${id}`, target: 'master', sha: 'abc', subjects: [`${id}: did it`] })
  /** As index.ts `onLanded`: the turn is noted, then the engine records the landing. */
  const lands = (id: string): void => {
    etas.landed(id)
    engine.landed(landing(id))
  }
  const board = (masterId: string) => (etas.batch(masterId), etas.board(masterId))
  return { sessions, listed, clock, engine, etas, row, set, work, rest, lands, board, at: (minute: number) => void (clock.now = T0 + minute * MIN) }
}

describe('whether a batch is open, as a look asks it', () => {
  const two = () => {
    const w = world([meta('m', { isMaster: true, status: 'watching' }), meta('a', { masterId: 'm' }), meta('n', { isMaster: true, status: 'watching' }), meta('b', { masterId: 'n' })])
    for (const id of ['m', 'n']) w.engine.setRules(id, { steps: [{ id: 'gate', name: 'Tests', kind: 'gate' }] })
    w.work('a', 20)
    w.work('b', 20)
    return w
  }

  it("a look at one batch lists no other batch's threads", () => {
    const w = two()
    w.listed.length = 0
    expect(w.etas.batch('m').finish).toBeDefined()
    expect(w.listed.length).toBeGreaterThan(0)
    expect(w.listed.filter((id) => id !== 'm')).toEqual([])
  })

  it('a batch that ends or opens between two looks shows at the next one', () => {
    const w = two()
    const gate = () => w.etas.batch('m').coming.map((c) => c.id)
    expect(gate()).toEqual(['gate'])
    // Its thread has its result and its end has run: closed.
    w.rest('a', 5)
    const row = (w.engine as unknown as { rows: Map<string, { armed: boolean }> }).rows.get('m')!
    row.armed = false
    expect(w.engine.batchOpen('m')).toBe(false)
    expect(gate()).toEqual([])
    // A landing arms the end again: open, with its step to come.
    row.armed = true
    expect(w.engine.batchOpen('m')).toBe(true)
    expect(gate()).toEqual(['gate'])
  })
})

describe('the expected times against the engine (the design council, round 8)', () => {
  it('29: the batch above waits for a sub-master\'s batch as the engine does, and says its finish', () => {
    const w = world([meta('m', { isMaster: true, threadType: 'chat', status: 'watching' }), meta('s', { masterId: 'm', isMaster: true, title: 'The phone half' }), meta('c', { masterId: 's', title: 'Offline banner' })])
    w.work('s', 5)
    w.work('c', 20)
    // The engine's word: the sub-master is not done while its batch is open, whatever its own turn has left.
    expect(w.engine.subBatchOpen(w.sessions.get('s')!)).toBe(true)
    expect(w.engine.threadDone(w.sessions.get('s')!)).toBe(false)
    const below = w.board('s')
    const above = w.board('m')
    const child = below.threads.get('c')!.at
    expect(below.batch.finish!.at).toBeGreaterThanOrEqual(child)
    expect(above.threads.get('s')!.at).toBeGreaterThanOrEqual(below.batch.finish!.at)
    expect(above.batch.finish!.at).toBeGreaterThanOrEqual(below.batch.finish!.at)
    // The sub-master's own turn ends: it watches its batch (a master with a batch open never idles: sessions.ts).
    // Still not done, and timed by that batch alone.
    w.rest('s', 5, 'watching')
    w.at(5)
    expect(w.engine.threadDone(w.sessions.get('s')!)).toBe(false)
    expect(w.board('m').threads.get('s')!.at).toBe(w.board('s').batch.finish!.at)
    expect(w.board('m').batch.finish!.at).toBe(w.board('s').batch.finish!.at)
    // Its child stops for him: the sub-batch has no finish, so neither has the batch above, and it names the sub-master.
    w.row('c', 6, { type: 'status', status: 'waiting' })
    w.set('c', { status: 'waiting' })
    w.at(6)
    expect(w.board('s').batch.finish).toBeUndefined()
    const held = w.board('m').batch
    expect(held.finish).toBeUndefined()
    expect(held.heldBy).toMatchObject({ title: 'The phone half' })
  })

  it('30: a branch the engine holds for the end is merged after the last thread and before the end steps', () => {
    const w = world([meta('m', { isMaster: true, threadType: 'chat', status: 'watching' }), meta('a', { masterId: 'm', title: 'The first' }), meta('b', { masterId: 'm', title: 'The last child' })])
    w.engine.setRules('m', { land: 'all-at-once', steps: [{ id: 'land', name: 'Land', kind: 'land' }, { id: 'gate', name: 'Tests', kind: 'gate' }] })
    w.work('a', 5)
    w.work('b', 20)
    // The first thread's branch is held for the end, and its turn ends.
    expect(w.engine.hold(w.sessions.get('a')!, { cwd: '/repo', branch: 'br-a', target: 'master', push: true, subjects: ['a: one'], head: 'abc' } as never)).not.toBeNull()
    w.rest('a', 5)
    w.at(5)
    // The engine's word: one branch held for the end (the last child will hold another).
    expect(w.engine.mergeOwed('m')).toBe(1)
    const look = w.board('m')
    const due = look.threads.get('b')!.at
    const [merge, tests] = look.batch.coming
    expect(merge).toMatchObject({ id: 'land', stepKind: 'land', startAt: due })
    expect(merge.eta!.at).toBe(due + 4 * MIN)
    expect(tests).toMatchObject({ id: 'gate', startAt: merge.eta!.at })
    expect(tests.eta!.at).toBe(due + 16 * MIN)
    expect(look.batch.finish!.at).toBe(due + 16 * MIN)
  })

  it('31: a thread that landed and is sent back owes the checks the engine will run again; a landing from saved history leaves the finish open', () => {
    const w = world([meta('m', { isMaster: true, threadType: 'chat', status: 'watching' }), meta('a', { masterId: 'm', title: 'Sync engine' })])
    w.engine.setRules('m', { land: 'as-they-finish', steps: [{ id: 'land', name: 'Land', kind: 'land' }, { id: 'phone', name: 'Phone tests', kind: 'shell', run: 'true', when: 'each-landing' }] })
    w.work('a', 20)
    const owed = () => w.board('m').batch.coming.find((c) => c.id === 'landing:phone')
    // Not landed yet (the engine's count is none): the run after its landing is owed, and in the finish.
    expect(w.engine.owesChecks('m', w.sessions.get('a')!)).toBe(0)
    expect(owed()).toMatchObject({ landing: { after: 'Sync engine' } })
    // It lands and its turn ends. The engine says it has landed; the run of that landing is the engine's own.
    w.at(10)
    w.lands('a')
    w.rest('a', 10)
    expect(w.engine.owesChecks('m', w.sessions.get('a')!)).toBeGreaterThan(0)
    // He sends it back: a second pass, due to land again. The engine runs the check after every landing.
    w.work('a', 20, 12)
    w.at(12)
    const second = w.board('m')
    const row = second.batch.coming.find((c) => c.id === 'landing:phone')!
    expect(row).toMatchObject({ landing: { after: 'Sync engine' } })
    // After its merge (and after the first landing's own run, if that is still on the line).
    expect(row.startAt!).toBeGreaterThanOrEqual(second.threads.get('a')!.at)
    expect(second.batch.finish!.at).toBe(row.eta!.at)
    expect(second.batch.finish!.at).toBeGreaterThan(second.threads.get('a')!.at)
    // Saved history: a host that kept no turn for the landing (a build before this one) and finds the thread at
    // work. Whether the checks are owed is not known: listed with no time, and no finish.
    const old = world([meta('m', { isMaster: true, threadType: 'chat', status: 'watching' }), meta('a', { masterId: 'm', title: 'Sync engine' })])
    old.engine.setRules('m', { land: 'as-they-finish', steps: [{ id: 'land', name: 'Land', kind: 'land' }, { id: 'phone', name: 'Phone tests', kind: 'shell', run: 'true', when: 'each-landing' }] })
    old.work('a', 20)
    old.engine.landed({ session: old.sessions.get('a')!, branch: 'br-a', target: 'master', sha: 'abc', subjects: ['a: one'] })
    old.at(2)
    const unsure = old.board('m').batch
    expect(unsure.finish).toBeUndefined()
    expect(unsure.coming.find((c) => c.id === 'landing:phone')).toMatchObject({ landing: {} })
    expect(unsure.coming.find((c) => c.id === 'landing:phone')!.eta).toBeUndefined()
    expect(unsure.heldBy).toMatchObject({ why: 'no-time' })
  })
})
