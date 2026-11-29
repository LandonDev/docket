import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const script = resolve(import.meta.dirname, 'ios-sim-lease.sh')
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

/** A lease path of this test's own, and the environment that points the script at it. */
function seat() {
  const dir = mkdtempSync(join(tmpdir(), 'tc-lease-'))
  dirs.push(dir)
  const lease = join(dir, 'lease')
  const { TC_SIM_UDID: _udid, TC_SIM_LEASE_HELD: _held, ...base } = process.env
  return { dir, lease, env: { ...base, TC_SIM_LEASE: lease, TC_SIM_LEASE_POLL: '1' } }
}
const run = (env: NodeJS.ProcessEnv, ...args: string[]) => {
  const r = spawnSync('bash', [script, ...args], { encoding: 'utf8', env })
  return { status: r.status, out: r.stdout.trim(), err: r.stderr.trim() }
}
const owner = (lease: string) => Object.fromEntries(
  readFileSync(join(lease, 'owner'), 'utf8').trim().split('\n').map((l) => { const i = l.indexOf(': '); return [l.slice(0, i), l.slice(i + 2)] }))
const until = async (ok: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms
  while (!ok()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 50)) }
}

describe('scripts/ios-sim-lease.sh', { timeout: 60_000 }, () => {
  it('takes the lease for the command, names its holder, and frees it with the command\'s status', () => {
    const { lease, env } = seat()
    const r = run(env, 'phone-ui shell', '--', 'bash', '-c', 'cat "$TC_SIM_LEASE_HELD/owner"; exit 7')
    expect(r.status).toBe(7)
    expect(r.out).toContain('who: phone-ui shell')
    expect(r.out).toMatch(/since: \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ/)
    expect(r.out).toMatch(/pid: \d+/)
    expect(existsSync(lease)).toBe(false)
  })

  it('a second caller waits, then fails with 75 naming the holder when its wait runs out', async () => {
    const { lease, env } = seat()
    const first = spawn('bash', [script, 'first', '--', 'sleep', '30'], { env, stdio: 'ignore' })
    await until(() => existsSync(join(lease, 'owner')) && !!owner(lease).group)
    const r = run(env, '--wait', '1', 'second', '--', 'true')
    expect(r.status).toBe(75)
    expect(r.err).toContain('who: first')
    expect(run(env, '--status').out).toContain('held:')
    first.kill('SIGTERM')
    await until(() => !existsSync(lease))
  })

  it('a signal ends the command and everything it started, then frees the lease', async () => {
    const { dir, lease, env } = seat()
    const mark = join(dir, 'grandchild.pid')
    const first = spawn('bash', [script, 'first', '--', 'bash', '-c', `sleep 300 & echo $! > ${mark}; wait`], { env, stdio: 'ignore' })
    await until(() => existsSync(mark) && readFileSync(mark, 'utf8').trim() !== '')
    const grandchild = Number(readFileSync(mark, 'utf8'))
    first.kill('SIGTERM')
    await until(() => !existsSync(lease))
    await until(() => { try { process.kill(grandchild, 0); return false } catch { return true } })
    expect(run(env, '--status').out).toContain('free:')
  })

  it('takes over a lease whose holder and jobs are gone, and no other', async () => {
    const { lease, env } = seat()
    // A holder killed outright cannot free: its lease stays, naming a dead pid and an empty group.
    const dead = spawn('bash', [script, 'killed', '--', 'true'], { env, stdio: 'ignore' })
    await new Promise((r) => dead.on('exit', r))
    mkdirSync(lease)
    writeFileSync(join(lease, 'owner'), `who: killed\nsince: 2026-01-01T00:00:00Z\npid: ${dead.pid}\ngroup: ${dead.pid}\n`)
    const r = run(env, '--wait', '0', 'next', '--', 'echo', 'ran')
    expect(r.status).toBe(0)
    expect(r.out).toBe('ran')
    expect(r.err).toContain('taking over a stale lease (killed')
    expect(existsSync(lease)).toBe(false)

    // The holder's pid is gone but a job of its group still runs: not stale.
    const job = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
    mkdirSync(lease)
    writeFileSync(join(lease, 'owner'), `who: orphaned\nsince: 2026-01-01T00:00:00Z\npid: ${dead.pid}\ngroup: ${job.pid}\n`)
    expect(run(env, '--wait', '0', 'next', '--', 'true').status).toBe(75)
    process.kill(-job.pid!, 'SIGKILL')
    await until(() => run(env, '--wait', '0', 'next', '--', 'true').status === 0)

    // A lease made by hand names no pid: never taken over.
    mkdirSync(lease)
    writeFileSync(join(lease, 'owner'), 'who: by hand\nsince: 2026-01-01T00:00:00Z\n')
    expect(run(env, '--wait', '0', 'next', '--', 'true').status).toBe(75)
    expect(existsSync(lease)).toBe(true)
  })

  it('run inside its own lease, it runs the command and leaves the lease to the outer call', () => {
    const { lease, env } = seat()
    const r = run(env, 'outer', '--', 'bash', script, 'inner', '--', 'bash', '-c', 'test -d "$TC_SIM_LEASE_HELD" && cat "$TC_SIM_LEASE_HELD/owner"')
    expect(r.status).toBe(0)
    expect(r.out).toContain('who: outer')
    expect(existsSync(lease)).toBe(false)
  })

  it('keys the lease by the simulator, so two builds on two devices never wait for each other', () => {
    const { TC_SIM_LEASE: _path, TC_SIM_LEASE_KEY: _key, TC_SIM_UDID: _udid, TC_SIM_LEASE_HELD: _held, ...base } = process.env
    // The path alone is judged: on a Mac a build may hold its own lease while this runs.
    const path = (env: NodeJS.ProcessEnv) => run(env, '--status').out.split('\n')[0].replace(/^(free|held): /, '')
    expect(path({ ...base, TC_SIM_UDID: 'AAAA-1111' })).toBe('/tmp/docket-sim.AAAA-1111.lease')
    expect(path({ ...base, TC_SIM_UDID: 'AAAA-1111', TC_SIM_LEASE_KEY: 'tc-lease-test' })).toBe('/tmp/docket-sim.tc-lease-test.lease')
    expect(path(base)).toBe('/tmp/docket-sim.any.lease')
  })

  it('refuses a call with no holder name or no command', () => {
    const { env } = seat()
    expect(run(env, '--', 'true').status).toBe(2)
    expect(run(env, 'who').status).toBe(2)
  })
})
