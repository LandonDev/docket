import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { PhaseTracker } from '../src/shared/releasePhases'
import { LEAVE_WINDOWS_ENV } from '../src/main/server/hostJobs'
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
    expect(at('release-relay.ts settle')).toBeLessThan(live)
    expect(at('refuse "the new zip does not satisfy the designated requirement of the installed app')).toBeLessThan(live)
    expect(code).toContain('for pid in $GATE_PID $PACK_PID $UPLOAD_PID; do')
  })

  it('sends the zip by its changed blocks only when the app says a host can build it, and whole on any trouble; its ask reaches the publish’s own output', () => {
    const fn = code.slice(at('upload_release() {'), code.indexOf('\n}\n', at('upload_release() {')) + 3)
    const run = (relay: string, sent: number): string[][] => {
      const fakes = `gh() { shift 6; echo "whole: $*"; }\nbun() { echo "ask"; return ${sent}; }\nVERSION=1.0.9 REPO=r FEED_NOW=1.0.8 ZIP=the.zip STAGE=/nowhere\n`
      const { stdout, stderr } = spawnSync('sh', ['-c', `${fakes}${fn}upload_release feed map 3>&1 >&2`], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', TEMP_CODE_RELAY: relay } })
      return [stdout, stderr].map((text) => text.split('\n').filter(Boolean))
    }
    expect(run('1', 0)).toEqual([['ask'], ['whole: feed map']])
    expect(run('1', 1)).toEqual([['ask'], ['whole: feed map', 'whole: the.zip']])
    expect(run('', 0)).toEqual([[], ['whole: feed map', 'whole: the.zip']])
  })

  it('stopped while it waits for the upload, it leaves with a failure, so the draft goes', () => {
    // The script's own traps over a stand-in for its clean-up: without the second, sh leaves with the last command's 0.
    const traps = code.split('\n').filter((line) => line.startsWith('trap '))
    const { stdout } = spawnSync('sh', ['-c', `on_exit() { echo "left with $1"; }\n${traps.join('\n')}\n(sleep 0.3; kill $$) &\nsleep 3 >/dev/null 2>&1 &\nwait $!`], { encoding: 'utf8' })
    expect(stdout).toBe('left with 143\n')
  })

  it('uploads the installers from nothing with the release, install.sh stamped with the signing team', () => {
    const upload = at('bg_phase upload')
    const stamp = at('sed "s/@DOCKET_TEAM@/$TEAM/" scripts/install/install.sh >dist/install.sh')
    expect(stamp).toBeLessThan(upload)
    expect(at('set -- "$@" dist/install.sh dist/install.ps1')).toBeLessThan(upload)
    expect(readFileSync(resolve(__dirname, 'install/install.sh'), 'utf8')).toContain("STAMPED_TEAM='@DOCKET_TEAM@'")
  })

  it('holds the zip to every installed copy, in /Applications and ~/Applications, before the draft is promoted; with none it says the check is skipped', () => {
    // One place reads the installed apps, in a dry run and a real publish alike: a dry run says whether an install would take the zip.
    const reads = code.split('\n').filter((line) => line.includes('/Applications'))
    expect(reads[0]).toBe('installed_apps "$PRODUCT" /Applications "$HOME/Applications" >"$STAGE/installed-apps"')
    expect(code).not.toContain('REFERENCE=$APP')
    // The checker's own input is closed: it cannot eat the list of copies the loop reads.
    const check = at('shipit_holds "$SQRL" "$installed" "$STAGE/unzipped/$PRODUCT.app" </dev/null ||')
    const refusal = at('refuse "the new zip does not satisfy the designated requirement of the installed app at $installed')
    const promoted = at('gh release edit "v$VERSION" --repo "$REPO" --draft=false')
    expect(check).toBeLessThan(refusal)
    expect(refusal).toBeLessThan(promoted)
    // A refusal exits 1 with the draft dropped: nothing reaches the feed.
    expect(code).toContain('refuse() {\n  echo "REFUSING TO PUBLISH $VERSION: $1" >&2\n  exit 1\n}')
    // No installed copy: said, never a silent compare of the new app with itself.
    expect(code).toContain('the check against an installed app is SKIPPED; the zip is held to the app it was made from')
    expect(at('SKIPPED')).toBeLessThan(promoted)
  })

  it("keeps the proofs' and the Windows pass's logs where the app says, when it runs them in a tree it will remove", () => {
    expect(code).toContain('PROOFS_LOG="${TEMP_CODE_GATE_DIR:-$(git rev-parse --git-dir)/temp-code-gate}/proofs.log"')
    const win = readFileSync(resolve(__dirname, 'release-publish-win.sh'), 'utf8')
    expect(win).toContain('LOG="${TEMP_CODE_GATE_DIR:-$(git rev-parse --absolute-git-dir)/temp-code-gate}/windows.log"')
  })

  it('adds the Windows files by default, only after the Mac release is live, and never fails on them', () => {
    expect(code).toMatch(/^WIN=\$\{TEMP_CODE_WIN:-1\}$/m)
    expect(code).toContain('--no-win) WIN=0 ;;')
    // the script itself packs and uploads nothing of Windows, and waits for no Windows feed
    expect(code).not.toContain('electron-builder --win')
    expect(code).not.toContain('setup.exe')
    expect(code).not.toContain('feed_version latest.yml')
    const pass = code.slice(at('windows_pass() {'), code.indexOf('\n}\n', at('windows_pass() {')))
    expect(pass).toContain('echo "phase – windows skipped (--no-win)"')
    // A Mac with no cargo-xwin: one plain line, nothing run, and the line says the files are still owed.
    expect(code).toContain('windows_tools() { PATH="$HOME/.cargo/bin:$PATH" cargo xwin --version >/dev/null 2>&1; }')
    expect(pass).toContain('if ! windows_tools; then\n    echo "phase – windows left to the box: no cargo-xwin on this Mac"\n    return 0')
    const t = new PhaseTracker()
    t.feed('phase – windows left to the box: no cargo-xwin on this Mac')
    expect([t.skipped.has('windows'), t.handed.has('windows')]).toEqual([true, true])
    const asked = new PhaseTracker()
    asked.feed('phase – windows skipped (--no-win)')
    expect([asked.skipped.has('windows'), asked.handed.has('windows')]).toEqual([true, false])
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

describe("the Windows build beside the Mac's (release-publish.sh)", () => {
  const made: string[] = []
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
  })
  const cut = (from: string, to: string): string => script.slice(script.indexOf(from), script.indexOf(to, script.indexOf(from)))
  const parts = [cut('kill_tree() {', 'on_exit() {'), cut('windows_begin() {', '# ── build ──')].join('\n')
  /** The script's own functions, over a stand-in for release-publish-win.sh that says how it was called. */
  const run = (win: string, body: string, env: Record<string, string> = {}, tools = true): string[] => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-win-beside-'))
    made.push(dir)
    mkdirSync(join(dir, 'scripts'))
    mkdirSync(join(dir, 'stage'))
    mkdirSync(join(dir, 'home/.cargo/bin'), { recursive: true })
    writeFileSync(join(dir, 'scripts/release-publish-win.sh'), `#!/bin/sh\necho "$@" >>calls\n${win}\n`, { mode: 0o755 })
    writeFileSync(join(dir, 'home/.cargo/bin/cargo'), `#!/bin/sh\nexit ${tools ? 0 : 1}\n`, { mode: 0o755 })
    const out = execFileSync('sh', ['-c', `set -e\nWIN=\${WIN:-1}; DRY=\${DRY:-0}; STAGE=$PWD/stage; WIN_PID=\n${parts}\n${body}\necho "exit $?"\n[ ! -f calls ] || sed 's/^/called: /' calls`], {
      cwd: dir,
      env: { PATH: '/usr/bin:/bin', HOME: join(dir, 'home'), TEMP_CODE_GATE_DIR: '/g', ...env },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    })
    return out.trim().split('\n')
  }
  const AHEAD = 'called: --built --ahead --step-aside --dist dist/win'
  /** Makes the files, waits for the release, then says what the real one says. */
  const slow = 'echo "phase › windows"; while [ ! -f live ]; do sleep 0.05; done; echo "windows: one"; sleep 0.3; echo "phase ✓ windows 1m02s"'

  it('works while the rest goes on, and says nothing until the release is live', () => {
    expect(run(slow, 'windows_begin; echo signing; touch live; sleep 0.8; echo live; windows_pass')).toEqual(['signing', 'live', 'phase › windows', 'windows: one', 'phase ✓ windows 1m02s', 'exit 0', AHEAD])
  })

  it('is waited for once the release is live when it is still at work, its lines passed on once each', () => {
    expect(run(slow, 'windows_begin; echo live; (sleep 0.5; touch live) & windows_pass')).toEqual(['live', 'phase › windows', 'windows: one', 'phase ✓ windows 1m02s', 'exit 0', AHEAD])
  })

  it('one that failed says why in its own proof line, and fails nothing', () => {
    const lines = run('echo "phase › windows"; echo "phase ✗ windows 40s"; echo "proof ✗ windows not built: x, log /g/windows.log"; exit 1', 'windows_begin; echo live; windows_pass')
    expect(lines).toEqual(['live', 'phase › windows', 'phase ✗ windows 40s', 'proof ✗ windows not built: x, log /g/windows.log', 'exit 0', AHEAD])
  })

  it('one killed without a word is a red Windows line all the same, which the app and the box read', () => {
    const lines = run('kill -9 $$', 'windows_begin; sleep 0.2; windows_pass')
    expect(lines).toEqual(['phase ✗ windows 0s', 'proof ✗ windows its build ended with 137 and no word, log /g/windows.log', 'exit 0', AHEAD])
    const t = new PhaseTracker()
    for (const line of lines) t.feed(line)
    expect([t.times.has('windows'), t.failed.has('windows'), t.proofs[0].log]).toEqual([true, true, '/g/windows.log'])
  })

  it('a dry run claims and uploads nothing, and TEMP_CODE_WIN_BESIDE=0 builds after the release as before', () => {
    expect(run('echo built', 'windows_begin; windows_pass', { DRY: '1' })).toEqual(['built', 'exit 0', 'called: --built --dry-run --dist dist/win'])
    expect(run('echo built', 'windows_begin; echo live; windows_pass', { TEMP_CODE_WIN_BESIDE: '0' })).toEqual(['live', 'built', 'exit 0', 'called: --built --step-aside --dist dist/win'])
  })

  it("starts nothing in a batch's publish, whose box makes them, and its line says they are left and not unasked for", () => {
    const lines = run('echo built', 'windows_begin; windows_pass', { ...LEAVE_WINDOWS_ENV, WIN: '0' })
    expect(lines).toEqual(['phase – windows left to the box: its batch builds them', 'exit 0'])
    const t = new PhaseTracker()
    t.feed(lines[0])
    expect([t.skipped.has('windows'), t.handed.has('windows')]).toEqual([true, true])
  })

  it('starts nothing with --no-win or on a Mac with no cargo-xwin', () => {
    expect(run('echo built', 'windows_begin; windows_pass', { WIN: '0' })).toEqual(['phase – windows skipped (--no-win)', 'exit 0'])
    expect(run('echo built', 'windows_begin; windows_pass', {}, false)).toEqual(['phase – windows left to the box: no cargo-xwin on this Mac', 'exit 0'])
  })

  it('ends with everything under it when the Mac half fails', () => {
    expect(at('[ -z "$WIN_PID" ] || kill_tree "$WIN_PID"')).toBeGreaterThan(at('if [ "$status" -ne 0 ]; then'))
    const lines = run('sh -c "sleep 60 & echo \\$! >deep; wait" & wait', 'windows_begin; while [ ! -s deep ]; do sleep 0.05; done; kill_tree "$WIN_PID"; sleep 0.2; if kill -0 "$(cat deep)" 2>/dev/null; then echo alive; else echo gone; fi')
    expect(lines).toEqual(['gone', 'exit 0', AHEAD])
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

  it("adds files only to a published release, from that release's own tag, and uploads nothing on a dry run", () => {
    // "v1.0.N is not a published release" is the uploader's own refusal (scripts/lib/releaseUpload.ts), read before anything is built.
    const check = win.indexOf('bun scripts/release-upload.ts check --tag "v$VERSION"')
    expect(check).toBeGreaterThan(-1)
    expect(win).toContain('[ "$(git rev-parse -q --verify "v$VERSION^{commit}")" = "$SHA" ]')
    expect(win).not.toMatch(/gh release (create|delete|upload|edit)|--draft/)
    const dry = win.indexOf('if [ "$DRY" = 1 ]; then\n  echo "phase ✓ windows')
    expect(dry).toBeGreaterThan(-1)
    const put = win.indexOf('  upload put --tag "v$VERSION"')
    expect(check).toBeLessThan(dry)
    expect(win.indexOf('exit 0', dry)).toBeLessThan(put)
    // A dry run claims nothing: the claim is made here under DRY = 0 before the build, and beside a publish on its draft.
    const first = win.indexOf('if [ "$DRY" = 0 ] && [ "$AHEAD" = 0 ]; then')
    const asked = win.slice(first, win.indexOf('\nfi\n', first))
    expect(asked).toMatch(/release-upload\.ts check [^\n]*\n\s+at_tag\n\s+own$/)
    const early = win.indexOf('[ "$DRY" = 1 ] || [ "$AHEAD" = 0 ] || own')
    expect(early).toBeGreaterThan(win.indexOf('release-upload.ts out'))
    expect(early).toBeLessThan(win.indexOf('bun scripts/release-win.ts'))
    expect(win.match(/\bown$/gm)).toHaveLength(2)
    // Made ahead, nothing goes up before the release is published and its tag names this commit.
    const live = win.indexOf('check --tag "v$VERSION" --until 2700')
    expect(live).toBeGreaterThan(dry)
    expect(win.indexOf('at_tag\n', live)).toBeLessThan(put)
  })

  it('claims the Windows files before it installs or builds anything, keeps the claim alive beside the build, and gives it up however it ends', () => {
    const claimed = win.indexOf('  take "nothing built or uploaded"')
    const held = win.indexOf('bun scripts/release-upload.ts hold --tag "v$VERSION" --claim "$CLAIM" --pid $$')
    expect(claimed).toBeGreaterThan(-1)
    expect(held).toBeGreaterThan(claimed)
    expect(held).toBeLessThan(win.indexOf('bun install --frozen-lockfile'))
    expect(win).toContain('trap cleanup EXIT')
    expect(win).toContain("trap 'exit 143' TERM INT HUP")
    expect(win).toContain('drop --tag "v$VERSION" --claim "$CLAIM"')
    // The Mac's publish steps aside for another pass at once: its proofs wait behind it. The app reads its line as files still owed.
    expect(code).toContain('scripts/release-publish-win.sh --built --step-aside --dist dist/win || true')
    const t = new PhaseTracker()
    t.feed('phase › windows')
    t.feed('phase – windows left to the box, since 12:01:05 UTC, last heard from 20s ago')
    expect([t.running, t.skipped.has('windows'), t.handed.get('windows')]).toEqual([null, true, 'left to the box, since 12:01:05 UTC, last heard from 20s ago'])
  })

  it('never hands the real token to a stand-in for GitHub', () => {
    expect(win).toMatch(/if \[ -n "\$TEMP_CODE_RELEASE_API" \]; then\n\s+GH_TOKEN=\$\{GH_TOKEN:-stand-in\}\n\s+else\n\s+GH_TOKEN=\$\{GH_TOKEN:-\$\(gh auth token/)
  })

  it("fails on the uploader's exit, not on what it printed", () => {
    // `|| rc=$?`: under set -e a failing uploader would leave the group before the code was written.
    expect(win).toContain('bun scripts/release-upload.ts "$@" 2>"$WHY" || rc=$?')
    expect(win).toContain('echo "$rc" >"$RC"')
    expect(win).toContain('"$DIST/Docket-$VERSION-win-x64.zip" || PUT=$?')
    expect(win).toContain('[ "$PUT" = 5 ] || fail "$(tail -1 "$WHY")"')
  })
})

describe("the publish's ShipIt check: the installed copies it is held to (scripts/lib/release-shipit.sh)", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tc-shipit-')))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const lib = resolve(__dirname, 'lib/release-shipit.sh')
  const app = (path: string): string => {
    mkdirSync(join(dir, path, 'Contents'), { recursive: true })
    return join(dir, path)
  }
  const found = (roots: string[], running?: string): string[] =>
    execFileSync('sh', ['-c', `. "${lib}"; installed_apps Docket ${roots.map((r) => `"${join(dir, r)}"`).join(' ')}`], {
      encoding: 'utf8',
      env: { PATH: '/usr/bin:/bin', HOME: dir, ...(running ? { TEMP_CODE_INSTALLED_APP: running } : {}) }
    })
      .split('\n')
      .filter(Boolean)

  it('finds the app in ~/Applications as well as /Applications, the running app first, TempCode.app too, and no copy twice', () => {
    // The Mac mini: nothing in /Applications, the installed app in ~/Applications.
    const home = app('mini/home/Applications/Docket.app')
    expect(found(['mini/Applications', 'mini/home/Applications'])).toEqual([home])
    // The app that started the publish names its own bundle: first, and not again when a folder holds it too.
    expect(found(['mini/Applications', 'mini/home/Applications'], home)).toEqual([home])
    const elsewhere = app('mini/elsewhere/Docket.app')
    expect(found(['mini/Applications', 'mini/home/Applications'], elsewhere)).toEqual([elsewhere, home])
    // The MacBook: /Applications, and an old TempCode.app from before the rename.
    const system = app('book/Applications/Docket.app')
    const old = app('book/Applications/TempCode.app')
    expect(found(['book/Applications', 'book/home/Applications'])).toEqual([system, old])
    // A link to a copy already found is that copy.
    mkdirSync(join(dir, 'book/home/Applications'), { recursive: true })
    symlinkSync(system, join(dir, 'book/home/Applications/Docket.app'))
    expect(found(['book/Applications', 'book/home/Applications'])).toEqual([system, old])
  })

  it('no installed copy prints nothing, and a named path that is no bundle is not taken', () => {
    expect(found(['none/Applications', 'none/home/Applications'])).toEqual([])
    writeFileSync(join(dir, 'not-an-app'), '')
    expect(found(['none/Applications'], join(dir, 'not-an-app'))).toEqual([])
    expect(found(['none/Applications'], join(dir, 'missing.app'))).toEqual([])
  })

  it("asks ShipIt's question of the checker, or of codesign with the installed app's own requirement when there is no Swift", () => {
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    const asked = join(dir, 'asked.log')
    const put = (name: string, body: string): void => {
      writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
      chmodSync(join(bin, name), 0o755)
    }
    // The compiled checker: its exit is the answer.
    put('sqrl-yes', `echo "$1|$2" >>"${asked}"; exit 0`)
    put('sqrl-no', 'echo "the update does not satisfy the installed requirement" >&2; exit 1')
    const holds = (checker: string): { status: number | null; out: string } => {
      const r = spawnSync('sh', ['-c', `. "${lib}"; shipit_holds "${checker}" /Apps/Docket.app /stage/Docket.app`], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir } })
      return { status: r.status, out: `${r.stdout}${r.stderr}` }
    }
    expect(holds(join(bin, 'sqrl-yes')).status).toBe(0)
    expect(readFileSync(asked, 'utf8').trim()).toBe('/Apps/Docket.app|/stage/Docket.app')
    expect(holds(join(bin, 'sqrl-no'))).toMatchObject({ status: 1, out: expect.stringContaining('does not satisfy') })
    // No checker: the installed app's designated requirement is read, and the new app verified against it.
    put('codesign', `case "$1" in
  -d) echo "Executable=$3/Contents/MacOS/Docket" >&2; echo 'designated => identifier "com.aliax.tempcode" and certificate leaf[subject.OU] = TEAM1' >&2 ;;
  --verify) echo "$*" >>"${asked}"; case "$*" in *TEAM1*) exit 0 ;; *) exit 3 ;; esac ;;
esac`)
    const viaCodesign = holds('')
    expect(viaCodesign.status).toBe(0)
    expect(viaCodesign.out).toContain('designated requirement of /Apps/Docket.app:')
    expect(readFileSync(asked, 'utf8').trim().split('\n').at(-1)).toBe('--verify --deep --strict -R=identifier "com.aliax.tempcode" and certificate leaf[subject.OU] = TEAM1 /stage/Docket.app')
    // An installed copy whose requirement cannot be read fails the check: no guess.
    put('codesign', 'echo "code object is not signed at all" >&2; exit 1')
    expect(holds('')).toMatchObject({ status: 2, out: expect.stringContaining('no designated requirement could be read from /Apps/Docket.app') })
  })
})

describe("a fresh tree's install: Electron's own files and the hub's packages (scripts/lib/release-install.sh)", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tc-publish-extras-')))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const lib = resolve(__dirname, 'lib/release-install.sh')
  const put = (path: string, text: string): void => {
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, text)
  }

  /** A clean tree made off a checkout that has its packages in place; the tree's own install left Electron bare. `bun` stands in for both installs. */
  function rig(name: string, bun: string): { main: string; tree: string; run: () => string; asked: () => string } {
    const main = join(dir, name, 'main')
    const tree = join(dir, name, 'tree')
    mkdirSync(main, { recursive: true })
    const git = (...args: string[]): void => void execFileSync('git', ['-C', main, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
    git('init', '-q', '-b', 'master')
    put(join(main, 'infra/hub/package.json'), '{ "name": "hub" }\n')
    put(join(main, 'infra/hub/package-lock.json'), '{ "lockfileVersion": 3 }\n')
    put(join(main, '.gitignore'), 'node_modules\n')
    git('add', '.')
    git('commit', '-q', '--no-verify', '-m', 'one')
    // The checkout's own packages, the same version and lockfile: a copy would be easy, and is never taken.
    put(join(main, 'node_modules/electron/package.json'), '{\n  "name": "electron",\n  "version": "39.8.10",\n  "main": "index.js"\n}\n')
    put(join(main, 'node_modules/electron/path.txt'), 'electron')
    put(join(main, 'node_modules/electron/dist/version'), '39.8.10')
    put(join(main, 'node_modules/electron/dist/electron'), "the checkout's binary")
    put(join(main, 'infra/hub/node_modules/wrangler/package.json'), '{ "from": "the checkout" }')
    git('worktree', 'add', '-q', '--detach', tree, 'HEAD')
    // What `bun install` leaves in a fresh tree: the package, no dist/, no path.txt.
    put(join(tree, 'node_modules/electron/package.json'), '{\n  "name": "electron",\n  "version": "39.8.10",\n  "main": "index.js"\n}\n')
    const bin = join(dir, name, 'bin')
    mkdirSync(bin)
    const asked = join(dir, name, 'bun.log')
    writeFileSync(join(bin, 'bun'), `#!/bin/sh\necho "$(pwd -P | sed 's|.*/tree|tree|'): $*" >>"${asked}"\n${bun}\n`)
    chmodSync(join(bin, 'bun'), 0o755)
    return {
      main,
      tree,
      run: () => execFileSync('sh', ['-c', `. "${lib}"; install_publish_extras "${join(dir, name, 'install.log')}"`], { cwd: tree, encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir } }),
      asked: () => readFileSync(asked, 'utf8')
    }
  }

  it("installs both in the tree (Electron by its own install.js, which checks its download; the hub by its lockfile) and copies nothing from the checkout", () => {
    // bun as the real installs behave: install.js writes Electron's files, the hub install its packages.
    const r = rig(
      'installs',
      `case "$*" in
  "node_modules/electron/install.js") mkdir -p node_modules/electron/dist && printf 39.8.10 >node_modules/electron/dist/version && printf installed >node_modules/electron/dist/electron && printf electron >node_modules/electron/path.txt ;;
  "install --frozen-lockfile") mkdir -p node_modules/wrangler && printf '{ "from": "the install" }' >node_modules/wrangler/package.json ;;
esac`
    )
    const out = r.run()
    expect(out).toBe("install: Electron's own files installed\ninstall: the hub's packages installed\n")
    expect(r.asked()).toBe('tree: node_modules/electron/install.js\ntree/infra/hub: install --frozen-lockfile\n')
    // The tree's files are the install's own, not the checkout's, though those were the same version and lockfile.
    expect(readFileSync(join(r.tree, 'node_modules/electron/dist/electron'), 'utf8')).toBe('installed')
    expect(readFileSync(join(r.tree, 'infra/hub/node_modules/wrangler/package.json'), 'utf8')).toBe('{ "from": "the install" }')
    expect(readFileSync(join(r.main, 'node_modules/electron/dist/electron'), 'utf8')).toBe("the checkout's binary")
    // Ready already: a second run says and does nothing.
    expect(r.run()).toBe('')
    // A version file with a leading v (as some Electron builds write it) is the same version: nothing is removed.
    writeFileSync(join(r.tree, 'node_modules/electron/dist/version'), 'v39.8.10')
    expect(r.run()).toBe('')
    expect(readFileSync(join(r.tree, 'node_modules/electron/dist/electron'), 'utf8')).toBe('installed')
    const script = readFileSync(lib, 'utf8')
    expect(script).not.toMatch(/\bcp -R/)
    expect(script).not.toContain('git-common-dir')
  })

  it('a failed install is one line each, never a failed publish, and leaves nothing half made', () => {
    const r = rig('fails', 'exit 1')
    const out = r.run()
    expect(out).toContain("install: Electron's own files are missing from node_modules/electron and could not be installed")
    expect(out).toContain('the proofs that start Electron will be red')
    expect(out).toContain("install: the hub's packages could not be installed")
    expect(existsSync(join(r.tree, 'node_modules/electron/dist'))).toBe(false)
    expect(existsSync(join(r.tree, 'infra/hub/node_modules'))).toBe(false)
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

  it('refuses a tree with an untracked file, names the files, and says what to do', () => {
    const r = rig({ draft: false, feed: '1.0.9' })
    writeFileSync(join(r.repo, 'PROJECT.md'), 'the project log, untracked by design\n')
    writeFileSync(join(r.repo, '.c2crop.ts'), '// scratch\n')
    const { status, out } = r.run()
    expect(status).toBe(1)
    expect(out).toContain('working tree is dirty — a release is built from committed files alone, and these are not:')
    expect(out).toContain('?? PROJECT.md')
    expect(out).toContain('?? .c2crop.ts')
    expect(out).toMatch(/What to do: commit or remove them, or leave this checkout as it is and publish from a clean tree at this commit:\n  git worktree add --detach \.\.\/publish-1\.0\.9 [a-f0-9]{7,} && cd \.\.\/publish-1\.0\.9 && bun run release:publish/)
    expect(out).toContain("The app's own Publish does this by itself.")
    // Refused before anything is asked of GitHub beyond the sign-in, and before any tag.
    expect(readFileSync(r.ghLog, 'utf8').trim().split('\n')).toEqual(['auth token'])
    expect(execFileSync('git', ['-C', r.repo, 'tag', '--list'], { encoding: 'utf8' })).toBe('')
  })

  it("pushes this checkout's master only when origin does not hold the commit: a clean tree off a checkout with its own unpushed work pushes the tag alone", () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-publish-push-'))
    made.push(dir)
    const origin = join(dir, 'origin.git')
    const repo = join(dir, 'repo')
    const bin = join(dir, '.bun', 'bin')
    mkdirSync(bin, { recursive: true })
    const gitIn = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    execFileSync('git', ['init', '-q', '--bare', '-b', 'master', origin])
    // By its git dir: a bare repository is not entered by path where safe.bareRepository is explicit.
    const atOrigin = (ref: string): string => execFileSync('git', ['--git-dir', origin, 'rev-parse', ref], { encoding: 'utf8' }).trim()
    execFileSync('git', ['init', '-q', '-b', 'master', repo])
    gitIn(repo, 'remote', 'add', 'origin', origin)
    writeFileSync(join(repo, 'package.json'), '{\n  "name": "docket",\n  "version": "1.0.9",\n  "private": true\n}\n')
    writeFileSync(join(repo, 'release.json'), '{\n  "n": 9,\n  "notes": []\n}\n')
    writeFileSync(join(repo, '.git', 'info', 'exclude'), 'scripts\n')
    gitIn(repo, 'add', 'package.json', 'release.json')
    gitIn(repo, 'commit', '-q', '--no-verify', '-m', 'release: v9')
    const released = gitIn(repo, 'rev-parse', 'HEAD')
    // The box cut and pushed the release; this checkout fetched it.
    gitIn(repo, 'push', '-q', 'origin', 'master')
    gitIn(repo, 'fetch', '-q', 'origin')
    // His own later commit in this checkout, never pushed.
    writeFileSync(join(repo, 'his-own.txt'), 'not for origin\n')
    gitIn(repo, 'add', 'his-own.txt')
    gitIn(repo, 'commit', '-q', '--no-verify', '-m', 'his own work')
    const script = (name: string, body: string): void => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
    script('security', `echo '  1) ABC "Developer ID Application: Test (TEAM1)"'`)
    // Not published yet; the draft's creation stops the run: the pushes before it are what is read.
    script('gh', `case "$*" in "auth token") echo token ;; "release view"*) exit 1 ;; *) exit 9 ;; esac`)
    script('curl', 'echo "version: 1.0.8"')
    const run = (cwd: string): string => {
      symlinkSync(resolve(__dirname), join(cwd, 'scripts'))
      const r = spawnSync('sh', [join(cwd, 'scripts', 'release-publish.sh')], { cwd, encoding: 'utf8', timeout: 60_000, env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, TMPDIR: dir } })
      return `${r.stdout}${r.stderr}`
    }
    // The app's way: a clean tree at the release's commit, off that checkout.
    const tree = join(dir, 'publish-1.0.9')
    gitIn(repo, 'worktree', 'add', '-q', '--detach', tree, released)
    expect(run(tree)).toContain('publishing 1.0.9')
    expect(atOrigin('refs/tags/v1.0.9')).toBe(released)
    // origin's master is where the box left it: his own commit stayed here.
    expect(atOrigin('refs/heads/master')).toBe(released)
    // By hand at a commit origin does not hold yet (the train's own publish): master is pushed, then the tag.
    writeFileSync(join(repo, 'package.json'), '{\n  "name": "docket",\n  "version": "1.0.10",\n  "private": true\n}\n')
    writeFileSync(join(repo, 'release.json'), '{\n  "n": 10,\n  "notes": []\n}\n')
    gitIn(repo, 'commit', '-q', '--no-verify', '-am', 'release: v10')
    const next = gitIn(repo, 'rev-parse', 'HEAD')
    run(repo)
    expect(atOrigin('refs/heads/master')).toBe(next)
    expect(atOrigin('refs/tags/v1.0.10')).toBe(next)
    // Only a release newer than the one the feed serves goes out, and never on a guess: HEAD may be any release on
    // master, and an older one published now would take Latest from a later one.
    const again = (): { status: number | null; stderr: string } => spawnSync('sh', [join(repo, 'scripts', 'release-publish.sh')], { cwd: repo, encoding: 'utf8', timeout: 60_000, env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, TMPDIR: dir } })
    gitIn(repo, 'tag', '-d', 'v1.0.10')
    script('curl', 'echo "version: 1.0.12"')
    expect(again()).toMatchObject({ status: 1, stderr: expect.stringContaining('the feed serves v1.0.12, which is not older than v1.0.10: publishing this one would take Latest from it') })
    script('curl', 'echo "version: 1.0.10"')
    expect(again().stderr).toContain('the feed serves v1.0.10, which is not older than v1.0.10')
    for (const unread of ['exit 7', 'echo "<html>502</html>"']) {
      script('curl', unread)
      expect(again()).toMatchObject({ status: 1, stderr: expect.stringContaining('the feed could not be read') })
    }
    // Refused before any tag is made here.
    expect(gitIn(repo, 'tag', '--list', 'v1.0.10')).toBe('')
    script('curl', 'echo "version: 1.0.8"')
    // A commit on neither master is refused.
    gitIn(repo, 'checkout', '-q', '--detach')
    gitIn(repo, 'commit', '-q', '--no-verify', '--allow-empty', '-m', 'off master')
    const off = spawnSync('sh', [join(repo, 'scripts', 'release-publish.sh')], { cwd: repo, encoding: 'utf8', timeout: 60_000, env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, TMPDIR: dir } })
    expect(off.status).toBe(1)
    expect(off.stderr).toContain("HEAD is not on master (origin's as last fetched, or this checkout's)")
  })

  it('still refuses a draft, and a release the feed does not serve', () => {
    for (const gh of [{ draft: true, feed: '1.0.9' }, { draft: false, feed: '1.0.8' }]) {
      const { status, out } = rig(gh).run()
      expect(status).toBe(1)
      expect(out).toContain('v1.0.9 is already published — commit something and let the train bump first')
    }
  })
})
