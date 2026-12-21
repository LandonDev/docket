import { VIDEO_PUBLISH_MS, VideoDriveAnswerSchema, type VideoDriveArgs } from '@shared/contract-videopublish'
import { screenEnvOf } from '@shared/video/screen'
import { isPublishViewer } from '@shared/video/watchRule'
import { PeerRefusal } from '../remote/peerCalls'
import { unknownComputer, type ComputerDriver } from '../computer/drive'
import type { VideoRelay } from './relay'
import { askViewer, type AskViewer, type VideoAsk, type VideoOpening } from './rpc'
import type { VideoPublishing } from './published'

/**
 * His Take over of a computer's whole screen, on the host his window reaches it through (the box; docs/agents/
 * live-video.md "A whole screen"). `computer.drive { computer: 'screen:<envId>' }` on a lane relayed to that computer
 * asks it (`video.drive`), and only once it says yes does the relay let his input down the screen's drive streams.
 * The watched computer judges the Take over alone: the watch rule with its own switch, its lock, and whether he is
 * using it now. Hand back lets go here first, so every key and button he holds goes up before the computer is told.
 */

/** A phone's Take over of a whole screen, asked without Face ID first. */
export const SCREEN_FACE_ID = 'forbidden: taking over a screen from the phone needs Face ID'

/** Backoff before retrying an idempotent `video.drive` after a transient peer blip; policy refusals never retry. */
export const SCREEN_DRIVE_RETRY_MS: readonly number[] = [250, 500]
/** Per-attempt ceiling and total host budget so retries finish inside the window's 12 s Take over deadline. */
const SCREEN_DRIVE_ATTEMPT_MS = 4_000
const SCREEN_DRIVE_BUDGET_MS = 9_500

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export interface ScreenWheelDeps {
  /** `video.drive` on the computer, over its peer link */
  call(mac: string, args: VideoDriveArgs, deadlineMs: number): Promise<unknown>
  relay: Pick<VideoRelay, 'setDriver'>
  /** the watch rule as the box can ask it before the computer (video/published.ts `mayAsk`): a Take over it refuses is never asked */
  mayAsk?(mac: string, viewer: AskViewer): boolean
  /** waits between transient retries of `video.drive` (empty to disable in a test) */
  retryDelaysMs?: readonly number[]
  log?: (line: string) => void
}

export interface ScreenDriveAnswer {
  computer: string
  driver: ComputerDriver
}

export class ScreenWheel {
  private readonly driven = new Set<string>()
  /** Per-key epoch bumped on Hand back, forget, or a new Take over so a cancelled owner retry loop can never land late. */
  private readonly epochs = new Map<string, number>()
  /** Latest requested driver per key so a superseded owner retry only sends cleanup `agent` when the latest desire is not `owner`. */
  private readonly desired = new Map<string, ComputerDriver>()

  constructor(private readonly deps: ScreenWheelDeps) {}

  private bumpEpoch(key: string): number {
    const next = (this.epochs.get(key) ?? 0) + 1
    this.epochs.set(key, next)
    return next
  }

  /** He drives `key` now, as far as this host knows. */
  driving(key: string): boolean {
    return this.driven.has(key)
  }

  /** The computer no longer takes his input there (it handed back by itself): the relay stops passing it. */
  forget(key: string): void {
    this.desired.set(key, 'agent')
    this.bumpEpoch(key)
    if (!this.driven.delete(key)) return
    this.deps.relay.setDriver(key, false)
  }

  /**
   * A lane relayed to `mac` asks for a picture: its whole screen by the screen's key, else a thread's window there. A
   * screen's stream takes his input only while he drives it and the computer still says so; when it does not, this
   * host stops passing his input too.
   */
  async open(mac: string, ask: VideoAsk, publishing: Pick<VideoPublishing, 'from'>): Promise<VideoOpening> {
    const key = screenEnvOf(ask.computer) !== null ? ask.computer! : ask.thread
    const drive = screenEnvOf(key) !== null && ask.drive && this.driven.has(key)
    const opening = await publishing.from(mac, key, ask.maxEdge, askViewer(ask), drive)
    if (drive && opening.ok && opening.scope !== 'drive') this.forget(key)
    return opening
  }

  /** `faceId`: the phone asked Face ID before this press; its Take over is carried only then (Hand back needs none). */
  async drive(mac: string, key: string, driver: ComputerDriver, viewer: AskViewer, opts: { faceId?: boolean } = {}): Promise<ScreenDriveAnswer> {
    if (screenEnvOf(key) !== mac) throw new Error(unknownComputer(key))
    if (!isPublishViewer(viewer.kind)) throw new Error('refused: this window may not drive that screen')
    if (driver === 'owner' && viewer.kind === 'phone' && opts.faceId !== true) throw new Error(SCREEN_FACE_ID)
    // an own window's Take over of the giver goes only to a giver that judges that cell itself; Hand back always goes
    if (driver === 'owner' && this.deps.mayAsk && !this.deps.mayAsk(mac, viewer)) throw new Error('refused: this window may not drive that screen')
    const args: VideoDriveArgs = { key, driver, viewer: viewer.kind, viewerName: viewer.name.slice(0, 120) || 'Another computer', ...(viewer.env ? { viewerEnv: viewer.env } : {}) }
    if (driver === 'agent') {
      this.forget(key)
      try {
        await this.deps.call(mac, args, VIDEO_PUBLISH_MS)
      } catch (err) {
        // the computer hands back by itself once its last screen stream is gone
        this.deps.log?.(`video: ${mac} did not hear the Hand back (${err instanceof Error ? err.message : String(err)})`)
      }
      return { computer: key, driver }
    }
    this.desired.set(key, 'owner')
    const myEpoch = this.bumpEpoch(key)
    const retryDelays = this.deps.retryDelaysMs ?? SCREEN_DRIVE_RETRY_MS
    const budgetEnd = Date.now() + SCREEN_DRIVE_BUDGET_MS
    let answer
    for (let attempt = 0; ; attempt++) {
      if (this.epochs.get(key) !== myEpoch) throw new Error('refused: Take over was cancelled.')
      const left = budgetEnd - Date.now()
      const deadline = retryDelays.length > 0 ? Math.min(VIDEO_PUBLISH_MS, SCREEN_DRIVE_ATTEMPT_MS, Math.max(500, left)) : VIDEO_PUBLISH_MS
      try {
        answer = VideoDriveAnswerSchema.parse(await this.deps.call(mac, args, deadline))
        if (this.epochs.get(key) !== myEpoch) {
          // A Hand back or rollback ran while this attempt was in flight: release on the computer unless a newer Take over wants `owner`.
          if (answer.ok && this.desired.get(key) !== 'owner') void this.deps.call(mac, { ...args, driver: 'agent' }, SCREEN_DRIVE_ATTEMPT_MS).catch(() => undefined)
          throw new Error('refused: Take over was cancelled.')
        }
        break
      } catch (err) {
        if (this.epochs.get(key) !== myEpoch) throw new Error('refused: Take over was cancelled.')
        const msg = err instanceof Error ? err.message : String(err)
        // Policy/method refusals from the computer itself never retry and carry a `refused:` prefix so the viewer does not retry either.
        if (err instanceof PeerRefusal) {
          this.deps.log?.(`video: ${mac} refused the Take over (${msg})`)
          throw new Error(/^refused:/i.test(msg) ? msg : `refused: ${msg}`)
        }
        if (attempt >= retryDelays.length || Date.now() >= budgetEnd) {
          this.deps.log?.(`video: ${mac} did not answer the Take over (${msg})`)
          // Prefix `exhausted:` tells the window that the host already spent its full retry budget and must not start another wave.
          throw new Error('exhausted: The computer did not answer. Try again once it is back.')
        }
        const wait = Math.min(retryDelays[attempt]!, Math.max(0, budgetEnd - Date.now()))
        this.deps.log?.(`video: ${mac} Take over attempt ${attempt + 1} failed (${msg}), retrying in ${wait} ms`)
        if (wait > 0) await sleep(wait)
      }
    }
    if (this.epochs.get(key) !== myEpoch) {
      if (answer.ok && this.desired.get(key) !== 'owner') void this.deps.call(mac, { ...args, driver: 'agent' }, SCREEN_DRIVE_ATTEMPT_MS).catch(() => undefined)
      throw new Error('refused: Take over was cancelled.')
    }
    if (!answer.ok) throw new Error(answer.reason)
    this.driven.add(key)
    this.deps.relay.setDriver(key, true)
    return { computer: key, driver }
  }
}
