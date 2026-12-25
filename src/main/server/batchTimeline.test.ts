import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BatchTimelineSchema, fitLine, type BatchStep, type TimelineEntry } from '@shared/contract-batch'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { BatchTimeline, TIMELINE_ROWS_SQL, TimelineRows, hostBatchTimeline, mergePage, messageLine, rowEntry } from './batchTimeline'
import { openDb, Store } from './db'
import { summaryOrder } from './statusSummary'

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
function timeline(metas: SessionMeta[] = [meta('m', { isMaster: true })], awayKey?: (id: string) => string | undefined) {
  const byId = new Map(metas.map((m) => [m.id, m]))
  const t = hostBatchTimeline({ get: (id) => byId.get(id) ?? null, onMeta: () => () => {}, ...(awayKey ? { awayKey } : {}) }, store)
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
      { kind: 'limited', at: 30, sessionId: 'b', title: 'T b', text: 'Limit until 3 PM', work: false, fenceKnown: true },
      { kind: 'errored', at: 20, sessionId: 'a', title: 'T a', text: 'Crashed', work: false, fenceKnown: true },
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

  it("shows the flips of the master's own workspace, never another workspace's, and keeps its kind's from before workspaces had switches", async () => {
    const keys: Record<string, string> = { m: 'code:l_a', n: 'code:l_b' }
    const { t } = timeline([meta('m', { isMaster: true, createdAt: 10 }), meta('n', { isMaster: true, createdAt: 10 })], (id) => keys[id])
    now = 20
    t.away('code', true) // a flip an older build recorded, under the kind's name
    now = 30
    t.away('code:l_a', false)
    now = 40
    t.away('code:l_b', true)
    now = 50
    t.away('job:acme', true)
    expect((await t.page('m')).entries).toEqual([
      { kind: 'away', at: 30, on: false },
      { kind: 'away', at: 20, on: true }
    ])
    expect((await t.page('m')).away).toEqual({ since: 20, until: 30 })
    expect((await t.page('n')).entries).toEqual([
      { kind: 'away', at: 40, on: true },
      { kind: 'away', at: 20, on: true }
    ])
    // The repo linked to a job since: the master reads the job's flips from the next page on.
    keys.m = 'job:acme'
    expect((await t.page('m')).entries).toEqual([
      { kind: 'away', at: 50, on: true },
      { kind: 'away', at: 20, on: true }
    ])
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
describe("a board order's id in the timeline (R8-S2)", () => {
  const at = (event: AgentEvent, ts = 10) => rowEntry({ sessionId: 'm', seq: 4, ts, event })

  it('a message row that carries an order id gives it to its entry, however its words are clipped', () => {
    // End review and land of two threads: a line break before each, and longer than the entry's cap.
    const order = `End review and land these two threads, then tell me when both are merged and the batch can go on to its next step:\n- Offline writes (t1)\n- Sync log (t2)`
    const entry = at({ type: 'user-text', text: order, by: { kind: 'key', keyId: 'phone', owner: true }, orderId: 'o-7f3a' } as AgentEvent)
    expect(entry).toMatchObject({ kind: 'message', orderId: 'o-7f3a' })
    expect(entry?.text).toBe(messageLine(order))
    expect(entry?.text).not.toBe(order)
    // A message with no id (typed, or from an older host) has none.
    expect(at({ type: 'user-text', text: order, by: { kind: 'owner' } } as AgentEvent)).not.toHaveProperty('orderId')
  })
})

describe('Summarize in the timeline', () => {
  const at = (event: AgentEvent, ts = 10) => rowEntry({ sessionId: 'm', seq: 4, ts, event })

  it('a status row that stands for earlier ones carries its span; a plain one carries none', () => {
    expect(at({ type: 'status-update', line: 'Half built.', summary: { through: 9, count: 3 } })).toEqual({ kind: 'status', at: 10, text: 'Half built.', seq: 4, summary: { through: 9, count: 3 } })
    expect(at({ type: 'status-update', line: 'Half built.' })).toEqual({ kind: 'status', at: 10, text: 'Half built.', seq: 4 })
  })

  it("his press reaches the master as a message, and is no entry; words of his own, the same words with no id included, still are", () => {
    const order = summaryOrder('a1b2c3', [
      { at: 2, line: 'B.' },
      { at: 1, line: 'A.' }
    ])
    expect(at({ type: 'user-text', text: order, by: { kind: 'owner' } } as AgentEvent)).toBeNull()
    expect(at({ type: 'user-text', text: order, by: { kind: 'key', keyId: 'phone', owner: true } } as AgentEvent)).toBeNull()
    const typed = 'Summarize your status updates for me. Keep it to the search work.'
    expect(at({ type: 'user-text', text: typed, by: { kind: 'owner' } } as AgentEvent)).toEqual({ kind: 'message', at: 10, text: typed, seq: 4 })
    expect(at({ type: 'user-text', text: 'Summarize the search work in the PR.', by: { kind: 'owner' } } as AgentEvent)).toEqual({ kind: 'message', at: 10, text: 'Summarize the search work in the PR.', seq: 4 })
  })

  it("a page carries what Summarize archived when the host says, and nothing when it does not: the phone's answer parses", async () => {
    const { t, row } = timeline()
    row('m', { type: 'status-update', line: 'Outbox built.' }, 10)
    row('m', { type: 'status-update', line: 'Search built.' }, 20)
    row('m', { type: 'status-update', line: 'Both built; the gate runs.', summary: { through: 20, count: 2 } }, 30)
    now = 40
    const plain = await t.page('m')
    expect('summary' in plain).toBe(false)
    expect(BatchTimelineSchema.safeParse(plain).success).toBe(true)

    t.summaryOf = async (id) => (id === 'm' ? { through: 20, asking: { at: 35, until: 215 } } : { through: 0 })
    const page = BatchTimelineSchema.parse(await t.page('m'))
    expect(page.summary).toEqual({ through: 20, asking: { at: 35, until: 215 } })
    expect(page.entries.map((e) => e.summary ?? null)).toEqual([{ through: 20, count: 2 }, null, null])
    // An older page says it too: every page answers with the archive's edge.
    expect(BatchTimelineSchema.parse(await t.page('m', 30)).summary?.through).toBe(20)
  })

  it("the host's own mark (looked false) moves what is seen and keeps when he last looked; his look sets it to now", () => {
    const { t, row } = timeline()
    row('m', { type: 'status-update', line: 'Outbox built.' }, 500)
    row('m', { type: 'status-update', line: 'Search built.' }, 900)
    now = 1_000
    expect(t.markSeen('m', 100)).toEqual({ at: 100, lookedAt: 1_000 })
    now = 2_000
    expect(t.markSeen('m', 900, [], false)).toEqual({ at: 900, lookedAt: 1_000 })
    expect(t.seenOf('m')).toEqual({ at: 900, lookedAt: 1_000 })
    now = 3_000
    expect(t.markSeen('m', 900, [], true)).toEqual({ at: 900, lookedAt: 3_000 })
    now = 4_000
    expect(t.markSeen('m', 900)).toEqual({ at: 900, lookedAt: 4_000 })
  })

  it('the host mark on a master he never looked at keeps lookedAt as it was', () => {
    const { t, row } = timeline()
    row('m', { type: 'status-update', line: 'Outbox built.' }, 500)
    const before = t.seenOf('m').lookedAt
    now = 2_000
    expect(t.markSeen('m', 500, [], false)).toEqual({ at: 500, lookedAt: before })
  })
})

describe("a batch thread's failure in its master's news (A R3-S4)", () => {
  it("a Work thread's limit or failure reaches a code master as its state alone; a code thread's keeps its reason", () => {
    const master = meta('m', { isMaster: true })
    const work = meta('w', { masterId: 'm', status: 'running', scope: 'work', title: 'Budget' })
    const code = meta('c', { masterId: 'm', status: 'running', title: 'Parser' })
    const { t } = timeline([master, work, code])
    expect(t.news('m')).toBeNull()
    t.child(work)
    t.child(code)
    t.child({ ...work, status: 'idle', failure: { kind: 'quota', summary: 'purdue-landon@purdue.edu is out of usage' } } as unknown as SessionMeta)
    t.child({ ...code, status: 'error', failure: { kind: 'other', summary: 'the harness exited' } } as unknown as SessionMeta)
    const text = t.news('m')!.text
    expect(text).toContain('A thread kept to its job (w) stopped on a usage limit')
    expect(text).not.toContain('Budget')
    expect(text).not.toContain('purdue')
    expect(text).toContain('Parser failed, just now: the harness exited')
  })
})

describe("an old fact of a marked thread still here (A R6-S4)", () => {
  it('kept as outside the fence before the fence was kept, it reads as state alone: a mark never comes off', () => {
    const master = meta('m', { isMaster: true })
    const build = meta('b', { masterId: 'm', status: 'running', title: 'Build export', linkFrom: { host: 'h', workspaceId: 'w', by: 'thread' } })
    const { t } = timeline([master, build])
    expect(t.news('m')).toBeNull()
    t.said('m', { kind: 'thread-status', at: now, sessionId: 'b', title: 'Build export', text: 'Export built for Acme, invoice total 40k.', work: false })
    const text = t.news('m')!.text
    expect(text).not.toContain('40k')
    expect(text).toContain('A thread kept to its job (b) posted a status')
  })
})


describe('an old fact whose source is gone (A R7-S6)', () => {
  it('a false kept from its scope alone, before the fence was kept, reads as state once its source is deleted; one kept as its fence stands', () => {
    const master = meta('m', { isMaster: true })
    const { t } = timeline([master])
    expect(t.news('m')).toBeNull()
    // Written before the fence was kept: `work: false` from its code scope (a marked build's), no `fenceKnown`.
    t.said('m', { kind: 'thread-status', at: now, sessionId: 'gone-marked', title: 'Build export', text: 'Export built for Acme, invoice total 40k.', work: false })
    // Written under the fence: a plain code thread, since deleted.
    t.said('m', { kind: 'thread-status', at: now, sessionId: 'gone-plain', title: 'Parser', text: 'The parser is built.', work: false, fenceKnown: true })
    const text = t.news('m')!.text
    expect(text).not.toContain('40k')
    expect(text).toContain('A thread kept to its job (gone-marked) posted a status')
    expect(text).toContain('Parser said, just now: The parser is built.')
  })
})

describe('the name is a word too (A R9-S4)', () => {
  it("a marked build's title, made from its brief, reaches a code master's news as its id alone: its post, failure and landing; a plain code thread and a master inside the fence keep the title, and so does his timeline", async () => {
    const master = meta('m', { isMaster: true })
    const mark = { host: 'h', workspaceId: 'w', by: 'thread' as const }
    // Untitled, so the host titled it from its brief: the title carries the job's words, the body others.
    const build = meta('b', { masterId: 'm', status: 'running', title: 'Export Acme 40k invoice total', linkFrom: mark })
    const code = meta('c', { masterId: 'm', status: 'running', title: 'Parser' })
    const workMaster = meta('wm', { isMaster: true, scope: 'work' })
    const inside = meta('b2', { masterId: 'wm', status: 'running', title: 'Export Acme 40k invoice total', linkFrom: mark })
    const { t } = timeline([master, build, code, workMaster, inside])
    expect(t.news('m')).toBeNull()
    expect(t.news('wm')).toBeNull()
    for (const s of [build, code, inside]) t.child(s)
    t.said('m', { kind: 'thread-status', at: now, sessionId: 'b', title: build.title, text: 'invoice 99k is ready', work: true, fenceKnown: true })
    t.child({ ...build, status: 'error', failure: { kind: 'other', summary: 'invoice 99k refused' } } as unknown as SessionMeta)
    t.landed('m', 'b', build.title)
    t.said('m', { kind: 'thread-status', at: now, sessionId: 'c', title: 'Parser', text: 'The parser is built.', work: false, fenceKnown: true })
    t.landed('m', 'c', 'Parser')
    t.said('wm', { kind: 'thread-status', at: now, sessionId: 'b2', title: inside.title, text: 'invoice 99k is ready', work: true, fenceKnown: true })
    t.landed('wm', 'b2', inside.title)
    const text = t.news('m')!.text
    for (const word of ['Acme', '40k', '99k', 'invoice']) expect(text).not.toContain(word)
    expect(text).toContain('- A thread kept to its job (b) posted a status, just now')
    expect(text).toContain('- A thread kept to its job (b) failed, just now')
    expect(text).toContain('- A thread kept to its job (b) is done and merged, just now')
    expect(text).toContain('- Parser said, just now: The parser is built.')
    expect(text).toContain('- Parser is done and merged, just now')
    const within = t.news('wm')!.text
    expect(within).toContain('Export Acme 40k invoice total said, just now: invoice 99k is ready')
    expect(within).toContain('Export Acme 40k invoice total is done and merged')
    const page = await t.page('m')
    expect(page.entries.find((e) => e.kind === 'landed' && e.sessionId === 'b')?.title).toBe('Export Acme 40k invoice total')
  })
})

describe('TimelineRows', () => {
  /** The read it stands for, straight from the store each time. */
  const direct = (id: string, before: number, limit: number, since = 0) =>
    store.readRows(id, { afterSeq: 0, limit, newest: true, whereSql: `ts < ${before} AND ts >= ${since} AND (${TIMELINE_ROWS_SQL})` })
  const counted = () => {
    const reads: { afterSeq: number; throughSeq?: number; limit: number }[] = []
    const rows = new TimelineRows({ lastSeq: (id) => store.lastSeq(id), readRows: (id, opts) => (reads.push(opts), store.readRows(id, opts)) }, 2)
    return { rows, reads }
  }
  const append = (id: string, event: AgentEvent, at: number): void => {
    const saved = Date.now
    Date.now = () => at
    try {
      store.appendEvent(id, event)
    } finally {
      Date.now = saved
    }
  }
  const seqs = (rows: { seq: number }[]) => rows.map((r) => r.seq)

  it('answers as the direct read does, over times out of order, while rows are appended', async () => {
    const { rows } = counted()
    let seed = 7
    const rand = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31)
    const fill = (n: number, from: number) => {
      for (let i = 0; i < n; i++) {
        const at = from + i * 10 + Math.floor(rand() * 40) - 20
        const pick = rand()
        const event =
          pick < 0.2
            ? { type: 'status-update', line: `s${i}` }
            : pick < 0.3
              ? { type: 'user-text', text: `m${i}`, by: { kind: 'owner' } }
              : pick < 0.35
                ? { type: 'status-update', line: '' }
                : { type: 'assistant-text', text: `a${i}`, delta: false }
        append('m', event as AgentEvent, at)
      }
    }
    fill(600, 1_000)
    for (const [before, limit, since] of [
      [Number.MAX_SAFE_INTEGER, 50, 0],
      [3_000, 50, 0],
      [Number.MAX_SAFE_INTEGER, 1_000, 0],
      [4_000, 3, 2_000],
      [1_500, 50, 1_200]
    ])
      expect(seqs(await rows.read('m', before, limit, since))).toEqual(seqs(await direct('m', before, limit, since)))
    fill(200, 7_000)
    for (const [before, limit] of [[Number.MAX_SAFE_INTEGER, 50], [7_500, 20], [2_000, 1_000]])
      expect(seqs(await rows.read('m', before, limit))).toEqual(seqs(await direct('m', before, limit)))
  })

  it('reads only the rows appended since, and walks back only once', async () => {
    const { rows, reads } = counted()
    for (let i = 0; i < 300; i++) append('m', { type: 'status-update', line: `s${i}` } as AgentEvent, 1_000 + i)
    expect(await rows.read('m', Number.MAX_SAFE_INTEGER, 50)).toHaveLength(50)
    expect(reads).toHaveLength(1)
    reads.length = 0
    expect(await rows.read('m', Number.MAX_SAFE_INTEGER, 50)).toHaveLength(50)
    expect(reads).toEqual([])
    append('m', { type: 'status-update', line: 'new' } as AgentEvent, 2_000)
    const first = await rows.read('m', Number.MAX_SAFE_INTEGER, 50)
    expect(first[0].event).toMatchObject({ line: 'new' })
    expect(reads).toEqual([expect.objectContaining({ afterSeq: 300, throughSeq: 301, limit: -1 })])
    reads.length = 0
    // The whole log once, then never again.
    expect(await rows.read('m', Number.MAX_SAFE_INTEGER, 1_000)).toHaveLength(301)
    expect(await rows.read('m', 1_100, 1_000)).toHaveLength(100)
    expect(reads.map((r) => r.throughSeq)).toEqual([250])
  })

  it('reads a log that shrank again from its end, and holds no more masters than it may', async () => {
    const { rows, reads } = counted()
    for (const id of ['a', 'b', 'c']) append(id, { type: 'status-update', line: id } as AgentEvent, 1_000)
    for (const id of ['a', 'b', 'c']) await rows.read(id, Number.MAX_SAFE_INTEGER, 50)
    reads.length = 0
    // 'a' was let go for 'c'; 'c' is held.
    await rows.read('c', Number.MAX_SAFE_INTEGER, 50)
    expect(reads).toEqual([])
    await rows.read('a', Number.MAX_SAFE_INTEGER, 50)
    expect(reads).toHaveLength(1)
    store.deleteSessionTree('c')
    ;(store as unknown as { nextSeq: Map<string, number> }).nextSeq.delete('c')
    expect(await rows.read('c', Number.MAX_SAFE_INTEGER, 50)).toEqual([])
  })
})

it('the whole timeline read back names the workspace once, and says what the pages say', async () => {
  let asked = 0
  const { t } = timeline(undefined, () => (asked++, 'code:l_a'))
  for (let i = 0; i < 25; i++) store.addBatchFact('m', 10 + i, 'step', null, JSON.stringify({ kind: 'step', at: 10 + i, title: `s${i}` }))
  store.addBatchFact('', 20, 'away', null, JSON.stringify({ kind: 'away', at: 20, text: 'code:l_a', on: true }))
  const read = async (page: (before?: number) => Promise<{ entries: TimelineEntry[]; before: number | null }>): Promise<TimelineEntry[]> => {
    const out: TimelineEntry[] = []
    for (let before: number | undefined; ; ) {
      const p = await page(before)
      out.push(...p.entries)
      if (p.before === null) return out
      before = p.before
    }
  }
  const { lines } = t.reader('m')
  const whole = await read((before) => lines(before, 5))
  expect(asked).toBe(1)
  expect(whole).toHaveLength(26)
  expect(whole).toEqual(await read((before) => t.page('m', before, 5)))
})
