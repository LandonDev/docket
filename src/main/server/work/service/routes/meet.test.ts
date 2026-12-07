import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startFakeConvex, type FakeConvex } from '../fakeConvex'
import { servicePaths } from '../config'
import { startWorkService, type RunningService } from '../serve'
import type { ServiceConfig } from '../wire'
import { CALLS, detailsLink, LIFEOS, MEET_LIMITS, MEET_SLUG, NONCE_MAX_MS, NONCE_MIN_MS, nonceFor, nonceOk, REFUSAL_STATUS } from './meet'
import { TEST_ORIGINS } from './route'

/*
 * The public meeting pages' JSON calls on the real listener, against a LifeOS that answers what a test scripts:
 * each call is one `meetPublic:*` function, with the ids and secrets made here, the bounds, and no other road
 * into LifeOS.
 */

const ID = 'AbCdEfGh01234567'
const SLUG = 'intro-call'
const S = 's'.repeat(43)
const KEY = 'k'.repeat(43)

interface Rig {
  service: RunningService
  convex: FakeConvex
  origin: string
  /** every LifeOS call made, with its arguments */
  asked: { fn: string; kind: string; args: Record<string, unknown> }[]
  on(fn: keyof typeof LIFEOS, answer: unknown | ((args: Record<string, unknown>) => unknown)): void
  call(method: string, path: string, o?: { body?: unknown; bearer?: string; caller?: string; origin?: string | null; type?: string }): Promise<{ status: number; body: Record<string, unknown>; text: string; headers: Headers }>
  logs: string[]
}

const open: { dirs: string[]; services: RunningService[]; convex: FakeConvex[]; servers: Server[] } = { dirs: [], services: [], convex: [], servers: [] }
beforeEach(() => {
  for (const w of Object.values(MEET_LIMITS)) w.clear()
})
afterEach(async () => {
  await Promise.all(open.services.splice(0).map((s) => s.stop().catch(() => {})))
  await Promise.all(open.convex.splice(0).map((c) => c.close()))
  for (const s of open.servers.splice(0)) s.close()
  for (const d of open.dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

async function rig(): Promise<Rig> {
  const dir = mkdtempSync(join(tmpdir(), 'meet-routes-'))
  open.dirs.push(dir)
  const convex = await startFakeConvex()
  open.convex.push(convex)
  const hosted = join(dir, 'hosted')
  mkdirSync(join(hosted, 'meet'), { recursive: true })
  writeFileSync(join(hosted, 'meet', 'index.html'), '<!doctype html><title>__MEET_TITLE__</title><meta name="description" content="__MEET_DESC__">')
  mkdirSync(join(dir, 'data'), { recursive: true })
  const logs: string[] = []
  const config: ServiceConfig = {
    port: 0,
    socketPath: servicePaths(join(dir, 'data')).socketPath,
    secret: 's'.repeat(43),
    dataDir: join(dir, 'data', 'work-service'),
    hostedDir: hosted,
    host: 'env_box',
    lifeos: { here: true, url: convex.url },
    trusted: [],
    links: []
  }
  const service = await startWorkService(config, { jwt: async () => 'owner-jwt', log: (line) => logs.push(line) })
  open.services.push(service)
  const origin = `http://127.0.0.1:${service.port}`
  const asked: Rig['asked'] = []
  return {
    service,
    convex,
    origin,
    asked,
    logs,
    on(fn, answer) {
      convex.on(LIFEOS[fn], (args, kind) => {
        asked.push({ fn: LIFEOS[fn], kind, args })
        return typeof answer === 'function' ? (answer as (a: Record<string, unknown>) => unknown)(args) : answer
      })
    },
    async call(method, path, o = {}) {
      const posts = method !== 'GET'
      const res = await fetch(`${origin}${path}`, {
        method,
        headers: {
          ...(posts ? { 'Content-Type': o.type ?? 'application/json' } : {}),
          ...(posts && o.origin !== null ? { Origin: o.origin ?? origin } : {}),
          ...(o.bearer ? { Authorization: `Bearer ${o.bearer}` } : {}),
          ...(o.caller ? { 'CF-Connecting-IP': o.caller } : {})
        },
        ...(posts ? { body: typeof o.body === 'string' ? o.body : JSON.stringify(o.body ?? {}) } : {})
      })
      const text = await res.text()
      let body: Record<string, unknown> = {}
      try {
        body = JSON.parse(text) as Record<string, unknown>
      } catch {
        // not JSON: a file
      }
      return { status: res.status, body, text, headers: res.headers }
    }
  }
}

/** A nonce old enough to pass, as if the page had been open two seconds. */
const nonce = (what: string): string => nonceFor(what, Date.now() - 2000)
const gate = (what: string, more: Record<string, unknown> = {}) => ({ name: 'Proof Visitor', email: 'visitor@example.com', answers: { q1: 'Yes' }, nonce: nonce(what), ...more })

describe('the one road into LifeOS', () => {
  const source = readFileSync(join(__dirname, 'meet.ts'), 'utf8')

  it('names only meetPublic functions, each once, in one list', () => {
    // Every `module:function` string in the file, node's own modules aside.
    const named = [...source.matchAll(/['"`]([A-Za-z][A-Za-z0-9]*:[A-Za-z][A-Za-z0-9]*)['"`]/g)].map((m) => m[1]!).filter((n) => !n.startsWith('node:'))
    expect(named.length).toBeGreaterThan(15)
    for (const fn of named) expect(fn, fn).toMatch(/^meetPublic:[a-zA-Z]+$/)
    expect(new Set(named).size).toBe(named.length)
    expect(named.sort()).toEqual(Object.values(LIFEOS).sort())
  })

  it('reaches LifeOS through that list alone: one call site, and never a name from a request', () => {
    // `ctx.convex(` appears once, inside `lifeos`, which takes a key of the list.
    expect(source.match(/ctx\.convex\(/g)).toHaveLength(1)
    expect(source).toContain("ctx.convex(QUERIES.has(fn) ? 'query' : 'mutation', LIFEOS[fn], args)")
    expect(source).not.toMatch(/convexHttp|ConvexHttpClient|\/api\/(query|mutation|action)/)
  })

  it('every call is GET or POST under /m/, and every refusal code has a status', () => {
    for (const def of CALLS) expect(def.path.source, def.path.source).toMatch(/^\^\\\/m\\\//)
    expect(new Set(CALLS.map((c) => c.method))).toEqual(new Set(['GET', 'POST']))
    for (const code of ['gate', 'wrong-code', 'code-expired', 'code-locked', 'confirm', 'closed', 'paused', 'ended', 'taken', 'held', 'already', 'full', 'too-late', 'range', 'session', 'capped', 'rate', 'nonce', 'down', 'wait'])
      expect(REFUSAL_STATUS[code], code).toBeGreaterThanOrEqual(400)
  })
})

describe('a poll', () => {
  it('hands the front with a nonce, and one 404 for a draft, a deleted and an unknown id alike', async () => {
    const r = await rig()
    r.on('poll', (a) => (a.id === ID ? { kind: 'poll', state: 'open', title: 'Kickoff', owner: { name: 'Owner', face: false }, job: 'Proof job', zone: 'America/Chicago', gate: { email: 'required', domains: [], questions: [] }, confirm: false, keepDays: 30 } : null))
    const front = await r.call('GET', `/m/poll/${ID}`)
    expect(front.status).toBe(200)
    expect(front.body.title).toBe('Kickoff')
    expect(typeof front.body.nonce).toBe('string')
    expect(front.headers.get('set-cookie')).toBeNull()
    expect(front.headers.get('cache-control')).toBe('no-store')
    const gone = await r.call('GET', `/m/poll/${'z'.repeat(16)}`)
    expect(gone.status).toBe(404)
    expect(gone.body).toEqual({ ok: false, code: 'gone', message: 'There is nothing here.' })
    expect(r.asked.map((a) => [a.fn, a.kind, a.args])).toEqual([
      ['meetPublic:poll', 'query', { id: ID }],
      ['meetPublic:poll', 'query', { id: 'z'.repeat(16) }]
    ])
    // An id of another shape never reaches LifeOS.
    expect((await r.call('GET', '/m/poll/short')).status).toBe(404)
    expect(r.asked).toHaveLength(2)
  })

  it('enters with a token made here, the caller hashed, and the nonce and hidden field checked before LifeOS', async () => {
    const r = await rig()
    r.on('enter', { ok: true, confirm: 'sent', email: 'visitor@example.com' })
    const ok = await r.call('POST', `/m/poll/${ID}/enter`, { body: gate(`poll:${ID}`), caller: '203.0.113.9' })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ ok: true, confirm: 'sent', email: 'visitor@example.com' })
    expect(ok.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const sent = r.asked[0]!
    expect(sent.kind).toBe('mutation')
    expect(sent.args).toMatchObject({ kind: 'poll', id: ID, name: 'Proof Visitor', email: 'visitor@example.com', answers: { q1: 'Yes' }, token: ok.body.token })
    // The network address is never handed on: a hash of it, and not the page's nonce or hidden field.
    expect(sent.args.caller).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(JSON.stringify(sent.args)).not.toContain('203.0.113.9')
    expect(Object.keys(sent.args).sort()).toEqual(['answers', 'caller', 'email', 'id', 'kind', 'name', 'token'])

    // A second enter is a second token.
    const again = await r.call('POST', `/m/poll/${ID}/enter`, { body: gate(`poll:${ID}`) })
    expect(again.body.token).not.toBe(ok.body.token)

    const before = r.asked.length
    // No nonce, a nonce for another poll, one made a moment ago (a script that posts at once): each refused here.
    // (Each from an address of its own: ten enters in ten minutes is one caller's limit, tested below.)
    let n = 0
    const fresh = () => `192.0.2.${++n}`
    for (const bad of [undefined, nonce(`poll:${'z'.repeat(16)}`), nonce(`page:${ID}`), nonceFor(`poll:${ID}`), 'x.y', 12]) {
      const res = await r.call('POST', `/m/poll/${ID}/enter`, { body: { ...gate(`poll:${ID}`), nonce: bad }, caller: fresh() })
      expect(res.status, String(bad)).toBe(409)
      expect(res.body.code).toBe('nonce')
    }
    // A filled hidden field is told what a person is told, with a token that opens nothing.
    const bot = await r.call('POST', `/m/poll/${ID}/enter`, { body: gate(`poll:${ID}`, { website: 'https://spam.example' }), caller: fresh() })
    expect(bot.status).toBe(200)
    expect(bot.body).toMatchObject({ ok: true, confirm: 'none' })
    // A body of the wrong shape.
    for (const bad of [{ name: 5 }, { answers: [] }, { answers: { q: 5 } }, { link: 'short' }, { preview: 'x'.repeat(44) }, { name: 'x'.repeat(401) }])
      expect((await r.call('POST', `/m/poll/${ID}/enter`, { body: { ...gate(`poll:${ID}`), ...bad }, caller: fresh() })).status, JSON.stringify(bad).slice(0, 30)).toBe(400)
    expect(r.asked.length).toBe(before)
  })

  it("a page's first read carries his Preview's ticket to LifeOS, so a draft reads; without it nothing is added", async () => {
    const r = await rig()
    r.on('poll', (a) => (a.test === 'p'.repeat(43) ? { kind: 'poll', state: 'open', title: 'A draft' } : null))
    r.on('page', (a) => (a.test === 'p'.repeat(43) ? { kind: 'page', state: 'live', title: 'A draft page' } : null))
    expect((await r.call('GET', `/m/poll/${ID}`, { bearer: `t:${'p'.repeat(43)}` })).body.title).toBe('A draft')
    expect((await r.call('GET', `/m/page/${SLUG}`, { bearer: `t:${'p'.repeat(43)}` })).body.title).toBe('A draft page')
    expect((await r.call('GET', `/m/poll/${ID}`)).status).toBe(404)
    // A session's or a booking's secret is no ticket.
    expect((await r.call('GET', `/m/poll/${ID}`, { bearer: `s:${'p'.repeat(43)}` })).status).toBe(404)
    expect(r.asked.map((a) => a.args)).toEqual([{ id: ID, test: 'p'.repeat(43) }, { slug: SLUG, test: 'p'.repeat(43) }, { id: ID }, { id: ID }])
  })

  it("passes his Preview's token on as `test` and a personal link as `link`", async () => {
    const r = await rig()
    r.on('enter', { ok: true, confirm: 'sent', testCode: '123456' })
    const res = await r.call('POST', `/m/page/${SLUG}/enter`, { body: gate(`page:${SLUG}`, { preview: 'p'.repeat(43), link: 'i'.repeat(43) }) })
    expect(res.body.testCode).toBe('123456')
    expect(r.asked[0]!.args).toMatchObject({ kind: 'page', id: SLUG, test: 'p'.repeat(43), link: 'i'.repeat(43) })
  })

  it('a refusal keeps LifeOS\'s words and takes its code\'s status', async () => {
    const r = await rig()
    const cases: [Record<string, unknown>, number][] = [
      [{ ok: false, code: 'gate', field: 'email', message: 'Use an address ending in @example.edu.' }, 400],
      [{ ok: false, code: 'closed', message: 'This poll is closed.' }, 410],
      [{ ok: false, code: 'full', message: 'This poll has all the answers it can take.' }, 429],
      [{ ok: false, code: 'something-new', message: 'A code this build does not know.' }, 400]
    ]
    for (const [answer, status] of cases) {
      r.on('enter', answer)
      const res = await r.call('POST', `/m/poll/${ID}/enter`, { body: gate(`poll:${ID}`) })
      expect(res.status, String(answer.code)).toBe(status)
      expect(res.body).toEqual(answer)
    }
    r.on('enter', null)
    expect((await r.call('POST', `/m/poll/${ID}/enter`, { body: gate(`poll:${ID}`) })).status).toBe(404)
  })

  it('reads the grid and saves an answer with the session or the return key, and with neither not at all', async () => {
    const r = await rig()
    r.on('grid', { state: 'open', cells: [] })
    r.on('answer', (a) => ({ ok: true, savedAt: 5, ...(a.auth && (a.auth as { session?: string }).session ? { key: a.key } : {}) }))
    r.on('forget', { ok: true })
    expect((await r.call('GET', `/m/poll/${ID}/grid`, { bearer: `s:${S}` })).status).toBe(200)
    expect((await r.call('GET', `/m/poll/${ID}/grid`, { bearer: `r:${KEY}` })).status).toBe(200)
    expect(r.asked.map((a) => a.args)).toEqual([{ id: ID, auth: { session: S } }, { id: ID, auth: { key: KEY } }])
    for (const bearer of [undefined, `k:${KEY}`, `s:short`, S, `x:${S}`]) {
      const res = await r.call('GET', `/m/poll/${ID}/grid`, { ...(bearer ? { bearer } : {}) })
      expect(res.status, String(bearer)).toBe(401)
      expect(res.body.code).toBe('session')
    }
    const saved = await r.call('POST', `/m/poll/${ID}/answer`, { bearer: `s:${S}`, body: { cells: '0120' } })
    expect(saved.status).toBe(200)
    // The return key is made here each time; LifeOS decides whether it is kept and handed back.
    expect(saved.body.key).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(r.asked.at(-1)!.args).toMatchObject({ id: ID, auth: { session: S }, cells: '0120', key: saved.body.key })
    const back = await r.call('POST', `/m/poll/${ID}/answer`, { bearer: `r:${KEY}`, body: { cells: '1' } })
    expect(back.body.key).toBeUndefined()
    for (const cells of ['0123', 'x', 5, '0'.repeat(2001)]) expect((await r.call('POST', `/m/poll/${ID}/answer`, { bearer: `s:${S}`, body: { cells } })).status, String(cells).slice(0, 8)).toBe(400)
    expect((await r.call('POST', `/m/poll/${ID}/forget`, { bearer: `r:${KEY}` })).body).toEqual({ ok: true })
    expect((await r.call('POST', `/m/poll/${ID}/forget`, {})).status).toBe(401)
  })

  it('confirms a code of six digits, and asks for another through the caller\'s own window', async () => {
    const r = await rig()
    r.on('code', (a) => (a.code === '123456' ? { ok: true } : { ok: false, code: 'wrong-code', message: 'That is not the code.', left: 3 }))
    r.on('codeAgain', { ok: true, confirm: 'sent' })
    expect((await r.call('POST', '/m/code', { bearer: `s:${S}`, body: { code: '123456' } })).body).toEqual({ ok: true })
    const wrong = await r.call('POST', '/m/code', { bearer: `s:${S}`, body: { code: '654321' } })
    expect(wrong.status).toBe(400)
    expect(wrong.body.left).toBe(3)
    const before = r.asked.length
    for (const code of ['12345', '1234567', 'abcdef', 123456]) expect((await r.call('POST', '/m/code', { bearer: `s:${S}`, body: { code } })).status).toBe(400)
    expect(r.asked.length).toBe(before)
    const statuses: number[] = []
    for (let i = 0; i < 6; i++) statuses.push((await r.call('POST', '/m/code/again', { bearer: `s:${S}`, caller: '198.51.100.7' })).status)
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429])
    // Another caller is not held by the first one's window.
    expect((await r.call('POST', '/m/code/again', { bearer: `s:${S}`, caller: '198.51.100.8' })).status).toBe(200)
  })
})

describe('a booking page', () => {
  it('asks for slots in a range of 31 days at most, holds one and books it with an id and key made here', async () => {
    const r = await rig()
    const from = Date.UTC(2027, 0, 4)
    r.on('slots', { minutes: 30, slots: [from + 3_600_000] })
    r.on('hold', (a) => ({ ok: true, hold: a.hold, until: 9 }))
    r.on('release', { ok: true })
    r.on('book', (a) => ({ ok: true, id: a.id, key: a.key, state: 'booking' }))
    const slots = await r.call('GET', `/m/page/${SLUG}/slots?type=30&from=${from}&to=${from + 7 * 86_400_000}`, { bearer: `s:${S}` })
    expect(slots.body).toEqual({ minutes: 30, slots: [from + 3_600_000] })
    expect(r.asked[0]!.args).toEqual({ slug: SLUG, token: S, type: '30', from, to: from + 7 * 86_400_000 })
    for (const q of [`type=30&from=${from}&to=${from + 32 * 86_400_000}`, `type=30&from=${from}&to=${from}`, `type=30&from=x&to=1`, `from=${from}&to=${from + 1000}`, `type=a/b&from=${from}&to=${from + 1000}`])
      expect((await r.call('GET', `/m/page/${SLUG}/slots?${q}`, { bearer: `s:${S}` })).status, q).toBe(400)
    expect((await r.call('GET', `/m/page/${SLUG}/slots?type=30&from=${from}&to=${from + 1000}`)).status).toBe(401)

    const hold = await r.call('POST', `/m/page/${SLUG}/hold`, { bearer: `s:${S}`, body: { type: '30', start: from + 3_600_000 }, caller: '203.0.113.9' })
    expect(hold.body.hold).toMatch(/^[A-Za-z0-9_-]{16}$/)
    expect(r.asked.at(-1)!.args.caller).toMatch(/^[A-Za-z0-9_-]{32}$/)
    const idem = 'i'.repeat(20)
    const booked = await r.call('POST', `/m/page/${SLUG}/book`, { bearer: `s:${S}`, body: { hold: hold.body.hold, idem, answers: { topic: 'Proof' } } })
    expect(booked.status).toBe(200)
    expect(booked.body.id).toMatch(/^[A-Za-z0-9_-]{16}$/)
    expect(booked.body.key).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(r.asked.at(-1)!.args).toMatchObject({ slug: SLUG, token: S, hold: hold.body.hold, idem, answers: { topic: 'Proof' } })
    for (const body of [{ hold: 'x', idem }, { hold: hold.body.hold, idem: 'short' }, { hold: hold.body.hold, idem, answers: 'x' }])
      expect((await r.call('POST', `/m/page/${SLUG}/book`, { bearer: `s:${S}`, body })).status).toBe(400)
    expect((await r.call('POST', `/m/page/${SLUG}/release`, { bearer: `s:${S}`, body: { hold: hold.body.hold } })).body).toEqual({ ok: true })
  })

  it('a Book sent again is answered with the same key, though LifeOS answers a repeat with none', async () => {
    const r = await rig()
    const hold = 'h'.repeat(16)
    const idem = 'r'.repeat(24)
    r.on('book', (a) => ({ ok: true, id: a.id, key: a.key, state: 'booking' }))
    const first = await r.call('POST', `/m/page/${SLUG}/book`, { bearer: `s:${S}`, body: { hold, idem } })
    // The repeat: LifeOS knows the booking by its repeat key and holds only the key's hash.
    r.on('book', { ok: true, id: first.body.id, state: 'booking' })
    const again = await r.call('POST', `/m/page/${SLUG}/book`, { bearer: `s:${S}`, body: { hold, idem } })
    expect(again.body).toEqual({ ok: true, id: first.body.id, key: first.body.key, state: 'booking' })
    expect(first.body.key).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // Another session's Book, or another repeat key, has a key of its own.
    r.on('book', (a) => ({ ok: true, id: a.id, key: a.key, state: 'booking' }))
    const other = await r.call('POST', `/m/page/${SLUG}/book`, { bearer: `s:${'T'.repeat(43)}`, body: { hold, idem } })
    const next = await r.call('POST', `/m/page/${SLUG}/book`, { bearer: `s:${S}`, body: { hold, idem: 'q'.repeat(24) } })
    expect(new Set([first.body.key, other.body.key, next.body.key]).size).toBe(3)
  })

  it("a page's address is as long as LifeOS lets it be: 48 characters, no more", () => {
    expect(MEET_SLUG.test('a'.repeat(48))).toBe(true)
    expect(MEET_SLUG.test('a'.repeat(49))).toBe(false)
    expect(MEET_SLUG.test('intro-')).toBe(false)
    expect(CALLS.filter((c) => String(c.path).includes('/m\\/page')).every((c) => c.path.test(`/m/page/${'a'.repeat(48)}${String(c.path).includes('slots') ? '/slots' : String(c.path).includes('hold') ? '/hold' : String(c.path).includes('release') ? '/release' : String(c.path).includes('book') ? '/book' : String(c.path).includes('enter') ? '/enter' : ''}`))).toBe(true)
  })

  it("the booking's own page address goes to LifeOS only from the meeting host's https origin", () => {
    const at = (meet: string | null) => detailsLink({ origins: () => ({ ...TEST_ORIGINS, meet }) }, 'a'.repeat(16), 'k'.repeat(43))
    expect(at('https://meet.example.com')).toBe(`https://meet.example.com/d/${'a'.repeat(16)}#k=${'k'.repeat(43)}`)
    // No origin of its own (a proof on loopback), or one that is not https: none, and LifeOS names the path alone.
    expect(at(null)).toBeUndefined()
    expect(at('http://127.0.0.1:7695')).toBeUndefined()
  })

  it('a taken slot is 409 with the next open times, and six bookings in ten minutes is the caller\'s limit', async () => {
    const r = await rig()
    r.on('book', { ok: false, code: 'taken', message: 'That time was just taken.', next: [1, 2, 3] })
    const body = { hold: ID, idem: 'i'.repeat(20) }
    const statuses: number[] = []
    for (let i = 0; i < 7; i++) statuses.push((await r.call('POST', `/m/page/${SLUG}/book`, { bearer: `s:${S}`, body, caller: '198.51.100.7' })).status)
    expect(statuses).toEqual([409, 409, 409, 409, 409, 409, 429])
    r.on('book', { ok: false, code: 'taken', message: 'That time was just taken.', next: [1, 2, 3] })
    expect((await r.call('POST', `/m/page/${SLUG}/book`, { bearer: `s:${S}`, body, caller: '198.51.100.8' })).body.next).toEqual([1, 2, 3])
  })

  it("a booking's page, its cancel, its move and its .ics take that booking's own key alone", async () => {
    const r = await rig()
    r.on('booking', (a) => (a.key === KEY ? { state: 'booked', calendar: 'written' } : null))
    r.on('cancel', { ok: true })
    r.on('moveSlots', { minutes: 30, slots: [] })
    r.on('move', { ok: false, code: 'too-late', message: 'It can no longer be changed.', until: 4 })
    r.on('ics', { name: 'Intro "call".ics', text: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' })
    expect((await r.call('GET', `/m/booking/${ID}`, { bearer: `k:${KEY}` })).body).toEqual({ state: 'booked', calendar: 'written' })
    for (const bearer of [undefined, `s:${S}`, `r:${KEY}`]) expect((await r.call('GET', `/m/booking/${ID}`, { ...(bearer ? { bearer } : {}) })).status).toBe(401)
    expect((await r.call('POST', `/m/booking/${ID}/cancel`, { bearer: `k:${KEY}` })).body).toEqual({ ok: true })
    const from = Date.UTC(2027, 0, 4)
    expect((await r.call('GET', `/m/booking/${ID}/slots?from=${from}&to=${from + 86_400_000}`, { bearer: `k:${KEY}` })).status).toBe(200)
    const moved = await r.call('POST', `/m/booking/${ID}/move`, { bearer: `k:${KEY}`, body: { start: from } })
    expect(moved.status).toBe(403)
    expect(moved.body.until).toBe(4)
    const ics = await r.call('GET', `/m/booking/${ID}/ics`, { bearer: `k:${KEY}` })
    expect(ics.headers.get('content-type')).toBe('text/calendar; charset=utf-8')
    expect(ics.headers.get('content-disposition')).toBe('attachment; filename="Intro call.ics"')
    expect(ics.text).toContain('BEGIN:VCALENDAR')
  })

  it('a key that opens nothing is counted by caller, so an id cannot be tried against keys without end', async () => {
    const r = await rig()
    r.on('booking', null)
    const statuses: number[] = []
    for (let i = 0; i < 22; i++) statuses.push((await r.call('GET', `/m/booking/${ID}`, { bearer: `k:${'x'.repeat(43)}`, caller: '198.51.100.7' })).status)
    expect(statuses.slice(0, 20).every((s) => s === 404)).toBe(true)
    expect(statuses.slice(20)).toEqual([429, 429])
  })
})

describe('the bounds and the walls', () => {
  it('a state-changing call from another origin, or from none, never reaches LifeOS', async () => {
    const r = await rig()
    r.on('enter', { ok: true, confirm: 'none' })
    for (const origin of ['https://evil.example', 'null', null]) expect((await r.call('POST', `/m/poll/${ID}/enter`, { body: gate(`poll:${ID}`), origin })).status, String(origin)).toBe(403)
    expect((await r.call('POST', `/m/poll/${ID}/enter`, { body: JSON.stringify(gate(`poll:${ID}`)), type: 'text/plain' })).status).toBe(415)
    expect((await r.call('POST', `/m/poll/${ID}/enter`, { body: { ...gate(`poll:${ID}`), pad: 'x'.repeat(17 * 1024) } })).status).toBe(413)
    expect(r.asked).toEqual([])
  })

  it('ten enters in ten minutes and 120 calls a minute are one caller\'s limit', async () => {
    const r = await rig()
    r.on('enter', { ok: true, confirm: 'none' })
    r.on('poll', null)
    const enters: number[] = []
    for (let i = 0; i < 11; i++) enters.push((await r.call('POST', `/m/poll/${ID}/enter`, { body: gate(`poll:${ID}`), caller: '198.51.100.7' })).status)
    expect(enters).toEqual([...Array(10).fill(200), 429])
    const calls: number[] = []
    for (let i = 0; i < 121; i++) calls.push((await r.call('GET', `/m/poll/${ID}`, { caller: '2001:db8:1:2::1' })).status)
    expect(calls.slice(0, 120).every((s) => s === 404)).toBe(true)
    expect(calls[120]).toBe(429)
    // A whole /64 is one caller.
    expect((await r.call('GET', `/m/poll/${ID}`, { caller: '2001:db8:1:2:ffff::9' })).status).toBe(429)
    expect((await r.call('GET', `/m/poll/${ID}`, { caller: '2001:db8:1:3::1' })).status).toBe(404)
  })

  it('LifeOS not answering is said plainly, and the log names the function and nothing of the visitor', async () => {
    const r = await rig()
    r.on('enter', () => {
      throw new Error('visitor@example.com could not be stored')
    })
    const res = await r.call('POST', `/m/poll/${ID}/enter`, { body: gate(`poll:${ID}`) })
    expect(res.status).toBe(503)
    expect(res.body).toEqual({ ok: false, code: 'down', message: 'This page cannot be reached right now. Try again in a minute.' })
    expect(r.logs.join('\n')).toContain('meetPublic:enter failed')
    expect(r.logs.join('\n')).not.toContain('example.com')
    expect(r.logs.join('\n')).not.toContain(ID)
  })

  it('no route but the listed ones answers under /m/, and none answers another method', async () => {
    const r = await rig()
    for (const [method, path] of [
      ['GET', '/m'],
      ['GET', '/m/'],
      ['GET', `/m/poll/${ID}/enter`],
      ['POST', `/m/poll/${ID}`],
      ['GET', `/m/poll/${ID}/answers`],
      ['GET', '/m/polls'],
      ['POST', `/m/booking/${ID}`],
      ['GET', '/m/meet:list'],
      ['PUT', `/m/poll/${ID}/answer`],
      ['DELETE', `/m/booking/${ID}`]
    ] as const)
      expect((await r.call(method, path, { bearer: `s:${S}` })).status, `${method} ${path}`).toBe(404)
    expect(r.asked).toEqual([])
  })
})

describe('the page and his picture', () => {
  it("fills the title tags from LifeOS, escaped, and serves the same page when LifeOS has nothing", async () => {
    const r = await rig()
    r.on('titles', (a) => (a.id === ID ? { title: 'Kickoff <b>', owner: 'Owner "O"', job: 'Proof & job' } : null))
    const html = (await r.call('GET', `/p/${ID}`)).text
    expect(html).toContain('<title>Kickoff &lt;b&gt; · Owner &quot;O&quot;</title>')
    expect(html).toContain('content="Proof &amp; job"')
    const none = await r.call('GET', `/p/${'z'.repeat(16)}`)
    expect(none.status).toBe(200)
    expect(none.text).toContain('<title>Find a time</title>')
    expect(r.asked.map((a) => a.args)).toEqual([{ kind: 'poll', id: ID }, { kind: 'poll', id: 'z'.repeat(16) }])
    // Kept a minute: a link preview's second fetch asks LifeOS nothing.
    await r.call('GET', `/p/${ID}`)
    expect(r.asked).toHaveLength(2)
    r.on('titles', { title: 'Intro call', owner: 'Owner', job: 'Proof job' })
    expect((await r.call('GET', `/b/${SLUG}/30`)).text).toContain('<title>Intro call · Owner</title>')
    expect(r.asked.at(-1)!.args).toEqual({ kind: 'page', id: SLUG })
  })

  it('serves his picture as this origin\'s own file, an image under 2 MiB and nothing else', async () => {
    const r = await rig()
    const files: Record<string, { type: string; body: Buffer }> = {
      '/face.png': { type: 'image/png', body: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
      '/page.html': { type: 'text/html', body: Buffer.from('<script>1</script>') },
      '/huge.png': { type: 'image/png', body: Buffer.alloc(2 * 1024 * 1024 + 1) }
    }
    const store = createServer((req, res) => {
      const f = files[req.url ?? '']
      if (!f) return void res.writeHead(404).end()
      res.writeHead(200, { 'Content-Type': f.type })
      res.end(f.body)
    })
    open.servers.push(store)
    await new Promise<void>((resolve) => store.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(store.address() as AddressInfo).port}`
    let file = '/face.png'
    r.on('face', (a) => (a.id === ID || a.id === SLUG ? { url: `${base}${file}` } : null))
    const face = await r.call('GET', `/m/face/p/${ID}`)
    expect(face.status).toBe(200)
    expect(face.headers.get('content-type')).toBe('image/png')
    expect(face.headers.get('x-content-type-options')).toBe('nosniff')
    expect(r.asked[0]!.args).toEqual({ kind: 'poll', id: ID })
    expect((await r.call('GET', `/m/face/b/${SLUG}`)).status).toBe(200)
    expect(r.asked.at(-1)!.args).toEqual({ kind: 'page', id: SLUG })
    expect((await r.call('GET', `/m/face/d/${'z'.repeat(16)}`)).status).toBe(404)
    file = '/page.html'
    expect((await r.call('GET', `/m/face/p/${ID}`)).status).toBe(404)
    file = '/huge.png'
    expect((await r.call('GET', `/m/face/p/${ID}`)).status).toBe(404)
    file = '/missing'
    expect((await r.call('GET', `/m/face/p/${ID}`)).status).toBe(404)
    r.on('face', { url: 'file:///etc/passwd' })
    expect((await r.call('GET', `/m/face/p/${ID}`)).status).toBe(404)
    // An address of the wrong shape for its kind never reaches LifeOS.
    const before = r.asked.length
    expect((await r.call('GET', `/m/face/p/${SLUG}`)).status).toBe(404)
    expect((await r.call('GET', `/m/face/x/${ID}`)).status).toBe(404)
    expect(r.asked.length).toBe(before)
  })
})

describe('the nonce', () => {
  it('is for one poll or page, no younger than a person fills a form and no older than two hours', () => {
    const now = 1_800_000_000_000
    const n = nonceFor('poll:a', now)
    expect(nonceOk('poll:a', n, now + NONCE_MIN_MS)).toBe(true)
    expect(nonceOk('poll:a', n, now + NONCE_MIN_MS - 1)).toBe(false)
    expect(nonceOk('poll:a', n, now + NONCE_MAX_MS)).toBe(true)
    expect(nonceOk('poll:a', n, now + NONCE_MAX_MS + 1)).toBe(false)
    expect(nonceOk('poll:b', n, now + 5000)).toBe(false)
    expect(nonceOk('page:a', n, now + 5000)).toBe(false)
    // A nonce whose time was moved is another nonce.
    const [at, mac] = n.split('.')
    expect(nonceOk('poll:a', `${(parseInt(at!, 36) + 1).toString(36)}.${mac}`, now + 5000)).toBe(false)
    for (const bad of [undefined, null, 5, '', 'x', `${at}.`, `.${mac}`, 'x'.repeat(100)]) expect(nonceOk('poll:a', bad, now + 5000), String(bad)).toBe(false)
  })
})
