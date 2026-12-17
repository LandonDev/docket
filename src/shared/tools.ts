/**
 * Tools by user-level installers, and the GitHub sign-in by a code (plan two, lane M3; docs/agents/pc-setup.md "Tools
 * and the GitHub sign-in"). For the giver and his own computers only: `host.tools.install` and `host.gh.login` are rows
 * of the manage table (manage.ts), so a given or managed computer, and the box, take neither.
 *
 * A tool is installed only by a way that needs no admin password: bun's own script, Homebrew where it is already
 * there, winget at the user's scope. A way that would ask for one (Homebrew itself, the Command Line Tools, apt,
 * Node's per-machine installer) is listed with its command and never tried. Nothing here runs under `sudo`.
 */

export type Tool = 'bun' | 'node' | 'git' | 'gh'
export const TOOLS: readonly Tool[] = ['bun', 'node', 'git', 'gh']
export const isTool = (v: unknown): v is Tool => typeof v === 'string' && (TOOLS as readonly string[]).includes(v)

/** What the computer already has to install with. */
export interface ToolHave {
  brew: boolean
  winget: boolean
}

/**
 * How a tool gets onto a computer: `user` runs there as the user, with no password; `listed` is his to run there
 * (an admin password or a press at that screen), said with its command.
 */
export type ToolWay = { kind: 'user'; file: string; args: string[] } | { kind: 'listed'; line: string }

const BUN_SH = 'curl -fsSL https://bun.sh/install | bash'
const BREW_SH = 'NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'
const BREW_NAME: Record<Exclude<Tool, 'bun'>, string> = { node: 'node', git: 'git', gh: 'gh' }
const APT_NAME: Record<Exclude<Tool, 'bun'>, string> = { node: 'nodejs', git: 'git', gh: 'gh' }
/** winget ids; Node's installer is per machine only, so it is listed. */
const WINGET_ID: Record<Tool, string> = { bun: 'Oven-sh.Bun', node: 'OpenJS.NodeJS.LTS', git: 'Git.Git', gh: 'GitHub.cli' }
const WINGET_USER: readonly Tool[] = ['bun', 'git', 'gh']
const WINGET_FLAGS = ['--exact', '--scope', 'user', '--silent', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity']

const sh = (line: string): ToolWay => ({ kind: 'user', file: '/bin/bash', args: ['-c', line] })
const brew = (tool: Exclude<Tool, 'bun'>): ToolWay => ({ kind: 'user', file: 'brew', args: ['install', BREW_NAME[tool]] })
const listed = (line: string): ToolWay => ({ kind: 'listed', line })

/** The way for `tool` on `platform` (`box` is the headless Linux host, which sets up its own tools). */
export function toolWay(tool: Tool, platform: string, have: ToolHave): ToolWay {
  if (platform === 'box') return listed('The box keeps its own tools')
  if (platform === 'win32') {
    if (!have.winget) return listed(`Needs winget (App Installer, from the Microsoft Store), then: winget install --id ${WINGET_ID[tool]} -e`)
    if (!WINGET_USER.includes(tool)) return listed(`Asks for an admin password there: winget install --id ${WINGET_ID[tool]} -e`)
    return { kind: 'user', file: 'winget', args: ['install', '--id', WINGET_ID[tool], ...WINGET_FLAGS] }
  }
  if (tool === 'bun') return sh(BUN_SH)
  if (platform === 'darwin') {
    if (tool === 'git') return listed('Asks there for the Command Line Tools: xcode-select --install')
    return have.brew ? brew(tool) : listed(`Needs Homebrew, which asks for an admin password there: ${BREW_SH}`)
  }
  return have.brew ? brew(tool) : listed(`Asks for an admin password there: sudo apt-get install -y ${APT_NAME[tool]}`)
}

/** What a run of `host.tools.install` did with one tool. */
export interface ToolResult {
  tool: Tool
  state: 'installed' | 'present' | 'listed' | 'failed'
  /** Its version once installed or present; the listed command; a failure's last words. */
  line: string
}

/** `gh auth login --web`'s first lines: the one-time code and where to type it. */
export interface GhCode {
  code: string
  url: string
}

const GH_DEVICE_URL = 'https://github.com/login/device'

const GH_CODE = /one-time code(?:\s*:\s*([A-Z0-9]{4}-[A-Z0-9]{4})\b|\s*\(([A-Z0-9]{4}-[A-Z0-9]{4})\))/gi
const plainGhOutput = (out: string): string => out.replace(/(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]/g, '')

export function scrubGhCodes(out: string): string {
  return plainGhOutput(out).replace(GH_CODE, '')
}

/** gh prints the code after a colon or in parentheses when it copies the code itself. */
export function ghCodeOf(out: string): GhCode | null {
  out = plainGhOutput(out)
  const match = out.matchAll(GH_CODE).next().value
  const code = match?.[1] ?? match?.[2]
  if (!code || code !== code.toUpperCase()) return null
  const url = /https:\/\/github\.com\/login\/device\S*/.exec(out)?.[0] ?? GH_DEVICE_URL
  return { code, url: url.replace(/[.,]+$/, '') }
}

/** A sign-in as the computer tells it: waiting for his code, done (as whom), failed (why), or none running. */
export type GhLogin = { state: 'none' } | { state: 'waiting'; code: string; url: string; until: number } | { state: 'done'; account: string | null; gitSetupFailed?: true } | { state: 'failed'; reason: string }

/** The arguments of the sign-in: the browser flow, https for git, no prompt for either. */
export const GH_LOGIN_ARGS = ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web']
