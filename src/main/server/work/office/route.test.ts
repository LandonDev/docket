import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
// first: the pillar's own index settles its import circle with the held acts
import './index'
import type { LifeosClient } from '../lifeos/ctx'
import { OfficeError, QUIET_REFUSED, type OfficeCarrier } from './carrier'
import { FakeOffice } from './fake'
import { BUSY_AHEAD_MS, BUSY_MS, busyBlocks, ensureRouteTables, LEAVE_MS, OutlookRoute, type LocalOp } from './route'

/**
 * LifeOS's Outlook route on this host, against a LifeOS in memory that
 * answers the functions M22 and M24 deployed: the presence row, the claim,
 * the journal, the ack, and the replay after a lost ack.
 */
type Call = { kind: 'query' | 'mutation'; fn: string; args: Record<string, unknown> }
let calls: Call[]
let due: unknown[]
let ops: unknown[]
let claims: boolean
let ackFails: number
let office: FakeOffice
let db: DatabaseSync

const lifeos: LifeosClient = {
  async query<T>(fn: string, args: Record<string, unknown> = {}) {
    calls.push({ kind: 'query', fn, args })
    return (fn === 'outbox:localDue' ? due.splice(0) : fn === 'calendarOps:localDue' ? [...ops] : []) as T
  },
  async mutation<T>(fn: string, args: Record<string, unknown> = {}) {
    calls.push({ kind: 'mutation', fn, args })
    if (fn === 'sources:register') return 'src1' as T
    // a claimed act is no longer due
    if (fn === 'calendarOps:localClaim' && claims) ops = ops.filter((o) => (o as LocalOp)._id !== args.id)
    if (fn.endsWith(':localClaim')) return claims as T
    if (fn === 'outbox:localSent' && ackFails-- > 0) throw new Error('lost the link')
    return null as T
  },
  action: async () => null as never
}

const route = () => new OutlookRoute({ db, lifeos: () => lifeos, carrier: office, host: 'env_mac', log: () => {}, now: () => 5_000 })
const mutations = () => calls.filter((c) => c.kind === 'mutation').map((c) => [c.fn, c.args] as const)
const mail = (id: string) => ({
  row: { _id: id, message: { kind: 'mail', to: [{ address: 'owner@example.com' }], cc: [], bcc: [], subject: 'Plan', html: '<p><b>Plan</b></p>', text: 'Plan' } },
  address: 'owner@purdue.example'
})

beforeEach(() => {
  calls = []
  due = []
  ops = []
  claims = true
  ackFails = 0
  office = new FakeOffice()
  office.addresses = ['Owner@Purdue.example']
  db = new DatabaseSync(':memory:')
  ensureRouteTables(db)
})

describe("LifeOS's Outlook route", () => {
  it('says why when Outlook cannot carry mail, and reports no account and claims nothing', async () => {
    office.problem = 'New Outlook does not answer scripts yet'
    const r = route()
    await r.beat()
    due = [mail('m1')]
    await r.pump()
    expect(r.state).toEqual({ accounts: [], beatAt: 5_000, error: 'New Outlook does not answer scripts yet' })
    expect(calls.filter((c) => c.fn !== 'outbox:localDue' && c.fn !== 'calendarOps:localDue')).toEqual([])
    expect(office.log.map((l) => l.verb)).not.toContain('accounts')
  })

  it('reports each Outlook address once, then only beats', async () => {
    const r = route()
    await r.beat()
    await r.beat()
    expect(mutations()).toEqual([
      ['sources:register', { kind: 'email', account: 'owner@purdue.example', channel: 'outlook-local:env_mac', label: 'Outlook on env_mac' }],
      ['sources:heartbeat', { id: 'src1', status: 'ok' }],
      ['sources:heartbeat', { id: 'src1', status: 'ok' }]
    ])
    expect(r.state).toEqual({ accounts: ['owner@purdue.example'], beatAt: 5_000, error: null })
  })

  it('claims a due mail, sends it formatted from its account, and acks it', async () => {
    const r = route()
    await r.beat()
    calls = []
    due = [mail('m1')]
    await r.pump()
    expect(calls[0]).toEqual({ kind: 'query', fn: 'outbox:localDue', args: { host: 'env_mac', now: 5_000 } })
    expect(office.sent).toEqual([{ account: 'owner@purdue.example', to: ['owner@example.com'], cc: [], bcc: [], subject: 'Plan', html: '<p><b>Plan</b></p>' }])
    expect(mutations()).toEqual([
      ['outbox:localClaim', { id: 'm1', host: 'env_mac', version: 0 }],
      ['outbox:localSent', { id: 'm1', host: 'env_mac', providerMessageId: 'sent-1' }]
    ])
    expect(db.prepare('SELECT * FROM work_office_journal').all()).toEqual([])
  })

  it('claims a due mail only as the row it read: the version and the edit time go with the claim', async () => {
    const r = route()
    await r.beat()
    calls = []
    due = [{ ...mail('m7'), row: { ...mail('m7').row, version: 4, editedAt: 99 } }] as never
    await r.pump()
    expect(mutations()[0]).toEqual(['outbox:localClaim', { id: 'm7', host: 'env_mac', version: 4, editedAt: 99 }])
  })

  it('sends nothing it could not claim', async () => {
    const r = route()
    await r.beat()
    claims = false
    due = [mail('m1')]
    await r.pump()
    expect(office.sent).toEqual([])
  })

  it('fails a mail Outlook refused, in words', async () => {
    const r = route()
    await r.beat()
    calls = []
    office.failNext = { verb: 'sendMail', error: new OfficeError('Microsoft Outlook is not open.', 'not-running') }
    due = [mail('m1')]
    await r.pump()
    expect(mutations()[1]).toEqual(['outbox:localFailed', { id: 'm1', host: 'env_mac', error: 'Outlook on env_mac: Microsoft Outlook is not open.' }])
  })

  it('keeps a sent mail in the journal when the ack is lost, and acks it on the next pass without sending again', async () => {
    const r = route()
    await r.beat()
    ackFails = 1
    due = [mail('m1')]
    await expect(r.pump()).rejects.toThrow('lost the link')
    expect(db.prepare('SELECT tbl, id, provider_id FROM work_office_journal').all()).toEqual([{ tbl: 'outbox', id: 'm1', provider_id: 'sent-1' }])
    calls = []
    await r.pump()
    expect(office.sent).toHaveLength(1)
    expect(mutations()[0]).toEqual(['outbox:localSent', { id: 'm1', host: 'env_mac', providerMessageId: 'sent-1' }])
    expect(db.prepare('SELECT * FROM work_office_journal').all()).toEqual([])
  })

  it('never hands Outlook a row it already journaled, even when LifeOS offers it again', async () => {
    const r = route()
    await r.beat()
    ackFails = 99
    due = [mail('m1')]
    await expect(r.pump()).rejects.toThrow('lost the link')
    due = [mail('m1')]
    await r.pump().catch(() => undefined)
    expect(office.sent).toHaveLength(1)
  })

  it('keeps a send that ended unclearly journaled, to be acked as sent, rather than failing it', async () => {
    const r = route()
    await r.beat()
    office.failNext = { verb: 'sendMail', error: new OfficeError('Microsoft Outlook answered: timed out') }
    due = [mail('m1')]
    await expect(r.pump()).rejects.toThrow('timed out')
    expect(mutations().some(([fn]) => fn === 'outbox:localFailed')).toBe(false)
    calls = []
    await r.pump()
    expect(mutations()[0]).toEqual(['outbox:localSent', { id: 'm1', host: 'env_mac' }])
  })

  it('carries an accepted invitation and a new meeting, and fails what Outlook here does not carry', async () => {
    office.calendar.push({ id: 'uid:abc', subject: 'Standup', start: '2026-11-20T15:00:00.000Z', end: '2026-11-20T15:15:00.000Z', location: '', organizer: 'dana@example.com', attendees: [], response: '' })
    const r = route()
    await r.beat()
    calls = []
    ops = [
      { _id: 'c1', kind: 'accept', account: 'owner@purdue.example', uid: 'abc', payload: { comment: 'See you' } },
      { _id: 'c2', kind: 'create', account: 'owner@purdue.example', payload: { title: 'Review', startsAt: Date.UTC(2026, 10, 21, 15), endsAt: Date.UTC(2026, 10, 21, 16), attendees: [{ address: 'dana@example.com' }] } },
      { _id: 'c3', kind: 'propose', account: 'owner@purdue.example', payload: {} }
    ]
    await r.pump()
    // the watch's own arguments to see that something waits, then the acts themselves, afresh before each
    const accounts = ['owner@purdue.example']
    expect(calls.filter((c) => c.fn === 'calendarOps:localDue').map((c) => c.args)).toEqual([{}, { accounts }, { accounts }, { accounts }])
    expect(office.answers).toEqual([{ id: 'uid:abc', answer: 'accept' }])
    expect(office.calendar.map((e) => e.subject)).toEqual(['Standup', 'Review'])
    expect(mutations().filter(([fn]) => !fn.endsWith('localClaim'))).toEqual([
      ['calendarOps:localDone', { id: 'c1', host: 'env_mac', providerEventId: 'uid:abc', response: 'accepted' }],
      ['calendarOps:localDone', { id: 'c2', host: 'env_mac', providerEventId: 'ev-2' }],
      ['calendarOps:localFailed', { id: 'c3', host: 'env_mac', error: 'Outlook on env_mac does not carry "propose" yet: do it in Outlook.', wait: 'unsupported' }]
    ])
  })

  it('keeps an invitation that ended unclear journaled and acks it done, and fails one Outlook refused', async () => {
    const r = route()
    await r.beat()
    const invite = (id: string) => ({ _id: id, kind: 'create', account: 'owner@purdue.example', payload: { title: 'Review', startsAt: Date.UTC(2026, 10, 21, 15), endsAt: Date.UTC(2026, 10, 21, 16), attendees: [{ address: 'dana@example.com' }] } })
    office.failNext = { verb: 'createEvent', error: new OfficeError('Outlook has not said whether it sent this') }
    ops = [invite('c4')]
    await expect(r.pump()).rejects.toThrow('has not said')
    expect(mutations().some(([fn]) => fn === 'calendarOps:localFailed')).toBe(false)
    calls = []
    await r.pump()
    expect(mutations()[0]).toEqual(['calendarOps:localDone', { id: 'c4', host: 'env_mac' }])

    calls = []
    office.failNext = { verb: 'createEvent', error: new OfficeError('Outlook does not know dana, so nothing was sent.', 'not-found') }
    ops = [invite('c5')]
    await r.pump()
    expect(mutations().filter(([fn]) => !fn.endsWith('localClaim'))).toEqual([
      ['calendarOps:localFailed', { id: 'c5', host: 'env_mac', error: 'Outlook on env_mac: Outlook does not know dana, so nothing was sent.' }]
    ])
  })

  it("adds the calendar acts' facts to a journal made before them, keeping its rows", async () => {
    const old = new DatabaseSync(':memory:')
    old.exec('CREATE TABLE work_office_journal (tbl TEXT NOT NULL, id TEXT NOT NULL, provider_id TEXT, at INTEGER NOT NULL, PRIMARY KEY (tbl, id))')
    old.prepare('INSERT INTO work_office_journal VALUES (?, ?, ?, ?)').run('calendarOps', 'c9', 'ev-9', 1)
    ensureRouteTables(old)
    ensureRouteTables(old)
    expect(old.prepare('SELECT tbl, id, provider_id, facts FROM work_office_journal').all()).toEqual([{ tbl: 'calendarOps', id: 'c9', provider_id: 'ev-9', facts: null }])
  })

  it('drops a journaled mail that another machine has claimed since, and says so once', async () => {
    db.prepare('INSERT INTO work_office_journal (tbl, id, provider_id, at) VALUES (?, ?, ?, ?)').run('outbox', 'gone1', null, 1)
    const logs: string[] = []
    const taken: LifeosClient = { ...lifeos, mutation: async <T,>(fn: string, args: Record<string, unknown> = {}) => (fn === 'outbox:localSent' ? Promise.reject(new Error('[CONVEX M(outbox:localSent)] Uncaught ConvexError: another machine took that mail')) : lifeos.mutation<T>(fn, args)) }
    const r = new OutlookRoute({ db, lifeos: () => taken, carrier: office, host: 'env_box', log: (l) => logs.push(l), now: () => 5_000 })
    await r.pump()
    await r.pump()
    expect(db.prepare('SELECT count(*) AS n FROM work_office_journal').get()).toEqual({ n: 0 })
    expect(logs.filter((l) => l.includes('gone1'))).toEqual([expect.stringContaining('dropped from the journal')])
  })
})

/**
 * Meet's acts on the local route (docs/agents/work-meet.md "Outlook"): the live check before a create or a move, a
 * conflict reported as `localConflicted` with nothing written, a move and a cancel by the id the create reported,
 * quiet, a Teams meeting made with its link or without it, the journal's replay of each, and a carrier that cannot
 * carry them.
 */
describe("LifeOS's Outlook route: meet's acts", () => {
  const at = (h: number, m = 0) => Date.UTC(2026, 11, 8, h, m)
  const iso = (h: number, m = 0) => new Date(at(h, m)).toISOString()
  const meet = (over: Record<string, unknown> = {}) => ({ kind: 'booking', id: 'bk1', check: true, span: { start: at(14, 45), end: at(15, 45) }, ...over })
  const create = (id: string, over: Partial<LocalOp['payload']> = {}): LocalOp => ({
    _id: id,
    kind: 'create',
    account: 'owner@purdue.example',
    payload: { title: 'Intro call, 30 min: pat@example.com', startsAt: at(15), endsAt: at(15, 30), attendees: [{ address: 'pat@example.com' }], meet: meet(), ...over }
  })
  const settled = () => mutations().filter(([fn]) => !fn.endsWith('localClaim') && !fn.startsWith('sources:'))
  const journal = () => db.prepare('SELECT tbl, id, provider_id, facts FROM work_office_journal').all()
  const ready = async (carrier: OfficeCarrier = office) => {
    const r = new OutlookRoute({ db, lifeos: () => lifeos, carrier, host: 'env_box', log: () => {}, now: () => at(12) })
    await r.beat()
    calls = []
    return r
  }

  it('books a free time: reads the buffered span, makes the meeting, and says it was checked live', async () => {
    // a free item over the span and a busy one that only touches it take nothing
    office.addBusy({ start: iso(15), end: iso(16), status: 'free' })
    office.addBusy({ start: iso(14), end: iso(14, 45) })
    const r = await ready()
    ops = [create('c1')]
    await r.pump()
    expect(office.log.filter((l) => l.verb === 'busyIn').map((l) => l.args)).toEqual([[iso(14, 45), iso(15, 45)]])
    expect(office.calendar.at(-1)).toMatchObject({ id: 'ev-3', subject: 'Intro call, 30 min: pat@example.com', start: iso(15), end: iso(15, 30), attendees: ['pat@example.com'] })
    expect(settled()).toEqual([['calendarOps:localDone', { id: 'c1', host: 'env_box', providerEventId: 'ev-3', checked: 'live' }]])
    expect(journal()).toEqual([])
  })

  it('writes nothing over time shown as taken and says localConflicted: busy, tentative, away, elsewhere, or not said', async () => {
    const r = await ready()
    for (const status of ['busy', 'tentative', 'oof', 'elsewhere', 'unknown'] as const) {
      const id = office.addBusy({ start: iso(15, 40), end: iso(16), status })
      calls = []
      ops = [create(`c-${status}`)]
      await r.pump()
      expect(settled()).toEqual([['calendarOps:localConflicted', { id: `c-${status}`, host: 'env_box' }]])
      office.calendar.splice(office.calendar.findIndex((e) => e.id === id), 1)
    }
    expect(office.log.filter((l) => l.verb === 'createEvent')).toEqual([])
    expect(journal()).toEqual([])
  })

  it("checks the act's own start and end when LifeOS gave no span, and checks nothing an act does not ask to", async () => {
    // inside the buffer LifeOS would add, outside the meeting itself
    office.addBusy({ start: iso(14, 45), end: iso(15) })
    const r = await ready()
    ops = [create('c2', { meet: meet({ span: undefined }) }), create('c3', { meet: meet({ check: false }) }), create('c4', { meet: undefined })]
    await r.pump()
    expect(office.log.filter((l) => l.verb === 'busyIn').map((l) => l.args)).toEqual([[iso(15), iso(15, 30)]])
    expect(settled().map(([fn, a]) => [fn, a.checked ?? null])).toEqual([
      ['calendarOps:localDone', 'live'],
      ['calendarOps:localDone', null],
      ['calendarOps:localDone', null]
    ])
  })

  it("moves a meeting by the id its create reported, passing by its own old time, and tells who it invites and uninvites", async () => {
    const own = await office.createEvent({ subject: 'Intro call', start: iso(15), end: iso(15, 30), attendees: ['pat@example.com', 'lee@example.com'] })
    const r = await ready()
    // the move overlaps the meeting's own old time, which takes nothing from it
    ops = [{ _id: 'u1', kind: 'update', account: 'owner@purdue.example', providerEventId: own, payload: { startsAt: at(15, 15), endsAt: at(15, 45), attendees: [{ address: 'sam@example.com' }], uninvite: ['lee@example.com'], meet: meet({ span: { start: at(15), end: at(16) }, ignore: own }) } }]
    await r.pump()
    expect(office.updates).toEqual([{ id: own, change: { account: 'owner@purdue.example', start: iso(15, 15), end: iso(15, 45), invite: ['sam@example.com'], uninvite: ['lee@example.com'] } }])
    expect(office.calendar.find((e) => e.id === own)).toMatchObject({ start: iso(15, 15), end: iso(15, 45), attendees: ['pat@example.com', 'sam@example.com'] })
    expect(settled()).toEqual([['calendarOps:localDone', { id: 'u1', host: 'env_box', providerEventId: own, checked: 'live' }]])

    // another meeting over the new time takes it: nothing moves
    office.addBusy({ start: iso(16), end: iso(17) })
    calls = []
    ops = [{ _id: 'u2', kind: 'update', account: 'owner@purdue.example', providerEventId: own, payload: { startsAt: at(16), endsAt: at(16, 30), meet: meet({ span: { start: at(16), end: at(16, 30) } }) } }]
    await r.pump()
    expect(settled()).toEqual([['calendarOps:localConflicted', { id: 'u2', host: 'env_box' }]])
    expect(office.updates).toHaveLength(1)
  })

  it('finds an invitation-less meeting by its UID when no id came, and fails one Outlook does not hold, in words', async () => {
    office.addBusy({ id: 'ev-uid', uid: 'UID-9', start: iso(10), end: iso(11), subject: 'Planning' })
    const r = await ready()
    ops = [
      { _id: 'u3', kind: 'update', account: 'owner@purdue.example', uid: 'uid:UID-9', payload: { title: 'Planning (moved)' } } as LocalOp,
      { _id: 'u4', kind: 'update', account: 'owner@purdue.example', payload: { title: 'Nothing to find it by' } },
      { _id: 'u5', kind: 'update', account: 'owner@purdue.example', providerEventId: 'ev-gone', payload: { title: 'Gone' } }
    ]
    await r.pump()
    expect(settled()).toEqual([
      ['calendarOps:localFailed', { id: 'u3', host: 'env_box', error: 'Outlook on env_box has no event for this meeting.' }],
      ['calendarOps:localFailed', { id: 'u4', host: 'env_box', error: 'The meeting has no Outlook id or calendar UID to find it by.' }],
      ['calendarOps:localFailed', { id: 'u5', host: 'env_box', error: 'Outlook on env_box: The meeting is no longer in Outlook, so nothing was changed.' }]
    ])
    calls = []
    ops = [{ _id: 'u6', kind: 'update', account: 'owner@purdue.example', uid: 'UID-9', payload: { title: 'Planning (moved)' } }]
    await r.pump()
    expect(settled()).toEqual([['calendarOps:localDone', { id: 'u6', host: 'env_box', providerEventId: 'ev-uid' }]])
    expect(office.calendar.find((e) => e.id === 'ev-uid')?.subject).toBe('Planning (moved)')
    expect(journal()).toEqual([])
  })

  it('cancels by the id its create reported, and takes a meeting already gone as cancelled', async () => {
    const own = await office.createEvent({ subject: 'Intro call', start: iso(15), end: iso(15, 30), attendees: ['pat@example.com'] })
    const r = await ready()
    ops = [
      { _id: 'x1', kind: 'cancel', account: 'owner@purdue.example', providerEventId: own, payload: { meet: meet({ check: false }) } },
      { _id: 'x2', kind: 'cancel', account: 'owner@purdue.example', providerEventId: own, payload: {} },
      { _id: 'x3', kind: 'cancel', account: 'owner@purdue.example', uid: 'NOT-THERE', payload: {} }
    ]
    await r.pump()
    expect(office.cancels).toEqual([
      { id: own, quiet: false, told: true },
      { id: own, quiet: false, told: false }
    ])
    expect(office.calendar.some((e) => e.id === own)).toBe(false)
    expect(settled()).toEqual([
      ['calendarOps:localDone', { id: 'x1', host: 'env_box', providerEventId: own }],
      ['calendarOps:localDone', { id: 'x2', host: 'env_box', providerEventId: own }],
      ['calendarOps:localDone', { id: 'x3', host: 'env_box' }]
    ])
  })

  it('mails no one for a quiet act: the create, the move and the cancel each go quiet', async () => {
    const r = await ready()
    ops = [create('q1', { meet: meet({ quiet: true }) })]
    await r.pump()
    const made = office.calendar.at(-1)!
    expect(made).toMatchObject({ quiet: true, attendees: ['pat@example.com'] })
    ops = [
      { _id: 'q2', kind: 'update', account: 'owner@purdue.example', providerEventId: made.id, payload: { startsAt: at(16), endsAt: at(16, 30), meet: meet({ check: false, quiet: true }) } },
      { _id: 'q3', kind: 'cancel', account: 'owner@purdue.example', providerEventId: made.id, payload: { meet: meet({ check: false, quiet: true }) } }
    ]
    await r.pump()
    expect(office.updates[0]!.change.quiet).toBe(true)
    expect(office.cancels).toEqual([{ id: made.id, quiet: true, told: false }])
  })

  it('makes a Teams meeting with the event and says its join link', async () => {
    const r = await ready()
    ops = [create('t1', { meet: meet({ video: 'teams' }) })]
    await r.pump()
    expect(office.log.filter((l) => l.verb === 'createEvent')).toEqual([])
    expect(office.log.find((l) => l.verb === 'createTeamsEvent')?.args[0]).toMatchObject({ account: 'owner@purdue.example', subject: 'Intro call, 30 min: pat@example.com', attendees: ['pat@example.com'] })
    const joinUrl = office.calendar.at(-1)!.joinUrl
    expect(joinUrl).toMatch(/^https:\/\/teams\.microsoft\.com\/meet\//)
    expect(settled()).toEqual([['calendarOps:localDone', { id: 't1', host: 'env_box', providerEventId: 'ev-1', checked: 'live', joinUrl }]])
    expect(journal()).toEqual([])
  })

  it("makes the meeting without its link when Teams' part is refused, and says so: a booking is never lost over a link", async () => {
    office.teamsRefuses = 'Outlook on the web: the gateway refused'
    const logged: string[] = []
    const r = new OutlookRoute({ db, lifeos: () => lifeos, carrier: office, host: 'env_box', log: (l) => logged.push(l), now: () => at(12) })
    await r.beat()
    calls = []
    ops = [create('t2', { meet: meet({ video: 'teams' }) })]
    await r.pump()
    expect(office.calendar.at(-1)).toMatchObject({ id: 'ev-1', subject: 'Intro call, 30 min: pat@example.com' })
    expect(settled()).toEqual([['calendarOps:localDone', { id: 't2', host: 'env_box', providerEventId: 'ev-1', checked: 'live', video: 'refused' }]])
    expect(logged).toEqual(['office route: t2: the meeting was made without its Teams link: Outlook on the web: the gateway refused'])
  })

  it('replays a create that ended unclear as done, with what its ack says, and never makes it twice', async () => {
    const r = await ready()
    office.failNext = { verb: 'createTeamsEvent', error: new OfficeError('Outlook has not said whether it sent this') }
    ops = [create('r1', { meet: meet({ video: 'teams' }) })]
    await expect(r.pump()).rejects.toThrow('has not said')
    expect(journal()).toEqual([{ tbl: 'calendarOps', id: 'r1', provider_id: null, facts: '{"checked":"live","video":"refused"}' }])
    expect(mutations().some(([fn]) => fn === 'calendarOps:localFailed')).toBe(false)
    calls = []
    await r.pump()
    expect(settled()).toEqual([['calendarOps:localDone', { id: 'r1', host: 'env_box', checked: 'live', video: 'refused' }]])
    expect(office.log.filter((l) => l.verb === 'createTeamsEvent')).toHaveLength(1)
    expect(journal()).toEqual([])
  })

  it('fails a move or a cancel that ended unclear, saying sending it again is safe; a second send changes nothing more', async () => {
    const own = await office.createEvent({ subject: 'Intro call', start: iso(10), end: iso(10, 30), attendees: ['pat@example.com'] })
    const r = await ready()
    const move: LocalOp = { _id: 'r2', kind: 'update', account: 'owner@purdue.example', providerEventId: own, payload: { startsAt: at(16), endsAt: at(16, 30) } }
    const cancel: LocalOp = { _id: 'r3', kind: 'cancel', account: 'owner@purdue.example', providerEventId: own, payload: {} }
    // Outlook did the move and the answer was lost on the way back
    office.failNext = { verb: 'cancelEvent', error: new OfficeError('Outlook has not said whether it sent this') }
    ops = [move, cancel]
    await r.pump()
    expect(settled()).toEqual([
      ['calendarOps:localDone', { id: 'r2', host: 'env_box', providerEventId: own }],
      ['calendarOps:localFailed', { id: 'r3', host: 'env_box', error: 'Outlook on env_box did not say whether it cancelled the meeting (Outlook has not said whether it sent this). Sending it again is safe.' }]
    ])
    expect(journal()).toEqual([])
    // his Retry: the same cancel again, and the meeting goes
    calls = []
    ops = [cancel]
    await r.pump()
    expect(settled()).toEqual([['calendarOps:localDone', { id: 'r3', host: 'env_box', providerEventId: own }]])
    expect(office.calendar.some((e) => e.id === own)).toBe(false)
  })

  it('replays a move or a cancel the host lost track of before Outlook answered as failed, safe to send again, and one it heard back from as done', async () => {
    const put = (id: string, provider: string, facts: string | null) => db.prepare('INSERT INTO work_office_journal (tbl, id, provider_id, at, facts) VALUES (?, ?, ?, ?, ?)').run('calendarOps', id, provider, 1, facts)
    put('p1', 'ev-1', '{"checked":"live","unsure":"update"}')
    put('p2', 'ev-1', '{"unsure":"cancel"}')
    put('p3', 'ev-1', '{"checked":"live"}')
    const r = await ready()
    await r.pump()
    expect(settled()).toEqual([
      ['calendarOps:localFailed', { id: 'p1', host: 'env_box', error: 'Outlook on env_box did not say whether it moved the meeting. Sending it again is safe.' }],
      ['calendarOps:localFailed', { id: 'p2', host: 'env_box', error: 'Outlook on env_box did not say whether it cancelled the meeting. Sending it again is safe.' }],
      ['calendarOps:localDone', { id: 'p3', host: 'env_box', providerEventId: 'ev-1', checked: 'live' }]
    ])
    expect(journal()).toEqual([])
    expect(office.log.filter((l) => l.verb === 'updateEvent' || l.verb === 'cancelEvent')).toEqual([])
  })

  it('journals a move before Outlook is asked, as unsure, and as done once Outlook answered', async () => {
    const own = await office.createEvent({ subject: 'Intro call', start: iso(10), end: iso(10, 30), attendees: ['pat@example.com'] })
    const r = await ready()
    const seen: unknown[] = []
    const lost: LifeosClient = { ...lifeos, mutation: async <T,>(fn: string, args: Record<string, unknown> = {}) => (fn === 'calendarOps:localDone' ? (seen.push(journal()), Promise.reject(new Error('lost the link'))) : lifeos.mutation<T>(fn, args)) }
    const again = new OutlookRoute({ db, lifeos: () => lost, carrier: office, host: 'env_box', log: () => {}, now: () => at(12) })
    Object.assign(again.state, r.state)
    const before = office.updateEvent.bind(office)
    office.updateEvent = async (id, change) => (seen.push(journal()), before(id, change))
    ops = [{ _id: 'm1', kind: 'update', account: 'owner@purdue.example', providerEventId: own, payload: { startsAt: at(16), endsAt: at(16, 30), meet: meet({ span: undefined }) } }]
    await expect(again.pump()).rejects.toThrow('lost the link')
    expect(seen).toEqual([
      [{ tbl: 'calendarOps', id: 'm1', provider_id: own, facts: '{"checked":"live","unsure":"update"}' }],
      [{ tbl: 'calendarOps', id: 'm1', provider_id: own, facts: '{"checked":"live"}' }]
    ])
    // the next pass, with the link back, acks it done from the journal and moves nothing again
    calls = []
    await r.pump()
    expect(settled()).toEqual([['calendarOps:localDone', { id: 'm1', host: 'env_box', providerEventId: own, checked: 'live' }]])
    expect(office.updates).toHaveLength(1)
  })

  it('never hands Outlook a move or a cancel it journaled, even when LifeOS offers it again before the ack', async () => {
    const r = await ready()
    db.prepare('INSERT INTO work_office_journal (tbl, id, provider_id, at) VALUES (?, ?, ?, ?)').run('calendarOps', 'j1', 'ev-1', 1)
    db.prepare('INSERT INTO work_office_journal (tbl, id, provider_id, at) VALUES (?, ?, ?, ?)').run('calendarOps', 'j2', 'ev-1', 1)
    const lost: LifeosClient = { ...lifeos, mutation: async <T,>(fn: string, args: Record<string, unknown> = {}) => (fn === 'calendarOps:localDone' ? Promise.reject(new Error('lost the link')) : lifeos.mutation<T>(fn, args)) }
    const again = new OutlookRoute({ db, lifeos: () => lost, carrier: office, host: 'env_box', log: () => {}, now: () => at(12) })
    Object.assign(again.state, r.state)
    ops = [
      { _id: 'j1', kind: 'update', account: 'owner@purdue.example', providerEventId: 'ev-1', payload: { startsAt: at(16), endsAt: at(16, 30) } },
      { _id: 'j2', kind: 'cancel', account: 'owner@purdue.example', providerEventId: 'ev-1', payload: {} }
    ]
    await again.pump()
    expect(office.log.filter((l) => l.verb === 'updateEvent' || l.verb === 'cancelEvent')).toEqual([])
    expect(mutations().filter(([fn]) => fn === 'calendarOps:localClaim')).toEqual([])
  })

  it('a move or a cancel carried twice is harmless: the same fields on the same item, and a meeting gone is done', async () => {
    const own = await office.createEvent({ subject: 'Intro call', start: iso(10), end: iso(10, 30), attendees: ['pat@example.com'] })
    const r = await ready()
    const move: LocalOp = { _id: 'h1', kind: 'update', account: 'owner@purdue.example', providerEventId: own, payload: { startsAt: at(16), endsAt: at(16, 30) } }
    ops = [move]
    await r.pump()
    const once = structuredClone(office.calendar)
    ops = [{ ...move, _id: 'h2' }]
    await r.pump()
    expect(office.calendar).toEqual(once)
    ops = [{ _id: 'h3', kind: 'cancel', account: 'owner@purdue.example', providerEventId: own, payload: {} }, { _id: 'h4', kind: 'cancel', account: 'owner@purdue.example', providerEventId: own, payload: {} }]
    await r.pump()
    expect(settled().map(([fn]) => fn)).toEqual(['calendarOps:localDone', 'calendarOps:localDone', 'calendarOps:localDone', 'calendarOps:localDone'])
  })

  it('leaves the act for LifeOS to show as pending while Outlook is down, fails it in words if it goes down mid-pass, and carries it once up', async () => {
    office.down()
    const r = new OutlookRoute({ db, lifeos: () => lifeos, carrier: office, host: 'env_box', log: () => {}, now: () => at(12) })
    await r.beat()
    ops = [create('d1')]
    await r.pump()
    // signed out: no account reported, nothing claimed, the act still queued in LifeOS
    expect(r.state.accounts).toEqual([])
    expect(calls.filter((c) => c.fn.startsWith('calendarOps:'))).toEqual([])

    office.up()
    await r.beat()
    // its sign-in ends between the beat and the pass: LifeOS keeps the booking pending, with no alert
    office.down()
    calls = []
    ops = [create('d2')]
    await r.pump()
    expect(settled()).toEqual([['calendarOps:localFailed', { id: 'd2', host: 'env_box', error: 'Outlook on env_box: Outlook on the web is not signed in.', wait: 'signin' }]])
    // a browser that cannot be reached is a plain failure
    office.down('Outlook on the web could not be opened on the box.', 'not-running')
    calls = []
    ops = [create('d3')]
    await r.pump()
    expect(settled()).toEqual([['calendarOps:localFailed', { id: 'd3', host: 'env_box', error: 'Outlook on env_box: Outlook on the web could not be opened on the box.' }]])
    expect(office.log.filter((l) => l.verb === 'createEvent')).toHaveLength(0)
    expect(journal()).toEqual([])

    office.up()
    calls = []
    ops = [create('d1')]
    await r.pump()
    expect(settled()).toEqual([['calendarOps:localDone', { id: 'd1', host: 'env_box', providerEventId: 'ev-1', checked: 'live' }]])
  })

  it("leaves what Outlook here cannot carry for a host whose can, then fails it in words LifeOS shows", async () => {
    // the Mac's and Windows' carriers: no move, no cancel, no calendar read for the check, no Teams meeting
    const lacking = new Proxy(office, { get: (t, k) => (k === 'updateEvent' || k === 'cancelEvent' || k === 'busyIn' || k === 'createTeamsEvent' ? undefined : Reflect.get(t, k, t)) }) as OfficeCarrier
    const r = await ready(lacking)
    const fresh = at(12) - LEAVE_MS + 1
    const old = at(12) - LEAVE_MS
    const update = (id: string, editedAt: number): LocalOp => ({ _id: id, kind: 'update', account: 'owner@purdue.example', providerEventId: 'ev-1', editedAt, payload: { startsAt: at(16), endsAt: at(16, 30) } })
    const cancel = (id: string, editedAt: number): LocalOp => ({ _id: id, kind: 'cancel', account: 'owner@purdue.example', providerEventId: 'ev-1', editedAt, payload: {} })
    const teams = (editedAt: number): LocalOp => ({ ...create('l5', { meet: meet({ check: false, video: 'teams' }) }), editedAt })
    ops = [update('l1', fresh), cancel('l2', fresh), { ...create('l3'), editedAt: fresh }, teams(fresh)]
    await r.pump()
    expect(mutations()).toEqual([])
    ops = [update('l1', old), cancel('l2', old), { ...create('l3'), editedAt: old }, create('l4', { meet: meet({ check: false }) }), teams(old)]
    await r.pump()
    expect(settled()).toEqual([
      ['calendarOps:localFailed', { id: 'l1', host: 'env_box', error: 'Outlook on this computer cannot move a meeting yet: move it in Outlook.', wait: 'unsupported' }],
      ['calendarOps:localFailed', { id: 'l2', host: 'env_box', error: 'Outlook on this computer cannot cancel a meeting yet: cancel it in Outlook.', wait: 'unsupported' }],
      ['calendarOps:localFailed', { id: 'l3', host: 'env_box', error: 'Outlook on this computer cannot check the calendar before it books yet.', wait: 'unsupported' }],
      ['calendarOps:localDone', { id: 'l4', host: 'env_box', providerEventId: 'ev-1' }],
      ['calendarOps:localFailed', { id: 'l5', host: 'env_box', error: 'Outlook on this computer cannot make a Teams meeting yet.', wait: 'unsupported' }]
    ])
    expect(office.log.filter((l) => l.verb === 'createTeamsEvent')).toEqual([])
  })

  it("says a quiet meeting the Mac's or Windows' Outlook will not make is unsupported for now, and a plain refusal stays plain", async () => {
    // as their carriers answer a quiet meeting with people (mac.ts, com/carrier.ts)
    const desk = new Proxy(office, { get: (t, k) => (k === 'createEvent' ? async () => Promise.reject(QUIET_REFUSED()) : Reflect.get(t, k, t)) }) as OfficeCarrier
    const r = await ready(desk)
    ops = [create('n1', { meet: meet({ check: false, quiet: true }) })]
    await r.pump()
    expect(settled()).toEqual([
      ['calendarOps:localFailed', { id: 'n1', host: 'env_box', error: 'Outlook on env_box: Outlook on this computer cannot make a meeting without sending its invitations yet, so nothing was made.', wait: 'unsupported' }]
    ])
    office.failNext = { verb: 'createEvent', error: new OfficeError('Outlook does not know pat, so nothing was sent.', 'not-found') }
    const plain = await ready()
    ops = [create('n2', { meet: meet({ check: false }) })]
    await plain.pump()
    expect(settled()).toEqual([
      ['calendarOps:localFailed', { id: 'n2', host: 'env_box', error: 'Outlook on env_box: Outlook does not know pat, so nothing was sent.' }]
    ])
  })
})

/**
 * The wake: with LifeOS's live query, what comes due is taken at once, not at the next 20 s tick. A Purdue page's
 * confirm code rides the outbox's local route, and its visitor's page waits 20 s on the row's status.
 */
describe("LifeOS's Outlook route: woken by LifeOS", () => {
  it('watches what is due, with no clock of its own, and a change wakes a pass that sends and marks the mail sent at once', async () => {
    const watched: { fn: string; args: Record<string, unknown>; on: (v: unknown) => void; off: boolean }[] = []
    const watch = <T,>(fn: string, args: Record<string, unknown>, on: (v: T) => void) => {
      const w = { fn, args, on: on as (v: unknown) => void, off: false }
      watched.push(w)
      return () => void (w.off = true)
    }
    const r = new OutlookRoute({ db, lifeos: () => lifeos, carrier: office, host: 'env_box', log: () => {}, now: () => 5_000, watch })
    const stop = r.start()
    await expect.poll(() => r.state.accounts).toEqual(['owner@purdue.example'])
    expect(watched.map((w) => [w.fn, w.args])).toEqual([
      ['outbox:localDue', { host: 'env_box' }],
      ['calendarOps:localDue', {}]
    ])
    calls = []
    due = [mail('code1')]
    watched[0]!.on([{}])
    await expect.poll(() => mutations().map(([fn]) => fn)).toEqual(['outbox:localClaim', 'outbox:localSent'])
    expect(office.sent.map((m) => m.subject)).toEqual(['Plan'])
    stop()
    expect(watched.every((w) => w.off)).toBe(true)
  })

  it('takes what came due while a pass ran in one more pass right after it', async () => {
    let r: OutlookRoute
    let reads = 0
    // the code mail is queued, and LifeOS wakes the route, just after this pass read what was due
    const late: LifeosClient = {
      ...lifeos,
      async query<T>(fn: string, args: Record<string, unknown> = {}) {
        const got = await lifeos.query<T>(fn, args)
        if (fn === 'outbox:localDue' && reads++ === 0) {
          due = [mail('code2')]
          void r.pump()
        }
        return got
      }
    }
    r = new OutlookRoute({ db, lifeos: () => late, carrier: office, host: 'env_box', log: () => {}, now: () => 5_000 })
    await r.beat()
    due = [mail('m1')]
    await r.pump()
    expect(reads).toBe(2)
    expect(mutations().filter(([fn]) => fn === 'outbox:localSent').map(([, a]) => a.id)).toEqual(['m1', 'code2'])
  })

  it("reports his Outlook calendar to LifeOS as busy time, times alone, every 15 minutes, and only from an Outlook that reads it", async () => {
    // The first real booking (Dec 7): an invitation he had not answered, 11:00 to 12:00 Central, shown Tentative, that LifeOS's
    // agenda never held, so the page offered noon and the live check took it back. LifeOS now counts what the box reads.
    const at = (h: number, m = 0) => Date.UTC(2026, 11, 8, h, m)
    office.addBusy({ start: '2026-12-08T17:00:00Z', end: '2026-12-08T18:00:00Z', status: 'tentative' })
    office.addBusy({ start: '2026-12-08T06:00:00Z', end: '2026-12-09T06:00:00Z', status: 'free', allDay: true })
    let clock = at(12)
    const logged: string[] = []
    const r = new OutlookRoute({ db, lifeos: () => lifeos, carrier: office, host: 'env_box', log: (l) => logged.push(l), now: () => clock })
    await r.beat()
    await r.reportBusy()
    const reports = () => mutations().filter(([fn]) => fn === 'calendarOps:localBusy')
    expect(office.log.filter((l) => l.verb === 'busyIn').map((l) => l.args)).toEqual([['2026-12-07T00:00:00.000Z', '2027-02-09T00:00:00.000Z', { brief: true }]])
    expect(reports()).toHaveLength(1)
    const [, sent] = reports()[0]!
    expect(Object.keys(sent).sort()).toEqual(['account', 'blocks', 'from', 'host', 'to'])
    expect(sent).toMatchObject({ host: 'env_box', account: 'owner@purdue.example', from: Date.UTC(2026, 11, 7), to: Date.UTC(2027, 1, 9) })
    expect(sent.blocks).toEqual([
      { start: Date.UTC(2026, 11, 8, 17), end: Date.UTC(2026, 11, 8, 18), busy: 'tentative', allDay: false, id: expect.any(String) },
      { start: Date.UTC(2026, 11, 8, 6), end: Date.UTC(2026, 11, 9, 6), busy: 'free', allDay: true, id: expect.any(String) }
    ])
    // not again within 15 minutes; again after
    clock += BUSY_MS - 1
    await r.reportBusy()
    expect(reports()).toHaveLength(1)
    clock += 1
    await r.reportBusy()
    expect(reports()).toHaveLength(2)
    // a read that fails is said and tried at the next turn; the beat itself goes on
    clock += BUSY_MS
    office.failNext = { verb: 'busyIn', error: new OfficeError('Outlook on the web is not signed in on the box.', 'needs-consent') }
    await r.reportBusy()
    expect(logged.at(-1)).toMatch(/reporting Outlook's busy time: Outlook on the web is not signed in/)
    expect(r.state.error).toBeNull()
    // the Mac's and Windows' Outlook cannot read the calendar: nothing is reported
    calls = []
    const lacking = new Proxy(office, { get: (t, k) => (k === 'busyIn' ? undefined : Reflect.get(t, k, t)) }) as OfficeCarrier
    const mac = new OutlookRoute({ db, lifeos: () => lifeos, carrier: lacking, host: 'env_mac', log: () => {}, now: () => clock })
    await mac.beat()
    await mac.reportBusy()
    expect(reports()).toEqual([])
  })

  it('reports whole UTC days: the same span all day, moved on by one at the new day, always from a day back to 62 days on', async () => {
    let clock = 0
    const span = async (iso: string) => {
      clock = Date.parse(iso)
      calls = []
      const r = new OutlookRoute({ db, lifeos: () => lifeos, carrier: office, host: 'env_box', log: () => {}, now: () => clock })
      await r.beat()
      await r.reportBusy()
      const { from, to } = mutations().find(([fn]) => fn === 'calendarOps:localBusy')![1] as { from: number; to: number }
      expect(from).toBeLessThanOrEqual(clock - 86_400_000)
      expect(to).toBeGreaterThanOrEqual(clock + BUSY_AHEAD_MS)
      return [from, to]
    }
    const day = await span('2026-12-08T00:00:00.000Z')
    expect(await span('2026-12-08T12:00:00Z')).toEqual(day)
    expect(await span('2026-12-08T12:15:00Z')).toEqual(day)
    expect(await span('2026-12-08T23:59:59.999Z')).toEqual(day)
    expect(await span('2026-12-09T00:00:00.000Z')).toEqual(day.map((at) => at + 86_400_000))
  })

  it('reads working elsewhere and an unsaid status as busy, as the live check does, and drops times it cannot read', () => {
    const item = (status: string, start = '2026-12-08T17:00:00Z', end = '2026-12-08T18:00:00Z') => ({ id: status, uid: '', start, end, status }) as never
    expect(busyBlocks([item('elsewhere'), item('unknown'), item('oof'), item('busy', 'later', 'x'), item('busy', '2026-12-08T18:00:00Z', '2026-12-08T18:00:00Z')]).map((b) => [b.id, b.busy])).toEqual([
      ['elsewhere', 'busy'],
      ['unknown', 'busy'],
      ['oof', 'oof']
    ])
  })
})
