import * as inspector from 'node:inspector'
import { createServer } from 'node:net'
import { Worker } from 'node:worker_threads'

/**
 * What the main thread waits in while its loop is blocked (Linux): a worker
 * reads the thread's `/proc/<pid>/task/<pid>/syscall` and `wchan` four times
 * a second while the loop's heartbeat is late, and when the loop is back the
 * stall log says `loop-blocked <ms> in <syscall> (<kernel wait>, n of m samples)`,
 * or `in JavaScript` when the thread was running, not waiting.
 *
 * Why: on 2026-11-24 the box's loop stopped for 82 s while an agent's QEMU
 * flushed the disk, and the stall log could say only that it stopped.
 * `running` and the syscall number come from /proc; the names below cover the
 * calls a stalled loop is found in on x86_64.
 *
 * The watchdog (`watchdogFor`): on 2026-12-07 the box's loop stopped for 49
 * minutes and the line above was never written, since it waits for the loop
 * to come back. So the worker writes while the loop is still stopped, at 5 s
 * and at 30 s of one unbroken block, a `loop-stuck` line: the main thread's
 * JavaScript stack, read through the inspector the worker opens for that
 * (SIGUSR1, on 127.0.0.1, closed by `process._debugEnd()` as soon as the
 * frames are read); or, when the thread is not running JavaScript or will not
 * pause, what the kernel says it does (its state, its syscall with an fd
 * argument named by its path, its wait), and once in such a block, on Linux,
 * a `native-stack` line for each waiting thread of the process: the native
 * calls it is in, as addresses the binary's own symbols name (docs/box.md,
 * "Naming a native stack"). On the box's service alone (headless,
 * started by systemd, which starts it again) it then writes a last line at
 * 120 s and kills the process, so the threads resume. A desktop app only
 * writes. A block is timed by the worker's own monotonic clock: when that
 * clock or the wall clock jumps between two of its looks (the machine slept,
 * or the whole process was stopped: SIGSTOP, a debugger), the block is
 * counted from after the jump; a debugger attached before a block began stops
 * the watchdog for that block.
 */

/** x86_64 syscall numbers the loop may wait in. */
export const SYSCALLS: Record<number, string> = {
  0: 'read', 1: 'write', 2: 'open', 3: 'close', 4: 'stat', 5: 'fstat', 6: 'lstat', 7: 'poll', 8: 'lseek',
  17: 'pread64', 18: 'pwrite64', 19: 'readv', 20: 'writev', 61: 'wait4', 74: 'fsync', 75: 'fdatasync', 76: 'truncate',
  77: 'ftruncate', 82: 'rename', 83: 'mkdir', 84: 'rmdir', 87: 'unlink', 202: 'futex', 217: 'getdents64', 232: 'epoll_wait',
  257: 'openat', 262: 'newfstatat', 263: 'unlinkat', 264: 'renameat', 281: 'epoll_pwait', 285: 'fallocate', 316: 'renameat2', 332: 'statx'
}

/** One /proc sample as a name: the syscall and its kernel wait, or JavaScript when running. */
export function sampleName(syscall: string, wchan: string): string {
  const text = syscall.trim()
  if (text === 'running') return 'JavaScript'
  const nr = Number(text.split(' ')[0])
  if (!Number.isInteger(nr) || nr < 0) return wchan && wchan !== '0' ? `the kernel (${wchan})` : 'the kernel'
  const call = SYSCALLS[nr] ?? `syscall ${nr}`
  return wchan && wchan !== '0' ? `${call} (${wchan})` : call
}

/** The stall line's words for a block's samples: the most seen first. */
export function blockLine(ms: number, samples: readonly string[], from?: number): string {
  // When the block began, as the stuck lines written during it say it: the two logs match on it.
  const head = `loop-blocked ${Math.round(ms)}ms${from ? ` from ${new Date(from).toISOString()}` : ''}`
  if (samples.length === 0) return head
  const counts = new Map<string, number>()
  for (const s of samples) counts.set(s, (counts.get(s) ?? 0) + 1)
  const ranked = [...counts].sort((a, b) => b[1] - a[1])
  const [top, n] = ranked[0]
  const rest = ranked.slice(1, 3).map(([s, k]) => `${s} ${k}`).join(', ')
  return `${head} in ${top}, ${n} of ${samples.length} samples${rest ? `; also ${rest}` : ''}`
}

export const LATE_MS = 1_000
const BEAT_MS = 100
const SAMPLE_MS = 250
const MAX_SAMPLES = 2_000
/** When an unbroken block gets a `loop-stuck` line with the main thread's stack. */
export const STUCK_STACK_AT_MS = [5_000, 30_000] as const
/** When a block with no stack yet tries for one again (a block that goes between JavaScript and disk waits is in
 *  JavaScript at some try): a line only when it gets one. */
export const STUCK_RETRY_AT_MS = [10_000, 20_000] as const
/** How long a try waits for a thread in a syscall to be back in JavaScript before it takes the kernel's word. */
const RUNNING_WAIT_MS = 1_000
/** When an unbroken block ends the process (systemd starts it again). */
export const STUCK_KILL_AT_MS = 120_000
/** A gap this long between two of the worker's own looks means the whole process did not run (or the machine slept). */
const JUMP_MS = 3_000

export interface Watchdog {
  /** The stall log, written straight from the worker (the main thread's writer is the one that is stopped). */
  file: string
  /** End the process at `killAtMs`; else the lines alone. */
  kill: boolean
  stackAtMs?: readonly number[]
  retryAtMs?: readonly number[]
  killAtMs?: number
  /**
   * Read a stuck stack by opening the inspector with SIGUSR1 (default on). Off in a packaged app: its fuses turn the
   * inspector's signal off (electron-builder.yml `enableNodeCliInspectArguments: false`, so no shell can open a
   * debugger into the process that holds the window's secret), and a SIGUSR1 nothing listens for could end the app.
   * The kernel's line is still written.
   */
  signalStack?: boolean
}

/**
 * Whether this process gets the watchdog, and whether it may end the process.
 *   - The box's service: headless (`TEMP_CODE_HEADLESS=1`, headless.ts `isHeadless`), started by systemd
 *     (`INVOCATION_ID`; its unit has `Restart=always`), on the prod data dir: the lines, and the exit at 120 s.
 *   - A desktop app on its prod data (his Mac, a PC): the lines only, never the exit; nothing restarts it.
 *   - A dev, test or proof instance: nothing.
 * `TEMP_CODE_LOOP_WATCHDOG` overrides: `0` none, `1` the lines, `kill` the lines and the exit.
 */
export function watchdogFor(o: { prodData: boolean; headless: boolean; env: Record<string, string | undefined> }): { kill: boolean } | null {
  const asked = o.env.TEMP_CODE_LOOP_WATCHDOG
  if (asked === '0') return null
  if (asked === '1') return { kill: false }
  if (asked === 'kill') return { kill: true }
  if (!o.prodData || o.env.NODE_ENV === 'test') return null
  return { kill: o.headless && !!o.env.INVOCATION_ID }
}

/** Syscalls whose first argument is a file descriptor: the stuck line names the file it is. */
const FD_SYSCALLS = [0, 1, 3, 5, 8, 16, 17, 18, 19, 20, 72, 73, 74, 75, 77, 217, 232, 281, 285]

const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads')
const { readFileSync, readlinkSync, appendFileSync, openSync, readSync, closeSync, readdirSync } = require('node:fs')
const { beat, pid, lateMs, sampleMs, maxSamples, watchdog, jumpMs, syscalls, fdSyscalls, runningWaitMs } = workerData
// The marks of one block, in order: a line, a retry for a stack, the end.
const marks = watchdog ? [...watchdog.stackAt.map((at) => ({ at, kind: 'line' })), ...watchdog.retryAt.map((at) => ({ at, kind: 'retry' })), ...(watchdog.kill ? [{ at: watchdog.killAt, kind: 'kill' }] : [])].sort((a, b) => a.at - b.at) : []
const linux = process.platform === 'linux'
const at = new Float64Array(beat)
const base = '/proc/' + pid + '/task/' + pid + '/'
const read = (f) => { try { return readFileSync(base + f, 'utf8') } catch { return '' } }
let since = 0
let samples = []
// The watchdog's own count of one unbroken block, on this thread's clocks.
let lastMono = performance.now()
let lastWall = Date.now()
let blockFrom = 0
let stage = 0
let busy = false
let opened = false
let port = 0
let debuggerBefore = false
parentPort.on('message', (m) => { if (m && m.port) port = m.port })
const line = (text) => { try { appendFileSync(watchdog.file, new Date().toISOString() + ' ' + text + '\\n') } catch {} }
const STATES = { R: 'running', S: 'sleeping', D: 'disk sleep', T: 'stopped', t: 'traced', Z: 'zombie' }
// What the kernel says the main thread does, readable by this user without root.
function kernel() {
  if (!linux) return 'no kernel view on ' + process.platform
  const stat = read('stat')
  const state = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0] || '?'
  const raw = read('syscall').trim()
  const wchan = read('wchan').trim()
  // In no syscall yet asleep on the disk: a page of its memory being read back in (memory short, pages evicted).
  let call = raw === 'running' && state === 'D' ? 'a page fault' : raw || '?'
  if (raw && raw !== 'running') {
    const parts = raw.split(' ')
    const nr = Number(parts[0])
    call = (syscalls[nr] || 'syscall ' + parts[0])
    if (fdSyscalls.includes(nr)) {
      const fd = parseInt(parts[1], 16)
      let path = ''
      try { path = readlinkSync('/proc/' + pid + '/fd/' + fd) } catch {}
      call += '(fd ' + fd + (path ? ' ' + path : '') + ')'
    } else call += '(' + parts.slice(1, 3).join(', ') + ')'
  }
  return 'kernel: state=' + state + ' (' + (STATES[state] || '?') + ') ' + call + (wchan && wchan !== '0' ? ' wait=' + wchan : '')
}
// The native calls each waiting thread is in, as return addresses off its stack: this thread shares the process, so it may
// read its memory where no other process may. A word counts when it points right after a call instruction in a mapped
// file, so a few are left over from calls that have ended. The addresses are the file's own, as its symbols name them.
function native() {
  if (!linux || process.arch !== 'x64') return
  let mem
  try {
    const own = Number(readlinkSync('/proc/thread-self').split('/').pop())
    const maps = readFileSync('/proc/' + pid + '/maps', 'utf8').split('\\n').map((l) => /^(\\w+)-(\\w+) (\\S+) (\\w+) \\S+ \\d+ *(.*)$/.exec(l)).filter(Boolean)
      .map((m) => ({ from: parseInt(m[1], 16), to: parseInt(m[2], 16), code: m[3][2] === 'x', at: parseInt(m[4], 16), path: m[5] }))
    const base = new Map()
    for (const m of maps) if (m.path[0] === '/' && m.at === 0 && !base.has(m.path)) base.set(m.path, m.from)
    const code = maps.filter((m) => m.code && base.has(m.path))
    mem = openSync('/proc/' + pid + '/mem', 'r')
    const before = Buffer.alloc(7)
    const called = (a) => {
      if (readSync(mem, before, 0, 7, a - 7) < 7) return false
      const near = (i) => before[i] === 0xff && (before[i + 1] & 0x38) === 0x10
      return before[2] === 0xe8 || near(5) || near(4) || near(3) || near(1) || near(0)
    }
    const calls = (sp, bytes, most) => {
      const room = maps.find((m) => sp >= m.from && sp < m.to)
      if (!room) return ''
      const stack = Buffer.alloc(Math.min(bytes, room.to - sp) & ~7)
      const got = readSync(mem, stack, 0, stack.length, sp)
      const out = []
      for (let i = 0; i + 8 <= got && out.length < most; i += 8) {
        const a = Number(stack.readBigUInt64LE(i))
        const m = code.find((c) => a > c.from + 7 && a < c.to)
        if (m && called(a)) out.push(m.path.split('/').pop() + '+0x' + (a - base.get(m.path)).toString(16))
      }
      return out.join(' ')
    }
    const same = new Map()
    const say = (text) => same.set(text, (same.get(text) || 0) + 1)
    let left = readdirSync('/proc/' + pid + '/task')
    // A thread that runs has no stack to read: it is looked at again for a fifth of a second (a long database read goes
    // in and out of the kernel), and one that runs on is named as running.
    for (let look = 0; left.length && look < 40; look++) {
      if (look) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
      left = left.filter((tid) => {
        try {
          const dir = '/proc/' + pid + '/task/' + tid + '/'
          const raw = readFileSync(dir + 'syscall', 'utf8').trim().split(' ')
          const main = tid === String(pid)
          const who = main ? 'the main thread' : readFileSync(dir + 'comm', 'utf8').trim()
          if (raw.length >= 9) say(who + ' in ' + (syscalls[Number(raw[0])] || 'syscall ' + raw[0]) + ': ' + calls(parseInt(raw[7], 16), main ? 65536 : 8192, main ? 80 : 24))
          else if (look === 39 && Number(tid) !== own) say(who + ' running')
          return raw.length < 9
        } catch {
          return false
        }
      })
      // Written look by look: the process may end, or the block with it, before the last.
      for (const [text, n] of same) line('native-stack ' + (n > 1 ? n + ' threads, ' : '') + text)
      same.clear()
    }
  } catch {
  } finally {
    if (mem !== undefined) closeSync(mem)
  }
}
const name = (f, urls) => (f.functionName || '(anonymous)') + ' (' + ((f.url || urls.get(f.location.scriptId) || '').split('/').pop() || '?') + ':' + (f.location.lineNumber + 1) + ':' + ((f.location.columnNumber || 0) + 1) + ')'
// The main thread's JavaScript stack: the inspector's own socket pauses a thread that runs JavaScript (a message
// posted to it from this thread waits for its loop), gives the paused frames, and is closed at once after them.
// Null when it cannot be read: no signal to open the inspector with (Windows), no port, or no pause in 2 s.
async function stack() {
  if (!port || process.platform === 'win32') return null
  try {
    if (!opened) { process.kill(pid, 'SIGUSR1'); opened = true }
    let list = null
    for (let i = 0; i < 20 && !list; i++) {
      await new Promise((r) => setTimeout(r, 100))
      try { list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json() } catch {}
    }
    const target = list && list[0] && list[0].webSocketDebuggerUrl
    if (!target) return null
    return await new Promise((resolve) => {
      const ws = new WebSocket(target)
      let id = 0
      const send = (method, params) => ws.send(JSON.stringify({ id: ++id, method, params }))
      // The inspector closes with the socket's last word: it stays open only while a stack is read.
      const close = () => { try { send('Runtime.evaluate', { expression: 'process._debugEnd()' }) } catch {} opened = false }
      const done = (frames) => { clearTimeout(timer); setTimeout(() => { try { ws.close() } catch {} }, 100); resolve(frames) }
      const timer = setTimeout(() => { close(); done(null) }, 2000)
      ws.onerror = () => done(null)
      ws.onopen = () => { send('Debugger.enable'); send('Debugger.pause') }
      // A paused frame names its script by id; the scripts' names come as the debugger is enabled.
      const urls = new Map()
      ws.onmessage = (ev) => {
        let m
        try { m = JSON.parse(String(ev.data)) } catch { return }
        if (m.method === 'Debugger.scriptParsed') urls.set(m.params.scriptId, m.params.url)
        if (m.method !== 'Debugger.paused') return
        const frames = m.params.callFrames.slice(0, 16).map((f) => name(f, urls)).join(' < ')
        send('Debugger.resume')
        send('Debugger.disable')
        close()
        done(frames)
      }
    })
  } catch {
    return null
  }
}
// Whether the block has had its stack written: a retry is for a block with none.
let named = false
// The thread back in JavaScript within the wait (a block between JavaScript and disk waits), or still in a syscall.
async function running() {
  if (!linux) return true
  const end = performance.now() + runningWaitMs
  for (;;) {
    if (read('syscall').trim() === 'running') return true
    if (performance.now() >= end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
async function stuck(mark) {
  busy = true
  try {
    if (mark.kind === 'retry' && named) return
    const last = mark.kind === 'kill'
    const head = 'loop-stuck ' + Math.round(mark.at / 1000) + 's '
    const tail = ', block from ' + new Date(since).toISOString() + (last ? ', ending the process for systemd to start it again' : '')
    // A thread in a syscall is no thread to pause: the kernel's word alone, and no port opened.
    const inJs = await running()
    const frames = inJs ? await stack() : null
    if (frames) {
      named = true
      line(head + 'in JavaScript' + tail + ': ' + frames)
    } else if (mark.kind !== 'retry') line(head + 'not in JavaScript' + (inJs ? ' (no pause in 2 s)' : '') + tail + ': ' + kernel())
    // Once in a block, at its first line: the threads that would have to answer the main one are in it too.
    if (!frames && mark === marks[0]) native()
    if (last) process.kill(pid, 'SIGKILL')
  } finally {
    busy = false
  }
}
setInterval(() => {
  const mono = performance.now()
  const wall = Date.now()
  // This thread did not run either (the process was stopped, or the machine slept): no block is counted across it.
  const jumped = mono - lastMono > jumpMs || Math.abs((wall - lastWall) - (mono - lastMono)) > jumpMs
  lastMono = mono
  lastWall = wall
  const last = at[0]
  const late = wall - last
  if (late > lateMs && !jumped) {
    if (!since) { since = last; samples = [] }
    if (linux && samples.length < maxSamples) samples.push([read('syscall'), read('wchan')])
    if (watchdog) {
      if (!blockFrom) { blockFrom = mono; stage = 0; named = false; debuggerBefore = at[1] === 1 }
      const held = mono - blockFrom
      if (!busy && !debuggerBefore && stage < marks.length && held + lateMs >= marks[stage].at) {
        stage++
        void stuck(marks[stage - 1])
      }
    }
  } else if (late > lateMs) {
    // Counted from after the jump.
    blockFrom = 0
  } else {
    if (since && linux) parentPort.postMessage({ ms: last - since, from: since, samples, opened })
    opened = false
    since = 0
    samples = []
    blockFrom = 0
  }
}, sampleMs)
`

/** Starts the watch beside the main thread (Linux only); the return stops it. */
export function startLoopWatch(log: (line: string) => void, o: { lateMs?: number; watchdog?: Watchdog | null } = {}): () => void {
  // The block's samples are Linux's (/proc); the watchdog runs wherever it is given.
  if (process.platform !== 'linux' && !o.watchdog) return () => {}
  const beat = new SharedArrayBuffer(16)
  const at = new Float64Array(beat)
  at[0] = Date.now()
  const dog = o.watchdog ?? null
  // at[1]: a debugger is attached (a block under a breakpoint is no hang). The worker's own inspector is open only
  // while a stack is read; should its close fail, it goes when the loop is back (below).
  const timer = setInterval(() => {
    at[0] = Date.now()
    if (dog) at[1] = inspector.url() ? 1 : 0
  }, BEAT_MS)
  timer.unref()
  let worker: Worker
  try {
    worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: {
        beat,
        pid: process.pid,
        lateMs: o.lateMs ?? LATE_MS,
        sampleMs: SAMPLE_MS,
        maxSamples: MAX_SAMPLES,
        jumpMs: JUMP_MS,
        syscalls: SYSCALLS,
        fdSyscalls: FD_SYSCALLS,
        runningWaitMs: RUNNING_WAIT_MS,
        watchdog: dog ? { file: dog.file, kill: dog.kill, stackAt: [...(dog.stackAtMs ?? STUCK_STACK_AT_MS)], retryAt: [...(dog.retryAtMs ?? STUCK_RETRY_AT_MS)], killAt: dog.killAtMs ?? STUCK_KILL_AT_MS } : null
      }
    })
  } catch {
    clearInterval(timer)
    return () => {}
  }
  worker.unref()
  worker.on('message', (m: { ms: number; from?: number; samples: [string, string][]; opened?: boolean }) => {
    log(blockLine(m.ms, m.samples.map(([s, w]) => sampleName(s, w)), m.from))
    // The inspector the watchdog opened during the block goes with it.
    if (m.opened) {
      try {
        inspector.close()
      } catch {
        // already closed
      }
    }
  })
  worker.on('error', () => {})
  if (dog && dog.signalStack !== false) {
    // The port SIGUSR1 opens the inspector on: a free one of this machine's, so two instances never share one.
    const probe = createServer()
    probe.unref()
    probe.on('error', () => undefined)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close()
      if (address && typeof address === 'object') {
        process.debugPort = address.port
        worker.postMessage({ port: address.port })
      }
    })
  }
  return () => {
    clearInterval(timer)
    void worker.terminate()
  }
}
