import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { diffOf, dropScratch, makeScratch, runCommand } from './scratch'

const sh = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim()

let root: string
let repo: string
let first: string
let second: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'scratch-test-'))
  repo = join(root, 'his')
  mkdirSync(repo)
  sh(repo, 'init', '-q', '-b', 'master')
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  sh(repo, 'add', '.')
  sh(repo, 'commit', '-qm', 'first')
  first = sh(repo, 'rev-parse', 'HEAD')
  writeFileSync(join(repo, 'a.txt'), 'two\n')
  sh(repo, 'commit', '-qam', 'second')
  second = sh(repo, 'rev-parse', 'HEAD')
  sh(repo, 'remote', 'add', 'origin', 'git@github.com:someone/his.git')
  // His checkout's installed packages: never linked into a scratch copy.
  mkdirSync(join(repo, 'node_modules', 'x'), { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('makeScratch', () => {
  it('leaves a clone at the commit with no remote, no branch of his and nothing linked from his checkout', async () => {
    const dir = join(root, 'scratch', 'a1')
    const at = await makeScratch(repo, first.slice(0, 10), dir)
    expect(at).toBe(first)
    expect(sh(dir, 'rev-parse', 'HEAD')).toBe(first)
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('one\n')
    expect(sh(dir, 'remote')).toBe('')
    expect(sh(dir, 'for-each-ref', 'refs/heads', 'refs/remotes')).toBe('')
    expect(existsSync(join(dir, 'node_modules'))).toBe(false)
    expect(lstatSync(dir).isSymbolicLink()).toBe(false)
    // A push has nowhere to go.
    expect(() => sh(dir, 'push', 'origin', 'HEAD:master')).toThrow()
    // His checkout is as it was: its branch, its remote, its HEAD.
    expect(sh(repo, 'rev-parse', 'HEAD')).toBe(second)
    expect(sh(repo, 'remote', 'get-url', 'origin')).toBe('git@github.com:someone/his.git')
    expect(sh(repo, 'worktree', 'list').split('\n')).toHaveLength(1)
  })

  it('refuses a commit the repo does not have', async () => {
    await expect(makeScratch(repo, 'deadbeefdeadbeef', join(root, 's2'))).rejects.toThrow(/not a commit/)
  })
})

describe('diffOf', () => {
  it('takes commits, edits and new files against the base, and no harness files', async () => {
    const dir = join(root, 'scratch', 'a2')
    await makeScratch(repo, first, dir)
    writeFileSync(join(dir, 'a.txt'), 'changed\n')
    sh(dir, 'commit', '-qam', 'by the model')
    writeFileSync(join(dir, 'new.txt'), 'new\n')
    mkdirSync(join(dir, '.claude'))
    writeFileSync(join(dir, '.claude', 'settings.json'), '{}')
    const d = await diffOf(dir, first)
    expect(d.files).toBe(2)
    expect(d.patch).toContain('+changed')
    expect(d.patch).toContain('new.txt')
    expect(d.patch).not.toContain('.claude')
    expect(d.from).toBeUndefined()
    // The thread's own index is untouched: new.txt is still untracked.
    expect(sh(dir, 'status', '--porcelain')).toContain('?? new.txt')
  })

  it('finds a change the thread made on a branch it left', async () => {
    const dir = join(root, 'scratch', 'a3')
    await makeScratch(repo, first, dir)
    sh(dir, 'checkout', '-qb', 'work')
    writeFileSync(join(dir, 'a.txt'), 'on a branch\n')
    sh(dir, 'commit', '-qam', 'x')
    sh(dir, 'checkout', '-q', '--detach', first)
    const d = await diffOf(dir, first)
    expect(d.from).toBe('work')
    expect(d.patch).toContain('+on a branch')
  })

  it('says nothing changed when nothing did', async () => {
    const dir = join(root, 'scratch', 'a4')
    await makeScratch(repo, first, dir)
    expect((await diffOf(dir, first)).files).toBe(0)
    dropScratch(dir)
    expect(existsSync(dir)).toBe(false)
  })
})

describe('runCommand', () => {
  it('gives the exit and the last lines, and cuts a command that runs too long', async () => {
    expect(await runCommand(root, 'echo hi; exit 3', process.env, 5_000)).toEqual({ exit: 3, tail: 'hi\n' })
    const cut = await runCommand(root, 'sleep 5', process.env, 200)
    expect(cut.exit).toBeNull()
  })
})
