import type { DatabaseSync } from 'node:sqlite'
import { errorText } from '@shared/work/ids'
import type { LifeosClient } from '../lifeos/ctx'
import { NotYet, OfficeError, type BusyItem, type EventAnswer, type EventChange, type OfficeCarrier } from './carrier'
import { cleanMailHtml } from './held'

/**
 * LifeOS's local route, carried by this host's Outlook
 * (docs/agents/work-office.md "LifeOS mail through Outlook"; M22 section 4,
 * M24 section 8). A LifeOS mail on an Outlook account that he pressed Send
 * on, or a calendar act on one, waits `queued` until a machine that has the
 * account in Outlook takes it. This host joins as one:
 *
 *  - it reports each Outlook address it has (`sources.register` with the
 *    channel `outlook-local:<host>`, `sources.heartbeat` every minute);
 *  - it asks for what is due on those accounts, claims each row once
 *    (`localClaim`), journals it, hands it to Outlook, and says how it went
 *    (`localSent`/`localDone` or `localFailed`).
 *
 * The journal is written before Outlook is called and cleared after
 * LifeOS's ack, so a crash, sleep or lost link between the two is replayed
 * as sent: the row may have gone, and a second send is worse than a late
 * ack (the Purdue PC's sender does the same).
 *
 * Meet's acts (docs/agents/work-meet.md "Outlook"): a create or a move whose
 * `payload.meet.check` asks reads the calendar first and, on any time shown
 * as taken, writes nothing and says `localConflicted`; `quiet` mails no one;
 * `video: 'teams'` makes the Teams meeting with the event and says its link.
 */

export const BEAT_MS = 60_000
/** LifeOS's answer when a row this host journaled was claimed by another machine since */
const TAKEN = /another machine took that mail/
export const PUMP_MS = 20_000
/**
 * How long a calendar act this host's Outlook cannot carry (a move or a cancel on the Mac or Windows, a checked
 * booking where nothing can read the calendar, a Teams meeting) is left queued for a host whose can (the box's Outlook on the web)
 * before this one takes it and says why in words.
 */
export const LEAVE_MS = 120_000
/**
 * How often his Outlook calendar is reported to LifeOS as busy time (`calendarOps:localBusy`), and over how long: LifeOS
 * reads no Outlook calendar of its own, so a booking page on Outlook offers its open times from this. The live check
 * before each write stays the last word. The span is whole UTC days, a day back to at least `BUSY_AHEAD_MS` on, so a
 * day's reports of an unchanged calendar are equal and LifeOS need not write each one.
 */
export const BUSY_MS = 15 * 60_000
export const BUSY_AHEAD_MS = 62 * 86_400_000
const DAY_MS = 86_400_000

export function ensureRouteTables(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS work_office_journal (
    tbl TEXT NOT NULL,
    id TEXT NOT NULL,
    provider_id TEXT,
    at INTEGER NOT NULL,
    facts TEXT,
    PRIMARY KEY (tbl, id)
  )`)
  // A journal made before meet's acts: `facts` keeps what a calendar act's ack says beside its id (checked live, the Teams link or none).
  const columns = (db.prepare("SELECT name FROM pragma_table_info('work_office_journal')").all() as { name: string }[]).map((c) => c.name)
  if (!columns.includes('facts')) db.exec('ALTER TABLE work_office_journal ADD COLUMN facts TEXT')
  db.exec('CREATE TABLE IF NOT EXISTS work_office_sources (account TEXT PRIMARY KEY, source_id TEXT NOT NULL)')
}

interface Addr {
  name?: string
  address: string
}
/** One row of `outbox.localDue` / `localSending`, as LifeOS answers it. */
interface LocalMail {
  row: {
    _id: string
    /** how many times the row was saved, and when last: the claim names both, so a row changed since this read is not taken */
    version?: number
    editedAt?: number
    message: { kind: 'mail'; to: Addr[]; cc: Addr[]; bcc: Addr[]; subject: string; html: string; text: string } | { kind: string }
  }
  address: string
}
/** Meet's mark on a calendar act (LifeOS's `CalendarOpMeet`): which poll or booking, and how it is carried. */
export interface OpMeet {
  kind: string
  id: string
  /** read the calendar first, and write nothing over time shown as taken */
  check: boolean
  /** `teams` asks for a Teams meeting made with the event: the box's Outlook on the web alone makes one (docs/agents/work-office.md "A Teams meeting") */
  video?: string
  /** the span the check reads, buffers and all; else the event's own start and end */
  span?: { start: number; end: number }
  /** a provider event id the check passes by: a move's own meeting */
  ignore?: string
  /** mail no one: no invitation, update or cancellation (a proof's act) */
  quiet?: boolean
}

/** One `calendarOps` row, as `localDue` answers it. */
export interface LocalOp {
  _id: string
  kind: 'create' | 'update' | 'accept' | 'decline' | 'tentative' | 'propose' | 'cancel'
  account: string
  uid?: string
  /** Outlook's id for the item the act changes: what a create's `localDone` reported, carried on to its move and cancel */
  providerEventId?: string
  /** when the act was queued or last changed */
  editedAt?: number
  payload: {
    title?: string
    startsAt?: number
    endsAt?: number
    location?: string
    notes?: string
    attendees?: Addr[]
    uninvite?: string[]
    comment?: string
    meet?: OpMeet
  }
}

/** What a calendar act's ack says beside its id: the live check read the calendar; the Teams meeting's join link, or that it was not made. */
interface OpFacts {
  checked?: 'live'
  joinUrl?: string
  video?: 'refused'
}

/**
 * A move or a cancel journaled before Outlook answered (`unsure` in the journal's facts). Unlike a create, doing one
 * twice is harmless (the same fields on the same item; a meeting already gone is done), so one whose end is unclear is
 * failed with these words rather than acked as done, and his Retry sends it again.
 */
const UNSURE = { update: 'moved', cancel: 'cancelled' } as const
type Unsure = keyof typeof UNSURE
const unsureWords = (host: string, kind: Unsure, why?: string): string =>
  `Outlook on ${host} did not say whether it ${UNSURE[kind]} the meeting${why ? ` (${why})` : ''}. Sending it again is safe.`

export interface RouteDeps {
  db: DatabaseSync
  lifeos: () => LifeosClient
  carrier: OfficeCarrier
  /** this host's name on the route: one stable name, the host id */
  host: string
  log(line: string): void
  now?: () => number
  /**
   * LifeOS's live query, where there is one: a change to what is due wakes a pass at once rather than at the next
   * `PUMP_MS` tick, so a mail he sends, and a Purdue page's confirm code its visitor waits 20 s on, goes in a moment.
   */
  watch?: <T>(fn: string, args: Record<string, unknown>, on: (value: T) => void) => () => void
}

/** Why a calendar act failed for now and may go later (LifeOS's `CARRY_WAITS`): meet keeps such a booking pending, with no alert. */
type Wait = 'unsupported' | 'signin'

export interface RouteState {
  accounts: string[]
  beatAt: number | null
  error: string | null
}

const ANSWERS: Partial<Record<LocalOp['kind'], EventAnswer>> = { accept: 'accept', decline: 'decline', tentative: 'tentative' }

export class OutlookRoute {
  readonly state: RouteState = { accounts: [], beatAt: null, error: null }
  private busy = false
  private busyAt = -Infinity
  /** a wake came while a pass ran: one more pass after it */
  private again = false

  constructor(private readonly deps: RouteDeps) {}

  private get now(): number {
    return (this.deps.now ?? Date.now)()
  }

  /** Reports every Outlook address this host has, fresh. */
  async beat(): Promise<void> {
    const { db, lifeos, carrier, host } = this.deps
    try {
      // An Outlook that cannot carry anything (New Outlook on the Mac) is said once, plainly, and reports no account.
      const problem = (await carrier.outlookProblem?.()) ?? null
      if (problem) return void Object.assign(this.state, { accounts: [], beatAt: this.now, error: problem })
      const accounts = (await carrier.accounts()).map((a) => a.trim().toLowerCase()).filter(Boolean)
      for (const account of accounts) {
        let id = (db.prepare('SELECT source_id FROM work_office_sources WHERE account = ?').get(account) as { source_id: string } | undefined)?.source_id
        if (!id) {
          id = await lifeos().mutation<string>('sources:register', { kind: 'email', account, channel: `outlook-local:${host}`, label: `Outlook on ${host}` })
          db.prepare('INSERT OR REPLACE INTO work_office_sources (account, source_id) VALUES (?, ?)').run(account, id)
        }
        await lifeos().mutation('sources:heartbeat', { id, status: 'ok' })
      }
      Object.assign(this.state, { accounts, beatAt: this.now, error: null })
    } catch (err) {
      this.state.error = errorText(err)
      throw err
    }
  }

  /**
   * His Outlook calendar as busy time, every `BUSY_MS`, for LifeOS's open times: each item's start, end, how it shows,
   * all day or not, and Outlook's id, never a title, person or place. Only an Outlook that can read the calendar
   * (`busyIn`: the box's), for the accounts the last beat found; a read or a report that fails is said in the log and
   * tried at the next turn.
   */
  async reportBusy(): Promise<void> {
    const { carrier, lifeos, host, log } = this.deps
    const accounts = this.state.accounts
    if (!carrier.busyIn || !accounts.length || this.now - this.busyAt < BUSY_MS) return
    this.busyAt = this.now
    const today = Math.floor(this.now / DAY_MS) * DAY_MS
    const from = today - DAY_MS
    const to = today + DAY_MS + BUSY_AHEAD_MS
    try {
      const items = await carrier.busyIn(new Date(from).toISOString(), new Date(to).toISOString(), { brief: true })
      const blocks = busyBlocks(items)
      for (const account of accounts) await lifeos().mutation('calendarOps:localBusy', { host, account, from, to, blocks })
    } catch (err) {
      log(`office route: reporting Outlook's busy time: ${errorText(err)}`)
    }
  }

  /** One pass: replay the journal, then carry out what is due. One pass at a time. */
  async pump(): Promise<void> {
    if (this.busy) return void (this.again = true)
    this.busy = true
    try {
      await this.replay()
      if (!this.state.accounts.length) return
      const { lifeos, host } = this.deps
      for (const due of await lifeos().query<LocalMail[]>('outbox:localDue', { host, now: this.now })) await this.sendMail(due)
      await this.carryOps()
    } finally {
      this.busy = false
    }
    // What came due while this pass ran is taken now, not at the next tick.
    if (this.again) {
      this.again = false
      await this.pump()
    }
  }

  private journal(tbl: 'outbox' | 'calendarOps', id: string, providerId: string | null, facts: OpFacts = {}, unsure?: Unsure): void {
    const kept = { ...facts, ...(unsure ? { unsure } : {}) }
    const said = Object.keys(kept).length ? JSON.stringify(kept) : null
    this.deps.db.prepare('INSERT OR REPLACE INTO work_office_journal (tbl, id, provider_id, at, facts) VALUES (?, ?, ?, ?, ?)').run(tbl, id, providerId, this.now, said)
  }
  private journaled(tbl: string, id: string): boolean {
    return !!this.deps.db.prepare('SELECT 1 FROM work_office_journal WHERE tbl = ? AND id = ?').get(tbl, id)
  }
  private unjournal(tbl: string, id: string): void {
    this.deps.db.prepare('DELETE FROM work_office_journal WHERE tbl = ? AND id = ?').run(tbl, id)
  }

  /** What went to Outlook and was never acked: acked now; a move or a cancel Outlook never answered is failed, to be sent again. */
  private async replay(): Promise<void> {
    const { db, lifeos, host } = this.deps
    for (const j of db.prepare('SELECT tbl, id, provider_id, facts FROM work_office_journal').all() as { tbl: string; id: string; provider_id: string | null; facts: string | null }[]) {
      try {
        const extra = j.provider_id ? (j.tbl === 'outbox' ? { providerMessageId: j.provider_id } : { providerEventId: j.provider_id }) : {}
        const { unsure, ...facts } = j.tbl === 'calendarOps' && j.facts ? (JSON.parse(j.facts) as OpFacts & { unsure?: Unsure }) : {}
        if (unsure) await lifeos().mutation('calendarOps:localFailed', { id: j.id, host, error: unsureWords(host, unsure) })
        else await lifeos().mutation(j.tbl === 'outbox' ? 'outbox:localSent' : 'calendarOps:localDone', { id: j.id, host, ...extra, ...facts })
        this.unjournal(j.tbl, j.id)
      } catch (err) {
        // Another machine has claimed the row since (LifeOS's claimedBy): it is that machine's to settle now, so the entry goes, said once.
        if (TAKEN.test(errorText(err))) this.unjournal(j.tbl, j.id)
        this.deps.log(`office route: replaying ${j.tbl} ${j.id}: ${errorText(err)}${TAKEN.test(errorText(err)) ? '; dropped from the journal' : ''}`)
      }
    }
  }

  private async sendMail(due: LocalMail): Promise<void> {
    const { lifeos, carrier, host } = this.deps
    const m = due.row.message
    if (m.kind !== 'mail' || !('to' in m)) return
    const id = due.row._id
    // A row still in the journal may have gone: the replay acks it, Outlook never sees it again.
    if (this.journaled('outbox', id)) return
    // Only the row as it was read: one he pulled back, changed and sent again while an earlier mail of this pass went
    // through Outlook is another mail under the same id, found with its own words on the next pass (Mail's security review).
    const seen = { version: due.row.version ?? 0, ...(due.row.editedAt !== undefined ? { editedAt: due.row.editedAt } : {}) }
    if (!(await lifeos().mutation<boolean>('outbox:localClaim', { id, host, ...seen }))) return
    this.journal('outbox', id, null)
    let sent: { id: string | null }
    try {
      sent = await carrier.sendMail({
        account: due.address,
        to: m.to.map((a) => a.address),
        cc: m.cc.map((a) => a.address),
        bcc: m.bcc.map((a) => a.address),
        subject: m.subject,
        html: cleanMailHtml(m.html || plainHtml(m.text))
      })
    } catch (err) {
      // Only a plain refusal fails the row. A timeout or an unclear end may have sent it: it stays journaled and is acked as sent.
      if (!refused(err)) throw err
      this.unjournal('outbox', id)
      await lifeos().mutation('outbox:localFailed', { id, host, error: `Outlook on ${host}: ${errorText(err)}` })
      return
    }
    this.journal('outbox', id, sent.id)
    await lifeos().mutation('outbox:localSent', { id, host, ...(sent.id ? { providerMessageId: sent.id } : {}) })
    this.unjournal('outbox', id)
  }

  /**
   * The calendar acts that wait. The first ask has the watch's own arguments (`start`), so the Convex client answers it
   * from the watch and an idle pass sends LifeOS nothing. That answer only says whether there is work: what is carried
   * is asked for over the wire, and asked again before each later act, since one he edited or took back while this pass
   * carried another, or waited for the link, must not go in its old form (`localClaim` checks no version). The
   * client keeps an ask's answer only until LifeOS's next word, and the pass's mail query or the last act's ack brings
   * one, so no ask here is served from an old answer.
   */
  private async carryOps(): Promise<void> {
    const { accounts } = this.state
    const ask = (args: { accounts?: string[] }) => this.deps.lifeos().query<LocalOp[]>('calendarOps:localDue', args)
    if (!(await ask({})).some((o) => accounts.includes(o.account))) return
    const due = await ask({ accounts })
    for (const seen of due) {
      const op = seen === due[0] ? seen : (await ask({ accounts })).find((o) => o._id === seen._id)
      if (op) await this.carryOp(op)
    }
  }

  /**
   * One calendar act. A create makes the event and sends its invitations; an answer finds the invitation by its UID;
   * a move (`update`) and a cancel find the item by the id the create reported (`providerEventId`), else by UID. A
   * meet act whose `check` asks reads the calendar first. A kind this Outlook cannot carry waits `LEAVE_MS` for a host
   * whose can, then fails in words.
   */
  private async carryOp(op: LocalOp): Promise<void> {
    const { lifeos, carrier, host } = this.deps
    const id = op._id
    if (this.journaled('calendarOps', id)) return
    const lacks = this.lacks(op)
    if (lacks && op.kind !== 'propose' && op.editedAt !== undefined && this.now - op.editedAt < LEAVE_MS) return
    if (!(await lifeos().mutation<boolean>('calendarOps:localClaim', { id, host }))) return
    const fail = (error: string, wait?: Wait) => lifeos().mutation('calendarOps:localFailed', { id, host, error, ...(wait ? { wait } : {}) })
    if (lacks) return void (await fail(lacks, 'unsupported'))
    const answer = ANSWERS[op.kind]
    const p = op.payload
    const meet = p.meet
    const quiet = !!meet?.quiet
    const span = checkSpan(op)
    const facts: OpFacts = {}
    let eventId: string | null = null
    let carried = false
    let taken = false
    try {
      if (op.kind !== 'create') {
        // The item a move or a cancel changes is the one the create made, by the id it reported; an invitation's is found by its UID.
        eventId = (op.kind === 'update' || op.kind === 'cancel' ? op.providerEventId : undefined) ?? null
        if (!eventId) {
          if (!op.uid) return void (await fail(answer ? 'The invitation has no calendar UID to find it by in Outlook.' : 'The meeting has no Outlook id or calendar UID to find it by.'))
          eventId = await carrier.eventByUid(op.uid)
        }
        if (!eventId && op.kind === 'cancel') return void (await lifeos().mutation('calendarOps:localDone', { id, host }))
        if (!eventId) return void (await fail(answer ? `Outlook on ${host} has no event for this invitation.` : `Outlook on ${host} has no event for this meeting.`))
      }
      if (op.kind === 'create' && (p.startsAt === undefined || p.endsAt === undefined)) return void (await fail('The event has no start or end.'))
      if (span) {
        // The live check: any item over the span not shown as free takes it, the act's own meeting aside. Touching is not taking.
        const passBy = new Set([meet?.ignore, op.providerEventId, eventId].filter((x): x is string => !!x))
        const items = await carrier.busyIn!(new Date(span.from).toISOString(), new Date(span.to).toISOString())
        taken = items.some((i) => takes(i, span) && !passBy.has(i.id) && !(op.uid && i.uid === op.uid))
        if (!taken) facts.checked = 'live'
      }
      if (!taken) {
        // A Teams meeting is journaled as made without its link, until the carrier says the link it made: an unclear end is acked so.
        const teams = op.kind === 'create' && meet?.video === 'teams'
        if (teams) facts.video = 'refused'
        this.journal('calendarOps', id, eventId, facts, op.kind === 'update' || op.kind === 'cancel' ? op.kind : undefined)
        carried = true
        const event = () => ({
          account: op.account,
          subject: p.title ?? '',
          start: new Date(p.startsAt!).toISOString(),
          end: new Date(p.endsAt!).toISOString(),
          location: p.location,
          body: p.notes,
          attendees: (p.attendees ?? []).map((a) => a.address),
          ...(quiet ? { quiet } : {})
        })
        if (answer) await carrier.answerEvent(eventId!, answer, p.comment)
        else if (op.kind === 'update') await carrier.updateEvent!(eventId!, changeOf(op))
        else if (op.kind === 'cancel') await carrier.cancelEvent!(eventId!, { account: op.account, quiet })
        else if (teams) {
          const made = await carrier.createTeamsEvent!(event())
          eventId = made.id
          if (made.joinUrl) {
            delete facts.video
            facts.joinUrl = made.joinUrl
          } else this.deps.log(`office route: ${id}: the meeting was made without its Teams link: ${made.refused ?? 'no link came back'}`)
        } else eventId = await carrier.createEvent(event())
      }
    } catch (err) {
      // As for mail: once Outlook was asked to send, only a plain refusal fails the op; an unclear end stays journaled and is acked as done.
      // A move or a cancel is harmless to send twice: its unclear end fails it, saying so, for his Retry.
      const unclear = carried && !refused(err)
      if (unclear && op.kind !== 'update' && op.kind !== 'cancel') throw err
      this.unjournal('calendarOps', id)
      if (unclear) return void (await fail(unsureWords(host, op.kind as Unsure, errorText(err))))
      return void (await fail(`Outlook on ${host}: ${errorText(err)}`, waitOf(err)))
    }
    // Taken: nothing was written, and LifeOS frees what it held for the act, with no alert.
    if (taken) return void (await lifeos().mutation('calendarOps:localConflicted', { id, host }))
    this.journal('calendarOps', id, eventId, facts)
    const response = answer ? ({ accept: 'accepted', decline: 'declined', tentative: 'tentative' } as const)[answer] : undefined
    await lifeos().mutation('calendarOps:localDone', { id, host, ...(eventId ? { providerEventId: eventId } : {}), ...(response ? { response } : {}), ...facts })
    this.unjournal('calendarOps', id)
  }

  /** Why this host's Outlook cannot carry the act, in words LifeOS shows him; null when it can. */
  private lacks(op: LocalOp): string | null {
    const { carrier, host } = this.deps
    if (op.kind === 'propose') return `Outlook on ${host} does not carry "propose" yet: do it in Outlook.`
    if (op.kind === 'update' && !carrier.updateEvent) return 'Outlook on this computer cannot move a meeting yet: move it in Outlook.'
    if (op.kind === 'cancel' && !carrier.cancelEvent) return 'Outlook on this computer cannot cancel a meeting yet: cancel it in Outlook.'
    if (checkSpan(op) && !carrier.busyIn) return 'Outlook on this computer cannot check the calendar before it books yet.'
    if (op.kind === 'create' && op.payload.meet?.video === 'teams' && !carrier.createTeamsEvent) return 'Outlook on this computer cannot make a Teams meeting yet.'
    return null
  }

  /**
   * Beats and pumps until the returned stop. A pass that fails waits for the next. With LifeOS's live query, a change
   * to what is due (mail sent, a calendar act queued) wakes a pass at once; the tick stays for what the watch misses.
   */
  start(): () => void {
    const tick = (fn: () => Promise<void>, what: string) => () => void fn().catch((err) => this.deps.log(`office route: ${what}: ${errorText(err)}`))
    const beat = tick(() => this.beat(), 'reporting accounts')
    const pump = tick(() => this.pump(), 'sending')
    const busy = tick(() => this.reportBusy(), 'reporting busy time')
    void this.beat()
      .then(() => this.pump())
      .then(() => this.reportBusy())
      .catch((err) => this.deps.log(`office route: ${errorText(err)}`))
    const timers = [setInterval(beat, BEAT_MS), setInterval(pump, PUMP_MS), setInterval(busy, BUSY_MS)]
    for (const t of timers) t.unref?.()
    // No `now` in the watch: LifeOS reads its own clock each time the query runs again, so mail sent after the watch began is in it.
    const { watch, host } = this.deps
    const offs = watch ? [watch('outbox:localDue', { host }, pump), watch('calendarOps:localDue', {}, pump)] : []
    return () => {
      timers.forEach(clearInterval)
      offs.forEach((off) => off())
    }
  }
}

/**
 * The span a meet act's live check reads, or null when it needs none: a create, or an update that moves, whose
 * `meet.check` asks. The buffered span LifeOS gave, else the act's own start and end.
 */
export function checkSpan(op: LocalOp): { from: number; to: number } | null {
  const { meet, startsAt, endsAt } = op.payload
  if (!meet?.check) return null
  if (op.kind !== 'create' && !(op.kind === 'update' && (startsAt !== undefined || endsAt !== undefined))) return null
  const from = meet.span?.start ?? startsAt
  const to = meet.span?.end ?? endsAt
  return from === undefined || to === undefined ? null : { from, to }
}

const BUSY_WORD: Record<BusyItem['status'], 'busy' | 'free' | 'tentative' | 'oof'> = { free: 'free', tentative: 'tentative', busy: 'busy', oof: 'oof', elsewhere: 'busy', unknown: 'busy' }

/** Outlook's items as LifeOS's busy blocks: instants, how each shows (working elsewhere and not said read as busy, as `takes` reads them), all day. */
export function busyBlocks(items: readonly BusyItem[]): { start: number; end: number; busy: 'busy' | 'free' | 'tentative' | 'oof'; allDay: boolean; id: string }[] {
  return items.flatMap((i) => {
    const [start, end] = [Date.parse(i.start), Date.parse(i.end)]
    return Number.isNaN(start) || Number.isNaN(end) || end <= start ? [] : [{ start, end, busy: BUSY_WORD[i.status], allDay: i.allDay ?? false, id: i.id }]
  })
}

/** Whether an item takes time in the span: it overlaps it (touching does not) and is not shown as free. One that does not say how it shows takes it. */
export function takes(item: BusyItem, span: { from: number; to: number }): boolean {
  if (item.status === 'free') return false
  const [start, end] = [Date.parse(item.start), Date.parse(item.end)]
  // Times Outlook gave that cannot be read take the span: a guess of free could double-book him.
  if (Number.isNaN(start) || Number.isNaN(end)) return true
  return start < span.to && span.from < end
}

/** A move's change as Outlook takes it: only the fields the act names; the people it invites and uninvites; quiet when meet says. */
function changeOf(op: LocalOp): EventChange {
  const p = op.payload
  return {
    account: op.account,
    ...(p.title !== undefined ? { subject: p.title } : {}),
    ...(p.startsAt !== undefined ? { start: new Date(p.startsAt).toISOString() } : {}),
    ...(p.endsAt !== undefined ? { end: new Date(p.endsAt).toISOString() } : {}),
    ...(p.location !== undefined ? { location: p.location } : {}),
    ...(p.notes !== undefined ? { body: p.notes } : {}),
    ...(p.attendees?.length ? { invite: p.attendees.map((a) => a.address) } : {}),
    ...(p.uninvite?.length ? { uninvite: p.uninvite } : {}),
    ...(p.meet?.quiet ? { quiet: true } : {})
  }
}

/**
 * Why a refused act may go later: Outlook here does not carry it yet (`unsupported`), or Outlook's sign-in has ended
 * (`signin`: Outlook on the web wants a sign-in; on the Mac, his answer to the Automation prompt). Else a plain failure.
 */
function waitOf(err: unknown): Wait | undefined {
  if (err instanceof NotYet) return 'unsupported'
  if (err instanceof OfficeError && err.code === 'needs-consent') return 'signin'
  return undefined
}

/** Outlook said no before anything went: not there, not allowed, no such account or mail. */
const refused = (err: unknown): boolean => err instanceof OfficeError && err.code !== 'failed'

const plainHtml = (text: string): string =>
  `<div>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r?\n/g, '<br>')}</div>`
