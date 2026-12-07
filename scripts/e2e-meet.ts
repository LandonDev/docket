/**
 * Meeting pickers, end to end (docs/agents/work-meet.md "Proofs"): dummy visitors on the real public page, through
 * the real Work service listener and its `/m/*` routes, against LifeOS's REAL meet functions running on a scratch
 * in-memory database (LifeOS's stand-in: convex-test behind Convex's HTTP API). His own side (make, publish, report,
 * pick) calls the same functions on a session fenced to the job, as Docket's window does.
 *
 *   --poll   three visitors answer a poll at 1280 and 390 px: the gate with a domain rule and a question, the confirm
 *            code (read from the scratch outbox, never mailed), painting by a mouse drag, by a held finger and by keys,
 *            "if needed", the return link, the names rule; then his report's counts, the pick's queued calendar act
 *            read back, close and reopen; a days-only and a weekly poll on a phone
 *   --book   a booking page with two lengths at 1280 and 390 px: the lengths, the gate and the code, open times that
 *            leave out his busy time in any job, the hold, Book, the wait while the calendar writes (this script
 *            plays the worker: it takes the queued act and answers done, or a clash), a time taken first with the
 *            next three, one upcoming booking an address, the .ics and the calendar links; then a page that asks
 *            first: a request he approves, one he declines, one that lapses; paused; deleted
 *   --outlook a page on his Outlook calendar, carried by Docket's own Outlook route (the real `OutlookRoute`) over
 *            a fake Outlook: the confirm code leaves through it; with no computer present the write waits and reads
 *            pending, then goes when one comes; the code that does not leave in 20 seconds may be passed by; a time
 *            Outlook's live check finds taken; a sign-in that ended keeps the booking and his Retry carries it
 *   --change a change of mind: the visitor's Reschedule and Cancel on the booking's own page, refused while the
 *            calendar is writing and once his rule forbids it; his own move and cancel from Docket's calls; the
 *            calendar flowing back (a meeting he moved there moves the booking, one gone from two full syncs is
 *            cancelled); the reminder mail
 *   --preview his Preview of a draft poll and a draft page: a ticket in the address opens what no stranger can, the
 *            code is shown on the page and mailed to no one, an answer and a booking are test rows (no calendar act,
 *            no mail, no contact, nothing on his agenda), and the draft stays closed without the ticket. The steps
 *            scripts/e2e-meet-public.ts drives through the real subdomain
 *   --phone  not a proof by itself: it serves one dummy poll and one dummy booking page at a Cloudflare quick tunnel
 *            (the service told that origin is its meeting host) so a real phone, or a simulator on the Mac, can open
 *            them (TC_PHONE_TUNNEL=0 TC_PHONE_PORT=<port>: no tunnel, the loopback port alone, reached from the Mac
 *            by `ssh -L <port>:127.0.0.1:<port> box`); it plays the calendar's worker while it waits, and ends when TC_PHONE_STOP's file appears or after
 *            25 minutes, writing what the visitors left as counts. The two addresses go to TC_PHONE_OUT's file
 *
 * Nothing real is touched: no LifeOS deployment, no calendar, no mail, no installed app. Every person is "TempCode
 * proof …" at example.com. The Work service runs in this process on a loopback port of its own (an isolated
 * instance serves the meeting routes on loopback), never 7695.
 *
 * Run on the box (after building the hosted pages into a scratch folder, which the script does unless TC_HOSTED
 * names one):
 *   env -u ELECTRON_RUN_AS_NODE bun --preload scripts/lib/electron-stub.ts scripts/e2e-meet.ts --poll
 *
 *   TC_LIFEOS=<dir>     a LifeOS checkout with `bun run standin` (default /srv/agents/work/lifeos-worktrees/meet-proof)
 *   TC_HOSTED=<dir>     a hosted build (out/hosted's shape); left out, built into the scratch folder
 *   TC_PROOF_OUT=<dir>  pictures and report.md (default: the main checkout's .temp-code/plans/meet/proofs/<leg>)
 *   TC_PROOF_KEEP=1     keep the scratch folder
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { LifeosClient } from '../src/main/server/work/lifeos/ctx'
import { FakeOffice } from '../src/main/server/work/office/fake'
import { ensureRouteTables, OutlookRoute } from '../src/main/server/work/office/route'
import { servicePaths } from '../src/main/server/work/service/config'
import { MEET_LIMITS } from '../src/main/server/work/service/routes/meet'
import { startWorkService, type RunningService } from '../src/main/server/work/service/serve'
import { proof, sleep, startChromium, startStandin, Tab, type Standin } from './lib/meetProof'

const FLAGS = process.argv.slice(2)
const LEG = (['poll', 'book', 'outlook', 'change', 'preview', 'phone'] as const).find((l) => FLAGS.includes(`--${l}`)) ?? null
if (!LEG) {
  console.error('Which leg? --poll, --book, --outlook, --change, --preview or --phone')
  process.exit(2)
}
const ROOT = resolve(import.meta.dirname, '..')
const LIFEOS = process.env.TC_LIFEOS ?? '/srv/agents/work/lifeos-worktrees/meet-proof'
const OUT = process.env.TC_PROOF_OUT ?? join('/srv/agents/work/temp-code/.temp-code/plans/meet/proofs', LEG)
const scratch = mkdtempSync(join(tmpdir(), 'tc-meet-e2e-'))
const p = proof()
/** Every tab the proof opened: on a failure each is pictured and its words printed (dummy people only). */
const tabs: Tab[] = []
const openTab = async (debug: number): Promise<Tab> => {
  const t = await Tab.open(debug)
  tabs.push(t)
  return t
}
const DAY = 86_400_000

interface Seed {
  sector: string
  otherSector: string
  zone: string
  calendar: { account: string; calendarId: string; route: 'google'; sourceId: string }
  outlook: { account: string; sector: string; route: 'local' }
  people: { name: string; email: string }[] | unknown
}

function hostedDir(): string {
  if (process.env.TC_HOSTED) return process.env.TC_HOSTED
  const out = join(scratch, 'hosted')
  const built = spawnSync(process.execPath.includes('bun') ? 'node' : process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--config', join(ROOT, 'scripts/hosted.vite.config.ts')], { cwd: ROOT, env: { ...process.env, TEMP_CODE_HOSTED_OUT: out }, encoding: 'utf8' })
  if (built.status !== 0 || !existsSync(join(out, 'meet', 'index.html'))) throw new Error(`the hosted pages did not build: ${(built.stderr || built.stdout || '').slice(-600)}`)
  return out
}

/** `YYYY-MM-DD` of the next Monday after today, in UTC terms (the seed's events sit on next week's Monday and Tuesday). */
function nextMonday(now: number): string {
  const d = new Date(now)
  const add = ((8 - d.getUTCDay()) % 7) || 7
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + add)).toISOString().slice(0, 10)
}
const addDays = (date: string, n: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
const publicId = (n: number): string => `TcProofPoll${String(n).padStart(5, '0')}`

// ── a visitor's steps on the page ────────────────────────────────────────
const painted = (t: Tab): Promise<number[]> => t.eval(`[...document.querySelectorAll('[role="grid"] [aria-pressed="true"]')].map((b) => Number(b.dataset.i)).sort((a, b) => a - b)`)
const tile = (col: number, row: number): string => `[role="grid"] [data-pos="${col}:${row}"]`
const toGrid = (t: Tab): Promise<void> => t.until('the grid', `!!document.querySelector('[role="grid"] [data-i]') && !document.querySelector('[aria-busy="true"]')`)
const saved = (t: Tab): Promise<void> => t.until('saved', `/Saved/.test(document.querySelector('footer')?.textContent ?? '')`, 12_000)
const text = (t: Tab): Promise<string> => t.eval(`document.body.innerText`)

async function gate(t: Tab, phone: boolean, o: { name: string; email?: string; choice?: boolean }): Promise<void> {
  await t.until('the gate', `!!document.querySelector('form [data-key="name"]')`)
  await t.type('[data-key="name"]', o.name)
  if (o.email !== undefined) await t.type('[data-key="email"]', o.email)
  if (o.choice) await t.press('form [role="radio"]', phone)
  // The gate's nonce must be 1.2 s old: a person takes longer than that; the page waits it out too.
  await sleep(1300)
  await t.press('form button[type="submit"]', phone)
}

/** The six digits of the newest code mail, read from the scratch outbox: nothing was mailed. */
async function codeFor(lifeos: Standin, after: number): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const got = await lifeos.own<{ count: number; rows: { message?: { text?: string } }[] }>('table', { table: 'outbox', order: 'desc', limit: 1 })
    const code = got.count > after ? /\b(\d{6})\b/.exec(got.rows[0]?.message?.text ?? '')?.[1] : undefined
    if (code) return code
    await sleep(150)
  }
  throw new Error('no code mail was queued')
}
const outboxCount = async (lifeos: Standin): Promise<number> => (await lifeos.own<{ count: number }>('table', { table: 'outbox', limit: 1 })).count

async function confirm(t: Tab, lifeos: Standin, before: number): Promise<void> {
  await t.until('the code step', `!!document.querySelector('input[autocomplete="one-time-code"]')`)
  const code = await codeFor(lifeos, before)
  await t.type('input[autocomplete="one-time-code"]', code)
}

async function pollLeg(lifeos: Standin, service: RunningService, debug: number): Promise<void> {
  const base = `http://127.0.0.1:${service.port}`
  const seed = await lifeos.own<Seed>('seed')
  const S = seed.sector
  // The seed's events sit on a Monday and a Tuesday: the poll's days start on that Monday.
  const seeded = (await lifeos.own<{ rows: { startsAt: number; sector: string }[] }>('table', { table: 'events', limit: 50 })).rows
  const first = Math.min(...seeded.map((e) => e.startsAt))
  const monday = Number.isFinite(first) ? new Intl.DateTimeFormat('en-CA', { timeZone: seed.zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(first) : nextMonday(Date.now())
  const dates = [monday, addDays(monday, 1), addDays(monday, 2)]
  const target = { account: seed.calendar.account, calendarId: seed.calendar.calendarId, route: 'google' as const }
  const asked = [1, 2, 3].map((n) => ({ name: `TempCode proof ${['One', 'Two', 'Three'][n - 1]}`, email: `proof-${n}@example.com`, must: n === 1 }))

  // ── he makes and publishes a poll, as his window does (a session fenced to the job) ──
  const poll = {
    title: 'TempCode proof kickoff',
    note: 'A proof poll. Nothing here is real.',
    mode: 'times',
    dates,
    window: { from: 9 * 60, to: 12 * 60 },
    slot: 30,
    length: 60,
    zone: seed.zone,
    place: { kind: 'video', video: 'meet' },
    gate: { email: 'required', domains: ['example.com'], questions: [{ id: 'side', label: 'Which side are you on?', type: 'choice', required: true, options: ['Staff', 'Captain'] }] },
    confirmEmail: true,
    onlyFree: true,
    showNames: true,
    anyone: true,
    invitees: asked,
    target,
    closesAt: Date.now() + 6 * DAY,
    keepDays: 30
  }
  const made = await lifeos.call<{ id: string; rev: number }>('mutation', 'meet:savePoll', { sector: S, poll }, S)
  const id = publicId(1)
  // A draft is not there for a stranger.
  p.step('a draft poll answers 404 to a stranger', (await fetch(`${base}/m/poll/${id}`)).status === 404)
  const pub = await lifeos.call<{ path: string }>('mutation', 'meet:publish', { kind: 'poll', id: made.id, rev: made.rev, publicId: id }, S)
  p.step('his Publish gives the poll its address', pub.path === `/p/${id}`)
  const front = (await (await fetch(`${base}/m/poll/${id}`)).json()) as Record<string, unknown>
  p.step('a stranger with the address reads the title, the gate and no answers', front.title === poll.title && front.state === 'open' && !('cells' in front) && !('people' in front) && !JSON.stringify(front).includes('proof-1@example.com'))
  const shell = await (await fetch(`${base}/p/${id}`)).text()
  p.step("the page's title tags carry his title and name, and nothing of the poll's answers", shell.includes('<title>TempCode proof kickoff') && !shell.includes('example.com'))
  p.step('a POST from another origin is refused', (await fetch(`${base}/m/poll/${id}/enter`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}' })).status === 403)

  // ── visitor 1: a desktop, a mouse; a person he asked, and must attend ──
  const v1 = await openTab(debug)
  await v1.size(1280, 'light', { zone: seed.zone, caller: '203.0.113.11' })
  await v1.go(`${base}/p/${id}`)
  await v1.shot(join(OUT, '01-gate-1280.png'))
  // The domain rule lands on the email field, in its words.
  let mails = await outboxCount(lifeos)
  await gate(v1, false, { name: 'TempCode proof One', email: 'proof-1@elsewhere.test', choice: true })
  await v1.until('the domain refusal on the field', `!!document.querySelector('[data-key="email"][aria-invalid="true"]')`)
  p.step('an address outside his domain is refused on the email field', /example\.com/.test(await text(v1)) && (await outboxCount(lifeos)) === mails)
  await v1.eval(`(() => { const el = document.querySelector('[data-key="email"]'); el.focus(); el.select() })()`)
  await v1.type('[data-key="email"]', 'proof-1@example.com')
  await sleep(1300)
  await v1.press('form button[type="submit"]', false)
  await confirm(v1, lifeos, mails)
  await toGrid(v1)
  p.step('visitor 1 passes the gate and the code and reaches the grid', true)
  const off = await v1.eval<number>(`document.querySelectorAll('[role="grid"] [data-i][data-off]').length`)
  // His busy time in ANY job is simply not offered: Monday 10:00 and 10:30 (this job) and Tuesday 9:00 (another job).
  p.step('his busy time across jobs shows as not offered, and nothing more', off === 3, `${off} cells not offered`)
  // Tuesday 9:30 to Wednesday 11:00: eight offered cells.
  await v1.sweep(tile(1, 1), tile(2, 4), false)
  const drag = await painted(v1)
  await saved(v1)
  p.step('a mouse drag paints a rectangle across days and saves', drag.length >= 6, `${drag.length} cells`)
  p.step('the first save puts the return key in the address', await v1.eval<boolean>(`/#r=[A-Za-z0-9_-]{43}$/.test(location.hash)`))
  await v1.shot(join(OUT, '02-grid-mine-1280.png'))
  const back = await v1.eval<string>(`location.href`)

  // ── visitor 2: a phone, a held finger; "if needed" ──
  const v2 = await openTab(debug)
  await v2.size(390, 'dark', { zone: 'America/Los_Angeles', caller: '203.0.113.12' })
  await v2.go(`${base}/p/${id}`)
  await v2.shot(join(OUT, '03-gate-390.png'))
  mails = await outboxCount(lifeos)
  await gate(v2, true, { name: 'TempCode proof Two', email: 'proof-2@example.com', choice: true })
  await confirm(v2, lifeos, mails)
  await toGrid(v2)
  await v2.sweep(tile(0, 0), tile(1, 1), true)
  const held = await painted(v2)
  await saved(v2)
  // Monday and Tuesday, 9:00 and 9:30: four cells swept, of which Tuesday 9:00 is not offered and stays unpainted.
  p.step('a held finger sweeps a rectangle on a phone, a time not offered stays out, and it saves', held.length === 3, `${held.length} cells`)
  await v2.eval(`[...document.querySelectorAll('[role="radio"]')].find((r) => /if needed/i.test(r.closest('label')?.textContent ?? r.parentElement?.textContent ?? ''))?.click()`)
  await v2.tap(tile(2, 4))
  await saved(v2)
  await v2.shot(join(OUT, '04-grid-mine-390.png'))

  // ── visitor 3: keys alone; not asked, anyone with the link may answer ──
  const v3 = await openTab(debug)
  await v3.size(1280, 'dark', { zone: 'Europe/London', caller: '203.0.113.13' })
  await v3.go(`${base}/p/${id}`)
  mails = await outboxCount(lifeos)
  await gate(v3, false, { name: 'TempCode proof Visitor', email: 'visitor-3@example.com', choice: true })
  await confirm(v3, lifeos, mails)
  await toGrid(v3)
  await v3.eval(`document.querySelector('[role="grid"] [tabindex="0"]').focus()`)
  await v3.key('ArrowRight')
  await v3.key('ArrowRight')
  await v3.key(' ')
  await v3.key('ArrowDown', { shift: true })
  await v3.key('ArrowDown', { shift: true })
  const keyed = await painted(v3)
  await saved(v3)
  p.step('the grid is painted by keys alone: arrows, Space, Shift to stretch', keyed.length === 3, `${keyed.length} cells`)
  p.step('the grid is one tab stop with cells named in full', (await v3.eval<number>(`document.querySelectorAll('[role="grid"] [tabindex="0"]').length`)) === 1 && /free|not free|if needed/i.test(await v3.eval<string>(`document.querySelector('[role="grid"] [data-i]').getAttribute('aria-label') ?? ''`)))
  // Everyone's answers: names (he left them on), never an address.
  await v3.eval(`[...document.querySelectorAll('[role="tab"], button')].find((b) => b.textContent.trim() === 'Everyone')?.click()`)
  await v3.until('everyone', `/free/i.test(document.body.innerText)`)
  await v3.shot(join(OUT, '05-grid-everyone-1280.png'))
  const everyone = await v3.eval<string>(`document.documentElement.outerHTML`)
  p.step("everyone's answers show names and no address of anyone else", !everyone.includes('proof-1@example.com') && !everyone.includes('proof-2@example.com'))

  // ── LifeOS holds exactly what each painted ──
  const rows = (await lifeos.own<{ rows: { who: { email?: string; confirmedAt?: number }; cells: string }[] }>('table', { table: 'meetAnswers', limit: 50 })).rows
  const cellsOf = (email: string): string => rows.find((r) => r.who.email === email)?.cells ?? ''
  const ones = (s: string, c = '1'): number => [...s].filter((x) => x === c).length
  p.step('LifeOS holds three answers, each confirmed by its code', rows.length === 3 && rows.every((r) => typeof r.who.confirmedAt === 'number'))
  p.step("each answer's cells are what its visitor painted", ones(cellsOf('proof-1@example.com')) === drag.length && ones(cellsOf('proof-2@example.com')) === held.length && ones(cellsOf('proof-2@example.com'), '2') === 1 && ones(cellsOf('visitor-3@example.com')) === keyed.length, `${drag.length}, ${held.length} + 1 if needed, ${keyed.length}`)

  // ── the return link: back with no gate, the same cells ──
  const again = await openTab(debug)
  await again.size(1280, 'light', { zone: seed.zone, caller: '203.0.113.11' })
  await again.go(back)
  await toGrid(again)
  p.step('the return link opens their own answer with no gate', (await painted(again)).length === drag.length)

  // ── his report, on the job's session ──
  type Report = { answers: { _id: string; confirmed: boolean; invitee?: number; cells: string }[]; invitees: { email: string; state: string }[]; ranked: { free: string[]; ifNeeded: string[]; lostMust: string[]; mine: boolean }[]; busy: string; cells: unknown[] }
  const report = await lifeos.call<Report>('query', 'meet:report', { id: made.id }, S)
  const state = (email: string): string => report.invitees.find((i) => i.email === email)?.state ?? ''
  p.step('his report counts three answers; two of the three he asked have answered', report.answers.length === 3 && state('proof-1@example.com') !== 'no-answer' && state('proof-2@example.com') !== 'no-answer' && state('proof-3@example.com') === 'no-answer')
  p.step('the report ranks times, best first, and marks his own busy cells', report.ranked.length > 0 && report.ranked[0]!.lostMust.length === 0 && ones(report.busy) === 3 && report.busy.length === report.cells.length, `${report.ranked.length} ranked`)
  let refused = false
  try {
    await lifeos.call('query', 'meet:report', { id: made.id }, seed.otherSector)
  } catch {
    refused = true
  }
  p.step("another job's session cannot read the report", refused)
  let botRefused = false
  try {
    await lifeos.call('mutation', 'meet:closePoll', { id: made.id }, `bot:${S}`)
  } catch {
    botRefused = true
  }
  p.step('a bot key cannot close the poll', botRefused)

  // ── his pick: the calendar act is queued, read back ──
  const start = Date.parse(`${dates[2]}T15:00:00Z`)
  const picked = await lifeos.call<{ opId?: string; eventId?: string }>('mutation', 'meet:pick', { id: made.id, start, end: start + 3_600_000, attendees: ['proof-1@example.com', 'proof-2@example.com'], video: 'meet' }, S)
  const op = (await lifeos.own<{ rows: { _id: string; kind: string; status: string; route: string; payload: { title?: string; attendees?: string[]; invite?: string[]; meet?: { kind: string; check: boolean; video?: string } } }[] }>('table', { table: 'calendarOps', order: 'desc', limit: 1 })).rows[0]
  const invited = JSON.stringify(op?.payload ?? {})
  p.step("the pick queues one calendar create on the job's calendar", !!picked.opId && op?._id === picked.opId && op.kind === 'create' && op.status === 'queued' && op.route === 'google')
  p.step("the act carries the poll's title, the two people he ticked, a Meet link and no live check", op?.payload.title === poll.title && invited.includes('proof-1@example.com') && invited.includes('proof-2@example.com') && !invited.includes('visitor-3@example.com') && op?.payload.meet?.kind === 'poll' && op.payload.meet.check === false && op.payload.meet.video === 'meet')
  const events = (await lifeos.own<{ rows: { _id: string; meet?: { kind: string }; startsAt: number }[] }>('table', { table: 'events', limit: 200 })).rows
  p.step('the meeting stands on his agenda at once, marked as the poll\'s', events.filter((e) => e.meet?.kind === 'poll' && e.startsAt === start).length === 1)
  // The same address again is no new load to a browser: reload it, as a person coming back does.
  await again.send('Page.reload', { ignoreCache: true })
  await again.until('picked', `/picked/i.test(document.body.innerText)`)
  await again.shot(join(OUT, '06-picked-1280.png'))
  p.step('the respondent\'s own link shows the picked time', true)

  // ── reopen, then close: the page follows ──
  await lifeos.call('mutation', 'meet:reopenPoll', { id: made.id, closesAt: Date.now() + 3 * DAY }, S)
  p.step('a reopened poll takes answers again', ((await (await fetch(`${base}/m/poll/${id}`)).json()) as { state: string }).state === 'open')
  await lifeos.call('mutation', 'meet:closePoll', { id: made.id }, S)
  await again.send('Page.reload', { ignoreCache: true })
  await again.until('closed', `/closed/i.test(document.body.innerText)`)
  await again.shot(join(OUT, '07-closed-1280.png'))
  p.step('a closed poll says so and paints nothing', ((await (await fetch(`${base}/m/poll/${id}`)).json()) as { state: string }).state === 'closed')

  // ── a days-only and a weekly poll, on a phone, with no confirmation ──
  for (const [n, kind, shape] of [
    [2, 'days', { mode: 'days', dates: [0, 1, 2, 3, 4].map((d) => addDays(monday, d)) }],
    [3, 'weekly', { mode: 'weekly', weekdays: [1, 3, 5], window: { from: 9 * 60, to: 11 * 60 } }]
  ] as const) {
    const other = { ...poll, title: `TempCode proof ${kind}`, ...shape, invitees: [], confirmEmail: false, gate: { email: 'optional', domains: [], questions: [] }, onlyFree: false, place: { kind: 'later' } } as Record<string, unknown>
    if (kind === 'days') delete other.window
    else delete other.dates
    const m = await lifeos.call<{ id: string; rev: number }>('mutation', 'meet:savePoll', { sector: S, poll: other }, S)
    await lifeos.call('mutation', 'meet:publish', { kind: 'poll', id: m.id, rev: m.rev, publicId: publicId(n) }, S)
    const t = await openTab(debug)
    await t.size(390, 'light', { zone: 'America/Denver', caller: `203.0.113.${20 + n}` })
    await t.go(`${base}/p/${publicId(n)}`)
    await gate(t, true, { name: `TempCode proof ${kind} visitor` })
    let reached = true
    await toGrid(t).catch(() => (reached = false))
    const cells = reached ? await t.eval<number>(`document.querySelectorAll('[role="grid"] [data-i]').length`) : 0
    if (reached && cells > 1) {
      await t.tap(`[role="grid"] [data-i="0"]`)
      await t.tap(`[role="grid"] [data-i="1"]`)
      await saved(t).catch(() => {})
    }
    await t.shot(join(OUT, `${n === 2 ? '08' : '09'}-${kind}-390.png`))
    const answers = (await lifeos.own<{ rows: { pollId: string; cells: string }[] }>('table', { table: 'meetAnswers', limit: 50 })).rows.filter((r) => r.pollId === m.id)
    p.step(`a ${kind} poll draws its cells from LifeOS's own shape and saves a phone's taps`, reached && cells > 1 && answers.length === 1 && ones(answers[0]!.cells) === 2, `${cells} cells on the page`)
    t.close()
  }

  const threw = [v1, v2, v3, again].flatMap((t) => t.errors)
  p.step('no page threw', threw.length === 0, threw.slice(0, 2).join(' | '))
  for (const t of [v1, v2, v3, again]) t.close()
}

// ── a booking page ───────────────────────────────────────────────────────
type Op = { _id: string; kind: string; status: string; route: string; payload: { title?: string; meet?: { kind: string; check: boolean; video?: string; quiet?: boolean; span?: unknown } } }
type Booking = { _id: string; pageId: string; state: string; calendar: string; start: number; publicId: string; join?: string; who: { email?: string; confirmedAt?: number; personId?: string }; lapsesAt?: number }

/**
 * The worker's part, played here: every act queued for the account is taken, then answered done (with the id and
 * the link a calendar would give) or as a clash the live check found. No calendar is called.
 */
async function carry(lifeos: Standin, account: string, how: 'done' | 'clash'): Promise<Op[]> {
  const ops = await lifeos.own<Op[]>('run', { path: 'calendarOps:due', args: { account } })
  for (const [i, op] of ops.entries()) {
    await lifeos.own('run', { path: 'calendarOps:claim', args: { id: op._id } })
    if (how === 'clash') await lifeos.own('run', { path: 'calendarOps:conflicted', args: { id: op._id } })
    else await lifeos.own('run', { path: 'calendarOps:done', args: { id: op._id, providerEventId: `tcproof${Date.now()}${i}`, checked: 'live', ...(op.payload.meet?.video === 'meet' ? { joinUrl: 'https://meet.example.com/tc-proof' } : {}) } })
  }
  return ops
}
const bookings = async (lifeos: Standin): Promise<Booking[]> => (await lifeos.own<{ rows: Booking[] }>('table', { table: 'meetBookings', limit: 100 })).rows
const offered = (t: Tab): Promise<number[]> => t.eval(`[...document.querySelectorAll('[data-start]')].map((b) => Number(b.dataset.start))`)
const toTimes = (t: Tab): Promise<void> => t.until('the open times', `!!document.querySelector('[data-start]')`)
const sheet = (t: Tab): Promise<string> => t.eval(`document.querySelector('[role="dialog"]')?.innerText ?? ''`)
/** Presses the button that says exactly `words`, in the sheet when one is open. */
async function say(t: Tab, words: string, phone: boolean): Promise<void> {
  const mark = `tc-${Math.random().toString(36).slice(2, 8)}`
  await t.until(`a button "${words}"`, `(() => { const b = [...(document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') ?? document).querySelectorAll('button, a, [role="menuitem"]')].find((b) => b.textContent.trim() === ${JSON.stringify(words)} && !b.disabled); if (b) b.setAttribute('data-proof', ${JSON.stringify(mark)}); return !!b })()`)
  await t.press(`[data-proof="${mark}"]`, phone)
}
/** Waits for the page to say something; a booking's page asks again by itself only just after Book, so then it is loaded again. */
async function reads(t: Tab, what: string, re: RegExp): Promise<void> {
  const expr = `${re}.test(document.body.innerText)`
  try {
    await t.until(what, expr, 6_000)
  } catch {
    await t.send('Page.reload', { ignoreCache: true })
    await t.until(what, expr, 10_000)
  }
}
/** Picks a time, waits for the hold, and presses the sheet's verb. */
async function book(t: Tab, start: number, verb: 'Book' | 'Request', phone: boolean): Promise<void> {
  await t.press(`[data-start="${start}"]`, phone)
  await t.until('the hold', `/Held for you until/.test(document.querySelector('[role="dialog"]')?.innerText ?? '')`)
  await say(t, verb, phone)
}
const onDetails = (t: Tab): Promise<void> => t.until("the booking's own page", `/^\\/d\\/[A-Za-z0-9_-]{16}$/.test(location.pathname) && /#k=[A-Za-z0-9_-]{43}$/.test(location.hash)`)

async function bookLeg(lifeos: Standin, service: RunningService, debug: number): Promise<void> {
  const base = `http://127.0.0.1:${service.port}`
  const seed = await lifeos.own<Seed>('seed')
  const S = seed.sector
  const account = seed.calendar.account
  const target = { account, calendarId: seed.calendar.calendarId, route: 'google' as const }
  const rules = { before: 15, after: 15, startEvery: 30, notice: 240, horizonDays: 30, perDay: 4, tentativeBusy: true, allDayBusy: false, travel: true, busySectors: [] }
  const slug = 'tempcode-proof'
  const page = {
    slug,
    title: 'TempCode proof intro',
    note: 'A proof page. Nothing here is real.',
    types: [
      { id: 'quick', minutes: 30, place: { kind: 'video', video: 'meet' }, questions: [] },
      { id: 'long', minutes: 60, place: { kind: 'phone', calls: 'them' }, questions: [{ id: 'about', label: 'What is it about?', type: 'short', required: true }] }
    ],
    hours: 'saved',
    rules,
    mode: 'instant',
    change: { allowed: true, untilMinutes: 120 },
    gate: { email: 'required', domains: [], questions: [] },
    confirmEmail: true,
    limits: {},
    target,
    zone: seed.zone
  }
  const events = (await lifeos.own<{ rows: { startsAt: number; endsAt: number; busy?: string }[] }>('table', { table: 'events', limit: 50 })).rows
  /** Whether a start of `minutes` would touch an event that blocks time, with the page's room before and after. */
  const clashes = (s: number, minutes: number): boolean => events.some((e) => e.busy !== 'free' && s - rules.before * 60_000 < e.endsAt && s + (minutes + rules.after) * 60_000 > e.startsAt)

  // ── he makes and publishes a page, as his window does ──
  const made = await lifeos.call<{ id: string; rev: number }>('mutation', 'meet:savePage', { sector: S, page }, S)
  p.step('a draft page answers 404 to a stranger', (await fetch(`${base}/m/page/${slug}`)).status === 404)
  const pub = await lifeos.call<{ path: string }>('mutation', 'meet:publish', { kind: 'page', id: made.id, rev: made.rev }, S)
  p.step('his Publish gives the page its address', pub.path === `/b/${slug}`)
  const twin = await lifeos.call<{ ok?: boolean; code?: string }>('mutation', 'meet:savePage', { sector: S, page: { ...page, title: 'TempCode proof twin' } }, S)
  p.step('a second page may not take the same address', twin.ok === false && twin.code === 'slug-taken')
  const front = (await (await fetch(`${base}/m/page/${slug}`)).json()) as { state: string; types: unknown[] }
  p.step('a stranger reads the title and the two lengths, and nothing of his calendar', front.state === 'live' && front.types.length === 2 && !JSON.stringify(front).includes(account) && !('target' in front) && !('rules' in front))
  p.step('the open times are not given without a visit', (await fetch(`${base}/m/page/${slug}/slots?type=quick&from=${Date.now()}&to=${Date.now() + 7 * DAY}`)).status === 401)

  // ── visitor 1: a desktop; the lengths, the gate, the code, the times ──
  const v1 = await openTab(debug)
  await v1.size(1280, 'light', { zone: seed.zone, caller: '203.0.113.31' })
  await v1.go(`${base}/b/${slug}`)
  await v1.until('the lengths', `document.querySelectorAll('nav[aria-label="Lengths"] li button').length === 2`)
  await v1.shot(join(OUT, '01-lengths-1280.png'))
  await v1.click('nav[aria-label="Lengths"] li:first-child button')
  let mails = await outboxCount(lifeos)
  await gate(v1, false, { name: 'TempCode proof One', email: 'proof-1@example.com' })
  await confirm(v1, lifeos, mails)
  await toTimes(v1)
  await v1.shot(join(OUT, '02-times-1280.png'))
  const open1 = await offered(v1)
  p.step('visitor 1 picks a length, passes the gate and the code and sees open times', open1.length > 0 && (await v1.eval<string>('location.pathname')) === `/b/${slug}/quick`, `${open1.length} times`)
  p.step('no open time touches his busy time in any job, with its room before and after', open1.every((s) => !clashes(s, 30)), `${events.filter((e) => e.busy !== 'free').length} events block`)
  const free = events.find((e) => e.busy === 'free')
  p.step('time he marked free is offered', !free || open1.some((s) => s >= free.startsAt && s < free.endsAt))

  // ── visitor 2: a phone, straight to one length; the same list, before anyone booked ──
  const v2 = await openTab(debug)
  await v2.size(390, 'dark', { zone: 'America/Los_Angeles', caller: '203.0.113.32' })
  await v2.go(`${base}/b/${slug}/quick`)
  mails = await outboxCount(lifeos)
  await gate(v2, true, { name: 'TempCode proof Two', email: 'proof-2@example.com' })
  await confirm(v2, lifeos, mails)
  await toTimes(v2)
  await v2.shot(join(OUT, '03-times-390.png'))
  p.step('a direct link to one length opens its times on a phone', (await offered(v2)).length === open1.length)

  // ── visitor 1 books: the hold, the wait, the calendar's answer ──
  const first = open1[0]!
  await v1.click(`[data-start="${first}"]`)
  await v1.until('the hold', `/Held for you until/.test(document.querySelector('[role="dialog"]')?.innerText ?? '')`)
  await v1.shot(join(OUT, '04-held-1280.png'))
  const holds = (await lifeos.own<{ count: number }>('table', { table: 'meetHolds', limit: 1 })).count
  p.step('picking a time holds it', holds === 1 && /TempCode proof One/.test(await sheet(v1)))
  await say(v1, 'Book', false)
  await onDetails(v1)
  await v1.until('the wait', `/Booking your time/.test(document.body.innerText)`)
  await v1.shot(join(OUT, '05-booking-1280.png'))
  let rows = await bookings(lifeos)
  p.step('Book makes one booking that waits on the calendar, and the meeting stands on his agenda at once', rows.length === 1 && rows[0]!.state === 'booking' && rows[0]!.calendar === 'queued' && rows[0]!.start === first)
  const ops1 = await carry(lifeos, account, 'done')
  const act = ops1[0]
  p.step('one checked create was queued: his title, a Meet link, a live check, quiet for a proof', ops1.length === 1 && act?.kind === 'create' && act.payload.meet?.kind === 'booking' && act.payload.meet.check === true && act.payload.meet.video === 'meet' && act.payload.meet.quiet === true && JSON.stringify(act.payload).includes('proof-1@example.com'))
  await reads(v1, 'booked', /You.re booked/)
  await v1.until('the link', `!!document.querySelector('a[href="https://meet.example.com/tc-proof"]')`)
  await v1.shot(join(OUT, '06-booked-1280.png'))
  rows = await bookings(lifeos)
  p.step("the page says booked and gives the meeting's link once the calendar wrote it", rows[0]!.state === 'booked' && rows[0]!.calendar === 'written' && rows[0]!.join === 'https://meet.example.com/tc-proof')
  p.step('a confirmed address is matched to his contact', typeof rows[0]!.who.confirmedAt === 'number' && typeof rows[0]!.who.personId === 'string')
  const k1 = await v1.eval<string>(`location.hash.slice(3)`)
  const id1 = await v1.eval<string>(`location.pathname.slice(3)`)

  // ── the file and the calendar links ──
  const ics = await fetch(`${base}/m/booking/${id1}/ics`, { headers: { Authorization: `Bearer k:${k1}` } })
  const icsText = await ics.text()
  p.step('the .ics is a calendar file of this one meeting', ics.status === 200 && /text\/calendar/.test(ics.headers.get('content-type') ?? '') && /BEGIN:VEVENT/.test(icsText) && !icsText.includes('proof-2@example.com'))
  p.step("a booking's page is closed without its key", (await fetch(`${base}/m/booking/${id1}`)).status !== 200 && (await fetch(`${base}/m/booking/${id1}`, { headers: { Authorization: `Bearer k:${'x'.repeat(43)}` } })).status !== 200)
  // By keys: the menu opens on Enter, as it does for a person who tabs to it.
  await v1.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Add to calendar').focus()`)
  await v1.key('Enter')
  await v1.until('the menu', `!!document.querySelector('a[href^="https://calendar.google.com/calendar/render?"]')`)
  p.step('Add to calendar offers the file, Google and Outlook', await v1.eval<boolean>(`!!document.querySelector('a[href^="https://outlook.office.com/calendar/"]') && [...document.querySelectorAll('[role="menuitem"]')].some((i) => /\\.ics/.test(i.textContent))`))
  await v1.key('Escape')

  // ── visitor 2 taps the time that just went: taken, with the next three ──
  await v2.tap(`[data-start="${first}"]`)
  await v2.until('taken', `/just taken/.test(document.querySelector('[role="dialog"]')?.innerText ?? '')`)
  await v2.shot(join(OUT, '07-taken-390.png'))
  const next = await v2.eval<number>(`document.querySelectorAll('[role="dialog"] .grid button').length`)
  p.step('a time booked a moment ago says so and offers the next three', next === 3 && (await bookings(lifeos)).length === 1, `${next} offered`)
  await v2.tap('[role="dialog"] .grid button')
  await v2.until('the hold', `/Held for you until/.test(document.querySelector('[role="dialog"]')?.innerText ?? '')`)
  await say(v2, 'Book', true)
  await onDetails(v2)
  // The calendar's live check finds something there: the booking is taken, never doubled.
  await carry(lifeos, account, 'clash')
  await reads(v2, 'taken by the calendar', /no longer open/)
  await v2.shot(join(OUT, '08-clash-390.png'))
  rows = await bookings(lifeos)
  const lost = rows.find((b) => b.who.email === 'proof-2@example.com')
  p.step("a clash the calendar's own check finds takes the time back and offers others", lost?.state === 'taken' && (await v2.eval<number>(`document.querySelectorAll('.grid.grid-cols-3 button').length`)) > 0)
  await v2.tap('.grid.grid-cols-3 button')
  await v2.until('the hold', `/Held for you until/.test(document.querySelector('[role="dialog"]')?.innerText ?? '')`)
  await say(v2, 'Book', true)
  await onDetails(v2)
  await carry(lifeos, account, 'done')
  await reads(v2, 'booked', /You.re booked/)
  await v2.shot(join(OUT, '09-booked-390.png'))
  rows = await bookings(lifeos)
  p.step('the next time offered books', rows.filter((b) => b.who.email === 'proof-2@example.com' && b.state === 'booked' && b.calendar === 'written').length === 1)

  // ── one upcoming booking an address ──
  await v1.go(`${base}/b/${slug}/quick`)
  await toTimes(v1)
  const open2 = await offered(v1)
  p.step('booked times are no longer offered', !open2.includes(first) && open2.length < open1.length)
  await v1.click(`[data-start="${open2.at(-1)}"]`)
  await v1.until('an answer', `/Held for you until|already/i.test(document.querySelector('[role="dialog"]')?.innerText ?? '')`)
  if (/Held for you until/.test(await sheet(v1))) {
    await say(v1, 'Book', false)
    await sleep(1500)
  }
  rows = await bookings(lifeos)
  p.step('an address that holds an upcoming booking here cannot take a second', rows.filter((b) => b.who.email === 'proof-1@example.com').length === 1 && (await v1.eval<boolean>(`location.pathname.startsWith('/b/')`)))
  await v1.shot(join(OUT, '10-already-1280.png'))

  // ── his side: the page's bookings, on the job's session ──
  type Row = { _id: string; state: string; calendar: string; who: { name: string; confirmed: boolean; invited: boolean } }
  const his = await lifeos.call<Row[]>('query', 'meet:bookings', { pageId: made.id }, S)
  p.step('his page lists both bookings, each on the calendar and invited', his.filter((b) => b.state === 'booked' && b.calendar === 'written' && b.who.confirmed && b.who.invited).length === 2, `${his.length} rows`)
  // Refused, or answered as a page that is not there: nothing of this job either way.
  const foreign = await lifeos.call<Row[] | null>('query', 'meet:bookings', { pageId: made.id }, seed.otherSector).catch(() => null)
  p.step("another job's session reads none of the bookings", !foreign?.length)

  // ── a page that asks first, with no code: a request ──
  const ask = { ...page, slug: 'tempcode-proof-ask', title: 'TempCode proof by request', types: [{ id: 'talk', minutes: 30, place: { kind: 'later' }, questions: [] }], mode: 'ask', confirmEmail: false, gate: { email: 'optional', domains: [], questions: [] } }
  const made2 = await lifeos.call<{ id: string; rev: number }>('mutation', 'meet:savePage', { sector: S, page: ask }, S)
  await lifeos.call('mutation', 'meet:publish', { kind: 'page', id: made2.id, rev: made2.rev }, S)
  const v3 = await openTab(debug)
  await v3.size(390, 'light', { zone: 'Europe/London', caller: '203.0.113.33' })
  await v3.go(`${base}/b/${ask.slug}`)
  await gate(v3, true, { name: 'TempCode proof Visitor', email: 'visitor-3@example.com' })
  await toTimes(v3)
  const open3 = await offered(v3)
  p.step("a second page leaves out the first page's bookings too", open3.length > 0 && !open3.includes(first))
  const wanted = open3[0]!
  await book(v3, wanted, 'Request', true)
  await onDetails(v3)
  await reads(v3, 'requested', /Requested/)
  await v3.shot(join(OUT, '11-requested-390.png'))
  rows = await bookings(lifeos)
  const request = rows.find((b) => b.pageId === made2.id)
  p.step('a request waits on him and nothing is queued for the calendar', request?.state === 'asked' && request.calendar === 'none' && (await carry(lifeos, account, 'done')).length === 0)
  const list = await lifeos.call<{ pages: { _id: string; requests: number; needsHim: boolean }[] }>('query', 'meet:list', { sector: S }, S)
  p.step('his list says the page has a request that needs him', list.pages.find((r) => r._id === made2.id)?.requests === 1 && list.pages.find((r) => r._id === made2.id)?.needsHim === true)
  const during = await lifeos.call<{ slots: number[] }>('query', 'meet:slots', { pageId: made.id, typeId: 'quick', from: wanted - DAY, to: wanted + DAY }, S)
  p.step('a request holds its time on every page', !during.slots.includes(wanted))
  let botRefused = false
  await lifeos.call('mutation', 'meet:decide', { id: request!._id, approve: true }, `bot:${S}`).catch(() => (botRefused = true))
  p.step('a bot key cannot approve a request', botRefused && (await bookings(lifeos)).find((b) => b._id === request!._id)?.state === 'asked')
  await lifeos.call('mutation', 'meet:decide', { id: request!._id, approve: true }, S)
  const ops3 = await carry(lifeos, account, 'done')
  await reads(v3, 'booked', /You.re booked/)
  await v3.shot(join(OUT, '12-approved-390.png'))
  const told = await text(v3)
  p.step('his Approve books it; an address not confirmed is not invited, and the page says so', ops3.length === 1 && !JSON.stringify(ops3[0]!.payload).includes('visitor-3@example.com') && /not mailed|not confirmed/i.test(told))

  // ── declined, then lapsed ──
  const v4 = await openTab(debug)
  await v4.size(1280, 'dark', { zone: seed.zone, caller: '203.0.113.34' })
  await v4.go(`${base}/b/${ask.slug}`)
  await gate(v4, false, { name: 'TempCode proof Fourth' })
  await toTimes(v4)
  const open4 = await offered(v4)
  await book(v4, open4[0]!, 'Request', false)
  await onDetails(v4)
  await reads(v4, 'requested', /Requested/)
  const second = (await bookings(lifeos)).find((b) => b.pageId === made2.id && b.state === 'asked')
  await lifeos.call('mutation', 'meet:decide', { id: second!._id, approve: false }, S)
  await reads(v4, 'declined', /declined this request/)
  await v4.shot(join(OUT, '13-declined-1280.png'))
  await say(v4, 'See other times', false)
  await toTimes(v4)
  const open5 = await offered(v4)
  p.step('a declined request says so, and its time is open again', open5.includes(open4[0]!))
  await book(v4, open5[0]!, 'Request', false)
  await onDetails(v4)
  await reads(v4, 'requested', /Requested/)
  const third = (await bookings(lifeos)).find((b) => b.pageId === made2.id && b.state === 'asked')

  // ── paused, and back ──
  await lifeos.call('mutation', 'meet:setPageState', { id: made.id, state: 'paused' }, S)
  await v1.send('Page.reload', { ignoreCache: true })
  await v1.until('paused', `/paused/.test(document.body.innerText)`)
  await v1.shot(join(OUT, '14-paused-1280.png'))
  p.step('a paused page says so and gives no times', (await fetch(`${base}/m/page/${slug}`).then((r) => r.json() as Promise<{ state: string }>)).state === 'paused' && !(await v1.eval<boolean>(`!!document.querySelector('[data-start], form')`)))
  await lifeos.call('mutation', 'meet:setPageState', { id: made.id, state: 'live' }, S)

  // ── a request he leaves lapses (the scratch clock is moved; nothing after this reads the time) ──
  const lapses = third?.lapsesAt ?? 0
  const clock = await lifeos.own<{ now: number }>('tick', { ms: 0 })
  if (lapses > clock.now) await lifeos.own('tick', { ms: lapses - clock.now + 60_000 })
  await reads(v4, 'lapsed', /did not answer in time/)
  await v4.shot(join(OUT, '15-lapsed-1280.png'))
  p.step('a request he leaves lapses, and the page says so', (await bookings(lifeos)).find((b) => b._id === third?._id)?.state === 'lapsed', lapses ? '' : 'no lapse time on the request')

  // ── deleted ──
  await lifeos.call('mutation', 'meet:removePage', { id: made2.id }, S)
  await v3.go(`${base}/b/${ask.slug}?gone`)
  await v3.until('nothing here', `/no booking page here/i.test(document.body.innerText)`)
  p.step('a deleted page is not there, and its bookings went with it', (await fetch(`${base}/m/page/${ask.slug}`)).status === 404 && (await bookings(lifeos)).every((b) => b.pageId !== made2.id))

  const all = [v1, v2, v3, v4]
  const threw = all.flatMap((t) => t.errors)
  p.step('no page threw', threw.length === 0, threw.slice(0, 2).join(' | '))
  for (const t of all) t.close()
}

// ── a page on Outlook ────────────────────────────────────────────────────
async function outlookLeg(lifeos: Standin, service: RunningService, debug: number): Promise<void> {
  const base = `http://127.0.0.1:${service.port}`
  const seed = await lifeos.own<Seed>('seed')
  const P = seed.outlook.sector
  const account = seed.outlook.account
  const target = { account, route: 'local' as const }

  // Docket's own route, as the host runs it, over a fake Outlook; LifeOS is the stand-in, asked as the owner.
  const db = new DatabaseSync(':memory:')
  ensureRouteTables(db)
  const office = new FakeOffice()
  office.addresses = [account]
  const client: LifeosClient = {
    query: (fn, args = {}) => lifeos.call('query', fn, args),
    mutation: (fn, args = {}) => lifeos.call('mutation', fn, args),
    action: (fn, args = {}) => lifeos.call('action', fn, args)
  }
  const said: string[] = []
  const route = new OutlookRoute({ db, lifeos: () => client, carrier: office, host: 'env_proof', log: (line) => said.push(line) })
  const row = async (email: string): Promise<(Booking & { calendarError?: string; checked?: string }) | undefined> => (await bookings(lifeos)).findLast((b) => b.who.email === email)
  const meetings = (): number => office.calendar.filter((e) => e.subject !== 'Busy').length

  const rules = { before: 0, after: 0, startEvery: 30, notice: 240, horizonDays: 30, tentativeBusy: true, allDayBusy: false, travel: true, busySectors: [] }
  const slug = 'tempcode-proof-outlook'
  const page = { slug, title: 'TempCode proof office hours', types: [{ id: 'talk', minutes: 30, place: { kind: 'video', video: 'teams' }, questions: [] }], hours: 'saved', rules, mode: 'instant', change: { allowed: true, untilMinutes: 120 }, gate: { email: 'required', domains: [], questions: [] }, confirmEmail: true, limits: {}, target, zone: seed.zone }

  const targets = await lifeos.call<{ targets: { route: string; account: string; video: string[] }[] }>('query', 'meet:targets', { sector: P }, P)
  const local = targets.targets.find((t) => t.route === 'local')
  p.step("the job's Outlook calendar is a target that makes a Teams link, and no Meet link", local?.account === account && JSON.stringify(local.video) === '["teams"]')
  const meetLink = await lifeos.call<{ ok?: boolean }>('mutation', 'meet:savePage', { sector: P, page: { ...page, types: [{ ...page.types[0]!, place: { kind: 'video', video: 'meet' } }] } }, P).catch(() => ({ ok: false }))
  p.step('a page on Outlook may not promise a Google Meet link', meetLink.ok === false)
  const made = await lifeos.call<{ id: string; rev: number }>('mutation', 'meet:savePage', { sector: P, page }, P)
  await lifeos.call('mutation', 'meet:publish', { kind: 'page', id: made.id, rev: made.rev }, P)

  // ── Outlook is open on a computer: the code leaves through it ──
  await route.beat()
  const v1 = await openTab(debug)
  await v1.size(1280, 'light', { zone: seed.zone, caller: '203.0.113.41' })
  await v1.go(`${base}/b/${slug}`)
  await gate(v1, false, { name: 'TempCode proof Office One', email: 'office-1@example.com' })
  await v1.until('the code step', `!!document.querySelector('input[autocomplete="one-time-code"]')`)
  await route.pump()
  const mail = office.sent.at(-1)
  const code = /(?<![#\d])(\d{6})(?!\d)/.exec((mail?.html ?? '').replace(/<style[\s\S]*?<\/style>/g, ''))?.[1]
  p.step("the confirm code leaves through Outlook's carrier, to the visitor alone", office.sent.length === 1 && mail?.to.length === 1 && mail.to[0] === 'office-1@example.com' && !!code)
  await v1.type('input[autocomplete="one-time-code"]', code ?? '')
  await toTimes(v1)
  const open1 = await offered(v1)

  // ── his Outlook's busy time reaches the page: LifeOS reads no Outlook calendar, so the box reports it ──
  const slotsNow = (from: number, to: number): Promise<number[]> =>
    v1.eval(`(async () => { const k = Object.keys(sessionStorage).find((x) => x.startsWith('tc-meet:s:')); const t = JSON.parse(sessionStorage.getItem(k)).token; const r = await fetch('/m/page/${slug}/slots?type=talk&from=${from}&to=${to}', { headers: { authorization: 'Bearer s:' + t } }); return (await r.json()).slots ?? [] })()`)
  const held = open1[1]!
  const before = await slotsNow(open1[0]!, open1[0]! + 12 * 3_600_000)
  office.addBusy({ start: new Date(held).toISOString(), end: new Date(held + 30 * 60_000).toISOString(), status: 'tentative' })
  await route.reportBusy()
  const after = await slotsNow(open1[0]!, open1[0]! + 12 * 3_600_000)
  p.step("a time his Outlook shows as tentative, once the box reports it, is no longer offered", before.includes(held) && !after.includes(held) && after.includes(open1[0]!))

  // ── no computer takes the write: the booking stands, and reads pending ──
  await book(v1, open1[0]!, 'Book', false)
  await onDetails(v1)
  let b1 = await row('office-1@example.com')
  const act = (await lifeos.own<{ rows: Op[] }>('table', { table: 'calendarOps', order: 'desc', limit: 1 })).rows[0]
  p.step("Book queues one checked create on Outlook's route, asking for a Teams meeting", act?.kind === 'create' && act.route === 'local' && act.status === 'queued' && act.payload.meet?.check === true && act.payload.meet.video === 'teams' && b1?.state === 'booking')
  // A minute on LifeOS's clock with no carrier.
  await lifeos.own('tick', { ms: 61_000 })
  b1 = await row('office-1@example.com')
  const attention = await lifeos.call<{ kind: string }[]>('query', 'meet:attention', {})
  p.step('with no computer present for a minute the booking stays booked and its calendar reads pending, with the reason', b1?.state === 'booked' && b1.calendar === 'pending' && !!b1.calendarError && attention.some((a) => a.kind === 'calendar.pending'))
  await reads(v1, 'booked, the invitation to follow', /invitation hasn.t been sent yet/)
  await v1.shot(join(OUT, '01-pending-1280.png'))
  p.step('the visitor is told the truth: booked, the invitation will follow', /You.re booked/.test(await text(v1)) && meetings() === 0)

  // ── a computer comes: the route carries it, after a live check ──
  await route.beat()
  await route.pump()
  b1 = await row('office-1@example.com')
  const meeting = office.calendar.find((e) => e.subject !== 'Busy')
  p.step('when Outlook comes back the route checks the calendar live and writes the meeting, inviting the confirmed address', b1?.calendar === 'written' && b1.checked === 'live' && meetings() === 1 && JSON.stringify(meeting?.attendees ?? []).includes('office-1@example.com') && office.log.some((l) => l.verb === 'busyIn'))
  p.step('the meeting is made with its Teams link, which the booking keeps', !!meeting?.joinUrl && b1?.join === meeting.joinUrl && office.log.some((l) => l.verb === 'createTeamsEvent') && !said.some((l) => /without its Teams link/.test(l)))
  await v1.send('Page.reload', { ignoreCache: true })
  await v1.until('invited', `/invitation went to/.test(document.body.innerText)`)
  p.step("the visitor's page shows the Teams link to join", (await text(v1)).includes(meeting!.joinUrl!.replace(/^https?:\/\//, '')))
  await v1.shot(join(OUT, '02-written-1280.png'))

  // ── the code does not leave: after 20 seconds the visitor may go on without it ──
  const v2 = await openTab(debug)
  await v2.size(390, 'dark', { zone: seed.zone, caller: '203.0.113.42' })
  await v2.go(`${base}/b/${slug}`)
  await gate(v2, true, { name: 'TempCode proof Office Two', email: 'office-2@example.com' })
  await v2.until('the code step', `!!document.querySelector('input[autocomplete="one-time-code"]')`)
  p.step('a code is not passed by before it is slow', !/Go on without the code/.test(await text(v2)))
  await lifeos.own('tick', { ms: 21_000 })
  await v2.until('the way on', `/Go on without the code/.test(document.body.innerText)`, 8_000)
  await v2.shot(join(OUT, '03-slow-code-390.png'))
  await say(v2, 'Go on without the code', true)
  await toTimes(v2)
  p.step('a code that has not left in 20 seconds may be passed by', office.sent.length === 1)

  // ── Outlook's live check finds the time taken: nothing is written ──
  const open2 = await offered(v2)
  const wanted = open2[0]!
  await book(v2, wanted, 'Book', true)
  await onDetails(v2)
  office.addBusy({ start: new Date(wanted).toISOString(), end: new Date(wanted + 30 * 60_000).toISOString() })
  await route.pump()
  await reads(v2, 'taken', /no longer open/)
  await v2.shot(join(OUT, '04-taken-390.png'))
  let b2 = await row('office-2@example.com')
  p.step("a time Outlook's own calendar holds is taken back, and no meeting is made", b2?.state === 'taken' && meetings() === 1)

  // ── a sign-in that ended: the booking is kept, pending, and his Retry carries it ──
  await v2.tap('.grid.grid-cols-3 button')
  await v2.until('the hold', `/Held for you until/.test(document.querySelector('[role="dialog"]')?.innerText ?? '')`)
  await say(v2, 'Book', true)
  await onDetails(v2)
  office.down()
  await route.pump()
  b2 = await row('office-2@example.com')
  const alerts = (await lifeos.own<{ rows: { kind: string }[] }>('table', { table: 'alerts', limit: 50 })).rows.filter((a) => a.kind === 'send-failed').length
  p.step("Outlook's sign-in ended: the booking is kept and reads pending with the reason, with no alarm", b2?.state === 'booked' && b2.calendar === 'pending' && !!b2.calendarError && alerts === 0 && meetings() === 1)
  office.up()
  let botRefused = false
  await lifeos.call('mutation', 'meet:retry', { id: b2!._id }, `bot:${P}`).catch(() => (botRefused = true))
  await lifeos.call('mutation', 'meet:retry', { id: b2!._id }, P)
  await route.beat()
  await route.pump()
  b2 = await row('office-2@example.com')
  const second = office.calendar.filter((e) => e.subject !== 'Busy').at(-1)
  p.step('his Retry sends it again and it is written; an address that passed the code by is not invited', botRefused && b2?.calendar === 'written' && meetings() === 2 && (second?.attendees ?? []).length === 0)
  await v2.send('Page.reload', { ignoreCache: true })
  await v2.until('booked', `/You.re booked/.test(document.body.innerText)`)
  await v2.shot(join(OUT, '05-unconfirmed-390.png'))
  p.step('the page says the invitation was not mailed to an address that was not confirmed', /not mailed|not confirmed/i.test(await text(v2)))

  const threw = [v1, v2].flatMap((t) => t.errors)
  p.step('no page threw', threw.length === 0, threw.slice(0, 2).join(' | '))
  for (const t of [v1, v2]) t.close()
}

// ── a change of mind ─────────────────────────────────────────────────────
async function changeLeg(lifeos: Standin, service: RunningService, debug: number): Promise<void> {
  const base = `http://127.0.0.1:${service.port}`
  const seed = await lifeos.own<Seed>('seed')
  const S = seed.sector
  const account = seed.calendar.account
  const target = { account, calendarId: seed.calendar.calendarId, route: 'google' as const }
  const rules = { before: 0, after: 0, startEvery: 30, notice: 240, horizonDays: 30, tentativeBusy: true, allDayBusy: false, travel: true, busySectors: [] }
  const slug = 'tempcode-proof-change'
  const page = { slug, title: 'TempCode proof catch-up', types: [{ id: 'talk', minutes: 30, place: { kind: 'video', video: 'meet' }, questions: [] }], hours: 'saved', rules, mode: 'instant', change: { allowed: true, untilMinutes: 120 }, remind: 60, gate: { email: 'required', domains: [], questions: [] }, confirmEmail: true, limits: {}, target, zone: seed.zone }
  const made = await lifeos.call<{ id: string; rev: number }>('mutation', 'meet:savePage', { sector: S, page }, S)
  await lifeos.call('mutation', 'meet:publish', { kind: 'page', id: made.id, rev: made.rev }, S)
  const row = async (email: string): Promise<(Booking & { cancelledBy?: string; changed?: { by: string; what: string } }) | undefined> => (await bookings(lifeos)).findLast((b) => b.who.email === email)
  const slots = async (around: number): Promise<number[]> => (await lifeos.call<{ slots: number[] }>('query', 'meet:slots', { pageId: made.id, typeId: 'talk', from: around - DAY, to: around + DAY }, S)).slots
  /** A call a page would make with the booking's key, by hand. */
  const withKey = (t: Tab, path: string, body?: unknown): Promise<{ status: number; code?: string; start?: number; state?: string }> =>
    t.eval(`fetch(location.pathname.replace('/d/', '/m/booking/') + ${JSON.stringify(path)}, { method: ${body === undefined ? "'GET'" : "'POST'"}, headers: { Authorization: 'Bearer k:' + location.hash.slice(3), 'Content-Type': 'application/json' }${body === undefined ? '' : `, body: ${JSON.stringify(JSON.stringify(body))}`} }).then(async (r) => ({ status: r.status, ...(await r.json().catch(() => ({}))) }))`)
  /** A visitor through the gate and the code, booked on the first open time at or after `from`, the calendar written. */
  async function visitor(n: number, width: number, from = 0): Promise<{ t: Tab; start: number }> {
    const t = await openTab(debug)
    await t.size(width, n % 2 ? 'light' : 'dark', { zone: seed.zone, caller: `203.0.113.${50 + n}` })
    await t.go(`${base}/b/${slug}`)
    const mails = await outboxCount(lifeos)
    await gate(t, width < 600, { name: `TempCode proof Change ${n}`, email: `change-${n}@example.com` })
    await confirm(t, lifeos, mails)
    await toTimes(t)
    const start = (await offered(t)).find((x) => x >= from)!
    await book(t, start, 'Book', width < 600)
    await onDetails(t)
    await carry(lifeos, account, 'done')
    await reads(t, 'booked', /You.re booked/)
    return { t, start }
  }

  // ── the visitor moves it ──
  const { t: v1, start: first } = await visitor(1, 1280)
  await say(v1, 'Reschedule', false)
  await v1.until('the open times', `/Pick a new time/.test(document.body.innerText) && !!document.querySelector('[data-start]')`)
  await v1.shot(join(OUT, '01-move-1280.png'))
  const moves = await offered(v1)
  const next = moves.find((x) => x > first + 2 * 3_600_000)!
  await v1.click(`[data-start="${next}"]`)
  await say(v1, 'Move here', false)
  await v1.until('moved', `/Moved to/.test(document.body.innerText)`)
  await v1.shot(join(OUT, '02-moved-1280.png'))
  let b1 = await row('change-1@example.com')
  const queued = await lifeos.own<Op[]>('run', { path: 'calendarOps:due', args: { account } })
  p.step("Reschedule moves the booking at once and queues one checked update of the same meeting", b1?.start === next && b1.state === 'booked' && queued.length === 1 && queued[0]!.kind === 'update' && queued[0]!.payload.meet?.check === true)
  const around = await slots(first)
  p.step('the old time is open again and the new one is taken', around.includes(first) && !around.includes(next))
  // The worker has taken the act and not yet answered: a second change waits.
  await lifeos.own('run', { path: 'calendarOps:claim', args: { id: queued[0]!._id } })
  const early = await withKey(v1, '/move', { start: first })
  p.step('a change while the calendar is writing the meeting is refused for the moment, and nothing moves', early.status === 409 && early.code === 'wait' && (await row('change-1@example.com'))?.start === next)
  await lifeos.own('run', { path: 'calendarOps:done', args: { id: queued[0]!._id, providerEventId: 'tcproofmoved', checked: 'live' } })

  // ── the visitor cancels ──
  await say(v1, 'Cancel', false)
  await v1.until('the question', `!!document.querySelector('[role="alertdialog"]')`)
  await v1.shot(join(OUT, '03-cancel-ask-1280.png'))
  await say(v1, 'Cancel meeting', false)
  await v1.until('cancelled', `/You cancelled this meeting/.test(document.body.innerText)`)
  await v1.shot(join(OUT, '04-cancelled-1280.png'))
  b1 = await row('change-1@example.com')
  const gone = await carry(lifeos, account, 'done')
  p.step('Cancel frees the time and takes the meeting off his calendar', b1?.state === 'cancelled' && b1.cancelledBy === 'visitor' && gone.length === 1 && gone[0]!.kind === 'cancel' && (await slots(next)).includes(next))
  const after = await withKey(v1, '/move', { start: first })
  p.step('a cancelled booking cannot be moved', after.status === 410 && after.code === 'closed')

  // ── his rule: no changes ──
  const { t: v2, start: second } = await visitor(2, 390)
  const doc = await lifeos.call<{ rev: number }>('query', 'meet:page', { id: made.id }, S)
  await lifeos.call('mutation', 'meet:savePage', { id: made.id, sector: S, page: { ...page, change: { allowed: false, untilMinutes: 0 } } }, S)
  await v2.send('Page.reload', { ignoreCache: true })
  await v2.until('the booking', `/You.re booked/.test(document.body.innerText)`)
  await v2.shot(join(OUT, '05-no-changes-390.png'))
  const closed = await withKey(v2, '/cancel', {})
  p.step('where his page allows no changes the visitor is offered none and a cancel is refused', typeof doc.rev === 'number' && !/Reschedule/.test(await text(v2)) && closed.status === 403 && closed.code === 'too-late' && (await row('change-2@example.com'))?.state === 'booked')

  // ── his own move and cancel, from Docket's calls ──
  const b2 = await row('change-2@example.com')
  const his = (await slots(second)).find((x) => x > second + 3_600_000)!
  let botRefused = false
  await lifeos.call('mutation', 'meet:moveBooking', { id: b2!._id, start: his }, `bot:${S}`).catch(() => (botRefused = true))
  await lifeos.call('mutation', 'meet:moveBooking', { id: b2!._id, start: his }, S)
  const hisOps = await carry(lifeos, account, 'done')
  const moved = await withKey(v2, '')
  p.step("his own Move takes the booking and its meeting to the new time, whatever the visitor's rule; a bot key cannot", botRefused && hisOps.length === 1 && hisOps[0]!.kind === 'update' && moved.start === his)
  await lifeos.call('mutation', 'meet:cancelBooking', { id: b2!._id }, S)
  await v2.send('Page.reload', { ignoreCache: true })
  await v2.until('cancelled by him', `/cancelled this meeting/.test(document.body.innerText)`)
  await v2.shot(join(OUT, '06-he-cancelled-390.png'))
  const hisCancel = await carry(lifeos, account, 'done')
  p.step('his own Cancel says so on their page and takes the meeting off the calendar', (await row('change-2@example.com'))?.cancelledBy === 'owner' && !/You cancelled/.test(await text(v2)) && hisCancel.length === 1 && hisCancel[0]!.kind === 'cancel')
  await lifeos.call('mutation', 'meet:savePage', { id: made.id, sector: S, page }, S)

  // ── his calendar flows back ──
  const { t: v3, start: third } = await visitor(3, 1280, first + 2 * DAY)
  type Ev = { _id: string; uid?: string; title: string; startsAt: number; endsAt: number; meet?: { kind: string }; source: string }
  const eventsNow = async (): Promise<Ev[]> => (await lifeos.own<{ rows: Ev[] }>('table', { table: 'events', limit: 200 })).rows
  const meeting = (await eventsNow()).find((e) => e.meet?.kind === 'booking' && e.startsAt === third)!
  const filler = { uid: 'tempcode-proof-filler@example.com', title: 'TempCode proof filler', startsAt: third + 6 * 3_600_000, endsAt: third + 7 * 3_600_000 }
  /** A full sync of his Google calendar around the meeting, naming these events alone. */
  const sync = (rows: { uid: string; title: string; startsAt: number; endsAt: number }[]): Promise<unknown> =>
    lifeos.own('run', {
      path: 'events:syncFeed',
      args: { sourceId: seed.calendar.sourceId, from: third - DAY, to: third + 2 * DAY, events: rows.map((r) => ({ ...r, allDay: false, busy: 'busy' })), provider: rows.map((r) => ({ uid: r.uid, providerEventId: r.uid, attendees: [] })) }
    })
  const mine = { uid: meeting.uid!, title: meeting.title, startsAt: meeting.startsAt, endsAt: meeting.endsAt }
  await sync([mine, filler])
  const adopted = (await eventsNow()).filter((e) => e.uid === meeting.uid)
  p.step("the calendar's own copy of the meeting takes the placeholder's place: one event, not two", !!meeting.uid && adopted.length === 1 && adopted[0]!.source === 'gcal')
  await sync([{ ...mine, startsAt: third + 3_600_000, endsAt: third + 3_600_000 + 30 * 60_000 }, filler])
  let b3 = await row('change-3@example.com')
  await v3.send('Page.reload', { ignoreCache: true })
  await v3.until('the booking', `/You.re booked/.test(document.body.innerText)`)
  p.step('a meeting he moved in his calendar moves the booking, and their page follows', b3?.start === third + 3_600_000 && b3.changed?.by === 'calendar' && (await withKey(v3, '')).start === third + 3_600_000)

  // ── the reminder (LifeOS's clock moves to an hour before; nothing after this reads open times) ──
  const before = await outboxCount(lifeos)
  const clock = await lifeos.own<{ now: number }>('tick', { ms: 0 })
  await lifeos.own('tick', { ms: Math.max(0, third + 3_600_000 - 60 * 60_000 - clock.now) + 30_000 })
  const reminder = (await lifeos.own<{ count: number; rows: { message?: { to?: unknown; subject?: string; text?: string } }[] }>('table', { table: 'outbox', order: 'desc', limit: 1 }))
  p.step('an hour before, the reminder is queued once, to the confirmed address, at the moved time', reminder.count === before + 1 && JSON.stringify(reminder.rows[0]?.message?.to ?? '').includes('change-3@example.com') && !/\b\d{6}\b/.test(reminder.rows[0]?.message?.subject ?? ''))

  // ── gone from the calendar: one miss is forgiven, two full syncs cancel ──
  await sync([])
  await sync([filler])
  b3 = await row('change-3@example.com')
  p.step('an empty fetch and one full sync without it cancel nothing', b3?.state === 'booked')
  await sync([filler])
  b3 = await row('change-3@example.com')
  await v3.send('Page.reload', { ignoreCache: true })
  await v3.until('cancelled', `/This meeting was cancelled/.test(document.body.innerText)`)
  await v3.shot(join(OUT, '07-gone-from-calendar-1280.png'))
  p.step('a meeting gone from two full syncs in a row is cancelled by the calendar, and their page says so', b3?.state === 'cancelled' && b3.cancelledBy === 'calendar')

  const all = [v1, v2, v3]
  const threw = all.flatMap((t) => t.errors)
  p.step('no page threw', threw.length === 0, threw.slice(0, 2).join(' | '))
  for (const t of all) t.close()
}

// ── his Preview ──────────────────────────────────────────────────────────
async function previewLeg(lifeos: Standin, service: RunningService, debug: number): Promise<void> {
  const base = `http://127.0.0.1:${service.port}`
  const seed = await lifeos.own<Seed>('seed')
  const S = seed.sector
  const count = async (table: string): Promise<number> => (await lifeos.own<{ count: number }>('table', { table, limit: 1 })).count
  const before = { ops: await count('calendarOps'), mail: await count('outbox'), people: await count('people'), events: await count('events') }
  const ticket = (): string => randomBytes(32).toString('base64url')
  const gateOf = { email: 'required', domains: [], questions: [] }
  const poll = { title: 'TempCode proof draft poll', mode: 'times', dates: [1, 2, 3].map((d) => addDays(nextMonday(Date.now()), d)), window: { from: 9 * 60, to: 12 * 60 }, slot: 30, length: 30, zone: seed.zone, place: { kind: 'later' }, gate: gateOf, confirmEmail: true, onlyFree: false, showNames: true, anyone: true, invitees: [], target: null, closesAt: Date.now() + 2 * DAY, keepDays: 1 }
  const madePoll = await lifeos.call<{ id: string }>('mutation', 'meet:savePoll', { sector: S, poll }, S)
  const hours = await lifeos.call<{ rules: Record<string, unknown> }>('query', 'meet:hours', { sector: S }, S)
  const page = { slug: 'tempcode-proof-draft', title: 'TempCode proof draft page', types: [{ id: '30', minutes: 30, place: { kind: 'later' }, questions: [] }], hours: 'saved', rules: hours.rules, mode: 'instant', change: { allowed: true, untilMinutes: 0 }, gate: gateOf, confirmEmail: true, limits: {}, target: null, zone: seed.zone }
  const madePage = await lifeos.call<{ id: string }>('mutation', 'meet:savePage', { sector: S, page }, S)
  // The host's part of `work.meet.preview`: a ticket it made, and for a draft poll the address it will keep.
  const pollTicket = ticket()
  const pageTicket = ticket()
  const pollAt = await lifeos.call<{ path: string }>('mutation', 'meet:preview', { kind: 'poll', id: madePoll.id, token: pollTicket, publicId: publicId(9) }, S)
  const pageAt = await lifeos.call<{ path: string }>('mutation', 'meet:preview', { kind: 'page', id: madePage.id, token: pageTicket }, S)
  p.step('without its ticket a draft is not there', (await fetch(`${base}/m/poll/${publicId(9)}`)).status === 404 && (await fetch(`${base}/m/page/${page.slug}`)).status === 404)
  p.step('another ticket opens nothing', (await fetch(`${base}/m/poll/${publicId(9)}`, { headers: { Authorization: `Bearer t:${ticket()}` } })).status === 404)

  const code = async (t: Tab): Promise<void> => {
    await t.until('the code step', `!!document.querySelector('input[autocomplete="one-time-code"]')`)
    const shown = await t.eval<string>(`(/preview code:?\\s*(\\d{6})/i.exec(document.body.innerText) ?? [])[1] ?? ''`)
    await t.type('input[autocomplete="one-time-code"]', shown)
  }

  // ── the poll ──
  const v1 = await openTab(debug)
  await v1.size(1280, 'light', { zone: seed.zone, caller: '203.0.113.61' })
  await v1.go(`${base}${pollAt.path}#t=${pollTicket}`)
  await v1.until('the preview line', `/Preview: nothing you do here is real/.test(document.body.innerText)`)
  await gate(v1, false, { name: 'TempCode proof Preview One', email: 'preview-1@example.com' })
  await code(v1)
  await toGrid(v1)
  await v1.sweep(tile(0, 0), tile(1, 2), false)
  const drag = (await painted(v1)).length
  await saved(v1)
  await v1.shot(join(OUT, '01-poll-preview-1280.png'))
  const answers = (await lifeos.own<{ rows: { pollId: string; test?: boolean }[] }>('table', { table: 'meetAnswers', limit: 50 })).rows.filter((r) => r.pollId === madePoll.id)
  p.step('his Preview of a draft poll runs the whole visit: the gate, a code shown on the page, a painted answer saved', drag >= 4 && answers.length === 1 && answers[0]!.test === true, `${drag} cells`)
  const back = await v1.eval<string>(`location.href`)
  const again = await openTab(debug)
  await again.size(390, 'dark', { zone: seed.zone, caller: '203.0.113.61' })
  await again.go(back)
  await toGrid(again)
  p.step('the return link opens the same test answer', (await painted(again)).length === drag)

  // ── the page ──
  const v2 = await openTab(debug)
  await v2.size(390, 'light', { zone: seed.zone, caller: '203.0.113.62' })
  await v2.go(`${base}${pageAt.path}#t=${pageTicket}`)
  await gate(v2, true, { name: 'TempCode proof Preview Two', email: 'preview-2@example.com' })
  await code(v2)
  await toTimes(v2)
  const open = await offered(v2)
  await book(v2, open[0]!, 'Book', true)
  await onDetails(v2)
  await v2.until('booked', `/You.re booked/.test(document.body.innerText)`)
  await v2.shot(join(OUT, '02-page-preview-390.png'))
  const made = (await bookings(lifeos)).filter((b) => b.pageId === madePage.id) as (Booking & { test?: boolean })[]
  p.step('a Preview booking is booked at once and says nothing was written to a calendar', made.length === 1 && made[0]!.test === true && made[0]!.state === 'booked' && made[0]!.calendar === 'none' && /Preview: no calendar was written/.test(await text(v2)))
  const ics = await v2.eval<{ status: number; event: boolean }>(`fetch(location.pathname.replace('/d/', '/m/booking/') + '/ics', { headers: { Authorization: 'Bearer k:' + location.hash.slice(3) } }).then(async (r) => ({ status: r.status, event: /BEGIN:VEVENT/.test(await r.text()) }))`)
  p.step("the test booking's .ics comes back", ics.status === 200 && ics.event)

  const after = { ops: await count('calendarOps'), mail: await count('outbox'), people: await count('people'), events: await count('events') }
  p.step('nothing of his was written: no calendar act, no mail, no contact, nothing on his agenda', JSON.stringify(after) === JSON.stringify(before), JSON.stringify(after))
  const list = await lifeos.call<{ polls: { _id: string; state: string; answers: number }[]; pages: { _id: string; state: string; upcoming: number }[] }>('query', 'meet:list', { sector: S }, S)
  p.step('both stay drafts in his list', list.polls.find((r) => r._id === madePoll.id)?.state === 'draft' && list.pages.find((r) => r._id === madePage.id)?.state === 'draft')
  await lifeos.call('mutation', 'meet:removePoll', { id: madePoll.id }, S)
  await lifeos.call('mutation', 'meet:removePage', { id: madePage.id }, S)
  p.step('removing the drafts takes their test rows with them', (await bookings(lifeos)).every((b) => b.pageId !== madePage.id) && (await fetch(`${base}/m/poll/${publicId(9)}`, { headers: { Authorization: `Bearer t:${pollTicket}` } })).status === 404)

  const all = [v1, again, v2]
  const threw = all.flatMap((t) => t.errors)
  p.step('no page threw', threw.length === 0, threw.slice(0, 2).join(' | '))
  for (const t of all) t.close()
}

// ── a phone's visit, through a quick tunnel ──────────────────────────────
const freePort = (): Promise<number> =>
  new Promise((ok, fail) => {
    const s = createServer()
    s.once('error', fail)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number }
      s.close(() => ok(port))
    })
  })

/** A Cloudflare quick tunnel to a loopback port: its https origin once Cloudflare names it. Ended by its own child. */
async function quickTunnel(port: number): Promise<{ origin: string; child: ChildProcess }> {
  const child = spawn('/usr/local/bin/cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  const origin = await new Promise<string>((ok, fail) => {
    const timer = setTimeout(() => fail(new Error(`no quick tunnel in 40 s: ${out.slice(-300)}`)), 40_000)
    const on = (b: Buffer): void => {
      out = (out + b.toString()).slice(-6000)
      const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(out)
      if (m) {
        clearTimeout(timer)
        ok(m[0])
      }
    }
    child.stdout!.on('data', on)
    child.stderr!.on('data', on)
    child.once('exit', () => fail(new Error(`cloudflared ended: ${out.slice(-300)}`)))
  })
  return { origin, child }
}

async function phoneLeg(lifeos: Standin, origin: string): Promise<void> {
  const seed = await lifeos.own<Seed>('seed')
  const S = seed.sector
  const account = seed.calendar.account
  const target = { account, calendarId: seed.calendar.calendarId, route: 'google' as const }
  const monday = nextMonday(Date.now())
  const gateOf = { email: 'optional', domains: [], questions: [{ id: 'about', label: 'What is it about?', type: 'short', required: false }] }
  const poll = { title: 'TempCode proof phone poll', note: 'A proof poll. Nothing here is real.', mode: 'times', dates: [0, 1, 2, 3, 4, 5, 6].map((d) => addDays(monday, d)), window: { from: 8 * 60, to: 18 * 60 }, slot: 30, length: 60, zone: seed.zone, place: { kind: 'video', video: 'meet' }, gate: gateOf, confirmEmail: false, onlyFree: true, showNames: true, anyone: true, invitees: [], target, closesAt: Date.now() + 6 * DAY, keepDays: 30 }
  const madePoll = await lifeos.call<{ id: string; rev: number }>('mutation', 'meet:savePoll', { sector: S, poll }, S)
  await lifeos.call('mutation', 'meet:publish', { kind: 'poll', id: madePoll.id, rev: madePoll.rev, publicId: publicId(7) }, S)
  const hours = await lifeos.call<{ rules: Record<string, unknown> }>('query', 'meet:hours', { sector: S }, S)
  const page = { slug: 'tempcode-proof-phone', title: 'TempCode proof phone page', note: 'A proof page. Nothing here is real.', types: [{ id: '30', minutes: 30, place: { kind: 'video', video: 'meet' }, questions: [] }, { id: '60', minutes: 60, place: { kind: 'phone', calls: 'them' }, questions: [] }], hours: 'saved', rules: hours.rules, mode: 'instant', change: { allowed: true, untilMinutes: 0 }, gate: gateOf, confirmEmail: false, limits: {}, target, zone: seed.zone }
  const madePage = await lifeos.call<{ id: string; rev: number }>('mutation', 'meet:savePage', { sector: S, page }, S)
  await lifeos.call('mutation', 'meet:publish', { kind: 'page', id: madePage.id, rev: madePage.rev }, S)
  const pollAt = `${origin}/p/${publicId(7)}`
  const pageAt = `${origin}/b/${page.slug}`
  // The tunnel's name takes a moment to answer everywhere.
  let up = false
  for (let i = 0; i < 40 && !up; i++) {
    up = (await fetch(`${origin}/m/poll/${publicId(7)}`, { signal: AbortSignal.timeout(8000) }).then((r) => r.status === 200, () => false))
    if (!up) await sleep(1500)
  }
  p.step('the poll answers through the tunnel', up)
  const outFile = process.env.TC_PHONE_OUT ?? join(OUT, 'addresses.txt')
  writeFileSync(outFile, `${pollAt}\n${pageAt}\n`)
  console.log(`serving: ${pollAt} and ${pageAt}`)
  const stop = process.env.TC_PHONE_STOP ?? join(OUT, 'stop')
  const end = Date.now() + 25 * 60_000
  let carried = 0
  while (Date.now() < end && !existsSync(stop)) {
    carried += (await carry(lifeos, account, 'done').catch(() => [])).length
    await sleep(2000)
  }
  const answers = (await lifeos.own<{ rows: { pollId: string; cells: string }[] }>('table', { table: 'meetAnswers', limit: 50 })).rows.filter((r) => r.pollId === madePoll.id)
  const made = (await bookings(lifeos)).filter((b) => b.pageId === madePage.id)
  p.step('a visitor on the phone saved an answer to the poll', answers.some((a) => /[12]/.test(a.cells)), `${answers.length} answers`)
  p.step('a visitor on the phone booked a time, and the calendar act was carried', made.some((b) => b.state === 'booked' && b.calendar === 'written'), `${made.length} bookings, ${carried} acts carried`)
}

// ── run ──────────────────────────────────────────────────────────────────
let lifeos: Standin | null = null
let service: RunningService | null = null
let chrome: { debug: number; stop: () => Promise<void> } | null = null
let tunnel: { origin: string; child: ChildProcess } | null = null
let failed = 1
try {
  mkdirSync(OUT, { recursive: true })
  const hosted = hostedDir()
  lifeos = await startStandin(LIFEOS, scratch)
  mkdirSync(join(scratch, 'data'), { recursive: true })
  // A phone's visit comes through a quick tunnel, and the service is told that origin is its meeting host.
  const port = LEG === 'phone' ? Number(process.env.TC_PHONE_PORT) || (await freePort()) : 0
  // TC_PHONE_TUNNEL=0: no tunnel. The pages are served on this loopback port, for a simulator that reaches it by an
  // ssh forward of the same port (a loopback host is served the meeting routes by an instance with no origin of its own).
  if (LEG === 'phone' && process.env.TC_PHONE_TUNNEL !== '0') tunnel = await quickTunnel(port)
  service = await startWorkService(
    { port, socketPath: servicePaths(join(scratch, 'data')).socketPath, secret: 's'.repeat(43), dataDir: join(scratch, 'data', 'work-service'), hostedDir: hosted, host: 'env_proof', lifeos: { here: true, url: lifeos.url }, trusted: [], links: [], ...(tunnel ? { origins: { allowed: [], guest: null, loopback: true, meet: tunnel.origin } } : {}) },
    { jwt: async () => 'proof-jwt', log: () => {} }
  )
  if (LEG !== 'phone') chrome = await startChromium()
  for (const w of Object.values(MEET_LIMITS)) w.clear()
  if (LEG === 'poll') await pollLeg(lifeos, service, chrome!.debug)
  else if (LEG === 'book') await bookLeg(lifeos, service, chrome!.debug)
  else if (LEG === 'outlook') await outlookLeg(lifeos, service, chrome!.debug)
  else if (LEG === 'change') await changeLeg(lifeos, service, chrome!.debug)
  else if (LEG === 'preview') await previewLeg(lifeos, service, chrome!.debug)
  else await phoneLeg(lifeos, tunnel?.origin ?? `http://127.0.0.1:${service.port}`)
  failed = p.failed()
} catch (err) {
  p.step('the proof ran to its end', false, (err as Error).message.slice(0, 400))
  failed = Math.max(1, p.failed())
  for (const [i, t] of tabs.entries()) {
    await t.shot(join(OUT, `fail-${i + 1}.png`)).catch(() => {})
    console.log(`tab ${i + 1}: ${(await t.eval<string>('location.pathname + " | " + document.body.innerText.slice(0, 300).replace(/\\s+/g, " ")').catch(() => 'closed'))}`)
  }
} finally {
  p.write(OUT, `Meeting pickers, end to end: --${LEG}`, ['Dummy people at example.com only. LifeOS was its stand-in on a scratch database; nothing was mailed and no calendar was called.'])
  await chrome?.stop().catch(() => {})
  tunnel?.child.kill('SIGTERM')
  await service?.stop().catch(() => {})
  await lifeos?.stop().catch(() => {})
  if (!process.env.TC_PROOF_KEEP) rmSync(scratch, { recursive: true, force: true })
}
console.log(failed ? `${failed} step(s) failed; see ${OUT}/report.md` : `all steps passed; pictures and report in ${OUT}`)
process.exit(failed ? 1 : 0)
