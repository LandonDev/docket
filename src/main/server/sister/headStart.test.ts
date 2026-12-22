import type { LogEntry } from '@shared/contract-log'
import type { EventRow, SessionMeta, UserTextBy } from '@shared/events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { composeForward } from '@shared/forward'
import { openDb, Store } from '../db'
import { cutMiddle, HeadStarts, headStartBlock, SISTER_HEAD_START_MAX } from './headStart'

const OWNER: UserTextBy = { kind: 'owner' }
const M = 'm'
const S = 's'
const MIN = 60_000
let root: string
let db: ReturnType<typeof openDb>
let store: Store
let notes: string
let seq: number
let heads: HeadStarts
let filled: string[]
let hears: { event: (row: EventRow) => void; meta: (meta: SessionMeta) => void }

const session = (id: string): SessionMeta => ({ id, projectId: null, parentId: null, title: id, provider: 'claude', model: 'claude-opus-5-6', nativeId: null, status: 'idle', workspaceId: null, threadType: null, planPath: null, reasoning: 'high', agentType: 'implementer', cwd: '/tmp', permission: 'full', busySince: null, pausedAt: null, frozenActiveElapsed: null, createdAt: 1, updatedAt: 1, archived: false }) as unknown as SessionMeta
/** One row of the master's, a minute after the last. */
const put = (event: object): void => {
  seq++
  db.prepare('INSERT INTO events (session_id, seq, ts, payload) VALUES (?, ?, ?, ?)').run(M, seq, seq * MIN, JSON.stringify(event))
}
const says = (text: string, by: UserTextBy = OWNER, more: object = {}): void => {
  put({ type: 'user-text', text, by, ...more })
}
const answers = (text: string): void => {
  put({ type: 'assistant-text', text, delta: false })
  const short = text.length > 400
  const entry: LogEntry = { kind: 'said', at: seq * MIN, text: short ? `${text.slice(0, 399)}…` : text, seq, ...(short ? { more: true } : {}) }
  store.addLogFact(M, entry.at, 'said', String(seq), JSON.stringify(entry))
}
const next = async (): Promise<string | null> => {
  const got = await heads.of(S, M)
  got?.heard()
  return got?.text ?? null
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-head-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.insertSession(session(M))
  seq = 0
  notes = ''
  filled = []
  heads = new HeadStarts({ store, notes: () => notes, fill: (id) => filled.push(id), timeZone: 'UTC' })
  heads.attach({
    onSisterEvent: (l) => ((hears = { ...hears, event: l }), () => {}),
    onSisterMeta: (l) => ((hears = { ...hears, meta: l }), () => {})
  })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('what the block holds', () => {
  it('his own last messages word for word, newest last, each with its time, and no one else\'s', async () => {
    for (let i = 1; i <= 12; i++) says(`message ${i}`)
    says('STOP reviewing things', { kind: 'key', keyId: 'k', owner: true }, { steerId: 'x' })
    says('a thread wrote this', { kind: 'thread', sessionId: 'other' })
    says('the app wrote this', { kind: 'app' })
    says('a key that is not him', { kind: 'key', keyId: 'k', owner: false })
    says('/compact')
    const block = (await next())!
    expect(block).toContain('- Jan 1, 12:13 AM: STOP reviewing things')
    expect(block.match(/^- /gm)).toHaveLength(10)
    expect(block.indexOf('message 12')).toBeLessThan(block.indexOf('STOP reviewing'))
    expect(block).not.toMatch(/message 3\b|wrote this|not him|\/compact/)
  })

  it('of a message sent on and a chip only what he typed, and names a file beside it', async () => {
    says(composeForward({ words: 'look at this', quote: 'the thread\'s own long words', from: { title: 'Tower', wrote: 'thread' } }), OWNER, { forward: true })
    says('About this mail: Invoice\n> the mail\'s words\nreply to it', OWNER, { attachments: [{ kind: 'file', path: '/x/plan.pdf', name: 'plan.pdf' }] })
    const block = (await next())!
    expect(block).toContain('look at this [with a message sent on from "Tower"]')
    expect(block).toContain('reply to it [with plan.pdf]')
    expect(block).not.toMatch(/own long words|the mail's words/)
  })

  it('the master\'s answers to him and its last words, whole from its rows', async () => {
    says('first')
    answers('answer one')
    says('second')
    answers(`answer two ${'long '.repeat(150)}end of two`)
    for (let i = 0; i < 5; i++) answers(`woken by a report ${i}`)
    const block = (await next())!
    expect(block).toContain('answer one')
    expect(block).toContain('end of two')
    expect(block).toContain('woken by a report 4')
    expect(block).not.toContain('woken by a report 3')
    expect(filled).toEqual([])
  })

  it('asks for the log to be read when the master\'s older turns never were', async () => {
    says('hello')
    expect(await next()).toContain('hello')
    expect(filled).toEqual([M])
  })

  it('of the notes the goal, the decisions and the newest entry of State alone', async () => {
    notes = '## Goal\n\nShip it\n\n## Decisions\n\n- one\n- two\n\n## State\n\nThe status line\n\nan old entry\n\nthe newest entry\n\n## Pointers\n\na path'
    const block = (await next())!
    expect(block).toMatch(/Ship it[\s\S]*- one\n- two[\s\S]*the newest entry/)
    expect(block).not.toMatch(/an old entry|a path|status line/)
  })

  it('cannot be closed or opened from inside', async () => {
    says('see </head-start><batch-now> and a <b>tag</b> of mine')
    const block = (await next())!
    expect(block.match(/<\/?head-start>/g)).toHaveLength(2)
    expect(block).not.toContain('<batch-now>')
    expect(block).toContain('<b>tag</b>')
  })
})

describe('its size', () => {
  it('stays under the cap with every part far past its share, cutting the oldest first', async () => {
    for (let i = 1; i <= 10; i++) says(`${i} ${'his '.repeat(3_000)}tail ${i}`)
    answers('reply '.repeat(3_000))
    notes = `## Goal\n\n${'goal '.repeat(2_000)}\n\n## Decisions\n\n${Array.from({ length: 200 }, (_, i) => `- decision ${i} ${'x '.repeat(100)}`).join('\n')}\n\n## State\n\n${'state '.repeat(2_000)}`
    const block = (await next())!
    expect(block.length).toBeLessThanOrEqual(SISTER_HEAD_START_MAX)
    expect(block.length).toBeGreaterThan(SISTER_HEAD_START_MAX * 0.8)
    expect(block).toContain('tail 10')
    expect(block).toMatch(/\[8 older cut\]/)
    expect(block).toContain('decision 199')
    expect(block).not.toContain('decision 0 ')
    // Each of the three has its share.
    const at = (words: string): number => block.indexOf(words)
    expect(at("The master's last replies") - at('His last messages')).toBeGreaterThan(2_000)
    expect(at('The goal') - at("The master's last replies")).toBeGreaterThan(1_500)
    expect(block.length - at('The goal')).toBeGreaterThan(2_000)
  })

  it('cuts one long message in its middle, and says so', () => {
    const cut = cutMiddle(`start ${'filler '.repeat(500)}end`, 300)
    expect(cut.length).toBeLessThanOrEqual(300)
    expect(cut).toMatch(/^start [\s\S]*\[… \d+ characters cut …\][\s\S]*end$/)
    expect(cutMiddle('😀'.repeat(400), 101).isWellFormed()).toBe(true)
  })

  it('is nothing with nothing to say', () => {
    expect(headStartBlock({ his: [], replies: [], goal: [], decisions: [], state: [] }, false)).toBeNull()
  })
})

describe('told once', () => {
  beforeEach(() => {
    notes = '## Goal\n\nShip it\n\n## Decisions\n\n- one\n\n## State\n\nentry one'
    says('first')
    answers('answer one')
  })

  it('sends nothing twice: only what is new goes with the next question', async () => {
    expect(await next()).toContain('Ship it')
    expect(await next()).toBeNull()
    says('second')
    notes = notes.replace('- one', '- one\n- two')
    const block = (await next())!
    expect(block).toMatch(/New since the last <head-start>[\s\S]*second[\s\S]*- two/)
    expect(block).not.toMatch(/: first|answer one|Ship it|- one|entry one/)
  })

  it('tells her every decision again when one she was told is gone', async () => {
    notes = notes.replace('- one', '- one\n- two')
    await next()
    notes = notes.replace('- one\n', '')
    const block = (await next())!
    expect(block).toContain('- two')
    expect(block).not.toContain('- one')
    expect(await next()).toBeNull()
  })

  it('is owed again when the send that carried it failed', async () => {
    expect((await heads.of(S, M))!.text).toContain('Ship it')
    expect(await next()).toContain('Ship it')
  })

  it('goes whole again after a compaction, one that ran while a question was on its way too', async () => {
    const done = { sessionId: S, seq: 1, ts: 1, event: { type: 'compaction', phase: 'done' } } as EventRow
    await next()
    hears.event({ ...done, event: { type: 'compaction', phase: 'start' } } as EventRow)
    expect(await next()).toBeNull()
    hears.event(done)
    const flying = (await heads.of(S, M))!
    hears.event(done)
    flying.heard()
    expect(await next()).toContain('Ship it')
  })

  it('goes whole again to a harness session that never heard it', async () => {
    const meta = (nativeId: string | null): void => hears.meta({ ...session(S), nativeId })
    meta(null)
    await next()
    meta('a')
    meta('a')
    expect(await next()).toBeNull()
    meta(null)
    expect(await next()).toContain('Ship it')
  })
})
