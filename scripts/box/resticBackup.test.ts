import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

/**
 * restic-backup.sh whole, its root paths moved to a scratch folder, with a stub restic (docs/box.md "Backups"). No real
 * repository, lock or database is reached.
 */
const here = import.meta.dirname
const read = (name: string): string => readFileSync(join(here, name), 'utf8')
const scratch: string[] = []
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const GONE = 'error: /srv/agents/x/123.tmp: lstat /srv/agents/x/123.tmp: no such file or directory'

/** One run in which each restic command named in `codes` ends with that code. */
function backup(codes: Record<string, number>) {
  const root = mkdtempSync(join(tmpdir(), 'restic-backup-'))
  scratch.push(root)
  const tools = join(root, 'tools')
  for (const dir of ['tools', 'etc/restic', 'run/lock', 'usr/local/sbin']) mkdirSync(join(root, dir), { recursive: true })
  const tool = (path: string, body: string): void => {
    writeFileSync(path, `#!/bin/bash\n${body}\n`)
    chmodSync(path, 0o755)
  }
  const ends = Object.entries(codes).map(([name, code]) => `${name}) exit ${code} ;;`).join(' ')
  tool(join(tools, 'restic'), `echo "$*" >> "${root}/calls"\n[[ $1 == backup ]] && echo "${GONE}" >&2\ncase $1 in ${ends} *) exit 0 ;; esac`)
  tool(join(tools, 'flock'), 'exit 0')
  tool(join(root, 'usr/local/sbin/box-sqlite-snapshot'), 'exit 0')
  writeFileSync(join(root, 'etc/restic/password'), 'x')
  writeFileSync(join(root, 'etc/restic/box.env'), `RESTIC_REPOSITORY=${root}/repo\nRESTIC_PASSWORD_FILE=${root}/etc/restic/password\nAWS_ACCESS_KEY_ID=a\nAWS_SECRET_ACCESS_KEY=b\nAWS_DEFAULT_REGION=auto\n`)
  const script = read('restic-backup.sh').replace(/\/(etc\/restic|run\/lock|usr\/local\/sbin|var\/lib\/docket-servers)(?=\/|$)/gm, `${root}/$1`)
  const out = spawnSync('bash', ['-c', script], { env: { ...process.env, PATH: `${tools}:${process.env.PATH}` }, encoding: 'utf8' })
  const calls = existsSync(join(root, 'calls')) ? readFileSync(join(root, 'calls'), 'utf8').trim().split('\n') : []
  return { out, steps: calls.map((c) => c.split(' ')[0]) }
}

describe('restic-backup.sh', () => {
  it('a file gone while restic read is a warning beside its name, and the run goes on to its end', () => {
    const { out, steps } = backup({ backup: 3 })
    expect(out.status, out.stderr).toBe(0)
    expect(steps).toEqual(['backup', 'forget', 'check', 'snapshots'])
    expect(out.stderr).toContain(`${GONE}\nWARNING: the snapshot is saved without the files restic names above`)
    expect(out.stdout).toContain('backup done')
  })

  it('a whole backup says no warning', () => {
    const { out, steps } = backup({})
    expect(out.status, out.stderr).toBe(0)
    expect(steps).toEqual(['backup', 'forget', 'check', 'snapshots'])
    expect(out.stderr).not.toContain('WARNING')
  })

  it.each([1, 2, 10, 11, 12, 130])('exit code %i from the backup fails the run before anything is forgotten', (code) => {
    const { out, steps } = backup({ backup: code })
    expect(out.status).toBe(code)
    expect(steps).toEqual(['backup'])
  })

  it.each([['forget'], ['check']])('a failed %s still fails the run, after a warning too', (step) => {
    expect(backup({ backup: 3, [step]: 1 }).out.status).toBe(1)
    // Exit 3 is a warning for the backup alone.
    expect(backup({ [step]: 3 }).out.status).toBe(3)
  })
})

it('what next dev builds is left out on a new box and on one already set up; the shared scratch folder is not', () => {
  for (const stage of ['70-backups.sh', '75-backup-maintenance.sh']) {
    expect(read(stage)).toContain('**/.next/dev')
    expect(read(stage)).not.toMatch(/\/srv\/agents\/tmp(\s|$)/m)
  }
})
