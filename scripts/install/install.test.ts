import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

/**
 * The installers (scripts/install/, docs/agents/pc-setup.md "From nothing"). install.sh runs for real here against a
 * feed in a folder, with stand-ins for the Mac's tools on its PATH (uname says Darwin arm64; codesign, ditto, spctl
 * and open record what they were asked), so its Mac half is proven on any host; the Linux half by its checks. The
 * rig runs install.ps1 for real (scripts/e2e-install-ps1.ts); here PowerShell's parser reads it where pwsh is.
 */

const SH = join(__dirname, 'install.sh')
const PS1 = join(__dirname, 'install.ps1')
const LINK = 'https://box.example.com/setup#v1.ABCDE-FGHIJ.' + 'k'.repeat(43)
const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function stub(bin: string, name: string, body: string): void {
  writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
  chmodSync(join(bin, name), 0o755)
}

/** A Mac as far as install.sh can tell, a feed holding a zip of `zipBytes` whose yml says `sha`. */
function mac(opts: { sign?: boolean; badSum?: boolean; installed?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'tc-install-'))
  made.push(root)
  const [bin, feed, home, log] = ['bin', 'feed', 'home', 'log'].map((d) => join(root, d))
  for (const d of [bin, feed, home, log]) mkdirSync(d)
  const zip = Buffer.from('a signed zip')
  writeFileSync(join(feed, 'Docket-1.0.9-arm64.zip'), zip)
  const sha = createHash('sha512').update(opts.badSum ? 'other' : zip).digest('base64')
  writeFileSync(join(feed, 'latest-mac.yml'), `version: 1.0.9\nfiles:\n  - url: Docket-1.0.9-arm64.zip\npath: Docket-1.0.9-arm64.zip\nsha512: ${sha}\n`)
  if (opts.installed) mkdirSync(join(home, 'Applications/Docket.app'), { recursive: true })
  stub(bin, 'uname', `case "$1" in -s) echo Darwin;; -m) echo arm64;; esac`)
  // curl -fsSL [--proto …] -o FILE URL, from the feed folder.
  stub(bin, 'curl', `out=; url=; while [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift;; --proto|--tlsv1.2) [ "$1" = --proto ] && shift;; -*) ;; *) url=$1;; esac; shift; done
f="${feed}/\${url##*/}"; [ -f "$f" ] || exit 22; if [ -n "$out" ]; then cp "$f" "$out"; else cat "$f"; fi`)
  stub(bin, 'ditto', `if [ "$1" = -x ]; then mkdir -p "$4/Docket.app/Contents"; else cp -R "$1" "$2"; fi`)
  stub(bin, 'codesign', `echo "$@" >> "${log}/codesign"; ${opts.sign === false ? 'exit 1' : 'exit 0'}`)
  stub(bin, 'spctl', 'exit 3')
  stub(bin, 'open', `printf '%s\\n' "$@" > "${log}/open"`)
  return { root, bin, feed, home, log }
}

function run(w: { bin: string; home: string; feed: string }, env: Record<string, string> = {}) {
  const r = spawnSync('sh', [SH], {
    env: { PATH: `${w.bin}:/usr/bin:/bin`, HOME: w.home, TMPDIR: w.home, DOCKET_RELEASE_URL: 'https://feed.example/download', DOCKET_TEAM: 'TEAM123', ...env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  })
  return { code: r.status, out: `${r.stdout}${r.stderr}` }
}

describe('install.sh', () => {
  it('parses under sh and bash', () => {
    expect(spawnSync('sh', ['-n', SH]).status).toBe(0)
    expect(spawnSync('bash', ['-n', SH]).status).toBe(0)
  })

  it('on a Mac: checks the zip against the feed and the team, installs into ~/Applications, opens it with the link, and never prints it', () => {
    const w = mac()
    const r = run(w, { DOCKET_SETUP_LINK: LINK })
    expect(r.code).toBe(0)
    expect(existsSync(join(w.home, 'Applications/Docket.app'))).toBe(true)
    expect(readFileSync(join(w.log, 'codesign'), 'utf8')).toContain('certificate leaf[subject.OU] = "TEAM123"')
    expect(readFileSync(join(w.log, 'open'), 'utf8').split('\n')).toEqual(['-n', join(w.home, 'Applications/Docket.app'), '--args', `--setup-link=${LINK}`, ''])
    expect(r.out).toContain('Installed Docket 1.0.9')
    expect(r.out).not.toContain('ABCDE')
  })

  it('takes the link from a file and deletes it, as setup over SSH sends it', () => {
    const w = mac()
    const file = join(w.home, 'link')
    writeFileSync(file, `${LINK}\n`)
    expect(run(w, { DOCKET_SETUP_LINK_FILE: file }).code).toBe(0)
    expect(existsSync(file)).toBe(false)
    expect(readFileSync(join(w.log, 'open'), 'utf8')).toContain(`--setup-link=${LINK}`)
  })

  it('refuses a download that does not match the feed, an app another team signed, and a copy stamped by no team', () => {
    const bad = mac({ badSum: true })
    expect(run(bad).out).toContain("does not match the release's checksum")
    expect(existsSync(join(bad.home, 'Applications/Docket.app'))).toBe(false)
    const other = mac({ sign: false })
    const r = run(other)
    expect(r.code).toBe(1)
    expect(r.out).toContain("not signed by Docket's developer")
    expect(existsSync(join(other.home, 'Applications/Docket.app'))).toBe(false)
    expect(run(mac(), { DOCKET_TEAM: '' }).out).toContain('names no signing team')
  })

  it('uses an install already there, and refuses what is not a setup link without echoing it', () => {
    const w = mac({ installed: true })
    expect(run(w, { DOCKET_SETUP_LINK: LINK }).out).toContain('installed already')
    expect(existsSync(join(w.log, 'codesign'))).toBe(false)
    const r = run(mac(), { DOCKET_SETUP_LINK: 'https://evil.example/nope?secret=XYZZY' })
    expect(r.code).toBe(1)
    expect(r.out).toContain('not a setup link')
    expect(r.out).not.toContain('XYZZY')
  })

  it('on Linux: refuses a tarball that does not match its .sha256', () => {
    const w = mac()
    stub(w.bin, 'uname', `case "$1" in -s) echo Linux;; -m) echo x86_64;; esac`)
    writeFileSync(join(w.feed, 'temp-code-out-1.0.9.tar.gz'), 'not the tarball')
    writeFileSync(join(w.feed, 'temp-code-out-1.0.9.tar.gz.sha256'), `${'0'.repeat(64)}  temp-code-out-1.0.9.tar.gz\n`)
    const r = run(w)
    expect(r.code).toBe(1)
    expect(r.out).toContain("does not match the release's checksum")
    expect(existsSync(join(w.home, '.local/bin/docket'))).toBe(false)
  })
})

describe('install.ps1', () => {
  const text = readFileSync(PS1, 'utf8')

  it('parses, where PowerShell is', () => {
    const pwsh = spawnSync('pwsh', ['-NoProfile', '-Command', `$e=$null; [void][Management.Automation.Language.Parser]::ParseFile('${PS1}', [ref]$null, [ref]$e); exit $e.Count`])
    if (pwsh.error) return // no pwsh on this host: the rig runs it
    expect(pwsh.status).toBe(0)
  })

  it('checks the installer against the feed, never exits his shell, and never writes the link out', () => {
    expect(text).toContain('SHA512')
    expect(text).toMatch(/\$Got -ne \$Want/)
    expect(text).not.toMatch(/^\s*exit\b/m)
    expect(text).not.toMatch(/Write-(Host|Output)[^\n]*\$Link/)
    expect(text).toContain('"--setup-link=$Link"')
  })
})
