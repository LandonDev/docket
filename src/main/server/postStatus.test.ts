import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyBatch, STATUS_MAX_CHARS } from '@shared/contract-batch'
import type { AgentEvent } from '@shared/events'
import { POST_STATUS_DESCRIPTION, POST_STATUS_PARAMS, sectionBody } from '@shared/notes'
import { APP_TOOLS, appPostStatus, appUpdateNotes } from './apptools'
import { hostBoardDigests } from './boardDigest'
import { openDb, Store } from './db'
import { cancelMirrors } from './mirror'
import { isPostStatusCall, NOTES_MECHANICS, STATUS_BACK_LINE, STATUS_STALE_LINE, WORK_NOTES_MECHANICS } from './notesPrompts'
import { MASTER_MECHANICS } from './orchestration'
import { SessionRegistry } from './sessions'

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

it('every thread is offered the tool, and its call reads as a note, not as other work', () => {
  expect(APP_TOOLS).toContain('mcp__app__post_status')
  expect(isPostStatusCall('mcp__app__post_status')).toBe(true)
  expect(isPostStatusCall('app.post_status')).toBe(true)
  expect(isPostStatusCall('post_status')).toBe(true)
  expect(isPostStatusCall('mcp__app__update_notes')).toBe(false)
})

it('the words about a status ask for a post in plain words, never a rewrite at every wake', () => {
  // Where every harness reads how a status is worded: the banned words, one good line and one bad one.
  for (const word of ['lane codes', 'shas', 'counts of threads', 'review rounds', "'landed'", "'gate'", "'green'", "'rebase'", 'what is left', 'Good: ', 'Bad: ']) expect(POST_STATUS_DESCRIPTION).toContain(word)
  expect(POST_STATUS_PARAMS.status).toContain(String(STATUS_MAX_CHARS))
  for (const text of [NOTES_MECHANICS, WORK_NOTES_MECHANICS]) expect(text).toContain('Its first line is your status: post_status sets it')
  for (const line of [STATUS_STALE_LINE, STATUS_BACK_LINE]) {
    expect(line).toContain('post_status')
    expect(line).toContain('post nothing')
    expect(line).not.toMatch(/rewrite|update_notes/)
  }
  expect(MASTER_MECHANICS).toContain('You are his one account of this batch.')
  // Posted whenever the picture changes, not only at milestones, and never one a wake.
  expect(MASTER_MECHANICS).toContain('Post when the picture changes')
  expect(MASTER_MECHANICS).toContain('not only at\nmilestones, not at every wake: post_status, one plain sentence')
  expect(MASTER_MECHANICS).not.toMatch(/rewrite your status|At every wake/)
})
