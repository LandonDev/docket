import type { BatchState, BoardWait } from './contract-batch'

type Blocked = NonNullable<BatchState['blocked']>

/** What blocks a batch's end, in words: "Blocked: Inbox ended its turn
 *  without completing". The board's foot and the host's watching-master
 *  line both say it; the phone's `MasterBoard.blockedLine` is the same. */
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
      return 'Waiting for a free slot'
    case 'limit':
      return wait.until ? `Stopped on a usage limit until ${time(wait.until)}` : 'Stopped on a usage limit'
    case 'host-link':
      return `Waiting on the link to ${wait.host?.trim() || 'another host'}`
    default:
      return 'Waiting'
  }
}
