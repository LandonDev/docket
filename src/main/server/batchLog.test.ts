import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BatchLogSchema, LOG_SAID_CHARS, type LogEntry } from '@shared/contract-log'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { BatchLog, LOG_FILL_PREFIX, freshTurn, logRow, logStep, plainWords, saidText } from './batchLog'
import { hostBatchTimeline } from './batchTimeline'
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
  ({ id, parentId: null, archived: false, createdAt: 1, status: 'idle', title: `T ${id}`, projectId: 'p1', threadType: 'chat', ...patch }) as SessionMeta

/** The log over the real store and timeline; `live` feeds each row to the log as the registry would. */
function setup(metas: SessionMeta[] = [meta('m', { isMaster: true })]) {
  const byId = new Map(metas.map((m) => [m.id, m]))
  const timeline = hostBatchTimeline({ get: (id) => byId.get(id) ?? null, onMeta: () => () => {} }, store)
  const listeners = new Set<(row: EventRow) => void>()
  const log = new BatchLog({ store, meta: (id) => byId.get(id) ?? null, timeline, onEvent: (l) => (listeners.add(l), () => listeners.delete(l)), now: () => now })
  const write = (sessionId: string, event: AgentEvent, live = true): void => {
    const saved = Date.now
    Date.now = () => now
    try {
      const row = store.appendEvent(sessionId, event)
      if (live) for (const l of listeners) l(row)
    } finally {
      Date.now = saved
    }
    now += 10
  }
  return { log, write, timeline }
}

const said = (text: string, delta = false): AgentEvent => ({ type: 'assistant-text', text, delta })
const call = (name: string, callId: string, input: unknown = {}): AgentEvent => ({ type: 'tool-call', callId, name, input })
const result = (callId: string, output: string, isError = false): AgentEvent => ({ type: 'tool-result', callId, output, isError })
const end: AgentEvent = { type: 'turn-complete' }

const kinds = (entries: readonly LogEntry[]) => entries.map((e) => e.kind)

describe('the rule over a turn', () => {
  const steps = (rows: AgentEvent[]) => {
    const turn = freshTurn()
    return rows.flatMap((event, i) => logStep(turn, logRow({ sessionId: 'm', seq: i + 1, ts: 100 + i, event })!))
  }

  it('keeps the closing words of a turn, with a status and notes after them', () => {
    const out = steps([said('Working on it.'), call('Bash', 'c1'), said('All three landed. Next: the release.'), call('mcp__app__post_status', 'c2'), call('mcp__app__update_notes', 'c3'), end])
    expect(out).toEqual([{ add: { kind: 'said', at: 102, text: 'All three landed. Next: the release.', seq: 3 }, ref: '3' }])
  })

  it('writes nothing for words followed by work, or for a turn that only posted a status', () => {
    expect(steps([said('Let me look.'), call('Bash', 'c1'), end])).toEqual([])
    expect(steps([call('mcp__app__post_status', 'c1'), end])).toEqual([])
    expect(steps([end])).toEqual([])
  })

  it('joins a streamed block, and a whole block replaces its pieces', () => {
    expect(steps([said('Half ', true), said('done.', true), end])).toMatchObject([{ add: { text: 'Half done.', seq: 1 } }])
    expect(steps([said('Hal', true), said('Half done.'), end])).toMatchObject([{ add: { text: 'Half done.', seq: 2 } }])
  })

  it('never takes a subagent’s words for the master’s', () => {
    expect(steps([said('Mine.'), { type: 'assistant-text', text: 'A subagent.', delta: false, parentCallId: 'x' }, end])).toMatchObject([{ add: { text: 'Mine.' } }])
  })

  it('opens a card and closes it when he answers; a card the host answered never waited', () => {
    expect(steps([{ type: 'question-request', requestId: 'q1', questions: [{ question: 'Which look?', options: [] }] }, { type: 'question-resolved', requestId: 'q1', answers: [['B']] }])).toEqual([
      { add: { kind: 'asked', at: 100, text: 'Which look?', requestId: 'q1', seq: 1 }, ref: 'q1' },
      { close: 'q1', at: 101 }
    ])
    expect(steps([{ type: 'approval-request', requestId: 'a1', toolName: 'Bash', input: {} }, { type: 'approval-resolved', requestId: 'a1', allow: true, auto: true }])).toEqual([
      { add: { kind: 'asked', at: 100, text: 'Bash', requestId: 'a1', seq: 1 }, ref: 'a1' },
      { drop: 'a1' }
    ])
  })

  it('keeps a page the master rendered, and none for a failed render', () => {
    const page = steps([call('mcp__app__html_render', 'c1', { title: 'How the night went' }), result('c1', JSON.stringify({ htmlRender: { sessionId: 'm', pageId: 'p_1', title: 'How the night went', height: 600 } }))])
    expect(page).toEqual([{ add: { kind: 'page', at: 101, title: 'How the night went', pageId: 'p_1', seq: 2 }, ref: '2' }])
    expect(steps([call('mcp__app__html_render', 'c1', { title: 'x' }), result('c1', 'pageId: none', true)])).toEqual([])
  })
})

describe('the words a line keeps', () => {
  it('takes markdown’s marks off and keeps its lines', () => {
    expect(plainWords('## Done\n\n**Three** landed: `a.ts` and [the plan](x.md).\n\n```\ncode\n```')).toBe('Done\nThree landed: a.ts and the plan.')
    expect(plainWords('The numbers:\n| # | A | B |\n|---|---|---|\n| 1 | x | y |\n- Backup first: done\n2. Then the drop\n> quoted')).toBe('The numbers:\nBackup first: done\nThen the drop\nquoted')
  })
  it('cuts at a word under LOG_SAID_CHARS and says so', () => {
    const long = saidText('word '.repeat(200))
    expect(long.more).toBe(true)
    expect(long.text.length).toBeLessThanOrEqual(LOG_SAID_CHARS)
    expect(long.text.endsWith('word…')).toBe(true)
    expect(saidText('short')).toEqual({ text: 'short', more: false })
  })
})

describe('batch.log', () => {
  it('answers the timeline with the log’s own lines among it, newest first, and the timeline stays as it was', async () => {
    const { log, write, timeline } = setup()
    log.attach()
    write('m', { type: 'status-update', line: 'Building the board.' })
    write('m', said('Two landed; the third is in review.'))
    write('m', end)
    log.need('m', 'n1', true, 'Enter the code on your phone')
    now += 10
    log.need('m', 'n1', false)
    log.plan('m', { planId: 'p1', state: 'proposed', title: 'Round 2' })
    const page = BatchLogSchema.parse(await log.page('m'))
    expect(kinds(page.entries)).toEqual(['plan', 'need', 'need', 'said', 'status'])
    expect(page.entries[2]).toMatchObject({ kind: 'need', on: true, text: 'Enter the code on your phone' })
    expect(page.entries[1]).toMatchObject({ kind: 'need', on: false, text: 'Enter the code on your phone' })
    expect(kinds((await timeline.page('m')).entries)).toEqual(['status'])
  })

  it('keeps a line once when its row is read twice', async () => {
    const { log, write } = setup()
    log.attach()
    write('m', said('Done.'))
    write('m', end)
    await log.fill('m')
    expect(kinds((await log.page('m')).entries)).toEqual(['said'])
  })

  it('marks a card closed once he answered it', async () => {
    const { log, write } = setup()
    log.attach()
    write('m', { type: 'question-request', requestId: 'q1', questions: [{ question: 'Ship it?', options: [] }] })
    expect((await log.page('m')).entries[0]).not.toHaveProperty('closed')
    write('m', { type: 'question-resolved', requestId: 'q1', answers: [['Yes']] })
    expect((await log.page('m')).entries[0]).toMatchObject({ kind: 'asked', text: 'Ship it?', closed: expect.any(Number) })
  })

  it('reads nothing of a thread that is no master', async () => {
    const { log, write } = setup([meta('m', { isMaster: true }), meta('c', { masterId: 'm' })])
    log.attach()
    write('c', said('A batch thread’s words.'))
    write('c', end)
    expect((await log.page('m')).entries).toEqual([])
  })

  it('fills a master’s older turns from its stored rows, then says it is done', async () => {
    const { log, write } = setup()
    write('m', said('From before the log.'), false)
    write('m', end, false)
    write('m', call('mcp__app__html_render', 'c1', { title: 'Night' }), false)
    write('m', result('c1', JSON.stringify({ htmlRender: { sessionId: 'm', pageId: 'pg', title: 'Night', height: 400 } })), false)
    write('m', end, false)
    const first = await log.page('m')
    expect(first.filling).toBe(true)
    await log.fill('m')
    expect(store.getSetting(LOG_FILL_PREFIX + 'm')).toBe('done')
    const page = await log.page('m')
    expect(page.filling).toBeUndefined()
    expect(page.entries).toMatchObject([{ kind: 'page', pageId: 'pg', title: 'Night' }, { kind: 'said', text: 'From before the log.' }])
  })

  it('pages back through the timeline and the log together', async () => {
    const { log, write } = setup()
    log.attach()
    for (let i = 0; i < 6; i++) {
      write('m', { type: 'status-update', line: `Status ${i}` })
      write('m', said(`Words ${i}`))
      write('m', end)
    }
    const seen: string[] = []
    let before: number | undefined
    for (let n = 0; n < 10; n++) {
      const page = await log.page('m', before, 2)
      seen.push(...page.entries.map((e) => e.text ?? ''))
      if (page.before === null) break
      before = page.before
    }
    expect(seen).toEqual([5, 4, 3, 2, 1, 0].flatMap((i) => [`Words ${i}`, `Status ${i}`]))
  })
})
