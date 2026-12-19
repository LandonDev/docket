import { afterAll, describe, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { commitsSince, isBookkeeping, nothingLine, nothingToRelease, parseReleaseArgs, RELEASE_SUBJECT_NOTES_MAX, releaseMessage } from './releaseCheck'
import { gateCommand } from '../src/main/server/gateRun'
import { gateDir, readStoredHash, storeHash, typecheckHash } from './gate'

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

  it("keeps a release commit's subject short and its notes whole in the body, still read as bookkeeping", () => {
    expect(releaseMessage(6, 'Fix the thing')).toBe('release: v6 — Fix the thing')
    expect(releaseMessage(6, '')).toBe('release: v6')
    const notes = Array.from({ length: 200 }, (_, i) => `Change number ${i} to the side column and what it draws`).join('; ')
    const message = releaseMessage(537, notes)
    const [subject, blank, ...body] = message.split('\n')
    expect(Array.from(subject).length).toBeLessThanOrEqual('release: v537 — '.length + RELEASE_SUBJECT_NOTES_MAX + 1)
    expect(subject.startsWith('release: v537 — Change number 0 to the side column')).toBe(true)
    // It ends at a whole word and says it was cut.
    expect(subject.endsWith('…')).toBe(true)
    expect(notes.startsWith(subject.slice('release: v537 — '.length, -1))).toBe(true)
    expect(notes[subject.length - 'release: v537 — '.length - 1]).toMatch(/[ ;]/)
    expect(blank).toBe('')
    expect(body.join('\n').trim()).toBe(notes)
    expect(isBookkeeping({ subject, files: ['release.json', 'package.json'] })).toBe(true)
    // In a real repository git reads the first line as the subject and the notes as the body.
    const r = repo()
    writeFileSync(join(r.dir, 'release.json'), '{"n":6}\n')
    r.git('add', '.')
    execFileSync('git', ['commit', '-q', '-F', '-'], { cwd: r.dir, env, input: message })
    expect(r.git('log', '-1', '--format=%s').trim()).toBe(subject)
    expect(r.git('log', '-1', '--format=%b').trim()).toBe(notes)
    expect(Buffer.byteLength(r.git('log', '-5', '--format=%h %s'))).toBeLessThan(400)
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

  it("`--box-version none`: the batch asked the box and it said nothing, so release.ts reads no version of its own (R17-S4)", () => {
    const read = (): string => ''
    expect(parseReleaseArgs(['notes', '--box-version', 'none'], read)).toEqual({ notes: 'notes', full: false, push: false, boxVersion: null })
    expect(gateCommand({ step: 'release', notesFile: '/n', push: true, boxVersion: null })).toEqual(['scripts/release.ts', '--notes-file', '/n', '--push', '--box-version', 'none'])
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
    expect(parseReleaseArgs(['--green-from', '/trees/repo/batch-gate', 'notes'], read)).toEqual({ notes: 'notes', full: false, push: false, greenFrom: '/trees/repo/batch-gate' })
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

    it.runIf(bun)("origin's branch moved while the gate ran (another host landed): nothing is bumped, tagged or pushed", () => {
      const { r, origin, head, release, tags } = ready()
      r.git('push', '-q', 'origin', 'master')
      const other = mkdtempSync(join(tmpdir(), 'tc-release-other-'))
      dirs.push(other)
      execFileSync('git', ['clone', '-q', '-b', 'master', origin, other], { env })
      writeFileSync(join(other, 'far.ts'), 'export const far = 1\n')
      execFileSync('git', ['-C', other, 'add', '.'], { env })
      execFileSync('git', ['-C', other, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'far'], { env })
      execFileSync('git', ['-C', other, 'push', '-q', 'origin', 'master'], { env })
      const out = release(`master@${head}`)
      expect(out.status).toBe(1)
      expect(out.stderr).toContain("origin's master has commits this checkout lacks")
      expect(tags()).toEqual(['release-5'])
      expect(r.git('rev-parse', 'HEAD').trim()).toBe(head)
      expect(execFileSync('git', ['--git-dir', origin, 'tag', '--list'], { env, encoding: 'utf8' })).toBe('')
    })

    it.runIf(bun)("nothing new since the tag, and origin's branch moved (another host pushed): the push is refused in words, not a stack trace (R5-O7)", () => {
      const r = repo()
      const head = r.git('rev-parse', 'HEAD').trim()
      const origin = mkdtempSync(join(tmpdir(), 'tc-release-origin-'))
      dirs.push(origin)
      execFileSync('git', ['init', '-q', '--bare', origin], { env })
      r.git('remote', 'add', 'origin', origin)
      r.git('push', '-q', 'origin', 'master')
      const other = mkdtempSync(join(tmpdir(), 'tc-release-other-'))
      dirs.push(other)
      execFileSync('git', ['clone', '-q', '-b', 'master', origin, other], { env })
      writeFileSync(join(other, 'far.ts'), 'export const far = 1\n')
      execFileSync('git', ['-C', other, 'add', '.'], { env })
      execFileSync('git', ['-C', other, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'far'], { env })
      execFileSync('git', ['-C', other, 'push', '-q', 'origin', 'master'], { env })
      const out = spawnSync('bun', [resolve(__dirname, 'release.ts'), 'notes', '--push', '--expect', `master@${head}`], { cwd: r.dir, env, encoding: 'utf8' })
      expect(out.status).toBe(1)
      const last = out.stderr.trim().split('\n').at(-1)!
      expect(last).toBe(`origin refused master and release-5 (origin's master has moved past ${head.slice(0, 10)}: another host pushed); nothing was pushed`)
      expect(out.stderr).not.toMatch(/^\s+at /m)
      expect(execFileSync('git', ['--git-dir', origin, 'tag', '--list'], { env, encoding: 'utf8' })).toBe('')
    })

    /** A repo at its tag (nothing new), a bare origin, and a pre-push hook that runs `body` and then fails the push. */
    const noBump = (body: (origin: string, dir: string) => string) => {
      const r = repo()
      const head = r.git('rev-parse', 'HEAD').trim()
      const origin = mkdtempSync(join(tmpdir(), 'tc-release-origin-'))
      dirs.push(origin)
      execFileSync('git', ['init', '-q', '--bare', origin], { env })
      r.git('remote', 'add', 'origin', origin)
      const hooks = mkdtempSync(join(tmpdir(), 'tc-release-hooks-'))
      dirs.push(hooks)
      writeFileSync(join(hooks, 'pre-push'), `#!/bin/sh\n${body(origin, r.dir)}\nexit 1\n`)
      execFileSync('chmod', ['+x', join(hooks, 'pre-push')])
      r.git('config', 'core.hooksPath', hooks)
      const out = spawnSync('bun', [resolve(__dirname, 'release.ts'), 'notes', '--push', '--expect', `master@${head}`], { cwd: r.dir, env, encoding: 'utf8' })
      return { r, head, origin, out }
    }

    it.runIf(bun)('nothing new since the tag, and the push took though its answer was lost: both refs are on origin, so it says what it pushed (R6-S4)', () => {
      // The refs reach origin (another push of the same refs), then this call fails as a dropped reply would.
      const { head, out } = noBump((origin, dir) => `env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git -C '${dir}' push -q --no-verify '${origin}' ${'$'}(git -C '${dir}' rev-parse HEAD):refs/heads/master refs/tags/release-5`)
      expect(out.status).toBe(0)
      expect(out.stdout).toContain(`pushed master at ${head} and release-5 to origin`)
    })

    it.runIf(bun)("nothing new since the tag, the push went though its answer was lost, and another host pushed past it before the read: both refs as seen, and whether this call pushed cannot be told (R7-O3, R8-S3)", () => {
      const far = mkdtempSync(join(tmpdir(), 'tc-release-far-'))
      dirs.push(far)
      const g = "env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git"
      const { head, origin, out } = noBump(
        (origin, dir) =>
          [
            `${g} -C '${dir}' push -q --no-verify '${origin}' ${'$'}(${g} -C '${dir}' rev-parse HEAD):refs/heads/master refs/tags/release-5`,
            `rm -rf '${far}' && ${g} clone -q -b master '${origin}' '${far}'`,
            `echo far > '${far}/far.ts' && ${g} -C '${far}' add . && ${g} -C '${far}' -c user.name=t -c user.email=t@t commit -q -m far && ${g} -C '${far}' push -q origin master`
          ].join('\n')
      )
      expect(out.status).toBe(1)
      const theirs = execFileSync('git', ['--git-dir', origin, 'rev-parse', 'refs/heads/master'], { env, encoding: 'utf8' }).trim()
      expect(out.stderr.trim().split('\n').at(-1)).toBe(`the push of master and release-5 failed; origin holds release-5 as here and master at ${theirs.slice(0, 10)}, not ${head.slice(0, 10)}, so whether this call pushed anything cannot be told; nothing more was pushed`)
    })

    it.runIf(bun)("nothing new since the tag, re-run from a checkout behind origin whose tag is already there: git refuses the branch, and the words do not claim the push went (R8-S3)", () => {
      const r = repo()
      const head = r.git('rev-parse', 'HEAD').trim()
      const origin = mkdtempSync(join(tmpdir(), 'tc-release-origin-'))
      dirs.push(origin)
      execFileSync('git', ['init', '-q', '--bare', origin], { env })
      r.git('remote', 'add', 'origin', origin)
      // An earlier run pushed master and release-5; the Mac then pushed past it.
      r.git('push', '-q', 'origin', 'master', 'release-5')
      const other = mkdtempSync(join(tmpdir(), 'tc-release-far-'))
      dirs.push(other)
      execFileSync('git', ['clone', '-q', '-b', 'master', origin, other], { env })
      writeFileSync(join(other, 'far.ts'), 'export const far = 1\n')
      execFileSync('git', ['-C', other, 'add', '.'], { env })
      execFileSync('git', ['-C', other, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'far'], { env })
      execFileSync('git', ['-C', other, 'push', '-q', 'origin', 'master'], { env })
      const out = spawnSync('bun', [resolve(__dirname, 'release.ts'), 'notes', '--push', '--expect', `master@${head}`], { cwd: r.dir, env, encoding: 'utf8' })
      expect(out.status).toBe(1)
      const theirs = execFileSync('git', ['--git-dir', origin, 'rev-parse', 'refs/heads/master'], { env, encoding: 'utf8' }).trim()
      expect(out.stderr.trim().split('\n').at(-1)).toBe(`the push of master and release-5 failed; origin holds release-5 as here and master at ${theirs.slice(0, 10)}, not ${head.slice(0, 10)}, so whether this call pushed anything cannot be told; nothing more was pushed`)
      expect(out.stderr).not.toContain('went (its answer was lost)')
    })

    it.runIf(bun)('nothing new since the tag, and origin cannot be read after the failed push: whether it went is not known (R6-S4)', () => {
      const { origin, out } = noBump((o) => `mv '${o}' '${o}.gone'`)
      execFileSync('mv', [`${origin}.gone`, origin])
      expect(out.status).toBe(1)
      expect(out.stderr.trim().split('\n').at(-1)).toBe('the push of master and release-5 failed and origin could not be read after it, so whether it went is not known; read origin before releasing again')
    })

    it.runIf(bun)('a checkout switched while origin was read (after the gate) takes no bump: nothing is committed, tagged or pushed (R3-S5)', () => {
      const { r, origin, head, release, tags } = ready()
      r.git('push', '-q', 'origin', 'master')
      // Origin's side of the read switches the shared checkout once, as another thread might while the read waits.
      const wrapper = join(r.dir, '..', `upload-pack-${Date.now()}.sh`)
      const mark = `${wrapper}.done`
      writeFileSync(wrapper, `#!/bin/sh\nif [ ! -e '${mark}' ]; then touch '${mark}'; env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git -C '${r.dir}' checkout -q -b elsewhere; fi\nexec git-upload-pack "$@"\n`)
      execFileSync('chmod', ['+x', wrapper])
      r.git('config', 'remote.origin.uploadpack', wrapper)
      const out = release(`master@${head}`)
      rmSync(wrapper, { force: true })
      rmSync(mark, { force: true })
      expect(out.stderr).toContain('after reading origin, the checkout is on elsewhere')
      expect(out.status).toBe(1)
      expect(tags()).toEqual(['release-5'])
      expect(r.git('rev-parse', 'elsewhere').trim()).toBe(head)
      expect(r.git('rev-parse', 'master').trim()).toBe(head)
      expect(JSON.parse(readFileSync(join(r.dir, 'release.json'), 'utf8')).n).toBe(5)
      expect(execFileSync('git', ['--git-dir', origin, 'tag', '--list'], { env, encoding: 'utf8' })).toBe('')
    })

    it.runIf(bun)('another host pushes after the origin read and before the push: origin refuses it, and this run takes back its own bump and tag (R3-S6)', () => {
      const { r, origin, head, release, tags } = ready()
      r.git('push', '-q', 'origin', 'master')
      const other = mkdtempSync(join(tmpdir(), 'tc-release-far-'))
      dirs.push(other)
      execFileSync('git', ['clone', '-q', '-b', 'master', origin, other], { env })
      writeFileSync(join(other, 'far.ts'), 'export const far = 1\n')
      execFileSync('git', ['-C', other, 'add', '.'], { env })
      execFileSync('git', ['-C', other, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'far'], { env })
      // The far host's push lands in the instant before this one goes (the repo's pre-push hook stands in for it).
      const hooks = mkdtempSync(join(tmpdir(), 'tc-release-hooks-'))
      dirs.push(hooks)
      writeFileSync(join(hooks, 'pre-push'), `#!/bin/sh\nenv -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git -C '${other}' push -q origin master\nexit 0\n`)
      execFileSync('chmod', ['+x', join(hooks, 'pre-push')])
      r.git('config', 'core.hooksPath', hooks)
      const out = release(`master@${head}`)
      expect(out.status).toBe(1)
      expect(out.stderr).toContain('the bump and the tag were taken back, and nothing was released')
      expect(tags()).toEqual(['release-5'])
      expect(r.git('rev-parse', 'master').trim()).toBe(head)
      expect(r.git('status', '--porcelain', '--untracked-files=no').trim()).toBe('')
      expect(JSON.parse(readFileSync(join(r.dir, 'release.json'), 'utf8')).n).toBe(5)
      expect(execFileSync('git', ['--git-dir', origin, 'tag', '--list'], { env, encoding: 'utf8' })).toBe('')
      // The next sync fast-forwards over it: master here is an ancestor of origin's.
      r.git('fetch', '-q', 'origin')
      expect(() => r.git('merge-base', '--is-ancestor', 'master', 'origin/master')).not.toThrow()
    })

    it.runIf(bun)("another host's release-6 lands between the two reads of origin: this run takes the fetched commit, so nothing moves here, and the next sync fast-forwards (R6-S1)", () => {
      const { r, origin, head, release } = ready()
      r.git('push', '-q', 'origin', 'master')
      const other = mkdtempSync(join(tmpdir(), 'tc-release-far-'))
      dirs.push(other)
      execFileSync('git', ['clone', '-q', '-b', 'master', origin, other], { env })
      writeFileSync(join(other, 'release.json'), JSON.stringify({ n: 6, notes: 'far', ts: 2 }, null, 2) + '\n')
      execFileSync('git', ['-C', other, 'add', '.'], { env })
      execFileSync('git', ['-C', other, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'release: v6 — far'], { env })
      execFileSync('git', ['-C', other, 'tag', 'release-6'], { env })
      // Origin's side of the second read: the far host pushes its release (a child of the first read) and its tag first.
      const wrapper = join(r.dir, '..', `upload-pack-${Date.now()}.sh`)
      const count = `${wrapper}.n`
      writeFileSync(
        wrapper,
        `#!/bin/sh\necho x >> '${count}'\nif [ "$(wc -l < '${count}')" -eq 2 ]; then env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git -C '${other}' push -q --atomic origin master release-6; fi\nexec git-upload-pack "$@"\n`
      )
      execFileSync('chmod', ['+x', wrapper])
      r.git('config', 'remote.origin.uploadpack', wrapper)
      const out = release(`master@${head}`)
      r.git('config', '--unset', 'remote.origin.uploadpack')
      rmSync(wrapper, { force: true })
      rmSync(count, { force: true })
      expect(out.status).toBe(1)
      expect(out.stderr).toContain("origin's master has commits this checkout lacks")
      expect(r.git('rev-parse', 'master').trim()).toBe(head)
      expect(JSON.parse(readFileSync(join(r.dir, 'release.json'), 'utf8')).n).toBe(5)
      // No release-6 of this run's own here.
      expect(r.git('tag', '--list', 'release-6').trim()).toBe('')
      r.git('fetch', '-q', 'origin')
      expect(() => r.git('merge-base', '--is-ancestor', 'master', 'origin/master')).not.toThrow()
    })

    it.runIf(bun)("a release-N tag already here (made elsewhere and fetched) stops the bump with the branch untouched: the tag and the branch move in one ref transaction (R6-S1)", () => {
      const { r, head, release } = ready()
      // Some fetch brought another host's release-6 tag in, not on this branch.
      r.git('tag', 'release-6', 'release-5')
      const out = release(`master@${head}`)
      expect(out.status).toBe(1)
      expect(out.stderr).toContain('release-6 already exists here')
      expect(r.git('rev-parse', 'master').trim()).toBe(head)
      expect(r.git('rev-parse', 'release-6^{commit}').trim()).toBe(r.git('rev-parse', 'release-5^{commit}').trim())
      expect(JSON.parse(readFileSync(join(r.dir, 'release.json'), 'utf8')).n).toBe(5)
    })

    it.runIf(bun)("a sibling edits package.json while the refused push is out: the refs go back, and its edit is kept (R4-S1)", () => {
      const { r, origin, head, release, tags } = ready()
      r.git('push', '-q', 'origin', 'master')
      const other = mkdtempSync(join(tmpdir(), 'tc-release-far-'))
      dirs.push(other)
      execFileSync('git', ['clone', '-q', '-b', 'master', origin, other], { env })
      writeFileSync(join(other, 'far.ts'), 'export const far = 1\n')
      execFileSync('git', ['-C', other, 'add', '.'], { env })
      execFileSync('git', ['-C', other, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'far'], { env })
      // While the push is out: the far host wins, and a sibling here edits package.json and stages it.
      const edited = '{\n  "name": "x",\n  "version": "1.0.6",\n  "private": true,\n  "scripts": { "sibling": "true" }\n}\n'
      const hooks = mkdtempSync(join(tmpdir(), 'tc-release-hooks-'))
      dirs.push(hooks)
      const sibling = join(hooks, 'package.json')
      writeFileSync(sibling, edited)
      writeFileSync(
        join(hooks, 'pre-push'),
        `#!/bin/sh\nenv -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git -C '${other}' push -q origin master\ncp '${sibling}' '${r.dir}/package.json'\nenv -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git -C '${r.dir}' add package.json\nexit 0\n`
      )
      execFileSync('chmod', ['+x', join(hooks, 'pre-push')])
      r.git('config', 'core.hooksPath', hooks)
      const out = release(`master@${head}`)
      expect(out.status).toBe(1)
      expect(out.stderr).toContain('the bump and the tag were taken back, the refs alone: package.json changed in the checkout meanwhile and was kept as it is now, and nothing was released')
      expect(tags()).toEqual(['release-5'])
      expect(r.git('rev-parse', 'master').trim()).toBe(head)
      // The sibling's edit, on disk and staged, is as it left it; release.json, untouched by anyone, went back.
      expect(readFileSync(join(r.dir, 'package.json'), 'utf8')).toBe(edited)
      expect(r.git('diff', '--cached', '--name-only').trim()).toBe('package.json')
      expect(JSON.parse(readFileSync(join(r.dir, 'release.json'), 'utf8')).n).toBe(5)
    })

    it.runIf(bun)("the gate's own checkout of the same commit ran the typecheck green: its record is carried here, so the release's gate does not run it again (R4-S7)", () => {
      const { r, head } = ready()
      // The app's own checkout the batch's gate ran in, at the same commit, with its typecheck's green record.
      const tree = join(r.dir, '..', `batch-gate-${Date.now()}`)
      r.git('worktree', 'add', '-q', '--detach', tree, head)
      dirs.push(tree)
      const [dirOf, store, hashOf, readHash] = [gateDir, storeHash, typecheckHash, readStoredHash]
      store(dirOf(tree), hashOf(tree))
      const out = spawnSync('bun', [resolve(__dirname, 'release.ts'), 'notes', '--expect', `master@${head}`, '--green-from', tree], { cwd: r.dir, env, encoding: 'utf8' })
      expect(out.status).toBe(0)
      expect(out.stdout).toContain(`typecheck: green on this commit in the gate's own checkout (${tree}); not run again`)
      expect(readHash(dirOf(r.dir))).toBe(hashOf(tree))
      // A record for other inputs is not carried.
      store(dirOf(tree), 'another')
      const other = spawnSync('bun', [resolve(__dirname, 'release.ts'), 'notes', '--expect', `master@${r.git('rev-parse', 'HEAD').trim()}`, '--green-from', tree], { cwd: r.dir, env, encoding: 'utf8' })
      expect(other.stdout).not.toContain('not run again')
    })

    it.runIf(bun)('a push origin refuses for itself (its rights, a hook), its branch not moved: the words say the release did not reach origin, not that another host pushed (R4-S8)', () => {
      const { r, origin, head, release, tags } = ready()
      r.git('push', '-q', 'origin', 'master')
      writeFileSync(join(origin, 'hooks', 'pre-receive'), '#!/bin/sh\necho "no write access" >&2\nexit 1\n')
      execFileSync('chmod', ['+x', join(origin, 'hooks', 'pre-receive')])
      const out = release(`master@${head}`)
      expect(out.status).toBe(1)
      expect(out.stderr).toContain('no write access')
      expect(out.stderr).toContain('(git refused the push itself, as it says above; the release did not reach origin); the bump and the tag were taken back')
      expect(out.stderr).not.toContain('another host pushed')
      expect(tags()).toEqual(['release-5'])
    })

    it.runIf(bun)('a push origin refuses for itself while this checkout is ahead of origin (an earlier landing here not pushed): it does not blame another host (R6-S5)', () => {
      const { r, origin, head, release } = ready()
      // Origin holds the commit before this one: master here is ahead, and nothing moves origin meanwhile.
      r.git('push', '-q', 'origin', 'HEAD~1:refs/heads/master')
      writeFileSync(join(origin, 'hooks', 'pre-receive'), '#!/bin/sh\necho "no write access" >&2\nexit 1\n')
      execFileSync('chmod', ['+x', join(origin, 'hooks', 'pre-receive')])
      const out = release(`master@${head}`)
      expect(out.status).toBe(1)
      expect(out.stderr).toContain('(git refused the push itself, as it says above; the release did not reach origin)')
      expect(out.stderr).not.toContain('another host pushed')
    })

    it.runIf(bun)('on the named commit: the tag and the push name the release commit made right after it', () => {
      const { r, origin, head, release } = ready()
      const out = release(`master@${head}`)
      expect(out.status).toBe(0)
      const cut = r.git('rev-parse', 'release-6^{commit}').trim()
      expect(r.git('rev-parse', `${cut}^`).trim()).toBe(head)
      // It names the commit it pushed: a batch's deploy builds that one (R3-S1).
      expect(out.stdout).toContain(`pushed master at ${cut} and release-6 to origin`)
      const remote = (ref: string) => execFileSync('git', ['--git-dir', origin, 'rev-parse', ref], { env, encoding: 'utf8' }).trim()
      expect(remote('refs/heads/master')).toBe(cut)
      expect(remote('refs/tags/release-6^{commit}')).toBe(cut)
    })
  })
})
