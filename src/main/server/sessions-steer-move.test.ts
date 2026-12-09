import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { cancelMirrors } from './mirror'
import { orchSendToAgent, setOrchestrationRegistry } from './orchestration'
import type { DriverCtx, DriverHandle } from './drivers/types'
import { STEER_MOVE_FLOOR_MS } from './steerMove'
import type { AgentEvent } from '../../shared/events'

/**
 * A steer moves the running call to the background (steerMove.ts), on a real
 * registry with a fake driver: the steer is handed to the harness first, then
 * each shell command or subagent past the floor is moved through the handle,
 * the process guard told before the harness and told again when the harness
 * moved nothing; a call under the floor moves when it gets there, and only
 * while the steer is still unread.
 */
const emits = new Map<string, (e: AgentEvent) => void>()
/** Everything the registry did to the harness and the guard, in order. */
let log: string[]
const knobs: { moves: boolean | 'throws'; canMove: boolean; needsSteerId: boolean } = { moves: true, canMove: true, needsSteerId: false }

vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx): Promise<DriverHandle> => {
        emits.set(ctx.session.id, ctx.emit)
        return {
          confirmsSteers: true,
          send: async (text: string, _files?: unknown, opts?: { steerId?: string }) => {
            // As Muse: a send into the live turn without a steer id is not taken there.
            if (knobs.needsSteerId && !opts?.steerId && log.includes('send')) throw new Error('turn still running')
            log.push(text.startsWith('<user-steer>') ? 'steer' : text.includes('<master-message') ? `master steer=${!!opts?.steerId}` : 'send')
            ctx.emit({ type: 'status', status: 'running' })
          },
          ...(knobs.canMove
            ? {
                backgroundCall: async (callId: string) => {
                  log.push(`move ${callId}`)
                  if (knobs.moves === 'throws') throw new Error('background tasks are disabled')
                  return knobs.moves
                }
              }
            : {}),
          interrupt: () => {},
          alive: () => true,
          dispose: async () => {}
        }
      }
    }
  }
}))

let root: string
let db: ReturnType<typeof openDb>
let registry: SessionRegistry
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-steer-move-'))
  db = openDb(join(root, 'test.db'))
  registry = new SessionRegistry(new Store(db))
  setOrchestrationRegistry(registry)
  registry.callSpare = { spare: (callId) => void log.push(`spare ${callId}`), settled: (_id, callId, moved) => void (moved || log.push(`unspare ${callId}`)) }
  emits.clear()
  log = []
  Object.assign(knobs, { moves: true, canMove: true, needsSteerId: false })
})
afterEach(async () => {
  vi.useRealTimers()
  cancelMirrors()
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const settle = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))
const emit = (id: string, e: AgentEvent): void => emits.get(id)!(e)
const bash = (callId: string, input: Record<string, unknown> = { command: 'sleep 90' }): AgentEvent => ({ type: 'tool-call', callId, name: 'Bash', input })
const lastSteer = (id: string): string => (registry.eventsAfter(id, 0).filter((r) => r.event.type === 'user-text').at(-1)!.event as Extract<AgentEvent, { type: 'user-text' }>).steerId!

/** A thread mid-turn, on a clock the test moves. */
async function running(): Promise<string> {
  const s = await registry.create({ cwd: root, provider: 'claude', title: 'T' })
  await registry.send(s.id, 'go')
  await settle()
  log = []
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  return s.id
}
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

it('a steer into a command past the floor: the harness gets the steer, the guard is told, then the call moves', async () => {
  const id = await running()
  emit(id, bash('c1'))
  await pass(STEER_MOVE_FLOOR_MS + 1_000)
  expect(registry.queueAdd(id, 'status?', { steer: true }).kind).toBe('steered')
  await pass(10)
  expect(log).toEqual(['steer', 'spare c1', 'move c1'])
})

it('a command under the floor is left to end by itself, and moves when it gets there with the steer still unread', async () => {
  const id = await running()
  emit(id, bash('c1'))
  await pass(2_000)
  registry.queueAdd(id, 'status?', { steer: true })
  await pass(STEER_MOVE_FLOOR_MS - 2_000 - 100)
  expect(log).toEqual(['steer'])
  await pass(200)
  expect(log).toEqual(['steer', 'spare c1', 'move c1'])
  // Asked once: nothing more while it stays open.
  await pass(60_000)
  expect(log).toHaveLength(3)
})

it('a command that ends under the floor, or a steer the model read meanwhile, moves nothing', async () => {
  const id = await running()
  emit(id, bash('c1'))
  await pass(1_000)
  registry.queueAdd(id, 'status?', { steer: true })
  await pass(10)
  emit(id, { type: 'tool-result', callId: 'c1', output: 'done', isError: false })
  await pass(60_000)
  expect(log).toEqual(['steer'])
  // The next command starts with the steer read: it stays in the foreground.
  emit(id, { type: 'steer', steerId: lastSteer(id), state: 'received', how: 'in-turn' })
  emit(id, bash('c2'))
  await pass(60_000)
  expect(log).toEqual(['steer'])
})

it('a command the model starts before it reads the steer moves once it reaches the floor', async () => {
  const id = await running()
  registry.queueAdd(id, 'status?', { steer: true })
  await pass(10)
  emit(id, bash('c1'))
  await pass(STEER_MOVE_FLOOR_MS - 100)
  expect(log).toEqual(['steer'])
  await pass(200)
  expect(log).toEqual(['steer', 'spare c1', 'move c1'])
})

it('a call the harness would not move, or could not, is handed back to the guard', async () => {
  const id = await running()
  knobs.moves = false
  emit(id, bash('c1'))
  await pass(STEER_MOVE_FLOOR_MS)
  registry.queueAdd(id, 'status?', { steer: true })
  await pass(10)
  expect(log).toEqual(['steer', 'spare c1', 'move c1', 'unspare c1'])
  knobs.moves = 'throws'
  emit(id, bash('c2'))
  await pass(STEER_MOVE_FLOOR_MS)
  expect(log.slice(4)).toEqual(['spare c2', 'move c2', 'unspare c2'])
})

it('an app tool, a backgrounded command and a subagent\'s own command stay where they are', async () => {
  const id = await running()
  emit(id, { type: 'tool-call', callId: 'g', name: 'mcp__app__batch_gate', input: {} })
  emit(id, bash('bg', { command: 'bun run dev', run_in_background: true }))
  emit(id, { ...bash('n'), parentCallId: 'agent-1' } as AgentEvent)
  await pass(STEER_MOVE_FLOOR_MS)
  registry.queueAdd(id, 'status?', { steer: true })
  await pass(60_000)
  expect(log).toEqual(['steer'])
})

it('a paused thread, and one whose harness was dropped, moves nothing when the timer comes due', async () => {
  const id = await running()
  emit(id, bash('c1'))
  await pass(1_000)
  registry.queueAdd(id, 'status?', { steer: true })
  await pass(10)
  vi.spyOn(registry as unknown as { isTreePaused(id: string): boolean }, 'isTreePaused').mockReturnValue(true)
  await pass(60_000)
  expect(log).toEqual(['steer'])
})

it('a command that waits on an approval moves 5 s after the turn runs again, though the timer came due while it waited', async () => {
  const id = await running()
  registry.queueAdd(id, 'status?', { steer: true })
  await pass(10)
  emit(id, bash('c1'))
  emit(id, { type: 'status', status: 'waiting' })
  await pass(60_000)
  expect(log).toEqual(['steer'])
  emit(id, { type: 'status', status: 'running' })
  await pass(STEER_MOVE_FLOOR_MS - 100)
  expect(log).toEqual(['steer'])
  await pass(200)
  expect(log).toEqual(['steer', 'spare c1', 'move c1'])
})

it("a steer the old harness took moves nothing on its replacement", async () => {
  const id = await running()
  registry.queueAdd(id, 'status?', { steer: true })
  await pass(10)
  // The harness is replaced with the steer still unread (a pause and a resume): a new one takes the next turn.
  await (registry as unknown as { dropHandle(id: string, opts: { replacing: boolean }): Promise<void> }).dropHandle(id, { replacing: true })
  vi.useRealTimers()
  await registry.send(id, 'carry on')
  await settle()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  log = []
  emit(id, bash('c2'))
  await pass(60_000)
  expect(log).toEqual([])
  // Nor once the replacement took a steer of its own and the model read it: the old one is still not its.
  registry.queueAdd(id, 'and now?', { steer: true })
  await pass(10)
  emit(id, { type: 'steer', steerId: lastSteer(id), state: 'received', how: 'in-turn' })
  emit(id, bash('c3'))
  await pass(60_000)
  expect(log).toEqual(['steer', 'spare c2', 'move c2'])
})

it('backgroundRunning moves the calls in flight for another caller (Stop with a steer pending): no floor, and again', async () => {
  const id = await running()
  emit(id, bash('c1'))
  await pass(500)
  expect(await registry.backgroundRunning(id)).toEqual([])
  expect(await registry.backgroundRunning(id, { floorMs: 0 })).toEqual(['c1'])
  expect(await registry.backgroundRunning(id, { floorMs: 0 })).toEqual([])
  expect(await registry.backgroundRunning(id, { floorMs: 0, again: true })).toEqual(['c1'])
  expect(log).toEqual(['spare c1', 'move c1', 'spare c1', 'move c1'])
})

it('two callers at once (the timer and Stop) share one request and one answer for a call', async () => {
  const id = await running()
  emit(id, bash('c1'))
  await pass(500)
  const both = await Promise.all([registry.backgroundRunning(id, { floorMs: 0 }), registry.backgroundRunning(id, { floorMs: 0, again: true })])
  expect(both).toEqual([['c1'], ['c1']])
  expect(log).toEqual(['spare c1', 'move c1'])
})

it('a harness with no such call (codex and the rest) is asked nothing', async () => {
  knobs.canMove = false
  const id = await running()
  emit(id, bash('c1'))
  await pass(STEER_MOVE_FLOOR_MS)
  registry.queueAdd(id, 'status?', { steer: true })
  await pass(60_000)
  expect(log).toEqual(['steer'])
  expect(await registry.backgroundRunning(id, { floorMs: 0 })).toEqual([])
})

it("a master's message into its thread's running command goes by the tracked steer path: an id, then the move (R1-O3, R1-S7)", async () => {
  knobs.needsSteerId = true
  const store = (registry as unknown as { store: Store }).store
  const master = await registry.create({ cwd: root, provider: 'claude', title: 'Master' })
  store.updateSession(master.id, { isMaster: true })
  const id = await running()
  log = ['send']
  registry.setBatchMembership(id, master.id)
  emit(id, bash('c1'))
  await pass(STEER_MOVE_FLOOR_MS + 1_000)
  expect(await orchSendToAgent(registry.get(master.id)!, id, 'Stop reviewing and land')).toBe('sent')
  await pass(10)
  expect(log.slice(1)).toEqual(['master steer=true', 'spare c1', 'move c1'])
  expect(registry.queueList(id)).toEqual([])
  // His own words are not his steer: it settles no question of his.
  const row = registry.eventsAfter(id, 0).filter((r) => r.event.type === 'user-text').at(-1)!.event as Extract<AgentEvent, { type: 'user-text' }>
  expect(row.by).toEqual({ kind: 'thread', sessionId: master.id })
  expect(row.steerId).toBeTruthy()
})

it("Send now on a master's queued message keeps its <master-message> wrap, never his steer's (R1-O6)", async () => {
  const store = (registry as unknown as { store: Store }).store
  const master = await registry.create({ cwd: root, provider: 'claude', title: 'Master' })
  store.updateSession(master.id, { isMaster: true })
  const id = await running()
  registry.setBatchMembership(id, master.id)
  const added = registry.queueAdd(id, 'land now', { by: { kind: 'thread', sessionId: master.id } })
  expect(added.kind).toBe('queued')
  await registry.queueSteer(id, (added as { item: { id: string } }).item.id)
  await pass(10)
  expect(log).toEqual(['master steer=true'])
})

it('a steer with a file, sent by Send now into a command past the floor: the harness gets the steer, the guard is told, then the call moves (R6-S3)', async () => {
  const id = await running()
  emit(id, bash('c1'))
  await pass(STEER_MOVE_FLOOR_MS + 1_000)
  const added = registry.queueAdd(id, 'this is the error I mean', { steer: true, attachments: [{ path: '/x.png', name: 'x.png', kind: 'image' }] })
  expect(added.kind).toBe('queued')
  await registry.queueSteer(id, (added as { item: { id: string } }).item.id)
  await pass(10)
  expect(log).toEqual(['steer', 'spare c1', 'move c1'])
})
