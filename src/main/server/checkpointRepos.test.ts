import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { EventRow, SessionMeta, SessionRepo } from '@shared/events'
import { CheckpointStore, inHeadMany, listTracked } from './checkpoint'
import { checkpointRow, checkpointThread, RepoCheckpoints } from './checkpointRepos'
import { CheckpointTurns } from './checkpointTurns'

let root: string, row: SessionMeta, helper: SessionMeta, pushed: string[], turns: CheckpointTurns, repos: RepoCheckpoints
const repo = (name: string, mode: 'read' | 'write' = 'write'): SessionRepo => {
  const cwd = join(root, name)
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args])
  git('init', '-q', name)
  writeFileSync(join(cwd, 'a.ts'), 'one\n')
  git('-C', name, 'add', '-A')
  git('-C', name, 'commit', '-qm', 'first')
  return { linkId: name, workspaceId: name, projectId: null, sector: 'job', base: cwd, target: 'main', cwd, mode, branch: mode === 'write' ? 'b' : null }
}
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-repo-undo-')))
  row = { id: 's1', cwd: join(root, 'job'), scope: 'work', openedRepos: [] } as unknown as SessionMeta
  pushed = []
  helper = { id: 'h1', parentId: 's1', cwd: join(root, 'job'), scope: 'work' } as unknown as SessionMeta
  const get = (id: string) => (id === 's1' ? row : id === 'h1' ? helper : null)
  const store = new CheckpointStore(join(root, 'checkpoints'))
  turns = new CheckpointTurns({
    store, session: (id) => checkpointRow(id, get), listTracked, inHeadMany,
    push: (id) => pushed.push(checkpointThread(id))
  })
  repos = new RepoCheckpoints(turns, store, get)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const observe = (event: object, sessionId = 's1') => repos.observe({ sessionId, seq: 1, ts: 1, event } as unknown as EventRow)
const wrote = (path: string, by?: string) => observe({ type: 'tool-call', callId: 'c', name: 'Edit', input: { file_path: path } }, by)

it('lists and undoes what a job thread changed in the repos it opened to change, and nothing of the job (rows 42, 52)', async () => {
  const [one, two, read] = [repo('one'), repo('two'), repo('look', 'read')]
  const job = repo('job')
  row.openedRepos = [one, two, read]
  await repos.ensure('s1', row.cwd)
  // By a tool, by the shell, and a file of the job.
  writeFileSync(join(one.cwd, 'a.ts'), 'changed\n')
  await wrote(join(one.cwd, 'a.ts'))
  writeFileSync(join(two.cwd, 'new.ts'), 'made\n')
  writeFileSync(join(job.cwd, 'a.ts'), 'job\n')
  await wrote(join(job.cwd, 'a.ts'))
  await observe({ type: 'turn-complete' })
  expect((await repos.status('s1', true)).files.map((f) => f.path).sort()).toEqual([join(one.cwd, 'a.ts'), join(two.cwd, 'new.ts')])
  expect(new Set(pushed)).toEqual(new Set(['s1']))
  expect((await repos.undo('s1', join(two.cwd, 'new.ts'), true)).files.map((f) => f.relative)).toEqual(['a.ts'])
  expect(existsSync(join(two.cwd, 'new.ts'))).toBe(false)
  expect((await repos.undo('s1', null, true)).files).toEqual([])
  expect(readFileSync(join(one.cwd, 'a.ts'), 'utf8')).toBe('one\n')
  expect(readFileSync(join(job.cwd, 'a.ts'), 'utf8')).toBe('job\n')
})

it("counts a repo opened in the middle of a turn, beside a code thread's own checkout", async () => {
  const own = repo('job')
  row = { ...row, scope: undefined, openedRepos: [] } as unknown as SessionMeta
  await repos.ensure('s1', own.cwd)
  const one = repo('one')
  row.openedRepos = [one]
  await repos.opened('s1', one.linkId, one.cwd)
  writeFileSync(join(one.cwd, 'a.ts'), 'x\n')
  writeFileSync(join(own.cwd, 'a.ts'), 'y\n')
  await observe({ type: 'turn-complete' })
  expect((await repos.status('s1', true)).files).toHaveLength(2)
  expect((await repos.keep('s1', null, true)).files).toEqual([])
  expect(readFileSync(join(one.cwd, 'a.ts'), 'utf8')).toBe('x\n')
})

it("keeps a helper's edits in the repo its thread opened, across that thread's next send", async () => {
  const one = repo('one')
  row.openedRepos = [one]
  await repos.ensure('s1', row.cwd)
  writeFileSync(join(one.cwd, 'a.ts'), 'helped\n')
  await wrote(join(one.cwd, 'a.ts'), 'h1')
  await observe({ type: 'turn-complete' }, 'h1')
  await repos.ensure('s1', row.cwd)
  expect((await repos.status('s1', true)).files.map((f) => f.relative)).toEqual(['a.ts'])
  // Not the helper's to undo, nor the job folder's files through it.
  expect((await repos.status('h1', true)).files).toEqual([])
  await repos.undo('s1', null, true)
  expect(readFileSync(join(one.cwd, 'a.ts'), 'utf8')).toBe('one\n')
})

it('claims what a shell or Codex wrote before a message into the live turn, and takes his own edits as his between turns', async () => {
  const one = repo('one')
  row.openedRepos = [one]
  await repos.opened('s1', one.linkId, one.cwd)
  await repos.ensure('s1', row.cwd)
  // No tool names these: a formatter's write in his thread, then one by a helper still at work.
  writeFileSync(join(one.cwd, 'a.ts'), 'by shell\n')
  await repos.ensure('s1', row.cwd)
  await observe({ type: 'turn-complete' })
  await repos.ensure('h1', helper.cwd)
  writeFileSync(join(one.cwd, 'b.ts'), 'by a helper\n')
  await repos.ensure('s1', row.cwd)
  await observe({ type: 'turn-complete' }, 'h1')
  await observe({ type: 'turn-complete' })
  expect((await repos.status('s1', true)).files.map((f) => f.relative).sort()).toEqual(['a.ts', 'b.ts'])
  // At rest, a file he makes there is his: the next send keeps it out of Undo.
  writeFileSync(join(one.cwd, 'his.ts'), 'mine\n')
  await repos.ensure('s1', row.cwd)
  await observe({ type: 'turn-complete' })
  await repos.undo('s1', null, true)
  expect(readFileSync(join(one.cwd, 'a.ts'), 'utf8')).toBe('one\n')
  expect(existsSync(join(one.cwd, 'b.ts'))).toBe(false)
  expect(readFileSync(join(one.cwd, 'his.ts'), 'utf8')).toBe('mine\n')
  // A host that restarted mid-turn has seen no end of it: what stands there is the thread's.
  await repos.ensure('s1', row.cwd)
  writeFileSync(join(one.cwd, 'a.ts'), 'before the restart\n')
  const again = new RepoCheckpoints(turns, new CheckpointStore(join(root, 'checkpoints')), (id) => (id === 's1' ? row : null))
  await again.ensure('s1', row.cwd)
  await again.observe({ sessionId: 's1', seq: 2, ts: 2, event: { type: 'turn-complete' } } as unknown as EventRow)
  // The host answers what it last read at once and reads again behind it (heldAnswer.ts).
  await vi.waitFor(async () => expect((await again.status('s1', true)).files.map((f) => f.relative)).toEqual(['a.ts']))
})

it('never guesses which repo a name means, and answers an older window for the thread’s own checkout alone', async () => {
  const [one, two, own] = [repo('one'), repo('two'), repo('job')]
  row.openedRepos = [one, two]
  await repos.ensure('s1', own.cwd)
  for (const r of [one, two, own]) writeFileSync(join(r.cwd, 'a.ts'), 'changed\n')
  await observe({ type: 'turn-complete' })
  await expect(repos.undo('s1', 'a.ts', true)).rejects.toThrow('More than one repo')
  expect((await repos.undo('s1', 'gone.ts', true)).files).toHaveLength(2)
  expect((await repos.status('s1')).files.map((f) => f.path)).toEqual([join(own.cwd, 'a.ts')])
  // A copy to read alone brings none of the job's files.
  row.openedRepos = [repo('look', 'read')]
  expect((await repos.status('s1', true)).files).toEqual([])
  expect((await repos.undo('s1', null, true)).files).toEqual([])
  expect(readFileSync(join(own.cwd, 'a.ts'), 'utf8')).toBe('changed\n')
})

it('drops every checkpoint of a thread the sweep archives', async () => {
  const own = repo('job')
  row.openedRepos = [repo('one')]
  await repos.ensure('s1', own.cwd)
  expect(readdirSync(join(root, 'checkpoints')).sort()).toEqual(['s1', 's1@one'])
  await repos.discard('s1')
  expect(readdirSync(join(root, 'checkpoints'))).toEqual([])
})
