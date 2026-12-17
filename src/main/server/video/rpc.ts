import type { Principal } from '@shared/capabilities'
import type { ClientRequest } from '@shared/contract'
import type { ComputerClickPush } from '@shared/contract-computer'
import { type VideoAccept, type VideoCopyAnswer, type VideoOpenAnswer, type VideoRefusal, type VideoSizeAnswer, type VideoSizeParams } from '@shared/contract-video'
import { mayWatch } from '@shared/video/access'
import { mayWatchShown, viewerOf, type KeyKind, type Viewer } from '@shared/video/watchRule'
import type { RemoteAuth, StreamHolder } from '../remote/auth'
import type { VideoFeed } from './feed'
import type { StreamInfo, VideoRelay } from './relay'

/**
 * `video.open`, `video.close`, `video.paste`, `video.copy` and `video.size`
 * on the host the asking socket is connected to (docs/agents/live-video.md).
 * `mayWatch` admits the key and the watch rule (shared/video/watchRule.ts)
 * names the viewer, which every source asks again of what it shows; a source
 * decides what: the box's browser, the Windows VM, a window in tc-computer, or
 * a stream another host publishes here.
 */

/** Who asks, by the watch rule: the viewer's kind, a managed one's sector, a name the watched computer shows. */
export interface AskViewer {
  kind: Viewer
  sector: string | null
  name: string
  /** the viewer's computer, as the box's binding of its key says (`envOf`): the giver judges an `own` one by it */
  env?: string
  /** the Work sector of a thread of this host, for a tile it holds; absent where this host has no Work */
  sectorOf?: (thread: string) => string | null
}

export interface VideoAsk {
  thread: string
  /** the computer asked for by its name (`vm:windows`), whose source answers whatever the thread */
  computer?: string
  maxEdge: number
  take: boolean
  drive: boolean
  principal: Principal
  /** the viewer is on this host's own socket: its frames cross no link */
  local: boolean
  /** another host of his asks, to pass the stream on to a viewer there (the publish leg): the frames cross a link */
  published?: boolean
  /** the publish leg's viewer is on his own desktop's key (`VideoPublishArgs.owner`) */
  owner?: boolean
  /** a push to the asking socket, for what rides beside a stream (the agent's click on a window) */
  push?: (push: ComputerClickPush) => void
  /** the viewer by the watch rule; VideoRpc sets it, and an ask without it reads from its principal alone (`askViewer`) */
  viewer?: AskViewer
}

/** The ask's viewer: VideoRpc's, else its principal's with no key known (a desktop key is `given`). */
export function askViewer(ask: Pick<VideoAsk, 'viewer' | 'principal' | 'local'>): AskViewer {
  if (ask.viewer) return ask.viewer
  const { viewer, sector } = viewerOf(ask.principal, { desktop: ask.local })
  return { kind: viewer, sector, name: ask.principal.kind === 'remote' ? ask.principal.name : 'This computer' }
}

/**
 * Whether the viewer may watch a Work tile (the Windows VM, the box's browser) that `holder` holds: any viewer the
 * rule lets watch Work, and a managed one only for a tile a Work thread of its own sector holds.
 */
export function mayWatchWorkTile(ask: Pick<VideoAsk, 'viewer' | 'principal' | 'local'>, holder: string | null): boolean {
  const v = askViewer(ask)
  if (v.kind !== 'managed') return mayWatchShown(v.kind, 'work')
  const tile = holder && v.sectorOf ? v.sectorOf(holder) : null
  return mayWatchShown(v.kind, 'work', { sector: { viewer: v.sector, tile } })
}

/** What the watch rule reads on this host: the box's bindings and giver, the Work sector of a thread. */
export interface VideoWatchDeps {
  /** a key's computer by kind; only the box knows (index.ts `kindOfKey`) */
  kindOfKey?: (keyId: string) => KeyKind
  /** a key's computer's name, for the sign on the watched computer */
  nameOf?: (keyId: string) => string | null
  /** a key's computer, as the box's binding says; null for a key bound to none */
  envOf?: (keyId: string) => string | null
  sectorOf?: (thread: string) => string | null
}

export type VideoOpening =
  | {
      ok: true
      feed: VideoFeed
      width: number
      height: number
      fps: number
      /** `drive` only when it was asked and he is the driver now */
      scope: 'watch' | 'drive'
      group?: string
      tag?: string
      captureClock?: true
      cursor?: false
      /** told the stream's id once it is opened, for a source that keeps something beside each of its streams */
      opened?: (stream: string) => void
    }
  | { ok: false; reason: VideoRefusal }

export interface VideoSource {
  /** Opens a feed for one viewer, refuses, or answers null when the thread is not this source's. */
  open(ask: VideoAsk): Promise<VideoOpening | null>
  /** Text into the page he drives; only a source that takes his input has it. */
  paste?(stream: StreamInfo, text: string): Promise<void>
  /** The far clipboard's text after his copy, for his own; only a source that takes his input has it. */
  copy?(stream: StreamInfo): Promise<VideoCopyAnswer>
  /**
   * The guest's size on his ask (`guestSizeFor`): only a source whose computer can change size has it (the Windows
   * VM's), and it ends its streams `resized` once the new size shows. Without it the answer is `unsupported`.
   */
  size?(stream: StreamInfo, ask: VideoSizeParams): Promise<VideoSizeAnswer>
}

/** Who asks: the socket's principal and the socket itself. */
export interface VideoCaller {
  principal: Principal
  /** the RPC socket: a stream ends with it, and only it may close or paste into the stream */
  connection: object
  /** the socket's id on this host: who a desktop's own ticket names, since its socket has no key */
  connectionId: string
  /** the RPC socket is still open; a stream is never opened for one that closed while its source was asked */
  alive?: () => boolean
  /** a push to this socket */
  push?: (push: ComputerClickPush) => void
}

export class VideoRpc {
  private readonly sources: VideoSource[] = []
  /** asked after every other source, whenever each was added: one that reaches for another host */
  private readonly last: VideoSource[] = []
  /** the source each open stream came from */
  private readonly origin = new Map<string, VideoSource>()

  constructor(
    private readonly relay: VideoRelay,
    private readonly auth: Pick<RemoteAuth, 'mintStreamTicket'>,
    /** this host has a desktop of its own; the box does not */
    private readonly desktop: () => boolean,
    private readonly watch: VideoWatchDeps = {}
  ) {
    relay.onChange(() => {
      if (!this.origin.size) return
      const live = new Set(relay.list().map((s) => s.id))
      for (const id of this.origin.keys()) if (!live.has(id)) this.origin.delete(id)
    })
  }

  /**
   * A source is asked in the order it was added; the first that knows the thread answers. A `last` source is asked
   * after all the others: a thread whose page this host shows itself is never asked of another host.
   */
  addSource(source: VideoSource, where: 'first' | 'last' = 'first'): () => void {
    const list = where === 'last' ? this.last : this.sources
    list.push(source)
    return () => void list.splice(list.indexOf(source), 1)
  }

  /**
   * `via` answers in the sources' place: a relayed socket's ask is for a session on the host it is relayed to, which
   * this host reaches by the publish leg alone.
   */
  async open(
    params: { threadId: string; computer?: string; maxEdge: number; take?: boolean; drive?: boolean; accepts?: VideoAccept[] },
    caller: VideoCaller,
    via?: (ask: VideoAsk) => Promise<VideoOpening | null>
  ): Promise<VideoOpenAnswer> {
    if (!mayWatch(caller.principal, { desktop: this.desktop() })) return { ok: false, reason: 'refused' }
    const viewer = this.viewerOf(caller.principal)
    if (viewer.kind === 'none') return { ok: false, reason: 'refused' }
    const ask: VideoAsk = {
      thread: params.threadId,
      ...(params.computer ? { computer: params.computer } : {}),
      maxEdge: params.maxEdge,
      take: params.take === true,
      // a managed computer's window watches its sector's tile and never drives it (video/managedKeys.ts `driveRefusal`)
      drive: params.drive === true && viewer.kind !== 'managed',
      principal: caller.principal,
      local: caller.principal.kind === 'local',
      viewer,
      ...(caller.push ? { push: caller.push } : {})
    }
    for (const source of via ? [{ open: via } satisfies VideoSource] : [...this.sources, ...this.last]) {
      const opening = await source.open(ask)
      if (!opening) continue
      if (!opening.ok) return opening
      if (caller.alive && !caller.alive()) {
        opening.feed.close()
        return { ok: false, reason: 'refused' }
      }
      const holder: StreamHolder = caller.principal.kind === 'local' ? { local: caller.connectionId } : { keyId: caller.principal.keyId }
      const stream = this.relay.open({
        thread: ask.thread,
        scope: opening.scope,
        holder,
        connection: caller.connection,
        feed: opening.feed,
        group: opening.group,
        tag: opening.tag,
        captureClock: opening.captureClock,
        cursor: opening.cursor,
        ...(params.accepts?.length ? { accepts: [...new Set(params.accepts)] } : {})
      })
      this.origin.set(stream, source)
      opening.opened?.(stream)
      const { ticket } = this.auth.mintStreamTicket({ stream, scope: opening.scope, holder })
      // a viewer that asked to drive learns whether it does: a whole screen's Take over may have ended on that computer
      return { ok: true, stream, ticket, width: opening.width, height: opening.height, fps: opening.fps, ...(ask.drive ? { drive: opening.scope === 'drive' } : {}) }
    }
    return { ok: false, reason: 'unsupported' }
  }

  /** The viewer a principal is on this host (shared/video/watchRule.ts `viewerOf`). */
  viewerOf(principal: Principal): AskViewer {
    const { viewer, sector } = viewerOf(principal, { desktop: this.desktop(), ...(this.watch.kindOfKey ? { kindOfKey: this.watch.kindOfKey } : {}) })
    const name = principal.kind === 'remote' ? (this.watch.nameOf?.(principal.keyId) ?? principal.name) : 'This computer'
    const env = principal.kind === 'remote' ? (this.watch.envOf?.(principal.keyId) ?? null) : null
    return { kind: viewer, sector, name, ...(env ? { env } : {}), ...(this.watch.sectorOf ? { sectorOf: this.watch.sectorOf } : {}) }
  }

  close(stream: string, caller: VideoCaller): null {
    this.relay.close(stream, caller.connection)
    return null
  }

  /** Text into the page he drives: his own `drive` stream only, and only while he is the driver. */
  async paste(params: { stream: string; text: string }, caller: VideoCaller): Promise<null> {
    const stream = this.relay.own(params.stream, caller.connection)
    if (!stream || stream.scope !== 'drive' || !stream.group || !this.relay.driving(stream.group)) throw new Error('forbidden: video.paste needs a stream you are driving')
    const source = this.origin.get(stream.id)
    if (!source?.paste) throw new Error('This stream takes no paste')
    await source.paste(stream, params.text)
    return null
  }

  /** The far clipboard's text after his copy: his own `drive` stream only, and only while he is the driver. */
  async copy(params: { stream: string }, caller: VideoCaller): Promise<VideoCopyAnswer> {
    const stream = this.relay.own(params.stream, caller.connection)
    if (!stream || stream.scope !== 'drive' || !stream.group || !this.relay.driving(stream.group)) throw new Error('forbidden: video.copy needs a stream you are driving')
    const source = this.origin.get(stream.id)
    if (!source?.copy) throw new Error('This stream gives no copy')
    return source.copy(stream)
  }

  /**
   * The guest's size, on his say alone: the paste gate, then two rules it cannot tell his devices apart by. A phone's
   * key never sizes (a resize under him moves every window), and of his streams only the one his last input came on.
   */
  async size(params: VideoSizeParams, caller: VideoCaller): Promise<VideoSizeAnswer> {
    if (caller.principal.kind === 'remote' && caller.principal.client === 'phone') throw new Error("forbidden: video.size is not a phone's")
    const stream = this.relay.own(params.stream, caller.connection)
    if (!stream || stream.scope !== 'drive' || !stream.group || !this.relay.driving(stream.group)) throw new Error('forbidden: video.size needs a stream you are driving')
    if (!this.relay.sentLastInput(stream.id)) return { ok: false, reason: 'elsewhere' }
    const source = this.origin.get(stream.id)
    if (!source?.size) return { ok: false, reason: 'unsupported' }
    return source.size(stream, params)
  }
}

export async function handleVideo(req: ClientRequest, video: VideoRpc, caller: VideoCaller): Promise<{ handled: boolean; result?: unknown }> {
  switch (req.method) {
    case 'video.open':
      return { handled: true, result: await video.open(req.params, caller) }
    case 'video.close':
      return { handled: true, result: video.close(req.params.stream, caller) }
    case 'video.paste':
      return { handled: true, result: await video.paste(req.params, caller) }
    case 'video.copy':
      return { handled: true, result: await video.copy(req.params, caller) }
    case 'video.size':
      return { handled: true, result: await video.size(req.params, caller) }
    default:
      return { handled: false }
  }
}
