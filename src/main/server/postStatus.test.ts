import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyBatch, STATUS_MAX_CHARS } from '@shared/contract-batch'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { POST_STATUS_DESCRIPTION, POST_STATUS_PARAMS, sectionBody } from '@shared/notes'
import { APP_TOOLS, appPostStatus, appUpdateNotes } from './apptools'
import { hostBoardDigests } from './boardDigest'
import { openDb, Store } from './db'
import { cancelMirrors } from './mirror'
import { isPostStatusCall, NOTES_MECHANICS, STATUS_BACK_LINE, STATUS_STALE_LINE, WORK_NOTES_MECHANICS } from './notesPrompts'
import { MASTER_MECHANICS } from './orchestration'
import { SessionRegistry } from './sessions'
import { StatusSummaries, SUMMARY_WAIT_MS } from './statusSummary'

/**
 * post_status (lane S1): a status is posted as a thing happens, never
 * rewritten. One line of at most STATUS_MAX_CHARS for every thread; it takes
 * the first line of State's place and is one `status-update` row, so the
 * board's digest, the master's timeline and every reader of State follow
 * with no code of their own; update_notes on State still moves the line.
 */

vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: { emit: (e: AgentEvent) => void }) => ({ send: async () => {}, interrupt: () => {}, dispose: async () => {}, emit: ctx.emit })
    }
  }
}))

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-post-status-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  const ws = join(root, 'repo')
  await mkdir(ws)
  store.insertWorkspace({ id: 'ws1', name: 'repo', path: ws, git: false, createdAt: 1 })
  store.insertProject({ id: 'p1', workspaceId: 'ws1', name: 'app', mode: 'local', branch: 'master', cwd: ws, archived: false, createdAt: 1 })
})
afterEach(async () => {
  await registry.close()
  cancelMirrors()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const history = (id: string): string[] => registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'status-update' ? [r.event.line] : []))
const post = (id: string, status: string): string => appPostStatus(registry, registry.get(id)!, { status })

it('a post is one status row and the first line of State; what the thread wrote under it stays', async () => {
  const thread = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'implementation' })
  appUpdateNotes(registry, registry.get(thread.id)!, { section: 'State', content: 'Reading the sign-in code.\n- Branch: sign-in\n- Next: the phone' })
  appUpdateNotes(registry, registry.get(thread.id)!, { section: 'Pointers', content: 'src/auth.ts' })

  expect(post(thread.id, 'Sign-in works on the phone; fixing the slow first load.')).toBe('posted')
  expect(registry.notes.stateLine(thread.id)).toBe('Sign-in works on the phone; fixing the slow first load.')
  const text = registry.notes.read(thread.id).text
  expect(sectionBody(text, 'State')).toBe('Sign-in works on the phone; fixing the slow first load.\n- Branch: sign-in\n- Next: the phone')
  expect(sectionBody(text, 'Pointers')).toBe('src/auth.ts')
  expect(history(thread.id)).toEqual(['Reading the sign-in code.', 'Sign-in works on the phone; fixing the slow first load.'])
})

it('a thread with no notes yet posts its first status', async () => {
  const thread = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'chat' })
  expect(post(thread.id, 'Looking for where the export breaks.')).toBe('posted')
  expect(registry.notes.stateLine(thread.id)).toBe('Looking for where the export breaks.')
  expect(history(thread.id)).toEqual(['Looking for where the export breaks.'])
})

it('the line it already has posts nothing, and a post is kept as one plain line', async () => {
  const thread = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'chat' })
  expect(post(thread.id, '- The export is fixed;\n  writing its test.')).toBe('posted')
  expect(history(thread.id)).toEqual(['The export is fixed; writing its test.'])
  expect(post(thread.id, 'The export is fixed; writing its test.')).toBe('not posted: that is already your status.')
  expect(post(thread.id, '## The export is fixed; writing its test.')).toBe('not posted: that is already your status.')
  expect(history(thread.id)).toHaveLength(1)
  expect(post(thread.id, '   ')).toMatch(/^refused/)
})

it('a status over the cap is refused with the limit and writes nothing, for a thread and for a master', async () => {
  const thread = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'implementation' })
  const master = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'chat' })
  registry.setMaster(master.id, true)
  const long = `The sign-in screen is built ${'and more words '.repeat(9)}`.trim()
  expect(long.length).toBeGreaterThan(STATUS_MAX_CHARS)
  for (const id of [thread.id, master.id]) {
    expect(post(id, long)).toBe(`refused: that is ${long.length} characters; a status is one sentence of at most 100.`)
    expect(history(id)).toEqual([])
    expect(post(id, 'x'.repeat(STATUS_MAX_CHARS))).toBe('posted')
  }
})

it("update_notes on State still moves the status, and a master's post reaches its board head and its timeline", async () => {
  const master = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'chat' })
  registry.setMaster(master.id, true)
  const child = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'implementation', masterId: master.id })
  const digests = hostBoardDigests(registry, store, () => true)
  const detach = digests.attach()
  const board = () => digests.board(master.id, () => emptyBatch(master.id))

  expect(post(master.id, 'The search page is half built; nothing needs you.')).toBe('posted')
  expect(post(child.id, 'The search box filters as you type; the results list is next.')).toBe('posted')
  const first = await board()
  expect(first.status?.line).toBe('The search page is half built; nothing needs you.')
  expect(first.digests[child.id].state).toBe('The search box filters as you type; the results list is next.')

  expect(appUpdateNotes(registry, registry.get(child.id)!, { section: 'State', content: 'The results list is built.\n- Branch pushed' })).toMatch(/^notes updated/)
  expect((await board()).digests[child.id].state).toBe('The results list is built.')
  expect(history(child.id)).toEqual(['The search box filters as you type; the results list is next.', 'The results list is built.'])
  detach()
})

it("a batch thread's State line is held to the cap like a master's: refused through update_notes, cut at a word from his panel, and the board agrees", async () => {
  const master = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'chat' })
  registry.setMaster(master.id, true)
  const child = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'implementation', masterId: master.id })
  const digests = hostBoardDigests(registry, store, () => true)
  const detach = digests.attach()
  const board = () => digests.board(master.id, () => emptyBatch(master.id))
  const long = 'Done: typecheck green; landed the fix via merge_branch after the rebase; next: the phone half and its proof'
  expect(long.length).toBeGreaterThan(STATUS_MAX_CHARS)

  // The model's rewrite of State is refused with the limit, as a master's is.
  expect(appUpdateNotes(registry, registry.get(child.id)!, { section: 'State', content: `${long}\n- Branch pushed` })).toBe(
    `refused: your status, the first line of State, is ${long.length} characters; make it one sentence of at most ${STATUS_MAX_CHARS}, and post it with post_status.`
  )
  expect(history(child.id)).toEqual([])

  // His panel's edit is never refused: the notes keep it whole, the row and the board cut it at a word, with the row's time.
  registry.notes.write(child.id, `## State\n${long}\n`, Date.now(), 'person')
  expect(registry.notes.stateLine(child.id)).toBe(long)
  const [row] = history(child.id)
  expect(row.length).toBeLessThanOrEqual(STATUS_MAX_CHARS)
  expect(long.startsWith(row.replace(/…$/, ''))).toBe(true)
  const digest = (await board()).digests[child.id]
  expect(digest.state).toBe(row)
  expect(digest.stateAt).toBeTypeOf('number')
  detach()
})

it('every thread is offered the tool, and its call reads as a note, not as other work', () => {
  expect(APP_TOOLS).toContain('mcp__app__post_status')
  expect(isPostStatusCall('mcp__app__post_status')).toBe(true)
  expect(isPostStatusCall('app.post_status')).toBe(true)
  expect(isPostStatusCall('post_status')).toBe(true)
  expect(isPostStatusCall('mcp__app__update_notes')).toBe(false)
})

it('the words about a status ask for a post in plain words, never a rewrite at every wake', () => {
  // Where every harness reads how a status is worded: the banned words, one good line and one bad one.
  for (const word of ['lane codes', 'shas', 'counts of threads', 'review rounds', "'landed'", "'gate'", "'green'", "'rebase'", 'a master: nearly every reply, what it does now and why', 'Good: ', 'Bad: ']) expect(POST_STATUS_DESCRIPTION).toContain(word)
  expect(POST_STATUS_PARAMS.status).toContain(String(STATUS_MAX_CHARS))
  for (const text of [NOTES_MECHANICS, WORK_NOTES_MECHANICS]) expect(text).toContain('Its first line is your status: post_status sets it')
  for (const line of [STATUS_STALE_LINE, STATUS_BACK_LINE]) {
    expect(line).toContain('post_status')
    expect(line).toContain(line === STATUS_STALE_LINE ? 'post it again' : 'post nothing')
    expect(line).not.toMatch(/rewrite|update_notes/)
  }
  expect(MASTER_MECHANICS).toContain('You are his one account of it.')
  // Posted at nearly every reply: what it is doing now and why, one plain sentence (the talking chapter has the rest).
  expect(MASTER_MECHANICS).toContain('post_status at nearly every reply, one plain sentence of what you are doing now and why, or what you just found')
  expect(MASTER_MECHANICS).not.toMatch(/rewrite your status|At every wake/)
})

describe('post_status with summary: <order id> (Summarize)', () => {
  const caller = { id: 'm', isMaster: true } as SessionMeta
  /** appPostStatus over a fake registry: notes in memory, postSummary answering as told. */
  function fake(answer: boolean) {
    let text = ''
    const reg = {
      notes: { read: () => ({ text }), write: vi.fn((_id: string, next: string) => void (text = next)) },
      postSummary: vi.fn((_id: string, _line: string, _order: string) => answer)
    }
    return { reg, call: (args: { status: string; summary?: string }) => appPostStatus(reg as unknown as Parameters<typeof appPostStatus>[0], caller, args) }
  }

  it('posts the summary he asked for through postSummary, with the order it names', () => {
    const { reg, call } = fake(true)
    expect(call({ status: 'Both built; the gate runs.', summary: 'a1b2c3' })).toMatch(/^posted: /)
    expect(reg.postSummary).toHaveBeenCalledWith('m', 'Both built; the gate runs.', 'a1b2c3')
    expect(reg.notes.write).not.toHaveBeenCalled()
  })

  it('with no such order standing, posts it as a plain status', () => {
    const { reg, call } = fake(false)
    expect(call({ status: 'Both built; the gate runs.', summary: 'a1b2c3' })).toBe('posted')
    expect(reg.postSummary).toHaveBeenCalledOnce()
    expect(reg.notes.write).toHaveBeenCalledOnce()
  })

  it('refuses an empty or over-long line before any summary', () => {
    const { reg, call } = fake(true)
    expect(call({ status: '   ', summary: 'a1b2c3' })).toMatch(/^refused/)
    expect(call({ status: 'x'.repeat(STATUS_MAX_CHARS + 1), summary: 'a1b2c3' })).toMatch(/^refused: that is/)
    expect(reg.postSummary).not.toHaveBeenCalled()
  })

  it("without an order, or with a blank one, never asks for one", () => {
    const { reg, call } = fake(true)
    expect(call({ status: 'Both built.' })).toBe('posted')
    expect(call({ status: 'Both built; the gate next.', summary: '' })).toBe('posted')
    expect(call({ status: 'Both built; the gate after.', summary: '  ' })).toBe('posted')
    expect(reg.postSummary).not.toHaveBeenCalled()
  })
})

describe("the registry's postSummary", () => {
  const span = { through: 5_000, count: 3 }
  const rows = (id: string) => registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'status-update' ? [r.event] : []))
  async function master() {
    const m = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'chat' })
    registry.setMaster(m.id, true)
    const posts: string[] = []
    registry.onMasterPost((id, line) => id === m.id && posts.push(line))
    return { id: m.id, posts }
  }

  it('writes one status row carrying the span, and tells the master-post listeners once', async () => {
    const { id, posts } = await master()
    const asked: [string, string][] = []
    registry.setSummaryClaim((masterId, order) => (asked.push([masterId, order]), span))
    expect(registry.postSummary(id, 'Both built; the gate runs.', 'a1b2c3')).toBe(true)
    expect(asked).toEqual([[id, 'a1b2c3']])
    expect(rows(id)).toEqual([{ type: 'status-update', line: 'Both built; the gate runs.', summary: span }])
    expect(registry.notes.stateLine(id)).toBe('Both built; the gate runs.')
    expect(posts).toEqual(['Both built; the gate runs.'])
  })

  it('writes the row even when the line is already the status: the row is what archives', async () => {
    const { id, posts } = await master()
    expect(post(id, 'Both built; the gate runs.')).toBe('posted')
    registry.setSummaryClaim(() => span)
    expect(registry.postSummary(id, 'Both built; the gate runs.', 'a1b2c3')).toBe(true)
    expect(rows(id)).toEqual([
      { type: 'status-update', line: 'Both built; the gate runs.' },
      { type: 'status-update', line: 'Both built; the gate runs.', summary: span }
    ])
    expect(posts).toEqual(['Both built; the gate runs.', 'Both built; the gate runs.'])
  })

  it('a span claimed once rides one row only: the next post is plain', async () => {
    const { id } = await master()
    let claim: typeof span | null = span
    registry.setSummaryClaim(() => claim)
    registry.postSummary(id, 'Both built; the gate runs.', 'a1b2c3')
    claim = null
    expect(post(id, 'The gate passed.')).toBe('posted')
    expect(rows(id).map((r) => r.summary ?? null)).toEqual([span, null])
  })

  it('writes nothing and answers false with no claim set, or a claim of null', async () => {
    const { id, posts } = await master()
    expect(registry.postSummary(id, 'Both built.', 'a1b2c3')).toBe(false)
    registry.setSummaryClaim(() => null)
    expect(registry.postSummary(id, 'Both built.', 'a1b2c3')).toBe(false)
    expect(rows(id)).toEqual([])
    expect(registry.notes.stateLine(id)).toBeFalsy()
    expect(posts).toEqual([])
  })

  it('a notes write that throws writes no row, tells no one, and the span does not leak into the next post', async () => {
    const { id, posts } = await master()
    registry.setSummaryClaim(() => span)
    const write = vi.spyOn(registry.notes, 'write').mockImplementationOnce(() => {
      throw new Error('the disk is full')
    })
    expect(() => registry.postSummary(id, 'Both built; the gate runs.', 'a1b2c3')).toThrow('the disk is full')
    expect(rows(id)).toEqual([])
    expect(posts).toEqual([])
    write.mockRestore()
    registry.setSummaryClaim(() => null)
    expect(post(id, 'Both built; the gate runs.')).toBe('posted')
    expect(rows(id)).toEqual([{ type: 'status-update', line: 'Both built; the gate runs.' }])
  })

  it("through post_status: the board's master status says it is a summary, until a later plain status", async () => {
    const { id } = await master()
    const digests = hostBoardDigests(registry, store, () => true)
    const detach = digests.attach()
    const board = () => digests.board(id, () => emptyBatch(id))
    expect(post(id, 'Outbox built.')).toBe('posted')
    expect((await board()).status?.summary).toBeUndefined()
    let claim: typeof span | null = span
    registry.setSummaryClaim((_m, order) => (order === 'a1b2c3' ? claim : null))
    expect(appPostStatus(registry, registry.get(id)!, { status: 'Both built; the gate runs.', summary: 'a1b2c3' })).toMatch(/^posted: /)
    expect((await board()).status).toMatchObject({ line: 'Both built; the gate runs.', summary: true })
    // A host that reads the row fresh (a restart) says the same.
    const fresh = hostBoardDigests(registry, store, () => true)
    expect((await fresh.board(id, () => emptyBatch(id))).status?.summary).toBe(true)
    expect(await fresh.lineOf(id)).toMatchObject({ summary: true })
    claim = null
    expect(post(id, 'The gate passed.')).toBe('posted')
    const after = (await board()).status
    expect(after?.line).toBe('The gate passed.')
    expect(after && 'summary' in after).toBe(false)
    detach()
  })
})

/** What the newest summary row covers up to, read from the rows as server/index.ts reads it. */
const lastSummaryOf = async (masterId: string): Promise<number> => {
  const [row] = await store.readRows(masterId, { afterSeq: 0, limit: 1, newest: true, whereSql: `json_extract(payload, '$.type') = 'status-update' AND json_extract(payload, '$.summary.through') IS NOT NULL` })
  return row?.event.type === 'status-update' ? (row.event.summary?.through ?? 0) : 0
}

/** StatusSummaries over the real registry and store, wired as server/index.ts wires it. */
function wired() {
  const sent: string[] = []
  const seen: number[] = []
  const summaries = new StatusSummaries({
    store,
    meta: (id) => registry.get(id),
    paused: (id) => registry.isTreePaused(id),
    statuses: async (masterId, after, limit) => {
      store.settleStatusTimes(masterId)
      const rows = await store.readRows(masterId, { afterSeq: 0, limit, newest: true, whereSql: `ts > ${Math.floor(after)} AND json_extract(payload, '$.type') = 'status-update' AND json_extract(payload, '$.line') != ''` })
      return rows.flatMap((row) => (row.event.type === 'status-update' ? [{ at: row.ts, line: row.event.line }] : []))
    },
    lastSummary: lastSummaryOf,
    send: (_id, text) => void sent.push(text),
    markSeen: (_id, at) => void seen.push(at),
    flush: () => store.flushEvents(),
    // Read through the global each time, so a faked clock reaches it.
    now: () => Date.now()
  })
  const off = registry.onEvent((row) => summaries.row(row))
  registry.setSummaryClaim((id, order) => summaries.claim(id, order))
  return { summaries, sent, seen, off, orderId: () => /\(order ([0-9a-z]{6})\)/.exec(sent.at(-1)!)![1] }
}
const tickMs = () => new Promise((r) => setTimeout(r, 2))

it('wired as the host wires it: the press, the answer, the archive, and a phone not told', async () => {
  const m = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'chat' })
  registry.setMaster(m.id, true)
  const { summaries, sent, seen, off, orderId } = wired()
  // What the notifier asks when the master's post goes out.
  const quiet: boolean[] = []
  const told: boolean[] = []
  registry.onMasterPost((id, _line, summary) => void (told.push(summary), summary && quiet.push(summaries.askedOnPhone(id))))
  const unread = (): boolean => registry.get(m.id)!.updatedAt > (registry.get(m.id)!.readAt ?? 0)
  registry.markRead([{ sessionId: m.id }])

  expect(post(m.id, 'Outbox built.')).toBe('posted')
  await tickMs()
  expect(post(m.id, 'Search built.')).toBe('posted')
  // A plain post marks nothing: a master posts at nearly every reply.
  expect(unread()).toBe(false)
  const newest = registry.eventsAfter(m.id, 0).at(-1)!.ts
  await summaries.ask(m.id, { kind: 'key', keyId: 'phone', owner: true })
  expect(sent).toHaveLength(1)
  expect(appPostStatus(registry, registry.get(m.id)!, { status: 'Both built; the gate runs.', summary: orderId() })).toMatch(/^posted: /)
  expect(await summaries.state(m.id)).toEqual({ through: newest })
  expect(seen).toEqual([newest])
  // The summary he asked for is news: it reads unread until he looks.
  expect(unread()).toBe(true)
  await tickMs()
  expect(post(m.id, 'The gate passed.')).toBe('posted')
  // The summary alone is told, and quietly: he asked for it on the phone. A plain post tells no one.
  expect(told).toEqual([false, false, true, false])
  expect(quiet).toEqual([true])
  expect(history(m.id)).toEqual(['Outbox built.', 'Search built.', 'Both built; the gate runs.', 'The gate passed.'])
  // A restart reads the edge from the rows.
  const again = new StatusSummaries({ store, meta: (id) => registry.get(id), paused: () => false, statuses: async () => [], lastSummary: lastSummaryOf, send: () => {}, markSeen: () => {} })
  expect(await again.state(m.id)).toEqual({ through: newest })
  off()
})

it('wired: an order that lapsed is answered late, after a second press: no claim, a plain status, nothing archived; the second order archives', async () => {
  const m = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'chat' })
  registry.setMaster(m.id, true)
  const { summaries, seen, off, orderId } = wired()
  expect(post(m.id, 'Outbox built.')).toBe('posted')
  await tickMs()
  expect(post(m.id, 'Search built.')).toBe('posted')
  await summaries.ask(m.id, { kind: 'owner' })
  const a = orderId()
  // A's wait runs out; the master posts once more; he presses again.
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.now() + SUMMARY_WAIT_MS + 1_000)
    expect(post(m.id, 'The gate passed.')).toBe('posted')
    const newest = registry.eventsAfter(m.id, 0).at(-1)!.ts
    await summaries.ask(m.id, { kind: 'owner' })
    const b = orderId()
    expect(b).not.toBe(a)
    expect(appPostStatus(registry, registry.get(m.id)!, { status: 'Late answer to the first.', summary: a })).toBe('posted')
    expect(registry.eventsAfter(m.id, 0).at(-1)!.event).toEqual({ type: 'status-update', line: 'Late answer to the first.' })
    expect((await summaries.state(m.id)).through).toBe(0)
    expect(seen).toEqual([])
    vi.setSystemTime(Date.now() + 5)
    expect(appPostStatus(registry, registry.get(m.id)!, { status: 'Three built; landing next.', summary: b })).toMatch(/^posted: /)
    // B covers the three updates up to its press; the late plain answer came after it and stays above.
    expect(registry.eventsAfter(m.id, 0).at(-1)!.event).toEqual({ type: 'status-update', line: 'Three built; landing next.', summary: { through: newest, count: 3 } })
    expect((await summaries.state(m.id)).through).toBe(newest)
    expect(seen).toEqual([newest])
  } finally {
    vi.useRealTimers()
  }
  off()
})
