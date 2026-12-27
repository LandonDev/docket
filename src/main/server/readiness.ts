import { existsSync, statSync } from 'node:fs'
import { readFile, statfs } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir, totalmem } from 'node:os'
import { basename, join } from 'node:path'
import {
  autoLoginRow,
  backupRow,
  boxBackupRow,
  checkoutsRow,
  claudeRow,
  computerRow,
  deployRow,
  diskRow,
  displayRow,
  fileVaultOn,
  fileVaultRow,
  ghAuthRow,
  gitBashRow,
  grantRows,
  keeperRow,
  limitsRow,
  managedRows,
  readyChecks,
  screenLockRow,
  signingRow,
  simulatorsRow,
  sleepRow,
  toolRow,
  tunnelRow,
  serviceRow,
  vmRows,
  winDisplayRow,
  winSleepRow,
  xcodeRow,
  type Ran,
  type VmFacts,
  type Readiness,
  type ReadyCheck,
  type ReadyRow
} from '@shared/readiness'
import type { KeeperState } from '@shared/contract-keeper'
import type { ManagedBy } from '@shared/computerKind'
import type { ToolHave } from '@shared/tools'
import type { CloneBlock } from '@shared/checkouts'
import { toolHave } from './hostTools'
import { harnessEnv } from './drivers/binaries'
import { computerUnavailable } from './computer/binary'
import { gitBash } from './loginShell'
import { groupLook, unitOf } from './load/look'
import { execFileBudgeted, oneShotBudget, withBudget } from './spawnBudget'

/**
 * `host.readiness` (src/shared/readiness.ts has the rules): each check of this platform's list read from a command
 * run through the exec broker, none under `sudo` (fdesetup, sysadminctl and the loginwindow read need no password).
 * The commands run on the one-shot budget, two at a time; an answer younger than `KEEP_MS` answers again, so a page
 * opened twice runs nothing twice.
 */

export const KEEP_MS = 5_000
const CALL_MS = 15_000
const BACKUP_LABEL = 'dev.landon.tempcode.backup'
/** The box's backup writes this beside its SQLite copies on every run (scripts/box/restic-backup.sh). */
export const BOX_BACKUP_MANIFEST = '/srv/agents/backups/sqlite/manifest.json'
/** The Claude CLI Docket ships for Windows (scripts/lib/winRelease.ts WIN_CLI_PACKAGE, staged by scripts/win-stage.ts). */
const WIN_CLAUDE = '@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe'

type Limit = Parameters<typeof limitsRow>[0]

export type Runner = (file: string, args: readonly string[]) => Promise<Ran>

export interface ReadinessDeps {
  /** Whose rows: a platform, `box` for the headless Linux agent host, or `worker` (index.ts). */
  platform?: string
  /** A fix just ran (`forget`): the setup checklist folds again now, not at its next tick (index.ts). */
  onForget?: () => void
  /** Who administers this computer, where the giver's manifest made it managed (devices/given.ts `storedManaged`). */
  managed?: () => ManagedBy | null
  /** Windows: Git Bash's path, the staged claude.exe's, and why computer use is off (null when it may run). */
  gitBash?: () => string | null
  claudeExe?: () => string | null
  computer?: () => string | null
  /** The box: Docket's systemd unit, the data folder's space, the limits above the unit, the newest backup's time. */
  unit?: () => Promise<string | null>
  space?: () => Promise<{ free: number; total: number } | null>
  limits?: () => Promise<Limit>
  backupNewest?: () => number | null
  /** The box's deploy trigger (hostJobs.ts): installed, and which root helper is too old to hold a deploy to its commit. */
  deploy?: () => { installed: boolean; unbound: string | null } | null
  /** The box's Windows VM, read without waking it (work/winvm/ready.ts); null while Work is off. */
  vm?: () => Promise<VmFacts | null>
  /** The data folder, whose filesystem the box's disk row reads. */
  dataDir?: string
  /** The keeper's state; absent where this host offers none. */
  keeper?: () => KeeperState | null
  /** tc-computer's grants, null where computer use is not here. */
  grants?: () => Promise<{ accessibility: boolean; screenRecording: boolean } | null>
  /** The linked projects with no copy here, as `project.cloneAll` takes them, and how many are linked; null when no link can say. */
  checkouts?: () => Promise<{ projects: Record<string, unknown>[]; cannot?: { name: string; why: CloneBlock }[]; linked: number } | null>
  run?: Runner
  home?: string
  uid?: number
  now?: () => number
}

/** One command through the broker, its output whole (stdout then stderr: sysadminctl and gh say theirs on stderr). */
export const brokerRun: Runner = async (file, args) => {
  const env = await harnessEnv()
  try {
    const { stdout, stderr } = await withBudget(oneShotBudget, () => execFileBudgeted(file, args, { env, timeout: CALL_MS }))
    return { ok: true, out: `${stdout}${stderr}` }
  } catch (err) {
    const e = err as { code?: unknown; stdout?: unknown; stderr?: unknown }
    return { ok: false, out: `${String(e.stdout ?? '')}${String(e.stderr ?? '')}`, ...(e.code === 'ENOENT' ? { missing: true } : {}) }
  }
}

export class ReadinessReader {
  private kept: { at: number; value: Promise<Readiness> } | null = null

  constructor(private readonly deps: ReadinessDeps = {}) {}

  /** Read again at the next ask: a tool just landed, a sign-in ended, the keeper turned on or checkouts were cloned. */
  forget(): void {
    this.kept = null
    this.deps.onForget?.()
  }

  read(): Promise<Readiness> {
    const now = (this.deps.now ?? Date.now)()
    if (this.kept && now - this.kept.at < KEEP_MS) return this.kept.value
    const value = this.gather(now)
    this.kept = { at: now, value }
    value.catch(() => {
      if (this.kept?.value === value) this.kept = null
    })
    return value
  }

  private async gather(at: number): Promise<Readiness> {
    const platform = this.deps.platform ?? process.platform
    const checks = new Set(readyChecks(platform))
    const run = this.deps.run ?? brokerRun
    const want = (check: ReadyCheck): boolean => checks.has(check)
    const rows = new Map<ReadyCheck, ReadyRow | null>()
    const put = (row: ReadyRow | null): void => {
      if (row) rows.set(row.check, row)
    }
    const jobs: Promise<void>[] = []
    const job = (fn: () => Promise<void>): void => {
      jobs.push(fn())
    }

    const win = platform === 'win32'
    if (want('keeper')) put(keeperRow(this.deps.keeper?.() ?? null))
    if (want('sleep'))
      job(async () => put(win ? winSleepRow(await run('powercfg', ['/query', 'SCHEME_CURRENT', 'SUB_SLEEP', 'STANDBYIDLE'])) : sleepRow(await run('/usr/bin/pmset', ['-g']))))
    if (want('screenLock')) job(async () => put(screenLockRow(await run('/usr/sbin/sysadminctl', ['-screenLock', 'status']))))
    if (want('fileVault') || want('autoLogin'))
      job(async () => {
        const [vault, login] = await Promise.all([run('/usr/bin/fdesetup', ['status']), run('/usr/bin/defaults', ['read', '/Library/Preferences/com.apple.loginwindow', 'autoLoginUser'])])
        const on = fileVaultOn(vault)
        if (want('autoLogin')) put(autoLoginRow(login, on))
        if (want('fileVault')) put(fileVaultRow(on))
      })
    if (want('display'))
      job(async () =>
        put(
          win
            ? winDisplayRow(await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::AllScreens.Count']))
            : displayRow(await run('/usr/sbin/system_profiler', ['SPDisplaysDataType', '-json']))
        )
      )
    if (want('computer')) put(computerRow((this.deps.computer ?? (() => computerUnavailable()))()))
    if (want('gitBash')) put(gitBashRow((this.deps.gitBash ?? (() => gitBash()))()))
    if (want('claude'))
      job(async () => {
        const exe = (this.deps.claudeExe ?? stagedClaude)()
        put(claudeRow(exe ? await run(exe, ['--version']) : null))
      })
    if (want('service'))
      job(async () => {
        const unit = await (this.deps.unit ?? ownUnit)()
        put(serviceRow(unit, unit ? await run('systemctl', ['show', unit, '-p', 'ActiveState', '-p', 'Restart']) : null))
      })
    if (want('tunnel')) job(async () => put(tunnelRow(await run('systemctl', ['is-active', 'cloudflared']))))
    if (want('disk')) job(async () => put(diskRow(await (this.deps.space ?? (() => spaceOf(this.deps.dataDir ?? homedir())))().catch(() => null))))
    if (want('limits')) job(async () => put(limitsRow(await (this.deps.limits ?? boxLimits)().catch(() => null))))
    if (want('deploy')) {
      const deploy = this.deps.deploy?.() ?? null
      if (deploy) put(deployRow(deploy.installed, deploy.unbound))
    }
    if (want('accessibility') || want('screenRecording'))
      job(async () => {
        for (const row of grantRows((await this.deps.grants?.().catch(() => null)) ?? null)) if (want(row.check)) put(row)
      })
    if (want('xcode'))
      job(async () => {
        const select = await run('/usr/bin/xcode-select', ['-p'])
        const xcode = select.ok && /\.app\/Contents\/Developer/.test(select.out)
        const [version, firstLaunch] = xcode ? await Promise.all([run('/usr/bin/xcodebuild', ['-version']), run('/usr/bin/xcodebuild', ['-checkFirstLaunchStatus'])]) : [null, null]
        const row = xcodeRow(select, version, firstLaunch)
        put(row)
        // Simulators and signing are Xcode's: with none, its row says all there is.
        if (row.state !== 'ready') return
        const [sims, signing] = await Promise.all([run('/usr/bin/xcrun', ['simctl', 'list', '-j', 'runtimes']), run('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'])])
        if (want('simulators')) put(simulatorsRow(sims))
        if (want('signing')) put(signingRow(signing))
      })
    // A missing tool's row offers Install where a user-level way exists here (shared/tools.ts), so Homebrew and winget are asked after once.
    let have: Promise<ToolHave> | null = null
    for (const tool of ['bun', 'node', 'git', 'gh'] as const)
      if (want(tool))
        job(async () => {
          const ran = await run(tool, ['--version'])
          put(toolRow(tool, ran, platform === 'worker' ? 'linux' : platform, ran.missing ? await (have ??= toolHave(platform === 'worker' ? 'linux' : platform, run)) : undefined))
        })
    if (want('ghAuth'))
      job(async () => {
        const status = await run('gh', ['auth', 'status', '--hostname', 'github.com'])
        // No gh at all: its own row says so.
        if (!status.missing) put(ghAuthRow(status, status.ok ? await run('git', ['config', '--global', '--get-all', 'credential.https://github.com.helper']) : undefined))
      })
    if (want('checkouts'))
      job(async () => {
        const missing = (await this.deps.checkouts?.().catch(() => null)) ?? null
        put(checkoutsRow(missing, missing?.linked ?? 0))
      })
    if (want('backup') && platform === 'box')
      job(async () => put(boxBackupRow((this.deps.backupNewest ?? boxBackupNewest)(), await run('systemctl', ['show', 'box-backup.service', '-p', 'Result']), at)))
    else if (want('backup'))
      job(async () => {
        const home = this.deps.home ?? homedir()
        const plist = existsSync(join(home, 'Library/LaunchAgents', `${BACKUP_LABEL}.plist`))
        const uid = this.deps.uid ?? process.getuid?.() ?? 0
        const [loaded, password] = plist
          ? await Promise.all([run('/bin/launchctl', ['print', `gui/${uid}/${BACKUP_LABEL}`]), run('/usr/bin/security', ['find-generic-password', '-s', 'tempcode-restic'])])
          : [null, null]
        put(backupRow({ plist, loaded: !!loaded?.ok, password: !!password?.ok }))
      })

    let vm: ReadyRow[] = []
    if (want('vm')) job(async () => void (vm = vmRows(await (this.deps.vm?.() ?? Promise.resolve(null)).catch(() => null), at)))

    await Promise.all(jobs)
    const order = readyChecks(platform)
    const drawn = order.flatMap((check) => rows.get(check) ?? vm.filter((r) => r.check === check))
    return { platform, rows: managedRows(drawn, this.deps.managed?.() ?? null), at }
  }
}

/** The claude.exe this install ships, where it does. */
function stagedClaude(): string | null {
  try {
    const path = createRequire(import.meta.url).resolve(WIN_CLAUDE)
    return existsSync(path) ? path : null
  } catch {
    return null
  }
}

/** The systemd service this process runs in, from its cgroup (`/agents.slice/temp-code.service/server`). */
export async function ownUnit(): Promise<string | null> {
  const unit = unitOf(await readFile('/proc/self/cgroup', 'utf8').catch(() => null))
  return unit?.split('/').find((part) => part.endsWith('.service')) ?? null
}

async function spaceOf(dir: string): Promise<{ free: number; total: number }> {
  const s = await statfs(dir)
  return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }
}

async function boxLimits(): Promise<Limit> {
  const look = await groupLook({ readFile: (path) => readFile(path, 'utf8').catch(() => null) }, totalmem())
  return look.limit ? { name: basename(look.limit.name), memory: look.limit.memory, pids: look.limit.pids } : null
}

function boxBackupNewest(): number | null {
  try {
    return statSync(BOX_BACKUP_MANIFEST).mtimeMs
  } catch {
    return null
  }
}
