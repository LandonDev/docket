import { app, ipcMain } from 'electron'
import { execFileSync } from 'child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { dirname, join } from 'path'
import release from '../../release.json'
import {
  bundleIdentifier,
  bundleShortVersion,
  compareVersions,
  feedFallback,
  installBlockers,
  installerRun,
  installsWhenQuitting,
  judgeAttempt,
  parseAttempt,
  parseProcessTable,
  serializeAttempt,
  stagedBundlePath,
  stalePaths,
  staleWindowsPaths,
  taskkillArgs,
  relaunchIfStillHere,
  updaterCacheDirName,
  type InstallFailure
} from './updateInstall'
import {
  CHECK_EVERY_MS,
  FEED_RETRIES,
  FEED_RETRY_MS,
  SELF_UPDATE_TIMEOUT_MS,
  decideFetch,
  docketUpdateOf,
  waitingOf,
  type SelfUpdateOutcome
} from './updateTrigger'
import type { DocketUpdate } from '../shared/hostFacts'
import { armQuit, cancelQuit, confirmQuit, hasQuitSubscriber, requestQuit, targetWindow } from './windows'
import type { CodeUpdateStatus } from '../shared/codeUpdate'
import { codeBoot } from './codeBoot'
import { noteLeaving } from './keeper'

type AutoUpdater = (typeof import('electron-updater'))['autoUpdater']
/** The updater once loaded: every path that reaches a download or an install has checked first. */
let loaded: AutoUpdater | null = null
let loading: Promise<AutoUpdater> | null = null

/**
 * electron-updater, loaded and wired at the first check: reading its `autoUpdater` builds the platform's updater,
 * which the box (never packaged) and the first second of a Mac's boot have no use for.
 */
function autoUpdater(): Promise<AutoUpdater> {
  loading ??= import('electron-updater').then((mod) => {
    const updater = (mod.default ?? mod).autoUpdater
    wire(updater)
    loaded = updater
    return updater
  })
  return loading
}

/**
 * Self-update through electron-updater's GitHub provider, the way Aliax
 * does it: the installed app polls the public temp-code repo's releases
 * (latest-mac.yml beside the signed zip) every five minutes, downloads only
 * when the user asks, and restarts into the new build on request. A release
 * the app is TOLD about (`selfUpdate`: the Publish button's script exiting
 * green in this process, or the box's `release-available` after its deploy)
 * is checked for at once and downloaded without asking, so the restart
 * offer is there the moment the publish lands; nothing installs without
 * the restart click (updateTrigger.ts has the rules). Every green commit
 * still tags `release-N` locally and bumps package.json to 1.0.N; only
 * `bun run release:publish` turns one of those into a GitHub release the
 * installed app can see. Dev instances report but never apply.
 */

const FOCUS_RECHECK_MS = 15 * 60 * 1000

export interface UpdateStatus {
  /** The version this build is running (package.json, 1.0.N). */
  current: string
  /** The feed's newest version, once checked and newer than `current`. */
  latest: string | null
  /** The release notes for `latest`, as plain text. */
  notes: string
  /** Dev-mode instances show state but can't apply. */
  canApply: boolean
  /** True once a check has completed; idle with no `latest` then means current. */
  checked: boolean
  phase: 'idle' | 'checking' | 'downloading' | 'ready' | 'error'
  /** While downloading: whole percent. */
  percent?: number
  error?: string
  /** A release this app handed to Squirrel's installer that did not land:
   *  found at boot, shown until the user retries (updateInstall.ts). */
  installFailure?: InstallFailure
  /** Code-only updates (server/codeUpdates.ts): the staged code that runs, one on its way or waiting for the restart, a line to say once. */
  code?: CodeUpdateStatus
  /** The restart into what waited has begun (an update without a click, D2): the host facts say installing. */
  installing?: boolean
}

let status: UpdateStatus = {
  current: app.getVersion(),
  latest: null,
  notes: '',
  canApply: app.isPackaged,
  checked: false,
  phase: 'idle'
}

/** Release notes arrive as the GitHub feed's HTML; the UI shows text. */
export function notesToText(notes: unknown): string {
  if (typeof notes !== 'string') {
    return Array.isArray(notes)
      ? notes.map((n) => notesToText((n as { note?: unknown }).note)).filter(Boolean).join('\n')
      : ''
  }
  return notes
    .replace(/<li>/gi, '- ')
    .replace(/<\/(p|li|ul|ol|h\d|div|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** The notice goes to the window in front, as the donor scoped it; other
 *  windows read the same status when they ask. */
function setStatus(patch: Partial<UpdateStatus>): void {
  status = { ...status, ...patch }
  targetWindow()?.webContents.send('update-status', status)
  for (const fn of [...watchers]) fn()
  if (status.phase === 'ready' || status.phase === 'error') {
    for (const w of [...settled]) w(status.phase)
  }
}

/** The server's ear (`updater`): the host facts and the idle installer hear every change. */
const watchers = new Set<() => void>()
let lastCheck = 0
let checking: Promise<UpdateStatus> | null = null
/** Waiters of `selfUpdate`, settled when the phase reaches ready or error. */
const settled = new Set<(phase: 'ready' | 'error') => void>()

async function check(): Promise<UpdateStatus> {
  if (!app.isPackaged) return status
  if (status.phase === 'downloading' || status.phase === 'ready') return status
  if (checking) return checking
  lastCheck = Date.now()
  setStatus({ phase: 'checking', error: undefined })
  checking = autoUpdater()
    .then((updater) => updater.checkForUpdates())
    .then((result) => {
      // `update-available` already filled in latest/notes; a result with no
      // newer version means the feed answered and we are current.
      if (status.phase === 'checking') {
        setStatus({ phase: 'idle', checked: true, latest: result?.isUpdateAvailable ? status.latest : null })
      }
      return status
    })
    .catch((err: Error) => {
      setStatus({ phase: 'error', error: err.message })
      return status
    })
    .finally(() => {
      checking = null
    })
  return checking
}

/**
 * Windows only: set by index.ts to shut the app's own work down (the server,
 * the terminals, the helpers) before the installer starts; `stopChildTree`
 * then ends whatever is left. Nothing calls it on a Mac.
 */
let beforeInstall: (() => void) | null = null
/** On both: ends the Servers service, which runs from the program about to be replaced (server/servers/link.ts). */
let endServers: (() => void) | null = null

/**
 * Windows: end every process the app started, and anything else running out
 * of the install folder, before the installer runs. The app is unpacked
 * (`asar: false`), so the installer replaces thousands of plain files, and
 * Windows refuses to replace one a running process holds open: a bundled
 * `claude.exe` left alive by a warm harness fails the whole update. Children
 * do not die with their parent on Windows, so the quit alone does not do it.
 * One process table through PowerShell's CIM query, one taskkill; a failure
 * of either is logged and the install goes on.
 */
export function stopChildTree(): void {
  if (process.platform !== 'win32') return
  try {
    const table = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,ExecutablePath,CreationDate | ConvertTo-Json -Compress'],
      { encoding: 'utf8', timeout: 15_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true }
    )
    const pids = installBlockers(parseProcessTable(table), { pid: process.pid, exe: process.execPath, appDir: dirname(process.execPath) })
    if (pids.length === 0) return
    console.log(`[update] stopping ${pids.length} child process(es) before the installer runs`)
    execFileSync('taskkill.exe', taskkillArgs(pids), { stdio: 'ignore', timeout: 15_000, windowsHide: true })
  } catch (error) {
    // taskkill exits non-zero when one of them was already gone
    console.log(`[update] child sweep: ${String((error as Error).message ?? error).split('\n')[0]}`)
  }
}

/**
 * Restart into the downloaded release, down the same path as Cmd-Q: the
 * window in front asks about busy sessions once and persists its layout,
 * and its `app:confirm-quit` then ends in quitAndInstall instead of
 * app.quit(). With no renderer to ask, the quit confirms itself. Either way
 * the gate is open before Electron starts closing windows, so the close
 * handler lets them go and before-quit runs its cleanup once; a declined
 * dialog disarms and leaves the release waiting. quitAndInstall used to be
 * called cold here, and the close handler asked the renderer, which hid
 * the window on a busy session and left Squirrel waiting forever.
 *
 * On Windows quitAndInstall starts the NSIS installer at once (its own
 * window says it is installing, then it starts the app again; silent when
 * nobody pressed, `installerRun`), so the app's work and its child tree are
 * stopped first.
 */
function restartToInstall(unattended = false): void {
  if (status.latest) recordAttempt(status.latest)
  armQuit(
    () => {
      endServers?.()
      if (process.platform === 'win32') {
        // Said before the shutdown below, which tells the keeper why: an install keeps its marker and holds its task off.
        noteLeaving('install')
        beforeInstall?.()
        stopChildTree()
        let quitStarted = false
        app.once('before-quit', () => {
          quitStarted = true
        })
        const run = installerRun(unattended)
        loaded?.quitAndInstall(run.silent, run.runAfter)
        // The app's work is already stopped: an installer that never starts must not leave a window with nothing behind it.
        relaunchIfStillHere({ quitStarted: () => quitStarted, relaunch: () => (app.relaunch({ args: process.argv.slice(1) }), app.exit(0)) })
        return
      }
      noteLeaving('install')
      loaded?.quitAndInstall()
    },
    () => forgetAttempt()
  )
  quitNow(unattended)
}

/**
 * The armed quit, asked of the window in front (busy threads, his layout) when he pressed; with nobody to ask (no
 * window, or an install he did not press: idle, or another computer's word) it confirms itself, and every window
 * still writes its layout. Threads mid-turn resume after the boot, as at any quit (resumeAfterBoot.ts).
 */
function quitNow(unattended: boolean): void {
  if (unattended) setStatus({ installing: true })
  if (!unattended && hasQuitSubscriber()) requestQuit()
  else void confirmQuit(-1)
}

/**
 * A code-only update is staged (server/codeUpdates.ts): the status carries it
 * and "Restart to update" starts the app again, where boot.ts runs the
 * staged tree. Nothing here installs anything.
 */
export function setCodeStatus(code: CodeUpdateStatus): void {
  setStatus({ code })
}

/**
 * Restart into the staged code, down the same path as Cmd-Q and a release's
 * restart: the window in front asks about busy sessions once. Only here is
 * the tree armed (codeChoice.ts): a quit of any other kind leaves it
 * waiting. The relaunch names its arguments from process.argv: with none,
 * Electron copies its own command line, and a launch that boot.ts started
 * with --tempcode-bundle-code would carry that flag into every restart and
 * never run staged code again.
 */
function restartIntoCode(unattended = false): void {
  armQuit(
    () => {
      codeBoot()?.arm()
      noteLeaving('relaunch')
      app.relaunch({ args: process.argv.slice(1) })
      app.quit()
    },
    () => {}
  )
  quitNow(unattended)
}

function startDownload(): UpdateStatus {
  setStatus({ phase: 'downloading', percent: 0, error: undefined, installFailure: undefined })
  autoUpdater()
    .then((updater) => updater.downloadUpdate())
    .catch((err: Error) => setStatus({ phase: 'error', error: err.message }))
  return status
}

/**
 * One button walks available → downloading → restart. Download starts only
 * when the user asks — an unrequested background download would fight the
 * agents for bandwidth for an update the user may not want yet. After a
 * failed install the same button retries from nothing: the rejected download
 * and Squirrel's staged copy are removed first and the zip is fetched whole,
 * not assembled from the differential base.
 */
async function apply(): Promise<UpdateStatus> {
  if (!app.isPackaged) return status
  if (status.phase === 'ready') {
    restartToInstall()
    return status
  }
  // A downloaded release goes first: boot.ts still picks the staged code over it when that is the newer.
  if (status.code?.offer?.phase === 'ready') {
    restartIntoCode()
    return status
  }
  if (status.installFailure || (status.phase === 'error' && status.latest)) {
    await freshStart()
    // downloadUpdate needs a check from this process behind it.
    if (!status.checked || !status.latest) await check()
    return status.latest ? startDownload() : status
  }
  if (status.phase === 'idle' && status.latest) return startDownload()
  return status
}

/** Before a retry: the rejected download and Squirrel's hand-over go, and the zip is fetched whole. */
async function freshStart(): Promise<void> {
  clearStaleUpdate()
  const updater = await autoUpdater()
  updater.disableDifferentialDownload = true
  setStatus({ installFailure: undefined, error: undefined, phase: status.phase === 'error' ? 'idle' : status.phase })
}

/**
 * A release this app was told about: fetch it now and offer the restart.
 * The feed is read at once (again up to FEED_RETRIES times when it lags the
 * version named), the download starts without a click, and the answer
 * comes back once the zip is ready (the sidebar reads "Restart to update"),
 * on an error, or after SELF_UPDATE_TIMEOUT_MS with the download still
 * going. A version no newer than the running one, or one already
 * downloaded, changes nothing; a dev instance answers `unavailable`.
 */
export async function selfUpdate(version: string, opts: { timeoutMs?: number } = {}): Promise<SelfUpdateOutcome> {
  if (!app.isPackaged) return 'unavailable'
  const decision = decideFetch(version, status.current, status)
  if (decision === 'current') return 'current'
  if (decision === 'already' && status.phase === 'ready') return 'ready'
  const started = Date.now()
  if (decision === 'fetch') {
    let found = false
    for (let attempt = 0; attempt <= FEED_RETRIES; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, FEED_RETRY_MS))
      if (status.phase === 'downloading' || status.phase === 'ready') break
      await check()
      if (status.latest && decideFetch(status.latest, status.current, { phase: 'idle', latest: null }) === 'fetch') {
        found = true
        break
      }
    }
    if (!found && status.phase !== 'downloading' && status.phase !== 'ready') return 'unavailable'
    if (status.phase === 'idle' && status.latest) startDownload()
  }
  if (status.phase === 'ready') return 'ready'
  if (status.phase === 'error') return 'error'
  const timeoutMs = opts.timeoutMs ?? SELF_UPDATE_TIMEOUT_MS
  return new Promise<SelfUpdateOutcome>((resolve) => {
    const timer = setTimeout(() => {
      settled.delete(onSettle)
      resolve('timeout')
    }, Math.max(0, timeoutMs - (Date.now() - started)))
    timer.unref?.()
    const onSettle = (phase: 'ready' | 'error'): void => {
      settled.delete(onSettle)
      clearTimeout(timer)
      resolve(phase)
    }
    settled.add(onSettle)
  })
}

// ── Update without a click (D2): the server's hold on the updater ─────────────────────────────────────────────────

/**
 * What the server reads and does with this updater (server/updateIdle.ts): the `docket` fact's update, what waits, an
 * install with nobody pressing (idle, or `host.update` from another of his computers), the feed's newest fetched, and a
 * restart (`host.restart`). The rules are updateTrigger.ts's.
 */
export const updater = {
  canApply: (): boolean => app.isPackaged,
  waiting: (): 'release' | 'code' | null => waitingOf(status),
  downloading: (): boolean => status.phase === 'downloading' || status.code?.offer?.phase === 'downloading',
  fact: (): DocketUpdate | undefined => docketUpdateOf(status),
  onChange(fn: () => void): () => void {
    watchers.add(fn)
    return () => watchers.delete(fn)
  },
  /** Restart into what waits, unasked. False when nothing does. */
  install(): boolean {
    if (!app.isPackaged) return false
    const waiting = waitingOf(status)
    if (waiting === 'release') restartToInstall(true)
    else if (waiting === 'code') restartIntoCode(true)
    return waiting !== null
  },
  /** The feed's release newer than this build, or null. */
  async newest(): Promise<string | null> {
    if (!app.isPackaged) return null
    if (status.phase !== 'downloading' && status.phase !== 'ready') await check()
    return status.latest && compareVersions(status.latest, status.current) > 0 ? status.latest : null
  },
  /** That release, downloaded now: after a failed install, from nothing. */
  async fetch(version: string): Promise<SelfUpdateOutcome> {
    if (status.installFailure || (status.phase === 'error' && status.latest)) await freshStart()
    return selfUpdate(version)
  },
  /** Docket again, threads resuming after the boot; with an update waiting this is its install. */
  restart(): void {
    if (updater.install()) return
    armQuit(
      () => {
        noteLeaving('relaunch')
        app.relaunch({ args: process.argv.slice(1) })
        app.quit()
      },
      () => {}
    )
    quitNow(true)
  }
}

// ── Installs that did not land ───────────────────────────────────────────────
// ShipIt runs after the app has quit; no event of ours sees it fail. The app
// writes what it handed over, and the next boot reads Squirrel's log.

const attemptFile = (): string => join(app.getPath('userData'), 'update-attempt.json')

function recordAttempt(version: string): void {
  try {
    writeFileSync(attemptFile(), serializeAttempt(version, Date.now()))
  } catch {
    /* a missing record only costs the failure notice */
  }
}

function forgetAttempt(): void {
  try {
    unlinkSync(attemptFile())
  } catch {
    /* none */
  }
}

/** before-quit: a downloaded release installs on this quit, with or without a relaunch (not on Windows, where only "Restart to update" installs). */
export function noteInstallOnQuit(): void {
  if (installsOnQuit() && status.latest) recordAttempt(status.latest)
}

/** Whether Squirrel installs a downloaded release when this app quits now. */
export const installsOnQuit = (): boolean => app.isPackaged && installsWhenQuitting(process.platform) && status.phase === 'ready' && !!status.latest

const cachesDir = (): string => join(homedir(), 'Library', 'Caches')

/** Our CFBundleIdentifier, from the bundle's Info.plist (electron-builder.yml appId). */
function bundleId(): string {
  try {
    return bundleIdentifier(readFileSync(join(dirname(process.execPath), '..', 'Info.plist'), 'utf8')) ?? 'dev.landon.tempcode'
  } catch {
    return 'dev.landon.tempcode'
  }
}

/** electron-updater's cache directory name: app-update.yml's, or the harness one. */
function cacheDirName(): string {
  if (process.env.TEMP_CODE_UPDATE_FEED && process.env.TEMP_CODE_USER_DATA) return HARNESS_CACHE_DIR_NAME
  try {
    return updaterCacheDirName(readFileSync(join(process.resourcesPath, 'app-update.yml'), 'utf8')) ?? 'temp-code-updater'
  } catch {
    return 'temp-code-updater'
  }
}

const shipItDir = (): string => join(cachesDir(), `${bundleId()}.ShipIt`)

function readText(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/** The bundle ShipItState.plist still points at, if any: its version and
 *  when Squirrel last wrote the state (the hand-over time). */
function stagedUpdate(): { version: string; at: number } | null {
  if (process.platform !== 'darwin') return null
  const state = join(shipItDir(), 'ShipItState.plist')
  if (!existsSync(state)) return null
  try {
    const xml = execFileSync('plutil', ['-convert', 'xml1', '-o', '-', state], { encoding: 'utf8' })
    const bundle = stagedBundlePath(xml)
    const version = bundle ? bundleShortVersion(readText(join(bundle, 'Contents', 'Info.plist'))) : null
    return version ? { version, at: statSync(state).mtimeMs } : null
  } catch {
    return null
  }
}

/**
 * At boot: did the last hand-over install? The record wins; without one
 * (an older build wrote none) a staged bundle newer than us in Squirrel's
 * state means the same thing. A staged bundle no newer than us is left
 * over from an install that happened and is removed. Off the Mac there is
 * no Squirrel to read: the record alone decides, with no log behind it.
 */
function detectFailedInstall(): InstallFailure | null {
  const current = app.getVersion()
  const log = process.platform === 'darwin' ? readText(join(shipItDir(), 'ShipIt_stderr.log')) : ''
  const attempt = parseAttempt(readText(attemptFile()) || null)
  if (attempt) {
    const failure = judgeAttempt(attempt, current, log)
    if (!failure) forgetAttempt()
    return failure
  }
  const staged = stagedUpdate()
  if (!staged) return null
  if (compareVersions(staged.version, current) > 0) return judgeAttempt(staged, current, log)
  clearStaleUpdate(false)
  return null
}

/**
 * Remove Squirrel's hand-over (and, for a retry, the rejected download) so
 * the next attempt starts clean. The launchd job goes first: a ShipIt from
 * the last hand-over may still be alive, waiting for this very app to quit,
 * and launchd would respawn it every two seconds once its state file is gone
 * ("Could not read update request"); removing the job ends both. Squirrel
 * submits a fresh job at the next hand-over.
 */
function clearStaleUpdate(download = true): void {
  if (process.platform !== 'darwin') {
    // No Squirrel, no launchd job: on Windows a retry only drops the download the installer was run from.
    if (download && process.platform === 'win32' && process.env.LOCALAPPDATA) {
      for (const path of staleWindowsPaths(process.env.LOCALAPPDATA, cacheDirName())) {
        try {
          rmSync(path, { recursive: true, force: true })
        } catch {
          /* best effort; the download overwrites what it can */
        }
      }
    }
    return
  }
  const shipIt = shipItDir()
  try {
    execFileSync('launchctl', ['remove', `${bundleId()}.ShipIt`], { stdio: 'ignore' })
  } catch {
    /* no job */
  }
  let entries: string[] = []
  try {
    entries = readdirSync(shipIt)
  } catch {
    /* no Squirrel state */
  }
  for (const path of stalePaths(cachesDir(), cacheDirName(), bundleId(), entries, download)) {
    try {
      rmSync(path, { recursive: true, force: true })
    } catch {
      /* best effort; the download overwrites what it can */
    }
  }
}

/**
 * Test feed. An isolated packaged copy (TEMP_CODE_USER_DATA set, see
 * scripts/e2e-updater.ts) reads TEMP_CODE_UPDATE_FEED, a generic-provider URL
 * serving latest-mac.yml and the zip. electron-updater takes the provider and
 * its cache directory name from one yml, so the override writes its own under
 * userData and points `updateConfigPath` there: the copy's downloads land in
 * `~/Library/Caches/temp-code-harness-updater`, never in the installed app's
 * `temp-code-updater` cache. Refused without an isolated userData: a feed
 * override on the real instance would be a way to install anything.
 */
export const HARNESS_CACHE_DIR_NAME = 'temp-code-harness-updater'

export function harnessFeedConfig(feed: string): string {
  return `provider: generic\nurl: ${feed}\nupdaterCacheDirName: ${HARNESS_CACHE_DIR_NAME}\n`
}

function applyFeedOverride(updater: AutoUpdater): void {
  const feed = process.env.TEMP_CODE_UPDATE_FEED!
  const dir = app.getPath('userData')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'app-update.yml')
  writeFileSync(file, harnessFeedConfig(feed))
  updater.updateConfigPath = file
}

/**
 * A packed bundle without Contents/Resources/app-update.yml (the feed config
 * electron-updater reads at every check) gets the public repo's feed set by
 * hand, so no build is ever stranded whatever the packer did. The release
 * script refuses such a zip; this is the second line.
 */
function applyFeedFallback(updater: AutoUpdater): void {
  const feed = feedFallback(existsSync(join(process.resourcesPath, 'app-update.yml')))
  if (!feed) return
  console.log('[update] the bundle shipped without app-update.yml; using the github feed')
  updater.setFeedURL(feed)
}

export function registerUpdates(hooks: { beforeInstall?: () => void; endServers?: () => void } = {}): void {
  beforeInstall = hooks.beforeInstall ?? null
  endServers = hooks.endServers ?? null
  if (app.isPackaged) {
    const failure = detectFailedInstall()
    if (failure) status = { ...status, installFailure: failure, latest: failure.version }
    // Also look whenever a window comes forward: on the five-minute poll
    // alone a release published right after a check waits for the next one,
    // exactly when someone went looking for it. A publish this app ran, or
    // the box's word after its deploy, skips the wait (selfUpdate).
    app.on('browser-window-focus', () => {
      if (Date.now() - lastCheck > FOCUS_RECHECK_MS) void check()
    })
    setTimeout(() => void check(), 5_000)
    setInterval(() => void check(), CHECK_EVERY_MS)
  }
  ipcMain.handle('update-get', () => status)
  ipcMain.handle('update-check', () => check())
  ipcMain.handle('update-apply', () => apply())
  ipcMain.handle('update-bundled-release', () => release)
}

/** The feed and the events, once, as the updater loads (`autoUpdater`). */
function wire(updater: AutoUpdater): void {
  if (process.env.TEMP_CODE_UPDATE_FEED && process.env.TEMP_CODE_USER_DATA) applyFeedOverride(updater)
  else applyFeedFallback(updater)
  updater.autoDownload = false
  updater.autoInstallOnAppQuit = installsWhenQuitting(process.platform)
  updater.on('update-available', (info) =>
    setStatus({ latest: info.version, notes: notesToText(info.releaseNotes) })
  )
  updater.on('update-not-available', () => setStatus({ latest: null, notes: '' }))
  updater.on('download-progress', (p) => setStatus({ phase: 'downloading', percent: Math.round(p.percent) }))
  updater.on('update-downloaded', (info) => setStatus({ phase: 'ready', latest: info.version, percent: 100 }))
  updater.on('error', (err) => {
    // A failed background check is not worth a banner; only surface errors
    // after the user has asked for the update. In 'ready' the error comes
    // from Squirrel (its own fetch, or a restart it could not start): the
    // gate may already be open for a quit that is not going to happen.
    if (status.phase === 'downloading' || status.phase === 'ready') {
      cancelQuit()
      setStatus({ phase: 'error', error: err.message, installing: false })
    }
  })
}
