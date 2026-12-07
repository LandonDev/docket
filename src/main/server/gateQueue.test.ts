import { describe, expect, it } from 'vitest'
import { GateQueue, LeftQueue, type GateWait } from './gateQueue'

const deferred = <T>() => {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((ok, no) => {
    resolve = ok
    reject = no
  })
  return { promise, resolve, reject }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('GateQueue', () => {
  it('runs one at a time in order', async () => {
    const q = new GateQueue()
    const order: string[] = []
    const a = deferred<void>()
    const b = deferred<void>()
    const ra = q.run('a', async () => {
      order.push('a:start')
      await a.promise
      order.push('a:end')
      return 'A'
    })
    const rb = q.run('b', async () => {
      order.push('b:start')
      await b.promise
      order.push('b:end')
      return 'B'
    })
    await tick()
    expect(order).toEqual(['a:start'])
    expect(q.labels).toEqual(['a', 'b'])
    a.resolve()
    await tick()
    expect(order).toEqual(['a:start', 'a:end', 'b:start'])
    b.resolve()
    expect(await ra).toBe('A')
    expect(await rb).toBe('B')
    expect(q.busy).toBe(false)
    expect(q.labels).toEqual([])
  })

  it('tells a waiter its position and who is ahead, and again as the line moves', async () => {
    const q = new GateQueue()
    const a = deferred<void>()
    const b = deferred<void>()
    const waits: GateWait[] = []
    const first: GateWait[] = []
    void q.run('a', () => a.promise, (w) => first.push(w))
    void q.run('b', () => b.promise)
    const rc = q.run('c', async () => 'C', (w) => waits.push(w))
    expect(first).toEqual([])
    expect(waits).toEqual([{ position: 2, ahead: ['a', 'b'] }])
    a.resolve()
    await tick()
    expect(waits.at(-1)).toEqual({ position: 1, ahead: ['b'] })
    b.resolve()
    expect(await rc).toBe('C')
  })

  it('a failure answers its caller and the next run still goes', async () => {
    const q = new GateQueue()
    const ra = q.run('a', async () => {
      throw new Error('red')
    })
    const rb = q.run('b', async () => 'B')
    await expect(ra).rejects.toThrow('red')
    expect(await rb).toBe('B')
    expect(q.busy).toBe(false)
  })

  it('names the thread a run waits for, how many are ahead, and tells each move', async () => {
    const q = new GateQueue()
    const moves: string[][] = []
    q.onChange((owners) => moves.push(owners))
    const a = deferred<void>()
    const b = deferred<void>()
    const ra = q.run('land a', () => a.promise, undefined, 'A')
    const rb = q.run('land b', () => b.promise, undefined, 'B')
    const rc = q.run('gate', async () => undefined)
    await Promise.resolve()
    await Promise.resolve()
    expect(q.aheadOf('A')).toBeNull()
    expect(q.aheadOf('B')).toBe(1)
    a.resolve()
    await ra
    await Promise.resolve()
    expect(q.aheadOf('B')).toBeNull()
    b.resolve()
    await rb
    await rc
    // Queued A, queued B, A started, A ended, B started, B ended: each told with the owners on the queue.
    expect(moves.slice(0, 2)).toEqual([['A'], ['B', 'A']])
    expect(moves.at(-1)).toEqual(['B'])
  })

  it('a run whose signal aborts while it waits leaves the line at once: those behind move up and its turn runs nothing', async () => {
    const q = new GateQueue()
    const moves: string[][] = []
    q.onChange((owners) => moves.push(owners))
    const a = deferred<void>()
    const ran: string[] = []
    const heard: number[] = []
    const stop = new AbortController()
    const ra = q.run('land a', () => a.promise, undefined, 'A')
    const rb = q.run('land b', async () => void ran.push('b'), undefined, 'B', stop.signal)
    const rc = q.run('land c', async () => void ran.push('c'), (w) => heard.push(w.position), 'C')
    await Promise.resolve()
    await Promise.resolve()
    expect(q.aheadOf('C')).toBe(2)
    stop.abort()
    await expect(rb).rejects.toBeInstanceOf(LeftQueue)
    expect(q.labels).toEqual(['land a', 'land c'])
    expect(q.aheadOf('B')).toBeNull()
    expect(q.aheadOf('C')).toBe(1)
    expect(heard).toEqual([2, 1])
    expect(moves.at(-1)).toEqual(['B', 'A', 'C'])
    a.resolve()
    await ra
    await rc
    expect(ran).toEqual(['c'])
    expect(q.busy).toBe(false)
    // A signal already aborted never joins the line; one that aborts after the run began changes nothing.
    await expect(q.run('land d', async () => void ran.push('d'), undefined, 'D', stop.signal)).rejects.toBeInstanceOf(LeftQueue)
    const late = new AbortController()
    const e = deferred<void>()
    const re = q.run('land e', () => e.promise.then(() => 'E'), undefined, 'E', late.signal)
    await Promise.resolve()
    await Promise.resolve()
    late.abort()
    e.resolve()
    expect(await re).toBe('E')
    expect(ran).toEqual(['c'])
  })
})
