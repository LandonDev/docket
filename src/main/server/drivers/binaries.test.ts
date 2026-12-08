import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const fake = { path: null as string | null }

vi.mock('./harness/child', async () => ({
  ...(await vi.importActual<typeof import('./harness/child')>('./harness/child')),
  resolveMuseBinary: async () => {
    if (!fake.path) throw new Error('muse not found on the login-shell PATH')
    return { path: fake.path }
  }
}))

const { checkProvider, harnessEnv } = await import('./binaries')

describe('the doctor row for Muse Code', () => {
  // A sh script as the launcher: POSIX hosts only.
  it.skipIf(process.platform === 'win32')('names the version the launcher prints when the binary is installed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'muse-doctor-'))
    const bin = join(dir, 'muse')
    writeFileSync(bin, '#!/bin/sh\necho "Muse Code 1.4.14 (1.4.14-R7309.1)"\n')
    chmodSync(bin, 0o755)
    fake.path = bin
    const report = await checkProvider('muse')
    expect(report).toEqual({ found: true, path: bin, version: 'Muse Code 1.4.14 (1.4.14-R7309.1)' })
  })

  it('reports the finder\'s words when the binary is absent', async () => {
    fake.path = null
    const report = await checkProvider('muse')
    expect(report.found).toBe(false)
    expect(report.error).toMatch(/muse not found/)
  })
})

describe('the environment a harness child gets', () => {
  it("carries no proof's token seed, which would let the child make any thread's token", async () => {
    vi.stubEnv('TEMP_CODE_APP_TOKEN_SEED', 'ab'.repeat(32))
    vi.stubEnv('TEMP_CODE_MAC_TOKEN_SEED', 'cd'.repeat(32))
    vi.stubEnv('TEMP_CODE_USER_DATA', '/tmp/tc-test')
    try {
      const env = await harnessEnv()
      expect(Object.keys(env).filter((k) => k.endsWith('_TOKEN_SEED'))).toEqual([])
      expect(env.TEMP_CODE_USER_DATA).toBe('/tmp/tc-test')
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('finding a binary on win32', () => {
  it('tries the name with each PATHEXT extension, in its order; the name alone elsewhere', async () => {
    const { binaryCandidates } = await import('./binaries')
    expect(binaryCandidates('/d', 'codex', 'linux')).toEqual([join('/d', 'codex')])
    expect(binaryCandidates('/d', 'codex', 'win32', '.COM;.EXE;.CMD')).toEqual(['codex.com', 'codex.exe', 'codex.cmd'].map((n) => join('/d', n)))
    expect(binaryCandidates('/d', 'node.exe', 'win32', '.EXE')).toEqual([join('/d', 'node.exe')])
  })

  it("resolves npm's codex.cmd to the codex.exe its platform package carries", async () => {
    const { npmShimExe } = await import('./binaries')
    const { mkdirSync } = await import('node:fs')
    const npm = mkdtempSync(join(tmpdir(), 'tc-npm-'))
    const shim = join(npm, 'codex.cmd')
    writeFileSync(shim, '@ECHO off\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n')
    expect(await npmShimExe(shim, 'codex')).toBeNull()
    const bin = join(npm, 'node_modules', '@openai', 'codex', 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'codex.exe'), '')
    expect(await npmShimExe(shim, 'codex')).toBe(join(bin, 'codex.exe'))
    // opencode's platform package keeps its program under bin/
    writeFileSync(join(npm, 'opencode.cmd'), '"%_prog%"  "%dp0%\\node_modules\\opencode-ai\\bin\\opencode" %*')
    const ocBin = join(npm, 'node_modules', 'opencode-ai', 'node_modules', 'opencode-windows-x64', 'bin')
    mkdirSync(ocBin, { recursive: true })
    writeFileSync(join(ocBin, 'opencode.exe'), '')
    expect(await npmShimExe(join(npm, 'opencode.cmd'), 'opencode')).toBe(join(ocBin, 'opencode.exe'))
    const other = join(npm, 'npx.cmd')
    writeFileSync(other, '"%_prog%" "%dp0%\\node_modules\\npm\\bin\\npx-cli.js" %*')
    expect(await npmShimExe(other, 'npx')).toBeNull()
  })
})

describe('withGitBash', () => {
  it("names a per-user Git for Windows' bash to Claude Code on Windows, keeps a set path, and touches nothing elsewhere", async () => {
    const { withGitBash } = await import('./binaries')
    const bash = 'C:\\Users\\tc\\AppData\\Local\\Programs\\Git\\bin\\bash.exe'
    const has = (path: string): boolean => path === bash
    expect(withGitBash({ LOCALAPPDATA: 'C:\\Users\\tc\\AppData\\Local' }, 'win32', has).CLAUDE_CODE_GIT_BASH_PATH).toBe(bash)
    const set = 'D:\\Git\\bin\\bash.exe'
    expect(withGitBash({ CLAUDE_CODE_GIT_BASH_PATH: set, LOCALAPPDATA: 'C:\\Users\\tc\\AppData\\Local' }, 'win32', (p) => p === set || has(p)).CLAUDE_CODE_GIT_BASH_PATH).toBe(set)
    expect(withGitBash({}, 'win32', () => false).CLAUDE_CODE_GIT_BASH_PATH).toBeUndefined()
    expect(withGitBash({ LOCALAPPDATA: 'x' }, 'linux', () => true).CLAUDE_CODE_GIT_BASH_PATH).toBeUndefined()
  })
})

describe("Antigravity's agy: where it is looked for and the version gate", () => {
  const help = 'Usage: antigravity acp [flags]\n  --app-data-dir  Path\n  --gemini-dir  Path\n'

  it('reads the version agy prints, bare or with a prefix', async () => {
    const { agyVersionOf } = await import('./binaries')
    expect(agyVersionOf('1.5.26\n')).toBe('1.5.26')
    expect(agyVersionOf('v1.5.26')).toBe('1.5.26')
    expect(agyVersionOf('agy_acp_server_1.1.1')).toBe('1.1.1')
    expect(agyVersionOf('no version here')).toBeNull()
  })

  it('takes 1.5.22 up to 2, and says why another version is refused', async () => {
    const { agyGateRefusal } = await import('./binaries')
    expect(agyGateRefusal('1.5.22', help)).toBeNull()
    expect(agyGateRefusal('1.5.26', help)).toBeNull()
    expect(agyGateRefusal('1.9.0', help)).toBeNull()
    expect(agyGateRefusal('1.5.21', help)).toBe('agy 1.5.21 is too old: Docket needs 1.5.22 or newer')
    expect(agyGateRefusal('1.4.30', help)).toMatch(/too old/)
    expect(agyGateRefusal('0.9.0', help)).toMatch(/too old/)
    expect(agyGateRefusal('2.0.0', help)).toBe('agy 2.0.0 is newer than Docket supports (1.5.22 up to 2)')
    expect(agyGateRefusal(null, help)).toBe('agy did not say its version')
    expect(agyGateRefusal('1.5.26', 'Usage: antigravity acp')).toBe('agy 1.5.26 has no acp command Docket can use')
  })

  it('looks at his setting first, then where the installer puts it', async () => {
    const { agyCandidates } = await import('./binaries')
    expect(agyCandidates('/opt/agy', 'linux', {}, '/home/x')).toEqual(['/opt/agy', '/home/x/.local/bin/agy'])
    expect(agyCandidates(null, 'darwin', {}, '/Users/x')).toEqual(['/Users/x/.local/bin/agy'])
    expect(agyCandidates('  ', 'win32', { LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' }, 'C:\\Users\\x')).toEqual([
      join('C:\\Users\\x\\AppData\\Local', 'agy', 'bin', 'agy.exe')
    ])
  })

  it.skipIf(process.platform === 'win32')('finds a binary inside the gate at the setting, with the update switch on every run', async () => {
    const { configureAgyPath, resolveAgyBinary } = await import('./binaries')
    const dir = mkdtempSync(join(tmpdir(), 'agy-'))
    const bin = join(dir, 'agy')
    const seen = join(dir, 'seen')
    writeFileSync(
      bin,
      `#!/bin/sh\necho "$AGY_CLI_DISABLE_AUTO_UPDATE" >> ${seen}\nif [ "$1" = "--version" ]; then echo 1.5.26; else echo "--gemini-dir --app-data-dir"; fi\n`
    )
    chmodSync(bin, 0o755)
    configureAgyPath(() => bin)
    await expect(resolveAgyBinary()).resolves.toEqual({ path: bin, version: '1.5.26' })
    const { readFileSync } = await import('node:fs')
    expect(readFileSync(seen, 'utf8')).toBe('true\ntrue\n')
  })

  it.skipIf(process.platform === 'win32')('counts a binary outside the gate as not installed, with the reason', async () => {
    const { firstAgyInGate } = await import('./binaries')
    const dir = mkdtempSync(join(tmpdir(), 'agy-old-'))
    const bin = join(dir, 'agy')
    writeFileSync(bin, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 1.4.5; else echo "--gemini-dir --app-data-dir"; fi\n')
    chmodSync(bin, 0o755)
    await expect(firstAgyInGate([join(dir, 'absent'), bin], {})).rejects.toThrow('agy 1.4.5 is too old: Docket needs 1.5.22 or newer')
    await expect(firstAgyInGate([], {})).rejects.toThrow('agy not found')
  })
})

describe("Antigravity's Doctor row and the installed fact", () => {
  it('reports the binary in the gate and tells the offered rule it is installed', async () => {
    const { agyDoctorRow } = await import('./binaries')
    const { antigravityHost, setAntigravityHost } = await import('@shared/antigravity')
    setAntigravityHost({ installed: false })
    await expect(agyDoctorRow(async () => ({ path: '/home/x/.local/bin/agy', version: '1.5.26' }))).resolves.toEqual({
      found: true,
      path: '/home/x/.local/bin/agy',
      version: '1.5.26'
    })
    expect(antigravityHost().installed).toBe(true)
  })

  it('reports the refusal in plain words and counts it as not installed', async () => {
    const { agyDoctorRow } = await import('./binaries')
    const { antigravityHost, setAntigravityHost } = await import('@shared/antigravity')
    setAntigravityHost({ installed: true })
    const refused = async (): Promise<never> => {
      throw new Error('agy 1.4.5 is too old: Docket needs 1.5.22 or newer')
    }
    await expect(agyDoctorRow(refused)).resolves.toEqual({ found: false, error: 'agy 1.4.5 is too old: Docket needs 1.5.22 or newer' })
    expect(antigravityHost().installed).toBe(false)
  })
})
