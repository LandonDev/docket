import { describe, expect, it } from 'vitest'
import { bridgeOf, dropOwnBridge, takeOwnBridge, workerBridge } from './linkDefaults'

const store = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init))
  return { m, getSetting: (k: string) => m.get(k) ?? null, setSetting: (k: string, v: string | null) => void (v === null ? m.delete(k) : m.set(k, v)) }
}

describe("one of his own computers takes the giver's Mac-bridge choices for the box", () => {
  it('reads what the giver stored, shared folders aside', () => {
    const giver = store({ 'macBridge.policy.box': 'full', 'macBridge.computer.box': 'on', 'macBridge.shared.box': '["/Users/l"]', 'macBridge.policy.other': 'read' })
    expect(bridgeOf(giver, 'box')).toEqual({ 'macBridge.policy.': 'full', 'macBridge.computer.': 'on' })
  })

  it('writes each only where nothing is stored, so his own change on that computer stands', () => {
    const own = store({ 'macBridge.maxThreads.box': '1' })
    expect(takeOwnBridge(own, 'box', { 'macBridge.policy.': 'full', 'macBridge.maxThreads.': '4', 'macBridge.shared.': '["/x"]', junk: 'x' })).toEqual(['macBridge.policy.'])
    expect(own.m.get('macBridge.policy.box')).toBe('full')
    expect(own.m.get('macBridge.maxThreads.box')).toBe('1')
    expect(own.m.has('macBridge.shared.box')).toBe(false)
    expect(takeOwnBridge(own, 'box', null)).toEqual([])
  })
})

describe('a worker takes its own terms for the box', () => {
  it("whatever his Mac lets the box do; reading anywhere only where the Mac said so", () => {
    for (const mac of [null, {}, { 'macBridge.policy.': 'off', 'macBridge.maxRunning.': '2' }, { 'macBridge.policy.': 'read' }])
      expect(workerBridge(mac)).toEqual({ 'macBridge.policy.': 'read+run', 'macBridge.maxRunning.': '32' })
    expect(workerBridge({ 'macBridge.policy.': 'full' })['macBridge.policy.']).toBe('full')
  })
})

describe('no longer one of his own', () => {
  it("takes back what it took from the giver, keeps what he set there, and what was there before", () => {
    const own = store({ 'macBridge.maxThreads.box': '1' })
    takeOwnBridge(own, 'box', { 'macBridge.policy.': 'full', 'macBridge.computer.': 'on', 'macBridge.maxThreads.': '4' })
    // He changed the computer switch on that computer after it was taken.
    own.setSetting('macBridge.computer.box', 'off')
    expect(dropOwnBridge(own, 'box')).toEqual(['macBridge.policy.'])
    expect(own.m.has('macBridge.policy.box')).toBe(false)
    expect(own.m.get('macBridge.computer.box')).toBe('off')
    expect(own.m.get('macBridge.maxThreads.box')).toBe('1')
    expect(own.m.has('devices.ownBridge.box')).toBe(false)
    expect(dropOwnBridge(own, 'box')).toEqual([])
  })
})
