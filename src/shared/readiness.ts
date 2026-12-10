import { parseLockPolicy } from './screenState'

/**
 * Ready for work (docs/agents/several-computers.md "Ready for work"): what a computer has and lacks to run threads
 * with nobody at it, as rows of data. Each platform names its checks in order (`READY_CHECKS`), so a lane adds a
 * platform's rows here and in the server's reader with no change to the page that draws them (Ready.tsx). Each row is
 * judged from a command's output by a pure function below; the server only runs the commands (server/readiness.ts).
 *
 * A row is `ready`, `needs` him, `none` (a fact that is neither: FileVault on a laptop, no Xcode on a Mac that builds
 * nothing for iOS) or `unknown` (the read failed). Its one line says what is so and, where macOS needs hands, where to
 * click. A `fix` is a press that works from afar: a method a window may send that computer, with its params, so setup
 * can run it as a step.
 */

export type ReadyState = 'ready' | 'needs' | 'none' | 'unknown'

/** The methods a fix may name, each one a computer's own manage verb (plan one D1's table). Nothing else is sent. */
export const READY_FIX_METHODS = ['keeper.set', 'project.cloneAll'] as const
export type ReadyFixMethod = (typeof READY_FIX_METHODS)[number]

export interface ReadyFix {
  method: ReadyFixMethod
  params: Record<string, unknown>
  /** The button's verb. */
  label: string
}

export type ReadyCheck =
  | 'keeper'
  | 'sleep'
  | 'screenLock'
  | 'autoLogin'
  | 'fileVault'
  | 'display'
  | 'accessibility'
  | 'screenRecording'
  | 'xcode'
  | 'simulators'
  | 'signing'
  | 'bun'
  | 'node'
  | 'git'
  | 'gh'
  | 'ghAuth'
  | 'checkouts'
  | 'backup'

export interface ReadyRow {
  check: ReadyCheck
  title: string
  state: ReadyState
  /** The mark's word where the state's own would say too little (a fact's "On"). */
  word?: string
  line: string
  fix?: ReadyFix
  /** Another section of the computer's page holds this with its own control: setup reads it, the page draws it once. */
  elsewhere?: boolean
}

export interface Readiness {
  platform: string
  rows: ReadyRow[]
  /** When the computer read it (ms). */
  at: number
}

/** The checks a platform reads, in the order the page draws them. A platform with no list reads the shared tools. */
const TOOLS: readonly ReadyCheck[] = ['bun', 'node', 'git', 'gh', 'ghAuth', 'checkouts']
export const READY_CHECKS: Readonly<Record<string, readonly ReadyCheck[]>> = {
  darwin: ['keeper', 'sleep', 'screenLock', 'autoLogin', 'fileVault', 'display', 'accessibility', 'screenRecording', 'xcode', 'simulators', 'signing', ...TOOLS, 'backup'],
}
export const readyChecks = (platform: string): readonly ReadyCheck[] => READY_CHECKS[platform] ?? TOOLS

export const READY_TITLE: Record<ReadyCheck, string> = {
  keeper: 'Kept running',
  sleep: 'Sleep',
  screenLock: 'Screen lock',
  autoLogin: 'Automatic login',
  fileVault: 'FileVault',
  display: 'Display',
  accessibility: 'Accessibility',
  screenRecording: 'Screen Recording',
  xcode: 'Xcode',
  simulators: 'Simulators',
  signing: 'Signing',
  bun: 'bun',
  node: 'node',
  git: 'git',
  gh: 'gh',
  ghAuth: 'GitHub sign-in',
  checkouts: 'Checkouts',
  backup: 'Backups',
}

/** One command's answer as the reader saw it: its output, and whether it ran and exited 0. */
export interface Ran {
  ok: boolean
  out: string
  /** The program was not found. */
  missing?: boolean
}

const row = (check: ReadyCheck, state: ReadyState, line: string, more: Partial<ReadyRow> = {}): ReadyRow => ({ check, title: READY_TITLE[check], state, line, ...more })
const unknown = (check: ReadyCheck, why = 'Could not read it'): ReadyRow => row(check, 'unknown', why)
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

export function keeperRow(state: { offered: boolean; on: boolean } | null): ReadyRow | null {
  if (!state?.offered) return null
  return state.on
    ? row('keeper', 'ready', 'Opens at login and comes back after a crash', { elsewhere: true })
    : row('keeper', 'needs', 'Does not open at login', { elsewhere: true, fix: { method: 'keeper.set', params: { on: true }, label: 'Turn on' } })
}

/** `pmset -g`: the line " sleep N" is the system's sleep in minutes, 0 never. */
export function sleepRow(ran: Ran): ReadyRow {
  const m = ran.ok ? /^\s*sleep\s+(\d+)/m.exec(ran.out) : null
  if (!m) return unknown('sleep')
  const minutes = Number(m[1])
  return minutes === 0 ? row('sleep', 'ready', 'Never sleeps') : row('sleep', 'needs', `Sleeps after ${plural(minutes, 'minute')}: System Settings › Energy`)
}

/** `sysadminctl -screenLock status` (on stderr): computer use stops at a locked screen; a saver with no password is no lock. */
export function screenLockRow(ran: Ran): ReadyRow {
  const policy = parseLockPolicy(ran.out)
  if (policy.kind === 'unknown') return unknown('screenLock')
  if (policy.kind === 'off') return row('screenLock', 'ready', 'Off')
  const when = policy.kind === 'immediate' ? 'at once' : `after ${plural(policy.seconds, 'second')}`
  return row('screenLock', 'needs', `Locks ${when}: System Settings › Lock Screen`)
}

/** `fdesetup status`, which needs no password. */
export function fileVaultOn(ran: Ran): boolean | null {
  if (!ran.ok) return null
  if (/FileVault is On/i.test(ran.out)) return true
  if (/FileVault is Off/i.test(ran.out)) return false
  return null
}

export function fileVaultRow(on: boolean | null): ReadyRow {
  if (on === null) return unknown('fileVault')
  return on ? row('fileVault', 'none', 'A restart waits for its password', { word: 'On' }) : row('fileVault', 'none', 'A restart comes back by itself', { word: 'Off' })
}

/** `defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser`: the user's name, or an error when off. */
export function autoLoginRow(ran: Ran, fileVault: boolean | null): ReadyRow {
  const user = ran.ok ? ran.out.trim() : ''
  if (user) return row('autoLogin', 'ready', `Logs in as ${user}`)
  if (fileVault) return row('autoLogin', 'none', 'Not possible while FileVault is on', { word: 'Off' })
  return row('autoLogin', 'needs', 'After a power cut it waits at the login window: System Settings › Users & Groups')
}

/** `system_profiler SPDisplaysDataType -json`: every GPU's displays. Screen capture and computer use need one. */
export function displayRow(ran: Ran): ReadyRow {
  if (!ran.ok) return unknown('display')
  let n: number
  try {
    const gpus = (JSON.parse(ran.out) as { SPDisplaysDataType?: { spdisplays_ndrvs?: unknown[] }[] }).SPDisplaysDataType ?? []
    n = gpus.reduce((sum, gpu) => sum + (Array.isArray(gpu.spdisplays_ndrvs) ? gpu.spdisplays_ndrvs.length : 0), 0)
  } catch {
    return unknown('display')
  }
  return n > 0 ? row('display', 'ready', plural(n, 'display')) : row('display', 'needs', 'None: plug in a display or a dummy plug for screen work')
}

/** tc-computer's grants; null where computer use is not on this computer. */
export function grantRows(grants: { accessibility: boolean; screenRecording: boolean } | null): ReadyRow[] {
  if (!grants) return [unknown('accessibility', 'Computer use is not available here'), unknown('screenRecording', 'Computer use is not available here')]
  const grant = (check: 'accessibility' | 'screenRecording', on: boolean, pane: string) =>
    on ? row(check, 'ready', 'Granted') : row(check, 'needs', `System Settings › Privacy & Security › ${pane}: turn on Docket`)
  return [grant('accessibility', grants.accessibility, 'Accessibility'), grant('screenRecording', grants.screenRecording, 'Screen & System Audio Recording')]
}

/**
 * `xcode-select -p` (the developer folder: Xcode's, or the Command Line Tools'), then `xcodebuild -version` and
 * `xcodebuild -checkFirstLaunchStatus`, which fail until the licence is taken and the first launch is done.
 * Null `version` when there is no Xcode to ask.
 */
export function xcodeRow(select: Ran, version: Ran | null, firstLaunch: Ran | null): ReadyRow {
  if (!select.ok || !/\.app\/Contents\/Developer/.test(select.out) || !version)
    return row('xcode', 'none', 'Only for iOS builds: install it from the App Store, then open it once', { word: 'Not installed' })
  if (!version.ok || (firstLaunch && !firstLaunch.ok)) return row('xcode', 'needs', 'Open Xcode once to accept its licence and finish its setup')
  const said = /^Xcode\s+(\S+)/m.exec(version.out)?.[1]
  return row('xcode', 'ready', said ? `Xcode ${said}` : 'Installed')
}

/** `xcrun simctl list -j runtimes`: the iOS runtimes Xcode can boot. */
export function simulatorsRow(ran: Ran): ReadyRow {
  if (!ran.ok) return unknown('simulators')
  let names: string[]
  try {
    const runtimes = (JSON.parse(ran.out) as { runtimes?: { name?: string; platform?: string; isAvailable?: boolean }[] }).runtimes ?? []
    names = runtimes.filter((r) => r.isAvailable !== false && (r.platform === 'iOS' || /^iOS\b/.test(r.name ?? ''))).map((r) => r.name ?? 'iOS')
  } catch {
    return unknown('simulators')
  }
  return names.length ? row('simulators', 'ready', names.join(', ')) : row('simulators', 'needs', 'No iOS runtime: Xcode › Settings › Components')
}

/** `security find-identity -v -p codesigning`: "N valid identities found". Only the Mac that publishes needs one. */
export function signingRow(ran: Ran): ReadyRow {
  const m = /(\d+) valid identit(?:y|ies) found/.exec(ran.out)
  if (!m) return unknown('signing')
  const n = Number(m[1])
  return n > 0 ? row('signing', 'ready', plural(n, 'identity', 'identities')) : row('signing', 'none', 'Only the Mac that publishes signs: Xcode › Settings › Accounts', { word: 'None' })
}

const TOOL_WAY: Record<'bun' | 'node' | 'git' | 'gh', string> = {
  bun: 'Not installed: first-setup.sh installs it',
  node: 'Not installed: first-setup.sh installs it',
  git: 'Not installed: first-setup.sh installs the Command Line Tools',
  gh: 'Not installed: first-setup.sh installs it',
}

/** `<tool> --version`: its first version-looking word. */
export function toolRow(check: 'bun' | 'node' | 'git' | 'gh', ran: Ran): ReadyRow {
  if (!ran.ok) return row(check, 'needs', ran.missing ? TOOL_WAY[check] : `It did not answer: ${firstLine(ran.out) || 'no output'}`)
  const version = /\d+\.\d+(?:\.\d+)?/.exec(ran.out)?.[0]
  return row(check, 'ready', version ?? 'Installed')
}

/** `gh auth status`: exit 0 with an account, else he runs `gh auth login` there (a code he types in any browser). */
export function ghAuthRow(ran: Ran): ReadyRow {
  if (ran.ok) {
    const account = /Logged in to \S+ (?:account|as) (\S+)/.exec(ran.out)?.[1]
    return row('ghAuth', 'ready', account ? `Signed in as ${account}` : 'Signed in')
  }
  return row('ghAuth', 'needs', 'Run gh auth login there: it shows a code to type in any browser')
}

/** The linked projects with no checkout here (D3), and the Clone all that makes them. Null when no link can tell. */
export function checkoutsRow(missing: { projects: readonly Record<string, unknown>[] } | null, linked: number): ReadyRow | null {
  if (!missing) return null
  if (missing.projects.length === 0) return linked ? row('checkouts', 'ready', `All ${plural(linked, 'linked project')}`) : null
  return row('checkouts', 'needs', `${plural(missing.projects.length, 'linked project')} with none here`, {
    fix: { method: 'project.cloneAll', params: { projects: missing.projects }, label: 'Clone all' },
  })
}

/** The backup job (scripts/mac/install-backup.sh): its plist, loaded in launchd, and the repo password in the Keychain. */
export function backupRow(job: { plist: boolean; loaded: boolean; password: boolean }): ReadyRow {
  if (!job.plist) return row('backup', 'none', 'Not set up on this Mac: scripts/mac/install-backup.sh', { word: 'Off' })
  if (!job.password) return row('backup', 'needs', 'Its repo password is not in the Keychain: add tempcode-restic once')
  if (!job.loaded) return row('backup', 'needs', 'The job is not loaded: run install-backup.sh again')
  return row('backup', 'ready', 'Runs every day')
}

const firstLine = (text: string): string => text.trim().split('\n')[0]?.slice(0, 120) ?? ''

/** The rows a page draws: in the platform's order, none another section holds. */
export const drawnRows = (readiness: Readiness): ReadyRow[] => readiness.rows.filter((r) => !r.elsewhere)
