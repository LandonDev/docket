import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fitLine, type BatchStep, type TimelineEntry } from '@shared/contract-batch'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { BatchTimeline, hostBatchTimeline, mergePage, messageLine } from './batchTimeline'
import { openDb, Store } from './db'

let db: ReturnType<typeof openDb>
let store: Store
let now = 1_000
beforeEach(() => {
  db = openDb(':memory:')
  store = new Store(db)
  now = 1_000
})
afterEach(() => db.close())

const meta = (id: string, patch: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, parentId: null, archived: false, createdAt: 1, status: 'idle', title: `T ${id}`, projectId: 'p1', threadType: 'implementation', ...patch }) as SessionMeta

/** The timeline over the real store, its rows written straight into the master's log at the clock's time. */
function timeline(metas: SessionMeta[] = [meta('m', { isMaster: true })]) {
  const byId = new Map(metas.map((m) => [m.id, m]))
  const t = hostBatchTimeline({ get: (id) => byId.get(id) ?? null, onMeta: () => () => {} }, store)
  ;(t as unknown as { now: () => number }).now = () => now
  const row = (sessionId: string, event: AgentEvent, at = now): void => {
    const saved = Date.now
    Date.now = () => at
    try {
      store.appendEvent(sessionId, event)
    } finally {
      Date.now = saved
    }
  }
  return { t, row, byId }
}

const step = (patch: Partial<BatchStep>): BatchStep => ({ id: 'gate', name: 'Gate', kind: 'gate', status: 'running', detail: '', at: now, log: [], ...patch })

describe('mergePage', () => {
  const e = (at: number): TimelineEntry => ({ kind: 'status', at, text: String(at) })
  it('answers everything, newest first, with no next page when no source filled its limit', () => {
    expect(mergePage([e(1), e(3), e(2)], 5)).toEqual({ entries: [e(3), e(2), e(1)], before: null })
  })
  it('stops above the oldest time a full source read, and reads on from it', () => {
    // rows read 3 (full) down to 20; facts older than 20 wait for the next page
    expect(mergePage([e(40), e(30), e(20), e(35), e(10)], 3, [20])).toEqual({ entries: [e(40), e(35), e(30)], before: 21 })
  })
  it('never splits one millisecond across pages', () => {
    expect(mergePage([e(5), e(4), e(4), e(3)], 2)).toEqual({ entries: [e(5)], before: 5 })
    // More than a page in one millisecond: the caller reads it whole.
    expect(mergePage([e(4), e(4)], 1)).toEqual({ entries: [], before: 4, overflow: 4 })
  })
})

describe('messageLine', () => {
  it('keeps one line of 120 characters', () => {
    expect(messageLine('Status?\n\nAnd ETA')).toBe('Status? And ETA')
    const long = messageLine('x'.repeat(300))
    expect(long).toHaveLength(120)
    expect(long.endsWith('…')).toBe(true)
  })
})

describe("a master's timeline", () => {
  it('holds its status updates and his messages, never a thread\'s message or other rows, newest first', async () => {
    const { t, row } = timeline()
    row('m', { type: 'user-text', text: 'Build the board', by: { kind: 'owner' } } as AgentEvent, 10)
    row('m', { type: 'user-text', text: 'A report', by: { kind: 'thread', sessionId: 'a' } } as AgentEvent, 11)
    row('m', { type: 'status-update', line: 'Two building.' }, 12)
    row('m', { type: 'assistant-text', text: 'ok', delta: false, msgId: 'x', blockIndex: 0 } as AgentEvent, 13)
    row('m', { type: 'user-text', text: 'Status?', by: { kind: 'key', keyId: 'phone', owner: true } } as AgentEvent, 14)
    expect((await t.page('m')).entries).toEqual([
      // His message, and a status, carry their row's seq: the chat scrolls to it.
      { kind: 'message', at: 14, text: 'Status?', seq: 5 },
      { kind: 'status', at: 12, text: 'Two building.', seq: 3 },
      { kind: 'message', at: 10, text: 'Build the board', seq: 1 }
    ])
  })

  it('records a child started once, its error, its limit, a landing and the steps but the land step', async () => {
    const { t } = timeline()
    t.child(meta('a', { masterId: 'm', createdAt: 5, status: 'running' }))
    t.child(meta('a', { masterId: 'm', createdAt: 5, status: 'running' }))
    now = 20
    t.child(meta('a', { masterId: 'm', createdAt: 5, status: 'error', failure: { kind: 'harness_crashed', account: null, summary: 'Crashed', cause: '' } }))
    now = 30
    t.child(meta('b', { masterId: 'm', createdAt: 6, status: 'running' }))
    t.child(meta('b', { masterId: 'm', createdAt: 6, status: 'idle', failure: { kind: 'rate_limited', account: null, summary: 'Limit until 3 PM', cause: '' } }))
    now = 40
    t.landed('m', 'b', 'T b')
    t.step('m', step({ id: 'land', kind: 'land', name: 'Land', at: 41 }))
    t.step('m', step({ at: 42 }))
    t.step('m', step({ status: 'failed', detail: 'vitest', at: 43 }))
    // A new instance (a restart) does not start a known child again.
    const again = new BatchTimeline({ store, meta: () => null, readMasterRows: async () => [] })
    again.child(meta('a', { masterId: 'm', createdAt: 5, status: 'running' }))
    now = 50
    expect((await t.page('m')).entries).toEqual([
      { kind: 'step', at: 43, stepId: 'gate', title: 'Gate', stepStatus: 'failed', text: 'vitest' },
      { kind: 'step', at: 42, stepId: 'gate', title: 'Gate', stepStatus: 'running' },
      { kind: 'landed', at: 40, sessionId: 'b', title: 'T b' },
      { kind: 'limited', at: 30, sessionId: 'b', title: 'T b', text: 'Limit until 3 PM' },
      { kind: 'errored', at: 20, sessionId: 'a', title: 'T a', text: 'Crashed' },
      { kind: 'started', at: 6, sessionId: 'b', title: 'T b' },
      { kind: 'started', at: 5, sessionId: 'a', title: 'T a' }
    ])
  })

  it("shows Away for the master's own kind only, and nothing from before the master", async () => {
    const { t } = timeline([meta('m', { isMaster: true, createdAt: 100 })])
    now = 50
    t.away('code', true)
    now = 150
    t.away('work', true)
    now = 160
    t.away('code', false)
    expect((await t.page('m')).entries).toEqual([{ kind: 'away', at: 160, on: false }])
  })

  it("answers his newest stretch away for the master's kind: since he left, until he came back", async () => {
    const { t } = timeline([meta('m', { isMaster: true, createdAt: 100 })])
    expect((await t.page('m')).away).toBeNull()
    // He left before the master existed: the stretch still starts when he left.
    now = 50
    t.away('code', true)
    now = 150
    t.away('work', true)
    expect((await t.page('m')).away).toEqual({ since: 50, until: null })
    now = 160
    t.away('code', false)
    expect((await t.page('m')).away).toEqual({ since: 50, until: 160 })
    now = 200
    t.away('code', true)
    expect((await t.page('m', 180)).away).toEqual({ since: 200, until: null })
    // A Work master reads the Work switch's stretch.
    const work = timeline([meta('w', { isMaster: true, scope: 'work' })])
    expect((await work.t.page('w')).away).toEqual({ since: 150, until: null })
  })

  it('records an expected time that moved, a thread own or the batch own, as instants and a cause', async () => {
    const { t } = timeline()
    now = 60
    t.eta('m', { at: 60, sessionId: 'a', title: 'T a', eta: 9_000, was: 4_000, why: 'gate-failed' })
    now = 70
    t.eta('m', { at: 70, eta: 12_000, was: 9_500, why: 'other' })
    expect((await t.page('m')).entries).toEqual([
      { kind: 'eta', at: 70, eta: 12_000, was: 9_500, why: 'other' },
      { kind: 'eta', at: 60, sessionId: 'a', title: 'T a', eta: 9_000, was: 4_000, why: 'gate-failed' }
    ])
  })

  it('pages back through both sources without a gap or a repeat', async () => {
    const { t, row } = timeline()
    for (let i = 1; i <= 7; i++) {
      row('m', { type: 'status-update', line: `s${i}` }, i * 10)
      now = i * 10 + 5
      t.landed('m', `c${i}`, `C${i}`)
    }
    const seen: number[] = []
    let before: number | undefined
    for (let guard = 0; guard < 20; guard++) {
      const page = await t.page('m', before, 3)
      seen.push(...page.entries.map((e) => e.at))
      if (page.before === null) break
      before = page.before
    }
    expect(seen).toEqual([75, 70, 65, 60, 55, 50, 45, 40, 35, 30, 25, 20, 15, 10])
  })

  it('a page of one still loses nothing: a step begun and failed in one millisecond, and another kind\'s Away', async () => {
    const { t } = timeline()
    now = 10
    t.landed('m', 'c', 'C')
    now = 20
    t.away('work', true)
    t.away('work', false)
    t.step('m', step({ at: 30 }))
    t.step('m', step({ status: 'failed', at: 30 }))
    t.step('m', step({ id: 'release', kind: 'release', name: 'Release', status: 'skipped', startedAt: 30, at: 31 }))
    t.step('m', step({ id: 'deploy', kind: 'deploy', name: 'Deploy', status: 'skipped', at: 31 }))
    now = 40
    const seen: string[] = []
    let before: number | undefined
    for (let guard = 0; guard < 20; guard++) {
      const page = await t.page('m', before, 1)
      seen.push(...page.entries.map((e) => `${e.at} ${e.kind} ${e.stepStatus ?? ''}`.trim()))
      if (page.before === null) break
      before = page.before
    }
    expect(seen.sort()).toEqual(['10 landed', '30 step failed', '30 step running', '31 step skipped'])
  })

  it('a cleared status is no line in the timeline, and never uses up a page', async () => {
    const { t, row } = timeline()
    row('m', { type: 'status-update', line: 'Building.' }, 10)
    row('m', { type: 'status-update', line: '' }, 20)
    expect((await t.page('m')).entries).toEqual([{ kind: 'status', at: 10, text: 'Building.', seq: 1 }])
    expect((await t.page('m', undefined, 1)).entries).toEqual([{ kind: 'status', at: 10, text: 'Building.', seq: 1 }])
  })

  it('keeps a fact to one line of 140 characters, cut at a word', async () => {
    const { t } = timeline()
    now = 10
    t.child(meta('a', { masterId: 'm', createdAt: 5, status: 'running' }))
    t.child(meta('a', { masterId: 'm', createdAt: 5, status: 'error', failure: { kind: 'harness_crashed', account: null, summary: `The harness died\n${'word '.repeat(40)}`, cause: '' } }))
    const errored = (await t.page('m')).entries.find((e) => e.kind === 'errored')!
    expect(errored.text!.includes('\n')).toBe(false)
    expect(errored.text!.length).toBeLessThanOrEqual(140)
    expect(errored.text!.endsWith('word…')).toBe(true)
  })
})

describe('an adopted thread', () => {
  it('older than its master starts in the timeline when first seen in the batch', async () => {
    const { t } = timeline([meta('m', { isMaster: true, createdAt: 100 })])
    now = 150
    t.child(meta('old', { masterId: 'm', createdAt: 20 }))
    expect((await t.page('m')).entries).toEqual([{ kind: 'started', at: 150, sessionId: 'old', title: 'T old' }])
  })
})

describe('fitLine', () => {
  it('is one line, and a long one is cut at a word with an ellipsis', () => {
    expect(fitLine('Two  building,\nthe gate next.', 140)).toBe('Two building, the gate next.')
    expect(fitLine('alpha beta gamma delta', 12)).toBe('alpha beta…')
    expect(fitLine('x'.repeat(20), 10)).toBe(`${'x'.repeat(9)}…`)
    expect(fitLine(`${'x'.repeat(8)}😀tail`, 10)).toBe(`${'x'.repeat(8)}…`)
  })
})