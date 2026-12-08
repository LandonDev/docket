/**
 * Stop and a steer (lane B2). A Stop's request answers before the turn it
 * ends has settled: the CLI takes seconds to let go of a long call, the
 * button is free again, and he presses once more. That second interrupt
 * lands on whatever the harness starts next, which on Claude is the steer
 * the stopped turn held, and the steer's turn dies with no output (14 of
 * 19 steers that got through by a Stop; the Usage 2 report, .temp-code/reports/0ZpYEARoPO6d.md §2.4).
 *
 * So one Stop is one Stop, and a steer the stop held is cancelled in the
 * harness and sent again by the host as a fresh turn, answered once.
 */
import type { Attachment, SteerState, UserTextBy } from '@shared/events'

/** A press this soon after the last one that went through, while that stop is still ending, is the same press. */
export const STOP_REPEAT_MS = 5_000
/** A press this soon after a stopped turn settled is aimed at that turn, never at the one after it. */
export const STOP_ECHO_MS = 2_000

/** Whether a Stop press repeats the one before it and must not reach the harness. */
export function isStopEcho(now: number, s: { stopping: boolean; pressedAt?: number; settledAt?: number }): boolean {
  if (s.stopping && s.pressedAt !== undefined && now - s.pressedAt < STOP_REPEAT_MS) return true
  return s.settledAt !== undefined && now - s.settledAt < STOP_ECHO_MS
}

export interface HeldSteer {
  id: string
  state: SteerState
  text: string
  by?: UserTextBy
  attachments?: Attachment[]
  /** Sent as a question (an older client's Ask mark): the replay is one too. */
  ask?: boolean
  /** A forward: the replay is data, as the send was. */
  forward?: boolean
  /** A board order: the replay is one too, never a card's answer. */
  order?: boolean
  /** That order's own id, carried to the replay's row. */
  orderId?: string
  /** The thread's output count when the model was shown the steer (received): none since is unanswered. */
  seenAt?: number
}

/** The steers a Stop answers as a fresh turn: unread ones the harness
 *  cancelled, so they will never run there. One it kept runs there, and
 *  one the model read is never sent twice. */
export function steersToAnswer(unread: HeldSteer[], cancelled: readonly string[]): HeldSteer[] {
  const gone = new Set(cancelled)
  return unread.filter((s) => s.state === 'sent' && gone.has(s.id))
}
