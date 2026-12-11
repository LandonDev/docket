import { describe, expect, it } from 'vitest'
import {
  bundleOf,
  INSTALL_HOLD_MIN,
  INTERVAL_S,
  Keeper,
  keeperOn,
  keeperPaths,
  keepScript,
  keepsByDefault,
  launchAgentPlist,
  macSeam,
  KEEP_CS,
  keeperTaskName,
  keeperTaskXml,
  markerAfterQuit,
  productOf,
  seamFor,
  settledSeam,
  WIN_INSTALL_HOLD_MIN,
  winKeeperPaths,
  winSeam
} from './keeper'

/** A file system in memory, and every launchctl call it saw. */
function fakes(files: Record<string, string> = {}) {
  const calls: string[][] = []
  const fs = {
    exists: (path: string) => path in files,
    read: (path: string) => files[path] ?? null,
    write: (path: string, text: string) => void (files[path] = text),
    remove: (path: string) => void delete files[path]
  }
  const run = (command: string, args: string[]) => {
    calls.push([command, ...args])
    // csc leaves the program it was asked for
    const out = args.find((arg) => arg.startsWith('/out:'))
    if (out) files[out.slice(5)] = 'MZ'
  }
  return { files, calls, fs, run }
}

const USER_DATA = '/Users/me/Library/Application Support/Docket'
const BUNDLE = '/Applications/Docket.app'
const PLIST = '/Users/me/Library/LaunchAgents/dev.landon.tempcode.keeper.plist'
const paths = keeperPaths(USER_DATA)

describe('the setting', () => {
  it('is on by default only for one of his own computers joined by setup link', () => {
    expect(keepsByDefault('own')).toBe(true)
    expect(keepsByDefault('given')).toBe(false)
    expect(keepsByDefault('managed')).toBe(false)
    expect(keepsByDefault(null)).toBe(false)
  })

  it('takes what he set over the default', () => {
    expect(keeperOn(null, 'own')).toBe(true)
    expect(keeperOn('0', 'own')).toBe(false)
    expect(keeperOn('1', null)).toBe(true)
    expect(keeperOn(null, null)).toBe(false)
  })
})

describe('the marker', () => {
  it('is cleared by his own quit and kept by every other way out', () => {
    expect(markerAfterQuit('quit')).toBe('clear')
    expect(markerAfterQuit('shutdown')).toBe('keep')
    expect(markerAfterQuit('install')).toBe('keep')
    expect(markerAfterQuit('relaunch')).toBe('keep')
  })
})

describe('the script and the agent', () => {
  it('finds the bundle around a packaged executable', () => {
    expect(bundleOf('/Applications/Docket.app/Contents/MacOS/Docket')).toBe(BUNDLE)
    expect(bundleOf('/tmp/x/Docket Test.app/Contents/MacOS/Docket Test')).toBe('/tmp/x/Docket Test.app')
    expect(bundleOf('/usr/bin/electron')).toBeNull()
    expect(bundleOf('/Applications/Docket.app/Contents/Frameworks/Helper')).toBeNull()
  })

  it('stands down for a running Docket and a fresh install, and opens at a login or while the marker stands', () => {
    const script = keepScript(paths, BUNDLE)
    const order = ['loginwindow', 'SingletonLock', '"$app"/*) exit 0', `-mmin -${INSTALL_HOLD_MIN}`, 'exec /usr/bin/open -g "$app"']
    const at = order.map((part) => script.indexOf(part))
    expect(at.every((index) => index >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(script).toContain(`if [ "$login" = 1 ] || [ -f "$dir/running" ]`)
    expect(script).toContain(`app='${BUNDLE}'`)
  })

  it('quotes a path with a single quote for the shell', () => {
    const script = keepScript(keeperPaths("/Users/o'neil/Docket"), BUNDLE)
    expect(script).toContain(`dir='/Users/o'\\''neil/Docket/keeper'`)
  })

  it('runs the script at load and every interval, in the background, named for the app', () => {
    const plist = launchAgentPlist('a&b.keeper', paths.script, 'a&b')
    expect(plist).toContain('<string>a&amp;b.keeper</string>')
    expect(plist).toContain(`<string>${paths.script}</string>`)
    expect(plist).toContain('<key>RunAtLoad</key>\n  <true/>')
    expect(plist).toContain(`<integer>${INTERVAL_S}</integer>`)
    expect(plist).toContain('<string>Background</string>')
    expect(plist).toMatch(/<key>AssociatedBundleIdentifiers<\/key>\n {2}<string>a&amp;b<\/string>/)
    expect(plist).not.toContain('KeepAlive')
  })
})

describe('the macOS seam', () => {
  const seam = (f: ReturnType<typeof fakes>) => macSeam({ paths, bundle: BUNDLE, bundleId: 'dev.landon.tempcode', uid: 501, home: '/Users/me', fs: f.fs, run: f.run })

  it('writes the script and the agent, then loads it in this login', () => {
    const f = fakes()
    seam(f).install()
    expect(f.files[paths.script]).toBe(keepScript(paths, BUNDLE))
    expect(f.files[PLIST]).toContain('<string>dev.landon.tempcode.keeper</string>')
    expect(f.calls).toEqual([
      ['/bin/launchctl', 'bootout', 'gui/501/dev.landon.tempcode.keeper'],
      ['/bin/launchctl', 'bootstrap', 'gui/501', PLIST]
    ])
  })

  it('leaves an unchanged agent alone', () => {
    const f = fakes()
    seam(f).install()
    f.calls.length = 0
    seam(f).install()
    expect(f.calls).toEqual([])
  })

  it('unloads and deletes on off, and runs nothing when it was never on', () => {
    const f = fakes()
    seam(f).remove()
    expect(f.calls).toEqual([])
    seam(f).install()
    f.calls.length = 0
    seam(f).remove()
    expect(f.calls).toEqual([['/bin/launchctl', 'bootout', 'gui/501/dev.landon.tempcode.keeper']])
    expect(f.files).toEqual({})
  })
})

describe('the seam per platform', () => {
  const base = { packaged: true, headless: false, userData: USER_DATA, execPath: `${BUNDLE}/Contents/MacOS/Docket`, bundleIdOf: () => 'dev.landon.tempcode', uid: 501, home: '/Users/me' }

  it('offers the packaged Mac app', () => {
    expect(seamFor({ ...base, platform: 'darwin' })).not.toBeNull()
    expect(seamFor({ ...base, platform: 'darwin', packaged: false })).toBeNull()
    expect(seamFor({ ...base, platform: 'darwin', headless: true })).toBeNull()
    expect(seamFor({ ...base, platform: 'darwin', execPath: '/usr/local/bin/electron' })).toBeNull()
    expect(seamFor({ ...base, platform: 'darwin', bundleIdOf: () => null })).toBeNull()
    expect(seamFor({ ...base, platform: 'linux' })).toBeNull()
  })

  it('offers the packaged app on Windows, never a dev build, and only with a login item and a user to run as', () => {
    const win = { ...base, platform: 'win32' as const, execPath: WIN_EXE, loginItem: () => {}, env: { USERNAME: 'me', USERDOMAIN: 'PC' } }
    expect(seamFor(win)).not.toBeNull()
    expect(seamFor({ ...win, packaged: false })).toBeNull()
    expect(seamFor({ ...win, headless: true })).toBeNull()
    expect(seamFor({ ...win, loginItem: undefined })).toBeNull()
    expect(seamFor({ ...win, env: {} })).toBeNull()
  })
})

const WIN_USER_DATA = 'C:\\Users\\me\\AppData\\Local\\Docket'
const WIN_EXE = 'C:\\Users\\me\\AppData\\Local\\Programs\\Docket\\Docket.exe'
const winPaths = { ...keeperPaths(WIN_USER_DATA), dir: `${WIN_USER_DATA}\\keeper`, marker: `${WIN_USER_DATA}\\keeper\\running`, installing: `${WIN_USER_DATA}\\keeper\\installing` }
const win = winKeeperPaths(winPaths)
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'

describe('the Windows keeper', () => {
  const seam = (f: ReturnType<typeof fakes>, logins: boolean[] = []) =>
    winSeam({ paths: winPaths, exe: WIN_EXE, user: 'PC\\me', loginItem: (on) => void logins.push(on), csc: CSC, fs: f.fs, run: f.run })

  it("is named after the executable's product, so a test copy never touches the installed app's", () => {
    expect(productOf(WIN_EXE)).toBe('Docket')
    expect(productOf('C:\\x\\DocketE2E.EXE')).toBe('DocketE2E')
    expect(keeperTaskName('Docket')).toBe('Docket keeper')
  })

  it('stands down for a running Docket of this executable and a fresh install, and starts it while the marker stands', () => {
    const lines = KEEP_CS.split('\n').map((line) => line.trim())
    const at = (text: string) => lines.findIndex((line) => line.includes(text))
    expect(at('GetProcessesByName')).toBeGreaterThan(-1)
    expect(at('"installing"')).toBeGreaterThan(at('GetProcessesByName'))
    expect(at('"running"')).toBeGreaterThan(at('"installing"'))
    expect(at('Process.Start(start)')).toBeGreaterThan(at('"running"'))
    expect(KEEP_CS).toContain('StringComparison.OrdinalIgnoreCase')
  })

  it('runs the helper every minute as this user while he is logged on, one at a time, on battery too', () => {
    const task = keeperTaskXml({ helper: win.helper, exe: WIN_EXE, dir: winPaths.dir, user: 'PC\\me' })
    expect(task).toContain('<Interval>PT1M</Interval>')
    expect(task).toContain('<UserId>PC\\me</UserId>')
    expect(task).toContain('<LogonType>InteractiveToken</LogonType>')
    expect(task).toContain('<RunLevel>LeastPrivilege</RunLevel>')
    expect(task).toContain('<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>')
    expect(task).toContain('<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>')
    expect(task).toContain(`<Command>${win.helper}</Command>`)
    expect(task).toContain(`<Arguments>"${WIN_EXE}" "${winPaths.dir}" ${WIN_INSTALL_HOLD_MIN}</Arguments>`)
    expect(WIN_INSTALL_HOLD_MIN).toBeGreaterThan(INSTALL_HOLD_MIN)
  })

  it('turns the login item on, compiles the helper with no window and registers the task as this user', () => {
    const f = fakes()
    const logins: boolean[] = []
    seam(f, logins).install()
    expect(logins).toEqual([true])
    expect(f.files[win.source]).toBe(KEEP_CS)
    expect(f.calls).toEqual([
      [CSC, '/nologo', '/optimize', '/target:winexe', `/out:${win.helper}`, win.source],
      ['schtasks.exe', '/Create', '/TN', 'Docket keeper', '/XML', win.task, '/F']
    ])
    expect(f.files[win.task]).toContain('<Task ')
  })

  it('compiles and registers nothing again while both are unchanged', () => {
    const f = fakes()
    seam(f).install()
    f.calls.length = 0
    const logins: boolean[] = []
    seam(f, logins).install()
    expect(f.calls).toEqual([])
    expect(logins).toEqual([true])
  })

  it('compiles again when the helper is gone, and registers again when the app moved', () => {
    const f = fakes()
    seam(f).install()
    delete f.files[win.helper]
    f.files[win.task] = 'an older task'
    f.calls.length = 0
    seam(f).install()
    expect(f.calls.map((call) => call[0])).toEqual([CSC, 'schtasks.exe'])
  })

  it('throws when the task cannot be registered, so the switch refuses', () => {
    const f = fakes()
    const failing = winSeam({
      paths: winPaths,
      exe: WIN_EXE,
      user: 'PC\\me',
      loginItem: () => {},
      csc: CSC,
      fs: f.fs,
      run: (command, args) => {
        if (command === 'schtasks.exe') throw new Error('Access is denied.')
        f.run(command, args)
      }
    })
    expect(() => failing.install()).toThrow(/denied/)
  })

  it('takes the login item, the task and its files away when off, and runs nothing when it was never on', () => {
    const f = fakes()
    seam(f).install()
    f.calls.length = 0
    const logins: boolean[] = []
    seam(f, logins).remove()
    expect(logins).toEqual([false])
    expect(f.calls).toEqual([['schtasks.exe', '/Delete', '/TN', 'Docket keeper', '/F']])
    expect(f.files).toEqual({})
    f.calls.length = 0
    seam(f).remove()
    expect(f.calls).toEqual([])
  })
})

describe('the keeper', () => {
  const installed = (f: ReturnType<typeof fakes>) => ({ install: () => f.run('install', []), remove: () => f.run('remove', []) })

  it('sets the marker when on and clears an install hold', () => {
    const f = fakes({ [paths.installing]: 'x' })
    const keeper = new Keeper(installed(f), USER_DATA, f.fs)
    expect(keeper.apply(true)).toEqual({ offered: true, on: true })
    expect(f.files[paths.marker]).toBeDefined()
    expect(f.files[paths.installing]).toBeUndefined()
    expect(f.calls).toEqual([['install']])
  })

  it('takes the marker and the agent away when off', () => {
    const f = fakes({ [paths.marker]: 'x' })
    expect(new Keeper(installed(f), USER_DATA, f.fs).apply(false)).toEqual({ offered: true, on: false })
    expect(f.files[paths.marker]).toBeUndefined()
    expect(f.calls).toEqual([['remove']])
  })

  it('offers nothing with no seam', () => {
    const f = fakes()
    expect(new Keeper(null, USER_DATA, f.fs).apply(true)).toEqual({ offered: false, on: false })
    expect(f.files).toEqual({})
  })

  it('clears the marker on his quit', () => {
    const f = fakes()
    const keeper = new Keeper(installed(f), USER_DATA, f.fs)
    keeper.apply(true)
    keeper.quitting({ installs: false })
    expect(f.files[paths.marker]).toBeUndefined()
    expect(f.files[paths.installing]).toBeUndefined()
  })

  it('keeps the marker on a shutdown and a restart into code', () => {
    for (const reason of ['shutdown', 'relaunch'] as const) {
      const f = fakes()
      const keeper = new Keeper(installed(f), USER_DATA, f.fs)
      keeper.apply(true)
      keeper.leaving(reason)
      keeper.quitting({ installs: false })
      expect(f.files[paths.marker]).toBeDefined()
      expect(f.files[paths.installing]).toBeUndefined()
    }
  })

  it('keeps the marker and holds for ShipIt on an install, whatever comes after', () => {
    const f = fakes()
    const keeper = new Keeper(installed(f), USER_DATA, f.fs)
    keeper.apply(true)
    keeper.leaving('install')
    keeper.leaving('shutdown')
    keeper.quitting({ installs: true })
    expect(f.files[paths.marker]).toBeDefined()
    expect(f.files[paths.installing]).toBeDefined()
  })

  it('holds for ShipIt when his own quit installs a ready release, and still clears the marker', () => {
    const f = fakes()
    const keeper = new Keeper(installed(f), USER_DATA, f.fs)
    keeper.apply(true)
    keeper.quitting({ installs: true })
    expect(f.files[paths.marker]).toBeUndefined()
    expect(f.files[paths.installing]).toBeDefined()
  })

  it('writes nothing at a quit while off', () => {
    const f = fakes()
    const keeper = new Keeper(installed(f), USER_DATA, f.fs)
    keeper.apply(false)
    keeper.quitting({ installs: true })
    expect(f.files).toEqual({})
  })
})

describe('the keeper at launch', () => {
  it("carries out the start's setting once the launch has settled, and his press at once", () => {
    const calls: string[] = []
    const inner = { install: () => void calls.push('install'), remove: () => void calls.push('remove') }
    const waiting: (() => void)[] = []
    const seam = settledSeam(inner, (fn) => void waiting.push(fn))
    seam.install()
    expect(calls).toEqual([])
    waiting.shift()!()
    expect(calls).toEqual(['install'])
    // His press before the start's ran: his wins, and the start's is dropped.
    const pressed = settledSeam(inner, (fn) => void waiting.push(fn))
    calls.length = 0
    pressed.install()
    pressed.remove()
    waiting.shift()!()
    expect(calls).toEqual(['remove'])
  })
})
