import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const fake = { path: null as string | null }

vi.mock('./harness/child', async () => ({
  ...(await vi.importActual<typeof import('./harness/child')>('./harness/child')),
  resolveMuseBinary: async () => {
    if (!fake.path) throw new Error('muse not found on the login-shell PATH')
    return { path: fake.path }
  }
}))

vi.mock('./warm', async () => ({
  ...(await vi.importActual<typeof import('./warm')>('./warm')),
  retireWarm: vi.fn()
}))

const { bundledClaudeExe, readBundledClaudeVersion, checkProvider, claudeExecutable, harnessEnv, installOwner, installPlan, installProvider, newestVersion, runDoctor, threadCaps, updatePlan, updateProvider, withoutHostKeys } = await import('./binaries')
const { installingNow, launchGate } = await import('./installGate')
const { retireWarm } = await import('./warm')
const { AGENT_APPS } = await import('@shared/agentApps')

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

  it("carries none of the host's push keys or Node flags, nor any harness's thread caps", async () => {
    vi.stubEnv('TEMP_CODE_HUB_TOKEN', 'hub')
    vi.stubEnv('TEMP_CODE_HUB_URL', 'https://hub')
    vi.stubEnv('TEMP_CODE_APNS_KEY_PATH', '/k.p8')
    vi.stubEnv('NODE_OPTIONS', '--max-old-space-size=8192')
    try {
      const env = await harnessEnv()
      expect(Object.keys(env).filter((k) => /^TEMP_CODE_(HUB|APNS)_|^NODE_OPTIONS$/.test(k))).toEqual([])
      expect(env.GOMAXPROCS).toBe(process.env.GOMAXPROCS)
      expect(env.BUN_JSC_numberOfGCMarkers).toBe(process.env.BUN_JSC_numberOfGCMarkers)
      expect(withoutHostKeys({ TEMP_CODE_HUB_URL: 'x', NODE_OPTIONS: 'y', PATH: '/bin' })).toEqual({ PATH: '/bin' })
      // The SDK's version is the SDK's to stamp: an inherited one never rides to a child.
      expect(withoutHostKeys({ CLAUDE_AGENT_SDK_VERSION: '0.0.1', PATH: '/bin' })).toEqual({ PATH: '/bin' })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('caps runtime threads per harness on Linux alone', () => {
    expect(threadCaps('claude', 'linux')).toEqual({ BUN_JSC_numberOfGCMarkers: '2', BUN_JSC_numberOfDFGCompilerThreads: '1', BUN_JSC_numberOfFTLCompilerThreads: '1' })
    expect(threadCaps('antigravity', 'linux')).toEqual({ GOMAXPROCS: '4' })
    expect(threadCaps('claude', 'darwin')).toEqual({})
    expect(threadCaps('antigravity', 'darwin')).toEqual({})
    expect(threadCaps('claude', 'win32')).toEqual({})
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

describe('who owns an agent app, from its real path', () => {
  const mac = { platform: 'darwin' as const, home: '/Users/l', env: {}, siblings: [] }
  const linux = { platform: 'linux' as const, home: '/home/l', env: {}, siblings: [] }
  const win = { platform: 'win32' as const, home: 'C:\\Users\\l', env: { LOCALAPPDATA: 'C:\\Users\\l\\AppData\\Local' }, siblings: [] }

  it('reads an npm prefix on each platform', () => {
    expect(installOwner(AGENT_APPS.codex, '/home/l/.npm-global/lib/node_modules/@openai/codex/bin/codex.js', linux)).toEqual({ installer: 'npm', prefix: '/home/l/.npm-global' })
    expect(installOwner(AGENT_APPS.codex, '/opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js', mac)).toEqual({ installer: 'npm', prefix: '/opt/homebrew' })
    expect(installOwner(AGENT_APPS.codex, 'C:\\Users\\l\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.exe', win)).toEqual({
      installer: 'npm',
      prefix: 'C:\\Users\\l\\AppData\\Roaming\\npm'
    })
    expect(installOwner(AGENT_APPS.claude, '/usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js', mac)).toEqual({ installer: 'npm', prefix: '/usr/local' })
  })

  it('reads a Homebrew formula and a cask', () => {
    expect(installOwner(AGENT_APPS.codex, '/opt/homebrew/Cellar/codex/0.170.0/bin/codex', mac)).toEqual({ installer: 'brew', brew: { name: 'codex', cask: false } })
    expect(installOwner(AGENT_APPS.claude, '/opt/homebrew/Caskroom/claude-code/2.1.311/claude', mac)).toEqual({ installer: 'brew', brew: { name: 'claude-code', cask: true } })
  })

  it("reads each vendor's own layout", () => {
    expect(installOwner(AGENT_APPS.claude, '/home/l/.local/share/claude/versions/2.1.311', linux).installer).toBe('native')
    expect(installOwner(AGENT_APPS.claude, 'C:\\Users\\l\\.local\\bin\\claude.exe', win).installer).toBe('native')
    expect(installOwner(AGENT_APPS.cursor, '/Users/l/.local/share/cursor-agent/versions/2026.10.16-e3cb207/cursor-agent', mac).installer).toBe('vendor')
    expect(installOwner(AGENT_APPS.antigravity, '/home/l/.local/bin/agy', linux).installer).toBe('vendor')
    expect(installOwner(AGENT_APPS.antigravity, 'C:\\Users\\l\\AppData\\Local\\agy\\bin\\agy.exe', win).installer).toBe('vendor')
    expect(installOwner(AGENT_APPS.muse, '/home/l/.local/bin/muse', { ...linux, siblings: ['muse', '.muse-version', 'muse-bin-1.4.28'] }).installer).toBe('launcher')
  })

  it('says unknown for anything else', () => {
    expect(installOwner(AGENT_APPS.codex, '/home/l/bin/codex', linux).installer).toBe('unknown')
    expect(installOwner(AGENT_APPS.muse, '/home/l/.local/bin/muse', linux).installer).toBe('unknown')
    expect(installOwner(AGENT_APPS.antigravity, '/opt/agy/agy', linux).installer).toBe('unknown')
  })
})

describe('the update for an agent app', () => {
  const plan = (id: keyof typeof AGENT_APPS, owner: Parameters<typeof updatePlan>[1], path: string, current: string | null, newest: string | null, platform: NodeJS.Platform = 'linux') =>
    updatePlan(AGENT_APPS[id], owner, { path, current, newest, platform })

  it('gives each installer its exact command', () => {
    expect(plan('claude', { installer: 'native' }, '/h/.local/bin/claude', '2.1.311', '2.1.341')).toMatchObject({
      installer: 'native',
      newest: '2.1.341',
      behind: true,
      canUpdate: true,
      command: 'claude update',
      run: { argv: ['/h/.local/bin/claude', 'update'] }
    })
    expect(plan('codex', { installer: 'npm', prefix: '/h/.npm-global' }, '/h/.npm-global/bin/codex', '0.170.0', '0.171.0')).toMatchObject({
      command: "npm install -g --prefix '/h/.npm-global' @openai/codex@0.171.0",
      run: { shell: "npm install -g --prefix '/h/.npm-global' @openai/codex@0.171.0" }
    })
    expect(plan('codex', { installer: 'npm', prefix: 'C:\\npm' }, 'C:\\npm\\codex.cmd', '0.170.0', null, 'win32').command).toBe('npm install -g --prefix "C:\\npm" @openai/codex@latest')
    expect(plan('codex', { installer: 'brew', brew: { name: 'codex', cask: true } }, '/opt/homebrew/bin/codex', '0.170.0', '0.171.0', 'darwin').command).toBe('brew upgrade --cask codex')
    expect(plan('cursor', { installer: 'vendor' }, '/h/.local/bin/cursor-agent', '2026.10.16-e3cb207', '2026.12.10-878bda3')).toMatchObject({
      command: 'cursor-agent update',
      run: { argv: ['/h/.local/bin/cursor-agent', 'update'], lift: [] }
    })
  })

  it("updates Antigravity with its own updater's switch lifted for that run", () => {
    expect(plan('antigravity', { installer: 'vendor' }, '/h/.local/bin/agy', '1.5.26', '1.5.28')).toMatchObject({
      canUpdate: true,
      command: 'agy update',
      run: { argv: ['/h/.local/bin/agy', 'update'], lift: ['AGY_CLI_DISABLE_AUTO_UPDATE'] }
    })
  })

  it("updates Muse through its launcher, never through Codex's npm", () => {
    const muse = plan('muse', { installer: 'launcher' }, '/h/.local/bin/muse', '1.4.28-R10562.1', '1.4.30-R11000.1')
    expect(muse).toMatchObject({
      behind: true,
      canUpdate: true,
      command: 'MUSE_SYNC_UPDATE=1 muse --version',
      run: { argv: ['/h/.local/bin/muse', '--version'], env: { MUSE_SYNC_UPDATE: '1' }, lift: ['MUSE_NO_AUTO_UPDATE'] }
    })
    expect(muse.command).not.toMatch(/npm|codex/)
    expect(plan('muse', { installer: 'launcher' }, 'C:\\muse.cmd', '1.4.28', '1.4.30', 'win32')).toMatchObject({ canUpdate: false, why: 'Docket does not update Muse Code on Windows' })
  })

  it('refuses a newest version past the range, and a ceiling it cannot check', () => {
    expect(plan('muse', { installer: 'launcher' }, '/h/.local/bin/muse', '1.4.28', '1.5.0')).toEqual({
      installer: 'launcher',
      newest: '1.5.0',
      behind: true,
      canUpdate: false,
      why: 'Docket does not support Muse Code 1.5 yet'
    })
    expect(plan('antigravity', { installer: 'vendor' }, '/h/.local/bin/agy', '1.5.26', '2.0.1')).toMatchObject({ canUpdate: false, why: 'Docket does not support Antigravity 2 yet' })
    expect(plan('antigravity', { installer: 'vendor' }, '/h/.local/bin/agy', '1.5.26', null)).toMatchObject({ canUpdate: false, why: 'Docket could not read the newest Antigravity version' })
  })

  it("offers the vendor's installer for Claude's bundled CLI: the standalone it puts beside it wins while newer", () => {
    expect(plan('claude', { installer: 'bundled' }, '', '2.1.280', '2.1.341')).toEqual({
      installer: 'bundled',
      newest: '2.1.341',
      behind: true,
      canUpdate: true,
      command: 'curl -fsSL https://claude.ai/install.sh | bash',
      run: { shell: 'curl -fsSL https://claude.ai/install.sh | bash', lift: ['DISABLE_AUTOUPDATER'] }
    })
    expect(plan('claude', { installer: 'bundled' }, '', '2.1.280', '2.1.341', 'win32')).toMatchObject({
      canUpdate: true,
      command: 'irm https://claude.ai/install.ps1 | iex',
      run: { argv: ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://claude.ai/install.ps1 | iex'], lift: ['DISABLE_AUTOUPDATER'] }
    })
    // A bundled CLI already the newest is not behind: the row shows no control (AgentApps.tsx `offer`), Update all skips it.
    expect(plan('claude', { installer: 'bundled' }, '', '2.1.341', '2.1.341')).toMatchObject({ behind: false })
  })

  it('names what it cannot update, and an app already newest', () => {
    expect(plan('codex', { installer: 'unknown' }, '/h/bin/codex', '0.170.0', '0.171.0')).toMatchObject({ canUpdate: false, why: "Docket can't tell how /h/bin/codex was installed" })
    expect(plan('codex', { installer: 'npm', prefix: '/h' }, '/h/bin/codex', '0.171.0', '0.171.0')).toMatchObject({ behind: false, canUpdate: true })
  })
})

describe('an update while threads run', () => {
  // A scratch Muse launcher as the installer: it holds until the test lets it finish. POSIX hosts only.
  it.skipIf(process.platform === 'win32')('holds new launches until the installer ends, then puts down warm processes on the old binary', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'muse-update-'))
    const bin = join(dir, 'muse')
    writeFileSync(join(dir, '.muse-version'), '1.4.28-R10562.1\n')
    writeFileSync(
      bin,
      [
        '#!/bin/sh',
        'd=$(dirname "$0")',
        'if [ "$MUSE_SYNC_UPDATE" = 1 ]; then',
        '  [ -z "$MUSE_NO_AUTO_UPDATE" ] || { echo "its updater is still off" >&2; exit 3; }',
        '  while [ ! -f "$d/go" ]; do sleep 0.05; done',
        '  echo 1.4.30-R11000.1 > "$d/.muse-version"',
        'fi',
        'echo "Muse Code $(cat "$d/.muse-version")"',
        ''
      ].join('\n')
    )
    chmodSync(bin, 0o755)
    fake.path = bin
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ version: '1.4.30-R11000.1' })))
    try {
      const update = updateProvider('muse')
      const launch = launchGate('muse', { log: () => {} })
      let launched = false
      void launch.then(() => (launched = true))
      await new Promise((r) => setTimeout(r, 300))
      expect(launched).toBe(false)
      expect(retireWarm).not.toHaveBeenCalled()
      writeFileSync(join(dir, 'go'), '')
      const row = await update
      expect(row.version).toBe('Muse Code 1.4.30-R11000.1')
      expect(row.update).toMatchObject({ installer: 'launcher', behind: false })
      await launch
      expect(retireWarm).toHaveBeenCalledWith('muse', 'Muse Code updated:')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe("an agent app's install (K2)", () => {
  const plan = (id: keyof typeof AGENT_APPS, platform: NodeJS.Platform, newest: string | null = null) => installPlan(AGENT_APPS[id], { newest, platform })

  it("runs the vendor's own user-level installer: a shell line off Windows, PowerShell on it", () => {
    expect(plan('claude', 'darwin')).toEqual({ command: 'curl -fsSL https://claude.ai/install.sh | bash', run: { shell: 'curl -fsSL https://claude.ai/install.sh | bash' } })
    expect(plan('claude', 'win32')).toEqual({
      command: 'irm https://claude.ai/install.ps1 | iex',
      run: { argv: ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://claude.ai/install.ps1 | iex'] }
    })
    expect(plan('cursor', 'linux')).toMatchObject({ command: 'curl https://cursor.com/install -fsS | bash' })
    // npm's own line runs through the command shell on Windows too.
    expect(plan('codex', 'win32')).toEqual({ command: 'npm install -g @openai/codex', run: { shell: 'npm install -g @openai/codex' } })
    expect(plan('muse', 'darwin', '1.4.30-R11000.1')).toMatchObject({ command: 'curl -fsSL https://dev.meta.ai/install.sh | sh' })
    expect(plan('antigravity', 'win32', '1.5.30')).toMatchObject({ command: 'irm https://antigravity.google/cli/install.ps1 | iex' })
  })

  it('says why where the vendor gives no installer, or its newest is past the range or unread', () => {
    expect(plan('muse', 'win32', '1.4.30')).toEqual({ why: 'Docket has no installer for Muse Code on Windows' })
    expect(plan('cursor', 'win32')).toEqual({ why: 'Docket has no installer for Cursor on Windows' })
    expect(plan('antigravity', 'linux', '2.0.1')).toEqual({ why: 'Docket does not support Antigravity 2 yet' })
    expect(plan('antigravity', 'linux')).toEqual({ why: 'Docket could not read the newest Antigravity version' })
  })

  it.skipIf(process.platform === 'win32')('refuses an app that is already installed, and runs the update gate', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'muse-install-'))
    const bin = join(dir, 'muse')
    writeFileSync(bin, '#!/bin/sh\necho "Muse Code 1.4.28"\n')
    chmodSync(bin, 0o755)
    fake.path = bin
    await expect(installProvider('muse')).rejects.toThrow('Muse Code is already installed')
  })
})

describe('what an update puts down first', () => {
  it.skipIf(process.platform === 'win32')('runs `before` inside the install gate, so no launch takes the binary up again', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'muse-before-'))
    const bin = join(dir, 'muse')
    writeFileSync(join(dir, '.muse-version'), '1.4.28-R10562.1\n')
    writeFileSync(bin, '#!/bin/sh\nd=$(dirname "$0")\n[ "$MUSE_SYNC_UPDATE" = 1 ] && echo 1.4.30-R11000.1 > "$d/.muse-version"\necho "Muse Code $(cat "$d/.muse-version")"\n')
    chmodSync(bin, 0o755)
    fake.path = bin
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ version: '1.4.30-R11000.1' })))
    try {
      let gated: string | null = null
      const row = await updateProvider('muse', { before: () => void (gated = installingNow('muse')) })
      expect(gated).toBe('muse')
      expect(row.version).toBe('Muse Code 1.4.30-R11000.1')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('the newest version of an agent app', () => {
  it('is read from its source and kept an hour; a failed read is tried again after five minutes', async () => {
    const get = vi.fn(async () => JSON.stringify({ version: '0.171.0' }))
    expect(await newestVersion(AGENT_APPS.codex, get, 0)).toBe('0.171.0')
    expect(await newestVersion(AGENT_APPS.codex, get, 59 * 60_000)).toBe('0.171.0')
    expect(get).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledWith('https://registry.npmjs.org/@openai/codex/latest')
    const down = vi.fn(async (): Promise<string> => {
      throw new Error('offline')
    })
    expect(await newestVersion(AGENT_APPS.codex, down, 61 * 60_000)).toBeNull()
    expect(await newestVersion(AGENT_APPS.codex, down, 65 * 60_000)).toBeNull()
    expect(down).toHaveBeenCalledTimes(1)
    expect(await newestVersion(AGENT_APPS.codex, get, 67 * 60_000)).toBe('0.171.0')
  })
})

describe('the Doctor and the network', () => {
  // A sh script as Muse's launcher: POSIX hosts only.
  it.skipIf(process.platform === 'win32')('reads no newest version unless the caller asks for the update facts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'muse-doctor-'))
    fake.path = join(dir, 'muse')
    writeFileSync(fake.path, '#!/bin/sh\necho 1.4.14\n')
    chmodSync(fake.path, 0o755)
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    try {
      const local = await runDoctor()
      expect(local.muse.found).toBe(true)
      expect(local.muse.update).toBeUndefined()
      expect(fetch).not.toHaveBeenCalled()
      const asked = await runDoctor({ updates: true })
      expect(fetch).toHaveBeenCalled()
      expect(asked.muse.update?.installer).toBeDefined()
    } finally {
      fetch.mockRestore()
      fake.path = null
    }
  }, 60_000)
})

describe('every child runs with its own updater off', () => {
  it("carries Claude's, Muse's and Antigravity's switches", async () => {
    const env = await harnessEnv()
    expect(env).toMatchObject({ DISABLE_AUTOUPDATER: '1', MUSE_NO_AUTO_UPDATE: '1', AGY_CLI_DISABLE_AUTO_UPDATE: 'true' })
  })
})

describe('threads still on an older version', () => {
  it('names the versions other than the installed one, newest first, and none when it cannot read the installed one', async () => {
    const { withOlderThreads } = await import('./binaries')
    const row = { found: true, path: '/h/.local/bin/claude', version: '2.1.320 (Claude Code)' }
    expect(withOlderThreads(row, { '2.1.320': 3, '2.1.280': 2, '2.1.300': 1 }).olderThreads).toEqual([
      { version: '2.1.300', count: 1 },
      { version: '2.1.280', count: 2 }
    ])
    expect(withOlderThreads(row, { '2.1.320': 3 })).toBe(row)
    expect(withOlderThreads(row, undefined)).toBe(row)
    expect(withOlderThreads({ found: false }, { '2.1.280': 1 })).toEqual({ found: false })
  })
})

describe("the SDK's own Claude in a packed app", () => {
  it('is named beside the archive: the SDK would start it inside app.asar, where no process can', () => {
    const resolve = ((id: string) => `C:\\Docket\\resources\\app.asar\\node_modules\\${id.replaceAll('/', '\\')}`) as NodeJS.RequireResolve
    expect(bundledClaudeExe(resolve, 'win32', 'x64')).toBe(
      'C:\\Docket\\resources\\app.asar.unpacked\\node_modules\\@anthropic-ai\\claude-agent-sdk-win32-x64\\claude.exe'
    )
  })

  it('is left to the SDK in a loose app, or when the package is not there', () => {
    expect(bundledClaudeExe(((id: string) => `/app/node_modules/${id}`) as NodeJS.RequireResolve, 'darwin', 'arm64')).toBeNull()
    expect(bundledClaudeExe((() => { throw new Error('missing') }) as unknown as NodeJS.RequireResolve, 'win32', 'x64')).toBeNull()
  })

  // Else the SDK chooses between glibc and musl by a process report, which waits for every worker thread.
  it('is named on Linux where glibc and its CLI are there, and left to the SDK where one is not', () => {
    const resolve = (id: string): string => `/app/node_modules/${id}`
    const cli = (arch: string): string => `/app/node_modules/@anthropic-ai/claude-agent-sdk-linux-${arch}/claude`
    expect(bundledClaudeExe(resolve, 'linux', 'x64', () => true)).toBe(cli('x64'))
    expect(bundledClaudeExe(resolve, 'linux', 'arm64', () => true)).toBe(cli('arm64'))
    // the package's file is missing; a musl computer, with no glibc loader; a processor the SDK has no CLI for
    expect(bundledClaudeExe(resolve, 'linux', 'x64', (p) => p !== cli('x64'))).toBeNull()
    expect(bundledClaudeExe(resolve, 'linux', 'x64', (p) => p === cli('x64'))).toBeNull()
    expect(bundledClaudeExe(resolve, 'linux', 'riscv64', () => true)).toBeNull()
    // a loose app elsewhere stays the SDK's to resolve
    expect(bundledClaudeExe(resolve, 'darwin', 'arm64', () => true)).toBeNull()
    expect(bundledClaudeExe(resolve, 'win32', 'x64', () => true)).toBeNull()
  })

  it("reads the bundled CLI's version from the manifest beside the SDK, which the package does not export", () => {
    const sdk = join(process.cwd(), 'node_modules/@anthropic-ai/claude-agent-sdk')
    const pkg = JSON.parse(readFileSync(join(sdk, 'package.json'), 'utf8')) as { claudeCodeVersion: string }
    expect(readBundledClaudeVersion()).toBe(pkg.claudeCodeVersion)
    expect(readBundledClaudeVersion(() => '/nowhere/sdk.mjs')).toBeNull()
  })

  it('a CLI on the PATH wins over the bundled one', () => {
    const bundled = (): string => 'C:\\x\\claude.exe'
    expect(claudeExecutable({ path: '/usr/bin/claude' }, bundled)).toBe('/usr/bin/claude')
    expect(claudeExecutable({ path: null }, bundled)).toBe('C:\\x\\claude.exe')
    expect(claudeExecutable({ path: null }, () => null)).toBeUndefined()
  })

  it('is looked up at each start, never kept: an install that takes the package away under a running host leaves the SDK to look, and the next one is named', () => {
    const app = mkdtempSync(join(tmpdir(), 'tc-sdk-swap-'))
    const cli = join(app, '@anthropic-ai/claude-agent-sdk-linux-x64/claude')
    const now = (): string | undefined =>
      claudeExecutable({ path: null }, () => bundledClaudeExe((id) => join(app, id), 'linux', 'x64', (p) => p.startsWith('/lib64/') || existsSync(p)))
    expect(now()).toBeUndefined()
    mkdirSync(dirname(cli), { recursive: true })
    writeFileSync(cli, 'one version')
    expect(now()).toBe(cli)
    rmSync(dirname(cli), { recursive: true })
    expect(now()).toBeUndefined()
    mkdirSync(dirname(cli))
    writeFileSync(cli, 'the next version')
    expect(now()).toBe(cli)
    rmSync(app, { recursive: true })
  })
})
