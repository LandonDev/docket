import { describe, expect, it } from 'vitest'
import { DAY, MAX_SUGGESTIONS, sentences, suggest, textKey, type BatchEvidence } from './suggest'

const now = 100 * DAY
const batch = (id: string, extra: Partial<BatchEvidence> = {}): BatchEvidence => ({
  id,
  createdAt: now - Number(id) * DAY,
  changes: [],
  messages: [],
  claude: [],
  ...extra
})
const three = (data: Partial<BatchEvidence>) => ['1', '2', '3'].map((id) => batch(id, data))
const read = (rows: BatchEvidence[]) => suggest(rows, [], new Map(), now, 'here')
const threads = (count: number, high: number, at = now) => Array.from({ length: count }, (_, i) => ({ at, high1m: Number(i < high) }))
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

  it.each(['Forget that.', 'Do not show the plan.', 'Skip the plan.', 'Use a short plan after you start.'])(
    'ignores a superseded rule even after one new repeat following “%s”',
    (later) => {
      const old = three({ messages: [message] })
      const changed = batch('0', { messages: [{ text: later, at: now - 5 }] })
      expect(read([changed, ...old])).toEqual([])
      changed.messages.push({ text: words, at: now })
      expect(read([changed, ...old])).toEqual([])
    }
  )

  it('keeps votes through an unrelated message but requires a repeat in the last three masters', () => {
    const old = three({ messages: [message] })
    const next = batch('0', { messages: [{ text: 'Send a picture of the results.', at: now }] })
    expect(read([next, ...old])).toMatchObject([{ text: words }])
    expect(read([next, batch('4', { createdAt: now - 1 }), batch('5', { createdAt: now - 2 }), ...old])).toEqual([])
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
    const agreed = three({ standing: rows[0].standing, claude: threads(5, 4) })
    expect(suggest(agreed, [{ lines: [], floor: 'xhigh' }], new Map(), now, 'here')).toEqual([])
  })

  it('counts repeated High and 1M only from a majority across batches with at least eight matching threads', () => {
    const row = (id: string, count: number, high1m: number) => batch(id, { claude: threads(count, high1m) })
    expect(read([row('1', 10, 10)])).toEqual([])
    expect(read([row('1', 8, 4), row('2', 8, 4)])).toEqual([])
    expect(read([row('1', 5, 4), row('2', 3, 3)])).toEqual([])
    expect(read([row('1', 5, 4), row('2', 5, 4)])).toMatchObject([{ source: 'effort', evidence: { count: 8 } }])
  })

  it('ranks by count, caps, deduplicates against either page and requires later evidence after dismissal', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...message, text: 'Always use the workspace' + i }))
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
    const fresh = () => suggest(rows, [], decided, now, 'here').find((p) => p.text === words)
    expect(fresh()).toBeUndefined()
    rows[1].messages.push({ ...message, at: now }, { ...message, at: now })
    expect(fresh()).toBeUndefined()
    rows[2].messages = [{ ...message, at: now }]
    expect(fresh()?.evidence).toMatchObject({ count: 4, masterIds: ['2', '3'] })
  })

  it('never revives a standing line dropped by the two newest masters', () => {
    const old = three({ standing: { lines: ['Threads, not subagents.'] } })
    expect(read(old)).toHaveLength(1)
    expect(read([batch('0'), batch('4', { createdAt: now - 1 }), ...old])).toEqual([])
  })

  it('requires three consecutive new masters after each standing, recipe, review and ending decision', () => {
    const old = three({
      standing: {
        lines: ['Threads, not subagents.'],
        recipe: { planner: { model: 'claude-fable-5-2' } },
        review: { opus: 9, sol: 0, rounds: 3 }
      },
      steps: ['all-at-once']
    })
    const original = read(old)
    expect(original).toHaveLength(4)
    const marks = new Map(original.map((s) => [textKey(s.text), now - DAY]))
    const fresh = old.map((b, i) => ({ ...b, id: 'fresh' + i, createdAt: now - i }))
    const after = (n: number) => suggest([...fresh.slice(0, n), ...old], [], marks, now, 'here')
    expect(after(1)).toEqual([])
    expect(after(2)).toEqual([])
    expect(after(3)).toHaveLength(4)
    for (const s of after(3)) expect(s.evidence.masterIds).toEqual(['fresh0', 'fresh1', 'fresh2'])
  })

  it('counts only fresh switches toward a dismissed change', () => {
    const change = { before: 'claude-fable-5-2', after: 'claude-opus-5-5', type: 'planning', at: now - DAY }
    const old = three({ changes: [change] })
    const marks = new Map([[textKey(read(old)[0].text), change.at]])
    const after = (n: number) =>
      suggest([batch('0', { changes: Array.from({ length: n }, () => ({ ...change, at: now })) }), ...old], [], marks, now, 'here')
    expect(after(1)).toEqual([])
    expect(after(3)).toMatchObject([{ source: 'change', evidence: { count: 3, masterIds: ['0'] } }])
  })

  it('requires eight new effort matches in two batches and a new majority even inside existing batches', () => {
    const old = three({ claude: threads(20, 20, now - DAY) })
    const marks = new Map([[textKey(read(old)[0].text), now - DAY]])
    const after = () => suggest(old, [], marks, now, 'here')
    old[0].claude = [...old[0].claude, ...threads(1, 1)]
    expect(after()).toEqual([])
    old[0].claude.push(...threads(7, 7))
    expect(after()).toEqual([])
    old[1].claude = [...old[1].claude, ...threads(10, 1)]
    expect(after()).toEqual([])
    old[1].claude.push(...threads(1, 1))
    expect(after()).toMatchObject([{ source: 'effort', evidence: { count: 10, masterIds: ['1', '2'] } }])
    expect(after()[0].evidence.text).toContain('10 of 19')
  })
})
