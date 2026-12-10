import { describe, expect, it } from 'vitest'
import type { VideoWatcher, VideoWatchersPush } from '@shared/contract-video'
import type { VideoPublishArgs } from '@shared/contract-videopublish'
import type { VideoFeed } from './feed'
import { VideoPublisher, type UpSocket } from './publisher'
import { VideoWatchersRpc, handleVideoWatchers } from './watchers'

/** The sign on a watched Mac or PC: who watches its windows from elsewhere, and his Stop (docs/agents/live-video.md "The sign"). */

class FakeUp implements UpSocket {
  closed: { code?: number; reason?: string } | null = null
  private readonly handlers = new Map<string, ((...a: never[]) => void)[]>()
  send(): void {}
  close(code?: number, reason?: string): void {
    if (this.closed) return
    this.closed = { code, reason }
    for (const fn of this.handlers.get('close') ?? []) (fn as () => void)()
  }
  on(event: string, fn: (...a: never[]) => void): unknown {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn])
    return this
  }
}

function rig() {
  const sockets: FakeUp[] = []
  const feeds: { closed: boolean }[] = []
  const publisher = new VideoPublisher({
    remote: () => true,
    watch: () => true,
    source: {
      open: async () => {
        const state = { closed: false }
        feeds.push(state)
        const feed = { start: () => {}, ack: () => {}, input: () => {}, close: () => void (state.closed = true) } as unknown as VideoFeed
        return { ok: true, feed, width: 1280, height: 800, fps: 60, scope: 'watch' }
      }
    },
    urlOf: () => 'wss://box.example/ws',
    link: () => null,
    dial: () => {
      const s = new FakeUp()
      sockets.push(s)
      return s
    },
    now: () => 1_000
  })
  const args = (viewer: VideoPublishArgs['viewer'], viewerName?: string, owner?: boolean): VideoPublishArgs => ({
    key: 'k',
    publish: 'abcdefgh',
    ticket: 't',
    maxEdge: 1280,
    ...(viewer ? { viewer } : {}),
    ...(viewerName ? { viewerName } : {}),
    ...(owner ? { owner } : {})
  })
  return { publisher, sockets, feeds, args }
}

describe('the publisher keeps who watches', () => {
  it('a row a stream, with the viewer and its name, gone when the stream ends', async () => {
    const r = rig()
    const told: VideoWatcher[][] = []
    r.publisher.onWatchers((w) => told.push(w))
    await r.publisher.publish('box', r.args('giver', 'MacBook Pro'))
    await r.publisher.publish('box', r.args('phone', 'iPhone'))
    expect(r.publisher.watchers()).toEqual([
      { id: 'w1', viewer: 'giver', name: 'MacBook Pro', since: 1_000 },
      { id: 'w2', viewer: 'phone', name: 'iPhone', since: 1_000 }
    ])
    r.sockets[0]!.close()
    expect(r.publisher.watchers().map((w) => w.name)).toEqual(['iPhone'])
    expect(told.map((t) => t.length)).toEqual([1, 2, 1])
  })

  it("a box before S1 names no viewer: owner reads as his window, and a name it does not send as another computer", async () => {
    const r = rig()
    await r.publisher.publish('box', r.args(undefined, undefined, true))
    expect(r.publisher.watchers()[0]).toMatchObject({ viewer: 'giver', name: 'Another computer' })
  })

  it('his Stop ends one stream, or every one, and closes their feeds', async () => {
    const r = rig()
    await r.publisher.publish('box', r.args('giver', 'MacBook Pro'))
    await r.publisher.publish('box', r.args('own', 'Mac mini'))
    await r.publisher.publish('box', r.args('phone', 'iPhone'))
    r.publisher.stop('w2')
    expect(r.publisher.watchers().map((w) => w.id)).toEqual(['w1', 'w3'])
    expect(r.feeds.map((f) => f.closed)).toEqual([false, true, false])
    expect(r.sockets[1]!.closed?.reason).toBe('ended')
    r.publisher.stop()
    expect(r.publisher.watchers()).toEqual([])
    expect(r.feeds.every((f) => f.closed)).toBe(true)
  })
})

describe('video.watchers on the watched desktop', () => {
  it('answers the list, then pushes each change to the sockets that asked until they close', async () => {
    const r = rig()
    const rpc = new VideoWatchersRpc(r.publisher)
    const a: VideoWatchersPush[] = []
    const b: VideoWatchersPush[] = []
    const sa = {}
    expect(handleVideoWatchers({ id: '1', method: 'video.watchers', params: {} }, rpc, { connection: sa, send: (p) => a.push(p) })).toEqual({ handled: true, result: { watchers: [] } })
    rpc.list({ connection: {}, send: (p) => b.push(p) })
    await r.publisher.publish('box', r.args('giver', 'MacBook Pro'))
    expect(a.at(-1)).toEqual({ push: 'video-watchers', watchers: [{ id: 'w1', viewer: 'giver', name: 'MacBook Pro', since: 1_000 }] })
    expect(b).toHaveLength(1)
    rpc.dropConnection(sa)
    expect(handleVideoWatchers({ id: '2', method: 'video.watchers.stop', params: {} }, rpc, { connection: sa, send: () => {} })).toEqual({ handled: true, result: null })
    expect(a).toHaveLength(1)
    expect(b.at(-1)).toEqual({ push: 'video-watchers', watchers: [] })
    expect(handleVideoWatchers({ id: '3', method: 'video.close', params: { stream: 's' } }, rpc, { connection: sa, send: () => {} })).toEqual({ handled: false })
    rpc.close()
  })
})
