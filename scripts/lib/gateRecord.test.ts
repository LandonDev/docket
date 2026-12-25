import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { exactCommit, outDigest, readRecord, RECORD_FILE, recordRefusal, writeRecord } from './gateRecord'

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')))
let repo: string
let dir: string
const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8' }).trim()
const put = (path: string, text: string): void => {
  mkdirSync(dirname(join(repo, path)), { recursive: true })
  writeFileSync(join(repo, path), text)
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'tc-gate-record-'))
  git('init', '-q', '-b', 'master')
  for (const [k, v] of [['user.email', 't@t'], ['user.name', 't'], ['commit.gpgsign', 'false'], ['core.hooksPath', '/dev/null']]) git('config', k, v)
  put('.gitignore', 'out\n')
  put('bun.lock', 'one\n')
  put('src/a.ts', '1\n')
  git('add', '.')
  git('commit', '-qm', 'one')
  put('out/main/index.js', 'built')
  dir = join(repo, '.git', 'temp-code-gate')
})
afterEach(() => rmSync(repo, { recursive: true, force: true }))

describe("the gate's record", () => {
  it('names the commit, its tree, the lockfile, the rows and the out/, and stands for that commit', () => {
    symlinkSync(tmpdir(), join(repo, 'node_modules'))
    expect(writeRecord(repo, dir, exactCommit(repo), ['typecheck', 'build', 'build'])).toBeNull()
    const head = git('rev-parse', 'HEAD')
    expect(readRecord(dir)).toMatchObject({ v: 1, commit: head, tree: git('rev-parse', 'HEAD^{tree}'), rows: ['build', 'typecheck'], out: outDigest(repo) })
    expect(recordRefusal(repo, dir, head)).toBeNull()
  })

  it('is never written for a checkout that was not one commit, before the run or after it', () => {
    const clean = exactCommit(repo)
    put('src/new.ts', '')
    const dirty = exactCommit(repo)
    expect(dirty).toEqual({ why: 'it holds what its commit does not (src/new.ts)' })
    expect(writeRecord(repo, dir, clean, ['typecheck'])).toBe('it holds what its commit does not (src/new.ts)')
    rmSync(join(repo, 'src/new.ts'))
    expect(writeRecord(repo, dir, dirty, ['typecheck'])).toBe('it holds what its commit does not (src/new.ts)')
    git('commit', '-q', '--allow-empty', '-m', 'two')
    expect(writeRecord(repo, dir, clean, ['typecheck'])).toMatch(/^it moved from \w{10} to \w{10} while the gate ran$/)
    expect(existsSync(join(dir, RECORD_FILE))).toBe(false)
  })

  it('stands for nothing once the commit, a file, the lockfile or out/ is another, or it cannot be read', () => {
    const head = git('rev-parse', 'HEAD')
    expect(recordRefusal(repo, dir, head)).toBe('the gate left no record there')
    writeRecord(repo, dir, exactCommit(repo), ['build'])
    expect(recordRefusal(repo, dir, 'f'.repeat(40))).toContain('not ffffffffff')
    put('src/a.ts', '2\n')
    expect(recordRefusal(repo, dir, head)).toBe('its checkout is not the commit: it holds what its commit does not (src/a.ts)')
    git('checkout', '-q', '--', '.')
    put('out/main/late.js', '')
    expect(recordRefusal(repo, dir, head)).toBe('out/ is not the build its gate left')
    rmSync(join(repo, 'out'), { recursive: true })
    expect(recordRefusal(repo, dir, head)).toBe('out/ is not the build its gate left')
    const lock = { ...readRecord(dir)!, lock: 'another' }
    writeFileSync(join(dir, RECORD_FILE), JSON.stringify(lock))
    expect(recordRefusal(repo, dir, head)).toBe('bun.lock is not the one its gate ran on')
    writeFileSync(join(dir, RECORD_FILE), '{"v":1,"commit":')
    expect(recordRefusal(repo, dir, head)).toBe('the gate left no record there')
  })
})
