import type { ManagedBy } from './computerKind'
import type { WinvmState } from './contract-work-winvm'
import { parseLockPolicy } from './screenState'
import { toolWay, type Tool, type ToolHave } from './tools'
import { cloneBlockWords, type CloneBlock } from './checkouts'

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
export const READY_FIX_METHODS = ['keeper.set', 'project.cloneAll', 'host.tools.install', 'host.gh.login'] as const
export type ReadyFixMethod = (typeof READY_FIX_METHODS)[number]

export interface ReadyFix {
  method: ReadyFixMethod
  params: Record<string, unknown>
  /** With a live GitHub account, run setup on the row without asking for a code. */
  setupGit?: boolean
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
  | 'gitBash'
  | 'claude'
  | 'computer'
  | 'service'
  | 'tunnel'
  | 'disk'
  | 'limits'
  | 'deploy'
  | 'vm'
  | 'vmDoor'
  | 'vmHelper'
  | 'vmPoints'
  | 'managed'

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

/**
 * The checks a platform reads, in the order the page draws them. A platform with no list reads the shared tools.
 * `box` is the Linux agent host (headless): its own rows, then the Windows VM's as a group under it. `worker` is a Linux
 * server that runs the box's threads. A managed
 * computer's row comes first wherever it is one.
 */
const TOOLS: readonly ReadyCheck[] = ['bun', 'node', 'git', 'gh', 'ghAuth', 'checkouts']
export const READY_CHECKS: Readonly<Record<string, readonly ReadyCheck[]>> = {
  darwin: ['keeper', 'sleep', 'screenLock', 'autoLogin', 'fileVault', 'display', 'accessibility', 'screenRecording', 'xcode', 'simulators', 'signing', ...TOOLS, 'backup'],
  win32: ['keeper', 'sleep', 'display', 'computer', 'gitBash', 'claude', 'git', 'gh', 'ghAuth', 'node', 'bun', 'checkouts'],
  box: ['service', 'tunnel', 'disk', 'limits', 'backup', 'deploy', 'git', 'gh', 'ghAuth', 'node', 'bun', 'checkouts', 'vm', 'vmDoor', 'vmHelper', 'vmPoints'],
  worker: ['service', 'disk', 'limits', 'deploy', 'git', 'gh', 'ghAuth', 'node', 'bun', 'checkouts'],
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
  gitBash: 'Git Bash',
  claude: 'Claude Code',
  computer: 'Computer use',
  service: 'Service',
  tunnel: 'Tunnel',
  disk: 'Disk',
  limits: 'Memory and processes',
  deploy: 'Deploy from the app',
  vm: 'Windows VM',
  vmDoor: "Windows VM's service",
  vmHelper: "Windows VM's Office helper",
  vmPoints: "Windows VM's restore points",
  managed: 'Managed',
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

/**
 * `<tool> --version`: its first version-looking word. A missing tool's row offers Install where a user-level way exists
 * there (shared/tools.ts `toolWay`), else says what to run and why it is his.
 */
export function toolRow(check: Tool, ran: Ran, platform = 'darwin', have: ToolHave = { brew: false, winget: false }): ReadyRow {
  if (!ran.ok) {
    if (!ran.missing) return row(check, 'needs', `It did not answer: ${firstLine(ran.out) || 'no output'}`)
    const way = toolWay(check, platform, have)
    if (way.kind === 'user') return row(check, 'needs', 'Not installed', { fix: { method: 'host.tools.install', params: { tool: check }, label: 'Install' } })
    return row(check, 'needs', platform === 'box' ? 'Not installed' : `Not installed. ${way.line}`)
  }
  const version = /\d+\.\d+(?:\.\d+)?/.exec(ran.out)?.[0]
  return row(check, 'ready', version ?? 'Installed')
}

/** `gh auth status`: exit 0 with an account, else Sign in: `gh auth login` runs there and its code shows on his window. */
export function ghAuthRow(ran: Ran, helper?: Ran): ReadyRow {
  if (ran.ok) {
    // setup-git resets the helper list with an empty entry, then adds its shell-quoted executable.
    const entries = helper?.ok ? helper.out.replace(/\r?\n$/, '').split(/\r?\n/) : []
    if (!entries.slice(entries.lastIndexOf('') + 1).some(line => /^!['"]?(?:.*[\\/])?gh(?:\.exe)?['"]? auth git-credential$/i.test(line)))
      return row('ghAuth', 'needs', 'Signed in, but git cannot use it yet', { fix: { method: 'host.gh.login', params: {}, label: 'Set up git', setupGit: true } })
    const account = /Logged in to \S+ (?:account|as) (\S+)/.exec(ran.out)?.[1]
    return row('ghAuth', 'ready', account ? `Signed in as ${account}` : 'Signed in')
  }
  return row('ghAuth', 'needs', 'Not signed in', { fix: { method: 'host.gh.login', params: {}, label: 'Sign in' } })
}

/**
 * The linked projects with no checkout here (D3), and the Clone all that makes them. Those no computer can clone (no
 * GitHub repo on record, no git checkout, and no copy already in place) are said by name and why, to copy by hand,
 * and never sent: "4 linked projects to clone" needs him and has the press; "6 left, 4 to clone, 2 to copy by hand"
 * clones the 4; "4 left, none can be cloned from here" has no press and does not hold Ready for work open, since
 * nothing here would move it. Null when no link can tell.
 */
export function checkoutsRow(missing: { projects: readonly Record<string, unknown>[]; cannot?: readonly { name: string; why: CloneBlock }[] } | null, linked: number): ReadyRow | null {
  if (!missing) return null
  const n = missing.projects.length
  const cannot = missing.cannot ?? []
  if (n === 0 && cannot.length === 0) return linked ? row('checkouts', 'ready', `All ${plural(linked, 'linked project')}`) : null
  const why = cloneBlockWords(cannot)
  if (n === 0) return row('checkouts', 'none', `${cannot.length} left, none can be cloned from here: copy ${cannot.length === 1 ? 'it' : 'them'} by hand. ${why}`, { word: "Can't clone" })
  const fix: ReadyFix = { method: 'project.cloneAll', params: { projects: missing.projects }, label: cannot.length ? `Clone ${plural(n, 'project')}` : 'Clone all' }
  if (!cannot.length) return row('checkouts', 'needs', `${plural(n, 'linked project')} to clone`, { fix })
  return row('checkouts', 'needs', `${n + cannot.length} left, ${n} to clone, ${cannot.length} to copy by hand. ${why}`, { fix })
}

/** The backup job (scripts/mac/install-backup.sh): its plist, loaded in launchd, and the repo password in the Keychain. */
export function backupRow(job: { plist: boolean; loaded: boolean; password: boolean }): ReadyRow {
  if (!job.plist) return row('backup', 'none', 'Not set up on this Mac: scripts/mac/install-backup.sh', { word: 'Off' })
  if (!job.password) return row('backup', 'needs', 'Its repo password is not in the Keychain: add tempcode-restic once')
  if (!job.loaded) return row('backup', 'needs', 'The job is not loaded: run install-backup.sh again')
  return row('backup', 'ready', 'Runs every day')
}

// ── Windows ──────────────────────────────────────────────────────────

/** `powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE`: the plugged-in index is the sleep in seconds, 0 never. */
export function winSleepRow(ran: Ran): ReadyRow {
  const m = ran.ok ? /Current AC Power Setting Index:\s*0x([0-9a-f]+)/i.exec(ran.out) : null
  if (!m) return unknown('sleep')
  const minutes = Math.round(parseInt(m[1]!, 16) / 60)
  return minutes === 0 ? row('sleep', 'ready', 'Never sleeps') : row('sleep', 'needs', `Sleeps after ${plural(minutes, 'minute')}: Settings › System › Power`)
}

/** PowerShell's count of `[System.Windows.Forms.Screen]::AllScreens`. Screen capture and computer use need one. */
export function winDisplayRow(ran: Ran): ReadyRow {
  const n = ran.ok ? Number(ran.out.trim()) : NaN
  if (!Number.isInteger(n)) return unknown('display')
  return n > 0 ? row('display', 'ready', plural(n, 'display')) : row('display', 'needs', 'None: plug in a display or a dummy plug for screen work')
}

/** `computerUnavailable`'s answer: null when tc-computer.exe is in place and computer use may run. */
export function computerRow(why: string | null): ReadyRow {
  if (why === null) return row('computer', 'ready', 'tc-computer.exe is in place')
  if (why === 'turned off') return row('computer', 'none', 'Turned off on this computer', { word: 'Off' })
  if (why === 'tc-computer is not built') return row('computer', 'needs', 'tc-computer.exe is missing from this install: install Docket again')
  return unknown('computer', why)
}

/** Git for Windows' bash.exe (loginShell.ts `gitBash`): threads run their commands in it, else in cmd.exe. */
export function gitBashRow(path: string | null): ReadyRow {
  return path ? row('gitBash', 'ready', path) : row('gitBash', 'needs', 'Not installed, so commands run in cmd.exe: winget install Git.Git')
}

/** The claude.exe Docket ships (scripts/win-stage.ts), asked its `--version`; null when this install has none. */
export function claudeRow(ran: Ran | null): ReadyRow {
  if (!ran) return row('claude', 'needs', 'claude.exe is missing from this install: install Docket again')
  if (!ran.ok) return row('claude', 'needs', `claude.exe did not start: ${firstLine(ran.out) || 'no output'}`)
  const version = /\d+\.\d+\.\d+/.exec(ran.out)?.[0]
  return row('claude', 'ready', version ? `claude.exe ${version}` : 'claude.exe starts')
}

// ── The box ──────────────────────────────────────────────────────────

/** `systemctl show <unit> -p ActiveState -p Restart`, Key=Value lines. */
export function systemdProps(out: string): Record<string, string> {
  const props: Record<string, string> = {}
  for (const line of out.split('\n')) {
    const at = line.indexOf('=')
    if (at > 0) props[line.slice(0, at).trim()] = line.slice(at + 1).trim()
  }
  return props
}

/** Docket's own unit: running, and started again by systemd when it dies. Null `unit` when it runs under no unit. */
export function serviceRow(unit: string | null, ran: Ran | null): ReadyRow {
  if (!unit || !ran) return row('service', 'needs', 'Not running under systemd, so nothing starts it again')
  if (!ran.ok) return unknown('service')
  const p = systemdProps(ran.out)
  if (p.Restart === 'always' || p.Restart === 'on-failure' || p.Restart === 'on-abnormal') return row('service', 'ready', `${unit} comes back after a crash`)
  return row('service', 'needs', `${unit} does not come back after a crash: set Restart=always in its unit`)
}

/** `systemctl is-active cloudflared`: the tunnel windows and his phone reach the box by. */
export function tunnelRow(ran: Ran): ReadyRow {
  const state = firstLine(ran.out)
  if (ran.missing) return row('tunnel', 'needs', 'systemctl is not on this computer')
  if (state === 'active') return row('tunnel', 'ready', 'cloudflared is running')
  return row('tunnel', 'needs', `cloudflared is ${state || 'not running'}: windows and the phone cannot reach the box`)
}

const GB = 1024 ** 3
const gb = (bytes: number): string => `${Math.round(bytes / GB)} GB`
/** Under a tenth free, or under 20 GB, a build or a backup may not fit. */
const DISK_LOW = { share: 0.1, bytes: 20 * GB }

/** The data folder's filesystem (statfs). */
export function diskRow(space: { free: number; total: number } | null): ReadyRow {
  if (!space || space.total <= 0) return unknown('disk')
  const line = `${gb(space.free)} free of ${gb(space.total)}`
  return space.free < DISK_LOW.bytes || space.free / space.total < DISK_LOW.share ? row('disk', 'needs', `Only ${line}`) : row('disk', 'ready', line)
}

/** Past this share of a limit, threads start to fail ("Resource temporarily unavailable", a slice at memory.high). */
const LIMIT_NEAR = 0.85

/** The limits above Docket's unit (load/look.ts `groupLook`): memory and process slots against what is in use. */
export function limitsRow(limit: { name: string; memory: { used: number; max: number } | null; pids: { used: number; max: number } | null } | null): ReadyRow {
  if (!limit) return row('limits', 'none', 'No limit above Docket: the machine is the whole', { word: 'None' })
  const parts = [limit.memory ? `${gb(limit.memory.used)} of ${gb(limit.memory.max)}` : null, limit.pids ? `${limit.pids.used} of ${limit.pids.max} tasks` : null].filter(Boolean)
  const line = `${parts.join(', ')} (${limit.name})`
  const near = [limit.memory, limit.pids].some((l) => !!l && l.max > 0 && l.used / l.max >= LIMIT_NEAR)
  return near ? row('limits', 'needs', `Near its limit: ${line}`) : row('limits', 'ready', line)
}

/** A day and a half: the daily run at 04:15 with its jitter, and room for one slow run. */
const BACKUP_STALE_MS = 36 * 3_600_000

/**
 * The box's backup (box-backup.timer): the newest run's manifest (its time; null when none was written) and
 * `systemctl show box-backup.service -p Result` (anything but success is a failed last run).
 */
export function boxBackupRow(newest: number | null, result: Ran, now: number): ReadyRow {
  const said = result.ok ? systemdProps(result.out).Result : undefined
  if (said && said !== 'success') return row('backup', 'needs', `The last run failed (${said}): journalctl -u box-backup.service`)
  if (newest === null) return row('backup', 'needs', 'None yet: box-backup.timer runs it daily')
  const line = `Newest ${ageWords(now - newest)}`
  return now - newest > BACKUP_STALE_MS ? row('backup', 'needs', `${line}: the daily run has not finished since`) : row('backup', 'ready', line)
}

/** The root trigger behind Update… on the box (hostJobs.ts `DeployTrigger`, docs/box.md "Deploy from the app"). */
export function deployRow(installed: boolean, unbound: string | null): ReadyRow {
  if (!installed) return row('deploy', 'needs', 'Not installed: run bash scripts/box/apply.sh --from 87 --through 87 as root')
  if (unbound) return row('deploy', 'needs', `Deploys are not held to the released commit while ${unbound} is older: run bash scripts/box/apply.sh --from 85 --through 87 as root`)
  return row('deploy', 'ready', 'Installed')
}

// ── The Windows VM, a group under the box ───────────────────────────

/** What the box reads of its Windows VM without waking it (work/winvm/ready.ts). Null: Work is off, or no VM here. */
export interface VmFacts {
  state: WinvmState
  /** Its door answers: null while it is not awake. */
  door: boolean | null
  /** The Office helper answers its knock: null while it is not awake or no call has started it this wake. */
  helper: boolean | null
  /** Its restore points' times. */
  points: number[]
}

/**
 * The VM's rows, kept to its Work rules (docs/agents/work-winvm.md): a read never wakes it, set up and points are
 * his presses in Settings → Work, so every line says where. Its service and helper are rows only while it is awake.
 */
export function vmRows(vm: VmFacts | null, now: number): ReadyRow[] {
  if (!vm || vm.state.cannot) return []
  const s = vm.state
  if (s.state === 'none' || s.state === 'setting-up')
    return [row('vm', 'none', s.state === 'none' ? 'Set it up in Settings → Work' : (s.step ?? 'Setting up'), { word: 'Not set up' })]
  const rows: ReadyRow[] = []
  if (s.blocked) rows.push(row('vm', 'needs', s.blocked))
  else if (s.error) rows.push(row('vm', 'needs', `${s.error.replace(/\.$/, '')}: Settings → Work`))
  else if (s.heldAsleep) rows.push(row('vm', 'none', 'Asleep until you wake it in Settings → Work', { word: 'Asleep' }))
  else rows.push(row('vm', 'ready', s.state === 'awake' ? 'Awake' : s.state === 'asleep' ? 'Asleep: a thread wakes it' : (s.step ?? 'Changing')))
  if (s.state === 'awake' && vm.door !== null) rows.push(vm.door ? row('vmDoor', 'ready', 'Answers') : row('vmDoor', 'needs', 'Did not answer: restart it in Settings → Work'))
  if (s.state === 'awake' && vm.helper !== null) rows.push(vm.helper ? row('vmHelper', 'ready', 'Answers') : row('vmHelper', 'needs', 'Did not answer: the next Office call starts it again'))
  const newest = vm.points.length ? Math.max(...vm.points) : null
  rows.push(
    newest === null
      ? row('vmPoints', 'none', 'Save one while it sleeps: Settings → Work', { word: 'None' })
      : row('vmPoints', 'ready', `${vm.points.length} kept, newest ${ageWords(now - newest)}`)
  )
  return rows
}

/** How long ago, in words: within the hour, hours, yesterday, days. */
export function ageWords(ms: number): string {
  const hours = Math.floor(Math.max(0, ms) / 3_600_000)
  if (hours < 1) return 'within the hour'
  if (hours < 24) return `${plural(hours, 'hour')} ago`
  const days = Math.floor(hours / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

// ── A managed computer ───────────────────────────────────────────────

/** What a fix's press would do, said as words for a managed computer: its own window makes every change there. */
const FIX_THERE: Record<ReadyFixMethod, string> = {
  'keeper.set': 'turn it on in Settings on that computer',
  'project.cloneAll': 'clone them from Settings on that computer',
  'host.tools.install': 'install it on that computer',
  'host.gh.login': 'run gh auth login on that computer',
}

/**
 * A managed computer (src/shared/computerKind.ts): one row says who administers it, and every fix is words, since
 * nothing runs on it at another computer's press. Any other computer's rows pass as they are.
 */
export function managedRows(rows: readonly ReadyRow[], managed: ManagedBy | null): ReadyRow[] {
  if (!managed) return [...rows]
  const head = row('managed', 'none', 'Its administrators set its policies, so each fix is made there', { title: `Managed by ${managed.by}`, word: 'Managed' })
  return [
    head,
    ...rows.map(({ fix, ...rest }) => (fix ? { ...rest, line: `${rest.line}: ${fix.setupGit ? 'run gh auth setup-git --hostname github.com on that computer' : FIX_THERE[fix.method]}` } : rest)),
  ]
}

const firstLine = (text: string): string => text.trim().split('\n')[0]?.slice(0, 120) ?? ''

/** The rows a page draws: in the platform's order, none another section holds. */
export const drawnRows = (readiness: Readiness): ReadyRow[] => readiness.rows.filter((r) => !r.elsewhere)
