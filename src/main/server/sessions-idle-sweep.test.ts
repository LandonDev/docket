import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { IDLE_DISPOSE_MS, IDLE_SWEEP_EVERY_MS, SessionRegistry } from './sessions'
import type { Scan } from './threadPorts'
import type { DriverCtx } from './drivers/types'
import type { AgentEvent } from '../../shared/events'

/**
 * The idle sweep: two minutes by default, a driver's own time where it sets
 * one (Pi's 30), every 20 s, and never a harness whose tree serves a port.
 */
const { emits, disposed, fakeDriver } = vi.hoisted(() => {
  const emits = new Map<string, (e: AgentEvent) => void>()
  const disposed: string[] = []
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
        interrupt: () => {},
        pid: () => pid,
        dispose: async () => {
          disposed.push(sid)
        }
      }
    }
  })
  return { emits, disposed, fakeDriver }
})
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: { claude: fakeDriver('claude'), pi: fakeDriver('pi', 30 * 60_000) }
}))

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

it('puts an idle harness down after two minutes, a Pi one after thirty', async () => {
  expect(IDLE_DISPOSE_MS).toBe(2 * 60_000)
  const claude = await idle('claude')
  const pi = await idle('pi')
  const t0 = Date.now()
  expect(await registry.sweepIdle(t0 + 60_000)).toEqual([])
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
    ])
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
  expect(await registry.sweepIdle(t0 + 11 * 60_000)).toEqual([])
  expect(await registry.sweepIdle(t0 + 13 * 60_000)).toEqual([id])
})
