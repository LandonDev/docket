import { describe, expect, it } from 'vitest'
import { DAY, MAX_SUGGESTIONS, sentences, suggest, textKey, type BatchEvidence } from './suggest'

const now = 100 * DAY
const batch = (id: string, extra: Partial<BatchEvidence> = {}): BatchEvidence => ({
  id,
  createdAt: now - Number(id) * DAY,
  changes: [],
  messages: [],
  claude: { count: 0, high1m: 0, latest: 0 },
  ...extra
})
const three = (data: Partial<BatchEvidence>) => ['1', '2', '3'].map((id) => batch(id, data))
const read = (rows: BatchEvidence[]) => suggest(rows, [], new Map(), now, 'here')
const words = 'Show the plan before you start.'
const message = { text: words, at: now - DAY }

describe('the evidence needed for a suggestion', () => {
  it('counts an exact sentence once per message, three times in two distinct batches', () => {
    const rows = [batch('1', { messages: [message, { ...message, text: words + ' ' + words }] }), batch('2', { messages: [message] })]
    expect(read(rows)).toMatchObject([{ source: 'sentence', text: words, reach: 'master', evidence: { count: 3, masterIds: ['1', '2'] } }])
    expect(read([batch('1', { messages: [message, message, message] })])).toEqual([])
    for (const m of [
      { ...message, at: now - 61 * DAY },
      { ...message, text: words.toUpperCase() }
    ]) {
      expect(read([rows[0], batch('2', { messages: [m] })])).toEqual([])
    }
  })

  it('excludes questions, forwards, short or long fragments and private material', () => {
    for (const text of [
      'Do it.',
      'How do we start that build',
      'Plan the next three steps?',
      'Check the password before starting.',
      'Check example@example.test before running.',
      'Open https://example.test.',
      'From the master — start all the threads.',
      '<forwarded-message>Plan the next batch.</forwarded-message>',
      'Use this path /home/private/brief.',
      'Word '.repeat(40)
    ]) {
      expect([...sentences(text)]).toEqual([])
    }
  })

  it('counts a rule once per master without quoting thread text', () => {
    const rows = three({ standing: { lines: [words, words, 'Threads, not subagents.', 'This is a private thread note.'] } })
    expect(read(rows.slice(1))).toEqual([])
    expect(read(rows)).toMatchObject([{ source: 'standing', evidence: { count: 3 } }])
    rows[0].messages = [message]
    expect(read(rows).map((s) => s.text)).toContain(words)
    expect(JSON.stringify(read(rows))).not.toContain('private')
  })

  it('only offers known recipe rows, review bars and end steps shared by the last three masters', () => {
    const planner = { model: 'claude-fable-5-2', reasoning: 'high', context1m: true } as const
    const standing = { recipe: { planner, research: { model: 'private' } }, review: { opus: 9, sol: 0, rounds: 4 } }
    const rows = three({ standing, steps: ['as-they-finish', 'gate', 'a shell step'] })
    expect(
      read(rows)
        .map((s) => s.source)
        .sort()
    ).toEqual(['ending', 'recipe', 'review'])
    expect(JSON.stringify(read(rows))).toContain('Fable 5.2 High 1M')
    expect(read([batch('0'), ...rows])).toEqual([])
    expect(suggest(rows, [{ ...standing, lines: [] }], new Map(), now, 'here')).toMatchObject([{ source: 'ending' }])
    rows[1].steps = ['as-they-finish', 'private']
    expect(JSON.stringify(read(rows))).not.toContain('private')
    expect(read(rows)).toHaveLength(2)
  })

  it('groups only the same change by role and model pair in 30 days', () => {
    const change = { before: 'claude-fable-5-2', after: 'claude-opus-5-5', type: 'implementation', at: now - DAY }
    const rows = three({ changes: [change] })
    expect(read(rows)).toMatchObject([{ source: 'change', evidence: { count: 3, days: 30 } }])
    for (const patch of [{ at: now - DAY * 31 }, { type: 'planning' }, { after: 'arbitrary-text' }, { after: change.before }]) {
      rows[0].changes = [{ ...change, ...patch }]
      expect(read(rows)).toEqual([])
    }
  })

  it('retires old rules even when a long-running master has a fresh closed job', () => {
    const rows = three({ standing: { lines: ['Threads, not subagents.'] }, steps: ['all-at-once'] })
    expect(read(rows)).toHaveLength(2)
    rows[2].createdAt = now - 61 * DAY
    expect(read(rows)).toEqual([])
  })

  it('does not propose a model after a newer opposite switch or an effort below the saved floor', () => {
    const change = { before: 'claude-fable-5-2', after: 'claude-opus-5-5', type: 'implementation', at: now - DAY }
    const rows = three({ changes: [change], standing: { recipe: { implementer: { model: change.after, reasoning: 'high' } } } })
    expect(read(rows)).toHaveLength(2)
    const reversal = { ...change, before: change.after, after: change.before, at: now }
    expect(read([batch('0', { changes: [reversal] }), ...rows])).toEqual([])
    const agreed = three({ standing: rows[0].standing, claude: { count: 5, high1m: 4, latest: now } })
    expect(suggest(agreed, [{ lines: [], floor: 'xhigh' }], new Map(), now, 'here')).toEqual([])
  })

  it('counts repeated High and 1M only from a majority across batches with at least eight matching threads', () => {
    const row = (id: string, count: number, high1m: number) => batch(id, { claude: { count, high1m, latest: now } })
    expect(read([row('1', 10, 10)])).toEqual([])
    expect(read([row('1', 8, 4), row('2', 8, 4)])).toEqual([])
    expect(read([row('1', 5, 4), row('2', 3, 3)])).toEqual([])
    expect(read([row('1', 5, 4), row('2', 5, 4)])).toMatchObject([{ source: 'effort', evidence: { count: 8 } }])
  })

  it('ranks by count, caps, deduplicates against either page and requires later evidence after dismissal', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...message, text: 'Use this plan for step ' + i }))
    const rows = three({ messages: [message, ...many] })
    rows[0].messages = [...rows[0].messages, message]
    const first = read(rows)
    expect(first).toHaveLength(MAX_SUGGESTIONS)
    expect(first[0].text).toBe(words)
    expect(read(rows)).toEqual(first)
    const page = { lines: [{ text: ' SHOW the plan before you start! ', reach: 'master' as const, addedAt: 0, id: 'x' }] }
    for (const pages of [
      [page, null],
      [null, page]
    ])
      expect(suggest(rows, pages, new Map(), now, 'here').some((p) => p.text === words)).toBe(false)
    const decided = new Map([[textKey(words), now - DAY]])
    expect(suggest(rows, [], decided, now, 'here').some((p) => p.text === words)).toBe(false)
    rows[1].messages = [...rows[1].messages, { ...message, at: now }]
    expect(suggest(rows, [], decided, now, 'here')[0].text).toBe(words)
  })
})
