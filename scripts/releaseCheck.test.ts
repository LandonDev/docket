import { afterAll, describe, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { commitsSince, isBookkeeping, nothingLine, nothingToRelease, parseReleaseArgs } from './releaseCheck'

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')))
const dirs: string[] = []
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

/** A scratch repo at release-5: release.json n=5, package.json 1.0.5, tagged. */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'tc-release-check-'))
  dirs.push(dir)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' })
  git('init', '-q', '-b', 'master')
  git('config', 'user.email', 't@example.com')
  git('config', 'user.name', 'T')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'core.hooksPath', '/dev/null')
  writeFileSync(join(dir, 'release.json'), JSON.stringify({ n: 5, notes: 'x', ts: 1 }, null, 2) + '\n')
  writeFileSync(join(dir, 'package.json'), '{\n  "name": "x",\n  "version": "1.0.5",\n  "private": true\n}\n')
  writeFileSync(join(dir, 'a.ts'), 'export const a = 1\n')
  git('add', '.')
  git('commit', '-q', '-m', 'release: v5 — x')
  git('tag', 'release-5')
  const commit = (subject: string, files: Record<string, string>) => {
    for (const [f, body] of Object.entries(files)) writeFileSync(join(dir, f), body)
    git('add', '.')
    git('commit', '-q', '-m', subject)
  }
  return { dir, git, commit }
}

describe('releaseCheck', () => {
  it('bookkeeping is a "release: vN" commit touching release.json and package.json only', () => {
    expect(isBookkeeping({ subject: 'release: v6 — notes', files: ['release.json', 'package.json'] })).toBe(true)
    expect(isBookkeeping({ subject: 'release: v6 — notes', files: ['release.json', 'package.json', 'a.ts'] })).toBe(false)
    expect(isBookkeeping({ subject: 'release notes for the docs', files: ['package.json'] })).toBe(false)
    expect(isBookkeeping({ subject: 'release: v6', files: [] })).toBe(false)
    expect(nothingToRelease([])).toBe(true)
    expect(nothingLine('release-288')).toBe('nothing to release since release-288 (package.json 1.0.288)')
  })

  it('HEAD at the tag, or only bookkeeping after it, is nothing; a real commit or a merge is something; no tag is unknown', () => {
    const r = repo()
    expect(commitsSince('release-5', r.dir, env)).toEqual([])
    expect(nothingToRelease(commitsSince('release-5', r.dir, env)!)).toBe(true)
    r.commit('release: v6 — x', { 'release.json': '{"n":6}\n', 'package.json': '{"version":"1.0.6"}\n' })
    expect(nothingToRelease(commitsSince('release-5', r.dir, env)!)).toBe(true)
    r.commit('Fix the thing', { 'a.ts': 'export const a = 2\n' })
    const since = commitsSince('release-5', r.dir, env)!
    expect(since.map((c) => c.subject)).toEqual(['release: v6 — x', 'Fix the thing'])
    expect(since[1].files).toEqual(['a.ts'])
    expect(nothingToRelease(since)).toBe(false)
    expect(commitsSince('release-99', r.dir, env)).toBeNull()

    const m = repo()
    m.git('checkout', '-q', '-b', 'side')
    m.commit('side work', { 'b.ts': 'export const b = 1\n' })
    m.git('checkout', '-q', 'master')
    m.git('merge', '-q', '--no-ff', '-m', 'Merge side', 'side')
    // The merged-in commit is listed; the merge itself counts as something too.
    expect(nothingToRelease(commitsSince('release-5', m.dir, env)!)).toBe(false)
  })

  // The script end to end where nothing is new: it exits 0, says so, and
  // leaves release.json, package.json, HEAD and the tags as they were.
  const bun = spawnSync('bun', ['--version'], { env }).status === 0
  it.runIf(bun)('release.ts with nothing new since release-N is a no-op that exits 0', () => {
    const r = repo()
    r.commit('release: v6 — x', { 'release.json': JSON.stringify({ n: 6, notes: 'x', ts: 1 }, null, 2) + '\n', 'package.json': '{\n  "name": "x",\n  "version": "1.0.6",\n  "private": true\n}\n' })
    r.git('tag', 'release-6')
    const head = r.git('rev-parse', 'HEAD').trim()
    const out = spawnSync('bun', [resolve(__dirname, 'release.ts'), 'notes'], { cwd: r.dir, env, encoding: 'utf8' })
    expect(out.status).toBe(0)
    expect(out.stdout.trim()).toBe('nothing to release since release-6 (package.json 1.0.6)')
    expect(r.git('rev-parse', 'HEAD').trim()).toBe(head)
    expect(r.git('tag', '--list').trim().split('\n')).toEqual(['release-5', 'release-6'])
    expect(JSON.parse(readFileSync(join(r.dir, 'release.json'), 'utf8')).n).toBe(6)
  })

  it('release.ts takes its notes positionally or from --notes-file, the path never read as notes', () => {
    const files: Record<string, string> = { '/tmp/n.txt': '  a long note; b\n' }
    const read = (p: string): string => files[p]!
    expect(parseReleaseArgs(['hand notes', '--full'], read)).toEqual({ notes: 'hand notes', full: true, push: false })
    expect(parseReleaseArgs(['--notes-file', '/tmp/n.txt', '--push'], read)).toEqual({ notes: 'a long note; b', full: false, push: true })
    // The box's version, from a batch's release step: kept out of the notes, and only as a version.
    expect(parseReleaseArgs(['--notes-file', '/tmp/n.txt', '--box-version', '1.0.473', '--push'], read)).toEqual({ notes: 'a long note; b', full: false, push: true, boxVersion: '1.0.473' })
    expect(parseReleaseArgs(['hand notes', '--box-version', 'soon'], read)).toEqual({ notes: 'hand notes', full: false, push: false })
    expect(parseReleaseArgs(['--push', '--notes-file', '/tmp/n.txt'], read).notes).toBe('a long note; b')
    expect(parseReleaseArgs(['--push'], read).notes).toBeNull()
    expect(parseReleaseArgs(['--notes-file', '/tmp/n.txt', '--expect', 'master@abc', '--push'], read)).toEqual({ notes: 'a long note; b', full: false, push: true, expect: { branch: 'master', sha: 'abc' } })
    expect(parseReleaseArgs(['--expect', 'feature@x@abc', 'notes'], read)).toEqual({ notes: 'notes', full: false, push: false, expect: { branch: 'feature@x', sha: 'abc' } })
    expect(parseReleaseArgs(['notes', '--expect'], read).expect).toEqual({ branch: '', sha: '' })
    files['/tmp/empty'] = '  \n'
    expect(parseReleaseArgs(['--notes-file', '/tmp/empty'], read).notes).toBeNull()
  })

  it.runIf(bun)('release.ts reads --notes-file', () => {
    const r = repo()
    r.commit('release: v6 — x', { 'release.json': JSON.stringify({ n: 6, notes: 'x', ts: 1 }, null, 2) + '\n', 'package.json': '{\n  "name": "x",\n  "version": "1.0.6",\n  "private": true\n}\n' })
    r.git('tag', 'release-6')
    const file = join(r.dir, '..', `notes-${Date.now()}.txt`)
    writeFileSync(file, 'x'.repeat(200_000))
    const out = spawnSync('bun', [resolve(__dirname, 'release.ts'), '--notes-file', file], { cwd: r.dir, env, encoding: 'utf8' })
    rmSync(file)
    expect(out.status).toBe(0)
    expect(out.stdout.trim()).toBe('nothing to release since release-6 (package.json 1.0.6)')
    const none = spawnSync('bun', [resolve(__dirname, 'release.ts'), '--notes-file', join(r.dir, 'missing.txt')], { cwd: r.dir, env, encoding: 'utf8' })
    expect(none.status).not.toBe(0)
  })

  // R2-S5: a batch's release names the branch and the commit its gate judged; the project checkout is shared.
  describe('release.ts --expect: bound to the commit the gate judged', () => {
    /** A repo with something to release, a stand-in gate (scripts/gate.ts, untracked) that switches the checkout
     *  when asked, and a bare origin. */
    const ready = () => {
      const r = repo()
      r.commit('feat: b', { 'b.ts': 'export const b = 1\n' })
      execFileSync('mkdir', ['-p', join(r.dir, 'scripts')])
      writeFileSync(join(r.dir, 'scripts', 'gate.ts'), "import { execFileSync } from 'node:child_process'\nif (process.env.TC_TEST_SWITCH) execFileSync('git', ['checkout', '-q', '-b', 'elsewhere'])\n")
      writeFileSync(join(r.dir, '.git', 'info', 'exclude'), 'scripts/\n')
      const origin = mkdtempSync(join(tmpdir(), 'tc-release-origin-'))
      dirs.push(origin)
      execFileSync('git', ['init', '-q', '--bare', origin], { env })
      r.git('remote', 'add', 'origin', origin)
      const head = r.git('rev-parse', 'HEAD').trim()
      const release = (expectArg: string, extra: Record<string, string> = {}) =>
        spawnSync('bun', [resolve(__dirname, 'release.ts'), 'notes', '--push', '--expect', expectArg], { cwd: r.dir, env: { ...env, ...extra }, encoding: 'utf8' })
      const tags = () => r.git('tag', '--list', 'release-*').trim().split('\n')
      return { r, origin, head, release, tags }
    }

    it.runIf(bun)('a checkout on another branch than the one named releases nothing', () => {
      const { r, head, release, tags } = ready()
      r.git('checkout', '-q', '-b', 'other')
      const out = release(`master@${head}`)
      expect(out.status).toBe(1)
      expect(out.stderr).toContain(`the checkout is on other at ${head.slice(0, 10)}, not master at ${head.slice(0, 10)}`)
      expect(tags()).toEqual(['release-5'])
    })

    it.runIf(bun)('a checkout switched while the gate ran releases nothing: no bump, no tag, no push', () => {
      const { r, origin, head, release, tags } = ready()
      const out = release(`master@${head}`, { TC_TEST_SWITCH: '1' })
      expect(out.status).toBe(1)
      expect(out.stderr).toContain('after the gate, the checkout is on elsewhere')
      expect(tags()).toEqual(['release-5'])
      expect(JSON.parse(readFileSync(join(r.dir, 'release.json'), 'utf8')).n).toBe(5)
      expect(execFileSync('git', ['--git-dir', origin, 'for-each-ref'], { env, encoding: 'utf8' })).toBe('')
    })

    it.runIf(bun)('on the named commit: the tag and the push name the release commit made right after it', () => {
      const { r, origin, head, release } = ready()
      const out = release(`master@${head}`)
      expect(out.status).toBe(0)
      const cut = r.git('rev-parse', 'release-6^{commit}').trim()
      expect(r.git('rev-parse', `${cut}^`).trim()).toBe(head)
      const remote = (ref: string) => execFileSync('git', ['--git-dir', origin, 'rev-parse', ref], { env, encoding: 'utf8' }).trim()
      expect(remote('refs/heads/master')).toBe(cut)
      expect(remote('refs/tags/release-6^{commit}')).toBe(cut)
    })
  })
})
