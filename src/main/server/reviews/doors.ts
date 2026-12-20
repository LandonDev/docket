import { METHOD_CAPABILITY } from '@shared/capabilities'
import { isReviewSeat } from './seats'

/*
 * The socket's doors on a review seat (docs/agents/reviews.md "Safety"). A seat is the engine's: a thread's
 * shell, a tool or another computer on this host's socket may read it but never steer, stop, archive, move or
 * restart it. Only his press does (`needClearRefusal`: his window on this computer, or his own client key).
 */

/**
 * The methods that may change a session: every contract method but the reads, and but the app bridge's and the Mac
 * bridge's own (`app.*`, `mac.*`, which `bridgeCallRefusal` judges by the calling thread's own token). Built from the
 * capability table, so a new method that names a session is guarded the day it is added.
 */
export const SEAT_GUARDED: ReadonlySet<string> = new Set(
  (Object.entries(METHOD_CAPABILITY) as [string, string][]).filter(([method, cap]) => cap !== 'read' && !method.startsWith('app.') && !method.startsWith('mac.')).map(([method]) => method)
)

export const SEAT_DOOR_REFUSAL = 'forbidden: that thread is a reviewer the host runs for a review; only the owner may act on it, from a window of his'

/** Every thread id a request's params name: `sessionId`, `ids`, `items[].sessionId`, `targets`. */
export function idsOf(params: unknown): string[] {
  const p = (params ?? {}) as Record<string, unknown>
  const out: string[] = []
  const take = (v: unknown): void => {
    if (typeof v === 'string') out.push(v)
  }
  for (const key of ['sessionId', 'id', 'agentId', 'parentId', 'thread', 'threadId', 'target', 'childSessionId', 'from', 'to']) take(p[key])
  for (const key of ['ids', 'sessionIds', 'targets']) if (Array.isArray(p[key])) for (const v of p[key] as unknown[]) take(v)
  if (Array.isArray(p.items)) for (const item of p.items as unknown[]) take((item as { sessionId?: unknown } | null)?.sessionId)
  return out
}

/** Why the socket refuses this request on a seat, or null. `pressRefusal`: null when the socket is his press. */
export function seatDoorRefusal(method: string, params: unknown, pressRefusal: () => string | null, seat: (id: string) => boolean = isReviewSeat): string | null {
  if (!SEAT_GUARDED.has(method)) return null
  if (!idsOf(params).some(seat)) return null
  return pressRefusal() === null ? null : SEAT_DOOR_REFUSAL
}
