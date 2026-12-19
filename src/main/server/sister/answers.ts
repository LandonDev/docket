import type { SisterExchange } from '@shared/contract-sister'
import type { EventRow, SessionMeta } from '@shared/events'
import { SISTER_SERVER, sourcesOf, type SisterSource } from '@shared/sister'

/**
 * Her answers as exchanges, folded from her own rows (docs/agents/sister.md): his question is a `user-text` row, her
 * answer the assistant text after it, and what she read the host's `<sources>` line on each of her tool results,
 * never her words. No new event type and no table: the rows are her session's own.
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

type Draft = SisterExchange & { blocks: Map<string, string>; order: string[]; seen: Set<string>; anon: number }

/** Rows of one session, in order, into exchanges, oldest first. `live`: her row's status now. */
export function foldExchanges(rows: readonly EventRow[], live: SessionMeta['status'] | null, titleOf: (id: string) => string | null): SisterExchange[] {
  const out: SisterExchange[] = []
  let cur: Draft | null = null
  const close = (): void => {
    if (!cur) return
    const { blocks, order, seen: _seen, anon: _anon, ...ex } = cur
    out.push({ ...ex, answer: order.map((k) => blocks.get(k) ?? '').filter(Boolean).join('\n\n') })
    cur = null
  }
  for (const row of rows) {
    const e = row.event
    if (e.type === 'user-text') {
      close()
      cur = {
        id: row.seq, question: e.text, askedAt: row.ts, answer: '', state: 'reading', firstWordAt: null, endedAt: null, model: e.model ?? null,
        sources: [], unknown: null, reading: null, error: null, blocks: new Map(), order: [], seen: new Set(), anon: 0
      }
      continue
    }
    if (!cur) continue
    const c: Draft = cur
    if (e.type === 'assistant-text' && !e.parentCallId) {
      if (!e.text) continue
      const key = e.msgId !== undefined ? `${e.msgId}:${e.blockIndex ?? 0}` : `#${e.delta ? c.anon : ++c.anon}`
      if (!c.blocks.has(key)) c.order.push(key)
      c.blocks.set(key, e.delta ? (c.blocks.get(key) ?? '') + e.text : e.text)
      c.firstWordAt ??= row.ts
      c.reading = null
      if (c.state === 'reading') c.state = 'answering'
    } else if (e.type === 'tool-call' && !e.partial && !e.parentCallId && e.name.startsWith(PREFIX)) {
      c.reading = { name: readingWords(e.name, e.input, titleOf), since: row.ts }
      if (e.name === `${PREFIX}cannot_know`) {
        const settle = (e.input as { settle?: unknown } | null)?.settle
        c.unknown = { settle: typeof settle === 'string' ? settle.slice(0, 400) : '' }
      }
    } else if (e.type === 'tool-result' && !e.parentCallId) {
      for (const source of sourcesOf(e.output)) {
        const key = `${source.kind}:${source.id}`
        if (c.seen.has(key)) continue
        c.seen.add(key)
        c.sources.push(source satisfies SisterSource)
      }
    } else if (e.type === 'turn-complete') {
      c.state = 'done'
      c.endedAt = row.ts
      c.reading = null
    } else if (e.type === 'status') {
      if (e.status === 'queued') c.state = 'queued'
      else if (e.status === 'stopped' && c.state !== 'done') {
        c.state = 'stopped'
        c.endedAt = row.ts
        c.reading = null
      } else if (e.status === 'error' && c.state !== 'done') {
        c.state = 'failed'
        c.endedAt = row.ts
        c.reading = null
      } else if ((e.status === 'idle' || e.status === 'done') && c.state !== 'done' && c.state !== 'failed' && c.state !== 'stopped') {
        c.state = c.blocks.size ? 'done' : 'stopped'
        c.endedAt = row.ts
        c.reading = null
      }
    } else if (e.type === 'error') {
      c.error = e.message.slice(0, 400)
    }
  }
  close()
  // The newest exchange of a sister that is not at work has ended, whatever its last row says.
  const last = out[out.length - 1]
  if (last && (last.state === 'reading' || last.state === 'answering') && live !== null && !['starting', 'running', 'waiting', 'queued'].includes(live)) {
    last.state = last.answer ? 'done' : 'stopped'
    last.reading = null
  }
  return out
}
