import { describe, expect, it, vi } from 'vitest'
import type { HostKind } from '@shared/computerKind'
import type { Caller } from '../work/modules'
import { links } from '../work/links'
import { ONLY_HE_LINKS } from '../work/links/rule'
import { EVERY_THREAD_ASK_MS, EVERY_THREAD_KEY, EVERY_THREAD_READ_MS, EveryThread, KEPT_ON_THE_BOX, NOT_HIS, setEveryThread, type EveryThreadDeps } from './everyThread'

/**
 * Read every Work thread, attacked (docs/agents/workspace-links.md "Read every Work thread"): the list lives on the
 * box alone, his press writes it, and the box grants it only to a reader on his own computers.
 */

const docket = { host: 'box', workspaceId: 'docket', linkId: 'L-docket' }
const macDocket = { host: 'mac', workspace: { id: 'mac-docket', linkId: 'L-docket' } }

function settings(start: Record<string, string> = {}) {
  const kept = new Map(Object.entries(start))
  return { kept, getSetting: (k: string) => kept.get(k) ?? null, setSetting: (k: string, v: string) => void kept.set(k, v) }
}

function onBox(kinds: Record<string, HostKind> = { mac: 'giver', mini: 'own', pc: 'given', lab: 'managed', old: 'admin' }, o: Partial<EveryThreadDeps> = {}) {
  const store = settings()
  const every = new EveryThread({ environmentId: 'box', settings: store, isBox: () => true, box: () => null, kindOf: (h) => kinds[h] ?? null, ask: async () => false, ...o })
  return { every, store }
}

function onMac(ask: EveryThreadDeps['ask'], o: Partial<EveryThreadDeps> = {}) {
  const store = settings()
  const every = new EveryThread({ environmentId: 'mac', settings: store, isBox: () => false, box: () => 'box', kindOf: () => null, ask, ...o })
  return { every, store }
}

describe('Read every Work thread: the list on the box', () => {
  it('is off for every workspace until he turns it on, and one press turns it off', () => {
    const { every, store } = onBox()
    expect(every.get(docket)).toBe(false)
    every.set(docket, true)
    expect(every.get(docket)).toBe(true)
    expect(JSON.parse(store.kept.get(EVERY_THREAD_KEY)!)).toEqual([docket])
    every.set(docket, true)
    expect(JSON.parse(store.kept.get(EVERY_THREAD_KEY)!)).toHaveLength(1)
    every.set(docket, false)
    expect(every.get(docket)).toBe(false)
  })

  it('names a workspace by its link id across his computers, else by host and id', () => {
    const { every } = onBox()
    every.set(docket, true)
    expect(every.get({ host: 'mac', workspaceId: 'other-id', linkId: 'L-docket' })).toBe(true)
    expect(every.get({ host: 'mac', workspaceId: 'docket', linkId: null })).toBe(false)
    every.set({ host: 'mac', workspaceId: 'solo', linkId: null }, true)
    expect(every.get({ host: 'mac', workspaceId: 'solo', linkId: null })).toBe(true)
    expect(every.get({ host: 'mini', workspaceId: 'solo', linkId: null })).toBe(false)
  })

  it("names the box's own workspace by the link id the box records, never the window's word", () => {
    const { every, store } = onBox(undefined, { ownLinkId: (id) => ({ docket: 'L-docket', solo: null })[id] })
    every.set({ ...docket, linkId: 'L-someone-else' }, true)
    expect(JSON.parse(store.kept.get(EVERY_THREAD_KEY)!)).toEqual([docket])
    expect(every.get({ host: 'mac', workspaceId: 'x', linkId: 'L-someone-else' })).toBe(false)
    every.set({ host: 'box', workspaceId: 'solo', linkId: 'L-docket' }, true)
    expect(JSON.parse(store.kept.get(EVERY_THREAD_KEY)!)).toContainEqual({ host: 'box', workspaceId: 'solo', linkId: null })
    // One of its own it does not hold (gone while the confirm was open) is never turned on; off still takes it away.
    expect(() => every.set({ host: 'box', workspaceId: 'gone', linkId: 'L-gone' }, true)).toThrow(/holds no such workspace/)
    store.setSetting(EVERY_THREAD_KEY, JSON.stringify([{ host: 'box', workspaceId: 'gone', linkId: 'L-gone' }]))
    every.set({ host: 'box', workspaceId: 'gone', linkId: 'L-gone' }, false)
    expect(JSON.parse(store.kept.get(EVERY_THREAD_KEY)!)).toEqual([])
    // Another computer's workspace keeps the word it came with: the box keeps no record of it.
    every.set({ host: 'mac', workspaceId: 'mac-solo', linkId: 'L-mac' }, true)
    expect(JSON.parse(store.kept.get(EVERY_THREAD_KEY)!)).toEqual([{ host: 'mac', workspaceId: 'mac-solo', linkId: 'L-mac' }])
  })

  it("his page's read on the box names its own workspace as the press does", async () => {
    const { every } = onBox(undefined, { ownLinkId: (id) => ({ docket: 'L-docket' })[id] })
    every.set(docket, true)
    expect(await every.read({ ...docket, linkId: 'L-stale' })).toEqual({ on: true, box: 'box' })
    expect(await every.read({ host: 'box', workspaceId: 'gone', linkId: 'L-docket' })).toEqual({ on: false, box: 'box' })
  })

  it('a stored list that is not a list reads as off', () => {
    const { every, store } = onBox()
    store.setSetting(EVERY_THREAD_KEY, '{"not":"a list"}')
    expect(every.get(docket)).toBe(false)
    store.setSetting(EVERY_THREAD_KEY, 'garbage')
    expect(every.get(docket)).toBe(false)
  })

  it('a computer that is not the box keeps no list: it neither reads nor writes one', () => {
    const { every, store } = onMac(async () => true)
    expect(() => every.get(docket)).toThrow(KEPT_ON_THE_BOX)
    expect(() => every.set(docket, true)).toThrow(KEPT_ON_THE_BOX)
    expect(store.kept.size).toBe(0)
  })

  it('a given or managed computer\'s workspace is never put on the list', () => {
    const { every } = onBox()
    expect(() => every.set({ host: 'pc', workspaceId: 'w', linkId: null }, true)).toThrow(/given or managed/)
    expect(() => every.set({ host: 'lab', workspaceId: 'w', linkId: null }, true)).toThrow(/given or managed/)
    // Off is always his: a press that empties the list is never refused.
    expect(() => every.set({ host: 'pc', workspaceId: 'w', linkId: null }, false)).not.toThrow()
  })
})

describe('Read every Work thread: the grant', () => {
  it('the box grants a reader of a listed workspace on itself or on a giver or own computer, and no other', async () => {
    const { every } = onBox()
    every.set(docket, true)
    expect(await every.granted({ host: 'box', workspace: { id: 'docket', linkId: 'L-docket' } })).toBe(true)
    expect(await every.granted(macDocket)).toBe(true)
    expect(await every.granted({ host: 'mini', workspace: { id: 'x', linkId: 'L-docket' } })).toBe(true)
    // A peer host claiming it: a given, managed, old-key or unknown computer naming the workspace gets nothing.
    for (const host of ['pc', 'lab', 'old', 'stranger']) expect(await every.granted({ host, workspace: { id: 'docket', linkId: 'L-docket' } })).toBe(false)
    // Another workspace, or none, gets nothing.
    expect(await every.granted({ host: 'mac', workspace: { id: 'site', linkId: 'L-site' } })).toBe(false)
  })

  it('the box answers a computer\'s ask only when that computer is his own', () => {
    const { every } = onBox()
    every.set(docket, true)
    expect(every.answer('mac', macDocket)).toBe(true)
    expect(every.answer('mini', macDocket)).toBe(true)
    for (const from of ['pc', 'lab', 'old', 'stranger']) expect(() => every.answer(from, macDocket)).toThrow(/refused/)
  })

  it('a computer asks the box for each read, never a copy: off on the box is off there by the next ask', async () => {
    const { every: box } = onBox()
    box.set(docket, true)
    let t = 0
    const ask = vi.fn(async (_box: string, reader: Parameters<EveryThread['granted']>[0]) => box.answer('mac', reader))
    const { every: mac, store } = onMac(ask, { now: () => t })
    expect(await mac.granted(macDocket)).toBe(true)
    // Asks inside one list or search share one answer.
    expect(await mac.granted(macDocket)).toBe(true)
    expect(ask).toHaveBeenCalledTimes(1)
    box.set(docket, false)
    t += EVERY_THREAD_ASK_MS + 1
    expect(await mac.granted(macDocket)).toBe(false)
    expect(ask).toHaveBeenCalledTimes(2)
    // Nothing was kept on the Mac.
    expect(store.kept.size).toBe(0)
  })

  it('a computer whose box is out of reach, slow or refusing reads no Work thread through the switch', async () => {
    vi.useFakeTimers()
    try {
      const slow = onMac(() => new Promise<boolean>(() => {}))
      const pending = slow.every.granted(macDocket)
      await vi.advanceTimersByTimeAsync(EVERY_THREAD_ASK_MS + 1)
      expect(await pending).toBe(false)
    } finally {
      vi.useRealTimers()
    }
    expect(await onMac(async () => { throw new Error('offline') }).every.granted(macDocket)).toBe(false)
    expect(await onMac(async () => true, { box: () => null }).every.granted(macDocket)).toBe(false)
    // An answer that is not a plain yes is a no.
    expect(await onMac(async () => 'yes' as unknown as boolean).every.granted(macDocket)).toBe(false)
  })

  it('a reader with no workspace is granted nothing', async () => {
    const { every } = onBox()
    every.set(docket, true)
    expect(await every.granted({ host: 'box' })).toBe(false)
  })
})

describe('Read every Work thread: his press', () => {
  const request = (method: string, params: unknown) => ({ method, params }) as never
  const ctx = { db: null, host: 'box', log: () => {}, push: () => {} } as never
  const him: Caller = { kind: 'local', caps: ['read', 'operate', 'approve', 'admin'] }

  it('a thread, a peer host, an MCP key or a read key never turns it on; his press does', async () => {
    const { every, store } = onBox()
    setEveryThread(every)
    try {
      for (const by of [
        { kind: 'model', caps: [], sessionId: 's1' },
        { kind: 'remote', caps: ['read', 'operate', 'approve', 'admin'], peer: 'mac' },
        { kind: 'remote', caps: ['read', 'operate', 'approve', 'admin'], audience: 'mcp' },
        { kind: 'remote', caps: ['read'], audience: 'client' }
      ] as Caller[])
        await expect(links.handle!(request('work.links.setEveryThread', { ...docket, on: true }), ctx, by)).rejects.toThrow(ONLY_HE_LINKS)
      expect(store.kept.size).toBe(0)
      expect(await links.handle!(request('work.links.setEveryThread', { ...docket, on: true }), ctx, him)).toEqual({ handled: true, result: { on: true, box: 'box' } })
      // Reading whether it is on is a plain read; off is his press too.
      expect(await links.handle!(request('work.links.everyThread', docket), ctx, { kind: 'model', caps: [], sessionId: 's1' } as Caller)).toEqual({ handled: true, result: { on: true, box: 'box' } })
      await expect(links.handle!(request('work.links.setEveryThread', { ...docket, on: false }), ctx, { kind: 'model', caps: [], sessionId: 's1' } as Caller)).rejects.toThrow(ONLY_HE_LINKS)
      expect(await links.handle!(request('work.links.setEveryThread', { ...docket, on: false }), ctx, him)).toEqual({ handled: true, result: { on: false, box: 'box' } })
    } finally {
      setEveryThread(null)
    }
  })

  it("a computer's page reads it from the box and learns where his press goes; a box out of reach fails the read", async () => {
    const { every: box } = onBox()
    box.set(docket, true)
    const ask = vi.fn(async (_b: string, reader: Parameters<EveryThread['granted']>[0]) => box.answer('mac', reader))
    setEveryThread(onMac(ask).every)
    try {
      expect(await links.handle!(request('work.links.everyThread', { host: 'mac', workspaceId: 'mac-docket', linkId: 'L-docket' }), ctx, him)).toEqual({ handled: true, result: { on: true, box: 'box' } })
      setEveryThread(onMac(async () => { throw new Error('offline') }).every)
      await expect(links.handle!(request('work.links.everyThread', docket), ctx, him)).rejects.toThrow('offline')
      // A computer with no box has no list: off, and nowhere to press.
      setEveryThread(onMac(async () => true, { box: () => null }).every)
      expect(await links.handle!(request('work.links.everyThread', docket), ctx, him)).toEqual({ handled: true, result: { on: false, box: null } })
      // A given or managed computer the box will not answer: no row, rather than a Retry that cannot work.
      setEveryThread(onMac(async () => { throw new Error(NOT_HIS) }).every)
      expect(await links.handle!(request('work.links.everyThread', docket), ctx, him)).toEqual({ handled: true, result: { on: false, box: null } })
      // The page's read waits a cross-host call's while, not a list's 2 s; an answer that is not one fails it.
      const waits: number[] = []
      setEveryThread(onMac(async (_b, _r, ms) => (waits.push(ms), true)).every)
      await links.handle!(request('work.links.everyThread', docket), ctx, him)
      expect(waits).toEqual([EVERY_THREAD_READ_MS])
      setEveryThread(onMac(async () => { throw new Error('the box answered something else') }).every)
      await expect(links.handle!(request('work.links.everyThread', docket), ctx, him)).rejects.toThrow('something else')
    } finally {
      setEveryThread(null)
    }
  })

  it('a computer that is not the box refuses the press: the list has one home', async () => {
    setEveryThread(null)
    await expect(links.handle!(request('work.links.setEveryThread', { ...docket, on: true }), ctx, him)).rejects.toThrow(KEPT_ON_THE_BOX)
    const { every } = onMac(async () => true)
    setEveryThread(every)
    try {
      await expect(links.handle!(request('work.links.setEveryThread', { ...docket, on: true }), ctx, him)).rejects.toThrow(KEPT_ON_THE_BOX)
    } finally {
      setEveryThread(null)
    }
  })
})
