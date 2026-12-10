import { WebSocket } from 'ws'
import type { ServerPush } from '@shared/contract'
import { LOCAL_PRINCIPAL } from '@shared/capabilities'
import { VIDEO_CLOSE, type VideoCloseReason, type VideoWatcher } from '@shared/contract-video'
import { VIDEO_PUBLISH_PATH, VideoPublishParamsSchema, isVideoPeerMethod, type VideoPublishAnswer, type VideoPublishArgs } from '@shared/contract-videopublish'
import { MESSAGE_TYPES, SUBPROTOCOL, messageType } from '@shared/video/nsl1'
import type { PublishViewer } from '@shared/video/watchRule'
import { servePeerCall, type LinkRequest } from '../remote/peerCalls'
import type { VideoFeed } from './feed'
import type { VideoSource } from './rpc'

/**
 * The machine's end of the publish leg (docs/agents/live-video.md "From his
 * other devices"): this Mac or PC sends one session's video up to the host
 * it dials, for a viewer there. It publishes only while he has said its
 * windows may be watched from his other devices (`computer.video.remote`),
 * only to a host it has saved, and only up a socket it dials itself with
 * the single-use ticket that host's call carried. Turning the switch off
 * closes every stream it is publishing.
 */

/** What the publisher needs of the socket it dials (ws's WebSocket fits; a test passes a fake). */
export interface UpSocket {
  send(data: Uint8Array): void
  close(code?: number, reason?: string): void
  on(event: 'open', fn: () => void): unknown
  on(event: 'message', fn: (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => void): unknown
  on(event: 'close', fn: () => void): unknown
  on(event: 'error', fn: (err: Error) => void): unknown
}

export interface VideoPublisherDeps {
  /** `computer.video.remote`, for a viewer on his own desktop's key or another (`videoRemoteOn`): a box before S1 names no viewer */
  remote(owner?: boolean): boolean
  /** the watch rule on this machine, with its own switch and kind (shared/video/watchRule.ts); absent, the switch as `remote` reads it */
  watch?(viewer: PublishViewer): boolean
  /** this machine's windows as a source (computer/videoFeed.ts) */
  source: Pick<VideoSource, 'open'>
  /** where a saved host's listener is, as this machine dials it; null for a host it does not know */
  urlOf(envId: string): string | null
  link(envId: string): LinkRequest | null
  dial?: (url: string, protocols: string[]) => UpSocket
  log?: (line: string) => void
  now?: () => number
}

/** The address of the socket to dial on a host whose RPC socket is at `rpcUrl`. */
export function publishUrl(rpcUrl: string, publish: string, ticket: string): string {
  const url = new URL(rpcUrl)
  url.pathname = `${VIDEO_PUBLISH_PATH}${publish}`
  url.search = ''
  url.searchParams.set('ticket', ticket)
  return url.toString()
}

export class VideoPublisher {
  /** every stream being published now: its feed, the socket it goes up, and who watches it (the sign) */
  private readonly live = new Set<{ feed: VideoFeed; socket: UpSocket; watcher: VideoWatcher; stop: () => void }>()
  private readonly listeners = new Set<(watchers: VideoWatcher[]) => void>()
  private seq = 0

  constructor(private readonly deps: VideoPublisherDeps) {}

  onPeerPush(envId: string, push: ServerPush): boolean {
    if (push.push !== 'peer.call' || !isVideoPeerMethod(push.method)) return false
    const request = this.deps.link(envId)
    if (!request) return true
    void servePeerCall(push, envId, (_method, params, ctx) => this.publish(ctx.from, VideoPublishParamsSchema.parse(params).args), request, this.deps.log)
    return true
  }

  /** `video.publish` from a host this machine has saved. */
  async publish(from: string, args: VideoPublishArgs): Promise<VideoPublishAnswer> {
    // a box before S1 names no viewer: its owner flag says his window or another of his, and the rule is asked all the same
    const viewer = args.viewer ?? (args.owner ? 'giver' : 'phone')
    const owner = viewer !== 'phone'
    const allowed = (): boolean => (this.deps.watch ? this.deps.watch(viewer) : this.deps.remote(owner))
    if (!allowed()) return { ok: false, reason: 'off' }
    const base = this.deps.urlOf(from)
    if (!base) return { ok: false, reason: 'refused' }
    // the viewer is his, on a device that host answers for: the question here is only whether this machine publishes
    const opening = await this.deps.source.open({ thread: args.key, maxEdge: args.maxEdge, take: false, drive: false, principal: LOCAL_PRINCIPAL, local: false, published: true, ...(owner ? { owner: true } : {}) })
    if (!opening) return { ok: false, reason: 'unsupported' }
    if (!opening.ok) return opening
    // he may have turned it off while the window's stream was starting
    if (!allowed()) {
      opening.feed.close()
      return { ok: false, reason: 'off' }
    }
    const socket = (this.deps.dial ?? ((url, protocols) => new WebSocket(url, protocols, { perMessageDeflate: false }) as unknown as UpSocket))(publishUrl(base, args.publish, args.ticket), [SUBPROTOCOL])
    const watcher: VideoWatcher = {
      id: `w${++this.seq}`,
      viewer,
      name: args.viewerName ?? 'Another computer',
      since: (this.deps.now ?? Date.now)()
    }
    let over = false
    const stop = (code?: number, reason?: string): void => {
      if (over) return
      over = true
      this.live.delete(entry)
      this.told()
      opening.feed.close()
      try {
        socket.close(code, reason)
      } catch {
        // closed already
      }
    }
    const entry = { feed: opening.feed, socket, watcher, stop: () => stop(VIDEO_CLOSE.ended, 'ended') }
    this.live.add(entry)
    this.told()
    socket.on('open', () => {
      if (over) return
      opening.feed.start({
        frame: (bytes) => {
          try {
            socket.send(bytes)
          } catch {
            stop()
          }
        },
        // the host tells its viewer why with the same code
        end: (reason: VideoCloseReason) => stop(VIDEO_CLOSE[reason], reason)
      })
    })
    socket.on('message', (data, isBinary) => {
      if (!isBinary || over) return
      const bytes = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      // the host passes the viewer's acks down, and nothing else is taken
      if (messageType(bytes) === MESSAGE_TYPES.ack) opening.feed.ack(bytes)
    })
    socket.on('close', () => stop())
    socket.on('error', (err) => {
      this.deps.log?.(`video: the publish socket failed (${err.message})`)
      stop()
    })
    return { ok: true, width: opening.width, height: opening.height, fps: opening.fps }
  }

  /** How many streams this machine is publishing now. */
  get count(): number {
    return this.live.size
  }

  /** Who watches this machine now, one row a stream, oldest first: the sign on it (`video.watchers`). */
  watchers(): VideoWatcher[] {
    return [...this.live].map((e) => e.watcher)
  }

  /** Told the watchers at each change; answers its own removal. */
  onWatchers(fn: (watchers: VideoWatcher[]) => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  /** His Stop on the watched machine: one watcher's stream, or every one. */
  stop(id?: string): void {
    for (const e of [...this.live]) if (!id || e.watcher.id === id) e.stop()
  }

  private told(): void {
    const now = this.watchers()
    for (const fn of this.listeners) fn(now)
  }

  /** He turned the switch off, or the host is closing: nothing of this machine's windows goes on leaving it. */
  closeAll(): void {
    this.stop()
  }
}

/** The offer a desktop with a computer service makes; the box has no windows of his to publish. */
export function videoOffers(hasService: boolean): string[] {
  return hasService ? ['video'] : []
}
