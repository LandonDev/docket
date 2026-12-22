import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { EventRow, SessionMeta, SessionRepo } from '@shared/events'
import { CheckpointStore, inHeadMany, listTracked } from './checkpoint'
import { checkpointRow, checkpointThread, RepoCheckpoints } from './checkpointRepos'
import { CheckpointTurns } from './checkpointTurns'

let root: string, row: SessionMeta, pushed: string[], turns: CheckpointTurns, repos: RepoCheckpoints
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
  const get = (id: string) => (id === 's1' ? row : null)
  turns = new CheckpointTurns({
    store: new CheckpointStore(join(root, 'checkpoints')), session: (id) => checkpointRow(id, get), listTracked, inHeadMany,
    push: (id) => pushed.push(checkpointThread(id))
  })
  repos = new RepoCheckpoints(turns, get)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const observe = (event: object) => repos.observe({ sessionId: 's1', seq: 1, ts: 1, event } as unknown as EventRow)
const wrote = (path: string) => observe({ type: 'tool-call', callId: 'c', name: 'Edit', input: { file_path: path } })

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
  expect((await repos.status('s1')).files.map((f) => f.path).sort()).toEqual([join(one.cwd, 'a.ts'), join(two.cwd, 'new.ts')])
  expect(new Set(pushed)).toEqual(new Set(['s1']))
  expect((await repos.undo('s1', 'new.ts')).files.map((f) => f.relative)).toEqual(['a.ts'])
  expect(existsSync(join(two.cwd, 'new.ts'))).toBe(false)
  expect((await repos.undo('s1')).files).toEqual([])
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
  expect((await repos.status('s1')).files).toHaveLength(2)
  expect((await repos.keep('s1')).files).toEqual([])
  expect(readFileSync(join(one.cwd, 'a.ts'), 'utf8')).toBe('x\n')
})
