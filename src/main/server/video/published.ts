import type { IncomingMessage } from 'node:http'
import { randomBytes } from 'node:crypto'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import { VIDEO_LINK_EDGE, VIDEO_PHONE_LINK_EDGE, videoCloseReason, type VideoCloseReason } from '@shared/contract-video'
import { VIDEO_PUBLISH_MS, VIDEO_PUBLISH_PATH, VideoPublishAnswerSchema, type VideoPublishAnswer, type VideoPublishArgs } from '@shared/contract-videopublish'
import { MAX_MESSAGE_BYTES, MESSAGE_TYPES, SUBPROTOCOL, encodeInput, messageType } from '@shared/video/nsl1'
import { SCREEN_PHONE_EDGE, screenEdge, screenEnvOf } from '@shared/video/screen'
import type { RemoteAuth } from '../remote/auth'
import type { FeedSink, VideoFeed } from './feed'
import { isPublishViewer, mayAskToWatch, shownKind } from '@shared/video/watchRule'
import type { HostKind } from '@shared/computerKind'
import { askViewer, type AskViewer, type VideoAsk, type VideoOpening, type VideoSource } from './rpc'
import { offeredProtocols, type VideoUpgradeRefusal } from './sockets'
import { PeerRefusal } from '../remote/peerCalls'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** Backoff before retrying `video.publish` once on a transient peer blip. */
export const PUBLISH_RETRY_MS = 300
/** A host too old to know the call says so in Docket's own words (`unknown method video.publish`); nothing else of a refusal means "Update Docket there". */
const UNSUPPORTED_PEER = /^unknown method\b/i

/**
 * The host's end of the publish leg (docs/agents/live-video.md "From his
 * other devices"): a stream another machine of his sends up to this host,
 * for a viewer here. The viewer asks this host; this host asks the machine
 * over the peer link to publish (`video.publish`), with the id of a socket
 * to dial and a single-use ticket for it; the machine dials
 * `/video-publish/<id>` and sends its frames. To the relay it is a feed
 * like any other: frames to the viewer, the viewer's acks back.
 */

/** A machine that was asked to publish has this long to dial in. */
export const PUBLISH_JOIN_MS = 10_000
/** Frames kept for a viewer whose own socket has not joined yet: the publisher sends no more than its window of them. */
const HELD_MAX = 256

/** The id a `/video-publish/<id>` path names, or null for any other path. */
export function publishIdOf(path: string): string | null {
  if (!path.startsWith(VIDEO_PUBLISH_PATH)) return null
  const id = path.slice(VIDEO_PUBLISH_PATH.length)
  return /^[A-Za-z0-9_-]{8,64}$/.test(id) ? id : null
}

/** What the feed needs of the publishing machine's socket (ws's WebSocket fits; a test passes a fake). */
export interface PublisherSocket {
  send(data: Uint8Array): void
  close(code?: number, reason?: string): void
  on(event: 'message', fn: (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => void): unknown
  on(event: 'close', fn: (code: number) => void): unknown
}

export class PublishedFeed implements VideoFeed {
  private sink: FeedSink | null = null
  private socket: PublisherSocket | null = null
  private readonly held: Uint8Array[] = []
  private closed = false
  private timer: NodeJS.Timeout | null
  /** the machine takes his input on this stream: a whole screen he drives (`video.drive`) */
  drives = false

  constructor(
    readonly id: string,
    private readonly gone: () => void,
    joinMs = PUBLISH_JOIN_MS
  ) {
    // a machine that never dials in leaves no stream waiting for it
    this.timer = setTimeout(() => this.end('error'), joinMs)
    this.timer.unref?.()
  }

  /** The publishing machine dialed in. False when the feed is gone or another socket has it. */
  attach(socket: PublisherSocket): boolean {
    if (this.closed || this.socket) return false
    this.socket = socket
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    socket.on('message', (data, isBinary) => {
      if (!isBinary || this.closed) return
      const bytes = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      // a publisher sends frames and nothing else
      if (messageType(bytes) !== MESSAGE_TYPES.frame) return
      if (this.sink) this.sink.frame(bytes)
      else if (this.held.length < HELD_MAX) this.held.push(new Uint8Array(bytes))
    })
    // the machine says why its stream ended in the close code, as a viewer's socket is told
    socket.on('close', (code) => this.end(videoCloseReason(code) ?? 'error'))
    return true
  }

  start(sink: FeedSink): void {
    if (this.closed) return
    this.sink = sink
    for (const frame of this.held.splice(0)) sink.frame(frame)
  }

  ack(bytes: Uint8Array): void {
    this.send(bytes)
  }

  /** His input, up to the machine as it came: only on a screen he drives, and the machine judges it again. A window takes none. */
  input(bytes: Uint8Array): void {
    if (this.drives) this.send(bytes)
  }

  /** Every key and button he holds goes up on the machine. */
  release(): void {
    if (this.drives) this.send(encodeInput({ type: 'releaseAll' }, 1))
  }

  private send(bytes: Uint8Array): void {
    if (this.closed) return
    try {
      this.socket?.send(bytes)
    } catch {
      // the socket is going: its close ends the stream
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.sink = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.gone()
    try {
      this.socket?.close(1000, 'closed')
    } catch {
      // closed already
    }
  }

  private end(reason: VideoCloseReason): void {
    if (this.closed) return
    const sink = this.sink
    this.close()
    sink?.end(reason)
  }
}

export interface PublishingDeps {
  auth: Pick<RemoteAuth, 'mintStreamTicket' | 'consumeStreamTicket'>
  /** asks a machine of his to publish; rejects when it is not connected or does not answer */
  call(mac: string, args: VideoPublishArgs, deadlineMs: number): Promise<unknown>
  /** the machine whose computer service holds a thread of this host's session, and the key it knows it by; null when none does */
  macOf(thread: string): { mac: string; key: string } | null
  /** a machine's kind on the box's host list (index.ts `kindHere`), for the watch rule; null when the box knows none */
  kindOf?(mac: string): HostKind | null
  /**
   * Whether the box may ask `mac` for an own window's picture of the giver: only a giver that judges the cell itself
   * (`watch.own` in its presence, shared/capabilities.ts WATCH_OWN_FEATURE), for a viewer whose computer is known. The
   * giver then asks whether he turned that computer on there; an older giver is never asked.
   */
  turnedOn?(mac: string, viewer: AskViewer): boolean
  joinMs?: number
  /** backoff before retrying `video.publish` once on a transient peer failure (0 disables wait in tests) */
  retryDelayMs?: number
  log?: (line: string) => void
}

/** The feeds waiting for or fed by a publishing machine, and the upgrade of that machine's socket. */
export class VideoPublishing implements VideoSource {
  private readonly feeds = new Map<string, PublishedFeed>()
  private readonly wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: MAX_MESSAGE_BYTES, handleProtocols: () => SUBPROTOCOL })

  constructor(private readonly deps: PublishingDeps) {}

  /** A thread of this host whose computer session lives on a machine of his (a box thread that drives the Mac). */
  async open(ask: VideoAsk): Promise<VideoOpening | null> {
    const at = this.deps.macOf(ask.thread)
    return at ? this.from(at.mac, at.key, ask.maxEdge, askViewer(ask)) : null
  }

  /**
   * Asks `mac` to publish the session it knows as `key`, once the watch rule lets this viewer ask that machine at all;
   * the machine asks the rule again with its own switch. Every such viewer is across a link: both a window's picture
   * and a whole screen's (`screen:<envId>`) stream at the viewer's real pixel size up to 2,560 on the long edge
   * (`VIDEO_LINK_EDGE` / `SCREEN_EDGE`). `drive` asks for a screen stream that takes his input, which the machine
   * gives only while its Take over holds.
   */
  async from(mac: string, key: string, maxEdge: number, viewer: AskViewer, drive = false): Promise<VideoOpening> {
    if (!isPublishViewer(viewer.kind) || !this.mayAsk(mac, viewer)) return { ok: false, reason: 'refused' }
    // a machine before S1 reads only `owner`: its unset switch admits his windows, never the phone
    const owner = viewer.kind !== 'phone'
    const screen = screenEnvOf(key)
    // a screen is asked of the machine it is, never of another
    if (screen !== null && screen !== mac) return { ok: false, reason: 'refused' }
    // phone viewers keep their existing 1,280 (window) / 1,920 (screen) contract; desktop viewers get up to 2,560 by default
    const edge =
      screen !== null
        ? viewer.kind === 'phone'
          ? Math.min(maxEdge, SCREEN_PHONE_EDGE)
          : screenEdge(maxEdge)
        : Math.min(maxEdge, viewer.kind === 'phone' ? VIDEO_PHONE_LINK_EDGE : VIDEO_LINK_EDGE)
    let feed!: PublishedFeed
    let answer!: VideoPublishAnswer
    const retryMs = this.deps.retryDelayMs ?? PUBLISH_RETRY_MS
    const budgetEnd = Date.now() + (screen !== null ? Math.min(VIDEO_PUBLISH_MS, 10_000) : VIDEO_PUBLISH_MS)
    for (let attempt = 0; ; attempt++) {
      const id = randomBytes(12).toString('base64url')
      feed = new PublishedFeed(id, () => void this.feeds.delete(id), this.deps.joinMs)
      this.feeds.set(id, feed)
      const { ticket } = this.deps.auth.mintStreamTicket({ stream: id, scope: 'publish', holder: { local: `publish:${mac}` } })
      const callArgs: VideoPublishArgs = {
        key,
        publish: id,
        ticket,
        maxEdge: edge,
        ...(owner ? { owner: true } : {}),
        viewer: viewer.kind,
        viewerName: viewer.name.slice(0, 120) || 'Another computer',
        ...(viewer.env ? { viewerEnv: viewer.env } : {}),
        ...(screen !== null && drive ? { drive: true } : {})
      }
      const left = budgetEnd - Date.now()
      const callDeadline = attempt === 0 ? Math.min(VIDEO_PUBLISH_MS, screen !== null ? 5_000 : VIDEO_PUBLISH_MS, Math.max(1_000, left)) : Math.min(VIDEO_PUBLISH_MS, Math.max(1_000, left))
      try {
        answer = VideoPublishAnswerSchema.parse(await this.deps.call(mac, callArgs, callDeadline))
        break
      } catch (err) {
        feed.close()
        const msg = err instanceof Error ? err.message : String(err)
        // Explicit peer refusals never retry: unknown-method maps to `unsupported`, others surface directly.
        if (err instanceof PeerRefusal) {
          this.deps.log?.(`video: ${mac} refused video.publish (${msg})`)
          if (UNSUPPORTED_PEER.test(msg)) return { ok: false, reason: 'unsupported' }
          if (screen !== null) throw new Error(/^refused:/i.test(msg) ? msg : `refused: ${msg}`)
          return { ok: false, reason: 'refused' }
        }
        if (attempt === 0 && Date.now() + retryMs < budgetEnd) {
          this.deps.log?.(`video: ${mac} video.publish attempt 1 failed (${msg}), retrying`)
          if (retryMs > 0) await sleep(retryMs)
          continue
        }
        this.deps.log?.(`video: ${mac} did not publish (${msg})`)
        // Transient peer drop or timeout: throw instead of falsely reporting `unsupported` ("Update Docket there")
        // so the viewer retries or reports that the computer did not answer.
        if (screen !== null) throw new Error('unavailable: the computer did not answer. Try again once it is back.')
        return { ok: false, reason: 'unsupported' }
      }
    }
    if (!answer.ok) {
      feed.close()
      return answer
    }
    if (screen !== null && answer.drive === true) {
      feed.drives = true
      return { ok: true, feed, width: answer.width, height: answer.height, fps: answer.fps, scope: 'drive', group: key, tag: key }
    }
    return { ok: true, feed, width: answer.width, height: answer.height, fps: answer.fps, scope: 'watch', ...(screen !== null ? { group: key } : {}), tag: screen !== null ? key : `published:${mac}` }
  }

  /** Whether the watch rule lets this viewer ask `mac` at all: its window's picture, or his Take over of its screen (video/screenWheel.ts). */
  mayAsk(mac: string, viewer: AskViewer): boolean {
    const shown = shownKind(this.deps.kindOf?.(mac) ?? null)
    return isPublishViewer(viewer.kind) && mayAskToWatch(viewer.kind, shown, { turnedOn: !!viewer.env && this.deps.turnedOn?.(mac, viewer) === true })
  }

  /** Upgrades a publishing machine's request, or answers the status to refuse it with. The ticket is spent whatever the answer. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): VideoUpgradeRefusal | null {
    const url = new URL(req.url ?? '/', 'http://host')
    const id = publishIdOf(url.pathname)
    if (!id) return 404
    if (!offeredProtocols(req).includes(SUBPROTOCOL)) return 400
    const ticket = url.searchParams.get('ticket')
    const claim = ticket ? this.deps.auth.consumeStreamTicket(ticket, id) : null
    if (!claim || claim.scope !== 'publish') return 401
    const feed = this.feeds.get(id)
    if (!feed) return 404
    this.wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
      if (!feed.attach(ws as unknown as PublisherSocket)) ws.close(1008, 'gone')
    })
    return null
  }

  /** How many machines are publishing or expected now. */
  get count(): number {
    return this.feeds.size
  }

  close(): void {
    for (const feed of [...this.feeds.values()]) feed.close()
    for (const ws of this.wss.clients) ws.terminate()
  }
}
