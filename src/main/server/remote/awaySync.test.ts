import { describe, expect, it, vi } from 'vitest'
import { AWAY_SPACE_HELD } from '@shared/away'
import { AwayService } from '../away'
import { AwaySync } from './awaySync'

const settings = () => {
  const rows = new Map<string, string>()
  return {
    getSetting: (k: string) => rows.get(k) ?? null,
    setSetting: (k: string, v: string | null) => void (v === null ? rows.delete(k) : rows.set(k, v))
  }
}

/** A host: its service, and its clock. */
const host = (environmentId: string, clock: { t: number }) =>
  new AwayService({ ...settings(), environmentId, now: () => clock.t })

/**
 * A Mac's link to the box: requests run the box's RPCs, and the box's push
 * to every socket reaches the Mac's sync while the link is up.
 */
const link = (box: AwayService, boxId: string) => {
  const calls: string[] = []
  const l = {
    id: boxId,
    env: { name: 'box' },
    connected: true,
    calls,
    request: vi.fn(async (method: string, params?: unknown) => {
      if (!l.connected) throw new Error('box is not connected')
      calls.push(method)
      if (method === 'away.get') return box.get()
      if (method === 'away.apply') {
        const applied = box.apply((params as { state: Parameters<AwayService['apply']>[0] }).state)
        return { state: box.get().state, applied }
      }
      throw new Error(`unknown method ${method}`)
    })
  }
  return l
}

/** A Mac with one link to the box, its sync started, the box's push wired. */
const mac = (macId: string, box: AwayService, clock: { t: number }) => {
  const away = host(macId, clock)
  const l = link(box, 'env_box')
  const sync = new AwaySync({ environmentId: macId, away, peers: { get: () => l as never, all: () => [l as never] }, now: () => clock.t, log: () => {} })
  sync.start()
  box.onChange((snapshot) => {
    if (l.connected) sync.onPeerPush('env_box', { push: 'away', ...snapshot })
  })
  return { away, link: l, sync }
}

/** What the saved state says of each kind. */
const kinds = (away: AwayService): { code: boolean; work: boolean } => {
  const { code, work } = away.get().state
  return { code: !!code, work: !!work }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('AwaySync', () => {
  it('sends a flip on the Mac to the box', async () => {
    const clock = { t: 1_000 }
    const box = host('env_box', clock)
    const m = mac('env_mac', box, clock)
    m.away.set({ enabled: true })
    await flush()
    expect(box.get().state).toMatchObject({ enabled: true, code: true, work: true, at: 1_000, by: 'env_mac' })
  })

  it('flips with the box down, and the box takes it on link-up', async () => {
    const clock = { t: 1_000 }
    const box = host('env_box', clock)
    const m = mac('env_mac', box, clock)
    m.link.connected = false
    m.away.set({ enabled: true })
    await flush()
    expect(m.away.on('code:l_repo')).toBe(true)
    expect(box.on('code:l_repo')).toBe(false)
    m.link.connected = true
    await m.sync.linkUp('env_box')
    expect(box.get().state).toMatchObject({ enabled: true, code: true, work: true, at: 1_000, by: 'env_mac' })
  })

  it('takes the box state on link-up when the box flipped later', async () => {
    const clock = { t: 1_000 }
    const box = host('env_box', clock)
    const m = mac('env_mac', box, clock)
    m.away.set({ enabled: true })
    await flush()
    m.link.connected = false
    clock.t = 2_000
    box.set({ enabled: false })
    expect(m.away.on('code:l_repo')).toBe(true)
    m.link.connected = true
    await m.sync.linkUp('env_box')
    expect(m.away.get().state).toMatchObject({ enabled: false, code: false, work: false, at: 2_000, by: 'env_box' })
  })

  it("carries the box's flip to two Macs", async () => {
    const clock = { t: 1_000 }
    const box = host('env_box', clock)
    const a = mac('env_mac_a', box, clock)
    const b = mac('env_mac_b', box, clock)
    box.set({ enabled: true })
    await flush()
    expect(a.away.get().state).toMatchObject({ enabled: true, code: true, work: true, at: 1_000, by: 'env_box' })
    expect(b.away.get().state).toMatchObject({ enabled: true, code: true, work: true, at: 1_000, by: 'env_box' })
  })

  it("never sends a peer's state back to it", async () => {
    const clock = { t: 1_000 }
    const box = host('env_box', clock)
    const m = mac('env_mac', box, clock)
    box.set({ enabled: true })
    await flush()
    expect(m.away.on('code:l_repo')).toBe(true)
    expect(m.link.calls).not.toContain('away.apply')
  })

  it('leaves an older push alone', async () => {
    const clock = { t: 5_000 }
    const box = host('env_box', clock)
    const m = mac('env_mac', box, clock)
    m.away.set({ enabled: true })
    expect(m.sync.onPeerPush('env_box', { push: 'away', state: { enabled: false, at: 4_000, by: 'env_box' }, decided: { since: 0, threads: [] } })).toBe(true)
    expect(m.away.on('code:l_repo')).toBe(true)
  })

  it('passes other pushes on', () => {
    const clock = { t: 1 }
    const m = mac('env_mac', host('env_box', clock), clock)
    expect(m.sync.onPeerPush('env_box', { push: 'resync' })).toBe(false)
  })

  it('carries one kind alone both ways, and an older peer reads it as "both"', async () => {
    const clock = { t: 1_000 }
    const box = host('env_box', clock)
    const m = mac('env_mac', box, clock)
    m.away.set({ work: true })
    await flush()
    expect(kinds(box)).toEqual({ code: false, work: true })
    // What a peer one release behind reads: `enabled` alone, false while one kind still asks him.
    expect(box.get().state.enabled).toBe(false)
    clock.t = 2_000
    box.set({ code: true })
    expect(kinds(m.away)).toEqual({ code: true, work: true })
  })

  it('keeps each kind\'s newest flip: a Code flip made before hearing a Work flip never undoes it', async () => {
    const clock = { t: 1_000 }
    const box = host('env_box', clock)
    const m = mac('env_mac', box, clock)
    m.away.set({ code: true, work: true })
    await flush()
    expect(kinds(box)).toEqual({ code: true, work: true })
    // The link drops; the box turns Work off, then the Mac, not having heard, turns Code off.
    m.link.connected = false
    clock.t = 2_000
    box.set({ work: false })
    clock.t = 3_000
    m.away.set({ code: false })
    expect(kinds(m.away)).toEqual({ code: false, work: true })
    m.link.connected = true
    await m.sync.linkUp('env_box')
    expect(kinds(box)).toEqual({ code: false, work: false })
    expect(kinds(m.away)).toEqual({ code: false, work: false })
  })

  it("keeps Away's sync record with each link: behind from a flip until it reaches the box, in step after", async () => {
    const clock = { t: 1_000 }
    const box = host('env_box', clock)
    const m = mac('env_mac', box, clock)
    const record = () => m.sync.syncRecords()[0]
    expect(record()).toMatchObject({ kind: 'away', host: 'env_mac', state: 'behind', at: null })
    await m.sync.linkUp('env_box')
    expect(record().state).toBe('in-step')
    // A flip with the box down: offline, then behind on reconnect until the link-up exchange.
    m.link.connected = false
    clock.t = 2_000
    m.away.set({ enabled: true })
    expect(record().state).toBe('offline')
    m.link.connected = true
    expect(record().state).toBe('behind')
    clock.t = 3_000
    await m.sync.linkUp('env_box')
    expect(record()).toMatchObject({ state: 'in-step', at: 3_000 })
    // A send the box refuses fails.
    m.link.request.mockImplementationOnce(async () => {
      throw new Error('forbidden: away.apply needs admin')
    })
    clock.t = 4_000
    m.away.set({ enabled: false })
    await flush()
    expect(record()).toMatchObject({ state: 'not-allowed', detail: 'forbidden: away.apply needs admin' })
    // The box's own flip (it still holds the flip of 2_000), pushed: in step again.
    clock.t = 5_000
    box.set({ enabled: false })
    expect(record().state).toBe('in-step')
  })
})

describe('a host this one sends to runs the older build', () => {
  /** A link to an older box: it holds and answers the two kinds alone, as its schema drops everything else. */
  const olderBox = () => {
    let state: Record<string, unknown> = { enabled: false, code: false, work: false, at: 0, by: '' }
    let updated = false
    const strip = (s: Record<string, unknown>) => Object.fromEntries(Object.entries(s).filter(([key]) => key !== 'all' && key !== 'spaces'))
    const l = {
      id: 'env_box',
      env: { name: 'box' },
      connected: true,
      update: () => void (updated = true),
      request: vi.fn(async (method: string, params?: unknown) => {
        // Updated, it speaks in records, though nobody has pressed anything there yet.
        const never = { on: false, at: 0, by: '' }
        if (method === 'away.get') return { state: updated ? { all: { code: never, work: never }, ...state } : strip(state), decided: { since: 0, threads: [] } }
        if (method === 'away.apply') {
          state = (params as { state: Record<string, unknown> }).state
          return { state, applied: true }
        }
        throw new Error(`unknown method ${method}`)
      })
    }
    return l
  }

  it('one workspace is not set alone, with the reason; all workspaces still is; an updated box lifts it', async () => {
    const clock = { t: 1_000 }
    const away = host('env_mac', clock)
    const box = olderBox()
    const sync = new AwaySync({ environmentId: 'env_mac', away, peers: { get: () => box as never, all: () => [box as never] }, now: () => clock.t, log: () => {} })
    sync.start()
    // Before the link has spoken nothing is known of it: the press goes through (awaySpaces.ts keeps it safe).
    away.set({ space: { key: 'chats', on: true } })
    away.set({ space: { key: 'chats', on: false } })
    await sync.linkUp('env_box')
    expect(() => away.set({ space: { key: 'job:studio', on: true } })).toThrow(AWAY_SPACE_HELD)
    expect(away.on('job:studio')).toBe(false)
    expect(Object.keys(away.get().state.spaces ?? {})).not.toContain('job:studio')
    // All workspaces, and an older client's kind, are plain kind records the older box passes on whole.
    clock.t = 2_000
    away.set({ enabled: true })
    expect([away.on('job:studio'), away.on('chats')]).toEqual([true, true])
    away.set({ code: false })
    expect([away.on('job:studio'), away.on('chats')]).toEqual([true, false])
    expect(() => away.set({ space: { key: 'chats', on: true } })).toThrow(AWAY_SPACE_HELD)
    // The box is updated: its next word carries records, and one workspace can be set alone again.
    box.update()
    await sync.linkUp('env_box')
    clock.t = 3_000
    away.set({ space: { key: 'chats', on: true } })
    expect([away.on('chats'), away.on('code:l_repo')]).toEqual([true, false])
  })

  it("an older box's push holds it too, and a link that is gone holds nothing", async () => {
    const clock = { t: 1_000 }
    const away = host('env_mac', clock)
    const box = olderBox()
    let links = [box]
    const sync = new AwaySync({ environmentId: 'env_mac', away, peers: { get: () => links[0] as never, all: () => links as never }, now: () => clock.t, log: () => {} })
    sync.start()
    sync.onPeerPush('env_box', { push: 'away', state: { enabled: false, code: false, work: false, at: 0, by: '' }, decided: { since: 0, threads: [] } })
    expect(() => away.set({ space: { key: 'chats', on: true } })).toThrow(AWAY_SPACE_HELD)
    // Another link speaks in records while the older one is gone: nothing holds.
    const newer = { ...olderBox(), id: 'env_other' }
    newer.update()
    links = [newer]
    await sync.linkUp('env_other')
    away.set({ space: { key: 'chats', on: true } })
    expect(away.on('chats')).toBe(true)
  })
})
