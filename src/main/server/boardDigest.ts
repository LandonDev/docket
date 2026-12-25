import { fitLine, STATUS_MAX_CHARS, statusStale, type BatchBoard, type BatchState, type BatchStep, type BoardDigest, type BoardTodo, type BoardWait, type MasterStatus } from '@shared/contract-batch'
import type { AgentEta, BatchEta, EtaPast, ThreadEta } from '@shared/contract-eta'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { digestLooks, type LooksDoc, type ThreadLooks } from '@shared/looks'
import { stateLine } from '@shared/notes'
import type { StatusFacts, Store } from './db'
import type { SessionRegistry } from './sessions'

/**
 * A master's board in one answer (`batch.board`, contract-batch.ts): the
 * children on this host, a digest per child, the batch's state. A digest
 * is what a row shows beyond the meta, read from what this host already
 * keeps: the task list from the registry's task fold, the State line from
 * the notes mirror, the failure from the meta, and two lines this module
 * folds itself from the rows as they are appended (`registry.onEvent`):
 * the child's last words and the question it waits on. A child first seen
 * here reads those two from its newest rows once, on the reader worker. A
 * prototype's row also carries its looks (looks.ts): the newest round as
 * small pictures, and whether it is showing them.
 *
 * While a socket watches the master (boardWatch.ts), a child whose digest
 * may have moved (a row, a meta push, a notes edit) is looked at again at
 * most every BOARD_PUSH_MS, and a digest that changed goes out as one
 * `board` push. The board never loads a transcript, polls a context or
 * reads a notes file.
 */

/** How often at most one child's digest is looked at again while its master is watched. */
export const BOARD_PUSH_MS = 250
/** How many of a child's newest rows the first read looks through for its last words and an open question. */
export const BOARD_TAIL_ROWS = 400
/** The row types the tail read keeps (the rest cannot move the two lines). */
export const BOARD_TAIL_TYPES = ['assistant-text', 'question-request', 'question-resolved', 'status'] as const

export interface BoardPush {
  masterId: string
  sessionId: string
  digest: BoardDigest
  /** the number of the batch forecast the row left with (eta/host.ts `tellTogether`): its head follows under the same number */
  rev?: number
}

/** The master's own status moved (the `board-status` push). */
export interface BoardStatusPush {
  masterId: string
  status: MasterStatus | null
}

/** A master's line read only once the reader came back (`onLineRead`): the `master-line` push's body. */
export interface LineRead {
  masterId: string
  line: string | null
  lineAt: number | null
}

export interface BoardDigestsDeps {
  /** The master's unarchived root threads here, decorated, oldest first (registry.batchChildren). */
  children(masterId: string): SessionMeta[]
  /** One thread's decorated meta (registry.get): the flush reads only the children that moved. */
  meta(sessionId: string): SessionMeta | null
  /** The master of a root thread here; null for a subagent or a thread in no batch (the registry's index, no read). */
  masterOf(sessionId: string): string | null
  /** The thread's current task list from the registry's fold; null before one. */
  todos(sessionId: string): readonly { status: string; name: string }[] | null
  /** The notes mirror's text (the session_notes row), never the file. */
  notesText(sessionId: string): string | null
  /** The newest rows of BOARD_TAIL_TYPES within the last BOARD_TAIL_ROWS, oldest first and without streamed text
   *  pieces (`delta`), read off the loop. */
  readTail(sessionId: string): Promise<EventRow[]>
  /** Whether any socket watches the master now. */
  watched(masterId: string): boolean
  onEvent?(listener: (row: EventRow) => void): () => void
  onMeta?(listener: (meta: SessionMeta) => void): () => void
  onNotes?(listener: (sessionId: string, text: string) => void): () => void
  /** A thread's newest post (its newest `status-update` row's line and time), read once per master and per child from
   *  its status facts, filled on the reader worker when not whole; null when it wrote none. It rejects when the facts
   *  cannot be known now (the reader is down): nothing is kept, and the read is pending, made again every
   *  `retryEveryMs` until it lands (then told again: the head, the child's row, `onLineRead`). */
  readLastStatus?(sessionId: string): Promise<{ line: string; at: number; summary?: true } | null>
  /** A thread's newest post and state as kept when written (db.ts `statusFacts`): the stale watch reads these alone. */
  statusFacts?(sessionId: string): StatusFacts | null
  /** Fill a thread's facts from its stored rows on the reader worker (db.ts `backfillStatusFacts`); false when it could not now. */
  backfillStatusFacts?(sessionId: string): Promise<boolean>
  /** When the notes mirror last changed: a master's status time before it had a `status-update` row. */
  notesAt?(sessionId: string): number | null
  /** Whether a queued thread's `after` sibling is done (scheduler.ts `afterState`): then it waits for a slot. */
  afterMet?(meta: SessionMeta): boolean
  /** How many runs are ahead of the thread's merge_branch in the host's gate queue (gateQueue.ts `aheadOf`); null when none waits. */
  gateAhead?(sessionId: string): number | null
  /** What goes first in that line (gateQueue.ts `behind`): a batch's gate or release is said on the row. */
  gateBehind?(sessionId: string): string | null
  /** The batch's steps (batch.ts `stepsOf`): a step that began or ended moves the batch. */
  steps?(masterId: string): readonly BatchStep[]
  /** A prototype thread's looks and his pick (looks.ts), as the host holds them. */
  looks?(sessionId: string): LooksDoc | null
  onLooks?(listener: (sessionId: string) => void): () => void
  /** A child's expected time and steps, and the batch's outlook (eta/host.ts); a time that moved is told through `waitsMoved`. */
  eta?(meta: SessionMeta): ThreadEta | null
  /** How a thread at rest's times went (eta/host.ts `past`). */
  past?(meta: SessionMeta): EtaPast | null
  /** The times of a child's subagents at work, by id (eta/host.ts `agentTimes`); a subagent's time that moved is told through `waitsMoved` for the child. */
  agentTimes?(meta: SessionMeta): Record<string, AgentEta> | null
  batchEta?(masterId: string): BatchEta
  /** A batch's rows are about to be sent: `send` is given the number of the forecast they belong to when the
   *  batch's own times moved with them, and its head leaves under that number right after (eta/host.ts `withForecast`). */
  withForecast?(masterId: string, send: (rev?: number, also?: readonly string[]) => void): void
  now?: () => number
  pushEveryMs?: number
  /** How often a pending status read is made again (STATUS_RETRY_MS). */
  retryEveryMs?: number
}

/** How often a status read the reader could not make is made again, while any is pending (the reader's own restart wait). */
export const STATUS_RETRY_MS = 5_000

/** The two lines folded from the rows, and the seq they stand at. */
interface Lines {
  seq: number
  /** the status the rows last set, and the row's time it took it (time in state) */
  status?: { status: string; at: number }
  last?: string
  /** the status line the rows last carried and when it was written (the thread's newest `status-update` row) */
  said?: { line: string; at: number }
  /** unresolved question requests, oldest first: requestId → the first question */
  questions: Map<string, string>
}

const firstLine = (text: string): string => text.trim().split('\n')[0]?.trim() ?? ''
/** A thread's status as the board shows it: the one it posted (notes.ts `stateLine`), cut at a word to the cap as its row is
 *  (sessions.ts), so the two read the same and the row's time stays the line's. */
const boardLine = (notes: string): string | null => {
  const line = stateLine(notes)
  return line === null ? null : fitLine(line, STATUS_MAX_CHARS)
}

const TODO_STATUS = new Set<BoardTodo['status']>(['pending', 'in_progress', 'completed'])

/** Fold one row into the lines; true when it moved them. */
export function foldLines(lines: Lines, event: AgentEvent, seq: number, ts = 0): boolean {
  if (seq <= lines.seq) return false
  lines.seq = seq
  if ('parentCallId' in event && event.parentCallId) return false
  switch (event.type) {
    case 'status':
      if (lines.status?.status === event.status) return false
      lines.status = { status: event.status, at: ts }
      return true
    case 'assistant-text': {
      if (event.delta) return false
      const line = firstLine(event.text)
      if (!line || line === lines.last) return false
      lines.last = line
      return true
    }
    case 'status-update':
      lines.said = { line: event.line, at: ts }
      return true
    case 'question-request':
      lines.questions.set(event.requestId, firstLine(event.questions[0]?.question ?? ''))
      return true
    case 'question-resolved':
      return lines.questions.delete(event.requestId)
    default:
      return false
  }
}

/** The failures that stop a thread on a usage limit (failureKind.ts). */
const LIMITS = new Set(['rate_limited', 'quota'])

/** How many threads' status facts the stale watch fills from their stored rows in one tick, at most. */
export const STALE_BACKFILL_PER_TICK = 8

/** The statuses whose time in state starts at `busySince` when the rows read did not reach the change. */
const WORKING = new Set<SessionMeta['status']>(['running', 'starting'])

const isStreamed = (event: AgentEvent): boolean =>
  (event.type === 'assistant-text' && event.delta) || (event.type === 'tool-call' && !!event.partial) || event.type === 'thinking'

/** How many settled (done/idle) children read their tail rows concurrently after a cold board open. */
const SETTLED_READ_CONCURRENCY = 4

export class BoardDigests {
  private readonly lines = new Map<string, Lines>()
  /** first reads in flight, with the rows appended meanwhile */
  private readonly reading = new Map<string, { done: Promise<void>; live: EventRow[] }>()
  /** settled children waiting for bounded-concurrency tail reads (sessionId → masterId) */
  private readonly settledQueue = new Map<string, string>()
  private settledRunning = 0
  private readonly states = new Map<string, string | null>()
  /** the digest last pushed per child (JSON), so an unchanged one is never
   *  sent; dropped when the child moves while nobody watches, since a later
   *  answer may then show a digest no push carried */
  private readonly sent = new Map<string, string>()
  /** children to look at again: sessionId → its master */
  private readonly dirty = new Map<string, string>()
  private readonly listeners = new Set<(push: BoardPush) => void>()
  private readonly statusListeners = new Set<(push: BoardStatusPush) => void>()
  /** each master's newest `status-update` row (line and time), null when it has none; absent until read */
  private readonly masterLines = new Map<string, { line: string; at: number; summary?: true } | null>()
  private readonly masterReads = new Map<string, Promise<void>>()
  /** masters whose status may have moved, and the status last pushed per master (JSON) */
  private readonly statusDirty = new Set<string>()
  private readonly statusSent = new Map<string, string>()
  /** the status time each master was last told was stale at (tellStale) */
  private readonly toldStale = new Map<string, number>()
  /** Status reads the reader could not make (G R4-S2): masters with no line yet, children whose tail is in but whose
   *  newest post (the said-at of an older line) is not. Made again every `retryEveryMs` while any is here. */
  private readonly pendingMasters = new Set<string>()
  private readonly pendingSaid = new Set<string>()
  private readonly lineListeners = new Set<(read: LineRead) => void>()
  private readonly now: () => number
  private readonly pushEveryMs: number
  private readonly retryEveryMs: number
  private timer: NodeJS.Timeout | null = null
  private retryTimer: NodeJS.Timeout | null = null
  private detach: (() => void) | null = null

  constructor(private readonly deps: BoardDigestsDeps) {
    this.pushEveryMs = deps.pushEveryMs ?? BOARD_PUSH_MS
    this.retryEveryMs = deps.retryEveryMs ?? STATUS_RETRY_MS
    this.now = deps.now ?? Date.now
  }

  /** A master's line that could not be read before is in, as a brief says it (`line`, `lineAt`): the menu bar and the
   *  Masters pages, here and on every peer that asked for this host's briefs, fold it as the `master-line` push. */
  onLineRead(listener: (read: LineRead) => void): () => void {
    this.lineListeners.add(listener)
    return () => this.lineListeners.delete(listener)
  }

  onStatus(listener: (push: BoardStatusPush) => void): () => void {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  onPush(listener: (push: BoardPush) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Follow the registry: rows fold into the lines, and a watched master's child that moved is looked at again. */
  attach(): () => void {
    if (this.detach) return this.detach
    const offs = [
      this.deps.onEvent?.((row) => this.onRow(row)),
      this.deps.onMeta?.((meta) => {
        if (!meta.masterId || meta.parentId) return
        // A status no live row carried (a pause writes its own): its time is now.
        const lines = this.lines.get(meta.id)
        if (lines?.status && !this.reading.has(meta.id) && lines.status.status !== meta.status) lines.status = { status: meta.status, at: this.now() }
        this.moved(meta.id, meta.masterId)
        // The child's time may move the master's movedAt (a pause with no row): looked at again, pushed only when it changed.
        this.statusMoved(meta.masterId)
      }),
      this.deps.onNotes?.((sessionId, text) => {
        // A master with no status row reads its notes' line: an edit moves it.
        const ownLine = this.masterLines.get(sessionId) === null
        if (!ownLine && !this.states.has(sessionId) && !this.deps.masterOf(sessionId)) return
        this.states.set(sessionId, boardLine(text))
        if (ownLine) this.statusMoved(sessionId)
        const master = this.deps.masterOf(sessionId)
        if (master) this.moved(sessionId, master)
      }),
      // A look pinned or picked: the prototype's row shows it.
      this.deps.onLooks?.((sessionId) => {
        const master = this.deps.masterOf(sessionId)
        if (master) this.moved(sessionId, master)
      })
    ]
    this.detach = () => {
      for (const off of offs) off?.()
      if (this.timer) clearTimeout(this.timer)
      if (this.retryTimer) clearTimeout(this.retryTimer)
      this.timer = this.retryTimer = null
      this.detach = null
    }
    return this.detach
  }

  /** Kick off one child's tail read and notify the board if it carries digest lines or status time. */
  private startChildRead(childId: string, masterId: string): Promise<void> {
    return this.ensureLines(childId).then(() => {
      const lines = this.lines.get(childId)
      if (lines?.last || lines?.questions.size || lines?.status || lines?.said) this.touch(childId, masterId)
      if (lines?.status) this.statusMoved(masterId)
    })
  }

  private pumpSettled(): void {
    while (this.settledRunning < SETTLED_READ_CONCURRENCY && this.settledQueue.size > 0) {
      const next = this.settledQueue.entries().next().value
      if (!next) break
      const [childId, masterId] = next
      this.settledQueue.delete(childId)
      if (this.lines.has(childId) || this.reading.has(childId)) continue
      this.settledRunning++
      void this.startChildRead(childId, masterId).finally(() => {
        this.settledRunning--
        this.pumpSettled()
      })
    }
  }

  /** The board: the children here, their digests, the batch's state, at
   *  once, with what this host holds. A child whose first tail read is not
   *  in yet answers without its last words and question; they follow as
   *  its `board` push once the read lands (the asking socket watches the
   *  master from its ask, boardWatch.ts), so a first open after a boot
   *  waits on no child's rows. */
  async board(masterId: string, state: () => BatchState): Promise<BatchBoard> {
    // Wait for the master's own row BEFORE fanning out child tail reads so a cold
    // board open never queues `ensureMaster` behind hundreds of child SQLite reads.
    if (!this.masterLines.has(masterId)) {
      await this.ensureMaster(masterId)
    }
    const children = this.deps.children(masterId)
    for (const child of children) {
      if (this.lines.has(child.id) || this.reading.has(child.id)) continue
      if (child.status === 'done' || child.status === 'idle') {
        if (!this.settledQueue.has(child.id)) this.settledQueue.set(child.id, masterId)
      } else {
        this.settledQueue.delete(child.id)
        void this.startChildRead(child.id, masterId)
      }
    }
    this.pumpSettled()
    const status = this.statusNow(masterId, this.now(), children) ?? null
    const digests: Record<string, BoardDigest> = {}
    for (const child of children) digests[child.id] = this.digest(child)
    const eta = this.deps.batchEta?.(masterId)
    return { children, digests, state: state(), status, ...(eta ? { eta } : {}) }
  }

  /** Lightweight board summary for a sister's `<batch-now>` lead: master status + state + only active children's
   *  status/question lines, without building digests/todos/ETAs for hundreds of landed children. Cold `waiting`
   *  children load their tail lines so open questions are never missed after a restart. */
  async sisterSummary(masterId: string, state: () => BatchState): Promise<{ status: MasterStatus | null; state: BatchState; digests: Record<string, Pick<BoardDigest, 'state' | 'question'>> }> {
    if (!this.masterLines.has(masterId)) await this.ensureMaster(masterId)
    const batch = state()
    const landed = new Set(batch.landed)
    const active = (batch.children ?? []).filter((c) => !landed.has(c.sessionId) && c.status !== 'done')
    const coldWaiting = active.filter((c) => c.status === 'waiting' && !this.lines.has(c.sessionId))
    if (coldWaiting.length > 0) await Promise.all(coldWaiting.map((c) => this.ensureLines(c.sessionId).catch(() => {})))
    const digests: Record<string, Pick<BoardDigest, 'state' | 'question'>> = {}
    for (const child of active) {
      const lines = this.lines.get(child.sessionId)
      const st = this.stateOf(child.sessionId)
      const q = child.status === 'waiting' && lines?.questions.size ? [...lines.questions.values()].at(-1) : undefined
      if (st || q) digests[child.sessionId] = { ...(st ? { state: st } : {}), ...(q ? { question: q } : {}) }
    }
    const own = this.ownLine(masterId)
    const status: MasterStatus | null = own ? { ...own, movedAt: null, stale: false } : null
    return { status, state: batch, digests }
  }

  /** The master's status now, its newest status row read first when this host has not yet. */
  async status(masterId: string): Promise<MasterStatus | null> {
    await this.ensureMaster(masterId)
    return this.statusNow(masterId) ?? null
  }

  /**
   * The master's status line and when it wrote it, alone: no thread of its batch is read, so nothing is decorated
   * and no batch is loaded (the menu bar's brief, mastersBrief.ts, which must change nothing). Null with no line.
   */
  async lineOf(masterId: string): Promise<Pick<MasterStatus, 'line' | 'at' | 'summary'> | null> {
    await this.ensureMaster(masterId)
    return this.ownLine(masterId) ?? null
  }

  /** The master's own line and its time from what is held; undefined before its row was read, null with no line. */
  private ownLine(masterId: string): Pick<MasterStatus, 'line' | 'at' | 'summary'> | null | undefined {
    const own = this.masterLines.get(masterId)
    if (own === undefined) return undefined
    const line = fitLine(own?.line ?? this.stateOf(masterId) ?? '', STATUS_MAX_CHARS)
    const at = own?.at ?? this.deps.notesAt?.(masterId) ?? null
    return line && at !== null ? { line, at, ...(own?.summary ? { summary: true as const } : {}) } : null
  }

  /** The newest status row time known for a child, including one buffered while its initial tail read is still in flight. */
  private liveStatusOf(sessionId: string): { status: string; at: number } | undefined {
    const folded = this.lines.get(sessionId)?.status
    if (folded) return folded
    const live = this.reading.get(sessionId)?.live
    if (!live?.length) return undefined
    for (let i = live.length - 1; i >= 0; i--) {
      const row = live[i]!
      if (row.event.type === 'status' && !('parentCallId' in row.event && row.event.parentCallId)) {
        return { status: row.event.status, at: row.ts }
      }
    }
    return undefined
  }

  /** The master's status from what is held; undefined before its row was read. `children`: the list the caller holds. */
  statusNow(masterId: string, now = this.now(), children?: readonly SessionMeta[]): MasterStatus | null | undefined {
    const own = this.ownLine(masterId)
    if (!own) return own
    const { line, at, summary } = own
    let movedAt: number | null = null
    const later = (t: number | null | undefined): void => {
      if (t && (movedAt === null || t > movedAt)) movedAt = t
    }
    for (const child of children ?? this.deps.children(masterId)) later(this.liveStatusOf(child.id)?.at ?? this.sinceOf(child))
    for (const step of this.deps.steps?.(masterId) ?? []) later(step.at)
    return { line, at, movedAt, stale: statusStale(at, movedAt, now), ...(summary ? { summary } : {}) }
  }

  /** The batch moved outside the rows (a step began or ended, a landing): the master's status is looked at again. */
  batchMoved(masterId: string): void {
    this.statusMoved(masterId)
  }

  /** Every master here whose status went stale since it was last told, each
   *  once per status (the caller whispers to it: a line read at its next
   *  wake, never a turn). Judged from the threads' status facts alone (when
   *  the master last posted, when each child took its state: `statusFacts`),
   *  never their rows. A batch with a thread whose facts are not yet whole
   *  is filled on the reader worker, a few threads a tick, and judged at a
   *  later tick; while the worker is down nothing is filled, read or kept,
   *  so no thread is taken for one that never posted. */
  async tellStale(masterIds: readonly string[], now = this.now()): Promise<string[]> {
    const told: string[] = []
    let budget = STALE_BACKFILL_PER_TICK
    for (const masterId of masterIds) {
      if (!(await this.factsReady([masterId, ...this.deps.children(masterId).map((c) => c.id)], budget, (n) => (budget -= n)))) continue
      const status = this.staleNow(masterId, now)
      if (!status?.stale || this.toldStale.get(masterId) === status.at) continue
      this.toldStale.set(masterId, status.at)
      told.push(masterId)
    }
    return told
  }

  /** When the master last posted, from its status facts (the fresh-status wake's read, statusWake.ts): undefined while
   *  its facts are not whole and could not be filled now (the wake asks again at its next tick), null with no line. */
  async postedAt(masterId: string): Promise<number | null | undefined> {
    if (!(await this.factsReady([masterId], 1, () => {}))) return undefined
    return this.postOf(masterId)?.at ?? null
  }

  /** Whether every one of these threads' facts is whole, filling up to `budget` of the rest on the reader worker. */
  private async factsReady(ids: readonly string[], budget: number, spend: (n: number) => void): Promise<boolean> {
    const facts = this.deps.statusFacts
    if (!facts) return false
    const missing = ids.filter((id) => !facts(id)?.whole)
    if (missing.length === 0) return true
    const fill = missing.slice(0, Math.max(0, budget))
    spend(fill.length)
    const filled = await Promise.all(fill.map((id) => this.deps.backfillStatusFacts?.(id).catch(() => false) ?? Promise.resolve(false)))
    return fill.length === missing.length && filled.every(Boolean)
  }

  /** The master's line and its time from its facts: its newest post, else its notes' line at the notes' time. */
  private postOf(masterId: string): { line: string; at: number } | null {
    const post = this.deps.statusFacts?.(masterId)?.post
    const line = fitLine(post?.line ?? this.stateOf(masterId) ?? '', STATUS_MAX_CHARS)
    const at = post?.at ?? this.deps.notesAt?.(masterId) ?? null
    return line && at !== null ? { line, at } : null
  }

  /** Whether the master's status is stale, from the facts alone (`statusNow`'s rule over the children's kept states). */
  private staleNow(masterId: string, now: number): { at: number; stale: boolean } | null {
    const own = this.postOf(masterId)
    if (!own) return null
    let movedAt: number | null = null
    const later = (t: number | null | undefined): void => {
      if (t && (movedAt === null || t > movedAt)) movedAt = t
    }
    for (const child of this.deps.children(masterId)) {
      const state = this.deps.statusFacts?.(child.id)?.state
      later(state?.status === child.status ? state.at : Math.max(state?.at ?? 0, (WORKING.has(child.status) ? child.busySince : child.status === 'paused' ? child.pausedAt : null) ?? 0))
    }
    for (const step of this.deps.steps?.(masterId) ?? []) later(step.at)
    return { at: own.at, stale: statusStale(own.at, movedAt, now) }
  }

  /** One child's digest as the board shows it now. */
  digest(meta: SessionMeta): BoardDigest {
    const out: BoardDigest = {}
    const todos = this.deps.todos(meta.id)
    if (todos?.length) {
      out.todos = todos.map((t) => ({
        content: t.name,
        status: TODO_STATUS.has(t.status as BoardTodo['status']) ? (t.status as BoardTodo['status']) : 'pending'
      }))
    }
    const lines = this.lines.get(meta.id)
    if (lines?.last) out.last = lines.last
    const state = this.stateOf(meta.id)
    if (state) out.state = state
    // When it said so: the row that carried this very line (an edit the rows have not caught up with has no time yet).
    if (state && lines?.said?.line === state) out.stateAt = lines.said.at
    if (meta.status === 'waiting' && lines?.questions.size) {
      const question = [...lines.questions.values()].at(-1)
      if (question) out.question = question
    }
    if (meta.failure?.summary) out.failure = meta.failure.summary
    const since = this.sinceOf(meta)
    if (since) out.since = since
    const wait = this.waitOf(meta)
    if (wait) out.wait = wait
    const eta = this.deps.eta?.(meta)
    if (eta) out.eta = eta
    // At rest, how its times went stands where its time stood (kept by this host, or nothing is said).
    const past = eta ? null : this.deps.past?.(meta)
    if (past?.kept) out.past = past
    const agents = this.deps.agentTimes?.(meta)
    if (agents) out.agents = agents
    if (meta.threadType === 'prototype') {
      const doc = this.deps.looks?.(meta.id)
      const looks = doc ? digestLooks(meta, doc) : null
      if (looks) out.looks = looks
    }
    return out
  }

  /** When the child took its status: the row that set it, else the meta's own time for a working or paused child. */
  private sinceOf(meta: SessionMeta): number | null {
    const folded = this.liveStatusOf(meta.id)
    if (folded?.status === meta.status) return folded.at
    if (WORKING.has(meta.status)) return meta.busySince
    return meta.status === 'paused' ? meta.pausedAt : null
  }

  /** Why the child only waits, from what this host holds: its sibling or the cap while queued, a usage limit, the gate queue. */
  private waitOf(meta: SessionMeta): BoardWait | null {
    if (meta.status === 'queued') {
      if (!meta.after || this.deps.afterMet?.(meta)) return { kind: 'slot' }
      const title = this.deps.meta(meta.after)?.title
      return { kind: 'sibling', sessionId: meta.after, ...(title ? { title } : {}) }
    }
    if (meta.failure && LIMITS.has(meta.failure.kind) && !WORKING.has(meta.status)) return { kind: 'limit' }
    const ahead = this.deps.gateAhead?.(meta.id)
    if (!ahead) return null
    const first = this.deps.gateBehind?.(meta.id)
    return { kind: 'gate-queue', ahead, ...(first === 'gate' || first === 'release' ? { behind: first } : {}) }
  }

  /** The gate queue moved for these threads: their rows say where they wait again. */
  waitsMoved(sessionIds: readonly string[]): void {
    for (const id of sessionIds) {
      const master = this.deps.masterOf(id)
      if (master) this.moved(id, master)
    }
  }

  /** Look at every child waiting now and push the digests that changed (tests call it to skip the wait).
   *  `forecast`: the rows of that master leave with its forecast of that number. */
  flush(forecast?: { masterId: string; rev: number }): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const due = [...this.dirty]
    this.dirty.clear()
    // A batch's rows leave as one group, under the number of the forecast their times are from: the one this flush
    // was called with, else the one the estimator says they belong to (it sends that forecast's head right after).
    // A row never reaches a board with a newer time than the head that follows it has a number for.
    const groups = new Map<string, string[]>()
    for (const [sessionId, masterId] of due) groups.set(masterId, [...(groups.get(masterId) ?? []), sessionId])
    for (const [masterId, sessionIds] of groups) {
      if (!this.deps.watched(masterId)) {
        for (const sessionId of sessionIds) this.sent.delete(sessionId)
        continue
      }
      // `also`: the batch's other rows whose times that forecast moved; they leave with it too.
      const send = (rev?: number, also?: readonly string[]): void => {
        for (const sessionId of new Set([...sessionIds, ...(also ?? [])])) {
          const meta = this.deps.meta(sessionId)
          if (!meta || meta.masterId !== masterId || meta.parentId || meta.archived) continue
          const digest = this.digest(meta)
          const json = JSON.stringify(digest)
          if (this.sent.get(sessionId) === json) continue
          this.sent.set(sessionId, json)
          for (const l of this.listeners) l({ masterId, sessionId, digest, ...(rev ? { rev } : {}) })
        }
      }
      if (forecast?.masterId === masterId) send(forecast.rev)
      else if (this.deps.withForecast) this.deps.withForecast(masterId, send)
      else send()
    }
    const masters = [...this.statusDirty]
    this.statusDirty.clear()
    for (const masterId of masters) {
      if (!this.deps.watched(masterId)) {
        this.statusSent.delete(masterId)
        continue
      }
      const status = this.statusNow(masterId)
      if (status === undefined) continue
      const json = JSON.stringify(status && { line: status.line, at: status.at, movedAt: status.movedAt })
      if (this.statusSent.get(masterId) === json) continue
      this.statusSent.set(masterId, json)
      for (const l of this.statusListeners) l({ masterId, status })
    }
  }

  /** A child left the host (deleted, moved): its lines go. */
  forget(sessionIds: readonly string[]): void {
    for (const id of sessionIds) {
      this.lines.delete(id)
      this.settledQueue.delete(id)
      this.states.delete(id)
      this.masterLines.delete(id)
      this.masterReads.delete(id)
      this.statusSent.delete(id)
      this.statusDirty.delete(id)
      this.toldStale.delete(id)
      this.pendingMasters.delete(id)
      this.pendingSaid.delete(id)
      this.sent.delete(id)
      this.dirty.delete(id)
    }
  }

  private onRow(row: EventRow): void {
    if (row.event.type === 'status-update' && (this.masterLines.has(row.sessionId) || this.deps.meta(row.sessionId)?.isMaster)) {
      this.masterLines.set(row.sessionId, { line: row.event.line, at: row.ts, ...(row.event.summary ? { summary: true as const } : {}) })
      this.statusMoved(row.sessionId)
    }
    const queuedMaster = this.settledQueue.get(row.sessionId)
    if (queuedMaster && row.event.type === 'status') {
      this.settledQueue.delete(row.sessionId)
      void this.startChildRead(row.sessionId, queuedMaster)
    }
    const reading = this.reading.get(row.sessionId)
    if (reading) reading.live.push(row)
    else {
      const lines = this.lines.get(row.sessionId)
      if (lines) foldLines(lines, row.event, row.seq, row.ts)
    }
    if (isStreamed(row.event)) return
    const master = this.deps.masterOf(row.sessionId)
    if (!master) return
    this.moved(row.sessionId, master)
    if (row.event.type === 'status') this.statusMoved(master)
  }

  private statusMoved(masterId: string): void {
    if (!this.deps.watched(masterId)) {
      this.statusSent.delete(masterId)
      return
    }
    this.statusDirty.add(masterId)
    this.arm()
  }

  private arm(): void {
    if (this.timer) return
    this.timer = setTimeout(() => this.flush(), this.pushEveryMs)
    this.timer.unref?.()
  }

  /** The master's newest status row, read once. */
  private ensureMaster(masterId: string): Promise<void> {
    if (this.masterLines.has(masterId)) return Promise.resolve()
    const pending = this.masterReads.get(masterId)
    if (pending) return pending
    const done = (this.deps.readLastStatus?.(masterId) ?? Promise.resolve(null)).then(
      (post) => {
        this.masterReads.delete(masterId)
        // A row that arrived during the read already set the newer line.
        if (!this.masterLines.has(masterId)) this.masterLines.set(masterId, post ? { line: post.line, at: post.at, ...(post.summary ? { summary: true as const } : {}) } : null)
        // Pending till now: the head and the menu bar's line are told again.
        if (this.pendingMasters.delete(masterId)) {
          this.statusMoved(masterId)
          const own = this.ownLine(masterId)
          const read: LineRead = { masterId, line: own?.line ?? null, lineAt: own?.at ?? null }
          for (const l of this.lineListeners) l(read)
        }
      },
      // Not known now (the reader is down): no "none" is kept, and the read is made again until it lands.
      () => {
        this.masterReads.delete(masterId)
        this.pendingMasters.add(masterId)
        this.armRetry()
      }
    )
    this.masterReads.set(masterId, done)
    return done
  }

  /** A child's digest may have moved: looked at again within the window.
   *  A read in flight, or a child that joined while its master was on
   *  screen (adopted, started: its tail is read now), is looked at once
   *  the read is in. */
  private moved(sessionId: string, masterId: string): void {
    if (!this.deps.watched(masterId)) {
      this.sent.delete(sessionId)
      return
    }
    if (this.lines.has(sessionId)) this.touch(sessionId, masterId)
    else void this.ensureLines(sessionId).then(() => this.touch(sessionId, masterId))
  }

  private touch(sessionId: string, masterId: string): void {
    if (!this.deps.watched(masterId)) {
      this.sent.delete(sessionId)
      return
    }
    this.dirty.set(sessionId, masterId)
    this.arm()
  }

  private stateOf(sessionId: string): string | null {
    if (!this.states.has(sessionId)) this.states.set(sessionId, boardLine(this.deps.notesText(sessionId) ?? ''))
    return this.states.get(sessionId) ?? null
  }

  /** The two lines for a child, read from its newest rows the first time. */
  private ensureLines(sessionId: string): Promise<void> {
    if (this.lines.has(sessionId)) return Promise.resolve()
    const pending = this.reading.get(sessionId)
    if (pending) return pending.done
    const live: EventRow[] = []
    // Its newest status row is read by itself: a thread that said where it stands long ago keeps the time it said so.
    // Undefined: not known now (the reader is down); the tail stands, and that read alone is pending.
    const said = (this.deps.readLastStatus?.(sessionId) ?? Promise.resolve(null)).catch(() => undefined)
    const done = Promise.all([this.deps.readTail(sessionId).catch(() => [] as EventRow[]), said])
      .then(([rows, last]) => {
        const lines: Lines = { seq: 0, questions: new Map() }
        if (last) lines.said = { line: last.line, at: last.at }
        for (const row of rows) foldLines(lines, row.event, row.seq, row.ts)
        for (const row of live) foldLines(lines, row.event, row.seq, row.ts)
        // A status posted while the read ran: the fold skips it when the tail already holds a later row, so it is taken by its own time.
        for (const row of live) if (row.event.type === 'status-update' && row.ts >= (lines.said?.at ?? 0)) lines.said = { line: row.event.line, at: row.ts }
        // A status no row carried while the read ran (a pause writes its own): its time is now.
        const meta = this.deps.meta(sessionId)
        if (lines.status && meta && lines.status.status !== meta.status) lines.status = { status: meta.status, at: this.now() }
        this.lines.set(sessionId, lines)
        this.reading.delete(sessionId)
        // A post in the tail or since is its newest; with none and no read, when it last posted is still to learn.
        if (last === undefined && !lines.said) {
          this.pendingSaid.add(sessionId)
          this.armRetry()
        }
      })
    this.reading.set(sessionId, { done, live })
    return done
  }

  private armRetry(): void {
    if (this.retryTimer || (!this.pendingMasters.size && !this.pendingSaid.size)) return
    this.retryTimer = setTimeout(() => void this.retryPending(), this.retryEveryMs)
    this.retryTimer.unref?.()
  }

  /** The status reads the reader could not make, made again (through the facts, filled on the reader alone: still
   *  down, each answers at once and stays pending). One that lands is told: a master's through `ensureMaster`, a
   *  child's as its row moving. */
  private async retryPending(): Promise<void> {
    const masters = [...this.pendingMasters].map((id) => {
      // A post that came since set the line, and told it.
      if (this.masterLines.has(id)) return void this.pendingMasters.delete(id)
      return this.ensureMaster(id)
    })
    const children = [...this.pendingSaid].map((id) =>
      (this.deps.readLastStatus?.(id) ?? Promise.resolve(null)).then(
        (post) => {
          const lines = this.lines.get(id)
          if (!this.pendingSaid.delete(id) || !lines) return
          // A post folded since is newer than any stored.
          if (post && !lines.said) lines.said = { line: post.line, at: post.at }
          const master = this.deps.masterOf(id)
          if (master) this.moved(id, master)
        },
        () => {}
      )
    )
    await Promise.all([...masters, ...children])
    this.retryTimer = null
    this.armRetry()
  }
}

/** The digests over this host's registry and store, as server/index.ts
 *  wires them (the proof scripts use the same). Call `attach()` to follow. */
export function hostBoardDigests(
  registry: Pick<SessionRegistry, 'batchChildren' | 'get' | 'masterOf' | 'todoListOf' | 'onEvent' | 'onMeta' | 'notes' | 'scheduler'>,
  store: Pick<Store, 'getSessionNotes' | 'readRows' | 'lastSeq'> & Partial<Pick<Store, 'settleStatusTimes' | 'statusFacts' | 'backfillStatusFacts'>>,
  watched: (masterId: string) => boolean,
  steps?: (masterId: string) => readonly BatchStep[],
  gateAhead?: (sessionId: string) => number | null,
  looks?: { get(sessionId: string): LooksDoc; held?(sessionId: string): LooksDoc; onChange(listener: (doc: ThreadLooks) => void): () => void },
  etas?: { eta(meta: SessionMeta): ThreadEta | null; past?(meta: SessionMeta): EtaPast | null; agentTimes?(meta: SessionMeta): Record<string, AgentEta> | null; batchEta(masterId: string): BatchEta; withForecast?(masterId: string, send: (rev?: number, also?: readonly string[]) => void): void },
  gateBehind?: (sessionId: string) => string | null
): BoardDigests {
  return new BoardDigests({
    children: (masterId) => registry.batchChildren(masterId),
    meta: (sessionId) => registry.get(sessionId),
    masterOf: (sessionId) => registry.masterOf(sessionId),
    todos: (sessionId) => registry.todoListOf(sessionId),
    notesText: (sessionId) => store.getSessionNotes(sessionId)?.text ?? null,
    readTail: (sessionId) =>
      store.readRows(sessionId, {
        afterSeq: Math.max(0, store.lastSeq(sessionId) - BOARD_TAIL_ROWS),
        limit: BOARD_TAIL_ROWS,
        read: 'digest',
        whereSql: `json_extract(payload, '$.type') IN (${BOARD_TAIL_TYPES.map((t) => `'${t}'`).join(', ')}) AND COALESCE(json_extract(payload, '$.delta'), 0) = 0`
      }),
    // From its status facts, never its transcript (G R3-O3): filled on the reader worker alone when not whole. A read
    // he asked for (the board, the menu bar, or its pending retry), so old shared status times are repaired here; the
    // stale and fresh-status watches fill without it (G R4-O2).
    readLastStatus: async (sessionId) => {
      if (!store.statusFacts || !store.backfillStatusFacts) return null
      if (!store.statusFacts(sessionId)?.whole && !(await store.backfillStatusFacts(sessionId, { repair: true }))) throw new Error('the status facts cannot be read now')
      return store.statusFacts(sessionId)?.post ?? null
    },
    notesAt: (sessionId) => store.getSessionNotes(sessionId)?.updatedAt ?? null,
    statusFacts: store.statusFacts ? (sessionId) => store.statusFacts!(sessionId) : undefined,
    backfillStatusFacts: store.backfillStatusFacts ? (sessionId) => store.backfillStatusFacts!(sessionId) : undefined,
    steps,
    gateAhead,
    gateBehind,
    // With the calls that opened its preview, where the host holds them: a build it still runs is work, not looks to pick.
    looks: looks ? (sessionId) => (looks.held ? looks.held(sessionId) : looks.get(sessionId)) : undefined,
    onLooks: looks ? (listener) => looks.onChange((doc) => listener(doc.sessionId)) : undefined,
    afterMet: (meta) => registry.scheduler.afterState(meta).met,
    eta: etas ? (meta) => etas.eta(meta) : undefined,
    agentTimes: etas?.agentTimes ? (meta) => etas.agentTimes!(meta) : undefined,
    past: etas?.past ? (meta) => etas.past!(meta) : undefined,
    batchEta: etas ? (masterId) => etas.batchEta(masterId) : undefined,
    withForecast: etas?.withForecast ? (masterId, send) => etas.withForecast!(masterId, send) : undefined,
    watched,
    onEvent: (listener) => registry.onEvent(listener),
    onMeta: (listener) => registry.onMeta(listener),
    onNotes: (listener) => registry.notes.onChange((sessionId, doc) => listener(sessionId, doc.text))
  })
}
