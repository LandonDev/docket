import { describe, expect, it } from 'vitest'
import { HISTORY_READ_PERMITS, HistoryReadGate } from './historyReadGate'

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

describe('HistoryReadGate', () => {
  it('runs at most two at once with twenty callers, in the order they came', async () => {
    const gate = new HistoryReadGate()
    let running = 0
    let most = 0
    const order: number[] = []
    const calls = Array.from({ length: 20 }, (_, i) =>
      gate.run(async () => {
        running++
        most = Math.max(most, running)
        order.push(i)
        await tick()
        running--
        return i
      })
    )
    expect(await Promise.all(calls)).toEqual(Array.from({ length: 20 }, (_, i) => i))
    expect(most).toBe(HISTORY_READ_PERMITS)
    expect(order).toEqual(Array.from({ length: 20 }, (_, i) => i))
  })

  it('a read that throws gives its permit back', async () => {
    const gate = new HistoryReadGate(1)
    await expect(gate.run(() => { throw new Error('bad read') })).rejects.toThrow('bad read')
    await expect(gate.run(async () => Promise.reject(new Error('bad async read')))).rejects.toThrow('bad async read')
    expect(await gate.run(() => 'next')).toBe('next')
  })

  it('the loop gets a turn between one read and the next', async () => {
    const gate = new HistoryReadGate(1)
    const seen: string[] = []
    const reads = [gate.run(() => seen.push('read 1')), gate.run(() => seen.push('read 2'))]
    // Queued after the first read starts: a waiter's hand-off goes through setImmediate, so this runs between them.
    setImmediate(() => seen.push('other work'))
    await Promise.all(reads)
    expect(seen).toEqual(['read 1', 'other work', 'read 2'])
  })
})
