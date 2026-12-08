import { describe, expect, it } from 'vitest'
import type { EventRow, SessionMeta, UserTextBy } from '@shared/events'
import {
  isSummaryOrder,
  StatusSummaries,
  SUMMARY_ASK_LEAD,
  SUMMARY_LINES_MAX,
  SUMMARY_QUIET_MS,
  SUMMARY_WAIT_MS,
  summaryOrder,
  type StatusSummaryDeps
} from './statusSummary'

/**
 * Summarize's host class over fakes: a settings Map, a clock, the master's statuses as a list, the newest summary's
 * edge as the rows would answer it, and the order and seen marks it sends out.
 */

const OWNER: UserTextBy = { kind: 'owner' }
const PHONE: UserTextBy = { kind: 'key', keyId: 'phone', owner: true }

const meta = (patch: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id: 'm', parentId: null, archived: false, createdAt: 1, status: 'idle', isMaster: true, title: 'M', projectId: 'p1', threadType: 'chat', ...patch }) as SessionMeta

type Status = { at: number; line: string }

function harness(over: { settings?: Map<string, string>; statuses?: Status[]; last?: number } = {}) {
  const settings = over.settings ?? new Map<string, string>()
  const h = {
    settings,
    now: 100_000,
    master: meta() as SessionMeta | null,
    paused: false,
    /** the master's statuses, any order: `statuses` answers those later than `after`, newest first */
    statuses: over.statuses ?? ([] as Status[]),
    /** when set, `statuses` answers exactly this, in this order */
    raw: null as Status[] | null,
    /** run inside the statuses read, before it answers */
    during: null as (() => void) | null,
    reads: [] as { masterId: string; after: number; limit: number }[],
    /** what the newest summary row covers up to, as the rows answer it */
    last: over.last ?? 0,
    lastThrows: false,
    lastReads: 0,
    /** held lastSummary reads: each resolves only when let go */
    lastHold: false,
    lastHeld: [] as (() => void)[],
    sent: [] as { masterId: string; text: string; by: UserTextBy }[],
    seen: [] as { masterId: string; at: number }[],
    sendThrows: null as Error | null,
    /** flush and markSeen calls, in order */
    calls: [] as string[],
    flushThrows: false,
    seenThrows: false,
    /** held reads: a read resolves only when let go */
    hold: false,
    held: [] as (() => void)[],
    zone: 'America/Chicago' as string | undefined
  }
  const deps: StatusSummaryDeps = {
    store: {
      getSetting: (key) => settings.get(key) ?? null,
      setSetting: (key, value) => {
        if (value === null) settings.delete(key)
        else settings.set(key, value)
      }
    },
    meta: (id) => (id === 'm' ? h.master : null),
    paused: () => h.paused,
    statuses: (masterId, after, limit) => {
      h.reads.push({ masterId, after, limit })
      const answer = () => {
        h.during?.()
        if (h.raw) return h.raw
        return h.statuses
          .filter((s) => s.at > after)
          .sort((a, b) => b.at - a.at)
          .slice(0, limit)
      }
      if (!h.hold) return Promise.resolve(answer())
      return new Promise((resolve) => h.held.push(() => resolve(answer())))
    },
    lastSummary: () => {
      h.lastReads++
      const answer = () => (h.lastThrows ? Promise.reject(new Error('the disk is busy')) : Promise.resolve(h.last))
      if (!h.lastHold) return answer()
      return new Promise((resolve, reject) => h.lastHeld.push(() => void answer().then(resolve, reject)))
    },
    send: (masterId, text, by) => {
      if (h.sendThrows) throw h.sendThrows
      h.sent.push({ masterId, text, by })
    },
    markSeen: (masterId, at) => {
      h.calls.push('markSeen')
      if (h.seenThrows) throw new Error('the store is closed')
      h.seen.push({ masterId, at })
    },
    flush: () => {
      h.calls.push('flush')
      if (h.flushThrows) throw new Error('the disk is full')
    },
    zone: () => h.zone,
    now: () => h.now
  }
  const summaries = new StatusSummaries(deps)
  /** A row of the master's log, as the registry hands it out. */
  const row = (event: EventRow['event'], ts = h.now, sessionId = 'm'): EventRow => ({ sessionId, seq: 1, ts, event })
  /** The summary landing: the master's status row carrying the span it claimed. */
  const land = (span: { through: number; count: number }, line = 'All of it in one line.', ts = h.now, on = summaries) => on.row(row({ type: 'status-update', line, summary: span }, ts))
  /** The id the newest order names. */
  const orderId = (): string => /\(order ([0-9a-z]{6})\)/.exec(h.sent.at(-1)!.text)![1]
  return { h, deps, summaries, row, land, orderId }
}

const three = (): Status[] => [
  { at: 1_000, line: 'Started the outbox.' },
  { at: 2_000, line: 'Outbox built; search next.' },
  { at: 3_000, line: 'Search built; the gate runs.' }
]

describe('the span', () => {
  it('runs through the newest status at the press and counts what it covers; blank lines are not counted', async () => {
    const { h, summaries, orderId } = harness({ statuses: [...three(), { at: 2_500, line: '   ' }, { at: 2_600, line: '' }] })
    expect(await summaries.ask('m', OWNER)).toEqual({ through: 0, asking: { at: 100_000, until: 100_000 + SUMMARY_WAIT_MS } })
    expect(summaries.claim('m', orderId())).toEqual({ through: 3_000, count: 3 })
    expect(h.reads).toEqual([{ masterId: 'm', after: 0, limit: SUMMARY_LINES_MAX + 1 }])
  })

  it('runs through the latest status read, whatever order the rows came in', async () => {
    const { h, summaries, orderId } = harness()
    h.raw = [
      { at: 2_000, line: 'B.' },
      { at: 3_000, line: 'C.' },
      { at: 1_000, line: 'A.' }
    ]
    await summaries.ask('m', OWNER)
    expect(summaries.claim('m', orderId())).toEqual({ through: 3_000, count: 3 })
  })

  it('leaves out a status posted after the press: it is later than `through`', async () => {
    const { h, summaries, land, orderId } = harness({ statuses: three() })
    await summaries.ask('m', OWNER)
    // The master posts once more while it writes, then the summary.
    h.statuses.push({ at: 3_500, line: 'The gate passed.' })
    h.now += 10_000
    const span = summaries.claim('m', orderId())!
    expect(span).toEqual({ through: 3_000, count: 3 })
    land(span)
    expect((await summaries.state('m')).through).toBe(3_000)
  })

  it('does not cover again what a summary landing during the read covered', async () => {
    const { h, summaries, land, orderId } = harness({ statuses: [...three(), { at: 4_000, line: 'Gate passed.' }, { at: 5_000, line: 'Landed.' }] })
    // A summary of an earlier order lands while the press reads the updates.
    h.during = () => {
      h.during = null
      land({ through: 3_000, count: 3 }, 'Half built.', 3_500)
    }
    await summaries.ask('m', OWNER)
    expect(summaries.claim('m', orderId())).toEqual({ through: 5_000, count: 2 })
    const listed = h.sent[0].text.split('\n').filter((l) => l.startsWith('- ') && !l.startsWith('- ('))
    expect(listed.map((l) => l.split(': ').at(-1))).toEqual(['Gate passed.', 'Landed.'])
    expect((await summaries.state('m')).through).toBe(3_000)
  })

  // BUG (reported, not fixed): `more` is `read.length > statuses.length`, and `read` still holds the updates the
  // summary that landed during the read covered, so the order says older ones are left out and that his summary
  // stands for them too, when another summary already does. Drop `.fails` once `more` counts only `s.at > edge`.
  it('says nothing of older ones when what it left out is what a summary landing during the read covered', async () => {
    const { h, summaries, land } = harness({ statuses: [...three(), { at: 4_000, line: 'Gate passed.' }, { at: 5_000, line: 'Landed.' }] })
    h.during = () => {
      h.during = null
      land({ through: 3_000, count: 3 }, 'Half built.', 3_500)
    }
    await summaries.ask('m', OWNER)
    expect(h.sent[0].text).not.toContain('not listed')
  })

  it('a summary landing during the read that leaves fewer than two refuses the press', async () => {
    const { h, summaries, land } = harness({ statuses: three() })
    h.during = () => land({ through: 2_000, count: 2 }, 'Half built.', 2_500)
    await expect(summaries.ask('m', OWNER)).rejects.toThrow(/not yet two updates/)
    expect(h.sent).toEqual([])
    expect((await summaries.state('m')).asking).toBeUndefined()
  })
})

describe('a press refused', () => {
  const cases: [string, (h: ReturnType<typeof harness>['h']) => void, RegExp][] = [
    ['fewer than two updates', (h) => (h.statuses = [{ at: 1_000, line: 'One.' }]), /not yet two updates/],
    ['one update and a blank one', (h) => (h.statuses = [{ at: 1_000, line: 'One.' }, { at: 2_000, line: ' ' }]), /not yet two updates/],
    ['the master waits on a question', (h) => (h.master = meta({ status: 'waiting' })), /waiting on a question/],
    ['the master is paused', (h) => (h.master = meta({ status: 'paused' })), /paused/],
    ['its tree is paused', (h) => (h.paused = true), /paused/],
    ['the master is stopped', (h) => (h.master = meta({ status: 'stopped' })), /not running/],
    ['the master errored', (h) => (h.master = meta({ status: 'error' })), /not running/],
    ['the master is archived', (h) => (h.master = meta({ archived: true })), /archived/],
    ['not a master', (h) => (h.master = meta({ isMaster: false })), /Only a master/],
    ['a sub-master', (h) => (h.master = meta({ parentId: 'p' })), /Only a master/],
    ['no such thread', (h) => (h.master = null), /Only a master/]
  ]
  for (const [name, set, words] of cases) {
    it(`${name}: in plain words, and nothing is kept or sent`, async () => {
      const { h, summaries } = harness({ statuses: three() })
      set(h)
      await expect(summaries.ask('m', OWNER)).rejects.toThrow(words)
      expect(await summaries.state('m')).toEqual({ through: 0 })
      expect(h.sent).toEqual([])
      expect(h.settings.size).toBe(0)
    })
  }

  it('the master stopping while the updates are read refuses too', async () => {
    const { h, summaries } = harness({ statuses: three() })
    h.hold = true
    const asking = summaries.ask('m', OWNER)
    await new Promise((r) => setTimeout(r, 0))
    h.master = meta({ status: 'error' })
    h.held.forEach((go) => go())
    await expect(asking).rejects.toThrow(/not running/)
    expect(await summaries.state('m')).toEqual({ through: 0 })
    expect(h.sent).toEqual([])
  })
})

describe('the order', () => {
  it('is one message with its id; it names post_status and the id as summary, and lists the updates oldest first', async () => {
    const { h, summaries, orderId } = harness({ statuses: three() })
    await summaries.ask('m', PHONE)
    expect(h.sent).toHaveLength(1)
    const { masterId, text, by } = h.sent[0]
    expect(masterId).toBe('m')
    expect(by).toEqual(PHONE)
    const id = orderId()
    expect(text.split('\n')[0].startsWith(`${SUMMARY_ASK_LEAD} (order ${id}).`)).toBe(true)
    expect(isSummaryOrder(text)).toBe(true)
    expect(text).toContain('post_status')
    expect(text).toContain(`summary: "${id}"`)
    expect(text).not.toContain('not listed')
    const listed = text.split('\n').filter((l) => l.startsWith('- '))
    expect(listed.map((l) => l.split(': ').slice(1).join(': '))).toEqual(['Started the outbox.', 'Outbox built; search next.', 'Search built; the gate runs.'])
  })

  it('a new id for each order', async () => {
    const { h, summaries, orderId } = harness({ statuses: three() })
    await summaries.ask('m', OWNER)
    const first = orderId()
    h.now += SUMMARY_WAIT_MS + 1
    await summaries.ask('m', OWNER)
    expect(orderId()).not.toBe(first)
  })

  it(`lists the newest ${SUMMARY_LINES_MAX}, says older ones are left out only when there were more, and counts what it lists`, async () => {
    const many = Array.from({ length: SUMMARY_LINES_MAX + 5 }, (_, i) => ({ at: 1_000 + i * 1_000, line: `Update ${i + 1}.` }))
    const { h, summaries, orderId } = harness({ statuses: many })
    await summaries.ask('m', OWNER)
    expect(h.reads[0].limit).toBe(SUMMARY_LINES_MAX + 1)
    const listed = h.sent[0].text.split('\n').filter((l) => l.startsWith('- '))
    expect(listed).toHaveLength(SUMMARY_LINES_MAX + 1)
    expect(listed[0]).toContain('older ones are not listed')
    expect(listed[1].endsWith('Update 6.')).toBe(true)
    expect(listed.at(-1)!.endsWith(`Update ${SUMMARY_LINES_MAX + 5}.`)).toBe(true)
    expect(summaries.claim('m', orderId())).toEqual({ through: many.at(-1)!.at, count: SUMMARY_LINES_MAX })

    // Exactly as many as it lists: nothing is left out, and it says nothing of older ones.
    const exact = harness({ statuses: many.slice(0, SUMMARY_LINES_MAX) })
    await exact.summaries.ask('m', OWNER)
    expect(exact.h.sent[0].text).not.toContain('not listed')
    expect(exact.summaries.claim('m', exact.orderId())!.count).toBe(SUMMARY_LINES_MAX)
  })

  it('a second press while one stands sends nothing more and answers the same asking', async () => {
    const { h, summaries } = harness({ statuses: three() })
    const first = await summaries.ask('m', OWNER)
    h.now += 30_000
    expect(await summaries.ask('m', PHONE)).toEqual(first)
    expect(h.sent).toHaveLength(1)
    expect(h.reads).toHaveLength(1)
  })

  it('two presses at once, while the updates are read, send one order', async () => {
    const { h, summaries } = harness({ statuses: three() })
    h.hold = true
    const one = summaries.ask('m', OWNER)
    const two = summaries.ask('m', PHONE)
    await new Promise((r) => setTimeout(r, 0))
    h.held.forEach((go) => go())
    const [a, b] = await Promise.all([one, two])
    expect(h.sent).toHaveLength(1)
    expect(a).toEqual(b)
    expect(a.asking).toBeDefined()
  })

  it('two presses at once share one order: the second waits on the first and answers its state', async () => {
    const { h, summaries } = harness({ statuses: three() })
    const one = summaries.ask('m', OWNER)
    const two = summaries.ask('m', PHONE)
    const [a, b] = await Promise.all([one, two])
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0].by).toEqual(OWNER)
    expect(h.reads).toHaveLength(1)
    expect(b).toEqual(a)
  })

  it('a first press refused refuses the one that joined it, and a press after starts afresh', async () => {
    const { h, summaries } = harness({ statuses: [{ at: 1_000, line: 'One.' }] })
    const one = summaries.ask('m', OWNER)
    const two = summaries.ask('m', PHONE)
    await expect(one).rejects.toThrow(/not yet two updates/)
    await expect(two).rejects.toThrow(/not yet two updates/)
    // Not a stale refusal kept for ever: the next press reads again.
    h.statuses.push({ at: 2_000, line: 'Two.' })
    expect((await summaries.ask('m', OWNER)).asking).toBeDefined()
    expect(h.reads).toHaveLength(2)
    expect(h.sent).toHaveLength(1)
  })

  it('a send that throws clears what was asked and throws on', async () => {
    const { h, summaries } = harness({ statuses: three() })
    h.sendThrows = new Error('the queue is full')
    await expect(summaries.ask('m', OWNER)).rejects.toThrow('the queue is full')
    expect(await summaries.state('m')).toEqual({ through: 0 })
    expect(h.settings.size).toBe(0)
  })

  it('formats its times in the zone given', () => {
    const at = Date.UTC(2026, 11, 7, 15, 5)
    const two = [
      { at, line: 'B.' },
      { at: at - 60_000, line: 'A.' }
    ]
    expect(summaryOrder('abc123', two, 'America/Chicago')).toContain('- Dec 7, 9:05 AM: B.')
    expect(summaryOrder('abc123', two, 'UTC')).toContain('- Dec 7, 3:05 PM: B.')
    expect(summaryOrder('abc123', two, 'Asia/Tokyo')).toContain('- Dec 8, 12:05 AM: B.')
    // A zone the clock does not know falls back to the host's, and still lists the line.
    expect(summaryOrder('abc123', two, 'Not/AZone')).toContain(': B.')
  })
})

describe('isSummaryOrder', () => {
  it('is the host order alone: a sentence he typed with the same words and no id is his', () => {
    expect(isSummaryOrder(summaryOrder('a1b2c3', three()))).toBe(true)
    expect(isSummaryOrder('Summarize your status updates for me. Keep it short.')).toBe(false)
    expect(isSummaryOrder('Summarize your status updates for me (order abc).')).toBe(false)
    expect(isSummaryOrder('Please: Summarize your status updates for me (order a1b2c3).')).toBe(false)
  })
})

describe('the claim', () => {
  it("gives the span for the standing order's id alone: a wrong id or '' gives null", async () => {
    const { summaries, orderId } = harness({ statuses: three() })
    await summaries.ask('m', OWNER)
    expect(summaries.claim('m', 'zzzzzz')).toBeNull()
    expect(summaries.claim('m', '')).toBeNull()
    expect(summaries.claim('m', ` ${orderId()} `)).toEqual({ through: 3_000, count: 3 })
    expect(summaries.claim('other', orderId())).toBeNull()
  })

  it('an order that lapsed and was pressed again: the earlier id is a plain status, the new one gets the new span', async () => {
    const { h, summaries, land, orderId } = harness({ statuses: three() })
    await summaries.ask('m', OWNER)
    const a = orderId()
    h.now += SUMMARY_WAIT_MS + 1
    h.statuses.push({ at: 4_000, line: 'Gate passed.' })
    await summaries.ask('m', OWNER)
    const b = orderId()
    expect(summaries.claim('m', a)).toBeNull()
    expect(await summaries.state('m')).toMatchObject({ through: 0 })
    expect(h.seen).toEqual([])
    const span = summaries.claim('m', b)
    expect(span).toEqual({ through: 4_000, count: 4 })
    land(span!)
    expect((await summaries.state('m')).through).toBe(4_000)
  })
})

describe('a master that does not answer', () => {
  it('is over after the wait: nothing archived, nothing seen, and he may press again', async () => {
    const { h, summaries, orderId } = harness({ statuses: three() })
    await summaries.ask('m', OWNER)
    const id = orderId()
    h.now += SUMMARY_WAIT_MS
    expect((await summaries.state('m')).asking).toBeDefined()
    h.now += 1
    expect(await summaries.state('m')).toEqual({ through: 0 })
    expect(summaries.claim('m', id)).toBeNull()
    expect(h.seen).toEqual([])
    expect(h.settings.size).toBe(0)
    await summaries.ask('m', OWNER)
    expect(h.sent).toHaveLength(2)
    expect((await summaries.state('m')).asking).toEqual({ at: h.now, until: h.now + SUMMARY_WAIT_MS })
  })
})

describe('the answer', () => {
  it('claims the span while the wait stands; its row moves the edge, answers the order and marks the span seen', async () => {
    const { h, summaries, land, orderId } = harness({ statuses: three() })
    await summaries.ask('m', OWNER)
    const id = orderId()
    h.now += 20_000
    expect(summaries.claim('m', id)).toEqual({ through: 3_000, count: 3 })
    land({ through: 3_000, count: 3 })
    expect(await summaries.state('m')).toEqual({ through: 3_000 })
    expect(summaries.claim('m', id)).toBeNull()
    expect(h.seen).toEqual([{ masterId: 'm', at: 3_000 }])
  })

  it('writes the rows before it marks them seen', async () => {
    const { h, summaries, land, orderId } = harness({ statuses: three() })
    await summaries.ask('m', OWNER)
    land(summaries.claim('m', orderId())!)
    expect(h.calls).toEqual(['flush', 'markSeen'])
  })

  for (const which of ['flush', 'markSeen'] as const) {
    it(`a ${which} that throws stays inside row(): the edge is set and the order answered`, async () => {
      const { h, summaries, land, orderId } = harness({ statuses: three() })
      await summaries.ask('m', PHONE)
      const id = orderId()
      if (which === 'flush') h.flushThrows = true
      else h.seenThrows = true
      expect(() => land({ through: 3_000, count: 3 })).not.toThrow()
      expect(await summaries.state('m')).toEqual({ through: 3_000 })
      expect(summaries.claim('m', id)).toBeNull()
      expect(h.seen).toEqual([])
      // The notice rule still holds.
      expect(summaries.askedOnPhone('m')).toBe(true)
    })
  }

  it('never moves the edge back for an older span', async () => {
    const { summaries, land } = harness({ statuses: three() })
    await summaries.state('m')
    land({ through: 3_000, count: 3 })
    land({ through: 2_000, count: 2 })
    expect((await summaries.state('m')).through).toBe(3_000)
  })

  it('a row of a non-master, of a subagent, or without a span does nothing', async () => {
    const { h, summaries, row, orderId } = harness({ statuses: three() })
    await summaries.ask('m', OWNER)
    const before = await summaries.state('m')
    h.master = meta({ isMaster: false })
    summaries.row(row({ type: 'status-update', line: 'x', summary: { through: 3_000, count: 3 } }))
    h.master = meta({ parentId: 'p' })
    summaries.row(row({ type: 'status-update', line: 'x', summary: { through: 3_000, count: 3 } }))
    h.master = meta()
    summaries.row(row({ type: 'status-update', line: 'A plain status.' }))
    summaries.row(row({ type: 'user-text', text: 'hi', by: OWNER } as EventRow['event']))
    expect(await summaries.state('m')).toEqual(before)
    expect(summaries.claim('m', orderId())).toEqual({ through: 3_000, count: 3 })
    expect(h.seen).toEqual([])
  })
})

describe('the edge from the rows', () => {
  it('a fresh host (a restart) reads it from the rows, once', async () => {
    const { h, summaries } = harness({ last: 7_000 })
    expect(await summaries.state('m')).toEqual({ through: 7_000 })
    expect(await summaries.state('m')).toEqual({ through: 7_000 })
    expect(h.lastReads).toBe(1)
  })

  it('the press reads from it: nothing at or before it is covered again', async () => {
    const { h, summaries, orderId } = harness({ last: 2_000, statuses: [...three(), { at: 4_000, line: 'D.' }] })
    await summaries.ask('m', OWNER)
    expect(h.reads[0].after).toBe(2_000)
    expect(summaries.claim('m', orderId())).toEqual({ through: 4_000, count: 2 })
  })

  it('a row landing before the first read is the edge at once: the newest summary covers the furthest, so no read is made', async () => {
    const { h, summaries, land } = harness({ last: 2_000 })
    land({ through: 3_000, count: 3 })
    expect((await summaries.state('m')).through).toBe(3_000)
    expect(h.lastReads).toBe(0)
    // And a later row moves it on from there, never back.
    land({ through: 12_000, count: 2 })
    land({ through: 4_000, count: 2 })
    expect((await summaries.state('m')).through).toBe(12_000)
  })

  it('a read still out keeps the greater: a row landing meanwhile is not undone by an older answer, nor a newer answer by the row', async () => {
    const { h, summaries, land } = harness({ last: 20_000 })
    h.lastHold = true
    const reading = summaries.state('m')
    land({ through: 8_000, count: 3 })
    h.lastHeld.forEach((go) => go())
    expect((await reading).through).toBe(20_000)
    expect((await summaries.state('m')).through).toBe(20_000)
  })

  it('a read that fails says 0 and is tried again at the next call', async () => {
    const { h, summaries } = harness({ last: 6_000 })
    h.lastThrows = true
    expect(await summaries.state('m')).toEqual({ through: 0 })
    h.lastThrows = false
    expect(await summaries.state('m')).toEqual({ through: 6_000 })
    expect(h.lastReads).toBe(2)
  })

  it('a row landing while the first read is out is not lost when the read answers the older edge', async () => {
    const { h, summaries, land } = harness({ last: 0 })
    h.lastHold = true
    const reading = summaries.state('m')
    // The read's query ran before this row was written: it answers 0.
    land({ through: 8_000, count: 3 })
    h.lastHeld.forEach((go) => go())
    await reading
    expect((await summaries.state('m')).through).toBe(8_000)
  })

  it('two callers at once share one read', async () => {
    const { h, summaries } = harness({ last: 5_000 })
    h.lastHold = true
    const both = Promise.all([summaries.state('m'), summaries.state('m')])
    h.lastHeld.forEach((go) => go())
    expect((await both).map((s) => s.through)).toEqual([5_000, 5_000])
    expect(h.lastReads).toBe(1)
  })
})

describe('two summaries in a row', () => {
  it("the second reads from the first's edge, covers the first's own line and what came since", async () => {
    const { h, summaries, land, orderId } = harness({ statuses: three() })
    await summaries.ask('m', OWNER)
    h.now += 10_000
    const first = summaries.claim('m', orderId())!
    // The summary's own row is a status of the master's too.
    h.statuses.push({ at: 4_000, line: 'The batch is half built.' })
    land(first, 'The batch is half built.', 4_000)
    h.statuses.push({ at: 5_000, line: 'Search landed.' })
    h.now += 60_000
    await summaries.ask('m', OWNER)
    expect(h.reads[1]).toEqual({ masterId: 'm', after: 3_000, limit: SUMMARY_LINES_MAX + 1 })
    const second = summaries.claim('m', orderId())!
    expect(second).toEqual({ through: 5_000, count: 2 })
    expect(h.sent[1].text).toContain('The batch is half built.')
    expect(h.sent[1].text).not.toContain('Started the outbox.')
    land(second, 'Two landed.', 6_000)
    expect(await summaries.state('m')).toEqual({ through: 5_000 })
    expect(h.seen.map((s) => s.at)).toEqual([3_000, 5_000])
  })
})

describe('a restart between the press and the answer', () => {
  it('loses nothing: a new host over the same settings still asks, claims, and archives on the row', async () => {
    const first = harness({ statuses: three() })
    await first.summaries.ask('m', PHONE)
    const asking = await first.summaries.state('m')
    const id = first.orderId()
    const second = harness({ settings: first.h.settings, statuses: three() })
    second.h.now = first.h.now + 30_000
    expect(await second.summaries.state('m')).toEqual(asking)
    expect(second.summaries.claim('m', id)).toEqual({ through: 3_000, count: 3 })
    second.land({ through: 3_000, count: 3 })
    expect(await second.summaries.state('m')).toEqual({ through: 3_000 })
    expect(second.h.seen).toEqual([{ masterId: 'm', at: 3_000 }])
    // The press's device was kept with it: the phone is still not told.
    expect(second.summaries.askedOnPhone('m')).toBe(true)
  })
})

describe('askedOnPhone', () => {
  it('is true once, right after a summary pressed on a phone lands within the quiet time', async () => {
    const { h, summaries, land, orderId } = harness({ statuses: three() })
    expect(summaries.askedOnPhone('m')).toBe(false)
    await summaries.ask('m', PHONE)
    expect(summaries.askedOnPhone('m')).toBe(false)
    h.now += SUMMARY_QUIET_MS
    land(summaries.claim('m', orderId())!)
    expect(summaries.askedOnPhone('m')).toBe(true)
    // Used up: a later plain post is never muted.
    expect(summaries.askedOnPhone('m')).toBe(false)
  })

  it('a mark left unused (the notice never asked) is not true for a post made later', async () => {
    const { h, summaries, land, orderId } = harness({ statuses: three() })
    await summaries.ask('m', PHONE)
    land(summaries.claim('m', orderId())!)
    h.now += 1_000
    // Within the second it would still have answered; past it, it does not, and is used up.
    h.now += 1
    expect(summaries.askedOnPhone('m')).toBe(false)
    h.now -= 1
    expect(summaries.askedOnPhone('m')).toBe(false)
  })

  it('within a second of the landing it still answers, once', async () => {
    const { h, summaries, land, orderId } = harness({ statuses: three() })
    await summaries.ask('m', PHONE)
    land(summaries.claim('m', orderId())!)
    h.now += 1_000
    expect(summaries.askedOnPhone('m')).toBe(true)
    expect(summaries.askedOnPhone('m')).toBe(false)
  })

  it('is false for a press in his own window', async () => {
    const { summaries, land, orderId } = harness({ statuses: three() })
    await summaries.ask('m', OWNER)
    land(summaries.claim('m', orderId())!)
    expect(summaries.askedOnPhone('m')).toBe(false)
  })

  it('is false for a summary that took longer than the quiet time', async () => {
    const { h, summaries, land, orderId } = harness({ statuses: three() })
    await summaries.ask('m', PHONE)
    h.now += SUMMARY_QUIET_MS + 1
    land(summaries.claim('m', orderId())!)
    expect(summaries.askedOnPhone('m')).toBe(false)
  })

  it('is false for a key that is not a phone (a desktop paired by key), true for one that is', async () => {
    const desk = harness({ statuses: three() })
    const phones: string[] = []
    const summaries = new StatusSummaries({ ...desk.deps, phone: (keyId) => (phones.push(keyId), keyId === 'phone') })
    await summaries.ask('m', { kind: 'key', keyId: 'desk', owner: true })
    desk.land(summaries.claim('m', desk.orderId())!, 'x', desk.h.now, summaries)
    expect(summaries.askedOnPhone('m')).toBe(false)
    desk.h.now += 60_000
    desk.h.statuses.push({ at: 4_000, line: 'x' }, { at: 5_000, line: 'More.' })
    await summaries.ask('m', PHONE)
    desk.land(summaries.claim('m', desk.orderId())!, 'y', desk.h.now, summaries)
    expect(summaries.askedOnPhone('m')).toBe(true)
    expect(phones).toEqual(['desk', 'phone'])
  })

  it('is false for a span that lands with nothing asked', () => {
    const { summaries, land } = harness({ statuses: three() })
    land({ through: 3_000, count: 3 })
    expect(summaries.askedOnPhone('m')).toBe(false)
  })

  it('a later summary not pressed on a phone clears an earlier one that was never sent', async () => {
    const { h, summaries, land, orderId } = harness({ statuses: three() })
    await summaries.ask('m', PHONE)
    land(summaries.claim('m', orderId())!)
    h.statuses.push({ at: 4_000, line: 'D.' }, { at: 5_000, line: 'E.' })
    await summaries.ask('m', OWNER)
    land(summaries.claim('m', orderId())!)
    expect(summaries.askedOnPhone('m')).toBe(false)
  })
})
