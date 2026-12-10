import { VIDEO_FPS } from '@shared/contract-video'
import type { VideoDriveAnswer, VideoDriveArgs } from '@shared/contract-videopublish'
import { screenDriveRefusal, screenEdge, screenKey } from '@shared/video/screen'
import type { PublishViewer } from '@shared/video/watchRule'
import { HERE_IDLE_MS } from '@shared/hostFacts'
import type { VideoAsk, VideoOpening, VideoSource } from '../video/rpc'
import { ServiceVideoFeed, type ComputerVideoDeps } from './videoFeed'

/**
 * This Mac's whole display as video for his other computers (docs/agents/live-video.md "A whole screen"), and his
 * Take over of it. The key is `screen:<envId>`; it is asked only by the publish leg, so it always crosses a link: his
 * own desktop never watches its own screen. The display is captured whole with the pointer drawn in
 * (`capture.screen.start`, docs/computer-protocol.md §30 "A whole screen").
 *
 * Take over is judged here alone, never on the box: the watch rule with this Mac's own switch, the lock, and whether
 * he is using it now (the 120 s idle rule) unless he allowed that here. While it holds, his input on a drive stream
 * goes down the bytes pipe and the service posts it; at Hand back every key and button he held goes up.
 */

export interface ScreenDriveDeps {
  /** this computer's one name, for the words */
  name(): string
  /** the screen is locked now (presence) */
  locked(): boolean
  /** seconds since his last input here; null where nobody sits */
  idleS(): number | null
  /** he allowed Take over while he uses this Mac (`computer.screen.takeover`) */
  allowWhileHere(): boolean
  /** the watch rule with this Mac's own switch and kind (video/publisher.ts `watch`) */
  watch(viewer: PublishViewer): boolean
}

/** Who drives this Mac's screen from elsewhere now, and his Take over and Hand back. */
export class ScreenDrive {
  private driven = false
  private readonly listeners = new Set<(driving: boolean) => void>()

  constructor(private readonly deps: ScreenDriveDeps) {}

  /** He drives the screen from another computer now. */
  driving(): boolean {
    return this.driven
  }

  /** `video.drive`: his Take over or Hand back, judged here. A Take over that holds already holds again. */
  drive(args: VideoDriveArgs): VideoDriveAnswer {
    if (args.driver === 'agent') {
      this.handBack()
      return { ok: true }
    }
    const name = this.deps.name()
    if (!this.deps.watch(args.viewer)) return { ok: false, reason: screenDriveRefusal.watch(name) }
    if (this.deps.locked()) return { ok: false, reason: screenDriveRefusal.locked(name) }
    if (!this.driven) {
      const idle = this.deps.idleS()
      if (idle !== null && idle * 1000 < HERE_IDLE_MS && !this.deps.allowWhileHere()) return { ok: false, reason: screenDriveRefusal.here(name) }
    }
    if (!this.driven) {
      this.driven = true
      this.told()
    }
    return { ok: true }
  }

  /** His Hand back, his Stop here, or the switch turned off: nothing he holds stays down. */
  handBack(): void {
    if (!this.driven) return
    this.driven = false
    this.told()
  }

  onChange(fn: (driving: boolean) => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private told(): void {
    for (const fn of [...this.listeners]) fn(this.driven)
  }
}

export interface ScreenVideoDeps extends ComputerVideoDeps {
  /** this computer's environment id: its screen's key is `screen:<envId>` */
  envId: string
  drive: ScreenDrive
}

export class ScreenVideo implements VideoSource {
  private readonly feeds = new Set<ServiceVideoFeed>()

  constructor(private readonly deps: ScreenVideoDeps) {
    // a Hand back lets go of every key and button each drive stream held
    deps.drive.onChange((driving) => {
      if (!driving) for (const feed of this.feeds) feed.release()
    })
  }

  async open(ask: VideoAsk): Promise<VideoOpening | null> {
    const key = screenKey(this.deps.envId)
    if (ask.thread !== key) return null
    // his own desktop has the real screen; a far viewer reaches it only through the host that publishes it
    if (!ask.published) return { ok: false, reason: 'unsupported' }
    let conn
    try {
      conn = await this.deps.service.connection()
    } catch {
      return { ok: false, reason: 'unsupported' }
    }
    if (!conn.video || !conn.features.has('screen')) return { ok: false, reason: 'unsupported' }
    const input = ask.drive && this.deps.drive.driving()
    const feed: ServiceVideoFeed = new ServiceVideoFeed(this.deps, conn, key, { maxEdge: screenEdge(ask.maxEdge), mode: 'budget' }, { input, driving: () => this.deps.drive.driving(), gone: () => void this.feeds.delete(feed) })
    let started
    try {
      started = await feed.begin(null)
    } catch (error) {
      feed.close()
      this.deps.log?.(`Screen video: ${(error as Error).message}`)
      return { ok: false, reason: (error as { data?: { kind?: string } }).data?.kind === 'permission_missing' ? 'permission' : 'unsupported' }
    }
    this.feeds.add(feed)
    return { ok: true, feed, width: started.width, height: started.height, fps: VIDEO_FPS, scope: input ? 'drive' : 'watch', tag: key }
  }
}
