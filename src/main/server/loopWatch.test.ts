import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { blockLine, sampleName, startLoopWatch, watchdogFor } from './loopWatch'

const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
})

describe('sampleName', () => {
  it('names the syscall and its kernel wait, or JavaScript when the thread runs', () => {
    expect(sampleName('75 0x1c 0x0 0x0', 'jbd2_log_wait_commit')).toBe('fdatasync (jbd2_log_wait_commit)')
    expect(sampleName('1 0x1c 0x7f 0x40', 'balance_dirty_pages')).toBe('write (balance_dirty_pages)')
    expect(sampleName('running', '0')).toBe('JavaScript')
    expect(sampleName('999 0x0', '')).toBe('syscall 999')
    expect(sampleName('-1 0x0 0x0', 'io_schedule')).toBe('the kernel (io_schedule)')
  })
})

describe('blockLine', () => {
  it('puts the most seen first and counts the rest', () => {
    expect(blockLine(82477, ['write (wait_transaction_locked)', 'write (wait_transaction_locked)', 'fdatasync (jbd2_log_wait_commit)'])).toBe(
      'loop-blocked 82477ms in write (wait_transaction_locked), 2 of 3 samples; also fdatasync (jbd2_log_wait_commit) 1'
    )
    expect(blockLine(1200, [])).toBe('loop-blocked 1200ms')
    // with when it began, as the stuck lines say it
    expect(blockLine(27560, ['JavaScript'], Date.UTC(2026, 11, 7, 23, 46, 33, 705))).toBe('loop-blocked 27560ms from 2026-12-07T23:46:33.705Z in JavaScript, 1 of 1 samples')
  })
})

describe.runIf(process.platform === 'linux')('startLoopWatch', () => {
  const block = (ms: number, how: 'wait' | 'spin'): void => {
    if (how === 'wait') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
    else {
      const end = Date.now() + ms
      while (Date.now() < end) {
        // the thread runs JavaScript the whole time
      }
    }
  }
  const watched = async (how: 'wait' | 'spin'): Promise<string> => {
    const lines: string[] = []
    stops.push(startLoopWatch((l) => lines.push(l), { lateMs: 300 }))
    await new Promise((r) => setTimeout(r, 300))
    block(1_800, how)
    const end = Date.now() + 3_000
    while (lines.length === 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 50))
    return lines[0] ?? ''
  }

  it('names a block in a syscall', async () => {
    expect(await watched('wait')).toMatch(/^loop-blocked \d+ms from \S+Z in futex/)
  })

  it('names a block in JavaScript', async () => {
    expect(await watched('spin')).toMatch(/^loop-blocked \d+ms from \S+Z in JavaScript/)
  })
})

describe('watchdogFor', () => {
  const service = { INVOCATION_ID: 'x', TEMP_CODE_HEADLESS: '1' }
  it('ends the process only on a headless host a service manager restarts', () => {
    expect(watchdogFor({ prodData: true, headless: true, env: service })).toEqual({ kill: true })
    // the box's prod data run by hand, not by systemd: nothing would start it again
    expect(watchdogFor({ prodData: true, headless: true, env: {} })).toEqual({ kill: false })
  })
  it('only writes in a desktop app', () => {
    expect(watchdogFor({ prodData: true, headless: false, env: {} })).toEqual({ kill: false })
    expect(watchdogFor({ prodData: true, headless: false, env: { INVOCATION_ID: 'x' } })).toEqual({ kill: false })
  })
  it('does nothing in a dev, test or proof instance unless asked', () => {
    expect(watchdogFor({ prodData: false, headless: true, env: service })).toBeNull()
    expect(watchdogFor({ prodData: true, headless: true, env: { ...service, NODE_ENV: 'test' } })).toBeNull()
    expect(watchdogFor({ prodData: false, headless: false, env: { TEMP_CODE_LOOP_WATCHDOG: '1' } })).toEqual({ kill: false })
    expect(watchdogFor({ prodData: false, headless: false, env: { TEMP_CODE_LOOP_WATCHDOG: 'kill' } })).toEqual({ kill: true })
    expect(watchdogFor({ prodData: true, headless: true, env: { ...service, TEMP_CODE_LOOP_WATCHDOG: '0' } })).toBeNull()
  })
})

/**
 * The watchdog in a child process of its own: one that spins on purpose is named by its stack while it spins and
 * ended; one held in a syscall is named by what the kernel says; a desktop's only writes; and one stopped by
 * SIGSTOP for longer than the kill mark is left alone.
 */
describe.runIf(process.platform === 'linux').concurrent('the watchdog', () => {
  type Mode = 'spin' | 'read' | 'stop' | 'desktop' | 'wait-then-spin' | 'report'
  const run = async (mode: Mode): Promise<{ lines: string[]; threads: string[]; signal: NodeJS.Signals | null; code: number | null; fifo: string; dir: string }> => {
    const dir = mkdtempSync(join(tmpdir(), 'loopwatch-'))
    const file = join(dir, 'stalls.log')
    const fifo = join(dir, 'pipe')
    writeFileSync(file, '')
    spawnSync('mkfifo', [fifo])
    const child = join(dir, 'child.mjs')
    writeFileSync(
      child,
      `import { openSync, readSync, constants } from 'node:fs'
const { startLoopWatch } = await import(${JSON.stringify(pathToFileURL(resolve(__dirname, 'loopWatch.ts')).href)})
const { nameThreadLine } = await import(${JSON.stringify(pathToFileURL(resolve(__dirname, 'threadName.ts')).href)})
const mode = ${JSON.stringify(mode)}
startLoopWatch(() => {}, { lateMs: 300, watchdog: { file: ${JSON.stringify(file)}, kill: mode !== 'desktop', ...(mode === 'wait-then-spin' ? { stackAtMs: [1000, 3000], retryAtMs: [2000, 2500] } : { stackAtMs: [1000, 2000] }), killAtMs: 4000 } })
function step(x) { return (x * 7 + 1) % 1000003 }
function spinOnPurpose() { let x = 0; for (;;) x = step(x) }
// A read on a pipe nobody writes: the thread waits in the kernel, as on a stuck mount or a locked file.
function readOnPurpose() { readSync(openSync(${JSON.stringify(fifo)}, constants.O_RDWR), Buffer.alloc(1)) }
if (mode === 'spin' || mode === 'desktop') setTimeout(spinOnPurpose, 800)
// A block that begins in a wait and goes on in JavaScript, as one that goes between disk waits and code.
else if (mode === 'wait-then-spin') setTimeout(() => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2500); spinOnPurpose() }, 800)
else if (mode === 'read') setTimeout(readOnPurpose, 800)
// The hang of 2026-12-25: the main thread asks for a report, which waits until every worker answers, while one worker
// is inside one long SQLite statement, one waits for a child of its own and one has nothing to do.
else if (mode === 'report') {
  const { Worker } = await import('node:worker_threads')
  new Worker(nameThreadLine('checkpoint') + "setInterval(() => {}, 100000)", { eval: true })
  new Worker(nameThreadLine('resource-job') + "require('node:child_process').spawnSync('sleep', ['8'])", { eval: true })
  const reader = new Worker(nameThreadLine('reader') + "const { DatabaseSync } = require('node:sqlite'); require('node:worker_threads').parentPort.postMessage(0); new DatabaseSync(':memory:').prepare('WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT count(*) FROM c').get()", { eval: true })
  reader.on('message', () => setTimeout(() => process.report.getReport(), 800))
}
else setTimeout(() => process.exit(0), 7000)
`
    )
    const proc = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', child], { stdio: 'ignore', env: { PATH: process.env.PATH } })
    if (mode === 'stop') {
      setTimeout(() => proc.kill('SIGSTOP'), 800)
      setTimeout(() => proc.kill('SIGCONT'), 5800)
    }
    // A desktop's watchdog never ends it: the test does, after the kill mark has long passed.
    const killer = setTimeout(() => proc.kill('SIGTERM'), mode === 'desktop' ? 7_000 : 20_000)
    const [code, signal] = await new Promise<[number | null, NodeJS.Signals | null]>((done) => proc.on('exit', (c, s) => done([c, s])))
    clearTimeout(killer)
    const all = readFileSync(file, 'utf8').split('\n').filter(Boolean)
    rmSync(dir, { recursive: true, force: true })
    const isThreads = (l: string): boolean => l.includes(' loop-threads ')
    return { lines: all.filter((l) => !isThreads(l)), threads: all.filter(isThreads), signal, code, fifo, dir }
  }

  it("writes the stuck thread's stack while it spins, then ends it", async () => {
    const { lines, signal } = await run('spin')
    expect(signal).toBe('SIGKILL')
    expect(lines).toHaveLength(3)
    expect(lines[0]).toMatch(/ loop-stuck 1s in JavaScript, block from \S+Z: (step|spinOnPurpose) \(child\.mjs:\d+:\d+\)/)
    expect(lines[0]).toContain('spinOnPurpose')
    expect(lines[1]).toMatch(/ loop-stuck 2s in JavaScript, block from \S+Z: .*spinOnPurpose/)
    expect(lines[2]).toMatch(/ loop-stuck 4s in JavaScript, block from \S+Z, ending the process for systemd to start it again: .*spinOnPurpose/)
  }, 30_000)

  it('names a block in the kernel by its state, its call and the file it waits on, then ends it', async () => {
    const { lines, signal, fifo } = await run('read')
    expect(signal).toBe('SIGKILL')
    expect(lines).toHaveLength(3)
    for (const l of lines) expect(l).toContain(`not in JavaScript`)
    expect(lines[0]).toMatch(/ loop-stuck 1s not in JavaScript, block from \S+Z: kernel: state=S \(sleeping\) read\(fd \d+ /)
    expect(lines[0]).toContain(fifo)
    expect(lines[2]).toMatch(/ loop-stuck 4s not in JavaScript, block from \S+Z, ending the process for systemd to start it again: kernel: /)
  }, 30_000)

  it('tries for the stack again while a block goes on, and names the function once the thread is back in JavaScript', async () => {
    const { lines, signal } = await run('wait-then-spin')
    expect(signal).toBe('SIGKILL')
    expect(lines).toHaveLength(4)
    expect(lines[0]).toMatch(/ loop-stuck 1s not in JavaScript, block from \S+Z: kernel: state=S \(sleeping\) futex/)
    // the retry at 2 s finds it in JavaScript; the one at 2.5 s has nothing more to find
    expect(lines[1]).toMatch(/ loop-stuck 2s in JavaScript, block from \S+Z: .*spinOnPurpose/)
    expect(lines[2]).toMatch(/ loop-stuck 3s in JavaScript, block from \S+Z: .*spinOnPurpose/)
    expect(lines[3]).toMatch(/ loop-stuck 4s in JavaScript, block from \S+Z, ending the process/)
    // every line names the one block by when it began
    const from = lines.map((l) => / block from (\S+Z)/.exec(l)![1])
    expect(new Set(from).size).toBe(1)
    expect(Date.parse(lines[0].slice(0, 24)) - Date.parse(from[0])).toBeGreaterThanOrEqual(1_000)
  }, 30_000)

  it('names the thread the main thread waits for, at the first line and at the last', async () => {
    const { lines, threads, signal, dir } = await run('report')
    expect(signal).toBe('SIGKILL')
    // the main thread's own line says only that it waits
    expect(lines).toHaveLength(3)
    for (const l of lines) expect(l).toMatch(/ not in JavaScript, .*: kernel: state=S \(sleeping\) futex/)
    expect(threads).toHaveLength(2)
    expect(threads[0]).toMatch(/ loop-threads 1s, block from \S+Z, [1-9]\d* at work or held: reader \d+ R.* cpu \d+\.\ds; .*idle 1 checkpoint S epoll/)
    // asleep where an idle thread sleeps, but with a child: told by itself
    expect(threads[0]).toMatch(/; resource-job \d+ S epoll\S+ ep_poll children 1 cpu /)
    expect(threads[1]).toMatch(/ loop-threads 4s, block from \S+Z, [1-9]\d* at work or held: reader \d+ R/)
    // the same thread at both, on the processor all the while
    const [first, last] = threads.map((l) => /: reader (\d+) .*? cpu ([\d.]+)s/.exec(l)!)
    expect(last[1]).toBe(first[1])
    expect(Number(last[2]) - Number(first[2])).toBeGreaterThan(1)
    // the block it belongs to, and nothing of the machine's: no path, no address
    expect(threads[0]).toContain(/block from \S+Z/.exec(lines[0])![0])
    for (const l of threads) {
      expect(l).not.toContain(dir)
      expect(l).not.toMatch(/\/|0x/)
      expect(l.length).toBeLessThan(1_700)
    }
  }, 30_000)

  it('only writes in a desktop app, and never ends it', async () => {
    const { lines, signal } = await run('desktop')
    expect(signal).toBe('SIGTERM')
    expect(lines).toHaveLength(2)
    expect(lines.join('\n')).not.toContain('ending the process')
  }, 30_000)

  it('leaves a process that was stopped alone', async () => {
    const { lines, threads, code } = await run('stop')
    expect(lines.filter((l) => l.includes('loop-stuck'))).toEqual([])
    expect(threads).toEqual([])
    expect(code).toBe(0)
  }, 30_000)
})

describe('the watchdog in a packaged app (signalStack off)', () => {
  it('sets up no inspector port for SIGUSR1, which the fuses turn off', async () => {
    const file = join(tmpdir(), `loop-watch-${process.pid}-off.log`)
    const before = process.debugPort
    const stop = startLoopWatch(() => {}, { watchdog: { file, kill: false, signalStack: false } })
    await new Promise((r) => setTimeout(r, 100))
    expect(process.debugPort).toBe(before)
    stop()
    const on = startLoopWatch(() => {}, { watchdog: { file, kill: false } })
    await new Promise((r) => setTimeout(r, 100))
    expect(process.debugPort).not.toBe(before)
    on()
    process.debugPort = before
  })
})
