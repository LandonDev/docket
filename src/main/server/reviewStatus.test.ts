import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyBatch } from '@shared/contract-batch'
import type { AgentEvent } from '@shared/events'
import { appPostStatus, appUpdateNotes } from './apptools'
import { hostBoardDigests } from './boardDigest'
import { openDb, Store } from './db'
import { cancelMirrors } from './mirror'
import { SessionRegistry } from './sessions'

/**
 * The in-process proof of a review in the status (lane M6, reworded by lane
 * S1): a batch thread under review posts where the review stands in plain
 * words (the /council and /sol-loop skills say how: "In review: …" while it
 * runs, no scores or round counts), and with no code of its own the line
 * reaches the master's board digest (`state`) and the thread's status
 * history (its `status-update` rows), one row per post, in order, with what
 * the thread wrote under its status kept.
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
  root = await mkdtemp(join(tmpdir(), 'tc-review-'))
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

it("a thread's review reaches the master's board and its status history in plain words", async () => {
  const master = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'chat' })
  registry.setMaster(master.id, true)
  const digests = hostBoardDigests(registry, store, () => true)
  const detach = digests.attach()
  const child = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'implementation', masterId: master.id })
  const board = async () => (await digests.board(master.id, () => emptyBatch(master.id))).digests[child.id]

  // What the skills post, through the tool they name; the rest of State stays.
  appUpdateNotes(registry, registry.get(child.id)!, { section: 'State', content: 'The search page is built.\n- Branch pushed; merging after the review.' })
  const lines = [
    'In review: two reviewers are reading the change',
    'In review: fixing three things the reviewers found',
    'In review, second pass: two reviewers are reading the fixes',
    'In review, second pass: fixing two things the reviewers found',
    'Review ended with two things left, written in my final message'
  ]
  for (const line of lines) {
    expect(appPostStatus(registry, registry.get(child.id)!, { status: line })).toBe('posted')
    expect((await board()).state).toBe(line)
  }
  expect(registry.notes.read(child.id).text).toContain('- Branch pushed; merging after the review.')
  const history = registry.eventsAfter(child.id, 0).flatMap((r) => (r.event.type === 'status-update' ? [r.event.line] : []))
  expect(history).toEqual(['The search page is built.', ...lines])
  detach()
})
