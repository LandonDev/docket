import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import type { DriverCtx } from './types'

vi.mock('electron', () => ({ nativeImage: { createFromPath: () => ({ isEmpty: () => true }) } }))
const { aliveOf, checkForgottenTasks, firstOutputOverdue, FIRST_OUTPUT_MS, FORGOTTEN_CHECK_MS, FORGOTTEN_GAP_MS, newStreamState, sharedInterval, startForgottenTimer, UNASKED_AFTER_MS } =
  await import('./claude')

/** The first-output watchdog's rule, the liveness read and the forgotten-task timer, as pure pieces. */
let events: AgentEvent[]
let ctx: DriverCtx
beforeEach(() => {
  events = []
  ctx = { session: { context1m: false } as SessionMeta, emit: (e) => events.push(e), setNativeId: () => {}, requestApproval: async () => false }
})
afterEach(() => vi.useRealTimers())

it('firstOutputOverdue: a message pushed FIRST_OUTPUT_MS ago with nothing back since', () => {
  expect(firstOutputOverdue({ sentAt: null }, 10_000_000)).toBe(false)
  expect(firstOutputOverdue({ sentAt: 10_000_000 - FIRST_OUTPUT_MS + 1 }, 10_000_000)).toBe(false)
  expect(firstOutputOverdue({ sentAt: 10_000_000 - FIRST_OUTPUT_MS }, 10_000_000)).toBe(true)
})

it('aliveOf reads the recovery flag and the process: exited or killed is dead, no process yet is alive', () => {
  expect(aliveOf(false, null)).toBe(true)
  expect(aliveOf(true, null)).toBe(false)
  expect(aliveOf(false, { exitCode: null, killed: false })).toBe(true)
  expect(aliveOf(false, { exitCode: 0, killed: false })).toBe(false)
  expect(aliveOf(false, { exitCode: null, killed: true })).toBe(false)
  expect(aliveOf(false, { exitCode: null, signalCode: 'SIGKILL', killed: false })).toBe(false)
})

const MIN = 60_000
/** The age that makes a task due at the timer's next look. */
const NEAR = UNASKED_AFTER_MS - FORGOTTEN_CHECK_MS + MIN
type State = ReturnType<typeof newStreamState>
/** A thread watching one task `age` old, and the timer over it. Every ask lands in `asked`, by its name and time. */
let asked: { name: string; at: number }[]
let stops: (() => void)[]
const watcher = (name: string, age = 0): { state: State; stop: () => void } => {
  const state = newStreamState()
  state.sendCheck = () => asked.push({ name, at: Date.now() })
  state.tasks.set('t1', { description: name, kind: 'shell' })
  state.since.set('t1', Date.now() - age)
  state.watching = true
  const stop = startForgottenTimer(ctx, state)
  stops.push(stop)
  return { state, stop }
}
/** The asked turn is over: the thread watches again. */
const settle = (state: State): void => {
  state.working = false
  state.watching = true
  checkForgottenTasks(ctx, state)
}
const names = (): string[] => asked.map((a) => a.name)
beforeEach(() => {
  asked = []
  stops = []
})
afterEach(async () => {
  for (const stop of stops) stop()
  if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(FORGOTTEN_GAP_MS)
})

it('the forgotten-task timer asks about a stale task while the thread watches, never while it works or idles', async () => {
  vi.useFakeTimers()
  const { state, stop } = watcher('bun test --watch', NEAR)
  await vi.advanceTimersByTimeAsync(FORGOTTEN_CHECK_MS + FORGOTTEN_GAP_MS)
  expect(names()).toEqual(['bun test --watch'])
  // Asked once; the timer's recheck waits as long again.
  settle(state)
  await vi.advanceTimersByTimeAsync(4 * FORGOTTEN_CHECK_MS)
  expect(asked).toHaveLength(1)
  // Working: the check waits for the turn's end.
  state.watching = false
  state.working = true
  state.checked.clear()
  await vi.advanceTimersByTimeAsync(FORGOTTEN_CHECK_MS + FORGOTTEN_GAP_MS)
  expect(asked).toHaveLength(1)
  stop()
  state.working = false
  state.watching = true
  await vi.advanceTimersByTimeAsync(2 * FORGOTTEN_CHECK_MS)
  expect(asked).toHaveLength(1)
})

it('threads a restart made old together are asked one at a time, in turn, and so again at the recheck', async () => {
  vi.useFakeTimers()
  const all = Array.from({ length: 35 }, (_, i) => watcher(`t${i}`))
  const order = all.map((_, i) => `t${i}`)
  await vi.advanceTimersByTimeAsync(5 * FORGOTTEN_CHECK_MS)
  for (let minute = 0; minute < 60; minute++) {
    await vi.advanceTimersByTimeAsync(MIN)
    for (const { state } of all) if (state.working) settle(state)
  }
  expect(names().slice(0, 35)).toEqual(order)
  expect(names().slice(35).sort()).toEqual([...order].sort())
  const gaps = asked.slice(1).map((a, i) => a.at - asked[i].at)
  expect(Math.min(...gaps)).toBe(FORGOTTEN_GAP_MS)
})

it('a line longer than one look keeps its order: those still waiting are asked before the ones who join later', async () => {
  vi.useFakeTimers()
  const perLook = FORGOTTEN_CHECK_MS / FORGOTTEN_GAP_MS
  const first = Array.from({ length: perLook + 20 }, (_, i) => `old${i}`)
  // The newcomer's timer is first in the look's own order: only its place in the line puts it last.
  const late = watcher('late', NEAR - FORGOTTEN_CHECK_MS)
  for (const name of first) watcher(name, NEAR)
  await vi.advanceTimersByTimeAsync(3 * FORGOTTEN_CHECK_MS)
  expect(names()).toEqual([...first, 'late'])
  expect(late.state.working).toBe(true)
})

it('a thread whose place comes too late is passed over, not asked, and costs the next one no wait', async () => {
  vi.useFakeTimers()
  watcher('first', NEAR)
  const working = watcher('has begun a turn', NEAR)
  const turned = watcher('had a turn meanwhile', NEAR)
  const archived = watcher('archived', NEAR)
  const done = watcher('lost its task', NEAR)
  watcher('last', NEAR)
  await vi.advanceTimersByTimeAsync(FORGOTTEN_CHECK_MS)
  working.state.working = true
  // A whole turn that used the task: over before its place came.
  turned.state.touched.add('t1')
  settle(turned.state)
  archived.stop()
  done.state.tasks.delete('t1')
  await vi.advanceTimersByTimeAsync(5 * MIN)
  expect(names()).toEqual(['first', 'last'])
  expect(asked[1].at - asked[0].at).toBe(FORGOTTEN_GAP_MS)
  // It lost its place, not its turn to be asked.
  await vi.advanceTimersByTimeAsync(FORGOTTEN_CHECK_MS)
  expect(names()).toEqual(['first', 'last', 'had a turn meanwhile'])
})

it('the timer first asks about a task 45 minutes old; a turn that ends still asks after 10, and again after 30', async () => {
  vi.useFakeTimers()
  const { state } = watcher('left alone')
  await vi.advanceTimersByTimeAsync(4 * FORGOTTEN_CHECK_MS + MIN)
  expect(asked).toEqual([])
  await vi.advanceTimersByTimeAsync(FORGOTTEN_CHECK_MS)
  expect(asked).toHaveLength(1)
  const turnEnds = async (min: number): Promise<number> => {
    await vi.advanceTimersByTimeAsync(min * MIN)
    settle(state)
    return asked.length
  }
  expect(await turnEnds(1)).toBe(1)
  expect(await turnEnds(27)).toBe(1)
  expect(await turnEnds(3)).toBe(2)
  // A new task: asked about by the first turn's end past its ten minutes.
  settle(state)
  state.tasks.set('t2', { description: 'new', kind: 'shell' })
  state.since.set('t2', Date.now())
  expect(await turnEnds(9)).toBe(2)
  expect(await turnEnds(2)).toBe(3)
})

it('sharedInterval coalesces multiple handles onto one timer and stops it when the last leaves', async () => {
  vi.useFakeTimers()
  const ticker = sharedInterval(5_000)
  let a = 0
  let b = 0
  expect(ticker.hasTimer()).toBe(false)
  const stopA = ticker.add(() => a++)
  const stopB = ticker.add(() => b++)
  expect(ticker.size()).toBe(2)
  expect(ticker.hasTimer()).toBe(true)
  await vi.advanceTimersByTimeAsync(5_000)
  expect([a, b]).toEqual([1, 1])
  stopA()
  expect(ticker.size()).toBe(1)
  expect(ticker.hasTimer()).toBe(true)
  await vi.advanceTimersByTimeAsync(5_000)
  expect([a, b]).toEqual([1, 2])
  stopB()
  expect(ticker.size()).toBe(0)
  expect(ticker.hasTimer()).toBe(false)
})

it('sharedInterval isolates throwing callbacks and skips callbacks removed earlier in the same tick', async () => {
  vi.useFakeTimers()
  const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const ticker = sharedInterval(5_000)
    let ranAfterThrow = 0
    let ranRemoved = 0
    let stopRemoved: () => void = () => {}
    const stopBad = ticker.add(() => {
      stopRemoved()
      throw new Error('boom')
    })
    stopRemoved = ticker.add(() => {
      ranRemoved++
    })
    const stopGood = ticker.add(() => {
      ranAfterThrow++
    })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(ranRemoved).toBe(0)
    expect(ranAfterThrow).toBe(1)
    expect(errSpy).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(ranAfterThrow).toBe(2)
    stopBad()
    stopGood()
    expect(ticker.hasTimer()).toBe(false)
  } finally {
    errSpy.mockRestore()
  }
})
