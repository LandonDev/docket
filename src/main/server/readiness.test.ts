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
  'bun --version': { ok: true, out: '1.3.4' },
  'node --version': { ok: true, out: 'v24.11.1' },
  'git --version': { ok: true, out: 'git version 2.50.1' },
  'gh --version': { ok: false, out: '', missing: true },
  'gh auth status': { ok: false, out: '', missing: true },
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

  it('reads the shared tools alone on a platform that names no checks, and skips a backup with no job', async () => {
    const { run, calls } = fake()
    const read = await new ReadinessReader({ platform: 'linux', run, home: home(false), checkouts: async () => null }).read()
    expect(read.rows.map((r) => r.check)).toEqual(['bun', 'node', 'git', 'gh'])
    expect(calls.every((c) => /^(bun|node|git|gh) /.test(c))).toBe(true)
  })
})
