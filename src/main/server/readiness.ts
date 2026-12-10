import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  autoLoginRow,
  backupRow,
  checkoutsRow,
  displayRow,
  fileVaultOn,
  fileVaultRow,
  ghAuthRow,
  grantRows,
  keeperRow,
  readyChecks,
  screenLockRow,
  signingRow,
  simulatorsRow,
  sleepRow,
  toolRow,
  xcodeRow,
  type Ran,
  type Readiness,
  type ReadyCheck,
  type ReadyRow
} from '@shared/readiness'
import type { KeeperState } from '@shared/contract-keeper'
import { harnessEnv } from './drivers/binaries'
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

export type Runner = (file: string, args: readonly string[]) => Promise<Ran>

export interface ReadinessDeps {
  platform?: NodeJS.Platform
  /** The keeper's state; absent where this host offers none. */
  keeper?: () => KeeperState | null
  /** tc-computer's grants, null where computer use is not here. */
  grants?: () => Promise<{ accessibility: boolean; screenRecording: boolean } | null>
  /** The linked projects with no copy here, as `project.cloneAll` takes them, and how many are linked; null when no link can say. */
  checkouts?: () => Promise<{ projects: Record<string, unknown>[]; linked: number } | null>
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

    if (want('keeper')) put(keeperRow(this.deps.keeper?.() ?? null))
    if (want('sleep')) job(async () => put(sleepRow(await run('/usr/bin/pmset', ['-g']))))
    if (want('screenLock')) job(async () => put(screenLockRow(await run('/usr/sbin/sysadminctl', ['-screenLock', 'status']))))
    if (want('fileVault') || want('autoLogin'))
      job(async () => {
        const [vault, login] = await Promise.all([run('/usr/bin/fdesetup', ['status']), run('/usr/bin/defaults', ['read', '/Library/Preferences/com.apple.loginwindow', 'autoLoginUser'])])
        const on = fileVaultOn(vault)
        if (want('autoLogin')) put(autoLoginRow(login, on))
        if (want('fileVault')) put(fileVaultRow(on))
      })
    if (want('display')) job(async () => put(displayRow(await run('/usr/sbin/system_profiler', ['SPDisplaysDataType', '-json']))))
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
    for (const tool of ['bun', 'node', 'git', 'gh'] as const) if (want(tool)) job(async () => put(toolRow(tool, await run(tool, ['--version']))))
    if (want('ghAuth'))
      job(async () => {
        const status = await run('gh', ['auth', 'status'])
        // No gh at all: its own row says so.
        if (!status.missing) put(ghAuthRow(status))
      })
    if (want('checkouts'))
      job(async () => {
        const missing = (await this.deps.checkouts?.().catch(() => null)) ?? null
        put(checkoutsRow(missing, missing?.linked ?? 0))
      })
    if (want('backup'))
      job(async () => {
        const home = this.deps.home ?? homedir()
        const plist = existsSync(join(home, 'Library/LaunchAgents', `${BACKUP_LABEL}.plist`))
        const uid = this.deps.uid ?? process.getuid?.() ?? 0
        const [loaded, password] = plist
          ? await Promise.all([run('/bin/launchctl', ['print', `gui/${uid}/${BACKUP_LABEL}`]), run('/usr/bin/security', ['find-generic-password', '-s', 'tempcode-restic'])])
          : [null, null]
        put(backupRow({ plist, loaded: !!loaded?.ok, password: !!password?.ok }))
      })

    await Promise.all(jobs)
    const order = readyChecks(platform)
    return { platform, rows: order.flatMap((check) => rows.get(check) ?? []), at }
  }
}
