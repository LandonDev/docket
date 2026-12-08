import { kindOf, minutesIn, stripEstimate } from './kinds'
import type { Trace } from './replay'
import { reviewRound } from './track'

/**
 * A trace with nothing of its thread's words left in it, for the replay
 * fixture: a task's name becomes its kind (and the estimate it ends with), a
 * status line its round, ids go.
 * It folds to the same track, since the fold reads a name only for its kind
 * (track.ts).
 */
/** A task's name as its kind, keeping the estimate any of its names ends with. */
function packName(name: string, ...names: unknown[]): string {
  const minutes = names.map(minutesIn).find((m) => m !== null)
  return `${kindOf(stripEstimate(name))}${minutes ? ` (${minutes}m)` : ''}`
}

/** When the work last showed life before a status (track.ts `strideOf`), where the row carries it. */
const prev = (at: unknown): { prev?: number } => (typeof at === 'number' ? { prev: at } : {})

export function packTrace(trace: Trace): Trace {
  const calls = new Map<string, string>()
  const call = (id: unknown): string => {
    const key = String(id)
    if (!calls.has(key)) calls.set(key, `c${calls.size}`)
    return calls.get(key)!
  }
  const item = (t: unknown): unknown => {
    const it = (t ?? {}) as { status?: string; activeForm?: string; content?: string; step?: string }
    return { status: it.status, content: packName(String(it.activeForm ?? it.content ?? it.step ?? ''), it.content, it.step, it.activeForm) }
  }
  const events = trace.events.flatMap(([ts, e]): Trace['events'] => {
    switch (e.type) {
      case 'user-text':
        return [[ts, { type: 'user-text', chars: e.chars, asks: e.asks ? 1 : 0, noLimit: e.noLimit ? 1 : 0, capped: e.capped ? 1 : 0, ...(e.newPass !== null && e.newPass !== undefined ? { newPass: e.newPass } : {}) }]]
      case 'status':
        return [[ts, { type: 'status', status: e.status, ...prev(e.prev) }]]
      case 'turn-complete':
        return [[ts, { type: 'turn-complete' }]]
      case 'status-update': {
        // A status line is kept as the round it names, or that the review is over: nothing else of it is read.
        const said = reviewRound(String(e.line ?? ''))
        if (!said) return []
        return [[ts, { type: 'status-update', line: said === 'over' ? 'Reviewed and ready to merge' : said.round === null ? 'In review' : `review round ${said.round}${said.cap ? ` of ${said.cap}` : ''}` }]]
      }
      case 'tool-result': {
        const n = /#(\d+)/.exec(String(e.output ?? ''))
        const ok = /^\s*(merged|landed|fast-forward)/i.test(String(e.output ?? ''))
        return [[ts, { type: 'tool-result', callId: call(e.callId), output: n ? `#${n[1]}` : ok ? 'merged' : '' }]]
      }
      case 'tool-call': {
        const name = String(e.name)
        const input = (e.input ?? {}) as Record<string, unknown>
        if (name.endsWith('merge_branch')) return [[ts, { type: 'tool-call', callId: call(e.callId), name: 'merge_branch' }]]
        if (name === 'TodoWrite' || name === 'update_plan') {
          let items = name === 'TodoWrite' ? input.todos : input.plan
          if (typeof items === 'string') {
            try {
              items = JSON.parse(items)
            } catch {
              items = null
            }
          }
          const list = Array.isArray(items) ? items.map(item) : []
          return [[ts, { type: 'tool-call', callId: call(e.callId), name, input: name === 'TodoWrite' ? { todos: list } : { plan: list } }]]
        }
        const said = input.activeForm ?? input.subject
        return [
          [
            ts,
            {
              type: 'tool-call',
              callId: call(e.callId),
              name,
              input: {
                ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
                ...(input.status !== undefined ? { status: input.status } : {}),
                ...(said !== undefined ? { subject: packName(String(said), input.subject, input.activeForm) } : {})
              }
            }
          ]
        ]
      }
      default:
        return []
    }
  })
  return { model: trace.model, ...(trace.reasoning ? { reasoning: trace.reasoning } : {}), ...(trace.words && trace.words > 1 ? { words: trace.words, ...(trace.wordsAt ? { wordsAt: trace.wordsAt } : {}) } : {}), type: trace.type, createdAt: trace.createdAt, reviews: trace.reviews, events }
}
