import { awayKindOfSession, type AwayKind } from '@shared/away'
import {
  fitLine,
  TIMELINE_LINE_MAX,
  TIMELINE_MESSAGE_CHARS,
  TIMELINE_PAGE,
  TIMELINE_PAGE_MAX,
  type AwayStretch,
  type BatchStep,
  type BatchTimeline as TimelinePage,
  type TimelineEntry
} from '@shared/contract-batch'
import { writtenByOwner, type EventRow, type FailureKind, type SessionMeta } from '@shared/events'
import type { Store } from './db'

/**
 * A master's timeline (`batch.timeline`, contract-batch.ts): its status
 * updates in its own words, and what happened between them. Two sources,
 * each read by key, never a scan of every thread's rows:
 *
 * - the master's own rows (by its session id): its `status-update` rows
 *   (sessions.ts appends one per change of its notes' State line) and his
 *   messages to it (a `user-text` row its author stamp says is his);
 * - the `batch_timeline` table (by master id): the facts this module
 *   records as they happen, from the registry's metas (a batch thread
 *   started, errored, stopped on a usage limit), from the engine (a
 *   landing, a step that began or ended; batch.ts) and from Away (a flip of
 *   the master's kind, kept once for the host as master '').
 *
 * A page is newest first, `limit` long at most, and never ends inside one
 * millisecond a source may hold more of: the answer's `before` asks for the
 * rest.
 */

/** The most rows one millisecond is read to (a page that would split it reads it whole). */
const TIMELINE_MS_MAX = 1_000


/** A failure that stops a thread on a usage limit (failureKind.ts). */
const LIMITS = new Set<FailureKind>(['rate_limited', 'quota'])

/** The master's rows the timeline reads: its status updates (a cleared one is none) and the messages its author stamp says are his. */
export const TIMELINE_ROWS_SQL = `(json_extract(payload, '$.type') = 'status-update' AND json_extract(payload, '$.line') != '') OR (json_extract(payload, '$.type') = 'user-text' AND (json_extract(payload, '$.by.kind') = 'owner' OR (json_extract(payload, '$.by.kind') = 'key' AND json_extract(payload, '$.by.owner') = 1)))`

export interface BatchTimelineDeps {
  store: Pick<Store, 'addBatchFact' | 'hasBatchFact' | 'batchFacts' | 'awayFlips'>
  meta(sessionId: string): SessionMeta | null
  /** The master's TIMELINE_ROWS_SQL rows older than `before` and not before `since`, newest first, `limit` at most (off the loop). */
  readMasterRows(masterId: string, before: number, limit: number, since?: number): Promise<EventRow[]>
  onMeta?(listener: (meta: SessionMeta) => void): () => void
  now?: () => number
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** His message as the timeline keeps it: one line, its first TIMELINE_MESSAGE_CHARS characters. */
export const messageLine = (text: string): string => {
  const line = oneLine(text)
  return line.length <= TIMELINE_MESSAGE_CHARS ? line : `${line.slice(0, TIMELINE_MESSAGE_CHARS - 1)}…`
}

/** A master's rows as timeline entries (a row of another type, or a message not his, is none). */
export function rowEntry(row: EventRow): TimelineEntry | null {
  const e = row.event
  if (e.type === 'status-update') return e.line ? { kind: 'status', at: row.ts, text: e.line } : null
  if (e.type === 'user-text' && e.by && writtenByOwner(e.by)) return { kind: 'message', at: row.ts, text: messageLine(e.text) }
  return null
}

/**
 * One page from the sources, each read newest first and `limit` long: a
 * source that filled its limit may hold more at or past the oldest time it
 * read (`full`, one time per such source), so the page stops above that
 * time and its `before` reads on from it.
 */
export function mergePage(entries: readonly TimelineEntry[], limit: number, full: readonly number[] = []): TimelinePage & { overflow?: number } {
  const merged = [...entries].sort((a, b) => b.at - a.at)
  let cut = Math.max(-Infinity, ...full)
  let page = merged.filter((e) => e.at > cut)
  if (page.length > limit) {
    const last = page[limit - 1].at
    const above = page.filter((e) => e.at > last)
    cut = last
    page = above
  }
  // One millisecond holds more than a page: the caller reads that millisecond whole.
  if (page.length === 0 && merged.length > 0) return { entries: [], before: merged[0].at, overflow: merged[0].at }
  return { entries: page, before: cut === -Infinity ? null : cut + 1 }
}

export class BatchTimeline {
  /** what each batch thread was last seen as: a change from it is a fact */
  private readonly seen = new Map<string, { status: SessionMeta['status']; limited: boolean }>()
  private readonly now: () => number
  private detach: (() => void) | null = null

  constructor(private readonly deps: BatchTimelineDeps) {
    this.now = deps.now ?? Date.now
  }

  /** Follow the registry: a batch thread's first sight, its error, its limit. */
  attach(): () => void {
    if (this.detach) return this.detach
    const off = this.deps.onMeta?.((meta) => this.child(meta))
    this.detach = () => {
      off?.()
      this.detach = null
    }
    return this.detach
  }

  /** A batch thread's meta: first seen (started, once per master and
   *  thread, at its creation), errored, or stopped on a usage limit. */
  child(meta: SessionMeta): void {
    const masterId = meta.masterId
    if (!masterId || meta.parentId) return
    const prev = this.seen.get(meta.id)
    const limited = !!meta.failure && LIMITS.has(meta.failure.kind)
    this.seen.set(meta.id, { status: meta.status, limited })
    const who = { sessionId: meta.id, title: meta.title }
    if (!prev) {
      // A thread older than its master joined by adoption: it starts in the batch now.
      const since = this.deps.meta(masterId)?.createdAt ?? 0
      if (!this.deps.store.hasBatchFact(masterId, 'started', meta.id)) this.add(masterId, { kind: 'started', at: meta.createdAt >= since ? meta.createdAt : this.now(), ...who })
      return
    }
    const summary = meta.failure?.summary ? { text: meta.failure.summary } : {}
    if (limited && !prev.limited) this.add(masterId, { kind: 'limited', at: this.now(), ...who, ...summary })
    else if (meta.status === 'error' && prev.status !== 'error' && !limited) this.add(masterId, { kind: 'errored', at: this.now(), ...who, ...summary })
  }

  /** A batch thread's branch landed (batch.ts record). */
  landed(masterId: string, sessionId: string, title: string): void {
    this.add(masterId, { kind: 'landed', at: this.now(), sessionId, title })
  }

  /** A step began, passed or failed (batch.ts begin and end); the land step's are its landings. */
  step(masterId: string, step: BatchStep): void {
    if (step.kind === 'land' || step.status === 'pending' || (step.status === 'skipped' && step.startedAt === undefined)) return
    this.add(masterId, {
      kind: 'step',
      at: step.at ?? this.now(),
      stepId: step.id,
      title: step.name,
      stepStatus: step.status,
      ...(step.detail ? { text: step.detail } : {})
    })
  }

  /** An expected time moved enough to say (eta/host.ts): the thread's, or the batch's with no thread named. */
  eta(masterId: string, move: Pick<TimelineEntry, 'at' | 'sessionId' | 'title' | 'eta' | 'was' | 'why' | 'text'>): void {
    this.add(masterId, { kind: 'eta', ...move })
  }

  /** Away turned on or off for a kind of thread: the host's own fact, in the timeline of every master of that kind. */
  away(kind: AwayKind, on: boolean): void {
    this.add('', { kind: 'away', at: this.now(), text: kind, on })
  }

  /** One page of the master's timeline, newest first, older than `before`. */
  async page(masterId: string, before?: number, limit = TIMELINE_PAGE): Promise<TimelinePage> {
    const n = Math.max(1, Math.min(TIMELINE_PAGE_MAX, Math.floor(limit)))
    const until = before ?? this.now() + 1
    const master = this.deps.meta(masterId)
    const kind = awayKindOfSession(master)
    const read = async (until: number, since: number, limit: number) => {
      const rows = await this.deps.readMasterRows(masterId, until, limit, since)
      const facts = this.deps.store.batchFacts(masterId, until, since, limit, kind)
      const entries = [
        ...rows.flatMap((row) => rowEntry(row) ?? []),
        ...facts.flatMap((f): TimelineEntry[] => {
          try {
            const entry = JSON.parse(f.payload) as TimelineEntry
            return [entry.kind === 'away' ? { kind: 'away', at: entry.at, on: !!entry.on } : entry]
          } catch {
            return []
          }
        })
      ]
      const full = [...(rows.length >= limit ? [rows[rows.length - 1].ts] : []), ...(facts.length >= limit ? [facts[facts.length - 1].at] : [])]
      return { entries, full }
    }
    const first = await read(until, master?.createdAt ?? 0, n)
    const page = mergePage(first.entries, n, first.full)
    const away = this.awayStretch(kind)
    if (page.overflow === undefined) return { entries: page.entries, before: page.before, away }
    // More than a page in one millisecond: that millisecond whole, then on below it.
    const ms = await read(page.overflow + 1, page.overflow, TIMELINE_MS_MAX)
    return { entries: ms.entries.sort((a, b) => b.at - a.at), before: page.overflow, away }
  }

  /** His newest stretch away for a kind: the newest flip on, and the flip off after it, if any (the host writes a kind's flips alternating). */
  awayStretch(kind: AwayKind): AwayStretch | null {
    let until: number | null = null
    for (const flip of this.deps.store.awayFlips(kind, 2)) {
      let on: boolean
      try {
        on = !!(JSON.parse(flip.payload) as TimelineEntry).on
      } catch {
        continue
      }
      if (on) return { since: flip.at, until }
      until = flip.at
    }
    return null
  }

  /** A fact is one line: its text and title held to TIMELINE_LINE_MAX at a word. */
  private add(masterId: string, entry: TimelineEntry): void {
    const line: TimelineEntry = {
      ...entry,
      ...(entry.text !== undefined ? { text: fitLine(entry.text, TIMELINE_LINE_MAX) } : {}),
      ...(entry.title !== undefined ? { title: fitLine(entry.title, TIMELINE_LINE_MAX) } : {})
    }
    this.deps.store.addBatchFact(masterId, line.at, line.kind, line.sessionId ?? null, JSON.stringify(line))
  }
}

/** The timeline over this host's registry and store, as server/index.ts wires it. Call `attach()` to follow. */
export function hostBatchTimeline(
  registry: { get(id: string): SessionMeta | null; onMeta(listener: (meta: SessionMeta) => void): () => void },
  store: Pick<Store, 'addBatchFact' | 'hasBatchFact' | 'batchFacts' | 'awayFlips' | 'readRows'>
): BatchTimeline {
  return new BatchTimeline({
    store,
    meta: (id) => registry.get(id),
    readMasterRows: (masterId, before, limit, since = 0) =>
      store.readRows(masterId, { afterSeq: 0, limit, newest: true, whereSql: `ts < ${Math.floor(before)} AND ts >= ${Math.floor(since)} AND (${TIMELINE_ROWS_SQL})` }),
    onMeta: (listener) => registry.onMeta(listener)
  })
}
