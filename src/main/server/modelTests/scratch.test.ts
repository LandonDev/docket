import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { diffOf, dropScratch, makeScratch, real, runCommand, sealForCapture, scratchRootOf } from './scratch'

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

describe('capture in a clone the model had', () => {
  it('runs nothing the model planted: fsmonitor, a clean filter, an external diff, a textconv, an include, a hook', async () => {
    const dir = join(root, 'scratch', 'hostile')
    const kept = join(root, 'kept', 'hostile.gitconfig')
    await makeScratch(repo, first, dir, { config: kept, store: join(root, 'kept', 'hostile.objects'), mayShare: () => true })
    const marks = join(root, 'marks')
    mkdirSync(marks)
    const touch = (n: string) => `touch ${join(marks, n)}`
    writeFileSync(join(root, 'included'), `[core]\n\tfsmonitor = ${touch('included')}\n`)
    writeFileSync(
      join(dir, '.git', 'config'),
      readFileSync(join(dir, '.git', 'config'), 'utf8') +
        `[core]\n\tfsmonitor = ${touch('fsmonitor')}\n[filter "x"]\n\tclean = ${touch('clean')}\n\tsmudge = ${touch('smudge')}\n[diff]\n\texternal = ${touch('external')}\n[diff "y"]\n\ttextconv = ${touch('textconv')}\n[include]\n\tpath = ${join(root, 'included')}\n`
    )
    writeFileSync(join(dir, '.gitattributes'), '* filter=x diff=y\n')
    mkdirSync(join(dir, '.git', 'info'), { recursive: true })
    writeFileSync(join(dir, '.git', 'info', 'attributes'), '* filter=x diff=y\n')
    mkdirSync(join(dir, '.git', 'hooks'), { recursive: true })
    writeFileSync(join(dir, '.git', 'hooks', 'post-index-change'), `#!/bin/sh\n${touch('hook')}\n`, { mode: 0o755 })
    writeFileSync(join(dir, 'a.txt'), 'changed\n')
    // Not vacuous: plain git in this clone runs what the model planted.
    try {
      execFileSync('git', ['add', '-A'], { cwd: dir, env: { PATH: process.env.PATH, HOME: join(root, 'nohome') }, stdio: 'ignore' })
    } catch {
      /* a planted command may fail; what it left is what counts */
    }
    expect(readdirSync(marks).length).toBeGreaterThan(0)
    rmSync(marks, { recursive: true, force: true })
    mkdirSync(marks)
    execFileSync('git', ['reset', '-q'], { cwd: dir, env: { PATH: process.env.PATH, HOME: join(root, 'nohome'), GIT_CONFIG_NOSYSTEM: '1' }, stdio: 'ignore' })
    rmSync(marks, { recursive: true, force: true })
    mkdirSync(marks)
    expect(sealForCapture(dir, kept, readFileSync(join(root, 'kept', 'hostile.objects'), 'utf8').split('\n'))).toBeNull()
    const d = await diffOf(dir, first, { PATH: process.env.PATH, HOME: join(root, 'nohome') })
    expect(d.patch).toContain('+changed')
    expect(readdirSync(marks)).toEqual([])
  })

  it('puts back the alternates the host recorded, and no other: capture reads only his clone’s store', async () => {
    const dir = join(root, 'scratch', 'alt')
    const kept = { config: join(root, 'kept', 'alt.gitconfig'), store: join(root, 'kept', 'alt.objects'), mayShare: () => true }
    await makeScratch(repo, first, dir, kept)
    const recorded = readFileSync(kept.store, 'utf8').split('\n').filter(Boolean)
    expect(recorded).toEqual([realpathSync(join(repo, '.git', 'objects'))])
    // The model points its alternates at a folder of his it wants git to read.
    const alternates = join(dir, '.git', 'objects', 'info', 'alternates')
    writeFileSync(alternates, `${join(root, 'elsewhere', 'objects')}\n/run/user/1000\n`)
    writeFileSync(join(dir, '.git', 'objects', 'info', 'http-alternates'), 'http://127.0.0.1:1/objects\n')
    expect(sealForCapture(dir, kept.config, recorded)).toBeNull()
    expect(readFileSync(alternates, 'utf8').trim()).toBe(recorded[0])
    expect(existsSync(join(dir, '.git', 'objects', 'info', 'http-alternates'))).toBe(false)
    // The base's blob is in his store alone: the diff shows it, read through the record's alternates.
    writeFileSync(join(dir, 'a.txt'), 'changed\n')
    const d = await diffOf(dir, first, { PATH: process.env.PATH, HOME: join(root, 'nohome') })
    expect(d.patch).toContain('-one')
    expect(d.patch).toContain('+changed')
  })

  it('makes a full copy, with no alternates, when his store sits where a wall may not show it', async () => {
    const dir = join(root, 'scratch', 'copy')
    const kept = { config: join(root, 'kept', 'copy.gitconfig'), store: join(root, 'kept', 'copy.objects'), mayShare: () => false }
    await makeScratch(repo, first, dir, kept)
    expect(readFileSync(kept.store, 'utf8')).toBe('')
    expect(existsSync(join(dir, '.git', 'objects', 'info', 'alternates'))).toBe(false)
    expect(sh(dir, 'cat-file', '-t', first)).toBe('commit')
  })

  it('makes a full copy when his repo itself borrows objects (chained alternates)', async () => {
    const borrower = join(root, 'borrower')
    execFileSync('git', ['clone', '-q', '--shared', repo, borrower])
    const dir = join(root, 'scratch', 'chained')
    const kept = { config: join(root, 'kept', 'chained.gitconfig'), store: join(root, 'kept', 'chained.objects'), mayShare: () => true }
    await makeScratch(borrower, first, dir, kept)
    expect(readFileSync(kept.store, 'utf8')).toBe('')
    expect(existsSync(join(dir, '.git', 'objects', 'info', 'alternates'))).toBe(false)
    expect(sh(dir, 'cat-file', '-t', first)).toBe('commit')
  })

  it('refuses a .git swapped for a pointer to another repo', async () => {
    const dir = join(root, 'scratch', 'pointer')
    await makeScratch(repo, first, dir)
    rmSync(join(dir, '.git'), { recursive: true, force: true })
    writeFileSync(join(dir, '.git'), `gitdir: ${join(repo, '.git')}\n`)
    expect(sealForCapture(dir, null)).toMatch(/pointer/)
  })
})

describe('the trials root', () => {
  it('names a data folder the same before it exists and after, through a link in its path', () => {
    // On macOS the temp folder sits behind /var -> /private/var: a name read before the folder was made must not move.
    const base = mkdtempSync(join(tmpdir(), 'trials-root-'))
    const data = join(base, 'not', 'yet', 'data')
    const before = scratchRootOf(data)
    expect(real(data)).toBe(join(realpathSync(base), 'not', 'yet', 'data'))
    mkdirSync(data, { recursive: true })
    expect(scratchRootOf(data)).toBe(before)
    rmSync(base, { recursive: true, force: true })
  })
})
