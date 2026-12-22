import { describe, expect, it } from 'vitest'
import { memoryWhole, tightWords } from '@shared/hostLoad'
import type { LoadProc } from './rollup'
import { BASE_MAX_MS, FIRST_GAP_MS, HostLoadSampler, SHARE_MS, loadOf, type Look, type SamplerDeps } from './sampler'

const GIB = 1024 ** 3
const proc = (pid: number, ppid: number, args: string, rssKb: number, cpuMs: number | null, own = true): LoadProc => ({ pid, ppid, rssKb, cpuMs, start: null, args, own })

/** The box at `at` ms: 32 cores, the slice at 84 of 90 GiB, a thread running a typecheck that has used `tsc` ms of CPU. */
const boxLook = (at: number, tsc: number): Look => ({
  at,
  clock: at,
  procsClock: at,
  procsOk: true,
  // 32 cores: 32 s of core time a second; a quarter of it busy.
  cpu: { busy: at * 8, total: at * 32 },
  procs: [
    proc(1, 0, 'docket --headless', 1_000_000, at / 10),
    proc(100, 1, 'claude --output-format stream-json', 300_000, 0),
    proc(110, 100, '/bin/bash -c bun run typecheck', 3_000, 0),
    proc(111, 110, 'node /x/.bin/tsc --noEmit', 4_000_000, tsc)
  ],
  group: { cpuMs: at * 3, memory: 79 * GIB, file: 60 * GIB, kernel: 9 * GIB },
  limit: { name: 'agents.slice', memory: { used: 84 * GIB, max: 90 * GIB, reclaimable: 20 * GIB }, pids: { used: 5919, max: 16000 } },
  beside: 5 * GIB,
  memory: { total: 123 * GIB, used: 56 * GIB },
  load: 33.44
})
const FACTS = { platform: 'linux', cores: 32, server: 1, harness: new Map([[100, 'b3']]), marked: new Map<number, string>(), thread: (id: string) => (id === 'b3' ? { title: 'DP B3', masterId: null } : null) }

describe('one answer from two looks', () => {
  const load = loadOf(boxLook(10_000, 9_000), boxLook(5_000, 1_000), FACTS)

  it('says the machine: cores busy from the two clocks, the load, memory used', () => {
    expect(load.machine).toEqual({ cores: 32, load: 33.44, cpu: 8, memory: { total: 123 * GIB, used: 56 * GIB } })
    expect(load.at).toBe(10_000)
  })

  it('says Docket\'s share by its unit\'s own clock and by what its limit counts', () => {
    // 15 s of CPU in 5 s: three cores, where the processes still alive account for 1.7.
    expect(load.docket).toEqual({ cpu: 3, memory: 79 * GIB })
    expect(load.breakdown).toBe(true)
  })

  it('divides the unit\'s clock by the span between its two reads, and a process\'s CPU by the span between the two tables', () => {
    // The first table took 0.8 s more than the second: the unit's clock is read with the machine's, before the table.
    const slow = loadOf({ ...boxLook(10_000, 9_000), procsClock: 10_050 }, { ...boxLook(5_000, 1_000), procsClock: 5_850 }, FACTS)
    expect(slow.docket.cpu).toBe(3)
    // 8 s of the typecheck's CPU over 4.2 s between the tables.
    expect(slow.costs.find((c) => c.name === 'Typecheck')?.cpu).toBe(1.9)
  })

  it('adds the files and the kernel memory the unit holds and what else is under the limit, from the cgroup\'s own count', () => {
    expect(load.parts.find((p) => p.kind === 'cache')).toEqual({ kind: 'cache', cpu: null, memory: 60 * GIB, processes: 0 })
    expect(load.parts.find((p) => p.kind === 'kernel')).toEqual({ kind: 'kernel', cpu: null, memory: 9 * GIB, processes: 0 })
    expect(load.parts.find((p) => p.kind === 'other')).toEqual({ kind: 'other', cpu: null, memory: 5 * GIB, processes: 0 })
    expect(load.costs[0]).toMatchObject({ name: 'File cache', kind: 'cache' })
    expect(load.costs.map((c) => c.name)).toEqual(expect.arrayContaining(['Kernel memory', 'Other programs']))
  })

  it('says nothing of what runs when the table could not be read, and keeps what the cgroup says', () => {
    const blind = loadOf({ ...boxLook(10_000, 9_000), procs: [], procsOk: false }, boxLook(5_000, 1_000), FACTS)
    expect(blind).toMatchObject({ breakdown: false, parts: [], costs: [], threads: [], batches: [], docket: { cpu: 3, memory: 79 * GIB } })
    // A Mac whose ps failed has no figure for Docket's memory at all, rather than a zero.
    const mac = (at: number, ok: boolean): Look => ({ ...boxLook(at, at), procsOk: ok, procs: ok ? boxLook(at, at).procs : [], group: null, limit: null, beside: null })
    expect(loadOf(mac(10_000, false), mac(5_000, true), { ...FACTS, platform: 'darwin' }).docket).toEqual({ cpu: null, memory: null })
  })

  it('gives the job its cores and its thread', () => {
    expect(load.costs.find((c) => c.name === 'Typecheck')).toMatchObject({ cpu: 1.6, threadId: 'b3', threadTitle: 'DP B3' })
    expect(load.threads).toEqual([{ threadId: 'b3', title: 'DP B3', cpu: 1.6, memory: 4_303_000 * 1024 }])
  })

  it('draws memory against the limit, and counts files the system can take back as no pressure', () => {
    expect(memoryWhole(load)).toEqual({ used: 84 * GIB, total: 90 * GIB })
    // 84 of 90 is 93%, but 20 GiB of it are inactive files: 71% presses.
    expect(tightWords(load)).toEqual([])
    expect(tightWords({ ...load, limit: { ...load.limit!, memory: { used: 84 * GIB, max: 90 * GIB } } })).toEqual(['Memory limit nearly reached: 84 of 90 GB'])
  })

  it('claims no cores for any process when the look before read no table', () => {
    const blind = loadOf(boxLook(10_000, 9_000), { ...boxLook(5_000, 1_000), procs: [] }, FACTS)
    expect(blind.costs.find((c) => c.name === 'Typecheck')?.cpu).toBeNull()
    // The unit's own clock still says Docket's whole.
    expect(blind.docket.cpu).toBe(3)
  })

  it('on a Mac has no cache part, and Docket\'s memory is its processes\'', () => {
    const mac = (at: number): Look => ({ ...boxLook(at, at), group: null, limit: null, beside: null, procs: [...boxLook(at, at).procs, proc(900, 0, '/Applications/Xcode.app/Contents/MacOS/Xcode', 2_000_000, 0, false)] })
    const answer = loadOf(mac(10_000), mac(5_000), { ...FACTS, platform: 'darwin' })
    expect(answer.limit).toBeNull()
    expect(answer.parts.map((p) => p.kind).sort()).toEqual(['docket', 'harness', 'job', 'other'])
    expect(answer.docket.memory).toBe(5_303_000 * 1024)
    expect(answer.costs.find((c) => c.kind === 'other')).toMatchObject({ name: 'Xcode', memory: 2_000_000 * 1024 })
  })
})

describe('the sampler', () => {
  function world(): { deps: SamplerDeps; clock: { now: number }; looks: number[]; waits: number[]; marks: number[] } {
    const clock = { now: 100_000 }
    const looks: number[] = []
    const waits: number[] = []
    const marks: number[] = []
    const deps: SamplerDeps = {
      platform: 'linux',
      cores: 32,
      server: 1,
      look: async () => {
        looks.push(clock.now)
        // A job that outlived its shell: no harness above it, a mark in its environment.
        return { ...boxLook(clock.now, clock.now / 10), procs: [...boxLook(clock.now, clock.now / 10).procs, proc(500, 1, 'node vitest', 700_000, 0)] }
      },
      harness: () => new Map([[100, 'b3']]),
      markOf: async (pid) => {
        marks.push(pid)
        return pid === 500 ? 'b3' : null
      },
      thread: FACTS.thread,
      now: () => clock.now,
      wait: async (ms) => {
        waits.push(ms)
        clock.now += ms
      }
    }
    return { deps, clock, looks, waits, marks }
  }

  it('takes two looks a moment apart on a first read, so CPU is said at once', async () => {
    const w = world()
    const load = await new HostLoadSampler(w.deps).read()
    expect(w.looks).toEqual([100_000, 100_000 + FIRST_GAP_MS])
    expect(w.waits).toEqual([FIRST_GAP_MS])
    expect(load.machine.cpu).toBe(8)
    expect(load.costs.find((c) => c.name === 'Tests')).toMatchObject({ threadId: 'b3' })
  })

  it('gives a young answer again, shares a read that is out, and takes one look when the last is a fair base', async () => {
    const w = world()
    const sampler = new HostLoadSampler(w.deps)
    const first = await sampler.read()
    w.clock.now += SHARE_MS - 1
    expect(await sampler.read()).toBe(first)
    expect(w.looks).toHaveLength(2)
    w.clock.now += 5_000
    const [a, b] = await Promise.all([sampler.read(), sampler.read()])
    expect(a).toBe(b)
    expect(w.looks).toHaveLength(3)
    expect(w.waits).toHaveLength(1)
  })

  it('takes two looks again once the last is too old to be a base', async () => {
    const w = world()
    const sampler = new HostLoadSampler(w.deps)
    await sampler.read()
    w.clock.now += BASE_MAX_MS + 1
    await sampler.read()
    expect(w.looks).toHaveLength(4)
  })

  it('reads a process\'s environment once, only for one with no harness above it, and does nothing between reads', async () => {
    const w = world()
    const sampler = new HostLoadSampler(w.deps)
    await sampler.read()
    w.clock.now += 5_000
    await sampler.read()
    // The orphan alone: never the server, the harness or what is under it.
    expect(w.marks).toEqual([500])
    const looks = w.looks.length
    w.clock.now += 60 * 60_000
    expect(w.looks).toHaveLength(looks)
  })
})

describe('a mark that could not be read', () => {
  it('is asked again at the next look, never kept as no thread', async () => {
    const clock = { now: 100_000 }
    let fails = true
    const asked: number[] = []
    const sampler = new HostLoadSampler({
      platform: 'linux',
      cores: 32,
      server: 1,
      look: async () => ({ ...boxLook(clock.now, 0), procs: [...boxLook(clock.now, 0).procs, proc(500, 1, 'node vitest', 700_000, 0)] }),
      harness: () => new Map([[100, 'b3']]),
      markOf: async (pid) => {
        asked.push(pid)
        if (fails) throw new Error('EACCES')
        return 'b3'
      },
      thread: FACTS.thread,
      now: () => clock.now,
      wait: async (ms) => void (clock.now += ms)
    })
    // Unmarked, the orphan is Docket's own: no thread's Tests.
    expect((await sampler.read()).costs.some((c) => c.threadId === 'b3' && c.name === 'Tests')).toBe(false)
    fails = false
    clock.now += 5_000
    expect((await sampler.read()).costs.find((c) => c.name === 'Tests')).toMatchObject({ threadId: 'b3' })
    expect(asked).toEqual([500, 500])
  })
})

describe('what is tight, in words', () => {
  const base = loadOf(boxLook(10_000, 9_000), boxLook(5_000, 1_000), FACTS)
  it('says memory, process slots and CPU, each with its figures', () => {
    expect(tightWords({ ...base, limit: { name: 'agents.slice', memory: { used: 70 * GIB, max: 90 * GIB }, pids: { used: 13_100, max: 16_000 } } })).toEqual(['Process slots nearly full: 13,100 of 16,000'])
    expect(tightWords({ ...base, limit: { name: 'agents.slice', memory: { used: 70 * GIB, max: 90 * GIB }, pids: { used: 5_919, max: 16_000 } } })).toEqual([])
    expect(tightWords({ ...base, limit: { name: 'agents.slice', memory: { used: 86 * GIB, max: 90 * GIB }, pids: null } })).toEqual(['Memory limit nearly reached: 86 of 90 GB'])
    expect(tightWords({ machine: { cores: 32, load: 62.3, cpu: 30, memory: { total: 123 * GIB, used: 56 * GIB } }, limit: null })).toEqual(['CPU overloaded: load 62 on 32 cores'])
    expect(tightWords({ machine: { cores: 10, load: 9, cpu: 9.8, memory: { total: 32 * GIB, used: 30 * GIB } }, limit: null })).toEqual(['Memory nearly full: 30 of 32 GB', 'CPU full: 9.8 of 10 cores busy'])
    expect(tightWords({ machine: { cores: 8, load: null, cpu: null, memory: { total: 16 * GIB, used: 4 * GIB } }, limit: null })).toEqual([])
  })
})

describe('under the jobs group\'s limit', () => {
  // What `groupLook` hands over when the jobs group is the limit (look.test.ts): the group's figures are the jobs group's.
  const jobsLook = (at: number): Look => ({
    ...boxLook(at, at),
    group: { cpuMs: at * 3, memory: 83 * GIB, file: 3 * GIB, kernel: 1 * GIB },
    limit: { name: 'jobs', memory: { used: 83 * GIB, max: 84 * GIB, reclaimable: 2 * GIB }, pids: { used: 5919, max: 16000 } },
    beside: null
  })
  const load = loadOf(jobsLook(10_000), jobsLook(5_000), FACTS)

  it('Docket\'s memory is what that limit counts, never more than the limit\'s own used', () => {
    expect(load.limit?.memory).toEqual({ used: 83 * GIB, max: 84 * GIB, reclaimable: 2 * GIB })
    expect(load.docket.memory).toBe(83 * GIB)
    expect(load.docket.memory!).toBeLessThanOrEqual(load.limit!.memory!.used)
  })

  it('the cache and kernel parts are that group\'s, and nothing stands beside Docket', () => {
    const part = (kind: string): number | undefined => load.parts.find((p) => p.kind === kind)?.memory
    expect(part('cache')).toBe(3 * GIB)
    expect(part('kernel')).toBe(1 * GIB)
    expect(part('other')).toBeUndefined()
    // The two parts no process shows fit inside the whole they are drawn in.
    expect(part('cache')! + part('kernel')!).toBeLessThanOrEqual(load.limit!.memory!.used)
  })
})
