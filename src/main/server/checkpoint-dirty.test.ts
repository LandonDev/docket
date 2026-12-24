import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CheckpointStore, dirtyNow, inHeadMany } from './checkpoint'
import { gitDiffIndex } from './gitops'

/**
 * What a checkpoint reads of a checkout (`dirtyNow`: one git status) against the listing it read before (gitDiffIndex,
 * then ls-tree), over every state a file can be in; and what Undo does where the two part: a project inside its
 * repository, and a git that gives no answer.
 */
const roots: string[] = []
const PATH = process.env.PATH
afterEach(() => {
  process.env.PATH = PATH
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const git = (dir: string, ...args: string[]): string =>
  execFileSync('git', ['-C', dir, '-c', 'protocol.file.allow=always', ...args], { encoding: 'utf8', stdio: 'pipe' })
/** A merge, a pick or a pop that ends in conflict exits 1. */
const conflicts = (dir: string, ...args: string[]): void => expect(() => git(dir, ...args)).toThrow()
const write = (dir: string, rel: string, body: string): void => {
  mkdirSync(join(dir, rel, '..'), { recursive: true })
  writeFileSync(join(dir, rel), body)
}
const read = (dir: string, rel: string): string => readFileSync(join(dir, rel), 'utf8')

function empty(): string {
  const base = mkdtempSync(join(tmpdir(), 'tc-cp-dirty-'))
  roots.push(base)
  const repo = join(base, 'repo')
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgSign', 'false'], ['core.autocrlf', 'false']]) git(repo, 'config', key, value)
  return repo
}
function repoOf(files: Record<string, string>): string {
  const repo = empty()
  for (const [name, body] of Object.entries(files)) write(repo, name, body)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'init')
  return repo
}
const storeFor = (repo: string): CheckpointStore => new CheckpointStore(join(repo, '..', 'checkpoints'))

/** The listing as it was read before: every changed path, and which of them ls-tree finds in HEAD. */
async function before(root: string): Promise<[string, boolean][]> {
  // A path no checkpoint takes: an untracked repository inside this one, listed as a folder.
  const paths = (await gitDiffIndex(root)).files.map((f) => f.relative).filter((path) => !path.endsWith('/')).map((path) => path.replaceAll('\\', '/'))
  const head = await inHeadMany(root, paths)
  return paths.map((path) => [path, head.has(path)])
}
const both = async (root: string): Promise<[string, boolean][]> => {
  const now = [...(await dirtyNow(root))]
  expect(now).toEqual(await before(root))
  return now
}

describe('the dirty paths of a checkout, one git status against the listing it replaces', () => {
  it('nothing dirty, and a folder that is no repository', async () => {
    expect(await both(repoOf({ 'a.txt': 'a\n' }))).toEqual([])
    const plain = mkdtempSync(join(tmpdir(), 'tc-cp-plain-'))
    roots.push(plain)
    write(plain, 'a.txt', 'a\n')
    expect(await both(plain)).toEqual([])
  })

  it('no commit yet: staged, edited after staging, untracked', async () => {
    const repo = empty()
    for (const name of ['staged.txt', 'both.txt', 'un.txt']) write(repo, name, 'a\n')
    git(repo, 'add', 'staged.txt', 'both.txt')
    write(repo, 'both.txt', 'b\n')
    expect(await both(repo)).toEqual([['both.txt', false], ['staged.txt', false], ['un.txt', false]])
  })

  it('every kind of change at once, names git would quote among them', async () => {
    const odd = ['sp ace.txt', 'é ü.txt', '日本.txt', 'quo"te.txt', "apo's.txt", 'tab\tname.txt', 'new\nline.txt', ' lead', 'trail ', '-dash', ':colon', '*star', '[a]', '# hash', '1 M. N... 1', '? mark', 'u UU']
    const kept = ['edit', 'stage', 'stage-edit', 'stage-revert', 'delete', 'delete-staged', 'untrack', 'mode', 'to-link', 'move-from', 'move-staged-from', 'same']
    const repo = repoOf(Object.fromEntries([...kept, ...odd].map((name) => [name, `${name}\n`.repeat(8)])))
    for (const name of odd) write(repo, name, 'changed\n')
    for (const name of ['edit', 'stage', 'stage-edit', 'stage-revert']) write(repo, name, 'changed\n')
    git(repo, 'add', 'stage', 'stage-edit', 'stage-revert')
    write(repo, 'stage-edit', 'again\n')
    write(repo, 'stage-revert', 'stage-revert\n'.repeat(8))
    rmSync(join(repo, 'delete'))
    git(repo, 'rm', '-q', 'delete-staged')
    git(repo, 'rm', '-q', '--cached', 'untrack')
    chmodSync(join(repo, 'mode'), 0o755)
    rmSync(join(repo, 'to-link'))
    symlinkSync('edit', join(repo, 'to-link'))
    renameSync(join(repo, 'move-from'), join(repo, 'move-to'))
    git(repo, 'mv', 'move-staged-from', 'move-staged-to')
    write(repo, 'same', 'same\n'.repeat(8))
    write(repo, 'deep/er/new é.txt', 'n\n')
    write(repo, 'intent', 'n\n')
    git(repo, 'add', '-N', 'intent')
    write(repo, '.gitignore', 'ignored\n')
    write(repo, 'ignored', 'n\n')
    write(repo, '.temp-code/plan.md', 'n\n')
    write(repo, 'deep/.temp-code/plan.md', 'n\n')
    for (const [key, value] of [['core.quotePath', 'true'], ['status.renames', 'copies'], ['diff.renames', 'copies'], ['status.relativePaths', 'true'], ['status.showUntrackedFiles', 'no'], ['status.branch', 'true'], ['status.showStash', 'true']]) git(repo, 'config', key, value)
    const now = new Map(await both(repo))
    expect(now.size).toBe(kept.length - 1 + odd.length + 5)
    expect([...now].filter(([, inHead]) => !inHead).map(([path]) => path)).toEqual(['.gitignore', 'deep/er/new é.txt', 'intent', 'move-staged-to', 'move-to'])
  })

  it('files in conflict, on each side', async () => {
    const repo = repoOf({ both: 'a\n', 'ours-gone': 'a\n', 'theirs-gone': 'a\n', clean: 'a\n' })
    git(repo, 'checkout', '-q', '-b', 'other')
    for (const name of ['both', 'ours-gone', 'added']) write(repo, name, 'theirs\n')
    write(repo, 'came', 'theirs\n')
    git(repo, 'rm', '-q', 'theirs-gone')
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'theirs')
    git(repo, 'checkout', '-q', 'main')
    for (const name of ['both', 'theirs-gone', 'added']) write(repo, name, 'ours\n')
    git(repo, 'rm', '-q', 'ours-gone')
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'ours')
    conflicts(repo, 'merge', 'other')
    expect(await both(repo)).toEqual([['added', true], ['both', true], ['came', false], ['ours-gone', false], ['theirs-gone', true]])
  })

  it('submodules, moved on, dirty and new, a repository inside, a linked worktree', async () => {
    const lib = repoOf({ 'l.txt': 'l\n' })
    const repo = repoOf({ 'a.txt': 'a\n' })
    for (const name of ['moved', 'edited', 'filled', 'still']) git(repo, 'submodule', '--quiet', 'add', lib, name)
    git(repo, 'commit', '-q', '-m', 'subs')
    git(join(repo, 'moved'), '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'on')
    write(repo, 'edited/l.txt', 'changed\n')
    write(repo, 'filled/new.txt', 'n\n')
    git(repo, 'submodule', '--quiet', 'add', lib, 'fresh')
    mkdirSync(join(repo, 'inner'))
    git(join(repo, 'inner'), 'init', '-q')
    write(repo, 'inner/i.txt', 'i\n')
    expect(await both(repo)).toEqual([['.gitmodules', true], ['edited', true], ['filled', true], ['fresh', false], ['moved', true]])

    const tree = join(repo, '..', 'tree')
    git(repo, 'worktree', 'add', '-q', '-b', 'side', tree)
    write(tree, 'a.txt', 'changed\n')
    write(tree, 'b.txt', 'b\n')
    expect(await both(tree)).toEqual([['a.txt', true], ['b.txt', false]])
  })

  it("another git's index lock is no reason to wait or fail, and none is taken", async () => {
    const repo = repoOf({ 'a.txt': 'a\n' })
    write(repo, 'a.txt', 'changed\n')
    write(repo, '.git/index.lock', '')
    expect(await both(repo)).toEqual([['a.txt', true]])
    expect(existsSync(join(repo, '.git/index.lock'))).toBe(true)
  })
})

describe('a project that is a folder inside its repository', () => {
  // `app/app/a.txt` is what the repository's name for `app/a.txt` says once more below the project.
  const files = { 'app/a.txt': 'a\n', 'app/gone.txt': 'gone\n', 'app/app/a.txt': 'inner\n', 'top.txt': 'top\n' }

  it('names its paths from its own folder, and nothing outside it', async () => {
    const repo = repoOf(files)
    const app = join(repo, 'app')
    for (const name of ['app/a.txt', 'top.txt', 'app/new.txt', 'application.txt']) write(repo, name, 'changed\n')
    expect([...(await dirtyNow(app))]).toEqual([['a.txt', true], ['new.txt', false]])
  })

  it("Undo restores the file the agent changed, and never the person's file of the same name one folder down", async () => {
    const repo = repoOf(files)
    const app = join(repo, 'app')
    const store = storeFor(repo)
    write(repo, 'top.txt', 'his\n')
    await store.ensure('s1', app)
    write(repo, 'app/a.txt', 'agent\n')
    write(repo, 'app/new.txt', 'agent\n')
    rmSync(join(app, 'gone.txt'))
    await store.sync('s1', app)
    write(repo, 'app/app/a.txt', 'his\n')
    // (gitDiffIndex counts no lines of an untracked file here: it looks for it under the repository's name.)
    expect((await store.status('s1', app)).files).toEqual([
      { path: join(app, 'a.txt'), relative: 'a.txt', status: 'modified', additions: 1, deletions: 1 },
      { path: join(app, 'gone.txt'), relative: 'gone.txt', status: 'deleted', additions: 0, deletions: 1 },
      { path: join(app, 'new.txt'), relative: 'new.txt', status: 'untracked', additions: 0, deletions: 0 }
    ])
    await store.undo('s1', app)
    expect([read(app, 'a.txt'), read(app, 'gone.txt'), existsSync(join(app, 'new.txt'))]).toEqual(['a\n', 'gone\n', false])
    expect([read(app, 'app/a.txt'), read(repo, 'top.txt')]).toEqual(['his\n', 'his\n'])
  })
})

describe('a git that gives no answer is never taken for a clean checkout', () => {
  /** A `git` that fails, or is killed as a timeout kills it, for as long as `run` takes. */
  async function without<T>(repo: string, how: 'exit 1' | 'kill -KILL $$', run: () => Promise<T>): Promise<T> {
    write(repo, '../bin/git', `#!/bin/sh\n${how}\n`)
    chmodSync(join(repo, '../bin/git'), 0o755)
    process.env.PATH = `${join(repo, '../bin')}:${PATH}`
    try {
      return await run()
    } finally {
      process.env.PATH = PATH
    }
  }

  for (const how of ['exit 1', 'kill -KILL $$'] as const) {
    it(`at a first send (${how}): no checkpoint, so nothing of the person's is the agent's to undo; the next send makes one`, async () => {
      const repo = repoOf({ 'his.txt': 'a\n', 'a.txt': 'a\n' })
      const store = storeFor(repo)
      write(repo, 'his.txt', 'his\n')
      await without(repo, how, () => expect(store.ensure('s1', repo)).rejects.toThrow())
      expect(await store.record('s1', repo, [], { sync: true })).toBeNull()
      await store.undo('s1', repo)
      expect(read(repo, 'his.txt')).toBe('his\n')

      await store.ensure('s1', repo)
      write(repo, 'a.txt', 'agent\n')
      await store.sync('s1', repo)
      await store.undo('s1', repo)
      expect([read(repo, 'his.txt'), read(repo, 'a.txt')]).toEqual(['his\n', 'a\n'])
    })

    it(`at a later send (${how}): what the person changed since stays theirs, and the turns before can still be undone`, async () => {
      const repo = repoOf({ 'his.txt': 'a\n', 'also-his.txt': 'a\n', 'a.txt': 'a\n' })
      const store = storeFor(repo)
      await store.ensure('s1', repo)
      write(repo, 'a.txt', 'agent\n')
      await store.sync('s1', repo)
      for (const name of ['his.txt', 'also-his.txt', 'his-new.txt']) write(repo, name, 'his\n')
      await without(repo, how, () => expect(store.ensure('s1', repo)).rejects.toThrow())
      // A write tool edits his file too: without his bytes, Undo could only give back HEAD's.
      await store.record('s1', repo, [{ relative: 'also-his.txt', inHead: true }], { sync: true })
      await store.capture('s1', repo, ['also-his.txt'])
      expect((await store.status('s1', repo)).files.map((f) => f.relative)).toEqual(['a.txt'])

      await store.ensure('s1', repo)
      write(repo, 'b.txt', 'agent\n')
      await store.sync('s1', repo)
      expect((await store.status('s1', repo)).files.map((f) => f.relative)).toEqual(['a.txt', 'b.txt'])
      await store.undo('s1', repo)
      expect(['his.txt', 'also-his.txt', 'his-new.txt'].map((name) => read(repo, name))).toEqual(['his\n', 'his\n', 'his\n'])
      expect([read(repo, 'a.txt'), existsSync(join(repo, 'b.txt'))]).toEqual(['a\n', false])
    })

    it(`at a settle (${how}): the paths the turn named are kept, nothing more is claimed`, async () => {
      const repo = repoOf({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
      const store = storeFor(repo)
      await store.ensure('s1', repo)
      for (const name of ['a.txt', 'b.txt']) write(repo, name, 'agent\n')
      const known = await without(repo, how, () => store.record('s1', repo, [{ relative: 'a.txt', inHead: true }], { sync: true }))
      expect([...known!.touched]).toEqual(['a.txt'])
    })
  }
})
