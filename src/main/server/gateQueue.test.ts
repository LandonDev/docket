import { describe, expect, it, vi } from 'vitest'
import { GateQueue, KEEP_MS, Kept, LeftQueue, type GateWait } from './gateQueue'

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
    expect(moves.filter((owners) => owners.length).at(-1)).toEqual(['B'])
    // A run with no thread of its own (a batch's step) is a move too: told, with whoever is still on the queue.
    expect([...moves[2]].sort()).toEqual(['A', 'B'])
    expect(moves.at(-1)).toEqual([])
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
    // The runs ahead of C, in the order they will go: the one that runs with how long it has, then the waiter.
    expect(q.aheadRuns('C')).toEqual([{ label: 'land a', owner: 'A', running: expect.any(Number) }, { label: 'land b', owner: 'B' }])
    expect(q.aheadRuns('A')).toBeNull()
    // The whole line, as a landing that joined now would find it: the one running, then every waiter.
    expect(q.line()).toEqual([{ label: 'land a', owner: 'A', running: expect.any(Number) }, { label: 'land b', owner: 'B' }, { label: 'land c', owner: 'C' }])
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

  it('answers for a run by its own key: two runs under one label are two runs, and a run just started says so to whoever is told of it', async () => {
    const q = new GateQueue()
    const a = deferred<void>()
    const b = deferred<void>()
    // Two masters with the same title each queue Tests: one label, two keys.
    const heard: unknown[] = []
    q.onChange(() => heard.push(q.stateOf('n/tests')))
    const ra = q.run('Tests Batch', () => a.promise, undefined, undefined, undefined, 'm/tests')
    const rb = q.run('Tests Batch', () => b.promise, undefined, undefined, undefined, 'n/tests')
    await tick()
    expect(q.stateOf('m/tests')).toMatchObject({ running: expect.any(Number) })
    expect(q.stateOf('n/tests')).toEqual({ ahead: 1 })
    // The label names neither: a run given a key is asked for by it.
    expect(q.stateOf('Tests Batch')).toBeNull()
    a.resolve()
    await ra
    await tick()
    // The second run's start was in place when its start was told: it ran no time yet, and was never "not on the queue".
    const atStart = heard.find((state) => !!state && typeof state === 'object' && 'running' in state) as { running: number }
    expect(atStart.running).toBeLessThan(20)
    b.resolve()
    await rb
    await tick()
    // From the moment it joined to the moment it ended, every move told found it on the queue.
    expect(heard[0]).toBeNull()
    expect(heard.at(-1)).toBeNull()
    expect(heard.slice(1, -1)).not.toContain(null)
  })

  it('tells how long each run took once it ends, its wait in line not counted', async () => {
    const q = new GateQueue()
    const runs: { label: string; owner?: string; ms: number }[] = []
    const off = q.onRun((run) => runs.push(run))
    const a = deferred<void>()
    const ra = q.run('land a', () => a.promise, undefined, 'A')
    const rb = q.run('gate', async () => undefined)
    await tick()
    expect(runs).toEqual([])
    await new Promise((r) => setTimeout(r, 30))
    // While it runs, its owner can be told how long it has run; nobody else is running.
    expect(q.runningFor('A')).toBeGreaterThanOrEqual(25)
    expect(q.runningFor('B')).toBeNull()
    // By label, for a batch's step: the one running and for how long, the one waiting and behind how many.
    expect((q.stateOf('land a') as { running: number }).running).toBeGreaterThanOrEqual(25)
    expect(q.stateOf('gate')).toEqual({ ahead: 1 })
    expect(q.stateOf('nothing')).toBeNull()
    a.resolve()
    await ra
    await rb
    expect(runs.map((r) => [r.label, r.owner])).toEqual([['land a', 'A'], ['gate', undefined]])
    expect(runs[0].ms).toBeGreaterThanOrEqual(25)
    // The second waited the whole of the first and ran in no time.
    expect(runs[1].ms).toBeLessThan(20)
    expect(q.runningFor('A')).toBeNull()
    off()
    // A listener that throws does not take the run's answer with it.
    q.onRun(() => {
      throw new Error('listener')
    })
    expect(await q.run('later', async () => 'ok')).toBe('ok')
    expect(runs).toHaveLength(2)
  })
  it('a kept turn goes to its follower ahead of every waiter, and to nobody else', async () => {
    const q = new GateQueue()
    const order: string[] = []
    const gate = deferred<void>()
    const kept = new Kept()
    const g = q.run('gate', () => gate.promise.then(() => void order.push('gate')), undefined, undefined, undefined, 'm/gate', { what: 'gate', keep: kept })
    const land = q.run('land a', async () => void order.push('land a'), undefined, 'A', undefined, undefined, { what: 'land' })
    await tick()
    expect(q.behind('A')).toBe('gate')
    gate.resolve()
    await g
    await tick()
    // The gate ended and its follower is not queued yet: the line stands still for it.
    expect(order).toEqual(['gate'])
    expect(q.aheadOf('A')).toBe(1)
    const release = q.run('release', async () => void order.push('release'), undefined, undefined, undefined, 'm/release', { what: 'release', follow: kept })
    await Promise.all([release, land])
    expect(order).toEqual(['gate', 'release', 'land a'])
    expect(q.busy).toBe(false)
  })

  it('a follower queued while its gate still runs stands first in the line', async () => {
    const q = new GateQueue()
    const order: string[] = []
    const gate = deferred<void>()
    const kept = new Kept()
    const g = q.run('gate', () => gate.promise, undefined, undefined, undefined, undefined, { what: 'gate', keep: kept })
    const land = q.run('land a', async () => void order.push('land a'), undefined, 'A')
    const release = q.run('release', async () => void order.push('release'), undefined, undefined, undefined, undefined, { what: 'release', follow: kept })
    await tick()
    expect(q.labels).toEqual(['gate', 'release', 'land a'])
    gate.resolve()
    await Promise.all([g, release, land])
    expect(order).toEqual(['release', 'land a'])
  })

  it('a kept turn let go, or one nobody follows for a minute, moves the line on', async () => {
    const q = new GateQueue()
    const order: string[] = []
    const kept = new Kept()
    await q.run('gate', async () => undefined, undefined, undefined, undefined, undefined, { keep: kept })
    const a = q.run('land a', async () => void order.push('a'))
    await tick()
    expect(order).toEqual([])
    kept.release()
    await a
    expect(order).toEqual(['a'])
    // Let go before its run ends: nothing is held at all.
    const early = new Kept()
    early.release()
    await q.run('gate', async () => undefined, undefined, undefined, undefined, undefined, { keep: early })
    await q.run('land b', async () => void order.push('b'))
    expect(order).toEqual(['a', 'b'])
    // A follower that never comes (its caller broke): the line waits KEEP_MS, no longer.
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const lost = new Kept()
      await q.run('gate', async () => undefined, undefined, undefined, undefined, undefined, { keep: lost })
      const c = q.run('land c', async () => void order.push('c'))
      await vi.advanceTimersByTimeAsync(KEEP_MS - 1)
      expect(order).toEqual(['a', 'b'])
      await vi.advanceTimersByTimeAsync(2)
      await c
      expect(order).toEqual(['a', 'b', 'c'])
      expect(warn).toHaveBeenCalledOnce()
    } finally {
      warn.mockRestore()
      vi.useRealTimers()
    }
  })
  it('a listener that throws stops nothing: the run answers its caller and the next run goes', async () => {
    const q = new GateQueue()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      q.onChange(() => {
        throw new Error('a listener broke')
      })
      const ran: string[] = []
      const a = q.run('a', async () => void ran.push('a'))
      const b = q.run('b', async () => void ran.push('b'), () => {
        throw new Error('a wait listener broke')
      })
      await Promise.all([a, b])
      expect(ran).toEqual(['a', 'b'])
      expect(q.busy).toBe(false)
    } finally {
      warn.mockRestore()
    }
  })

  it('a kept turn whose follower is not queued yet still counts as a run ahead, and says a release is coming', async () => {
    const q = new GateQueue()
    const kept = new Kept()
    await q.run('gate', async () => undefined, undefined, undefined, undefined, undefined, { what: 'gate', keep: kept })
    const land = q.run('land a', async () => undefined, undefined, 'A', undefined, undefined, { what: 'land' })
    await tick()
    expect(q.aheadOf('A')).toBe(1)
    expect(q.behind('A')).toBe('release')
    expect(q.busy).toBe(true)
    kept.release()
    await land
    expect(q.busy).toBe(false)
  })
})
