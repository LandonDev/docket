import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseProofLine, redProofsNotice } from '../src/shared/releasePhases'
import { askedSkips, ASK_COMPUTER, computerChange, DUE_UNKNOWN_LINE, type Step } from './gate'

// release-publish.sh's order, read from the script: what stands between a
// commit and the feed, and what runs only after it.
const script = readFileSync(resolve(__dirname, 'release-publish.sh'), 'utf8')
const code = script
  .split('\n')
  .filter((line) => !line.trimStart().startsWith('#'))
  .join('\n')
const at = (text: string): number => {
  const i = code.indexOf(text)
  expect(i, text).toBeGreaterThan(-1)
  return i
}
const TOTAL = 'echo "phase ✓ total $(fmt $(( $(now) - T0 ))) $VERSION"'

describe('release-publish.sh', () => {
  it('runs the publish tier beside the build only with --gated; by default the proofs follow the total line', () => {
    expect(code).toMatch(/^GATED=\$\{TEMP_CODE_GATED:-0\}$/m)
    expect(code).toContain('--gated) GATED=1 ;;')
    const blocking = /^elif \[ "\$GATED" = 1 \]; then\n {2}bg_phase gate [^\n]*bun run gate --tier publish &$/m
    expect(code).toMatch(blocking)
    expect(code).toContain('echo "phase – gate after the release"')
    // the one other gate call is the proofs', and it runs after the feed in a real publish and a dry run alike
    expect(code.match(/bun run gate/g)).toHaveLength(2)
    expect(code).toMatch(/bun run gate --tier publish --after-release="\$PREV"/)
    const real = code.lastIndexOf(TOTAL)
    expect(code.indexOf('run_proofs\n', real)).toBeGreaterThan(real)
    const dry = code.indexOf(TOTAL)
    expect(dry).toBeLessThan(real)
    expect(code.indexOf('run_proofs\n', dry)).toBeLessThan(at('exit 0\nfi'))
  })

  it('never fails a live release on the proofs, and GATE_SKIP skips them too', () => {
    const proofs = code.slice(at('run_proofs() {'), code.indexOf('\n}\n', at('run_proofs() {')))
    expect(proofs).toContain('if [ -n "$GATE_SKIP" ]; then echo "phase – proofs skipped"; return 0; fi')
    expect(proofs).toContain('|| true; } |')
    expect(proofs).toMatch(/grep --line-buffered -E '\^\(phase\|proof\) ' \|\| true$/m)
    // the proofs' base: the version the feed served before this publish, never this one (R17-S3, proofs_base)
    expect(proofs).toContain('PREV=$(proofs_base "$VERSION" "$FEED_BEFORE")')
  })

  it('uploads to the draft beside the ShipIt check, and leaves draft only once the check and the upload are done', () => {
    const upload = at('bg_phase upload')
    const check = at('begin check')
    expect(upload).toBeLessThan(check)
    const live = at('--draft=false')
    expect(at('wait "$UPLOAD_PID"')).toBeLessThan(live)
    expect(at('refuse "the extracted zip fails Squirrel')).toBeLessThan(live)
    expect(code).toContain('for pid in $GATE_PID $PACK_PID $UPLOAD_PID; do')
  })

  it('uploads the installers from nothing with the release, install.sh stamped with the signing team', () => {
    const upload = at('bg_phase upload')
    const stamp = at('sed "s/@DOCKET_TEAM@/$TEAM/" scripts/install/install.sh >dist/install.sh')
    expect(stamp).toBeLessThan(upload)
    expect(at('set -- "$@" dist/install.sh dist/install.ps1')).toBeLessThan(upload)
    expect(readFileSync(resolve(__dirname, 'install/install.sh'), 'utf8')).toContain("STAMPED_TEAM='@DOCKET_TEAM@'")
  })

  it('reads /Applications only in a real publish', () => {
    const reads = code.split('\n').filter((line) => line.includes('/Applications'))
    expect(reads).toEqual(['  for installed in /Applications/Docket.app /Applications/TempCode.app; do'])
    expect(code).toContain('if [ "$DRY" = 0 ]; then\n  for installed in /Applications/Docket.app /Applications/TempCode.app; do')
  })

  it("names the bundle and its files by electron-builder.yml's productName", () => {
    expect(code).toContain("PRODUCT=$(sed -n 's/^productName: //p' electron-builder.yml)")
    expect(code).toContain('APP=$PWD/dist/mac-arm64/$PRODUCT.app')
    expect(code).toContain('ZIP="dist/$PRODUCT-$VERSION-arm64.zip"')
    const named = code.split('\n').filter((line) => /\bTempCode\b/.test(line))
    expect(named).toEqual(['  for installed in /Applications/Docket.app /Applications/TempCode.app; do'])
  })

  it('reads the feed once a second, for five minutes at most, instead of a fixed wait', () => {
    const feed = code.slice(at('begin feed'), code.lastIndexOf(TOTAL))
    expect(feed).not.toMatch(/sleep [2-9]/)
    expect(feed).toContain('sleep 1')
    expect(feed).toContain('[ "$tries" -lt 300 ]')
  })

  it('compiles the ShipIt check once per version of its source', () => {
    expect(code).toContain('SQRL="$SQRL_DIR/sqrlcheck-$(shasum -a 256 scripts/sqrlcheck.swift | cut -c1-16)"')
    expect(code).toMatch(/if \[ -x "\$SQRL" \] \|\| \{/)
  })

  it('makes the Windows files by default, only after the Mac release is live, and never fails on them', () => {
    expect(code).toMatch(/^WIN=\$\{TEMP_CODE_WIN:-1\}$/m)
    expect(code).toContain('--no-win) WIN=0 ;;')
    // nothing of Windows before the total line: no pack, no upload, no feed wait
    expect(code).not.toContain('electron-builder --win')
    expect(code).not.toContain('setup.exe')
    expect(code).not.toContain('feed_version latest.yml')
    const pass = code.slice(at('windows_pass() {'), code.indexOf('\n}\n', at('windows_pass() {')))
    expect(pass).toContain('echo "phase – windows skipped (--no-win)"')
    for (const call of pass.split('\n').filter((line) => line.includes('release-publish-win.sh'))) {
      for (const run of call.split(/; (?:else|then) /).filter((part) => part.includes('release-publish-win.sh'))) expect(run).toMatch(/--built.* \|\| true/)
    }
    // in a dry run and a real one alike: after the total line, before the proofs
    for (const total of [code.indexOf(TOTAL), code.lastIndexOf(TOTAL)]) {
      const windows = code.indexOf('windows_pass\n', total)
      expect(windows).toBeGreaterThan(total)
      expect(code.indexOf('run_proofs\n', total)).toBeGreaterThan(windows)
    }
  })
})

describe("the publish's proofs: the release they are measured from (R17-S3)", () => {
  it('is the version the feed served before this publish, not a tag a failed publish left: three tags, the middle one never published', () => {
    const repo = mkdtempSync(join(tmpdir(), 'tc-publish-base-'))
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
    const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8' }).trim()
    const commit = (path: string, tag: string): void => {
      mkdirSync(join(repo, path, '..'), { recursive: true })
      writeFileSync(join(repo, path), tag)
      git('add', '-A')
      git('commit', '-q', '-m', tag)
      git('tag', tag)
    }
    try {
      git('init', '-q', '-b', 'master')
      // 475 is live. 476 changed the computer code, pushed its tag and failed before the feed. 477 changes only the renderer.
      commit('README.md', 'v1.0.475')
      commit('native/tc-computer/Sources/A.swift', 'v1.0.476')
      commit('src/renderer/a.ts', 'v1.0.477')
      // The feed's version, captured before 477 was promoted.
      const base = (feed: string): string => execFileSync('sh', ['-c', `. "${resolve(__dirname, 'lib/release-baseline.sh')}"; proofs_base 1.0.477 "${feed}"`], { cwd: repo, encoding: 'utf8' }).trim()
      expect(base('1.0.475')).toBe('v1.0.475')
      const changed = git('diff', '--name-only', 'v1.0.475', 'HEAD').split('\n')
      expect(base('1.0.475')).toBe('v1.0.475')
      expect(computerChange(changed)).toBe('native/tc-computer/Sources/A.swift')
      // The screen rows stay off by default: only asked for.
      const screen: Step = { name: 'e2e-tc-computer', tier: 'publish', lane: 'computer', mac: true, screen: true, cmd: 'true', args: [], why: '' }
      expect(askedSkips([screen], {})).toEqual(new Map([['e2e-tc-computer', ASK_COMPUTER]]))
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  it('release-publish.sh reads the feed before it promotes the release, and the proofs take that version', () => {
    // In a real publish, read once the feed phase begins and before the release leaves draft; a dry run reads it too.
    const capture = code.lastIndexOf('FEED_BEFORE=$(feed_version latest-mac.yml 20 || true)')
    expect(capture).toBeGreaterThan(at('begin feed'))
    expect(capture).toBeLessThan(at('gh release edit "v$VERSION" --repo "$REPO" --draft=false'))
    expect(code.indexOf('FEED_BEFORE=$(feed_version latest-mac.yml 20 || true)\n  run_proofs')).toBeGreaterThan(-1)
    const proofs = code.slice(at('run_proofs() {'), code.indexOf('\n}\n', at('run_proofs() {')))
    expect(proofs).toContain('PREV=$(proofs_base "$VERSION" "$FEED_BEFORE")')
    expect(code).toContain('. scripts/lib/release-baseline.sh')
  })
})

describe("the publish's proofs when the feed cannot be read before the promotion (R18-S5)", () => {
  it('the read has a deadline, and with no published baseline the proofs run every row and say the baseline is unknown', () => {
    // The pre-promotion read is bounded: a stalled request cannot hold the promotion.
    expect(code).toMatch(/^feed_version\(\) \{ curl -sL \$\{2:\+--max-time "\$2"\}/m)
    expect(code).toContain('FEED_BEFORE=$(feed_version latest-mac.yml 20 || true)\ngh release edit "v$VERSION" --repo "$REPO" --draft=false')
    const repo = mkdtempSync(join(tmpdir(), 'tc-publish-base-'))
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
    try {
      for (const args of [['init', '-q', '-b', 'master'], ['commit', '-q', '--allow-empty', '-m', 'a'], ['tag', 'v1.0.475'], ['commit', '-q', '--allow-empty', '-m', 'b'], ['tag', 'v1.0.476']]) execFileSync('git', args, { cwd: repo, env })
      const base = (feed: string): string => execFileSync('sh', ['-c', `. "${resolve(__dirname, 'lib/release-baseline.sh')}"; proofs_base 1.0.477 "${feed}"`], { cwd: repo, encoding: 'utf8' }).trim()
      // The feed unread, or a version this checkout has no tag for: no baseline, not the unpublished 476.
      expect(base('')).toBe('')
      expect(base('1.0.470')).toBe('')
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
    // gate.ts with no baseline: every row runs (no path skips), and the left screen rows' line says it is unknown.
    expect(DUE_UNKNOWN_LINE).toBe('proof – computer-proofs not run, and the published baseline is unknown (the feed could not be read before the release), so a change to the computer code is not known; ask with --computer')
    const screen: Step = { name: 'e2e-tc-computer', tier: 'publish', lane: 'computer', mac: true, screen: true, cmd: 'true', args: [], why: '' }
    expect(askedSkips([screen], {})).toEqual(new Map([['e2e-tc-computer', ASK_COMPUTER]]))
  })
})

describe('release-publish-win.sh', () => {
  const win = readFileSync(resolve(__dirname, 'release-publish-win.sh'), 'utf8')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n')

  it("says a failure in one proof line, which the app reads as a notice beside the live release", () => {
    expect(win).toContain('echo "proof ✗ windows $1, log $LOG"')
    const row = parseProofLine('proof ✗ windows not built: cargo-xwin is missing, log /r/.git/temp-code-gate/windows.log')
    expect(row).toEqual({ row: 'windows', outcome: 'failed', note: 'not built: cargo-xwin is missing', log: '/r/.git/temp-code-gate/windows.log' })
    expect(redProofsNotice('1.0.367', [row!])).toBe(
      'The proofs after v1.0.367 are red: windows (not built: cargo-xwin is missing, log /r/.git/temp-code-gate/windows.log). The release stays live.'
    )
  })

  it("adds files only to a published release, from that release's own tag, and uploads nothing on a dry run", () => {
    // "v1.0.N is not a published release" is the uploader's own refusal (scripts/lib/releaseUpload.ts), read before anything is built.
    const check = win.indexOf('bun scripts/release-upload.ts check --tag "v$VERSION"')
    expect(check).toBeGreaterThan(-1)
    expect(win).toContain('[ "$(git rev-parse -q --verify "v$VERSION^{commit}")" = "$SHA" ]')
    expect(win).not.toMatch(/gh release (create|delete|upload|edit)|--draft/)
    const dry = win.indexOf('if [ "$DRY" = 1 ]; then\n  echo "phase ✓ windows')
    expect(dry).toBeGreaterThan(-1)
    const put = win.indexOf('bun scripts/release-upload.ts put ')
    expect(check).toBeLessThan(dry)
    expect(win.indexOf('exit 0', dry)).toBeLessThan(put)
    // A dry run asks GitHub nothing: every call of the uploader before the build sits under DRY = 0.
    const asked = win.slice(win.indexOf('if [ "$DRY" = 0 ]; then'), win.indexOf('\nfi\n', win.indexOf('if [ "$DRY" = 0 ]; then')))
    expect(asked).toContain('release-upload.ts check')
    expect(asked).toContain('already_live "nothing built or uploaded"')
  })

  it('reads the Windows half before the build and again right before the upload, and stops when it cannot be read', () => {
    const fn = win.slice(win.indexOf('already_live() {'), win.indexOf('\n}\n', win.indexOf('already_live() {')))
    expect(fn).toContain('bun scripts/release-upload.ts live --tag "v$VERSION" --feed latest.yml >>"$LOG" 2>"$WHY" || LIVE=$?')
    expect(fn).toMatch(/0\)\n[^]*exit 0/)
    expect(fn).toContain('1) ;;')
    expect(fn).toContain('*) fail "the release\'s Windows files could not be read')
    const first = win.indexOf('already_live "nothing built or uploaded"')
    const second = win.indexOf('already_live "another pass added them while this one built; nothing uploaded"')
    expect(first).toBeLessThan(win.indexOf('bun install --frozen-lockfile'))
    expect(second).toBeGreaterThan(win.indexOf('bun scripts/release-win.ts'))
    expect(second).toBeLessThan(win.indexOf('bun scripts/release-upload.ts put '))
  })

  it('never hands the real token to a stand-in for GitHub', () => {
    expect(win).toMatch(/if \[ -n "\$TEMP_CODE_RELEASE_API" \]; then\n\s+GH_TOKEN=\$\{GH_TOKEN:-stand-in\}\n\s+else\n\s+GH_TOKEN=\$\{GH_TOKEN:-\$\(gh auth token/)
  })

  it("fails on the uploader's exit, not on what it printed", () => {
    // `|| rc=$?`: under set -e a failing uploader would leave the group before the code was written.
    expect(win).toContain('"$DIST/Docket-$VERSION-win-x64.zip" 2>"$WHY" || rc=$?')
    expect(win).toContain('echo "$rc" >"$RC"')
    expect(win).toContain('[ "$(cat "$RC")" = 0 ] || fail "$(tail -1 "$WHY")"')
  })
})

describe('release-publish.sh asked for a release that is already out', () => {
  it('passes at once when the release is public and the feed serves it, and builds nothing', () => {
    const found = at('if gh release view "v$VERSION" --repo "$REPO" >/dev/null 2>&1; then')
    const pass = code.indexOf('echo "v$VERSION is already published and the feed serves it: nothing built, nothing uploaded"', found)
    expect(pass).toBeGreaterThan(found)
    const block = code.slice(found, code.indexOf('exit 1\n  fi', found))
    expect(block).toContain('--json isDraft --jq .isDraft 2>/dev/null)" = false ]')
    expect(block).toContain('[ "$(feed_version latest-mac.yml 20 || true)" = "$VERSION" ]')
    expect(block).toContain('echo "phase ✓ total $(fmt $(( $(now) - T0 ))) $VERSION"\n      exit 0')
    // before the tag is moved, the draft made or anything built
    expect(pass).toBeLessThan(at('git tag -f "v$VERSION"'))
    expect(pass).toBeLessThan(at('gh release create'))
    expect(pass).toBeLessThan(at('begin build'))
    // a draft, or a release the feed does not serve, is still refused
    expect(block).toContain('is already published — commit something and let the train bump first')
  })
})

// release-publish.sh RUN, not read: a scratch repo at v1.0.9 and fakes for gh, curl and security first on PATH. No
// network, no Keychain, no real release.
describe('release-publish.sh, run against a fake gh', () => {
  const made: string[] = []
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  function rig(gh: { draft: boolean; feed: string }): { repo: string; ghLog: string; run: () => { status: number | null; out: string } } {
    const dir = mkdtempSync(join(tmpdir(), 'tc-publish-run-'))
    made.push(dir)
    const repo = join(dir, 'repo')
    // The script puts $HOME/.bun/bin first on PATH (then /opt/homebrew/bin): the fakes live there, under the scratch HOME.
    const bin = join(dir, '.bun', 'bin')
    mkdirSync(repo)
    mkdirSync(bin, { recursive: true })
    const ghLog = join(dir, 'gh.log')
    writeFileSync(join(repo, 'package.json'), '{\n  "name": "docket",\n  "version": "1.0.9",\n  "private": true\n}\n')
    writeFileSync(join(repo, 'release.json'), '{\n  "n": 9,\n  "notes": []\n}\n')
    symlinkSync(resolve(__dirname), join(repo, 'scripts'))
    const git = (...args: string[]): void => void execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
    git('init', '-q', '-b', 'master')
    writeFileSync(join(repo, '.git', 'info', 'exclude'), 'scripts\n')
    git('add', 'package.json', 'release.json')
    git('commit', '-q', '--no-verify', '-m', 'release: v9')
    const script = (name: string, body: string): void => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
    script('security', `echo '  1) ABC "Developer ID Application: Test (TEAM1)"'`)
    script('gh', `echo "$*" >>${JSON.stringify(ghLog)}
case "$*" in
  "auth token") echo token ;;
  "release view v1.0.9 --repo LandonDev/docket --json isDraft --jq .isDraft") echo ${gh.draft} ;;
  "release view v1.0.9 --repo LandonDev/docket") exit 0 ;;
  *) echo "fake gh: not expected: $*" >&2; exit 9 ;;
esac`)
    script('curl', `echo "version: ${gh.feed}"`)
    return {
      repo,
      ghLog,
      run: () => {
        const r = spawnSync('sh', [join(repo, 'scripts', 'release-publish.sh')], { cwd: repo, encoding: 'utf8', timeout: 60_000, env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, TMPDIR: dir } })
        return { status: r.status, out: `${r.stdout}${r.stderr}` }
      }
    }
  }

  it('exits 0 at once for a release that is out and served, asking gh nothing more and pushing nothing', () => {
    const r = rig({ draft: false, feed: '1.0.9' })
    const { status, out } = r.run()
    expect(out).toContain('v1.0.9 is already published and the feed serves it: nothing built, nothing uploaded')
    expect(out).toMatch(/phase ✓ total \d+s 1\.0\.9/)
    expect(status).toBe(0)
    expect(readFileSync(r.ghLog, 'utf8').trim().split('\n')).toEqual(['auth token', 'release view v1.0.9 --repo LandonDev/docket', 'release view v1.0.9 --repo LandonDev/docket --json isDraft --jq .isDraft'])
    expect(execFileSync('git', ['-C', r.repo, 'tag', '--list'], { encoding: 'utf8' })).toBe('')
  })

  it('still refuses a draft, and a release the feed does not serve', () => {
    for (const gh of [{ draft: true, feed: '1.0.9' }, { draft: false, feed: '1.0.8' }]) {
      const { status, out } = rig(gh).run()
      expect(status).toBe(1)
      expect(out).toContain('v1.0.9 is already published — commit something and let the train bump first')
    }
  })
})
