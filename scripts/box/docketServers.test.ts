import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SERVICE_DIR_ENV, SERVICE_FILE, SERVICE_SOCKET_ENV } from '../../src/shared/servers/service'
import { SERVICE_USER } from '../../src/main/servers/keys/secretStore'

/**
 * The box's Servers service as root sets it up (docs/agents/servers.md "The process"): the updater run for real on
 * releases made here, and what the unit must say for its walls to stand.
 */
const read = (name: string): string => readFileSync(join(import.meta.dirname, name), 'utf8')
const stage = read('86-docket-servers.sh')
const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe.skipIf(process.platform !== 'linux')('docket-servers-update', () => {
  /** Releases as GitHub serves them, each with this service in it, or none. */
  function world(releases: Record<string, string | null>): { lib: string; run(version?: string): { code: number | null; out: string }; dir: string } {
    const dir = mkdtempSync(join(tmpdir(), 'docket-servers-update-'))
    dirs.push(dir)
    for (const [version, code] of Object.entries(releases)) {
      const tree = join(dir, 'tree', version)
      mkdirSync(join(tree, 'out/main'), { recursive: true })
      writeFileSync(join(tree, 'package.json'), '{}')
      if (code !== null) writeFileSync(join(tree, 'out', SERVICE_FILE), code)
      const asset = `temp-code-out-${version}.tar.gz`
      const at = join(dir, 'gh', `v${version}`)
      mkdirSync(at, { recursive: true })
      execFileSync('tar', ['-czf', join(at, asset), '-C', tree, '.'])
      writeFileSync(join(at, `${asset}.sha256`), `${createHash('sha256').update(readFileSync(join(at, asset))).digest('hex')}  ${asset}\n`)
    }
    const lib = join(dir, 'lib')
    return {
      dir,
      lib,
      run: (version) => {
        const r = spawnSync('bash', [join(import.meta.dirname, 'docket-servers-update.sh'), ...(version ? [version] : [])], {
          encoding: 'utf8',
          env: { ...process.env, DOCKET_SERVERS_LIB: lib, BOX_UPDATE_ASSET_BASE: `file://${join(dir, 'gh')}`, DOCKET_SERVERS_MANIFEST: join(dir, 'manifest.json'), DOCKET_SERVERS_NODE: process.execPath }
        })
        return { code: r.status, out: r.stdout + r.stderr }
      }
    }
  }
  const held = (lib: string): string[] => [readFileSync(join(lib, 'serversServiceProcess.js'), 'utf8'), readFileSync(join(lib, 'version'), 'utf8').trim()]

  it('takes the one file of a release, and an unchanged one changes nothing but the number', () => {
    const w = world({ '1.0.600': 'one()', '1.0.601': 'one()', '1.0.602': 'two()' })
    expect(w.run('1.0.600')).toMatchObject({ code: 0, out: expect.stringMatching(/^CHANGED: Servers 1\.0\.600/) })
    expect(held(w.lib)).toEqual(['one()', '1.0.600'])
    expect(w.run('1.0.601').out).toMatch(/^SKIP: Servers 1\.0\.601 has the code of 1\.0\.600/)
    expect(held(w.lib)).toEqual(['one()', '1.0.601'])
    expect(w.run('1.0.602').code).toBe(0)
    expect(held(w.lib)).toEqual(['two()', '1.0.602'])
    // never back to an older one: the number may come from a folder a thread can write
    expect(w.run('1.0.600').out).toMatch(/^SKIP/)
    expect(held(w.lib)).toEqual(['two()', '1.0.602'])
  })

  it('keeps what it has when a release was tampered with, lacks the file, or is no program', () => {
    const w = world({ '1.0.600': 'one()', '1.0.601': 'bad()', '1.0.602': null, '1.0.603': 'this is not (' })
    w.run('1.0.600')
    writeFileSync(join(w.dir, 'gh/v1.0.601/temp-code-out-1.0.601.tar.gz'), 'other bytes')
    expect(w.run('1.0.601')).toMatchObject({ code: 1, out: expect.stringMatching(/does not match its published sha256/) })
    expect(w.run('1.0.602')).toMatchObject({ code: 4, out: expect.stringMatching(/carries no Servers service/) })
    expect(w.run('1.0.603').code).not.toBe(0)
    expect(held(w.lib)).toEqual(['one()', '1.0.600'])
  })

  it('reads a number and nothing else from the build threads can write', () => {
    const w = world({ '1.0.600': 'one()' })
    writeFileSync(join(w.dir, 'manifest.json'), JSON.stringify({ version: '1.0.600', release: 600 }, null, 2))
    expect(w.run().code).toBe(0)
    for (const bad of ['../../etc', '1.0.6 ; id', '$(id)']) expect(w.run(bad).code).toBe(2)
    writeFileSync(join(w.dir, 'manifest.json'), JSON.stringify({ version: '1.0.600/../../x' }, null, 2))
    expect(w.run().code).toBe(2)
  })
})

describe('the unit', () => {
  const unit = stage.slice(stage.indexOf('[Unit]'), stage.indexOf('\nEOF\n', stage.indexOf('[Unit]')))
  const says = (line: string): void => expect(unit.split('\n')).toContain(line)

  it('runs root’s own copy as a user of its own, outside the threads’ slice, and is always started again', () => {
    expect(stage).toContain(`SERVICE_USER=${SERVICE_USER}\n`)
    for (const line of ['User=$SERVICE_USER', 'Group=agents', 'Slice=system.slice', 'Restart=always', 'StateDirectoryMode=0700', 'RuntimeDirectoryMode=0750', 'LimitCORE=1', 'UMask=0077', 'NoNewPrivileges=yes', 'ProtectSystem=strict', 'ProtectHome=yes', 'PrivateTmp=yes', 'MemorySwapMax=0']) says(line)
    expect(unit).toMatch(/^MemoryMax=\d+G$/m)
    expect(unit).toMatch(/^TasksMax=\d+$/m)
    expect(unit).toMatch(/^ExecStart=\/usr\/bin\/node .*\$LIB\/serversServiceProcess\.js$/m)
    says(`Environment=${SERVICE_DIR_ENV}=/var/lib/docket-servers`)
    says(`Environment=${SERVICE_SOCKET_ENV}=/run/docket-servers/service.sock`)
    says('Environment=DOCKET_SERVERS_KEPT=1')
    // the code comes from a release root fetched, never from a build a thread can write
    expect(unit).not.toMatch(/\/srv\/agents/)
  })

  it('is one systemd reads', () => {
    if (!existsSync('/usr/bin/systemd-analyze')) return
    const dir = mkdtempSync(join(tmpdir(), 'docket-unit-'))
    dirs.push(dir)
    const lib = join(dir, 'lib')
    mkdirSync(lib)
    writeFileSync(join(lib, 'serversServiceProcess.js'), '')
    chmodSync(dir, 0o755)
    writeFileSync(join(dir, 'docket-servers.service'), unit.replaceAll('$SERVICE_USER', 'daemon').replaceAll('$LIB', lib))
    const r = spawnSync('systemd-analyze', ['verify', join(dir, 'docket-servers.service')], { encoding: 'utf8' })
    expect(`${r.stdout}${r.stderr}`.split('\n').filter((l) => l.includes('docket-servers'))).toEqual([])
  })

  it('is touched by nothing that restarts Docket: box-update stops and starts temp-code’s own units alone', () => {
    const update = read('box-update.sh')
    expect([...update.matchAll(/systemctl (?:restart|stop|kill|try-restart) (\S+)/g)].map((m) => m[1]).filter((u) => !/^"?(\$trial|temp-code)/.test(u))).toEqual([])
    expect(update).toMatch(/docket-servers-update "\$built_version" \|\| /)
    expect(read('restic-backup.sh')).toContain('"$servers/backup"')
  })

  it('brings the snapshot script before the box-update and box-backup that call it', () => {
    const at = (name: string): number => stage.indexOf(`put /usr/local/sbin/${name} `)
    expect(at('box-sqlite-snapshot')).toBeGreaterThan(0)
    expect(at('box-sqlite-restore')).toBeGreaterThan(0)
    expect(at('box-sqlite-snapshot')).toBeLessThan(Math.min(at('box-backup'), at('box-update')))
  })
})
