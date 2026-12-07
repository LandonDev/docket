import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { HOSTED_CSP } from './hosted'
import { publicCall, sendPublic, Window, type PublicAnswer, type PublicAsk } from './public'
import { BASE_HEADERS, sendText, type PublicRoute, type RouteCtx } from './route'

/**
 * The public meeting pages (docs/agents/work-meet.md "The public routes"), on their own origin and nowhere else
 * (routes/index.ts `routeFor`):
 *
 *   GET /p/<id>              a poll's page
 *   GET /b/<slug>[/<type>]   a booking page, or one of its lengths
 *   GET /d/<id>              a booking's details
 *   …   /m/*                 the pages' JSON calls (`CALLS` below)
 *
 * The three pages are one file, out/hosted/meet/index.html, which reads its own address; its title tags are
 * filled per request and nothing of a poll, a page or a booking is ever in the HTML.
 *
 * Nothing is kept here but rate counters in memory. Every call is one LifeOS function, `meetPublic:*`, asked as
 * the owner (the JWT main hands the service): LifeOS checks the one record a public id or secret names and
 * answers its public projection. This file may call the functions `LIFEOS` lists and no other (a test walks it).
 * Ids and secrets are made here, with a real random source, and handed to LifeOS, which mints none.
 */

/** A poll's or a booking's public id: 12 random bytes, base64url. */
export const MEET_ID = /^[A-Za-z0-9_-]{16}$/
/** A booking page's address, his to choose: lower-case letters, digits and dashes. */
export const MEET_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/
/** One length of a booking page. */
export const MEET_TYPE = /^[A-Za-z0-9_-]{1,40}$/
/** A secret: 32 random bytes, base64url. */
const SECRET = /^[A-Za-z0-9_-]{43}$/

export type MeetPage = { kind: 'poll'; id: string } | { kind: 'page'; slug: string; type?: string } | { kind: 'booking'; id: string }

/** Which page an address names, or null: an address of no shape we made serves nothing. */
export function meetPageOf(pathname: string): MeetPage | null {
  const parts = pathname.split('/')
  if (parts.length < 3 || parts.length > 4 || parts[0] !== '') return null
  const [, at, first, second] = parts as [string, string, string, string | undefined]
  if (at === 'p') return second === undefined && MEET_ID.test(first) ? { kind: 'poll', id: first } : null
  if (at === 'd') return second === undefined && MEET_ID.test(first) ? { kind: 'booking', id: first } : null
  if (at !== 'b' || !MEET_SLUG.test(first)) return null
  if (second === undefined) return { kind: 'page', slug: first }
  return MEET_TYPE.test(second) ? { kind: 'page', slug: first, type: second } : null
}

// ── LifeOS ─────────────────────────────────────────────────────────────

/** Every LifeOS function this file may call. A visitor's request reaches these and nothing else of LifeOS. */
export const LIFEOS = {
  poll: 'meetPublic:poll',
  page: 'meetPublic:page',
  titles: 'meetPublic:titles',
  face: 'meetPublic:face',
  enter: 'meetPublic:enter',
  code: 'meetPublic:code',
  codeAgain: 'meetPublic:codeAgain',
  codeState: 'meetPublic:codeState',
  codeSkip: 'meetPublic:codeSkip',
  grid: 'meetPublic:grid',
  answer: 'meetPublic:answer',
  forget: 'meetPublic:forget',
  slots: 'meetPublic:slots',
  hold: 'meetPublic:hold',
  release: 'meetPublic:release',
  book: 'meetPublic:book',
  booking: 'meetPublic:booking',
  cancel: 'meetPublic:cancel',
  moveSlots: 'meetPublic:moveSlots',
  move: 'meetPublic:move',
  ics: 'meetPublic:ics'
} as const

const QUERIES = new Set<keyof typeof LIFEOS>(['poll', 'page', 'titles', 'face', 'codeState', 'grid', 'slots', 'booking', 'moveSlots', 'ics'])

/** One function of the list, as the owner. A query or a mutation by what it is; never a name from a request. */
const lifeos = (ctx: RouteCtx, fn: keyof typeof LIFEOS, args: Record<string, unknown>): Promise<unknown> => ctx.convex(QUERIES.has(fn) ? 'query' : 'mutation', LIFEOS[fn], args)

/**
 * A booking's own page as its visitor opens it, key and all: LifeOS writes it into the meeting's description, the
 * reminder mail and the .ics, and keeps no plain key itself. Only the meeting host's https origin gives one: an
 * instance with no such origin (a proof on loopback) sends none, and LifeOS then names the path alone.
 */
export function detailsLink(ctx: Pick<RouteCtx, 'origins'>, id: string, key: string): string | undefined {
  const origin = ctx.origins().meet
  return origin?.startsWith('https://') ? `${origin}/d/${id}#k=${key}` : undefined
}

// ── what a refusal is ──────────────────────────────────────────────────

/** A refusal's status by its code (docs/agents/work-meet.md "Refusals"). One LifeOS does not know reads as 400. */
export const REFUSAL_STATUS: Record<string, number> = {
  gate: 400,
  'wrong-code': 400,
  range: 400,
  session: 401,
  confirm: 403,
  'too-late': 403,
  taken: 409,
  /** the calendar is writing the meeting this very moment: the page asks again shortly */
  wait: 409,
  already: 409,
  nonce: 409,
  closed: 410,
  paused: 410,
  ended: 410,
  'code-expired': 410,
  'code-locked': 429,
  held: 429,
  full: 429,
  capped: 429,
  rate: 429,
  down: 503
}

const refusal = (code: string, message: string, more: Record<string, unknown> = {}): PublicAnswer => ({ status: REFUSAL_STATUS[code] ?? 400, body: { ok: false, code, message, ...more } })
const GONE: PublicAnswer = { status: 404, body: { ok: false, code: 'gone', message: 'There is nothing here.' } }
const BAD = refusal('range', 'That is not something this page sends.')
const NO_SESSION = refusal('session', 'This page has been open too long. Reload it.')

/** LifeOS's answer as the page's: null is "nothing here", a refusal takes its code's status, anything else is 200. */
function answerOf(value: unknown): PublicAnswer {
  if (value === null || value === undefined) return GONE
  if (typeof value === 'object' && (value as { ok?: unknown }).ok === false) {
    const { code } = value as { code?: unknown }
    return { status: REFUSAL_STATUS[typeof code === 'string' ? code : ''] ?? 400, body: value }
  }
  return { status: 200, body: value }
}

// ── bounds ─────────────────────────────────────────────────────────────

/**
 * In memory, so they start again with the service: the bounds that must outlast a restart are LifeOS's own
 * (answers a poll, holds a session and a caller, unconfirmed sessions an address, code mails a page and an
 * owner a day). By caller: 120 calls a minute; in ten minutes 10 enters, 5 code sends and 6 bookings.
 */
export const MEET_LIMITS = {
  calls: new Window(120, 60_000),
  enters: new Window(10, 10 * 60_000),
  codes: new Window(5, 10 * 60_000),
  books: new Window(6, 10 * 60_000),
  /** wrong secrets by caller: a booking's key or a return key that opens nothing */
  misses: new Window(20, 10 * 60_000)
}
const SLOW = refusal('rate', 'Too many tries from here. Try again in a few minutes.')

/** The caller as LifeOS keeps it: a hash, so no network address is stored. Steady across restarts of the service. */
const callerHash = (ctx: RouteCtx, caller: string): string => createHash('sha256').update(`meet:${ctx.config().host}:${caller}`).digest('base64url').slice(0, 32)

// ── the nonce ──────────────────────────────────────────────────────────

/**
 * A page's first read hands it a nonce, and the gate's POST must carry it: made here, for that poll or page, no
 * younger than a person can fill a form and no older than two hours. With the hidden field it stops a script that
 * posts without ever loading the page. The key lives as long as this process; a nonce from before a restart is
 * refused with `nonce`, and the page reads again and sends once more.
 */
const NONCE_KEY = randomBytes(32)
export const NONCE_MIN_MS = 1200
export const NONCE_MAX_MS = 2 * 60 * 60_000
const sign = (what: string, at: string): string => createHmac('sha256', NONCE_KEY).update(`${what}|${at}`).digest('base64url').slice(0, 22)
export const nonceFor = (what: string, now = Date.now()): string => {
  const at = now.toString(36)
  return `${at}.${sign(what, at)}`
}
export function nonceOk(what: string, nonce: unknown, now = Date.now()): boolean {
  if (typeof nonce !== 'string' || nonce.length > 64) return false
  const [at, mac] = nonce.split('.')
  if (!at || !mac || !/^[0-9a-z]{1,12}$/.test(at)) return false
  const want = Buffer.from(sign(what, at))
  const got = Buffer.from(mac)
  if (got.length !== want.length || !timingSafeEqual(got, want)) return false
  const age = now - parseInt(at, 36)
  return age >= NONCE_MIN_MS && age <= NONCE_MAX_MS
}

// ── the page ───────────────────────────────────────────────────────────

const TITLE_TOKEN = /__MEET_TITLE__/g
const DESC_TOKEN = /__MEET_DESC__/g
const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** The page's file with its title tags filled, escaped: the only words of his that reach the HTML. */
export const fillShell = (html: string, title: string, desc: string): string => html.replace(TITLE_TOKEN, () => escapeHtml(title)).replace(DESC_TOKEN, () => escapeHtml(desc))

let shell: { path: string; mtime: number; html: string } | null = null
function shellOf(ctx: RouteCtx): string | null {
  const path = join(ctx.config().hostedDir, 'meet', 'index.html')
  try {
    const mtime = statSync(path).mtimeMs
    if (shell?.path !== path || shell.mtime !== mtime) shell = { path, mtime, html: readFileSync(path, 'utf8') }
    return shell.html
  } catch {
    return null
  }
}

export const DEFAULT_TITLE = 'Find a time'
/** How long the page's file waits on LifeOS for its title before it is served with the plain one. */
const TITLES_MS = 2000
const TITLES_KEEP_MS = 60_000
const titles = new Map<string, { at: number; title: string; desc: string }>()

/** The title tags' words for an address: the poll's or page's title with his name, and the job. Plain when LifeOS has none or is slow. */
async function titlesOf(ctx: RouteCtx, page: MeetPage): Promise<{ title: string; desc: string }> {
  const id = page.kind === 'page' ? page.slug : page.id
  const key = `${page.kind}:${id}`
  const had = titles.get(key)
  if (had && Date.now() - had.at < TITLES_KEEP_MS) return had
  let found: { title: string; desc: string } = { title: DEFAULT_TITLE, desc: '' }
  try {
    const got = (await Promise.race([lifeos(ctx, 'titles', { kind: page.kind, id }), new Promise((resolve) => setTimeout(() => resolve(undefined), TITLES_MS))])) as { title?: unknown; owner?: unknown; job?: unknown } | null | undefined
    if (got === undefined) return found
    if (got && typeof got.title === 'string' && got.title) {
      const owner = typeof got.owner === 'string' ? got.owner : ''
      found = { title: owner ? `${got.title} · ${owner}` : got.title, desc: typeof got.job === 'string' ? got.job : '' }
    }
  } catch {
    return found
  }
  if (titles.size > 2000) titles.clear()
  titles.set(key, { at: Date.now(), ...found })
  return found
}

async function sendShell(req: IncomingMessage, res: ServerResponse, ctx: RouteCtx, page: MeetPage): Promise<void> {
  const html = shellOf(ctx)
  if (html === null) return sendText(res, 503, 'The meeting page is not built on this host.')
  // One answer for every address of a sound shape, whether or not anything is there: the page's own read says which.
  const { title, desc } = await titlesOf(ctx, page)
  res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': HOSTED_CSP, 'X-Robots-Tag': 'noindex' })
  res.end(req.method === 'HEAD' ? undefined : fillShell(html, title, desc))
}

// ── the calls ──────────────────────────────────────────────────────────

type Auth = { session: string } | { key: string }

/** `Authorization: Bearer s:<session>`, `r:<return key>`, `k:<booking key>` or `t:<his Preview's ticket>`: which kind, and the secret. */
function bearer(req: IncomingMessage): { kind: 's' | 'r' | 'k' | 't'; secret: string } | null {
  const m = /^Bearer ([srkt]):([A-Za-z0-9_-]{43})$/.exec(String(req.headers.authorization ?? ''))
  return m ? { kind: m[1] as 's' | 'r' | 'k' | 't', secret: m[2]! } : null
}
/** His Preview's ticket on a page's first read: with it a draft reads as it will once published; without it a draft is not there. */
const previewOf = (req: IncomingMessage): { test: string } | Record<string, never> => {
  const b = bearer(req)
  return b?.kind === 't' ? { test: b.secret } : {}
}
const sessionOf = (req: IncomingMessage): string | null => {
  const b = bearer(req)
  return b?.kind === 's' ? b.secret : null
}
/** A poll's grid takes the session or the respondent's own return key. */
const pollAuth = (req: IncomingMessage): Auth | null => {
  const b = bearer(req)
  return b?.kind === 's' ? { session: b.secret } : b?.kind === 'r' ? { key: b.secret } : null
}
const bookingKey = (req: IncomingMessage): string | null => {
  const b = bearer(req)
  return b?.kind === 'k' ? b.secret : null
}

const id16 = (): string => randomBytes(12).toString('base64url')
/** A booking's key (43 url-safe characters) for one session's one Book: the same again for a repeat, and nobody's to work out without this host's secret. */
const bookingKeyFor = (ctx: RouteCtx, token: string, idem: string): string => createHmac('sha256', ctx.config().secret).update(`meet-booking-key|${token}|${idem}`).digest('base64url')
const secret43 = (): string => randomBytes(32).toString('base64url')

const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max ? v : null)
/** A visitor's answers as sent: at most 16 short keys, each a string under the long answer's cap; anything else is no answers. */
function answersOf(v: unknown): Record<string, string> | null {
  if (v === undefined || v === null) return {}
  if (typeof v !== 'object' || Array.isArray(v)) return null
  const entries = Object.entries(v as Record<string, unknown>)
  if (entries.length > 16) return null
  const out: Record<string, string> = {}
  for (const [k, value] of entries) {
    if (k.length > 40 || typeof value !== 'string' || value.length > 4000) return null
    out[k] = value
  }
  return out
}
const instant = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null)
const queryInstant = (url: URL, name: string): number | null => {
  const raw = url.searchParams.get(name)
  return raw !== null && /^\d{10,16}$/.test(raw) ? Number(raw) : null
}
const DAYS_31 = 31 * 24 * 60 * 60_000

type Call = (ask: PublicAsk, m: string[]) => Promise<PublicAnswer>
interface CallDef {
  method: 'GET' | 'POST'
  path: RegExp
  /** counted against the caller before the body is read */
  limit?: keyof typeof MEET_LIMITS
  run: Call
}

/** The gate's POST, for a poll or a page: the nonce and the hidden field checked here, the answers by LifeOS. */
async function enter(ask: PublicAsk, kind: 'poll' | 'page', id: string): Promise<PublicAnswer> {
  const { body, ctx } = ask
  const token = secret43()
  // A filled hidden field is a script: it is told what a person is told and holds a token that opens nothing.
  if (typeof body.website === 'string' && body.website !== '') return { status: 200, body: { ok: true, token, confirm: 'none' } }
  if (!nonceOk(`${kind}:${id}`, body.nonce)) return refusal('nonce', 'This page is out of date. Try once more.')
  const name = text(body.name, 400)
  const email = body.email === undefined ? undefined : text(body.email, 400)
  const answers = answersOf(body.answers)
  const link = body.link === undefined ? undefined : text(body.link, 43)
  const preview = body.preview === undefined ? undefined : text(body.preview, 43)
  if (name === null || email === null || answers === null || link === null || preview === null) return BAD
  if ((link !== undefined && !SECRET.test(link)) || (preview !== undefined && !SECRET.test(preview))) return BAD
  const got = await lifeos(ctx, 'enter', { kind, id, token, caller: callerHash(ctx, ask.caller), name, ...(email !== undefined ? { email } : {}), answers, ...(link ? { link } : {}), ...(preview ? { test: preview } : {}) })
  if (got && typeof got === 'object' && (got as { ok?: unknown }).ok === true) {
    // A code mail left for this caller: counted with the ones it asks for again.
    if ((got as { confirm?: unknown }).confirm === 'sent') MEET_LIMITS.codes.take(ask.caller)
    return { status: 200, body: { ...(got as object), token } }
  }
  return answerOf(got)
}

/** The page's JSON calls, a closed list. Each is one LifeOS function. */
export const CALLS: readonly CallDef[] = [
  {
    method: 'GET',
    path: /^\/m\/poll\/([A-Za-z0-9_-]{16})$/,
    async run({ req, ctx }, [id]) {
      const front = await lifeos(ctx, 'poll', { id, ...previewOf(req) })
      return front && typeof front === 'object' ? { status: 200, body: { ...front, nonce: nonceFor(`poll:${id}`) } } : GONE
    }
  },
  { method: 'POST', path: /^\/m\/poll\/([A-Za-z0-9_-]{16})\/enter$/, limit: 'enters', run: (ask, [id]) => enter(ask, 'poll', id!) },
  {
    method: 'GET',
    path: /^\/m\/poll\/([A-Za-z0-9_-]{16})\/grid$/,
    async run({ req, ctx }, [id]) {
      const auth = pollAuth(req)
      return auth ? answerOf(await lifeos(ctx, 'grid', { id, auth })) : NO_SESSION
    }
  },
  {
    method: 'POST',
    path: /^\/m\/poll\/([A-Za-z0-9_-]{16})\/answer$/,
    async run({ req, ctx, body }, [id]) {
      const auth = pollAuth(req)
      if (!auth) return NO_SESSION
      const cells = text(body.cells, 2000)
      if (cells === null || !/^[012]*$/.test(cells)) return BAD
      // A fresh return key every time: LifeOS keeps it, and hands it back, only on this session's first save.
      return answerOf(await lifeos(ctx, 'answer', { id, auth, cells, key: secret43() }))
    }
  },
  {
    method: 'POST',
    path: /^\/m\/poll\/([A-Za-z0-9_-]{16})\/forget$/,
    async run({ req, ctx }, [id]) {
      const auth = pollAuth(req)
      return auth ? answerOf(await lifeos(ctx, 'forget', { id, auth })) : NO_SESSION
    }
  },
  {
    method: 'POST',
    path: /^\/m\/code$/,
    async run({ req, ctx, body }) {
      const token = sessionOf(req)
      if (!token) return NO_SESSION
      const code = text(body.code, 12)
      if (code === null || !/^\d{6}$/.test(code)) return refusal('wrong-code', 'That is not the code. It is six digits.')
      return answerOf(await lifeos(ctx, 'code', { token, code }))
    }
  },
  {
    method: 'POST',
    path: /^\/m\/code\/again$/,
    limit: 'codes',
    async run({ req, ctx, caller }) {
      const token = sessionOf(req)
      return token ? answerOf(await lifeos(ctx, 'codeAgain', { token, caller: callerHash(ctx, caller) })) : NO_SESSION
    }
  },
  {
    method: 'GET',
    path: /^\/m\/code\/state$/,
    async run({ req, ctx }) {
      const token = sessionOf(req)
      return token ? answerOf(await lifeos(ctx, 'codeState', { token })) : NO_SESSION
    }
  },
  {
    method: 'POST',
    path: /^\/m\/code\/skip$/,
    async run({ req, ctx }) {
      const token = sessionOf(req)
      return token ? answerOf(await lifeos(ctx, 'codeSkip', { token })) : NO_SESSION
    }
  },
  {
    method: 'GET',
    path: /^\/m\/page\/([a-z0-9][a-z0-9-]{0,47})$/,
    async run({ req, ctx }, [slug]) {
      if (!MEET_SLUG.test(slug!)) return GONE
      const front = await lifeos(ctx, 'page', { slug, ...previewOf(req) })
      return front && typeof front === 'object' ? { status: 200, body: { ...front, nonce: nonceFor(`page:${slug}`) } } : GONE
    }
  },
  { method: 'POST', path: /^\/m\/page\/([a-z0-9][a-z0-9-]{0,47})\/enter$/, limit: 'enters', run: (ask, [slug]) => (MEET_SLUG.test(slug!) ? enter(ask, 'page', slug!) : Promise.resolve(GONE)) },
  {
    method: 'GET',
    path: /^\/m\/page\/([a-z0-9][a-z0-9-]{0,47})\/slots$/,
    async run({ req, ctx, url }, [slug]) {
      const token = sessionOf(req)
      if (!token) return NO_SESSION
      const type = url.searchParams.get('type') ?? ''
      const from = queryInstant(url, 'from')
      const to = queryInstant(url, 'to')
      if (!MEET_TYPE.test(type) || from === null || to === null || to <= from || to - from > DAYS_31) return BAD
      return answerOf(await lifeos(ctx, 'slots', { slug, token, type, from, to }))
    }
  },
  {
    method: 'POST',
    path: /^\/m\/page\/([a-z0-9][a-z0-9-]{0,47})\/hold$/,
    async run({ req, ctx, body, caller }, [slug]) {
      const token = sessionOf(req)
      if (!token) return NO_SESSION
      const type = text(body.type, 40)
      const start = instant(body.start)
      if (type === null || !MEET_TYPE.test(type) || start === null) return BAD
      return answerOf(await lifeos(ctx, 'hold', { slug, token, caller: callerHash(ctx, caller), type, start, hold: id16() }))
    }
  },
  {
    method: 'POST',
    path: /^\/m\/page\/([a-z0-9][a-z0-9-]{0,47})\/release$/,
    async run({ req, ctx, body }) {
      const token = sessionOf(req)
      if (!token) return NO_SESSION
      const hold = text(body.hold, 16)
      return hold !== null && MEET_ID.test(hold) ? answerOf(await lifeos(ctx, 'release', { token, hold })) : BAD
    }
  },
  {
    method: 'POST',
    path: /^\/m\/page\/([a-z0-9][a-z0-9-]{0,47})\/book$/,
    limit: 'books',
    async run({ req, ctx, body }, [slug]) {
      const token = sessionOf(req)
      if (!token) return NO_SESSION
      const hold = text(body.hold, 16)
      const idem = text(body.idem, 64)
      const answers = answersOf(body.answers)
      if (hold === null || !MEET_ID.test(hold) || idem === null || !/^[A-Za-z0-9_-]{16,64}$/.test(idem) || answers === null) return BAD
      // The booking's id and key are made here. The key follows from the session and the repeat key, so a Book sent
      // again (its first answer lost on the way) is answered with the same key: LifeOS, which holds only the key's
      // hash, answers a repeat with the first booking's id and no key.
      const id = id16()
      const key = bookingKeyFor(ctx, token, idem)
      const link = detailsLink(ctx, id, key)
      const got = await lifeos(ctx, 'book', { slug, token, hold, idem, id, key, answers, ...(link ? { link } : {}) })
      const again = !!got && typeof got === 'object' && (got as { ok?: unknown }).ok === true && typeof (got as { key?: unknown }).key !== 'string'
      return answerOf(again ? { ...(got as object), key } : got)
    }
  },
  {
    method: 'GET',
    path: /^\/m\/booking\/([A-Za-z0-9_-]{16})$/,
    async run({ req, ctx, caller }, [id]) {
      const key = bookingKey(req)
      if (!key) return NO_SESSION
      const got = await lifeos(ctx, 'booking', { id, key })
      // A key that opens nothing, counted by caller: an id cannot be tried against keys without end.
      if (got === null && !MEET_LIMITS.misses.take(caller)) return SLOW
      return answerOf(got)
    }
  },
  {
    method: 'POST',
    path: /^\/m\/booking\/([A-Za-z0-9_-]{16})\/cancel$/,
    async run({ req, ctx }, [id]) {
      const key = bookingKey(req)
      return key ? answerOf(await lifeos(ctx, 'cancel', { id, key })) : NO_SESSION
    }
  },
  {
    method: 'GET',
    path: /^\/m\/booking\/([A-Za-z0-9_-]{16})\/slots$/,
    async run({ req, ctx, url }, [id]) {
      const key = bookingKey(req)
      if (!key) return NO_SESSION
      const from = queryInstant(url, 'from')
      const to = queryInstant(url, 'to')
      if (from === null || to === null || to <= from || to - from > DAYS_31) return BAD
      return answerOf(await lifeos(ctx, 'moveSlots', { id, key, from, to }))
    }
  },
  {
    method: 'POST',
    path: /^\/m\/booking\/([A-Za-z0-9_-]{16})\/move$/,
    limit: 'books',
    async run({ req, ctx, body }, [id]) {
      const key = bookingKey(req)
      if (!key) return NO_SESSION
      const start = instant(body.start)
      return start === null ? BAD : answerOf(await lifeos(ctx, 'move', { id, key, start }))
    }
  },
  {
    method: 'GET',
    path: /^\/m\/booking\/([A-Za-z0-9_-]{16})\/ics$/,
    async run({ req, ctx }, [id]) {
      const key = bookingKey(req)
      if (!key) return NO_SESSION
      const link = detailsLink(ctx, id!, key)
      const got = (await lifeos(ctx, 'ics', { id, key, ...(link ? { link } : {}) })) as { name?: unknown; text?: unknown } | null
      if (!got || typeof got.text !== 'string') return GONE
      const name = typeof got.name === 'string' ? got.name.replace(/[^A-Za-z0-9._ -]/g, '').slice(0, 80) || 'meeting.ics' : 'meeting.ics'
      return { status: 200, raw: got.text, type: 'text/calendar; charset=utf-8', headers: { 'Content-Disposition': `attachment; filename="${name}"` } }
    }
  },
  {
    method: 'GET',
    path: /^\/m\/face\/(p|b|d)\/([A-Za-z0-9_-]{1,40})$/,
    async run({ ctx, signal }, [at, id]) {
      const kind = at === 'p' ? 'poll' : at === 'b' ? 'page' : 'booking'
      if (kind === 'page' ? !MEET_SLUG.test(id!) : !MEET_ID.test(id!)) return GONE
      const got = (await lifeos(ctx, 'face', { kind, id })) as { url?: unknown } | null
      return typeof got?.url === 'string' ? faceOf(got.url, signal) : GONE
    }
  }
]

/** His picture is small: a file past this is not his picture. */
const FACE_MAX = 2 * 1024 * 1024

/** His picture, fetched from where LifeOS keeps it and handed on as this origin's own file (the page's CSP takes no other). */
async function faceOf(url: string, signal: AbortSignal): Promise<PublicAnswer> {
  let at: URL
  try {
    at = new URL(url)
  } catch {
    return GONE
  }
  if (at.protocol !== 'https:' && at.protocol !== 'http:') return GONE
  try {
    const res = await fetch(at, { redirect: 'error', signal })
    const type = res.headers.get('content-type') ?? ''
    if (!res.ok || !/^image\/(png|jpeg|webp|gif)\b/.test(type)) return GONE
    const bytes = Buffer.from(await res.arrayBuffer())
    if (bytes.length > FACE_MAX) return GONE
    // His own picture changes rarely, and it is no secret past the page that shows it: a browser may keep it an hour.
    return { status: 200, raw: bytes, type, headers: { 'Cache-Control': 'private, max-age=3600' } }
  } catch {
    return GONE
  }
}

function callFor(method: string, pathname: string): { def: CallDef; m: string[] } | null {
  for (const def of CALLS) {
    if (def.method !== method) continue
    const m = def.path.exec(pathname)
    if (m) return { def, m: m.slice(1) }
  }
  return null
}

export const meetRoute: PublicRoute = {
  name: 'the public meeting pages',
  milestone: 67,
  match: /^\/(p|b|d|m)(\/.*)?$/,
  async http(req, res, ctx, m) {
    const method = req.method ?? 'GET'
    const pathname = new URL(req.url ?? '/', 'http://service').pathname
    if (m[1] !== 'm') {
      if (method !== 'GET' && method !== 'HEAD') return sendText(res, 405, 'Not allowed.')
      const page = meetPageOf(pathname)
      if (!page) return sendText(res, 404, 'There is nothing here.')
      return sendShell(req, res, ctx, page)
    }
    const found = callFor(method, pathname)
    if (!found) return sendPublic(res, GONE)
    return publicCall(
      req,
      res,
      ctx,
      {
        words: { failed: 'This page cannot be reached right now. Try again in a minute.' },
        before({ caller }) {
          if (!MEET_LIMITS.calls.take(caller)) return SLOW
          return found.def.limit && !MEET_LIMITS[found.def.limit].take(caller) ? SLOW : null
        }
      },
      async (ask) => {
        try {
          return await found.def.run(ask, found.m)
        } catch (err) {
          // LifeOS did not answer, or refused the call itself: told plainly, logged by the function's name alone.
          ctx.log(`meet: ${/^meetPublic:[A-Za-z]+/.exec(String((err as Error).message))?.[0] ?? 'a call'} failed`)
          return refusal('down', 'This page cannot be reached right now. Try again in a minute.')
        }
      }
    )
  }
}
