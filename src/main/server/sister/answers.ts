import { SISTER_STEPS_MAX, type SisterCompaction, type SisterExchange, type SisterStep } from '@shared/contract-sister'
import type { EventRow, SessionMeta } from '@shared/events'
import { SISTER_SERVER, sourcesOf, type SisterSource } from '@shared/sister'

/**
 * Her answers as exchanges, folded from her own rows (docs/agents/sister.md): his question is a `user-text` row, her
 * answer the assistant text after it, and what she read the host's `<sources>` line on each of her tool results,
 * never her words. No new event type and no table: the rows are her session's own. A compaction of her context is her
 * session's own `compaction` rows, kept on the exchange they fall in or follow (`compactions`): the turn a compaction
 * at rest runs in is no answer, so its end never moves the answer before it.
 */
const PREFIX = `mcp__${SISTER_SERVER}__`

/** Words for the thing her newest read is on. `titleOf` names a thread by its row. */
export function readingWords(name: string, input: unknown, titleOf: (id: string) => string | null): string {
  const tool = name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name
  const i = (input ?? {}) as { thread?: unknown; query?: unknown }
  if (tool === 'batch_now') return 'the board'
  if (tool === 'log') return 'the work log'
  if (tool === 'thread_read' && typeof i.thread === 'string') return titleOf(i.thread) ?? 'a thread'
  if (tool === 'find' && typeof i.query === 'string') return `“${i.query.slice(0, 60)}”`
  return 'the batch'
}

const KIND: Record<string, SisterStep['kind']> = { batch_now: 'board', log: 'log', thread_read: 'thread', find: 'find' }

/** A read's answer that read nothing: the host's refusal or failure words (reads.ts, tools.ts). */
const READ_NOTHING = /^(The read failed|Not read:|The master is gone)/

/** `finals`: each block's whole text as the harness closed it; `streaming`: the pieces of blocks not closed yet. */
type Draft = SisterExchange & {
  steps: SisterStep[]
  stepsBefore: number
  finals: string[]
  streaming: Map<string, string>
  seen: Set<string>
  /** Cached joined answer text for the draft; invalidated when `finals` or `streaming` change. */
  joined: string | null
  /** Last materialized immutable snapshot of this draft; invalidated whenever mutated. */
  snap: SisterExchange | null
  /** A turn began or a compaction ran after this answer ended, and nothing of an answer has come since: that turn's
   *  end and its failure are not this answer's. */
  after: boolean
}

/** Result of feeding one event row into a `SisterFolder`. */
export type SisterFeedResult =
  | { kind: 'none' }
  | { kind: 'milestone'; id: number }
  | { kind: 'delta'; id: number; delta: string; firstWordAt: number; replace?: true }

const LIVE_STATUSES = new Set<string>(['starting', 'running', 'waiting', 'queued'])

/**
 * Incremental exchange folder for one sister session.
 * Feeds each row in O(1) without re-reading SQLite or re-folding earlier exchanges.
 * Settled exchanges keep their immutable object identity across subsequent turns.
 */
export class SisterFolder {
  private readonly settled: SisterExchange[] = []
  private cur: Draft | null = null
  private lastSeqValue = 0
  private compactedAtValue: number | null = null

  constructor(private readonly titleOf: (id: string) => string | null) {}

  get lastSeq(): number {
    return this.lastSeqValue
  }

  get count(): number {
    return this.settled.length + (this.cur ? 1 : 0)
  }

  /** Her harness compacts now: the newest exchange holds a compaction with no outcome yet. */
  get compacting(): boolean {
    return !!this.cur && openCompaction(this.cur) !== undefined
  }

  /** When she last compacted, of the rows fed; null when never. */
  get compactedAt(): number | null {
    return this.compactedAtValue
  }

  private closeCurrent(at: number): void {
    const cur = this.cur
    if (!cur) return
    if (cur.endedAt !== null) for (const step of cur.steps) endStep(step, cur)
    // A compaction still open at his next question never said how it ended (a host that went down in it): stopped.
    if (stopCompaction(cur, at)) cur.snap = null
    this.settled.push(this.materialize(cur))
    this.cur = null
  }

  private answerOf(cur: Draft): string {
    if (cur.joined !== null) return cur.joined
    const parts: string[] = []
    for (const f of cur.finals) if (f) parts.push(f)
    for (const s of cur.streaming.values()) if (s) parts.push(s)
    return (cur.joined = parts.join('\n\n'))
  }

  private materialize(cur: Draft): SisterExchange {
    if (cur.snap) return cur.snap
    const answer = this.answerOf(cur)
    const snap: SisterExchange = {
      id: cur.id,
      question: cur.question,
      askedAt: cur.askedAt,
      answer,
      state: cur.state,
      firstWordAt: cur.firstWordAt,
      endedAt: cur.endedAt,
      model: cur.model,
      sources: cur.sources.slice(),
      ...(cur.made ? { made: cur.made.slice() } : {}),
      unknown: cur.unknown,
      reading: cur.reading,
      steps: cur.steps.map((s) => ({ ...s })),
      stepsBefore: cur.stepsBefore,
      error: cur.error,
      ...(cur.compactions?.length ? { compactions: cur.compactions.map((x) => ({ ...x })) } : {})
    }
    cur.snap = snap
    return snap
  }

  /** Feed one event row in order. Duplicate/older persisted seqs are ignored. */
  feed(row: EventRow): SisterFeedResult {
    if (row.seq > 0) {
      if (row.seq <= this.lastSeqValue) return { kind: 'none' }
      this.lastSeqValue = row.seq
    }
    const e = row.event
    if (e.type === 'user-text') {
      this.closeCurrent(row.ts)
      this.cur = {
        id: row.seq,
        question: e.text,
        askedAt: row.ts,
        answer: '',
        state: 'reading',
        firstWordAt: null,
        endedAt: null,
        model: e.model ?? null,
        sources: [],
        unknown: null,
        reading: null,
        steps: [],
        stepsBefore: 0,
        error: null,
        finals: [],
        streaming: new Map(),
        seen: new Set(),
        joined: '',
        snap: null,
        after: false
      }
      return { kind: 'milestone', id: this.cur.id }
    }
    const c = this.cur
    if (!c) return { kind: 'none' }
    if (e.type === 'compaction') {
      const open = openCompaction(c)
      // The CLI repeats its start every 30 s while it compacts: one record a compaction.
      if (e.phase === 'start' && open) return { kind: 'none' }
      c.snap = null
      if (c.endedAt !== null) c.after = true
      if (e.phase === 'start') {
        ;(c.compactions ??= []).push({ id: row.seq, phase: 'start', startedAt: row.ts, endedAt: null })
        return { kind: 'milestone', id: c.id }
      }
      const rec = open ?? { id: row.seq, phase: e.phase, startedAt: row.ts - (e.durationMs ?? 0), endedAt: row.ts }
      if (!open) (c.compactions ??= []).push(rec)
      rec.phase = e.phase
      rec.endedAt = row.ts
      if (e.trigger) rec.trigger = e.trigger
      if (e.preTokens !== undefined) rec.preTokens = e.preTokens
      if (e.postTokens !== undefined) rec.postTokens = e.postTokens
      if (e.durationMs !== undefined) rec.durationMs = e.durationMs
      if (e.phase === 'failed' && e.error) rec.error = e.error.slice(0, 400)
      if (e.overflow) rec.overflow = true
      if (e.phase === 'done') this.compactedAtValue = row.ts
      return { kind: 'milestone', id: c.id }
    }
    // A turn that begins after her answer ended, with no question of his, is no answer (a compaction at rest, whether
    // or not its rows have come yet): what settles or fails in it closes the compaction it ran, never the answer
    // before it. Words or a read in it are her answer going on (the host sent a refused turn again after making
    // room, or tried a failed one again), and the answer's own rules take over.
    if (!c.after && c.endedAt !== null && e.type === 'status' && (e.status === 'running' || e.status === 'starting')) c.after = true
    // A failure that comes once her answer has ended, in no turn of its own (a compact whose harness never
    // started), is not that answer's: it stays as it ended.
    if (!c.after && c.endedAt !== null && (e.type === 'error' || (e.type === 'status' && e.status === 'error'))) return { kind: 'none' }
    if (c.after) {
      if (e.type === 'error') {
        // Its failure is the compaction's: said on its row when it had no outcome yet, and never on her answer. A
        // stop's own line says nothing: the settle after it closes the row as stopped.
        const open = openCompaction(c)
        if (!open || e.stopped) return { kind: 'none' }
        open.phase = 'failed'
        open.endedAt = row.ts
        open.error = e.message.slice(0, 400)
        c.snap = null
        return { kind: 'milestone', id: c.id }
      }
      if (e.type === 'turn-complete' || e.type === 'status') {
        const settles = e.type === 'turn-complete' || !LIVE_STATUSES.has(e.status)
        if (settles && stopCompaction(c, row.ts)) {
          c.snap = null
          return { kind: 'milestone', id: c.id }
        }
        return { kind: 'none' }
      }
      if (e.type === 'assistant-text' || e.type === 'tool-call') c.after = false
    }
    if (e.type === 'assistant-text' && !e.parentCallId) {
      if (!e.text) return { kind: 'none' }
      const wasFirstWord = c.firstWordAt === null
      const wasReading = c.reading !== null || c.state === 'reading'
      const prevJoined = this.answerOf(c)
      c.snap = null
      c.firstWordAt ??= row.ts
      c.reading = null
      if (c.state === 'reading') c.state = 'answering'
      if (e.delta) {
        const key = `${e.msgId ?? ''}:${e.blockIndex ?? 0}`
        const hadKey = c.streaming.has(key)
        const onlyStreamingKey = c.streaming.size === 0 || (c.streaming.size === 1 && hadKey)
        const prevPiece = c.streaming.get(key) ?? ''
        c.streaming.set(key, prevPiece + e.text)
        if (onlyStreamingKey) {
          const sep = !hadKey && c.finals.length > 0 && prevJoined.length > 0 ? '\n\n' : ''
          const appended = sep + e.text
          c.joined = prevJoined + appended
          // First word transitions state reading -> answering and clears `reading`: send full milestone once;
          // subsequent chunks ride compact `sister.delta` frames.
          if (wasFirstWord || wasReading) return { kind: 'milestone', id: c.id }
          return { kind: 'delta', id: c.id, delta: appended, firstWordAt: c.firstWordAt }
        }
        c.joined = null
        const full = this.answerOf(c)
        if (wasFirstWord || wasReading) return { kind: 'milestone', id: c.id }
        return { kind: 'delta', id: c.id, delta: full, firstWordAt: c.firstWordAt, replace: true }
      }
      c.streaming.clear()
      c.finals.push(e.text)
      c.joined = null
      const full = this.answerOf(c)
      // When the harness closes a streamed block with the exact text already streamed, avoid redundant wire traffic.
      if (!wasFirstWord && !wasReading && full === prevJoined) return { kind: 'none' }
      return { kind: 'milestone', id: c.id }
    }
    if (e.type === 'tool-call' && !e.partial && !e.parentCallId && e.name.startsWith(PREFIX)) {
      c.snap = null
      // Filing a page reads nothing: no step and no "Reading"; its row shows under her answer once filed (`made`).
      if (e.name === `${PREFIX}file_page`) {
        if (c.reading === null) return { kind: 'none' }
        c.reading = null
        return { kind: 'milestone', id: c.id }
      }
      c.reading = { name: readingWords(e.name, e.input, this.titleOf), since: row.ts }
      if (e.name === `${PREFIX}cannot_know`) {
        const settle = (e.input as { settle?: unknown } | null)?.settle
        c.unknown = { settle: typeof settle === 'string' ? settle.slice(0, 400) : '' }
      } else addStep(c, e.callId, e.name.slice(PREFIX.length), c.reading.name, e.input, row.ts)
      return { kind: 'milestone', id: c.id }
    }
    if (e.type === 'tool-result' && !e.parentCallId) {
      const sources = sourcesOf(e.output)
      const step = c.steps.find((s) => s.id === e.callId && s.endedAt === null)
      let changed = false
      if (step) {
        changed = true
        step.endedAt = row.ts
        step.failed = e.isError || READ_NOTHING.test(e.output.slice(e.output.indexOf('\n') + 1))
        // The thread a read links to is the one the host says it read; a refused read links to none.
        const thread = step.failed ? undefined : sources.find((s) => s.kind === 'thread')
        if (step.kind === 'thread' && thread) step.thread = { id: thread.id, type: thread.type ?? null }
        if (step.kind === 'find' && !step.failed) step.found = sources.filter((s) => s.kind === 'thread').length
      }
      for (const source of sources) {
        const key = `${source.kind}:${source.id}`
        if (c.seen.has(key)) continue
        c.seen.add(key)
        changed = true
        if (source.kind === 'resource') (c.made ??= []).push(source)
        else c.sources.push(source satisfies SisterSource)
      }
      if (!changed) return { kind: 'none' }
      c.snap = null
      return { kind: 'milestone', id: c.id }
    }
    if (e.type === 'turn-complete') {
      c.snap = null
      c.state = 'done'
      c.endedAt = row.ts
      c.reading = null
      for (const step of c.steps) endStep(step, c)
      stopCompaction(c, row.ts)
      return { kind: 'milestone', id: c.id }
    }
    if (e.type === 'status') {
      if (e.status === 'queued') {
        if (c.state === 'queued') return { kind: 'none' }
        c.snap = null
        c.state = 'queued'
        return { kind: 'milestone', id: c.id }
      }
      if (e.status === 'stopped' && c.state !== 'done') {
        c.snap = null
        c.state = 'stopped'
        c.endedAt = row.ts
        c.reading = null
        for (const step of c.steps) endStep(step, c)
        stopCompaction(c, row.ts)
        return { kind: 'milestone', id: c.id }
      }
      if (e.status === 'error' && c.state !== 'done') {
        c.snap = null
        c.state = 'failed'
        c.endedAt = row.ts
        c.reading = null
        for (const step of c.steps) endStep(step, c)
        stopCompaction(c, row.ts)
        return { kind: 'milestone', id: c.id }
      }
      if ((e.status === 'idle' || e.status === 'done') && c.state !== 'done' && c.state !== 'failed' && c.state !== 'stopped') {
        c.snap = null
        c.state = c.finals.length || c.streaming.size ? 'done' : 'stopped'
        c.endedAt = row.ts
        c.reading = null
        for (const step of c.steps) endStep(step, c)
        stopCompaction(c, row.ts)
        return { kind: 'milestone', id: c.id }
      }
      return { kind: 'none' }
    }
    if (e.type === 'error') {
      c.snap = null
      c.error = e.message.slice(0, 400)
      return { kind: 'milestone', id: c.id }
    }
    return { kind: 'none' }
  }

  /** Reconcile the newest exchange against her live session status (if idle/stopped/error after crash or close). */
  setLive(live: SessionMeta['status'] | null): boolean {
    const c = this.cur
    if (!c) return false
    if (live === null || LIVE_STATUSES.has(live)) return false
    if (c.state === 'reading' || c.state === 'answering') {
      c.snap = null
      const answer = this.answerOf(c)
      c.state = answer ? 'done' : 'stopped'
      c.reading = null
      c.endedAt ??= c.steps.reduce((at, s) => Math.max(at, s.endedAt ?? s.since), c.firstWordAt ?? c.askedAt)
      for (const step of c.steps) endStep(step, c)
      stopCompaction(c, c.endedAt)
      return true
    }
    // At rest with a compaction still open (a host that stopped mid-compaction): it ended with no outcome.
    const open = openCompaction(c)
    if (open && stopCompaction(c, open.startedAt)) {
      c.snap = null
      return true
    }
    return false
  }

  /** All folded exchanges in order, oldest first. */
  exchanges(): SisterExchange[] {
    if (!this.cur) return this.settled.slice()
    return [...this.settled, this.materialize(this.cur)]
  }

  /** The newest exchange snapshot, or null when empty. */
  newest(): SisterExchange | null {
    if (this.cur) return this.materialize(this.cur)
    return this.settled[this.settled.length - 1] ?? null
  }
}

/** Rows of one session, in order, into exchanges, oldest first. `live`: her row's status now. */
export function foldExchanges(rows: readonly EventRow[], live: SessionMeta['status'] | null, titleOf: (id: string) => string | null): SisterExchange[] {
  const folder = new SisterFolder(titleOf)
  for (const row of rows) folder.feed(row)
  folder.setLive(live)
  return folder.exchanges()
}

/** The compaction of this exchange with no outcome yet. */
const openCompaction = (c: Draft): SisterCompaction | undefined => c.compactions?.find((x) => x.phase === 'start')

/** A compaction still open when its turn ended has neither outcome: stopped, as a thread's row says. Whether one was. */
function stopCompaction(c: Draft, at: number): boolean {
  const open = openCompaction(c)
  if (!open) return false
  open.phase = 'stopped'
  open.endedAt = at
  return true
}

/** Her answer's end closes a read still open; a failure or a stop cut it short, and it says so. */
function endStep(step: SisterStep, ex: SisterExchange): void {
  if (step.endedAt !== null || ex.endedAt === null) return
  step.endedAt = ex.endedAt
  if (ex.state === 'failed' || ex.state === 'stopped') step.cut = true
}

/** A read she started: a step, its call's id its key. A call the harness sends again (fuller input) is the same step. */
function addStep(c: Draft, id: string, tool: string, name: string, input: unknown, at: number): void {
  const kind = KIND[tool] ?? 'other'
  const { seq } = (input ?? {}) as { seq?: unknown }
  const step: SisterStep = { id, kind, name, thread: null, since: at, endedAt: null, found: null, failed: false }
  if (kind === 'thread' && typeof seq === 'number') step.around = true
  const i = c.steps.findIndex((s) => s.id === id)
  if (i >= 0) {
    c.steps[i] = { ...step, since: c.steps[i]!.since }
    return
  }
  c.steps.push(step)
  if (c.steps.length > SISTER_STEPS_MAX) {
    c.steps.shift()
    c.stepsBefore++
  }
}
