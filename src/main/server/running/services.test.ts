import { describe, expect, it, vi } from 'vitest'
import type { RunningService } from '@shared/running'
import { detailWords } from '@shared/runningWords'
import { appSlices, managerEnv, serviceReader, stopService, type ServicesIo, type StopServiceDeps } from './services'

const APP = '/sys/fs/cgroup/work.slice/user@7.service/app.slice'
const GB = 1024 ** 3
const BOOT = 1_800_000_000_000
/** `/proc/<pid>/stat` of a process that began so many ticks after boot. */
const stat = (pid: number, ticks: number): string => `${pid} (next (v1)) S 1 ${pid} ${pid} 0 -1 0 0 0 0 0 5 5 0 0 20 0 1 0 ${ticks} 0 9 0`
const group = (dir: string, of: { memory: number; swap?: number; slots: number; cpuUs?: number; pids: number[] }): Record<string, string> => ({
  [`${dir}/memory.current`]: `${of.memory}\n`,
  ...(of.swap === undefined ? {} : { [`${dir}/memory.swap.current`]: `${of.swap}\n` }),
  [`${dir}/pids.current`]: `${of.slots}\n`,
  [`${dir}/cpu.stat`]: `usage_usec ${of.cpuUs ?? 0}\n`,
  [`${dir}/cgroup.procs`]: of.pids.map((p) => `${p}\n`).join('')
})

/** A made-up group tree: a lab left behind, a small helper, one in a slice of its own, one that has ended, and what is no service. */
function made() {
  const files: Record<string, string> = {
    '/proc/self/cgroup': '0::/work.slice/docket.service/server\n',
    ...group(`${APP}/lab.service`, { memory: 0.8 * GB, swap: 7.5 * GB, slots: 1489, cpuUs: 1_000_000, pids: [40, 41, 42] }),
    ...group(`${APP}/helper.service`, { memory: 2 * GB, slots: 1, pids: [50] }),
    ...group(`${APP}/app-shop.slice/shop@a.service`, { memory: 0.1 * GB, swap: 0, slots: 20, pids: [60] }),
    ...group(`${APP}/done.service`, { memory: 4096, slots: 0, pids: [] }),
    ...group(`${APP}/dbus.socket`, { memory: 4096, slots: 0, pids: [] }),
    '/proc/40/stat': stat(40, 6_000),
    '/proc/50/stat': stat(50, 100)
  }
  const now = { clock: 0 }
  const io: ServicesIo = {
    readFile: async (path) => files[path] ?? null,
    dirs: async (path) => {
      const names = new Set(Object.keys(files).filter((f) => f.startsWith(`${path}/`)).map((f) => f.slice(path.length + 1).split('/')).filter((p) => p.length > 1).map((p) => p[0]))
      return names.size ? [...names] : null
    },
    bootMs: async () => BOOT,
    clock: () => now.clock,
    uid: 7
  }
  return { files, io, now }
}

describe('this user\'s services', () => {
  it('reads each with its name, age, memory, swap and slots, the one that holds the most first', async () => {
    const { io } = made()
    const list = await serviceReader(io)()
    expect(list.map((s) => s.name)).toEqual(['lab', 'helper', 'shop@a'])
    expect(list[0]).toEqual({
      id: 'service:lab.service',
      kind: 'server',
      name: 'lab',
      detail: { swap: 7.5 * GB, slots: 1489 },
      state: 'running',
      since: BOOT + 60_000,
      cpu: null,
      memory: 0.8 * GB,
      processes: 3,
      tail: false,
      stop: true
    })
    expect(detailWords(list[0], BOOT + 60_000 + 5 * 3_600_000)).toBe('7.5 GB in swap, 1,489 process slots, 5h')
    expect(detailWords(list[1], BOOT + 1_000 + 60_000)).toBe('1 process slot, 1m')
  })

  it('says cores busy from the second read, and not over a gap too long to mean now', async () => {
    const { io, files, now } = made()
    const read = serviceReader(io)
    await read()
    now.clock = 5_000
    files[`${APP}/lab.service/cpu.stat`] = 'usage_usec 11000000\n'
    expect((await read())[0].cpu).toBe(2)
    now.clock = 65_000
    expect((await read())[0].cpu).toBeNull()
  })

  it('is empty where there is no such group, and never lists the unit Docket itself runs in', async () => {
    expect(await serviceReader({ ...made().io, readFile: async () => null, dirs: async () => null })()).toEqual([])
    const { io, files } = made()
    files['/proc/self/cgroup'] = '0::/work.slice/user@7.service/app.slice/lab.service\n'
    expect((await serviceReader(io)()).map((s) => s.name)).toEqual(['helper', 'shop@a'])
  })

  it('looks beside each group above Docket, in the manager it runs under, and where systemd puts them', () => {
    expect(appSlices('0::/work.slice/docket.service\n', 7)).toEqual(['/work.slice/user@7.service/app.slice', '/user@7.service/app.slice', '/user.slice/user-7.slice/user@7.service/app.slice'])
    expect(appSlices('0::/user.slice/user-7.slice/user@7.service/app.slice/docket.service\n', 7)).toContain('/user.slice/user-7.slice/user@7.service/app.slice')
    expect(appSlices(null, 7)).toEqual(['/user.slice/user-7.slice/user@7.service/app.slice'])
  })
})

describe('his Stop on a service', () => {
  const deps = async (over: Partial<StopServiceDeps> = {}) => {
    const list = await serviceReader(made().io)()
    const calls: string[][] = []
    const marks: [string, boolean][] = []
    const d: StopServiceDeps = {
      known: (id) => list.find((s) => s.id === id) ?? null,
      read: async () => list,
      stopping: (id, on) => void marks.push([id, on]),
      systemctl: async (args) => void calls.push(args),
      ...over
    }
    return { d, calls, marks }
  }

  it('asks systemd to stop that one unit, by the name the host read', async () => {
    const { d, calls, marks } = await deps()
    expect(await stopService(d, { thing: 'service:shop@a.service', scope: { host: true } })).toEqual({ stopped: true })
    expect(calls).toEqual([['--no-block', 'stop', '--', 'shop@a.service']])
    expect(marks).toEqual([['service:shop@a.service', true]])
  })

  it('refuses one it does not hold and one asked of a thread, and asks nothing for one that has gone', async () => {
    const { d, calls } = await deps()
    expect(await stopService(d, { thing: 'service:other.service' })).toMatchObject({ stopped: false })
    expect(await stopService(d, { thing: 'service:lab.service', scope: { thread: 't1' } })).toMatchObject({ stopped: false })
    expect(await stopService({ ...d, read: async (): Promise<RunningService[]> => [] }, { thing: 'service:lab.service' })).toEqual({ stopped: true })
    expect(calls).toEqual([])
  })

  it('a refusal by systemd is said, and the row offers Stop again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { d, marks } = await deps({ systemctl: async () => Promise.reject(Object.assign(new Error('exit 1'), { stderr: 'Failed to stop lab.service\n' })) })
    expect(await stopService(d, { thing: 'service:lab.service' })).toEqual({ stopped: false, why: 'systemd did not stop it' })
    expect(marks.at(-1)).toEqual(['service:lab.service', false])
    warn.mockRestore()
  })

  it('reaches the user\'s own manager, never the bus Docket was started under', () => {
    expect(managerEnv({ PATH: '/bin', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/tmp/x' }, 7)).toEqual({ PATH: '/bin', XDG_RUNTIME_DIR: '/run/user/7' })
  })
})
