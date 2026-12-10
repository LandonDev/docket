import { describe, expect, it, vi } from 'vitest'
import { LOCAL_PRINCIPAL, type Capability, type Principal } from '@shared/capabilities'
import { VIDEO_CLOSE } from '@shared/contract-video'
import { MESSAGE_TYPES, encodeAck, encodeInput, encodePing, encodePong, header, parseFrame, parseInput, parsePong } from '@shared/video/nsl1'
import type { StreamClaim } from '../remote/auth'
import { FakeFeed } from './feed'
import { VideoRelay, type StreamGrant, type ViewerSocket } from './relay'
import { VideoRpc, type VideoOpening, type VideoSource } from './rpc'
import { BoxVideo } from '../work/browser/box/video'

/** A viewer's socket as the relay sees one: what it was sent, and how it was closed. */
class FakeSocket implements ViewerSocket {
  bufferedAmount = 0
  readonly sent: Uint8Array[] = []
  closed: { code: number; reason: string } | null = null
  private readonly handlers: { message: ((data: Buffer, isBinary: boolean) => void)[]; close: (() => void)[] } = { message: [], close: [] }
  send(data: Uint8Array): void {
    this.sent.push(data)
  }
  close(code: number, reason: string): void {
    if (this.closed) return
    this.closed = { code, reason }
    for (const fn of this.handlers.close) fn()
  }
  on(event: 'message' | 'close', fn: never): void {
    ;(this.handlers[event] as unknown[]).push(fn)
  }
  /** the viewer sends a binary message */
  say(bytes: Uint8Array): void {
    for (const fn of this.handlers.message) fn(Buffer.from(bytes), true)
  }
  /** the viewer sends text, which the wire never carries */
  text(words: string): void {
    for (const fn of this.handlers.message) fn(Buffer.from(words), false)
  }
  /** the viewer's end drops */
  drop(): void {
    this.close(1006, '')
  }
}

const KEY = { keyId: 'k1' }
const asker = {}
function joined(relay: VideoRelay, grant: Partial<StreamGrant> = {}) {
  const feed = new FakeFeed()
  const full: StreamGrant = { thread: 't1', scope: 'watch', holder: KEY, connection: asker, feed, ...grant }
  const id = relay.open(full)
  const socket = new FakeSocket()
  const claim: StreamClaim = { stream: id, scope: full.scope, holder: full.holder }
  expect(relay.attach(claim, socket)).toBe(true)
  return { id, feed, socket, claim }
}

describe('VideoRelay', () => {
  it('passes frames to the viewer as they came, and starts the feed only when the viewer joins', () => {
    const relay = new VideoRelay()
    const feed = new FakeFeed()
    const id = relay.open({ thread: 't1', scope: 'watch', holder: KEY, connection: asker, feed })
    expect(feed.started).toBe(false)
    const socket = new FakeSocket()
    expect(relay.attach({ stream: id, scope: 'watch', holder: KEY }, socket)).toBe(true)
    expect(feed.started).toBe(true)
    feed.push({ size: 900 })
    feed.push({ size: 40 })
    expect(socket.sent.map((b) => parseFrame(b).sequence)).toEqual([1, 2])
    expect(parseFrame(socket.sent[0])).toMatchObject({ keyframe: true, width: 1280, height: 800 })
    expect(socket.sent[0].byteLength).toBe(20 + 12 + 900)
  })

  it('sends a cursor only to viewers that ask and can use it', () => {
    const relay = new VideoRelay()
    const asks = joined(relay, { accepts: ['cursor'] })
    const pong = joined(relay, { accepts: ['pong'] })
    const phone = joined(relay)
    const vga = joined(relay, { accepts: ['cursor'], cursor: false })
    const shape = header(MESSAGE_TYPES.cursor, 1, 0, 8)
    for (const { feed } of [asks, pong, phone, vga]) {
      feed.raw(shape)
      feed.raw(encodePong(1, 2))
      feed.raw(header(MESSAGE_TYPES.controlReady, 1, 0, 4))
      feed.push()
    }
    expect(asks.socket.sent[0]).toBe(shape)
    expect(asks.socket.sent).toHaveLength(2)
    for (const { socket } of [pong, phone, vga]) {
      expect(socket.sent).toHaveLength(1)
      expect(parseFrame(socket.sent[0]).sequence).toBe(1)
    }
    relay.shutdown()
  })

  it('answers pings itself with the median capture wait and never passes them to a feed', () => {
    const relay = new VideoRelay({ nowMicros: () => 2_000_000 })
    const drive = joined(relay, { accepts: ['pong'], captureClock: true, scope: 'drive', group: 'vm' })
    const otherClock = joined(relay, { accepts: ['pong'] })
    const phone = joined(relay)
    relay.setDriver('vm', true)
    drive.socket.say(encodePing(3))
    expect(parsePong(drive.socket.sent.at(-1)!)).toEqual({ sequence: 3, captureMs: undefined })
    for (const timestamp of [1_990_000, 1_996_000, 1_900_000, 1_994_000, 2_001_000]) drive.feed.push({ timestamp })
    drive.socket.say(header(MESSAGE_TYPES.ping, 1, 4, 1))
    expect(drive.socket.sent).toHaveLength(6)
    drive.socket.say(encodePing(5))
    expect(parsePong(drive.socket.sent.at(-1)!)).toEqual({ sequence: 5, captureMs: 8 })
    drive.feed.push({ timestamp: 1_997_000, generation: 2 })
    drive.socket.say(encodePing(6))
    expect(parsePong(drive.socket.sent.at(-1)!)).toEqual({ sequence: 6, captureMs: 3 })
    otherClock.feed.push({ timestamp: 1_900_000 })
    otherClock.socket.say(encodePing(5))
    expect(parsePong(otherClock.socket.sent.at(-1)!)).toEqual({ sequence: 5, captureMs: undefined })
    phone.socket.say(encodePing(5))
    expect(phone.socket.sent).toEqual([])
    expect(drive.feed.inputs).toEqual([])
    expect(drive.feed.acks).toEqual([])
    relay.shutdown()
  })

  it("a box stream's pong has a capture median: the box's browser opens it on the host's clock", async () => {
    const relay = new VideoRelay({ nowMicros: () => 5_000_000 })
    const lease = { port: 4100, token: 'f'.repeat(64), pid: null, onExit: () => {}, release: () => {} }
    const box = new BoxVideo({
      browser: { running: true, display: { DISPLAY: ':7', XAUTHORITY: '/d/Xauthority' }, tools: null, wm: null, scale: 2 } as never,
      stage: { watching: null, driving: null, watch: async () => {}, drive: async () => {}, onEnd: () => () => {}, touched: () => {} } as never,
      engines: { lease: async () => lease } as never,
      relay,
      pageOf: () => 'A',
      paneOf: (thread) => thread,
      drives: () => false,
      urlOf: async () => 'https://concur.example/report',
      closed: () => false,
      setting: () => true,
      installed: () => true
    })
    // the engine's own socket is not here: the box's opening is kept whole but its feed is a stand-in
    const feed = new FakeFeed()
    const source: VideoSource = { open: async (ask) => {
      const opening = await box.open(ask)
      if (!opening?.ok) return opening
      opening.feed.close()
      return { ...opening, feed }
    } }
    const rpc = new VideoRpc(relay, { mintStreamTicket: () => ({ ticket: 't', expiresIn: 30 }) }, () => false)
    rpc.addSource(source)
    const viewer: Principal = { kind: 'remote', keyId: 'k1', name: 'phone', audience: 'client', caps: ['approve'] }
    const answer = await rpc.open({ threadId: 't1', maxEdge: 2560, accepts: ['pong'] }, { principal: viewer, connection: asker, connectionId: 'c1' })
    if (!answer.ok) throw new Error(answer.reason)
    const socket = new FakeSocket()
    expect(relay.attach({ stream: answer.stream, scope: 'watch', holder: KEY }, socket)).toBe(true)
    for (const timestamp of [4_990_000, 4_994_000, 4_996_000]) feed.push({ timestamp })
    socket.say(encodePing(1))
    expect(parsePong(socket.sent.at(-1)!)).toEqual({ sequence: 1, captureMs: 6 })
    box.close()
    relay.shutdown()
  })

  it('ends only the sampled stream if its source sends an invalid frame', () => {
    const relay = new VideoRelay()
    const broken = joined(relay, { accepts: ['pong'], captureClock: true })
    const healthy = joined(relay)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      broken.feed.raw(header(MESSAGE_TYPES.frame, 1, 1, 12))
      expect(broken.socket.closed?.reason).toBe('error')
      healthy.feed.push()
      expect(healthy.socket.sent).toHaveLength(1)
    } finally {
      log.mockRestore()
      relay.shutdown()
    }
  })

  it('passes acks straight through, in order, with the wait they carry', () => {
    const relay = new VideoRelay()
    const { feed, socket } = joined(relay)
    const acks = [encodeAck(1, 1, 3.5), encodeAck(1, 2), encodeAck(1, 3, 0)]
    for (const ack of acks) socket.say(ack)
    expect(feed.acks.map((b) => [...b])).toEqual(acks.map((b) => [...b]))
    expect(feed.acked()).toEqual([1, 2, 3])
  })

  it("drops a watch socket's input, and anything that is not an ack or input", () => {
    const relay = new VideoRelay()
    relay.setDriver('pane', true)
    const { feed, socket } = joined(relay, { group: 'pane' })
    socket.say(encodeInput({ type: 'keyDown', key: 4 }, 1))
    socket.say(encodeInput({ type: 'pointerMove', x: 0.5, y: 0.5 }, 1))
    socket.say(header(MESSAGE_TYPES.cursor, 1, 0, 8))
    socket.say(Uint8Array.of(1, 2, 3))
    socket.text('{"method":"video.open"}')
    expect(feed.inputs).toEqual([])
    expect(feed.acks).toEqual([])
    expect(socket.closed).toBeNull()
  })

  it("passes a drive socket's input only while he is the driver, and sends release-all when he hands back", () => {
    const relay = new VideoRelay()
    const { feed, socket } = joined(relay, { scope: 'drive', group: 'pane' })
    const key = encodeInput({ type: 'keyDown', key: 4 }, 1)
    socket.say(key)
    expect(feed.inputs).toEqual([])
    relay.setDriver('pane', true)
    expect(relay.driving('pane')).toBe(true)
    socket.say(key)
    expect(feed.inputs.map((b) => parseInput(b))).toEqual([{ type: 'keyDown', key: 4, buttons: 0, modifiers: 0 }])
    relay.setDriver('other', false)
    socket.say(key)
    expect(feed.inputs).toHaveLength(2)
    // he hands back: the feed lets go of what he holds, in the source's own words (it numbers its connections)
    expect(feed.released).toBe(0)
    relay.setDriver('pane', false)
    expect(feed.released).toBe(1)
    socket.say(key)
    expect(feed.inputs).toHaveLength(2)
    // a watch stream from then on: taking over again needs a new ticket
    expect(relay.list()[0].scope).toBe('watch')
    relay.setDriver('pane', true)
    socket.say(key)
    expect(feed.inputs).toHaveLength(2)
    relay.setDriver('pane', false)
    expect(feed.released).toBe(1)
    // acks never stop
    socket.say(encodeAck(1, 1))
    expect(feed.acked()).toEqual([1])
  })

  it('knows the drive stream his last input came on, and a reopen of it by the same holder', () => {
    const relay = new VideoRelay()
    const mac = joined(relay, { scope: 'drive', group: 'pane' })
    const pc = joined(relay, { scope: 'drive', group: 'pane', holder: { keyId: 'k2' } })
    const watch = joined(relay, { group: 'pane' })
    const key = encodeInput({ type: 'keyDown', key: 4 }, 1)
    // before any input since he took over, any of his drive streams
    relay.setDriver('pane', true)
    expect([mac.id, pc.id].map((id) => relay.sentLastInput(id))).toEqual([true, true])
    // nothing sent yet: no input is in flight
    expect(relay.sinceInput('pane')).toBeNull()
    mac.socket.say(key)
    expect(relay.sinceInput('pane')).toBeGreaterThanOrEqual(0)
    expect(relay.sinceInput('pane')).toBeLessThan(1000)
    expect([mac.id, pc.id].map((id) => relay.sentLastInput(id))).toEqual([true, false])
    // a watch stream's input goes nowhere, so it moves nothing
    watch.socket.say(key)
    expect(relay.sentLastInput(mac.id)).toBe(true)
    pc.socket.say(key)
    expect([mac.id, pc.id].map((id) => relay.sentLastInput(id))).toEqual([false, true])
    // the PC's viewer opens its stream again: the new one is the same holder's
    pc.socket.drop()
    const again = joined(relay, { scope: 'drive', group: 'pane', holder: { keyId: 'k2' } })
    expect([mac.id, again.id].map((id) => relay.sentLastInput(id))).toEqual([false, true])
    expect(relay.sentLastInput('nope')).toBe(false)
    // he hands back and takes over again: nobody's input is the last
    relay.setDriver('pane', false)
    expect(relay.sinceInput('pane')).toBeNull()
    relay.setDriver('pane', true)
    expect(relay.sentLastInput(mac.id)).toBe(true)
    expect(relay.sinceInput('pane')).toBeNull()
  })

  it('keeps what a viewer reads beside frames on its stream', () => {
    const relay = new VideoRelay()
    joined(relay, { accepts: ['cursor'] })
    joined(relay)
    expect(relay.list().map((s) => s.accepts)).toEqual([['cursor'], []])
  })

  it('ends a drive stream nobody joined when he hands back: its ticket was for a stream it no longer is', () => {
    const relay = new VideoRelay()
    relay.setDriver('pane', true)
    const feed = new FakeFeed()
    const id = relay.open({ thread: 't1', scope: 'drive', holder: KEY, connection: asker, feed, group: 'pane' })
    relay.setDriver('pane', false)
    expect(relay.list()).toEqual([])
    expect(feed.closed).toBe(true)
    expect(feed.released).toBe(0)
    expect(relay.claimable({ stream: id, scope: 'drive', holder: KEY })).toBe(false)
    // the same for one opened as drive before he was told to be the driver, when the drive ends without ever beginning here
    const early = relay.open({ thread: 't1', scope: 'drive', holder: KEY, connection: asker, feed: new FakeFeed(), group: 'other' })
    relay.setDriver('other', false)
    expect(relay.list().some((s) => s.id === early)).toBe(false)
  })

  it('ends a stream whose feed throws, and nothing else', () => {
    const relay = new VideoRelay()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const good = joined(relay)
      const bad = joined(relay)
      bad.feed.ack = () => {
        throw new Error('the source fell over')
      }
      bad.socket.say(encodeAck(1, 1))
      expect(bad.socket.closed).toEqual({ code: VIDEO_CLOSE.error, reason: 'error' })
      expect(bad.feed.closed).toBe(true)
      expect(good.socket.closed).toBeNull()
      // and one that throws as it starts
      const feed = new FakeFeed()
      feed.start = () => {
        throw new Error('no source')
      }
      const id = relay.open({ thread: 't1', scope: 'watch', holder: KEY, connection: asker, feed })
      const socket = new FakeSocket()
      relay.attach({ stream: id, scope: 'watch', holder: KEY }, socket)
      expect(socket.closed).toEqual({ code: VIDEO_CLOSE.error, reason: 'error' })
      expect(relay.list().map((s) => s.id)).toEqual([good.id])
    } finally {
      errors.mockRestore()
    }
  })

  it('never passes a feed message that is not a frame', () => {
    const relay = new VideoRelay()
    const { feed, socket } = joined(relay)
    feed.raw(header(MESSAGE_TYPES.cursor, 1, 0, 8))
    feed.raw(encodeAck(1, 1))
    feed.raw(Uint8Array.of(9, 9))
    expect(socket.sent).toEqual([])
  })

  it('closes a socket that holds more than 8 MiB unsent, and lets the feed go', () => {
    const relay = new VideoRelay()
    const { feed, socket } = joined(relay)
    socket.bufferedAmount = 8 * 1024 * 1024
    feed.push()
    expect(socket.closed).toBeNull()
    socket.bufferedAmount = 8 * 1024 * 1024 + 1
    feed.push()
    expect(socket.closed).toEqual({ code: VIDEO_CLOSE.slow, reason: 'slow' })
    expect(socket.sent).toHaveLength(1)
    expect(feed.closed).toBe(true)
    expect(relay.list()).toEqual([])
  })

  it("carries the reason in the close code: the feed's own end, and an end the host asks for", () => {
    const relay = new VideoRelay()
    for (const reason of ['ended', 'moved', 'busy', 'held', 'revoked', 'error', 'permission'] as const) {
      const a = joined(relay)
      a.feed.finish(reason)
      expect(a.socket.closed).toEqual({ code: VIDEO_CLOSE[reason], reason })
      expect(a.feed.closed).toBe(true)
      const b = joined(relay)
      relay.end(b.id, reason)
      expect(b.socket.closed).toEqual({ code: VIDEO_CLOSE[reason], reason })
    }
    expect(relay.list()).toEqual([])
  })

  it('lets the feed go when the viewer drops, and sends it nothing after', () => {
    const relay = new VideoRelay()
    const { feed, socket } = joined(relay)
    socket.drop()
    expect(feed.closed).toBe(true)
    feed.push()
    socket.say(encodeAck(1, 1))
    expect(feed.acks).toEqual([])
    expect(relay.list()).toEqual([])
  })

  it('joins a stream once, and only on the claim it was opened for', () => {
    const relay = new VideoRelay()
    const feed = new FakeFeed()
    const id = relay.open({ thread: 't1', scope: 'watch', holder: KEY, connection: asker, feed })
    expect(relay.attach({ stream: id, scope: 'drive', holder: KEY }, new FakeSocket())).toBe(false)
    expect(relay.attach({ stream: id, scope: 'watch', holder: { keyId: 'k2' } }, new FakeSocket())).toBe(false)
    expect(relay.attach({ stream: id, scope: 'watch', holder: { local: 'k1' } }, new FakeSocket())).toBe(false)
    expect(relay.attach({ stream: 'nope', scope: 'watch', holder: KEY }, new FakeSocket())).toBe(false)
    expect(feed.started).toBe(false)
    expect(relay.attach({ stream: id, scope: 'watch', holder: KEY }, new FakeSocket())).toBe(true)
    expect(relay.attach({ stream: id, scope: 'watch', holder: KEY }, new FakeSocket())).toBe(false)
  })

  it('ends a stream nobody joined, once its ticket can no longer open it', () => {
    vi.useFakeTimers()
    try {
      const relay = new VideoRelay({ unclaimedMs: 1_000 })
      const feed = new FakeFeed()
      const id = relay.open({ thread: 't1', scope: 'watch', holder: KEY, connection: asker, feed })
      vi.advanceTimersByTime(999)
      expect(relay.list().map((s) => s.id)).toEqual([id])
      vi.advanceTimersByTime(1)
      expect(relay.list()).toEqual([])
      expect(feed.closed).toBe(true)
      // a joined stream has no such clock
      const live = joined(relay)
      vi.advanceTimersByTime(60_000)
      expect(live.socket.closed).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("a revoked key's streams close with revoked; another key's and the desktop's stay", () => {
    const relay = new VideoRelay()
    const mine = joined(relay)
    const waiting = relay.open({ thread: 't1', scope: 'watch', holder: KEY, connection: asker, feed: new FakeFeed() })
    const other = joined(relay, { holder: { keyId: 'k2' } })
    const desk = joined(relay, { holder: { local: '7' } })
    relay.revoke('k1')
    expect(mine.socket.closed).toEqual({ code: VIDEO_CLOSE.revoked, reason: 'revoked' })
    expect(relay.list().some((s) => s.id === waiting)).toBe(false)
    expect(other.socket.closed).toBeNull()
    expect(desk.socket.closed).toBeNull()
  })

  it('a socket closes only the streams it opened, and its streams end with it', () => {
    const relay = new VideoRelay()
    const a = {}
    const b = {}
    const mine = joined(relay, { connection: a })
    const theirs = joined(relay, { connection: b })
    expect(relay.close(theirs.id, a)).toBe(false)
    expect(relay.own(theirs.id, a)).toBeNull()
    expect(theirs.socket.closed).toBeNull()
    expect(relay.own(mine.id, a)?.id).toBe(mine.id)
    expect(relay.close(mine.id, a)).toBe(true)
    expect(mine.socket.closed).toEqual({ code: VIDEO_CLOSE.ended, reason: 'ended' })
    relay.dropConnection(b)
    expect(theirs.socket.closed).toEqual({ code: VIDEO_CLOSE.ended, reason: 'ended' })
  })

  it('ends the streams a source names, and tells whoever counts viewers', () => {
    const relay = new VideoRelay()
    const changes = vi.fn()
    relay.onChange(changes)
    const one = joined(relay, { tag: 'page-1' })
    const two = joined(relay, { tag: 'page-2' })
    expect(relay.list().map((s) => [s.tag, s.joined])).toEqual([
      ['page-1', true],
      ['page-2', true]
    ])
    const before = changes.mock.calls.length
    expect(relay.endWhere((s) => s.tag === 'page-1', 'moved')).toBe(1)
    expect(one.socket.closed).toEqual({ code: VIDEO_CLOSE.moved, reason: 'moved' })
    expect(two.socket.closed).toBeNull()
    expect(changes.mock.calls.length).toBeGreaterThan(before)
    relay.shutdown()
    expect(two.socket.closed).toEqual({ code: VIDEO_CLOSE.ended, reason: 'ended' })
  })
})

describe('VideoRpc', () => {
  const key = (caps: Capability[], audience: 'client' | 'mcp' = 'client'): Principal => ({ kind: 'remote', keyId: 'k1', name: 'Phone', audience, caps })
  const tickets = () => {
    const minted: StreamClaim[] = []
    return { minted, auth: { mintStreamTicket: (claim: StreamClaim) => (minted.push(claim), { ticket: `ticket-${minted.length}`, expiresIn: 30 }) } }
  }
  const source = (opening: VideoOpening | null, extra: Partial<VideoSource> = {}): VideoSource & { asks: unknown[] } => {
    const asks: unknown[] = []
    return { asks, open: async (ask) => (asks.push(ask), opening), ...extra }
  }
  const caller = (principal: Principal) => ({ principal, connection: {}, connectionId: '12' })
  const live = (scope: 'watch' | 'drive' = 'watch'): VideoOpening => ({ ok: true, feed: new FakeFeed(), width: 1280, height: 800, fps: 120, scope, group: 'pane' })
  const ASK = { threadId: 't1', maxEdge: 1280 }

  it('refuses a caller who may not watch before any source is asked', async () => {
    const relay = new VideoRelay()
    const { auth, minted } = tickets()
    const s = source(live())
    const box = new VideoRpc(relay, auth, () => false)
    box.addSource(s)
    expect(await box.open(ASK, caller(key(['read'])))).toEqual({ ok: false, reason: 'refused' })
    expect(await box.open(ASK, caller(key(['operate', 'read'])))).toEqual({ ok: false, reason: 'refused' })
    expect(await box.open(ASK, caller(key(['approve', 'read'], 'mcp')))).toEqual({ ok: false, reason: 'refused' })
    // the box's own socket: any process of its user reaches it
    expect(await box.open(ASK, caller(LOCAL_PRINCIPAL))).toEqual({ ok: false, reason: 'refused' })
    expect(s.asks).toEqual([])
    expect(minted).toEqual([])
    expect(relay.list()).toEqual([])
  })

  it('opens a stream for a key that may watch, with a ticket bound to the stream, its scope and the key', async () => {
    const relay = new VideoRelay()
    const { auth, minted } = tickets()
    const s = source(live())
    const rpc = new VideoRpc(relay, auth, () => false)
    rpc.addSource(s)
    const answer = await rpc.open({ ...ASK, take: true }, caller(key(['approve', 'read'])))
    expect(answer).toMatchObject({ ok: true, ticket: 'ticket-1', width: 1280, height: 800, fps: 120 })
    if (!answer.ok) throw new Error()
    expect(minted).toEqual([{ stream: answer.stream, scope: 'watch', holder: { keyId: 'k1' } }])
    // a key the host knows no computer for watches as a given computer's (shared/video/watchRule.ts)
    expect(s.asks).toEqual([{ thread: 't1', maxEdge: 1280, take: true, drive: false, principal: key(['approve', 'read']), local: false, viewer: { kind: 'given', sector: null, name: 'Phone' } }])
    expect(relay.list()).toMatchObject([{ id: answer.stream, thread: 't1', scope: 'watch', group: 'pane', joined: false }])
  })

  it("names the asking socket as the holder of a desktop's own stream, since that socket has no key", async () => {
    const relay = new VideoRelay()
    const { auth, minted } = tickets()
    const rpc = new VideoRpc(relay, auth, () => true)
    rpc.addSource(source(live('drive')))
    const answer = await rpc.open({ ...ASK, drive: true }, caller(LOCAL_PRINCIPAL))
    expect(answer.ok).toBe(true)
    expect(minted[0]).toMatchObject({ scope: 'drive', holder: { local: '12' } })
  })

  it('opens nothing for a socket that closed while its source was asked, and lets the feed go', async () => {
    const relay = new VideoRelay()
    const { auth, minted } = tickets()
    const feed = new FakeFeed()
    let open = true
    const rpc = new VideoRpc(relay, auth, () => true)
    rpc.addSource({
      open: async () => {
        open = false
        return { ok: true, feed, width: 1280, height: 800, fps: 120, scope: 'watch' }
      }
    })
    expect(await rpc.open(ASK, { ...caller(LOCAL_PRINCIPAL), alive: () => open })).toEqual({ ok: false, reason: 'refused' })
    expect(feed.closed).toBe(true)
    expect(relay.list()).toEqual([])
    expect(minted).toEqual([])
  })

  it('asks the sources in order: the first that knows the thread answers, and none says unsupported', async () => {
    const relay = new VideoRelay()
    const { auth } = tickets()
    const rpc = new VideoRpc(relay, auth, () => true)
    expect(await rpc.open(ASK, caller(LOCAL_PRINCIPAL))).toEqual({ ok: false, reason: 'unsupported' })
    const stranger = source(null)
    const busy = source({ ok: false, reason: 'busy' })
    const never = source(live())
    rpc.addSource(stranger)
    const off = rpc.addSource(busy)
    rpc.addSource(never)
    expect(await rpc.open(ASK, caller(LOCAL_PRINCIPAL))).toEqual({ ok: false, reason: 'busy' })
    expect(never.asks).toEqual([])
    off()
    expect((await rpc.open(ASK, caller(LOCAL_PRINCIPAL))).ok).toBe(true)
  })

  it('pastes only into a stream the caller opened, of the drive kind, while he is the driver', async () => {
    const relay = new VideoRelay()
    const { auth } = tickets()
    const pasted: string[] = []
    const rpc = new VideoRpc(relay, auth, () => true)
    rpc.addSource(source(live('drive'), { paste: async (_stream, text) => void pasted.push(text) }))
    const me = caller(LOCAL_PRINCIPAL)
    const answer = await rpc.open({ ...ASK, drive: true }, me)
    if (!answer.ok) throw new Error()
    const refusal = 'forbidden: video.paste needs a stream you are driving'
    await expect(rpc.paste({ stream: answer.stream, text: 'hello' }, me)).rejects.toThrow(refusal)
    relay.setDriver('pane', true)
    await expect(rpc.paste({ stream: answer.stream, text: 'hello' }, caller(LOCAL_PRINCIPAL))).rejects.toThrow(refusal)
    await expect(rpc.paste({ stream: 'nope', text: 'hello' }, me)).rejects.toThrow(refusal)
    expect(await rpc.paste({ stream: answer.stream, text: 'hello' }, me)).toBeNull()
    expect(pasted).toEqual(['hello'])
    // closing is the caller's own stream only
    rpc.close(answer.stream, caller(LOCAL_PRINCIPAL))
    expect(relay.list()).toHaveLength(1)
    // once he hands back, his stream takes no paste (joined, it is a watch stream from then on)
    expect(relay.attach({ stream: answer.stream, scope: 'drive', holder: { local: '12' } }, new FakeSocket())).toBe(true)
    relay.setDriver('pane', false)
    await expect(rpc.paste({ stream: answer.stream, text: 'again' }, me)).rejects.toThrow(refusal)
    expect(pasted).toEqual(['hello'])
    rpc.close(answer.stream, me)
    expect(relay.list()).toEqual([])
  })

  it('keeps what the viewer said it reads beside frames', async () => {
    const relay = new VideoRelay()
    const { auth } = tickets()
    const rpc = new VideoRpc(relay, auth, () => true)
    rpc.addSource(source(live()))
    await rpc.open({ ...ASK, accepts: ['cursor', 'pong', 'cursor'] }, caller(LOCAL_PRINCIPAL))
    await rpc.open(ASK, caller(LOCAL_PRINCIPAL))
    expect(relay.list().map((s) => s.accepts)).toEqual([['cursor', 'pong'], []])
  })

  it('sizes the guest on his say alone: his drive stream, never a phone’s key, and only the one his last input came on', async () => {
    const relay = new VideoRelay()
    const { auth } = tickets()
    const sized: unknown[] = []
    const rpc = new VideoRpc(relay, auth, () => false)
    rpc.addSource(source(live('drive'), { size: async (stream, ask) => (sized.push([stream.id, ask]), { ok: true, width: 3456, height: 2234, scale: 200 }) }))
    const desk = (keyId: string, client?: 'desktop' | 'phone') => ({ principal: { ...key(['approve', 'read']), keyId, ...(client ? { client } : {}) }, connection: {}, connectionId: keyId })
    const drive = async (who: ReturnType<typeof desk>) => {
      const answer = await rpc.open({ ...ASK, drive: true }, who)
      if (!answer.ok) throw new Error()
      const socket = new FakeSocket()
      expect(relay.attach({ stream: answer.stream, scope: 'drive', holder: { keyId: who.principal.keyId } }, socket)).toBe(true)
      return { stream: answer.stream, socket }
    }
    const mac = desk('mac', 'desktop')
    const pc = desk('pc')
    const phone = desk('phone', 'phone')
    const [m, p, ph] = [await drive(mac), await drive(pc), await drive(phone)]
    const fit = (stream: string) => ({ stream, mode: 'fit' as const, width: 1728, height: 1117, scale: 2, detail: 'sharp' as const })
    const refusal = 'forbidden: video.size needs a stream you are driving'
    // he does not drive yet
    await expect(rpc.size(fit(m.stream), mac)).rejects.toThrow(refusal)
    relay.setDriver('pane', true)
    // another socket's stream, and one that is not
    await expect(rpc.size(fit(m.stream), pc)).rejects.toThrow(refusal)
    await expect(rpc.size(fit('nope'), mac)).rejects.toThrow(refusal)
    // a phone's key, whatever stream it holds
    await expect(rpc.size(fit(ph.stream), phone)).rejects.toThrow("forbidden: video.size is not a phone's")
    m.socket.say(encodeInput({ type: 'keyDown', key: 4 }, 1))
    // the PC's drive stream did not send his last input: its Fit shows Windows on matte
    expect(await rpc.size(fit(p.stream), pc)).toEqual({ ok: false, reason: 'elsewhere' })
    expect(await rpc.size(fit(m.stream), mac)).toEqual({ ok: true, width: 3456, height: 2234, scale: 200 })
    expect(sized).toEqual([[m.stream, fit(m.stream)]])
    // once he hands back his stream is a watch stream: no size
    relay.setDriver('pane', false)
    await expect(rpc.size(fit(m.stream), mac)).rejects.toThrow(refusal)
  })

  it('a source with no size of its own answers unsupported', async () => {
    const relay = new VideoRelay()
    const { auth } = tickets()
    const rpc = new VideoRpc(relay, auth, () => true)
    rpc.addSource(source(live('drive')))
    const me = caller(LOCAL_PRINCIPAL)
    const answer = await rpc.open({ ...ASK, drive: true }, me)
    if (!answer.ok) throw new Error()
    relay.setDriver('pane', true)
    expect(await rpc.size({ stream: answer.stream, mode: 'fixed', width: 2560, height: 1600, detail: 'sharp' }, me)).toEqual({ ok: false, reason: 'unsupported' })
  })

  it('a watch stream takes no paste', async () => {
    const relay = new VideoRelay()
    const { auth } = tickets()
    const rpc = new VideoRpc(relay, auth, () => true)
    rpc.addSource(source(live('watch'), { paste: async () => {} }))
    const me = caller(LOCAL_PRINCIPAL)
    const answer = await rpc.open(ASK, me)
    if (!answer.ok) throw new Error()
    relay.setDriver('pane', true)
    await expect(rpc.paste({ stream: answer.stream, text: 'x' }, me)).rejects.toThrow('needs a stream you are driving')
  })
})
