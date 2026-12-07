import { describe, expect, it } from 'vitest'
import { OfficeError } from '../carrier'
import { OwaCarrier } from './carrier'
import * as ews from './ews'

/**
 * The bodies Outlook on the web is sent for a meeting's move, its cancel, the live check and a quiet create, held to
 * EWS's documented shapes as `service.svc` takes them (`__type` on every part, as owa.test.ts's stand-in checks), and
 * the carrier's choices between them against a recorded page. None of this has run against his real Outlook
 * (docs/agents/work-office.md "Not proven"). People are made up, at example.com.
 */

const T = (n: string) => `${n}:#Exchange`
const ok = (items: unknown[], extra: Record<string, unknown> = {}) => ({ Body: { ResponseMessages: { Items: [{ __type: T('ItemInfoResponseMessage'), ResponseClass: 'Success', ResponseCode: 'NoError', Items: items, ...extra }] } } })
const refused = (code: string, text: string) => ({ Body: { ResponseMessages: { Items: [{ __type: T('ItemInfoResponseMessage'), ResponseClass: 'Error', ResponseCode: code, MessageText: text }] } } })
const body = (r: { body: unknown }) => (r.body as { __type: string; Header: unknown; Body: Record<string, unknown> })
const mb = (a: string) => ({ Mailbox: { Name: a, EmailAddress: a, RoutingType: 'SMTP' } })

describe('the request bodies', () => {
  it('makes a meeting that invites and tells its people, and a quiet one that invites them and mails no one', () => {
    const e = { subject: 'Intro call', start: '2026-12-08T15:00:00.000Z', end: '2026-12-08T15:30:00.000Z', attendees: ['pat@example.com'] }
    const told = ews.createEvent(e)
    expect(told.action).toBe('CreateItem')
    expect(body(told).Body).toMatchObject({
      __type: T('CreateItemRequest'),
      SendMeetingInvitations: 'SendToAllAndSaveCopy',
      SavedItemFolderId: { __type: T('TargetFolderId'), BaseFolderId: { __type: T('DistinguishedFolderId'), Id: 'calendar' } },
      Items: [{ __type: T('CalendarItem'), Subject: 'Intro call', Start: e.start, End: e.end, RequiredAttendees: [{ __type: T('AttendeeType'), Mailbox: { __type: T('EmailAddress'), EmailAddress: 'pat@example.com' } }] }]
    })
    const quiet = body(ews.createEvent({ ...e, quiet: true })).Body
    expect(quiet.SendMeetingInvitations).toBe('SendToNone')
    expect((quiet.Items as { RequiredAttendees: unknown[] }[])[0]!.RequiredAttendees).toHaveLength(1)
    expect(body(ews.createEvent({ ...e, attendees: [] })).Body.SendMeetingInvitations).toBe('SendToNone')
  })

  it('asks the calendar view under Paging for how each item shows, and reads each status by either name', () => {
    const view = ews.calendarView('2026-12-08T14:45:00.000Z', '2026-12-08T15:45:00.000Z')
    expect(view.action).toBe('FindItem')
    const b = body(view).Body as { ItemShape: { AdditionalProperties: { __type: string; FieldURI: string }[] }; CalendarView?: unknown; Paging: unknown }
    // live, a view under CalendarView answered items of any date; under Paging, only the window's
    expect(b.CalendarView).toBeUndefined()
    expect(b.Paging).toEqual({ __type: T('CalendarPageView'), StartDate: '2026-12-08T14:45:00.000Z', EndDate: '2026-12-08T15:45:00.000Z', MaxEntriesReturned: 500 })
    expect(b.ItemShape.AdditionalProperties).toContainEqual({ __type: T('PropertyUri'), FieldURI: 'calendar:LegacyFreeBusyStatus' })
    expect(b.ItemShape.AdditionalProperties).toContainEqual({ __type: T('PropertyUri'), FieldURI: 'calendar:IsAllDayEvent' })
    const item = (id: string, status?: string) => ({ __type: T('CalendarItem'), ItemId: { Id: id }, UID: `u-${id}`, Start: '2026-12-08T15:00:00-05:00', End: '2026-12-08T16:00:00-05:00', ...(status ? { LegacyFreeBusyStatus: status } : {}) })
    const answer = ok([], { RootFolder: { Items: ['Free', 'Tentative', 'Busy', 'OOF', 'WorkingElsewhere', 'NoData', undefined].map((s, i) => item(`e${i}`, s)) } })
    expect(ews.busyList(answer).map((i) => i.status)).toEqual(['free', 'tentative', 'busy', 'oof', 'elsewhere', 'unknown', 'unknown'])
    expect(ews.busyList(answer)[2]).toEqual({ id: 'e2', uid: 'u-e2', start: '2026-12-08T15:00:00-05:00', end: '2026-12-08T16:00:00-05:00', status: 'busy', allDay: false })
    expect(ews.busyList(ok([], { RootFolder: { Items: [{ ...item('d1', 'Free'), IsAllDayEvent: true }] } }))[0]!.allDay).toBe(true)
    // the names Outlook on the web's JSON answers live: FreeBusyType, and ResponseType for his part
    const live = ok([], { RootFolder: { Items: [{ __type: T('CalendarItem'), ItemId: { Id: 'l1' }, UID: 'u-l1', Start: '2026-12-08T15:00:00Z', End: '2026-12-08T16:00:00Z', FreeBusyType: 'Tentative', ResponseType: 'NoResponseReceived' }] } })
    expect(ews.busyList(live)[0]!.status).toBe('tentative')
    expect(ews.eventList(live)[0]!.response).toBe('none')
    expect(ews.eventOrGone(ok([{ __type: T('CalendarItem'), ItemId: { Id: 'l1' }, ResponseType: 'Organizer' }]))?.response).toBe('Organizer')
  })

  it('reads an event before changing it: its change key, kind, organiser, his part and its people; gone is null', () => {
    const get = ews.getEvent('AAMkCal-1')
    expect(get.action).toBe('GetItem')
    expect(body(get).Body).toEqual({
      __type: T('GetItemRequest'),
      ItemShape: {
        __type: T('ItemResponseShape'),
        BaseShape: 'IdOnly',
        AdditionalProperties: ['calendar:UID', 'calendar:CalendarItemType', 'calendar:Organizer', 'calendar:MyResponseType', 'calendar:RequiredAttendees', 'calendar:OptionalAttendees'].map((u) => ({ __type: T('PropertyUri'), FieldURI: u }))
      },
      ItemIds: [{ __type: T('ItemId'), Id: 'AAMkCal-1' }]
    })
    const answer = ok([{ __type: T('CalendarItem'), ItemId: { Id: 'AAMkCal-1', ChangeKey: 'DwAAA' }, UID: 'UID-1', CalendarItemType: 'Single', Organizer: mb('Owner@Example.com'), MyResponseType: 'Organizer', RequiredAttendees: [mb('pat@example.com')], OptionalAttendees: [mb('sam@example.com')] }])
    expect(ews.eventOrGone(answer)).toEqual({ id: 'AAMkCal-1', changeKey: 'DwAAA', uid: 'UID-1', type: 'Single', organizer: 'owner@example.com', response: 'Organizer', required: ['pat@example.com'], optional: ['sam@example.com'] })
    expect(ews.eventOrGone(refused('ErrorItemNotFound', 'The specified object was not found in the store.'))).toBeNull()
    expect(() => ews.eventOrGone(refused('ErrorAccessDenied', 'Access is denied.'))).toThrow('Access is denied.')
  })

  it('moves a meeting with one SetItemField a field, its people set whole, saved and told by the mode given', () => {
    const r = ews.updateEvent('AAMkCal-1', 'DwAAA', { subject: 'Intro call', start: '2026-12-09T15:00:00.000Z', end: '2026-12-09T15:30:00.000Z', location: 'Room 2', body: 'Details: https://meet.example.com/x' }, { required: ['pat@example.com', 'lee@example.com'] }, 'SendToAllAndSaveCopy')
    expect(r.action).toBe('UpdateItem')
    expect(body(r).__type).toBe(T('UpdateItemJsonRequest'))
    const set = (uri: string, value: Record<string, unknown>) => ({ __type: T('SetItemField'), Path: { __type: T('PropertyUri'), FieldURI: uri }, Item: { __type: T('CalendarItem'), ...value } })
    expect(body(r).Body).toEqual({
      __type: T('UpdateItemRequest'),
      ItemChanges: [
        {
          __type: T('ItemChange'),
          ItemId: { __type: T('ItemId'), Id: 'AAMkCal-1', ChangeKey: 'DwAAA' },
          Updates: [
            set('item:Subject', { Subject: 'Intro call' }),
            set('calendar:Start', { Start: '2026-12-09T15:00:00.000Z' }),
            set('calendar:End', { End: '2026-12-09T15:30:00.000Z' }),
            set('calendar:Location', { Location: 'Room 2' }),
            set('item:Body', { Body: { __type: T('BodyContentType'), BodyType: 'Text', Value: 'Details: https://meet.example.com/x' } }),
            set('calendar:RequiredAttendees', {
              RequiredAttendees: ['pat@example.com', 'lee@example.com'].map((a) => ({ __type: T('AttendeeType'), Mailbox: { __type: T('EmailAddress'), EmailAddress: a, RoutingType: 'SMTP', MailboxType: 'Mailbox' } }))
            })
          ]
        }
      ],
      ConflictResolution: 'AlwaysOverwrite',
      MessageDisposition: 'SaveOnly',
      SendMeetingInvitationsOrCancellations: 'SendToAllAndSaveCopy',
      SendCalendarInvitationsOrCancellations: 'SendToAllAndSaveCopy'
    })
  })

  it('clears a list of people it empties, changes only what it names, and a quiet move tells no one', () => {
    const r = body(ews.updateEvent('AAMkCal-1', undefined, { start: '2026-12-09T15:00:00.000Z' }, { required: [], optional: ['sam@example.com'] }, 'SendToNone')).Body as {
      ItemChanges: { ItemId: unknown; Updates: { __type: string; Path: { FieldURI: string } }[] }[]
      SendMeetingInvitationsOrCancellations: string
      SendCalendarInvitationsOrCancellations: string
    }
    expect(r.ItemChanges[0]!.ItemId).toEqual({ __type: T('ItemId'), Id: 'AAMkCal-1' })
    expect(r.ItemChanges[0]!.Updates.map((u) => [u.__type, u.Path.FieldURI])).toEqual([
      [T('SetItemField'), 'calendar:Start'],
      [T('DeleteItemField'), 'calendar:RequiredAttendees'],
      [T('SetItemField'), 'calendar:OptionalAttendees']
    ])
    expect([r.SendMeetingInvitationsOrCancellations, r.SendCalendarInvitationsOrCancellations]).toEqual(['SendToNone', 'SendToNone'])
  })

  it("calls a meeting off with Outlook's cancellation, or takes it off his calendar telling no one", () => {
    const cancel = ews.cancelEvent('AAMkCal-1', 'DwAAA')
    expect(cancel.action).toBe('CreateItem')
    expect(body(cancel).Body).toEqual({
      __type: T('CreateItemRequest'),
      Items: [{ __type: T('CancelCalendarItem'), ReferenceItemId: { __type: T('ItemId'), Id: 'AAMkCal-1', ChangeKey: 'DwAAA' } }],
      MessageDisposition: 'SendAndSaveCopy'
    })
    const del = ews.deleteEvent('AAMkCal-1')
    expect(del.action).toBe('DeleteItem')
    expect(body(del).Body).toEqual({ __type: T('DeleteItemRequest'), ItemIds: [{ __type: T('ItemId'), Id: 'AAMkCal-1' }], DeleteType: 'MoveToDeletedItems', SendMeetingCancellations: 'SendToNone' })
    expect(ews.doneOrGone(ok([]))).toBe('done')
    expect(ews.doneOrGone(refused('ErrorItemNotFound', 'gone'))).toBe('gone')
    expect(() => ews.doneOrGone(refused('ErrorCalendarIsNotOrganizer', 'Only the organizer can cancel.'))).toThrow('Only the organizer can cancel.')
  })
})

/** A page that answers each action from a script and keeps what it was sent: Outlook on the web as recorded, no browser. */
function recordedPage(account = 'owner@example.com') {
  const sent: { action: string; body: Record<string, unknown> }[] = []
  const answers: Record<string, unknown[]> = {}
  const page = {
    call: async <R,>(action: string, b: unknown): Promise<R> => {
      sent.push({ action, body: (b as { Body?: Record<string, unknown> }).Body ?? {} })
      if (action === 'GetOwaUserConfiguration') return { SessionSettings: { UserEmailAddress: account } } as R
      const next = answers[action]?.shift()
      if (next === undefined) throw new Error(`no recorded answer for ${action}`)
      return next as R
    },
    close: () => {}
  }
  const carrier = new OwaCarrier({ page: () => page, marker: () => null, running: () => true, hasSignIn: () => true })
  const writes = () => sent.filter((s) => s.action !== 'GetOwaUserConfiguration' && s.action !== 'GetItem')
  return { carrier, sent, writes, answer: (action: string, ...a: unknown[]) => void (answers[action] = [...(answers[action] ?? []), ...a]) }
}

const held = (over: Record<string, unknown> = {}) =>
  ok([{ __type: T('CalendarItem'), ItemId: { Id: 'AAMkCal-1', ChangeKey: 'DwAAA' }, UID: 'UID-1', CalendarItemType: 'Single', Organizer: mb('owner@example.com'), MyResponseType: 'Organizer', RequiredAttendees: [mb('pat@example.com')], ...over }])

describe('the carrier, against a recorded page', () => {
  it('moves a meeting he organises: read first, then one UpdateItem that tells its people, from the live account', async () => {
    const p = recordedPage()
    p.answer('GetItem', held())
    p.answer('UpdateItem', ok([]))
    await p.carrier.updateEvent('AAMkCal-1', { account: 'Owner@Example.com', start: '2026-12-09T15:00:00.000Z', end: '2026-12-09T15:30:00.000Z', invite: ['lee@example.com', 'PAT@example.com'] })
    expect(p.sent.map((s) => s.action)).toEqual(['GetOwaUserConfiguration', 'GetItem', 'UpdateItem'])
    const u = p.writes()[0]!.body as { ItemChanges: { ItemId: unknown; Updates: { Path: { FieldURI: string }; Item: Record<string, unknown> }[] }[]; SendMeetingInvitationsOrCancellations: string }
    expect(u.ItemChanges[0]!.ItemId).toMatchObject({ Id: 'AAMkCal-1', ChangeKey: 'DwAAA' })
    expect(u.ItemChanges[0]!.Updates.map((x) => x.Path.FieldURI)).toEqual(['calendar:Start', 'calendar:End', 'calendar:RequiredAttendees'])
    // one invited already on it is not added twice
    expect((u.ItemChanges[0]!.Updates[2]!.Item.RequiredAttendees as { Mailbox: { EmailAddress: string } }[]).map((a) => a.Mailbox.EmailAddress)).toEqual(['pat@example.com', 'lee@example.com'])
    expect(u.SendMeetingInvitationsOrCancellations).toBe('SendToAllAndSaveCopy')
  })

  it('tells no one of a quiet move, nor of a change to an event with no people; an uninvited person is taken off', async () => {
    const p = recordedPage()
    p.answer('GetItem', held(), held({ RequiredAttendees: [] }), held({ RequiredAttendees: [mb('pat@example.com'), mb('lee@example.com')] }))
    p.answer('UpdateItem', ok([]), ok([]), ok([]))
    await p.carrier.updateEvent('AAMkCal-1', { start: '2026-12-09T15:00:00.000Z', quiet: true })
    await p.carrier.updateEvent('AAMkCal-1', { subject: 'Hold' })
    await p.carrier.updateEvent('AAMkCal-1', { uninvite: ['LEE@example.com'] })
    const modes = p.writes().map((w) => w.body.SendMeetingInvitationsOrCancellations)
    expect(modes).toEqual(['SendToNone', 'SendToNone', 'SendToAllAndSaveCopy'])
    const last = p.writes()[2]!.body as { ItemChanges: { Updates: { Item: { RequiredAttendees: { Mailbox: { EmailAddress: string } }[] } }[] }[] }
    expect(last.ItemChanges[0]!.Updates[0]!.Item.RequiredAttendees.map((a) => a.Mailbox.EmailAddress)).toEqual(['pat@example.com'])
  })

  it("refuses a move of a meeting that is gone, recurring or someone else's, and one from another account, writing nothing", async () => {
    const p = recordedPage()
    p.answer('GetItem', refused('ErrorItemNotFound', 'gone'), held({ CalendarItemType: 'Occurrence' }), held({ MyResponseType: 'Accept', Organizer: mb('chair@example.com') }))
    const move = { start: '2026-12-09T15:00:00.000Z' }
    await expect(p.carrier.updateEvent('AAMkCal-1', move)).rejects.toMatchObject({ code: 'not-found', message: 'The meeting is no longer in Outlook, so nothing was changed.' })
    await expect(p.carrier.updateEvent('AAMkCal-1', move)).rejects.toMatchObject({ code: 'refused', message: expect.stringContaining('recurring meeting') })
    await expect(p.carrier.updateEvent('AAMkCal-1', move)).rejects.toMatchObject({ code: 'refused', message: expect.stringContaining("someone else's") })
    await expect(p.carrier.updateEvent('AAMkCal-1', { ...move, account: 'someone@example.org' })).rejects.toBeInstanceOf(OfficeError)
    expect(p.writes()).toEqual([])
  })

  it("cancels a meeting he organises with Outlook's cancellation; deletes a quiet one, one with no people and someone else's, telling no one", async () => {
    const p = recordedPage()
    p.answer('GetItem', held(), held(), held({ RequiredAttendees: [] }), held({ MyResponseType: 'Tentative', Organizer: mb('chair@example.com') }))
    p.answer('CreateItem', ok([]))
    p.answer('DeleteItem', ok([]), ok([]), ok([]))
    await p.carrier.cancelEvent('AAMkCal-1', { account: 'owner@example.com' })
    await p.carrier.cancelEvent('AAMkCal-1', { quiet: true })
    await p.carrier.cancelEvent('AAMkCal-1', {})
    await p.carrier.cancelEvent('AAMkCal-1', {})
    expect(p.writes().map((w) => [w.action, (w.body.Items as { __type: string }[] | undefined)?.[0]?.__type ?? w.body.SendMeetingCancellations])).toEqual([
      ['CreateItem', T('CancelCalendarItem')],
      ['DeleteItem', 'SendToNone'],
      ['DeleteItem', 'SendToNone'],
      ['DeleteItem', 'SendToNone']
    ])
  })

  it('takes a meeting already gone as cancelled, whether it was gone at the read or at the cancel', async () => {
    const p = recordedPage()
    p.answer('GetItem', refused('ErrorItemNotFound', 'gone'), held())
    p.answer('CreateItem', refused('ErrorItemNotFound', 'gone'))
    await p.carrier.cancelEvent('AAMkCal-1', {})
    await p.carrier.cancelEvent('AAMkCal-1', {})
    expect(p.writes().map((w) => w.action)).toEqual(['CreateItem'])
  })

  it('reads busy time over the span the route asks, and fails plainly when the page cannot be reached', async () => {
    const p = recordedPage()
    p.answer('FindItem', ok([], { RootFolder: { Items: [{ __type: T('CalendarItem'), ItemId: { Id: 'x1' }, UID: 'U1', Start: '2026-12-08T15:00:00Z', End: '2026-12-08T16:00:00Z', LegacyFreeBusyStatus: 'Tentative' }] } }))
    expect(await p.carrier.busyIn('2026-12-08T14:45:00.000Z', '2026-12-08T15:45:00.000Z')).toEqual([{ id: 'x1', uid: 'U1', start: '2026-12-08T15:00:00Z', end: '2026-12-08T16:00:00Z', status: 'tentative', allDay: false }])
    expect((p.sent[0]!.body.Paging as { StartDate: string }).StartDate).toBe('2026-12-08T14:45:00.000Z')
    const none = new OwaCarrier({ page: () => null, marker: () => null, running: () => false, hasSignIn: () => false })
    await expect(none.busyIn('2026-12-08T14:45:00.000Z', '2026-12-08T15:45:00.000Z')).rejects.toMatchObject({ code: 'not-installed' })
  })
})
