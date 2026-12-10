import type { BatchState, BoardWait } from './contract-batch'

type Blocked = NonNullable<BatchState['blocked']>

/** What blocks a batch's end, in words: "Blocked: Inbox ended its turn
 *  without completing". The board's foot and the host's watching-master
 *  line both say it; the phone's `MasterBoard.blockedLine` is the same. */
/** The host's refusal of a board order (Run again, End review and land) while the master waits on a question: an
 *  order is never an answer to a card he has not read (sessions.ts `queueAdd`'s `order`). The phone and the desktop
 *  open the master's chat when they hear it, so he sees the card. */
export const ORDER_WAITS_ON_QUESTION = 'The master is waiting on a question. Answer it, then press again.'

/** The host's refusal of a board order its master cannot start now, in what holds it: the order is not kept, so no
 *  press reads Sent while nothing will run it (sessions.ts `queueAdd`'s `orderHold`). */
export const ORDER_HELD_PAUSED = 'The master is paused. Resume it, then press again.'
export const ORDER_HELD_UNSTARTED = 'The master has not started yet. Press again once it is running.'
export const ORDER_HELD_RECOVERY = 'The master will try to resume on its own. Try again after it resumes.'

/** Why a board order (Run again, End review and land, Ask for a status) went nowhere: the master's host does not name
 *  `queue.order` in its hello (capabilities.ts), so it would drop the `order` mark and could take the words as a card's
 *  answer. Nothing is sent; the phone and the desktop say this and open the master's chat. */
export const ORDER_NEEDS_UPDATE = 'Its computer needs an update to take this from the board.'

/** Whether an order's failure opens the master: it waits on a question, or its host takes no orders. */
export function opensMaster(err: unknown): boolean {
  return err instanceof Error && (err.message.includes(ORDER_WAITS_ON_QUESTION) || err.message.includes(ORDER_NEEDS_UPDATE))
}

/** Whether a host takes board orders, by its hello: false before one, and from a host older than the `order` mark. */
export function takesOrders(hello: { features?: readonly string[] } | null | undefined): boolean {
  return hello?.features?.includes('queue.order') === true
}

export function blockedWords(blocked: Blocked, who: string | null | undefined, host?: string | null): string {
  const name = who?.trim() || 'a thread'
  return `Blocked: ${name} ${blockedReason(blocked.why, host)}`
}

/** The same as a status detail after the word Watching, with no colon:
 *  "Blocked, Inbox ended its turn without completing" (SessionMeta.statusDetail). */
export function blockedDetail(blocked: Blocked, who: string | null | undefined, host?: string | null): string {
  return `Blocked, ${who?.trim() || 'a thread'} ${blockedReason(blocked.why, host)}`
}

/** Why one child blocks the batch's end, after its name: "ended its turn
 *  without completing", "was stopped", "errored"; the board row of that
 *  child says it. */
export function blockedReason(why: Blocked['why'], host?: string | null): string {
  switch (why) {
    case 'no-turn':
      return 'ended its turn without completing'
    case 'interrupted':
      return 'was stopped'
    case 'unreachable':
      return `is out of reach on ${host?.trim() || 'another host'}`
    default:
      return why
  }
}

/** Why a row only waits, in words (a board row's line, the phone's the
 *  same): "Waiting to merge, 2 ahead", "Waiting to merge behind a release",
 *  "Waiting for Inbox", "Waiting for a
 *  free slot", "Stopped on a usage limit until 3:10 PM", "Waiting on the
 *  link to the Mac". `time` writes a clock time the way the reader reads
 *  them (12-hour, his zone). */
export function waitWords(wait: BoardWait, time: (ms: number) => string): string {
  switch (wait.kind) {
    case 'gate-queue':
      // A batch's gate and its release are one turn at the queue: a landing behind them says which it waits on.
      return `Waiting to merge${wait.behind ? ` behind a ${wait.behind}` : ''}${wait.ahead && wait.ahead > (wait.behind ? 1 : 0) ? `, ${wait.ahead} ahead` : ''}`
    case 'sibling':
      return `Waiting for ${wait.title?.trim() || 'a sibling'}`
    case 'slot':
      // `host` only where a second host of the same kind would leave the row's glyph ambiguous (rowBody.ts `boardLine`).
      return `Waiting for a free slot${wait.host?.trim() ? ` on ${wait.host.trim()}` : ''}`
    case 'limit':
      return wait.until ? `Stopped on a usage limit until ${time(wait.until)}` : 'Stopped on a usage limit'
    case 'host-link':
      return `Waiting on the link to ${wait.host?.trim() || 'another host'}`
    default:
      return 'Waiting'
  }
}
