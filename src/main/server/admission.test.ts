import { describe, expect, it, vi } from 'vitest'
import {
  ADMISSION_SETTING,
  Admission,
  budgetBytes,
  cgroupLimitBytes,
  cgroupRoomBytes,
  DEFAULT_PER_PROCESS_MB,
  DEFAULT_PER_PROCESS_MB_LINUX,
  linuxProcessKb,
  linuxTreeKb,
  type AdmissionIo
} from './admission'

/**
 * Admission sizing (admission.ts) on fake OS reads: the cgroup budget, the
 * reserve per platform, the RSS median after five readings, the memory
 * floor, and the pinned cap.
 */

const GiB = 1024 ** 3

function fakeIo(over: Partial<AdmissionIo> & { files?: Record<string, string>; rss?: number[] } = {}): AdmissionIo {
  const files = over.files ?? {}
  return {
    platform: 'linux',
    readFile: (path) => files[path] ?? null,
    totalmem: () => 128 * GiB,
    freemem: () => 60 * GiB,
    rssKb: async (pids) => pids.map((_, i) => (over.rss ?? [])[i] ?? null),
    ...over
  }
}

/** The box: temp-code.service under agents.slice, the slice capped at 80 GiB high / 88 GiB max. */
const BOX_FILES: Record<string, string> = {
  '/proc/self/cgroup': '0::/agents.slice/temp-code.service\n',
  '/sys/fs/cgroup/agents.slice/temp-code.service/memory.high': 'max\n',
  '/sys/fs/cgroup/agents.slice/temp-code.service/memory.max': 'max\n',
  '/sys/fs/cgroup/agents.slice/memory.high': `${80 * GiB}\n`,
  '/sys/fs/cgroup/agents.slice/memory.max': `${88 * GiB}\n`,
  '/proc/meminfo': `MemTotal: ${128 * 1024 * 1024} kB\nMemAvailable: ${40 * 1024 * 1024} kB\n`
}

function admission(io: AdmissionIo, settings = new Map<string, string>(), pids: number[] = []) {
  return new Admission({
    io,
    getSetting: (k) => settings.get(k) ?? null,
    setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)),
    pids: () => pids,
    counts: () => ({ running: 3, queued: 1 })
  })
}

describe('the budget', () => {
  it('takes the tightest memory.high/max up the cgroup tree, ignoring max', () => {
    expect(cgroupLimitBytes(fakeIo({ files: BOX_FILES }))).toBe(80 * GiB)
    expect(budgetBytes(fakeIo({ files: BOX_FILES }))).toBe(80 * GiB)
  })

  it('falls back to total memory with no cgroup, or a cgroup without a limit, or off Linux', () => {
    expect(budgetBytes(fakeIo())).toBe(128 * GiB)
    expect(budgetBytes(fakeIo({ files: { '/proc/self/cgroup': '0::/user.slice\n', '/sys/fs/cgroup/user.slice/memory.max': 'max' } }))).toBe(128 * GiB)
    expect(budgetBytes(fakeIo({ platform: 'darwin', files: BOX_FILES, totalmem: () => 48 * GiB }))).toBe(48 * GiB)
  })

  it('is the machine when the cgroup allows more than it has', () => {
    expect(budgetBytes(fakeIo({ files: BOX_FILES, totalmem: () => 64 * GiB }))).toBe(64 * GiB)
  })
})

describe('the default cap', () => {
  it('on the box: (80 GiB − 15%) / 240 MB (PSS) until five readings, then the median', async () => {
    const a = admission(fakeIo({ files: BOX_FILES, rss: [331 * 1024, 340 * 1024, 320 * 1024] }), new Map(), [1, 2, 3])
    expect(a.memory()).toMatchObject({ budgetMB: 81920, reserveMB: 12288, perProcessMB: DEFAULT_PER_PROCESS_MB_LINUX })
    expect(a.defaultCap()).toBe(Math.floor((81920 - 12288) / 240))
    await a.sample()
    // Three readings: still the 240 MB guess.
    expect(a.memory().perProcessMB).toBe(240)
    await a.sample()
    // Six readings: the median of 320, 320, 331, 331, 340, 340.
    expect(a.memory().perProcessMB).toBe(331)
    expect(a.defaultCap()).toBe(Math.floor(69632 / 331))
  })

  it('on a 48 GiB Mac: the larger of 50% and 16 GiB stays free', () => {
    const a = admission(fakeIo({ platform: 'darwin', totalmem: () => 48 * GiB, freemem: () => 20 * GiB }))
    expect(a.memory()).toMatchObject({ budgetMB: 49152, reserveMB: 24576, perProcessMB: DEFAULT_PER_PROCESS_MB })
    expect(a.defaultCap()).toBe(Math.floor(24576 / 450))
  })

  it('a small machine: the reserve floor (8 GiB on Linux, 16 GiB on a Mac) wins, and the cap never drops under one', () => {
    expect(admission(fakeIo({ totalmem: () => 16 * GiB })).memory().reserveMB).toBe(8192)
    expect(admission(fakeIo({ platform: 'darwin', totalmem: () => 16 * GiB })).defaultCap()).toBe(1)
  })

  it('a pid gone between the list and the read is skipped', async () => {
    const a = admission(fakeIo({ rss: [400 * 1024] }), new Map(), [1, 2])
    await a.sample()
    await a.sample()
    await a.sample()
    await a.sample()
    expect(a.memory().perProcessMB).toBe(240)
    await a.sample()
    expect(a.memory().perProcessMB).toBe(400)
  })

  it('sizes each provider apart and weighs them by how many of each run now', async () => {
    let live = [
      { pid: 1, provider: 'claude' },
      { pid: 2, provider: 'antigravity' }
    ]
    const a = new Admission({
      io: fakeIo({ files: BOX_FILES, rss: [200 * 1024, 400 * 1024] }),
      getSetting: () => null,
      setSetting: () => {},
      pids: () => live.map((h) => h.pid),
      harnesses: () => live,
      counts: () => ({ running: 2, queued: 0 })
    })
    // Guesses until five readings each: claude 240, agy 320.
    expect(a.memory().perProcessMB).toBe(280)
    for (let i = 0; i < 5; i++) await a.sample()
    expect(a.memory().perProcessMB).toBe(300)
    live = [live[0]!, live[0]!, live[0]!, live[1]!]
    expect(a.memory().perProcessMB).toBe(250)
    live = []
    // None running: the median of every reading.
    expect(a.memory().perProcessMB).toBe(300)
  })
})

describe('a Linux process read', () => {
  it('takes Pss from smaps_rollup, shared pages split, not VmRSS', async () => {
    const files: Record<string, string> = {
      '/proc/7/smaps_rollup': '55d0-7ffc ---p 00000000 00:00 0 [rollup]\nRss: 300000 kB\nPss: 180000 kB\nPss_Anon: 120000 kB\n',
      '/proc/7/status': 'Name: claude\nVmRSS:\t300000 kB\n'
    }
    expect(await linuxProcessKb((p) => files[p] ?? null, 7)).toBe(180000)
  })

  it('falls back to VmRSS where smaps_rollup is missing or unreadable, and null for a pid that is gone', async () => {
    const files: Record<string, string> = { '/proc/8/status': 'VmRSS:   250000 kB\n', '/proc/9/smaps_rollup': '' }
    expect(await linuxProcessKb((p) => files[p] ?? null, 8)).toBe(250000)
    expect(await linuxProcessKb((p) => files[p] ?? null, 9)).toBeNull()
    expect(await linuxProcessKb(() => null, 10)).toBeNull()
  })
})

describe('a Linux process tree', () => {
  it("adds every process below the harness, children from each of its threads, once each", async () => {
    const pss = (kb: number): string => `Pss: ${kb} kB\n`
    const files: Record<string, string> = {
      '/proc/10/smaps_rollup': pss(100_000),
      '/proc/10/task/10/children': '11 ',
      '/proc/10/task/12/children': '13 11',
      '/proc/11/smaps_rollup': pss(20_000),
      '/proc/11/task/11/children': '14',
      '/proc/13/smaps_rollup': pss(30_000),
      '/proc/14/smaps_rollup': pss(5_000)
    }
    const tasks: Record<string, string[]> = { '/proc/10/task': ['10', '12'], '/proc/11/task': ['11'] }
    expect(await linuxTreeKb((p) => files[p] ?? null, (d) => tasks[d] ?? [], 10)).toBe(155_000)
    expect(await linuxTreeKb(() => null, () => [], 10)).toBeNull()
  })
})

describe('the cgroup room', () => {
  it('is the tightest limit less the working set (memory.current without inactive_file)', () => {
    const files = {
      ...BOX_FILES,
      '/sys/fs/cgroup/agents.slice/memory.current': `${78 * GiB}\n`,
      '/sys/fs/cgroup/agents.slice/memory.stat': `anon ${70 * GiB}\nfile ${8 * GiB}\ninactive_file ${3 * GiB}\n`
    }
    expect(cgroupRoomBytes(fakeIo({ files }))).toBe(5 * GiB)
    expect(cgroupRoomBytes(fakeIo())).toBeNull()
  })

  it('pauses admission when the slice nears memory.high though the machine has memory free', () => {
    const files = {
      ...BOX_FILES,
      '/sys/fs/cgroup/agents.slice/memory.current': `${78 * GiB}\n`,
      '/sys/fs/cgroup/agents.slice/memory.stat': `inactive_file ${3 * GiB}\n`
    }
    const a = admission(fakeIo({ files }))
    expect(a.memory()).toMatchObject({ freeMB: 5120, floorMB: 8192 })
    expect(a.memoryLow()).toBe(true)
    expect(a.memoryTight()).toBe(true)
    const roomy = admission(fakeIo({ files: { ...files, '/sys/fs/cgroup/agents.slice/memory.current': `${40 * GiB}\n` } }))
    // MemAvailable (40 GiB) is the smaller now
    expect(roomy.memory().freeMB).toBe(40 * 1024)
    expect(roomy.memoryLow()).toBe(false)
    expect(roomy.memoryTight()).toBe(false)
  })
})

describe('the memory floor', () => {
  it('pauses admission under 10% of the budget available (MemAvailable on Linux)', () => {
    const files = { ...BOX_FILES, '/proc/meminfo': `MemAvailable: ${7 * 1024 * 1024} kB\n` }
    const a = admission(fakeIo({ files }))
    expect(a.memory()).toMatchObject({ freeMB: 7168, floorMB: 8192 })
    expect(a.memoryLow()).toBe(true)
    expect(admission(fakeIo({ files: BOX_FILES })).memoryLow()).toBe(false)
  })

  it('reads the kernel free percentage on a Mac, never os.freemem', async () => {
    let pct: number | null = 60
    const a = admission(
      fakeIo({ platform: 'darwin', totalmem: () => 48 * GiB, freemem: () => 0.1 * GiB, freePercent: async () => pct })
    )
    // Before the first read the floor is unknown, not tripped: os.freemem's 100 MB means nothing on a Mac.
    expect(a.memoryLow()).toBe(false)
    await a.refreshFree()
    expect(a.memory().freeMB).toBe(Math.round(0.6 * 48 * 1024))
    expect(a.memoryLow()).toBe(false)
    pct = 5
    await a.refreshFree()
    expect(a.memoryLow()).toBe(true)
    // A failed read keeps the last answer.
    pct = null
    await a.refreshFree()
    expect(a.memoryLow()).toBe(true)
  })
})

describe('the free memory read', () => {
  it('tells its reader after each read (host facts ride it, hostFacts.ts)', async () => {
    const onRead = vi.fn()
    const a = new Admission({ io: fakeIo({ files: BOX_FILES }), getSetting: () => null, setSetting: () => {}, pids: () => [], counts: () => ({ running: 0, queued: 0 }), onRead })
    await a.refreshFree()
    await a.refreshFree()
    expect(onRead).toHaveBeenCalledTimes(2)
  })
})

describe('the pinned cap', () => {
  it('wins over the default, and null goes back', () => {
    const settings = new Map<string, string>()
    const onChange = vi.fn()
    const a = new Admission({
      io: fakeIo({ files: BOX_FILES }),
      getSetting: (k) => settings.get(k) ?? null,
      setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)),
      pids: () => [],
      counts: () => ({ running: 118, queued: 7 }),
      onChange
    })
    const dflt = a.defaultCap()
    expect(a.state()).toMatchObject({ cap: dflt, pinned: null, default: dflt, running: 118, queued: 7 })
    expect(a.set(120)).toMatchObject({ cap: 120, pinned: 120, default: dflt })
    expect(settings.get(ADMISSION_SETTING)).toBe('120')
    expect(onChange).toHaveBeenCalled()
    expect(a.set(null)).toMatchObject({ cap: dflt, pinned: null })
    expect(settings.has(ADMISSION_SETTING)).toBe(false)
  })

  it('refuses a cap that is not a whole number from 1, and ignores a bad stored value', () => {
    const settings = new Map([[ADMISSION_SETTING, 'lots']])
    const a = admission(fakeIo({ files: BOX_FILES }), settings)
    expect(a.pinned()).toBeNull()
    expect(() => a.set(0)).toThrow(/whole number/)
    expect(() => a.set(2.5)).toThrow(/whole number/)
  })
})
