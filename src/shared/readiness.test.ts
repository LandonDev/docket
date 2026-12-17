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
  ageWords,
  boxBackupRow,
  claudeRow,
  computerRow,
  deployRow,
  diskRow,
  gitBashRow,
  limitsRow,
  managedRows,
  serviceRow,
  tunnelRow,
  vmRows,
  winDisplayRow,
  winSleepRow,
  type Ran,
  type ReadyRow,
  type VmFacts
} from './readiness'
import type { WinvmState } from './contract-work-winvm'

/** Ready for work (shared/readiness.ts): each row judged from a command's output, as macOS prints it. */
const ok = (out: string): Ran => ({ ok: true, out })
const failed = (out = ''): Ran => ({ ok: false, out })

describe('readiness rows', () => {
  it('names the checks a platform reads, and the shared tools where it names none', () => {
    expect(readyChecks('darwin')[0]).toBe('keeper')
    expect(readyChecks('darwin')).toContain('screenRecording')
    expect(readyChecks('linux')).toEqual(['bun', 'node', 'git', 'gh', 'ghAuth', 'checkouts'])
    expect(Object.keys(READY_CHECKS)).toEqual(['darwin', 'win32', 'box'])
    expect(readyChecks('win32')).toEqual(['keeper', 'sleep', 'display', 'computer', 'gitBash', 'claude', 'git', 'gh', 'ghAuth', 'node', 'bun', 'checkouts'])
    // The box's own rows, then the Windows VM's as a group under it.
    expect(readyChecks('box').slice(-4)).toEqual(['vm', 'vmDoor', 'vmHelper', 'vmPoints'])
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
    expect(toolRow('bun', { ok: false, out: '', missing: true })).toMatchObject({ state: 'needs', line: 'Not installed', fix: { method: 'host.tools.install', params: { tool: 'bun' }, label: 'Install' } })
    for (const cmd of ['gh', '/opt/homebrew/bin/gh', "'C:\\Program Files\\GitHub CLI\\gh.exe'"]) {
      expect(ghAuthRow(ok('signed in'), ok(`\n!${cmd} auth git-credential\n`)).state).toBe('ready')
    }
    expect(ghAuthRow(ok('signed in'), ok('!/usr/bin/gh auth git-credential\n\n')).state).toBe('needs')
    expect(ghAuthRow(ok('signed in'), ok('osxkeychain'))).toMatchObject({
      state: 'needs', line: 'Signed in, but git cannot use it yet', fix: { method: 'host.gh.login', label: 'Set up git' }
    })
    expect(ghAuthRow(ok('github.com\n  ✓ Logged in to github.com account LandonDev (keyring)\n'), ok('!/usr/bin/gh auth git-credential')).line).toBe('Signed in as LandonDev')
    expect(ghAuthRow(failed('You are not logged into any GitHub hosts.'))).toMatchObject({ state: 'needs', fix: { method: 'host.gh.login', label: 'Sign in' } })
  })

  it('checkouts: Clone all with the projects to clone; none when no link can tell', () => {
    const project = { projectLinkId: 'pl_1', workspaceLinkId: 'wl_1', name: 'docket' }
    expect(checkoutsRow(null, 0)).toBeNull()
    expect(checkoutsRow({ projects: [] }, 0)).toBeNull()
    expect(checkoutsRow({ projects: [] }, 4)).toMatchObject({ state: 'ready', line: 'All 4 linked projects' })
    expect(checkoutsRow({ projects: [project] }, 4)).toMatchObject({
      state: 'needs',
      line: '1 linked project to clone',
      fix: { method: 'project.cloneAll', params: { projects: [project] }, label: 'Clone all' }
    })
  })

  it('checkouts: says which it cannot clone and why, clones the rest, and holds nothing open for those alone', () => {
    const project = { projectLinkId: 'pl_1', workspaceLinkId: 'wl_1', name: 'docket' }
    const cannot = [
      { name: 'SeeTheReaction', why: 'no-repo' as const },
      { name: 'SchedUni', why: 'no-repo' as const },
      { name: 'UnifyLeagues-v2', why: 'no-repo' as const },
      { name: 'CosmicClient', why: 'not-git' as const }
    ]
    expect(checkoutsRow({ projects: [], cannot }, 31)).toEqual({
      check: 'checkouts',
      title: 'Checkouts',
      state: 'none',
      word: "Can't clone",
      line: '4 left, none can be cloned from here: copy them by hand. No GitHub repo on record: SeeTheReaction, SchedUni, UnifyLeagues-v2. Not a git project: CosmicClient'
    })
    expect(checkoutsRow({ projects: [project], cannot: cannot.slice(3) }, 31)).toMatchObject({
      state: 'needs',
      line: '2 left, 1 to clone, 1 to copy by hand. Not a git project: CosmicClient',
      fix: { method: 'project.cloneAll', params: { projects: [project] }, label: 'Clone 1 project' }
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

describe('Windows rows', () => {
  it('sleep: the plugged-in index in seconds, 0 never', () => {
    const out = (hex: string) => ok(`    Current AC Power Setting Index: 0x${hex}\n    Current DC Power Setting Index: 0x00000384\n`)
    expect(winSleepRow(out('00000000'))).toMatchObject({ state: 'ready', line: 'Never sleeps' })
    expect(winSleepRow(out('00000708'))).toMatchObject({ state: 'needs', line: 'Sleeps after 30 minutes: Settings › System › Power' })
    expect(winSleepRow(failed()).state).toBe('unknown')
  })

  it('display: the screens PowerShell counts', () => {
    expect(winDisplayRow(ok('2\r\n'))).toMatchObject({ state: 'ready', line: '2 displays' })
    expect(winDisplayRow(ok('0'))).toMatchObject({ state: 'needs' })
    expect(winDisplayRow(ok('Add-Type : failed')).state).toBe('unknown')
  })

  it('computer use, Git Bash and the staged claude.exe', () => {
    expect(computerRow(null).state).toBe('ready')
    expect(computerRow('turned off')).toMatchObject({ state: 'none', word: 'Off' })
    expect(computerRow('tc-computer is not built').line).toMatch(/install Docket again/)
    expect(computerRow('this host runs without a screen')).toMatchObject({ state: 'unknown', line: 'this host runs without a screen' })
    expect(gitBashRow('C:\\Program Files\\Git\\bin\\bash.exe')).toMatchObject({ state: 'ready' })
    expect(gitBashRow(null)).toMatchObject({ state: 'needs', line: expect.stringMatching(/winget install Git.Git/) })
    expect(claudeRow(ok('2.1.4 (Claude Code)\n'))).toMatchObject({ state: 'ready', line: 'claude.exe 2.1.4' })
    expect(claudeRow(failed('Operation did not complete successfully because the file contains a virus'))).toMatchObject({ state: 'needs', line: expect.stringMatching(/^claude.exe did not start: Operation/) })
    expect(claudeRow(null).line).toMatch(/missing from this install/)
  })

  it("says each platform's way to install a missing tool", () => {
    const missing: Ran = { ok: false, out: '', missing: true }
    const winget = { brew: false, winget: true }
    expect(toolRow('gh', missing, 'win32', winget)).toMatchObject({ line: 'Not installed', fix: { method: 'host.tools.install' } })
    expect(toolRow('node', missing, 'win32', winget)).toMatchObject({ line: 'Not installed. Asks for an admin password there: winget install --id OpenJS.NodeJS.LTS -e' })
    expect(toolRow('node', missing, 'win32', winget).fix).toBeUndefined()
    expect(toolRow('gh', missing).line).toMatch(/^Not installed\. Needs Homebrew/)
    expect(toolRow('gh', missing, 'darwin', { brew: true, winget: false }).fix).toMatchObject({ method: 'host.tools.install', params: { tool: 'gh' } })
    expect(toolRow('gh', missing, 'box')).toMatchObject({ line: 'Not installed' })
    expect(toolRow('gh', missing, 'box').fix).toBeUndefined()
  })
})

describe("the box's rows", () => {
  it('service: its unit, started again when it dies', () => {
    expect(serviceRow('temp-code.service', ok('ActiveState=active\nRestart=always\n'))).toMatchObject({ state: 'ready', line: 'temp-code.service comes back after a crash' })
    expect(serviceRow('temp-code.service', ok('ActiveState=active\nRestart=no\n'))).toMatchObject({ state: 'needs' })
    expect(serviceRow(null, null)).toMatchObject({ state: 'needs', line: 'Not running under systemd, so nothing starts it again' })
  })

  it('tunnel: cloudflared active or not', () => {
    expect(tunnelRow(ok('active\n')).state).toBe('ready')
    expect(tunnelRow(failed('failed\n'))).toMatchObject({ state: 'needs', line: 'cloudflared is failed: windows and the phone cannot reach the box' })
  })

  it('disk: low under a tenth or 20 GB free', () => {
    const G = 1024 ** 3
    expect(diskRow({ free: 400 * G, total: 1000 * G })).toMatchObject({ state: 'ready', line: '400 GB free of 1000 GB' })
    expect(diskRow({ free: 50 * G, total: 1000 * G }).state).toBe('needs')
    expect(diskRow({ free: 15 * G, total: 100 * G }).state).toBe('needs')
    expect(diskRow(null).state).toBe('unknown')
  })

  it('limits: memory and tasks against the slice, near past 85%', () => {
    const G = 1024 ** 3
    expect(limitsRow({ name: 'agents.slice', memory: { used: 40 * G, max: 80 * G }, pids: { used: 2000, max: 16000 } })).toMatchObject({
      state: 'ready',
      line: '40 GB of 80 GB, 2000 of 16000 tasks (agents.slice)'
    })
    expect(limitsRow({ name: 'agents.slice', memory: null, pids: { used: 14000, max: 16000 } })).toMatchObject({ state: 'needs', line: 'Near its limit: 14000 of 16000 tasks (agents.slice)' })
    expect(limitsRow(null)).toMatchObject({ state: 'none', word: 'None' })
  })

  it('backup: the newest manifest, stale past a day and a half, and a failed last run', () => {
    const now = 10 * 86_400_000
    const success = ok('Result=success\n')
    expect(boxBackupRow(now - 5 * 3_600_000, success, now)).toMatchObject({ state: 'ready', line: 'Newest 5 hours ago' })
    expect(boxBackupRow(now - 3 * 86_400_000, success, now)).toMatchObject({ state: 'needs', line: 'Newest 3 days ago: the daily run has not finished since' })
    expect(boxBackupRow(now - 3_600_000, ok('Result=exit-code\n'), now)).toMatchObject({ state: 'needs', line: expect.stringMatching(/failed \(exit-code\)/) })
    expect(boxBackupRow(null, success, now).state).toBe('needs')
  })

  it('deploy: the root trigger installed and holding a deploy to its commit', () => {
    expect(deployRow(true, null).state).toBe('ready')
    expect(deployRow(false, null).line).toMatch(/--from 87 --through 87/)
    expect(deployRow(true, 'the installed box-update (/usr/local/sbin/box-update)').line).toMatch(/--from 85 --through 87/)
  })

  it('says an age in words', () => {
    expect(ageWords(10 * 60_000)).toBe('within the hour')
    expect(ageWords(3_600_000)).toBe('1 hour ago')
    expect(ageWords(30 * 3_600_000)).toBe('yesterday')
    expect(ageWords(4 * 86_400_000)).toBe('4 days ago')
  })
})

describe("the Windows VM's rows", () => {
  const base: WinvmState = { state: 'asleep', step: null, error: null, cannot: null, blocked: null, sleepAfter: '30m', since: 0 }
  const facts = (state: Partial<WinvmState>, more: Partial<VmFacts> = {}): VmFacts => ({ state: { ...base, ...state }, door: null, helper: null, points: [], ...more })
  const checks = (rows: ReadyRow[]) => rows.map((r) => [r.check, r.state])
  const now = 5 * 86_400_000

  it('none where Work is off or the host cannot have it', () => {
    expect(vmRows(null, now)).toEqual([])
    expect(vmRows(facts({ cannot: 'no base image' }), now)).toEqual([])
  })

  it('one row before setup, which is his press in Settings → Work', () => {
    expect(vmRows(facts({ state: 'none' }), now)).toEqual([{ check: 'vm', title: 'Windows VM', state: 'none', word: 'Not set up', line: 'Set it up in Settings → Work' }])
  })

  it('asleep: its state and its restore points, no service or helper row', () => {
    expect(checks(vmRows(facts({}, { points: [now - 2 * 86_400_000, now - 4 * 86_400_000] }), now))).toEqual([
      ['vm', 'ready'],
      ['vmPoints', 'ready']
    ])
    expect(vmRows(facts({}, { points: [now - 2 * 86_400_000] }), now)[1]!.line).toBe('1 kept, newest 2 days ago')
    expect(vmRows(facts({ heldAsleep: true }), now)[0]).toMatchObject({ state: 'none', word: 'Asleep' })
    expect(vmRows(facts({}), now)[1]).toMatchObject({ check: 'vmPoints', state: 'none', word: 'None' })
  })

  it('awake: its service and the Office helper where a call started it', () => {
    expect(checks(vmRows(facts({ state: 'awake' }, { door: true, helper: false, points: [now] }), now))).toEqual([
      ['vm', 'ready'],
      ['vmDoor', 'ready'],
      ['vmHelper', 'needs'],
      ['vmPoints', 'ready']
    ])
    expect(checks(vmRows(facts({ state: 'awake' }, { door: false, points: [now] }), now))).toEqual([
      ['vm', 'ready'],
      ['vmDoor', 'needs'],
      ['vmPoints', 'ready']
    ])
  })

  it('needs him where it cannot wake or the last change failed', () => {
    expect(vmRows(facts({ blocked: "This update left out the Windows VM's helper. Redeploy the box from master." }), now)[0]!.state).toBe('needs')
    expect(vmRows(facts({ error: 'Windows did not hibernate.' }), now)[0]).toMatchObject({ state: 'needs', line: 'Windows did not hibernate: Settings → Work' })
  })
})

describe('a managed computer', () => {
  it('first says who administers it, and makes every fix words', () => {
    const rows: ReadyRow[] = [
      keeperRow({ offered: true, on: false })!,
      checkoutsRow({ projects: [{ projectLinkId: 'pl_1' }] }, 2)!,
      { check: 'sleep', title: 'Sleep', state: 'ready', line: 'Never sleeps' }
    ]
    rows.push(ghAuthRow(ok('signed in'), failed('no helper')))
    const managed = managedRows(rows, { by: 'Purdue', sector: 'purdue' })
    expect(managed[0]).toEqual({ check: 'managed', title: 'Managed by Purdue', state: 'none', word: 'Managed', line: 'Its administrators set its policies, so each fix is made there' })
    expect(managed.some((r) => r.fix)).toBe(false)
    expect(managed[1]!.line).toBe('Does not open at login: turn it on in Settings on that computer')
    expect(managed[2]!.line).toBe('1 linked project to clone: clone them from Settings on that computer')
    expect(managed[3]).toEqual(rows[2])
    expect(managed[4]!.line).toContain('gh auth setup-git --hostname github.com')
  })

  it('leaves every other computer as it is', () => {
    const rows: ReadyRow[] = [keeperRow({ offered: true, on: false })!]
    expect(managedRows(rows, null)).toEqual(rows)
  })
})
