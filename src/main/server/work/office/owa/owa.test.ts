import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type BoxChromium, findChromium } from '../../../browser/box/chromium'
import { testBrowser } from '../../../browser/box/testTools'
import { RESERVED_TARGETS } from '../../../browser/box/service'
import type { LifeosClient } from '../../lifeos/ctx'
import { OfficeError } from '../carrier'
import { ensureRouteTables, OutlookRoute } from '../route'
import { FACE_PX, OwaCarrier, photoUntil } from './carrier'
import * as ews from './ews'
import { serveOwaFixture, type OwaFixture } from './fixture'
import { OwaPage } from './page'

describe("Outlook on the web's requests", () => {
  it('sends a reply as the answer to its mail, in HTML, saved to Sent', () => {
    const r = ews.sendMail({ to: ['a@x.com'], cc: [], bcc: [], subject: 'Re: Plan', html: '<b>ok</b>', replyTo: 'AAMk1' }, 'SendAndSaveCopy') as { action: string; body: { __type: string; Body: Record<string, unknown> } }
    expect(r.action).toBe('CreateItem')
    expect(r.body.__type).toBe('CreateItemJsonRequest:#Exchange')
    expect(r.body.Body).toMatchObject({
      __type: 'CreateItemRequest:#Exchange',
      MessageDisposition: 'SendAndSaveCopy',
      SavedItemFolderId: { BaseFolderId: { Id: 'sentitems' } },
      Items: [{ __type: 'ReplyToItem:#Exchange', ReferenceItemId: { Id: 'AAMk1' }, NewBodyContent: { BodyType: 'HTML', Value: '<b>ok</b>' } }]
    })
  })

  it('knows a sign-in by its cookies on the hosts Outlook lives on now', async () => {
    const { DatabaseSync } = await import('node:sqlite')
    const { profileHasSignIn } = await import('./index')
    const dir = mkdtempSync(join(tmpdir(), 'm38-cookies-'))
    const at = (host: string) => {
      const file = join(dir, `${host}.db`)
      const db = new DatabaseSync(file)
      db.exec('CREATE TABLE cookies (host_key TEXT, name TEXT)')
      db.prepare('INSERT INTO cookies VALUES (?, ?)').run(host, 'DefaultAnchorMailbox')
      db.close()
      return file
    }
    expect(profileHasSignIn(at('outlook.cloud.microsoft'))).toBe(true)
    expect(profileHasSignIn(at('.bing.com'))).toBe(false)
    rmSync(dir, { recursive: true, force: true })
  })

  it('answers an invitation by its item, and reads a refusal as its words', () => {
    expect((ews.answerEvent('E1', 'tentative').body as { Body: { Items: unknown[] } }).Body.Items[0]).toMatchObject({ __type: 'TentativelyAcceptItem:#Exchange', ReferenceItemId: { Id: 'E1' } })
    expect(() => ews.messageOf({ Body: { ResponseMessages: { Items: [{ ResponseClass: 'Error', ResponseCode: 'ErrorItemNotFound', MessageText: 'gone' }] } } })).toThrow('gone')
    expect(ews.accountOf({ SessionSettings: { UserEmailAddress: ' Dana@X.com ' } })).toBe('dana@x.com')
    // a warning did what was asked; an answer of no known shape may have sent, and is not a refusal
    expect(ews.messageOf({ Body: { ResponseMessages: { Items: [{ ResponseClass: 'Warning', Items: [] }] } } })).toMatchObject({ ResponseClass: 'Warning' })
    expect(() => ews.messageOf({ Body: {} })).toThrow(expect.objectContaining({ code: 'NoAnswer' }))
  })

  it('refuses before anything is sent when the browser cannot be reached, so the route fails the row', async () => {
    const page = new OwaPage({ endpoint: async () => { throw new Error('no Chromium on this host') } })
    await expect(page.call('CreateItem', {})).rejects.toMatchObject({ code: 'not-running' })
    const carrier = new OwaCarrier({ page: () => ({ call: async <T,>() => ({ Body: { odd: true } }) as T, close: () => {} }), marker: () => null, running: () => true, hasSignIn: () => false })
    // an answer of no known shape after the request went out is "maybe sent", never a refusal
    await expect(carrier.answerEvent('E1', 'accept')).rejects.toMatchObject({ code: 'failed' })
  })
})

/** A JPEG's width and height, from its frame header. */
function jpegSize(b: Buffer): { w: number; h: number } {
  for (let i = 2; i < b.length - 9; ) {
    if (b[i] !== 0xff) return { w: 0, h: 0 }
    const marker = b[i + 1]!
    if (marker >= 0xc0 && marker <= 0xc3) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) }
    i += 2 + b.readUInt16BE(i + 2)
  }
  return { w: 0, h: 0 }
}

describe('how long a photo answer holds', () => {
  const now = Date.UTC(2026, 11, 1)
  const hour = 3_600_000
  it("takes Outlook's Expires, kept between an hour and a week, else three days for a photo and one for none", () => {
    expect(photoUntil(new Date(now + 72 * hour).toUTCString(), true, now)).toBe(now + 72 * hour)
    expect(photoUntil(new Date(now + 60_000).toUTCString(), false, now)).toBe(now + hour)
    expect(photoUntil(new Date(now + 900 * hour).toUTCString(), true, now)).toBe(now + 168 * hour)
    expect(photoUntil('', true, now)).toBe(now + 72 * hour)
    expect(photoUntil('nonsense', false, now)).toBe(now + 24 * hour)
  })
})

const bin = findChromium()
const d = bin && process.platform === 'linux' ? describe : describe.skip

d('the Outlook on the web carrier, against a page in Outlook\'s shapes', () => {
  let root: string
  let browser: BoxChromium
  let owa: OwaFixture
  let page: OwaPage
  let rig: ReturnType<typeof testBrowser>
  let carrier: OwaCarrier
  let clock = 0

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'm38-owa-'))
    // as the host wires it (owa/index.ts): the carrier's page is made by the stage, which keeps a headed one behind the display's curtain
    rig = testBrowser(root, bin!)
    browser = rig.browser
    owa = await serveOwaFixture()
    // the stand-in's own origin is Outlook's here, as https://outlook.cloud.microsoft is live
    page = new OwaPage({ endpoint: () => browser.endpoint(), open: (url) => rig.stage.open(url, 'carrier'), url: owa.url, origins: [new URL(owa.url).origin], waitMs: 10_000 })
    carrier = new OwaCarrier({ page: () => page, marker: () => join(root, 'owa.json'), running: () => browser.running, hasSignIn: () => true, now: () => clock })
  }, 30_000)

  afterAll(async () => {
    page?.close()
    await browser?.stop()
    await owa?.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })

  it('learns who is signed in from the page itself, and says Outlook is here', async () => {
    expect(carrier.known()).toBeNull()
    const apps = await carrier.apps()
    expect(apps.find((a) => a.app === 'outlook')).toMatchObject({ installed: true, allowed: 'yes' })
    expect(apps.filter((a) => a.installed).map((a) => a.app)).toEqual(['outlook'])
    expect(await carrier.accounts()).toEqual(['dana.lee@contoso.com'])
    // the page's own first call, then ours, both signed with what the page sent
    expect(owa.calls.slice(0, 2)).toEqual([
      { action: 'GetOwaUserConfiguration', signed: true },
      { action: 'GetOwaUserConfiguration', signed: true }
    ])
    // its tab is the host's own: no thread sees it
    expect(RESERVED_TARGETS.size).toBe(1)
  }, 30_000)

  it('reads a directory photo through the page, shrunk there, and reads the 1×1 GIF as none', async () => {
    // a carrier on the real clock, as the host's: an answer holds until Outlook's Expires
    const carrier = new OwaCarrier({ page: () => page, marker: () => join(root, 'owa.json'), running: () => browser.running, hasSignIn: () => true })
    const jpeg = readFileSync(join(__dirname, '../../../../../../docs/agents/work-proofs/routine-held.jpg'))
    owa.photos.set('pat.kim@contoso.com', jpeg)
    const got = await carrier.photo('Pat.Kim@contoso.com')
    expect(got?.picture?.type).toBe('image/jpeg')
    const size = jpegSize(got!.picture!.bytes)
    expect(Math.max(size.w, size.h)).toBe(FACE_PX)
    expect(got!.picture!.bytes.length).toBeLessThan(jpeg.length / 4)
    expect(got!.until - Date.now()).toBeGreaterThan(71 * 3_600_000)
    const none = await carrier.photo('nobody@contoso.com')
    expect(none).toMatchObject({ picture: null })
    expect(none!.until - Date.now()).toBeLessThan(25 * 3_600_000)
    // signed as the page's own calls are, and asked one at a time
    expect(owa.photoAsks.slice(-2)).toEqual([{ email: 'pat.kim@contoso.com', signed: true }, { email: 'nobody@contoso.com', signed: true }])
    const both = await Promise.all([carrier.photo('pat.kim@contoso.com'), carrier.photo('nobody@contoso.com')])
    expect(both.map((a) => !!a?.picture)).toEqual([true, false])
  }, 30_000)

  it('never starts the browser for a photo, and asks nothing while no one is known signed in', async () => {
    const before = owa.photoAsks.length
    const stopped = new OwaCarrier({ page: () => page, marker: () => join(root, 'owa.json'), running: () => false, hasSignIn: () => true })
    expect(await stopped.photo('pat.kim@contoso.com')).toBeNull()
    const nobody = new OwaCarrier({ page: () => page, marker: () => join(root, 'nobody.json'), running: () => true, hasSignIn: () => true })
    expect(await nobody.photo('pat.kim@contoso.com')).toBeNull()
    expect(owa.photoAsks.length).toBe(before)
  })

  it('reads a 401 as no answer, never an error, and forgets the sign-in Outlook no longer takes', async () => {
    owa.photos.set('lapsed@contoso.com', 401)
    expect(await carrier.photo('lapsed@contoso.com')).toBeNull()
    // opened again once, then given up: no one is known signed in until the page says so again
    expect(owa.photoAsks.filter((a) => a.email === 'lapsed@contoso.com')).toHaveLength(2)
    expect(carrier.known()).toBeNull()
    expect(await carrier.photo('pat.kim@contoso.com')).toBeNull()
    await carrier.signedIn()
    expect((await carrier.photo('pat.kim@contoso.com'))?.picture?.type).toBe('image/jpeg')
  }, 30_000)

  it('sends a formatted mail from its account, and reads it back from Sent with its formatting', async () => {
    const html = '<p><b>Plan</b> for <i>Friday</i></p><ul><li>one</li></ul>'
    expect(await carrier.sendMail({ account: 'Dana.Lee@contoso.com', to: ['owner@example.com'], cc: ['cc@example.com'], bcc: [], subject: 'Plan', html })).toEqual({ id: null })
    const [sent] = await carrier.listMail({ folder: 'sent', limit: 5 })
    expect(sent).toMatchObject({ subject: 'Plan', account: 'dana.lee@contoso.com' })
    const back = await carrier.readMailHtml(sent!.id)
    expect(back.html).toContain(html)
    expect(back.to).toEqual(['owner@example.com'])
    expect((await carrier.readMail(sent!.id)).text).toBe('Plan for Fridayone')
    await expect(carrier.sendMail({ account: 'someone@else.com', to: ['a@b.com'], cc: [], bcc: [], subject: 'x', html: 'x' })).rejects.toMatchObject({ code: 'not-found' })
    await expect(carrier.readMail('AAMk-none')).rejects.toBeInstanceOf(OfficeError)
    // a refusal Exchange answered is a plain refusal: the route fails its row, never keeps it as maybe sent
    await expect(carrier.answerEvent('nothing', 'accept')).rejects.toMatchObject({ code: 'not-found' })
  }, 30_000)

  it("carries LifeOS's held Outlook mail out after his press: claimed, sent formatted, acked", async () => {
    const calls: [string, Record<string, unknown>][] = []
    const due = [{ row: { _id: 'ob1', message: { kind: 'mail', to: [{ address: 'owner@example.com' }], cc: [], bcc: [], subject: 'Weekly', html: '<p><b>Weekly</b> <a href="https://example.com">notes</a></p>', text: 'Weekly' } }, address: 'dana.lee@contoso.com' }]
    const lifeos: LifeosClient = {
      query: async <T,>(fn: string) => (fn === 'outbox:localDue' ? due.splice(0) : []) as T,
      mutation: async <T,>(fn: string, args: Record<string, unknown> = {}) => (calls.push([fn, args]), (fn === 'sources:register' ? 'src1' : fn.endsWith('localClaim') ? true : null) as T),
      action: async () => null as never
    }
    const db = new DatabaseSync(':memory:')
    ensureRouteTables(db)
    const route = new OutlookRoute({ db, lifeos: () => lifeos, carrier, host: 'env_box', log: () => {} })
    await route.beat()
    await route.pump()
    expect(calls.map(([fn]) => fn)).toEqual(['sources:register', 'sources:heartbeat', 'outbox:localClaim', 'outbox:localSent'])
    expect(calls[0]![1]).toMatchObject({ account: 'dana.lee@contoso.com', channel: 'outlook-local:env_box' })
    const sent = owa.mail.find((m) => m.subject === 'Weekly')!
    expect(sent.folder).toBe('sentitems')
    expect(sent.html).toContain('<b>Weekly</b>')
    expect(sent.html).toContain('href="https://example.com"')
  }, 30_000)

  it('books, finds an invitation by its exact UID, and answers it', async () => {
    const id = await carrier.createEvent({ subject: 'Sync', start: '2026-11-20T15:00:00Z', end: '2026-11-20T15:30:00Z', location: 'Room 2', attendees: ['owner@example.com'] })
    expect(owa.events.find((e) => e.id === id)).toMatchObject({ subject: 'Sync', attendees: ['owner@example.com'], invitations: true })
    const day = 86_400_000
    // a day from now: the search reaches a week back and half a year on from today
    const at = (ms: number) => new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 + ms).toISOString()
    owa.events.push({ id: 'inv-1', uid: 'UID-ABC', subject: 'Review', start: at(day), end: at(day + 3_600_000), location: '', organizer: 'boss@contoso.com', attendees: [], response: 'NoResponseReceived', invitations: false })
    owa.events.push({ id: 'inv-2', uid: 'UID-ABCD', subject: 'Other', start: at(day), end: at(day + 3_600_000), location: '', organizer: 'boss@contoso.com', attendees: [], response: 'NoResponseReceived', invitations: false })
    expect(await carrier.eventByUid('UID-ABC')).toBe('inv-1')
    expect(await carrier.eventByUid('UID-NONE')).toBeNull()
    await carrier.answerEvent('inv-1', 'accept')
    expect(owa.events.find((e) => e.id === 'inv-1')!.response).toBe('Accept')
    expect((await carrier.events(at(-day), at(2 * day))).find((e) => e.id === 'inv-1')).toMatchObject({ response: 'accepted', organizer: 'boss@contoso.com' })
  }, 30_000)

  it('makes a quiet meeting, reads it as busy time, moves it and calls it off, each in Exchange\'s shapes through the page', async () => {
    const hour = 3_600_000
    const at = (ms: number) => new Date(Math.floor(Date.now() / hour) * hour + 2 * 86_400_000 + ms).toISOString()
    const id = await carrier.createEvent({ account: 'dana.lee@contoso.com', subject: 'TempCode proof', start: at(0), end: at(hour / 2), attendees: ['pat@example.com'], quiet: true })
    expect(owa.events.find((e) => e.id === id)).toMatchObject({ attendees: ['pat@example.com'], invitations: false })
    owa.events.push({ id: 'free-1', uid: 'UID-FREE', subject: 'Holiday', start: at(0), end: at(hour), location: '', organizer: 'dana.lee@contoso.com', attendees: [], response: 'Organizer', invitations: false, status: 'Free' })
    const busy = await carrier.busyIn(at(-hour / 4), at(hour))
    expect(busy.map((b) => [b.id, b.status])).toEqual([[id, 'busy'], ['free-1', 'free']])
    await carrier.updateEvent(id, { account: 'dana.lee@contoso.com', start: at(hour), end: at(1.5 * hour), invite: ['lee@example.com'], quiet: true })
    expect(owa.events.find((e) => e.id === id)).toMatchObject({ start: at(hour), end: at(1.5 * hour), attendees: ['pat@example.com', 'lee@example.com'] })
    await carrier.cancelEvent(id, { account: 'dana.lee@contoso.com' })
    expect(owa.events.some((e) => e.id === id)).toBe(false)
    // gone already: done, and nothing more is asked of Exchange
    await carrier.cancelEvent(id, {})
    expect(owa.changes.filter((c) => c.id === id)).toEqual([
      { action: 'UpdateItem', id, send: 'SendToNone' },
      { action: 'CancelCalendarItem', id, send: 'SendAndSaveCopy' }
    ])
    // every call signed by the page
    expect(owa.calls.filter((c) => ['UpdateItem', 'GetItem', 'CreateItem'].includes(c.action)).every((c) => c.signed)).toBe(true)
    owa.events.splice(owa.events.findIndex((e) => e.id === 'free-1'), 1)
  }, 30_000)

  it("makes a Teams meeting through the page: the gateway signed as service.svc is, then the event carrying it; a refused gateway makes it without", async () => {
    const hour = 3_600_000
    const at = (ms: number) => new Date(Math.floor(Date.now() / hour) * hour + 4 * 86_400_000 + ms).toISOString()
    const e = { account: 'dana.lee@contoso.com', subject: 'TempCode proof teams', start: at(0), end: at(hour / 2), body: 'Details & changes: <a link>', attendees: [] }
    const made = await carrier.createTeamsEvent(e)
    const meeting = owa.meetings.at(-1)!
    expect(meeting).toMatchObject({ mailboxId: 'dana.lee@contoso.com', signed: true })
    expect(made).toEqual({ id: expect.any(String), joinUrl: expect.stringMatching(/^https:\/\/teams\.microsoft\.com\/meet\/\d{16}\?p=StandIn$/) })
    expect(owa.events.find((x) => x.id === made.id)).toMatchObject({ subject: 'TempCode proof teams', joinUrl: meeting.joinUrl, invitations: false })
    expect(owa.calls.filter((c) => ['GetFolder', 'CreateCalendarEvent'].includes(c.action))).toEqual([
      { action: 'GetFolder', signed: true },
      { action: 'CreateCalendarEvent', signed: true }
    ])
    owa.teamsDown = true
    const plain = await carrier.createTeamsEvent(e)
    owa.teamsDown = false
    expect(plain).toEqual({ id: expect.any(String), refused: 'Outlook on the web: The online meeting could not be created.' })
    expect(owa.events.find((x) => x.id === plain.id)?.joinUrl).toBeUndefined()
    for (const id of [made.id, plain.id]) owa.events.splice(owa.events.findIndex((x) => x.id === id), 1)
  }, 30_000)

  it("carries a meet booking through the route and the page: a taken time writes nothing, a free one is made and checked live", async () => {
    const calls: [string, Record<string, unknown>][] = []
    const hour = 3_600_000
    const base = Math.floor(Date.now() / hour) * hour + 3 * 86_400_000
    const op = (id: string, start: number) => ({ _id: id, kind: 'create', account: 'dana.lee@contoso.com', payload: { title: 'TempCode proof booking', startsAt: start, endsAt: start + hour / 2, attendees: [{ address: 'pat@example.com' }], meet: { kind: 'booking', id: 'bk-proof', check: true, quiet: true, span: { start: start - hour / 4, end: start + 0.75 * hour } } } })
    let due = [op('m1', base), op('m2', base + 4 * hour)]
    const lifeos: LifeosClient = {
      query: async <T,>(fn: string) => (fn === 'calendarOps:localDue' ? [...due] : []) as T,
      mutation: async <T,>(fn: string, args: Record<string, unknown> = {}) => {
        calls.push([fn, args])
        // a claimed act is no longer due
        if (fn === 'calendarOps:localClaim') due = due.filter((o) => o._id !== args.id)
        return (fn === 'sources:register' ? 'src1' : fn.endsWith('localClaim') ? true : null) as T
      },
      action: async () => null as never
    }
    // his own meeting fills the first booking's buffered span
    owa.events.push({ id: 'mine-1', uid: 'UID-MINE', subject: 'Standup', start: new Date(base - hour / 2).toISOString(), end: new Date(base - hour / 8).toISOString(), location: '', organizer: 'dana.lee@contoso.com', attendees: [], response: 'Organizer', invitations: false })
    const db = new DatabaseSync(':memory:')
    ensureRouteTables(db)
    const route = new OutlookRoute({ db, lifeos: () => lifeos, carrier, host: 'env_box', log: () => {} })
    await route.beat()
    const before = owa.events.length
    await route.pump()
    const settled = calls.filter(([fn]) => fn === 'calendarOps:localConflicted' || fn === 'calendarOps:localDone')
    expect(settled.map(([fn, a]) => [fn, a.id, a.checked ?? null])).toEqual([
      ['calendarOps:localConflicted', 'm1', null],
      ['calendarOps:localDone', 'm2', 'live']
    ])
    expect(owa.events.length).toBe(before + 1)
    const made = owa.events.find((e) => e.id === settled[1]![1].providerEventId)
    expect(made).toMatchObject({ subject: 'TempCode proof booking', attendees: ['pat@example.com'], invitations: false })
    owa.events.splice(owa.events.findIndex((e) => e.id === 'mine-1'), 1)
  }, 30_000)

  it('never sends from a page that left Outlook: it opens Outlook again first', async () => {
    const { Cdp } = await import('../../../browser/box/cdp')
    const cdp = await Cdp.open(await browser.endpoint())
    const [tab] = [...RESERVED_TARGETS]
    const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId: tab, flatten: true })
    // the same stand-in under another origin: a page anywhere but Outlook's own
    await cdp.send('Page.navigate', { url: owa.url.replace('127.0.0.1', 'localhost') }, sessionId)
    await expect.poll(async () => {
      const { targetInfos } = await cdp.send<{ targetInfos: { targetId: string; url: string }[] }>('Target.getTargets', {}, undefined, 2000)
      return targetInfos.find((target) => target.targetId === tab)?.url
    }, { timeout: 5000 }).toBe(owa.url.replace('127.0.0.1', 'localhost'))
    cdp.close()
    const before = owa.calls.length
    await carrier.listMail({ folder: 'sent', limit: 1 })
    expect(owa.calls.slice(before).filter((c) => c.action === 'FindItem')).toEqual([{ action: 'FindItem', signed: true }])
  }, 30_000)

  it('goes where the old address sends it: Outlook on its new origin, every call to the origin it landed on', async () => {
    owa.moved = true
    const local = owa.url.replace('127.0.0.1', 'localhost')
    const moved = new OwaPage({ endpoint: () => browser.endpoint(), open: (url) => rig.stage.open(url, 'carrier'), url: owa.url, origins: [new URL(owa.url).origin, new URL(local).origin], waitMs: 10_000 })
    try {
      const before = owa.served.length
      expect(ews.accountOf(await moved.call(ews.userConfiguration().action, ews.userConfiguration().body))).toBe('dana.lee@contoso.com')
      const find = ews.findMail('inbox', 5)
      await moved.call(find.action, find.body)
      const mine = owa.served.slice(before)
      expect(mine.map((c) => c.action)).toContain('FindItem')
      expect(mine.every((c) => c.host.startsWith('localhost:'))).toBe(true)
    } finally {
      moved.close()
      owa.moved = false
    }
  }, 30_000)

  it("sends nothing to an origin that is not Outlook's own, wherever the address led", async () => {
    owa.moved = true
    // only the old address counts as Outlook here: the page lands somewhere else
    const elsewhere = new OwaPage({ endpoint: () => browser.endpoint(), open: (url) => rig.stage.open(url, 'carrier'), url: owa.url, origins: [new URL(owa.url).origin], waitMs: 1_500 })
    try {
      const before = owa.served.length
      const find = ews.findMail('inbox', 5)
      await expect(elsewhere.call(find.action, find.body)).rejects.toMatchObject({ code: 'not-running' })
      expect(owa.served.slice(before).filter((c) => c.action === 'FindItem')).toEqual([])
    } finally {
      elsewhere.close()
      owa.moved = false
    }
  }, 30_000)

  it('opens the page again when its session ends, and signs with the new token', async () => {
    owa.expire()
    const before = owa.calls.length
    await carrier.listMail({ folder: 'sent', limit: 1 })
    const after = owa.calls.slice(before)
    expect(after[0]).toEqual({ action: 'FindItem', signed: false })
    expect(after.at(-1)).toEqual({ action: 'FindItem', signed: true })
  }, 30_000)

  it('keeps Excel, Word and PowerPoint for the Mac', async () => {
    await expect(carrier.workbooks()).rejects.toMatchObject({ code: 'not-installed' })
    await expect(carrier.open('word')).rejects.toMatchObject({ code: 'not-installed' })
  })
})
