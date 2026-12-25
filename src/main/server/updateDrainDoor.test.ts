import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { updaterDrains } from './hostJobs'
import { DrainDoor, UpdateDrain, type DrainThread } from './updateDrain'

/**
 * box-update's half of the drain (scripts/box/box-update-lib.sh
 * `drain_before_restart`) run for real, in bash, against the app's half (the
 * door and the drain) in this process, over a scratch folder: the ask, the
 * ack, the lines it copies into the deploy log, the go, and each way it goes
 * on without one. No service, no restart: the function returning is the
 * moment box-update would restart.
 */
const LIB = resolve(__dirname, '../../../scripts/box/box-update-lib.sh')
const UPDATE = resolve(__dirname, '../../../scripts/box/box-update.sh')

let dir: string
let data: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'drain-dir-'))
  data = mkdtempSync(join(tmpdir(), 'drain-data-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  rmSync(data, { recursive: true, force: true })
})

/** box-update's ask, as bash runs it; resolves with its output when it returns (the restart's moment). */
function updater(env: Record<string, string> = {}, target = 'v1.0.541', first = ''): Promise<{ out: string; code: number | null; tookMs: number }> {
  const at = Date.now()
  return new Promise((done) => {
    const child = spawn('bash', ['-c', `set -Eeuo pipefail; ${first}source '${LIB}'; drain_before_restart '${target}' '${data}'`], {
      env: { ...process.env, TEMP_CODE_DEPLOY_DIR: dir, BOX_DRAIN_ACK_SECONDS: '2', BOX_DRAIN_MAX_SECONDS: '120', ...env }
    })
    let out = ''
    child.stdout.on('data', (c) => (out += String(c)))
    child.stderr.on('data', (c) => (out += String(c)))
    child.on('close', (code) => done({ out, code, tookMs: Date.now() - at }))
  })
}

/** The app's half on fake threads. */
function app(threads: Map<string, DrainThread>, over: { windowMs?: number; holds?: () => { kind: 'gate' }[] } = {}) {
  const parked: string[] = []
  let closed = false
  let door!: DrainDoor
  const drain = new UpdateDrain({
    threads: () => [...threads.values()],
    park: async (id) => {
      parked.push(id)
      threads.delete(id)
    },
    resume: async () => {},
    holds: over.holds ?? (() => []),
    closeAdmission: (c) => {
      closed = c
    },
    times: () => ({ windowMs: over.windowMs ?? 60_000, ceilingMs: 120_000 }),
    onFact: (_fact, line) => door.state(line),
    tickMs: 50
  })
  door = new DrainDoor(dir, data, drain, { pollMs: 50 })
  door.start()
  return { drain, door, parked, closed: () => closed, stop: () => (door.dispose(), drain.dispose()) }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe('box-update asks before it restarts', () => {
  it('the repo’s box-update carries the ask, which is how the app knows the installed one does', () => {
    expect(updaterDrains({ update: UPDATE })).toBe(true)
    const old = join(data, 'old-box-update')
    writeFileSync(old, '#!/usr/bin/env bash\nsystemctl restart temp-code.service\n')
    expect(updaterDrains({ update: old })).toBe(false)
  })

  it('waits for a thread to reach the end of its call, copies the host’s line into its log, and goes on the host’s word', async () => {
    const threads = new Map<string, DrainThread>([['a', { id: 'a', status: 'running', calls: 1, waits: 0, jobs: [] }]])
    const host = app(threads)
    const run = updater()
    await sleep(1500)
    // Held: the host has acked and closed its door, and box-update has not returned.
    expect(host.closed()).toBe(true)
    expect(existsSync(join(dir, 'drain.ack'))).toBe(true)
    expect(host.parked).toEqual([])
    threads.get('a')!.calls = 0
    host.drain.callEnded('a')
    const { out, code } = await run
    expect(code).toBe(0)
    expect(host.parked).toEqual(['a'])
    expect(out).toContain('DRAIN: the host starts no new turns and lets running work reach a stopping point')
    expect(out).toContain('DRAIN: Updating after 1 thread reaches a stopping point, within a minute')
    expect(out).toMatch(/DRAIN PASS: 1 thread parked at a stopping point \(\d+s\)/)
    // The ask stays through the restart: taking it away would call the drain off.
    expect(readFileSync(join(dir, 'drain'), 'utf8')).toBe(`v1.0.541\n${data}\n120\n`)
    host.stop()
  }, 20_000)

  it('a host older than the drain answers nothing: the update goes on after the ack wait', async () => {
    const { out, code, tookMs } = await updater()
    expect(code).toBe(0)
    expect(out).toContain('DRAIN: the running host did not answer in 2s (older than the drain, or down); restarting now')
    expect(tookMs).toBeLessThan(6000)
  }, 20_000)

  it('a host that acks and never says go never holds the update past the hard limit', async () => {
    // The ack of a host that lives on and never says go: the hard limit ends the wait.
    const run = updater({ BOX_DRAIN_MAX_SECONDS: '3' })
    await sleep(700)
    writeFileSync(join(dir, 'drain.ack'), `${process.pid}\n`)
    const { out, code, tookMs } = await run
    expect(code).toBe(0)
    expect(out).toContain('DRAIN: no go from the host in 3s; restarting now')
    expect(tookMs).toBeLessThan(8000)
  }, 20_000)

  it('a host that acks and then dies: the updater sees the acking process gone and goes on at once', async () => {
    // A stand-in host: a process that acks the ask, then is killed (a crash, or the service stopped mid-drain).
    const acker = spawn('sleep', ['60'])
    const run = updater({ BOX_DRAIN_MAX_SECONDS: '30' })
    await sleep(700)
    writeFileSync(join(dir, 'drain.ack'), `${acker.pid}\n`)
    await sleep(1500)
    acker.kill('SIGKILL')
    const { out, code, tookMs } = await run
    expect(code).toBe(0)
    expect(out).toContain(`DRAIN: the host that answered (pid ${acker.pid}) is gone; restarting now`)
    expect(tookMs).toBeLessThan(8000)
  }, 20_000)

  it('under box-update’s umask of 077 the ask is still one the app’s user can read', async () => {
    const run = updater({ BOX_DRAIN_ACK_SECONDS: '1' }, 'master', 'umask 077; ')
    await vi.waitFor(() => expect(statSync(join(dir, 'drain')).mode & 0o777).toBe(0o644))
    await run
  }, 20_000)

  // The box's own case until 2026-12-24: root's ask at mode 600. A file of this user's at mode 000 reads the same.
  it.runIf(process.getuid?.() !== 0)('an ask that may not be read is the box’s own update: its host answers and holds the restart, any other says nothing', async () => {
    writeFileSync(join(dir, 'ref'), 'master\n')
    const holds = [{ kind: 'publish' as const }]
    const made = (dataDir: string): { door: DrainDoor; drain: UpdateDrain; targets: (string | null)[] } => {
      const targets: (string | null)[] = []
      const drain = new UpdateDrain({ threads: () => [], park: async () => {}, resume: async () => {}, holds: () => holds, closeAdmission: () => {}, times: () => ({ windowMs: 1000, ceilingMs: 60_000 }), onFact: (f, line) => (f && targets.push(f.target ?? null), door.state(line)), tickMs: 50 })
      const door = new DrainDoor(dir, dataDir, drain, { boxDataDir: data })
      return { door, drain, targets }
    }
    const other = mkdtempSync(join(tmpdir(), 'drain-other-'))
    const [box, proof] = [made(data), made(other)]
    writeFileSync(join(dir, 'drain'), `master\n${data}\n1500\n`)
    chmodSync(join(dir, 'drain'), 0o000)
    proof.door.poll()
    expect([proof.drain.active, existsSync(join(dir, 'drain.ack'))]).toEqual([false, false])
    box.door.poll()
    expect(readFileSync(join(dir, 'drain.ack'), 'utf8')).toBe(`${process.pid}\n`)
    expect(box.targets).toEqual(['master'])
    expect(readFileSync(join(dir, 'drain.state'), 'utf8')).toBe('Updating after a publish ends, within a minute\n')
    expect(existsSync(join(dir, 'drain.done'))).toBe(false)
    holds.length = 0
    await vi.waitFor(() => expect(existsSync(join(dir, 'drain.done'))).toBe(true))
    for (const { door, drain } of [box, proof]) (door.dispose(), drain.dispose())
    rmSync(other, { recursive: true, force: true })
  }, 20_000)

  it('no trigger folder, or BOX_DRAIN=0: skipped, said, and the update goes on', async () => {
    expect((await updater({ TEMP_CODE_DEPLOY_DIR: join(dir, 'nope') })).out).toContain('DRAIN: skipped (no ')
    expect((await updater({ BOX_DRAIN: '0' })).out).toContain('DRAIN: skipped (BOX_DRAIN=0)')
  }, 20_000)

  it('box-update asks only before the restart of a host that runs, and clears the ask after it', () => {
    const script = readFileSync(UPDATE, 'utf8')
    const ask = script.indexOf('drain_before_restart "$ref" "$data"')
    const restart = script.indexOf('systemctl restart temp-code.service\ndrain_clear')
    expect(ask).toBeGreaterThan(0)
    expect(restart).toBeGreaterThan(ask)
    // Nothing between the ask and the restart can fail the update.
    expect(script.slice(ask, restart).trim().split('\n')).toHaveLength(1)
    // A rollback restarts at once: the build it leaves is the broken one.
    expect(script.slice(script.indexOf('rollback() {'), script.indexOf('finish() {'))).not.toContain('drain_before_restart')
  })
})
