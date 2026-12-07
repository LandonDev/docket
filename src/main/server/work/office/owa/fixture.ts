import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'

/**
 * A stand-in for Outlook on the web, in its shapes, for the carrier's proofs
 * on the box (no agent may sign in to the owner's Outlook). Its `/mail/` page
 * sets the canary cookie and, as OWA's page does once its sign-in library
 * has a token, makes its own first `service.svc` call with a bearer token
 * and the canary; `service.svc` answers only calls signed with both, checks
 * every request's `__type`s as Exchange's JSON endpoint names them, and
 * answers in Exchange's response shapes. `expire()` ends the session (440),
 * as OWA does when its token runs out.
 */

export interface StoredMail {
  id: string
  folder: 'inbox' | 'sentitems' | 'drafts'
  subject: string
  html: string
  to: string[]
  cc: string[]
  bcc: string[]
  at: string
  reference?: { kind: string; id: string }
}
export interface StoredEvent {
  id: string
  uid: string
  subject: string
  start: string
  end: string
  location: string
  organizer: string
  attendees: string[]
  response: string
  invitations: boolean
  /** how it shows (`FreeBusyType`, as the live JSON names `LegacyFreeBusyStatus`): Busy unless set */
  status?: string
  /** the Teams meeting it carries (`CreateCalendarEvent` with an `OnlineMeeting` the gateway made) */
  joinUrl?: string
}

/** A change Exchange was asked to make to an event: a move (`UpdateItem`), a cancel or a delete, with how its people were told. */
export interface EventChangeSeen {
  action: 'UpdateItem' | 'CancelCalendarItem' | 'DeleteItem'
  id: string
  send: string
}

export interface OwaFixture {
  url: string
  account: string
  mail: StoredMail[]
  events: StoredEvent[]
  /** every move, cancel and delete of an event, in order */
  changes: EventChangeSeen[]
  /** every action the page or the carrier called, with whether it was signed */
  calls: { action: string; signed: boolean }[]
  /** the host each service.svc call reached, in order */
  served: { action: string; host: string }[]
  /** the stand-in for its own new address: its own host serves the page as before, and with `moved` its `/mail/` on 127.0.0.1 sends the page on to localhost, as outlook.office.com now sends it to outlook.cloud.microsoft */
  moved: boolean
  /** `GetPersonaPhoto`'s answers by address: a JPEG's bytes, or 401; any other address gets the 1×1 GIF Outlook sends for none */
  photos: Map<string, Buffer | 401>
  /** the addresses `GetPersonaPhoto` was asked for, in order, and whether each ask was signed */
  photoAsks: { email: string; signed: boolean }[]
  /** every Teams meeting the gateway made, and whether each ask was signed; `teamsDown` makes it answer GraphQL errors */
  meetings: { joinUrl: string; mailboxId: string; signed: boolean }[]
  teamsDown: boolean
  expire(): void
  close(): Promise<void>
}

/** Outlook's answer for no photo: a transparent 1×1 GIF of 42 bytes */
export const NO_PHOTO_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
const T = (n: string) => `${n}:#Exchange`
const ok = (items: unknown[], extra: Record<string, unknown> = {}) => ({ Body: { ResponseMessages: { Items: [{ __type: T('ItemInfoResponseMessage'), ResponseClass: 'Success', ResponseCode: 'NoError', Items: items, ...extra }] } } })
const refused = (code: string, text: string) => ({ Body: { ResponseMessages: { Items: [{ __type: T('ItemInfoResponseMessage'), ResponseClass: 'Error', ResponseCode: code, MessageText: text }] } } })
const addresses = (list: unknown): string[] => ((list as { EmailAddress?: string; Mailbox?: { EmailAddress?: string } }[] | undefined) ?? []).map((m) => m.EmailAddress ?? m.Mailbox?.EmailAddress ?? '')
const stripTags = (html: string) => html.replace(/<[^>]+>/g, '').trim()

class Shape extends Error {}
const need = (v: unknown, type: string, where: string) => {
  if ((v as { __type?: string } | undefined)?.__type !== T(type)) throw new Shape(`${where} is not ${T(type)}`)
}

/** The stand-in's calendar folder id, as `GetFolder` answers it */
export const CALENDAR_FOLDER = 'AQMkCalendarFolder'

export function serveOwaFixture(account = 'Dana.Lee@contoso.com'): Promise<OwaFixture> {
  let token = `tok-${randomUUID()}`
  const canary = `canary-${randomUUID()}`
  const mail: StoredMail[] = []
  const events: StoredEvent[] = []
  const changes: EventChangeSeen[] = []
  const calls: OwaFixture['calls'] = []
  const served: OwaFixture['served'] = []
  const state = { moved: false }
  const photos = new Map<string, Buffer | 401>()
  const photoAsks: OwaFixture['photoAsks'] = []
  const meetings: OwaFixture['meetings'] = []
  const teams = { down: false }

  const page = () => `<!doctype html><html><head><title>Mail - Dana Lee - Outlook</title></head><body><div role="main">Inbox</div><script>
    const canary = (document.cookie.match(/(?:^|; )X-OWA-CANARY=([^;]+)/) || [])[1];
    fetch('/owa/service.svc?action=GetOwaUserConfiguration&app=Mail', { method: 'POST', credentials: 'include', headers: { action: 'GetOwaUserConfiguration', authorization: 'Bearer ${token}', 'x-owa-canary': canary, 'x-req-source': 'Mail', 'content-type': 'application/json; charset=utf-8' }, body: '{}' });
  </script></body></html>`

  const signed = (req: IncomingMessage) => {
    const cookie = /(?:^|; )X-OWA-CANARY=([^;]+)/.exec(req.headers.cookie ?? '')?.[1]
    return req.headers.authorization === `Bearer ${token}` && req.headers['x-owa-canary'] === canary && cookie === canary
  }

  const handle = (action: string, body: Record<string, unknown>): unknown => {
    if (action === 'GetOwaUserConfiguration') return { SessionSettings: { UserEmailAddress: account, UserDisplayName: 'Dana Lee' } }
    const b = body.Body as Record<string, unknown>
    if (action === 'GetFolder') {
      need(body, 'GetFolderJsonRequest', 'the request')
      need((b.FolderIds as unknown[])[0], 'DistinguishedFolderId', 'the folder')
      return { Body: { ResponseMessages: { Items: [{ __type: T('FolderInfoResponseMessage'), ResponseClass: 'Success', ResponseCode: 'NoError', Folders: [{ __type: T('CalendarFolder'), FolderId: { __type: T('FolderId'), Id: CALENDAR_FOLDER } }] }] } } }
    }
    if (action === 'CreateItem' || action === 'CreateCalendarEvent') {
      need(body, 'CreateItemJsonRequest', 'the request')
      need(b, 'CreateItemRequest', 'its Body')
      const item = (b.Items as Record<string, unknown>[])[0]!
      const type = String(item.__type)
      if (type === T('Message') || type === T('ReplyToItem') || type === T('ForwardItem')) {
        const content = (type === T('Message') ? item.Body : item.NewBodyContent) as { __type: string; BodyType: string; Value: string }
        need(content, 'BodyContentType', 'the mail body')
        if (content.BodyType !== 'HTML') throw new Shape('a mail body goes as HTML')
        const send = b.MessageDisposition === 'SendAndSaveCopy'
        if (!send && b.MessageDisposition !== 'SaveOnly') throw new Shape('MessageDisposition')
        const m: StoredMail = {
          id: `AAMk-${randomUUID()}`,
          folder: send ? 'sentitems' : 'drafts',
          subject: String(item.Subject ?? ''),
          html: content.Value,
          to: addresses(item.ToRecipients),
          cc: addresses(item.CcRecipients),
          bcc: addresses(item.BccRecipients),
          at: new Date().toISOString(),
          ...(type !== T('Message') ? { reference: { kind: type, id: (item.ReferenceItemId as { Id: string }).Id } } : {})
        }
        mail.push(m)
        // Exchange answers no item for a mail it sent; a saved draft comes back with its id.
        return ok(send ? [] : [{ __type: T('Message'), ItemId: { __type: T('ItemId'), Id: m.id, ChangeKey: 'CQ' } }])
      }
      if (type === T('CalendarItem')) {
        // Outlook on the web's own save of a Teams meeting: the newer version, and a meeting its gateway made
        const online = item.OnlineMeeting as { joinUrl?: string; providerType?: string } | undefined
        if (action === 'CreateCalendarEvent') {
          if ((body.Header as { RequestServerVersion?: string }).RequestServerVersion !== 'V2018_01_08') throw new Shape('CreateCalendarEvent is V2018_01_08')
          if (item.IsOnlineMeeting !== true || item.OnlineMeetingProvider !== 'TeamsForBusiness' || online?.providerType !== 'TeamsForBusiness') throw new Shape('a Teams meeting')
          if (!meetings.some((m) => m.joinUrl === online.joinUrl)) return refused('ErrorInvalidRequest', 'The online meeting is not known.')
        } else if (online) throw new Shape('a Teams meeting is saved with CreateCalendarEvent')
        const e: StoredEvent = {
          id: `AAMkCal-${randomUUID()}`,
          uid: `040000008200E00074C5B7101A82E008${randomUUID().replace(/-/g, '')}`,
          subject: String(item.Subject ?? ''),
          start: String(item.Start),
          end: String(item.End),
          location: String(item.Location ?? ''),
          organizer: account,
          attendees: addresses(item.RequiredAttendees),
          response: 'Organizer',
          invitations: b.SendMeetingInvitations === 'SendToAllAndSaveCopy',
          ...(online?.joinUrl ? { joinUrl: online.joinUrl } : {})
        }
        events.push(e)
        return ok([{ __type: T('CalendarItem'), ItemId: { __type: T('ItemId'), Id: e.id, ChangeKey: 'DQ' } }])
      }
      if (type === T('CancelCalendarItem')) {
        const ref = item.ReferenceItemId as { __type: string; Id: string }
        need(ref, 'ItemId', 'the meeting')
        if (b.MessageDisposition !== 'SendAndSaveCopy') throw new Shape('a cancellation is sent and saved')
        const at = events.findIndex((x) => x.id === ref.Id)
        if (at < 0) return refused('ErrorItemNotFound', 'The specified object was not found in the store.')
        events.splice(at, 1)
        changes.push({ action: 'CancelCalendarItem', id: ref.Id, send: 'SendAndSaveCopy' })
        return ok([])
      }
      const answer = { [T('AcceptItem')]: 'Accept', [T('DeclineItem')]: 'Decline', [T('TentativelyAcceptItem')]: 'Tentative' }[type]
      if (answer) {
        const e = events.find((x) => x.id === (item.ReferenceItemId as { Id: string }).Id)
        if (!e) return refused('ErrorItemNotFound', 'The specified object was not found in the store.')
        e.response = answer
        return ok([])
      }
      throw new Shape(`an item of ${type}`)
    }
    if (action === 'FindItem') {
      need(body, 'FindItemJsonRequest', 'the request')
      need(b, 'FindItemRequest', 'its Body')
      const parent = (b.ParentFolderIds as { __type: string; Id: string }[])[0]!
      need(parent, 'DistinguishedFolderId', 'the folder')
      if (b.CalendarView) throw new Shape('a calendar view goes under Paging: Outlook on the web ignores CalendarView')
      if ((b.Paging as { __type?: string } | undefined)?.__type === T('CalendarPageView')) {
        const v = b.Paging as { StartDate: string; EndDate: string }
        need(v, 'CalendarPageView', 'the view')
        const items = events
          .filter((e) => e.end > v.StartDate && e.start < v.EndDate)
          .map((e) => ({ __type: T('CalendarItem'), ItemId: { Id: e.id }, Subject: e.subject, Start: e.start, End: e.end, Location: e.location, Organizer: { Mailbox: { EmailAddress: e.organizer } }, ResponseType: e.response, UID: e.uid, FreeBusyType: e.status ?? 'Busy' }))
        return ok([], { RootFolder: { TotalItemsInView: items.length, IncludesLastItemInRange: true, Items: items } })
      }
      const view = b.Paging as { MaxEntriesReturned: number }
      need(view, 'IndexedPageView', 'the paging')
      const items = mail
        .filter((m) => m.folder === parent.Id)
        .slice(-view.MaxEntriesReturned)
        .reverse()
        .map((m) => ({ __type: T('Message'), ItemId: { Id: m.id }, Subject: m.subject, DateTimeSent: m.at, From: { Mailbox: { Name: 'Dana Lee', EmailAddress: account } }, IsRead: true }))
      return ok([], { RootFolder: { TotalItemsInView: items.length, IncludesLastItemInRange: true, Items: items } })
    }
    if (action === 'GetItem') {
      need(body, 'GetItemJsonRequest', 'the request')
      const shape = b.ItemShape as { BodyType: 'Text' | 'HTML' }
      const id = (b.ItemIds as { Id: string }[])[0]!.Id
      const e = events.find((x) => x.id === id)
      if (e) {
        for (const p of (b.ItemShape as { AdditionalProperties?: unknown[] }).AdditionalProperties ?? []) need(p, 'PropertyUri', 'a property asked for')
        const at = (a: string) => ({ __type: T('AttendeeType'), Mailbox: { Name: a, EmailAddress: a } })
        return ok([{ __type: T('CalendarItem'), ItemId: { Id: e.id, ChangeKey: 'DQ' }, UID: e.uid, CalendarItemType: 'Single', Organizer: { Mailbox: { EmailAddress: e.organizer } }, ResponseType: e.response, RequiredAttendees: e.attendees.map(at) }])
      }
      const m = mail.find((x) => x.id === id)
      if (!m) return refused('ErrorItemNotFound', 'The specified object was not found in the store.')
      const mb = (a: string) => ({ Name: a, EmailAddress: a })
      return ok([
        {
          __type: T('Message'),
          ItemId: { Id: m.id },
          Subject: m.subject,
          DateTimeSent: m.at,
          From: { Mailbox: mb(account) },
          ToRecipients: m.to.map(mb),
          CcRecipients: m.cc.map(mb),
          IsRead: true,
          Body: { BodyType: shape.BodyType, Value: shape.BodyType === 'HTML' ? `<html><body>${m.html}</body></html>` : stripTags(m.html) }
        }
      ])
    }
    if (action === 'UpdateItem') {
      need(body, 'UpdateItemJsonRequest', 'the request')
      need(b, 'UpdateItemRequest', 'its Body')
      if (b.ConflictResolution !== 'AlwaysOverwrite' || b.MessageDisposition !== 'SaveOnly') throw new Shape('a calendar change overwrites and saves')
      const send = String(b.SendMeetingInvitationsOrCancellations)
      if (!['SendToNone', 'SendToAllAndSaveCopy'].includes(send)) throw new Shape('SendMeetingInvitationsOrCancellations')
      const change = (b.ItemChanges as Record<string, unknown>[])[0]!
      need(change, 'ItemChange', 'the change')
      const ref = change.ItemId as { __type: string; Id: string }
      need(ref, 'ItemId', 'the event')
      const e = events.find((x) => x.id === ref.Id)
      if (!e) return refused('ErrorItemNotFound', 'The specified object was not found in the store.')
      for (const u of change.Updates as { __type: string; Path: { __type: string; FieldURI: string }; Item?: Record<string, unknown> }[]) {
        need(u.Path, 'PropertyUri', 'the field')
        if (u.__type === T('DeleteItemField')) {
          if (u.Path.FieldURI === 'calendar:RequiredAttendees') e.attendees = []
          continue
        }
        need(u, 'SetItemField', 'an update')
        need(u.Item, 'CalendarItem', 'the update\'s item')
        const v = u.Item!
        if (u.Path.FieldURI === 'item:Subject') e.subject = String(v.Subject)
        else if (u.Path.FieldURI === 'calendar:Start') e.start = String(v.Start)
        else if (u.Path.FieldURI === 'calendar:End') e.end = String(v.End)
        else if (u.Path.FieldURI === 'calendar:Location') e.location = String(v.Location)
        else if (u.Path.FieldURI === 'calendar:RequiredAttendees') e.attendees = addresses(v.RequiredAttendees)
        else if (u.Path.FieldURI !== 'item:Body' && u.Path.FieldURI !== 'calendar:OptionalAttendees') throw new Shape(`a field ${u.Path.FieldURI}`)
      }
      changes.push({ action: 'UpdateItem', id: ref.Id, send })
      return ok([{ __type: T('CalendarItem'), ItemId: { __type: T('ItemId'), Id: e.id, ChangeKey: 'DR' } }])
    }
    if (action === 'DeleteItem') {
      need(body, 'DeleteItemJsonRequest', 'the request')
      need(b, 'DeleteItemRequest', 'its Body')
      const ref = (b.ItemIds as { __type: string; Id: string }[])[0]!
      need(ref, 'ItemId', 'the item')
      const at = events.findIndex((x) => x.id === ref.Id)
      if (at >= 0) {
        if (b.DeleteType !== 'MoveToDeletedItems' || !b.SendMeetingCancellations) throw new Shape('an event goes to Deleted Items, its cancellations named')
        events.splice(at, 1)
        changes.push({ action: 'DeleteItem', id: ref.Id, send: String(b.SendMeetingCancellations) })
        return ok([])
      }
      const m = mail.findIndex((x) => x.id === ref.Id)
      if (m < 0) return refused('ErrorItemNotFound', 'The specified object was not found in the store.')
      mail.splice(m, 1)
      return ok([])
    }
    throw new Shape(`no action ${action}`)
  }

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    if ((url.pathname === '/mail/' || url.pathname === '/mail') && state.moved && req.headers.host?.startsWith('127.0.0.1')) {
      const { port } = server.address() as { port: number }
      res.writeHead(302, { location: `http://localhost:${port}/mail/` })
      return void res.end()
    }
    if (url.pathname === '/mail/' || url.pathname === '/mail') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': `X-OWA-CANARY=${canary}; Path=/` })
      return void res.end(page())
    }
    // Signed with the page's token alone, as live: cookies alone get 401
    if (url.pathname === '/owa/service.svc/s/GetPersonaPhoto' && req.method === 'GET') {
      const email = (url.searchParams.get('email') ?? '').toLowerCase()
      const isSigned = signed(req)
      photoAsks.push({ email, signed: isSigned })
      const day = 86_400_000
      const photo = photos.get(email)
      if (!isSigned || photo === 401) return void (res.writeHead(401, { 'www-authenticate': 'Bearer' }), res.end())
      if (!photo) {
        res.writeHead(200, { 'content-type': 'image/gif', 'content-length': NO_PHOTO_GIF.length, expires: new Date(Date.now() + day).toUTCString() })
        return void res.end(NO_PHOTO_GIF)
      }
      res.writeHead(200, { 'content-type': 'image/jpeg', etag: '"p1"', expires: new Date(Date.now() + 3 * day).toUTCString() })
      return void res.end(photo)
    }
    // The page's GraphQL gateway, signed as service.svc is; it makes a Teams meeting for his calendar folder
    if (url.pathname === '/outlookgatewayb2/graphql' && req.method === 'POST') {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        const isSigned = signed(req)
        const op = (JSON.parse(raw || '[]') as { operationName?: string; variables?: { mailboxId?: string; calendarId?: string; providerType?: string } }[])[0]
        if (!isSigned) return void (res.writeHead(401), res.end())
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        if (teams.down || op?.operationName !== 'createOnlineMeeting' || op.variables?.calendarId !== CALENDAR_FOLDER || op.variables?.providerType !== 'TeamsForBusiness')
          return void res.end(JSON.stringify([{ errors: [{ message: 'The online meeting could not be created.' }], data: { createOnlineMeeting: null } }]))
        const n = String(meetings.length + 1).padStart(16, '7')
        const joinUrl = `https://teams.microsoft.com/l/meetup-join/19%3ameeting_${n}%40thread.v2/0`
        meetings.push({ joinUrl, mailboxId: op.variables.mailboxId ?? '', signed: isSigned })
        const props = [
          { key: 'links.options', value: `https://teams.microsoft.com/meetingOptions/?threadId=19_meeting_${n}@thread.v2` },
          { key: 'links.update', value: `https://api.scheduler.teams.microsoft.com/teams/t/o/19_meeting_${n}@thread.v2/0` },
          { key: 'links.shortJoinUrl', value: `https://teams.microsoft.com/meet/${n}?p=StandIn` }
        ]
        res.end(JSON.stringify([{ data: { createOnlineMeeting: { onlineMeeting: { joinUrl, meetingDetails: '', providerType: 'TeamsForBusiness', providerProperties: props } } } }]))
      })
      return
    }
    if (url.pathname !== '/owa/service.svc' || req.method !== 'POST') return void (res.writeHead(404), res.end())
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      const action = url.searchParams.get('action') ?? ''
      const isSigned = signed(req) && req.headers.action === action
      calls.push({ action, signed: isSigned })
      served.push({ action, host: req.headers.host ?? '' })
      if (!isSigned) return void (res.writeHead(440), res.end())
      try {
        const answer = handle(action, raw ? JSON.parse(raw) : {})
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(answer))
      } catch (err) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: (err as Error).message }))
      }
    })
  })
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      resolve({
        url: `http://127.0.0.1:${port}/mail/`,
        account,
        mail,
        events,
        changes,
        calls,
        served,
        photos,
        photoAsks,
        meetings,
        get teamsDown() {
          return teams.down
        },
        set teamsDown(on: boolean) {
          teams.down = on
        },
        get moved() {
          return state.moved
        },
        set moved(on: boolean) {
          state.moved = on
        },
        expire: () => void (token = `tok-${randomUUID()}`),
        close: () => new Promise((r) => (server.closeAllConnections(), server.close(() => r())))
      })
    })
  )
}
