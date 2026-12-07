import type { BusyItem, CalendarEvent, EventAnswer, EventChange, EventOut, FreeBusy, MailFull, MailOut, MailSummary, Recipients } from '../carrier'

/**
 * Outlook on the web's own requests, in the shapes its page sends to
 * `/owa/service.svc?action=<Action>`: Exchange Web Services' operations as
 * JSON, each part typed by `__type` (`CreateItemJsonRequest:#Exchange`). The
 * page signs them with its own headers (page.ts); this file only builds
 * bodies and reads answers, so it is tested without a browser.
 */

const T = (name: string) => `${name}:#Exchange`
const HEADER = { __type: T('JsonRequestHeaders'), RequestServerVersion: 'Exchange2016' }

const request = (op: string, body: Record<string, unknown>) => ({ __type: T(`${op}JsonRequest`), Header: HEADER, Body: { __type: T(`${op}Request`), ...body } })
const folder = (id: string) => ({ __type: T('DistinguishedFolderId'), Id: id })
const field = (uri: string) => ({ __type: T('PropertyUri'), FieldURI: uri })
const mailbox = (address: string) => ({ __type: T('EmailAddress'), EmailAddress: address, RoutingType: 'SMTP', MailboxType: 'Mailbox' })
const itemId = (id: string, changeKey?: string) => ({ __type: T('ItemId'), Id: id, ...(changeKey ? { ChangeKey: changeKey } : {}) })

export type Folder = 'inbox' | 'sentitems' | 'drafts' | 'calendar'

export function sendMail(m: MailOut, disposition: 'SendAndSaveCopy' | 'SaveOnly'): { action: string; body: unknown } {
  const message = {
    __type: T('Message'),
    Subject: m.subject,
    Body: { __type: T('BodyContentType'), BodyType: 'HTML', Value: m.html },
    ToRecipients: m.to.map(mailbox),
    CcRecipients: m.cc.map(mailbox),
    BccRecipients: m.bcc.map(mailbox)
  }
  // A reply or a forward goes as the answer to the mail it names, so Outlook threads it and quotes the original.
  const ref = m.replyTo ?? m.forward
  const item = ref
    ? { __type: T(m.replyTo ? 'ReplyToItem' : 'ForwardItem'), ReferenceItemId: itemId(ref), NewBodyContent: message.Body, ToRecipients: message.ToRecipients, CcRecipients: message.CcRecipients, BccRecipients: message.BccRecipients, Subject: m.subject }
    : message
  return {
    action: 'CreateItem',
    body: request('CreateItem', {
      Items: [item],
      MessageDisposition: disposition,
      SavedItemFolderId: { __type: T('TargetFolderId'), BaseFolderId: folder(disposition === 'SaveOnly' ? 'drafts' : 'sentitems') }
    })
  }
}

/** Who a saved mail is addressed to, field by field: a reply or forward made as a draft is read back before it goes. */
export function getRecipients(id: string): { action: string; body: unknown } {
  return {
    action: 'GetItem',
    body: request('GetItem', { ItemShape: { __type: T('ItemResponseShape'), BaseShape: 'IdOnly', AdditionalProperties: ['ToRecipients', 'CcRecipients', 'BccRecipients'].map((u) => field(`message:${u}`)) }, ItemIds: [itemId(id)] })
  }
}

/** A saved draft sent as it stands, its copy kept in Sent. */
export function sendItem(id: string, changeKey?: string): { action: string; body: unknown } {
  return {
    action: 'SendItem',
    body: request('SendItem', { ItemIds: [itemId(id, changeKey)], SaveItemToFolder: true, SavedItemFolderId: { __type: T('TargetFolderId'), BaseFolderId: folder('sentitems') } })
  }
}

/** A draft thrown away for good, never sent. */
export function deleteItem(id: string): { action: string; body: unknown } {
  return { action: 'DeleteItem', body: request('DeleteItem', { ItemIds: [itemId(id)], DeleteType: 'HardDelete' }) }
}

export function createEvent(e: EventOut): { action: string; body: unknown } {
  return {
    action: 'CreateItem',
    body: request('CreateItem', {
      Items: [
        {
          __type: T('CalendarItem'),
          Subject: e.subject,
          Body: { __type: T('BodyContentType'), BodyType: 'Text', Value: e.body ?? '' },
          Start: e.start,
          End: e.end,
          ...(e.location ? { Location: e.location } : {}),
          RequiredAttendees: e.attendees.map(attendee)
        }
      ],
      // A quiet meeting (a proof's) invites its people and mails them nothing.
      SendMeetingInvitations: e.attendees.length && !e.quiet ? 'SendToAllAndSaveCopy' : 'SendToNone',
      SavedItemFolderId: { __type: T('TargetFolderId'), BaseFolderId: folder('calendar') }
    })
  }
}

const attendee = (a: string) => ({ __type: T('AttendeeType'), Mailbox: mailbox(a) })

/** A Teams meeting as Outlook on the web's gateway made it (`createOnlineMeeting`): its links, read off `providerProperties`. */
export interface TeamsMeeting {
  joinUrl: string
  /** `links.shortJoinUrl`: `teams.microsoft.com/meet/<id>?p=<passcode>`, the link Teams itself shows */
  shortUrl?: string
  /** `links.update`: Teams' scheduler's address for the meeting, which the event keeps so Exchange can tell it of changes */
  update?: string
  /** `links.options`: the meeting's options page */
  options?: string
  details: string
}

/** The calendar folder's own id: Teams' meeting is made for it (`createOnlineMeeting`'s `calendarId`). */
export function calendarFolder(): { action: string; body: unknown } {
  return { action: 'GetFolder', body: request('GetFolder', { FolderShape: { __type: T('FolderResponseShape'), BaseShape: 'IdOnly' }, FolderIds: [folder('calendar')] }) }
}

export function folderIdOf(answer: unknown): string {
  const id = (messageOf(answer) as { Folders?: { FolderId?: { Id?: string } }[] }).Folders?.[0]?.FolderId?.Id
  if (!id) throw new EwsError('Outlook on the web did not say which folder is the calendar', 'NoAnswer')
  return id
}

const CREATE_ONLINE_MEETING =
  'mutation createOnlineMeeting($mailboxId: String!, $calendarId: String!, $providerType: OnlineMeetingProviderType!, $providerAdditionalProperties: [ProviderAdditionalPropertiesEntry]) { createOnlineMeeting(request: {mailboxId: $mailboxId, calendarId: $calendarId, providerType: $providerType, providerAdditionalProperties: $providerAdditionalProperties}) { onlineMeeting { joinUrl meetingDetails providerType providerProperties { key value } } } }'

/**
 * A scheduled Teams meeting, asked of Outlook on the web's own GraphQL gateway (`/outlookgatewayb2/graphql`) as its
 * compose form does when its Teams switch goes on (the trial of 2026-12-07, .temp-code/plans/meet/teams-trial.md). It
 * has no time and no people: the event that carries it does.
 */
export function onlineMeeting(account: string, calendarId: string): unknown {
  return [
    {
      operationName: 'createOnlineMeeting',
      variables: { mailboxId: account, calendarId, providerType: 'TeamsForBusiness', providerAdditionalProperties: [{ key: 'meetingType', value: 'Scheduled' }] },
      query: CREATE_ONLINE_MEETING
    }
  ]
}

/** The meeting the gateway made; its errors, or an answer with no join link, throw their words. */
export function meetingOf(answer: unknown): TeamsMeeting {
  const one = (Array.isArray(answer) ? answer[0] : answer) as {
    data?: { createOnlineMeeting?: { onlineMeeting?: { joinUrl?: string; meetingDetails?: string; providerProperties?: { key: string; value: string }[] } } }
    errors?: { message?: string }[]
  }
  const m = one?.data?.createOnlineMeeting?.onlineMeeting
  if (!m?.joinUrl || !/^https:\/\//.test(m.joinUrl)) throw new EwsError(one?.errors?.[0]?.message || 'Outlook on the web made no Teams meeting', 'NoMeeting')
  const prop = (key: string) => m.providerProperties?.find((p) => p.key === key)?.value || undefined
  const shortUrl = prop('links.shortJoinUrl')
  const update = prop('links.update')
  const options = prop('links.options')
  return { joinUrl: m.joinUrl, details: m.meetingDetails ?? '', ...(shortUrl ? { shortUrl } : {}), ...(update ? { update } : {}), ...(options ? { options } : {}) }
}

const MEETING_PROPS = '00020329-0000-0000-C000-000000000046'
const extended = (name: string, value: string) => ({
  __type: T('ExtendedPropertyType'),
  ExtendedFieldURI: { __type: T('ExtendedPropertyUri'), PropertySetId: MEETING_PROPS, PropertyName: name, PropertyType: 'String' },
  Value: value
})
const html = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r?\n/g, '<br>')

/**
 * An event that carries a Teams meeting the gateway made, saved as Outlook on the web saves one
 * (`service.svc?action=CreateCalendarEvent` at `V2018_01_08`): the meeting, its provider, and the scheduler's two
 * addresses as the extended properties the page sets. Exchange writes the join block into the body itself, so the body
 * goes as HTML, his notes alone.
 */
export function createTeamsEvent(e: EventOut, m: TeamsMeeting): { action: string; body: unknown } {
  const links = [...(m.update ? [{ key: 'links.update', value: m.update }] : []), ...(m.options ? [{ key: 'links.options', value: m.options }] : [])]
  return {
    action: 'CreateCalendarEvent',
    body: {
      ...request('CreateItem', {
        Items: [
          {
            __type: T('CalendarItem'),
            Subject: e.subject,
            Body: { __type: T('BodyContentType'), BodyType: 'HTML', Value: e.body ? html(e.body) : '' },
            Start: e.start,
            End: e.end,
            ...(e.location ? { Location: e.location } : {}),
            RequiredAttendees: e.attendees.map(attendee),
            IsOnlineMeeting: true,
            OnlineMeetingProvider: 'TeamsForBusiness',
            OnlineMeeting: { joinUrl: m.joinUrl, meetingDetails: m.details, providerProperties: links, providerType: 'TeamsForBusiness' },
            ExtendedProperty: [...(m.update ? [extended('SchedulingServiceUpdateUrl', m.update)] : []), ...(m.options ? [extended('SchedulingServiceMeetingOptionsUrl', m.options)] : [])]
          }
        ],
        SendMeetingInvitations: e.attendees.length && !e.quiet ? 'SendToAllAndSaveCopy' : 'SendToNone',
        SavedItemFolderId: { __type: T('TargetFolderId'), BaseFolderId: folder('calendar') }
      }),
      Header: { ...HEADER, RequestServerVersion: 'V2018_01_08' }
    }
  }
}

/** What a change or a cancel reads of an event first: its change key, UID, kind, organiser, his part and its people. */
export function getEvent(id: string): { action: string; body: unknown } {
  const props = ['calendar:UID', 'calendar:CalendarItemType', 'calendar:Organizer', 'calendar:MyResponseType', 'calendar:RequiredAttendees', 'calendar:OptionalAttendees']
  return {
    action: 'GetItem',
    body: request('GetItem', { ItemShape: { __type: T('ItemResponseShape'), BaseShape: 'IdOnly', AdditionalProperties: props.map(field) }, ItemIds: [itemId(id)] })
  }
}

/** Who an event's change goes to: everyone on it with an update or a cancellation (and a copy in Sent), or no one. */
export type MeetingSend = 'SendToAllAndSaveCopy' | 'SendToNone'

/**
 * A change to an event he organises (EWS `UpdateItem`, documented in Microsoft's UpdateItem and "Update appointments
 * and meetings by using EWS"): one `SetItemField` a field given, the lists of people set whole (`DeleteItemField`
 * when one empties), saved, and told by `send`. UNPROVEN LIVE (docs/agents/work-office.md "Not proven"): the attribute
 * EWS documents as `SendMeetingInvitationsOrCancellations` goes under that name and under
 * `SendCalendarInvitationsOrCancellations`, the name Exchange's own JSON may know it by, with one value, so a reader
 * that knows either takes it and passes the other by.
 */
export function updateEvent(id: string, changeKey: string | undefined, c: EventChange, people: { required?: string[]; optional?: string[] }, send: MeetingSend): { action: string; body: unknown } {
  const set = (uri: string, value: Record<string, unknown>) => ({ __type: T('SetItemField'), Path: field(uri), Item: { __type: T('CalendarItem'), ...value } })
  const list = (uri: string, key: string, xs: string[]) => (xs.length ? set(uri, { [key]: xs.map(attendee) }) : { __type: T('DeleteItemField'), Path: field(uri) })
  const updates = [
    ...(c.subject !== undefined ? [set('item:Subject', { Subject: c.subject })] : []),
    ...(c.start !== undefined ? [set('calendar:Start', { Start: c.start })] : []),
    ...(c.end !== undefined ? [set('calendar:End', { End: c.end })] : []),
    ...(c.location !== undefined ? [set('calendar:Location', { Location: c.location })] : []),
    ...(c.body !== undefined ? [set('item:Body', { Body: { __type: T('BodyContentType'), BodyType: 'Text', Value: c.body } })] : []),
    ...(people.required ? [list('calendar:RequiredAttendees', 'RequiredAttendees', people.required)] : []),
    ...(people.optional ? [list('calendar:OptionalAttendees', 'OptionalAttendees', people.optional)] : [])
  ]
  return {
    action: 'UpdateItem',
    body: request('UpdateItem', {
      ItemChanges: [{ __type: T('ItemChange'), ItemId: itemId(id, changeKey), Updates: updates }],
      ConflictResolution: 'AlwaysOverwrite',
      MessageDisposition: 'SaveOnly',
      SendMeetingInvitationsOrCancellations: send,
      SendCalendarInvitationsOrCancellations: send
    })
  }
}

/** A meeting he organises called off: its people get Outlook's cancellation, and it leaves his calendar (EWS `CancelCalendarItem`). */
export function cancelEvent(id: string, changeKey?: string): { action: string; body: unknown } {
  return {
    action: 'CreateItem',
    body: request('CreateItem', { Items: [{ __type: T('CancelCalendarItem'), ReferenceItemId: itemId(id, changeKey) }], MessageDisposition: 'SendAndSaveCopy' })
  }
}

/** An event taken off his calendar into Deleted Items, telling no one: one with no people, a quiet one, or someone else's. */
export function deleteEvent(id: string): { action: string; body: unknown } {
  return { action: 'DeleteItem', body: request('DeleteItem', { ItemIds: [itemId(id)], DeleteType: 'MoveToDeletedItems', SendMeetingCancellations: 'SendToNone' }) }
}

const ANSWER_ITEM: Record<EventAnswer, string> = { accept: 'AcceptItem', decline: 'DeclineItem', tentative: 'TentativelyAcceptItem' }

export function answerEvent(id: string, answer: EventAnswer, comment?: string): { action: string; body: unknown } {
  return {
    action: 'CreateItem',
    body: request('CreateItem', {
      Items: [{ __type: T(ANSWER_ITEM[answer]), ReferenceItemId: itemId(id), ...(comment ? { Body: { __type: T('BodyContentType'), BodyType: 'Text', Value: comment } } : {}) }],
      MessageDisposition: 'SendAndSaveCopy'
    })
  }
}

export function findMail(f: Folder, limit: number, query?: string): { action: string; body: unknown } {
  return {
    action: 'FindItem',
    body: request('FindItem', {
      ItemShape: { __type: T('ItemResponseShape'), BaseShape: 'IdOnly', AdditionalProperties: ['Subject', 'DateTimeReceived', 'DateTimeSent', 'From', 'IsRead'].map((u) => field(`${u === 'From' || u === 'IsRead' ? 'message' : 'item'}:${u}`)) },
      ParentFolderIds: [folder(f)],
      Traversal: 'Shallow',
      Paging: { __type: T('IndexedPageView'), BasePoint: 'Beginning', Offset: 0, MaxEntriesReturned: limit },
      SortOrder: [{ __type: T('SortResults'), Order: 'Descending', Path: field('item:DateTimeReceived') }],
      ...(query ? { QueryString: query } : {})
    })
  }
}

export function getItem(id: string, bodyType: 'Text' | 'HTML'): { action: string; body: unknown } {
  return {
    action: 'GetItem',
    body: request('GetItem', { ItemShape: { __type: T('ItemResponseShape'), BaseShape: 'AllProperties', BodyType: bodyType }, ItemIds: [itemId(id)] })
  }
}

export function calendarView(from: string, to: string): { action: string; body: unknown } {
  return {
    action: 'FindItem',
    body: request('FindItem', {
      ItemShape: {
        __type: T('ItemResponseShape'),
        BaseShape: 'IdOnly',
        AdditionalProperties: ['item:Subject', 'calendar:Start', 'calendar:End', 'calendar:Location', 'calendar:Organizer', 'calendar:MyResponseType', 'calendar:UID', 'calendar:LegacyFreeBusyStatus', 'calendar:IsAllDayEvent'].map(field)
      },
      ParentFolderIds: [folder('calendar')],
      Traversal: 'Shallow',
      // `Paging`, as Outlook on the web's JSON takes it: under `CalendarView` the window was ignored live (2026-12-07),
      // and 24 items of any dates came back.
      Paging: { __type: T('CalendarPageView'), StartDate: from, EndDate: to, MaxEntriesReturned: 500 }
    })
  }
}

export const userConfiguration = (): { action: string; body: unknown } => ({ action: 'GetOwaUserConfiguration', body: {} })

// ── answers ────────────────────────────────────────────────────────────

export class EwsError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message)
  }
}

interface Message {
  ResponseClass?: string
  ResponseCode?: string
  MessageText?: string
  Items?: Item[]
  RootFolder?: { Items?: Item[] }
}
interface Mailbox {
  Name?: string
  EmailAddress?: string
}
export interface Item {
  ItemId?: { Id: string; ChangeKey?: string }
  Subject?: string
  DateTimeReceived?: string
  DateTimeSent?: string
  From?: { Mailbox?: Mailbox }
  IsRead?: boolean
  ToRecipients?: Mailbox[]
  CcRecipients?: Mailbox[]
  BccRecipients?: Mailbox[]
  Body?: { Value?: string; BodyType?: string }
  Start?: string
  End?: string
  Location?: string | { DisplayName?: string }
  Organizer?: { Mailbox?: Mailbox }
  MyResponseType?: string
  /** `MyResponseType` as Outlook on the web's JSON answers it (live, 2026-12-07) */
  ResponseType?: string
  UID?: string
  LegacyFreeBusyStatus?: string
  /** `LegacyFreeBusyStatus` as Outlook on the web's JSON answers it (live, 2026-12-07) */
  FreeBusyType?: string
  IsAllDayEvent?: boolean
  CalendarItemType?: string
  RequiredAttendees?: { Mailbox?: Mailbox }[]
  OptionalAttendees?: { Mailbox?: Mailbox }[]
}

/** The one response message of an answer; a refusal throws its words. */
export function messageOf(answer: unknown): Message {
  const m = (answer as { Body?: { ResponseMessages?: { Items?: Message[] } } })?.Body?.ResponseMessages?.Items?.[0]
  if (!m) throw new EwsError('Outlook on the web gave no answer it could read', 'NoAnswer')
  // A warning did what was asked, with a note; only an error is a refusal.
  if (m.ResponseClass === 'Success' || m.ResponseClass === 'Warning') return m
  if (m.ResponseClass !== 'Error') throw new EwsError(`Outlook on the web answered "${m.ResponseClass ?? 'nothing'}"`, 'NoAnswer')
  throw new EwsError(m.MessageText || m.ResponseCode || 'Outlook on the web refused', m.ResponseCode ?? 'Error')
}

const address = (m: Mailbox | undefined): string => m?.EmailAddress ?? m?.Name ?? ''

export const createdId = (answer: unknown): string | null => messageOf(answer).Items?.[0]?.ItemId?.Id ?? null

/** A saved mail's recipients as Exchange holds them, with the change key its send names. */
export function recipientsOf(answer: unknown): Recipients & { changeKey?: string } {
  const i = messageOf(answer).Items?.[0]
  if (!i?.ItemId) throw new EwsError('No such mail', 'ErrorItemNotFound')
  return { to: (i.ToRecipients ?? []).map(address), cc: (i.CcRecipients ?? []).map(address), bcc: (i.BccRecipients ?? []).map(address), ...(i.ItemId.ChangeKey ? { changeKey: i.ItemId.ChangeKey } : {}) }
}

export function mailList(answer: unknown, account: string): MailSummary[] {
  return (messageOf(answer).RootFolder?.Items ?? []).map((i) => ({
    id: i.ItemId?.Id ?? '',
    account,
    from: address(i.From?.Mailbox),
    subject: i.Subject ?? '',
    at: i.DateTimeReceived ?? i.DateTimeSent ?? '',
    read: i.IsRead ?? true
  }))
}

export function mailFull(answer: unknown, account: string): MailFull & { html?: string } {
  const i = messageOf(answer).Items?.[0]
  if (!i?.ItemId) throw new EwsError('No such mail', 'ErrorItemNotFound')
  const html = i.Body?.BodyType === 'HTML' ? (i.Body.Value ?? '') : undefined
  return {
    id: i.ItemId.Id,
    account,
    from: address(i.From?.Mailbox),
    subject: i.Subject ?? '',
    at: i.DateTimeReceived ?? i.DateTimeSent ?? '',
    read: i.IsRead ?? true,
    to: (i.ToRecipients ?? []).map(address),
    cc: (i.CcRecipients ?? []).map(address),
    text: html === undefined ? (i.Body?.Value ?? '') : '',
    ...(html !== undefined ? { html } : {})
  }
}

const RESPONSE: Record<string, string> = { Accept: 'accepted', Decline: 'declined', Tentative: 'tentative', NoResponseReceived: 'none', Organizer: '', Unknown: 'none' }

export function eventList(answer: unknown): (CalendarEvent & { uid: string })[] {
  return (messageOf(answer).RootFolder?.Items ?? []).map((i) => ({
    id: i.ItemId?.Id ?? '',
    subject: i.Subject ?? '',
    start: i.Start ?? '',
    end: i.End ?? '',
    location: typeof i.Location === 'string' ? i.Location : (i.Location?.DisplayName ?? ''),
    organizer: address(i.Organizer?.Mailbox),
    attendees: [],
    response: RESPONSE[i.ResponseType ?? i.MyResponseType ?? ''] ?? '',
    uid: i.UID ?? ''
  }))
}

const SHOWS: Record<string, FreeBusy> = { Free: 'free', Tentative: 'tentative', Busy: 'busy', OOF: 'oof', WorkingElsewhere: 'elsewhere' }

/** The calendar's items as busy time: how each shows (`LegacyFreeBusyStatus`); one that does not say is `unknown`. */
export function busyList(answer: unknown): BusyItem[] {
  return (messageOf(answer).RootFolder?.Items ?? []).map((i) => ({
    id: i.ItemId?.Id ?? '',
    uid: i.UID ?? '',
    start: i.Start ?? '',
    end: i.End ?? '',
    status: SHOWS[i.FreeBusyType ?? i.LegacyFreeBusyStatus ?? ''] ?? 'unknown',
    allDay: i.IsAllDayEvent === true
  }))
}

/** An event as `getEvent` reads it. `response` is Outlook's own word for his part (`Organizer` when it is his), '' when it did not say. */
export interface HeldEvent {
  id: string
  changeKey?: string
  uid: string
  /** `Single`, `Occurrence`, `Exception` or `RecurringMaster`; '' when it did not say */
  type: string
  organizer: string
  response: string
  required: string[]
  optional: string[]
}

/** The event `getEvent` asked for, or null when it is gone (Exchange's `ErrorItemNotFound`); any other refusal throws. */
export function eventOrGone(answer: unknown): HeldEvent | null {
  let m: Message
  try {
    m = messageOf(answer)
  } catch (err) {
    if (err instanceof EwsError && err.code === 'ErrorItemNotFound') return null
    throw err
  }
  const i = m.Items?.[0]
  if (!i?.ItemId) return null
  const people = (xs: { Mailbox?: Mailbox }[] | undefined) => (xs ?? []).map((a) => address(a.Mailbox)).filter(Boolean)
  return {
    id: i.ItemId.Id,
    ...(i.ItemId.ChangeKey ? { changeKey: i.ItemId.ChangeKey } : {}),
    uid: i.UID ?? '',
    type: i.CalendarItemType ?? '',
    organizer: address(i.Organizer?.Mailbox).toLowerCase(),
    response: i.ResponseType ?? i.MyResponseType ?? '',
    required: people(i.RequiredAttendees),
    optional: people(i.OptionalAttendees)
  }
}

/** A cancel's answer: done, or the item was gone already. Either way nothing is left to do; any other refusal throws. */
export function doneOrGone(answer: unknown): 'done' | 'gone' {
  try {
    messageOf(answer)
    return 'done'
  } catch (err) {
    if (err instanceof EwsError && err.code === 'ErrorItemNotFound') return 'gone'
    throw err
  }
}

/** The signed-in address, from the page's own configuration. */
export function accountOf(config: unknown): string {
  const c = config as { SessionSettings?: { UserEmailAddress?: string; LogonEmailAddress?: string } }
  const a = c?.SessionSettings?.UserEmailAddress ?? c?.SessionSettings?.LogonEmailAddress
  if (!a) throw new EwsError('Outlook on the web did not say who is signed in', 'NoAccount')
  return a.trim().toLowerCase()
}
