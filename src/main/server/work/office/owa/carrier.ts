import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { OfficeAppState } from '@shared/contract-work-office'
import { OfficeError, recipientsOff, type BusyItem, type EventAnswer, type EventChange, type EventOut, type MailFull, type MailOut, type OfficeCarrier, type TeamsEventMade } from '../carrier'
import * as ews from './ews'
import type { CallOptions, OwaTransport } from './page'

/**
 * Outlook on the web as an Office carrier, on the box (docs/agents/work-office.md
 * "Outlook on the web"): mail and calendar through the signed-in page's own
 * requests, so a held mail on an Outlook account goes out from the box,
 * formatted, with no Mac awake. It carries Outlook only; Excel, Word and
 * PowerPoint stay the Mac's (and Windows', M44).
 *
 * Who is signed in is kept in `owa.json` beside the browser's profile, so
 * the route's minute beat answers without starting the browser; the page
 * refreshes it whenever it opens, and a page that wants a sign-in clears it.
 */

const NOT_HERE = (what: string) => new OfficeError(`${what} is not on the box: only Outlook on the web is. Use the Mac for it.`, 'not-installed')

export interface OwaCarrierDeps {
  /** the page, or null when the box has no browser */
  page(): OwaTransport | null
  /** where the signed-in address is kept */
  marker(): string | null
  running(): boolean
  /** the profile holds a Microsoft sign-in (cookies of its hosts): worth asking the page who it is */
  hasSignIn(): boolean
  now?: () => number
}

const ASK_EVERY_MS = 3_600_000
const HOUR = 3_600_000
/** a face's pixels a side, shrunk to in the page */
export const FACE_PX = 96

/** What Outlook said of one address's photo: the picture, or none (`picture` null), and until when that holds (its `Expires`). */
export interface PhotoAnswer {
  picture: { type: string; bytes: Buffer } | null
  until: number
}

/** How long an answer holds: its `Expires`, kept between an hour and a week; else three days for a photo and one for none, as Outlook sends them. */
export function photoUntil(expires: string, picture: boolean, now: number): number {
  const at = Date.parse(expires)
  const fallback = now + (picture ? 72 : 24) * HOUR
  return Number.isFinite(at) ? Math.min(now + 168 * HOUR, Math.max(now + HOUR, at)) : fallback
}

export class OwaCarrier implements OfficeCarrier {
  readonly kind = 'owa' as const
  private askedAt = -Infinity
  private photos: Promise<unknown> = Promise.resolve()

  constructor(private readonly d: OwaCarrierDeps) {}

  /** The address last seen signed in, without opening anything. */
  known(): string | null {
    const path = this.d.marker()
    if (!path) return null
    try {
      return (JSON.parse(readFileSync(path, 'utf8')) as { account?: string }).account ?? null
    } catch {
      return null
    }
  }

  private remember(account: string | null): void {
    const path = this.d.marker()
    if (!path) return
    if (!account) return void rmSync(path, { force: true })
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify({ account, at: Date.now() }), { mode: 0o600 })
  }

  /** One request, its answer read by `read`; Outlook's refusals come out as the tools' own errors. */
  private call<R>(req: { action: string; body: unknown }, read: (answer: unknown) => R, opts?: CallOptions): Promise<R> {
    return this.ask((page) => page.call(req.action, req.body, opts), read)
  }

  /** One request to the page's GraphQL gateway, read and refused as `call`'s are. */
  private graph<R>(body: unknown, read: (answer: unknown) => R, opts?: CallOptions): Promise<R> {
    return this.ask((page) => {
      if (!page.graph) throw new OfficeError("Outlook on the web here does not reach Teams' gateway.", 'not-installed')
      return page.graph(body, opts)
    }, read)
  }

  private async ask<R>(send: (page: OwaTransport) => Promise<unknown>, read: (answer: unknown) => R): Promise<R> {
    const page = this.d.page()
    if (!page) throw new OfficeError('The box has no browser for Outlook on the web.', 'not-installed')
    try {
      return read(await send(page))
    } catch (err) {
      if (err instanceof OfficeError && err.code === 'needs-consent') this.remember(null)
      // Exchange answered with an error: nothing went, so the route fails the row. An answer it could not read may have sent: `failed`, kept as maybe sent.
      if (err instanceof ews.EwsError) throw new OfficeError(`Outlook on the web: ${err.message}`, err.code === 'NoAnswer' ? 'failed' : err.code === 'ErrorItemNotFound' ? 'not-found' : 'not-allowed')
      throw err
    }
  }

  /** Asks the page who is signed in, and keeps it. */
  async signedIn(): Promise<string> {
    const account = await this.call(ews.userConfiguration(), ews.accountOf)
    this.remember(account)
    return account
  }

  async apps(): Promise<OfficeAppState[]> {
    // A sign-in that came by an import or by his hand is learnt here, at most once an hour while none is known.
    const now = (this.d.now ?? Date.now)()
    if (!this.known() && this.d.page() && now - this.askedAt >= ASK_EVERY_MS && this.d.hasSignIn()) {
      this.askedAt = now
      await this.signedIn().catch(() => null)
    }
    const signed = !!this.d.page() && !!this.known()
    return [
      { app: 'excel', installed: false, running: false, allowed: 'unknown' },
      { app: 'word', installed: false, running: false, allowed: 'unknown' },
      { app: 'powerpoint', installed: false, running: false, allowed: 'unknown' },
      { app: 'outlook', installed: signed, running: signed && this.d.running(), allowed: signed ? 'yes' : 'unknown' }
    ]
  }

  /** The signed-in address, as the route reports it each minute: from the marker, so the browser is not started for it. */
  async accounts(): Promise<string[]> {
    const a = this.known()
    return a ? [a] : []
  }

  private async account(want?: string): Promise<string> {
    const have = this.known() ?? (await this.signedIn())
    if (want && want.trim().toLowerCase() !== have) throw new OfficeError(`Outlook on the web on the box is signed in as ${have}, not ${want}.`, 'not-found')
    return have
  }

  /**
   * Who the page is signed in as right now, asked of the page itself and never of the saved marker (the hold review's
   * 17.2): an Exchange request names no sender and goes from the browser's session, which may have changed since the
   * marker was written. A held act bound to another account is refused before anything is sent.
   */
  private async liveAccount(want: string | undefined): Promise<string> {
    const have = await this.signedIn()
    if (want && want.trim().toLowerCase() !== have)
      throw new OfficeError(`Outlook on the web on the box is signed in as ${have} now, not ${want.trim()}, the account this was held to go from. Nothing was sent.`, 'not-found')
    return have
  }

  /** The live sign-in checked now, and the call options that check it again if the page is opened anew before a retry. */
  private async as(want: string | undefined): Promise<{ account: string; again: CallOptions }> {
    const account = await this.liveAccount(want)
    return { account, again: { afterReload: async () => void (await this.liveAccount(want)) } }
  }

  /** A send: the live sign-in checked before it goes, and again if the page is opened anew before its retry. */
  private async send<R>(req: { action: string; body: unknown }, read: (answer: unknown) => R, want: string | undefined): Promise<R> {
    return this.call(req, read, (await this.as(want)).again)
  }

  /**
   * A person's directory photo, read through his own signed-in Outlook on the web (`GetPersonaPhoto`), one at a time.
   * It starts the browser only with `start` (his opening Mail, owa/faces.ts); else, asked while it is stopped, or while
   * no one is known signed in, it answers null, as it
   * does for anything Outlook did not answer plainly (a lapsed session, an error, a route Microsoft moved): no photo,
   * ask again later. The 1×1 GIF Outlook sends for "none" is `picture: null` until its `Expires`. The address is never
   * logged nor in an error.
   */
  /** Whether a photo may be asked now: the browser already running and someone known signed in. */
  photosNow(): boolean {
    return !!this.d.page() && this.d.running() && !!this.known()
  }

  photo(address: string, opts: { start?: boolean } = {}): Promise<PhotoAnswer | null> {
    const next = this.photos.then(() => this.photoNow(address, opts.start ?? false))
    this.photos = next.catch(() => undefined)
    return next
  }

  private async photoNow(address: string, start: boolean): Promise<PhotoAnswer | null> {
    const page = this.d.page()
    if (!page?.get || (!start && !this.d.running()) || !this.known()) return null
    let got: Awaited<ReturnType<NonNullable<typeof page.get>>>
    try {
      got = await page.get(`/owa/service.svc/s/GetPersonaPhoto?email=${encodeURIComponent(address.trim().toLowerCase())}&UA=0&size=HR96x96`, { fit: FACE_PX })
    } catch (err) {
      if (err instanceof OfficeError && err.code === 'needs-consent') this.remember(null)
      return null
    }
    const now = (this.d.now ?? Date.now)()
    // Not a picture the page could draw: no answer, asked again later.
    if (got.status !== 200 || !got.type.startsWith('image/') || !got.bytes.length || got.w === undefined) return null
    const none = (got.type === 'image/gif' && got.bytes.length <= 64) || (got.w <= 1 && (got.h ?? 0) <= 1)
    return none ? { picture: null, until: photoUntil(got.expires, false, now) } : { picture: { type: got.type, bytes: got.bytes }, until: photoUntil(got.expires, true, now) }
  }

  async listMail(q: { folder: 'inbox' | 'sent' | 'drafts'; limit: number; query?: string }) {
    const folder = q.folder === 'sent' ? 'sentitems' : q.folder
    const account = await this.account()
    return this.call(ews.findMail(folder, q.limit, q.query), (a) => ews.mailList(a, account))
  }

  async readMail(id: string): Promise<MailFull> {
    const account = await this.account()
    return this.call(ews.getItem(id, 'Text'), (a) => ews.mailFull(a, account))
  }

  /** A mail as it was sent, its HTML whole: what the done-when reads back from Sent. */
  async readMailHtml(id: string): Promise<MailFull & { html?: string }> {
    const account = await this.account()
    return this.call(ews.getItem(id, 'HTML'), (a) => ews.mailFull(a, account))
  }

  async draftMail(m: MailOut): Promise<string> {
    await this.account(m.account)
    const id = await this.call(ews.sendMail(m, 'SaveOnly'), ews.createdId)
    if (!id) throw new OfficeError('Outlook on the web saved the draft but gave no id', 'failed')
    return id
  }

  /** Only from a held act's execute, after his press. Outlook answers no id for a sent mail: it is found in Sent. */
  async sendMail(m: MailOut): Promise<{ id: string | null }> {
    if (!m.replyTo && !m.forward) {
      await this.send(ews.sendMail(m, 'SendAndSaveCopy'), ews.messageOf, m.account)
      return { id: null }
    }
    // A reply or forward (the hold review's 21.1): Exchange addresses a ReplyToItem itself, to the mail's Reply-To when
    // it has one, and adds the recipients named. So it is made as a draft, read back, and sent only when its To, Cc and
    // Bcc are exactly the held ones; otherwise the draft is deleted and nothing goes.
    const what = m.replyTo ? 'reply' : 'forward'
    await this.liveAccount(m.account)
    const again: CallOptions = { afterReload: async () => void (await this.liveAccount(m.account)) }
    const id = await this.call(ews.sendMail(m, 'SaveOnly'), ews.createdId, again)
    if (!id) throw new OfficeError(`Outlook on the web made the ${what} but gave no id, so nothing was sent.`, 'refused')
    let built: Awaited<ReturnType<typeof ews.recipientsOf>>
    try {
      built = await this.call(ews.getRecipients(id), ews.recipientsOf, again)
    } catch (err) {
      await this.call(ews.deleteItem(id), ews.messageOf).catch(() => undefined)
      throw err
    }
    const off = recipientsOff(what, m, built)
    if (off) {
      await this.call(ews.deleteItem(id), ews.messageOf).catch(() => undefined)
      throw new OfficeError(off, 'refused')
    }
    await this.call(ews.sendItem(id, built.changeKey), ews.messageOf, again)
    return { id: null }
  }

  async events(from: string, to: string) {
    return this.call(ews.calendarView(from, to), (a) => ews.eventList(a).map(({ uid: _uid, ...e }) => e))
  }

  async createEvent(e: EventOut): Promise<string> {
    const id = await this.send(ews.createEvent(e), ews.createdId, e.account)
    if (!id) throw new OfficeError('Outlook on the web made the event but gave no id', 'failed')
    return id
  }

  /**
   * A meeting with a Teams link, made as Outlook on the web's compose form makes one (the trial of 2026-12-07,
   * .temp-code/plans/meet/teams-trial.md): Teams' meeting from the page's own gateway for his calendar, then the event
   * carrying it, its invitations sent as `createEvent`'s are. Exchange writes the join block into the body. The link
   * reported is the short one Teams shows, else the long one.
   *
   * The Teams part failing (the gateway refused, or Exchange refused the event with the meeting, nothing made) leaves
   * the meeting to be made without it, saying why: a booking is never lost over a link. A sign-in that ended stops both,
   * and an unclear end of the event's own create is thrown as it is (it may have been made).
   */
  async createTeamsEvent(e: EventOut): Promise<TeamsEventMade> {
    const { account, again } = await this.as(e.account)
    let meeting: ews.TeamsMeeting
    try {
      const calendar = await this.call(ews.calendarFolder(), ews.folderIdOf, again)
      meeting = await this.graph(ews.onlineMeeting(account, calendar), ews.meetingOf, again)
    } catch (err) {
      // Nothing is on his calendar yet: any refusal but a sign-in that ended makes the meeting without its link.
      if (err instanceof OfficeError && err.code !== 'needs-consent') return { id: await this.createEvent(e), refused: err.message }
      throw err
    }
    try {
      const id = await this.call(ews.createTeamsEvent(e, meeting), ews.createdId, again)
      if (!id) throw new OfficeError('Outlook on the web made the event but gave no id', 'failed')
      return { id, joinUrl: meeting.shortUrl ?? meeting.joinUrl }
    } catch (err) {
      // Exchange named its refusal, so nothing was made; any other end may have made the meeting, and is thrown.
      if (err instanceof OfficeError && (err.code === 'not-allowed' || err.code === 'not-found')) return { id: await this.createEvent(e), refused: err.message }
      throw err
    }
  }

  /**
   * A change to a single event he organises: read first (its change key, kind, organiser and people), then one
   * `UpdateItem` from the live account. Its people are told (`SendToAllAndSaveCopy`) when it has or had any and the
   * change is not quiet. One that is gone, recurring or someone else's is refused, nothing changed.
   */
  async updateEvent(id: string, change: EventChange): Promise<void> {
    const { account, again } = await this.as(change.account)
    const held = await this.call(ews.getEvent(id), ews.eventOrGone, again)
    if (!held) throw new OfficeError('The meeting is no longer in Outlook, so nothing was changed.', 'not-found')
    single(held, 'move')
    if (!organises(held, account)) throw new OfficeError("This meeting is someone else's in Outlook: only its organiser can move it, so nothing was changed.", 'refused')
    const people = peopleAfter(held, change)
    const had = held.required.length + held.optional.length > 0
    const has = people.required || people.optional ? (people.required ?? held.required).length + (people.optional ?? held.optional).length > 0 : had
    const fields = (['subject', 'start', 'end', 'location', 'body'] as const).some((k) => change[k] !== undefined)
    if (!fields && !people.required && !people.optional) throw new OfficeError('Nothing asked of this change is one Outlook on the web carries, so nothing was changed.', 'refused')
    await this.call(ews.updateEvent(id, held.changeKey, change, people, !change.quiet && (had || has) ? 'SendToAllAndSaveCopy' : 'SendToNone'), ews.messageOf, again)
  }

  /**
   * A single event called off. He organises it and it has people: Outlook's cancellation goes to them
   * (`CancelCalendarItem`), unless it is quiet. Otherwise it is moved to Deleted Items telling no one. One already gone
   * is done.
   */
  async cancelEvent(id: string, opts: { account?: string; quiet?: boolean }): Promise<void> {
    const { account, again } = await this.as(opts.account)
    const held = await this.call(ews.getEvent(id), ews.eventOrGone, again)
    if (!held) return
    single(held, 'cancel')
    const tell = !opts.quiet && organises(held, account) && held.required.length + held.optional.length > 0
    await this.call(tell ? ews.cancelEvent(id, held.changeKey) : ews.deleteEvent(id), ews.doneOrGone, again)
  }

  /** His calendar's items over the span, each with how it shows: the live check before a meeting is booked or moved, and the busy report (`brief`). */
  async busyIn(from: string, to: string, opts?: { brief?: boolean }): Promise<BusyItem[]> {
    return this.call(ews.calendarView(from, to), ews.busyList, opts)
  }

  async answerEvent(id: string, answer: EventAnswer, comment?: string): Promise<void> {
    await this.call(ews.answerEvent(id, answer, comment), ews.messageOf)
  }

  /** The invitation whose UID is exactly this, from a week back to half a year on. */
  async eventByUid(uid: string): Promise<string | null> {
    const day = 86_400_000
    const now = Date.now()
    const list = await this.call(ews.calendarView(new Date(now - 7 * day).toISOString(), new Date(now + 183 * day).toISOString()), ews.eventList)
    return list.find((e) => e.uid === uid)?.id ?? null
  }

  async workbooks(): Promise<never> {
    throw NOT_HERE('Excel')
  }
  async readRange(): Promise<never> {
    throw NOT_HERE('Excel')
  }
  async writeRange(): Promise<never> {
    throw NOT_HERE('Excel')
  }
  async documents(): Promise<never> {
    throw NOT_HERE('Word')
  }
  async readDocument(): Promise<never> {
    throw NOT_HERE('Word')
  }
  async editDocument(): Promise<never> {
    throw NOT_HERE('Word')
  }
  async presentations(): Promise<never> {
    throw NOT_HERE('PowerPoint')
  }
  async readSlides(): Promise<never> {
    throw NOT_HERE('PowerPoint')
  }
  async replaceSlideText(): Promise<never> {
    throw NOT_HERE('PowerPoint')
  }
  async open(app: 'excel' | 'word' | 'powerpoint' | 'outlook'): Promise<void> {
    throw NOT_HERE(app === 'outlook' ? 'Outlook as an app' : app[0]!.toUpperCase() + app.slice(1))
  }
}

/** Only a single event is moved or called off here: an occurrence of a series, or the series, is refused, nothing changed. */
function single(held: ews.HeldEvent, what: 'move' | 'cancel'): void {
  if (held.type && held.type !== 'Single') throw new OfficeError(`This is a recurring meeting in Outlook, and Outlook on the web here does not ${what} one yet, so nothing was changed.`, 'refused')
}

/** Whether he organises it: Outlook's own word for his part, else (when it did not say) its organiser is him or unnamed. */
function organises(held: ews.HeldEvent, account: string): boolean {
  return held.response ? held.response === 'Organizer' : !held.organizer || held.organizer === account
}

/** The people lists a change sets whole: only a list it changes, with the uninvited taken off and the invited added once. */
function peopleAfter(held: ews.HeldEvent, change: EventChange): { required?: string[]; optional?: string[] } {
  const low = (a: string) => a.trim().toLowerCase()
  const out = new Set((change.uninvite ?? []).map(low))
  const on = new Set([...held.required, ...held.optional].map(low))
  const added = [...new Set((change.invite ?? []).map(low))].filter((a) => !on.has(a) && !out.has(a))
  const required = held.required.filter((a) => !out.has(low(a)))
  const optional = held.optional.filter((a) => !out.has(low(a)))
  return {
    ...(added.length || required.length !== held.required.length ? { required: [...required, ...added] } : {}),
    ...(optional.length !== held.optional.length ? { optional } : {})
  }
}
