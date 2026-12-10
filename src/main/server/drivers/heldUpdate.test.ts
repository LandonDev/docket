import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProviderId } from '@shared/catalog'
import type { DoctorReport } from './binaries'
import { HeldUpdates, type HeldDeps } from './heldUpdate'

const ROW: DoctorReport = { found: true, version: 'codex-cli 0.170.0', update: { installer: 'npm', newest: '0.171.0', behind: true, canUpdate: true } } as DoctorReport
const UPDATED: DoctorReport = { found: true, version: 'codex-cli 0.171.0', update: { installer: 'npm', newest: '0.171.0', behind: false, canUpdate: true } } as DoctorReport

function rig(platform: NodeJS.Platform, busy: string[]) {
  const steps: string[] = []
  const deps: HeldDeps = {
    platform,
    busy: () => [...busy],
    release: (provider, paused) => void steps.push(`release ${provider} [${paused.join(',')}]`),
    pause: async (ids) => void steps.push(`pause [${ids.join(',')}]`),
    resume: async (ids) => void steps.push(`resume [${ids.join(',')}]`),
    update: async (provider, before) => {
      await before()
      steps.push(`update ${provider}`)
      return UPDATED
    },
    row: async () => ROW,
    everyMs: 1_000,
    log: () => {}
  }
  return { held: new HeldUpdates(deps), deps, steps, busy }
}

afterEach(() => vi.useRealTimers())

describe("an agent app's update while its threads run (K2's Windows rule)", () => {
  it('off Windows updates at once, whatever runs: a running thread keeps the binary it started with', async () => {
    const { held, steps } = rig('darwin', ['t1'])
    expect(await held.update('codex')).toBe(UPDATED)
    expect(steps).toEqual(['update codex'])
  })

  it('on Windows with none mid-turn puts down the ones at rest inside the gate, then updates', async () => {
    const { held, steps } = rig('win32', [])
    expect(await held.update('codex')).toBe(UPDATED)
    expect(steps).toEqual(['release codex []', 'update codex'])
  })

  it('on Windows waits for the threads mid-turn, says how many, and updates once the last is done', async () => {
    vi.useFakeTimers()
    const { held, steps, busy } = rig('win32', ['t1', 't2'])
    const row = await held.update('codex')
    expect(row.update?.waitingOn).toBe(2)
    expect(steps).toEqual([])
    // A second press joins the wait; a Doctor read says it too.
    await held.update('codex')
    expect(held.withWaiting('codex', ROW).update?.waitingOn).toBe(2)
    busy.splice(0, 1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(steps).toEqual([])
    expect(held.withWaiting('codex', ROW).update?.waitingOn).toBe(1)
    busy.splice(0, 1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(steps).toEqual(['release codex []', 'update codex'])
    expect(held.withWaiting('codex', ROW)).toBe(ROW)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(steps).toHaveLength(2)
  })

  it('"now" on Windows pauses the threads mid-turn, puts their harnesses down, updates and resumes them', async () => {
    const { held, steps } = rig('win32', ['t1'])
    expect(await held.update('codex', 'now')).toBe(UPDATED)
    expect(steps).toEqual(['pause [t1]', 'release codex [t1]', 'update codex', 'resume [t1]'])
  })

  it('"now" resumes them when the update fails, and ends a wait already armed', async () => {
    vi.useFakeTimers()
    const { held, deps, steps, busy } = rig('win32', ['t1'])
    await held.update('codex')
    deps.update = async (_p: ProviderId, before) => {
      await before()
      throw new Error('EBUSY: codex.exe')
    }
    await expect(held.update('codex', 'now')).rejects.toThrow('EBUSY')
    expect(steps).toEqual(['pause [t1]', 'release codex [t1]', 'resume [t1]'])
    busy.length = 0
    await vi.advanceTimersByTimeAsync(5_000)
    expect(steps).toHaveLength(3)
  })
})
