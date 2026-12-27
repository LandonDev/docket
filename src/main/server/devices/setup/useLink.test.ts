import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DevicesPush, SetupStepRow } from '@shared/contract-devices'
import type { RunFacts, SetupRun } from '@shared/setupRun'
import { HEAR_MS, QUIET_MS, RUN_TICK_MS, SETUP_STATE, SetupThisPc, type UseLinkDeps } from './useLink'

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
  let writes = 0
  let reads = 0
  const clock = { now: 1_000 }
  const store = { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: string | null) => void (writes++, v === null ? settings.delete(k) : settings.set(k, v)) }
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
    facts: async () => (reads++, current),
    box: (envId: string) => (opts.box === false || envId !== 'env_box' ? null : box),
    now: () => clock.now,
    log: () => {}
  } as unknown as UseLinkDeps
  const pc = new SetupThisPc(deps)
  made.push(pc)
  writes = 0
  return { pc, pushes, puts, leaves, current, boxHolds, clock, writes: () => writes, reads: () => reads }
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

  it('leaves here and on the box, and hears the giver pick it up in the box\'s answer', async () => {
    const w = world(allowed, { kind: 'own' })
    await w.pc.leave(true)
    expect(w.pc.state()!.leftAt).toBe(1_000)
    expect(w.leaves).toEqual([{ op: 'leave', envId: 'env_pc', left: true }])
    // The giver picked it up: the box holds no leave, and the next write says so.
    w.boxHolds.leftAt = null
    await w.pc.publish()
    expect(w.pc.state()!.leftAt).toBeNull()
    // …and a leave made on the giver reaches this computer the same way, by the record written once in a while.
    w.boxHolds.leftAt = 7
    w.clock.now += HEAR_MS
    await w.pc.publish()
    expect(w.pc.state()!.leftAt).toBe(7)
  })

  it('a fold that moved nothing writes no row, pushes nothing and sends the box nothing until it is owed a hearing', async () => {
    const w = world(allowed, { kind: 'own' })
    await w.pc.publish()
    const [writes, pushes, puts] = [w.writes(), w.pushes.length, w.puts.length]
    expect(puts).toBe(1)
    for (let i = 0; i < 5; i++) {
      w.clock.now += RUN_TICK_MS
      await w.pc.publish()
    }
    expect([w.writes(), w.pushes.length, w.puts.length]).toEqual([writes, pushes, puts])
    // Ten minutes on, the record goes again so the box's answer can carry a leave.
    w.clock.now += HEAR_MS
    await w.pc.publish()
    expect(w.puts).toHaveLength(puts + 1)
    // A move writes, pushes and sends at once.
    w.current.kind = 'given'
    w.clock.now += 1
    await w.pc.publish()
    expect(w.puts).toHaveLength(puts + 2)
    expect(w.writes()).toBeGreaterThan(writes)
  })

  it('reads every half minute while it moves, one in five minutes once quiet ten, and fresh when a window reads it', async () => {
    vi.useFakeTimers()
    try {
      const w = world(allowed, { kind: 'own' })
      w.pc.resume()
      await vi.advanceTimersByTimeAsync(0)
      const step = async (ms: number) => {
        w.clock.now += ms
        await vi.advanceTimersByTimeAsync(ms)
      }
      const at = w.reads()
      for (let t = 0; t < QUIET_MS; t += RUN_TICK_MS) await step(RUN_TICK_MS)
      expect(w.reads() - at).toBe(QUIET_MS / RUN_TICK_MS)
      const quiet = w.reads()
      for (let t = 0; t < QUIET_MS; t += RUN_TICK_MS) await step(RUN_TICK_MS)
      expect(w.reads() - quiet).toBe(2)
      // A window opens the checklist: it is read now.
      await step(RUN_TICK_MS)
      const before = w.reads()
      w.pc.state()
      await vi.advanceTimersByTimeAsync(0)
      expect(w.reads()).toBe(before + 1)
    } finally {
      vi.useRealTimers()
    }
  })

})

describe('who a setup link sets up', () => {
  it('refuses the home box before it opens the link', async () => {
    let asked = 0
    const pc = new SetupThisPc({ home: true, platform: 'linux', fetch: async () => (asked++, new Response('{}')), store: { getSetting: () => null, setSetting: () => {} } } as unknown as UseLinkDeps)
    made.push(pc)
    await expect(pc.start('https://box.example/#setup=x')).rejects.toThrow('This is the home box')
    expect(asked).toBe(0)
  })

  it('gives a worker its accounts and nothing of Work, LifeOS or folders', () => {
    const stepsOf = (worker: boolean) =>
      (new SetupThisPc({ worker, platform: 'linux', store: { getSetting: () => null, setSetting: () => {} } } as unknown as UseLinkDeps) as unknown as { stepsFor(i: unknown): SetupStepRow[] })
        .stepsFor({ accounts: true, lifeos: true, reader: false, folders: true })
        .map((r) => r.step)
    expect(stepsOf(true)).toEqual(['link', 'allow', 'accounts'])
    expect(stepsOf(false)).toEqual(['link', 'allow', 'accounts', 'work', 'folders'])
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
