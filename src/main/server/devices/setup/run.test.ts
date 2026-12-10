import { describe, expect, it } from 'vitest'
import type { DeviceBinding, DevicesPush } from '@shared/contract-devices'
import type { SetupRun } from '@shared/setupRun'
import { runKey, SetupRuns } from './run'

function box(states: Record<string, DeviceBinding['state']> = { pc: 'active', mini: 'active' }) {
  const settings = new Map<string, string>()
  const store = { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: string | null) => void (v === null ? settings.delete(k) : settings.set(k, v)) }
  const pushes: DevicesPush[] = []
  const clock = { now: 100 }
  const make = () =>
    new SetupRuns({
      store,
      bindings: { get: (envId) => (states[envId] ? { state: states[envId] } : null), list: () => Object.keys(states).map((envId) => ({ envId })) },
      toGiver: (p) => void pushes.push(p),
      now: () => clock.now
    })
  return { runs: make(), make, settings, pushes, clock, states }
}

const run = (envId = 'pc', over: Partial<SetupRun> = {}): SetupRun => ({
  envId,
  name: envId,
  giver: 'MacBook Pro',
  startedAt: 10,
  at: 20,
  rows: [
    { step: 'link', state: 'done' },
    { step: 'ready', state: 'waiting' }
  ],
  ...over
})

describe('SetupRuns', () => {
  it("writes the record of the id the socket proved, and tells the giver", () => {
    const b = box()
    expect(b.runs.put('pc', run())).toEqual({ ok: true, leftAt: null })
    expect(b.runs.get('pc')?.rows).toHaveLength(2)
    expect(b.settings.has(runKey('pc'))).toBe(true)
    expect(b.pushes).toEqual([{ push: 'device-setup-run', envId: 'pc' }])
  })

  it("refuses another computer's id, a socket that proved none, and a computer not bound", () => {
    const b = box({ pc: 'active', mini: 'active', old: 'retired' })
    expect(() => b.runs.put('mini', run('pc'))).toThrow(/speaks for mini, not pc/)
    expect(() => b.runs.put(null, run('pc'))).toThrow(/proved socket/)
    expect(() => b.runs.put('old', run('old'))).toThrow(/not bound/)
    expect(() => b.runs.put('nobody', run('nobody'))).toThrow(/not bound/)
    expect(() => b.runs.put('pc', { envId: 'pc' })).toThrow(/does not read/)
    expect(b.runs.get('pc')).toBeNull()
  })

  it('keeps the first start and his leave across the computer\'s later writes', () => {
    const b = box()
    b.runs.put('pc', run('pc', { startedAt: 10 }))
    b.clock.now = 500
    b.runs.leave(null, 'pc', true)
    expect(b.runs.put('pc', run('pc', { startedAt: 99, at: 600, leftAt: null }))).toEqual({ ok: true, leftAt: 500 })
    expect(b.runs.get('pc')).toMatchObject({ startedAt: 10, at: 600, leftAt: 500 })
    // picked up again from the computer itself
    b.runs.leave('pc', 'pc', false)
    expect(b.runs.get('pc')?.leftAt).toBeNull()
  })

  it("lets a computer leave only its own, and the giver any", () => {
    const b = box()
    b.runs.put('pc', run('pc'))
    b.runs.put('mini', run('mini'))
    expect(() => b.runs.leave('mini', 'pc', true)).toThrow(/speaks for mini/)
    expect(b.runs.leave(null, 'mini', true).run?.leftAt).toBe(100)
    expect(b.runs.leave(null, 'gone', true)).toEqual({ run: null })
  })

  it('is picked up after a restart: a new instance over the same store reads it', () => {
    const b = box()
    b.runs.put('pc', run())
    expect(b.make().get('pc')?.giver).toBe('MacBook Pro')
    expect(b.make().list().map((r) => r.envId)).toEqual(['pc'])
  })

  it('drops the record at Remove and lists none for a computer no longer live', () => {
    const b = box()
    b.runs.put('pc', run())
    b.runs.put('mini', run('mini'))
    b.states.mini = 'removing'
    expect(b.runs.list().map((r) => r.envId)).toEqual(['pc'])
    b.pushes.length = 0
    b.runs.drop('pc')
    expect(b.runs.get('pc')).toBeNull()
    expect(b.pushes).toEqual([{ push: 'device-setup-run', envId: 'pc' }])
    b.runs.drop('pc')
    expect(b.pushes).toHaveLength(1)
  })
})
