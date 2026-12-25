import { writtenByOwner, type EventRow } from '@shared/events'
import { ownWords } from '@shared/runPlan'

/**
 * His word, for a plan that waits for it (docs/agents/run-plan.md "His word"). The card has no button: he tells the
 * master, and the master starts the plan. The host does not take the master's claim for it: it reads the master's own
 * stored rows, whose writer the host stamped as each one landed (events.ts `UserTextBySchema`, userTextBy.ts), and
 * wants one of his after the plan was last changed. Another thread's message, a report, a host line and a bare local
 * socket carry other stamps; a forward, an Ask, a board order and any message that quotes a line are his press but
 * not his own words, so none of them count.
 */

export type ReadRows = (sessionId: string, opts: { afterSeq: number; limit: number; newest: true; whereSql: string }) => Promise<readonly Pick<EventRow, 'ts' | 'event'>[]>

/** How many of the newest rows after the plan are read: a word further back than this many messages is not looked for. */
const ROWS = 50

export const isHisWord = (event: EventRow['event']): boolean =>
  event.type === 'user-text' && !!event.by && writtenByOwner(event.by) && !event.forward && !event.ask && !event.order && ownWords(event.text)

/** When his newest message of his own reached the master after `after`, or null when none did. */
export async function hisWordAfter(read: ReadRows, masterId: string, after: number): Promise<number | null> {
  const rows = await read(masterId, { afterSeq: 0, limit: ROWS, newest: true, whereSql: `ts > ${Math.floor(after)} AND json_extract(payload, '$.type') = 'user-text'` })
  return rows.filter((r) => r.ts > after && isHisWord(r.event)).reduce<number | null>((at, r) => Math.max(at ?? 0, r.ts), null)
}
