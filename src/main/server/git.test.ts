import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addProjectWorktree, compare, compareWithRemote, COMPARE_TTL_MS, defaultTarget } from './git'

let dir: string
const git = (...args: string[]): string =>
  execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tc-compare-'))
  git('init', '-q', '-b', 'master')
  git('config', 'user.name', 'Compare Test')
  git('config', 'user.email', 'compare@example.test')
  git('config', 'commit.gpgSign', 'false')
  await writeFile(join(dir, 'a.txt'), 'one\n')
  git('add', 'a.txt')
  git('commit', '-q', '-m', 'first')
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('the compare target', () => {
  it('a repository on master with no other branch has no default target and compares to nothing', async () => {
    expect(await defaultTarget(dir)).toBeNull()
    expect(await compare(dir)).toBeNull()
  })

  it('compare answers repeat asks from a cache keyed by the checkout, the target and HEAD, for 30 s', async () => {
    git('checkout', '-q', '-b', 'feature')
    await writeFile(join(dir, 'b.txt'), 'two\n')
    git('add', 'b.txt')
    git('commit', '-q', '-m', 'second')
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const first = await compare(dir)
      expect(first).toMatchObject({ target: 'master', ahead: 1 })
      expect(await compare(dir)).toBe(first)
      expect(await compare(dir, 'master')).toBe(first)
      // HEAD moved: a fresh answer.
      await writeFile(join(dir, 'c.txt'), 'three\n')
      git('add', 'c.txt')
      git('commit', '-q', '-m', 'third')
      const moved = await compare(dir)
      expect(moved).not.toBe(first)
      expect(moved).toMatchObject({ ahead: 2 })
      // Past the TTL: asked again, the same answer as a new object.
      vi.advanceTimersByTime(COMPARE_TTL_MS + 1)
      const later = await compare(dir)
      expect(later).not.toBe(moved)
      expect(later).toMatchObject({ ahead: 2 })
    } finally {
      vi.useRealTimers()
    }
  })

  it("reads a private checkout against its target as origin has it, not his own checkout's stale branch", async () => {
    expect(await compareWithRemote(dir, 'master')).toMatchObject({ target: 'master', ahead: 0 })
    // Origin moved past the local branch, and the checkout was cut from there.
    git('checkout', '-q', '-b', 'tc/link-t')
    git('commit', '-q', '--allow-empty', '-m', 'theirs')
    git('update-ref', 'refs/remotes/origin/master', 'HEAD')
    await writeFile(join(dir, 'b.txt'), 'two\n')
    git('add', 'b.txt')
    git('commit', '-q', '-m', 'mine')
    const read = await compareWithRemote(dir, 'master')
    expect(read).toMatchObject({ target: 'origin/master', ahead: 1, behind: 0 })
    expect(read!.files.map((f) => f.path)).toEqual(['b.txt'])
    // It landed: origin moved up to a HEAD that stayed, and the answer kept for the pair before it is not given.
    git('update-ref', 'refs/remotes/origin/master', 'HEAD')
    expect(await compareWithRemote(dir, 'master')).toMatchObject({ ahead: 0, files: [] })
  })

  it('defaults to another branch when one exists', async () => {
    git('checkout', '-q', '-b', 'feature')
    await writeFile(join(dir, 'b.txt'), 'two\n')
    git('add', 'b.txt')
    git('commit', '-q', '-m', 'second')
    expect(await defaultTarget(dir)).toBe('master')
    const result = await compare(dir)
    expect(result).toMatchObject({ target: 'master', ahead: 1, behind: 0 })
    expect(result?.files.map((f) => f.path)).toEqual(['b.txt'])
  })

  it('a named branch that is gone still throws', async () => {
    await expect(compare(dir, 'deleted-branch')).rejects.toThrow('unknown branch: deleted-branch')
  })
})

describe("a project's worktree", () => {
  // Worktrees go under ~/.temp-code/worktrees: a home of the test's own.
  let realHome: string | undefined
  beforeEach(() => {
    realHome = process.env.HOME
    process.env.HOME = join(dir, 'home')
  })
  afterEach(() => {
    process.env.HOME = realHome
  })
  const at = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

  it('makes a new branch from the ref he picked, in a folder of its own', async () => {
    git('checkout', '-q', '-b', 'side')
    await writeFile(join(dir, 'b.txt'), 'two\n')
    git('add', 'b.txt')
    git('commit', '-q', '-m', 'second')
    git('checkout', '-q', 'master')
    const made = await addProjectWorktree(dir, 'feature', { branch: 'feature', baseRef: 'side' })
    expect(made).toEqual({ cwd: join(dir, 'home', '.temp-code', 'worktrees', 'feature'), branch: 'feature' })
    expect(at(made.cwd, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('feature')
    expect(at(made.cwd, 'rev-parse', 'HEAD')).toBe(git('rev-parse', 'side'))
    expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('master')
  })

  it('opens a branch that exists, and the folder that already holds it', async () => {
    git('branch', 'old')
    const first = await addProjectWorktree(dir, 'old', { branch: 'old', baseRef: 'master' })
    expect(at(first.cwd, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('old')
    expect(await addProjectWorktree(dir, 'again', { branch: 'old' })).toEqual(first)
  })

  it('names a branch itself when he gave none', async () => {
    expect((await addProjectWorktree(dir, 'Fix the login flow')).branch).toBe('tc/fix-the-login-flow')
  })

  it("fails in git's words on a start that is no ref, and makes no folder", async () => {
    await expect(addProjectWorktree(dir, 'feature', { branch: 'feature', baseRef: 'origin/gone' })).rejects.toThrow(/invalid reference: origin\/gone/)
    expect(git('worktree', 'list').split('\n')).toHaveLength(1)
  })

  it('never hands git a name it would read as a flag', async () => {
    await expect(addProjectWorktree(dir, 'x', { branch: 'x', baseRef: '--force' })).rejects.toThrow('invalid reference: --force')
    await expect(addProjectWorktree(dir, 'x', { branch: '--detach' })).rejects.toThrow("'--detach' is not a valid branch name")
    // A remote pick's origin/ comes off before git sees the name: the guard reads what git will.
    await expect(addProjectWorktree(dir, 'x', { branch: 'origin/--detach' })).rejects.toThrow("'origin/--detach' is not a valid branch name")
    await expect(addProjectWorktree(dir, 'x', { branch: 'origin/-f', baseRef: 'master' })).rejects.toThrow('is not a valid branch name')
    expect(git('worktree', 'list').split('\n')).toHaveLength(1)
    expect(git('branch', '--list', 'x')).toBe('')
  })
})
