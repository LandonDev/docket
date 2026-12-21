import { VIDEO_FPS, VIDEO_PHONE_BITRATE } from '@shared/contract-video'
import type { VideoDriveAnswer, VideoDriveArgs } from '@shared/contract-videopublish'
import { SCREEN_PHONE_EDGE, screenDriveRefusal, screenEdge, screenKey } from '@shared/video/screen'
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
 * goes down the bytes pipe and the service posts it; at Hand back every key and button he held goes up. A PC's screen
 * is the same (lane S2), its service tc-computer.exe.
 *
 * As the Windows VM's Take over does (work/winvm/drive.ts), his takes the screen from the threads: it stops every
 * computer session here, refuses their calls while it holds (`refusal`, run.ts `configureScreenDriven`), and at Hand
 * back tells each thread it turned away that the screen is free.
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
  /** the watch rule with this Mac's own switch and kind, and the viewer's computer for the giver (video/publisher.ts `watch`) */
  watch(viewer: PublishViewer, viewerEnv?: string): boolean
  /** stops every thread's computer session here (computer/rpc.ts), as a Take over of the VM does */
  stopSessions?(): void
  /** tells a thread it turned away that the screen is free */
  wake?(threadId: string, notice: string): void
}

/** A thread's computer call while he drives the screen. */
export const screenDrivenLine = (name: string): string =>
  `He is driving ${name}'s screen from another computer now. Do not use the computer tools until he hands it back; end your turn and say where you will pick up.`
/** What a thread turned away hears at Hand back. */
export const screenFreeNotice = (name: string): string => `${name}'s screen is free again. Read it again before you act (computer_observe), then carry on.`

/** Who drives this Mac's screen from elsewhere now, and his Take over and Hand back. */
export class ScreenDrive {
  private driven = false
  private readonly listeners = new Set<(driving: boolean) => void>()
  /** threads whose calls his Take over refused, told at Hand back */
  private readonly turnedAway = new Set<string>()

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
    if (!this.deps.watch(args.viewer, args.viewerEnv)) return { ok: false, reason: screenDriveRefusal.watch(name) }
    if (this.deps.locked()) return { ok: false, reason: screenDriveRefusal.locked(name) }
    if (!this.driven) {
      const idle = this.deps.idleS()
      if (idle !== null && idle * 1000 < HERE_IDLE_MS && !this.deps.allowWhileHere()) return { ok: false, reason: screenDriveRefusal.here(name) }
    }
    if (!this.driven) {
      this.driven = true
      this.deps.stopSessions?.()
      this.told()
    }
    return { ok: true }
  }

  /** His Hand back, his Stop here, or the switch turned off: nothing he holds stays down, and the threads he turned away hear the screen is free. */
  handBack(): void {
    if (!this.driven) return
    this.driven = false
    this.told()
    const notice = screenFreeNotice(this.deps.name())
    for (const id of this.turnedAway) this.deps.wake?.(id, notice)
    this.turnedAway.clear()
  }

  /** A thread's computer call: refused while he drives, and the thread remembered for Hand back. */
  refusal(threadId: string): string | null {
    if (!this.driven) return null
    this.turnedAway.add(threadId)
    return screenDrivenLine(this.deps.name())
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
    const isPhone = ask.viewer ? ask.viewer.kind === 'phone' : ask.owner !== true
    const askShape =
      !isPhone
        ? { maxEdge: screenEdge(ask.maxEdge), mode: 'budget' as const }
        : { maxEdge: Math.min(ask.maxEdge, SCREEN_PHONE_EDGE), mode: 'budget' as const, bitrate: VIDEO_PHONE_BITRATE }
    const feed: ServiceVideoFeed = new ServiceVideoFeed(this.deps, conn, key, askShape, { input, driving: () => this.deps.drive.driving(), gone: () => void this.feeds.delete(feed) })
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
