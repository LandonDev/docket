import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { WORK_SETTING_KEY } from '@shared/work'
import type { WorkingOn } from '@shared/work/working'
import { openDb, Store } from './db'
import { editPaths, SessionRegistry } from './sessions'

/**
 * A Work subagent's record rides its own session row (`SessionMeta.working`, work/working.ts): the registry asks
 * Work's hook for a Work subagent alone, `refreshOwnMeta` says that row again and no root's, and the record's column
 * is the host's own (`sessions.working_json`), never on a meta.
 */

vi.mock('./drivers', () => ({ BUILT_IN_DRIVERS: {} }))

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
const working: WorkingOn = { things: [{ ref: 'r1', kind: 'sheet', effect: 'write' }] }

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-working-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  const ws = join(root, 'repo')
  await mkdir(ws)
  store.insertWorkspace({ id: 'ws1', name: 'repo', path: ws, git: false, createdAt: 1 })
  store.insertProject({ id: 'p1', workspaceId: 'ws1', name: 'app', mode: 'local', branch: null, cwd: ws, archived: false, createdAt: 1 })
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const family = async () => {
  const work = await registry.create({ scope: 'work', threadType: 'chat', workspaceId: null, provider: 'claude' })
  const kid = await registry.create({ scope: 'work', parentId: work.id, workspaceId: null, provider: 'claude' })
  const code = await registry.create({ projectId: 'p1', threadType: 'chat', provider: 'claude' })
  const codeKid = await registry.create({ projectId: 'p1', parentId: code.id, provider: 'claude' })
  return { work, kid, code, codeKid }
}

describe("a Work subagent's record on its row", () => {
  it('rides a Work subagent alone, never its root or a code thread', async () => {
    const asked: string[] = []
    registry.workingOf = (meta) => (asked.push(meta.id), working)
    const { work, kid, code, codeKid } = await family()
    expect(registry.get(kid.id)?.working).toEqual(working)
    for (const id of [work.id, code.id, codeKid.id]) expect(registry.get(id)).not.toHaveProperty('working')
    expect(new Set(asked)).toEqual(new Set([kid.id]))
  })

  it('is left off the row when the subagent keeps none', async () => {
    registry.workingOf = () => null
    const { kid } = await family()
    expect(registry.get(kid.id)).not.toHaveProperty('working')
  })

  it('says the subagent’s own row again on refreshOwnMeta, and no root’s', async () => {
    let now: WorkingOn | null = null
    registry.workingOf = () => now
    const { work, kid } = await family()
    const heard: SessionMeta[] = []
    registry.onMeta((meta) => void heard.push(meta))
    now = working
    registry.refreshOwnMeta([kid.id, 'gone'])
    expect(heard.map((m) => [m.id, m.working])).toEqual([[kid.id, working]])
    expect(heard.some((m) => m.id === work.id)).toBe(false)
  })
})

describe('the record’s column', () => {
  it('keeps what the keeper writes, reads null for a row with none, and is never on the meta', async () => {
    const { kid } = await family()
    expect(store.sessionWorking(kid.id)).toBeNull()
    store.setSessionWorking(kid.id, '[{"ref":"r1"}]')
    expect(store.sessionWorking(kid.id)).toBe('[{"ref":"r1"}]')
    expect(JSON.stringify(store.getSession(kid.id))).not.toContain('r1')
    store.setSessionWorking(kid.id, null)
    expect(store.sessionWorking(kid.id)).toBeNull()
    expect(store.sessionWorking('none')).toBeNull()
  })
})

describe("a harness's own edits", () => {
  it('tells Work the paths of an edit whose result landed clean, and nothing for a failed one or a shell', async () => {
    const { kid } = await family()
    const told: [string, string[]][] = []
    registry.harnessEdited = (id, paths) => void told.push([id, paths])
    registry.append(kid.id, { type: 'tool-call', callId: 'c1', name: 'Write', input: { file_path: '/w/Plan.md', content: 'x' } })
    registry.append(kid.id, { type: 'tool-call', callId: 'c2', name: 'Edit', input: { file_path: '/w/Fail.md' } })
    registry.append(kid.id, { type: 'tool-call', callId: 'c3', name: 'Bash', input: { command: 'echo hi > /w/x.md' } })
    registry.append(kid.id, { type: 'tool-result', callId: 'c2', output: 'no match', isError: true })
    registry.append(kid.id, { type: 'tool-result', callId: 'c3', output: '', isError: false })
    registry.append(kid.id, { type: 'tool-result', callId: 'c1', output: 'ok', isError: false })
    expect(told).toEqual([[kid.id, ['/w/Plan.md']]])
  })
})

describe('the paths an edit names (editPaths)', () => {
  it("reads Claude's edit tools by their path and Codex's patch by each change, a deletion left out", () => {
    expect(editPaths('Write', { file_path: '/a.md' })).toEqual(['/a.md'])
    expect(editPaths('MultiEdit', { file_path: '/b.md', edits: [] })).toEqual(['/b.md'])
    expect(editPaths('NotebookEdit', { notebook_path: '/n.ipynb' })).toEqual(['/n.ipynb'])
    expect(editPaths('apply_patch', [{ path: '/c.md', kind: { type: 'update' } }, { path: '/d.md', kind: { type: 'delete' } }, { path: '/e.md', kind: 'add' }])).toEqual(['/c.md', '/e.md'])
    expect(editPaths('Bash', { command: 'x' })).toEqual([])
    expect(editPaths('Write', { path: 1 })).toEqual([])
    expect(editPaths('apply_patch', { changes: 'x' })).toEqual([])
  })
})
