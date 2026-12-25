import { basename, dirname, join } from 'node:path'
import type { RunningScope, RunningService, RunningStopAnswer } from '@shared/running'
import { cpuStatMs, numberOf, unitOf } from '../load/look'
import { BASE_MAX_MS } from '../load/sampler'
import type { SlotsIo } from '../load/slots'
import { TICK_MS, parseProcStat } from '../procScan'

/**
 * This user's own services (docs/agents/what-is-running.md "Services"): what `systemd --user` keeps running, which a
 * thread starts with `systemd-run --user` or a unit file and leaves behind when it ends. They sit outside Docket's
 * unit, so no process table of ours holds them, yet they take the same memory and process slots.
 *
 * Each is read off its cgroup under `user@<uid>.service/app.slice`: a few small files, no child process. Nothing is
 * read off Linux, or where no such group is found. Nothing here ends one: his Stop alone does (`stopService`).
 */

export interface ServicesIo extends SlotsIo {
  /** When this computer booted, epoch ms. */
  bootMs(): Promise<number | null>
  /** A clock that never steps back, in ms. */
  clock(): number
  uid: number
}

const CGROUPS = '/sys/fs/cgroup'

/** Where this user's services may sit, likeliest first: beside a group above Docket's own (the box's agents slice), else where systemd puts them. */
export function appSlices(selfCgroup: string | null, uid: number): string[] {
  const manager = `user@${uid}.service`
  const out: string[] = []
  for (let path = unitOf(selfCgroup) ?? '/'; path !== '/' && path !== '.'; path = dirname(path)) {
    out.push(basename(path) === manager ? `${path}/app.slice` : join(dirname(path), manager, 'app.slice'))
  }
  out.push(`/user.slice/user-${uid}.slice/${manager}/app.slice`)
  return [...new Set(out)]
}

/** Reads the services at each call; what it keeps is each one's CPU clock, so the next call can say cores busy. */
export function serviceReader(io: ServicesIo): () => Promise<RunningService[]> {
  let before = new Map<string, { ms: number; clock: number }>()
  return async () => {
    const self = await io.readFile('/proc/self/cgroup')
    let root: string | null = null
    let entries: string[] | null = null
    for (const slice of appSlices(self, io.uid)) {
      entries = await io.dirs(CGROUPS + slice)
      if (entries) {
        root = CGROUPS + slice
        break
      }
    }
    const found: { unit: string; dir: string }[] = []
    // A slice in it holds services too (`unit@instance` has one of its own).
    const walk = async (dir: string, names: readonly string[]): Promise<void> => {
      for (const name of names) {
        const at = join(dir, name)
        if (name.endsWith('.slice')) await walk(at, (await io.dirs(at)) ?? [])
        // systemd puts `_` before a name the kernel would take for one of its own files.
        else if (name.endsWith('.service') && at !== CGROUPS + (unitOf(self) ?? '')) found.push({ unit: name.replace(/^_/, ''), dir: at })
      }
    }
    if (root && entries) await walk(root, entries)
    const boot = found.length ? await io.bootMs() : null
    const clocks: typeof before = new Map()
    const out: RunningService[] = []
    for (const { unit, dir } of found) {
      const read = (file: string): Promise<string | null> => io.readFile(join(dir, file))
      const pids = ((await read('cgroup.procs')) ?? '').split('\n').filter(Boolean)
      const slots = numberOf(await read('pids.current')) ?? pids.length
      // One that ended and is not yet cleared away holds nothing.
      if (!slots) continue
      const ms = cpuStatMs(await read('cpu.stat'))
      const clock = io.clock()
      const was = before.get(unit)
      if (ms !== null) clocks.set(unit, { ms, clock })
      // The kernel lists a group's processes in the order they came: the first is the oldest one alive.
      const started = pids.length ? parseProcStat((await io.readFile(`/proc/${pids[0]}/stat`)) ?? '')?.startTicks : undefined
      const swap = numberOf(await read('memory.swap.current'))
      out.push({
        id: `service:${unit}`,
        kind: 'server',
        name: unit.replace(/\.service$/, ''),
        detail: { ...(swap ? { swap } : {}), slots },
        state: 'running',
        since: boot !== null && started !== undefined ? boot + started * TICK_MS : Date.now(),
        cpu: ms !== null && was && clock > was.clock && clock - was.clock <= BASE_MAX_MS ? Math.round((Math.max(0, ms - was.ms) / (clock - was.clock)) * 100) / 100 : null,
        memory: numberOf(await read('memory.current')) ?? 0,
        processes: Math.max(1, pids.length),
        tail: false,
        stop: true
      })
    }
    before = clocks
    return out.sort((a, b) => b.memory + (b.detail.swap ?? 0) - a.memory - (a.detail.swap ?? 0))
  }
}

/**
 * The environment `systemctl --user` needs. Docket on the box runs under `dbus-run-session`, whose bus has no
 * systemd on it, and every shell under it inherits that address: with it set, systemctl fails. Without it, and with
 * the user's runtime folder named, systemctl reaches the user's manager by its own socket.
 */
export function managerEnv(env: NodeJS.ProcessEnv, uid: number): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env, XDG_RUNTIME_DIR: `/run/user/${uid}` }
  delete out.DBUS_SESSION_BUS_ADDRESS
  return out
}

export interface StopServiceDeps {
  known(id: string): RunningService | null
  /** The services now. */
  read(): Promise<RunningService[]>
  stopping(id: string, on: boolean): void
  /** `systemctl --user` with these arguments; rejects with its `stderr` when it fails. */
  systemctl(args: string[]): Promise<unknown>
}

/** His Stop on a service: systemd ends it (SIGTERM, then SIGKILL after its own limit) and does not start it again. */
export async function stopService(deps: StopServiceDeps, request: { thing: string; scope?: RunningScope }): Promise<RunningStopAnswer> {
  const service = deps.known(request.thing)
  if (!service) return { stopped: false, why: 'It is no longer running' }
  if (request.scope && !('host' in request.scope)) return { stopped: false, why: 'It is not this thread’s' }
  // Gone between the book's look and this one: what he asked for is so.
  if (!(await deps.read()).some((s) => s.id === service.id)) return { stopped: true }
  deps.stopping(service.id, true)
  try {
    // Asked, not waited for: a slow end can take systemd 90 s. The row says Stopping until it has gone.
    await deps.systemctl(['--no-block', 'stop', '--', `${service.name}.service`])
    return { stopped: true }
  } catch (err) {
    deps.stopping(service.id, false)
    console.warn(`[running] ${service.name} was not stopped: ${(err as { stderr?: string }).stderr?.trim() || (err as Error).message}`)
    return { stopped: false, why: 'systemd did not stop it' }
  }
}
