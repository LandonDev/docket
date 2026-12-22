import { WebSocket } from 'ws'
import type { ServerPush } from '@shared/contract'
import { LOCAL_PRINCIPAL } from '@shared/capabilities'
import { VIDEO_CLOSE, type VideoCloseReason, type VideoWatcher } from '@shared/contract-video'
import { VIDEO_PUBLISH_PATH, VideoDriveParamsSchema, VideoPublishParamsSchema, isVideoPeerMethod, type VideoDriveAnswer, type VideoDriveArgs, type VideoPublishAnswer, type VideoPublishArgs } from '@shared/contract-videopublish'
import { MESSAGE_TYPES, SUBPROTOCOL, messageType } from '@shared/video/nsl1'
import { screenEnvOf } from '@shared/video/screen'
import { mayWatchShown, watchSwitchOf, type PublishViewer } from '@shared/video/watchRule'
import type { ComputerKind } from '@shared/computerKind'
import { servePeerCall, type LinkRequest } from '../remote/peerCalls'
import type { VideoFeed } from './feed'
import type { VideoOpening, VideoSource } from './rpc'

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
  /** the watch rule on this machine, with its own switch and kind (shared/video/watchRule.ts), and on the giver whether he
   *  turned the viewer's computer on here (`viewerEnv`); absent, the switch as `remote` reads it */
  watch?(viewer: PublishViewer, viewerEnv?: string): boolean
  /** this machine's windows as a source (computer/videoFeed.ts), and its whole screen (computer/screenVideo.ts) */
  source: Pick<VideoSource, 'open'>
  /** his Take over or Hand back of this machine's whole screen (computer/screenVideo.ts `ScreenDrive`); absent, refused */
  drive?: { drive(args: VideoDriveArgs): VideoDriveAnswer; driving(): boolean; handBack(): void; onChange(fn: (driving: boolean) => void): () => void }
  /** where a saved host's listener is, as this machine dials it; null for a host it does not know */
  urlOf(envId: string): string | null
  link(envId: string): LinkRequest | null
  dial?: (url: string, protocols: string[]) => UpSocket
  log?: (line: string) => void
  now?: () => number
}

/**
 * This machine by the watch rule: a given computer; else the giver, set up from no other and having set computers up
 * (devices/giverDevices.ts); else one of his own. A Mac with an old full key and nothing given stays one of his own.
 */
export const machineKind = (o: { given: boolean; setUp: boolean; gave: boolean }): ComputerKind => (o.given ? 'given' : !o.setUp && o.gave ? 'giver' : 'own')

/**
 * The watch rule as this machine asks it before it publishes or takes a Take over: its own kind and switch
 * (`computer.video.remote`), and, for an `own` viewer of the giver, whether he turned that computer on here
 * (`watchOpen`, by the `viewerEnv` the box sent). No `viewerEnv`, no turned on.
 */
export function judgeWatch(viewer: PublishViewer, viewerEnv: string | undefined, here: { kind: ComputerKind; switchValue: string | null; watchOpen(envId: string): boolean }): boolean {
  return mayWatchShown(viewer, here.kind, { switch: watchSwitchOf(here.switchValue, here.kind), turnedOn: !!viewerEnv && here.watchOpen(viewerEnv) })
}

/** The address of the socket to dial on a host whose RPC socket is at `rpcUrl`. */
export function publishUrl(rpcUrl: string, publish: string, ticket: string): string {
  const url = new URL(rpcUrl)
  url.pathname = `${VIDEO_PUBLISH_PATH}${publish}`
  url.search = ''
  url.searchParams.set('ticket', ticket)
  return url.toString()
}

/** How long a Take over outlives its last screen stream. */
export const SCREEN_DRIVE_GRACE_MS = 5_000

export class VideoPublisher {
  /** every stream being published now: its feed, the socket it goes up, and who watches it (the sign) */
  private readonly live = new Set<{ feed: VideoFeed; socket: UpSocket; watcher: VideoWatcher; screen: boolean; drives: boolean; stop: () => void }>()
  private readonly listeners = new Set<(watchers: VideoWatcher[]) => void>()
  private seq = 0
  private handBackTimer: NodeJS.Timeout | null = null
  /** screen streams asked for and not yet answered: each holds his Take over, as a live one does */
  private screensOpening = 0

  constructor(private readonly deps: VideoPublisherDeps) {
    // the sign says who drives the screen as the Take over starts and ends
    deps.drive?.onChange(() => this.told())
  }

  onPeerPush(envId: string, push: ServerPush): boolean {
    if (push.push !== 'peer.call' || !isVideoPeerMethod(push.method)) return false
    const request = this.deps.link(envId)
    if (!request) return true
    void servePeerCall(
      push,
      envId,
      async (method, params, ctx) => (method === 'video.drive' ? this.drive(VideoDriveParamsSchema.parse(params).args) : this.publish(ctx.from, VideoPublishParamsSchema.parse(params).args)),
      request,
      this.deps.log
    )
    return true
  }

  /** `video.drive`: his Take over or Hand back of this machine's whole screen, judged by the screen's own rules. */
  drive(args: VideoDriveArgs): VideoDriveAnswer {
    if (!this.deps.drive || !screenEnvOf(args.key)) return { ok: false, reason: 'This computer takes no input from the picture.' }
    const answer = this.deps.drive.drive(args)
    if (args.driver === 'owner' && answer.ok) {
      // Cancel any stale grace timer from a stream closed before this Take over; if no stream is open or opening yet,
      // start a fresh grace window so a crashed viewer still hands back cleanly.
      if (this.handBackTimer) {
        clearTimeout(this.handBackTimer)
        this.handBackTimer = null
      }
      if (this.screensOpening === 0 && ![...this.live].some((e) => e.screen)) this.handBackSoon()
    } else if (args.driver === 'agent' && this.handBackTimer) {
      clearTimeout(this.handBackTimer)
      this.handBackTimer = null
    }
    return answer
  }

  /** `video.publish` from a host this machine has saved. */
  async publish(from: string, args: VideoPublishArgs): Promise<VideoPublishAnswer> {
    // a box before S1 names no viewer: its owner flag says his window or another of his, and the rule is asked all the same
    const viewer = args.viewer ?? (args.owner ? 'giver' : 'phone')
    const owner = viewer !== 'phone'
    const allowed = (): boolean => (this.deps.watch ? this.deps.watch(viewer, args.viewerEnv) : this.deps.remote(owner))
    if (!allowed()) return { ok: false, reason: 'off' }
    const base = this.deps.urlOf(from)
    if (!base) return { ok: false, reason: 'refused' }
    // the viewer is his, on a device that host answers for: the question here is only whether this machine publishes
    const screen = screenEnvOf(args.key) !== null
    if (screen) this.screensOpening++
    let opening: VideoOpening | null = null
    try {
      opening = await this.deps.source.open({ thread: args.key, maxEdge: args.maxEdge, take: false, drive: screen && args.drive === true, principal: LOCAL_PRINCIPAL, local: false, published: true, ...(owner ? { owner: true } : {}) })
    } finally {
      if (screen) {
        this.screensOpening--
        // a drive stream that failed to open was the one meant to keep his Take over: the grace starts again from here
        if (!opening?.ok) this.handBackSoon()
      }
    }
    if (!opening) return { ok: false, reason: 'unsupported' }
    if (!opening.ok) return opening
    // he may have turned it off while the window's stream was starting
    if (!allowed()) {
      opening.feed.close()
      if (screen) this.handBackSoon()
      return { ok: false, reason: 'off' }
    }
    const socket = (this.deps.dial ?? ((url, protocols) => new WebSocket(url, protocols, { perMessageDeflate: false }) as unknown as UpSocket))(publishUrl(base, args.publish, args.ticket), [SUBPROTOCOL])
    const watcher: VideoWatcher = {
      id: `w${++this.seq}`,
      viewer,
      name: args.viewerName ?? 'Another computer',
      since: (this.deps.now ?? Date.now)()
    }
    const drives = opening.scope === 'drive'
    let over = false
    const stop = (code?: number, reason?: string): void => {
      if (over) return
      over = true
      this.live.delete(entry)
      this.told()
      if (screen) this.handBackSoon()
      opening.feed.close()
      try {
        socket.close(code, reason)
      } catch {
        // closed already
      }
    }
    const entry = { feed: opening.feed, socket, watcher, screen, drives, stop: () => stop(VIDEO_CLOSE.ended, 'ended') }
    this.live.add(entry)
    this.told()
    socket.on('open', () => {
      if (over) return
      ;(socket as unknown as { _socket?: { setNoDelay?: (noDelay?: boolean) => unknown } })._socket?.setNoDelay?.(true)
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
      // the host passes the viewer's acks down, and his input on a screen he drives; nothing else is taken
      const type = messageType(bytes)
      if (type === MESSAGE_TYPES.ack) opening.feed.ack(bytes)
      else if (type === MESSAGE_TYPES.input && drives) opening.feed.input(bytes)
    })
    socket.on('close', () => stop())
    socket.on('error', (err) => {
      this.deps.log?.(`video: the publish socket failed (${err.message})`)
      stop()
    })
    return { ok: true, width: opening.width, height: opening.height, fps: opening.fps, ...(drives ? { drive: true } : {}) }
  }

  /**
   * A Take over ends with the last screen stream: a window that closed or crashed never hands back. Its own new stream
   * after Take over is asked for within the grace, so the swap of a watch stream for a drive stream keeps it, however
   * long the capture takes to start: a stream still opening holds it as a live one does.
   */
  private handBackSoon(): void {
    if (this.handBackTimer) clearTimeout(this.handBackTimer)
    this.handBackTimer = setTimeout(() => {
      this.handBackTimer = null
      if (this.screensOpening > 0) return
      if (![...this.live].some((e) => e.screen)) this.deps.drive?.handBack()
    }, SCREEN_DRIVE_GRACE_MS)
    this.handBackTimer.unref?.()
  }

  /** How many streams this machine is publishing now. */
  get count(): number {
    return this.live.size
  }

  /** Who watches this machine now, one row a stream, oldest first: the sign on it (`video.watchers`). A screen's row says whether he drives it. */
  watchers(): VideoWatcher[] {
    const driving = this.deps.drive?.driving() === true
    return [...this.live].map((e) => (e.screen ? { ...e.watcher, screen: true, ...(e.drives && driving ? { driving: true } : {}) } : e.watcher))
  }

  /** Told the watchers at each change; answers its own removal. */
  onWatchers(fn: (watchers: VideoWatcher[]) => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  /** His Stop on the watched machine: one watcher's stream, or every one. A Take over ends with the last screen stream. */
  stop(id?: string): void {
    for (const e of [...this.live]) if (!id || e.watcher.id === id) e.stop()
    if (![...this.live].some((e) => e.screen)) this.deps.drive?.handBack()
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
