import type { ClientRequest } from '@shared/contract'
import type { VideoWatcher, VideoWatchersAnswer, VideoWatchersPush } from '@shared/contract-video'

/**
 * The sign on a watched Mac or PC (docs/agents/live-video.md "The sign"): who watches its windows from elsewhere now,
 * by the publish leg, and his Stop. `video.watchers` and `video.watchers.stop` are `local`: the watched desktop's own
 * windows ask, and a socket that asked hears `video-watchers` at each change until it closes. Nothing here reaches a
 * remote key, the phone or the relay.
 */

/** What the sign needs of the publisher (video/publisher.ts). */
export interface WatchedSource {
  watchers(): VideoWatcher[]
  onWatchers(fn: (watchers: VideoWatcher[]) => void): () => void
  stop(id?: string): void
}

export interface WatchersSocket {
  connection: object
  send: (push: VideoWatchersPush) => void
}

export class VideoWatchersRpc {
  private readonly sockets = new Map<object, WatchersSocket['send']>()
  private readonly off: () => void

  constructor(private readonly source: WatchedSource) {
    this.off = source.onWatchers((watchers) => {
      const push: VideoWatchersPush = { push: 'video-watchers', watchers }
      for (const send of this.sockets.values()) send(push)
    })
  }

  /** The socket is heard before it is answered, so a change meanwhile is pushed, never lost. */
  list(socket: WatchersSocket): VideoWatchersAnswer {
    this.sockets.set(socket.connection, socket.send)
    return { watchers: this.source.watchers() }
  }

  stop(id?: string): null {
    this.source.stop(id)
    return null
  }

  dropConnection(connection: object): void {
    this.sockets.delete(connection)
  }

  close(): void {
    this.off()
    this.sockets.clear()
  }
}

export function handleVideoWatchers(req: ClientRequest, rpc: VideoWatchersRpc, socket: WatchersSocket): { handled: boolean; result?: unknown } {
  if (req.method === 'video.watchers') return { handled: true, result: rpc.list(socket) }
  if (req.method === 'video.watchers.stop') return { handled: true, result: rpc.stop(req.params.id) }
  return { handled: false }
}
