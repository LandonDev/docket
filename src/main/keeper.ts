import { execFileSync } from 'node:child_process'
import { afterLaunch } from './server/launchFacts'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, win32 } from 'node:path'
import { bundleIdentifier } from './updateInstall'

/**
 * The keeper: Docket opens at login and comes back after a crash on a computer nobody sits at
 * (docs/agents/several-computers.md "Keep Docket running"). One setting per computer, "Open at login and keep
 * running" (`keeper.on` in the host's store, served as `keeper.get` and `keeper.set`).
 *
 * The rules are the platform's own seam's to carry out; what the marker means is the same everywhere:
 * - `<userData>/keeper/running` says Docket should be running. Boot writes it while the setting is on; only his own
 *   Quit clears it. A shutdown or logout, an update's install, a restart into staged code, a signal and a crash keep
 *   it (`markerAfterQuit`).
 * - `<userData>/keeper/installing` says an install is swapping the app: written just before Squirrel's ShipIt takes
 *   over, removed by the next boot. The keeper stands down while it is younger than `INSTALL_HOLD_MIN`, so it never
 *   races ShipIt's own relaunch; the single-instance lock per userData is the backstop, not the plan.
 *
 * macOS: one LaunchAgent the app writes, `~/Library/LaunchAgents/<bundle id>.keeper.plist`, run at login and every
 * `INTERVAL_S` seconds. It never runs Docket itself (launchd owning the app would fight ShipIt and the lock): its
 * script looks at the lock's pid, and only when no Docket of this bundle holds it does it `open` the bundle, at a new
 * login or while the marker stands.
 *
 * Windows (plan two's G4): a login item (`app.setLoginItemSettings`, the Run key) opens Docket at every login, and a
 * per-user scheduled task, `<product> keeper`, runs `keep.exe` every minute. That helper is a few lines of C# the app
 * compiles once with the csc.exe every Windows carries, as a window-less program (a script under Task Scheduler would
 * flash a console each minute). Like the Mac's script it never owns the app: it does nothing while a Docket of this
 * executable runs or an install is fresh (`WIN_INSTALL_HOLD_MIN`: the silent installer takes minutes), and starts it
 * while the marker stands. Linux is the box, where systemd keeps the service.
 */

/** The setting in the host's store: '1', '0', or never set (the default for how the computer joined). */
export const KEEPER_KEY = 'keeper.on'
export const INTERVAL_S = 30
export const INSTALL_HOLD_MIN = 10
/** Windows' hold: the NSIS installer runs silent for five to seven minutes in the rig (windows-build.md "Update"). */
export const WIN_INSTALL_HOLD_MIN = 20

/** Why the app is going away, as far as the keeper cares. */
export type LeaveReason = 'quit' | 'shutdown' | 'install' | 'relaunch'

export type { KeeperState } from '../shared/contract-keeper'
import type { KeeperState } from '../shared/contract-keeper'

/** What a computer joined as: `own` once the giver's manifest says so (devices/given.ts `isOwn`); null on the giver and the box. */
export type JoinKind = 'own' | 'given' | 'managed' | null

/** On for one of his own computers joined by setup link, off everywhere else (the giver too) until he turns it on. */
export const keepsByDefault = (kind: JoinKind): boolean => kind === 'own'

/** The setting as stored ('1', '0', or never set) over the default. */
export function keeperOn(stored: string | null, kind: JoinKind): boolean {
  return stored === null ? keepsByDefault(kind) : stored === '1'
}

/** The marker after a quit: his own Quit clears it, every other way out keeps it. */
export const markerAfterQuit = (reason: LeaveReason): 'clear' | 'keep' => (reason === 'quit' ? 'clear' : 'keep')

export type KeeperPaths = { dir: string; marker: string; installing: string; session: string; script: string; lock: string }

export function keeperPaths(userData: string): KeeperPaths {
  const dir = join(userData, 'keeper')
  return {
    dir,
    marker: join(dir, 'running'),
    installing: join(dir, 'installing'),
    session: join(dir, 'session'),
    script: join(dir, 'keep.sh'),
    // Chromium's single-instance lock: a link to "<host>-<pid>" while an app holds this userData.
    lock: join(userData, 'SingletonLock')
  }
}

/** The .app around a packaged executable (…/Docket.app/Contents/MacOS/Docket), or null. */
export function bundleOf(execPath: string): string | null {
  const match = /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath)
  return match ? match[1] : null
}

/** The LaunchAgent's label: the bundle's, so a test copy on its own bundle id never touches the installed app's. */
export const keeperLabel = (bundleId: string): string => `${bundleId}.keeper`

const quote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`
const xml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * The script launchd runs. In order: note a new login (loginwindow's pid is new each session); stop if a Docket of
 * this bundle holds the lock; stop while an install is fresh; then open the bundle in the background at a new login
 * or while the marker stands. Absolute paths only: launchd's PATH is bare.
 */
export function keepScript(paths: KeeperPaths, bundle: string): string {
  return `#!/bin/sh
# Docket's keeper (src/main/keeper.ts). Docket writes this file; launchd runs it at login and every ${INTERVAL_S} s.
dir=${quote(paths.dir)}
app=${quote(bundle)}
login=0
session=$(/usr/bin/pgrep -xu "$(/usr/bin/id -u)" loginwindow | /usr/bin/head -n 1)
if [ -n "$session" ] && [ "$session" != "$(/bin/cat "$dir/session" 2>/dev/null)" ]; then
  echo "$session" > "$dir/session"
  login=1
fi
pid=$(/usr/bin/readlink ${quote(paths.lock)} 2>/dev/null)
pid=\${pid##*-}
if [ -n "$pid" ]; then
  case "$(/bin/ps -o comm= -p "$pid" 2>/dev/null)" in
    "$app"/*) exit 0 ;;
  esac
fi
if [ -n "$(/usr/bin/find "$dir/installing" -mmin -${INSTALL_HOLD_MIN} 2>/dev/null)" ]; then exit 0; fi
if [ "$login" = 1 ] || [ -f "$dir/running" ]; then exec /usr/bin/open -g "$app"; fi
`
}

/** The LaunchAgent. `AssociatedBundleIdentifiers` lets Login Items name it Docket, not "sh". */
export function launchAgentPlist(label: string, script: string, bundleId: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>${xml(script)}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>StartInterval</key>
  <integer>${INTERVAL_S}</integer>
  <key>ProcessType</key>
  <string>Background</string>
  <key>AssociatedBundleIdentifiers</key>
  <string>${xml(bundleId)}</string>
</dict>
</plist>
`
}

/** What the platform does to turn the keeper on or off. */
export interface KeeperSeam {
  install(): void
  remove(): void
}

type Fs = {
  exists(path: string): boolean
  read(path: string, encoding?: 'utf16le'): string | null
  write(path: string, text: string, encoding?: 'utf16le'): void
  remove(path: string): void
}

const realFs: Fs = {
  exists: existsSync,
  read: (path, encoding) => {
    try {
      // UTF-16 with its mark: what schtasks reads a task's XML as.
      return encoding ? readFileSync(path, encoding).replace(/^\uFEFF/, '') : readFileSync(path, 'utf8')
    } catch {
      return null
    }
  },
  write: (path, text, encoding) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, encoding ? `\uFEFF${text}` : text, encoding ?? 'utf8')
  },
  remove: (path) => rmSync(path, { force: true })
}

type Run = (command: string, args: string[], timeoutMs?: number) => void
const realRun: Run = (command, args, timeoutMs = 10_000) => void execFileSync(command, args, { stdio: 'ignore', timeout: timeoutMs, windowsHide: true })

/** macOS: write the script and the plist, then load the agent in this login's launchd domain. */
export function macSeam(opts: { paths: KeeperPaths; bundle: string; bundleId: string; uid: number; home: string; fs?: Fs; run?: Run }): KeeperSeam {
  const fs = opts.fs ?? realFs
  const run = opts.run ?? realRun
  const label = keeperLabel(opts.bundleId)
  const plist = join(opts.home, 'Library', 'LaunchAgents', `${label}.plist`)
  const domain = `gui/${opts.uid}`
  const unload = (): void => {
    try {
      run('/bin/launchctl', ['bootout', `${domain}/${label}`])
    } catch {
      // not loaded
    }
  }
  return {
    install() {
      const script = keepScript(opts.paths, opts.bundle)
      const agent = launchAgentPlist(label, opts.paths.script, opts.bundleId)
      // Rewritten only when it changed (the app moved): a reload is a Login Items event macOS may tell him of.
      if (fs.read(opts.paths.script) === script && fs.read(plist) === agent) return
      fs.write(opts.paths.script, script)
      fs.write(plist, agent)
      unload()
      run('/bin/launchctl', ['bootstrap', domain, plist])
    },
    remove() {
      // Off and never on: nothing to unload, and no launchctl at every boot.
      if (!fs.exists(plist) && !fs.exists(opts.paths.script)) return
      unload()
      fs.remove(plist)
      fs.remove(opts.paths.script)
    }
  }
}

// ── Windows ──────────────────────────────────────────────────────────────────

/** What the Windows keeper is named after: the executable's product name (Docket.exe → Docket), so a test copy
 *  under its own product name (DocketE2E) never touches the installed app's task or Run value. */
export const productOf = (exe: string): string => win32.basename(exe).replace(/\.exe$/i, '')

/** The scheduled task's name, in the root folder: a standard user may not make a folder there. */
export const keeperTaskName = (product: string): string => `${product} keeper`

export type WinKeeperPaths = { helper: string; source: string; task: string }

export const winKeeperPaths = (paths: KeeperPaths): WinKeeperPaths => ({
  helper: join(paths.dir, 'keep.exe'),
  source: join(paths.dir, 'keep.cs'),
  task: join(paths.dir, 'keeper-task.xml')
})

/**
 * The helper the task runs: `keep.exe <app exe> <keeper folder> <hold minutes>`. In order: stop if a process of this
 * executable runs (another user's process, whose path Windows will not tell, is not ours); stop while an install is
 * fresh; then start the app while the marker stands. Compiled /target:winexe, so it opens no window.
 */
export const KEEP_CS = `// Docket's keeper on Windows (src/main/keeper.ts). Docket writes and compiles this file; Task Scheduler runs it every minute.
using System;
using System.Diagnostics;
using System.IO;

static class Keep {
  static int Main(string[] args) {
    if (args.Length < 3) return 2;
    string exe = args[0], dir = args[1];
    int hold = int.Parse(args[2]);
    foreach (Process p in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(exe))) {
      try {
        if (string.Equals(p.MainModule.FileName, exe, StringComparison.OrdinalIgnoreCase)) return 0;
      } catch (Exception) {
      }
    }
    string installing = Path.Combine(dir, "installing");
    if (File.Exists(installing) && DateTime.UtcNow - File.GetLastWriteTimeUtc(installing) < TimeSpan.FromMinutes(hold)) return 0;
    if (!File.Exists(Path.Combine(dir, "running")) || !File.Exists(exe)) return 0;
    ProcessStartInfo start = new ProcessStartInfo(exe);
    start.UseShellExecute = true;
    start.WorkingDirectory = Path.GetDirectoryName(exe);
    Process.Start(start);
    return 0;
  }
}
`

const quoteArg = (text: string): string => `"${text}"`

/**
 * The task: every minute from registration on, indefinitely, as this user and only while he is logged on (an
 * interactive token needs no password and no admin), on battery too, one run at a time, each cut at a minute.
 */
export function keeperTaskXml(opts: { helper: string; exe: string; dir: string; user: string }): string {
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Opens ${xml(productOf(opts.exe))} again after a crash while it should be running (Open at login and keep running).</Description>
  </RegistrationInfo>
  <Triggers>
    <TimeTrigger>
      <Repetition>
        <Interval>PT1M</Interval>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
      <StartBoundary>2026-01-01T00:00:00</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${xml(opts.user)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <ExecutionTimeLimit>PT1M</ExecutionTimeLimit>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xml(opts.helper)}</Command>
      <Arguments>${xml([opts.exe, opts.dir].map(quoteArg).join(' '))} ${WIN_INSTALL_HOLD_MIN}</Arguments>
    </Exec>
  </Actions>
</Task>
`
}

/**
 * Windows: the Run value through Electron, the helper compiled when its source changed, and the task registered when
 * its definition changed (`schtasks /Create /XML`, as this user, no admin). Off: the Run value, the task and the files
 * go. A turn on that cannot compile or register throws, so `keeper.set` refuses with the reason.
 */
export function winSeam(opts: {
  paths: KeeperPaths
  exe: string
  /** `DOMAIN\user`, the task's principal. */
  user: string
  /** Electron's `app.setLoginItemSettings` for this executable, under the product's name. */
  loginItem: (on: boolean) => void
  csc: string
  fs?: Fs
  run?: Run
}): KeeperSeam {
  const fs = opts.fs ?? realFs
  const run = opts.run ?? realRun
  const win = winKeeperPaths(opts.paths)
  const task = keeperTaskName(productOf(opts.exe))
  return {
    install() {
      opts.loginItem(true)
      if (fs.read(win.source) !== KEEP_CS || !fs.exists(win.helper)) {
        fs.write(win.source, KEEP_CS)
        // A first compile with Defender scanning takes seconds: the start's runs after the launch has settled.
        run(opts.csc, ['/nologo', '/optimize', '/target:winexe', `/out:${win.helper}`, win.source], 60_000)
      }
      const definition = keeperTaskXml({ helper: win.helper, exe: opts.exe, dir: opts.paths.dir, user: opts.user })
      if (fs.read(win.task, 'utf16le') === definition) return
      fs.write(win.task, definition, 'utf16le')
      run('schtasks.exe', ['/Create', '/TN', task, '/XML', win.task, '/F'])
    },
    remove() {
      opts.loginItem(false)
      if (!fs.exists(win.task) && !fs.exists(win.helper)) return
      try {
        run('schtasks.exe', ['/Delete', '/TN', task, '/F'])
      } catch {
        // never registered, or he deleted it
      }
      for (const file of [win.task, win.helper, win.source]) fs.remove(file)
    }
  }
}

/**
 * The start's apply waits until the launch has settled (launchFacts.ts `afterLaunch`), so launchctl never runs in a
 * launch's first second; a later turn on or off runs at once, and the start's, if still waiting, is dropped.
 */
export function settledSeam(seam: KeeperSeam, later: (fn: () => void) => void = afterLaunch): KeeperSeam {
  let calls = 0
  const run = (work: () => void): void => {
    const call = ++calls
    if (call > 1) return work()
    later(() => {
      if (calls !== call) return
      try {
        work()
      } catch (err) {
        console.warn(`[keeper] the setting was not carried out: ${err instanceof Error ? err.message : String(err)}`)
      }
    })
  }
  return { ...seam, install: () => run(() => seam.install()), remove: () => run(() => seam.remove()) }
}

const infoPlistId = (bundle: string): string | null => {
  const plist = realFs.read(join(bundle, 'Contents', 'Info.plist'))
  return plist === null ? null : bundleIdentifier(plist)
}

/** The seam for a platform, or null where there is nothing to offer (a dev build, the headless box). */
export function seamFor(opts: {
  platform: NodeJS.Platform
  packaged: boolean
  headless: boolean
  userData: string
  execPath: string
  /** The bundle's own id, or null: never a fallback, which could name the installed app's agent. */
  bundleIdOf?: (bundle: string) => string | null
  uid?: number
  home?: string
  /** Windows: Electron's login item for this executable (`app.setLoginItemSettings`). Without it, no keeper there. */
  loginItem?: (on: boolean, name: string) => void
  env?: NodeJS.ProcessEnv
}): KeeperSeam | null {
  // A dev build or a test instance with no bundle must never write a login agent on his Mac.
  if (!opts.packaged || opts.headless) return null
  if (opts.platform === 'darwin') {
    const bundle = bundleOf(opts.execPath)
    const bundleId = bundle && (opts.bundleIdOf ?? infoPlistId)(bundle)
    if (!bundle || !bundleId) return null
    return settledSeam(macSeam({ paths: keeperPaths(opts.userData), bundle, bundleId, uid: opts.uid ?? process.getuid?.() ?? 501, home: opts.home ?? homedir() }))
  }
  if (opts.platform === 'win32') {
    const env = opts.env ?? process.env
    const { loginItem } = opts
    if (!loginItem || !env.USERNAME) return null
    const product = productOf(opts.execPath)
    return settledSeam(
      winSeam({
        paths: keeperPaths(opts.userData),
        exe: opts.execPath,
        user: env.USERDOMAIN ? `${env.USERDOMAIN}\\${env.USERNAME}` : env.USERNAME,
        loginItem: (on) => loginItem(on, product),
        csc: join(env.SystemRoot || env.windir || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
      })
    )
  }
  return null
}

/**
 * One app's keeper. The server owns the setting and calls `apply` at start and on `keeper.set`; the quit path tells
 * it why the app is going (`leaving`) and calls `quitting` once, last.
 */
export class Keeper {
  private on = false
  private reason: LeaveReason = 'quit'
  private readonly paths: KeeperPaths

  constructor(
    private readonly seam: KeeperSeam | null,
    userData: string,
    private readonly fs: Fs = realFs
  ) {
    this.paths = keeperPaths(userData)
  }

  state(on: boolean): KeeperState {
    return { offered: !!this.seam, on: !!this.seam && on }
  }

  /** The setting as it now stands. On: the agent written, the marker set, an install's hold over. Off: all gone. */
  apply(on: boolean): KeeperState {
    if (!this.seam) {
      this.on = false
      return this.state(false)
    }
    if (on) {
      this.seam.install()
      this.fs.write(this.paths.marker, `${new Date().toISOString()}\n`)
    } else {
      this.seam.remove()
      this.fs.remove(this.paths.marker)
    }
    this.fs.remove(this.paths.installing)
    this.on = on
    return this.state(on)
  }

  /** Why the app is about to go: a shutdown, an install or a restart keeps the marker. The first word that is not a
   *  plain quit wins: an install that then sees the shutdown is still an install. */
  leaving(reason: LeaveReason): void {
    if (this.reason === 'quit') this.reason = reason
  }

  /** The app's last word, from before-quit's shutdown. A signal or a crash never gets here, and keeps the marker. */
  quitting(opts: { installs: boolean }): void {
    if (!this.on) return
    try {
      // Squirrel installs a ready release on any quit, his own too: the keeper waits for ShipIt either way.
      if (opts.installs || this.reason === 'install') this.fs.write(this.paths.installing, `${new Date().toISOString()}\n`)
      if (markerAfterQuit(this.reason) === 'clear') this.fs.remove(this.paths.marker)
    } catch (error) {
      console.error('[keeper] could not mark the quit:', error)
    }
  }
}

/** The running app's keeper, so the updater can say why it quits (update.ts) without owning one. */
let current: Keeper | null = null
export function startKeeper(keeper: Keeper): Keeper {
  current = keeper
  return keeper
}
export const noteLeaving = (reason: LeaveReason): void => current?.leaving(reason)
