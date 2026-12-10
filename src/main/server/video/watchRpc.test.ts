import { describe, expect, it } from 'vitest'
import { LOCAL_PRINCIPAL, type Capability, type Principal } from '@shared/capabilities'
import type { VideoPublishArgs } from '@shared/contract-videopublish'
import type { KeyKind } from '@shared/video/watchRule'
import type { VideoFeed } from './feed'
import { VideoPublisher } from './publisher'
import { VideoRelay } from './relay'
import { VideoRpc, mayWatchWorkTile, type VideoAsk, type VideoSource } from './rpc'

/** The watch rule as `video.open` asks it on the box, and as a Mac or a PC asks it before it publishes (shared/video/watchRule.ts). */

const feed = (): VideoFeed => ({ start: () => {}, ack: () => {}, input: () => {}, close: () => {} }) as unknown as VideoFeed
const key = (keyId: string, caps: Capability[] = ['read', 'approve'], extra: Partial<Extract<Principal, { kind: 'remote' }>> = {}): Principal => ({ kind: 'remote', keyId, name: `key ${keyId}`, audience: 'client', caps, ...extra })

/** A Work tile like the VM's: the holder's thread, asked of the rule. */
function workTile(holder: () => string | null): VideoSource & { asks: VideoAsk[] } {
  const asks: VideoAsk[] = []
  return {
    asks,
    async open(ask) {
      asks.push(ask)
      if (!mayWatchWorkTile(ask, holder())) return { ok: false, reason: 'refused' }
      return { ok: true, feed: feed(), width: 1280, height: 800, fps: 60, scope: 'watch' }
    }
  }
}

function box(kinds: Record<string, KeyKind>, sectors: Record<string, string> = {}) {
  const rpc = new VideoRpc(new VideoRelay(), { mintStreamTicket: () => ({ ticket: 't', expiresIn: 30 }) }, () => false, {
    kindOfKey: (id) => kinds[id] ?? null,
    nameOf: (id) => (id === 'giver' ? 'MacBook Pro' : null),
    sectorOf: (thread) => sectors[thread] ?? null
  })
  return rpc
}

const caller = (principal: Principal) => ({ principal, connection: {}, connectionId: 'c' })

describe('video.open names the viewer by the watch rule', () => {
  const kinds: Record<string, KeyKind> = { giver: { kind: 'giver' }, mini: { kind: 'own' }, pc: { kind: 'given' }, purdue: { kind: 'managed', sector: 'purdue' }, old: { kind: 'admin' } }

  it("each key reads as its computer's kind, a phone as the phone, an old full key as given, with the computer's name", () => {
    const rpc = box(kinds)
    expect(rpc.viewerOf(key('giver', ['admin']))).toMatchObject({ kind: 'giver', name: 'MacBook Pro' })
    expect(rpc.viewerOf(key('mini', ['approve', 'device'])).kind).toBe('own')
    expect(rpc.viewerOf(key('pc', ['approve', 'device'])).kind).toBe('given')
    expect(rpc.viewerOf(key('purdue', ['approve', 'device']))).toMatchObject({ kind: 'managed', sector: 'purdue' })
    expect(rpc.viewerOf(key('old', ['admin'])).kind).toBe('given')
    expect(rpc.viewerOf(key('phone', ['read', 'approve'], { client: 'phone' }))).toMatchObject({ kind: 'phone', name: 'key phone' })
  })

  it("the box's own socket, an mcp key and a key without approve are refused before any source is asked", async () => {
    const rpc = box(kinds)
    const tile = workTile(() => null)
    rpc.addSource(tile)
    expect(await rpc.open({ threadId: 'x', maxEdge: 1280 }, caller(LOCAL_PRINCIPAL))).toEqual({ ok: false, reason: 'refused' })
    expect(await rpc.open({ threadId: 'x', maxEdge: 1280 }, caller(key('giver', ['admin'], { audience: 'mcp' })))).toEqual({ ok: false, reason: 'refused' })
    expect(await rpc.open({ threadId: 'x', maxEdge: 1280 }, caller(key('giver', ['read', 'operate'])))).toEqual({ ok: false, reason: 'refused' })
    expect(tile.asks).toEqual([])
  })

  it('every source is told the viewer', async () => {
    const rpc = box(kinds)
    const tile = workTile(() => 't1')
    rpc.addSource(tile)
    await rpc.open({ threadId: 'x', maxEdge: 1280 }, caller(key('mini', ['approve', 'device'])))
    expect(tile.asks[0]?.viewer?.kind).toBe('own')
  })

  it('a Work tile goes to the giver, the phone, own and given windows, whoever holds it', async () => {
    const rpc = box(kinds)
    rpc.addSource(workTile(() => null))
    for (const p of [key('giver', ['admin']), key('phone', ['approve'], { client: 'phone' }), key('mini', ['approve', 'device']), key('pc', ['approve', 'device'])])
      expect((await rpc.open({ threadId: 'x', maxEdge: 1280 }, caller(p))).ok).toBe(true)
  })

  it("a managed window's ask to drive reaches no source: it watches only", async () => {
    const rpc = box(kinds, { t1: 'purdue' })
    const tile = workTile(() => 't1')
    rpc.addSource(tile)
    await rpc.open({ threadId: 'x', maxEdge: 1280, drive: true }, caller(key('purdue', ['approve', 'device'])))
    await rpc.open({ threadId: 'x', maxEdge: 1280, drive: true }, caller(key('giver', ['admin'])))
    expect(tile.asks.map((a) => a.drive)).toEqual([false, true])
  })

  it("a managed window sees a Work tile only while a Work thread of its own sector holds it (narrowed)", async () => {
    let holder: string | null = 'purdue-thread'
    const rpc = box(kinds, { 'purdue-thread': 'purdue', 'cosmic-thread': 'cosmic' })
    rpc.addSource(workTile(() => holder))
    const purdue = caller(key('purdue', ['approve', 'device']))
    expect((await rpc.open({ threadId: 'x', maxEdge: 1280 }, purdue)).ok).toBe(true)
    holder = 'cosmic-thread'
    expect(await rpc.open({ threadId: 'x', maxEdge: 1280 }, purdue)).toEqual({ ok: false, reason: 'refused' })
    holder = 'code-thread'
    expect(await rpc.open({ threadId: 'x', maxEdge: 1280 }, purdue)).toEqual({ ok: false, reason: 'refused' })
    holder = null
    expect(await rpc.open({ threadId: 'x', maxEdge: 1280 }, purdue)).toEqual({ ok: false, reason: 'refused' })
  })
})

describe('the machine asks the rule again before it publishes', () => {
  const args = (viewer?: VideoPublishArgs['viewer'], owner?: boolean): VideoPublishArgs => ({ key: 'k', publish: 'abcdefgh', ticket: 't', maxEdge: 1280, ...(viewer ? { viewer, viewerName: 'MacBook Pro' } : {}), ...(owner ? { owner } : {}) })
  const publisher = (o: { watch?: (v: string) => boolean; remote?: (owner?: boolean) => boolean }) => {
    const opened: VideoAsk[] = []
    const p = new VideoPublisher({
      remote: o.remote ?? (() => true),
      ...(o.watch ? { watch: o.watch } : {}),
      source: { open: async (ask) => (opened.push(ask), { ok: false, reason: 'unsupported' }) },
      urlOf: () => 'wss://box.example/ws',
      link: () => null
    })
    return { p, opened }
  }

  it('its own rule and switch decide for a viewer the box names', async () => {
    const seen: string[] = []
    const { p, opened } = publisher({ watch: (v) => (seen.push(v), v !== 'phone') })
    expect(await p.publish('box', args('phone'))).toEqual({ ok: false, reason: 'off' })
    expect(opened).toEqual([])
    await p.publish('box', args('giver', true))
    expect(seen).toEqual(['phone', 'giver'])
    expect(opened).toHaveLength(1)
  })

  it('a box before S1 names no viewer: its owner flag reads as his window, else the phone, and the rule is asked', async () => {
    const seen: string[] = []
    const { p } = publisher({ watch: (v) => (seen.push(v), v === 'giver') })
    expect(await p.publish('box', args(undefined))).toEqual({ ok: false, reason: 'off' })
    await p.publish('box', args(undefined, true))
    expect(seen).toEqual(['phone', 'giver'])
  })

  it('with no rule wired the switch reads owner as before', async () => {
    const asked: (boolean | undefined)[] = []
    const { p } = publisher({ remote: (owner) => (asked.push(owner), owner === true) })
    expect(await p.publish('box', args('phone'))).toEqual({ ok: false, reason: 'off' })
    await p.publish('box', args('own'))
    expect(asked).toEqual([false, true])
  })
})
