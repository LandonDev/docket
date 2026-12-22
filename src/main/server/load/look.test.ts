import { describe, expect, it } from 'vitest'
import { tightFacts } from '@shared/hostLoad'
import { cpuClock, cpuStatMs, groupLook, jobsOf, lookAt, meminfo, parseLoadPs, psStartMs, psTimeMs, statField, treeOf, unitOf, type LookIo } from './look'

const GIB = 1024 ** 3
const files = (given: Record<string, string>) => ({ readFile: async (path: string) => given[path] ?? null })

/** The box: the server's unit under the agents slice, which holds two more units. */
const BOX_FILES = {
  '/proc/self/cgroup': '0::/agents.slice/temp-code.service/server\n',
  '/proc/meminfo': 'MemTotal:       129414204 kB\nMemFree:         1000000 kB\nMemAvailable:   70816740 kB\n',
  '/sys/fs/cgroup/agents.slice/temp-code.service/memory.current': '79097937920\n',
  '/sys/fs/cgroup/agents.slice/temp-code.service/memory.high': 'max\n',
  '/sys/fs/cgroup/agents.slice/temp-code.service/memory.max': 'max\n',
  // A unit's own default cap, far off: the slice's is the one that bites.
  '/sys/fs/cgroup/agents.slice/temp-code.service/pids.max': '151373\n',
  '/sys/fs/cgroup/agents.slice/temp-code.service/pids.current': '3322\n',
  '/sys/fs/cgroup/agents.slice/temp-code.service/cpu.stat': 'usage_usec 42759117902\nuser_usec 36048235080\nsystem_usec 6710882822\n',
  '/sys/fs/cgroup/agents.slice/memory.current': '84685209600\n',
  '/sys/fs/cgroup/agents.slice/memory.high': '96636764160\n',
  '/sys/fs/cgroup/agents.slice/memory.max': '107374182400\n',
  '/sys/fs/cgroup/agents.slice/pids.current': '5919\n',
  '/sys/fs/cgroup/agents.slice/pids.max': '16000\n',
  '/sys/fs/cgroup/agents.slice/temp-code.service/memory.stat': 'anon 43245514752\nfile 25049341952\nkernel 10811000000\ninactive_file 18000000000\n',
  '/sys/fs/cgroup/agents.slice/memory.stat': 'anon 47882039296\nfile 25065222144\nkernel 11414867968\ninactive_file 18209529856\n'
}

describe('the small readings', () => {
  it('sums every core\'s busy and whole time', () => {
    expect(cpuClock([{ times: { user: 100, nice: 0, sys: 50, idle: 800, irq: 50 } }, { times: { user: 10, nice: 10, sys: 0, idle: 980, irq: 0 } }])).toEqual({ busy: 220, total: 2000 })
  })

  it('finds the server\'s unit, under a server sub-group or not, and none in the root', () => {
    expect(unitOf('0::/agents.slice/temp-code.service/server\n')).toBe('/agents.slice/temp-code.service')
    expect(unitOf('0::/agents.slice/temp-code.service\n')).toBe('/agents.slice/temp-code.service')
    expect(unitOf('0::/\n')).toBeNull()
    expect(unitOf('12:memory:/x\n')).toBeNull()
    expect(unitOf(null)).toBeNull()
  })

  it('reads a unit\'s CPU clock in ms', () => {
    expect(cpuStatMs('usage_usec 42759117902\nuser_usec 1\n')).toBe(42759117.902)
    expect(cpuStatMs(null)).toBeNull()
  })

  it('reads MemTotal and MemAvailable', () => {
    expect(meminfo(BOX_FILES['/proc/meminfo'])).toEqual({ total: 129414204 * 1024, available: 70816740 * 1024 })
    expect(meminfo('MemTotal: 5 kB\n')).toBeNull()
  })

  it('reads ps\'s CPU time in each of its shapes', () => {
    expect(psTimeMs('3:02.41')).toBe(182_410)
    expect(psTimeMs('0:00.07')).toBe(70)
    expect(psTimeMs('1:03:02')).toBe(3_782_000)
    expect(psTimeMs('2-01:03:02')).toBe(176_582_000)
    expect(psTimeMs('nope')).toBeNull()
  })

  it('reads ps rows, the command line whole', () => {
    const a = new Date(2026, 11, 19, 17, 30, 1).getTime()
    const b = new Date(2026, 11, 9, 8, 4, 59).getTime()
    expect(parseLoadPs('  501     1   501  20480   0:12.50 Sat Dec 19 17:30:01 2026 /Applications/Docket.app/Contents/MacOS/Docket --flag\n  777   501   777    512   1:00.00 Wed Dec  9 08:04:59 2026 node x.js\n\n')).toEqual([
      { pid: 501, ppid: 1, pgid: 501, rssKb: 20480, cpuMs: 12_500, start: a / 1000, since: a, args: '/Applications/Docket.app/Contents/MacOS/Docket --flag' },
      { pid: 777, ppid: 501, pgid: 777, rssKb: 512, cpuMs: 60_000, start: b / 1000, since: b, args: 'node x.js' }
    ])
    // A pid used again later is another process: its start differs.
    const [first] = parseLoadPs('  777     1   777    512   0:01.00 Wed Dec  9 08:04:59 2026 node x.js')
    const [again] = parseLoadPs('  777     1   777    512   0:00.10 Sat Dec 19 17:30:01 2026 node y.js')
    expect(first.start).not.toBe(again.start)
    expect(psStartMs('nope')).toBeNull()
  })

  it('finds everything under a process, and stops at a loop', () => {
    const table = [{ pid: 1, ppid: 0 }, { pid: 2, ppid: 1 }, { pid: 3, ppid: 2 }, { pid: 9, ppid: 0 }, { pid: 4, ppid: 3 }]
    expect([...treeOf(table, 2)].sort()).toEqual([2, 3, 4])
    expect([...treeOf([{ pid: 1, ppid: 2 }, { pid: 2, ppid: 1 }], 1)].sort()).toEqual([1, 2])
  })
})

describe('Docket\'s unit and the limits above it', () => {
  it('takes the group nearest its memory ceiling, its reclaimable files, the slots nearest their cap, and what is beside Docket', async () => {
    expect(await groupLook(files(BOX_FILES), 129414204 * 1024)).toEqual({
      group: { cpuMs: 42759117.902, memory: 79097937920, file: 25049341952, kernel: 10811000000 },
      limit: { name: 'agents.slice', memory: { used: 84685209600, max: 96636764160, reclaimable: 18209529856 }, pids: { used: 5919, max: 16000 } },
      beside: 84685209600 - 79097937920
    })
  })

  it('reads one field of a memory.stat', () => {
    expect(statField('anon 1\nfile 2\ninactive_file 3\n', 'file')).toBe(2)
    expect(statField('anon 1\n', 'kernel')).toBeNull()
  })

  it('has no memory limit where none is under the machine\'s memory, and still says a process cap', async () => {
    expect((await groupLook(files(BOX_FILES), 64 * GIB)).limit).toEqual({ name: 'agents.slice', memory: null, pids: { used: 5919, max: 16000 } })
  })

  it('has nothing to say outside a unit', async () => {
    expect(await groupLook(files({ '/proc/self/cgroup': '0::/\n' }), 64 * GIB)).toEqual({ group: null, limit: null, beside: null })
    expect(await groupLook(files({}), 64 * GIB)).toEqual({ group: null, limit: null, beside: null })
  })

  it('takes a full parent over a roomy unit, and the lower of the two ceilings', async () => {
    const roomy = { ...BOX_FILES, '/sys/fs/cgroup/agents.slice/temp-code.service/memory.max': String(80 * GIB), '/sys/fs/cgroup/agents.slice/memory.max': String(85 * GIB) }
    const look = await groupLook(files(roomy), 129414204 * 1024)
    // The unit holds 74 of 80 GiB; the slice 79 of 85 GiB (its hard max under its high): the slice is nearer its ceiling.
    expect(look.limit).toMatchObject({ name: 'agents.slice', memory: { used: 84685209600, max: 85 * GIB } })
  })

  it('finds the jobs group beside a host in its unit\'s server group, and none elsewhere', () => {
    expect(jobsOf('0::/agents.slice/temp-code.service/server\n')).toBe('/agents.slice/temp-code.service/jobs')
    expect(jobsOf('0::/agents.slice/temp-code.service\n')).toBeNull()
    expect(jobsOf('0::/\n')).toBeNull()
    expect(jobsOf(null)).toBeNull()
  })

  /** The box after the split: no throttle on the unit or the slice, the slice's cap at 100 GiB, the jobs throttled at 84. */
  const SPLIT_FILES = {
    ...BOX_FILES,
    '/sys/fs/cgroup/agents.slice/memory.high': 'max\n',
    '/sys/fs/cgroup/agents.slice/memory.max': String(100 * GIB),
    '/sys/fs/cgroup/agents.slice/memory.current': String(89 * GIB),
    '/sys/fs/cgroup/agents.slice/temp-code.service/memory.current': String(86 * GIB),
    '/sys/fs/cgroup/agents.slice/temp-code.service/server/memory.high': 'max\n',
    '/sys/fs/cgroup/agents.slice/temp-code.service/server/memory.max': 'max\n',
    '/sys/fs/cgroup/agents.slice/temp-code.service/jobs/memory.high': String(84 * GIB),
    '/sys/fs/cgroup/agents.slice/temp-code.service/jobs/memory.max': String(92 * GIB),
    '/sys/fs/cgroup/agents.slice/temp-code.service/jobs/memory.current': String(83 * GIB),
    '/sys/fs/cgroup/agents.slice/temp-code.service/jobs/memory.stat': `anon ${79 * GIB}\nfile ${3 * GIB}\nkernel ${1 * GIB}\ninactive_file ${2 * GIB}\n`
  }

  it('under the split the jobs group\'s throttle is the limit, and the page says tight when the threads are throttled', async () => {
    const look = await groupLook(files(SPLIT_FILES), 129414204 * 1024)
    // The jobs hold 83 of 84 GiB; the slice 89 of its 100 GiB cap, which alone would read as not tight.
    expect(look.limit).toEqual({ name: 'jobs', memory: { used: 83 * GIB, max: 84 * GIB, reclaimable: 2 * GIB }, pids: { used: 5919, max: 16000 } })
    // The limit is inside Docket's own unit: nothing is beside Docket in it.
    expect(look.beside).toBeNull()
    // Docket's memory, files and kernel part are the jobs group's, in the terms of the whole they are drawn in:
    // never the unit's 86 GiB under "83 of 84". Its CPU clock stays the whole unit's.
    expect(look.group).toEqual({ cpuMs: 42759117.902, memory: 83 * GIB, file: 3 * GIB, kernel: 1 * GIB })
    const machine = { cores: 32, load: 4, cpu: 2, memory: { used: 100 * GIB, total: 123 * GIB } }
    expect(tightFacts({ machine, limit: look.limit }).map((f) => f.short)).toEqual(['Memory limit nearly reached'])
    // Without the jobs group's reading the same box would have said nothing.
    const { ['/sys/fs/cgroup/agents.slice/temp-code.service/jobs/memory.high']: _h, ['/sys/fs/cgroup/agents.slice/temp-code.service/jobs/memory.max']: _m, ...blind } = SPLIT_FILES
    const before = await groupLook(files(blind), 129414204 * 1024)
    expect(before.limit?.name).toBe('agents.slice')
    expect(tightFacts({ machine, limit: before.limit })).toEqual([])
  })

  it('under the split a slice nearer its cap than the jobs are to their throttle is still the limit, with what is beside Docket', async () => {
    const full = { ...SPLIT_FILES, '/sys/fs/cgroup/agents.slice/memory.current': String(99 * GIB), '/sys/fs/cgroup/agents.slice/temp-code.service/jobs/memory.current': String(60 * GIB) }
    const look = await groupLook(files(full), 129414204 * 1024)
    expect(look.limit).toMatchObject({ name: 'agents.slice', memory: { used: 99 * GIB, max: 100 * GIB } })
    expect(look.beside).toBe(13 * GIB)
    // The slice counts the whole unit: Docket's memory is the unit's again.
    expect(look.group).toMatchObject({ memory: 86 * GIB, file: 25049341952, kernel: 10811000000 })
  })

  it('takes the unit itself as the limit when it is the one nearest full, with nothing beside it', async () => {
    const own = { ...BOX_FILES, '/sys/fs/cgroup/agents.slice/temp-code.service/memory.max': String(74 * GIB) }
    expect(await groupLook(files(own), 129414204 * 1024)).toMatchObject({ limit: { name: 'temp-code.service', memory: { used: 79097937920, max: 74 * GIB, reclaimable: 18000000000 } }, beside: null })
  })
})

describe('one look', () => {
  const io = (over: Partial<LookIo>): LookIo => ({
    platform: 'linux',
    now: () => 1_000,
    ...files(BOX_FILES),
    cpus: () => [{ times: { user: 100, nice: 0, sys: 50, idle: 800, irq: 50 } }],
    loadavg: () => 33.4,
    totalmem: () => 64 * GIB,
    freeBytes: () => 24 * GIB,
    table: async () => [
      { pid: 10, ppid: 1, rssKb: 100, cpuMs: 5, start: null, args: 'docket' },
      { pid: 11, ppid: 10, rssKb: 50, cpuMs: 1, start: null, args: 'claude' },
      { pid: 99, ppid: 1, rssKb: 70, cpuMs: 2, start: null, args: 'Xcode' },
      // Another user's process, as Windows lists it.
      { pid: 98, ppid: 1, rssKb: 70, cpuMs: null, start: null, args: '' }
    ],
    clock: (() => {
      let t = 500
      return () => (t += 10)
    })(),
    serverPid: 10,
    ...over
  })

  it('on Linux reads the machine from /proc and takes the whole table as Docket\'s unit', async () => {
    const look = await lookAt(io({}))
    expect(look).toMatchObject({ at: 1_000, cpu: { busy: 200, total: 1000 }, load: 33.4, procsOk: true, memory: { total: 129414204 * 1024, used: (129414204 - 70816740) * 1024 } })
    // The clocks are read before the table, and the table's own time after it.
    expect(look.procsClock).toBeGreaterThan(look.clock)
    expect(look.limit?.name).toBe('agents.slice')
    // The unit's table is Docket's whole; only Windows lists another user's processes.
    expect(look.procs.map((p) => p.own)).toEqual([true, true, true, true])
  })

  it('on a Mac takes what is under the server as Docket\'s and the free memory it is given', async () => {
    const look = await lookAt(io({ platform: 'darwin' }))
    expect(look).toMatchObject({ limit: null, group: null, beside: null, load: 33.4, memory: { total: 64 * GIB, used: 40 * GIB } })
    expect(look.procs.map((p) => [p.pid, p.own])).toEqual([[10, true], [11, true], [99, false]])
    expect(look.procs.map((p) => p.pid)).not.toContain(98)
  })

  it('on Windows has no load average', async () => {
    expect((await lookAt(io({ platform: 'win32' }))).load).toBeNull()
  })

  it('on Linux outside a unit takes what is under the server', async () => {
    const look = await lookAt(io({ ...files({ '/proc/meminfo': BOX_FILES['/proc/meminfo'] }) }))
    expect(look.procs.map((p) => p.own)).toEqual([true, true, false])
    expect(look.limit).toBeNull()
  })

  it('still answers when the table cannot be read, and says so', async () => {
    const look = await lookAt(io({ table: () => Promise.reject(new Error('ps died')) }))
    expect(look.procs).toEqual([])
    expect(look.procsOk).toBe(false)
    expect(look.limit?.name).toBe('agents.slice')
  })
})
