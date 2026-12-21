import { describe, expect, it } from 'vitest'
import {
  aggregateGroup,
  checkSafetyGuard,
  computePerThread,
  latestStateMarker,
  parseBenchFlags,
  parseLinuxStat,
  parseLsofFdCounts,
  parseMacPs,
  parseMacTopSamples,
  parsePsTimeSeconds,
  parseSampleTopOfStack,
  parseSmapsRollup,
  parseSwapUsage,
  parseTopBytes,
  parseTopInt,
  parseVmStat,
  type GroupTotals,
  type ProcSnapshot
} from './bench-mac-running-load'

describe('mac-running-load parsers and helpers', () => {
  it('parses CLI flags with defaults and overrides', () => {
    expect(parseBenchFlags([])).toMatchObject({
      mode: 'all',
      stateThreads: 10,
      curve: [1, 10, 20, 40, 60, 80],
      windowSec: 12,
      warm: true,
      headless: false,
      profileAt: 20
    })
    expect(parseBenchFlags(['--mode', 'curve', '--curve', '1, 10, 20', '--warm', '0', '--headless', '--profile-at', 'none'])).toMatchObject({
      mode: 'curve',
      curve: [1, 10, 20],
      warm: false,
      headless: true,
      profileAt: null
    })
    expect(() => parseBenchFlags(['--mode', 'bogus'])).toThrow()
    expect(() => parseBenchFlags(['--min-free-pct', '15%'])).toThrow(/--min-free-pct/)
    expect(() => parseBenchFlags(['--min-free-pct', '-1'])).toThrow(/--min-free-pct/)
    expect(() => parseBenchFlags(['--min-free-pct', '101'])).toThrow(/--min-free-pct/)
    expect(() => parseBenchFlags(['--max-swap-delta-mb', 'nope'])).toThrow(/--max-swap-delta-mb/)
    expect(() => parseBenchFlags(['--max-swap-delta-mb', '-10'])).toThrow(/--max-swap-delta-mb/)
  })

  it('parses macOS and POSIX ps CPU times', () => {
    expect(parsePsTimeSeconds('0:00.12')).toBeCloseTo(0.12, 5)
    expect(parsePsTimeSeconds('2:35.50')).toBeCloseTo(155.5, 5)
    expect(parsePsTimeSeconds('1:02:03.25')).toBeCloseTo(3723.25, 5)
    expect(parsePsTimeSeconds('2-01:00:05')).toBeCloseTo(2 * 86400 + 3605, 5)
  })

  it('parses macOS ps table rows', () => {
    const raw = `
  101     1   101 250000 1200000  0:12.40 /Applications/Electron.app/Contents/MacOS/Electron .
  202   101   202 180000  800000  0:03.10 /Users/dev/.local/bin/claude --output-format stream-json
`
    expect(parseMacPs(raw)).toEqual([
      { pid: 101, ppid: 1, pgid: 101, rssKb: 250000, vszKb: 1200000, cpuSec: 12.4, command: '/Applications/Electron.app/Contents/MacOS/Electron .' },
      { pid: 202, ppid: 101, pgid: 202, rssKb: 180000, vszKb: 800000, cpuSec: 3.1, command: '/Users/dev/.local/bin/claude --output-format stream-json' }
    ])
  })

  it('parses macOS top byte and integer tokens', () => {
    expect(parseTopBytes('0B')).toBe(0)
    expect(parseTopBytes('128K+')).toBe(128 * 1024)
    expect(parseTopBytes('142M-')).toBe(142 * 1024 * 1024)
    expect(parseTopBytes('1.5G')).toBe(1.5 * 1024 ** 3)
    expect(parseTopBytes('N/A')).toBeNull()
    expect(parseTopInt('14/1')).toBe(14)
    expect(parseTopInt('902+')).toBe(902)
    expect(parseTopInt('N/A')).toBeNull()
  })

  it('parses two macOS top -l 2 samples and computes exact idlew delta', () => {
    const topOut = `
Processes: 500 total, 3 running, 497 sleeping, 2400 threads
CPU usage: 8.2% user, 4.1% sys, 87.7% idle
PID    %CPU  MEM   RPRVT IDLEW #TH  #PORTS CSW   COMMAND
101    2.5   220M  180M  1000  18/1 210    5000  Electron
202    4.0   110M  95M   500   11   85     1200  claude

Processes: 500 total, 3 running, 497 sleeping, 2400 threads
CPU usage: 10.0% user, 5.0% sys, 85.0% idle
PID    %CPU  MEM    RPRVT IDLEW #TH  #PORTS CSW   COMMAND
101    3.0   225M+  185M  1250+ 19/1 212+   5600+ Electron
202    6.5   112M   97M   600+  11   86     1500+ claude
`
    const samples = parseMacTopSamples(topOut)
    expect(samples).toHaveLength(2)
    expect(samples[1]!.cpuUserPct).toBe(10)
    expect(samples[1]!.procs.get(202)?.memBytes).toBe(112 * 1024 * 1024)
    expect(samples[1]!.procs.get(202)?.idlew).toBe(600)
    expect(samples[0]!.procs.get(202)?.idlew).toBe(500)

    const start = new Map<number, ProcSnapshot>([
      [202, { pid: 202, ppid: 101, role: 'harness', command: 'claude', cpuSec: 1.0, rssMB: 200, footprintMB: 110, threads: 11, fds: 16, wakeupsCum: 0, diskWriteBytes: 10240 }]
    ])
    const end = new Map<number, ProcSnapshot>([
      [202, { pid: 202, ppid: 101, role: 'harness', command: 'claude', cpuSec: 1.5, rssMB: 205, footprintMB: 112, threads: 11, fds: 16, wakeupsCum: 0, diskWriteBytes: 20480 }]
    ])
    const agg = aggregateGroup(start, end, 10, (r) => r === 'harness', { s1: samples[0]!, s2: samples[1]!, intervalSec: 5 })
    expect(agg.cpuSecPerMin).toBeCloseTo(3.0, 5)
    expect(agg.footprintMB).toBeCloseTo(112, 5)
    expect(agg.wakeupsPerSec).toBeCloseTo(20, 5) // (600 - 500) / 5
    expect(agg.diskWriteKBPerMin).toBeCloseTo(60, 5) // 10 KB in 10 s = 60 KB/min
  })

  it('counts only numeric open FDs from lsof -Fd', () => {
    const out = 'p100\nfcwd\nftxt\nf0\nf1\nf2\nf14\np200\nfcwd\nf0\nf3\n'
    expect(parseLsofFdCounts(out)).toEqual(new Map([[100, 4], [200, 2]]))
  })

  it('parses vm_stat and sysctl vm.swapusage', () => {
    const vm = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               100000.
Pages active:                             200000.
Pages inactive:                           150000.
Pages speculative:                         10000.
Pages wired down:                         120000.
Pages occupied by compressor:              64000.
Pageins:                                  500000.
Pageouts:                                   1200.
Swapins:                                     100.
Swapouts:                                    200.
`
    const parsed = parseVmStat(vm)
    expect(parsed.pageSize).toBe(16384)
    expect(parsed.compressedMB).toBe(1000)
    expect(parsed.pageouts).toBe(1200)
    expect(parseSwapUsage('total = 4096.00M  used = 1536.50M  free = 2559.50M  (encrypted)')).toEqual({
      totalMB: 4096,
      usedMB: 1537,
      freeMB: 2560
    })
  })

  it('parses Linux /proc stat and smaps_rollup', () => {
    expect(parseLinuxStat('421 (Electron Helper) S 100 100 100 0 -1 4194304 1 0 0 0 120 30 0 0 20 0 14 0 999')).toEqual({
      pid: 421,
      comm: 'Electron Helper',
      ppid: 100,
      pgid: 100,
      cpuTicks: 150,
      threads: 14
    })
    expect(parseSmapsRollup('Rss: 250000 kB\nPss: 120000 kB\n')).toEqual({ rssKb: 250000, pssKb: 120000 })
  })

  it('extracts top-of-stack summary from macOS sample output', () => {
    const text = 'Call graph:\n  foo\nSort by top of stack, same collapsed (when >= 5):\n        kevent64  1200\n        uv__io_poll  450\nBinary Images:\n  0x100\n'
    expect(parseSampleTopOfStack(text)).toEqual(['kevent64  1200', 'uv__io_poll  450'])
  })

  it('computes per-thread marginal shares cleanly against baseline', () => {
    const base: GroupTotals = { procs: 6, threads: 40, cpuSecPerMin: 1.0, rssMB: 400, footprintMB: 300, fds: 100, wakeupsPerSec: 50, diskWriteKBPerMin: 10 }
    const app: GroupTotals = { procs: 6, threads: 40, cpuSecPerMin: 6.0, rssMB: 450, footprintMB: 350, fds: 120, wakeupsPerSec: 150, diskWriteKBPerMin: 110 }
    const harness: GroupTotals = { procs: 10, threads: 110, cpuSecPerMin: 20.0, rssMB: 2000, footprintMB: 1200, fds: 150, wakeupsPerSec: 300, diskWriteKBPerMin: 40 }
    const tool: GroupTotals = { procs: 10, threads: 10, cpuSecPerMin: 1.0, rssMB: 50, footprintMB: 30, fds: 30, wakeupsPerSec: 10, diskWriteKBPerMin: 10 }
    const total: GroupTotals = { procs: 26, threads: 160, cpuSecPerMin: 27.0, rssMB: 2500, footprintMB: 1580, fds: 300, wakeupsPerSec: 460, diskWriteKBPerMin: 160 }
    const pt = computePerThread(10, { app, harness, tool, total }, base)
    expect(pt.appCpuSecPerMin).toBeCloseTo(0.5, 5)
    expect(pt.harnessCpuSecPerMin).toBeCloseTo(2.1, 5)
    expect(pt.cpuSecPerMin).toBeCloseTo(2.6, 5)
    expect(pt.harnessFootprintMB).toBeCloseTo(123, 5)
    expect(pt.appFootprintShareMB).toBeCloseTo(5, 5)
    expect(pt.fds).toBeCloseTo(20, 5)
    expect(pt.childProcs).toBeCloseTo(2, 5)
  })

  it('trips the safety guard when memory free % drops or swap spikes', () => {
    expect(checkSafetyGuard({ freePct: 35, swapUsedMB: 500, baselineSwapMB: 200 }, { minFreePct: 15, maxSwapDeltaMb: 4096 })).toBeNull()
    expect(checkSafetyGuard({ freePct: 12, swapUsedMB: 500, baselineSwapMB: 200 }, { minFreePct: 15, maxSwapDeltaMb: 4096 })).toContain('memory free')
    expect(checkSafetyGuard({ freePct: 40, swapUsedMB: 5000, baselineSwapMB: 200 }, { minFreePct: 15, maxSwapDeltaMb: 4096 })).toContain('swap grew')
  })

  it('picks the newest MACLOAD state marker from multi-turn message history', () => {
    expect(latestStateMarker([{ role: 'user', content: 'MACLOAD-REST' }])).toBe('REST')
    expect(
      latestStateMarker([
        { role: 'user', content: 'MACLOAD-WAIT' },
        { role: 'assistant', content: 'waited' },
        { role: 'user', content: 'MACLOAD-STREAM' }
      ])
    ).toBe('STREAM')
    expect(
      latestStateMarker([
        { role: 'user', content: 'MACLOAD-STREAM' },
        { role: 'user', content: 'MACLOAD-TOOL' },
        { role: 'user', content: [{ type: 'tool_result', content: 'done' }] }
      ])
    ).toBe('TOOL')
    expect(latestStateMarker([])).toBeNull()
  })
})
