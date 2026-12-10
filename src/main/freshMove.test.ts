import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FRESH_MARK, startFreshAtBoot, type FreshDeps } from './freshMove'
import { START_FRESH_MARK } from './startFresh'

let root: string
let support: string
let home: string
let userData: string
let vault: string
const NOW = Date.parse('2026-12-10T18:00:00Z')

const put = (path: string, body = 'x'): void => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, body)
}

function deps(over: Partial<FreshDeps> = {}): FreshDeps & { ran: string[][]; lines: string[] } {
  const ran: string[][] = []
  const lines: string[] = []
  return {
    platform: 'darwin',
    userData,
    ownFolder: true,
    vault,
    home,
    system: true,
    pid: 200,
    now: () => NOW,
    alive: () => false,
    sleep: () => {},
    run: (command, args) => {
      ran.push([command, ...args])
      if (args[0] === 'dump-keychain') return '    "svce"<blob>="Claude Code-credentials"\n    "svce"<blob>="Claude Code-credentials-1a2b3c4d"\n'
      if (args[0] === 'find-generic-password') return args[2] === 'Claude Code-credentials' ? '{"token":"a"}\n' : ''
      return ''
    },
    log: (line) => lines.push(line),
    ran,
    lines,
    ...over
  }
}

const asked = (): void => put(join(userData, FRESH_MARK), JSON.stringify({ v: 1, pid: 100, at: NOW }))

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'fresh-move-'))
  home = join(root, 'home')
  support = join(home, 'Library', 'Application Support')
  userData = join(support, 'Docket')
  vault = join(support, 'aliax')
  put(join(userData, 'environment.json'), '{"id":"env_aaaaaaaaaaaaaaaaaaaaaa"}')
  put(join(userData, 'docket.db'))
  symlinkSync(userData, join(support, 'temp-code'))
  put(join(vault, 'profiles.json'))
  put(join(home, '.claude', '.credentials.json'))
  put(join(home, '.claude', 'settings.json'))
  put(join(home, '.codex', 'auth.json'))
  put(join(home, '.config', 'muse', 'auth.json.keychain-backup-1'))
  put(join(home, 'Library', 'LaunchAgents', 'dev.landon.tempcode.backup.plist'))
  put(join(home, '.docket', 'worktrees', 'w', 'file'))
  put(join(home, 'code', 'repo', 'README.md'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('startFreshAtBoot', () => {
  it('does nothing when the app did not ask', () => {
    const d = deps()
    expect(startFreshAtBoot(d)).toBeNull()
    expect(existsSync(join(userData, 'docket.db'))).toBe(true)
    expect(d.ran).toEqual([])
  })

  it('moves everything copied aside, whole, and keeps folders, checkouts and settings', () => {
    asked()
    const d = deps()
    const out = startFreshAtBoot(d)!
    const aside = join(home, 'Docket-set-aside-2026-12-10')
    expect(out.held).toBeNull()
    expect(out.aside).toBe(aside)
    expect(existsSync(userData)).toBe(false)
    expect(existsSync(vault)).toBe(false)
    expect(readdirSync(join(aside, 'Application Support')).sort()).toEqual(['Docket', 'aliax', 'temp-code'])
    expect(lstatSync(join(aside, 'Application Support', 'temp-code')).isSymbolicLink()).toBe(true)
    expect(existsSync(join(aside, 'Application Support', 'Docket', 'docket.db'))).toBe(true)
    // The ask does not travel with the folder, so putting it back never moves it again.
    expect(existsSync(join(aside, 'Application Support', 'Docket', FRESH_MARK))).toBe(false)
    expect(existsSync(join(aside, 'home', '.claude', '.credentials.json'))).toBe(true)
    expect(existsSync(join(aside, 'home', '.codex', 'auth.json'))).toBe(true)
    expect(existsSync(join(aside, 'home', '.config', 'muse', 'auth.json.keychain-backup-1'))).toBe(true)
    expect(existsSync(join(aside, 'LaunchAgents', 'dev.landon.tempcode.backup.plist'))).toBe(true)
    // What stays.
    expect(existsSync(join(home, '.claude', 'settings.json'))).toBe(true)
    expect(existsSync(join(home, '.docket', 'worktrees', 'w', 'file'))).toBe(true)
    expect(existsSync(join(home, 'code', 'repo', 'README.md'))).toBe(true)
    // The Keychain: the one it could read is written aside, then removed; the other stays and is named.
    expect(readFileSync(join(aside, 'Keychain', '1.json'), 'utf8')).toBe('{"token":"a"}\n')
    expect(d.ran.filter((r) => r[1] === 'delete-generic-password')).toEqual([['/usr/bin/security', 'delete-generic-password', '-s', 'Claude Code-credentials']])
    expect(out.left).toEqual(['Claude Code-credentials-1a2b3c4d'])
    expect(d.ran.some((r) => r[0] === '/bin/launchctl' && r[1] === 'bootout')).toBe(true)
  })

  it('runs no command and touches no network: only renames and the Keychain tool', () => {
    asked()
    const d = deps({ platform: 'win32', system: true })
    startFreshAtBoot(d)
    expect(d.ran).toEqual([])
  })

  it('refuses while Aliax holds the vault, moving nothing', () => {
    asked()
    put(join(vault, 'vault.key.lock'), JSON.stringify({ pid: 300, at: NOW }))
    const out = startFreshAtBoot(deps({ alive: (pid) => pid === 300 }))!
    expect(out.held).toMatch(/Quit Aliax/)
    expect(out.aside).toBeNull()
    expect(existsSync(join(userData, 'docket.db'))).toBe(true)
    expect(existsSync(join(vault, 'profiles.json'))).toBe(true)
    expect(existsSync(join(userData, FRESH_MARK))).toBe(false)
  })

  it('waits for the launch that asked, and gives up with nothing moved', () => {
    asked()
    let slept = 0
    const out = startFreshAtBoot(deps({ alive: (pid) => pid === 100, sleep: (ms) => (slept += ms) }))!
    expect(slept).toBeGreaterThanOrEqual(15_000)
    expect(out.held).toMatch(/did not quit/)
    expect(existsSync(join(userData, 'docket.db'))).toBe(true)
  })

  it('an isolated instance moves its own folder and vault, never the home, the Keychain or a login agent', () => {
    asked()
    const d = deps({ ownFolder: false, home: null, system: false })
    const out = startFreshAtBoot(d)!
    expect(out.held).toBeNull()
    expect(out.aside).toBe(join(support, 'Docket-set-aside-2026-12-10'))
    expect(existsSync(userData)).toBe(false)
    expect(lstatSync(join(support, 'temp-code')).isSymbolicLink()).toBe(true)
    expect(existsSync(join(home, '.claude', '.credentials.json'))).toBe(true)
    expect(existsSync(join(home, 'Library', 'LaunchAgents', 'dev.landon.tempcode.backup.plist'))).toBe(true)
    expect(d.ran).toEqual([])
  })

  it('a borrowed vault is left where it is', () => {
    asked()
    startFreshAtBoot(deps({ vault: null }))
    expect(existsSync(join(vault, 'profiles.json'))).toBe(true)
  })

  it('a second run the same day takes a folder of its own', () => {
    mkdirSync(join(home, 'Docket-set-aside-2026-12-10'))
    asked()
    expect(startFreshAtBoot(deps())!.aside).toBe(join(home, 'Docket-set-aside-2026-12-10-2'))
  })

  it('names the mark the app writes', () => {
    expect(START_FRESH_MARK).toBe(FRESH_MARK)
  })
})
