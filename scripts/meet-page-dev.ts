/**
 * The public meeting pages on a loopback port, against a fake API, for looking at every state and proving the paint.
 *
 *   node node_modules/vite/bin/vite.js build --config scripts/hosted.vite.config.ts   (with TEMP_CODE_HOSTED_OUT=<dir>)
 *   bun scripts/meet-page-dev.ts --out <dir> [--port 7790]           serve, and print each state's address
 *   bun scripts/meet-page-dev.ts --out <dir> --shots <folder>        every state at 390 and 1280px, light and dark
 *   bun scripts/meet-page-dev.ts --out <dir> --check                 the paint by real pointer events and keys
 *
 * `--build` builds the hosted pages into `--out` first. It serves the build at /w/hosted/*, the shell at /p/*, /b/*,
 * /d/* with its title tags filled, and a FAKE /m/* from fixtures held in memory: made-up people at example.com, no
 * LifeOS, no Work service, nothing of the owner's. Chromium is the box's Playwright build (findChromium), headless,
 * with a profile of its own that is removed once the browser has stopped.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, normalize, resolve } from 'node:path'
import { findChromium } from '../src/main/server/work/browser/box/chromium'

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(name)
const value = (name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const OUT = resolve(value('--out') ?? process.env.TEMP_CODE_HOSTED_OUT ?? 'out/hosted')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ── fixtures ─────────────────────────────────────────────────────────────
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const CST = 6 * HOUR // December in Chicago
/** An instant from a date and a minute of his day in Chicago (December, CST). */
const chicago = (date: string, minute: number) => Date.parse(`${date}T00:00:00Z`) + minute * MIN + CST
const dateAdd = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

/** A cell as LifeOS's cellsOf makes it (CONTRACT.md §1): a weekly cell's next occurrence is its start and end. */
type Cell = { i: number; start?: number; end?: number; date?: string; weekday?: number; minute?: number; label?: string; off?: true }
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** His zone's words for a minute of his day: "9:30 AM". */
const clockWords = (minute: number) => `${Math.floor(minute / 60) % 12 || 12}:${String(minute % 60).padStart(2, '0')} ${minute >= 720 ? 'PM' : 'AM'}`
const dateLabel = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`)
  return `${WD[d.getUTCDay()]}, ${MON[d.getUTCMonth()]} ${d.getUTCDate()}`
}
type Q = { id: string; label: string; type: 'short' | 'long' | 'choice' | 'dropdown' | 'phone'; required: boolean; options?: string[] }
type Poll = {
  title: string
  note?: string
  state: 'open' | 'closed' | 'picked'
  mode: 'times' | 'days' | 'weekly'
  slot: number
  length: number
  place?: unknown
  gate: { email: 'required' | 'optional' | 'off'; domains: string[]; questions: Q[] }
  confirm: 'none' | 'sent' | 'unavailable' | 'capped'
  names: boolean
  keepDays: number
  closesAt?: number
  cells: Cell[]
  people: { name: string; cells: string }[]
  picked?: { start: number; end: number } | { date: string }
  /** the front answers after this long */
  delay?: number
  broken?: boolean
  /** a return key that opens a made answer */
  key?: string
  keyCells?: string
}

function timesCells(from: string, days: number, startMin: number, endMin: number, slot: number, off: (d: number, m: number) => boolean = () => false): Cell[] {
  const out: Cell[] = []
  for (let d = 0; d < days; d++)
    for (let m = startMin; m < endMin; m += slot) {
      const date = dateAdd(from, d)
      const start = chicago(date, m)
      out.push({ i: out.length, start, end: start + slot * MIN, date, minute: m, label: clockWords(m), ...(off(d, m) ? { off: true as const } : {}) })
    }
  return out
}
/** Made-up answers: a pattern each, so the ramp has every step. */
function crowd(cells: Cell[], perDay: number, names: string[]): { name: string; cells: string }[] {
  return names.map((name, p) => ({
    name,
    cells: cells
      .map((c, i) => {
        if (c.off) return '0'
        const d = Math.floor(i / perDay)
        const r = i % perDay
        const x = (p * 7 + d * 13 + Math.floor(r / 2) * 5 + p * d) % 9
        return x < 4 ? '1' : x < 5 ? '2' : '0'
      })
      .join('')
  }))
}
const PEOPLE = ['Sam Ortiz', 'Dana Reyes', 'Priya Shah', 'Tom Becker', 'Maya Chen']
const MEET = { kind: 'video', video: 'meet' }
const OWNER = { name: 'Landon Hale', face: false }
const JOB = 'Purdue Esports'
const QUESTIONS: Q[] = [
  { id: 'side', label: 'Which side are you on?', type: 'choice', required: true, options: ['Staff', 'Team captain', 'Volunteer'] },
  { id: 'team', label: 'Your team', type: 'dropdown', required: false, options: ['Purdue Gold', 'Purdue Black', 'Purdue Club'] },
  { id: 'phone', label: 'Phone, for the day itself', type: 'phone', required: false }
]

const week7 = timesCells('2026-12-14', 7, 9 * 60, 17 * 60, 30, (d, m) => d === 1 && m >= 12 * 60 && m < 13 * 60)
const twelve = timesCells('2026-12-14', 12, 10 * 60, 14 * 60, 30)
const daysCells: Cell[] = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-28', '2026-12-29', '2026-12-30', '2027-01-04'].map((date, i) => ({ i, date, label: dateLabel(date) }))
function weeklyCells(): Cell[] {
  const out: Cell[] = []
  const now = Date.now()
  for (const weekday of [1, 2, 3, 4, 5])
    for (let minute = 9 * 60; minute < 12 * 60; minute += 30) {
      // the next real occurrence of his wall-clock time (December: CST)
      let t = Date.parse(new Date(now).toISOString().slice(0, 10) + 'T00:00:00Z') + minute * MIN + CST
      while (new Date(t - CST).getUTCDay() !== weekday || t <= now) t += DAY
      out.push({ i: out.length, start: t, end: t + 30 * MIN, weekday, minute, label: `${WD[weekday]} ${clockWords(minute)}` })
    }
  return out
}
const weekly = weeklyCells()
const RETURN = (s: string) => (s + 'x'.repeat(43)).slice(0, 43)

const POLLS: Record<string, Poll> = {
  w7gate0000000001: {
    title: 'Spring LAN planning call',
    note: 'Half an hour to settle the venue and the bracket before winter break.',
    state: 'open',
    mode: 'times',
    slot: 30,
    length: 30,
    place: MEET,
    gate: { email: 'required', domains: ['example.edu'], questions: QUESTIONS },
    confirm: 'sent',
    names: true,
    keepDays: 30,
    closesAt: Date.parse('2026-12-11T23:59:00-06:00') + 30 * DAY,
    cells: week7,
    people: crowd(week7, 16, PEOPLE)
  },
  w12paging0000001: {
    title: 'Venue walkthrough',
    note: 'An hour at the arena with the facilities team.',
    state: 'open',
    mode: 'times',
    slot: 30,
    length: 60,
    place: { kind: 'place', text: 'Mackey Arena, north doors' },
    gate: { email: 'optional', domains: [], questions: [] },
    confirm: 'none',
    names: false,
    keepDays: 14,
    cells: twelve,
    people: crowd(twelve, 8, PEOPLE.slice(0, 3))
  },
  daysonly00000001: {
    title: 'Team offsite',
    note: 'A whole day away. Pick every day you could make it.',
    state: 'open',
    mode: 'days',
    slot: 1440,
    length: 1440,
    place: { kind: 'later' },
    gate: { email: 'required', domains: ['example.com', 'example.org'], questions: [] },
    confirm: 'none',
    names: true,
    keepDays: 30,
    cells: daysCells,
    people: PEOPLE.slice(0, 4).map((name, p) => daysCells.map((_, i) => ((i + p) % 3 === 0 ? '0' : (i * p) % 5 === 1 ? '2' : '1')).join(''))
      .map((cells, p) => ({ name: PEOPLE[p]!, cells }))
  },
  weekly0000000001: {
    title: 'Weekly captains check-in',
    note: 'The same half hour each week through the spring.',
    state: 'open',
    mode: 'weekly',
    slot: 30,
    length: 30,
    place: { kind: 'phone', calls: 'me' },
    gate: { email: 'off', domains: [], questions: [] },
    confirm: 'none',
    names: false,
    keepDays: 30,
    cells: weekly,
    people: crowd(weekly, 6, PEOPLE.slice(0, 2))
  },
  unconfirmed00001: { ...base('Coaches sync'), confirm: 'unavailable' },
  capped0000000001: { ...base('Coaches sync'), confirm: 'capped' },
  closed0000000001: { ...base('Fall banquet planning'), state: 'closed', key: RETURN('closedkey'), keyCells: week7.map((_, i) => (i % 16 < 4 ? '1' : i % 16 === 5 ? '2' : '0')).join('') },
  picked0000000001: { ...base('Fall banquet planning'), state: 'picked', picked: { start: chicago('2026-12-15', 10 * 60), end: chicago('2026-12-15', 10 * 60 + 30) }, key: RETURN('pickedkey'), keyCells: week7.map((_, i) => (i % 16 < 6 ? '1' : '0')).join('') },
  broken0000000001: { ...base('Broken'), broken: true },
  slowload00000001: { ...base('Spring LAN planning call'), delay: 60_000 }
}
function base(title: string): Poll {
  return { title, note: 'A short call to settle the plan.', state: 'open', mode: 'times', slot: 30, length: 30, place: MEET, gate: { email: 'required', domains: [], questions: [] }, confirm: 'none', names: true, keepDays: 30, cells: week7, people: crowd(week7, 16, PEOPLE) }
}

// ── the fake API ─────────────────────────────────────────────────────────
type Session = { poll: string; name: string; email?: string; confirmed: boolean; cells: string; sent: boolean; key?: string; wrong: number; test: boolean; asked?: number }
const sessions = new Map<string, Session>()
const byKey = new Map<string, Session>()
for (const [id, p] of Object.entries(POLLS)) if (p.key) byKey.set(p.key, { poll: id, name: 'Jordan Wells', email: 'jwells@example.com', confirmed: true, cells: p.keyCells!, sent: true, key: p.key, wrong: 0, test: false })
/** What the check reads back: the last answer each poll took. */
export const saved = new Map<string, string>()

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}
const refuse = (res: ServerResponse, status: number, code: string, message: string, extra: Record<string, unknown> = {}) => json(res, status, { ok: false, code, message, ...extra })
const body = async (req: IncomingMessage): Promise<Record<string, unknown>> => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  try {
    return JSON.parse(raw || '{}')
  } catch {
    return {}
  }
}
const sessionOf = (req: IncomingMessage): Session | null => {
  const m = /^Bearer ([srk]):(.+)$/.exec(req.headers.authorization ?? '')
  if (!m) return null
  return m[1] === 's' ? (sessions.get(m[2]!) ?? null) : m[1] === 'r' ? (byKey.get(m[2]!) ?? null) : null
}
/** A nonce as the service's: it names when it was made, and the gate takes it only once it is 1.2 s old. */
const nonceOf = () => `n.${Date.now()}`
const front = (p: Poll) =>
  p.state === 'open'
    ? { kind: 'poll', state: 'open', title: p.title, note: p.note, owner: OWNER, job: JOB, zone: 'America/Chicago', gate: p.gate, confirm: p.confirm !== 'none', keepDays: p.keepDays, closesAt: p.closesAt, length: p.length, place: p.place, names: p.names, nonce: nonceOf() }
    : { kind: 'poll', state: p.state, title: p.title, owner: OWNER, job: JOB, nonce: nonceOf() }
const gridOf = (p: Poll, s: Session) => ({
  state: p.state,
  title: p.title,
  note: p.note,
  owner: OWNER,
  job: JOB,
  zone: 'America/Chicago',
  mode: p.mode,
  slot: p.slot,
  length: p.length,
  place: p.place,
  cells: p.cells,
  closesAt: p.closesAt,
  picked: p.picked,
  keepDays: p.keepDays,
  me: { name: s.name, email: s.email, confirmed: s.confirmed, cells: s.cells, sent: s.sent },
  group: p.names ? { count: p.people.length, people: p.people } : { count: p.people.length }
})

async function api(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  await sleep(Number(process.env.MEET_FAKE_LATENCY ?? 120))
  let m = /^\/m\/poll\/([A-Za-z0-9_-]{16})(\/[a-z]+)?$/.exec(path)
  if (m) {
    const id = m[1]!
    const p = POLLS[id]
    const verb = m[2] ?? ''
    if (!p) return json(res, 404, { error: 'not found' })
    if (p.broken) return json(res, 500, { error: 'broken' })
    if (verb === '' && req.method === 'GET') {
      if (p.delay) await sleep(p.delay)
      return json(res, 200, front(p))
    }
    if (verb === '/enter' && req.method === 'POST') {
      const b = await body(req)
      if (p.state !== 'open') return refuse(res, 410, 'closed', 'This poll is closed.')
      const made = Number(/^n\.(\d+)$/.exec(String(b.nonce ?? ''))?.[1] ?? 0)
      if (!made || Date.now() - made < 1200) return refuse(res, 409, 'nonce', 'Something went wrong. Try again.')
      if (typeof b.website === 'string' && b.website) return json(res, 200, { ok: true, token: randomBytes(24).toString('base64url'), confirm: 'none' })
      if (b.link === LINK.good) {
        const token = randomBytes(32).toString('base64url')
        sessions.set(token, { poll: `page:${slug}`, name: 'Jordan Wells', email: 'jwells@example.com', confirmed: true, cells: '', sent: false, wrong: 0, test: false })
        return json(res, 200, { ok: true, token, confirm: 'none', email: 'jwells@example.com' })
      }
      if (typeof b.name !== 'string' || !b.name.trim()) return refuse(res, 400, 'gate', 'Enter your name.', { field: 'name' })
      const email = typeof b.email === 'string' ? b.email : undefined
      if (email?.startsWith('refuse@')) return refuse(res, 400, 'gate', 'That address cannot answer this poll.', { field: 'email' })
      const token = randomBytes(24).toString('base64url')
      const test = typeof b.preview === 'string'
      sessions.set(token, { poll: id, name: b.name, email, confirmed: p.confirm === 'none' && false, cells: '0'.repeat(p.cells.length), sent: false, wrong: 0, test })
      return json(res, 200, { ok: true, token, confirm: p.confirm, ...(email ? { email } : {}), ...(test && p.confirm === 'sent' ? { testCode: '418203' } : {}) })
    }
    const s = sessionOf(req)
    if (!s || s.poll !== id) return refuse(res, 401, 'session', 'This visit has ended. Enter again to go on.')
    if (verb === '/grid' && req.method === 'GET') {
      if (p.confirm === 'sent' && !s.confirmed && !s.key) return refuse(res, 403, 'confirm', 'Confirm your address first.')
      return json(res, 200, gridOf(p, s))
    }
    if (verb === '/answer' && req.method === 'POST') {
      if (p.state !== 'open' || (p.closesAt && p.closesAt < Date.now())) return refuse(res, 410, 'closed', 'This poll is closed.')
      const b = await body(req)
      if (typeof b.cells !== 'string' || b.cells.length !== p.cells.length) return refuse(res, 400, 'range', 'That answer does not fit this poll.')
      s.cells = b.cells
      s.sent = true
      saved.set(id, b.cells)
      let key: string | undefined
      if (!s.key) {
        key = randomBytes(32).toString('base64url')
        s.key = key
        byKey.set(key, s)
      }
      return json(res, 200, { ok: true, savedAt: Date.now(), ...(key ? { key } : {}) })
    }
    if (verb === '/forget' && req.method === 'POST') {
      if (s.key) byKey.delete(s.key)
      for (const [t, x] of sessions) if (x === s) sessions.delete(t)
      saved.delete(id)
      return json(res, 200, { ok: true })
    }
    return json(res, 404, { error: 'not found' })
  }
  m = /^\/m\/code(\/again|\/state|\/skip)?$/.exec(path)
  if (m) {
    const s = sessionOf(req)
    if (!s) return refuse(res, 401, 'session', 'This visit has ended. Enter again to go on.')
    const confirm = s.poll.startsWith('page:') ? PAGES[s.poll.slice(5)]!.confirm : POLLS[s.poll]!.confirm
    const slow = s.poll.startsWith('page:') && !!PAGES[s.poll.slice(5)]!.slowCode
    if (m[1] === '/state' && req.method === 'GET') {
      s.asked = (s.asked ?? 0) + 1
      return json(res, 200, { sent: !slow, canSkip: slow && s.asked >= 2 })
    }
    if (m[1] === '/skip' && req.method === 'POST') return slow && (s.asked ?? 0) >= 2 ? json(res, 200, { ok: true }) : refuse(res, 403, 'confirm', 'Enter the code first.')
    if (req.method !== 'POST') return json(res, 404, { error: 'not found' })
    if (m[1]) return json(res, 200, { ok: true, confirm: confirm === 'capped' ? 'capped' : 'sent' })
    const code = String((await body(req)).code ?? '')
    if (code === '418203') {
      s.confirmed = true
      return json(res, 200, { ok: true })
    }
    if (code === '000000') return refuse(res, 410, 'code-expired', 'That code has expired.')
    if (code === '999999') return refuse(res, 429, 'code-locked', 'Too many tries.')
    s.wrong++
    return refuse(res, 400, 'wrong-code', 'That code is not right.', { left: Math.max(0, 5 - s.wrong) })
  }
  if (/^\/m\/(page|booking)\//.test(path)) return pagesApi(req, res, path)
  if (/^\/m\/face\//.test(path)) return json(res, 404, { error: 'no face' })
  return json(res, 404, { error: 'not found' })
}

// ── booking pages and bookings ───────────────────────────────────────────
type PageTypeFx = { id: string; minutes: number; place: unknown; questions: Q[] }
type PageFx = {
  title: string
  note?: string
  state: 'live' | 'paused' | 'ended'
  types: PageTypeFx[]
  gate: Poll['gate']
  confirm: Poll['confirm']
  mode: 'instant' | 'ask'
  change: { allowed: boolean; untilMinutes: number }
  /** how his open times fall: most weekdays, a few days apart, or none in the first 31 days */
  density: 'dense' | 'sparse' | 'empty'
  /** the code's mail never leaves: the visitor may go on without it after the second ask */
  slowCode?: boolean
  /** the calendar write never answers: the booking reads pending */
  slowCalendar?: boolean
  /** the first 31 days load; every later stretch fails */
  laterFails?: boolean
  /** a later stretch answers after this many ms, so the page's state while it is read can be shot */
  laterDelay?: number
  /** every read of its times fails, after a moment: the first load's failure card, and its Retry at work */
  timesDown?: boolean
  broken?: boolean
}
const TYPE_30: PageTypeFx = { id: 'call30', minutes: 30, place: MEET, questions: [{ id: 'topic', label: 'What would you like to talk about?', type: 'long', required: false }] }
const PAGES: Record<string, PageFx> = {
  intro: {
    title: 'Intro call',
    note: 'Meet the esports staff and ask about the spring season.',
    state: 'live',
    types: [{ id: 'call15', minutes: 15, place: MEET, questions: [] }, TYPE_30, { id: 'tour60', minutes: 60, place: { kind: 'place', text: 'Mackey Arena, north doors' }, questions: [] }],
    gate: { email: 'required', domains: [], questions: [] },
    confirm: 'none',
    mode: 'instant',
    change: { allowed: true, untilMinutes: 720 },
    density: 'dense'
  },
  'office-hours': {
    title: 'Office hours',
    note: 'Fifteen minutes on anything about the program.',
    state: 'live',
    types: [{ id: 'oh30', minutes: 30, place: { kind: 'phone', calls: 'me' }, questions: [{ id: 'phone', label: 'Your phone number', type: 'phone', required: true }] }],
    gate: { email: 'required', domains: ['example.edu'], questions: [] },
    confirm: 'sent',
    mode: 'instant',
    change: { allowed: true, untilMinutes: 1440 },
    density: 'dense',
    slowCode: true
  },
  'sparse-times': { title: 'Coaching review', state: 'live', types: [{ id: 'rev45', minutes: 45, place: { kind: 'later' }, questions: [] }], gate: { email: 'optional', domains: [], questions: [] }, confirm: 'none', mode: 'instant', change: { allowed: false, untilMinutes: 0 }, density: 'sparse' },
  'times-down': { title: 'Coaching review', state: 'live', types: [{ id: 'rev45', minutes: 45, place: { kind: 'later' }, questions: [] }], gate: { email: 'optional', domains: [], questions: [] }, confirm: 'none', mode: 'instant', change: { allowed: false, untilMinutes: 0 }, density: 'sparse', timesDown: true },
  'later-fails': { title: 'Coaching review', state: 'live', types: [{ id: 'rev45', minutes: 45, place: { kind: 'later' }, questions: [] }], gate: { email: 'optional', domains: [], questions: [] }, confirm: 'none', mode: 'instant', change: { allowed: false, untilMinutes: 0 }, density: 'sparse', laterFails: true, laterDelay: 2500 },
  'quiet-month': { title: 'Season planning', state: 'live', types: [{ ...TYPE_30, id: 'plan30', questions: [] }], gate: { email: 'required', domains: [], questions: [] }, confirm: 'none', mode: 'instant', change: { allowed: true, untilMinutes: 720 }, density: 'empty', laterDelay: 3000 },
  'ask-first': { title: 'Sponsor meeting', note: 'Landon confirms each request.', state: 'live', types: [{ ...TYPE_30, id: 'meet30', questions: [] }], gate: { email: 'required', domains: [], questions: [] }, confirm: 'none', mode: 'ask', change: { allowed: true, untilMinutes: 720 }, density: 'dense' },
  'slow-calendar': { title: 'Intro call', state: 'live', types: [{ ...TYPE_30, questions: [] }], gate: { email: 'required', domains: [], questions: [] }, confirm: 'none', mode: 'instant', change: { allowed: true, untilMinutes: 720 }, density: 'dense', slowCalendar: true },
  'paused-page': { title: 'Tryout scheduling', state: 'paused', types: [], gate: { email: 'off', domains: [], questions: [] }, confirm: 'none', mode: 'instant', change: { allowed: false, untilMinutes: 0 }, density: 'dense' },
  'ended-page': { title: 'Fall check-ins', state: 'ended', types: [], gate: { email: 'off', domains: [], questions: [] }, confirm: 'none', mode: 'instant', change: { allowed: false, untilMinutes: 0 }, density: 'dense' },
  'broken-page': { title: 'Broken', state: 'live', types: [], gate: { email: 'off', domains: [], questions: [] }, confirm: 'none', mode: 'instant', change: { allowed: false, untilMinutes: 0 }, density: 'dense', broken: true }
}

/** His open starts for a page in [from, to), in Chicago's wall clock (CST): weekdays 9 to 5 on the half hour, a few taken. */
function openStarts(fx: PageFx, minutes: number, from: number, to: number): number[] {
  const out: number[] = []
  const first = Date.parse(new Date(from - CST).toISOString().slice(0, 10) + 'T00:00:00Z')
  for (let day = first; day < to; day += DAY) {
    const dow = new Date(day).getUTCDay()
    const n = Math.round((day - Date.parse('2026-01-01T00:00:00Z')) / DAY)
    if (dow === 0 || dow === 6) continue
    if (fx.density === 'sparse' && n % 3 !== 0) continue
    // nothing in the first 40 days from today (not from the read's own start, or no later read would find a time)
    if (fx.density === 'empty' && day < Date.parse(new Date(Date.now() - CST).toISOString().slice(0, 10) + 'T00:00:00Z') + 40 * DAY) continue
    for (let m = 9 * 60; m + minutes <= 17 * 60; m += 30) {
      if (fx.density === 'sparse' && m !== 10 * 60 && m !== 14 * 60 + 30) continue
      // a few times are his already: the day is not a wall of buttons
      if ((n * 7 + m / 30) % 5 === 0) continue
      const at = day + m * MIN + CST
      // his pages look 60 days ahead, as a real page's horizon stops its list
      if (at >= from && at < to && at > Date.now() + 2 * HOUR && at < Date.now() + 60 * DAY) out.push(at)
    }
  }
  return out
}
/** The first open day's starts, by which the fake gives a hold its states: the 2nd taken, the 3rd too many held, the 4th a short hold, the 5th taken at Book. */
const firstDay = (fx: PageFx, minutes: number) => {
  const all = openStarts(fx, minutes, Date.now(), Date.now() + 31 * DAY)
  const date = new Date(all[0]! - CST).toISOString().slice(0, 10)
  return all.filter((s) => new Date(s - CST).toISOString().slice(0, 10) === date)
}

/** `settles`: reads left before a move's calendar update is written (Infinity: never, for the moved-and-waiting
 * picture); `hangs`: a move here leaves its update unwritten. */
/** `readsFail`: once a move or cancel is accepted, every read of the booking fails (the page keeps the result, with Try
 * again); `changed`, whether one was. */
type BookingFx = { key: string; front: Record<string, unknown>; reads: number; page?: string; waits?: number; settles?: number; hangs?: true; laterFails?: true; readsFail?: true; changed?: true }
const bookings = new Map<string, BookingFx>()
const holds = new Map<string, { slug: string; start: number; type: string; until: number }>()
/** What the checks read back: holds made and let go. */
export const holdLog: string[] = []
const pageFront = (slug: string, fx: PageFx) =>
  fx.state === 'live'
    ? { kind: 'page', state: 'live', title: fx.title, note: fx.note, owner: OWNER, job: JOB, zone: 'America/Chicago', types: fx.types, gate: fx.gate, confirm: fx.confirm !== 'none', mode: fx.mode, change: fx.change, keepDays: 90, nonce: nonceOf() }
    : { kind: 'page', state: fx.state, title: fx.title, owner: OWNER, job: JOB, nonce: nonceOf() }
const KEYS = (s: string) => (s + 'k'.repeat(43)).slice(0, 43)
const ID = (s: string) => (s + '0'.repeat(16)).slice(0, 16)

/** A booking as its page reads it, from a few facts. */
function bookingFront(o: { start: number; minutes?: number; state: string; calendar?: string; onCalendar?: boolean; place?: unknown; join?: string; confirmed?: boolean; until?: number; allowed?: boolean; next?: number[]; cancelledBy?: string; test?: true; slug?: string; typeId?: string; title?: string }) {
  const minutes = o.minutes ?? 30
  const calendar = o.calendar ?? 'written'
  return {
    state: o.state,
    calendar,
    // in the calendar once a create finished, as LifeOS says it: a written booking, or one whose later change is writing
    ...((o.onCalendar ?? calendar === 'written') ? { onCalendar: true } : {}),
    start: o.start,
    end: o.start + minutes * MIN,
    minutes,
    title: o.title ?? 'Intro call',
    owner: OWNER,
    job: JOB,
    zone: 'America/Chicago',
    slug: o.slug ?? 'intro',
    typeId: o.typeId ?? 'call30',
    place: o.place ?? MEET,
    ...(o.join ? { join: o.join } : {}),
    who: { name: 'Jordan Wells', email: 'jwells@example.com', confirmed: o.confirmed ?? true },
    change: { allowed: o.allowed ?? true, ...(o.until !== undefined ? { until: o.until } : { until: o.start - 12 * HOUR }) },
    ...(o.next ? { next: o.next } : {}),
    ...(o.cancelledBy ? { cancelledBy: o.cancelledBy } : {}),
    ...(o.test ? { test: true } : {})
  }
}
const soon = () => openStarts(PAGES.intro!, 30, Date.now() + 3 * DAY, Date.now() + 31 * DAY)
/** The made bookings each /d/ scene opens. */
function seedBookings(): void {
  const s = soon()
  const at = s[4]!
  const seed = (name: string, front: Record<string, unknown>) => bookings.set(ID(name), { key: KEYS(name), front, reads: 0 })
  seed('dwritten', bookingFront({ start: at, state: 'booked', join: 'https://meet.google.com/qfd-wkzn-hty' }))
  seed('dpending', bookingFront({ start: at, state: 'booked', calendar: 'pending', place: { kind: 'place', text: 'Mackey Arena, north doors' }, minutes: 60, typeId: 'tour60' }))
  seed('dunconfirmed', bookingFront({ start: at, state: 'booked', confirmed: false, place: { kind: 'phone', calls: 'me' } }))
  seed('dasked', bookingFront({ start: at, state: 'asked', calendar: 'none', slug: 'ask-first', typeId: 'meet30', title: 'Sponsor meeting' }))
  seed('ddeclined', bookingFront({ start: at, state: 'declined', calendar: 'none', slug: 'ask-first', typeId: 'meet30', title: 'Sponsor meeting' }))
  seed('dlapsed', bookingFront({ start: at, state: 'lapsed', calendar: 'none', slug: 'ask-first', typeId: 'meet30', title: 'Sponsor meeting' }))
  seed('dtaken', bookingFront({ start: at, state: 'taken', calendar: 'none', next: [s[5]!, s[6]!, s[7]!] }))
  seed('dcancelvisitor', bookingFront({ start: at, state: 'cancelled', cancelledBy: 'visitor' }))
  seed('dcancelowner', bookingFront({ start: at, state: 'cancelled', cancelledBy: 'owner' }))
  seed('doutside', bookingFront({ start: Math.ceil((Date.now() + 5 * HOUR) / (30 * MIN)) * 30 * MIN, state: 'booked', join: 'https://meet.google.com/qfd-wkzn-hty', until: Date.now() - HOUR }))
  seed('dtest', bookingFront({ start: at, state: 'booked', calendar: 'none', test: true }))
  seed('dmove', bookingFront({ start: at, state: 'booked', join: 'https://meet.google.com/qfd-wkzn-hty' }))
  // moved, and the calendar's update never written: the receipt says the invitation is not updated yet
  seed('dmovewait', bookingFront({ start: at, state: 'booked', join: 'https://meet.google.com/qfd-wkzn-hty' }))
  bookings.get(ID('dmovewait'))!.hangs = true
  // its Move list reads the first 31 days; every later stretch fails, after a moment
  seed('dmovelater', bookingFront({ start: at, state: 'booked', join: 'https://meet.google.com/qfd-wkzn-hty' }))
  bookings.get(ID('dmovelater'))!.laterFails = true
  // a move or cancel goes through, and the read after it does not answer
  seed('drefresh', bookingFront({ start: at, state: 'booked', join: 'https://meet.google.com/qfd-wkzn-hty' }))
  bookings.get(ID('drefresh'))!.readsFail = true
  // his rule passes a few seconds after the page opens, while Move is up
  seed('dclosing', bookingFront({ start: at, state: 'booked', join: 'https://meet.google.com/qfd-wkzn-hty', until: Date.now() + 4000 }))
  // the calendar still writing it: every cancel or move answers `wait`
  seed('dwait', bookingFront({ start: at, state: 'booked', join: 'https://meet.google.com/qfd-wkzn-hty' }))
  bookings.get(ID('dwait'))!.waits = Infinity
}
/** A personal link's secrets: one that enters, one already used. */
const LINK = { good: 'i'.repeat(43), used: 'u'.repeat(43) }
seedBookings()
export const BOOKING = (name: string) => `/d/${ID(name)}#k=${KEYS(name)}`

async function pagesApi(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  let m = /^\/m\/page\/([a-z0-9-]{1,40})(\/[a-z]+)?$/.exec(path)
  if (m) {
    const slug = m[1]!
    const fx = PAGES[slug]
    const verb = m[2] ?? ''
    if (!fx) return json(res, 404, { ok: false, code: 'gone', message: 'There is nothing here.' })
    if (fx.broken) return refuse(res, 503, 'down', 'This page cannot be reached right now. Try again in a minute.')
    if (verb === '' && req.method === 'GET') return json(res, 200, pageFront(slug, fx))
    if (fx.state !== 'live') return refuse(res, 410, fx.state, 'This page takes no bookings now.')
    if (verb === '/enter' && req.method === 'POST') {
      const b = await body(req)
      const made = Number(/^n\.(\d+)$/.exec(String(b.nonce ?? ''))?.[1] ?? 0)
      if (!made || Date.now() - made < 1200) return refuse(res, 409, 'nonce', 'This page is out of date. Try once more.')
      if (b.link === LINK.good) {
        const token = randomBytes(32).toString('base64url')
        sessions.set(token, { poll: `page:${slug}`, name: 'Jordan Wells', email: 'jwells@example.com', confirmed: true, cells: '', sent: false, wrong: 0, test: false })
        return json(res, 200, { ok: true, token, confirm: 'none', email: 'jwells@example.com' })
      }
      if (typeof b.name !== 'string' || !b.name.trim()) return refuse(res, 400, 'gate', 'Enter your name.', { field: 'name' })
      const email = typeof b.email === 'string' ? b.email : undefined
      const token = randomBytes(32).toString('base64url')
      sessions.set(token, { poll: `page:${slug}`, name: b.name, email, confirmed: fx.confirm === 'none', cells: '', sent: false, wrong: 0, test: typeof b.preview === 'string' })
      return json(res, 200, { ok: true, token, confirm: fx.confirm, ...(email ? { email } : {}), ...(typeof b.preview === 'string' && fx.confirm === 'sent' ? { testCode: '418203' } : {}) })
    }
    const s = sessionOf(req)
    if (!s || s.poll !== `page:${slug}`) return refuse(res, 401, 'session', 'This visit has ended. Enter again to go on.')
    const url = new URL('http://x' + (req.url ?? ''))
    if (verb === '/slots' && req.method === 'GET') {
      const type = fx.types.find((t) => t.id === url.searchParams.get('type'))
      const from = Number(url.searchParams.get('from'))
      const to = Number(url.searchParams.get('to'))
      if (!type || !(to > from) || to - from > 31 * DAY) return refuse(res, 400, 'range', 'That range cannot be read.')
      if (fx.timesDown) return await sleep(1500), refuse(res, 503, 'unreachable', 'The service did not answer. Try again in a minute.')
      if (fx.laterDelay && from > Date.now() + DAY) await sleep(fx.laterDelay)
      if (fx.laterFails && from > Date.now() + DAY) return refuse(res, 503, 'unreachable', 'Later times did not load.')
      // the fake has no other visitors: a time this tab or an earlier scene holds stays in the list, so the first open
      // day's places, by which the fake gives a hold its states, are the same for every scene
      return json(res, 200, { minutes: type.minutes, slots: openStarts(fx, type.minutes, from, to) })
    }
    if (verb === '/hold' && req.method === 'POST') {
      const b = await body(req)
      const type = fx.types.find((t) => t.id === b.type)
      const start = Number(b.start)
      if (!type) return refuse(res, 400, 'range', 'That length is not on this page.')
      const day = firstDay(fx, type.minutes)
      const all = openStarts(fx, type.minutes, Date.now(), Date.now() + 62 * DAY)
      if (start === day[1] || !all.includes(start)) return refuse(res, 409, 'taken', 'That time was just taken.', { next: all.filter((x) => x > start).slice(0, 3) })
      if (start === day[2]) return refuse(res, 429, 'held', 'You are holding other times already. Let one go, or wait a few minutes.')
      const hold = randomBytes(12).toString('base64url')
      const until = start === day[3] ? Date.now() + 4000 : Date.now() + 5 * MIN
      holds.set(hold, { slug, start, type: type.id, until })
      holdLog.push(`hold ${start}`)
      return json(res, 200, { ok: true, hold, until })
    }
    if (verb === '/release' && req.method === 'POST') {
      const b = await body(req)
      if (holds.delete(String(b.hold))) holdLog.push('release')
      return json(res, 200, { ok: true })
    }
    if (verb === '/book' && req.method === 'POST') {
      const b = await body(req)
      const h = holds.get(String(b.hold))
      if (!h || h.until < Date.now()) return refuse(res, 409, 'taken', 'That time was just taken.', { next: openStarts(fx, 30, Date.now(), Date.now() + 31 * DAY).slice(0, 3) })
      const type = fx.types.find((t) => t.id === h.type)!
      const day = firstDay(fx, type.minutes)
      if (h.start === day[4]) {
        holds.delete(String(b.hold))
        return refuse(res, 409, 'taken', 'That time was just taken.', { next: openStarts(fx, type.minutes, h.start + 1, Date.now() + 31 * DAY).slice(0, 3) })
      }
      holds.delete(String(b.hold))
      const id = randomBytes(12).toString('base64url')
      const key = randomBytes(32).toString('base64url')
      const state = fx.mode === 'ask' ? 'asked' : 'booking'
      bookings.set(id, { key, reads: 0, page: slug, front: bookingFront({ start: h.start, minutes: type.minutes, state, calendar: state === 'asked' ? 'none' : 'pending', place: type.place, confirmed: s.confirmed, slug, typeId: type.id, title: fx.title, until: h.start - fx.change.untilMinutes * MIN, allowed: fx.change.allowed }) })
      return json(res, 200, { ok: true, id, key, state })
    }
    return json(res, 404, { error: 'not found' })
  }
  m = /^\/m\/booking\/([A-Za-z0-9_-]{16})(\/[a-z]+)?$/.exec(path)
  if (m) {
    const bk = bookings.get(m[1]!)
    const auth = /^Bearer k:(.+)$/.exec(req.headers.authorization ?? '')?.[1]
    if (!bk || auth !== bk.key) return refuse(res, 404, 'gone', 'There is nothing here.')
    const verb = m[2] ?? ''
    const f = bk.front as { state: string; calendar: string; start: number; minutes: number }
    if (verb === '' && req.method === 'GET') {
      if (bk.readsFail && bk.changed) return refuse(res, 503, 'unreachable', 'The service did not answer.')
      bk.reads++
      // a booking made here: its calendar is written on the third read, unless the page's never answers
      if (bk.page && f.state === 'booking' && bk.reads >= 3) {
        f.state = 'booked'
        f.calendar = PAGES[bk.page]!.slowCalendar ? 'pending' : 'written'
        if (!PAGES[bk.page]!.slowCalendar) (bk.front as Record<string, unknown>).onCalendar = true
        if (!PAGES[bk.page]!.slowCalendar && (bk.front.place as { kind: string }).kind === 'video') (bk.front as Record<string, unknown>).join = 'https://meet.google.com/qfd-wkzn-hty'
      }
      // a move's calendar update: written on the second read after it, unless this booking's never is
      if (bk.settles !== undefined && --bk.settles <= 0) {
        f.calendar = 'written'
        bk.settles = undefined
      }
      return json(res, 200, bk.front)
    }
    if ((verb === '/cancel' || verb === '/move') && req.method === 'POST' && bk.waits) {
      bk.waits--
      return refuse(res, 409, 'wait', 'The calendar is still writing this meeting.')
    }
    if (verb === '/cancel' && req.method === 'POST') {
      bk.changed = true
      f.state = 'cancelled'
      ;(bk.front as Record<string, unknown>).cancelledBy = 'visitor'
      return json(res, 200, { ok: true })
    }
    const url = new URL('http://x' + (req.url ?? ''))
    if (verb === '/slots' && req.method === 'GET') {
      const from = Number(url.searchParams.get('from'))
      const to = Number(url.searchParams.get('to'))
      if (bk.laterFails && from > Date.now() + DAY) return await sleep(2500), refuse(res, 503, 'unreachable', 'Later times did not load.')
      return json(res, 200, { minutes: f.minutes, slots: openStarts(PAGES.intro!, f.minutes, from, to).filter((x) => x !== f.start) })
    }
    if (verb === '/move' && req.method === 'POST') {
      const b = await body(req)
      f.start = Number(b.start)
      bk.changed = true
      ;(bk.front as Record<string, unknown>).end = f.start + f.minutes * MIN
      // his rule follows the meeting: changes until twelve hours before its new time
      const change = bk.front.change as { allowed: boolean; until?: number }
      if (change.until !== undefined) change.until = f.start - 12 * HOUR
      // a meeting in the calendar has its event updated: pending until then, still on the calendar
      if (bk.front.onCalendar) {
        f.calendar = 'pending'
        bk.settles = bk.hangs ? Infinity : 2
      }
      return json(res, 200, { ok: true })
    }
    if (verb === '/ics' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="Intro call.ics"' })
      res.end('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n')
      return
    }
  }
  return json(res, 404, { error: 'not found' })
}

// ── the server ───────────────────────────────────────────────────────────
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' }
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
function shell(res: ServerResponse, path: string, query: URLSearchParams): void {
  const file = join(OUT, 'meet/index.html')
  if (!existsSync(file)) {
    res.writeHead(500, { 'Content-Type': 'text/plain' })
    res.end(`no build at ${OUT}: build the hosted pages first (--build)`)
    return
  }
  const id = /^\/p\/([A-Za-z0-9_-]{16})/.exec(path)?.[1]
  const slug = /^\/b\/([a-z0-9-]{1,40})/.exec(path)?.[1]
  const p = id ? POLLS[id] : undefined
  const pg = slug ? PAGES[slug] : undefined
  const title = p && !p.broken ? `${p.title} · ${OWNER.name}` : pg && !pg.broken ? `${pg.title} · ${OWNER.name}` : 'Landon Hale'
  const desc = p ? `${OWNER.name} asks when you are free. ${JOB}.` : pg ? `Book a time with ${OWNER.name}. ${JOB}.` : JOB
  let html = readFileSync(file, 'utf8').replaceAll('__MEET_TITLE__', escapeHtml(title)).replaceAll('__MEET_DESC__', escapeHtml(desc))
  // `?nocss=once` fails the stylesheet's first request, `?nocss=always` every one (the entry's guard, styles.ts)
  const nocss = query.get('nocss')
  if (nocss === 'once' || nocss === 'always') html = html.replace(/(<link rel="stylesheet"[^>]*href="[^"]+\.css)"/g, `$1?fail=${nocss}"`)
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" })
  res.end(html)
}
function hosted(res: ServerResponse, path: string, query: URLSearchParams): void {
  const fail = query.get('fail')
  if (fail === 'always' || (fail === 'once' && !query.has('r'))) {
    res.writeHead(503, { 'Content-Type': 'text/plain' })
    res.end('unavailable')
    return
  }
  const rel = normalize(decodeURIComponent(path.slice('/w/hosted/'.length)))
  const file = join(OUT, rel)
  if (rel.startsWith('..') || !file.startsWith(OUT) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404)
    res.end()
    return
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' })
  res.end(readFileSync(file))
}

export function serve(port: number): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    const path = url.pathname
    if (path.startsWith('/m/')) return void api(req, res, path).catch((err) => json(res, 500, { error: String(err) }))
    if (path.startsWith('/w/hosted/')) return hosted(res, path, url.searchParams)
    if (/^\/(p|b|d)\//.test(path)) return shell(res, path, url.searchParams)
    res.writeHead(404, { 'Content-Type': 'text/plain' })
    res.end('not found')
  })
  return new Promise((ok) =>
    server.listen(port, '127.0.0.1', () => {
      const a = server.address()
      ok({ port: typeof a === 'object' && a ? a.port : port, close: () => new Promise((done) => server.close(() => done())) })
    })
  )
}

// ── Chromium over CDP ────────────────────────────────────────────────────
export class Tab {
  private n = 0
  private readonly waiting = new Map<number, (m: { result?: unknown; error?: { message: string } }) => void>()
  readonly errors: string[] = []
  private constructor(private readonly ws: WebSocket) {
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: { exceptionDetails?: { exception?: { description?: string } } } }
      if (m.id !== undefined) this.waiting.get(m.id)?.(m)
      else if (m.method === 'Runtime.exceptionThrown') this.errors.push(String(m.params?.exceptionDetails?.exception?.description ?? 'exception').slice(0, 400))
    }
  }
  static async open(debug: number): Promise<Tab> {
    const t = (await (await fetch(`http://127.0.0.1:${debug}/json/new?about:blank`, { method: 'PUT' })).json()) as { webSocketDebuggerUrl: string }
    const ws = new WebSocket(t.webSocketDebuggerUrl)
    await new Promise((r) => (ws.onopen = r))
    const tab = new Tab(ws)
    await tab.send('Runtime.enable')
    await tab.send('Page.enable')
    return tab
  }
  send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.n
    this.ws.send(JSON.stringify({ id, method, params }))
    return new Promise((ok, fail) =>
      this.waiting.set(id, (m) => {
        this.waiting.delete(id)
        if (m.error) fail(new Error(`${method}: ${m.error.message}`))
        else ok(m.result as T)
      })
    )
  }
  async eval<T>(expr: string): Promise<T> {
    const got = await this.send<{ result: { value?: T }; exceptionDetails?: { text?: string } }>('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (got.exceptionDetails) throw new Error(`eval failed: ${JSON.stringify(got.exceptionDetails).slice(0, 300)}`)
    return got.result.value as T
  }
  async until(what: string, expr: string, ms = 10_000): Promise<void> {
    const end = Date.now() + ms
    while (!(await this.eval<boolean>(expr).catch(() => false))) {
      if (Date.now() > end) throw new Error(`timed out: ${what}${this.errors.length ? `; page threw ${this.errors.slice(-2).join(' | ')}` : ''}`)
      await sleep(60)
    }
  }
  async size(width: number, scheme: 'light' | 'dark', zone = 'America/New_York'): Promise<void> {
    const phone = width < 600
    await this.send('Emulation.setDeviceMetricsOverride', { width, height: phone ? 844 : 860, deviceScaleFactor: phone ? 2 : 1, mobile: phone })
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: phone, maxTouchPoints: phone ? 5 : 1 })
    await this.send('Emulation.setEmitTouchEventsForMouse', { enabled: false })
    await this.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
    await this.send('Emulation.setTimezoneOverride', { timezoneId: zone }).catch(() => {})
    await this.send('Emulation.setLocaleOverride', { locale: 'en-US' }).catch(() => {})
  }
  async go(url: string): Promise<void> {
    await this.send('Page.navigate', { url })
    await this.until('the page', `document.readyState === 'complete' && !!document.querySelector('#root')?.firstElementChild`)
  }
  async click(selector: string): Promise<void> {
    const box = await this.box(selector)
    for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x: box.x + box.w / 2, y: box.y + box.h / 2, button: 'left', clickCount: 1 })
  }
  async tap(selector: string): Promise<void> {
    const box = await this.box(selector)
    const p = { x: box.x + box.w / 2, y: box.y + box.h / 2 }
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] })
    await sleep(40)
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  async press(selector: string, phone: boolean): Promise<void> {
    return phone ? this.tap(selector) : this.click(selector)
  }
  async box(selector: string): Promise<{ x: number; y: number; w: number; h: number }> {
    await this.until(`${selector} on screen`, `!!document.querySelector(${JSON.stringify(selector)})`)
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`)
    await sleep(60)
    return this.eval(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } })()`)
  }
  async type(selector: string, text: string): Promise<void> {
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).focus()`)
    await this.send('Input.insertText', { text })
  }
  async key(key: string, o: { shift?: boolean } = {}): Promise<void> {
    const codes: Record<string, [string, number, string?]> = { ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39], ' ': ['Space', 32, ' '], Enter: ['Enter', 13, '\r'], Tab: ['Tab', 9], Shift: ['ShiftLeft', 16], Escape: ['Escape', 27] }
    const [code, vk, text] = codes[key]!
    const modifiers = o.shift ? 8 : 0
    await this.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers })
  }
  /** The whole page: the window made as tall as the page for the picture, then put back. */
  async shot(file: string, whole = true): Promise<void> {
    const m = await this.eval<{ w: number; h: number; vh: number; dpr: number; mobile: boolean }>(`({ w: innerWidth, h: document.documentElement.scrollHeight, vh: innerHeight, dpr: devicePixelRatio, mobile: matchMedia('(pointer: coarse)').matches })`)
    const tall = whole ? Math.min(Math.max(m.h, m.vh), 4000) : m.vh
    if (tall > m.vh) {
      await this.send('Emulation.setDeviceMetricsOverride', { width: m.w, height: tall, deviceScaleFactor: m.dpr, mobile: m.mobile })
      await sleep(250)
    }
    const { data } = await this.send<{ data: string }>('Page.captureScreenshot', { format: 'png' })
    writeFileSync(file, Buffer.from(data, 'base64'))
    if (tall > m.vh) await this.send('Emulation.setDeviceMetricsOverride', { width: m.w, height: m.vh, deviceScaleFactor: m.dpr, mobile: m.mobile })
  }
  close(): void {
    this.ws.close()
  }
}

export async function startChromium(): Promise<{ debug: number; stop: () => Promise<void> }> {
  const bin = findChromium()
  if (!bin) throw new Error("no Chromium: the box's Playwright build (bunx playwright install chromium)")
  const profile = mkdtempSync(join(tmpdir(), 'meet-page-chromium-'))
  const proc: ChildProcess = spawn(bin, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars', '--font-render-hinting=none', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, HOME: profile } })
  const exit = new Promise<void>((done) => proc.once('exit', () => done()))
  const debug = await new Promise<number>((ok, fail) => {
    let err = ''
    const timer = setTimeout(() => fail(new Error(`Chromium gave no debug port: ${err.slice(-300)}`)), 30_000)
    proc.stderr!.on('data', (c: Buffer) => {
      err += c.toString()
      const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(err)
      if (m) {
        clearTimeout(timer)
        ok(Number(m[1]))
      }
    })
    void exit.then(() => fail(new Error(`Chromium exited: ${err.slice(-300)}`)))
  })
  return {
    debug,
    stop: async () => {
      if (proc.exitCode === null && !proc.signalCode) proc.kill('SIGTERM')
      if (!(await Promise.race([exit.then(() => true), sleep(5000).then(() => false)]))) {
        proc.kill('SIGKILL')
        await exit
      }
      // Chromium writes its profile for a moment after it ends: removed only once it has.
      await sleep(300)
      rmSync(profile, { recursive: true, force: true })
    }
  }
}

// ── the states, driven as a visitor would ────────────────────────────────
type Scene = { name: string; path: string; run?: (t: Tab, phone: boolean) => Promise<void>; zone?: string }
const fillGate = async (t: Tab, phone: boolean, o: { name?: string; email?: string; choice?: boolean } = {}) => {
  await t.until('the gate', `!!document.querySelector('form [data-key="name"]')`)
  await t.type('[data-key="name"]', o.name ?? 'Jordan Wells')
  if (o.email !== undefined) await t.type('[data-key="email"]', o.email)
  if (o.choice) await t.press('[role="radio"]', phone)
}
const submit = (t: Tab, phone: boolean) => t.press('form button[type="submit"]', phone)
const toGrid = async (t: Tab) => t.until('the grid', `!!document.querySelector('[role="grid"] [data-i]') && !document.querySelector('[aria-busy="true"]')`)
/** A drag across a rectangle of tiles, by a mouse or by a finger held still first. */
async function sweep(t: Tab, from: string, to: string, phone: boolean): Promise<void> {
  const a = await t.box(from)
  const b = await t.eval<{ x: number; y: number; w: number; h: number }>(`(() => { const r = document.querySelector(${JSON.stringify(to)}).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } })()`)
  const p0 = { x: a.x + a.w / 2, y: a.y + a.h / 2 }
  const p1 = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
  const steps = 8
  if (phone) {
    await t.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p0] })
    await sleep(220)
    for (let k = 1; k <= steps; k++) await t.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p0.x + ((p1.x - p0.x) * k) / steps, y: p0.y + ((p1.y - p0.y) * k) / steps }] })
    await t.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } else {
    await t.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p0.x, y: p0.y })
    await t.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p0.x, y: p0.y, button: 'left', buttons: 1, clickCount: 1 })
    for (let k = 1; k <= steps; k++) await t.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p0.x + ((p1.x - p0.x) * k) / steps, y: p0.y + ((p1.y - p0.y) * k) / steps, button: 'left', buttons: 1 })
    await t.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p1.x, y: p1.y, button: 'left', buttons: 0, clickCount: 1 })
  }
}
const tile = (col: number, row: number) => `[data-pos="${col}:${row}"]`
const settle = (t: Tab) => t.until('saved', `!!document.querySelector('footer') && /Saved/.test(document.querySelector('footer').textContent)`, 8000).catch(() => {})

const SCENES: Scene[] = [
  { name: 'loading', path: '/p/slowload00000001', run: async () => void (await sleep(900)) },
  { name: 'failed', path: '/p/broken0000000001', run: (t) => t.until('retry', `/Retry/.test(document.body.innerText)`, 15_000) },
  { name: 'nothing', path: '/p/nothinghere00001', run: (t) => t.until('404', `/no poll here/.test(document.body.innerText)`) },
  { name: 'gate', path: '/p/w7gate0000000001', run: (t) => t.until('gate', `!!document.querySelector('form [data-key="name"]')`) },
  {
    name: 'gate-errors',
    path: '/p/w7gate0000000001',
    run: async (t, phone) => {
      await t.until('gate', `!!document.querySelector('form [data-key="name"]')`)
      await t.type('[data-key="email"]', 'jwells@example.net')
      await submit(t, phone)
      await t.until('errors', `document.querySelectorAll('[role="alert"]').length >= 2`)
      await t.eval('window.scrollTo(0, 0)')
    }
  },
  {
    name: 'gate-refused',
    path: '/p/w7gate0000000001',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'refuse', choice: true })
      await submit(t, phone)
      await t.until('the field refusal', `/cannot answer this poll/.test(document.body.innerText)`)
      await t.eval('window.scrollTo(0, 0)')
    }
  },
  {
    name: 'code',
    path: '/p/w7gate0000000001',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells', choice: true })
      await submit(t, phone)
      await t.until('code', `!!document.querySelector('input[autocomplete="one-time-code"]')`)
    }
  },
  {
    name: 'code-wrong',
    path: '/p/w7gate0000000001',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells', choice: true })
      await submit(t, phone)
      await t.until('code', `!!document.querySelector('input[autocomplete="one-time-code"]')`)
      await t.type('input[autocomplete="one-time-code"]', '111111')
      await t.until('wrong', `/tries left/.test(document.body.innerText)`)
    }
  },
  {
    name: 'code-locked',
    path: '/p/w7gate0000000001',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells', choice: true })
      await submit(t, phone)
      await t.until('code', `!!document.querySelector('input[autocomplete="one-time-code"]')`)
      await t.type('input[autocomplete="one-time-code"]', '999999')
      await t.until('locked', `/Too many wrong codes/.test(document.body.innerText)`)
    }
  },
  {
    name: 'code-preview',
    path: '/p/w7gate0000000001#t=previewtoken0001',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells', choice: true })
      await submit(t, phone)
      await t.until('preview code', `/Enter the preview code/.test(document.body.innerText)`)
    }
  },
  {
    name: 'code-capped',
    path: '/p/capped0000000001',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells@example.com' })
      await submit(t, phone)
      await t.until('capped', `/can’t send a code/.test(document.body.innerText)`)
    }
  },
  {
    name: 'unconfirmed',
    path: '/p/unconfirmed00001',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells@example.com' })
      await submit(t, phone)
      await toGrid(t)
    }
  },
  {
    name: 'grid-mine',
    path: '/p/w7gate0000000001',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells', choice: true })
      await submit(t, phone)
      await t.until('code', `!!document.querySelector('input[autocomplete="one-time-code"]')`)
      await t.type('input[autocomplete="one-time-code"]', '418203')
      await toGrid(t)
      await sweep(t, tile(0, 2), tile(2, 5), phone)
      await settle(t)
      await t.press('[role="radio"][aria-checked="false"]', phone)
      await sweep(t, tile(3, 8), tile(4, 9), phone)
      await settle(t)
      await t.eval('window.scrollTo(0, 0)')
    }
  },
  {
    name: 'grid-everyone',
    path: '/p/w7gate0000000001',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells', choice: true })
      await submit(t, phone)
      await t.until('code', `!!document.querySelector('input[autocomplete="one-time-code"]')`)
      await t.type('input[autocomplete="one-time-code"]', '418203')
      await toGrid(t)
      await sweep(t, tile(0, 2), tile(2, 5), phone)
      await settle(t)
      await t.press('[role="tab"]:not([aria-selected="true"])', phone)
      await t.until('heat', `!!document.querySelector('[data-heat]')`)
      await t.press(tile(1, 3), phone)
      await t.until('who', `/free\\./.test(document.body.innerText)`)
      await t.eval('window.scrollTo(0, 0)')
    }
  },
  {
    name: 'grid-12days',
    path: '/p/w12paging0000001',
    run: async (t, phone) => {
      await fillGate(t, phone)
      await submit(t, phone)
      await toGrid(t)
      await sweep(t, tile(1, 1), tile(3, 4), phone)
      await settle(t)
      await t.eval('window.scrollTo(0, 0)')
    }
  },
  {
    name: 'grid-12days-page2',
    path: '/p/w12paging0000001',
    run: async (t, phone) => {
      await fillGate(t, phone)
      await submit(t, phone)
      await toGrid(t)
      await t.press('[aria-label="Later days"]', phone)
      await t.until('page two', `!!document.querySelector('[data-pos="7:0"]')`)
      await t.eval('window.scrollTo(0, 0)')
    }
  },
  {
    name: 'days',
    path: '/p/daysonly00000001',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells@example.com' })
      await submit(t, phone)
      await toGrid(t)
      await sweep(t, '[data-i="0"]', '[data-i="2"]', phone)
      await settle(t)
      await t.press('[role="radio"][aria-checked="false"]', phone)
      await t.press('[data-i="6"]', phone)
      await settle(t)
      await t.eval('window.scrollTo(0, 0)')
    }
  },
  {
    name: 'days-everyone',
    path: '/p/daysonly00000001',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells@example.com' })
      await submit(t, phone)
      await toGrid(t)
      await t.press('[role="tab"]:not([aria-selected="true"])', phone)
      await t.until('heat', `!!document.querySelector('[data-heat]')`)
      await t.press('[data-i="3"]', phone)
      await t.eval('window.scrollTo(0, 0)')
    }
  },
  {
    name: 'weekly',
    path: '/p/weekly0000000001',
    zone: 'Europe/London',
    run: async (t, phone) => {
      await fillGate(t, phone)
      await submit(t, phone)
      await toGrid(t)
      await sweep(t, tile(0, 0), tile(1, 3), phone)
      await settle(t)
      await t.eval('window.scrollTo(0, 0)')
    }
  },
  {
    name: 'sent',
    path: '/p/w12paging0000001',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells@example.com' })
      await submit(t, phone)
      await toGrid(t)
      await sweep(t, tile(1, 1), tile(3, 4), phone)
      await settle(t)
      await t.press('footer button', phone)
      await t.until('sent', `/Your times are in/.test(document.body.innerText)`)
      await sleep(900)
    }
  },
  {
    name: 'remove-confirm',
    path: '/p/w12paging0000001',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells@example.com' })
      await submit(t, phone)
      await toGrid(t)
      await sweep(t, tile(1, 1), tile(3, 4), phone)
      await settle(t)
      await t.press('footer button', phone)
      await t.until('sent', `/Your times are in/.test(document.body.innerText)`)
      await sleep(700)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => /remove your answer/.test(b.textContent)).setAttribute('data-remove', '')`)
      await t.press('[data-remove]', phone)
      await t.until('dialog', `!!document.querySelector('[role="alertdialog"]')`)
      await sleep(400)
    }
  },
  {
    name: 'removed',
    path: '/p/w12paging0000001',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells@example.com' })
      await submit(t, phone)
      await toGrid(t)
      await sweep(t, tile(1, 1), tile(3, 4), phone)
      await settle(t)
      await t.press('footer button', phone)
      await t.until('sent', `/Your times are in/.test(document.body.innerText)`)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => /remove your answer/.test(b.textContent)).setAttribute('data-remove', '')`)
      await t.press('[data-remove]', phone)
      await t.until('dialog', `!!document.querySelector('[role="alertdialog"]')`)
      await sleep(300)
      await t.eval(`[...document.querySelectorAll('[role="alertdialog"] button')].find((b) => /Remove/.test(b.textContent)).setAttribute('data-go', '')`)
      await t.press('[data-go]', phone)
      await t.until('removed', `/Your answer is removed/.test(document.body.innerText)`)
      await sleep(300)
    }
  },
  { name: 'closed', path: '/p/closed0000000001', run: (t) => t.until('closed', `/closed/.test(document.body.innerText)`) },
  { name: 'closed-mine', path: `/p/closed0000000001#r=${RETURN('closedkey')}`, run: (t) => t.until('closed answer', `!!document.querySelector('[role="grid"]') && !document.querySelector('[aria-busy="true"]')`) },
  { name: 'picked-mine', path: `/p/picked0000000001#r=${RETURN('pickedkey')}`, run: (t) => t.until('picked answer', `!!document.querySelector('[role="grid"]') && !document.querySelector('[aria-busy="true"]')`) },
  // ── slice 2: booking pages ──
  { name: 'b-lengths', path: '/b/intro', run: (t) => t.until('lengths', `/Choose a length/.test(document.body.innerText)`) },
  { name: 'b-gate', path: '/b/intro/call30', run: (t) => t.until('gate', `!!document.querySelector('form [data-key="name"]')`) },
  { name: 'b-times', path: '/b/intro/call30', run: async (t, phone) => (await bookGate(t, phone), t.eval('window.scrollTo(0, 0)')) },
  { name: 'b-times-sparse', path: '/b/sparse-times', run: async (t, phone) => (await bookGate(t, phone, ''), await toTheEnd(t), t.eval('window.scrollTo(0, 0)')) },
  {
    name: 'b-times-empty',
    path: '/b/quiet-month',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells@example.com' })
      await submit(t, phone)
      await t.until('nothing open', `/Nothing is open in the next 31 days/.test(document.body.innerText)`)
    }
  },
  {
    // the first times did not load: the card and its Retry
    name: 'b-times-failed',
    path: '/b/times-down',
    run: async (t, phone) => {
      await bookGate(t, phone, '', false)
      await t.until('failed', `/The open times did not load/.test(document.body.innerText)`, 8000)
    }
  },
  {
    // Retry at work: the card stays, its press turning in place
    name: 'b-times-retrying',
    path: '/b/times-down',
    run: async (t, phone) => {
      await bookGate(t, phone, '', false)
      await t.until('failed', `/The open times did not load/.test(document.body.innerText)`, 8000)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Retry').click()`)
      await t.until('retrying', `[...document.querySelectorAll('button')].some((b) => b.textContent === 'Retrying')`)
      await sleep(200)
    }
  },
  {
    // Look further on the empty month finds times: the strip goes to their first day and marks it
    name: 'b-times-empty-found',
    path: '/b/quiet-month',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells@example.com' })
      await submit(t, phone)
      await t.until('nothing open', `/Nothing is open in the next 31 days/.test(document.body.innerText)`)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Look further').click()`)
      await t.until('times', `!!document.querySelector('[data-start]')`, 10_000)
      await sleep(400)
    }
  },
  {
    // Look further on the empty month: the card stays, its press turning in place
    name: 'b-times-empty-busy',
    path: '/b/quiet-month',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells@example.com' })
      await submit(t, phone)
      await t.until('nothing open', `/Nothing is open in the next 31 days/.test(document.body.innerText)`)
      await t.eval(`(() => { const b = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Look further'); b.focus(); b.click() })()`)
      await t.until('busy', `[...document.querySelectorAll('button')].some((b) => b.textContent === 'Looking further')`)
      await sleep(300)
    }
  },
  {
    name: 'b-strip-empty-day',
    path: '/b/sparse-times',
    run: async (t, phone) => {
      await bookGate(t, phone, '')
      // a click in place, shot as the window shows it: the line belongs to the day the strip marks, and a scroll
      // that moves the list off that day takes it away
      await t.eval(`[...document.querySelectorAll('[aria-label$="nothing open"]')].find((b) => !b.disabled).click()`)
      await t.until('said', `/Nothing is open on/.test(document.body.innerText)`)
      await sleep(1300)
    }
  },
  {
    // a week past the loaded days, while it is read: checked, never called empty
    name: 'b-strip-checking',
    path: '/b/later-fails',
    run: async (t, phone) => {
      await bookGate(t, phone, '')
      // the list's own read of later days may be out already and fail first: Try again starts a read of its own
      await laterUntil(t, /Checking the week of|Couldn’t check/)
      await t.until('failed', `/Couldn’t check/.test(document.querySelector('[data-meet-strip]')?.innerText ?? '')`, 8000)
      await t.eval(`[...document.querySelectorAll('[data-meet-strip] button')].find((b) => b.textContent === 'Try again').click()`)
      await t.until('checking', `/Checking the week of/.test(document.querySelector('[data-meet-strip]')?.innerText ?? '')`)
      await sleep(200)
    }
  },
  {
    // past the loaded weeks the strip looks further, and says at the strip that it failed, with Try again
    name: 'b-strip-further-failed',
    path: '/b/later-fails',
    run: async (t, phone) => {
      await bookGate(t, phone, '')
      await laterUntil(t, /Checking the week of|Couldn’t check/)
      await t.until('failed', `/Couldn’t check the week of .+\. Try again/.test(document.querySelector('[data-meet-strip]')?.innerText ?? '')`, 8000)
      await sleep(300)
    }
  },
  { name: 'b-sheet', path: '/b/intro/call30', run: async (t, phone) => (await bookGate(t, phone), await pressSlot(t, phone, 0), await t.until('held', `/Held for you until/.test(document.body.innerText)`)) },
  { name: 'b-sheet-taken', path: '/b/intro/call30', run: async (t, phone) => (await bookGate(t, phone), await pressSlot(t, phone, 1), await t.until('taken', `/That time was just taken/.test(document.body.innerText)`)) },
  { name: 'b-sheet-held', path: '/b/intro/call30', run: async (t, phone) => (await bookGate(t, phone), await pressSlot(t, phone, 2), await t.until('held', `/Too many times are held/.test(document.body.innerText)`)) },
  { name: 'b-sheet-lapsed', path: '/b/intro/call30', run: async (t, phone) => (await bookGate(t, phone), await pressSlot(t, phone, 3), await t.until('lapsed', `/hold on this time ran out/.test(document.body.innerText)`, 8000)) },
  {
    name: 'b-booking',
    path: '/b/intro/call30',
    run: async (t, phone) => {
      await bookGate(t, phone)
      await pressSlot(t, phone, 0)
      await t.until('held', `/Held for you until/.test(document.body.innerText)`)
      await t.press('[data-meet-sheet] button[data-busy-host], [data-meet-sheet] .flex-1', phone)
      await t.until('waiting', `/Booking your time/.test(document.body.innerText)`)
    }
  },
  {
    name: 'b-booked',
    path: '/b/intro/call30',
    run: async (t, phone) => {
      await bookGate(t, phone)
      await pressSlot(t, phone, 0)
      await t.until('held', `/Held for you until/.test(document.body.innerText)`)
      await t.press('[data-meet-sheet] .flex-1', phone)
      await t.until('booked', `/You’re booked/.test(document.body.innerText) && /went to/.test(document.body.innerText)`, 12_000)
      await sleep(900)
    }
  },
  {
    name: 'b-booked-pending',
    path: '/b/slow-calendar',
    run: async (t, phone) => {
      await bookGate(t, phone)
      await pressSlot(t, phone, 0)
      await t.until('held', `/Held for you until/.test(document.body.innerText)`)
      await t.press('[data-meet-sheet] .flex-1', phone)
      await t.until('pending', `/invitation hasn’t been sent yet/.test(document.body.innerText) && !/Booking your time/.test(document.body.innerText)`, 20_000)
      await sleep(600)
    }
  },
  {
    name: 'b-asked',
    path: '/b/ask-first',
    run: async (t, phone) => {
      await bookGate(t, phone)
      await pressSlot(t, phone, 0)
      await t.until('held', `/Held for you until/.test(document.body.innerText)`)
      await t.press('[data-meet-sheet] .flex-1', phone)
      await t.until('asked', `/Requested/.test(document.body.innerText)`, 8000)
      await sleep(900)
    }
  },
  {
    name: 'b-code-slow',
    path: '/b/office-hours',
    run: async (t, phone) => {
      await fillGate(t, phone, { email: 'jwells' })
      await submit(t, phone)
      await t.until('slow', `/taking a while/.test(document.body.innerText)`, 15_000)
    }
  },
  { name: 'b-at-time', path: '/b/intro/call30?t=AT', run: async (t, phone) => (await bookGate(t, phone, undefined, false), await t.until('sheet', `/Held for you until/.test(document.body.innerText)`)) },
  { name: 'b-at-gone', path: '/b/intro/call30?t=1700000000000', run: async (t, phone) => (await bookGate(t, phone), await t.until('note', `/no longer open/.test(document.body.innerText)`), await t.eval('window.scrollTo(0, 0)')) },
  { name: 'b-paused', path: '/b/paused-page', run: (t) => t.until('paused', `/paused/.test(document.body.innerText)`) },
  { name: 'b-ended', path: '/b/ended-page', run: (t) => t.until('ended', `/has ended/.test(document.body.innerText)`) },
  { name: 'b-nothing', path: '/b/no-such-page', run: (t) => t.until('404', `/no booking page here/.test(document.body.innerText)`) },
  { name: 'b-failed', path: '/b/broken-page', run: (t) => t.until('retry', `/Retry/.test(document.body.innerText)`, 15_000) },
  // ── slice 2: a booking's own page ──
  { name: 'd-written', path: 'BOOKING:dwritten', run: (t) => t.until('booked', `/You’re booked/.test(document.body.innerText)`) },
  { name: 'd-pending', path: 'BOOKING:dpending', run: (t) => t.until('pending', `/hasn’t been sent yet/.test(document.body.innerText)`) },
  { name: 'd-unconfirmed', path: 'BOOKING:dunconfirmed', run: (t) => t.until('unconfirmed', `/not confirmed/.test(document.body.innerText)`) },
  { name: 'd-asked', path: 'BOOKING:dasked', run: (t) => t.until('asked', `/Requested/.test(document.body.innerText)`) },
  { name: 'd-declined', path: 'BOOKING:ddeclined', run: (t) => t.until('declined', `/declined/.test(document.body.innerText)`) },
  { name: 'd-lapsed', path: 'BOOKING:dlapsed', run: (t) => t.until('lapsed', `/did not answer in time/.test(document.body.innerText)`) },
  { name: 'd-taken', path: 'BOOKING:dtaken', run: (t) => t.until('taken', `/no longer open/.test(document.body.innerText)`) },
  { name: 'd-cancelled-visitor', path: 'BOOKING:dcancelvisitor', run: (t) => t.until('cancelled', `/You cancelled/.test(document.body.innerText)`) },
  { name: 'd-cancelled-owner', path: 'BOOKING:dcancelowner', run: (t) => t.until('cancelled', `/cancelled this meeting/.test(document.body.innerText)`) },
  { name: 'd-outside', path: 'BOOKING:doutside', run: (t) => t.until('outside', `/were possible until/.test(document.body.innerText)`) },
  { name: 'd-test', path: 'BOOKING:dtest', run: (t) => t.until('preview', `/Preview: no calendar was written/.test(document.body.innerText)`) },
  {
    name: 'd-calendar-menu',
    path: 'BOOKING:dwritten',
    run: async (t, phone) => {
      await t.until('booked', `/You’re booked/.test(document.body.innerText)`)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => /Add to calendar/.test(b.textContent)).setAttribute('data-add', '')`)
      await t.press('[data-add]', phone)
      await t.until('menu', `!!document.querySelector('[role="menu"]')`)
      await sleep(300)
    }
  },
  {
    name: 'd-cancel-confirm',
    path: 'BOOKING:dwritten',
    run: async (t, phone) => {
      await t.until('booked', `/You’re booked/.test(document.body.innerText)`)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Cancel').setAttribute('data-cancel', '')`)
      await t.press('[data-cancel]', phone)
      await t.until('dialog', `!!document.querySelector('[role="alertdialog"]')`)
      await sleep(400)
    }
  },
  {
    name: 'd-move',
    path: 'BOOKING:dmove',
    run: async (t, phone) => {
      await t.until('booked', `/You’re booked/.test(document.body.innerText)`)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Reschedule').setAttribute('data-move', '')`)
      await t.press('[data-move]', phone)
      await t.until('times', `!!document.querySelector('[data-start]')`)
      await t.eval('window.scrollTo(0, 0)')
    }
  },
  {
    name: 'd-move-sheet',
    path: 'BOOKING:dmove',
    run: async (t, phone) => {
      await t.until('booked', `/You’re booked/.test(document.body.innerText)`)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Reschedule').setAttribute('data-move', '')`)
      await t.press('[data-move]', phone)
      await pressSlot(t, phone, 0)
      await t.until('sheet', `/Move here/.test(document.body.innerText)`)
      await sleep(400)
    }
  },
  {
    // a cancel the service accepted, and the read after it did not answer: the result stays, with Try again
    name: 'd-cancel-refresh-failed',
    path: 'BOOKING:drefresh',
    run: async (t, phone) => {
      await t.until('booked', `/You’re booked/.test(document.body.innerText)`)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Cancel').setAttribute('data-cancel', '')`)
      await t.press('[data-cancel]', phone)
      await t.until('dialog', `!!document.querySelector('[role="alertdialog"]')`)
      await t.eval(`[...document.querySelectorAll('[role="alertdialog"] button')].find((b) => /Cancel meeting/.test(b.textContent))?.setAttribute('data-go', '')`)
      await t.press('[data-go]', phone)
      await t.until('failed', `/Couldn’t load the latest details/.test(document.body.innerText)`)
      await sleep(400)
    }
  },
  {
    // a move the service accepted, and the read after it did not answer: the new time stays, with Try again
    name: 'd-move-refresh-failed',
    path: 'BOOKING:drefresh',
    run: async (t, phone) => {
      await t.until('booked', `/You’re booked/.test(document.body.innerText)`)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Reschedule').setAttribute('data-move', '')`)
      await t.press('[data-move]', phone)
      await t.until('the open times', `document.querySelectorAll('section[data-day]').length > 3`, 15_000)
      await t.eval(`document.querySelectorAll('section[data-day]')[3].querySelector('[data-start]').setAttribute('data-press', '')`)
      await t.press('[data-press]', phone)
      await t.until('the sheet', `/Move here/.test(document.body.innerText)`)
      await sleep(450)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Move here').setAttribute('data-go', '')`)
      await t.press('[data-go]', phone)
      await t.until('failed', `/Couldn’t load the latest details/.test(document.body.innerText)`)
      await t.eval('window.scrollTo(0, 0)')
      await sleep(300)
    }
  },
  {
    // his rule passes while Move is up: the list gives way to the words that say so (its clock reads every 30 s)
    name: 'd-move-closed',
    path: 'BOOKING:dclosing',
    run: async (t, phone) => {
      await t.until('booked', `/You’re booked/.test(document.body.innerText)`)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Reschedule').setAttribute('data-move', '')`)
      await t.press('[data-move]', phone)
      await t.until('closed', `/Changes were possible until/.test(document.body.innerText)`, 45_000)
      await t.eval('window.scrollTo(0, 0)')
      await sleep(300)
    }
  },
  {
    // Move's list shares the strip: a week past the loaded days could not be checked, with Try again
    name: 'd-move-further-failed',
    path: 'BOOKING:dmovelater',
    run: async (t, phone) => {
      await t.until('booked', `/You’re booked/.test(document.body.innerText)`)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Reschedule').setAttribute('data-move', '')`)
      await t.press('[data-move]', phone)
      await t.until('times', `!!document.querySelector('[data-start]')`, 15_000)
      await laterUntil(t, /Checking the week of|Couldn’t check/)
      await t.until('failed', `/Couldn’t check the week of .+\. Try again/.test(document.querySelector('[data-meet-strip]')?.innerText ?? '')`, 8000)
      await sleep(300)
    }
  },
  {
    // moved, the calendar's update not yet written: the receipt says so, and names the new time's zone
    name: 'd-moved-waiting',
    path: 'BOOKING:dmovewait',
    run: async (t, phone) => {
      await t.until('booked', `/You’re booked/.test(document.body.innerText)`)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Reschedule').setAttribute('data-move', '')`)
      await t.press('[data-move]', phone)
      // a time a few days out, inside his rule
      await t.until('the open times', `document.querySelectorAll('section[data-day]').length > 3`, 15_000)
      await t.eval(`document.querySelectorAll('section[data-day]')[3].querySelector('[data-start]').setAttribute('data-press', '')`)
      await t.press('[data-press]', phone)
      await t.until('the sheet', `/Move here/.test(document.body.innerText)`)
      await sleep(450)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Move here').setAttribute('data-go', '')`)
      await t.press('[data-go]', phone)
      await t.until('moved', `/Moved to/.test(document.body.innerText) && /hasn’t been updated yet/.test(document.body.innerText)`)
      await t.eval('window.scrollTo(0, 0)')
    }
  },
  {
    name: 'd-cancel-wait',
    path: 'BOOKING:dwait',
    run: async (t, phone) => {
      await t.until('booked', `/You’re booked/.test(document.body.innerText)`)
      await t.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Cancel').setAttribute('data-cancel', '')`)
      await t.press('[data-cancel]', phone)
      await t.until('dialog', `!!document.querySelector('[role="alertdialog"]')`)
      await t.eval(`[...document.querySelectorAll('[role="alertdialog"] button')].find((b) => /Cancel meeting/.test(b.textContent))?.setAttribute('data-go', '')`)
      await t.press('[data-go]', phone)
      await t.until('waiting', `/still writing this meeting/.test(document.body.innerText)`)
      await sleep(300)
    }
  },
  { name: 'b-link', path: `/b/intro/call30#i=${'i'.repeat(43)}`, run: (t) => t.until('times', `!!document.querySelector('[data-start]')`) },
  { name: 'b-link-used', path: `/b/intro/call30#i=${'u'.repeat(43)}`, run: (t) => t.until('used', `/already used/.test(document.body.innerText)`) },
  { name: 'd-nothing', path: `/d/${'z'.repeat(16)}#k=${'z'.repeat(43)}`, run: (t) => t.until('404', `/no booking here/.test(document.body.innerText)`) },
  // the stylesheet's first request fails and the entry asks for it again: the page as it should be
  { name: 'css-retry', path: '/p/w7gate0000000001?nocss=once', run: (t) => t.until('gate', `!!document.querySelector('form [data-key="name"]')`) },
  // it fails both times: one plain line and Reload, not a page that looks broken
  { name: 'css-failed', path: '/p/w7gate0000000001?nocss=always', run: (t) => t.until('the line', `/did not load properly/.test(document.body.innerText)`) }
]

/** Later week, clicked in place (a tap first scrolls the sticky strip into view, and the list's scroll then sets its
 * week back), until the strip's line says what `until` names. */
async function laterUntil(t: Tab, until: RegExp): Promise<void> {
  for (let n = 0; n < 12; n++) {
    if (await t.eval<boolean>(`${until}.test(document.querySelector('[data-meet-strip]')?.innerText ?? '')`)) return
    await t.eval(`document.querySelector('[aria-label="Later week"]').click()`)
    await sleep(500)
  }
  await t.until('the strip', `${until}.test(document.querySelector('[data-meet-strip]')?.innerText ?? '')`)
}

/** Through a booking page's gate (name, and an email unless the page asks none), to its open times. */
async function bookGate(t: Tab, phone: boolean, email: string | undefined = 'jwells@example.com', times = true): Promise<void> {
  await fillGate(t, phone, email ? { email } : {})
  await submit(t, phone)
  if (times) await t.until('the open times', `!!document.querySelector('[data-start]')`, 15_000)
}
/** Every stretch loaded, as the list's end asks for them, until the foot says how far the times reach: a picture made
 * taller than the window would otherwise bring the end into the watcher's range and load more under the capture. */
async function toTheEnd(t: Tab): Promise<void> {
  const end = Date.now() + 20_000
  while (!(await t.eval<boolean>(`/Nothing more is open through/.test(document.body.innerText)`))) {
    if (Date.now() > end) throw new Error('timed out: the end of the list')
    await t.eval('window.scrollTo(0, document.documentElement.scrollHeight)')
    await sleep(300)
  }
}
/** The first open day's `n`th time pressed (the fake gives the 2nd, 3rd, 4th and 5th their states). */
async function pressSlot(t: Tab, phone: boolean, n: number): Promise<void> {
  await t.until('the open times', `!!document.querySelector('[data-start]')`, 15_000)
  await t.eval(`document.querySelectorAll('section[data-day]')[0].querySelectorAll('[data-start]')[${n}].setAttribute('data-press', '')`)
  await t.press('[data-press]', phone)
  await t.until('the sheet', `!!document.querySelector('[data-meet-sheet]')`)
  await sleep(450)
}

/** A scene's address: `BOOKING:<name>` a made booking's page, `t=AT` the first open time of the intro page's 30 minutes. */
function pathOf(path: string): string {
  if (path.startsWith('BOOKING:')) return BOOKING(path.slice(8))
  return path.replace('t=AT', `t=${openStarts(PAGES.intro!, 30, Date.now(), Date.now() + 31 * DAY)[0]}`)
}

async function shots(port: number, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true })
  const chrome = await startChromium()
  const only = value('--only')
  let failed = 0
  try {
    for (const scene of SCENES.filter((s) => !only || only.split(',').includes(s.name)))
      for (const width of [390, 1280])
        for (const scheme of ['light', 'dark'] as const) {
          const t = await Tab.open(chrome.debug)
          const name = `${scene.name}-${width}-${scheme}`
          try {
            // a made booking's scene starts from its seed: an earlier width's move or cancel is undone
            if (scene.path.startsWith('BOOKING:')) seedBookings()
            await t.size(width, scheme, scene.zone)
            // every shot starts as a first visit: no session or answer kept by an earlier one
            await t.send('Storage.clearDataForOrigin', { origin: `http://127.0.0.1:${port}`, storageTypes: 'local_storage,session_storage' })
            await t.go(`http://127.0.0.1:${port}${pathOf(scene.path)}`)
            await scene.run?.(t, width < 600)
            await sleep(250)
            // a sheet, a dialog or a menu is shot as the window shows it: a page stretched to its length would move it
            await t.shot(join(dir, `${name}.png`), !/(sheet|menu|confirm|cancel-wait|at-time|strip-|further-failed|empty-busy|empty-found)/.test(scene.name))
            console.log(`shot ${name}${t.errors.length ? ` (page threw: ${t.errors[0]})` : ''}`)
          } catch (err) {
            failed++
            console.log(`FAILED ${name}: ${(err as Error).message}${t.errors.length ? ` | page threw: ${t.errors.join(' | ').slice(0, 600)}` : ''}`)
            await t.shot(join(dir, `${name}.failed.png`)).catch(() => {})
          } finally {
            await t.send('Page.close').catch(() => {})
            t.close()
          }
        }
  } finally {
    await chrome.stop()
  }
  if (failed) process.exitCode = 1
}

// ── the paint, proven by real pointer events and keys ────────────────────
async function check(port: number): Promise<void> {
  const chrome = await startChromium()
  const results: { name: string; ok: boolean; detail: string }[] = []
  const prove = (name: string, ok: boolean, detail = '') => {
    results.push({ name, ok, detail })
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`)
  }
  const painted = (t: Tab) => t.eval<number[]>(`[...document.querySelectorAll('[role="grid"] [aria-pressed="true"]')].map((b) => Number(b.dataset.i)).sort((a, b) => a - b)`)
  const enter = async (t: Tab, phone: boolean, id: string, email?: string) => {
    await t.go(`http://127.0.0.1:${port}/p/${id}`)
    await fillGate(t, phone, email ? { email } : {})
    await submit(t, phone)
    await toGrid(t)
  }
  /** The cells a rectangle of board places holds, from the page's own places. */
  const rectOf = (t: Tab, a: [number, number], b: [number, number]) =>
    t.eval<number[]>(`[...document.querySelectorAll('[role="grid"] [data-pos]')].filter((el) => { const [c, r] = el.dataset.pos.split(':').map(Number); return c >= ${Math.min(a[0], b[0])} && c <= ${Math.max(a[0], b[0])} && r >= ${Math.min(a[1], b[1])} && r <= ${Math.max(a[1], b[1])} && el.dataset.off === undefined }).map((el) => Number(el.dataset.i)).sort((x, y) => x - y)`)
  const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i])
  try {
    const id = 'w12paging0000001'
    // a mouse drag
    {
      const t = await Tab.open(chrome.debug)
      await t.size(1280, 'light')
      await enter(t, false, id)
      await sweep(t, tile(1, 1), tile(3, 4), false)
      const want = await rectOf(t, [1, 1], [3, 4])
      prove('a mouse drag paints the rectangle across days', same(await painted(t), want), `${want.length} cells`)
      await settle(t)
      prove('the stroke saves', saved.get(id)?.split('').filter((c) => c === '1').length === want.length)
      prove('the first save puts the return key in the address', await t.eval<boolean>(`/#r=[A-Za-z0-9_-]{20,}/.test(location.hash)`))
      await sweep(t, tile(2, 2), tile(2, 3), false)
      const erased = await rectOf(t, [2, 2], [2, 3])
      prove('a stroke that begins on a painted tile erases', (await painted(t)).every((i) => !erased.includes(i)) && (await painted(t)).length === want.length - erased.length)
      // keys
      const stops = await t.eval<number>(`document.querySelectorAll('[role="grid"] [tabindex="0"]').length`)
      prove('the grid is one tab stop', stops === 1)
      // from a corner nothing has painted yet
      await t.eval(`document.querySelector('${tile(5, 0)}').focus()`)
      const start = await t.eval<string>(`document.activeElement.dataset.pos`)
      await t.key('ArrowDown')
      await t.key('ArrowRight')
      const moved = await t.eval<string>(`document.activeElement.dataset.pos`)
      const [c0, r0] = start.split(':').map(Number)
      prove('arrows move the focus', moved === `${c0! + 1}:${r0! + 1}`, `${start} → ${moved}`)
      const before = (await painted(t)).length
      await t.key(' ')
      prove('Space sets the tile', (await t.eval<string>(`document.activeElement.getAttribute('aria-pressed')`)) === 'true' && (await painted(t)).length === before + 1)
      prove('a tile is named in full', /^\w{3} \w{3} \d{1,2}, \d{1,2}:\d{2} [AP]M, free$/.test(await t.eval<string>(`document.activeElement.getAttribute('aria-label')`)))
      await t.key('ArrowDown', { shift: true })
      await t.key('ArrowDown', { shift: true })
      await t.key('ArrowLeft', { shift: true })
      const stretched = await rectOf(t, [c0! + 1, r0! + 1], [c0!, r0! + 3])
      const now = await painted(t)
      prove('Shift with arrows stretches from where Shift went down', stretched.every((i) => now.includes(i)), `${stretched.length} cells`)
      await sleep(1200)
      await settle(t)
      const kept = (saved.get(id) ?? '').split('').filter((c) => c === '1').length
      prove('the keys save too', kept === now.length, `${kept} saved, ${now.length} painted`)
      prove('no page error', t.errors.length === 0, t.errors[0] ?? '')
      await t.send('Page.close').catch(() => {})
      t.close()
    }
    // a finger
    {
      const t = await Tab.open(chrome.debug)
      await t.size(390, 'light')
      // a week of eight hours: a page with room to scroll
      await enter(t, true, 'unconfirmed00001', 'jwells@example.com')
      await t.box(tile(0, 2))
      const y0 = await t.eval<number>('scrollY')
      await sweep(t, tile(0, 2), tile(2, 6), true)
      const want = await rectOf(t, [0, 2], [2, 6])
      const got = await painted(t)
      prove('a held finger sweeps the rectangle across days', same(got, want), `${got.length} of ${want.length}`)
      prove('a paint that starts never scrolls', Math.abs((await t.eval<number>('scrollY')) - y0) < 2)
      // a tap
      const box = await t.box(tile(4, 1))
      await t.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.w / 2, y: box.y + box.h / 2 }] })
      await sleep(40)
      await t.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await sleep(100)
      prove('a tap sets one tile', (await painted(t)).length === got.length + 1)
      // a plain swipe up the grid scrolls the page and paints nothing
      const count = (await painted(t)).length
      await t.eval('window.scrollTo(0, 0)')
      await sleep(100)
      const at = await t.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('${tile(3, 6)}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: Math.min(r.y + r.height / 2, innerHeight - 40) } })()`)
      const s0 = await t.eval<number>('scrollY')
      await t.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
      for (let k = 1; k <= 10; k++) {
        await t.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x, y: at.y - k * 30 }] })
        await sleep(8)
      }
      await t.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await sleep(400)
      const s1 = await t.eval<number>('scrollY')
      prove('a plain swipe scrolls the page', s1 > s0 + 50, `${s0} → ${s1}`)
      prove('a plain swipe paints nothing', (await painted(t)).length === count)
      // on touch the switch to everyone's answers is the zone picker's 44px, the brush's too (a kit height once beat the page's)
      const heights = await t.eval<number[]>(`['[data-slot="tabs-list"]', '[data-slot="combobox-trigger"]', '[role="radiogroup"][aria-label="Paint as"]'].map((s) => Math.round(document.querySelector(s)?.getBoundingClientRect().height ?? 0))`)
      prove('on touch the switch, the zone and the brush are 44px', heights.every((h) => h === 44), heights.join(', '))
      // a second finger is ignored
      const a = await t.box(tile(5, 2))
      const b = await t.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('${tile(6, 4)}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      const p = { x: a.x + a.w / 2, y: a.y + a.h / 2, id: 1 }
      await t.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] })
      await sleep(220)
      await t.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p, { ...b, id: 2 }] })
      await t.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p, { x: b.x + 2, y: b.y + 2, id: 2 }] })
      await t.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await sleep(100)
      const second = await t.eval<boolean>(`document.querySelector('${tile(6, 4)}').getAttribute('aria-pressed') === 'true'`)
      prove('a second finger is ignored', !second)
      prove('no page error', t.errors.length === 0, t.errors[0] ?? '')
      await t.send('Page.close').catch(() => {})
      t.close()
    }
    // a booking on touch: the press, the sheet on the bottom edge, the hold and its release, Book handing over in place
    {
      const t = await Tab.open(chrome.debug)
      await t.size(390, 'light')
      await t.send('Storage.clearDataForOrigin', { origin: `http://127.0.0.1:${port}`, storageTypes: 'local_storage,session_storage' })
      await t.go(`http://127.0.0.1:${port}/b/intro/call30`)
      await bookGate(t, true)
      const first = `document.querySelectorAll('section[data-day]')[0].querySelectorAll('[data-start]')[0]`
      const start = await t.eval<string>(`${first}.dataset.start`)
      await t.eval(`${first}.setAttribute('data-press', '')`)
      const h = await t.eval<number>(`Math.round(document.querySelector('[data-press]').getBoundingClientRect().height)`)
      prove('on touch a time is a 44px button', h === 44, `${h}px`)
      const holds = holdLog.length
      await t.tap('[data-press]')
      await t.until('the sheet', `!!document.querySelector('[data-meet-sheet]')`)
      await sleep(500)
      prove('a tap on a time fills it and raises the sheet', await t.eval<boolean>(`document.querySelector('[data-press]').getAttribute('aria-pressed') === 'true' && document.querySelector('[data-meet-sheet]').closest('[role="dialog"]') !== null || document.querySelector('[data-meet-sheet]').getAttribute('role') === 'dialog'`))
      const edge = await t.eval<{ bottom: number; width: number; vh: number; vw: number }>(`(() => { const r = document.querySelector('[data-meet-sheet]').getBoundingClientRect(); return { bottom: Math.round(r.bottom), width: Math.round(r.width), vh: innerHeight, vw: innerWidth } })()`)
      // the kit's bottom sheet floats on a 12px inset (sheet.tsx): seated on the bottom edge, across the column
      prove('on a phone the sheet sits on the bottom edge', Math.abs(edge.bottom - (edge.vh - 12)) <= 1 && Math.abs(edge.width - (edge.vw - 24)) <= 1, `bottom ${edge.bottom}/${edge.vh}, width ${edge.width}/${edge.vw}`)
      await t.until('held', `/Held for you until/.test(document.body.innerText)`)
      prove('opening the sheet holds the time', holdLog.slice(holds).includes(`hold ${start}`))
      await t.eval(`[...document.querySelectorAll('[data-meet-sheet] button')].find((b) => b.textContent === 'Back').setAttribute('data-back', '')`)
      await t.tap('[data-back]')
      await t.until('closed', `!document.querySelector('[data-meet-sheet]')`)
      await sleep(200)
      prove('Back closes the sheet and lets the hold go', holdLog.slice(holds).includes('release') && (await t.eval<string>(`document.querySelector('[data-press]').getAttribute('aria-pressed')`)) === 'false')
      await t.eval('window.__stay = 1')
      await t.tap('[data-press]')
      await t.until('held', `/Held for you until/.test(document.body.innerText)`)
      await t.eval(`[...document.querySelectorAll('[data-meet-sheet] button')].find((b) => b.textContent === 'Book').setAttribute('data-book', '')`)
      await t.tap('[data-book]')
      await t.until('the booking page', `location.pathname.startsWith('/d/')`)
      prove('Book hands over to the booking’s page without a reload, the key in the fragment', await t.eval<boolean>(`window.__stay === 1 && /^#k=[A-Za-z0-9_-]{43}$/.test(location.hash) && !/k=/.test(location.search)`))
      await t.until('booked', `/You’re booked/.test(document.body.innerText)`, 12_000)
      prove('the booking reads as booked once the calendar is written', true)
      prove('no page error on the booking', t.errors.length === 0, t.errors[0] ?? '')
      await t.send('Page.close').catch(() => {})
      t.close()
    }
    // a booking by mouse and keys: the press scales, Enter opens the dialog in the middle, Escape lets it go
    {
      const t = await Tab.open(chrome.debug)
      await t.size(1280, 'light')
      await t.send('Storage.clearDataForOrigin', { origin: `http://127.0.0.1:${port}`, storageTypes: 'local_storage,session_storage' })
      await t.go(`http://127.0.0.1:${port}/b/intro/call30`)
      await bookGate(t, false)
      const first = `document.querySelectorAll('section[data-day]')[0].querySelectorAll('[data-start]')[0]`
      await t.eval(`${first}.setAttribute('data-press', '')`)
      const box = await t.box('[data-press]')
      await t.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x + box.w / 2, y: box.y + box.h / 2 })
      await t.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x + box.w / 2, y: box.y + box.h / 2, button: 'left', clickCount: 1 })
      await sleep(250)
      const scale = await t.eval<string>(`getComputedStyle(document.querySelector('[data-press]')).scale`)
      await t.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x + box.w / 2, y: box.y + box.h / 2, button: 'left', clickCount: 1 })
      prove('a pressed time scales to 0.97', scale === '0.97', scale)
      await t.until('the dialog', `!!document.querySelector('[data-meet-sheet]')`)
      await t.key('Escape')
      await t.until('closed', `!document.querySelector('[data-meet-sheet]')`)
      await sleep(300)
      prove('Escape closes the dialog and gives the focus back to the time', await t.eval<boolean>(`document.activeElement === document.querySelector('[data-press]')`))
      const holds = holdLog.length
      await t.key('Enter')
      await t.until('the dialog', `!!document.querySelector('[data-meet-sheet]')`)
      await sleep(400)
      const mid = await t.eval<{ dx: number; dy: number }>(`(() => { const r = document.querySelector('[data-meet-sheet]').getBoundingClientRect(); return { dx: Math.round(r.x + r.width / 2 - innerWidth / 2), dy: Math.round(r.y + r.height / 2 - innerHeight / 2) } })()`)
      prove('on a desktop Enter opens a dialog in the middle', Math.abs(mid.dx) <= 2 && Math.abs(mid.dy) <= 60, `${mid.dx}, ${mid.dy}`)
      await t.until('held', `/Held for you until/.test(document.body.innerText)`)
      await t.key('Escape')
      await t.until('closed', `!document.querySelector('[data-meet-sheet]')`)
      await sleep(200)
      prove('Escape lets the hold go', holdLog.slice(holds).includes('release'))
      prove('no page error by keys', t.errors.length === 0, t.errors[0] ?? '')
      await t.send('Page.close').catch(() => {})
      t.close()
    }
    // the stylesheet that did not arrive: asked for once more, else one plain line
    {
      const t = await Tab.open(chrome.debug)
      await t.size(390, 'light')
      await t.go(`http://127.0.0.1:${port}/p/w7gate0000000001?nocss=once`)
      await t.until('gate', `!!document.querySelector('form [data-key="name"]')`)
      const styled = await t.eval<boolean>(`getComputedStyle(document.documentElement).getPropertyValue('--meet-css').trim() === '1' && getComputedStyle(document.querySelector('form [data-key="name"]')).borderTopWidth === '1px'`)
      prove('a stylesheet whose first request failed is asked for again, and the page is drawn styled', styled)
      await t.go(`http://127.0.0.1:${port}/p/w7gate0000000001?nocss=always`)
      await t.until('the line', `/did not load properly/.test(document.body.innerText)`, 15_000)
      const line = await t.eval<{ alert: boolean; reload: number; form: boolean }>(`({ alert: !!document.querySelector('[role="alert"]'), reload: Math.round(document.querySelector('button')?.getBoundingClientRect().height ?? 0), form: !!document.querySelector('form') })`)
      prove('a stylesheet that never arrives leaves one line and a 44px Reload, no half-drawn page', line.alert && line.reload === 44 && !line.form, JSON.stringify(line))
      await t.send('Page.close').catch(() => {})
      t.close()
    }
  } finally {
    await chrome.stop()
  }
  const bad = results.filter((r) => !r.ok)
  console.log(`${results.length - bad.length} of ${results.length} checks passed`)
  if (bad.length) process.exitCode = 1
}

async function main(): Promise<void> {
  if (flag('--build')) {
    const r = spawnSync(process.execPath.includes('bun') ? 'node' : process.execPath, [resolve('node_modules/vite/bin/vite.js'), 'build', '--config', resolve('scripts/hosted.vite.config.ts')], { stdio: 'inherit', env: { ...process.env, TEMP_CODE_HOSTED_OUT: OUT } })
    if (r.status !== 0) throw new Error('the hosted build failed')
  }
  if (!existsSync(join(OUT, 'meet/index.html'))) throw new Error(`no meet page under ${OUT}: build it (--build, or TEMP_CODE_HOSTED_OUT=<dir> with the hosted config)`)
  const server = await serve(Number(value('--port') ?? 0))
  const origin = `http://127.0.0.1:${server.port}`
  try {
    if (value('--shots')) return await shots(server.port, resolve(value('--shots')!))
    if (flag('--check')) return await check(server.port)
    console.log(`the meeting pages on ${origin}`)
    for (const s of SCENES) console.log(`  ${s.name.padEnd(18)} ${origin}${s.path}`)
    console.log('  codes: 418203 right, 000000 expired, 999999 locked, anything else wrong; email "refuse" is refused')
    await new Promise(() => {})
  } finally {
    await server.close()
  }
}

if (import.meta.main ?? process.argv[1]?.endsWith('meet-page-dev.ts')) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
