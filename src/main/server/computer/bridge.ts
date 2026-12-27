import { fencedSession } from '@shared/work/ids'
import { randomBytes } from 'node:crypto'
import { approvalLine } from '@shared/approvalLine'
import type { ComputerSessionRow } from '@shared/contract-computer'
import { MAC_BRIDGE_OFF, MAC_BRIDGE_OFFER } from '@shared/contract-macbridge'
import {
  COMPUTER_BAD_ANSWER,
  COMPUTER_BRIDGE_IDLE_CLOSE_MS,
  COMPUTER_MAC_WENT_OFFLINE,
  COMPUTER_NO_MAC,
  COMPUTER_OFFER_PREFIX,
  COMPUTER_ROW_MS,
  ComputerPeerAnswerSchema,
  ComputerPeerProgressSchema,
  MAC_COMPUTER_CODE_OFFER,
  MAC_COMPUTER_DRAG_TO_OFFER,
  MAC_COMPUTER_HOLD_OFFER,
  MAC_COMPUTER_KEEPS_OFFER,
  MAC_COMPUTER_OFFER,
  askingWords,
  bridgedDeadlineMs,
  COMPUTER_SWITCH_OFF,
  computerUnavailableOnMac,
  type ComputerPeerAnswer,
  type MacComputerCallArgs,
  type MacHeldAct,
  type MacComputerEndArgs,
  macLacksReader,
  type MacComputerReaderResult
} from '@shared/contract-maccomputer'
import type { ComputerPlatform } from '@shared/computer/descriptions'
import { hostErrorLine } from '@shared/computer/hostErrors'
import { READER_ACK_MS } from '@shared/computer/heldCalls'
import { keptShort, nearFails } from '@shared/computer/outward'
import type { ComputerToolCall, ComputerToolName } from '@shared/computer/tools'
import { CODE_LINES } from '@shared/computer/codeCard'
import { computerActivity, computerApprovalInput, computerApprovalTitle } from '@shared/computer/words'
import type { SessionMeta, SessionStatus } from '@shared/events'
import { MAC_AWAY_REFUSAL, MAC_AWAY_REFUSAL_LEGACY } from '../awayPrompts'
import { CANCELLED_PAUSED, CANCELLED_STOPPED, type MacPause } from '../macPause'
import { PeerOfflineError, type PeerCalls } from '../remote/peerCalls'
import type { MacThreadTokens } from '../macTools'
import { OfflineError } from '../threadResources'
import { isSoftCancel, type CallReader } from './pending'
import { leftOpen, refusal, unkeptWords, type ComputerToolOutcome, type LandedShot } from './result'
import { abortedLine, AWAY_PASSWORD, canHold, checkComputerCall, HELD_UNAVAILABLE, holdForPress, ownerDrivesLine, threadAsked, type ComputerToolContext, type HeldComputerCall, type HeldMac } from './run'
import { landShotBytes, nextShotNumber } from './shots'
import { DRAG_TO_UNSERVED, dragsAway } from '@shared/computer/stepLines'
import { bridgeLegs, bridgeOverhead, timingLine, type BridgeStamps } from '@shared/computer/bridgeTiming'
import { currentLag, recordComputerSpan } from '../stalls'

/**
 * The box side of computer use through the Mac bridge (docs/box.md "Computer
 * use from a box thread"). A box thread whose bridge names a Mac that offers
 * computer use gets the four computer_* tools; each call is checked here,
 * then carried to the Mac as `mac.computer` (remote/macComputer.ts decides
 * and runs it), one at a time per thread. The Mac's answer comes back as its
 * step lines, body and pictures: the pictures land under this thread's own
 * attachment dir, so the result names files on this host. While a call is
 * out the Mac's row arrives as peer.progress and is mirrored here, re-keyed
 * to the thread, as its Activity row. The thread's turns, Stop, pause and
 * end reach the Mac as `mac.computerEnd` and `mac.cancel`.
 *
 * A held call that answers the model early (pending.ts) runs only while
 * someone reads it. Before the Mac has the call this side waits for a reader;
 * once the Mac has it, `mac.computerReader` sets the call's reading flag there,
 * and the early answer goes out only on the Mac's word that nothing can pass
 * its gate unread (`{ held: true }`). A cancel from the held-call rules is soft:
 * `mac.cancel`, then the Mac's own reply with the steps that ran.
 */

/** The given-up line of a soft cancel the Mac never answered. */
export const MAC_SILENT_CANCEL = hostErrorLine('cancelled', 'the Mac did not say what ran')

const SETTLED: readonly SessionStatus[] = ['idle', 'done', 'error', 'stopped', 'watching']
/** What this box parses on a Mac's computer row beyond the first wire (§26, decision 14). */
const BOX_READS = ['front'] as const
/** How long a Stop waits for the call in flight to answer its own steps before it is given up here. */
export const STOP_REPLY_MS = 10_000
/** A notice to the Mac (an end, a cancel): nothing waits on it. */
const NOTICE_DEADLINE_MS = 15_000
/** A call whose bridge legs (all but its queue and the Mac's run) pass this goes to stalls.log, traced or not. */
export const COMPUTER_SPAN_MS = 250

export interface BridgeClock {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const REAL_CLOCK: BridgeClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => {
    const t = setTimeout(fn, ms)
    t.unref?.()
    return t
  },
  clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout)
}

export interface ComputerBridgeDeps {
  calls: Pick<PeerCalls, 'call' | 'cancel' | 'online' | 'offersOf'>
  /** The Mac a thread's bridge names (macTools.macPeerOf(id).macPeer). */
  macPeerOf: (sessionId: string) => string | null
  /** Whether the thread's requests carry the bridge's tools whole, and its first use of one (macTools.ts); unset, they always do. */
  loads?: { loadsTools(sessionId: string): boolean; markUsed(sessionId: string): void }
  mayUseDesktop?: (session: SessionMeta, mac: string) => Promise<boolean>
  pause: Pick<MacPause, 'isPaused' | 'guard' | 'rootOf'>
  sessions: { get(id: string): SessionMeta | null | undefined; list(): SessionMeta[] }
  /** The thread's workspace key by this host's word (sessions.ts awayKey), sent with each call for the Mac's Away switch. */
  spaceOf?: (sessionId: string) => string | undefined
  store: { getSetting(k: string): string | null; setSetting(k: string, v: string | null): void }
  /** Where the thread's pictures land: attachmentDir(session)/computer. */
  landing: (session: SessionMeta) => string
  /** What this host calls a Mac: its saved name, else its key's name, else its id. */
  macName: (envId: string) => string
  /** The far host's platform as its build says it (`win32` for a Windows PC); unknown reads as a Mac. */
  platformOf?: (envId: string) => string | null | undefined
  resources?: { recordComputer(sessionId: string, macPeer: string, label: string): void; computerEnded(sessionId: string, macPeer: string, note: string): void }
  /** The thread's tool set changed: its harness comes back with (or without) the tools at its next turn. */
  reboot?: (sessionId: string) => void
  /** The Mac decided a card for its away person: allowed (the answer says `away`) or denied (a money act; a Mac on an older build refused every one): the thread's away row. */
  awayNoticed?: (sessionId: string, kind: 'allowed' | 'approval', what: string) => void
  /** The call is held on the Mac (its line), or no longer (null): registry.setToolHold, so the thread's status says it. */
  held?: (sessionId: string, line: string | null) => void
  clock?: BridgeClock
  log?: (line: string) => void
  /** TEMP_CODE_COMPUTER_TRACE=1: one `timing` line per call */
  trace?: boolean
  /**
   * A thread with no Mac chosen (its bridge turned off, or its Mac gone) at its first call: placement picks a Mac
   * for screen work and keeps it for the thread, at once at full access, else after one card (index.ts). Null once
   * one is kept; else the refusal's words. Unset, such a call is refused COMPUTER_NO_MAC.
   */
  chooseMac?: (sessionId: string, ask: { callId?: string; signal?: AbortSignal }) => Promise<string | null>
  /** where a slow call's line goes; default stalls.log */
  span?: (line: string) => void
  /** the main loop's lag now, in ms; default the stall monitor's mean */
  lag?: () => number
}

interface Queued {
  /** answer now, without reaching the Mac */
  settle: (o: ComputerToolOutcome) => void
}

interface Inflight {
  callId: string | null
  macPeer: string
  giveUp: unknown
  /** Stop or the thread's end came while it was out: its late rows and reply restore no row and record no ledger entry. */
  closed: boolean
  /** the Mac set the call's reading flag false and holds it at its gate */
  released: boolean
  /** the hold the Mac last answered `{ held: false }` for: no notice again until another hold begins */
  runningIn: number | null
}

/** A call the bridge serves: the pending store's reader rides along (rpc.ts). */
export type BridgedCallContext = ComputerToolContext & { reader?: CallReader }

interface ThreadBridge {
  id: string
  /** the turn's number; a new turn clears Stop */
  turn: number
  status: SessionStatus | undefined
  stopped: boolean
  queue: Promise<unknown>
  queued: Set<Queued>
  inflight: Inflight | null
  /** the Mac's row, re-keyed; null while the session is not live */
  row: ComputerSessionRow | null
  /** the Mac this thread's calls went to, for its end */
  macPeer: string | null
  /** a live ledger row on that Mac */
  ledgered: boolean
  idleTimer: unknown
  nextShot: number | null
  /** the Mac's hold line last told to `deps.held` */
  holdLine: string | null
  /** what holds the call now: the Mac's hold line, or the card's words while one waits there */
  heldWords: string | null
  /** counts each hold that begins */
  holdEpoch: number
}

/** A Work thread's act on a Mac whose app cannot judge it. */
export const WORK_MAC_TOO_OLD =
  "refused: the app on that Mac is older than the hold on a job's sends, so it would carry out this step unjudged. Update the Mac's app; until then this thread can read the Mac's screen and nothing more."

/** The Mac's own refusals before it does anything (its bridge or its computer use off, Away on a money act): his press may be made again. */
const refusedThere = (err: unknown): boolean => {
  const said = err instanceof Error ? err.message : String(err)
  return [MAC_BRIDGE_OFF, COMPUTER_SWITCH_OFF, MAC_AWAY_REFUSAL].includes(said) || said.startsWith(computerUnavailableOnMac(''))
}

/** What a job's thread's call says of the hold: judged there, kept here when both ends can, and his press when it is one. */
const holdOf = (id: string, keeps: boolean, his: { pressed: NonNullable<ComputerToolContext['pressed']>; mac: HeldMac } | undefined): NonNullable<MacComputerCallArgs['hold']> => ({
  work: true,
  ...(threadAsked(id) ? { asked: true as const } : {}),
  ...(keeps ? { keeps: true as const } : {}),
  ...(his
    ? {
        pressed: {
          mark: his.pressed.mark,
          targets: his.pressed.targets,
          ...(his.pressed.confirm !== undefined ? { confirm: his.pressed.confirm } : {}),
          boot: his.mac.boot,
          ...(his.mac.windowId !== undefined ? { windowId: his.mac.windowId } : {})
        }
      }
    : {})
})

export class ComputerBridge {
  private readonly threads = new Map<string, ThreadBridge>()
  private readonly rowListeners = new Set<(rows: ComputerSessionRow[]) => void>()
  private readonly clock: BridgeClock
  private readonly log: (line: string) => void
  /** Turns are `<boot>:<n>`, so a Mac never takes a restarted box's turn 1 for the one it already saw. */
  private readonly boot = randomBytes(6).toString('base64url')
  /** Macs on an older build that refused `mac.computerReader`: told nothing more until their link drops */
  private readonly readerless = new Set<string>()
  private rowTimer: unknown = null
  private lastPush = 0

  constructor(private readonly deps: ComputerBridgeDeps) {
    this.clock = deps.clock ?? REAL_CLOCK
    this.log = deps.log ?? ((line) => console.log(`[computer-bridge] ${line}`))
  }

  // ── the offer ──────────────────────────────────────────────────────

  /** The thread's row, for the words its tools list in. */
  meta(sessionId: string): SessionMeta | null {
    return this.deps.sessions.get(sessionId) ?? null
  }

  /** The thread's bridge names a Mac whose last peer.register offered computer use to this host. */
  offered(sessionId: string): boolean {
    const mac = this.deps.macPeerOf(sessionId)
    if (!mac) return false
    const live = this.deps.calls.offersOf(mac)
    if (live) return live.has(MAC_COMPUTER_OFFER)
    return this.deps.store.getSetting(`${COMPUTER_OFFER_PREFIX}${mac}`) === 'on'
  }

  /** A claude thread so offered has them in every request from its spawn (mcp.ts eagerComputer), not by name. */
  loaded(sessionId: string): boolean {
    return this.offered(sessionId) && (this.deps.loads?.loadsTools(sessionId) ?? true)
  }

  /** The words the thread's tools are listed in: the far host's, a PC's where the bridge names a Windows PC (§29.5). */
  platform(sessionId: string): ComputerPlatform {
    const far = this.deps.macPeerOf(sessionId)
    return far && this.deps.platformOf?.(far) === 'win32' ? 'windows' : 'mac'
  }

  /** The thread's bridge names a Mac: its calls go there, and the Mac answers even a refusal (its switch off) in its own words. */
  bridged(sessionId: string): boolean {
    return this.deps.macPeerOf(sessionId) !== null
  }

  /** A Mac registered with another set of offers: kept for while it is offline; a flip reboots its bridged threads at their next turn. */
  offersChanged(envId: string, offers: ReadonlySet<string>): void {
    const on = offers.has(MAC_COMPUTER_OFFER)
    const key = `${COMPUTER_OFFER_PREFIX}${envId}`
    if ((this.deps.store.getSetting(key) === 'on') === on) return
    this.deps.store.setSetting(key, on ? 'on' : null)
    this.log(`${envId}: computer use ${on ? 'offered' : 'no longer offered'}`)
    for (const s of this.deps.sessions.list()) if (!s.archived && this.deps.macPeerOf(s.id) === envId) this.deps.reboot?.(s.id)
  }

  // ── one call ───────────────────────────────────────────────────────

  /** One call, as ComputerSessions.run serves a Mac thread; one at a time per thread, in arrival order. */
  run(ctx: BridgedCallContext, tool: string, args: unknown): Promise<ComputerToolOutcome> {
    const startedAt = this.clock.now()
    const checked = checkComputerCall(tool, args)
    if (!checked.ok) return Promise.resolve(refusal(checked.line))
    this.deps.loads?.markUsed(ctx.threadId)
    const choose = this.deps.chooseMac
    if (choose && !this.deps.macPeerOf(ctx.threadId) && !abortedLine(ctx.signal))
      return choose(ctx.threadId, { ...(ctx.callId ? { callId: ctx.callId } : {}), ...(ctx.signal ? { signal: ctx.signal } : {}) }).then((line) =>
        line ? refusal(line) : this.runChecked(ctx, checked, startedAt)
      )
    return this.runChecked(ctx, checked, startedAt)
  }

  private runChecked(ctx: BridgedCallContext, checked: Extract<ReturnType<typeof checkComputerCall>, { ok: true }>, startedAt: number): Promise<ComputerToolOutcome> {
    const id = ctx.threadId
    const early = this.refusalFor(id, ctx.signal)
    if (early) return Promise.resolve(refusal(early))
    const t = this.thread(id)
    return new Promise<ComputerToolOutcome>((resolve) => {
      let done = false
      const settle = (o: ComputerToolOutcome): void => {
        if (done) return
        done = true
        t.queued.delete(entry)
        ctx.signal?.removeEventListener('abort', onAbort)
        resolve(o)
      }
      const entry: Queued = { settle }
      const onAbort = (): void => settle(refusal(abortedLine(ctx.signal) ?? hostErrorLine('cancelled')))
      t.queued.add(entry)
      ctx.signal?.addEventListener('abort', onAbort, { once: true })
      this.disarmIdle(t)
      t.queue = t.queue.then(async () => {
        if (done) return
        t.queued.delete(entry)
        ctx.signal?.removeEventListener('abort', onAbort)
        try {
          settle(await this.dispatch(t, ctx, checked.tool, checked.args, startedAt))
        } catch (err) {
          this.log(`thread=${id}: computer call failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`)
          settle(refusal(`the computer call failed: ${err instanceof Error ? err.message : String(err)}`))
        } finally {
          this.armIdle(t)
        }
      })
    })
  }

  /**
   * His press on an act a Mac held for this host's thread (`held` below): the call runs there as it was held, behind the
   * thread's own queue, bound to the window he was shown. A Stop, a pause and his own hands on the pane do not refuse it:
   * the press is his. What was refused before it left this host says so (`notSent`), so a plain press may try again.
   */
  press(threadId: string, tool: ComputerToolName, args: Record<string, unknown>, pressed: NonNullable<ComputerToolContext['pressed']>, mac: HeldMac): Promise<ComputerToolOutcome> {
    const startedAt = this.clock.now()
    const t = this.thread(threadId)
    this.disarmIdle(t)
    const job = t.queue.then(async () => {
      try {
        return await this.dispatch(t, { threadId }, tool, args, startedAt, { pressed, mac })
      } catch (err) {
        this.log(`thread=${threadId}: his press on a held act failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`)
        return refusal(`the computer call failed: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        this.armIdle(t)
      }
    })
    t.queue = job
    return job
  }

  /** Why his press cannot reach a Mac now, in his words, or null. */
  heldUnavailable(mac: HeldMac | undefined): string | null {
    if (!mac) return 'This step does not say which computer it waits on. Ask the thread again.'
    return this.deps.calls.online(mac.id, MAC_COMPUTER_KEEPS_OFFER) ? null : `${mac.name} is not awake and linked now. Press again once it is.`
  }

  /** What refuses a call before it reaches the Mac: given up, Stopped this turn, paused, the owner driving its pane (Take over), no Mac, the Mac offline. */
  private refusalFor(id: string, signal: AbortSignal | undefined): string | null {
    const given = abortedLine(signal)
    if (given) return given
    if (this.threads.get(id)?.stopped) return hostErrorLine('stopped')
    if (this.deps.pause.isPaused(id)) return hostErrorLine('paused')
    const driving = ownerDrivesLine(id)
    if (driving) return driving
    const mac = this.deps.macPeerOf(id)
    if (!mac) return hostErrorLine('service_unavailable', COMPUTER_NO_MAC)
    if (!this.deps.calls.online(mac, MAC_BRIDGE_OFFER)) return hostErrorLine('service_unavailable', new PeerOfflineError(mac).message)
    return null
  }

  /** What holds the thread's call now (pending.ts asks): the Mac's hold line or its card's words, else null. */
  holdWords(sessionId: string): string | null {
    return this.threads.get(sessionId)?.heldWords ?? null
  }

  private async dispatch(
    t: ThreadBridge,
    ctx: BridgedCallContext,
    tool: ComputerToolName,
    args: Record<string, unknown>,
    startedAt: number,
    /** his press on an act a Mac held: it goes to that Mac, whatever Mac the thread uses now */
    his?: { pressed: NonNullable<ComputerToolContext['pressed']>; mac: HeldMac }
  ): Promise<ComputerToolOutcome> {
    const refuse = (line: string): ComputerToolOutcome => ({ ...refusal(line), ...(his ? { notSent: true as const } : {}) })
    const id = t.id
    // nothing goes to the Mac unread: a call left pending waits here for someone to read it
    const reader = ctx.reader
    if (reader && !reader.present() && ctx.signal) await reader.whenPresent(ctx.signal)
    // the same refusals again: a call can be given up, Stopped or paused while it waits behind another
    const late = his ? this.heldUnavailable(his.mac) : this.refusalFor(id, ctx.signal)
    if (late) return refuse(late)
    const stamps = { startedAt, dispatchedAt: this.clock.now(), sentAt: 0, repliedAt: 0 }
    const mac = his ? his.mac.id : this.deps.macPeerOf(id)!
    const meta = this.deps.sessions.get(id)
    const permission = ctx.permission?.() ?? meta?.permission ?? 'safe'
    // An act of a thread that carries a job is judged by the Mac's own read of the screen, whatever the model flagged
    // (docs/agents/work-outbox.md): what goes out waits for his press.
    // A Mac from before that would run it unjudged, so to such a Mac the thread sends reads and nothing else.
    const work = !!meta && fencedSession(meta)
    // A queued call may outlive the job's permission to use this Mac.
    if (work && this.deps.mayUseDesktop) {
      try {
        if (!await this.deps.mayUseDesktop(meta, mac)) return refuse('This job’s settings do not allow that Mac. He can turn it on there: Computer use on, in Project settings.')
      } catch (err) { return refuse(err instanceof Error ? err.message : 'Could not check this job’s Work settings.') }
      // (his press goes to the Mac that read the act, whatever the thread did since)
      const stopped = his ? null : this.refusalFor(id, ctx.signal)
      if (!his && (stopped || this.deps.macPeerOf(id) !== mac)) return refusal(stopped ?? 'The Mac changed. Try again.')
    }
    if (work && tool !== 'computer_observe' && !this.deps.calls.online(mac, MAC_COMPUTER_HOLD_OFFER)) return refuse(WORK_MAC_TOO_OLD)
    // What that Mac may not carry out waits in this host's Outbox, once it can say what it held.
    const keeps = work && canHold() && this.deps.calls.online(mac, MAC_COMPUTER_KEEPS_OFFER)
    // His one-time code is asked on the Mac's own card (remote/macComputer.ts askCode); a Mac without it is told nothing
    // it cannot do, and the thread asks him in words, as B8's refusal says.
    if (tool === 'computer_act' && args.code === true && !this.deps.calls.online(mac, MAC_COMPUTER_CODE_OFFER)) return refusal(CODE_LINES.bridged)
    if (dragsAway(args) && !this.deps.calls.online(mac, MAC_COMPUTER_DRAG_TO_OFFER)) return refusal(DRAG_TO_UNSERVED)
    const call = { tool, args, threadId: id, permission } as ComputerToolCall
    const now = this.clock.now()
    t.macPeer = mac
    t.row = {
      ...(t.row ?? { threadId: id, since: now, lastCallAt: now, apps: [], tier: null, running: null }),
      macPeer: mac,
      macName: this.deps.macName(mac),
      running: { tool, words: computerActivity(tool, args)?.text ?? 'Using the computer', startedAt: now }
    }
    this.touched()

    const inflight: Inflight = { callId: null, macPeer: mac, giveUp: null, closed: false, released: false, runningIn: null }
    t.inflight = inflight
    let given = false
    const onAbort = (): void => {
      given = true
      if (!inflight.callId) return
      if (isSoftCancel(ctx.signal?.reason)) return this.softCancel(t, inflight)
      this.deps.calls.cancel(inflight.callId, abortedLine(ctx.signal) ?? hostErrorLine('cancelled'))
      this.tell(mac, id, 'mac.cancel', { callIds: [inflight.callId], reason: 'stopped' })
    }
    ctx.signal?.addEventListener('abort', onAbort, { once: true })
    let offReader: (() => void) | null = null
    if (reader) {
      reader.releaseBy(() => this.release(t, inflight))
      offReader = reader.onChange((present) => {
        if (present && inflight.released) void this.restore(t, inflight)
      })
    }
    // the thread's workspace by this host's word: the Mac asks its own Away switch of that workspace
    const space = this.deps.spaceOf?.(id)
    try {
      const raw = await this.deps.pause.guard({ sessionId: id, macPeer: mac, method: 'mac.computer', waitMs: 0, whilePaused: 'refuse', ...(his ? { pressed: true } : {}) }, (callId) => {
        inflight.callId = callId
        if (given) return Promise.reject(new Error(abortedLine(ctx.signal) ?? hostErrorLine('cancelled')))
        stamps.sentAt = this.clock.now()
        return this.deps.calls.call<unknown>(
          mac,
          'mac.computer',
          { thread: { id, title: meta?.title ?? '', permission, ...(space ? { space } : {}) }, args: { call, turn: `${this.boot}:${t.turn}`, rootId: this.deps.pause.rootOf(id), features: [...BOX_READS], ...(work || his ? { hold: holdOf(id, keeps, his) } : {}) } } as never,
          bridgedDeadlineMs(call),
          { callId, onProgress: (frame) => this.progress(t, inflight, frame.chunk) }
        )
      })
      stamps.repliedAt = this.clock.now()
      return await this.answer(t, meta, call, raw, inflight, stamps)
    } catch (err) {
      const out = this.failure(t, call, err)
      return his && refusedThere(err) ? { ...out, notSent: true } : out
    } finally {
      ctx.signal?.removeEventListener('abort', onAbort)
      offReader?.()
      if (inflight.giveUp !== null) this.clock.clearTimeout(inflight.giveUp)
      if (t.inflight === inflight) t.inflight = null
      this.hold(t, null)
      this.heldNow(t, null)
      if (t.row) {
        t.row = { ...t.row, running: null, lastCallAt: this.clock.now() }
        delete t.row.asking
        this.touched()
      }
    }
  }

  /**
   * May the call's last reader leave? Only on the Mac's word: `{ held: true }`
   * means it set the call's reading flag while the call waits at a hold, so no
   * gate passes unread from now. `{ held: false }` (a request is out there), no
   * answer within READER_ACK_MS, or a Mac on an older build keep the reader.
   */
  private async release(t: ThreadBridge, inflight: Inflight): Promise<boolean> {
    const mac = inflight.macPeer
    const callId = inflight.callId
    if (!callId || inflight.closed || this.readerless.has(mac) || inflight.runningIn === t.holdEpoch) return false
    if (inflight.released) return true
    try {
      const res = await this.deps.calls.call<MacComputerReaderResult>(mac, 'mac.computerReader', this.readerParams(t, callId, false), READER_ACK_MS)
      if (res?.held === true) {
        inflight.released = true
        return true
      }
      inflight.runningIn = t.holdEpoch
      return false
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (err instanceof PeerOfflineError) return false
      if (message.startsWith('the Mac did not answer')) {
        // the Mac may have set the flag and answered late: it reads again at once
        inflight.released = true
        void this.restore(t, inflight)
        return false
      }
      // only a Mac that does not know the call is an older build; any other failure leaves it as it was
      if (!macLacksReader(message)) {
        this.log(`thread=${t.id}: mac.computerReader to ${mac} failed (${message}); the reader stays`)
        return false
      }
      this.readerless.add(mac)
      this.log(`${mac}: mac.computerReader refused (${message}); a held call there waits as it did`)
      return false
    }
  }

  /** A reader is back: the Mac reads the call again; a call that cannot be told so is cancelled rather than left gated with nobody to free it. */
  private async restore(t: ThreadBridge, inflight: Inflight): Promise<void> {
    const callId = inflight.callId
    if (!callId || !inflight.released) return
    inflight.released = false
    try {
      await this.deps.calls.call(inflight.macPeer, 'mac.computerReader', this.readerParams(t, callId, true), READER_ACK_MS)
    } catch (err) {
      this.log(`thread=${t.id}: mac.computerReader true failed (${err instanceof Error ? err.message : String(err)}); the call is cancelled`)
      this.softCancel(t, inflight)
    }
  }

  private readerParams(t: ThreadBridge, callId: string, reading: boolean): never {
    return { thread: { id: t.id, title: this.deps.sessions.get(t.id)?.title ?? '' }, args: { callIds: [callId], reading } } as never
  }

  /** A cancel the held-call rules asked for: the Mac stops the call and answers with the steps that ran; one that never does is given up. */
  private softCancel(t: ThreadBridge, inflight: Inflight): void {
    const callId = inflight.callId
    if (!callId || inflight.giveUp !== null) return
    this.tell(inflight.macPeer, t.id, 'mac.cancel', { callIds: [callId], reason: 'stopped' })
    inflight.giveUp = this.clock.setTimeout(() => this.deps.calls.cancel(callId, MAC_SILENT_CANCEL), STOP_REPLY_MS)
  }

  /** The Mac's answer as the outcome; one for a call Stop or the thread's end closed still answers, but moves neither the row nor the ledger. */
  private async answer(
    t: ThreadBridge,
    meta: SessionMeta | null | undefined,
    call: ComputerToolCall,
    raw: unknown,
    inflight: Inflight,
    stamps: Omit<BridgeStamps, 'answeredAt' | 'timing'>
  ): Promise<ComputerToolOutcome> {
    const parsed = ComputerPeerAnswerSchema.safeParse(raw)
    if (!parsed.success) return refusal(hostErrorLine('service_unavailable', COMPUTER_BAD_ANSWER))
    const a: ComputerPeerAnswer = parsed.data
    const shots: LandedShot[] = []
    if (a.images.length && meta) {
      const dir = this.deps.landing(meta)
      t.nextShot ??= await nextShotNumber(dir)
      for (const image of a.images) {
        const { n, ...landed } = await landShotBytes(image, dir, t.nextShot)
        t.nextShot = n + 1
        shots.push(landed)
      }
    }
    // read after the pictures landed: a Stop or the thread's end may have come while they were written
    const closed = inflight.closed
    if (a.row && !closed) this.mirror(t, a.row)
    if (a.away) this.awayNotice(t.id, call, 'allowed')
    const mac = t.macPeer
    if (mac && !closed && !t.ledgered && this.deps.resources) {
      this.deps.resources.recordComputer(t.id, mac, a.row?.apps[0]?.name ?? ('app' in call.args ? String(call.args.app ?? '') : ''))
      t.ledgered = true
    }
    this.timed(t.id, call.tool, { ...stamps, answeredAt: this.clock.now(), timing: a.timing })
    // (his press can bring one too: what it ran, then the question it opened that asks for something else)
    if (a.held) {
      // A Mac with an older Docket keeps what no press could ever run: no item is made of it here.
      const never = nearFails(a.held.targets) ?? (keptShort({ ...a.held, tool: call.tool, args: a.held.args ?? call.args }) ? 'old' : null)
      if (never && a.held.args) return { ...leftOpen('button', 'could not be told from what stands beside it'), steps: a.steps, shots, isError: a.isError }
      if (never) return refusal(unkeptWords(never))
      const kept = await this.held(t, meta, a.held.args ? ({ ...call, tool: 'computer_act', args: a.held.args } as ComputerToolCall) : call, a.held, inflight.macPeer)
      return a.steps.length ? { ...kept, steps: a.steps, shots, isError: a.isError } : kept
    }
    return { steps: a.steps, shots, body: a.body, isError: a.isError, ...(a.stale ? { stale: true as const } : {}), ...(a.left ? { left: a.left } : {}) }
  }

  /**
   * An act the Mac read as outward and did not run: written in this host's Outbox with the window's picture, as an act
   * of the thread's own computer is, and carried out on his press by the same call, on that Mac (`press`).
   */
  private async held(t: ThreadBridge, meta: SessionMeta | null | undefined, call: ComputerToolCall, act: MacHeldAct, macPeer: string): Promise<ComputerToolOutcome> {
    const name = this.deps.macName(macPeer)
    const mac: HeldMac = { id: macPeer, name, boot: act.boot, ...(act.windowId !== undefined ? { windowId: act.windowId } : {}) }
    let picture: LandedShot | null = null
    if (act.picture && meta) {
      try {
        const dir = this.deps.landing(meta)
        t.nextShot ??= await nextShotNumber(dir)
        const { n, ...landed } = await landShotBytes(act.picture, dir, t.nextShot)
        t.nextShot = n + 1
        picture = landed
      } catch (err) {
        this.log(`thread=${t.id}: a held act's picture was not kept: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    // the title the window bore as it was read: a `#id` or a part of a title says nothing once that Mac starts again
    const args = act.window && call.tool !== 'computer_apps' ? { ...call.args, window: act.window } : { ...call.args }
    try {
      const line = holdForPress({
        threadId: t.id,
        tool: call.tool,
        args,
        app: act.app,
        window: act.window,
        why: act.why,
        label: act.label,
        title: `${act.title} on ${name}`,
        read: act.read as HeldComputerCall['read'],
        mark: act.mark,
        targets: act.targets,
        picture: picture ? { path: picture.path, mimeType: picture.mimeType, width: picture.width, height: picture.height } : null,
        via: 'mac',
        mac,
        carryOut: () => this.press(t.id, call.tool, args, { mark: act.mark, targets: act.targets, ...(act.read ? { confirm: act.read.label } : {}) }, mac)
      })
      if (line !== null) return { steps: [], shots: [], body: line, isError: false }
    } catch (err) {
      this.log(`thread=${t.id}: an act held on ${name} could not be kept: ${err instanceof Error ? err.message : String(err)}`)
    }
    return refusal(HELD_UNAVAILABLE)
  }

  /** The call's legs: a trace line when asked, and a stalls.log line when the bridge's own part passed COMPUTER_SPAN_MS. */
  private timed(id: string, tool: string, stamps: BridgeStamps): void {
    const legs = bridgeLegs(stamps)
    const over = bridgeOverhead(legs)
    const slow = over !== null && over > COMPUTER_SPAN_MS
    if (!this.deps.trace && !slow) return
    const m = stamps.timing
    const line = timingLine(legs, {
      tool,
      checks: m?.checksMs,
      guard: m?.guardMs,
      service: m?.serviceMs,
      waited: m?.waitedMs,
      shots: m?.shotsMs,
      shotChars: m?.shotChars,
      lag: Math.round(this.deps.lag?.() ?? currentLag().meanMs)
    })
    if (this.deps.trace) this.log(`thread=${id} ${line}`)
    if (slow) (this.deps.span ?? recordComputerSpan)(`computer-bridge thread=${id} ${line}`)
  }

  private failure(t: ThreadBridge, call: ComputerToolCall, err: unknown): ComputerToolOutcome {
    const message = err instanceof Error ? err.message : String(err)
    // a money act Away denied on the Mac; a Mac on the older build refused every asking call with its own words
    if (message === MAC_AWAY_REFUSAL || message === MAC_AWAY_REFUSAL_LEGACY) {
      this.awayNotice(t.id, call, 'approval')
      return refusal(message === MAC_AWAY_REFUSAL ? hostErrorLine('away') : message)
    }
    // a Work thread's text into a password field, which Away denied on the Mac
    if (message === AWAY_PASSWORD) {
      this.awayNotice(t.id, call, 'approval')
      return refusal(message)
    }
    if (err instanceof PeerOfflineError) return refusal(COMPUTER_MAC_WENT_OFFLINE)
    if (message === CANCELLED_PAUSED || message === CANCELLED_STOPPED) return refusal(message)
    return refusal(message)
  }

  private awayNotice(id: string, call: ComputerToolCall, kind: 'allowed' | 'approval'): void {
    const args = call.args as Parameters<typeof computerApprovalTitle>[1] & { app?: string; window?: string }
    const titleCtx = { appName: args.app ?? 'an app', window: args.window ?? null, element: () => null }
    const title = computerApprovalTitle(call.tool, args, titleCtx)
    this.deps.awayNoticed?.(id, kind, approvalLine('computer', computerApprovalInput(call.tool, args, titleCtx), title))
  }

  /** A row from the Mac for the call in flight; one for a call that answered, was Stopped or ended is dropped, so it cannot set a hold again. */
  private progress(t: ThreadBridge, inflight: Inflight, chunk: string): void {
    if (inflight.closed || t.inflight !== inflight) return
    let json: unknown
    try {
      json = JSON.parse(chunk)
    } catch {
      return
    }
    const parsed = ComputerPeerProgressSchema.safeParse(json)
    if (parsed.success) this.mirror(t, parsed.data.row)
  }

  /** The Mac's row as this thread's: re-keyed, the Mac named, the card's words while one waits. */
  private mirror(t: ThreadBridge, row: ComputerSessionRow): void {
    const mac = t.macPeer
    if (!mac) return
    const macName = this.deps.macName(mac)
    const next: ComputerSessionRow = { ...row, threadId: t.id, macPeer: mac, macName }
    if (next.asking) next.running = { tool: next.running?.tool ?? 'computer_act', words: askingWords(macName), startedAt: next.running?.startedAt ?? this.clock.now() }
    t.row = next
    this.touched()
    this.hold(t, next.running?.held && !next.asking ? next.running.words : null)
    // a card is what holds the call for the model's answer (pending.ts), but not a hold the status line says
    this.heldNow(t, next.asking || next.running?.held ? (next.running?.words ?? null) : null)
  }

  private heldNow(t: ThreadBridge, words: string | null): void {
    if (words !== null && t.heldWords === null) t.holdEpoch++
    t.heldWords = words
  }

  /** The thread's status says the Mac's hold line while the call waits there; told once per change. */
  private hold(t: ThreadBridge, line: string | null): void {
    if (t.holdLine === line) return
    t.holdLine = line
    this.deps.held?.(t.id, line)
  }

  // ── rows ───────────────────────────────────────────────────────────

  rows(): ComputerSessionRow[] {
    return [...this.threads.values()].flatMap((t) => (t.row ? [t.row] : []))
  }

  onRows(fn: (rows: ComputerSessionRow[]) => void): () => void {
    this.rowListeners.add(fn)
    return () => this.rowListeners.delete(fn)
  }

  private touched(): void {
    if (this.rowTimer !== null) return
    const wait = Math.max(0, this.lastPush + COMPUTER_ROW_MS - this.clock.now())
    this.rowTimer = this.clock.setTimeout(() => {
      this.rowTimer = null
      this.lastPush = this.clock.now()
      const rows = this.rows()
      for (const fn of this.rowListeners) fn(rows)
    }, wait)
  }

  // ── turns, Stop, the thread's end ──────────────────────────────────

  /** Stop on the Activity row: computer use ends for the thread's turn, here and on the Mac. */
  async stop(sessionId: string): Promise<boolean> {
    const t = this.threads.get(sessionId)
    if (!t) return false
    const wasLive = t.row !== null
    t.stopped = true
    for (const q of [...t.queued]) q.settle(refusal(hostErrorLine('stopped')))
    const mac = t.macPeer
    if (mac) {
      this.endOnMac(mac, t.id, 'stopped')
      // the Mac closes the session on a Stop: the ledger row goes, and the next session records one again
      if (t.ledgered) this.deps.resources?.computerEnded(t.id, mac, 'stopped by the person')
      t.ledgered = false
    }
    // the call in flight answers through its own reply (its steps so far, then stopped); one that never does is given up
    const inflight = t.inflight
    if (inflight) inflight.closed = true
    if (inflight)
      inflight.giveUp = this.clock.setTimeout(() => {
        if (inflight.callId) this.deps.calls.cancel(inflight.callId, hostErrorLine('stopped'))
      }, STOP_REPLY_MS)
    this.hold(t, null)
    this.endRow(t)
    return wasLive
  }

  /** The composer's Stop (session.interrupt): what waits in the thread's queue answers cancelled; MacPause cancels the call in flight. */
  cancel(sessionId: string): void {
    const t = this.threads.get(sessionId)
    if (!t) return
    for (const q of [...t.queued]) q.settle(refusal(CANCELLED_STOPPED))
  }

  /** registry.onMeta: a turn starts (Stop cleared) or settles (the Mac hears it, the row goes); an archive ends the thread. */
  onMeta(meta: SessionMeta): void {
    if (meta.archived) return this.threadsEnded([meta.id])
    const t = this.thread(meta.id)
    const prev = t.status
    t.status = meta.status
    if (prev === meta.status) return
    if ((meta.status === 'starting' || meta.status === 'running') && (prev === undefined || SETTLED.includes(prev))) {
      t.turn++
      t.stopped = false
      return
    }
    if (SETTLED.includes(meta.status) && t.row) {
      if (t.macPeer) this.endOnMac(t.macPeer, t.id, 'settled')
      this.endRow(t)
    }
  }

  /** Threads ended here (archived, deleted, moved away): their sessions end on the Mac and their ledger rows are stamped. */
  threadsEnded(ids: readonly string[]): void {
    for (const id of ids) {
      const t = this.threads.get(id)
      if (!t) continue
      this.threads.delete(id)
      if (t.inflight) t.inflight.closed = true
      this.hold(t, null)
      for (const q of [...t.queued]) q.settle(refusal(hostErrorLine('cancelled', 'the thread ended')))
      this.disarmIdle(t)
      if (t.macPeer) this.finish(t, t.macPeer, 'ended with the thread')
      if (t.row) {
        t.row = null
        this.touched()
      }
    }
  }

  /** The ledger's removal of a computer row: the session ends on its Mac. Rejects OfflineError while that Mac is offline. */
  async end(macPeer: string, thread: SessionMeta, sessionId: string): Promise<{ ended: boolean }> {
    if (!this.deps.calls.online(macPeer, MAC_BRIDGE_OFFER)) throw new OfflineError(macPeer)
    const res = await this.deps.calls.call<{ ended?: boolean }>(
      macPeer,
      'mac.computerEnd',
      { thread: { id: sessionId, title: thread.title ?? '' }, args: { reason: 'ended' } } as never,
      NOTICE_DEADLINE_MS
    )
    const t = this.threads.get(sessionId)
    if (t) {
      t.ledgered = false
      this.disarmIdle(t)
      this.endRow(t)
    }
    return { ended: res?.ended === true }
  }

  /** A Mac's link dropped: its rows end; calls out on it fail through PeerCalls.drop. */
  linkDown(envId: string): void {
    // it may come back on a newer build: it is asked again
    this.readerless.delete(envId)
    for (const t of this.threads.values())
      if (t.macPeer === envId) {
        this.hold(t, null)
        this.endRow(t)
      }
  }

  close(): void {
    for (const t of this.threads.values()) {
      this.disarmIdle(t)
      if (t.inflight) t.inflight.closed = true
      this.hold(t, null)
      for (const q of [...t.queued]) q.settle(refusal(hostErrorLine('cancelled', 'the thread ended')))
    }
    if (this.rowTimer !== null) this.clock.clearTimeout(this.rowTimer)
    this.threads.clear()
    this.rowListeners.clear()
  }

  // ── inside ─────────────────────────────────────────────────────────

  private thread(id: string): ThreadBridge {
    let t = this.threads.get(id)
    if (!t) {
      t = {
        id,
        turn: 1,
        status: undefined,
        stopped: false,
        queue: Promise.resolve(),
        queued: new Set(),
        inflight: null,
        row: null,
        macPeer: null,
        ledgered: false,
        idleTimer: null,
        nextShot: null,
        holdLine: null,
        heldWords: null,
        holdEpoch: 0
      }
      this.threads.set(id, t)
    }
    return t
  }

  private endRow(t: ThreadBridge): void {
    if (!t.row) return
    t.row = null
    this.touched()
  }

  /** The session ends on the Mac and its ledger row is stamped with why. */
  private finish(t: ThreadBridge, mac: string, note: string): void {
    this.endOnMac(mac, t.id, 'ended')
    if (t.ledgered) this.deps.resources?.computerEnded(t.id, mac, note)
    t.ledgered = false
  }

  /** Ten minutes with no call out or queued: the Mac session closes. */
  private armIdle(t: ThreadBridge): void {
    if (t.inflight || t.queued.size || !t.macPeer) return
    this.disarmIdle(t)
    t.idleTimer = this.clock.setTimeout(() => {
      t.idleTimer = null
      if (t.inflight || t.queued.size || !t.macPeer || this.threads.get(t.id) !== t) return
      this.log(`thread=${t.id}: computer session closed after 10 idle minutes`)
      this.finish(t, t.macPeer, 'closed after 10 idle minutes')
      this.endRow(t)
    }, COMPUTER_BRIDGE_IDLE_CLOSE_MS)
  }

  private disarmIdle(t: ThreadBridge): void {
    if (t.idleTimer === null) return
    this.clock.clearTimeout(t.idleTimer)
    t.idleTimer = null
  }

  private endOnMac(mac: string, sessionId: string, reason: MacComputerEndArgs['reason']): void {
    this.tell(mac, sessionId, 'mac.computerEnd', { reason })
  }

  /** One notice to the Mac, fire and forget: an offline Mac or a refusal changes nothing here. */
  private tell(mac: string, sessionId: string, method: 'mac.computerEnd' | 'mac.cancel', args: unknown): void {
    if (!this.deps.calls.online(mac, MAC_BRIDGE_OFFER)) return
    const title = this.deps.sessions.get(sessionId)?.title ?? ''
    this.deps.calls
      .call(mac, method, { thread: { id: sessionId, title }, args } as never, NOTICE_DEADLINE_MS)
      .catch((err: unknown) => this.log(`thread=${sessionId}: ${method} to ${mac} failed (${err instanceof Error ? err.message : String(err)})`))
  }
}

/**
 * The box's bridge, for the tools (computer/mcp.ts) and the RPCs
 * (computer/rpc.ts), and the per-thread tokens of purpose `computer` its
 * codex and Muse bridges carry; index.ts sets both.
 */
export const computerBridgeHooks: { current: ComputerBridge | null; tokens: MacThreadTokens | null } = { current: null, tokens: null }
