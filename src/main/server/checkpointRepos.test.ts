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

const shown = async (r = repos) => (await r.status('s1', true)).files.map((f) => f.relative).sort()
const send = (by = 's1') => repos.ensure(by, row.cwd)
const status = (value: string, by?: string) => observe({ type: 'status', status: value }, by)

it("tells his changes from a shell's or Codex's, whatever begins and ends a turn there", async () => {
  const one = repo('one')
  const put = (name: string) => writeFileSync(join(one.cwd, name), `${name}\n`)
  await status('starting')
  await send()
  row.openedRepos = [one]
  await repos.opened('s1', one.linkId, one.cwd)
  // A message into the live turn after a write no tool names.
  put('steered.ts')
  await send()
  // A helper that outlives the turn, and ends with nobody else at work.
  await status('running', 'h1')
  await status('idle')
  put('helper.ts')
  await status('idle', 'h1')
  // Between turns, his. A queued send has not begun.
  put('his.ts')
  await status('queued')
  put('his-too.ts')
  await status('starting')
  await send()
  await status('idle')
  // A turn the harness starts by itself, with no send.
  await status('running')
  put('woken.ts')
  await send()
  await status('idle')
  await vi.waitFor(async () => expect(await shown()).toEqual(['helper.ts', 'steered.ts', 'woken.ts']))
  await repos.undo('s1', null, true)
  expect(readdirSync(one.cwd).filter((n) => n.endsWith('.ts')).sort()).toEqual(['a.ts', 'his-too.ts', 'his.ts'])
})

it('leaves him what he changes while the thread is paused, and lets a send wait for the look before the first write', async () => {
  const one = repo('one')
  row.openedRepos = [one]
  await status('starting')
  await send()
  writeFileSync(join(one.cwd, 'theirs.ts'), '1\n')
  // His Pause: the registry writes the row past its listeners, and the harness's own end is dropped.
  await repos.edge('s1', 'paused')
  writeFileSync(join(one.cwd, 'his.ts'), 'mine\n')
  // Resume: the status begins the turn, and the send behind it waits for the same look.
  void repos.edge('s1', 'running')
  await send()
  writeFileSync(join(one.cwd, 'more.ts'), '2\n')
  await status('idle')
  await vi.waitFor(async () => expect(await shown()).toEqual(['more.ts', 'theirs.ts']))
  await repos.undo('s1', null, true)
  expect(readFileSync(join(one.cwd, 'his.ts'), 'utf8')).toBe('mine\n')
})

it('holds nothing of a Resume or a helper whose turn never opened', async () => {
  const one = repo('one')
  row.openedRepos = [one]
  await send()
  await status('running')
  await repos.edge('s1', 'paused')
  // Resume, and the harness never boots: no status follows. A helper stands down the same way.
  await send()
  await send('h1')
  writeFileSync(join(one.cwd, 'his.ts'), 'mine\n')
  await send()
  await status('running')
  writeFileSync(join(one.cwd, 'theirs.ts'), '1\n')
  await status('idle')
  // A Continue that stood down, his edit, then a message within the minute: its `starting` looks again.
  await send()
  writeFileSync(join(one.cwd, 'his-too.ts'), 'mine\n')
  await status('starting')
  await send()
  await status('idle')
  await vi.waitFor(async () => expect(await shown()).toEqual(['theirs.ts']))
})

it('takes a turn that begins at the heels of another for a new one', async () => {
  const one = repo('one')
  row.openedRepos = [one]
  await send()
  writeFileSync(join(one.cwd, 'first.ts'), '1\n')
  // None awaited: the settle's git reads are still out as the next turn starts.
  const all = [observe({ type: 'turn-complete' }), status('idle'), status('starting'), send()]
  await Promise.all(all)
  writeFileSync(join(one.cwd, 'second.ts'), '2\n')
  await status('idle')
  await vi.waitFor(async () => expect(await shown()).toEqual(['first.ts', 'second.ts']))
})

it('keeps his changes his across a restart, and gives a turn the restart cut what it left', async () => {
  const [one, two] = [repo('one'), repo('two')]
  row.openedRepos = [one]
  await send()
  await status('idle')
  const restart = (rowNow: SessionMeta) => new RepoCheckpoints(turns, new CheckpointStore(join(root, 'checkpoints')), (id) => (id === 's1' ? rowNow : null))
  // At rest when the host went down: a file he makes after it is his.
  writeFileSync(join(one.cwd, 'his.ts'), 'mine\n')
  repos = restart(row)
  // A master that watches its batch is at rest, whatever the resume ledger holds of it.
  await repos.cut([{ id: 's1', status: 'watching' }])
  await send()
  await status('idle')
  expect(await shown()).toEqual([])
  // Cut in a turn.
  row.openedRepos = [one, two]
  await repos.opened('s1', two.linkId, two.cwd)
  await send()
  writeFileSync(join(two.cwd, 'cut.ts'), 'theirs\n')
  repos = restart(row)
  await repos.cut([{ id: 's1', status: 'running' }])
  await send()
  await status('idle')
  await vi.waitFor(async () => expect(await shown()).toEqual(['cut.ts']))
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
