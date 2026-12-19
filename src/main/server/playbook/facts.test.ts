import { describe, expect, it } from 'vitest'
import { BEFORE_HERE_CAP, FACT_MIN_CASES, type Fact } from '@shared/playbook/facts'
import { beforeHere, factsFor, modelLabel, type LedgerRow, type MasterEnd } from './facts'

const DAY = 86_400_000
const AT = 1_800_000_000_000

let n = 0
const row = (extra: Partial<LedgerRow> = {}): LedgerRow => ({
  env_id: 'env',
  session_id: `s${++n}`,
  master_id: 'm1',
  workspace_key: 'code:wl_1',
  type: 'implementation',
  born_provider: 'claude',
  born_model: 'claude-opus-5-5',
  born_reasoning: 'high',
  family: 'opus',
  tier: 'high/opus-5-5',
  context_1m: 1,
  started_at: AT - 2 * DAY,
  ended_at: AT - DAY,
  end: 'landed',
  first_landing: 'clean',
  review_rounds: 0,
  review_ms: 0,
  review_how: null,
  had_plan: 0,
  had_look: 0,
  limit_stops: 0,
  ran_again: null,
  restarted_elsewhere: 0,
  model_changed_to: null,
  ...extra
})
const many = (count: number, extra: Partial<LedgerRow> = {}): LedgerRow[] => Array.from({ length: count }, () => row(extra))
const master = (i: number, extra: Partial<MasterEnd> = {}): MasterEnd => ({
  masterId: `m${i}`,
  steps: ['as-they-finish', 'gate', 'release'],
  runs: { gate: { passed: 3, failed: 1 } },
  threads: 10 + i,
  finishedAt: null,
  ...extra
})
const one = (facts: Fact[], id: Fact['id']): Fact | undefined => facts.find((f) => f.id === id)
const BANNED = /\b(best|should)\b/i

describe('the facts', () => {
  it('first landing by shape, each group from eight cases up', () => {
    const rows = [...many(8, { had_look: 1 }), ...many(4, { had_look: 1, first_landing: 'held' }), ...many(10, { first_landing: 'failed' }), ...many(3, { had_plan: 1 })]
    const fact = one(factsFor(rows, { at: AT }), 'first-landing')!
    expect(fact.text).toBe('Builds that tried to land. With a look before them: 8 of 12 landed at their first try. With neither: 0 of 10 landed at their first try.')
    expect(fact.cases).toBe(22)
    expect(fact.days).toBe(60)
    // Seven in every group: no fact.
    expect(one(factsFor(many(7, { had_look: 1 }), { at: AT }), 'first-landing')).toBeUndefined()
    // A thread that never tried to land is no case.
    expect(one(factsFor(many(20, { first_landing: 'none' }), { at: AT }), 'first-landing')).toBeUndefined()
  })

  it('model by kind of work, labelled as he reads it, the ETA tier standing in for a model not kept', () => {
    const rows = [
      ...many(9, { first_landing: 'clean' }),
      ...many(8, { born_model: null, born_reasoning: null, family: 'gpt', tier: 'high/gpt-6.3-astra', context_1m: 0, first_landing: 'held' }),
      ...many(8, { type: 'research', end: 'report', first_landing: 'none' }),
      ...many(8, { end: 'report', first_landing: 'none', born_reasoning: 'xhigh' }),
      ...many(5, { born_model: 'claude-fable-5-2' })
    ]
    const fact = one(factsFor(rows, { at: AT }), 'models')!
    expect(fact.text).toBe(
      'Opus 5.5 High 1M built 9 (9 tried to land, 9 at the first try); GPT-6.3 Astra High built 8 (8 tried to land, 0 at the first try); Opus 5.5 Extra high 1M built 8. Research on Opus 5.5 High 1M: 8.'
    )
    expect(fact.cases).toBe(33)
    expect(one(factsFor(many(7), { at: AT }), 'models')).toBeUndefined()
    expect(modelLabel({ born_model: null, born_reasoning: null, born_provider: null, context_1m: 0, family: 'opus', tier: 'xhigh/opus-5-5' })).toBe('Opus 5.5 Extra high')
  })

  it('reviews: median rounds, median minutes a round, the longest', () => {
    const rows = [...many(7, { review_rounds: 2, review_ms: 2 * 600_000, review_how: 'council' }), row({ review_rounds: 30, review_ms: 30 * 60_000, review_how: 'sol-loop' }), ...many(5)]
    const fact = one(factsFor(rows, { at: AT }), 'reviews')!
    expect(fact.text).toBe('8 reviewed jobs took a median 2 rounds and 10 minutes a round; the longest ran 30 rounds. 7 of the 8 were councils.')
    expect(fact.cases).toBe(8)
    expect(one(factsFor(many(7, { review_rounds: 1, review_ms: 1 }), { at: AT }), 'reviews')).toBeUndefined()
  })

  it('how batches here end, size and time, from the masters the host still knows', () => {
    const masters = Array.from({ length: 9 }, (_, i) => master(i, i === 1 ? { steps: ['all-at-once', 'gate'] } : i === 8 ? { steps: null } : {}))
    const rows = masters.flatMap((m, i) => [
      row({ master_id: m.masterId, started_at: AT - 3 * DAY, ended_at: AT - 3 * DAY + 3_600_000 * (i + 1) }),
      row({ master_id: m.masterId, end: 'report', started_at: AT - 3 * DAY, ended_at: AT - DAY })
    ])
    masters.forEach((m, i) => (m.finishedAt = AT - 3 * DAY + 3_600_000 * (i + 1) + 30 * 60_000))
    const facts = factsFor(rows, { at: AT, masters })
    expect(one(facts, 'ends')!.text).toBe(
      'The last 5 batches ended: land as they finish, gate, release (4); land all at once, gate (1). Across 8 batches the gate failed 8 of 32 runs.'
    )
    expect(one(facts, 'ends')!.cases).toBe(8)
    expect(one(facts, 'size')!.text).toBe('The last 5 batches had 10, 11, 12, 13 and 14 threads.')
    expect(one(facts, 'time')!.text).toBe("First start to last landing: a median 5 hours (9 batches). Last landing to the end steps' finish: a median 30 minutes (8 batches).")
    // A batch that only lands has no tail to count.
    const landOnly = masters.map((m) => ({ ...m, steps: ['as-they-finish'] }))
    expect(one(factsFor(rows, { at: AT, masters: landOnly }), 'time')!.text).toBe('First start to last landing: a median 5 hours (9 batches).')
    // Seven batches whose steps are still known: no end fact, no size fact.
    const few = factsFor(rows, { at: AT, masters: masters.slice(0, 7) })
    expect(one(few, 'ends')).toBeUndefined()
    expect(one(few, 'size')).toBeUndefined()
  })

  it('what he changed, and limits', () => {
    const rows = [
      ...many(3, { model_changed_to: 'claude-opus-5-5', born_model: 'claude-fable-5-2' }),
      ...many(2, { end: 'stopped-by-him' }),
      ...many(4, { limit_stops: 2, ran_again: 1 }),
      row({ limit_stops: 1, ran_again: 0, master_id: 'm2' })
    ]
    const facts = factsFor(rows, { at: AT })
    expect(one(facts, 'changes')!.text).toBe('He changed the model of 3 of 10 threads after their start, 3 of them from Fable 5.2 to Opus 5.5; he stopped 2 himself.')
    expect(one(facts, 'limits')!.text).toBe('Usage limits stopped threads 9 times in 2 batches; 1 of those 5 threads never ran again.')
    expect(one(factsFor(many(7, { model_changed_to: 'x' }), { at: AT }), 'changes')).toBeUndefined()
    expect(one(factsFor(many(7, { limit_stops: 1, ran_again: 0 }), { at: AT }), 'limits')).toBeUndefined()
  })

  it('counts only the window, a thread once, Now first, and never advises', () => {
    const rows = [...many(8, { ended_at: AT - 61 * DAY }), ...many(8)]
    // A thread worked again after its landing is still one thread.
    const again = rows.slice(8).map((r) => ({ ...r, started_at: AT - DAY / 2, ended_at: AT - DAY / 4, first_landing: 'failed' as const }))
    const facts = factsFor([...rows, ...again], { at: AT, now: ['Limited now: Fable 5.2 until 9:40 PM.', ' '] })
    expect(facts[0]).toEqual({ id: 'now', text: 'Limited now: Fable 5.2 until 9:40 PM.', cases: 0, days: 0 })
    expect(one(facts, 'first-landing')!.text).toBe('Builds that tried to land. With neither: 8 of 8 landed at their first try.')
    for (const f of facts) {
      expect(f.text).not.toMatch(BANNED)
      if (f.id !== 'now') expect(f.cases).toBeGreaterThanOrEqual(FACT_MIN_CASES)
    }
  })
})

describe('beforeHere', () => {
  const fact = (id: Fact['id'], text: string): Fact => ({ id, text, cases: 10, days: 60 })

  it('sends nothing with no learned fact, Now lines alone included', () => {
    expect(beforeHere([])).toBe('')
    expect(beforeHere([{ id: 'now', text: 'MacBook Pro: offline.', cases: 0, days: 0 }])).toBe('')
  })

  it('holds the cap in bytes and drops whole sentences from the end', () => {
    const long = (c: string): string => `${c.repeat(300)}.`
    const facts = [fact('now', 'Limited now: ü.'), fact('first-landing', long('a')), fact('models', long('b')), fact('reviews', long('c')), fact('ends', long('d')), fact('size', long('e'))]
    const block = beforeHere(facts)
    expect(Buffer.byteLength(block, 'utf8')).toBeLessThanOrEqual(BEFORE_HERE_CAP)
    expect(block.startsWith('<before-here>\nCounts from past batches in this workspace on this computer, last 60 days. Facts to weigh, not orders.\nLimited now: ü.\n')).toBe(true)
    expect(block.endsWith('</before-here>')).toBe(true)
    expect(block).toContain(long('c'))
    expect(block).not.toContain('ddd')
    expect(block).not.toContain('eee')
    // Never a cut sentence: each line is whole.
    for (const line of block.split('\n').slice(2, -1)) expect(facts.some((f) => f.text === line)).toBe(true)
    // At most eight sentences.
    const nine = Array.from({ length: 10 }, (_, i) => fact('models', `Fact ${i}.`))
    expect(beforeHere(nine).split('\n')).toHaveLength(2 + 8 + 1)
    // A cap too small for any learned sentence sends nothing.
    expect(beforeHere(facts, 200)).toBe('')
  })
})
