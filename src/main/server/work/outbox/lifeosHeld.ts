import { z } from 'zod'
import type { OutboxItem } from '@shared/contract-work-outbox'
import type { SessionMeta } from '@shared/events'
import { pressOnlyLine } from '../scope'
import { errorText, NotBuilt, type HeldRef } from '@shared/work'
import type { ActKindDef, WorkCtx } from '../modules'
import { outgoingHtml } from '../mail/outgoing'
import { outgoingMessage } from '../guests/fill'
import { holdsGuest } from '@shared/work/guestChip'
import { takeWaited } from '../mail/waited'
import { LifeosConfirmations, type SentFact } from './confirmed'
import { ActNotSent, ActStale } from './kinds'
import { shownEvent, type LifeosHeld, type Outbox } from './outbox'
import { INTERRUPTED, type HeldRow } from './store'

/**
 * The mail and calendar acts LifeOS holds for this host's threads
 * (docs/agents/work-outbox.md). A draft an agent made lives in LifeOS's
 * `outbox` (or `calendarOps`), not here: LifeOS's key for a TempCode thread
 * drafts and never sends. This file is the one owner of what the host does
 * with them:
 *
 *  - the watcher: one owner subscription to the drafts and failed sends
 *    whose origin names this host, so they are listed with this host's own
 *    held rows and nobody reads LifeOS's `outbox` for the Outbox;
 *  - the two act kinds, `mail.send` and `calendar.op`, whose `execute` is
 *    the owner's own send in LifeOS on the host's device session;
 *  - a grant made before a draft and fitting it sends the draft when the
 *    watcher first sees it; every other new draft raises the held notice;
 *  - what LifeOS says of an act stored sent (confirmed.ts): read only, so
 *    the screens say "Queued in LifeOS" until LifeOS says it went.
 *
 * Every press goes through `work.outbox.send`, never from a screen to
 * LifeOS, so the run-once claim, the linked task and the record of who
 * decided are always the host's.
 */

type LifeosRef = Extract<HeldRef, { at: 'lifeos' }>

const AddressSchema = z.object({ name: z.string().optional(), address: z.string() })
/** A mail as LifeOS holds it (`outbox.message`, kind `mail`), passed back whole on the send so what goes is what was shown. */
const MailMessageSchema = z.looseObject({
  kind: z.literal('mail'),
  accountId: z.string(),
  to: z.array(AddressSchema),
  cc: z.array(AddressSchema),
  bcc: z.array(AddressSchema),
  subject: z.string(),
  html: z.string(),
  text: z.string(),
  from: AddressSchema.optional()
})
export const MailSendPayloadSchema = z.object({
  /** the `outbox` row */
  id: z.string(),
  /** LifeOS's own status of the row when it was read: `draft` or `failed` */
  status: z.string(),
  message: MailMessageSchema,
  /** why LifeOS's last send of it failed */
  error: z.string().optional(),
  /** the mail a reply answers, as LifeOS puts it under the body (`compose.get`'s quote, html); read with the item, so the Outbox shows all that goes */
  quote: z.string().optional(),
  /** when LifeOS last saw the row edited, as read with the item: a send names it, so a row edited after it was shown never goes on that press */
  editedAt: z.number().optional()
})
export type MailSendPayload = z.infer<typeof MailSendPayloadSchema>

/** What a grant fixes for mail: every recipient must be one of these people or at one of these domains, from this account when it names one. */
export const MailSendMatcherSchema = z
  .object({
    accountId: z.string().optional(),
    recipients: z.array(z.string().min(3)).max(50).optional(),
    domains: z.array(z.string().min(3)).max(20).optional()
  })
  .refine((m) => (m.recipients?.length ?? 0) + (m.domains?.length ?? 0) > 0, 'a mail grant names the people or the domains it is for')
export type MailSendMatcher = z.infer<typeof MailSendMatcherSchema>

const lower = (text: string): string => text.trim().toLowerCase()
const domainOf = (address: string): string => lower(address).split('@').pop() ?? ''
const everyone = (m: MailSendPayload['message']): string[] => [...m.to, ...m.cc, ...m.bcc].map((a) => lower(a.address))

export function mailGrantFits(m: MailSendMatcher, p: MailSendPayload): boolean {
  if (m.accountId && m.accountId !== p.message.accountId) return false
  const people = new Set((m.recipients ?? []).map(lower))
  // A domain fits itself only: `purdue.edu` does not let mail go to `evil-purdue.edu` or to a subdomain nobody named.
  const domains = new Set((m.domains ?? []).map((d) => lower(d).replace(/^@/, '')))
  const all = everyone(p.message)
  return all.length > 0 && all.every((address) => people.has(address) || domains.has(domainOf(address)))
}

const names = (list: readonly { name?: string | undefined; address: string }[]): string => {
  const shown = list.slice(0, 3).map((a) => a.name?.trim() || a.address)
  return list.length > 3 ? `${shown.join(', ')} and ${list.length - 3} more` : shown.join(', ')
}
export function mailWords(p: MailSendPayload): { summary: string; verb: string } {
  const to = [...p.message.to, ...p.message.cc, ...p.message.bcc]
  const subject = p.message.subject.replace(/\s+/g, ' ').trim()
  return { summary: `Send to ${to.length ? names(to) : 'nobody yet'}: ${subject || '(no subject)'}`.slice(0, 240), verb: 'Send' }
}

export const CALENDAR_OP_KINDS = ['create', 'update', 'accept', 'decline', 'tentative', 'propose', 'cancel'] as const
export type CalendarOpKind = (typeof CALENDAR_OP_KINDS)[number]

/** What a calendar act changes (`calendarOps.payload`); the fields an edit may set. */
export const CalendarFieldsSchema = z.object({
  title: z.string().max(500).optional(),
  startsAt: z.number().optional(),
  endsAt: z.number().optional(),
  allDay: z.boolean().optional(),
  location: z.string().max(500).optional(),
  notes: z.string().max(20_000).optional(),
  attendees: z.array(z.object({ address: z.string().max(320), name: z.string().max(200).optional() })).max(100).optional(),
  uninvite: z.array(z.string().max(320)).max(100).optional(),
  comment: z.string().max(2_000).optional(),
  proposedStart: z.number().optional(),
  proposedEnd: z.number().optional(),
  series: z.boolean().optional()
})
export type CalendarFields = z.infer<typeof CalendarFieldsSchema>

/**
 * A calendar act as LifeOS holds it (`calendarOps`, milestone 24), kept whole since LifeOS owns
 * its shape, with the title of the event it answers or changes (`eventTitle`) as this host read it.
 */
export const CalendarOpPayloadSchema = z.looseObject({
  id: z.string(),
  kind: z.enum(CALENDAR_OP_KINDS).optional(),
  status: z.string().optional(),
  account: z.string().optional(),
  eventId: z.string().optional(),
  calendarId: z.string().optional(),
  route: z.string().optional(),
  sector: z.string().optional(),
  plain: z.boolean().optional(),
  editedAt: z.number().optional(),
  payload: z.looseObject(CalendarFieldsSchema.shape).optional(),
  eventTitle: z.string().optional(),
  /** the act's event as read for the Outbox (start, end, place); the press refuses an event that changed since */
  eventStartsAt: z.number().optional(),
  eventEndsAt: z.number().optional(),
  eventLocation: z.string().optional()
})
export type CalendarOpPayload = z.infer<typeof CalendarOpPayloadSchema>

/** The kinds a grant may take: an invitation's answer, or an invite. A change to or cancel of an event is always his press. */
export const GRANTABLE_CALENDAR_KINDS = ['create', 'accept', 'decline', 'tentative'] as const

/** A grant for calendar acts: one kind on one account's one calendar, and for an invite, only these people. */
export const CalendarOpMatcherSchema = z
  .object({
    kind: z.enum(GRANTABLE_CALENDAR_KINDS),
    account: z.string().max(320).nullable(),
    calendarId: z.string().max(500).nullable(),
    attendees: z.array(z.string().max(320)).min(1).max(50).optional()
  })
  .strict()
export type CalendarOpMatcher = z.infer<typeof CalendarOpMatcherSchema>

const addressesOf = (p: CalendarOpPayload): string[] => (p.payload?.attendees ?? []).map((a) => a.address.trim().toLowerCase())

/** A grant fits an act of its kind on its account that invites no one the grant does not name. */
export function calendarGrantFits(m: CalendarOpMatcher, p: CalendarOpPayload): boolean {
  if (m.kind !== p.kind || m.account !== (p.account ?? null) || m.calendarId !== (p.calendarId ?? null)) return false
  // A grant that writes nothing but answers or invites: a change of an existing event's fields never fits one.
  const changes = p.payload ?? {}
  if (changes.uninvite?.length || changes.series) return false
  const invited = addressesOf(p)
  if (m.kind !== 'create') return invited.length === 0
  // An invite grant names its people: an event that invites nobody, or anyone else, is his press.
  const named = new Set((m.attendees ?? []).map((a) => a.trim().toLowerCase()))
  return invited.length > 0 && invited.every((a) => named.has(a))
}

const quoted = (title: string): string => `"${title.replace(/\s+/g, ' ').trim().slice(0, 120)}"`

/** The act in his words: what it does, to which event. */
export function calendarWords(p: CalendarOpPayload): { summary: string; verb: string } {
  const title = quoted(p.payload?.title ?? p.eventTitle ?? 'the event')
  const invited = p.payload?.attendees ?? []
  const people = invited.length ? names(invited) : ''
  const summary = (() => {
    switch (p.kind) {
      case 'create':
        return people ? `Invite ${people} to ${title}` : `Add ${title} to the calendar`
      case 'update':
        return people ? `Change ${title} and invite ${people}` : `Change ${title}`
      case 'accept':
        return `Accept ${title}`
      case 'decline':
        return `Decline ${title}`
      case 'tentative':
        return `Answer maybe to ${title}`
      case 'propose':
        return `Propose a new time for ${title}`
      case 'cancel':
        return `Cancel ${title}`
      default:
        return 'A calendar change'
    }
  })()
  return { summary: summary.slice(0, 240), verb: 'Send' }
}

/** LifeOS's function names, in one place (architecture §4.3; `calendarOps` is milestone 24's and answers "not built" until it is deployed). */
export const LIFEOS_HELD_FNS = {
  mailHeld: 'outboxHeld:held',
  mailGet: 'compose:get',
  mailSend: 'compose:send',
  mailRetry: 'compose:retry',
  mailSave: 'compose:save',
  mailDiscard: 'compose:discard',
  mailCancel: 'compose:cancel',
  mailSendNow: 'compose:sendNow',
  mailReschedule: 'compose:reschedule',
  calendarHeld: 'calendarOps:held',
  calendarGet: 'calendarOps:get',
  calendarSave: 'calendarOps:save',
  calendarSend: 'calendarOps:send',
  calendarDiscard: 'calendarOps:discard',
  eventGet: 'events:get',
  sources: 'sources:list'
} as const

/** A function LifeOS does not have yet says so by name; anything else is LifeOS's own word. */
const notDeployed = (err: unknown): boolean => /could not find public function|is not a function|unknown function/i.test(errorText(err))

interface OutboxDoc {
  _id: string
  _creationTime: number
  status: string
  message: { kind: string } & Record<string, unknown>
  sector?: string
  error?: string
  editedAt?: number
  sendAt?: number
  scheduled?: boolean
  sendZone?: string
  origin?: { app?: string; threadId?: string; host?: string; workspaceId?: string; routineRunId?: string }
}

export interface LifeosHeldDeps {
  ctx: WorkCtx
  outbox: Outbox
  /** the thread a LifeOS origin names, when this host still has it */
  /** (`scope` with the rest: `pressOnlyLine` reads a row without one as a thread in a repo) */
  session(id: string): Pick<SessionMeta, 'id' | 'scope' | 'linkFrom' | 'parentId' | 'startedBy' | 'farStarter' | 'projectPress' | 'openedRepo'> | null
}

export class LifeosHeldItems implements LifeosHeld {
  private mail: OutboxItem[] = []
  private calendar: OutboxItem[] = []
  /** the thread each listed item's draft names, by its ref: an item names only a thread of this computer */
  private threads = { mail: new Map<string, string>(), calendar: new Map<string, string>() }
  /** refs the watcher has seen, so a draft is told and offered to the grants once */
  private readonly seen = new Set<string>()
  private first = { mail: true, calendar: true }
  /** the titles of the events calendar acts answer, read once each: an act holds only the event's id */
  private readonly eventTitles = new Map<string, string>()
  /** each act's event as last read: what the screens show and the press checks (milestone 50's hold review, 29) */
  private readonly eventFacts = new Map<string, { startsAt?: number; endsAt?: number; location?: string }>()

  private readonly said: LifeosConfirmations

  constructor(private readonly deps: LifeosHeldDeps) {
    this.said = new LifeosConfirmations({
      ctx: deps.ctx,
      changed: (id) => {
        const row = deps.outbox.store.get(id)
        if (row) deps.outbox.changed(deps.outbox.wire(row))
      }
    })
  }

  sentFact(row: HeldRow): SentFact | undefined {
    return this.said.fact(row)
  }

  /** One pass of the reads behind `sentFact`, now (single-flight with the pass's own clock). */
  readSent(): Promise<void> {
    return this.said.pass()
  }

  /** Watch LifeOS while Work is on. Returns its stop. The subscriptions come back by themselves after a reconnect. */
  start(): () => void {
    const { ctx } = this.deps
    // A LifeOS act just stored sent is asked about at once; the rest on the pass's own clock.
    const offSent = this.deps.outbox.store.onChange((row) => {
      if (row.state === 'sent' && row.runKey.startsWith('lifeos:')) void this.said.pass()
    })
    this.said.start()
    const offMail = ctx.lifeos.subscribe<OutboxDoc[]>(LIFEOS_HELD_FNS.mailHeld, { host: ctx.host }, (rows) => void this.took('mail', rows ?? []))
    // Until LifeOS has calendar writes this subscription fails quietly and lists nothing.
    const offCalendar = ctx.lifeos.subscribe<Record<string, unknown>[]>(LIFEOS_HELD_FNS.calendarHeld, { host: ctx.host }, (rows) => void this.took('calendar', rows ?? []))
    return () => {
      offSent()
      this.said.stop()
      offMail()
      offCalendar()
      this.mail = []
      this.calendar = []
      this.first = { mail: true, calendar: true }
      this.deps.outbox.changed(null)
    }
  }

  items(): OutboxItem[] {
    return [...this.mail, ...this.calendar]
  }

  threadOf(ref: LifeosRef): string | null {
    return this.threads[ref.table === 'outbox' ? 'mail' : 'calendar'].get(ref.id) ?? null
  }

  relist(item: OutboxItem): void {
    const key = keyOf(item.ref)
    // The item read now already carries the revision its changed event moved on to (`boundBump`).
    const swap = (list: OutboxItem[]): OutboxItem[] => list.map((i) => (keyOf(i.ref) === key ? item : i))
    if (item.kind === 'calendar.op') this.calendar = swap(this.calendar)
    else this.mail = swap(this.mail)
    this.deps.outbox.changed(null)
  }

  loaded(): boolean {
    return !this.first.mail
  }
  loadedTables(): { outbox: boolean; calendarOps: boolean } {
    return { outbox: !this.first.mail, calendarOps: !this.first.calendar }
  }

  async read(ref: LifeosRef): Promise<OutboxItem | null> {
    if (ref.table === 'calendarOps') {
      // Read fresh: what the press sends is what LifeOS holds now, not what the watcher saw last.
      const row = await this.calendarRow(ref.id)
      if (!row || (row.origin as { host?: string } | undefined)?.host !== this.deps.ctx.host) return null
      // The event read fresh too: a held act binds the time he is shown, and the press checks it.
      if (typeof row.eventId === 'string') this.eventTitles.delete(row.eventId)
      await this.titlesFor([row])
      return this.calendarItem(row)
    }
    let got: { row: OutboxDoc; quote?: string } | null
    try {
      got = await this.deps.ctx.lifeos.owner().query<{ row: OutboxDoc; quote?: string } | null>(LIFEOS_HELD_FNS.mailGet, { id: ref.id })
    } catch (err) {
      // An id LifeOS cannot read is no held item; LifeOS out of reach is said as it is.
      if (/validat|invalid|not found|does not match/i.test(errorText(err))) return null
      throw err
    }
    const row = got?.row
    // Only this host's own: a press through this host never reaches a draft another host's thread, or no thread, made.
    if (!row || row.origin?.host !== this.deps.ctx.host) return null
    // The quote goes under a reply's body (milestone 50's hold review, 28): the item read for his eyes carries it.
    return this.mailItem(row, got?.quote)
  }

  // ── Send later: LifeOS is a held mail's only timer ──────────────────────

  async scheduleMail(payload: unknown, time: { at: number; zone?: string; cancelIfReply?: boolean }): Promise<void> {
    const p = MailSendPayloadSchema.parse(payload)
    const shown = p.editedAt !== undefined ? { editedAt: p.editedAt } : {}
    await this.deps.ctx.lifeos.owner().mutation(LIFEOS_HELD_FNS.mailSend, {
      id: p.id,
      message: outgoingMessage(this.deps.ctx, p.message, outgoingHtml),
      cause: 'press',
      sendAt: time.at,
      ...(time.zone ? { sendZone: time.zone } : {}),
      ...(time.cancelIfReply !== undefined ? { cancelIfReply: time.cancelIfReply } : {}),
      ...shown
    })
  }

  async cancelMail(id: string): Promise<boolean> {
    return (await this.deps.ctx.lifeos.owner().mutation<boolean>(LIFEOS_HELD_FNS.mailCancel, { id })) === true
  }

  async sendMailNow(id: string): Promise<void> {
    await this.deps.ctx.lifeos.owner().mutation(LIFEOS_HELD_FNS.mailSendNow, { id })
  }

  async rescheduleMail(id: string, time: { at: number; zone?: string; cancelIfReply?: boolean }): Promise<void> {
    await this.deps.ctx.lifeos.owner().mutation(LIFEOS_HELD_FNS.mailReschedule, { id, sendAt: time.at, ...(time.zone ? { sendZone: time.zone } : {}), ...(time.cancelIfReply !== undefined ? { cancelIfReply: time.cancelIfReply } : {}) })
  }

  async mailStatus(id: string): Promise<string | null> {
    const got = await this.deps.ctx.lifeos.owner().query<{ row: OutboxDoc } | null>(LIFEOS_HELD_FNS.mailGet, { id })
    return got?.row ? String(got.row.status) : null
  }

  async discard(ref: LifeosRef): Promise<void> {
    const owner = this.deps.ctx.lifeos.owner()
    if (ref.table === 'outbox') await owner.mutation(LIFEOS_HELD_FNS.mailDiscard, { id: ref.id })
    else await owner.mutation(LIFEOS_HELD_FNS.calendarDiscard, { id: ref.id }).catch(calendarNotBuilt)
  }

  async edit(ref: LifeosRef, payload: unknown): Promise<OutboxItem> {
    if (ref.table === 'calendarOps') return this.editCalendar(ref, payload)
    const now = await this.read(ref)
    if (!now) throw new Error('LifeOS no longer holds that item')
    if (now.state !== 'held') throw new Error('This mail is no longer a draft; it cannot be changed.')
    const next = MailSendPayloadSchema.shape.message.parse((payload as { message?: unknown } | null)?.message ?? payload)
    // The account and the thread it answers stay the draft's own: an edit changes what is said and to whom.
    const kept = (now.payload as MailSendPayload).message
    await this.deps.ctx.lifeos.owner().mutation(LIFEOS_HELD_FNS.mailSave, { id: ref.id, message: { ...kept, to: next.to, cc: next.cc, bcc: next.bcc, subject: next.subject, html: next.html, text: next.text } })
    const after = await this.read(ref)
    if (!after) throw new Error('LifeOS no longer holds that item')
    return after
  }

  /**
   * A held calendar act rewritten through `calendarOps.save`. Its kind, event and account stay the
   * act's own: an edit changes what the act says (the time, the place, the words, who is asked).
   */
  private async editCalendar(ref: LifeosRef, payload: unknown): Promise<OutboxItem> {
    const now = await this.read(ref)
    if (!now) throw new Error('LifeOS no longer holds that item')
    if (now.state !== 'held' && now.state !== 'failed') throw new Error('This calendar change is already on its way; it cannot be changed.')
    const row = now.payload as CalendarOpPayload
    const given = (payload as { payload?: unknown } | null)?.payload ?? payload
    const fields = CalendarFieldsSchema.parse(Object.fromEntries(Object.entries((given ?? {}) as Record<string, unknown>).filter(([key]) => key in CalendarFieldsSchema.shape)))
    const next = CalendarFieldsSchema.parse({ ...row.payload, ...fields })
    const owner = this.deps.ctx.lifeos.owner()
    // A new Google event names its calendar by the source that syncs it; an Outlook one by its account.
    let target: { sourceId: string } | { account: string } | Record<string, never> = {}
    if (row.kind === 'create' && row.route !== 'local') {
      // The source of this account's calendar, never another account's that shares it: an edit must not move the event.
      const sources = await owner.query<{ _id: string; kind: string; channel?: string; account?: string }[]>(LIFEOS_HELD_FNS.sources, {})
      const own = sources.find((s) => s.kind === 'gcal' && s.channel === row.calendarId && s.account?.toLowerCase() === row.account?.toLowerCase())
      if (!own) throw new Error('LifeOS no longer syncs the calendar this event goes on; discard it and ask again.')
      target = { sourceId: own._id }
    } else if (row.route === 'local' && row.account) target = { account: row.account }
    // A Google act on an event takes its calendar from the event; an Outlook one keeps the account it was going through.
    await owner.mutation(LIFEOS_HELD_FNS.calendarSave, {
      id: ref.id,
      kind: row.kind,
      ...(row.eventId ? { eventId: row.eventId } : {}),
      ...target,
      payload: next
    })
    const after = await this.read(ref)
    if (!after) throw new Error('LifeOS no longer holds that item')
    return after
  }

  private async calendarRow(id: string): Promise<Record<string, unknown> | null> {
    try {
      return await this.deps.ctx.lifeos.owner().query<Record<string, unknown>>(LIFEOS_HELD_FNS.calendarGet, { id })
    } catch (err) {
      if (/validat|invalid|not found|does not match|no such/i.test(errorText(err))) return null
      return calendarNotBuilt(err)
    }
  }

  /** Reads the title of each event these acts name that this host has not read yet. A failed read leaves the words generic. */
  private async titlesFor(rows: Record<string, unknown>[]): Promise<void> {
    const ids = [...new Set(rows.flatMap((row) => (typeof row.eventId === 'string' && !this.eventTitles.has(row.eventId) ? [row.eventId] : [])))]
    const owner = this.deps.ctx.lifeos.owner()
    await Promise.all(
      ids.map(async (id) => {
        const event = await owner.query<{ title?: string; startsAt?: number; endsAt?: number; location?: string } | null>(LIFEOS_HELD_FNS.eventGet, { id }).catch(() => null)
        if (event?.title) this.eventTitles.set(id, event.title)
        if (event) this.eventFacts.set(id, { startsAt: event.startsAt, endsAt: event.endsAt, location: event.location })
      })
    )
  }

  // ── the watcher ───────────────────────────────────────────────────────

  private async took(what: 'mail' | 'calendar', rows: unknown[]): Promise<void> {
    const { outbox, ctx } = this.deps
    try {
      if (what === 'calendar') await this.titlesFor(rows as Record<string, unknown>[])
      const items = what === 'mail' ? (rows as OutboxDoc[]).flatMap((row) => this.mailItem(row) ?? []) : (rows as Record<string, unknown>[]).flatMap((row) => this.calendarItem(row) ?? [])
      if (what === 'mail') this.mail = items
      else this.calendar = items
      this.threads[what] = new Map((rows as Pick<OutboxDoc, '_id' | 'origin'>[]).flatMap((row) => (row.origin?.threadId ? [[row._id, row.origin.threadId] as const] : [])))
      const first = this.first[what]
      this.first[what] = false
      const listed = new Set<string>()
      let ask = false
      for (const item of items) {
        const key = keyOf(item.ref)
        listed.add(key)
        const row = outbox.store.byRef(item.ref)
        // A row stored sent that LifeOS lists again (a draft he took back, a failed send) is asked about now.
        if (row?.state === 'sent') ask = true
        // A send this host recorded as gone came back failed in LifeOS's own lane: it waits on him again.
        if (row?.state === 'sent' && item.state === 'failed') outbox.store.failSent(row.id, item.error ?? 'LifeOS could not send it')
        if (this.seen.has(key)) continue
        this.seen.add(key)
        // A draft made while a fitting grant stood goes at once; any other is told as held. What was already
        // waiting when the host came up is offered to the grants and told to nobody a second time.
        // A mail he scheduled was his press already: it is offered to no grant and told to nobody.
        if (item.scheduledFor !== undefined) continue
        await outbox.offer(item, { quiet: first })
      }
      if (what === 'mail') {
        await this.settleInterrupted(listed)
        await this.settleScheduled(items)
      }
      if (ask) void this.said.pass()
      outbox.changed(null)
    } catch (err) {
      ctx.log(`outbox: LifeOS's held ${what} could not be read: ${errorText(err)}`)
    }
  }

  /**
   * A mail whose send the host was stopped in the middle of: LifeOS knows
   * whether it went. A row LifeOS has queued, is sending or has sent did go
   * (`sent`); one LifeOS still holds as a draft did not, and is left failed
   * for him to send again; one LifeOS no longer has is gone.
   */
  /**
   * A mail he scheduled through the hold, as LifeOS's own timer left it (docs/agents/work-outbox.md "Send later"):
   * still listed with its time, it waits; listed as a draft or a failed send, he or LifeOS took it back, and it waits
   * on him again; gone from the list, LifeOS is asked: queued, sending or sent means it went, and the thread hears it
   * and the linked task completes, once; a draft means it came back; none means LifeOS no longer has it.
   */
  async settleScheduled(items: readonly OutboxItem[]): Promise<void> {
    const { outbox, ctx } = this.deps
    for (const seen of outbox.store.scheduledInLifeos()) {
      const m = /^lifeos:outbox:(.+)$/.exec(seen.runKey)
      if (!m) continue
      const id = m[1]!
      const listed = items.find((i) => i.ref.at === 'lifeos' && i.ref.id === id)
      // Listed with its time and not to be taken back, it still waits for LifeOS's timer.
      if (listed?.scheduledFor !== undefined && !seen.cancelWanted) continue
      try {
        // Under the item's own lock: a Send later, a move or a Cancel send under way finishes first, and what is read
        // here is read after it. Every write names the generation read here.
        await outbox.withLock({ at: 'lifeos', table: 'outbox', id }, async () => {
          const row = outbox.store.get(seen.id)
          if (!row || row.state !== 'scheduled') return
          // Its thread was removed while LifeOS held the time: taken back first (the drain asks again on its beat too).
          if (row.cancelWanted && (await this.cancelMail(id).catch(() => false))) {
            outbox.store.putAwayScheduled(row.id, 'The thread that made this was deleted.')
            return
          }
          const gen = row.scheduleGen
          const status = await this.mailStatus(id)
          if (status === null) outbox.store.settleScheduled(row.id, 'stale', 'LifeOS no longer has this mail', gen)
          else if (status === 'sent') {
            // Told once, and only once LifeOS says it went.
            const went = outbox.store.settleScheduled(row.id, 'sent', null, gen)
            if (went) outbox.scheduledWent(went)
          } else if (status === 'draft' || status === 'failed') outbox.store.unschedule(row.id, status === 'failed' ? 'LifeOS could not send it' : null, gen)
        })
      } catch (err) {
        ctx.log(`outbox: could not ask LifeOS about scheduled item ${seen.n}: ${errorText(err)}`)
      }
    }
  }

  private async settleInterrupted(listed: ReadonlySet<string>): Promise<void> {
    const { outbox, ctx } = this.deps
    for (const row of outbox.store.list({ show: 'waiting', limit: 500 })) {
      if (row.state !== 'failed' || row.error !== INTERRUPTED || row.kind !== 'mail.send') continue
      const m = /^lifeos:outbox:(.+)$/.exec(row.runKey)
      if (!m || listed.has(`outbox:${m[1]}`)) continue
      try {
        const got = await ctx.lifeos.owner().query<{ row: OutboxDoc } | null>(LIFEOS_HELD_FNS.mailGet, { id: m[1] })
        if (!got?.row) outbox.store.settleFailed(row.id, 'stale', 'LifeOS no longer has this mail')
        else if (['queued', 'sending', 'sent'].includes(got.row.status)) outbox.store.settleFailed(row.id, 'sent')
      } catch (err) {
        ctx.log(`outbox: could not ask LifeOS whether item ${row.n} went: ${errorText(err)}`)
      }
    }
  }

  private mailItem(row: OutboxDoc, quote?: string): OutboxItem | null {
    // A mail he scheduled stays listed with its time and Cancel until it goes; it waits on nobody, so it is `sending`.
    const scheduled = row.status === 'queued' && row.scheduled === true && typeof row.sendAt === 'number'
    if (row.message?.kind !== 'mail' || (row.status !== 'draft' && row.status !== 'failed' && !scheduled)) return null
    const payload = MailSendPayloadSchema.safeParse({ id: row._id, status: row.status, message: row.message, ...(row.error ? { error: row.error } : {}), ...(quote ? { quote } : {}), ...(typeof row.editedAt === 'number' ? { editedAt: row.editedAt } : {}) })
    if (!payload.success) return null
    const words = mailWords(payload.data)
    const session = row.origin?.threadId ? this.deps.session(row.origin.threadId) : null
    // (a thread of a repo with several jobs: the job of the mail's own sector)
    const scope = session ? this.deps.ctx.scopeOf(session.id, { sector: row.sector }) : null
    const at = row.editedAt ?? row._creationTime
    return {
      ref: { at: 'lifeos', table: 'outbox', id: row._id },
      kind: 'mail.send',
      workspaceId: scope?.workspaceId ?? row.origin?.workspaceId ?? null,
      // A moved or deleted origin no longer proves that a job's automatic approval applies.
      ...(row.origin?.threadId && pressOnlyLine(this.deps.session, row.origin.threadId) ? { pressOnly: true as const } : {}),
      sessionId: session?.id ?? null,
      sector: row.sector ?? scope?.sector ?? null,
      summary: words.summary,
      verb: words.verb,
      account: payload.data.message.from?.address ?? null,
      state: row.status === 'failed' ? 'failed' : scheduled ? 'sending' : 'held',
      ...(scheduled ? { scheduledFor: row.sendAt as number, ...(typeof row.sendZone === 'string' ? { scheduledZone: row.sendZone } : {}) } : {}),
      payload: payload.data,
      createdAt: Math.round(row._creationTime),
      decidedBy: null,
      decidedAt: null,
      n: null,
      why: 'lifeos',
      grantId: null,
      error: row.status === 'failed' ? (row.error ?? 'LifeOS could not send it') : null,
      result: null,
      // The host's own stamp put the run there (catch.ts): a routine's draft fits only that routine's grants.
      routineRunId: row.origin?.routineRunId ?? null,
      updatedAt: Math.round(at)
    }
  }

  private calendarItem(row: Record<string, unknown>): OutboxItem | null {
    const id = typeof row._id === 'string' ? row._id : null
    const origin = (row.origin ?? {}) as { threadId?: string; workspaceId?: string; routineRunId?: string }
    if (!id) return null
    const session = origin.threadId ? this.deps.session(origin.threadId) : null
    const scope = session ? this.deps.ctx.scopeOf(session.id, { sector: typeof row.sector === 'string' ? row.sector : null }) : null
    const text = (key: string): string | null => (typeof row[key] === 'string' && (row[key] as string).trim() ? (row[key] as string).trim() : null)
    const at = typeof row.editedAt === 'number' ? row.editedAt : typeof row._creationTime === 'number' ? row._creationTime : 0
    const failed = row.status === 'failed'
    const eventTitle = typeof row.eventId === 'string' ? this.eventTitles.get(row.eventId) : undefined
    const facts = typeof row.eventId === 'string' ? this.eventFacts.get(row.eventId) : undefined
    const payload = CalendarOpPayloadSchema.parse({
      ...row,
      id,
      ...(eventTitle ? { eventTitle } : {}),
      ...(typeof facts?.startsAt === 'number' ? { eventStartsAt: facts.startsAt } : {}),
      ...(typeof facts?.endsAt === 'number' ? { eventEndsAt: facts.endsAt } : {}),
      ...(typeof facts?.location === 'string' ? { eventLocation: facts.location } : {})
    })
    return {
      ref: { at: 'lifeos', table: 'calendarOps', id },
      kind: 'calendar.op',
      workspaceId: scope?.workspaceId ?? origin.workspaceId ?? null,
      ...(origin.threadId && pressOnlyLine(this.deps.session, origin.threadId) ? { pressOnly: true as const } : {}),
      sessionId: session?.id ?? null,
      sector: text('sector') ?? scope?.sector ?? null,
      summary: calendarWords(payload).summary,
      verb: 'Send',
      account: text('account'),
      state: failed ? 'failed' : 'held',
      payload,
      createdAt: Math.round(typeof row._creationTime === 'number' ? row._creationTime : at),
      decidedBy: null,
      decidedAt: null,
      n: null,
      why: 'lifeos',
      grantId: null,
      error: failed ? (text('error') ?? 'LifeOS could not carry it out') : null,
      result: null,
      routineRunId: origin.routineRunId ?? null,
      // A view from before the act's event changed names an older revision: it moves on whenever the bound event does, kept across restarts.
      updatedAt: Math.round(at) + this.deps.outbox.store.boundBump(id, shownEvent(payload))
    }
  }
}

const keyOf = (ref: HeldRef): string => (ref.at === 'lifeos' ? `${ref.table}:${ref.id}` : `host:${ref.id}`)
const calendarNotBuilt = (err: unknown): never => {
  if (notDeployed(err)) throw new NotBuilt('calendar acts in LifeOS', 24)
  throw err
}

/** `mail.send`: the owner's own `compose.send` on the host's device session, with exactly the mail that was shown. */
export const mailSendKind: ActKindDef<MailSendPayload, MailSendMatcher> = {
  kind: 'mail.send',
  store: 'lifeos',
  payload: MailSendPayloadSchema,
  matcher: MailSendMatcherSchema,
  words: mailWords,
  // A mail that carries a guest link goes on his own press alone: no grant fits it, so its address never leaves unseen.
  // A mail that names a guest link anywhere (a chip, or an address in its words or the quote under them) goes on his own
  // press alone: no grant fits it, so no address leaves unseen.
  matches: (m, p) => !holdsGuest(p) && mailGrantFits(m, p),
  async execute(p, ctx) {
    const owner = ctx.lifeos.owner()
    const cause = ctx.decidedBy === 'owner' ? 'press' : 'grant'
    // What LifeOS holds now decides how it goes: a draft is sent with the mail he was shown, a failed send is queued again.
    const now = await owner.query<{ row: OutboxDoc; quote?: string } | null>(LIFEOS_HELD_FNS.mailGet, { id: p.id })
    if (!now?.row) throw new ActStale('LifeOS no longer has this mail')
    // A grant's send of a mail that names a guest link anywhere, the quote LifeOS puts under a reply included, waits for his press.
    if (cause === 'grant' && (holdsGuest(p) || holdsGuest(now.row.message) || holdsGuest(now.quote))) throw new ActNotSent('This mail carries a guest link, so it goes only on his press.')
    // What goes is the mail as it was shown: a row edited since (in another app, by the thread's agent) is refused, as a calendar act is.
    const waiting = now.row.status === 'draft' || now.row.status === 'failed'
    if (waiting && p.editedAt !== undefined && now.row.editedAt !== p.editedAt) throw new ActStale('The mail was edited since it was shown')
    // LifeOS checks the edit time again in the write's own transaction, so an edit after this read never goes on this press.
    const shown = p.editedAt !== undefined ? { editedAt: p.editedAt } : {}
    if (now.row.status === 'failed') await owner.mutation(LIFEOS_HELD_FNS.mailRetry, { id: p.id, ...shown })
    // The outgoing rules clean the HTML first: Outlook takes it as it is, and a draft can carry a raw signature.
    else if (now.row.status === 'draft') {
      // Due at once only for his own press that already waited out the undo time in the window (work/mail/waited.ts);
      // a grant never is, and LifeOS refuses `immediate` with `cause: 'grant'` besides.
      const immediate = takeWaited(p.id) && cause === 'press'
      await owner.mutation(LIFEOS_HELD_FNS.mailSend, { id: p.id, message: outgoingMessage(ctx, p.message, outgoingHtml), cause, ...(immediate ? { immediate: true } : {}), ...shown })
    }
    else if (!['queued', 'sending', 'sent'].includes(now.row.status)) throw new ActStale(`LifeOS holds this mail as ${now.row.status}`)
    // Already queued, sending or sent: it went by another hand (LifeOS's own app); nothing is sent twice.
    // What the thread's Results keep: LifeOS took it and holds it for his undo time, so it is queued, not yet sent (confirmed.ts reads when it went).
    return { summary: mailWords(p).summary.replace(/^Send to/, 'Queued to send to'), ref: { at: 'lifeos', table: 'outbox', id: p.id } }
  },
  wayBack: () => null
}

/**
 * `calendar.op`: the owner's `calendarOps.send` (milestone 24), on the act as LifeOS holds it at
 * the press. An act that changed since it was shown goes stale rather than going as it is now;
 * one already queued, sending or done went by another hand, and nothing goes twice.
 */
export const calendarOpKind: ActKindDef<CalendarOpPayload, CalendarOpMatcher> = {
  kind: 'calendar.op',
  store: 'lifeos',
  payload: CalendarOpPayloadSchema,
  matcher: CalendarOpMatcherSchema,
  words: calendarWords,
  // An invite whose words name a guest link is his press, as a mail's is.
  matches: (m, p) => !holdsGuest(p) && calendarGrantFits(m, p),
  // Too late once the event has begun: the one it answers, or the one it makes.
  by: (p) => p.eventStartsAt ?? p.payload?.startsAt ?? null,
  async execute(p, ctx) {
    const owner = ctx.lifeos.owner()
    const cause = ctx.decidedBy === 'owner' ? 'press' : 'grant'
    const now = await owner.query<{ status?: string; editedAt?: number } | null>(LIFEOS_HELD_FNS.calendarGet, { id: p.id }).catch((err: unknown) => {
      if (/validat|invalid|not found|does not match|no such/i.test(errorText(err))) return null
      return calendarNotBuilt(err)
    })
    if (!now) throw new ActStale('LifeOS no longer has this calendar change')
    if (now.status === 'draft' || now.status === 'failed') {
      if (p.editedAt === undefined || now.editedAt !== p.editedAt) throw new ActStale('The calendar change was edited since it was shown')
      // An act on an event goes only bound to that event as read: one whose event could not be read is refused (the hold review).
      if (p.eventId && p.eventStartsAt === undefined) throw new ActStale("The event could not be read, so what this answers was not shown")
      if (p.eventId && p.eventStartsAt !== undefined) {
        const event = await owner.query<{ title?: string; startsAt?: number; endsAt?: number; location?: string } | null>(LIFEOS_HELD_FNS.eventGet, { id: p.eventId }).catch(() => null)
        if (!event || shownEvent({ eventTitle: event.title, eventStartsAt: event.startsAt, eventEndsAt: event.endsAt, eventLocation: event.location }) !== shownEvent(p))
          throw new ActStale('The event changed since it was shown')
      }
      // LifeOS checks it again in the send's own transaction, so an edit after this read never goes on this press (milestone 50's hold review, 20).
      await owner.mutation(LIFEOS_HELD_FNS.calendarSend, { id: p.id, cause, editedAt: p.editedAt })
    } else if (!['queued', 'sending', 'done'].includes(now.status ?? '')) throw new ActStale(`LifeOS holds this calendar change as ${now.status}`)
    // Queued until the calendar takes it: the Results row claims no more than that.
    return { summary: `Queued in LifeOS: ${calendarWords(p).summary}`, ref: { at: 'lifeos', table: 'calendarOps', id: p.id } }
  },
  wayBack: () => null
}
