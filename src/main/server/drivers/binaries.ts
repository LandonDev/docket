import { execFile } from 'node:child_process'
import { access, constants, readdir, readFile, realpath } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { ProviderId } from '@shared/catalog'
import { setAntigravityHost } from '@shared/antigravity'
import { hasAppBridge } from '../apptools'
import { commandShell, gitBash, pathOf, shellLine, withPath } from '../loginShell'

const execFileP = promisify(execFile)

/**
 * Binary resolution + doctor checks (docs/PLAN.md M5, Aliax lessons):
 *  - a GUI app's PATH lacks node/homebrew, so resolve through a login
 *    shell (`zsh -lc`), which loads .zprofile but NOT .zshrc — that also
 *    dodges the user's `codex` shell-function wrapper
 *  - .zshrc-only PATH edits are common though (cursor-agent installs its
 *    symlink into ~/.local/bin and appends the line there), so the usual
 *    per-user bin dirs get appended — after the login PATH, so anything
 *    the login shell already exports still wins
 *  - lookup walks that PATH in-process rather than asking a shell: same
 *    list the child will get, and shell functions can't shadow a binary
 *  - children get the login PATH and never inherit ELECTRON_RUN_AS_NODE
 */

const EXTRA_BIN_DIRS = [
  '.local/bin',
  '.bun/bin',
  '.cargo/bin',
  '.local/share/cursor-agent',
  '.npm-global/bin'
].map((d) => join(homedir(), d))

/** win32's per-user install dirs: npm's global prefix and Programs (the Windows environment already holds the rest). */
const WIN_BIN_DIRS = (env: NodeJS.ProcessEnv): string[] =>
  [env.APPDATA && join(env.APPDATA, 'npm'), env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs', 'nodejs')].filter((d): d is string => !!d)

let loginPathP: Promise<string> | null = null
/** The PATH a harness gets: the login shell's, or on win32 the Windows environment's (no login shell to ask), with the usual per-user dirs after it. */
export function loginPath(): Promise<string> {
  const win = process.platform === 'win32'
  loginPathP ??= (win ? Promise.resolve(pathOf()) : execFileP(commandShell().file, ['-lc', 'echo -n "$PATH"']).then((r) => r.stdout.trim()))
    .catch(() => pathOf())
    .then(async (path) => {
      const seen = new Set(path.split(delimiter).filter(Boolean))
      const extra: string[] = []
      for (const dir of [...EXTRA_BIN_DIRS, ...(win ? WIN_BIN_DIRS(process.env) : [])]) {
        if (seen.has(dir)) continue
        if (await exists(dir)) extra.push(dir)
      }
      return extra.length ? [path, ...extra].join(delimiter) : path
    })
  return loginPathP
}

function exists(path: string): Promise<boolean> {
  return access(path, constants.F_OK).then(
    () => true,
    () => false
  )
}

/**
 * Environment for spawned harnesses.
 *
 * A CLI gets the login PATH and none of the host's own build vars. Running
 * under `bun run dev` exports NODE_ENV=development and a pile of npm_* and
 * ELECTRON_* leftovers; dropping them keeps a dev instance spawning children
 * in the same environment the installed app gives them, so what you test is
 * what ships. ELECTRON_RUN_AS_NODE in particular breaks any Electron child.
 */
export async function harnessEnv(): Promise<NodeJS.ProcessEnv> {
  const env: NodeJS.ProcessEnv = withPath(process.env, await loginPath())
  for (const key of Object.keys(env)) {
    if (key.startsWith('ELECTRON_') || key.startsWith('npm_')) delete env[key]
  }
  // A proof's token seeds (macTools.ts MacThreadTokens.fromEnv): a child that read one could make any thread's token.
  for (const key of Object.keys(env)) if (key.endsWith('_TOKEN_SEED')) delete env[key]
  delete env.NODE_ENV
  delete env.NODE_ENV_ELECTRON_VITE
  delete env.NODE
  if (codexCa) env.CODEX_CA_CERTIFICATE = codexCa
  return withGitBash(env)
}

/**
 * win32: Claude Code's Bash tool needs Git for Windows' bash.exe and finds it
 * only where the machine-wide installer puts it; a per-user install
 * (%LOCALAPPDATA%\Programs\Git) is named to it by CLAUDE_CODE_GIT_BASH_PATH.
 * A path the person set is kept. Elsewhere nothing.
 */
export function withGitBash(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
  exists?: (path: string) => boolean
): NodeJS.ProcessEnv {
  if (platform !== 'win32') return env
  const bash = gitBash(env, exists)
  if (bash) env.CLAUDE_CODE_GIT_BASH_PATH = bash
  return env
}

let codexCa: string | null = null
/**
 * The CA behind the gateway's https ports. Codex reads CODEX_CA_CERTIFICATE
 * as an extra root, so a child trusts the loopback origin it is given
 * without any Keychain step; only codex looks at the variable, so every
 * harness child may carry it. Set by the gateway once its certificate loads.
 */
export function setCodexCaCertificate(path: string | null): void {
  codexCa = path
}

const binCache = new Map<string, Promise<string | null>>()
export function resolveBinary(name: string): Promise<string | null> {
  let p = binCache.get(name)
  if (!p) {
    p = (async () => {
      for (const dir of (await loginPath()).split(delimiter)) {
        if (!dir) continue
        for (const candidate of binaryCandidates(dir, name)) {
          if (!(await executable(candidate))) continue
          return process.platform === 'win32' && /\.cmd$/i.test(candidate) ? ((await npmShimExe(candidate, name)) ?? candidate) : candidate
        }
      }
      return null
    })()
    binCache.set(name, p)
  }
  return p
}

/**
 * The files a name can be in one PATH dir: the name itself, and on win32 the
 * name with each of PATHEXT's extensions in its order (`claude.exe`, an npm
 * `codex.cmd`).
 */
export function binaryCandidates(dir: string, name: string, platform: NodeJS.Platform = process.platform, pathext = process.env.PATHEXT): string[] {
  if (platform !== 'win32') return [join(dir, name)]
  const exts = (pathext || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
  return /\.[a-z0-9]+$/i.test(name) ? [join(dir, name)] : exts.map((ext) => join(dir, name + ext.toLowerCase()))
}

/**
 * The native program behind an npm `.cmd` shim, when its package carries one:
 * Node will not spawn a `.cmd` without a shell, and a shell would have to
 * quote every argument. The shim runs `node_modules/<pkg>/bin/<x>.js`; the
 * program is in the package or in a platform package beside it, under
 * `vendor/<triple>/bin/` (Codex: `@openai/codex-win32-x64`) or `bin/`
 * (opencode's `opencode-windows-x64`).
 */
export async function npmShimExe(shim: string, name: string): Promise<string | null> {
  const text = await readFile(shim, 'utf8').catch(() => '')
  const m = text.match(/%dp0%\\(node_modules\\.+?)\\bin\\[^"\\]+"/)
  if (!m) return null
  const pkg = join(dirname(shim), ...m[1].split('\\'))
  const dirs = async (dir: string): Promise<string[]> =>
    (await readdir(dir, { withFileTypes: true }).catch(() => [])).flatMap((e) => (e.isDirectory() ? [join(dir, e.name)] : []))
  // The package, its own node_modules (scoped or not), and the global node_modules it sits in.
  const packages = [pkg]
  for (const root of [join(pkg, 'node_modules'), dirname(pkg).endsWith('node_modules') ? dirname(pkg) : join(dirname(pkg), '..')]) {
    for (const dir of await dirs(root)) packages.push(...(/[\\/]@[^\\/]+$/.test(dir) ? await dirs(dir) : [dir]))
  }
  for (const dir of packages) {
    if (dir !== pkg && !dir.includes(name)) continue
    for (const triple of await readdir(join(dir, 'vendor')).catch(() => [] as string[])) {
      const exe = join(dir, 'vendor', triple, 'bin', `${name}.exe`)
      if (await exists(exe)) return exe
    }
    const exe = join(dir, 'bin', `${name}.exe`)
    if (await exists(exe)) return exe
  }
  return null
}

function executable(path: string): Promise<boolean> {
  // Windows has no execute bit: a file that is there runs.
  return access(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK).then(
    () => true,
    () => false
  )
}

/**
 * scripts/app-mcp-bridge.mjs needs a plain node process — the packaged
 * app ships with `electronFuses.runAsNode: false`, so ELECTRON_RUN_AS_NODE
 * launches a second TempCode instead, which the single-instance lock then
 * kills. Prefer a real `node` (≥22, for the global WebSocket client) or
 * `bun` off the login PATH; the Electron-as-node trick is a last resort,
 * correct in dev (where the fuse is on) but not in a packaged build.
 */
export interface AppBridgeLaunch {
  command: string
  env: Record<string, string>
  note?: string
}

const MIN_BRIDGE_NODE_MAJOR = 22

async function nodeMajorVersion(path: string): Promise<number | null> {
  try {
    const { stdout } = await execFileP(path, ['--version'], { timeout: 10_000 })
    const major = Number(stdout.trim().replace(/^v/, '').split('.')[0])
    return Number.isFinite(major) ? major : null
  } catch {
    return null
  }
}

export async function resolveAppBridgeLaunch(): Promise<AppBridgeLaunch> {
  const node = await resolveBinary('node')
  if (node) {
    const major = await nodeMajorVersion(node)
    const note =
      major != null && major < MIN_BRIDGE_NODE_MAJOR
        ? `app-mcp-bridge.mjs wants node ${MIN_BRIDGE_NODE_MAJOR}+, found ${node} at ${major}`
        : undefined
    return { command: node, env: {}, note }
  }
  const bun = await resolveBinary('bun')
  if (bun) return { command: bun, env: {} }
  return {
    command: process.execPath,
    env: { ELECTRON_RUN_AS_NODE: '1' },
    note: 'no node or bun on the login PATH — falling back to Electron-as-node, which only works in dev'
  }
}

// ── antigravity: Google's `agy`, found and gated ─────────────────────
//
// Docket runs the unmodified `agy acp` (docs/agents/antigravity.md). The
// lookup: his path setting, then where Google's installer puts it
// (`~/.local/bin/agy`; win32 `%LOCALAPPDATA%\agy\bin\agy.exe`), then the
// login PATH. A binary outside the gate counts as not installed, with the
// reason the Doctor row shows. Every run of it carries
// AGY_CLI_DISABLE_AUTO_UPDATE: the version we proved is the version that runs.

/** The versions proven: 1.5.22 is the first with `agy usage`; 2 may move the ACP shape again. */
export const AGY_MIN_VERSION = [1, 5, 22] as const
export const AGY_BELOW_MAJOR = 2
/** Keeps agy from replacing itself in the background during a run. */
export const AGY_NO_UPDATE = { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' } as const

let agyPathSetting: () => string | null = () => null
/** The host's `antigravity.binaryPath` setting, read at each lookup (server boot wires it to the settings table). */
export function configureAgyPath(read: () => string | null): void {
  agyPathSetting = read
  agyP = null
}

/** `1.5.26`, `v1.5.26` or `agy_acp_server_1.5.26` → `1.5.26`; null when the text names no version. */
export function agyVersionOf(text: string): string | null {
  return text.match(/(?:^|[\sv_])(\d+\.\d+\.\d+)\b/)?.[1] ?? null
}

/** Why a binary that printed this version and this `acp --help` cannot run threads; null when it can. */
export function agyGateRefusal(version: string | null, acpHelp: string): string | null {
  if (!version) return 'agy did not say its version'
  const v = version.split('.').map(Number)
  const min = AGY_MIN_VERSION.join('.')
  if (v[0] >= AGY_BELOW_MAJOR) return `agy ${version} is newer than Docket supports (${min} up to 2)`
  for (let i = 0; i < 3; i++) {
    if (v[i] === AGY_MIN_VERSION[i]) continue
    if (v[i] < AGY_MIN_VERSION[i]) return `agy ${version} is too old: Docket needs ${min} or newer`
    break
  }
  if (!/--gemini-dir/.test(acpHelp) || !/--app-data-dir/.test(acpHelp)) return `agy ${version} has no acp command Docket can use`
  return null
}

/** Where to look, in order: the setting, the installer's own place, then the login PATH's `agy` (resolved by the caller). */
export function agyCandidates(setting: string | null, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home = homedir()): string[] {
  const own = platform === 'win32' ? (env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe') : null) : join(home, '.local', 'bin', 'agy')
  return [setting?.trim() || null, own].filter((p): p is string => !!p)
}

export interface AgyBinary {
  path: string
  version: string
}

let agyP: Promise<AgyBinary> | null = null
/** The `agy` threads run, inside the gate. Throws with the reason a Doctor row shows; a failure is not cached. */
export function resolveAgyBinary(): Promise<AgyBinary> {
  agyP ??= (async () => {
    const onPath = await resolveBinary('agy')
    return firstAgyInGate([...agyCandidates(agyPathSetting()), ...(onPath ? [onPath] : [])], { ...(await harnessEnv()), ...AGY_NO_UPDATE })
  })()
  agyP.catch(() => (agyP = null))
  return agyP
}

/** The first of these paths that runs and passes the gate; else throws the first refusal heard. */
export async function firstAgyInGate(paths: readonly string[], env: NodeJS.ProcessEnv): Promise<AgyBinary> {
  let first: string | null = null
  for (const path of new Set(paths)) {
    if (!(await executable(path))) continue
    const out = (args: string[]): Promise<string> =>
      execFileP(path, args, { env, timeout: 20_000 }).then(
        (r) => `${r.stdout}\n${r.stderr}`,
        (e: { stdout?: string; stderr?: string }) => `${e.stdout ?? ''}\n${e.stderr ?? ''}`
      )
    const version = agyVersionOf(await out(['--version']))
    const refusal = agyGateRefusal(version, await out(['acp', '--help']))
    if (!refusal && version) return { path, version }
    first ??= refusal
  }
  throw new Error(first ?? 'agy not found')
}

export interface DoctorReport {
  found: boolean
  path?: string
  version?: string
  error?: string
}

/** The Doctor's row for agy, and the host's `installed` fact behind the offered rule (src/shared/antigravity.ts). */
export async function agyDoctorRow(resolve: () => Promise<AgyBinary> = resolveAgyBinary): Promise<DoctorReport> {
  const row: DoctorReport = await resolve().then(
    ({ path, version }) => ({ found: true, path, version }),
    (err: unknown) => ({ found: false, error: err instanceof Error ? err.message : 'agy not found' })
  )
  setAntigravityHost({ installed: row.found })
  return row
}

const BIN_NAME: Record<ProviderId, string> = {
  claude: 'claude',
  codex: 'codex',
  cursor: 'cursor-agent',
  grok: 'grok',
  opencode: 'opencode',
  pi: 'pi',
  omp: 'omp',
  fx: 'fx',
  muse: 'muse',
  antigravity: 'agy'
}

/** The ported harnesses resolve through their own finders (extra install
 *  dirs, fx's agent check); `--version` is not probed for them, except
 *  muse, whose version the doctor row shows against the SDK's pin. */
const PORTED: Partial<Record<ProviderId, () => Promise<{ path: string }>>> = {}
const VERSIONED_PORTED = new Set<ProviderId>(['muse'])
async function portedResolver(provider: ProviderId): Promise<(() => Promise<{ path: string }>) | null> {
  if (!['grok', 'opencode', 'pi', 'omp', 'fx', 'muse'].includes(provider)) return null
  if (!PORTED[provider]) {
    const child = await import('./harness/child')
    Object.assign(PORTED, {
      grok: child.resolveGrokBinary,
      opencode: child.resolveOpenCodeBinary,
      pi: child.resolvePiBinary,
      omp: child.resolveOmpBinary,
      fx: child.resolveFxBinary,
      muse: child.resolveMuseBinary
    })
  }
  return PORTED[provider] ?? null
}

// ── claude: bundled SDK CLI vs standalone install ────────────────────
//
// The claude provider runs through the Agent SDK, which pins its own CLI
// build — and the API rejects requests from CLIs too old for a new model
// ("version 2.1.251 or newer is required"). `claude update` only touches
// the user's standalone install, so sessions spawn that standalone CLI
// whenever it's newer than the bundled one (pathToClaudeCodeExecutable);
// the bundled CLI remains the fallback and updates with app releases.

let bundledClaudeV: string | null | undefined
function bundledClaudeVersion(): string | null {
  if (bundledClaudeV === undefined) {
    try {
      const req = createRequire(import.meta.url)
      const manifest = req('@anthropic-ai/claude-agent-sdk/manifest.json') as { version?: string }
      bundledClaudeV = manifest.version ?? null
    } catch {
      bundledClaudeV = null
    }
  }
  return bundledClaudeV
}

const parseV = (v: string): number[] => (v.match(/\d+(\.\d+)+/)?.[0] ?? '0').split('.').map(Number)
const newerV = (a: string, b: string): boolean => {
  const [x, y] = [parseV(a), parseV(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d !== 0) return d > 0
  }
  return false
}

export interface ClaudeChoice {
  /** standalone CLI to spawn via pathToClaudeCodeExecutable; null = bundled */
  path: string | null
  version: string | null
}

let claudeChoiceP: Promise<ClaudeChoice> | null = null
export function resolveClaude(): Promise<ClaudeChoice> {
  claudeChoiceP ??= (async () => {
    const bundled = bundledClaudeVersion()
    const path = await resolveBinary('claude')
    if (path) {
      try {
        const env = await harnessEnv()
        const { stdout } = await execFileP(path, ['--version'], { env, timeout: 15_000 })
        const version = stdout.trim().split('\n')[0]
        if (!bundled || newerV(version, bundled)) return { path, version }
      } catch {
        // unusable standalone install — fall back to the bundled CLI
      }
    }
    return { path: null, version: bundled }
  })()
  return claudeChoiceP
}

export async function checkProvider(provider: ProviderId): Promise<DoctorReport> {
  if (provider === 'claude') {
    const choice = await resolveClaude()
    if (choice.path) return { found: true, path: choice.path, version: choice.version ?? undefined }
    return {
      found: true,
      version: choice.version ? `${choice.version} (bundled)` : 'bundled Agent SDK'
    }
  }
  if (provider === 'antigravity') return agyDoctorRow()
  const bin = BIN_NAME[provider]
  const ported = await portedResolver(provider)
  if (ported) {
    try {
      const { path } = await ported()
      if (!VERSIONED_PORTED.has(provider)) return withBridgeNote(provider, { found: true, path })
      const env = await harnessEnv()
      const { stdout } = await execFileP(path, ['--version'], { env, timeout: 15_000 }).catch(() => ({ stdout: '' }))
      const version = stdout.trim().split('\n')[0] || undefined
      return withBridgeNote(provider, { found: true, path, ...(version ? { version } : {}) })
    } catch (err) {
      return { found: false, error: err instanceof Error ? err.message : `${bin} not found` }
    }
  }
  const path = await resolveBinary(bin)
  if (!path) return { found: false, error: `${bin} not found on the login-shell PATH` }
  try {
    const env = await harnessEnv()
    const { stdout } = await execFileP(path, ['--version'], { env, timeout: 15_000 })
    return withBridgeNote(provider, { found: true, path, version: stdout.trim().split('\n')[0] })
  } catch (err) {
    return withBridgeNote(provider, {
      found: true,
      path,
      error: err instanceof Error ? err.message : String(err)
    })
  }
}

/** Only codex reaches the app tools through the stdio bridge (M10); cursor
 *  has no per-run MCP config to hand it one. */
function withBridgeNote(provider: ProviderId, report: DoctorReport): DoctorReport {
  if (provider !== 'codex' || report.error || hasAppBridge()) return report
  return { ...report, error: 'app tools unavailable for Codex' }
}

let doctorCache: { at: number; report: Promise<Record<ProviderId, DoctorReport>> } | null = null

export function runDoctor(): Promise<Record<ProviderId, DoctorReport>> {
  if (doctorCache && Date.now() - doctorCache.at < 60_000) return doctorCache.report
  const report = (async () => {
    const ids = Object.keys(BIN_NAME) as ProviderId[]
    const rows = await Promise.all(ids.map((id) => checkProvider(id)))
    return Object.fromEntries(ids.map((id, i) => [id, rows[i]])) as Record<ProviderId, DoctorReport>
  })()
  doctorCache = { at: Date.now(), report }
  return report
}

/**
 * Update a provider's CLI in place, then re-check it. claude and
 * cursor-agent self-update; codex has no self-updater, so the update
 * goes through whatever installed it (npm or homebrew, judged from the
 * binary's real path). Throws with the tool's own output on failure.
 */
export async function updateProvider(provider: ProviderId): Promise<DoctorReport> {
  const env = await harnessEnv()
  const opts = { env, timeout: 600_000, maxBuffer: 8 * 1024 * 1024 }
  const fail = (err: unknown): never => {
    const e = err as Error & { stderr?: string; stdout?: string }
    const detail = (e.stderr || e.stdout || e.message || String(err)).trim().split('\n').slice(-4)
    throw new Error(detail.join('\n'))
  }
  if (provider === 'claude' || provider === 'cursor') {
    const bin = BIN_NAME[provider]
    const path = await resolveBinary(bin)
    if (!path) {
      throw new Error(
        provider === 'claude'
          ? 'no standalone Claude Code install found — the bundled CLI updates with app releases'
          : 'cursor-agent not found on the login-shell PATH'
      )
    }
    await execFileP(path, ['update'], opts).catch(fail)
  } else {
    const path = await resolveBinary('codex')
    if (!path) throw new Error('codex not found on the login-shell PATH')
    const real = await realpath(path)
    const cmd = real.replaceAll('\\', '/').includes('node_modules/@openai/codex')
      ? 'npm install -g @openai/codex@latest'
      : real.includes('/Cellar/')
        ? 'brew upgrade codex'
        : null
    if (!cmd) throw new Error(`can't tell how codex was installed (${real}) — update it manually`)
    // As written off Windows (the npm or brew the login shell finds is the one that installed it).
    const shell = commandShell()
    await execFileP(shell.file, shell.args(process.platform === 'win32' ? shellLine(cmd, shell) : cmd), { ...opts, ...shell.options }).catch(fail)
  }
  // paths and versions may have moved — re-resolve everything
  binCache.clear()
  agyP = null
  claudeChoiceP = null
  doctorCache = null
  return checkProvider(provider)
}
