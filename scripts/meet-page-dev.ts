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
type Session = { poll: string; name: string; email?: string; confirmed: boolean; cells: string; sent: boolean; key?: string; wrong: number; test: boolean }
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
  m = /^\/m\/code(\/again)?$/.exec(path)
  if (m && req.method === 'POST') {
    const s = sessionOf(req)
    if (!s) return refuse(res, 401, 'session', 'This visit has ended. Enter again to go on.')
    if (m[1]) return json(res, 200, { ok: true, confirm: POLLS[s.poll]!.confirm === 'capped' ? 'capped' : 'sent' })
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
  if (/^\/m\/face\//.test(path)) return json(res, 404, { error: 'no face' })
  return json(res, 404, { error: 'not found' })
}

// ── the server ───────────────────────────────────────────────────────────
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' }
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
function shell(res: ServerResponse, path: string): void {
  const file = join(OUT, 'meet/index.html')
  if (!existsSync(file)) {
    res.writeHead(500, { 'Content-Type': 'text/plain' })
    res.end(`no build at ${OUT}: build the hosted pages first (--build)`)
    return
  }
  const id = /^\/p\/([A-Za-z0-9_-]{16})/.exec(path)?.[1]
  const p = id ? POLLS[id] : undefined
  const title = p && !p.broken ? `${p.title} · ${OWNER.name}` : 'Landon Hale'
  const desc = p ? `${OWNER.name} asks when you are free. ${JOB}.` : JOB
  const html = readFileSync(file, 'utf8').replaceAll('__MEET_TITLE__', escapeHtml(title)).replaceAll('__MEET_DESC__', escapeHtml(desc))
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" })
  res.end(html)
}
function hosted(res: ServerResponse, path: string): void {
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
    const path = new URL(req.url ?? '/', 'http://x').pathname
    if (path.startsWith('/m/')) return void api(req, res, path).catch((err) => json(res, 500, { error: String(err) }))
    if (path.startsWith('/w/hosted/')) return hosted(res, path)
    if (/^\/(p|b|d)\//.test(path)) return shell(res, path)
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
class Tab {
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
    const codes: Record<string, [string, number, string?]> = { ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39], ' ': ['Space', 32, ' '], Enter: ['Enter', 13, '\r'], Tab: ['Tab', 9], Shift: ['ShiftLeft', 16] }
    const [code, vk, text] = codes[key]!
    const modifiers = o.shift ? 8 : 0
    await this.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers })
  }
  /** The whole page: the window made as tall as the page for the picture, then put back. */
  async shot(file: string): Promise<void> {
    const m = await this.eval<{ w: number; h: number; vh: number; dpr: number; mobile: boolean }>(`({ w: innerWidth, h: document.documentElement.scrollHeight, vh: innerHeight, dpr: devicePixelRatio, mobile: matchMedia('(pointer: coarse)').matches })`)
    const tall = Math.min(Math.max(m.h, m.vh), 4000)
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

async function startChromium(): Promise<{ debug: number; stop: () => Promise<void> }> {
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
      await t.until('preview code', `/Preview code/.test(document.body.innerText)`)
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
  { name: 'book-stub', path: '/b/intro', run: (t) => t.until('stub', `/not built yet/.test(document.body.innerText)`) }
]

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
            await t.size(width, scheme, scene.zone)
            await t.go(`http://127.0.0.1:${port}${scene.path}`)
            await scene.run?.(t, width < 600)
            await sleep(250)
            await t.shot(join(dir, `${name}.png`))
            console.log(`shot ${name}${t.errors.length ? ` (page threw: ${t.errors[0]})` : ''}`)
          } catch (err) {
            failed++
            console.log(`FAILED ${name}: ${(err as Error).message}`)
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
