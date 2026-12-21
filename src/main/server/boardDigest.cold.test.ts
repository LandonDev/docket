import { describe, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import type { BatchState } from '@shared/contract-batch'
import { BoardDigests } from './boardDigest'

const emptyState = (): BatchState => ({
  masterId: 'm1',
  steps: [],
  landed: [],
  needs: [],
  children: []
} as unknown as BatchState)

describe('BoardDigests.board cold ordering and bounded concurrency', () => {
  it('awaits master status read before fanning out child tail reads, lists children once, and bounds settled reads', async () => {
    const order: string[] = []
    let releaseMaster!: () => void
    const pendingSettled: Array<() => void> = []
    let maxSettledInFlight = 0
    let settledInFlight = 0
    const children: SessionMeta[] = [
      { id: 'active-1', masterId: 'm1', status: 'running', archived: false } as SessionMeta,
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `done-${i}`,
        masterId: 'm1',
        status: 'done',
        archived: false
      }) as SessionMeta)
    ]
    const listChildren = vi.fn(() => children)
    const digests = new BoardDigests({
      children: listChildren,
      meta: (id) => children.find((c) => c.id === id) ?? null,
      masterOf: () => 'm1',
      todos: () => null,
      notesText: () => null,
      readTail: async (id) => {
        order.push(`child:${id}`)
        if (id.startsWith('done-')) {
          settledInFlight++
          maxSettledInFlight = Math.max(maxSettledInFlight, settledInFlight)
          await new Promise<void>((r) => pendingSettled.push(r))
          settledInFlight--
        }
        return []
      },
      readLastStatus: async (id) => {
        if (id !== 'm1') return null
        order.push('master:start')
        await new Promise<void>((r) => { releaseMaster = r })
        order.push('master:done')
        return null
      },
      watched: () => true
    })

    const boardPromise = digests.board('m1', emptyState)
    await Promise.resolve()
    // While master read is still pending, zero child tail reads have been started and children weren't listed yet.
    expect(order).toEqual(['master:start'])
    expect(listChildren).toHaveBeenCalledTimes(0)

    releaseMaster()
    await boardPromise
    // Children were listed once, master finished before any child tail read started.
    expect(listChildren).toHaveBeenCalledTimes(1)
    expect(order[0]).toBe('master:start')
    expect(order[1]).toBe('master:done')
    expect(order).toContain('child:active-1')
    // Settled children are capped at 4 concurrent reads instead of flooding all 12 at once.
    expect(maxSettledInFlight).toBeLessThanOrEqual(4)
    expect(pendingSettled.length).toBeLessThanOrEqual(4)

    while (pendingSettled.length > 0) {
      pendingSettled.shift()!()
      await Promise.resolve()
      await Promise.resolve()
    }
    expect(maxSettledInFlight).toBeLessThanOrEqual(4)
  })
})
