import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyBatch, STATUS_MAX_CHARS } from '@shared/contract-batch'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { sectionBody } from '@shared/notes'
import { APP_TOOLS, appPostStatus, appUpdateNotes } from './apptools'
import { hostBoardDigests } from './boardDigest'
import { openDb, Store } from './db'
import { cancelMirrors } from './mirror'
import { isPostStatusCall } from './notesPrompts'
import { SessionRegistry } from './sessions'
import { StatusSummaries, SUMMARY_WAIT_MS } from './statusSummary'

/**
 * post_status (lane S1): a status is posted as a thing happens, never
 * rewritten. One line of at most STATUS_MAX_CHARS for every thread; it stands
 * in the notes' Status section and is one `status-update` row, so the
 * board's digest, the master's timeline and every reader of the status follow
 * with no code of their own. A State note is saved whole and moves no posted status.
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

it('a post is one status row and the Status section; what the thread wrote under State stays, first line and all', async () => {
  const thread = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'implementation' })
  appUpdateNotes(registry, registry.get(thread.id)!, { section: 'State', content: 'Reading the sign-in code.\n- Branch: sign-in\n- Next: the phone' })
  appUpdateNotes(registry, registry.get(thread.id)!, { section: 'Pointers', content: 'src/auth.ts' })

  expect(post(thread.id, 'Sign-in works on the phone; fixing the slow first load.')).toBe('posted')
  expect(registry.notes.stateLine(thread.id)).toBe('Sign-in works on the phone; fixing the slow first load.')
  const text = registry.notes.read(thread.id).text
  expect(sectionBody(text, 'State')).toBe('Reading the sign-in code.\n- Branch: sign-in\n- Next: the phone')
  expect(sectionBody(text, 'Pointers')).toBe('src/auth.ts')
  expect(history(thread.id)).toEqual(['Reading the sign-in code.', 'Sign-in works on the phone; fixing the slow first load.'])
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

it("a status in the build's words is turned back once a post, with what to write instead", async () => {
  const thread = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'implementation' })
  const back = (word: string): string => `not posted: "${word}" is the project's word. Write it to the person: what they can do now that they could not, and from when. No code words.`
  expect(post(thread.id, 'Landed: the sign-in fix.')).toBe(back('Landed'))
  expect(history(thread.id)).toEqual([])
  // The next try stands, whatever it holds; the post after it is checked anew.
  expect(post(thread.id, 'The sign-in fix landed.')).toBe('posted')
  expect(post(thread.id, 'Sign-in is fixed at 6d56832.')).toBe(back('6d56832'))
  expect(post(thread.id, 'You can sign in on the phone from the next release.')).toBe('posted')
  for (const plain of ['The wetland map loads again.', 'Order 1234567 went through.']) expect(post(thread.id, plain)).toBe('posted')
  expect(post(thread.id, 'Rebasing on the new master.')).toBe(back('Rebasing'))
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

it("a master's post reaches its board head and its timeline, and a State note after a post moves no status", async () => {
  const master = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'chat' })
  registry.setMaster(master.id, true)
  const child = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'implementation', masterId: master.id })
  const digests = hostBoardDigests(registry, store, () => true)
  const detach = digests.attach()
  const board = () => digests.board(master.id, () => emptyBatch(master.id))

  expect(post(master.id, 'The search page is half built; nothing needs you.')).toBe('posted')
  // No post yet: State's first line stands for the status.
  expect(appUpdateNotes(registry, registry.get(child.id)!, { section: 'State', content: 'The results list is built.\n- Branch pushed' })).toMatch(/^notes updated/)
  const first = await board()
  expect(first.status?.line).toBe('The search page is half built; nothing needs you.')
  expect(first.digests[child.id].state).toBe('The results list is built.')

  expect(post(child.id, 'The search box filters as you type; the results list is next.')).toBe('posted')
  expect(appUpdateNotes(registry, registry.get(child.id)!, { section: 'State', content: 'Results: src/results.tsx' })).toMatch(/^notes updated/)
  expect((await board()).digests[child.id].state).toBe('The search box filters as you type; the results list is next.')
  expect(history(child.id)).toEqual(['The results list is built.', 'The search box filters as you type; the results list is next.'])
  detach()
})

it('a State note is saved whole however long its first line; with no post it stands for the status, cut at a word on the board', async () => {
  const master = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'chat' })
  registry.setMaster(master.id, true)
  const child = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'implementation', masterId: master.id })
  const digests = hostBoardDigests(registry, store, () => true)
  const detach = digests.attach()
  const long = 'Done: typecheck green; landed the fix via merge_branch after the rebase; next: the phone half and its proof'
  expect(long.length).toBeGreaterThan(STATUS_MAX_CHARS)

  expect(appUpdateNotes(registry, registry.get(child.id)!, { section: 'State', content: `${long}\n- Branch pushed` })).toMatch(/^notes updated: State replaced, now 2 lines/)
  expect(sectionBody(registry.notes.read(child.id).text, 'State')).toBe(`${long}\n- Branch pushed`)
  expect(registry.notes.stateLine(child.id)).toBe(long)
  const [row] = history(child.id)
  expect(row.length).toBeLessThanOrEqual(STATUS_MAX_CHARS)
  expect(long.startsWith(row.replace(/…$/, ''))).toBe(true)
  const digest = (await digests.board(master.id, () => emptyBatch(master.id))).digests[child.id]
  expect(digest.state).toBe(row)
  expect(digest.stateAt).toBeTypeOf('number')
  detach()
})

it('a Status section given to update_notes is a post, held to the same rules', async () => {
  const thread = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'chat' })
  const write = (content: string): string => appUpdateNotes(registry, registry.get(thread.id)!, { section: 'status', content })
  expect(write('The export works again.')).toBe('posted')
  expect(registry.notes.stateLine(thread.id)).toBe('The export works again.')
  expect(write('x'.repeat(STATUS_MAX_CHARS + 1))).toMatch(/^refused: that is/)
})

it('every thread is offered the tool, and its call reads as a note, not as other work', () => {
  expect(APP_TOOLS).toContain('mcp__app__post_status')
  expect(isPostStatusCall('mcp__app__post_status')).toBe(true)
  expect(isPostStatusCall('app.post_status')).toBe(true)
  expect(isPostStatusCall('post_status')).toBe(true)
  expect(isPostStatusCall('mcp__app__update_notes')).toBe(false)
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
