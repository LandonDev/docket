import { describe, expect, it } from 'vitest'
import type { WinvmState } from '@shared/contract-work-winvm'
import { vmReadyFacts, type VmReadSource } from './ready'

/** The box's Ready for work reads its Windows VM (ready.ts) without waking it, taking its lease or starting its helper. */
const base: WinvmState = { state: 'asleep', step: null, error: null, cannot: null, blocked: null, sleepAfter: '30m', since: 0 }

function source(state: Partial<WinvmState>, door: boolean | null, helper: boolean | null | Error): { src: VmReadSource; asked: string[] } {
  const asked: string[] = []
  const keeper = {
    state: () => ({ ...base, ...state }),
    doorUp: () => (asked.push('doorUp'), door),
    points: () => (asked.push('points'), [{ at: 5 }, { at: 9 }]),
    // Never called by a read: each would wake the machine.
    wake: () => asked.push('wake'),
    door: () => asked.push('door')
  }
  return {
    asked,
    src: {
      keeper: () => keeper,
      helper: () => ({ answers: async () => (asked.push('helper'), helper instanceof Error ? Promise.reject(helper) : helper) })
    }
  }
}

describe('vmReadyFacts', () => {
  it('none while Work is off', async () => {
    expect(await vmReadyFacts({ keeper: () => null, helper: () => ({ answers: async () => null }) })).toBeNull()
  })

  it('reads its state, door, helper and points, and nothing that wakes it', async () => {
    const { src, asked } = source({ state: 'awake' }, true, false)
    expect(await vmReadyFacts(src)).toMatchObject({ state: { state: 'awake' }, door: true, helper: false, points: [5, 9] })
    expect(asked).not.toContain('wake')
    expect(asked).not.toContain('door')
  })

  it('takes a helper read that failed as not read, and asks nothing of a host that cannot have it', async () => {
    expect((await vmReadyFacts(source({ state: 'awake' }, true, new Error('socket')).src))?.helper).toBeNull()
    const cannot = source({ cannot: 'not the box' }, null, null)
    expect(await vmReadyFacts(cannot.src)).toMatchObject({ door: null, helper: null, points: [] })
    expect(cannot.asked).toEqual([])
  })

  it('reads no points before setup', async () => {
    const { src, asked } = source({ state: 'none' }, null, null)
    expect((await vmReadyFacts(src))?.points).toEqual([])
    expect(asked).not.toContain('points')
  })
})
