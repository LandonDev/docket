import { execFile } from 'node:child_process'
import { cleanCommand } from '../childPriority'
import { existsSync, readFileSync } from 'node:fs'
import { access, constants, readdir, readFile, realpath } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { ProviderId } from '@shared/catalog'
import { AGENT_APPS, agentApp, compareVersions, installLine, outsideRange, updatersOffEnv, versionIn, type AgentApp, type AgentAppUpdate, type Installer } from '@shared/agentApps'
import { setAntigravityHost } from '@shared/antigravity'
import { hasAppBridge } from '../apptools'
import { INSTALL_LIMIT_MS, whileInstalling } from './installGate'
import { retireWarm } from './warm'
import { unpacked } from '../appRoot'
import { afterLaunch, readLaunchFact, writeLaunchFact } from '../launchFacts'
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
  [
    env.APPDATA && join(env.APPDATA, 'npm'),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs', 'nodejs'),
    // winget's user-scope tools (bun, gh) and Git for Windows installed for the user (hostTools.ts)
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links'),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs', 'Git', 'cmd')
  ].filter((d): d is string => !!d)

let loginPathP: Promise<string> | null = null
/** A tool just landed in a per-user dir (hostTools.ts): the next child reads the PATH again. */
export function forgetLoginPath(): void {
  loginPathP = null
}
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
 * Fewer runtime threads per harness on Linux, where the box's pids cap counts
 * threads, set only on the harness of their runtime (never on terminals, builds
 * or language servers). Measured on the box (R2-5): the Bun-built claude CLI
 * goes from 17 threads to 11 and about 4 MB less PSS, agy (Go) from 16–22 to 8,
 * with no change in turn latency. A command the agent runs inherits them too.
 */
const LINUX_THREAD_CAPS: Readonly<Record<'claude' | 'antigravity', Readonly<Record<string, string>>>> = {
  claude: { BUN_JSC_numberOfGCMarkers: '2', BUN_JSC_numberOfDFGCompilerThreads: '1', BUN_JSC_numberOfFTLCompilerThreads: '1' },
  antigravity: { GOMAXPROCS: '4' }
}

export function threadCaps(harness: 'claude' | 'antigravity', platform: NodeJS.Platform = process.platform): Readonly<Record<string, string>> {
  return platform === 'linux' ? LINUX_THREAD_CAPS[harness] : {}
}

/**
 * `env` less the host's own push keys and Node flags: the server's, never a child's.
 * Less the Agent SDK's version too: the SDK stamps its own on a child whose env has none, and writes it into
 * this process's env at its first query. One inherited from whatever started us (a shell under another app's
 * SDK, the older app an update relaunched) would reach the first thread alone, and the next would miss its
 * warm process on that key (warm.ts).
 */
export function withoutHostKeys(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out = { ...env }
  for (const key of Object.keys(out)) if (key.startsWith('TEMP_CODE_HUB_') || key.startsWith('TEMP_CODE_APNS_')) delete out[key]
  delete out.NODE_OPTIONS
  delete out.CLAUDE_AGENT_SDK_VERSION
  return out
}

/**
 * Environment for spawned harnesses.
 *
 * A CLI gets the login PATH and none of the host's own build vars. Running
 * under `bun run dev` exports NODE_ENV=development and a pile of npm_* and
 * ELECTRON_* leftovers; dropping them keeps a dev instance spawning children
 * in the same environment the installed app gives them, so what you test is
 * what ships. ELECTRON_RUN_AS_NODE in particular breaks any Electron child.
 * Each CLI's own updater is switched off here.
 */
export async function harnessEnv(): Promise<NodeJS.ProcessEnv> {
  const env: NodeJS.ProcessEnv = withoutHostKeys(withPath(process.env, await loginPath()))
  for (const key of Object.keys(env)) {
    if (key.startsWith('ELECTRON_') || key.startsWith('npm_')) delete env[key]
  }
  // A proof's token seeds (macTools.ts MacThreadTokens.fromEnv): a child that read one could make any thread's token.
  for (const key of Object.keys(env)) if (key.endsWith('_TOKEN_SEED')) delete env[key]
  delete env.NODE_ENV
  delete env.NODE_ENV_ELECTRON_VITE
  delete env.NODE
  if (codexCa) env.CODEX_CA_CERTIFICATE = codexCa
  // Every agent app's own updater stays off: a version moves only when Docket moves it (agentApps.ts).
  Object.assign(env, updatersOffEnv())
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

/** The versions proven, from the agent apps table (agentApps.ts): 1.5.22 up to 2. */
export const AGY_MIN_VERSION = (AGENT_APPS.antigravity.range.min ?? '0').split('.').map(Number)
export const AGY_BELOW_MAJOR = Number(AGENT_APPS.antigravity.range.below)
/** Keeps agy from replacing itself in the background during a run. */
export const AGY_NO_UPDATE = AGENT_APPS.antigravity.updaterOff.env ?? {}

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
  update?: AgentAppUpdate
  olderThreads?: { version: string; count: number }[]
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

/**
 * The bundled CLI's version, from the manifest beside the SDK's entry. The package exports neither manifest.json nor
 * package.json, so a require of either throws, and the row read "bundled Agent SDK" with no version to compare.
 */
export function readBundledClaudeVersion(resolve: (id: string) => string = createRequire(import.meta.url).resolve): string | null {
  try {
    const manifest = JSON.parse(readFileSync(join(dirname(resolve('@anthropic-ai/claude-agent-sdk')), 'manifest.json'), 'utf8')) as { version?: unknown }
    return typeof manifest.version === 'string' && manifest.version ? manifest.version : null
  } catch {
    return null
  }
}

let bundledClaudeV: string | null | undefined
function bundledClaudeVersion(): string | null {
  if (bundledClaudeV === undefined) bundledClaudeV = readBundledClaudeVersion()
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

/** The CLI a session spawns: the standalone install, else the bundled one where the SDK is not left to find it
 *  (undefined: it is). The bundled one is looked up at every start and never kept, so an install that swaps or takes
 *  the package under a running host leaves no old path behind. */
export const claudeExecutable = (choice: Pick<ClaudeChoice, 'path'>, bundled: () => string | null = bundledClaudeExe): string | undefined =>
  choice.path ?? bundled() ?? undefined

/** glibc's loader, which the SDK's `linux-<arch>` CLI needs to start (its `-musl` twin does not). */
const GLIBC_LOADER: Record<string, string> = { x64: '/lib64/ld-linux-x86-64.so.2', arm64: '/lib/ld-linux-aarch64.so.1' }

/**
 * The bundled CLI where the SDK must not look for it itself; null where it may (a loose app on the Mac or Windows).
 * - A packed app (Windows ships app.asar): the SDK resolves its platform package inside the archive, where the file is
 *   readable and no process can start, so it is named by its copy in app.asar.unpacked.
 * - Linux: to choose between the glibc and the musl CLI the SDK reads `process.report.getReport()` at every `query()`,
 *   and that report holds the main thread, with no time limit, until each worker thread has answered: a Claude start
 *   beside a reader in a 20 s statement held the host for 20 s. Given a path, the SDK asks for no report. Only the
 *   glibc CLI, and only where it is there now with glibc's loader; else the SDK looks as before.
 */
export function bundledClaudeExe(
  resolve: (id: string) => string = createRequire(import.meta.url).resolve,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  exists: (path: string) => boolean = existsSync
): string | null {
  try {
    const at = resolve(`@anthropic-ai/claude-agent-sdk-${platform}-${arch}/claude${platform === 'win32' ? '.exe' : ''}`)
    const exe = unpacked(at)
    if (exe !== at) return exe
    return platform === 'linux' && GLIBC_LOADER[arch] && exists(GLIBC_LOADER[arch]) && exists(at) ? at : null
  } catch {
    return null
  }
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

type DoctorRows = Record<ProviderId, DoctorReport>

/** Each agent app's version as the last Doctor read found it, in memory for the host facts' `apps` part
 *  (hostFacts.ts): only apps found with a version. Told to `onAppVersions` when it moves. */
let appVersions: Record<string, string> = {}
const appVersionListeners = new Set<() => void>()

export function doctorVersions(): Record<string, string> {
  return appVersions
}

export function onAppVersions(fn: () => void): () => void {
  appVersionListeners.add(fn)
  return () => appVersionListeners.delete(fn)
}

function keepVersions(rows: DoctorRows): DoctorRows {
  const next: Record<string, string> = {}
  for (const [id, row] of Object.entries(rows)) if (row?.found && row.version) next[id] = row.version
  if (JSON.stringify(next) !== JSON.stringify(appVersions)) {
    appVersions = next
    for (const fn of appVersionListeners) fn()
  }
  return rows
}

const doctorCache: Partial<Record<'local' | 'updates', { at: number; report: Promise<DoctorRows> }>> = {}

/** The local rows as the last launch found them (launchFacts.ts); read once a process, spent at first use. */
const DOCTOR_FACT = 'doctor'
const DOCTOR_FACT_VERSION = 1
let doctorKept: DoctorRows | null | undefined

/**
 * Every provider's row, kept a minute. The update facts (`updates`) read each vendor's newest version over the
 * network, so only a caller that shows them asks (the Agent apps page): the boot warm-up and the pickers stay on
 * this computer. A launch answers the last launch's local rows at once and runs each CLI's --version once it has
 * settled (`afterLaunch`), so no --version child competes with the first paint; a forget (`forgetBinaries`) reads
 * again at the next ask.
 */
export function runDoctor({ updates = false }: { updates?: boolean } = {}): Promise<DoctorRows> {
  const key = updates ? 'updates' : 'local'
  const kept = doctorCache[key]
  if (kept && Date.now() - kept.at < 60_000) return kept.report
  if (key === 'local' && !kept && doctorKept === undefined) {
    doctorKept = readLaunchFact<DoctorRows>(DOCTOR_FACT, DOCTOR_FACT_VERSION)
    if (doctorKept) {
      const rows = doctorKept
      doctorKept = null
      if (rows.antigravity) setAntigravityHost({ installed: rows.antigravity.found })
      const entry = { at: Date.now(), report: Promise.resolve(keepVersions(rows)) }
      doctorCache.local = entry
      afterLaunch(() => {
        if (doctorCache.local === entry) delete doctorCache.local
        if (!doctorCache.local) void runDoctor()
      })
      return entry.report
    }
  }
  const report = (async () => {
    const ids = Object.keys(BIN_NAME) as ProviderId[]
    const rows = await Promise.all(ids.map(async (id) => {
      const row = await checkProvider(id)
      return updates ? withUpdate(id, row) : row
    }))
    const all = Object.fromEntries(ids.map((id, i) => [id, rows[i]])) as DoctorRows
    if (!updates) writeLaunchFact(DOCTOR_FACT, DOCTOR_FACT_VERSION, all)
    return keepVersions(all)
  })()
  doctorCache[key] = { at: Date.now(), report }
  return report
}

// ── agent apps: who installed them, the newest version, the update ────
//
// Every agent app's own updater is off in its children (agentApps.ts
// `updaterOff`), so a version moves only on his press. The press runs the
// installer that owns the binary, judged from its real path, and never takes
// an app past the versions Docket supports.

export { INSTALL_LIMIT_MS }

export interface Owner {
  installer: Installer
  /** npm's global prefix the binary sits under */
  prefix?: string
  /** Homebrew's formula or cask */
  brew?: { name: string; cask: boolean }
}

export interface OwnerPlace {
  platform: NodeJS.Platform
  home: string
  env: NodeJS.ProcessEnv
  /** the names in the binary's folder: Muse's launcher keeps .muse-version beside itself */
  siblings: readonly string[]
}

/** Who owns the binary at this real path. */
export function installOwner(app: AgentApp, real: string, at: OwnerPlace): Owner {
  const p = real.replaceAll('\\', '/')
  const brew = p.match(/\/(Cellar|Caskroom)\/([^/]+)\//)
  if (brew) return { installer: 'brew', brew: { name: brew[2], cask: brew[1] === 'Caskroom' } }
  const npm = app.npm ? p.indexOf(`/node_modules/${app.npm}/`) : -1
  if (npm > 0) {
    // POSIX keeps packages under <prefix>/lib/node_modules, Windows under <prefix>\node_modules.
    const lib = at.platform !== 'win32' && p.slice(0, npm).endsWith('/lib')
    return { installer: 'npm', prefix: real.slice(0, lib ? npm - 4 : npm) }
  }
  const home = at.home.replaceAll('\\', '/')
  switch (app.id) {
    case 'claude':
      if (p.includes('/.local/share/claude/versions/') || p === `${home}/.local/bin/claude.exe`) return { installer: 'native' }
      break
    case 'muse':
      if (at.siblings.includes('.muse-version')) return { installer: 'launcher' }
      break
    case 'antigravity': {
      const own = agyCandidates(null, at.platform, at.env, at.home).at(-1)
      if (own && p === own.replaceAll('\\', '/')) return { installer: 'vendor' }
      break
    }
    case 'cursor':
      if (p.includes('/cursor-agent/versions/')) return { installer: 'vendor' }
      break
  }
  return { installer: 'unknown' }
}

/** How to update: run `argv` directly or `shell` through the login shell, with `env` added and `lift` removed. */
export interface UpdateRun {
  argv?: string[]
  shell?: string
  env?: Record<string, string>
  lift?: string[]
}

const PLATFORM_NAME: Record<string, string> = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' }

/** The installer's command for this app, or why there is none. */
function howToUpdate(app: AgentApp, owner: Owner, path: string, newest: string | null, platform: NodeJS.Platform): { command: string; run: UpdateRun } | { why: string } {
  const off = Object.keys(app.updaterOff.env ?? {})
  if (owner.brew) {
    const command = `brew upgrade ${owner.brew.cask ? '--cask ' : ''}${owner.brew.name}`
    return { command, run: { shell: command } }
  }
  switch (owner.installer) {
    case 'bundled': {
      // The bundled CLI moves only with Docket. The vendor's installer puts a standalone one beside it, which
      // resolveClaude takes while it is newer: how a computer set up from nothing reaches a model its bundled CLI
      // is too old for. Nothing of that install runs yet, so it goes without the updater's switch.
      const plan = installPlan(app, { newest, platform })
      return 'why' in plan ? { why: `${app.name} updates with Docket` } : { command: plan.command, run: { ...plan.run, lift: off } }
    }
    case 'npm':
      // Claude's own update knows its npm install; Codex's goes back to the prefix that holds it.
      if (app.id === 'claude') return { command: 'claude update', run: { argv: [path, 'update'] } }
      if (owner.prefix) {
        const quoted = platform === 'win32' ? `"${owner.prefix}"` : `'${owner.prefix.replaceAll("'", "'\\''")}'`
        const command = `npm install -g --prefix ${quoted} ${app.npm}@${newest ?? 'latest'}`
        return { command, run: { shell: command } }
      }
      break
    case 'native':
    case 'vendor':
      // agy's own update reads the switch that keeps it still, so this one run goes without it.
      return { command: `${app.bin} update`, run: { argv: [path, 'update'], lift: off } }
    case 'launcher':
      // The launcher fetches the channel's newest at once when asked to.
      return { command: `MUSE_SYNC_UPDATE=1 ${app.bin} --version`, run: { argv: [path, '--version'], env: { MUSE_SYNC_UPDATE: '1' }, lift: off } }
  }
  return { why: `Docket can't tell how ${path} was installed` }
}

/** What the Doctor row says about updating this app, and the run behind its press. */
export function updatePlan(
  app: AgentApp,
  owner: Owner,
  at: { path: string; current: string | null; newest: string | null; platform: NodeJS.Platform }
): AgentAppUpdate & { run?: UpdateRun } {
  const { current, newest, platform } = at
  const base = { installer: owner.installer, ...(newest ? { newest } : {}), behind: !!(newest && current && compareVersions(newest, current) > 0) }
  const refuse = (why: string): AgentAppUpdate => ({ ...base, canUpdate: false, why })
  if (app.noUpdateOn?.includes(platform)) return refuse(`Docket does not update ${app.name} on ${PLATFORM_NAME[platform] ?? platform}`)
  const how = howToUpdate(app, owner, at.path, newest, platform)
  if ('why' in how) return refuse(how.why)
  // An updater takes whatever its vendor last published: with a ceiling to keep, Docket must see that first.
  if (app.range.below && !newest) return refuse(`Docket could not read the newest ${app.name} version`)
  const past = newest && app.range.below ? outsideRange(app, newest) : null
  if (past) return refuse(past)
  return { ...base, canUpdate: true, ...how }
}

/**
 * How to install an app this computer lacks (K2): the vendor's own user-level installer for its platform, a shell line
 * off Windows and a PowerShell line on it, or why Docket will not. An installer takes the vendor's newest, so an app
 * with a ceiling is installed only once that newest is read and inside the range.
 */
export function installPlan(app: AgentApp, at: { newest: string | null; platform: NodeJS.Platform }): { command: string; run: UpdateRun } | { why: string } {
  const command = installLine(app, at.platform)
  if (!command) return { why: `Docket has no installer for ${app.name} on ${PLATFORM_NAME[at.platform] ?? at.platform}` }
  if (app.range.below && !at.newest) return { why: `Docket could not read the newest ${app.name} version` }
  const past = at.newest && app.range.below ? outsideRange(app, at.newest) : null
  if (past) return { why: past }
  const run: UpdateRun =
    at.platform === 'win32' ? (app.npm && command.startsWith('npm ') ? { shell: command } : { argv: ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command] }) : { shell: command }
  return { command, run }
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) })
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  return res.text()
}

const newestCache = new Map<string, { at: number; version: string | null }>()
/** The newest version the vendor publishes, kept an hour (a failed read five minutes); null when its source does not answer. */
export async function newestVersion(app: AgentApp, get: (url: string) => Promise<string> = fetchText, now = Date.now()): Promise<string | null> {
  const kept = newestCache.get(app.id)
  if (kept && now - kept.at < (kept.version ? 60 : 5) * 60_000) return kept.version
  const version = await get(app.newestUrl(process.platform, process.arch)).then(app.newestOf, () => null)
  newestCache.set(app.id, { at: now, version })
  return version
}

/** The installed binary an update moves and its version; null for Claude's bundled CLI. */
async function installedOf(app: AgentApp, row: DoctorReport): Promise<{ path: string; current: string | null } | null> {
  if (app.id !== 'claude') return row.path ? { path: row.path, current: versionIn(row.version ?? '') } : null
  // The standalone install, even one older than the bundled CLI: updating it is how it wins again.
  const path = await resolveBinary('claude')
  if (!path) return null
  if (path === row.path) return { path, current: versionIn(row.version ?? '') }
  const env = await harnessEnv()
  const out = await execFileP(path, ['--version'], { env, timeout: 15_000 }).then((r) => r.stdout, () => '')
  return { path, current: versionIn(out) }
}

async function planFor(app: AgentApp, row: DoctorReport): Promise<(AgentAppUpdate & { run?: UpdateRun }) | null> {
  if (!row.found) return null
  const [installed, newest] = await Promise.all([installedOf(app, row), newestVersion(app)])
  const platform = process.platform
  if (!installed) return updatePlan(app, { installer: 'bundled' }, { path: '', current: versionIn(row.version ?? ''), newest, platform })
  const real = await realpath(installed.path).catch(() => installed.path)
  const siblings = await readdir(dirname(real)).catch(() => [] as string[])
  const owner = installOwner(app, real, { platform, home: homedir(), env: process.env, siblings })
  return updatePlan(app, owner, { ...installed, newest, platform })
}

/** The row with its app's update facts; the row as it was for a provider outside the table. */
async function withUpdate(provider: ProviderId, row: DoctorReport): Promise<DoctorReport> {
  const app = agentApp(provider)
  const plan = app ? await planFor(app, row).catch(() => null) : null
  if (!plan) return row
  const { run: _run, ...update } = plan
  return { ...row, update }
}

/**
 * Update an agent app in place through the installer that owns it, then
 * re-check it. Throws why Docket will not, or the tool's own last lines.
 * While the installer runs, new launches of the app wait (installGate.ts);
 * once it ends, warm processes on the old binary are put down before the
 * gate opens, so the next thread boots the new one. A second press while one
 * runs joins it.
 */
export function updateProvider(provider: ProviderId, opts: { before?: () => Promise<void> | void } = {}): Promise<DoctorReport> {
  const app = agentApp(provider)
  if (!app) return Promise.reject(new Error(`Docket does not update ${BIN_NAME[provider]}`))
  return whileInstalling(app.id, async () => {
    try {
      // Inside the gate: on Windows what holds the old binary is put down here, and no launch takes it up again.
      await opts.before?.()
      return await runUpdate(provider, app)
    } finally {
      forgetBinaries()
      retireWarm(provider, `${app.name} updated:`)
    }
  })
}

/** Paths and versions may have moved: every cached lookup is read again. */
function forgetBinaries(): void {
  // An installer may have made a per-user bin folder the PATH skipped as missing (~/.local/bin on a fresh computer).
  forgetLoginPath()
  binCache.clear()
  agyP = null
  claudeChoiceP = null
  delete doctorCache.local
  delete doctorCache.updates
  doctorKept = null
  launchVersions.clear()
}

const launchVersions = new Map<ProviderId, { at: number; version: Promise<string | null> }>()
/**
 * The version a launch of the provider's app boots now, as the Doctor row
 * reads it (`versionIn` of its version line); kept a minute, read again after
 * an update. Null for a provider outside the table or one not found.
 */
export function launchVersion(provider: ProviderId, now = Date.now()): Promise<string | null> {
  if (!agentApp(provider)) return Promise.resolve(null)
  const kept = launchVersions.get(provider)
  if (kept && now - kept.at < 60_000) return kept.version
  const version = checkProvider(provider).then((row) => (row.found ? versionIn(row.version ?? '') : null), () => null)
  launchVersions.set(provider, { at: now, version })
  return version
}

/**
 * The Doctor row with the threads still running an older version than the
 * one installed: `live` counts running threads by the version each started
 * on. A row with no version it can read names none.
 */
export function withOlderThreads(row: DoctorReport, live: Record<string, number> | undefined): DoctorReport {
  const current = versionIn(row.version ?? '')
  if (!current || !live) return row
  const older = Object.entries(live)
    .filter(([version]) => version !== current)
    .sort(([a], [b]) => compareVersions(b, a))
    .map(([version, count]) => ({ version, count }))
  return older.length ? { ...row, olderThreads: older } : row
}

/**
 * Install an agent app this computer lacks with its vendor's user-level installer (`installPlan`), then check it again.
 * Throws why Docket will not, or the installer's last lines. New launches of the app wait while it runs, as for an
 * update, and a second press joins the first.
 */
export function installProvider(provider: ProviderId): Promise<DoctorReport> {
  const app = agentApp(provider)
  if (!app) return Promise.reject(new Error(`Docket does not install ${BIN_NAME[provider]}`))
  return whileInstalling(app.id, async () => {
    try {
      const row = await checkProvider(provider)
      if (row.found) throw new Error(`${app.name} is already installed`)
      const plan = installPlan(app, { newest: await newestVersion(app), platform: process.platform })
      if ('why' in plan) throw new Error(plan.why)
      // Nothing of the app runs yet: its installer goes without the switch that keeps its updater still.
      await runInstaller(plan.run, Object.keys(app.updaterOff.env ?? {}))
      return withUpdate(provider, await checkProvider(provider))
    } finally {
      forgetBinaries()
    }
  })
}

async function runUpdate(provider: ProviderId, app: AgentApp): Promise<DoctorReport> {
  const row = await checkProvider(provider)
  if (!row.found) throw new Error(row.error ?? `${app.bin} not found`)
  const plan = await planFor(app, row)
  if (!plan?.run) throw new Error(plan?.why ?? `Docket can't update ${app.name}`)
  await runInstaller(plan.run)
  forgetBinaries()
  return withUpdate(provider, await checkProvider(provider))
}

/** Run an installer under the children's environment, with `run.lift` (and `lift`) removed; throws its last lines. */
async function runInstaller(run: UpdateRun, lift: readonly string[] = []): Promise<void> {
  const env = await harnessEnv()
  for (const key of lift) delete env[key]
  for (const key of run.lift ?? []) delete env[key]
  Object.assign(env, run.env)
  const opts = { env, timeout: INSTALL_LIMIT_MS, maxBuffer: 8 * 1024 * 1024 }
  const fail = (err: unknown): never => {
    const e = err as Error & { stderr?: string; stdout?: string }
    const detail = (e.stderr || e.stdout || e.message || String(err)).trim().split('\n').slice(-4)
    throw new Error(detail.join('\n'))
  }
  // An installer (npm, brew, a vendor's script) is no part of the host: on the box it runs in the jobs group (childPriority.ts).
  if (run.argv) {
    const c = cleanCommand(run.argv[0], run.argv.slice(1))
    await execFileP(c.file, c.args, opts).catch(fail)
  } else if (run.shell) {
    // As written off Windows (the npm or brew the login shell finds is the one that installed it).
    const shell = commandShell()
    const c = cleanCommand(shell.file, shell.args(process.platform === 'win32' ? shellLine(run.shell, shell) : run.shell))
    await execFileP(c.file, c.args, { ...opts, ...shell.options }).catch(fail)
  }
}
