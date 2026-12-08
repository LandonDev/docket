import { randomUUID } from 'node:crypto'
import type { FeedSummary } from '@shared/contract-batch'
import type { EventRow, SessionMeta, UserTextBy } from '@shared/events'
import { POST_STATUS_TOOL_NAME } from '@shared/notes'
import type { Store } from './db'

/**
 * Summarize (docs/master-threads.md "Summarize"): his press that turns a
 * master's past updates into one. Landon: "a 'summarize' button … that will
 * turn ALL the past status updates into one status line for me and archive
 * the rest."
 *
 * The press is his order to the master, a message in his name as Run again
 * is: the host only gathers what the order needs (the updates to cover,
 * oldest first) and keeps what was asked. The master, which knows the
 * batch, writes the sentence and posts it with `post_status` and the
 * order's id as `summary`; the row it writes carries the span it covers
 * (`status-update`'s `summary`). From that row on, everything in the
 * master's timeline at or before `through` is archived: the host says so
 * in every `batch.timeline` answer (`FeedSummary`), as it says what he has
 * seen, so the phone and a second window fold the same lines away; and the
 * covered updates count as seen, since pressing was his way of dealing
 * with them. The rows are the one record of what is archived: the edge is
 * read from the master's newest summary row, so no setting can say more
 * than the log holds.
 *
 * The edge: `through` is the time of the master's newest update at the
 * press. An update it posts while it writes the summary is later than
 * that, so it is not covered and stays above the summary. A second summary
 * covers everything since the first's `through`, the first summary's own
 * line included.
 *
 * What was asked is kept in the settings table, so a restart between the
 * press and the answer loses nothing: the master's post after it is still
 * the summary. An order the master has not answered within SUMMARY_WAIT_MS
 * is over: nothing is archived, the press may be made again, and a late
 * answer posts as a plain status, since it names an order that no longer
 * stands (a later order's span is never claimed by an answer to an
 * earlier one).
 */

/** How long the master has to write the summary before the press is over. */
export const SUMMARY_WAIT_MS = 3 * 60_000
/** The fewest updates a summary stands for: one alone is its own summary. */
export const SUMMARY_MIN = 2
/** The most updates the order lists and one summary covers by count (the newest); a batch with more says how many it left out. */
export const SUMMARY_LINES_MAX = 500
/** A summary that lands within this of a press made on a phone is not sent to phones as a notice: he is looking at it. */
export const SUMMARY_QUIET_MS = 60_000

/** How the order opens, before its id. */
export const SUMMARY_ASK_LEAD = 'Summarize your status updates for me'
const ORDER_RE = /^Summarize your status updates for me \(order [0-9a-z]{6}\)\./
/** Whether a message of his is the press's order, not words he wrote: the timeline leaves it out. The id in it is
 *  what makes it the host's: a sentence he typed himself does not carry one. */
export const isSummaryOrder = (text: string): boolean => ORDER_RE.test(text)

/** Where an order not yet answered is kept (the settings table): `Asked`. */
export const SUMMARY_ASK_PREFIX = 'statusSummaryAsk:'

/** What a summary covers: the master's updates up to `through`, `count` of them. */
export type SummarySpan = { through: number; count: number }

interface Asked extends SummarySpan {
  /** the order's id, which the master's answer names */
  id: string
  at: number
  until: number
  /** the key of the phone he pressed on; absent when he pressed in a desktop's window */
  key?: string
}

export interface StatusSummaryDeps {
  store: Pick<Store, 'getSetting' | 'setSetting'>
  meta(sessionId: string): SessionMeta | null
  paused(sessionId: string): boolean
  /** The master's status updates that have words and are later than `after`, newest first, `limit` at most (off the loop). */
  statuses(masterId: string, after: number, limit: number): Promise<{ at: number; line: string }[]>
  /** What the master's newest summary row covers up to; 0 with none (off the loop). */
  lastSummary(masterId: string): Promise<number>
  /** His order into the master: into its running turn as a steer, else its next turn. */
  send(masterId: string, text: string, by: UserTextBy): void
  /** The covered updates are seen; when he last looked stays as it was (batchTimeline.ts `markSeen`). */
  markSeen(masterId: string, at: number): void
  /** Write the rows appended so far to disk (db.ts `flushEvents`), before the mark that depends on one of them. */
  flush?(): void
  /** Whether a key is a phone's: one that is sent notices (a push registration). Absent, every key is taken for one. */
  phone?(keyId: string): boolean
  /** His timezone, for the times the order lists; absent, the host's. */
  zone?(): string | undefined
  now?: () => number
}

/** Why the master cannot take the order now, in his words; null when it can. */
export function summaryRefusal(master: SessionMeta | null, paused: boolean): string | null {
  if (!master?.isMaster || master.parentId) return 'Only a master posts updates to summarize.'
  if (master.archived) return 'This master is archived.'
  if (paused || master.status === 'paused') return 'The master is paused. Resume it, then summarize.'
  // A question it asked is his to answer first: the order would wait behind it past the time the host gives it.
  if (master.status === 'waiting') return 'The master is waiting on a question. Answer it, then summarize.'
  if (master.status === 'running' || master.status === 'starting' || master.status === 'idle' || master.status === 'watching') return null
  return 'The master is not running. Start it again, then summarize.'
}

/** His order as the master reads it: what to post, then the updates it covers, oldest first. */
export function summaryOrder(id: string, newestFirst: readonly { at: number; line: string }[], zone?: string, more = false): string {
  const clock = (at: number): string => {
    const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }
    try {
      return new Intl.DateTimeFormat('en-US', { ...options, ...(zone ? { timeZone: zone } : {}) }).format(at)
    } catch {
      return new Intl.DateTimeFormat('en-US', options).format(at)
    }
  }
  return [
    `${SUMMARY_ASK_LEAD} (order ${id}). Your whole answer to this message is one call: ${POST_STATUS_TOOL_NAME} with summary: "${id}" and, as the status, a single plain sentence that stands for every update below and says where things are now. It takes their place in my list, so leave out nothing I still need to know. Posting it changes nothing in your work: carry on with what you were doing.`,
    '',
    'Your updates, oldest first:',
    ...(more ? ['- (older ones are not listed; your summary stands for them too)'] : []),
    ...[...newestFirst].reverse().map((s) => `- ${clock(s.at)}: ${s.line}`)
  ].join('\n')
}

export class StatusSummaries {
  private readonly now: () => number
  /** each master's archive edge, once read from its rows */
  private readonly edges = new Map<string, number>()
  private readonly reads = new Map<string, Promise<number>>()
  /** summaries just landed that he asked for on a phone a moment before, and when: their notice is not sent to phones */
  private readonly quiet = new Map<string, number>()
  /** presses whose order is being made: one at the same moment joins it */
  private readonly making = new Map<string, Promise<FeedSummary>>()

  constructor(private readonly deps: StatusSummaryDeps) {
    this.now = deps.now ?? Date.now
  }

  /** The order he made that the master may still answer; one whose wait is over is forgotten. */
  private asked(masterId: string): Asked | null {
    const raw = this.deps.store.getSetting(SUMMARY_ASK_PREFIX + masterId)
    if (!raw) return null
    let asked: Asked | null = null
    try {
      asked = JSON.parse(raw) as Asked
    } catch {
      // A row that does not parse is no order.
    }
    if (asked && this.now() <= asked.until) return asked
    this.deps.store.setSetting(SUMMARY_ASK_PREFIX + masterId, null)
    return null
  }

  /** Up to where the master's timeline is archived: what its newest summary row covers. Read once, then kept in step by `row`. */
  private edge(masterId: string): Promise<number> {
    const held = this.edges.get(masterId)
    if (held !== undefined) return Promise.resolve(held)
    let read = this.reads.get(masterId)
    if (!read) {
      read = this.deps
        .lastSummary(masterId)
        .then((through) => {
          this.edges.set(masterId, Math.max(through, this.edges.get(masterId) ?? 0))
          return this.edges.get(masterId) ?? 0
        })
        // A read that failed says nothing is archived, and is tried again at the next ask.
        .catch(() => 0)
        .finally(() => this.reads.delete(masterId))
      this.reads.set(masterId, read)
    }
    return read
  }

  /** What Summarize has archived for the master, and whether a summary is being written. */
  async state(masterId: string): Promise<FeedSummary> {
    const through = await this.edge(masterId)
    const asked = this.asked(masterId)
    return { through, ...(asked ? { asking: { at: asked.at, until: asked.until } } : {}) }
  }

  /**
   * `batch.summarize`: his press. Sends the master the order and answers with what is asked. A press while an
   * order stands joins it and sends nothing more. Throws, in his words, when the master cannot take it or there is
   * nothing to sum up; nothing is kept then.
   */
  ask(masterId: string, by: UserTextBy): Promise<FeedSummary> {
    // Two presses at one moment (two windows, the phone and the desktop) are one order: the second waits on the first.
    const making = this.making.get(masterId)
    if (making) return making.then(() => this.state(masterId))
    const made = this.order(masterId, by).finally(() => this.making.delete(masterId))
    this.making.set(masterId, made)
    return made
  }

  private async order(masterId: string, by: UserTextBy): Promise<FeedSummary> {
    const refusal = summaryRefusal(this.deps.meta(masterId), this.deps.paused(masterId))
    if (refusal) throw new Error(refusal)
    if (this.asked(masterId)) return this.state(masterId)
    const after = await this.edge(masterId)
    // One more than the order lists, to know whether older ones are left out.
    const read = (await this.deps.statuses(masterId, after, SUMMARY_LINES_MAX + 1)).filter((s) => s.line.trim() && s.at > after)
    // The reads waited: a second press, the master stopping, or a summary landing may have come meanwhile.
    if (this.asked(masterId)) return this.state(masterId)
    const later = summaryRefusal(this.deps.meta(masterId), this.deps.paused(masterId))
    if (later) throw new Error(later)
    const fresh = read.filter((s) => s.at > (this.edges.get(masterId) ?? after))
    const statuses = fresh.slice(0, SUMMARY_LINES_MAX)
    if (statuses.length < SUMMARY_MIN) throw new Error('There are not yet two updates to summarize.')
    const at = this.now()
    const id = randomUUID().replace(/-/g, '').slice(0, 6)
    const phone = by.kind === 'key' && (this.deps.phone?.(by.keyId) ?? true)
    // The edge is the latest of the updates read, whatever order their rows came in.
    const asked: Asked = { id, at, until: at + SUMMARY_WAIT_MS, through: Math.max(...statuses.map((s) => s.at)), count: statuses.length, ...(phone ? { key: by.keyId } : {}) }
    this.deps.store.setSetting(SUMMARY_ASK_PREFIX + masterId, JSON.stringify(asked))
    try {
      this.deps.send(masterId, summaryOrder(id, statuses, this.deps.zone?.(), fresh.length > statuses.length), by)
    } catch (err) {
      this.deps.store.setSetting(SUMMARY_ASK_PREFIX + masterId, null)
      throw err
    }
    return this.state(masterId)
  }

  /**
   * The master posts with `summary: <id>`: the span its post stands for, when that order still stands; else null,
   * and the post is a plain status (nothing was asked, the wait is over, or it answers an order before the one that
   * stands now, whose updates it was never shown).
   */
  claim(masterId: string, id: string): SummarySpan | null {
    const asked = this.asked(masterId)
    return asked && asked.id === id.trim() ? { through: asked.through, count: asked.count } : null
  }

  /**
   * A row of a thread here: a master's status that carries a span is the summary landing. The archive's edge
   * moves up to it (never back), the order is answered, and what it covers is seen.
   */
  row(row: EventRow): void {
    if (row.event.type !== 'status-update' || !row.event.summary) return
    const masterId = row.sessionId
    const master = this.deps.meta(masterId)
    if (!master?.isMaster || master.parentId) return
    const { through } = row.event.summary
    // A summary covers everything after the one before it, so the newest row's edge is the furthest: it stands from
    // now, and a read of the rows that is still out can only confirm it (`edge` keeps the greater).
    this.edges.set(masterId, Math.max(this.edges.get(masterId) ?? 0, through))
    const asked = this.asked(masterId)
    this.deps.store.setSetting(SUMMARY_ASK_PREFIX + masterId, null)
    if (asked?.key && this.now() - asked.at <= SUMMARY_QUIET_MS) this.quiet.set(masterId, this.now())
    else this.quiet.delete(masterId)
    try {
      // The row first, then the mark: a host that stops between the two keeps a summary whose updates are not yet
      // marked seen, never updates marked seen with no summary.
      this.deps.flush?.()
      this.deps.markSeen(masterId, through)
    } catch {
      // The mark not moved: the updates are archived all the same, and read unseen nowhere (accountModel.ts).
    }
  }

  /**
   * Whether the master's post going out as a notice now is the summary he asked for on a phone within the last
   * SUMMARY_QUIET_MS: he is looking at it, so phones are not told (the notifier's `onScreen`, for this one notice).
   * Asked once per post, as the notice leaves: the answer is used up. The host cannot address one phone apart from
   * another, so with two phones neither is told.
   */
  askedOnPhone(masterId: string): boolean {
    const at = this.quiet.get(masterId)
    this.quiet.delete(masterId)
    // The notice leaves in the tick the row is written in: a mark older than that was never used, and is not a later post's.
    return at !== undefined && Math.abs(this.now() - at) <= 1_000
  }
}
