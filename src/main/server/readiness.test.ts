import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Ran } from '@shared/readiness'
import { KEEP_MS, ReadinessReader, type Runner } from './readiness'

/** `host.readiness` on a Mac whose commands are faked: every check in the platform's order, nothing under sudo. */
const homes: string[] = []
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

const ANSWERS: Record<string, Ran> = {
  '/usr/bin/pmset -g': { ok: true, out: ' sleep 0\n' },
  '/usr/sbin/sysadminctl -screenLock status': { ok: true, out: 'screenLock is off' },
  '/usr/bin/fdesetup status': { ok: true, out: 'FileVault is Off.' },
  '/usr/bin/defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser': { ok: true, out: 'landon\n' },
  '/usr/sbin/system_profiler SPDisplaysDataType -json': { ok: true, out: JSON.stringify({ SPDisplaysDataType: [{}] }) },
  '/usr/bin/xcode-select -p': { ok: true, out: '/Library/Developer/CommandLineTools' },
  'brew --version': { ok: false, out: '', missing: true },
  'bun --version': { ok: true, out: '1.3.4' },
  'node --version': { ok: true, out: 'v24.11.1' },
  'git --version': { ok: true, out: 'git version 2.50.1' },
  'gh --version': { ok: false, out: '', missing: true },
  'gh auth status --hostname github.com': { ok: false, out: '', missing: true },
  '/bin/launchctl print gui/501/dev.landon.tempcode.backup': { ok: true, out: '' },
  '/usr/bin/security find-generic-password -s tempcode-restic': { ok: false, out: 'could not be found' }
}

function fake(): { run: Runner; calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    run: async (file, args) => {
      const line = [file, ...args].join(' ')
      calls.push(line)
      return ANSWERS[line] ?? { ok: false, out: `no answer for ${line}` }
    }
  }
}

function home(withBackup: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), 'readiness-'))
  homes.push(dir)
  if (withBackup) {
    mkdirSync(join(dir, 'Library/LaunchAgents'), { recursive: true })
    writeFileSync(join(dir, 'Library/LaunchAgents/dev.landon.tempcode.backup.plist'), '<plist/>')
  }
  return dir
}

describe('ReadinessReader', () => {
  it("reads a Mac's rows in its order, with no Xcode's rows past its own and no gh sign-in without gh", async () => {
    const { run, calls } = fake()
    let now = 1_000
    const reader = new ReadinessReader({
      platform: 'darwin',
      run,
      home: home(true),
      uid: 501,
      now: () => now,
      keeper: () => ({ offered: true, on: false }),
      grants: async () => ({ accessibility: true, screenRecording: false }),
      checkouts: async () => ({ projects: [{ projectLinkId: 'pl_1' }], linked: 3 })
    })
    const read = await reader.read()
    expect(read.platform).toBe('darwin')
    expect(read.rows.map((r) => [r.check, r.state])).toEqual([
      ['keeper', 'needs'],
      ['sleep', 'ready'],
      ['screenLock', 'ready'],
      ['autoLogin', 'ready'],
      ['fileVault', 'none'],
      ['display', 'needs'],
      ['accessibility', 'ready'],
      ['screenRecording', 'needs'],
      ['xcode', 'none'],
      ['bun', 'ready'],
      ['node', 'ready'],
      ['git', 'ready'],
      ['gh', 'needs'],
      ['checkouts', 'needs'],
      ['backup', 'needs']
    ])
    expect(calls.some((c) => c.startsWith('sudo') || c.includes('xcodebuild'))).toBe(false)
    // Asked again at once: the same answer, nothing run twice; past the keep, read again.
    const ran = calls.length
    await reader.read()
    expect(calls.length).toBe(ran)
    now += KEEP_MS
    await reader.read()
    expect(calls.length).toBe(ran * 2)
  })

  it('reads again at once after a fix and tells the setup checklist to fold now', async () => {
    const { run, calls } = fake()
    let folds = 0
    const reader = new ReadinessReader({ platform: 'linux', run, home: home(false), now: () => 1_000, checkouts: async () => null, onForget: () => folds++ })
    await reader.read()
    const ran = calls.length
    reader.forget()
    expect(folds).toBe(1)
    await reader.read()
    expect(calls.length).toBe(ran * 2)
  })

  it('reads the shared tools alone on a platform that names no checks, and skips a backup with no job', async () => {
    const { run, calls } = fake()
    const read = await new ReadinessReader({ platform: 'linux', run, home: home(false), checkouts: async () => null }).read()
    expect(read.rows.map((r) => r.check)).toEqual(['bun', 'node', 'git', 'gh'])
    expect(calls.sort()).toEqual(['brew --version', 'bun --version', 'gh --version', 'gh auth status --hostname github.com', 'git --version', 'node --version'])
    const gh = read.rows.find((r) => r.check === 'gh')
    expect(gh?.line).toBe('Not installed. Asks for an admin password there: sudo apt-get install -y gh')
    expect(gh?.fix).toBeUndefined()
  })

  it.each([true, false])("reads a Windows PC's rows with winget available = %s", async (winget) => {
    const answers: Record<string, Ran> = {
      'winget --version': winget ? { ok: true, out: 'v1.10.0' } : { ok: false, out: '', missing: true },
      'powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE': { ok: true, out: 'Current AC Power Setting Index: 0x00000000\n' },
      'powershell -NoProfile -NonInteractive -Command Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::AllScreens.Count': { ok: true, out: '1\r\n' },
      'C:\\Docket\\claude.exe --version': { ok: true, out: '2.1.4 (Claude Code)' },
      'git --version': { ok: true, out: 'git version 2.47.1.windows.1' },
      'gh --version': { ok: false, out: '', missing: true },
      'gh auth status --hostname github.com': { ok: false, out: '', missing: true },
      'node --version': { ok: true, out: 'v24.11.1' },
      'bun --version': { ok: false, out: '', missing: true }
    }
    const calls: string[] = []
    const run: Runner = async (file, args) => {
      const line = [file, ...args].join(' ')
      calls.push(line)
      return answers[line] ?? { ok: false, out: `no answer for ${line}` }
    }
    const read = await new ReadinessReader({
      platform: 'win32',
      run,
      keeper: () => ({ offered: true, on: true }),
      computer: () => null,
      gitBash: () => null,
      claudeExe: () => 'C:\\Docket\\claude.exe',
      checkouts: async () => null
    }).read()
    expect(read.rows.map((r) => [r.check, r.state])).toEqual([
      ['keeper', 'ready'],
      ['sleep', 'ready'],
      ['display', 'ready'],
      ['computer', 'ready'],
      ['gitBash', 'needs'],
      ['claude', 'ready'],
      ['git', 'ready'],
      ['gh', 'needs'],
      ['node', 'ready'],
      ['bun', 'needs']
    ])
    expect(calls.filter((c) => c === 'winget --version')).toHaveLength(1)
    const bun = read.rows.find((r) => r.check === 'bun')
    if (winget) {
      expect(bun?.line).toBe('Not installed')
      expect(bun?.fix).toEqual({ method: 'host.tools.install', params: { tool: 'bun' }, label: 'Install' })
    } else {
      expect(bun?.line).toBe('Not installed. Needs winget (App Installer, from the Microsoft Store), then: winget install --id Oven-sh.Bun -e')
      expect(bun?.fix).toBeUndefined()
    }
    expect(calls.some((c) => c.startsWith('/usr/'))).toBe(false)
  })

  it("reads the box's own rows, then its Windows VM's as a group under it", async () => {
    const answers: Record<string, Ran> = {
      'systemctl show temp-code.service -p ActiveState -p Restart': { ok: true, out: 'ActiveState=active\nRestart=always\n' },
      'systemctl is-active cloudflared': { ok: true, out: 'active\n' },
      'systemctl show box-backup.service -p Result': { ok: true, out: 'Result=success\n' },
      'git --version': { ok: true, out: 'git version 2.43.0' },
      'gh --version': { ok: true, out: 'gh version 2.63.0' },
      'gh auth status --hostname github.com': { ok: true, out: 'Logged in to github.com account LandonDev' },
      'git config --global --get-all credential.https://github.com.helper': { ok: true, out: '!/usr/bin/gh auth git-credential' },
      'node --version': { ok: true, out: 'v24.11.1' },
      'bun --version': { ok: true, out: '1.3.4' }
    }
    const run: Runner = async (file, args) => answers[[file, ...args].join(' ')] ?? { ok: false, out: 'no answer' }
    const G = 1024 ** 3
    const now = 100 * 86_400_000
    const read = await new ReadinessReader({
      platform: 'box',
      run,
      now: () => now,
      unit: async () => 'temp-code.service',
      space: async () => ({ free: 500 * G, total: 1000 * G }),
      limits: async () => ({ name: 'agents.slice', memory: { used: 70 * G, max: 80 * G }, pids: { used: 900, max: 16000 } }),
      backupNewest: () => now - 6 * 3_600_000,
      deploy: () => ({ installed: true, unbound: null }),
      vm: async () => ({ state: { state: 'asleep', step: null, error: null, cannot: null, blocked: null, sleepAfter: '30m', since: 0 }, door: null, helper: null, points: [now - 86_400_000] }),
      checkouts: async () => ({ projects: [], linked: 2 })
    }).read()
    expect(read.platform).toBe('box')
    expect(read.rows.map((r) => [r.check, r.state])).toEqual([
      ['service', 'ready'],
      ['tunnel', 'ready'],
      ['disk', 'ready'],
      ['limits', 'needs'],
      ['backup', 'ready'],
      ['deploy', 'ready'],
      ['git', 'ready'],
      ['gh', 'ready'],
      ['ghAuth', 'ready'],
      ['node', 'ready'],
      ['bun', 'ready'],
      ['checkouts', 'ready'],
      ['vm', 'ready'],
      ['vmPoints', 'ready']
    ])
    expect(read.rows.find((r) => r.check === 'backup')?.line).toBe('Newest 6 hours ago')
  })

  it('reads a worker as a server: its service, disk and limits, and nothing of a tunnel, a backup or a VM', async () => {
    const base = fake().run
    const run: Runner = async (file, args, ...rest) => (file === 'gh' && args[0] === 'auth' ? { ok: true, out: 'Logged in' } : base(file, args, ...rest))
    const G = 1024 ** 3
    const read = await new ReadinessReader({
      platform: 'worker',
      run,
      unit: async () => 'temp-code.service',
      space: async () => ({ free: 500 * G, total: 1000 * G }),
      limits: async () => ({ name: 'agents.slice', memory: { used: 7 * G, max: 180 * G }, pids: { used: 900, max: 16000 } }),
      deploy: () => ({ installed: true, unbound: null }),
      checkouts: async () => ({ projects: [], linked: 2 })
    }).read()
    expect(read.rows.map((r) => r.check)).toEqual(['service', 'disk', 'limits', 'deploy', 'git', 'gh', 'ghAuth', 'node', 'bun', 'checkouts'])
  })

  it("puts a managed computer's administrator first and makes its fixes words", async () => {
    const { run } = fake()
    const read = await new ReadinessReader({
      platform: 'linux',
      run,
      managed: () => ({ by: 'Purdue', sector: 'purdue' }),
      checkouts: async () => ({ projects: [{ projectLinkId: 'pl_1' }], linked: 1 })
    }).read()
    expect(read.rows[0]).toMatchObject({ check: 'managed', title: 'Managed by Purdue' })
    expect(read.rows.find((r) => r.check === 'checkouts')).toMatchObject({ state: 'needs', line: expect.stringMatching(/on that computer$/) })
    expect(read.rows.some((r) => r.fix)).toBe(false)
  })
})
