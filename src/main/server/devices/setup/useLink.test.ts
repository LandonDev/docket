import { afterEach, describe, expect, it } from 'vitest'
import type { DevicesPush, SetupStepRow } from '@shared/contract-devices'
import type { RunFacts, SetupRun } from '@shared/setupRun'
import { SETUP_STATE, SetupThisPc, type UseLinkDeps } from './useLink'

/**
 * The computer's half of the one checklist (useLink.ts "the one checklist"): a setup already past its claim, read from
 * its saved state, folded with what the computer knows and written to the box once Allow is done.
 */

const made: SetupThisPc[] = []
afterEach(() => {
  for (const pc of made.splice(0)) pc.close()
})

function world(steps: SetupStepRow[], facts: Partial<RunFacts> = {}, opts: { box?: boolean; leftAt?: number | null } = {}) {
  const settings = new Map<string, string>()
  const store = { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: string | null) => void (v === null ? settings.delete(k) : settings.set(k, v)) }
  store.setSetting(
    SETUP_STATE,
    JSON.stringify({ origin: 'https://box.example', giver: 'MacBook Pro', pairingId: 'p1', boxEnvId: 'env_box', expiresAt: 0, words: ['a', 'b', 'c'], items: { accounts: true, lifeos: false, reader: false, folders: false }, steps })
  )
  const pushes: DevicesPush[] = []
  const puts: SetupRun[] = []
  const leaves: unknown[] = []
  const boxHolds = { leftAt: opts.leftAt ?? null }
  const current: RunFacts = { kind: null, sync: null, readiness: null, ...facts }
  const box = {
    request: async <T,>(method: string, params?: unknown): Promise<T> => {
      const op = (params as { op?: string }).op
      if (method === 'devices.run' && op === 'put') {
        puts.push((params as { run: SetupRun }).run)
        return { ok: true, leftAt: boxHolds.leftAt } as T
      }
      if (method === 'devices.run' && op === 'leave') {
        leaves.push(params)
        return { run: null } as T
      }
      throw new Error(`unexpected ${method}`)
    }
  }
  const deps = {
    environmentId: 'env_pc',
    allowHttp: false,
    platform: 'darwin',
    fetch: (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch,
    identity: { keys: () => ({}), publicIdentity: () => ({}) },
    given: { pins: () => null, pinGiver: async () => {}, abandon: async () => {} },
    savedHosts: () => [],
    saveBox: async () => {},
    store,
    codes: { read: () => null, write: () => {}, clear: () => {} },
    installLifeos: async () => ({ ok: true }),
    signInWork: async () => ({ outcome: 'signed-in' }),
    setWork: () => {},
    addFolders: (p: string[]) => p,
    push: (p: DevicesPush) => void pushes.push(p),
    name: () => 'Mac mini',
    facts: async () => current,
    box: (envId: string) => (opts.box === false || envId !== 'env_box' ? null : box),
    now: () => 1_000,
    log: () => {}
  } as unknown as UseLinkDeps
  const pc = new SetupThisPc(deps)
  made.push(pc)
  return { pc, pushes, puts, leaves, current, boxHolds }
}

const allowed: SetupStepRow[] = [
  { step: 'link', state: 'done' },
  { step: 'allow', state: 'done' },
  { step: 'accounts', state: 'done' }
]

describe('the one checklist on the computer', () => {
  it('folds the link steps with its kind, sync and Ready for work, keeps it, and writes it to the box under its own id', async () => {
    const w = world(allowed, { kind: 'own', sync: [{ kind: 'memory', host: 'env_pc', state: 'in-step', at: 5, tried: 5, pending: null, detail: null }] })
    await w.pc.publish()
    const state = w.pc.state()!
    expect(state.rows?.map((r) => r.step)).toEqual(['link', 'allow', 'kind', 'accounts', 'sync:memory', 'ready'])
    expect(state.done).toBe(false)
    expect(w.puts).toHaveLength(1)
    expect(w.puts[0]).toMatchObject({ envId: 'env_pc', name: 'Mac mini', giver: 'MacBook Pro', startedAt: 1_000, at: 1_000, leftAt: null })
    expect(w.puts[0].rows).toEqual(state.rows)
    expect(w.pushes).toContainEqual({ push: 'device-setup-run', envId: 'env_pc' })
  })

  it('writes nothing to the box before Allow: its key cannot until then', async () => {
    const w = world([
      { step: 'link', state: 'done' },
      { step: 'allow', state: 'working' }
    ])
    await w.pc.publish()
    expect(w.pc.state()!.rows?.length).toBeGreaterThan(0)
    expect(w.puts).toHaveLength(0)
  })

  it('is done once every row is done, Ready for work last', async () => {
    const w = world(allowed, { kind: 'given', sync: [], readiness: { platform: 'darwin', at: 1, rows: [{ check: 'keeper', title: 'Kept running', state: 'ready', line: 'On' }] } })
    await w.pc.publish()
    expect(w.pc.state()!.done).toBe(true)
    expect(w.puts.at(-1)!.rows.at(-1)).toEqual({ step: 'ready', state: 'done' })
  })

  it('carries on after a restart: resume folds and writes again', async () => {
    const w = world(allowed, { kind: 'own' })
    w.pc.resume()
    await w.pc.publish()
    expect(w.puts.length).toBeGreaterThan(0)
  })

  it('leaves here and on the box, and hears the giver pick it up in the box\'s answer', async () => {
    const w = world(allowed, { kind: 'own' })
    await w.pc.leave(true)
    expect(w.pc.state()!.leftAt).toBe(1_000)
    expect(w.leaves).toEqual([{ op: 'leave', envId: 'env_pc', left: true }])
    // The giver picked it up: the box holds no leave, and the next write says so.
    w.boxHolds.leftAt = null
    await w.pc.publish()
    expect(w.pc.state()!.leftAt).toBeNull()
    // …and a leave made on the giver reaches this computer the same way.
    w.boxHolds.leftAt = 7
    await w.pc.publish()
    expect(w.pc.state()!.leftAt).toBe(7)
  })

  it('a box out of reach keeps the checklist here, and the next fold tries again', async () => {
    const w = world(allowed, { kind: 'own' }, { box: false })
    await w.pc.publish()
    expect(w.pc.state()!.rows?.length).toBeGreaterThan(0)
    expect(w.puts).toHaveLength(0)
  })

  it('forgets the checklist with the rest of the setup at Remove', async () => {
    const w = world(allowed, { kind: 'own' })
    await w.pc.publish()
    await w.pc.halt()
    w.pc.forget()
    expect(w.pc.state()).toBeNull()
  })
})

describe('a launch link on a linked computer', () => {
  const bare = (over: Partial<UseLinkDeps>) => {
    const settings = new Map<string, string>()
    const deps = {
      given: { pins: () => null },
      savedHosts: () => [],
      store: { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: string | null) => void (v === null ? settings.delete(k) : settings.set(k, v)) },
      ...over
    } as unknown as UseLinkDeps
    const pc = new SetupThisPc(deps)
    made.push(pc)
    return { pc, settings }
  }

  it('is linked with a giver, a setup under way or any saved host, and not on a fresh install', () => {
    expect(bare({}).pc.linked()).toBe(false)
    expect(bare({ savedHosts: () => [{ id: 'env_box' }] }).pc.linked()).toBe(true)
    expect(bare({ given: { pins: () => ({}) } as unknown as UseLinkDeps['given'] }).pc.linked()).toBe(true)
    const under = bare({})
    under.settings.set(SETUP_STATE, JSON.stringify({ steps: [] }))
    expect(under.pc.linked()).toBe(true)
  })
})
