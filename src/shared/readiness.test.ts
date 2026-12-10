import { describe, expect, it } from 'vitest'
import {
  READY_CHECKS,
  autoLoginRow,
  backupRow,
  checkoutsRow,
  displayRow,
  drawnRows,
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
  type Ran
} from './readiness'

/** Ready for work (shared/readiness.ts): each row judged from a command's output, as macOS prints it. */
const ok = (out: string): Ran => ({ ok: true, out })
const failed = (out = ''): Ran => ({ ok: false, out })

describe('readiness rows', () => {
  it('names the checks a platform reads, and the shared tools where it names none', () => {
    expect(readyChecks('darwin')[0]).toBe('keeper')
    expect(readyChecks('darwin')).toContain('screenRecording')
    expect(readyChecks('linux')).toEqual(['bun', 'node', 'git', 'gh', 'ghAuth', 'checkouts'])
    expect(Object.keys(READY_CHECKS)).toEqual(['darwin'])
  })

  it('keeper: drawn elsewhere, its fix the keeper switch; none where it is not offered', () => {
    expect(keeperRow({ offered: false, on: false })).toBeNull()
    expect(keeperRow({ offered: true, on: true })).toMatchObject({ state: 'ready', elsewhere: true })
    expect(keeperRow({ offered: true, on: false })?.fix).toEqual({ method: 'keeper.set', params: { on: true }, label: 'Turn on' })
  })

  it('sleep from pmset -g', () => {
    expect(sleepRow(ok(' standby 1\n sleep                 0\n hibernatemode 0\n'))).toMatchObject({ state: 'ready', line: 'Never sleeps' })
    expect(sleepRow(ok(' sleep                1 (sleep prevented by powerd)\n'))).toMatchObject({ state: 'needs', line: 'Sleeps after 1 minute: System Settings › Energy' })
    expect(sleepRow(failed()).state).toBe('unknown')
  })

  it('screen lock from sysadminctl', () => {
    expect(screenLockRow(ok('2026-12-10 sysadminctl[1:2] screenLock is off\n')).state).toBe('ready')
    expect(screenLockRow(ok('sysadminctl[1:2] screenLock delay is immediate')).line).toBe('Locks at once: System Settings › Lock Screen')
    expect(screenLockRow(ok('sysadminctl[1:2] screenLock delay is 300 seconds')).line).toContain('after 300 seconds')
    expect(screenLockRow(ok('???')).state).toBe('unknown')
  })

  it('FileVault and automatic login: a fact, and login impossible under FileVault', () => {
    expect(fileVaultOn(ok('FileVault is On.\n'))).toBe(true)
    expect(fileVaultOn(ok('FileVault is Off.\n'))).toBe(false)
    expect(fileVaultOn(failed())).toBeNull()
    expect(fileVaultRow(true)).toMatchObject({ state: 'none', word: 'On' })
    expect(fileVaultRow(null).state).toBe('unknown')
    expect(autoLoginRow(ok('landon\n'), false)).toMatchObject({ state: 'ready', line: 'Logs in as landon' })
    expect(autoLoginRow(failed('The domain/default pair of (...) does not exist'), true)).toMatchObject({ state: 'none', word: 'Off' })
    expect(autoLoginRow(failed(), false).state).toBe('needs')
  })

  it('display from system_profiler', () => {
    const json = (n: number) => ok(JSON.stringify({ SPDisplaysDataType: [{ sppci_model: 'Apple M4', ...(n ? { spdisplays_ndrvs: Array.from({ length: n }, () => ({})) } : {}) }] }))
    expect(displayRow(json(2))).toMatchObject({ state: 'ready', line: '2 displays' })
    expect(displayRow(json(0)).state).toBe('needs')
    expect(displayRow(ok('not json')).state).toBe('unknown')
  })

  it('grants from tc-computer, unknown where computer use is not here', () => {
    expect(grantRows({ accessibility: true, screenRecording: false }).map((r) => r.state)).toEqual(['ready', 'needs'])
    expect(grantRows(null).map((r) => r.state)).toEqual(['unknown', 'unknown'])
  })

  it('Xcode: not installed is a fact; an unfinished first launch needs him', () => {
    const app = ok('/Applications/Xcode.app/Contents/Developer\n')
    expect(xcodeRow(ok('/Library/Developer/CommandLineTools\n'), null, null)).toMatchObject({ state: 'none', word: 'Not installed' })
    expect(xcodeRow(app, ok('Xcode 26.1\nBuild version 17B55\n'), ok(''))).toMatchObject({ state: 'ready', line: 'Xcode 26.1' })
    expect(xcodeRow(app, ok('Xcode 26.1'), failed()).state).toBe('needs')
    expect(xcodeRow(app, failed('You have not agreed to the Xcode license agreements'), failed()).state).toBe('needs')
  })

  it('simulators and signing', () => {
    expect(simulatorsRow(ok(JSON.stringify({ runtimes: [{ name: 'iOS 26.1', platform: 'iOS', isAvailable: true }, { name: 'watchOS 12', platform: 'watchOS' }] }))).line).toBe('iOS 26.1')
    expect(simulatorsRow(ok(JSON.stringify({ runtimes: [] }))).state).toBe('needs')
    expect(signingRow(ok('  1) ABC "Developer ID Application: Landon (X)"\n     1 valid identities found\n'))).toMatchObject({ state: 'ready', line: '1 identity' })
    expect(signingRow(ok('     0 valid identities found\n'))).toMatchObject({ state: 'none', word: 'None' })
  })

  it('tools and the GitHub sign-in', () => {
    expect(toolRow('git', ok('git version 2.50.1 (Apple Git-155)'))).toMatchObject({ state: 'ready', line: '2.50.1' })
    expect(toolRow('bun', { ok: false, out: '', missing: true })).toMatchObject({ state: 'needs', line: 'Not installed: first-setup.sh installs it' })
    expect(ghAuthRow(ok('github.com\n  ✓ Logged in to github.com account LandonDev (keyring)\n')).line).toBe('Signed in as LandonDev')
    expect(ghAuthRow(failed('You are not logged into any GitHub hosts.')).state).toBe('needs')
  })

  it('checkouts: Clone all with the projects to clone; none when no link can tell', () => {
    const project = { projectLinkId: 'pl_1', workspaceLinkId: 'wl_1', name: 'docket' }
    expect(checkoutsRow(null, 0)).toBeNull()
    expect(checkoutsRow({ projects: [] }, 0)).toBeNull()
    expect(checkoutsRow({ projects: [] }, 4)).toMatchObject({ state: 'ready', line: 'All 4 linked projects' })
    expect(checkoutsRow({ projects: [project] }, 4)).toMatchObject({
      state: 'needs',
      line: '1 linked project with none here',
      fix: { method: 'project.cloneAll', params: { projects: [project] }, label: 'Clone all' }
    })
  })

  it('backups: the job, its password and launchd', () => {
    expect(backupRow({ plist: false, loaded: false, password: false })).toMatchObject({ state: 'none', word: 'Off' })
    expect(backupRow({ plist: true, loaded: true, password: false }).state).toBe('needs')
    expect(backupRow({ plist: true, loaded: false, password: true }).state).toBe('needs')
    expect(backupRow({ plist: true, loaded: true, password: true }).state).toBe('ready')
  })

  it('a page draws every row but those another section holds', () => {
    const keeper = keeperRow({ offered: true, on: true })!
    expect(drawnRows({ platform: 'darwin', at: 0, rows: [keeper, sleepRow(ok(' sleep 0'))] }).map((r) => r.check)).toEqual(['sleep'])
  })
})
