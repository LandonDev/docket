import { execFileSync } from 'node:child_process'
import { afterLaunch } from './server/launchFacts'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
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
 * login or while the marker stands. Windows is G4's (plan two): a refusal behind the seam until then. Linux is the
 * box, where systemd keeps the service.
 */

/** The setting in the host's store: '1', '0', or never set (the default for how the computer joined). */
export const KEEPER_KEY = 'keeper.on'
export const INTERVAL_S = 30
export const INSTALL_HOLD_MIN = 10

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

/** What the platform does to turn the keeper on or off. `refusal` is the words for a platform without one yet. */
export interface KeeperSeam {
  refusal?: string
  install(): void
  remove(): void
}

type Fs = {
  exists(path: string): boolean
  read(path: string): string | null
  write(path: string, text: string): void
  remove(path: string): void
}

const realFs: Fs = {
  exists: existsSync,
  read: (path) => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null
    }
  },
  write: (path, text) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  },
  remove: (path) => rmSync(path, { force: true })
}

type Run = (command: string, args: string[]) => void
const realRun: Run = (command, args) => void execFileSync(command, args, { stdio: 'ignore', timeout: 10_000 })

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

/** A platform with no keeper yet: every turn on is refused in his words. */
export const refusingSeam = (refusal: string): KeeperSeam => ({
  refusal,
  install() {
    throw new Error(refusal)
  },
  remove() {}
})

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
}): KeeperSeam | null {
  // A dev build or a test instance with no bundle must never write a login agent on his Mac.
  if (!opts.packaged || opts.headless) return null
  if (opts.platform === 'darwin') {
    const bundle = bundleOf(opts.execPath)
    const bundleId = bundle && (opts.bundleIdOf ?? infoPlistId)(bundle)
    if (!bundle || !bundleId) return null
    return settledSeam(macSeam({ paths: keeperPaths(opts.userData), bundle, bundleId, uid: opts.uid ?? process.getuid?.() ?? 501, home: opts.home ?? homedir() }))
  }
  // G4 (plan two) fills this in: a login item and a per-user scheduled task.
  if (opts.platform === 'win32') return refusingSeam('Docket cannot keep itself running on Windows yet.')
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
    return { offered: !!this.seam && !this.seam.refusal, on: !!this.seam && !this.seam.refusal && on }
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
