import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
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
    expect(win).toContain('fail "v$VERSION is not a published release"')
    expect(win).toContain('[ "$(git rev-parse -q --verify "v$VERSION^{commit}")" = "$SHA" ]')
    expect(win).not.toMatch(/gh release (create|delete)|--draft/)
    const dry = win.indexOf('if [ "$DRY" = 1 ]; then\n  echo "phase ✓ windows')
    expect(dry).toBeGreaterThan(-1)
    expect(win.indexOf('exit 0', dry)).toBeLessThan(win.indexOf('gh release upload'))
  })

  it('reads Latest before and after the upload and puts it back if it moved', () => {
    const before = win.indexOf('LATEST=$(gh api "repos/$REPO/releases/latest"')
    const upload = win.indexOf('gh release upload')
    const after = win.indexOf('AFTER=$(gh api "repos/$REPO/releases/latest"')
    expect(before).toBeGreaterThan(-1)
    expect(before).toBeLessThan(upload)
    expect(after).toBeGreaterThan(upload)
    expect(win).toContain('gh release edit "$LATEST" --repo "$REPO" --latest')
  })
})
