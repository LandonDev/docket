import { DatabaseSync } from 'node:sqlite'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocketServer, type WebSocket } from 'ws'
// first: the pillar's own index settles its import circle with the held acts
import './index'
import { convexTransport, type OwnerConnection } from '../lifeos/transport'
import { FakeOffice } from './fake'
import { ensureRouteTables, OutlookRoute, PUMP_MS, type LocalOp } from './route'

/**
 * What the Outlook route puts on the wire: the real Convex client, through the real transport, against a stand-in for
 * LifeOS's socket on this machine that speaks Convex's sync protocol and counts what it is sent.
 */
const ACTS = 'calendarOps:localDue'
const MAIL = 'outbox:localDue'
const ME = 'owner@purdue.example'
const HOUR_OF_TICKS = 3_600_000 / PUMP_MS

type Sent = { type: string; requestId: number; udfPath: string; args: [Record<string, unknown>]; newVersion: number; modifications: ({ type: 'Add'; queryId: number; udfPath: string; args: [Record<string, unknown>] } | { type: 'Remove'; queryId: number })[] }

class StandIn {
  readonly server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  /** the queries asked for or dropped, by name, one a message */
  asks: string[] = []
  mutations: { fn: string; args: Record<string, unknown> }[] = []
  ops: LocalOp[] = []
  mail: unknown[] = []
  refuseClaims = 0
  private socket: WebSocket | null = null
  private queries = new Map<number, { fn: string; args: Record<string, unknown> }>()
  private down = false
  private at = { querySet: 0, identity: 0, ts: 0n }

  constructor() {
    this.server.on('connection', (socket) => {
      if (this.down) return socket.terminate()
      this.socket = socket
      this.queries.clear()
      this.at = { querySet: 0, identity: 0, ts: this.at.ts }
      let started = 0n
      socket.on('message', (data) => {
        const m = JSON.parse(String(data)) as Sent
        if (m.type === 'Authenticate') return this.move({ identity: this.at.identity + 1 }, [])
        if (m.type === 'ModifyQuerySet') return this.modify(m)
        if (m.type === 'Mutation') this.mutate(m)
      })
      // a transition always starts where the last one ended; a new socket starts at nothing
      this.from = () => ({ querySet: this.at.querySet, identity: this.at.identity, ts: u64(started) })
      this.moved = () => void (started = this.at.ts)
    })
  }
  private from = () => ({ querySet: 0, identity: 0, ts: u64(0n) })
  private moved = () => {}

  url = () => `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  asked = (fn: string) => this.asks.filter((a) => a === fn).length
  did = (fn: string) => this.mutations.filter((m) => m.fn === fn).map((m) => m.args.id)

  /** What is queued changes: the live queries of it are told, as LifeOS tells them. */
  queue(ops: LocalOp[]): void {
    this.ops = ops
    const live = [...this.queries.keys()].filter((id) => this.queries.get(id)!.fn === ACTS)
    if (live.length && this.socket) this.move({}, live.map(this.answer))
  }
  /** The link drops, `change` happens in LifeOS while it is down, and a moment later the client can come back. */
  drop(change: () => void = () => {}): void {
    this.down = true
    this.socket?.terminate()
    this.socket = null
    change()
    setTimeout(() => void (this.down = false), 50)
  }
  close(): Promise<void> {
    for (const c of this.server.clients) c.terminate()
    return new Promise((done) => this.server.close(() => done()))
  }

  private say = (m: unknown) => this.socket?.send(JSON.stringify(m))
  private answer = (queryId: number) => {
    const { fn, args } = this.queries.get(queryId)!
    const mine = args.accounts as string[] | undefined
    return { type: 'QueryUpdated', queryId, value: fn === MAIL ? this.mail : this.ops.filter((o) => !mine || mine.includes(o.account)), logLines: [], journal: null }
  }
  private move(to: { querySet?: number; identity?: number }, modifications: unknown[]): void {
    const startVersion = this.from()
    this.at = { ...this.at, ...to, ts: this.at.ts + 1n }
    this.say({ type: 'Transition', startVersion, endVersion: { querySet: this.at.querySet, identity: this.at.identity, ts: u64(this.at.ts) }, modifications })
    this.moved()
  }
  private modify(m: Sent): void {
    const said = m.modifications.map((q) => {
      const fn = q.type === 'Add' ? q.udfPath : this.queries.get(q.queryId)!.fn
      this.asks.push(fn)
      if (q.type === 'Remove') return this.queries.delete(q.queryId), { type: 'QueryRemoved', queryId: q.queryId }
      this.queries.set(q.queryId, { fn, args: q.args[0] })
      return this.answer(q.queryId)
    })
    this.move({ querySet: m.newVersion }, said)
  }
  private mutate({ requestId, udfPath: fn, args: [args] }: Sent): void {
    this.mutations.push({ fn, args })
    if (fn === 'calendarOps:localClaim' && this.refuseClaims-- > 0) return void this.say({ type: 'MutationResponse', requestId, success: false, result: 'LifeOS is busy', logLines: [] })
    const result = fn === 'sources:register' ? 'src1' : fn === 'calendarOps:localClaim' ? this.ops.some((o) => o._id === args.id) : fn === 'outbox:localClaim' ? true : null
    this.say({ type: 'MutationResponse', requestId, success: true, result, ts: u64(this.at.ts + 1n), logLines: [] })
    if (fn === 'outbox:localClaim') this.mail = []
    // a claimed act is no longer queued: the live query says so with the claim
    if (fn === 'calendarOps:localClaim') this.queue(this.ops.filter((o) => o._id !== args.id))
    else this.move({}, [])
  }
}

const u64 = (n: bigint): string => {
  const b = Buffer.alloc(8)
  b.writeBigUInt64LE(n)
  return b.toString('base64')
}
const jwt = (): string => {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const iat = Math.floor(Date.now() / 1000)
  return `${part({ alg: 'none' })}.${part({ iat, exp: iat + 3600 })}.x`
}
const act = (id: string, account = ME, title = id): LocalOp => ({ _id: id, kind: 'create', account, payload: { title, startsAt: Date.UTC(2026, 11, 8, 15), endsAt: Date.UTC(2026, 11, 8, 16) } })

let lifeos: StandIn
let conn: OwnerConnection
let office: FakeOffice
let logged: string[]
let clock: number
let route: OutlookRoute
let stop: () => void

beforeEach(async () => {
  lifeos = new StandIn()
  await new Promise((up) => lifeos.server.once('listening', up))
  const token = jwt()
  conn = convexTransport(lifeos.url(), () => {}).connect(async () => token, () => {})
  office = new FakeOffice()
  office.addresses = [ME]
  logged = []
  clock = Date.UTC(2026, 11, 8, 12)
  const db = new DatabaseSync(':memory:')
  ensureRouteTables(db)
  route = new OutlookRoute({ db, lifeos: () => conn, carrier: office, host: 'env_box', log: (l) => logged.push(l), now: () => clock, watch: (fn, args, on) => conn.watch(fn, args, on, () => {}) })
  stop = route.start()
  // up: the accounts are known, the watch has its answer, and a whole pass has gone by
  await expect.poll(() => lifeos.mutations.some((m) => m.fn === 'calendarOps:localBusy')).toBe(true)
  await route.pump()
})
afterEach(async () => {
  stop()
  conn.close()
  await lifeos.close()
})

const titles = () => office.calendar.map((e) => e.subject)

describe('what the Outlook route sends LifeOS', () => {
  it('asks for waiting calendar acts from memory: an hour of ticks puts nothing on the wire for them', async () => {
    lifeos.asks = []
    for (let i = 0; i < HOUR_OF_TICKS; i++) {
      clock += PUMP_MS
      await route.pump()
    }
    // mail falls due as time passes, so each tick asks LifeOS afresh: one message to ask, one to let go
    await expect.poll(() => lifeos.asked(MAIL)).toBe(2 * HOUR_OF_TICKS)
    expect(lifeos.asked(ACTS)).toBe(0)
  })

  it('tries an act whose pass failed again at the next tick, though LifeOS said nothing new', async () => {
    lifeos.refuseClaims = 1
    lifeos.queue([act('Review')])
    await expect.poll(() => logged).toEqual([expect.stringContaining('office route: sending: ')])
    expect(titles()).toEqual([])
    lifeos.asks = []
    await route.pump()
    expect(titles()).toEqual(['Review'])
    expect(lifeos.did('calendarOps:localDone')).toEqual(['Review'])
    // a pass that carries an act asks for it over the wire: one message to ask, one to let go
    expect(lifeos.asked(ACTS)).toBe(2)
  })

  it("leaves another account's act alone, and takes it once this Outlook has the account", async () => {
    lifeos.queue([act('Theirs', 'other@example.com'), act('Mine')])
    await expect.poll(() => lifeos.did('calendarOps:localDone')).toEqual(['Mine'])
    await route.pump()
    expect(lifeos.did('calendarOps:localClaim')).toEqual(['Mine'])
    office.addresses = [ME, 'other@example.com']
    await route.beat()
    await route.pump()
    expect(titles()).toEqual(['Mine', 'Theirs'])
  })

  it('asks afresh after the link drops, and carries what was queued meanwhile', async () => {
    lifeos.asks = []
    lifeos.drop(() => (lifeos.ops = [act('Queued while away')]))
    await expect.poll(() => titles(), { timeout: 15_000 }).toEqual(['Queued while away'])
    // the watch once more, then the pass's own ask
    expect(lifeos.asked(ACTS)).toBe(3)
  })

  describe('while the link is down', () => {
    const edited = () => (lifeos.ops = [act('Lunch', ME, 'Lunch, new words')])
    const withdrawn = () => (lifeos.ops = [])

    /** `Lunch` waits, seen by the route and not carried: its first claim failed. */
    const waiting = async () => {
      lifeos.refuseClaims = 1
      lifeos.queue([act('Lunch')])
      await expect.poll(() => logged.length).toBe(1)
      clock += PUMP_MS
    }

    it('an act edited before a pass goes out with its new words', async () => {
      await waiting()
      lifeos.drop(edited)
      await route.pump()
      expect(titles()).toEqual(['Lunch, new words'])
    })

    it('an act withdrawn before a pass is not carried', async () => {
      await waiting()
      lifeos.drop(withdrawn)
      await route.pump()
      expect(titles()).toEqual([])
    })

    it('an act edited while the pass sends a mail goes out with its new words', async () => {
      await waiting()
      lifeos.mail = [{ row: { _id: 'm1', message: { kind: 'mail', to: [{ address: 'pat@example.com' }], cc: [], bcc: [], subject: 'Plan', html: '<p>Plan</p>', text: '' } }, address: ME }]
      const send = office.sendMail.bind(office)
      office.sendMail = async (m) => (lifeos.drop(edited), send(m))
      await route.pump()
      expect(office.sent).toHaveLength(1)
      expect(titles()).toEqual(['Lunch, new words'])
    })

    it.each([
      ['edited', edited, ['Standup', 'Lunch, new words']],
      ['withdrawn', withdrawn, ['Standup']]
    ])('an act %s while the pass carries the one before it: its old words never go', async (_, change, went) => {
      const create = office.createEvent.bind(office)
      office.createEvent = async (e) => {
        if (e.subject === 'Standup') lifeos.drop(change)
        return create(e)
      }
      lifeos.queue([act('Standup'), act('Lunch')])
      await expect.poll(() => lifeos.did('calendarOps:localDone'), { timeout: 10_000 }).toContain('Standup')
      await route.pump()
      await expect.poll(titles).toEqual(went)
    })
  })
})
