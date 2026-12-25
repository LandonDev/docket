import { releaseCovers } from '@shared/needEnds'
import type { BatchStepSpec } from '@shared/contract-batch'
import { CODE_CARD_TOOL } from '@shared/computer/codeCard'
import type { EventRow, Failure, SessionMeta } from '@shared/events'
import type { TurnBy } from '../quietWakes'
import { approvalLine } from '@shared/approvalLine'
import type { NoticeWork } from '@shared/work/tell'

/**
 * Thread state → one notice per transition, for the hub, per-key webhooks
 * and anything in-process that wants to know (the renderer later):
 *
 *   needs_you  a permission or question prompt appeared (the thread waits)
 *   finished   a turn ended idle with nothing pending; a plan completed; a
 *              master's batch ended
 *   failed     an error row ended the turn, an account needs sign-in, the
 *              harness is gone (`stopped`), or a batch step failed
 *   stuck      a working thread wrote no row for `stuckMinutes`
 *
 * Every signal (a meta push, a persisted row) marks the thread and arms a
 * short timer; at the flush the LIVE meta decides what the thread is in,
 * and a notice goes out only when (event, state key) differs from the
 * last one sent for that thread. A prompt that is answered inside the
 * window, or a turn that settles and restarts, produces nothing twice.
 * Roots only: a subagent's rows count as activity of its root, and its
 * prompts are reported on the root.
 *
 * One voice: the title names the thread, the body says what happened in
 * the fewest words, a status word or a verb first, a colon before its
 * detail, commas between further facts. "Run bun test?", "Tabs or
 * spaces?", "Needs you", "Done in 12m, 2 tasks left", "Ready to build",
 * "Batch done: 3 landed, gate passed", "Failed: <the host's verdict>",
 * "Stopped unexpectedly", "No output for 12m".
 */

export type NoticeEvent = 'needs_you' | 'finished' | 'failed' | 'stuck'
/** What a notice is about: the phone's category (Approve and Deny on an approval) and the body's shape. */
export type NoticeKind = 'approval' | 'question' | 'plan' | 'waiting' | 'finished' | 'failed' | 'stuck' | 'batch' | 'stopped'

export interface Notice {
  event: NoticeEvent
  kind: NoticeKind
  /** The thread the notice is of; absent only on a Work notice (`work`). */
  threadId?: string
  title: string
  /** The project or workspace the thread is in, when known. */
  subtitle?: string
  body: string
  url?: string
  ts: number
  /** The root's row to land on: the prompt, the error, else the last row seen. */
  seq: number
  /** The approval a phone may decide from the notification (kind `approval`). */
  requestId?: string
  /** A computer step held for the session tier: the phone's category is `tc.run-skip`, Run now and Skip. */
  choices?: 'run-skip'
  /** This host's name: the phone adds it to the subtitle when several hosts are paired. */
  hostName?: string
  /** A desktop window shows this thread to its person right now: the person-facing sinks (hub, APNs, relay) skip it. */
  onScreen?: true
  /**
   * The notice is for an act held for the owner's press (the Outbox,
   * docs/agents/work-outbox.md): which item. It reads "Held", then the act
   * in his words. Never an approval: it carries no `requestId`, so no
   * client offers Send from a lock screen; it opens the item.
   */
  held?: { at: 'host'; id: string } | { at: 'lifeos'; table: 'outbox' | 'calendarOps'; id: string }
  /** A master's needs-you item (batch.ts `needs_you`): its id, so the phone's tap opens the board at that row (`tc.need`). */
  need?: string
  /** An agent's act on a server that waits (docs/agents/servers.md "An act that waits"): its wait, which the phone's Deny answers (`tc.server-ask`; Allow is on the card alone). */
  serverAsk?: string
  /**
   * A notice of Work's with no thread (docs/agents/work-digest.md): the
   * day's digest, or a tell that cannot wait. The Live Activity and the
   * webhooks skip it; the phone opens what it names.
   */
  work?: NoticeWork
}

/** A thread's notice as its sinks have always had it: the thread named. */
export type ThreadNotice = Notice & { threadId: string }
export const isThreadNotice = (n: Notice): n is ThreadNotice => typeof n.threadId === 'string' && !n.work

/**
 * Asked before a thread's notice goes out (work/digest/gate.ts): true keeps
 * it back, and the one who said so has taken it. It may answer later (a
 * promise): the notice then goes, or not, when it has. Absent, throwing or
 * rejecting, every notice goes as it always did.
 */
export type NoticeGate = (notice: ThreadNotice, session: SessionMeta) => boolean | Promise<boolean>

export type NoticeSink = (notice: Notice) => void | Promise<void>

/** What the notifier reads of the registry (SessionRegistry satisfies it). */
export interface NotifierRegistry {
  onMeta(listener: (meta: SessionMeta) => void): () => void
  onEvent(listener: (row: EventRow) => void): () => void
  list(opts?: { archived?: boolean }): SessionMeta[]
  get(id: string): SessionMeta | null
  rootSessionOf(id: string): string
  lastActivityAt(id: string): number
  /** Who started the thread's turn (quietWakes.ts); absent, every finish is told. */
  turnStartedBy?(id: string): TurnBy
  /** A master posted an update of its own (sessions.ts, the notes listener: a tool's post, never his edit of its notes);
   *  `summary`: the summary he asked for. */
  onMasterPost?(listener: (masterId: string, line: string, summary: boolean) => void): () => void
}

export interface NotifierOptions {
  batchSpecs?: (masterId: string) => readonly BatchStepSpec[]
  registry: NotifierRegistry
  /** Minutes a working thread may stay silent; read at every sweep so a setting change applies at once. */
  stuckMinutes: () => number
  /** The public origin for links; null leaves `url` out. */
  origin?: () => string | null
  /** The project's or workspace's name for a thread: the notification's subtitle. */
  place?: (meta: SessionMeta) => string | null
  /** This host's name, carried on every notice. */
  hostName?: () => string
  /** A desktop window shows this root to its person now (FocusSet.isNamed): the notice is stamped `onScreen`. */
  onScreen?: (rootId: string) => boolean
  /** The master's post leaving now is a summary he asked for on a phone a moment ago (statusSummary.ts
   *  `askedOnPhone`): it is before him there, so that one notice is stamped `onScreen` and phones are not told. */
  quietPost?: (masterId: string) => boolean
  /** A person is at a desktop window of this host now: a Work interrupt is shown there, and the phone is skipped. Absent or false: it is sent. */
  present?: () => boolean
  /** The thread runs here in a batch whose master another host holds (crossHostThreads.ts `ownerOf`): quiet as a batch thread is, though its master is not in this registry. */
  remoteBatch?: (meta: SessionMeta) => boolean
  now?: () => number
  /** Signals inside this window settle into one decision. */
  debounceMs?: number
  sweepMs?: number
  log?: (line: string) => void
}

export const STUCK_MINUTES_DEFAULT = 10
export const NOTIFY_DEBOUNCE_MS = 1_500
export const NOTIFY_SWEEP_MS = 30_000
/** A Work interrupt of one key is told once in this long, whichever host said it first. */
export const WORK_TOLD_MS = 3_600_000
const BODY_CHARS = 200

const WORKING = new Set<SessionMeta['status']>(['starting', 'running', 'watching'])

interface Pending {
  /** The session that asked: the root, or one of its subagents. */
  sessionId: string
  requestId: string
  /** `code`: a code card (computer/codeCard.ts), told as needing him with no Allow, since its answer is his code. */
  kind: 'permission' | 'question' | 'plan' | 'code'
  /** The body: the approval's question, or the first question asked. */
  face: string
  /** The root's row the prompt sits at (a subagent's prompt lands on the root's latest row). */
  seq: number
  /** The approval's buttons are Run now and Skip (a held computer step). */
  choices?: 'run-skip'
}

/** What a thread is in now, as one notice to send (`decide`). */
interface Decision {
  event: NoticeEvent
  kind: NoticeKind
  key: string
  body: string
  seq: number
  requestId?: string
  choices?: 'run-skip'
}

interface ThreadState {
  status: SessionMeta['status']
  /** The last notice sent and the state it described. */
  sent: { event: NoticeEvent; key: string } | null
  pending: Pending | null
  lastError: { message: string; stopped: boolean; seq: number; failure: Failure | null } | null
  /** A master's batch ended (kind `batch`) or a batch step failed (kind `gate`): told once the master is idle or watching. */
  lastBatch: { body: string; failed: boolean; seq: number; step?: string; failedAt?: number } | null
  lastRowAt: number
  lastRowSeq: number
  /** When the current stretch of work began, for "Done in 12m". */
  startedAt: number | null
  stuckSent: boolean
  /** The model sleeps by its own choice until then (the row's `busyWith.until`): no stuck while it holds. */
  sleepUntil?: number
  timer: ReturnType<typeof setTimeout> | null
  /** A master told its batch's end and the person has not written since: its idle is not a second Done. */
  batchTold: boolean
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
const firstLine = (text: string): string => oneLine(text.split(/\r?\n/).find((l) => l.trim()) ?? '')
/** At most two lines, each cleaned as one: a notice of Work's says a thing's title and its detail on a line each. */
const twoLines = (text: string): string =>
  text
    .split(/\r?\n/)
    .map(oneLine)
    .filter(Boolean)
    .slice(0, 2)
    .join('\n')
const cut = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`

// The approval's question (shared/approvalLine.ts): the notices and the away rows say it alike.
export { approvalLine }

/**
 * The body of a batch engine row on a master (batch.ts): "Batch done: 3
 * landed, gate passed in 4m 12s" from its `Batch done: <line>` notice, or
 * "Batch stopped: gate failed at vitest" from a failing gate or release
 * step (the row's message is `gateLine`; what follows its lead, a comma
 * now, the old " · " on a stored row, is kept, an `at …` place joined with
 * a space, anything else with a comma).
 * Null for any other notice row.
 */
export function batchBody(event: { kind: string; message: string; gate?: { step: string; ok: boolean } }): { body: string; failed: boolean } | null {
  if (event.kind === 'batch') {
    const m = /^Batch done(?::\s*(.*))?$/s.exec(firstLine(event.message))
    if (!m) return null
    const line = m[1] ? m[1].split(/\s·\s|,\s/).map((part) => part.trim()).filter(Boolean).join(', ') : ''
    return { body: cut(line ? `Batch done: ${line}` : 'Batch done', BODY_CHARS), failed: false }
  }
  if (event.kind === 'gate' && event.gate && !event.gate.ok) {
    const tail = firstLine(event.message).split(/\s·\s|,\s/).slice(1).map((part) => part.trim()).filter(Boolean).join(', ')
    const join = !tail ? '' : tail.startsWith('at ') ? ` ${tail}` : `, ${tail}`
    return { body: cut(`Batch stopped: ${event.gate.step} failed${join}`, BODY_CHARS), failed: true }
  }
  return null
}

/** "45s", "12m", "1h 05m": the desktop's duration at the coarseness a notification wants. */
export function briefDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return `${h}h ${String(m % 60).padStart(2, '0')}m`
}

export class Notifier {
  private readonly threads = new Map<string, ThreadState>()
  private readonly sinks = new Set<NoticeSink>()
  private readonly now: () => number
  private readonly debounceMs: number
  private readonly sweepMs: number
  private readonly log: (line: string) => void
  private unsubscribe: (() => void)[] = []
  private sweeper: ReturnType<typeof setInterval> | null = null
  private gate: NoticeGate | null = null
  /** The Work interrupts told through this host (its own, and the ones it carried for a host it relays), by key and clock. */
  private readonly workTold = new Map<string, number>()

  constructor(private readonly options: NotifierOptions) {
    this.now = options.now ?? Date.now
    this.debounceMs = options.debounceMs ?? NOTIFY_DEBOUNCE_MS
    this.sweepMs = options.sweepMs ?? NOTIFY_SWEEP_MS
    this.log = options.log ?? ((line) => console.log(`[notify] ${line}`))
  }

  onNotice(sink: NoticeSink): () => void {
    this.sinks.add(sink)
    return () => this.sinks.delete(sink)
  }

  /** Seed from the live threads without a notice, then follow the registry. */
  start(): void {
    const reg = this.options.registry
    for (const meta of reg.list({ archived: false })) {
      if (meta.parentId) continue
      this.stateOf(meta.id, meta.status)
    }
    this.unsubscribe = [
      reg.onMeta((meta) => this.onMeta(meta)),
      reg.onEvent((row) => this.onRow(row)),
      ...(reg.onMasterPost ? [reg.onMasterPost((masterId, line, summary) => this.masterPost(masterId, line, summary))] : [])
    ]
    this.sweeper = setInterval(() => this.sweep(), this.sweepMs)
    this.sweeper.unref?.()
  }

  stop(): void {
    for (const off of this.unsubscribe) off()
    this.unsubscribe = []
    if (this.sweeper) clearInterval(this.sweeper)
    this.sweeper = null
    for (const state of this.threads.values()) if (state.timer) clearTimeout(state.timer)
    this.threads.clear()
    this.pendingNeeds.clear()
  }

  private stateOf(id: string, status: SessionMeta['status']): ThreadState {
    let state = this.threads.get(id)
    if (!state) {
      state = {
        status,
        sent: null,
        pending: null,
        lastError: null,
        lastBatch: null,
        lastRowAt: this.options.registry.lastActivityAt(id) || this.now(),
        lastRowSeq: 0,
        startedAt: WORKING.has(status) ? (this.options.registry.get(id)?.busySince ?? null) : null,
        stuckSent: false,
        timer: null,
        batchTold: false
      }
      this.threads.set(id, state)
    }
    return state
  }

  private onMeta(meta: SessionMeta): void {
    if (meta.parentId) {
      // A subagent that waits (or stops waiting) on a prompt changes what its root is in.
      const rootId = this.options.registry.rootSessionOf(meta.id)
      if (this.threads.get(rootId)?.pending?.sessionId === meta.id) this.arm(rootId)
      return
    }
    if (meta.archived) {
      const state = this.threads.get(meta.id)
      if (state?.timer) clearTimeout(state.timer)
      this.threads.delete(meta.id)
      return
    }
    const state = this.stateOf(meta.id, meta.status)
    // A sleep starting or ending is the thread's own word: its silence counts from here.
    const until = meta.busyWith?.until
    if (until !== state.sleepUntil) {
      state.sleepUntil = until
      state.lastRowAt = this.now()
      state.stuckSent = false
    }
    if (state.status === meta.status) return
    const was = state.status
    state.status = meta.status
    if (WORKING.has(meta.status) && !WORKING.has(was)) {
      // A new stretch of work: silence counts from here, and the prompt is gone.
      state.lastRowAt = this.now()
      state.stuckSent = false
      state.pending = null
      // busySince survives steers and prompts; without it a resume keeps its start, a fresh run starts now.
      state.startedAt = meta.busySince ?? (was === 'waiting' || was === 'paused' ? state.startedAt : null) ?? this.now()
    }
    if (meta.status !== 'waiting' && !WORKING.has(meta.status)) state.pending = null
    this.arm(meta.id)
  }

  private onRow(row: EventRow): void {
    const reg = this.options.registry
    const rootId = reg.rootSessionOf(row.sessionId)
    const state = this.threads.get(rootId)
    if (!state) return
    const own = rootId === row.sessionId
    state.lastRowAt = this.now()
    state.lastRowSeq = Math.max(state.lastRowSeq, own ? row.seq : state.lastRowSeq + 1)
    state.stuckSent = false
    const { event } = row
    switch (event.type) {
      case 'user-text':
        if (own) state.batchTold = false
        return
      case 'approval-request': {
        const plan = event.toolName === 'ExitPlanMode' || event.toolName === 'exit_plan_mode'
        const code = event.toolName === CODE_CARD_TOOL
        state.pending = {
          sessionId: row.sessionId,
          requestId: event.requestId,
          kind: plan ? 'plan' : code ? 'code' : 'permission',
          face: plan ? '' : approvalLine(event.toolName, event.input, event.title),
          seq: own ? row.seq : state.lastRowSeq,
          ...(event.choices === 'run-skip' ? { choices: 'run-skip' as const } : {})
        }
        this.arm(rootId)
        return
      }
      case 'question-request':
        state.pending = {
          sessionId: row.sessionId,
          requestId: event.requestId,
          kind: 'question',
          face: oneLine(event.questions[0]?.question ?? ''),
          seq: own ? row.seq : state.lastRowSeq
        }
        this.arm(rootId)
        return
      case 'approval-resolved':
      case 'question-resolved':
        if (state.pending?.requestId === event.requestId) state.pending = null
        this.arm(rootId)
        return
      case 'error':
        if (!own) return
        state.lastError = { message: event.message, stopped: event.stopped === true, seq: row.seq, failure: event.failure ?? null }
        // A sign-in that lapsed stops the thread without a status change: failed now.
        if (/needs sign-in/.test(event.message)) this.arm(rootId)
        return
      case 'notice': {
        // The batch engine's rows on a master (batch.ts): its end, or a gate or release step that failed.
        if (!own) return
        const last = state.lastBatch
        if (event.gate?.ok && last?.failed) {
          if (last.step === event.gate.step) state.lastBatch = null
          else if (event.gate.step === 'release' && event.gate.at > (last.failedAt ?? 0)) {
            const specs = this.options.batchSpecs?.(rootId) ?? []
            const failed = specs.find(s => s.kind === last.step)
            const release = specs.find(s => s.kind === 'release')
            if (failed && release && releaseCovers(specs, failed.id, release.id)) state.lastBatch = null
          }
        }
        const batch = batchBody(event)
        if (!batch) return
        state.lastBatch = { ...batch, seq: row.seq, step: event.gate?.step, failedAt: event.gate?.at }
        this.arm(rootId)
        return
      }
      default:
        return
    }
  }

  private arm(id: string): void {
    const state = this.threads.get(id)
    if (!state) return
    if (state.timer) clearTimeout(state.timer)
    state.timer = setTimeout(() => {
      state.timer = null
      this.flush(id)
    }, this.debounceMs)
    state.timer.unref?.()
  }

  /** What the thread is in now, as one (event, key) — or nothing notable. */
  private decide(
    id: string,
    state: ThreadState
  ): Decision | null {
    const meta = this.options.registry.get(id)
    if (!meta || meta.archived) return null
    state.status = meta.status
    // Created, not yet booted: nothing has happened to tell.
    if (meta.status === 'queued') return null
    const signIn =
      state.lastError && !state.lastError.stopped && /needs sign-in/.test(state.lastError.message)
        ? state.lastError
        : null
    const p = state.pending
    const childWaiting =
      p !== null &&
      p.sessionId !== id &&
      this.options.registry.get(p.sessionId)?.status === 'waiting'
    if (meta.status === 'waiting' || childWaiting) {
      if (!p)
        return {
          event: 'needs_you',
          kind: 'waiting',
          key: `waiting:${state.lastRowSeq}`,
          body: 'Needs you',
          seq: state.lastRowSeq
        }
      const body = p.kind === 'plan' ? 'Plan ready to approve' : p.face || 'Needs you'
      return {
        event: 'needs_you',
        kind: p.kind === 'permission' ? 'approval' : p.kind === 'code' ? 'waiting' : p.kind,
        key: `prompt:${p.requestId}`,
        body: cut(body, BODY_CHARS),
        seq: p.seq,
        ...(p.kind === 'permission' ? { requestId: p.requestId, ...(p.choices ? { choices: p.choices } : {}) } : {})
      }
    }
    if (meta.status === 'error') {
      // The host's verdict when it gave one (failureKind.ts), else the error's first line.
      const e = state.lastError
      const line = e && !e.stopped ? e.failure?.summary || firstLine(e.message) : ''
      return {
        event: 'failed',
        kind: 'failed',
        key: `error:${e?.seq ?? state.lastRowSeq}`,
        body: cut(line ? `Failed: ${line}` : 'Failed', BODY_CHARS),
        seq: e?.seq ?? state.lastRowSeq
      }
    }
    if (meta.status === 'stopped') {
      // The liveness sweep found no harness behind a running row (sessions.ts).
      return { event: 'failed', kind: 'stopped', key: `stopped:${state.lastRowSeq}`, body: 'Stopped unexpectedly', seq: state.lastRowSeq }
    }
    if (signIn && WORKING.has(meta.status)) {
      return {
        event: 'failed',
        kind: 'failed',
        key: `error:${signIn.seq}`,
        body: cut(`Failed: ${firstLine(signIn.message)}`, BODY_CHARS),
        seq: signIn.seq
      }
    }
    // A master's batch ended, or a step of it failed: said once the master is between turns.
    if (state.lastBatch && meta.isMaster === true && (meta.status === 'idle' || meta.status === 'watching')) {
      const b = state.lastBatch
      return { event: b.failed ? 'failed' : 'finished', kind: 'batch', key: `batch:${b.seq}`, body: b.body, seq: b.seq }
    }
    if (WORKING.has(meta.status)) return null
    if (meta.status === 'idle' || meta.status === 'done') {
      // A stop by the user is not a finish, and a thread that never worked since we looked has nothing to report.
      if (state.lastError?.stopped && state.lastError.seq >= state.lastRowSeq - 2) return null
      if (state.sent === null && state.lastRowSeq === 0) return null
      // A batch thread's finish is the master's to tell, in its one batch notice.
      if (this.inLiveBatch(meta)) return null
      // A master's idle right after its batch notice would say Done twice.
      if (meta.isMaster === true && state.batchTold) return null
      // A master's own turn is told only when he started it: one the app woke (a report, a wake-up) is no news.
      if (meta.isMaster === true && this.options.registry.turnStartedBy && this.options.registry.turnStartedBy(meta.id) !== 'person') return null
      // A plan the planner marked complete (planFlow.ts): only a plan that
      // waits for the person says so; a started build will say Done itself.
      if (meta.threadType === 'planning' && meta.planCompletedAt) {
        if (meta.implementationId) return null
        return { event: 'finished', kind: 'plan', key: `plan:${meta.planCompletedAt}`, body: 'Ready to build', seq: state.lastRowSeq }
      }
      return { event: 'finished', kind: 'finished', key: `finished:${state.lastRowSeq}`, body: this.finishedBody(meta, state), seq: state.lastRowSeq }
    }
    return null
  }

  /** The thread is a child of a master that is live: pinned, here and unarchived, or held by the host that started the thread. */
  private inLiveBatch(meta: SessionMeta): boolean {
    if (!meta.masterId) return false
    const master = this.options.registry.get(meta.masterId)
    if (master === null) return this.options.remoteBatch?.(meta) === true
    return !master.archived && master.isMaster === true
  }

  /** "Done in 12m", and "Done in 12m, 2 tasks left" when the thread's list is not finished. */
  private finishedBody(meta: SessionMeta, state: ThreadState): string {
    const ms = state.startedAt === null ? 0 : this.now() - state.startedAt
    const done = ms >= 1000 ? `Done in ${briefDuration(ms)}` : 'Done'
    const left = meta.tasks && meta.tasks.total > 0 ? meta.tasks.total - meta.tasks.done : 0
    return left > 0 ? `${done}, ${left} ${left === 1 ? 'task' : 'tasks'} left` : done
  }

  private flush(id: string): void {
    const state = this.threads.get(id)
    if (!state) return
    const decision = this.decide(id, state)
    if (!decision) return
    if (state.sent && state.sent.event === decision.event && state.sent.key === decision.key) return
    if (decision.event === 'stuck') state.stuckSent = true
    if (decision.kind === 'batch') {
      state.lastBatch = null
      state.batchTold = true
    }
    state.sent = { event: decision.event, key: decision.key }
    this.emit(id, decision.event, decision.kind, decision.body, decision.seq, decision)
  }

  /**
   * A master posted an update of its own (docs/master-threads.md "The master is the gatekeeper"). A master posts at
   * nearly every reply, so a plain post tells no one: its row and the board say it. The summary he asked for is his
   * answer, one notice in its words. A thread's status never comes here, nor a sub-master's, nor his own edit of the
   * master's notes.
   */
  masterPost(threadId: string, line: string, summary: boolean): void {
    if (!summary) return
    const body = cut(oneLine(line), BODY_CHARS)
    const meta = this.options.registry.get(threadId)
    if (!body || !meta?.isMaster || meta.parentId || meta.archived || (meta.masterId && meta.masterId !== meta.id)) return
    this.emit(threadId, 'finished', 'batch', body, this.threads.get(threadId)?.lastRowSeq ?? 0, {}, undefined, undefined, this.options.quietPost?.(threadId))
  }

  /** A notice can still be withdrawn while the digest decides. Once
   * handed to a sink it is beyond the notifier's reach. */
  private readonly pendingNeeds = new Set<Notice>()
  clearNeed(threadId: string, need: string): void {
    for (const notice of this.pendingNeeds) {
      if (notice.threadId === threadId && notice.need === need) this.pendingNeeds.delete(notice)
    }
  }

  /** A master raised a thing only he can do (batch.ts needs_you): one notice, whatever the thread is doing. */
  needsYou(threadId: string, title: string, need?: string, serverAsk?: string): void {
    this.emit(threadId, 'needs_you', 'waiting', cut(title, BODY_CHARS), this.threads.get(threadId)?.lastRowSeq ?? 0, serverAsk ? { serverAsk } : {}, undefined, need)
  }

  /** Working threads silent past the limit (and nothing told us since) get one `stuck`. */
  sweep(): void {
    const limit = Math.max(1, this.options.stuckMinutes()) * 60_000
    const now = this.now()
    for (const [id, state] of this.threads) {
      if (!WORKING.has(state.status) || state.stuckSent || state.timer || state.sleepUntil !== undefined) continue
      if (now - state.lastRowAt < limit) continue
      const meta = this.options.registry.get(id)
      if (!meta || meta.archived || !WORKING.has(meta.status)) continue
      // A batch thread gone quiet is its master's to judge and tell (it reads who has been silent at its next wake).
      if (this.inLiveBatch(meta)) continue
      const key = `stuck:${state.lastRowSeq}`
      if (state.sent?.event === 'stuck' && state.sent.key === key) continue
      state.stuckSent = true
      state.sent = { event: 'stuck', key }
      this.emit(
        id,
        'stuck',
        'stuck',
        `No output for ${briefDuration(now - state.lastRowAt)}`,
        state.lastRowSeq
      )
    }
  }

  /**
   * An act of a thread was held for the owner's press. One notice per held
   * item, said in his words ("Held: Send to Dana Lee: Re: budget"), on the
   * thread's root. It waits on him as a prompt does, so it goes out as
   * `needs_you`; its kind is `waiting`, which no client turns into Allow and
   * Deny buttons. Away changes nothing here: a held act is told whether or
   * not he is at the computer, since only he can press.
   */
  held(sessionId: string, body: string, ref: NonNullable<Notice['held']>): void {
    const reg = this.options.registry
    if (!reg.get(sessionId)) return
    const root = reg.rootSessionOf(sessionId)
    const seq = this.threads.get(root)?.lastRowSeq ?? 0
    this.emit(root, 'needs_you', 'waiting', cut(oneLine(body), BODY_CHARS), seq, {}, ref)
  }

  /** Work's gate for threads that started on their own; null takes it away. */
  setGate(gate: NoticeGate | null): void {
    this.gate = gate
  }

  /**
   * Whether a Work interrupt of this key and clock was told in the last
   * hour, by this host or by one whose notices it carries; a first ask
   * records it. One thing told on two hosts under one key reaches the phone
   * once. A digest is never held back here.
   */
  toldWork(work: NoticeWork): boolean {
    if (!('tell' in work)) return false
    const now = this.now()
    for (const [key, at] of this.workTold) if (now - at > WORK_TOLD_MS) this.workTold.delete(key)
    const key = `${work.tell}\u0000${work.by ?? ''}`
    if (this.workTold.has(key)) return true
    this.workTold.set(key, now)
    return false
  }

  /**
   * A notice of Work's with no thread: the day's digest, or a tell that
   * cannot wait. No new event: an interrupt goes out as `needs_you` (time
   * sensitive, sound) with kind `waiting`, which no client turns into
   * buttons; the digest as `finished` (a banner, no sound). An interrupt is
   * stamped `onScreen` while a person is at a desktop window of this host,
   * which shows it: the phone is skipped. The digest always goes to both.
   */
  work(n: { title: string; subtitle?: string; body: string; urgent: boolean; work: NoticeWork }): void {
    if (n.urgent && this.toldWork(n.work)) return void this.log(`work ${n.work.key}: told already, not sent again`)
    const hostName = this.options.hostName?.() ?? null
    let present = false
    try {
      present = n.urgent && this.options.present?.() === true
    } catch {
      /* unknown: it is sent */
    }
    const notice: Notice = {
      event: n.urgent ? 'needs_you' : 'finished',
      kind: n.urgent ? 'waiting' : 'finished',
      title: cut(oneLine(n.title) || 'Work', 120),
      ...(n.subtitle ? { subtitle: cut(oneLine(n.subtitle), 80) } : {}),
      body: cut(twoLines(n.body), BODY_CHARS),
      ts: this.now(),
      seq: 0,
      ...(hostName ? { hostName: cut(oneLine(hostName), 80) } : {}),
      ...(present ? { onScreen: true as const } : {}),
      work: n.work
    }
    this.log(`${notice.event} work ${n.work.key}: ${oneLine(notice.body)}${notice.onScreen ? ' (at a desktop)' : ''}`)
    this.send(notice)
  }

  private emit(
    id: string,
    event: NoticeEvent,
    kind: NoticeKind,
    body: string,
    seq: number,
    prompt: Pick<Notice, 'requestId' | 'choices' | 'serverAsk'> = {},
    held?: Notice['held'],
    need?: string,
    quiet = false
  ): void {
    const meta = this.options.registry.get(id)
    if (!meta) return
    const origin = this.options.origin?.() ?? null
    const place = oneLine(this.options.place?.(meta) ?? '')
    const hostName = this.options.hostName?.() ?? null
    // An untitled thread is named by its place, which then is not said again as the subtitle.
    const named = oneLine(meta.title)
    const notice: Notice = {
      event,
      kind,
      threadId: id,
      title: cut(named || place || 'Untitled', 120),
      ...(named && place ? { subtitle: cut(place, 80) } : {}),
      body,
      ...(origin ? { url: `${origin}/ui#thread=${id}` } : {}),
      ts: this.now(),
      seq,
      ...(prompt.requestId === undefined ? {} : { requestId: prompt.requestId }),
      ...(prompt.choices ? { choices: prompt.choices } : {}),
      ...(prompt.serverAsk ? { serverAsk: prompt.serverAsk } : {}),
      ...(hostName ? { hostName: cut(oneLine(hostName), 80) } : {}),
      ...(quiet || this.options.onScreen?.(id) ? { onScreen: true as const } : {}),
      ...(held ? { held } : {}),
      ...(need ? { need } : {})
    }
    if (need) this.pendingNeeds.add(notice)
    const go = (): void => {
      if (need && !this.pendingNeeds.delete(notice)) return
      this.log(`${event} ${id} "${notice.title}": ${body}${notice.onScreen ? ' (on screen)' : ''}`)
      this.send(notice)
    }
    const keep = (): void => {
      this.pendingNeeds.delete(notice)
      this.log(`${event} ${id} "${notice.title}": ${body} (waits for the digest)`)
    }
    const failed = (err: unknown): void => this.log(`gate failed: ${err instanceof Error ? err.message : String(err)}`)
    if (!this.gate) return go()
    let kept: boolean | Promise<boolean> = false
    try {
      kept = this.gate(notice as ThreadNotice, meta)
    } catch (err) {
      failed(err)
    }
    if (typeof kept === 'boolean') return kept ? keep() : go()
    void kept.then(
      (answer) => (answer ? keep() : go()),
      (err: unknown) => (failed(err), go())
    )
  }

  private send(notice: Notice): void {
    for (const sink of this.sinks) {
      try {
        const out = sink(notice)
        if (out && typeof (out as Promise<void>).catch === 'function') {
          ;(out as Promise<void>).catch((err: unknown) =>
            this.log(`sink failed: ${err instanceof Error ? err.message : String(err)}`)
          )
        }
      } catch (err) {
        this.log(`sink failed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }
}
