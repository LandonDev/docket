import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { shortEnvId } from '../../src/shared/hostNames'

/**
 * backup.sh and install-backup.sh on a scratch HOME with a stub restic, security and launchctl (docs/box.md
 * "Backups"): each Mac backs up and forgets under its own label, and starts at a minute drawn from its id. No real
 * repository is reached.
 */
const here = import.meta.dirname
const scratch: string[] = []
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const TOOLS: Record<string, string> = {
  restic: 'echo "restic $*" >> "$STUB_STATE/calls"\n[[ $1 == snapshots ]] && echo "abc123  2026-12-10 03:41  $4"\nexit 0',
  security: 'case "$*" in *tempcode-r2-backups*-w*) echo secret ;; *tempcode-r2-backups*) echo \'    "acct"<blob>="AKID"\' ;; *) echo pass ;; esac',
  launchctl: 'echo "launchctl $*" >> "$STUB_STATE/calls"\n[[ $1 == print ]] && echo "state = not running"\nexit 0'
}

function mac(id: string | null) {
  const home = mkdtempSync(join(tmpdir(), 'backup-'))
  scratch.push(home)
  const data = join(home, 'Library/Application Support/temp-code')
  mkdirSync(data, { recursive: true })
  if (id) writeFileSync(join(data, 'environment.json'), JSON.stringify({ id, hardware: 'f'.repeat(64), model: 'Mac16,5' }))
  const tools = join(home, 'tools')
  const state = join(home, 'state')
  mkdirSync(tools)
  mkdirSync(state)
  for (const [name, body] of Object.entries(TOOLS)) {
    writeFileSync(join(tools, name), `#!/bin/bash\n${body}\n`)
    chmodSync(join(tools, name), 0o755)
  }
  const env = { ...process.env, HOME: home, STUB_STATE: state, BACKUP_TOOLS: tools, PATH: `${tools}:${process.env.PATH}`, TEMP_CODE_DATA: data, TEMP_CODE_BACKUP_REPO: '/tmp/scratch-repo' }
  const run = (script: string) => spawnSync('bash', [join(here, script)], { env, encoding: 'utf8' })
  const calls = (): string[] => readFileSync(join(state, 'calls'), 'utf8').trim().split('\n')
  return { home, run, calls }
}

const ID = 'env_1gP-MhkVVRaMwHbVCysYow'
const OTHER = 'env_Zq9a_bcdefghijklmnopq'

describe('backup.sh', () => {
  it('backs up, forgets and reports under mac-<short id>, the same short id the app computes', () => {
    const m = mac(ID)
    const out = m.run('backup.sh')
    expect(out.status, out.stderr).toBe(0)
    const host = `mac-${shortEnvId(ID)}`
    expect(host).toBe('mac-1gPMhk')
    const restic = m.calls().filter((c) => c.startsWith('restic '))
    expect(restic[0]).toMatch(new RegExp(`^restic backup --host ${host} --tag daily `))
    expect(restic[1]).toBe(`restic forget --host ${host} --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune --quiet`)
    expect(restic.some((c) => c.includes('--host mac '))).toBe(false)
    expect(out.stdout).toContain(`backup start as ${host}`)
  })

  it('two Macs make two labels', () => {
    const a = mac(ID)
    const b = mac(OTHER)
    a.run('backup.sh')
    b.run('backup.sh')
    const label = (calls: string[]) => /--host (\S+)/.exec(calls.find((c) => c.startsWith('restic backup'))!)![1]
    expect(label(a.calls())).not.toBe(label(b.calls()))
    expect(label(b.calls())).toBe(`mac-${shortEnvId(OTHER)}`)
  })

  it('a Mac with no environment id is refused before restic runs, never backed up under a shared label', () => {
    const m = mac(null)
    const out = m.run('backup.sh')
    expect(out.status).toBe(1)
    expect(out.stderr).toContain('no environment id')
    expect(() => m.calls()).toThrow()
  })
})

describe('install-backup.sh', () => {
  it('starts in the 3 o\'clock hour at a minute drawn from the id, the same each install, different for another Mac', () => {
    const minuteOf = (id: string) => {
      const m = mac(id)
      const out = m.run('install-backup.sh')
      expect(out.status, out.stderr).toBe(0)
      const plist = readFileSync(join(m.home, 'Library/LaunchAgents/dev.landon.tempcode.backup.plist'), 'utf8')
      expect(plist).toContain('<key>Hour</key><integer>3</integer>')
      expect(plist).not.toContain('MINUTE')
      expect(plist).toContain(`${m.home}/.local/bin/tempcode-backup`)
      return Number(/<key>Minute<\/key><integer>(\d+)<\/integer>/.exec(plist)![1])
    }
    const a = minuteOf(ID)
    expect(a).toBeGreaterThanOrEqual(0)
    expect(a).toBeLessThan(60)
    expect(minuteOf(ID)).toBe(a)
    expect(minuteOf(OTHER)).not.toBe(a)
  })
})
