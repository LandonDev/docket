import type { ProviderId } from './catalog'

/**
 * The agent apps Docket updates, one row each (plan-CX-KHTVYn5-u "One click,
 * every machine: updates"): the binary, the versions Docket supports, where
 * the newest version is read (every source answers with no sign-in), the
 * installers that can own the binary, and the switch that turns the app's own
 * updater off, so a version moves only when Docket moves it on his press.
 * drivers/binaries.ts acts on it; later lanes (the launch gate, updates from
 * afar, Update all) read only this.
 */

export type AgentAppId = 'claude' | 'codex' | 'muse' | 'antigravity' | 'cursor'

/** Who owns a binary, judged from its real path. `bundled`: Claude's CLI inside Docket, which moves with Docket. */
export type Installer = 'bundled' | 'native' | 'npm' | 'brew' | 'launcher' | 'vendor' | 'unknown'

export interface VersionRange {
  /** the oldest version Docket runs */
  min?: string
  /** the first version Docket does not run yet */
  below?: string
}

export interface AgentApp {
  id: AgentAppId
  name: string
  /** the name on the PATH */
  bin: string
  range: VersionRange
  /** where the newest version is published, per platform and CPU (Node's names) */
  newestUrl: (platform: string, arch: string) => string
  /** the newest version in that answer; null when it names none */
  newestOf: (body: string) => string | null
  /** the installers that can own it, the vendor's own first */
  installers: Installer[]
  /** its npm package, where npm can own it */
  npm?: string
  /** what turns its own updater off in every child: an environment variable or an argument (cursor-agent has no variable) */
  updaterOff: { env?: Record<string, string>; args?: string[] }
  /** platforms Docket never updates it on */
  noUpdateOn?: string[]
  /** the vendor's own user-level installer, one shell line for macOS and Linux and a PowerShell line for Windows;
   *  none where the vendor gives none (drivers/binaries.ts `installPlan`) */
  install: { posix?: string; win32?: string }
}

/** What the Doctor row says about updating an app on its computer (drivers/binaries.ts `updatePlan`). */
export interface AgentAppUpdate {
  installer: Installer
  /** the newest version published; absent when its source did not answer */
  newest?: string
  /** a newer version than the one installed is out */
  behind: boolean
  /** Docket can run the update itself */
  canUpdate: boolean
  /** the exact command, to run or to copy */
  command?: string
  /** why Docket will not run it */
  why?: string
  /** on Windows, an update he pressed waits on this many of the app's threads mid-turn (drivers/heldUpdate.ts) */
  waitingOn?: number
}

const json = (key: string) => (body: string): string | null => {
  try {
    const v = (JSON.parse(body) as Record<string, unknown>)[key]
    return typeof v === 'string' && v ? v : null
  } catch {
    return null
  }
}

const AGY_OS: Record<string, string> = { darwin: 'darwin', linux: 'linux', win32: 'windows' }
const AGY_ARCH: Record<string, string> = { x64: 'amd64', arm64: 'arm64' }

export const AGENT_APPS: Record<AgentAppId, AgentApp> = {
  claude: {
    id: 'claude',
    name: 'Claude Code',
    bin: 'claude',
    // A standalone install newer than the bundled CLI wins (binaries.ts resolveClaude); none is too new.
    range: {},
    newestUrl: () => 'https://downloads.claude.ai/claude-code-releases/latest',
    newestOf: (body) => versionIn(body.trim()),
    installers: ['bundled', 'native', 'npm', 'brew'],
    npm: '@anthropic-ai/claude-code',
    updaterOff: { env: { DISABLE_AUTOUPDATER: '1' } },
    install: { posix: 'curl -fsSL https://claude.ai/install.sh | bash', win32: 'irm https://claude.ai/install.ps1 | iex' }
  },
  codex: {
    id: 'codex',
    name: 'Codex',
    bin: 'codex',
    range: {},
    newestUrl: () => 'https://registry.npmjs.org/@openai/codex/latest',
    newestOf: json('version'),
    installers: ['npm', 'brew'],
    npm: '@openai/codex',
    // Codex has no updater of its own.
    updaterOff: {},
    // npm's own global prefix: user-owned under Homebrew's node and the box's ~/.npm-global.
    install: { posix: 'npm install -g @openai/codex', win32: 'npm install -g @openai/codex' }
  },
  muse: {
    id: 'muse',
    name: 'Muse Code',
    bin: 'muse',
    // The fixtures prove 1.4.14, the SDK's pin; the 1.4 line keeps the wire's schema version 1.
    range: { min: '1.4.14', below: '1.5' },
    newestUrl: () => 'https://api.meta.ai/muse-code/channels/muse-stable',
    newestOf: json('version'),
    installers: ['launcher'],
    // The launcher checks hourly and replaces itself and the binary in the background.
    updaterOff: { env: { MUSE_NO_AUTO_UPDATE: '1' } },
    noUpdateOn: ['win32'],
    install: { posix: 'curl -fsSL https://dev.meta.ai/install.sh | sh' }
  },
  antigravity: {
    id: 'antigravity',
    name: 'Antigravity',
    bin: 'agy',
    // 1.5.22 is the first with `agy usage`; 2 may move the ACP shape again.
    range: { min: '1.5.22', below: '2' },
    newestUrl: (platform, arch) =>
      `https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/${AGY_OS[platform] ?? platform}_${AGY_ARCH[arch] ?? arch}.json`,
    newestOf: json('version'),
    installers: ['vendor'],
    updaterOff: { env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' } },
    // Google's own (antigravity.google/docs/getting-started): ~/.local/bin/agy; on Windows %LOCALAPPDATA%\agy\bin.
    install: { posix: 'curl -fsSL https://antigravity.google/cli/install.sh | bash', win32: 'irm https://antigravity.google/cli/install.ps1 | iex' }
  },
  cursor: {
    id: 'cursor',
    name: 'Cursor',
    bin: 'cursor-agent',
    // The driver was checked against 2026.08.11 (cursor.ts).
    range: { min: '2026.08.11' },
    // The install script names the build it fetches.
    newestUrl: () => 'https://cursor.com/install',
    newestOf: (body) => body.match(/\/lab\/(\d+\.\d+\.\d+[^/\s"]*)\//)?.[1] ?? null,
    installers: ['vendor'],
    // A run checks for a build a moment after start and installs it unless told not to.
    updaterOff: { args: ['--disable-auto-update'] },
    install: { posix: 'curl https://cursor.com/install -fsS | bash' }
  }
}

export const agentApp = (provider: ProviderId): AgentApp | null => (provider in AGENT_APPS ? AGENT_APPS[provider as AgentAppId] : null)

/** Every app's environment switch at once: each CLI reads only its own, so any child may carry all of them. */
export function updatersOffEnv(): Record<string, string> {
  return Object.assign({}, ...Object.values(AGENT_APPS).map((app) => app.updaterOff.env ?? {}))
}

/** The first dotted version in a line: `2.1.311 (Claude Code)`, `codex-cli 0.170.0`, `1.4.28-R10562.1`, `2026.10.16-e3cb207`. */
export function versionIn(text: string): string | null {
  return text.match(/\d+(?:\.\d+)+(?:-[\w.]+)?/)?.[0] ?? null
}

const parts = (v: string): number[] => (v.match(/\d+(?:\.\d+)*/)?.[0] ?? '0').split('.').map(Number)

/** Compares the numeric parts only; a build suffix does not order. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d !== 0) return Math.sign(d)
  }
  return 0
}

/** The vendor's installer line for this platform (Node's name), or undefined where it gives none. */
export const installLine = (app: AgentApp, platform: string): string | undefined => (platform === 'win32' ? app.install.win32 : app.install.posix)

/** Why Docket will not run this version of the app; null inside its range. */
export function outsideRange(app: AgentApp, version: string): string | null {
  const { min, below } = app.range
  if (below && compareVersions(version, below) >= 0) return `Docket does not support ${app.name} ${below} yet`
  if (min && compareVersions(version, min) < 0) return `${app.name} ${version} is too old: Docket needs ${min} or newer`
  return null
}
