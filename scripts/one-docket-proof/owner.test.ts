import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { macRun, runMode } from './data.mjs'

describe('proof run names', () => {
  it('reserves the Mac copy, keeps windows by port and refuses legacy or unsafe paths', () => {
    expect(runMode(macRun)).toBe('copy')
    expect(runMode('copy-check-1')).toBe('copy')
    expect(runMode('pair-jobs')).toBe('pair')
    expect(runMode('window-19643')).toBe('window')
    for (const name of [
      '',
      'box-copy',
      'mac-rehearsal',
      'pair-',
      '../copy-test',
      'copy-../a',
      'pair-' + 'a'.repeat(21)
    ]) {
      expect(() => runMode(name)).toThrow()
    }
  })
})

// Use the real shell, locks and stop/clean code with a sleeping Node child.
// No app, snapshot, service, SSH, native build or live audit runs here.
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'proof-owner-'))
  const root = join(dir, 'runs')
  const tree = join(dir, 'tree')
  mkdirSync(root)
  mkdirSync(join(tree, 'node_modules/electron/dist'), { recursive: true })
  mkdirSync(join(tree, 'out/main'), { recursive: true })
  writeFileSync(join(tree, 'node_modules/electron/dist/electron'), '', { mode: 0o700 })
  writeFileSync(join(tree, 'out/main/boot.js'), '')
  for (const file of ['proof', 'audit.mjs', 'data.mjs', 'owner.mjs', 'finish.mjs']) {
    const source = readFileSync(join(import.meta.dirname, file), 'utf8')
    writeFileSync(join(dir, file), source.replaceAll('/srv/agents/home/.one-docket-proof', root), {
      mode: 0o700
    })
  }
  writeFileSync(
    join(dir, 'run.mjs'),
    `
    import { mkdirSync, writeFileSync } from 'node:fs'
    import { claim } from './owner.mjs'
    import { root, save } from './data.mjs'
    const name = process.env.OD_RUN
    const dir = root + '/' + name
    mkdirSync(dir)
    save(dir + '/run.json',{name,mode:'pair',ownerHash:claim(name)})
    writeFileSync(dir + '/pid',String(process.pid))
    setInterval(() => {},1000)
  `
  )
  const proof = join(dir, 'proof')
  function command(marker: string, ...args: string[]) {
    return spawnSync(proof, args, {
      env: { OD_PROOF_OWNER: marker },
      timeout: 3000,
      encoding: 'utf8'
    })
  }
  const record = (name: string, marker: string) => {
    const path = join(root, name)
    mkdirSync(path, { recursive: true })
    const ownerHash = createHash('sha256')
      .update(name + '/' + marker)
      .digest('hex')
    writeFileSync(join(path, 'run.json'), JSON.stringify({ name, mode: runMode(name), ownerHash }))
    return path
  }
  return { dir, root, tree, proof, command, record }
}

describe.runIf(process.platform === 'linux')('proof ownership', () => {
  const first = randomBytes(16).toString('hex')
  const other = randomBytes(16).toString('hex')
  it('only signals the launch with both the matching PID marker and name', async () => {
    const { dir, root, tree, proof, command, record } = fixture()
    const name = 'pair-threads'
    const child = spawn(proof, ['pair', tree, '18643', name], { env: { OD_PROOF_OWNER: first } })
    const exited = new Promise((resolve) => child.once('exit', resolve))
    try {
      await vi.waitFor(() => expect(existsSync(join(root, name, 'pid'))).toBe(true), {
        timeout: 2500
      })
      expect(command(other, 'pair', tree, '18643', name).status).toBe(1)
      expect(command(other, 'stop', name).stderr).toContain('Wrong proof owner')
      expect(command(other, 'clean', name).stderr).toContain('Wrong proof owner')
      expect(command('', 'clean-stale', name).status).toBe(1)
      const sibling = record('copy-other', other)
      writeFileSync(join(sibling, 'pid'), String(child.pid))
      const stop = command(other, 'stop', 'copy-other')
      expect(stop.stderr).toContain('not ours, not signalled')
      expect(stop.status).toBe(0)
      const clean = command(other, 'clean', 'copy-other')
      expect(clean.stderr).toContain('not ours, not signalled')
      expect(clean.status).toBe(0)
      expect(child.signalCode).toBeNull()
      expect(command(first, 'stop', name).status).toBe(0)
      await exited
      expect(child.signalCode).toBe('SIGTERM')
      expect(command(first, 'clean', name).status).toBe(0)
      expect(existsSync(join(root, name))).toBe(false)
      expect(existsSync(sibling)).toBe(false)
    } finally {
      if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
      await exited
      rmSync(dir, { recursive: true })
    }
  })
  it('refuses missing markers, aliases, legacy runs and a replacement under the lock', () => {
    const { dir, root, command, record } = fixture()
    try {
      const name = 'pair-other'
      const path = record(name, other)
      const mac = record(macRun, first)
      symlinkSync(path, join(root, 'pair-alias'))
      expect(command('', 'stop', name).status).toBe(1)
      expect(command(first, 'stop').status).toBe(1)
      expect(command(first, 'clean', 'box-copy').status).toBe(1)
      expect(command(other, 'clean', 'pair-alias').status).toBe(1)
      expect(command(first, 'clean', name).status).toBe(1)
      expect(command(other, 'clean', macRun).status).toBe(1)
      const stale = spawnSync(process.execPath, [join(dir, 'finish.mjs'), 'clean', name], {
        cwd: root,
        env: { OD_PROOF_OWNER: first },
        encoding: 'utf8'
      })
      expect(stale.stderr).toContain('Wrong proof owner')
      expect(existsSync(mac)).toBe(true)
      expect(existsSync(path)).toBe(true)
      expect(command(other, 'clean', name).status).toBe(0)
      expect(command(other, 'clean', name).status).toBe(0)
      expect(existsSync(mac)).toBe(true)
    } finally {
      rmSync(dir, { recursive: true })
    }
  })

  it('blocks the reserved name without an explicit Mac flag', () => {
    const { dir, tree, proof, record, command } = fixture()
    try {
      const mac = record(macRun, first)
      expect(command(first, 'copy', tree, '18643', macRun).stderr).toContain('OD_MAC_REHEARSAL=1')
      for (const action of ['stop', 'clean', 'clean-stale', 'audit']) {
        expect(command(first, action, macRun).stderr).toContain('OD_MAC_REHEARSAL=1')
      }
      expect(existsSync(mac)).toBe(true)
      expect(
        spawnSync(proof, ['clean', macRun], {
          env: { OD_MAC_REHEARSAL: '1', OD_PROOF_OWNER: first }
        }).status
      ).toBe(0)
      expect(existsSync(mac)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true })
    }
  })
  it('checks the whole process list even with a missing pid file and an unlocked directory', async () => {
    const { dir, record, command } = fixture()
    const name = 'copy-' + randomBytes(5).toString('hex')
    const path = record(name, first)
    const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {
      env: { OD_RUN: name }
    })
    const exited = new Promise((resolve) => child.once('exit', resolve))
    try {
      expect(command('', 'clean-stale', name).stderr).toContain('live process')
      expect(existsSync(path)).toBe(true)
      expect(child.signalCode).toBeNull()
      child.kill('SIGTERM')
      await exited
      expect(command('', 'clean-stale', name).status).toBe(0)
      expect(existsSync(path)).toBe(false)
    } finally {
      if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
      await exited
      rmSync(dir, { recursive: true })
    }
  })
  it('logs legacy cleanup, rejects symlinks and removes only the matching helper', () => {
    const { dir, root, record, command } = fixture()
    const commit = 'b'.repeat(40)
    const legacy = join(root, 'box-copy')
    const helper = join(root, 'box-helper-' + commit)
    const sibling = record('pair-quiet', first)
    try {
      symlinkSync(sibling, join(root, 'copy-alias'))
      expect(command('', 'clean-stale', 'copy-alias').status).toBe(1)
      expect(command('', 'clean-stale', '../runs').status).toBe(1)
      mkdirSync(legacy)
      mkdirSync(helper)
      writeFileSync(join(legacy, 'run.json'), JSON.stringify({ mode: 'copy', commit }))
      writeFileSync(join(root, 'clean-stale.log'), 'previous\n')
      expect(command('', 'clean-stale', 'box-copy').status).toBe(0)
      expect(existsSync(legacy)).toBe(false)
      expect(existsSync(helper)).toBe(false)
      expect(existsSync(sibling)).toBe(true)
      const log = readFileSync(join(root, 'clean-stale.log'), 'utf8')
      expect(log.startsWith('previous\n')).toBe(true)
      expect(JSON.parse(log.trim().split('\n').at(-1)!)).toMatchObject({
        name: 'box-copy',
        event: 'removed'
      })
    } finally {
      rmSync(dir, { recursive: true })
    }
  })
})
