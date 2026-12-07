import { describe, expect, it } from 'vitest'
import { withAddin } from '../addin/carrier'
import { OfficeError, type OfficeCarrier } from '../carrier'
import { FakeOffice } from '../fake'
import { OwaCarrier } from './carrier'
import * as ews from './ews'

/**
 * A Teams meeting made by Outlook on the web as its compose form makes one, in the shapes the trial of 2026-12-07
 * recorded in his own account (.temp-code/plans/meet/teams-trial.md; every id and token here is made up): the gateway's
 * `createOnlineMeeting`, then `CreateCalendarEvent` carrying it, and the carrier's way through each failure. People are
 * at example.com.
 */

const T = (n: string) => `${n}:#Exchange`
const ok = (items: unknown[]) => ({ Body: { ResponseMessages: { Items: [{ __type: T('ItemInfoResponseMessage'), ResponseClass: 'Success', ResponseCode: 'NoError', Items: items }] } } })
const refused = (code: string, text: string) => ({ Body: { ResponseMessages: { Items: [{ ResponseClass: 'Error', ResponseCode: code, MessageText: text }] } } })
const FOLDER = 'AQMkADM3-calendar'
const folder = { Body: { ResponseMessages: { Items: [{ ResponseClass: 'Success', ResponseCode: 'NoError', Folders: [{ __type: T('CalendarFolder'), FolderId: { Id: FOLDER, ChangeKey: 'AQAAAA==' } }] }] } } }
const THREAD = '19_meeting_TempCodeProof@thread.v2'
/** the gateway's answer, as recorded: the long join link and three provider properties */
const meeting = (props = ['links.options', 'links.update', 'links.shortJoinUrl']) => [
  {
    data: {
      createOnlineMeeting: {
        onlineMeeting: {
          joinUrl: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_TempCodeProof%40thread.v2/0?context=%7b%7d',
          meetingDetails: '',
          providerType: 'TeamsForBusiness',
          providerProperties: [
            { key: 'links.options', value: `https://teams.microsoft.com/meetingOptions/?threadId=${THREAD}&messageId=0&language=en-US` },
            { key: 'links.update', value: `https://api.scheduler.teams.microsoft.com/teams/tenant/organiser/${THREAD}/0` },
            { key: 'links.shortJoinUrl', value: 'https://teams.microsoft.com/meet/1234567890123456?p=TempCodeProof' }
          ].filter((p) => props.includes(p.key)),
          __typename: 'OnlineMeeting'
        }
      }
    },
    extensions: {}
  }
]
const e = { account: 'owner@example.com', subject: 'Intro call', start: '2026-12-22T09:00:00.000Z', end: '2026-12-22T09:30:00.000Z', body: 'Details & changes: <x>\nBye', attendees: ['pat@example.com'] }

describe('the Teams requests', () => {
  it('asks the gateway for a scheduled Teams meeting for his calendar folder, as the page does', () => {
    expect(ews.calendarFolder()).toMatchObject({ action: 'GetFolder', body: { __type: T('GetFolderJsonRequest'), Body: { __type: T('GetFolderRequest'), FolderIds: [{ __type: T('DistinguishedFolderId'), Id: 'calendar' }] } } })
    expect(ews.folderIdOf(folder)).toBe(FOLDER)
    const [op] = ews.onlineMeeting('owner@example.com', FOLDER) as { operationName: string; variables: unknown; query: string }[]
    expect(op!.operationName).toBe('createOnlineMeeting')
    expect(op!.variables).toEqual({ mailboxId: 'owner@example.com', calendarId: FOLDER, providerType: 'TeamsForBusiness', providerAdditionalProperties: [{ key: 'meetingType', value: 'Scheduled' }] })
    expect(op!.query).toMatch(/^mutation createOnlineMeeting\(.*onlineMeeting \{ joinUrl meetingDetails providerType providerProperties \{ key value \} \}/)
  })

  it("reads the meeting's links, and refuses an answer with errors or no join link", () => {
    expect(ews.meetingOf(meeting())).toEqual({
      joinUrl: expect.stringMatching(/^https:\/\/teams\.microsoft\.com\/l\/meetup-join\//),
      details: '',
      shortUrl: 'https://teams.microsoft.com/meet/1234567890123456?p=TempCodeProof',
      update: `https://api.scheduler.teams.microsoft.com/teams/tenant/organiser/${THREAD}/0`,
      options: expect.stringContaining('meetingOptions')
    })
    expect(() => ews.meetingOf([{ errors: [{ message: 'Not allowed by policy' }], data: { createOnlineMeeting: null } }])).toThrow('Not allowed by policy')
    expect(() => ews.meetingOf([{ data: { createOnlineMeeting: { onlineMeeting: { joinUrl: '' } } } }])).toThrow('made no Teams meeting')
    expect(() => ews.meetingOf({})).toThrow(expect.objectContaining({ code: 'NoMeeting' }))
  })

  it('saves the event carrying the meeting as the page saves it: CreateCalendarEvent at V2018_01_08, the meeting, its provider and the scheduler', () => {
    const m = ews.meetingOf(meeting())
    const r = ews.createTeamsEvent(e, m) as { action: string; body: { __type: string; Header: { RequestServerVersion: string }; Body: Record<string, unknown> } }
    expect(r.action).toBe('CreateCalendarEvent')
    expect(r.body.__type).toBe(T('CreateItemJsonRequest'))
    expect(r.body.Header.RequestServerVersion).toBe('V2018_01_08')
    expect(r.body.Body).toMatchObject({ __type: T('CreateItemRequest'), SendMeetingInvitations: 'SendToAllAndSaveCopy', SavedItemFolderId: { BaseFolderId: { Id: 'calendar' } } })
    const item = (r.body.Body.Items as Record<string, unknown>[])[0]!
    expect(item).toMatchObject({
      __type: T('CalendarItem'),
      Subject: 'Intro call',
      Start: e.start,
      End: e.end,
      // his notes as HTML: Exchange adds the join block to it
      Body: { BodyType: 'HTML', Value: 'Details &amp; changes: &lt;x&gt;<br>Bye' },
      RequiredAttendees: [{ Mailbox: { EmailAddress: 'pat@example.com' } }],
      IsOnlineMeeting: true,
      OnlineMeetingProvider: 'TeamsForBusiness',
      OnlineMeeting: { joinUrl: m.joinUrl, meetingDetails: '', providerType: 'TeamsForBusiness', providerProperties: [{ key: 'links.update', value: m.update }, { key: 'links.options', value: m.options }] }
    })
    const ext = (item.ExtendedProperty as { ExtendedFieldURI: { PropertySetId: string; PropertyName: string }; Value: string }[]).map((x) => [x.ExtendedFieldURI.PropertySetId, x.ExtendedFieldURI.PropertyName, x.Value])
    expect(ext).toEqual([
      ['00020329-0000-0000-C000-000000000046', 'SchedulingServiceUpdateUrl', m.update],
      ['00020329-0000-0000-C000-000000000046', 'SchedulingServiceMeetingOptionsUrl', m.options]
    ])
    // a quiet one, or one with no people, mails no one; a meeting with no scheduler addresses sends none
    expect((ews.createTeamsEvent({ ...e, quiet: true }, m).body as { Body: Record<string, unknown> }).Body.SendMeetingInvitations).toBe('SendToNone')
    const bare = ews.createTeamsEvent({ ...e, attendees: [], body: undefined }, { joinUrl: m.joinUrl, details: '' }).body as { Body: { SendMeetingInvitations: string; Items: Record<string, unknown>[] } }
    expect(bare.Body.SendMeetingInvitations).toBe('SendToNone')
    expect(bare.Body.Items[0]).toMatchObject({ Body: { Value: '' }, ExtendedProperty: [], OnlineMeeting: { providerProperties: [] } })
  })
})

/** Outlook on the web as recorded, no browser: each action and the gateway answer from a script, in order, and keep what they were sent. */
function recorded(account = 'owner@example.com') {
  const sent: string[] = []
  const answers: Record<string, (unknown | Error)[]> = {}
  const next = (key: string): unknown => {
    sent.push(key)
    if (key === 'GetOwaUserConfiguration') return { SessionSettings: { UserEmailAddress: account } }
    const a = answers[key]?.shift()
    if (a === undefined) throw new Error(`no recorded answer for ${key}`)
    if (a instanceof Error) throw a
    return a
  }
  const gql: unknown[] = []
  const page = {
    call: async <R,>(action: string): Promise<R> => next(action) as R,
    graph: async <R,>(body: unknown): Promise<R> => (gql.push(body), next('graphql') as R),
    close: () => {}
  }
  const carrier = new OwaCarrier({ page: () => page, marker: () => null, running: () => true, hasSignIn: () => true })
  return { carrier, sent, gql, answer: (key: string, ...a: (unknown | Error)[]) => void (answers[key] = [...(answers[key] ?? []), ...a]) }
}

const created = (id: string) => ok([{ __type: T('CalendarItem'), ItemId: { Id: id, ChangeKey: 'DwAAA' } }])

describe('the carrier makes a Teams meeting', () => {
  it('from the live account: the folder, the gateway, then the event; the link it reports is the short one Teams shows', async () => {
    const p = recorded()
    p.answer('GetFolder', folder)
    p.answer('graphql', meeting())
    p.answer('CreateCalendarEvent', created('AAMkTeams-1'))
    expect(await p.carrier.createTeamsEvent(e)).toEqual({ id: 'AAMkTeams-1', joinUrl: 'https://teams.microsoft.com/meet/1234567890123456?p=TempCodeProof' })
    expect(p.sent).toEqual(['GetOwaUserConfiguration', 'GetFolder', 'graphql', 'CreateCalendarEvent'])
    expect((p.gql[0] as { variables: { mailboxId: string; calendarId: string } }[])[0]!.variables).toMatchObject({ mailboxId: 'owner@example.com', calendarId: FOLDER })
    // with no short link, the long one
    const q = recorded()
    q.answer('GetFolder', folder)
    q.answer('graphql', meeting(['links.update']))
    q.answer('CreateCalendarEvent', created('AAMkTeams-2'))
    expect((await q.carrier.createTeamsEvent(e)).joinUrl).toMatch(/^https:\/\/teams\.microsoft\.com\/l\/meetup-join\//)
  })

  it("makes the meeting without its link when Teams' part is refused, saying why", async () => {
    // the gateway answers errors
    const p = recorded()
    p.answer('GetFolder', folder)
    p.answer('graphql', [{ errors: [{ message: 'Online meetings are off for this user' }] }])
    p.answer('CreateItem', created('AAMkPlain-1'))
    expect(await p.carrier.createTeamsEvent(e)).toEqual({ id: 'AAMkPlain-1', refused: 'Outlook on the web: Online meetings are off for this user' })
    expect(p.sent.filter((s) => s !== 'GetOwaUserConfiguration')).toEqual(['GetFolder', 'graphql', 'CreateItem'])
    // the gateway does not answer plainly (a 500 from the page)
    const q = recorded()
    q.answer('GetFolder', folder)
    q.answer('graphql', new OfficeError('Outlook on the web answered 500 to the Teams gateway', 'failed'))
    q.answer('CreateItem', created('AAMkPlain-2'))
    expect(await q.carrier.createTeamsEvent(e)).toEqual({ id: 'AAMkPlain-2', refused: 'Outlook on the web answered 500 to the Teams gateway' })
    // Exchange names its refusal of the event with the meeting: nothing was made, so the meeting goes without it
    const r = recorded()
    r.answer('GetFolder', folder)
    r.answer('graphql', meeting())
    r.answer('CreateCalendarEvent', refused('ErrorInvalidPropertySet', 'OnlineMeeting cannot be set'))
    r.answer('CreateItem', created('AAMkPlain-3'))
    expect(await r.carrier.createTeamsEvent(e)).toEqual({ id: 'AAMkPlain-3', refused: 'Outlook on the web: OnlineMeeting cannot be set' })
  })

  it('never makes a second meeting after an unclear end, and stops at a sign-in that ended or another account', async () => {
    const p = recorded()
    p.answer('GetFolder', folder)
    p.answer('graphql', meeting())
    p.answer('CreateCalendarEvent', { Body: {} })
    await expect(p.carrier.createTeamsEvent(e)).rejects.toMatchObject({ code: 'failed' })
    expect(p.sent).not.toContain('CreateItem')
    const q = recorded()
    q.answer('GetFolder', folder)
    q.answer('graphql', new OfficeError('Outlook on the web is not signed in on the box.', 'needs-consent'))
    await expect(q.carrier.createTeamsEvent(e)).rejects.toMatchObject({ code: 'needs-consent' })
    expect(q.sent).not.toContain('CreateItem')
    const r = recorded('someone@example.com')
    await expect(r.carrier.createTeamsEvent(e)).rejects.toThrow('signed in as someone@example.com now, not owner@example.com')
    expect(r.sent).toEqual(['GetOwaUserConfiguration'])
  })
})

describe("the box's carrier under the add-in", () => {
  it("passes the route its meeting acts, Teams too, and none where the desktop carrier has none", async () => {
    const office = new FakeOffice()
    const wrapped = withAddin(office, () => null)
    for (const verb of ['updateEvent', 'cancelEvent', 'busyIn', 'createTeamsEvent'] as const) expect(typeof wrapped[verb]).toBe('function')
    expect(await wrapped.createTeamsEvent!({ subject: 'Intro call', start: e.start, end: e.end, attendees: [] })).toMatchObject({ id: expect.any(String), joinUrl: expect.stringContaining('teams.microsoft.com/meet/') })
    const lacking = new Proxy(office, { get: (t, k) => (['updateEvent', 'cancelEvent', 'busyIn', 'createTeamsEvent'].includes(String(k)) ? undefined : Reflect.get(t, k, t)) }) as OfficeCarrier
    const bare = withAddin(lacking, () => null)
    for (const verb of ['updateEvent', 'cancelEvent', 'busyIn', 'createTeamsEvent'] as const) expect(bare[verb]).toBeUndefined()
  })
})
