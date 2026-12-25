/**
 * The project block's read (sessions.ts `contextOf`, db.ts `rootsOfProject`): it takes a project's root threads alone,
 * and the block reads byte for byte as it did when every subagent came with them. Deleting a project still finds them.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import type { CheckpointStore } from './checkpoint'
import type { DriverCtx } from './drivers/types'

const sends = new Map<string, string>()
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx) => ({
        send: async (text: string) => {
          sends.set(ctx.session.id, text)
          ctx.emit({ type: 'status', status: 'running' })
        },
        whisper: async () => true,
        interrupt: () => {},
        dispose: async () => {}
      })
    }
  }
}))

const NOW = Date.UTC(2026, 0, 2)
const HOUR = 3_600_000
let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry

const insert = (id: string, hoursAgo: number, over: Partial<SessionMeta> = {}): void =>
  store.insertSession({
    id, parentId: null, projectId: 'p', workspaceId: 'w', threadType: 'implementation', planPath: null, provider: 'claude', model: 'claude-opus-5-6',
    reasoning: 'high', agentType: 'implementer', title: `Thread ${id}`, cwd: root, status: 'idle', pinned: false, archived: false, fast: false,
    ultrafast: false, context1m: false, busySince: null, pausedAt: null, frozenActiveElapsed: null, threadRules: null, permission: 'auto',
    nativeId: null, createdAt: 1, updatedAt: NOW - hoursAgo * HOUR, ...over
  } as unknown as SessionMeta)
const job = (workspaceId: string): Partial<SessionMeta> => ({ linkFrom: { host: 'h', workspaceId, by: 'thread', projectSector: 'cosmic' } })

async function open(): Promise<void> {
  sends.clear()
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  registry.setPlaybook(null, { lines: [], floor: 'off' })
  registry.checkpoints = { ensure: async () => {} } as unknown as CheckpointStore
  store.insertWorkspace({ id: 'w', name: 'W', path: root, git: false, createdAt: 1 })
  for (const id of ['p', 'other']) store.insertProject({ id, workspaceId: 'w', name: id, mode: 'local', branch: null, cwd: root, archived: false, createdAt: 1 })
  insert('reader', 0)
  insert('batch-reader', 0, { masterId: 'master' })
  insert('job-reader', 0, job('a'))
  insert('master', 1, { isMaster: true })
  insert('batch-mate', 1, { masterId: 'master' })
  insert('job-a', 2, job('a'))
  insert('job-b', 2, job('b'))
  insert('work', 2, { scope: 'work' })
  insert('archived', 3, { archived: true })
  // One moment for nine threads, more than the block has lines left for: the order of the rows alone says which it names.
  for (const id of ['t9', 't1', 't8', 't2', 't7', 't3', 't6', 't4', 't5']) insert(id, 4)
  insert('cold', 5, { archived: true })
  insert('oldest', 6)
  // None of these is ever named or counted, though each is newer than what is.
  insert('elsewhere', 0, { projectId: 'other' })
  insert('sister', 0)
  insert('moved', 0)
  db.exec(`UPDATE sessions SET sister_of = 'master' WHERE id = 'sister'; UPDATE sessions SET moved_to = 'far' WHERE id = 'moved'`)
  for (const parentId of ['reader', 'master', 'batch-mate', 'job-a', 'archived', 't1']) {
    insert(`${parentId}-child`, 0, { parentId })
    insert(`${parentId}-batch-child`, 0, { parentId, masterId: 'master' })
  }
  store.moveToCold('cold')
}
async function shut(): Promise<void> {
  await registry.close()
  db.close()
  for (const end of ['', '-wal', '-shm']) await rm(join(root, `test.db${end}`), { force: true })
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  root = await mkdtemp(join(tmpdir(), 'tc-project-block-'))
  await open()
})
afterEach(async () => {
  await shut()
  vi.useRealTimers()
  await rm(root, { recursive: true, force: true })
})

/** Each reader's block: what a plain thread and a job's thread read of a repo they opened, then two first messages. */
async function blocks(): Promise<Record<string, string>> {
  const got: Record<string, string> = {}
  const cut = (text = ''): string => text.match(/<project-context>[\s\S]*<\/project-context>/)?.[0] ?? ''
  for (const id of ['elsewhere', 'job-reader']) got[id] = cut(registry.repoBriefOf(id, { projectId: 'p', cwd: root } as Parameters<SessionRegistry['repoBriefOf']>[1]))
  for (const id of ['reader', 'batch-reader']) {
    await registry.send(id, 'hello')
    got[id] = cut(sends.get(id))
  }
  return got
}
const named = (block: string): string[] => [...block.matchAll(/"Thread ([^"]+)"/g)].map((m) => m[1])
const older = (block: string): number => Number(block.match(/…and (\d+) older/)?.[1])

it('the block reads byte for byte as it did with every subagent read, for each kind of reader', async () => {
  const now = await blocks()
  await shut()
  await open()
  const every = vi.spyOn(store, 'rootsOfProject').mockImplementation((id) => store.sessionsOfProject(id))
  const before = await blocks()
  expect(every).toHaveBeenCalledTimes(4)
  expect(every.mock.results[0].value.filter((s: SessionMeta) => s.parentId)).toHaveLength(12)
  expect(now).toEqual(before)

  // And it says what it should: no fenced thread to a plain reader, no batch-mate to a batch's, no other job's to a
  // job's; ties in row order; the archived and the cold in the count.
  expect(named(now.reader)).toEqual(['batch-reader', 'master', 'batch-mate', 'archived', 't9', 't1', 't8', 't2'])
  expect(older(now.reader)).toBe(7)
  expect(named(now['batch-reader'])).toEqual(['reader', 'archived', 't9', 't1', 't8', 't2', 't7', 't3'])
  expect(older(now['batch-reader'])).toBe(5)
  expect(named(now['job-reader'])).toContain('job-a')
  expect(named(now['job-reader'])).not.toContain('job-b')
  expect(named(now.elsewhere)).toEqual(['reader', 'batch-reader', 'master', 'batch-mate', 'archived', 't9', 't1', 't8'])
})

it('a first message reads no subagent’s row', async () => {
  const every = vi.spyOn(store, 'sessionsOfProject')
  const roots = vi.spyOn(store, 'rootsOfProject')
  await registry.send('reader', 'hello')
  expect(every).not.toHaveBeenCalled()
  expect(roots).toHaveBeenCalledTimes(1)
  const rows = roots.mock.results[0].value as SessionMeta[]
  expect(rows.map((s) => s.id)).toEqual(store.sessionsOfProject('p').filter((s) => !s.parentId).map((s) => s.id))
})

it('deleting the project still takes its subagents', async () => {
  expect(store.sessionsOfProject('p').filter((s) => s.parentId)).toHaveLength(12)
  await registry.deleteProject('p')
  expect(store.sessionsOfProject('p')).toEqual([])
  expect(db.prepare(`SELECT id FROM sessions WHERE parent_id IS NOT NULL`).all()).toEqual([])
})
