import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { IDLE_DISPOSE_MS, IDLE_SWEEP_EVERY_MS, SessionRegistry, WATCH_PARK_MS, WORK_HOLD_MS } from './sessions'
import type { Scan } from './threadPorts'
import { isHeadless } from '../headless'
import type { DriverCtx } from './drivers/types'
import type { AgentEvent } from '../../shared/events'

/**
 * The idle sweep: two minutes by default, a driver's own time where it sets
 * one (Pi's 30), every 20 s, and never a harness whose tree serves a port or
 * that still has work under it; the queue's reclaim keeps the same ones.
 */
const { emits, disposed, loud, tasks, fakeDriver } = vi.hoisted(() => {
  const emits = new Map<string, (e: AgentEvent) => void>()
  const disposed: string[] = []
  // Threads whose harness still holds something of their own (DriverHandle.quiet false).
  const loud = new Set<string>()
  // Threads whose driver still lists a task of theirs (DriverHandle.holdsHarness).
  const tasks = new Set<string>()
  let nextPid = 1000
  const fakeDriver = (id: string, idleDisposeMs?: number) => ({
    id,
    idleDisposeMs,
    start: async (ctx: DriverCtx) => {
      const sid = ctx.session.id
      emits.set(sid, ctx.emit)
      const pid = (nextPid += 10)
      return {
        send: async () => {
          ctx.emit({ type: 'status', status: 'running' })
        },
        alive: () => true,
        quiet: () => !loud.has(sid),
        holdsHarness: () => tasks.has(sid),
        interrupt: () => {},
        pid: () => pid,
        dispose: async () => {
          disposed.push(sid)
        }
      }
    }
  })
  return { emits, disposed, loud, tasks, fakeDriver }
})
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: { claude: fakeDriver('claude'), pi: fakeDriver('pi', 30 * 60_000) }
}))

/** The box (headless Linux) and macOS put idle harnesses down after one minute and park after one; Windows/desktop Linux after two and 1.5. */
const COMPACT = (process.platform === 'linux' && isHeadless()) || process.platform === 'darwin'

let root: string
let db: ReturnType<typeof openDb>
let registry: SessionRegistry
let scan: Scan
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-idle-sweep-'))
  db = openDb(join(root, 'test.db'))
  registry = new SessionRegistry(new Store(db))
  scan = { listeners: [], parents: new Map(), args: new Map() }
  registry.idleScan = async () => scan
  emits.clear()
  disposed.length = 0
  loud.clear()
  tasks.clear()
})
afterEach(async () => {
  vi.useRealTimers()
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20))

/** A session with a live harness that has just gone idle. */
async function idle(provider: 'claude' | 'pi'): Promise<string> {
  const s = await registry.create({ cwd: root, provider })
  await registry.send(s.id, 'go')
  await settle()
  emits.get(s.id)!({ type: 'status', status: 'idle' })
  await settle()
  return s.id
}

it('puts an idle harness down after one minute on the box and Macs (two elsewhere), a Pi one after thirty', async () => {
  expect(IDLE_DISPOSE_MS).toBe(COMPACT ? 60_000 : 2 * 60_000)
  const claude = await idle('claude')
  const pi = await idle('pi')
  const t0 = Date.now()
  expect(await registry.sweepIdle(t0 + 30_000)).toEqual([])
  expect(await registry.sweepIdle(t0 + IDLE_DISPOSE_MS + 1_000)).toEqual([claude])
  await settle()
  expect(disposed).toEqual([claude])
  expect(await registry.sweepIdle(t0 + 29 * 60_000)).toEqual([])
  expect(await registry.sweepIdle(t0 + 31 * 60_000)).toEqual([pi])
  // the session stays listed; only its harness went
  expect(registry.get(claude)?.status).toBe('idle')
})

it('sweeps every 20 seconds', async () => {
  expect(IDLE_SWEEP_EVERY_MS).toBe(20_000)
  const id = await idle('claude')
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  vi.setSystemTime(Date.now())
  registry.startIdleSweep()
  await vi.advanceTimersByTimeAsync(IDLE_DISPOSE_MS - IDLE_SWEEP_EVERY_MS)
  expect(disposed).toEqual([])
  await vi.advanceTimersByTimeAsync(2 * IDLE_SWEEP_EVERY_MS)
  expect(disposed).toEqual([id])
})

it('keeps a harness whose tree listens on a dev server port, and frees it once the server is gone', async () => {
  const id = await idle('claude')
  const pid = registry.harnessPid(id)!
  // harness → sh → node (vite on 5173)
  scan = {
    listeners: [{ pid: pid + 2, port: 5173, address: '127.0.0.1', command: 'node' }],
    parents: new Map([
      [pid + 1, pid],
      [pid + 2, pid + 1]
    ]),
    args: new Map([[pid + 2, 'node node_modules/.bin/vite']])
  }
  const later = Date.now() + IDLE_DISPOSE_MS + 1_000
  expect(await registry.sweepIdle(later)).toEqual([])
  scan = { listeners: [], parents: new Map(), args: new Map() }
  expect(await registry.sweepIdle(later)).toEqual([id])
})

it("does not count the harness's own port, a port outside its tree, or a test runner's", async () => {
  const id = await idle('claude')
  const pid = registry.harnessPid(id)!
  scan = {
    listeners: [
      { pid, port: 45_000, address: '127.0.0.1', command: 'claude' },
      { pid: 1, port: 3000, address: '127.0.0.1', command: 'node' },
      { pid: pid + 2, port: 5174, address: '127.0.0.1', command: 'node' }
    ],
    parents: new Map([
      [pid + 1, pid],
      [pid + 2, pid + 1]
    ]),
    args: new Map([
      [pid + 1, 'bun x vitest run'],
      [pid + 2, 'node vite']
    ]),
    // as old as the harness: the port rule alone is asked
    started: new Map([[pid, 0], [pid + 1, 0], [pid + 2, 0]])
  }
  expect(await registry.sweepIdle(Date.now() + IDLE_DISPOSE_MS + 1_000)).toEqual([id])
})

it('frees as before when the scan fails', async () => {
  const id = await idle('claude')
  registry.idleScan = async () => {
    throw new Error('no ss')
  }
  expect(await registry.sweepIdle(Date.now() + IDLE_DISPOSE_MS + 1_000)).toEqual([id])
})

it('leaves a watching thread alone however long it waits', async () => {
  const s = await registry.create({ cwd: root, provider: 'claude' })
  await registry.send(s.id, 'go')
  await settle()
  emits.get(s.id)!({ type: 'background-tasks', tasks: ['deploy'] })
  emits.get(s.id)!({ type: 'status', status: 'watching' })
  expect(await registry.sweepIdle(Date.now() + 24 * 60 * 60_000)).toEqual([])
  expect(disposed).toEqual([])
})

it('keeps a harness that ran a turn while the scan was out, and one booted ahead of a send', async () => {
  const id = await idle('claude')
  const t0 = Date.now()
  registry.idleScan = async () => {
    await registry.send(id, 'again')
    await settle()
    emits.get(id)!({ type: 'status', status: 'idle' })
    return scan
  }
  expect(await registry.sweepIdle(t0 + IDLE_DISPOSE_MS + 1_000)).toEqual([])
  registry.idleScan = async () => scan
  expect(await registry.sweepIdle(Date.now() + IDLE_DISPOSE_MS + 1_000)).toEqual([id])
  await settle()
  // focusBoot: the old thread's harness up again before his send, counted from that boot
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(t0 + 10 * 60_000)
  expect(registry.focusBoot(registry.get(id)!)).toBe(true)
  await settle()
  expect(await registry.sweepIdle(t0 + 10 * 60_000 + 30_000)).toEqual([])
  expect(await registry.sweepIdle(t0 + 13 * 60_000)).toEqual([id])
})

/** A session with a live harness watching on the host alone (its batch, a subagent): no task of its own. */
async function watching(): Promise<string> {
  const s = await registry.create({ cwd: root, provider: 'claude' })
  await registry.send(s.id, 'go')
  await settle()
  emits.get(s.id)!({ type: 'status', status: 'watching' })
  await settle()
  return s.id
}

it('parks a quiet watching harness after its time, the row still watching, and the slot freed', async () => {
  expect(WATCH_PARK_MS).toBe(COMPACT ? 60_000 : 90_000)
  const id = await watching()
  const t0 = Date.now()
  expect(await registry.sweepIdle(t0 + 30_000)).toEqual([])
  expect(await registry.sweepIdle(t0 + WATCH_PARK_MS + 1_000)).toEqual([id])
  await settle()
  expect(disposed).toEqual([id])
  expect(registry.parked.has(id)).toBe(true)
  expect(registry.get(id)?.status).toBe('watching')
  expect(registry.harnessPid(id)).toBeNull()
  // the liveness sweep and the gone-harness settle leave a parked row as it is
  expect(registry.sweepLiveness(0, Date.now())).toEqual([])
  expect(registry.sweepLiveness(0, Date.now() + 60_000)).toEqual([])
  expect(registry.settleGoneHarness(id)).toBe(false)
  expect(registry.get(id)?.status).toBe('watching')
})

it('keeps a watching harness that is not quiet, holds tasks of its own, or has work below it', async () => {
  const later = (): number => Date.now() + WATCH_PARK_MS + 1_000
  const busy = await watching()
  loud.add(busy)
  expect(await registry.sweepIdle(later())).toEqual([])
  loud.clear()

  emits.get(busy)!({ type: 'background-tasks', tasks: ['deploy'] })
  expect(await registry.sweepIdle(later())).toEqual([])
  emits.get(busy)!({ type: 'background-tasks', tasks: [] })

  // a command the agent left running, started well after the harness booted
  const pid = registry.harnessPid(busy)!
  scan = { listeners: [], parents: new Map([[pid + 1, pid]]), args: new Map(), started: new Map([[pid, 1_000], [pid + 1, 1_000 + 60_000]]) }
  expect(await registry.sweepIdle(later())).toEqual([])
  // an MCP server the harness started at its boot is its own, not the agent's
  scan = { listeners: [], parents: new Map([[pid + 1, pid]]), args: new Map(), started: new Map([[pid, 1_000], [pid + 1, 2_000]]) }
  expect(await registry.sweepIdle(later())).toEqual([busy])
})

it('keeps a watching harness whose tree listens on a port, or when the scan fails', async () => {
  const id = await watching()
  const pid = registry.harnessPid(id)!
  scan = {
    listeners: [{ pid: pid + 1, port: 5173, address: '127.0.0.1', command: 'node' }],
    parents: new Map([[pid + 1, pid]]),
    args: new Map([[pid + 1, 'node vite']])
  }
  expect(await registry.sweepIdle(Date.now() + WATCH_PARK_MS + 1_000)).toEqual([])
  registry.idleScan = async () => {
    throw new Error('no ss')
  }
  expect(await registry.sweepIdle(Date.now() + WATCH_PARK_MS + 1_000)).toEqual([])
  expect(registry.parked.has(id)).toBe(false)
})

it('wakes a parked thread through a fresh harness, and it is no longer parked', async () => {
  const id = await watching()
  expect(await registry.sweepIdle(Date.now() + WATCH_PARK_MS + 1_000)).toEqual([id])
  await settle()
  await registry.send(id, 'report in')
  await settle()
  expect(registry.harnessPid(id)).not.toBeNull()
  expect(registry.parked.has(id)).toBe(false)
  expect(registry.get(id)?.status).toBe('running')
})

/** A command the agent left running below the harness, started well after it booted. */
const commandBelow = (pid: number): Scan => ({ listeners: [], parents: new Map([[pid + 1, pid]]), args: new Map(), started: new Map([[pid, 1_000], [pid + 1, 61_000]]) })
/** An MCP server the harness started at its own boot. */
const serverBelow = (pid: number): Scan => ({ listeners: [], parents: new Map([[pid + 1, pid]]), args: new Map(), started: new Map([[pid, 1_000], [pid + 1, 2_000]]) })

it('the sweep keeps an idle harness with a task or a command under it, and of five frees the three with nothing alive on time', async () => {
  const ids = [await idle('claude'), await idle('claude'), await idle('claude'), await idle('claude'), await idle('claude')]
  const [task, command, server] = ids as [string, string, string]
  tasks.add(task)
  const below = [commandBelow(registry.harnessPid(command)!), serverBelow(registry.harnessPid(server)!)]
  scan = { listeners: [], parents: new Map(below.flatMap((s) => [...s.parents])), args: new Map(), started: new Map(below.flatMap((s) => [...s.started!])) }
  const at = Date.now() + IDLE_DISPOSE_MS + 1_000
  expect((await registry.sweepIdle(at)).sort()).toEqual(ids.slice(2).sort())
  // The CLI reported the task ended; the command is done.
  tasks.clear()
  scan = serverBelow(registry.harnessPid(command)!)
  expect((await registry.sweepIdle(at)).sort()).toEqual([task, command].sort())
})

it('a command no task names holds an idle harness for half an hour, never for good', async () => {
  const id = await idle('claude')
  const t0 = Date.now()
  scan = commandBelow(registry.harnessPid(id)!)
  expect(await registry.sweepIdle(t0 + WORK_HOLD_MS - 1_000)).toEqual([])
  expect(await registry.sweepIdle(t0 + WORK_HOLD_MS + 1_000)).toEqual([id])
})

it("the queue's reclaim keeps an idle harness with a task or a command under it, and takes one with nothing alive the moment its grace is up", async () => {
  const [task, command, empty] = [await idle('claude'), await idle('claude'), await idle('claude')]
  tasks.add(task)
  scan = commandBelow(registry.harnessPid(command)!)
  let looks = 0
  registry.idleScan = async () => {
    looks++
    return scan
  }
  const t0 = Date.now()
  // Inside the grace: one look below, for every idle harness.
  expect(registry.reclaimIdle(5, t0).freed).toBe(0)
  await settle()
  // The grace is up: the empty one goes, with no wait of its own; the command is looked for again in a few seconds.
  const up = registry.reclaimIdle(5, t0 + registry.reclaimGraceMs)
  expect(disposed).toEqual([empty])
  expect(up.freed).toBe(1)
  expect(looks).toBe(1)
  expect(registry.reclaimIdle(5, t0 + registry.reclaimGraceMs).nextAt).toBeGreaterThan(t0)
  // The command ended: the next look frees its harness.
  scan = { listeners: [], parents: new Map(), args: new Map() }
  registry.reclaimIdle(5, t0 + 10_000)
  await settle()
  expect(registry.reclaimIdle(5, t0 + 10_000).freed).toBe(1)
  // The task ended.
  tasks.clear()
  registry.reclaimIdle(5, t0 + 10_000)
  await settle()
  expect(registry.reclaimIdle(5, t0 + 10_000).freed).toBe(1)
  expect(disposed).toEqual([empty, command, task])
})

it('the reclaim takes an idle harness when the scan fails, and one whose command has run on past its half hour', async () => {
  const id = await idle('claude')
  registry.idleScan = async () => {
    throw new Error('no ps')
  }
  registry.reclaimIdle(1, Date.now() + 10_000)
  await settle()
  expect(registry.reclaimIdle(1, Date.now() + 10_000).freed).toBe(1)
  const old = await idle('claude')
  scan = commandBelow(registry.harnessPid(old)!)
  registry.idleScan = async () => scan
  registry.reclaimIdle(1, Date.now() + 10_000)
  await settle()
  expect(registry.reclaimIdle(1, Date.now() + 10_000).freed).toBe(0)
  expect(registry.reclaimIdle(1, Date.now() + WORK_HOLD_MS + 1_000).freed).toBe(1)
  expect(disposed).toEqual([id, old])
})
