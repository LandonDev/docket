import { VIDEO_FPS } from '@shared/contract-video'
import type { VideoDriveAnswer, VideoDriveArgs } from '@shared/contract-videopublish'
import { SCREEN_FAILED, screenDriveRefusal, screenEdge, screenKey } from '@shared/video/screen'
import type { PublishViewer } from '@shared/video/watchRule'
import { HERE_IDLE_MS } from '@shared/hostFacts'
import type { VideoAsk, VideoOpening, VideoSource } from '../video/rpc'
import { RPC_ERROR } from '@shared/computer/protocol'
import { ComputerRpcError, type ComputerConnection } from './connection'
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
 *
 * macOS can refuse a capture once and take the next (ScreenCaptureKit's 4097, just after the service starts), so a
 * start that fails is tried again here. One that still fails is thrown as `refused: …`, never answered `unsupported`:
 * that word tells him to update a computer which may be up to date.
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

/** The waits before a failed start's second and third try. */
const START_WAITS_MS = [300, 700]
/** No try begins later than this after the ask: the box waits 5 s for the whole answer (video/published.ts). */
const START_TRIES_MS = 2_000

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
    const from = Date.now()
    for (let tries = 1; ; tries++) {
      let conn: ComputerConnection | null = null
      let feed: ServiceVideoFeed | null = null
      try {
        conn = await this.deps.service.connection()
        if (!conn.video || !conn.features.has('screen')) return { ok: false, reason: 'unsupported' }
        const input = ask.drive && this.deps.drive.driving()
        const opened: ServiceVideoFeed = new ServiceVideoFeed(this.deps, conn, key, { maxEdge: screenEdge(ask.maxEdge), mode: 'budget' }, { input, driving: () => this.deps.drive.driving(), gone: () => void this.feeds.delete(opened) })
        feed = opened
        const started = await opened.begin(null)
        this.feeds.add(opened)
        return { ok: true, feed: opened, width: started.width, height: started.height, fps: VIDEO_FPS, scope: input ? 'drive' : 'watch', tag: key }
      } catch (error) {
        feed?.close()
        const { message } = error as Error
        const rpc = error instanceof ComputerRpcError ? error : null
        const permission = rpc?.data?.kind === 'permission_missing'
        const unsupported = rpc?.code === RPC_ERROR.methodNotFound || (!feed && this.deps.service.state().state === 'unavailable')
        const wait = START_WAITS_MS[tries - 1]
        // a service that would not start has its own backoff; only a start it was asked for is tried again
        if (feed && !permission && !unsupported && rpc?.data?.kind !== 'cancelled' && wait !== undefined && Date.now() - from + wait < START_TRIES_MS) {
          // the service says so itself: it cannot send video again until it is restarted
          if (/bytes pipe/i.test(message)) conn?.kill()
          await new Promise((r) => setTimeout(r, wait))
          continue
        }
        this.deps.log?.(`video: this screen did not open after ${tries} ${tries === 1 ? 'try' : 'tries'} (${message})`)
        if (permission || unsupported) return { ok: false, reason: permission ? 'permission' : 'unsupported' }
        throw new Error(`refused: ${SCREEN_FAILED}`)
      }
    }
  }
}
