import type { EventRow } from '@shared/events'
import type { SessionRegistry } from './sessions'

/**
 * Reads of a thread's history for the agent tools (check_agent, wait_for_agent's report, answer_agent, a digest).
 * A master polling 30 children asks for 30 of them at once; each parses thousands of rows on the main loop. The gate
 * lets two run at a time and hands each free permit on through `setImmediate`, so the loop serves the windows and
 * sockets between one read and the next.
 */
export const HISTORY_READ_PERMITS = 2

export class HistoryReadGate {
  private running = 0
  private readonly waiting: (() => void)[] = []

  constructor(private readonly permits = HISTORY_READ_PERMITS) {}

  async run<T>(fn: () => T | Promise<T>): Promise<T> {
    if (this.running < this.permits) this.running++
    // The permit passes straight to us from the one who released it: `running` never drops, so no one jumps the line.
    else await new Promise<void>((resolve) => this.waiting.push(resolve))
    try {
      return await fn()
    } finally {
      this.release()
    }
  }

  private release(): void {
    const next = this.waiting.shift()
    if (next) setImmediate(next)
    else this.running--
  }
}

/** The host's one gate. */
export const historyReads = new HistoryReadGate()

/** The rows a tail read takes first; each later page doubles, up to the read's cap. */
export const TAIL_FIRST_PAGE = 200
/** The most rows a turn read takes. A turn is everything after the last message, and an agent's turn can run to tens
 *  of thousands of rows; past this the newest rows are what the readers use (its reply's end, last tool calls, the
 *  card it waits on), so a longer turn is read from here on. */
export const TURN_TAIL_MAX_ROWS = 4000
/** The most rows a pending-card read takes: the card a thread waits on is among its last rows. */
export const PENDING_TAIL_MAX_ROWS = 2000

export type TailRegistry = Pick<SessionRegistry, 'lastEvents' | 'eventsRange'>

/**
 * A thread's newest rows, oldest first, read from the end of its log a page at a time, each row once. `enough` sees
 * each page as it comes, newest page first, and says when the rows read hold what the caller needs; the read also
 * stops at `maxRows` or the log's start.
 */
export function readTail(
  reg: TailRegistry,
  sessionId: string,
  enough: (page: EventRow[]) => boolean,
  maxRows = TURN_TAIL_MAX_ROWS,
  firstPage = TAIL_FIRST_PAGE
): EventRow[] {
  const first = Math.min(firstPage, maxRows)
  let page = reg.lastEvents(sessionId, first)
  let rows = page
  // Rows below `before` are unread. Seqs start at 1.
  let before = rows[0]?.seq ?? 0
  let size = first
  // `enough` is asked first, of every page: a caller may count the page in it (mirror.ts digestTailParts).
  while (!enough(page) && rows.length < maxRows && page.length > 0 && before > 1) {
    size = Math.min(size * 2, maxRows - rows.length)
    const from = Math.max(0, before - 1 - size)
    page = reg.eventsRange(sessionId, from, before - 1 - from).filter((r) => r.seq < before)
    rows = page.concat(rows)
    before = from + 1
  }
  return rows
}

/** Whether these rows start a turn: a message in. */
export const hasUserText = (rows: EventRow[]): boolean => rows.some((r) => r.event.type === 'user-text')
