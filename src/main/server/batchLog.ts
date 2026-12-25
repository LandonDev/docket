import { TIMELINE_LINE_MAX, TIMELINE_PAGE, TIMELINE_PAGE_MAX, fitLine, type BatchTimeline as TimelinePage } from '@shared/contract-batch'
import { LOG_SAID_CHARS, type BatchLog as LogPage, type LogEntry } from '@shared/contract-log'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { HTML_RENDER_TOOL_NAME } from '@shared/htmlRenderReference'
import { mergePage } from './batchTimeline'
import type { Store } from './db'

/**
 * A master's work log (`batch.log`, contract-log.ts): its timeline
 * (batchTimeline.ts) with the lines only the log holds. The master works as
 * it always did; this file reads what it wrote.
 *
 * The lines come from the master's own rows, one at a time as they are
 * appended (`row`) and, for the turns that ended before a host kept them,
 * from the stored rows a stretch at a time on the reader worker (`fill`).
 * Both walk the rows through one rule (`logStep`), and a line is kept once
 * by its receipt, so a row read twice writes one line:
 *
 * - `said`: the turn's closing words. The last text the master wrote counts
 *   when nothing but quiet tools followed it (a status, its notes, a
 *   decision, its task list): words then work are narration, and a turn that
 *   only posted a status or said nothing writes no line.
 * - `asked`: a question or an approval opened; closed when answered, and
 *   dropped when the host answered it itself (it never waited on him).
 * - `page`: an `html_render` call answered with a page.
 *
 * `need` comes from the batch engine (a Needs you item raised or cleared)
 * and `plan` from the run plan's record. The lines live in `batch_log`, a
 * table of their own: `batch.timeline`, the master's news and the phone read
 * `batch_timeline` and never see them.
 */

/** Where a master's fill stands (the settings table): the row it has read through, or `done`. */
export const LOG_FILL_PREFIX = 'batchLogFill:'
/** How many rows of a master's log one read of the fill spans. */
export const LOG_FILL_SPAN = 20_000
/** The most log lines one page reads beside its timeline entries. */
const LOG_FACTS_MAX = 400

/** A row as the log reads it: the few fields its rule needs, from a stored row or its slim projection. */
export type LogRow = {
  seq: number
  ts: number
  type: string
  text?: string
  delta?: boolean
  name?: string
  callId?: string
  partial?: boolean
  isError?: boolean
  requestId?: string
  auto?: boolean
  title?: string
  output?: string
  /** an in-harness subagent's row, never the master's own words */
  sub?: boolean
}

/** The rows the fill reads, and the projection it reads them through: a tool's output is kept only where it names a page. */
export const LOG_ROWS_SQL = `json_extract(payload, '$.type') IN ('assistant-text', 'turn-complete', 'question-request', 'question-resolved', 'approval-request', 'approval-resolved') OR (json_extract(payload, '$.type') = 'tool-call' AND json_extract(payload, '$.partial') IS NOT 1) OR (json_extract(payload, '$.type') = 'tool-result' AND json_extract(payload, '$.output') LIKE '%pageId%')`
export const LOG_PAYLOAD_SQL = `json_object('type', json_extract(payload, '$.type'), 'text', substr(json_extract(payload, '$.text'), 1, 2400), 'delta', json_extract(payload, '$.delta'), 'name', json_extract(payload, '$.name'), 'callId', json_extract(payload, '$.callId'), 'isError', json_extract(payload, '$.isError'), 'requestId', json_extract(payload, '$.requestId'), 'auto', json_extract(payload, '$.auto'), 'title', coalesce(json_extract(payload, '$.title'), json_extract(payload, '$.input.title'), json_extract(payload, '$.questions[0].question'), json_extract(payload, '$.toolName')), 'output', CASE WHEN json_extract(payload, '$.type') = 'tool-result' THEN substr(json_extract(payload, '$.output'), 1, 4000) END, 'sub', json_extract(payload, '$.parentCallId') IS NOT NULL)`

/** A stored row as the log reads it. */
export function logRow(row: EventRow): LogRow | null {
  const e = row.event as AgentEvent & Record<string, unknown>
  const at = { seq: row.seq, ts: row.ts, type: e.type, ...(typeof e.parentCallId === 'string' ? { sub: true } : {}) }
  switch (e.type) {
    case 'assistant-text':
      return { ...at, text: e.text, delta: e.delta }
    case 'tool-call':
      return e.partial ? null : { ...at, name: e.name, callId: e.callId, title: titleOf(e.input) }
    case 'tool-result':
      return { ...at, callId: e.callId, isError: e.isError, output: e.output }
    case 'question-request':
      return { ...at, requestId: e.requestId, title: e.questions[0]?.question }
    case 'approval-request':
      return { ...at, requestId: e.requestId, title: e.title ?? e.toolName }
    case 'question-resolved':
      return { ...at, requestId: e.requestId }
    case 'approval-resolved':
      return { ...at, requestId: e.requestId, auto: e.auto }
    case 'turn-complete':
      return at
    default:
      return null
  }
}

const titleOf = (input: unknown): string | undefined => {
  const title = typeof input === 'object' && input !== null ? (input as { title?: unknown }).title : undefined
  return typeof title === 'string' ? title : undefined
}

/** A projected row (LOG_PAYLOAD_SQL) as the log reads it: SQLite's 1 and 0 are its booleans. */
const slimRow = (row: EventRow): LogRow => {
  const e = row.event as unknown as Record<string, unknown>
  const text = (key: string): string | undefined => (typeof e[key] === 'string' ? (e[key] as string) : undefined)
  return { seq: row.seq, ts: row.ts, type: String(e.type), text: text('text'), delta: !!e.delta, name: text('name'), callId: text('callId'), isError: !!e.isError, requestId: text('requestId'), auto: !!e.auto, title: text('title'), output: text('output'), sub: !!e.sub }
}

/** A tool's own name, whatever its harness prefixed it with (`mcp__app__post_status`, `app.post_status`). */
const shortName = (name: string): string => name.replace(/^mcp__[^_]+(?:__)?/, '').replace(/^.*\./, '')

/** Tools that follow a master's closing words without making them narration: it says what it has to say, then keeps its own records. */
const QUIET_TOOLS = new Set(['post_status', 'update_notes', 'note_decision', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'TodoWrite', 'update_plan'])

/** The master's words as a line holds them: markdown's marks taken off (a table's rows and a code block dropped, a
 *  list's and a quote's marks), each line's spaces folded, blank lines dropped. */
export function plainWords(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/^\s*\|.*$/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)]|>)\s+/gm, '')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, '$1')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

/** The first LOG_SAID_CHARS characters of the words, cut at a word; `more` when something was cut. */
export function saidText(markdown: string): { text: string; more: boolean } {
  const words = plainWords(markdown)
  if (words.length <= LOG_SAID_CHARS) return { text: words, more: false }
  const cut = words.slice(0, LOG_SAID_CHARS - 1)
  const space = cut.search(/\s\S*$/)
  return { text: `${(space > LOG_SAID_CHARS / 2 ? cut.slice(0, space) : cut).trimEnd()}…`, more: true }
}

/** What the rule keeps of a master's turn between its rows. */
export type TurnState = {
  /** The last words the master wrote this turn, while nothing but quiet tools has followed them. */
  words: { seq: number; ts: number; text: string; streaming: boolean } | null
  /** Pages being rendered: the call's id and the title it gave. */
  pages: Map<string, string>
}
export const freshTurn = (): TurnState => ({ words: null, pages: new Map() })

/** What one row does to the log: a line to keep (by its receipt), a card answered, or a card that never waited. */
export type LogStep = { add: LogEntry; ref: string } | { close: string; at: number } | { drop: string }

const PAGE_ID = /\\*"pageId\\*"\s*:\s*\\*"([A-Za-z0-9_-]+)/

/** One row of a master's log, read in order: the turn's state moves, and what the log gains or changes is answered. */
export function logStep(state: TurnState, row: LogRow): LogStep[] {
  if (row.sub) return []
  switch (row.type) {
    case 'assistant-text': {
      const text = row.text ?? ''
      // A streamed block arrives in pieces, then (from some harnesses) once whole: the whole one replaces the pieces.
      const joins = row.delta && state.words?.streaming
      const next = joins ? state.words!.text + text : text
      if (next.trim()) state.words = { seq: joins ? state.words!.seq : row.seq, ts: row.ts, text: next, streaming: !!row.delta }
      return []
    }
    case 'tool-call': {
      const name = shortName(row.name ?? '')
      if (name === HTML_RENDER_TOOL_NAME && row.callId) state.pages.set(row.callId, row.title ?? '')
      if (!QUIET_TOOLS.has(name)) state.words = null
      return []
    }
    case 'tool-result': {
      if (!row.callId || !state.pages.has(row.callId)) return []
      const title = state.pages.get(row.callId) ?? ''
      state.pages.delete(row.callId)
      const pageId = row.isError ? undefined : PAGE_ID.exec(row.output ?? '')?.[1]
      return pageId ? [{ add: { kind: 'page', at: row.ts, title, pageId, seq: row.seq }, ref: String(row.seq) }] : []
    }
    case 'question-request':
    case 'approval-request':
      return row.requestId ? [{ add: { kind: 'asked', at: row.ts, text: row.title ?? '', requestId: row.requestId, seq: row.seq }, ref: row.requestId }] : []
    case 'question-resolved':
      return row.requestId ? [{ close: row.requestId, at: row.ts }] : []
    case 'approval-resolved':
      // Answered by the host's own rule (Away, full access, a timeout): the card never waited on him.
      return row.requestId ? [row.auto ? { drop: row.requestId } : { close: row.requestId, at: row.ts }] : []
    case 'turn-complete': {
      const words = state.words
      state.words = null
      state.pages.clear()
      if (!words) return []
      const { text, more } = saidText(words.text)
      return text ? [{ add: { kind: 'said', at: words.ts, text, seq: words.seq, ...(more ? { more: true as const } : {}) }, ref: String(words.seq) }] : []
    }
    default:
      return []
  }
}

export interface BatchLogDeps {
  store: Pick<Store, 'addLogFact' | 'logFacts' | 'closeLogAsk' | 'dropLogFact' | 'readRows' | 'lastSeq' | 'getSetting' | 'setSetting'>
  meta(sessionId: string): SessionMeta | null
  /** The master's timeline page: every line `batch.timeline` answers. */
  timeline: { page(masterId: string, before?: number, limit?: number): Promise<TimelinePage> }
  /** Every row as it is appended (registry.onEvent). */
  onEvent?(listener: (row: EventRow) => void): () => void
  now?: () => number
}

export class BatchLog {
  private readonly turns = new Map<string, TurnState>()
  private readonly fills = new Map<string, Promise<void>>()
  private readonly now: () => number
  private detach: (() => void) | null = null

  constructor(private readonly deps: BatchLogDeps) {
    this.now = deps.now ?? Date.now
  }

  /** Follow the registry: a master's rows become lines as they are written. */
  attach(): () => void {
    if (this.detach) return this.detach
    const off = this.deps.onEvent?.((row) => this.row(row))
    this.detach = () => {
      off?.()
      this.detach = null
    }
    return this.detach
  }

  /** A row of a thread here: a master's own is read for its log. */
  row(row: EventRow): void {
    const read = logRow(row)
    if (!read) return
    const meta = this.deps.meta(row.sessionId)
    if (!meta?.isMaster || meta.parentId) return
    let turn = this.turns.get(meta.id)
    if (!turn) this.turns.set(meta.id, (turn = freshTurn()))
    this.take(meta.id, logStep(turn, read))
  }

  /** The master raised a Needs you item (`on`), or one was cleared. A cleared item's line carries the title it was raised with. */
  need(masterId: string, id: string, on: boolean, title = ''): void {
    const raised = on ? title : this.titleOfNeed(masterId, id)
    this.add(masterId, { kind: 'need', at: this.now(), text: raised, needId: id, on }, on ? id : `${id}:cleared`)
  }

  /** A run plan was proposed, or started (the run plan's own record calls this as it changes). */
  plan(masterId: string, plan: { planId: string; state: 'proposed' | 'started'; title?: string }): void {
    this.add(masterId, { kind: 'plan', at: this.now(), planId: plan.planId, planState: plan.state, ...(plan.title ? { title: plan.title } : {}) }, `${plan.planId}:${plan.state}`)
  }

  private titleOfNeed(masterId: string, id: string): string {
    for (const fact of this.deps.store.logFacts(masterId, Number.MAX_SAFE_INTEGER, 0, LOG_FACTS_MAX)) {
      const entry = parse(fact.payload)
      if (entry?.kind === 'need' && entry.needId === id && entry.on) return entry.text ?? ''
    }
    return ''
  }

  private take(masterId: string, steps: readonly LogStep[]): void {
    for (const step of steps) {
      if ('add' in step) this.add(masterId, step.add, step.ref)
      else if ('close' in step) this.deps.store.closeLogAsk(masterId, step.close, step.at)
      else this.deps.store.dropLogFact(masterId, 'asked', step.drop)
    }
  }

  /** A line is kept once by its receipt. A title is held to one line; a `said` line's words are already cut. */
  private add(masterId: string, entry: LogEntry, ref: string): void {
    const line: LogEntry = {
      ...entry,
      ...(entry.text !== undefined && entry.kind !== 'said' ? { text: fitLine(entry.text, TIMELINE_LINE_MAX) } : {}),
      ...(entry.title !== undefined ? { title: fitLine(entry.title, TIMELINE_LINE_MAX) } : {})
    }
    this.deps.store.addLogFact(masterId, line.at, line.kind, ref, JSON.stringify(line))
  }

  /**
   * One page of the master's log, newest first, older than `before`: the timeline's page with the log's own lines of
   * the same stretch among them. The first page of a master whose older turns were never read starts the fill and
   * says so (`filling`); the answer never waits for it.
   */
  async page(masterId: string, before?: number, limit = TIMELINE_PAGE): Promise<LogPage> {
    const n = Math.max(1, Math.min(TIMELINE_PAGE_MAX, Math.floor(limit)))
    const master = this.deps.meta(masterId)
    const filling = !!master?.isMaster && this.fill(masterId) !== null
    const base = await this.deps.timeline.page(masterId, before, n)
    // The timeline's page holds everything from its `before` up: the log's lines of that stretch join it.
    const facts = this.deps.store.logFacts(masterId, before ?? Number.MAX_SAFE_INTEGER, base.before ?? 0, LOG_FACTS_MAX)
    const lines = facts.flatMap((fact) => parse(fact.payload) ?? [])
    const full = [...(base.before !== null ? [base.before - 1] : []), ...(facts.length >= LOG_FACTS_MAX ? [facts[facts.length - 1].at] : [])]
    const merged = mergePage([...(base.entries as LogEntry[]), ...lines] as never, Number.MAX_SAFE_INTEGER, full)
    return { ...base, entries: merged.entries as LogEntry[], before: merged.before, ...(filling ? { filling: true as const } : {}) }
  }

  /**
   * Read the master's stored rows into the lines its older turns never got: oldest first, LOG_FILL_SPAN rows a read
   * on the reader worker, the place kept after each so a host that stops goes on from there. Rows written while it
   * runs are the live rule's; a row both read writes one line. Null once the master is filled, else the fill.
   */
  fill(masterId: string): Promise<void> | null {
    const store = this.deps.store
    const key = LOG_FILL_PREFIX + masterId
    const held = store.getSetting(key)
    if (held === 'done') return null
    const running = this.fills.get(masterId)
    if (running) return running
    const top = store.lastSeq(masterId)
    const run = (async () => {
      const turn = freshTurn()
      for (let from = Number(held) || 0; from < top; from += LOG_FILL_SPAN) {
        const through = Math.min(top, from + LOG_FILL_SPAN)
        const rows = await store.readRows(masterId, { afterSeq: from, throughSeq: through, limit: -1, whereSql: LOG_ROWS_SQL, payloadSql: LOG_PAYLOAD_SQL, read: 'batch-log' })
        for (const row of rows) this.take(masterId, logStep(turn, slimRow(row)))
        // A turn open at a stretch's end is read again from its start by a fill that resumes: the place kept is
        // before the words it still holds.
        store.setSetting(key, String(turn.words ? Math.min(through, turn.words.seq - 1) : through))
      }
      store.setSetting(key, 'done')
    })()
    const settled = run.catch(() => {}).finally(() => this.fills.delete(masterId))
    this.fills.set(masterId, settled)
    return settled
  }
}

const parse = (payload: string): LogEntry | null => {
  try {
    return JSON.parse(payload) as LogEntry
  } catch {
    return null
  }
}
