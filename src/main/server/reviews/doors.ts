import { isReviewSeat } from './seats'

/*
 * The socket's doors on a review seat (docs/agents/reviews.md "Safety"). A seat is the engine's: a thread's
 * shell, a tool or another computer on this host's socket may read it but never steer, stop, archive, move or
 * restart it. Only his press does (`needClearRefusal`: his window on this computer, or his own client key).
 */

/** The session methods that act on a thread rather than read it. */
export const SEAT_GUARDED: ReadonlySet<string> = new Set([
  'session.send', 'session.interrupt', 'session.pause', 'session.resume', 'session.archive', 'session.delete', 'session.restart',
  'session.batch', 'session.answer', 'session.approve', 'session.compact', 'session.continue', 'session.killBackground',
  'session.permission', 'session.reroute', 'session.retype', 'session.rename', 'session.setGoal', 'session.clearGoal',
  'session.setMaster', 'session.setThreadRules', 'session.start', 'session.stopTask', 'session.tune', 'session.forward',
  'session.forwardFiles', 'session.alsoSend', 'session.markStatus', 'session.move'
])

export const SEAT_DOOR_REFUSAL = 'forbidden: that thread is a reviewer the host runs for a review; only the owner may act on it, from a window of his'

/** Every thread id a request's params name: `sessionId`, `ids`, `items[].sessionId`, `targets`. */
export function idsOf(params: unknown): string[] {
  const p = (params ?? {}) as Record<string, unknown>
  const out: string[] = []
  const take = (v: unknown): void => {
    if (typeof v === 'string') out.push(v)
  }
  take(p.sessionId)
  take(p.id)
  take(p.agentId)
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
